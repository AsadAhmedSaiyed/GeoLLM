import React, { createContext, useContext, useMemo, useState } from 'react';
import { z } from 'zod';
import { Catalog, type ComponentContext } from '@a2ui/web_core/v0_9';
import {
  createBinderlessComponentImplementation,
  type ReactCatalogComponent,
} from '@a2ui/react/v0_9';
import {
  Sparkles,
  Play,
  Pause,
  Crosshair,
  AlertTriangle,
  Info,
  RotateCcw,
  Layers,
  Search,
  Mountain,
} from 'lucide-react';
import { EChartBox } from './EChartBox';

const COLORMAP_STOPS: Record<string, string[]> = {
  viridis: ['#440154', '#3b528b', '#21918c', '#5ec962', '#fde725'],
  plasma: ['#0d0887', '#7e03a8', '#cc4778', '#f89540', '#f0f921'],
  inferno: ['#000004', '#57106e', '#bb3754', '#f98e09', '#fcffa4'],
  terrain: ['#333399', '#00a651', '#d9d97a', '#9e6b43', '#ffffff'],
  Greens: ['#f7fcf5', '#bae4b3', '#74c476', '#31a354', '#006d2c'],
  Blues: ['#f7fbff', '#bdd7e7', '#6baed6', '#3182bd', '#08519c'],
  Spectral: ['#9e0142', '#f46d43', '#ffffbf', '#66c2a5', '#5e4fa2'],
  grayscale: ['#111827', '#4b5563', '#9ca3af', '#d1d5db', '#f9fafb'],
};

const COLORMAP_GRADIENTS: Record<string, string> = Object.fromEntries(
  Object.entries(COLORMAP_STOPS).map(([k, stops]) => [k, `linear-gradient(90deg, ${stops.join(', ')})`])
);

