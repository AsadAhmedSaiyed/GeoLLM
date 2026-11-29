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
                # Extract summary of previous plan so Regeneration actively diversifies widgets, tools, and region layout
                prev_items = {
                    "left": [
                        f"{w.widget_type}({w.data_path}{', tool=' + w.tool_config.tool_mode if w.tool_config else ''})"
                        for w in cached_plan.left
                    ],
                    "right": [
                        f"{w.widget_type}({w.data_path}{', tool=' + w.tool_config.tool_mode if w.tool_config else ''})"
                        for w in cached_plan.right
                    ],
                    "bottom_middle": [
                        f"{w.widget_type}({w.data_path}, span={w.col_span}{', tool=' + w.tool_config.tool_mode if w.tool_config else ''})"
                        for w in cached_plan.bottom_middle
                    ],
                }
                previous_plan_summary = json.dumps(prev_items, indent=2)
        except Exception as exc:
            print(f"[A2UI Dashboard] Cache inspection note for {task_id}: {exc}", flush=True)

    regen_seq = 0
    if force_regenerate:
        regen_seq = _REGEN_COUNTER_BY_TASK.get(task_id, 0) + 1
        _REGEN_COUNTER_BY_TASK[task_id] = regen_seq

    manifest = evidence.get("dataset_manifest") or []
    siblings = evidence.get("sibling_rasters") or []
    result_science = evidence.get("result_science") or {}
    timeline = evidence.get("enriched_timeline") or {}
    has_temporal = bool(isinstance(timeline, dict) and len(timeline.get("frames") or []) >= 2)
    allowed_tool_modes = _available_tool_modes_for_workspace(siblings, has_temporal)

    regen_block = ""
    if force_regenerate:
        focus_angles = [
            "Focus Angle A: Prioritize spatial clustering, cross-layer relationships, and ranked bar breakdowns.",
            "Focus Angle B: Prioritize cumulative exceedance (ComboBarLine), zonal cross-tabulation, and transect profiling.",
            "Focus Angle C: Prioritize multi-date temporal dynamics, anomaly velocity, and regional transition matrices.",
        ]
        chosen_angle = focus_angles[(regen_seq - 1) % len(focus_angles)]
        regen_block = f"""
### 0. EXPLICIT REGENERATION DIRECTIVE (Variation #{regen_seq} — Timestamp {int(time.time())})
The user clicked **Regenerate** to get a **genuinely new dashboard composition and analytical perspective**.
- **Analytical Perspective to Emphasize:** {chosen_angle}
- **Previous Layout You MUST Diversify From:**
```json
{previous_plan_summary or "{}"}
```
- **Mandatory Changes vs. Previous Layout:**
  1. Do NOT simply reorder the same widgets!
  2. Switch chart representations where `compatibleWidgets` offers multiple choices (e.g. swap `DonutBreakdown` ↔ `RankedBarChart`, `DistributionPlot` ↔ `ComboBarLine`, `TimeSeriesPlot` ↔ `TemporalAnimationPlayer` or `ComboBarLine`).
  3. Pick **different `tool_mode`s** from `{json.dumps(allowed_tool_modes)}` than the previous layout used.
  4. Move hero visualizations across regions (`left`, `right`, `bottom_middle`) and change `bottom_middle` column proportions (e.g. `6+6` vs `7+5` vs `4+4+4`).
"""

    prompt = f"""Design a production-grade, task-specific Scientific Geospatial Dashboard around the central 3D globe for task `{task_id}`.
{regen_block}
### 1. Task Context
- **User Query:** {question or "Geospatial scientific analysis"}
- **Scientific Summary:** {result_science.get("summary") or "Completed geospatial raster/vector analysis"}
- **Analyses Performed:** {json.dumps(result_science.get("analyses_performed") or [])}
- **Viewport Tier:** {viewport_tier}
- **Has Multi-Date Georeferenced Timeline:** {has_temporal}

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

### 4. Strict Architectural & Layout Requirements
1. **All 3 Regions Around the Central 3D Globe MUST Be Completely Filled:**
   - `left` (scrollable vertical column): **2 to 3 widgets**, each with `col_span: 2` (full column width so charts are never squished).
   - `right` (scrollable vertical column below Analysis Overlays): **2 to 3 widgets**, each with `col_span: 2`.
   - `bottom_middle` (12-column wide horizontal dock beneath the 3D globe): **2 to 3 widgets** whose `col_span` values (`>= 4`) MUST sum to **exactly `12`** (e.g. `6 + 6`, `7 + 5`, `5 + 7`, or `4 + 4 + 4`).
   - Total widgets across all 3 regions: **7 to 9 widgets**.
2. **Zero Fixed Category-to-Region Rules:**
   - Place charts, matrices, flows, temporal players, and interactive tools in whichever region creates the clearest analytical narrative.
3. **Charts, Layman Readability & Task-Specific Tools:**
   - Give every widget a **descriptive, layman-friendly `title`** and a **1-sentence explanatory `subtitle`** explaining what the visualization shows and why it matters.
   - If `/task/timeline` is in the manifest, include **`TemporalAnimationPlayer`** bound to `"/task/timeline"` so the user can animate multi-date GeoTIFFs on the 3D globe.
   - Include **5 to 6 diverse charts** chosen from:
     `DistributionPlot`, `DonutBreakdown`, `RankedBarChart`, `SankeyFlow`, `HeatmapMatrix`, `ScatterRegression`, `TimeSeriesPlot`, `TemporalAnimationPlayer`, `BoxViolinPlot`, `PolarRose`, `ComboBarLine`.
   - Include **1 or 2 `ToolWorkbench` widgets** with distinct task-relevant `tool_mode`s chosen ONLY from `{json.dumps(allowed_tool_modes)}`, grounded in specific `target_layer` and `compare_layer` filenames from Section 3, with a task-specific `parameter_label` and `button_label`.
   - Include at most **1 `KpiSparkStrip`**.

### 5. Required Output JSON Schema
Return ONLY a JSON object with keys `"scientific_domain"`, `"domain_theme"`, `"left"`, `"right"`, `"bottom_middle"` matching:
```json
{json.dumps(DashboardPlan.model_json_schema(), indent=2)}
```"""

    temp = 0.68 if force_regenerate else 0.2
    raw_json_str = _call_dashboard_llm(prompt, temperature=temp)
    parsed_dict = _extract_json_dict(raw_json_str)
    raw_plan = DashboardPlan.model_validate(parsed_dict)
    validated_plan = validate_and_balance_plan(raw_plan, evidence, variation_offset=regen_seq)

    print(
        f"[A2UI Dashboard] Step 2/3 Complete: Validated 100% LLM-authored 3-region plan (regen_seq={regen_seq}) → "
        f"domain=\"{validated_plan.scientific_domain}\", theme={validated_plan.domain_theme}, "
        f"Left={[w.widget_type for w in validated_plan.left]}, "
        f"Right={[w.widget_type for w in validated_plan.right]}, "
        f"Bottom-Middle={[(w.widget_type, w.col_span) for w in validated_plan.bottom_middle]}",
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
