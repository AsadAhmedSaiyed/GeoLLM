"""
Convenience helpers injected into every dashboard scientific tool at run time.

IMPORTANT: this file is NOT imported by the host application. Its source text is shipped
into the isolated, read-only, network-less `geollm-tool-runner` Docker container and
`exec`-ed in the same namespace as the LLM-authored `run_analysis(...)` function, so every
name defined here is available to tool code as a plain global.

The helpers only wrap boilerplate (raster loading/alignment, georeferenced PNG overlay
encoding, unit formatting). They never restrict which libraries a tool may import.
"""

import base64
import io
import math

import numpy as np


def load_layer(path, ref_path=None, max_dim=360, band=1):
    """Load a GeoTIFF as a downsampled analysis layer.

    If `ref_path` is given (and differs from `path`), the raster is reprojected/resampled onto
    the exact downsampled grid of `ref_path`, so arrays from several files are pixel-aligned.

    Returns dict:
      arr          float64 2D array, NaN where nodata/invalid
      valid        bool 2D array
      px_area_m2   physical area of one (downsampled) pixel in m^2
      bbox         [west, south, east, north] in WGS84
      coordinates  [[w,n],[e,n],[e,s],[w,s]] corners in WGS84 (used for globe overlays)
      shape        (rows, cols)
      crs, name, nodata_value
    """
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.warp import reproject, transform_bounds

    path = str(path)
    grid_path = str(ref_path) if ref_path else path

    with rasterio.open(grid_path) as ref:
        scale = max(ref.width / max_dim, ref.height / max_dim, 1.0)
        out_w = max(16, int(round(ref.width / scale)))
        out_h = max(16, int(round(ref.height / scale)))
        res_x, res_y = abs(float(ref.res[0])), abs(float(ref.res[1]))
        if ref.crs and ref.crs.is_geographic:
            lat_mid = (ref.bounds.bottom + ref.bounds.top) / 2.0
            m_lat = 111_320.0
            m_lon = 111_320.0 * max(0.1, math.cos(math.radians(lat_mid)))
            native_px_area = (res_x * m_lon) * (res_y * m_lat)
        else:
            native_px_area = res_x * res_y
        px_area = native_px_area * (ref.width / out_w) * (ref.height / out_h)
        if ref.crs:
            w, s, e, n = transform_bounds(ref.crs, "EPSG:4326", *ref.bounds, densify_pts=12)
        else:
            w, s, e, n = ref.bounds.left, ref.bounds.bottom, ref.bounds.right, ref.bounds.top
        bbox = [round(float(w), 6), round(float(s), 6), round(float(e), 6), round(float(n), 6)]
        coords = [[bbox[0], bbox[3]], [bbox[2], bbox[3]], [bbox[2], bbox[1]], [bbox[0], bbox[1]]]
        crs_str = str(ref.crs) if ref.crs else "EPSG:4326"

        if grid_path == path:
            with rasterio.open(path) as src:
                b = min(max(1, int(band)), src.count)
                arr = src.read(b, out_shape=(out_h, out_w), resampling=Resampling.nearest).astype(np.float64)
                nd = src.nodata
        else:
            dst_transform = ref.transform * ref.transform.scale(ref.width / out_w, ref.height / out_h)
            arr = np.full((out_h, out_w), np.nan, dtype=np.float64)
            with rasterio.open(path) as sec:
                b = min(max(1, int(band)), sec.count)
                nd = sec.nodata
                reproject(
                    source=rasterio.band(sec, b),
                    destination=arr,
                    src_transform=sec.transform,
                    src_crs=sec.crs,
                    dst_transform=dst_transform,
                    dst_crs=ref.crs,
                    resampling=Resampling.nearest,
                    src_nodata=sec.nodata,
                    dst_nodata=np.nan,
                )

    valid = np.isfinite(arr)
    if nd is not None and not (isinstance(nd, float) and math.isnan(nd)):
        valid &= ~np.isclose(arr, float(nd))
    arr = np.where(valid, arr, np.nan)
    return {
        "arr": arr,
        "valid": valid,
        "px_area_m2": float(px_area),
        "bbox": bbox,
        "coordinates": coords,
        "shape": (out_h, out_w),
        "crs": crs_str,
        "name": path.replace("\\", "/").rsplit("/", 1)[-1],
        "nodata_value": nd,
    }


