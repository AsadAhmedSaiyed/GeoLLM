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
from harness.widget_catalog import (
    VALID_BENTO_SIZES,
    WIDGET_CATALOG,
    default_size_for_widget,
    parse_bento_size,
)

GEOLLM_SCIENCE_CATALOG_ID = "https://geollm.stellaria.ai/catalogs/science-v1.json"

SURFACE_LEFT = "region-left"
SURFACE_RIGHT = "region-right"
SURFACE_BOTTOM = "region-bottom"

WidgetSide = Literal["left", "right", "bottom"]

WidgetType = str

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
# Declarative 100-Widget Bento Requirements Catalog (from harness.widget_catalog)
# ---------------------------------------------------------------------------
WIDGET_REQUIREMENTS_CATALOG: Dict[str, Dict[str, Any]] = WIDGET_CATALOG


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
    widget_type: WidgetType = Field(description="Widget ID from the 100-widget GeoLLM geospatial catalog.")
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
        description="Display order along its side.",
    )
    size: Optional[str] = Field(
        default=None,
        description="Bento cell size token ('1x1','2x1','1x2','2x2','2x3','2x4','3x1','3x2','4x2').",
    )
    cell_w: int = Field(default=2, ge=1, le=6, description="Bento cell width.")
    cell_h: int = Field(default=2, ge=1, le=4, description="Bento cell height.")
    grid_col: Optional[int] = Field(default=None, ge=1, description="1-based start column inside side Bento grid.")
    grid_row: Optional[int] = Field(default=None, ge=1, description="1-based start row inside side Bento grid.")
    span: int = Field(
        default=6,
        description="Legacy proportional span weight (derived automatically from size when omitted).",
    )
    col_span: int = Field(
        default=6,
        description="Horizontal grid span for bottom side.",
    )
    row_span: int = Field(
        default=6,
        description="Vertical grid span for left/right sides.",
    )
    height_tier: Literal["sm", "md", "lg"] = Field(
        default="md",
        description="Derived visual density tier ('sm', 'md', 'lg') from Bento cell height.",
    )
    min_height_px: Optional[int] = Field(
        default=None,
        description="Minimum readable pixel height grounded from WIDGET_REQUIREMENTS_CATALOG.",
    )
    allocated_height_px: Optional[int] = Field(
        default=None,
        description="Computed pixel height for this widget from the live Bento grid.",
    )
    allocated_width_px: Optional[int] = Field(
        default=None,
        description="Computed pixel width for this widget from the live Bento grid.",
    )
    tool_config: Optional[ToolConfigSpec] = Field(
        default=None,
        description="Required when widget_type == 'ToolWorkbench'.",
    )

    @field_validator("widget_type")
    @classmethod
    def _validate_widget_type_in_catalog(cls, v: str) -> str:
        if v not in WIDGET_CATALOG:
            raise ValueError(f"Unknown widget_type '{v}'; must belong to the 100-widget catalog.")
        return v

    @field_validator("size")
    @classmethod
    def _validate_bento_size_format(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        s = str(v).strip().lower()
        if s not in VALID_BENTO_SIZES:
            raise ValueError(f"Invalid Bento size '{v}'; expected one of {VALID_BENTO_SIZES}.")
        return s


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
    def llm_output_json_schema(cls) -> Dict[str, Any]:
        """
        Clean JSON schema for the LLM prompt: removes backend-derived pixel/legacy
        fields and foregrounds Bento `size` (`1x1`, `2x1`, `1x2`, `2x2`, `2x3`,
        `2x4`, `3x1`, `3x2`, `4x2`) + `side`.
        """
        schema = cls.model_json_schema()
        defs = schema.get("$defs") or {}
        w_def = defs.get("WidgetSpec")
        if isinstance(w_def, dict) and isinstance(w_def.get("properties"), dict):
            props = w_def["properties"]
            for redundant in (
                "col_span",
                "row_span",
                "cell_w",
                "cell_h",
                "span",
                "height_tier",
                "min_height_px",
                "allocated_height_px",
                "allocated_width_px",
            ):
                props.pop(redundant, None)
            if "size" in props and isinstance(props["size"], dict):
                props["size"] = {
                    "type": "string",
                    "enum": list(VALID_BENTO_SIZES),
                    "description": "Bento cell dimensions (WxH) chosen from this widget_type's supported_sizes.",
                }
            req = list(w_def.get("required") or [])
            for f_name in ("side", "order", "size"):
                if f_name not in req:
                    req.append(f_name)
            w_def["required"] = req
        return schema


def compute_bento_grid(
    u_geometry: Optional[Dict[str, Any]],
    u_layout: ULayoutMode,
) -> Dict[str, Dict[str, int]]:
    """
    Compute discrete 2D Bento cell grids for `left`, `right`, and `bottom`:
    - `left`: 2 columns wide × dynamically calculated rows from available wing height
    - `right`: 2 columns wide × dynamically calculated rows below Analysis Overlays
    - `bottom`: dynamically calculated columns (4..10) × 2 rows tall
    """
    arms = compute_u_arm_dimensions(u_geometry, u_layout)
    gap = int(arms["left"]["gap_px"] or 10)

    def _side_rows(h_px: int, max_r: int) -> int:
        if h_px < 195:
            return 1
        return max(2, min(max_r, (h_px + gap) // 108))

    left_w, left_h = arms["left"]["width_px"], arms["left"]["height_px"]
    left_cols = 2
    left_rows = _side_rows(left_h, 8)
    left_cw = max(60, (left_w - gap) // left_cols)
    left_ch = max(48, (left_h - max(0, left_rows - 1) * gap) // left_rows)

    right_w, right_h = arms["right"]["width_px"], arms["right"]["height_px"]
    right_cols = 2
    right_rows = _side_rows(right_h, 6)
    right_cw = max(60, (right_w - gap) // right_cols)
    right_ch = max(48, (right_h - max(0, right_rows - 1) * gap) // right_rows)

    bot_w, bot_h = arms["bottom"]["width_px"], arms["bottom"]["height_px"]
    bot_rows = 2
    bot_cols = max(4, min(8, int(round((bot_w + gap) / 200.0))))
    bot_cw = max(80, (bot_w - max(0, bot_cols - 1) * gap) // bot_cols)
    bot_ch = max(56, (bot_h - gap) // bot_rows)

    return {
        "left": {
            "cols": left_cols,
            "rows": left_rows,
            "cell_w_px": left_cw,
            "cell_h_px": left_ch,
            "width_px": left_w,
            "height_px": left_h,
            "gap_px": gap,
        },
        "right": {
            "cols": right_cols,
            "rows": right_rows,
            "cell_w_px": right_cw,
            "cell_h_px": right_ch,
            "width_px": right_w,
            "height_px": right_h,
            "gap_px": gap,
        },
        "bottom": {
            "cols": bot_cols,
            "rows": bot_rows,
            "cell_w_px": bot_cw,
            "cell_h_px": bot_ch,
            "width_px": bot_w,
            "height_px": bot_h,
            "gap_px": gap,
        },
    }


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
    left_w = int(g.get("left_w") or 360)
    left_full_h = int(g.get("left_full_h") or g.get("left_h") or 780)
    right_w = int(g.get("right_w") or 360)
    right_full_h = int(g.get("right_full_h") or g.get("right_h") or 430)
    bottom_h = int(g.get("bottom_h") or 244)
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
        if w.widget_type != "ToolWorkbench"
        and WIDGET_CATALOG.get(w.widget_type, {}).get("family") != "glance"
    }
    charts_prev = {
        (w.widget_type, w.data_path)
        for w in prev_plan.widgets
        if w.widget_type != "ToolWorkbench"
        and WIDGET_CATALOG.get(w.widget_type, {}).get("family") != "glance"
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
    repair_minor_issues: bool = False,
) -> List[str]:
    """
    Pack widgets onto each occupied side's 2D Bento cell grid (`left`: 2×N,
    `right`: 2×M, `bottom`: K×2) without dropping/reordering widgets, compute exact
    pixel boxes (`allocated_width_px`, `allocated_height_px`), and return any
    size/fit/readability violations.
    """
    bento = compute_bento_grid(u_geometry, plan.u_layout)
    geom_errors: List[str] = []

    for side_name, side_widgets in (("left", plan.left), ("right", plan.right), ("bottom", plan.bottom_middle)):
        if not side_widgets:
            continue
        grid = bento[side_name]
        cols = grid["cols"]
        rows = grid["rows"]
        cw_px = grid["cell_w_px"]
        ch_px = grid["cell_h_px"]
        arm_w = grid["width_px"]
        arm_h = grid["height_px"]
        gap = grid["gap_px"]
        n = len(side_widgets)

        occupied: List[List[bool]] = [[False] * cols for _ in range(max(1, rows))]

        def _fits_at(r0: int, c0: int, wc: int, hc: int) -> bool:
            if r0 < 0 or c0 < 0 or c0 + wc > cols or r0 + hc > len(occupied):
                return False
            for rr in range(r0, r0 + hc):
                for cc in range(c0, c0 + wc):
                    if occupied[rr][cc]:
                        return False
            return True

        def _mark(r0: int, c0: int, wc: int, hc: int) -> None:
            while r0 + hc > len(occupied):
                occupied.append([False] * cols)
            for rr in range(r0, r0 + hc):
                for cc in range(c0, c0 + wc):
                    occupied[rr][cc] = True

        # Preserve order, and assign normalized bottom col_spans (sum=12) alongside Bento coordinates
        placed_cell_ws: List[int] = []

        for idx, w in enumerate(side_widgets):
            w.order = idx
            cat = WIDGET_REQUIREMENTS_CATALOG.get(w.widget_type, {})
            supported = list(cat.get("supported_sizes") or ["2x2"])
            min_w = int(cat.get("min_w") or 120)
            min_h = int(cat.get("min_h") or 92)
            w.min_height_px = min_h

            if w.size and w.size in VALID_BENTO_SIZES:
                sz_str = w.size
                cw, ch = parse_bento_size(sz_str)
                if sz_str not in supported:
                    if repair_minor_issues:
                        sz_str, cw, ch = default_size_for_widget(w.widget_type, side_name, int(w.span or 6))
                    else:
                        geom_errors.append(
                            f"Widget '{w.id}' ({w.widget_type}) uses size '{sz_str}' which is not in its supported_sizes {supported}."
                        )
            else:
                sz_str, cw, ch = default_size_for_widget(w.widget_type, side_name, int(w.span or 6))

            if cw > cols:
                if repair_minor_issues:
                    cand_fit = next(
                        (s for s in supported if parse_bento_size(s)[0] <= cols and parse_bento_size(s)[1] <= rows),
                        None,
                    )
                    if cand_fit:
                        sz_str = cand_fit
                        cw, ch = parse_bento_size(cand_fit)
                    else:
                        cw = cols
                else:
                    geom_errors.append(
                        f"Widget '{w.id}' ({w.widget_type}, size={cw}x{ch}) on '{side_name}' needs {cw} columns, "
                        f"but '{side_name}' only has {cols} Bento columns."
                    )

            if ch > rows:
                if side_name == "bottom" or not repair_minor_issues:
                    if repair_minor_issues:
                        cand_fit = next(
                            (s for s in supported if parse_bento_size(s)[0] <= cols and parse_bento_size(s)[1] <= rows),
                            None,
                        )
                        if cand_fit:
                            sz_str = cand_fit
                            cw, ch = parse_bento_size(cand_fit)
                        else:
                            ch = rows
                    else:
                        geom_errors.append(
                            f"Widget '{w.id}' ({w.widget_type}, size={cw}x{ch}) on '{side_name}' needs {ch} rows "
                            f"({ch * ch_px}px), which is below its minimum / exceeds '{side_name}' {rows}-row budget ({arm_h}px)."
                        )

            cw_clamped = min(cols, max(1, cw))
            # Check explicit LLM grid_col / grid_row first, then fall back to first-fit packing
            placed_r, placed_c = None, None
            if w.grid_col is not None and w.grid_row is not None:
                if _fits_at(w.grid_row - 1, w.grid_col - 1, cw_clamped, ch):
                    placed_r, placed_c = w.grid_row - 1, w.grid_col - 1
            if placed_r is None:
                for rr in range(len(occupied)):
                    for cc in range(0, cols - cw_clamped + 1):
                        if _fits_at(rr, cc, cw_clamped, ch):
                            placed_r, placed_c = rr, cc
                            break
                    if placed_r is not None:
                        break
            if placed_r is None:
                if side_name in ("left", "right") and repair_minor_issues:
                    # Scrollable vertical extension on side wings only during safe repair
                    placed_r = len(occupied)
                    placed_c = 0
                elif not repair_minor_issues:
                    geom_errors.append(
                        f"Widget '{w.id}' ({w.widget_type}, size={cw}x{ch}) does not fit in '{side_name}' "
                        f"({cols}x{rows} Bento grid, {arm_w}x{arm_h}px across {n} widgets); shrink widget sizes or move it to another side."
                    )
                    placed_r = len(occupied)
                    placed_c = 0
                else:
                    # Safe fallback inside bottom grid: place compact 1x2 at the end
                    placed_r, placed_c = 0, max(0, cols - cw_clamped)

            _mark(placed_r, placed_c, cw_clamped, ch)

            w.grid_row = placed_r + 1
            w.grid_col = placed_c + 1
            w.cell_w = cw_clamped
            w.cell_h = ch
            w.size = f"{cw_clamped}x{ch}"
            w.span = max(2, min(12, cw_clamped * 3 if side_name == "bottom" else ch * 3))
            w.height_tier = "lg" if ch >= 3 else ("sm" if ch == 1 else "md")
            placed_cell_ws.append(cw_clamped)

            if side_name == "bottom":
                w.row_span = 12
                alloc_w = cw_clamped * cw_px + max(0, cw_clamped - 1) * gap
                alloc_h = ch * ch_px + max(0, ch - 1) * gap
            else:
                w.col_span = cw_clamped
                w.row_span = ch * 3
                alloc_w = cw_clamped * cw_px + max(0, cw_clamped - 1) * gap
                alloc_h = ch * ch_px + max(0, ch - 1) * gap

            w.allocated_width_px = alloc_w
            w.allocated_height_px = alloc_h

            if alloc_w < (min_w - 12):
                geom_errors.append(
                    f"Widget '{w.id}' ({w.widget_type}, size={w.size}) on '{side_name}' gets {alloc_w}px width, "
                    f"which is below its minimum {min_w}px (side '{side_name}' has {arm_w}px total width across {n} widgets)."
                )
            if alloc_h < (min_h - 12):
                geom_errors.append(
                    f"Widget '{w.id}' ({w.widget_type}, size={w.size}) on '{side_name}' gets {alloc_h}px height, "
                    f"which is below its minimum {min_h}px (side '{side_name}' has {arm_h}px usable height across {n} widgets)."
                )

        # Normalize bottom col_spans to sum to 12 proportionally (for legacy layout DTO consumers)
        if side_name == "bottom" and side_widgets:
            tot_cw = sum(placed_cell_ws) or len(side_widgets)
            assigned = 0
            for idx, (w, cw_val) in enumerate(zip(side_widgets, placed_cell_ws)):
                if idx == len(side_widgets) - 1:
                    w.col_span = max(1, 12 - assigned)
                else:
                    cs = max(1, min(11, int(round(12 * (cw_val / tot_cw)))))
                    w.col_span = cs
                    assigned += cs

    return geom_errors


def validate_unified_plan(
    plan: DashboardPlan,
    evidence: Dict[str, Any],
    u_geometry: Optional[Dict[str, Any]] = None,
    previous_plan: Optional[DashboardPlan] = None,
    repair_minor_issues: bool = False,
) -> Tuple[DashboardPlan, List[str]]:
    """
    Pure constraint validator for the unified U-shaped dashboard plan.

    Checks:
    1. Non-empty widget list (at least 2 widgets total).
    2. Valid `data_path` against `evidence['dataset_manifest']` and compatible `widget_type`.
    3. No duplicate `data_path` across non-tool widgets.
    4. Exact U-shape geometry feasibility against `WIDGET_REQUIREMENTS_CATALOG`.
    5. On regeneration (`previous_plan` provided), checks that the new layout is genuinely
       different when alternatives exist.

    NEVER silently downgrades `u_layout`, NEVER overrides valid LLM widget types,
    and NEVER forces widget types onto specific sides.

    When `repair_minor_issues=True` (used only after corrective LLM retries are exhausted),
    repairs invalid data paths and grounds tool configs so the UI can still render safely.
    """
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

        if w.data_path in used_paths:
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
        # 2. Enforce global chart-type diversity across the ENTIRE dashboard (no duplicate DistributionPlot, DonutBreakdown, TimeSeriesPlot, etc.)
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
                )
                if unused_types:
                    errors.append(
                        f"Duplicate chart widget_type '{w.widget_type}' used by '{used_types[w.widget_type]}' and '{w.id}'. "
                        f"Each chart type may appear AT MOST ONCE across the dashboard. "
                        f"Replace '{w.id}' using one of the unused chart types available in DatasetManifest: {unused_types}."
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

        # 4. Require at least 3 analytical chart/gauge/spatial widgets when the manifest has >= 5 datasets
        chart_widgets = [
            w for w in plan.widgets
            if WIDGET_CATALOG.get(w.widget_type, {}).get("family") != "glance"
            and w.widget_type != "ToolWorkbench"
        ]
        if len(manifest) >= 5 and len(chart_widgets) < 3:
            errors.append(
                f"Dashboard has only {len(chart_widgets)} visual/chart widgets (excluding glance tiles & ToolWorkbench), "
                f"but {len(manifest)} datasets are available. Include at least 3 distinct visual/chart widgets "
                f"(5–8 total widgets mixing compact 1x1/2x1 tiles, 2x2 charts, and 2x3/3x2 hero panels)."
            )

    # Allocate 2D Bento cells & pixel geometry & check readability minimums
    geom = u_geometry or evidence.get("u_geometry") or evidence.get("viewport_budgets")
    geom_errors = _allocate_arm_pixels(plan, geom, repair_minor_issues=repair_minor_issues)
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
) -> DashboardPlan:
    """
    Backward-compatible entry point that validates and allocates pixels on the
    unified plan with safe minor-issue repair enabled (no forced downgrades or
    forced widget-to-side rules).
    """
    del variation_offset  # No longer used for deterministic overrides
    validated, _ = validate_unified_plan(
        plan,
        evidence,
        u_geometry=evidence.get("u_geometry") or evidence.get("viewport_budgets"),
        previous_plan=None,
        repair_minor_issues=True,
    )
    return validated


def compile_plan_to_a2ui_messages(
    plan: DashboardPlan,
    data_model: Dict[str, Any],
    u_geometry: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, Any]]:
    """
    Compile the validated unified `DashboardPlan` and `data_model` into official
    A2UI v0.9 protocol messages (`createSurface`, `updateDataModel`, `updateComponents`)
    for the 3 physical sides of the U-shaped canvas (`region-left`, `region-right`,
    `region-bottom`), emitting 2D Bento grid coordinates and sizes.
    """
    messages: List[Dict[str, Any]] = []
    bento = compute_bento_grid(u_geometry, plan.u_layout)
    meta_block = {
        "scientific_domain": plan.scientific_domain,
        "domain_theme": plan.domain_theme,
        "u_layout": plan.u_layout,
        "bento_grid": bento,
    }
    data_model["meta"] = meta_block
    enriched_model = {
        **data_model,
        "meta": meta_block,
    }

    region_map: List[Tuple[str, str, str, List[WidgetSpec]]] = [
        (SURFACE_LEFT, "left", "left", plan.left),
        (SURFACE_RIGHT, "right", "right", plan.right),
        (SURFACE_BOTTOM, "bottom_middle", "bottom", plan.bottom_middle),
    ]

    for surface_id, region_key, grid_key, widgets in region_map:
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

        grid_meta = bento[grid_key]
        child_ids = [f"{surface_id}_{w.id}" for w in widgets]
        placements = []
        for w, cid in zip(widgets, child_ids):
            placements.append({
                "id": cid,
                "gridCol": int(w.grid_col or 1),
                "gridRow": int(w.grid_row or 1),
                "cellW": int(w.cell_w or 2),
                "cellH": int(w.cell_h or 2),
                "size": str(w.size or f"{int(w.cell_w or 2)}x{int(w.cell_h or 2)}"),
            })
        max_col_extent = max((p["gridCol"] + p["cellW"] - 1 for p in placements), default=grid_meta["cols"])
        max_row_extent = max((p["gridRow"] + p["cellH"] - 1 for p in placements), default=grid_meta["rows"])
        eff_cols = max(1, max_col_extent) if grid_key == "bottom" else grid_meta["cols"]
        eff_rows = max(grid_meta["rows"], max_row_extent) if grid_key != "bottom" else 2

        track_weights = [max(1, int(w.span or 6)) for w in widgets]
        min_heights = [
            int(w.min_height_px or WIDGET_REQUIREMENTS_CATALOG.get(w.widget_type, {}).get("min_h") or 92)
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
        comp_nodes: List[Dict[str, Any]] = [
            {
                "id": "root",
                "component": "RegionBento",
                "children": child_ids,
                "region": region_key,
                "layoutMode": "bento",
                "gridCols": eff_cols,
                "gridRows": eff_rows,
                "cellWidthPx": grid_meta["cell_w_px"],
                "cellHeightPx": grid_meta["cell_h_px"],
                "placements": placements,
                "gridColsList": [p["gridCol"] for p in placements],
                "gridRowsList": [p["gridRow"] for p in placements],
                "cellWList": [p["cellW"] for p in placements],
                "cellHList": [p["cellH"] for p in placements],
                "domainTheme": plan.domain_theme,
                "trackWeights": track_weights,
                "minHeights": min_heights,
                "trackModes": track_modes,
            }
        ]
        for w, cid in zip(widgets, child_ids):
            cat = WIDGET_REQUIREMENTS_CATALOG.get(w.widget_type, {})
            node: Dict[str, Any] = {
                "id": cid,
                "component": w.widget_type,
                "widgetId": cid,
                "title": w.title,
                "subtitle": w.subtitle,
                "scope": w.scope,
                "dataPath": w.data_path,
                "side": w.side,
                "size": str(w.size or f"{int(w.cell_w or 2)}x{int(w.cell_h or 2)}"),
                "cellW": int(w.cell_w or 2),
                "cellH": int(w.cell_h or 2),
                "gridCol": int(w.grid_col or 1),
                "gridRow": int(w.grid_row or 1),
                "span": w.span,
                "colSpan": w.col_span,
                "rowSpan": w.row_span,
                "heightTier": w.height_tier,
                "minHeightPx": int(w.min_height_px or cat.get("min_h") or 92),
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
