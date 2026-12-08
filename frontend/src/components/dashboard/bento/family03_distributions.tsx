import React from 'react';
import { EChartBox } from '@/components/a2ui/EChartBox';
import { DistributionPlotView, getPalette } from '../ScientificWidgets';
import { BentoCard } from './BentoCard';
import { BentoWidgetProps, BentoWidgetRenderer, resolveBentoChartHeight } from './types';
import { BinDatum, extractBins, fmtVal, useLiveBentoMetrics, useLiveDataModel } from './extractors';

const BinsCurveChart: React.FC<{
  widgetType: string;
  props: BentoWidgetProps;
  buildOption: (bins: BinDatum[], unit: string, color1: string, color2: string) => any;
}> = ({ widgetType, props, buildOption }) => {
  const dm = useLiveDataModel();
  const m = useLiveBentoMetrics(props.data);
  const bins = extractBins(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 155);

  if (bins.length === 0) {
    return (
      <BentoCard widgetType={widgetType} widgetProps={props}>
        <div className="text-xs text-muted-foreground m-auto">No histogram bins available.</div>
      </BentoCard>
    );
  }

  return (
    <BentoCard widgetType={widgetType} widgetProps={props} expandable>
      <EChartBox option={buildOption(bins, m.unit, pal.primary, pal.secondary)} height={h} fill />
    </BentoCard>
  );
};

export const KdeDensityCurveView: BentoWidgetRenderer = (props) => (
  <BinsCurveChart
    widgetType="KdeDensityCurve"
    props={props}
    buildOption={(bins, unit, c1) => ({
      legend: { show: true, top: 0 },
      tooltip: { trigger: 'axis' },
      xAxis: { type: 'category', data: bins.map((b) => b.label), name: unit ? `Value (${unit})` : 'Value' },
      yAxis: { type: 'value', name: 'Density %' },
      series: [
        {
          name: 'Kernel Density (%)',
          type: 'line',
          smooth: true,
          showSymbol: false,
          data: bins.map((b) => Number(b.kde.toFixed(2))),
          lineStyle: { width: 2.2, color: c1 },
          areaStyle: { color: c1, opacity: 0.2 },
        },
      ],
    })}
  />
);

export const CumulativeCdfCurveView: BentoWidgetRenderer = (props) => (
  <BinsCurveChart
    widgetType="CumulativeCdfCurve"
    props={props}
    buildOption={(bins, unit, _c1, c2) => ({
      legend: { show: true, top: 0 },
      tooltip: { trigger: 'axis' },
      xAxis: { type: 'category', data: bins.map((b) => b.label), name: unit ? `Cutoff (${unit})` : 'Cutoff' },
      yAxis: { type: 'value', min: 0, max: 100, name: 'Cumulative %' },
      series: [
        {
          name: 'Cumulative Share (%)',
          type: 'line',
          smooth: 0.25,
          showSymbol: false,
          data: bins.map((b) => Number(b.cumPct.toFixed(1))),
          lineStyle: { width: 2.4, color: c2 },
          areaStyle: { color: c2, opacity: 0.16 },
        },
      ],
    })}
  />
);

