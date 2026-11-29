"""
Domain-agnostic raster analysis engine for LLM-authored "analysis recipes".

The A2UI generator (LLM) looks at the real layers in a workspace (names, value ranges,
class labels) and authors recipes such as

    title   : "Where do clay AND iron features co-occur?"
    layers  : "clay=clay_depth.tif;iron=iron_feature.tif"
    expr    : "clay > -0.02 and iron > 0.01"
    group_by: "zones.tif"          (optional categorical raster)

This module evaluates the expression safely (AST whitelist, no eval/exec) on layers aligned
to a common grid, and returns real numbers: selected area, per-layer signature inside vs
outside the selection, per-class statistics, and a georeferenced PNG overlay for the globe.
Nothing here knows about any specific scientific domain.
"""

from __future__ import annotations

import ast
import base64
import io
import math
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

MAX_GRID_DIM = 640
MAX_EXPR_LEN = 400
MAX_AST_NODES = 160

_FUNCS = {
    "abs": np.abs,
    "sqrt": lambda x: np.sqrt(np.where(np.asarray(x) < 0, np.nan, x)),
    "log": lambda x: np.log(np.where(np.asarray(x) <= 0, np.nan, x)),
    "log10": lambda x: np.log10(np.where(np.asarray(x) <= 0, np.nan, x)),
    "exp": np.exp,
    "square": np.square,
    "minimum": np.minimum,
    "maximum": np.maximum,
    "clip": np.clip,
    "where": np.where,
}

_VIRIDIS = [
    (0.00, (68, 1, 84)),
    (0.25, (59, 82, 139)),
    (0.50, (33, 145, 140)),
    (0.75, (94, 201, 98)),
    (1.00, (253, 231, 37)),
]


class AnalysisError(ValueError):
    pass


def parse_layers(spec: Any) -> Dict[str, str]:
    """
    Parse 'alias=file.tif;alias2=file2.tif', bare 'file.tif;file2.tif', JSON string,
    or dict into {alias: basename}. Automatically assigns clean stem aliases when
    the LLM omits 'alias='.
    """
    def _clean_alias(raw_name: str) -> str:
        stem = re.sub(r"[^A-Za-z0-9_]", "_", Path(str(raw_name)).stem)
        if not stem:
            stem = "layer"
        if stem[0].isdigit():
            stem = f"f_{stem}"
        return stem

    if isinstance(spec, dict):
        return {
            str(k).strip(): Path(str(v)).name
            for k, v in spec.items()
            if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", str(k).strip()) and v
        }
    if not spec:
        return {}
    s = str(spec).strip()
    if s.startswith("{") and s.endswith("}"):
        try:
            import json as _json
            parsed = _json.loads(s)
            if isinstance(parsed, dict):
                return {
                    str(k).strip(): Path(str(v)).name
                    for k, v in parsed.items()
                    if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", str(k).strip()) and v
                }
        except Exception:
            pass
    out: Dict[str, str] = {}
    for part in re.split(r"[;\n&,]", s):
        part = part.strip()
        if not part:
            continue
        if "=" in part:
            alias, fname = part.split("=", 1)
            alias, fname = alias.strip(), fname.strip()
            if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", alias) and fname:
                out[alias] = Path(fname).name
        elif re.search(r"\.tiff?$", part, re.I):
            fname = Path(part).name
            alias = _clean_alias(fname)
            out[alias] = fname
    return out


def normalize_expression(expr: str) -> str:
    """
    Auto-normalize common LLM expression quirks into valid Python AST:
    - Strip `.tif` / `.tiff` extensions on identifiers (e.g. `spectral_features.tif[0]` -> `spectral_features[1]`)
    - Convert JS `&&` / `||` -> `and` / `or`
    - Convert 0-based `[0]` subscript on band indexing to 1-based `[1]`
    """
    s = (expr or "").strip()
    if not s:
        return ""
    s = re.sub(r"\b([A-Za-z_][A-Za-z0-9_]*)\.tiff?\b", r"\1", s, flags=re.I)
    s = s.replace("&&", " and ").replace("||", " or ")
    s = re.sub(r"\[0\]", "[1]", s)
    return s.strip()


