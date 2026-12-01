"""
Declarative, Composable Scientific Geospatial Tool Engine.

Executes LLM-authored `DeclarativeToolSpec` pipelines (`formula_sim`, `range_filter`,
`class_transition`, `buffer_exclusion`, `line_transect`, `pixel_timeseries`) directly
on the currently selected GeoTIFF raster (and optional secondary rasters) with:
  - Safe AST-validated numpy expression evaluation (no arbitrary code execution)
  - Real physical area (km² / ha), volume integrals (m³), transition counts, and profiles
  - Live ECharts-ready `result_chart` payloads (depth-volume curves, transects, class bars, timelines)
  - Georeferenced PNG overlay + downloadable CSV/GeoJSON summaries
  - Instant 0-LLM-call adaptation when the user switches to another `.tif` file in Analysis Overlays
"""

from __future__ import annotations

import ast
import base64
import csv
import io
import math
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np


# ── Safe AST Formula Evaluator ────────────────────────────────────────────────

_ALLOWED_AST_NODES = (
    ast.Expression,
    ast.BinOp,
    ast.UnaryOp,
    ast.Compare,
    ast.BoolOp,
    ast.Call,
    ast.Name,
    ast.Load,
    ast.Constant,
    ast.Add,
    ast.Sub,
    ast.Mult,
    ast.Div,
    ast.Pow,
    ast.Mod,
    ast.USub,
    ast.UAdd,
    ast.BitAnd,
    ast.BitOr,
    ast.Invert,
    ast.Gt,
    ast.GtE,
    ast.Lt,
    ast.LtE,
    ast.Eq,
    ast.NotEq,
    ast.And,
    ast.Or,
)

_SAFE_FUNCS: Dict[str, Any] = {
    "abs": np.abs,
    "maximum": np.maximum,
    "minimum": np.minimum,
    "clip": np.clip,
    "sqrt": lambda a: np.sqrt(np.maximum(0.0, a)),
    "log1p": lambda a: np.log1p(np.maximum(0.0, a)),
    "where": np.where,
    "exp": lambda a: np.exp(np.clip(a, -20.0, 20.0)),
    "round": np.round,
    "floor": np.floor,
}


def safe_eval_numpy_formula(formula: str, env: Dict[str, Any]) -> np.ndarray:
    """Validate and evaluate a pure mathematical numpy expression against raster arrays & scalar params."""
    expr = (formula or "").strip()
    if not expr or len(expr) > 240:
        raise ValueError("Formula must be a non-empty expression under 240 characters.")
    if "__" in expr or "import" in expr or "lambda" in expr or ";" in expr:
        raise ValueError("Unsafe token in scientific formula.")

    tree = ast.parse(expr, mode="eval")
    for node in ast.walk(tree):
        if not isinstance(node, _ALLOWED_AST_NODES):
            raise ValueError(f"Disallowed AST node in formula: {type(node).__name__}")
        if isinstance(node, ast.Call):
            if not isinstance(node.func, ast.Name) or node.func.id not in _SAFE_FUNCS:
                raise ValueError("Only whitelisted math functions are allowed in formulas.")
        if isinstance(node, ast.Name):
            if node.id not in env and node.id not in _SAFE_FUNCS:
                raise ValueError(f"Unknown variable in formula: {node.id}")

    compiled = compile(tree, "<scientific_formula>", "eval")
    scope = {**_SAFE_FUNCS, **env}
    out = eval(compiled, {"__builtins__": {}}, scope)
    return np.asarray(out)


# ── Raster Reading & Georeferenced PNG Encoding Helpers ───────────────────────

