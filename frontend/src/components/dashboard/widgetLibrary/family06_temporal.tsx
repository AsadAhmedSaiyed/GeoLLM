import React, { useMemo } from 'react';
import { EChartBox } from '@/components/a2ui/EChartBox';
import { TimeSeriesPlotView, TemporalAnimationPlayerView, getPalette } from '../ScientificWidgets';
import { BentoWidgetShell } from './BentoWidgetShell';
import { BentoWidgetProps, WidgetRenderer } from './types';
import { extractSeries, fmtNum } from './dataExtractors';

export const SparklineTrendTileView: React.FC<BentoWidgetProps> = (props) => {
  const ser = extractSeries(props.data);
  const palette = getPalette(props.domainTheme);
  const last = ser.values[ser.values.length - 1];
  const first = ser.values[0];
  const diff = ser.values.length >= 2 ? last - first : 0;

  const option = useMemo(() => ({
    grid: { left: 4, right: 4, top: 6, bottom: 4, containLabel: false },
    xAxis: { type: 'category', data: ser.labels, show: false },
    yAxis: { type: 'value', scale: true, show: false },
    series: [{
      type: 'line',
      smooth: true,
      showSymbol: false,
      data: ser.values,
      lineStyle: { width: 2, color: palette.primary },
      areaStyle: { color: palette.primary, opacity: 0.2 },
    }],
  }), [ser.labels, ser.values, palette.primary]);

  return (
    <BentoWidgetShell {...props} widgetType="SparklineTrendTile" badgeText={ser.values.length >= 2 ? `${diff >= 0 ? '+' : ''}${fmtNum(diff)} ${ser.unit}`.trim() : undefined}>
      <div className="flex items-center gap-2 h-full">
        <div className="shrink-0">
          <div className="text-base font-bold font-mono text-foreground">{fmtNum(last)}</div>
          <div className="text-[8.5px] font-mono text-muted-foreground">{ser.labels[ser.labels.length - 1] || ser.unit}</div>
        </div>
        <div className="flex-1 h-full min-w-0">
          {ser.values.length > 0 && <EChartBox option={option} fill height={props.isModal ? 320 : 64} />}
        </div>
      </div>
    </BentoWidgetShell>
  );
};

export const AreaBaselineTrendView: React.FC<BentoWidgetProps> = (props) => {
  const ser = extractSeries(props.data);
  const palette = getPalette(props.domainTheme);
  const avg = ser.values.length ? ser.values.reduce((a, b) => a + b, 0) / ser.values.length : 0;

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: ser.labels, name: ser.xLabel, nameLocation: 'middle' },
    yAxis: { type: 'value', name: ser.unit, scale: true },
    visualMap: {
      show: false,
      pieces: [{ lt: avg, color: '#fb7185' }, { gte: avg, color: palette.primary }],
    },
    series: [{
      type: 'line',
      smooth: true,
      data: ser.values,
      areaStyle: { opacity: 0.22 },
      markLine: { silent: true, data: [{ yAxis: avg }], label: { formatter: 'Mean', fontSize: 8.5, color: '#94a3b8' } },
    }],
  }), [ser, avg, palette.primary]);

  return (
    <BentoWidgetShell {...props} widgetType="AreaBaselineTrend" badgeText={`Mean ${fmtNum(avg)}`}>
      {ser.values.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No series</div>}
    </BentoWidgetShell>
  );
};

export const PeriodDeltaWaterfallView: React.FC<BentoWidgetProps> = (props) => {
  const ser = extractSeries(props.data);
  const palette = getPalette(props.domainTheme);
  const diffs = ser.values.map((v, i) => (i === 0 ? 0 : Number((v - ser.values[i - 1]).toFixed(3))));

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: ser.labels },
    yAxis: { type: 'value', name: `Δ ${ser.unit}`.trim() },
    series: [{
      type: 'bar',
      data: diffs.map((d) => ({
        value: d,
        itemStyle: { color: d >= 0 ? palette.secondary : '#fb7185', borderRadius: d >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3] },
      })),
    }],
  }), [ser.labels, ser.unit, diffs, palette.secondary]);

  return (
    <BentoWidgetShell {...props} widgetType="PeriodDeltaWaterfall">
      {diffs.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No deltas</div>}
    </BentoWidgetShell>
  );
};

export const VelocityChangeBarsView: React.FC<BentoWidgetProps> = (props) => {
  const ser = extractSeries(props.data);
  const diffs = ser.values.slice(1).map((v, i) => Number((v - ser.values[i]).toFixed(3)));
  const dLabels = ser.labels.slice(1);

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: dLabels },
    yAxis: { type: 'value', name: ser.unit || 'Change' },
    series: [{
      type: 'bar',
      data: diffs.map((d) => ({
        value: d,
        itemStyle: { color: d >= 0 ? '#34d399' : '#f43f5e' },
      })),
    }],
  }), [dLabels, diffs, ser.unit]);

  return (
    <BentoWidgetShell {...props} widgetType="VelocityChangeBars">
      {diffs.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No step changes</div>}
    </BentoWidgetShell>
  );
};

