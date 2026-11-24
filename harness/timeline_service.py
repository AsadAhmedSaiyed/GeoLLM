"""
Unified Timeline Enrichment & Synthesis Service for GeoLLM.

Single source of truth used by BOTH `GET /api/runs/{task_id}/timeline.json`
and `harness/evidence_collector.py` / `harness/a2ui_engine.py`:
1. Enriches `timeline.json` frames with matched georeferenced `.tif` paths
   (`raster_path`), `png_url`, exact 4-corner WGS84 `coordinates` (`[TL, TR, BR, BL]`),
   and `bbox`.
2. Synthesizes a frame sequence dynamically from multi-date GeoTIFF series +
   optional sibling CSV metrics when `timeline.json` is absent.
3. Computes bounded temporal summary statistics (`frame_count`, `start_date`,
   `end_date`, `first_value`, `last_value`, `net_delta`, `pct_change`,
   `georeferenced_frame_count`).
"""

from __future__ import annotations

import csv
import json
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


def _natural_key(path_obj: Path) -> List[Any]:
    return [int(part) if part.isdigit() else part.lower() for part in re.split(r"(\d+)", path_obj.stem)]


def _is_summary_or_change_stem(stem: str) -> bool:
    low = stem.lower()
    return any(tok in low for tok in ("change", "diff", "transition", "trend", "loss", "gain", "endpoint", "summary"))


def _is_rgb_group(grp: List[Path]) -> bool:
    if not grp:
        return False
    s = grp[0].stem.lower()
    return any(k in s for k in ("rgb", "truecolor", "true_color", "natural_color"))


def _project_wgs84_footprint(tif_path: Path) -> Tuple[Optional[List[float]], Optional[List[List[float]]]]:
    """Return `(bbox, coordinates_4corners)` in EPSG:4326 for a GeoTIFF."""
    try:
        import rasterio
        from rasterio.warp import transform, transform_bounds

        with rasterio.open(tif_path) as src:
            if not src.crs:
                return None, None
            b = src.bounds
            wb = transform_bounds(src.crs, "EPSG:4326", *b)
            lons, lats = transform(
                src.crs,
                "EPSG:4326",
                [b.left, b.right, b.right, b.left],
                [b.top, b.top, b.bottom, b.bottom],
            )
        bbox = [float(wb[0]), float(wb[1]), float(wb[2]), float(wb[3])]
        coords = [
            [float(lons[0]), float(lats[0])],  # top-left
            [float(lons[1]), float(lats[1])],  # top-right
            [float(lons[2]), float(lats[2])],  # bottom-right
            [float(lons[3]), float(lats[3])],  # bottom-left
        ]
        return bbox, coords
    except Exception:
        return None, None


