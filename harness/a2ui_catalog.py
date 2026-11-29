"""
Official A2UI v0.9 Scientific Component Catalog & Skill Generator for GeoLLM.

Extends `a2ui.core.basic_catalog.v0_9.BasicCatalog` with typed, data-driven
scientific visualization primitives (`DistributionChart`, `TimeSeriesChart`,
`MatrixChart`, `ScatterChart`, `BoxPlotChart`, `ProfileChart`, `StatStrip`,
`BarList`, `Histogram`, `SparkChart`, `Grid`, `Badge`, `Metric`, `Callout`)
backed by ECharts on the frontend.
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
    """Typed, data-driven scientific visualization & layout primitives."""
    return {
        "Grid": _make_component_schema(
            "Grid",
            "Compact responsive multi-column grid container (1 to 4 columns).",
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
        "StatStrip": _make_component_schema(
            "StatStrip",
            (
                "Dense horizontal statistical readout strip (e.g. Mean, Median, Std, IQR, p5–p95) "
                "that replaces bulky KPI card grids. Bind via dataPath='/distribution/summary' or pass inline items."
            ),
            {
                "dataPath": {
                    "type": "string",
                    "description": "JSON pointer to a summary stats object (e.g. '/distribution/summary').",
                },
                "unit": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "items": {
                    "type": "array",
                    "description": "Optional inline array of {label, value, tone?} objects.",
                    "items": {"type": "object"},
                },
            },
            [],
        ),
        "DistributionChart": _make_component_schema(
            "DistributionChart",
            (
                "Interactive ECharts scientific distribution visualization: adaptive-bin histogram "
                "with optional Gaussian KDE density curve, mean/median/percentile markers, and live mask dimming. "
                "Bind via dataPath='/distribution'."
            ),
            {
                "title": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "dataPath": {
                    "type": "string",
                    "default": "/distribution",
                    "description": "JSON pointer to distribution dataset {bins, kde, summary, unit}.",
                },
                "unit": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "showKde": {"type": "boolean", "default": True},
                "showPercentiles": {"type": "boolean", "default": True},
                "height": {"type": "integer", "minimum": 110, "maximum": 320, "default": 175},
            },
            [],
        ),
        "TimeSeriesChart": _make_component_schema(
            "TimeSeriesChart",
            (
                "Interactive ECharts temporal trajectory chart with axes, hover tooltips, optional linear trend, "
                "and timeline playhead sync. Bind via dataPath='/timeline' or '/datasets/<name>'."
            ),
            {
                "title": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "dataPath": {
                    "type": "string",
                    "description": "JSON pointer to {values: number[], labels: string[], unit?: string}.",
                },
                "values": {"type": "array", "items": {"type": "number"}},
                "labels": {"type": "array", "items": {"type": "string"}},
                "unit": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "bindTimeline": {"type": "boolean", "default": False},
                "showTrend": {"type": "boolean", "default": True},
                "height": {"type": "integer", "minimum": 110, "maximum": 300, "default": 165},
            },
            [],
        ),
        "MatrixChart": _make_component_schema(
            "MatrixChart",
            (
                "Interactive ECharts 2D heatmap for land-cover transition matrices or classification confusion matrices. "
                "Bind via dataPath='/datasets/matrix_<name>'."
            ),
            {
                "title": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "dataPath": {
                    "type": "string",
                    "description": "JSON pointer to {row_labels, col_labels, cells, unit, max_val}.",
                },
                "unit": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "height": {"type": "integer", "minimum": 140, "maximum": 340, "default": 200},
            },
            [],
        ),
        "ScatterChart": _make_component_schema(
            "ScatterChart",
            (
                "Interactive ECharts bivariate scatter plot with OLS linear regression line and Pearson r / R² readout. "
                "Bind via dataPath='/datasets/bivariate_scatter'."
            ),
            {
                "title": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "dataPath": {
                    "type": "string",
                    "description": "JSON pointer to {points, x_label, y_label, pearson_r, r2, slope, intercept}.",
                },
                "height": {"type": "integer", "minimum": 130, "maximum": 320, "default": 185},
            },
            [],
        ),
        "BoxPlotChart": _make_component_schema(
            "BoxPlotChart",
            (
                "Interactive ECharts 5-number boxplot comparing distributions across raster bands or classes. "
                "Bind via dataPath='/datasets/band_boxplot'."
            ),
            {
                "title": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "dataPath": {
                    "type": "string",
                    "description": "JSON pointer to {categories, boxes, means, unit}.",
                },
                "unit": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "height": {"type": "integer", "minimum": 130, "maximum": 300, "default": 175},
            },
            [],
        ),
        "ProfileChart": _make_component_schema(
            "ProfileChart",
            "Interactive ECharts spatial cross-section / elevation transect chart.",
            {
                "title": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "dataPath": {"type": "string"},
                "unit": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "height": {"type": "integer", "minimum": 110, "maximum": 260, "default": 150},
            },
            [],
        ),
        "CumulativeChart": _make_component_schema(
            "CumulativeChart",
            (
                "Interactive ECharts empirical CDF (Cumulative Distribution & Exceedance) curve "
                "with p10/p25/p50/p75/p90/p95 percentile markers. Bind via dataPath='/cdf'."
            ),
            {
                "title": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "dataPath": {
                    "type": "string",
                    "default": "/cdf",
                    "description": "JSON pointer to CDF dataset {x, y, markers, unit}.",
                },
                "unit": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "height": {"type": "integer", "minimum": 130, "maximum": 300, "default": 185},
            },
            [],
        ),
        "OutputFilesTable": _make_component_schema(
            "OutputFilesTable",
            (
                "Interactive workspace output files & metrics inspector table. Clicking any raster row "
                "switches the dashboard's active file dynamically. Bind via dataPath='/output_files'."
            ),
            {
                "dataPath": {
                    "type": "string",
                    "default": "/output_files",
                    "description": "JSON pointer to the array of workspace output files.",
                },
            },
            [],
        ),
        "BarList": _make_component_schema(
            "BarList",
            (
                "Interactive horizontal bar list for class shares, transitions, rankings, or vector toggles. "
                "Bind via dataPath (e.g. '/classes', '/vectors', '/datasets/<name>')."
            ),
            {
                "dataPath": {
                    "type": "string",
                    "description": "JSON pointer into the surface data model, e.g. '/classes', '/vectors', '/datasets/<name>'.",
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
                },
                "searchable": {"type": "boolean", "default": False},
                "maxVisible": {"type": "integer", "default": 6},
            },
            [],
        ),
        "SparkChart": _make_component_schema(
            "SparkChart",
            (
                "Compact ECharts time-series area/line chart (alias for compact TimeSeriesChart). "
                "Bind via dataPath (e.g. '/timeline' or '/datasets/<name>')."
            ),
            {
                "title": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "dataPath": {"type": "string"},
                "values": {"type": "array", "items": {"type": "number"}},
                "labels": {"type": "array", "items": {"type": "string"}},
                "unit": {"$ref": f"{_COMMON_TYPES}/DynamicString"},
                "bindTimeline": {"type": "boolean", "default": False},
            },
            [],
        ),
        "Histogram": _make_component_schema(
            "Histogram",
            "ECharts numeric value distribution bar chart that dims bins outside active mask thresholds. Bind via dataPath='/histogram' or '/distribution'.",
            {
                "dataPath": {"type": "string", "default": "/histogram"},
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
    """Return the singleton GeoLLM A2UI v0.9 Catalog (BasicCatalog + scientific primitives)."""
    global _CATALOG_CACHE
    if _CATALOG_CACHE is not None:
        return _CATALOG_CACHE

    base_doc = copy.deepcopy(BasicCatalog().to_json())
    base_doc["catalogId"] = GEOLLM_CATALOG_ID
    base_doc["title"] = "GeoLLM Scientific Generative UI Catalog"
    base_doc["description"] = (
        "Typed scientific visualization and control primitives for dynamically composing "
        "geospatial workstations around an interactive 3D Globe."
    )
    comps = base_doc.setdefault("components", {})
    for unused in ("AudioPlayer", "Video", "DateTimeInput", "Modal"):
        comps.pop(unused, None)
    comps.update(_extra_atomic_components())

    if isinstance(base_doc.get("$defs"), dict):
        base_doc["$defs"].pop("anyComponent", None)

    _CATALOG_CACHE = Catalog.from_json(
        base_doc,
        protocol_version="v0.9",
        catalog_id=GEOLLM_CATALOG_ID,
    )
    return _CATALOG_CACHE


def create_express_format(surface_id: str = "widget_scope") -> ExpressFormat:
    """Create an official a2ui-agent-sdk ExpressFormat for a widget surface."""
    return ExpressFormat(
        catalogs=[get_geollm_a2ui_catalog()],
        surface_id=surface_id,
        version="v0.9",
    )


def generate_a2ui_hud_skill(write_to_disk: bool = True) -> str:
    """Compile the GeoLLM A2UI Express skill via a2ui.skill.generator.SkillGenerator."""
    fmt = create_express_format(surface_id="widget_scope")
    skill = SkillGenerator(fmt).generate_skill(
        name="a2ui-hud",
        description=(
            "Dynamically compose interactive, scientifically grounded A2UI v0.9 dashboards "
            "around the GeoLLM 3D Globe using ECharts-backed scientific primitives."
        ),
    )
    extra_rules = """
