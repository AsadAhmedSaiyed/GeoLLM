import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EventType } from '@ag-ui/core';
import {
  MessageProcessor,
  RELAXED_VALIDATION,
  type SurfaceModel,
} from '@a2ui/web_core/v0_9';
import { A2uiSurface, type ReactCatalogComponent } from '@a2ui/react/v0_9';
import { ChevronLeft, ChevronRight, Sparkles, Loader2, RefreshCw, X, Crosshair } from 'lucide-react';
import {
  geollmCatalog,
  GeoHudContext,
  type FilteredStatsSummary,
  type GeoHudAction,
  type GeoHudLiveState,
} from './geollmCatalog';
import { TimelineFrame } from '@/types/geospatial';

export type ScientificToolResult =
  | { kind: 'loading'; label: string }
  | { kind: 'error'; message: string }
  | {
      kind: 'hotspots';
      percentile: number;
      threshold: number | null;
      items: Array<{ id: string; label: string; value: number; unit: string; lat: number; lon: number; bbox?: number[]; peak: number; color: string }>;
    }
  | {
      kind: 'profile';
      title: string;
      unit: string;
      distance_km: number;
      labels: string[];
      values: number[];
      min: number;
      max: number;
      mean: number;
      delta: number;
    }
  | {
      kind: 'zonal';
      area_ha: number;
      area_km2: number;
      pct_valid: number;
      min: number | null;
      max: number | null;
      mean: number | null;
      median?: number | null;
      std?: number | null;
      iqr?: number | null;
      p10?: number | null;
      p90?: number | null;
      volume_m3?: number | null;
      baseline_mean?: number | null;
      z_score_vs_baseline?: number | null;
      interpretation?: string | null;
      class_breakdown?: Array<{ id: number; label: string; pct: number; area_ha: number }>;
      vector_features_in_zone?: number | null;
      vector_line_km?: number | null;
      vector_summary?: string | null;
    }
  | {
      kind: 'diff';
      path_a?: string;
      path_b?: string;
      layer_a: string;
      layer_b: string;
      is_categorical?: boolean;
      transitions_title?: string;
      transitions?: Array<{ label: string; ha: number; pct: number; color: string; sub?: string }>;
      mean_a: number;
      mean_b: number;
      mean_delta: number;
      gain_ha: number;
      loss_ha: number;
      disagreement_pct?: number;
      pearson_r: number;
      r2: number;
      slope?: number;
      intercept?: number;
      scatter?: Array<[number, number]>;
    }
  | {
      kind: 'lisa';
      file_name: string;
      global_morans_i: number;
      alpha: number;
      hh_pct: number;
      ll_pct: number;
      hl_pct: number;
      lh_pct: number;
      ns_pct: number;
      clusters: Array<{ id: string; kind: string; label: string; value: number; unit: string; lat: number; lon: number; bbox?: number[]; color: string }>;
    }
  | {
      kind: 'temporal_anomaly';
      title: string;
      unit: string;
      mean: number;
      std: number;
      net_delta: number;
      rate_per_year: number;
      span_years: number;
      rows: Array<{ date: string; value: number; z_score: number; is_anomaly: boolean }>;
    }
  | {
      kind: 'recipe';
      result_kind: 'mask' | 'index' | 'groups';
      title: string;
      expr: string;
      unit: string;
      summary?: string;
      isRunning?: boolean;
      runError?: string | null;
      layers: Record<string, string>;
      layers_meta: Record<string, { file: string; min: number; max: number; p02: number; p98: number }>;
      group_by: string;
      valid_area_ha: number;
      selected_area_ha?: number;
      selected_pct?: number;
      signature?: Array<{ layer: string; layer_name?: string; inside: number; outside: number; delta: number }>;
      stats?: { min: number; max: number; mean: number; median: number; std: number; p02: number; p98: number };
      change_breakdown?: {
        gain_ha: number;
        gain_pct: number;
        loss_ha: number;
        loss_pct: number;
        net_ha: number;
        unchanged_ha: number;
        unchanged_pct: number;
      };
      groups?: Array<{ value: number; label: string; area_ha: number; pct: number; means: Record<string, number> }>;
    };

type RecipeResult = Extract<ScientificToolResult, { kind: 'recipe' }>;

const fmtArea = (ha: number) => (ha >= 1000 ? `${(ha / 100).toLocaleString(undefined, { maximumFractionDigits: 1 })} km²` : `${ha.toLocaleString()} ha`);

const toFieldName = (fname: string) => {
  const clean = fname.replace(/\.tiff?$/i, '').replace(/[^a-zA-Z0-9_]/g, '_');
  return /^\d/.test(clean) ? `f_${clean}` : clean;
};

const fmtNum = (v: number | string | undefined | null) => {
  if (v === undefined || v === null || v === '') return '—';
  const n = Number(v);
  if (Number.isNaN(n)) return String(v);
  const abs = Math.abs(n);
  if (abs >= 100) return n.toLocaleString(undefined, { maximumFractionDigits: 1 });
  if (abs >= 1) return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return n.toLocaleString(undefined, { maximumFractionDigits: 3 });
};