def validate_recipe(
    outputs_dir: Path,
    layers_spec: Any,
    expr: str = "",
    group_by: str = "",
) -> Tuple[bool, str, Dict[str, str], str]:
    """
    Validate an LLM-authored analysis recipe BEFORE sending it to the frontend.
    Returns `(ok, error_msg, parsed_layers, normalized_expr)`.
    """
    parsed = parse_layers(layers_spec)
    norm_expr = normalize_expression(expr)
    if len(norm_expr) > MAX_EXPR_LEN:
        return False, "Expression exceeds max length.", parsed, norm_expr

    group_file = (group_by or "").strip()
    if "=" in group_file:
        group_file = group_file.split("=", 1)[1].strip()
    if group_file in parsed:
        group_file = parsed[group_file]
    group_file = Path(group_file).name if group_file else ""

    if not parsed and not group_file:
        return False, "No valid raster layers provided.", parsed, norm_expr

    for alias, fname in parsed.items():
        if not (outputs_dir / fname).is_file():
            return False, f"Layer file '{fname}' not found in outputs.", parsed, norm_expr
    if group_file and not (outputs_dir / group_file).is_file():
        return False, f"group_by file '{group_file}' not found in outputs.", parsed, norm_expr

    if norm_expr:
        try:
            tree = ast.parse(norm_expr, mode="eval")
        except SyntaxError as e:
            return False, f"Expression syntax error: {e.msg}", parsed, norm_expr

        # Check AST nodes against allowed constructs
        for node in ast.walk(tree):
            if isinstance(node, ast.Call):
                if not isinstance(node.func, ast.Name) or node.func.id not in _FUNCS or node.keywords:
                    fn = getattr(node.func, "id", "unknown")
                    return False, f"Function '{fn}' is not allowed.", parsed, norm_expr
            elif isinstance(node, ast.IfExp):
                return False, "Ternary if/else is not allowed; use where(cond, a, b).", parsed, norm_expr

        stem_aliases = set(parsed.keys())
        for fname in parsed.values():
            st = re.sub(r"[^A-Za-z0-9_]", "_", Path(fname).stem)
            if st and st[0].isdigit():
                st = f"f_{st}"
            if st:
                stem_aliases.add(st)

        used = _collect_names(tree)
        for name in used:
            if name not in stem_aliases:
                return False, f"Unknown field '{name}'. Available: {', '.join(sorted(stem_aliases))}", parsed, norm_expr

    return True, "", parsed, norm_expr


def _collect_names(tree: ast.AST) -> List[str]:
    return sorted({n.id for n in ast.walk(tree) if isinstance(n, ast.Name) and n.id not in _FUNCS})


def _parse_band_attr(attr: str) -> Optional[int]:
    m = re.fullmatch(r"(?:band_?|b)(\d+)", attr.strip().lower())
    return int(m.group(1)) if m else None


def _collect_band_refs(tree: ast.AST) -> Dict[str, List[int]]:
    """Collect 1-indexed band numbers referenced via `layer.band_N`, `layer.bN`, or `layer[N]`."""
    refs: Dict[str, set] = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name):
            bidx = _parse_band_attr(node.attr)
            if bidx is not None:
                refs.setdefault(node.value.id, set()).add(bidx)
        elif isinstance(node, ast.Subscript) and isinstance(node.value, ast.Name):
            sl = node.slice
            if isinstance(sl, ast.Constant) and isinstance(sl.value, int) and not isinstance(sl.value, bool):
                refs.setdefault(node.value.id, set()).add(int(sl.value))
    return {k: sorted(v) for k, v in refs.items()}


def _as_bool(v: Any) -> np.ndarray:
    a = np.asarray(v)
    if a.dtype == bool:
        return a
    return np.nan_to_num(a.astype(np.float64), nan=0.0) != 0


