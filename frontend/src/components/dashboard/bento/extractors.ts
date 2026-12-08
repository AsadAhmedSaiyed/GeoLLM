import { taskModeKey, useDashboardStore } from '@/stores/useDashboardStore';

export interface ActiveFileMetrics {
  fileName: string;
  unit: string;
  crs: string;
  isCategorical: boolean;
  classCount: number;
  min: number | null;
  max: number | null;
  mean: number | null;
  median: number | null;
  std: number | null;
  iqr: number | null;
  skewness: number | null;
  p02: number | null;
  p10: number | null;
  p25: number | null;
  p50: number | null;
  p75: number | null;
  p90: number | null;
  p98: number | null;
  validPct: number;
  nodataPct: number;
  dimensionsLabel: string;
  resolutionLabel: string;
  boundsWgs84: [number, number, number, number] | null;
  kpis: Array<{ label: string; value: string; sub?: string; unit?: string }>;
  siblingRasters: any[];
}

export function fmtVal(v: unknown, decimals = 2): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs >= 10000) return Math.round(v).toLocaleString();
  if (abs >= 100) return v.toFixed(1);
  if (abs > 0 && abs < 0.01) return v.toExponential(1);
  return v.toFixed(decimals);
}

function asNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function shortUnit(raw?: string): string {
  const u = String(raw || '').trim();
  if (!u || u.toLowerCase() === 'unit' || u.toLowerCase() === 'units') return '';
  if (u.length <= 8) return u;
  const first = u.split(/\s+/)[0].toLowerCase();
  if (first.startsWith('met')) return 'm';
  if (first.startsWith('kilom')) return 'km';
  if (first.startsWith('perc')) return '%';
  return u.slice(0, 8);
}

/**
 * Live active-file + workspace statistics reader subscribed to the current `(taskId, layoutMode)` key.
 */
export function useLiveBentoMetrics(propData?: any): ActiveFileMetrics {
  const activeTaskId = useDashboardStore((s) => s.currentTaskId || 'task_1');
  const layoutMode = useDashboardStore((s) => s.layoutMode);
  const dm = useDashboardStore((s) => s.byTaskId[taskModeKey(activeTaskId, layoutMode)]?.dataModel);

  const af = (dm?.active_file || {}) as Record<string, any>;
  const src = propData && typeof propData === 'object' && !Array.isArray(propData) ? propData : {};
  const dist = src.distribution || af.distribution || {};
  const summary = dist.summary || {};

  const kpis = Array.isArray(af.kpis) ? af.kpis : Array.isArray(propData) ? propData : [];
  const resKpi = kpis.find((k: any) => String(k?.label || '').toLowerCase().includes('resolution'));

  const validPct = asNum(af.valid_pct) ?? Math.max(0, 100 - (asNum(af.nodata_pct) ?? 0));
  const nodataPct = asNum(af.nodata_pct) ?? Math.max(0, 100 - validPct);

  const mean = asNum(af.mean) ?? asNum(summary.mean);
  const median = asNum(af.median) ?? asNum(summary.median) ?? asNum(summary.p50);
  const min = asNum(af.min) ?? asNum(summary.min);
  const max = asNum(af.max) ?? asNum(summary.max);
  const std = asNum(af.std) ?? asNum(summary.std);
  const p25 = asNum(summary.p25);
  const p75 = asNum(summary.p75);
  const iqr = asNum(af.iqr) ?? (p25 !== null && p75 !== null ? p75 - p25 : null);

  return {
    fileName: String(af.file_name || af.title || 'Active Layer'),
    unit: shortUnit(src.unit || af.unit || ''),
    crs: String(af.crs || 'EPSG:4326'),
    isCategorical: Boolean(af.is_categorical),
    classCount: Array.isArray(af.classes) ? af.classes.length : Array.isArray(af.ranked_breakdown) ? af.ranked_breakdown.length : 0,
    min,
    max,
    mean,
    median,
    std,
    iqr,
    skewness: asNum(af.skewness) ?? asNum(summary.skewness),
    p02: asNum(af.p2) ?? asNum(summary.p2) ?? min,
    p10: asNum(summary.p10) ?? p25 ?? min,
    p25,
    p50: asNum(summary.p50) ?? median,
    p75,
    p90: asNum(summary.p90) ?? p75 ?? max,
    p98: asNum(af.p98) ?? asNum(summary.p98) ?? max,
    validPct,
    nodataPct,
    dimensionsLabel: String(
      resKpi?.sub || (Array.isArray(af.dimensions) ? `${af.dimensions[0]}x${af.dimensions[1]}` : 'Grid')
    ),
    resolutionLabel: String(
      resKpi?.value || (typeof af.pixel_size_m === 'number' ? `${fmtVal(af.pixel_size_m, 1)} m` : '—')
    ),
    boundsWgs84: Array.isArray(af.bounds_wgs84) && af.bounds_wgs84.length >= 4
      ? [Number(af.bounds_wgs84[0]), Number(af.bounds_wgs84[1]), Number(af.bounds_wgs84[2]), Number(af.bounds_wgs84[3])]
      : null,
    kpis,
    siblingRasters: Array.isArray(dm?.task?.sibling_rasters) ? dm.task.sibling_rasters : [],
  };
}

