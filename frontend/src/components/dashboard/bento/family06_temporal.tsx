import React from 'react';
import { EChartBox } from '@/components/a2ui/EChartBox';
import { getPalette, TemporalAnimationPlayerView, TimeSeriesPlotView } from '../ScientificWidgets';
import { BentoCard } from './BentoCard';
import { BentoWidgetProps, BentoWidgetRenderer, resolveBentoChartHeight } from './types';
import { extractSeries, fmtVal, useLiveDataModel } from './extractors';

const SeriesViewBase: React.FC<{
  widgetType: string;
  props: BentoWidgetProps;
  buildOption: (labels: string[], values: number[], unit: string, colors: string[]) => any;
}> = ({ widgetType, props, buildOption }) => {
  const dm = useLiveDataModel();
  const { labels, values, unit } = extractSeries(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 155);

  if (values.length === 0) {
    return (
      <BentoCard widgetType={widgetType} widgetProps={props}>
        <div className="text-xs text-muted-foreground m-auto">No sequential series data available.</div>
      </BentoCard>
    );
  }
  return (
    <BentoCard widgetType={widgetType} widgetProps={props} expandable>
      <EChartBox option={buildOption(labels, values, unit, pal.seriesColors)} height={h} fill />
    </BentoCard>
  );
};

export const StepChangeSeriesView: BentoWidgetRenderer = (props) => (
  <SeriesViewBase
    widgetType="StepChangeSeries"
    props={props}
    buildOption={(labels, values, unit, colors) => ({
      legend: { show: true, top: 0 },
      tooltip: { trigger: 'axis' },
      xAxis: { type: 'category', name: 'Period / Position', data: labels },
      yAxis: { type: 'value', name: unit || 'Value', scale: true },
      series: [{ name: unit ? `Measured (${unit})` : 'Measured Value', type: 'line', step: 'middle', data: values, lineStyle: { color: colors[0], width: 2 }, areaStyle: { color: colors[0], opacity: 0.14 } }],
    })}
  />
);

export const AnomalyBandSeriesView: BentoWidgetRenderer = (props) => (
  <SeriesViewBase
    widgetType="AnomalyBandSeries"
    props={props}
    buildOption={(labels, values, unit, colors) => {
      const mean = values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
      const deltas = values.map((v) => Number((v - mean).toFixed(3)));
      return {
        legend: { show: true, top: 0 },
        tooltip: { trigger: 'axis' },
        xAxis: { type: 'category', name: 'Period / Position', data: labels },
        yAxis: { type: 'value', name: unit ? `Δ (${unit})` : 'Δ vs Mean' },
        series: [
          {
            name: 'Deviation vs Mean',
            type: 'bar',
            data: deltas.map((d) => ({
              value: d,
              itemStyle: { color: d >= 0 ? colors[0] : colors[5] || '#f43f5e' },
            })),
          },
        ],
      };
    }}
  />
);

export const CumulativeTrajectoryView: BentoWidgetRenderer = (props) => (
  <SeriesViewBase
    widgetType="CumulativeTrajectory"
    props={props}
    buildOption={(labels, values, unit, colors) => {
      let acc = 0;
      const cum = values.map((v) => {
        acc += v;
        return Number(acc.toFixed(2));
      });
      return {
        legend: { show: true, top: 0 },
        tooltip: { trigger: 'axis' },
        xAxis: { type: 'category', name: 'Period / Position', data: labels },
        yAxis: { type: 'value', name: unit ? `Cum ${unit}` : 'Cumulative', scale: true },
        series: [{ name: unit ? `Cumulative (${unit})` : 'Cumulative Total', type: 'line', smooth: true, showSymbol: false, data: cum, lineStyle: { color: colors[1], width: 2.2 }, areaStyle: { color: colors[1], opacity: 0.18 } }],
      };
    }}
  />
);

export const PeriodDeltaBarsView: BentoWidgetRenderer = (props) => (
  <SeriesViewBase
    widgetType="PeriodDeltaBars"
    props={props}
    buildOption={(labels, values, unit, colors) => {
      const deltas = values.map((v, i) => (i === 0 ? 0 : Number((v - values[i - 1]).toFixed(3))));
      return {
        legend: { show: true, top: 0 },
        tooltip: { trigger: 'axis' },
        xAxis: { type: 'category', name: 'Period / Position', data: labels },
        yAxis: { type: 'value', name: unit ? `Step Δ (${unit})` : 'Step Δ' },
        series: [
          {
            name: 'Step Change (Δ)',
            type: 'bar',
            data: deltas.map((d) => ({ value: d, itemStyle: { color: d >= 0 ? colors[0] : '#f43f5e' } })),
          },
        ],
      };
    }}
  />
);

