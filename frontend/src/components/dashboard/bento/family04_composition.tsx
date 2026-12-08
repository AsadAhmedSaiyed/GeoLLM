import React from 'react';
import { EChartBox } from '@/components/a2ui/EChartBox';
import { DonutBreakdownView, getPalette } from '../ScientificWidgets';
import { BentoCard } from './BentoCard';
import { BentoWidgetProps, BentoWidgetRenderer, resolveBentoChartHeight } from './types';
import { CategoryDatum, extractCategories, fmtVal, useLiveDataModel } from './extractors';

const CategoryViewBase: React.FC<{
  widgetType: string;
  props: BentoWidgetProps;
  expandable?: boolean;
  render: (cats: CategoryDatum[], colors: string[], height: number) => React.ReactNode;
}> = ({ widgetType, props, expandable = false, render }) => {
  const dm = useLiveDataModel();
  const cats = extractCategories(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 155);

  if (cats.length === 0) {
    return (
      <BentoCard widgetType={widgetType} widgetProps={props} expandable={false}>
        <div className="text-xs text-muted-foreground m-auto">No category data available.</div>
      </BentoCard>
    );
  }
  return (
    <BentoCard widgetType={widgetType} widgetProps={props} expandable={expandable}>
      {render(cats, pal.seriesColors, h)}
    </BentoCard>
  );
};

export const NestedTreemapView: BentoWidgetRenderer = (props) => (
  <CategoryViewBase
    widgetType="NestedTreemap"
    props={props}
    expandable
    render={(cats, colors, h) => (
      <EChartBox
        height={h}
        fill
        option={{
          tooltip: { trigger: 'item', formatter: '{b}: {c}%' },
          series: [
            {
              type: 'treemap',
              roam: false,
              breadcrumb: { show: false },
              label: { show: true, formatter: '{b}\n{c}%', fontSize: 10 },
              data: cats.slice(0, 10).map((c, i) => ({
                name: c.name,
                value: c.pct,
                itemStyle: { color: c.color || colors[i % colors.length], borderColor: '#0f172a', borderWidth: 1.5 },
              })),
            },
          ],
        }}
      />
    )}
  />
);

export const SunburstHierarchyView: BentoWidgetRenderer = (props) => (
  <CategoryViewBase
    widgetType="SunburstHierarchy"
    props={props}
    expandable
    render={(cats, colors, h) => {
      const top = cats.slice(0, 3);
      const rest = cats.slice(3, 8);
      const data = [
        {
          name: 'Primary',
          itemStyle: { color: colors[0] },
          children: top.map((c, i) => ({
            name: c.name,
            value: c.pct,
            itemStyle: { color: c.color || colors[i % colors.length] },
          })),
        },
        ...(rest.length
          ? [
              {
                name: 'Secondary',
                itemStyle: { color: colors[3] },
                children: rest.map((c, i) => ({
                  name: c.name,
                  value: c.pct,
                  itemStyle: { color: c.color || colors[(i + 3) % colors.length] },
                })),
              },
            ]
          : []),
      ];
      return (
        <EChartBox
          height={h}
          fill
          option={{
            tooltip: { trigger: 'item', formatter: '{b}: {c}%' },
            series: [{ type: 'sunburst', radius: ['20%', '90%'], label: { fontSize: 9 }, data }],
          }}
        />
      );
    }}
  />
);

export const WaffleGridShareView: BentoWidgetRenderer = (props) => (
  <CategoryViewBase
    widgetType="WaffleGridShare"
    props={props}
    render={(cats, colors) => {
      const cells: string[] = [];
      cats.slice(0, 6).forEach((c, idx) => {
        const count = Math.round(c.pct);
        const col = c.color || colors[idx % colors.length];
        for (let k = 0; k < count && cells.length < 100; k++) cells.push(col);
      });
      while (cells.length < 100) cells.push('rgba(148,163,184,0.18)');
      return (
        <div className="flex flex-col justify-between h-full gap-1.5">
          <div className="grid grid-cols-10 gap-0.5 flex-1 min-h-0">
            {cells.map((bg, i) => (
              <div key={i} className="rounded-[2px]" style={{ backgroundColor: bg }} />
            ))}
          </div>
          <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[9.5px] text-muted-foreground">
            {cats.slice(0, 4).map((c, i) => (
              <span key={c.name} className="inline-flex items-center gap-1 truncate max-w-[115px]">
                <span className="w-2 h-2 rounded-sm shrink-0" style={{ backgroundColor: c.color || colors[i % colors.length] }} />
                <span className="truncate">{c.name} {fmtVal(c.pct, 0)}%</span>
              </span>
            ))}
          </div>
        </div>
      );
    }}
  />
);

