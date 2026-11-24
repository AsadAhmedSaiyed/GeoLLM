"""
Metadata-Driven Elevation & LiDAR Raster Discovery for GeoLLM 3D Terrain.

Resolves legitimate task-associated elevation rasters (DEM, DTM, DSM, CHM) by
inspecting task manifests (`ts.files`, `allowed_files.json`, `checkpoint.json`,
`result.json` datasets, `staged_inputs/`, `outputs/`, and STAC cache directories)
and validating candidates via `rasterio` metadata & statistical continuity.

Strictly avoids treating derived analytical rasters (flow accumulation, drainage
corridors, topographic depressions, spectral indices, classifications, masks)
as elevation surfaces, and never fabricates elevation data.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

# Derived / non-elevation raster indicators (checked against stem and GDAL metadata tags)
_DERIVED_NON_ELEV_TOKENS = (
    "class",
    "mask",
    "exposure",
    "risk",
    "label",
    "cluster",
    "rgb",
    "truecolor",
    "true_color",
    "natural_color",
    "preview",
    "direction",
    "flow_dir",
    "zone",
    "water_loss",
    "water_gain",
    "water_change",
    "suitab",
    "slope",
    "aspect",
    "hillshade",
    "accumulation",
    "flow_acc",
    "corridor",
    "depression",
    "sink",
    "pond",
    "inundat",
    "flood",
    "ndvi",
    "ndwi",
    "mndwi",
    "evi",
    "savi",
    "msavi",
    "ibi",
    "bsi",
    "nbr",
    "change",
    "transition",
    "diff",
    "anomaly",
    "scl",
    "qa_pixel",
    "tree_canopy",
    "buildings_only",
    "trees_only",
)

_CHM_TOKENS = ("chm", "ndsm", "canopy_height", "above_ground", "height_above_ground")
_DSM_TOKENS = ("dsm", "surface_model")
_DTM_TOKENS = ("dtm", "bare_ground", "terrain_model")
_DEM_TOKENS = ("dem", "cop-dem", "cop_dem", "srtm", "alos", "aster", "nasadem", "elevation", "bathymetry")


def _has_token(text: str, tokens: Tuple[str, ...]) -> bool:
    low = text.lower()
    for tok in tokens:
        if tok in low:
            # Ensure short tokens like 'dem', 'dsm', 'dtm', 'chm', 'scl', 'rgb' match on word/separator boundaries
            if len(tok) <= 4 and tok.isalpha():
                if re.search(rf"(?:^|[_\-/.\s]){re.escape(tok)}(?:$|[_\-/.\s\d])", low):
                    return True
            else:
                return True
    return False


def _resolve_candidate_path(raw: str, run_dir: Path, search_roots: List[Path]) -> Optional[Path]:
    if not raw or not isinstance(raw, str):
        return None
    p = Path(raw)
    if p.is_file() and p.suffix.lower() in (".tif", ".tiff"):
        return p.resolve()

    basename = p.name
    if not basename.lower().endswith((".tif", ".tiff")):
        return None

    for root in search_roots:
        cand = root / basename
        if cand.is_file():
            return cand.resolve()
    return None


def _collect_task_raster_candidates(
    run_dir: Path,
    ts_files: Optional[List[str]] = None,
) -> Tuple[List[Tuple[Path, str]], Set[str]]:
    """
    Collect `(path, provenance)` pairs for all `.tif` files legitimately associated
    with this task, plus dataset hints from `result.json`.
    """
    cwd = Path.cwd()
    search_roots: List[Path] = [
        run_dir,
        run_dir / "staged_inputs",
        run_dir / "outputs",
        run_dir / "scratch" / "outputs",
        cwd / "data",
        cwd / "stac_downloads",
        cwd / "runs" / "stac_cache",
    ]
    # Also include attempt_XX/outputs if present
    for ad in sorted(run_dir.glob("attempt_*"), reverse=True):
        if (ad / "outputs").is_dir():
            search_roots.insert(3, ad / "outputs")

    seen: Set[Path] = set()
    candidates: List[Tuple[Path, str]] = []
    elevation_dataset_names: Set[str] = set()

    def _add(p: Optional[Path], source_tag: str) -> None:
        if p is not None and p.is_file() and p not in seen:
            seen.add(p)
            candidates.append((p, source_tag))

    # 1. Explicit task files (`ts.files`)
    for f in ts_files or []:
        _add(_resolve_candidate_path(str(f), run_dir, search_roots), "ts_files")

    # 2. `allowed_files.json`
    af = run_dir / "allowed_files.json"
    if af.is_file():
        try:
            items = json.loads(af.read_text(encoding="utf-8", errors="ignore"))
            if isinstance(items, list):
                for item in items:
                    _add(_resolve_candidate_path(str(item), run_dir, search_roots), "allowed_files")
        except Exception:
            pass

    # 3. `checkpoint.json` (`files`, `staged_inputs`)
    cp = run_dir / "checkpoint.json"
    if cp.is_file():
        try:
            cpd = json.loads(cp.read_text(encoding="utf-8", errors="ignore"))
            if isinstance(cpd, dict):
                for key in ("files", "staged_inputs"):
                    val = cpd.get(key)
                    if isinstance(val, list):
                        for item in val:
                            if isinstance(item, str):
                                _add(_resolve_candidate_path(item, run_dir, search_roots), f"checkpoint.{key}")
                            elif isinstance(item, dict) and item.get("path"):
                                _add(_resolve_candidate_path(str(item["path"]), run_dir, search_roots), f"checkpoint.{key}")
        except Exception:
            pass

    # 4. `result.json` (`datasets`)
    res_candidates = [run_dir / "outputs" / "result.json", run_dir / "scratch" / "outputs" / "result.json"]
    for ad in sorted(run_dir.glob("attempt_*"), reverse=True):
        res_candidates.append(ad / "outputs" / "result.json")
    for rf in res_candidates:
        if rf.is_file():
            try:
                rj = json.loads(rf.read_text(encoding="utf-8", errors="ignore"))
                if isinstance(rj, dict) and isinstance(rj.get("datasets"), list):
                    for ds in rj["datasets"]:
                        if not isinstance(ds, dict):
                            continue
                        fname = ds.get("file") or ds.get("path") or ds.get("name")
                        if not fname:
                            continue
                        resolved = _resolve_candidate_path(str(fname), run_dir, search_roots)
                        ds_blob = json.dumps(ds).lower()
                        if any(k in ds_blob for k in ("elevation", "dem", "dtm", "dsm", "chm", "lidar", "cop-dem", "srtm")):
                            elevation_dataset_names.add(Path(str(fname)).name.lower())
                        _add(resolved, "result_datasets")
                break
            except Exception:
                continue

    # 5. Staged inputs & workspace outputs
    for sub, tag in (("staged_inputs", "staged_inputs"), ("outputs", "outputs"), ("scratch/outputs", "scratch_outputs")):
        d = run_dir / sub
        if d.is_dir():
            for tf in sorted(d.glob("*.tif")) + sorted(d.glob("*.tiff")):
                _add(tf.resolve(), tag)
    for ad in sorted(run_dir.glob("attempt_*"), reverse=True):
        od = ad / "outputs"
        if od.is_dir():
            for tf in sorted(od.glob("*.tif")) + sorted(od.glob("*.tiff")):
                _add(tf.resolve(), "attempt_outputs")

    return candidates, elevation_dataset_names


def _validate_and_classify_elevation_tif(
    path: Path,
    provenance: str,
    elevation_dataset_names: Set[str],
) -> Optional[Tuple[str, int]]:
    """
    Inspect `path` with `rasterio` + `numpy` to verify it is a genuine continuous
    elevation/height surface and return `(kind, priority_score)` where
    `kind` is `'chm' | 'dsm' | 'dtm' | 'dem'`, or `None` if invalid/derived.
    """
    import numpy as np
    import rasterio

    name_l = path.name.lower()
    if _has_token(name_l, _DERIVED_NON_ELEV_TOKENS):
        return None

    # Reject optical multi-band band files like B02, B03, B04, B08, B11, B12, red, nir, swir
    if re.search(r"(?:^|[_\-])(b0\d|b1\d|b8a|blue|green|red|nir\d*|swir\d*|vv|vh)(?:$|[_\-.])", name_l):
        return None

    try:
        with rasterio.open(path) as src:
            if not src.crs or src.width < 8 or src.height < 8:
                return None
            # Multi-band RGB/multispectral stacks are not single-surface DEMs
            if src.count >= 3:
                return None

            tags = src.tags() or {}
            btags = src.tags(1) or {}
            desc = " ".join(
                str(x)
                for x in [
                    src.descriptions[0] if src.descriptions else "",
                    tags.get("DESCRIPTION", ""),
                    tags.get("units", ""),
                    tags.get("UNITS", ""),
                    btags.get("DESCRIPTION", ""),
                    btags.get("units", ""),
                ]
                if x
            ).lower()

            if _has_token(desc, _DERIVED_NON_ELEV_TOKENS):
                return None

            # Determine surface kind from name, metadata tags, or result.json dataset provenance
            kind: Optional[str] = None
            if _has_token(name_l, _CHM_TOKENS) or _has_token(desc, _CHM_TOKENS):
                kind = "chm"
            elif _has_token(name_l, _DSM_TOKENS) or _has_token(desc, _DSM_TOKENS):
                kind = "dsm"
            elif _has_token(name_l, _DTM_TOKENS) or _has_token(desc, _DTM_TOKENS):
                kind = "dtm"
            elif (
                _has_token(name_l, _DEM_TOKENS)
                or _has_token(desc, _DEM_TOKENS)
                or name_l in elevation_dataset_names
            ):
                kind = "dem"

            # Never guess an untagged raster without explicit elevation provenance
            if kind is None:
                return None

            # Statistical continuity check on downsampled grid
            scale = max(1, int(max(src.width, src.height) / 256))
            arr = src.read(
                1,
                out_shape=(max(1, src.height // scale), max(1, src.width // scale)),
            ).astype("float64")
            valid = np.isfinite(arr)
            if src.nodata is not None and np.isfinite(src.nodata):
                valid &= (arr != src.nodata)
            vals = arr[valid]
            if vals.size < 32:
                return None

            p1 = float(np.percentile(vals, 1))
            p99 = float(np.percentile(vals, 99))
            if (p99 - p1) <= 0.05:
                return None

            # Reject integer rasters with very few unique values (binary/categorical masks)
            dtype_s = str(src.dtypes[0]).lower()
            if "int" in dtype_s:
                uniq = np.unique(vals[:4096])
                if uniq.size <= 12:
                    return None

            # Prefer original input/staged DEMs over derived outputs
            prov_rank = 0 if provenance in ("ts_files", "allowed_files", "checkpoint.files", "result_datasets", "staged_inputs") else 1
            return kind, prov_rank
    except Exception:
        return None


def discover_3d_rasters(
    run_dir: Path,
    ts_files: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """
    Discover validated 3D elevation/LiDAR rasters associated with `run_dir`.

    Returns:
      {
        "mode": "lidar_chm" | "lidar_dsm_dtm" | "dsm" | "dem" | None,
        "primary": Path | None,
        "dtm": Path | None,
      }
    """
    candidates, elev_ds_names = _collect_task_raster_candidates(run_dir, ts_files)
    by_kind: Dict[str, List[Tuple[int, Path]]] = {"chm": [], "dsm": [], "dtm": [], "dem": []}

    for path, prov in candidates:
        res = _validate_and_classify_elevation_tif(path, prov, elev_ds_names)
        if res is not None:
            kind, rank = res
            by_kind[kind].append((rank, path))

    for k in by_kind:
        by_kind[k].sort(key=lambda item: (item[0], len(item[1].name)))

    # If we found a DSM without a DTM, check sibling DTM in same folder
    if by_kind["dsm"] and not by_kind["dtm"]:
        dsm_p = by_kind["dsm"][0][1]
        sib_name = re.sub(r"dsm", "dtm", dsm_p.name, flags=re.I)
        sib = dsm_p.parent / sib_name
        if sib.is_file() and sib != dsm_p:
            res_sib = _validate_and_classify_elevation_tif(sib, "ts_files", elev_ds_names)
            if res_sib and res_sib[0] == "dtm":
                by_kind["dtm"].append((0, sib))

    if by_kind["chm"]:
        return {"mode": "lidar_chm", "primary": by_kind["chm"][0][1], "dtm": None}
    if by_kind["dsm"] and by_kind["dtm"]:
        return {"mode": "lidar_dsm_dtm", "primary": by_kind["dsm"][0][1], "dtm": by_kind["dtm"][0][1]}
    if by_kind["dsm"]:
        return {"mode": "dsm", "primary": by_kind["dsm"][0][1], "dtm": None}
    if by_kind["dtm"]:
        return {"mode": "dem", "primary": by_kind["dtm"][0][1], "dtm": None}
    if by_kind["dem"]:
        return {"mode": "dem", "primary": by_kind["dem"][0][1], "dtm": None}

    return {"mode": None, "primary": None, "dtm": None}


def has_3d_capability(run_dir: Path, ts_files: Optional[List[str]] = None) -> bool:
    """Return True if precomputed `terrain_3d.json`/`lidar_3d.json` or a valid elevation raster exists."""
    if not run_dir.exists():
        return False
    if any(run_dir.rglob("terrain_3d.json")) or any(run_dir.rglob("lidar_3d.json")):
        return True
    disc = discover_3d_rasters(run_dir, ts_files)
    return disc["primary"] is not None
