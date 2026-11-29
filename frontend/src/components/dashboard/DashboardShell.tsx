import React, { useEffect, useMemo, useState } from 'react';
import { A2uiSurface, ReactCatalogComponent } from '@a2ui/react/v0_9';
import {
  MessageProcessor,
  RELAXED_VALIDATION,
  SurfaceModel,
} from '@a2ui/web_core/v0_9';
import { geollmScienceCatalog } from './geollmScienceCatalog';
import {
  ExpandedWidgetModalView,
} from './ScientificWidgets';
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
  Sparkles,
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
    [taskId]
  );

  const [surfaces, setSurfaces] = useState<{
    left?: SurfaceModel<ReactCatalogComponent>;
    right?: SurfaceModel<ReactCatalogComponent>;
    bottom?: SurfaceModel<ReactCatalogComponent>;
  }>({});

  // 1. Auto-trigger one-time-per-task dashboard generation when task has outputs
  useEffect(() => {
    if (!taskId || !hasOutputs) return;
    if (!taskDash || taskDash.status === 'idle') {
      void streamTaskDashboard(taskId, {
        path: primaryLayerPath || undefined,
        band: activeBand,
      });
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
  }, [processor, taskDash?.a2uiMessages, taskDash?.versionNonce]);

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
  const isError = taskDash?.status === 'error';
  const isReady = taskDash?.status === 'ready' && Boolean(surfaces.left);

  // Auto-collapse dashboard when the left Chat drawer expands
  const showRegions = !isConsoleOpen && isVisible && hasOutputs && (isReady || isLoading || isError);

  return (
    <>
      {/* Top-Left Scientific Cockpit Control Bar — identical styling to GlobeView top toolbar & Analysis Overlays */}
      {hasOutputs && !isConsoleOpen && (
        <div className="absolute top-3.5 left-[60px] z-20 flex items-center gap-2 flex-wrap pointer-events-auto">
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border shadow-lg">
            <Sparkles className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className="text-[11.5px] font-semibold text-foreground">
              {taskDash?.scientificDomain || 'Scientific Geospatial Cockpit'}
            </span>
            {taskDash?.dataModel?.active_file?.file_name && (
              <span className="font-mono text-[10px] text-sky-400 bg-sky-400/15 px-1.5 py-0.5 rounded-md">
                {taskDash.dataModel.active_file.file_name}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={toggleVisible}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11.5px] font-medium border shadow-lg transition-colors ${
              isVisible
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
            disabled={isLoading}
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
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-teal-400' : ''}`} />
            <span>{isLoading ? 'Synthesizing…' : 'Regenerate'}</span>
          </button>

          {tempGlobeOverlay && tempGlobeOverlay.taskId === taskId && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-card border border-teal-500/40 text-teal-400 text-[11px] font-mono shadow-lg">
              <span>Tool Overlay: {tempGlobeOverlay.title}</span>
              <button
                type="button"
                onClick={() => setTempGlobeOverlay(null)}
                className="p-0.5 rounded text-muted-foreground hover:text-rose-400 transition-colors"
                title="Clear temporary tool overlay from 3D globe"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* REGION 1: LEFT SCROLLABLE COLUMN (`surfaceId="region-left"`) */}
      {showRegions && (
        <div className="absolute top-[52px] left-[60px] bottom-3 w-[clamp(290px,23.5vw,385px)] z-20 pointer-events-auto overflow-y-auto no-scrollbar pr-0.5 flex flex-col gap-2">
          {isError ? (
            <div className="rounded-lg bg-card border border-red-500/30 p-3 text-xs text-red-400 shadow-2xl space-y-2">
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
            <div className="space-y-2">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-[185px] rounded-lg bg-card border border-border p-3 shadow-2xl flex flex-col justify-between animate-pulse"
                >
                  <div className="h-3.5 w-2/3 bg-muted rounded" />
                  <div className="flex-1 my-3 bg-muted/80 border border-border rounded-md flex items-center justify-center">
                    <Loader2 className="w-5 h-5 text-teal-400 animate-spin" />
                  </div>
                  <div className="h-2.5 w-1/3 bg-muted rounded" />
                </div>
              ))}
            </div>
          ) : (
            surfaces.left && <A2uiSurface surface={surfaces.left} />
          )}
        </div>
      )}

      {/* REGION 2: BOTTOM-MIDDLE 12-COLUMN HORIZONTAL DOCK (`surfaceId="region-bottom"`) */}
      {showRegions && (
        <div className="absolute bottom-3 left-[clamp(362px,28vw,458px)] right-[clamp(306px,24.8vw,402px)] z-20 pointer-events-auto max-h-[34vh] overflow-y-auto no-scrollbar">
          {isLoading && !surfaces.bottom ? (
            <div className="grid grid-cols-12 gap-2">
              <div className="col-span-7 h-[190px] rounded-lg bg-card border border-border shadow-2xl animate-pulse" />
              <div className="col-span-5 h-[190px] rounded-lg bg-card border border-border shadow-2xl animate-pulse" />
            </div>
          ) : (
            surfaces.bottom && <A2uiSurface surface={surfaces.bottom} />
          )}
        </div>
      )}

      {/* REGION 3: RIGHT SCROLLABLE COLUMN (Collapsible Analysis Overlays docked at top + `surfaceId="region-right"` below) */}
      <div className="absolute top-[52px] right-4 bottom-3 w-[clamp(290px,23.5vw,385px)] z-20 pointer-events-none flex flex-col gap-2 overflow-y-auto no-scrollbar pb-1">
        {rightColumnTopSlot}
        {showRegions && (
          <div className="pointer-events-auto flex flex-col gap-2">
            {isLoading && !surfaces.right ? (
              <div className="space-y-2">
                {[1, 2].map((i) => (
                  <div
                    key={i}
                    className="h-[180px] rounded-lg bg-card border border-border shadow-2xl animate-pulse"
                  />
                ))}
              </div>
            ) : (
              surfaces.right && <A2uiSurface surface={surfaces.right} />
            )}
          </div>
        )}
      </div>

      {/* Fullscreen Chart Expansion Modal */}
      <ExpandedWidgetModalView />
    </>
  );
};