## GeoLLM Dynamic Spatial Composition Contract

You design scientific geospatial workstations framing a prominent, unobstructed central 3D Globe.
**Do NOT assume 3 fixed columns.** Place widgets dynamically around the globe using `<a2ui>` attributes:
- `role`: `metrics` | `distribution` | `analysis` | `matrix` | `scatter` | `temporal` | `comparison` | `legend` | `controls` | `findings` | `metadata`
- `placement`: `top` | `bottom` | `left` | `right` | `top-left` | `top-right` | `bottom-left` | `bottom-right` | `auto`
- `priority`: `hero` (larger visual real estate) | `standard` | `compact`
- `size`: `compact` | `standard` | `wide`

### Scientific Design Rules
1. **Prefer Data-Driven Charts over KPI/Text Walls:** Use `DistributionChart` (histogram + KDE + quantiles), `TimeSeriesChart`, `MatrixChart` (2D transition/confusion heatmap), `ScatterChart` (correlation + OLS), `BoxPlotChart`, and `StatStrip` bound to real `dataPath` pointers.
2. **Never Fabricate Measurements:** Every chart and stat must bind to verified `/distribution`, `/classes`, `/histogram`, `/timeline`, `/vectors`, or `/datasets/<name>` data.
3. **Zero Redundancy:** Never duplicate the same dataset or metric in two widgets.
4. **Output Format:** Wrap each widget in `<a2ui role="..." placement="..." priority="..." size="...">root = Card(Column([...]))</a2ui>`.
"""
    full_md = skill.content.rstrip() + "\n" + extra_rules.lstrip()
    if write_to_disk:
        SKILL_OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
        SKILL_OUTPUT_PATH.write_text(full_md, encoding="utf-8")
    return full_md
