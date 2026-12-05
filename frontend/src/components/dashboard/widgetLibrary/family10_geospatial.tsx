import React, { useMemo } from 'react';
import { EChartBox } from '@/components/a2ui/EChartBox';
import { ToolWorkbenchView, getPalette } from '../ScientificWidgets';
import { BentoWidgetShell } from './BentoWidgetShell';
import { BentoWidgetProps, WidgetRenderer } from './types';
import { extractRankedItems, extractSeries, fmtNum, useLiveActiveFileStats } from './dataExtractors';

export const ElevationTransectAreaView: React.FC<BentoWidgetProps> = (props) => {
  const ser = extractSeries(props.data);
  const palette = getPalette(props.domainTheme);

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: ser.labels, name: ser.xLabel || 'West → East', nameLocation: 'middle' },
    yAxis: { type: 'value', name: ser.unit, scale: true },
    series: [{
      type: 'line',
      smooth: true,
      symbolSize: 4,
      data: ser.values,
      lineStyle: { width: 2.2, color: palette.primary },
      areaStyle: { color: palette.primary, opacity: 0.25 },
      markPoint: { symbolSize: 28, data: [{ type: 'max', name: 'Peak' }, { type: 'min', name: 'Low' }] },
    }],
  }), [ser, palette.primary]);

  return (
    <BentoWidgetShell {...props} widgetType="ElevationTransectArea">
      {ser.values.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No transect</div>}
    </BentoWidgetShell>
  );
};

export const HypsometricCurveView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  let remaining = 100;
  const xArea: string[] = [];
  const yElev: number[] = [];
  for (const b of [...stats.bins].reverse()) {
    xArea.push(`${Math.max(0, Math.round(remaining))}%`);
    yElev.push(Number(b.mid.toFixed(3)));
    remaining -= b.pct;
  }

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: xArea, name: 'Cumulative Area ≥ Value (%)', nameLocation: 'middle' },
    yAxis: { type: 'value', name: stats.unit || 'Value', scale: true },
    series: [{
      type: 'line',
      smooth: true,
      showSymbol: false,
      data: yElev,
      lineStyle: { width: 2.2, color: palette.secondary },
      areaStyle: { color: palette.secondary, opacity: 0.2 },
    }],
  }), [xArea, yElev, stats.unit, palette.secondary]);

  return (
    <BentoWidgetShell {...props} widgetType="HypsometricCurve" badgeText={stats.unit || undefined}>
      {yElev.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No hypsometric bins</div>}
    </BentoWidgetShell>
  );
};

export const SpatialBoundsCardView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const b = stats.boundsWgs84;
  const center = b ? `${((b[1] + b[3]) / 2).toFixed(3)}°, ${((b[0] + b[2]) / 2).toFixed(3)}°` : '—';

  return (
    <BentoWidgetShell {...props} widgetType="SpatialBoundsCard" badgeText={stats.crs}>
      <div className="flex flex-col justify-between h-full py-0.5 text-[9px] font-mono">
        <div className="flex justify-between text-muted-foreground">
          <span>W {b ? b[0].toFixed(3) : '—'}</span>
          <span>N {b ? b[3].toFixed(3) : '—'}</span>
        </div>
        <div className="text-center font-bold text-xs text-sky-400">{center}</div>
        <div className="flex justify-between text-muted-foreground">
          <span>S {b ? b[1].toFixed(3) : '—'}</span>
          <span>E {b ? b[2].toFixed(3) : '—'}</span>
        </div>
      </div>
    </BentoWidgetShell>
  );
};

export const QuadrantHeatmap2x2View: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const cats: string[] = Array.isArray(props.data?.categories) ? props.data.categories : ['NW', 'NE', 'SW', 'SE'];
  const boxes: number[][] = Array.isArray(props.data?.boxes) ? props.data.boxes : [];
  const valMap: Record<string, number> = {};
  cats.forEach((c, idx) => {
    valMap[c.toUpperCase()] = Number(boxes[idx]?.[2] ?? 0);
  });
  const vals = Object.values(valMap);
  const maxV = Math.max(...vals, 1);

  return (
    <BentoWidgetShell {...props} widgetType="QuadrantHeatmap2x2" badgeText={props.data?.unit || stats.unit || undefined}>
      <div className="grid grid-cols-2 grid-rows-2 gap-1.5 h-full">
        {['NW', 'NE', 'SW', 'SE'].map((q) => {
          const v = valMap[q];
          const alpha = v !== undefined ? Math.max(0.18, Math.min(0.65, (v / maxV) * 0.65)) : 0.12;
          return (
            <div
              key={q}
              style={{ backgroundColor: `${palette.primary}${Math.round(alpha * 255).toString(16).padStart(2, '0')}` }}
              className="rounded-lg border border-border px-2 py-1 flex flex-col justify-center items-center text-center"
            >
              <span className="text-[8.5px] font-mono text-foreground/80">{q}</span>
              <span className="text-xs font-bold font-mono text-foreground">{v !== undefined ? fmtNum(v, 1) : '—'}</span>
            </div>
          );
        })}
      </div>
    </BentoWidgetShell>
  );
};