def _eval(node: ast.AST, env: Dict[str, np.ndarray], budget: List[int]) -> Any:
    budget[0] += 1
    if budget[0] > MAX_AST_NODES:
        raise AnalysisError("Expression is too complex.")
    if isinstance(node, ast.Expression):
        return _eval(node.body, env, budget)
    if isinstance(node, ast.Constant):
        if isinstance(node.value, (int, float, bool)):
            return node.value
        raise AnalysisError("Only numeric constants are allowed.")
    if isinstance(node, ast.Name):
        if node.id in env:
            return env[node.id]
        raise AnalysisError(f"Unknown layer '{node.id}'. Available layers: {', '.join(env.keys())}")
    if isinstance(node, ast.UnaryOp):
        v = _eval(node.operand, env, budget)
        if isinstance(node.op, ast.USub):
            return -np.asarray(v, dtype=np.float64) if not isinstance(v, (int, float)) else -v
        if isinstance(node.op, ast.UAdd):
            return v
        if isinstance(node.op, (ast.Not, ast.Invert)):
            return np.logical_not(_as_bool(v))
        raise AnalysisError("Unsupported unary operator.")
    if isinstance(node, ast.BinOp):
        a = _eval(node.left, env, budget)
        b = _eval(node.right, env, budget)
        op = node.op
        if isinstance(op, (ast.Add, ast.Sub, ast.Mult, ast.Mod)):
            if isinstance(a, np.ndarray) and a.dtype == bool:
                a = a.astype(np.float64)
            elif isinstance(a, bool):
                a = float(a)
            if isinstance(b, np.ndarray) and b.dtype == bool:
                b = b.astype(np.float64)
            elif isinstance(b, bool):
                b = float(b)
        if isinstance(op, ast.Add):
            return a + b
        if isinstance(op, ast.Sub):
            return a - b
        if isinstance(op, ast.Mult):
            return a * b
        if isinstance(op, ast.Div):
            with np.errstate(divide="ignore", invalid="ignore"):
                bb = np.asarray(b, dtype=np.float64)
                return np.asarray(a, dtype=np.float64) / np.where(bb == 0, np.nan, bb)
        if isinstance(op, ast.Pow):
            with np.errstate(all="ignore"):
                return np.power(np.asarray(a, dtype=np.float64), b)
        if isinstance(op, ast.Mod):
            return np.mod(a, b)
        if isinstance(op, ast.BitAnd):
            return np.logical_and(_as_bool(a), _as_bool(b))
        if isinstance(op, ast.BitOr):
            return np.logical_or(_as_bool(a), _as_bool(b))
        raise AnalysisError("Unsupported arithmetic operator.")
    if isinstance(node, ast.BoolOp):
        vals = [_as_bool(_eval(v, env, budget)) for v in node.values]
        out = vals[0]
        for v in vals[1:]:
            out = np.logical_and(out, v) if isinstance(node.op, ast.And) else np.logical_or(out, v)
        return out
    if isinstance(node, ast.Compare):
        left = _eval(node.left, env, budget)
        result: Optional[np.ndarray] = None
        for op, comp in zip(node.ops, node.comparators):
            right = _eval(comp, env, budget)
            with np.errstate(invalid="ignore"):
                if isinstance(op, ast.Gt):
                    r = np.greater(left, right)
                elif isinstance(op, ast.GtE):
                    r = np.greater_equal(left, right)
                elif isinstance(op, ast.Lt):
                    r = np.less(left, right)
                elif isinstance(op, ast.LtE):
                    r = np.less_equal(left, right)
                elif isinstance(op, ast.Eq):
                    r = np.equal(left, right)
                elif isinstance(op, ast.NotEq):
                    r = np.not_equal(left, right)
                else:
                    raise AnalysisError("Unsupported comparison.")
            result = r if result is None else np.logical_and(result, r)
            left = right
        return result
    if isinstance(node, ast.Attribute):
        if isinstance(node.value, ast.Name):
            bidx = _parse_band_attr(node.attr)
            key = f"{node.value.id}__band_{bidx}" if bidx is not None else ""
            if key and key in env:
                return env[key]
            raise AnalysisError(f"Unsupported band attribute '{node.value.id}.{node.attr}'.")
        raise AnalysisError("Unsupported attribute syntax.")
    if isinstance(node, ast.Subscript):
        if isinstance(node.value, ast.Name) and isinstance(node.slice, ast.Constant) and isinstance(node.slice.value, int):
            key = f"{node.value.id}__band_{int(node.slice.value)}"
            if key in env:
                return env[key]
            raise AnalysisError(f"Band {node.slice.value} is not available for '{node.value.id}'.")
        raise AnalysisError("Unsupported subscript syntax.")
    if isinstance(node, ast.Call):
        if not isinstance(node.func, ast.Name) or node.func.id not in _FUNCS or node.keywords:
            raise AnalysisError("Only abs, sqrt, log, log10, exp, square, minimum, maximum, clip, where are allowed.")
        args = [_eval(a, env, budget) for a in node.args]
        with np.errstate(all="ignore"):
            return _FUNCS[node.func.id](*args)
    raise AnalysisError("Unsupported expression syntax.")


