"""
Unified Dynamic U-Shaped Scientific Dashboard Planner & Cache for GeoLLM.

Architecture:
1. Checks `runs/<task_id>/dashboard_spec.json` first. If cached and `force=False`,
   loads the saved LLM `DashboardPlan` in <20ms with 0 LLM calls (transparently
   migrating legacy `{left, right, bottom_middle}` caches into unified `widgets[]`).
2. When generating fresh (or when `force_regenerate=True`), measures the exact
   available U-shaped pixel geometry (with Analysis Overlays excluded) and sends
   it alongside `WIDGET_REQUIREMENTS_CATALOG` and the task's `DatasetManifest`
   to the LLM to author ONE unified logical layout (`u_layout` + `widgets[]`).
3. Validates the LLM output with `validate_unified_plan(...)`. If any hard
   constraint fails (invalid data path, duplicate dataset, widget below minimum
   readable pixels, or unchanged regeneration layout), sends exact validation
   feedback back to the LLM for up to 2 corrective turns instead of silently
   downgrading or overriding the layout.
"""

from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests

from harness import llm
from harness.bento_catalog import build_bento_shortlist
from harness.bento_grid import compute_bento_grid
from harness.dashboard_schema import (
    WIDGET_REQUIREMENTS_CATALOG,
    DashboardPlan,
    _available_tool_modes_for_workspace,
    compile_plan_to_a2ui_messages,
    compute_u_arm_dimensions,
    validate_unified_plan,
)
from harness.evidence_collector import expand_manifest_for_bento

DASHBOARD_CACHE_FILENAME = "dashboard_spec.json"
BENTO_CACHE_FILENAME = "dashboard_spec_bento.json"
MAX_REPAIR_RETRIES = 2


def _call_dashboard_llm_messages(
    messages: List[Dict[str, str]],
    temperature: float = 0.25,
) -> str:
    """
    Call OpenRouter (or configured provider) with a multi-turn message list so
    corrective validation feedback can be sent cleanly on retry.
    """
    import harness

    harness.reload_dotenv()
    key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    dash_model = (
        os.environ.get("GEOLLM_DASHBOARD_MODEL", "").strip()
        or os.environ.get("GEOLLM_UI_MODEL", "").strip()
        or "google/gemini-3.8-flash"
    )
    fallback_model = os.environ.get("GEOLLM_MODEL", "").strip() or "google/gemini-3.8-flash"

    if key or llm.PROVIDER == "openrouter":
        if not key:
            raise RuntimeError("OPENROUTER_API_KEY is not set in environment")
        headers = {
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
        }
        candidate_models = [dash_model]
        if fallback_model and fallback_model not in candidate_models:
            candidate_models.append(fallback_model)
        total_chars = sum(len(str(m.get("content") or "")) for m in messages)
        last_err: Optional[str] = None
        for target_model in candidate_models:
            m_low = target_model.lower()
            payload: Dict[str, Any] = {
                "model": target_model,
                "messages": messages,
                "temperature": temperature,
                "max_tokens": 12288 if "gemini" in m_low else 8192,
            }
            # Anthropic models on OpenRouter can return HTTP 200 with empty content when
            # OpenAI-style response_format=json_object is combined with reasoning mode.
            if "anthropic" not in m_low and "claude" not in m_low:
                payload["response_format"] = {"type": "json_object"}
            if "anthropic" in m_low or "claude" in m_low:
                payload["reasoning"] = {"effort": "none"}
            elif "gemini" in m_low:
                payload["reasoning"] = {"effort": "low"}
            t_call = time.perf_counter()
            print(
                f"[Timing][PlannerLLM] Calling OpenRouter model={target_model}, "
                f"turns={len(messages)}, prompt_chars={total_chars}, temp={temperature}...",
                flush=True,
            )
            r = None
            try:
                r = requests.post(llm.OPENROUTER_URL, headers=headers, json=payload, timeout=90)
                if r.status_code == 400 and "reasoning" in payload and "reasoning" in r.text.lower():
                    payload.pop("reasoning", None)
                    r = requests.post(llm.OPENROUTER_URL, headers=headers, json=payload, timeout=90)
                dt = time.perf_counter() - t_call
                if r.status_code == 200:
                    res_json = r.json()
                    if isinstance(res_json, dict) and "error" in res_json:
                        err_obj = res_json["error"]
                        last_err = f"OpenRouter 200 JSON error: {err_obj}"
                    else:
                        choices = res_json.get("choices") or []
                        if choices:
                            ch0 = choices[0]
                            msg = ch0.get("message") or {}
                            text = msg.get("content") or ""
                            if text.strip():
                                print(
                                    f"[Timing][PlannerLLM] model={target_model} OK in {dt:.2f}s ({len(text)} chars)",
                                    flush=True,
                                )
                                return text
                            last_err = (
                                f"OpenRouter 200 empty content from {target_model} "
                                f"(finish_reason={ch0.get('finish_reason')!r}, "
                                f"usage={res_json.get('usage')}, msg_keys={list(msg.keys())})"
                            )
                        else:
                            last_err = f"OpenRouter 200 no choices from {target_model}"
                else:
                    last_err = f"OpenRouter HTTP {r.status_code}: {r.text[:200]}"
                print(
                    f"[Timing][PlannerLLM] model={target_model} failed in {dt:.2f}s -> {last_err}",
                    flush=True,
                )
            except Exception as exc:
                dt = time.perf_counter() - t_call
                last_err = f"exception: {exc}"
                print(
                    f"[Timing][PlannerLLM] model={target_model} errored in {dt:.2f}s -> {last_err}",
                    flush=True,
                )
            if r is not None and r.status_code == 404:
                continue
            break
        t_fb = time.perf_counter()
        print(
            f"[Timing][PlannerLLM] Falling back to llm._openrouter model={candidate_models[-1]} (reason={last_err})...",
            flush=True,
        )
        fb_out = llm._openrouter(messages, show=False, model=candidate_models[-1], stream=False)
        print(
            f"[Timing][PlannerLLM] Fallback model={candidate_models[-1]} completed in {time.perf_counter() - t_fb:.2f}s ({len(fb_out or '')} chars)",
            flush=True,
        )
        return fb_out

    print(
        f"[A2UI Dashboard] Calling local/configured LLM planner → provider={llm.PROVIDER}, model={llm.MODEL}...",
        flush=True,
    )
    return llm.chat(messages, fmt="json", show=False)


