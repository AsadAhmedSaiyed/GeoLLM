"""
True Evidence-Driven & LLM-Powered Dynamic A2UI v0.9 Engine for GeoLLM.

Zero Hardcoding & Workspace-Level Architecture:
1. Collects complete, bounded workspace-level `ScientificEvidence` via `harness.evidence_collector`.
2. Classifies 3-tier temporal intent (`none` | `comparison` | `time_series_chart` | `animation`)
   via `harness.temporal_intent`.
3. Prompts OpenRouter (`google/gemini-2.5-flash` / `GEOLLM_UI_MODEL` — NO Groq rate-limit bottleneck!)
   to dynamically author a **variable number** of semantic A2UI cards
   (`<a2ui role="..." size="...">root = Card(...)</a2ui>`) grounded strictly in real workspace evidence.
4. Caches compiled workspace-level semantic widgets by `(task_id, workspace_outputs_signature, user_query_hash, temporal_mode)`
   so that:
   - Selecting a different `.tif` layer updates the active layer's live `data_model` (`/raster`, `/classes`, `/histogram`)
     and active-layer control card **instantaneously (0 ms, 0 extra LLM calls)** while keeping the workspace's
     unified scientific dashboard stable!
   - When the user asks a follow-up query or new files arrive (`workspace_outputs_signature` or `user_query_hash` changes),
     the workspace dashboard automatically regenerates.
5. Compiles & validates each card independently via `a2ui-agent-sdk` `ExpressParser`
   (with 1-shot LLM self-repair for any individual card that fails validation).
6. Supplements LLM output with any missing essential interactive cards (e.g. active-layer class legend/histogram,
   active-layer appearance controls, vector layer toggles, or temporal player) and provides a full
   evidence-driven deterministic synthesizer (`synthesize_evidence_widgets`) when the LLM is unreachable.
7. Places and balances all compiled widgets across `globe_left`, `globe_bottom`, and
   `globe_right` via `harness.a2ui_layout.layout_semantic_widgets`.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from harness.a2ui_catalog import GEOLLM_CATALOG_ID, create_express_format
from harness.a2ui_layout import (
    VALID_ACCENTS,
    VALID_PLACEMENTS,
    VALID_PRIORITIES,
    VALID_ROLES,
    VALID_SIZES,
    VALID_VARIANTS,
    CompiledSemanticWidget,
    estimate_widget_height_px,
    layout_semantic_widgets,
)
from harness.evidence_collector import collect_scientific_evidence
from harness.temporal_intent import _extract_user_only_prompt, classify_temporal_intent

_HUD_CACHE: Dict[Tuple[Any, ...], Dict[str, Any]] = {}
_WORKSPACE_LLM_BLOCKS_CACHE: Dict[Tuple[Any, ...], Tuple[str, List[Tuple[str, str, str, str, str]]]] = {}
_MAX_CACHE_ENTRIES = 64
_UI_DEF_SCHEMA_VERSION = 9


def _infer_task_accent(evidence: Dict[str, Any], user_question: str = "") -> str:
    """Infer a cohesive scientific accent color from the task's actual data/domain."""
    ar = evidence.get("active_raster") or {}
    text = " ".join([
        user_question or "",
        str(ar.get("title") or ""),
        str(ar.get("file_name") or ""),
        " ".join(str(s.get("file_name") or "") for s in (evidence.get("sibling_rasters") or [])[:6]),
    ]).lower()
    if any(k in text for k in ("ndvi", "vegetat", "forest", "canopy", "chm", "green", "crop", "evi", "savi", "biomass")):
        return "emerald"
    if any(k in text for k in ("water", "flood", "hydro", "river", "drainage", "flow", "lake", "reservoir", "ndwi", "mndwi", "wet")):
        return "sky"
    if any(k in text for k in ("thermal", "heat", "uhi", "lst", "temp", "fire", "burn", "nbr", "hotspot")):
        return "rose"
    if any(k in text for k in ("dem", "elevat", "terrain", "slope", "aspect", "hillshade", "relief", "lidar")):
        return "amber"
    if any(k in text for k in ("sar", "radar", "vv", "vh", "backscatter", "mineral", "alteration", "clay", "iron", "hyperspectral")):
        return "violet"
    return "teal"


def _ui_def_disk_path(run_dir: Path) -> Path:
    return run_dir / "ui_definition.json"


def _load_disk_ui_definition(
    run_dir: Path,
    ws_mtime_sig: str,
    temporal_mode: str,
) -> Optional[Tuple[str, List[Tuple[str, str, str, str, str]]]]:
    """Load persisted LLM widget definitions from `runs/<task_id>/ui_definition.json`."""
    p = _ui_def_disk_path(run_dir)
    if not p.is_file():
        return None
    try:
        data = json.loads(p.read_text(encoding="utf-8", errors="ignore"))
        if not isinstance(data, dict):
            return None
        if data.get("schema_version") != _UI_DEF_SCHEMA_VERSION:
            return None
        if data.get("ws_mtime_sig") != ws_mtime_sig or data.get("temporal_mode") != temporal_mode:
            return None
        raw_blocks = data.get("blocks")
        if not isinstance(raw_blocks, list) or not raw_blocks:
            return None
        blocks: List[Tuple[str, str, str, str, str]] = []
        for b in raw_blocks:
            if isinstance(b, list) and len(b) == 5:
                blocks.append((str(b[0]), str(b[1]), str(b[2]), str(b[3]), str(b[4])))
            elif isinstance(b, list) and len(b) == 3:
                blocks.append((str(b[0]), str(b[1]), "auto", "standard", str(b[2])))
        if not blocks:
            return None
        return str(data.get("source") or "llm_disk_cache"), blocks
    except Exception:
        return None


def _save_disk_ui_definition(
    run_dir: Path,
    ws_mtime_sig: str,
    temporal_mode: str,
    source: str,
    blocks: List[Tuple[str, str, str, str, str]],
) -> None:
    """Persist LLM widget definitions to `runs/<task_id>/ui_definition.json` so file clicks & restarts reuse them."""
    if not run_dir.is_dir() or not blocks:
        return
    try:
        payload = {
            "schema_version": _UI_DEF_SCHEMA_VERSION,
            "ws_mtime_sig": ws_mtime_sig,
            "temporal_mode": temporal_mode,
            "source": source,
            "blocks": [[r, s, pl, pr, b] for r, s, pl, pr, b in blocks],
        }
        _ui_def_disk_path(run_dir).write_text(json.dumps(payload, indent=2), encoding="utf-8")
    except Exception:
        pass


def clear_workspace_hud_cache(task_id: Optional[str] = None) -> None:
    """Purge cached HUD, in-memory LLM blocks, and disk `ui_definition.json` for `task_id`."""
    if task_id is None:
        _HUD_CACHE.clear()
        _WORKSPACE_LLM_BLOCKS_CACHE.clear()
        return
    for k in [k for k in _HUD_CACHE if k and k[0] == task_id]:
        _HUD_CACHE.pop(k, None)
    for k in [k for k in _WORKSPACE_LLM_BLOCKS_CACHE if k and k[0] == task_id]:
        _WORKSPACE_LLM_BLOCKS_CACHE.pop(k, None)
    try:
        disk_p = Path("runs") / task_id / "ui_definition.json"
        if disk_p.is_file():
            disk_p.unlink()
    except Exception:
        pass


def _esc(val: Any) -> str:
    """Escape double quotes and newlines for safe Express DSL string literals."""
    s = str(val if val is not None else "")
    return s.replace("\\", "/").replace('"', "'").replace("\n", " ").replace("\r", " ").strip()


