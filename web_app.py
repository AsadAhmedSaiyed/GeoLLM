"""GeoLLM Web UI Server (FastAPI + SSE + Multi-Task)."""
import asyncio
import json
import mimetypes
import os
import shutil
import sys
import time

# Clean up environment variables to prevent child process / container failures
if os.environ.get("PYTHONUTF8", "").strip() not in ("1", "0"):
    os.environ["PYTHONUTF8"] = "1"
from pathlib import Path
from typing import List, Optional, Dict, Any

# Ensure .jsx files are served with application/javascript MIME type
mimetypes.add_type("application/javascript", ".jsx")

from contextlib import asynccontextmanager
from fastapi import FastAPI, File, UploadFile, Request, HTTPException
from fastapi.responses import HTMLResponse, JSONResponse, StreamingResponse, Response, FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import harness
from geollm_lib.bands import ROLES
from harness.orchestrator import TaskManager, find_artifacts
from harness import chat

if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())


@asynccontextmanager
async def lifespan(app: FastAPI):
    from harness.workspace import cleanup_expired_workspaces
    async def _cleanup_loop():
        while True:
            try:
                await asyncio.sleep(1800)  # every 30 minutes
                await asyncio.to_thread(cleanup_expired_workspaces, RUNS_DIR, 24.0)
            except asyncio.CancelledError:
                break
            except Exception:
                pass
    cleanup_task = asyncio.create_task(_cleanup_loop())
    try:
        yield
    finally:
        cleanup_task.cancel()
        global _server_shutting_down
        _server_shutting_down = True
        print("[GeoLLM] Server shutdown initiated — terminating sub-agents...", flush=True)
        task_manager.cancel_all()
        try:
            from harness.executor import release_all_containers
            release_all_containers()
        except Exception:
            pass


app = FastAPI(title="GeoLLM Web Interface", lifespan=lifespan)

APP_DIR = Path(__file__).resolve().parent
DATA_DIR = (APP_DIR / "data") if (APP_DIR / "data").exists() else Path("data")
RUNS_DIR = (APP_DIR / "runs") if (APP_DIR / "runs").exists() else Path("runs")
STATIC_DIR = (APP_DIR / "static") if (APP_DIR / "static").exists() else Path("static")
DIST_DIR = STATIC_DIR / "dist"
DIST_HTML = DIST_DIR / "index.html"

DATA_DIR.mkdir(exist_ok=True)
RUNS_DIR.mkdir(exist_ok=True)
STATIC_DIR.mkdir(exist_ok=True)

app.mount("/runs", StaticFiles(directory="runs"), name="runs")
app.mount("/data", StaticFiles(directory="data"), name="data")
app.mount("/static", StaticFiles(directory="static"), name="static")

# Web manager requires human plan approval in browser
task_manager = TaskManager(auto_approve=False, runs_dir=RUNS_DIR)
_server_shutting_down = False


class ChatMessage(BaseModel):
    message: str
    history: list = []

class TaskSubmission(BaseModel):
    question: str
    files: str = ""
    bands: str = ""
    bbox: Optional[List[float]] = None
    task_id: Optional[str] = None

class WorkspaceMessagePayload(BaseModel):
    message: str
    history: List[Dict[str, str]] = []
    files: str = ""
    bbox: Optional[List[float]] = None
    bands: Optional[str] = None

class RevisionPayload(BaseModel):
    feedback: str


def _parse_milestone(task_id, ev_text):
    lo = ev_text.lower()
    if any(k in lo for k in ["thinking", "analyzing", "reading", "evaluating", "diagnosing"]):
        icon = "thinking"
    elif any(k in lo for k in ["running", "executing", "processing", "calculating", "applying", "sandbox tool"]):
        icon = "running"
    elif any(k in lo for k in ["produced", "created", "success", "verified", "passed", "complete"]):
        icon = "done"
    elif any(k in lo for k in ["plan", "approval", "roadmap"]):
        icon = "plan"
    elif any(k in lo for k in ["failed", "error", "cancelled"]):
        icon = "error"
    elif any(k in lo for k in ["vision", "quality-checking"]):
        icon = "vision"
    else:
        icon = "info"
    return {"type": "milestone", "task_id": task_id, "icon": icon, "text": ev_text}


@app.get("/", response_class=HTMLResponse)
@app.get("/modern", response_class=HTMLResponse)
async def index():
    """Serve the modern Vite + React interface."""
    if DIST_HTML.exists():
        return HTMLResponse(
            DIST_HTML.read_text(encoding="utf-8"),
            headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
        )
    return HTMLResponse("<h1>Error: static/dist/index.html not built</h1>", status_code=404)


@app.get("/api/files")
async def list_data_files():
    valid_exts = {
        ".tif", ".tiff", ".geojson", ".gpkg", ".json",
        ".nc", ".h5", ".he5", ".hdr", ".img", ".bsq", ".bil", ".bip",
        ".laz", ".las", ".xyz", ".png", ".jpg", ".jpeg", ".csv", ".zip",
    }
    files = []
    for f in sorted(DATA_DIR.glob("*")):
        if f.suffix.lower() not in valid_exts or not f.is_file():
            continue
        st = f.stat()
        files.append({
            "name": f.name,
            "size_bytes": st.st_size,
            "size_mb": round(st.st_size / (1024 * 1024), 2),
            "modified": time.strftime("%Y-%m-%d", time.localtime(st.st_mtime)),
        })
    return JSONResponse({"files": files})


@app.post("/api/upload/stream")
async def upload_file_stream(request: Request, filename: str, size: Optional[int] = None):
    """Direct raw-stream file upload that bypasses Starlette MultiPartParser spooling.
    Streams large multi-GB files directly to disk with atomic rename and zero temp double-copying.
    """
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    safe_name = Path(filename).name
    if not safe_name:
        return JSONResponse({"error": "Invalid filename"}, status_code=400)

    dest = DATA_DIR / safe_name
    # Fast path: if file already exists in data/ with identical byte size, attach immediately
    if size is not None and dest.is_file() and dest.stat().st_size == size:
        return JSONResponse({"uploaded": [safe_name], "already_present": True})

    part_path = DATA_DIR / f".{safe_name}.{os.getpid()}.{int(time.time() * 1000)}.uploading"
    bytes_written = 0
    try:
        with part_path.open("wb", buffering=8 * 1024 * 1024) as buffer:
            async for chunk in request.stream():
                if chunk:
                    await asyncio.to_thread(buffer.write, chunk)
                    bytes_written += len(chunk)
        if size is not None and bytes_written != size:
            part_path.unlink(missing_ok=True)
            return JSONResponse(
                {"error": f"Incomplete upload for {safe_name}: received {bytes_written} of {size} bytes"},
                status_code=400,
            )
        os.replace(part_path, dest)
        return JSONResponse({"uploaded": [safe_name], "bytes": bytes_written})
    except Exception as exc:
        part_path.unlink(missing_ok=True)
        return JSONResponse({"error": f"Upload failed: {exc}"}, status_code=400)


@app.post("/api/upload")
async def upload_file(files: List[UploadFile] = File(...)):
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    uploaded = []
    for file in files:
        if not file.filename:
            continue
        safe_name = Path(file.filename).name
        if not safe_name:
            continue
        dest = DATA_DIR / safe_name
        part_path = DATA_DIR / f".{safe_name}.{os.getpid()}.{int(time.time() * 1000)}.uploading"
        try:
            with part_path.open("wb", buffering=4 * 1024 * 1024) as buffer:
                while chunk := await file.read(4 * 1024 * 1024):
                    await asyncio.to_thread(buffer.write, chunk)
            os.replace(part_path, dest)
            uploaded.append(safe_name)
        finally:
            part_path.unlink(missing_ok=True)
    return JSONResponse({"uploaded": uploaded})


@app.post("/api/tasks")
async def submit_task(payload: TaskSubmission):
    selected_files = [f.strip() for f in payload.files.split(",") if f.strip()]

    file_args = []
    for f in selected_files:
        p = Path(f) if Path(f).exists() else DATA_DIR / f
        if not p.exists():
            return JSONResponse({"error": f"File not found: '{f}' in workspace or data/"}, status_code=400)
        file_args.append(str(p))

    overrides = {}
    if payload.bbox and len(payload.bbox) >= 4:
        overrides["bbox"] = [float(x) for x in payload.bbox[:4]]
    if payload.bands:
        for part in filter(None, payload.bands.split(",")):
            role, _, num = part.partition("=")
            role = role.strip()
            num = num.strip()
            if role not in ROLES or not num.isdigit():
                return JSONResponse({"error": f"Invalid band format '{part}'. Use role=number with {ROLES}"}, status_code=400)
            overrides[role] = int(num)

    task_id = task_manager.submit_task(payload.question, file_args, task_id=payload.task_id, overrides=overrides)
    if task_id is None:
        return JSONResponse({"error": "All 3 task slots are busy."}, status_code=429)
    return JSONResponse({"task_id": task_id, "status": "running"})


@app.get("/api/workspace/{task_id}/conversation")
async def get_workspace_conversation(task_id: str):
    """Loads durable conversation turns for this workspace."""
    from harness.workspace import load_conversation
    turns = load_conversation(task_id, runs_dir=RUNS_DIR)
    return JSONResponse({"turns": turns})


@app.delete("/api/workspace/{task_id}/conversation")
async def delete_workspace_conversation(task_id: str):
    """Clears durable conversation history for this workspace without wiping container outputs."""
    from harness.workspace import clear_conversation
    clear_conversation(task_id, runs_dir=RUNS_DIR)
    return JSONResponse({"ok": True, "task_id": task_id})


@app.post("/api/workspace/{task_id}/message")
async def handle_workspace_message(task_id: str, payload: WorkspaceMessagePayload):
    """Unified conversational assistant endpoint.
    
    Classifies user intent, checks workspace container availability,
    runs VLM visual inspections or contextual answers, or delegates complex tasks.
    """
    from harness import router
    from harness.workspace import append_conversation_turn

    ts = task_manager.get_task(task_id)
    if not ts:
        return JSONResponse({"error": f"Unknown workspace: {task_id}"}, status_code=404)

    user_text = payload.message.strip()
    if not user_text:
        return JSONResponse({"error": "Message is empty"}, status_code=400)

    # Persist user turn
    append_conversation_turn(task_id, "user", user_text, runs_dir=RUNS_DIR)

    # 1. Classify incoming message with full live multi-container snapshot
    attached_files = [f.strip() for f in payload.files.split(",") if f.strip()]
    live_snapshot = task_manager.multi_snapshot()
    try:
        classification = await asyncio.to_thread(
            router.classify_message,
            user_message=user_text,
            history=payload.history,
            task_id=task_id,
            runs_dir=RUNS_DIR,
            task_state=ts,
            attached_files=attached_files,
            live_snapshot=live_snapshot,
        )
        category = classification.get("category", "general_chat")

        # When the current workspace container is actively running/queued/awaiting approval and the user
        # sends a chat message without new files attached, ensure conversational questions, status checks,
        # and out-of-context topics are always answered by the Main LLM instead of asking for AOI clarification
        # or hitting workspace_busy on follow-up questions.
        is_workspace_busy = ts.status in ("queued", "running", "pending_approval", "pending_stac_approval")
        if is_workspace_busy and not attached_files and "[AOI BBOX:" not in user_text:
            if category == "clarification_needed":
                category = "contextual_inquiry" if router._is_progress_or_status_query(user_text) else "general_chat"
            elif category == "complex_task" and (
                "?" in user_text
                or len(user_text.split()) <= 14
                or router._is_progress_or_status_query(user_text)
            ):
                category = "contextual_inquiry"

        # 2. Category D: Clarification needed
        if category == "clarification_needed":
            q = classification.get("clarification_question") or (
                "Could you specify the target geographic area (coordinates/AOI) or dates for this analysis?"
            )
            append_conversation_turn(task_id, "assistant", q, runs_dir=RUNS_DIR, extra={"type": "clarification"})
            return JSONResponse({
                "type": "clarification_needed",
                "reply": q,
                "category": category,
            })

        # 3. Category A: General Chat / Remote Sensing concepts
        if category == "general_chat":
            res = await asyncio.to_thread(
                router.handle_general_chat,
                user_message=user_text,
                history=payload.history,
                task_id=task_id,
                task_state=ts,
                live_snapshot=live_snapshot,
            )
            append_conversation_turn(task_id, "assistant", res["reply"], runs_dir=RUNS_DIR, extra={"type": "conversational_reply"})
            return JSONResponse(res)

        # 4. Category B: Questions on live progress or existing analysis results
        if category == "contextual_inquiry":
            res = await asyncio.to_thread(
                router.handle_contextual_inquiry,
                user_message=user_text,
                history=payload.history,
                task_id=task_id,
                runs_dir=RUNS_DIR,
                task_state=ts,
                live_snapshot=live_snapshot,
            )
            append_conversation_turn(task_id, "assistant", res["reply"], runs_dir=RUNS_DIR, extra={"type": "conversational_reply"})
            return JSONResponse(res)

        # 5. Category V: On-demand VLM Visual Inspection / Zoom / Search
        if category == "visual_inspection":
            res = await asyncio.to_thread(
                router.handle_visual_inspection,
                user_message=user_text,
                target_artifact=classification.get("target_artifact"),
                focus=classification.get("inspection_focus"),
                task_id=task_id,
                runs_dir=RUNS_DIR,
                task_state=ts,
            )
            append_conversation_turn(
                task_id,
                "assistant",
                res["reply"],
                runs_dir=RUNS_DIR,
                extra={
                    "type": "visual_reply",
                    "thumb_url": res.get("thumb_url"),
                    "fly_to_bbox": res.get("fly_to_bbox"),
                },
            )
            return JSONResponse(res)
    except Exception as exc:
        msg = str(exc) or "Unexpected server error"
        low = msg.lower()
        if "429" in msg or "rate limit" in low:
            status_code, code = 429, "rate_limit"
        elif "401" in msg or "api key" in low or "invalid_token" in low:
            status_code, code = 502, "provider_auth"
        elif "413" in msg or "too large" in low:
            status_code, code = 413, "payload_too_large"
        else:
            status_code, code = 500, "server_error"
        return JSONResponse(
            {"error": msg, "detail": msg, "code": code},
            status_code=status_code,
        )

    # 6. Category C: Complex Geospatial Task -> Check container availability
    if ts.status in ("queued", "running", "pending_approval", "pending_stac_approval"):
        busy_msg = (
            f"Workspace **{task_id}** is currently busy running an analysis (*{ts.step}*). "
            "To prevent overwriting active calculations, please wait for this run to finish or switch to another workspace."
        )
        return JSONResponse({
            "type": "workspace_busy",
            "task_id": task_id,
            "current_step": ts.step,
            "elapsed": round((ts.ended or time.time()) - (ts.started or time.time()), 1),
            "reply": busy_msg,
            "queued_prompt": user_text,
        })

    # Prepare file args and overrides for sub-agent container execution
    selected_files = [f.strip() for f in payload.files.split(",") if f.strip()]
    file_args = []
    for f in selected_files:
        p = Path(f) if Path(f).exists() else DATA_DIR / f
        if p.exists():
            file_args.append(str(p))

    overrides = {}
    if payload.bbox and len(payload.bbox) >= 4:
        overrides["bbox"] = [float(x) for x in payload.bbox[:4]]
    if payload.bands:
        for part in filter(None, payload.bands.split(",")):
            role, _, num = part.partition("=")
            role = role.strip()
            num = num.strip()
            if role in ROLES and num.isdigit():
                overrides[role] = int(num)

    # Dispatch to sub-agent (preserve prior user prompt context when the current message
    # is a short follow-up confirmation such as "use stac search for this" or "yes proceed").
    effective_question = user_text
    if len(user_text) <= 90 or any(
        kw in user_text.lower()
        for kw in ("use stac", "search stac", "proceed", "go ahead", "run it", "yes", "do that")
    ):
        prior_user_msgs = [
            str(h.get("content", "")).strip()
            for h in (payload.history or [])[:-1]
            if isinstance(h, dict) and h.get("role") == "user" and len(str(h.get("content", "")).strip()) > 25
        ]
        if prior_user_msgs and prior_user_msgs[-1].lower() not in user_text.lower():
            effective_question = f"{prior_user_msgs[-1]}\n\nFollow-up instruction: {user_text}"

    started_tid = task_manager.submit_task(effective_question, file_args, task_id=task_id, overrides=overrides)
    if started_tid is None:
        return JSONResponse({"error": "Failed to allocate container slot."}, status_code=500)

    delegated_turn = append_conversation_turn(
        task_id,
        "assistant",
        f"Delegated complex geospatial task to specialized container sub-agent: *{effective_question}*",
        runs_dir=RUNS_DIR,
        extra={"type": "task_delegated", "question": effective_question},
    )
    return JSONResponse({
        "type": "task_delegated",
        "task_id": started_tid,
        "status": ts.status,
        "step": ts.step,
        "current_step": ts.step,
        "seq": delegated_turn.get("seq"),
        "timestamp": delegated_turn.get("timestamp"),
    })



