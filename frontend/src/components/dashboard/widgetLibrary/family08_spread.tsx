import React, { useMemo } from 'react';
import { EChartBox } from '@/components/a2ui/EChartBox';
import { BoxViolinPlotView, getPalette } from '../ScientificWidgets';
import { BentoWidgetShell } from './BentoWidgetShell';
import { BentoWidgetProps, WidgetRenderer } from './types';
import { fmtNum, useLiveActiveFileStats } from './dataExtractors';

function extractBoxGroups(data: any, stats: ReturnType<typeof useLiveActiveFileStats>) {
  if (Array.isArray(data?.categories) && Array.isArray(data?.boxes) && data.boxes.length > 0) {
    return {
      categories: data.categories.map(String),
      boxes: data.boxes as number[][],
      means: Array.isArray(data.means) ? (data.means as number[]) : [],
      unit: String(data.unit ?? stats.unit ?? ''),
    };
  }
  if (stats.min !== null && stats.max !== null) {
    const p25 = stats.median !== null && stats.iqr !== null ? stats.median - stats.iqr * 0.5 : stats.p2 ?? stats.min;
    const p75 = stats.median !== null && stats.iqr !== null ? stats.median + stats.iqr * 0.5 : stats.p98 ?? stats.max;
    return {
      categories: [stats.title],
      boxes: [[stats.p2 ?? stats.min, p25, stats.median ?? stats.mean ?? 0, p75, stats.p98 ?? stats.max]],
      means: stats.mean !== null ? [stats.mean] : [],
      unit: stats.unit,
    };
  }
  return { categories: [] as string[], boxes: [] as number[][], means: [] as number[], unit: stats.unit };
}

export const HorizontalBoxPlotView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const g = extractBoxGroups(props.data, stats);
  const palette = getPalette(props.domainTheme);
  const medians = g.boxes.map((b) => b[2] ?? 0);

  const option = useMemo(() => ({
    grid: { left: 8, right: 16, top: 8, bottom: 14, containLabel: true },
    xAxis: { type: 'value', name: g.unit || '', scale: true },
    yAxis: { type: 'category', data: g.categories, axisLabel: { color: '#cbd5e1', fontSize: 9, width: 90, overflow: 'truncate' } },
    series: [
      {
        name: 'Median',
        type: 'bar',
        barMaxWidth: 14,
        data: medians,
        itemStyle: { color: palette.primary, opacity: 0.75, borderRadius: [0, 3, 3, 0] },
      },
      {
        name: 'p95',
        type: 'scatter',
        symbolSize: 7,
        data: g.boxes.map((b) => b[4] ?? b[3] ?? 0),
        itemStyle: { color: palette.tertiary },
      },
    ],
  }), [g, medians, palette]);

  return (
    <BentoWidgetShell {...props} widgetType="HorizontalBoxPlot" badgeText={g.unit || undefined}>
      {g.boxes.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No spread groups</div>}
    </BentoWidgetShell>
  );
};

export const IqrWhiskerStripView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const g = extractBoxGroups(props.data, stats);
  const palette = getPalette(props.domainTheme);

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: g.categories },
    yAxis: { type: 'value', name: g.unit || '', scale: true },
    series: [{
      type: 'boxplot',
      data: g.boxes,
      itemStyle: { color: 'rgba(45,212,191,0.22)', borderColor: palette.secondary, borderWidth: 1.5 },
    }],
  }), [g, palette.secondary]);

  return (
    <BentoWidgetShell {...props} widgetType="IqrWhiskerStrip">
      {g.boxes.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 135} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No IQR groups</div>}
    </BentoWidgetShell>
  );
};