def _call_dashboard_llm(prompt: str, temperature: float = 0.25) -> str:
    """Single-turn convenience wrapper (kept for test mocking compatibility)."""
    messages = [
        {
            "role": "system",
            "content": (
                "You are GeoLLM's Scientific Geospatial Dashboard Architect. "
                "You design ONE unified, dynamic, chart-heavy scientific dashboard across a fixed "
                "U-shaped space around a central 3D globe using real computed NumPy/rasterio datasets. "
                "Return ONLY valid JSON matching the schema."
            ),
        },
        {"role": "user", "content": prompt},
    ]
    return _call_dashboard_llm_messages(messages, temperature=temperature)


def _extract_json_dict(raw_text: str) -> Dict[str, Any]:
    text = (raw_text or "").strip()
    fence = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, flags=re.S | re.I)
    if fence:
        text = fence.group(1).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        candidate = text[start : end + 1]
        try:
            return json.loads(candidate)
        except json.JSONDecodeError:
            cleaned = re.sub(r",\s*([}\]])", r"\1", candidate)
            try:
                return json.loads(cleaned)
            except json.JSONDecodeError:
                pass
    # Scan for the first valid JSON object anywhere in the response
    decoder = json.JSONDecoder()
    for idx, ch in enumerate(text):
        if ch == "{":
            try:
                obj, _ = decoder.raw_decode(text, idx)
                if isinstance(obj, dict):
                    return obj
            except json.JSONDecodeError:
                continue
    raise ValueError(f"No valid JSON object found in LLM output ({len(text)} chars): {text[:160]!r}")


def _build_u_geometry_summary(u_geometry: Dict[str, Any]) -> Dict[str, Any]:
    """Summarize exact available pixel boxes for each U-layout corner-ownership choice."""
    return {
        "fixed_outer_frame": {
            "left_wing_width_px": int(u_geometry.get("left_w") or 320),
            "right_wing_width_px": int(u_geometry.get("right_w") or 320),
            "bottom_dock_height_px": int(u_geometry.get("bottom_h") or 224),
            "analysis_overlays_excluded_top_right_px": int(u_geometry.get("overlays_h") or 280),
            "gap_px": int(u_geometry.get("gap_px") or 10),
        },
        "available_arm_dimensions_by_u_layout": {
            mode: compute_u_arm_dimensions(u_geometry, mode)  # type: ignore[arg-type]
            for mode in ("full_bottom", "left_bottom", "right_bottom", "pillars")
        },
    }


