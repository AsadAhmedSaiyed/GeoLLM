"""
Verification Test Suite for the Chat-Triggered, File-Specific, 100% LLM-Generated
A2UI v0.9 + AG-UI Scientific Dashboard.
"""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch

import numpy as np
import rasterio
from rasterio.transform import from_bounds

from harness.a2ui_dashboard import generate_scientific_dashboard
from harness.analysis_engine import normalize_expression, parse_layers, validate_recipe


def _write_tif(
    path: Path,
    arr: np.ndarray,
    bounds=(55.0, 25.0, 55.2, 25.2),
    units: str = "",
) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    if arr.ndim == 2:
        count, h, w = 1, arr.shape[0], arr.shape[1]
    else:
        count, h, w = arr.shape
    transform = from_bounds(*bounds, w, h)
    with rasterio.open(
        path,
        "w",
        driver="GTiff",
        height=h,
        width=w,
        count=count,
        dtype=arr.dtype,
        crs="EPSG:4326",
        transform=transform,
    ) as dst:
        if count == 1:
            dst.write(arr, 1)
            if units:
                dst.update_tags(1, units=units)
        else:
            for b in range(count):
                dst.write(arr[b], b + 1)
    return path


def test_recipe_normalization_and_validation_fixes_llm_mistakes(tmp_path: Path):
    out = tmp_path / "outputs"
    rng = np.random.default_rng(7)
    _write_tif(out / "spectral_features.tif", rng.uniform(0.01, 0.5, (4, 32, 32)).astype("float32"))
    _write_tif(out / "drainage_corridors.tif", rng.integers(0, 2, (32, 32), dtype="uint8"))
    _write_tif(out / "flow_accumulation.tif", rng.uniform(1, 50000, (32, 32)).astype("float32"))

    # 1. Bare filename without `alias=` + `.tif[0]` -> auto-normalized to valid alias & 1-based band
    parsed = parse_layers("spectral_features.tif")
    assert parsed == {"spectral_features": "spectral_features.tif"}
    assert normalize_expression("spectral_features.tif[0] > 0.1 && spectral_features.tif[1] < 0.4") == (
        "spectral_features[1] > 0.1  and  spectral_features[1] < 0.4"
    )
    ok, err, p_layers, norm = validate_recipe(
        out,
        "spectral_features.tif",
        "spectral_features.tif[0] > 0.1",
        "",
    )
    assert ok is True, err
    assert "spectral_features" in p_layers
    assert norm == "spectral_features[1] > 0.1"

    # 2. JS `&&` normalized to Python `and`
    ok2, err2, _, norm2 = validate_recipe(
        out,
        "a=drainage_corridors.tif;b=flow_accumulation.tif",
        "a == 1 && b > 20000",
        "",
    )
    assert ok2 is True, err2
    assert "and" in norm2 and "&&" not in norm2

    # 3. Disallowed function `sum(...)` rejected cleanly at pre-flight gate
    ok3, err3, _, _ = validate_recipe(
        out,
        "a=drainage_corridors.tif",
        "sum(a == 1)",
        "",
    )
    assert ok3 is False
    assert "sum" in err3


def test_file_specific_dashboard_adapts_across_continuous_categorical_and_multiband(tmp_path: Path):
    ws = tmp_path / "task_multi_type"
    out = ws / "outputs"
    out.mkdir(parents=True)

    rng = np.random.default_rng(123)
    cont_arr = (12.0 + rng.normal(0, 4.0, (48, 48))).astype("float32")
    cont2_arr = (cont_arr * 0.65 + rng.normal(0, 1.5, (48, 48))).astype("float32")
    cat_arr = np.where(cont_arr > 13.0, 2, 1).astype("uint8")
    mb_arr = np.stack([cont_arr, cont2_arr, np.abs(cont_arr - cont2_arr)], axis=0).astype("float32")

    f_cont = _write_tif(out / "tree_height.tif", cont_arr, units="m")
    _write_tif(out / "building_height.tif", cont2_arr, units="m")
    f_cat = _write_tif(out / "height_zones.tif", cat_arr)
    f_mb = _write_tif(out / "spectral_features.tif", mb_arr, units="reflectance")

    (out / "result.json").write_text(
        json.dumps({
            "status": "success",
            "statistics": {
                "mean_tree_height_m": 12.1,
                "mean_building_height_m": 7.8,
                "2020_to_2026_transition_counts": {
                    "1:Low -> 1:Low": {"area_ha": 40.0},
                    "1:Low -> 2:Tall": {"area_ha": 18.5},
                    "2:Tall -> 1:Low": {"area_ha": 6.2},
                    "2:Tall -> 2:Tall": {"area_ha": 35.3},
                },
            },
        }),
        encoding="utf-8",
    )

    stats_cont = {"ok": True, "crs": "EPSG:4326", "units": "m", "is_classified": False, "stats": {}}
    stats_cat = {
        "ok": True,
        "crs": "EPSG:4326",
        "is_classified": True,
        "classes": [{"value": 1, "label": "Low Canopy"}, {"value": 2, "label": "Tall Canopy"}],
        "stats": {},
    }
    stats_mb = {"ok": True, "crs": "EPSG:4326", "units": "reflectance", "is_classified": False, "band_count": 3, "stats": {}}

    with patch("harness.a2ui_dashboard._invoke_fast_llm", return_value=""):
        dash_cont = generate_scientific_dashboard(
            task_id="task_multi_type",
            run_dir=ws,
            raster_file=f_cont,
            rel_path=f_cont.as_posix(),
            stats_data=stats_cont,
            user_question="Analyze tree height and building height",
            force_refresh=True,
        )
        dash_cat = generate_scientific_dashboard(
            task_id="task_multi_type",
            run_dir=ws,
            raster_file=f_cat,
            rel_path=f_cat.as_posix(),
            stats_data=stats_cat,
            user_question="Analyze tree height and building height",
            force_refresh=True,
        )
        dash_mb = generate_scientific_dashboard(
            task_id="task_multi_type",
            run_dir=ws,
            raster_file=f_mb,
            rel_path=f_mb.as_posix(),
            stats_data=stats_mb,
            user_question="Analyze spectral bands",
            force_refresh=True,
        )

    # 1. Continuous file: has Distribution + KDE + CDF + Correlation Matrix + Scatter + asymmetric colSpans
    assert dash_cont["ok"] is True
    assert dash_cont["data_model"]["distribution"] is not None
    assert dash_cont["data_model"]["cdf"] is not None
    assert "correlation_matrix" in dash_cont["data_model"]["datasets"]
    assert "bivariate_scatter" in dash_cont["data_model"]["datasets"]
    col_spans = {item["colSpan"] for item in dash_cont["layout_plan"]}
    assert len(col_spans) >= 3  # Asymmetric widget sizes (e.g. 12, 7, 5, 6)

    # 2. Categorical file: adapts to classes + 2D matrix + zonal boxplot
    assert dash_cat["ok"] is True
    assert len(dash_cat["data_model"]["classes"]) == 2
    assert any(k.startswith("matrix_") for k in dash_cat["data_model"]["datasets"])
    assert "zonal_boxplot" in dash_cat["data_model"]["datasets"]
    assert dash_cat["meta"]["file_name"] == "height_zones.tif"

    # 3. Multi-band file: computes band_boxplot + band_correlation
    assert dash_mb["ok"] is True
    assert "band_boxplot" in dash_mb["data_model"]["datasets"]
    assert "band_correlation" in dash_mb["data_model"]["datasets"]
    assert dash_mb["meta"]["band_count"] == 3