function sampleColormapHex(cmap: string, index: number, total: number): string {
  const stops = COLORMAP_STOPS[cmap] || COLORMAP_STOPS.viridis;
  if (total <= 1) return stops[Math.floor(stops.length / 2)];
  const t = Math.max(0, Math.min(1, index / (total - 1)));
  const pos = t * (stops.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(stops.length - 1, Math.ceil(pos));
  return stops[pos - lo < 0.5 ? lo : hi];
}

function fmtCompact(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return n.toLocaleString(undefined, { maximumFractionDigits: 0 });
  if (abs >= 100) return n.toFixed(1);
  if (abs >= 1) return n.toFixed(2);
  if (abs === 0) return '0';
  return n.toFixed(3);
}

export const GEOLLM_CATALOG_ID = 'https://geollm.local/a2ui/v0_9/catalog.json';

export interface GeoHudAction {
  name: string;
  context?: Record<string, any>;
}

export interface FilteredStatsSummary {
  pixel_count: number;
  total_valid: number;
  pct_valid: number;
  area_ha: number;
  area_km2: number;
  min?: number | null;
  max?: number | null;
  mean?: number | null;
}

export interface GeoHudLiveState {
  dataModel: Record<string, any>;
  activeCmap: string;
  rasterStretch: { vmin?: number; vmax?: number };
  maskRange: { min?: number; max?: number };
  hiddenClasses: number[];
  activeVectors: string[];
  activeBand: number;
  highlightNoData: boolean;
  explainMode: boolean;
  timelinePlaying: boolean;
  timelineIndex: number;
  timelineSpeedMs: number;
  filteredStats?: FilteredStatsSummary | null;
  dispatch: (action: GeoHudAction) => void;
}

export const GeoHudContext = createContext<GeoHudLiveState | null>(null);

function useGeoHud(): GeoHudLiveState {
  const ctx = useContext(GeoHudContext);
  if (!ctx) {
    throw new Error('GeoLLM A2UI components must render inside GeoHudContext.Provider');
  }
  return ctx;
}

function getRawProps(context: ComponentContext): Record<string, any> {
  return (context?.componentModel?.properties as Record<string, any>) || {};
}

function decodeEscapedUnicode(str: string): string {
  return str.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function resolvePointer(obj: any, pointer?: string): any {
  if (!pointer || !obj) return undefined;
  const clean = pointer.replace(/^\/+/, '');
  if (!clean) return obj;
  return clean.split('/').reduce((acc, part) => (acc != null ? acc[part] : undefined), obj);
}

function resolveDynamicString(val: any, dataModel: Record<string, any>): string {
  if (val == null) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return decodeEscapedUnicode(String(val));
  }
  if (typeof val === 'object') {
    if (typeof val.literalString === 'string') return decodeEscapedUnicode(val.literalString);
    if (typeof val.path === 'string') {
      const resolved = resolvePointer(dataModel, val.path);
      return resolved == null ? '' : decodeEscapedUnicode(String(resolved));
    }
  }
  return '';
}

function extractChildIds(childrenProp: any): string[] {
  if (!childrenProp) return [];
  if (Array.isArray(childrenProp)) return childrenProp.filter((x) => typeof x === 'string');
  if (typeof childrenProp === 'object' && Array.isArray(childrenProp.explicitList)) {
    return childrenProp.explicitList.filter((x: any) => typeof x === 'string');
  }
  return [];
}

function extractEventAction(actionProp: any): GeoHudAction | null {
  if (!actionProp || typeof actionProp !== 'object') return null;
  const ev = actionProp.event || actionProp;
  if (typeof ev.name === 'string') {
    return { name: ev.name, context: ev.context || {} };
  }
  return null;
}

// Strict Zod schemas (allowing protocol metadata via passthrough)
const dynString = z.union([z.string(), z.number(), z.boolean(), z.object({ path: z.string().optional(), literalString: z.string().optional() }).passthrough()]);
const baseSchema = z.object({}).passthrough() as any;
const gridSchema = z.object({ columns: z.number().min(1).max(4).optional(), children: z.any() }).passthrough() as any;
const chartBaseSchema = z.object({ title: dynString.optional(), dataPath: z.string().optional(), unit: dynString.optional(), height: z.number().optional() }).passthrough() as any;
const metricSchema = z.object({ label: dynString.optional(), value: dynString.optional(), sub: dynString.optional(), tone: z.string().optional() }).passthrough() as any;

// 1. Card (matches exact Analysis Overlays styling: solid bg-card, border-border, rounded-lg, p-3, shadow-2xl)
const CardImpl = createBinderlessComponentImplementation(
  { name: 'Card', schema: baseSchema },
  ({ context, buildChild }) => {
    const p = getRawProps(context);
    const childId = typeof p.child === 'string' ? p.child : undefined;
    const childIds = childId ? [childId] : extractChildIds(p.children);

    return (
      <div className="pointer-events-auto flex flex-col w-full h-full min-h-0 bg-card border border-border rounded-lg p-3 shadow-2xl text-foreground">
        {childIds.map((id) => (
          <React.Fragment key={id}>{buildChild(id)}</React.Fragment>
        ))}
      </div>
    );
  }
);

// 2. Column
const ColumnImpl = createBinderlessComponentImplementation(
  { name: 'Column', schema: baseSchema },
  ({ context, buildChild }) => {
    const p = getRawProps(context);
    const ids = extractChildIds(p.children);
    return (
      <div className="flex flex-col gap-2 min-w-0 flex-1">
        {ids.map((id) => (
          <React.Fragment key={id}>{buildChild(id)}</React.Fragment>
        ))}
      </div>
    );
  }
);

// 3. Row
const RowImpl = createBinderlessComponentImplementation(
  { name: 'Row', schema: baseSchema },
  ({ context, buildChild }) => {
    const p = getRawProps(context);
    const ids = extractChildIds(p.children);
    return (
      <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0">
        {ids.map((id) => (
          <React.Fragment key={id}>{buildChild(id)}</React.Fragment>
        ))}
      </div>
    );
  }
);

// 4. Grid
const GridImpl = createBinderlessComponentImplementation(
  { name: 'Grid', schema: gridSchema },
  ({ context, buildChild }) => {
    const p = getRawProps(context);
    const cols = Math.min(4, Math.max(1, Number(p.columns) || 2));
    const ids = extractChildIds(p.children);
    const gridCls =
      cols === 1
        ? 'grid-cols-1'
        : cols === 2
        ? 'grid-cols-2'
        : cols === 3
        ? 'grid-cols-3'
        : 'grid-cols-4';
    return (
      <div className={`grid ${gridCls} gap-1.5 items-stretch min-w-0`}>
        {ids.map((id) => (
          <React.Fragment key={id}>{buildChild(id)}</React.Fragment>
        ))}
      </div>
    );
  }
);

// 5. Divider
const DividerImpl = createBinderlessComponentImplementation(
  { name: 'Divider', schema: baseSchema },
  () => <div className="h-px w-full bg-border my-0.5" />
);

// 6. Text (distinct typographic hierarchy)
const TextImpl = createBinderlessComponentImplementation(
  { name: 'Text', schema: baseSchema },
  ({ context }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const text = resolveDynamicString(p.text, hud.dataModel);
    const variant = p.variant || 'body';
    if (variant === 'h1' || variant === 'h2') {
      return <div className="text-[13px] font-semibold tracking-tight text-foreground leading-snug break-words">{text}</div>;
    }
    if (variant === 'h3' || variant === 'h4') {
      return <div className="text-[11.5px] font-semibold text-foreground leading-snug break-words">{text}</div>;
    }
    if (variant === 'caption') {
      return <div className="text-[10px] font-mono text-muted-foreground leading-snug">{text}</div>;
    }
    return <div className="text-[11px] text-muted-foreground leading-relaxed">{text}</div>;
  }
);

// 7. Badge
const BadgeImpl = createBinderlessComponentImplementation(
  { name: 'Badge', schema: baseSchema },
  ({ context }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const text = resolveDynamicString(p.text, hud.dataModel);
    const tone = p.tone || 'sky';
    const toneCls: Record<string, string> = {
      sky: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
      teal: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
      amber: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
      rose: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
      neutral: 'bg-muted text-muted-foreground border-border',
    };
    return (
      <span
        className={`inline-flex items-center px-1.5 py-0.5 rounded-md border text-[10px] font-mono font-medium shrink-0 ${
          toneCls[tone] || toneCls.sky
        }`}
      >
        {text}
      </span>
    );
  }
);

// 8. Metric
const MetricImpl = createBinderlessComponentImplementation(
  { name: 'Metric', schema: metricSchema },
  ({ context }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const label = resolveDynamicString(p.label, hud.dataModel);
    const value = resolveDynamicString(p.value, hud.dataModel);
    const sub = resolveDynamicString(p.sub, hud.dataModel);
    const tone = p.tone || 'sky';
    const valCls: Record<string, string> = {
      sky: 'text-sky-400',
      teal: 'text-teal-400',
      amber: 'text-amber-400',
      rose: 'text-rose-400',
      default: 'text-foreground',
    };
    return (
      <div className="rounded-md bg-muted/80 border border-border px-2.5 py-1.5 min-w-0 flex flex-col justify-center">
        <div className="text-[9.5px] uppercase tracking-wider text-muted-foreground leading-tight truncate">{label}</div>
        <div className={`text-[12.5px] font-mono font-semibold leading-tight break-words mt-0.5 ${valCls[tone] || valCls.sky}`}>
          {value}
        </div>
        {sub && <div className="text-[9.5px] font-mono text-muted-foreground leading-tight truncate mt-0.5">{sub}</div>}
      </div>
    );
  }
);

// 9. StatStrip (dense scientific statistical summary strip)
const StatStripImpl = createBinderlessComponentImplementation(
  { name: 'StatStrip', schema: chartBaseSchema },
  ({ context }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const unit = resolveDynamicString(p.unit, hud.dataModel);
    const uSuffix = unit ? ` ${unit}` : '';

    const items = useMemo(() => {
      if (Array.isArray(p.items) && p.items.length > 0) {
        return p.items.map((it: any) => ({
          label: String(it?.label || ''),
          value: String(it?.value ?? '—'),
          tone: String(it?.tone || 'default'),
        }));
      }
      const resolved = typeof p.dataPath === 'string' ? resolvePointer(hud.dataModel, p.dataPath) : null;
      if (resolved && typeof resolved === 'object' && !Array.isArray(resolved)) {
        const out: Array<{ label: string; value: string; tone: string }> = [];
        if (resolved.mean !== undefined) out.push({ label: 'Mean', value: `${fmtCompact(resolved.mean)}${uSuffix}`, tone: 'sky' });
        if (resolved.median !== undefined) out.push({ label: 'Median', value: `${fmtCompact(resolved.median)}${uSuffix}`, tone: 'teal' });
        if (resolved.std !== undefined) out.push({ label: 'Std σ', value: `${fmtCompact(resolved.std)}${uSuffix}`, tone: 'amber' });
        if (resolved.iqr !== undefined) out.push({ label: 'IQR', value: `${fmtCompact(resolved.iqr)}${uSuffix}`, tone: 'default' });
        if (resolved.p05 !== undefined && resolved.p95 !== undefined) {
          out.push({ label: 'p5–p95', value: `${fmtCompact(resolved.p05)}–${fmtCompact(resolved.p95)}`, tone: 'default' });
        }
        return out;
      }
      return [];
    }, [p.items, p.dataPath, hud.dataModel, uSuffix]);

    if (items.length === 0) return null;

    const toneCls: Record<string, string> = {
      sky: 'text-sky-300',
      teal: 'text-teal-300',
      amber: 'text-amber-300',
      rose: 'text-rose-300',
      default: 'text-foreground',
    };

    return (
      <div className="flex flex-wrap items-center divide-x divide-border/70 rounded-lg bg-muted/60 border border-border/80 px-1 py-1">
        {items.map((it: { label: string; value: string; tone: string }, idx: number) => (
          <div key={idx} className="px-2 py-0.5 flex-1 min-w-[60px]">
            <div className="text-[8.5px] uppercase tracking-wider text-muted-foreground leading-none">{it.label}</div>
            <div className={`text-[10.5px] font-mono font-semibold leading-tight mt-0.5 truncate ${toneCls[it.tone] || toneCls.default}`}>
              {it.value}
            </div>
          </div>
        ))}
      </div>
    );
  }
);

// 10. DistributionChart (ECharts Histogram + Gaussian KDE + Mean/Median/Percentile Markers)
const DistributionChartView: React.FC<{ context: ComponentContext; fallbackPath?: string }> = ({
  context,
  fallbackPath = '/distribution',
}) => {
  const hud = useGeoHud();
  const p = getRawProps(context);
  const dataPath = typeof p.dataPath === 'string' ? p.dataPath : fallbackPath;
  const raw = resolvePointer(hud.dataModel, dataPath);

  // Support both rich `/distribution` object AND legacy `/histogram` array
  const distObj = useMemo(() => {
    if (raw && typeof raw === 'object' && Array.isArray(raw.bins)) {
      return raw;
    }
    if (Array.isArray(raw) && raw.length > 0) {
      // Fallback: if `/histogram` was passed, prefer `/distribution` if available for richer KDE
      const rich = resolvePointer(hud.dataModel, '/distribution');
      if (rich && Array.isArray(rich.bins) && rich.bins.length > 0) return rich;
      return { bins: raw, kde: null, summary: null, unit: '' };
    }
    const fallbackBins = resolvePointer(hud.dataModel, '/histogram');
    if (Array.isArray(fallbackBins) && fallbackBins.length > 0) {
      return { bins: fallbackBins, kde: null, summary: null, unit: '' };
    }
    return null;
  }, [raw, hud.dataModel]);

  const unit = resolveDynamicString(p.unit, hud.dataModel) || distObj?.unit || '';
  const showKde = p.showKde !== false;
  const showPercentiles = p.showPercentiles !== false;
  const height = Number(p.height) || 170;

  const maskMin = hud.maskRange.min;
  const maskMax = hud.maskRange.max;
  const activeCmap = hud.activeCmap || 'viridis';

  const option = useMemo(() => {
    if (!distObj || !Array.isArray(distObj.bins) || distObj.bins.length === 0) return null;
    const bins: Array<{ label: string; min: number; max: number; mid?: number; pct: number }> = distObj.bins;
    const labels = bins.map((b) => b.label);

    const barData = bins.map((b, i) => {
      const dimmed =
        (maskMin !== undefined && b.max < maskMin) ||
        (maskMax !== undefined && b.min > maskMax);
      return {
        value: Number(b.pct) || 0,
        itemStyle: {
          color: dimmed ? 'rgba(100,116,139,0.22)' : sampleColormapHex(activeCmap, i, bins.length),
          borderRadius: [2, 2, 0, 0],
        },
        _bin: b,
      };
    });

    const series: any[] = [
      {
        name: 'Frequency (%)',
        type: 'bar',
        barCategoryGap: '8%',
        data: barData,
      },
    ];

    // Overlay Gaussian KDE interpolated onto bin centers
    if (showKde && distObj.kde && Array.isArray(distObj.kde.x) && distObj.kde.x.length >= 4) {
      const kx: number[] = distObj.kde.x;
      const ky: number[] = distObj.kde.y;
      const kdeAligned = bins.map((b) => {
        const mid = typeof b.mid === 'number' ? b.mid : (b.min + b.max) / 2;
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let j = 0; j < kx.length; j++) {
          const d = Math.abs(kx[j] - mid);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = j;
          }
        }
        return ky[bestIdx] ?? 0;
      });
      series.push({
        name: 'KDE Density',
        type: 'line',
        smooth: 0.4,
        showSymbol: false,
        lineStyle: { width: 2, color: '#f8fafc' },
        data: kdeAligned,
        z: 5,
      });
    }

    // MarkLines for mean & median
    if (showPercentiles && distObj.summary) {
      const markData: any[] = [];
      const findBinIdx = (val: number) => {
        const idx = bins.findIndex((b) => val >= b.min && val <= b.max);
        return idx >= 0 ? idx : null;
      };
      if (typeof distObj.summary.mean === 'number') {
        const mi = findBinIdx(distObj.summary.mean);
        if (mi !== null) {
          markData.push({
            xAxis: mi,
            name: 'Mean',
            lineStyle: { color: '#38bdf8', type: 'dashed', width: 1.4 },
            label: { formatter: `μ ${fmtCompact(distObj.summary.mean)}`, color: '#38bdf8', fontSize: 9, position: 'insideEndTop' },
          });
        }
      }
      if (typeof distObj.summary.median === 'number') {
        const medi = findBinIdx(distObj.summary.median);
        if (medi !== null) {
          markData.push({
            xAxis: medi,
            name: 'Median',
            lineStyle: { color: '#2dd4bf', type: 'dotted', width: 1.4 },
            label: { formatter: `M ${fmtCompact(distObj.summary.median)}`, color: '#2dd4bf', fontSize: 9, position: 'insideMiddleTop' },
          });
        }
      }
      if (markData.length > 0) {
        series[0].markLine = { symbol: 'none', silent: true, data: markData };
      }
    }

    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params: any) => {
          const p0 = Array.isArray(params) ? params[0] : params;
          const b = p0?.data?._bin;
          if (!b) return '';
          const u = unit ? ` ${unit}` : '';
          return `<div style="font-family:monospace;font-size:10px"><b>${fmtCompact(b.min)} – ${fmtCompact(b.max)}${u}</b><br/>Share: <b>${b.pct}%</b></div>`;
        },
      },
      xAxis: {
        type: 'category',
        data: labels,
        axisLine: { lineStyle: { color: 'rgba(148,163,184,0.25)' } },
        axisLabel: { fontSize: 9, interval: Math.max(0, Math.floor(labels.length / 5) - 1) },
      },
      yAxis: {
        type: 'value',
        name: '%',
        nameTextStyle: { fontSize: 9, padding: [0, 0, 0, -14] },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } },
        axisLabel: { fontSize: 9 },
      },
      series,
    };
  }, [distObj, maskMin, maskMax, activeCmap, showKde, showPercentiles, unit]);

  if (!option) {
    return <div className="text-[10.5px] text-muted-foreground italic py-2">No continuous distribution available</div>;
  }

  return (
    <div className="flex flex-col gap-1 min-h-0 flex-1">
      <div className="rounded-lg bg-muted/50 border border-border/80 p-1.5 flex-1 flex flex-col min-h-0">
        <EChartBox option={option} height={height} fill />
      </div>
      {(maskMin !== undefined || maskMax !== undefined) && hud.filteredStats && (
        <div className="px-1 flex items-center justify-between text-[10px] font-mono text-teal-300">
          <span>
            Filtered: {hud.filteredStats.area_ha >= 1000 ? `${hud.filteredStats.area_km2} km²` : `${hud.filteredStats.area_ha} ha`} ({hud.filteredStats.pct_valid}%)
          </span>
          {hud.filteredStats.mean != null && (
            <span className="text-sky-300">
              Mean: {hud.filteredStats.mean} {unit}
            </span>
          )}
        </div>
      )}
    </div>
  );
};

