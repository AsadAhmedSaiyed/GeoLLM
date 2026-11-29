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
import { EChartBox } from './EChartBox';
import { TimelineFrame } from '@/types/geospatial';

export interface SpatialLayoutItem {
  surfaceId: string;
  widgetId: string;
  role: string;
  placement: 'top' | 'bottom' | 'left' | 'right' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'auto';
  priority: 'hero' | 'standard' | 'compact';
  size: 'compact' | 'standard' | 'wide' | 'hero';
  accent?: 'teal' | 'emerald' | 'sky' | 'cyan' | 'amber' | 'rose' | 'violet';
  variant?: 'hero' | 'analytical' | 'control' | 'compact';
  frWeight?: number;
  hasChart?: boolean;
  estimatedHeightPx?: number;
  visibleWhen?: 'always' | 'has_classes' | 'has_distribution' | 'has_vectors' | 'non_rgb_raster';
}

const ACCENT_TOP_BORDER: Record<string, string> = {
  teal: '[&_.bg-card]:border-t-2 [&_.bg-card]:border-t-teal-400/80',
  emerald: '[&_.bg-card]:border-t-2 [&_.bg-card]:border-t-emerald-400/80',
  sky: '[&_.bg-card]:border-t-2 [&_.bg-card]:border-t-sky-400/80',
  cyan: '[&_.bg-card]:border-t-2 [&_.bg-card]:border-t-cyan-400/80',
  amber: '[&_.bg-card]:border-t-2 [&_.bg-card]:border-t-amber-400/80',
  rose: '[&_.bg-card]:border-t-2 [&_.bg-card]:border-t-rose-400/80',
  violet: '[&_.bg-card]:border-t-2 [&_.bg-card]:border-t-violet-400/80',
};

const ACCENT_LEFT_BORDER: Record<string, string> = {
  teal: '[&_.bg-card]:border-l-2 [&_.bg-card]:border-l-teal-400/60',
  emerald: '[&_.bg-card]:border-l-2 [&_.bg-card]:border-l-emerald-400/60',
  sky: '[&_.bg-card]:border-l-2 [&_.bg-card]:border-l-sky-400/60',
  cyan: '[&_.bg-card]:border-l-2 [&_.bg-card]:border-l-cyan-400/60',
  amber: '[&_.bg-card]:border-l-2 [&_.bg-card]:border-l-amber-400/60',
  rose: '[&_.bg-card]:border-l-2 [&_.bg-card]:border-l-rose-400/60',
  violet: '[&_.bg-card]:border-l-2 [&_.bg-card]:border-l-violet-400/60',
};

const ACCENT_ICON_COLOR: Record<string, string> = {
  teal: 'text-teal-400',
  emerald: 'text-emerald-400',
  sky: 'text-sky-400',
  cyan: 'text-cyan-400',
  amber: 'text-amber-400',
  rose: 'text-rose-400',
  violet: 'text-violet-400',
};

function getWidgetStyleClass(item: SpatialLayoutItem): string {
  const accent = item.accent || 'teal';
  if (item.variant === 'hero' || item.priority === 'hero') {
    return ACCENT_TOP_BORDER[accent] || ACCENT_TOP_BORDER.teal;
  }
  if (item.variant === 'analytical') {
    return ACCENT_LEFT_BORDER[accent] || ACCENT_LEFT_BORDER.teal;
  }
  if (item.variant === 'compact' || item.size === 'compact') {
    return '[&_.bg-card]:p-2.5';
  }
  return '';
}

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

const fmtArea = (ha: number) =>
  ha >= 1000
    ? `${(ha / 100).toLocaleString(undefined, { maximumFractionDigits: 1 })} km²`
    : `${ha.toLocaleString()} ha`;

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

