"""
100% LLM-Driven Scientific Dashboard Planner & Cache for GeoLLM (Zero Fallback / Zero Hardcoded Widgets).

Architecture:
1. Checks `runs/<task_id>/dashboard_spec.json` first. If cached and `force=False`,
   loads the saved LLM `DashboardPlan` in <20ms with 0 LLM calls.
2. When generating fresh (or when `force_regenerate=True`), calls OpenRouter
   (`GEOLLM_DASHBOARD_MODEL` / `google/gemini-2.5-flash`) with a strict JSON Schema
   prompt grounded in the task's verified `DatasetManifest`, workspace GeoTIFF
   statistics, and capability-filtered scientific tool modes.
3. On `force_regenerate=True`, inspects the previous `dashboard_spec.json`,
   injects an explicit diversification directive with the previous widget/tool
   inventory, uses `temperature=0.68` (instead of `0.15`), and rotates the
   validator variation offset so Regeneration always produces a genuinely new
   analytical composition, chart mix, and tool selection.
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
from harness.dashboard_schema import (
    DashboardPlan,
    _available_tool_modes_for_workspace,
    compile_plan_to_a2ui_messages,
    validate_and_balance_plan,
)

DASHBOARD_CACHE_FILENAME = "dashboard_spec.json"
_REGEN_COUNTER_BY_TASK: Dict[str, int] = {}


def _call_dashboard_llm(prompt: str, temperature: float = 0.2) -> str:
    """
    Call OpenRouter with configurable `temperature` (0.2 for initial generation,
    0.68 for explicit user Regeneration so OpenRouter explores distinct valid compositions).
    """
    import harness

    harness.reload_dotenv()
    key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    dash_model = (
        os.environ.get("GEOLLM_DASHBOARD_MODEL", "").strip()
        or os.environ.get("GEOLLM_UI_MODEL", "").strip()
        or os.environ.get("GEOLLM_VISION_MODEL", "").strip()
        or "google/gemini-2.5-flash"
    )

    messages = [
        {
            "role": "system",
            "content": (
                "You are GeoLLM's Scientific Geospatial Dashboard Architect. "
                "You design high-density, chart-heavy scientific dashboards around a central 3D globe "
                "using real computed NumPy/rasterio datasets. Return ONLY valid JSON matching the schema."
            ),
        },
        {"role": "user", "content": prompt},
    ]

    if key or llm.PROVIDER == "openrouter":
        if not key:
            raise RuntimeError("OPENROUTER_API_KEY is not set in environment")
        headers = {
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
        }
        payload = {
            "model": dash_model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": 4096,
            "response_format": {"type": "json_object"},
        }
        print(
            f"[A2UI Dashboard] Step 2/3: Calling OpenRouter LLM planner → model={dash_model}, temperature={temperature}...",
            flush=True,
        )
        r = requests.post(llm.OPENROUTER_URL, headers=headers, json=payload, timeout=90)
        if r.status_code == 200:
            res_json = r.json()
            choices = res_json.get("choices") or []
            if choices:
                msg = choices[0].get("message") or {}
                text = msg.get("content") or ""
                if text.strip():
                    print(
                        f"[A2UI Dashboard] Step 2/3: OpenRouter ← response received ({len(text)} chars)",
                        flush=True,
                    )
                    return text
        # Fallback to llm._openrouter retry wrapper if json_object mode wasn't supported by custom model
        return llm._openrouter(messages, show=False, model=dash_model, stream=False)

    print(
        f"[A2UI Dashboard] Step 2/3: Calling local/configured LLM planner → provider={llm.PROVIDER}, model={llm.MODEL}...",
        flush=True,
    )
    return llm.chat(messages, fmt="json", show=False)


def _extract_json_dict(raw_text: str) -> Dict[str, Any]:
    text = (raw_text or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.I)
        text = re.sub(r"\s*```$", "", text)
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        text = text[start : end + 1]
    return json.loads(text)


def generate_or_load_dashboard_plan(
    task_id: str,
    run_dir: Path,
    question: str,
    evidence: Dict[str, Any],
    viewport_tier: str = "desktop",
    force_regenerate: bool = False,
) -> Tuple[DashboardPlan, List[Dict[str, Any]], bool]:
    """
    Load cached LLM `DashboardPlan` from `runs/<task_id>/dashboard_spec.json` (<20ms, 0 LLM calls)
    or generate a new task-specific plan via OpenRouter, validate & rebalance all 3 regions,
    cache to disk, and compile official A2UI v0.9 wire messages.
    """
    cache_path = run_dir / DASHBOARD_CACHE_FILENAME
    previous_plan_summary: Optional[str] = None

    prev_used_paths: set[str] = set()
    if cache_path.is_file():
        try:
            cached_raw = json.loads(cache_path.read_text(encoding="utf-8"))
            cached_plan = DashboardPlan.model_validate(cached_raw)
            if not force_regenerate:
                validated = validate_and_balance_plan(cached_plan, evidence, variation_offset=0)
                messages = compile_plan_to_a2ui_messages(validated, evidence["data_model"])
                print(
                    f"[A2UI Dashboard] Step 2/3: Loaded cached LLM plan from {cache_path.as_posix()} (0 LLM calls) → "
                    f"Left={len(validated.left)}, Right={len(validated.right)}, Bottom-Middle={len(validated.bottom_middle)} "
                    f"(col_span sum={sum(w.col_span for w in validated.bottom_middle)})",
                    flush=True,
                )
                return validated, messages, True
            else:
                all_prev = cached_plan.left + cached_plan.right + cached_plan.bottom_middle
                prev_used_paths = {w.data_path for w in all_prev if w.data_path}
                prev_sig = {
                    "banned_u_layout": cached_plan.u_layout,
                    "banned_u_wing_counts": f"LeftWing={len(cached_plan.left)}, RightWing={len(cached_plan.right)}, BottomBase={len(cached_plan.bottom_middle)}",
                    "banned_bottom_spans": [w.col_span for w in cached_plan.bottom_middle],
                    "banned_primary_pairings": [f"{w.data_path}->{w.widget_type}" for w in all_prev],
                    "banned_tool_modes": [
                        (w.tool_config.declarative_tool.tool_title if w.tool_config.declarative_tool else w.tool_config.tool_mode)
                        for w in all_prev
                        if w.tool_config
                    ],
                }
                previous_plan_summary = json.dumps(prev_sig)
        except Exception as exc:
            print(f"[A2UI Dashboard] Cache inspection note for {task_id}: {exc}", flush=True)

    regen_seq = 0
    if force_regenerate:
        regen_seq = _REGEN_COUNTER_BY_TASK.get(task_id, 0) + 1
        _REGEN_COUNTER_BY_TASK[task_id] = regen_seq

    raw_manifest = evidence.get("dataset_manifest") or []
    # On Regenerate, annotate previously used secondary datasets so the LLM actively picks fresh datasets & views!
    if force_regenerate and prev_used_paths:
        manifest = [
            {**m, "previouslyUsed": m.get("dataPath") in prev_used_paths}
            for m in raw_manifest
        ]
        manifest.sort(key=lambda m: (1 if m.get("previouslyUsed") else 0))
    else:
        manifest = raw_manifest
    siblings = evidence.get("sibling_rasters") or []
    result_science = evidence.get("result_science") or {}
    timeline = evidence.get("enriched_timeline") or {}
    has_temporal = bool(isinstance(timeline, dict) and len(timeline.get("frames") or []) >= 2)
    allowed_tool_modes = _available_tool_modes_for_workspace(siblings, has_temporal)

    regen_block = ""
    if force_regenerate:
        structural_archetypes = [
            "Archetype 1 (`u_layout: \"left_bottom\"` — 6 Widgets Asymmetric): Extend the bottom base across Left + Middle with 2 asymmetric widgets (`8+4` or `9+3`) or 3 widgets (`5+4+3`), place 2 asymmetric widgets (`lg` + `sm`) in the Left upper wing, and place 1–2 widgets in the full-height Right wing.",
            "Archetype 2 (`u_layout: \"pillars\"` — 6 Widgets Full Vertical Wings): Run both Left and Right wings full height with 2–3 asymmetric (`lg` + `sm` or `lg` + `md` + `sm`) widgets in Left, 2 asymmetric (`8+4` or `7+5`) widgets in the Center Bottom base, and 1–2 widgets in Right.",
            "Archetype 3 (`u_layout: \"full_bottom\"` — 6–7 Widgets Panoramic Bottom Base): Span the bottom base across the entire bottom line (`left + middle + right`) with 3 asymmetric widgets (`5+4+3` or `6+3+3`) or 2 (`8+4`), place 2 asymmetric widgets (`lg` + `sm`) in the Left upper wing, and 1 widget in the Right upper wing.",
            "Archetype 4 (`u_layout: \"right_bottom\"` — 6 Widgets Full-Height Left Stack): Run the Left wing full height with 3 stacked widgets (`lg` + `md` + `sm`), and extend the bottom base across Middle + Right with 2–3 asymmetric widgets (`8+4` or `5+4+3`).",
        ]
        chosen_archetype = structural_archetypes[(regen_seq - 1) % len(structural_archetypes)]
        regen_block = f"""
