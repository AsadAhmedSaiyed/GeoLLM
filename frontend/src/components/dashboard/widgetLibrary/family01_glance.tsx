import React from 'react';
import { KpiSparkStripView, getPalette } from '../ScientificWidgets';
import { BentoWidgetShell } from './BentoWidgetShell';
import { BentoWidgetProps, WidgetRenderer } from './types';
import { fmtNum, useLiveActiveFileStats, extractRankedItems, extractSeries } from './dataExtractors';

export const MetricTileView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const primary = stats.kpis[0];
  const valStr = primary
    ? primary.value
    : stats.isCategorical && stats.classes[0]
    ? `${stats.classes[0].value.toFixed(1)}%`
    : fmtNum(stats.mean);
  const subStr = primary?.sub || (stats.isCategorical ? stats.classes[0]?.label : stats.unit) || '';

  return (
    <BentoWidgetShell {...props} widgetType="MetricTile">
      <div className="flex flex-col justify-between h-full py-0.5">
        <span className="text-[9px] font-mono text-muted-foreground truncate">
          {primary?.label || (stats.isCategorical ? 'Dominant Class' : 'Mean Value')}
        </span>
        <div
          className="text-xl font-bold font-mono leading-none tracking-tight truncate"
          style={{ color: palette.primary }}
        >
          {valStr}
        </div>
        <span className="text-[9px] font-mono text-foreground/75 truncate">
          {subStr || stats.fileName}
        </span>
      </div>
    </BentoWidgetShell>
  );
};

export const DeltaBadgeView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const ser = extractSeries(props.data);
  let deltaLabel = 'Mean vs. Median';
  let deltaVal = 0;
  let unit = stats.unit;

  if (ser.values.length >= 2) {
    deltaVal = ser.values[ser.values.length - 1] - ser.values[0];
    deltaLabel = `${ser.labels[0]} → ${ser.labels[ser.labels.length - 1]}`;
    unit = ser.unit || stats.unit;
  } else if (stats.mean !== null && stats.median !== null) {
    deltaVal = stats.mean - stats.median;
  } else if (stats.classes.length >= 2) {
    deltaVal = stats.classes[0].value - stats.classes[1].value;
    deltaLabel = 'Top-2 Lead';
    unit = '%';
  }

  const positive = deltaVal >= 0;
  return (
    <BentoWidgetShell {...props} widgetType="DeltaBadge">
      <div className="flex flex-col justify-between h-full py-0.5">
        <span className="text-[9px] font-mono text-muted-foreground truncate">{deltaLabel}</span>
        <div className={`text-lg font-bold font-mono ${positive ? 'text-emerald-400' : 'text-rose-400'}`}>
          {`${positive ? '+' : ''}${fmtNum(deltaVal)}${unit ? ` ${unit}` : ''}`}
        </div>
        <span className="text-[8.5px] font-mono text-muted-foreground truncate">
          {ser.values.length >= 2
            ? 'Net endpoint shift'
            : stats.isCategorical
            ? 'Share margin'
            : positive
            ? 'Right-tailed pull'
            : 'Left-tailed pull'}
        </span>
      </div>
    </BentoWidgetShell>
  );
};

export const StatHeroCardView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const heroVal = stats.isCategorical && stats.classes[0]
    ? `${stats.classes[0].value.toFixed(1)}%`
    : fmtNum(stats.mean ?? stats.median);
  const heroSub = stats.isCategorical && stats.classes[0]
    ? stats.classes[0].label
    : `Median ${fmtNum(stats.median)}${stats.unit ? ` ${stats.unit}` : ''}`;

  return (
    <BentoWidgetShell {...props} widgetType="StatHeroCard" badgeText={stats.fileName}>
      <div className="flex items-center justify-between gap-3 h-full px-1">
        <div className="min-w-0">
          <div className="text-2xl font-bold font-mono leading-none" style={{ color: palette.primary }}>
            {heroVal}
            {!stats.isCategorical && stats.unit && (
              <span className="text-xs font-normal text-muted-foreground ml-1">{stats.unit}</span>
            )}
          </div>
          <div className="text-[10px] font-mono text-foreground/80 mt-1 truncate">{heroSub}</div>
        </div>
        <div className="flex flex-col gap-1 text-right shrink-0">
          <span className="px-1.5 py-0.5 rounded bg-muted border border-border text-[9px] font-mono">
            IQR {stats.iqr !== null ? fmtNum(stats.iqr) : '—'}
          </span>
          <span className="px-1.5 py-0.5 rounded bg-muted border border-border text-[9px] font-mono text-muted-foreground">
            {stats.pixelSizeM ? `${stats.pixelSizeM} m grid` : stats.crs}
          </span>
        </div>
      </div>
    </BentoWidgetShell>
  );
};

