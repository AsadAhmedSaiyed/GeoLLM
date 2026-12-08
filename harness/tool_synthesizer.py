"""
LLM synthesis of file-specific, task-specific scientific tools ("micro-kernels").

For every GeoTIFF the LLM writes (1) the interactive controls and (2) a short Python function
`run_analysis(active_path, sibling_paths, params)` that performs the real analysis. The function is
dry-run inside the Docker tool-runner *before* it is cached/shown: if it crashes, returns nothing
useful or is trivially empty, the exact error is sent back to the LLM for self-correction.

Cache: runs/<task_id>/tool_kernels/<file_stem>.json  (hit => <20 ms, 0 LLM calls).
The kernel source stays server-side: only `public_tool_spec()` (no code) is sent to the browser,
and the run endpoint always executes the *cached* kernel, never code supplied by a client.
"""

from __future__ import annotations

import json
import re
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from harness.tool_docker_runner import (
    ToolRunnerError,
    ToolRunnerUnavailable,
    execute_tool_in_docker,
    installed_packages,
    list_workspace_rasters,
    resolve_task_raster,
)

KERNEL_DIR_NAME = "tool_kernels"
MAX_REPAIR_RETRIES = 2

_locks_guard = threading.Lock()
_locks: Dict[str, threading.Lock] = {}


class ToolSynthesisError(RuntimeError):
    pass


def _lock_for(key: str) -> threading.Lock:
    with _locks_guard:
        return _locks.setdefault(key, threading.Lock())


def _safe_stem(file_name: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_.-]", "_", Path(file_name).stem)


TASK_TOOL_CACHE_NAME = "task_tool.json"


def _cache_path(run_dir: Path, file_name: str = "") -> Path:
    del file_name  # Single task-level kernel synthesized only on dashboard generation / Regenerate
    return Path(run_dir) / KERNEL_DIR_NAME / TASK_TOOL_CACHE_NAME


def load_cached_tool(run_dir: Path, file_name: str = "") -> Optional[Dict[str, Any]]:
    run_dir = Path(run_dir)
    p = _cache_path(run_dir, file_name)
    candidates = [p]
    kdir = run_dir / KERNEL_DIR_NAME
    if not p.is_file() and kdir.is_dir():
        candidates.extend(sorted(kdir.glob("*.json")))
    for cand in candidates:
        if cand.is_file():
            try:
                spec = json.loads(cand.read_text(encoding="utf-8"))
                if isinstance(spec, dict) and spec.get("kernel_code"):
                    t_layer = str(spec.get("target_layer") or "").strip()
                    if t_layer:
                        exists_in_ws = (
                            (run_dir / "outputs" / t_layer).is_file()
                            or (run_dir / t_layer).is_file()
                            or any(run_dir.rglob(t_layer))
                        )
                        if not exists_in_ws:
                            continue
                    return spec
            except Exception:
                continue
    return None


def cached_tool_titles(run_dir: Path, exclude_file: Optional[str] = None) -> List[str]:
    d = Path(run_dir) / KERNEL_DIR_NAME
    titles: List[str] = []
    if d.is_dir():
        for f in sorted(d.glob("*.json")):
            if exclude_file and f.stem == _safe_stem(exclude_file):
                continue
            try:
                t = json.loads(f.read_text(encoding="utf-8")).get("tool_title")
                if t:
                    titles.append(str(t))
            except Exception:
                continue
    return titles


def clear_task_tools(run_dir: Path) -> List[str]:
    """Delete every cached tool of a task (used by Regenerate). Returns the titles that were removed."""
    d = Path(run_dir) / KERNEL_DIR_NAME
    removed: List[str] = []
    if d.is_dir():
        for f in d.glob("*.json"):
            try:
                t = json.loads(f.read_text(encoding="utf-8")).get("tool_title")
                if t:
                    removed.append(str(t))
            except Exception:
                pass
            try:
                f.unlink()
            except OSError:
                pass
    return removed


