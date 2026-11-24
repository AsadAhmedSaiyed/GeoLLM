import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EventType } from '@ag-ui/core';
import {
  MessageProcessor,
  RELAXED_VALIDATION,
  type SurfaceModel,
} from '@a2ui/web_core/v0_9';
import { A2uiSurface, type ReactCatalogComponent } from '@a2ui/react/v0_9';
import { ChevronLeft, ChevronRight, Sparkles, Loader2, RefreshCw } from 'lucide-react';
import {
  geollmCatalog,
  GeoHudContext,
  type GeoHudAction,
  type GeoHudLiveState,
} from './geollmCatalog';
import { TimelineFrame } from '@/types/geospatial';

export interface A2UIBentoHostProps {
  taskId: string | null;
  workspaceName?: string;
  hasWorkspaceOutputs?: boolean;
  rasterPath: string | null;
  band: number;
  refreshNonce: number;
  showLeftZone: boolean;
  /** Live Globe state mirrored into atomic A2UI components */
  activeCmap: string;
  rasterStretch: { vmin?: number; vmax?: number };
  maskRange: { min?: number; max?: number };
  hiddenClasses: number[];
  activeVectors: string[];
  highlightNoData: boolean;
  explainMode: boolean;
  stopPlaybackNonce: number;
  /** Callbacks to drive the live 3D Globe */
  onAction: (action: GeoHudAction, dataModel: Record<string, any>) => void;
  onTimelineFrameChange: (frame: TimelineFrame, idx: number, timeline: any) => void;
  /** Top of right column (Analysis Overlays card from GlobeView) */
  rightTopContent?: React.ReactNode;
}