const DistributionChartImpl = createBinderlessComponentImplementation(
  { name: 'DistributionChart', schema: chartBaseSchema },
  ({ context }) => <DistributionChartView context={context} fallbackPath="/distribution" />
);

const HistogramImpl = createBinderlessComponentImplementation(
  { name: 'Histogram', schema: chartBaseSchema },
  ({ context }) => <DistributionChartView context={context} fallbackPath="/histogram" />
);

// 11. TimeSeriesChart & SparkChart (ECharts interactive temporal trajectory + trend + timeline playhead)
const TimeSeriesChartView: React.FC<{ context: ComponentContext; defaultHeight?: number }> = ({
  context,
  defaultHeight = 160,
}) => {
  const hud = useGeoHud();
  const p = getRawProps(context);
  const title = resolveDynamicString(p.title, hud.dataModel);
  const bindTimeline = Boolean(p.bindTimeline);
  const showTrend = p.showTrend !== false;
  const height = Number(p.height) || defaultHeight;

  const resolved = typeof p.dataPath === 'string' ? resolvePointer(hud.dataModel, p.dataPath) : null;
  const values: number[] = Array.isArray(resolved?.values)
    ? resolved.values.map(Number)
    : Array.isArray(p.values)
    ? p.values.map(Number)
    : [];
  const labels: string[] = Array.isArray(resolved?.labels)
    ? resolved.labels.map(String)
    : Array.isArray(p.labels)
    ? p.labels.map(String)
    : [];
  const unit = resolveDynamicString(p.unit, hud.dataModel) || resolved?.unit || '';

  const activeIdx = bindTimeline ? Math.min(values.length - 1, Math.max(0, hud.timelineIndex)) : values.length - 1;

  const option = useMemo(() => {
    if (values.length < 2) return null;
    const xLabels = labels.length === values.length ? labels : values.map((_, i) => `#${i + 1}`);

    const series: any[] = [
      {
        name: title || 'Value',
        type: 'line',
        smooth: 0.25,
        symbol: 'circle',
        symbolSize: (_: any, params: any) => (params.dataIndex === activeIdx ? 8 : 5),
        lineStyle: { width: 2, color: '#2dd4bf' },
        itemStyle: {
          color: (params: any) => (params.dataIndex === activeIdx ? '#38bdf8' : '#2dd4bf'),
          borderColor: '#0f172a',
          borderWidth: 1.5,
        },
        areaStyle: {
          color: {
            type: 'linear',
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: 'rgba(45, 212, 191, 0.28)' },
              { offset: 1, color: 'rgba(45, 212, 191, 0.02)' },
            ],
          },
        },
        data: values,
        ...(bindTimeline
          ? {
              markLine: {
                symbol: 'none',
                silent: true,
                lineStyle: { color: '#38bdf8', type: 'dashed', width: 1.5 },
                data: [{ xAxis: activeIdx }],
              },
            }
          : {}),
      },
    ];

    // Linear OLS trend overlay when >= 3 points
    if (showTrend && values.length >= 3) {
      const n = values.length;
      const mx = (n - 1) / 2;
      const my = values.reduce((a, b) => a + b, 0) / n;
      let num = 0;
      let den = 0;
      for (let i = 0; i < n; i++) {
        num += (i - mx) * (values[i] - my);
        den += (i - mx) * (i - mx);
      }
      const slope = den > 0 ? num / den : 0;
      const intercept = my - slope * mx;
      series.push({
        name: 'Linear Trend',
        type: 'line',
        showSymbol: false,
        lineStyle: { width: 1.3, type: 'dashed', color: '#f59e0b' },
        data: values.map((_, i) => Number((intercept + slope * i).toFixed(3))),
      });
    }

    return {
      tooltip: {
        trigger: 'axis',
        valueFormatter: (v: any) => `${fmtCompact(v)}${unit ? ` ${unit}` : ''}`,
      },
      xAxis: {
        type: 'category',
        data: xLabels,
        axisLine: { lineStyle: { color: 'rgba(148,163,184,0.25)' } },
        axisLabel: { fontSize: 9 },
      },
      yAxis: {
        type: 'value',
        scale: true,
        name: unit,
        nameTextStyle: { fontSize: 9 },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } },
        axisLabel: { fontSize: 9 },
      },
      series,
    };
  }, [values, labels, title, unit, activeIdx, bindTimeline, showTrend]);

  if (!option) {
    return <div className="text-[10.5px] text-muted-foreground italic">Insufficient series points</div>;
  }

  return (
    <div className="rounded-lg bg-muted/50 border border-border/80 p-1.5 flex flex-col flex-1 min-h-0">
      <div className="flex items-center justify-between text-[10px] font-mono px-1 mb-0.5">
        <span className="text-muted-foreground truncate">{title || 'Temporal Series'}</span>
        <span className="text-teal-300 font-semibold shrink-0">
          {labels[activeIdx] || `#${activeIdx + 1}`}: {fmtCompact(values[activeIdx])} {unit}
        </span>
      </div>
      <EChartBox
        option={option}
        height={height}
        fill
        onPointClick={(params) => {
          const i = Number(params?.dataIndex);
          if (!Number.isFinite(i)) return;
          if (bindTimeline) {
            hud.dispatch({ name: 'timeline_seek', context: { index: i } });
          } else {
            hud.dispatch({
              name: 'select_chart_date',
              context: { label: labels[i] || `${i + 1}`, value: values[i], index: i },
            });
          }
        }}
      />
    </div>
  );
};

