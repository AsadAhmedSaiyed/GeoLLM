import React, { useEffect, useMemo, useState } from 'react';
import { A2uiSurface, ReactCatalogComponent } from '@a2ui/react/v0_9';
import {
  MessageProcessor,
  RELAXED_VALIDATION,
  SurfaceModel,
} from '@a2ui/web_core/v0_9';
import { geollmScienceCatalog } from './geollmScienceCatalog';
import { ExpandedWidgetModalView } from './widgetLibrary/ExpandedWidgetModal';
import { useDashboardStore } from '@/stores/useDashboardStore';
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
  const taskDash = useDashboardStore((s) => s.byTaskId[taskId]);
  const setCurrentTaskId = useDashboardStore((s) => s.setCurrentTaskId);
  const isVisible = useDashboardStore((s) => s.isVisible);
  const toggleVisible = useDashboardStore((s) => s.toggleVisible);
  const tempGlobeOverlay = useDashboardStore((s) => s.tempGlobeOverlay);
  const setTempGlobeOverlay = useDashboardStore((s) => s.setTempGlobeOverlay);
  const consumePendingPatches = useDashboardStore((s) => s.consumePendingPatches);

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
    [taskId, taskDash?.a2uiMessages]
  );

  const [surfaces, setSurfaces] = useState<{
    left?: SurfaceModel<ReactCatalogComponent>;
    right?: SurfaceModel<ReactCatalogComponent>;
    bottom?: SurfaceModel<ReactCatalogComponent>;
  }>({});

  // 1. Auto-trigger one-time-per-task dashboard generation after DOM regions mount so getBoundingClientRect() is exact
  useEffect(() => {
    if (!taskId || !hasOutputs) return;
    if (!taskDash || taskDash.status === 'idle') {
      const raf = window.requestAnimationFrame(() => {
        void streamTaskDashboard(taskId, {
          path: primaryLayerPath || undefined,
          band: activeBand,
        });
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [taskId, hasOutputs, taskDash, primaryLayerPath, activeBand]);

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
    const patches = consumePendingPatches(taskId);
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
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border text-muted-foreground hover:text-foreground text-[11.5px] font-medium shadow-lg transition-colors disabled:opacity-50"
            title="Regenerate task dashboard via LLM"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${(isLoading || isRegenerating) ? 'animate-spin text-teal-400' : ''}`} />
            <span>{(isLoading || isRegenerating) ? 'Synthesizing…' : 'Regenerate'}</span>
          </button>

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
                  })
                }
                className="px-1.5 py-0.5 rounded bg-teal-500/15 border border-teal-500/40 text-teal-400 hover:border-sky-400/50 text-[10px] font-medium shrink-0"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={() => clearRegenError(taskId)}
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

      {/* U-SHAPE LEFT WING (2-col Bento Grid; empty cells transparent & click-through) */}
      {showRegions && (isError || isLoading || leftCount > 0) && (
        <div
          data-dashboard-region="left"
          data-u-extend-left={extendLeft ? 'true' : 'false'}
          className={`absolute top-[50px] left-[58px] ${
            extendLeft
              ? 'bottom-[calc(10px+clamp(220px,28vh,268px)+10px)]'
              : 'bottom-2.5'
          } w-[min(360px,25vw)] z-20 pointer-events-none overflow-y-auto overscroll-contain no-scrollbar [&>div]:min-h-full`}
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
                  <div className="flex-1 my-2 bg-muted/80 border border-border rounded-md flex items-center justify-center">
                    <Loader2 className="w-5 h-5 text-teal-400 animate-spin" />
                  </div>
                  <div className="h-2.5 w-1/3 bg-muted rounded" />
                </div>
              ))}
            </div>
          ) : (
            surfaces.left && <A2uiSurface key={`${taskId}-left-${taskDash?.versionNonce || 0}`} surface={surfaces.left} />
          )}
        </div>
      )}

      {/* U-SHAPE HORIZONTAL BOTTOM BASE (K-col × 2-row Bento Grid; empty cells click-through) */}
      {showRegions && (isLoading || bottomCount > 0) && (
        <div
          data-dashboard-region="bottom_middle"
          data-u-extend-left={extendLeft ? 'true' : 'false'}
          data-u-extend-right={extendRight ? 'true' : 'false'}
          className={`absolute bottom-2.5 ${
            extendLeft ? 'left-[58px]' : 'left-[calc(58px+min(360px,25vw)+10px)]'
          } ${
            extendRight ? 'right-3.5' : 'right-[calc(14px+min(360px,25vw)+10px)]'
          } h-[clamp(220px,28vh,268px)] z-20 pointer-events-none overflow-hidden [&>div]:h-full`}
        >
          {isLoading && !surfaces.bottom ? (
            <div className="pointer-events-auto grid grid-cols-12 gap-2.5 h-full">
              <div className="col-span-7 h-full rounded-lg bg-card border border-border shadow-2xl animate-pulse" />
              <div className="col-span-5 h-full rounded-lg bg-card border border-border shadow-2xl animate-pulse" />
            </div>
          ) : (
            surfaces.bottom && <A2uiSurface key={`${taskId}-bottom-${taskDash?.versionNonce || 0}`} surface={surfaces.bottom} />
          )}
        </div>
      )}

      {/* U-SHAPE RIGHT WING (2-col Bento Grid below Analysis Overlays) */}
      <div
        className={`absolute top-3.5 right-3.5 ${
          showRegions && extendRight && (isLoading || bottomCount > 0)
            ? 'bottom-[calc(10px+clamp(220px,28vh,268px)+10px)]'
            : 'bottom-2.5'
        } w-[min(360px,25vw)] z-20 pointer-events-none flex flex-col gap-2.5 overflow-hidden`}
      >
        <div data-analysis-overlays-slot="true" className="w-full flex flex-col gap-2.5 shrink-0">
          {rightColumnTopSlot}
        </div>
        {showRegions && (isLoading || rightCount > 0) && (
          <div
            data-dashboard-region="right"
            data-u-extend-right={extendRight ? 'true' : 'false'}
            className="pointer-events-none flex-1 min-h-0 overflow-y-auto overscroll-contain no-scrollbar [&>div]:min-h-full"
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
              surfaces.right && <A2uiSurface key={`${taskId}-right-${taskDash?.versionNonce || 0}`} surface={surfaces.right} />
            )}
          </div>
        )}
      </div>

      {/* Fullscreen Chart Expansion Modal */}
      <ExpandedWidgetModalView />
    </>
  );
};