export const StackedShareBarView: BentoWidgetRenderer = (props) => (
  <CategoryViewBase
    widgetType="StackedShareBar"
    props={props}
    render={(cats, colors) => (
      <div className="flex flex-col justify-between h-full gap-2">
        <div className="w-full h-4 rounded-md overflow-hidden flex bg-muted">
          {cats.slice(0, 6).map((c, i) => (
            <div
              key={c.name}
              style={{ width: `${c.pct}%`, backgroundColor: c.color || colors[i % colors.length] }}
              title={`${c.name}: ${fmtVal(c.pct, 1)}%`}
            />
          ))}
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px]">
          {cats.slice(0, 5).map((c, i) => (
            <span key={c.name} className="inline-flex items-center gap-1 text-foreground">
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: c.color || colors[i % colors.length] }} />
              <span className="truncate max-w-[110px]">{c.name}</span>
              <span className="font-mono text-muted-foreground">{fmtVal(c.pct, 1)}%</span>
            </span>
          ))}
        </div>
      </div>
    )}
  />
);

export const ProportionalBubblesView: BentoWidgetRenderer = (props) => (
  <CategoryViewBase
    widgetType="ProportionalBubbles"
    props={props}
    expandable
    render={(cats, colors, h) => (
      <EChartBox
        height={h}
        fill
        option={{
          legend: { show: true, top: 0 },
          tooltip: { trigger: 'item', formatter: (p: any) => `<div style="font-weight:600;color:#f8fafc">${p.data[3]}</div><div>Area Share: <b>${p.data[4]}%</b></div>` },
          xAxis: { type: 'value', name: 'Class Index', min: 0, max: Math.max(4, cats.slice(0, 6).length) },
          yAxis: { type: 'value', name: 'Relative Tier', min: 0, max: 10 },
          series: [
            {
              name: 'Class Share (%)',
              type: 'scatter',
              data: cats.slice(0, 6).map((c, i) => [
                i + 0.5,
                5 + (i % 2 === 0 ? 1.2 : -1.2),
                Math.max(18, Math.sqrt(c.pct) * 7.5),
                c.name,
                c.pct,
                c.color || colors[i % colors.length],
              ]),
              symbolSize: (d: any[]) => d[2],
              itemStyle: { color: (p: any) => p.data[5], opacity: 0.88 },
              label: { show: true, formatter: (p: any) => `${p.data[4]}%`, fontSize: 9.5, color: '#0f172a', fontWeight: 700 },
            },
          ],
        }}
      />
    )}
  />
);

export const AreaShareWaterfallView: BentoWidgetRenderer = (props) => (
  <CategoryViewBase
    widgetType="AreaShareWaterfall"
    props={props}
    expandable
    render={(cats, colors, h) => {
      const top = cats.slice(0, 6);
      let base = 0;
      const bases = top.map((c) => {
        const cur = base;
        base += c.pct;
        return Number(cur.toFixed(1));
      });
      return (
        <EChartBox
          height={h}
          fill
          option={{
            legend: { show: true, top: 0 },
            tooltip: { trigger: 'axis' },
            xAxis: { type: 'category', name: 'Class', data: top.map((c) => c.name) },
            yAxis: { type: 'value', max: 100, name: 'Cumulative Share (%)' },
            series: [
              { name: '', type: 'bar', stack: 'wf', tooltip: { show: false }, silent: true, itemStyle: { color: 'transparent' }, data: bases },
              {
                name: 'Class Area Share (%)',
                type: 'bar',
                stack: 'wf',
                data: top.map((c, i) => ({
                  value: c.pct,
                  itemStyle: { color: c.color || colors[i % colors.length], borderRadius: [3, 3, 0, 0] },
                })),
              },
            ],
          }}
        />
      );
    }}
  />
);