export const DualMetricSplitView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const ranked = extractRankedItems(props.data, stats);
  const left = stats.isCategorical && ranked[0]
    ? { lbl: ranked[0].label, val: `${ranked[0].value.toFixed(1)}%` }
    : { lbl: 'Mean', val: `${fmtNum(stats.mean)} ${stats.unit}`.trim() };
  const right = stats.isCategorical && ranked[1]
    ? { lbl: ranked[1].label, val: `${ranked[1].value.toFixed(1)}%` }
    : { lbl: 'Std Dev', val: `${fmtNum(stats.std)} ${stats.unit}`.trim() };

  return (
    <BentoWidgetShell {...props} widgetType="DualMetricSplit">
      <div className="grid grid-cols-2 gap-2 h-full items-stretch py-0.5">
        <div className="rounded-lg bg-muted border border-border px-2 py-1.5 flex flex-col justify-center min-w-0">
          <span className="text-[8.5px] font-mono text-muted-foreground truncate">{left.lbl}</span>
          <span className="text-sm font-bold font-mono text-sky-400 truncate mt-0.5">{left.val}</span>
        </div>
        <div className="rounded-lg bg-muted border border-border px-2 py-1.5 flex flex-col justify-center min-w-0">
          <span className="text-[8.5px] font-mono text-muted-foreground truncate">{right.lbl}</span>
          <span className="text-sm font-bold font-mono text-teal-400 truncate mt-0.5">{right.val}</span>
        </div>
      </div>
    </BentoWidgetShell>
  );
};

export const QuadMetricGridView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const ranked = extractRankedItems(props.data, stats);
  const cells = stats.isCategorical && ranked.length >= 2
    ? ranked.slice(0, 4).map((r) => ({ lbl: r.label, val: `${r.value.toFixed(1)}%` }))
    : [
        { lbl: 'p02 Low', val: `${fmtNum(stats.p2)} ${stats.unit}`.trim() },
        { lbl: 'Median', val: `${fmtNum(stats.median)} ${stats.unit}`.trim() },
        { lbl: 'p98 High', val: `${fmtNum(stats.p98)} ${stats.unit}`.trim() },
        { lbl: 'Std Dev', val: `${fmtNum(stats.std)} ${stats.unit}`.trim() },
      ];

  return (
    <BentoWidgetShell {...props} widgetType="QuadMetricGrid" badgeText={stats.fileName}>
      <div className="grid grid-cols-2 grid-rows-2 gap-1.5 h-full">
        {cells.map((c, idx) => (
          <div
            key={idx}
            className="rounded-lg bg-muted border border-border px-2 py-1.5 flex flex-col justify-center min-w-0"
          >
            <span className="text-[8.5px] font-mono text-muted-foreground truncate">{c.lbl}</span>
            <span className={`text-xs font-bold font-mono truncate mt-0.5 ${idx === 0 ? 'text-sky-400' : 'text-foreground'}`}>
              {c.val}
            </span>
          </div>
        ))}
      </div>
    </BentoWidgetShell>
  );
};

