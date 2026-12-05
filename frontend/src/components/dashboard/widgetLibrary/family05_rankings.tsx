import React, { useMemo } from 'react';
import { EChartBox } from '@/components/a2ui/EChartBox';
import { RankedBarChartView, getPalette } from '../ScientificWidgets';
import { BentoWidgetShell } from './BentoWidgetShell';
import { BentoWidgetProps, WidgetRenderer } from './types';
import { extractRankedItems, extractSeries, fmtNum, useLiveActiveFileStats } from './dataExtractors';

export const LollipopRankPlotView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const items = extractRankedItems(props.data, stats).slice(0, 7);
  const rev = [...items].reverse();

  const option = useMemo(() => ({
    grid: { left: 8, right: 24, top: 8, bottom: 10, containLabel: true },
    xAxis: { type: 'value', name: items[0]?.unit || '%' },
    yAxis: {
      type: 'category',
      data: rev.map((i) => i.label),
      axisLabel: { color: '#cbd5e1', fontSize: 9, width: 100, overflow: 'truncate' },
    },
    series: [
      {
        type: 'bar',
        barWidth: 2,
        data: rev.map((it, idx) => ({
          value: it.value,
          itemStyle: { color: it.color || palette.seriesColors[idx % palette.seriesColors.length] },
        })),
      },
      {
        type: 'scatter',
        symbolSize: 10,
        data: rev.map((it, idx) => ({
          value: it.value,
          itemStyle: { color: it.color || palette.seriesColors[idx % palette.seriesColors.length] },
        })),
      },
    ],
  }), [rev, items, palette]);

  return (
    <BentoWidgetShell {...props} widgetType="LollipopRankPlot">
      {items.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No items</div>}
    </BentoWidgetShell>
  );
};

export const HorizontalDotPlotView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const items = extractRankedItems(props.data, stats).slice(0, 7);
  const rev = [...items].reverse();

  const option = useMemo(() => ({
    grid: { left: 8, right: 16, top: 8, bottom: 12, containLabel: true },
    xAxis: { type: 'value', scale: true },
    yAxis: {
      type: 'category',
      data: rev.map((i) => i.label),
      axisLabel: { color: '#cbd5e1', fontSize: 9, width: 100, overflow: 'truncate' },
      splitLine: { show: true, lineStyle: { color: 'rgba(148,163,184,0.1)', type: 'dashed' } },
    },
    series: [{
      type: 'scatter',
      symbolSize: 9,
      data: rev.map((it, idx) => ({
        value: it.value,
        itemStyle: { color: it.color || palette.seriesColors[idx % palette.seriesColors.length] },
      })),
    }],
  }), [rev, palette]);

  return (
    <BentoWidgetShell {...props} widgetType="HorizontalDotPlot">
      {items.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No items</div>}
    </BentoWidgetShell>
  );
};

export const ParetoCumulativeBarView: React.FC<BentoWidgetProps> = (props) => {
  const ser = extractSeries(props.data);
  const palette = getPalette(props.domainTheme);
  const paired = ser.labels.map((l, i) => ({
    label: l,
    val: Number(ser.barValues[i] ?? 0),
  })).sort((a, b) => b.val - a.val);
  const tot = paired.reduce((a, b) => a + Math.max(0, b.val), 0) || 1;
  let acc = 0;
  const cum = paired.map((p) => {
    acc = Math.min(100, Number((acc + (Math.max(0, p.val) / tot) * 100).toFixed(1)));
    return acc;
  });

  const option = useMemo(() => ({
    legend: { show: true, top: 0, textStyle: { color: '#94a3b8', fontSize: 9 } },
    xAxis: { type: 'category', data: paired.map((p) => p.label) },
    yAxis: [{ type: 'value', name: '%' }, { type: 'value', name: 'Cum %', max: 100, splitLine: { show: false } }],
    series: [
      { name: 'Share', type: 'bar', yAxisIndex: 0, data: paired.map((p) => p.val), itemStyle: { color: palette.primary } },
      { name: 'Cumulative', type: 'line', yAxisIndex: 1, smooth: true, data: cum, lineStyle: { color: palette.secondary, width: 2 }, itemStyle: { color: palette.secondary } },
    ],
  }), [paired, cum, palette]);

  return (
    <BentoWidgetShell {...props} widgetType="ParetoCumulativeBar" badgeText="80/20 Pareto">
      {paired.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No Pareto data</div>}
    </BentoWidgetShell>
  );
};