export const DominanceSplitBarView: BentoWidgetRenderer = (props) => (
  <CategoryViewBase
    widgetType="DominanceSplitBar"
    props={props}
    render={(cats, colors) => {
      const top = cats[0];
      const rest = Math.max(0, 100 - top.pct);
      return (
        <div className="grid grid-cols-2 gap-2 h-full items-stretch">
          <div className="rounded-lg bg-muted/85 border border-border/60 p-2.5 flex flex-col justify-between min-w-0">
            <span className="text-[9.5px] uppercase tracking-wider text-muted-foreground">Leader Share</span>
            <span className="text-xl font-bold font-mono tabular-nums" style={{ color: colors[0] }}>
              {fmtVal(top.pct, 1)}%
            </span>
            <span className="text-[10px] text-foreground truncate" title={top.name}>{top.name}</span>
          </div>
          <div className="rounded-lg bg-muted/85 border border-border/60 p-2.5 flex flex-col justify-between min-w-0">
            <span className="text-[9.5px] uppercase tracking-wider text-muted-foreground">Other Classes</span>
            <span className="text-xl font-bold font-mono tabular-nums text-foreground">
              {fmtVal(rest, 1)}%
            </span>
            <span className="text-[10px] text-muted-foreground truncate">
              Across {Math.max(0, cats.length - 1)} remaining
            </span>
          </div>
        </div>
      );
    }}
  />
);

export const ClassCoverageGridView: BentoWidgetRenderer = (props) => (
  <CategoryViewBase
    widgetType="ClassCoverageGrid"
    props={props}
    render={(cats, colors) => (
      <div className="grid grid-cols-2 gap-1.5 overflow-y-auto no-scrollbar">
        {cats.slice(0, 8).map((c, i) => (
          <div key={c.name} className="rounded-md bg-muted px-2 py-1.5 flex items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: c.color || colors[i % colors.length] }} />
              <span className="text-[10.5px] text-foreground truncate">{c.name}</span>
            </span>
            <span className="text-[10.5px] font-mono font-semibold text-foreground shrink-0">
              {fmtVal(c.pct, 1)}%
            </span>
          </div>
        ))}
      </div>
    )}
  />
);

export const PartToWholeStripView: BentoWidgetRenderer = (props) => (
  <CategoryViewBase
    widgetType="PartToWholeStrip"
    props={props}
    render={(cats, colors) => (
      <div className="flex flex-col justify-center h-full gap-1.5">
        <div className="flex h-6 rounded-lg overflow-hidden bg-muted text-[9.5px] font-mono font-bold text-slate-950">
          {cats.slice(0, 4).map((c, i) => (
            <div
              key={c.name}
              className="flex items-center justify-center truncate px-1"
              style={{ width: `${Math.max(8, c.pct)}%`, backgroundColor: c.color || colors[i % colors.length] }}
            >
              {c.pct >= 12 ? `${fmtVal(c.pct, 0)}%` : ''}
            </div>
          ))}
        </div>
        <div className="flex justify-between text-[10px] text-muted-foreground truncate">
          {cats.slice(0, 3).map((c) => (
            <span key={c.name} className="truncate">{c.name}</span>
          ))}
        </div>
      </div>
    )}
  />
);

export const COMPOSITION_WIDGETS: Record<string, BentoWidgetRenderer> = {
  DonutBreakdown: DonutBreakdownView,
  NestedTreemap: NestedTreemapView,
  SunburstHierarchy: SunburstHierarchyView,
  WaffleGridShare: WaffleGridShareView,
  StackedShareBar: StackedShareBarView,
  ProportionalBubbles: ProportionalBubblesView,
  AreaShareWaterfall: AreaShareWaterfallView,
  DominanceSplitBar: DominanceSplitBarView,
  ClassCoverageGrid: ClassCoverageGridView,
  PartToWholeStrip: PartToWholeStripView,
};
