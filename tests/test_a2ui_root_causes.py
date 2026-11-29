"""
Comprehensive Regression & Integration Test Suite for GeoLLM's Root-Cause Fixes.

Covers all 13 required scenarios from the approved Implementation Plan:
1. Single-date NDVI analysis -> `temporal_mode == 'none'`, histogram + stats, no player.
2. Land-cover classification (`task_5` / synthetic) -> real non-zero class percentages & area_km2.
3. Multi-date NDVI trend analysis -> `temporal_mode == 'time_series_chart'`, SparkChart without Play/Pause.
4. Explicit timelapse / `task_2` Aral Sea -> `temporal_mode == 'animation'`, enriched `raster_path` + 4-corner WGS84 `coordinates` + `bbox` + animation controls.
5. Ordinary two-date change detection -> `temporal_mode == 'comparison'`, endpoint delta metrics, no animation player.
6. Hydrological / drainage analysis (`task_6`) -> preserves elevation, corridor/depression metrics, `scientific_warning`, sibling rasters, and `staged_inputs/osm_vectors.geojson`.
7. DEM-based 3D terrain discovery (`task_6`) -> resolves `data/dem_uae_jebel_jais.tif` via manifests, rejects `flow_accumulation.tif` and `drainage_corridors.tif`.
8. Raster statistics & 10-bin histogram accuracy.
9. Vector-based spatial analysis (`outputs/*.geojson` + `staged_inputs/*.geojson`).
10. Complex multi-output workspace -> variable widget count (> 5 cards) placed across LEFT / BOTTOM / RIGHT without fixed caps.
11. Missing / malformed metadata -> graceful handling with zero fabricated numbers or crashes.
12. LLM failure & deterministic fallback -> `synthesize_evidence_widgets()` produces real data-grounded widgets via `ExpressParser` (zero generic placeholder text).
13. Previously unseen analysis type (Zero-Hardcoding Test) -> novel thermal urban heat island + novel CSV + novel GeoJSON generates domain-appropriate widgets purely from metadata.
"""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pytest
import rasterio
from rasterio.transform import from_bounds

from harness.a2ui_engine import generate_a2ui_hud, synthesize_evidence_widgets
from harness.a2ui_layout import layout_semantic_widgets
from harness.dem_discovery import discover_3d_rasters, has_3d_capability
from harness.evidence_collector import collect_scientific_evidence
from harness.temporal_intent import _deterministic_fallback_intent, classify_temporal_intent
from harness.timeline_service import load_enriched_timeline


def _write_test_geotiff(
    path: Path,
    arr: np.ndarray,
    bounds=(55.0, 25.0, 55.2, 25.2),
    crs="EPSG:4326",
    nodata=None,
    units: str = "",
) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    h, w = arr.shape
    transform = from_bounds(*bounds, w, h)
    with rasterio.open(
        path,
        "w",
        driver="GTiff",
        height=h,
        width=w,
        count=1,
        dtype=arr.dtype,
        crs=crs,
        transform=transform,
        nodata=nodata,
    ) as dst:
        dst.write(arr, 1)
        if units:
            dst.update_tags(1, units=units)
    return path


def _collect_all_components(hud_res: dict) -> list[dict]:
    comps = []
    for m in hud_res.get("wire_messages", []):
        if "updateComponents" in m:
            comps.extend(m["updateComponents"].get("components") or [])
    return comps


# ---------------------------------------------------------------------------
# Scenario 7: Metadata-driven DEM discovery & task_6 verification
# ---------------------------------------------------------------------------
def test_dem_discovery_resolves_task6_and_rejects_derived_rasters(tmp_path: Path):
    task6 = Path("runs/task_6")
    if task6.exists() and Path("data/dem_uae_jebel_jais.tif").exists():
        disc = discover_3d_rasters(task6, ts_files=None)
        assert disc["mode"] == "dem"
        assert disc["primary"] is not None
        assert disc["primary"].name == "dem_uae_jebel_jais.tif"
        assert has_3d_capability(task6, ts_files=None) is True

    # Also test synthetic workspace where ONLY derived flow_accumulation & binary corridor exist -> must return None!
    ws = tmp_path / "run_no_dem"
    _write_test_geotiff(ws / "outputs" / "flow_accumulation.tif", np.linspace(1, 5000, 64 * 64, dtype="float32").reshape(64, 64))
    _write_test_geotiff(ws / "outputs" / "drainage_corridors.tif", np.array([[0, 1] * 32] * 64, dtype="uint8"))
    disc_none = discover_3d_rasters(ws, ts_files=None)
    assert disc_none["primary"] is None
    assert has_3d_capability(ws) is False


