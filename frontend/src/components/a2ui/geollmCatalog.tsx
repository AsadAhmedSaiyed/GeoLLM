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

function resolvePointer(obj: any, pointer?: string): any {
  if (!pointer || !obj) return undefined;
  const clean = pointer.replace(/^\/+/, '');
  if (!clean) return obj;
  return clean.split('/').reduce((acc, part) => (acc != null ? acc[part] : undefined), obj);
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

const anySchema = z.object({}).passthrough() as any;

// 1. Card (auto-hides incompatible file-type cards like `/classes` on RGB/continuous or `/histogram` on categorical)
const CardImpl = createBinderlessComponentImplementation(
  { name: 'Card', schema: anySchema },
  ({ context, buildChild }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const childId = typeof p.child === 'string' ? p.child : undefined;
    const childIds = childId ? [childId] : extractChildIds(p.children);

    // Inspect descendants in this surface to hide cards whose bound active-file data is empty/inapplicable
    const surfaceComps: { get?: (id: string) => any } | undefined =
      (context as any)?.surfaceComponents || (context as any)?.surface?.componentsModel?.components;
    if (surfaceComps && typeof surfaceComps.get === 'function') {
      const queue = [...childIds];
      const visited = new Set<string>();
      let needsClasses = false;
      let needsHistogram = false;
      let needsVectors = false;
      let isPaletteOnly = false;
      while (queue.length > 0) {
        const cid = queue.shift()!;
        if (visited.has(cid)) continue;
        visited.add(cid);
        const node = surfaceComps.get(cid);
        if (!node) continue;
        const props = (node.properties || {}) as Record<string, any>;
        if (node.type === 'BarList') {
          if (props.dataPath === '/classes') needsClasses = true;
          if (props.dataPath === '/vectors') needsVectors = true;
        } else if (node.type === 'Histogram' && (!props.dataPath || props.dataPath === '/histogram')) {
          needsHistogram = true;
        } else if (node.type === 'ChoicePicker') {
          const lbl = String(props.label || '').toLowerCase();
          if (lbl.includes('palette') || lbl.includes('color')) isPaletteOnly = true;
        }
        if (typeof props.child === 'string') queue.push(props.child);
        for (const subId of extractChildIds(props.children)) queue.push(subId);
      }
      if (needsClasses && (!Array.isArray(hud.dataModel?.classes) || hud.dataModel.classes.length === 0)) {
        return null;
      }
      if (needsHistogram && (!Array.isArray(hud.dataModel?.histogram) || hud.dataModel.histogram.length === 0)) {
        return null;
      }
      if (needsVectors && (!Array.isArray(hud.dataModel?.vectors) || hud.dataModel.vectors.length === 0)) {
        return null;
      }
      if (isPaletteOnly && hud.dataModel?.raster?.is_rgb) {
        return null;
      }
    }

    return (
      <div className="pointer-events-auto shrink-0 flex flex-col rounded-lg bg-card border border-border shadow-2xl p-3 text-foreground">
        {childIds.map((id) => (
          <React.Fragment key={id}>{buildChild(id)}</React.Fragment>
        ))}
      </div>
    );
  }
);

// 2. Column
const ColumnImpl = createBinderlessComponentImplementation(
  { name: 'Column', schema: anySchema },
  ({ context, buildChild }) => {
    const p = getRawProps(context);
    const ids = extractChildIds(p.children);
    return (
      <div className="flex flex-col gap-2 min-w-0">
        {ids.map((id) => (
          <React.Fragment key={id}>{buildChild(id)}</React.Fragment>
        ))}
      </div>
    );
  }
);

// 3. Row
const RowImpl = createBinderlessComponentImplementation(
  { name: 'Row', schema: anySchema },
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
  { name: 'Grid', schema: anySchema },
  ({ context, buildChild }) => {
    const p = getRawProps(context);
    const cols = Math.min(4, Math.max(1, Number(p.columns) || 2));
    const ids = extractChildIds(p.children);
    const surfaceComps = (context as any)?.surfaceComponents as Map<string, any> | undefined;
    const isCardGrid =
      ids.length > 0 &&
      surfaceComps instanceof Map &&
      ids.every((id) => surfaceComps.get(id)?.type === 'Card');
    const gridCls = isCardGrid
      ? 'grid-cols-[repeat(auto-fit,minmax(240px,1fr))]'
      : cols === 1
      ? 'grid-cols-1'
      : cols === 2
      ? 'grid-cols-2'
      : cols === 3
      ? 'grid-cols-3'
      : 'grid-cols-4';
    return (
      <div className={`grid ${gridCls} gap-2 items-start min-w-0`}>
        {ids.map((id) => (
          <React.Fragment key={id}>{buildChild(id)}</React.Fragment>
        ))}
      </div>
    );
  }
);

// 5. Divider
const DividerImpl = createBinderlessComponentImplementation(
  { name: 'Divider', schema: anySchema },
  () => <div className="h-px w-full bg-border my-0.5" />
);

// 6. Text
const TextImpl = createBinderlessComponentImplementation(
  { name: 'Text', schema: anySchema },
  ({ context }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const text = resolveDynamicString(p.text, hud.dataModel);
    const variant = p.variant || 'body';
    if (variant === 'h1' || variant === 'h2' || variant === 'h3' || variant === 'h4') {
      return (
        <div className="text-[12px] font-semibold tracking-tight text-foreground leading-snug break-words">
          {text}
        </div>
      );
    }
    if (variant === 'caption') {
      return (
        <div className="text-[10px] font-mono text-muted-foreground leading-snug">
          {text}
        </div>
      );
    }
    return (
      <div className="text-[11px] text-muted-foreground leading-relaxed">
        {text}
      </div>
    );
  }
);

// 7. Badge
const BadgeImpl = createBinderlessComponentImplementation(
  { name: 'Badge', schema: anySchema },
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
  { name: 'Metric', schema: anySchema },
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
      <div className="rounded-md bg-muted border border-border px-2.5 py-1.5 min-w-0">
        <div className="text-[10px] text-muted-foreground leading-tight break-words">{label}</div>
        <div className={`text-[13px] font-mono font-semibold leading-tight break-words mt-0.5 ${valCls[tone] || valCls.sky}`}>
          {value}
        </div>
        {sub && <div className="text-[9.5px] font-mono text-muted-foreground leading-tight break-words mt-0.5">{sub}</div>}
      </div>
    );
  }
);

