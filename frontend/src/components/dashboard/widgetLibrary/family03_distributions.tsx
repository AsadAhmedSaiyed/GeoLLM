import React, { useMemo } from 'react';
import { EChartBox } from '@/components/a2ui/EChartBox';
import { DistributionPlotView, getPalette } from '../ScientificWidgets';
import { BentoWidgetShell } from './BentoWidgetShell';
import { BentoWidgetProps, WidgetRenderer } from './types';
import { useLiveActiveFileStats, fmtNum } from './dataExtractors';

export const DensityAreaCurveView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const labels = stats.bins.map((b) => b.label);
  const vals = stats.bins.map((b) => b.pct);

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: labels, name: stats.unit || 'Value', nameLocation: 'middle' },
    yAxis: { type: 'value', name: '%' },
    series: [{
      type: 'line',
      smooth: true,
      showSymbol: false,
      data: vals,
      lineStyle: { width: 2.2, color: palette.primary },
      areaStyle: { color: palette.primary, opacity: 0.25 },
    }],
  }), [labels, vals, stats.unit, palette.primary]);

  return (
    <BentoWidgetShell {...props} widgetType="DensityAreaCurve" badgeText={stats.unit || undefined}>
      {vals.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No density bins</div>}
    </BentoWidgetShell>
  );
};

export const CumulativeCdfCurveView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  let running = 0;
  const labels = stats.cdfLabels.length > 0 ? stats.cdfLabels : stats.bins.map((b) => b.label);
  const vals = stats.cdfValues.length > 0
    ? stats.cdfValues
    : stats.bins.map((b) => {
        running = Math.min(100, Number((running + b.pct).toFixed(2)));
        return running;
      });

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: labels, name: stats.unit || 'Threshold', nameLocation: 'middle' },
    yAxis: { type: 'value', name: 'Cum %', max: 100 },
    series: [{
      type: 'line',
      smooth: true,
      symbolSize: 4,
      data: vals,
      lineStyle: { width: 2.2, color: palette.secondary },
      areaStyle: { color: palette.secondary, opacity: 0.14 },
    }],
  }), [labels, vals, stats.unit, palette.secondary]);

  return (
    <BentoWidgetShell {...props} widgetType="CumulativeCdfCurve" badgeText="0–100%">
      {vals.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No CDF curve</div>}
    </BentoWidgetShell>
  );
};

export const StepHistogramView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const labels = stats.bins.map((b) => b.label);
  const vals = stats.bins.map((b) => b.pct);

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: labels, name: stats.unit || 'Bin', nameLocation: 'middle' },
    yAxis: { type: 'value', name: '%' },
    series: [{
      type: 'line',
      step: 'middle',
      showSymbol: false,
      data: vals,
      lineStyle: { width: 2, color: palette.primary },
      areaStyle: { color: palette.primary, opacity: 0.14 },
    }],
  }), [labels, vals, stats.unit, palette.primary]);

  return (
    <BentoWidgetShell {...props} widgetType="StepHistogram">
      {vals.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No bins</div>}
    </BentoWidgetShell>
  );
};

export const TailRiskHistogramView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const p90Idx = Math.max(0, Math.floor(stats.bins.length * 0.78));
  const labels = stats.bins.map((b) => b.label);
  const vals = stats.bins.map((b, i) => ({
    value: b.pct,
    itemStyle: { color: i >= p90Idx ? '#f43f5e' : palette.primary, opacity: i >= p90Idx ? 0.9 : 0.45 },
  }));

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: labels, name: stats.unit || 'Value', nameLocation: 'middle' },
    yAxis: { type: 'value', name: '%' },
    series: [{ type: 'bar', data: vals }],
  }), [labels, vals, stats.unit]);

  return (
    <BentoWidgetShell {...props} widgetType="TailRiskHistogram" badgeText="Upper Tail">
      {vals.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No tail data</div>}
    </BentoWidgetShell>
  );
};

export const PercentileLadderView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const p25 = stats.median !== null && stats.iqr !== null ? stats.median - stats.iqr * 0.5 : stats.p2;
  const p75 = stats.median !== null && stats.iqr !== null ? stats.median + stats.iqr * 0.5 : stats.p98;
  const rungs = [
    { label: 'p98', val: stats.p98 ?? stats.max, pct: 98, accent: 'text-rose-400', bar: 'bg-rose-400/25' },
    { label: 'p75', val: p75, pct: 75, accent: 'text-amber-300', bar: 'bg-amber-300/25' },
    { label: 'p50', val: stats.median ?? stats.mean, pct: 50, accent: 'text-teal-400', bar: 'bg-teal-400/25' },
    { label: 'p25', val: p25, pct: 25, accent: 'text-sky-400', bar: 'bg-sky-400/25' },
    { label: 'p02', val: stats.p2 ?? stats.min, pct: 8, accent: 'text-muted-foreground', bar: 'bg-slate-400/20' },
  ];

  return (
    <BentoWidgetShell {...props} widgetType="PercentileLadder" badgeText={stats.unit || undefined}>
      <div className="flex flex-col justify-between gap-1 h-full py-0.5 px-0.5">
        {rungs.map((r) => (
          <div key={r.label} className="relative rounded bg-muted px-2 py-0.5 flex items-center justify-between gap-2 overflow-hidden">
            <div className={`absolute inset-y-0 left-0 ${r.bar}`} style={{ width: `${r.pct}%` }} />
            <span className="relative text-[9.5px] font-mono text-muted-foreground">{r.label}</span>
            <span className={`relative text-[11px] font-mono font-bold ${r.accent}`}>
              {fmtNum(r.val)}{stats.unit ? ` ${stats.unit}` : ''}
            </span>
          </div>
        ))}
      </div>
    </BentoWidgetShell>
  );
};

