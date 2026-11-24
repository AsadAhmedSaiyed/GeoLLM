"""
Deterministic Semantic Layout Engine for GeoLLM A2UI v0.9 Surfaces.

Separates **scientific content selection** (decided dynamically by the LLM or
evidence-driven synthesizer with zero fixed widget count) from **spatial
placement, sizing, and viewport balancing**:

- LEFT (`globe_left`): `metrics`, `analysis`, `findings`
- RIGHT (`globe_right`, below `Analysis Overlays`): `legend`, `controls`, `metadata`
- BOTTOM (`globe_bottom`, single natural-height horizontal row — no scrollbox):
  `temporal`, `comparison`, `wide` cards, plus rebalanced analytical cards so all
  3 perimeter zones frame the center 3D Globe without overlap or empty voids.
"""

from __future__ import annotations

import copy
from dataclasses import dataclass
from typing import Any, Dict, List, Set

from harness.a2ui_catalog import GEOLLM_CATALOG_ID

VALID_ROLES = {
    "metrics",
    "analysis",
    "findings",
    "controls",
    "legend",
    "metadata",
    "temporal",
    "comparison",
}

VALID_SIZES = {"compact", "standard", "wide"}


@dataclass
class CompiledSemanticWidget:
    widget_id: str
    role: str
    size: str
    components: List[Dict[str, Any]]
    estimated_height_px: int


def estimate_widget_height_px(components: List[Dict[str, Any]]) -> int:
    """Estimate rendered vertical height of a compiled A2UI card from its atomic nodes."""
    h = 44  # base Card padding + header
    metric_count = 0
    for c in components:
        ctype = c.get("component")
        if ctype == "Metric":
            metric_count += 1
        elif ctype == "BarList":
            max_vis = int(c.get("maxVisible") or 5)
            h += min(max_vis, 6) * 26 + 16
        elif ctype == "Histogram":
            h += 82
        elif ctype == "SparkChart":
            h += 88
        elif ctype == "Slider":
            h += 38
        elif ctype == "ChoicePicker":
            h += 44
        elif ctype == "Callout":
            h += 54
        elif ctype == "Button":
            h += 14
        elif ctype == "Text":
            if c.get("variant") not in ("h1", "h2", "h3", "h4"):
                h += 18
    if metric_count:
        rows = (metric_count + 1) // 2
        h += rows * 54
    return max(92, min(h, 340))