const TimeSeriesChartImpl = createBinderlessComponentImplementation(
  { name: 'TimeSeriesChart', schema: chartBaseSchema },
  ({ context }) => <TimeSeriesChartView context={context} defaultHeight={160} />
);

const SparkChartImpl = createBinderlessComponentImplementation(
  { name: 'SparkChart', schema: chartBaseSchema },
  ({ context }) => <TimeSeriesChartView context={context} defaultHeight={140} />
);

// 12. MatrixChart (ECharts 2D Transition / Confusion Matrix Heatmap)
const MatrixChartImpl = createBinderlessComponentImplementation(
  { name: 'MatrixChart', schema: chartBaseSchema },
  ({ context }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const ds = typeof p.dataPath === 'string' ? resolvePointer(hud.dataModel, p.dataPath) : null;
    const unit = resolveDynamicString(p.unit, hud.dataModel) || ds?.unit || '';
    const height = Number(p.height) || 195;

    const option = useMemo(() => {
      if (!ds || !Array.isArray(ds.row_labels) || !Array.isArray(ds.col_labels) || !Array.isArray(ds.cells)) {
        return null;
      }
      return {
        tooltip: {
          position: 'top',
          formatter: (params: any) => {
            const [ci, ri, val] = params.data || [];
            return `<div style="font-family:monospace;font-size:10px"><b>${ds.row_labels[ri]} → ${ds.col_labels[ci]}</b><br/>${fmtCompact(val)} ${unit}</div>`;
          },
        },
        grid: { left: 8, right: 10, top: 8, bottom: 26, containLabel: true },
        xAxis: {
          type: 'category',
          data: ds.col_labels.map((s: string) => s.slice(0, 14)),
          splitArea: { show: true },
          axisLabel: { fontSize: 9, rotate: ds.col_labels.length > 4 ? 22 : 0 },
        },
        yAxis: {
          type: 'category',
          data: ds.row_labels.map((s: string) => s.slice(0, 14)),
          splitArea: { show: true },
          axisLabel: { fontSize: 9 },
        },
        visualMap: ds.diverging
          ? {
              min: Number.isFinite(Number(ds.min_val)) ? Number(ds.min_val) : -1,
              max: Number.isFinite(Number(ds.max_val)) ? Number(ds.max_val) : 1,
              show: false,
              inRange: {
                color: ['#f43f5e', '#fb7185', '#1e293b', '#38bdf8', '#2dd4bf'],
              },
            }
          : {
              min: 0,
              max: Math.max(1e-6, Number(ds.max_val) || 1),
              show: false,
              inRange: {
                color: ['#0f172a', '#134e4a', '#0d9488', '#2dd4bf', '#fbbf24'],
              },
            },
        series: [
          {
            type: 'heatmap',
            data: ds.cells,
            label: {
              show: ds.row_labels.length <= 6 && ds.col_labels.length <= 6,
              fontSize: 9,
              color: '#f8fafc',
              formatter: (params: any) => {
                const v = params.data?.[2];
                return v > 0 ? fmtCompact(v) : '';
              },
            },
            emphasis: {
              itemStyle: { shadowBlur: 8, shadowColor: 'rgba(56, 189, 248, 0.5)' },
            },
          },
        ],
      };
    }, [ds, unit]);

    if (!option) {
      return <div className="text-[10.5px] text-muted-foreground italic">No 2D matrix dataset available</div>;
    }

    return (
      <div className="rounded-lg bg-muted/50 border border-border/80 p-1.5 flex-1 flex flex-col min-h-0">
        <EChartBox option={option} height={height} fill />
      </div>
    );
  }
);

// 13. ScatterChart (ECharts Bivariate Scatter + OLS Regression Line)
const ScatterChartImpl = createBinderlessComponentImplementation(
  { name: 'ScatterChart', schema: chartBaseSchema },
  ({ context }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const ds = typeof p.dataPath === 'string' ? resolvePointer(hud.dataModel, p.dataPath) : null;
    const height = Number(p.height) || 180;

    const option = useMemo(() => {
      if (!ds || !Array.isArray(ds.points) || ds.points.length < 4) return null;
      const pts: Array<[number, number]> = ds.points;
      const xs = pts.map((pt) => pt[0]);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const slope = Number(ds.slope) || 0;
      const intercept = Number(ds.intercept) || 0;

      return {
        tooltip: {
          trigger: 'item',
          formatter: (params: any) => {
            const [x, y] = params.data || [];
            return `<div style="font-family:monospace;font-size:10px">${ds.x_label || 'X'}: <b>${fmtCompact(x)}</b><br/>${ds.y_label || 'Y'}: <b>${fmtCompact(y)}</b></div>`;
          },
        },
        xAxis: {
          type: 'value',
          scale: true,
          name: (ds.x_label || '').slice(0, 18),
          nameLocation: 'middle',
          nameGap: 18,
          nameTextStyle: { fontSize: 9 },
          splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } },
          axisLabel: { fontSize: 9 },
        },
        yAxis: {
          type: 'value',
          scale: true,
          name: (ds.y_label || '').slice(0, 16),
          nameTextStyle: { fontSize: 9 },
          splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } },
          axisLabel: { fontSize: 9 },
        },
        series: [
          {
            name: 'Sampled Pixels',
            type: 'scatter',
            symbolSize: 4.5,
            itemStyle: { color: 'rgba(56, 189, 248, 0.72)' },
            data: pts,
          },
          {
            name: `OLS Fit (R²=${ds.r2 ?? ''})`,
            type: 'line',
            showSymbol: false,
            lineStyle: { color: '#f59e0b', width: 2 },
            data: [
              [minX, slope * minX + intercept],
              [maxX, slope * maxX + intercept],
            ],
          },
        ],
      };
    }, [ds]);

    if (!option) {
      return <div className="text-[10.5px] text-muted-foreground italic">No bivariate scatter data</div>;
    }

    return (
      <div className="rounded-lg bg-muted/50 border border-border/80 p-1.5 flex-1 flex flex-col min-h-0">
        <div className="flex items-center justify-between text-[9.5px] font-mono px-1 text-muted-foreground">
          <span className="truncate">{ds.y_label} vs {ds.x_label}</span>
          <span className="text-amber-300 shrink-0">r={ds.pearson_r} · R²={ds.r2}</span>
        </div>
        <EChartBox option={option} height={height} fill />
      </div>
    );
  }
);