export interface BinDatum {
  label: string;
  center: number;
  count: number;
  pct: number;
  kde: number;
  cumPct: number;
}

export function extractBins(propData?: any, dm?: Record<string, any> | null): BinDatum[] {
  const af = (dm?.active_file || {}) as Record<string, any>;
  const dist = propData?.distribution || propData || af.distribution || {};
  const rawBins: any[] = Array.isArray(dist?.bins)
    ? dist.bins
    : Array.isArray(af.histogram)
    ? af.histogram
    : [];

  if (rawBins.length > 0) {
    const total = rawBins.reduce((acc, b) => acc + Number(b?.count || b?.pct || 0), 0) || 1;
    let running = 0;
    return rawBins.map((b, i) => {
      const val = Number(b?.pct ?? b?.count ?? 0);
      const pct = b?.pct !== undefined ? Number(b.pct) : (Number(b?.count || 0) / total) * 100;
      running = Math.min(100, running + pct);
      const center = Number(b?.center ?? b?.mid ?? b?.x ?? i);
      return {
        label: String(b?.label ?? fmtVal(center, 1)),
        center,
        count: Number(b?.count ?? val),
        pct,
        kde: Number(b?.kde ?? b?.density ?? pct),
        cumPct: Number(b?.cum_pct ?? b?.cdf ?? running),
      };
    });
  }

  // Fallback to combo_dist_cdf structure
  const combo = propData?.labels && (propData?.counts || propData?.bar_values) ? propData : af.combo_dist_cdf;
  if (combo && Array.isArray(combo.labels)) {
    const counts: number[] = combo.counts || combo.bar_values || [];
    const cdf: number[] = combo.cdf || combo.line_values || [];
    return combo.labels.map((lbl: any, i: number) => ({
      label: String(lbl),
      center: i,
      count: Number(counts[i] ?? 0),
      pct: Number(counts[i] ?? 0),
      kde: Number(counts[i] ?? 0),
      cumPct: Number(cdf[i] ?? 0),
    }));
  }
  return [];
}

export interface CategoryDatum {
  name: string;
  value: number;
  pct: number;
  color?: string;
}

export function extractCategories(propData?: any, dm?: Record<string, any> | null): CategoryDatum[] {
  const af = (dm?.active_file || {}) as Record<string, any>;
  const rawList: any[] = Array.isArray(propData)
    ? propData
    : Array.isArray(propData?.classes)
    ? propData.classes
    : Array.isArray(propData?.items)
    ? propData.items
    : Array.isArray(af.ranked_breakdown) && af.ranked_breakdown.length > 0
    ? af.ranked_breakdown
    : Array.isArray(af.classes)
    ? af.classes
    : [];

  const total = rawList.reduce((acc, item) => acc + Number(item?.pct ?? item?.percent ?? item?.value ?? item?.area_km2 ?? 0), 0) || 1;
  return rawList
    .map((it) => {
      const pct = Number(it?.pct ?? it?.percent ?? ((Number(it?.value ?? it?.area_km2 ?? 0) / total) * 100));
      return {
        name: String(it?.label ?? it?.name ?? it?.class_name ?? 'Class'),
        value: Number(it?.value ?? it?.area_km2 ?? pct),
        pct: Math.max(0, Math.round(pct * 10) / 10),
        color: it?.color ? String(it.color) : undefined,
      };
    })
    .sort((a, b) => b.pct - a.pct);
}

export interface SeriesPoint {
  label: string;
  value: number;
}

export function extractSeries(propData?: any, dm?: Record<string, any> | null): { labels: string[]; values: number[]; unit: string } {
  const af = (dm?.active_file || {}) as Record<string, any>;
  if (propData && Array.isArray(propData.frames) && propData.frames.length > 0) {
    return {
      labels: propData.frames.map((f: any, i: number) => String(f?.label ?? f?.date ?? `T${i + 1}`)),
      values: propData.frames.map((f: any) => Number(f?.mean ?? f?.value ?? 0)),
      unit: shortUnit(propData.unit || ''),
    };
  }
  const src =
    propData && Array.isArray(propData.labels) && Array.isArray(propData.values)
      ? propData
      : af.spatial_profile && Array.isArray(af.spatial_profile.values)
      ? af.spatial_profile
      : null;

  if (src) {
    const vals = (src.values as any[]).map((v) => Number(v ?? 0));
    const labels = Array.isArray(src.labels) && src.labels.length === vals.length
      ? src.labels.map(String)
      : vals.map((_, i) => `${Math.round((i / Math.max(1, vals.length - 1)) * 100)}%`);
    return {
      labels,
      values: vals,
      unit: shortUnit(src.unit || af.unit || ''),
    };
  }
  return { labels: [], values: [], unit: '' };
}

export interface BoxGroupDatum {
  name: string;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  mean?: number;
}

