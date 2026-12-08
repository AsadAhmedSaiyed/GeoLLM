import React from 'react';
import { EChartBox } from '@/components/a2ui/EChartBox';
import { BoxViolinPlotView, getPalette } from '../ScientificWidgets';
import { BentoCard } from './BentoCard';
import { BentoWidgetProps, BentoWidgetRenderer, resolveBentoChartHeight } from './types';
import { BoxGroupDatum, extractBoxGroups, extractPolar, fmtVal, useLiveDataModel } from './extractors';

const BoxGroupBase: React.FC<{
  widgetType: string;
  props: BentoWidgetProps;
  expandable?: boolean;
  render: (groups: BoxGroupDatum[], colors: string[], height: number) => React.ReactNode;
}> = ({ widgetType, props, expandable = true, render }) => {
  const dm = useLiveDataModel();
  const groups = extractBoxGroups(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 160);

  if (groups.length === 0) {
    return (
      <BentoCard widgetType={widgetType} widgetProps={props} expandable={false}>
        <div className="text-xs text-muted-foreground m-auto">No group spread statistics available.</div>
      </BentoCard>
    );
  }
  return (
    <BentoCard widgetType={widgetType} widgetProps={props} expandable={expandable}>
      {render(groups.slice(0, 8), pal.seriesColors, h)}
    </BentoCard>
  );
};

export const SymmetricViolinPlotView: BentoWidgetRenderer = (props) => (
  <BoxGroupBase
    widgetType="SymmetricViolinPlot"
    props={props}
    render={(groups, colors, h) => {
      const halfSpread = groups.map((g) => Number(((g.q3 - g.q1) / 2).toFixed(2)));
      const maxAbs = Math.max(...halfSpread, 1) * 1.25;
      return (
        <EChartBox
          height={h}
          fill
          option={{
            tooltip: { trigger: 'axis' },
            legend: { show: true, top: 0 },
            xAxis: { type: 'category', name: 'Group', data: groups.map((g) => g.name) },
            yAxis: { type: 'value', min: -Number(maxAbs.toFixed(2)), max: Number(maxAbs.toFixed(2)), name: '±Half Spread' },
            series: [
              { name: 'Upper Half', type: 'bar', stack: 'sym', data: halfSpread, itemStyle: { color: colors[0], opacity: 0.8 } },
              { name: 'Lower Half', type: 'bar', stack: 'sym', data: halfSpread.map((v) => -v), itemStyle: { color: colors[1], opacity: 0.6 } },
            ],
          }}
        />
      );
    }}
  />
);

export const ErrorBarIntervalsView: BentoWidgetRenderer = (props) => (
  <BoxGroupBase
    widgetType="ErrorBarIntervals"
    props={props}
    render={(groups, colors, h) => (
      <EChartBox
        height={h}
        fill
        option={{
          tooltip: { trigger: 'axis' },
          legend: { show: true, top: 0 },
          xAxis: { type: 'category', name: 'Group', data: groups.map((g) => g.name) },
          yAxis: { type: 'value', name: 'Value', scale: true },
          series: [
            { name: '25th %', type: 'line', data: groups.map((g) => g.q1), lineStyle: { type: 'dashed', color: '#64748b', width: 1 } },
            { name: 'Median', type: 'scatter', symbolSize: 10, data: groups.map((g) => g.median), itemStyle: { color: colors[0] } },
            { name: '75th %', type: 'line', data: groups.map((g) => g.q3), lineStyle: { type: 'dashed', color: colors[1], width: 1 } },
          ],
        }}
      />
    )}
  />
);

export const RangeWhiskerPlotView: BentoWidgetRenderer = (props) => (
  <BoxGroupBase
    widgetType="RangeWhiskerPlot"
    props={props}
    render={(groups, colors, h) => (
      <EChartBox
        height={h}
        fill
        option={{
          tooltip: { trigger: 'axis' },
          legend: { show: true, top: 0 },
          xAxis: { type: 'category', name: 'Group', data: groups.map((g) => g.name) },
          yAxis: { type: 'value', name: 'Range', scale: true },
          series: [
            { name: 'Min', type: 'scatter', symbolSize: 7, data: groups.map((g) => g.min), itemStyle: { color: colors[2] || '#f59e0b' } },
            { name: 'Median', type: 'bar', barWidth: 8, data: groups.map((g) => g.median), itemStyle: { color: colors[0] } },
            { name: 'Max', type: 'scatter', symbolSize: 7, data: groups.map((g) => g.max), itemStyle: { color: colors[1] } },
          ],
        }}
      />
    )}
  />
);