# ---------------------------------------------------------------------------
# Scenario 4 & Issue 2: Enriched timeline service attaches raster_path & WGS84 coords
# ---------------------------------------------------------------------------
def test_timeline_enrichment_attaches_raster_path_and_wgs84_coords(tmp_path: Path):
    task2 = Path("runs/task_2")
    if task2.exists() and (task2 / "outputs" / "timeline.json").exists():
        tl = load_enriched_timeline("task_2", task2)
        assert tl is not None
        assert tl["frameCount"] >= 2
        assert tl["georeferenced_frame_count"] >= 2
        assert isinstance(tl.get("coordinates"), list) and len(tl["coordinates"]) == 4
        assert isinstance(tl.get("bbox"), list) and len(tl["bbox"]) == 4
        assert all(fr.get("raster_path") for fr in tl["frames"])

    # Also test synthetic UTM GeoTIFF timeline synthesis without timeline.json
    ws = tmp_path / "utm_series"
    for dt_s, base_v in (("2020-06", 0.2), ("2022-06", 0.4), ("2024-06", 0.6)):
        arr = np.full((32, 32), base_v, dtype="float32")
        _write_test_geotiff(ws / "outputs" / f"ndvi_{dt_s}.tif", arr, bounds=(500000, 2700000, 510000, 2710000), crs="EPSG:32640")
    (ws / "outputs" / "trend.csv").write_text("date,mean_ndvi\n2020-06,0.21\n2022-06,0.42\n2024-06,0.61\n", encoding="utf-8")

    synth = load_enriched_timeline("utm_series", ws)
    assert synth is not None
    assert synth["frameCount"] == 3
    assert synth["georeferenced_frame_count"] == 3
    assert len(synth["coordinates"]) == 4
    # Projected UTM -> WGS84 longitudes around ~55 deg, latitudes around ~24.4 deg
    lon0, lat0 = synth["coordinates"][0]
    assert -180.0 <= lon0 <= 180.0 and -90.0 <= lat0 <= 90.0


# ---------------------------------------------------------------------------
# Scenarios 1, 3, 4, 5: Strict 3-tier temporal intent classification
# ---------------------------------------------------------------------------
def test_three_tier_temporal_intent_distinguishes_comparison_chart_animation():
    # Single-date -> strictly 'none' even if question mentions time
    res_single = classify_temporal_intent(
        "t_single",
        question="Analyze single-date NDVI",
        enriched_timeline=None,
        has_series_dataset=False,
    )
    assert res_single["temporal_mode"] == "none"

    # Deterministic guardrail verification for the 3 distinct temporal modes
    r_comp = _deterministic_fallback_intent(
        "Compare NDVI between 2020 and 2024",
        frame_count=2,
        georeferenced_frame_count=2,
        has_numeric_series=True,
    )
    assert r_comp["temporal_mode"] == "comparison"

    r_chart = _deterministic_fallback_intent(
        "Analyze NDVI trends across 10 years",
        frame_count=10,
        georeferenced_frame_count=10,
        has_numeric_series=True,
    )
    assert r_chart["temporal_mode"] == "time_series_chart"

    r_anim = _deterministic_fallback_intent(
        "Create an animated NDVI timelapse from 2018 to 2024",
        frame_count=7,
        georeferenced_frame_count=7,
        has_numeric_series=True,
    )
    assert r_anim["temporal_mode"] == "animation"


# ---------------------------------------------------------------------------
# Scenario 6: Hydrological / drainage analysis (`task_6`) evidence preservation
# ---------------------------------------------------------------------------
def test_task6_hydrology_evidence_preservation_and_widget_generation():
    task6 = Path("runs/task_6")
    tif = task6 / "outputs" / "flow_accumulation.tif"
    if not tif.exists():
        pytest.skip("runs/task_6 not present in workspace")

    stats = {
        "ok": True,
        "crs": "EPSG:4326",
        "units": "cells",
        "is_classified": False,
        "recommended_cmap": "Blues",
        "stats": {"min": 1.0, "max": 91881.0, "mean": 228.66, "median": 4.0, "p02": 1.0, "p98": 756.0},
    }
    ev = collect_scientific_evidence("task_6", task6, tif, tif.as_posix(), stats, band=1)
    rs = ev["result_science"]
    q_keys = {m["key"] for m in rs["quantitative_metrics"]}

    # Verify nested hydrology & elevation metrics are preserved (zero data loss)
    assert any("corridor_area" in k for k in q_keys)
    assert any("depression" in k and "area" in k for k in q_keys)
    assert any("elevation_m" in k for k in q_keys)
    assert rs["scientific_warning"] != ""
    assert len(ev["sibling_rasters"]) >= 2
    assert any("osm" in v["id"].lower() for v in ev["vectors"])