export const MultiLayerCatalogCardView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const items = extractRankedItems(props.data, stats);

  return (
    <BentoWidgetShell {...props} widgetType="MultiLayerCatalogCard" badgeText={`${stats.siblingRasters.length || items.length} layers`}>
      <div className="flex flex-col justify-between gap-1 h-full overflow-hidden text-[9px] font-mono">
        {items.slice(0, 6).map((it, idx) => (
          <div key={idx} className="flex items-center justify-between gap-1.5 border-b border-border/40 pb-0.5">
            <span className="truncate text-foreground">{it.label}</span>
            <span className="text-teal-400 font-semibold shrink-0">{fmtNum(it.value, 1)}{it.unit}</span>
          </div>
        ))}
      </div>
    </BentoWidgetShell>
  );
};

export const NoDataMaskTileView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  return (
    <BentoWidgetShell {...props} widgetType="NoDataMaskTile">
      <div className="flex flex-col justify-between h-full py-0.5">
        <span className="text-[9px] font-mono text-muted-foreground">Signal vs. Masked</span>
        <div className="text-xl font-bold font-mono text-emerald-400">{stats.validPct.toFixed(1)}%</div>
        <span className="text-[8.5px] font-mono text-muted-foreground">NoData: {stats.nodataPct.toFixed(1)}%</span>
      </div>
    </BentoWidgetShell>
  );
};

export const PixelFootprintCardView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const areaKm2 =
    stats.dimensions && stats.pixelSizeM
      ? ((stats.dimensions[0] * stats.dimensions[1] * stats.pixelSizeM * stats.pixelSizeM) / 1e6).toFixed(1)
      : null;

  return (
    <BentoWidgetShell {...props} widgetType="PixelFootprintCard">
      <div className="flex flex-col justify-between h-full py-0.5">
        <span className="text-[9px] font-mono text-muted-foreground">Ground Footprint</span>
        <div className="text-lg font-bold font-mono text-sky-400">
          {areaKm2 ? `${areaKm2} km²` : (stats.pixelSizeM ? `${stats.pixelSizeM} m px` : 'Raster')}
        </div>
        <span className="text-[8.5px] font-mono text-muted-foreground truncate">
          {stats.dimensions ? `${stats.dimensions[0]}×${stats.dimensions[1]} px` : stats.crs}
        </span>
      </div>
    </BentoWidgetShell>
  );
};

export const ThresholdSplitPreviewView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const med = stats.median ?? stats.mean ?? 0;
  const labels = stats.bins.map((b) => b.label);

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: labels },
    yAxis: { type: 'value', name: '%' },
    series: [{
      type: 'bar',
      data: stats.bins.map((b) => ({
        value: b.pct,
        itemStyle: { color: b.mid >= med ? palette.tertiary : palette.primary, opacity: 0.8 },
      })),
    }],
  }), [labels, stats.bins, med, palette]);

  return (
    <BentoWidgetShell {...props} widgetType="ThresholdSplitPreview" badgeText={`Cutoff ${fmtNum(med)}`}>
      {stats.bins.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No bins</div>}
    </BentoWidgetShell>
  );
};

export const ScientificTakeawayCardView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const ranked = extractRankedItems(props.data, stats);
  const top = ranked[0];

  let summary = '';
  if (props.data && !Array.isArray(props.data) && typeof props.data?.interpretation === 'string' && props.data.interpretation.trim()) {
    summary = props.data.interpretation;
  } else if (top) {
    summary = `${stats.fileName}: dominant share is ${top.label} (${top.value.toFixed(1)}%). Mean ${fmtNum(stats.mean)} ${stats.unit} across ${stats.validPct.toFixed(0)}% valid coverage.`;
  } else {
    summary = `${stats.title} ranges ${fmtNum(stats.min)}–${fmtNum(stats.max)} ${stats.unit} (median ${fmtNum(stats.median)} ${stats.unit}).`.trim();
  }

  return (
    <BentoWidgetShell {...props} widgetType="ScientificTakeawayCard" badgeText={top ? `${top.value.toFixed(1)}% top` : undefined}>
      <div className="flex flex-col justify-between gap-1 h-full px-0.5 py-0.5">
        <p className="text-[10.5px] leading-snug text-foreground line-clamp-3">{summary}</p>
        <div className="flex items-center justify-between text-[8.5px] font-mono text-muted-foreground border-t border-border pt-1">
          <span>{stats.pixelSizeM ? `${stats.pixelSizeM} m grid` : stats.crs}</span>
          <span>{stats.validPct.toFixed(1)}% valid</span>
        </div>
      </div>
    </BentoWidgetShell>
  );
};

export const GEOSPATIAL_WIDGETS: Record<string, WidgetRenderer> = {
  ToolWorkbench: ToolWorkbenchView as WidgetRenderer,
  ElevationTransectArea: ElevationTransectAreaView,
  HypsometricCurve: HypsometricCurveView,
  SpatialBoundsCard: SpatialBoundsCardView,
  QuadrantHeatmap2x2: QuadrantHeatmap2x2View,
  MultiLayerCatalogCard: MultiLayerCatalogCardView,
  NoDataMaskTile: NoDataMaskTileView,
  PixelFootprintCard: PixelFootprintCardView,
  ThresholdSplitPreview: ThresholdSplitPreviewView,
  ScientificTakeawayCard: ScientificTakeawayCardView,
};