### 0. FRESH REGENERATION DIRECTIVE (Variation #{regen_seq} — Seed {int(time.time())})
The user clicked **Regenerate** because they want a **completely different U-shape dashboard topology, widget sizing, and visual composition** than the previous one.
- **Required U-Shape Archetype for This Generation:** {chosen_archetype}
- **Banned Previous Signature (Do NOT repeat this `u_layout`, wing counts, spans, chart pairings, or tool modes):**
  `{previous_plan_summary or "{}"}`
- **Mandatory Contrast Rules:**
  1. Pick a **different `u_layout`** (`"full_bottom"`, `"left_bottom"`, `"right_bottom"`, or `"pillars"`), change the widget counts along the U-shape, and change the bottom `col_span` split (e.g. a single `col_span: 12` full-bottom panoramic element vs `8+4` vs `4+4+4`).
  2. For every dataset in the manifest whose `compatibleWidgets` has multiple options, pick a **different `widget_type`** than the banned pairings above.
  3. Pick a **different `tool_mode`** from `{json.dumps(allowed_tool_modes)}` and move `ToolWorkbench` to a different part of the U-shape than before.
"""

    budgets: Dict[str, Any] = evidence.get("viewport_budgets") or {}
    left_w = int(budgets.get("left_w") or 320)
    left_h = int(budgets.get("left_h") or 780)
    right_w = int(budgets.get("right_w") or 320)
    right_h = int(budgets.get("right_h") or 430)
    bottom_w = int(budgets.get("bottom_w") or 780)
    bottom_h = int(budgets.get("bottom_h") or 228)

    prompt = f"""Design a production-grade, task-specific Scientific Geospatial Dashboard around the central 3D globe for task `{task_id}`.
{regen_block}
### 1. Task Context & Live DOM Viewport Pixel Budgets
- **User Query:** {question or "Geospatial scientific analysis"}
- **Scientific Summary:** {result_science.get("summary") or "Completed geospatial raster/vector analysis"}
- **Analyses Performed:** {json.dumps(result_science.get("analyses_performed") or [])}
- **Viewport Tier:** {viewport_tier}
- **Has Multi-Date Georeferenced Timeline:** {has_temporal}
- **Measured Combined U-Shape Perimeter Around the 3D Globe (Strictly NO Scrollbars):**
  Instead of 3 disconnected boxes, the allowed dashboard space is a **single continuous U-shaped region** wrapping around the left, bottom, and right of the central 3D globe:
  - **Left Vertical Wing (`left`)**: `{left_w}px` wide × up to `{left_h}px` tall (or `{max(185, left_h - bottom_h - 10)}px` tall when the bottom base extends across the bottom-left corner).
  - **Right Vertical Wing (`right`, below Analysis Overlays)**: `{right_w}px` wide × up to `{right_h}px` tall (or `{max(185, right_h - bottom_h - 10)}px` tall when the bottom base extends across the bottom-right corner).
  - **Horizontal Bottom Base (`bottom_middle`, 12-column grid, `{bottom_h}px` tall)**:
    - With `u_layout: "full_bottom"` → spans the **entire bottom line across Left + Middle + Right** (`{bottom_w + left_w + right_w + 20}px` wide!). A single `col_span: 12` widget here takes the entire bottom line of the screen, or 2–3 widgets (`8+4`, `9+3`, `4+4+4`) share the full bottom width.
    - With `u_layout: "left_bottom"` → spans across **Left + Middle** (`{bottom_w + left_w + 10}px` wide) while the Right wing extends all the way to the bottom corner.
    - With `u_layout: "right_bottom"` → spans across **Middle + Right** (`{bottom_w + right_w + 10}px` wide) while the Left wing extends all the way to the bottom corner.
    - With `u_layout: "pillars"` → spans the center gap (`{bottom_w}px` wide) while both Left and Right wings extend all the way to the bottom corners.

