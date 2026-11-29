"""
Scientific Statistical Computation Module for GeoLLM A2UI Dashboards.

All scientific measurements, distributions, KDE curves, quantiles, bivariate
correlations, multi-band boxplots, and 2D transition/confusion matrices are
computed strictly in Python/NumPy from actual geospatial outputs.
The LLM never fabricates statistical values — it selects and binds to these
verified datasets via A2UI `dataPath` pointers.
"""

from __future__ import annotations

import math
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np


def compute_distribution_stats(
    valid_vals: np.ndarray,
    unit: str = "",
    title: str = "Value Distribution",
    min_bins: int = 16,
    max_bins: int = 28,
) -> Dict[str, Any]:
    """
    Compute full summary statistics, adaptive-bin histogram, and Gaussian KDE
    density curve for a 1D array of finite continuous raster values.
    """
    arr = np.asarray(valid_vals, dtype=np.float64)
    arr = arr[np.isfinite(arr)]
    if arr.size == 0:
        return {
            "kind": "distribution",
            "title": title,
            "unit": unit,
            "summary": {},
            "bins": [],
            "kde": {"x": [], "y": []},
        }

    n = int(arr.size)
    pcts = np.percentile(arr, [2, 5, 10, 25, 50, 75, 90, 95, 98])
    p02, p05, p10, p25, p50, p75, p90, p95, p98 = [float(x) for x in pcts]
    mean_v = float(np.mean(arr))
    std_v = float(np.std(arr))
    min_v = float(np.min(arr))
    max_v = float(np.max(arr))
    iqr_v = float(p75 - p25)

    skew_v = 0.0
    if std_v > 1e-12 and n >= 3:
        z = (arr - mean_v) / std_v
        skew_v = float(np.mean(z ** 3))

    def _r(v: float) -> float:
        return round(v, 4)

    summary = {
        "count": n,
        "min": _r(min_v),
        "max": _r(max_v),
        "mean": _r(mean_v),
        "median": _r(p50),
        "std": _r(std_v),
        "iqr": _r(iqr_v),
        "skewness": round(skew_v, 3),
        "p02": _r(p02),
        "p05": _r(p05),
        "p10": _r(p10),
        "p25": _r(p25),
        "p50": _r(p50),
        "p75": _r(p75),
        "p90": _r(p90),
        "p95": _r(p95),
        "p98": _r(p98),
    }

    # Range clipped to [p02, p98] when non-degenerate to prevent extreme outliers crushing bins
    lo = p02 if p98 > p02 else min_v
    hi = p98 if p98 > p02 else max_v
    if hi <= lo:
        hi = lo + 1.0
    span = hi - lo

    # Freedman-Diaconis rule clamped to [min_bins, max_bins]
    if iqr_v > 1e-12 and n > 10:
        bw = 2.0 * iqr_v * (n ** (-1.0 / 3.0))
        est_bins = int(round(span / bw)) if bw > 1e-12 else 20
    else:
        est_bins = int(round(1 + math.log2(max(2, n))))
    n_bins = max(min_bins, min(max_bins, est_bins))

    clipped = np.clip(arr, lo, hi)
    counts, edges = np.histogram(clipped, bins=n_bins, range=(lo, hi))
    total_c = max(1, int(counts.sum()))
    bin_w = span / n_bins
    max_pct = max((100.0 * int(c) / total_c for c in counts), default=1.0) or 1.0

    bins_out: List[Dict[str, Any]] = []
    for i_b, cnt in enumerate(counts):
        bmin = float(edges[i_b])
        bmax = float(edges[i_b + 1])
        pct = round(100.0 * int(cnt) / total_c, 2)
        density = round((int(cnt) / (total_c * bin_w)) if bin_w > 0 else 0.0, 5)
        mid = (bmin + bmax) / 2.0
        lbl = f"{mid:.0f}" if span >= 40 else (f"{mid:.1f}" if span >= 5 else f"{mid:.2f}")
        bins_out.append({
            "label": lbl,
            "mid": round(mid, 4),
            "min": round(bmin, 4),
            "max": round(bmax, 4),
            "count": int(cnt),
            "pct": pct,
            "density": density,
            "norm": round(min(100.0, (pct / max_pct) * 100.0), 1),
        })

    # Fast Gaussian KDE on a bounded subsample (<= 4000 pts) scaled to percentage-per-bin for overlay
    kde_x: List[float] = []
    kde_y: List[float] = []
    if n >= 10 and std_v > 1e-12:
        if n > 4000:
            step = max(1, n // 4000)
            sample = clipped[::step][:4000]
        else:
            sample = clipped
        s_std = float(np.std(sample))
        if s_std > 1e-12:
            # Silverman's bandwidth
            h = 1.06 * s_std * (sample.size ** (-0.2))
            h = max(h, span / 48.0)
            grid = np.linspace(lo, hi, 48)
            diffs = (grid[:, None] - sample[None, :]) / h
            dens = np.mean(np.exp(-0.5 * diffs * diffs), axis=1) / (h * math.sqrt(2.0 * math.pi))
            # Scale density -> % per histogram bin so KDE overlays cleanly on the same Y-axis as bin %
            pct_curve = dens * bin_w * 100.0
            kde_x = [round(float(x), 4) for x in grid]
            kde_y = [round(float(y), 3) for y in pct_curve]

    return {
        "kind": "distribution",
        "title": title,
        "unit": unit,
        "summary": summary,
        "bins": bins_out,
        "kde": {"x": kde_x, "y": kde_y},
    }


def compute_bivariate_scatter(
    path_a: Path,
    path_b: Path,
    label_a: str,
    label_b: str,
    unit_a: str = "",
    unit_b: str = "",
    max_points: int = 300,
) -> Optional[Dict[str, Any]]:
    """
    Align two continuous GeoTIFFs on a fast 160px grid, compute Pearson r, R²,
    OLS linear regression, and return a subsampled scatter dataset.
    """
    try:
        import rasterio
        from rasterio.warp import Resampling, reproject

        with rasterio.open(path_a) as sa, rasterio.open(path_b) as sb:
            scale = min(1.0, 160.0 / max(sa.height, sa.width, 1))
            oh = max(8, int(sa.height * scale))
            ow = max(8, int(sa.width * scale))
            dst_t = sa.transform * sa.transform.scale(sa.width / ow, sa.height / oh)

            arr_a = np.full((oh, ow), np.nan, dtype=np.float32)
            arr_b = np.full((oh, ow), np.nan, dtype=np.float32)
            reproject(
                source=rasterio.band(sa, 1),
                destination=arr_a,
                src_transform=sa.transform,
                src_crs=sa.crs,
                src_nodata=sa.nodata,
                dst_transform=dst_t,
                dst_crs=sa.crs,
                dst_nodata=np.nan,
                resampling=Resampling.bilinear,
            )
            reproject(
                source=rasterio.band(sb, 1),
                destination=arr_b,
                src_transform=sb.transform,
                src_crs=sb.crs,
                src_nodata=sb.nodata,
                dst_transform=dst_t,
                dst_crs=sa.crs,
                dst_nodata=np.nan,
                resampling=Resampling.bilinear,
            )

        mask = np.isfinite(arr_a) & np.isfinite(arr_b)
        va = arr_a[mask].astype(np.float64)
        vb = arr_b[mask].astype(np.float64)
        if va.size < 20:
            return None

        std_a = float(np.std(va))
        std_b = float(np.std(vb))
        if std_a < 1e-12 or std_b < 1e-12:
            return None

        # Clip extreme 1% tails for cleaner scatter visualization
        pa01, pa99 = np.percentile(va, [1, 99])
        pb01, pb99 = np.percentile(vb, [1, 99])
        inlier = (va >= pa01) & (va <= pa99) & (vb >= pb01) & (vb <= pb99)
        if int(inlier.sum()) >= 20:
            va = va[inlier]
            vb = vb[inlier]

        r = float(np.corrcoef(va, vb)[0, 1])
        if not math.isfinite(r):
            r = 0.0
        slope, intercept = np.polyfit(va, vb, 1)

        # Deterministic stride subsample
        stride = max(1, va.size // max_points)
        pts = [
            [round(float(x), 4), round(float(y), 4)]
            for x, y in zip(va[::stride][:max_points], vb[::stride][:max_points])
        ]

        return {
            "kind": "scatter",
            "title": f"{label_b} vs {label_a}",
            "x_label": label_a,
            "y_label": label_b,
            "x_unit": unit_a,
            "y_unit": unit_b,
            "points": pts,
            "pearson_r": round(r, 3),
            "r2": round(r * r, 3),
            "slope": round(float(slope), 4),
            "intercept": round(float(intercept), 4),
            "n_samples": int(va.size),
        }
    except Exception:
        return None


def compute_multiband_boxplot(
    raster_file: Path,
    band_labels: List[str],
    unit: str = "",
    title: str = "Multi-Band Distribution",
) -> Optional[Dict[str, Any]]:
    """
    For multi-band continuous rasters (2–12 bands, non-RGB), compute 5-number
    summaries [p05, p25, median, p75, p95] + mean per band for a BoxPlotChart.
    """
    try:
        import rasterio

        with rasterio.open(raster_file) as src:
            if src.count < 2 or src.count > 12:
                return None
            scale = max(1, int(max(src.width, src.height) / 256))
            oh = max(1, src.height // scale)
            ow = max(1, src.width // scale)
            nd = src.nodata

            categories: List[str] = []
            boxes: List[List[float]] = []
            means: List[float] = []
            for b in range(1, src.count + 1):
                arr = src.read(b, out_shape=(oh, ow)).astype("float64")
                m = np.isfinite(arr)
                if nd is not None and np.isfinite(nd):
                    m &= arr != nd
                vals = arr[m]
                if vals.size < 5:
                    continue
                q = np.percentile(vals, [5, 25, 50, 75, 95])
                lbl = band_labels[b - 1] if b - 1 < len(band_labels) else f"Band {b}"
                categories.append(str(lbl)[:24])
                boxes.append([round(float(x), 4) for x in q])
                means.append(round(float(np.mean(vals)), 4))

            if len(categories) < 2:
                return None
            return {
                "kind": "boxplot",
                "title": title,
                "unit": unit,
                "categories": categories,
                "boxes": boxes,
                "means": means,
            }
    except Exception:
        return None


def extract_matrix_2d_from_transitions(
    title: str,
    unit: str,
    raw_pairs: List[Tuple[str, str, float]],
) -> Optional[Dict[str, Any]]:
    """
    Convert a list of (from_label, to_label, value) transitions or confusion counts
    into a dense 2D matrix dataset for ECharts Heatmap (`MatrixChart`).
    """
    if len(raw_pairs) < 2:
        return None
    row_labels: List[str] = []
    col_labels: List[str] = []
    for f_lbl, t_lbl, _ in raw_pairs:
        if f_lbl not in row_labels:
            row_labels.append(f_lbl)
        if t_lbl not in col_labels:
            col_labels.append(t_lbl)

    # Cap at 10x10 for visual legibility
    row_labels = row_labels[:10]
    col_labels = col_labels[:10]
    if len(row_labels) < 2 or len(col_labels) < 2:
        return None

    r_idx = {lbl: i for i, lbl in enumerate(row_labels)}
    c_idx = {lbl: i for i, lbl in enumerate(col_labels)}

    grid: Dict[Tuple[int, int], float] = {}
    for f_lbl, t_lbl, val in raw_pairs:
        if f_lbl in r_idx and t_lbl in c_idx:
            key = (c_idx[t_lbl], r_idx[f_lbl])
            grid[key] = round(grid.get(key, 0.0) + float(val), 2)

    cells: List[List[Any]] = []
    max_val = 0.0
    diag_sum = 0.0
    total_sum = 0.0
    for ri in range(len(row_labels)):
        for ci in range(len(col_labels)):
            v = grid.get((ci, ri), 0.0)
            cells.append([ci, ri, v])
            if v > max_val:
                max_val = v
            total_sum += v
            if row_labels[ri].lower() == col_labels[ci].lower():
                diag_sum += v

    persistence_pct = round(100.0 * diag_sum / total_sum, 1) if total_sum > 0 else None
    return {
        "kind": "matrix_2d",
        "title": title,
        "unit": unit,
        "row_labels": row_labels,
        "col_labels": col_labels,
        "cells": cells,
        "min_val": 0.0,
        "max_val": round(max_val, 2),
        "diverging": False,
        "diagonal_pct": persistence_pct,
    }


def compute_cdf_curve(
    valid_vals: np.ndarray,
    unit: str = "",
    title: str = "Cumulative Distribution (CDF)",
) -> Optional[Dict[str, Any]]:
    """Compute empirical CDF percentile curve (p02..p98) for exceedance/threshold analysis."""
    arr = np.asarray(valid_vals, dtype=np.float64)
    arr = arr[np.isfinite(arr)]
    if arr.size < 10:
        return None
    qs = np.linspace(1, 99, 40)
    xs = np.percentile(arr, qs)
    markers = {
        f"p{p}": round(float(np.percentile(arr, p)), 4)
        for p in (10, 25, 50, 75, 90, 95)
    }
    return {
        "kind": "cdf",
        "title": title,
        "unit": unit,
        "x": [round(float(v), 4) for v in xs],
        "y": [round(float(q), 1) for q in qs],
        "markers": markers,
    }


def compute_raster_distribution_and_cdf(
    raster_file: Path,
    title: str,
    unit: str = "",
    band: int = 1,
) -> Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]:
    """Read a downsampled continuous raster and return `(distribution, cdf)` datasets."""
    try:
        import rasterio

        with rasterio.open(raster_file) as src:
            eff_band = min(max(1, band), src.count)
            scale = max(1, int(max(src.width, src.height) / 384))
            arr = src.read(
                eff_band,
                out_shape=(max(1, src.height // scale), max(1, src.width // scale)),
            ).astype("float64")
            nd = src.nodata
            m = np.isfinite(arr)
            if nd is not None and np.isfinite(nd):
                m &= arr != nd
            vals = arr[m]
            if vals.size < 10:
                return None, None
            dist = compute_distribution_stats(vals, unit=unit, title=f"{title} Distribution")
            cdf = compute_cdf_curve(vals, unit=unit, title=f"{title} Exceedance (CDF)")
            return dist, cdf
    except Exception:
        return None, None


def compute_correlation_matrix(
    layers: List[Tuple[Path, str]],
    title: str = "Inter-Layer Pearson Correlation Matrix",
) -> Optional[Dict[str, Any]]:
    """Compute an N×N Pearson correlation matrix across 2–8 continuous workspace rasters."""
    if len(layers) < 2:
        return None
    try:
        import rasterio
        from rasterio.warp import Resampling, reproject

        selected = layers[:8]
        ref_path, _ = selected[0]
        with rasterio.open(ref_path) as ref:
            scale = min(1.0, 128.0 / max(ref.height, ref.width, 1))
            oh = max(8, int(ref.height * scale))
            ow = max(8, int(ref.width * scale))
            dst_t = ref.transform * ref.transform.scale(ref.width / ow, ref.height / oh)
            ref_crs = ref.crs

        arrays: List[np.ndarray] = []
        labels: List[str] = []
        for p, lbl in selected:
            with rasterio.open(p) as ds:
                dst = np.full((oh, ow), np.nan, dtype=np.float32)
                reproject(
                    source=rasterio.band(ds, 1),
                    destination=dst,
                    src_transform=ds.transform,
                    src_crs=ds.crs,
                    src_nodata=ds.nodata,
                    dst_transform=dst_t,
                    dst_crs=ref_crs,
                    dst_nodata=np.nan,
                    resampling=Resampling.bilinear,
                )
                arrays.append(dst.astype(np.float64))
                labels.append(str(lbl)[:22])

        n = len(arrays)
        if n < 2:
            return None
        cells: List[List[Any]] = []
        for i in range(n):
            for j in range(n):
                if i == j:
                    r = 1.0
                else:
                    m = np.isfinite(arrays[i]) & np.isfinite(arrays[j])
                    if int(m.sum()) < 15:
                        r = 0.0
                    else:
                        a, b = arrays[i][m], arrays[j][m]
                        if float(np.std(a)) < 1e-12 or float(np.std(b)) < 1e-12:
                            r = 0.0
                        else:
                            rv = float(np.corrcoef(a, b)[0, 1])
                            r = rv if math.isfinite(rv) else 0.0
                cells.append([j, i, round(r, 2)])

        return {
            "kind": "matrix_2d",
            "title": title,
            "unit": "r",
            "row_labels": labels,
            "col_labels": labels,
            "cells": cells,
            "min_val": -1.0,
            "max_val": 1.0,
            "diverging": True,
        }
    except Exception:
        return None


def compute_multiband_correlation_matrix(
    raster_file: Path,
    band_labels: List[str],
    title: str = "Band-to-Band Correlation Matrix",
) -> Optional[Dict[str, Any]]:
    """Compute a Pearson correlation matrix across bands 1..N (2–10 bands) of a multi-band raster."""
    try:
        import rasterio

        with rasterio.open(raster_file) as src:
            if src.count < 2 or src.count > 10:
                return None
            scale = max(1, int(max(src.width, src.height) / 160))
            oh = max(8, src.height // scale)
            ow = max(8, src.width // scale)
            nd = src.nodata
            bands: List[np.ndarray] = []
            labels: List[str] = []
            for b in range(1, src.count + 1):
                arr = src.read(b, out_shape=(oh, ow)).astype("float64")
                if nd is not None and np.isfinite(nd):
                    arr[arr == nd] = np.nan
                bands.append(arr)
                lbl = band_labels[b - 1] if b - 1 < len(band_labels) else f"Band {b}"
                labels.append(str(lbl)[:20])

        n = len(bands)
        cells: List[List[Any]] = []
        for i in range(n):
            for j in range(n):
                if i == j:
                    r = 1.0
                else:
                    m = np.isfinite(bands[i]) & np.isfinite(bands[j])
                    if int(m.sum()) < 15:
                        r = 0.0
                    else:
                        a, b_arr = bands[i][m], bands[j][m]
                        if float(np.std(a)) < 1e-12 or float(np.std(b_arr)) < 1e-12:
                            r = 0.0
                        else:
                            rv = float(np.corrcoef(a, b_arr)[0, 1])
                            r = rv if math.isfinite(rv) else 0.0
                cells.append([j, i, round(r, 2)])

        return {
            "kind": "matrix_2d",
            "title": title,
            "unit": "r",
            "row_labels": labels,
            "col_labels": labels,
            "cells": cells,
            "min_val": -1.0,
            "max_val": 1.0,
            "diverging": True,
        }
    except Exception:
        return None


def compute_zonal_boxplot(
    cont_path: Path,
    cat_path: Path,
    cont_title: str,
    cat_title: str,
    cont_unit: str = "",
    class_labels: Optional[Dict[int, str]] = None,
) -> Optional[Dict[str, Any]]:
    """Cross-tabulate a continuous raster by a categorical raster into a 5-number boxplot per class."""
    try:
        import rasterio
        from rasterio.warp import Resampling, reproject

        with rasterio.open(cont_path) as sc, rasterio.open(cat_path) as sk:
            scale = min(1.0, 180.0 / max(sc.height, sc.width, 1))
            oh = max(8, int(sc.height * scale))
            ow = max(8, int(sc.width * scale))
            dst_t = sc.transform * sc.transform.scale(sc.width / ow, sc.height / oh)
            c_arr = np.full((oh, ow), np.nan, dtype=np.float32)
            k_arr = np.full((oh, ow), np.nan, dtype=np.float32)
            reproject(
                source=rasterio.band(sc, 1), destination=c_arr, src_transform=sc.transform, src_crs=sc.crs,
                src_nodata=sc.nodata, dst_transform=dst_t, dst_crs=sc.crs, dst_nodata=np.nan, resampling=Resampling.bilinear,
            )
            reproject(
                source=rasterio.band(sk, 1), destination=k_arr, src_transform=sk.transform, src_crs=sk.crs,
                src_nodata=sk.nodata, dst_transform=dst_t, dst_crs=sc.crs, dst_nodata=np.nan, resampling=Resampling.nearest,
            )

        valid = np.isfinite(c_arr) & np.isfinite(k_arr)
        if int(valid.sum()) < 20:
            return None
        cv = c_arr[valid].astype(np.float64)
        kv = np.rint(k_arr[valid]).astype(int)
        uniq, counts = np.unique(kv, return_counts=True)
        order = np.argsort(-counts)
        lbl_map = class_labels or {}

        categories: List[str] = []
        boxes: List[List[float]] = []
        means: List[float] = []
        for idx in order[:8]:
            cid = int(uniq[idx])
            sub = cv[kv == cid]
            if sub.size < 5:
                continue
            q = np.percentile(sub, [5, 25, 50, 75, 95])
            categories.append(str(lbl_map.get(cid, f"Class {cid}"))[:22])
            boxes.append([round(float(x), 4) for x in q])
            means.append(round(float(np.mean(sub)), 4))

        if len(categories) < 2:
            return None
        return {
            "kind": "boxplot",
            "title": f"{cont_title} by {cat_title}",
            "unit": cont_unit,
            "categories": categories,
            "boxes": boxes,
            "means": means,
        }
    except Exception:
        return None


def extract_sankey_from_transitions(
    title: str,
    unit: str,
    raw_pairs: List[Tuple[str, str, float]],
    source_prefix: str = "Start",
    target_prefix: str = "End",
) -> Optional[Dict[str, Any]]:
    """
    Convert (from_label, to_label, value) transition pairs into an ECharts Sankey
    dataset with distinct source/target nodes (`{nodes, links}`).
    """
    valid_pairs = [(str(f).strip(), str(t).strip(), float(v)) for f, t, v in raw_pairs if float(v) > 0 and str(f).strip() and str(t).strip()]
    if len(valid_pairs) < 2:
        return None

    # Sort by magnitude and cap at top 14 links so Sankey ribbons stay legible
    valid_pairs.sort(key=lambda x: -x[2])
    top_pairs = valid_pairs[:14]

    nodes_seen: List[str] = []
    links: List[Dict[str, Any]] = []
    total_val = 0.0
    diag_val = 0.0

    if source_prefix.strip().lower() == target_prefix.strip().lower():
        source_prefix = f"{source_prefix} Start".strip()
        target_prefix = f"{target_prefix} End".strip()

    for f_lbl, t_lbl, val in top_pairs:
        src_name = f"{f_lbl} ({source_prefix})"
        dst_name = f"{t_lbl} ({target_prefix})"
        if src_name == dst_name:
            dst_name = f"{dst_name} "
        if src_name not in nodes_seen:
            nodes_seen.append(src_name)
        if dst_name not in nodes_seen:
            nodes_seen.append(dst_name)
        links.append({
            "source": src_name,
            "target": dst_name,
            "value": round(val, 3),
            "is_unchanged": f_lbl.lower() == t_lbl.lower(),
        })
        total_val += val
        if f_lbl.lower() == t_lbl.lower():
            diag_val += val

    if len(nodes_seen) < 2 or not links:
        return None

    return {
        "kind": "sankey",
        "title": title,
        "unit": unit,
        "nodes": [{"name": n} for n in nodes_seen],
        "links": links,
        "total_flow": round(total_val, 2),
        "persistence_pct": round(100.0 * diag_val / total_val, 1) if total_val > 0 else 0.0,
    }


def compute_categorical_sankey(
    path_a: Path,
    path_b: Path,
    title_a: str,
    title_b: str,
    class_labels: Optional[Dict[int, str]] = None,
) -> Optional[Dict[str, Any]]:
    """
    Cross-tabulate two categorical rasters (e.g. earliest vs latest year mask)
    into a Sankey transition flow dataset and a 2D transition matrix.
    """
    try:
        import rasterio
        from rasterio.warp import Resampling, reproject

        with rasterio.open(path_a) as sa, rasterio.open(path_b) as sb:
            scale = min(1.0, 180.0 / max(sa.height, sa.width, 1))
            oh = max(8, int(sa.height * scale))
            ow = max(8, int(sa.width * scale))
            dst_t = sa.transform * sa.transform.scale(sa.width / ow, sa.height / oh)
            arr_a = np.full((oh, ow), np.nan, dtype=np.float32)
            arr_b = np.full((oh, ow), np.nan, dtype=np.float32)
            reproject(
                source=rasterio.band(sa, 1), destination=arr_a, src_transform=sa.transform, src_crs=sa.crs,
                src_nodata=sa.nodata, dst_transform=dst_t, dst_crs=sa.crs, dst_nodata=np.nan, resampling=Resampling.nearest,
            )
            reproject(
                source=rasterio.band(sb, 1), destination=arr_b, src_transform=sb.transform, src_crs=sb.crs,
                src_nodata=sb.nodata, dst_transform=dst_t, dst_crs=sa.crs, dst_nodata=np.nan, resampling=Resampling.nearest,
            )

        valid = np.isfinite(arr_a) & np.isfinite(arr_b)
        n_valid = int(valid.sum())
        if n_valid < 20:
            return None

        ka = np.rint(arr_a[valid]).astype(int)
        kb = np.rint(arr_b[valid]).astype(int)
        lbls = class_labels or {}

        pairs_map: Dict[Tuple[int, int], int] = {}
        for va, vb in zip(ka, kb):
            key = (int(va), int(vb))
            pairs_map[key] = pairs_map.get(key, 0) + 1

        raw_pairs: List[Tuple[str, str, float]] = []
        for (ca, cb), cnt in pairs_map.items():
            pct = round(100.0 * cnt / n_valid, 2)
            if pct < 0.2:
                continue
            la = str(lbls.get(ca, f"Class {ca}"))[:22]
            lb = str(lbls.get(cb, f"Class {cb}"))[:22]
            raw_pairs.append((la, lb, pct))

        m_year_a = re.search(r"((?:19|20)\d{2})", title_a)
        m_year_b = re.search(r"((?:19|20)\d{2})", title_b)
        prefix_a = m_year_a.group(1) if m_year_a else "Start"
        prefix_b = m_year_b.group(1) if m_year_b else "End"
        if prefix_a == prefix_b:
            prefix_a, prefix_b = "Start", "End"

        return extract_sankey_from_transitions(
            title=f"{title_a} → {title_b} Transition Flow",
            unit="%",
            raw_pairs=raw_pairs,
            source_prefix=prefix_a,
            target_prefix=prefix_b,
        )
    except Exception:
        return None


def compute_polar_rose_stats(
    raster_file: Path,
    title: str = "Spatial Gradient & Directional Rose",
    unit: str = "",
    band: int = 1,
) -> Optional[Dict[str, Any]]:
    """
    Compute an 8-sector compass rose (N, NE, E, SE, S, SW, W, NW) from the 2D
    spatial gradient (aspect & magnitude) of any continuous GeoTIFF raster.
    """
    try:
        import rasterio

        with rasterio.open(raster_file) as src:
            eff_band = min(max(1, band), src.count)
            scale = max(1, int(max(src.width, src.height) / 256))
            oh = max(8, src.height // scale)
            ow = max(8, src.width // scale)
            arr = src.read(eff_band, out_shape=(oh, ow)).astype("float64")
            nd = src.nodata
            if nd is not None and np.isfinite(nd):
                arr[arr == nd] = np.nan

        if np.isfinite(arr).sum() < 30:
            return None

        # Compute 2D spatial gradient (dy = north-south, dx = east-west)
        gy, gx = np.gradient(arr)
        mag = np.hypot(gx, gy)
        valid = np.isfinite(mag) & (mag > 1e-9)
        if int(valid.sum()) < 20:
            return None

        # Compass azimuth in degrees [0, 360): 0=N (up = -gy), 90=E (+gx), 180=S (+gy), 270=W (-gx)
        az = (np.degrees(np.arctan2(gx[valid], -gy[valid])) + 360.0) % 360.0
        m_valid = mag[valid]

        compass = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
        centers = [0, 45, 90, 135, 180, 225, 270, 315]
        # Shift by 22.5 deg so N is [-22.5, 22.5)
        sector_idx = np.floor(((az + 22.5) % 360.0) / 45.0).astype(int)
        total_n = max(1, az.size)

        sectors: List[Dict[str, Any]] = []
        dominant_dir = "N"
        dominant_pct = -1.0
        for idx, (lbl, ang) in enumerate(zip(compass, centers)):
            mask = sector_idx == idx
            cnt = int(mask.sum())
            pct = round(100.0 * cnt / total_n, 1)
            mean_mag = round(float(np.mean(m_valid[mask])), 4) if cnt > 0 else 0.0
            if pct > dominant_pct:
                dominant_pct = pct
                dominant_dir = lbl
            sectors.append({
                "label": lbl,
                "angle": ang,
                "pct": pct,
                "count": cnt,
                "mean_magnitude": mean_mag,
            })

        return {
            "kind": "polar_rose",
            "title": title,
            "unit": "%",
            "value_unit": unit,
            "dominant_direction": dominant_dir,
            "dominant_pct": dominant_pct,
            "sectors": sectors,
        }
    except Exception:
        return None


def compute_combo_bar_line_from_series(
    series_obj: Dict[str, Any],
) -> Optional[Dict[str, Any]]:
    """
    Build a ComboBarLine dataset from a time series:
    - Line series: absolute trajectory values
    - Bar series: Z-score anomaly (or period-over-period delta)
    """
    labels = series_obj.get("labels") or []
    values = series_obj.get("values") or []
    if len(labels) < 2 or len(values) != len(labels):
        return None
    arr = np.asarray(values, dtype=np.float64)
    mean_v = float(np.mean(arr))
    std_v = float(np.std(arr))
    if std_v > 1e-9:
        anomalies = [round(float((v - mean_v) / std_v), 2) for v in arr]
        bar_lbl = "Z-Score Anomaly (σ)"
        bar_unit = "σ"
    else:
        anomalies = [0.0] + [round(float(arr[i] - arr[i - 1]), 3) for i in range(1, len(arr))]
        bar_lbl = "Step Delta"
        bar_unit = str(series_obj.get("unit") or "")

    return {
        "kind": "combo_bar_line",
        "title": f"{series_obj.get('title', 'Time Series')} & Anomaly",
        "labels": [str(x) for x in labels],
        "line_values": [round(float(v), 3) for v in values],
        "line_label": str(series_obj.get("metric") or series_obj.get("title") or "Value"),
        "line_unit": str(series_obj.get("unit") or ""),
        "bar_values": anomalies,
        "bar_label": bar_lbl,
        "bar_unit": bar_unit,
        "mean": round(mean_v, 3),
    }


def compute_combo_bar_line_from_distribution(
    dist_obj: Optional[Dict[str, Any]],
) -> Optional[Dict[str, Any]]:
    """
    Build a Pareto/Cumulative ComboBarLine dataset from a continuous distribution:
    - Bar series: histogram bin frequency (%)
    - Line series: cumulative percentage (0..100%)
    """
    if not dist_obj or not dist_obj.get("bins"):
        return None
    bins = dist_obj["bins"]
    if len(bins) < 3:
        return None
    labels = [str(b.get("label", "")) for b in bins]
    bar_vals = [round(float(b.get("pct", 0.0)), 2) for b in bins]
    cum_vals: List[float] = []
    running = 0.0
    for v in bar_vals:
        running = min(100.0, round(running + v, 1))
        cum_vals.append(running)

    return {
        "kind": "combo_bar_line",
        "title": f"{dist_obj.get('title', 'Distribution')} & Cumulative %",
        "labels": labels,
        "bar_values": bar_vals,
        "bar_label": "Bin Share (%)",
        "bar_unit": "%",
        "line_values": cum_vals,
        "line_label": "Cumulative (%)",
        "line_unit": "%",
    }
