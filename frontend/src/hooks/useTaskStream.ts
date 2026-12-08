// Custom hooks to manage real-time SSE streaming for single or multi-container slots.
// Merges incremental tokens (thinking, text), tool execution lifecycles,
// STAC staging progress, and Vision QA inspection events into reactive state.

import { useState, useEffect, useRef, useCallback } from 'react';
import { TaskState, ActivityItem } from '@/types/task';
import { GeoLLMSSEEvent, TaskStatus } from '@/types/sse';
import { connectTaskStream, TaskStreamSubscription } from '@/services/sse';
import { api } from '@/services/api';
import { SupervisorFeedItem } from '@/components/SupervisorDrawer';

export const DEFAULT_TASK_STATE: TaskState = {
  status: 'idle',
  question: 'Slot idle — awaiting task assignment',
  step: 'Ready',
  elapsed: 0,
  plan: null,
  stacPreview: null,
  artifacts: [],
  attempt: null,
  activities: [],
};

export function reduceTaskSSEEvent(
  prev: TaskState,
  msg: GeoLLMSSEEvent
): TaskState {
  const eventType = msg.type;
  const activities = [...(prev.activities || [])];

  // 0. Start
  if (eventType === 'start') {
    // If replaying from event #1, reset activities cleanly so reconnects never duplicate historical events
    const shouldReset = msg.id === 1;
    return {
      ...prev,
      status: 'running',
      question: msg.question || prev.question,
      step: 'Starting analysis',
      error: null,
      answer: null,
      activities: shouldReset ? [] : activities,
    };
  }

  // 0b. Superseded finish (from auto-resumed run after crash)
  if ((eventType as string) === 'superseded_finish') {
    return {
      ...prev,
      step: 'Resuming container execution from checkpoint…',
    };
  }

  // 1. Text deltas
  if (eventType === 'text') {
    const delta = msg.delta !== undefined ? msg.delta : msg.text || '';
    if (!delta) return prev;

    const lastAct = activities[activities.length - 1];
    if (lastAct && lastAct.type === 'text' && 'text' in lastAct) {
      activities[activities.length - 1] = {
        ...lastAct,
        text: (lastAct.text || '') + delta,
      };
    } else {
      activities.push({
        type: 'text',
        text: delta,
        timestamp: Date.now(),
      });
    }

    return {
      ...prev,
      step: delta.trim() ? delta.trim().slice(0, 80) : prev.step,
      activities,
    };
  }

  // 2. Thinking deltas
  if (eventType === 'thinking') {
    const delta = msg.delta !== undefined ? msg.delta : msg.text || '';
    if (!delta) return prev;

    const lastAct = activities[activities.length - 1];
    if (lastAct && lastAct.type === 'thinking' && 'text' in lastAct) {
      activities[activities.length - 1] = {
        ...lastAct,
        text: (lastAct.text || '') + delta,
      };
    } else {
      activities.push({
        type: 'thinking',
        text: delta,
        timestamp: Date.now(),
      });
    }

    return {
      ...prev,
      step: 'Thinking…',
      activities,
    };
  }

  // 3. Tool execution start (deduplicate by toolCallId)
  if (eventType === 'tool_start') {
    const existingIdx = msg.toolCallId
      ? activities.findIndex((a) => a.type === 'tool' && a.id === msg.toolCallId)
      : -1;
    const toolItem: ActivityItem = {
      type: 'tool',
      id: msg.toolCallId,
      toolName: msg.toolName,
      args: msg.args,
      attempt: msg.attempt,
      code_attempt: msg.code_attempt,
      max_attempts: msg.max_attempts,
      running: true,
    };
    if (existingIdx >= 0) {
      activities[existingIdx] = toolItem;
    } else {
      activities.push(toolItem);
    }

    return {
      ...prev,
      attempt: msg.attempt || prev.attempt,
      code_attempt: msg.code_attempt || prev.code_attempt,
      max_attempts: msg.max_attempts || prev.max_attempts,
      step: `Running tool: ${msg.toolName}`,
      activities,
    };
  }

  // 4. Tool execution end
  if (eventType === 'tool_end') {
    const updatedActs = activities.map((act) => {
      if (act.type === 'tool' && (act.id === msg.toolCallId || act.running)) {
        return {
          ...act,
          running: false,
          ok: msg.ok,
          exit_code: msg.exit_code,
          duration_s: msg.duration_s,
          error: msg.error,
          stdout: msg.stdout,
        };
      }
      return act;
    });

    return {
      ...prev,
      step: `Tool ${msg.ok ? 'succeeded' : 'failed'} (exit ${msg.exit_code ?? '—'})`,
      activities: updatedActs,
    };
  }

  // 5. STAC Preview Ready (Human Approval Gate)
  if (eventType === 'stac_preview_ready' || eventType === 'stac_preview_proposed') {
    activities.push({
      type: 'stac_preview_ready',
      preview: msg.preview,
    });

    return {
      ...prev,
      status: 'pending_stac_approval',
      stacPreview: msg.preview,
      step: 'STAC satellite preview ready — review required',
      activities,
    };
  }

  // 6. STAC Download start (upsert by filename to prevent duplicates on server restart/resume)
  if (eventType === 'stac_download_start') {
    const existingIdx = activities.findIndex(
      (act) => act.type === 'stac_download' && act.filename === msg.filename
    );
    const nextItem: ActivityItem = {
      type: 'stac_download',
      filename: msg.filename,
      collection: msg.collection,
      item_id: msg.item_id,
      asset_key: msg.asset_key,
      date: msg.date,
      band_index: msg.band_index,
      total_bands: msg.total_bands,
      band_pct: 0,
      running: true,
    };
    if (existingIdx >= 0) {
      activities[existingIdx] = nextItem;
    } else {
      activities.push(nextItem);
    }

    return {
      ...prev,
      step: msg.total_bands
        ? `Downloading ${msg.filename} (${msg.band_index}/${msg.total_bands})…`
        : `Downloading ${msg.filename} at native resolution…`,
      activities,
    };
  }

  // 6b. STAC Download real-time progress
  if (eventType === 'stac_download_progress') {
    let matched = false;
    const updatedActs = activities.map((act) => {
      if (act.type === 'stac_download' && act.filename === msg.filename) {
        matched = true;
        return {
          ...act,
          running: true,
          band_index: msg.band_index ?? act.band_index,
          total_bands: msg.total_bands ?? act.total_bands,
          band_pct: msg.band_pct,
          overall_pct: msg.overall_pct,
          elapsed_s: msg.elapsed_s,
        };
      }
      return act;
    });

    if (!matched) {
      updatedActs.push({
        type: 'stac_download',
        filename: msg.filename,
        collection: msg.collection,
        item_id: msg.item_id,
        asset_key: msg.asset_key,
        date: msg.date,
        band_index: msg.band_index,
        total_bands: msg.total_bands,
        band_pct: msg.band_pct,
        overall_pct: msg.overall_pct,
        elapsed_s: msg.elapsed_s,
        running: true,
      });
    }

    return {
      ...prev,
      step: `Downloading ${msg.filename} (${msg.band_index ?? '?'}/${msg.total_bands ?? '?'} · ${msg.band_pct}%)`,
      activities: updatedActs,
    };
  }

  // 7. STAC Download done
  if (eventType === 'stac_download_done') {
    let matched = false;
    const updatedActs = activities.map((act) => {
      if (act.type === 'stac_download' && act.filename === msg.filename) {
        matched = true;
        return {
          ...act,
          running: false,
          ok: msg.ok,
          cached: msg.cached,
          band_index: msg.band_index ?? act.band_index,
          total_bands: msg.total_bands ?? act.total_bands,
          band_pct: msg.ok ? 100 : act.band_pct,
          path: msg.path,
          size_mb: msg.size_mb,
          width: msg.width,
          height: msg.height,
          resolution: msg.resolution,
          duration_s: msg.duration_s,
          error: msg.error,
        };
      }
      return act;
    });

    if (!matched) {
      updatedActs.push({
        type: 'stac_download',
        filename: msg.filename,
        collection: msg.collection,
        asset_key: msg.asset_key,
        date: msg.date,
        band_index: msg.band_index,
        total_bands: msg.total_bands,
        band_pct: msg.ok ? 100 : 0,
        cached: msg.cached,
        running: false,
        ok: msg.ok,
        path: msg.path,
        size_mb: msg.size_mb,
        width: msg.width,
        height: msg.height,
        resolution: msg.resolution,
        duration_s: msg.duration_s,
        error: msg.error,
      });
    }

    return {
      ...prev,
      step: msg.ok ? `Downloaded ${msg.filename}` : `Failed downloading ${msg.filename}`,
      activities: updatedActs,
    };
  }

  // 8. STAC Staged (reconcile any stale running downloads from pre-crash replay)
  if (eventType === 'stac_staged') {
    const stagedBasenames = new Set(
      (msg.files || []).map((p) => p.replace(/\\/g, '/').split('/').pop() || p)
    );
    const reconciled: ActivityItem[] = activities
      .filter((a) => a.type !== 'stac_staged')
      .map((act): ActivityItem => {
        if (act.type === 'stac_download' && act.running) {
          const isStaged = stagedBasenames.has(act.filename);
          return {
            ...act,
            running: false,
            ok: isStaged ? true : act.ok ?? false,
            band_pct: isStaged ? 100 : act.band_pct,
          };
        }
        return act;
      });
    reconciled.push({
      type: 'stac_staged',
      files: msg.files,
    });

    return {
      ...prev,
      files: msg.files,
      step: `Staged ${msg.files.length} native-resolution GeoTIFFs`,
      activities: reconciled,
    };
  }

  // 9. Plan Ready (Human Approval Gate)
  if (eventType === 'plan_ready' || eventType === 'plan_proposed') {
    return {
      ...prev,
      status: 'pending_approval',
      plan: msg.plan,
      step: 'Plan review required',
    };
  }

  // 10. Status change
  if (eventType === 'status') {
    const nextStatus = (msg.status as TaskStatus) || prev.status;
    return {
      ...prev,
      status: nextStatus,
      step: msg.step || msg.text || prev.step,
    };
  }

  // 11. Artifacts produced
  if (eventType === 'artifacts') {
    return {
      ...prev,
      artifacts: msg.artifacts,
      step: `Produced ${msg.artifacts.length} artifacts`,
    };
  }

  // 12. Finish
  if (eventType === 'finish') {
    const finalStatus = (msg.status as TaskStatus) || (msg.ok ? 'done' : 'failed');
    const textParts = activities
      .filter((a): a is { type: 'text'; text: string; timestamp: number } => a.type === 'text')
      .map((a) => a.text);
    const answer = textParts.length > 0 ? textParts.join('') : prev.answer;
    const finalizedActivities = activities.map((act) => {
      if ((act.type === 'stac_download' || act.type === 'tool') && act.running) {
        return {
          ...act,
          running: false,
          ok: act.ok ?? (finalStatus === 'done'),
        };
      }
      return act;
    });

    return {
      ...prev,
      status: finalStatus,
      error: msg.error || null,
      answer: answer || null,
      step: finalStatus === 'done' ? 'Completed' : msg.error || String(finalStatus),
      activities: finalizedActivities,
    };
  }

  // 13. Vision check deduplication when re-checking same image
  if (eventType === 'vision_check') {
    let filtered = activities;
    if (msg.state === 'started' && msg.image) {
      const targetBase = msg.image.split(/[/\\]/).pop();
      filtered = activities.filter((a) => {
        if (!a.type || !a.type.startsWith('vision_')) return true;
        const aImg = ('image' in a && a.image) ? String(a.image) : ('file' in a && a.file) ? String(a.file) : '';
        const aBase = aImg.split(/[/\\]/).pop();
        return aBase !== targetBase;
      });
    }
    filtered.push({
      type: 'vision_check',
      image: msg.image,
      state: msg.state,
      verdict: msg.verdict,
      text: msg.text,
      index: msg.index,
      total: msg.total,
    });
    return {
      ...prev,
      step:
        msg.state === 'started'
          ? `Checking ${msg.image} (${msg.index}/${msg.total})`
          : `${msg.image}: ${msg.verdict || 'checked'}`,
      activities: filtered,
    };
  }

  // 14. Vision Progress (update in place to avoid stacking dozens of progress bars)
  if (eventType === 'vision_progress') {
    const lastAct = activities[activities.length - 1];
    if (lastAct && (lastAct as { type: string }).type === 'vision_progress') {
      activities[activities.length - 1] = msg as ActivityItem;
    } else {
      activities.push(msg as ActivityItem);
    }
    return {
      ...prev,
      activities,
    };
  }

  // 14b. AG-UI CUSTOM surface invalidation event (live Bento Grid sync on follow-ups)
  if (eventType === 'CUSTOM') {
    if ('name' in msg && msg.name === 'a2ui_surface_invalidate') {
      return {
        ...prev,
        surfaceVersion: (prev.surfaceVersion || 0) + 1,
      };
    }
    return prev;
  }

  // 15. All other vision_* events and generic fallback
  const internalEventTypes = new Set([
    'message_update',
    'message_start',
    'message_end',
    'turn',
    'turn_start',
    'turn_end',
    'response',
    'agent_start',
    'agent_end',
    'extension_error',
    'compaction_start',
  ]);
  if (!internalEventTypes.has(eventType)) {
    activities.push(msg as ActivityItem);
  }
  return {
    ...prev,
    step:
      eventType === 'vision_input_gate'
        ? `Input Quality Gate: ${msg.verdict || msg.state || 'checking'}`
        : eventType === 'vision_inspecting_tile'
        ? `Inspecting tile: ${msg.tile_id}`
        : eventType === 'vision_summary'
        ? `Vision QA: ${msg.final_verdict}`
        : prev.step,
    activities,
  };
}

