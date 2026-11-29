import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EventType } from '@ag-ui/core';
import {
  MessageProcessor,
  RELAXED_VALIDATION,
  type SurfaceModel,
} from '@a2ui/web_core/v0_9';
import { A2uiSurface, type ReactCatalogComponent } from '@a2ui/react/v0_9';
import {
  ArrowLeft,
  FileSpreadsheet,
  FlaskConical,
  Layers,
  Loader2,
  Map as MapIcon,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import {
  geollmCatalog,
  GeoHudContext,
  type FilteredStatsSummary,
  type GeoHudAction,
  type GeoHudLiveState,
} from './geollmCatalog';
import { EChartBox } from './EChartBox';
import type { ScientificToolResult } from './A2UIBentoHost';

export interface DashboardGridItem {
  surfaceId: string;
  colSpan: number;
  rowSpan: number;
  variant: 'hero' | 'analytical' | 'workbench' | 'compact' | 'control';
  role: string;
  accent?: string;
}

export interface ScientificDashboardViewProps {
  taskId: string;
  workspaceName: string;
  initialFilePath?: string | null;
  onBackToGlobe: () => void;
}

const ACCENT_TOP: Record<string, string> = {
  teal: '[&_.bg-card]:border-t-2 [&_.bg-card]:border-t-teal-400/80',
  emerald: '[&_.bg-card]:border-t-2 [&_.bg-card]:border-t-emerald-400/80',
  sky: '[&_.bg-card]:border-t-2 [&_.bg-card]:border-t-sky-400/80',
  cyan: '[&_.bg-card]:border-t-2 [&_.bg-card]:border-t-cyan-400/80',
  amber: '[&_.bg-card]:border-t-2 [&_.bg-card]:border-t-amber-400/80',
  rose: '[&_.bg-card]:border-t-2 [&_.bg-card]:border-t-rose-400/80',
  violet: '[&_.bg-card]:border-t-2 [&_.bg-card]:border-t-violet-400/80',
};

const ACCENT_LEFT: Record<string, string> = {
  teal: '[&_.bg-card]:border-l-2 [&_.bg-card]:border-l-teal-400/60',
  emerald: '[&_.bg-card]:border-l-2 [&_.bg-card]:border-l-emerald-400/60',
  sky: '[&_.bg-card]:border-l-2 [&_.bg-card]:border-l-sky-400/60',
  cyan: '[&_.bg-card]:border-l-2 [&_.bg-card]:border-l-cyan-400/60',
  amber: '[&_.bg-card]:border-l-2 [&_.bg-card]:border-l-amber-400/60',
  rose: '[&_.bg-card]:border-l-2 [&_.bg-card]:border-l-rose-400/60',
  violet: '[&_.bg-card]:border-l-2 [&_.bg-card]:border-l-violet-400/60',
};

const COL_SPAN_CLS: Record<number, string> = {
  3: 'col-span-12 md:col-span-6 xl:col-span-3',
  4: 'col-span-12 md:col-span-6 xl:col-span-4',
  5: 'col-span-12 md:col-span-6 xl:col-span-5',
  6: 'col-span-12 md:col-span-6 xl:col-span-6',
  7: 'col-span-12 md:col-span-6 xl:col-span-7',
  8: 'col-span-12 md:col-span-12 xl:col-span-8',
  9: 'col-span-12 md:col-span-12 xl:col-span-9',
  12: 'col-span-12',
};

const fmtArea = (ha: number) =>
  ha >= 1000
    ? `${(ha / 100).toLocaleString(undefined, { maximumFractionDigits: 1 })} km²`
    : `${ha.toLocaleString()} ha`;

const fmtNum = (v: number | string | undefined | null) => {
  if (v === undefined || v === null || v === '') return '—';
  const n = Number(v);
  if (Number.isNaN(n)) return String(v);
  const abs = Math.abs(n);
  if (abs >= 100) return n.toLocaleString(undefined, { maximumFractionDigits: 1 });
  if (abs >= 1) return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return n.toLocaleString(undefined, { maximumFractionDigits: 3 });
};

export const ScientificDashboardView: React.FC<ScientificDashboardViewProps> = ({
  taskId,
  workspaceName,
  initialFilePath = '',
  onBackToGlobe,
}) => {
  const [selectedFilePath, setSelectedFilePath] = useState<string>(initialFilePath || '');
  const [activeBand, setActiveBand] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [dataModel, setDataModel] = useState<Record<string, any>>({});
  const dataModelRef = useRef<Record<string, any>>({});
  dataModelRef.current = dataModel;

  const [meta, setMeta] = useState<Record<string, any>>({});
  const [layoutPlan, setLayoutPlan] = useState<DashboardGridItem[]>([]);
  const [surfaces, setSurfaces] = useState<Record<string, SurfaceModel<ReactCatalogComponent>>>({});
  const [forceRefreshCount, setForceRefreshCount] = useState<number>(0);
  const pendingForceRefreshRef = useRef<boolean>(false);

  // Live scientific filter & workbench state
  const [activeCmap, setActiveCmap] = useState<string>('viridis');
  const [maskRange, setMaskRange] = useState<{ min?: number; max?: number }>({});
  const [filteredStats, setFilteredStats] = useState<FilteredStatsSummary | null>(null);
  const [toolResult, setToolResult] = useState<ScientificToolResult | null>(null);
  const [customExpr, setCustomExpr] = useState<string>('');

  // Reset selected file when switching workspaces
  useEffect(() => {
    setSelectedFilePath(initialFilePath || '');
    setActiveBand(1);
    setMaskRange({});
    setFilteredStats(null);
    setToolResult(null);
  }, [taskId, initialFilePath]);

  // Live filtered stats when threshold sliders move on the selected raster
  const activeRasterPath: string = dataModel?.raster?.path || selectedFilePath || '';
  useEffect(() => {
    const hasFilter = maskRange.min !== undefined || maskRange.max !== undefined;
    if (!activeRasterPath || !hasFilter) {
      setFilteredStats(null);
      return;
    }
    const ctrl = new AbortController();
    const t = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ path: activeRasterPath, band: String(activeBand || 1) });
        if (maskRange.min !== undefined) params.set('mask_min', String(maskRange.min));
        if (maskRange.max !== undefined) params.set('mask_max', String(maskRange.max));
        const r = await fetch(`/api/raster/filtered_stats?${params.toString()}`, { signal: ctrl.signal });
        if (!r.ok) return;
        const d = await r.json();
        if (d?.ok) setFilteredStats(d);
      } catch {
        // ignore abort
      }
    }, 200);
    return () => {
      window.clearTimeout(t);
      ctrl.abort();
    };
  }, [activeRasterPath, activeBand, maskRange.min, maskRange.max]);

  // Execute interactive scientific tools directly inside the dashboard
  const handleAction = useCallback(
    (action: GeoHudAction, dm: Record<string, any>) => {
      const ctx = action.context || {};
      const curPath: string = dm?.raster?.path || selectedFilePath || '';

      switch (action.name) {
        case 'select_dashboard_file':
          if (typeof ctx.path === 'string' && ctx.path) {
            setSelectedFilePath(ctx.path);
            setActiveBand(1);
            setMaskRange({});
            setToolResult(null);
          }
          break;
        case 'set_mask_below':
          setMaskRange((prev) => ({ ...prev, min: Number(ctx.value) }));
          break;
        case 'set_mask_above':
          setMaskRange((prev) => ({ ...prev, max: Number(ctx.value) }));
          break;
        case 'reset_filters':
          setMaskRange({});
          setFilteredStats(null);
          break;
        case 'set_cmap':
          if (typeof ctx.cmap === 'string') setActiveCmap(ctx.cmap);
          break;
        case 'set_band':
          if (typeof ctx.band === 'number') setActiveBand(ctx.band);
          break;
        case 'run_analysis':
        case 'evaluate_recipe': {
          const title = String(ctx.title || 'Scientific Analysis');
          const expr = String(ctx.expr || '');
          const rawLayers = ctx.layers;
          const layersParam =
            typeof rawLayers === 'string'
              ? rawLayers
              : rawLayers && typeof rawLayers === 'object'
              ? Object.entries(rawLayers).map(([k, v]) => `${k}=${v}`).join(';')
              : '';
          const qs = new URLSearchParams({
            task_id: taskId,
            title,
            layers: layersParam,
            expr,
            group_by: String(ctx.group_by || ''),
            unit: String(ctx.unit || ''),
          });
          setCustomExpr(expr);
          setToolResult({ kind: 'loading', label: `Running: ${title}` });
          fetch(`/api/analysis/run?${qs.toString()}`)
            .then((r) => r.json())
            .then((d) => {
              if (d?.ok) {
                setToolResult({ ...d, result_kind: d.kind, kind: 'recipe', isRunning: false, runError: null });
              } else {
                setToolResult({ kind: 'error', message: d?.error || 'Analysis failed.' });
              }
            })
            .catch(() => setToolResult({ kind: 'error', message: 'Analysis request failed.' }));
          break;
        }
        case 'compare_layers': {
          const outputFiles: Array<any> = Array.isArray(dm?.output_files) ? dm.output_files : [];
          const rasterFiles = outputFiles.filter((f) => String(f.kind || '').includes('raster'));
          const resolvePath = (raw?: string) => {
            if (!raw) return '';
            const m = rasterFiles.find(
              (f) => f.path === raw || f.file_name === raw || String(f.path).endsWith('/' + raw)
            );
            return m?.path || raw;
          };
          const pa = resolvePath(ctx.path_a || ctx.layer_a || ctx.layerA) || curPath || rasterFiles[0]?.path || '';
          const pb =
            resolvePath(ctx.path_b || ctx.layer_b || ctx.layerB) ||
            rasterFiles.find((f) => f.path !== pa)?.path ||
            '';
          if (!pa || !pb || pa === pb) {
            setToolResult({ kind: 'error', message: 'Need at least 2 distinct GeoTIFF files to compare.' });
            break;
          }
          setToolResult({ kind: 'loading', label: 'Computing layer correlation & delta...' });
          fetch(`/api/raster/diff_stats?path_a=${encodeURIComponent(pa)}&path_b=${encodeURIComponent(pb)}`)
            .then((r) => r.json())
            .then((d) => {
              if (d?.ok) setToolResult({ kind: 'diff', ...d, path_a: pa, path_b: pb });
              else setToolResult({ kind: 'error', message: d?.error || 'Comparison failed.' });
            })
            .catch(() => setToolResult({ kind: 'error', message: 'Comparison request failed.' }));
          break;
        }
        case 'find_hotspots': {
          if (!curPath) break;
          const pct = typeof ctx.percentile === 'number' ? ctx.percentile : 95;
          setToolResult({ kind: 'loading', label: `Detecting extreme clusters (≥ p${pct})...` });
          fetch(`/api/raster/hotspots?path=${encodeURIComponent(curPath)}&band=${activeBand}&percentile=${pct}`)
            .then((r) => r.json())
            .then((d) => {
              if (d?.ok) setToolResult({ kind: 'hotspots', ...d });
              else setToolResult({ kind: 'error', message: d?.error || 'Hotspot detection failed.' });
            })
            .catch(() => setToolResult({ kind: 'error', message: 'Hotspot detection failed.' }));
          break;
        }
        case 'spatial_autocorr': {
          if (!curPath) break;
          setToolResult({ kind: 'loading', label: "Running Local Moran's I (LISA)..." });
          fetch(`/api/raster/spatial_autocorr?path=${encodeURIComponent(curPath)}&band=${activeBand}&alpha=0.05`)
            .then((r) => r.json())
            .then((d) => {
              if (d?.ok) setToolResult({ kind: 'lisa', ...d });
              else setToolResult({ kind: 'error', message: d?.error || "Moran's I failed." });
            })
            .catch(() => setToolResult({ kind: 'error', message: "Moran's I request failed." }));
          break;
        }
        case 'temporal_anomaly': {
          setToolResult({ kind: 'loading', label: 'Computing temporal velocity & z-score anomalies...' });
          fetch(`/api/tasks/${encodeURIComponent(taskId)}/temporal_anomaly`)
            .then((r) => r.json())
            .then((d) => {
              if (d?.ok) setToolResult({ kind: 'temporal_anomaly', ...d });
              else setToolResult({ kind: 'error', message: d?.error || 'Temporal anomaly analysis failed.' });
            })
            .catch(() => setToolResult({ kind: 'error', message: 'Temporal anomaly request failed.' }));
          break;
        }
      }
    },
    [taskId, selectedFilePath, activeBand]
  );

  const handleActionRef = useRef(handleAction);
  handleActionRef.current = handleAction;

  // Stream file-specific 100% LLM-generated A2UI dashboard over AG-UI SSE
  useEffect(() => {
    if (!taskId) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setLayoutPlan([]);
    setSurfaces({});

    const processor = new MessageProcessor<ReactCatalogComponent>(
      [geollmCatalog],
      (action) => {
        handleActionRef.current({ name: action.name, context: action.context }, dataModelRef.current);
      },
      { version: 'v0.9', validationConfig: RELAXED_VALIDATION, reportErrorsOnly: true }
    );

    const surfaceMap: Record<string, SurfaceModel<ReactCatalogComponent>> = {};
    const sub = processor.onSurfaceCreated((surf) => {
      surfaceMap[surf.id] = surf;
      setSurfaces({ ...surfaceMap });
    });

    (async () => {
      try {
        const shouldForce = pendingForceRefreshRef.current;
        pendingForceRefreshRef.current = false;
        const resp = await fetch(`/api/ag-ui/dashboard/${encodeURIComponent(taskId)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          body: JSON.stringify({
            file_path: selectedFilePath || '',
            band: activeBand || 1,
            force_refresh: shouldForce,
          }),
          signal: controller.signal,
        });
        if (!resp.ok || !resp.body) {
          throw new Error(`Dashboard stream failed (${resp.status})`);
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
            const line = chunk.split('\n').find((l) => l.startsWith('data:'));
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
              if (evt.snapshot?.raster?.default_cmap) {
                setActiveCmap(evt.snapshot.raster.default_cmap);
              }
            } else if (evt.type === EventType.CUSTOM && evt.name === 'a2ui_dashboard_layout' && evt.value) {
              if (Array.isArray(evt.value.layout_plan)) setLayoutPlan(evt.value.layout_plan);
              if (evt.value.meta) setMeta(evt.value.meta);
            } else if (evt.type === EventType.CUSTOM && evt.name === 'a2ui_messages' && evt.value?.messages) {
              if (evt.value.meta) setMeta(evt.value.meta);
              processor.processMessages(evt.value.messages);
              const sid = evt.value.surfaceId;
              if (sid) {
                const s = processor.model.getSurface(sid);
                if (s) surfaceMap[sid] = s;
              }
              setSurfaces({ ...surfaceMap });
            } else if (evt.type === EventType.RUN_ERROR) {
              setError(evt.message || 'Failed to generate scientific dashboard');
            }
          }
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setError(err?.message || 'Dashboard generation error');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();

    return () => {
      controller.abort();
      sub.unsubscribe();
    };
  }, [taskId, selectedFilePath, activeBand, forceRefreshCount]);

  const hudLiveState: GeoHudLiveState = useMemo(
    () => ({
      dataModel,
      activeCmap,
      rasterStretch: {},
      maskRange,
      hiddenClasses: [],
      activeVectors: [],
      activeBand,
      highlightNoData: false,
      explainMode: false,
      timelinePlaying: false,
      timelineIndex: 0,
      timelineSpeedMs: 900,
      filteredStats,
      dispatch: (action) => handleAction(action, dataModel),
    }),
    [dataModel, activeCmap, maskRange, activeBand, filteredStats, handleAction]
  );

  const outputFiles: Array<any> = Array.isArray(dataModel?.output_files) ? dataModel.output_files : [];
  const rasterFiles = outputFiles.filter((f) => String(f.kind || '').includes('raster'));
  const bandCount = Number(meta.band_count || dataModel?.raster?.band_count || 1);

  return (
    <GeoHudContext.Provider value={hudLiveState}>
      <div className="flex flex-col h-full w-full bg-background text-foreground overflow-hidden">
        {/* Top Scientific Dashboard Bar: Workspace Title + Interactive File Switcher + Band Picker + Regenerate + Back to Globe */}
        <div className="shrink-0 border-b border-border bg-card px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackToGlobe}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-muted hover:bg-secondary border border-border text-xs font-medium text-foreground cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>3D Globe</span>
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <FlaskConical className="w-4 h-4 text-teal-400 shrink-0" />
              <span className="text-sm font-semibold tracking-tight truncate">
                {workspaceName || taskId}
              </span>
              <span className="text-xs font-mono text-muted-foreground hidden sm:inline">·</span>
              <span className="text-xs font-mono text-sky-400 truncate">
                {meta.file_name || dataModel?.raster?.file_name || 'Scientific Dashboard'}
              </span>
            </div>
          </div>

          {/* File-Specific Dynamic Selector */}
          <div className="flex items-center gap-2 flex-wrap">
            {rasterFiles.length > 0 && (
              <div className="flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                <select
                  value={activeRasterPath}
                  onChange={(e) => {
                    setSelectedFilePath(e.target.value);
                    setActiveBand(1);
                    setMaskRange({});
                    setToolResult(null);
                  }}
                  className="h-8 max-w-[260px] rounded-md bg-muted border border-border px-2.5 text-xs font-mono text-foreground focus:outline-none focus:border-teal-500/60 cursor-pointer"
                >
                  {rasterFiles.map((rf) => (
                    <option key={rf.path} value={rf.path}>
                      {rf.file_name} ({String(rf.kind || '').replace('_raster', '')})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {bandCount > 1 && (
              <select
                value={activeBand}
                onChange={(e) => setActiveBand(Number(e.target.value))}
                className="h-8 rounded-md bg-muted border border-border px-2 text-xs font-mono text-foreground cursor-pointer"
              >
                {Array.from({ length: Math.min(bandCount, 12) }, (_, i) => i + 1).map((b) => (
                  <option key={b} value={b}>
                    Band {b}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => {
                pendingForceRefreshRef.current = true;
                setForceRefreshCount((c) => c + 1);
              }}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/40 text-xs font-medium text-teal-200 cursor-pointer transition-colors"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              <span>Regenerate</span>
            </button>
          </div>
        </div>

        {/* Clickable File Pills Strip for Instant Switching */}
        {rasterFiles.length > 1 && (
          <div className="shrink-0 border-b border-border/70 bg-muted/30 px-4 py-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mr-1 shrink-0">
              Output Layers:
            </span>
            {rasterFiles.map((rf) => {
              const active = rf.path === activeRasterPath || rf.file_name === meta.file_name;
              return (
                <button
                  key={rf.path}
                  type="button"
                  onClick={() => {
                    setSelectedFilePath(rf.path);
                    setActiveBand(1);
                    setMaskRange({});
                    setToolResult(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-mono transition-colors shrink-0 cursor-pointer ${
                    active
                      ? 'bg-teal-500/20 border-teal-400/60 text-teal-200 font-semibold'
                      : 'bg-card border-border text-muted-foreground hover:text-foreground hover:border-sky-400/50'
                  }`}
                >
                  <MapIcon className="w-3 h-3 shrink-0" />
                  <span>{rf.file_name}</span>
                </button>
              );
            })}
            {outputFiles
              .filter((f) => f.kind === 'csv')
              .map((cf) => (
                <a
                  key={cf.file_name}
                  href={cf.download_url}
                  download={cf.file_name}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-border bg-card text-[10.5px] font-mono text-muted-foreground hover:text-foreground shrink-0"
                >
                  <FileSpreadsheet className="w-3 h-3 text-sky-400" />
                  <span>{cf.file_name}</span>
                </a>
              ))}
          </div>
        )}

        {/* Main Scrollable Full-Viewport 12-Column Asymmetric A2UI Bento Grid */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="rounded-lg bg-card border border-rose-500/40 p-3 text-xs text-rose-300 shadow-lg">
              {error}
            </div>
          )}

          {/* Live Scientific Tool Result Workbench (inline ECharts + formula re-run) */}
          {toolResult && (
            <div className="rounded-lg bg-card border border-teal-500/50 p-4 shadow-2xl space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-teal-300">
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {toolResult.kind === 'loading'
                      ? toolResult.label
                      : toolResult.kind === 'error'
                      ? 'Scientific Analysis Notice'
                      : toolResult.kind === 'recipe'
                      ? toolResult.title
                      : toolResult.kind === 'diff'
                      ? `Layer Comparison: ${toolResult.layer_a} vs ${toolResult.layer_b}`
                      : toolResult.kind === 'hotspots'
                      ? `Extreme Clusters (≥ p${toolResult.percentile})`
                      : toolResult.kind === 'lisa'
                      ? `Spatial Autocorrelation (Moran's I = ${toolResult.global_morans_i})`
                      : toolResult.kind === 'temporal_anomaly'
                      ? `Temporal Velocity & Z-Score Anomalies (${toolResult.title})`
                      : 'Scientific Analysis Result'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setToolResult(null)}
                  className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {toolResult.kind === 'loading' && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                  <Loader2 className="w-4 h-4 animate-spin text-teal-400" />
                  <span>Computing directly from GeoTIFF data...</span>
                </div>
              )}

              {toolResult.kind === 'error' && (
                <div className="text-xs text-amber-300">{toolResult.message}</div>
              )}

              {toolResult.kind === 'recipe' && (
                <div className="space-y-3 text-xs">
                  {toolResult.summary && (
                    <div className="rounded-md bg-teal-500/10 border border-teal-500/30 px-3 py-2 text-teal-100">
                      {toolResult.summary}
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <input
                      value={customExpr}
                      onChange={(e) => setCustomExpr(e.target.value)}
                      className="flex-1 h-8 rounded-md bg-muted border border-border px-2.5 font-mono text-xs text-teal-200"
                      placeholder="Edit raster expression..."
                    />
                    <button
                      type="button"
                      onClick={() =>
                        handleAction(
                          {
                            name: 'run_analysis',
                            context: {
                              title: toolResult.title,
                              layers: Object.entries(toolResult.layers || {})
                                .map(([a, f]) => `${a}=${f}`)
                                .join(';'),
                              expr: customExpr,
                              group_by: toolResult.group_by || '',
                              unit: toolResult.unit || '',
                            },
                          },
                          dataModel
                        )
                      }
                      className="h-8 px-3 rounded-md bg-teal-500/20 hover:bg-teal-500/30 border border-teal-500/50 text-teal-100 font-semibold cursor-pointer"
                    >
                      Re-run
                    </button>
                  </div>
                  {toolResult.result_kind === 'mask' && (
                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded-md bg-muted/80 border border-border p-2.5">
                        <div className="text-[10px] text-muted-foreground">Selected Area</div>
                        <div className="font-mono text-sm font-semibold text-amber-300">{fmtArea(toolResult.selected_area_ha || 0)}</div>
                      </div>
                      <div className="rounded-md bg-muted/80 border border-border p-2.5">
                        <div className="text-[10px] text-muted-foreground">Share of Valid Area</div>
                        <div className="font-mono text-sm font-semibold text-teal-300">{toolResult.selected_pct}%</div>
                      </div>
                      <div className="rounded-md bg-muted/80 border border-border p-2.5">
                        <div className="text-[10px] text-muted-foreground">Total Valid Area</div>
                        <div className="font-mono text-sm font-semibold text-foreground">{fmtArea(toolResult.valid_area_ha)}</div>
                      </div>
                    </div>
                  )}
                  {toolResult.signature && toolResult.signature.length > 0 && (
                    <div className="rounded-md border border-border overflow-hidden text-[11px]">
                      <div className="grid grid-cols-4 bg-muted px-3 py-1.5 font-semibold text-muted-foreground">
                        <span>Layer</span><span>Inside</span><span>Outside</span><span>Delta</span>
                      </div>
                      {toolResult.signature.map((s) => (
                        <div key={s.layer} className="grid grid-cols-4 px-3 py-1.5 font-mono border-t border-border/60">
                          <span className="font-sans text-sky-300 truncate">{s.layer_name || s.layer}</span>
                          <span>{fmtNum(s.inside)}</span>
                          <span className="text-muted-foreground">{fmtNum(s.outside)}</span>
                          <span className={s.delta >= 0 ? 'text-teal-300' : 'text-rose-300'}>
                            {s.delta >= 0 ? '+' : ''}{fmtNum(s.delta)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {toolResult.kind === 'diff' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-4 gap-2 text-xs">
                    <div className="rounded-md bg-muted/80 border border-border p-2.5">
                      <div className="text-[10px] text-muted-foreground">Mean Delta</div>
                      <div className="font-mono font-semibold text-sky-400">
                        {toolResult.mean_delta >= 0 ? '+' : ''}{toolResult.mean_delta}
                      </div>
                    </div>
                    <div className="rounded-md bg-muted/80 border border-border p-2.5">
                      <div className="text-[10px] text-muted-foreground">Gain / Loss</div>
                      <div className="font-mono font-semibold text-teal-400">
                        +{toolResult.gain_ha} / -{toolResult.loss_ha} ha
                      </div>
                    </div>
                    <div className="rounded-md bg-muted/80 border border-border p-2.5">
                      <div className="text-[10px] text-muted-foreground">Pearson r / R²</div>
                      <div className="font-mono font-semibold text-amber-400">
                        {toolResult.pearson_r} / {toolResult.r2}
                      </div>
                    </div>
                    <div className="rounded-md bg-muted/80 border border-border p-2.5">
                      <div className="text-[10px] text-muted-foreground">Disagreement</div>
                      <div className="font-mono font-semibold">{toolResult.disagreement_pct ?? '—'}%</div>
                    </div>
                  </div>
                  {Array.isArray(toolResult.scatter) && toolResult.scatter.length >= 4 && (() => {
                    const pts = toolResult.scatter!;
                    const xs = pts.map((pt) => pt[0]);
                    const minX = Math.min(...xs);
                    const maxX = Math.max(...xs);
                    const m = toolResult.slope ?? 0;
                    const b = toolResult.intercept ?? 0;
                    return (
                      <EChartBox
                        height={200}
                        option={{
                          xAxis: { type: 'value', scale: true, name: toolResult.layer_a, axisLabel: { fontSize: 10 }, splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } } },
                          yAxis: { type: 'value', scale: true, name: toolResult.layer_b, axisLabel: { fontSize: 10 }, splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } } },
                          series: [
                            { name: 'Pixels', type: 'scatter', symbolSize: 4.5, itemStyle: { color: 'rgba(56,189,248,0.75)' }, data: pts },
                            { name: 'OLS Fit', type: 'line', showSymbol: false, lineStyle: { color: '#f59e0b', width: 2 }, data: [[minX, m * minX + b], [maxX, m * maxX + b]] },
                          ],
                        }}
                      />
                    );
                  })()}
                </div>
              )}

              {toolResult.kind === 'hotspots' && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
                  {toolResult.items.map((it) => (
                    <div key={it.id} className="rounded-md bg-muted/80 border border-border px-2.5 py-2 flex items-center justify-between gap-2">
                      <span className="truncate">{it.label}</span>
                      <span className="font-mono text-teal-300 shrink-0">{it.value} {it.unit}</span>
                    </div>
                  ))}
                </div>
              )}

              {toolResult.kind === 'lisa' && (
                <div className="grid grid-cols-4 gap-2 text-xs">
                  <div className="rounded-md bg-muted/80 border border-border p-2.5">
                    <div className="text-[10px] text-muted-foreground">High-High Hotspots</div>
                    <div className="font-mono text-sm font-semibold text-rose-400">{toolResult.hh_pct}%</div>
                  </div>
                  <div className="rounded-md bg-muted/80 border border-border p-2.5">
                    <div className="text-[10px] text-muted-foreground">Low-Low Coldspots</div>
                    <div className="font-mono text-sm font-semibold text-sky-400">{toolResult.ll_pct}%</div>
                  </div>
                  <div className="rounded-md bg-muted/80 border border-border p-2.5">
                    <div className="text-[10px] text-muted-foreground">Spatial Outliers (HL/LH)</div>
                    <div className="font-mono text-sm font-semibold text-amber-400">{(toolResult.hl_pct + toolResult.lh_pct).toFixed(1)}%</div>
                  </div>
                  <div className="rounded-md bg-muted/80 border border-border p-2.5">
                    <div className="text-[10px] text-muted-foreground">Not Significant</div>
                    <div className="font-mono text-sm font-semibold text-muted-foreground">{toolResult.ns_pct}%</div>
                  </div>
                </div>
              )}

              {toolResult.kind === 'temporal_anomaly' && (
                <EChartBox
                  height={190}
                  option={{
                    xAxis: { type: 'category', data: toolResult.rows.map((r) => r.date), axisLabel: { fontSize: 10 } },
                    yAxis: { type: 'value', name: 'z-score', axisLabel: { fontSize: 10 }, splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } } },
                    series: [
                      {
                        type: 'bar',
                        data: toolResult.rows.map((r) => ({
                          value: r.z_score,
                          itemStyle: { color: r.is_anomaly ? '#f59e0b' : '#38bdf8' },
                        })),
                      },
                    ],
                  }}
                />
              )}
            </div>
          )}

          {loading && layoutPlan.length === 0 && (
            <div className="rounded-lg bg-card border border-border p-8 flex flex-col items-center justify-center gap-3 text-muted-foreground">
              <Loader2 className="w-6 h-6 animate-spin text-teal-400" />
              <div className="text-sm font-medium text-foreground">
                Generating file-specific A2UI Scientific Dashboard...
              </div>
              <div className="text-xs font-mono">
                Computing distributions, correlations &amp; domain analysis tools for {selectedFilePath || taskId}
              </div>
            </div>
          )}

          {/* 12-Column Asymmetric Bento Grid (CSS controls all spacing, gaps, and height stretch) */}
          <div className="grid grid-cols-12 auto-rows-[minmax(195px,auto)] gap-4 items-stretch">
            {layoutPlan.map((item) => {
              const surf = surfaces[item.surfaceId];
              if (!surf) return null;
              const colCls = COL_SPAN_CLS[item.colSpan] || 'col-span-12 xl:col-span-6';
              const rowCls = item.rowSpan === 2 ? 'xl:row-span-2' : 'row-span-1';
              const accent = item.accent || 'teal';
              const accentCls =
                item.variant === 'hero'
                  ? ACCENT_TOP[accent] || ACCENT_TOP.teal
                  : item.variant === 'workbench' || item.variant === 'analytical'
                  ? ACCENT_LEFT[accent] || ACCENT_LEFT.teal
                  : '';

              return (
                <div
                  key={item.surfaceId}
                  className={`${colCls} ${rowCls} ${accentCls} min-w-0 flex flex-col [&>div]:flex-1 [&>div]:flex [&>div]:flex-col [&>div>div]:flex-1 [&>div>div]:flex [&>div>div]:flex-col`}
                >
                  <A2uiSurface surface={surf} />
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </GeoHudContext.Provider>
  );
};