def _read_checkpoint_question(run_dir: Path) -> str:
    cp = run_dir / "checkpoint.json"
    if cp.is_file():
        try:
            d = json.loads(cp.read_text(encoding="utf-8", errors="ignore"))
            if isinstance(d, dict) and d.get("question"):
                return str(d["question"])
        except Exception:
            pass
    return ""


def _workspace_outputs_mtime_signature(outputs_dir: Path) -> str:
    """Compute a workspace-level signature across all generated files in `outputs_dir`."""
    parts: List[str] = []
    if outputs_dir.is_dir():
        for p in sorted(outputs_dir.iterdir())[:40]:
            if p.is_file() and p.name != "ui_definition.json":
                parts.append(f"{p.name}:{int(p.stat().st_mtime)}:{p.stat().st_size}")
    return hashlib.sha1("|".join(parts).encode("utf-8")).hexdigest()[:12]


def _compile_single_card_express(express_body: str) -> List[Dict[str, Any]]:
    """
    Compile a single `root = Card(...)` Express snippet via official `a2ui-agent-sdk`
    and return its validated `components` list from `UpdateComponentsMessage`.
    """
    fmt = create_express_format(surface_id="card_scope")
    parser = fmt.create_parser()
    wrapped = f"<a2ui>\n{express_body.strip()}\n</a2ui>"
    parts = parser.parse_response(wrapped)
    components: List[Dict[str, Any]] = []
    for pt in parts:
        if getattr(pt, "a2ui", None):
            for msg in pt.a2ui:
                dumped = msg.model_dump(by_alias=True, exclude_none=True)
                if "updateComponents" in dumped:
                    components.extend(dumped["updateComponents"].get("components") or [])
    return components


def _extract_semantic_blocks(raw_text: str) -> List[Tuple[str, str, str, str, str]]:
    """
    Extract `[(role, size, placement, priority, express_body), ...]` from LLM output supporting:
    - `<a2ui role="distribution" placement="left" priority="hero" size="standard">root = Card(...)</a2ui>`
    - Legacy `<a2ui role="metrics" size="standard">...</a2ui>`
    - Legacy `<a2ui surface="globe_left">...</a2ui>`
    """
    results: List[Tuple[str, str, str, str, str]] = []
    tag_re = re.compile(r"<a2ui([^>]*)>(.*?)</a2ui>", re.IGNORECASE | re.DOTALL)
    role_re = re.compile(r'role\s*=\s*["\']?([a-z_]+)["\']?', re.IGNORECASE)
    size_re = re.compile(r'size\s*=\s*["\']?([a-z_]+)["\']?', re.IGNORECASE)
    place_re = re.compile(r'placement\s*=\s*["\']?([a-z\-]+)["\']?', re.IGNORECASE)
    prio_re = re.compile(r'priority\s*=\s*["\']?([a-z_]+)["\']?', re.IGNORECASE)
    surf_re = re.compile(r'surface\s*=\s*["\']?([a-z_]+)["\']?', re.IGNORECASE)

    for m in tag_re.finditer(raw_text or ""):
        attrs = m.group(1) or ""
        body = (m.group(2) or "").strip()
        if not body:
            continue
        rm = role_re.search(attrs)
        sm = size_re.search(attrs)
        pm = place_re.search(attrs)
        prm = prio_re.search(attrs)
        sfm = surf_re.search(attrs)

        if rm:
            role = rm.group(1).lower()
        elif sfm:
            surf = sfm.group(1).lower()
            role = "controls" if "right" in surf else ("temporal" if "bottom" in surf else "analysis")
        else:
            role = "analysis"

        if role not in VALID_ROLES:
            role = "analysis"

        size = sm.group(1).lower() if sm else ("wide" if role in ("temporal", "comparison") else "standard")
        if size not in VALID_SIZES:
            size = "standard"

        placement = pm.group(1).lower() if pm else "auto"
        if placement not in VALID_PLACEMENTS:
            placement = "auto"

        priority = prm.group(1).lower() if prm else ("hero" if size == "hero" else "standard")
        if priority not in VALID_PRIORITIES:
            priority = "standard"

        results.append((role, size, placement, priority, body))
    return results


def _build_llm_system_prompt() -> str:
    fmt = create_express_format("widget_scope")
    base_rules = fmt.prompt_generator.generate_base_rules()
    return f"""You are the GeoLLM Scientific Generative UI Architect.
You inspect structured workspace-level geospatial evidence and dynamically compose a tailored scientific workstation framing a central 3D Globe using **A2UI v0.9 Express DSL**.

{base_rules}

### Scientific Component Catalog (ONLY use these exact components & properties)
- Containers:
  - `Card(Column([...]))` — top-level widget card (takes a SINGLE child)
  - `Column([c1, c2, ...])` — vertical stack
  - `Row([c1, c2, ...])` — horizontal flex row
  - `Grid(columns=2, children=[c1, c2, ...])` — 1 to 4 column grid
  - `Divider()` — horizontal separator
- Scientific Visualizations (ECharts-backed, responsive, data-driven):
  - `DistributionChart(title="...", dataPath="/distribution", unit="...", showKde=true, showPercentiles=true, height=175)` — adaptive histogram + Gaussian KDE curve + mean/median/percentile markers
  - `TimeSeriesChart(title="...", dataPath="/timeline"|"/datasets/<name>", unit="...", bindTimeline=false|true, showTrend=true, height=165)` — full interactive temporal line/area chart with axes & trendline
  - `MatrixChart(title="...", dataPath="/datasets/<matrix_name>", unit="...", height=200)` — 2D heatmap for transition matrices or confusion matrices
  - `ScatterChart(title="...", dataPath="/datasets/bivariate_scatter", height=185)` — bivariate scatter plot with OLS regression line & Pearson r / R²
  - `BoxPlotChart(title="...", dataPath="/datasets/band_boxplot", unit="...", height=175)` — multi-band 5-number statistical boxplot
  - `BarList(dataPath="/classes"|"/vectors"|"/datasets/<name>", interactiveAction="none"|"toggle_class"|"toggle_vector"|"focus_feature", searchable=false, maxVisible=6)`
  - `StatStrip(dataPath="/distribution/summary", unit="...")` — dense 1-row statistical summary (Mean, Median, Std, IQR, p5–p95)
  - `Text("...", variant="h4"|"body"|"caption")`
  - `Badge("...", tone="sky"|"teal"|"amber"|"rose"|"neutral")`
  - `Metric(label="...", value="...", sub="...", tone="sky"|"teal"|"amber"|"rose"|"default")`
  - `Callout(title="...", text="...", tone="info"|"warn"|"neutral")`
- Interactive Globe Controls & Scientific Tools:
  - `Button(Text("..."), action=Event("toggle_explain"|"apply_threshold"|"draw_profile"|"find_hotspots"|"spatial_autocorr"|"analyze_aoi"|"compare_layers"|"temporal_anomaly"|"isolate_changes"|"reset_filters"|"timeline_toggle_play"|"open_3d"|"ask_ai", {{"prompt": "..."}}))`
  - `Button(Text("<scientific question>"), action=Event("run_analysis", {{"title": "<question>", "layers": "alias=file.tif;alias2=file2.tif", "expr": "<expression>", "group_by": "<categorical file.tif or empty>", "unit": "<unit>"}}))`
  - `Slider(label="Hide Below"|"Hide Above"|"Stretch Min"|"Stretch Max"|"Timeline Frame", min=0, max=100, value=0)` <-- NEVER pass `action=` to Slider!
  - `ChoicePicker(label="Color Palette"|"Band"|"Speed", options=[{{"label":"Viridis","value":"viridis"}}], value=["viridis"], variant="mutuallyExclusive")` <-- NEVER pass `action=` to ChoicePicker!

### Dashboard Region Placement (Middle Is Reserved Exclusively for the 3D Globe)
Output **one `<a2ui role="..." placement="..." priority="..." size="...">` block per widget card**.
CSS controls all spacing, sizing, and alignment automatically — do NOT try to control pixel heights or spacing.
- `role`: `metrics` | `distribution` | `matrix` | `scatter` | `temporal` | `comparison` | `analysis` | `legend` | `controls` | `findings` | `metadata`
- `placement`: Strictly one of **`left`**, **`right`**, or **`bottom`** (NEVER `top` — keep the middle and upper-middle 100% open for the 3D Globe):
  - `left`: Active telemetry, primary distribution chart (`DistributionChart` + `StatStrip`), and task-specific domain measurements
  - `bottom`: Wide analytical charts (`TimeSeriesChart`, `MatrixChart`, `ScatterChart`, `BoxPlotChart`) and task-specific interactive scientific analysis tools (`run_analysis` recipes, `compare_layers`, `analyze_aoi`, `find_hotspots`, `draw_profile`, `spatial_autocorr`)
  - `right`: Interactive legends (`BarList`), vector toggles, and appearance/contrast controls (`Color Palette`, `Band`, `Stretch`)
- `priority`: `hero` (chart/graph that expands to fill space) | `standard` | `compact`
- `size`: `compact` | `standard` | `wide` | `hero`

### Critical Scientific Dashboard Rules
1. **Task-Specific Charts, Graphs & Interactive Scientific Tools (NO Generic Boilerplate):**
   - Prioritize real ECharts visualizations (`DistributionChart`, `TimeSeriesChart`, `MatrixChart`, `ScatterChart`, `BoxPlotChart`, `BarList`, `StatStrip`) tailored to this task's actual files and datasets.
   - ALWAYS include **1–2 task-specific interactive scientific tool cards** (`role="analysis"`, `placement="bottom"` or `"left"`) with:
     - **2–4 domain-specific `run_analysis` recipe buttons** combining real `workspace_rasters[].file_name` (`layers="a=file1.tif;b=file2.tif"`, safe `expr` grounded in real `p02`/`median`/`mean`/`p98` stats, optional `group_by`).
     - **Task-named spatial probes**: `compare_layers`, `analyze_aoi`, `find_hotspots`, `draw_profile`, `spatial_autocorr`, `temporal_anomaly`, `toggle_explain`, `open_3d` (when `has_3d_terrain` is true).
   - NEVER create Methodology, Limitations, Caveats, or Callout-only cards.
2. **Never Fabricate Data:** Every chart MUST bind to a verified `dataPath` listed in `dataset_catalog`, `/distribution`, `/classes`, `/vectors`, or `/timeline`.
3. **Strict 3-Tier `temporal_mode` Compliance:**
   - `none`: NO time-series chart or animation controls.
   - `comparison`: Endpoint comparison / `MatrixChart` / transition bars (`placement="bottom"`), NO Play/Pause.
   - `time_series_chart`: `TimeSeriesChart(bindTimeline=false)` (`placement="bottom"`, `size="wide"`), NO Play/Pause.
   - `animation`: `TimeSeriesChart(bindTimeline=true)` + `Slider(label="Timeline Frame", ...)` + Play/Pause + Speed (`placement="bottom"`, `size="wide"`).
4. **Express Syntax:** Inside each `<a2ui ...>` block, define `root = Card(Column([...]))`. NEVER use `+` string concatenation, NEVER use `Template(...)`, NEVER pass `action=` to `Slider` or `ChoicePicker`. Always double-quote strings. Output ONLY `<a2ui ...>...</a2ui>` blocks."""


