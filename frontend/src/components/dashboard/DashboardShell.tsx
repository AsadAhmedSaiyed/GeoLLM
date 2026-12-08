import React, { useEffect, useMemo, useRef, useState } from 'react';
import { A2uiSurface, ReactCatalogComponent } from '@a2ui/react/v0_9';
import {
  MessageProcessor,
  RELAXED_VALIDATION,
  SurfaceModel,
} from '@a2ui/web_core/v0_9';
import { geollmScienceCatalog } from './geollmScienceCatalog';
import { BentoExpandedModalView } from './bento/BentoExpandedModal';
import { taskModeKey, useDashboardStore } from '@/stores/useDashboardStore';
import {
  streamTaskDashboard,
  patchActiveFileData,
} from '@/services/dashboardStream';
import {
  Eye,
  EyeOff,
  RefreshCw,
  Loader2,
  X,
} from 'lucide-react';

export interface DashboardShellProps {
  taskId: string;
  hasOutputs: boolean;
  isConsoleOpen: boolean;
  primaryLayerPath: string | null;
  activeBand: number;
  rightColumnTopSlot?: React.ReactNode;
}

export const DashboardShell: React.FC<DashboardShellProps> = ({
  taskId,
  hasOutputs,
  isConsoleOpen,
  primaryLayerPath,
  activeBand,
  rightColumnTopSlot,
}) => {
  const layoutMode = useDashboardStore((s) => s.layoutMode);
  const setLayoutMode = useDashboardStore((s) => s.setLayoutMode);
  const taskDash = useDashboardStore((s) => s.byTaskId[taskModeKey(taskId, layoutMode)]);
  const isBento = layoutMode === 'bento_2d';
  const setCurrentTaskId = useDashboardStore((s) => s.setCurrentTaskId);
  const isVisible = useDashboardStore((s) => s.isVisible);
  const toggleVisible = useDashboardStore((s) => s.toggleVisible);
  const tempGlobeOverlay = useDashboardStore((s) => s.tempGlobeOverlay);
  const setTempGlobeOverlay = useDashboardStore((s) => s.setTempGlobeOverlay);
  const consumePendingPatches = useDashboardStore((s) => s.consumePendingPatches);
  const overlaysSlotRef = useRef<HTMLDivElement | null>(null);
  const lastViewportByKeyRef = useRef<Record<string, { w: number; h: number }>>({});

  // Trigger chart resize whenever Analysis Overlays collapses/expands so right-wing charts reflow cleanly
  useEffect(() => {
    const el = overlaysSlotRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let rafId: number | null = null;
    const ro = new ResizeObserver(() => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        window.dispatchEvent(new Event('resize'));
        rafId = null;
      });
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [rightColumnTopSlot]);

  useEffect(() => {
    if (taskId) setCurrentTaskId(taskId);
  }, [taskId, setCurrentTaskId]);

  const processor = useMemo(
    () =>
      new MessageProcessor([geollmScienceCatalog], undefined, {
        version: 'v0.9',
        validationConfig: RELAXED_VALIDATION,
        reportErrorsOnly: true,
      }),
    [taskId, layoutMode, taskDash?.a2uiMessages]
  );

  const [surfaces, setSurfaces] = useState<{
    left?: SurfaceModel<ReactCatalogComponent>;
    right?: SurfaceModel<ReactCatalogComponent>;
    bottom?: SurfaceModel<ReactCatalogComponent>;
  }>({});

  // 1. Auto-trigger one-time-per-(task, mode) dashboard generation after DOM regions mount
  useEffect(() => {
    if (!taskId || !hasOutputs) return;
    if (!taskDash || taskDash.status === 'idle') {
      const raf = window.requestAnimationFrame(() => {
        lastViewportByKeyRef.current[taskModeKey(taskId, layoutMode)] = {
          w: window.innerWidth,
          h: window.innerHeight,
        };
        void streamTaskDashboard(taskId, {
          path: primaryLayerPath || undefined,
          band: activeBand,
          layoutMode,
        });
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [taskId, layoutMode, hasOutputs, taskDash, primaryLayerPath, activeBand]);

  // 1b. Bento-only 0-LLM-call atomic reflow when the viewport changes significantly (e.g. pane resize)
  useEffect(() => {
    if (!isBento || !taskId || !hasOutputs || taskDash?.status !== 'ready') return;
    const key = taskModeKey(taskId, layoutMode);
    let timer: number | null = null;

    const maybeReflow = () => {
      const cw = window.innerWidth;
      const ch = window.innerHeight;
      const prev = lastViewportByKeyRef.current[key];
      if (!prev) {
        lastViewportByKeyRef.current[key] = { w: cw, h: ch };
        return;
      }
      if (Math.abs(cw - prev.w) >= 120 || Math.abs(ch - prev.h) >= 100) {
        lastViewportByKeyRef.current[key] = { w: cw, h: ch };
        void streamTaskDashboard(taskId, {
          path: primaryLayerPath || undefined,
          band: activeBand,
          layoutMode: 'bento_2d',
          reflow: true,
        });
      }
    };

    maybeReflow();

    const onResize = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(maybeReflow, 300);
    };

    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [isBento, taskId, layoutMode, hasOutputs, taskDash?.status, primaryLayerPath, activeBand]);

  // 2. Instantaneous (0-LLM-call) active_file patch whenever user switches GeoTIFF file in Analysis Overlays
  useEffect(() => {
    if (!taskId || !primaryLayerPath) return;
    if (
      taskDash?.status === 'ready' &&
      taskDash.activeFilePath &&
      taskDash.activeFilePath !== primaryLayerPath
    ) {
      void patchActiveFileData(taskId, primaryLayerPath, activeBand);
    }
  }, [taskId, primaryLayerPath, activeBand, taskDash?.status, taskDash?.activeFilePath]);

  // 3. Process full A2UI v0.9 messages (`createSurface`, `updateDataModel`, `updateComponents`)
  useEffect(() => {
    if (!taskDash || !taskDash.a2uiMessages || taskDash.a2uiMessages.length === 0) {
      setSurfaces({});
      return;
    }
    const errs = processor.processMessagesWithErrors(taskDash.a2uiMessages, {
      validationConfig: RELAXED_VALIDATION,
    });
    const nextSurfaces = {
      left: processor.getSurface('region-left'),
      right: processor.getSurface('region-right'),
      bottom: processor.getSurface('region-bottom'),
    };
    console.log(
      `%c[A2UI Dashboard] A2UI v0.9 MessageProcessor mounted ${taskDash.a2uiMessages.length} messages → surfaces=[region-left:${Boolean(
        nextSurfaces.left
      )}, region-right:${Boolean(nextSurfaces.right)}, region-bottom:${Boolean(
        nextSurfaces.bottom
      )}] (validationErrors=${errs.length})`,
      'color: #a78bfa; font-weight: bold;'
    );
    setSurfaces(nextSurfaces);
  }, [taskId, processor, taskDash?.a2uiMessages, taskDash?.versionNonce]);

  // 4. Process incremental 0-LLM-call `updateDataModel` patches on file switch
  useEffect(() => {
    if (!taskDash || !taskDash.pendingPatches || taskDash.pendingPatches.length === 0) {
      return;
    }
    const patches = consumePendingPatches(taskId, layoutMode);
    if (patches.length > 0) {
      processor.processMessagesWithErrors(patches, {
        validationConfig: RELAXED_VALIDATION,
      });
      setSurfaces({
        left: processor.getSurface('region-left'),
        right: processor.getSurface('region-right'),
        bottom: processor.getSurface('region-bottom'),
      });
    }
  }, [
    processor,
    taskId,
    taskDash?.pendingPatches,
    taskDash?.versionNonce,
    consumePendingPatches,
  ]);

  const isLoading = taskDash?.status === 'loading';
  const isRegenerating = Boolean(taskDash?.isRegenerating);
  const regenError = taskDash?.regenError || null;
  const clearRegenError = useDashboardStore((s) => s.clearRegenError);
  const isError = taskDash?.status === 'error';
  const uLayout =
    (taskDash?.dataModel as any)?.meta?.u_layout ||
    taskDash?.plan?.u_layout ||
    'full_bottom';
  const extendLeft = uLayout === 'full_bottom' || uLayout === 'left_bottom';
  const extendRight = uLayout === 'full_bottom' || uLayout === 'right_bottom';
  const hasAnySurface = Boolean(surfaces.left || surfaces.right || surfaces.bottom);
  const isReady = taskDash?.status === 'ready' && hasAnySurface;

  const leftCount = taskDash?.plan?.left?.length ?? 1;
  const rightCount = taskDash?.plan?.right?.length ?? 1;
  const bottomCount = taskDash?.plan?.bottom_middle?.length ?? 1;

  // Auto-collapse dashboard when the left Chat drawer expands
  const showRegions = !isConsoleOpen && isVisible && hasOutputs && (isReady || isLoading || isError);

  return (
    <>
      {/* Top-Left Scientific Cockpit Control Bar — identical styling to GlobeView top toolbar & Analysis Overlays */}
      {hasOutputs && !isConsoleOpen && (
        <div className="absolute top-3.5 left-[60px] z-20 flex items-center gap-2 flex-wrap pointer-events-auto">
          <button
            type="button"
            onClick={toggleVisible}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11.5px] font-medium border shadow-lg transition-colors ${isVisible
              ? 'bg-card text-sky-400 border-sky-400/50'
              : 'bg-card text-muted-foreground border-border hover:text-foreground'
              }`}
            title={isVisible ? 'Hide 3-Region Scientific Dashboard' : 'Show 3-Region Scientific Dashboard'}
          >
            {isVisible ? (
              <>
                <EyeOff className="w-3.5 h-3.5" />
                <span>Hide Cockpit</span>
              </>
            ) : (
              <>
                <Eye className="w-3.5 h-3.5" />
                <span>Show Cockpit</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={isLoading || isRegenerating}
            onClick={() =>
              void streamTaskDashboard(taskId, {
                path: primaryLayerPath || undefined,
                band: activeBand,
                force: true,
                layoutMode,
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border text-muted-foreground hover:text-foreground text-[11.5px] font-medium shadow-lg transition-colors disabled:opacity-50"
            title="Regenerate task dashboard via LLM"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${(isLoading || isRegenerating) ? 'animate-spin text-teal-400' : ''}`} />
            <span>{(isLoading || isRegenerating) ? 'Synthesizing…' : 'Regenerate'}</span>
          </button>

          {/* Dual-Mode Toggle: Classic 1D Backup vs 2D Bento Cell Grid */}
          <div
            className="inline-flex items-center rounded-lg bg-card border border-border p-0.5 shadow-lg"
            role="group"
            aria-label="Dashboard layout mode"
          >
            <button
              type="button"
              onClick={() => setLayoutMode('classic_1d')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                layoutMode === 'classic_1d'
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-400/40'
                  : 'text-muted-foreground hover:text-foreground border border-transparent'
              }`}
              title="Classic 1D U-shaped dashboard (13 core widgets)"
            >
              Classic
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('bento_2d')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                layoutMode === 'bento_2d'
                  ? 'bg-teal-500/20 text-teal-300 border border-teal-400/40'
                  : 'text-muted-foreground hover:text-foreground border border-transparent'
              }`}
              title="2D iOS/Android-style Bento cell grid (100-widget library)"
            >
              Bento
            </button>
          </div>

          {regenError && !isRegenerating && (
            <div className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-card border border-red-500/40 text-red-400 text-[10.5px] shadow-lg max-w-[44vw]">
              <span className="truncate" title={regenError}>
                Regenerate failed: {regenError}
              </span>
              <button
                type="button"
                onClick={() =>
                  void streamTaskDashboard(taskId, {
                    path: primaryLayerPath || undefined,
                    band: activeBand,
                    force: true,
                    layoutMode,
                  })
                }
                className="px-1.5 py-0.5 rounded bg-teal-500/15 border border-teal-500/40 text-teal-400 hover:border-sky-400/50 text-[10px] font-medium shrink-0"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={() => clearRegenError(taskId, layoutMode)}
                className="p-0.5 rounded text-muted-foreground hover:text-red-300 transition-colors shrink-0"
                title="Dismiss regeneration error"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {tempGlobeOverlay && tempGlobeOverlay.taskId === taskId && (
            <div className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-card border border-teal-500/40 text-teal-400 text-[10.5px] font-mono shadow-lg max-w-[46vw]">
              <span className="truncate font-semibold">{tempGlobeOverlay.title}</span>
              {tempGlobeOverlay.legend && (
                <span
                  title={tempGlobeOverlay.legend.meaning}
                  className="inline-flex items-center gap-1.5 text-[9.5px] text-muted-foreground border-l border-border pl-2 shrink-0"
                >
                  <span>{tempGlobeOverlay.legend.low_label}</span>
                  <span
                    className="w-10 h-2 rounded-full inline-block"
                    style={{
                      background: `linear-gradient(90deg, ${tempGlobeOverlay.legend.low_color}, ${tempGlobeOverlay.legend.high_color})`,
                    }}
                  />
                  <span>{tempGlobeOverlay.legend.high_label}</span>
                </span>
              )}
              <button
                type="button"
                onClick={() => setTempGlobeOverlay(null)}
                className="p-0.5 rounded text-muted-foreground hover:text-rose-400 transition-colors shrink-0"
                title="Clear temporary tool overlay from 3D globe"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* U-SHAPE LEFT WING */}
      {showRegions && (isError || isLoading || leftCount > 0) && (
        <div
          data-dashboard-region="left"
          data-u-extend-left={extendLeft ? 'true' : 'false'}
          className={`absolute top-[96px] lg:top-[50px] left-[58px] ${
            extendLeft
              ? isBento
                ? 'bottom-[calc(10px+clamp(220px,28vh,268px)+10px)]'
                : 'bottom-[calc(10px+clamp(190px,26vh,236px)+10px)]'
              : 'bottom-2.5'
          } ${
            isBento
              ? 'w-[min(360px,25vw)] pointer-events-none overflow-hidden [&>div]:h-full'
              : 'w-[min(320px,23vw)] pointer-events-auto overflow-y-auto overscroll-contain no-scrollbar [&>div]:min-h-full'
          } z-20`}
        >
          {isError ? (
            <div className="pointer-events-auto rounded-lg bg-card border border-red-500/30 p-3 text-xs text-red-400 shadow-2xl space-y-2">
              <div className="font-semibold text-[11.5px]">Dashboard Planner Error</div>
              <div className="font-mono text-[10px] bg-red-500/10 border border-red-500/30 rounded px-2 py-1.5 break-words">
                {taskDash?.error || 'LLM planner failed'}
              </div>
              <button
                type="button"
                onClick={() =>
                  void streamTaskDashboard(taskId, {
                    path: primaryLayerPath || undefined,
                    band: activeBand,
                    force: true,
                    layoutMode,
                  })
                }
                className="px-2.5 py-1 rounded-md bg-teal-500/15 border border-teal-500/40 text-teal-400 hover:border-sky-400/50 text-[10.5px] font-medium"
              >
                Retry LLM Generation
              </button>
            </div>
          ) : isLoading && !surfaces.left ? (
            <div className="pointer-events-auto h-full flex flex-col gap-2.5 min-h-0">
              {[1, 2].map((i) => (
                <div
                  key={i}
                  className="flex-1 min-h-0 rounded-lg bg-card border border-border p-3 shadow-2xl flex flex-col justify-between animate-pulse"
                >
                  <div className="h-3.5 w-2/3 bg-muted rounded" />
                  <div className="flex-1 my-2 bg-muted border border-border rounded-md flex items-center justify-center">
                    <Loader2 className="w-5 h-5 text-teal-400 animate-spin" />
                  </div>
                  <div className="h-2.5 w-1/3 bg-muted rounded" />
                </div>
              ))}
            </div>
          ) : (
            surfaces.left && (
              <A2uiSurface
                key={`${taskId}-${layoutMode}-left-${taskDash?.versionNonce || 0}`}
                surface={surfaces.left}
              />
            )
          )}
        </div>
      )}

      {/* U-SHAPE HORIZONTAL BOTTOM BASE */}
      {showRegions && (isLoading || bottomCount > 0) && (
        <div
          data-dashboard-region="bottom_middle"
          data-u-extend-left={extendLeft ? 'true' : 'false'}
          data-u-extend-right={extendRight ? 'true' : 'false'}
          className={`absolute bottom-2.5 ${
            extendLeft
              ? 'left-[58px]'
              : isBento
              ? 'left-[calc(58px+min(360px,25vw)+10px)]'
              : 'left-[calc(58px+min(320px,23vw)+10px)]'
          } ${
            extendRight
              ? 'right-3.5'
              : isBento
              ? 'right-[calc(14px+min(360px,25vw)+10px)]'
              : 'right-[calc(14px+min(320px,23vw)+10px)]'
          } ${
            isBento ? 'h-[clamp(220px,28vh,268px)] pointer-events-none' : 'h-[clamp(190px,26vh,236px)] pointer-events-auto'
          } z-20 overflow-hidden [&>div]:h-full`}
        >
          {isLoading && !surfaces.bottom ? (
            <div className="pointer-events-auto grid grid-cols-12 gap-2.5 h-full">
              <div className="col-span-7 h-full rounded-lg bg-card border border-border shadow-2xl animate-pulse" />
              <div className="col-span-5 h-full rounded-lg bg-card border border-border shadow-2xl animate-pulse" />
            </div>
          ) : (
            surfaces.bottom && (
              <A2uiSurface
                key={`${taskId}-${layoutMode}-bottom-${taskDash?.versionNonce || 0}`}
                surface={surfaces.bottom}
              />
            )
          )}
        </div>
      )}

      {/* U-SHAPE RIGHT WING (below Analysis Overlays) */}
      <div
        className={`absolute top-3.5 right-3.5 ${
          showRegions && extendRight && (isLoading || bottomCount > 0)
            ? isBento
              ? 'bottom-[calc(10px+clamp(220px,28vh,268px)+10px)]'
              : 'bottom-[calc(10px+clamp(190px,26vh,236px)+10px)]'
            : 'bottom-2.5'
        } ${
          isBento ? 'w-[min(360px,25vw)]' : 'w-[min(320px,23vw)]'
        } z-20 pointer-events-none flex flex-col gap-2.5 overflow-hidden`}
      >
        <div
          ref={overlaysSlotRef}
          data-analysis-overlays-slot="true"
          className="w-full flex flex-col gap-2.5 shrink-0"
        >
          {rightColumnTopSlot}
        </div>
        {showRegions && (isLoading || rightCount > 0) && (
          <div
            data-dashboard-region="right"
            data-u-extend-right={extendRight ? 'true' : 'false'}
            className={`${
              isBento
                ? 'pointer-events-none overflow-hidden [&>div]:h-full'
                : 'pointer-events-auto overflow-y-auto overscroll-contain no-scrollbar [&>div]:min-h-full'
            } flex-1 min-h-0`}
          >
            {isLoading && !surfaces.right ? (
              <div className="pointer-events-auto h-full flex flex-col gap-2.5 min-h-0">
                {[1, 2].map((i) => (
                  <div
                    key={i}
                    className="flex-1 min-h-0 rounded-lg bg-card border border-border shadow-2xl animate-pulse"
                  />
                ))}
              </div>
            ) : (
              surfaces.right && (
                <A2uiSurface
                  key={`${taskId}-${layoutMode}-right-${taskDash?.versionNonce || 0}`}
                  surface={surfaces.right}
                />
              )
            )}
          </div>
        )}
      </div>

      {/* Fullscreen Chart Expansion Modal */}
      <BentoExpandedModalView />
    </>
  );
};