export const StepTrajectoryLineView: React.FC<BentoWidgetProps> = (props) => {
  const ser = extractSeries(props.data);
  const palette = getPalette(props.domainTheme);

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: ser.labels, name: ser.xLabel, nameLocation: 'middle' },
    yAxis: { type: 'value', name: ser.unit, scale: true },
    series: [{
      type: 'line',
      step: 'end',
      data: ser.values,
      lineStyle: { width: 2.2, color: palette.tertiary },
      itemStyle: { color: palette.tertiary },
    }],
  }), [ser, palette.tertiary]);

  return (
    <BentoWidgetShell {...props} widgetType="StepTrajectoryLine">
      {ser.values.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No steps</div>}
    </BentoWidgetShell>
  );
};

export const EpochCompareCardsView: React.FC<BentoWidgetProps> = (props) => {
  const ser = extractSeries(props.data);
  const v0 = ser.values[0];
  const v1 = ser.values[ser.values.length - 1];
  const diff = ser.values.length >= 2 ? v1 - v0 : 0;

  return (
    <BentoWidgetShell {...props} widgetType="EpochCompareCards" badgeText={ser.values.length >= 2 ? `${diff >= 0 ? '+' : ''}${fmtNum(diff)}` : undefined}>
      <div className="grid grid-cols-2 gap-1.5 h-full py-0.5">
        <div className="rounded-lg bg-muted border border-border px-2 py-1 flex flex-col justify-center">
          <span className="text-[8.5px] font-mono text-muted-foreground truncate">{ser.labels[0] || 'Start'}</span>
          <span className="text-sm font-bold font-mono text-foreground">{fmtNum(v0)} {ser.unit}</span>
        </div>
        <div className="rounded-lg bg-muted border border-border px-2 py-1 flex flex-col justify-center">
          <span className="text-[8.5px] font-mono text-muted-foreground truncate">{ser.labels[ser.labels.length - 1] || 'End'}</span>
          <span className={`text-sm font-bold font-mono ${diff >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {fmtNum(v1)} {ser.unit}
          </span>
        </div>
      </div>
    </BentoWidgetShell>
  );
};

export const RollingAverageBandView: React.FC<BentoWidgetProps> = (props) => {
  const ser = extractSeries(props.data);
  const palette = getPalette(props.domainTheme);
  const smooth3 = ser.values.map((_, i, arr) => {
    const slice = arr.slice(Math.max(0, i - 1), Math.min(arr.length, i + 2));
    return Number((slice.reduce((a, b) => a + b, 0) / slice.length).toFixed(3));
  });

  const option = useMemo(() => ({
    legend: { show: true, top: 0, textStyle: { color: '#94a3b8', fontSize: 9 } },
    xAxis: { type: 'category', data: ser.labels },
    yAxis: { type: 'value', name: ser.unit, scale: true },
    series: [
      { name: 'Observed', type: 'line', data: ser.values, lineStyle: { width: 1.4, color: 'rgba(148,163,184,0.65)' }, itemStyle: { color: '#94a3b8' } },
      { name: '3-Pt Smooth', type: 'line', smooth: true, showSymbol: false, data: smooth3, lineStyle: { width: 2.5, color: palette.primary } },
    ],
  }), [ser, smooth3, palette.primary]);

  return (
    <BentoWidgetShell {...props} widgetType="RollingAverageBand">
      {ser.values.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No series</div>}
    </BentoWidgetShell>
  );
};

export const PeakTroughTimelineView: React.FC<BentoWidgetProps> = (props) => {
  const ser = extractSeries(props.data);
  const palette = getPalette(props.domainTheme);

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: ser.labels },
    yAxis: { type: 'value', name: ser.unit, scale: true },
    series: [{
      type: 'line',
      smooth: true,
      data: ser.values,
      lineStyle: { width: 2.2, color: palette.primary },
      markPoint: {
        symbolSize: 32,
        label: { fontSize: 8.5 },
        data: [
          { type: 'max', name: 'Peak', itemStyle: { color: '#34d399' } },
          { type: 'min', name: 'Trough', itemStyle: { color: '#fb7185' } },
        ],
      },
    }],
  }), [ser, palette.primary]);

  return (
    <BentoWidgetShell {...props} widgetType="PeakTroughTimeline">
      {ser.values.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No series</div>}
    </BentoWidgetShell>
  );
};

export const TEMPORAL_WIDGETS: Record<string, WidgetRenderer> = {
  TimeSeriesPlot: TimeSeriesPlotView as WidgetRenderer,
  TemporalAnimationPlayer: TemporalAnimationPlayerView as WidgetRenderer,
  SparklineTrendTile: SparklineTrendTileView,
  AreaBaselineTrend: AreaBaselineTrendView,
  PeriodDeltaWaterfall: PeriodDeltaWaterfallView,
  VelocityChangeBars: VelocityChangeBarsView,
  StepTrajectoryLine: StepTrajectoryLineView,
  EpochCompareCards: EpochCompareCardsView,
  RollingAverageBand: RollingAverageBandView,
  PeakTroughTimeline: PeakTroughTimelineView,
};