export const MeanStdErrorBarsView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const g = extractBoxGroups(props.data, stats);
  const palette = getPalette(props.domainTheme);
  const centers = g.boxes.map((b, i) => g.means[i] ?? b[2] ?? 0);

  const option = useMemo(() => ({
    legend: { show: true, top: 0, textStyle: { color: '#94a3b8', fontSize: 8.5 } },
    xAxis: { type: 'category', data: g.categories },
    yAxis: { type: 'value', name: g.unit || '', scale: true },
    series: [
      { name: 'Mean', type: 'bar', barMaxWidth: 20, data: centers, itemStyle: { color: palette.primary, opacity: 0.7 } },
      { name: 'Q3 Upper', type: 'line', data: g.boxes.map((b) => b[3] ?? 0), lineStyle: { color: palette.tertiary, type: 'dashed' } },
      { name: 'Q1 Lower', type: 'line', data: g.boxes.map((b) => b[1] ?? 0), lineStyle: { color: palette.secondary, type: 'dashed' } },
    ],
  }), [g, centers, palette]);

  return (
    <BentoWidgetShell {...props} widgetType="MeanStdErrorBars">
      {g.boxes.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No group means</div>}
    </BentoWidgetShell>
  );
};

export const QuadrantCompareGridView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const g = extractBoxGroups(props.data, stats);

  return (
    <BentoWidgetShell {...props} widgetType="QuadrantCompareGrid" badgeText={g.unit || undefined}>
      <div className="grid grid-cols-2 grid-rows-2 gap-1.5 h-full">
        {g.categories.slice(0, 4).map((cat: string, idx: number) => {
          const b = g.boxes[idx] || [0, 0, 0, 0, 0];
          return (
            <div key={cat} className="rounded-lg bg-muted border border-border px-2 py-1 flex flex-col justify-center">
              <div className="flex items-center justify-between text-[8.5px] font-mono text-muted-foreground">
                <span>{cat}</span>
                <span>p95 {fmtNum(b[4], 1)}</span>
              </div>
              <div className="text-xs font-bold font-mono text-sky-400">
                {fmtNum(b[2], 2)} {g.unit}
              </div>
            </div>
          );
        })}
      </div>
    </BentoWidgetShell>
  );
};

export const OutlierFencePlotView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const g = extractBoxGroups(props.data, stats);
  const palette = getPalette(props.domainTheme);

  const option = useMemo(() => ({
    legend: { show: true, top: 0, textStyle: { color: '#94a3b8', fontSize: 8.5 } },
    xAxis: { type: 'category', data: g.categories },
    yAxis: { type: 'value', name: g.unit || '', scale: true },
    series: [
      { name: 'p95 Upper Fence', type: 'scatter', symbol: 'triangle', symbolSize: 8, data: g.boxes.map((b) => b[4] ?? 0), itemStyle: { color: '#f43f5e' } },
      { name: 'Median', type: 'line', data: g.boxes.map((b) => b[2] ?? 0), lineStyle: { color: palette.primary, width: 2 } },
      { name: 'p05 Lower Fence', type: 'scatter', symbol: 'triangle', symbolSize: 8, data: g.boxes.map((b) => b[0] ?? 0), itemStyle: { color: palette.secondary } },
    ],
  }), [g, palette]);

  return (
    <BentoWidgetShell {...props} widgetType="OutlierFencePlot">
      {g.boxes.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No fence data</div>}
    </BentoWidgetShell>
  );
};

export const MedianMeanGapCardView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const diff = stats.mean !== null && stats.median !== null ? stats.mean - stats.median : 0;

  return (
    <BentoWidgetShell {...props} widgetType="MedianMeanGapCard">
      <div className="flex flex-col justify-between h-full py-0.5">
        <span className="text-[9px] font-mono text-muted-foreground">Mean − Median</span>
        <div className={`text-lg font-bold font-mono ${diff >= 0 ? 'text-amber-300' : 'text-sky-400'}`}>
          {`${diff >= 0 ? '+' : ''}${fmtNum(diff)} ${stats.unit}`.trim()}
        </div>
        <span className="text-[8.5px] font-mono text-muted-foreground truncate">
          Med {fmtNum(stats.median)} · Mean {fmtNum(stats.mean)}
        </span>
      </div>
    </BentoWidgetShell>
  );
};