// 9. BarList (Interactive for classes & vectors, read-only for transitions/rankings)
const BarListView: React.FC<{ context: ComponentContext }> = ({ context }) => {
  const hud = useGeoHud();
  const p = getRawProps(context);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);

  const rawItems = useMemo(() => {
    if (typeof p.dataPath === 'string') {
      const resolved = resolvePointer(hud.dataModel, p.dataPath);
      if (Array.isArray(resolved)) return resolved;
      // Fallback when LLM passes '/vectors/<Label>' instead of '/vectors'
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

  const autoDatasetTitle =
    typeof p.dataPath === 'string' && p.dataPath.startsWith('/datasets/')
      ? p.dataPath
          .slice('/datasets/'.length)
          .replace(/_/g, ' ')
          .replace(/\b\w/g, (c) => c.toUpperCase())
      : null;

  return (
    <div className="flex flex-col gap-1.5">
      {autoDatasetTitle && (
        <div className="flex items-center justify-between pt-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            {autoDatasetTitle}
          </span>
          <span className="text-[9.5px] font-mono text-muted-foreground">{rawItems.length}</span>
        </div>
      )}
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

          // Every non-vector list follows the ACTIVE colour palette so legend colours match the map
          const barColor = isVector
            ? item?.color || '#38bdf8'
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
                context: {
                  lat: item?.lat,
                  lon: item?.lon,
                  bbox: item?.bbox,
                  label: item?.label,
                },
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
              onMouseLeave={
                isFocus ? () => hud.dispatch({ name: 'hover_feature_clear' }) : undefined
              }
              className={`w-full text-left rounded-md px-2.5 py-1.5 border transition-colors ${
                interactive ? 'cursor-pointer hover:border-sky-400/50' : 'cursor-default'
              } ${
                isClass && isHiddenClass
                  ? 'opacity-40 bg-muted border-border'
                  : isVector && isVectorOn
                  ? 'bg-teal-500/15 border-teal-500/40'
                  : 'bg-muted border-border'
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
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: barColor }}
                  />
                  <span className="truncate text-foreground/95">{String(item?.label || '')}</span>
                </div>
                <span className="font-mono text-[10px] text-muted-foreground shrink-0">
                  {val.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                  {item?.unit ? ` ${item.unit}` : ''}
                </span>
              </div>
              <div className="mt-1 h-1 w-full rounded-full bg-secondary overflow-hidden">
                <div
                  className="h-full rounded-full transition-all"
                  style={{ width: `${pctWidth}%`, backgroundColor: barColor }}
                />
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
  { name: 'BarList', schema: anySchema },
  ({ context }) => <BarListView context={context} />
);

// 10. Histogram
const HistogramImpl = createBinderlessComponentImplementation(
  { name: 'Histogram', schema: anySchema },
  ({ context }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const dataPath = typeof p.dataPath === 'string' ? p.dataPath : '/histogram';
    const bins: Array<{ label: string; min: number; max: number; pct: number; norm?: number }> =
      resolvePointer(hud.dataModel, dataPath) || [];
    const unit = resolveDynamicString(p.unit, hud.dataModel);

    if (!Array.isArray(bins) || bins.length === 0) {
      return <div className="text-[10.5px] text-muted-foreground italic">No distribution bins</div>;
    }

    const maxPct = Math.max(1e-6, ...bins.map((b) => Number(b.pct) || 0));
    const maskMin = hud.maskRange.min;
    const maskMax = hud.maskRange.max;

    return (
      <div className="rounded-md bg-muted border border-border p-2">
        <div className="flex items-end gap-1 h-[54px]">
          {bins.map((b, i) => {
            const h = Math.max(6, Math.round(((Number(b.pct) || 0) / maxPct) * 100));
            const dimmed =
              (maskMin !== undefined && b.max < maskMin) ||
              (maskMax !== undefined && b.min > maskMax);
            const barHex = sampleColormapHex(hud.activeCmap || 'viridis', i, Math.max(1, bins.length));
            return (
              <div
                key={i}
                title={`${b.min}–${b.max} ${unit} (${b.pct}%)`}
                className={`flex-1 rounded-t-sm transition-all ${
                  dimmed ? 'bg-secondary opacity-30' : 'opacity-90 hover:opacity-100'
                }`}
                style={{
                  height: `${h}%`,
                  backgroundColor: dimmed ? undefined : barHex,
                }}
              />
            );
          })}
        </div>
        <div className="flex justify-between text-[9.5px] font-mono text-muted-foreground mt-1">
          <span>{bins[0]?.label}</span>
          <span>{bins[Math.floor(bins.length / 2)]?.label}</span>
          <span>
            {bins[bins.length - 1]?.label} {unit}
          </span>
        </div>
        {(maskMin !== undefined || maskMax !== undefined) && hud.filteredStats && (
          <div className="mt-1.5 pt-1.5 border-t border-border flex items-center justify-between text-[10px] font-mono text-teal-300">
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
  }
);

// 11. SparkChart (Time-Series / Spectral / Profile SVG Chart)
const SparkChartImpl = createBinderlessComponentImplementation(
  { name: 'SparkChart', schema: anySchema },
  ({ context }) => {
    const hud = useGeoHud();
    const p = getRawProps(context);
    const title = resolveDynamicString(p.title, hud.dataModel);
    const bindTimeline = Boolean(p.bindTimeline);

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

    if (values.length < 2) {
      return <div className="text-[10.5px] text-muted-foreground italic">Insufficient series points</div>;
    }

    const w = 280;
    const h = 56;
    const padX = 6;
    const padY = 6;
    const minV = Math.min(...values);
    const maxV = Math.max(...values);
    const span = maxV - minV || 1;

    const pts = values.map((v, i) => {
      const x = padX + (i / (values.length - 1)) * (w - padX * 2);
      const y = h - padY - ((v - minV) / span) * (h - padY * 2);
      return { x, y, v, label: labels[i] || `${i + 1}` };
    });

    const lineD = pts.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
    const areaD = `${lineD} L${pts[pts.length - 1].x.toFixed(1)},${h - padY} L${pts[0].x.toFixed(1)},${h - padY} Z`;
    const activeIdx = bindTimeline ? Math.min(pts.length - 1, Math.max(0, hud.timelineIndex)) : pts.length - 1;
    const activePt = pts[activeIdx];

    return (
      <div className="rounded-md bg-muted border border-border p-2">
        <div className="flex items-center justify-between text-[10px] font-mono mb-1">
          <span className="text-muted-foreground truncate">{title || 'Series'}</span>
          <span className="text-teal-300 font-semibold">
            {activePt.label}: {activePt.v.toFixed(2)} {unit}
          </span>
        </div>
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[56px] overflow-visible">
          <path d={areaD} fill="rgba(45, 212, 191, 0.14)" />
          <path d={lineD} fill="none" stroke="#2dd4bf" strokeWidth="1.75" />
          {pts.map((pt, i) => (
            <circle
              key={i}
              cx={pt.x}
              cy={pt.y}
              r={i === activeIdx ? 4 : 2.2}
              fill={i === activeIdx ? '#38bdf8' : '#2dd4bf'}
              className="cursor-pointer"
              onClick={
                bindTimeline
                  ? () => hud.dispatch({ name: 'timeline_seek', context: { index: i } })
                  : () =>
                      hud.dispatch({
                        name: 'select_chart_date',
                        context: { label: pt.label, value: pt.v, index: i },
                      })
              }
            />
          ))}
        </svg>
        <div className="flex justify-between text-[9.5px] font-mono text-muted-foreground mt-0.5">
          <span>{labels[0] || ''}</span>
          <span>{labels[labels.length - 1] || ''}</span>
        </div>
      </div>
    );
  }
);

// 12. Callout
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
      ? 'bg-muted border-amber-500/40 text-amber-200'
      : tone === 'neutral'
      ? 'bg-muted border-border text-muted-foreground'
      : 'bg-muted border-sky-500/40 text-sky-200';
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
  { name: 'Callout', schema: anySchema },
  ({ context }) => <CalloutView context={context} />
);

// 13. Button
const ButtonImpl = createBinderlessComponentImplementation(
  { name: 'Button', schema: anySchema },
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
            : 'bg-muted border-border text-foreground hover:bg-secondary'
        }`}
      >
        {icon}
        {childId ? buildChild(childId) : <span>{action?.name || 'Action'}</span>}
      </button>
    );
  }
);

// 14. Slider (Auto-wires to Hide Below/Above, Stretch Min/Max, Timeline Frame)
const SliderImpl = createBinderlessComponentImplementation(
  { name: 'Slider', schema: anySchema },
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

    // Dynamically track the active raster's live min/max when switching `.tif` files!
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
      if (isTimeline) {
        hud.dispatch({ name: 'timeline_seek', context: { index: Math.round(v) } });
      } else if (isMaskBelow) {
        hud.dispatch({ name: 'set_mask_below', context: { value: v } });
      } else if (isMaskAbove) {
        hud.dispatch({ name: 'set_mask_above', context: { value: v } });
      } else if (isStretchMin) {
        hud.dispatch({ name: 'set_stretch_min', context: { value: v } });
      } else if (isStretchMax) {
        hud.dispatch({ name: 'set_stretch_max', context: { value: v } });
      }
    };

    const timelineLabels: string[] = hud.dataModel?.timeline?.labels || [];
    const readout = isTimeline
      ? timelineLabels[Math.round(currentVal)] || `#${Math.round(currentVal) + 1}`
      : Number(currentVal).toFixed(Math.abs(max - min) > 50 ? 1 : 3);

    return (
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between text-[10.5px]">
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

// 15. ChoicePicker (Auto-wires to Color Palette, Band, Timeline Speed)
const ChoicePickerImpl = createBinderlessComponentImplementation(
  { name: 'ChoicePicker', schema: anySchema },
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

// 16–21. Basic catalog fallbacks (CheckBox, Tabs, List, TextField, Icon, Image)
const CheckBoxImpl = createBinderlessComponentImplementation(
  { name: 'CheckBox', schema: anySchema },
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
  { name: 'Tabs', schema: anySchema },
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
  { name: 'List', schema: anySchema },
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
  { name: 'TextField', schema: anySchema },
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
  { name: 'Icon', schema: anySchema },
  () => <Layers className="w-3.5 h-3.5 text-sky-400 shrink-0" />
);

const ImageImpl = createBinderlessComponentImplementation(
  { name: 'Image', schema: anySchema },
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