export const A2UIBentoHost: React.FC<A2UIBentoHostProps> = ({
  taskId,
  workspaceName,
  hasWorkspaceOutputs = false,
  rasterPath,
  band,
  refreshNonce,
  showLeftZone,
  activeCmap,
  rasterStretch,
  maskRange,
  hiddenClasses,
  activeVectors,
  highlightNoData,
  explainMode,
  stopPlaybackNonce,
  onAction,
  onTimelineFrameChange,
  rightTopContent,
}) => {
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dataModel, setDataModel] = useState<Record<string, any>>({});
  const [meta, setMeta] = useState<Record<string, any>>({});
  const [surfaces, setSurfaces] = useState<Record<string, SurfaceModel<ReactCatalogComponent>>>({});
  const [surfaceVersion, setSurfaceVersion] = useState(0);
  const [forceRefreshCount, setForceRefreshCount] = useState(0);
  const [viewportBucket, setViewportBucket] = useState(() =>
    typeof window !== 'undefined'
      ? `${Math.floor(window.innerWidth / 180)}x${Math.floor(window.innerHeight / 140)}`
      : '8x6'
  );

  // Re-layout responsively when viewport bucket changes
  useEffect(() => {
    let t: number | undefined;
    const onResize = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => {
        const next = `${Math.floor(window.innerWidth / 180)}x${Math.floor(window.innerHeight / 140)}`;
        setViewportBucket((prev) => (prev === next ? prev : next));
      }, 250);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  // Dynamic Time-Series playback state (ONLY active when LLM generated a time-series card)
  const [timelinePlaying, setTimelinePlaying] = useState(false);
  const [timelineIndex, setTimelineIndex] = useState(0);
  const [timelineSpeedMs, setTimelineSpeedMs] = useState(900);

  const processorRef = useRef<MessageProcessor<ReactCatalogComponent> | null>(null);

  // Stop playback when user selects a static file
  useEffect(() => {
    setTimelinePlaying(false);
  }, [stopPlaybackNonce, taskId, rasterPath]);

  // Reset timeline index when dataModel timeline changes
  useEffect(() => {
    setTimelineIndex(0);
    setTimelinePlaying(false);
  }, [dataModel?.timeline?.title, taskId]);

  // Playback timer when timelinePlaying is true
  useEffect(() => {
    const frames: TimelineFrame[] = dataModel?.timeline?.frames || [];
    if (!timelinePlaying || frames.length < 2) return;
    const timer = window.setInterval(() => {
      setTimelineIndex((prev) => {
        const next = (prev + 1) % frames.length;
        onTimelineFrameChange(frames[next], next, dataModel.timeline);
        return next;
      });
    }, timelineSpeedMs);
    return () => window.clearInterval(timer);
  }, [timelinePlaying, timelineSpeedMs, dataModel?.timeline, onTimelineFrameChange]);

  // Stream official AG-UI SSE events from POST /api/ag-ui/hud -> feed A2UI v0.9 MessageProcessor
  useEffect(() => {
    if (!taskId || (!rasterPath && !hasWorkspaceOutputs)) {
      setSurfaces({});
      setDataModel({});
      setMeta({});
      setError(null);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    const processor = new MessageProcessor<ReactCatalogComponent>(
      [geollmCatalog],
      (action) => {
        onAction({ name: action.name, context: action.context }, dataModel);
      },
      {
        version: 'v0.9',
        validationConfig: RELAXED_VALIDATION,
        reportErrorsOnly: true,
      }
    );
    processorRef.current = processor;

    const surfaceMap: Record<string, SurfaceModel<ReactCatalogComponent>> = {};
    const sub = processor.onSurfaceCreated((surf) => {
      surfaceMap[surf.id] = surf;
      setSurfaces({ ...surfaceMap });
      setSurfaceVersion((v) => v + 1);
    });

    (async () => {
      try {
        const resp = await fetch('/api/ag-ui/hud', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          body: JSON.stringify({
            task_id: taskId,
            path: rasterPath || '',
            band,
            vw: window.innerWidth || 1440,
            vh: window.innerHeight || 900,
            force_refresh: forceRefreshCount > 0,
          }),
          signal: controller.signal,
        });

        if (!resp.ok || !resp.body) {
          throw new Error(`AG-UI HUD request failed (${resp.status})`);
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const chunks = buffer.split('\n\n');
          buffer = chunks.pop() || '';

          for (const chunk of chunks) {
            const line = chunk
              .split('\n')
              .find((l) => l.startsWith('data:'));
            if (!line) continue;
            const rawJson = line.slice(5).trim();
            if (!rawJson) continue;

            let evt: any;
            try {
              evt = JSON.parse(rawJson);
            } catch {
              continue;
            }

            if (evt.type === EventType.STATE_SNAPSHOT && evt.snapshot) {
              setDataModel(evt.snapshot);
            } else if (
              evt.type === EventType.CUSTOM &&
              evt.name === 'a2ui_messages' &&
              evt.value?.messages
            ) {
              setMeta(evt.value.meta || {});
              processor.processMessages(evt.value.messages);
              // Snapshot all created surfaces in case they were created synchronously
              for (const zid of ['globe_left', 'globe_bottom', 'globe_right']) {
                const s = processor.model.getSurface(zid);
                if (s) surfaceMap[zid] = s;
              }
              setSurfaces({ ...surfaceMap });
              setSurfaceVersion((v) => v + 1);
            } else if (evt.type === EventType.RUN_ERROR) {
              setError(evt.message || 'HUD generation error');
            }
          }
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setError(err?.message || 'Failed to load dynamic A2UI HUD');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    })();

    return () => {
      controller.abort();
      sub.unsubscribe();
    };
  }, [taskId, rasterPath, hasWorkspaceOutputs, band, refreshNonce, forceRefreshCount, viewportBucket]);

  const dispatch = useMemo(
    () => (action: GeoHudAction) => {
      if (action.name === 'timeline_toggle_play') {
        const frames: TimelineFrame[] = dataModel?.timeline?.frames || [];
        if (frames.length >= 2) {
          setTimelinePlaying((prev) => {
            const nextPlay = !prev;
            if (nextPlay) {
              onTimelineFrameChange(frames[timelineIndex] || frames[0], timelineIndex, dataModel.timeline);
            }
            return nextPlay;
          });
        }
        return;
      }
      if (action.name === 'timeline_seek') {
        const frames: TimelineFrame[] = dataModel?.timeline?.frames || [];
        const idx = Math.max(0, Math.min(frames.length - 1, Number(action.context?.index) || 0));
        setTimelineIndex(idx);
        if (frames[idx]) {
          onTimelineFrameChange(frames[idx], idx, dataModel.timeline);
        }
        return;
      }
      if (action.name === 'timeline_speed') {
        const ms = Number(action.context?.ms) || 900;
        setTimelineSpeedMs(ms);
        return;
      }
      onAction(action, dataModel);
    },
    [dataModel, onAction, onTimelineFrameChange, timelineIndex]
  );

  const hudLiveState: GeoHudLiveState = useMemo(
    () => ({
      dataModel,
      activeCmap,
      rasterStretch,
      maskRange,
      hiddenClasses,
      activeVectors,
      activeBand: band,
      highlightNoData,
      explainMode,
      timelinePlaying,
      timelineIndex,
      timelineSpeedMs,
      dispatch,
    }),
    [
      dataModel,
      activeCmap,
      rasterStretch,
      maskRange,
      hiddenClasses,
      activeVectors,
      band,
      highlightNoData,
      explainMode,
      timelinePlaying,
      timelineIndex,
      timelineSpeedMs,
      dispatch,
    ]
  );

  const leftSurface = surfaces['globe_left'];
  const bottomSurface = surfaces['globe_bottom'];
  const rightSurface = surfaces['globe_right'];
  const hasActiveDashboard = Boolean(
    taskId && (rasterPath || hasWorkspaceOutputs || leftSurface || bottomSurface || rightSurface)
  );

  return (
    <GeoHudContext.Provider value={hudLiveState}>
      {/* 1. LEFT SEMANTIC ZONE (`globe_left`: metrics, analysis, findings) */}
      {showLeftZone && hasActiveDashboard && (
        <div
          className={`fixed left-[60px] top-[58px] bottom-3 z-20 pointer-events-none flex flex-col gap-2 transition-all duration-200 ${
            leftCollapsed ? 'w-[42px]' : 'w-[clamp(276px,21vw,332px)]'
          }`}
        >
          {/* Compact workspace-level header bar */}
          <div className="pointer-events-auto flex items-center justify-between rounded-lg bg-card border border-border px-3 py-2 shadow-2xl shrink-0">
            {!leftCollapsed && (
              <div className="flex items-center gap-1.5 min-w-0">
                <Sparkles className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                <span className="text-[11px] font-semibold text-foreground truncate">
                  {workspaceName || taskId}
                </span>
                {(meta.raster_title || meta.file_name) && (
                  <span className="text-[10px] font-mono text-sky-400 truncate">
                    · {meta.raster_title || meta.file_name}
                  </span>
                )}
                {meta.zone_counts?.total ? (
                  <span className="text-[9.5px] font-mono text-muted-foreground shrink-0">
                    ({meta.zone_counts.total}w)
                  </span>
                ) : null}
              </div>
            )}
            <div className="flex items-center gap-1 shrink-0">
              {!leftCollapsed && (
                <button
                  type="button"
                  title="Regenerate Dynamic HUD"
                  onClick={() => setForceRefreshCount((c) => c + 1)}
                  className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer"
                >
                  {loading ? (
                    <Loader2 className="w-3 h-3 animate-spin text-teal-400" />
                  ) : (
                    <RefreshCw className="w-3 h-3" />
                  )}
                </button>
              )}
              <button
                type="button"
                title={leftCollapsed ? 'Expand HUD' : 'Collapse HUD'}
                onClick={() => setLeftCollapsed((c) => !c)}
                className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer"
              >
                {leftCollapsed ? (
                  <ChevronRight className="w-3.5 h-3.5" />
                ) : (
                  <ChevronLeft className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          {!leftCollapsed && (
            <div className="flex-1 overflow-y-auto no-scrollbar space-y-2 pb-1">
              {loading && !leftSurface && (
                <div className="pointer-events-auto rounded-lg bg-card border border-border shadow-2xl p-3 flex items-center gap-2 text-[11px] text-muted-foreground">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-400" />
                  <span>Composing scientific widgets...</span>
                </div>
              )}
              {error && (
                <div className="pointer-events-auto rounded-lg bg-card border border-rose-500/40 shadow-2xl p-2.5 text-[11px] text-rose-300">
                  {error}
                </div>
              )}
              {leftSurface && <A2uiSurface key={`left_${surfaceVersion}`} surface={leftSurface} />}
            </div>
          )}
        </div>
      )}

      {/* 2. BOTTOM SEMANTIC ZONE (`globe_bottom`: temporal, comparison, wide visualizations — NO clipped scrollbox!) */}
      {hasActiveDashboard && bottomSurface && (
        <div
          style={{
            left:
              showLeftZone && !leftCollapsed
                ? 'calc(60px + clamp(276px, 21vw, 332px) + 12px)'
                : '76px',
            right: 'calc(16px + clamp(276px, 21vw, 332px) + 12px)',
          }}
          className="fixed bottom-3 z-20 pointer-events-none transition-all duration-200"
        >
          <A2uiSurface key={`bottom_${surfaceVersion}`} surface={bottomSurface} />
        </div>
      )}

      {/* 3. RIGHT SEMANTIC ZONE (Analysis Overlays + `globe_right`: legends, controls, metadata) */}
      <div className="fixed top-[58px] right-4 bottom-3 w-[clamp(276px,21vw,332px)] z-20 pointer-events-none flex flex-col gap-2 overflow-y-auto no-scrollbar pb-1">
        {rightTopContent}
        {hasActiveDashboard && rightSurface && (
          <div className="shrink-0">
            <A2uiSurface key={`right_${surfaceVersion}`} surface={rightSurface} />
          </div>
        )}
      </div>
    </GeoHudContext.Provider>
  );
};
