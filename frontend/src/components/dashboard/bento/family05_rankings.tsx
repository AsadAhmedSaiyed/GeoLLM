import React from 'react';
import { EChartBox } from '@/components/a2ui/EChartBox';
import { getPalette, RankedBarChartView } from '../ScientificWidgets';
import { BentoCard } from './BentoCard';
import { BentoWidgetProps, BentoWidgetRenderer, resolveBentoChartHeight } from './types';
import { CategoryDatum, extractCategories, fmtVal, useLiveDataModel } from './extractors';

const RankedChartBase: React.FC<{
  widgetType: string;
  props: BentoWidgetProps;
  buildOption: (cats: CategoryDatum[], colors: string[]) => any;
}> = ({ widgetType, props, buildOption }) => {
  const dm = useLiveDataModel();
  const cats = extractCategories(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 160);

  if (cats.length === 0) {
    return (
      <BentoCard widgetType={widgetType} widgetProps={props}>
        <div className="text-xs text-muted-foreground m-auto">No ranked breakdown available.</div>
      </BentoCard>
    );
  }
  return (
    <BentoCard widgetType={widgetType} widgetProps={props} expandable>
      <EChartBox option={buildOption(cats.slice(0, 8), pal.seriesColors)} height={h} fill />
    </BentoCard>
  );
};

export const LollipopRankingView: BentoWidgetRenderer = (props) => (
  <RankedChartBase
    widgetType="LollipopRanking"
    props={props}
    buildOption={(cats, colors) => {
      const rev = [...cats].reverse();
      return {
        legend: { show: true, top: 0 },
        tooltip: { trigger: 'axis' },
        xAxis: { type: 'value', name: 'Area Share (%)' },
        yAxis: { type: 'category', name: 'Class', data: rev.map((c) => c.name) },
        series: [
          { name: 'Stem', type: 'bar', barWidth: 3, tooltip: { show: false }, data: rev.map((c) => c.pct), itemStyle: { color: colors[0] } },
          { name: 'Share (%)', type: 'scatter', symbolSize: 9, data: rev.map((c) => c.pct), itemStyle: { color: colors[1] } },
        ],
      };
    }}
  />
);

export const DumbbellComparisonView: BentoWidgetRenderer = (props) => (
  <RankedChartBase
    widgetType="DumbbellComparison"
    props={props}
    buildOption={(cats, colors) => {
      const rev = [...cats].reverse();
      const equalShare = 100 / Math.max(1, cats.length);
      return {
        tooltip: { trigger: 'axis' },
        legend: { show: true, top: 0 },
        xAxis: { type: 'value', name: 'Share %' },
        yAxis: { type: 'category', name: 'Class', data: rev.map((c) => c.name) },
        series: [
          {
            name: 'Mean Share',
            type: 'scatter',
            symbolSize: 7,
            data: rev.map(() => Number(equalShare.toFixed(1))),
            itemStyle: { color: '#64748b' },
          },
          {
            name: 'Observed %',
            type: 'scatter',
            symbolSize: 10,
            data: rev.map((c) => c.pct),
            itemStyle: { color: colors[0] },
          },
        ],
      };
    }}
  />
);

export const TopBottomContrastView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const cats = extractCategories(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const pair = cats.length > 4 ? [...cats.slice(0, 2), ...cats.slice(-2)] : cats;

  return (
    <BentoCard widgetType="TopBottomContrast" widgetProps={props}>
      <div className="flex flex-col justify-between h-full gap-1.5">
        {pair.map((c, idx) => (
          <div key={c.name} className="flex items-center gap-2 text-[10.5px]">
            <span className="w-24 truncate text-foreground">{c.name}</span>
            <div className="flex-1 h-2 rounded-full bg-muted overflow-hidden">
              <div
                className="h-full rounded-full"
                style={{ width: `${Math.min(100, c.pct)}%`, backgroundColor: idx < 2 ? pal.primary : pal.tertiary }}
              />
            </div>
            <span className="w-11 text-right font-mono font-semibold text-foreground">{fmtVal(c.pct, 1)}%</span>
          </div>
        ))}
      </div>
    </BentoCard>
  );
};

export const HorizontalDotPlotView: BentoWidgetRenderer = (props) => (
  <RankedChartBase
    widgetType="HorizontalDotPlot"
    props={props}
    buildOption={(cats, colors) => {
      const rev = [...cats].reverse();
      return {
        legend: { show: true, top: 0 },
        tooltip: { trigger: 'axis' },
        xAxis: { type: 'value', name: 'Area Share (%)' },
        yAxis: { type: 'category', name: 'Class', data: rev.map((c) => c.name), splitLine: { show: true, lineStyle: { opacity: 0.15 } } },
        series: [{ name: 'Area Share (%)', type: 'scatter', symbolSize: 11, data: rev.map((c) => c.pct), itemStyle: { color: colors[0] } }],
      };
    }}
  />
);