def public_tool_spec(spec: Dict[str, Any]) -> Dict[str, Any]:
    """Spec safe to send to the browser: everything except the kernel source."""
    out = {k: v for k, v in spec.items() if k not in ("kernel_code", "generated_at", "dry_run")}
    out["kernel_code"] = ""
    out["pipeline_op"] = "kernel"
    return out


def default_params(controls: List[Dict[str, Any]]) -> Dict[str, Any]:
    params: Dict[str, Any] = {}
    for c in controls or []:
        cid = str(c.get("id") or "")
        if not cid:
            continue
        ctype = c.get("control_type", "slider")
        if ctype == "toggle":
            params[cid] = bool(c.get("default", True))
        elif ctype == "select":
            opts = c.get("options") or []
            dv = c.get("default")
            values = [str(o.get("value")) for o in opts if isinstance(o, dict)]
            params[cid] = str(dv) if dv is not None and str(dv) in values else (values[0] if values else "")
        else:
            dv = c.get("default")
            try:
                params[cid] = float(dv)
            except (TypeError, ValueError):
                try:
                    params[cid] = float(c.get("min", 0.0))
                except (TypeError, ValueError):
                    params[cid] = 0.0
    return params


_HELPER_API_DOC = """\
Pre-defined globals available inside kernel_code (no import needed; you may ALSO import any installed package):
  load_layer(path, ref_path=None, max_dim=360, band=1) -> dict
      keys: arr (float64 2D, NaN = nodata), valid (bool 2D), px_area_m2, bbox [w,s,e,n], coordinates, shape, crs, name
      Pass ref_path=active_path when loading a sibling so every array is pixel-aligned with the active file.
  format_area(area_m2) -> '12.34 km²' or '45.60 ha'
  rc_to_lonlat(layer, row, col) -> [lon, lat]   (for hotspot markers / transect lines)
  encode_overlay(layer, mask, intensity=None, low_rgb=(r,g,b), high_rgb=(r,g,b), low_label='', high_label='', meaning='', **extra)
      -> overlay dict for the 3D globe highlighting `mask` (bool 2D); `extra` may carry hotspots=[{lat,lon,label,value,color}],
         transect_line=[[lon,lat],[lon,lat]]
  encode_overlay_rgba(layer, rgba_uint8_HxWx4, low_label, high_label, meaning, low_color='#hex', high_color='#hex')
      -> overlay dict from your own colour array (categorical / multi-colour maps)

Signature (exactly):  def run_analysis(active_path, sibling_paths, params): ...
  active_path    str  - the currently selected GeoTIFF (read-only)
  sibling_paths  dict - {file_name: path} of every GeoTIFF of this task (includes the active file)
  params         dict - one entry per control id (slider -> float, select -> str, toggle -> bool)

Return a dict:
  "metrics":       REQUIRED, 2-4 items [{"label": str, "value": str|number (include units)}]
  "result_chart":  optional {"type": "bar"|"line"|"area"|"scatter", "title", "x_label", "y_label", "labels": [...], "values": [...]}
  "table":         optional {"headers": [...<=6], "rows": [[...], ...<=10]}
  "overlay":       optional (from encode_overlay / encode_overlay_rgba) - ONLY when a spatial map is genuinely useful
  "interpretation": one sentence stating what the numbers mean scientifically
"""


def _stat(v: Any) -> Any:
    try:
        return round(float(v), 4)
    except (TypeError, ValueError):
        return v