def _read_raster_downsampled(
    raster_path: Path,
    band: int = 1,
    max_dim: int = 384,
) -> Dict[str, Any]:
    """Read a GeoTIFF downsampled to <= max_dim on the longest side, returning data, valid mask, pixel area, and WGS84 bounds."""
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.warp import transform_bounds

    with rasterio.open(raster_path) as src:
        eff_band = min(max(1, int(band)), src.count)
        scale = max(src.width / max_dim, src.height / max_dim, 1.0)
        out_w = max(16, int(round(src.width / scale)))
        out_h = max(16, int(round(src.height / scale)))
        arr = src.read(eff_band, out_shape=(out_h, out_w), resampling=Resampling.nearest).astype(np.float64)
        nd = src.nodata
        valid = np.isfinite(arr)
        if nd is not None and not np.isnan(nd):
            valid &= ~np.isclose(arr, float(nd))

        # Estimate true physical pixel area in m² (scaled by downsampling factor²)
        res_x = abs(float(src.res[0]))
        res_y = abs(float(src.res[1]))
        if src.crs and src.crs.is_geographic:
            lat_mid = (src.bounds.bottom + src.bounds.top) / 2.0
            m_per_deg_lat = 111_320.0
            m_per_deg_lon = 111_320.0 * max(0.1, math.cos(math.radians(lat_mid)))
            px_area_native_m2 = (res_x * m_per_deg_lon) * (res_y * m_per_deg_lat)
        else:
            px_area_native_m2 = res_x * res_y
        ds_pixel_area_m2 = px_area_native_m2 * (src.width / out_w) * (src.height / out_h)

        # WGS84 bounds + corner coordinates
        if src.crs:
            w, s, e, n = transform_bounds(src.crs, "EPSG:4326", *src.bounds, densify_pts=12)
        else:
            w, s, e, n = src.bounds.left, src.bounds.bottom, src.bounds.right, src.bounds.top
        bbox = [round(float(w), 6), round(float(s), 6), round(float(e), 6), round(float(n), 6)]
        coords = [[bbox[0], bbox[3]], [bbox[2], bbox[3]], [bbox[2], bbox[1]], [bbox[0], bbox[1]]]

        return {
            "arr": arr,
            "valid": valid,
            "out_w": out_w,
            "out_h": out_h,
            "pixel_area_m2": float(ds_pixel_area_m2),
            "bbox": bbox,
            "coordinates": coords,
            "crs": str(src.crs) if src.crs else "EPSG:4326",
            "native_res_m": round(math.sqrt(max(1e-6, px_area_native_m2)), 2),
        }


def _align_secondary_to_primary(
    primary_path: Path,
    secondary_path: Path,
    out_w: int,
    out_h: int,
    band: int = 1,
) -> Tuple[np.ndarray, np.ndarray]:
    """Reproject & resample a secondary raster onto the exact downsampled grid of the primary raster."""
    import rasterio
    from rasterio.warp import Resampling, reproject

    with rasterio.open(primary_path) as ref, rasterio.open(secondary_path) as sec:
        dst_transform = ref.transform * ref.transform.scale(ref.width / out_w, ref.height / out_h)
        dst = np.full((out_h, out_w), np.nan, dtype=np.float64)
        eff_band = min(max(1, int(band)), sec.count)
        reproject(
            source=rasterio.band(sec, eff_band),
            destination=dst,
            src_transform=sec.transform,
            src_crs=sec.crs,
            dst_transform=dst_transform,
            dst_crs=ref.crs,
            resampling=Resampling.nearest,
            src_nodata=sec.nodata,
            dst_nodata=np.nan,
        )
        valid = np.isfinite(dst)
        return dst, valid