def format_area(area_m2):
    """Human readable area: '12.34 km²' or '45.60 ha'."""
    km2 = float(area_m2) / 1e6
    if km2 >= 1.0:
        return f"{km2:,.2f} km²"
    return f"{float(area_m2) / 1e4:,.2f} ha"


def rc_to_lonlat(layer, row, col):
    """Convert a (row, col) of a layer array to approximate [lon, lat] (linear inside the WGS84 bbox)."""
    h, w = layer["shape"]
    west, south, east, north = layer["bbox"]
    lon = west + (float(col) + 0.5) / w * (east - west)
    lat = north - (float(row) + 0.5) / h * (north - south)
    return [round(lon, 6), round(lat, 6)]


def _png_data_url(rgba):
    from PIL import Image

    buf = io.BytesIO()
    Image.fromarray(np.ascontiguousarray(rgba.astype(np.uint8)), mode="RGBA").save(buf, format="PNG", optimize=True)
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def encode_overlay_rgba(layer, rgba, low_label="", high_label="", meaning="",
                        low_color="#0ea5e9", high_color="#f43f5e", **extra):
    """Georeferenced overlay from a ready (rows, cols, 4) uint8 RGBA array.

    Use for categorical / multi-colour maps. Extra keyword args (e.g. `hotspots=[...]`,
    `transect_line=[[lon,lat],[lon,lat]]`) are merged into the returned overlay dict.
    """
    overlay = {
        "png_url": _png_data_url(rgba),
        "bounds": layer["bbox"],
        "coordinates": layer["coordinates"],
        "legend": {
            "low_color": low_color,
            "high_color": high_color,
            "low_label": str(low_label),
            "high_label": str(high_label),
            "meaning": str(meaning),
        },
    }
    overlay.update(extra)
    return overlay


def encode_overlay(layer, mask, intensity=None, low_rgb=(20, 184, 166), high_rgb=(245, 158, 11),
                   low_label="Low", high_label="High", meaning="", **extra):
    """Georeferenced overlay highlighting `mask` (bool 2D). Colour ramps low_rgb -> high_rgb by `intensity`
    (float 2D, optional; percentile-stretched over the masked pixels)."""
    mask = np.asarray(mask, dtype=bool)
    h, w = mask.shape
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    if mask.any():
        if intensity is None:
            norm = np.ones((h, w), dtype=np.float64)
        else:
            inten = np.asarray(intensity, dtype=np.float64)
            vals = inten[mask & np.isfinite(inten)]
            if vals.size > 10:
                vmin, vmax = float(np.nanpercentile(vals, 2)), float(np.nanpercentile(vals, 98))
            elif vals.size:
                vmin, vmax = float(np.nanmin(vals)), float(np.nanmax(vals))
            else:
                vmin, vmax = 0.0, 1.0
            norm = np.clip((np.nan_to_num(inten, nan=vmin) - vmin) / max(1e-9, vmax - vmin), 0.0, 1.0)
        for ch in range(3):
            rgba[:, :, ch] = np.where(mask, np.round(low_rgb[ch] + norm * (high_rgb[ch] - low_rgb[ch])), 0).astype(np.uint8)
        rgba[:, :, 3] = np.where(mask, 225, 0)
    lc = "#%02x%02x%02x" % tuple(int(v) for v in low_rgb)
    hc = "#%02x%02x%02x" % tuple(int(v) for v in high_rgb)
    return encode_overlay_rgba(layer, rgba, low_label, high_label, meaning, low_color=lc, high_color=hc, **extra)