export function useTaskStream(taskId: string, initialTask?: Partial<TaskState>) {
  const [task, setTask] = useState<TaskState>(() => ({
    ...DEFAULT_TASK_STATE,
    ...initialTask,
  }));

  const streamRef = useRef<TaskStreamSubscription | null>(null);
  const elapsedTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (task.status === 'running') {
      if (!elapsedTimerRef.current) {
        elapsedTimerRef.current = setInterval(() => {
          setTask((prev) => ({
            ...prev,
            elapsed: (prev.elapsed || 0) + 1,
          }));
        }, 1000);
      }
    } else if (elapsedTimerRef.current) {
      clearInterval(elapsedTimerRef.current);
      elapsedTimerRef.current = null;
    }

    return () => {
      if (elapsedTimerRef.current) {
        clearInterval(elapsedTimerRef.current);
        elapsedTimerRef.current = null;
      }
    };
  }, [task.status]);

  const refreshArtifacts = useCallback(async () => {
    try {
      const data = await api.getArtifacts(taskId);
      if (data.artifacts) {
        setTask((prev) => ({
          ...prev,
          artifacts: data.artifacts,
          timelineFrames: data.timeline_frames ?? prev.timelineFrames,
          has3dTerrain: data.has_3d_terrain ?? prev.has3dTerrain,
          answer: data.answer || prev.answer,
        }));
      }
    } catch {
      // ignore
    }
  }, [taskId]);

  const handleSSEEvent = useCallback(
    (msg: GeoLLMSSEEvent) => {
      setTask((prev) => reduceTaskSSEEvent(prev, msg));
      if (
        msg.type === 'tool_end' ||
        msg.type === 'finish' ||
        msg.type === 'vision_summary' ||
        msg.type === 'vision_stopped'
      ) {
        refreshArtifacts();
      }
    },
    [refreshArtifacts]
  );

  const startStream = useCallback(
    (lastId: number = 0) => {
      if (streamRef.current) {
        streamRef.current.close();
      }
      streamRef.current = connectTaskStream(
        taskId,
        {
          onEvent: handleSSEEvent,
          onError: (err) => console.warn(`[Stream:${taskId}] connection event:`, err),
          onClose: () => {
            streamRef.current = null;
          },
        },
        lastId
      );
    },
    [taskId, handleSSEEvent]
  );

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.close();
      streamRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopStream();
      if (elapsedTimerRef.current) {
        clearInterval(elapsedTimerRef.current);
      }
    };
  }, [stopStream]);

  return {
    task,
    setTask,
    startStream,
    stopStream,
    refreshArtifacts,
  };
}

