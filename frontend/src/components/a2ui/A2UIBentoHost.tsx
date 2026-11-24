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
    if (!taskId || !rasterPath) {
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
            path: rasterPath,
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
  }, [taskId, rasterPath, band, refreshNonce, forceRefreshCount]);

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
  const hasActiveRaster = Boolean(taskId && rasterPath);

  return (
    <GeoHudContext.Provider value={hudLiveState}>
      {/* 1. LEFT PERIMETER ZONE (`globe_left`) */}
      {showLeftZone && hasActiveRaster && (
        <div
          className={`fixed left-[64px] top-[58px] bottom-3 z-20 pointer-events-none flex flex-col gap-2 transition-all duration-200 ${
            leftCollapsed ? 'w-[42px]' : 'w-[316px]'
          }`}
        >
          {/* Compact header bar */}
          <div className="pointer-events-auto flex items-center justify-between rounded-xl bg-card border border-border px-2.5 py-1.5 shadow-lg">
            {!leftCollapsed && (
              <div className="flex items-center gap-1.5 min-w-0">
                <Sparkles className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                <span className="text-[11px] font-mono text-foreground truncate">
                  A2UI · {meta.file_name || rasterPath?.split('/').pop()}
                </span>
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
                <div className="pointer-events-auto rounded-xl bg-card border border-border p-3 flex items-center gap-2 text-[11px] text-muted-foreground">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-400" />
                  <span>Composing dynamic A2UI widgets...</span>
                </div>
              )}
              {error && (
                <div className="pointer-events-auto rounded-xl bg-card border border-rose-500/40 p-2.5 text-[11px] text-rose-300">
                  {error}
                </div>
              )}
              {leftSurface && <A2uiSurface key={`left_${surfaceVersion}`} surface={leftSurface} />}
            </div>
          )}
        </div>
      )}

      {/* 2. LOWER-MIDDLE HORIZONTAL SHELF (`globe_bottom`) — Sleek single-row shelf */}
      {hasActiveRaster && bottomSurface && (
        <div
          className={`fixed bottom-3 z-20 pointer-events-none transition-all duration-200 ${
            showLeftZone && !leftCollapsed ? 'left-[392px]' : 'left-[80px]'
          } right-[344px] max-h-[205px] overflow-y-auto no-scrollbar`}
        >
          <A2uiSurface key={`bottom_${surfaceVersion}`} surface={bottomSurface} />
        </div>
      )}

      {/* 3. RIGHT PERIMETER ZONE (Analysis Overlays + `globe_right`) */}
      <div className="fixed top-[58px] right-4 bottom-3 w-[316px] z-20 pointer-events-none flex flex-col gap-2 overflow-y-auto no-scrollbar pb-1">
        {rightTopContent}
        {hasActiveRaster && rightSurface && (
          <div className="shrink-0">
            <A2uiSurface key={`right_${surfaceVersion}`} surface={rightSurface} />
          </div>
        )}
      </div>
    </GeoHudContext.Provider>
  );
};