### 2. Verified DatasetManifest Allowlist (You MUST ONLY bind `data_path` to these exact paths, and each `data_path` can be used at most ONCE)
```json
{json.dumps(manifest, indent=2)}
```

### 3. Workspace GeoTIFF Rasters & Capability-Validated Scientific Tool Modes
- **Valid `tool_mode`s for this task's data:** `{json.dumps(allowed_tool_modes)}`
- **Workspace Rasters:**
```json
{json.dumps(siblings[:10], indent=2)}
```

### 4. LLM-Controlled 12-Unit U-Shape Grid Area Sizing (Fill 100% of Space Without Shrinking or Stretching!)
1. **Fill All Available U-Shape Space With Zero Scrollbars & Zero Stretching/Shrinking:**
   - Every region of the U-shape perimeter (`left`, `right`, `bottom_middle`) MUST be completely filled with dashboard elements (`row_span` summing to `12` in `left` and `right`, `col_span` summing to `12` in `bottom_middle`) with **zero scrollbars** and **zero empty space**.
   - Keep every widget at its **natural data-driven size** — NEVER shrink a dense chart into too little space and NEVER stretch a small KPI/tool/2-bar card across an entire tall wing or wide dock.
2. **12-Unit Grid Area System Along the U-Shape Perimeter:**
   - **`left` Vertical Wing (`12` total vertical row units, `{left_h}px` tall):** Assign each widget in `left` a `row_span` (`3..12`) summing to `12` (`1 row unit ≈ {round(left_h / 12)}px`).
   - **`right` Vertical Wing (`12` total vertical row units below Analysis Overlays, `{right_h}px` tall):** Assign each widget in `right` a `row_span` (`4..12`) summing to `12`.
   - **`bottom_middle` Horizontal Base (`12` total horizontal column units, `{bottom_w}px` wide × `{bottom_h}px` tall):** Assign each widget in `bottom_middle` a `col_span` (`3..12`) summing to `12`.