export const IqrRibbonBandView: BentoWidgetRenderer = (props) => (
  <BoxGroupBase
    widgetType="IqrRibbonBand"
    props={props}
    render={(groups, colors, h) => (
      <EChartBox
        height={h}
        fill
        option={{
          tooltip: { trigger: 'axis' },
          legend: { show: true, top: 0 },
          xAxis: { type: 'category', name: 'Group', data: groups.map((g) => g.name) },
          yAxis: { type: 'value', name: 'Quartiles', scale: true },
          series: [
            { name: '25th %', type: 'line', smooth: true, data: groups.map((g) => g.q1), lineStyle: { color: colors[1], width: 1.4 } },
            { name: 'Median', type: 'line', smooth: true, data: groups.map((g) => g.median), lineStyle: { color: colors[0], width: 2.5 } },
            { name: '75th %', type: 'line', smooth: true, data: groups.map((g) => g.q3), lineStyle: { color: colors[2] || colors[1], width: 1.4 } },
          ],
        }}
      />
    )}
  />
);

export const GroupMedianDotPlotView: BentoWidgetRenderer = (props) => (
  <BoxGroupBase
    widgetType="GroupMedianDotPlot"
    props={props}
    render={(groups, colors, h) => {
      const sorted = [...groups].sort((a, b) => a.median - b.median);
      return (
        <EChartBox
          height={h}
          fill
          option={{
            legend: { show: true, top: 0 },
            tooltip: { trigger: 'axis' },
            xAxis: { type: 'value', name: 'Median Value', scale: true },
            yAxis: { type: 'category', name: 'Group', data: sorted.map((g) => g.name) },
            series: [{ name: 'Group Median', type: 'scatter', symbolSize: 10, data: sorted.map((g) => g.median), itemStyle: { color: colors[0] } }],
          }}
        />
      );
    }}
  />
);

export const VarianceComparisonBarView: BentoWidgetRenderer = (props) => (
  <BoxGroupBase
    widgetType="VarianceComparisonBar"
    props={props}
    render={(groups, colors, h) => (
      <EChartBox
        height={h}
        fill
        option={{
          legend: { show: true, top: 0 },
          tooltip: { trigger: 'axis' },
          xAxis: { type: 'category', name: 'Group', data: groups.map((g) => g.name) },
          yAxis: { type: 'value', name: 'Middle-50% Spread' },
          series: [
            {
              name: 'Middle-50% Spread',
              type: 'bar',
              data: groups.map((g) => Number((g.q3 - g.q1).toFixed(2))),
              itemStyle: { color: colors[1], borderRadius: [3, 3, 0, 0] },
            },
          ],
        }}
      />
    )}
  />
);

export const DispersionRadarView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 160);
  const groups = extractBoxGroups(props.data, dm);
  const polar = extractPolar(props.data, dm);

  if (groups.length === 0 && polar.sectors.length > 0) {
    const maxP = Math.max(...polar.values, 1);
    return (
      <BentoCard widgetType="DispersionRadar" widgetProps={props} expandable>
        <EChartBox
          height={h}
          fill
          option={{
            tooltip: { trigger: 'item' },
            legend: { show: true, top: 0 },
            radar: { radius: '64%', center: ['50%', '57%'], indicator: polar.sectors.map((s) => ({ name: s, max: maxP })) },
            series: [
              {
                type: 'radar',
                data: [
                  {
                    value: polar.values,
                    name: polar.unit ? `Share (${polar.unit})` : 'Sector Share',
                    lineStyle: { color: pal.seriesColors[0] },
                    areaStyle: { color: pal.seriesColors[0], opacity: 0.22 },
                  },
                ],
              },
            ],
          }}
        />
      </BentoCard>
    );
  }

  return (
    <BoxGroupBase
      widgetType="DispersionRadar"
      props={props}
      render={(grps, colors, chartH) => {
        const maxVal = Math.max(...grps.map((g) => g.q3), 1);
        return (
          <EChartBox
            height={chartH}
            fill
            option={{
              tooltip: { trigger: 'item' },
              legend: { show: true, top: 0 },
              radar: { radius: '64%', center: ['50%', '57%'], indicator: grps.map((g) => ({ name: g.name, max: maxVal })) },
              series: [
                {
                  type: 'radar',
                  data: [
                    { value: grps.map((g) => g.median), name: 'Median', lineStyle: { color: colors[0] }, areaStyle: { color: colors[0], opacity: 0.2 } },
                    { value: grps.map((g) => g.q3), name: '75th %', lineStyle: { color: colors[1] } },
                  ],
                },
              ],
            }}
          />
        );
      }}
    />
  );
};

