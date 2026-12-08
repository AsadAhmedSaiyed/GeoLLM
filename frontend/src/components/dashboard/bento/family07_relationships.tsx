import React from 'react';
import { EChartBox } from '@/components/a2ui/EChartBox';
import { ComboBarLineView, getPalette, ScatterRegressionView } from '../ScientificWidgets';
import { BentoCard } from './BentoCard';
import { BentoWidgetProps, BentoWidgetRenderer, resolveBentoChartHeight } from './types';
import { extractBins, extractScatter, fmtVal, useLiveDataModel } from './extractors';

const ScatterViewBase: React.FC<{
  widgetType: string;
  props: BentoWidgetProps;
  buildOption: (
    sc: ReturnType<typeof extractScatter>,
    colors: string[]
  ) => any;
}> = ({ widgetType, props, buildOption }) => {
  const dm = useLiveDataModel();
  const sc = extractScatter(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 160);

  if (sc.points.length === 0) {
    return (
      <BentoCard widgetType={widgetType} widgetProps={props}>
        <div className="text-xs text-muted-foreground m-auto">No bivariate scatter samples available.</div>
      </BentoCard>
    );
  }
  return (
    <BentoCard
      widgetType={widgetType}
      widgetProps={props}
      expandable
      badgeText={sc.rSquared !== null ? `R2 ${fmtVal(sc.rSquared, 2)}` : undefined}
    >
      <EChartBox option={buildOption(sc, pal.seriesColors)} height={h} fill />
    </BentoCard>
  );
};

export const ResidualScatterPlotView: BentoWidgetRenderer = (props) => (
  <ScatterViewBase
    widgetType="ResidualScatterPlot"
    props={props}
    buildOption={(sc, colors) => {
      const slope = sc.slope ?? 0;
      const intercept = sc.intercept ?? 0;
      const res = sc.points.map(([x, y]) => [x, Number((y - (slope * x + intercept)).toFixed(3))]);
      return {
        legend: { show: true, top: 0 },
        tooltip: { trigger: 'item' },
        xAxis: { type: 'value', name: sc.xLabel, scale: true },
        yAxis: { type: 'value', name: `Residual (${sc.yLabel})` },
        series: [{ name: 'Regression Residual', type: 'scatter', symbolSize: 5, data: res, itemStyle: { color: colors[1], opacity: 0.7 } }],
      };
    }}
  />
);

export const HexDensityScatterView: BentoWidgetRenderer = (props) => (
  <ScatterViewBase
    widgetType="HexDensityScatter"
    props={props}
    buildOption={(sc, colors) => {
      const xs = sc.points.map((p) => p[0]);
      const ys = sc.points.map((p) => p[1]);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const gx = 8;
      const gy = 8;
      const counts = new Map<string, number>();
      sc.points.forEach(([x, y]) => {
        const cx = Math.min(gx - 1, Math.floor(((x - minX) / Math.max(1e-9, maxX - minX)) * gx));
        const cy = Math.min(gy - 1, Math.floor(((y - minY) / Math.max(1e-9, maxY - minY)) * gy));
        const k = `${cx}:${cy}`;
        counts.set(k, (counts.get(k) || 0) + 1);
      });
      const cells = Array.from(counts.entries()).map(([k, v]) => {
        const [cx, cy] = k.split(':').map(Number);
        return [cx, cy, v];
      });
      return {
        tooltip: { trigger: 'item' },
        xAxis: { type: 'category', data: Array.from({ length: gx }, (_, i) => `B${i + 1}`), name: sc.xLabel },
        yAxis: { type: 'category', data: Array.from({ length: gy }, (_, i) => `Y${i + 1}`), name: sc.yLabel },
        visualMap: { min: 1, max: Math.max(...cells.map((c) => c[2]), 2), show: false, inRange: { color: ['#0f172a', colors[0], colors[2] || colors[1]] } },
        series: [{ name: 'Sample Density', type: 'heatmap', data: cells }],
      };
    }}
  />
);