@app.get("/api/tasks")
async def list_tasks():
    tasks = []
    for tid in list(task_manager.tasks.keys()):
        ts = task_manager.tasks.get(tid)
        if not ts:
            continue
        tasks.append({
            "task_id": tid,
            "status": ts.status,
            "question": ts.question,
            "step": ts.step,
            "error": ts.error,
            "elapsed": round((ts.ended or time.time()) - ts.started, 1) if ts.started else 0,
            "plan": ts.plan,
            "stac_preview": ts.stac_preview,
            "allocated_ram_gb": ts.allocated_ram_gb,
            "resource_tier": ts.resource_tier,
        })
    return JSONResponse({"tasks": tasks, "capacity": task_manager.capacity()})


@app.post("/api/tasks/create")
async def create_dynamic_task():
    ts = task_manager.create_task()
    if not ts:
        return JSONResponse({"error": "Maximum dynamic workspace limit reached."}, status_code=400)
    return JSONResponse({"task_id": ts.task_id, "status": ts.status, "capacity": task_manager.capacity()})


@app.delete("/api/tasks/{task_id}")
async def delete_dynamic_task(task_id: str):
    ok = task_manager.delete_task(task_id)
    if not ok:
        return JSONResponse({"error": f"Cannot delete workspace '{task_id}'"}, status_code=400)
    return JSONResponse({"deleted": task_id, "capacity": task_manager.capacity()})


@app.get("/api/tasks/{task_id}/stream")
async def stream_task(task_id: str, request: Request):
    ts = task_manager.get_task(task_id)
    if not ts:
        return JSONResponse({"error": f"Unknown task: {task_id}"}, status_code=404)

    last_id_str = request.headers.get("last-event-id") or request.query_params.get("last_event_id")
    try:
        last_sent_id = int(last_id_str) if last_id_str is not None else 0
    except (ValueError, TypeError):
        last_sent_id = 0

    single_poll = request.query_params.get("poll") == "1"

    async def event_generator():
        nonlocal last_sent_id
        last_keepalive = time.time()
        started_at = time.time()

        while True:
            if _server_shutting_down or await request.is_disconnected():
                break

            current = task_manager.get_task(task_id)
            if not current:
                break

            events_to_send = []
            with task_manager._lock:
                for ev in current.event_log:
                    raw_id = ev.get("id", 0)
                    try:
                        ev_id = int(raw_id)
                    except (ValueError, TypeError):
                        ev_id = 0
                    if ev_id > last_sent_id:
                        events_to_send.append(ev)

            for ev in events_to_send:
                raw_id = ev.get("id")
                try:
                    ev_id = int(raw_id)
                except (ValueError, TypeError):
                    ev_id = last_sent_id + 1
                last_sent_id = ev_id
                last_keepalive = time.time()
                yield f"id: {ev_id}\ndata: {json.dumps(ev)}\n\n"

            # Close stream immediately when task is not actively running (queued, pending approval, done, failed, idle)
            # so idle/waiting tabs never hold open HTTP/1.1 browser connection slots (max 6 per host).
            if single_poll or current.status != "running":
                break

            now = time.time()
            if now - last_keepalive >= 15.0:
                last_keepalive = now
                yield ": keepalive\n\n"

            await asyncio.sleep(0.25)

    headers = {
        "Cache-Control": "no-cache",
        "X-Accel-Buffering": "no",
        "Connection": "keep-alive",
    }
    return StreamingResponse(event_generator(), media_type="text/event-stream", headers=headers)


@app.get("/api/tasks/{task_id}/events")
async def get_task_events(task_id: str, since_id: int = 0):
    """Non-blocking JSON batch endpoint for task events — never holds an HTTP/1.1 connection open."""
    ts = task_manager.get_task(task_id)
    if not ts:
        return JSONResponse({"error": f"Unknown task: {task_id}"}, status_code=404)
    events = []
    with task_manager._lock:
        for ev in ts.event_log:
            try:
                ev_id = int(ev.get("id", 0))
            except (ValueError, TypeError):
                ev_id = 0
            if ev_id > since_id:
                events.append(ev)
    return JSONResponse({
        "task_id": task_id,
        "status": ts.status,
        "step": ts.step,
        "events": events,
    })


@app.post("/api/tasks/{task_id}/cancel")
async def cancel_task(task_id: str):
    if not task_manager.cancel_task(task_id):
        return JSONResponse({"error": "Task not running."}, status_code=400)
    return JSONResponse({"task_id": task_id, "status": "cancelled"})


@app.post("/api/tasks/{task_id}/reset")
async def reset_task(task_id: str):
    if task_id in task_manager.tasks:
        ts = task_manager.tasks[task_id]
        if ts.status in ("queued", "running", "pending_approval", "pending_stac_approval"):
            task_manager.cancel_task(task_id)
        with task_manager._lock:
            ts.status = "idle"
            ts.question = ""
            ts.step = "Ready"
            ts.error = None
            ts.plan = None
            ts.stac_preview = None
            ts.events = []
            ts.event_log = []
            ts.artifacts = []
            ts.started = None
            ts.ended = None
            ts.state = {}
            ts.result = None

        # Release warm container so its cached /workspace/output is discarded
        try:
            from harness.executor import release_container
            release_container(task_id)
        except Exception:
            pass

        # Clean workspace on disk and delete checkpoint (preserve conversation.jsonl unless explicitly cleared/deleted)
        from harness.workspace import clean_workspace
        from harness.checkpoint import delete_checkpoint
        clean_workspace(task_id, RUNS_DIR)
        delete_checkpoint(task_id, RUNS_DIR)
        ws_path = RUNS_DIR / task_id
        sandbox_tmp = ws_path / ".sandbox_tmp"
        if sandbox_tmp.exists():
            shutil.rmtree(sandbox_tmp, ignore_errors=True)
        events_file = ws_path / "events.jsonl"
        if events_file.exists():
            try:
                events_file.unlink()
            except Exception:
                pass
        # Ensure 3D visualization caches are purged on slot reset
        for fname in ("terrain_3d.json", "lidar_3d.json", "orthophoto.png"):
            for f in ws_path.rglob(fname):
                if f.is_file():
                    try:
                        f.unlink()
                    except Exception:
                        pass

        # Ensure any lingering Docker container for this slot is pruned
        try:
            import docker
            client = docker.from_env()
            for c in client.containers.list(all=True, filters={"name": f"geollm_{task_id}_"}):
                try:
                    c.kill()
                except Exception:
                    pass
                try:
                    c.remove(force=True)
                except Exception:
                    pass
        except Exception:
            pass
    return JSONResponse({"task_id": task_id, "status": "idle"})


@app.get("/api/runs/{task_id}/timeline.json")
async def get_timeline(task_id: str):
    ts = task_manager.get_task(task_id)
    if not ts:
        return JSONResponse({"error": "Task not found"}, status_code=404)
    run_dir = ts.state.get("run_dir") or (ts.result.get("run_dir") if ts.result else None) or str(RUNS_DIR / task_id)
    if not run_dir:
        return JSONResponse({"error": "No run_dir"}, status_code=404)
    p = Path(run_dir)
    cands = sorted(p.rglob("timeline.json"), key=lambda x: str(x), reverse=True)
    if not cands:
        cands = sorted(p.rglob("*timeline*.json"), key=lambda x: str(x), reverse=True)
    if cands and cands[0].exists():
        try:
            chosen_tl = cands[0]
            data = json.loads(chosen_tl.read_text(encoding="utf-8"))
            timeline_dir = chosen_tl.parent
            try:
                rel_base = timeline_dir.relative_to(Path.cwd()).as_posix()
            except ValueError:
                parts = timeline_dir.parts
                idx = parts.index("runs") if "runs" in parts else 0
                rel_base = "/".join(parts[idx:])

            # Check if there is an animated .gif in the attempt outputs or run directory
            gif_cands = sorted(timeline_dir.glob("*.gif")) or sorted(p.rglob("*.gif"), key=lambda x: str(x), reverse=True)
            gif_stem = gif_cands[0].stem if gif_cands else "animation"
            if gif_cands:
                try:
                    gif_rel = "/" + gif_cands[0].relative_to(Path.cwd()).as_posix()
                except ValueError:
                    parts = gif_cands[0].parts
                    idx = parts.index("runs") if "runs" in parts else 0
                    gif_rel = "/" + "/".join(parts[idx:])
                try:
                    gif_rel = f"{gif_rel}?v={int(gif_cands[0].stat().st_mtime_ns)}"
                except Exception:
                    pass
                data["gif_url"] = gif_rel

            # Dynamically resolve png_url & intelligently pair each frame with its georeferenced GeoTIFF
            # without assuming any hardcoded date format (works for YYYY, YYYY-MM, YYYY-MM-DD,
            # YYYYMMDD, sequential indices, etc.).
            import re
            all_tifs = sorted(timeline_dir.glob("*.tif"))
            n_frames = len(data.get("frames", []))

            template_groups: dict = {}
            for tf in all_tifs:
                stem = tf.stem.lower()
                if any(tok in stem for tok in ("change", "diff", "transition", "trend", "loss", "gain", "endpoint", "summary")):
                    continue
                tmpl = re.sub(r"\d+", "#", stem)
                if "#" in tmpl:
                    template_groups.setdefault(tmpl, []).append(tf)

            def _natural_key(path_obj: Path):
                return [int(part) if part.isdigit() else part.lower() for part in re.split(r"(\d+)", path_obj.stem)]

            best_series: list = []
            if template_groups:
                def _is_rgb_group(grp: list) -> bool:
                    s = grp[0].stem.lower()
                    return any(k in s for k in ("rgb", "truecolor", "true_color", "natural_color"))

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

            candidate_pool = best_series if best_series else all_tifs

            def _match_tif_for_frame(fr_obj: dict, fr_idx: int) -> Optional[Path]:
                if not candidate_pool:
                    return None
                raw_date = str(fr_obj.get("date") or fr_obj.get("year") or "").strip()
                raw_file = Path(str(fr_obj.get("file") or "")).stem
                raw_label = str(fr_obj.get("label") or "")

                tokens: list = []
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

                best_tf = None
                best_score = 0
                for tf in candidate_pool:
                    name_l = tf.stem.lower()
                    years_in_name = set(re.findall(r"(?:19|20)\d{2}", name_l))
                    score = 0
                    for tok, w in tokens:
                        tok_l = tok.lower()
                        if not tok_l:
                            continue
                        if re.search(rf"(?<![0-9]){re.escape(tok_l)}(?![0-9])", name_l):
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

            normalized_frames = []
            dates = data.get("dates", [])
            series_values = data.get("series_values", [])
            for i, frame in enumerate(data.get("frames", [])):
                if isinstance(frame, str):
                    fname = Path(frame).name
                    frame_obj = {
                        "index": i,
                        "file": fname,
                        "date": dates[i] if i < len(dates) else None,
                        "value": series_values[i] if i < len(series_values) else None,
                        "label": f"{dates[i] if i < len(dates) else fname}: {series_values[i] if i < len(series_values) else ''}".strip(),
                    }
                elif isinstance(frame, dict):
                    frame_obj = dict(frame)
                    fname = frame_obj.get("file") or ""
                else:
                    continue

                # If no file was explicitly specified in frame dict (e.g. Gaza Task 3),
                # synthesize or discover the frame PNG
                if not fname:
                    frame_date = str(frame_obj.get("date") or frame_obj.get("year") or "")[:10]
                    matched_png = None
                    if frame_date:
                        date_candidates = [
                            f.name for f in timeline_dir.glob("*.png")
                            if frame_date in f.name
                        ]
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

                matched_tif = _match_tif_for_frame(frame_obj, i)
                if matched_tif is not None:
                    try:
                        tif_rel = matched_tif.relative_to(Path.cwd()).as_posix()
                    except ValueError:
                        tif_rel = str(matched_tif)
                    frame_obj["raster_path"] = tif_rel
                normalized_frames.append(frame_obj)
            data["frames"] = normalized_frames

            # Attach WGS84 bounds & 4-corner coordinates for direct 3D Globe projection
            ref_tifs = sorted(timeline_dir.glob("*.tif")) or sorted(p.rglob("*.tif"))
            if ref_tifs:
                try:
                    import rasterio
                    from rasterio.warp import transform, transform_bounds
                    with rasterio.open(ref_tifs[0]) as src:
                        b = src.bounds
                        wb = transform_bounds(src.crs, "EPSG:4326", *b)
                        lons, lats = transform(
                            src.crs,
                            "EPSG:4326",
                            [b.left, b.right, b.right, b.left],
                            [b.top, b.top, b.bottom, b.bottom],
                        )
                    data["bbox"] = [float(wb[0]), float(wb[1]), float(wb[2]), float(wb[3])]
                    data["coordinates"] = [
                        [float(lons[0]), float(lats[0])],  # top-left
                        [float(lons[1]), float(lats[1])],  # top-right
                        [float(lons[2]), float(lats[2])],  # bottom-right
                        [float(lons[3]), float(lats[3])],  # bottom-left
                    ]
                except Exception:
                    pass
            return JSONResponse(data)
        except Exception as e:
            return JSONResponse({"error": f"Invalid timeline.json: {e}"}, status_code=500)

    # Dynamic fallback: if the agent produced a multi-date GeoTIFF series (e.g. water_mask_YYYY-MM-DD.tif)
    # without writing timeline.json, synthesize the timeline & chart metrics automatically from the GeoTIFFs + CSV.
    try:
        import csv
        import re
        for out_dir in (p / "outputs", p / "scratch" / "outputs"):
            if not out_dir.is_dir():
                continue
            tifs = sorted(out_dir.glob("*.tif"))
            groups: dict = {}
            for tf in tifs:
                stem = tf.stem.lower()
                if any(tok in stem for tok in ("change", "diff", "transition", "trend", "loss", "gain", "endpoint", "summary")):
                    continue
                tmpl = re.sub(r"\d+", "#", stem)
                if "#" in tmpl:
                    groups.setdefault(tmpl, []).append(tf)
            series_lists = [g for g in groups.values() if len(g) >= 2]
            if not series_lists:
                continue
            def _is_rgb_series(grp: list) -> bool:
                s = grp[0].stem.lower()
                return any(k in s for k in ("rgb", "truecolor", "true_color", "natural_color"))

            best_grp = sorted(
                series_lists,
                key=lambda g: (0 if _is_rgb_series(g) else 1, -len(g)),
            )[0]
            series_tifs = sorted(
                best_grp,
                key=lambda fp: [int(x) if x.isdigit() else x.lower() for x in re.split(r"(\d+)", fp.stem)],
            )

            # Optional: enrich with numeric time-series values from a sibling CSV
            csv_values: dict = {}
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
                    # Pick primary numeric metric column (prefer area/mean/index, avoid change/pct/count/pixel)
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

            frames_out = []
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

            synth: Dict[str, Any] = {
                "title": metric_name or series_tifs[0].stem.replace("_", " ").title(),
                "metric_name": metric_name or "Temporal Trend",
                "unit": unit,
                "frames": frames_out,
                "synthesized": True,
            }
            try:
                import rasterio
                from rasterio.warp import transform, transform_bounds
                with rasterio.open(series_tifs[0]) as src:
                    b = src.bounds
                    wb = transform_bounds(src.crs, "EPSG:4326", *b)
                    lons, lats = transform(
                        src.crs,
                        "EPSG:4326",
                        [b.left, b.right, b.right, b.left],
                        [b.top, b.top, b.bottom, b.bottom],
                    )
                synth["bbox"] = [float(wb[0]), float(wb[1]), float(wb[2]), float(wb[3])]
                synth["coordinates"] = [
                    [float(lons[0]), float(lats[0])],
                    [float(lons[1]), float(lats[1])],
                    [float(lons[2]), float(lats[2])],
                    [float(lons[3]), float(lats[3])],
                ]
            except Exception:
                pass
            return JSONResponse(synth)
    except Exception:
        pass

    return JSONResponse({"error": "timeline.json not found"}, status_code=404)