export const RollingMeanSeriesView: BentoWidgetRenderer = (props) => (
  <SeriesViewBase
    widgetType="RollingMeanSeries"
    props={props}
    buildOption={(labels, values, unit, colors) => {
      const smoothed = values.map((_, i) => {
        const s = Math.max(0, i - 1);
        const e = Math.min(values.length, i + 2);
        const slice = values.slice(s, e);
        return Number((slice.reduce((a, b) => a + b, 0) / Math.max(1, slice.length)).toFixed(3));
      });
      return {
        tooltip: { trigger: 'axis' },
        legend: { show: true, top: 0 },
        xAxis: { type: 'category', name: 'Period / Position', data: labels },
        yAxis: { type: 'value', name: unit || 'Value', scale: true },
        series: [
          { name: 'Observed', type: 'line', showSymbol: false, data: values, lineStyle: { color: colors[0], width: 1.5, opacity: 0.55 } },
          { name: '3-Pt Mean', type: 'line', smooth: true, showSymbol: false, data: smoothed, lineStyle: { color: colors[1], width: 2.5 } },
        ],
      };
    }}
  />
);

export const CalendarIntensityStripView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const { labels, values, unit } = extractSeries(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const min = Math.min(...values, 0);
  const max = Math.max(...values, 1);
  const span = max > min ? max - min : 1;

  return (
    <BentoCard widgetType="CalendarIntensityStrip" widgetProps={props}>
      <div className="flex flex-col justify-center h-full gap-2">
        <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${Math.min(16, Math.max(1, values.length))}, minmax(0, 1fr))` }}>
          {values.slice(0, 16).map((v, i) => {
            const norm = Math.max(0.18, (v - min) / span);
            return (
              <div
                key={i}
                className="h-9 rounded-sm transition-opacity"
                style={{ backgroundColor: pal.primary, opacity: norm }}
                title={`${labels[i]}: ${fmtVal(v)} ${unit}`}
              />
            );
          })}
        </div>
        <div className="flex justify-between text-[9.5px] font-mono text-muted-foreground">
          <span>{labels[0] || ''} (Min {fmtVal(min)})</span>
          <span>{labels[labels.length - 1] || ''} (Max {fmtVal(max)} {unit})</span>
        </div>
      </div>
    </BentoCard>
  );
};

export const PhaseComparisonLinesView: BentoWidgetRenderer = (props) => (
  <SeriesViewBase
    widgetType="PhaseComparisonLines"
    props={props}
    buildOption={(_labels, values, unit, colors) => {
      const mid = Math.max(1, Math.floor(values.length / 2));
      const first = values.slice(0, mid);
      const second = values.slice(mid);
      const steps = Array.from({ length: Math.max(first.length, second.length) }, (_, i) => `#${i + 1}`);
      return {
        tooltip: { trigger: 'axis' },
        legend: { show: true, top: 0 },
        xAxis: { type: 'category', name: 'Window Step', data: steps },
        yAxis: { type: 'value', name: unit || 'Value', scale: true },
        series: [
          { name: 'Early Half', type: 'line', smooth: true, data: first, lineStyle: { color: colors[0], width: 2 } },
          { name: 'Late Half', type: 'line', smooth: true, data: second, lineStyle: { color: colors[2] || colors[1], width: 2 } },
        ],
      };
    }}
  />
);

export const VelocityRateChartView: BentoWidgetRenderer = (props) => (
  <SeriesViewBase
    widgetType="VelocityRateChart"
    props={props}
    buildOption={(labels, values, unit, colors) => {
      const rate = values.map((v, i) => (i === 0 ? 0 : Number((v - values[i - 1]).toFixed(3))));
      return {
        legend: { show: true, top: 0 },
        tooltip: { trigger: 'axis' },
        xAxis: { type: 'category', name: 'Period / Position', data: labels },
        yAxis: { type: 'value', name: unit ? `Rate (${unit})` : 'Rate' },
        series: [
          {
            name: 'Rate of Change',
            type: 'line',
            smooth: 0.25,
            data: rate,
            lineStyle: { color: colors[1], width: 2 },
            areaStyle: { color: colors[1], opacity: 0.16 },
          },
        ],
      };
    }}
  />
);

export const TEMPORAL_WIDGETS: Record<string, BentoWidgetRenderer> = {
  TimeSeriesPlot: TimeSeriesPlotView,
  TemporalAnimationPlayer: TemporalAnimationPlayerView,
  StepChangeSeries: StepChangeSeriesView,
  AnomalyBandSeries: AnomalyBandSeriesView,
  CumulativeTrajectory: CumulativeTrajectoryView,
  PeriodDeltaBars: PeriodDeltaBarsView,
  RollingMeanSeries: RollingMeanSeriesView,
  CalendarIntensityStrip: CalendarIntensityStripView,
  PhaseComparisonLines: PhaseComparisonLinesView,
  VelocityRateChart: VelocityRateChartView,
};
