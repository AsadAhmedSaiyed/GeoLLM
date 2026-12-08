"""
Lean Scientific Evidence Collector for GeoLLM's 3-Region A2UI v0.9 Dashboard.

Responsibilities:
1. Inspects workspace GeoTIFF rasters, `result.json`, GeoJSON vectors, and CSV tables.
2. Delegates all statistical math (Histogram+KDE, CDF, Pearson Correlation Matrix,
   Bivariate Scatter+OLS, Multi-Band & Zonal Boxplots, 2D Transition Matrices,
   Sankey Flows, 8-Sector Polar Rose, and Combo Bar+Line) to `harness/science_stats.py`.
3. Splits the A2UI data model into:
   - `/task/*`: stable workspace-level datasets & metrics
   - `/active_file/*`: fast-swapping (<50ms, 0 LLM calls) active file telemetry
4. Produces a strict `DatasetManifest` allowlist of verified `dataPath` pointers.
"""

from __future__ import annotations

import csv
import json
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from harness.dem_discovery import has_3d_capability
from harness.science_stats import (
    compute_bivariate_scatter,
    compute_categorical_sankey,
    compute_cdf_curve,
    compute_combo_bar_line_from_distribution,
    compute_combo_bar_line_from_series,
    compute_correlation_matrix,
    compute_distribution_stats,
    compute_multiband_boxplot,
    compute_multiband_correlation_matrix,
    compute_polar_rose_stats,
    compute_raster_distribution_and_cdf,
    compute_zonal_boxplot,
    extract_matrix_2d_from_transitions,
    extract_sankey_from_transitions,
)
from harness.timeline_service import load_enriched_timeline