def _pixel_area_m2(src: Any) -> float:
    rx, ry = abs(src.res[0]), abs(src.res[1])
    if src.crs and src.crs.is_geographic:
        lat_mid = (src.bounds.bottom + src.bounds.top) / 2.0
        return (rx * 111412.84 * max(0.1, math.cos(math.radians(lat_mid)))) * (ry * 111132.92)
    return rx * ry


def _colorize(v01: np.ndarray, boolean: bool) -> np.ndarray:
    h, w = v01.shape
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    ok = np.isfinite(v01)
    if boolean:
        rgba[ok & (v01 > 0.5)] = (245, 158, 11, 185)
        return rgba
    xs = np.array([s[0] for s in _VIRIDIS])
    for ch in range(3):
        ys = np.array([s[1][ch] for s in _VIRIDIS], dtype=np.float64)
        rgba[..., ch] = np.where(ok, np.interp(np.nan_to_num(v01, nan=0.0), xs, ys), 0).astype(np.uint8)
    rgba[..., 3] = np.where(ok, 200, 0).astype(np.uint8)
    return rgba


def _overlay(ref: Any, transform: Any, grid: np.ndarray, boolean: bool) -> Optional[Dict[str, Any]]:
    """Warp a [0..1]/NaN grid to EPSG:4326 and encode as a PNG data URL with WGS84 bbox."""
    from PIL import Image
    from rasterio.transform import array_bounds
    from rasterio.warp import Resampling, calculate_default_transform, reproject

    h, w = grid.shape
    data = grid.astype(np.float32)
    if ref.crs and str(ref.crs).upper() not in ("EPSG:4326", "OGC:CRS84"):
        left, bottom, right, top = array_bounds(h, w, transform)
        dst_t, dw, dh = calculate_default_transform(ref.crs, "EPSG:4326", w, h, left, bottom, right, top)
        dst = np.full((dh, dw), np.nan, dtype=np.float32)
        reproject(
            source=data, destination=dst, src_transform=transform, src_crs=ref.crs,
            dst_transform=dst_t, dst_crs="EPSG:4326", src_nodata=np.nan, dst_nodata=np.nan,
            resampling=Resampling.nearest,
        )
        data, out_t, oh, ow = dst, dst_t, dh, dw
    else:
        out_t, oh, ow = transform, h, w
    west, north = out_t.c, out_t.f
    east, south = west + out_t.a * ow, north + out_t.e * oh
    rgba = _colorize(data, boolean)
    buf = io.BytesIO()
    Image.fromarray(rgba, "RGBA").save(buf, format="PNG", optimize=True)
    return {
        "png": "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii"),
        "bbox": [round(min(west, east), 6), round(min(south, north), 6), round(max(west, east), 6), round(max(south, north), 6)],
    }


def _class_labels(path: Path) -> Dict[int, str]:
    import rasterio

    labels: Dict[int, str] = {}
    try:
        with rasterio.open(path) as src:
            for tags in (src.tags() or {}, src.tags(1) or {}):
                for k, v in tags.items():
                    m = re.match(r"^(?:class|label|category|cat|val|value|code)[_-]?(-?\d+)$", str(k).strip(), re.I)
                    if m and str(v).strip():
                        labels[int(m.group(1))] = str(v).strip()[:48]
    except Exception:
        pass
    return labels