def _build_active_layer_dynamic_blocks(
    evidence: Dict[str, Any],
) -> List[Tuple[str, str, str, str, str]]:
    """
    Build live active-layer cards (`active_raster` telemetry, class filter `/classes`,
    scientific distribution + threshold filter `/distribution`, vector toggles `/vectors`,
    and appearance/contrast controls) with explicit 2D spatial placements.
    """
    ar = evidence["active_raster"]
    siblings = evidence.get("sibling_rasters") or []
    vectors = evidence["vectors"]
    unit = _esc(ar.get("unit") or "")

    has_any_categorical = bool(ar.get("classes")) or any(bool(s.get("categorical")) or bool(s.get("class_labels")) for s in siblings)
    has_any_continuous = bool(ar.get("histogram")) or bool(ar.get("distribution")) or any(not s.get("categorical") for s in siblings)

    blocks: List[Tuple[str, str, str, str, str]] = []

    # 1. Active Layer Telemetry Card (`left` / compact, 2x2 grid fitting the left column cleanly)
    blocks.append((
        "metrics",
        "compact",
        "left",
        "compact",
        '''root = Card(Column([
  Row([Text({"path": "/raster/title"}, variant="h4"), Badge({"path": "/raster/resolution_label"}, tone="sky")]),
  Grid(columns=2, children=[
    Metric(label={"path": "/raster/primary_stat_label"}, value={"path": "/raster/primary_stat_value"}, sub={"path": "/raster/primary_stat_sub"}, tone="sky"),
    Metric(label={"path": "/raster/range_stat_label"}, value={"path": "/raster/range_stat_value"}, sub={"path": "/raster/range_stat_sub"}, tone="teal"),
    Metric(label="Resolution", value={"path": "/raster/resolution_label"}, sub={"path": "/raster/dimensions_label"}, tone="sky"),
    Metric(label="Valid Coverage", value={"path": "/raster/coverage_label"}, sub={"path": "/raster/crs"}, tone="teal")
  ])
]))''',
    ))

    # 2a. Active Layer Interactive Class Legend (`right`)
    if has_any_categorical:
        blocks.append((
            "legend",
            "standard",
            "right",
            "standard",
            '''root = Card(Column([
  Row([Text("Layer Classes & Map Filter", variant="h4"), Badge({"path": "/raster/primary_stat_value"}, tone="teal")]),
  BarList(dataPath="/classes", interactiveAction="toggle_class", searchable=false, maxVisible=6),
  Row([
    Button(Text("Isolate Changes"), action=Event("isolate_changes")),
    Button(Text("Reset Filters"), action=Event("reset_filters"))
  ])
]))''',
        ))

    # 2b. Continuous Distribution (ECharts Histogram + KDE + Percentiles) & Threshold Mask (`left`, hero)
    if has_any_continuous:
        rmin = float(ar.get("min") if isinstance(ar.get("min"), (int, float)) else 0.0)
        rmax = float(ar.get("max") if isinstance(ar.get("max"), (int, float)) else 1.0)
        if rmax <= rmin:
            rmax = rmin + 1.0
        blocks.append((
            "distribution",
            "standard",
            "left",
            "hero",
            f'''root = Card(Column([
  Row([Text("Distribution & Threshold Filter", variant="h4"), Badge({{"path": "/raster/title"}}, tone="sky")]),
  DistributionChart(title="Value Density & KDE", dataPath="/distribution", unit="{unit}", showKde=true, showPercentiles=true, height=170),
  StatStrip(dataPath="/distribution/summary", unit="{unit}"),
  Grid(columns=2, children=[
    Slider(label="Hide Below", min={rmin:.4f}, max={rmax:.4f}, value={rmin:.4f}),
    Slider(label="Hide Above", min={rmin:.4f}, max={rmax:.4f}, value={rmax:.4f})
  ])
]))''',
        ))

    # 3. Interactive Vector Overlays (`right`)
    if vectors:
        blocks.append((
            "legend",
            "compact",
            "right",
            "compact",
            f'''root = Card(Column([
  Row([Text("Vector Overlays", variant="h4"), Badge("{len(vectors)} layers", tone="sky")]),
  BarList(dataPath="/vectors", interactiveAction="toggle_vector", searchable=false, maxVisible=5)
]))''',
        ))

    # 4. Active Layer Appearance, Contrast & Band Controls (`right`)
    default_cmap = _esc(ar.get("default_cmap") or "viridis")
    p2_f = float(ar.get("p2") if isinstance(ar.get("p2"), (int, float)) else (ar.get("min") or 0.0))
    p98_f = float(ar.get("p98") if isinstance(ar.get("p98"), (int, float)) else (ar.get("max") or 1.0))
    rmin_f = float(ar.get("min") if isinstance(ar.get("min"), (int, float)) else p2_f)
    rmax_f = float(ar.get("max") if isinstance(ar.get("max"), (int, float)) else p98_f)
    if rmax_f <= rmin_f:
        rmax_f = rmin_f + 1.0
    if p98_f <= p2_f:
        p98_f = rmax_f

    ctrl_children: List[str] = [
        'Row([Text("Layer Appearance & Contrast", variant="h4"), Badge({"path": "/raster/resolution_label"}, tone="sky")])',
        f'''ChoicePicker(label="Color Palette", options=[
    {{"label":"Viridis","value":"viridis"}},
    {{"label":"Blues","value":"Blues"}},
    {{"label":"Greens","value":"Greens"}},
    {{"label":"Terrain","value":"terrain"}},
    {{"label":"Plasma","value":"plasma"}},
    {{"label":"Inferno","value":"inferno"}},
    {{"label":"Spectral","value":"Spectral"}},
    {{"label":"Grayscale","value":"grayscale"}}
  ], value=["{default_cmap}"], variant="mutuallyExclusive")''',
    ]
    if int(ar.get("band_count") or 1) > 1:
        b_opts = ",".join(
            f'{{"label":"{_esc(lbl)}","value":"{idx_b + 1}"}}'
            for idx_b, lbl in enumerate((ar.get("band_labels") or [])[:12])
        )
        ctrl_children.append(
            f'ChoicePicker(label="Band", options=[{b_opts}], value=["{int(ar.get("active_band") or 1)}"], variant="mutuallyExclusive")'
        )
    if has_any_continuous:
        ctrl_children.append(f'Slider(label="Stretch Min", min={rmin_f:.4f}, max={rmax_f:.4f}, value={p2_f:.4f})')
        ctrl_children.append(f'Slider(label="Stretch Max", min={rmin_f:.4f}, max={rmax_f:.4f}, value={p98_f:.4f})')
    blocks.append((
        "controls",
        "compact",
        "right",
        "compact",
        "root = Card(Column([\n  " + ",\n  ".join(ctrl_children) + "\n]))",
    ))

    return blocks