// 14. BoxPlotChart (ECharts Multi-Band / Multi-Class 5-Number Spread)
const BoxPlotChartImpl = createBinderlessComponentImplementation(
  { name: 'BoxPlotChart', schema: chartBaseSchema },
  ({ context }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const ds = typeof p.dataPath === 'string' ? resolvePointer(hud.dataModel, p.dataPath) : null;
    const unit = resolveDynamicString(p.unit, hud.dataModel) || ds?.unit || '';
    const height = Number(p.height) || 175;

    const option = useMemo(() => {
      if (!ds || !Array.isArray(ds.categories) || !Array.isArray(ds.boxes) || ds.boxes.length === 0) {
        return null;
      }
      return {
        tooltip: { trigger: 'item' },
        xAxis: {
          type: 'category',
          data: ds.categories,
          axisLabel: { fontSize: 9 },
        },
        yAxis: {
          type: 'value',
          scale: true,
          name: unit,
          nameTextStyle: { fontSize: 9 },
          splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } },
          axisLabel: { fontSize: 9 },
        },
        series: [
          {
            name: 'p5–p95 Spread',
            type: 'boxplot',
            data: ds.boxes,
            itemStyle: { color: 'rgba(45, 212, 191, 0.25)', borderColor: '#2dd4bf', borderWidth: 1.5 },
          },
          ...(Array.isArray(ds.means)
            ? [
                {
                  name: 'Mean',
                  type: 'scatter',
                  symbolSize: 6,
                  itemStyle: { color: '#f59e0b' },
                  data: ds.means,
                },
              ]
            : []),
        ],
      };
    }, [ds, unit]);

    if (!option) {
      return <div className="text-[10.5px] text-muted-foreground italic">No multi-band boxplot data</div>;
    }

    return (
      <div className="rounded-lg bg-muted/50 border border-border/80 p-1.5 flex-1 flex flex-col min-h-0">
        <EChartBox option={option} height={height} fill />
      </div>
    );
  }
);

// 15. ProfileChart (ECharts Elevation / Spatial Cross-Section Transect)
const ProfileChartImpl = createBinderlessComponentImplementation(
  { name: 'ProfileChart', schema: chartBaseSchema },
  ({ context }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const ds = typeof p.dataPath === 'string' ? resolvePointer(hud.dataModel, p.dataPath) : null;
    const unit = resolveDynamicString(p.unit, hud.dataModel) || ds?.unit || '';
    const height = Number(p.height) || 150;

    const option = useMemo(() => {
      if (!ds || !Array.isArray(ds.values) || ds.values.length < 2) return null;
      return {
        tooltip: {
          trigger: 'axis',
          valueFormatter: (v: any) => `${fmtCompact(v)}${unit ? ` ${unit}` : ''}`,
        },
        xAxis: {
          type: 'category',
          data: ds.labels || ds.values.map((_: any, i: number) => `${i}`),
          axisLabel: { fontSize: 9 },
        },
        yAxis: {
          type: 'value',
          scale: true,
          name: unit,
          nameTextStyle: { fontSize: 9 },
          splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } },
          axisLabel: { fontSize: 9 },
        },
        series: [
          {
            name: ds.title || 'Profile',
            type: 'line',
            smooth: 0.2,
            showSymbol: false,
            lineStyle: { width: 2, color: '#38bdf8' },
            areaStyle: { color: 'rgba(56, 189, 248, 0.18)' },
            data: ds.values,
          },
        ],
      };
    }, [ds, unit]);

    if (!option) return null;
    return (
      <div className="rounded-lg bg-muted/50 border border-border/80 p-1.5 flex-1 flex flex-col min-h-0">
        <EChartBox option={option} height={height} fill />
      </div>
    );
  }
);

// 15b. CumulativeChart (ECharts Empirical CDF & Exceedance Percentiles)
const CumulativeChartImpl = createBinderlessComponentImplementation(
  { name: 'CumulativeChart', schema: chartBaseSchema },
  ({ context }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const dataPath = typeof p.dataPath === 'string' ? p.dataPath : '/cdf';
    const ds = resolvePointer(hud.dataModel, dataPath);
    const unit = resolveDynamicString(p.unit, hud.dataModel) || ds?.unit || '';
    const height = Number(p.height) || 195;

    const option = useMemo(() => {
      if (!ds || !Array.isArray(ds.x) || !Array.isArray(ds.y) || ds.x.length < 4) return null;
      const pts = ds.x.map((xv: number, i: number) => [xv, ds.y[i]]);
      const markData: any[] = [];
      if (ds.markers && typeof ds.markers === 'object') {
        if (typeof ds.markers.p50 === 'number') {
          markData.push({
            xAxis: ds.markers.p50,
            lineStyle: { color: '#2dd4bf', type: 'dashed', width: 1.4 },
            label: { formatter: `p50: ${fmtCompact(ds.markers.p50)}`, color: '#2dd4bf', fontSize: 9, position: 'insideEndTop' },
          });
        }
        if (typeof ds.markers.p90 === 'number') {
          markData.push({
            xAxis: ds.markers.p90,
            lineStyle: { color: '#f59e0b', type: 'dotted', width: 1.4 },
            label: { formatter: `p90: ${fmtCompact(ds.markers.p90)}`, color: '#f59e0b', fontSize: 9, position: 'insideMiddleTop' },
          });
        }
      }
      return {
        tooltip: {
          trigger: 'axis',
          formatter: (params: any) => {
            const p0 = Array.isArray(params) ? params[0] : params;
            const [x, y] = p0?.data || [];
            return `<div style="font-family:monospace;font-size:10px">Value: <b>${fmtCompact(x)} ${unit}</b><br/>Cumulative: <b>${y}%</b></div>`;
          },
        },
        xAxis: {
          type: 'value',
          scale: true,
          name: unit,
          nameTextStyle: { fontSize: 9 },
          axisLabel: { fontSize: 9 },
          splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } },
        },
        yAxis: {
          type: 'value',
          min: 0,
          max: 100,
          name: '%',
          nameTextStyle: { fontSize: 9 },
          axisLabel: { fontSize: 9 },
          splitLine: { lineStyle: { color: 'rgba(148,163,184,0.12)' } },
        },
        series: [
          {
            name: 'Empirical CDF',
            type: 'line',
            smooth: 0.25,
            showSymbol: false,
            lineStyle: { width: 2.2, color: '#38bdf8' },
            areaStyle: {
              color: {
                type: 'linear',
                x: 0,
                y: 0,
                x2: 0,
                y2: 1,
                colorStops: [
                  { offset: 0, color: 'rgba(56, 189, 248, 0.25)' },
                  { offset: 1, color: 'rgba(56, 189, 248, 0.02)' },
                ],
              },
            },
            data: pts,
            ...(markData.length ? { markLine: { symbol: 'none', silent: true, data: markData } } : {}),
          },
        ],
      };
    }, [ds, unit]);

    if (!option) {
      return <div className="text-[10.5px] text-muted-foreground italic">No CDF curve available</div>;
    }

    return (
      <div className="rounded-md bg-muted/80 border border-border p-1.5 flex-1 flex flex-col min-h-0">
        <EChartBox option={option} height={height} fill />
      </div>
    );
  }
);

