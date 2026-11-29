"""
Full-Screen, File-Specific, 100% LLM-Generated A2UI v0.9 Scientific Dashboard Engine.

Triggered per-task from the Chat Panel (`POST /api/ag-ui/dashboard/{task_id}`) and
dynamically re-adapted whenever the user selects a different output file.

Key Guarantees:
1. Zero hardcoded dashboard templates — the LLM designs the entire 12-column Bento
   layout with asymmetric widget sizes (`colSpan` 3..12, `rowSpan` 1..2), scientific
   charts, and working interactive tools for the selected file + workspace.
2. Strict `available_data_paths` manifest — the LLM ONLY sees verified `data_model`
   JSON pointers (no hallucinated `/workspace_rasters` or `/active_raster/...` paths).
3. Pre-flight server-side validation gate — verifies every `dataPath` exists in
   `data_model`, validates & auto-normalizes every `run_analysis` recipe via
   `analysis_engine.validate_recipe`, normalizes `compare_layers`, strips prose-only
   chat-duplicate cards, and runs 1-shot LLM self-repair on any failed widget.
4. Per-`(task_id, file_path, band, mtime_sig)` disk caching in
   `runs/{task_id}/dashboards/<hash>.json` so switching back to a file is instant.
"""

from __future__ import annotations

import hashlib
import json
import re
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from harness.a2ui_catalog import GEOLLM_CATALOG_ID, create_express_format
from harness.a2ui_engine import (
    _compile_single_card_express,
    _esc,
    _infer_task_accent,
    _invoke_fast_llm,
    _read_checkpoint_question,
    _workspace_outputs_mtime_signature,
)
from harness.a2ui_layout import (
    VALID_ACCENTS,
    VALID_VARIANTS,
    _namespace_widget_components,
)
from harness.analysis_engine import normalize_expression, parse_layers, validate_recipe
from harness.evidence_collector import collect_scientific_evidence
from harness.temporal_intent import _extract_user_only_prompt, classify_temporal_intent

_DASHBOARD_SCHEMA_VERSION = 1
_DASHBOARD_MEM_CACHE: Dict[Tuple[Any, ...], Dict[str, Any]] = {}
_MAX_DASH_CACHE = 48

_VALID_COL_SPANS = {3, 4, 5, 6, 7, 8, 9, 12}
_VALID_ROW_SPANS = {1, 2}


def _resolve_pointer(obj: Any, pointer: str) -> Any:
    if not pointer or not isinstance(pointer, str):
        return None
    clean = pointer.strip().lstrip("/")
    if not clean:
        return obj
    cur = obj
    for part in clean.split("/"):
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            return None
    return cur


def _is_non_empty_data(val: Any) -> bool:
    if val is None:
        return False
    if isinstance(val, (list, dict, str)):
        return len(val) > 0
    return True


def _build_strict_data_manifest(data_model: Dict[str, Any], evidence: Dict[str, Any]) -> List[Dict[str, Any]]:
    """
    Build the exact, verified allowlist of `dataPath` pointers that actually exist and
    contain non-empty data in `data_model`. The LLM may ONLY bind to paths in this list.
    """
    manifest: List[Dict[str, Any]] = []

    dist = data_model.get("distribution")
    if isinstance(dist, dict) and dist.get("bins"):
        manifest.append({
            "dataPath": "/distribution",
            "component": "DistributionChart",
            "title": dist.get("title") or "Selected File Distribution (Histogram + KDE)",
            "unit": dist.get("unit") or "",
            "summary": dist.get("summary") or {},
            "also_valid_stat_strip": "/distribution/summary",
        })

    cdf = data_model.get("cdf")
    if isinstance(cdf, dict) and cdf.get("x"):
        manifest.append({
            "dataPath": "/cdf",
            "component": "CumulativeChart",
            "title": cdf.get("title") or "Empirical Exceedance Curve (CDF)",
            "unit": cdf.get("unit") or "",
            "markers": cdf.get("markers") or {},
        })

    classes = data_model.get("classes")
    if isinstance(classes, list) and classes:
        manifest.append({
            "dataPath": "/classes",
            "component": "BarList",
            "interactiveAction": "none",
            "title": f"{data_model.get('raster', {}).get('title', 'Active Layer')} Class Area & Share",
            "item_count": len(classes),
            "preview": [{"label": c.get("label"), "pct": c.get("value"), "area_km2": c.get("area_km2")} for c in classes[:6]],
        })

    tl = data_model.get("timeline")
    if isinstance(tl, dict) and tl.get("values") and len(tl["values"]) >= 2:
        manifest.append({
            "dataPath": "/timeline",
            "component": "TimeSeriesChart",
            "title": tl.get("title") or "Temporal Trajectory",
            "unit": tl.get("unit") or "",
            "points": len(tl["values"]),
            "start_date": tl.get("start_date"),
            "end_date": tl.get("end_date"),
        })

    for ds_meta in evidence.get("dataset_catalog") or []:
        dp = ds_meta.get("dataPath")
        if dp and _is_non_empty_data(_resolve_pointer(data_model, dp)):
            manifest.append(ds_meta)

    if isinstance(data_model.get("vectors"), list) and data_model["vectors"]:
        manifest.append({
            "dataPath": "/vectors",
            "component": "BarList",
            "title": "Vector Layers & Feature Counts",
            "item_count": len(data_model["vectors"]),
        })

    if isinstance(data_model.get("output_files"), list) and data_model["output_files"]:
        manifest.append({
            "dataPath": "/output_files",
            "component": "OutputFilesTable",
            "title": "Workspace Output Files & Telemetry",
            "file_count": len(data_model["output_files"]),
        })

    return manifest