3. **Size Every Widget Directly From `itemCount` and Content Density:**
   - **Compact content (`KpiSparkStrip`, `ToolWorkbench`, or `RankedBarChart` with `itemCount <= 3`):** Keep at its natural compact size (`row_span: 4..5` or `col_span: 4..5`) and pair it with a 2D visualization in the same wing so the wing sums to `12` without stretching the compact card.
   - **Rich 2D visualizations (`DistributionPlot`, `ScatterRegression`, `BoxViolinPlot`, `SankeyFlow`, `HeatmapMatrix`, `TemporalAnimationPlayer`, `ComboBarLine`, `PolarRose`, `DonutBreakdown`):** Assign `row_span: 7..8` or `col_span: 6..8` (or `col_span: 12` when spanning the bottom base as a single panoramic chart).
   - **Never Duplicate the Same Time-Series Curve:** If you include `TemporalAnimationPlayer` bound to `"/task/timeline"`, do NOT also add a static `TimeSeriesPlot` of `"/task/datasets/series_0"`.
2. **Zero Fixed Category-to-Region Rules:**
   - Place charts, matrices, flows, temporal players, and interactive 3D globe tools in whichever region best fits their natural dimensions and analytical story.
3. **Charts, Layman Readability & Interactive 3D Globe Tools:**
   - Give every widget a **descriptive, layman-friendly `title`** and a concise **1-sentence explanatory `subtitle`** explaining what the visualization shows and why it matters.
   - If `/task/timeline` is in the manifest, include **`TemporalAnimationPlayer`** bound to `"/task/timeline"` so the user can animate multi-date GeoTIFFs on the 3D globe.
   - Choose the most informative charts and interactive `ToolWorkbench` tools for this task's datasets from:
     `DistributionPlot`, `DonutBreakdown`, `RankedBarChart`, `SankeyFlow`, `HeatmapMatrix`, `ScatterRegression`, `TimeSeriesPlot`, `TemporalAnimationPlayer`, `BoxViolinPlot`, `PolarRose`, `ComboBarLine`, `KpiSparkStrip`, `ToolWorkbench`.
   - **Author a Real Task-Specific & File-Specific `declarative_tool` inside `ToolWorkbench.tool_config`:**
     - Instead of a generic form, populate `tool_config.declarative_tool` with:
       - `tool_title` & `scientific_goal` tailored to this exact task (e.g. `"Flood Stage & Storage Simulator"`, `"Urban Structure & Canopy Estimator"`, `"Class Conversion Analyzer"`, `"Spectral Purity & Exclusion Filter"`, `"Elevation Cross-Section Profiler"`).
       - `pipeline_op` from `["formula_sim", "range_filter", "class_transition", "buffer_exclusion", "line_transect"]`.
       - `formula` (for `"formula_sim"`): a safe numpy expression using `x` (primary raster), optional `y` (secondary raster), and your slider control `id`s (e.g. `maximum(0, x + rainfall_mm * runoff_c / 1000.0)`).
       - `controls`: 1–3 domain-specific sliders (`min`, `max`, `step`, `default`, `unit`), selects, or toggles grounded in the workspace rasters in Section 3.
       - `target_layer` (exact filename from Section 3) and optional `secondary_layer`.

