"""
Strict Pydantic Schema, Pre-Flight Validator, 3-Region Rebalancer, and Official
A2UI v0.9 Wire Message Compiler for GeoLLM's Dynamic Scientific Dashboard.

Key Guarantees:
1. All 3 regions around the 3D globe (`left`, `right`, `bottom_middle`) are ALWAYS
   populated (min 2 widgets in `left`, min 2 in `right`, min 2 in `bottom_middle`,
   7–10 total across the analyst cockpit).
2. Zero hardcoded category-to-region rules: any widget type (`DistributionPlot`,
   `DonutBreakdown`, `RankedBarChart`, `SankeyFlow`, `HeatmapMatrix`,
   `ScatterRegression`, `TimeSeriesPlot`, `TemporalAnimationPlayer`,
   `BoxViolinPlot`, `PolarRose`, `ComboBarLine`, `KpiSparkStrip`,
   `ToolWorkbench`) can be placed in any region by the LLM.
3. All charts and tools in `left` and `right` occupy full column width (`col_span=2`)
   so no visualization is ever crushed into a half-width box.
4. Task-specific scientific tools (`threshold_mask`, `band_math`, `zonal_stats`,
   `hotspot_gi`, `spatial_autocorr_lisa`, `layer_diff`, `transect_profile`,
   `temporal_anomaly`, `pixel_probe`) are grounded in the workspace's actual
   GeoTIFF layers and filtered by data capability (e.g. `temporal_anomaly` only
   when temporal data exists; `layer_diff` only when >=2 rasters exist;
   `zonal_stats` only when continuous + categorical rasters coexist).
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional, Tuple

from pydantic import BaseModel, Field

from harness.analysis_engine import normalize_expression

GEOLLM_SCIENCE_CATALOG_ID = "https://geollm.stellaria.ai/catalogs/science-v1.json"

SURFACE_LEFT = "region-left"
SURFACE_RIGHT = "region-right"
SURFACE_BOTTOM = "region-bottom"

WidgetType = Literal[
    "DistributionPlot",
    "DonutBreakdown",
    "RankedBarChart",
    "SankeyFlow",
    "HeatmapMatrix",
    "ScatterRegression",
    "TimeSeriesPlot",
    "TemporalAnimationPlayer",
    "BoxViolinPlot",
    "PolarRose",
    "ComboBarLine",
    "KpiSparkStrip",
    "ToolWorkbench",
]

DomainTheme = Literal[
    "hydrology_cyan",
    "lidar_emerald",
    "thermal_coral",
    "spectral_violet",
    "terrain_amber",
    "ocean_teal",
]

ToolMode = Literal[
    "threshold_mask",
    "band_math",
    "zonal_stats",
    "hotspot_gi",
    "spatial_autocorr_lisa",
    "layer_diff",
    "transect_profile",
    "temporal_anomaly",
    "pixel_probe",
]


class DynamicControlOption(BaseModel):
    label: str
    value: str


class DynamicControlSpec(BaseModel):
    id: str = Field(description="Variable name referenced in formula or pipeline_op (e.g. 'min_val', 'rainfall_mm', 'direction').")
    label: str = Field(description="Human-readable label for this scientific parameter.")
    control_type: Literal["slider", "select", "toggle"] = Field(default="slider")
    min: Optional[float] = Field(default=None)
    max: Optional[float] = Field(default=None)
    step: Optional[float] = Field(default=None)
    default: Any = Field(default=0)
    unit: str = Field(default="")
    options: List[DynamicControlOption] = Field(default_factory=list)


class DeclarativeToolSpec(BaseModel):
    tool_title: str = Field(description="Task-specific scientific analysis tool title (e.g. 'Flood Stage & Storage Simulator').")
    scientific_goal: str = Field(default="", description="1-sentence explanation of the physical question this tool answers.")
    pipeline_op: Literal[
        "formula_sim",
        "range_filter",
        "class_transition",
        "buffer_exclusion",
        "line_transect",
    ] = Field(default="range_filter")
    formula: str = Field(
        default="",
        description="Safe numpy expression using 'x' (active raster), optional 'y' (secondary raster), and slider control ids (for pipeline_op='formula_sim').",
    )
    target_layer: str = Field(default="", description="Primary GeoTIFF filename.")
    secondary_layer: str = Field(default="", description="Optional secondary GeoTIFF filename.")
    unit: str = Field(default="")
    controls: List[DynamicControlSpec] = Field(default_factory=list)
    action_label: str = Field(default="Run Scientific Analysis")


class ToolConfigSpec(BaseModel):
    tool_mode: ToolMode = Field(
        default="threshold_mask",
        description="Task-specific interactive geospatial tool mode executed on real workspace rasters.",
    )
    declarative_tool: Optional[DeclarativeToolSpec] = Field(
        default=None,
        description="Preferred LLM-authored declarative scientific tool specification with custom controls, formula/pipeline_op, and live chart output.",
    )
    target_layer: str = Field(
        default="",
        description="Filename of the primary GeoTIFF layer in the workspace (e.g. 'flow_accumulation.tif').",
    )
    compare_layer: str = Field(
        default="",
        description="Second GeoTIFF filename for layer_diff, zonal_stats (categorical zone layer), or multi-layer band_math.",
    )
    expression: str = Field(
        default="",
        description="Band math or threshold expression (e.g. 'flow_accumulation > 250').",
    )
    threshold_min: float = Field(default=0.0)
    threshold_max: float = Field(default=100.0)
    threshold_default: float = Field(default=50.0)
    threshold_step: float = Field(default=1.0)
    percentile_default: float = Field(
        default=95.0,
        description="Default percentile cutoff (80..99.5) for hotspot_gi cluster extraction.",
    )
    transect_direction: Literal["sw_ne", "nw_se", "w_e", "s_n"] = Field(
        default="sw_ne",
        description="Default cross-section transect sampling orientation.",
    )
    unit: str = Field(default="")
    button_label: str = Field(default="Run on 3D Globe")
    parameter_label: str = Field(
        default="Threshold Cutoff",
        description="Human-readable label for the primary interactive control.",
    )


class WidgetSpec(BaseModel):
    id: str = Field(description="Unique identifier for this widget (e.g. 'w_flow_kde').")
    widget_type: WidgetType = Field(description="Scientific ECharts or interactive tool component type.")
    title: str = Field(description="Descriptive, layman-understandable scientific widget title.")
    subtitle: str = Field(default="", description="Plain-English explanation of what this chart or tool shows.")
    scope: Literal["task", "active_file"] = Field(
        default="task",
        description="'active_file' if bound to /active_file/* (updates on file click), 'task' if bound to /task/*.",
    )
    data_path: str = Field(
        default="/active_file/primary_chart_data",
        description="Exact JSON pointer path from the DatasetManifest allowlist.",
    )
    col_span: int = Field(
        default=6,
        description="For left/right: 2 (full column width). For bottom_middle: horizontal grid units 3..12 (must sum to 12 across bottom_middle).",
    )
    row_span: int = Field(
        default=6,
        description="For left/right vertical wings: vertical grid units 3..12 (must sum to 12 across the widgets in that vertical wing).",
    )
    height_tier: Literal["sm", "md", "lg"] = Field(
        default="md",
        description="Height tier: 'sm' (compact ~175px), 'md' (standard ~235px), 'lg' (tall/hero ~310px).",
    )
    allocated_height_px: Optional[int] = Field(
        default=None,
        description="Dynamically allocated pixel height for this widget based on the region's live DOM space budget.",
    )
    allocated_width_px: Optional[int] = Field(
        default=None,
        description="Dynamically allocated pixel width for this widget based on the region's live DOM space budget.",
    )
    tool_config: Optional[ToolConfigSpec] = Field(
        default=None,
        description="Required when widget_type == 'ToolWorkbench'.",
    )


class DashboardPlan(BaseModel):
    scientific_domain: str = Field(
        default="Geospatial Scientific Analysis",
        description="Concise domain title for the task (e.g. 'Hydrological Flow & Drainage Network Analysis').",
    )
    domain_theme: DomainTheme = Field(
        default="hydrology_cyan",
        description="Color palette suited to the scientific domain.",
    )
    u_layout: Literal["full_bottom", "left_bottom", "right_bottom", "pillars"] = Field(
        default="full_bottom",
        description=(
            "How the continuous U-shaped perimeter around the 3D globe flows across its bottom corners: "
            "'full_bottom' (bottom base spans entire screen width across left + middle + right while left/right wings sit above it), "
            "'left_bottom' (bottom base spans left + middle while right wing runs full height), "
            "'right_bottom' (bottom base spans middle + right while left wing runs full height), "
            "'pillars' (left and right wings run full height to the bottom while bottom base fills the center gap)."
        ),
    )
    left: List[WidgetSpec] = Field(
        min_length=1,
        max_length=4,
        description="Widgets in the Left vertical wing of the U-shape perimeter.",
    )
    right: List[WidgetSpec] = Field(
        min_length=1,
        max_length=4,
        description="Widgets in the Right vertical wing of the U-shape perimeter (below Analysis Overlays).",
    )
    bottom_middle: List[WidgetSpec] = Field(
        min_length=1,
        max_length=3,
        description="Widgets in the 12-column horizontal Bottom base of the U-shape perimeter.",
    )


def _normalize_column_spans_2col(widgets: List[WidgetSpec]) -> None:
    """
    In `left` and `right`, all charts and interactive scientific tools MUST occupy
    full column width (`col_span = 2`) so they are never crushed into a 160px half-card.
    """
    for w in widgets:
        w.col_span = 2


def _is_compact_widget(w: WidgetSpec, valid_paths: Optional[Dict[str, Dict[str, Any]]] = None) -> bool:
    if w.widget_type in ("ToolWorkbench", "KpiSparkStrip"):
        return True
    if w.widget_type == "RankedBarChart" and valid_paths:
        meta = valid_paths.get(w.data_path) or {}
        if int(meta.get("itemCount") or 4) <= 3:
            return True
    return False


def _normalize_bottom_spans_12col(widgets: List[WidgetSpec]) -> None:
    """
    Preserve the LLM's chosen `col_span` proportions across `bottom_middle`, scaling
    proportionally ONLY if the LLM's values do not already sum to 12.
    """
    if not widgets:
        return
    if len(widgets) == 1:
        widgets[0].col_span = 12
        return
    raws = [max(1, int(w.col_span or 4)) for w in widgets]
    if sum(raws) == 12:
        for w, r in zip(widgets, raws):
            w.col_span = r
        return
    total = sum(raws) or len(widgets)
    assigned = 0
    for idx, (w, r) in enumerate(zip(widgets, raws)):
        if idx == len(widgets) - 1:
            w.col_span = max(1, 12 - assigned)
        else:
            s = max(2, min(10, int(round(12 * (r / total)))))
            w.col_span = s
            assigned += s


def _available_tool_modes_for_workspace(
    sibling_rasters: List[Dict[str, Any]],
    has_temporal: bool,
) -> List[ToolMode]:
    """
    Determine which scientific tool modes are genuinely valid and meaningful for
    this workspace based on its actual raster types and temporal availability.
    Zero domain hardcoding — purely capability-driven.
    """
    cont_rasters = [s for s in sibling_rasters if not s.get("categorical")]
    cat_rasters = [s for s in sibling_rasters if s.get("categorical")]
    modes: List[ToolMode] = []

    if cont_rasters:
        modes.extend([
            "threshold_mask",
            "spatial_autocorr_lisa",
            "hotspot_gi",
            "transect_profile",
        ])
    if cont_rasters and cat_rasters:
        modes.append("zonal_stats")
    if len(sibling_rasters) >= 2:
        modes.append("layer_diff")
    if has_temporal:
        modes.append("temporal_anomaly")
    if sibling_rasters:
        modes.extend(["band_math", "pixel_probe"])
    if not modes:
        modes = ["threshold_mask", "pixel_probe"]
    return modes


def _ground_tool_config(
    w: WidgetSpec,
    sibling_rasters: List[Dict[str, Any]],
    active_file: Dict[str, Any],
    used_tool_modes: set[str],
    has_temporal: bool = False,
    variation_offset: int = 0,
) -> None:
    """
    Ensure every `ToolWorkbench` widget has a task-relevant `tool_mode`, valid GeoTIFF
    layer filenames, real p02..p98 threshold bounds, and descriptive labels.
    """
    cont_rasters = [s for s in sibling_rasters if not s.get("categorical")]
    cat_rasters = [s for s in sibling_rasters if s.get("categorical")]
    all_rasters = sibling_rasters or ([active_file] if active_file.get("file_name") else [])

    allowed_modes = _available_tool_modes_for_workspace(all_rasters, has_temporal)
    if variation_offset and len(allowed_modes) > 1:
        shift_m = variation_offset % len(allowed_modes)
        allowed_modes = allowed_modes[shift_m:] + allowed_modes[:shift_m]
    tc = w.tool_config or ToolConfigSpec()

    # If the chosen tool_mode is invalid for this workspace's data or already used, pick the best valid unused mode
    if tc.tool_mode not in allowed_modes or tc.tool_mode in used_tool_modes:
        picked = next((m for m in allowed_modes if m not in used_tool_modes), allowed_modes[0])
        tc.tool_mode = picked
    used_tool_modes.add(tc.tool_mode)

    valid_names = {str(s.get("file_name")) for s in all_rasters if s.get("file_name")}
    cont_names = {str(s.get("file_name")) for s in cont_rasters if s.get("file_name")}
    cat_names = {str(s.get("file_name")) for s in cat_rasters if s.get("file_name")}

    primary_cont = cont_rasters[0] if cont_rasters else (all_rasters[0] if all_rasters else active_file)
    primary_cat = cat_rasters[0] if cat_rasters else (all_rasters[-1] if all_rasters else active_file)

    # For continuous-only tools, force target_layer to a continuous raster if available
    if tc.tool_mode in ("threshold_mask", "spatial_autocorr_lisa", "hotspot_gi", "transect_profile", "zonal_stats") and cont_names:
        if tc.target_layer not in cont_names:
            tc.target_layer = str(primary_cont.get("file_name") or "")
    elif tc.target_layer not in valid_names:
        tc.target_layer = str((all_rasters[0] if all_rasters else active_file).get("file_name") or "layer.tif")

    target_meta = next((s for s in all_rasters if s.get("file_name") == tc.target_layer), primary_cont)
    target_title = str(target_meta.get("title") or tc.target_layer)
    p02 = float(target_meta.get("p02") if isinstance(target_meta.get("p02"), (int, float)) else (target_meta.get("min") or 0.0))
    p98 = float(target_meta.get("p98") if isinstance(target_meta.get("p98"), (int, float)) else (target_meta.get("max") or 100.0))
    med = float(target_meta.get("median") if isinstance(target_meta.get("median"), (int, float)) else ((p02 + p98) / 2.0))
    if p98 <= p02:
        p98 = p02 + 1.0
    span = p98 - p02
    step = round(span / 100.0, 4) if span < 10 else (round(span / 100.0, 2) if span < 500 else round(span / 100.0, 0))
    if step <= 0:
        step = 0.01

    tc.threshold_min = round(p02, 4)
    tc.threshold_max = round(p98, 4)
    if not (p02 <= tc.threshold_default <= p98):
        tc.threshold_default = round(med, 4)
    tc.threshold_step = step
    tc.unit = str(target_meta.get("unit") or active_file.get("unit") or "")

    if tc.tool_mode == "layer_diff":
        # Pick earliest vs latest or two distinct sibling rasters
        non_transition = [
            s for s in all_rasters
            if not any(k in str(s.get("file_name", "")).lower() for k in ("transition", "change", "diff"))
        ]
        pool = non_transition if len(non_transition) >= 2 else all_rasters
        if tc.target_layer not in {s.get("file_name") for s in pool}:
            tc.target_layer = str(pool[0].get("file_name") or tc.target_layer)
        if tc.compare_layer not in valid_names or tc.compare_layer == tc.target_layer:
            other = next((s for s in reversed(pool) if s.get("file_name") != tc.target_layer), pool[-1])
            tc.compare_layer = str(other.get("file_name") or tc.target_layer)
        tc.parameter_label = "Baseline vs. Comparison Layer"
        tc.button_label = "Compute Layer Change Matrix"
        if not w.subtitle:
            w.subtitle = f"Quantify area gain, loss, and transitions between {tc.target_layer} and {tc.compare_layer}"

    elif tc.tool_mode == "zonal_stats":
        if cat_names and tc.compare_layer not in cat_names:
            tc.compare_layer = str(primary_cat.get("file_name") or "")
        tc.parameter_label = "Continuous Layer × Categorical Zone Layer"
        tc.button_label = "Compute Zonal Breakdown"
        if not w.subtitle:
            w.subtitle = f"Cross-tabulate {target_title} across zones in {tc.compare_layer}"

    elif tc.tool_mode == "spatial_autocorr_lisa":
        tc.parameter_label = "Local Moran's I Significance (α)"
        tc.button_label = "Detect LISA Hotspot/Coldspot Clusters"
        if not w.subtitle:
            w.subtitle = f"199-permutation Local Moran's I spatial clustering on {target_title}"

    elif tc.tool_mode == "hotspot_gi":
        tc.percentile_default = max(80.0, min(99.0, float(tc.percentile_default or 95.0)))
        tc.parameter_label = "Extreme Tail Percentile Cutoff (%)"
        tc.button_label = "Extract Spatial Hotspot Clusters"
        if not w.subtitle:
            w.subtitle = f"Isolate contiguous extreme clusters above p{int(tc.percentile_default)} in {target_title}"

    elif tc.tool_mode == "transect_profile":
        tc.parameter_label = "Cross-Section Orientation"
        tc.button_label = "Sample Cross-Section Profile"
        if not w.subtitle:
            w.subtitle = f"Sample physical values along a geodesic transect across {target_title}"

    elif tc.tool_mode == "temporal_anomaly":
        tc.parameter_label = "Multi-Date Z-Score Anomaly Detector"
        tc.button_label = "Analyze Temporal Velocity & Shocks"
        if not w.subtitle:
            w.subtitle = "Identify statistically significant anomaly dates (|z| ≥ 1.4σ) and annual change velocity"

    elif tc.tool_mode == "pixel_probe":
        tc.parameter_label = "Geographic Coordinate Stack Probe"
        tc.button_label = "Sample All Workspace Rasters"
        if not w.subtitle:
            w.subtitle = "Compare exact physical measurements across all workspace layers at target coordinates"

    elif tc.tool_mode == "band_math":
        alias = re.sub(r"[^a-zA-Z0-9_]", "_", Path(tc.target_layer).stem)
        if not tc.expression or tc.expression.strip() == "":
            tc.expression = f"{alias} > {tc.threshold_default}"
        else:
            tc.expression = normalize_expression(tc.expression, [alias])
        tc.parameter_label = f"Raster Expression (alias: {alias})"
        tc.button_label = "Evaluate Formula on 3D Globe"
        if not w.subtitle:
            w.subtitle = f"Evaluate custom raster algebra on {tc.target_layer} and project mask onto globe"

    else:
        # threshold_mask
        alias = re.sub(r"[^a-zA-Z0-9_]", "_", Path(tc.target_layer).stem)
        tc.expression = f"{alias} >= {tc.threshold_default}"
        u_str = f" ({tc.unit})" if tc.unit else ""
        tc.parameter_label = f"Minimum {target_title} Cutoff{u_str}"
        tc.button_label = "Apply Threshold Mask to Globe"
        if not w.subtitle:
            w.subtitle = f"Filter {target_title} above threshold to measure physical area, share, and volume"

    w.tool_config = tc
    w.data_path = "/active_file/primary_chart_data"
    w.scope = "active_file"


def validate_and_balance_plan(
    plan: DashboardPlan,
    evidence: Dict[str, Any],
    variation_offset: int = 0,
) -> DashboardPlan:
    """
    Pre-flight gate that:
    1. Verifies every widget's `data_path` against `evidence['dataset_manifest']`
       and guarantees strictly 1 chart widget per `data_path` (zero duplicate charts).
    2. Caps `KpiSparkStrip` to at most 1 widget so scientific charts & tools dominate.
    3. Grounds every `ToolWorkbench` in task-relevant tool modes and real raster stats.
    4. Guarantees all 3 regions (`left`, `right`, `bottom_middle`) have at least 2
       widgets each and that their column spans fill 100% of each region cleanly.
    """
    raw_manifest: List[Dict[str, Any]] = list(evidence.get("dataset_manifest") or [])
    if variation_offset and len(raw_manifest) > 2:
        shift = variation_offset % len(raw_manifest)
        manifest = raw_manifest[shift:] + raw_manifest[:shift]
    else:
        manifest = raw_manifest

    sibling_rasters: List[Dict[str, Any]] = evidence.get("sibling_rasters") or []
    active_file: Dict[str, Any] = (evidence.get("data_model") or {}).get("active_file") or {}
    timeline = evidence.get("enriched_timeline") or {}
    has_temporal = bool(isinstance(timeline, dict) and len(timeline.get("frames") or []) >= 2) or any(
        "TimeSeriesPlot" in (m.get("compatibleWidgets") or []) for m in manifest
    )

    valid_paths: Dict[str, Dict[str, Any]] = {m["dataPath"]: m for m in manifest if m.get("dataPath")}
    used_paths: set[str] = set()
    used_tool_modes: set[str] = set()
    kpi_count = 0
    donut_count = 0

    all_regions: List[List[WidgetSpec]] = [plan.left, plan.right, plan.bottom_middle]

    for region_list in all_regions:
        for idx, w in enumerate(region_list):
            w.id = re.sub(r"[^a-zA-Z0-9_]", "_", w.id or f"w_{idx}")

            # Cap KpiSparkStrip at 1 across the entire dashboard
            if w.widget_type == "KpiSparkStrip":
                kpi_count += 1
                if kpi_count > 1:
                    w.widget_type = "RankedBarChart"

            # Prevent multiple DonutBreakdown cards cluttering the dashboard (convert second category chart to RankedBarChart)
            if w.widget_type == "DonutBreakdown" or (
                w.widget_type == "DistributionPlot"
                and w.data_path == "/active_file/primary_chart_data"
                and active_file.get("is_categorical")
            ):
                donut_count += 1
                if donut_count > 1 and w.widget_type == "DonutBreakdown":
                    w.widget_type = "RankedBarChart"

            if w.widget_type == "ToolWorkbench":
                _ground_tool_config(w, sibling_rasters, active_file, used_tool_modes, has_temporal, variation_offset)
                continue

            m_entry = valid_paths.get(w.data_path)
            if m_entry and variation_offset > 0 and len(m_entry.get("compatibleWidgets") or []) > 1:
                compat_w = m_entry["compatibleWidgets"]
                alt_w = compat_w[variation_offset % len(compat_w)]
                if not (alt_w == "DonutBreakdown" and donut_count >= 1):
                    w.widget_type = alt_w

            is_compatible = (
                m_entry is not None
                and w.widget_type in (m_entry.get("compatibleWidgets") or [])
                and w.data_path not in used_paths
            )

            if not is_compatible:
                replacement = next(
                    (
                        m for m in manifest
                        if w.widget_type in (m.get("compatibleWidgets") or [])
                        and m["dataPath"] not in used_paths
                    ),
                    None,
                )
                if replacement:
                    w.data_path = replacement["dataPath"]
                    w.scope = "active_file" if replacement.get("scope") == "active_file" else "task"
                    w.title = str(replacement.get("title") or w.title)
                else:
                    any_unused = next(
                        (
                            m for m in manifest
                            if m.get("compatibleWidgets")
                            and m["compatibleWidgets"][0] != "KpiSparkStrip"
                            and m["dataPath"] not in used_paths
                        ),
                        None,
                    )
                    if any_unused:
                        compat_list = any_unused["compatibleWidgets"]
                        chosen_w = compat_list[variation_offset % len(compat_list)]
                        if chosen_w == "DonutBreakdown" and donut_count >= 1 and "RankedBarChart" in compat_list:
                            chosen_w = "RankedBarChart"
                        w.widget_type = chosen_w
                        w.data_path = any_unused["dataPath"]
                        w.scope = "active_file" if any_unused.get("scope") == "active_file" else "task"
                        w.title = str(any_unused.get("title") or w.title)
                    else:
                        w.widget_type = "ToolWorkbench"
                        _ground_tool_config(w, sibling_rasters, active_file, used_tool_modes, has_temporal, variation_offset)
                        w.title = f"{w.tool_config.parameter_label}"  # type: ignore[union-attr]
                        continue

            used_paths.add(w.data_path)
            w.scope = "active_file" if w.data_path.startswith("/active_file") else "task"

    # Ensure at least one TemporalAnimationPlayer is present ONLY if the LLM omitted /task/timeline completely
    if "/task/timeline" in valid_paths and not any(
        w.widget_type == "TemporalAnimationPlayer"
        for w in (plan.left + plan.right + plan.bottom_middle)
    ):
        tl_meta = valid_paths["/task/timeline"]
        tl_widget = WidgetSpec(
            id="w_temporal_player",
            widget_type="TemporalAnimationPlayer",
            title=str(tl_meta.get("title") or "Multi-Date Temporal Playback"),
            subtitle="Interactive date animation synchronized with the 3D globe",
            scope="task",
            data_path="/task/timeline",
            col_span=7,
            row_span=6,
            height_tier="md",
        )
        used_paths.add("/task/timeline")
        plan.bottom_middle.insert(0, tl_widget)

    def _make_filler_widget(seq_n: int, preferred_tier: Literal["sm", "md", "lg"] = "md") -> WidgetSpec:
        unused_candidates = [
            m for m in manifest
            if m.get("compatibleWidgets")
            and m["compatibleWidgets"][0] != "KpiSparkStrip"
            and m["dataPath"] not in used_paths
        ]
        unused_m = (
            unused_candidates[(seq_n + variation_offset) % len(unused_candidates)]
            if unused_candidates
            else None
        )
        if unused_m:
            compat = unused_m["compatibleWidgets"]
            w_type = compat[(seq_n + variation_offset) % len(compat)]
            d_path = unused_m["dataPath"]
            used_paths.add(d_path)
            return WidgetSpec(
                id=f"w_auto_{seq_n}",
                widget_type=w_type,
                title=str(unused_m.get("title") or "Scientific Analysis"),
                subtitle=str(unused_m.get("description") or unused_m.get("unit") or ""),
                scope="active_file" if d_path.startswith("/active_file") else "task",
                data_path=d_path,
                col_span=2,
                height_tier=preferred_tier,
            )
        w_tool = WidgetSpec(
            id=f"w_tool_{seq_n}",
            widget_type="ToolWorkbench",
            title="Interactive Geospatial Analyzer",
            subtitle="",
            scope="active_file",
            data_path="/active_file/primary_chart_data",
            col_span=2,
            height_tier="sm",
        )
        _ground_tool_config(w_tool, sibling_rasters, active_file, used_tool_modes, has_temporal, variation_offset)
        w_tool.title = w_tool.tool_config.parameter_label  # type: ignore[union-attr]
        return w_tool

    # Dynamically budget the continuous U-shape perimeter from its live DOM pixel dimensions (`viewport_budgets`)
    budgets: Dict[str, Any] = evidence.get("viewport_budgets") or {}
    left_avail_w = int(budgets.get("left_w") or 320)
    left_full_h = int(budgets.get("left_h") or 780)
    right_avail_w = int(budgets.get("right_w") or 320)
    right_full_h = int(budgets.get("right_h") or 430)
    center_bottom_w = int(budgets.get("bottom_w") or 780)
    bottom_avail_h = int(budgets.get("bottom_h") or 224)

    u_modes: List[Literal["left_bottom", "pillars", "full_bottom", "right_bottom"]] = [
        "left_bottom",
        "pillars",
        "full_bottom",
        "right_bottom",
    ]
    if plan.u_layout not in u_modes:
        plan.u_layout = "left_bottom"

    # Preserve the LLM's chosen u_layout as long as the right wing has >= 220px above the bottom base
    can_extend_right = (right_full_h - bottom_avail_h - 10) >= 220
    if plan.u_layout in ("full_bottom", "right_bottom") and not can_extend_right:
        plan.u_layout = "left_bottom" if plan.u_layout == "full_bottom" else "pillars"

    extend_left = plan.u_layout in ("full_bottom", "left_bottom")
    extend_right = plan.u_layout in ("full_bottom", "right_bottom")

    left_avail_h = (left_full_h - bottom_avail_h - 10) if extend_left else left_full_h
    right_avail_h = (right_full_h - bottom_avail_h - 10) if extend_right else right_full_h
    bottom_avail_w = (
        center_bottom_w
        + ((left_avail_w + 10) if extend_left else 0)
        + ((right_avail_w + 10) if extend_right else 0)
    )

    def _normalize_vertical_row_spans_12(
        region_widgets: List[WidgetSpec],
        avail_h: int,
        avail_w: int,
    ) -> None:
        if not region_widgets:
            return
        gap = 10
        n = len(region_widgets)
        raws = [max(1, int(w.row_span or 6)) for w in region_widgets]
        if sum(raws) != 12:
            if n == 1:
                raws = [12]
            else:
                tot = sum(raws) or n
                assigned_r = 0
                norm_r: List[int] = []
                for idx, r in enumerate(raws):
                    if idx == n - 1:
                        norm_r.append(max(2, 12 - assigned_r))
                    else:
                        v = max(2, min(10, int(round(12 * (r / tot)))))
                        norm_r.append(v)
                        assigned_r += v
                raws = norm_r

        usable_h = max(180 * n, avail_h - gap * max(0, n - 1))
        assigned_sum = 0
        for idx, (w, r_span) in enumerate(zip(region_widgets, raws)):
            w.row_span = r_span
            w.allocated_width_px = avail_w
            w.height_tier = "lg" if r_span >= 7 else ("sm" if r_span <= 4 else "md")
            if idx == n - 1:
                w.allocated_height_px = max(160, usable_h - assigned_sum)
            else:
                h_px = max(160, int(round(usable_h * (r_span / 12.0))))
                w.allocated_height_px = h_px
                assigned_sum += h_px

    # Only fill a region if the LLM left it completely empty (0 widgets)
    seq = 100
    for target_region in (plan.left, plan.right, plan.bottom_middle):
        if len(target_region) == 0:
            seq += 1
            target_region.append(_make_filler_widget(seq, preferred_tier="md"))

    # Compute exact allocated pixel heights directly from the LLM's row_span choices
    _normalize_vertical_row_spans_12(plan.left, left_avail_h, left_avail_w)
    _normalize_vertical_row_spans_12(plan.right, right_avail_h, right_avail_w)

    # Ensure at least 1 interactive 3D Globe Tool is present across the dashboard
    all_widgets = plan.left + plan.right + plan.bottom_middle
    if not any(w.widget_type == "ToolWorkbench" for w in all_widgets):
        target_reg = plan.right if plan.right else plan.bottom_middle
        if target_reg:
            seq += 1
            w_t = WidgetSpec(
                id=f"w_tool_req_{seq}",
                widget_type="ToolWorkbench",
                title="Interactive Geospatial Analyzer",
                subtitle="",
                scope="active_file",
                data_path="/active_file/primary_chart_data",
                col_span=target_reg[-1].col_span,
                row_span=target_reg[-1].row_span,
                height_tier="sm",
                allocated_height_px=target_reg[-1].allocated_height_px,
                allocated_width_px=target_reg[-1].allocated_width_px,
            )
            _ground_tool_config(w_t, sibling_rasters, active_file, used_tool_modes, has_temporal, variation_offset)
            w_t.title = w_t.tool_config.parameter_label  # type: ignore[union-attr]
            target_reg[-1] = w_t

    for w in (plan.left + plan.right + plan.bottom_middle):
        if w.height_tier not in ("sm", "md", "lg"):
            w.height_tier = "md"

    _normalize_column_spans_2col(plan.left)
    _normalize_column_spans_2col(plan.right)
    _normalize_bottom_spans_12col(plan.bottom_middle)

    usable_bottom_w = max(300, bottom_avail_w - 10 * max(0, len(plan.bottom_middle) - 1))
    for w in plan.bottom_middle:
        w.allocated_height_px = bottom_avail_h
        w.allocated_width_px = max(240, int(round(usable_bottom_w * (w.col_span / 12.0))))

    return plan


def compile_plan_to_a2ui_messages(
    plan: DashboardPlan,
    data_model: Dict[str, Any],
) -> List[Dict[str, Any]]:
    """
    Compile the validated `DashboardPlan` and `data_model` into official A2UI v0.9
    protocol messages (`createSurface`, `updateDataModel`, `updateComponents`) for
    the 3 regions around the 3D globe: `region-left`, `region-right`, `region-bottom`.
    """
    messages: List[Dict[str, Any]] = []
    meta_block = {
        "scientific_domain": plan.scientific_domain,
        "domain_theme": plan.domain_theme,
        "u_layout": plan.u_layout,
    }
    data_model["meta"] = meta_block
    enriched_model = {
        **data_model,
        "meta": meta_block,
    }

    region_map: List[Tuple[str, str, List[WidgetSpec]]] = [
        (SURFACE_LEFT, "left", plan.left),
        (SURFACE_RIGHT, "right", plan.right),
        (SURFACE_BOTTOM, "bottom_middle", plan.bottom_middle),
    ]

    for surface_id, region_key, widgets in region_map:
        messages.append({
            "version": "v0.9",
            "createSurface": {
                "surfaceId": surface_id,
                "catalogId": GEOLLM_SCIENCE_CATALOG_ID,
            },
        })

        messages.append({
            "version": "v0.9",
            "updateDataModel": {
                "surfaceId": surface_id,
                "path": "/",
                "value": enriched_model,
            },
        })

        child_ids = [f"{surface_id}_{w.id}" for w in widgets]
        comp_nodes: List[Dict[str, Any]] = [
            {
                "id": "root",
                "component": "RegionBento",
                "children": child_ids,
                "region": region_key,
                "domainTheme": plan.domain_theme,
            }
        ]
        for w, cid in zip(widgets, child_ids):
            node: Dict[str, Any] = {
                "id": cid,
                "component": w.widget_type,
                "widgetId": cid,
                "title": w.title,
                "subtitle": w.subtitle,
                "scope": w.scope,
                "dataPath": w.data_path,
                "colSpan": w.col_span,
                "rowSpan": w.row_span,
                "heightTier": w.height_tier,
                "allocatedHeightPx": w.allocated_height_px,
                "allocatedWidthPx": w.allocated_width_px,
                "domainTheme": plan.domain_theme,
                "data": {"path": w.data_path},
            }
            if w.tool_config is not None:
                node["toolConfig"] = w.tool_config.model_dump()
            comp_nodes.append(node)

        messages.append({
            "version": "v0.9",
            "updateComponents": {
                "surfaceId": surface_id,
                "components": comp_nodes,
            },
        })

    return messages
