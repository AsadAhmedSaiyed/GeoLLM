import { DashboardLayoutMode, taskModeKey, useDashboardStore } from '@/stores/useDashboardStore';

const inflightByTask = new Map<string, AbortController>();

class DashboardStreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DashboardStreamError';
  }
}

/**
 * Measure the exact fixed outer U-shaped pixel geometry from the live DOM,
 * strictly excluding Analysis Overlays at the top-right and matching either
 * `classic_1d` or `bento_2d` container dimensions.
 */
function computeUGeometry(mode: DashboardLayoutMode = 'classic_1d'): Record<string, number> {
  const gap = 10;
  const isBento = mode === 'bento_2d';
  if (typeof window === 'undefined') {
    const leftW = isBento ? 350 : 320;
    const rightW = isBento ? 350 : 320;
    const bottomH = isBento ? 250 : 224;
    const leftFullH = 825;
    const rightFullH = 510;
    const bottomCenterW = isBento ? 780 : 840;
    return {
      screen_w: 1600,
      screen_h: 900,
      gap_px: gap,
      overlays_h: 280,
      left_w: leftW,
      left_h: leftFullH,
      left_full_h: leftFullH,
      left_above_bottom_h: Math.max(0, leftFullH - bottomH - gap),
      right_w: rightW,
      right_h: rightFullH,
      right_full_h: rightFullH,
      right_above_bottom_h: Math.max(0, rightFullH - bottomH - gap),
      bottom_w: bottomCenterW,
      bottom_center_w: bottomCenterW,
      bottom_with_left_w: bottomCenterW + leftW + gap,
      bottom_with_right_w: bottomCenterW + rightW + gap,
      bottom_full_w: bottomCenterW + leftW + rightW + 2 * gap,
      bottom_h: bottomH,
    };
  }

  const sw = window.innerWidth;
  const sh = window.innerHeight;
  const leftW = isBento
    ? Math.min(360, Math.round(sw * 0.25))
    : Math.min(320, Math.round(sw * 0.23));
  const rightW = leftW;
  const bottomH = isBento
    ? Math.min(268, Math.max(220, Math.round(sh * 0.28)))
    : Math.min(236, Math.max(190, Math.round(sh * 0.26)));

  const overlaysEl = document.querySelector('[data-analysis-overlays-slot="true"]') as HTMLElement | null;
  const measuredOverlaysH = overlaysEl
    ? Math.round(overlaysEl.getBoundingClientRect().height) + gap
    : 280;
  // Reflect the live collapsed or expanded Analysis Overlays height accurately
  const overlaysH = Math.max(48, measuredOverlaysH);

  const leftFullH = Math.max(300, sh - 50 - 10);
  const leftAboveBottomH = Math.max(0, leftFullH - bottomH - gap);

  const rightTotalColH = Math.max(200, sh - 14 - 10);
  const rightFullH = Math.max(0, rightTotalColH - overlaysH);
  const rightAboveBottomH = Math.max(0, rightFullH - bottomH - gap);

  // Full bottom width runs from left=58px to right=14px
  const bottomFullW = Math.max(480, sw - 58 - 14);
  const bottomWithLeftW = Math.max(400, bottomFullW - rightW - gap);
  const bottomWithRightW = Math.max(400, bottomFullW - leftW - gap);
  const bottomCenterW = Math.max(320, bottomFullW - leftW - rightW - 2 * gap);

  return {
    screen_w: sw,
    screen_h: sh,
    gap_px: gap,
    overlays_h: overlaysH,
    left_w: leftW,
    left_h: leftFullH,
    left_full_h: leftFullH,
    left_above_bottom_h: leftAboveBottomH,
    right_w: rightW,
    right_h: rightFullH,
    right_full_h: rightFullH,
    right_above_bottom_h: rightAboveBottomH,
    bottom_w: bottomCenterW,
    bottom_center_w: bottomCenterW,
    bottom_with_left_w: bottomWithLeftW,
    bottom_with_right_w: bottomWithRightW,
    bottom_full_w: bottomFullW,
    bottom_h: bottomH,
  };
}