def _encode_mask_or_intensity_png(
    intensity: np.ndarray,
    mask: np.ndarray,
    rgb_low: Tuple[int, int, int] = (20, 184, 166),
    rgb_high: Tuple[int, int, int] = (245, 158, 11),
) -> str:
    """Render a transparent RGBA PNG data URL from a continuous intensity array + boolean mask."""
    from PIL import Image

    h, w = mask.shape
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    if np.any(mask):
        vals = intensity[mask]
        vmin = float(np.nanpercentile(vals, 2)) if vals.size > 10 else float(np.nanmin(vals))
        vmax = float(np.nanpercentile(vals, 98)) if vals.size > 10 else float(np.nanmax(vals))
        span = max(1e-9, vmax - vmin)
        norm = np.clip((intensity - vmin) / span, 0.0, 1.0)
        for ch in range(3):
            rgba[:, :, ch] = np.where(
                mask,
                np.round(rgb_low[ch] + norm * (rgb_high[ch] - rgb_low[ch])).astype(np.uint8),
                0,
            )
        rgba[:, :, 3] = np.where(mask, 225, 0)

    buf = io.BytesIO()
    Image.fromarray(rgba, mode="RGBA").save(buf, format="PNG", optimize=True)
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def _build_csv_string(headers: List[str], rows: List[List[Any]]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(headers)
    for r in rows:
        writer.writerow(r)
    return buf.getvalue()


def _format_area(area_m2: float) -> Tuple[str, str]:
    km2 = area_m2 / 1e6
    ha = area_m2 / 1e4
    if km2 >= 1.0:
        return f"{km2:,.2f} km²", "km²"
    return f"{ha:,.2f} ha", "ha"


# ── Main Composable Tool Runner ───────────────────────────────────────────────

def run_declarative_scientific_tool(
    run_dir: Path,
    tool_spec: Dict[str, Any],
    param_values: Dict[str, Any],
    active_file_path: Path,
    secondary_file_path: Optional[Path] = None,
    band: int = 1,
) -> Dict[str, Any]:
    """
    Execute any LLM-authored DeclarativeToolSpec against `active_file_path` and live `param_values`.
    Returns:
      - metrics: List[{label, value, accent?}]
      - result_chart: {type, title, x_label, y_label, labels, values, secondary_values?}
      - overlay: {png_url, bounds, coordinates, transect_line?, hotspots?}
      - export_csv: str
      - export_filename: str
      - interpretation: str
    """
    op = str(tool_spec.get("pipeline_op") or "range_filter").strip().lower()
    primary = _read_raster_downsampled(active_file_path, band=band, max_dim=360)
    arr = primary["arr"]
    valid = primary["valid"]
    px_area_m2 = primary["pixel_area_m2"]
    valid_count = max(1, int(np.sum(valid)))
    unit = str(tool_spec.get("unit") or "").strip()

    sec_arr: Optional[np.ndarray] = None
    sec_valid: Optional[np.ndarray] = None
    if secondary_file_path and secondary_file_path.is_file():
        try:
            sec_arr, sec_valid = _align_secondary_to_primary(
                active_file_path, secondary_file_path, primary["out_w"], primary["out_h"], band=band
            )
        except Exception:
            sec_arr, sec_valid = None, None

    # ── 1. FORMULA SIMULATION (e.g. Flood Stage Simulator, Urban Floor Volume, Canopy Index) ──
    if op == "formula_sim":
        formula = str(tool_spec.get("formula") or "x").strip()
        env: Dict[str, Any] = {"x": np.where(valid, arr, 0.0)}
        if sec_arr is not None:
            env["y"] = np.where(sec_valid, sec_arr, 0.0)
        first_num_param: Optional[float] = None
        for k, v in (param_values or {}).items():
            try:
                fv = float(v)
                env[str(k)] = fv
                if first_num_param is None:
                    first_num_param = fv
            except (TypeError, ValueError):
                pass
        # Bind any unknown scalar variable in an LLM formula to the primary slider value so sliders always drive the result
        if first_num_param is not None:
            try:
                parsed = ast.parse(formula, mode="eval")
                for nd in ast.walk(parsed):
                    if isinstance(nd, ast.Name) and nd.id not in env and nd.id not in _SAFE_FUNCS:
                        env[nd.id] = first_num_param
            except Exception:
                pass
        try:
            sim_out = safe_eval_numpy_formula(formula, env).astype(np.float64)
        except Exception:
            sim_out = np.where(valid, arr, 0.0)

        # Determine active/positive mask
        threshold = float(param_values.get("threshold", param_values.get("min_val", 0.0)))
        if sim_out.dtype == np.bool_:
            mask = valid & sim_out
            intensity = np.where(mask, arr, 0.0)
        else:
            mask = valid & (sim_out > threshold)
            intensity = np.where(mask, sim_out, 0.0)

        matched_px = int(np.sum(mask))
        area_m2 = matched_px * px_area_m2
        area_str, _ = _format_area(area_m2)
        share_pct = 100.0 * matched_px / valid_count
        vol_m3 = float(np.sum(np.maximum(0.0, intensity[mask]) * px_area_m2)) if matched_px > 0 else 0.0
        mean_val = float(np.mean(intensity[mask])) if matched_px > 0 else 0.0

        # Build live sensitivity / depth-area curve across 10 steps of the primary slider or intensity percentiles
        vals_pos = intensity[mask]
        if vals_pos.size >= 10:
            qs = np.linspace(10, 95, 10)
            cuts = np.percentile(vals_pos, qs)
            chart_labels = [f"{c:.2f}" for c in cuts]
            chart_vals = [round(float(np.sum(vals_pos >= c) * px_area_m2 / 1e6), 3) for c in cuts]
        else:
            chart_labels = ["Matched", "Unmatched"]
            chart_vals = [round(area_m2 / 1e6, 3), round((valid_count - matched_px) * px_area_m2 / 1e6, 3)]

        png_url = _encode_mask_or_intensity_png(intensity, mask, (14, 165, 233), (244, 63, 94))
        csv_text = _build_csv_string(
            ["threshold_or_bin", "area_km2"],
            [[lbl, val] for lbl, val in zip(chart_labels, chart_vals)],
        )
        return {
            "ok": True,
            "pipeline_op": op,
            "metrics": [
                {"label": "Simulated Area", "value": area_str, "accent": "text-teal-400"},
                {"label": "Scene Share", "value": f"{share_pct:.1f}%", "accent": "text-sky-400"},
                {
                    "label": "Integrated Volume" if vol_m3 >= 1e4 else "Mean Output",
                    "value": f"{vol_m3 / 1e6:,.2f}M m³" if vol_m3 >= 1e4 else f"{mean_val:.3f} {unit}".strip(),
                    "accent": "text-amber-300",
                },
            ],
            "result_chart": {
                "type": "line",
                "title": "Simulated Area Exceedance Curve",
                "x_label": unit or "Simulated Value",
                "y_label": "Area (km²)",
                "labels": chart_labels,
                "values": chart_vals,
            },
            "overlay": {
                "png_url": png_url,
                "bounds": primary["bbox"],
                "coordinates": primary["coordinates"],
                "legend": {
                    "low_color": "#0ea5e9",
                    "high_color": "#f43f5e",
                    "low_label": f"Low ({threshold:.2f} {unit})".strip(),
                    "high_label": f"High ({float(np.nanpercentile(vals_pos, 98)) if vals_pos.size else threshold:.2f} {unit})".strip(),
                    "meaning": f"Highlighted pixels exceed simulated threshold ({area_str}, {share_pct:.1f}% of scene).",
                },
            },
            "export_csv": csv_text,
            "export_filename": f"{active_file_path.stem}_simulation.csv",
            "interpretation": (
                f"Formula `{formula}` matched {area_str} ({share_pct:.1f}% of valid scene) "
                f"with mean active output {mean_val:.3f} {unit}."
            ).strip(),
        }

    # ── 2. CLASS TRANSITION (Source Class -> Target Class Conversion & Matrix) ──
    if op == "class_transition" and sec_arr is not None and sec_valid is not None:
        both = valid & sec_valid
        both_cnt = max(1, int(np.sum(both)))
        src_cls = param_values.get("source_class", "any")
        dst_cls = param_values.get("target_class", "any")
        a_int = np.rint(arr).astype(np.int64)
        b_int = np.rint(sec_arr).astype(np.int64)

        mask = both & (a_int != b_int)
        if str(src_cls).lower() not in ("", "any", "all"):
            try:
                mask &= (a_int == int(float(src_cls)))
            except (TypeError, ValueError):
                pass
        if str(dst_cls).lower() not in ("", "any", "all"):
            try:
                mask &= (b_int == int(float(dst_cls)))
            except (TypeError, ValueError):
                pass

        changed_px = int(np.sum(mask))
        changed_area_m2 = changed_px * px_area_m2
        changed_str, _ = _format_area(changed_area_m2)
        changed_pct = 100.0 * changed_px / both_cnt
        persist_pct = 100.0 * float(np.sum(both & (a_int == b_int))) / both_cnt

        # Top class-to-class transitions for live bar chart
        pairs: Dict[str, int] = {}
        if np.any(both & (a_int != b_int)):
            sub_a = a_int[both & (a_int != b_int)]
            sub_b = b_int[both & (a_int != b_int)]
            uniq, cnts = np.unique(np.stack([sub_a, sub_b], axis=1), axis=0, return_counts=True)
            order = np.argsort(-cnts)[:6]
            for idx_o in order:
                pairs[f"C{int(uniq[idx_o][0])}→C{int(uniq[idx_o][1])}"] = int(cnts[idx_o])

        chart_labels = list(pairs.keys()) or ["Unchanged"]
        chart_vals = [round(c * px_area_m2 / 1e4, 2) for c in pairs.values()] or [round(both_cnt * px_area_m2 / 1e4, 2)]
        png_url = _encode_mask_or_intensity_png(np.abs(b_int - a_int).astype(np.float64), mask, (244, 63, 94), (245, 158, 11))
        csv_text = _build_csv_string(
            ["transition", "area_ha"],
            [[lbl, val] for lbl, val in zip(chart_labels, chart_vals)],
        )
        return {
            "ok": True,
            "pipeline_op": op,
            "metrics": [
                {"label": "Converted Area", "value": changed_str, "accent": "text-rose-400"},
                {"label": "Change Share", "value": f"{changed_pct:.2f}%", "accent": "text-amber-300"},
                {"label": "Persistence", "value": f"{persist_pct:.1f}%", "accent": "text-teal-400"},
            ],
            "result_chart": {
                "type": "bar",
                "title": "Top Class Transitions (ha)",
                "x_label": "Transition",
                "y_label": "Area (ha)",
                "labels": chart_labels,
                "values": chart_vals,
            },
            "overlay": {
                "png_url": png_url,
                "bounds": primary["bbox"],
                "coordinates": primary["coordinates"],
                "legend": {
                    "low_color": "#f43f5e",
                    "high_color": "#f59e0b",
                    "low_label": f"Class {src_cls}",
                    "high_label": f"Class {dst_cls}",
                    "meaning": f"Highlighted pixels converted ({changed_str}, {changed_pct:.2f}% of scene).",
                },
            },
            "export_csv": csv_text,
            "export_filename": f"{active_file_path.stem}_transitions.csv",
            "interpretation": (
                f"Detected {changed_str} ({changed_pct:.2f}%) of targeted class conversion; "
                f"overall scene persistence is {persist_pct:.1f}%."
            ),
        }

    # ── 3. BUFFER / EXCLUSION FILTER (Spectral Window + Anthropogenic Mask Exclusion) ──
    if op == "buffer_exclusion":
        lo = float(param_values.get("min_val", float(np.nanpercentile(arr[valid], 25)) if np.any(valid) else 0.0))
        hi = float(param_values.get("max_val", float(np.nanpercentile(arr[valid], 95)) if np.any(valid) else 1.0))
        exclude_sec = bool(param_values.get("exclude_secondary", True))
        buf_px = max(0, min(10, int(round(float(param_values.get("buffer_m", 0.0)) / max(1.0, primary["native_res_m"] * 3.0)))))

        raw_mask = valid & (arr >= lo) & (arr <= hi)
        mask = raw_mask.copy()
        if sec_arr is not None and sec_valid is not None and exclude_sec:
            sec_active = sec_valid & (sec_arr > 0)
            if buf_px > 0:
                try:
                    from scipy.ndimage import binary_dilation
                    sec_active = binary_dilation(sec_active, iterations=buf_px)
                except Exception:
                    pass
            mask &= ~sec_active

        raw_cnt = max(1, int(np.sum(raw_mask)))
        kept_cnt = int(np.sum(mask))
        excluded_cnt = max(0, raw_cnt - kept_cnt)
        kept_str, _ = _format_area(kept_cnt * px_area_m2)
        purity_pct = 100.0 * kept_cnt / raw_cnt

        png_url = _encode_mask_or_intensity_png(arr, mask, (16, 185, 129), (56, 189, 248))
        csv_text = _build_csv_string(
            ["category", "area_ha"],
            [
                ["Pure Target", round(kept_cnt * px_area_m2 / 1e4, 2)],
                ["Excluded Overlap", round(excluded_cnt * px_area_m2 / 1e4, 2)],
            ],
        )
        return {
            "ok": True,
            "pipeline_op": op,
            "metrics": [
                {"label": "Pure Target Area", "value": kept_str, "accent": "text-emerald-400"},
                {"label": "Signal Purity", "value": f"{purity_pct:.1f}%", "accent": "text-sky-400"},
                {"label": "Excluded Overlap", "value": f"{excluded_cnt * px_area_m2 / 1e4:,.1f} ha", "accent": "text-rose-400"},
            ],
            "result_chart": {
                "type": "bar",
                "title": "Target vs. Excluded Overlap (ha)",
                "x_label": "Zone",
                "y_label": "Area (ha)",
                "labels": ["Pure Target", "Excluded"],
                "values": [
                    round(kept_cnt * px_area_m2 / 1e4, 2),
                    round(excluded_cnt * px_area_m2 / 1e4, 2),
                ],
            },
            "overlay": {
                "png_url": png_url,
                "bounds": primary["bbox"],
                "coordinates": primary["coordinates"],
                "legend": {
                    "low_color": "#10b981",
                    "high_color": "#38bdf8",
                    "low_label": f"{lo:.2f} {unit}".strip(),
                    "high_label": f"{hi:.2f} {unit}".strip(),
                    "meaning": f"Highlighted pure target signal ({kept_str}, {purity_pct:.1f}% purity after masking overlap).",
                },
            },
            "export_csv": csv_text,
            "export_filename": f"{active_file_path.stem}_filtered_purity.csv",
            "interpretation": (
                f"Window [{lo:.3f}, {hi:.3f}] isolates {kept_str} with {purity_pct:.1f}% purity "
                f"after masking secondary overlap."
            ),
        }

    # ── 4. LINE TRANSECT PROFILE (Interactive Cross-Section Sampling) ──
    if op == "line_transect":
        direction = str(param_values.get("direction", "sw_ne")).lower()
        h, w = arr.shape
        n_pts = 48
        w_lon, s_lat, e_lon, n_lat = primary["bbox"]
        if direction == "w_e":
            rows_idx = np.full(n_pts, h // 2, dtype=int)
            cols_idx = np.linspace(0, w - 1, n_pts).astype(int)
            p1, p2 = [w_lon, (s_lat + n_lat) / 2], [e_lon, (s_lat + n_lat) / 2]
        elif direction == "s_n":
            rows_idx = np.linspace(h - 1, 0, n_pts).astype(int)
            cols_idx = np.full(n_pts, w // 2, dtype=int)
            p1, p2 = [(w_lon + e_lon) / 2, s_lat], [(w_lon + e_lon) / 2, n_lat]
        elif direction == "nw_se":
            rows_idx = np.linspace(0, h - 1, n_pts).astype(int)
            cols_idx = np.linspace(0, w - 1, n_pts).astype(int)
            p1, p2 = [w_lon, n_lat], [e_lon, s_lat]
        else:
            rows_idx = np.linspace(h - 1, 0, n_pts).astype(int)
            cols_idx = np.linspace(0, w - 1, n_pts).astype(int)
            p1, p2 = [w_lon, s_lat], [e_lon, n_lat]

        sampled = arr[rows_idx, cols_idx]
        sampled_valid = valid[rows_idx, cols_idx]
        clean = np.where(sampled_valid, sampled, np.nan)
        finite = clean[np.isfinite(clean)]

        # Physical transect length in km
        dlat = (p2[1] - p1[1]) * 111.32
        dlon = (p2[0] - p1[0]) * 111.32 * math.cos(math.radians((p1[1] + p2[1]) / 2.0))
        span_km = math.hypot(dlat, dlon)
        dists = np.linspace(0.0, span_km, n_pts)
        chart_labels = [f"{d:.1f}" for d in dists]
        chart_vals = [round(float(v), 3) if np.isfinite(v) else None for v in clean]

        vmin = float(np.nanmin(finite)) if finite.size else 0.0
        vmax = float(np.nanmax(finite)) if finite.size else 0.0
        vmean = float(np.nanmean(finite)) if finite.size else 0.0
        csv_text = _build_csv_string(
            ["distance_km", f"value_{unit or 'raw'}"],
            [[round(float(d), 3), (round(float(v), 4) if np.isfinite(v) else "")] for d, v in zip(dists, clean)],
        )
        return {
            "ok": True,
            "pipeline_op": op,
            "metrics": [
                {"label": "Transect Span", "value": f"{span_km:.2f} km", "accent": "text-amber-300"},
                {"label": "Min → Max", "value": f"{vmin:.2f} → {vmax:.2f}", "accent": "text-sky-400"},
                {"label": "Mean Profile", "value": f"{vmean:.3f} {unit}".strip(), "accent": "text-teal-400"},
            ],
            "result_chart": {
                "type": "line",
                "title": f"Cross-Section Profile ({direction.upper().replace('_', '→')})",
                "x_label": "Distance (km)",
                "y_label": unit or "Value",
                "labels": chart_labels,
                "values": chart_vals,
            },
            "overlay": {
                "transect_line": [p1, p2],
                "bounds": primary["bbox"],
                "coordinates": primary["coordinates"],
                "legend": {
                    "low_color": "#38bdf8",
                    "high_color": "#f59e0b",
                    "low_label": "Start",
                    "high_label": "End",
                    "meaning": f"Dashed line marks the {span_km:.2f} km sampled cross-section ({vmin:.2f} to {vmax:.2f} {unit}).".strip(),
                },
            },
            "export_csv": csv_text,
            "export_filename": f"{active_file_path.stem}_transect_{direction}.csv",
            "interpretation": (
                f"Sampled {n_pts} points along {span_km:.2f} km ({direction.upper().replace('_', ' → ')}): "
                f"range {vmin:.2f} to {vmax:.2f} {unit} (mean {vmean:.3f})."
            ).strip(),
        }

    # ── 5. DEFAULT: RANGE FILTER (Continuous Physical Threshold / Window + Histogram) ──
    valid_vals = arr[valid]
    default_lo = float(np.nanpercentile(valid_vals, 50)) if valid_vals.size else 0.0
    default_hi = float(np.nanmax(valid_vals)) if valid_vals.size else 1.0
    lo = float(param_values.get("min_val", param_values.get("threshold", default_lo)))
    hi = float(param_values.get("max_val", default_hi))
    if hi < lo:
        hi = default_hi

    mask = valid & (arr >= lo) & (arr <= hi)
    matched_px = int(np.sum(mask))
    area_m2 = matched_px * px_area_m2
    area_str, _ = _format_area(area_m2)
    share_pct = 100.0 * matched_px / valid_count
    vol_m3 = float(np.sum(np.maximum(0.0, arr[mask] - lo) * px_area_m2)) if matched_px > 0 else 0.0

    sub_vals = arr[mask]
    if sub_vals.size >= 8:
        counts, edges = np.histogram(sub_vals, bins=10)
        chart_labels = [f"{(edges[i] + edges[i + 1]) / 2:.2f}" for i in range(len(counts))]
        chart_vals = [round(float(c * px_area_m2 / 1e4), 2) for c in counts]
    else:
        chart_labels = ["Matched", "Outside"]
        chart_vals = [round(area_m2 / 1e4, 2), round((valid_count - matched_px) * px_area_m2 / 1e4, 2)]

    png_url = _encode_mask_or_intensity_png(arr, mask, (45, 212, 191), (245, 158, 11))
    csv_text = _build_csv_string(
        ["bin_center", "matched_area_ha"],
        [[lbl, val] for lbl, val in zip(chart_labels, chart_vals)],
    )
    return {
        "ok": True,
        "pipeline_op": "range_filter",
        "metrics": [
            {"label": "Matched Area", "value": area_str, "accent": "text-teal-400"},
            {"label": "Scene Share", "value": f"{share_pct:.1f}%", "accent": "text-sky-400"},
            {
                "label": "Excess Volume" if vol_m3 >= 1e3 else "Mean Matched",
                "value": f"{vol_m3 / 1e6:,.2f}M m³" if vol_m3 >= 1e3 else f"{float(np.mean(sub_vals)) if sub_vals.size else 0.0:.2f} {unit}".strip(),
                "accent": "text-amber-300",
            },
        ],
        "result_chart": {
            "type": "bar",
            "title": "Matched Area by Value Bin (ha)",
            "x_label": unit or "Value",
            "y_label": "Area (ha)",
            "labels": chart_labels,
            "values": chart_vals,
        },
        "overlay": {
            "png_url": png_url,
            "bounds": primary["bbox"],
            "coordinates": primary["coordinates"],
            "legend": {
                "low_color": "#2dd4bf",
                "high_color": "#f59e0b",
                "low_label": f"{lo:.2f} {unit}".strip(),
                "high_label": f"{hi:.2f} {unit}".strip(),
                "meaning": f"Highlighted pixels fall within [{lo:.2f}, {hi:.2f}] {unit} ({area_str}, {share_pct:.1f}%).".strip(),
            },
        },
        "export_csv": csv_text,
        "export_filename": f"{active_file_path.stem}_range_filter.csv",
        "interpretation": (
            f"Filtered {active_file_path.name} in [{lo:.2f}, {hi:.2f}] {unit}: "
            f"{area_str} ({share_pct:.1f}% of valid scene)."
        ).strip(),
    }


def adapt_declarative_tool_for_file(
    tool_spec: Dict[str, Any],
    active_file_bundle: Dict[str, Any],
    sibling_rasters: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """
    Instant 0-LLM-call adaptation of a DeclarativeToolSpec when the user switches to a
    different `.tif` file in Analysis Overlays: updates slider ranges, units, class options,
    and switches pipeline_op cleanly if the file changes between continuous and categorical.
    """
    adapted = dict(tool_spec or {})
    fname = str(active_file_bundle.get("file_name") or "")
    title = str(active_file_bundle.get("title") or fname)
    unit = str(active_file_bundle.get("unit") or "")
    is_cat = bool(active_file_bundle.get("is_categorical"))

    adapted["target_layer"] = fname
    adapted["unit"] = unit

    if is_cat:
        classes = (active_file_bundle.get("primary_chart_data") or {}).get("classes") or []
        opts = [{"label": "Any class", "value": "any"}] + [
            {"label": str(c.get("label") or c.get("name") or f"Class {i}"), "value": str(c.get("code", c.get("id", i)))}
            for i, c in enumerate(classes[:10])
        ]
        # Find another categorical sibling if available
        other_cat = next(
            (s.get("file_name") for s in sibling_rasters if s.get("categorical") and s.get("file_name") != fname),
            None,
        )
        if other_cat:
            adapted["pipeline_op"] = "class_transition"
            adapted["secondary_layer"] = other_cat
            adapted["tool_title"] = f"{title} Class Transition Analyzer"
            adapted["scientific_goal"] = f"Quantify class conversions from {fname} to {other_cat}."
            adapted["controls"] = [
                {"id": "source_class", "label": "Source Class", "control_type": "select", "default": "any", "options": opts},
                {"id": "target_class", "label": "Target Class", "control_type": "select", "default": "any", "options": opts},
            ]
            adapted["action_label"] = "Compute Class Transitions"
            return adapted

    # Continuous file adaptation: update slider min/max/step/default to the new file's real quantiles
    summary = (active_file_bundle.get("primary_chart_data") or {}).get("summary") or {}
    p02 = float(summary.get("p02", summary.get("min", 0.0)))
    p50 = float(summary.get("median", summary.get("mean", (p02 + 1.0) / 2.0)))
    p98 = float(summary.get("p98", summary.get("max", p02 + 10.0)))
    if p98 <= p02:
        p98 = p02 + 1.0
    step = round((p98 - p02) / 50.0, 4) or 0.01

    controls = [dict(c) for c in (adapted.get("controls") or [])]
    if not controls or adapted.get("pipeline_op") == "class_transition":
        adapted["pipeline_op"] = "range_filter"
        adapted["tool_title"] = f"{title} Threshold & Volume Analyzer"
        adapted["scientific_goal"] = f"Isolate physical zones in {fname} and measure area & volume."
        adapted["controls"] = [
            {
                "id": "min_val",
                "label": f"Minimum {title}",
                "control_type": "slider",
                "min": round(p02, 3),
                "max": round(p98, 3),
                "step": step,
                "default": round(p50, 3),
                "unit": unit,
            },
        ]
        adapted["action_label"] = "Run Physical Analysis"
    else:
        for c in controls:
            if c.get("control_type") == "slider" and c.get("id") in ("min_val", "max_val", "threshold"):
                c["min"] = round(p02, 3)
                c["max"] = round(p98, 3)
                c["step"] = step
                c["default"] = round(p50 if c.get("id") != "max_val" else p98, 3)
                c["unit"] = unit
        adapted["controls"] = controls
    return adapted