def _build_bento_geometry_summary(u_geometry: Dict[str, Any]) -> Dict[str, Any]:
    """Summarize exact 2D Bento cell grids (cols x rows + cell px) for each U-layout choice."""
    return {
        mode: compute_bento_grid(u_geometry, mode)
        for mode in ("full_bottom", "left_bottom", "right_bottom", "pillars")
    }


def _derive_data_driven_lens(
    manifest: List[Dict[str, Any]],
    allowed_tool_modes: List[str],
    seed: int,
) -> str:
    """
    Build a fresh analytical focus strictly from the datasets and tool capabilities
    actually present in this workspace (zero hardcoded domain assumptions).
    """
    all_compat = {w for m in manifest for w in (m.get("compatibleWidgets") or [])}
    lenses: List[str] = []
    if all_compat & {"TemporalAnimationPlayer", "TimeSeriesPlot"}:
        lenses.append("Temporal Evolution & Trajectory: foreground multi-date change dynamics and temporal anomalies.")
    if all_compat & {"ScatterRegression", "HeatmapMatrix", "SankeyFlow"}:
        lenses.append("Cross-Layer Relationships & Transitions: foreground bivariate correlations, transition matrices, or class flows.")
    if all_compat & {"DistributionPlot", "BoxViolinPlot", "PolarRose"}:
        lenses.append("Statistical Spread & Spatial Extremes: foreground value distributions, quartile spread, and directional gradients.")
    if all_compat & {"RankedBarChart", "DonutBreakdown", "ComboBarLine"}:
        lenses.append("Comparative Breakdown & Cumulative Impact: foreground ranked comparisons, shares, and cumulative curves.")
    if not lenses:
        lenses.append("Interactive Geospatial Exploration: foreground the primary active layer and interactive 3D globe tooling.")
    chosen_lens = lenses[seed % len(lenses)]
    chosen_tool = allowed_tool_modes[seed % len(allowed_tool_modes)] if allowed_tool_modes else "threshold_mask"
    return f"{chosen_lens} Consider centering the interactive ToolWorkbench around `{chosen_tool}` if suited to the task."


