"""Unit tests for the Declarative Scientific Tool Engine and safe AST formula evaluator."""

from pathlib import Path
import numpy as np
import pytest
import rasterio
from rasterio.transform import from_bounds

from harness.scientific_tool_engine import (
    adapt_declarative_tool_for_file,
    run_declarative_scientific_tool,
    safe_eval_numpy_formula,
)


def _write_test_geotiff(path: Path, arr: np.ndarray) -> None:
    h, w = arr.shape
    transform = from_bounds(58.0, 23.0, 58.5, 23.5, w, h)
    with rasterio.open(
        path,
        "w",
        driver="GTiff",
        height=h,
        width=w,
        count=1,
        dtype=arr.dtype,
        crs="EPSG:4326",
        transform=transform,
        nodata=-9999.0 if np.issubdtype(arr.dtype, np.floating) else 255,
    ) as dst:
        dst.write(arr, 1)


def test_safe_eval_numpy_formula_valid_and_rejects_unsafe():
    x = np.array([1.0, 4.0, 9.0])
    out = safe_eval_numpy_formula("maximum(0, x + rainfall_mm * runoff_c / 1000.0)", {
        "x": x,
        "rainfall_mm": 100.0,
        "runoff_c": 0.5,
    })
    assert np.allclose(out, np.array([1.05, 4.05, 9.05]))

    with pytest.raises(ValueError):
        safe_eval_numpy_formula("__import__('os').system('echo hi')", {"x": x})


def test_declarative_tool_operations_and_file_adaptation(tmp_path: Path):
    cont_path = tmp_path / "depth.tif"
    cat_a_path = tmp_path / "mask_2020.tif"
    cat_b_path = tmp_path / "mask_2026.tif"

    grid = np.linspace(0.0, 10.0, 32 * 32, dtype=np.float32).reshape(32, 32)
    _write_test_geotiff(cont_path, grid)

    cls_a = np.zeros((32, 32), dtype=np.uint8)
    cls_a[:16, :] = 1
    cls_b = np.zeros((32, 32), dtype=np.uint8)
    cls_b[:10, :] = 1
    cls_b[10:16, :] = 2
    _write_test_geotiff(cat_a_path, cls_a)
    _write_test_geotiff(cat_b_path, cls_b)

    # 1. formula_sim
    res_sim = run_declarative_scientific_tool(
        run_dir=tmp_path,
        tool_spec={
            "pipeline_op": "formula_sim",
            "formula": "maximum(0, x + rainfall_mm / 100.0)",
            "unit": "m",
        },
        param_values={"rainfall_mm": 50.0, "threshold": 5.0},
        active_file_path=cont_path,
    )
    assert res_sim["ok"] is True
    assert len(res_sim["metrics"]) == 3
    assert res_sim["overlay"]["png_url"].startswith("data:image/png;base64,")
    assert "area_km2" in res_sim["export_csv"]

    # 2. line_transect
    res_tr = run_declarative_scientific_tool(
        run_dir=tmp_path,
        tool_spec={"pipeline_op": "line_transect", "unit": "m"},
        param_values={"direction": "w_e"},
        active_file_path=cont_path,
    )
    assert res_tr["ok"] is True
    assert res_tr["result_chart"]["type"] == "line"
    assert len(res_tr["overlay"]["transect_line"]) == 2

    # 3. class_transition
    res_ct = run_declarative_scientific_tool(
        run_dir=tmp_path,
        tool_spec={"pipeline_op": "class_transition"},
        param_values={"source_class": "1", "target_class": "2"},
        active_file_path=cat_a_path,
        secondary_file_path=cat_b_path,
    )
    assert res_ct["ok"] is True
    assert res_ct["result_chart"]["type"] == "bar"

    # 4. 0-LLM-call file adaptation (continuous -> categorical)
    adapted = adapt_declarative_tool_for_file(
        tool_spec={"pipeline_op": "range_filter", "target_layer": "depth.tif", "controls": []},
        active_file_bundle={
            "file_name": "mask_2020.tif",
            "title": "Water Mask 2020",
            "unit": "",
            "is_categorical": True,
            "primary_chart_data": {"classes": [{"code": 0, "label": "Land"}, {"code": 1, "label": "Water"}]},
        },
        sibling_rasters=[
            {"file_name": "mask_2020.tif", "categorical": True},
            {"file_name": "mask_2026.tif", "categorical": True},
        ],
    )
    assert adapted["pipeline_op"] == "class_transition"
    assert adapted["secondary_layer"] == "mask_2026.tif"