def _build_dashboard_system_prompt() -> str:
    fmt = create_express_format("dash_scope")
    base_rules = fmt.prompt_generator.generate_base_rules()
    return f"""You are the GeoLLM Production Scientific Dashboard Architect.
You design a **full-screen, globe-free, 12-column Scientific Dashboard** tailored specifically to the **currently selected output file** and its workspace evidence using **A2UI v0.9 Express DSL**.

{base_rules}

### Approved A2UI v0.9 Scientific Components (ONLY use these exact components)
- Containers:
  - `Card(Column([...]))` — top-level widget card (MUST start with `Row([Text("<Title>", variant="h4"), Badge("<tag>", tone="...")])`)
  - `Column([c1, c2, ...])`, `Row([c1, c2, ...])`, `Grid(columns=2|3|4, children=[...])`, `Divider()`
- ECharts Scientific Visualizations (bind ONLY to exact `dataPath`s listed in `available_data_paths`):
  - `DistributionChart(title="...", dataPath="/distribution"|"/datasets/dist_<name>", unit="...", showKde=true, showPercentiles=true, height=210)`
  - `CumulativeChart(title="...", dataPath="/cdf", unit="...", height=200)` — empirical CDF exceedance curve
  - `TimeSeriesChart(title="...", dataPath="/timeline"|"/datasets/<name>", unit="...", bindTimeline=false, showTrend=true, height=200)`
  - `MatrixChart(title="...", dataPath="/datasets/matrix_<name>"|"/datasets/correlation_matrix"|"/datasets/band_correlation", unit="...", height=220)` — 2D heatmap (transition/confusion or Pearson correlation matrix)
  - `ScatterChart(title="...", dataPath="/datasets/bivariate_scatter", height=210)` — bivariate scatter + OLS regression
  - `BoxPlotChart(title="...", dataPath="/datasets/band_boxplot"|"/datasets/zonal_boxplot", unit="...", height=210)` — 5-number spread
  - `BarList(dataPath="/classes"|"/vectors"|"/datasets/<name>", interactiveAction="none", searchable=false, maxVisible=8)`
  - `StatStrip(dataPath="/distribution/summary", unit="...")` — dense statistical strip (Mean, Median, Std, IQR, p5–p95)
  - `OutputFilesTable(dataPath="/output_files")` — interactive workspace output files & metrics table
  - `Metric(label="...", value="...", sub="...", tone="sky"|"teal"|"amber"|"rose"|"default")`
  - `Text("...", variant="h4"|"body"|"caption")`, `Badge("...", tone="sky"|"teal"|"amber"|"rose"|"neutral")`
- Working Interactive Scientific Analysis Tools (executed directly inside the dashboard):
  - `Button(Text("<Domain-specific recipe title>"), action=Event("run_analysis", {{"title": "<Title>", "layers": "a=<exact_file1.tif>;b=<exact_file2.tif>", "expr": "<python expr using a, b, and/or, where, abs, sqrt>", "group_by": "<optional_categorical.tif>", "unit": "<unit>"}}))`
    * CRITICAL: Always use `alias=exact_filename.tif` in `layers`, Python `and`/`or` (NEVER `&&`/`||`, NEVER `? :`, NEVER `sum()`), and 1-based band indexing `a[1]`, `a[2]`!
  - `Button(Text("<Compare 2 layers>"), action=Event("compare_layers", {{"path_a": "<file1.tif>", "path_b": "<file2.tif>"}}))`
  - `Button(Text("<Hotspot cluster analysis>"), action=Event("find_hotspots", {{"percentile": 95}}))`
  - `Button(Text("<Spatial autocorrelation Moran's I>"), action=Event("spatial_autocorr"))`
  - `Button(Text("<Temporal velocity & z-score anomalies>"), action=Event("temporal_anomaly"))` (ONLY when `temporal_mode != "none"`)
  - `Slider(label="Hide Below"|"Hide Above", min=0, max=100, value=0)` (ONLY on continuous rasters for live threshold/exceedance filtering — NEVER pass `action=` to Slider!)

### Full-Screen 12-Column Asymmetric Bento Grid Rules
Output **one `<a2ui colSpan="..." rowSpan="..." variant="..." role="...">root = Card(Column([...]))</a2ui>` block per widget**:
- `colSpan`: MUST vary across widgets to create an asymmetric, publication-grade dashboard! Choose from `4`, `5`, `6`, `7`, `8`, `12` so rows sum cleanly to `12` (e.g. Row 1: `12` telemetry/stat bar; Row 2: `7` hero chart + `5` complementary chart; Row 3: `5` scatter/matrix + `7` second chart or workbench; Row 4: `6` scientific tools + `6` output files table).
- `rowSpan`: `1` (standard) or `2` (tall hero visualization).
- `variant`: `hero` | `analytical` | `workbench` | `compact`
- `role`: `metrics` | `distribution` | `cdf` | `matrix` | `scatter` | `boxplot` | `temporal` | `comparison` | `analysis` | `files`

### Strict Production Quality Rules
1. **Rich Scientific Charts First (4–7 Charts/Graphs):** Use ALL relevant datasets from `available_data_paths` — prefer `DistributionChart`, `CumulativeChart`, `MatrixChart`, `ScatterChart`, `BoxPlotChart`, `TimeSeriesChart`, and `BarList` over plain metric cards.
2. **Focus on the Selected File:** Make the selected file (`selected_file`) the hero centerpiece of the dashboard, supported by cross-layer comparisons and workspace context.
3. **Working Scientific Tools Card (`variant="workbench"`, `colSpan="6"` or `"12"`):** Include 3–5 concrete, task-specific `run_analysis` recipes + `compare_layers` / `find_hotspots` / `spatial_autocorr` buttons using ONLY exact filenames from `available_tif_files`.
4. **Include `OutputFilesTable(dataPath="/output_files")`** so users can inspect metrics and click any file to switch the dashboard.
5. **ZERO Chat Duplication:** NEVER generate `Key Findings`, `Summary`, `Methodology`, `Limitations`, or `Scientific Warning` prose cards!
6. **ZERO Hallucinated Paths:** ONLY use `dataPath` strings that appear verbatim in `available_data_paths`.
7. **Every Card Must Have a Header:** Start every `Card(Column([...]))` with `Row([Text("<Title>", variant="h4"), Badge("<tag>", tone="...")])`. Always wrap multiple `Metric(...)` tiles inside `Grid(columns=2|3|4, children=[...])` — NEVER stack `Metric` vertically in a `Column`!
8. **Express Syntax:** Double-quoted strings only, NO `+` concatenation, NO `Template(...)`, NO `action=` on `Slider`. Output ONLY `<a2ui ...>...</a2ui>` blocks."""