def run_analysis(
    outputs_dir: Path,
    layers: Dict[str, str],
    expr: str = "",
    group_by: str = "",
    title: str = "",
    unit: str = "",
) -> Dict[str, Any]:
    import rasterio
    from rasterio.warp import Resampling, reproject

    expr = normalize_expression(expr or "")
    if len(expr) > MAX_EXPR_LEN:
        raise AnalysisError("Expression is too long.")
    group_file = (group_by or "").strip()
    if "=" in group_file:  # tolerate "alias=file.tif"
        group_file = group_file.split("=", 1)[1].strip()
    if group_file in layers:  # tolerate an alias name
        group_file = layers[group_file]
    group_file = Path(group_file).name if group_file else ""
    if not layers and not group_file:
        raise AnalysisError("No input layers were provided for this analysis.")

    tree: Optional[ast.AST] = None
    if expr:
        try:
            tree = ast.parse(expr, mode="eval")
        except SyntaxError as e:
            raise AnalysisError(f"Expression syntax error: {e.msg}")

    paths: Dict[str, Path] = {}
    for alias, fname in layers.items():
        p = outputs_dir / fname
        if not p.is_file():
            raise AnalysisError(f"Layer file '{fname}' was not found in this workspace.")
        paths[alias] = p
    group_alias = None
    if group_file:
        gp = outputs_dir / group_file
        if not gp.is_file():
            raise AnalysisError(f"Group layer '{group_file}' was not found in this workspace.")
        group_alias = next((a for a, p in paths.items() if p == gp), "__group__")
        paths.setdefault(group_alias, gp)

    first_alias = next(iter(paths))
    arrays: Dict[str, np.ndarray] = {}
    band_arrays: Dict[Tuple[str, int], np.ndarray] = {}
    metas: Dict[str, Dict[str, Any]] = {}

    # Map clean filename stems (e.g. water_mask_2019, spectral_features) to their declared alias
    stem_to_alias: Dict[str, str] = {}
    for alias, fname in list(layers.items()):
        stem_clean = re.sub(r"[^a-zA-Z0-9_]", "_", Path(fname).stem)
        if stem_clean and stem_clean[0].isdigit():
            stem_clean = f"f_{stem_clean}"
        if stem_clean:
            stem_to_alias[stem_clean] = alias

    band_refs_raw = _collect_band_refs(tree) if tree is not None else {}
    bands_needed: Dict[str, set] = {}
    for name, bidxs in band_refs_raw.items():
        al = name if name in paths else stem_to_alias.get(name)
        if al:
            bands_needed.setdefault(al, set()).update(bidxs)

    with rasterio.open(paths[first_alias]) as ref:
        scale = min(1.0, MAX_GRID_DIM / max(ref.height, ref.width))
        out_h, out_w = max(2, int(ref.height * scale)), max(2, int(ref.width * scale))
        grid_t = ref.transform * ref.transform.scale(ref.width / out_w, ref.height / out_h)
        px_area = _pixel_area_m2(ref)
        ratio = (ref.height * ref.width) / float(out_h * out_w)
        for alias, p in paths.items():
            with rasterio.open(p) as ds:
                is_int = np.issubdtype(np.dtype(ds.dtypes[0]), np.integer)
                req_bands = sorted({1} | bands_needed.get(alias, set()))
                for bidx in req_bands:
                    if bidx < 1 or bidx > ds.count:
                        raise AnalysisError(
                            f"Band {bidx} requested for '{p.name}', but file only has {ds.count} band(s)."
                        )
                    dst = np.full((out_h, out_w), np.nan, dtype=np.float32)
                    reproject(
                        source=rasterio.band(ds, bidx), destination=dst, src_transform=ds.transform, src_crs=ds.crs,
                        src_nodata=ds.nodata, dst_transform=grid_t, dst_crs=ref.crs, dst_nodata=np.nan,
                        resampling=Resampling.nearest if (is_int or alias == group_alias) else Resampling.bilinear,
                    )
                    dst[~np.isfinite(dst)] = np.nan
                    if bidx == 1:
                        arrays[alias] = dst
                    band_arrays[(alias, bidx)] = dst
        ref_meta_overlay = None

        used = _collect_names(tree) if tree is not None else []
        resolved_used: List[str] = []
        for n in used:
            if n in arrays:
                resolved_used.append(n)
            elif n in stem_to_alias and stem_to_alias[n] in arrays:
                resolved_used.append(stem_to_alias[n])
            else:
                avail = sorted(set(stem_to_alias.keys()) | set(layers.keys()))
                raise AnalysisError(f"Unknown field '{n}'. Available fields: {', '.join(avail)}")
        valid_aliases = resolved_used or [first_alias]
        valid = np.ones((out_h, out_w), dtype=bool)
        for n in valid_aliases:
            bset = sorted(bands_needed.get(n, set()))
            if bset:
                for bidx in bset:
                    valid &= np.isfinite(band_arrays[(n, bidx)])
            else:
                valid &= np.isfinite(arrays[n])
        n_valid = int(valid.sum())
        if n_valid < 10:
            raise AnalysisError("The selected layers have no overlapping valid pixels.")

        for alias in layers:
            bset = sorted(bands_needed.get(alias, set()))
            a = band_arrays[(alias, bset[0])] if len(bset) == 1 else arrays[alias]
            v = a[np.isfinite(a)]
            if v.size:
                metas[alias] = {
                    "file": layers[alias],
                    "min": round(float(v.min()), 5), "max": round(float(v.max()), 5),
                    "p02": round(float(np.percentile(v, 2)), 5), "p98": round(float(np.percentile(v, 98)), 5),
                }

        result_arr: Optional[np.ndarray] = None
        boolean = False
        if tree is not None:
            env = {k: np.asarray(v, dtype=np.float64) for k, v in arrays.items() if k != "__group__"}
            for stem_clean, alias in stem_to_alias.items():
                if stem_clean not in env and alias in env:
                    env[stem_clean] = env[alias]
            for (alias, bidx), barr in band_arrays.items():
                if alias == "__group__":
                    continue
                arr64 = np.asarray(barr, dtype=np.float64)
                env[f"{alias}__band_{bidx}"] = arr64
                for stem_clean, al in stem_to_alias.items():
                    if al == alias:
                        env[f"{stem_clean}__band_{bidx}"] = arr64
            res = _eval(tree, env, [0])
            res = np.asarray(res)
            if res.ndim == 0:
                raise AnalysisError("Expression must produce a map (use layer names).")
            boolean = res.dtype == bool
            if not boolean:
                finite_res = res[valid & np.isfinite(res)] if res.shape == valid.shape else res[np.isfinite(res)]
                if finite_res.size > 0:
                    u_vals = np.unique(finite_res)
                    if u_vals.size <= 2 and np.all(np.isin(u_vals, [0, 1])):
                        boolean = True
                        res = (res == 1)
            result_arr = res if boolean else res.astype(np.float64)

        def _area_ha(count: int) -> float:
            return round(count * ratio * px_area / 10000.0, 2)

        def _fmt_area_str(ha_val: float) -> str:
            return f"{ha_val / 100.0:,.2f} km²" if ha_val >= 1000 else f"{ha_val:,.2f} ha"

        out: Dict[str, Any] = {
            "ok": True, "title": title or "Analysis", "expr": expr, "unit": unit,
            "layers": {a: layers[a] for a in layers}, "layers_meta": metas,
            "group_by": group_file, "valid_area_ha": _area_ha(n_valid),
        }

        sel_mask = valid.copy()
        overlay_grid: Optional[np.ndarray] = None
        if result_arr is not None and boolean:
            sel_mask = valid & result_arr
            cnt = int(sel_mask.sum())
            sel_ha = _area_ha(cnt)
            sel_pct = round(100.0 * cnt / max(1, n_valid), 2)
            out.update({
                "kind": "mask", "selected_area_ha": sel_ha,
                "selected_pct": sel_pct,
            })
            # per-layer signature inside vs outside the selection
            sig = []
            for alias in layers:
                bset = sorted(bands_needed.get(alias, set()))
                if bset:
                    for bidx in bset:
                        a = band_arrays[(alias, bidx)]
                        ins = a[sel_mask & np.isfinite(a)]
                        outs = a[valid & ~sel_mask & np.isfinite(a)]
                        if ins.size and outs.size:
                            sig.append({
                                "layer": f"{alias}.band_{bidx}",
                                "layer_name": f"{Path(layers[alias]).stem.replace('_', ' ')} (Band {bidx})",
                                "inside": round(float(ins.mean()), 5),
                                "outside": round(float(outs.mean()), 5),
                                "delta": round(float(ins.mean() - outs.mean()), 5),
                            })
                else:
                    a = arrays[alias]
                    ins = a[sel_mask & np.isfinite(a)]
                    outs = a[valid & ~sel_mask & np.isfinite(a)]
                    if ins.size and outs.size:
                        sig.append({
                            "layer": alias,
                            "layer_name": Path(layers[alias]).stem.replace("_", " "),
                            "inside": round(float(ins.mean()), 5),
                            "outside": round(float(outs.mean()), 5),
                            "delta": round(float(ins.mean() - outs.mean()), 5),
                        })
            out["signature"] = sig
            sig_parts = [
                f"{s['layer_name']}: inside={s['inside']} vs outside={s['outside']} (Δ={s['delta']:+g})"
                for s in sig[:3]
            ]
            out["summary"] = (
                f"Selected {_fmt_area_str(sel_ha)} ({sel_pct}% of {_fmt_area_str(out['valid_area_ha'])} valid workspace area)."
                + (f" Layer means — {'; '.join(sig_parts)}." if sig_parts else "")
            )
            overlay_grid = np.where(sel_mask, 1.0, np.nan)
        elif result_arr is not None:
            vals = result_arr[valid & np.isfinite(result_arr)]
            if vals.size < 5:
                raise AnalysisError("The expression produced no valid values.")
            p02, p50, p98 = [float(x) for x in np.percentile(vals, [2, 50, 98])]
            st_mean = round(float(vals.mean()), 5)
            st_med = round(p50, 5)
            st_p02 = round(p02, 5)
            st_p98 = round(p98, 5)
            out.update({
                "kind": "index",
                "stats": {
                    "min": round(float(vals.min()), 5), "max": round(float(vals.max()), 5),
                    "mean": st_mean, "median": st_med,
                    "std": round(float(vals.std()), 5), "p02": st_p02, "p98": st_p98,
                },
            })
            # Detect ternary change rasters (-1 = loss, 0 = unchanged, +1 = gain)
            uniq_vals = np.unique(vals)
            if uniq_vals.size <= 3 and np.all(np.isin(uniq_vals, [-1.0, 0.0, 1.0])) and (-1.0 in uniq_vals or 1.0 in uniq_vals):
                gain_cnt = int(np.count_nonzero(vals == 1.0))
                loss_cnt = int(np.count_nonzero(vals == -1.0))
                unch_cnt = int(np.count_nonzero(vals == 0.0))
                tot_cnt = max(1, int(vals.size))
                gain_ha = _area_ha(gain_cnt)
                loss_ha = _area_ha(loss_cnt)
                unch_ha = _area_ha(unch_cnt)
                out["change_breakdown"] = {
                    "gain_ha": gain_ha,
                    "gain_pct": round(100.0 * gain_cnt / tot_cnt, 2),
                    "loss_ha": loss_ha,
                    "loss_pct": round(100.0 * loss_cnt / tot_cnt, 2),
                    "net_ha": round(gain_ha - loss_ha, 2),
                    "unchanged_ha": unch_ha,
                    "unchanged_pct": round(100.0 * unch_cnt / tot_cnt, 2),
                }
            u_str = f" {unit}" if unit else ""
            out["summary"] = (
                f"Continuous index across {_fmt_area_str(out['valid_area_ha'])}: "
                f"mean {st_mean}{u_str}, median {st_med}{u_str} (2–98% range: {st_p02} … {st_p98}{u_str})."
            )
            span = (p98 - p02) or 1.0
            overlay_grid = np.where(valid & np.isfinite(result_arr), np.clip((result_arr - p02) / span, 0, 1), np.nan)
        else:
            out["kind"] = "groups"

        if group_alias is not None:
            garr = arrays[group_alias]
            base = sel_mask & np.isfinite(garr)
            labels = _class_labels(paths[group_alias])
            groups: List[Dict[str, Any]] = []
            uniq = np.unique(garr[base]).astype(int) if base.any() else np.array([], dtype=int)
            if uniq.size > 40:
                raise AnalysisError("group_by layer has too many distinct values to be categorical.")
            for gv in uniq.tolist():
                gm = base & (garr == gv)
                means = {}
                for alias in layers:
                    if alias == group_alias:
                        continue
                    sub = arrays[alias][gm & np.isfinite(arrays[alias])]
                    if sub.size:
                        means[alias] = round(float(sub.mean()), 5)
                groups.append({
                    "value": gv, "label": labels.get(gv, f"Class {gv}"),
                    "area_ha": _area_ha(int(gm.sum())),
                    "pct": round(100.0 * int(gm.sum()) / max(1, int(base.sum())), 2),
                    "means": means,
                })
            groups.sort(key=lambda g: -g["area_ha"])
            out["groups"] = groups[:12]

        if overlay_grid is not None:
            try:
                out["overlay"] = _overlay(ref, grid_t, overlay_grid, boolean)
            except Exception:
                out["overlay"] = None
        return out