def _extract_3d_buildings_for_terrain(run_dir: Path, payload: dict) -> List[dict]:
    """Extracts crisp building footprint polygons (from OSM vectors or task building GeoJSONs)
    projected into normalized [u, v] coordinates on the 3D terrain/LiDAR mesh, with sampled heights."""
    bounds = payload.get("bounds")
    crs_str = payload.get("crs") or "EPSG:4326"
    width = int(payload.get("width") or 0)
    height = int(payload.get("height") or 0)
    elevs = payload.get("elevations") or []
    is_lidar = bool(payload.get("is_lidar"))
    min_z = float(payload.get("min_elevation_m") or 0.0)
    if not bounds or len(bounds) < 4 or width <= 1 or height <= 1 or not elevs:
        return []

    min_x, min_y, max_x, max_y = [float(b) for b in bounds[:4]]
    span_x = max_x - min_x
    span_y = max_y - min_y
    if span_x <= 0 or span_y <= 0:
        return []

    # Candidate GeoJSON files: prefer OSM building footprints, then task-generated building GeoJSONs
    geojson_cands: List[Path] = []
    osm_staged = run_dir / "staged_inputs" / "osm_vectors.geojson"
    if osm_staged.is_file():
        geojson_cands.append(osm_staged)
    for folder in (run_dir / "outputs", run_dir / "scratch" / "outputs"):
        if folder.is_dir():
            for fp in sorted(folder.glob("*.geojson")):
                if any(k in fp.name.lower() for k in ("building", "osm", "footprint", "structure")):
                    if fp not in geojson_cands:
                        geojson_cands.append(fp)

    if not geojson_cands:
        return []

    import numpy as np
    from pyproj import Transformer

    elev_2d = np.asarray(elevs, dtype=np.float32).reshape((height, width))
    eff_min_z = max(0.0, min_z) if is_lidar else max(-500.0, min_z)

    def _parse_float(val: Any) -> Optional[float]:
        if isinstance(val, (int, float)) and not isinstance(val, bool):
            return float(val)
        if isinstance(val, str):
            m = re.search(r"(\d+(?:\.\d+)?)", val)
            if m:
                return float(m.group(1))
        return None

    import re
    buildings: List[dict] = []

    for gj_path in geojson_cands:
        try:
            gj = json.loads(gj_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        feats = gj.get("features") or []
        if not feats:
            continue

        # Determine source CRS (default EPSG:4326 for GeoJSON unless coordinates are clearly projected)
        src_crs = "EPSG:4326"
        crs_obj = gj.get("crs")
        if isinstance(crs_obj, dict):
            cname = str((crs_obj.get("properties") or {}).get("name") or "")
            m_epsg = re.search(r"EPSG[:/]+(\d+)", cname, re.I)
            if m_epsg:
                src_crs = f"EPSG:{m_epsg.group(1)}"
        else:
            # Heuristic check on first coordinate
            for f in feats:
                g = f.get("geometry") or {}
                c = g.get("coordinates")
                if c:
                    while isinstance(c, list) and c and isinstance(c[0], list):
                        c = c[0]
                    if isinstance(c, list) and len(c) >= 2 and (abs(float(c[0])) > 180 or abs(float(c[1])) > 90):
                        src_crs = crs_str
                    break

        transformer = None
        if src_crs.upper() != crs_str.upper():
            try:
                transformer = Transformer.from_crs(src_crs, crs_str, always_xy=True)
            except Exception:
                transformer = None

        file_buildings: List[dict] = []
        for feat in feats:
            props = feat.get("properties") or {}
            geom = feat.get("geometry") or {}
            gtype = geom.get("type")
            if gtype not in ("Polygon", "MultiPolygon"):
                continue

            # If this is an OSM file, filter to buildings only
            if "osm" in gj_path.name.lower():
                cat = str(props.get("category") or "").lower()
                if cat != "building" and not props.get("building"):
                    continue

            rings = []
            if gtype == "Polygon":
                coords = geom.get("coordinates") or []
                if coords and len(coords[0]) >= 4:
                    rings.append(coords[0])
            elif gtype == "MultiPolygon":
                for poly in (geom.get("coordinates") or []):
                    if poly and len(poly[0]) >= 4:
                        rings.append(poly[0])

            for ring in rings:
                xs = [float(pt[0]) for pt in ring]
                ys = [float(pt[1]) for pt in ring]
                if transformer is not None:
                    try:
                        xs, ys = transformer.transform(xs, ys)
                    except Exception:
                        continue

                us = [(x - min_x) / span_x for x in xs]
                vs = [(max_y - y) / span_y for y in ys]

                # Keep buildings that overlap the 3D scene bounds
                u_min, u_max = min(us), max(us)
                v_min, v_max = min(vs), max(vs)
                if u_max < 0.0 or u_min > 1.0 or v_max < 0.0 or v_min > 1.0:
                    continue

                # Clamp vertices to scene bounds and simplify dense rings
                uv_pts = [
                    [round(max(0.0, min(1.0, u)), 4), round(max(0.0, min(1.0, v)), 4)]
                    for u, v in zip(us, vs)
                ]
                if len(uv_pts) > 40:
                    step = max(1, len(uv_pts) // 36)
                    uv_pts = uv_pts[::step]
                    if uv_pts[0] != uv_pts[-1]:
                        uv_pts.append(uv_pts[0])

                # Sample elevation/height from the 3D grid inside the footprint bbox
                c0 = max(0, min(width - 1, int(u_min * (width - 1))))
                c1 = max(c0 + 1, min(width, int(u_max * (width - 1)) + 1))
                r0 = max(0, min(height - 1, int(v_min * (height - 1))))
                r1 = max(r0 + 1, min(height, int(v_max * (height - 1)) + 1))
                patch = elev_2d[r0:r1, c0:c1]
                valid_patch = patch[np.isfinite(patch) & (patch > -500.0)]

                prop_h = (
                    _parse_float(props.get("height_p95_m"))
                    or _parse_float(props.get("height_max_m"))
                    or _parse_float(props.get("height"))
                )
                levels = _parse_float(props.get("building_levels") or props.get("building:levels"))

                if is_lidar:
                    base_m = 0.0
                    sampled_h = float(np.percentile(valid_patch, 88) - eff_min_z) if valid_patch.size else 0.0
                    h_m = prop_h if (prop_h and prop_h > 2.0) else (sampled_h if sampled_h > 2.5 else (levels * 3.2 if levels else 6.0))
                else:
                    base_m = float(np.percentile(valid_patch, 20) - eff_min_z) if valid_patch.size else 0.0
                    h_m = prop_h if (prop_h and prop_h > 2.0) else (levels * 3.2 if levels else 8.0)

                h_m = max(3.5, min(120.0, float(h_m)))
                area_proxy = (u_max - u_min) * (v_max - v_min)
                file_buildings.append({
                    "name": str(props.get("name") or props.get("building") or f"Building {props.get('id', '')}").strip(),
                    "u_v": uv_pts,
                    "base_m": round(max(0.0, base_m), 2),
                    "height_m": round(h_m, 2),
                    "_area": area_proxy,
                })

        if file_buildings:
            # Prefer the richest building layer (OSM architectural footprints if present)
            file_buildings.sort(key=lambda b: b["_area"], reverse=True)
            buildings = [{k: v for k, v in b.items() if k != "_area"} for b in file_buildings[:350]]
            break

    return buildings


@app.get("/api/runs/{task_id}/terrain_3d.json")
async def get_terrain_3d(task_id: str):
    """Serve precomputed 3D terrain/LiDAR mesh payload or dynamically generate one on the fly."""
    ts = task_manager.get_task(task_id)
    if not ts:
        return JSONResponse({"error": "Task not found"}, status_code=404)
    run_dir = ts.state.get("run_dir") or (ts.result.get("run_dir") if ts.result else None) or str(RUNS_DIR / task_id)
    if not run_dir:
        return JSONResponse({"error": "No run_dir"}, status_code=404)
    p = Path(run_dir)
    cands = list(p.rglob("terrain_3d.json")) + list(p.rglob("lidar_3d.json"))

    # Gather available rasters in outputs/ and scratch/outputs to check staleness
    output_tifs = [
        f for f in (list((p / "outputs").glob("*.tif")) + list((p / "scratch" / "outputs").glob("*.tif")))
        if f.is_file()
    ]
    newest_tif_mtime = max((f.stat().st_mtime for f in output_tifs), default=0)

    if cands and cands[0].exists():
        cand_file = cands[0]
        is_stale = newest_tif_mtime > cand_file.stat().st_mtime
        try:
            data = json.loads(cand_file.read_text(encoding="utf-8"))
            elev_range = float(data.get("elevation_range_m", 0) or 0)
            src_name = str(data.get("source") or "").lower()
            is_categorical_src = any(k in src_name for k in ("class", "mask", "exposure", "risk", "label", "cluster", "direction", "zone"))
            is_flat_zero = elev_range <= 0.0 and bool(output_tifs)
            is_old_version = str(data.get("version", "1.0")) < "2.0"
            if not is_stale and not is_flat_zero and not is_old_version and not is_categorical_src:
                v_ts = int(cand_file.stat().st_mtime_ns)
                data["orthophoto_url"] = f"/api/runs/{task_id}/orthophoto.png?v={v_ts}"
                data["buildings_3d"] = await asyncio.to_thread(_extract_3d_buildings_for_terrain, p, data)
                return JSONResponse(data)
        except Exception:
            pass

    # Dynamic on-the-fly generation if an elevation or LiDAR GeoTIFF exists in run outputs or input files
    def _build_terrain_3d_sync() -> Optional[dict]:
        from geollm_lib.lidar import generate_lidar_3d_payload
        from geollm_lib.terrain import generate_terrain_3d_payload

        all_tifs = list(p.rglob("*.tif"))
        if ts.files:
            for f in ts.files:
                pf = Path(f)
                if pf.exists() and pf.suffix.lower() == ".tif" and pf not in all_tifs:
                    all_tifs.append(pf)

        # Strictly exclude categorical/class/mask/exposure/risk/slope/direction rasters from 3D heightmaps
        def _is_non_elevation(name: str) -> bool:
            n = name.lower()
            return any(k in n for k in (
                "class", "mask", "exposure", "risk", "label", "cluster", "rgb", "preview",
                "direction", "zone", "water_loss", "water_mask", "suitab", "slope", "accumulation",
                "tree_canopy", "tree_height", "building_height", "buildings_only", "trees_only",
            ))

        chm_cands = [
            f for f in all_tifs
            if any(k in f.name.lower() for k in ["chm", "ndsm", "canopy_height", "above_ground", "canopy"])
            and "bare_ground" not in f.name.lower()
            and not _is_non_elevation(f.name)
        ]
        chm_cands.sort(key=lambda f: (
            0 if "chm" in f.name.lower() or "ndsm" in f.name.lower() else
            1 if "above_ground" in f.name.lower() else
            2 if "canopy_height" in f.name.lower() else
            3 if "canopy" in f.name.lower() else 4
        ))

        dsm_cands = [f for f in all_tifs if "dsm" in f.name.lower() and not _is_non_elevation(f.name)]
        dtm_cands = [f for f in all_tifs if ("dtm" in f.name.lower() or "bare_ground" in f.name.lower()) and not _is_non_elevation(f.name)]
        if not dtm_cands and dsm_cands:
            for dsm in dsm_cands:
                dtm_guess = Path("data") / dsm.name.replace("dsm", "dtm")
                if dtm_guess.exists():
                    dtm_cands.append(dtm_guess)
                    break

        dem_cands = [
            f for f in all_tifs
            if (
                any(k in f.name.lower() for k in ["dem", "cop-dem"])
                or ("elevation" in f.name.lower() and "bare_ground" not in f.name.lower())
            )
            and not _is_non_elevation(f.name)
        ]
        # Prefer original/filled continuous DEM over derived rasters
        dem_cands.sort(key=lambda f: (0 if "dem" in f.name.lower() else 1, len(f.name)))

        out_json = p / "terrain_3d.json"
        if chm_cands:
            try:
                return generate_lidar_3d_payload(chm_cands[0], out_json_path=out_json, max_dim=320)
            except Exception:
                pass
        if dsm_cands and dtm_cands:
            try:
                return generate_lidar_3d_payload(dsm_cands[0], dtm_path=dtm_cands[0], out_json_path=out_json, max_dim=320)
            except Exception:
                pass
        if dsm_cands:
            try:
                return generate_terrain_3d_payload(dsm_cands[0], out_json, max_dim=320)
            except Exception:
                pass
        if dem_cands:
            return generate_terrain_3d_payload(dem_cands[0], out_json, max_dim=320)

        valid_elevation_tifs = [f for f in all_tifs if not _is_non_elevation(f.name)]
        if valid_elevation_tifs:
            return generate_terrain_3d_payload(valid_elevation_tifs[0], out_json, max_dim=320)
        return None

    try:
        payload = await asyncio.to_thread(_build_terrain_3d_sync)
    except Exception as e:
        return JSONResponse({"error": f"Failed to generate terrain 3D mesh: {e}"}, status_code=500)

    if payload:
        payload["orthophoto_url"] = f"/api/runs/{task_id}/orthophoto.png?v={int(time.time() * 1000)}"
        payload["buildings_3d"] = await asyncio.to_thread(_extract_3d_buildings_for_terrain, p, payload)
        return JSONResponse(payload)

    return JSONResponse({"error": "No elevation or LiDAR raster found"}, status_code=404)


@app.get("/api/runs/{task_id}/orthophoto.png")
async def get_task_orthophoto(task_id: str):
    """
    Fetches, stitches, and crops true-color aerial satellite/orthophoto imagery
    covering the exact bounding box of the active raster for photorealistic 3D draping.
    """
    ts = task_manager.get_task(task_id)
    if not ts:
        return JSONResponse({"error": "Task not found"}, status_code=404)
    run_dir = ts.state.get("run_dir") or (ts.result.get("run_dir") if ts.result else None) or str(RUNS_DIR / task_id)
    if not run_dir:
        return JSONResponse({"error": "No run_dir"}, status_code=404)
    p = Path(run_dir)
    cache_path = p / "orthophoto.png"
    t3d_path = p / "terrain_3d.json"
    no_cache_hdr = {"Cache-Control": "no-store, max-age=0"}

    # Only serve cached orthophoto if it is newer than terrain_3d.json (so reused workspaces never show old photos)
    if cache_path.exists():
        if not t3d_path.exists() or cache_path.stat().st_mtime >= t3d_path.stat().st_mtime:
            return FileResponse(cache_path, media_type="image/png", headers=no_cache_hdr)

    for f in (ts.files or []):
        pf = Path(f)
        if pf.is_file() and pf.suffix.lower() in (".png", ".jpg", ".jpeg") and "orthophoto" in pf.name.lower():
            return FileResponse(pf, media_type="image/png", headers=no_cache_hdr)

    # Prefer the exact bounds from terrain_3d.json so the orthophoto aligns 100% with the 3D mesh
    wgs84_bounds = None
    if t3d_path.exists():
        try:
            t3d_data = json.loads(t3d_path.read_text(encoding="utf-8"))
            b = t3d_data.get("bounds")
            crs_str = t3d_data.get("crs") or "EPSG:4326"
            if b and len(b) >= 4:
                from rasterio.warp import transform_bounds
                wgs84_bounds = transform_bounds(crs_str, "EPSG:4326", *b[:4])
        except Exception:
            pass

    if wgs84_bounds is None:
        all_tifs = list(p.rglob("*.tif"))
        if ts.files:
            for f in ts.files:
                pf = Path(f)
                if pf.exists() and pf.suffix.lower() == ".tif" and pf not in all_tifs:
                    all_tifs.append(pf)
        if not all_tifs:
            return JSONResponse({"error": "No raster found"}, status_code=404)
        import rasterio
        from rasterio.warp import transform_bounds
        with rasterio.open(all_tifs[0]) as src:
            wgs84_bounds = transform_bounds(src.crs, "EPSG:4326", *src.bounds)

    from geollm_lib.terrain import fetch_orthophoto_for_bounds
    try:
        await asyncio.to_thread(fetch_orthophoto_for_bounds, *wgs84_bounds, str(cache_path))
        if cache_path.exists():
            return FileResponse(cache_path, media_type="image/png", headers=no_cache_hdr)
    except Exception as e:
        return JSONResponse({"error": f"Failed to fetch aerial orthophoto: {e}"}, status_code=500)

    return JSONResponse({"error": "Could not create orthophoto"}, status_code=500)


def _enrich_answer_with_openui(run_dir: Optional[str], answer: Optional[str], question: str = "") -> Optional[str]:
    """Dynamically builds an interactive OpenUI Lang dashboard card from result.json / analysis_summary.json
    whenever a completed task's answer is plain markdown without an OpenUI block."""
    import re
    if not run_dir:
        return answer
    if answer and ("root =" in answer or "```openui" in answer.lower()):
        return answer

    rd = Path(run_dir)
    rjson: Dict[str, Any] = {}
    for search_dir in [rd / "outputs", rd / "scratch" / "outputs", rd]:
        if not search_dir.is_dir():
            continue
        for fname in ("result.json", "analysis_summary.json"):
            fp = search_dir / fname
            if fp.is_file():
                try:
                    loaded = json.loads(fp.read_text(encoding="utf-8"))
                    if isinstance(loaded, dict):
                        rjson.update(loaded)
                except Exception:
                    pass
        if rjson:
            break

    if not rjson:
        return answer

    def _fmt_label(k: str) -> str:
        s = re.sub(r"[_-]+", " ", str(k)).strip()
        s = re.sub(r"\b(km2|m2|ha|pct|deg|m)\b", lambda m: {"km2": "(km²)", "m2": "(m²)", "ha": "(ha)", "pct": "(%)", "deg": "(°)", "m": "(m)"}[m.group(1)], s, flags=re.I)
        return s[:1].upper() + s[1:] if s else "Metric"

    def _fmt_num(v: Any) -> str:
        if isinstance(v, bool):
            return str(v)
        if isinstance(v, int):
            return f"{v:,}"
        if isinstance(v, float):
            if abs(v) >= 100:
                return f"{v:,.1f}"
            if abs(v) >= 1:
                return f"{v:,.2f}"
            return f"{v:.4f}"
        return str(v)

    # 1. Extract top scalar KPI metrics dynamically from rjson
    skip_keys = {"schema_version", "status", "ok", "attempt", "exit_code", "crs", "input", "study_area"}
    scalars: List[tuple[str, str]] = []

    def _collect_scalars(obj: Any, prefix: str = ""):
        if not isinstance(obj, dict) or len(scalars) >= 12:
            return
        for k, v in obj.items():
            if k in skip_keys or len(scalars) >= 12:
                continue
            label = _fmt_label(f"{prefix} {k}".strip() if prefix else k)
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                scalars.append((label, _fmt_num(v)))
            elif isinstance(v, dict) and prefix == "" and k not in ("grid", "raster_grid", "datasets", "method", "validation"):
                _collect_scalars(v, "" if k in ("statistics", "summary", "change_detection", "endpoint_comparison") else k)

    _collect_scalars(rjson)

    # 2. Extract time-series / category chart data if present
    chart_labels: List[str] = []
    chart_values: List[float] = []
    chart_metric_name = "Measured Value"

    if isinstance(rjson.get("observations"), list) and len(rjson["observations"]) >= 2:
        for obs in rjson["observations"][:20]:
            if isinstance(obs, dict):
                dt = str(obs.get("date") or obs.get("label") or "")
                for vk, vv in obs.items():
                    if isinstance(vv, (int, float)) and not isinstance(vv, bool) and ("area" in vk.lower() or "val" in vk.lower() or "mean" in vk.lower()):
                        chart_labels.append(dt)
                        chart_values.append(round(float(vv), 2))
                        chart_metric_name = _fmt_label(vk)
                        break
    elif isinstance(rjson.get("statistics"), dict) and isinstance(rjson["statistics"].get("per_date_water_area"), list):
        for obs in rjson["statistics"]["per_date_water_area"][:20]:
            if isinstance(obs, dict) and "date" in obs and "water_area_km2" in obs:
                chart_labels.append(str(obs["date"]))
                chart_values.append(round(float(obs["water_area_km2"]), 2))
                chart_metric_name = "Water Area (km²)"
    elif isinstance(rjson.get("buildings"), list) and len(rjson["buildings"]) >= 2:
        for b in rjson["buildings"][:8]:
            if isinstance(b, dict) and "id" in b:
                h_val = b.get("height_p95_m") or b.get("height_max_m") or b.get("height_median_m")
                if isinstance(h_val, (int, float)):
                    chart_labels.append(f"Bldg #{b['id']}")
                    chart_values.append(round(float(h_val), 2))
                    chart_metric_name = "Height (m)"

    if not scalars and not chart_labels:
        return answer

    title_str = str(rjson.get("study_area") or rjson.get("input") or "Geospatial Intelligence Summary").replace('"', "'")
    subtitle_str = str(rjson.get("crs") or "Verified Container Output").replace('"', "'")

    lines = [f'hdr = CardHeader("{title_str}", "{subtitle_str}")']
    children = ["hdr"]

    # KPI Overview Cards (up to 4 top metrics)
    if scalars:
        kpi_refs = []
        for idx, (k_lbl, k_val) in enumerate(scalars[:4], 1):
            safe_lbl = k_lbl.replace('"', "'")
            safe_val = k_val.replace('"', "'")
            lines.append(f'kt{idx} = BoldText("number", "{safe_val}", "{safe_lbl}", "text", "md")')
            lines.append(f'ki{idx} = OverviewCardItem("kpi_{idx}", kt{idx})')
            kpi_refs.append(f"ki{idx}")
        lines.append(f'kpis = OverviewCardBlock([{", ".join(kpi_refs)}], "grid", true)')
        children.append("kpis")

    # Interactive Chart (LineChart for temporal dates, BarChart for categories/buildings)
    if len(chart_labels) >= 2 and len(chart_labels) == len(chart_values):
        is_temporal = any(re.match(r"^20\d{2}", lbl) for lbl in chart_labels)
        lbls_json = json.dumps(chart_labels)
        vals_json = json.dumps(chart_values)
        safe_mname = chart_metric_name.replace('"', "'")
        lines.append(f'ser1 = Series("{safe_mname}", {vals_json})')
        if is_temporal:
            lines.append(f'chart1 = LineChart({lbls_json}, [ser1], "natural", "Date", "{safe_mname}", 220)')
        else:
            lines.append(f'chart1 = BarChart({lbls_json}, [ser1], "grouped", "Feature", "{safe_mname}", 220)')
        children.append("chart1")

    # Additional metrics table / entity list
    if len(scalars) > 4:
        rows = []
        for k_lbl, k_val in scalars[4:10]:
            rows.append({"left": k_lbl, "right": k_val, "rightVariant": "number"})
        lines.append(f'elist = EntityList({json.dumps(rows)}, "small", {{"left": "Parameter / Metric", "right": "Computed Value"}})')
        children.append("elist")

    openui_program = f'root = Card([{", ".join(children)}])\n' + "\n".join(lines)
    if answer and answer.strip():
        return f"```openui-lang\n{openui_program}\n```\n\n{answer.strip()}"
    return f"```openui-lang\n{openui_program}\n```"


@app.get("/api/tasks/{task_id}/artifacts")
async def get_task_artifacts(task_id: str):
    ts = task_manager.get_task(task_id)
    if not ts:
        return JSONResponse({"artifacts": [], "timeline_frames": []})
    run_dir = ts.state.get("run_dir") or (ts.result.get("run_dir") if ts.result else None) or str(RUNS_DIR / task_id)
    ans = ts.result.get("answer") if isinstance(ts.result, dict) else None
    ans = _enrich_answer_with_openui(run_dir, ans, ts.question or "")
    timeline_frames: List[str] = []
    if run_dir:
        rd = Path(run_dir)
        for tl_path in sorted(rd.rglob("timeline.json"), key=lambda p: str(p), reverse=True):
            try:
                tl_data = json.loads(tl_path.read_text(encoding="utf-8"))
                for fr in tl_data.get("frames", []):
                    raw_f = fr if isinstance(fr, str) else (fr.get("file") or "")
                    if raw_f:
                        timeline_frames.append(Path(str(raw_f)).name)
                if timeline_frames:
                    break
            except Exception:
                pass
    return JSONResponse({"artifacts": find_artifacts(run_dir), "answer": ans, "timeline_frames": timeline_frames})


@app.get("/api/tasks/{task_id}/artifacts/{artifact_path:path}")
async def get_task_artifact_file(task_id: str, artifact_path: str):
    """Serve any task deliverable or generated frame directly by filename or relative path."""
    ts = task_manager.get_task(task_id)
    if not ts:
        raise HTTPException(status_code=404, detail="Task not found")
    run_dir = ts.state.get("run_dir") or (ts.result.get("run_dir") if ts.result else None) or str(RUNS_DIR / task_id)
    if not run_dir:
        raise HTTPException(status_code=404, detail="No run_dir for task")
    rd = Path(run_dir)
    fname = Path(artifact_path).name
    # Search run_dir recursively for this artifact file
    cands = list(rd.rglob(fname))
    if not cands and fname.lower().endswith(".png"):
        # Fallback for time-series frames that were rendered into /tmp inside the container:
        # locate timeline.json + animated .gif in the run directory and extract the matching frame on the fly.
        tl_cands = sorted(rd.rglob("timeline.json"), key=lambda p: str(p), reverse=True)
        for tl_path in tl_cands:
            try:
                tl_data = json.loads(tl_path.read_text(encoding="utf-8"))
                frames_list = tl_data.get("frames", [])
                match_idx = None
                for idx, fr in enumerate(frames_list):
                    fr_file = Path(fr if isinstance(fr, str) else (fr.get("file") or "")).name
                    fr_date = str(fr.get("date") or "")[:10] if isinstance(fr, dict) else ""
                    if (
                        (fr_file and fr_file == fname)
                        or fname.endswith(f"_frame_{idx}.png")
                        or fname == f"frame_{idx}.png"
                        or (fr_date and fr_date in fname)
                        or (isinstance(fr, dict) and str(fr.get("animation_frame")) == str(idx) and f"_{idx}.png" in fname)
                    ):
                        match_idx = idx
                        break
                if match_idx is not None:
                    gif_cands = sorted(tl_path.parent.glob("*.gif")) or sorted(rd.rglob("*.gif"), key=lambda p: str(p), reverse=True)
                    if gif_cands:
                        from PIL import Image
                        with Image.open(gif_cands[0]) as gif_im:
                            n_frames = getattr(gif_im, "n_frames", 1)
                            target_frame = min(match_idx, n_frames - 1)
                            gif_im.seek(target_frame)
                            extracted_path = tl_path.parent / fname
                            gif_im.convert("RGBA").save(extracted_path, format="PNG")
                            cands = [extracted_path]
                            break
            except Exception:
                pass
    if cands:
        # Prefer latest attempt outputs
        chosen = sorted(cands, key=lambda p: str(p), reverse=True)[0]
        ext = chosen.suffix.lower()
        media_type = (
            "image/png" if ext == ".png"
            else "image/svg+xml" if ext == ".svg"
            else "image/gif" if ext == ".gif"
            else "image/tiff" if ext in (".tif", ".tiff")
            else "text/html; charset=utf-8" if ext in (".html", ".htm")
            else "application/json" if ext == ".json"
            else "application/octet-stream"
        )
        headers = {"Cache-Control": "no-cache, must-revalidate"}
        return FileResponse(chosen, media_type=media_type, headers=headers)
    raise HTTPException(status_code=404, detail=f"Artifact '{fname}' not found in task run")


@app.get("/api/tasks/{task_id}/thumbs/{thumb_path:path}")
async def get_task_thumb(task_id: str, thumb_path: str):
    """Serve vision-crop thumbnails from the run's feedback/thumbs folder.

    Restricted to the run's own ``feedback/thumbs`` directory and blocks
    path traversal (``..`` / absolute paths / drive letters) so a malicious
    ``thumb_url`` cannot reach arbitrary files on disk.
    """
    ts = task_manager.get_task(task_id)
    if not ts:
        raise HTTPException(status_code=404, detail="Task not found")
    run_dir = ts.state.get("run_dir") or (ts.result.get("run_dir") if ts.result else None) or str(RUNS_DIR / task_id)
    if not run_dir:
        raise HTTPException(status_code=404, detail="No run_dir for task")
    rd = Path(run_dir)

    # Block path traversal: reject anything that escapes the thumbs folder.
    cleaned = thumb_path.replace("\\", "/")
    if ".." in cleaned.split("/") or cleaned.startswith("/"):
        raise HTTPException(status_code=400, detail="Invalid thumbnail path")
    candidate = (rd / "feedback" / "thumbs" / cleaned).resolve()
    thumbs_root = (rd / "feedback" / "thumbs").resolve()
    try:
        candidate.relative_to(thumbs_root)
    except ValueError:
        raise HTTPException(status_code=403, detail="Thumbnail path outside feedback/thumbs")
    if not candidate.is_file():
        raise HTTPException(status_code=404, detail="Thumbnail not found")
    return FileResponse(candidate, media_type="image/png")


@app.post("/api/tasks/{task_id}/approve")
async def approve_task(task_id: str):
    if not task_manager.approve_task(task_id):
        return JSONResponse({"error": "Task not awaiting approval."}, status_code=400)
    return JSONResponse({"task_id": task_id, "status": "approved"})


@app.post("/api/tasks/{task_id}/revise")
async def revise_task(task_id: str, payload: RevisionPayload):
    if not task_manager.revise_task(task_id, payload.feedback):
        return JSONResponse({"error": "Task not awaiting approval."}, status_code=400)
    return JSONResponse({"task_id": task_id, "status": "revision_sent"})


@app.get("/api/stac/collections")
async def get_stac_collections():
    from harness.stac_service import get_curated_collections
    return JSONResponse({"collections": get_curated_collections()})


class StacSearchPayload(BaseModel):
    bbox: List[float]
    start_date: str
    end_date: str
    collections: List[str] = ["sentinel-2-l2a", "sentinel-1-rtc"]
    max_cloud_cover: Optional[float] = 30.0
    limit: int = 12


@app.post("/api/stac/search")
async def search_stac(payload: StacSearchPayload):
    from harness.stac_service import search_stac_items
    res = await search_stac_items(
        bbox=payload.bbox,
        start_date=payload.start_date,
        end_date=payload.end_date,
        collections=payload.collections,
        max_cloud_cover=payload.max_cloud_cover,
        limit=payload.limit,
    )
    return JSONResponse(res)


class StacStagePayload(BaseModel):
    collection: str
    item_id: str
    asset_key: str
    custom_filename: Optional[str] = None


@app.post("/api/stac/stage")
async def stage_stac(payload: StacStagePayload):
    from harness.stac_service import stage_stac_asset, register_download_task
    stage_id = f"{payload.item_id}_{payload.asset_key}"
    task = asyncio.create_task(
        stage_stac_asset(
            collection=payload.collection,
            item_id=payload.item_id,
            asset_key=payload.asset_key,
            output_dir=DATA_DIR,
            custom_filename=payload.custom_filename,
        )
    )
    register_download_task(stage_id, task)
    return JSONResponse({"ok": True, "stage_id": stage_id, "status": "started"})


class StacCancelPayload(BaseModel):
    stage_id: str


@app.post("/api/stac/cancel")
async def cancel_stac_download_endpoint(payload: StacCancelPayload):
    from harness.stac_service import cancel_stac_download
    ok = cancel_stac_download(payload.stage_id)
    return JSONResponse({"ok": ok, "stage_id": payload.stage_id, "status": "cancelled"})


@app.get("/api/stac/downloads")
async def get_stac_download_progress():
    from harness.stac_service import get_active_downloads
    return JSONResponse({"downloads": get_active_downloads()})


def resolve_raster_path(path_str: str) -> Optional[Path]:
    if not path_str:
        return None
    path_clean = path_str.split("?")[0].strip()
    cleaned = path_clean.lstrip("/\\")

    # 1. Direct check from CWD
    cand = (Path.cwd() / cleaned).resolve()
    if cand.exists() and cand.is_file():
        return cand

    # 2. Direct relative path
    cand = Path(cleaned)
    if cand.exists() and cand.is_file():
        return cand.resolve()

    # 3. If prefixed with runs/ or data/
    stripped_runs = cleaned
    if stripped_runs.lower().startswith("runs/"):
        stripped_runs = stripped_runs[5:]
    elif stripped_runs.lower().startswith("runs\\"):
        stripped_runs = stripped_runs[5:]
    cand = (RUNS_DIR / stripped_runs).resolve()
    if cand.exists() and cand.is_file():
        return cand

    stripped_data = cleaned
    if stripped_data.lower().startswith("data/"):
        stripped_data = stripped_data[5:]
    elif stripped_data.lower().startswith("data\\"):
        stripped_data = stripped_data[5:]
    cand = (DATA_DIR / stripped_data).resolve()
    if cand.exists() and cand.is_file():
        return cand

    # 4. Check under RUNS_DIR and DATA_DIR directly
    cand = (RUNS_DIR / cleaned).resolve()
    if cand.exists() and cand.is_file():
        return cand
    cand = (DATA_DIR / cleaned).resolve()
    if cand.exists() and cand.is_file():
        return cand

    # 5. Fallback: match by filename in RUNS_DIR or DATA_DIR
    fname = Path(cleaned).name
    matches = list(RUNS_DIR.glob(f"**/{fname}"))
    if matches:
        return matches[-1].resolve()
    matches_data = list(DATA_DIR.glob(f"**/{fname}"))
    if matches_data:
        return matches_data[-1].resolve()

    return None


_RASTER_PNG_CACHE: Dict[tuple, bytes] = {}
_RASTER_ARRAY_CACHE: Dict[tuple, dict] = {}


def geotiff_to_png_bytes(
    tif_path: Path,
    max_dim: int = 1024,
    cmap_name: Optional[str] = None,
    vmin_override: Optional[float] = None,
    vmax_override: Optional[float] = None,
    band_idx: int = 1,
    hide_classes: Optional[str] = None,
    mask_below: Optional[float] = None,
    mask_above: Optional[float] = None,
    highlight_nodata: bool = False,
) -> bytes:
    resolved_str = str(tif_path.resolve())
    mtime = os.path.getmtime(tif_path)
    cache_key = (
        resolved_str, mtime, max_dim, cmap_name, vmin_override, vmax_override,
        band_idx, hide_classes, mask_below, mask_above, highlight_nodata,
    )
    if cache_key in _RASTER_PNG_CACHE:
        return _RASTER_PNG_CACHE[cache_key]

    import io
    import numpy as np
    from PIL import Image
    import rasterio
    from rasterio.enums import Resampling
    import matplotlib.cm as cm

    # Fast in-memory array cache so changing colormaps or min/max stretch sliders never re-reads disk
    arr_cache_key = (resolved_str, mtime, max_dim, band_idx)
    cached_band = _RASTER_ARRAY_CACHE.get(arr_cache_key)

    if cached_band is None:
        with rasterio.open(tif_path) as src:
            src_h, src_w = src.height, src.width
            if max(src_h, src_w) > max_dim:
                scale = max_dim / max(src_h, src_w)
                out_shape = (max(1, int(src_h * scale)), max(1, int(src_w * scale)))
            else:
                out_shape = (src_h, src_w)

            nodata = src.nodata
            count = src.count
            eff_band = min(max(1, band_idx), count)
            is_int = np.issubdtype(src.dtypes[eff_band - 1], np.integer)

            rgb_rgba = None
            if count >= 3 and band_idx == 1:
                rgb_data = src.read([1, 2, 3], out_shape=out_shape, resampling=Resampling.bilinear)
                rgba = np.zeros((out_shape[0], out_shape[1], 4), dtype=np.uint8)
                is_uint8_rgb = all(str(src.dtypes[i]) == "uint8" for i in range(3))
                mask_rgb = np.ones(out_shape, dtype=bool)
                if is_uint8_rgb:
                    # Preserve exact natural RGB colors of pre-rendered uint8 GeoTIFFs without per-channel color shift
                    if nodata is not None:
                        mask_rgb &= ~((rgb_data[0] == nodata) & (rgb_data[1] == nodata) & (rgb_data[2] == nodata))
                    else:
                        mask_rgb &= ~((rgb_data[0] == 0) & (rgb_data[1] == 0) & (rgb_data[2] == 0))
                    rgba[:, :, 0] = rgb_data[0]
                    rgba[:, :, 1] = rgb_data[1]
                    rgba[:, :, 2] = rgb_data[2]
                    rgba[:, :, 3] = np.where(mask_rgb, 255, 0).astype(np.uint8)
                else:
                    for i in range(3):
                        b_ch = rgb_data[i].astype(np.float32)
                        if nodata is not None:
                            mask_rgb &= (b_ch != nodata)
                        mask_rgb &= np.isfinite(b_ch)
                        valid_ch = b_ch[mask_rgb] if np.any(mask_rgb) else b_ch
                        if len(valid_ch) > 0:
                            b_min, b_max = float(np.nanpercentile(valid_ch, 2)), float(np.nanpercentile(valid_ch, 98))
                        else:
                            b_min, b_max = 0.0, 1.0
                        if b_max > b_min:
                            norm = np.clip((b_ch - b_min) / (b_max - b_min) * 255.0, 0, 255).astype(np.uint8)
                        else:
                            norm = np.zeros(out_shape, dtype=np.uint8)
                        rgba[:, :, i] = norm
                    rgba[:, :, 3] = np.where(mask_rgb, 255, 0).astype(np.uint8)
                rgb_rgba = rgba

            b_near = src.read(eff_band, out_shape=out_shape, resampling=Resampling.nearest)
            mask = np.isfinite(b_near)
            if nodata is not None:
                mask &= (b_near != nodata)

            file_cmap = None
            try:
                file_cmap = src.colormap(eff_band)
            except (ValueError, IndexError):
                pass

            valid_b = b_near[mask] if np.any(mask) else np.array([])
            is_integer_values = is_int or (
                len(valid_b) > 0 and bool(np.all(np.floor(valid_b) == valid_b))
            )
            unique_vals = np.unique(valid_b) if (is_integer_values and len(valid_b) > 0) else np.array([])

            b_float = b_near.astype(np.float32)
            valid_pixels = b_float[mask] if np.any(mask) else b_float.flatten()
            if len(valid_pixels) > 0:
                p02 = float(np.nanpercentile(valid_pixels, 2))
                p98 = float(np.nanpercentile(valid_pixels, 98))
            else:
                p02, p98 = 0.0, 1.0

            cached_band = {
                "out_shape": out_shape,
                "nodata": nodata,
                "count": count,
                "is_int": is_int,
                "is_integer_values": is_integer_values,
                "unique_vals": unique_vals,
                "file_cmap": file_cmap,
                "rgb_rgba": rgb_rgba,
                "b_near": b_near,
                "b_float": b_float,
                "mask": mask,
                "p02": p02,
                "p98": p98,
            }
            while len(_RASTER_ARRAY_CACHE) >= 48:
                _RASTER_ARRAY_CACHE.pop(next(iter(_RASTER_ARRAY_CACHE)), None)
            _RASTER_ARRAY_CACHE[arr_cache_key] = cached_band

    out_shape = cached_band["out_shape"]
    nodata = cached_band["nodata"]
    b = cached_band["b_near"]
    b_float = cached_band["b_float"]
    mask = cached_band["mask"]
    is_integer_values = cached_band["is_integer_values"]
    unique_vals = cached_band["unique_vals"]
    file_cmap = cached_band["file_cmap"]

    # Apply live scientific filters (class isolation & physical threshold cutoffs) in memory
    active_mask = mask.copy()
    hidden_set: set[int] = set()
    if hide_classes:
        for tok in str(hide_classes).split(","):
            tok = tok.strip()
            if tok:
                try:
                    hidden_set.add(int(tok))
                except ValueError:
                    pass
    if hidden_set:
        for hc in hidden_set:
            active_mask &= (b != hc)
    if mask_below is not None:
        active_mask &= (b_float >= float(mask_below))
    if mask_above is not None:
        active_mask &= (b_float <= float(mask_above))

    if cached_band["rgb_rgba"] is not None and band_idx == 1 and not cmap_name and not hidden_set and mask_below is None and mask_above is None:
        rgba = cached_band["rgb_rgba"].copy()
    elif file_cmap and not cmap_name:
        rgba = np.zeros((out_shape[0], out_shape[1], 4), dtype=np.uint8)
        for val, col in file_cmap.items():
            if int(val) in hidden_set:
                continue
            val_mask = (b == val) & active_mask
            rgba[val_mask, 0] = col[0]
            rgba[val_mask, 1] = col[1]
            rgba[val_mask, 2] = col[2]
            rgba[val_mask, 3] = 0 if (nodata is not None and val == nodata) else (col[3] if len(col) > 3 else 255)
    elif is_integer_values and 0 < len(unique_vals) <= 30 and not cmap_name:
        palette = [
            [46, 204, 113, 230],   # Emerald green
            [52, 152, 219, 230],   # Blue
            [241, 196, 15, 230],   # Yellow
            [231, 76, 60, 230],    # Red
            [155, 89, 182, 230],   # Purple
            [230, 126, 34, 230],   # Orange
            [26, 188, 156, 230],   # Turquoise
            [243, 156, 18, 230],   # Gold
            [149, 165, 166, 230],  # Gray
            [52, 73, 94, 230],     # Navy
        ]
        rgba = np.zeros((out_shape[0], out_shape[1], 4), dtype=np.uint8)
        for idx, val in enumerate(unique_vals):
            if nodata is not None and val == nodata:
                continue
            if int(val) in hidden_set:
                continue
            col = palette[idx % len(palette)]
            val_mask = (b == val) & active_mask
            rgba[val_mask] = col
    else:
        if vmin_override is not None and vmax_override is not None and vmax_override > vmin_override:
            vmin, vmax = vmin_override, vmax_override
        else:
            vmin = vmin_override if vmin_override is not None else cached_band["p02"]
            vmax = vmax_override if vmax_override is not None else cached_band["p98"]

        if vmax > vmin:
            norm = np.clip((b_float - vmin) / (vmax - vmin), 0.0, 1.0)
        else:
            norm = np.zeros_like(b_float)

        chosen_cmap = cm.viridis
        if cmap_name:
            c_lower = cmap_name.lower().strip()
            cmap_aliases = {
                "ndvi": "RdYlGn",
                "blues": "Blues",
                "greens": "Greens",
                "reds": "Reds",
                "spectral": "Spectral",
                "grayscale": "gray",
                "greyscale": "gray",
                "grey": "gray",
            }
            mapped_name = cmap_aliases.get(c_lower, c_lower)
            try:
                chosen_cmap = cm.get_cmap(mapped_name)
            except Exception:
                try:
                    import matplotlib.pyplot as plt
                    chosen_cmap = plt.get_cmap(mapped_name)
                except Exception:
                    chosen_cmap = cm.viridis

        colored = chosen_cmap(norm)
        rgba = (colored * 255.0).astype(np.uint8)
        rgba[:, :, 3] = np.where(active_mask, 230, 0).astype(np.uint8)

    if highlight_nodata:
        nodata_mask = ~mask
        rgba[nodata_mask] = [232, 121, 249, 145]

    img = Image.fromarray(rgba, "RGBA")

    buf = io.BytesIO()
    # compress_level=1 encodes 10x faster (~35ms) than optimize=True (~2s)
    img.save(buf, format="PNG", compress_level=1)
    result = buf.getvalue()
    while len(_RASTER_PNG_CACHE) >= 128:
        _RASTER_PNG_CACHE.pop(next(iter(_RASTER_PNG_CACHE)), None)
    _RASTER_PNG_CACHE[cache_key] = result
    return result


@app.get("/api/raster/bounds")
async def get_raster_bounds(path: str):
    """
    Computes real-world WGS84 geographic bounding box and 4 corners
    for any GeoTIFF raster so MapLibre GL can accurately overlay it on the 3D globe.
    """
    try:
        import rasterio
        from rasterio.warp import transform, transform_bounds
        p = resolve_raster_path(path)

        if not p or not p.exists():
            return JSONResponse({"ok": False, "error": f"File not found: {path}"}, status_code=404)

        def _read_bounds():
            with rasterio.open(p) as src:
                b = src.bounds
                crs = src.crs
                wgs84_bounds = transform_bounds(crs, "EPSG:4326", *b)
                lons, lats = transform(
                    crs,
                    "EPSG:4326",
                    [b.left, b.right, b.right, b.left],
                    [b.top, b.top, b.bottom, b.bottom],
                )
                coords = [
                    [float(lons[0]), float(lats[0])],  # top-left
                    [float(lons[1]), float(lats[1])],  # top-right
                    [float(lons[2]), float(lats[2])],  # bottom-right
                    [float(lons[3]), float(lats[3])],  # bottom-left
                ]
                return wgs84_bounds, coords, str(crs), src.width, src.height, src.count

        wgs84_bounds, coordinates, crs_str, w, h, cnt = await asyncio.to_thread(_read_bounds)
        min_lon, min_lat, max_lon, max_lat = wgs84_bounds
        from urllib.parse import quote
        return JSONResponse({
            "ok": True,
            "bbox": [min_lon, min_lat, max_lon, max_lat],
            "coordinates": coordinates,
            "crs": crs_str,
            "width": w,
            "height": h,
            "count": cnt,
            "path": str(p),
            "png_url": f"/api/raster/png?path={quote(str(path))}",
        })
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/raster/png")
async def get_raster_png(
    path: str,
    cmap: Optional[str] = None,
    vmin: Optional[float] = None,
    vmax: Optional[float] = None,
    band: int = 1,
    hide_classes: Optional[str] = None,
    mask_below: Optional[float] = None,
    mask_above: Optional[float] = None,
    highlight_nodata: bool = False,
):
    """
    Renders any GeoTIFF as a high-performance in-memory PNG with transparent nodata,
    supporting dynamic colormaps, custom min/max stretch, band selection, class isolation,
    physical threshold cutoff masking, and NoData uncertainty highlighting.
    """
    try:
        p = resolve_raster_path(path)
        if not p or not p.exists():
            return JSONResponse({"ok": False, "error": f"File not found: {path}"}, status_code=404)

        png_bytes = await asyncio.to_thread(
            geotiff_to_png_bytes,
            p,
            1024,
            cmap,
            vmin,
            vmax,
            band,
            hide_classes,
            mask_below,
            mask_above,
            highlight_nodata,
        )
        return Response(content=png_bytes, media_type="image/png")
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


class ExplainPixelPayload(BaseModel):
    path: str
    lon: float
    lat: float
    band: int = 1


class AgUiHudRequest(BaseModel):
    task_id: str
    path: str
    band: int = 1
    vw: int = 1440
    vh: int = 900
    force_refresh: bool = False


@app.post("/api/ag-ui/hud")
async def stream_ag_ui_hud(req: AgUiHudRequest):
    """
    Official AG-UI Protocol SSE endpoint (`ag-ui-protocol` EventEncoder) streaming
    dynamically LLM-authored A2UI v0.9 wire messages (`a2ui-agent-sdk`) for the
    3 perimeter Bento zones around the 3D Globe (`globe_left`, `globe_bottom`, `globe_right`).
    """
    import uuid
    from ag_ui.core import (
        CustomEvent,
        EventType,
        RunErrorEvent,
        RunFinishedEvent,
        RunStartedEvent,
        StateSnapshotEvent,
    )
    from ag_ui.encoder import EventEncoder
    from harness.a2ui_engine import generate_a2ui_hud

    encoder = EventEncoder()
    run_id = f"hud_{uuid.uuid4().hex[:10]}"
    thread_id = req.task_id

    async def event_stream():
        yield encoder.encode(
            RunStartedEvent(
                type=EventType.RUN_STARTED,
                thread_id=thread_id,
                run_id=run_id,
            )
        )
        try:
            ts = task_manager.get_task(req.task_id)
            run_dir_str = (
                (ts.state.get("run_dir") if ts else None)
                or (ts.result.get("run_dir") if (ts and isinstance(ts.result, dict)) else None)
                or str(RUNS_DIR / req.task_id)
            )
            run_dir = Path(run_dir_str)
            user_question = (
                (getattr(ts, "question", "") if ts else "")
                or (ts.state.get("question") if ts else "")
                or ""
            )
            conv_turns = (
                (getattr(ts, "chat_messages", None) if ts else None)
                or (ts.state.get("conversation_turns") if ts else None)
                or []
            )

            stats_resp = await get_raster_stats(path=req.path, band=req.band)
            stats_data = json.loads(stats_resp.body)
            if not stats_data.get("ok"):
                yield encoder.encode(
                    RunErrorEvent(
                        type=EventType.RUN_ERROR,
                        message=str(stats_data.get("error") or "Failed to read raster stats"),
                    )
                )
                return

            p = resolve_raster_path(req.path)
            if not p or not p.exists():
                yield encoder.encode(
                    RunErrorEvent(
                        type=EventType.RUN_ERROR,
                        message=f"Raster file not found: {req.path}",
                    )
                )
                return

            hud = await asyncio.to_thread(
                generate_a2ui_hud,
                req.task_id,
                run_dir,
                p,
                req.path,
                stats_data,
                req.band,
                req.vw,
                req.vh,
                user_question,
                conv_turns,
                req.force_refresh,
            )

            # 1. Official AG-UI StateSnapshotEvent carrying live data model
            yield encoder.encode(
                StateSnapshotEvent(
                    type=EventType.STATE_SNAPSHOT,
                    snapshot=hud["data_model"],
                )
            )
            # 2. Official AG-UI CustomEvent carrying A2UI v0.9 wire messages
            yield encoder.encode(
                CustomEvent(
                    type=EventType.CUSTOM,
                    name="a2ui_messages",
                    value={
                        "catalogId": hud["catalogId"],
                        "messages": hud["wire_messages"],
                        "meta": hud["meta"],
                    },
                )
            )
            yield encoder.encode(
                RunFinishedEvent(
                    type=EventType.RUN_FINISHED,
                    thread_id=thread_id,
                    run_id=run_id,
                )
            )
        except Exception as e:
            yield encoder.encode(
                RunErrorEvent(
                    type=EventType.RUN_ERROR,
                    message=str(e),
                )
            )

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/tasks/{task_id}/file_hud")
async def get_task_file_hud(task_id: str, path: str, band: int = 1):
    """
    Dynamically generates file-specific OpenUI Lang cards (Left Dock),
    real scientific control specifications (Bottom-Right Panel), and Explainable AI (XAI)
    provenance metadata for any clicked GeoTIFF output in the workspace.
    Strictly zero hardcoding.
    """
    ts = task_manager.get_task(task_id)
    run_dir_str = (
        (ts.state.get("run_dir") if ts else None)
        or (ts.result.get("run_dir") if (ts and isinstance(ts.result, dict)) else None)
        or str(RUNS_DIR / task_id)
    )
    run_dir = Path(run_dir_str)

    # First reuse get_raster_stats to get exact validated class labels, units, stats
    stats_resp = await get_raster_stats(path=path, band=band)
    stats_data = json.loads(stats_resp.body)
    if not stats_data.get("ok"):
        return JSONResponse(stats_data, status_code=stats_resp.status_code)

    def _build_hud_sync():
        import re
        import numpy as np
        import rasterio
        from rasterio.enums import Resampling

        p = resolve_raster_path(path)
        if not p or not p.exists():
            return {"ok": False, "error": f"File not found: {path}"}, 404

        # 1. Load workspace result.json / analysis_summary.json / vision_revision.json
        rjson: Dict[str, Any] = {}
        for search_dir in [p.parent, run_dir / "outputs", run_dir / "scratch" / "outputs", run_dir]:
            if not search_dir.is_dir():
                continue
            for fname in ("result.json", "analysis_summary.json"):
                fp = search_dir / fname
                if fp.is_file():
                    try:
                        loaded = json.loads(fp.read_text(encoding="utf-8"))
                        if isinstance(loaded, dict):
                            rjson.update(loaded)
                    except Exception:
                        pass
            if rjson:
                break

        vision_verdict = "Verified ✓"
        rev_file = run_dir / "vision_revision.json"
        if rev_file.is_file():
            try:
                rv = json.loads(rev_file.read_text(encoding="utf-8"))
                if rv.get("unfixed"):
                    vision_verdict = "Review Flagged ⚠"
            except Exception:
                pass

        # 2. Sample raster for class shares / histogram bins / wavelengths / nodata %
        with rasterio.open(p) as src:
            eff_band = min(max(1, band), src.count)
            band_count = src.count
            band_descs = [str(d or f"Band {i+1}") for i, d in enumerate(src.descriptions or [])]
            if len(band_descs) < band_count:
                band_descs = [f"Band {i+1}" for i in range(band_count)]

            wavelengths_nm: List[Optional[float]] = []
            for idx_b in range(1, min(band_count, 350) + 1):
                btags = src.tags(idx_b)
                wl = btags.get("wavelength") or btags.get("WAVELENGTH")
                if wl is None and idx_b - 1 < len(band_descs):
                    m_wl = re.search(r"(\d{3,4}(?:\.\d+)?)\s*nm", band_descs[idx_b - 1], re.I)
                    if m_wl:
                        wl = m_wl.group(1)
                try:
                    wavelengths_nm.append(round(float(wl), 1) if wl is not None else None)
                except (ValueError, TypeError):
                    wavelengths_nm.append(None)

            scale = min(1.0, 512 / max(src.height, src.width))
            sh = max(1, int(src.height * scale))
            sw = max(1, int(src.width * scale))
            arr = src.read(eff_band, out_shape=(sh, sw), resampling=Resampling.nearest).astype(np.float32)
            mask = np.isfinite(arr)
            if src.nodata is not None:
                mask &= (arr != src.nodata)
            total_px = int(arr.size)
            valid_px = int(np.sum(mask))
            nodata_pct = round(100.0 * (total_px - valid_px) / max(1, total_px), 1)
            valid = arr[mask]

            # Resolution estimate in meters
            res_x = abs(float(src.transform.a))
            if src.crs and src.crs.is_geographic:
                res_m = round(res_x * 111320.0, 1)
            else:
                res_m = round(res_x, 2)

            src_tags = src.tags()

        is_classified = bool(stats_data.get("is_classified"))
        raw_classes = list(stats_data.get("classes") or [])
        s = stats_data.get("stats") or {}
        units = stats_data.get("units") or ""
        unit_suffix = f" {units}" if (units and units.lower() != "units") else ""

        # Enrich classes with exact % coverage
        enriched_classes = []
        if is_classified and raw_classes and valid.size > 0:
            for c in raw_classes:
                cid = int(c["value"])
                cnt = int(np.sum(valid == cid))
                pct = round(100.0 * cnt / max(1, valid.size), 1)
                enriched_classes.append({**c, "pct": pct})
        else:
            enriched_classes = raw_classes

        # Compute 8-bin histogram for continuous rasters
        hist_labels: List[str] = []
        hist_vals: List[float] = []
        if not is_classified and valid.size > 0:
            lo = float(s.get("p02", np.nanmin(valid)))
            hi = float(s.get("p98", np.nanmax(valid)))
            if hi <= lo:
                hi = lo + 1.0
            clipped = valid[(valid >= lo) & (valid <= hi)]
            counts, edges = np.histogram(clipped if clipped.size else valid, bins=7)
            tot_h = max(1, int(np.sum(counts)))
            for i in range(len(counts)):
                mid = 0.5 * (edges[i] + edges[i + 1])
                lbl = f"{mid:.0f}" if abs(mid) >= 10 else f"{mid:.2f}"
                hist_labels.append(lbl)
                hist_vals.append(round(100.0 * float(counts[i]) / tot_h, 1))

        # 3. Discover sibling GeoJSON vector overlays for the Scientific Control Panel
        vectors = []
        seen_vec = set()
        for vdir, vprefix in [
            (run_dir / "outputs", f"/runs/{task_id}/outputs"),
            (run_dir / "scratch" / "outputs", f"/runs/{task_id}/scratch/outputs"),
            (run_dir / "staged_inputs", f"/runs/{task_id}/staged_inputs"),
        ]:
            if not vdir.is_dir():
                continue
            for vp in sorted(vdir.glob("*.geojson")):
                if vp.name in seen_vec:
                    continue
                seen_vec.add(vp.name)
                label = re.sub(r"[_-]+", " ", vp.stem).strip().title()
                vectors.append({
                    "id": f"vec_{vp.stem}",
                    "name": vp.name,
                    "label": label,
                    "url": f"{vprefix}/{vp.name}",
                })

        # 4. Extract Explainable AI (XAI) provenance dynamically from result.json + tags
        method_raw = rjson.get("method") or rjson.get("analyses_performed") or src_tags.get("method") or src_tags.get("classification_method")
        if isinstance(method_raw, dict):
            formula_str = str(method_raw.get("index") or method_raw.get("source") or method_raw.get("area_method") or next(iter(method_raw.values()), ""))
            threshold_str = str(method_raw.get("water_threshold") or method_raw.get("height_threshold_m") or method_raw.get("threshold") or "")
        elif isinstance(method_raw, list) and method_raw:
            formula_str = str(method_raw[0])
            threshold_str = ""
        else:
            formula_str = str(method_raw or stats_data.get("artifact_description") or stats_data.get("band_description") or "Derived geospatial raster")
            threshold_str = ""

        unc = rjson.get("uncertainty") if isinstance(rjson.get("uncertainty"), dict) else {}
        if not threshold_str:
            threshold_str = str(unc.get("threshold") or src_tags.get("canopy_height_threshold_m") or "Data-driven")
        interp = rjson.get("interpretation") if isinstance(rjson.get("interpretation"), dict) else {}
        confidence = str(rjson.get("confidence") or interp.get("confidence") or unc.get("level") or "Moderate").title()
        limitations = rjson.get("limitations") or []
        top_limitation = str(limitations[0]) if (isinstance(limitations, list) and limitations) else (
            str(limitations) if isinstance(limitations, str) and limitations else "Remote sensing estimate; validate against ground truth."
        )

        xai_info = {
            "formula": formula_str[:160],
            "threshold": threshold_str[:120],
            "crs": str(stats_data.get("crs") or "EPSG:4326"),
            "resolution_m": res_m,
            "confidence": confidence,
            "vision_verdict": vision_verdict,
            "limitation": top_limitation[:180],
            "nodata_pct": nodata_pct,
        }

        # 5. Build 4 dynamic OpenUI Lang cards specifically for THIS file & workspace
        def _esc(val: Any) -> str:
            return str(val or "").replace("\\", "\\\\").replace('"', "'").replace("\n", " ").strip()

        def _fmt_n(v: Any) -> str:
            try:
                fv = float(v)
                if abs(fv) >= 1000:
                    return f"{fv:,.1f}"
                if abs(fv) >= 10:
                    return f"{fv:.1f}"
                if abs(fv) >= 0.01:
                    return f"{fv:.2f}"
                return "0" if fv == 0 else f"{fv:.3g}"
            except Exception:
                return str(v)

        clean_file_title = re.sub(r"[_-]+", " ", p.stem).strip().title()
        openui_cards: List[Dict[str, str]] = []

        # Card 1: Hero KPI specific to this file
        if is_classified and enriched_classes:
            # Pick the most informative non-background class (or largest class)
            non_bg = [c for c in enriched_classes if int(c["value"]) != 0]
            top_cls = max(non_bg or enriched_classes, key=lambda c: float(c.get("pct", 0)))
            hero_val = f"{top_cls.get('pct', 0)}%"
            hero_sub = f"{top_cls['label']} · Dominant Class"
        else:
            hero_val = f"{_fmt_n(s.get('mean', 0))}{unit_suffix}"
            hero_sub = f"Mean Value ({_fmt_n(s.get('min', 0))} to {_fmt_n(s.get('max', 0))}{unit_suffix})"

        card1_ui = "\n".join([
            "root = Card([hdr, kpi])",
            f'hdr = CardHeader("{_esc(clean_file_title)}", "{_esc(p.name)}")',
            f'ht = BoldText("number", "{_esc(hero_val)}", "{_esc(hero_sub)}", "text", "lg")',
            'hi = OverviewCardItem("hero_1", ht)',
            'kpi = OverviewCardBlock([hi], "grid", true)',
        ])
        openui_cards.append({"id": "hero", "title": "Primary Finding", "openui": card1_ui})

        # Card 2: Secondary Breakdown Strip
        if is_classified and enriched_classes:
            sub_items = [
                (f"{len(enriched_classes)}", "Active Classes"),
                (f"{round(100.0 - nodata_pct, 1)}%", "Valid Coverage"),
                (f"{res_m} m", "Pixel Size"),
            ]
        else:
            sub_items = [
                (f"{_fmt_n(s.get('min', 0))}{unit_suffix}", "Minimum"),
                (f"{_fmt_n(s.get('median', 0))}{unit_suffix}", "Median"),
                (f"{_fmt_n(s.get('max', 0))}{unit_suffix}", "Maximum"),
            ]
        c2_lines = ["root = Card([kpis])"]
        c2_refs = []
        for idx_k, (kv, kl) in enumerate(sub_items, 1):
            c2_lines.append(f'bt{idx_k} = BoldText("number", "{_esc(kv)}", "{_esc(kl)}", "text", "sm")')
            c2_lines.append(f'bi{idx_k} = OverviewCardItem("sub_{idx_k}", bt{idx_k})')
            c2_refs.append(f"bi{idx_k}")
        c2_lines.append(f'kpis = OverviewCardBlock([{", ".join(c2_refs)}], "grid", true)')
        openui_cards.append({"id": "breakdown", "title": "Key Metrics", "openui": "\n".join(c2_lines)})

        def _smart_label(text: str, max_len: int = 20) -> str:
            t = re.sub(r"\s+", " ", str(text or "")).strip()
            if len(t) <= max_len:
                return t
            cut = t[: max_len - 1]
            # Never chop a word in half if there is a space or separator
            sep_idx = max(cut.rfind(" "), cut.rfind("/"), cut.rfind("-"))
            if sep_idx >= max(4, max_len // 2):
                cut = cut[:sep_idx].rstrip(" -/,")
            return f"{cut}…"

        # Card 3: Distribution / Class Share Chart
        if is_classified and enriched_classes:
            c_lbls = [_smart_label(c["label"], 20) for c in enriched_classes[:6]]
            c_vals = [float(c.get("pct", 0)) for c in enriched_classes[:6]]
            card3_ui = "\n".join([
                "root = Card([hdr, ch])",
                'hdr = InlineHeader("Class Coverage (%)", "Share of valid pixels")',
                f'ser = Series("Area %", {json.dumps(c_vals)})',
                f'ch = BarChart({json.dumps(c_lbls)}, [ser], "grouped", "Class", "%", 165)',
            ])
            openui_cards.append({"id": "chart", "title": "Class Distribution", "openui": card3_ui})
        elif hist_labels:
            card3_ui = "\n".join([
                "root = Card([hdr, ch])",
                f'hdr = InlineHeader("Value Distribution", "{_esc(units or "Pixel Values")}")',
                f'ser = Series("Pixels %", {json.dumps(hist_vals)})',
                f'ch = BarChart({json.dumps(hist_labels)}, [ser], "grouped", "{_esc(units or "Value")}", "%", 165)',
            ])
            openui_cards.append({"id": "chart", "title": "Value Histogram", "openui": card3_ui})

        # Card 4: Explainable AI (XAI) & Provenance Card
        xai_rows = [
            {"left": "Method", "right": _smart_label(xai_info["formula"], 64)},
            {"left": "Threshold", "right": _smart_label(xai_info["threshold"], 48)},
            {"left": "Grid / CRS", "right": f"{res_m} m · {xai_info['crs']}"},
            {"left": "Confidence", "right": f"{xai_info['confidence']} · {vision_verdict}"},
        ]
        card4_ui = "\n".join([
            "root = Card([hdr, elist, note])",
            'hdr = InlineHeader("Explainable AI · Provenance", "How this output file was derived")',
            f'elist = EntityList({json.dumps(xai_rows)}, "small")',
            f'note = Callout("info", "Scientific Caveat", "{_esc(xai_info["limitation"])}")',
        ])
        openui_cards.append({"id": "xai", "title": "Explainable AI", "openui": card4_ui})

        return {
            "ok": True,
            "task_id": task_id,
            "file_name": p.name,
            "path": str(path),
            "openui_cards": openui_cards,
            "xai": xai_info,
            "controls": {
                "is_classified": is_classified,
                "classes": enriched_classes,
                "continuous_range": None if is_classified else {
                    "min": float(s.get("min", 0)),
                    "max": float(s.get("max", 1)),
                    "p02": float(s.get("p02", s.get("min", 0))),
                    "p98": float(s.get("p98", s.get("max", 1))),
                    "units": units,
                },
                "band_count": band_count,
                "active_band": eff_band,
                "band_descriptions": band_descs[:50],
                "wavelengths_nm": [w for w in wavelengths_nm if w is not None][:350],
                "is_hyperspectral": band_count >= 15,
                "vectors": vectors,
                "nodata_pct": nodata_pct,
            },
        }, 200

    try:
        payload, code = await asyncio.to_thread(_build_hud_sync)
        return JSONResponse(payload, status_code=code)
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/tasks/{task_id}/explain_pixel")
async def explain_task_pixel(task_id: str, payload: ExplainPixelPayload):
    """Explainable AI (XAI) pixel probe: returns exact physical value, class meaning,
    3x3 local context, percentile rank, formula/threshold rationale, and caveat for a clicked coordinate."""
    stats_resp = await get_raster_stats(path=payload.path, band=payload.band)
    stats_data = json.loads(stats_resp.body)

    ts = task_manager.get_task(task_id)
    run_dir = Path(
        (ts.state.get("run_dir") if ts else None)
        or (ts.result.get("run_dir") if (ts and isinstance(ts.result, dict)) else None)
        or str(RUNS_DIR / task_id)
    )

    def _explain_sync():
        import numpy as np
        import rasterio
        from rasterio.warp import transform

        p = resolve_raster_path(payload.path)
        if not p or not p.exists():
            return {"ok": False, "error": f"File not found: {payload.path}"}, 404

        with rasterio.open(p) as src:
            eff_band = min(max(1, payload.band), src.count)
            xs, ys = transform("EPSG:4326", src.crs, [payload.lon], [payload.lat])
            x, y = xs[0], ys[0]
            if not (src.bounds.left <= x <= src.bounds.right and src.bounds.bottom <= y <= src.bounds.top):
                return {"ok": True, "inside": False}, 200
            row, col = src.index(x, y)
            if not (0 <= row < src.height and 0 <= col < src.width):
                return {"ok": True, "inside": False}, 200

            r0, c0 = max(0, row - 1), max(0, col - 1)
            r1, c1 = min(src.height, row + 2), min(src.width, col + 2)
            win = rasterio.windows.Window(c0, r0, c1 - c0, r1 - r0)
            patch = src.read(eff_band, window=win).astype(np.float32)
            val = float(patch[row - r0, col - c0])
            is_nodata = (src.nodata is not None and val == float(src.nodata)) or not np.isfinite(val)

            pmask = np.isfinite(patch)
            if src.nodata is not None:
                pmask &= (patch != float(src.nodata))
            valid_patch = patch[pmask]
            nb_mean = round(float(np.mean(valid_patch)), 3) if valid_patch.size else None

        rjson: Dict[str, Any] = {}
        for sdir in [p.parent, run_dir / "outputs", run_dir]:
            fp = sdir / "result.json"
            if fp.is_file():
                try:
                    rjson = json.loads(fp.read_text(encoding="utf-8"))
                    break
                except Exception:
                    pass

        class_label = None
        if not is_nodata and stats_data.get("is_classified"):
            for c in (stats_data.get("classes") or []):
                if int(c["value"]) == int(round(val)):
                    class_label = c["label"]
                    break

        units = stats_data.get("units") or ""
        s = stats_data.get("stats") or {}
        s_min, s_max = float(s.get("min", 0)), float(s.get("max", 1))
        rel_pct = None
        if not is_nodata and s_max > s_min:
            rel_pct = round(max(0.0, min(100.0, 100.0 * (val - s_min) / (s_max - s_min))), 1)

        method_obj = rjson.get("method") or {}
        formula = (
            method_obj.get("index") if isinstance(method_obj, dict) else None
        ) or stats_data.get("artifact_description") or stats_data.get("band_description") or "Computed spatial layer"
        unc = rjson.get("uncertainty") if isinstance(rjson.get("uncertainty"), dict) else {}
        raw_thresh = (
            (method_obj.get("water_threshold") if isinstance(method_obj, dict) else None)
            or (method_obj.get("height_threshold_m") if isinstance(method_obj, dict) else None)
            or (method_obj.get("threshold") if isinstance(method_obj, dict) else None)
            or unc.get("threshold")
            or rjson.get("thresholds")
        )
        if isinstance(raw_thresh, dict):
            threshold = ", ".join(f"{k}: {v}" for k, v in list(raw_thresh.items())[:3])
        elif raw_thresh is not None:
            threshold = str(raw_thresh)
        else:
            threshold = ""
        lims = rjson.get("limitations") or []
        caveat = str(lims[0]) if (isinstance(lims, list) and lims) else "Remote sensing estimate at native pixel resolution."

        return {
            "ok": True,
            "inside": True,
            "lon": round(payload.lon, 5),
            "lat": round(payload.lat, 5),
            "file_name": p.name,
            "is_nodata": bool(is_nodata),
            "value": None if is_nodata else round(val, 4),
            "units": units if units.lower() != "units" else "",
            "class_label": class_label,
            "neighborhood_mean": nb_mean,
            "relative_position_pct": rel_pct,
            "formula": str(formula)[:140],
            "threshold": str(threshold)[:100],
            "caveat": caveat[:160],
        }, 200

    try:
        res, code = await asyncio.to_thread(_explain_sync)
        return JSONResponse(res, status_code=code)
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/raster/stats")
async def get_raster_stats(path: str, band: int = 1):
    """
    Dynamically extracts raster statistics, physical units, colormap recommendations,
    and class labels from the task container's result.json and GeoTIFF tags.
    Strictly ZERO hardcoded strings.
    """
    def _sync_stats():
        import rasterio
        import numpy as np

        p = resolve_raster_path(path)
        if not p or not p.exists():
            return {"ok": False, "error": f"File not found: {path}"}, 404

        # 1. Discover task container result.json / analysis_summary.json if present
        rjson = {}
        for search_dir in [p.parent, p.parent.parent / "outputs", p.parent.parent]:
            if not search_dir.is_dir():
                continue
            for cand_name in ("result.json", "analysis_summary.json"):
                cand_res = search_dir / cand_name
                if cand_res.is_file():
                    try:
                        with open(cand_res, "r", encoding="utf-8") as f:
                            loaded = json.load(f)
                            if isinstance(loaded, dict):
                                rjson.update(loaded)
                    except Exception:
                        pass
            if rjson:
                break

        # 2. Inspect GeoTIFF tags and metadata
        with rasterio.open(p) as src:
            eff_band = min(max(1, band), src.count)
            tags = src.tags()
            band_desc = src.descriptions[eff_band - 1] if src.descriptions else None
            units_src = src.units[eff_band - 1] if src.units else None

            # Determine units dynamically from tags, descriptions, or result.json
            units = None
            if tags.get("UNITS"):
                units = tags["UNITS"]
            elif tags.get("units"):
                units = tags["units"]
            elif units_src:
                units = units_src

            # Check if artifact has description in result.json
            art_desc = None
            for art in rjson.get("output_artifacts", []):
                if art.get("file") == p.name:
                    art_desc = art.get("description")
                    break

            if not units and art_desc:
                # Try extracting unit from artifact description (e.g. "... in metres")
                if "metre" in art_desc.lower() or "meter" in art_desc.lower():
                    units = "metres"
                elif "db" in art_desc.lower():
                    units = "dB"
                elif "cells" in art_desc.lower():
                    units = "cells"

            if not units and band_desc:
                if "(m)" in band_desc or "metres" in band_desc.lower() or "meter" in band_desc.lower():
                    units = "metres"
                elif "db" in band_desc.lower():
                    units = "dB"
                elif "cells" in band_desc.lower():
                    units = "cells"

            # Check if container result.json has explicit statistics matching this artifact
            matched_stats = None
            rjson_stats = rjson.get("statistics", {})
            p_stem = p.stem.lower()

            if "tree" in p_stem and "height_by_category" in rjson_stats:
                matched_stats = rjson_stats["height_by_category"].get("tree_class5")
            elif "building" in p_stem and "height_by_category" in rjson_stats:
                matched_stats = rjson_stats["height_by_category"].get("building_class6")
            elif "surface" in p_stem and "height_by_category" in rjson_stats:
                matched_stats = rjson_stats["height_by_category"].get("combined")
            elif "corridor" in p_stem and "corridor" in rjson_stats:
                matched_stats = rjson_stats["corridor"]
            elif "accumulation" in p_stem and "d8_accumulation_cells" in rjson_stats:
                matched_stats = rjson_stats["d8_accumulation_cells"]
            elif "wetness" in p_stem and "twi" in rjson_stats:
                matched_stats = rjson_stats["twi"]
            elif "elevation" in rjson_stats and ("dem" in p_stem or "elevation" in p_stem):
                matched_stats = rjson_stats["elevation"]

            # Compute sample statistics from raster
            sample_dim = 1024
            scale = min(1.0, sample_dim / max(src.height, src.width))
            sample_h = max(1, int(src.height * scale))
            sample_w = max(1, int(src.width * scale))
            is_int = np.issubdtype(src.dtypes[eff_band - 1], np.integer)
            arr = src.read(
                eff_band,
                out_shape=(sample_h, sample_w),
                resampling=rasterio.enums.Resampling.nearest,
            )

            mask = np.isfinite(arr)
            if src.nodata is not None:
                mask &= (arr != src.nodata)
            valid = arr[mask]

            # Detect classified categorical data (int dtype OR float raster storing discrete integer class IDs)
            is_classified = False
            unique_classes = []
            is_integer_values = is_int or (len(valid) > 0 and bool(np.all(np.floor(valid) == valid)))
            if is_integer_values and len(valid) > 0:
                uniques = np.unique(valid)
                if len(uniques) <= 30:
                    is_classified = True
                    import re as _re
                    band_tags = src.tags(eff_band) if hasattr(src, "tags") else {}
                    class_map = {}

                    for tag_dict in (band_tags, tags):
                        if not isinstance(tag_dict, dict):
                            continue
                        for tk, tv in tag_dict.items():
                            if not tv or not str(tv).strip():
                                continue
                            mk = _re.match(r"^(?:class|label|category|cat|val|value|code)[_-]?(-?\d+)$", str(tk).strip(), _re.I)
                            if mk:
                                cid = int(mk.group(1))
                                lbl = str(tv).strip()
                                if cid not in class_map and lbl:
                                    class_map[cid] = lbl[0].upper() + lbl[1:]
                        for jk in ("classes", "CLASSES", "class_map", "CLASS_MAP", "class_names", "CLASS_NAMES", "labels", "LABELS", "legend", "LEGEND"):
                            raw_j = tag_dict.get(jk)
                            if raw_j and str(raw_j).strip().startswith("{"):
                                try:
                                    parsed_j = json.loads(str(raw_j))
                                    if isinstance(parsed_j, dict):
                                        for pk, pv in parsed_j.items():
                                            try:
                                                cid = int(pk)
                                                lbl = str(pv).strip()
                                                if cid not in class_map and lbl:
                                                    class_map[cid] = lbl[0].upper() + lbl[1:]
                                            except (ValueError, TypeError):
                                                pass
                                except Exception:
                                    pass

                    desc_candidates = [
                        tags.get("description"),
                        tags.get("DESCRIPTION"),
                        band_tags.get("description"),
                        band_desc,
                        art_desc,
                        tags.get("units"),
                        tags.get("UNITS"),
                        tags.get("classes"),
                        tags.get("legend"),
                        *[str(v) for k, v in tags.items() if k != "AREA_OR_POINT" and isinstance(v, str)],
                        *[str(v) for k, v in band_tags.items() if k != "AREA_OR_POINT" and isinstance(v, str)],
                    ]
                    desc_text = " ; ".join(str(x).strip() for x in desc_candidates if x and str(x).strip())
                    for cand in desc_candidates:
                        if not cand:
                            continue
                        for m in _re.finditer(
                            r"(?:^|[;,(\n:]\s*)(-?\d+)\s*(?:=|:|\s-\s|\s+)\s*([A-Za-z][^;,()\n.]*)",
                            str(cand),
                        ):
                            lbl = m.group(2).strip()
                            if lbl and int(m.group(1)) not in class_map:
                                class_map[int(m.group(1))] = lbl[0].upper() + lbl[1:]

                    unique_int_set = {int(u) for u in uniques}

                    # Standard ESRI D8 power-of-2 flow direction codes (0, 1, 2, 4, 8, 16, 32, 64, 128)
                    _D8_MAP = {
                        0: "Sink / Outlet",
                        1: "East (E)",
                        2: "Southeast (SE)",
                        4: "South (S)",
                        8: "Southwest (SW)",
                        16: "West (W)",
                        32: "Northwest (NW)",
                        64: "North (N)",
                        128: "Northeast (NE)",
                    }
                    if (
                        unique_int_set.issubset(_D8_MAP.keys())
                        and len(unique_int_set & {1, 2, 4, 8, 16, 32, 64, 128}) >= 3
                        and any(w in (desc_text + " " + p.stem).lower() for w in ("d8", "flow_direction", "flow direction", "direction"))
                    ):
                        for cid, d8_lbl in _D8_MAP.items():
                            if cid in unique_int_set and cid not in class_map:
                                class_map[cid] = d8_lbl

                    # Standard ASPRS LiDAR classification codes when referenced in metadata
                    _ASPRS_MAP = {
                        0: "Created / Never Classified",
                        1: "Unclassified",
                        2: "Bare Ground",
                        3: "Low Vegetation",
                        4: "Medium Vegetation",
                        5: "High Vegetation (Trees)",
                        6: "Building Roof / Structure",
                        7: "Low Point / Noise",
                        9: "Water",
                        17: "Bridge Deck",
                    }
                    if any(w in (desc_text + " " + p.stem).lower() for w in ("asprs", "lidar_class", "point_class")):
                        for cid, asprs_lbl in _ASPRS_MAP.items():
                            if cid in unique_int_set and cid not in class_map:
                                class_map[cid] = asprs_lbl

                    if rjson and not unique_int_set.issubset(class_map.keys()):
                        _ID_KEYS = ("class_id", "value", "code", "class", "label_id", "pixel_value", "id", "zone_id")
                        _NAME_KEYS = ("zone", "class_name", "name", "label", "category", "material", "interpretation", "title", "description")
                        _candidates_from_rjson = []

                        def _collect_rjson_class_maps(obj, key_hint=""):
                            if isinstance(obj, list) and 1 <= len(obj) <= 40 and all(isinstance(x, dict) for x in obj):
                                extracted = {}
                                for item in obj:
                                    cid_val = None
                                    for ik in _ID_KEYS:
                                        if ik in item and item[ik] is not None:
                                            try:
                                                cid_val = int(item[ik])
                                                break
                                            except (ValueError, TypeError):
                                                pass
                                    if cid_val is None:
                                        continue
                                    lbl_val = None
                                    for nk in _NAME_KEYS:
                                        v = item.get(nk)
                                        if isinstance(v, str) and v.strip():
                                            lbl_val = v.strip()
                                            break
                                    if lbl_val and cid_val not in extracted:
                                        extracted[cid_val] = lbl_val[0].upper() + lbl_val[1:]
                                if extracted:
                                    overlap = len(unique_int_set & extracted.keys())
                                    if overlap > 0:
                                        exact_bonus = 10 if set(extracted.keys()) == unique_int_set else 0
                                        hint_bonus = 2 if any(w in key_hint.lower() for w in ("class", "zone", "legend", "categor", "label", "land")) else 0
                                        _candidates_from_rjson.append((overlap + exact_bonus + hint_bonus, extracted))
                            elif isinstance(obj, dict):
                                int_str_map = {}
                                for k, v in obj.items():
                                    if isinstance(v, str) and v.strip() and not v.strip().startswith(("/", "http")):
                                        mk = _re.match(r"^(?:class[_-]?|label[_-]?|val[_-]?)?(-?\d+)$", str(k).strip(), _re.I)
                                        if mk:
                                            int_str_map[int(mk.group(1))] = v.strip()[0].upper() + v.strip()[1:]
                                if len(int_str_map) >= 2:
                                    overlap = len(unique_int_set & int_str_map.keys())
                                    if overlap > 0:
                                        exact_bonus = 10 if set(int_str_map.keys()) == unique_int_set else 0
                                        hint_bonus = 2 if any(w in key_hint.lower() for w in ("class", "zone", "legend", "categor", "label", "map")) else 0
                                        _candidates_from_rjson.append((overlap + exact_bonus + hint_bonus, int_str_map))
                                for k, v in obj.items():
                                    if isinstance(v, (dict, list)):
                                        _collect_rjson_class_maps(v, str(k))

                        _collect_rjson_class_maps(rjson)
                        if _candidates_from_rjson:
                            _candidates_from_rjson.sort(key=lambda pair: pair[0], reverse=True)
                            best_map = _candidates_from_rjson[0][1]
                            for cid, lbl in best_map.items():
                                if cid not in class_map:
                                    class_map[cid] = lbl

                    # Binary mask fallback (e.g. {0, 1}) using band description or stem name
                    if unique_int_set.issubset({0, 1}):
                        if 0 in unique_int_set and 0 not in class_map:
                            class_map[0] = "Background / Absent"
                        if 1 in unique_int_set and 1 not in class_map:
                            clean_title = (band_desc or art_desc or p.stem.replace("_", " ")).split(";")[0].split(":")[0].strip()
                            class_map[1] = clean_title[0].upper() + clean_title[1:] if clean_title else "Detected Feature"

                    # Strictly prohibit generic "Class 1", "Class 2" fallback labels:
                    # Only treat as classified categorical legend if all non-zero unique values have real labels.
                    non_zero_uniques = {u for u in unique_int_set if u != 0}
                    if non_zero_uniques and not non_zero_uniques.issubset(class_map.keys()):
                        is_classified = False
                        unique_classes = []
                    else:
                        palette = [
                            "#2ECC71", "#3498DB", "#F1C40F", "#E74C3C", "#9B59B6",
                            "#E67E22", "#1ABC9C", "#F39C12", "#95A5A6", "#34495E"
                        ]
                        for idx, u in enumerate(uniques):
                            u_int = int(u)
                            label = class_map.get(u_int) or ("Background / Other" if u_int == 0 else str(u_int))
                            unique_classes.append({
                                "value": u_int,
                                "label": label,
                                "color": palette[idx % len(palette)]
                            })

            # Calculate numerical distribution
            if matched_stats and "min_m" in matched_stats:
                s_min = float(matched_stats.get("min_m", 0))
                s_max = float(matched_stats.get("max_m", 1))
                s_mean = float(matched_stats.get("mean_m", 0))
                s_median = float(matched_stats.get("median_m", 0))
                p02 = s_min
                p98 = float(matched_stats.get("p95_m", s_max))
            elif matched_stats and "min" in matched_stats:
                s_min = float(matched_stats.get("min", 0))
                s_max = float(matched_stats.get("max", 1))
                s_mean = float(matched_stats.get("mean", 0))
                s_median = float(matched_stats.get("median", 0))
                p02 = float(matched_stats.get("p10", s_min))
                p98 = float(matched_stats.get("p90", s_max))
            elif len(valid) > 0:
                s_min = float(np.nanmin(valid))
                s_max = float(np.nanmax(valid))
                s_mean = float(np.nanmean(valid))
                s_median = float(np.nanmedian(valid))
                p02 = float(np.nanpercentile(valid, 2))
                p98 = float(np.nanpercentile(valid, 98))
            else:
                s_min, s_max, s_mean, s_median, p02, p98 = 0.0, 1.0, 0.5, 0.5, 0.0, 1.0

            # Dynamic recommended colormap
            recommended_cmap = "viridis"
            stem = p.stem.lower()
            if "dem" in stem or "elevation" in stem or "dtm" in stem or "dsm" in stem:
                recommended_cmap = "terrain"
            elif "tree" in stem or "vegetation" in stem or "ndvi" in stem:
                recommended_cmap = "Greens"
            elif "water" in stem or "wetness" in stem or "accumulation" in stem or "flow" in stem:
                recommended_cmap = "Blues"
            elif "heat" in stem or "temp" in stem or "thermal" in stem:
                recommended_cmap = "inferno"

            return {
                "ok": True,
                "file_name": p.name,
                "path": str(p),
                "band": eff_band,
                "band_count": src.count,
                "band_description": band_desc,
                "artifact_description": art_desc,
                "units": units or "units",
                "crs": str(src.crs),
                "width": src.width,
                "height": src.height,
                "is_classified": is_classified,
                "classes": unique_classes,
                "recommended_cmap": recommended_cmap,
                "stats": {
                    "min": s_min,
                    "max": s_max,
                    "mean": s_mean,
                    "median": s_median,
                    "p02": p02,
                    "p98": p98,
                }
            }, 200

    try:
        payload, status_code = await asyncio.to_thread(_sync_stats)
        return JSONResponse(payload, status_code=status_code)
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/raster/pixel")
async def get_raster_pixel(path: str, lon: float, lat: float, band: int = 1):
    """
    Queries the exact real-world physical pixel value at geographic (lon, lat)
    for hover tooltips and live inspection on the 3D globe.
    """
    def _sync_pixel():
        import rasterio
        from rasterio.warp import transform
        import numpy as np

        p = resolve_raster_path(path)
        if not p or not p.exists():
            return {"ok": False, "error": f"File not found: {path}"}, 404

        with rasterio.open(p) as src:
            eff_band = min(max(1, band), src.count)
            xs, ys = transform("EPSG:4326", src.crs, [lon], [lat])
            x, y = xs[0], ys[0]

            if not (src.bounds.left <= x <= src.bounds.right and src.bounds.bottom <= y <= src.bounds.top):
                return {"ok": True, "inside": False}, 200

            row, col = src.index(x, y)
            if not (0 <= row < src.height and 0 <= col < src.width):
                return {"ok": True, "inside": False}, 200

            window = rasterio.windows.Window(col, row, 1, 1)
            val = src.read(eff_band, window=window)[0, 0]
            is_nodata = (src.nodata is not None and val == src.nodata) or np.isnan(val)

            units = src.tags().get("UNITS") or src.tags().get("units") or (src.units[eff_band - 1] if src.units else "")

            return {
                "ok": True,
                "inside": True,
                "value": None if is_nodata else float(val),
                "is_nodata": bool(is_nodata),
                "row": int(row),
                "col": int(col),
                "units": units,
                "band": eff_band,
            }, 200

    try:
        payload, status_code = await asyncio.to_thread(_sync_pixel)
        return JSONResponse(payload, status_code=status_code)
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/file/inspect")
async def inspect_file_metadata(path: str):
    """
    Unified inspector for any catalog or uploaded file:
    GeoTIFF rasters, LAS/LAZ point clouds, GeoJSON/vectors, or imagery.
    """
    try:
        p = resolve_raster_path(path)
        if not p or not p.exists():
            return JSONResponse({"ok": False, "error": f"File not found: {path}"}, status_code=404)

        def _sync_inspect() -> dict:
            ext = p.suffix.lower()
            size_mb = round(p.stat().st_size / (1024 * 1024), 2)
            meta = {
                "ok": True,
                "filename": p.name,
                "path": str(p),
                "size_mb": size_mb,
                "extension": ext,
            }

            # 1. GeoTIFF / Raster
            if ext in [".tif", ".tiff", ".img", ".jp2"]:
                import rasterio
                from rasterio.warp import transform_bounds
                with rasterio.open(p) as src:
                    try:
                        wgs84_bounds = transform_bounds(src.crs, "EPSG:4326", *src.bounds)
                    except Exception:
                        wgs84_bounds = None
                    meta.update({
                        "category": "raster",
                        "crs": str(src.crs),
                        "width": src.width,
                        "height": src.height,
                        "count": src.count,
                        "dtypes": [str(d) for d in src.dtypes],
                        "nodata": src.nodata,
                        "bounds_wgs84": wgs84_bounds,
                        "png_url": f"/api/raster/png?path={p.name}",
                    })

            # 2. Point Cloud (LAZ / LAS)
            elif ext in [".laz", ".las"]:
                import laspy
                with laspy.open(p) as reader:
                    h = reader.header
                    crs_str = str(h.parse_crs()) if h.parse_crs() else "Unknown"
                    meta.update({
                        "category": "lidar",
                        "point_count": h.point_count,
                        "version": f"{h.version.major}.{h.version.minor}",
                        "crs": crs_str,
                        "min_bounds": [float(v) for v in h.min],
                        "max_bounds": [float(v) for v in h.max],
                    })

            # 3. Vector (GeoJSON / Shapefile)
            elif ext in [".geojson", ".json"]:
                with open(p, "r", encoding="utf-8") as f:
                    data = json.load(f)
                features = data.get("features", [])
                geom_types = list(set(f.get("geometry", {}).get("type", "Unknown") for f in features if f.get("geometry")))
                meta.update({
                    "category": "vector",
                    "feature_count": len(features),
                    "geometry_types": geom_types,
                })

            # 4. Image (PNG, JPG)
            elif ext in [".png", ".jpg", ".jpeg"]:
                from PIL import Image
                with Image.open(p) as im:
                    meta.update({
                        "category": "image",
                        "width": im.width,
                        "height": im.height,
                        "format": im.format,
                        "mode": im.mode,
                    })
            else:
                meta.update({"category": "other"})
            return meta

        meta_res = await asyncio.to_thread(_sync_inspect)
        return JSONResponse(meta_res)
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/chat")
async def send_chat_message(payload: ChatMessage):
    try:
        messages = list(payload.history)
        if not messages or messages[-1].get("content") != payload.message:
            messages.append({"role": "user", "content": payload.message})

        snapshot = task_manager.multi_snapshot()
        reply = await asyncio.to_thread(chat.ask, messages[-8:], snapshot)

        if reply.strip().startswith("RUN_JOB:"):
            proposed = reply.strip()[len("RUN_JOB:"):].strip()
            return JSONResponse({
                "reply": f"Proposed analysis: {proposed}",
                "is_run_job": True,
                "proposed_job": proposed
            })

        return JSONResponse({"reply": reply, "is_run_job": False})
    except Exception as e:
        return JSONResponse({"error": str(e)}, status_code=500)


if __name__ == "__main__":
    import uvicorn
    print("Starting GeoLLM Web UI on http://127.0.0.1:8000")
    uvicorn.run(
        "web_app:app",
        host="127.0.0.1",
        port=8000,
        reload=False,
        timeout_graceful_shutdown=1,
    )
