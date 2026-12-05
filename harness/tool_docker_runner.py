"""
Production Docker execution of LLM-authored scientific dashboard tools.

Every `ToolWorkbench` is a task-specific *and* file-specific Python function

    def run_analysis(active_path, sibling_paths, params) -> dict

written by an LLM (see `harness/tool_synthesizer.py`). It is executed **only** inside a dedicated,
pre-warmed, locked-down container (`geollm-tool-runner`):

  * image            : same geospatial runtime as the Pi sub-agent (`GEOLLM_IMAGE`, default `geollm-runtime`)
  * runs/ mount      : READ-ONLY  -> a tool can never modify or lock files the sub-agent writes
  * network          : none
  * secrets          : none (clean environment, no API keys)
  * limits           : memory / cpu / pids caps + hard kill timeout per execution
  * root filesystem  : read-only (+ small tmpfs for scratch)

There is intentionally NO in-process fallback and NO library allow-list: the container *is* the
security boundary, so tool code may import anything installed in the runtime image. If Docker is not
available the call fails closed with `ToolRunnerUnavailable`.
"""

from __future__ import annotations

import ast
import base64
import json
import os
import re
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

CONTAINER_NAME = os.environ.get("GEOLLM_TOOL_RUNNER_NAME", "geollm-tool-runner")
RESULT_START = "<<GEOLLM_TOOL_RESULT>>"
RESULT_END = "<<GEOLLM_TOOL_END>>"
EXEC_TIMEOUT_S = int(os.environ.get("GEOLLM_TOOL_TIMEOUT_S", "30"))
_HELPERS_PATH = Path(__file__).resolve().parent / "tool_runtime_helpers.py"


def runs_root() -> Path:
    env = (os.environ.get("GEOLLM_RUNS_DIR") or "").strip()
    return Path(env).resolve() if env else (Path(__file__).resolve().parent.parent / "runs").resolve()


class ToolRunnerError(RuntimeError):
    """Tool code failed (syntax error, runtime traceback, timeout or invalid result)."""


class ToolRunnerUnavailable(ToolRunnerError):
    """Docker / the tool-runner container could not be reached (fail-closed, no fallback)."""


# ── Driver executed inside the container ──────────────────────────────────────

_DRIVER_PY = r'''
import base64, json, math, os, sys, traceback
S, E = "<<GEOLLM_TOOL_RESULT>>", "<<GEOLLM_TOOL_END>>"
def _clean(o):
    import numpy as np
    if isinstance(o, dict):
        return {str(k): _clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_clean(v) for v in o]
    if isinstance(o, np.ndarray):
        return _clean(o.tolist())
    if isinstance(o, np.generic):
        return _clean(o.item())
    if isinstance(o, float):
        return None if (math.isnan(o) or math.isinf(o)) else o
    if o is None or isinstance(o, (str, int, bool)):
        return o
    return str(o)
def _emit(obj):
    sys.stdout.write("\n" + S + json.dumps(_clean(obj)) + E + "\n")
    sys.stdout.flush()
try:
    payload = json.loads(base64.b64decode(os.environ["GEOLLM_TOOL_PAYLOAD"]).decode("utf-8"))
    ns = {"__name__": "geollm_tool"}
    exec(compile(payload["helpers"], "<tool_helpers>", "exec"), ns)
    exec(compile(payload["code"], "<tool_kernel>", "exec"), ns)
    fn = ns.get("run_analysis")
    if not callable(fn):
        raise RuntimeError("kernel_code must define run_analysis(active_path, sibling_paths, params)")
    res = fn(payload["active_path"], payload["sibling_paths"], payload["params"])
    if not isinstance(res, dict):
        raise RuntimeError("run_analysis must return a dict, got " + type(res).__name__)
    _emit({"ok": True, "result": res})
except BaseException:
    _emit({"ok": False, "error": traceback.format_exc()[-3500:]})
'''

_LIST_PACKAGES_PY = (
    "import json, importlib.metadata as m;"
    "print(json.dumps(sorted({d.metadata['Name'] for d in m.distributions() if d.metadata['Name']}, key=str.lower)))"
)