export function useMultiTaskStreams(options?: {
  activeTaskId?: string;
  onStacStaged?: () => void;
  onTaskResumed?: (taskId: string, question: string, step: string) => void;
}) {
  const [tasks, setTasks] = useState<Record<string, TaskState>>({
    task_1: { ...DEFAULT_TASK_STATE },
  });

  const [feedItems, setFeedItems] = useState<SupervisorFeedItem[]>([
    {
      type: 'assistant',
      text: 'GeoLLM Supervisor connected. I oversee all container sandboxes.',
    },
  ]);

  const streamsRef = useRef<Record<string, TaskStreamSubscription | null>>({});
  const activeTaskIdRef = useRef<string | undefined>(options?.activeTaskId);
  activeTaskIdRef.current = options?.activeTaskId;
  const tasksRef = useRef<Record<string, TaskState>>(tasks);
  tasksRef.current = tasks;
  const onStacStagedRef = useRef(options?.onStacStaged);
  onStacStagedRef.current = options?.onStacStaged;
  const onTaskResumedRef = useRef(options?.onTaskResumed);
  onTaskResumedRef.current = options?.onTaskResumed;
  const notifiedResumedRef = useRef<Set<string>>(new Set());

  const fetchArtifacts = useCallback(async (taskId: string) => {
    try {
      const data = await api.getArtifacts(taskId);
      if (data.artifacts) {
        setTasks((prev) => {
          const cur = prev[taskId] || DEFAULT_TASK_STATE;
          const prevArtNames = (cur.artifacts || [])
            .map((a) => (typeof a === 'string' ? a : a.name || a.path || ''))
            .join('|');
          const nextArtNames = (data.artifacts || [])
            .map((a) => (typeof a === 'string' ? a : a.name || a.path || ''))
            .join('|');
          const artifactsChanged = prevArtNames !== nextArtNames;
          return {
            ...prev,
            [taskId]: {
              ...cur,
              artifacts: data.artifacts,
              timelineFrames: data.timeline_frames ?? cur.timelineFrames,
              has3dTerrain: data.has_3d_terrain ?? cur.has3dTerrain,
              answer: data.answer || cur.answer || null,
              surfaceVersion: artifactsChanged ? (cur.surfaceVersion || 0) + 1 : cur.surfaceVersion || 0,
            },
          };
        });
      }
    } catch {
      // ignore
    }
  }, []);

  const appendFeedFromSSE = useCallback((taskId: string, msg: GeoLLMSSEEvent) => {
    const t = msg.type;
    if (t === 'text') {
      const delta = msg.delta !== undefined ? msg.delta : msg.text || '';
      if (!delta) return;
      setFeedItems((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.taskId === taskId && last.type === 'text') {
          const updated = [...prev];
          updated[updated.length - 1] = { ...last, text: (last.text || '') + delta };
          return updated;
        }
        return [...prev, { type: 'text', taskId, text: delta }];
      });
    } else if (t === 'thinking') {
      const delta = msg.delta !== undefined ? msg.delta : msg.text || '';
      if (!delta) return;
      setFeedItems((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.taskId === taskId && last.type === 'thinking') {
          const updated = [...prev];
          updated[updated.length - 1] = { ...last, text: (last.text || '') + delta };
          return updated;
        }
        return [...prev, { type: 'thinking', taskId, text: delta }];
      });
    } else if (t === 'tool_start') {
      setFeedItems((prev) => [
        ...prev,
        {
          type: 'tool_start',
          taskId,
          toolName: msg.toolName,
          args: msg.args,
          attempt: msg.attempt,
        },
      ]);
    } else if (t === 'tool_end') {
      setFeedItems((prev) => [
        ...prev,
        {
          type: 'tool_end',
          taskId,
          toolName: msg.toolName || 'tool',
          ok: msg.ok,
          exit_code: msg.exit_code,
          duration_s: msg.duration_s,
          error: msg.error,
        },
      ]);
    } else if (t === 'vision_check') {
      setFeedItems((prev) => [
        ...prev,
        {
          type: 'vision_check',
          taskId,
          image: msg.image,
          state: msg.state,
          verdict: msg.verdict,
          text: msg.text,
        },
      ]);
    } else if (t === 'vision_input_gate') {
      const gateText =
        msg.state === 'started'
          ? `🛡️ Input Quality Gate: inspecting ${msg.raster_count || ''} input raster(s)…`
          : `🛡️ Input Quality Gate [${(msg.verdict || 'done').toUpperCase()}]: ${
              msg.reason || 'Inputs checked'
            }`;
      setFeedItems((prev) => [...prev, { type: 'progress', taskId, text: gateText }]);
    } else if (t === 'stac_preview_ready' || t === 'stac_preview_proposed') {
      setFeedItems((prev) => [
        ...prev,
        {
          type: 'progress',
          taskId,
          text: '🛰️ Satellite scene previews ready — awaiting user approval',
        },
      ]);
    } else if (t === 'stac_download_start') {
      setFeedItems((prev) => [
        ...prev,
        {
          type: 'progress',
          taskId,
          text: `⬇️ Downloading STAC band ${msg.filename} (native resolution)…`,
        },
      ]);
    } else if (t === 'stac_staged') {
      setFeedItems((prev) => [
        ...prev,
        {
          type: 'progress',
          taskId,
          text: `📥 Staged ${(msg.files || []).length} native-resolution GeoTIFFs`,
        },
      ]);
    } else if (t === 'plan_ready' || t === 'plan_proposed') {
      setFeedItems((prev) => [...prev, { type: 'plan_ready', taskId, plan: msg.plan }]);
    } else if (t === 'artifacts') {
      setFeedItems((prev) => [
        ...prev,
        { type: 'artifacts', taskId, artifacts: msg.artifacts },
      ]);
    } else if (t === 'finish') {
      const finalStatus = msg.status || (msg.ok ? 'done' : 'failed');
      setFeedItems((prev) => [
        ...prev,
        { type: 'finish', taskId, status: String(finalStatus), error: msg.error },
      ]);
    }
  }, []);

  const lastEventIdRef = useRef<Record<string, number>>({});
  const hydratedEventsRef = useRef<Set<string>>(new Set());

  const hydrateTaskEvents = useCallback(async (taskId: string) => {
    if (
      hydratedEventsRef.current.has(taskId) ||
      streamsRef.current[taskId] ||
      (tasksRef.current[taskId]?.activities?.length || 0) > 0
    ) {
      return;
    }
    hydratedEventsRef.current.add(taskId);
    try {
      const res = await api.getTaskEvents(taskId, lastEventIdRef.current[taskId] || 0);
      if (Array.isArray(res.events) && res.events.length > 0) {
        setTasks((prev) => {
          const existing = prev[taskId] || DEFAULT_TASK_STATE;
          let reduced = existing;
          for (const ev of res.events) {
            if (typeof ev.id === 'number' && ev.id > 0) {
              const prevSeen = lastEventIdRef.current[taskId] || 0;
              if (ev.id <= prevSeen && ev.id !== 1) continue;
              lastEventIdRef.current[taskId] = Math.max(prevSeen, ev.id);
            }
            reduced = reduceTaskSSEEvent(reduced, ev);
          }
          return {
            ...prev,
            [taskId]: {
              ...reduced,
              status: existing.status !== 'idle' ? existing.status : reduced.status,
              artifacts: reduced.artifacts?.length ? reduced.artifacts : existing.artifacts,
              answer: reduced.answer ?? existing.answer,
            },
          };
        });
      }
    } catch {
      hydratedEventsRef.current.delete(taskId);
    }
  }, []);

  const startSlotStream = useCallback(
    (taskId: string, lastId?: number) => {
      // Keep at most 1 SSE EventSource open across all tabs (prevents HTTP/1.1 6-connection
      // starvation that blocks Main LLM chat, 3D viewer, and output file fetches).
      Object.keys(streamsRef.current).forEach((otherId) => {
        if (otherId !== taskId && streamsRef.current[otherId]) {
          const prevOther = streamsRef.current[otherId]?.getLastEventId() || 0;
          if (prevOther > 0) {
            lastEventIdRef.current[otherId] = Math.max(
              lastEventIdRef.current[otherId] || 0,
              prevOther
            );
          }
          streamsRef.current[otherId]?.close();
          streamsRef.current[otherId] = null;
        }
      });

      if (streamsRef.current[taskId]) {
        const prevLast = streamsRef.current[taskId]?.getLastEventId() || 0;
        if (prevLast > 0) {
          lastEventIdRef.current[taskId] = Math.max(lastEventIdRef.current[taskId] || 0, prevLast);
        }
        streamsRef.current[taskId]?.close();
      }
      if (lastId === 0) {
        lastEventIdRef.current[taskId] = 0;
        hydratedEventsRef.current.delete(taskId);
      }
      const resumeFromId = lastId !== undefined ? lastId : (lastEventIdRef.current[taskId] || 0);

      streamsRef.current[taskId] = connectTaskStream(
        taskId,
        {
          onEvent: (msg) => {
            if (typeof msg.id === 'number' && msg.id > 0) {
              const prevSeen = lastEventIdRef.current[taskId] || 0;
              if (msg.id <= prevSeen && msg.id !== 1) {
                return;
              }
              lastEventIdRef.current[taskId] = Math.max(prevSeen, msg.id);
            }
            setTasks((prev) => ({
              ...prev,
              [taskId]: reduceTaskSSEEvent(prev[taskId] || DEFAULT_TASK_STATE, msg),
            }));
            appendFeedFromSSE(taskId, msg);

            if (msg.type === 'stac_staged') {
              onStacStagedRef.current?.();
            }
            if (
              msg.type === 'tool_end' ||
              msg.type === 'artifacts' ||
              msg.type === 'finish' ||
              msg.type === 'vision_summary' ||
              msg.type === 'vision_stopped'
            ) {
              fetchArtifacts(taskId);
            }
          },
          onError: () => {
            // EventSource handles transient reconnects
          },
          onClose: () => {
            streamsRef.current[taskId] = null;
          },
        },
        resumeFromId
      );
    },
    [appendFeedFromSSE, fetchArtifacts]
  );

  const stopSlotStream = useCallback((taskId: string) => {
    if (streamsRef.current[taskId]) {
      const prevLast = streamsRef.current[taskId]?.getLastEventId() || 0;
      if (prevLast > 0) {
        lastEventIdRef.current[taskId] = Math.max(lastEventIdRef.current[taskId] || 0, prevLast);
      }
      streamsRef.current[taskId]?.close();
      streamsRef.current[taskId] = null;
    }
  }, []);

  const resetSlotState = useCallback(
    (taskId: string) => {
      stopSlotStream(taskId);
      lastEventIdRef.current[taskId] = 0;
      hydratedEventsRef.current.delete(taskId);
      notifiedResumedRef.current.delete(taskId);
      setTasks((prev) => ({
        ...prev,
        [taskId]: { ...DEFAULT_TASK_STATE },
      }));
    },
    [stopSlotStream]
  );

  // Switch the single active SSE stream (or hydrate historical events) whenever the user switches workspace tabs
  const activeTabId = options?.activeTaskId;
  const activeTabStatus = activeTabId ? tasks[activeTabId]?.status : undefined;
  useEffect(() => {
    const activeId = activeTabId;
    if (!activeId) return;

    Object.keys(streamsRef.current).forEach((tid) => {
      if (tid !== activeId && streamsRef.current[tid]) {
        const prevLast = streamsRef.current[tid]?.getLastEventId() || 0;
        if (prevLast > 0) {
          lastEventIdRef.current[tid] = Math.max(lastEventIdRef.current[tid] || 0, prevLast);
        }
        streamsRef.current[tid]?.close();
        streamsRef.current[tid] = null;
      }
    });

    if (activeTabStatus === 'running' && !streamsRef.current[activeId]) {
      startSlotStream(activeId);
    } else if (activeTabStatus && activeTabStatus !== 'idle' && activeTabStatus !== 'running') {
      void hydrateTaskEvents(activeId);
    }
  }, [activeTabId, activeTabStatus, startSlotStream, hydrateTaskEvents]);

  // Restore active tasks on mount & run 1s elapsed timer + 3s fallback polling
  useEffect(() => {
    (async () => {
      try {
        const list = await api.getTasks();
        setTasks((prev) => {
          const next = { ...prev };
          list.forEach((t) => {
            next[t.task_id] = {
              ...(next[t.task_id] || DEFAULT_TASK_STATE),
              status: t.status,
              question: t.question || DEFAULT_TASK_STATE.question,
              step: t.step || 'Ready',
              elapsed: t.elapsed || 0,
              error: t.error || null,
              plan: t.plan || null,
              stacPreview: t.stac_preview || null,
            };
          });
          return next;
        });

        list.forEach((t) => {
          if (t.status && t.status !== 'idle') {
            // Only open a live SSE connection for the currently active running tab
            // (never open 5+ SSE streams at once, which exhausts Chrome's 6-connection HTTP/1.1 pool)
            if (t.status === 'running' && (!activeTaskIdRef.current || t.task_id === activeTaskIdRef.current)) {
              startSlotStream(t.task_id, 0);
            } else if (
              t.status !== 'running' &&
              (!activeTaskIdRef.current || t.task_id === activeTaskIdRef.current)
            ) {
              void hydrateTaskEvents(t.task_id);
            }
            fetchArtifacts(t.task_id);
            if (
              (t.status === 'running' || t.status === 'pending_approval' || t.status === 'pending_stac_approval') &&
              !notifiedResumedRef.current.has(t.task_id)
            ) {
              notifiedResumedRef.current.add(t.task_id);
              onTaskResumedRef.current?.(t.task_id, t.question || '', t.step || '');
            }
          }
        });
      } catch {
        // ignore initial restore error
      }
    })();

    const timerInterval = setInterval(() => {
      setTasks((prev) => {
        let changed = false;
        const updated = { ...prev };
        Object.keys(updated).forEach((tid) => {
          if (updated[tid].status === 'running') {
            updated[tid] = {
              ...updated[tid],
              elapsed: (updated[tid].elapsed || 0) + 1,
            };
            changed = true;
          }
        });
        return changed ? updated : prev;
      });
    }, 1000);

    const pollInterval = setInterval(async () => {
      try {
        const list = await api.getTasks();
        setTasks((prev) => {
          const next = { ...prev };
          list.forEach((t) => {
            const current = next[t.task_id] || DEFAULT_TASK_STATE;
            if (current.status === 'idle' && (!t.status || t.status === 'idle')) return;
            const isNowTerminal = ['done', 'partial', 'failed'].includes(t.status);
            const isActiveTab = !activeTaskIdRef.current || t.task_id === activeTaskIdRef.current;
            if (isNowTerminal) {
              notifiedResumedRef.current.delete(t.task_id);
              if (streamsRef.current[t.task_id]) {
                streamsRef.current[t.task_id]?.close();
                streamsRef.current[t.task_id] = null;
              }
              if (current.status !== t.status) {
                fetchArtifacts(t.task_id);
              }
            } else if (t.status === 'running' && isActiveTab && !streamsRef.current[t.task_id]) {
              // Resume from last seen event ID for the active tab only
              startSlotStream(t.task_id);
            } else if ((t.status !== 'running' || !isActiveTab) && streamsRef.current[t.task_id]) {
              // Free HTTP/1.1 connection whenever task is queued, awaiting approval, or in a background tab
              const prevLast = streamsRef.current[t.task_id]?.getLastEventId() || 0;
              if (prevLast > 0) {
                lastEventIdRef.current[t.task_id] = Math.max(lastEventIdRef.current[t.task_id] || 0, prevLast);
              }
              streamsRef.current[t.task_id]?.close();
              streamsRef.current[t.task_id] = null;
            }
            if (
              (t.status === 'running' || t.status === 'pending_approval' || t.status === 'pending_stac_approval') &&
              !notifiedResumedRef.current.has(t.task_id)
            ) {
              notifiedResumedRef.current.add(t.task_id);
              onTaskResumedRef.current?.(t.task_id, t.question || '', t.step || '');
            }
            next[t.task_id] = {
              ...current,
              status: t.status,
              question: t.question || current.question,
              step: t.step || current.step,
              error: t.error || current.error,
              plan: t.plan !== undefined ? t.plan : current.plan,
              stacPreview:
                t.stac_preview !== undefined ? t.stac_preview : current.stacPreview,
            };
          });
          return next;
        });
      } catch {
        // ignore fallback poll error
      }
    }, 3000);

    const currentStreams = streamsRef.current;
    return () => {
      clearInterval(timerInterval);
      clearInterval(pollInterval);
      Object.values(currentStreams).forEach((s) => s?.close());
    };
  }, [fetchArtifacts, startSlotStream]);

  return {
    tasks,
    setTasks,
    feedItems,
    setFeedItems,
    startSlotStream,
    stopSlotStream,
    resetSlotState,
    fetchArtifacts,
  };
}