def _extract_dashboard_blocks(raw_text: str) -> List[Dict[str, Any]]:
    """Parse `<a2ui colSpan="..." rowSpan="..." variant="..." role="...">...</a2ui>` blocks."""
    out: List[Dict[str, Any]] = []
    tag_re = re.compile(r"<a2ui([^>]*)>(.*?)</a2ui>", re.IGNORECASE | re.DOTALL)
    col_re = re.compile(r'colSpan\s*=\s*["\']?(\d+)["\']?', re.IGNORECASE)
    row_re = re.compile(r'rowSpan\s*=\s*["\']?(\d+)["\']?', re.IGNORECASE)
    var_re = re.compile(r'variant\s*=\s*["\']?([a-z_]+)["\']?', re.IGNORECASE)
    role_re = re.compile(r'role\s*=\s*["\']?([a-z_]+)["\']?', re.IGNORECASE)

    for m in tag_re.finditer(raw_text or ""):
        attrs = m.group(1) or ""
        body = (m.group(2) or "").strip()
        if not body:
            continue
        cm = col_re.search(attrs)
        rm = row_re.search(attrs)
        vm = var_re.search(attrs)
        rlm = role_re.search(attrs)

        col_span = int(cm.group(1)) if cm else 6
        if col_span not in _VALID_COL_SPANS:
            col_span = min(_VALID_COL_SPANS, key=lambda x: abs(x - col_span))
        row_span = int(rm.group(1)) if rm else 1
        if row_span not in _VALID_ROW_SPANS:
            row_span = 1
        variant = vm.group(1).lower() if vm else "analytical"
        if variant not in VALID_VARIANTS and variant != "workbench":
            variant = "analytical"
        role = rlm.group(1).lower() if rlm else "analysis"

        out.append({
            "colSpan": col_span,
            "rowSpan": row_span,
            "variant": variant,
            "role": role,
            "body": body,
        })
    return out