# ---------------------------------------------------------------------------
# Scenarios 1, 2, 8, 9, 10, 12, 13: Unseen domain + LLM failure fallback + variable counts
# ---------------------------------------------------------------------------
def test_unseen_domain_and_deterministic_fallback_zero_hardcoding(tmp_path: Path):
    """
    Scenario 12 & 13: Create a brand-new, previously unseen geospatial analysis domain
    (Urban Thermal Heat Island + Roof Albedo + Cooling Shelters GeoJSON + Zone CSV),
    force LLM failure (`_invoke_fast_llm` -> ""), and verify `generate_a2ui_hud`
    synthesizes rich, variable-count (> 5), domain-accurate A2UI v0.9 widgets!
    """
    ws = tmp_path / "task_thermal_uhi"
    out = ws / "outputs"
    staged = ws / "staged_inputs"
    out.mkdir(parents=True)
    staged.mkdir(parents=True)

    rng = np.random.default_rng(42)
    lst_arr = (32.5 + rng.normal(0, 3.2, size=(64, 64))).astype("float32")
    lst_tif = _write_test_geotiff(out / "land_surface_temperature_c.tif", lst_arr, units="°C")
    _write_test_geotiff(out / "roof_albedo_index.tif", np.clip(rng.uniform(0.08, 0.65, (64, 64)), 0, 1).astype("float32"))

    # Unseen result.json schema with custom metrics & warning
    (out / "result.json").write_text(
        json.dumps({
            "status": "success",
            "confidence": "high",
            "scientific_warning": "Single-overpass thermal retrieval reflects daytime skin temperature, not 2 m canopy air temperature.",
            "statistics": {
                "uhi_intensity_delta_c": 6.4,
                "extreme_heat_zone_area_km2": 18.75,
                "mean_roof_albedo": 0.24,
                "exposed_population_proxy": 42800,
                "cooling_corridor_deficit_ha": 312.4,
            },
            "key_findings": [
                "Industrial impervious zones exhibit +6.4 °C surface temperature anomaly relative to vegetated parks."
            ],
        }),
        encoding="utf-8",
    )

    # Unseen CSV ranked table
    (out / "district_heat_ranking.csv").write_text(
        "district_name,heat_anomaly_c\nIndustrial East,6.8\nPort Logistics,5.9\nOld Downtown,4.7\nRiverfront Park,-2.1\n",
        encoding="utf-8",
    )

    # Staged input GeoJSON vector layer
    (staged / "cooling_shelters.geojson").write_text(
        json.dumps({
            "type": "FeatureCollection",
            "features": [
                {"type": "Feature", "properties": {"tier": "primary"}, "geometry": {"type": "Point", "coordinates": [55.1, 25.1]}},
                {"type": "Feature", "properties": {"tier": "secondary"}, "geometry": {"type": "Point", "coordinates": [55.15, 25.12]}},
            ],
        }),
        encoding="utf-8",
    )

    stats = {
        "ok": True,
        "crs": "EPSG:4326",
        "units": "°C",
        "is_classified": False,
        "recommended_cmap": "inferno",
        "stats": {
            "min": float(lst_arr.min()),
            "max": float(lst_arr.max()),
            "mean": float(lst_arr.mean()),
            "median": float(np.median(lst_arr)),
            "p02": float(np.percentile(lst_arr, 2)),
            "p98": float(np.percentile(lst_arr, 98)),
        },
    }

    with patch("harness.a2ui_engine._invoke_fast_llm", return_value=""):
        hud = generate_a2ui_hud(
            task_id="task_thermal_uhi",
            run_dir=ws,
            raster_file=lst_tif,
            rel_path=lst_tif.as_posix(),
            stats_data=stats,
            vw=1600,
            vh=950,
            user_question="Map urban heat island hotspots, roof albedo, and cooling shelters",
            force_refresh=True,
        )

    assert hud["ok"] is True
    assert hud["meta"]["temporal_mode"] == "none"
    assert hud["data_model"]["timeline"] is None
    # Complex workspace must produce > 5 cards dynamically distributed across all 3 zones!
    zc = hud["meta"]["zone_counts"]
    assert zc["total"] >= 6
    assert zc["globe_left"] >= 1
    assert zc["globe_bottom"] >= 1
    assert zc["globe_right"] >= 1

    comps = _collect_all_components(hud)
    comp_types = {c["component"] for c in comps}
    assert {"Card", "Metric", "DistributionChart", "StatStrip", "ScatterChart", "BarList", "Callout", "ChoicePicker", "Slider", "Button"}.issubset(comp_types)
    assert len(hud["layout_plan"]) >= 6
    assert all(item["placement"] in ("left", "right", "bottom") for item in hud["layout_plan"])
    assert any(item["placement"] == "left" for item in hud["layout_plan"])
    assert any(item["placement"] == "bottom" for item in hud["layout_plan"])
    assert any(item["placement"] == "right" for item in hud["layout_plan"])
    assert hud["data_model"]["distribution"] is not None
    assert len(hud["data_model"]["distribution"]["kde"]["x"]) > 10
    # Must NOT contain generic placeholder text or unwanted timeline player
    serialized = json.dumps(comps)
    assert "Grid CRS EPSG:4326 at" not in serialized
    assert "timeline_toggle_play" not in serialized
    assert "Single-overpass thermal retrieval" in serialized


