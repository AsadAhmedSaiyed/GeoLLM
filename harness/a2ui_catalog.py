"""
Official A2UI v0.9 Atomic Catalog & Skill Generator for GeoLLM.

Extends `a2ui.core.basic_catalog.v0_9.BasicCatalog` with lightweight, atomic
scientific data primitives (`Grid`, `Badge`, `Metric`, `BarList`, `SparkChart`,
`Histogram`, `Callout`) — zero hardcoded domain dashboard cards.

Uses `a2ui.skill.generator.SkillGenerator` to compile the catalog + Express DSL
grammar into `harness/skills/a2ui_hud/SKILL.md` for both the coding agent and
the live Dynamic UI Engine.
"""

from __future__ import annotations

import copy
from pathlib import Path
from typing import Any, Dict, List

from a2ui.core.basic_catalog.v0_9 import BasicCatalog
from a2ui.core.catalog.catalog import Catalog
from a2ui.inference_formats.express import ExpressFormat
from a2ui.skill.generator import SkillGenerator

GEOLLM_CATALOG_ID = "https://geollm.local/a2ui/v0_9/catalog.json"
SKILL_OUTPUT_PATH = Path(__file__).parent / "skills" / "a2ui_hud" / "SKILL.md"

_CATALOG_CACHE: Any = None


_COMMON_TYPES = "https://a2ui.org/specification/v0_9/common_types.json#/$defs"


def _make_component_schema(
    name: str,
    description: str,
    properties: Dict[str, Any],
    required: List[str],
) -> Dict[str, Any]:
    """Build a valid A2UI v0.9 component schema matching BasicCatalog's structure."""
    full_props: Dict[str, Any] = {"component": {"const": name}}
    full_props.update(properties)
    return {
        "type": "object",
        "description": description,
        "allOf": [
            {"$ref": f"{_COMMON_TYPES}/ComponentCommon"},
            {"$ref": "#/$defs/CatalogComponentCommon"},
            {
                "type": "object",
                "properties": full_props,
                "required": ["component", *required],
            },
        ],
        "unevaluatedProperties": False,
    }


def _extra_atomic_components() -> Dict[str, Any]:
    """Atomic, generic UI primitives (no pre-built domain cards)."""
    return {
        "Grid": _make_component_schema(
            "Grid",
            "Compact responsive multi-column grid container (2 or 3 columns).",
            {
                "columns": {"type": "integer", "minimum": 1, "maximum": 4, "default": 2},
                "children": {"$ref": f"{_COMMON_TYPES}/ChildList"},
            },
            ["children"],
        ),
        "Badge": _make_component_schema(
            "Badge",
            "Compact monospace status or metric pill.",
            {
                "text": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "tone": {
                    "type": "string",
                    "enum": ["sky", "teal", "amber", "rose", "neutral", "default"],
                    "default": "sky",
                },
            },
            ["text"],
        ),
        "Metric": _make_component_schema(
            "Metric",
            "Compact single KPI tile with label, monospace value, and optional subtitle.",
            {
                "label": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "value": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "sub": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "tone": {
                    "type": "string",
                    "enum": ["sky", "teal", "amber", "rose", "neutral", "default"],
                    "default": "sky",
                },
            },
            ["label", "value"],
        ),
        "BarList": _make_component_schema(
            "BarList",
            (
                "Generic horizontal bar list for class shares, surface transitions, or vector counts. "
                "Bind to a verified data model array via dataPath (e.g. '/classes', '/vectors', '/transitions') "
                "OR pass inline items=[{id, label, value, unit, color}]. "
                "When interactiveAction is 'toggle_class' or 'toggle_vector', each row renders a live toggle checkbox bound to the 3D Globe."
            ),
            {
                "dataPath": {
                    "type": "string",
                    "description": "JSON pointer into the surface data model, e.g. '/classes', '/vectors', '/transitions'.",
                },
                "items": {
                    "type": "array",
                    "description": "Optional inline array of {id, label, value, unit?, color?, group?} objects.",
                    "items": {"type": "object"},
                },
                "interactiveAction": {
                    "type": "string",
                    "enum": ["none", "toggle_class", "toggle_vector", "focus_feature"],
                    "default": "none",
                    "description": "Action dispatched when a row is clicked: 'toggle_class' | 'toggle_vector' | 'focus_feature' | 'none'",
                },
                "searchable": {"type": "boolean", "default": False},
                "maxVisible": {"type": "integer", "default": 6},
            },
            [],
        ),
        "SparkChart": _make_component_schema(
            "SparkChart",
            (
                "Generic compact SVG area/line chart for time-series trends, elevation profiles, "
                "or spectral curves. Bind via dataPath (e.g. '/timeline') or pass inline values/labels. "
                "Set bindTimeline=true to sync playhead with the active timeline frame."
            ),
            {
                "title": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "dataPath": {
                    "type": "string",
                    "description": "JSON pointer to {values: number[], labels: string[], unit?: string} in the data model (e.g. '/timeline').",
                },
                "values": {
                    "type": "array",
                    "items": {"type": "number"},
                    "description": "Optional inline numeric series.",
                },
                "labels": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Optional inline x-axis labels.",
                },
                "unit": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "bindTimeline": {"type": "boolean", "default": False},
            },
            [],
        ),
        "Histogram": _make_component_schema(
            "Histogram",
            "Generic numeric value distribution bar chart that dims bins outside active mask thresholds. Bind via dataPath='/histogram'.",
            {
                "dataPath": {
                    "type": "string",
                    "default": "/histogram",
                    "description": "JSON pointer to bins array [{label, min, max, pct}] in the data model.",
                },
                "unit": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
            },
            [],
        ),
        "Callout": _make_component_schema(
            "Callout",
            "Compact scientific note or caveat box.",
            {
                "title": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "text": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "tone": {"type": "string", "enum": ["info", "warn", "neutral"], "default": "info"},
            },
            ["text"],
        ),
    }


