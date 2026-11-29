"""
Structured, Bounded Scientific Evidence Collector for GeoLLM A2UI.

Zero domain hardcoding:
- Recursively inspects `result.json` (`statistics`, `change_detection`,
  `key_findings`, `analyses_performed`, `scientific_warning`, `interpretation`,
  `uncertainty`, `limitations`, `datasets`, `output_artifacts`) without
  discarding nested scientific metrics or dumping raw multi-MB arrays.
- Automatically detects & extracts dict-of-dicts time series (`by_date`, `dates`,
  `class_area_by_year`), dict-of-dicts transition / category matrices
  (`2020_to_2026_transition_counts`, `transition_matrix`), and parallel-array
  series (`dates` + `areas_km2`) into `/datasets/<name>`.
- Filters out per-date raw pixel-counter and internal threshold noise so genuine
  scientific summary metrics are never crowded out.
- Preserves parent section context (`Elevation Min`, `Slope P90`) and infers
  physical units accurately (`km²`, `ha`, `m³`, `m²`, `m`, `°`, `°C`, `%`, `cells`).
- Computes exact raster telemetry (CRS, WGS84 bounds, dimensions, resolution,
  NoData %, continuous stats + 10-bin histogram OR per-class % + area_km2)
  plus an enriched workspace inventory of sibling `.tif` outputs.
- Inspects GeoJSON vectors from BOTH `outputs/` and `staged_inputs/` (geometry
  types, feature counts, attribute summaries, bounds).
- Inspects CSV tables and builds named `/datasets/<key>` arrays for `BarList`
  and `SparkChart`.
- Integrates `harness.timeline_service.load_enriched_timeline` and
  `harness.dem_discovery.has_3d_capability`.
"""

from __future__ import annotations

import csv
import json
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from harness.dem_discovery import has_3d_capability
from harness.science_stats import (
    compute_bivariate_scatter,
    compute_cdf_curve,
    compute_correlation_matrix,
    compute_distribution_stats,
    compute_multiband_boxplot,
    compute_multiband_correlation_matrix,
    compute_raster_distribution_and_cdf,
    compute_zonal_boxplot,
    extract_matrix_2d_from_transitions,
)
from harness.timeline_service import load_enriched_timeline

_PALETTE = [
    "#38bdf8",  # sky
    "#2dd4bf",  # teal
    "#f59e0b",  # amber
    "#f43f5e",  # rose
    "#a78bfa",  # violet
    "#34d399",  # emerald
    "#fb923c",  # orange
    "#60a5fa",  # blue
]

_DIMENSIONLESS_INDEX_RE = re.compile(
    r"\b(ndvi|msavi2?|ndmi|ndwi|mndwi|ibi|bsi|ui|twi|evi|savi|nbr|albedo|fraction|index|ratio)\b",
    re.IGNORECASE,
)

_DATE_KEY_RE = re.compile(r"^(?:19|20)\d{2}(?:[-_]\d{2}(?:[-_]\d{2})?)?$")


def humanize_key(raw: str) -> str:
    clean = re.sub(r"[_\-]+", " ", str(raw or "")).strip()
    if not clean:
        return "Metric"
    acronyms = {"ndvi", "ndwi", "mndwi", "ndmi", "msavi", "msavi2", "ibi", "bsi", "ui", "twi", "evi", "savi", "nbr", "dem", "dsm", "dtm", "chm", "uhi", "lst", "sar", "rgb", "osm", "crs", "aoi", "qa", "scl"}
    words = []
    for w in clean.split():
        wl = w.lower()
        if wl in ("km2", "m2", "m3", "ha", "pct", "m", "cm", "mm", "deg", "degrees", "c"):
            continue
        words.append(
            w.upper()
            if (wl in acronyms or (len(w) <= 3 and w.isalpha() and wl not in ("min", "max", "net", "top", "low", "by", "to", "of", "vs", "in")))
            else w.capitalize()
        )
    return " ".join(words) or clean.capitalize()


def infer_unit_from_key(key: str) -> str:
    kl = key.lower()
    tokens = [t for t in re.split(r"[^a-z0-9]+", kl) if t]

    # Temperature
    if kl.endswith("_c") or "_temp_c" in kl or "_delta_c" in kl or "anomaly_c" in kl or "celsius" in kl:
        return "°C"
    # Area & Volume
    if "km2" in tokens or "area_km2" in kl:
        return "km²"
    if "m3" in tokens or "storage_m3" in kl or "volume_m3" in kl:
        return "m³"
    if "m2" in tokens or "area_m2" in kl:
        return "m²"
    if "ha" in tokens or "hectares" in tokens or "area_ha" in kl:
        return "ha"
    if "km" in tokens:
        return "km"
    # Angles / Slope
    if "deg" in tokens or "degrees" in tokens or "slope_deg" in kl:
        return "°"
    # Percentage (explicitly exclude 'percentile')
    if (
        "pct" in tokens
        or "percent" in tokens
        or ("percent" in kl and "percentile" not in kl)
    ):
        return "%"
    # Dimensionless spectral/terrain indices must NOT be assigned 'm'
    if _DIMENSIONLESS_INDEX_RE.search(kl) and not any(t in tokens for t in ("ha", "km2", "m2", "m3", "pixels", "cells")):
        return ""
    # Elevation / Depth / Height / Length in meters (supports parent prefix like elevation_m_min)
    if (
        "m" in tokens
        or kl.endswith("_m")
        or "_depth_m" in kl
        or "_elevation_m" in kl
        or "_height_m" in kl
        or "_cutoff_m" in kl
    ):
        return "m"
    if "cells" in tokens:
        return "cells"
    if "pixels" in tokens:
        return "px"
    return ""


def format_metric_value(val: float, unit: str = "") -> str:
    abs_v = abs(val)
    if abs_v >= 1_000_000:
        num_s = f"{val / 1_000_000:.2f}M"
    elif abs_v >= 10_000:
        num_s = f"{val:,.0f}"
    elif abs_v >= 100:
        num_s = f"{val:.1f}"
    elif abs_v >= 1:
        num_s = f"{val:.2f}"
    elif abs_v == 0:
        num_s = "0"
    else:
        num_s = f"{val:.3f}"
    return f"{num_s} {unit}".strip()


def _clean_text(val: Any, max_chars: int = 280) -> str:
    """Convert narrative/list/dict metadata into clean readable prose (never raw Python repr)."""
    if val is None:
        return ""
    if isinstance(val, str):
        s = val
    elif isinstance(val, list):
        parts: List[str] = []
        for item in val[:5]:
            if isinstance(item, str):
                parts.append(item.strip())
            elif isinstance(item, dict):
                kv = [f"{humanize_key(k)}: {v}" for k, v in list(item.items())[:4] if not isinstance(v, (dict, list))]
                if kv:
                    parts.append(", ".join(kv))
        s = " • ".join(p for p in parts if p)
    elif isinstance(val, dict):
        kv = [f"{humanize_key(k)}: {v}" for k, v in list(val.items())[:5] if not isinstance(v, (dict, list))]
        s = ", ".join(kv)
    else:
        s = str(val)
    s = re.sub(r"\s+", " ", s).strip()
    if len(s) > max_chars:
        s = s[: max_chars - 1].rsplit(" ", 1)[0] + "…"
    return s


def find_outputs_dir(run_dir: Path, raster_file: Optional[Path] = None) -> Path:
    if raster_file is not None and raster_file.exists():
        try:
            in_run_dir = raster_file.resolve().is_relative_to(run_dir.resolve())
        except Exception:
            in_run_dir = False
        if in_run_dir:
            if raster_file.parent.name == "outputs":
                return raster_file.parent
            for parent in raster_file.parents:
                if parent.name == "outputs" and parent.resolve().is_relative_to(run_dir.resolve()):
                    return parent
    for ad in sorted(run_dir.glob("attempt_*"), reverse=True):
        od = ad / "outputs"
        if od.is_dir() and any(od.iterdir()):
            return od
    if (run_dir / "scratch" / "outputs").is_dir() and any((run_dir / "scratch" / "outputs").iterdir()):
        return run_dir / "scratch" / "outputs"
    if (run_dir / "outputs").is_dir() and any((run_dir / "outputs").iterdir()):
        return run_dir / "outputs"
    if (run_dir / "scratch" / "outputs").is_dir():
        return run_dir / "scratch" / "outputs"
    if (run_dir / "outputs").is_dir():
        return run_dir / "outputs"
    return run_dir