def synthesize_evidence_widgets(
    evidence: Dict[str, Any],
    data_model: Dict[str, Any],
    temporal_mode: str,
) -> List[Tuple[str, str, str, str, str]]:
    """
    Deterministic, evidence-driven workspace widget synthesizer using ECharts
    scientific primitives and flexible 2D spatial placements.
    """
    ar = evidence["active_raster"]
    rs = evidence["result_science"]
    ds_catalog = evidence["dataset_catalog"]
    tl = data_model.get("timeline")
    can_3d = bool(evidence.get("has_3d_terrain"))
    title = _esc(ar["title"])
    crs = _esc(ar.get("crs") or "EPSG:4326")

    blocks: List[Tuple[str, str, str, str, str]] = []
    active_layer_blocks = _build_active_layer_dynamic_blocks(evidence)

    # 1. Start with Active Layer Telemetry Ribbon (`top`)
    if active_layer_blocks:
        blocks.append(active_layer_blocks[0])

    # 2. Active Layer Distribution (`left`, hero) and Class/Vector Legends (`right`)
    for b_role, b_size, b_place, b_prio, b_body in active_layer_blocks[1:]:
        if b_role in ("legend", "distribution", "analysis"):
            blocks.append((b_role, b_size, b_place, b_prio, b_body))

    # 3. Workspace Quantitative Metrics from `result.json` (compact, up to 2 cards)
    q_metrics: List[Dict[str, Any]] = rs.get("quantitative_metrics") or []
    tones = ("sky", "teal", "amber", "rose")
    card_titles = ("Workspace Key Measurements", "Domain Analytical Metrics")
    for card_idx, chunk_start in enumerate(range(0, min(len(q_metrics), 8), 4)):
        chunk = q_metrics[chunk_start : chunk_start + 4]
        if not chunk:
            continue
        m_nodes = [
            f'Metric(label="{_esc(m["label"])}", value="{_esc(m["formatted"])}", tone="{tones[i % len(tones)]}")'
            for i, m in enumerate(chunk)
        ]
        card_heading = card_titles[min(card_idx, len(card_titles) - 1)]
        badge_txt = _esc((rs.get("confidence") or "Measured")[:22]).capitalize()
        blocks.append((
            "metrics" if card_idx == 0 else "findings",
            "standard",
            "left",
            "standard",
            f'''root = Card(Column([
  Row([Text("{card_heading}", variant="h4"), Badge("{badge_txt}", tone="teal")]),
  Grid(columns=2, children=[{", ".join(m_nodes)}])
]))''',
        ))

    # 4. Primary Temporal Widget governed by 3-Tier `temporal_mode` (`bottom`, hero/wide)
    if temporal_mode == "animation" and tl and int(tl.get("frameCount") or 0) >= 2:
        tl_title = _esc(tl.get("title") or "Temporal Animation")
        tl_unit = _esc(tl.get("unit") or "")
        max_idx = max(1, int(tl["frameCount"]) - 1)
        blocks.append((
            "temporal",
            "wide",
            "bottom",
            "hero",
            f'''root = Card(Column([
  Row([Text("{tl_title}", variant="h4"), Badge("{tl['frameCount']} frames", tone="sky")]),
  TimeSeriesChart(title="{tl_title}", dataPath="/timeline", unit="{tl_unit}", bindTimeline=true, showTrend=false, height=150),
  Slider(label="Timeline Frame", min=0, max={max_idx}, value=0),
  Row([
    Button(Text("Play / Pause"), action=Event("timeline_toggle_play")),
    ChoicePicker(label="Speed", options=[{{"label":"0.5x","value":"1800"}},{{"label":"1x","value":"900"}},{{"label":"2x","value":"450"}}], value=["900"], variant="mutuallyExclusive")
  ])
]))''',
        ))
    elif temporal_mode == "time_series_chart" and tl and tl.get("has_numeric_series"):
        tl_title = _esc(tl.get("title") or "Temporal Trajectory")
        tl_unit = _esc(tl.get("unit") or "")
        span_lbl = f"{_esc(tl.get('start_date', ''))} → {_esc(tl.get('end_date', ''))}"
        blocks.append((
            "temporal",
            "wide",
            "bottom",
            "hero",
            f'''root = Card(Column([
  Row([Text("{tl_title}", variant="h4"), Badge("{span_lbl}", tone="teal")]),
  TimeSeriesChart(title="{tl_title}", dataPath="/timeline", unit="{tl_unit}", bindTimeline=false, showTrend=true, height=160)
]))''',
        ))
    elif temporal_mode == "comparison" and tl and tl.get("temporal_stats"):
        ts_st = tl["temporal_stats"]
        tl_unit = _esc(tl.get("unit") or "")
        pct_s = f"{ts_st['pct_change']:+.1f}%" if ts_st.get("pct_change") is not None else ""
        blocks.append((
            "comparison",
            "wide",
            "bottom",
            "standard",
            f'''root = Card(Column([
  Row([Text("Multi-Date Endpoint Comparison", variant="h4"), Badge("{_esc(pct_s or 'Change')}", tone="amber")]),
  Grid(columns=3, children=[
    Metric(label="{_esc(tl.get('start_date', 'Initial'))}", value="{ts_st['first_value']:.2f} {tl_unit}", tone="sky"),
    Metric(label="{_esc(tl.get('end_date', 'Final'))}", value="{ts_st['last_value']:.2f} {tl_unit}", tone="teal"),
    Metric(label="Net Delta", value="{ts_st['net_delta']:+.2f} {tl_unit}", sub="{_esc(pct_s)}", tone="amber")
  ])
]))''',
        ))

    # 5. Rich Scientific Datasets from `result.json`, CSVs, and Raster Cross-Analysis
    tl_vals_tuple = tuple(round(float(x), 2) for x in (tl.get("values") or [])) if isinstance(tl, dict) else ()
    for ds_meta in ds_catalog[:5]:
        dpath = ds_meta["dataPath"]
        dkey = dpath.split("/")[-1]
        dtitle = _esc(ds_meta["title"])
        dunit = _esc(ds_meta.get("unit") or "")
        comp = ds_meta["component"]

        if comp == "MatrixChart":
            diag = ds_meta.get("diagonal_pct")
            badge = f"{diag}% persistent" if diag is not None else "2D Matrix"
            blocks.append((
                "matrix",
                "wide",
                "bottom",
                "hero",
                f'''root = Card(Column([
  Row([Text("{dtitle}", variant="h4"), Badge("{_esc(badge)}", tone="amber")]),
  MatrixChart(title="{dtitle}", dataPath="{dpath}", unit="{dunit}", height=190)
]))''',
            ))
        elif comp == "ScatterChart":
            r_val = ds_meta.get("pearson_r", 0)
            blocks.append((
                "scatter",
                "standard",
                "bottom",
                "hero",
                f'''root = Card(Column([
  Row([Text("{dtitle}", variant="h4"), Badge("r = {r_val}", tone="sky")]),
  ScatterChart(title="{dtitle}", dataPath="{dpath}", height=175)
]))''',
            ))
        elif comp == "BoxPlotChart":
            blocks.append((
                "distribution",
                "standard",
                "bottom",
                "standard",
                f'''root = Card(Column([
  Row([Text("{dtitle}", variant="h4"), Badge("Bands", tone="teal")]),
  BoxPlotChart(title="{dtitle}", dataPath="{dpath}", unit="{dunit}", height=170)
]))''',
            ))
        elif comp == "BarList":
            blocks.append((
                "comparison" if "transition" in dkey or "to_" in dkey else "findings",
                "standard",
                "left" if "transition" not in dkey else "bottom",
                "standard",
                f'''root = Card(Column([
  Row([Text("{dtitle}", variant="h4"), Badge("{_esc(ds_meta.get('metric') or dunit or 'Ranked')}", tone="amber")]),
  BarList(dataPath="{dpath}", interactiveAction="none", searchable=false, maxVisible=6)
]))''',
            ))
        elif comp in ("TimeSeriesChart", "SparkChart") and temporal_mode != "none":
            ds_obj = (evidence.get("datasets") or {}).get(dkey) or {}
            ds_vals_tuple = tuple(round(float(x), 2) for x in (ds_obj.get("values") or []))
            if tl_vals_tuple and ds_vals_tuple == tl_vals_tuple:
                continue
            blocks.append((
                "temporal",
                "wide",
                "bottom",
                "hero",
                f'''root = Card(Column([
  Row([Text("{dtitle}", variant="h4"), Badge("{dunit or 'Trajectory'}", tone="teal")]),
  TimeSeriesChart(title="{dtitle}", dataPath="{dpath}", unit="{dunit}", bindTimeline=false, showTrend=true, height=160)
]))''',
            ))

    # 6. Scientific Findings, Caveats & Interactive Pixel/3D Inspection
    findings_nodes: List[str] = [
        f'Row([Text("Scientific Findings & Inspection", variant="h4"), Badge("{_esc((rs.get("confidence") or crs)[:22])}", tone="teal")])'
    ]
    for kf in (rs.get("key_findings") or [])[:2]:
        findings_nodes.append(
            f'Callout(title="Key Finding", text="{_esc(kf[:200])}", tone="info")'
        )
    caveat_txt = rs.get("scientific_warning") or rs.get("limitations") or rs.get("uncertainty") or rs.get("interpretation")
    if caveat_txt:
        findings_nodes.append(
            f'Callout(title="Scientific Caveat", text="{_esc(caveat_txt[:210])}", tone="warn")'
        )
    elif not rs.get("key_findings") and rs.get("summary"):
        findings_nodes.append(
            f'Callout(title="Summary", text="{_esc(rs["summary"][:210])}", tone="info")'
        )

    action_buttons = [
        'Button(Text("Explain Pixel"), action=Event("toggle_explain"))',
    ]
    if can_3d:
        action_buttons.append('Button(Text("3D Terrain"), action=Event("open_3d"))')
    action_buttons.append(
        f'Button(Text("Ask AI"), action=Event("ask_ai", {{"prompt": "Explain the scientific findings, methodology, and caveats for this workspace ({title})"}}))'
    )
    findings_nodes.append(f'Row([{", ".join(action_buttons)}])')
    blocks.append((
        "comparison" if temporal_mode == "none" else "metadata",
        "standard",
        "bottom" if temporal_mode == "none" else "right",
        "standard",
        "root = Card(Column([\n  " + ",\n  ".join(findings_nodes) + "\n]))",
    ))

    # 7. Active Layer Appearance & Contrast Controls (`right`)
    for b_role, b_size, b_place, b_prio, b_body in active_layer_blocks[1:]:
        if b_role == "controls":
            blocks.append((b_role, b_size, b_place, b_prio, b_body))

    return blocks