export const PictorialUnitBarView: BentoWidgetRenderer = (props) => (
  <RankedChartBase
    widgetType="PictorialUnitBar"
    props={props}
    buildOption={(cats, colors) => {
      const rev = [...cats].reverse();
      return {
        legend: { show: true, top: 0 },
        tooltip: { trigger: 'axis' },
        xAxis: { type: 'value', name: 'Area Share (%)' },
        yAxis: { type: 'category', name: 'Class', data: rev.map((c) => c.name) },
        series: [
          {
            name: 'Area Share (%)',
            type: 'pictorialBar',
            symbol: 'roundRect',
            symbolRepeat: true,
            symbolSize: [6, 10],
            symbolMargin: 2,
            data: rev.map((c) => c.pct),
            itemStyle: { color: colors[0] },
          },
        ],
      };
    }}
  />
);

export const ParetoRankedCurveView: BentoWidgetRenderer = (props) => (
  <RankedChartBase
    widgetType="ParetoRankedCurve"
    props={props}
    buildOption={(cats, colors) => {
      let cum = 0;
      const cumArr = cats.map((c) => {
        cum = Math.min(100, cum + c.pct);
        return Number(cum.toFixed(1));
      });
      return {
        legend: { show: true, top: 0 },
        tooltip: { trigger: 'axis' },
        xAxis: { type: 'category', name: 'Class', data: cats.map((c) => c.name) },
        yAxis: [
          { type: 'value', name: 'Share %' },
          { type: 'value', min: 0, max: 100, name: 'Cumulative %' },
        ],
        series: [
          { name: 'Share %', type: 'bar', data: cats.map((c) => c.pct), itemStyle: { color: colors[0] } },
          { name: 'Cumulative %', type: 'line', yAxisIndex: 1, smooth: 0.2, data: cumArr, lineStyle: { color: colors[1], width: 2 } },
        ],
      };
    }}
  />
);

export const NormalizedRankBarView: BentoWidgetRenderer = (props) => (
  <RankedChartBase
    widgetType="NormalizedRankBar"
    props={props}
    buildOption={(cats, colors) => {
      const topPct = cats[0]?.pct || 1;
      const rev = [...cats].reverse();
      return {
        legend: { show: true, top: 0 },
        tooltip: { trigger: 'axis' },
        xAxis: { type: 'value', max: 100, name: '% of Leader' },
        yAxis: { type: 'category', name: 'Class', data: rev.map((c) => c.name) },
        series: [
          {
            name: '% of Leading Class',
            type: 'bar',
            data: rev.map((c) => Number(((c.pct / topPct) * 100).toFixed(1))),
            itemStyle: { color: colors[1], borderRadius: [0, 3, 3, 0] },
          },
        ],
      };
    }}
  />
);

export const DeviationDivergingBarView: BentoWidgetRenderer = (props) => (
  <RankedChartBase
    widgetType="DeviationDivergingBar"
    props={props}
    buildOption={(cats, colors) => {
      const meanShare = 100 / Math.max(1, cats.length);
      const rev = [...cats].reverse();
      return {
        legend: { show: true, top: 0 },
        tooltip: { trigger: 'axis' },
        xAxis: { type: 'value', name: 'Deviation vs Mean (%)' },
        yAxis: { type: 'category', name: 'Class', data: rev.map((c) => c.name) },
        series: [
          {
            name: 'Delta vs Mean (%)',
            type: 'bar',
            data: rev.map((c) => {
              const d = Number((c.pct - meanShare).toFixed(1));
              return { value: d, itemStyle: { color: d >= 0 ? colors[0] : colors[4] || '#f43f5e' } };
            }),
          },
        ],
      };
    }}
  />
);

export const CategoryLeaderTableView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const cats = extractCategories(props.data, dm);
  const pal = getPalette(props.domainTheme);
  return (
    <BentoCard widgetType="CategoryLeaderTable" widgetProps={props}>
      <div className="flex flex-col gap-1.5 overflow-y-auto no-scrollbar">
        {cats.slice(0, 8).map((c, idx) => (
          <div key={c.name} className="flex items-center gap-2 rounded-md bg-muted px-2 py-1 text-[10.5px]">
            <span className="w-4 font-mono text-muted-foreground shrink-0">#{idx + 1}</span>
            <span className="flex-1 truncate text-foreground">{c.name}</span>
            <div className="w-12 h-1.5 rounded-full bg-card overflow-hidden shrink-0">
              <div className="h-full" style={{ width: `${Math.min(100, c.pct)}%`, backgroundColor: c.color || pal.primary }} />
            </div>
            <span className="w-11 text-right font-mono font-semibold text-foreground shrink-0">{fmtVal(c.pct, 1)}%</span>
          </div>
        ))}
      </div>
    </BentoCard>
  );
};

export const RANKING_WIDGETS: Record<string, BentoWidgetRenderer> = {
  RankedBarChart: RankedBarChartView,
  LollipopRanking: LollipopRankingView,
  DumbbellComparison: DumbbellComparisonView,
  TopBottomContrast: TopBottomContrastView,
  HorizontalDotPlot: HorizontalDotPlotView,
  PictorialUnitBar: PictorialUnitBarView,
  ParetoRankedCurve: ParetoRankedCurveView,
  NormalizedRankBar: NormalizedRankBarView,
  DeviationDivergingBar: DeviationDivergingBarView,
  CategoryLeaderTable: CategoryLeaderTableView,
};
