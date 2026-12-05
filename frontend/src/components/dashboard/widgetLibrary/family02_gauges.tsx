import React, { useMemo } from 'react';
import { EChartBox } from '@/components/a2ui/EChartBox';
import { getPalette } from '../ScientificWidgets';
import { BentoWidgetShell } from './BentoWidgetShell';
import { BentoWidgetProps, WidgetRenderer } from './types';
import { fmtNum, useLiveActiveFileStats, extractRankedItems, extractSeries } from './dataExtractors';

export const RadialGaugeView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const minV = stats.isCategorical ? 0 : (stats.min ?? 0);
  const maxV = stats.isCategorical ? 100 : (stats.max !== null && stats.max > minV ? stats.max : minV + 100);
  const val = stats.isCategorical ? (stats.classes[0]?.value ?? stats.validPct) : (stats.mean ?? stats.median ?? 0);

  const option = useMemo(() => ({
    series: [{
      type: 'gauge',
      min: Number(minV.toFixed(2)),
      max: Number(maxV.toFixed(2)),
      radius: '88%',
      progress: { show: true, width: 8, itemStyle: { color: palette.primary } },
      axisLine: { lineStyle: { width: 8, color: [[1, 'rgba(148,163,184,0.18)']] } },
      axisTick: { show: false },
      splitLine: { length: 5, lineStyle: { color: '#64748b' } },
      axisLabel: { show: false },
      pointer: { show: true, length: '55%', width: 3 },
      detail: {
        valueAnimation: true,
        fontSize: props.isModal ? 20 : 12,
        fontFamily: 'monospace',
        color: '#e2e8f0',
        offsetCenter: [0, '60%'],
        formatter: `{value}${stats.isCategorical ? '%' : (stats.unit ? ` ${stats.unit}` : '')}`,
      },
      data: [{ value: Number(val.toFixed(2)) }],
    }],
  }), [minV, maxV, val, palette.primary, stats.isCategorical, stats.unit, props.isModal]);

  return (
    <BentoWidgetShell {...props} widgetType="RadialGauge">
      <EChartBox option={option} fill height={props.isModal ? 400 : 140} />
    </BentoWidgetShell>
  );
};

export const SemiCircleDialView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const minV = stats.isCategorical ? 0 : (stats.min ?? 0);
  const maxV = stats.isCategorical ? 100 : (stats.max !== null && stats.max > minV ? stats.max : minV + 100);
  const val = stats.isCategorical ? (stats.classes[0]?.value ?? stats.validPct) : (stats.median ?? stats.mean ?? 0);

  const option = useMemo(() => ({
    series: [{
      type: 'gauge',
      startAngle: 180,
      endAngle: 0,
      center: ['50%', '72%'],
      radius: '96%',
      min: Number(minV.toFixed(2)),
      max: Number(maxV.toFixed(2)),
      progress: { show: true, width: 10, itemStyle: { color: palette.secondary } },
      axisLine: { lineStyle: { width: 10, color: [[1, 'rgba(148,163,184,0.16)']] } },
      axisTick: { show: false },
      splitLine: { show: false },
      axisLabel: { color: '#94a3b8', fontSize: 8.5, distance: 12 },
      pointer: { width: 3, length: '52%' },
      detail: {
        fontSize: props.isModal ? 20 : 12,
        fontFamily: 'monospace',
        color: '#e2e8f0',
        offsetCenter: [0, '-10%'],
        formatter: `${fmtNum(val)}${stats.isCategorical ? '%' : (stats.unit ? ` ${stats.unit}` : '')}`,
      },
      data: [{ value: Number(val.toFixed(2)) }],
    }],
  }), [minV, maxV, val, palette.secondary, stats.isCategorical, stats.unit, props.isModal]);

  return (
    <BentoWidgetShell {...props} widgetType="SemiCircleDial">
      <EChartBox option={option} fill height={props.isModal ? 400 : 135} />
    </BentoWidgetShell>
  );
};

export const CoverageRingView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const pct = Math.max(0, Math.min(100, stats.validPct));

  const option = useMemo(() => ({
    series: [{
      type: 'pie',
      radius: ['66%', '86%'],
      silent: true,
      label: {
        show: true,
        position: 'center',
        formatter: `${pct.toFixed(0)}%`,
        fontSize: props.isModal ? 26 : 14,
        fontWeight: 'bold',
        fontFamily: 'monospace',
        color: '#e2e8f0',
      },
      data: [
        { value: pct, name: 'Valid', itemStyle: { color: palette.primary } },
        { value: Math.max(0, 100 - pct), name: 'NoData', itemStyle: { color: 'rgba(148,163,184,0.18)' } },
      ],
    }],
  }), [pct, palette.primary, props.isModal]);

  return (
    <BentoWidgetShell {...props} widgetType="CoverageRing">
      <EChartBox option={option} fill height={props.isModal ? 380 : 75} />
    </BentoWidgetShell>
  );
};