export const DualAxisComparisonView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const bins = extractBins(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 155);

  if (bins.length === 0) {
    return (
      <BentoCard widgetType="DualAxisComparison" widgetProps={props} expandable={false}>
        <div className="text-xs text-muted-foreground m-auto">No bin distribution data available.</div>
      </BentoCard>
    );
  }

  return (
    <BentoCard widgetType="DualAxisComparison" widgetProps={props} expandable>
      <EChartBox
        height={h}
        fill
        option={{
          tooltip: { trigger: 'axis' },
          legend: { show: true, top: 0 },
          xAxis: { type: 'category', name: 'Interval', data: bins.map((b) => b.label) },
          yAxis: [
            { type: 'value', name: 'Density %' },
            { type: 'value', min: 0, max: 100, name: 'Cumulative %' },
          ],
          series: [
            { name: 'Density %', type: 'bar', data: bins.map((b) => Number(b.pct.toFixed(1))), itemStyle: { color: pal.primary } },
            { name: 'Cumulative %', type: 'line', yAxisIndex: 1, smooth: true, data: bins.map((b) => Number(b.cumPct.toFixed(1))), lineStyle: { color: pal.secondary, width: 2 } },
          ],
        }}
      />
    </BentoCard>
  );
};

export const BubbleCorrelationView: BentoWidgetRenderer = (props) => (
  <ScatterViewBase
    widgetType="BubbleCorrelation"
    props={props}
    buildOption={(sc, colors) => ({
      legend: { show: true, top: 0 },
      tooltip: { trigger: 'item' },
      xAxis: { type: 'value', name: sc.xLabel, scale: true },
      yAxis: { type: 'value', name: sc.yLabel, scale: true },
      series: [
        {
          name: `${sc.yLabel} vs ${sc.xLabel}`,
          type: 'effectScatter',
          data: sc.points.slice(0, 60),
          symbolSize: (d: number[]) => Math.max(5, Math.min(16, Math.abs(d[1]) * 0.4 + 5)),
          itemStyle: { color: colors[0], opacity: 0.72 },
        },
      ],
    })}
  />
);

export const SlopeChangeGraphView: BentoWidgetRenderer = (props) => (
  <ScatterViewBase
    widgetType="SlopeChangeGraph"
    props={props}
    buildOption={(sc, colors) => {
      const sorted = [...sc.points].sort((a, b) => a[0] - b[0]);
      const q = Math.max(1, Math.floor(sorted.length / 4));
      const low = sorted.slice(0, q);
      const high = sorted.slice(-q);
      const avg = (arr: Array<[number, number]>, idx: 0 | 1) =>
        arr.reduce((a, p) => a + p[idx], 0) / Math.max(1, arr.length);
      return {
        legend: { show: true, top: 0 },
        tooltip: { trigger: 'axis' },
        xAxis: { type: 'category', name: `${sc.xLabel} Regime`, data: [`Low ${sc.xLabel}`, `High ${sc.xLabel}`] },
        yAxis: { type: 'value', name: sc.yLabel, scale: true },
        series: [
          {
            name: `Mean ${sc.yLabel}`,
            type: 'line',
            symbolSize: 9,
            data: [Number(avg(low, 1).toFixed(2)), Number(avg(high, 1).toFixed(2))],
            lineStyle: { color: colors[0], width: 2.5 },
            itemStyle: { color: colors[1] },
          },
        ],
      };
    }}
  />
);

export const BivariateContourPlotView: BentoWidgetRenderer = (props) => (
  <ScatterViewBase
    widgetType="BivariateContourPlot"
    props={props}
    buildOption={(sc, colors) => {
      const sorted = [...sc.points].sort((a, b) => a[0] - b[0]);
      const buckets = 8;
      const step = Math.max(1, Math.floor(sorted.length / buckets));
      const xLbls: string[] = [];
      const meds: number[] = [];
      for (let i = 0; i < sorted.length; i += step) {
        const chunk = sorted.slice(i, i + step);
        if (!chunk.length) continue;
        const ys = chunk.map((p) => p[1]).sort((a, b) => a - b);
        xLbls.push(fmtVal(chunk[Math.floor(chunk.length / 2)][0], 1));
        meds.push(Number(ys[Math.floor(ys.length / 2)].toFixed(2)));
      }
      return {
        legend: { show: true, top: 0 },
        tooltip: { trigger: 'axis' },
        xAxis: { type: 'category', data: xLbls, name: sc.xLabel },
        yAxis: { type: 'value', name: sc.yLabel, scale: true },
        series: [{ name: `Median ${sc.yLabel}`, type: 'line', smooth: true, data: meds, lineStyle: { color: colors[0], width: 2.4 }, areaStyle: { color: colors[0], opacity: 0.16 } }],
      };
    }}
  />
);

