import { useDashboardStore } from '@/stores/useDashboardStore';

export interface ActiveFileStats {
  title: string;
  fileName: string;
  unit: string;
  isCategorical: boolean;
  crs: string;
  boundsWgs84: [number, number, number, number] | null;
  dimensions: [number, number] | null;
  pixelSizeM: number | null;
  bandCount: number;
  min: number | null;
  max: number | null;
  mean: number | null;
  median: number | null;
  std: number | null;
  iqr: number | null;
  p2: number | null;
  p98: number | null;
  skewness: number | null;
  validPct: number;
  nodataPct: number;
  kpis: Array<{ label: string; value: string; sub?: string; unit?: string }>;
  classes: Array<{ id?: number; label: string; value: number; area_km2?: number; color?: string }>;
  bins: Array<{ label: string; min: number; max: number; mid: number; count: number; pct: number; norm: number }>;
  kdeX: number[];
  kdeY: number[];
  cdfLabels: string[];
  cdfValues: number[];
  siblingRasters: any[];
}

export function fmtNum(v: any, decimals = 2): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs >= 10000) return Math.round(v).toLocaleString();
  if (abs >= 100) return v.toFixed(1);
  if (abs < 0.01 && abs > 0) return v.toExponential(1);
  return v.toFixed(decimals);
}

export function useLiveActiveFileStats(propData?: any): ActiveFileStats {
  const activeTaskId = useDashboardStore((s) => s.currentTaskId || 'task_1');
  const dm = useDashboardStore((s) => s.byTaskId[activeTaskId]?.dataModel);
  const af = (dm?.active_file || {}) as Record<string, any>;
  const siblings = Array.isArray(dm?.task?.sibling_rasters) ? dm.task.sibling_rasters : [];

  const src = propData && typeof propData === 'object' && !Array.isArray(propData) ? propData : {};
  const dist = src.distribution || af.distribution || {};
  const summary = dist.summary || {};
  const cdfObj = src.cdf || af.cdf || {};
  const rawClasses = Array.isArray(src.classes)
    ? src.classes
    : Array.isArray(af.classes)
    ? af.classes
    : [];
  const rawBins = Array.isArray(dist.bins)
    ? dist.bins
    : Array.isArray(src.histogram)
    ? src.histogram
    : Array.isArray(af.histogram)
    ? af.histogram
    : [];
  const rawKpis = Array.isArray(propData)
    ? propData
    : Array.isArray(af.kpis)
    ? af.kpis
    : [];

  const numOrNull = (val: any): number | null =>
    typeof val === 'number' && Number.isFinite(val) ? val : null;

  const min = numOrNull(summary.min ?? src.min ?? af.min);
  const max = numOrNull(summary.max ?? src.max ?? af.max);
  const mean = numOrNull(summary.mean ?? src.mean ?? af.mean);
  const median = numOrNull(summary.median ?? src.median ?? af.median);
  const std = numOrNull(summary.std ?? src.std ?? af.std);
  const iqr = numOrNull(summary.iqr ?? src.iqr ?? af.iqr);
  const p2 = numOrNull(summary.p02 ?? src.p2 ?? af.p2 ?? min);
  const p98 = numOrNull(summary.p98 ?? src.p98 ?? af.p98 ?? max);
  const skewness = numOrNull(summary.skewness ?? src.skewness ?? af.skewness);
  const validPct = Number(af.valid_pct ?? 100);
  const nodataPct = Number(af.nodata_pct ?? Math.max(0, 100 - validPct));

  return {
    title: String(src.title || af.title || 'Active Layer'),
    fileName: String(af.file_name || src.file_name || 'raster.tif'),
    unit: String(src.unit ?? af.unit ?? ''),
    isCategorical: Boolean(src.is_categorical ?? af.is_categorical),
    crs: String(af.crs || 'EPSG:4326'),
    boundsWgs84:
      Array.isArray(af.bounds_wgs84) && af.bounds_wgs84.length === 4
        ? (af.bounds_wgs84 as [number, number, number, number])
        : null,
    dimensions:
      Array.isArray(af.dimensions) && af.dimensions.length === 2
        ? (af.dimensions as [number, number])
        : null,
    pixelSizeM: numOrNull(af.pixel_size_m),
    bandCount: Number(af.band_count || 1),
    min,
    max,
    mean,
    median,
    std,
    iqr,
    p2,
    p98,
    skewness,
    validPct,
    nodataPct,
    kpis: rawKpis,
    classes: rawClasses.map((c: any) => ({
      id: c.id,
      label: String(c.label ?? `Class ${c.id ?? ''}`),
      value: Number(c.value ?? c.pct ?? 0),
      area_km2: typeof c.area_km2 === 'number' ? c.area_km2 : undefined,
      color: c.color,
    })),
    bins: rawBins.map((b: any) => ({
      label: String(b.label ?? b.mid ?? ''),
      min: Number(b.min ?? b.x0 ?? b.mid ?? 0),
      max: Number(b.max ?? b.x1 ?? b.mid ?? 0),
      mid: Number(b.mid ?? 0),
      count: Number(b.count ?? 0),
      pct: Number(b.pct ?? 0),
      norm: Number(b.norm ?? 0),
    })),
    kdeX: Array.isArray(dist?.kde?.x) ? dist.kde.x.map(Number) : [],
    kdeY: Array.isArray(dist?.kde?.y) ? dist.kde.y.map(Number) : [],
    cdfLabels: Array.isArray(cdfObj.labels) ? cdfObj.labels.map(String) : [],
    cdfValues: Array.isArray(cdfObj.values) ? cdfObj.values.map(Number) : [],
    siblingRasters: siblings,
  };
}