# ── Container lifecycle ───────────────────────────────────────────────────────

_client_lock = threading.Lock()
_container_lock = threading.Lock()
_client = None
_packages_cache: Optional[List[str]] = None


def _docker_client():
    global _client
    with _client_lock:
        if _client is None:
            try:
                import docker

                _client = docker.from_env()
                _client.ping()
            except Exception as exc:  # docker missing, daemon off, permissions...
                _client = None
                raise ToolRunnerUnavailable(
                    f"Docker is not available, so scientific tools cannot run (no fallback by design): {exc}"
                ) from exc
        return _client


def _ensure_tool_container():
    """Return the running pre-warmed tool-runner container (create / replace it when needed)."""
    client = _docker_client()
    image = os.environ.get("GEOLLM_IMAGE", "geollm-runtime")
    root = runs_root()
    root.mkdir(parents=True, exist_ok=True)
    with _container_lock:
        try:
            image_obj = client.images.get(image)
        except Exception as exc:
            raise ToolRunnerUnavailable(f"Docker image '{image}' not found: {exc}") from exc

        try:
            existing = client.containers.get(CONTAINER_NAME)
            existing.reload()
            labels = existing.labels or {}
            healthy = (
                existing.status == "running"
                and labels.get("geollm.runs_root") == str(root)
                and existing.image.id == image_obj.id
            )
            if healthy:
                return existing
            try:
                existing.remove(force=True)
            except Exception:
                pass
        except Exception:
            pass  # not found -> create

        try:
            container = client.containers.run(
                image,
                command=["sleep", "infinity"],
                name=CONTAINER_NAME,
                detach=True,
                network_mode="none",
                read_only=True,
                tmpfs={"/tmp": "size=512m"},
                mem_limit="1g",
                memswap_limit="1g",
                nano_cpus=int(2e9),
                pids_limit=256,
                cap_drop=["ALL"],
                security_opt=["no-new-privileges"],
                working_dir="/tmp",
                environment={
                    "HOME": "/tmp",
                    "MPLCONFIGDIR": "/tmp/mpl",
                    "PYTHONDONTWRITEBYTECODE": "1",
                    "OMP_NUM_THREADS": "2",
                    "OPENBLAS_NUM_THREADS": "2",
                    "GDAL_CACHEMAX": "256",
                },
                volumes={str(root): {"bind": "/runs", "mode": "ro"}},
                labels={"geollm.role": "tool-runner", "geollm.runs_root": str(root)},
            )
        except Exception as exc:
            raise ToolRunnerUnavailable(f"Could not start '{CONTAINER_NAME}': {exc}") from exc
        return container


def installed_packages() -> List[str]:
    """Names of every Python package actually installed in the runtime image (queried live, cached)."""
    global _packages_cache
    if _packages_cache is not None:
        return _packages_cache
    container = _ensure_tool_container()
    res = container.exec_run(["python", "-c", _LIST_PACKAGES_PY])
    try:
        names = json.loads((res.output or b"[]").decode("utf-8", "replace").strip().splitlines()[-1])
    except Exception:
        names = []
    _packages_cache = [str(n) for n in names]
    return _packages_cache


def container_path_for(host_path: Path) -> str:
    """Map a host file inside runs/ to its read-only path inside the container."""
    try:
        rel = Path(host_path).resolve().relative_to(runs_root())
    except ValueError as exc:
        raise ToolRunnerError(f"File {host_path} is outside the runs directory {runs_root()}") from exc
    return "/runs/" + rel.as_posix()


# ── Workspace raster discovery ────────────────────────────────────────────────

def list_workspace_rasters(run_dir: Path, active_file_path: Optional[Path] = None) -> Dict[str, Path]:
    from harness.evidence_collector import find_outputs_dir

    outputs_dir = find_outputs_dir(Path(run_dir), active_file_path)
    found: Dict[str, Path] = {}
    folders = [outputs_dir, Path(run_dir) / "outputs", Path(run_dir) / "scratch" / "outputs"]
    for folder in folders:
        if folder and Path(folder).is_dir():
            for tf in sorted(Path(folder).glob("*.tif")) + sorted(Path(folder).glob("*.tiff")):
                found.setdefault(tf.name, tf)
    return found