export const QuartileHeatmapStripView: BentoWidgetRenderer = (props) => (
  <BoxGroupBase
    widgetType="QuartileHeatmapStrip"
    props={props}
    render={(groups, colors, h) => {
      const qLabels = ['Min', '25th %', 'Median', '75th %', 'Max'];
      const cells: Array<[number, number, number]> = [];
      let maxV = 0;
      groups.forEach((g, r) => {
        [g.min, g.q1, g.median, g.q3, g.max].forEach((v, c) => {
          maxV = Math.max(maxV, v);
          cells.push([c, r, Number(v.toFixed(2))]);
        });
      });
      return (
        <EChartBox
          height={h}
          fill
          option={{
            tooltip: { trigger: 'item' },
            grid: { left: 8, right: 8, top: 8, bottom: 8, containLabel: true },
            xAxis: {
              type: 'category',
              name: 'Percentile',
              data: qLabels,
              axisLabel: { show: true, interval: 0, fontSize: 10 },
              splitArea: { show: true },
            },
            yAxis: {
              type: 'category',
              name: 'Group',
              data: groups.map((g) => g.name),
              axisLabel: { show: true, interval: 0, fontSize: 10 },
            },
            visualMap: { min: 0, max: maxV || 1, show: true, orient: 'horizontal', top: 0, right: 8, itemWidth: 10, itemHeight: 68, textStyle: { color: '#94a3b8', fontSize: 8.5 }, text: ['High', 'Low'], inRange: { color: ['#0f172a', colors[0], colors[2] || colors[1]] } },
            series: [{ name: 'Quartile Value', type: 'heatmap', data: cells, label: { show: true, fontSize: 9.5 } }],
          }}
        />
      );
    }}
  />
);

export const SpreadSummaryMatrixView: BentoWidgetRenderer = (props) => (
  <BoxGroupBase
    widgetType="SpreadSummaryMatrix"
    props={props}
    expandable={false}
    render={(groups) => (
      <div className="flex flex-col gap-1.5 overflow-y-auto no-scrollbar">
        {groups.map((g) => (
          <div key={g.name} className="grid grid-cols-3 items-center rounded-md bg-muted px-2 py-1.5 text-[10.5px]">
            <span className="truncate font-medium text-foreground">{g.name}</span>
            <span className="text-center font-mono text-foreground">Med {fmtVal(g.median)}</span>
            <span className="text-right font-mono text-muted-foreground">
              [{fmtVal(g.q1, 1)}–{fmtVal(g.q3, 1)}]
            </span>
          </div>
        ))}
      </div>
    )}
  />
);

export const SPREAD_WIDGETS: Record<string, BentoWidgetRenderer> = {
  BoxViolinPlot: BoxViolinPlotView,
  SymmetricViolinPlot: SymmetricViolinPlotView,
  ErrorBarIntervals: ErrorBarIntervalsView,
  RangeWhiskerPlot: RangeWhiskerPlotView,
  IqrRibbonBand: IqrRibbonBandView,
  GroupMedianDotPlot: GroupMedianDotPlotView,
  VarianceComparisonBar: VarianceComparisonBarView,
  DispersionRadar: DispersionRadarView,
  QuartileHeatmapStrip: QuartileHeatmapStripView,
  SpreadSummaryMatrix: SpreadSummaryMatrixView,
};