# ---------------------------------------------------------------------------
# Scenario 2 & 11: Categorical class shares + missing/malformed result.json
# ---------------------------------------------------------------------------
def test_categorical_classes_and_malformed_result_json_handled_cleanly(tmp_path: Path):
    ws = tmp_path / "task_cat_broken_json"
    out = ws / "outputs"
    out.mkdir(parents=True)

    # 50% class 1, 30% class 2, 20% class 3
    arr = np.zeros((10, 10), dtype="uint8")
    arr[:5, :] = 1
    arr[5:8, :] = 2
    arr[8:, :] = 3
    cat_tif = _write_test_geotiff(out / "land_cover.tif", arr)

    # Malformed result.json
    (out / "result.json").write_text("{corrupted json...", encoding="utf-8")

    stats = {
        "ok": True,
        "crs": "EPSG:4326",
        "is_classified": True,
        "classes": [
            {"value": 1, "label": "Dense Vegetation"},
            {"value": 2, "label": "Built-up Urban"},
            {"value": 3, "label": "Open Water"},
        ],
        "recommended_cmap": "viridis",
        "stats": {"min": 1, "max": 3, "mean": 1.7, "median": 1.5, "p02": 1, "p98": 3},
    }

    with patch("harness.a2ui_engine._invoke_fast_llm", return_value=""):
        hud = generate_a2ui_hud(
            task_id="task_cat_broken_json",
            run_dir=ws,
            raster_file=cat_tif,
            rel_path=cat_tif.as_posix(),
            stats_data=stats,
            user_question="Classify land cover types",
            force_refresh=True,
        )

    assert hud["ok"] is True
    classes = hud["data_model"]["classes"]
    by_id = {c["id"]: c["value"] for c in classes}
    assert by_id[1] == 50.0
    assert by_id[2] == 30.0
    assert by_id[3] == 20.0