def resolve_task_raster(run_dir: Path, name_or_path: Optional[str]) -> Optional[Path]:
    if not name_or_path:
        return None
    direct = Path(name_or_path)
    if direct.is_file():
        return direct
    target = Path(name_or_path).name.lower()
    for candidate in Path(run_dir).rglob("*.tif*"):
        if candidate.name.lower() == target and candidate.is_file():
            return candidate
    return None


# ── Execution ─────────────────────────────────────────────────────────────────

def preflight_syntax(code: str) -> None:
    """Syntax-only check (NO library / builtin restrictions): the container is the security boundary."""
    if not (code or "").strip():
        raise ToolRunnerError("kernel_code is empty")
    try:
        tree = ast.parse(code)
    except SyntaxError as exc:
        line = (code.splitlines()[exc.lineno - 1] if exc.lineno and exc.lineno <= len(code.splitlines()) else "")
        raise ToolRunnerError(f"SyntaxError line {exc.lineno}: {exc.msg}\n    {line.strip()}") from exc
    if not any(isinstance(n, ast.FunctionDef) and n.name == "run_analysis" for n in tree.body):
        raise ToolRunnerError("kernel_code must define a top-level function run_analysis(active_path, sibling_paths, params)")


def _annotate_traceback(code: str, tb: str) -> str:
    lines = code.splitlines()
    out: List[str] = []
    for ln in tb.splitlines():
        out.append(ln)
        m = re.search(r'File "<tool_kernel>", line (\d+)', ln)
        if m:
            idx = int(m.group(1)) - 1
            if 0 <= idx < len(lines):
                out.append(f"    >>> {lines[idx].strip()}")
    return "\n".join(out)


def _run_in_container(code: str, active_path: str, sibling_paths: Dict[str, str], params: Dict[str, Any]) -> Dict[str, Any]:
    container = _ensure_tool_container()
    payload = {
        "helpers": _HELPERS_PATH.read_text(encoding="utf-8"),
        "code": code,
        "active_path": active_path,
        "sibling_paths": sibling_paths,
        "params": params,
    }
    b64 = base64.b64encode(json.dumps(payload).encode("utf-8")).decode("ascii")
    if len(b64) > 120_000:
        raise ToolRunnerError("Tool payload too large")
    try:
        res = container.exec_run(
            ["timeout", "-s", "KILL", str(EXEC_TIMEOUT_S), "python", "-c", _DRIVER_PY],
            environment={"GEOLLM_TOOL_PAYLOAD": b64},
            demux=True,
        )
    except Exception as exc:
        raise ToolRunnerUnavailable(f"Tool-runner exec failed: {exc}") from exc

    stdout_b, stderr_b = (res.output or (None, None)) if isinstance(res.output, tuple) else (res.output, None)
    stdout = (stdout_b or b"").decode("utf-8", "replace")
    stderr = (stderr_b or b"").decode("utf-8", "replace")
    if res.exit_code == 137:
        raise ToolRunnerError(f"Tool exceeded the {EXEC_TIMEOUT_S}s time limit (or ran out of memory) and was killed.")
    s, e = stdout.rfind(RESULT_START), stdout.rfind(RESULT_END)
    if s == -1 or e == -1 or e < s:
        raise ToolRunnerError(f"Tool produced no result (exit={res.exit_code}). stderr: {stderr[-1500:] or '<empty>'}")
    try:
        parsed = json.loads(stdout[s + len(RESULT_START):e])
    except json.JSONDecodeError as exc:
        raise ToolRunnerError(f"Tool result was not valid JSON: {exc}") from exc
    if not parsed.get("ok"):
        raise ToolRunnerError(_annotate_traceback(code, str(parsed.get("error") or "unknown error")))
    return parsed["result"]


_ACCENT_RE = re.compile(r"^text-[a-z]+-\d{3}$")


