import { useDashboardStore } from '@/stores/useDashboardStore';

const inflightByTask = new Map<string, AbortController>();

function detectViewportTier(): 'compact' | 'desktop' | 'ultrawide' {
  if (typeof window === 'undefined') return 'desktop';
  const w = window.innerWidth;
  if (w < 1440) return 'compact';
  if (w >= 2100) return 'ultrawide';
  return 'desktop';
}

/**
 * Stream the task's LLM-planned scientific dashboard over AG-UI SSE (`POST /api/ag-ui/dashboard/{taskId}`).
 * Generated once per task and cached on disk (`runs/<taskId>/dashboard_spec.json`).
 */
export async function streamTaskDashboard(
  taskId: string,
  options: { path?: string; band?: number; force?: boolean } = {}
): Promise<void> {
  if (!taskId) return;
  const store = useDashboardStore.getState();
  const existing = store.byTaskId[taskId];

  // Do not re-fetch if already ready and not forced
  if (!options.force && existing && existing.status === 'ready' && existing.a2uiMessages.length > 0) {
    // If only the file path changed, patch active_file data with 0 LLM calls instead!
    if (options.path && options.path !== existing.activeFilePath) {
      await patchActiveFileData(taskId, options.path, options.band ?? 1);
    }
    return;
  }

  const prevCtrl = inflightByTask.get(taskId);
  if (prevCtrl) {
    prevCtrl.abort();
  }
  const controller = new AbortController();
  inflightByTask.set(taskId, controller);

  store.setTaskLoading(taskId, options.path ?? null);
  console.log(
    `%c[A2UI Dashboard] Connecting AG-UI SSE stream for task=${taskId} (force=${Boolean(
      options.force
    )}, path=${options.path || 'auto-primary'})...`,
    'color: #38bdf8; font-weight: bold;'
  );

  try {
    const resp = await fetch(`/api/ag-ui/dashboard/${encodeURIComponent(taskId)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({
        path: options.path || null,
        band: options.band ?? 1,
        viewport_tier: detectViewportTier(),
        force: Boolean(options.force),
      }),
      signal: controller.signal,
    });

    if (!resp.ok || !resp.body) {
      throw new Error(`Dashboard stream HTTP ${resp.status}`);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const parts = buffer.split('\n\n');
      buffer = parts.pop() || '';

      for (const chunk of parts) {
        const line = chunk
          .split('\n')
          .find((l) => l.startsWith('data: '));
        if (!line) continue;
        const jsonStr = line.slice(6).trim();
        if (!jsonStr) continue;

        try {
          const ev = JSON.parse(jsonStr);
          if (ev.type === 'STATE_SNAPSHOT' && ev.snapshot) {
            const p = ev.snapshot.plan;
            console.log(
              `%c[A2UI Dashboard] Received AG-UI STATE_SNAPSHOT for task=${taskId}: domain="${
                ev.snapshot.scientificDomain
              }", theme=${ev.snapshot.domainTheme}, fromCache=${Boolean(
                ev.snapshot.fromCache
              )}, widgets=[Left:${p?.left?.length || 0}, Right:${
                p?.right?.length || 0
              }, Bottom-Middle:${p?.bottom_middle?.length || 0}]`,
              'color: #34d399; font-weight: bold;'
            );
            useDashboardStore.getState().setTaskSnapshot(taskId, {
              fromCache: Boolean(ev.snapshot.fromCache),
              scientificDomain: ev.snapshot.scientificDomain || 'Geospatial Scientific Analysis',
              domainTheme: ev.snapshot.domainTheme || 'hydrology_cyan',
              plan: ev.snapshot.plan,
              dataModel: ev.snapshot.dataModel || {},
            });
          } else if (ev.type === 'CUSTOM' && ev.name === 'a2ui.v0_9' && ev.value) {
            useDashboardStore.getState().appendA2uiMessage(taskId, ev.value);
          } else if (ev.type === 'RUN_FINISHED') {
            console.log(
              `%c[A2UI Dashboard] AG-UI stream RUN_FINISHED for task=${taskId}`,
              'color: #2dd4bf; font-weight: bold;'
            );
            useDashboardStore.getState().setTaskReady(taskId);
          } else if (ev.type === 'RUN_ERROR') {
            console.error(`[A2UI Dashboard] AG-UI RUN_ERROR for task=${taskId}:`, ev.message);
            throw new Error(ev.message || 'AG-UI dashboard run error');
          }
        } catch (parseErr: any) {
          if (parseErr?.message?.includes('AG-UI')) {
            throw parseErr;
          }
        }
      }
    }

    const finalState = useDashboardStore.getState().byTaskId[taskId];
    if (finalState && finalState.status === 'loading') {
      useDashboardStore.getState().setTaskReady(taskId);
    }
  } catch (err: any) {
    if (err?.name === 'AbortError') return;
    useDashboardStore
      .getState()
      .setTaskError(taskId, err?.message || 'Failed to stream scientific dashboard');
  } finally {
    if (inflightByTask.get(taskId) === controller) {
      inflightByTask.delete(taskId);
    }
  }
}

/**
 * Instantaneous (<50ms, 0 LLM calls) active-file data patch when the user clicks
 * a different GeoTIFF file in Analysis Overlays.
 */
export async function patchActiveFileData(
  taskId: string,
  filePath: string,
  band: number = 1
): Promise<void> {
  if (!taskId || !filePath) return;
  const store = useDashboardStore.getState();
  const cur = store.byTaskId[taskId];

  // If the task dashboard hasn't been loaded at all yet, load the full dashboard with this file
  if (!cur || cur.status === 'idle' || cur.a2uiMessages.length === 0) {
    await streamTaskDashboard(taskId, { path: filePath, band });
    return;
  }

  try {
    const qs = new URLSearchParams({
      path: filePath,
      band: String(band),
    });
    const resp = await fetch(
      `/api/ag-ui/dashboard/${encodeURIComponent(taskId)}/file_data?${qs.toString()}`
    );
    if (!resp.ok) return;
    const json = await resp.json();
    if (json?.ok && json.active_file) {
      console.log(
        `%c[A2UI Dashboard] 0-LLM-Call File Switch → Patched /active_file/* for ${json.active_file.file_name} (is_categorical=${json.active_file.is_categorical})`,
        'color: #f59e0b; font-weight: bold;'
      );
      useDashboardStore
        .getState()
        .applyActiveFilePatch(
          taskId,
          filePath,
          json.active_file,
          Array.isArray(json.a2ui_patches) ? json.a2ui_patches : []
        );
    }
  } catch {
    // Non-fatal; keep existing active_file data
  }
}