export const QuadrantScatterPlotView: BentoWidgetRenderer = (props) => (
  <ScatterViewBase
    widgetType="QuadrantScatterPlot"
    props={props}
    buildOption={(sc, colors) => {
      const xs = [...sc.points.map((p) => p[0])].sort((a, b) => a - b);
      const ys = [...sc.points.map((p) => p[1])].sort((a, b) => a - b);
      const medX = xs[Math.floor(xs.length / 2)] || 0;
      const medY = ys[Math.floor(ys.length / 2)] || 0;
      return {
        legend: { show: true, top: 0 },
        tooltip: { trigger: 'item' },
        xAxis: { type: 'value', name: sc.xLabel, scale: true },
        yAxis: { type: 'value', name: sc.yLabel, scale: true },
        series: [
          {
            name: `${sc.yLabel} vs ${sc.xLabel}`,
            type: 'scatter',
            symbolSize: 5.5,
            data: sc.points,
            itemStyle: { color: colors[0], opacity: 0.72 },
            markLine: {
              silent: true,
              symbol: ['none', 'none'],
              lineStyle: { type: 'dashed', color: colors[2] || '#f59e0b', width: 1.5 },
              label: {
                show: true,
                fontSize: 9.5,
                fontWeight: 600,
                color: '#e2e8f0',
                backgroundColor: 'rgba(11, 15, 23, 0.88)',
                borderColor: 'rgba(148, 163, 184, 0.35)',
                borderWidth: 1,
                borderRadius: 3,
                padding: [2, 5],
              },
              data: [
                {
                  xAxis: medX,
                  label: {
                    position: 'insideEndBottom',
                    formatter: `Median ${Number(medX).toFixed(1)}`,
                  },
                },
                {
                  yAxis: medY,
                  label: {
                    position: 'insideEndTop',
                    formatter: `Median ${Number(medY).toFixed(1)}`,
                  },
                },
              ],
            },
          },
        ],
      };
    }}
  />
);

export const BandRatioScatterView: BentoWidgetRenderer = (props) => (
  <ScatterViewBase
    widgetType="BandRatioScatter"
    props={props}
    buildOption={(sc, colors) => {
      const ratioPts = sc.points
        .filter(([x]) => Math.abs(x) > 1e-6)
        .map(([x, y]) => [x, Number((y / x).toFixed(3))]);
      return {
        legend: { show: true, top: 0 },
        tooltip: { trigger: 'item' },
        xAxis: { type: 'value', name: sc.xLabel, scale: true },
        yAxis: { type: 'value', name: 'Y/X Ratio', scale: true },
        series: [{ name: `${sc.yLabel} / ${sc.xLabel}`, type: 'scatter', symbolSize: 5, data: ratioPts, itemStyle: { color: colors[1], opacity: 0.72 } }],
      };
    }}
  />
);

export const RELATIONSHIP_WIDGETS: Record<string, BentoWidgetRenderer> = {
  ScatterRegression: ScatterRegressionView,
  ComboBarLine: ComboBarLineView,
  ResidualScatterPlot: ResidualScatterPlotView,
  HexDensityScatter: HexDensityScatterView,
  DualAxisComparison: DualAxisComparisonView,
  BubbleCorrelation: BubbleCorrelationView,
  SlopeChangeGraph: SlopeChangeGraphView,
  BivariateContourPlot: BivariateContourPlotView,
  QuadrantScatterPlot: QuadrantScatterPlotView,
  BandRatioScatter: BandRatioScatterView,
};