export const PercentileLadderView: BentoWidgetRenderer = (props) => {
  const m = useLiveBentoMetrics(props.data);
  const pal = getPalette(props.domainTheme);
  const rows = [
    { lbl: 'P98', val: m.p98, pct: 98 },
    { lbl: 'P90', val: m.p90, pct: 90 },
    { lbl: '75th %', val: m.p75, pct: 75 },
    { lbl: 'Median', val: m.p50, pct: 50 },
    { lbl: '25th %', val: m.p25, pct: 25 },
    { lbl: 'P10', val: m.p10, pct: 10 },
    { lbl: 'P02', val: m.p02, pct: 2 },
  ].filter((r) => r.val !== null);

  return (
    <BentoCard widgetType="PercentileLadder" widgetProps={props}>
      <div className="flex flex-col justify-between h-full gap-1 py-0.5">
        {rows.map((r) => (
          <div key={r.lbl} className="flex items-center gap-2 text-[10.5px]">
            <span className="w-7 font-mono text-muted-foreground shrink-0">{r.lbl}</span>
            <div className="flex-1 h-2 rounded-full bg-muted overflow-hidden">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${r.pct}%`,
                  backgroundColor: r.lbl === 'P50' ? pal.secondary : pal.primary,
                }}
              />
            </div>
            <span className="w-16 text-right font-mono font-semibold text-foreground shrink-0">
              {fmtVal(r.val)} {m.unit}
            </span>
          </div>
        ))}
      </div>
    </BentoCard>
  );
};

export const QuantileStripPlotView: BentoWidgetRenderer = (props) => {
  const m = useLiveBentoMetrics(props.data);
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 140);
  const box = [m.p02 ?? 0, m.p25 ?? 0, m.p50 ?? 0, m.p75 ?? 0, m.p98 ?? 0];

  const option = {
    legend: { show: true, top: 0 },
    tooltip: { trigger: 'item' },
    xAxis: { type: 'value', name: m.unit ? `Value (${m.unit})` : 'Value', scale: true },
    yAxis: { type: 'category', name: 'Layer', data: [m.fileName] },
    series: [
      {
        name: 'Quantile Box (P02–P98)',
        type: 'boxplot',
        data: [box],
        itemStyle: { borderColor: pal.primary, color: 'rgba(56,189,248,0.22)' },
      },
      ...(m.mean !== null
        ? [{ type: 'scatter', data: [[m.mean, 0]], symbolSize: 9, itemStyle: { color: pal.secondary }, name: 'Mean' }]
        : []),
    ],
  };

  return (
    <BentoCard widgetType="QuantileStripPlot" widgetProps={props} expandable>
      <EChartBox option={option} height={h} fill />
    </BentoCard>
  );
};

export const LogScaleHistogramView: BentoWidgetRenderer = (props) => (
  <BinsCurveChart
    widgetType="LogScaleHistogram"
    props={props}
    buildOption={(bins, unit, c1) => ({
      legend: { show: true, top: 0 },
      tooltip: { trigger: 'axis' },
      xAxis: { type: 'category', data: bins.map((b) => b.label), name: unit ? `Value (${unit})` : 'Value' },
      yAxis: { type: 'log', min: 1, name: 'Count (log)' },
      series: [
        {
          name: 'Pixel Count (log)',
          type: 'bar',
          data: bins.map((b) => Math.max(1, Math.round(b.count))),
          itemStyle: { color: c1, borderRadius: [3, 3, 0, 0] },
        },
      ],
    })}
  />
);

export const TailOutlierPlotView: BentoWidgetRenderer = (props) => (
  <BinsCurveChart
    widgetType="TailOutlierPlot"
    props={props}
    buildOption={(bins, unit, c1, c2) => {
      const n = bins.length;
      return {
        legend: { show: true, top: 0 },
        tooltip: { trigger: 'axis' },
        xAxis: { type: 'category', data: bins.map((b) => b.label), name: unit ? `Interval (${unit})` : 'Interval' },
        yAxis: { type: 'value', name: 'Share %' },
        series: [
          {
            name: 'Area Share (%)',
            type: 'bar',
            data: bins.map((b, i) => ({
              value: Number(b.pct.toFixed(2)),
              itemStyle: {
                color: i < Math.floor(n * 0.15) || i >= Math.ceil(n * 0.85) ? '#f59e0b' : i === Math.floor(n / 2) ? c2 : c1,
              },
            })),
          },
        ],
      };
    }}
  />
);

export const BimodalPeakPlotView: BentoWidgetRenderer = (props) => (
  <BinsCurveChart
    widgetType="BimodalPeakPlot"
    props={props}
    buildOption={(bins, unit, c1) => ({
      legend: { show: true, top: 0 },
      tooltip: { trigger: 'axis' },
      xAxis: { type: 'category', data: bins.map((b) => b.label), name: unit ? `Value (${unit})` : 'Value' },
      yAxis: { type: 'value', name: 'Share %', max: (v: { max: number }) => Math.ceil(v.max * 1.22) },
      series: [
        {
          name: 'Area Density (%)',
          type: 'line',
          smooth: true,
          data: bins.map((b) => Number(b.pct.toFixed(2))),
          lineStyle: { color: c1, width: 2 },
          areaStyle: { color: c1, opacity: 0.16 },
          markPoint: {
            symbolSize: 34,
            itemStyle: { color: '#f59e0b' },
            label: { fontSize: 9.5, color: '#0f172a', fontWeight: 700 },
            data: [{ type: 'max', name: 'Mode Peak' }],
          },
        },
      ],
    })}
  />
);

export const ZScoreDistributionView: BentoWidgetRenderer = (props) => {
  const m = useLiveBentoMetrics(props.data);
  const mean = m.mean ?? 0;
  const std = m.std && m.std > 1e-6 ? m.std : 1;
  return (
    <BinsCurveChart
      widgetType="ZScoreDistribution"
      props={props}
      buildOption={(bins, _unit, c1) => ({
        legend: { show: true, top: 0 },
        tooltip: { trigger: 'axis' },
        xAxis: {
          type: 'category',
          data: bins.map((b) => `${((b.center - mean) / std).toFixed(1)}σ`),
          name: 'Z-Score (σ)',
        },
        yAxis: { type: 'value', name: 'Share %' },
        series: [
          {
            name: 'Area Share (%)',
            type: 'bar',
            data: bins.map((b) => Number(b.pct.toFixed(2))),
            itemStyle: { color: c1, borderRadius: [3, 3, 0, 0] },
          },
        ],
      })}
    />
  );
};

export const ValueFrequencyAreaView: BentoWidgetRenderer = (props) => (
  <BinsCurveChart
    widgetType="ValueFrequencyArea"
    props={props}
    buildOption={(bins, unit, _c1, c2) => ({
      legend: { show: true, top: 0 },
      tooltip: { trigger: 'axis' },
      xAxis: { type: 'category', data: bins.map((b) => b.label), name: unit ? `Value (${unit})` : 'Value' },
      yAxis: { type: 'value', name: 'Share %' },
      series: [
        {
          name: 'Area Share (%)',
          type: 'line',
          smooth: true,
          showSymbol: false,
          data: bins.map((b) => Number(b.pct.toFixed(2))),
          lineStyle: { color: c2, width: 2 },
          areaStyle: { color: c2, opacity: 0.25 },
        },
      ],
    })}
  />
);

export const DISTRIBUTION_WIDGETS: Record<string, BentoWidgetRenderer> = {
  DistributionPlot: DistributionPlotView,
  KdeDensityCurve: KdeDensityCurveView,
  CumulativeCdfCurve: CumulativeCdfCurveView,
  PercentileLadder: PercentileLadderView,
  QuantileStripPlot: QuantileStripPlotView,
  LogScaleHistogram: LogScaleHistogramView,
  TailOutlierPlot: TailOutlierPlotView,
  BimodalPeakPlot: BimodalPeakPlotView,
  ZScoreDistribution: ZScoreDistributionView,
  ValueFrequencyArea: ValueFrequencyAreaView,
};