def resolve_primary_workspace_raster(run_dir: Path) -> Optional[Path]:
    """
    Auto-resolve the primary thematic GeoTIFF for a workspace when no specific
    file has been clicked yet. Prefers analytical/thematic rasters (e.g. change,
    transition, classification, accumulation, corridor, index) over raw RGB frames.
    """
    outputs_dir = find_outputs_dir(run_dir, None)
    tifs: List[Path] = []
    for folder in (outputs_dir, run_dir / "outputs", run_dir / "scratch" / "outputs", run_dir / "staged_inputs"):
        if folder.is_dir():
            for tf in sorted(folder.glob("*.tif")) + sorted(folder.glob("*.tiff")):
                if tf.is_file() and tf not in tifs:
                    tifs.append(tf)
    if not tifs:
        return None

    def _score_primary(p: Path) -> Tuple[int, str]:
        s = p.stem.lower()
        # Deprioritize raw RGB animation base frames
        if any(k in s for k in ("rgb_frame", "truecolor_frame", "base_frame")):
            return (3, s)
        # Prioritize primary thematic change / transition / classification / scientific layers
        if any(k in s for k in ("change", "transition", "class", "landcover", "accumulation", "corridor", "wetness", "ndvi", "water", "temperature", "canopy", "chm")):
            return (0, s)
        return (1, s)

    tifs.sort(key=_score_primary)
    return tifs[0]