export const DivergingDeltaBarView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const ser = extractSeries(props.data);
  const palette = getPalette(props.domainTheme);
  let labels: string[] = [];
  let deltas: number[] = [];

  if (ser.labels.length > 0 && ser.values.length > 0) {
    const avg = ser.values.reduce((a, b) => a + b, 0) / ser.values.length;
    labels = ser.labels.slice(0, 10);
    deltas = ser.values.slice(0, 10).map((v) => Number((v - avg).toFixed(2)));
  } else {
    const items = extractRankedItems(props.data, stats).slice(0, 7);
    const avg = items.length ? items.reduce((a, b) => a + b.value, 0) / items.length : 0;
    labels = items.map((i) => i.label);
    deltas = items.map((i) => Number((i.value - avg).toFixed(2)));
  }

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: labels },
    yAxis: { type: 'value', name: 'Δ vs Mean' },
    series: [{
      type: 'bar',
      data: deltas.map((v) => ({
        value: v,
        itemStyle: { color: v >= 0 ? palette.secondary : '#fb7185', borderRadius: v >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3] },
      })),
    }],
  }), [labels, deltas, palette.secondary]);

  return (
    <BentoWidgetShell {...props} widgetType="DivergingDeltaBar">
      {deltas.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No delta values</div>}
    </BentoWidgetShell>
  );
};

export const TopBottomSpotlightView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const items = extractRankedItems(props.data, stats);
  const top = items[0];
  const low = items[items.length - 1];

  return (
    <BentoWidgetShell {...props} widgetType="TopBottomSpotlight">
      <div className="grid grid-cols-2 gap-1.5 h-full py-0.5">
        <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-2 py-1 flex flex-col justify-center min-w-0">
          <span className="text-[8.5px] font-mono text-emerald-300 truncate">Highest · {top?.label || '—'}</span>
          <span className="text-sm font-bold font-mono text-foreground">{top ? `${top.value.toFixed(1)}${top.unit}` : '—'}</span>
        </div>
        <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-2 py-1 flex flex-col justify-center min-w-0">
          <span className="text-[8.5px] font-mono text-amber-300 truncate">Lowest · {low?.label || '—'}</span>
          <span className="text-sm font-bold font-mono text-foreground">{low ? `${low.value.toFixed(1)}${low.unit}` : '—'}</span>
        </div>
      </div>
    </BentoWidgetShell>
  );
};

export const SlopeComparisonChartView: React.FC<BentoWidgetProps> = (props) => {
  const palette = getPalette(props.domainTheme);
  const ser = extractSeries(props.data);
  let pairs: Array<{ name: string; v0: number; v1: number }> = [];

  if (Array.isArray(props.data?.nodes) && Array.isArray(props.data?.links)) {
    const startTotals: Record<string, number> = {};
    const endTotals: Record<string, number> = {};
    for (const lk of props.data.links) {
      const s = String(lk.source || '').replace(/\s*\(Start\)$/i, '');
      const t = String(lk.target || '').replace(/\s*\(End\)$/i, '');
      startTotals[s] = (startTotals[s] || 0) + Number(lk.value || 0);
      endTotals[t] = (endTotals[t] || 0) + Number(lk.value || 0);
    }
    pairs = Object.keys(startTotals).slice(0, 5).map((name) => ({
      name,
      v0: Number((startTotals[name] || 0).toFixed(1)),
      v1: Number((endTotals[name] || 0).toFixed(1)),
    }));
  } else if (ser.values.length >= 2) {
    pairs = [{ name: props.title, v0: ser.values[0], v1: ser.values[ser.values.length - 1] }];
  }

  const option = useMemo(() => ({
    legend: { show: true, top: 0, textStyle: { color: '#94a3b8', fontSize: 8.5 } },
    xAxis: { type: 'category', data: ['Start', 'End'] },
    yAxis: { type: 'value', scale: true },
    series: pairs.map((p, idx) => ({
      name: p.name,
      type: 'line',
      symbolSize: 7,
      data: [p.v0, p.v1],
      lineStyle: { width: 2.2, color: palette.seriesColors[idx % palette.seriesColors.length] },
      itemStyle: { color: palette.seriesColors[idx % palette.seriesColors.length] },
    })),
  }), [pairs, palette]);

  return (
    <BentoWidgetShell {...props} widgetType="SlopeComparisonChart">
      {pairs.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No slope endpoints</div>}
    </BentoWidgetShell>
  );
};