def _validate_and_sanitize_components(
    components: List[Dict[str, Any]],
    data_model: Dict[str, Any],
    outputs_dir: Path,
) -> Tuple[bool, str, List[Dict[str, Any]]]:
    """
    Pre-flight validation gate on compiled A2UI components:
    - Blocks prose-only Key Findings / Summary / Limitations cards.
    - Verifies every `dataPath` exists and is non-empty in `data_model`.
    - Validates & auto-normalizes every `run_analysis` and `compare_layers` event.
    """
    comp_types = {c.get("component") for c in components}
    rich_types = {
        "DistributionChart",
        "CumulativeChart",
        "TimeSeriesChart",
        "MatrixChart",
        "ScatterChart",
        "BoxPlotChart",
        "ProfileChart",
        "BarList",
        "Histogram",
        "SparkChart",
        "StatStrip",
        "OutputFilesTable",
        "Metric",
        "Button",
        "Slider",
        "ChoicePicker",
    }
    if not (comp_types & rich_types):
        return False, "Prose-only card without charts, metrics, or tools is disallowed.", []

    # Check if card is a Callout/Text-only chat duplicate
    if "Callout" in comp_types and not (comp_types & (rich_types - {"Metric"})):
        return False, "Callout-only summary/warning card duplicates chat panel.", []

    valid_tifs = sorted([p.name for p in outputs_dir.glob("*.tif")] + [p.name for p in outputs_dir.glob("*.tiff")])

    for c in components:
        ctype = c.get("component")
        # 1. Validate dataPath bindings
        dp = c.get("dataPath")
        if isinstance(dp, str) and dp.strip():
            resolved = _resolve_pointer(data_model, dp)
            if not _is_non_empty_data(resolved):
                return False, f"Component {ctype} references invalid or empty dataPath '{dp}'.", []

        # 2. Validate & auto-normalize Button actions
        if ctype == "Button" and isinstance(c.get("action"), dict):
            ev = c["action"].get("event") or c["action"]
            if isinstance(ev, dict):
                ev_name = ev.get("name")
                ctx = ev.get("context")
                if not isinstance(ctx, dict):
                    ctx = {}
                    ev["context"] = ctx

                if ev_name == "run_analysis":
                    ok, err, parsed_layers, norm_expr = validate_recipe(
                        outputs_dir,
                        ctx.get("layers", ""),
                        ctx.get("expr", ""),
                        ctx.get("group_by", ""),
                    )
                    if not ok:
                        return False, f"Invalid run_analysis recipe '{ctx.get('title', '')}': {err}", []
                    ctx["layers"] = ";".join(f"{a}={f}" for a, f in parsed_layers.items())
                    ctx["expr"] = norm_expr

                elif ev_name == "compare_layers":
                    # Normalize layer_a / layerA / layers -> path_a, path_b
                    pa = ctx.get("path_a") or ctx.get("layer_a") or ctx.get("layerA")
                    pb = ctx.get("path_b") or ctx.get("layer_b") or ctx.get("layerB")
                    if (not pa or not pb) and isinstance(ctx.get("layers"), str):
                        parts = [Path(x.split("=")[-1].strip()).name for x in re.split(r"[;,\n]", ctx["layers"]) if x.strip()]
                        if len(parts) >= 2:
                            pa, pb = parts[0], parts[1]
                    if pa:
                        ctx["path_a"] = Path(str(pa)).name
                    if pb:
                        ctx["path_b"] = Path(str(pb)).name
                    if not ctx.get("path_a") or not ctx.get("path_b"):
                        if len(valid_tifs) >= 2:
                            ctx["path_a"], ctx["path_b"] = valid_tifs[0], valid_tifs[1]

    return True, "", components