def _namespace_widget_components(
    prefix: str,
    components: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """
    Prefix all component IDs and internal child references in `components` with
    `{prefix}_` so multiple independently compiled `root = Card(...)` trees can
    be merged cleanly into a single A2UI surface without ID collisions.
    """
    known_ids: Set[str] = {str(c["id"]) for c in components if isinstance(c, dict) and "id" in c}
    out: List[Dict[str, Any]] = []

    def _remap_id(val: Any) -> Any:
        if isinstance(val, str) and val in known_ids:
            return f"{prefix}_{val}"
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


def _build_surface_wire_messages(
    surface_id: str,
    widgets: List[CompiledSemanticWidget],
    data_model: Dict[str, Any],
    use_grid: bool = False,
    grid_columns: int = 2,
) -> List[Dict[str, Any]]:
    """Assemble official A2UI v0.9 wire messages for a single perimeter surface."""
    if not widgets:
        return []

    merged_components: List[Dict[str, Any]] = []
    child_root_ids: List[str] = []

    for idx, w in enumerate(widgets):
        prefix = f"{surface_id}_w{idx}"
        namespaced = _namespace_widget_components(prefix, w.components)
        if not namespaced:
            continue
        root_id = f"{prefix}_root"
        if not any(c.get("id") == root_id for c in namespaced):
            root_id = str(namespaced[0]["id"])
        child_root_ids.append(root_id)
        merged_components.extend(namespaced)

    if not child_root_ids:
        return []

    if use_grid:
        cols = max(1, min(4, grid_columns, len(child_root_ids)))
        root_container: Dict[str, Any] = {
            "id": "root",
            "component": "Grid",
            "columns": cols,
            "children": child_root_ids,
        }
    else:
        root_container = {
            "id": "root",
            "component": "Column",
            "children": child_root_ids,
        }

    all_components = [root_container, *merged_components]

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
                "components": all_components,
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
    Deterministically place and balance `widgets` across `globe_left`,
    `globe_bottom`, and `globe_right` based on semantic roles and viewport `(vw, vh)`.
    """
    side_col_w = max(272, min(336, int(vw * 0.21)))
    bottom_avail_w = max(320, vw - (side_col_w * 2) - 96)
    # Single horizontal row capacity in globe_bottom (never wraps into multi-row scrollbox!)
    max_bottom_cols = max(1, min(3, bottom_avail_w // 285))

    left_budget_px = max(340, vh - 92)
    # Right column shares space below Analysis Overlays (~300px)
    right_budget_px = max(220, vh - 365)

    left_bucket: List[CompiledSemanticWidget] = []
    bottom_bucket: List[CompiledSemanticWidget] = []
    right_bucket: List[CompiledSemanticWidget] = []

    # 1. Initial semantic routing
    for w in widgets:
        r = w.role if w.role in VALID_ROLES else "analysis"
        if r in ("temporal", "comparison") or w.size == "wide":
            bottom_bucket.append(w)
        elif r in ("controls", "legend", "metadata"):
            right_bucket.append(w)
        else:
            # metrics, analysis, findings
            left_bucket.append(w)

    # 2. Prevent globe_bottom from exceeding single-row horizontal capacity (`max_bottom_cols`)
    # so it NEVER wraps into a tall multi-row block over the center 3D Globe.
    # Prioritize keeping primary `temporal` (timeline player/trend) and `comparison` cards in globe_bottom!
    bottom_bucket.sort(
        key=lambda x: (
            0 if x.role == "temporal" else (1 if x.role == "comparison" else 2),
            -x.estimated_height_px,
        )
    )
    while len(bottom_bucket) > max_bottom_cols:
        spill = bottom_bucket.pop()
        left_h = sum(x.estimated_height_px for x in left_bucket)
        right_h = sum(x.estimated_height_px for x in right_bucket)
        if left_h <= right_h + 140:
            left_bucket.append(spill)
        else:
            right_bucket.append(spill)

    # 3. Rebalance if right column exceeds comfortable budget while bottom or left has room
    while len(right_bucket) > 1 and sum(x.estimated_height_px for x in right_bucket) > right_budget_px:
        # Prefer keeping `controls` and interactive `legend` in right_bucket and moving `metadata`
        move_idx = next(
            (i for i in range(len(right_bucket) - 1, -1, -1) if right_bucket[i].role not in ("controls", "legend")),
            next(
                (i for i in range(len(right_bucket) - 1, -1, -1) if right_bucket[i].role != "controls"),
                len(right_bucket) - 1,
            ),
        )
        moved = right_bucket.pop(move_idx)
        if len(bottom_bucket) < max_bottom_cols and moved.estimated_height_px <= 235:
            bottom_bucket.append(moved)
        else:
            left_bucket.append(moved)

    # 4. Rebalance if left column overflows OR if bottom shelf has empty slots while left has >= 2 widgets
    while (
        len(bottom_bucket) < max_bottom_cols
        and len(left_bucket) >= 2
        and (
            len(bottom_bucket) == 0
            or sum(x.estimated_height_px for x in left_bucket) > left_budget_px
            or len(left_bucket) >= 3
        )
    ):
        # Pick findings/comparison/metrics card from end of left_bucket that fits cleanly in bottom row
        cand_idx = next(
            (i for i in range(len(left_bucket) - 1, 0, -1) if left_bucket[i].estimated_height_px <= 240),
            len(left_bucket) - 1,
        )
        bottom_bucket.append(left_bucket.pop(cand_idx))

    # 5. Assemble official A2UI v0.9 wire messages for all populated surfaces
    wire_messages: List[Dict[str, Any]] = []
    wire_messages.extend(_build_surface_wire_messages("globe_left", left_bucket, data_model, use_grid=False))
    wire_messages.extend(
        _build_surface_wire_messages(
            "globe_bottom",
            bottom_bucket,
            data_model,
            use_grid=True,
            grid_columns=max(1, len(bottom_bucket)),
        )
    )
    wire_messages.extend(_build_surface_wire_messages("globe_right", right_bucket, data_model, use_grid=False))

    return {
        "wire_messages": wire_messages,
        "zone_counts": {
            "globe_left": len(left_bucket),
            "globe_bottom": len(bottom_bucket),
            "globe_right": len(right_bucket),
            "total": len(left_bucket) + len(bottom_bucket) + len(right_bucket),
        },
        "bottom_columns": max(1, len(bottom_bucket)) if bottom_bucket else 0,
    }
