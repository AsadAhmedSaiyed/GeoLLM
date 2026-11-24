"""
True LLM-Driven A2UI v0.9 Dynamic Generative UI Engine for GeoLLM.

Zero hardcoded domain dashboard cards:
- Collects real workspace evidence (active raster stats, classes, histogram,
  sibling GeoJSON vectors, CSV summaries, result.json methodology/caveats,
  and — ONLY when explicitly requested by the user — temporal frames).
- Calls the fast LLM with our official `a2ui-agent-sdk` Express DSL prompt
  and 3-zone spatial budget (`globe_left`, `globe_bottom`, `globe_right`).
- Compiles the LLM's `<a2ui>` Express DSL into official validated A2UI v0.9
  wire messages (`createSurface`, `updateComponents`, `updateDataModel`) via
  `ExpressFormat.create_parser()`.
- Also loads agent-authored `/workspace/output/ui_hud.a2ui` if the Pi coding
  agent produced one using `harness/skills/a2ui_hud/SKILL.md`.
"""

from __future__ import annotations

import csv
import json
import os
import re
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from harness.a2ui_catalog import (
    GEOLLM_CATALOG_ID,
    create_express_format,
)

# ---------------------------------------------------------------------------
# In-memory cache keyed by (task_id, rel_path, mtime, band, vw_bucket, ts_req)
# ---------------------------------------------------------------------------
_HUD_CACHE: Dict[Tuple[Any, ...], Dict[str, Any]] = {}
_MAX_CACHE_ENTRIES = 64

_ZONE_IDS = ("globe_left", "globe_bottom", "globe_right")

_VECTOR_PALETTE = [
    "#38bdf8",  # sky
    "#2dd4bf",  # teal
    "#f59e0b",  # amber
    "#f43f5e",  # rose
    "#a78bfa",  # violet
    "#34d399",  # emerald
]

# Strict regex: Time-Series player is ONLY enabled when explicitly requested by user
_TIME_SERIES_INTENT_RE = re.compile(
    r"\b("
    r"time[\s\-]?series|timeseries|timeline|time[\s\-]?lapse|timelapse|"
    r"animate|animation|animated|over\s+time|year[\s\-]by[\s\-]year|"
    r"month[\s\-]by[\s\-]month|temporal\s+(?:trend|evolution|animation|series|playback)|"
    r"frame[\s\-]by[\s\-]frame|playback|video|gif"
    r")\b",
    re.IGNORECASE,
)


def user_requested_time_series(
    question: str = "",
    conv_turns: Optional[List[Dict[str, Any]]] = None,
) -> bool:
    """
    Return True ONLY when the user explicitly asked for a time-series,
    timelapse, or temporal animation — NEVER merely because multi-date files exist.
    """
    texts: List[str] = []
    if question:
        texts.append(str(question))
    if isinstance(conv_turns, list):
        for turn in conv_turns:
            if isinstance(turn, dict) and turn.get("role") == "user":
                content = turn.get("content")
                if isinstance(content, str) and content.strip():
                    texts.append(content)
    combined = "\n".join(texts)
    return bool(_TIME_SERIES_INTENT_RE.search(combined))


def _find_outputs_dir(run_dir: Path, raster_file: Path) -> Path:
    """Locate the outputs directory containing the active raster."""
    if raster_file.parent.name == "outputs":
        return raster_file.parent
    for parent in raster_file.parents:
        if parent.name == "outputs":
            return parent
    attempts = sorted(run_dir.glob("attempt_*"), reverse=True)
    for ad in attempts:
        od = ad / "outputs"
        if od.exists():
            return od
    return raster_file.parent


def _human_title(stem: str) -> str:
    clean = re.sub(r"[_\-]+", " ", stem).strip()
    return " ".join(w.upper() if len(w) <= 3 and w.isalpha() else w.capitalize() for w in clean.split())