_PALETTE = [
    "#38bdf8",
    "#2dd4bf",
    "#f59e0b",
    "#f43f5e",
    "#a78bfa",
    "#34d399",
    "#fb923c",
    "#60a5fa",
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
    acronyms = {
        "ndvi", "ndwi", "mndwi", "ndmi", "msavi", "msavi2", "ibi", "bsi", "ui",
        "twi", "evi", "savi", "nbr", "dem", "dsm", "dtm", "chm", "uhi", "lst",
        "sar", "rgb", "osm", "crs", "aoi", "qa", "scl",
    }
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


def _compact_unit(raw: str) -> str:
    """Dynamically compact verbose physical unit descriptions (e.g. 'metres above sampled DTM' -> 'm') so labels never collide."""
    u = str(raw or "").strip()
    if not u or u.lower() in ("units", "unit", "none"):
        return ""
    if len(u) <= 10:
        return u
    first = u.split()[0].lower()
    if first in ("metre", "metres", "meter", "meters"):
        return "m"
    if first in ("kilometre", "kilometres", "kilometer", "kilometers"):
        return "km"
    if first in ("hectare", "hectares"):
        return "ha"
    if first in ("percent", "percentage"):
        return "%"
    if first in ("degree", "degrees"):
        return "°"
    return u[:10].strip()


def infer_unit_from_key(key: str) -> str:
    kl = key.lower()
    tokens = [t for t in re.split(r"[^a-z0-9]+", kl) if t]
    if kl.endswith("_c") or "_temp_c" in kl or "_delta_c" in kl or "anomaly_c" in kl or "celsius" in kl:
        return "°C"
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
    if "deg" in tokens or "degrees" in tokens or "slope_deg" in kl:
        return "°"
    if "pct" in tokens or "percent" in tokens or ("percent" in kl and "percentile" not in kl):
        return "%"
    if _DIMENSIONLESS_INDEX_RE.search(kl) and not any(t in tokens for t in ("ha", "km2", "m2", "m3", "pixels", "cells")):
        return ""
    if "m" in tokens or kl.endswith("_m") or any(s in kl for s in ("_depth_m", "_elevation_m", "_height_m", "_cutoff_m")):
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


def find_outputs_dir(run_dir: Path, raster_file: Optional[Path] = None) -> Path:
    if raster_file is not None and raster_file.exists():
        try:
            if raster_file.resolve().is_relative_to(run_dir.resolve()):
                if raster_file.parent.name == "outputs":
                    return raster_file.parent
                for parent in raster_file.parents:
                    if parent.name == "outputs" and parent.resolve().is_relative_to(run_dir.resolve()):
                        return parent
        except Exception:
            pass
    for ad in sorted(run_dir.glob("attempt_*"), reverse=True):
        od = ad / "outputs"
        if od.is_dir() and any(od.iterdir()):
            return od
    for candidate in (run_dir / "scratch" / "outputs", run_dir / "outputs"):
        if candidate.is_dir() and any(candidate.iterdir()):
            return candidate
    return run_dir / "outputs" if (run_dir / "outputs").is_dir() else run_dir


def resolve_primary_workspace_raster(run_dir: Path) -> Optional[Path]:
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
        if any(k in s for k in ("rgb_frame", "truecolor_frame", "base_frame")):
            return (3, s)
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
    """Compute metadata, stats, class shares, KDE distribution, CDF, Polar Rose, and Combo stats for the active GeoTIFF."""
    import rasterio
    from rasterio.warp import transform_bounds

    raw_stats = stats_data.get("stats") if isinstance(stats_data.get("stats"), dict) else {}
    is_classified = bool(stats_data.get("is_classified") or stats_data.get("is_categorical"))
    raw_classes = stats_data.get("classes") or []
    units = _compact_unit(str(stats_data.get("units") or stats_data.get("unit") or ""))

    band_count = int(stats_data.get("band_count") or stats_data.get("count") or 1)
    band_labels = stats_data.get("band_labels") or [f"Band {i}" for i in range(1, band_count + 1)]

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
        "unit": units,
        "is_categorical": is_classified,
        "is_rgb": False,
        "min": raw_stats.get("min", stats_data.get("min")),
        "max": raw_stats.get("max", stats_data.get("max")),
        "p2": raw_stats.get("p02", raw_stats.get("p2", stats_data.get("p2"))),
        "p98": raw_stats.get("p98", stats_data.get("p98")),
        "mean": raw_stats.get("mean", stats_data.get("mean")),
        "median": raw_stats.get("median", stats_data.get("median")),
        "std": raw_stats.get("std", stats_data.get("std")),
        "iqr": raw_stats.get("iqr", stats_data.get("iqr")),
        "nodata_pct": 0.0,
        "valid_pct": 100.0,
        "classes": [],
        "histogram": [],
        "distribution": None,
        "cdf": None,
        "polar_rose": None,
        "combo_dist_cdf": None,
        "spatial_profile": None,
        "quadrant_breakdown": None,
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
                ws_cmap = _collect_workspace_class_labels(raster_file.parent)
                if not is_classified and not raw_classes:
                    uniq = np.unique(valid_vals)
                    if uniq.size <= 16 and bool(np.all(uniq == np.floor(uniq))):
                        is_classified = True
                        meta["is_categorical"] = True
                        raw_classes = [
                            {"value": int(u), "label": ws_cmap.get(int(u), f"Class {int(u)}")}
                            for u in uniq
                        ]

                if is_classified and raw_classes:
                    scale_area = px_area_km2 * (scale * scale)
                    cls_list: List[Dict[str, Any]] = []
                    for idx_c, c in enumerate(raw_classes[:24]):
                        if not isinstance(c, dict):
                            continue
                        cid = c.get("value", c.get("id"))
                        if cid is None:
                            continue
                        cid_int = int(round(float(cid)))
                        cnt = int(np.sum(np.rint(valid_vals) == cid_int))
                        if cnt == 0 and len(raw_classes) > 6:
                            continue
                        pct = round(100.0 * cnt / max(1, valid_px), 1)
                        area_km2 = round(cnt * scale_area, 2)
                        raw_lbl = str(c.get("label") or "").strip()
                        if not raw_lbl or raw_lbl.isdigit() or re.match(r"^Class\s+\d+$", raw_lbl, re.I):
                            raw_lbl = ws_cmap.get(cid_int, raw_lbl or f"Class {cid_int}")
                        cls_list.append({
                            "id": cid_int,
                            "label": raw_lbl,
                            "value": pct,
                            "area_km2": area_km2,
                            "unit": "%",
                            "color": c.get("color") or _PALETTE[idx_c % len(_PALETTE)],
                        })
                    cls_list.sort(key=lambda x: x["value"], reverse=True)
                    meta["classes"] = cls_list
                else:
                    dist_obj = compute_distribution_stats(
                        valid_vals,
                        unit=units,
                        title=f"{meta['title']} Distribution",
                    )
                    meta["distribution"] = dist_obj
                    meta["histogram"] = dist_obj.get("bins") or []
                    meta["cdf"] = compute_cdf_curve(
                        valid_vals,
                        unit=units,
                        title=f"{meta['title']} Exceedance (CDF)",
                    )
                    meta["combo_dist_cdf"] = compute_combo_bar_line_from_distribution(dist_obj)
                    s_d = dist_obj.get("summary") or {}
                    for k_stat in ("min", "max", "mean", "median", "std", "iqr", "skewness"):
                        if s_d.get(k_stat) is not None:
                            meta[k_stat] = s_d[k_stat]
                    meta["p2"] = s_d.get("p02", meta["p2"])
                    meta["p98"] = s_d.get("p98", meta["p98"])

                # Universal file-specific spatial views (continuous, categorical, AND RGB rasters)
                if arr.ndim == 2 and arr.shape[0] >= 4 and arr.shape[1] >= 4:
                    meta["polar_rose"] = compute_polar_rose_stats(
                        raster_file,
                        title=f"{meta['title']} {'Boundary Orientation Rose' if meta['is_categorical'] else 'Directional Gradient Rose'}",
                        unit="%" if meta["is_categorical"] else units,
                        band=eff_band,
                    )
                    h_px, w_px = arr.shape
                    dom_cls_id = meta["classes"][0]["id"] if (meta["is_categorical"] and meta["classes"]) else None
                    dom_cls_lbl = meta["classes"][0]["label"] if (meta["is_categorical"] and meta["classes"]) else "Active Class"

                    # 1. West -> East 20-strip spatial transect profile (TimeSeriesPlot)
                    n_strips = min(20, max(4, w_px // 4))
                    col_edges = np.linspace(0, w_px, n_strips + 1, dtype=int)
                    prof_labels: List[str] = []
                    prof_vals: List[float] = []
                    for si in range(n_strips):
                        c0, c1 = int(col_edges[si]), int(col_edges[si + 1])
                        if c1 <= c0:
                            continue
                        strip_m = valid_mask[:, c0:c1]
                        if not np.any(strip_m):
                            continue
                        strip_v = arr[:, c0:c1][strip_m]
                        pct_pos = int(round(100.0 * si / max(1, n_strips - 1)))
                        lbl = "W 0%" if si == 0 else ("E 100%" if si == n_strips - 1 else f"{pct_pos}%")
                        if meta["is_categorical"] and dom_cls_id is not None:
                            val_s = round(100.0 * float(np.mean(np.rint(strip_v) == dom_cls_id)), 2)
                        else:
                            val_s = round(float(np.mean(strip_v)), 4)
                        prof_labels.append(lbl)
                        prof_vals.append(val_s)
                    if len(prof_vals) >= 4:
                        meta["spatial_profile"] = {
                            "kind": "series",
                            "title": (
                                f"{meta['title']} West–East {dom_cls_lbl} Share Profile"
                                if meta["is_categorical"]
                                else f"{meta['title']} West–East Transect Profile"
                            ),
                            "subtitle": f"Spatial mean across {len(prof_vals)} longitudinal strips of {meta['file_name']}.",
                            "x_label": "West → East Spatial Transect",
                            "labels": prof_labels,
                            "values": prof_vals,
                            "unit": "%" if meta["is_categorical"] else units,
                        }

                    # 2. 4-Quadrant (NW/NE/SW/SE) 5-number quartile spread (BoxViolinPlot)
                    mid_r, mid_c = h_px // 2, w_px // 2
                    quad_defs = [
                        ("NW", (slice(0, mid_r), slice(0, mid_c))),
                        ("NE", (slice(0, mid_r), slice(mid_c, w_px))),
                        ("SW", (slice(mid_r, h_px), slice(0, mid_c))),
                        ("SE", (slice(mid_r, h_px), slice(mid_c, w_px))),
                    ]
                    q_cats: List[str] = []
                    q_boxes: List[List[float]] = []
                    q_means: List[float] = []
                    for q_name, (rs, cs) in quad_defs:
                        q_m = valid_mask[rs, cs]
                        if int(np.sum(q_m)) < 4:
                            continue
                        if meta["is_categorical"] and dom_cls_id is not None:
                            # Row-wise dominant-class share (%) inside the quadrant -> genuine 5-number spatial spread
                            q_arr = arr[rs, cs]
                            row_valid = np.sum(q_m, axis=1)
                            good_rows = row_valid > 0
                            if int(np.sum(good_rows)) < 2:
                                continue
                            row_hits = np.sum((np.rint(q_arr) == dom_cls_id) & q_m, axis=1)
                            q_sample = 100.0 * (row_hits[good_rows] / row_valid[good_rows])
                        else:
                            q_sample = arr[rs, cs][q_m]
                        if q_sample.size < 2:
                            continue
                        p5, q25, med, q75, p95 = np.percentile(q_sample, [5, 25, 50, 75, 95])
                        q_cats.append(q_name)
                        q_boxes.append([round(float(x), 3) for x in (p5, q25, med, q75, p95)])
                        q_means.append(round(float(np.mean(q_sample)), 3))
                    if len(q_cats) >= 2:
                        flat_q = [v for b in q_boxes for v in b]
                        if flat_q and (max(flat_q) - min(flat_q)) > 1e-6:
                            meta["quadrant_breakdown"] = {
                                "kind": "boxplot",
                                "title": (
                                    f"{meta['title']} Quadrant {dom_cls_lbl} Spread"
                                    if meta["is_categorical"]
                                    else f"{meta['title']} Quadrant Value Spread"
                                ),
                                "subtitle": f"NW / NE / SW / SE quartile distribution (p5–p95) across {meta['file_name']}.",
                                "categories": q_cats,
                                "boxes": q_boxes,
                                "means": q_means,
                                "unit": "%" if meta["is_categorical"] else units,
                            }
    except Exception:
        pass

    px_s = f"{meta['pixel_size_m']:.1f} m" if isinstance(meta.get("pixel_size_m"), (int, float)) else str(meta.get("crs") or "EPSG:4326")
    dims = meta.get("dimensions") or [None, None]
    meta["resolution_label"] = px_s
    meta["dimensions_label"] = f"{dims[0]}×{dims[1]} px" if dims[0] and dims[1] else f"{meta.get('valid_pct', 100.0):.1f}% valid"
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
        mean_v, med_v, p2_v, p98_v = meta.get("mean"), meta.get("median"), meta.get("p2"), meta.get("p98")
        meta["primary_stat_label"] = "Mean"
        meta["primary_stat_value"] = f"{float(mean_v):.2f}{u_str}" if isinstance(mean_v, (int, float)) else px_s
        meta["primary_stat_sub"] = f"Median {float(med_v):.2f}{u_str}" if isinstance(med_v, (int, float)) else meta["dimensions_label"]
        meta["range_stat_label"] = "Range (2–98%)"
        meta["range_stat_value"] = (
            f"{float(p2_v):.2f}–{float(p98_v):.2f}"
            if isinstance(p2_v, (int, float)) and isinstance(p98_v, (int, float))
            else meta["coverage_label"]
        )
        meta["range_stat_sub"] = units or "continuous"

    return meta


def _collect_workspace_class_labels(outputs_dir: Path) -> Dict[int, str]:
    """Discover integer class labels from GeoTIFF tags and result.json across the workspace."""
    cmap: Dict[int, str] = {}
    if not outputs_dir.is_dir():
        return cmap
    try:
        import rasterio
        for tf in sorted(outputs_dir.glob("*.tif"))[:12]:
            try:
                with rasterio.open(tf) as src:
                    for td in (src.tags() or {}, src.tags(1) if src.count >= 1 else {}):
                        for tk, tv in td.items():
                            mk = re.match(r"^(?:class|label|category|cat|val|value|code)[_-]?(-?\d+)$", str(tk).strip(), re.I)
                            if mk and str(tv).strip():
                                cid = int(mk.group(1))
                                if cid not in cmap:
                                    cmap[cid] = str(tv).strip()[:40]
            except Exception:
                continue
    except Exception:
        pass

    res_path = outputs_dir / "result.json"
    if res_path.is_file():
        try:
            rj = json.loads(res_path.read_text(encoding="utf-8", errors="ignore"))
            def _walk_labels(obj: Any) -> None:
                if isinstance(obj, dict):
                    for k, v in obj.items():
                        if isinstance(v, str) and v.strip() and len(v.strip()) <= 48:
                            mk = re.match(r"^(?:class[_-]?|label[_-]?|val[_-]?)?(-?\d+)$", str(k).strip(), re.I)
                            if mk:
                                cid = int(mk.group(1))
                                if cid not in cmap:
                                    cmap[cid] = re.sub(r"\s+proxy$", "", v.strip(), flags=re.I)
                        elif isinstance(v, dict):
                            m_tr = re.match(r"^(\d+)\s*:\s*(.+?)\s*(?:->|→)\s*(\d+)\s*:\s*(.+)$", str(k).strip())
                            if m_tr:
                                c1, l1, c2, l2 = int(m_tr.group(1)), m_tr.group(2).strip(), int(m_tr.group(3)), m_tr.group(4).strip()
                                cmap.setdefault(c1, re.sub(r"\s+proxy$", "", l1, flags=re.I))
                                cmap.setdefault(c2, re.sub(r"\s+proxy$", "", l2, flags=re.I))
                                cmap.setdefault(c1 * 10 + c2, f"{cmap[c1]} → {cmap[c2]}")
                            _walk_labels(v)
                        elif isinstance(v, list):
                            _walk_labels(v)
                elif isinstance(obj, list):
                    for it in obj[:30]:
                        _walk_labels(it)
            _walk_labels(rj)
        except Exception:
            pass
    return cmap


def _collect_sibling_rasters(
    outputs_dir: Path,
    active_file: Path,
    artifact_descriptions: Optional[Dict[str, str]] = None,
) -> List[Dict[str, Any]]:
    import rasterio

    desc_map = artifact_descriptions or {}
    ws_cmap = _collect_workspace_class_labels(outputs_dir)
    siblings: List[Dict[str, Any]] = []
    if not outputs_dir.is_dir():
        return siblings

    tifs = sorted(outputs_dir.glob("*.tif")) + sorted(outputs_dir.glob("*.tiff"))
    for tf in tifs[:14]:
        if len(tifs) > 4 and any(k in tf.stem.lower() for k in ("rgb_frame", "truecolor_frame")):
            continue
        try:
            with rasterio.open(tf) as src:
                btags = src.tags(1) or {}
                tags = src.tags() or {}
                unit = _compact_unit(str(btags.get("units") or tags.get("units") or ""))
                entry: Dict[str, Any] = {
                    "file_name": tf.name,
                    "is_active": tf.resolve() == active_file.resolve() if active_file.exists() else False,
                    "title": humanize_key(tf.stem),
                    "description": desc_map.get(tf.name, ""),
                    "bands": src.count,
                    "dimensions": [src.width, src.height],
                    "dtype": str(src.dtypes[0]),
                    "unit": unit,
                }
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
                        labels: Dict[str, str] = {str(k): v for k, v in ws_cmap.items()}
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
            geom_types: set[str] = set()
            for f in feats[:500]:
                gt = (f.get("geometry") or {}).get("type") if isinstance(f, dict) else None
                if gt:
                    geom_types.add(str(gt))
            try:
                gj_rel = gj.relative_to(cwd).as_posix()
            except ValueError:
                gj_rel = str(gj)
            vectors_out.append({
                "id": gj_rel,
                "label": humanize_key(gj.stem),
                "value": len(feats),
                "unit": "feat",
                "color": _PALETTE[idx % len(_PALETTE)],
                "path": gj_rel,
                "source": src_label,
                "geometry_types": list(geom_types),
            })
        except Exception:
            continue
    return vectors_out


def _extract_result_science(outputs_dir: Path) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """Extract quantitative metrics and chart datasets (series, bars, transition matrices, Sankey flows) from `result.json`."""
    science: Dict[str, Any] = {
        "has_result_json": False,
        "status": None,
        "confidence": None,
        "summary": "",
        "analyses_performed": [],
        "quantitative_metrics": [],
        "artifact_descriptions": {},
    }
    named_datasets: Dict[str, Any] = {}
    res_path = outputs_dir / "result.json"
    if not res_path.is_file():
        return science, named_datasets

    try:
        rj = json.loads(res_path.read_text(encoding="utf-8", errors="ignore"))
        if not isinstance(rj, dict):
            return science, named_datasets
    except Exception:
        return science, named_datasets

    science["has_result_json"] = True
    science["status"] = rj.get("status")
    science["confidence"] = str(rj["confidence"]) if rj.get("confidence") is not None else None
    science["summary"] = str(rj.get("summary") or rj.get("answer") or "")[:280]
    raw_ap = rj.get("analyses_performed") or rj.get("methodology") or []
    if isinstance(raw_ap, list):
        science["analyses_performed"] = [str(x)[:140] for x in raw_ap[:6]]

    if isinstance(rj.get("output_artifacts"), list):
        for oa in rj["output_artifacts"]:
            if isinstance(oa, dict):
                fn = oa.get("file") or oa.get("filename") or oa.get("name")
                desc = oa.get("description")
                if fn and desc:
                    science["artifact_descriptions"][Path(str(fn)).name] = str(desc)

    seen_metric_keys: set[str] = set()
    raw_candidates: List[Dict[str, Any]] = []

    def _try_extract_dict_table(dict_key: str, obj: Dict[str, Any]) -> bool:
        if not obj or not all(isinstance(v, dict) for v in obj.values()):
            return False
        keys = list(obj.keys())

        # Case A: Date-keyed dictionary -> Time Series
        if len(keys) >= 2 and all(_DATE_KEY_RE.match(str(k).strip()) for k in keys):
            date_keys = sorted(keys)
            first_val = obj[date_keys[0]]
            cand_fields = [
                k for k, v in first_val.items()
                if isinstance(v, (int, float))
                and not isinstance(v, bool)
                and not any(skip in k.lower() for skip in ("valid_pixel", "valid_land_pixel", "pixel_area", "threshold", "pixels"))
            ]
            if not cand_fields:
                cand_fields = [
                    k for k, v in first_val.items()
                    if isinstance(v, (int, float)) and not isinstance(v, bool) and "valid" not in k.lower()
                ]
            cand_fields.sort(
                key=lambda c: 0 if any(p in c.lower() for p in ("area_km2", "km2", "area_ha", "ha", "area", "pct", "mean", "depth", "storage")) else 1
            )
            for cf in cand_fields[:3]:
                vals = [round(float(obj[dk][cf]), 3) for dk in date_keys if isinstance(obj[dk].get(cf), (int, float))]
                lbls = [str(dk)[:10] for dk in date_keys if isinstance(obj[dk].get(cf), (int, float))]
                if len(vals) >= 2:
                    ds_slug = re.sub(r"[^a-z0-9_]", "_", f"series_{cf}".lower()).strip("_")[:28]
                    named_datasets[ds_slug] = {
                        "kind": "series",
                        "title": humanize_key(cf),
                        "metric": humanize_key(cf),
                        "unit": infer_unit_from_key(cf),
                        "labels": lbls,
                        "values": vals,
                    }
            return True

        # Case B: Transition / Category matrix dict-of-dicts -> Bars + 2D Matrix + Sankey Flow
        if len(keys) >= 2:
            first_row = obj[keys[0]]
            val_col = next(
                (c for c in ("area_km2", "area_ha", "percent_of_common_valid", "pct_common_land", "pct", "pixels") if isinstance(first_row.get(c), (int, float))),
                None,
            )
            if val_col:
                ws_cmap = _collect_workspace_class_labels(outputs_dir)
                unit = infer_unit_from_key(val_col)
                items: List[Dict[str, Any]] = []
                matrix_pairs: List[Tuple[str, str, float]] = []
                for idx_k, (rk, rv) in enumerate(obj.items()):
                    if not isinstance(rv, dict) or not isinstance(rv.get(val_col), (int, float)):
                        continue
                    if "from" in rv and "to" in rv:
                        f_s = re.sub(r"^\d+\s*:\s*", "", str(rv["from"]).split("(")[0].strip())
                        t_s = re.sub(r"^\d+\s*:\s*", "", str(rv["to"]).split("(")[0].strip())
                        lbl = f"{f_s} → {t_s}"
                    elif isinstance(rv.get("class") or rv.get("label"), str):
                        lbl = str(rv.get("class") or rv.get("label"))
                    else:
                        rk_s = str(rk).strip()
                        if rk_s.lstrip("-").isdigit() and int(rk_s) in ws_cmap:
                            lbl = ws_cmap[int(rk_s)]
                        else:
                            m_to = re.match(r"^(\d+)\s*(?:_to_|to|->|→)\s*(\d+)$", rk_s, re.I)
                            if m_to:
                                c1, c2 = int(m_to.group(1)), int(m_to.group(2))
                                lbl = f"{ws_cmap.get(c1, f'Class {c1}')} → {ws_cmap.get(c2, f'Class {c2}')}"
                            else:
                                lbl = re.sub(r"\d+\s*:\s*", "", rk_s.replace("_to_", " → ").replace("->", " → "))
                    val_f = round(float(rv[val_col]), 2)
                    items.append({
                        "id": f"tr_{idx_k}",
                        "label": lbl,
                        "value": val_f,
                        "unit": unit,
                        "color": _PALETTE[idx_k % len(_PALETTE)],
                    })
                    if "→" in lbl:
                        p_from, p_to = [x.strip() for x in lbl.split("→", 1)]
                        if p_from and p_to:
                            matrix_pairs.append((p_from, p_to, val_f))

                if items:
                    ds_slug = re.sub(r"[^a-z0-9_]", "_", dict_key.lower()).strip("_")[:24] or "transitions"
                    named_datasets[ds_slug] = {
                        "kind": "bars",
                        "title": humanize_key(dict_key),
                        "metric": humanize_key(val_col),
                        "unit": unit,
                        "items": sorted(items, key=lambda x: -abs(x["value"]))[:8],
                    }
                    mat_obj = extract_matrix_2d_from_transitions(f"{humanize_key(dict_key)} Matrix", unit, matrix_pairs)
                    if mat_obj:
                        named_datasets[f"matrix_{ds_slug[:18]}"] = mat_obj
                    sankey_obj = extract_sankey_from_transitions(f"{humanize_key(dict_key)} Flow", unit, matrix_pairs)
                    if sankey_obj:
                        named_datasets[f"sankey_{ds_slug[:18]}"] = sankey_obj
                    return True
        return False

    def _walk_metrics(prefix: str, obj: Any, depth: int = 0) -> None:
        if depth > 3 or len(raw_candidates) >= 36:
            return
        if isinstance(obj, dict):
            date_list = obj.get("dates") or obj.get("years")
            if isinstance(date_list, list) and len(date_list) >= 2:
                for k, v in obj.items():
                    if (
                        k not in ("dates", "years")
                        and not any(skip in k.lower() for skip in ("valid_pixel", "valid_land_pixel", "pixel_area", "threshold", "pixels"))
                        and isinstance(v, list)
                        and len(v) == len(date_list)
                        and all(isinstance(x, (int, float)) for x in v)
                    ):
                        slug = re.sub(r"[^a-z0-9_]", "_", f"{prefix}_{k}".lower()).strip("_")[:28]
                        named_datasets[slug] = {
                            "kind": "series",
                            "title": humanize_key(k),
                            "metric": humanize_key(k),
                            "unit": infer_unit_from_key(k),
                            "labels": [str(d)[:10] for d in date_list],
                            "values": [round(float(x), 3) for x in v],
                        }
            for k, v in obj.items():
                kl = str(k).lower()
                if kl in ("row", "col", "x", "y", "lon", "lat", "longitude", "latitude", "crs", "bounds", "bbox"):
                    continue
                full_k = f"{prefix}_{k}" if prefix else str(k)
                if isinstance(v, (int, float)) and not isinstance(v, bool):
                    if full_k not in seen_metric_keys:
                        seen_metric_keys.add(full_k)
                        unit = infer_unit_from_key(full_k)
                        fv = float(v)
                        raw_candidates.append({
                            "key": full_k,
                            "label": humanize_key(full_k),
                            "raw_value": round(fv, 4),
                            "unit": unit,
                            "formatted": format_metric_value(fv, unit),
                        })
                elif isinstance(v, dict):
                    if not _try_extract_dict_table(str(k), v):
                        _walk_metrics(k if depth == 0 else full_k, v, depth + 1)

    for section_key in ("change_detection", "statistics", "metrics", "area_summary"):
        if section_key in rj:
            _walk_metrics("", rj[section_key], 0)

    science["quantitative_metrics"] = raw_candidates[:12]
    return science, named_datasets


def _collect_csv_datasets(outputs_dir: Path, named_datasets: Dict[str, Any]) -> List[Dict[str, Any]]:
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
            summaries.append({"file": cp.name, "row_count": len(rows), "columns": cols[:10]})
            ds_key = f"csv_{re.sub(r'[^a-z0-9_]', '_', cp.stem.lower())[:24]}"
            date_col = next((c for c in cols if any(k in c.lower() for k in ("date", "time", "year", "period"))), None)
            num_cols = []
            for c in cols:
                if c == date_col:
                    continue
                if any(skip in c.lower() for skip in ("valid_pixel", "pixel_area", "threshold", "pixels")):
                    continue
                try:
                    float(rows[0][c])
                    num_cols.append(c)
                except (TypeError, ValueError):
                    continue
            if date_col and num_cols and len(rows) >= 2:
                val_col = next(
                    (c for c in num_cols if any(p in c.lower() for p in ("area_km2", "km2", "area_ha", "ha", "area", "pct", "mean", "value"))),
                    num_cols[0],
                )
                named_datasets[ds_key] = {
                    "kind": "series",
                    "title": humanize_key(cp.stem),
                    "metric": humanize_key(val_col),
                    "unit": infer_unit_from_key(val_col),
                    "labels": [str(r.get(date_col, ""))[:10] for r in rows[:30]],
                    "values": [round(float(r.get(val_col, 0) or 0), 3) for r in rows[:30]],
                }
        except Exception:
            continue
    return summaries


def _synthesize_interpretation(ds: Any, unit_override: str = "") -> str:
    """
    Generate a verified, data-backed 1-sentence plain-English takeaway for any dataset
    so non-technical users immediately understand what the chart communicates.
    Zero fabricated numbers — computed strictly from the dataset's actual values.
    """
    if isinstance(ds, list) and ds and isinstance(ds[0], dict):
        top = ds[0]
        lbl = top.get("label") or top.get("name") or "Top category"
        val = top.get("value", top.get("pct"))
        u = top.get("unit") or unit_override or "%"
        area_s = f" ({top['area_km2']} km²)" if top.get("area_km2") is not None else ""
        if len(ds) >= 2:
            sec = ds[1]
            sec_s = f", followed by {sec.get('label', 'second class')} ({sec.get('value', '')}{u})"
        else:
            sec_s = ""
        return f"Dominated by {lbl} at {val}{u}{area_s}{sec_s}."

    if not isinstance(ds, dict):
        return ""

    if ds.get("is_categorical") and isinstance(ds.get("classes"), list) and ds["classes"]:
        return _synthesize_interpretation(ds["classes"])

    kind = ds.get("kind")
    unit = str(ds.get("unit") or unit_override or "").strip()
    u_s = f" {unit}" if unit else ""

    if kind == "distribution" or (isinstance(ds.get("distribution"), dict) and ds["distribution"].get("summary")):
        s = (ds.get("distribution") or ds).get("summary") or {}
        if s.get("mean") is not None and s.get("median") is not None:
            return (
                f"Typical value is {s['median']}{u_s} (average {s['mean']}{u_s}), "
                f"with 90% of observations falling below {s.get('p90', s.get('max'))}{u_s}."
            )

    if kind == "series" or ("labels" in ds and "values" in ds):
        vals = [float(x) for x in (ds.get("values") or []) if isinstance(x, (int, float))]
        lbls = [str(x) for x in (ds.get("labels") or [])]
        if len(vals) >= 2 and len(lbls) == len(vals):
            delta = vals[-1] - vals[0]
            pct = (delta / abs(vals[0]) * 100.0) if abs(vals[0]) > 1e-9 else 0.0
            dir_word = "increased" if delta > 0 else ("decreased" if delta < 0 else "remained stable")
            max_i = int(np.argmax(vals))
            min_i = int(np.argmin(vals))
            return (
                f"Overall {dir_word} by {delta:+.2f}{u_s} ({pct:+.1f}%) from {lbls[0]} to {lbls[-1]} "
                f"(peak: {vals[max_i]:.2f}{u_s} in {lbls[max_i]}; low: {vals[min_i]:.2f}{u_s} in {lbls[min_i]})."
            )

    if kind == "combo_bar_line":
        l_vals = [float(x) for x in (ds.get("line_values") or []) if isinstance(x, (int, float))]
        b_vals = [float(x) for x in (ds.get("bar_values") or []) if isinstance(x, (int, float))]
        lbls = [str(x) for x in (ds.get("labels") or [])]
        if len(b_vals) >= 2 and len(lbls) == len(b_vals):
            ext_i = int(np.argmax(np.abs(b_vals)))
            return (
                f"Largest deviation occurred at {lbls[ext_i]} ({b_vals[ext_i]:+.2f} {ds.get('bar_unit', '')}), "
                f"with trajectory ranging from {min(l_vals or [0]):.2f} to {max(l_vals or [0]):.2f} {ds.get('line_unit', '')}."
            )

    if kind == "scatter":
        r = float(ds.get("pearson_r") or 0.0)
        r2 = float(ds.get("r2") or 0.0)
        strength = "Strong" if abs(r) >= 0.65 else ("Moderate" if abs(r) >= 0.35 else "Weak / negligible")
        direction = "positive" if r > 0.05 else ("negative" if r < -0.05 else "flat")
        return f"{strength} {direction} relationship between {ds.get('x_label', 'X')} and {ds.get('y_label', 'Y')} (r = {r:.2f}, R² = {r2:.2f})."

    if kind == "sankey":
        p_pct = ds.get("persistence_pct")
        links = ds.get("links") or []
        changed = [lk for lk in links if not lk.get("is_unchanged")]
        top_chg = changed[0] if changed else (links[0] if links else None)
        if top_chg:
            return (
                f"Largest shift is {top_chg['source']} → {top_chg['target']} ({top_chg['value']}{u_s}); "
                f"overall class persistence is {p_pct}%."
            )

    if kind == "matrix_2d":
        if ds.get("diverging"):
            return "Blue cells indicate positive spatial correlation (layers rise together); red cells indicate inverse relationship."
        if ds.get("diagonal_pct") is not None:
            return f"Diagonal cells represent unchanged areas ({ds['diagonal_pct']}% persistence); off-diagonal cells show class transitions."

    if kind == "boxplot":
        cats = ds.get("categories") or []
        means = ds.get("means") or []
        if cats and len(means) == len(cats):
            hi_i = int(np.argmax(means))
            return f"{cats[hi_i]} exhibits the highest average ({means[hi_i]}{u_s}); boxes show middle 50% (Q1–Q3) and whiskers span p5–p95."

    if kind == "polar_rose":
        dom = ds.get("dominant_direction")
        dpct = ds.get("dominant_pct")
        if dom:
            return f"Spatial slope/gradient is oriented primarily toward the {dom} sector ({dpct}% of directional flow)."

    return ""


def build_active_file_bundle(active_raster: Dict[str, Any]) -> Dict[str, Any]:
    """Build the `/active_file` subtree for the A2UI data model (<50ms, 0 LLM calls on file switch)."""
    is_cat = bool(active_raster.get("is_categorical"))
    dist = active_raster.get("distribution")
    cdf = active_raster.get("cdf")
    classes = active_raster.get("classes") or []
    hist = active_raster.get("histogram") or []
    title = str(active_raster.get("title") or active_raster.get("file_name") or "Active Layer")
    unit = str(active_raster.get("unit") or "")

    if isinstance(dist, dict):
        dist["interpretation"] = _synthesize_interpretation(dist, unit)
        dist["subtitle"] = f"Frequency distribution and smooth density across {active_raster.get('file_name') or title}."
    if isinstance(active_raster.get("polar_rose"), dict):
        active_raster["polar_rose"]["interpretation"] = _synthesize_interpretation(active_raster["polar_rose"])
        active_raster["polar_rose"]["subtitle"] = f"8-sector directional orientation across {active_raster.get('file_name') or title}."
    spatial_profile = active_raster.get("spatial_profile")
    if isinstance(spatial_profile, dict):
        spatial_profile["interpretation"] = _synthesize_interpretation(spatial_profile, str(spatial_profile.get("unit") or unit))
    quadrant_breakdown = active_raster.get("quadrant_breakdown")
    if isinstance(quadrant_breakdown, dict):
        quadrant_breakdown["interpretation"] = _synthesize_interpretation(quadrant_breakdown, str(quadrant_breakdown.get("unit") or unit))
    combo_dist_cdf = active_raster.get("combo_dist_cdf")
    if isinstance(combo_dist_cdf, dict):
        combo_dist_cdf["interpretation"] = _synthesize_interpretation(combo_dist_cdf)
        combo_dist_cdf["subtitle"] = f"Bin frequency share (%) paired with cumulative exceedance across {active_raster.get('file_name') or title}."
    elif is_cat and classes:
        sorted_cls = sorted(classes, key=lambda c: float(c.get("pct") or c.get("value") or 0.0), reverse=True)[:10]
        bar_vals = [round(float(c.get("pct") or c.get("value") or 0.0), 2) for c in sorted_cls]
        cum_vals: List[float] = []
        running = 0.0
        for bv in bar_vals:
            running = min(100.0, round(running + bv, 2))
            cum_vals.append(running)
        combo_dist_cdf = {
            "kind": "combo_bar_line",
            "title": f"{title} Class Share & Cumulative %",
            "subtitle": f"Category area share (%) and cumulative coverage across {active_raster.get('file_name') or title}.",
            "labels": [str(c.get("label") or f"Class {c.get('id', i)}") for i, c in enumerate(sorted_cls)],
            "bar_values": bar_vals,
            "line_values": cum_vals,
            "bar_label": "Class Share (%)",
            "line_label": "Cumulative (%)",
            "bar_unit": "%",
            "line_unit": "%",
        }
        combo_dist_cdf["interpretation"] = _synthesize_interpretation(combo_dist_cdf, "%")

    # Build a file-specific RankedBarChart breakdown for EVERY active file (categorical OR continuous)
    ranked_breakdown: List[Dict[str, Any]] = []
    if is_cat and classes:
        sorted_cls = sorted(classes, key=lambda c: float(c.get("pct") or c.get("value") or 0.0), reverse=True)[:8]
        ranked_breakdown = [
            {
                "id": f"cls_{c.get('id', i)}",
                "label": str(c.get("label") or f"Class {c.get('id', i)}"),
                "value": round(float(c.get("pct") or c.get("value") or 0.0), 2),
                "unit": "%",
                "color": c.get("color") or _PALETTE[i % len(_PALETTE)],
            }
            for i, c in enumerate(sorted_cls)
        ]
    elif isinstance(dist, dict) and dist.get("bins"):
        top_bins = sorted(dist["bins"], key=lambda b: float(b.get("pct") or 0.0), reverse=True)[:6]
        ranked_breakdown = []
        for i, b in enumerate(top_bins):
            lo = b.get("min", b.get("x0"))
            hi = b.get("max", b.get("x1"))
            if isinstance(lo, (int, float)) and isinstance(hi, (int, float)):
                bin_lbl = f"{float(lo):.3g}–{float(hi):.3g} {unit}".strip()
            else:
                bin_lbl = f"{b.get('label') or b.get('mid') or i} {unit}".strip()
            ranked_breakdown.append({
                "id": f"bin_{i}",
                "label": bin_lbl,
                "value": round(float(b.get("pct") or 0.0), 2),
                "unit": "%",
                "color": _PALETTE[i % len(_PALETTE)],
            })

    primary_chart_data = {
        "is_categorical": is_cat,
        "title": f"{title} {'Class Breakdown' if is_cat else 'Distribution'}",
        "subtitle": (
            f"Proportional area share across {len(classes)} categories in {active_raster.get('file_name') or title}."
            if is_cat
            else f"Statistical value distribution across {active_raster.get('file_name') or title}."
        ),
        "unit": unit,
        "file_name": active_raster.get("file_name"),
        "distribution": dist,
        "cdf": cdf,
        "classes": classes,
        "histogram": hist,
    }
    primary_chart_data["interpretation"] = _synthesize_interpretation(primary_chart_data, unit)

    kpi_items = [
        {
            "label": str(active_raster.get("primary_stat_label") or "Primary"),
            "value": str(active_raster.get("primary_stat_value") or "—"),
            "sub": str(active_raster.get("primary_stat_sub") or ""),
            "unit": unit,
        },
        {
            "label": str(active_raster.get("range_stat_label") or "Range"),
            "value": str(active_raster.get("range_stat_value") or "—"),
            "sub": str(active_raster.get("range_stat_sub") or ""),
            "unit": unit,
        },
        {
            "label": "Resolution",
            "value": str(active_raster.get("resolution_label") or "—"),
            "sub": str(active_raster.get("dimensions_label") or ""),
            "unit": "",
        },
        {
            "label": "Valid Coverage",
            "value": str(active_raster.get("coverage_label") or "100%"),
            "sub": str(active_raster.get("crs") or "EPSG:4326"),
            "unit": "%",
        },
    ]

    return {
        "title": title,
        "file_name": active_raster.get("file_name"),
        "path": active_raster.get("path"),
        "unit": unit,
        "is_categorical": is_cat,
        "is_rgb": bool(active_raster.get("is_rgb")),
        "band_count": int(active_raster.get("band_count") or 1),
        "active_band": int(active_raster.get("active_band") or 1),
        "band_labels": active_raster.get("band_labels") or ["Band 1"],
        "crs": active_raster.get("crs") or "EPSG:4326",
        "bounds_wgs84": active_raster.get("bounds_wgs84"),
        "dimensions": active_raster.get("dimensions"),
        "pixel_size_m": active_raster.get("pixel_size_m"),
        "min": active_raster.get("min"),
        "max": active_raster.get("max"),
        "mean": active_raster.get("mean"),
        "median": active_raster.get("median"),
        "std": active_raster.get("std"),
        "iqr": active_raster.get("iqr"),
        "skewness": active_raster.get("skewness"),
        "p2": active_raster.get("p2"),
        "p98": active_raster.get("p98"),
        "nodata_pct": active_raster.get("nodata_pct", 0.0),
        "valid_pct": active_raster.get("valid_pct", 100.0),
        "distribution": dist,
        "cdf": cdf,
        "classes": classes,
        "histogram": hist,
        "polar_rose": active_raster.get("polar_rose"),
        "combo_dist_cdf": combo_dist_cdf,
        "ranked_breakdown": ranked_breakdown,
        "spatial_profile": spatial_profile,
        "quadrant_breakdown": quadrant_breakdown,
        "primary_chart_data": primary_chart_data,
        "kpis": kpi_items,
    }


def _build_transition_heatmap_from_sankey(sankey_ds: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Derive a 2D class-to-class transition heatmap matrix from a sankey_transitions dataset."""
    if not isinstance(sankey_ds, dict) or not sankey_ds.get("links"):
        return None
    s_links = sankey_ds.get("links") or []
    row_set = list(dict.fromkeys(str(lk.get("source", "")).replace(" (Start)", "") for lk in s_links))[:6]
    col_set = list(dict.fromkeys(str(lk.get("target", "")).replace(" (End)", "") for lk in s_links))[:6]
    if len(row_set) < 2 or len(col_set) < 2:
        return None
    r_idx = {r: i for i, r in enumerate(row_set)}
    c_idx = {c: i for i, c in enumerate(col_set)}
    cells = []
    for lk in s_links:
        r_name = str(lk.get("source", "")).replace(" (Start)", "")
        c_name = str(lk.get("target", "")).replace(" (End)", "")
        if r_name in r_idx and c_name in c_idx:
            cells.append([c_idx[c_name], r_idx[r_name], round(float(lk.get("value") or 0.0), 2)])
    if not cells:
        return None
    hm = {
        "kind": "matrix_2d",
        "title": f"{sankey_ds.get('title', 'Class Transition')} Matrix",
        "subtitle": "2D cross-tabulation matrix of class-to-class transition percentages.",
        "row_labels": row_set,
        "col_labels": col_set,
        "cells": cells,
        "min_val": 0,
        "max_val": max((c[2] for c in cells), default=100),
        "unit": "%",
    }
    hm["interpretation"] = _synthesize_interpretation(hm)
    return hm


def build_dashboard_data_model_and_manifest(
    evidence: Dict[str, Any],
) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    """Construct the split A2UI data model (`/task/*` and `/active_file/*`) plus the `DatasetManifest` allowlist."""
    active_raster = evidence.get("active_raster") or {}
    active_file_bundle = build_active_file_bundle(active_raster)
    result_science = evidence.get("result_science") or {}
    quant_metrics = result_science.get("quantitative_metrics") or []
    datasets = evidence.get("datasets") or {}
    sibling_rasters = evidence.get("sibling_rasters") or []
    output_files = evidence.get("output_files") or []
    vectors = evidence.get("vectors") or []
    timeline = evidence.get("enriched_timeline") or {}

    first_series = next((v for v in datasets.values() if isinstance(v, dict) and "values" in v and "labels" in v), None)
    spark_vals = (first_series.get("values") or [])[:12] if isinstance(first_series, dict) else []
    task_kpis: List[Dict[str, Any]] = []
    for idx_m, m in enumerate(quant_metrics[:8]):
        task_kpis.append({
            "label": m.get("label") or m.get("key") or f"Metric {idx_m + 1}",
            "value": m.get("formatted") or str(m.get("raw_value", "—")),
            "raw_value": m.get("raw_value"),
            "unit": m.get("unit") or "",
            "sparkline": spark_vals if idx_m == 0 and len(spark_vals) >= 3 else [],
        })
    if not task_kpis:
        task_kpis = list(active_file_bundle["kpis"])

    task_datasets = dict(datasets)
    if not any(isinstance(v, list) for v in task_datasets.values()) and sibling_rasters:
        layer_bars = [
            {
                "id": f"layer_{idx_s}",
                "label": str(s.get("title") or s.get("file_name")),
                "value": round(float(s.get("valid_pct", 100.0)), 1),
                "unit": "%",
                "color": _PALETTE[idx_s % len(_PALETTE)],
            }
            for idx_s, s in enumerate(sibling_rasters[:8])
        ]
        if layer_bars:
            task_datasets["workspace_layers_summary"] = layer_bars

    # Add alternative analytical views so every workspace has 10-14 distinct datasets for genuine Regeneration diversity!
    primary_summary = (active_file_bundle.get("primary_chart_data") or {}).get("summary") or {}
    if not active_file_bundle.get("is_categorical") and primary_summary.get("p98") is not None:
        q_keys = [("p02", "p2"), ("p10", "p10"), ("p25", "p25"), ("median", "p50"), ("p75", "p75"), ("p90", "p90"), ("p98", "p98")]
        q_labels: List[str] = []
        q_vals: List[float] = []
        for k_sum, lbl in q_keys:
            if primary_summary.get(k_sum) is not None:
                q_labels.append(lbl)
                q_vals.append(round(float(primary_summary[k_sum]), 3))
        if len(q_vals) >= 4:
            task_datasets["quantile_exceedance"] = {
                "kind": "combo_bar_line",
                "title": f"{active_file_bundle['title']} Percentile Profile",
                "subtitle": f"Quantile progression across {active_file_bundle['file_name']}.",
                "unit": active_file_bundle["unit"],
                "labels": q_labels,
                "bar_values": q_vals,
                "bar_label": f"Value ({active_file_bundle['unit'] or 'raw'})",
                "line_values": [round(100.0 * (i + 1) / len(q_vals), 1) for i in range(len(q_vals))],
                "line_label": "Cumulative %",
            }

    # If multi-date timeline exists, add period-over-period change velocity bars as a distinct analytical view
    if isinstance(timeline, dict) and len(timeline.get("frames") or []) >= 3:
        t_frames = timeline.get("frames") or []
        vel_labels: List[str] = []
        vel_deltas: List[float] = []
        vel_cum: List[float] = []
        running = 0.0
        for idx_f in range(1, len(t_frames)):
            prev_v = float(t_frames[idx_f - 1].get("value") or 0.0)
            cur_v = float(t_frames[idx_f].get("value") or 0.0)
            delta = round(cur_v - prev_v, 2)
            running = round(running + delta, 2)
            vel_labels.append(str(t_frames[idx_f].get("date") or t_frames[idx_f].get("year") or f"T{idx_f}")[:10])
            vel_deltas.append(delta)
            vel_cum.append(running)
        if len(vel_labels) >= 2:
            task_datasets["temporal_velocity_bars"] = {
                "kind": "combo_bar_line",
                "title": f"{timeline.get('metric_name') or 'Temporal'} Step-by-Step Change",
                "subtitle": "Period-over-period change bars paired with cumulative net shift.",
                "unit": str(timeline.get("unit") or ""),
                "labels": vel_labels,
                "bar_values": vel_deltas,
                "bar_label": "Step Change",
                "line_values": vel_cum,
                "line_label": "Cumulative Shift",
            }

    # If sankey_transitions exists, also expose a 2D Transition Heatmap Matrix alternative
    sankey_ds = task_datasets.get("sankey_transitions")
    if isinstance(sankey_ds, dict) and sankey_ds.get("links") and "transition_heatmap" not in task_datasets:
        hm = _build_transition_heatmap_from_sankey(sankey_ds)
        if hm:
            task_datasets["transition_heatmap"] = hm

    data_model: Dict[str, Any] = {
        "task": {
            "task_id": evidence.get("task_id"),
            "status": result_science.get("status"),
            "confidence": result_science.get("confidence"),
            "summary": str(result_science.get("summary") or ""),
            "analyses_performed": list(result_science.get("analyses_performed") or []),
            "artifact_descriptions": dict(result_science.get("artifact_descriptions") or {}),
            "kpis": task_kpis,
            "metrics": quant_metrics,
            "datasets": task_datasets,
            "sibling_rasters": sibling_rasters,
            "output_files": output_files,
            "vectors": vectors,
            "timeline": timeline,
        },
        "active_file": active_file_bundle,
    }

    # Mirror active-file-anchored cross-layer datasets onto active_file_bundle so they
    # are bound to `/active_file/*` and update instantaneously on every file click!
    for af_cross_key in ("bivariate_scatter", "zonal_boxplot", "sankey_transitions"):
        if isinstance(task_datasets.get(af_cross_key), dict):
            active_file_bundle[af_cross_key] = task_datasets[af_cross_key]

    mirrored_matrix_key: Optional[str] = None
    for mat_k in ("correlation_matrix", "transition_heatmap"):
        if isinstance(task_datasets.get(mat_k), dict) and task_datasets[mat_k].get("cells"):
            active_file_bundle["matrix_view"] = task_datasets[mat_k]
            mirrored_matrix_key = mat_k
            break

    primary_data = active_file_bundle["primary_chart_data"]
    primary_count = len(primary_data.get("classes") or primary_data.get("bins") or [])
    manifest: List[Dict[str, Any]] = [
        {
            "dataPath": "/active_file/primary_chart_data",
            "scope": "active_file",
            "compatibleWidgets": (
                ["DonutBreakdown", "RankedBarChart"]
                if active_file_bundle.get("is_categorical")
                else ["DistributionPlot"]
            ),
            "itemCount": primary_count,
            "title": f"{active_file_bundle['title']} Distribution & Class Share",
            "unit": active_file_bundle["unit"],
            "description": primary_data.get("interpretation", ""),
        },
        {
            "dataPath": "/active_file/kpis",
            "scope": "active_file",
            "compatibleWidgets": ["KpiSparkStrip"],
            "itemCount": min(4, len(active_file_bundle.get("kpis") or [])),
            "title": f"{active_file_bundle['title']} Key Measurements",
            "unit": active_file_bundle["unit"],
            "description": f"Live summary statistics (mean, range, resolution, coverage) for the selected layer ({active_file_bundle.get('file_name')}).",
        },
    ]
    if active_file_bundle.get("combo_dist_cdf"):
        manifest.append({
            "dataPath": "/active_file/combo_dist_cdf",
            "scope": "active_file",
            "compatibleWidgets": ["ComboBarLine"],
            "itemCount": len(active_file_bundle["combo_dist_cdf"].get("labels") or []),
            "title": active_file_bundle["combo_dist_cdf"].get("title", "Distribution & Cumulative %"),
            "unit": "%",
            "description": active_file_bundle["combo_dist_cdf"].get("interpretation", ""),
        })
    if active_file_bundle.get("ranked_breakdown"):
        manifest.append({
            "dataPath": "/active_file/ranked_breakdown",
            "scope": "active_file",
            "compatibleWidgets": ["RankedBarChart", "DonutBreakdown"],
            "itemCount": len(active_file_bundle["ranked_breakdown"]),
            "title": f"{active_file_bundle['title']} Ranked Share Breakdown",
            "unit": "%",
            "description": f"Top class or value-bin area shares (%) for {active_file_bundle.get('file_name')}.",
        })
    if active_file_bundle.get("polar_rose"):
        manifest.append({
            "dataPath": "/active_file/polar_rose",
            "scope": "active_file",
            "compatibleWidgets": ["PolarRose"],
            "itemCount": len(active_file_bundle["polar_rose"].get("sectors") or []),
            "title": active_file_bundle["polar_rose"].get("title", "Directional Gradient Rose"),
            "unit": "%",
            "description": active_file_bundle["polar_rose"].get("interpretation", ""),
        })
    if isinstance(active_file_bundle.get("spatial_profile"), dict):
        sp_ds = active_file_bundle["spatial_profile"]
        manifest.append({
            "dataPath": "/active_file/spatial_profile",
            "scope": "active_file",
            "compatibleWidgets": ["TimeSeriesPlot"],
            "itemCount": len(sp_ds.get("values") or []),
            "title": str(sp_ds.get("title") or f"{active_file_bundle['title']} West–East Transect"),
            "unit": str(sp_ds.get("unit") or active_file_bundle["unit"]),
            "description": str(sp_ds.get("interpretation") or sp_ds.get("subtitle") or ""),
        })
    if isinstance(active_file_bundle.get("quadrant_breakdown"), dict) and not active_file_bundle.get("is_categorical"):
        qb_ds = active_file_bundle["quadrant_breakdown"]
        qb_boxes = qb_ds.get("boxes") or []
        qb_flat = [v for b in qb_boxes for v in (b if isinstance(b, (list, tuple)) else [])]
        if qb_flat and (max(qb_flat) - min(qb_flat)) > 1e-6:
            manifest.append({
                "dataPath": "/active_file/quadrant_breakdown",
                "scope": "active_file",
                "compatibleWidgets": ["BoxViolinPlot"],
                "itemCount": len(qb_ds.get("categories") or []),
                "title": str(qb_ds.get("title") or f"{active_file_bundle['title']} Quadrant Spread"),
                "unit": str(qb_ds.get("unit") or active_file_bundle["unit"]),
                "description": str(qb_ds.get("interpretation") or qb_ds.get("subtitle") or ""),
            })
    if isinstance(active_file_bundle.get("matrix_view"), dict):
        mv_ds = active_file_bundle["matrix_view"]
        manifest.append({
            "dataPath": "/active_file/matrix_view",
            "scope": "active_file",
            "compatibleWidgets": ["HeatmapMatrix"],
            "itemCount": len(mv_ds.get("row_labels") or []),
            "title": str(mv_ds.get("title") or "Layer Interaction Matrix"),
            "unit": str(mv_ds.get("unit") or ""),
            "description": str(mv_ds.get("interpretation") or mv_ds.get("subtitle") or ""),
        })
    if isinstance(active_file_bundle.get("bivariate_scatter"), dict):
        sc_ds = active_file_bundle["bivariate_scatter"]
        manifest.append({
            "dataPath": "/active_file/bivariate_scatter",
            "scope": "active_file",
            "compatibleWidgets": ["ScatterRegression"],
            "itemCount": len(sc_ds.get("points") or []),
            "title": str(sc_ds.get("title") or "Active Layer Cross-Layer Regression"),
            "unit": str(sc_ds.get("unit") or ""),
            "description": str(sc_ds.get("interpretation") or sc_ds.get("subtitle") or ""),
        })
    if isinstance(active_file_bundle.get("zonal_boxplot"), dict):
        zb_ds = active_file_bundle["zonal_boxplot"]
        manifest.append({
            "dataPath": "/active_file/zonal_boxplot",
            "scope": "active_file",
            "compatibleWidgets": ["BoxViolinPlot"],
            "itemCount": len(zb_ds.get("categories") or []),
            "title": str(zb_ds.get("title") or "Active Layer Zonal Quartile Spread"),
            "unit": str(zb_ds.get("unit") or ""),
            "description": str(zb_ds.get("interpretation") or zb_ds.get("subtitle") or ""),
        })
    if isinstance(active_file_bundle.get("sankey_transitions"), dict):
        sk_ds = active_file_bundle["sankey_transitions"]
        manifest.append({
            "dataPath": "/active_file/sankey_transitions",
            "scope": "active_file",
            "compatibleWidgets": ["SankeyFlow"],
            "itemCount": len(sk_ds.get("nodes") or []),
            "title": str(sk_ds.get("title") or "Active Layer Transition Flow"),
            "unit": str(sk_ds.get("unit") or "km²"),
            "description": str(sk_ds.get("interpretation") or sk_ds.get("subtitle") or ""),
        })

    # Expose /task/timeline when >= 2 temporal frames exist (enables Globe-Synchronized TemporalAnimationPlayer!)
    if isinstance(timeline, dict) and len(timeline.get("frames") or []) >= 2:
        timeline["interpretation"] = _synthesize_interpretation(timeline, str(timeline.get("unit") or ""))
        manifest.append({
            "dataPath": "/task/timeline",
            "scope": "task",
            "compatibleWidgets": ["TemporalAnimationPlayer", "TimeSeriesPlot"],
            "itemCount": len(timeline.get("frames") or []),
            "title": str(timeline.get("metric_name") or timeline.get("title") or "Multi-Date Temporal Progression"),
            "unit": str(timeline.get("unit") or ""),
            "frame_count": len(timeline.get("frames") or []),
            "description": timeline.get("interpretation", "Animated multi-date progression synchronized with the 3D globe."),
        })

    kind_to_widgets: Dict[str, List[str]] = {
        "distribution": ["DistributionPlot"],
        "matrix_2d": ["HeatmapMatrix"],
        "scatter": ["ScatterRegression"],
        "boxplot": ["BoxViolinPlot"],
        "sankey": ["SankeyFlow"],
        "polar_rose": ["PolarRose"],
        "combo_bar_line": ["ComboBarLine", "TimeSeriesPlot"],
    }

    _mirrored_to_active_file = {
        "bivariate_scatter",
        "zonal_boxplot",
        "sankey_transitions",
        "combo_dist_cdf",
        "polar_rose_primary",
    }
    if mirrored_matrix_key:
        _mirrored_to_active_file.add(mirrored_matrix_key)

    for k, ds in task_datasets.items():
        if k in _mirrored_to_active_file:
            continue
        path_str = f"/task/datasets/{k}"
        if isinstance(ds, list):
            interp = _synthesize_interpretation(ds)
            compat_list = ["DonutBreakdown", "RankedBarChart"] if len(ds) <= 3 else ["RankedBarChart", "DonutBreakdown"]
            manifest.append({
                "dataPath": path_str,
                "scope": "task",
                "compatibleWidgets": compat_list,
                "itemCount": len(ds),
                "title": humanize_key(k),
                "unit": ds[0].get("unit", "") if ds and isinstance(ds[0], dict) else "",
                "description": interp,
            })
        elif isinstance(ds, dict):
            ds["interpretation"] = _synthesize_interpretation(ds)
            kind = str(ds.get("kind") or "")
            item_cnt = len(
                ds.get("nodes")
                or ds.get("points")
                or ds.get("categories")
                or ds.get("row_labels")
                or ds.get("bins")
                or ds.get("labels")
                or []
            )
            if kind in kind_to_widgets:
                manifest.append({
                    "dataPath": path_str,
                    "scope": "task",
                    "compatibleWidgets": kind_to_widgets[kind],
                    "itemCount": item_cnt,
                    "title": ds.get("title", humanize_key(k)),
                    "unit": ds.get("unit", ""),
                    "description": ds.get("interpretation", ""),
                })
            elif "labels" in ds and "values" in ds:
                manifest.append({
                    "dataPath": path_str,
                    "scope": "task",
                    "compatibleWidgets": ["TimeSeriesPlot", "ComboBarLine"],
                    "itemCount": len(ds.get("labels") or []),
                    "title": ds.get("title", humanize_key(k)),
                    "unit": ds.get("unit", ""),
                    "description": ds.get("interpretation", ""),
                })

    return data_model, manifest


def expand_manifest_for_bento(manifest: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """
    Dynamically expand each `DatasetManifest` entry's `compatibleWidgets` using the
    100-widget `BENTO_WIDGET_CATALOG` based strictly on the entry's abstract data
    shape (`dataPath` and classic compatible widget types) — zero hardcoding and
    without mutating the Classic 1D manifest.
    """
    from harness.bento_catalog import widgets_for_data_kind

    primary_entry = next(
        (m for m in (manifest or []) if str(m.get("dataPath") or "") == "/active_file/primary_chart_data"),
        None,
    )
    is_categorical_primary = bool(
        primary_entry and "DonutBreakdown" in (primary_entry.get("compatibleWidgets") or [])
    )
    continuous_only_widgets = {
        "HeroMetricTile",
        "DeltaBadgeTile",
        "RangeSpanTile",
        "ExtremePairTile",
        "QualityHealthTile",
        "SemiArcGauge",
        "BulletTargetBar",
        "ThresholdMeter",
        "BalanceScaleGauge",
        "SkewnessMeter",
        "ConfidenceDial",
        "RiskIndexGauge",
        "ZScoreDistribution",
        "LogScaleHistogram",
        "KdeDensityCurve",
        "BimodalPeakPlot",
        "TailOutlierPlot",
        "PercentileLadder",
        "QuantileStripPlot",
        "DistributionPlot",
    }

    expanded: List[Dict[str, Any]] = []
    for entry in manifest or []:
        e = dict(entry)
        dp = str(e.get("dataPath") or "")
        classic_compat = list(e.get("compatibleWidgets") or [])
        kinds: List[str] = []

        if dp == "/active_file/kpis":
            kinds.extend(["kpis", "summary"])
            if is_categorical_primary:
                kinds.append("categorical")
        elif dp == "/active_file/primary_chart_data":
            if is_categorical_primary:
                kinds.extend(["categorical", "ranked"])
            else:
                kinds.extend(["distribution", "combo"])
        elif dp == "/active_file/combo_dist_cdf":
            kinds.extend(["combo", "distribution"])
        elif dp == "/active_file/ranked_breakdown":
            kinds.extend(["ranked", "categorical", "summary"])
        elif dp == "/active_file/polar_rose":
            kinds.append("polar")
        elif dp == "/active_file/spatial_profile":
            kinds.extend(["spatial_profile", "timeseries"])
        elif dp in ("/active_file/quadrant_breakdown", "/active_file/zonal_boxplot"):
            kinds.append("boxplot")
        elif dp == "/active_file/matrix_view":
            kinds.append("matrix")
        elif dp == "/active_file/bivariate_scatter":
            kinds.append("scatter")
        elif dp == "/active_file/sankey_transitions":
            kinds.append("sankey")
        elif dp == "/task/timeline":
            kinds.extend(["timeline", "timeseries"])
        else:
            # Generic /task/datasets/* inference from classic_compat
            compat_to_kind = {
                "DistributionPlot": "distribution",
                "DonutBreakdown": "categorical",
                "RankedBarChart": "ranked",
                "HeatmapMatrix": "matrix",
                "ScatterRegression": "scatter",
                "BoxViolinPlot": "boxplot",
                "SankeyFlow": "sankey",
                "PolarRose": "polar",
                "ComboBarLine": "combo",
                "TimeSeriesPlot": "timeseries",
                "TemporalAnimationPlayer": "timeline",
                "KpiSparkStrip": "kpis",
            }
            for cw in classic_compat:
                if cw in compat_to_kind and compat_to_kind[cw] not in kinds:
                    kinds.append(compat_to_kind[cw])

        bento_compat: List[str] = list(classic_compat)
        for k in kinds:
            for wid in widgets_for_data_kind(k):
                if is_categorical_primary and dp.startswith("/active_file/") and wid in continuous_only_widgets:
                    continue
                if wid not in bento_compat:
                    bento_compat.append(wid)
        e["compatibleWidgets"] = bento_compat
        expanded.append(e)
    return expanded


def collect_scientific_evidence(
    task_id: str,
    run_dir: Path,
    raster_file: Path,
    rel_path: str,
    stats_data: Dict[str, Any],
    band: int = 1,
    ts_files: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Collect the complete workspace-level evidence bundle and `/task/*` + `/active_file/*` data model."""
    print(
        f"[A2UI Dashboard] Step 1/3: Collecting scientific evidence for task={task_id}, active_file={raster_file.name}...",
        flush=True,
    )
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

    if not active_raster.get("is_categorical") and not active_raster.get("is_rgb") and int(active_raster.get("band_count") or 1) >= 2:
        bp = compute_multiband_boxplot(raster_file, active_raster.get("band_labels") or [], active_raster.get("unit") or "", f"{active_raster['title']} Band Spread")
        if bp:
            named_datasets["band_boxplot"] = bp
        bc = compute_multiband_correlation_matrix(raster_file, active_raster.get("band_labels") or [], f"{active_raster['title']} Band Correlation")
        if bc:
            named_datasets["band_correlation"] = bc

    cont_siblings = [
        s for s in sibling_rasters
        if not s.get("categorical") and not any(x in str(s.get("file_name", "")).lower() for x in ("rgb", "truecolor"))
        and (outputs_dir / str(s.get("file_name", ""))).is_file()
    ]
    cat_siblings = [
        s for s in sibling_rasters
        if s.get("categorical") and (outputs_dir / str(s.get("file_name", ""))).is_file()
    ]

    dist_added = 0
    for s in cont_siblings:
        if s.get("is_active") or dist_added >= 3:
            continue
        sp = outputs_dir / str(s["file_name"])
        slug = f"dist_{re.sub(r'[^a-z0-9_]', '_', sp.stem.lower())[:22]}"
        d_obj, cdf_obj = compute_raster_distribution_and_cdf(sp, str(s.get("title") or sp.stem), str(s.get("unit") or ""))
        if d_obj and d_obj.get("bins"):
            named_datasets[slug] = d_obj
            if cdf_obj and cdf_obj.get("labels"):
                named_datasets[f"cdf_{re.sub(r'[^a-z0-9_]', '_', sp.stem.lower())[:20]}"] = cdf_obj
            dist_added += 1

    if len(cont_siblings) >= 2 and "bivariate_scatter" not in named_datasets:
        a_c = next((s for s in cont_siblings if s.get("is_active")), cont_siblings[0])
        for o_c in cont_siblings:
            if o_c["file_name"] == a_c["file_name"]:
                continue
            sc = compute_bivariate_scatter(
                outputs_dir / str(a_c["file_name"]),
                outputs_dir / str(o_c["file_name"]),
                str(a_c.get("title") or a_c["file_name"]),
                str(o_c.get("title") or o_c["file_name"]),
                str(a_c.get("unit") or ""),
                str(o_c.get("unit") or ""),
            )
            if sc and sc.get("points"):
                named_datasets["bivariate_scatter"] = sc
                break

    if len(cont_siblings) >= 2 and "correlation_matrix" not in named_datasets:
        corr = compute_correlation_matrix(
            [(outputs_dir / str(s["file_name"]), str(s.get("title") or s["file_name"])) for s in cont_siblings[:6]],
            title="Inter-Layer Pearson Correlation",
        )
        if corr:
            named_datasets["correlation_matrix"] = corr

    if cont_siblings and cat_siblings and "zonal_boxplot" not in named_datasets:
        c_s = next((s for s in cont_siblings if s.get("is_active")), cont_siblings[0])
        k_s = next((s for s in cat_siblings if s.get("is_active")), cat_siblings[0])
        int_lbls = {int(k): str(v) for k, v in (k_s.get("class_labels") or {}).items() if str(k).lstrip("-").isdigit()}
        zb = compute_zonal_boxplot(
            outputs_dir / str(c_s["file_name"]),
            outputs_dir / str(k_s["file_name"]),
            str(c_s.get("title") or c_s["file_name"]),
            str(k_s.get("title") or k_s["file_name"]),
            str(c_s.get("unit") or ""),
            int_lbls,
        )
        if zb:
            named_datasets["zonal_boxplot"] = zb

    # Filter out transition/change/diff rasters when pairing state rasters for Sankey flow
    state_cat_siblings = [
        s for s in cat_siblings
        if not any(tok in str(s.get("file_name", "")).lower() for tok in ("transition", "change", "diff"))
    ]
    sankey_pool = state_cat_siblings if len(state_cat_siblings) >= 2 else cat_siblings
    if len(sankey_pool) >= 2 and not any(ds.get("kind") == "sankey" for ds in named_datasets.values()):
        first_cat, last_cat = sankey_pool[0], sankey_pool[-1]
        ws_lbls = _collect_workspace_class_labels(outputs_dir)
        raw_lbls = last_cat.get("class_labels") or first_cat.get("class_labels") or {}
        int_lbls = {**ws_lbls, **{int(k): str(v) for k, v in raw_lbls.items() if str(k).lstrip("-").isdigit()}}
        sk_flow = compute_categorical_sankey(
            outputs_dir / str(first_cat["file_name"]),
            outputs_dir / str(last_cat["file_name"]),
            str(first_cat.get("title") or first_cat["file_name"]),
            str(last_cat.get("title") or last_cat["file_name"]),
            int_lbls,
        )
        if sk_flow:
            named_datasets["sankey_transitions"] = sk_flow

    if active_raster.get("polar_rose"):
        named_datasets["polar_rose_primary"] = active_raster["polar_rose"]
    elif cont_siblings:
        c0 = cont_siblings[0]
        pr_obj = compute_polar_rose_stats(outputs_dir / str(c0["file_name"]), f"{c0.get('title', c0['file_name'])} Directional Rose", str(c0.get("unit") or ""))
        if pr_obj:
            named_datasets["polar_rose_primary"] = pr_obj

    first_series_key = next((k for k, v in named_datasets.items() if v.get("kind") == "series"), None)
    if first_series_key and "combo_series_anomaly" not in named_datasets:
        cb_s = compute_combo_bar_line_from_series(named_datasets[first_series_key])
        if cb_s:
            named_datasets["combo_series_anomaly"] = cb_s
    if active_raster.get("combo_dist_cdf") and "combo_dist_cdf" not in named_datasets:
        named_datasets["combo_dist_cdf"] = active_raster["combo_dist_cdf"]

    cwd = Path.cwd()
    output_files: List[Dict[str, Any]] = []
    for s in sibling_rasters:
        fp = outputs_dir / str(s["file_name"])
        try:
            rel_p = fp.relative_to(cwd).as_posix()
        except ValueError:
            rel_p = fp.as_posix()
        output_files.append({
            "file_name": s["file_name"],
            "path": rel_p,
            "title": s["title"],
            "kind": "categorical_raster" if s.get("categorical") else "continuous_raster",
            "bands": s.get("bands", 1),
            "unit": s.get("unit", ""),
            "is_active": bool(s.get("is_active")),
        })

    data_model_datasets: Dict[str, Any] = {}
    for k, ds in named_datasets.items():
        if ds.get("kind") == "bars":
            data_model_datasets[k] = ds["items"]
        elif ds.get("kind") == "series":
            data_model_datasets[k] = {
                "title": ds["title"],
                "unit": ds["unit"],
                "labels": ds["labels"],
                "values": ds["values"],
            }
        else:
            data_model_datasets[k] = ds

    ev_bundle: Dict[str, Any] = {
        "task_id": task_id,
        "outputs_dir": outputs_dir,
        "has_3d_terrain": can_3d,
        "active_raster": active_raster,
        "sibling_rasters": sibling_rasters,
        "vectors": vectors,
        "result_science": result_science,
        "csv_summaries": csv_summaries,
        "datasets": data_model_datasets,
        "output_files": output_files,
        "enriched_timeline": enriched_timeline,
    }
    data_model, manifest = build_dashboard_data_model_and_manifest(ev_bundle)
    ev_bundle["data_model"] = data_model
    ev_bundle["dataset_manifest"] = manifest
    print(
        f"[A2UI Dashboard] Step 1/3 Complete: {len(manifest)} verified manifest datasets ready "
        f"({len(sibling_rasters)} rasters, {len(data_model_datasets)} cross-layer datasets)",
        flush=True,
    )
    return ev_bundle


def collect_active_file_patch(
    raster_file: Path,
    rel_path: str,
    stats_data: Dict[str, Any],
    band: int = 1,
    run_dir: Optional[Path] = None,
) -> Any:
    """
    Fast (<80ms, 0 LLM calls) computation of `/active_file` AND all file-dependent cross-layer
    datasets (`/task/datasets/bivariate_scatter`, `zonal_boxplot`, `sankey_transitions`,
    `polar_rose_primary`, `combo_dist_cdf`, and secondary sibling distribution) whenever the
    user clicks a different GeoTIFF in Analysis Overlays.
    """
    print(
        f"[A2UI Dashboard] Active-File Switch (0 LLM calls): Computing /active_file/* + cross-layer patch for {raster_file.name} (band={band})...",
        flush=True,
    )
    active_raster = _compute_active_raster_telemetry(raster_file, rel_path, stats_data, band)
    bundle = build_active_file_bundle(active_raster)

    patched_datasets: Dict[str, Any] = {}
    outputs_dir = find_outputs_dir(run_dir, raster_file) if run_dir else raster_file.parent
    if outputs_dir and outputs_dir.is_dir():
        result_science, _ = _extract_result_science(outputs_dir)
        sibling_rasters = _collect_sibling_rasters(
            outputs_dir,
            raster_file,
            artifact_descriptions=result_science.get("artifact_descriptions"),
        )
        cont_siblings = [
            s for s in sibling_rasters
            if not s.get("categorical")
            and not any(x in str(s.get("file_name", "")).lower() for x in ("rgb", "truecolor"))
            and (outputs_dir / str(s.get("file_name", ""))).is_file()
        ]
        cat_siblings = [
            s for s in sibling_rasters
            if s.get("categorical") and (outputs_dir / str(s.get("file_name", ""))).is_file()
        ]

        if bundle.get("polar_rose"):
            patched_datasets["polar_rose_primary"] = bundle["polar_rose"]
        if bundle.get("combo_dist_cdf"):
            patched_datasets["combo_dist_cdf"] = bundle["combo_dist_cdf"]

        # Recompute bivariate_scatter with the newly clicked file as primary axis
        # Try all other continuous siblings so spatially disjoint pairs (e.g. trees vs buildings) fall through cleanly
        if len(cont_siblings) >= 2:
            a_c = next((s for s in cont_siblings if s.get("file_name") == raster_file.name), cont_siblings[0])
            for o_c in cont_siblings:
                if o_c["file_name"] == a_c["file_name"]:
                    continue
                sc = compute_bivariate_scatter(
                    outputs_dir / str(a_c["file_name"]),
                    outputs_dir / str(o_c["file_name"]),
                    str(a_c.get("title") or a_c["file_name"]),
                    str(o_c.get("title") or o_c["file_name"]),
                    str(a_c.get("unit") or ""),
                    str(o_c.get("unit") or ""),
                )
                if sc and sc.get("points"):
                    sc["subtitle"] = f"Spatial co-variation of {a_c.get('title')} vs. {o_c.get('title')}."
                    sc["interpretation"] = _synthesize_interpretation(sc)
                    patched_datasets["bivariate_scatter"] = sc
                    bundle["bivariate_scatter"] = sc
                    break

        # Recompute zonal_boxplot with the newly clicked continuous or categorical layer
        if cont_siblings and cat_siblings:
            c_s = next((s for s in cont_siblings if s.get("file_name") == raster_file.name), cont_siblings[0])
            k_s = next((s for s in cat_siblings if s.get("file_name") == raster_file.name), cat_siblings[0])
            int_lbls = {int(k): str(v) for k, v in (k_s.get("class_labels") or {}).items() if str(k).lstrip("-").isdigit()}
            zb = compute_zonal_boxplot(
                outputs_dir / str(c_s["file_name"]),
                outputs_dir / str(k_s["file_name"]),
                str(c_s.get("title") or c_s["file_name"]),
                str(k_s.get("title") or k_s["file_name"]),
                str(c_s.get("unit") or ""),
                int_lbls,
            )
            if zb:
                zb["subtitle"] = f"Quartile spread (p5–p95) of {c_s.get('title')} across {k_s.get('title')} zones."
                zb["interpretation"] = _synthesize_interpretation(zb)
                patched_datasets["zonal_boxplot"] = zb
                bundle["zonal_boxplot"] = zb

        # Recompute sankey_transitions anchored on the newly clicked categorical layer
        state_cat_siblings = [
            s for s in cat_siblings
            if not any(tok in str(s.get("file_name", "")).lower() for tok in ("transition", "change", "diff"))
        ]
        sankey_pool = state_cat_siblings if len(state_cat_siblings) >= 2 else cat_siblings
        if len(sankey_pool) >= 2:
            first_cat = next((s for s in sankey_pool if s.get("file_name") == raster_file.name), sankey_pool[0])
            last_cat = next((s for s in reversed(sankey_pool) if s.get("file_name") != first_cat.get("file_name")), sankey_pool[-1])
            ws_lbls = _collect_workspace_class_labels(outputs_dir)
            raw_lbls = last_cat.get("class_labels") or first_cat.get("class_labels") or {}
            int_lbls = {**ws_lbls, **{int(k): str(v) for k, v in raw_lbls.items() if str(k).lstrip("-").isdigit()}}
            sk_flow = compute_categorical_sankey(
                outputs_dir / str(first_cat["file_name"]),
                outputs_dir / str(last_cat["file_name"]),
                str(first_cat.get("title") or first_cat["file_name"]),
                str(last_cat.get("title") or last_cat["file_name"]),
                int_lbls,
            )
            if sk_flow:
                sk_flow["subtitle"] = f"Category transitions between {first_cat.get('file_name')} and {last_cat.get('file_name')}."
                sk_flow["interpretation"] = _synthesize_interpretation(sk_flow)
                patched_datasets["sankey_transitions"] = sk_flow
                bundle["sankey_transitions"] = sk_flow

        # Recompute /active_file/matrix_view so HeatmapMatrix never goes blank on file switch!
        if len(cont_siblings) >= 2:
            ordered_cont = sorted(cont_siblings, key=lambda x: 0 if x.get("file_name") == raster_file.name else 1)
            corr = compute_correlation_matrix(
                [(outputs_dir / str(s["file_name"]), str(s.get("title") or s["file_name"])) for s in ordered_cont[:6]],
                title="Inter-Layer Pearson Correlation",
            )
            if corr and corr.get("cells"):
                corr["interpretation"] = _synthesize_interpretation(corr)
                patched_datasets["correlation_matrix"] = corr
                bundle["matrix_view"] = corr
        if not bundle.get("matrix_view") and isinstance(bundle.get("sankey_transitions"), dict):
            hm = _build_transition_heatmap_from_sankey(bundle["sankey_transitions"])
            if hm:
                patched_datasets["transition_heatmap"] = hm
                bundle["matrix_view"] = hm

        # Recompute workspace_layers_summary with the clicked layer promoted first (valid coverage % — never raw mean with %!)
        ordered_siblings = sorted(sibling_rasters, key=lambda x: 0 if x.get("file_name") == raster_file.name else 1)
        if ordered_siblings:
            patched_datasets["workspace_layers_summary"] = [
                {
                    "id": f"layer_{idx_s}",
                    "label": str(s.get("title") or s.get("file_name")),
                    "value": round(float(s.get("valid_pct", 100.0)), 1),
                    "unit": "%",
                    "color": _PALETTE[idx_s % len(_PALETTE)],
                }
                for idx_s, s in enumerate(ordered_siblings[:8])
            ]

        # If a task-level dist_* slot matches the newly clicked file (already shown in /active_file/primary_chart_data),
        # swap ONLY that colliding slot to an unshown complementary sibling — never overwrite all dist_* slots with one file!
        clicked_dist_slug = f"dist_{re.sub(r'[^a-z0-9_]', '_', raster_file.stem.lower())[:22]}"
        clicked_cdf_slug = f"cdf_{re.sub(r'[^a-z0-9_]', '_', raster_file.stem.lower())[:20]}"
        other_cont = [s for s in cont_siblings if s.get("file_name") != raster_file.name]
        # Prefer a sibling not already likely to be shown first, falling back to the first other continuous layer
        comp_cont = other_cont[-1] if len(other_cont) > 1 else (other_cont[0] if other_cont else None)
        if comp_cont:
            comp_p = outputs_dir / str(comp_cont["file_name"])
            comp_d, comp_cdf = compute_raster_distribution_and_cdf(
                comp_p,
                str(comp_cont.get("title") or comp_p.stem),
                str(comp_cont.get("unit") or ""),
            )
            if comp_d and comp_d.get("bins"):
                comp_d["subtitle"] = f"Complementary distribution across {comp_cont.get('file_name')} (paired with {raster_file.name})."
                comp_d["interpretation"] = _synthesize_interpretation(comp_d)
                patched_datasets[clicked_dist_slug] = comp_d
                if comp_cdf and comp_cdf.get("labels"):
                    comp_cdf["subtitle"] = f"Cumulative exceedance across {comp_cont.get('file_name')}."
                    comp_cdf["interpretation"] = _synthesize_interpretation(comp_cdf)
                    patched_datasets[clicked_cdf_slug] = comp_cdf

    print(
        f"[A2UI Dashboard] Active-File Switch Complete: {raster_file.name} -> is_categorical={bundle['is_categorical']}, patched_datasets={list(patched_datasets.keys())}",
        flush=True,
    )
    if run_dir is not None:
        return bundle, patched_datasets
    return bundle