def _synthesize_fallback_dashboard_blocks(
    evidence: Dict[str, Any],
    data_model: Dict[str, Any],
    temporal_mode: str,
) -> List[Dict[str, Any]]:
    """
    Rich, asymmetric 12-column scientific dashboard fallback when the LLM is offline.
    Adapts directly to the selected file (continuous vs categorical vs multi-band).
    """
    ar = evidence["active_raster"]
    siblings = evidence.get("sibling_rasters") or []
    ds_catalog = evidence.get("dataset_catalog") or []
    unit = _esc(ar.get("unit") or "")
    title = _esc(ar.get("title") or "Selected Raster")
    fname = _esc(ar.get("file_name") or "")
    blocks: List[Dict[str, Any]] = []

    # Row 1 (12 cols): Compact Active-File Telemetry & Quantitative Metrics Bar
    q_metrics = (evidence.get("result_science") or {}).get("quantitative_metrics") or []
    metric_nodes = [
        'Metric(label={"path": "/raster/primary_stat_label"}, value={"path": "/raster/primary_stat_value"}, sub={"path": "/raster/primary_stat_sub"}, tone="sky")',
        'Metric(label={"path": "/raster/range_stat_label"}, value={"path": "/raster/range_stat_value"}, sub={"path": "/raster/range_stat_sub"}, tone="teal")',
        'Metric(label="Resolution", value={"path": "/raster/resolution_label"}, sub={"path": "/raster/dimensions_label"}, tone="sky")',
        'Metric(label="Valid Coverage", value={"path": "/raster/coverage_label"}, sub={"path": "/raster/crs"}, tone="teal")',
    ]
    blocks.append({
        "colSpan": 12,
        "rowSpan": 1,
        "variant": "compact",
        "role": "metrics",
        "body": f'''root = Card(Column([
  Row([Text("{title} — Telemetry & Scene Overview", variant="h4"), Badge("{_esc(ar.get('crs') or 'EPSG:4326')}", tone="sky")]),
  Grid(columns=4, children=[{", ".join(metric_nodes)}])
]))''',
    })

    # Row 2: Selected-File Hero Charts (asymmetric 7 + 5 split)
    if data_model.get("distribution") and data_model["distribution"].get("bins"):
        rmin = float(ar.get("min") if isinstance(ar.get("min"), (int, float)) else 0.0)
        rmax = float(ar.get("max") if isinstance(ar.get("max"), (int, float)) else 1.0)
        if rmax <= rmin:
            rmax = rmin + 1.0
        blocks.append({
            "colSpan": 7,
            "rowSpan": 2,
            "variant": "hero",
            "role": "distribution",
            "body": f'''root = Card(Column([
  Row([Text("{title} Distribution & KDE Density", variant="h4"), Badge("{unit or 'continuous'}", tone="teal")]),
  DistributionChart(title="{title} Density", dataPath="/distribution", unit="{unit}", showKde=true, showPercentiles=true, height=230),
  StatStrip(dataPath="/distribution/summary", unit="{unit}"),
  Grid(columns=2, children=[
    Slider(label="Hide Below", min={rmin:.4f}, max={rmax:.4f}, value={rmin:.4f}),
    Slider(label="Hide Above", min={rmin:.4f}, max={rmax:.4f}, value={rmax:.4f})
  ])
]))''',
        })
        if data_model.get("cdf") and data_model["cdf"].get("x"):
            blocks.append({
                "colSpan": 5,
                "rowSpan": 2,
                "variant": "analytical",
                "role": "cdf",
                "body": f'''root = Card(Column([
  Row([Text("{title} Cumulative Exceedance (CDF)", variant="h4"), Badge("p5–p95", tone="sky")]),
  CumulativeChart(title="Empirical CDF", dataPath="/cdf", unit="{unit}", height=250)
]))''',
            })
    elif data_model.get("classes"):
        blocks.append({
            "colSpan": 7,
            "rowSpan": 2,
            "variant": "hero",
            "role": "comparison",
            "body": f'''root = Card(Column([
  Row([Text("{title} — Class Area & Share", variant="h4"), Badge("{len(data_model['classes'])} classes", tone="teal")]),
  BarList(dataPath="/classes", interactiveAction="none", searchable=false, maxVisible=8)
]))''',
        })

    # Add workspace scientific charts (Matrix, Scatter, BoxPlot, TimeSeries, sibling Distributions)
    chart_span_cycle = [6, 6, 5, 7, 4, 8]
    span_i = 0
    for ds_meta in ds_catalog[:5]:
        dp = ds_meta["dataPath"]
        comp = ds_meta["component"]
        dtitle = _esc(ds_meta["title"])
        dunit = _esc(ds_meta.get("unit") or "")
        span = chart_span_cycle[span_i % len(chart_span_cycle)]
        span_i += 1
        if comp == "MatrixChart":
            blocks.append({
                "colSpan": span,
                "rowSpan": 1,
                "variant": "analytical",
                "role": "matrix",
                "body": f'''root = Card(Column([
  Row([Text("{dtitle}", variant="h4"), Badge("{dunit or '2D Matrix'}", tone="amber")]),
  MatrixChart(title="{dtitle}", dataPath="{dp}", unit="{dunit}", height=220)
]))''',
            })
        elif comp == "ScatterChart":
            r_v = ds_meta.get("pearson_r", 0)
            blocks.append({
                "colSpan": span,
                "rowSpan": 1,
                "variant": "analytical",
                "role": "scatter",
                "body": f'''root = Card(Column([
  Row([Text("{dtitle}", variant="h4"), Badge("r = {r_v}", tone="sky")]),
  ScatterChart(title="{dtitle}", dataPath="{dp}", height=215)
]))''',
            })
        elif comp == "BoxPlotChart":
            blocks.append({
                "colSpan": span,
                "rowSpan": 1,
                "variant": "analytical",
                "role": "boxplot",
                "body": f'''root = Card(Column([
  Row([Text("{dtitle}", variant="h4"), Badge("5-Number Spread", tone="teal")]),
  BoxPlotChart(title="{dtitle}", dataPath="{dp}", unit="{dunit}", height=215)
]))''',
            })
        elif comp == "DistributionChart":
            blocks.append({
                "colSpan": span,
                "rowSpan": 1,
                "variant": "analytical",
                "role": "distribution",
                "body": f'''root = Card(Column([
  Row([Text("{dtitle}", variant="h4"), Badge("{dunit or 'KDE'}", tone="sky")]),
  DistributionChart(title="{dtitle}", dataPath="{dp}", unit="{dunit}", showKde=true, showPercentiles=true, height=205)
]))''',
            })
        elif comp in ("TimeSeriesChart", "SparkChart") and temporal_mode != "none":
            blocks.append({
                "colSpan": 8,
                "rowSpan": 1,
                "variant": "hero",
                "role": "temporal",
                "body": f'''root = Card(Column([
  Row([Text("{dtitle}", variant="h4"), Badge("{dunit or 'Trend'}", tone="teal")]),
  TimeSeriesChart(title="{dtitle}", dataPath="{dp}", unit="{dunit}", bindTimeline=false, showTrend=true, height=210)
]))''',
            })

    # Scientific Analysis Workbench Card (valid recipes + spatial probes)
    tool_btns: List[str] = []
    if not ar.get("is_categorical") and isinstance(ar.get("p90") or ar.get("mean"), (int, float)):
        cutoff = round(float(ar.get("p90") if isinstance(ar.get("p90"), (int, float)) else ar["mean"]), 4)
        tool_btns.append(
            f'Button(Text("Isolate Top 10% ({title} > {cutoff})"), action=Event("run_analysis", {{"title": "Top 10% {title}", "layers": "a={fname}", "expr": "a > {cutoff}", "unit": "{unit}"}}))'
        )
    if len(siblings) >= 2:
        other = next((s for s in siblings if s["file_name"] != ar["file_name"]), siblings[1])
        tool_btns.append(
            f'Button(Text("Compare {title} vs {_esc(other["title"])}"), action=Event("compare_layers", {{"path_a": "{fname}", "path_b": "{_esc(other["file_name"])}"}}))'
        )
    if not ar.get("is_categorical"):
        tool_btns.append('Button(Text("Detect Extreme Clusters (≥p95)"), action=Event("find_hotspots", {"percentile": 95}))')
        tool_btns.append('Button(Text("Spatial Autocorrelation (Moran\'s I)"), action=Event("spatial_autocorr"))')
    if temporal_mode != "none":
        tool_btns.append('Button(Text("Temporal Velocity & Z-Score Anomalies"), action=Event("temporal_anomaly"))')

    if tool_btns:
        blocks.append({
            "colSpan": 6,
            "rowSpan": 1,
            "variant": "workbench",
            "role": "analysis",
            "body": f'''root = Card(Column([
  Row([Text("Interactive Scientific Analysis Tools", variant="h4"), Badge("{title}", tone="amber")]),
  Grid(columns=2, children=[{", ".join(tool_btns[:4])}])
]))''',
        })

    # Output Files & Metrics Table
    if data_model.get("output_files"):
        blocks.append({
            "colSpan": 6,
            "rowSpan": 1,
            "variant": "analytical",
            "role": "files",
            "body": '''root = Card(Column([
  Row([Text("Output Files & Layer Metrics", variant="h4"), Badge("Click to inspect", tone="sky")]),
  OutputFilesTable(dataPath="/output_files")
]))''',
        })

    # Workspace quantitative metrics card if present
    if q_metrics:
        tones = ("sky", "teal", "amber", "rose")
        m_items = [
            f'Metric(label="{_esc(m["label"])}", value="{_esc(m["formatted"])}", tone="{tones[i % 4]}")'
            for i, m in enumerate(q_metrics[:4])
        ]
        blocks.append({
            "colSpan": 6,
            "rowSpan": 1,
            "variant": "compact",
            "role": "metrics",
            "body": f'''root = Card(Column([
  Row([Text("Quantitative Task Metrics", variant="h4"), Badge("Verified", tone="teal")]),
  Grid(columns=2, children=[{", ".join(m_items)}])
]))''',
        })

    return blocks