def get_geollm_a2ui_catalog():
    """Return the singleton GeoLLM A2UI v0.9 Catalog (BasicCatalog + atomic scientific atoms)."""
    global _CATALOG_CACHE
    if _CATALOG_CACHE is not None:
        return _CATALOG_CACHE

    base_doc = copy.deepcopy(BasicCatalog().to_json())
    base_doc["catalogId"] = GEOLLM_CATALOG_ID
    base_doc["title"] = "GeoLLM Atomic Scientific UI Catalog"
    base_doc["description"] = (
        "Atomic shadcn/ui primitives for dynamically composing scientific geospatial HUDs "
        "around an interactive 3D Globe."
    )
    comps = base_doc.setdefault("components", {})
    # Prune heavy media components unused in the HUD so the LLM prompt stays lean & focused
    for unused in ("AudioPlayer", "Video", "DateTimeInput", "Modal"):
        comps.pop(unused, None)
    comps.update(_extra_atomic_components())

    # Remove BasicCatalog's closed anyComponent union so Catalog.from_json derives it from all registered components
    if isinstance(base_doc.get("$defs"), dict):
        base_doc["$defs"].pop("anyComponent", None)

    _CATALOG_CACHE = Catalog.from_json(
        base_doc,
        protocol_version="v0.9",
        catalog_id=GEOLLM_CATALOG_ID,
    )
    return _CATALOG_CACHE


def create_express_format(surface_id: str = "globe_left") -> ExpressFormat:
    """Create an official a2ui-agent-sdk ExpressFormat for a target perimeter zone surface."""
    return ExpressFormat(
        catalogs=[get_geollm_a2ui_catalog()],
        surface_id=surface_id,
        version="v0.9",
    )


def generate_a2ui_hud_skill(write_to_disk: bool = True) -> str:
    """Compile the GeoLLM A2UI Express skill via a2ui.skill.generator.SkillGenerator."""
    fmt = create_express_format(surface_id="globe_left")
    skill = SkillGenerator(fmt).generate_skill(
        name="a2ui-hud",
        description=(
            "Dynamically compose interactive, scientific A2UI Express widgets around "
            "the GeoLLM 3D Globe using atomic shadcn/ui primitives."
        ),
    )
    extra_rules = """
## GeoLLM 3-Zone Perimeter Bento Grid Contract

You design interactive scientific HUDs around an unobstructed center 3D Globe using **3 A2UI surfaces**:
- `globe_left` — Left vertical column (320px wide)
- `globe_bottom` — Lower-middle horizontal shelf (wide; use `Grid(columns=2, [...])` for 2 side-by-side cards!)
- `globe_right` — Right column below `Analysis Overlays` (310px wide)

### Strict Design Rules
1. **No fixed widget count:** Create as many cards as the real data and screen space justify (typically 3–7 cards total distributed evenly across `globe_left`, `globe_bottom`, and `globe_right`).
2. **Never leave `globe_bottom` empty** when `globe_left` or `globe_right` has 2+ cards — move wide analytical, comparison, infrastructure, or Explainable AI cards into `globe_bottom` so all 3 zones balance cleanly without overflowing.
3. **Time-Series Rule:** ONLY compose a Time-Series player (`SparkChart(bindTimeline=true)` + `Slider` + Play/Pause `Button` + speed `ChoicePicker`) when `timeline_requested` is `true` (explicitly asked by the user). Otherwise, use `globe_bottom` for analytical/domain widgets.
4. **Zero Duplication:** Never repeat the same metric or class list in two widgets. Combine class percentages + interactive map toggles inside a single `BarList(interactiveAction="toggle_class")`.
5. **Real Scientific Actions:** Bind interactive controls to GeoLLM's real globe actions:
   - `Event("set_cmap", {"cmap": ...})` (palettes: `viridis`, `plasma`, `terrain`, `Greens`, `Blues`, `inferno`, `Spectral`, `grayscale`)
   - `Event("set_mask_below", {"value": ...})`, `Event("set_mask_above", {"value": ...})`, `Event("reset_filters")`
   - `Event("set_stretch_min", {"value": ...})`, `Event("set_stretch_max", {"value": ...})`
   - `Event("set_band", {"band": ...})`
   - `Event("toggle_explain")` (click-to-explain pixel probe), `Event("toggle_nodata")` (highlight gaps)
   - `Event("isolate_changes")` (hide unchanged transition classes)
   - `Event("timeline_toggle_play")`, `Event("timeline_seek", {"index": ...})`, `Event("timeline_speed", {"ms": ...})`
   - `Event("ask_ai", {"prompt": "..."})`
6. **Output Format:** Wrap each surface in `<a2ui surface="globe_left">...</a2ui>`, `<a2ui surface="globe_bottom">...</a2ui>`, and `<a2ui surface="globe_right">...</a2ui>`. Every block MUST define `root = ...`.
"""
    full_md = skill.content.rstrip() + "\n" + extra_rules.lstrip()
    if write_to_disk:
        SKILL_OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
        SKILL_OUTPUT_PATH.write_text(full_md, encoding="utf-8")
    return full_md