export const BulletMeterView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const lo = stats.min ?? 0;
  const hi = stats.max !== null && stats.max > lo ? stats.max : lo + 1;
  const pct = (v: number | null) => v === null ? 50 : Math.max(2, Math.min(98, ((v - lo) / (hi - lo)) * 100));
  const q1 = pct(stats.mean !== null && stats.iqr !== null ? stats.mean - stats.iqr * 0.5 : stats.p2);
  const q3 = pct(stats.mean !== null && stats.iqr !== null ? stats.mean + stats.iqr * 0.5 : stats.p98);
  const med = pct(stats.median ?? stats.mean);

  return (
    <BentoWidgetShell {...props} widgetType="BulletMeter">
      <div className="flex flex-col justify-center gap-1.5 h-full px-1">
        <div className="flex justify-between text-[9px] font-mono">
          <span className="text-muted-foreground">Median {fmtNum(stats.median ?? stats.mean)} {stats.unit}</span>
          <span className="text-sky-400">p98 {fmtNum(stats.p98)}</span>
        </div>
        <div className="relative h-4 rounded bg-muted border border-border overflow-hidden">
          <div
            className="absolute top-0 bottom-0 opacity-35"
            style={{ left: `${Math.min(q1, q3)}%`, width: `${Math.max(8, Math.abs(q3 - q1))}%`, backgroundColor: palette.primary }}
          />
          <div
            className="absolute top-1 bottom-1 left-0 opacity-85 rounded-r"
            style={{ width: `${med}%`, backgroundColor: palette.secondary }}
          />
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-amber-300"
            style={{ left: `${pct(stats.p98)}%` }}
          />
        </div>
      </div>
    </BentoWidgetShell>
  );
};

export const LiquidFillGaugeView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const ser = extractSeries(props.data);
  const fillPct = stats.isCategorical && stats.classes[0]
    ? stats.classes[0].value
    : ser.values.length > 0
    ? 68
    : stats.validPct;
  const cl = Math.max(5, Math.min(98, fillPct));

  return (
    <BentoWidgetShell {...props} widgetType="LiquidFillGauge">
      <div className="flex flex-col items-center justify-center gap-1.5 h-full">
        <div className="relative w-14 flex-1 max-h-28 rounded-xl border border-border bg-muted overflow-hidden flex items-end">
          <div
            className="w-full transition-all duration-300 opacity-75"
            style={{ height: `${cl}%`, backgroundColor: palette.primary }}
          />
          <span className="absolute inset-0 flex items-center justify-center text-xs font-bold font-mono text-foreground drop-shadow">
            {fillPct.toFixed(1)}%
          </span>
        </div>
        <span className="text-[8.5px] font-mono text-muted-foreground truncate max-w-full">
          {stats.isCategorical ? (stats.classes[0]?.label || 'Top Share') : 'Valid Fill'}
        </span>
      </div>
    </BentoWidgetShell>
  );
};

export const SegmentedMeterView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const items = extractRankedItems(props.data, stats).slice(0, 5);
  const tot = items.reduce((a, b) => a + Math.max(0, b.value), 0) || 100;

  return (
    <BentoWidgetShell {...props} widgetType="SegmentedMeter">
      <div className="flex flex-col justify-center gap-1.5 h-full px-0.5">
        <div className="h-3.5 w-full rounded-md overflow-hidden flex gap-0.5 bg-muted p-0.5 border border-border">
          {items.map((it, idx) => (
            <div
              key={idx}
              title={`${it.label}: ${it.value.toFixed(1)}%`}
              style={{
                width: `${Math.max(4, (it.value / tot) * 100)}%`,
                backgroundColor: it.color || palette.seriesColors[idx % palette.seriesColors.length],
              }}
              className="h-full rounded-sm"
            />
          ))}
        </div>
        <div className="flex items-center justify-between gap-2 text-[8.5px] font-mono text-muted-foreground truncate">
          {items.slice(0, 3).map((it, i) => (
            <span key={i} className="truncate">{it.label} {it.value.toFixed(0)}%</span>
          ))}
        </div>
      </div>
    </BentoWidgetShell>
  );
};

export const ThresholdGaugeView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const bins = stats.bins;
  const med = stats.median ?? stats.mean ?? 0;
  const abovePct = bins.length > 0
    ? bins.filter((b) => b.mid >= med).reduce((a, b) => a + b.pct, 0)
    : 50;

  const option = useMemo(() => ({
    series: [{
      type: 'gauge',
      min: 0,
      max: 100,
      radius: '88%',
      progress: { show: true, width: 7, itemStyle: { color: palette.tertiary } },
      axisLine: { lineStyle: { width: 7, color: [[1, 'rgba(148,163,184,0.18)']] } },
      axisTick: { show: false },
      splitLine: { show: false },
      axisLabel: { show: false },
      pointer: { show: false },
      detail: {
        fontSize: props.isModal ? 20 : 12,
        fontFamily: 'monospace',
        color: '#e2e8f0',
        offsetCenter: [0, 0],
        formatter: `${abovePct.toFixed(0)}%`,
      },
      data: [{ value: Number(abovePct.toFixed(1)) }],
    }],
  }), [abovePct, palette.tertiary, props.isModal]);

  return (
    <BentoWidgetShell {...props} widgetType="ThresholdGauge" badgeText={`>= ${fmtNum(med)}`}>
      <EChartBox option={option} fill height={props.isModal ? 380 : 95} />
    </BentoWidgetShell>
  );
};