def _build_histogram_bins(stats_data: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw_hist = stats_data.get("histogram")
    if isinstance(raw_hist, list) and raw_hist:
        out: List[Dict[str, Any]] = []
        max_pct = max((float(b.get("pct") or b.get("percent") or 0.0) for b in raw_hist if isinstance(b, dict)), default=1.0) or 1.0
        for b in raw_hist[:16]:
            if not isinstance(b, dict):
                continue
            bmin = float(b.get("min", b.get("start", 0.0)))
            bmax = float(b.get("max", b.get("end", bmin)))
            pct = float(b.get("pct", b.get("percent", 0.0)))
            label = b.get("label") or f"{(bmin + bmax) / 2.0:.1f}"
            out.append({
                "label": str(label),
                "min": round(bmin, 4),
                "max": round(bmax, 4),
                "pct": round(pct, 2),
                "norm": round(min(100.0, (pct / max_pct) * 100.0), 1),
            })
        return out
    return []


def _load_timeline_if_requested(outputs_dir: Path, run_dir: Path) -> Optional[Dict[str, Any]]:
    """Load timeline.json or synthesize multi-date sequence ONLY when caller confirmed user requested it."""
    # 1. Explicit timeline.json
    candidates = [outputs_dir / "timeline.json"]
    for ad in sorted(run_dir.glob("attempt_*"), reverse=True):
        candidates.append(ad / "outputs" / "timeline.json")
    for cand in candidates:
        if cand.exists():
            try:
                data = json.loads(cand.read_text(encoding="utf-8"))
                frames = data.get("frames") or []
                if len(frames) >= 2:
                    labels = [str(f.get("date") or f.get("label") or f"F{i+1}") for i, f in enumerate(frames)]
                    values = [
                        float(f["value"]) if isinstance(f.get("value"), (int, float)) else 0.0
                        for f in frames
                    ]
                    return {
                        "title": data.get("title") or data.get("metric_name") or "Temporal Series",
                        "unit": data.get("unit") or "",
                        "labels": labels,
                        "values": values,
                        "frameCount": len(frames),
                        "frames": frames,
                        "bbox": data.get("bbox"),
                        "coordinates": data.get("coordinates"),
                    }
            except Exception:
                pass

    # 2. Synthesize from multi-date GeoTIFF series in outputs_dir
    try:
        tifs = sorted(outputs_dir.glob("*.tif")) + sorted(outputs_dir.glob("*.tiff"))
        groups: Dict[str, List[Path]] = {}
        for tf in tifs:
            stem = tf.stem
            if re.search(r"(\d{4}[-_]\d{2}[-_]\d{2}|\d{4}[-_]\d{2}|\d{4})", stem):
                key = re.sub(r"(\d{4}[-_]\d{2}[-_]\d{2}|\d{4}[-_]\d{2}|\d{4})", "DATE", stem)
                groups.setdefault(key, []).append(tf)
        series_lists = [g for g in groups.values() if len(g) >= 2]
        if not series_lists:
            return None

        best_grp = sorted(
            series_lists,
            key=lambda g: (
                0 if any(k in g[0].stem.lower() for k in ("rgb", "truecolor", "true_color", "natural_color")) else 1,
                -len(g),
            ),
        )[0]
        series_tifs = sorted(
            best_grp,
            key=lambda fp: [int(x) if x.isdigit() else x.lower() for x in re.split(r"(\d+)", fp.stem)],
        )

        csv_values: Dict[str, float] = {}
        metric_name = ""
        unit = ""
        for csv_path in sorted(outputs_dir.glob("*.csv")):
            try:
                with csv_path.open("r", encoding="utf-8", errors="ignore") as cf:
                    rows = list(csv.DictReader(cf))
                if not rows:
                    continue
                cols = list(rows[0].keys())
                date_col = next((c for c in cols if any(k in c.lower() for k in ("date", "time", "year", "period"))), cols[0])
                val_col = None
                for c in cols:
                    if c == date_col:
                        continue
                    cl = c.lower()
                    if any(skip in cl for skip in ("change", "delta", "valid_pixel", "pixel_area", "threshold", "pixels", "count")):
                        continue
                    try:
                        float(rows[0][c])
                        val_col = c
                        break
                    except (TypeError, ValueError):
                        continue
                if val_col:
                    for row in rows:
                        dk = str(row.get(date_col) or "").strip()[:10]
                        try:
                            csv_values[dk] = float(row[val_col])
                        except (TypeError, ValueError):
                            pass
                    vl = val_col.lower()
                    unit = "km²" if ("km2" in vl or "km²" in vl) else ("ha" if "_ha" in vl else ("%" if "pct" in vl else ""))
                    metric_name = re.sub(r"_(km2|ha|pct|m2|m)$", "", val_col, flags=re.I).replace("_", " ").strip().title()
                    if csv_values:
                        break
            except Exception:
                continue

        frames_out: List[Dict[str, Any]] = []
        labels: List[str] = []
        values: List[float] = []
        for idx_f, tf in enumerate(series_tifs):
            m_dt = re.search(r"(\d{4}[-_]\d{2}[-_]\d{2}|\d{4}[-_]\d{2}|\d{4})", tf.stem)
            dt_str = m_dt.group(1).replace("_", "-") if m_dt else f"Frame {idx_f + 1}"
            val = csv_values.get(dt_str)
            if val is None:
                val = next((v for k, v in csv_values.items() if dt_str and (dt_str in k or k in dt_str)), None)
            try:
                tif_rel = tf.relative_to(Path.cwd()).as_posix()
            except ValueError:
                tif_rel = str(tf)
            frames_out.append({
                "index": idx_f,
                "date": dt_str,
                "label": f"{dt_str}: {val:.2f} {unit}".strip() if val is not None else dt_str,
                "value": val,
                "raster_path": tif_rel,
            })
            labels.append(dt_str)
            values.append(float(val) if val is not None else 0.0)

        return {
            "title": metric_name or _human_title(series_tifs[0].stem),
            "unit": unit,
            "labels": labels,
            "values": values,
            "frameCount": len(frames_out),
            "frames": frames_out,
        }
    except Exception:
        return None


def _compute_real_raster_telemetry(
    raster_file: Path,
    stats_data: Dict[str, Any],
    band: int,
) -> Dict[str, Any]:
    """
    Compute exact per-class percentages, area_km2, 10-bin histogram, pixel size (m),
    and nodata_pct directly from the GeoTIFF via rasterio + numpy (~25ms).
    """
    import numpy as np
    import rasterio

    raw_stats = stats_data.get("stats") if isinstance(stats_data.get("stats"), dict) else {}
    is_classified = bool(stats_data.get("is_classified") or stats_data.get("is_categorical"))
    raw_classes = stats_data.get("classes") or []
    units = str(stats_data.get("units") or stats_data.get("unit") or "")
    if units.lower() == "units":
        units = ""

    out: Dict[str, Any] = {
        "is_categorical": is_classified,
        "is_rgb": False,
        "unit": units,
        "min": raw_stats.get("min", stats_data.get("min")),
        "max": raw_stats.get("max", stats_data.get("max")),
        "p2": raw_stats.get("p02", raw_stats.get("p2", stats_data.get("p2"))),
        "p98": raw_stats.get("p98", stats_data.get("p98")),
        "mean": raw_stats.get("mean", stats_data.get("mean")),
        "median": raw_stats.get("median", stats_data.get("median")),
        "pixel_size_m": stats_data.get("pixel_size_m"),
        "nodata_pct": float(stats_data.get("nodata_pct") or 0.0),
        "classes": [],
        "histogram": [],
    }

    try:
        with rasterio.open(raster_file) as src:
            eff_band = min(max(1, band), src.count)
            stem_l = raster_file.stem.lower()
            is_rgb = (
                src.count >= 3
                and (str(src.dtypes[0]) == "uint8" or any(k in stem_l for k in ("rgb", "truecolor", "true_color", "natural_color")))
                and not is_classified
            )
            out["is_rgb"] = is_rgb

            # Exact pixel size in meters
            res_x, res_y = src.res
            if src.crs and src.crs.is_geographic:
                mid_lat = (src.bounds.bottom + src.bounds.top) / 2.0
                px_m_x = abs(res_x) * 111320.0 * max(0.1, float(np.cos(np.radians(mid_lat))))
                px_m_y = abs(res_y) * 110540.0
                px_m = (px_m_x + px_m_y) / 2.0
                px_area_km2 = (px_m_x * px_m_y) / 1e6
            else:
                px_m = (abs(res_x) + abs(res_y)) / 2.0
                px_area_km2 = (abs(res_x) * abs(res_y)) / 1e6
            out["pixel_size_m"] = round(float(px_m), 1)

            # Downsample large rasters for fast telemetry
            scale = max(1, int(max(src.width, src.height) / 512))
            arr = src.read(
                eff_band,
                out_shape=(max(1, src.height // scale), max(1, src.width // scale)),
            ).astype("float64")
            nd = src.nodata
            valid_mask = np.isfinite(arr)
            if nd is not None and np.isfinite(nd):
                valid_mask &= (arr != nd)
            total_px = arr.size
            valid_px = int(valid_mask.sum())
            nodata_pct = round(100.0 * (1.0 - valid_px / max(1, total_px)), 1)
            out["nodata_pct"] = nodata_pct
            valid_vals = arr[valid_mask]

            if valid_vals.size > 0:
                if is_classified and raw_classes:
                    scale_area = px_area_km2 * (scale * scale)
                    cls_list: List[Dict[str, Any]] = []
                    for idx_c, c in enumerate(raw_classes[:24]):
                        if not isinstance(c, dict):
                            continue
                        cid = c.get("value", c.get("id"))
                        if cid is None:
                            continue
                        cnt = int(np.sum(np.rint(valid_vals) == int(round(float(cid)))))
                        pct = round(100.0 * cnt / max(1, valid_px), 1)
                        area_km2 = round(cnt * scale_area, 2)
                        lbl = str(c.get("label") or f"Class {cid}")
                        cls_list.append({
                            "id": int(round(float(cid))),
                            "label": lbl,
                            "value": pct,
                            "area_km2": area_km2,
                            "unit": "%",
                            "color": c.get("color") or _VECTOR_PALETTE[idx_c % len(_VECTOR_PALETTE)],
                            "group": "unchanged" if "unchanged" in lbl.lower() else "class",
                        })
                    cls_list.sort(key=lambda x: x["value"], reverse=True)
                    out["classes"] = cls_list
                elif not is_rgb:
                    p02 = float(np.percentile(valid_vals, 2))
                    p98 = float(np.percentile(valid_vals, 98))
                    hi = p98 if p98 > p02 else float(np.max(valid_vals))
                    lo = p02 if hi > p02 else float(np.min(valid_vals))
                    if hi <= lo:
                        hi = lo + 1.0
                    counts, edges = np.histogram(np.clip(valid_vals, lo, hi), bins=10, range=(lo, hi))
                    total_c = max(1, int(counts.sum()))
                    max_pct = max((100.0 * int(c) / total_c for c in counts), default=1.0) or 1.0
                    bins_out: List[Dict[str, Any]] = []
                    for i_b, cnt in enumerate(counts):
                        bmin = float(edges[i_b])
                        bmax = float(edges[i_b + 1])
                        pct = round(100.0 * int(cnt) / total_c, 1)
                        mid = (bmin + bmax) / 2.0
                        bins_out.append({
                            "label": f"{mid:.0f}" if abs(hi - lo) >= 20 else f"{mid:.2f}",
                            "min": round(bmin, 4),
                            "max": round(bmax, 4),
                            "pct": pct,
                            "norm": round(min(100.0, (pct / max_pct) * 100.0), 1),
                        })
                    out["histogram"] = bins_out
    except Exception as e:
        print(f"[A2UI Engine] Telemetry compute warning for {raster_file.name}: {e}")

    return out


def _clean_short_text(val: Any, max_chars: int = 160) -> str:
    """Turn any result.json field into a clean, concise plain-text sentence (never raw Python dicts)."""
    if val is None:
        return ""
    if isinstance(val, list):
        parts = [_clean_short_text(x, max_chars=90) for x in val[:2] if x]
        s = " ".join(p for p in parts if p)
    elif isinstance(val, dict):
        parts = [f"{k.replace('_', ' ')}: {v}" for k, v in list(val.items())[:4] if not isinstance(v, (dict, list))]
        s = ", ".join(parts)
    else:
        s = str(val)
    s = re.sub(r"\s+", " ", s).strip()
    if len(s) > max_chars:
        s = s[: max_chars - 1].rsplit(" ", 1)[0] + "…"
    return s


def collect_workspace_evidence(
    task_id: str,
    run_dir: Path,
    raster_file: Path,
    rel_path: str,
    stats_data: Dict[str, Any],
    band: int,
    user_question: str = "",
    conv_turns: Optional[List[Dict[str, Any]]] = None,
) -> Tuple[Dict[str, Any], Dict[str, Any], bool]:
    """
    Gather grounded scientific evidence from the workspace and build the
    structured A2UI data model (`data_model`) + concise LLM context (`evidence`).
    """
    outputs_dir = _find_outputs_dir(run_dir, raster_file)
    ts_requested = user_requested_time_series(user_question, conv_turns)

    tel = _compute_real_raster_telemetry(raster_file, stats_data, band)
    is_categorical = bool(tel["is_categorical"])
    is_rgb = bool(tel["is_rgb"])
    unit = str(tel["unit"] or "")
    band_count = int(stats_data.get("band_count") or stats_data.get("count") or 1)
    band_labels = stats_data.get("band_labels") or [f"Band {i}" for i in range(1, band_count + 1)]
    default_cmap = str(stats_data.get("recommended_cmap") or stats_data.get("default_cmap") or "viridis")

    classes_out: List[Dict[str, Any]] = tel["classes"]
    histogram_out: List[Dict[str, Any]] = tel["histogram"] or _build_histogram_bins(stats_data)

    # Sibling GeoJSON vectors
    vectors_out: List[Dict[str, Any]] = []
    for idx, gj in enumerate(sorted(outputs_dir.glob("*.geojson"))[:8]):
        try:
            gdata = json.loads(gj.read_text(encoding="utf-8", errors="ignore"))
            feats = gdata.get("features") if isinstance(gdata, dict) else None
            cnt = len(feats) if isinstance(feats, list) else 0
            try:
                gj_rel = gj.relative_to(Path.cwd()).as_posix()
            except ValueError:
                gj_rel = str(gj)
            vectors_out.append({
                "id": gj_rel,
                "label": _human_title(gj.stem),
                "value": cnt,
                "unit": "feat",
                "color": _VECTOR_PALETTE[idx % len(_VECTOR_PALETTE)],
                "path": gj_rel,
            })
        except Exception:
            continue

    # result.json concise narrative, caveat, and clean numeric highlights (NO raw dicts / huge walls of text!)
    result_summary: Dict[str, Any] = {}
    transitions_out: List[Dict[str, Any]] = []
    res_path = outputs_dir / "result.json"
    if res_path.exists():
        try:
            rj = json.loads(res_path.read_text(encoding="utf-8", errors="ignore"))
            if isinstance(rj, dict):
                short_caveat = _clean_short_text(rj.get("caveats") or rj.get("limitations") or rj.get("warnings"), 140)
                short_method = _clean_short_text(rj.get("methodology") or rj.get("method"), 140)
                short_summary = _clean_short_text(rj.get("summary") or rj.get("answer") or rj.get("conclusion"), 160)
                if short_summary:
                    result_summary["summary"] = short_summary
                if short_method:
                    result_summary["methodology"] = short_method
                if short_caveat:
                    result_summary["caveat"] = short_caveat
                if rj.get("confidence"):
                    result_summary["confidence"] = str(rj["confidence"])

                # Extract flat numeric KPIs if present
                kpis: Dict[str, Any] = {}
                for sec_k in ("metrics", "statistics", "area_summary"):
                    sec = rj.get(sec_k)
                    if isinstance(sec, dict):
                        for mk, mv in list(sec.items())[:8]:
                            if isinstance(mv, (int, float)):
                                kpis[mk] = round(float(mv), 2)
                if kpis:
                    result_summary["numeric_metrics"] = kpis

                # Extract transitions if present
                raw_tr = rj.get("transitions") or rj.get("change_matrix")
                if isinstance(raw_tr, list):
                    for ti, item in enumerate(raw_tr[:10]):
                        if isinstance(item, dict):
                            lbl = item.get("label") or item.get("transition") or f"{item.get('from', '?')} → {item.get('to', '?')}"
                            v = item.get("area_km2") or item.get("pct") or item.get("value") or 0
                            u = "km²" if "area_km2" in item else ("%" if "pct" in item else "")
                            transitions_out.append({
                                "id": f"tr_{ti}",
                                "label": str(lbl),
                                "value": round(float(v), 2) if isinstance(v, (int, float)) else 0,
                                "unit": u,
                                "color": _VECTOR_PALETTE[ti % len(_VECTOR_PALETTE)],
                            })
        except Exception:
            pass

    # CSV table previews (up to 2 CSVs, 5 rows each)
    csv_previews: List[Dict[str, Any]] = []
    for cp in sorted(outputs_dir.glob("*.csv"))[:2]:
        try:
            with cp.open("r", encoding="utf-8", errors="ignore") as cf:
                rows = list(csv.DictReader(cf))
            if rows:
                csv_previews.append({
                    "file": cp.name,
                    "columns": list(rows[0].keys())[:8],
                    "row_count": len(rows),
                    "sample_rows": rows[:4],
                })
        except Exception:
            continue

    # Timeline — STRICTLY only if explicitly requested by the user!
    timeline_data = _load_timeline_if_requested(outputs_dir, run_dir) if ts_requested else None

    raster_meta = {
        "title": _human_title(raster_file.stem),
        "file_name": raster_file.name,
        "path": rel_path,
        "unit": unit,
        "is_categorical": is_categorical,
        "is_rgb": is_rgb,
        "min": tel["min"],
        "max": tel["max"],
        "p2": tel["p2"],
        "p98": tel["p98"],
        "mean": tel["mean"],
        "median": tel["median"],
        "crs": stats_data.get("crs") or "EPSG:4326",
        "pixel_size_m": tel["pixel_size_m"],
        "nodata_pct": tel["nodata_pct"],
        "valid_pct": round(100.0 - float(tel["nodata_pct"] or 0.0), 1),
        "band_count": band_count,
        "band_labels": band_labels[:12],
        "active_band": band,
        "default_cmap": default_cmap,
    }

    data_model: Dict[str, Any] = {
        "raster": raster_meta,
        "classes": classes_out,
        "histogram": histogram_out,
        "vectors": vectors_out,
        "transitions": transitions_out,
        "timeline": timeline_data,
        "timeline_requested": ts_requested,
        "task_id": task_id,
    }

    evidence_for_llm: Dict[str, Any] = {
        "user_question": (user_question or "")[:400],
        "timeline_requested": ts_requested,
        "has_timeline_data": bool(timeline_data),
        "active_raster": raster_meta,
        "classes_count": len(classes_out),
        "top_classes": classes_out[:8],
        "has_histogram": len(histogram_out) > 0,
        "vectors": [{"label": v["label"], "count": v["value"]} for v in vectors_out],
        "transitions_count": len(transitions_out),
        "csv_tables": csv_previews,
        "result_json": result_summary,
    }
    if timeline_data:
        evidence_for_llm["timeline_summary"] = {
            "title": timeline_data["title"],
            "unit": timeline_data["unit"],
            "frameCount": timeline_data["frameCount"],
            "first_date": timeline_data["labels"][0] if timeline_data["labels"] else "",
            "last_date": timeline_data["labels"][-1] if timeline_data["labels"] else "",
        }

    return data_model, evidence_for_llm, ts_requested


def _build_llm_system_prompt() -> str:
    """Build the compact A2UI Express DSL system prompt directly from a2ui-agent-sdk."""
    fmt = create_express_format("globe_left")
    base_rules = fmt.prompt_generator.generate_base_rules()
    return f"""You are the GeoLLM Dynamic Generative UI Architect.
You compose interactive scientific HUDs around a live 3D Globe using **A2UI v0.9 Express DSL**.

{base_rules}

### Available Atomic Components (ONLY use these exact component names & props)
- Layout:
  - `Column([child1, child2, ...])` — vertical stack
  - `Row([child1, child2, ...])` — horizontal flex row
  - `Grid(columns=2, children=[child1, child2, ...])` — responsive 2 or 3 column grid
  - `Card(child)` — dark glass panel container (takes a SINGLE child, usually `Column([...])`)
  - `Divider()` — thin horizontal rule
- Data & Text:
  - `Text("...", variant="h4"|"body"|"caption")`
  - `Badge("text", tone="sky"|"teal"|"amber"|"rose"|"neutral")`
  - `Metric(label="...", value="...", sub="...", tone="sky"|"teal"|"amber"|"rose"|"default")`
  - `BarList(dataPath="/classes"|"/vectors"|"/transitions", interactiveAction="none"|"toggle_class"|"toggle_vector", searchable=false, maxVisible=6)`
  - `Histogram(dataPath="/histogram", unit="...")`
  - `SparkChart(title="...", dataPath="/timeline", unit="...", bindTimeline=true)`
  - `Callout(title="...", text="...", tone="info"|"warn"|"neutral")`
- Interactive Controls:
  - `Button(Text("..."), action=Event("toggle_explain"|"toggle_nodata"|"isolate_changes"|"reset_filters"|"timeline_toggle_play"|"ask_ai", {{"prompt": "..."}}))`
  - `Slider(label="Hide Below"|"Hide Above"|"Stretch Min"|"Stretch Max"|"Timeline Frame", min=0, max=100, value=0)`  <-- NEVER pass `action=` to Slider!
  - `ChoicePicker(label="Color Palette"|"Band"|"Speed", options=[{{"label":"Viridis","value":"viridis"}}], value=["viridis"], variant="mutuallyExclusive")`  <-- NEVER pass `action=` to ChoicePicker!

### Critical Express DSL Syntax Rules (NEVER violate these!)
- **NEVER use `+` string concatenation** (e.g. NEVER write `"Mean: " + x`). Always write plain double-quoted string literals like `"232.8 cells"`.
- **NEVER use `Template(...)`** or loops inside `Column([...])` / `Row([...])` / `Grid([...])`. Always pass plain static component arrays `[Card(...), Card(...)]` or use `BarList(dataPath="/classes"|"/vectors"|"/transitions")` for lists!
- **ONLY `Button` accepts `action=Event(...)`**. NEVER pass `action=` to `Slider`, `ChoicePicker`, `BarList`, or `Card`.
- Every string MUST use double quotes `"..."` (never single quotes `'...'`).
- Every `<a2ui surface="...">` block MUST define `root = ...` at the top level.

### Visual-First Scientific Design Rules (CRITICAL — NO walls of text!)
1. **NEVER render data as plain text paragraphs or bullet lists!**
   - Use `Grid(columns=2, children=[Metric(...), Metric(...)])` for KPIs & quantitative findings.
   - When `classes_count > 0`, ALWAYS use `BarList(dataPath="/classes", interactiveAction="toggle_class", maxVisible=6)` (NEVER list classes as `Text`!) plus `Row([Button(Text("Isolate Changes"), action=Event("isolate_changes")), Button(Text("Reset Filters"), action=Event("reset_filters"))])`.
   - When `has_histogram` is `true`, ALWAYS use `Histogram(dataPath="/histogram", unit=...)` + `Slider(label="Hide Below", ...)` + `Slider(label="Hide Above", ...)`.
   - When `vectors` is non-empty, ALWAYS use `BarList(dataPath="/vectors", interactiveAction="toggle_vector", maxVisible=5)`.
   - Keep every `Callout` to **1 short sentence (max 120 chars)**. NEVER put raw dicts or multi-sentence essays in `Callout`.
2. **Spatial Balance across the 3 Perimeter Zones (Zero Overlap, Zero Duplication):**
   - `<a2ui surface="globe_left">`: Put **2 interactive analytical cards** (`Card` 1: Active Raster KPIs using `Metric` grid + pixel-size `Badge`; `Card` 2: Interactive `BarList(dataPath="/classes", interactiveAction="toggle_class")` OR `Histogram` + Mask `Slider`s).
   - `<a2ui surface="globe_bottom">`: **EXACTLY 1 horizontal row**: `root = Grid(columns=2, children=[Card(...), Card(...)])` — NEVER stack 3+ cards here!
     - Card A: If `timeline_requested` is `true` AND `has_timeline_data` is `true`, compose the interactive Time-Series player (`SparkChart(bindTimeline=true)` + `Slider(label="Timeline Frame")` + Play/Pause `Button` + Speed `ChoicePicker`). Otherwise, compose **Key Quantitative Metrics / Transitions** using `Metric` tiles or `BarList(dataPath="/transitions")`.
     - Card B: **Explainable AI & Probe** — 1 short `Callout` (max 120 chars) + `Row([Button(Text("Explain Pixel"), action=Event("toggle_explain")), Button(Text("Highlight Gaps"), action=Event("toggle_nodata")), Button(Text("Ask AI"), action=Event("ask_ai", {{"prompt": "..."}}))])`.
   - `<a2ui surface="globe_right">` (sits below `Analysis Overlays`): Put **1–2 compact control cards ONLY**:
     - If not RGB: `Appearance & Contrast` card with `Row([Text("Appearance & Contrast", variant="h4"), Badge(...)])`, `ChoicePicker(label="Color Palette", options=[{{"label":"Viridis","value":"viridis"}},{{"label":"Blues","value":"Blues"}},{{"label":"Greens","value":"Greens"}},{{"label":"Terrain","value":"terrain"}},{{"label":"Plasma","value":"plasma"}},{{"label":"Inferno","value":"inferno"}},{{"label":"Spectral","value":"Spectral"}},{{"label":"Grayscale","value":"grayscale"}}], value=[...], variant="mutuallyExclusive")`, and (if continuous) `Slider(label="Stretch Min", ...)` + `Slider(label="Stretch Max", ...)`.
     - If `vectors` is non-empty: `Vector Overlays` card with `BarList(dataPath="/vectors", interactiveAction="toggle_vector")`.
3. **ZERO Duplication:** Put `Explain Pixel` ONLY in `globe_bottom` (never repeat it in `globe_left` or `globe_right`). Never create a "Hover Probe" button.
4. **STRICT Time-Series Rule:** ONLY compose a Time-Series player when `timeline_requested` is `true` AND `has_timeline_data` is `true`.
5. **Zero Hallucination:** Use ONLY numbers and labels present in the provided JSON evidence. Output ONLY the 3 `<a2ui surface="...">...</a2ui>` blocks."""


def _compile_zone_express(zone_id: str, express_body: str) -> List[Dict[str, Any]]:
    """Compile a single zone's Express DSL into official A2UI v0.9 JSON wire messages."""
    fmt = create_express_format(surface_id=zone_id)
    parser = fmt.create_parser()
    wrapped = f"<a2ui>\n{express_body.strip()}\n</a2ui>"
    parts = parser.parse_response(wrapped)
    wire_msgs: List[Dict[str, Any]] = []
    for pt in parts:
        if getattr(pt, "a2ui", None):
            for msg in pt.a2ui:
                wire_msgs.append(msg.model_dump(by_alias=True, exclude_none=True))
    return wire_msgs


def _build_express_fallback_for_zone(
    zone_id: str,
    data_model: Dict[str, Any],
    evidence: Dict[str, Any],
) -> str:
    """
    Emergency Express DSL fallback for a single zone ONLY if the LLM call fails
    or produces a syntax error. Still compiled through `a2ui-agent-sdk` ExpressParser.
    """
    rm = data_model["raster"]
    title = str(rm["title"]).replace('"', "'")
    unit = str(rm.get("unit") or "").replace('"', "'")
    crs = str(rm.get("crs") or "EPSG:4326").replace('"', "'")
    px = f'{rm["pixel_size_m"]:.1f} m' if isinstance(rm.get("pixel_size_m"), (int, float)) else crs
    mean_v = f'{rm["mean"]:.2f} {unit}'.strip() if isinstance(rm.get("mean"), (int, float)) else "N/A"
    p2 = rm.get("p2") if isinstance(rm.get("p2"), (int, float)) else (rm.get("min") or 0)
    p98 = rm.get("p98") if isinstance(rm.get("p98"), (int, float)) else (rm.get("max") or 1)
    rng_v = f"{p2:.2f}–{p98:.2f}"
    valid_v = f'{rm.get("valid_pct", 100.0):.1f}% valid'
    default_cmap = str(rm.get("default_cmap") or "viridis").replace('"', "'")

    if zone_id == "globe_left":
        cards = [
            f'''Card(Column([
  Row([Text("{title}", variant="h4"), Badge("{px}", tone="sky")]),
  Grid(columns=2, children=[
    Metric(label="Mean", value="{mean_v}", sub="{valid_v}", tone="sky"),
    Metric(label="Range (2-98%)", value="{rng_v}", sub="{unit or 'units'}", tone="teal")
  ])
]))'''
        ]
        if data_model.get("classes"):
            cards.append(
                '''Card(Column([
  Row([Text("Class Breakdown & Map Filter", variant="h4"), Badge("Interactive", tone="teal")]),
  BarList(dataPath="/classes", interactiveAction="toggle_class", searchable=false, maxVisible=6),
  Row([
    Button(Text("Isolate Changes"), action=Event("isolate_changes")),
    Button(Text("Reset Filters"), action=Event("reset_filters"))
  ])
]))'''
            )
        elif data_model.get("histogram"):
            rmin = float(rm.get("min") if isinstance(rm.get("min"), (int, float)) else 0.0)
            rmax = float(rm.get("max") if isinstance(rm.get("max"), (int, float)) else 1.0)
            if rmax <= rmin:
                rmax = rmin + 1.0
            cards.append(
                f'''Card(Column([
  Row([Text("Value Distribution & Mask", variant="h4"), Badge("{unit or 'values'}", tone="teal")]),
  Histogram(dataPath="/histogram", unit="{unit}"),
  Slider(label="Hide Below", min={rmin:.4f}, max={rmax:.4f}, value={rmin:.4f}),
  Slider(label="Hide Above", min={rmin:.4f}, max={rmax:.4f}, value={rmax:.4f})
]))'''
            )
        return "root = Column([\n" + ",\n".join(cards) + "\n])"

    if zone_id == "globe_bottom":
        bottom_cards: List[str] = []
        if data_model.get("timeline_requested") and data_model.get("timeline"):
            tl = data_model["timeline"]
            tl_title = str(tl.get("title") or "Time-Series Trend").replace('"', "'")
            tl_unit = str(tl.get("unit") or "").replace('"', "'")
            max_idx = max(1, int(tl.get("frameCount", 2)) - 1)
            bottom_cards.append(
                f'''Card(Column([
  Row([Text("{tl_title}", variant="h4"), Badge("{tl.get('frameCount', 0)} frames", tone="sky")]),
  SparkChart(title="{tl_title}", dataPath="/timeline", unit="{tl_unit}", bindTimeline=true),
  Slider(label="Timeline Frame", min=0, max={max_idx}, value=0),
  Row([
    Button(Text("Play / Pause"), action=Event("timeline_toggle_play")),
    ChoicePicker(label="Speed", options=[{{"label":"0.5x","value":"1800"}},{{"label":"1x","value":"900"}},{{"label":"2x","value":"450"}}], value=["900"], variant="mutuallyExclusive")
  ])
]))'''
            )

        res_j = evidence.get("result_json") or {}
        caveat = str(res_j.get("caveats") or res_j.get("limitations") or res_j.get("methodology") or f"Grid CRS {crs} at {px} resolution.").replace('"', "'").replace("\n", " ")[:220]
        bottom_cards.append(
            f'''Card(Column([
  Row([Text("Explainable AI & Inspection", variant="h4"), Badge("{crs}", tone="teal")]),
  Callout(title="Scientific Context", text="{caveat}", tone="info"),
  Row([
    Button(Text("Explain Pixel"), action=Event("toggle_explain")),
    Button(Text("Highlight Gaps"), action=Event("toggle_nodata")),
    Button(Text("Ask AI"), action=Event("ask_ai", {{"prompt": "Summarize key spatial findings for {title}"}}))
  ])
]))'''
        )

        if data_model.get("vectors") and len(bottom_cards) < 2:
            bottom_cards.append(
                '''Card(Column([
  Row([Text("Vector Overlays", variant="h4"), Badge("GeoJSON", tone="sky")]),
  BarList(dataPath="/vectors", interactiveAction="toggle_vector", searchable=false, maxVisible=6)
]))'''
            )
        elif data_model.get("transitions") and len(bottom_cards) < 2:
            bottom_cards.append(
                '''Card(Column([
  Row([Text("Surface Transitions", variant="h4"), Badge("Change", tone="amber")]),
  BarList(dataPath="/transitions", interactiveAction="none", searchable=false, maxVisible=6)
]))'''
            )

        cols = 2 if len(bottom_cards) >= 2 else 1
        return f"root = Grid(columns={cols}, children=[\n" + ",\n".join(bottom_cards) + "\n])"

    # globe_right
    right_cards: List[str] = []
    if not rm.get("is_rgb"):
        p2_f = float(p2)
        p98_f = float(p98) if float(p98) > float(p2) else float(p2) + 1.0
        rmin_f = float(rm.get("min") if isinstance(rm.get("min"), (int, float)) else p2_f)
        rmax_f = float(rm.get("max") if isinstance(rm.get("max"), (int, float)) else p98_f)
        if rmax_f <= rmin_f:
            rmax_f = rmin_f + 1.0
        right_cards.append(
            f'''Card(Column([
  Row([Text("Appearance & Contrast", variant="h4"), Badge("{default_cmap}", tone="sky")]),
  ChoicePicker(label="Color Palette", options=[
    {{"label":"Viridis","value":"viridis"}},
    {{"label":"Blues (Water)","value":"Blues"}},
    {{"label":"Greens (Veg)","value":"Greens"}},
    {{"label":"Terrain","value":"terrain"}},
    {{"label":"Plasma","value":"plasma"}},
    {{"label":"Inferno","value":"inferno"}},
    {{"label":"Spectral","value":"Spectral"}},
    {{"label":"Grayscale","value":"grayscale"}}
  ], value=["{default_cmap}"], variant="mutuallyExclusive"),
  Slider(label="Stretch Min", min={rmin_f:.4f}, max={rmax_f:.4f}, value={p2_f:.4f}),
  Slider(label="Stretch Max", min={rmin_f:.4f}, max={rmax_f:.4f}, value={p98_f:.4f})
]))'''
        )
    if data_model.get("vectors"):
        right_cards.append(
            '''Card(Column([
  Row([Text("Vector Layers", variant="h4"), Badge("Toggle", tone="teal")]),
  BarList(dataPath="/vectors", interactiveAction="toggle_vector", searchable=false, maxVisible=6)
]))'''
        )
    if not right_cards:
        right_cards.append(
            f'''Card(Column([
  Row([Text("Layer Inspection", variant="h4"), Badge("{px}", tone="sky")]),
  Button(Text("Explain Pixel"), action=Event("toggle_explain"))
]))'''
        )
    return "root = Column([\n" + ",\n".join(right_cards) + "\n])"


def _extract_zone_blocks(raw_text: str) -> Dict[str, str]:
    """Parse `<a2ui surface="zone_id">...</a2ui>` blocks from LLM or agent output."""
    blocks: Dict[str, str] = {}
    pattern = re.compile(
        r'<a2ui\s+[^>]*surface\s*=\s*["\']?(globe_left|globe_bottom|globe_right)["\']?[^>]*>(.*?)</a2ui>',
        re.IGNORECASE | re.DOTALL,
    )
    for m in pattern.finditer(raw_text or ""):
        zone = m.group(1).lower()
        body = m.group(2).strip()
        if body:
            blocks[zone] = body
    return blocks


def _invoke_fast_llm(system_prompt: str, user_prompt: str) -> str:
    """Call GeoLLM's fast LLM (`harness.chat._groq` with OpenRouter fallback)."""
    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]
    try:
        from harness.chat import _groq
        resp = _groq(messages)
        if resp and "<a2ui" in resp:
            return resp
    except Exception:
        pass
    try:
        import llm
        resp = llm.chat(messages)
        if isinstance(resp, str) and "<a2ui" in resp:
            return resp
    except Exception:
        pass
    return ""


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
) -> Dict[str, Any]:
    """
    Generate official A2UI v0.9 wire messages for all 3 perimeter surfaces
    (`globe_left`, `globe_bottom`, `globe_right`) plus the live AG-UI `data_model`.
    """
    ts_requested = user_requested_time_series(user_question, conv_turns)
    mtime = int(raster_file.stat().st_mtime) if raster_file.exists() else 0
    vw_bucket = "wide" if vw >= 1600 else ("std" if vw >= 1200 else "compact")
    cache_key = (task_id, rel_path, mtime, band, vw_bucket, ts_requested)

    if not force_refresh and cache_key in _HUD_CACHE:
        cached = _HUD_CACHE[cache_key]
        return cached

    t0 = time.time()
    data_model, evidence, ts_requested = collect_workspace_evidence(
        task_id=task_id,
        run_dir=run_dir,
        raster_file=raster_file,
        rel_path=rel_path,
        stats_data=stats_data,
        band=band,
        user_question=user_question,
        conv_turns=conv_turns,
    )

    outputs_dir = _find_outputs_dir(run_dir, raster_file)
    source = "llm"
    zone_blocks: Dict[str, str] = {}

    # 1. Check if the Pi coding agent authored an explicit A2UI HUD via the a2ui_hud skill
    agent_hud_file = outputs_dir / "ui_hud.a2ui"
    if agent_hud_file.exists():
        try:
            raw_agent = agent_hud_file.read_text(encoding="utf-8", errors="ignore")
            zone_blocks = _extract_zone_blocks(raw_agent)
            if zone_blocks:
                source = "coding_agent_skill"
        except Exception:
            zone_blocks = {}

    # 2. Otherwise, dynamically generate Express DSL via our fast LLM
    if not zone_blocks:
        sys_prompt = _build_llm_system_prompt()
        user_prompt = (
            f"Viewport: {vw}x{vh} ({vw_bucket}).\n"
            f"Compose the 3 A2UI surfaces (globe_left, globe_bottom, globe_right) for this geospatial workspace.\n"
            f"Remember: timeline_requested={json.dumps(ts_requested)}.\n"
            f"Workspace Evidence JSON:\n```json\n{json.dumps(evidence, indent=2, default=str)[:5500]}\n```"
        )
        raw_llm = _invoke_fast_llm(sys_prompt, user_prompt)
        zone_blocks = _extract_zone_blocks(raw_llm)

    # 3. Compile each zone through official `a2ui-agent-sdk` ExpressParser (with 1-shot LLM self-repair)
    all_wire_messages: List[Dict[str, Any]] = []
    compiled_zones: List[str] = []
    fallback_zones: List[str] = []
    zone_errors: Dict[str, str] = {}
    zone_compiled_msgs: Dict[str, List[Dict[str, Any]]] = {}

    for zone_id in _ZONE_IDS:
        body = zone_blocks.get(zone_id)
        if body:
            try:
                msgs = _compile_zone_express(zone_id, body)
                if msgs:
                    zone_compiled_msgs[zone_id] = msgs
                    compiled_zones.append(zone_id)
            except Exception as e:
                zone_errors[zone_id] = str(e)
                print(f"[A2UI Engine] Express compile error in {zone_id}: {e}")

    # 1-shot LLM self-repair for any zone that failed Express validation
    if zone_errors and source == "llm":
        repair_prompt = (
            "Fix the A2UI Express DSL syntax/validation errors below and return ONLY the corrected "
            "<a2ui surface=\"...\">...</a2ui> block(s). Remember: NO '+' concatenation, NO Template(...), "
            "NO action= on Slider or ChoicePicker, and ONLY double-quoted strings.\n\n"
        )
        for zid, err in zone_errors.items():
            repair_prompt += f"Zone `{zid}` error:\n{err}\nOriginal DSL:\n<a2ui surface=\"{zid}\">\n{zone_blocks.get(zid, '')}\n</a2ui>\n\n"
        repaired_raw = _invoke_fast_llm(_build_llm_system_prompt(), repair_prompt)
        repaired_blocks = _extract_zone_blocks(repaired_raw)
        for zid, fixed_body in repaired_blocks.items():
            if zid in zone_errors:
                try:
                    msgs = _compile_zone_express(zid, fixed_body)
                    if msgs:
                        zone_compiled_msgs[zid] = msgs
                        compiled_zones.append(zid)
                        print(f"[A2UI Engine] Self-repaired {zid} cleanly!")
                except Exception as e_rep:
                    print(f"[A2UI Engine] Repair failed for {zid}: {e_rep}")

    for zone_id in _ZONE_IDS:
        zone_msgs = zone_compiled_msgs.get(zone_id) or []
        if not zone_msgs:
            # Fallback still compiled via official ExpressParser
            fb_body = _build_express_fallback_for_zone(zone_id, data_model, evidence)
            try:
                zone_msgs = _compile_zone_express(zone_id, fb_body)
                fallback_zones.append(zone_id)
            except Exception as e2:
                print(f"[A2UI Engine] Fallback compile error in {zone_id}: {e2}")
                zone_msgs = []

        if zone_msgs:
            # Attach official updateDataModel message for this surface so A2UI bindings resolve
            zone_msgs.append({
                "version": "v0.9",
                "updateDataModel": {
                    "surfaceId": zone_id,
                    "path": "/",
                    "value": data_model,
                },
            })
            all_wire_messages.extend(zone_msgs)

    result = {
        "ok": True,
        "catalogId": GEOLLM_CATALOG_ID,
        "wire_messages": all_wire_messages,
        "data_model": data_model,
        "meta": {
            "source": source if compiled_zones else "express_fallback",
            "compiled_zones": compiled_zones,
            "fallback_zones": fallback_zones,
            "timeline_requested": ts_requested,
            "elapsed_ms": int((time.time() - t0) * 1000),
            "raster_title": data_model["raster"]["title"],
            "file_name": data_model["raster"]["file_name"],
        },
    }

    if len(_HUD_CACHE) >= _MAX_CACHE_ENTRIES:
        _HUD_CACHE.pop(next(iter(_HUD_CACHE)))
    _HUD_CACHE[cache_key] = result
    return result
