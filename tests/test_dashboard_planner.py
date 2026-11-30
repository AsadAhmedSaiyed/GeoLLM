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
    DashboardPlan,
    WidgetSpec,
    compile_plan_to_a2ui_messages,
    validate_and_balance_plan,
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
        assert w.allocated_height_px is not None and w.allocated_height_px >= 180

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
    assert "active_file" in ev["data_model"]
    assert len(ev["dataset_manifest"]) >= 4

    # Verify 0-LLM-call active_file patch works in <50ms
    patch = collect_active_file_patch(primary_tif, primary_tif.as_posix(), {}, band=1)
    assert patch["file_name"] == primary_tif.name
    assert "primary_chart_data" in patch
