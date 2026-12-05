"""
Production Scientific Tool Engine — Docker-Only, Zero-Fallback, Zero-Hardcoding.

All legacy hardcoded `pipeline_op` branches (`range_filter`, `formula_sim`,
`class_transition`, `buffer_exclusion`, `line_transect`) have been removed.

Every scientific tool is an LLM-authored, dry-run-verified Python micro-kernel
(`run_analysis(active_path, sibling_paths, params)`) cached per GeoTIFF file in
`runs/<task_id>/tool_kernels/<file_stem>.json` and executed strictly inside the
dedicated read-only, network-less `geollm-tool-runner` Docker container.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import rasterio

from harness.tool_docker_runner import (
    ToolRunnerError,
    ToolRunnerUnavailable,
    execute_tool_in_docker,
)
from harness.tool_synthesizer import (
    ToolSynthesisError,
    load_cached_tool,
    public_tool_spec,
    synthesize_or_load_file_tool,
)


def _raster_domain_signature(path: Path) -> Optional[Tuple[bool, set]]:
    """
    Fast (<10ms) downsampled statistical signature of a GeoTIFF:
    returns `(is_discrete, unique_int_set)` with zero hardcoded filenames.
    """
    try:
        with rasterio.open(path) as src:
            scale = max(1, int(max(src.width, src.height) / 128))
            arr = src.read(
                1,
                out_shape=(max(1, src.height // scale), max(1, src.width // scale)),
            ).astype("float64")
            nd = src.nodata
        mask = np.isfinite(arr)
        if nd is not None and np.isfinite(nd):
            mask &= (arr != nd)
        vals = arr[mask]
        if vals.size == 0:
            return None
        uniq = np.unique(vals)
        is_discrete = bool(uniq.size <= 24 and np.all(uniq == np.floor(uniq)))
        int_set = {int(u) for u in uniq} if is_discrete else set()
        return is_discrete, int_set
    except Exception:
        return None


def _resolve_compatible_layer(
    run_dir: Path,
    requested_path: Path,
    target_layer_name: str,
) -> Path:
    """
    Ensure a task-level scientific tool micro-kernel only executes on a raster
    statistically compatible with its verified `target_layer` (e.g., discrete
    masks with overlapping class IDs, or continuous-to-continuous). If the user
    clicks an incompatible layer (e.g., a continuous spectral/depth raster while
    the task tool operates on a discrete land-cover or overlap mask), anchor
    execution cleanly to `target_layer` instead of returning empty/zero output.
    """
    if not target_layer_name or requested_path.name == target_layer_name:
        return requested_path

    candidates = [
        requested_path.parent / target_layer_name,
        run_dir / "outputs" / target_layer_name,
        run_dir / target_layer_name,
    ]
    target_path = next((p for p in candidates if p.is_file()), None)
    if target_path is None:
        return requested_path

    sig_target = _raster_domain_signature(target_path)
    sig_req = _raster_domain_signature(requested_path)
    if sig_target is None or sig_req is None:
        return requested_path

    t_disc, t_vals = sig_target
    r_disc, r_vals = sig_req
    if t_disc != r_disc:
        return target_path
    if t_disc and r_disc and not (t_vals & r_vals):
        return target_path
    return requested_path


def run_declarative_scientific_tool(
    run_dir: Path,
    tool_spec: Dict[str, Any],
    param_values: Dict[str, Any],
    active_file_path: Path,
    secondary_file_path: Optional[Path] = None,
    band: int = 1,
) -> Dict[str, Any]:
    """
    Execute the server-cached Docker scientific micro-kernel for `active_file_path`.
    NEVER executes client-supplied code and NEVER falls back to in-process execution
    or hardcoded tool pipelines.
    """
    del secondary_file_path, band  # Tools read any sibling raster via sibling_paths inside Docker
    run_dir = Path(run_dir)
    active_file_path = Path(active_file_path)

    cached = load_cached_tool(run_dir, active_file_path.name)
    if not cached or not cached.get("kernel_code"):
        raise ToolRunnerError(
            f"No verified Docker tool kernel cached for '{active_file_path.name}'. "
            f"Click Regenerate or re-select the layer in Analysis Overlays to synthesize one."
        )

    effective_path = _resolve_compatible_layer(
        run_dir,
        active_file_path,
        str(cached.get("target_layer") or ""),
    )
    return execute_tool_in_docker(
        run_dir=run_dir,
        kernel_code=cached["kernel_code"],
        param_values=dict(param_values or {}),
        active_file_path=effective_path,
        strict=False,
    )


def adapt_declarative_tool_for_file(
    task_id: str,
    run_dir: Path,
    question: str,
    active_file_bundle: Dict[str, Any],
    sibling_rasters: List[Dict[str, Any]],
    result_science: Optional[Dict[str, Any]] = None,
    force_regenerate: bool = False,
) -> Dict[str, Any]:
    """
    0-LLM-call instant file switch: reuse the task's cached Docker tool kernel
    (synthesized once during dashboard generation / Regenerate) and update its
    `target_layer` to the newly selected GeoTIFF file when statistically
    compatible, or keep the verified `target_layer` when incompatible.
    """
    run_dir = Path(run_dir)
    file_name = str(active_file_bundle.get("file_name") or "")
    cached = load_cached_tool(run_dir, file_name) if not force_regenerate else None
    if not cached:
        cached = synthesize_or_load_file_tool(
            task_id=task_id,
            run_dir=run_dir,
            question=question,
            active_file=active_file_bundle,
            siblings=sibling_rasters,
            result_science=result_science,
            force_regenerate=force_regenerate,
        )
    pub = public_tool_spec(cached)
    if file_name:
        req_path = run_dir / "outputs" / file_name
        if not req_path.is_file():
            req_path = run_dir / file_name
        eff_path = _resolve_compatible_layer(
            run_dir,
            req_path,
            str(cached.get("target_layer") or ""),
        )
        pub["target_layer"] = eff_path.name
    return pub


__all__ = [
    "ToolRunnerError",
    "ToolRunnerUnavailable",
    "ToolSynthesisError",
    "run_declarative_scientific_tool",
    "adapt_declarative_tool_for_file",
]