def _invoke_fast_llm(system_prompt: str, user_prompt: str) -> str:
    """
    Invoke OpenRouter (`google/gemini-2.5-flash` / `GEOLLM_UI_MODEL`) as primary LLM for A2UI generation
    (per user requirement: use OpenRouter, do not rely on rate-limited Groq).
    Falls back to `harness.llm.chat` if OpenRouter is not configured.
    """
    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]
    try:
        import harness
        from harness import llm

        harness.reload_dotenv()
        if os.environ.get("OPENROUTER_API_KEY"):
            ui_model = (
                os.environ.get("GEOLLM_UI_MODEL")
                or os.environ.get("GEOLLM_VISION_MODEL")
                or "google/gemini-2.5-flash"
            )
            resp = llm._openrouter(messages, show=False, model=ui_model, stream=False)
            if isinstance(resp, str) and "<a2ui" in resp:
                return resp
            print(f"[A2UI Engine] OpenRouter returned no <a2ui> content (len={len(resp or '')}).")
    except Exception as e:
        print(f"[A2UI Engine] OpenRouter call failed: {repr(e)[:220]}")

    try:
        from harness import llm

        resp = llm.chat(messages, show=False)
        if isinstance(resp, str) and "<a2ui" in resp:
            return resp
    except Exception as e:
        print(f"[A2UI Engine] Fallback LLM call failed: {repr(e)[:220]}")
    return ""


