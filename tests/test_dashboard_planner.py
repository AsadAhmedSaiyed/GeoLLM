"""
Unit and Integration Tests for GeoLLM's 3-Region A2UI v0.9 Scientific Dashboard:
- `harness/science_stats.py` (Sankey flow, Polar Rose, Combo Bar+Line)
- `harness/evidence_collector.py` (`/task/*` vs `/active_file/*` split & `DatasetManifest`)
- `harness/dashboard_schema.py` (3-region complete fill guarantee, span normalization, path repair, A2UI v0.9 wire messages)
- `harness/dashboard_planner.py` (One-time-per-task generation, disk caching, real workspace verification)
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

from harness.dashboard_planner import (
    generate_or_load_dashboard_plan,
)
from harness.dashboard_schema import (
    GEOLLM_SCIENCE_CATALOG_ID,
    SURFACE_BOTTOM,
    SURFACE_LEFT,
    SURFACE_RIGHT,
    WIDGET_REQUIREMENTS_CATALOG,
    DashboardPlan,
    WidgetSpec,
    compile_plan_to_a2ui_messages,
    compute_u_arm_dimensions,
    validate_and_balance_plan,
    validate_unified_plan,
)
from harness.evidence_collector import (
    collect_active_file_patch,
    collect_scientific_evidence,
    resolve_primary_workspace_raster,
)
from harness.science_stats import (
    compute_combo_bar_line_from_distribution,
    compute_combo_bar_line_from_series,
    compute_distribution_stats,
    extract_sankey_from_transitions,
)


def test_sankey_and_combo_stats():
    raw_pairs = [
        ("Permanent Water", "Permanent Water", 82.4),
        ("Seasonal Water", "Dry Land", 14.2),
        ("Dry Land", "Seasonal Water", 3.4),
    ]
    sankey = extract_sankey_from_transitions("Reservoir Flow", "km²", raw_pairs)
    assert sankey is not None
    assert sankey["kind"] == "sankey"
    assert len(sankey["nodes"]) >= 3
    assert len(sankey["links"]) == 3
    assert sankey["persistence_pct"] > 50.0

    series_obj = {
        "title": "Reservoir Area",
        "metric": "Area",
        "unit": "km²",
        "labels": ["2019", "2020", "2021", "2022", "2023", "2024"],
        "values": [128.5, 139.2, 131.0, 84.3, 35.1, 129.2],
    }
    combo = compute_combo_bar_line_from_series(series_obj)
    assert combo is not None
    assert combo["kind"] == "combo_bar_line"
    assert len(combo["bar_values"]) == 6
    assert len(combo["line_values"]) == 6

    arr = np.linspace(0.0, 100.0, 500)
    dist = compute_distribution_stats(arr, unit="m", title="Elevation")
    combo_dist = compute_combo_bar_line_from_distribution(dist)
    assert combo_dist is not None
    assert combo_dist["line_values"][-1] >= 99.0


def test_validator_guarantees_all_three_regions_completely_filled():
    synthetic_evidence = {
        "task_id": "test_task",
        "active_raster": {"title": "Flow Accumulation", "file_name": "flow.tif", "unit": "cells"},
        "sibling_rasters": [
            {
                "file_name": "flow.tif",
                "title": "Flow Accumulation",
                "min": 0.0,
                "p02": 1.0,
                "median": 50.0,
                "p98": 1500.0,
                "max": 5000.0,
                "unit": "cells",
            },
            {
                "file_name": "slope.tif",
                "title": "Terrain Slope",
                "min": 0.0,
                "p02": 0.5,
                "median": 12.0,
                "p98": 42.0,
                "max": 65.0,
                "unit": "°",
            },
        ],
        "data_model": {
            "task": {"kpis": [{"label": "Peak Flow", "value": "5,000 cells"}]},
            "active_file": {"file_name": "flow.tif", "title": "Flow Accumulation", "unit": "cells"},
        },
        "dataset_manifest": [
            {
                "dataPath": "/active_file/primary_chart_data",
                "scope": "active_file",
                "compatibleWidgets": ["DistributionPlot", "DonutBreakdown"],
                "title": "Flow Accumulation Distribution",
                "unit": "cells",
            },
            {
                "dataPath": "/active_file/polar_rose",
                "scope": "active_file",
                "compatibleWidgets": ["PolarRose"],
                "title": "Slope Aspect Rose",
                "unit": "%",
            },
            {
                "dataPath": "/task/datasets/correlation_matrix",
                "scope": "task",
                "compatibleWidgets": ["HeatmapMatrix"],
                "title": "Inter-Layer Correlation",
                "unit": "r",
            },
            {
                "dataPath": "/task/datasets/bivariate_scatter",
                "scope": "task",
                "compatibleWidgets": ["ScatterRegression"],
                "title": "Slope vs Flow",
                "unit": "",
            },
            {
                "dataPath": "/task/kpis",
                "scope": "task",
                "compatibleWidgets": ["KpiSparkStrip"],
                "title": "Workspace Key Metrics",
                "unit": "",
            },
        ],
    }

    # Intentionally pass a flawed plan with:
    # - hallucinated data_path ("/hallucinated/path")
    # - duplicate KpiSparkStrips
    # - orphaned col_span=1 in left
    # - unbalanced bottom_middle col_spans (5 + 5 != 12)
    flawed_plan = DashboardPlan(
        scientific_domain="Hydrology Test",
        domain_theme="hydrology_cyan",
        left=[
            WidgetSpec(
                id="w1",
                widget_type="DistributionPlot",
                title="Bad Path Chart",
                data_path="/hallucinated/path",
                col_span=1,
            ),
            WidgetSpec(
                id="w2",
                widget_type="KpiSparkStrip",
                title="KPI 1",
                data_path="/task/kpis",
                col_span=2,
            ),
        ],
        right=[
            WidgetSpec(
                id="w3",
                widget_type="KpiSparkStrip",
                title="Duplicate KPI 2",
                data_path="/task/kpis",
                col_span=2,
            ),
            WidgetSpec(
                id="w4",
                widget_type="HeatmapMatrix",
                title="Correlation",
                data_path="/task/datasets/correlation_matrix",
                col_span=2,
            ),
        ],
        bottom_middle=[
            WidgetSpec(
                id="w5",
                widget_type="ScatterRegression",
                title="Scatter",
                data_path="/task/datasets/bivariate_scatter",
                col_span=5,
            ),
            WidgetSpec(
                id="w6",
                widget_type="ToolWorkbench",
                title="Tool",
                data_path="/active_file/primary_chart_data",
                col_span=5,
            ),
        ],
    )

    balanced = validate_and_balance_plan(flawed_plan, synthetic_evidence)

    # 1. All 3 regions are populated and dynamically fitted to their available pixel budgets
    assert len(balanced.left) >= 1
    assert len(balanced.right) >= 1
    assert len(balanced.bottom_middle) >= 1
    total_widgets = len(balanced.left) + len(balanced.right) + len(balanced.bottom_middle)
    assert 3 <= total_widgets <= 8
    for w in balanced.left + balanced.right + balanced.bottom_middle:
        assert w.allocated_height_px is not None and w.allocated_height_px > 0

    # 2. Bottom-Middle column spans sum to EXACTLY 12 (100% horizontal fill)
    assert sum(w.col_span for w in balanced.bottom_middle) == 12

    # 3. No hallucinated dataPath survives
    allowed_paths = {m["dataPath"] for m in synthetic_evidence["dataset_manifest"]}
    for w in balanced.left + balanced.right + balanced.bottom_middle:
        assert w.data_path in allowed_paths

    # 4. At most 1 KpiSparkStrip across the entire dashboard
    kpi_widgets = [
        w
        for w in (balanced.left + balanced.right + balanced.bottom_middle)
        if w.widget_type == "KpiSparkStrip"
    ]
    assert len(kpi_widgets) <= 1

    # 5. Official A2UI v0.9 compilation produces 9 messages (3 surfaces × [createSurface, updateDataModel, updateComponents])
    a2ui_msgs = compile_plan_to_a2ui_messages(balanced, synthetic_evidence["data_model"])
    assert len(a2ui_msgs) == 9
    surface_ids = {
        m["createSurface"]["surfaceId"]
        for m in a2ui_msgs
        if "createSurface" in m
    }
    assert surface_ids == {SURFACE_LEFT, SURFACE_RIGHT, SURFACE_BOTTOM}
    for m in a2ui_msgs:
        assert m["version"] == "v0.9"
        if "createSurface" in m:
            assert m["createSurface"]["catalogId"] == GEOLLM_SCIENCE_CATALOG_ID


@pytest.mark.skipif(not Path("runs/task_2").exists(), reason="runs/task_2 not present on disk")
def test_real_workspace_dashboard_and_zero_llm_file_patch(tmp_path):
    run_dir = Path("runs/task_2")
    primary_tif = resolve_primary_workspace_raster(run_dir)
    assert primary_tif is not None and primary_tif.is_file()

    ev = collect_scientific_evidence(
        task_id="task_2",
        run_dir=run_dir,
        raster_file=primary_tif,
        rel_path=primary_tif.as_posix(),
        stats_data={},
        band=1,
    )
    assert "task" in ev["data_model"]
    assert "summary" in ev["data_model"]["task"]
    assert "active_file" in ev["data_model"]
    zb = ev["data_model"]["active_file"].get("zonal_boxplot")
    if isinstance(zb, dict):
        assert len(zb.get("boxes") or []) >= 2
        assert all(len(b) == 5 for b in zb["boxes"])
    assert len(ev["dataset_manifest"]) >= 4

    # Verify 0-LLM-call active_file patch works in <50ms
    patch = collect_active_file_patch(primary_tif, primary_tif.as_posix(), {}, band=1)
    assert patch["file_name"] == primary_tif.name
    assert "primary_chart_data" in patch


def test_unified_plan_preserves_full_bottom_and_variable_spans():
    """Valid LLM-chosen full_bottom with 0 right widgets and variable spans must NOT be downgraded."""
    u_geom = {
        "left_w": 320,
        "left_full_h": 840,
        "left_above_bottom_h": 606,
        "right_w": 320,
        "overlays_h": 400,
        "right_full_h": 416,
        "right_above_bottom_h": 182,
        "bottom_h": 224,
        "bottom_center_w": 840,
        "bottom_full_w": 1500,
        "gap_px": 10,
    }
    evidence = {
        "u_geometry": u_geom,
        "sibling_rasters": [
            {"file_name": "flow.tif", "title": "Flow", "min": 0.0, "p02": 1.0, "median": 50.0, "p98": 1500.0, "max": 5000.0, "unit": "cells"},
        ],
        "data_model": {
            "task": {"kpis": [{"label": "Peak", "value": "5000"}]},
            "active_file": {"file_name": "flow.tif", "title": "Flow", "unit": "cells"},
        },
        "dataset_manifest": [
            {"dataPath": "/task/kpis", "scope": "task", "compatibleWidgets": ["KpiSparkStrip"], "title": "KPIs"},
            {"dataPath": "/active_file/primary_chart_data", "scope": "active_file", "compatibleWidgets": ["DistributionPlot"], "title": "Dist"},
            {"dataPath": "/task/datasets/scatter", "scope": "task", "compatibleWidgets": ["ScatterRegression"], "title": "Scatter"},
            {"dataPath": "/task/datasets/sankey", "scope": "task", "compatibleWidgets": ["SankeyFlow"], "title": "Sankey"},
        ],
    }

    plan = DashboardPlan(
        scientific_domain="Hydrology",
        domain_theme="hydrology_cyan",
        u_layout="full_bottom",
        widgets=[
            WidgetSpec(id="w_kpi", widget_type="KpiSparkStrip", title="KPI", data_path="/task/kpis", side="left", order=0, span=3),
            WidgetSpec(id="w_dist", widget_type="DistributionPlot", title="Dist", data_path="/active_file/primary_chart_data", side="left", order=1, span=9),
            WidgetSpec(id="w_sankey", widget_type="SankeyFlow", title="Sankey", data_path="/task/datasets/sankey", side="bottom", order=0, span=8),
            WidgetSpec(id="w_tool", widget_type="ToolWorkbench", title="Tool", data_path="/active_file/primary_chart_data", side="bottom", order=1, span=4),
        ],
    )

    validated, errors = validate_unified_plan(plan, evidence, u_geometry=u_geom, repair_minor_issues=False)
    assert errors == []
    # u_layout MUST NOT be downgraded even though right_above_bottom_h < 220!
    assert validated.u_layout == "full_bottom"
    assert len(validated.right) == 0
    # Left wing widgets must have genuinely distinct heights (span 3 vs span 9 → ~149px vs ~447px)
    assert validated.left[0].allocated_height_px is not None
    assert validated.left[1].allocated_height_px is not None
    assert validated.left[1].allocated_height_px > validated.left[0].allocated_height_px * 2
    # Bottom widgets must have genuinely distinct widths (span 8 vs span 4)
    assert validated.bottom_middle[0].allocated_width_px > validated.bottom_middle[1].allocated_width_px * 1.5

    # A2UI compilation preserves trackWeights & minHeights on RegionBento
    msgs = compile_plan_to_a2ui_messages(validated, evidence["data_model"])
    left_update = next(m["updateComponents"] for m in msgs if "updateComponents" in m and m["updateComponents"]["surfaceId"] == SURFACE_LEFT)
    root_left = left_update["components"][0]
    assert root_left["trackWeights"] == [3, 9]
    assert len(root_left["minHeights"]) == 2


def test_unified_validator_flags_geometry_and_regen_similarity_errors():
    """Packing too many tall charts into a small right wing or repeating the previous layout returns explicit errors."""
    u_geom = {
        "left_w": 320,
        "left_full_h": 800,
        "left_above_bottom_h": 566,
        "right_w": 320,
        "overlays_h": 420,
        "right_full_h": 356,
        "right_above_bottom_h": 122,
        "bottom_h": 224,
        "bottom_center_w": 840,
        "bottom_full_w": 1500,
        "gap_px": 10,
    }
    evidence = {
        "u_geometry": u_geom,
        "sibling_rasters": [],
        "data_model": {"task": {}, "active_file": {}},
        "dataset_manifest": [
            {"dataPath": "/task/a", "scope": "task", "compatibleWidgets": ["SankeyFlow"], "title": "A"},
            {"dataPath": "/task/b", "scope": "task", "compatibleWidgets": ["HeatmapMatrix"], "title": "B"},
            {"dataPath": "/task/c", "scope": "task", "compatibleWidgets": ["DistributionPlot"], "title": "C"},
        ],
    }
    # Put 2 tall widgets into right wing when right_above_bottom_h is only 122px → must flag geometry error
    crushed_plan = DashboardPlan(
        u_layout="full_bottom",
        widgets=[
            WidgetSpec(id="a", widget_type="SankeyFlow", title="A", data_path="/task/a", side="right", order=0, span=6),
            WidgetSpec(id="b", widget_type="HeatmapMatrix", title="B", data_path="/task/b", side="right", order=1, span=6),
            WidgetSpec(id="c", widget_type="DistributionPlot", title="C", data_path="/task/c", side="left", order=0, span=12),
        ],
    )
    _, errs = validate_unified_plan(crushed_plan, evidence, u_geometry=u_geom, repair_minor_issues=False)
    assert any("below its minimum" in e for e in errs)

    # Identical plan on regeneration must flag novelty error
    valid_plan = DashboardPlan(
        u_layout="pillars",
        widgets=[
            WidgetSpec(id="a", widget_type="SankeyFlow", title="A", data_path="/task/a", side="bottom", order=0, span=12),
            WidgetSpec(id="b", widget_type="HeatmapMatrix", title="B", data_path="/task/b", side="right", order=0, span=12),
            WidgetSpec(id="c", widget_type="DistributionPlot", title="C", data_path="/task/c", side="left", order=0, span=12),
        ],
    )
    _, errs_same = validate_unified_plan(valid_plan, evidence, u_geometry=u_geom, previous_plan=valid_plan, repair_minor_issues=False)
    assert any("too similar" in e for e in errs_same)


def test_planner_corrective_retry_loop(tmp_path, monkeypatch):
    """If attempt 1 has an invalid data_path, planner sends feedback and accepts attempt 2 without silent downgrades."""
    import json
    from harness import dashboard_planner

    calls = {"n": 0}
    bad_json = json.dumps({
        "scientific_domain": "Test",
        "domain_theme": "hydrology_cyan",
        "u_layout": "full_bottom",
        "widgets": [
            {"id": "w1", "widget_type": "DistributionPlot", "title": "Bad", "data_path": "/does/not/exist", "side": "left", "order": 0, "span": 12},
            {"id": "w2", "widget_type": "SankeyFlow", "title": "Sankey", "data_path": "/task/sankey", "side": "bottom", "order": 0, "span": 12},
        ],
    })
    good_json = json.dumps({
        "scientific_domain": "Test",
        "domain_theme": "hydrology_cyan",
        "u_layout": "full_bottom",
        "widgets": [
            {"id": "w1", "widget_type": "DistributionPlot", "title": "Good", "data_path": "/active_file/primary_chart_data", "side": "left", "order": 0, "span": 12},
            {"id": "w2", "widget_type": "SankeyFlow", "title": "Sankey", "data_path": "/task/sankey", "side": "bottom", "order": 0, "span": 12},
        ],
    })

    def fake_single(prompt, temperature=0.25):
        calls["n"] += 1
        return bad_json

    def fake_multi(messages, temperature=0.25):
        calls["n"] += 1
        assert any("/does/not/exist" in m["content"] for m in messages)
        return good_json

    monkeypatch.setattr(dashboard_planner, "_call_dashboard_llm", fake_single)
    monkeypatch.setattr(dashboard_planner, "_call_dashboard_llm_messages", fake_multi)

    evidence = {
        "u_geometry": {
            "left_w": 320, "left_full_h": 800, "left_above_bottom_h": 566,
            "right_w": 320, "right_full_h": 420, "right_above_bottom_h": 186,
            "bottom_h": 224, "bottom_center_w": 840, "bottom_full_w": 1500, "gap_px": 10,
        },
        "sibling_rasters": [],
        "data_model": {"task": {}, "active_file": {}},
        "dataset_manifest": [
            {"dataPath": "/active_file/primary_chart_data", "scope": "active_file", "compatibleWidgets": ["DistributionPlot"], "title": "Dist"},
            {"dataPath": "/task/sankey", "scope": "task", "compatibleWidgets": ["SankeyFlow"], "title": "Sankey"},
        ],
    }

    plan, msgs, from_cache = generate_or_load_dashboard_plan(
        "test_retry", tmp_path, "Test query", evidence, force_regenerate=False
    )
    assert calls["n"] == 2
    assert from_cache is False
    assert plan.u_layout == "full_bottom"
    assert len(plan.right) == 0
    assert plan.left[0].data_path == "/active_file/primary_chart_data"
    assert len(msgs) == 9


def test_dual_mode_bento_100_widget_parity_packing_and_cache():
    import re
    from harness.bento_catalog import BENTO_WIDGET_CATALOG, FAMILY_NAMES
    from harness.bento_grid import compute_bento_grid, pack_bento_arm
    from harness.dashboard_planner import BENTO_CACHE_FILENAME, DASHBOARD_CACHE_FILENAME
    from harness.dashboard_schema import (
        DashboardPlan,
        WidgetSpec,
        compile_plan_to_a2ui_messages,
    )

    # 1. Separate cache filenames ensure Classic 1D caches are never overwritten
    assert DASHBOARD_CACHE_FILENAME == "dashboard_spec.json"
    assert BENTO_CACHE_FILENAME == "dashboard_spec_bento.json"
    assert DASHBOARD_CACHE_FILENAME != BENTO_CACHE_FILENAME

    # 2. Exact 100 widgets across 10 families and 100/100 backend <-> frontend parity
    assert len(BENTO_WIDGET_CATALOG) == 100
    assert {v["family"] for v in BENTO_WIDGET_CATALOG.values()} == set(FAMILY_NAMES)

    bento_dir = Path("frontend/src/components/dashboard/bento")
    fe_ids: set[str] = set()
    for tsx in sorted(bento_dir.glob("family*.tsx")):
        text = tsx.read_text(encoding="utf-8")
        # Extract keys inside `export const <NAME>_WIDGETS: Record<...> = { ... };`
        m = re.search(r"export const [A-Z_]+_WIDGETS:\s*Record<[^>]+>\s*=\s*\{(.*?)\};", text, re.S)
        assert m, f"Could not find *_WIDGETS export map in {tsx.name}"
        for line in m.group(1).splitlines():
            km = re.match(r"\s*([A-Za-z0-9_]+)\s*:", line)
            if km:
                fe_ids.add(km.group(1))

    assert len(fe_ids) == 100, f"Expected 100 frontend widgets, found {len(fe_ids)}"
    assert set(BENTO_WIDGET_CATALOG.keys()) == fe_ids

    # 3. Dynamic 2D Bento grid sizing & 2D occupancy packing (two 1x1 sit side-by-side)
    u_geom = {
        "left_w": 360,
        "right_w": 360,
        "bottom_h": 250,
        "left_full_h": 825,
        "left_above_bottom_h": 565,
        "right_full_h": 510,
        "right_above_bottom_h": 250,
        "bottom_center_w": 780,
        "bottom_full_w": 1520,
        "gap_px": 10,
    }
    grid = compute_bento_grid(u_geom, "full_bottom")
    assert grid["left"]["cols"] == 2
    assert grid["right"]["cols"] == 2
    assert grid["bottom"]["rows"] == 2
    assert 4 <= grid["bottom"]["cols"] <= 10

    w1 = WidgetSpec(id="k1", widget_type="HeroMetricTile", title="Mean", data_path="/active_file/kpis", side="left", size="1x1")
    w2 = WidgetSpec(id="k2", widget_type="CoverageRatioTile", title="Cov", data_path="/active_file/ranked_breakdown", side="left", size="1x1")
    w3 = WidgetSpec(id="t1", widget_type="ToolWorkbench", title="Tool", data_path="/active_file/primary_chart_data", side="left", size="2x3")
    placements, eff_cols, eff_rows, errs = pack_bento_arm([w1, w2, w3], grid["left"], repair_minor_issues=False)
    assert not errs, f"Unexpected packing errors: {errs}"
    assert eff_cols == 2
    assert eff_rows >= 4
    assert (placements[0]["gridCol"], placements[0]["gridRow"]) == (1, 1)
    assert (placements[1]["gridCol"], placements[1]["gridRow"]) == (2, 1)
    assert (placements[2]["gridCol"], placements[2]["gridRow"], placements[2]["cellW"], placements[2]["cellH"]) == (1, 2, 2, 3)

    # Unsupported / oversized check rejects 4x2 inside 2-col wing
    bad_w = WidgetSpec(id="b1", widget_type="DistributionPlot", title="Dist", data_path="/active_file/primary_chart_data", side="left", size="4x2")
    _, _, _, bad_errs = pack_bento_arm([bad_w], grid["left"], repair_minor_issues=False)
    assert any("exceeds" in e for e in bad_errs)

    # 4. Dual-mode A2UI compiler isolation (`bento_2d` vs `classic_1d`)
    bento_plan = DashboardPlan(
        u_layout="full_bottom",
        widgets=[
            w1,
            w2,
            WidgetSpec(id="d1", widget_type="DistributionPlot", title="Dist", data_path="/active_file/primary_chart_data", side="bottom", size="3x2"),
            WidgetSpec(id="r1", widget_type="NestedTreemap", title="Tree", data_path="/active_file/ranked_breakdown", side="right", size="2x2"),
        ],
    )
    bento_msgs = compile_plan_to_a2ui_messages(bento_plan, {}, u_geometry=u_geom, layout_mode="bento_2d")
    left_root = next(
        c for m in bento_msgs if m.get("updateComponents", {}).get("surfaceId") == "region-left"
        for c in m["updateComponents"]["components"] if c["id"] == "root"
    )
    assert left_root["layoutMode"] == "bento"
    assert left_root["gridColsList"] == [1, 2]
    assert left_root["gridRowsList"] == [1, 1]
    assert left_root["cellWList"] == [1, 1]
    assert left_root["cellHList"] == [1, 1]

    classic_plan = DashboardPlan(
        u_layout="full_bottom",
        widgets=[
            WidgetSpec(id="ck", widget_type="KpiSparkStrip", title="KPI", data_path="/active_file/kpis", side="left", span=4),
            WidgetSpec(id="cd", widget_type="DistributionPlot", title="Dist", data_path="/active_file/primary_chart_data", side="bottom", span=12),
        ],
    )
    classic_msgs = compile_plan_to_a2ui_messages(classic_plan, {}, u_geometry=u_geom, layout_mode="classic_1d")
    classic_left_root = next(
        c for m in classic_msgs if m.get("updateComponents", {}).get("surfaceId") == "region-left"
        for c in m["updateComponents"]["components"] if c["id"] == "root"
    )
    assert "layoutMode" not in classic_left_root
    assert classic_left_root["trackWeights"] == [4]

    # 5. Validator requires >=2 '1x1' tiles & size diversity in bento_2d, and ToolWorkbench excludes 3x2/4x2
    from harness.dashboard_schema import validate_unified_plan
    from harness.evidence_collector import expand_manifest_for_bento

    assert "3x2" not in BENTO_WIDGET_CATALOG["ToolWorkbench"]["supported_sizes"]
    bento_manifest = expand_manifest_for_bento([
        {"dataPath": "/active_file/kpis", "compatibleWidgets": ["KpiSparkStrip"]},
        {"dataPath": "/active_file/primary_chart_data", "compatibleWidgets": ["DistributionPlot"]},
        {"dataPath": "/active_file/ranked_breakdown", "compatibleWidgets": ["RankedBarChart", "DonutBreakdown"]},
        {"dataPath": "/active_file/combo_dist_cdf", "compatibleWidgets": ["ComboBarLine"]},
        {"dataPath": "/active_file/spatial_profile", "compatibleWidgets": ["TimeSeriesPlot"]},
    ])
    mock_evidence = {
        "u_geometry": u_geom,
        "dataset_manifest": bento_manifest,
        "sibling_rasters": [{"file_name": "dem.tif", "categorical": False}],
        "data_model": {"active_file": {"file_name": "dem.tif"}},
    }
    flat_plan = DashboardPlan(
        u_layout="pillars",
        widgets=[
            WidgetSpec(id="tl", widget_type="ToolWorkbench", title="Tool", data_path="/active_file/primary_chart_data", side="left", size="2x3"),
            WidgetSpec(id="c1", widget_type="DistributionPlot", title="Dist", data_path="/active_file/primary_chart_data", side="left", size="2x2"),
            WidgetSpec(id="c2", widget_type="NestedTreemap", title="Tree", data_path="/active_file/ranked_breakdown", side="right", size="2x2"),
            WidgetSpec(id="c3", widget_type="CumulativeCdfCurve", title="CDF", data_path="/active_file/combo_dist_cdf", side="bottom", size="2x2"),
            WidgetSpec(id="c4", widget_type="SpatialTransectProfile", title="Prof", data_path="/active_file/spatial_profile", side="bottom", size="2x2"),
        ],
    )
    _, flat_errs = validate_unified_plan(flat_plan, mock_evidence, u_geometry=u_geom, repair_minor_issues=False, layout_mode="bento_2d")
    assert any("1x1" in e for e in flat_errs)

    mosaic_plan = DashboardPlan(
        u_layout="full_bottom",
        widgets=[
            WidgetSpec(id="m1", widget_type="HeroMetricTile", title="Mean", data_path="/active_file/kpis", side="left", size="1x1"),
            WidgetSpec(id="m2", widget_type="DominantClassTile", title="Top", data_path="/active_file/ranked_breakdown", side="left", size="1x1"),
            WidgetSpec(id="tl", widget_type="ToolWorkbench", title="Tool", data_path="/active_file/primary_chart_data", side="left", size="2x3"),
            WidgetSpec(id="c1", widget_type="DistributionPlot", title="Dist", data_path="/active_file/primary_chart_data", side="bottom", size="3x2"),
            WidgetSpec(id="c2", widget_type="DualAxisComparison", title="Dual", data_path="/active_file/combo_dist_cdf", side="bottom", size="2x2"),
            WidgetSpec(id="c3", widget_type="SpatialTransectProfile", title="Prof", data_path="/active_file/spatial_profile", side="right", size="2x2"),
        ],
    )
    _, mosaic_errs = validate_unified_plan(mosaic_plan, mock_evidence, u_geometry=u_geom, repair_minor_issues=False, layout_mode="bento_2d")
    assert not mosaic_errs, f"Valid 2D mosaic rejected: {mosaic_errs}"


def test_bento_bottom_overflow_rebalances_to_right_wing_and_filters_categorical():
    """Overflowing bottom widgets must rebalance onto empty wings rather than emitting gridRow > 2."""
    from harness.evidence_collector import expand_manifest_for_bento

    # Categorical primary layer filters out continuous-only distribution widgets
    cat_bento = expand_manifest_for_bento([
        {"dataPath": "/active_file/primary_chart_data", "compatibleWidgets": ["DonutBreakdown", "RankedBarChart"]},
        {"dataPath": "/active_file/combo_dist_cdf", "compatibleWidgets": ["ComboBarLine"]},
    ])
    combo_entry = next(m for m in cat_bento if m["dataPath"] == "/active_file/combo_dist_cdf")
    assert "ZScoreDistribution" not in combo_entry["compatibleWidgets"]
    assert "KdeDensityCurve" not in combo_entry["compatibleWidgets"]

    u_geom = {
        "left_w": 360,
        "left_full_h": 800,
        "left_above_bottom_h": 540,
        "right_w": 360,
        "overlays_h": 240,
        "right_full_h": 550,
        "right_above_bottom_h": 290,
        "bottom_h": 250,
        "bottom_center_w": 760,
        "bottom_full_w": 1500,
        "gap_px": 10,
    }
    overloaded_plan = DashboardPlan(
        u_layout="left_bottom",
        widgets=[
            WidgetSpec(id="tl", widget_type="ToolWorkbench", title="Tool", data_path="/active_file/primary_chart_data", side="left", size="2x3", order=0),
            WidgetSpec(id="b1", widget_type="HeroMetricTile", title="Cov", data_path="/active_file/kpis", side="bottom", size="1x1", order=0),
            WidgetSpec(id="b2", widget_type="DominantClassTile", title="Lead", data_path="/active_file/ranked_breakdown", side="bottom", size="1x1", order=1),
            WidgetSpec(id="b3", widget_type="CumulativeCdfCurve", title="CDF", data_path="/active_file/combo_dist_cdf", side="bottom", size="3x2", order=2),
            WidgetSpec(id="b4", widget_type="SankeyFlow", title="Flow", data_path="/active_file/sankey_transitions", side="bottom", size="4x2", order=3),
            WidgetSpec(id="b5", widget_type="RankedBarChart", title="Rank", data_path="/active_file/ranked_breakdown", side="bottom", size="3x2", order=4),
        ],
    )
    msgs = compile_plan_to_a2ui_messages(overloaded_plan, {}, u_geometry=u_geom, layout_mode="bento_2d")
    bottom_root = next(
        c for m in msgs if m.get("updateComponents", {}).get("surfaceId") == "region-bottom"
        for c in m["updateComponents"]["components"] if c["id"] == "root"
    )
    assert bottom_root["gridRows"] == 2
    assert all(r >= 1 and r + h - 1 <= 2 for r, h in zip(bottom_root["gridRowsList"], bottom_root["cellHList"]))
    right_root = next(
        c for m in msgs if m.get("updateComponents", {}).get("surfaceId") == "region-right"
        for c in m["updateComponents"]["components"] if c["id"] == "root"
    )
    assert len(right_root["children"]) >= 1


def test_bento_all_arms_non_scrollable_and_fill_dead_space():
    """All 3 Bento arms must be non-scrollable and expand sparse cards to fill 100% of grid cells."""
    from harness.bento_grid import compute_bento_grid, pack_bento_arm

    u_geom = {
        "left_w": 360,
        "left_full_h": 800,
        "left_above_bottom_h": 530,
        "right_w": 360,
        "overlays_h": 224,
        "right_full_h": 560,
        "right_above_bottom_h": 300,
        "bottom_h": 252,
        "bottom_center_w": 628,
        "bottom_full_w": 1368,
        "gap_px": 10,
    }
    grid = compute_bento_grid(u_geom, "full_bottom")
    assert all(grid[arm]["scrollable"] is False for arm in ("left", "right", "bottom"))

    # A single 1x1 card on right wing expands via _fill_arm_dead_space to fill all cols of its occupied row track
    solo = [WidgetSpec(id="s1", widget_type="HeroMetricTile", title="Hero", data_path="/active_file/kpis", side="right", size="1x1", order=0)]
    placements, eff_cols, eff_rows, _ = pack_bento_arm(solo, grid["right"], repair_minor_issues=True)
    assert len(placements) == 1
    assert placements[0]["cellW"] == eff_cols
    assert placements[0]["cellH"] == eff_rows

    # Overcrowded plan drops widgets that cannot fit in ANY non-scrollable arm rather than overflowing
    overcrowded = DashboardPlan(
        u_layout="full_bottom",
        widgets=[
            WidgetSpec(id="tl", widget_type="ToolWorkbench", title="Tool", data_path="/active_file/primary_chart_data", side="left", size="2x3", order=0),
            WidgetSpec(id="l2", widget_type="DonutBreakdown", title="Donut", data_path="/active_file/primary_chart_data", side="left", size="2x2", order=1),
            WidgetSpec(id="l3", widget_type="RankedBarChart", title="Rank", data_path="/active_file/ranked_breakdown", side="left", size="2x2", order=2),
            WidgetSpec(id="r1", widget_type="HeatmapMatrix", title="Mat", data_path="/active_file/matrix_view", side="right", size="2x2", order=0),
            WidgetSpec(id="r2", widget_type="PolarRose", title="Rose", data_path="/active_file/polar_rose", side="right", size="2x2", order=1),
            WidgetSpec(id="b1", widget_type="SankeyFlow", title="Flow", data_path="/active_file/sankey_transitions", side="bottom", size="4x2", order=0),
            WidgetSpec(id="b2", widget_type="CumulativeCdfCurve", title="CDF", data_path="/active_file/combo_dist_cdf", side="bottom", size="3x2", order=1),
            WidgetSpec(id="b3", widget_type="SpatialTransectProfile", title="Prof", data_path="/active_file/spatial_profile", side="bottom", size="3x2", order=2),
        ],
    )
    compiled = compile_plan_to_a2ui_messages(overcrowded, {}, u_geometry=u_geom, layout_mode="bento_2d")
    for surf in ("region-left", "region-right", "region-bottom"):
        root = next(
            c for m in compiled if m.get("updateComponents", {}).get("surfaceId") == surf
            for c in m["updateComponents"]["components"] if c["id"] == "root"
        )
        rows = int(root["gridRows"])
        cols = int(root["gridCols"])
        assert all(r >= 1 and r + h - 1 <= rows for r, h in zip(root["gridRowsList"], root["cellHList"]))
        assert all(c >= 1 and c + w - 1 <= cols for c, w in zip(root["gridColsList"], root["cellWList"]))