export const VerticalThermometerView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const rows = [
    { lbl: 'p98', v: stats.p98 ?? stats.max },
    { lbl: 'Mean', v: stats.mean },
    { lbl: 'Med', v: stats.median },
    { lbl: 'p02', v: stats.p2 ?? stats.min },
  ];

  return (
    <BentoWidgetShell {...props} widgetType="VerticalThermometer">
      <div className="flex items-stretch gap-2 h-full py-1 px-1">
        <div className="w-2.5 rounded-full bg-muted border border-border overflow-hidden flex flex-col justify-end shrink-0">
          <div className="w-full rounded-full" style={{ height: '65%', backgroundColor: palette.primary }} />
        </div>
        <div className="flex-1 flex flex-col justify-between min-w-0">
          {rows.map((r, i) => (
            <div key={i} className="flex items-baseline justify-between gap-1 text-[9.5px] font-mono">
              <span className="text-muted-foreground">{r.lbl}</span>
              <span className="font-semibold text-foreground truncate">{fmtNum(r.v)}</span>
            </div>
          ))}
        </div>
      </div>
    </BentoWidgetShell>
  );
};

export const ConcentricRingsView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const items = extractRankedItems(props.data, stats).slice(0, 4);

  const option = useMemo(() => ({
    polar: { radius: ['22%', '86%'] },
    angleAxis: { max: 100, startAngle: 90, show: false },
    radiusAxis: {
      type: 'category',
      data: items.map((i) => i.label).reverse(),
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: '#94a3b8', fontSize: 8.5, width: 65, overflow: 'truncate' },
    },
    series: [{
      type: 'bar',
      roundCap: true,
      coordinateSystem: 'polar',
      showBackground: true,
      backgroundStyle: { color: 'rgba(148,163,184,0.12)' },
      data: items
        .map((it, idx) => ({
          value: Number(it.value.toFixed(1)),
          itemStyle: { color: it.color || palette.seriesColors[idx % palette.seriesColors.length] },
        }))
        .reverse(),
    }],
  }), [items, palette]);

  return (
    <BentoWidgetShell {...props} widgetType="ConcentricRings">
      {items.length > 0 ? (
        <EChartBox option={option} fill height={props.isModal ? 400 : 150} />
      ) : (
        <div className="text-[10px] font-mono text-muted-foreground text-center">No concentric items</div>
      )}
    </BentoWidgetShell>
  );
};

export const HealthScoreArcView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const score =
    typeof props.data?.persistence_pct === 'number'
      ? Number(props.data.persistence_pct)
      : stats.validPct;

  const option = useMemo(() => ({
    series: [{
      type: 'gauge',
      startAngle: 200,
      endAngle: -20,
      min: 0,
      max: 100,
      radius: '92%',
      progress: { show: true, width: 7, itemStyle: { color: palette.primary } },
      axisLine: { lineStyle: { width: 7, color: [[1, 'rgba(148,163,184,0.16)']] } },
      axisTick: { show: false },
      splitLine: { show: false },
      axisLabel: { show: false },
      pointer: { show: false },
      detail: {
        fontSize: props.isModal ? 20 : 13,
        fontFamily: 'monospace',
        color: '#e2e8f0',
        offsetCenter: [0, '8%'],
        formatter: `${score.toFixed(0)}%`,
      },
      data: [{ value: Number(score.toFixed(1)) }],
    }],
  }), [score, palette.primary, props.isModal]);

  return (
    <BentoWidgetShell {...props} widgetType="HealthScoreArc">
      <EChartBox option={option} fill height={props.isModal ? 380 : 78} />
    </BentoWidgetShell>
  );
};

export const GAUGE_WIDGETS: Record<string, WidgetRenderer> = {
  RadialGauge: RadialGaugeView,
  SemiCircleDial: SemiCircleDialView,
  CoverageRing: CoverageRingView,
  BulletMeter: BulletMeterView,
  LiquidFillGauge: LiquidFillGaugeView,
  SegmentedMeter: SegmentedMeterView,
  ThresholdGauge: ThresholdGaugeView,
  VerticalThermometer: VerticalThermometerView,
  ConcentricRings: ConcentricRingsView,
  HealthScoreArc: HealthScoreArcView,
};
