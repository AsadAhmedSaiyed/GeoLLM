import React, { useMemo } from 'react';
import { EChartBox } from '@/components/a2ui/EChartBox';
import { DonutBreakdownView, getPalette } from '../ScientificWidgets';
import { BentoWidgetShell } from './BentoWidgetShell';
import { BentoWidgetProps, WidgetRenderer } from './types';
import { extractRankedItems, useLiveActiveFileStats } from './dataExtractors';

export const StackedShareBarView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const items = extractRankedItems(props.data, stats).slice(0, 6);
  const total = items.reduce((a, b) => a + Math.max(0, b.value), 0) || 100;

  return (
    <BentoWidgetShell {...props} widgetType="StackedShareBar">
      <div className="flex flex-col justify-center gap-1.5 h-full px-0.5">
        <div className="h-4 w-full rounded-md overflow-hidden flex border border-border bg-muted">
          {items.map((it, idx) => (
            <div
              key={idx}
              title={`${it.label}: ${it.value.toFixed(1)}%`}
              style={{
                width: `${(it.value / total) * 100}%`,
                backgroundColor: it.color || palette.seriesColors[idx % palette.seriesColors.length],
              }}
            />
          ))}
        </div>
        <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[8.5px] font-mono text-muted-foreground">
          {items.slice(0, 4).map((it, idx) => (
            <span key={idx} className="inline-flex items-center gap-1 truncate max-w-[120px]">
              <span
                className="w-2 h-2 rounded-sm shrink-0"
                style={{ backgroundColor: it.color || palette.seriesColors[idx % palette.seriesColors.length] }}
              />
              <span className="truncate">{it.label} {it.value.toFixed(0)}%</span>
            </span>
          ))}
        </div>
      </div>
    </BentoWidgetShell>
  );
};

export const WaffleUnitGridView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const items = extractRankedItems(props.data, stats).slice(0, 6);
  const cells: Array<{ color: string; label: string }> = [];
  const total = items.reduce((a, b) => a + Math.max(0, b.value), 0) || 100;
  items.forEach((it, idx) => {
    const count = Math.round((it.value / total) * 100);
    const col = it.color || palette.seriesColors[idx % palette.seriesColors.length];
    for (let k = 0; k < count && cells.length < 100; k++) {
      cells.push({ color: col, label: `${it.label} (${it.value.toFixed(1)}%)` });
    }
  });
  while (cells.length < 100) {
    cells.push({ color: 'rgba(148,163,184,0.18)', label: 'Other' });
  }

  return (
    <BentoWidgetShell {...props} widgetType="WaffleUnitGrid" badgeText="1 cell = 1%">
      <div className="flex flex-col gap-1.5 h-full items-center justify-center">
        <div className="grid grid-cols-10 gap-0.5 aspect-square w-full max-w-[135px]">
          {cells.map((c, idx) => (
            <div key={idx} title={c.label} className="rounded-[2px]" style={{ backgroundColor: c.color }} />
          ))}
        </div>
        <div className="flex flex-wrap justify-center gap-x-2 text-[8.5px] font-mono text-muted-foreground">
          {items.slice(0, 3).map((it, idx) => (
            <span key={idx} className="inline-flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: it.color || palette.seriesColors[idx % palette.seriesColors.length] }} />
              {it.label}
            </span>
          ))}
        </div>
      </div>
    </BentoWidgetShell>
  );
};

export const TreemapMosaicView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const items = extractRankedItems(props.data, stats).slice(0, 8);

  const option = useMemo(() => ({
    series: [{
      type: 'treemap',
      width: '96%',
      height: '92%',
      roam: false,
      nodeClick: false,
      breadcrumb: { show: false },
      label: { show: true, formatter: '{b}\n{c}%', fontSize: 9.5, color: '#0f172a', fontWeight: 'bold' },
      data: items.map((it, idx) => ({
        name: it.label,
        value: Number(it.value.toFixed(1)),
        itemStyle: {
          color: it.color || palette.seriesColors[idx % palette.seriesColors.length],
          borderColor: '#09090b',
          borderWidth: 2,
          borderRadius: 4,
        },
      })),
    }],
  }), [items, palette]);

  return (
    <BentoWidgetShell {...props} widgetType="TreemapMosaic">
      {items.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 150} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No mosaic items</div>}
    </BentoWidgetShell>
  );
};

export const SunburstHierarchyView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const items = extractRankedItems(props.data, stats).slice(0, 6);
  const dominant = items[0];
  const rest = items.slice(1);

  const option = useMemo(() => ({
    series: [{
      type: 'sunburst',
      radius: ['18%', '88%'],
      label: { fontSize: 8.5, color: '#e2e8f0', rotate: 'radial' },
      data: dominant
        ? [
            {
              name: dominant.label,
              value: Number(dominant.value.toFixed(1)),
              itemStyle: { color: dominant.color || palette.seriesColors[0] },
            },
            ...(rest.length > 0
              ? [{
                  name: 'Secondary',
                  itemStyle: { color: 'rgba(56,189,248,0.35)' },
                  children: rest.map((r, i) => ({
                    name: r.label,
                    value: Number(r.value.toFixed(1)),
                    itemStyle: { color: r.color || palette.seriesColors[(i + 1) % palette.seriesColors.length] },
                  })),
                }]
              : []),
          ]
        : [],
    }],
  }), [dominant, rest, palette]);

  return (
    <BentoWidgetShell {...props} widgetType="SunburstHierarchy">
      {items.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 150} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No hierarchy items</div>}
    </BentoWidgetShell>
  );
};