def _file_brief(active_file: Dict[str, Any]) -> Dict[str, Any]:
    classes = active_file.get("classes") or (active_file.get("primary_chart_data") or {}).get("classes") or []
    return {
        "file_name": active_file.get("file_name"),
        "title": active_file.get("title"),
        "unit": active_file.get("unit"),
        "is_categorical": bool(active_file.get("is_categorical")),
        "min": _stat(active_file.get("min")),
        "p02": _stat(active_file.get("p2") if active_file.get("p2") is not None else active_file.get("p02")),
        "median": _stat(active_file.get("median")),
        "mean": _stat(active_file.get("mean")),
        "std": _stat(active_file.get("std")),
        "p98": _stat(active_file.get("p98")),
        "max": _stat(active_file.get("max")),
        "dimensions": active_file.get("dimensions"),
        "pixel_size_m": active_file.get("pixel_size_m"),
        "class_values_and_labels": [
            {k: c.get(k) for k in ("id", "code", "value", "label", "name", "pct") if k in c}
            for c in classes[:12] if isinstance(c, dict)
        ],
    }


def _sibling_brief(siblings: List[Dict[str, Any]], file_names: List[str]) -> List[Dict[str, Any]]:
    by_name = {s.get("file_name"): s for s in (siblings or []) if isinstance(s, dict)}
    out: List[Dict[str, Any]] = []
    for name in file_names[:16]:
        s = by_name.get(name) or {}
        out.append({
            "file_name": name,
            "title": s.get("title"),
            "unit": s.get("unit"),
            "categorical": s.get("categorical"),
            "min": _stat(s.get("min")),
            "median": _stat(s.get("median")),
            "max": _stat(s.get("max")),
        })
    return out


def _build_prompt(
    question: str,
    result_science: Dict[str, Any],
    active_file: Dict[str, Any],
    siblings: List[Dict[str, Any]],
    file_names: List[str],
    packages: List[str],
    avoid_titles: List[str],
    existing_widgets: Optional[List[Dict[str, Any]]] = None,
) -> str:
    avoid_block = (
        "- Do NOT reuse these tool ideas (already used in this task or previous generation): "
        + json.dumps(avoid_titles) + "\n"
        if avoid_titles else ""
    )
    existing_block = ""
    if existing_widgets:
        brief_w = [
            {"widget_type": w.get("widget_type"), "title": w.get("title"), "data_path": w.get("data_path")}
            for w in existing_widgets if w.get("widget_type") != "ToolWorkbench"
        ]
        if brief_w:
            existing_block = (
                "- Do NOT duplicate charts/stats already displayed on this dashboard: "
                + json.dumps(brief_w, ensure_ascii=False) + "\n"
            )
    return f"""Design ONE interactive scientific analysis tool for a geospatial dashboard.

## Task context
- User question: {question or "Geospatial scientific analysis"}
- Scientific summary: {(result_science or {}).get("summary") or "n/a"}
- Analyses performed: {json.dumps((result_science or {}).get("analyses_performed") or [])}

## The tool must be specific to THIS file (the currently selected GeoTIFF)
```json
{json.dumps(_file_brief(active_file), indent=2, default=str)}
```

## Other GeoTIFFs of this task (available through sibling_paths)
```json
{json.dumps(_sibling_brief(siblings, file_names), indent=2, default=str)}
```

## Execution environment
The code runs in an isolated read-only container (no network, cannot write files) that has these Python packages
installed - you may import ANY of them: {json.dumps(packages)}.

{_HELPER_API_DOC}
## Requirements
- Pick a scientific question that an analyst would genuinely ask about THIS file in the context of the task and implement the real
  calculation (physical units from px_area_m2 / the file's unit; no placeholder maths, no generic "highlight pixels above X" unless that is
  truly the best analysis for this file).
- **Dynamic active-file support (CRITICAL):** When the user clicks another GeoTIFF in the same task, your SAME `run_analysis(active_path, sibling_paths, params)` will be called with the newly selected `active_path` (0 extra LLM calls). Always compute from `load_layer(active_path)` and derive labels dynamically from `active_layer["name"]` (never hardcode one year/filename as the active layer).
- 1-3 controls. Ground every min/max/step/default in the real statistics above; for class pickers use the real class values; for
  layer/date pickers use real file names from sibling_paths as option values. control_type is slider | select | toggle; ids are snake_case.
- The default control values MUST produce a non-empty, non-zero result.
- Must run in a few seconds on downsampled arrays (load_layer defaults to <=360 px).
- Prefer returning metrics + (result_chart or table); add an overlay only when a map is meaningful.
{avoid_block}{existing_block}
## Output - return ONLY this JSON object
{{
  "tool_title": "short specific title",
  "scientific_goal": "one sentence: the physical question this tool answers",
  "action_label": "short button text",
  "unit": "unit of the main output, or empty",
  "controls": [{{"id": "...", "label": "...", "control_type": "slider|select|toggle", "min": 0, "max": 1, "step": 0.1, "default": 0.5, "unit": "", "options": [{{"label": "...", "value": "..."}}]}}],
  "kernel_code": "def run_analysis(active_path, sibling_paths, params):\\n    ..."
}}
"""


