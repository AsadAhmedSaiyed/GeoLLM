"""
Flexible 2D Spatial Composition & A2UI v0.9 Surface Assembler for GeoLLM.

Replaces the legacy 3-column fixed-bucket layout with a **per-widget A2UI surface
architecture** that preserves the LLM's spatial intent (`placement`, `priority`,
`size`, `role`) while giving the frontend's responsive 2D CSS Grid constraint
solver full freedom to place widgets around a protected central 3D Globe safe-zone
(top, bottom, left, right, or corners) without overlaps or empty voids.
"""

from __future__ import annotations

import copy
from dataclasses import dataclass
from typing import Any, Dict, List, Set

from harness.a2ui_catalog import GEOLLM_CATALOG_ID

VALID_ROLES = {
    "metrics",
    "distribution",
    "analysis",
    "matrix",
    "scatter",
    "findings",
    "controls",
    "legend",
    "metadata",
    "temporal",
    "comparison",
}

VALID_SIZES = {"compact", "standard", "wide", "hero"}

VALID_PLACEMENTS = {
    "top",
    "bottom",
    "left",
    "right",
    "top-left",
    "top-right",
    "bottom-left",
    "bottom-right",
    "auto",
}

VALID_PRIORITIES = {"hero", "standard", "compact"}

VALID_ACCENTS = {"teal", "emerald", "sky", "cyan", "amber", "rose", "violet"}
VALID_VARIANTS = {"hero", "analytical", "control", "compact"}


@dataclass
class CompiledSemanticWidget:
    widget_id: str
    role: str
    size: str
    components: List[Dict[str, Any]]
    estimated_height_px: int = 180
    placement: str = "auto"
    priority: str = "standard"
    accent: str = "teal"
    variant: str = "analytical"