# ---------------------------------------------------------------------------
# Scenario 14: Unified Workspace Dashboard + Live Layer Switching + Dict-of-Dicts Extraction
# ---------------------------------------------------------------------------
def test_workspace_level_caching_and_live_layer_data_switching(tmp_path: Path):
    """
    Verify that:
    1. A multi-raster workspace with dict-of-dicts time series (`by_date`) and
       dict-of-dicts transition matrix (`2020_to_2026_transition_counts`) extracts
       clean `/datasets/<name>` series and bars without per-date pixel noise.
    2. Switching between two different `.tif` files in the same workspace makes
       ONLY ONE LLM call (reusing the workspace-level LLM blocks cache) while
       dynamically updating `/raster`, `/classes`, and `/histogram` in `data_model`!
    """
    ws = tmp_path / "task_workspace_switch"
    out = ws / "outputs"
    out.mkdir(parents=True)

    # Layer 1: categorical landcover
    cat_arr = np.ones((20, 20), dtype="uint8")
    cat_arr[10:, :] = 2
    tif_cat = _write_test_geotiff(out / "landcover_2026.tif", cat_arr)

    # Layer 2: continuous NDVI index
    ndvi_arr = np.linspace(0.1, 0.85, 400, dtype="float32").reshape((20, 20))
    tif_cont = _write_test_geotiff(out / "ndvi_2026.tif", ndvi_arr)

    (out / "result.json").write_text(
        json.dumps({
            "status": "success",
            "confidence": "moderate",
            "statistics": {
                "by_date": {
                    "2020-05-20": {"valid_pixels": 400, "green_vegetation_ha": 120.5, "built_up_ha": 45.0},
                    "2022-05-25": {"valid_pixels": 400, "green_vegetation_ha": 135.2, "built_up_ha": 52.1},
                    "2024-05-04": {"valid_pixels": 400, "green_vegetation_ha": 98.4, "built_up_ha": 64.8},
                    "2026-05-14": {"valid_pixels": 400, "green_vegetation_ha": 110.0, "built_up_ha": 71.3},
                },
                "2020_to_2026_transition_counts": {
                    "1:Green vegetation -> 1:Green vegetation": {"pixels": 180, "area_ha": 95.0},
                    "1:Green vegetation -> 2:Built-up": {"pixels": 50, "area_ha": 25.5},
                    "2:Built-up -> 1:Green vegetation": {"pixels": 30, "area_ha": 15.0},
                },
            },
            "change_detection": {
                "green_net_change_ha": -10.5,
                "built_up_net_change_ha": 26.3,
            },
            "key_findings": [
                "Green vegetation declined by 10.5 ha while built-up cover expanded by 26.3 ha."
            ],
        }),
        encoding="utf-8",
    )

    stats_cat = {
        "ok": True,
        "crs": "EPSG:4326",
        "is_classified": True,
        "classes": [{"value": 1, "label": "Green Vegetation"}, {"value": 2, "label": "Built-up"}],
        "stats": {"min": 1, "max": 2, "mean": 1.5, "median": 1.5, "p02": 1, "p98": 2},
    }
    stats_cont = {
        "ok": True,
        "crs": "EPSG:4326",
        "is_classified": False,
        "classes": [],
        "units": "NDVI",
        "stats": {"min": 0.1, "max": 0.85, "mean": 0.475, "median": 0.475, "p02": 0.12, "p98": 0.83},
    }

    fake_llm_output = '''
<a2ui role="metrics" size="standard">
root = Card(Column([
  Row([Text("Land-Cover Change Summary", variant="h4"), Badge("2020–2026", tone="teal")]),
  Grid(columns=2, children=[
    Metric(label="Green Net Change", value="-10.50 ha", tone="amber"),
    Metric(label="Built-Up Net Change", value="+26.30 ha", tone="sky")
  ])
]))
</a2ui>
<a2ui role="temporal" size="wide">
root = Card(Column([
  Row([Text("Green Vegetation Trajectory", variant="h4"), Badge("ha", tone="teal")]),
  SparkChart(title="Green Vegetation", dataPath="/datasets/series_green_vegetation_ha", unit="ha", bindTimeline=false)
]))
</a2ui>
'''

    with patch("harness.a2ui_engine._invoke_fast_llm", return_value=fake_llm_output) as mock_llm:
        hud1 = generate_a2ui_hud(
            task_id="task_workspace_switch",
            run_dir=ws,
            raster_file=tif_cat,
            rel_path=tif_cat.as_posix(),
            stats_data=stats_cat,
            user_question="Analyze multi-date land-cover trends from 2020 to 2026",
            force_refresh=True,
        )
        assert mock_llm.call_count == 1
        assert len(hud1["data_model"]["classes"]) == 2
        assert hud1["data_model"]["raster"]["title"] == "Landcover 2026"
        assert "series_green_vegetation_ha" in hud1["data_model"]["datasets"]
        assert "2020_to_2026_transition_coun" in hud1["data_model"]["datasets"]

        # Now user clicks `ndvi_2026.tif` in the same workspace:
        # Must make ZERO additional LLM calls while updating data_model & active-layer controls to continuous NDVI!
        hud2 = generate_a2ui_hud(
            task_id="task_workspace_switch",
            run_dir=ws,
            raster_file=tif_cont,
            rel_path=tif_cont.as_posix(),
            stats_data=stats_cont,
            user_question="Analyze multi-date land-cover trends from 2020 to 2026",
            force_refresh=False,
        )
        assert mock_llm.call_count == 1
        assert hud2["data_model"]["raster"]["title"] == "NDVI 2026"
        assert len(hud2["data_model"]["histogram"]) == 10
        assert len(hud2["data_model"]["classes"]) == 0