_NUM_RE = re.compile(r"-?\d[\d,]*\.?\d*")


def _all_metrics_zero(metrics: List[Dict[str, Any]]) -> bool:
    nums: List[float] = []
    for m in metrics:
        hit = _NUM_RE.search(str(m.get("value", "")))
        if hit:
            try:
                nums.append(float(hit.group(0).replace(",", "")))
            except ValueError:
                pass
    return bool(nums) and all(abs(n) < 1e-12 for n in nums)


def _overlay_is_empty(overlay: Dict[str, Any]) -> bool:
    try:
        import base64
        import io

        import numpy as np
        from PIL import Image

        raw = base64.b64decode(str(overlay["png_url"]).split(",", 1)[1])
        alpha = np.asarray(Image.open(io.BytesIO(raw)).convert("RGBA"))[:, :, 3]
        return not bool(alpha.any())
    except Exception:
        return False


def _dry_run(run_dir: Path, active_path: Path, spec: Dict[str, Any]) -> None:
    result = execute_tool_in_docker(
        run_dir, spec["kernel_code"], default_params(spec.get("controls") or []), active_path, strict=True
    )
    if _all_metrics_zero(result["metrics"]):
        raise ToolRunnerError("Every metric is zero with the default control values; choose defaults that give a meaningful result.")
    if result.get("overlay") and _overlay_is_empty(result["overlay"]):
        raise ToolRunnerError("The overlay is completely empty with the default control values; choose defaults that highlight something.")
    if not (result.get("result_chart") or result.get("table")):
        raise ToolRunnerError("Return at least one of result_chart or table in addition to metrics.")
    spec["dry_run"] = {"elapsed_ms": result.get("elapsed_ms"), "metrics": result["metrics"]}


def _clean_controls(raw: Any) -> List[Dict[str, Any]]:
    controls: List[Dict[str, Any]] = []
    for c in (raw or [])[:3]:
        if not isinstance(c, dict) or not c.get("id"):
            continue
        ctype = str(c.get("control_type") or "slider").lower()
        if ctype not in ("slider", "select", "toggle"):
            ctype = "slider"
        cc: Dict[str, Any] = {
            "id": re.sub(r"[^a-zA-Z0-9_]", "_", str(c["id"])),
            "label": str(c.get("label") or c["id"]),
            "control_type": ctype,
            "unit": str(c.get("unit") or ""),
            "options": [
                {"label": str(o.get("label", o.get("value"))), "value": str(o.get("value"))}
                for o in (c.get("options") or []) if isinstance(o, dict) and o.get("value") is not None
            ],
        }
        for k in ("min", "max", "step", "default"):
            if c.get(k) is not None:
                cc[k] = c[k]
        controls.append(cc)
    return controls