export const DumbbellRangePlotView: React.FC<BentoWidgetProps> = (props) => {
  const palette = getPalette(props.domainTheme);
  const cats: string[] = Array.isArray(props.data?.categories) ? props.data.categories : [];
  const boxes: number[][] = Array.isArray(props.data?.boxes) ? props.data.boxes : [];

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: cats },
    yAxis: { type: 'value', name: props.data?.unit || '', scale: true },
    series: [
      {
        name: 'Q1 (p25)',
        type: 'scatter',
        symbolSize: 8,
        data: boxes.map((b) => b[1]),
        itemStyle: { color: palette.secondary },
      },
      {
        name: 'Q3 (p75)',
        type: 'scatter',
        symbolSize: 8,
        data: boxes.map((b) => b[3]),
        itemStyle: { color: palette.tertiary },
      },
    ],
  }), [cats, boxes, props.data?.unit, palette]);

  return (
    <BentoWidgetShell {...props} widgetType="DumbbellRangePlot" badgeText="Q1 ↔ Q3">
      {boxes.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No IQR bounds</div>}
    </BentoWidgetShell>
  );
};

export const LeaderboardTableView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const items = extractRankedItems(props.data, stats).slice(0, 5);
  const maxVal = Math.max(...items.map((i) => i.value), 1);

  return (
    <BentoWidgetShell {...props} widgetType="LeaderboardTable">
      <div className="flex flex-col justify-between gap-1 h-full overflow-hidden">
        {items.map((it, idx) => (
          <div key={idx} className="flex items-center gap-2 text-[9.5px] font-mono">
            <span className="w-3 text-muted-foreground">{idx + 1}</span>
            <span className="flex-1 truncate text-foreground">{it.label}</span>
            <div className="w-16 h-1.5 rounded-full bg-muted overflow-hidden shrink-0">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${Math.max(4, (it.value / maxVal) * 100)}%`,
                  backgroundColor: it.color || palette.seriesColors[idx % palette.seriesColors.length],
                }}
              />
            </div>
            <span className="w-12 text-right font-semibold text-sky-400">{fmtNum(it.value, 1)}{it.unit}</span>
          </div>
        ))}
      </div>
    </BentoWidgetShell>
  );
};

export const LayerCoverageStackView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const items = Array.isArray(props.data)
    ? extractRankedItems(props.data, stats)
    : stats.siblingRasters.slice(0, 6).map((s: any) => ({
        label: String(s.title || s.file_name),
        value: Number(s.valid_pct ?? 100),
        unit: '%',
        color: undefined,
      }));
  const palette = getPalette(props.domainTheme);

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: items.map((i) => i.label) },
    yAxis: { type: 'value', name: '%', max: 100 },
    series: [{
      type: 'bar',
      barMaxWidth: 20,
      data: items.map((it, idx) => ({
        value: Number(it.value.toFixed(1)),
        itemStyle: { color: palette.seriesColors[idx % palette.seriesColors.length], borderRadius: [3, 3, 0, 0] },
      })),
    }],
  }), [items, palette]);

  return (
    <BentoWidgetShell {...props} widgetType="LayerCoverageStack">
      {items.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No layers</div>}
    </BentoWidgetShell>
  );
};

export const RANKING_WIDGETS: Record<string, WidgetRenderer> = {
  RankedBarChart: RankedBarChartView as WidgetRenderer,
  LollipopRankPlot: LollipopRankPlotView,
  HorizontalDotPlot: HorizontalDotPlotView,
  ParetoCumulativeBar: ParetoCumulativeBarView,
  DivergingDeltaBar: DivergingDeltaBarView,
  TopBottomSpotlight: TopBottomSpotlightView,
  SlopeComparisonChart: SlopeComparisonChartView,
  DumbbellRangePlot: DumbbellRangePlotView,
  LeaderboardTable: LeaderboardTableView,
  LayerCoverageStack: LayerCoverageStackView,
};