### 5. Required Output JSON Schema
Return ONLY a JSON object with keys `"scientific_domain"`, `"domain_theme"`, `"u_layout"`, `"left"`, `"right"`, `"bottom_middle"` matching:
```json
{json.dumps(DashboardPlan.model_json_schema(), indent=2)}
```"""

    temp = 0.85 if force_regenerate else 0.35
    raw_json_str = _call_dashboard_llm(prompt, temperature=temp)
    print(
        f"[A2UI Dashboard] Full Raw LLM Output for task={task_id}:\n{raw_json_str}",
        flush=True,
    )
    parsed_dict = _extract_json_dict(raw_json_str)
    raw_plan = DashboardPlan.model_validate(parsed_dict)
    validated_plan = validate_and_balance_plan(raw_plan, evidence, variation_offset=regen_seq)

    print(
        f"[A2UI Dashboard] Step 2/3 Complete: Validated LLM U-Shape plan (regen_seq={regen_seq}, u_layout={validated_plan.u_layout}) → "
        f"domain=\"{validated_plan.scientific_domain}\", theme={validated_plan.domain_theme}, "
        f"Left={[(w.widget_type, f'row={w.row_span}', f'{w.allocated_height_px}px') for w in validated_plan.left]}, "
        f"Right={[(w.widget_type, f'row={w.row_span}', f'{w.allocated_height_px}px') for w in validated_plan.right]}, "
        f"Bottom-Middle={[(w.widget_type, f'col={w.col_span}', f'{w.allocated_width_px}x{w.allocated_height_px}px') for w in validated_plan.bottom_middle]}",
        flush=True,
    )

    try:
        cache_path.write_text(
            json.dumps(validated_plan.model_dump(), indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
        print(f"[A2UI Dashboard] Cached LLM dashboard plan to {cache_path.as_posix()}", flush=True)
    except Exception as exc:
        print(f"[A2UI Dashboard] Could not write cache {cache_path}: {exc}", flush=True)

    messages = compile_plan_to_a2ui_messages(validated_plan, evidence["data_model"])
    print(
        f"[A2UI Dashboard] Step 3/3: Compiled {len(messages)} official A2UI v0.9 messages for region-left, region-right, region-bottom",
        flush=True,
    )
    return validated_plan, messages, False