export const SymmetricViolinView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const labels = stats.bins.map((b) => b.label);
  const pos = stats.bins.map((b) => Number(b.pct.toFixed(2)));
  const neg = stats.bins.map((b) => Number((-b.pct).toFixed(2)));
  const maxPct = Math.max(...pos, 1);

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: labels, name: stats.unit ? `Value (${stats.unit})` : 'Value', nameLocation: 'middle' },
    yAxis: {
      type: 'value',
      min: -Number((maxPct * 1.18).toFixed(2)),
      max: Number((maxPct * 1.18).toFixed(2)),
      axisLabel: { show: false },
      splitLine: { lineStyle: { color: 'rgba(148,163,184,0.08)' } },
    },
    series: [
      { type: 'line', smooth: true, showSymbol: false, data: pos, lineStyle: { width: 1.8, color: palette.primary }, areaStyle: { color: palette.primary, opacity: 0.35 } },
      { type: 'line', smooth: true, showSymbol: false, data: neg, lineStyle: { width: 1.8, color: palette.primary }, areaStyle: { color: palette.primary, opacity: 0.35 } },
    ],
  }), [labels, pos, neg, maxPct, stats.unit, palette.primary]);

  return (
    <BentoWidgetShell {...props} widgetType="SymmetricViolin">
      {pos.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No violin density</div>}
    </BentoWidgetShell>
  );
};

export const EmpiricalQuantilePlotView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  let acc = 0;
  const qLabels: string[] = [];
  const qVals: number[] = [];
  for (const b of stats.bins) {
    acc = Math.min(100, Number((acc + b.pct).toFixed(1)));
    qLabels.push(`${acc.toFixed(0)}%`);
    qVals.push(Number(b.mid.toFixed(3)));
  }

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: qLabels, name: 'Quantile Rank', nameLocation: 'middle' },
    yAxis: { type: 'value', name: stats.unit || 'Value', scale: true },
    series: [{
      type: 'line',
      step: 'end',
      data: qVals,
      lineStyle: { width: 2, color: palette.secondary },
      itemStyle: { color: palette.secondary },
    }],
  }), [qLabels, qVals, stats.unit, palette.secondary]);

  return (
    <BentoWidgetShell {...props} widgetType="EmpiricalQuantilePlot">
      {qVals.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No quantile curve</div>}
    </BentoWidgetShell>
  );
};

export const LogScaleHistogramView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const labels = stats.bins.map((b) => b.label);
  const vals = stats.bins.map((b) => Math.max(0.05, Number(b.pct.toFixed(2))));

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: labels, name: stats.unit || 'Value', nameLocation: 'middle' },
    yAxis: { type: 'log', name: 'Log %', min: 0.05 },
    series: [{ type: 'bar', data: vals, itemStyle: { color: palette.tertiary, borderRadius: [2, 2, 0, 0] } }],
  }), [labels, vals, stats.unit, palette.tertiary]);

  return (
    <BentoWidgetShell {...props} widgetType="LogScaleHistogram" badgeText="Log Scale">
      {vals.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No log bins</div>}
    </BentoWidgetShell>
  );
};

export const SkewnessBellCompareView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const n = stats.bins.length;
  const labels = stats.bins.map((b) => b.label);
  const observed = stats.bins.map((b) => b.pct);
  const maxObs = Math.max(...observed, 1);
  const gaussian = stats.bins.map((_, i) => {
    const z = n > 1 ? ((i - (n - 1) / 2) / (n * 0.22)) : 0;
    return Number((maxObs * Math.exp(-0.5 * z * z)).toFixed(2));
  });

  const option = useMemo(() => ({
    legend: { show: true, top: 0, textStyle: { color: '#94a3b8', fontSize: 9 } },
    xAxis: { type: 'category', data: labels },
    yAxis: { type: 'value', name: '%' },
    series: [
      { name: 'Observed', type: 'line', smooth: true, showSymbol: false, data: observed, lineStyle: { color: palette.primary, width: 2 }, areaStyle: { color: palette.primary, opacity: 0.16 } },
      { name: 'Gaussian Ref', type: 'line', smooth: true, showSymbol: false, data: gaussian, lineStyle: { color: '#fb7185', width: 1.5, type: 'dashed' } },
    ],
  }), [labels, observed, gaussian, palette.primary]);

  return (
    <BentoWidgetShell {...props} widgetType="SkewnessBellCompare" badgeText={stats.skewness !== null ? `Skew ${stats.skewness.toFixed(2)}` : undefined}>
      {observed.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No distribution</div>}
    </BentoWidgetShell>
  );
};

export const DISTRIBUTION_WIDGETS: Record<string, WidgetRenderer> = {
  DistributionPlot: DistributionPlotView as WidgetRenderer,
  DensityAreaCurve: DensityAreaCurveView,
  CumulativeCdfCurve: CumulativeCdfCurveView,
  StepHistogram: StepHistogramView,
  TailRiskHistogram: TailRiskHistogramView,
  PercentileLadder: PercentileLadderView,
  SymmetricViolin: SymmetricViolinView,
  EmpiricalQuantilePlot: EmpiricalQuantilePlotView,
  LogScaleHistogram: LogScaleHistogramView,
  SkewnessBellCompare: SkewnessBellCompareView,
};
