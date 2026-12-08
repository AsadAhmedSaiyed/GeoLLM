"""
Unified Dynamic U-Shaped Dashboard Schema, Widget Requirements Catalog,
Constraint Validator, and Official A2UI v0.9 Wire Message Compiler for GeoLLM.

Architectural Principles:
1. Fixed outer U-shaped physical space (left wing, right wing below Analysis Overlays,
   bottom dock) treated as ONE unified logical dashboard layout (`widgets[]`).
2. Zero predefined widget-to-side rules: any widget type can be placed on `left`,
   `right`, or `bottom` according to its `WIDGET_REQUIREMENTS_CATALOG` dimensions
   and the measured live U-shaped pixel geometry (`u_geometry`).
3. Pure constraint validation + structured error feedback to the LLM instead of
   silent `u_layout` downgrades, deterministic chart overrides, or forced placements.
4. Full backward compatibility with cached legacy `{left, right, bottom_middle}`
   `dashboard_spec.json` files and official A2UI v0.9 surfaces (`region-left`,
   `region-right`, `region-bottom`).
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional, Tuple

from pydantic import BaseModel, Field, field_validator, model_validator

from harness.analysis_engine import normalize_expression
from harness.bento_catalog import (
    BENTO_WIDGET_CATALOG,
    VALID_BENTO_SIZES,
    is_analytical_chart,
    is_valid_bento_widget,
)
from harness.bento_grid import compute_bento_grid, pack_bento_arm, rebalance_bento_plan

GEOLLM_SCIENCE_CATALOG_ID = "https://geollm.stellaria.ai/catalogs/science-v1.json"

SURFACE_LEFT = "region-left"
SURFACE_RIGHT = "region-right"
SURFACE_BOTTOM = "region-bottom"

WidgetSide = Literal["left", "right", "bottom"]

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

ULayoutMode = Literal["full_bottom", "left_bottom", "right_bottom", "pillars"]

# ---------------------------------------------------------------------------
# Declarative Widget Requirements Catalog (given to LLM & used by validator)
# ---------------------------------------------------------------------------
WIDGET_REQUIREMENTS_CATALOG: Dict[str, Dict[str, Any]] = {
    "KpiSparkStrip": {
        "description": "Compact key metrics summary strip (4 metric tiles).",
        "min_w": 210,
        "min_h": 110,
        "max_h": 165,
        "preferred_w": 300,
        "preferred_h": 140,
        "natural_size_mode": "auto",
        "aspect_preference": "flexible",
        "supports_compact": True,
        "readability_notes": "Content-sized (~140px tall on left/right). Never stretches vertically; leaves remaining wing height for charts.",
    },
    "ToolWorkbench": {
        "description": "Interactive 3D globe scientific tool with custom sliders/selectors, formula/pipeline execution, and live result chart.",
        "min_w": 220,
        "min_h": 160,
        "preferred_w": 320,
        "preferred_h": 215,
        "natural_size_mode": "auto",
        "aspect_preference": "flexible",
        "supports_compact": True,
        "readability_notes": "Content-sized (~215px tall on left/right, expanding smoothly when run). Never stretches with empty space.",
    },
    "TemporalAnimationPlayer": {
        "description": "Multi-date trajectory chart synchronized with 3D globe frame playback and scrubber controls.",
        "min_w": 240,
        "min_h": 160,
        "preferred_w": 520,
        "preferred_h": 215,
        "natural_size_mode": "flex",
        "aspect_preference": "wide",
        "supports_compact": False,
        "readability_notes": "Benefits from wider horizontal space for multi-date x-axis labels and scrubber bar, but can sit on any side >= 240px wide.",
    },
    "TimeSeriesPlot": {
        "description": "Continuous temporal line/area trend chart with date axis and anomaly markers.",
        "min_w": 220,
        "min_h": 155,
        "preferred_w": 460,
        "preferred_h": 230,
        "natural_size_mode": "flex",
        "aspect_preference": "wide",
        "supports_compact": False,
        "readability_notes": "Needs horizontal room for date ticks and trend inflection readability.",
    },
    "DistributionPlot": {
        "description": "Histogram + KDE probability density plot with quantile markers.",
        "min_w": 210,
        "min_h": 155,
        "preferred_w": 340,
        "preferred_h": 265,
        "natural_size_mode": "flex",
        "aspect_preference": "flexible",
        "supports_compact": False,
        "readability_notes": "Needs vertical room for density peaks, x-axis bins, and quantile annotations.",
    },
    "DonutBreakdown": {
        "description": "Proportional ring chart showing categorical area/share composition with legend.",
        "min_w": 210,
        "min_h": 155,
        "preferred_w": 310,
        "preferred_h": 235,
        "natural_size_mode": "flex",
        "aspect_preference": "square",
        "supports_compact": True,
        "readability_notes": "Balanced aspect ratio keeps the donut ring and category legend legible.",
    },
    "RankedBarChart": {
        "description": "Horizontal or vertical ranked comparison bars across categories or metrics.",
        "min_w": 210,
        "min_h": 145,
        "preferred_w": 320,
        "preferred_h": 220,
        "natural_size_mode": "flex",
        "aspect_preference": "flexible",
        "supports_compact": True,
        "readability_notes": "Compact when itemCount <= 3 (min_h ~145px); taller when comparing 5+ categories.",
    },
    "SankeyFlow": {
        "description": "Multi-stage transition flow diagram showing class/state gains and losses.",
        "min_w": 230,
        "min_h": 170,
        "preferred_w": 440,
        "preferred_h": 300,
        "natural_size_mode": "flex",
        "aspect_preference": "wide",
        "supports_compact": False,
        "readability_notes": "Needs generous height or width so flow ribbons and node labels do not collide.",
    },
    "HeatmapMatrix": {
        "description": "2D transition or correlation matrix with color scale legend.",
        "min_w": 220,
        "min_h": 165,
        "preferred_w": 360,
        "preferred_h": 285,
        "natural_size_mode": "flex",
        "aspect_preference": "square",
        "supports_compact": False,
        "readability_notes": "Needs sufficient height and width for row/column labels and color bar.",
    },
    "ScatterRegression": {
        "description": "2D cross-layer scatter plot with linear regression fit and R² annotation.",
        "min_w": 220,
        "min_h": 165,
        "preferred_w": 360,
        "preferred_h": 280,
        "natural_size_mode": "flex",
        "aspect_preference": "square",
        "supports_compact": False,
        "readability_notes": "Needs clear x/y axis ticks and point-cloud separation.",
    },
    "BoxViolinPlot": {
        "description": "Quartile/outlier spread distribution across groups or classes.",
        "min_w": 220,
        "min_h": 160,
        "preferred_w": 360,
        "preferred_h": 265,
        "natural_size_mode": "flex",
        "aspect_preference": "flexible",
        "supports_compact": False,
        "readability_notes": "Needs vertical resolution to distinguish median, IQR box, and whiskers.",
    },
    "PolarRose": {
        "description": "Directional or radial polar rose diagram (aspect/orientation/angular classes).",
        "min_w": 210,
        "min_h": 160,
        "preferred_w": 310,
        "preferred_h": 255,
        "natural_size_mode": "flex",
        "aspect_preference": "square",
        "supports_compact": False,
        "readability_notes": "Square or slightly tall container preserves circular radial ticks.",
    },
    "ComboBarLine": {
        "description": "Dual-axis bar + cumulative/trend line overlay chart.",
        "min_w": 230,
        "min_h": 160,
        "preferred_w": 420,
        "preferred_h": 250,
        "natural_size_mode": "flex",
        "aspect_preference": "wide",
        "supports_compact": False,
        "readability_notes": "Needs room for dual y-axes and legend without overlapping bars.",
    },
}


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
    pipeline_op: str = Field(
        default="kernel",
        description="Execution mode ('kernel' for Docker-isolated synthesized Python micro-kernel).",
    )
    kernel_code: str = Field(
        default="",
        description="Server-side synthesized Python run_analysis(active_path, sibling_paths, params) source (stripped before sending to browser).",
    )
    formula: str = Field(
        default="",
        description="Optional display formula summary.",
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
    widget_type: str = Field(description="Scientific ECharts or interactive tool component type.")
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
    side: WidgetSide = Field(
        default="left",
        description="Which side of the unified U-shaped canvas this widget is placed on: 'left', 'right', or 'bottom'.",
    )
    order: int = Field(
        default=0,
        description="Display order along its side (top-to-bottom on left/right, left-to-right on bottom).",
    )
    span: int = Field(
        default=6,
        description="Proportional size weight along its side (2..12). Widgets on the same side share space proportionally to their spans (e.g. 3 vs 9 gives a compact card + tall hero chart).",
    )
    size: Optional[str] = Field(
        default=None,
        description="Optional iOS/Android-style 2D Bento cell size ('1x1', '2x1', '1x2', '2x2', '2x3', '2x4', '3x1', '3x2', '4x2') used in bento_2d mode.",
    )
    cell_w: Optional[int] = Field(
        default=None,
        description="Resolved Bento horizontal cell span (bento_2d mode).",
    )
    cell_h: Optional[int] = Field(
        default=None,
        description="Resolved Bento vertical cell span (bento_2d mode).",
    )
    grid_col: Optional[int] = Field(
        default=None,
        description="Resolved 1-based CSS Grid starting column inside its arm (bento_2d mode).",
    )
    grid_row: Optional[int] = Field(
        default=None,
        description="Resolved 1-based CSS Grid starting row inside its arm (bento_2d mode).",
    )
    col_span: int = Field(
        default=6,
        description="Horizontal grid span for bottom side (synced from `span`).",
    )
    row_span: int = Field(
        default=6,
        description="Vertical grid span for left/right sides (synced from `span`).",
    )
    height_tier: Literal["sm", "md", "lg"] = Field(
        default="md",
        description="Derived visual density tier ('sm', 'md', 'lg') from span.",
    )
    min_height_px: Optional[int] = Field(
        default=None,
        description="Minimum readable pixel height grounded from widget catalog.",
    )
    allocated_height_px: Optional[int] = Field(
        default=None,
        description="Computed pixel height for this widget from the live U-shape geometry.",
    )
    allocated_width_px: Optional[int] = Field(
        default=None,
        description="Computed pixel width for this widget from the live U-shape geometry.",
    )
    tool_config: Optional[ToolConfigSpec] = Field(
        default=None,
        description="Required when widget_type == 'ToolWorkbench'.",
    )

    @field_validator("widget_type")
    @classmethod
    def _validate_widget_type(cls, v: str) -> str:
        if not is_valid_bento_widget(v) and v not in WIDGET_REQUIREMENTS_CATALOG:
            raise ValueError(f"Unknown widget_type '{v}'. Must be a valid catalog widget ID.")
        return v


class DashboardPlan(BaseModel):
    scientific_domain: str = Field(
        default="Geospatial Scientific Analysis",
        description="Concise domain title for the task (e.g. 'Hydrological Flow & Drainage Network Analysis').",
    )
    domain_theme: DomainTheme = Field(
        default="hydrology_cyan",
        description="Color palette suited to the scientific domain.",
    )
    u_layout: ULayoutMode = Field(
        default="full_bottom",
        description=(
            "How the bottom corners of the single U-shaped space are owned: "
            "'full_bottom' (bottom spans left+middle+right; left & right sit above it), "
            "'left_bottom' (bottom spans left+middle; right runs full height), "
            "'right_bottom' (bottom spans middle+right; left runs full height), "
            "'pillars' (left & right run full height; bottom fills the center gap)."
        ),
    )
    widgets: List[WidgetSpec] = Field(
        default_factory=list,
        description="Unified list of all dashboard widgets distributed across the single U-shaped space (left, right, bottom).",
    )

    @model_validator(mode="before")
    @classmethod
    def _coerce_legacy_regions_to_unified(cls, data: Any) -> Any:
        """
        Transparently accept BOTH:
        1. New unified schema: `{"widgets": [...]}`
        2. Legacy cached schema: `{"left": [...], "right": [...], "bottom_middle": [...]}`
        """
        if not isinstance(data, dict):
            return data
        raw = dict(data)
        if not raw.get("widgets") and any(k in raw for k in ("left", "right", "bottom_middle")):
            unified: List[Dict[str, Any]] = []
            for key, side_name in (("left", "left"), ("right", "right"), ("bottom_middle", "bottom")):
                items = raw.get(key) or []
                for idx, item in enumerate(items):
                    if isinstance(item, WidgetSpec):
                        d = item.model_dump()
                    elif isinstance(item, dict):
                        d = dict(item)
                    else:
                        continue
                    d["side"] = side_name
                    d.setdefault("order", idx)
                    if "span" not in d or d["span"] is None:
                        d["span"] = int(d.get("col_span" if side_name == "bottom" else "row_span") or 6)
                    unified.append(d)
            raw["widgets"] = unified
        # Also normalize spans on unified widgets
        if isinstance(raw.get("widgets"), list):
            norm_widgets = []
            for idx, item in enumerate(raw["widgets"]):
                if isinstance(item, WidgetSpec):
                    d = item.model_dump()
                elif isinstance(item, dict):
                    d = dict(item)
                else:
                    continue
                side = str(d.get("side") or "left").lower()
                if side == "bottom_middle":
                    side = "bottom"
                if side not in ("left", "right", "bottom"):
                    side = "left"
                d["side"] = side
                if d.get("order") is None:
                    d["order"] = idx
                if d.get("span") is None:
                    d["span"] = int(d.get("col_span" if side == "bottom" else "row_span") or 6)
                norm_widgets.append(d)
            raw["widgets"] = norm_widgets
        return raw

    @property
    def left(self) -> List[WidgetSpec]:
        return sorted([w for w in self.widgets if w.side == "left"], key=lambda w: w.order)

    @property
    def right(self) -> List[WidgetSpec]:
        return sorted([w for w in self.widgets if w.side == "right"], key=lambda w: w.order)

    @property
    def bottom_middle(self) -> List[WidgetSpec]:
        return sorted([w for w in self.widgets if w.side == "bottom"], key=lambda w: w.order)

    def to_frontend_dict(self) -> Dict[str, Any]:
        """Serialize both unified `widgets` and derived `left`/`right`/`bottom_middle` for full UI compatibility."""
        base = self.model_dump()
        base["left"] = [w.model_dump() for w in self.left]
        base["right"] = [w.model_dump() for w in self.right]
        base["bottom_middle"] = [w.model_dump() for w in self.bottom_middle]
        return base

    @classmethod
    def llm_output_json_schema(cls, layout_mode: str = "classic_1d") -> Dict[str, Any]:
        """
        Clean JSON schema for the LLM prompt:
        - `classic_1d`: preserves exact 13-widget 1D U-layout schema (removes Bento & pixel fields, removes `span` default).
        - `bento_2d`: exposes `size` (`1x1`..`4x2`) and removes 1D `span` and derived grid coordinates.
        """
        schema = cls.model_json_schema()
        defs = schema.get("$defs") or {}
        w_def = defs.get("WidgetSpec")
        if isinstance(w_def, dict) and isinstance(w_def.get("properties"), dict):
            props = w_def["properties"]
            for redundant in (
                "col_span",
                "row_span",
                "height_tier",
                "min_height_px",
                "allocated_height_px",
                "allocated_width_px",
                "cell_w",
                "cell_h",
                "grid_col",
                "grid_row",
            ):
                props.pop(redundant, None)

            req = list(w_def.get("required") or [])
            if layout_mode == "bento_2d":
                props.pop("span", None)
                req = [f for f in req if f != "span"]
                props["size"] = {
                    "type": "string",
                    "enum": list(VALID_BENTO_SIZES),
                    "description": "2D Bento cell size ('1x1', '2x1', '1x2', '2x2', '2x3', '2x4', '3x1', '3x2', '4x2') allowed by widget's supported_sizes.",
                }
                for f_name in ("side", "order", "size"):
                    if f_name not in req:
                        req.append(f_name)
            else:
                props.pop("size", None)
                if "widget_type" in props and isinstance(props["widget_type"], dict):
                    props["widget_type"] = {
                        "type": "string",
                        "enum": list(WIDGET_REQUIREMENTS_CATALOG.keys()),
                        "description": props["widget_type"].get("description", ""),
                    }
                if "span" in props and isinstance(props["span"], dict):
                    props["span"].pop("default", None)
                for f_name in ("side", "order", "span"):
                    if f_name not in req:
                        req.append(f_name)
            w_def["required"] = req
        return schema


def compute_u_arm_dimensions(
    u_geometry: Optional[Dict[str, Any]],
    u_layout: ULayoutMode,
) -> Dict[str, Dict[str, int]]:
    """
    Compute the exact available pixel width & height of each side of the fixed
    U-shaped space (`left`, `right`, `bottom`) given live DOM measurements and
    corner ownership (`u_layout`).
    """
    g = u_geometry or {}
    gap = int(g.get("gap_px") or 10)
    left_w = int(g.get("left_w") or 320)
    left_full_h = int(g.get("left_full_h") or g.get("left_h") or 780)
    right_w = int(g.get("right_w") or 320)
    right_full_h = int(g.get("right_full_h") or g.get("right_h") or 430)
    bottom_h = int(g.get("bottom_h") or 224)
    bottom_center_w = int(g.get("bottom_center_w") or g.get("bottom_w") or 780)

    extend_left = u_layout in ("full_bottom", "left_bottom")
    extend_right = u_layout in ("full_bottom", "right_bottom")

    left_h = (
        int(g["left_above_bottom_h"])
        if extend_left and g.get("left_above_bottom_h") is not None
        else (max(0, left_full_h - bottom_h - gap) if extend_left else left_full_h)
    )
    right_h = (
        int(g["right_above_bottom_h"])
        if extend_right and g.get("right_above_bottom_h") is not None
        else (max(0, right_full_h - bottom_h - gap) if extend_right else right_full_h)
    )

    if u_layout == "full_bottom":
        bottom_w = int(g.get("bottom_full_w") or (bottom_center_w + left_w + right_w + 2 * gap))
    elif u_layout == "left_bottom":
        bottom_w = int(g.get("bottom_with_left_w") or (bottom_center_w + left_w + gap))
    elif u_layout == "right_bottom":
        bottom_w = int(g.get("bottom_with_right_w") or (bottom_center_w + right_w + gap))
    else:
        bottom_w = bottom_center_w

    return {
        "left": {"width_px": left_w, "height_px": left_h, "gap_px": gap},
        "right": {"width_px": right_w, "height_px": right_h, "gap_px": gap},
        "bottom": {"width_px": bottom_w, "height_px": bottom_h, "gap_px": gap},
    }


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
) -> None:
    """
    Ground `ToolWorkbench` layer filenames and numeric slider bounds to real
    workspace rasters without overwriting the LLM's declarative tool intent,
    placement, or sizing.
    """
    cont_rasters = [s for s in sibling_rasters if not s.get("categorical")]
    cat_rasters = [s for s in sibling_rasters if s.get("categorical")]
    all_rasters = sibling_rasters or ([active_file] if active_file.get("file_name") else [])

    allowed_modes = _available_tool_modes_for_workspace(all_rasters, has_temporal)
    tc = w.tool_config or ToolConfigSpec()

    if tc.tool_mode not in allowed_modes or tc.tool_mode in used_tool_modes:
        picked = next((m for m in allowed_modes if m not in used_tool_modes), allowed_modes[0])
        tc.tool_mode = picked
    used_tool_modes.add(tc.tool_mode)

    valid_names = {str(s.get("file_name")) for s in all_rasters if s.get("file_name")}
    cont_names = {str(s.get("file_name")) for s in cont_rasters if s.get("file_name")}
    cat_names = {str(s.get("file_name")) for s in cat_rasters if s.get("file_name")}

    primary_cont = cont_rasters[0] if cont_rasters else (all_rasters[0] if all_rasters else active_file)
    primary_cat = cat_rasters[0] if cat_rasters else (all_rasters[-1] if all_rasters else active_file)

    if tc.tool_mode in ("threshold_mask", "spatial_autocorr_lisa", "hotspot_gi", "transect_profile", "zonal_stats") and cont_names:
        if tc.target_layer not in cont_names:
            tc.target_layer = str(primary_cont.get("file_name") or "")
    elif tc.target_layer not in valid_names:
        tc.target_layer = str((all_rasters[0] if all_rasters else active_file).get("file_name") or "layer.tif")

    # Also ground declarative_tool target/secondary layers if hallucinated
    if tc.declarative_tool is not None and valid_names:
        if tc.declarative_tool.target_layer not in valid_names:
            tc.declarative_tool.target_layer = tc.target_layer
        if tc.declarative_tool.secondary_layer and tc.declarative_tool.secondary_layer not in valid_names:
            other = next((s.get("file_name") for s in all_rasters if s.get("file_name") != tc.declarative_tool.target_layer), "")
            tc.declarative_tool.secondary_layer = str(other or "")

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
    tc.unit = str(tc.unit or target_meta.get("unit") or active_file.get("unit") or "")

    if tc.tool_mode == "layer_diff":
        if tc.compare_layer not in valid_names or tc.compare_layer == tc.target_layer:
            other = next((s for s in reversed(all_rasters) if s.get("file_name") != tc.target_layer), all_rasters[-1] if all_rasters else active_file)
            tc.compare_layer = str(other.get("file_name") or tc.target_layer)
    elif tc.tool_mode == "zonal_stats":
        if cat_names and tc.compare_layer not in cat_names:
            tc.compare_layer = str(primary_cat.get("file_name") or "")
    elif tc.tool_mode == "band_math":
        alias = re.sub(r"[^a-zA-Z0-9_]", "_", Path(tc.target_layer).stem)
        if not tc.expression or not tc.expression.strip():
            tc.expression = f"{alias} > {tc.threshold_default}"
        else:
            tc.expression = normalize_expression(tc.expression)
    elif tc.tool_mode == "threshold_mask":
        alias = re.sub(r"[^a-zA-Z0-9_]", "_", Path(tc.target_layer).stem)
        if not tc.expression:
            tc.expression = f"{alias} >= {tc.threshold_default}"
        if not tc.parameter_label or tc.parameter_label == "Threshold Cutoff":
            u_str = f" ({tc.unit})" if tc.unit else ""
            tc.parameter_label = f"Minimum {target_title} Cutoff{u_str}"

    w.tool_config = tc
    w.data_path = "/active_file/primary_chart_data"
    w.scope = "active_file"


def _plan_structural_signature(plan: DashboardPlan) -> Dict[str, Any]:
    """Capture structural arrangement for regeneration novelty checks."""
    return {
        "u_layout": plan.u_layout,
        "placements": [
            (w.side, w.widget_type, w.data_path, int(w.span))
            for w in sorted(plan.widgets, key=lambda x: (x.side, x.order))
        ],
    }


def _plans_are_too_similar(new_plan: DashboardPlan, prev_plan: DashboardPlan, manifest_len: int) -> bool:
    """
    Check if a regenerated plan is too similar to the previous plan
    when the workspace has enough datasets/options to allow genuine variation.
    Requires a different U-shape corner ownership (`u_layout`) AND genuinely
    different chart selections `(widget_type, data_path)` (ignoring `side`
    so merely moving the same charts to different sides does not pass).
    """
    if manifest_len < 3:
        return False
    sig_new = _plan_structural_signature(new_plan)
    sig_prev = _plan_structural_signature(prev_plan)
    if sig_new == sig_prev:
        return True
    # Require a different u_layout on regenerate so the U-shape geometry visibly changes!
    if sig_new["u_layout"] == sig_prev["u_layout"]:
        return True
    # Compare chart (widget_type, data_path) WITHOUT side so moving the same charts to other sides isn't enough
    charts_new = {
        (w.widget_type, w.data_path)
        for w in new_plan.widgets
        if w.widget_type not in ("KpiSparkStrip", "ToolWorkbench")
    }
    charts_prev = {
        (w.widget_type, w.data_path)
        for w in prev_plan.widgets
        if w.widget_type not in ("KpiSparkStrip", "ToolWorkbench")
    }
    if not charts_new or not charts_prev:
        return False
    new_unique_charts = len(charts_new - charts_prev)
    if manifest_len >= 7:
        return new_unique_charts < 2
    overlap = len(charts_new & charts_prev) / max(len(charts_new), len(charts_prev))
    return overlap >= 0.75


def _allocate_arm_pixels(
    plan: DashboardPlan,
    u_geometry: Optional[Dict[str, Any]],
) -> List[str]:
    """
    Compute exact allocated pixel boxes (`allocated_width_px`, `allocated_height_px`)
    for every widget along each occupied side without mutating `u_layout` or
    dropping/reordering widgets. Returns a list of geometry violation messages
    if any widget falls below its `WIDGET_REQUIREMENTS_CATALOG` minimum dimensions.
    """
    arms = compute_u_arm_dimensions(u_geometry, plan.u_layout)
    geom_errors: List[str] = []

    for side_name, side_widgets in (("left", plan.left), ("right", plan.right), ("bottom", plan.bottom_middle)):
        if not side_widgets:
            continue
        arm = arms[side_name]
        arm_w = arm["width_px"]
        arm_h = arm["height_px"]
        gap = arm["gap_px"]
        n = len(side_widgets)

        # Normalize spans proportionally to sum to 12 while preserving exact LLM ratios
        raw_spans = [max(1, int(w.span or 6)) for w in side_widgets]
        tot_span = sum(raw_spans) or n
        norm_spans: List[int] = []
        if tot_span == 12:
            norm_spans = raw_spans
        elif n == 1:
            norm_spans = [12]
        else:
            assigned = 0
            for idx, r in enumerate(raw_spans):
                if idx == n - 1:
                    norm_spans.append(max(1, 12 - assigned))
                else:
                    v = max(2, min(10, int(round(12 * (r / tot_span)))))
                    norm_spans.append(v)
                    assigned += v

        for idx, (w, sp) in enumerate(zip(side_widgets, norm_spans)):
            w.order = idx
            w.span = sp
            cat = WIDGET_REQUIREMENTS_CATALOG.get(w.widget_type, {})
            min_w = int(cat.get("min_w") or 210)
            min_h = int(cat.get("min_h") or 155)
            w.min_height_px = min_h

            if side_name == "bottom":
                w.col_span = sp
                w.row_span = 12
                w.height_tier = "md"
                usable_w = max(0, arm_w - gap * max(0, n - 1))
                alloc_w = int(round(usable_w * (sp / 12.0)))
                alloc_h = arm_h
            else:
                w.row_span = sp
                w.col_span = 2
                w.height_tier = "lg" if sp >= 7 else ("sm" if sp <= 4 else "md")
                alloc_w = arm_w
                # Auto-sized compact widgets (e.g. KpiSparkStrip) take their natural height (~140px)
                # and leave the remaining vertical wing space for flex charts!
                usable_h = max(0, arm_h - gap * max(0, n - 1))
                auto_indices = [
                    i for i, sw in enumerate(side_widgets)
                    if WIDGET_REQUIREMENTS_CATALOG.get(sw.widget_type, {}).get("natural_size_mode") == "auto"
                ]
                auto_total_h = sum(
                    int(WIDGET_REQUIREMENTS_CATALOG.get(side_widgets[i].widget_type, {}).get("preferred_h") or 140)
                    for i in auto_indices
                )
                flex_span_sum = sum(
                    norm_spans[i] for i in range(n) if i not in auto_indices
                )
                if idx in auto_indices:
                    alloc_h = int(cat.get("preferred_h") or 140)
                else:
                    rem_h = max(0, usable_h - auto_total_h)
                    prop_h = int(round(rem_h * (sp / max(1, flex_span_sum))))
                    # Left and right wings scroll vertically when needed, so never crush a chart below its readable min_h
                    alloc_h = max(min_h, prop_h) if arm_h >= min_h else prop_h

            w.allocated_width_px = alloc_w
            w.allocated_height_px = alloc_h

            # Check hard readability minimums (allow a small 12px tolerance for rounding)
            if alloc_w < (min_w - 12):
                geom_errors.append(
                    f"Widget '{w.id}' ({w.widget_type}) on '{side_name}' gets {alloc_w}px width, "
                    f"which is below its minimum {min_w}px (side '{side_name}' has {arm_w}px total width across {n} widgets)."
                )
            if alloc_h < (min_h - 12):
                geom_errors.append(
                    f"Widget '{w.id}' ({w.widget_type}) on '{side_name}' gets {alloc_h}px height, "
                    f"which is below its minimum {min_h}px (side '{side_name}' has {arm_h}px usable height across {n} widgets; "
                    f"reduce widgets on '{side_name}', increase its span, or move it to another side)."
                )

    return geom_errors


def validate_unified_plan(
    plan: DashboardPlan,
    evidence: Dict[str, Any],
    u_geometry: Optional[Dict[str, Any]] = None,
    previous_plan: Optional[DashboardPlan] = None,
    repair_minor_issues: bool = False,
    layout_mode: str = "classic_1d",
) -> Tuple[DashboardPlan, List[str]]:
    """
    Pure constraint validator for the unified U-shaped dashboard plan.

    Supports both:
    - `classic_1d`: preserves the exact 13-widget 1D proportional validation & `_allocate_arm_pixels`.
    - `bento_2d`: validates against `BENTO_WIDGET_CATALOG`, `compute_bento_grid`, and 2D occupancy packing.
    """
    is_bento = layout_mode == "bento_2d"
    manifest: List[Dict[str, Any]] = list(evidence.get("dataset_manifest") or [])
    sibling_rasters: List[Dict[str, Any]] = evidence.get("sibling_rasters") or []
    active_file: Dict[str, Any] = (evidence.get("data_model") or {}).get("active_file") or {}
    timeline = evidence.get("enriched_timeline") or {}
    has_temporal = bool(isinstance(timeline, dict) and len(timeline.get("frames") or []) >= 2) or any(
        "TimeSeriesPlot" in (m.get("compatibleWidgets") or []) for m in manifest
    )

    valid_paths: Dict[str, Dict[str, Any]] = {m["dataPath"]: m for m in manifest if m.get("dataPath")}
    errors: List[str] = []

    if len(plan.widgets) < 2:
        errors.append("Plan must contain at least 2 widgets distributed across the U-shaped space.")

    used_paths: set[str] = set()
    used_tool_modes: set[str] = set()
    seen_ids: set[str] = set()

    for idx, w in enumerate(plan.widgets):
        clean_id = re.sub(r"[^a-zA-Z0-9_]", "_", w.id or f"w_{idx}")
        if clean_id in seen_ids:
            clean_id = f"{clean_id}_{idx}"
        w.id = clean_id
        seen_ids.add(clean_id)

        if not is_bento and w.widget_type not in WIDGET_REQUIREMENTS_CATALOG:
            if repair_minor_issues:
                w.widget_type = "DistributionPlot"
            else:
                errors.append(
                    f"Widget '{w.id}' uses '{w.widget_type}', which is only available in bento_2d mode."
                )

        if w.widget_type == "ToolWorkbench":
            _ground_tool_config(w, sibling_rasters, active_file, used_tool_modes, has_temporal)
            continue

        m_entry = valid_paths.get(w.data_path)
        if m_entry is None:
            if repair_minor_issues:
                replacement = next(
                    (
                        m for m in manifest
                        if w.widget_type in (m.get("compatibleWidgets") or [])
                        and m["dataPath"] not in used_paths
                    ),
                    None,
                ) or next(
                    (m for m in manifest if m.get("compatibleWidgets") and m["dataPath"] not in used_paths),
                    None,
                )
                if replacement:
                    w.data_path = replacement["dataPath"]
                    if w.widget_type not in (replacement.get("compatibleWidgets") or []):
                        w.widget_type = replacement["compatibleWidgets"][0]
                    w.scope = "active_file" if w.data_path.startswith("/active_file") else "task"
                    used_paths.add(w.data_path)
                else:
                    w.widget_type = "ToolWorkbench"
                    _ground_tool_config(w, sibling_rasters, active_file, used_tool_modes, has_temporal)
                continue
            errors.append(
                f"Widget '{w.id}' references unknown data_path '{w.data_path}'. "
                f"Must be one of: {list(valid_paths.keys())}."
            )
            continue

        compat = m_entry.get("compatibleWidgets") or []
        if w.widget_type not in compat:
            if repair_minor_issues and compat:
                w.widget_type = compat[0]
            else:
                errors.append(
                    f"Widget '{w.id}' uses '{w.widget_type}' which is incompatible with '{w.data_path}'. "
                    f"Compatible widget types: {compat}."
                )

        # In bento_2d, allow multiple distinct 1x1 micro-tiles to share the summary `/active_file/kpis` bundle
        allow_shared_kpi = is_bento and w.data_path == "/active_file/kpis" and (w.size or "").strip().lower() == "1x1"
        if w.data_path in used_paths and not allow_shared_kpi:
            if repair_minor_issues:
                alt_entry = next(
                    (
                        m for m in manifest
                        if m.get("compatibleWidgets")
                        and m["dataPath"] not in used_paths
                        and m["compatibleWidgets"][0] != "KpiSparkStrip"
                    ),
                    None,
                )
                if alt_entry:
                    w.data_path = alt_entry["dataPath"]
                    w.widget_type = alt_entry["compatibleWidgets"][0]
                    w.scope = "active_file" if w.data_path.startswith("/active_file") else "task"
                    used_paths.add(w.data_path)
                else:
                    w.widget_type = "ToolWorkbench"
                    _ground_tool_config(w, sibling_rasters, active_file, used_tool_modes, has_temporal)
                    continue
            else:
                errors.append(
                    f"Duplicate data_path '{w.data_path}' used by widget '{w.id}'. Each dataset may be bound at most once."
                )
        else:
            used_paths.add(w.data_path)

        w.scope = "active_file" if w.data_path.startswith("/active_file") else "task"

    # Quality checks (strictly during LLM validation so the LLM self-corrects via retry)
    if not repair_minor_issues:
        # 1. Require at least 1 interactive ToolWorkbench when workspace has rasters
        if sibling_rasters and not any(w.widget_type == "ToolWorkbench" for w in plan.widgets):
            errors.append(
                "Plan must include at least 1 interactive 'ToolWorkbench' widget with a task-specific declarative_tool."
            )
        # 2. Enforce global widget-type diversity across the ENTIRE dashboard
        used_types: Dict[str, str] = {}
        all_manifest_types = {
            wt for m in manifest for wt in (m.get("compatibleWidgets") or [])
        }
        for w in plan.widgets:
            if w.widget_type == "ToolWorkbench":
                continue
            if w.widget_type in used_types:
                unused_types = sorted(
                    t for t in all_manifest_types
                    if t not in used_types and t != w.widget_type
                )[:12]
                if unused_types:
                    errors.append(
                        f"Duplicate widget_type '{w.widget_type}' used by '{used_types[w.widget_type]}' and '{w.id}'. "
                        f"Each widget_type may appear AT MOST ONCE across the dashboard. "
                        f"Replace '{w.id}' using an unused compatible widget such as: {unused_types}."
                    )
            else:
                used_types[w.widget_type] = w.id
        # 3. File-First Dashboard Rule: at most 2 static /task/* widgets when >= 3 /active_file/* datasets exist
        af_manifest_paths = [m["dataPath"] for m in manifest if str(m.get("dataPath", "")).startswith("/active_file/")]
        if len(af_manifest_paths) >= 3 and len(plan.widgets) >= 4:
            task_scoped = [
                w for w in plan.widgets
                if w.widget_type != "ToolWorkbench" and not str(w.data_path or "").startswith("/active_file/")
            ]
            if len(task_scoped) > 2:
                unused_af = [p for p in af_manifest_paths if p not in used_paths]
                errors.append(
                    f"Too many static '/task/*' widgets ({len(task_scoped)} of {len(plan.widgets)}: {[w.id for w in task_scoped]}). "
                    f"At most 2 widgets may use static '/task/*' paths (such as TemporalAnimationPlayer or TimeSeriesPlot). "
                    f"Bind all other charts and KPIs to '/active_file/*' paths so clicking any GeoTIFF updates the dashboard "
                    f"(unused '/active_file/*' paths available: {unused_af})."
                )

        # 4. Data-chart count, temporal player mandate, & true 2D Bento mosaic variety checks
        if is_bento:
            chart_widgets = [w for w in plan.widgets if is_analytical_chart(w.widget_type)]
            non_chart_tiles = [
                w
                for w in plan.widgets
                if not is_analytical_chart(w.widget_type) and w.widget_type != "ToolWorkbench"
            ]
            micro_1x1 = [w for w in plan.widgets if (w.size or "").strip().lower() == "1x1"]
            min_charts_needed = 4 if len(manifest) >= 7 else (3 if len(micro_1x1) >= 2 else 4)
            if len(manifest) >= 5 and len(chart_widgets) < min_charts_needed:
                errors.append(
                    f"Dashboard has only {len(chart_widgets)} real analytical charts/graphs (found {[w.widget_type for w in chart_widgets]}; "
                    f"non-chart KPI/strip tiles were {[w.widget_type for w in non_chart_tiles]}), "
                    f"but {len(manifest)} datasets are available. Include at least {min_charts_needed} distinct multi-row analytical charts/graphs (`2x2`/`3x2`/`4x2`/`2x3`)."
                )
            if len(manifest) >= 7 and len(non_chart_tiles) > 2:
                errors.append(
                    f"Too many non-chart KPI/strip tiles ({len(non_chart_tiles)}: {[w.widget_type for w in non_chart_tiles]}). "
                    f"Keep AT MOST 2 compact micro-tiles (e.g., two '1x1' tiles) and replace extra KPI/split/strip tiles with real multi-row analytical charts."
                )
            if len(chart_widgets) >= 4:
                avail_chart_families = {
                    BENTO_WIDGET_CATALOG.get(wt, {}).get("family")
                    for m in manifest
                    for wt in (m.get("compatibleWidgets") or [])
                    if is_analytical_chart(wt)
                }
                used_chart_families = {
                    BENTO_WIDGET_CATALOG.get(w.widget_type, {}).get("family")
                    for w in chart_widgets
                }
                if len(avail_chart_families) >= 3 and len(used_chart_families) < 3:
                    errors.append(
                        f"Charts use only {len(used_chart_families)} analytical families ({sorted(str(f) for f in used_chart_families)}). "
                        f"Spread your charts across at least 3 distinct families from: {sorted(str(f) for f in avail_chart_families)}."
                    )
            has_timeline_entry = any(m.get("dataPath") == "/task/timeline" for m in manifest)
            if has_temporal and has_timeline_entry:
                has_temporal_player = any(
                    w.widget_type == "TemporalAnimationPlayer" and w.data_path == "/task/timeline"
                    for w in plan.widgets
                )
                if not has_temporal_player:
                    errors.append(
                        "This workspace has a multi-date timeline ('/task/timeline'). You MUST include 'TemporalAnimationPlayer' "
                        "bound to '/task/timeline' (size '2x2', '3x2', or '2x3') rather than binding '/task/timeline' to a static chart."
                    )
            if len(manifest) >= 5:
                if len(micro_1x1) < 2:
                    one_x_one_opts = sorted(
                        wt
                        for m in manifest
                        for wt in (m.get("compatibleWidgets") or [])
                        if "1x1" in (BENTO_WIDGET_CATALOG.get(wt, {}).get("supported_sizes") or [])
                    )[:10]
                    if one_x_one_opts:
                        errors.append(
                            f"2D Bento mosaic requires at least two '1x1' side-by-side/stacked micro-tiles "
                            f"(found {len(micro_1x1)}) so the 2-column grid looks truly 2D instead of a 1D stack. "
                            f"Bind two distinct unused datasets to '1x1' tiles from: {one_x_one_opts}."
                        )
                distinct_sizes = {
                    (w.size or BENTO_WIDGET_CATALOG.get(w.widget_type, {}).get("default_size") or "2x2").strip().lower()
                    for w in plan.widgets
                }
                if len(distinct_sizes) < 2:
                    errors.append(
                        f"All widgets used the same size ({list(distinct_sizes)}). "
                        f"Mix sizes (e.g. two '1x1' tiles, '2x1' strips, '2x2' or '3x2'/'4x2' hero charts, and '2x3' ToolWorkbench)."
                    )
        else:
            chart_widgets = [
                w for w in plan.widgets
                if w.widget_type not in ("KpiSparkStrip", "ToolWorkbench")
            ]
            if len(manifest) >= 5 and len(chart_widgets) < 4:
                errors.append(
                    f"Dashboard has only {len(chart_widgets)} chart/graph widgets (excluding KPI & ToolWorkbench), "
                    f"but {len(manifest)} datasets are available. Include at least 4 distinct scientific charts/graphs "
                    f"(6–7 total widgets including KpiSparkStrip and ToolWorkbench) across the U-shaped space."
                )

    # Allocate pixel geometry & check readability minimums
    geom = u_geometry or evidence.get("u_geometry") or evidence.get("viewport_budgets")
    if is_bento:
        if repair_minor_issues:
            rebalance_bento_plan(plan, geom)
        bento_grid = compute_bento_grid(geom, plan.u_layout)
        geom_errors: List[str] = []
        for side_name, side_widgets in (("left", plan.left), ("right", plan.right), ("bottom", plan.bottom_middle)):
            if not side_widgets:
                continue
            _, _, _, s_errs = pack_bento_arm(
                side_widgets,
                bento_grid[side_name],
                repair_minor_issues=repair_minor_issues,
            )
            geom_errors.extend(s_errs)
    else:
        geom_errors = _allocate_arm_pixels(plan, geom)

    if not repair_minor_issues:
        errors.extend(geom_errors)

    # On Regenerate, verify genuine structural + chart variation when alternatives exist
    if previous_plan is not None and not repair_minor_issues:
        if _plans_are_too_similar(plan, previous_plan, len(manifest)):
            errors.append(
                "Regenerated layout is too similar to the previous dashboard. "
                "Choose a different corner ownership (u_layout) AND swap at least 2 charts to different "
                "(widget_type, data_path) pairs from DatasetManifest (merely moving the same charts to different sides is not enough)."
            )

    return plan, errors


def validate_and_balance_plan(
    plan: DashboardPlan,
    evidence: Dict[str, Any],
    variation_offset: int = 0,
    layout_mode: str = "classic_1d",
) -> DashboardPlan:
    """
    Backward-compatible entry point that validates and allocates pixels on the
    unified plan with safe minor-issue repair enabled.
    """
    del variation_offset
    validated, _ = validate_unified_plan(
        plan,
        evidence,
        u_geometry=evidence.get("u_geometry") or evidence.get("viewport_budgets"),
        previous_plan=None,
        repair_minor_issues=True,
        layout_mode=layout_mode,
    )
    return validated


def compile_plan_to_a2ui_messages(
    plan: DashboardPlan,
    data_model: Dict[str, Any],
    u_geometry: Optional[Dict[str, Any]] = None,
    layout_mode: str = "classic_1d",
) -> List[Dict[str, Any]]:
    """
    Compile the validated unified `DashboardPlan` and `data_model` into official
    A2UI v0.9 protocol messages (`createSurface`, `updateDataModel`, `updateComponents`)
    for the 3 physical sides of the U-shaped canvas (`region-left`, `region-right`,
    `region-bottom`).
    """
    is_bento = layout_mode == "bento_2d"
    messages: List[Dict[str, Any]] = []
    meta_block = {
        "scientific_domain": plan.scientific_domain,
        "domain_theme": plan.domain_theme,
        "u_layout": plan.u_layout,
        "layout_mode": layout_mode,
    }
    data_model["meta"] = meta_block
    enriched_model = {
        **data_model,
        "meta": meta_block,
    }

    if is_bento:
        rebalance_bento_plan(plan, u_geometry)

    bento_grid = compute_bento_grid(u_geometry, plan.u_layout) if is_bento else {}

    region_map: List[Tuple[str, str, str, List[WidgetSpec]]] = [
        (SURFACE_LEFT, "left", "left", plan.left),
        (SURFACE_RIGHT, "right", "right", plan.right),
        (SURFACE_BOTTOM, "bottom_middle", "bottom", plan.bottom_middle),
    ]

    for surface_id, region_key, arm_key, widgets in region_map:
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

        if is_bento:
            placements, eff_cols, eff_rows, _ = pack_bento_arm(
                widgets,
                bento_grid[arm_key],
                repair_minor_issues=True,
            )
            placement_by_id = {p["id"]: p for p in placements}
            placed_widgets = [w for w in widgets if w.id in placement_by_id]
            child_ids = [f"{surface_id}_{w.id}" for w in placed_widgets]
            arm_cell_h = int(bento_grid[arm_key]["cell_h"])
            root_node: Dict[str, Any] = {
                "id": "root",
                "component": "RegionBento",
                "children": child_ids,
                "region": region_key,
                "layoutMode": "bento",
                "gridCols": eff_cols,
                "gridRows": eff_rows,
                "cellHpx": arm_cell_h,
                "domainTheme": plan.domain_theme,
                "placements": [
                    {**placement_by_id[w.id], "id": f"{surface_id}_{w.id}"}
                    for w in placed_widgets
                ],
                # Parallel primitive arrays guarantee span preservation across @a2ui/react child wrappers
                "gridColsList": [int(placement_by_id[w.id]["gridCol"]) for w in placed_widgets],
                "gridRowsList": [int(placement_by_id[w.id]["gridRow"]) for w in placed_widgets],
                "cellWList": [int(placement_by_id[w.id]["cellW"]) for w in placed_widgets],
                "cellHList": [int(placement_by_id[w.id]["cellH"]) for w in placed_widgets],
            }
            comp_nodes: List[Dict[str, Any]] = [root_node]
            for w, cid in zip(placed_widgets, child_ids):
                p = placement_by_id[w.id]
                cat = BENTO_WIDGET_CATALOG.get(w.widget_type, {})
                node: Dict[str, Any] = {
                    "id": cid,
                    "component": w.widget_type,
                    "widgetId": cid,
                    "title": w.title,
                    "subtitle": w.subtitle,
                    "scope": w.scope,
                    "dataPath": w.data_path,
                    "side": w.side,
                    "size": p["size"],
                    "cellW": int(p["cellW"]),
                    "cellH": int(p["cellH"]),
                    "gridCol": int(p["gridCol"]),
                    "gridRow": int(p["gridRow"]),
                    "allocatedWidthPx": int(p["allocatedW"]),
                    "allocatedHeightPx": int(p["allocatedH"]),
                    "minHeightPx": int(cat.get("min_h") or 104),
                    "aspectPreference": str(cat.get("aspect_preference") or "flexible"),
                    "domainTheme": plan.domain_theme,
                    "data": {"path": w.data_path},
                }
                if w.tool_config is not None:
                    node["toolConfig"] = w.tool_config.model_dump()
                comp_nodes.append(node)
        else:
            track_weights = [max(1, int(w.span or 6)) for w in widgets]
            min_heights = [
                int(w.min_height_px or WIDGET_REQUIREMENTS_CATALOG.get(w.widget_type, {}).get("min_h") or 155)
                for w in widgets
            ]
            track_modes = [
                "auto"
                if (
                    region_key != "bottom_middle"
                    and WIDGET_REQUIREMENTS_CATALOG.get(w.widget_type, {}).get("natural_size_mode") == "auto"
                )
                else "fr"
                for w in widgets
            ]
            comp_nodes = [
                {
                    "id": "root",
                    "component": "RegionBento",
                    "children": child_ids,
                    "region": region_key,
                    "domainTheme": plan.domain_theme,
                    "trackWeights": track_weights,
                    "minHeights": min_heights,
                    "trackModes": track_modes,
                }
            ]
            for w, cid in zip(widgets, child_ids):
                cat = WIDGET_REQUIREMENTS_CATALOG.get(w.widget_type, {})
                node = {
                    "id": cid,
                    "component": w.widget_type,
                    "widgetId": cid,
                    "title": w.title,
                    "subtitle": w.subtitle,
                    "scope": w.scope,
                    "dataPath": w.data_path,
                    "side": w.side,
                    "span": w.span,
                    "colSpan": w.col_span,
                    "rowSpan": w.row_span,
                    "heightTier": w.height_tier,
                    "minHeightPx": int(w.min_height_px or cat.get("min_h") or 160),
                    "aspectPreference": str(cat.get("aspect_preference") or "flexible"),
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