def normalize_tool_result(res: Dict[str, Any], strict: bool = False) -> Dict[str, Any]:
    """Validate/sanitize the dict returned by a tool into the ToolWorkbench response contract."""
    problems: List[str] = []

    metrics: List[Dict[str, Any]] = []
    for m in (res.get("metrics") or [])[:6]:
        if isinstance(m, dict) and m.get("label") is not None and m.get("value") is not None:
            accent = str(m.get("accent") or "")
            metrics.append({
                "label": str(m["label"])[:40],
                "value": str(m["value"])[:40],
                "accent": accent if _ACCENT_RE.match(accent) else None,
            })
    if len(metrics) < 2:
        problems.append("result.metrics must contain at least 2 items of the form {'label': str, 'value': str|number}")

    chart = None
    rc = res.get("result_chart")
    if isinstance(rc, dict):
        labels, values = rc.get("labels"), rc.get("values")
        ctype = str(rc.get("type") or "bar").lower()
        if ctype not in ("bar", "line", "area", "scatter"):
            ctype = "bar"
        if isinstance(labels, list) and isinstance(values, list) and labels and len(labels) == len(values):
            chart = {
                "type": ctype,
                "title": str(rc.get("title") or ""),
                "x_label": str(rc.get("x_label") or ""),
                "y_label": str(rc.get("y_label") or ""),
                "labels": [str(x) for x in labels][:80],
                "values": values[:80],
            }
            if isinstance(rc.get("secondary_values"), list) and len(rc["secondary_values"]) == len(labels):
                chart["secondary_values"] = rc["secondary_values"][:80]
                chart["secondary_label"] = str(rc.get("secondary_label") or "")
        elif rc:
            problems.append("result_chart needs equal-length non-empty 'labels' and 'values' lists")

    table = None
    rt = res.get("table")
    if isinstance(rt, dict) and isinstance(rt.get("headers"), list) and isinstance(rt.get("rows"), list) and rt["rows"]:
        headers = [str(h)[:24] for h in rt["headers"]][:6]
        rows = [[str(c)[:32] for c in list(r)[: len(headers)]] for r in rt["rows"][:12] if isinstance(r, (list, tuple))]
        if headers and rows:
            table = {"headers": headers, "rows": rows, "title": str(rt.get("title") or "")}

    overlay = None
    ro = res.get("overlay")
    if isinstance(ro, dict):
        png = str(ro.get("png_url") or "")
        if png.startswith("data:image/png;base64,") and (ro.get("bounds") or ro.get("coordinates")):
            overlay = {k: ro[k] for k in ("png_url", "bounds", "coordinates", "legend", "hotspots", "transect_line") if k in ro}
        else:
            problems.append("overlay must come from encode_overlay()/encode_overlay_rgba() (needs png_url + bounds/coordinates)")

    if strict and problems:
        raise ToolRunnerError("; ".join(problems))
    if len(metrics) < 2:
        raise ToolRunnerError("; ".join(problems))

    return {
        "ok": True,
        "pipeline_op": "kernel",
        "metrics": metrics,
        "result_chart": chart,
        "table": table,
        "overlay": overlay,
        "interpretation": str(res.get("interpretation") or "")[:400],
    }


def execute_tool_in_docker(
    run_dir: Path,
    kernel_code: str,
    param_values: Dict[str, Any],
    active_file_path: Path,
    strict: bool = False,
) -> Dict[str, Any]:
    """Run `kernel_code` for `active_file_path` inside the isolated tool-runner container."""
    preflight_syntax(kernel_code)
    siblings = list_workspace_rasters(run_dir, active_file_path)
    sibling_paths = {name: container_path_for(p) for name, p in siblings.items()}
    active_c = container_path_for(active_file_path)
    sibling_paths.setdefault(Path(active_file_path).name, active_c)
    t0 = time.time()
    raw = _run_in_container(kernel_code, active_c, sibling_paths, dict(param_values or {}))
    out = normalize_tool_result(raw, strict=strict)
    out["elapsed_ms"] = int((time.time() - t0) * 1000)
    return out