export const DispersionRadarView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const g = extractBoxGroups(props.data, stats);
  const sectors: any[] = Array.isArray(props.data?.sectors) ? props.data.sectors : [];

  const indicators = sectors.length >= 3
    ? sectors.map((s) => ({ name: String(s.direction || s.label), max: Math.max(...sectors.map((x) => Number(x.pct ?? x.value ?? 1)), 10) }))
    : g.categories.map((c: string, idx: number) => ({ name: c, max: Math.max(...g.boxes.map((b) => b[4] || b[2] || 1), 10) || idx + 1 }));

  const medVals = sectors.length >= 3
    ? sectors.map((s) => Number(s.pct ?? s.value ?? 0))
    : g.boxes.map((b) => Number(b[2] ?? 0));

  const option = useMemo(() => ({
    radar: {
      indicator: indicators,
      radius: '64%',
      axisName: { color: '#94a3b8', fontSize: 9 },
      splitArea: { areaStyle: { color: ['rgba(148,163,184,0.04)', 'rgba(148,163,184,0.08)'] } },
    },
    series: [{
      type: 'radar',
      data: [{
        value: medVals,
        name: props.title,
        lineStyle: { color: palette.primary, width: 2 },
        areaStyle: { color: palette.primary, opacity: 0.25 },
      }],
    }],
  }), [indicators, medVals, props.title, palette.primary]);

  return (
    <BentoWidgetShell {...props} widgetType="DispersionRadar">
      {indicators.length >= 3 ? <EChartBox option={option} fill height={props.isModal ? 420 : 145} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">Need at least 3 groups</div>}
    </BentoWidgetShell>
  );
};

export const BandSpreadRibbonView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const g = extractBoxGroups(props.data, stats);
  const palette = getPalette(props.domainTheme);

  const option = useMemo(() => ({
    legend: { show: true, top: 0, textStyle: { color: '#94a3b8', fontSize: 8.5 } },
    xAxis: { type: 'category', data: g.categories },
    yAxis: { type: 'value', name: g.unit || '', scale: true },
    series: [
      { name: 'Q3 (75%)', type: 'line', smooth: true, data: g.boxes.map((b) => b[3] ?? 0), lineStyle: { color: palette.tertiary, width: 1.5 }, areaStyle: { color: palette.tertiary, opacity: 0.12 } },
      { name: 'Median', type: 'line', smooth: true, data: g.boxes.map((b) => b[2] ?? 0), lineStyle: { color: palette.primary, width: 2.3 } },
      { name: 'Q1 (25%)', type: 'line', smooth: true, data: g.boxes.map((b) => b[1] ?? 0), lineStyle: { color: palette.secondary, width: 1.5 } },
    ],
  }), [g, palette]);

  return (
    <BentoWidgetShell {...props} widgetType="BandSpreadRibbon">
      {g.boxes.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No spread bands</div>}
    </BentoWidgetShell>
  );
};

export const QuartileSummaryTableView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const g = extractBoxGroups(props.data, stats);

  return (
    <BentoWidgetShell {...props} widgetType="QuartileSummaryTable">
      <div className="overflow-auto h-full text-[9px] font-mono">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              <th className="text-left p-1">Group</th>
              <th className="text-right p-1">p05</th>
              <th className="text-right p-1">Med</th>
              <th className="text-right p-1">p95</th>
            </tr>
          </thead>
          <tbody>
            {g.categories.slice(0, 6).map((cat: string, idx: number) => {
              const b = g.boxes[idx] || [0, 0, 0, 0, 0];
              return (
                <tr key={cat} className="border-b border-border/50">
                  <td className="p-1 text-foreground truncate max-w-[90px]">{cat}</td>
                  <td className="p-1 text-right text-muted-foreground">{fmtNum(b[0], 1)}</td>
                  <td className="p-1 text-right text-sky-400 font-semibold">{fmtNum(b[2], 1)}</td>
                  <td className="p-1 text-right text-amber-300">{fmtNum(b[4], 1)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </BentoWidgetShell>
  );
};

export const SPREAD_WIDGETS: Record<string, WidgetRenderer> = {
  BoxViolinPlot: BoxViolinPlotView as WidgetRenderer,
  HorizontalBoxPlot: HorizontalBoxPlotView,
  IqrWhiskerStrip: IqrWhiskerStripView,
  MeanStdErrorBars: MeanStdErrorBarsView,
  QuadrantCompareGrid: QuadrantCompareGridView,
  OutlierFencePlot: OutlierFencePlotView,
  MedianMeanGapCard: MedianMeanGapCardView,
  DispersionRadar: DispersionRadarView,
  BandSpreadRibbon: BandSpreadRibbonView,
  QuartileSummaryTable: QuartileSummaryTableView,
};