// 15c. OutputFilesTable (Interactive file & metrics table — click any raster row to switch dashboard file)
const OutputFilesTableImpl = createBinderlessComponentImplementation(
  { name: 'OutputFilesTable', schema: baseSchema },
  ({ context }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const dataPath = typeof p.dataPath === 'string' ? p.dataPath : '/output_files';
    const files: Array<Record<string, any>> = resolvePointer(hud.dataModel, dataPath) || [];

    if (!Array.isArray(files) || files.length === 0) {
      return <div className="text-[10.5px] text-muted-foreground italic">No output files found</div>;
    }

    return (
      <div className="rounded-md border border-border overflow-hidden text-[10.5px] flex-1 flex flex-col min-h-0">
        <div className="grid grid-cols-12 bg-muted px-2.5 py-1.5 text-[9.5px] font-semibold uppercase tracking-wider text-muted-foreground shrink-0">
          <span className="col-span-5">File</span>
          <span className="col-span-3">Type</span>
          <span className="col-span-2 text-right">Mean / Count</span>
          <span className="col-span-2 text-right">Range</span>
        </div>
        <div className="divide-y divide-border/60 overflow-y-auto no-scrollbar max-h-[240px]">
          {files.map((f, idx) => {
            const isRaster = String(f.kind || '').includes('raster');
            const isActive = Boolean(f.is_active);
            const statMain =
              f.mean != null
                ? `${fmtCompact(f.mean)}${f.unit ? ` ${f.unit}` : ''}`
                : f.feature_count != null
                ? `${f.feature_count} feat`
                : f.row_count != null
                ? `${f.row_count} rows`
                : '—';
            const rangeStr =
              f.min != null && f.max != null
                ? `${fmtCompact(f.min)}–${fmtCompact(f.max)}`
                : f.valid_pct != null
                ? `${f.valid_pct}% valid`
                : '—';
            return (
              <button
                key={`${f.file_name}_${idx}`}
                type="button"
                onClick={() => {
                  if (isRaster && f.path) {
                    hud.dispatch({ name: 'select_dashboard_file', context: { path: f.path, file_name: f.file_name } });
                  }
                }}
                className={`w-full grid grid-cols-12 items-center px-2.5 py-1.5 text-left transition-colors ${
                  isRaster ? 'cursor-pointer hover:bg-secondary/60' : 'cursor-default'
                } ${isActive ? 'bg-teal-500/15 text-foreground' : 'bg-card text-foreground/90'}`}
              >
                <span className="col-span-5 font-mono truncate pr-2 flex items-center gap-1.5" title={f.file_name}>
                  {isActive && <span className="w-1.5 h-1.5 rounded-full bg-teal-400 shrink-0" />}
                  <span className="truncate">{f.file_name}</span>
                </span>
                <span className="col-span-3 text-[9.5px] text-muted-foreground truncate">
                  {String(f.kind || '').replace(/_/g, ' ')}
                </span>
                <span className="col-span-2 font-mono text-right text-sky-300 truncate">{statMain}</span>
                <span className="col-span-2 font-mono text-right text-muted-foreground truncate">{rangeStr}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }
);

// 16. BarList (Preserves real class colors when provided; interactive class/vector/feature toggles)
const BarListView: React.FC<{ context: ComponentContext }> = ({ context }) => {
  const hud = useGeoHud();
  const p = getRawProps(context);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);

  const rawItems = useMemo(() => {
    if (typeof p.dataPath === 'string') {
      const resolved = resolvePointer(hud.dataModel, p.dataPath);
      if (Array.isArray(resolved)) return resolved;
      if (p.dataPath.startsWith('/vectors/')) {
        const vecs = resolvePointer(hud.dataModel, '/vectors');
        if (Array.isArray(vecs)) {
          const target = p.dataPath.slice('/vectors/'.length).toLowerCase().replace(/[^a-z0-9]/g, '');
          const matched = vecs.filter((v: any) =>
            String(v?.label || '').toLowerCase().replace(/[^a-z0-9]/g, '').includes(target)
          );
          return matched.length > 0 ? matched : vecs;
        }
      }
    }
    if (Array.isArray(p.items)) return p.items;
    return [];
  }, [p.dataPath, p.items, hud.dataModel]);

  const interactiveAction = p.interactiveAction || 'none';
  const maxVisible = Number(p.maxVisible) || 6;

  const filtered = useMemo(() => {
    if (!query.trim()) return rawItems;
    const q = query.toLowerCase();
    return rawItems.filter((it: any) => String(it?.label || '').toLowerCase().includes(q));
  }, [rawItems, query]);

  const maxVal = useMemo(
    () => Math.max(1e-6, ...filtered.map((it: any) => Math.abs(Number(it?.value) || 0))),
    [filtered]
  );

  const visible = expanded ? filtered : filtered.slice(0, maxVisible);

  if (rawItems.length === 0) {
    return <div className="text-[10.5px] text-muted-foreground italic">No items available</div>;
  }

  return (
    <div className="flex flex-col gap-1.5">
      {(p.searchable || rawItems.length > 8) && (
        <div className="relative">
          <Search className="w-3 h-3 text-muted-foreground absolute left-2 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter..."
            className="w-full h-6 pl-6 pr-2 rounded-md bg-muted border border-border text-[10.5px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-teal-500/60"
          />
        </div>
      )}

      <div className={`flex flex-col gap-1 ${expanded ? 'max-h-[210px] overflow-y-auto no-scrollbar' : ''}`}>
        {visible.map((item: any, idx: number) => {
          const val = Number(item?.value) || 0;
          const pctWidth = Math.max(2, Math.min(100, (Math.abs(val) / maxVal) * 100));
          const isClass = interactiveAction === 'toggle_class';
          const isVector = interactiveAction === 'toggle_vector';
          const hasCoords =
            (typeof item?.lat === 'number' && typeof item?.lon === 'number') ||
            (Array.isArray(item?.bbox) && item.bbox.length >= 4);
          const isFocus = interactiveAction === 'focus_feature' || (!isClass && !isVector && hasCoords);

          const numId = Number(item?.id);
          const isHiddenClass = isClass && hud.hiddenClasses.includes(numId);
          const isVectorOn = isVector && hud.activeVectors.includes(String(item?.path || item?.id));

          // Preserve real class/item colors when provided; fall back to active colormap
          const barColor =
            typeof item?.color === 'string' && item.color.trim()
              ? item.color
              : sampleColormapHex(hud.activeCmap || 'viridis', idx, Math.max(1, rawItems.length));

          const handleClick = () => {
            if (isClass && !Number.isNaN(numId)) {
              hud.dispatch({ name: 'toggle_class', context: { classId: numId } });
            } else if (isVector) {
              hud.dispatch({
                name: 'toggle_vector',
                context: { path: String(item?.path || item?.id), label: item?.label, url: item?.url },
              });
            } else if (isFocus) {
              hud.dispatch({
                name: 'focus_feature',
                context: { lat: item?.lat, lon: item?.lon, bbox: item?.bbox, label: item?.label },
              });
            }
          };

          const interactive = isClass || isVector || isFocus;
          return (
            <button
              key={String(item?.id ?? idx)}
              type="button"
              title={isFocus ? 'Hover to flag on globe · Click to zoom' : undefined}
              onClick={interactive ? handleClick : undefined}
              onMouseEnter={
                isFocus
                  ? () =>
                      hud.dispatch({
                        name: 'hover_feature',
                        context: {
                          lat: item?.lat,
                          lon: item?.lon,
                          bbox: item?.bbox,
                          label: item?.label,
                          value: val,
                          unit: item?.unit,
                        },
                      })
                  : undefined
              }
              onMouseLeave={isFocus ? () => hud.dispatch({ name: 'hover_feature_clear' }) : undefined}
              className={`w-full text-left rounded-md px-2.5 py-1.5 border transition-colors ${
                interactive ? 'cursor-pointer hover:border-sky-400/50' : 'cursor-default'
              } ${
                isClass && isHiddenClass
                  ? 'opacity-40 bg-muted border-border'
                  : isVector && isVectorOn
                  ? 'bg-teal-500/15 border-teal-500/40'
                  : 'bg-muted/70 border-border/80'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[10.5px]">
                <div className="flex items-center gap-1.5 min-w-0">
                  {(isClass || isVector) && (
                    <span
                      className={`w-2.5 h-2.5 rounded-sm border shrink-0 flex items-center justify-center ${
                        (isClass && !isHiddenClass) || (isVector && isVectorOn)
                          ? 'border-teal-400 bg-teal-500/30'
                          : 'border-muted-foreground bg-transparent'
                      }`}
                    />
                  )}
                  {isFocus && <Crosshair className="w-3 h-3 text-sky-400 shrink-0" />}
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: barColor }} />
                  <span className="truncate text-foreground/95">{String(item?.label || '')}</span>
                </div>
                <span className="font-mono text-[10px] text-muted-foreground shrink-0">
                  {val.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                  {item?.unit ? ` ${item.unit}` : ''}
                </span>
              </div>
              <div className="mt-1 h-1.5 w-full rounded-full bg-secondary overflow-hidden">
                <div className="h-full rounded-full transition-all" style={{ width: `${pctWidth}%`, backgroundColor: barColor }} />
              </div>
            </button>
          );
        })}
      </div>

      {filtered.length > maxVisible && (
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="text-[10px] font-mono text-sky-400 hover:text-sky-300 text-left px-1"
        >
          {expanded ? 'Show fewer' : `Show all ${filtered.length} items`}
        </button>
      )}
      {interactiveAction === 'toggle_class' && hud.hiddenClasses.length > 0 && hud.filteredStats && (
        <div className="pt-1 border-t border-border flex items-center justify-between text-[10px] font-mono text-teal-300">
          <span>
            Visible: {hud.filteredStats.area_ha >= 1000 ? `${hud.filteredStats.area_km2} km²` : `${hud.filteredStats.area_ha} ha`}
          </span>
          <span>{hud.filteredStats.pct_valid}% of valid</span>
        </div>
      )}
    </div>
  );
};

const BarListImpl = createBinderlessComponentImplementation(
  { name: 'BarList', schema: baseSchema },
  ({ context }) => <BarListView context={context} />
);

// 17. Callout
const CalloutView: React.FC<{ context: ComponentContext }> = ({ context }) => {
  const hud = useGeoHud();
  const [expanded, setExpanded] = useState(false);
  const p = getRawProps(context);
  const title = resolveDynamicString(p.title, hud.dataModel);
  const text = resolveDynamicString(p.text, hud.dataModel);
  const tone = p.tone || 'info';
  const canExpand = text.length > 135;
  const cls =
    tone === 'warn'
      ? 'bg-muted/70 border-amber-500/40 text-amber-200'
      : tone === 'neutral'
      ? 'bg-muted/70 border-border text-muted-foreground'
      : 'bg-muted/70 border-sky-500/40 text-sky-200';
  return (
    <div
      onClick={canExpand ? () => setExpanded((e) => !e) : undefined}
      title={canExpand ? (expanded ? 'Click to collapse' : 'Click to read full text') : undefined}
      className={`rounded-md border px-2.5 py-1.5 text-[10.5px] leading-snug ${cls} ${
        canExpand ? 'cursor-pointer hover:border-sky-400/60 transition-colors' : ''
      }`}
    >
      <div className="flex items-start gap-1.5">
        {tone === 'warn' ? (
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
        ) : (
          <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-sky-400" />
        )}
        <div className="min-w-0 flex-1">
          <div className={expanded ? '' : 'line-clamp-3'}>
            {title && <span className="font-semibold mr-1">{title}:</span>}
            <span className="opacity-90">{text}</span>
          </div>
          {canExpand && (
            <div className="text-[9.5px] font-mono text-sky-400 mt-0.5">
              {expanded ? 'Show less' : 'Click to expand'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const CalloutImpl = createBinderlessComponentImplementation(
  { name: 'Callout', schema: baseSchema },
  ({ context }) => <CalloutView context={context} />
);

// 18. Button
const ButtonImpl = createBinderlessComponentImplementation(
  { name: 'Button', schema: baseSchema },
  ({ context, buildChild }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const action = extractEventAction(p.action);
    const childId = typeof p.child === 'string' ? p.child : undefined;

    const isActive =
      (action?.name === 'toggle_explain' && hud.explainMode) ||
      (action?.name === 'toggle_nodata' && hud.highlightNoData) ||
      (action?.name === 'timeline_toggle_play' && hud.timelinePlaying);

    const icon =
      action?.name === 'toggle_explain' ? (
        <Crosshair className="w-3 h-3 shrink-0" />
      ) : action?.name === 'timeline_toggle_play' ? (
        hud.timelinePlaying ? (
          <Pause className="w-3 h-3 shrink-0" />
        ) : (
          <Play className="w-3 h-3 shrink-0" />
        )
      ) : action?.name === 'reset_filters' ? (
        <RotateCcw className="w-3 h-3 shrink-0" />
      ) : action?.name === 'open_3d' ? (
        <Mountain className="w-3 h-3 shrink-0" />
      ) : action?.name === 'ask_ai' ? (
        <Sparkles className="w-3 h-3 shrink-0" />
      ) : null;

    return (
      <button
        type="button"
        onClick={() => action && hud.dispatch(action)}
        className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium border transition-colors cursor-pointer ${
          isActive
            ? 'bg-teal-500/25 border-teal-400/60 text-teal-200'
            : action?.name === 'open_3d'
            ? 'bg-teal-500/15 border-teal-500/40 text-teal-200 hover:bg-teal-500/25'
            : action?.name === 'ask_ai'
            ? 'bg-sky-500/15 border-sky-500/35 text-sky-200 hover:bg-sky-500/25'
            : 'bg-muted/80 border-border text-foreground hover:bg-secondary'
        }`}
      >
        {icon}
        {childId ? buildChild(childId) : <span>{action?.name || 'Action'}</span>}
      </button>
    );
  }
);

// 19. Slider
const SliderImpl = createBinderlessComponentImplementation(
  { name: 'Slider', schema: baseSchema },
  ({ context }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const label = resolveDynamicString(p.label, hud.dataModel) || 'Value';
    const ll = label.toLowerCase();

    const isTimeline = ll.includes('timeline') || ll.includes('frame');
    const isMaskBelow = ll.includes('below') || ll.includes('min mask');
    const isMaskAbove = ll.includes('above') || ll.includes('max mask');
    const isStretchMin = ll.includes('stretch') && ll.includes('min');
    const isStretchMax = ll.includes('stretch') && ll.includes('max');

    if ((isStretchMin || isStretchMax) && (hud.dataModel?.raster?.is_categorical || hud.dataModel?.raster?.is_rgb)) {
      return null;
    }

    const liveMin = Number(hud.dataModel?.raster?.min);
    const liveMax = Number(hud.dataModel?.raster?.max);
    const useLiveRange =
      (isMaskBelow || isMaskAbove || isStretchMin || isStretchMax) &&
      Number.isFinite(liveMin) &&
      Number.isFinite(liveMax) &&
      liveMax > liveMin;

    const min = useLiveRange ? liveMin : Number.isFinite(Number(p.min)) ? Number(p.min) : 0;
    const max = useLiveRange ? liveMax : Number.isFinite(Number(p.max)) ? Number(p.max) : 100;

    const currentVal = isTimeline
      ? hud.timelineIndex
      : isMaskBelow
      ? hud.maskRange.min ?? min
      : isMaskAbove
      ? hud.maskRange.max ?? max
      : isStretchMin
      ? hud.rasterStretch.vmin ?? Number(p.value ?? min)
      : isStretchMax
      ? hud.rasterStretch.vmax ?? Number(p.value ?? max)
      : Number(p.value ?? min);

    const step = isTimeline ? 1 : (max - min) / 100 || 0.01;

    const handleChange = (v: number) => {
      if (isTimeline) hud.dispatch({ name: 'timeline_seek', context: { index: Math.round(v) } });
      else if (isMaskBelow) hud.dispatch({ name: 'set_mask_below', context: { value: v } });
      else if (isMaskAbove) hud.dispatch({ name: 'set_mask_above', context: { value: v } });
      else if (isStretchMin) hud.dispatch({ name: 'set_stretch_min', context: { value: v } });
      else if (isStretchMax) hud.dispatch({ name: 'set_stretch_max', context: { value: v } });
    };

    const timelineLabels: string[] = hud.dataModel?.timeline?.labels || [];
    const readout = isTimeline
      ? timelineLabels[Math.round(currentVal)] || `#${Math.round(currentVal) + 1}`
      : Number(currentVal).toFixed(Math.abs(max - min) > 50 ? 1 : 3);

    return (
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between text-[10px]">
          <span className="text-muted-foreground">{label}</span>
          <span className="font-mono text-foreground">{readout}</span>
        </div>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={currentVal}
          onChange={(e) => handleChange(Number(e.target.value))}
          className="w-full h-1.5 rounded-lg appearance-none cursor-pointer bg-secondary accent-teal-500"
        />
      </div>
    );
  }
);

// 20. ChoicePicker
const ChoicePickerImpl = createBinderlessComponentImplementation(
  { name: 'ChoicePicker', schema: baseSchema },
  ({ context }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const label = resolveDynamicString(p.label, hud.dataModel) || 'Select';
    const ll = label.toLowerCase();
    const options: Array<{ label: string; value: string }> = Array.isArray(p.options)
      ? p.options.map((o: any) => ({
          label: resolveDynamicString(o.label, hud.dataModel) || String(o.value),
          value: String(o.value),
        }))
      : [];

    const isCmap = ll.includes('palette') || ll.includes('color') || ll.includes('cmap');
    const isBand = ll.includes('band');
    const isSpeed = ll.includes('speed');

    const currentValue = isCmap
      ? hud.activeCmap
      : isBand
      ? String(hud.activeBand)
      : isSpeed
      ? String(hud.timelineSpeedMs)
      : Array.isArray(p.value)
      ? String(p.value[0] ?? '')
      : String(p.value ?? '');

    const onSelect = (val: string) => {
      if (isCmap) hud.dispatch({ name: 'set_cmap', context: { cmap: val } });
      else if (isBand) hud.dispatch({ name: 'set_band', context: { band: Number(val) } });
      else if (isSpeed) hud.dispatch({ name: 'timeline_speed', context: { ms: Number(val) } });
    };

    if (isSpeed) {
      return (
        <div className="inline-flex items-center gap-1 rounded-md bg-muted border border-border p-0.5">
          {options.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => onSelect(opt.value)}
              className={`px-2 py-0.5 rounded-md text-[10px] font-mono cursor-pointer transition-colors ${
                currentValue === opt.value
                  ? 'bg-teal-500/30 text-teal-200'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      );
    }

    return (
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
          <select
            value={currentValue}
            onChange={(e) => onSelect(e.target.value)}
            className="h-7 min-w-[130px] rounded-md bg-secondary border border-border px-2.5 text-[11px] text-foreground focus:outline-none focus:border-teal-500/60 cursor-pointer"
          >
            {options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        {isCmap && COLORMAP_GRADIENTS[currentValue] && (
          <div
            className="h-2 w-full rounded-full border border-border shadow-inner"
            style={{ background: COLORMAP_GRADIENTS[currentValue] }}
          />
        )}
      </div>
    );
  }
);

// Basic catalog fallbacks
const CheckBoxImpl = createBinderlessComponentImplementation(
  { name: 'CheckBox', schema: baseSchema },
  ({ context }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const label = resolveDynamicString(p.label, hud.dataModel);
    return (
      <label className="inline-flex items-center gap-1.5 text-[11px] text-foreground cursor-pointer">
        <input type="checkbox" defaultChecked={Boolean(p.value)} className="accent-teal-500 rounded" />
        <span>{label}</span>
      </label>
    );
  }
);

const TabsImpl = createBinderlessComponentImplementation(
  { name: 'Tabs', schema: baseSchema },
  ({ context, buildChild }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const tabs: Array<{ title: any; child: string }> = Array.isArray(p.tabs) ? p.tabs : [];
    const [idx, setIdx] = useState(0);
    if (!tabs.length) return null;
    return (
      <div className="flex flex-col gap-2">
        <div className="flex gap-1 border-b border-border pb-1">
          {tabs.map((t, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setIdx(i)}
              className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium cursor-pointer ${
                idx === i ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {resolveDynamicString(t.title, hud.dataModel)}
            </button>
          ))}
        </div>
        {tabs[idx]?.child && buildChild(tabs[idx].child)}
      </div>
    );
  }
);

const ListImpl = createBinderlessComponentImplementation(
  { name: 'List', schema: baseSchema },
  ({ context, buildChild }) => {
    const p = getRawProps(context);
    const ids = extractChildIds(p.children);
    return (
      <div className="flex flex-col gap-1.5">
        {ids.map((id) => (
          <React.Fragment key={id}>{buildChild(id)}</React.Fragment>
        ))}
      </div>
    );
  }
);

const TextFieldImpl = createBinderlessComponentImplementation(
  { name: 'TextField', schema: baseSchema },
  ({ context }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const label = resolveDynamicString(p.label, hud.dataModel);
    return (
      <input
        type="text"
        placeholder={label}
        className="w-full h-7 px-2 rounded-md bg-secondary border border-border text-[11px] text-foreground"
      />
    );
  }
);

const IconImpl = createBinderlessComponentImplementation(
  { name: 'Icon', schema: baseSchema },
  () => <Layers className="w-3.5 h-3.5 text-sky-400 shrink-0" />
);

const ImageImpl = createBinderlessComponentImplementation(
  { name: 'Image', schema: baseSchema },
  ({ context }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const url = resolveDynamicString(p.url, hud.dataModel);
    if (!url) return null;
    return <img src={url} alt="" className="w-full rounded-lg border border-border object-cover" />;
  }
);

export const geollmCatalog: Catalog<ReactCatalogComponent> = new Catalog<ReactCatalogComponent>(
  GEOLLM_CATALOG_ID,
  [
    CardImpl,
    ColumnImpl,
    RowImpl,
    GridImpl,
    DividerImpl,
    TextImpl,
    BadgeImpl,
    MetricImpl,
    StatStripImpl,
    DistributionChartImpl,
    TimeSeriesChartImpl,
    MatrixChartImpl,
    ScatterChartImpl,
    BoxPlotChartImpl,
    ProfileChartImpl,
    CumulativeChartImpl,
    OutputFilesTableImpl,
    BarListImpl,
    HistogramImpl,
    SparkChartImpl,
    CalloutImpl,
    ButtonImpl,
    SliderImpl,
    ChoicePickerImpl,
    CheckBoxImpl,
    TabsImpl,
    ListImpl,
    TextFieldImpl,
    IconImpl,
    ImageImpl,
  ]
);