export const MinMaxRangeBarView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const lo = stats.min ?? 0;
  const hi = stats.max !== null && stats.max > lo ? stats.max : lo + 1;
  const pct = (v: number | null) =>
    v === null ? 50 : Math.max(2, Math.min(98, ((v - lo) / (hi - lo)) * 100));
  const p2Pct = pct(stats.p2);
  const p98Pct = pct(stats.p98);
  const medPct = pct(stats.median ?? stats.mean);

  return (
    <BentoWidgetShell {...props} widgetType="MinMaxRangeBar">
      <div className="flex flex-col justify-center gap-1.5 h-full px-1">
        <div className="flex justify-between text-[9px] font-mono text-muted-foreground">
          <span>Min {fmtNum(lo)}</span>
          <span className="text-foreground font-semibold">Med {fmtNum(stats.median ?? stats.mean)} {stats.unit}</span>
          <span>Max {fmtNum(hi)}</span>
        </div>
        <div className="relative h-3 rounded-full bg-muted border border-border overflow-hidden">
          <div
            className="absolute top-0 bottom-0 rounded-full opacity-55"
            style={{
              left: `${Math.min(p2Pct, p98Pct)}%`,
              width: `${Math.max(6, Math.abs(p98Pct - p2Pct))}%`,
              backgroundColor: palette.primary,
            }}
          />
          <div
            className="absolute top-0 bottom-0 w-1 bg-amber-300 rounded-full"
            style={{ left: `calc(${medPct}% - 2px)` }}
          />
        </div>
        <div className="flex justify-between text-[8px] font-mono text-muted-foreground">
          <span>p02: {fmtNum(stats.p2)}</span>
          <span>p98: {fmtNum(stats.p98)}</span>
        </div>
      </div>
    </BentoWidgetShell>
  );
};

export const ZScoreCalloutView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const zPeak =
    stats.max !== null && stats.mean !== null && stats.std && stats.std > 0
      ? (stats.max - stats.mean) / stats.std
      : null;

  return (
    <BentoWidgetShell {...props} widgetType="ZScoreCallout">
      <div className="flex flex-col justify-between h-full py-0.5">
        <span className="text-[9px] font-mono text-muted-foreground truncate">Peak Z / Skewness</span>
        <div className="text-lg font-bold font-mono text-amber-300">
          {zPeak !== null ? `${zPeak.toFixed(1)}σ` : fmtNum(stats.skewness)}
        </div>
        <span className="text-[8.5px] font-mono text-muted-foreground truncate">
          {stats.skewness !== null ? `Skew ${stats.skewness.toFixed(2)}` : `Max ${fmtNum(stats.max)} ${stats.unit}`.trim()}
        </span>
      </div>
    </BentoWidgetShell>
  );
};

export const ConfidencePillView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const ranked = extractRankedItems(props.data, stats);
  const lead = ranked[0]?.value ?? stats.validPct;
  const label = ranked[0]?.label || 'Signal Coverage';

  return (
    <BentoWidgetShell {...props} widgetType="ConfidencePill">
      <div className="flex flex-col justify-between h-full py-0.5">
        <span className="text-[9px] font-mono text-muted-foreground truncate">Dominant Share</span>
        <div className="text-xl font-bold font-mono text-teal-400">{lead.toFixed(1)}%</div>
        <span className="text-[8.5px] font-mono text-foreground/80 truncate">{label}</span>
      </div>
    </BentoWidgetShell>
  );
};

export const ResolutionBadgeView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const dims = stats.dimensions ? `${stats.dimensions[0]}×${stats.dimensions[1]}` : 'Grid';
  return (
    <BentoWidgetShell {...props} widgetType="ResolutionBadge">
      <div className="flex flex-col justify-between h-full py-0.5">
        <span className="text-[9px] font-mono text-muted-foreground truncate">{stats.crs}</span>
        <div className="text-lg font-bold font-mono text-sky-400">
          {stats.pixelSizeM !== null ? `${stats.pixelSizeM} m` : dims}
        </div>
        <span className="text-[8.5px] font-mono text-muted-foreground truncate">
          {dims} · {stats.bandCount} band{stats.bandCount > 1 ? 's' : ''}
        </span>
      </div>
    </BentoWidgetShell>
  );
};

export const GLANCE_WIDGETS: Record<string, WidgetRenderer> = {
  KpiSparkStrip: KpiSparkStripView as WidgetRenderer,
  MetricTile: MetricTileView,
  DeltaBadge: DeltaBadgeView,
  StatHeroCard: StatHeroCardView,
  DualMetricSplit: DualMetricSplitView,
  QuadMetricGrid: QuadMetricGridView,
  MinMaxRangeBar: MinMaxRangeBarView,
  ZScoreCallout: ZScoreCalloutView,
  ConfidencePill: ConfidencePillView,
  ResolutionBadge: ResolutionBadgeView,
};