export function extractRankedItems(
  data: any,
  stats: ActiveFileStats
): Array<{ label: string; value: number; unit: string; color?: string }> {
  if (Array.isArray(data)) {
    return data.slice(0, 10).map((it: any) => ({
      label: String(it.label ?? it.name ?? 'Item'),
      value: Number(it.value ?? it.pct ?? 0),
      unit: String(it.unit ?? '%'),
      color: it.color,
    }));
  }
  if (Array.isArray(data?.classes) && data.classes.length > 0) {
    return data.classes.slice(0, 10).map((c: any) => ({
      label: String(c.label ?? `Class ${c.id ?? ''}`),
      value: Number(c.value ?? c.pct ?? 0),
      unit: '%',
      color: c.color,
    }));
  }
  if (Array.isArray(stats.classes) && stats.classes.length > 0) {
    return stats.classes.slice(0, 10).map((c) => ({
      label: c.label,
      value: c.value,
      unit: '%',
      color: c.color,
    }));
  }
  if (stats.bins.length > 0) {
    return [...stats.bins]
      .sort((a, b) => b.pct - a.pct)
      .slice(0, 8)
      .map((b) => ({
        label: `${fmtNum(b.min, 2)}–${fmtNum(b.max, 2)} ${stats.unit}`.trim(),
        value: Number(b.pct.toFixed(2)),
        unit: '%',
      }));
  }
  return [];
}

export function extractSeries(data: any): {
  labels: string[];
  values: number[];
  barValues: number[];
  lineValues: number[];
  unit: string;
  xLabel: string;
} {
  if (Array.isArray(data?.frames) && data.frames.length > 0) {
    return {
      labels: data.frames.map((f: any, i: number) =>
        String(f.date || f.year || `T${i + 1}`).slice(0, 10)
      ),
      values: data.frames.map((f: any) => Number(f.value ?? 0)),
      barValues: data.frames.map((f: any) => Number(f.value ?? 0)),
      lineValues: data.frames.map((f: any) => Number(f.value ?? 0)),
      unit: String(data?.unit || ''),
      xLabel: 'Observation Date',
    };
  }
  const labels = Array.isArray(data?.labels) ? data.labels.map(String) : [];
  const vals = Array.isArray(data?.values)
    ? data.values.map(Number)
    : Array.isArray(data?.bar_values)
    ? data.bar_values.map(Number)
    : [];
  const bars = Array.isArray(data?.bar_values) ? data.bar_values.map(Number) : vals;
  const lines = Array.isArray(data?.line_values) ? data.line_values.map(Number) : vals;
  return {
    labels,
    values: vals,
    barValues: bars,
    lineValues: lines,
    unit: String(data?.unit || data?.line_unit || data?.bar_unit || ''),
    xLabel: String(data?.x_label || 'Sequence'),
  };
}