function hasAtLeastOneWidget(a2uiMessages: any[]): boolean {
  if (!Array.isArray(a2uiMessages) || a2uiMessages.length === 0) return false;
  return a2uiMessages.some((m) => {
    const comps = m?.updateComponents?.components;
    return Array.isArray(comps) && comps.length > 1;
  });
}

/**
 * Stream the task's LLM-planned scientific dashboard over AG-UI SSE (`POST /api/ag-ui/dashboard/{taskId}`).
 *
 * Implements atomic replacement:
 * - On Regenerate (`force: true`) when a dashboard is already visible, keeps the existing
 *   dashboard rendered while buffering the replacement stream locally.
 * - Commits the new dashboard atomically ONLY after `RUN_FINISHED` arrives with >= 1 widget.
 * - On any error or incomplete stream, preserves the existing dashboard and exposes an error + retry state.
 */
export async function streamTaskDashboard(
  taskId: string,
  options: {
    path?: string;
    band?: number;
    force?: boolean;
    reflow?: boolean;
    layoutMode?: DashboardLayoutMode;
  } = {}
): Promise<void> {
  if (!taskId) return;
  const store = useDashboardStore.getState();
  const mode: DashboardLayoutMode = options.layoutMode || store.layoutMode || 'classic_1d';
  const streamKey = taskModeKey(taskId, mode);
  const existing = store.byTaskId[streamKey];

  // Do not re-fetch if already ready and not forced/reflowed
  if (
    !options.force &&
    !options.reflow &&
    existing &&
    existing.status === 'ready' &&
    existing.a2uiMessages.length > 0
  ) {
    if (options.path && options.path !== existing.activeFilePath) {
      await patchActiveFileData(taskId, options.path, options.band ?? 1);
    }
    return;
  }

  const isAtomicRegen = Boolean(
    (options.force || options.reflow) &&
      existing &&
      existing.status === 'ready' &&
      existing.a2uiMessages.length > 0
  );

  const prevCtrl = inflightByTask.get(streamKey);
  if (prevCtrl) {
    prevCtrl.abort();
  }
  const controller = new AbortController();
  inflightByTask.set(streamKey, controller);

  store.setTaskLoading(taskId, options.path ?? null, isAtomicRegen, mode);
  const uGeometry = computeUGeometry(mode);

  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const elapsedMs = () =>
    Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);

  console.log(
    `%c[Timing][Client] task=${taskId} START mode=${mode} force=${Boolean(
      options.force
    )} atomicRegen=${isAtomicRegen} path=${options.path || 'auto-primary'}`,
    'color: #38bdf8; font-weight: bold;'
  );

  let stagedSnapshot: {
    fromCache: boolean;
    scientificDomain: string;
    domainTheme: any;
    plan: any;
    dataModel: Record<string, any>;
  } | null = null;
  const stagedMessages: any[] = [];
  let sawRunFinished = false;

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
        viewport_tier:
          typeof window !== 'undefined' && window.innerWidth < 1440
            ? 'compact'
            : typeof window !== 'undefined' && window.innerWidth >= 2100
              ? 'ultrawide'
              : 'desktop',
        viewport_budgets: uGeometry,
        u_geometry: uGeometry,
        force: Boolean(options.force),
        layout_mode: mode,
      }),
      signal: controller.signal,
    });

    console.log(
      `%c[Timing][Client] task=${taskId} mode=${mode} HTTP headers (TTFB) in ${elapsedMs()}ms (status=${resp.status})`,
      'color: #94a3b8;'
    );

    if (!resp.ok || !resp.body) {
      throw new DashboardStreamError(`Dashboard stream HTTP ${resp.status}`);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const processChunk = (chunk: string) => {
      const line = chunk
        .split('\n')
        .find((l) => l.startsWith('data: '));
      if (!line) return;
      const jsonStr = line.slice(6).trim();
      if (!jsonStr) return;

      let ev: any;
      try {
        ev = JSON.parse(jsonStr);
      } catch (parseErr: any) {
        console.warn(`[A2UI Dashboard] Malformed SSE JSON chunk ignored:`, parseErr?.message);
        return;
      }

      if (ev.type === 'RUN_STARTED') {
        console.log(
          `%c[Timing][Client] task=${taskId} mode=${mode} RUN_STARTED at ${elapsedMs()}ms`,
          'color: #94a3b8;'
        );
      } else if (ev.type === 'STATE_SNAPSHOT' && ev.snapshot) {
        const p = ev.snapshot.plan;
        console.log(
          `%c[Timing][Client] task=${taskId} mode=${mode} STATE_SNAPSHOT at ${elapsedMs()}ms (${(
            elapsedMs() / 1000
          ).toFixed(2)}s) domain="${ev.snapshot.scientificDomain}", u_layout=${p?.u_layout || 'full_bottom'
          }, fromCache=${Boolean(ev.snapshot.fromCache)}, widgets=[L:${p?.left?.length || 0}, R:${p?.right?.length || 0
          }, B:${p?.bottom_middle?.length || 0}]`,
          'color: #34d399; font-weight: bold;'
        );
        stagedSnapshot = {
          fromCache: Boolean(ev.snapshot.fromCache),
          scientificDomain: ev.snapshot.scientificDomain || 'Geospatial Scientific Analysis',
          domainTheme: ev.snapshot.domainTheme || 'hydrology_cyan',
          plan: ev.snapshot.plan,
          dataModel: ev.snapshot.dataModel || {},
        };
      } else if (ev.type === 'CUSTOM' && ev.name === 'a2ui.v0_9' && ev.value) {
        stagedMessages.push(ev.value);
      } else if (ev.type === 'RUN_FINISHED') {
        sawRunFinished = true;
      } else if (ev.type === 'RUN_ERROR') {
        const msg = ev.message || 'Dashboard planner encountered an error';
        console.error(
          `[Timing][Client] task=${taskId} mode=${mode} RUN_ERROR at ${elapsedMs()}ms:`,
          msg
        );
        throw new DashboardStreamError(msg);
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const parts = buffer.split('\n\n');
      buffer = parts.pop() || '';
      for (const chunk of parts) {
        processChunk(chunk);
      }
    }
    if (buffer.trim()) {
      processChunk(buffer);
    }

    if (!sawRunFinished || !stagedSnapshot || !hasAtLeastOneWidget(stagedMessages)) {
      throw new DashboardStreamError(
        'Dashboard generation ended without a valid layout. Previous dashboard preserved.'
      );
    }

    const totalMs = elapsedMs();
    const committedSnapshot = stagedSnapshot as {
      fromCache: boolean;
      scientificDomain: string;
      domainTheme: any;
      plan: any;
      dataModel: Record<string, any>;
    };
    console.log(
      `%c[Timing][Client] task=${taskId} mode=${mode} COMMIT (${stagedMessages.length} msgs, fromCache=${committedSnapshot.fromCache}) in ${totalMs}ms (${(
        totalMs / 1000
      ).toFixed(2)}s)`,
      'color: #2dd4bf; font-weight: bold;'
    );
    useDashboardStore
      .getState()
      .commitDashboardAtomic(taskId, committedSnapshot, stagedMessages, options.path ?? null, mode);
  } catch (err: any) {
    if (err?.name === 'AbortError') return;
    const message = err?.message || 'Failed to stream scientific dashboard';
    if (isAtomicRegen) {
      useDashboardStore.getState().setRegenError(taskId, message, mode);
    } else {
      useDashboardStore.getState().setTaskError(taskId, message, mode);
    }
  } finally {
    if (inflightByTask.get(streamKey) === controller) {
      inflightByTask.delete(streamKey);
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
  const cur = store.byTaskId[taskModeKey(taskId, store.layoutMode)];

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
          Array.isArray(json.a2ui_patches) ? json.a2ui_patches : [],
          json.patched_datasets || {}
        );
    }
  } catch {
    // Non-fatal; keep existing active_file data
  }
}