function isItemVisible(item: SpatialLayoutItem, dataModel: Record<string, any>): boolean {
  switch (item.visibleWhen) {
    case 'has_classes':
      return Array.isArray(dataModel?.classes) && dataModel.classes.length > 0;
    case 'has_distribution':
      return (
        (Array.isArray(dataModel?.distribution?.bins) && dataModel.distribution.bins.length > 0) ||
        (Array.isArray(dataModel?.histogram) && dataModel.histogram.length > 0)
      );
    case 'has_vectors':
      return Array.isArray(dataModel?.vectors) && dataModel.vectors.length > 0;
    case 'non_rgb_raster':
      return !dataModel?.raster?.is_rgb;
    default:
      return true;
  }
}

/** Clean scientific recipe result panel with optional collapsible formula editor. */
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
            {justRan && !r.isRunning && <span className="text-emerald-300 text-[9.5px] font-medium">✓ Updated</span>}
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
            <span>Layer</span><span>Inside</span><span>Outside</span><span>Delta</span>
          </div>
          {r.signature.map((s) => {
            const readable = (s.layer_name || (r.layers?.[s.layer] || s.layer).replace(/\.tiff?$/i, '').replace(/_/g, ' '))
              .replace(/\b\w/g, (c) => c.toUpperCase());
            return (
              <div key={s.layer} className="grid grid-cols-4 px-2.5 py-1 font-mono border-t border-border/60 items-center">
                <span className="text-sky-300 truncate font-sans font-medium" title={readable}>{readable}</span>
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
            <div className="font-mono text-[12px] font-semibold text-teal-300">+{fmtArea(r.change_breakdown.gain_ha)}</div>
            <div className="text-[9px] text-muted-foreground">{r.change_breakdown.gain_pct}%</div>
          </div>
          <div className="rounded-md bg-muted border border-border px-2.5 py-1.5">
            <div className="text-muted-foreground text-[9.5px]">Area Lost</div>
            <div className="font-mono text-[12px] font-semibold text-rose-300">-{fmtArea(r.change_breakdown.loss_ha)}</div>
            <div className="text-[9px] text-muted-foreground">{r.change_breakdown.loss_pct}%</div>
          </div>
          <div className="rounded-md bg-muted border border-border px-2.5 py-1.5">
            <div className="text-muted-foreground text-[9.5px]">Net Change</div>
            <div className={`font-mono text-[12px] font-semibold ${r.change_breakdown.net_ha >= 0 ? 'text-teal-300' : 'text-rose-300'}`}>
              {r.change_breakdown.net_ha >= 0 ? '+' : '-'}{fmtArea(Math.abs(r.change_breakdown.net_ha))}
            </div>
            <div className="text-[9px] text-muted-foreground">Gain − Loss</div>
          </div>
          <div className="rounded-md bg-muted border border-border px-2.5 py-1.5">
            <div className="text-muted-foreground text-[9.5px]">Unchanged</div>
            <div className="font-mono text-[12px] font-semibold text-foreground">{fmtArea(r.change_breakdown.unchanged_ha)}</div>
            <div className="text-[9px] text-muted-foreground">{r.change_breakdown.unchanged_pct}%</div>
          </div>
        </div>
      ) : r.result_kind === 'index' && r.stats && (
        <div className="grid grid-cols-4 gap-2">
          {([
            ['Mean', fmtNum(r.stats.mean)],
            ['Median', fmtNum(r.stats.median)],
            ['Std σ', fmtNum(r.stats.std)],
            ['p2–p98', `${fmtNum(r.stats.p02)}–${fmtNum(r.stats.p98)}`],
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
            Per-class breakdown{r.group_by ? ` (${r.group_by.replace(/\.tiff?$/i, '')})` : ''}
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
  activeCmap: string;
  rasterStretch: { vmin?: number; vmax?: number };
  maskRange: { min?: number; max?: number };
  hiddenClasses: number[];
  activeVectors: string[];
  highlightNoData: boolean;
  explainMode: boolean;
  stopPlaybackNonce: number;
  onAction: (action: GeoHudAction, dataModel: Record<string, any>) => void;
  onTimelineFrameChange: (frame: TimelineFrame, idx: number, timeline: any) => void;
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
  const dataModelRef = useRef<Record<string, any>>({});
  dataModelRef.current = dataModel;

  const [meta, setMeta] = useState<Record<string, any>>({});
  const [layoutPlan, setLayoutPlan] = useState<SpatialLayoutItem[]>([]);
  const [surfaces, setSurfaces] = useState<Record<string, SurfaceModel<ReactCatalogComponent>>>({});
  const [forceRefreshCount, setForceRefreshCount] = useState(0);
  const pendingForceRefreshRef = useRef(false);

  const [timelinePlaying, setTimelinePlaying] = useState(false);
  const [timelineIndex, setTimelineIndex] = useState(0);
  const [timelineSpeedMs, setTimelineSpeedMs] = useState(900);
  const [filteredStats, setFilteredStats] = useState<FilteredStatsSummary | null>(null);

  const processorRef = useRef<MessageProcessor<ReactCatalogComponent> | null>(null);
  const onActionRef = useRef(onAction);
  onActionRef.current = onAction;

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
        // ignore abort during slider drag
      }
    }, 220);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [rasterPath, band, maskRange.min, maskRange.max, hiddenClasses]);

  useEffect(() => {
    setTimelinePlaying(false);
  }, [stopPlaybackNonce, taskId, rasterPath]);

  useEffect(() => {
    setTimelineIndex(0);
    setTimelinePlaying(false);
  }, [dataModel?.timeline?.title, taskId]);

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

  // 1. TASK-LEVEL PROGRESSIVE AG-UI STREAMING LIFECYCLE
  // Runs ONCE per task / workspace update / manual refresh — NEVER on window resize or file clicks!
  useEffect(() => {
    if (!taskId || !hasWorkspaceOutputs) {
      setSurfaces({});
      setLayoutPlan([]);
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
        // Always read latest dataModelRef (fixes stale closure bug)
        onActionRef.current({ name: action.name, context: action.context }, dataModelRef.current);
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
            } else if (evt.type === EventType.CUSTOM && evt.name === 'a2ui_layout_plan' && evt.value) {
              if (Array.isArray(evt.value.layout_plan)) {
                setLayoutPlan(evt.value.layout_plan);
              }
              if (evt.value.meta) setMeta(evt.value.meta);
            } else if (evt.type === EventType.CUSTOM && evt.name === 'a2ui_messages' && evt.value?.messages) {
              if (evt.value.meta) {
                setMeta(evt.value.meta);
                if (Array.isArray(evt.value.meta.layout_plan) && evt.value.meta.layout_plan.length > 0) {
                  setLayoutPlan((prev) => (prev.length > 0 ? prev : evt.value.meta.layout_plan));
                }
              }
              processor.processMessages(evt.value.messages);
              // Snapshot any synchronously created surfaces
              const targetIds = new Set<string>();
              if (typeof evt.value.surfaceId === 'string') targetIds.add(evt.value.surfaceId);
              for (const m of evt.value.messages) {
                const sid = m?.createSurface?.surfaceId || m?.updateComponents?.surfaceId;
                if (sid) targetIds.add(sid);
              }
              for (const sid of targetIds) {
                const s = processor.model.getSurface(sid);
                if (s) surfaceMap[sid] = s;
              }
              setSurfaces({ ...surfaceMap });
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
  }, [taskId, hasWorkspaceOutputs, refreshNonce, forceRefreshCount]);

  // 2. FILE-LEVEL LIVE DATA UPDATE (Zero-LLM, updates both React dataModel and A2UI MessageProcessor)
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
          // Sync into A2UI MessageProcessor surfaces
          const proc = processorRef.current;
          if (proc) {
            const updateMsgs = Object.keys(surfaces).map((sid) => ({
              version: 'v0.9',
              updateDataModel: {
                surfaceId: sid,
                path: '/',
                value: d.data_model,
              },
            }));
            if (updateMsgs.length > 0) {
              try {
                proc.processMessages(updateMsgs as any);
              } catch {
                // ignore if surface was disposed
              }
            }
          }
        }
      } catch {
        // ignore aborted requests on rapid file switching
      }
    })();
    return () => ctrl.abort();
  }, [taskId, safeRasterPath, band]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // Distribute visible widgets strictly into Left, Right, and Bottom-Middle
  // so the entire middle (and upper-middle) stays unobstructed for the 3D Globe.
  const { leftItems, bottomItems, rightItems, visibleCount } = useMemo(() => {
    const visible = layoutPlan.filter((item) => surfaces[item.surfaceId] && isItemVisible(item, dataModel));
    const left: SpatialLayoutItem[] = [];
    const bottom: SpatialLayoutItem[] = [];
    const right: SpatialLayoutItem[] = [];

    for (const item of visible) {
      if (item.placement === 'right' || item.placement === 'top-right' || item.placement === 'bottom-right') {
        right.push(item);
      } else if (item.placement === 'bottom') {
        bottom.push(item);
      } else {
        // 'left', 'top-left', 'bottom-left', 'top', 'auto' -> left rail (never block upper-middle globe)
        left.push(item);
      }
    }

    return { leftItems: left, bottomItems: bottom, rightItems: right, visibleCount: visible.length };
  }, [layoutPlan, surfaces, dataModel]);

  const hasActiveDashboard = Boolean(
    taskId && (rasterPath || hasWorkspaceOutputs || Object.keys(surfaces).length > 0)
  );
  const taskAccent = String(meta.task_accent || leftItems[0]?.accent || 'teal');
  const leftHasHero = leftItems.some((it) => it.priority === 'hero' || it.size === 'hero' || it.size === 'wide');
  const leftCompactOnly = leftItems.length > 0 && leftItems.every((it) => it.size === 'compact' && !it.hasChart);
  const rightHasHero = rightItems.some((it) => it.priority === 'hero' || it.size === 'wide' || it.hasChart);

  const leftColWidth = leftCollapsed
    ? '42px'
    : leftHasHero
    ? 'clamp(315px, 24.5vw, 405px)'
    : leftCompactOnly
    ? 'clamp(265px, 19.5vw, 320px)'
    : 'clamp(290px, 22vw, 360px)';
  const rightColWidth = rightHasHero
    ? 'clamp(310px, 24vw, 395px)'
    : 'clamp(285px, 21.5vw, 350px)';

  const leftHasExpandable = leftItems.some((it) => it.hasChart || it.priority === 'hero');
  const rightHasExpandable = rightItems.some((it) => it.hasChart || it.role === 'legend');

  const bottomGridTemplate = useMemo(() => {
    if (bottomItems.length === 0) return '1fr';
    const weights = bottomItems.slice(0, 3).map((it) => {
      const w = typeof it.frWeight === 'number' && it.frWeight > 0 ? it.frWeight : it.priority === 'hero' ? 1.8 : it.size === 'wide' ? 1.45 : it.size === 'compact' ? 0.75 : 1;
      return `minmax(0, ${w}fr)`;
    });
    return weights.join(' ');
  }, [bottomItems]);

  return (
    <GeoHudContext.Provider value={hudLiveState}>
      {/* Unified CSS Grid: Dynamic-Width Left Rail + Open Center 3D Globe + Asymmetric Bottom-Middle Shelf + Dynamic-Width Right Rail */}
      <div
        className={`absolute inset-0 z-20 pointer-events-none grid gap-2 p-3 transition-all duration-200 ${
          showLeftZone ? 'pl-[58px]' : 'pl-3'
        }`}
        style={{
          gridTemplateColumns:
            showLeftZone && hasActiveDashboard
              ? `${leftColWidth} minmax(280px, 1fr) ${rightColWidth}`
              : `0px minmax(280px, 1fr) ${rightColWidth}`,
          gridTemplateRows: '1fr auto',
        }}
      >
        {/* LEFT COLUMN (col 1, full height — occupies all vertical space cleanly via CSS flexbox) */}
        {showLeftZone && hasActiveDashboard && (
          <div className="col-start-1 row-start-1 row-span-2 flex flex-col gap-2 min-h-0 h-full pointer-events-none">
            {/* Workspace header matching Analysis Overlays styling + task accent */}
            <div className="pointer-events-auto flex items-center justify-between rounded-lg bg-card border border-border px-3 py-2 shadow-2xl shrink-0">
              {!leftCollapsed && (
                <div className="flex items-center gap-1.5 min-w-0">
                  <Sparkles className={`w-3.5 h-3.5 shrink-0 ${ACCENT_ICON_COLOR[taskAccent] || 'text-teal-400'}`} />
                  <span className="text-[11.5px] font-semibold text-foreground truncate">
                    {workspaceName || taskId}
                  </span>
                  {(meta.raster_title || meta.file_name) && (
                    <span className="text-[10px] font-mono text-sky-400 truncate">
                      · {meta.raster_title || meta.file_name}
                    </span>
                  )}
                  {visibleCount > 0 && (
                    <span className="font-mono text-[10px] text-sky-400 bg-sky-400/15 px-1.5 py-0.5 rounded-md shrink-0">
                      {visibleCount}
                    </span>
                  )}
                </div>
              )}
              <div className="flex items-center gap-1 shrink-0">
                {!leftCollapsed && (
                  <button
                    type="button"
                    title="Regenerate Dynamic Scientific Dashboard"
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
                  title={leftCollapsed ? 'Expand Left Panel' : 'Collapse Left Panel'}
                  onClick={() => setLeftCollapsed((c) => !c)}
                  className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer"
                >
                  {leftCollapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronLeft className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            {!leftCollapsed && (
              <div className="flex-1 flex flex-col gap-2 min-h-0 overflow-y-auto no-scrollbar">
                {loading && visibleCount === 0 && (
                  <div className="pointer-events-auto rounded-lg bg-card border border-border shadow-2xl p-3 flex items-center gap-2 text-[11px] text-muted-foreground shrink-0">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-400" />
                    <span>Composing scientific visualizations...</span>
                  </div>
                )}
                {error && (
                  <div className="pointer-events-auto rounded-lg bg-card border border-rose-500/40 shadow-2xl p-2.5 text-[11px] text-rose-300 shrink-0">
                    {error}
                  </div>
                )}
                {leftItems.map((item, idx) => {
                  const isHero = item.priority === 'hero' || item.size === 'hero';
                  const shouldGrow =
                    isHero ||
                    item.hasChart ||
                    (!leftHasExpandable && idx === leftItems.length - 1);
                  const styleCls = getWidgetStyleClass(item);
                  return (
                    <div
                      key={item.surfaceId}
                      className={`${styleCls} ${
                        isHero
                          ? 'flex-[2] min-h-[225px] flex flex-col [&>*]:flex-1 [&>*]:flex [&>*]:flex-col'
                          : shouldGrow
                          ? 'flex-1 min-h-[185px] flex flex-col [&>*]:flex-1 [&>*]:flex [&>*]:flex-col'
                          : 'shrink-0'
                      }`}
                    >
                      <A2uiSurface surface={surfaces[item.surfaceId]} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* MIDDLE / CENTER SAFE-ZONE (col 2, row 1) — 100% open & pointer-events-none for the 3D Globe */}

        {/* BOTTOM-MIDDLE SHELF (col 2, row 2 — occupies full middle width with equal-height cards) */}
        {hasActiveDashboard && (bottomItems.length > 0 || scientificResult) && (
          <div className="col-start-2 row-start-2 flex flex-col gap-2 max-h-[290px] overflow-y-auto no-scrollbar pointer-events-none">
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
                          {scientificResult.baseline_mean != null && (
                            <span className="text-muted-foreground font-normal"> / {scientificResult.baseline_mean}</span>
                          )}
                        </div>
                      </div>
                      <div className="rounded-md bg-muted border border-border px-2 py-1">
                        <div className="text-muted-foreground text-[9px]">Anomaly (z / IQR)</div>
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
                    {scientificResult.class_breakdown && scientificResult.class_breakdown.length > 0 && (
                      <div className="rounded-md border border-border overflow-hidden">
                        <div className="bg-muted px-2 py-1 text-[9px] text-muted-foreground font-semibold">
                          Class Breakdown Inside Drawn AOI
                        </div>
                        <div className="divide-y divide-border/60 max-h-[110px] overflow-y-auto no-scrollbar">
                          {scientificResult.class_breakdown.map((cb) => (
                            <div key={cb.id} className="px-2 py-1 flex items-center justify-between gap-2">
                              <span className="truncate text-foreground/90">{cb.label}</span>
                              <span className="font-mono text-teal-300 shrink-0">{fmtArea(cb.area_ha)} · {cb.pct}%</span>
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
                            onChange={(e) => onAction({ name: 'compare_layers', context: { path_a: e.target.value, path_b: matchB } }, dataModel)}
                            className="flex-1 h-6 rounded bg-muted border border-border px-1.5 text-[10px] font-mono text-foreground"
                          >
                            {availableRasters.map((r) => (
                              <option key={r.path} value={r.path}>{r.label}</option>
                            ))}
                          </select>
                          <span className="text-muted-foreground font-mono">→</span>
                          <select
                            value={matchB}
                            onChange={(e) => onAction({ name: 'compare_layers', context: { path_a: matchA, path_b: e.target.value } }, dataModel)}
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
                        <div className="font-mono font-semibold text-foreground">{scientificResult.disagreement_pct ?? '—'}%</div>
                      </div>
                    </div>
                    {Array.isArray(scientificResult.transitions) && scientificResult.transitions.length > 0 ? (
                      <div className="grid grid-cols-2 gap-1.5 max-h-[115px] overflow-y-auto no-scrollbar">
                        {scientificResult.transitions.map((t, idx) => (
                          <div key={idx} className="flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-muted/60 border border-border text-[9.5px]">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: t.color }} />
                              <span className="truncate text-foreground/90 font-medium">{t.label}</span>
                            </div>
                            <span className="font-mono font-medium text-teal-300 shrink-0">{fmtArea(t.ha)} · {t.pct}%</span>
                          </div>
                        ))}
                      </div>
                    ) : Array.isArray(scientificResult.scatter) && scientificResult.scatter.length >= 4 && (() => {
                      const pts = scientificResult.scatter!;
                      const xs = pts.map((pt) => pt[0]);
                      const minX = Math.min(...xs);
                      const maxX = Math.max(...xs);
                      const m = scientificResult.slope ?? 0;
                      const b = scientificResult.intercept ?? 0;
                      return (
                        <EChartBox
                          height={135}
                          option={{
                            xAxis: { type: 'value', scale: true, axisLabel: { fontSize: 9 }, splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } } },
                            yAxis: { type: 'value', scale: true, axisLabel: { fontSize: 9 }, splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } } },
                            series: [
                              { name: 'Pixels', type: 'scatter', symbolSize: 4, itemStyle: { color: 'rgba(56,189,248,0.75)' }, data: pts },
                              { name: 'OLS', type: 'line', showSymbol: false, lineStyle: { color: '#f59e0b', width: 2 }, data: [[minX, m * minX + b], [maxX, m * maxX + b]] },
                            ],
                          }}
                        />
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
                        <div className="font-mono font-semibold text-amber-400">{(scientificResult.hl_pct + scientificResult.lh_pct).toFixed(1)}%</div>
                      </div>
                      <div className="rounded-md bg-muted border border-border px-2 py-1">
                        <div className="text-muted-foreground text-[9px]">Not Sig.</div>
                        <div className="font-mono font-semibold text-muted-foreground">{scientificResult.ns_pct}%</div>
                      </div>
                    </div>
                    {scientificResult.clusters.length > 0 && (
                      <div className="grid grid-cols-2 gap-1.5 max-h-[96px] overflow-y-auto no-scrollbar">
                        {scientificResult.clusters.map((it) => (
                          <button
                            key={it.id}
                            type="button"
                            onMouseEnter={() => onAction({ name: 'hover_feature', context: it }, dataModel)}
                            onMouseLeave={() => onAction({ name: 'hover_feature_clear' }, dataModel)}
                            onClick={() => onAction({ name: 'focus_feature', context: it }, dataModel)}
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
                            layers: Object.entries(scientificResult.layers || {}).map(([a, f]) => `${a}=${f}`).join(';'),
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
                          onMouseEnter={() => onAction({ name: 'hover_feature', context: it }, dataModel)}
                          onMouseLeave={() => onAction({ name: 'hover_feature_clear' }, dataModel)}
                          onClick={() => onAction({ name: 'focus_feature', context: it }, dataModel)}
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

                {scientificResult.kind === 'profile' && scientificResult.values.length >= 2 && (
                  <div className="flex flex-col gap-1.5">
                    <EChartBox
                      height={120}
                      option={{
                        xAxis: { type: 'category', data: scientificResult.labels, axisLabel: { fontSize: 9 } },
                        yAxis: { type: 'value', scale: true, name: scientificResult.unit, nameTextStyle: { fontSize: 9 }, axisLabel: { fontSize: 9 }, splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } } },
                        series: [
                          {
                            type: 'line',
                            smooth: 0.2,
                            showSymbol: false,
                            lineStyle: { color: '#2dd4bf', width: 2 },
                            areaStyle: { color: 'rgba(45,212,191,0.18)' },
                            data: scientificResult.values,
                          },
                        ],
                      }}
                    />
                    <div className="flex justify-between text-[10px] font-mono text-muted-foreground">
                      <span>Min: {scientificResult.min} {scientificResult.unit}</span>
                      <span>Mean: {scientificResult.mean} {scientificResult.unit}</span>
                      <span>Max: {scientificResult.max} {scientificResult.unit}</span>
                      <span className="text-sky-300">Δ: {scientificResult.delta >= 0 ? '+' : ''}{scientificResult.delta} {scientificResult.unit}</span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {!scientificResult && bottomItems.length > 0 && (
              <div
                className="grid gap-2 items-stretch w-full"
                style={{
                  gridTemplateColumns: bottomGridTemplate,
                }}
              >
                {bottomItems.map((item) => {
                  const styleCls = getWidgetStyleClass(item);
                  return (
                    <div
                      key={item.surfaceId}
                      className={`${styleCls} min-w-0 min-h-[205px] max-h-[268px] flex flex-col [&>*]:flex-1 [&>*]:flex [&>*]:flex-col [&_.bg-card]:overflow-y-auto [&_.bg-card]:no-scrollbar`}
                    >
                      <A2uiSurface surface={surfaces[item.surfaceId]} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* RIGHT COLUMN (col 3, full height below top-right toolbar — occupies all remaining vertical space) */}
        <div className="col-start-3 row-start-1 row-span-2 pt-10 flex flex-col gap-2 overflow-y-auto no-scrollbar min-h-0 h-full pointer-events-none">
          {rightTopContent}
          {hasActiveDashboard &&
            rightItems.map((item, idx) => {
              const isHero = item.priority === 'hero' || item.size === 'hero';
              const shouldGrow =
                isHero ||
                item.hasChart ||
                item.role === 'legend' ||
                (!rightHasExpandable && idx === rightItems.length - 1);
              const styleCls = getWidgetStyleClass(item);
              return (
                <div
                  key={item.surfaceId}
                  className={`${styleCls} ${
                    isHero
                      ? 'flex-[2] min-h-[195px] flex flex-col [&>*]:flex-1 [&>*]:flex [&>*]:flex-col'
                      : shouldGrow
                      ? 'flex-1 min-h-[150px] flex flex-col [&>*]:flex-1 [&>*]:flex [&>*]:flex-col'
                      : 'shrink-0'
                  }`}
                >
                  <A2uiSurface surface={surfaces[item.surfaceId]} />
                </div>
              );
            })}
        </div>
      </div>
    </GeoHudContext.Provider>
  );
};