/** Clean, layman-friendly scientific result panel with optional collapsible formula editor. */
const RecipePanel: React.FC<{ r: RecipeResult; onRun: (expr: string) => void }> = ({ r, onRun }) => {
  const aliases = useMemo(() => Object.keys(r.layers || {}), [r.layers]);

  const aliasToField = useMemo(() => {
    const map: Record<string, string> = {};
    for (const a of aliases) {
      map[a] = toFieldName(r.layers[a] || a);
    }
    return map;
  }, [aliases, r.layers]);

  const expandToFields = (raw: string) => {
    let out = raw || '';
    for (const a of aliases) {
      const fld = aliasToField[a];
      if (fld && fld !== a) {
        out = out.replace(new RegExp(`\\b${a}\\b`, 'g'), fld);
      }
    }
    return out;
  };

  const [expr, setExpr] = useState(() => expandToFields(r.expr));
  const [showFormula, setShowFormula] = useState(false);
  const [justRan, setJustRan] = useState(false);
  useEffect(() => {
    setExpr(expandToFields(r.expr));
    if (r.runError) setShowFormula(true);
    setJustRan(true);
    const t = setTimeout(() => setJustRan(false), 2400);
    return () => clearTimeout(t);
  }, [r.expr, r.title, r.selected_area_ha, r.stats, r.runError]);

  const maxGroupArea = Math.max(1e-6, ...(r.groups || []).map((g) => g.area_ha));

  return (
    <div className="flex flex-col gap-2 text-[10.5px]">
      {/* Compact Status / Legend + Formula Toggle Row */}
      {(r.result_kind === 'mask' || (r.expr !== undefined && (r.expr || r.result_kind !== 'groups'))) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {r.result_kind === 'mask' && (
              <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/40 text-amber-200 text-[10px]">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-400 border border-amber-200 shrink-0" />
                <span>Highlighted in amber on globe</span>
              </div>
            )}
            {r.change_breakdown && (
              <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-teal-500/15 border border-teal-500/40 text-teal-200 text-[10px]">
                <span>Change map: Loss vs Gain across {fmtArea(r.valid_area_ha)}</span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {justRan && !r.isRunning && (
              <span className="text-emerald-300 text-[9.5px] font-medium">✓ Updated</span>
            )}
            {r.expr !== undefined && (r.expr || r.result_kind !== 'groups') && (
              <button
                type="button"
                onClick={() => setShowFormula((s) => !s)}
                className="px-2 py-0.5 rounded-md bg-muted hover:bg-secondary border border-border text-[9.5px] text-muted-foreground hover:text-foreground cursor-pointer"
              >
                {showFormula ? 'Hide formula' : 'Edit formula'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Collapsible Formula Editor (for advanced users) */}
      {showFormula && r.expr !== undefined && (
        <div className="flex flex-col gap-1.5 rounded-md bg-muted/50 border border-border p-2">
          <div className="flex items-center gap-1.5">
            <input
              value={expr}
              onChange={(e) => setExpr(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !r.isRunning && onRun(expr)}
              spellCheck={false}
              placeholder="Enter custom raster condition..."
              className="flex-1 h-7 rounded-md bg-background border border-border px-2 font-mono text-[10.5px] text-teal-200 focus:outline-none focus:border-teal-500/60"
            />
            <button
              type="button"
              disabled={Boolean(r.isRunning)}
              onClick={() => onRun(expr)}
              className="inline-flex items-center gap-1 h-7 px-3 rounded-md bg-teal-500/20 border border-teal-500/50 text-teal-100 font-semibold hover:bg-teal-500/30 disabled:opacity-60 cursor-pointer"
            >
              {r.isRunning && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>{r.isRunning ? 'Running...' : 'Run'}</span>
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1 text-[9.5px]">
            <span className="text-muted-foreground">Insert field:</span>
            {aliases.map((a) => {
              const fld = aliasToField[a];
              const m = r.layers_meta?.[a];
              return (
                <button
                  key={a}
                  type="button"
                  onClick={() => setExpr((prev) => `${prev} ${fld}`.trim())}
                  className="px-1.5 py-0.5 rounded bg-muted hover:bg-secondary border border-border text-sky-300 font-mono cursor-pointer"
                  title={m ? `Range: ${fmtNum(m.p02)} to ${fmtNum(m.p98)}` : fld}
                >
                  + {fld}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {r.runError && (
        <div className="rounded-md bg-rose-500/15 border border-rose-500/40 px-2.5 py-1.5 text-[10px] text-rose-200 font-mono">
          {r.runError}
        </div>
      )}

      {/* Clean KPI Row */}
      {r.result_kind === 'mask' && (
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-md bg-muted border border-border px-2.5 py-1.5">
            <div className="text-muted-foreground text-[9.5px]">Highlighted Area</div>
            <div className="font-mono text-[12px] font-semibold text-amber-300">{fmtArea(r.selected_area_ha || 0)}</div>
          </div>
          <div className="rounded-md bg-muted border border-border px-2.5 py-1.5">
            <div className="text-muted-foreground text-[9.5px]">Share of Study Area</div>
            <div className="font-mono text-[12px] font-semibold text-teal-300">{r.selected_pct}%</div>
          </div>
          <div className="rounded-md bg-muted border border-border px-2.5 py-1.5">
            <div className="text-muted-foreground text-[9.5px]">Total Analysed</div>
            <div className="font-mono text-[12px] font-semibold text-foreground">{fmtArea(r.valid_area_ha)}</div>
          </div>
        </div>
      )}

      {r.result_kind === 'mask' && r.signature && r.signature.length > 0 && (
        <div className="rounded-md border border-border overflow-hidden text-[10px]">
          <div className="grid grid-cols-4 bg-muted px-2.5 py-1 text-[9.5px] text-muted-foreground font-semibold">
            <span>Layer</span><span>Inside Highlight</span><span>Outside</span><span>Difference</span>
          </div>
          {r.signature.map((s) => {
            const readable = (s.layer_name || (r.layers?.[s.layer] || s.layer).replace(/\.tiff?$/i, '').replace(/_/g, ' '))
              .replace(/\b\w/g, (c) => c.toUpperCase());
            return (
              <div key={s.layer} className="grid grid-cols-4 px-2.5 py-1 font-mono border-t border-border/60 items-center">
                <span className="text-sky-300 truncate font-sans font-medium" title={readable}>
                  {readable}
                </span>
                <span>{fmtNum(s.inside)}</span>
                <span className="text-muted-foreground">{fmtNum(s.outside)}</span>
                <span className={s.delta >= 0 ? 'text-teal-300' : 'text-rose-300'}>
                  {s.delta >= 0 ? '+' : ''}{fmtNum(s.delta)}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {r.result_kind === 'index' && r.change_breakdown ? (
        <div className="grid grid-cols-4 gap-2">
          <div className="rounded-md bg-muted border border-border px-2.5 py-1.5">
            <div className="text-muted-foreground text-[9.5px]">Area Gained</div>
            <div className="font-mono text-[12px] font-semibold text-teal-300">
              +{fmtArea(r.change_breakdown.gain_ha)}
            </div>
            <div className="text-[9px] text-muted-foreground">{r.change_breakdown.gain_pct}% of area</div>
          </div>
          <div className="rounded-md bg-muted border border-border px-2.5 py-1.5">
            <div className="text-muted-foreground text-[9.5px]">Area Lost</div>
            <div className="font-mono text-[12px] font-semibold text-rose-300">
              -{fmtArea(r.change_breakdown.loss_ha)}
            </div>
            <div className="text-[9px] text-muted-foreground">{r.change_breakdown.loss_pct}% of area</div>
          </div>
          <div className="rounded-md bg-muted border border-border px-2.5 py-1.5">
            <div className="text-muted-foreground text-[9.5px]">Net Change</div>
            <div className={`font-mono text-[12px] font-semibold ${r.change_breakdown.net_ha >= 0 ? 'text-teal-300' : 'text-rose-300'}`}>
              {r.change_breakdown.net_ha >= 0 ? '+' : '-'}{fmtArea(Math.abs(r.change_breakdown.net_ha))}
            </div>
            <div className="text-[9px] text-muted-foreground">Gain minus Loss</div>
          </div>
          <div className="rounded-md bg-muted border border-border px-2.5 py-1.5">
            <div className="text-muted-foreground text-[9.5px]">Unchanged</div>
            <div className="font-mono text-[12px] font-semibold text-foreground">
              {fmtArea(r.change_breakdown.unchanged_ha)}
            </div>
            <div className="text-[9px] text-muted-foreground">{r.change_breakdown.unchanged_pct}% of area</div>
          </div>
        </div>
      ) : r.result_kind === 'index' && r.stats && (
        <div className="grid grid-cols-4 gap-2">
          {([
            ['Average', fmtNum(r.stats.mean)],
            ['Median', fmtNum(r.stats.median)],
            ['Spread (Std)', fmtNum(r.stats.std)],
            ['Typical Range', `${fmtNum(r.stats.p02)} – ${fmtNum(r.stats.p98)}`],
          ] as Array<[string, string]>).map(([k, v]) => (
            <div key={k} className="rounded-md bg-muted border border-border px-2.5 py-1.5">
              <div className="text-muted-foreground text-[9.5px]">{k}</div>
              <div className="font-mono text-[12px] font-semibold text-foreground">{v}</div>
            </div>
          ))}
        </div>
      )}
      {r.groups && r.groups.length > 0 && (
        <div className="rounded-md border border-border overflow-hidden">
          <div className="bg-muted px-2 py-1 text-[9px] text-muted-foreground font-semibold">
            Per-class breakdown{r.group_by ? ` (${r.group_by.replace(/\.tiff?$/i, '')})` : ''} — area and mean of each layer
          </div>
          {r.groups.map((g) => (
            <div key={g.value} className="px-2 py-1 border-t border-border/60">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate">{g.label}</span>
                <span className="font-mono text-teal-300 shrink-0">{fmtArea(g.area_ha)} · {g.pct}%</span>
              </div>
              <div className="h-1 rounded-full bg-secondary overflow-hidden my-0.5">
                <div className="h-full bg-sky-400" style={{ width: `${Math.max(2, (g.area_ha / maxGroupArea) * 100)}%` }} />
              </div>
              <div className="flex flex-wrap gap-x-3 font-mono text-[9.5px] text-muted-foreground">
                {Object.entries(g.means).map(([a, v]) => (
                  <span key={a}><span className="text-sky-300">{a}</span> μ={v}</span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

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
  availableRasters?: Array<{ label: string; path: string }>;
  scientificResult?: ScientificToolResult | null;
  onClearScientificResult?: () => void;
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
  availableRasters = [],
  scientificResult,
  onClearScientificResult,
}) => {
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dataModel, setDataModel] = useState<Record<string, any>>({});
  const [meta, setMeta] = useState<Record<string, any>>({});
  const [surfaces, setSurfaces] = useState<Record<string, SurfaceModel<ReactCatalogComponent>>>({});
  const [surfaceVersion, setSurfaceVersion] = useState(0);
  const [forceRefreshCount, setForceRefreshCount] = useState(0);
  const pendingForceRefreshRef = useRef(false);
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
  const [filteredStats, setFilteredStats] = useState<FilteredStatsSummary | null>(null);

  // Live scientific recalculation when threshold sliders or class filters change
  useEffect(() => {
    const hasFilter =
      maskRange.min !== undefined || maskRange.max !== undefined || hiddenClasses.length > 0;
    if (!rasterPath || !hasFilter) {
      setFilteredStats(null);
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ path: rasterPath, band: String(band || 1) });
        if (maskRange.min !== undefined) params.set('mask_min', String(maskRange.min));
        if (maskRange.max !== undefined) params.set('mask_max', String(maskRange.max));
        if (hiddenClasses.length > 0) params.set('hide_classes', hiddenClasses.join(','));
        const r = await fetch(`/api/raster/filtered_stats?${params.toString()}`, {
          signal: ctrl.signal,
        });
        if (!r.ok) return;
        const d = await r.json();
        if (d?.ok) setFilteredStats(d);
      } catch {
        // ignore abort/network errors during rapid slider drag
      }
    }, 220);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [rasterPath, band, maskRange.min, maskRange.max, hiddenClasses]);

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

  const safeRasterPath = useMemo(() => {
    if (!taskId || !rasterPath) return null;
    if (rasterPath.includes(`/${taskId}/`) || rasterPath.includes(`\\${taskId}\\`) || rasterPath.startsWith(`${taskId}/`)) {
      return rasterPath;
    }
    return null;
  }, [taskId, rasterPath]);

  const latestRasterPathRef = useRef<string | null>(safeRasterPath);
  latestRasterPathRef.current = safeRasterPath;
  const latestBandRef = useRef<number>(band);
  latestBandRef.current = band;
  const loadedTaskKeyRef = useRef<string | null>(null);

  // 1. TASK-LEVEL WIDGET DEFINITION LIFECYCLE (Runs ONCE per task/viewport/manual refresh — NEVER on file clicks!)
  useEffect(() => {
    if (!taskId || !hasWorkspaceOutputs) {
      setSurfaces({});
      setDataModel({});
      setMeta({});
      setError(null);
      loadedTaskKeyRef.current = null;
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
        const shouldForceRefresh = pendingForceRefreshRef.current;
        pendingForceRefreshRef.current = false;
        const resp = await fetch('/api/ag-ui/hud', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          body: JSON.stringify({
            task_id: taskId,
            path: latestRasterPathRef.current || '',
            band: latestBandRef.current || 1,
            vw: window.innerWidth || 1440,
            vh: window.innerHeight || 900,
            force_refresh: shouldForceRefresh,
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
  }, [taskId, hasWorkspaceOutputs, refreshNonce, forceRefreshCount, viewportBucket]);

  // 2. FILE-LEVEL DATA LIFECYCLE (Fast zero-LLM update whenever the user selects a different file or band)
  useEffect(() => {
    if (!taskId || !safeRasterPath) return;
    const fileKey = `${taskId}|${safeRasterPath}|${band}`;
    if (loadedTaskKeyRef.current === fileKey) return;
    const ctrl = new AbortController();
    (async () => {
      try {
        const params = new URLSearchParams({
          task_id: taskId,
          path: safeRasterPath,
          band: String(band || 1),
        });
        const resp = await fetch(`/api/ag-ui/file_data?${params.toString()}`, {
          signal: ctrl.signal,
        });
        if (!resp.ok) return;
        const d = await resp.json();
        if (d?.ok && d.data_model && !ctrl.signal.aborted) {
          loadedTaskKeyRef.current = fileKey;
          setDataModel(d.data_model);
          if (d.meta) {
            setMeta((prev) => ({ ...prev, ...d.meta }));
          }
        }
      } catch {
        // ignore aborted requests on rapid file switching
      }
    })();
    return () => ctrl.abort();
  }, [taskId, safeRasterPath, band]);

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
      filteredStats,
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
      filteredStats,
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
                  onClick={() => {
                    pendingForceRefreshRef.current = true;
                    setForceRefreshCount((c) => c + 1);
                  }}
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

      {/* 2. BOTTOM SEMANTIC ZONE (`globe_bottom`: temporal, comparison, wide visualizations — capped height & scrollable) */}
      {hasActiveDashboard && (bottomSurface || scientificResult) && (
        <div
          style={{
            left:
              showLeftZone && !leftCollapsed
                ? 'calc(60px + clamp(276px, 21vw, 332px) + 12px)'
                : '76px',
            right: 'calc(16px + clamp(276px, 21vw, 332px) + 12px)',
          }}
          className="fixed bottom-3 z-20 max-h-[260px] overflow-y-auto no-scrollbar pointer-events-none transition-all duration-200 flex flex-col gap-2"
        >
          {scientificResult && (
            <div className="pointer-events-auto rounded-lg bg-card border border-teal-500/40 shadow-2xl p-3 text-foreground">
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-teal-300">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    {scientificResult.kind === 'loading'
                      ? scientificResult.label
                      : scientificResult.kind === 'error'
                      ? 'Scientific Tool Notice'
                      : scientificResult.kind === 'hotspots'
                      ? `Top Hotspots (≥ p${scientificResult.percentile}${scientificResult.threshold != null ? ` · ${scientificResult.threshold}` : ''})`
                      : scientificResult.kind === 'profile'
                      ? scientificResult.title
                      : scientificResult.kind === 'zonal'
                      ? 'Zonal Statistics & Exposure Lab'
                      : scientificResult.kind === 'lisa'
                      ? `Spatial Autocorrelation (Moran's I = ${scientificResult.global_morans_i})`
                      : scientificResult.kind === 'temporal_anomaly'
                      ? `Temporal Rate & Anomalies (${scientificResult.title})`
                      : scientificResult.kind === 'recipe'
                      ? scientificResult.title
                      : `Layer Comparison & Correlation`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onClearScientificResult?.()}
                  className="text-muted-foreground hover:text-foreground p-0.5 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {scientificResult.kind === 'loading' && (
                <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-400" />
                  <span>Computing directly from raster data...</span>
                </div>
              )}

              {scientificResult.kind === 'error' && (
                <div className="text-[11px] text-amber-300">{scientificResult.message}</div>
              )}

              {scientificResult.kind === 'zonal' && (
                <div className="flex flex-col gap-2 text-[10px]">
                  {scientificResult.interpretation && (
                    <div className="rounded-md bg-teal-500/10 border border-teal-500/30 px-2.5 py-1.5 text-[10.5px] text-teal-100 leading-snug">
                      {scientificResult.interpretation}
                    </div>
                  )}
                  <div className="grid grid-cols-4 gap-1.5">
                    <div className="rounded-md bg-muted border border-border px-2 py-1">
                      <div className="text-muted-foreground text-[9px]">Area ({scientificResult.pct_valid}% valid)</div>
                      <div className="font-mono font-semibold text-sky-400">
                        {scientificResult.area_ha >= 1000 ? `${scientificResult.area_km2} km²` : `${scientificResult.area_ha} ha`}
                      </div>
                    </div>
                    <div className="rounded-md bg-muted border border-border px-2 py-1">
                      <div className="text-muted-foreground text-[9px]">Zone Mean vs Baseline</div>
                      <div className="font-mono font-semibold text-teal-400">
                        {scientificResult.mean ?? '—'}
                        {scientificResult.baseline_mean != null ? (
                          <span className="text-muted-foreground font-normal"> / {scientificResult.baseline_mean}</span>
                        ) : null}
                      </div>
                    </div>
                    <div className="rounded-md bg-muted border border-border px-2 py-1">
                      <div className="text-muted-foreground text-[9px]">Anomaly (z-score / IQR)</div>
                      <div className="font-mono font-semibold text-foreground">
                        {scientificResult.z_score_vs_baseline != null
                          ? `${scientificResult.z_score_vs_baseline >= 0 ? '+' : ''}${scientificResult.z_score_vs_baseline}σ`
                          : scientificResult.std ?? '—'}{' '}
                        / {scientificResult.iqr ?? '—'}
                      </div>
                    </div>
                    <div className="rounded-md bg-muted border border-border px-2 py-1">
                      <div className="text-muted-foreground text-[9px]">p10 – p90 Range</div>
                      <div className="font-mono font-semibold text-foreground">
                        {scientificResult.p10 ?? scientificResult.min ?? '—'} – {scientificResult.p90 ?? scientificResult.max ?? '—'}
                      </div>
                    </div>
                  </div>
                  {(scientificResult.volume_m3 != null || scientificResult.vector_features_in_zone != null) && (
                    <div className="grid grid-cols-2 gap-1.5">
                      {scientificResult.volume_m3 != null && (
                        <div className="rounded-md bg-muted border border-border px-2 py-1">
                          <div className="text-muted-foreground text-[9px]">Integrated Physical Volume</div>
                          <div className="font-mono font-semibold text-amber-300">
                            {scientificResult.volume_m3 >= 1_000_000
                              ? `${(scientificResult.volume_m3 / 1_000_000).toFixed(2)}M m³`
                              : `${scientificResult.volume_m3.toLocaleString()} m³`}
                          </div>
                        </div>
                      )}
                      {scientificResult.vector_features_in_zone != null && (
                        <div className="rounded-md bg-muted border border-border px-2 py-1">
                          <div className="text-muted-foreground text-[9px]">Infrastructure & Vector Exposure in AOI</div>
                          <div className="font-mono font-semibold text-rose-300">
                            {scientificResult.vector_summary ||
                              `${scientificResult.vector_features_in_zone} feat${
                                scientificResult.vector_line_km ? ` · ${scientificResult.vector_line_km} km` : ''
                              }`}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  {scientificResult.class_breakdown && scientificResult.class_breakdown.length > 0 && (
                    <div className="rounded-md border border-border overflow-hidden">
                      <div className="bg-muted px-2 py-1 text-[9px] text-muted-foreground font-semibold">
                        Mapped Class / Material Breakdown Inside Drawn AOI
                      </div>
                      <div className="divide-y divide-border/60 max-h-[120px] overflow-y-auto no-scrollbar">
                        {scientificResult.class_breakdown.map((cb) => (
                          <div key={cb.id} className="px-2 py-1 flex items-center justify-between gap-2">
                            <span className="truncate text-foreground/90">{cb.label}</span>
                            <span className="font-mono text-teal-300 shrink-0">
                              {fmtArea(cb.area_ha)} · {cb.pct}%
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {scientificResult.kind === 'diff' && (
                <div className="flex flex-col gap-2">
                  {availableRasters.length >= 2 && (() => {
                    const matchA =
                      availableRasters.find(
                        (r) =>
                          r.path === scientificResult.path_a ||
                          r.label === scientificResult.layer_a ||
                          (scientificResult.path_a && (r.path.endsWith(scientificResult.path_a) || scientificResult.path_a.endsWith(r.path)))
                      )?.path || scientificResult.path_a || '';
                    const matchB =
                      availableRasters.find(
                        (r) =>
                          r.path === scientificResult.path_b ||
                          r.label === scientificResult.layer_b ||
                          (scientificResult.path_b && (r.path.endsWith(scientificResult.path_b) || scientificResult.path_b.endsWith(r.path)))
                      )?.path || scientificResult.path_b || '';
                    return (
                      <div className="flex items-center gap-1.5 text-[10px]">
                        <select
                          value={matchA}
                          onChange={(e) =>
                            onAction(
                              { name: 'compare_layers', context: { path_a: e.target.value, path_b: matchB } },
                              dataModel
                            )
                          }
                          className="flex-1 h-6 rounded bg-muted border border-border px-1.5 text-[10px] font-mono text-foreground"
                        >
                          {availableRasters.map((r) => (
                            <option key={r.path} value={r.path}>{r.label}</option>
                          ))}
                        </select>
                        <span className="text-muted-foreground font-mono">→</span>
                        <select
                          value={matchB}
                          onChange={(e) =>
                            onAction(
                              { name: 'compare_layers', context: { path_a: matchA, path_b: e.target.value } },
                              dataModel
                            )
                          }
                          className="flex-1 h-6 rounded bg-muted border border-border px-1.5 text-[10px] font-mono text-foreground"
                        >
                          {availableRasters.map((r) => (
                            <option key={r.path} value={r.path}>{r.label}</option>
                          ))}
                        </select>
                      </div>
                    );
                  })()}
                  <div className="grid grid-cols-4 gap-1.5 text-[10px]">
                    <div className="rounded-md bg-muted border border-border px-2 py-1">
                      <div className="text-muted-foreground text-[9px]">Mean Delta</div>
                      <div className="font-mono font-semibold text-sky-400">
                        {scientificResult.mean_delta >= 0 ? '+' : ''}{scientificResult.mean_delta}
                      </div>
                    </div>
                    <div className="rounded-md bg-muted border border-border px-2 py-1">
                      <div className="text-muted-foreground text-[9px]">Gain / Loss</div>
                      <div className="font-mono font-semibold text-teal-400">
                        +{scientificResult.gain_ha} / -{scientificResult.loss_ha} ha
                      </div>
                    </div>
                    <div className="rounded-md bg-muted border border-border px-2 py-1">
                      <div className="text-muted-foreground text-[9px]">Pearson r / R²</div>
                      <div className="font-mono font-semibold text-amber-400">
                        {scientificResult.pearson_r} / {scientificResult.r2}
                      </div>
                    </div>
                    <div className="rounded-md bg-muted border border-border px-2 py-1">
                      <div className="text-muted-foreground text-[9px]">Disagreement</div>
                      <div className="font-mono font-semibold text-foreground">
                        {scientificResult.disagreement_pct ?? '—'}%
                      </div>
                    </div>
                  </div>
                  {Array.isArray(scientificResult.transitions) && scientificResult.transitions.length > 0 ? (
                    <div className="flex flex-col gap-1.5 pt-0.5">
                      <div className="text-[9.5px] font-semibold text-muted-foreground flex items-center justify-between gap-2">
                        <span className="truncate">{scientificResult.transitions_title || 'Class Breakdown'}</span>
                        <span className="font-mono text-[9px] text-teal-400 shrink-0">Area · Share</span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 max-h-[115px] overflow-y-auto no-scrollbar">
                        {scientificResult.transitions.map((t, idx) => (
                          <div key={idx} className="flex flex-col gap-0.5 px-2 py-1 rounded bg-muted/60 border border-border text-[9.5px]">
                            <div className="flex items-center justify-between gap-1.5">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: t.color }} />
                                <span className="truncate text-foreground/90 font-medium" title={t.label}>{t.label}</span>
                              </div>
                              <span className="font-mono font-medium text-teal-300 shrink-0">
                                {fmtArea(t.ha)} · {t.pct}%
                              </span>
                            </div>
                            {t.sub && (
                              <div className="text-[8.5px] text-muted-foreground pl-4 truncate" title={t.sub}>
                                {t.sub}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : Array.isArray(scientificResult.scatter) && scientificResult.scatter.length >= 4 && (() => {
                    const pts = scientificResult.scatter!;
                    const xs = pts.map((p) => p[0]);
                    const ys = pts.map((p) => p[1]);
                    const minX = Math.min(...xs), maxX = Math.max(...xs), spanX = maxX - minX || 1;
                    const minY = Math.min(...ys), maxY = Math.max(...ys), spanY = maxY - minY || 1;
                    const w = 360, h = 92;
                    const padL = 36, padR = 10, padT = 8, padB = 20;
                    const plotW = w - padL - padR;
                    const plotH = h - padT - padB;
                    const sx = (v: number) => padL + ((v - minX) / spanX) * plotW;
                    const sy = (v: number) => padT + plotH - ((v - minY) / spanY) * plotH;
                    const m = scientificResult.slope ?? 0;
                    const b = scientificResult.intercept ?? 0;
                    const labelA = (scientificResult.layer_a || 'Layer A').replace(/\.tiff?$/i, '').replace(/_/g, ' ');
                    const labelB = (scientificResult.layer_b || 'Layer B').replace(/\.tiff?$/i, '').replace(/_/g, ' ');
                    return (
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center justify-between text-[9px] text-muted-foreground">
                          <span className="font-medium text-foreground/80 truncate">
                            {labelB} (Y) vs {labelA} (X)
                          </span>
                          <div className="flex items-center gap-2.5 shrink-0">
                            <span className="inline-flex items-center gap-1">
                              <span className="w-2 h-2 rounded-full bg-sky-400 inline-block" />
                              Sampled pixels
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <span className="w-3 h-0.5 bg-amber-400 inline-block" />
                              Trend (r={scientificResult.pearson_r})
                            </span>
                          </div>
                        </div>
                        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[92px] rounded bg-muted/60 border border-border">
                          {/* Subtle gridlines */}
                          <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="#475569" strokeWidth="0.7" />
                          <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="#475569" strokeWidth="0.7" />
                          <line x1={padL} y1={padT + plotH / 2} x2={padL + plotW} y2={padT + plotH / 2} stroke="#334155" strokeWidth="0.5" strokeDasharray="3,3" />
                          {/* Y-axis ticks */}
                          <text x={padL - 4} y={padT + 4} textAnchor="end" fill="#94a3b8" fontSize="7.5" fontFamily="monospace">{fmtNum(maxY)}</text>
                          <text x={padL - 4} y={padT + plotH} textAnchor="end" fill="#94a3b8" fontSize="7.5" fontFamily="monospace">{fmtNum(minY)}</text>
                          {/* X-axis ticks */}
                          <text x={padL} y={h - 5} textAnchor="start" fill="#94a3b8" fontSize="7.5" fontFamily="monospace">{fmtNum(minX)}</text>
                          <text x={padL + plotW / 2} y={h - 5} textAnchor="middle" fill="#cbd5e1" fontSize="7.5">{labelA}</text>
                          <text x={padL + plotW} y={h - 5} textAnchor="end" fill="#94a3b8" fontSize="7.5" fontFamily="monospace">{fmtNum(maxX)}</text>
                          {/* Scatter points & OLS trend line */}
                          {pts.map(([px, py], i) => (
                            <circle key={i} cx={sx(px)} cy={sy(py)} r="2.2" fill="#38bdf8" opacity="0.75" />
                          ))}
                          <line
                            x1={sx(minX)}
                            y1={Math.max(padT, Math.min(padT + plotH, sy(m * minX + b)))}
                            x2={sx(maxX)}
                            y2={Math.max(padT, Math.min(padT + plotH, sy(m * maxX + b)))}
                            stroke="#f59e0b"
                            strokeWidth="1.6"
                          />
                        </svg>
                      </div>
                    );
                  })()}
                </div>
              )}

              {scientificResult.kind === 'lisa' && (
                <div className="flex flex-col gap-1.5">
                  <div className="grid grid-cols-4 gap-1.5 text-[10px]">
                    <div className="rounded-md bg-muted border border-border px-2 py-1">
                      <div className="text-muted-foreground text-[9px]">High-High</div>
                      <div className="font-mono font-semibold text-rose-400">{scientificResult.hh_pct}%</div>
                    </div>
                    <div className="rounded-md bg-muted border border-border px-2 py-1">
                      <div className="text-muted-foreground text-[9px]">Low-Low</div>
                      <div className="font-mono font-semibold text-sky-400">{scientificResult.ll_pct}%</div>
                    </div>
                    <div className="rounded-md bg-muted border border-border px-2 py-1">
                      <div className="text-muted-foreground text-[9px]">Outliers (HL/LH)</div>
                      <div className="font-mono font-semibold text-amber-400">
                        {(scientificResult.hl_pct + scientificResult.lh_pct).toFixed(1)}%
                      </div>
                    </div>
                    <div className="rounded-md bg-muted border border-border px-2 py-1">
                      <div className="text-muted-foreground text-[9px]">Not Sig. (p&gt;{scientificResult.alpha})</div>
                      <div className="font-mono font-semibold text-muted-foreground">{scientificResult.ns_pct}%</div>
                    </div>
                  </div>
                  {scientificResult.clusters.length > 0 && (
                    <div className="grid grid-cols-2 gap-1.5 max-h-[96px] overflow-y-auto no-scrollbar">
                      {scientificResult.clusters.map((it) => (
                        <button
                          key={it.id}
                          type="button"
                          onMouseEnter={() =>
                            onAction(
                              { name: 'hover_feature', context: { lat: it.lat, lon: it.lon, bbox: it.bbox, label: it.label, value: it.value, unit: it.unit } },
                              dataModel
                            )
                          }
                          onMouseLeave={() => onAction({ name: 'hover_feature_clear' }, dataModel)}
                          onClick={() =>
                            onAction(
                              { name: 'focus_feature', context: { lat: it.lat, lon: it.lon, bbox: it.bbox, label: it.label, value: it.value, unit: it.unit } },
                              dataModel
                            )
                          }
                          className="flex items-center justify-between gap-2 rounded-md bg-muted border border-border px-2 py-1 text-left text-[10px] hover:border-amber-400/60 cursor-pointer"
                        >
                          <span className="flex items-center gap-1 min-w-0">
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: it.color }} />
                            <span className="truncate">{it.label}</span>
                          </span>
                          <span className="font-mono text-teal-300 shrink-0">{it.value} {it.unit}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {scientificResult.kind === 'recipe' && (
                <RecipePanel
                  r={scientificResult}
                  onRun={(nextExpr) =>
                    onAction(
                      {
                        name: 'run_analysis',
                        context: {
                          title: scientificResult.title,
                          layers: Object.entries(scientificResult.layers || {})
                            .map(([a, f]) => `${a}=${f}`)
                            .join(';'),
                          expr: nextExpr,
                          group_by: scientificResult.group_by || '',
                          unit: scientificResult.unit || '',
                        },
                      },
                      dataModel
                    )
                  }
                />
              )}

              {scientificResult.kind === 'temporal_anomaly' && (
                <div className="flex flex-col gap-1.5 text-[10px]">
                  <div className="flex items-center justify-between font-mono text-muted-foreground">
                    <span>Mean: <strong className="text-foreground">{scientificResult.mean} {scientificResult.unit}</strong> (±{scientificResult.std})</span>
                    <span className="text-sky-300">Rate: {scientificResult.rate_per_year >= 0 ? '+' : ''}{scientificResult.rate_per_year} {scientificResult.unit}/yr</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 max-h-[96px] overflow-y-auto no-scrollbar">
                    {scientificResult.rows.map((r) => (
                      <div
                        key={r.date}
                        className={`rounded-md border px-2 py-1 font-mono ${
                          r.is_anomaly ? 'bg-amber-500/15 border-amber-400/50 text-amber-200' : 'bg-muted border-border text-foreground'
                        }`}
                      >
                        <div className="text-[9px] text-muted-foreground">{r.date}</div>
                        <div className="font-semibold">{r.value} {scientificResult.unit}</div>
                        <div className="text-[9px]">z = {r.z_score >= 0 ? '+' : ''}{r.z_score}{r.is_anomaly ? ' ⚠' : ''}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {scientificResult.kind === 'hotspots' && (
                <div className="grid grid-cols-2 gap-1.5 max-h-[120px] overflow-y-auto no-scrollbar">
                  {scientificResult.items.length === 0 ? (
                    <div className="text-[10.5px] text-muted-foreground col-span-2">No connected extreme clusters found.</div>
                  ) : (
                    scientificResult.items.map((it) => (
                      <button
                        key={it.id}
                        type="button"
                        onMouseEnter={() =>
                          onAction(
                            {
                              name: 'hover_feature',
                              context: { lat: it.lat, lon: it.lon, bbox: it.bbox, label: it.label, value: it.value, unit: it.unit },
                            },
                            dataModel
                          )
                        }
                        onMouseLeave={() => onAction({ name: 'hover_feature_clear' }, dataModel)}
                        onClick={() =>
                          onAction(
                            {
                              name: 'focus_feature',
                              context: { lat: it.lat, lon: it.lon, bbox: it.bbox, label: it.label, value: it.value, unit: it.unit },
                            },
                            dataModel
                          )
                        }
                        className="flex items-center justify-between gap-2 rounded-md bg-muted border border-border px-2 py-1 text-left text-[10px] hover:border-sky-400/50 cursor-pointer"
                      >
                        <span className="flex items-center gap-1 min-w-0">
                          <Crosshair className="w-3 h-3 text-sky-400 shrink-0" />
                          <span className="truncate">{it.label}</span>
                        </span>
                        <span className="font-mono text-teal-300 shrink-0">{it.value} {it.unit}</span>
                      </button>
                    ))
                  )}
                </div>
              )}

              {scientificResult.kind === 'profile' && scientificResult.values.length >= 2 && (() => {
                const vals = scientificResult.values;
                const w = 360;
                const h = 52;
                const minV = Math.min(...vals);
                const maxV = Math.max(...vals);
                const span = maxV - minV || 1;
                const d = vals
                  .map((v, i) => {
                    const x = 4 + (i / (vals.length - 1)) * (w - 8);
                    const y = h - 4 - ((v - minV) / span) * (h - 8);
                    return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
                  })
                  .join(' ');
                return (
                  <div className="flex flex-col gap-1.5">
                    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[52px]">
                      <path d={d} fill="none" stroke="#2dd4bf" strokeWidth="1.8" />
                    </svg>
                    <div className="flex justify-between text-[10px] font-mono text-muted-foreground">
                      <span>Min: {scientificResult.min} {scientificResult.unit}</span>
                      <span>Mean: {scientificResult.mean} {scientificResult.unit}</span>
                      <span>Max: {scientificResult.max} {scientificResult.unit}</span>
                      <span className="text-sky-300">Δ: {scientificResult.delta >= 0 ? '+' : ''}{scientificResult.delta} {scientificResult.unit}</span>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
          {!scientificResult && bottomSurface && (
            <div className="[&_.grid]:items-stretch [&_.bg-card]:h-full [&_.bg-card]:max-h-[220px] [&_.bg-card]:overflow-y-auto [&_button]:py-1 [&_button]:text-[10.5px]">
              <A2uiSurface key={`bottom_${surfaceVersion}`} surface={bottomSurface} />
            </div>
          )}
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