export function useLiveDataModel(): Record<string, any> | null {
  const activeTaskId = useDashboardStore((s) => s.currentTaskId || 'task_1');
  const layoutMode = useDashboardStore((s) => s.layoutMode);
  return useDashboardStore((s) => s.byTaskId[taskModeKey(activeTaskId, layoutMode)]?.dataModel) || null;
}

export function extractScatter(propData?: any, dm?: Record<string, any> | null): {
  points: Array<[number, number]>;
  xLabel: string;
  yLabel: string;
  rSquared: number | null;
  slope: number | null;
  intercept: number | null;
} {
  const af = (dm?.active_file || {}) as Record<string, any>;
  const src = propData && Array.isArray(propData.points) ? propData : af.bivariate_scatter || {};
  const pts: Array<[number, number]> = (src.points || [])
    .filter((p: any) => Array.isArray(p) && p.length >= 2)
    .map((p: any) => [Number(p[0]), Number(p[1])]);
  return {
    points: pts,
    xLabel: String(src.x_label || src.xLabel || 'X'),
    yLabel: String(src.y_label || src.yLabel || 'Y'),
    rSquared: asNum(src.r_squared ?? src.r2),
    slope: asNum(src.slope),
    intercept: asNum(src.intercept),
  };
}

export function extractMatrix(propData?: any, dm?: Record<string, any> | null): {
  rows: string[];
  cols: string[];
  cells: Array<[number, number, number]>;
  unit: string;
} {
  const af = (dm?.active_file || {}) as Record<string, any>;
  const src = propData && Array.isArray(propData.cells) ? propData : af.matrix_view || {};
  return {
    rows: Array.isArray(src.row_labels) ? src.row_labels.map(String) : [],
    cols: Array.isArray(src.col_labels) ? src.col_labels.map(String) : [],
    cells: Array.isArray(src.cells)
      ? src.cells.map((c: any) => [Number(c[0]), Number(c[1]), Number(c[2])])
      : [],
    unit: shortUnit(src.unit || '%'),
  };
}

export function extractFlows(propData?: any, dm?: Record<string, any> | null): {
  links: Array<{ source: string; target: string; value: number }>;
  unit: string;
} {
  const af = (dm?.active_file || {}) as Record<string, any>;
  const src = propData && Array.isArray(propData.links) ? propData : af.sankey_transitions || {};
  return {
    links: Array.isArray(src.links)
      ? src.links.map((lk: any) => ({
          source: String(lk.source || ''),
          target: String(lk.target || ''),
          value: Number(lk.value || 0),
        }))
      : [],
    unit: shortUnit(src.unit || 'km²'),
  };
}

export function extractPolar(propData?: any, dm?: Record<string, any> | null): {
  sectors: string[];
  values: number[];
  unit: string;
} {
  const af = (dm?.active_file || {}) as Record<string, any>;
  const src = propData && Array.isArray(propData.sectors) ? propData : af.polar_rose || {};
  const rawSectors: any[] = Array.isArray(src.sectors) ? src.sectors : [];
  if (rawSectors.length > 0 && typeof rawSectors[0] === 'object') {
    return {
      sectors: rawSectors.map((s) => String(s.direction || s.label || s.name || '')),
      values: rawSectors.map((s) => Number(s.value ?? s.pct ?? s.magnitude ?? 0)),
      unit: shortUnit(src.unit || '%'),
    };
  }
  return {
    sectors: rawSectors.map(String),
    values: Array.isArray(src.values) ? src.values.map(Number) : [],
    unit: shortUnit(src.unit || '%'),
  };
}

export function extractBoxGroups(propData?: any, dm?: Record<string, any> | null): BoxGroupDatum[] {
  const af = (dm?.active_file || {}) as Record<string, any>;
  const src =
    propData && Array.isArray(propData.categories)
      ? propData
      : af.quadrant_breakdown?.categories
      ? af.quadrant_breakdown
      : af.zonal_boxplot?.categories
      ? af.zonal_boxplot
      : null;

  if (!src) return [];
  const cats: string[] = src.categories || [];
  const stats: any[] = src.boxes || src.stats || src.box_data || [];
  const means: any[] = Array.isArray(src.means) ? src.means : [];
  return cats.map((name, i) => {
    const s = stats[i];
    const meanVal = asNum(means[i]);
    if (Array.isArray(s) && s.length >= 5) {
      return {
        name: String(name),
        min: Number(s[0]),
        q1: Number(s[1]),
        median: Number(s[2]),
        q3: Number(s[3]),
        max: Number(s[4]),
        ...(meanVal !== null ? { mean: meanVal } : {}),
      };
    }
    return {
      name: String(name),
      min: Number(s?.min ?? 0),
      q1: Number(s?.q1 ?? s?.p25 ?? 0),
      median: Number(s?.median ?? s?.p50 ?? 0),
      q3: Number(s?.q3 ?? s?.p75 ?? 0),
      max: Number(s?.max ?? 0),
      ...(meanVal !== null ? { mean: meanVal } : {}),
    };
  });
}