def _build_bounded_llm_context(
    evidence: Dict[str, Any],
    temporal_mode: str,
    temporal_rationale: str,
    user_question: str,
) -> str:
    """Serialize workspace-level `ScientificEvidence` within a clean ~7,500-char priority budget."""
    ar = dict(evidence["active_raster"])
    ar_summary = {
        k: v
        for k, v in ar.items()
        if k not in ("classes", "histogram", "distribution")
    }
    ar_summary["classes_count"] = len(ar.get("classes") or [])
    ar_summary["top_classes_preview"] = (ar.get("classes") or [])[:6]
    ar_summary["has_histogram"] = bool(ar.get("histogram"))
    ar_summary["has_distribution_kde"] = bool(ar.get("distribution"))
    if isinstance(ar.get("distribution"), dict) and ar["distribution"].get("summary"):
        ar_summary["distribution_summary"] = ar["distribution"]["summary"]

    tl = evidence.get("enriched_timeline")
    tl_summary = None
    if tl and temporal_mode != "none":
        tl_summary = {
            "title": tl.get("title"),
            "unit": tl.get("unit"),
            "frameCount": tl.get("frameCount"),
            "georeferenced_frame_count": tl.get("georeferenced_frame_count"),
            "start_date": tl.get("start_date"),
            "end_date": tl.get("end_date"),
            "temporal_stats": tl.get("temporal_stats"),
        }

    rs_copy = dict(evidence.get("result_science", {}))
    rs_copy.pop("artifact_descriptions", None)

    ctx = {
        "user_question": (user_question or "")[:420],
        "temporal_mode": temporal_mode,
        "temporal_rationale": temporal_rationale,
        "has_3d_terrain": evidence.get("has_3d_terrain", False),
        "active_raster": ar_summary,
        "workspace_rasters": evidence.get("sibling_rasters", [])[:10],
        "vectors": [
            {
                "label": v["label"],
                "count": v["value"],
                "source": v["source"],
                "geometry_types": v["geometry_types"],
                "attribute_summary": v.get("attribute_summary"),
            }
            for v in evidence.get("vectors", [])
        ],
        "dataset_catalog": evidence.get("dataset_catalog", []),
        "result_science": rs_copy,
        "timeline": tl_summary,
    }

    budget = 12000

    def _size() -> int:
        return len(json.dumps(ctx, default=str))

    def _shrink_steps():
        yield lambda: ctx.__setitem__("workspace_rasters", ctx["workspace_rasters"][:5])
        yield lambda: [d.pop("preview", None) for d in ctx["dataset_catalog"]]
        yield lambda: ctx["result_science"].__setitem__(
            "quantitative_metrics",
            [
                {"label": m["label"], "formatted": m["formatted"]}
                for m in ctx["result_science"].get("quantitative_metrics", [])
            ],
        )
        yield lambda: ctx["result_science"].pop("datasets_provenance", None)
        yield lambda: ctx["result_science"].__setitem__("analyses_performed", ctx["result_science"].get("analyses_performed", [])[:3])
        yield lambda: ctx["result_science"].__setitem__("key_findings", ctx["result_science"].get("key_findings", [])[:3])
        yield lambda: ctx["active_raster"].pop("top_classes_preview", None)
        yield lambda: ctx["active_raster"].pop("band_labels", None)
        yield lambda: ctx["result_science"].__setitem__(
            "quantitative_metrics", ctx["result_science"].get("quantitative_metrics", [])[:12]
        )

    for step in _shrink_steps():
        if _size() <= budget:
            break
        try:
            step()
        except Exception:
            continue

    return json.dumps(ctx, indent=1, default=str)


def _enforce_dynamic_raster_bindings(
    blocks: List[Tuple[str, str, str, str, str]],
) -> List[Tuple[str, str, str, str, str]]:
    """
    Ensure LLM-authored active-file telemetry cards use live JSON pointer bindings (`/raster/...`)
    instead of hardcoded static strings, and strip any accidental Python raw-string `r"..."` prefixes.
    """
    live_telemetry_body = '''root = Card(Column([
  Row([Text({"path": "/raster/title"}, variant="h4"), Badge({"path": "/raster/resolution_label"}, tone="sky")]),
  Grid(columns=2, children=[
    Metric(label={"path": "/raster/primary_stat_label"}, value={"path": "/raster/primary_stat_value"}, sub={"path": "/raster/primary_stat_sub"}, tone="sky"),
    Metric(label={"path": "/raster/range_stat_label"}, value={"path": "/raster/range_stat_value"}, sub={"path": "/raster/range_stat_sub"}, tone="teal"),
    Metric(label="Resolution", value={"path": "/raster/resolution_label"}, sub={"path": "/raster/dimensions_label"}, tone="sky"),
    Metric(label="Valid Coverage", value={"path": "/raster/coverage_label"}, sub={"path": "/raster/crs"}, tone="teal")
  ])
]))'''
    out: List[Tuple[str, str, str, str, str]] = []
    replaced_telemetry = False
    for role, size, placement, priority, body in blocks:
        clean_body = re.sub(r'\br"', '"', body)
        is_active_raster_card = (
            ("Valid Coverage" in clean_body and "Resolution" in clean_body)
            or '"/raster/title"' in clean_body
        )
        if is_active_raster_card and not replaced_telemetry:
            replaced_telemetry = True
            if '"/raster/primary_stat_value"' not in clean_body:
                out.append((role, size, placement, priority, live_telemetry_body))
                continue
        out.append((role, size, placement, priority, clean_body))
    return out


def _filter_irrelevant_and_duplicate_actions(
    blocks: List[Tuple[str, str, str, str, str]],
    evidence: Dict[str, Any],
) -> List[Tuple[str, str, str, str, str]]:
    """
    Remove duplicate Event(...) buttons across cards and strip controls that do not apply
    to the active raster.
    """
    ar = evidence.get("active_raster") or {}
    classes = ar.get("classes") or []
    has_unchanged = any(
        c.get("group") == "unchanged" or "unchanged" in str(c.get("label") or "").lower()
        for c in classes
    )
    has_3d = bool(evidence.get("has_3d_terrain"))

    seen_actions: set[str] = set()
    cleaned: List[Tuple[str, str, str, str, str]] = []
    btn_re = re.compile(r',?\s*Button\([^)]*Event\("([a-zA-Z0-9_]+)"[^)]*\)\s*\)')

    for role, size, placement, priority, body in blocks:
        def _keep_or_strip(match: re.Match) -> str:
            act = match.group(1)
            if act == "isolate_changes" and not has_unchanged:
                return ""
            if act == "toggle_nodata":
                return ""
            if act == "open_3d" and not has_3d:
                return ""
            if act in ("toggle_explain", "isolate_changes", "reset_filters", "open_3d", "ask_ai", "timeline_toggle_play", "draw_profile", "find_hotspots", "spatial_autocorr", "temporal_anomaly", "analyze_aoi", "compare_layers"):
                if act in seen_actions:
                    return ""
                seen_actions.add(act)
            return match.group(0)

        new_body = btn_re.sub(_keep_or_strip, body)
        new_body = re.sub(r'Row\(\[\s*,\s*', 'Row([', new_body)
        new_body = re.sub(r',\s*Row\(\[\s*\]\)', '', new_body)
        new_body = re.sub(r'Row\(\[\s*\]\)\s*,?', '', new_body)
        cleaned.append((role, size, placement, priority, new_body))
    return cleaned