export const NightingaleRoseView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const items = extractRankedItems(props.data, stats).slice(0, 7);

  const option = useMemo(() => ({
    series: [{
      type: 'pie',
      roseType: 'area',
      radius: ['18%', '78%'],
      label: { show: Boolean(props.isModal), color: '#cbd5e1', fontSize: 10 },
      itemStyle: { borderRadius: 4 },
      data: items.map((it, idx) => ({
        name: it.label,
        value: Number(it.value.toFixed(1)),
        itemStyle: { color: it.color || palette.seriesColors[idx % palette.seriesColors.length] },
      })),
    }],
  }), [items, palette, props.isModal]);

  return (
    <BentoWidgetShell {...props} widgetType="NightingaleRose">
      {items.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 150} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No rose items</div>}
    </BentoWidgetShell>
  );
};

export const DominantClassCardView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const items = extractRankedItems(props.data, stats);
  const top = items[0];
  const second = items[1];

  return (
    <BentoWidgetShell {...props} widgetType="DominantClassCard">
      <div className="flex flex-col justify-between h-full py-0.5">
        <span className="text-[9px] font-mono text-muted-foreground truncate">
          {top?.label || 'Top Category'}
        </span>
        <div className="text-xl font-bold font-mono text-teal-400">
          {top ? `${top.value.toFixed(1)}%` : '—'}
        </div>
        <span className="text-[8.5px] font-mono text-muted-foreground truncate">
          {second ? `2nd: ${second.label} (${second.value.toFixed(1)}%)` : stats.fileName}
        </span>
      </div>
    </BentoWidgetShell>
  );
};

export const BinarySplitBarView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const items = extractRankedItems(props.data, stats);
  const lead = items[0] || { label: 'Primary', value: 50, color: palette.primary };
  const otherPct = Math.max(0, 100 - lead.value);

  return (
    <BentoWidgetShell {...props} widgetType="BinarySplitBar">
      <div className="flex flex-col justify-center gap-1.5 h-full px-1">
        <div className="flex justify-between text-[9px] font-mono">
          <span className="text-foreground font-semibold truncate">{lead.label} {lead.value.toFixed(1)}%</span>
          <span className="text-muted-foreground shrink-0">Others {otherPct.toFixed(1)}%</span>
        </div>
        <div className="h-4 w-full rounded-full overflow-hidden flex bg-muted border border-border">
          <div style={{ width: `${lead.value}%`, backgroundColor: lead.color || palette.primary }} />
          <div style={{ width: `${otherPct}%` }} className="bg-slate-700/60" />
        </div>
      </div>
    </BentoWidgetShell>
  );
};

export const ProportionalBubblesView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const items = extractRankedItems(props.data, stats).slice(0, 6);
  const maxVal = Math.max(...items.map((i) => i.value), 1);

  return (
    <BentoWidgetShell {...props} widgetType="ProportionalBubbles">
      <div className="flex flex-wrap items-center justify-center gap-2 h-full p-1">
        {items.map((it, idx) => {
          const px = Math.round(32 + (it.value / maxVal) * 44);
          return (
            <div
              key={idx}
              title={`${it.label}: ${it.value.toFixed(1)}%`}
              style={{
                width: `${px}px`,
                height: `${px}px`,
                backgroundColor: `${it.color || palette.seriesColors[idx % palette.seriesColors.length]}30`,
                borderColor: it.color || palette.seriesColors[idx % palette.seriesColors.length],
              }}
              className="rounded-full border-2 flex flex-col items-center justify-center text-center px-1 shrink-0"
            >
              <span className="text-[9.5px] font-bold font-mono text-foreground leading-none">{it.value.toFixed(0)}%</span>
              <span className="text-[7.5px] font-mono text-foreground/80 truncate max-w-full">{it.label}</span>
            </div>
          );
        })}
      </div>
    </BentoWidgetShell>
  );
};

export const PictorialShareBarView: React.FC<BentoWidgetProps> = (props) => {
  const stats = useLiveActiveFileStats(props.data);
  const palette = getPalette(props.domainTheme);
  const items = extractRankedItems(props.data, stats).slice(0, 5);

  const option = useMemo(() => ({
    grid: { left: 6, right: 26, top: 6, bottom: 6, containLabel: true },
    xAxis: { type: 'value', max: 100, show: false },
    yAxis: {
      type: 'category',
      data: items.map((i) => i.label).reverse(),
      axisLabel: { color: '#cbd5e1', fontSize: 9, width: 95, overflow: 'truncate' },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    series: [{
      type: 'pictorialBar',
      symbol: 'roundRect',
      symbolRepeat: true,
      symbolSize: [7, 10],
      symbolMargin: 2,
      data: items
        .map((it, idx) => ({
          value: Number(it.value.toFixed(1)),
          itemStyle: { color: it.color || palette.seriesColors[idx % palette.seriesColors.length] },
        }))
        .reverse(),
    }],
  }), [items, palette]);

  return (
    <BentoWidgetShell {...props} widgetType="PictorialShareBar">
      {items.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 400 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No share items</div>}
    </BentoWidgetShell>
  );
};

export const COMPOSITION_WIDGETS: Record<string, WidgetRenderer> = {
  DonutBreakdown: DonutBreakdownView as WidgetRenderer,
  StackedShareBar: StackedShareBarView,
  WaffleUnitGrid: WaffleUnitGridView,
  TreemapMosaic: TreemapMosaicView,
  SunburstHierarchy: SunburstHierarchyView,
  NightingaleRose: NightingaleRoseView,
  DominantClassCard: DominantClassCardView,
  BinarySplitBar: BinarySplitBarView,
  ProportionalBubbles: ProportionalBubblesView,
  PictorialShareBar: PictorialShareBarView,
};