def synthesize_or_load_file_tool(
    task_id: str,
    run_dir: Path,
    question: str,
    active_file: Dict[str, Any],
    siblings: List[Dict[str, Any]],
    result_science: Optional[Dict[str, Any]] = None,
    force_regenerate: bool = False,
    avoid_titles: Optional[List[str]] = None,
    existing_widgets: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Return the verified tool spec (INCLUDING kernel_code) for `active_file`; cached per file."""
    file_name = str(active_file.get("file_name") or "")
    if not file_name:
        raise ToolSynthesisError("active_file has no file_name")
    run_dir = Path(run_dir)

    with _lock_for(str(run_dir.resolve())):
        t_tool_start = time.perf_counter()
        if not force_regenerate:
            cached = load_cached_tool(run_dir, file_name)
            if cached:
                print(
                    f"[Timing][ToolKernel] {task_id}/{file_name} cache hit in {(time.perf_counter() - t_tool_start)*1000:.1f}ms",
                    flush=True,
                )
                return cached

        active_path = resolve_task_raster(run_dir, active_file.get("path") or file_name) or resolve_task_raster(run_dir, file_name)
        if not active_path:
            raise ToolSynthesisError(f"Raster {file_name} not found in {run_dir}")

        from harness.dashboard_planner import _call_dashboard_llm_messages, _extract_json_dict

        file_names = sorted(list_workspace_rasters(run_dir, active_path).keys())
        avoid = list(avoid_titles or []) + cached_tool_titles(run_dir, exclude_file=file_name)
        prompt = _build_prompt(
            question,
            result_science or {},
            active_file,
            siblings,
            file_names,
            installed_packages(),
            avoid,
            existing_widgets=existing_widgets,
        )
        messages: List[Dict[str, str]] = [
            {
                "role": "system",
                "content": (
                    "You are GeoLLM's scientific analysis tool author. You write short, correct, fast NumPy/SciPy/rasterio "
                    "analysis functions for a specific GeoTIFF and its task. Return ONLY valid JSON."
                ),
            },
            {"role": "user", "content": prompt},
        ]

        last_error = ""
        t0 = time.perf_counter()
        for attempt in range(MAX_REPAIR_RETRIES + 1):
            t_llm = time.perf_counter()
            raw = _call_dashboard_llm_messages(messages, temperature=0.5 if attempt == 0 else 0.3)
            llm_s = time.perf_counter() - t_llm
            try:
                data = _extract_json_dict(raw)
                spec = {
                    "tool_title": str(data.get("tool_title") or "Scientific Analysis")[:80],
                    "scientific_goal": str(data.get("scientific_goal") or "")[:240],
                    "action_label": str(data.get("action_label") or "Run Analysis")[:40],
                    "unit": str(data.get("unit") or ""),
                    "controls": _clean_controls(data.get("controls")),
                    "kernel_code": str(data.get("kernel_code") or ""),
                    "target_layer": file_name,
                    "pipeline_op": "kernel",
                }
                t_docker = time.perf_counter()
                _dry_run(run_dir, active_path, spec)
                docker_s = time.perf_counter() - t_docker
                spec["generated_at"] = int(time.time())
                p = _cache_path(run_dir, file_name)
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(json.dumps(spec, indent=2, ensure_ascii=False), encoding="utf-8")
                print(
                    f"[Timing][ToolKernel] {task_id}/{file_name}: '{spec['tool_title']}' OK "
                    f"(attempt {attempt + 1}, llm={llm_s:.2f}s, docker_dry_run={docker_s:.2f}s, "
                    f"total={time.perf_counter() - t0:.2f}s)",
                    flush=True,
                )
                return spec
            except ToolRunnerUnavailable:
                raise
            except Exception as exc:
                last_error = str(exc)
                print(f"[ToolKernel] {task_id}/{file_name} attempt {attempt + 1} failed: {last_error[-400:]}", flush=True)
                if attempt < MAX_REPAIR_RETRIES:
                    messages.append({"role": "assistant", "content": raw})
                    messages.append({
                        "role": "user",
                        "content": (
                            "Running your tool on the real data failed verification:\n"
                            f"{last_error[-1800:]}\n\n"
                            "Return the corrected COMPLETE JSON object (same schema)."
                        ),
                    })
        raise ToolSynthesisError(
            f"Could not synthesize a working scientific tool for {file_name} after {MAX_REPAIR_RETRIES + 1} attempts: {last_error[-300:]}"
        )