def generate_or_load_dashboard_plan(
    task_id: str,
    run_dir: Path,
    question: str,
    evidence: Dict[str, Any],
    viewport_tier: str = "desktop",
    force_regenerate: bool = False,
    layout_mode: str = "classic_1d",
) -> Tuple[DashboardPlan, List[Dict[str, Any]], bool]:
    """
    Dual-mode Dashboard Planner & Cache:
    - `classic_1d`: uses `runs/<task_id>/dashboard_spec.json` and preserves the 13-widget 1D U-layout.
    - `bento_2d`: uses `runs/<task_id>/dashboard_spec_bento.json` with the 2D Bento cell grid & 100-widget shortlist.
    """
    t_fn_start = time.perf_counter()
    is_bento = str(layout_mode).strip().lower() == "bento_2d"
    norm_mode = "bento_2d" if is_bento else "classic_1d"
    cache_filename = BENTO_CACHE_FILENAME if is_bento else DASHBOARD_CACHE_FILENAME
    cache_path = run_dir / cache_filename
    u_geometry: Dict[str, Any] = evidence.get("u_geometry") or evidence.get("viewport_budgets") or {}
    previous_plan: Optional[DashboardPlan] = None

    raw_manifest = list(evidence.get("dataset_manifest") or [])
    effective_manifest = expand_manifest_for_bento(raw_manifest) if is_bento else raw_manifest
    planning_evidence = {**evidence, "dataset_manifest": effective_manifest}

    if cache_path.is_file():
        try:
            t_cache = time.perf_counter()
            cached_raw = json.loads(cache_path.read_text(encoding="utf-8"))
            cached_plan = DashboardPlan.model_validate(cached_raw)
            if not force_regenerate:
                validated, _ = validate_unified_plan(
                    cached_plan,
                    planning_evidence,
                    u_geometry=u_geometry,
                    previous_plan=None,
                    repair_minor_issues=True,
                    layout_mode=norm_mode,
                )
                # Keep cached ToolWorkbench title/controls 100% synced with disk task_tool.json
                if any(w.widget_type == "ToolWorkbench" for w in validated.widgets):
                    from harness.dashboard_schema import DeclarativeToolSpec, ToolConfigSpec
                    from harness.tool_synthesizer import load_cached_tool, public_tool_spec

                    disk_tool = load_cached_tool(run_dir)
                    if disk_tool and disk_tool.get("kernel_code"):
                        pub = public_tool_spec(disk_tool)
                        for w in validated.widgets:
                            if w.widget_type != "ToolWorkbench":
                                continue
                            if w.tool_config is None:
                                w.tool_config = ToolConfigSpec()
                            w.tool_config.declarative_tool = DeclarativeToolSpec.model_validate(pub)
                            if pub.get("target_layer"):
                                w.tool_config.target_layer = str(pub["target_layer"])
                            w.title = pub["tool_title"]
                            if pub.get("scientific_goal"):
                                w.subtitle = pub["scientific_goal"]
                messages = compile_plan_to_a2ui_messages(
                    validated,
                    evidence["data_model"],
                    u_geometry=u_geometry,
                    layout_mode=norm_mode,
                )
                print(
                    f"[Timing][Planner] Cache hit ({norm_mode}) for task={task_id} in {(time.perf_counter() - t_cache)*1000:.1f}ms "
                    f"(0 LLM calls) -> u_layout={validated.u_layout}, widgets={len(validated.widgets)}",
                    flush=True,
                )
                return validated, messages, True
            else:
                previous_plan = cached_plan
        except Exception as exc:
            print(f"[A2UI Dashboard] Cache inspection note for {task_id} ({norm_mode}): {exc}", flush=True)

    manifest = effective_manifest
    siblings = evidence.get("sibling_rasters") or []
    result_science = evidence.get("result_science") or {}
    timeline = evidence.get("enriched_timeline") or {}
    has_temporal = bool(isinstance(timeline, dict) and len(timeline.get("frames") or []) >= 2)
    allowed_tool_modes = _available_tool_modes_for_workspace(siblings, has_temporal)

    geom_summary = _build_u_geometry_summary(u_geometry)
    seed = int(time.time()) if force_regenerate else abs(hash(task_id)) % 97

    regen_block = ""
    if force_regenerate and previous_plan is not None:
        remaining_u = [
            m for m in ("full_bottom", "left_bottom", "right_bottom", "pillars")
            if m != previous_plan.u_layout
        ]
        lens = _derive_data_driven_lens(manifest, allowed_tool_modes, seed)
        prev_chart_paths = [
            w.data_path
            for w in previous_plan.widgets
            if w.widget_type not in ("KpiSparkStrip", "ToolWorkbench")
        ]
        regen_block = f"""
### 0. FRESH REGENERATION DIRECTIVE (Seed {seed})
Design a **brand-new, unanchored dashboard composition** from scratch within the fixed U-shaped space:
- **Required `u_layout` change:** Do NOT use `u_layout="{previous_plan.u_layout}"`. Choose from `{json.dumps(remaining_u)}`.
- **Chart Variety Requirement:** Swap at least 2 charts to different `(widget_type, data_path)` pairs from `DatasetManifest` than the previous charts: `{json.dumps(prev_chart_paths)}`.
- **Analytical Lens for This Generation:** {lens}
- **Size Hierarchy:** Avoid uniform equal splits; pair compact cards with dominant hero or panoramic visualizations.
"""

    if is_bento:
        bento_geom = _build_bento_geometry_summary(u_geometry)
        shortlist = build_bento_shortlist(manifest, seed=seed, max_items=36)
        shortlist_ids = {s["id"] for s in shortlist}
        trimmed_manifest = [
            {
                **m,
                "compatibleWidgets": [
                    w for w in (m.get("compatibleWidgets") or []) if w in shortlist_ids
                ] or (m.get("compatibleWidgets") or [])[:6],
            }
            for m in manifest
        ]
        prompt = f"""Design ONE unified, iOS/Android-inspired **2D Bento Cell-Grid** Scientific Geospatial Dashboard around the central 3D globe for task `{task_id}`.
{regen_block}
### 1. Task Context
- **User Query:** {question or "Geospatial scientific analysis"}
- **Scientific Summary:** {result_science.get("summary") or "Completed geospatial raster/vector analysis"}
- **Analyses Performed:** {json.dumps(result_science.get("analyses_performed") or [])}
- **Viewport Tier:** {viewport_tier}
- **Has Multi-Date Georeferenced Timeline:** {has_temporal}

### 2. Dynamic 2D Bento Cell Grid Around the 3D Globe (Analysis Overlays Excluded)
- ALL THREE arms (`left`, `right`, and `bottom`) are **strictly non-scrollable exact-fit grids** (`cols × rows`)! Never exceed any arm's `rows` or `cols` budget — overflowing cards cannot scroll and will be cut off or dropped.
- Left & Right wings are **2 cells wide** (`cols=2`); Bottom dock is **2 cells tall** (`rows=2`, dynamic width columns calculated from screen space).
- **Space-balanced principle:** Populate all 3 arms (`left`, `right`, and `bottom`) that have positive `rows`/`cols` capacity so space around the globe is balanced without crowding one wing or leaving another arm empty.
- Pick `u_layout` (`"full_bottom"`, `"left_bottom"`, `"right_bottom"`, or `"pillars"`), then assign each widget a `side` and an allowed `size` (`1x1`, `2x1`, `2x2`, `2x3`, `3x2`, `4x2`, etc.) whose cumulative area fits inside that arm's `cols × rows`:
```json
{json.dumps(bento_geom, separators=(",", ":"))}
```

### 3. Curated 36-Widget Bento Catalog Shortlist (From 100-Widget Library)
Choose `widget_type` ONLY from widgets compatible with your bound `data_path` in `DatasetManifest`, and set `size` strictly to one of that widget's `supported_sizes` (meeting `min_w`/`min_h`):
```json
{json.dumps(shortlist, separators=(",", ":"))}
```

### 4. Verified DatasetManifest Allowlist (Bind `data_path` ONLY to these exact paths; use each at most ONCE)
```json
{json.dumps(trimmed_manifest, separators=(",", ":"))}
```

### 5. Workspace GeoTIFF Rasters & Capability-Validated Scientific Tool Modes
- **Valid `tool_mode`s:** `{json.dumps(allowed_tool_modes)}`
- **Workspace Rasters:**
```json
{json.dumps(siblings[:10], separators=(",", ":"))}
```

### 6. 2D Bento Packing & Readability Rules (Make it a Rich iOS/Android 2D Chart Mosaic!)
1. **Exactly Two `1x1` Paired Micro-Tiles (At Most 2 Non-Chart Tiles Total):** Include **two `1x1` tiles** (from `glance` or `gauges`, on two distinct datasets) so they sit **side-by-side** on one row — and do NOT spend extra slots on `2x1` split/strip/KPI cards (`DominanceSplitBar`, `RangeSpanTile`, `PartToWholeStrip`, `LayerComparisonCard`, `SpatialHotspotStrip`) when chart datasets are available.
2. **Avoid Uniform `pillars` Symmetry & Keep Every Wing Filled with Charts:** Favor **`full_bottom`**, **`left_bottom`**, or **`right_bottom`** to unlock a wide multi-column `bottom` dock (`6–8` cols × `2` rows) holding **2–3 charts side-by-side** (e.g., `3x2` + `2x2` + `2x2` or `4x2` + `2x2`), while ensuring every side wing with `rows >= 2` contains at least one multi-row chart or `ToolWorkbench` (never KPI tiles alone on a tall wing!).
3. **Never Squeeze Charts & Keep `ToolWorkbench` Safe:** Place `ToolWorkbench` (`2x3`, or `2x2` on shorter 2-row wings) on `left` or `right` (never `bottom`). Real analytical charts require `2x2`, `2x3`, `3x2`, or `4x2`.
4. **Rich Chart Diversity (7–8 widgets when >= 7 datasets exist):** Bind at most **1–2 widgets** to static `/task/*` paths; bind all others and `ToolWorkbench` to `/active_file/*`. Include **at least 4 distinct multi-row analytical charts** across **>= 3 different chart families** (`distributions`, `composition`, `rankings`, `temporal`, `relationships`, `spread`, `flows`, `geospatial`) + `ToolWorkbench` + 2 `1x1` micro-tiles; never repeat `widget_type` or `data_path`.
5. **Mandatory Time-Series Player:** Whenever `Has Multi-Date Georeferenced Timeline` is `True` and `/task/timeline` is in `DatasetManifest`, **you MUST bind `/task/timeline` to `TemporalAnimationPlayer`** (`2x2`, `3x2`, or `2x3`). Do NOT bind `/task/timeline` to `ComboBarLine` or a static chart.
6. **Plain-English Layman Titles & Explanations (Required):** Write every widget `title` and `subtitle` in clear everyday English that a non-expert immediately understands. NEVER use technical jargon or abbreviations like `P02`, `P25`, `P75`, `P90`, `P98`, `IQR`, `CV`, `SD`, `CDF`, `KDE`, `Z-score`, `Log-frequency`, `Anisotropy`, `Exceedance`, `Bivariate`, or `ASPRS class-6` — say `"typical low"`, `"top 10%"`, `"middle 50%"`, `"cumulative share"`, `"rare extremes"`, or `"building returns"` instead.

### 7. Required Output JSON Schema
Return ONLY a JSON object with keys `"scientific_domain"`, `"domain_theme"`, `"u_layout"`, and `"widgets"` matching:
```json
{json.dumps(DashboardPlan.llm_output_json_schema("bento_2d"), separators=(",", ":"))}
```"""
    else:
        prompt = f"""Design ONE unified, task-specific Scientific Geospatial Dashboard within the fixed U-shaped space around the central 3D globe for task `{task_id}`.
{regen_block}
### 1. Task Context
- **User Query:** {question or "Geospatial scientific analysis"}
- **Scientific Summary:** {result_science.get("summary") or "Completed geospatial raster/vector analysis"}
- **Analyses Performed:** {json.dumps(result_science.get("analyses_performed") or [])}
- **Viewport Tier:** {viewport_tier}
- **Has Multi-Date Georeferenced Timeline:** {has_temporal}

### 2. Exact Available U-Shaped Geometry (Fixed Outer Structure — Analysis Overlays Excluded)
Left, Right (strictly below Analysis Overlays), and Bottom are **three connected sides of ONE U-shaped available space**, NOT three separate layouts.
Choose `u_layout` (`"full_bottom"`, `"left_bottom"`, `"right_bottom"`, or `"pillars"`) and place widgets across `"left"`, `"right"`, and `"bottom"` so EVERY widget's allocated width and height strictly satisfies its `min_w` and `min_h` below:
```json
{json.dumps(geom_summary, indent=2)}
```
*(Note: If a chosen `u_layout` leaves `"right"` with small height below Analysis Overlays, you may place 0 widgets on `"right"` or place only a compact widget whose `min_h` fits.)*

### 3. Widget Requirements Catalog (Minimum & Preferred Pixel Dimensions)
```json
{json.dumps(WIDGET_REQUIREMENTS_CATALOG, indent=2)}
```

### 4. Verified DatasetManifest Allowlist (Bind `data_path` ONLY to these exact paths; use each at most ONCE)
```json
{json.dumps(manifest, indent=2)}
```

### 5. Workspace GeoTIFF Rasters & Capability-Validated Scientific Tool Modes
- **Valid `tool_mode`s:** `{json.dumps(allowed_tool_modes)}`
- **Workspace Rasters:**
```json
{json.dumps(siblings[:10], indent=2)}
```

### 6. Unified Layout & Dynamic Sizing Rules
1. **Zero Predefined Widget-to-Side Rules:** Place ANY widget (`TemporalAnimationPlayer`, `ToolWorkbench`, `KpiSparkStrip`, `DistributionPlot`, `SankeyFlow`, `ScatterRegression`, etc.) on whichever side (`"left"`, `"right"`, or `"bottom"`) best fits its data, aspect ratio, and minimum dimensions.
2. **True Dynamic Sizing & Asymmetric Composition (Avoid `2+2+2` and `6/6` Symmetry!):**
   - Widgets on the same side share that side's length proportionally to their `span` (values on an occupied side should sum to `12`).
   - **`KpiSparkStrip` is content-sized (`auto`, ~140px tall on `left`/`right`):** placing `KpiSparkStrip` (`span: 3`) in a wing leaves `~420px+` for a tall hero chart (`span: 9`) OR two medium charts (`span: 5` + `span: 4`) in that same wing!
   - **Vary widget counts and sizes across the U-shape:** Do NOT default to `pillars` with 2 equal widgets per side (`2/2/2` with `6/6`). Actively consider asymmetric arrangements that fit the pixel budget — e.g., a single full-height hero chart (`span: 12`) on `left` or `right`, a single panoramic chart (`span: 12`) or 3 asymmetric cards (`5+4+3` or `6+3+3`) across `full_bottom` / `left_bottom` / `right_bottom`, or a 3-widget wing (`KpiSparkStrip` + 2 charts) paired with a 1-widget hero wing.
   - Check the math: on side `S` with usable height/width `L` and `N` flex widgets, verify every widget gets `>= min_h` (on `left`/`right`) and `>= min_w` (on `bottom`)!
3. **File-First Dashboard, Chart Diversity & Interactivity:**
   - **File-First Rule (Strictly Validated):** At most **1–2 widgets** may bind to static `/task/*` paths (such as `TemporalAnimationPlayer` or `TimeSeriesPlot` for multi-date tasks). **ALL other charts, KPIs (`/active_file/kpis`), and `ToolWorkbench` MUST bind to `/active_file/*` paths** (`/active_file/primary_chart_data`, `/active_file/combo_dist_cdf`, `/active_file/ranked_breakdown`, `/active_file/polar_rose`, `/active_file/bivariate_scatter`, `/active_file/zonal_boxplot`, `/active_file/sankey_transitions`) so clicking any `.tif` layer in Analysis Overlays dynamically updates almost the entire dashboard in `<100ms`!
   - **Strictly 1 widget per chart `widget_type` across the entire dashboard:** NEVER include two `DistributionPlot`s, two `DonutBreakdown`s, or two `TimeSeriesPlot`s when other chart types are available in `DatasetManifest`.
   - Include **6–7 high-value widgets total** (at least **4 distinct scientific charts/graphs** + 1 interactive `ToolWorkbench` + 1 `KpiSparkStrip`, zero duplicate datasets).
   - Include at least 1 interactive `ToolWorkbench` with a real task-specific `declarative_tool` (`tool_title`, `scientific_goal`, `pipeline_op`, `formula` when `formula_sim`, `controls`, `target_layer`).
   - Give every widget a clear, layman-friendly `title` and concise 1-sentence `subtitle`.

### 7. Required Output JSON Schema
Return ONLY a JSON object with keys `"scientific_domain"`, `"domain_theme"`, `"u_layout"`, and `"widgets"` matching:
```json
{json.dumps(DashboardPlan.llm_output_json_schema("classic_1d"), indent=2)}
```"""

    system_msg = {
        "role": "system",
        "content": (
            "You are GeoLLM's Scientific Geospatial Dashboard Architect. "
            "You design ONE unified, dynamic, chart-heavy scientific dashboard across a fixed "
            "U-shaped space around a central 3D globe using real computed NumPy/rasterio datasets. "
            "Return ONLY valid JSON matching the schema."
        ),
    }
    convo_messages: List[Dict[str, str]] = [
        system_msg,
        {"role": "user", "content": prompt},
    ]

    temp = 0.65 if force_regenerate else 0.30
    validated_plan: Optional[DashboardPlan] = None
    last_valid_raw_plan: Optional[DashboardPlan] = None
    last_errors: List[str] = []

    for attempt in range(MAX_REPAIR_RETRIES + 1):
        t_att = time.perf_counter()
        if attempt == 0:
            raw_json_str = _call_dashboard_llm(prompt, temperature=temp)
        else:
            raw_json_str = _call_dashboard_llm_messages(convo_messages, temperature=max(0.2, temp - 0.25))
        t_llm_done = time.perf_counter()

        print(
            f"[Timing][Planner] task={task_id} ({norm_mode}) attempt {attempt + 1}/{MAX_REPAIR_RETRIES + 1}: "
            f"LLM returned {len(raw_json_str)} chars in {t_llm_done - t_att:.2f}s",
            flush=True,
        )
        try:
            parsed_dict = _extract_json_dict(raw_json_str)
            raw_plan = DashboardPlan.model_validate(parsed_dict)
            last_valid_raw_plan = raw_plan
        except Exception as parse_exc:
            last_errors = [f"JSON/Schema validation error: {parse_exc}"]
            if attempt < MAX_REPAIR_RETRIES:
                convo_messages.append({"role": "assistant", "content": raw_json_str})
                convo_messages.append({
                    "role": "user",
                    "content": (
                        "Your previous reply failed JSON parsing with this error:\n"
                        f"- {parse_exc}\n"
                        "Return ONLY a raw JSON object starting with '{' and ending with '}'."
                    ),
                })
                continue
            if last_valid_raw_plan is not None:
                validated_plan, _ = validate_unified_plan(
                    last_valid_raw_plan,
                    planning_evidence,
                    u_geometry=u_geometry,
                    previous_plan=None,
                    repair_minor_issues=True,
                    layout_mode=norm_mode,
                )
                break
            raise

        t_val = time.perf_counter()
        plan_checked, errors = validate_unified_plan(
            raw_plan,
            planning_evidence,
            u_geometry=u_geometry,
            previous_plan=previous_plan if force_regenerate else None,
            repair_minor_issues=False,
            layout_mode=norm_mode,
        )
        print(
            f"[Timing][Planner] task={task_id} attempt {attempt + 1} validation took "
            f"{(time.perf_counter() - t_val)*1000:.1f}ms (errors={len(errors)})",
            flush=True,
        )
        if not errors:
            validated_plan = plan_checked
            break

        last_errors = errors
        print(
            f"[A2UI Dashboard] Validation feedback on attempt {attempt + 1} for task={task_id} ({norm_mode}): {errors}",
            flush=True,
        )
        if attempt < MAX_REPAIR_RETRIES:
            convo_messages.append({"role": "assistant", "content": raw_json_str})
            err_bullets = "\n".join(f"- {e}" for e in errors)
            convo_messages.append({
                "role": "user",
                "content": (
                    "Your dashboard layout had the following constraint violations against the actual U-shaped "
                    "pixel geometry or DatasetManifest:\n"
                    f"{err_bullets}\n\n"
                    "Please return a corrected complete JSON object that resolves every issue above while "
                    "preserving a dynamic, varied layout."
                ),
            })
        else:
            # Final fallback after exhausting corrective retries: apply minimal safe repair without downgrading u_layout
            validated_plan, _ = validate_unified_plan(
                raw_plan,
                planning_evidence,
                u_geometry=u_geometry,
                previous_plan=None,
                repair_minor_issues=True,
                layout_mode=norm_mode,
            )

    assert validated_plan is not None

    # Synthesize & Docker dry-run-verify a real file-specific tool micro-kernel for ToolWorkbench widgets
    t_tool_start = time.perf_counter()
    active_file_bundle = (evidence.get("data_model") or {}).get("active_file") or {}
    if active_file_bundle.get("file_name") and any(w.widget_type == "ToolWorkbench" for w in validated_plan.widgets):
        from harness.dashboard_schema import DeclarativeToolSpec, ToolConfigSpec
        from harness.tool_synthesizer import (
            clear_task_tools,
            public_tool_spec,
            synthesize_or_load_file_tool,
        )

        avoid_tool_titles = clear_task_tools(run_dir) if force_regenerate else []
        existing_summary = (
            [w.model_dump(include={"widget_type", "title", "data_path"}) for w in validated_plan.widgets]
            if is_bento
            else None
        )
        for w in validated_plan.widgets:
            if w.widget_type != "ToolWorkbench":
                continue
            spec = synthesize_or_load_file_tool(
                task_id=task_id,
                run_dir=run_dir,
                question=question,
                active_file=active_file_bundle,
                siblings=siblings,
                result_science=result_science,
                force_regenerate=force_regenerate,
                avoid_titles=avoid_tool_titles,
                existing_widgets=existing_summary,
            )
            pub = public_tool_spec(spec)
            avoid_tool_titles.append(pub["tool_title"])
            if w.tool_config is None:
                w.tool_config = ToolConfigSpec()
            w.tool_config.declarative_tool = DeclarativeToolSpec.model_validate(pub)
            w.tool_config.target_layer = pub.get("target_layer") or str(active_file_bundle.get("file_name") or "")
            w.title = pub["tool_title"]
            if pub.get("scientific_goal"):
                w.subtitle = pub["scientific_goal"]
    t_tool_s = time.perf_counter() - t_tool_start

    t_compile = time.perf_counter()
    try:
        cache_path.write_text(
            json.dumps(validated_plan.model_dump(), indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
        print(f"[A2UI Dashboard] Cached {norm_mode} plan to {cache_path.as_posix()}", flush=True)
    except Exception as exc:
        print(f"[A2UI Dashboard] Could not write cache {cache_path}: {exc}", flush=True)

    messages = compile_plan_to_a2ui_messages(
        validated_plan,
        evidence["data_model"],
        u_geometry=u_geometry,
        layout_mode=norm_mode,
    )
    print(
        f"[Timing][Planner] DONE task={task_id} ({norm_mode}, u_layout={validated_plan.u_layout}) "
        f"tool_stage={t_tool_s:.2f}s compile={(time.perf_counter() - t_compile)*1000:.1f}ms "
        f"total_planner={time.perf_counter() - t_fn_start:.2f}s",
        flush=True,
    )
    return validated_plan, messages, False