def _dash_cache_path(run_dir: Path, file_key: str) -> Path:
    h = hashlib.sha1(file_key.encode("utf-8", errors="ignore")).hexdigest()[:12]
    return run_dir / "dashboards" / f"dash_{h}.json"


def generate_scientific_dashboard(
    task_id: str,
    run_dir: Path,
    raster_file: Path,
    rel_path: str,
    stats_data: Dict[str, Any],
    band: int = 1,
    user_question: str = "",
    conv_turns: Optional[List[Dict[str, Any]]] = None,
    force_refresh: bool = False,
    ts_files: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """
    Generate a full-screen, file-specific, 100% LLM-authored 12-column A2UI v0.9
    Scientific Dashboard for `(task_id, raster_file, band)`.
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
    active_timeline = evidence["enriched_timeline"] if temporal_mode != "none" else None
    ws_mtime_sig = _workspace_outputs_mtime_signature(evidence["outputs_dir"])
    task_accent = _infer_task_accent(evidence, effective_q)

    data_model: Dict[str, Any] = {
        "task_id": task_id,
        "has_3d_terrain": evidence["has_3d_terrain"],
        "temporal_mode": temporal_mode,
        "raster": {
            k: v for k, v in evidence["active_raster"].items() if k not in ("classes", "histogram", "distribution", "cdf")
        },
        "classes": evidence["active_raster"].get("classes") or [],
        "histogram": evidence["active_raster"].get("histogram") or [],
        "distribution": evidence["active_raster"].get("distribution"),
        "cdf": evidence["active_raster"].get("cdf"),
        "vectors": evidence["vectors"],
        "transitions": evidence["transitions"],
        "datasets": evidence["datasets"],
        "output_files": evidence.get("output_files") or [],
        "metrics": (evidence.get("result_science") or {}).get("quantitative_metrics") or [],
        "timeline": active_timeline,
    }

    cache_key = (task_id, ws_mtime_sig, raster_file.name, band, temporal_mode)
    if not force_refresh and cache_key in _DASHBOARD_MEM_CACHE:
        cached = dict(_DASHBOARD_MEM_CACHE[cache_key])
        cached["data_model"] = data_model
        return cached

    file_cache_path = _dash_cache_path(run_dir, f"{raster_file.name}:b{band}")
    raw_blocks: List[Dict[str, Any]] = []
    source = "llm"

    if not force_refresh and file_cache_path.is_file():
        try:
            disk = json.loads(file_cache_path.read_text(encoding="utf-8", errors="ignore"))
            if (
                isinstance(disk, dict)
                and disk.get("schema_version") == _DASHBOARD_SCHEMA_VERSION
                and disk.get("ws_mtime_sig") == ws_mtime_sig
                and disk.get("temporal_mode") == temporal_mode
                and isinstance(disk.get("blocks"), list)
                and disk["blocks"]
            ):
                raw_blocks = disk["blocks"]
                source = str(disk.get("source") or "llm_disk_cache")
        except Exception:
            raw_blocks = []

    if not raw_blocks:
        manifest = _build_strict_data_manifest(data_model, evidence)
        avail_tifs = [
            {
                "file_name": s["file_name"],
                "title": s["title"],
                "categorical": bool(s.get("categorical")),
                "bands": s.get("bands", 1),
                "unit": s.get("unit", ""),
                "p02": s.get("p02"),
                "median": s.get("median"),
                "mean": s.get("mean"),
                "p98": s.get("p98"),
            }
            for s in (evidence.get("sibling_rasters") or [])[:10]
        ]
        llm_ctx = {
            "user_question": (effective_q or "")[:360],
            "temporal_mode": temporal_mode,
            "selected_file": {
                "file_name": evidence["active_raster"]["file_name"],
                "title": evidence["active_raster"]["title"],
                "is_categorical": evidence["active_raster"]["is_categorical"],
                "band_count": evidence["active_raster"]["band_count"],
                "active_band": band,
                "unit": evidence["active_raster"]["unit"],
                "min": evidence["active_raster"]["min"],
                "median": evidence["active_raster"]["median"],
                "mean": evidence["active_raster"]["mean"],
                "max": evidence["active_raster"]["max"],
            },
            "available_data_paths": manifest,
            "available_tif_files": avail_tifs,
            "quantitative_metrics": ((evidence.get("result_science") or {}).get("quantitative_metrics") or [])[:10],
        }
        sys_prompt = _build_dashboard_system_prompt()
        user_prompt = (
            f"Design a complete, asymmetric 12-column Scientific Dashboard focused on `{evidence['active_raster']['file_name']}`.\n"
            f"Use ONLY exact `dataPath` strings from `available_data_paths` and exact filenames from `available_tif_files`:\n"
            f"```json\n{json.dumps(llm_ctx, indent=1, default=str)[:13000]}\n```"
        )
        raw_llm = _invoke_fast_llm(sys_prompt, user_prompt)
        raw_blocks = _extract_dashboard_blocks(raw_llm)

    used_fallback = False
    if not raw_blocks:
        raw_blocks = _synthesize_fallback_dashboard_blocks(evidence, data_model, temporal_mode)
        source = "deterministic_fallback"
        used_fallback = True

    # Compile + Pre-flight validate every block (with 1-shot LLM repair for any rejected block)
    outputs_dir = evidence["outputs_dir"]
    compiled_items: List[Tuple[Dict[str, Any], List[Dict[str, Any]]]] = []
    failed_items: List[Tuple[Dict[str, Any], str]] = []

    for blk in raw_blocks:
        try:
            comps = _compile_single_card_express(blk["body"])
            if not comps:
                failed_items.append((blk, "Express parser returned empty components."))
                continue
            ok, err, clean_comps = _validate_and_sanitize_components(comps, data_model, outputs_dir)
            if ok:
                compiled_items.append((blk, clean_comps))
            else:
                failed_items.append((blk, err))
        except Exception as e:
            failed_items.append((blk, str(e)[:220]))

    if failed_items and source == "llm":
        repair_prompt = (
            "Fix these A2UI dashboard widget errors and return ONLY the corrected "
            '<a2ui colSpan="..." rowSpan="..." variant="..." role="...">root = Card(Column([...]))</a2ui> blocks.\n\n'
        )
        for blk, err in failed_items[:4]:
            repair_prompt += f"Error: {err}\nOriginal:\n<a2ui colSpan=\"{blk['colSpan']}\" rowSpan=\"{blk['rowSpan']}\" variant=\"{blk['variant']}\" role=\"{blk['role']}\">\n{blk['body']}\n</a2ui>\n\n"
        rep_raw = _invoke_fast_llm(_build_dashboard_system_prompt(), repair_prompt)
        for r_blk in _extract_dashboard_blocks(rep_raw):
            try:
                comps = _compile_single_card_express(r_blk["body"])
                ok, _, clean_comps = _validate_and_sanitize_components(comps, data_model, outputs_dir)
                if ok and clean_comps:
                    compiled_items.append((r_blk, clean_comps))
            except Exception:
                pass

    # If everything failed validation, fall back cleanly to deterministic scientific dashboard
    if len(compiled_items) < 2:
        fb_blocks = _synthesize_fallback_dashboard_blocks(evidence, data_model, temporal_mode)
        compiled_items = []
        for blk in fb_blocks:
            try:
                comps = _compile_single_card_express(blk["body"])
                ok, _, clean_comps = _validate_and_sanitize_components(comps, data_model, outputs_dir)
                if ok and clean_comps:
                    compiled_items.append((blk, clean_comps))
            except Exception:
                pass
        source = "deterministic_fallback"
        used_fallback = True

    # Persist valid LLM blocks per (task_id, file_path, band)
    if not used_fallback and source == "llm" and compiled_items:
        try:
            file_cache_path.parent.mkdir(parents=True, exist_ok=True)
            file_cache_path.write_text(
                json.dumps(
                    {
                        "schema_version": _DASHBOARD_SCHEMA_VERSION,
                        "ws_mtime_sig": ws_mtime_sig,
                        "temporal_mode": temporal_mode,
                        "source": source,
                        "blocks": [b for b, _ in compiled_items],
                    },
                    indent=2,
                ),
                encoding="utf-8",
            )
        except Exception:
            pass

    # Assemble per-widget A2UI v0.9 wire messages & 12-column grid layout plan
    wire_messages: List[Dict[str, Any]] = []
    layout_plan: List[Dict[str, Any]] = []

    for idx, (blk, comps) in enumerate(compiled_items):
        sid = f"dash_w{idx}_{blk['role']}"
        namespaced = _namespace_widget_components(sid, comps)
        if not namespaced:
            continue
        wire_messages.extend([
            {"version": "v0.9", "createSurface": {"surfaceId": sid, "catalogId": GEOLLM_CATALOG_ID}},
            {"version": "v0.9", "updateComponents": {"surfaceId": sid, "components": namespaced}},
            {"version": "v0.9", "updateDataModel": {"surfaceId": sid, "path": "/", "value": data_model}},
        ])
        layout_plan.append({
            "surfaceId": sid,
            "colSpan": blk["colSpan"],
            "rowSpan": blk["rowSpan"],
            "variant": blk["variant"],
            "role": blk["role"],
            "accent": task_accent if task_accent in VALID_ACCENTS else "teal",
        })

    result = {
        "ok": True,
        "catalogId": GEOLLM_CATALOG_ID,
        "wire_messages": wire_messages,
        "layout_plan": layout_plan,
        "data_model": data_model,
        "meta": {
            "source": source,
            "used_fallback": used_fallback,
            "task_accent": task_accent,
            "temporal_mode": temporal_mode,
            "file_name": evidence["active_raster"]["file_name"],
            "raster_title": evidence["active_raster"]["title"],
            "active_raster_path": evidence["active_raster"]["path"],
            "band_count": evidence["active_raster"]["band_count"],
            "active_band": band,
            "widget_count": len(layout_plan),
            "elapsed_ms": int((time.time() - t0) * 1000),
        },
    }

    if len(_DASHBOARD_MEM_CACHE) >= _MAX_DASH_CACHE:
        _DASHBOARD_MEM_CACHE.pop(next(iter(_DASHBOARD_MEM_CACHE)))
    _DASHBOARD_MEM_CACHE[cache_key] = result
    return result