def _attach_temporal_summary(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Attach standardized labels, numeric values, and summary temporal stats."""
    frames = payload.get("frames") or []
    labels: List[str] = []
    values: List[float] = []
    numeric_vals: List[float] = []
    geo_count = 0

    for idx, fr in enumerate(frames):
        if not isinstance(fr, dict):
            continue
        raw_dt = str(fr.get("date") or fr.get("year") or "").strip()
        clean_dt = raw_dt.split("T")[0].split(" ")[0] if raw_dt else f"F{idx + 1}"
        labels.append(clean_dt)
        v = fr.get("value")
        if isinstance(v, (int, float)):
            fv = float(v)
            values.append(fv)
            numeric_vals.append(fv)
        else:
            values.append(0.0)
        if fr.get("raster_path"):
            geo_count += 1

    payload["labels"] = labels
    payload["values"] = values
    payload["frameCount"] = len(frames)
    payload["georeferenced_frame_count"] = geo_count
    payload["has_numeric_series"] = len(numeric_vals) >= 2

    if labels:
        payload["start_date"] = labels[0]
        payload["end_date"] = labels[-1]
    if len(numeric_vals) >= 2:
        first_v = numeric_vals[0]
        last_v = numeric_vals[-1]
        delta = last_v - first_v
        pct = (delta / abs(first_v) * 100.0) if abs(first_v) > 1e-9 else None
        payload["temporal_stats"] = {
            "first_value": round(first_v, 3),
            "last_value": round(last_v, 3),
            "min_value": round(min(numeric_vals), 3),
            "max_value": round(max(numeric_vals), 3),
            "net_delta": round(delta, 3),
            "pct_change": round(pct, 2) if pct is not None else None,
        }
    return payload


def load_enriched_timeline(task_id: str, run_dir: Path) -> Optional[Dict[str, Any]]:
    """
    Load and enrich `timeline.json` (or synthesize from multi-date GeoTIFFs + CSV)
    for `run_dir`. Returns `None` if fewer than 2 temporal frames exist.
    """
    if not run_dir or not run_dir.exists():
        return None

    cwd = Path.cwd()
    cands = sorted(run_dir.rglob("timeline.json"), key=lambda x: str(x), reverse=True)
    if not cands:
        cands = sorted(run_dir.rglob("*timeline*.json"), key=lambda x: str(x), reverse=True)

    # 1. Explicit timeline.json enrichment
    if cands and cands[0].is_file():
        try:
            chosen_tl = cands[0]
            data: Dict[str, Any] = json.loads(chosen_tl.read_text(encoding="utf-8", errors="ignore"))
            raw_frames = data.get("frames") or []
            if len(raw_frames) >= 2:
                timeline_dir = chosen_tl.parent
                try:
                    rel_base = timeline_dir.relative_to(cwd).as_posix()
                except ValueError:
                    parts = timeline_dir.parts
                    idx = parts.index("runs") if "runs" in parts else 0
                    rel_base = "/".join(parts[idx:])

                gif_cands = sorted(timeline_dir.glob("*.gif")) or sorted(
                    run_dir.rglob("*.gif"), key=lambda x: str(x), reverse=True
                )
                gif_stem = gif_cands[0].stem if gif_cands else "animation"
                if gif_cands:
                    try:
                        gif_rel = "/" + gif_cands[0].relative_to(cwd).as_posix()
                    except ValueError:
                        parts = gif_cands[0].parts
                        idx = parts.index("runs") if "runs" in parts else 0
                        gif_rel = "/" + "/".join(parts[idx:])
                    try:
                        gif_rel = f"{gif_rel}?v={int(gif_cands[0].stat().st_mtime_ns)}"
                    except Exception:
                        pass
                    data["gif_url"] = gif_rel

                all_tifs = sorted(timeline_dir.glob("*.tif")) + sorted(timeline_dir.glob("*.tiff"))
                n_frames = len(raw_frames)

                template_groups: Dict[str, List[Path]] = {}
                for tf in all_tifs:
                    if _is_summary_or_change_stem(tf.stem):
                        continue
                    tmpl = re.sub(r"\d+", "#", tf.stem.lower())
                    if "#" in tmpl:
                        template_groups.setdefault(tmpl, []).append(tf)

                best_series: List[Path] = []
                if template_groups:
                    ranked_groups = sorted(
                        template_groups.values(),
                        key=lambda grp: (
                            0 if len(grp) == n_frames else 1,
                            0 if _is_rgb_group(grp) else 1,
                            abs(len(grp) - n_frames),
                            -len(grp),
                        ),
                    )
                    if ranked_groups and len(ranked_groups[0]) >= 2:
                        best_series = sorted(ranked_groups[0], key=_natural_key)

                candidate_pool = best_series if best_series else [
                    tf for tf in all_tifs if not _is_summary_or_change_stem(tf.stem)
                ]

                def _match_tif_for_frame(fr_obj: Dict[str, Any], fr_idx: int) -> Optional[Path]:
                    if not candidate_pool:
                        return None
                    raw_date = str(fr_obj.get("date") or fr_obj.get("year") or "").strip()
                    raw_file = Path(str(fr_obj.get("file") or "")).stem
                    raw_label = str(fr_obj.get("label") or "")

                    tokens: List[Tuple[str, int]] = []
                    date_part = raw_date.split("T")[0].split(" ")[0]
                    if date_part:
                        tokens.append((date_part, 100))
                        compact = re.sub(r"[^0-9]", "", date_part)
                        if len(compact) >= 6:
                            tokens.append((compact, 95))
                        parts_dt = [pt for pt in re.split(r"[^0-9A-Za-z]+", date_part) if pt]
                        if len(parts_dt) >= 2:
                            tokens.append((f"{parts_dt[0]}-{parts_dt[1]}", 80))
                            tokens.append((f"{parts_dt[0]}_{parts_dt[1]}", 80))
                            tokens.append((f"{parts_dt[0]}{parts_dt[1]}", 75))
                        if parts_dt and len(parts_dt[0]) == 4 and parts_dt[0].isdigit():
                            tokens.append((parts_dt[0], 60))

                    for src_txt, base_w in ((raw_file, 55), (raw_label, 40)):
                        for m in re.findall(r"\d{4}[-_]\d{2}[-_]\d{2}|\d{4}[-_]\d{2}|\d{4}", src_txt):
                            tokens.append((m, base_w + len(m)))

                    best_tf: Optional[Path] = None
                    best_score = 0
                    for tf in candidate_pool:
                        name_l = tf.stem.lower()
                        years_in_name = set(re.findall(r"(?:19|20)\d{2}", name_l))
                        score = 0
                        for tok, w in tokens:
                            tok_l = tok.lower()
                            if tok_l and re.search(rf"(?<![0-9]){re.escape(tok_l)}(?![0-9])", name_l):
                                score = max(score, w)
                        if len(years_in_name) >= 2:
                            score -= 40
                        if score > best_score:
                            best_score = score
                            best_tf = tf

                    if best_tf is not None:
                        return best_tf
                    if best_series and len(best_series) == n_frames and 0 <= fr_idx < len(best_series):
                        return best_series[fr_idx]
                    return None

                normalized_frames: List[Dict[str, Any]] = []
                dates = data.get("dates", [])
                series_values = data.get("series_values", [])
                first_matched_tif: Optional[Path] = None

                for i, frame in enumerate(raw_frames):
                    if isinstance(frame, str):
                        fname = Path(frame).name
                        frame_obj: Dict[str, Any] = {
                            "index": i,
                            "file": fname,
                            "date": dates[i] if i < len(dates) else None,
                            "value": series_values[i] if i < len(series_values) else None,
                            "label": f"{dates[i] if i < len(dates) else fname}: {series_values[i] if i < len(series_values) else ''}".strip(),
                        }
                    elif isinstance(frame, dict):
                        frame_obj = dict(frame)
                        fname = str(frame_obj.get("file") or "")
                    else:
                        continue

                    if not fname:
                        frame_date = str(frame_obj.get("date") or frame_obj.get("year") or "")[:10]
                        matched_png = None
                        if frame_date:
                            date_candidates = [f.name for f in timeline_dir.glob("*.png") if frame_date in f.name]
                            if date_candidates:
                                matched_png = date_candidates[0]
                        if not matched_png and gif_cands:
                            matched_png = f"{gif_stem}_frame_{i}.png"
                        fname = matched_png or f"frame_{i}.png"
                        frame_obj["file"] = fname

                    frame_fname = Path(fname).name if fname else ""
                    if frame_fname and (timeline_dir / frame_fname).exists():
                        try:
                            mtime_ns = int((timeline_dir / frame_fname).stat().st_mtime_ns)
                            frame_obj["png_url"] = f"/{rel_base}/{frame_fname}?v={mtime_ns}"
                        except Exception:
                            frame_obj["png_url"] = f"/{rel_base}/{frame_fname}"
                    elif frame_fname:
                        frame_obj["png_url"] = f"/api/tasks/{task_id}/artifacts/{frame_fname}"

                    if not frame_obj.get("raster_path"):
                        matched_tif = _match_tif_for_frame(frame_obj, i)
                        if matched_tif is not None:
                            if first_matched_tif is None:
                                first_matched_tif = matched_tif
                            try:
                                tif_rel = matched_tif.relative_to(cwd).as_posix()
                            except ValueError:
                                tif_rel = str(matched_tif)
                            frame_obj["raster_path"] = tif_rel
                    normalized_frames.append(frame_obj)

                data["frames"] = normalized_frames

                # Project exact 4-corner WGS84 coordinates & bbox from matched series GeoTIFF (preferred) or workspace GeoTIFF
                ref_tif = first_matched_tif
                if ref_tif is None:
                    ref_list = sorted(timeline_dir.glob("*.tif")) or sorted(run_dir.rglob("*.tif"))
                    ref_tif = ref_list[0] if ref_list else None
                if ref_tif is not None and (not data.get("coordinates") or not data.get("bbox")):
                    bbox, coords = _project_wgs84_footprint(ref_tif)
                    if bbox and coords:
                        data["bbox"] = bbox
                        data["coordinates"] = coords

                data["title"] = data.get("title") or data.get("metric_name") or "Temporal Series"
                data["unit"] = data.get("unit") or ""
                return _attach_temporal_summary(data)
        except Exception:
            pass

    # 2. Dynamic synthesis from multi-date GeoTIFF series + optional CSV metrics
    out_dirs = [run_dir / "outputs", run_dir / "scratch" / "outputs"]
    for ad in sorted(run_dir.glob("attempt_*"), reverse=True):
        out_dirs.insert(1, ad / "outputs")

    for out_dir in out_dirs:
        if not out_dir.is_dir():
            continue
        tifs = sorted(out_dir.glob("*.tif")) + sorted(out_dir.glob("*.tiff"))
        groups: Dict[str, List[Path]] = {}
        for tf in tifs:
            if _is_summary_or_change_stem(tf.stem):
                continue
            tmpl = re.sub(r"\d+", "#", tf.stem.lower())
            if "#" in tmpl:
                groups.setdefault(tmpl, []).append(tf)

        series_lists = [g for g in groups.values() if len(g) >= 2]
        if not series_lists:
            continue

        best_grp = sorted(
            series_lists,
            key=lambda g: (0 if _is_rgb_group(g) else 1, -len(g)),
        )[0]
        series_tifs = sorted(best_grp, key=_natural_key)

        csv_values: Dict[str, float] = {}
        metric_name = ""
        unit = ""
        for csv_path in sorted(out_dir.glob("*.csv")):
            try:
                with csv_path.open("r", encoding="utf-8", errors="ignore") as cf:
                    rows = list(csv.DictReader(cf))
                if not rows or not rows[0]:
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
                    if "km2" in vl or "km²" in vl:
                        unit = "km²"
                    elif "_ha" in vl or "hectare" in vl:
                        unit = "ha"
                    elif "pct" in vl or "percent" in vl:
                        unit = "%"
                    elif "_m" in vl:
                        unit = "m"
                    clean_name = re.sub(r"_(km2|ha|pct|m2|m)$", "", val_col, flags=re.I).replace("_", " ").strip()
                    metric_name = clean_name.capitalize() if clean_name else val_col
                    if csv_values:
                        break
            except Exception:
                continue

        frames_out: List[Dict[str, Any]] = []
        for idx_f, tf in enumerate(series_tifs):
            m_dt = re.search(r"(\d{4}[-_]\d{2}[-_]\d{2}|\d{4}[-_]\d{2}|\d{4})", tf.stem)
            dt_str = m_dt.group(1).replace("_", "-") if m_dt else f"Frame {idx_f + 1}"
            val = csv_values.get(dt_str)
            if val is None:
                val = next((v for k, v in csv_values.items() if dt_str and (dt_str in k or k in dt_str)), None)
            try:
                tif_rel = tf.relative_to(cwd).as_posix()
            except ValueError:
                tif_rel = str(tf)
            frames_out.append({
                "index": idx_f,
                "date": dt_str,
                "label": f"{dt_str}: {val:.2f} {unit}".strip() if val is not None else dt_str,
                "value": val,
                "raster_path": tif_rel,
            })

        synth: Dict[str, Any] = {
            "title": metric_name or series_tifs[0].stem.replace("_", " ").title(),
            "metric_name": metric_name or "Temporal Trend",
            "unit": unit,
            "frames": frames_out,
            "synthesized": True,
        }
        bbox, coords = _project_wgs84_footprint(series_tifs[0])
        if bbox and coords:
            synth["bbox"] = bbox
            synth["coordinates"] = coords
        return _attach_temporal_summary(synth)

    return None