def estimate_widget_height_px(components: List[Dict[str, Any]]) -> int:
    """Estimate natural height hint (used only for aspect-ratio metadata, never hard cropping)."""
    h = 48
    metric_count = 0
    button_count = 0
    for c in components:
        ctype = c.get("component")
        if ctype == "Metric":
            metric_count += 1
        elif ctype == "StatStrip":
            h += 54
        elif ctype in ("DistributionChart", "TimeSeriesChart", "ScatterChart", "BoxPlotChart", "ProfileChart"):
            h += int(c.get("height") or 175) + 24
        elif ctype == "MatrixChart":
            h += int(c.get("height") or 200) + 24
        elif ctype == "BarList":
            max_vis = int(c.get("maxVisible") or 5)
            h += min(max_vis, 6) * 28 + 20
        elif ctype in ("Histogram", "SparkChart"):
            h += 150
        elif ctype == "Slider":
            h += 38
        elif ctype == "ChoicePicker":
            h += 44
        elif ctype == "Callout":
            h += 72
        elif ctype == "Button":
            button_count += 1
        elif ctype == "Text":
            if c.get("variant") not in ("h1", "h2", "h3", "h4"):
                text_val = str(c.get("text") or "")
                h += max(20, min(80, 16 + (len(text_val) // 52) * 14))
    if button_count:
        h += ((button_count + 1) // 2) * 34
    if metric_count:
        h += ((metric_count + 1) // 2) * 56
    return max(88, min(h, 460))


def _infer_visibility_rule(components: List[Dict[str, Any]]) -> str:
    """
    Determine if a widget depends on active-raster-specific data so the frontend
    spatial solver can cleanly omit it from grid allocation (zero empty voids!)
    whenever the user switches to an incompatible GeoTIFF.
    """
    for c in components:
        ctype = c.get("component")
        dp = str(c.get("dataPath") or "")
        if ctype == "BarList" and dp == "/classes":
            return "has_classes"
        if ctype == "BarList" and dp == "/vectors":
            return "has_vectors"
        if ctype in ("DistributionChart", "Histogram") and (not dp or dp in ("/distribution", "/histogram")):
            return "has_distribution"
        if ctype == "ChoicePicker":
            lbl = str(c.get("label") or "").lower()
            if "palette" in lbl or "color" in lbl:
                return "non_rgb_raster"
    return "always"


def _resolve_default_placement(w: CompiledSemanticWidget) -> str:
    """
    Map every widget strictly into `left`, `right`, or `bottom` so the middle
    (and upper-middle) viewport stays completely open for the 3D Globe.
    """
    p = w.placement if w.placement in VALID_PLACEMENTS else "auto"
    if p in ("left", "top-left", "bottom-left"):
        return "left"
    if p in ("right", "top-right", "bottom-right"):
        return "right"
    if p == "bottom":
        return "bottom"
    if p == "top":
        return "left"

    # Auto semantic routing across left / right / bottom
    if w.role in ("temporal", "comparison", "matrix", "scatter"):
        return "bottom"
    if w.role in ("legend", "controls", "metadata"):
        return "right"
    if w.role in ("metrics", "distribution", "analysis", "findings"):
        return "left"
    return "left"


def _namespace_widget_components(
    prefix: str,
    components: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """Namespace internal component IDs cleanly while preserving root='root'."""
    known_ids: Set[str] = {str(c["id"]) for c in components if isinstance(c, dict) and "id" in c}
    out: List[Dict[str, Any]] = []

    def _remap_id(val: Any) -> Any:
        if isinstance(val, str) and val in known_ids:
            return "root" if val == "root" else f"{prefix}_{val}"
        return val

    for comp in components:
        c = copy.deepcopy(comp)
        if "id" in c:
            c["id"] = _remap_id(c["id"])
        if "child" in c and isinstance(c["child"], str):
            c["child"] = _remap_id(c["child"])
        if "children" in c:
            ch = c["children"]
            if isinstance(ch, list):
                c["children"] = [_remap_id(x) for x in ch]
            elif isinstance(ch, dict) and isinstance(ch.get("explicitList"), list):
                ch["explicitList"] = [_remap_id(x) for x in ch["explicitList"]]
        if "tabs" in c and isinstance(c["tabs"], list):
            for tab in c["tabs"]:
                if isinstance(tab, dict) and isinstance(tab.get("child"), str):
                    tab["child"] = _remap_id(tab["child"])
        out.append(c)
    return out


def build_widget_surface_messages(
    surface_id: str,
    widget: CompiledSemanticWidget,
    data_model: Dict[str, Any],
) -> List[Dict[str, Any]]:
    """Assemble official A2UI v0.9 wire messages for a single independent widget surface."""
    namespaced = _namespace_widget_components(surface_id, widget.components)
    if not namespaced:
        return []
    return [
        {
            "version": "v0.9",
            "createSurface": {
                "surfaceId": surface_id,
                "catalogId": GEOLLM_CATALOG_ID,
            },
        },
        {
            "version": "v0.9",
            "updateComponents": {
                "surfaceId": surface_id,
                "components": namespaced,
            },
        },
        {
            "version": "v0.9",
            "updateDataModel": {
                "surfaceId": surface_id,
                "path": "/",
                "value": data_model,
            },
        },
    ]


def layout_semantic_widgets(
    widgets: List[CompiledSemanticWidget],
    data_model: Dict[str, Any],
    vw: int = 1440,
    vh: int = 900,
) -> Dict[str, Any]:
    """
    Build per-widget A2UI v0.9 wire messages and a declarative 2D spatial `layout_plan`
    around the central 3D Globe.

    Unlike the legacy 3-column packer, this does NOT force widgets into 3 merged
    surfaces or rip buttons between cards: each widget is its own A2UI surface
    with explicit spatial intent (`placement`, `priority`, `size`, `visibleWhen`),
    allowing the frontend's responsive 2D spatial grid to compose around the globe
    at any viewport size without re-invoking the LLM.
    """
    wire_messages: List[Dict[str, Any]] = []
    layout_plan: List[Dict[str, Any]] = []

    left_count = 0
    bottom_count = 0
    right_count = 0
    top_count = 0

    # Ensure balanced distribution across left, right, and bottom so all 3 perimeter
    # regions are utilized and none is overloaded while another sits empty.
    resolved_placements: List[str] = [_resolve_default_placement(w) for w in widgets]

    # Guarantee bottom-middle has at least 1–2 analytical/chart/tool widgets when >= 4 widgets exist
    bottom_indices = [i for i, p in enumerate(resolved_placements) if p == "bottom"]
    if not bottom_indices and len(widgets) >= 4:
        for idx in range(len(widgets) - 1, -1, -1):
            w = widgets[idx]
            if w.role in ("temporal", "comparison", "scatter", "matrix", "distribution", "analysis") and resolved_placements[idx] == "left":
                resolved_placements[idx] = "bottom"
                bottom_indices.append(idx)
                break

    # Cap bottom-middle to at most 3 side-by-side cards so charts stay wide and legible;
    # spill extras to whichever side rail (left or right) currently has fewer widgets.
    while len(bottom_indices) > 3:
        spill_idx = bottom_indices.pop()
        l_cnt = sum(1 for p in resolved_placements if p == "left")
        r_cnt = sum(1 for p in resolved_placements if p == "right")
        resolved_placements[spill_idx] = "left" if l_cnt <= r_cnt else "right"

    for idx, (w, placement) in enumerate(zip(widgets, resolved_placements)):
        surface_id = f"widget_{idx}_{w.role}"
        msgs = build_widget_surface_messages(surface_id, w, data_model)
        if not msgs:
            continue
        wire_messages.extend(msgs)

        has_chart = any(
            c.get("component")
            in (
                "DistributionChart",
                "TimeSeriesChart",
                "MatrixChart",
                "ScatterChart",
                "BoxPlotChart",
                "ProfileChart",
                "Histogram",
                "SparkChart",
            )
            for c in w.components
        )
        vis_rule = _infer_visibility_rule(w.components)
        eff_priority = w.priority if w.priority in VALID_PRIORITIES else ("hero" if w.size == "hero" else "standard")
        eff_size = w.size if w.size in VALID_SIZES else "standard"
        eff_accent = w.accent if w.accent in VALID_ACCENTS else "teal"
        eff_variant = w.variant if w.variant in VALID_VARIANTS else (
            "hero" if eff_priority == "hero" else ("control" if w.role in ("controls", "legend") else ("compact" if eff_size == "compact" else "analytical"))
        )
        # CSS grid fractional weight for asymmetric bottom-shelf & side-rail sizing
        fr_weight = 1.85 if (eff_priority == "hero" or eff_size == "hero") else (1.45 if eff_size == "wide" else (0.75 if eff_size == "compact" else 1.0))

        layout_plan.append({
            "surfaceId": surface_id,
            "widgetId": w.widget_id,
            "role": w.role,
            "placement": placement,
            "priority": eff_priority,
            "size": eff_size,
            "accent": eff_accent,
            "variant": eff_variant,
            "frWeight": fr_weight,
            "hasChart": has_chart,
            "estimatedHeightPx": w.estimated_height_px,
            "visibleWhen": vis_rule,
        })

        if placement in ("left", "top-left", "bottom-left"):
            left_count += 1
        elif placement in ("right", "top-right", "bottom-right"):
            right_count += 1
        elif placement == "top":
            top_count += 1
        else:
            bottom_count += 1

    return {
        "wire_messages": wire_messages,
        "layout_plan": layout_plan,
        "zone_counts": {
            "globe_left": left_count,
            "globe_bottom": bottom_count + top_count,
            "globe_right": right_count,
            "top": top_count,
            "bottom": bottom_count,
            "total": len(layout_plan),
        },
        "bottom_columns": max(1, min(3, bottom_count)) if bottom_count else 0,
    }