def _compute_active_raster_telemetry(
    raster_file: Path,
    rel_path: str,
    stats_data: Dict[str, Any],
    band: int,
) -> Dict[str, Any]:
    """Compute complete metadata, stats, class shares, and histogram for the active GeoTIFF."""
    import numpy as np
    import rasterio
    from rasterio.warp import transform_bounds

    raw_stats = stats_data.get("stats") if isinstance(stats_data.get("stats"), dict) else {}
    is_classified = bool(stats_data.get("is_classified") or stats_data.get("is_categorical"))
    raw_classes = stats_data.get("classes") or []
    units = str(stats_data.get("units") or stats_data.get("unit") or "")
    if units.lower() == "units":
        units = ""

    band_count = int(stats_data.get("band_count") or stats_data.get("count") or 1)
    band_labels = stats_data.get("band_labels") or [f"Band {i}" for i in range(1, band_count + 1)]
    default_cmap = str(stats_data.get("recommended_cmap") or stats_data.get("default_cmap") or "viridis")

    meta: Dict[str, Any] = {
        "title": humanize_key(raster_file.stem),
        "file_name": raster_file.name,
        "path": rel_path,
        "dimensions": [stats_data.get("width"), stats_data.get("height")],
        "crs": stats_data.get("crs") or "EPSG:4326",
        "bounds_wgs84": None,
        "pixel_size_m": None,
        "band_count": band_count,
        "active_band": band,
        "band_labels": band_labels[:16],
        "band_description": stats_data.get("band_description") or "",
        "artifact_description": stats_data.get("artifact_description") or "",
        "unit": units,
        "is_categorical": is_classified,
        "is_rgb": False,
        "default_cmap": default_cmap,
        "min": raw_stats.get("min", stats_data.get("min")),
        "max": raw_stats.get("max", stats_data.get("max")),
        "p2": raw_stats.get("p02", raw_stats.get("p2", stats_data.get("p2"))),
        "p98": raw_stats.get("p98", stats_data.get("p98")),
        "mean": raw_stats.get("mean", stats_data.get("mean")),
        "median": raw_stats.get("median", stats_data.get("median")),
        "nodata_pct": 0.0,
        "valid_pct": 100.0,
        "std": raw_stats.get("std", stats_data.get("std")),
        "iqr": raw_stats.get("iqr", stats_data.get("iqr")),
        "classes": [],
        "histogram": [],
        "distribution": None,
        "cdf": None,
    }

    try:
        with rasterio.open(raster_file) as src:
            eff_band = min(max(1, band), src.count)
            meta["dimensions"] = [src.width, src.height]
            meta["crs"] = str(src.crs) if src.crs else "EPSG:4326"
            if src.crs:
                try:
                    wb = transform_bounds(src.crs, "EPSG:4326", *src.bounds)
                    meta["bounds_wgs84"] = [round(float(x), 5) for x in wb]
                except Exception:
                    pass

            stem_l = raster_file.stem.lower()
            is_rgb = (
                src.count >= 3
                and (str(src.dtypes[0]) == "uint8" or any(k in stem_l for k in ("rgb", "truecolor", "true_color", "natural_color")))
                and not is_classified
            )
            meta["is_rgb"] = is_rgb

            res_x, res_y = src.res
            if src.crs and src.crs.is_geographic:
                mid_lat = (src.bounds.bottom + src.bounds.top) / 2.0
                px_m_x = abs(res_x) * 111320.0 * max(0.1, float(np.cos(np.radians(mid_lat))))
                px_m_y = abs(res_y) * 110540.0
                px_m = (px_m_x + px_m_y) / 2.0
                px_area_km2 = (px_m_x * px_m_y) / 1e6
            else:
                px_m = (abs(res_x) + abs(res_y)) / 2.0
                px_area_km2 = (abs(res_x) * abs(res_y)) / 1e6
            meta["pixel_size_m"] = round(float(px_m), 1)

            scale = max(1, int(max(src.width, src.height) / 512))
            arr = src.read(
                eff_band,
                out_shape=(max(1, src.height // scale), max(1, src.width // scale)),
            ).astype("float64")
            nd = src.nodata
            valid_mask = np.isfinite(arr)
            if nd is not None and np.isfinite(nd):
                valid_mask &= (arr != nd)
            total_px = max(1, arr.size)
            valid_px = int(valid_mask.sum())
            nodata_pct = round(100.0 * (1.0 - valid_px / total_px), 1)
            meta["nodata_pct"] = nodata_pct
            meta["valid_pct"] = round(100.0 - nodata_pct, 1)
            valid_vals = arr[valid_mask]

            if valid_vals.size > 0:
                if meta["min"] is None:
                    meta["min"] = round(float(np.min(valid_vals)), 4)
                if meta["max"] is None:
                    meta["max"] = round(float(np.max(valid_vals)), 4)
                if meta["mean"] is None:
                    meta["mean"] = round(float(np.mean(valid_vals)), 4)
                if meta["median"] is None:
                    meta["median"] = round(float(np.median(valid_vals)), 4)
                if meta["p2"] is None:
                    meta["p2"] = round(float(np.percentile(valid_vals, 2)), 4)
                if meta["p98"] is None:
                    meta["p98"] = round(float(np.percentile(valid_vals, 98)), 4)

                if is_classified and raw_classes:
                    scale_area = px_area_km2 * (scale * scale)
                    cls_list: List[Dict[str, Any]] = []
                    for idx_c, c in enumerate(raw_classes[:24]):
                        if not isinstance(c, dict):
                            continue
                        cid = c.get("value", c.get("id"))
                        if cid is None:
                            continue
                        cnt = int(np.sum(np.rint(valid_vals) == int(round(float(cid)))))
                        if cnt == 0 and len(raw_classes) > 6:
                            continue
                        pct = round(100.0 * cnt / max(1, valid_px), 1)
                        area_km2 = round(cnt * scale_area, 2)
                        lbl = str(c.get("label") or f"Class {cid}")
                        is_unchanged = "unchanged" in lbl.lower() or (
                            "→" in lbl and [x.strip() for x in lbl.split("→")][0] == [x.strip() for x in lbl.split("→")][-1]
                        ) or (
                            "->" in lbl and [x.strip() for x in lbl.split("->")][0] == [x.strip() for x in lbl.split("->")][-1]
                        )
                        cls_list.append({
                            "id": int(round(float(cid))),
                            "label": lbl,
                            "value": pct,
                            "area_km2": area_km2,
                            "unit": "%",
                            "color": c.get("color") or _PALETTE[idx_c % len(_PALETTE)],
                            "group": "unchanged" if is_unchanged else "class",
                        })
                    cls_list.sort(key=lambda x: x["value"], reverse=True)
                    meta["classes"] = cls_list
                elif not is_rgb:
                    p02 = float(np.percentile(valid_vals, 2))
                    p98 = float(np.percentile(valid_vals, 98))
                    hi = p98 if p98 > p02 else float(np.max(valid_vals))
                    lo = p02 if hi > p02 else float(np.min(valid_vals))
                    if hi <= lo:
                        hi = lo + 1.0
                    counts, edges = np.histogram(np.clip(valid_vals, lo, hi), bins=10, range=(lo, hi))
                    total_c = max(1, int(counts.sum()))
                    max_pct = max((100.0 * int(c) / total_c for c in counts), default=1.0) or 1.0
                    bins_out: List[Dict[str, Any]] = []
                    for i_b, cnt in enumerate(counts):
                        bmin = float(edges[i_b])
                        bmax = float(edges[i_b + 1])
                        pct = round(100.0 * int(cnt) / total_c, 1)
                        mid = (bmin + bmax) / 2.0
                        bins_out.append({
                            "label": f"{mid:.0f}" if abs(hi - lo) >= 20 else f"{mid:.2f}",
                            "min": round(bmin, 4),
                            "max": round(bmax, 4),
                            "pct": pct,
                            "norm": round(min(100.0, (pct / max_pct) * 100.0), 1),
                        })
                    meta["histogram"] = bins_out
                    dist_obj = compute_distribution_stats(
                        valid_vals,
                        unit=units,
                        title=f"{meta['title']} Distribution",
                    )
                    meta["distribution"] = dist_obj
                    meta["cdf"] = compute_cdf_curve(
                        valid_vals,
                        unit=units,
                        title=f"{meta['title']} Exceedance (CDF)",
                    )
                    if dist_obj.get("summary"):
                        s_d = dist_obj["summary"]
                        meta["std"] = s_d.get("std")
                        meta["iqr"] = s_d.get("iqr")
                        meta["skewness"] = s_d.get("skewness")
                        meta["p05"] = s_d.get("p05")
                        meta["p10"] = s_d.get("p10")
                        meta["p25"] = s_d.get("p25")
                        meta["p75"] = s_d.get("p75")
                        meta["p90"] = s_d.get("p90")
                        meta["p95"] = s_d.get("p95")
    except Exception:
        pass

    px_s = f"{meta['pixel_size_m']:.1f} m" if isinstance(meta.get("pixel_size_m"), (int, float)) else str(meta.get("crs") or "EPSG:4326")
    dims = meta.get("dimensions") or [None, None]
    dim_s = f"{dims[0]}×{dims[1]} px" if dims[0] and dims[1] else f"{meta.get('valid_pct', 100.0):.1f}% valid"
    meta["resolution_label"] = px_s
    meta["dimensions_label"] = dim_s
    meta["coverage_label"] = f"{meta.get('valid_pct', 100.0):.1f}%"

    if meta["is_categorical"] and meta["classes"]:
        top_c = meta["classes"][0]
        meta["primary_stat_label"] = "Dominant Class"
        meta["primary_stat_value"] = f"{top_c['value']:.1f}%"
        meta["primary_stat_sub"] = str(top_c["label"])[:36]
        meta["range_stat_label"] = "Active Classes"
        meta["range_stat_value"] = f"{len(meta['classes'])} classes"
        meta["range_stat_sub"] = f"{top_c.get('area_km2', 0):.2f} km² top"
    else:
        u_str = f" {units}".rstrip()
        mean_v = meta.get("mean")
        med_v = meta.get("median")
        p2_v = meta.get("p2")
        p98_v = meta.get("p98")
        meta["primary_stat_label"] = "Mean"
        meta["primary_stat_value"] = f"{float(mean_v):.2f}{u_str}" if isinstance(mean_v, (int, float)) else px_s
        meta["primary_stat_sub"] = f"Median {float(med_v):.2f}{u_str}" if isinstance(med_v, (int, float)) else dim_s
        meta["range_stat_label"] = "Range (2–98%)"
        meta["range_stat_value"] = (
            f"{float(p2_v):.2f}–{float(p98_v):.2f}"
            if isinstance(p2_v, (int, float)) and isinstance(p98_v, (int, float))
            else f"{meta.get('valid_pct', 100.0):.1f}%"
        )
        meta["range_stat_sub"] = units or "continuous"

    return meta


def _collect_sibling_rasters(
    outputs_dir: Path,
    active_file: Path,
    artifact_descriptions: Optional[Dict[str, str]] = None,
) -> List[Dict[str, Any]]:
    """Summarize all sibling GeoTIFFs in `outputs_dir` joined with `result.json` descriptions."""
    import rasterio

    desc_map = artifact_descriptions or {}
    siblings: List[Dict[str, Any]] = []
    if not outputs_dir.is_dir():
        return siblings
    import numpy as np

    tifs = sorted(outputs_dir.glob("*.tif")) + sorted(outputs_dir.glob("*.tiff"))
    for tf in tifs[:14]:
        # Skip raw RGB animation frames if thematic rasters exist
        if len(tifs) > 4 and any(k in tf.stem.lower() for k in ("rgb_frame", "truecolor_frame")):
            continue
        try:
            with rasterio.open(tf) as src:
                btags = src.tags(1) or {}
                tags = src.tags() or {}
                unit = btags.get("units") or tags.get("units") or ""
                entry: Dict[str, Any] = {
                    "file_name": tf.name,
                    "is_active": tf.resolve() == active_file.resolve(),
                    "title": humanize_key(tf.stem),
                    "description": desc_map.get(tf.name, ""),
                    "bands": src.count,
                    "dimensions": [src.width, src.height],
                    "dtype": str(src.dtypes[0]),
                    "unit": str(unit) if unit else "",
                }
                # Real per-layer statistics so the LLM can ground thresholds & recipes in actual data
                scale = min(1.0, 256 / max(src.height, src.width))
                arr = src.read(
                    1,
                    out_shape=(max(1, int(src.height * scale)), max(1, int(src.width * scale))),
                    resampling=rasterio.enums.Resampling.nearest,
                    masked=True,
                )
                vals = np.asarray(arr.compressed(), dtype=np.float64)
                vals = vals[np.isfinite(vals)]
                if vals.size:
                    p02, p50, p98 = [float(x) for x in np.percentile(vals, [2, 50, 98])]
                    entry.update({
                        "valid_pct": round(100.0 * vals.size / max(1, arr.size), 1),
                        "min": round(float(vals.min()), 5),
                        "max": round(float(vals.max()), 5),
                        "mean": round(float(vals.mean()), 5),
                        "p02": round(p02, 5),
                        "median": round(p50, 5),
                        "p98": round(p98, 5),
                    })
                    uniq = np.unique(vals)
                    if uniq.size <= 24 and bool(np.all(uniq == np.floor(uniq))):
                        labels: Dict[str, str] = {}
                        for tk, tv in {**tags, **btags}.items():
                            mk = re.match(r"^(?:class|label|category|cat|val|value|code)[_-]?(-?\d+)$", str(tk).strip(), re.I)
                            if mk and str(tv).strip():
                                labels[mk.group(1)] = str(tv).strip()[:40]
                        entry["categorical"] = True
                        entry["class_values"] = [int(u) for u in uniq.tolist()]
                        if labels:
                            entry["class_labels"] = {k: v for k, v in labels.items() if int(k) in entry["class_values"]}
                siblings.append(entry)
        except Exception:
            continue
    return siblings


def _collect_geojson_vectors(run_dir: Path, outputs_dir: Path) -> List[Dict[str, Any]]:
    """Discover GeoJSON vector layers across `outputs/` and `staged_inputs/` with attribute summaries."""
    cwd = Path.cwd()
    candidates: List[Tuple[Path, str]] = []
    seen: set[Path] = set()

    for folder, src_label in ((outputs_dir, "output"), (run_dir / "staged_inputs", "staged_input")):
        if folder.is_dir():
            for gj in sorted(folder.glob("*.geojson")):
                rp = gj.resolve()
                if rp not in seen:
                    seen.add(rp)
                    candidates.append((gj, src_label))

    vectors_out: List[Dict[str, Any]] = []
    for idx, (gj, src_label) in enumerate(candidates[:8]):
        try:
            if gj.stat().st_size > 12 * 1024 * 1024:
                continue
            gdata = json.loads(gj.read_text(encoding="utf-8", errors="ignore"))
            feats = gdata.get("features") if isinstance(gdata, dict) else None
            if not isinstance(feats, list):
                continue
            cnt = len(feats)
            geom_types: Dict[str, int] = {}
            attr_counts: Dict[str, Dict[str, int]] = {}

            for f in feats[:1500]:
                if not isinstance(f, dict):
                    continue
                gt = (f.get("geometry") or {}).get("type")
                if gt:
                    geom_types[str(gt)] = geom_types.get(str(gt), 0) + 1
                props = f.get("properties")
                if isinstance(props, dict):
                    for pk, pv in list(props.items())[:8]:
                        if pv is None or pk.lower() in ("id", "osm_id", "fid", "gid", "uid", "name"):
                            continue
                        if isinstance(pv, str) and len(pv) <= 32:
                            bucket = attr_counts.setdefault(pk, {})
                            bucket[pv] = bucket.get(pv, 0) + 1

            top_attr: Optional[Dict[str, Any]] = None
            for ak, bucket in attr_counts.items():
                if 1 < len(bucket) <= 20:
                    sorted_b = sorted(bucket.items(), key=lambda x: -x[1])[:5]
                    top_attr = {
                        "field": ak,
                        "top_values": [{"label": k, "count": v} for k, v in sorted_b],
                    }
                    break

            try:
                gj_rel = gj.relative_to(cwd).as_posix()
            except ValueError:
                gj_rel = str(gj)
            try:
                url_rel = gj.resolve().relative_to((cwd / "runs").resolve()).as_posix()
                gj_url = f"/runs/{url_rel}"
            except ValueError:
                gj_url = ""

            vectors_out.append({
                "id": gj_rel,
                "label": humanize_key(gj.stem),
                "value": cnt,
                "unit": "feat",
                "color": _PALETTE[idx % len(_PALETTE)],
                "path": gj_rel,
                "url": gj_url,
                "source": src_label,
                "geometry_types": list(geom_types.keys()),
                "attribute_summary": top_attr,
            })
        except Exception:
            continue
    return vectors_out


def _collect_outputs_class_map(outputs_dir: Path) -> Dict[int, str]:
    """Read integer class/transition labels dynamically from sibling GeoTIFF tags in `outputs_dir`."""
    cmap: Dict[int, str] = {}
    if not outputs_dir.is_dir():
        return cmap
    try:
        import rasterio
    except Exception:
        return cmap
    for tf in sorted(outputs_dir.glob("*.tif"))[:12]:
        try:
            with rasterio.open(tf) as src:
                for tag_dict in (src.tags() or {}, src.tags(1) if src.count >= 1 else {}):
                    for tk, tv in tag_dict.items():
                        if not tv or not str(tv).strip():
                            continue
                        mk = re.match(r"^(?:class|label|category|cat|val|value|code)[_-]?(-?\d+)$", str(tk).strip(), re.I)
                        if mk:
                            cid = int(mk.group(1))
                            lbl = str(tv).strip()
                            lbl = re.sub(r"\s+to\s+", " → ", lbl, flags=re.I)
                            if cid not in cmap:
                                cmap[cid] = lbl[0].upper() + lbl[1:]
        except Exception:
            continue
    return cmap


def _clean_transition_label(raw_key: str, class_map: Optional[Dict[int, str]] = None) -> str:
    """Clean coded transition keys like '1:Green -> 3:Bare' or '3_to_2' into readable labels."""
    s = str(raw_key or "").strip()
    if "->" in s or "→" in s:
        sep = "->" if "->" in s else "→"
        parts = [re.sub(r"^\d+\s*:\s*", "", p.strip()) for p in s.split(sep)]
        parts = [re.sub(r"\s+proxy$", "", p, flags=re.I).strip() for p in parts]
        return " → ".join(parts)
    m_to = re.match(r"^(\d+)\s*(?:_to_|to|-)\s*(\d+)$", s, re.I)
    if m_to:
        f_id, t_id = int(m_to.group(1)), int(m_to.group(2))
        if class_map:
            tc = f_id * 10 + t_id
            if tc in class_map:
                return class_map[tc]
            if f_id in class_map and t_id in class_map:
                return f"{class_map[f_id]} → {class_map[t_id]}"
        return f"{f_id} → {t_id}"
    return humanize_key(s)


def _extract_result_science(
    outputs_dir: Path,
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """
    Extract lossless, bounded scientific evidence and named chart/bar datasets
    from `result.json` across the entire workspace without domain hardcoding.
    """
    science: Dict[str, Any] = {
        "has_result_json": False,
        "status": None,
        "confidence": None,
        "quantitative_metrics": [],
        "key_findings": [],
        "analyses_performed": [],
        "scientific_warning": "",
        "limitations": "",
        "uncertainty": "",
        "interpretation": "",
        "summary": "",
        "datasets_provenance": [],
        "artifact_descriptions": {},
    }
    named_datasets: Dict[str, Any] = {}

    res_path = outputs_dir / "result.json"
    if not res_path.is_file():
        return science, named_datasets

    outputs_class_map = _collect_outputs_class_map(outputs_dir)

    try:
        rj = json.loads(res_path.read_text(encoding="utf-8", errors="ignore"))
        if not isinstance(rj, dict):
            return science, named_datasets
    except Exception:
        return science, named_datasets

    science["has_result_json"] = True
    science["status"] = rj.get("status")
    science["confidence"] = str(rj["confidence"]) if rj.get("confidence") is not None else None

    # 1. Clean narrative & caveat fields
    science["summary"] = _clean_text(rj.get("summary") or rj.get("answer") or rj.get("conclusion"), 280)
    science["scientific_warning"] = _clean_text(rj.get("scientific_warning") or rj.get("warnings"), 260)
    science["limitations"] = _clean_text(rj.get("limitations") or rj.get("caveats"), 260)
    science["uncertainty"] = _clean_text(rj.get("uncertainty"), 220)
    interp_raw = rj.get("interpretation")
    if isinstance(interp_raw, dict):
        if not science["confidence"] and interp_raw.get("confidence"):
            science["confidence"] = str(interp_raw.get("confidence"))[:64]
        meaning = interp_raw.get("physical_meaning") or interp_raw.get("meaning") or interp_raw
        science["interpretation"] = _clean_text(meaning, 240)
    else:
        science["interpretation"] = _clean_text(interp_raw, 240)

    # 2. Key findings & analyses performed
    raw_kf = rj.get("key_findings")
    if isinstance(raw_kf, list):
        for item in raw_kf[:6]:
            cleaned = _clean_text(item, 190)
            if cleaned:
                science["key_findings"].append(cleaned)
    elif raw_kf:
        cleaned = _clean_text(raw_kf, 220)
        if cleaned:
            science["key_findings"].append(cleaned)

    raw_ap = rj.get("analyses_performed") or rj.get("methodology") or rj.get("method")
    if isinstance(raw_ap, list):
        for step in raw_ap[:6]:
            cs = _clean_text(step, 150)
            if cs:
                science["analyses_performed"].append(cs)
    elif raw_ap:
        cs = _clean_text(raw_ap, 200)
        if cs:
            science["analyses_performed"].append(cs)

    # 3. Source datasets provenance & output_artifacts descriptions
    if isinstance(rj.get("datasets"), list):
        for ds in rj["datasets"][:5]:
            if isinstance(ds, dict):
                science["datasets_provenance"].append({
                    "file": ds.get("file") or ds.get("name"),
                    "crs": ds.get("crs"),
                    "dimensions": ds.get("dimensions"),
                    "sensor": ds.get("sensor"),
                    "date": ds.get("date"),
                })
    elif isinstance(rj.get("datasets"), dict):
        ds_d = rj["datasets"]
        science["datasets_provenance"].append({
            "sensor": ds_d.get("sensor"),
            "crs": ds_d.get("crs"),
            "dates": ds_d.get("dates"),
        })

    if isinstance(rj.get("output_artifacts"), list):
        for oa in rj["output_artifacts"]:
            if isinstance(oa, dict):
                fn = oa.get("file") or oa.get("filename") or oa.get("name")
                desc = oa.get("description")
                if fn and desc:
                    science["artifact_descriptions"][Path(str(fn)).name] = str(desc)

    # 4. Structure-aware extraction of scalar quantitative metrics & chart/bar datasets
    seen_metric_keys: set[str] = set()
    raw_candidates: List[Dict[str, Any]] = []

    def _extract_list_dataset(list_key: str, rows: List[Dict[str, Any]]) -> None:
        if len(named_datasets) >= 8 or not rows:
            return
        sample = rows[0]
        cols = list(sample.keys())
        date_col = next((c for c in cols if any(t in c.lower() for t in ("date", "year", "period", "time"))), None)
        label_col = next((c for c in cols if any(t in c.lower() for t in ("label", "transition", "class", "name", "category", "type"))), None)
        num_cols = [
            c for c in cols
            if c not in (date_col, label_col, "row", "col", "index", "id", "longitude", "latitude", "lon", "lat", "centroid_lon", "centroid_lat", "previous_date")
            and isinstance(sample.get(c), (int, float))
            and not isinstance(sample.get(c), bool)
        ]
        if not num_cols:
            return
        val_col = next(
            (c for c in num_cols if any(p in c.lower() for p in ("area_km2", "area_ha", "area", "pct", "percent", "contributing", "value", "mean", "depth", "storage"))),
            num_cols[0],
        )
        unit = infer_unit_from_key(val_col)
        ds_name = re.sub(r"[^a-z0-9_]", "_", list_key.lower()).strip("_") or f"table_{len(named_datasets)}"
        if ds_name in named_datasets:
            return

        if date_col and len(rows) >= 2:
            labels = [str(r.get(date_col, ""))[:10] for r in rows[:24] if isinstance(r.get(val_col), (int, float))]
            values = [round(float(r.get(val_col, 0.0)), 3) for r in rows[:24] if isinstance(r.get(val_col), (int, float))]
            if len(values) >= 2:
                named_datasets[ds_name] = {
                    "kind": "series",
                    "title": humanize_key(list_key),
                    "metric": humanize_key(val_col),
                    "unit": unit,
                    "labels": labels,
                    "values": values,
                }
        else:
            bar_items: List[Dict[str, Any]] = []
            for idx_r, r in enumerate(rows[:10]):
                if not isinstance(r.get(val_col), (int, float)):
                    continue
                if label_col and r.get(label_col):
                    lbl = str(r[label_col])
                elif "from" in r and "to" in r:
                    lbl = f"{r['from']} → {r['to']}"
                elif "centroid_lat" in r and "centroid_lon" in r:
                    depth_s = f" · {float(r['max_fill_depth_m']):.1f}m deep" if isinstance(r.get("max_fill_depth_m"), (int, float)) else ""
                    lbl = f"Patch #{idx_r + 1} ({float(r['centroid_lat']):.3f}°, {float(r['centroid_lon']):.3f}°){depth_s}"
                elif "latitude" in r and "longitude" in r:
                    lbl = f"({float(r['latitude']):.3f}°, {float(r['longitude']):.3f}°)"
                else:
                    lbl = f"Item #{idx_r + 1}"
                item_dict: Dict[str, Any] = {
                    "id": f"{ds_name}_{idx_r}",
                    "label": lbl,
                    "value": round(float(r[val_col]), 2),
                    "unit": unit,
                    "color": _PALETTE[idx_r % len(_PALETTE)],
                }
                lat_v = r.get("centroid_lat", r.get("latitude", r.get("lat")))
                lon_v = r.get("centroid_lon", r.get("longitude", r.get("lon")))
                if isinstance(lat_v, (int, float)) and isinstance(lon_v, (int, float)):
                    item_dict["lat"] = float(lat_v)
                    item_dict["lon"] = float(lon_v)
                if isinstance(r.get("bbox"), list) and len(r["bbox"]) >= 4:
                    item_dict["bbox"] = [float(x) for x in r["bbox"][:4]]
                bar_items.append(item_dict)
            if bar_items:
                named_datasets[ds_name] = {
                    "kind": "bars",
                    "title": humanize_key(list_key),
                    "metric": humanize_key(val_col),
                    "unit": unit,
                    "items": bar_items,
                }

    def _try_extract_dict_table(dict_key: str, obj: Dict[str, Any]) -> bool:
        """
        Detect and convert dict-of-dicts tables in `result.json` into named datasets:
        1. Date-keyed dict-of-dicts (`by_date`, `dates`, `class_area_by_year`) -> time-series `SparkChart`
           AND latest-date class breakdown `BarList`.
        2. Category/Transition-keyed dict-of-dicts (`2020_to_2026_transition_counts`, `transition_matrix`)
           -> ranked `BarList`.
        Returns True if `obj` was consumed as a structured multi-row table (so its raw cells don't pollute scalar metrics).
        """
        if not obj or not all(isinstance(v, dict) for v in obj.values()):
            return False

        keys = list(obj.keys())
        # Case A: Date-keyed dictionary (e.g. "2020-05-20", "2018", etc.)
        if len(keys) >= 2 and all(_DATE_KEY_RE.match(str(k).strip()) for k in keys):
            date_keys = sorted(keys)
            first_val = obj[date_keys[0]]

            # Subcase A1: Nested `class_areas` dict inside each date (like task_2 `statistics.dates`)
            if isinstance(first_val.get("class_areas"), dict):
                all_classes = list(first_val["class_areas"].keys())
                for cls_idx, cls_name in enumerate(all_classes[:3]):
                    vals: List[float] = []
                    lbls: List[str] = []
                    unit = "ha"
                    for dk in date_keys:
                        c_entry = (obj[dk].get("class_areas") or {}).get(cls_name)
                        if isinstance(c_entry, dict):
                            v = c_entry.get("area_km2", c_entry.get("area_ha", c_entry.get("share_of_valid_percent")))
                            if isinstance(v, (int, float)):
                                vals.append(round(float(v), 2))
                                lbls.append(str(dk)[:10])
                                unit = "km²" if "area_km2" in c_entry else ("ha" if "area_ha" in c_entry else "%")
                    if len(vals) >= 2:
                        ds_slug = re.sub(r"[^a-z0-9_]", "_", f"trend_{cls_name}".lower()).strip("_")[:28]
                        if ds_slug not in named_datasets and len(named_datasets) < 8:
                            named_datasets[ds_slug] = {
                                "kind": "series",
                                "title": f"{humanize_key(cls_name)} Trajectory",
                                "metric": f"Area ({unit})",
                                "unit": unit,
                                "labels": lbls,
                                "values": vals,
                            }
                return True

            # Subcase A2: Class code sub-dicts inside each year (like task_3 `class_area_by_year["2018"]["1"]`)
            if all(isinstance(v, dict) for v in first_val.values()):
                sub_keys = list(first_val.keys())
                for sk in sub_keys[:3]:
                    sample_sub = first_val[sk]
                    cls_title = str(sample_sub.get("class") or sample_sub.get("label") or f"Class {sk}")
                    val_k = next((k for k in ("area_km2", "area_ha", "pct", "pixels") if isinstance(sample_sub.get(k), (int, float))), None)
                    if not val_k:
                        continue
                    unit = infer_unit_from_key(val_k)
                    vals = []
                    lbls = []
                    for dk in date_keys:
                        sv = (obj[dk].get(sk) or {}).get(val_k)
                        if isinstance(sv, (int, float)):
                            vals.append(round(float(sv), 2))
                            lbls.append(str(dk)[:10])
                    if len(vals) >= 2:
                        ds_slug = re.sub(r"[^a-z0-9_]", "_", f"yearly_{cls_title}".lower()).strip("_")[:28]
                        if ds_slug not in named_datasets and len(named_datasets) < 8:
                            named_datasets[ds_slug] = {
                                "kind": "series",
                                "title": f"{cls_title[:32]} ({date_keys[0]}–{date_keys[-1]})",
                                "metric": humanize_key(val_k),
                                "unit": unit,
                                "labels": lbls,
                                "values": vals,
                            }
                return True

            # Subcase A3: Flat numeric properties per date (like task_5 `by_date["2020-05-20"]["green_vegetation_ha"]`)
            cand_fields = [
                k for k, v in first_val.items()
                if isinstance(v, (int, float))
                and not isinstance(v, bool)
                and not any(skip in k.lower() for skip in ("valid_land_pixels", "valid_land_area", "valid_pixels", "change_vs_first", "loss_vs_first"))
            ]
            for cf in cand_fields[:3]:
                vals = []
                lbls = []
                for dk in date_keys:
                    sv = obj[dk].get(cf)
                    if isinstance(sv, (int, float)):
                        vals.append(round(float(sv), 3))
                        lbls.append(str(dk)[:10])
                if len(vals) >= 2:
                    unit = infer_unit_from_key(cf)
                    ds_slug = re.sub(r"[^a-z0-9_]", "_", f"series_{cf}".lower()).strip("_")[:28]
                    if ds_slug not in named_datasets and len(named_datasets) < 8:
                        named_datasets[ds_slug] = {
                            "kind": "series",
                            "title": f"{humanize_key(cf)} ({date_keys[0][:4]}–{date_keys[-1][:4]})",
                            "metric": humanize_key(cf),
                            "unit": unit,
                            "labels": lbls,
                            "values": vals,
                        }
            return True

        # Case B: Transition / Category matrix dict-of-dicts (e.g. `2020_to_2026_transition_counts`, `transition_matrix`)
        if len(keys) >= 2:
            first_row = obj[keys[0]]
            # Check if nested Date-pair -> Transition dict (like task_5 `transition_matrices_consecutive_dates`)
            if all(isinstance(v, dict) for v in first_row.values()) and any("_to_" in str(k) for k in keys):
                last_period_k = keys[-1]
                _try_extract_dict_table(last_period_k, obj[last_period_k])
                return True

            val_col = next(
                (c for c in ("area_km2", "area_ha", "percent_of_common_valid", "pct_common_land", "pct", "pixels") if isinstance(first_row.get(c), (int, float))),
                None,
            )
            if val_col:
                unit = infer_unit_from_key(val_col)
                items: List[Dict[str, Any]] = []
                for idx_k, (rk, rv) in enumerate(obj.items()):
                    if not isinstance(rv, dict) or not isinstance(rv.get(val_col), (int, float)):
                        continue
                    if "from" in rv and "to" in rv:
                        f_s = str(rv["from"]).split("(")[0].strip()
                        t_s = str(rv["to"]).split("(")[0].strip()
                        lbl = f"{f_s} → {t_s}"
                        is_same = f_s.lower() == t_s.lower()
                    else:
                        lbl = _clean_transition_label(rk, outputs_class_map)
                        parts_arrow = [x.strip().lower() for x in lbl.split("→")]
                        m_same_code = re.match(r"^(\d+)\s*(?:_to_|to|-)\s*(\d+)$", str(rk).strip(), re.I)
                        is_same = (
                            (len(parts_arrow) == 2 and parts_arrow[0] == parts_arrow[1])
                            or (bool(m_same_code) and m_same_code.group(1) == m_same_code.group(2))
                            or ("persistent" in lbl.lower())
                        )
                    items.append({
                        "id": f"tr_{idx_k}",
                        "label": lbl,
                        "value": round(float(rv[val_col]), 2),
                        "unit": unit,
                        "is_unchanged": is_same,
                    })
                if items:
                    # Prioritize actual transitions (changes) first if there are > 4 items, then sort by magnitude
                    changed_items = [it for it in items if not it.get("is_unchanged") and it["value"] > 0]
                    ranked = sorted(changed_items if len(changed_items) >= 3 else items, key=lambda x: -abs(x["value"]))[:8]
                    for i_c, it in enumerate(ranked):
                        it.pop("is_unchanged", None)
                        it["color"] = _PALETTE[i_c % len(_PALETTE)]
                    ds_slug = re.sub(r"[^a-z0-9_]", "_", dict_key.lower()).strip("_")[:28] or "transitions"
                    if ds_slug not in named_datasets and len(named_datasets) < 8:
                        named_datasets[ds_slug] = {
                            "kind": "bars",
                            "title": humanize_key(dict_key),
                            "metric": humanize_key(val_col),
                            "unit": unit,
                            "items": ranked,
                        }
                    # Also preserve full 2D transition/confusion matrix for MatrixChart heatmap
                    matrix_pairs: List[Tuple[str, str, float]] = []
                    for it in items:
                        lbl_s = str(it.get("label") or "")
                        if "→" in lbl_s:
                            p_from, p_to = [x.strip() for x in lbl_s.split("→", 1)]
                            if p_from and p_to:
                                matrix_pairs.append((p_from, p_to, float(it.get("value") or 0.0)))
                    mat_obj = extract_matrix_2d_from_transitions(
                        title=f"{humanize_key(dict_key)} Matrix",
                        unit=unit,
                        raw_pairs=matrix_pairs,
                    )
                    mat_slug = f"matrix_{ds_slug[:20]}"
                    if mat_obj and mat_slug not in named_datasets and len(named_datasets) < 10:
                        named_datasets[mat_slug] = mat_obj
                    return True

        return False

    def _try_extract_parallel_arrays(section_name: str, obj: Dict[str, Any]) -> None:
        """Detect parallel `dates` + numeric array (e.g. task_4 `dates` + `areas_km2`)."""
        if not isinstance(obj, dict) or len(named_datasets) >= 8:
            return
        date_list = obj.get("dates") or obj.get("years")
        if not isinstance(date_list, list) or len(date_list) < 2:
            return
        for k, v in obj.items():
            if k in ("dates", "years") or not isinstance(v, list) or len(v) != len(date_list):
                continue
            if all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in v):
                ds_slug = re.sub(r"[^a-z0-9_]", "_", f"{section_name}_{k}".lower()).strip("_")[:28]
                if ds_slug not in named_datasets:
                    unit = infer_unit_from_key(k)
                    named_datasets[ds_slug] = {
                        "kind": "series",
                        "title": humanize_key(k),
                        "metric": humanize_key(k),
                        "unit": unit,
                        "labels": [str(d)[:10] for d in date_list],
                        "values": [round(float(x), 3) for x in v],
                    }

    def _metric_priority(full_k: str) -> int:
        kl = full_k.lower()
        # Deprioritize raw pixel counts, cell size dx/dy, and internal thresholds
        if any(w in kl for w in ("threshold", "cell_size_m_d", "pixel_area_m2", "common_valid_pixel", "valid_pixels", "pixel_count")):
            return 3
        if kl.endswith("_pixels") and any(u in " ".join(seen_metric_keys) for u in ("_ha", "_km2", "_m2")):
            return 2
        # High priority for real scientific domain measurements (areas, deltas, depths, elevations, slopes, volumes, exposures)
        if any(w in kl for w in ("net", "change", "delta", "loss", "lost", "gain", "area", "storage", "depth", "elevation", "slope", "corridor", "depression", "road", "building", "uhi", "albedo", "water")):
            return 0
        return 1

    def _walk_metrics(prefix: str, obj: Any, depth: int = 0) -> None:
        if depth > 3 or len(raw_candidates) >= 48:
            return
        if isinstance(obj, dict):
            _try_extract_parallel_arrays(prefix or "series", obj)
            for k, v in obj.items():
                kl = str(k).lower()
                if kl in ("row", "col", "x", "y", "lon", "lat", "longitude", "latitude", "crs", "bounds", "bbox", "not_applicable", "transition_encoding", "comparison", "major_patch_coordinates"):
                    continue
                full_k = f"{prefix}_{k}" if prefix else str(k)
                if isinstance(v, (int, float)) and not isinstance(v, bool):
                    if full_k not in seen_metric_keys:
                        seen_metric_keys.add(full_k)
                        unit = infer_unit_from_key(full_k)
                        fv = float(v)
                        # Always include parent context when leaf key is generic (e.g. min, max, median, p90, area_ha, pixels)
                        use_full_label = depth >= 1 and (
                            kl in ("min", "max", "mean", "median", "p10", "p90", "p95", "p99", "dx", "dy", "area_ha", "area_km2", "pixels", "patch_count")
                            or len(kl) <= 6
                        )
                        raw_candidates.append({
                            "key": full_k,
                            "label": humanize_key(full_k if use_full_label else (k if depth == 0 else full_k)),
                            "raw_value": round(fv, 4),
                            "unit": unit,
                            "formatted": format_metric_value(fv, unit),
                            "_prio": _metric_priority(full_k),
                        })
                elif isinstance(v, dict):
                    if set(v.keys()) in ({"x", "y"}, {"dx", "dy"}) and all(isinstance(vv, (int, float)) for vv in v.values()):
                        vals_xy = list(v.values())
                        avg_v = (float(vals_xy[0]) + float(vals_xy[1])) / 2.0
                        unit = infer_unit_from_key(full_k) or "m"
                        raw_candidates.append({
                            "key": full_k,
                            "label": humanize_key(k),
                            "raw_value": round(avg_v, 2),
                            "unit": unit,
                            "formatted": f"{float(vals_xy[0]):.1f}×{float(vals_xy[1]):.1f} {unit}".strip(),
                            "_prio": 2,
                        })
                    else:
                        # Check if this sub-dict is a date-keyed or transition-keyed table first!
                        if _try_extract_dict_table(str(k), v):
                            continue
                        _walk_metrics(k if depth == 0 else full_k, v, depth + 1)
                elif isinstance(v, list) and v and isinstance(v[0], dict):
                    _extract_list_dataset(str(k), v)

    for section_key in ("change_detection", "statistics", "metrics", "area_summary"):
        if section_key in rj:
            _walk_metrics("", rj[section_key], 0)

    for top_list_key in ("transitions", "change_matrix"):
        if isinstance(rj.get(top_list_key), list) and rj[top_list_key]:
            _extract_list_dataset(top_list_key, rj[top_list_key])
        elif isinstance(rj.get(top_list_key), dict) and rj[top_list_key]:
            _try_extract_dict_table(top_list_key, rj[top_list_key])

    # Sort extracted scalar metrics by scientific priority (preserving discovery order within each tier)
    # and deduplicate metrics that share the exact same formatted value + semantic meaning across change_detection & statistics
    raw_candidates.sort(key=lambda m: m["_prio"])
    quant_metrics: List[Dict[str, Any]] = []
    seen_val_signatures: set[Tuple[str, str]] = set()
    for m in raw_candidates:
        # Normalize label words (drop generic prefix words like 'endpoint', 'first', 'last', '2018', '2024', 'candidate')
        norm_words = tuple(
            sorted(
                w.lower()
                for w in m["label"].split()
                if w.lower() not in ("endpoint", "candidate", "change", "delta", "area", "first", "last", "to", "2018", "2020", "2024", "2026")
            )
        )
        sig = (m["formatted"], " ".join(norm_words[:3]))
        if sig in seen_val_signatures and m["_prio"] >= 0 and len(norm_words) >= 1:
            continue
        seen_val_signatures.add(sig)
        quant_metrics.append({k: v for k, v in m.items() if k != "_prio"})
        if len(quant_metrics) >= 16:
            break

    # Deduplicate named_datasets that contain identical numeric values arrays
    deduped_datasets: Dict[str, Any] = {}
    seen_series_vals: set[Tuple[float, ...]] = set()
    for ds_k, ds_v in named_datasets.items():
        if ds_v.get("kind") == "series":
            v_tup = tuple(round(float(x), 2) for x in (ds_v.get("values") or []))
            if v_tup and v_tup in seen_series_vals:
                continue
            if v_tup:
                seen_series_vals.add(v_tup)
        deduped_datasets[ds_k] = ds_v

    science["quantitative_metrics"] = quant_metrics
    return science, deduped_datasets


def _collect_csv_datasets(outputs_dir: Path, named_datasets: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Parse sibling CSV files into structured summaries and `/datasets/<name>` chart/bar sources."""
    summaries: List[Dict[str, Any]] = []
    if not outputs_dir.is_dir():
        return summaries

    for cp in sorted(outputs_dir.glob("*.csv"))[:4]:
        try:
            with cp.open("r", encoding="utf-8", errors="ignore") as cf:
                rows = list(csv.DictReader(cf))
            if not rows or not rows[0]:
                continue
            cols = list(rows[0].keys())
            summaries.append({
                "file": cp.name,
                "row_count": len(rows),
                "columns": cols[:10],
                "sample_rows": rows[:3],
            })
            ds_key = f"csv_{re.sub(r'[^a-z0-9_]', '_', cp.stem.lower())[:24]}"
            if ds_key in named_datasets or len(named_datasets) >= 8:
                continue

            date_col = next((c for c in cols if any(k in c.lower() for k in ("date", "time", "year", "period"))), None)
            label_col = next((c for c in cols if any(k in c.lower() for k in ("class", "label", "name", "category", "transition", "zone", "district"))), None)
            num_cols: List[str] = []
            for c in cols:
                if c in (date_col, label_col):
                    continue
                if any(skip in c.lower() for skip in ("valid_pixel", "pixel_area", "threshold")):
                    continue
                try:
                    float(rows[0][c])
                    num_cols.append(c)
                except (TypeError, ValueError):
                    continue
            if not num_cols:
                continue
            val_col = num_cols[0]
            unit = infer_unit_from_key(val_col)

            if date_col and len(rows) >= 2:
                labels: List[str] = []
                vals: List[float] = []
                for r in rows[:30]:
                    try:
                        vals.append(round(float(r[val_col]), 3))
                        labels.append(str(r.get(date_col, ""))[:10])
                    except (TypeError, ValueError):
                        continue
                if len(vals) >= 2:
                    named_datasets[ds_key] = {
                        "kind": "series",
                        "title": humanize_key(cp.stem),
                        "metric": humanize_key(val_col),
                        "unit": unit,
                        "labels": labels,
                        "values": vals,
                    }
            elif label_col:
                items: List[Dict[str, Any]] = []
                for idx_r, r in enumerate(rows[:10]):
                    try:
                        fv = round(float(r[val_col]), 2)
                        items.append({
                            "id": f"{ds_key}_{idx_r}",
                            "label": str(r.get(label_col) or f"Row {idx_r+1}"),
                            "value": fv,
                            "unit": unit,
                            "color": _PALETTE[idx_r % len(_PALETTE)],
                        })
                    except (TypeError, ValueError):
                        continue
                if items:
                    named_datasets[ds_key] = {
                        "kind": "bars",
                        "title": humanize_key(cp.stem),
                        "metric": humanize_key(val_col),
                        "unit": unit,
                        "items": items,
                    }
        except Exception:
            continue
    return summaries


def collect_scientific_evidence(
    task_id: str,
    run_dir: Path,
    raster_file: Path,
    rel_path: str,
    stats_data: Dict[str, Any],
    band: int = 1,
    ts_files: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """
    Collect the complete, bounded workspace-level `ScientificEvidence` bundle for `task_id`
    plus active layer telemetry for `raster_file`.
    Used identically by both LLM A2UI generation and deterministic fallback synthesis.
    """
    outputs_dir = find_outputs_dir(run_dir, raster_file)
    result_science, named_datasets = _extract_result_science(outputs_dir)
    active_raster = _compute_active_raster_telemetry(raster_file, rel_path, stats_data, band)
    sibling_rasters = _collect_sibling_rasters(
        outputs_dir,
        raster_file,
        artifact_descriptions=result_science.get("artifact_descriptions"),
    )
    vectors = _collect_geojson_vectors(run_dir, outputs_dir)
    csv_summaries = _collect_csv_datasets(outputs_dir, named_datasets)
    enriched_timeline = load_enriched_timeline(task_id, run_dir)
    can_3d = has_3d_capability(run_dir, ts_files)

    # Compute multi-band BoxPlot & Band Correlation when active raster is multi-band continuous (non-RGB)
    if (
        not active_raster.get("is_categorical")
        and not active_raster.get("is_rgb")
        and int(active_raster.get("band_count") or 1) >= 2
    ):
        bp = compute_multiband_boxplot(
            raster_file,
            band_labels=active_raster.get("band_labels") or [],
            unit=active_raster.get("unit") or "",
            title=f"{active_raster['title']} Band Spread",
        )
        if bp:
            named_datasets["band_boxplot"] = bp
        bc = compute_multiband_correlation_matrix(
            raster_file,
            band_labels=active_raster.get("band_labels") or [],
            title=f"{active_raster['title']} Band Correlation",
        )
        if bc:
            named_datasets["band_correlation"] = bc

    # Identify continuous & categorical sibling rasters for cross-layer analytics
    cont_siblings = [
        s for s in sibling_rasters
        if not s.get("categorical")
        and "rgb" not in str(s.get("file_name", "")).lower()
        and "truecolor" not in str(s.get("file_name", "")).lower()
        and (outputs_dir / str(s.get("file_name", ""))).is_file()
    ]
    cat_siblings = [
        s for s in sibling_rasters
        if s.get("categorical")
        and (outputs_dir / str(s.get("file_name", ""))).is_file()
    ]

    # Compute per-raster KDE distributions for up to 3 non-active continuous sibling rasters
    dist_added = 0
    for s in cont_siblings:
        if s.get("is_active") or dist_added >= 3:
            continue
        sp = outputs_dir / str(s["file_name"])
        slug = f"dist_{re.sub(r'[^a-z0-9_]', '_', sp.stem.lower())[:22]}"
        if slug in named_datasets:
            continue
        d_obj, _ = compute_raster_distribution_and_cdf(
            sp,
            title=str(s.get("title") or sp.stem),
            unit=str(s.get("unit") or ""),
        )
        if d_obj and d_obj.get("bins"):
            named_datasets[slug] = d_obj
            dist_added += 1

    # Compute bivariate scatter + OLS correlation pairing active continuous raster (or top 2 continuous siblings)
    if len(cont_siblings) >= 2 and "bivariate_scatter" not in named_datasets:
        active_cont = next((s for s in cont_siblings if s.get("is_active")), cont_siblings[0])
        other_cont = next((s for s in cont_siblings if s["file_name"] != active_cont["file_name"]), None)
        if other_cont:
            sc = compute_bivariate_scatter(
                outputs_dir / str(active_cont["file_name"]),
                outputs_dir / str(other_cont["file_name"]),
                label_a=str(active_cont.get("title") or active_cont["file_name"]),
                label_b=str(other_cont.get("title") or other_cont["file_name"]),
                unit_a=str(active_cont.get("unit") or ""),
                unit_b=str(other_cont.get("unit") or ""),
            )
            if sc:
                named_datasets["bivariate_scatter"] = sc

    # Compute N×N inter-layer correlation matrix when >= 2 continuous sibling rasters exist
    if len(cont_siblings) >= 2 and "correlation_matrix" not in named_datasets:
        corr = compute_correlation_matrix(
            [(outputs_dir / str(s["file_name"]), str(s.get("title") or s["file_name"])) for s in cont_siblings[:6]],
            title="Inter-Layer Pearson Correlation",
        )
        if corr:
            named_datasets["correlation_matrix"] = corr

    # Compute zonal boxplot cross-tabbing a continuous raster by a categorical raster when both exist
    if cont_siblings and cat_siblings and "zonal_boxplot" not in named_datasets:
        c_s = next((s for s in cont_siblings if s.get("is_active")), cont_siblings[0])
        k_s = next((s for s in cat_siblings if s.get("is_active")), cat_siblings[0])
        raw_lbls = k_s.get("class_labels") or {}
        int_lbls = {int(k): str(v) for k, v in raw_lbls.items() if str(k).lstrip("-").isdigit()}
        zb = compute_zonal_boxplot(
            outputs_dir / str(c_s["file_name"]),
            outputs_dir / str(k_s["file_name"]),
            cont_title=str(c_s.get("title") or c_s["file_name"]),
            cat_title=str(k_s.get("title") or k_s["file_name"]),
            cont_unit=str(c_s.get("unit") or ""),
            class_labels=int_lbls,
        )
        if zb:
            named_datasets["zonal_boxplot"] = zb

    # Build unified output_files inventory for OutputFilesTable & file switcher
    cwd = Path.cwd()
    output_files: List[Dict[str, Any]] = []
    for s in sibling_rasters:
        fp = outputs_dir / str(s["file_name"])
        try:
            rel_p = fp.relative_to(cwd).as_posix()
        except ValueError:
            rel_p = fp.as_posix()
        try:
            dl_url = f"/runs/{fp.resolve().relative_to((cwd / 'runs').resolve()).as_posix()}"
        except ValueError:
            dl_url = ""
        output_files.append({
            "file_name": s["file_name"],
            "path": rel_p,
            "title": s["title"],
            "kind": "categorical_raster" if s.get("categorical") else ("multiband_raster" if int(s.get("bands") or 1) > 1 else "continuous_raster"),
            "bands": s.get("bands", 1),
            "dimensions": s.get("dimensions"),
            "unit": s.get("unit", ""),
            "valid_pct": s.get("valid_pct"),
            "min": s.get("min"),
            "mean": s.get("mean"),
            "median": s.get("median"),
            "max": s.get("max"),
            "is_active": bool(s.get("is_active")),
            "download_url": dl_url,
        })
    for v in vectors:
        output_files.append({
            "file_name": Path(str(v.get("path") or v.get("id"))).name,
            "path": str(v.get("path") or v.get("id")),
            "title": str(v.get("label") or "Vector"),
            "kind": "vector",
            "feature_count": v.get("value"),
            "geometry_types": v.get("geometry_types"),
            "is_active": False,
            "download_url": str(v.get("url") or ""),
        })
    for cs in csv_summaries:
        cp = outputs_dir / str(cs["file"])
        try:
            rel_c = cp.relative_to(cwd).as_posix()
        except ValueError:
            rel_c = cp.as_posix()
        output_files.append({
            "file_name": cs["file"],
            "path": rel_c,
            "title": humanize_key(cp.stem),
            "kind": "csv",
            "row_count": cs.get("row_count"),
            "columns": cs.get("columns"),
            "is_active": False,
            "download_url": f"/runs/{task_id}/outputs/{cs['file']}",
        })

    # Flatten dataset pointers for all scientific chart primitives
    data_model_datasets: Dict[str, Any] = {}
    dataset_catalog_for_llm: List[Dict[str, Any]] = []
    for k, ds in named_datasets.items():
        if ds["kind"] == "distribution":
            data_model_datasets[k] = ds
            dataset_catalog_for_llm.append({
                "dataPath": f"/datasets/{k}",
                "component": "DistributionChart",
                "title": ds["title"],
                "unit": ds.get("unit", ""),
                "summary": ds.get("summary", {}),
            })
        elif ds["kind"] == "bars":
            data_model_datasets[k] = ds["items"]
            dataset_catalog_for_llm.append({
                "dataPath": f"/datasets/{k}",
                "component": "BarList",
                "title": ds["title"],
                "metric": ds["metric"],
                "unit": ds["unit"],
                "item_count": len(ds["items"]),
                "has_coordinates": any(("lat" in it and "lon" in it) or "bbox" in it for it in ds["items"]),
                "preview": ds["items"][:4],
            })
        elif ds["kind"] == "series":
            data_model_datasets[k] = {
                "title": ds["title"],
                "unit": ds["unit"],
                "labels": ds["labels"],
                "values": ds["values"],
            }
            dataset_catalog_for_llm.append({
                "dataPath": f"/datasets/{k}",
                "component": "TimeSeriesChart",
                "title": ds["title"],
                "metric": ds["metric"],
                "unit": ds["unit"],
                "point_count": len(ds["values"]),
                "first": f"{ds['labels'][0]}: {ds['values'][0]}" if ds["values"] else "",
                "last": f"{ds['labels'][-1]}: {ds['values'][-1]}" if ds["values"] else "",
            })
        elif ds["kind"] == "matrix_2d":
            data_model_datasets[k] = ds
            dataset_catalog_for_llm.append({
                "dataPath": f"/datasets/{k}",
                "component": "MatrixChart",
                "title": ds["title"],
                "unit": ds["unit"],
                "rows": len(ds.get("row_labels") or []),
                "cols": len(ds.get("col_labels") or []),
                "diagonal_pct": ds.get("diagonal_pct"),
            })
        elif ds["kind"] == "scatter":
            data_model_datasets[k] = ds
            dataset_catalog_for_llm.append({
                "dataPath": f"/datasets/{k}",
                "component": "ScatterChart",
                "title": ds["title"],
                "x_label": ds["x_label"],
                "y_label": ds["y_label"],
                "pearson_r": ds["pearson_r"],
                "r2": ds["r2"],
                "n_samples": ds["n_samples"],
            })
        elif ds["kind"] == "boxplot":
            data_model_datasets[k] = ds
            dataset_catalog_for_llm.append({
                "dataPath": f"/datasets/{k}",
                "component": "BoxPlotChart",
                "title": ds["title"],
                "unit": ds["unit"],
                "bands": ds.get("categories", []),
            })

    transitions_list = (
        data_model_datasets.get("transitions")
        or data_model_datasets.get("change_matrix")
        or data_model_datasets.get("2020_to_2026_transition_counts")
        or data_model_datasets.get("transition_matrix")
        or []
    )

    return {
        "task_id": task_id,
        "outputs_dir": outputs_dir,
        "has_3d_terrain": can_3d,
        "active_raster": active_raster,
        "sibling_rasters": sibling_rasters,
        "vectors": vectors,
        "result_science": result_science,
        "csv_summaries": csv_summaries,
        "datasets": data_model_datasets,
        "dataset_catalog": dataset_catalog_for_llm,
        "output_files": output_files,
        "transitions": transitions_list if isinstance(transitions_list, list) else [],
        "enriched_timeline": enriched_timeline,
    }