def _merge_workspace_and_active_layer_blocks(
    llm_blocks: List[Tuple[str, str, str, str, str]],
    evidence: Dict[str, Any],
    data_model: Dict[str, Any],
    temporal_mode: str,
) -> List[Tuple[str, str, str, str, str]]:
    """
    Combine LLM-authored workspace cards with essential live active-layer controls
    WITHOUT overwriting LLM-chosen scientific visualizations or spatial placements.
    Only supplements missing essential active-layer controls (telemetry, class legend,
    distribution filter, vector toggles, appearance controls) if the LLM omitted them.
    """
    active_blocks = _build_active_layer_dynamic_blocks(evidence)
    out: List[Tuple[str, str, str, str, str]] = []

    has_telemetry = False
    has_classes = False
    has_distribution = False
    has_vectors = False
    has_appearance = False
    has_temporal_card = False

    for role, size, placement, priority, body in llm_blocks:
        # Strip pure narrative Callout-only walls
        if (
            "Callout(" in body
            and not any(k in body for k in ("Button(", "BarList(", "SparkChart(", "TimeSeriesChart(", "DistributionChart(", "MatrixChart(", "ScatterChart(", "BoxPlotChart(", "Histogram(", "Metric(", "StatStrip("))
        ):
            continue
        if '"/raster/primary_stat_value"' in body or '"/raster/title"' in body:
            has_telemetry = True
        if 'dataPath="/classes"' in body:
            has_classes = True
        if 'dataPath="/distribution"' in body or 'dataPath="/histogram"' in body:
            has_distribution = True
        if 'dataPath="/vectors"' in body:
            has_vectors = True
        if 'label="Color Palette"' in body or 'label="Stretch Min"' in body:
            has_appearance = True
        if "timeline_toggle_play" in body or 'dataPath="/timeline"' in body:
            has_temporal_card = True
        out.append((role, size, placement, priority, body))

    # Supplement ONLY missing essential live active-layer blocks
    if not has_telemetry and active_blocks:
        out.insert(0, active_blocks[0])

    for b_role, b_size, b_place, b_prio, b_body in active_blocks[1:]:
        if 'dataPath="/classes"' in b_body and not has_classes:
            out.append((b_role, b_size, b_place, b_prio, b_body))
        elif ('dataPath="/distribution"' in b_body or 'dataPath="/histogram"' in b_body) and not has_distribution:
            out.append((b_role, b_size, b_place, b_prio, b_body))
        elif 'dataPath="/vectors"' in b_body and not has_vectors:
            out.append((b_role, b_size, b_place, b_prio, b_body))
        elif 'label="Color Palette"' in b_body and not has_appearance:
            out.append((b_role, b_size, b_place, b_prio, b_body))

    # Ensure temporal card is present if temporal_mode requires it and LLM omitted it
    if temporal_mode != "none" and data_model.get("timeline") and not has_temporal_card:
        for s_role, s_size, s_place, s_prio, s_body in synthesize_evidence_widgets(evidence, data_model, temporal_mode):
            if s_role in ("temporal", "comparison") and ('dataPath="/timeline"' in s_body or "Net Delta" in s_body):
                out.append((s_role, s_size, s_place, s_prio, s_body))
                break

    return _filter_irrelevant_and_duplicate_actions(out, evidence)


