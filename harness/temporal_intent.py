"""
3-Tier Temporal Intent Classifier for GeoLLM Dynamic UI.

Distinguishes 4 clear temporal modes without relying on broad keyword lists alone:
- `"none"`: Single-date or non-temporal spatial analysis.
- `"comparison"`: Comparing 2+ dates or endpoint changes (e.g., "Compare NDVI between 2020 and 2024") -> comparison metrics/bars, NO animation player.
- `"time_series_chart"`: Analyzing multi-date trajectories/trends (e.g., "Analyze NDVI trends across 10 years") -> trend chart (`SparkChart`), NO animation playback controls.
- `"animation"`: Explicitly requesting animated playback, timelapse, or frame-by-frame map animation -> full `SparkChart(bindTimeline=true)` + Frame `Slider` + Play/Pause + Speed controls.

Prioritizes the user's explicit task prompt and most recent user-only follow-up
(ignoring assistant/system messages so incidental words in explanations never trigger false positives).
Uses OpenRouter (`google/gemini-2.5-flash` / `GEOLLM_UI_MODEL`) instead of Groq when LLM disambiguation is needed.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
from typing import Any, Dict, List, Literal, Optional

TemporalMode = Literal["none", "comparison", "time_series_chart", "animation"]

_INTENT_CACHE: Dict[str, Dict[str, str]] = {}

_VALID_MODES = {"none", "comparison", "time_series_chart", "animation"}


def _extract_user_only_prompt(
    question: str = "",
    conv_turns: Optional[List[Dict[str, Any]]] = None,
    run_dir_checkpoint_question: str = "",
) -> str:
    """
    Build the clean user-intent text from the task's primary question (or checkpoint question)
    plus ONLY the latest user-authored follow-up message (never assistant/system text).
    """
    primary = (question or run_dir_checkpoint_question or "").strip()
    latest_user_followup = ""
    if isinstance(conv_turns, list):
        for turn in reversed(conv_turns):
            if not isinstance(turn, dict):
                continue
            role = str(turn.get("role") or turn.get("sender") or "").lower()
            if role == "user":
                content = str(turn.get("content") or turn.get("text") or "").strip()
                if content and content != primary:
                    latest_user_followup = content
                    break

    if primary and latest_user_followup:
        return f"Primary task request: {primary}\nLatest user follow-up: {latest_user_followup}"
    return primary or latest_user_followup


def _deterministic_fallback_intent(
    user_text: str,
    frame_count: int,
    georeferenced_frame_count: int,
    has_numeric_series: bool,
) -> Dict[str, str]:
    """
    Deterministic classifier that distinguishes animation vs. trend chart vs. endpoint comparison.
    """
    low = user_text.lower()
    if frame_count < 2 and not has_numeric_series:
        return {"temporal_mode": "none", "rationale": "No multi-date temporal sequence in workspace."}

    # Explicit playback / animation request by the user
    if georeferenced_frame_count >= 2 and re.search(
        r"\b(animate|animated|animation|timelapse|time[\s\-]lapse|play\s+frames|frame[\s\-]by[\s\-]frame|scrubber|gif|video)\b",
        low,
    ):
        return {"temporal_mode": "animation", "rationale": "User explicitly requested animated playback/timelapse."}

    # Multi-date trend / time-series chart request (without playback)
    if has_numeric_series and re.search(
        r"\b(trend|trends|trajectory|time[\s\-]?series|timeseries|seasonal|monthly|annual|across\s+\d+\s+years|track\s+how|over\s+the\s+years|from\s+20\d{2}\s+to\s+20\d{2}|20\d{2}\s*[\-–—]\s*20\d{2})\b",
        low,
    ) and not re.search(r"\b(compare|between\s+20\d{2}\s+and\s+20\d{2}|before\s+and\s+after)\b", low):
        if georeferenced_frame_count >= 3 and frame_count >= 3:
            return {"temporal_mode": "time_series_chart", "rationale": "User requested multi-date trend/time-series analysis."}
        return {"temporal_mode": "time_series_chart", "rationale": "User requested multi-date trend/time-series analysis."}

    # Two-date / endpoint comparison
    if re.search(r"\b(compare|comparison|between\s+\d{4}|before\s+and\s+after|difference|change\s+from|loss|gain|expansion|shrinkage)\b", low):
        if has_numeric_series and frame_count >= 3:
            return {"temporal_mode": "time_series_chart", "rationale": "Multi-date change analysis with 3+ observation dates."}
        return {"temporal_mode": "comparison", "rationale": "User requested multi-date comparison without animation."}

    if georeferenced_frame_count >= 3 and has_numeric_series:
        return {"temporal_mode": "time_series_chart", "rationale": "Workspace contains multi-date temporal series."}

    return {"temporal_mode": "none", "rationale": "No explicit time-series or animation visualization requested."}


def classify_temporal_intent(
    task_id: str,
    question: str = "",
    conv_turns: Optional[List[Dict[str, Any]]] = None,
    checkpoint_question: str = "",
    enriched_timeline: Optional[Dict[str, Any]] = None,
    has_series_dataset: bool = False,
) -> Dict[str, str]:
    """
    Classify temporal UI mode into `'none' | 'comparison' | 'time_series_chart' | 'animation'`.
    Uses fast deterministic classification when intent is clear, and OpenRouter when ambiguous.
    """
    frame_count = int((enriched_timeline or {}).get("frameCount") or 0)
    geo_frames = int((enriched_timeline or {}).get("georeferenced_frame_count") or 0)
    has_num_series = bool((enriched_timeline or {}).get("has_numeric_series")) or has_series_dataset

    # Structural guardrail: if workspace has no temporal frames and no temporal series, mode is strictly 'none'
    if frame_count < 2 and not has_num_series:
        return {"temporal_mode": "none", "rationale": "Single-date / non-temporal workspace."}

    user_text = _extract_user_only_prompt(question, conv_turns, checkpoint_question)
    if not user_text:
        if geo_frames >= 3 and (enriched_timeline or {}).get("gif_url"):
            return {"temporal_mode": "animation", "rationale": "Workspace contains georeferenced animation frames."}
        if has_num_series:
            return {"temporal_mode": "time_series_chart", "rationale": "Workspace contains multi-date numeric series."}
        return {"temporal_mode": "none", "rationale": "No user prompt available to confirm temporal intent."}

    cache_key = f"{task_id}:{hashlib.sha1(user_text.encode('utf-8', errors='ignore')).hexdigest()[:12]}:{frame_count}:{geo_frames}:{has_num_series}"
    if cache_key in _INTENT_CACHE:
        return _INTENT_CACHE[cache_key]

    # Fast deterministic path for unambiguous prompts (avoids unnecessary LLM round-trip latency)
    det = _deterministic_fallback_intent(user_text, frame_count, geo_frames, has_num_series)
    if det["temporal_mode"] != "none":
        _INTENT_CACHE[cache_key] = det
        return det

    sys_msg = (
        "Classify the user's geospatial UI intent into EXACTLY ONE JSON object: "
        '{"temporal_mode": "none"|"comparison"|"time_series_chart"|"animation", "rationale": "..."}.\n'
        "Rules:\n"
        '- "animation": ONLY when the user explicitly asks for an animation, animated map, timelapse, frame-by-frame playback, or animated time-series.\n'
        '- "time_series_chart": User asks to analyze/plot trends, trajectories, seasonal dynamics, or time-series across multiple dates WITHOUT asking for animation playback.\n'
        '- "comparison": User asks to compare two dates, before/after, or net change between dates (e.g. "Compare NDVI between 2020 and 2024").\n'
        '- "none": Single-date or non-temporal spatial/terrain/hydrology request.'
    )
    usr_msg = (
        f"Workspace temporal availability: frame_count={frame_count}, georeferenced_frames={geo_frames}, has_numeric_series={has_num_series}.\n"
        f"User request:\n{user_text[:700]}"
    )

    parsed_mode: Optional[str] = None
    rationale = ""
    try:
        import harness
        from harness import llm

        harness.reload_dotenv()
        if os.environ.get("OPENROUTER_API_KEY"):
            ui_model = (
                os.environ.get("GEOLLM_UI_MODEL")
                or os.environ.get("GEOLLM_VISION_MODEL")
                or "google/gemini-3.8-flash"
            )
            raw = llm._openrouter(
                [{"role": "system", "content": sys_msg}, {"role": "user", "content": usr_msg}],
                show=False,
                model=ui_model,
                stream=False,
            )
            if raw:
                m = re.search(r"\{.*\}", raw, re.DOTALL)
                if m:
                    obj = json.loads(m.group(0))
                    cand = str(obj.get("temporal_mode") or "").strip().lower()
                    if cand in _VALID_MODES:
                        parsed_mode = cand
                        rationale = str(obj.get("rationale") or "")[:160]
    except Exception:
        parsed_mode = None

    if parsed_mode is None:
        res = det
    else:
        if parsed_mode == "animation" and geo_frames < 2:
            parsed_mode = "time_series_chart" if has_num_series else "comparison"
        res = {"temporal_mode": parsed_mode, "rationale": rationale or "Classified from user intent."}

    if len(_INTENT_CACHE) > 128:
        _INTENT_CACHE.pop(next(iter(_INTENT_CACHE)))
    _INTENT_CACHE[cache_key] = res
    return res