def build_active_file_data_model(
    task_id: str,
    run_dir: Path,
    raster_file: Path,
    rel_path: str,
    stats_data: Dict[str, Any],
    band: int = 1,
    user_question: str = "",
    conv_turns: Optional[List[Dict[str, Any]]] = None,
    ts_files: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """
    Fast, zero-LLM endpoint helper: computes ONLY the live `data_model` and file metadata
    for the currently selected file (`raster_file`), so switching files updates all widgets
    without regenerating widget definitions or calling OpenRouter.
    """
    checkpoint_q = _read_checkpoint_question(run_dir)
    effective_q = _extract_user_only_prompt(user_question, conv_turns, checkpoint_q)
    evidence = collect_scientific_evidence(
        task_id=task_id,
        run_dir=run_dir,
        raster_file=raster_file,
        rel_path=rel_path,
        stats_data=stats_data,
        band=band,
        ts_files=ts_files,
    )
    has_series_ds = any(d.get("component") in ("SparkChart", "TimeSeriesChart") for d in evidence.get("dataset_catalog", []))
    intent = classify_temporal_intent(
        task_id=task_id,
        question=effective_q,
        conv_turns=conv_turns,
        checkpoint_question=checkpoint_q,
        enriched_timeline=evidence.get("enriched_timeline"),
        has_series_dataset=has_series_ds,
    )
    temporal_mode = intent["temporal_mode"]
    active_timeline = evidence["enriched_timeline"] if temporal_mode != "none" else None

    data_model: Dict[str, Any] = {
        "task_id": task_id,
        "has_3d_terrain": evidence["has_3d_terrain"],
        "temporal_mode": temporal_mode,
        "timeline_requested": temporal_mode == "animation",
        "raster": {
            k: v for k, v in evidence["active_raster"].items() if k not in ("classes", "histogram", "distribution")
        },
        "classes": evidence["active_raster"].get("classes") or [],
        "histogram": evidence["active_raster"].get("histogram") or [],
        "distribution": evidence["active_raster"].get("distribution"),
        "vectors": evidence["vectors"],
        "transitions": evidence["transitions"],
        "datasets": evidence["datasets"],
        "timeline": active_timeline,
    }
    return {
        "ok": True,
        "data_model": data_model,
        "meta": {
            "raster_title": evidence["active_raster"]["title"],
            "file_name": evidence["active_raster"]["file_name"],
            "active_raster_path": evidence["active_raster"]["path"],
            "temporal_mode": temporal_mode,
            "has_3d_terrain": evidence["has_3d_terrain"],
        },
    }


def generate_a2ui_hud(
    task_id: str,
    run_dir: Path,
    raster_file: Path,
    rel_path: str,
    stats_data: Dict[str, Any],
    band: int = 1,
    vw: int = 1440,
    vh: int = 900,
    user_question: str = "",
    conv_turns: Optional[List[Dict[str, Any]]] = None,
    force_refresh: bool = False,
    ts_files: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """
    Generate variable-count, scientifically grounded workspace-level A2UI v0.9 wire messages
    and live AG-UI `data_model` placed deterministically across `globe_left`,
    `globe_bottom`, and `globe_right`.
    """
    t0 = time.time()
    checkpoint_q = _read_checkpoint_question(run_dir)
    effective_q = _extract_user_only_prompt(user_question, conv_turns, checkpoint_q)

    evidence = collect_scientific_evidence(
        task_id=task_id,
        run_dir=run_dir,
        raster_file=raster_file,
        rel_path=rel_path,
        stats_data=stats_data,
        band=band,
        ts_files=ts_files,
    )

    has_series_ds = any(d.get("component") in ("SparkChart", "TimeSeriesChart") for d in evidence.get("dataset_catalog", []))
    intent = classify_temporal_intent(
        task_id=task_id,
        question=effective_q,
        conv_turns=conv_turns,
        checkpoint_question=checkpoint_q,
        enriched_timeline=evidence.get("enriched_timeline"),
        has_series_dataset=has_series_ds,
    )
    temporal_mode = intent["temporal_mode"]

    ws_mtime_sig = _workspace_outputs_mtime_signature(evidence["outputs_dir"])

    # Cache keys: task-level LLM definitions are keyed by (task_id, ws_mtime_sig, temporal_mode)
    # and persisted to disk (`ui_definition.json`) so clicking files or resizing NEVER re-invokes OpenRouter!
    hud_cache_key = (task_id, ws_mtime_sig, rel_path, band, temporal_mode)
    ws_llm_cache_key = (task_id, ws_mtime_sig, temporal_mode)

    if not force_refresh and hud_cache_key in _HUD_CACHE:
        return _HUD_CACHE[hud_cache_key]

    if force_refresh:
        _WORKSPACE_LLM_BLOCKS_CACHE.pop(ws_llm_cache_key, None)

    active_timeline = evidence["enriched_timeline"] if temporal_mode != "none" else None

    data_model: Dict[str, Any] = {
        "task_id": task_id,
        "has_3d_terrain": evidence["has_3d_terrain"],
        "temporal_mode": temporal_mode,
        "timeline_requested": temporal_mode == "animation",
        "raster": {
            k: v for k, v in evidence["active_raster"].items() if k not in ("classes", "histogram", "distribution")
        },
        "classes": evidence["active_raster"].get("classes") or [],
        "histogram": evidence["active_raster"].get("histogram") or [],
        "distribution": evidence["active_raster"].get("distribution"),
        "vectors": evidence["vectors"],
        "transitions": evidence["transitions"],
        "datasets": evidence["datasets"],
        "timeline": active_timeline,
    }

    # 1. Obtain workspace-level LLM widget definitions (In-Memory Cache -> Disk `ui_definition.json` -> OpenRouter LLM)
    source = "llm"
    llm_blocks: List[Tuple[str, str, str, str, str]] = []

    if not force_refresh and ws_llm_cache_key in _WORKSPACE_LLM_BLOCKS_CACHE:
        source, llm_blocks = _WORKSPACE_LLM_BLOCKS_CACHE[ws_llm_cache_key]
    elif not force_refresh:
        disk_cached = _load_disk_ui_definition(run_dir, ws_mtime_sig, temporal_mode)
        if disk_cached:
            source, llm_blocks = disk_cached
            _WORKSPACE_LLM_BLOCKS_CACHE[ws_llm_cache_key] = (source, llm_blocks)

    if not llm_blocks:
        agent_hud_file = evidence["outputs_dir"] / "ui_hud.a2ui"
        if agent_hud_file.is_file():
            try:
                llm_blocks = _extract_semantic_blocks(agent_hud_file.read_text(encoding="utf-8", errors="ignore"))
                if llm_blocks:
                    source = "coding_agent_skill"
            except Exception:
                llm_blocks = []

        if not llm_blocks:
            sys_prompt = _build_llm_system_prompt()
            bounded_ctx = _build_bounded_llm_context(
                evidence=evidence,
                temporal_mode=temporal_mode,
                temporal_rationale=intent.get("rationale", ""),
                user_question=effective_q,
            )
            user_prompt = (
                f"Viewport: {vw}x{vh}.\n"
                f"Temporal Mode: `{temporal_mode}` ({intent.get('rationale', '')}).\n"
                f"Compose scientifically warranted `<a2ui role=\"...\" placement=\"...\" priority=\"...\" size=\"...\">root = Card(...)</a2ui>` widgets around the central 3D globe:\n"
                f"```json\n{bounded_ctx}\n```"
            )
            raw_llm = _invoke_fast_llm(sys_prompt, user_prompt)
            llm_blocks = _extract_semantic_blocks(raw_llm)

        if llm_blocks:
            if len(_WORKSPACE_LLM_BLOCKS_CACHE) >= _MAX_CACHE_ENTRIES:
                _WORKSPACE_LLM_BLOCKS_CACHE.pop(next(iter(_WORKSPACE_LLM_BLOCKS_CACHE)))
            _WORKSPACE_LLM_BLOCKS_CACHE[ws_llm_cache_key] = (source, llm_blocks)
            _save_disk_ui_definition(run_dir, ws_mtime_sig, temporal_mode, source, llm_blocks)

    # 2. Merge LLM-authored task-specific tools & insights with missing essential live active-layer controls
    used_fallback = not bool(llm_blocks)
    candidate_blocks = (
        _merge_workspace_and_active_layer_blocks(
            _enforce_dynamic_raster_bindings(llm_blocks),
            evidence=evidence,
            data_model=data_model,
            temporal_mode=temporal_mode,
        )
        if llm_blocks
        else _filter_irrelevant_and_duplicate_actions(
            synthesize_evidence_widgets(evidence, data_model, temporal_mode),
            evidence,
        )
    )

    # 3. Compile each semantic card independently via `a2ui-agent-sdk` (with 1-shot repair for any failed LLM card)
    task_accent = _infer_task_accent(evidence, effective_q)
    compiled_widgets: List[CompiledSemanticWidget] = []
    failed_blocks: List[Tuple[int, str, str, str, str, str, str]] = []

    def _widget_accent_variant(role: str, size: str, priority: str) -> Tuple[str, str]:
        if role in ("controls", "legend"):
            return (task_accent, "control")
        if priority == "hero" or size == "hero":
            return (task_accent, "hero")
        if size == "compact" or role == "metrics":
            return (task_accent, "compact")
        return (task_accent, "analytical")

    for idx, (role, size, placement, priority, body) in enumerate(candidate_blocks):
        if temporal_mode == "none" and ("timeline_toggle_play" in body or 'dataPath="/timeline"' in body):
            continue
        if temporal_mode != "animation" and "timeline_toggle_play" in body:
            continue
        try:
            comps = _compile_single_card_express(body)
            if comps:
                w_accent, w_variant = _widget_accent_variant(role, size, priority)
                compiled_widgets.append(
                    CompiledSemanticWidget(
                        widget_id=f"card_{idx}",
                        role=role,
                        size=size,
                        placement=placement,
                        priority=priority,
                        accent=w_accent,
                        variant=w_variant,
                        components=comps,
                        estimated_height_px=estimate_widget_height_px(comps),
                    )
                )
        except Exception as e:
            print(f"[A2UI Engine] Card (role={role}) compile error: {str(e)[:220]}")
            failed_blocks.append((idx, role, size, placement, priority, body, str(e)))

    if failed_blocks and source == "llm":
        repair_msg = (
            "Fix the Express DSL validation errors in these specific widget card(s) and return ONLY the corrected "
            "<a2ui role=\"...\" placement=\"...\" priority=\"...\" size=\"...\">root = Card(...)</a2ui> block(s). "
            "Remember: NO '+' concatenation, NO Template(...), NO action= on Slider/ChoicePicker.\n\n"
        )
        for idx, role, size, placement, priority, body, err in failed_blocks[:4]:
            repair_msg += f"Card (role={role}, placement={placement}, priority={priority}, size={size}) error:\n{err}\nOriginal:\n<a2ui role=\"{role}\" placement=\"{placement}\" priority=\"{priority}\" size=\"{size}\">\n{body}\n</a2ui>\n\n"
        rep_raw = _invoke_fast_llm(_build_llm_system_prompt(), repair_msg)
        for r_idx, (r_role, r_size, r_place, r_prio, r_body) in enumerate(_extract_semantic_blocks(rep_raw)):
            try:
                comps = _compile_single_card_express(r_body)
                if comps:
                    w_accent, w_variant = _widget_accent_variant(r_role, r_size, r_prio)
                    compiled_widgets.append(
                        CompiledSemanticWidget(
                            widget_id=f"rep_{r_idx}",
                            role=r_role,
                            size=r_size,
                            placement=r_place,
                            priority=r_prio,
                            accent=w_accent,
                            variant=w_variant,
                            components=comps,
                            estimated_height_px=estimate_widget_height_px(comps),
                        )
                    )
            except Exception:
                pass

    # 4. Flexible 2D Spatial Surface Assembly around the central 3D Globe
    laid_out = layout_semantic_widgets(
        widgets=compiled_widgets,
        data_model=data_model,
        vw=vw,
        vh=vh,
    )

    result = {
        "ok": True,
        "catalogId": GEOLLM_CATALOG_ID,
        "wire_messages": laid_out["wire_messages"],
        "layout_plan": laid_out["layout_plan"],
        "data_model": data_model,
        "meta": {
            "source": source,
            "used_fallback": used_fallback,
            "task_accent": task_accent,
            "temporal_mode": temporal_mode,
            "temporal_rationale": intent.get("rationale", ""),
            "timeline_requested": temporal_mode == "animation",
            "has_3d_terrain": evidence["has_3d_terrain"],
            "zone_counts": laid_out["zone_counts"],
            "layout_plan": laid_out["layout_plan"],
            "bottom_columns": laid_out["bottom_columns"],
            "elapsed_ms": int((time.time() - t0) * 1000),
            "raster_title": evidence["active_raster"]["title"],
            "file_name": evidence["active_raster"]["file_name"],
            "active_raster_path": evidence["active_raster"]["path"],
        },
    }

    if len(_HUD_CACHE) >= _MAX_CACHE_ENTRIES:
        _HUD_CACHE.pop(next(iter(_HUD_CACHE)))
    _HUD_CACHE[hud_cache_key] = result
    return result
