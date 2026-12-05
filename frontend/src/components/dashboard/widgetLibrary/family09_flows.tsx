import React, { useMemo } from 'react';
import { EChartBox } from '@/components/a2ui/EChartBox';
import { SankeyFlowView, PolarRoseView, getPalette } from '../ScientificWidgets';
import { BentoWidgetShell } from './BentoWidgetShell';
import { BentoWidgetProps, WidgetRenderer } from './types';
import { fmtNum } from './dataExtractors';

function cleanSankeySummary(data: any) {
  const links: any[] = Array.isArray(data?.links) ? data.links : [];
  const startTotals: Record<string, number> = {};
  const endTotals: Record<string, number> = {};
  let unchanged = 0;
  let total = 0;
  for (const lk of links) {
    const s = String(lk.source || '').replace(/\s*\(Start\)$/i, '');
    const t = String(lk.target || '').replace(/\s*\(End\)$/i, '');
    const v = Number(lk.value || 0);
    startTotals[s] = (startTotals[s] || 0) + v;
    endTotals[t] = (endTotals[t] || 0) + v;
    total += v;
    if (s === t) unchanged += v;
  }
  const persistencePct = typeof data?.persistence_pct === 'number'
    ? Number(data.persistence_pct)
    : total > 0
    ? (100 * unchanged) / total
    : 0;
  return { links, startTotals, endTotals, unchanged, total, persistencePct };
}

export const PersistenceGaugeView: React.FC<BentoWidgetProps> = (props) => {
  const palette = getPalette(props.domainTheme);
  const { persistencePct } = cleanSankeySummary(props.data);
  const shifted = Math.max(0, 100 - persistencePct);

  return (
    <BentoWidgetShell {...props} widgetType="PersistenceGauge">
      <div className="flex flex-col justify-between h-full py-0.5">
        <span className="text-[9px] font-mono text-muted-foreground">Unchanged Core</span>
        <div className="text-xl font-bold font-mono" style={{ color: palette.primary }}>
          {persistencePct.toFixed(1)}%
        </div>
        <span className="text-[8.5px] font-mono text-amber-300">
          Shifted {shifted.toFixed(1)}%
        </span>
      </div>
    </BentoWidgetShell>
  );
};

export const GainLossMirrorBarView: React.FC<BentoWidgetProps> = (props) => {
  const { startTotals, endTotals } = cleanSankeySummary(props.data);
  const classes = Array.from(new Set([...Object.keys(startTotals), ...Object.keys(endTotals)])).slice(0, 6);
  const nets = classes.map((c) => Number(((endTotals[c] || 0) - (startTotals[c] || 0)).toFixed(2)));

  const option = useMemo(() => ({
    grid: { left: 8, right: 20, top: 8, bottom: 10, containLabel: true },
    xAxis: { type: 'value', name: props.data?.unit || '%' },
    yAxis: { type: 'category', data: classes, axisLabel: { color: '#cbd5e1', fontSize: 9, width: 95, overflow: 'truncate' } },
    series: [{
      type: 'bar',
      data: nets.map((v) => ({ value: v, itemStyle: { color: v >= 0 ? '#34d399' : '#fb7185' } })),
    }],
  }), [classes, nets, props.data?.unit]);

  return (
    <BentoWidgetShell {...props} widgetType="GainLossMirrorBar">
      {classes.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No transition balance</div>}
    </BentoWidgetShell>
  );
};

export const ChordTransitionRingView: React.FC<BentoWidgetProps> = (props) => {
  const palette = getPalette(props.domainTheme);
  const { endTotals } = cleanSankeySummary(props.data);
  const entries = Object.entries(endTotals).slice(0, 7);

  const option = useMemo(() => ({
    series: [{
      type: 'pie',
      radius: ['46%', '76%'],
      itemStyle: { borderColor: '#09090b', borderWidth: 2 },
      label: { color: '#cbd5e1', fontSize: 9 },
      data: entries.map(([name, value], idx) => ({
        name,
        value: Number(value.toFixed(2)),
        itemStyle: { color: palette.seriesColors[idx % palette.seriesColors.length] },
      })),
    }],
  }), [entries, palette]);

  return (
    <BentoWidgetShell {...props} widgetType="ChordTransitionRing">
      {entries.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 145} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No flows</div>}
    </BentoWidgetShell>
  );
};

export const CompassAspectDialView: React.FC<BentoWidgetProps> = (props) => {
  const sectors: any[] = Array.isArray(props.data?.sectors) ? props.data.sectors : [];
  const palette = getPalette(props.domainTheme);
  const sorted = [...sectors].sort((a, b) => Number(b.pct ?? b.value ?? 0) - Number(a.pct ?? a.value ?? 0));
  const top = sorted[0];
  const angleMap: Record<string, number> = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };
  const dir = String(props.data?.dominant_direction || top?.direction || 'N').toUpperCase();
  const deg = angleMap[dir] ?? 0;

  return (
    <BentoWidgetShell {...props} widgetType="CompassAspectDial">
      <div className="flex flex-col items-center justify-center gap-1 h-full">
        <svg viewBox="0 0 64 64" className="w-14 h-14">
          <circle cx="32" cy="32" r="27" fill="none" stroke="rgba(148,163,184,0.28)" strokeWidth="2" />
          <g transform={`rotate(${deg} 32 32)`}>
            <polygon points="32,8 37,32 32,27 27,32" fill={palette.primary} />
            <polygon points="32,56 36,32 32,37 28,32" fill="rgba(148,163,184,0.35)" />
          </g>
        </svg>
        <div className="text-xs font-bold font-mono text-foreground">
          {dir} · {top ? `${Number(top.pct ?? top.value ?? 0).toFixed(1)}%` : ''}
        </div>
      </div>
    </BentoWidgetShell>
  );
};

export const CardinalVectorBarsView: React.FC<BentoWidgetProps> = (props) => {
  const sectors: any[] = Array.isArray(props.data?.sectors) ? props.data.sectors : [];
  const palette = getPalette(props.domainTheme);

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: sectors.map((s) => String(s.direction || s.label)) },
    yAxis: { type: 'value', name: '%' },
    series: [{
      type: 'bar',
      data: sectors.map((s) => Number(s.pct ?? s.value ?? 0)),
      itemStyle: { color: palette.primary, borderRadius: [3, 3, 0, 0] },
    }],
  }), [sectors, palette.primary]);

  return (
    <BentoWidgetShell {...props} widgetType="CardinalVectorBars">
      {sectors.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No directional bins</div>}
    </BentoWidgetShell>
  );
};

export const TransitionMatrixMiniView: React.FC<BentoWidgetProps> = (props) => {
  const { links } = cleanSankeySummary(props.data);
  const topLinks = [...links].sort((a, b) => Number(b.value || 0) - Number(a.value || 0)).slice(0, 6);

  return (
    <BentoWidgetShell {...props} widgetType="TransitionMatrixMini">
      <div className="flex flex-col justify-between gap-1 h-full overflow-hidden text-[9px] font-mono">
        {topLinks.map((lk, idx) => (
          <div key={idx} className="flex items-center justify-between gap-1.5 border-b border-border/40 pb-0.5">
            <span className="truncate text-foreground">
              {String(lk.source || '').replace(/\s*\(Start\)$/i, '')} → {String(lk.target || '').replace(/\s*\(End\)$/i, '')}
            </span>
            <span className="font-semibold text-sky-400 shrink-0">{fmtNum(Number(lk.value), 1)} {props.data?.unit || '%'}</span>
          </div>
        ))}
      </div>
    </BentoWidgetShell>
  );
};

export const NetFluxWaterfallView: React.FC<BentoWidgetProps> = (props) => {
  const { startTotals, endTotals } = cleanSankeySummary(props.data);
  const classes = Array.from(new Set([...Object.keys(startTotals), ...Object.keys(endTotals)])).slice(0, 7);
  const deltas = classes.map((c) => Number(((endTotals[c] || 0) - (startTotals[c] || 0)).toFixed(2)));

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: classes },
    yAxis: { type: 'value', name: `Net Δ ${props.data?.unit || '%'}` },
    series: [{
      type: 'bar',
      data: deltas.map((d) => ({ value: d, itemStyle: { color: d >= 0 ? '#2dd4bf' : '#f43f5e' } })),
    }],
  }), [classes, deltas, props.data?.unit]);

  return (
    <BentoWidgetShell {...props} widgetType="NetFluxWaterfall">
      {classes.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No flux data</div>}
    </BentoWidgetShell>
  );
};

export const StabilityIndexTileView: React.FC<BentoWidgetProps> = (props) => {
  const { links, persistencePct } = cleanSankeySummary(props.data);
  const topShift = [...links]
    .filter((l) => String(l.source).replace(/\s*\(Start\)$/i, '') !== String(l.target).replace(/\s*\(End\)$/i, ''))
    .sort((a, b) => Number(b.value || 0) - Number(a.value || 0))[0];

  return (
    <BentoWidgetShell {...props} widgetType="StabilityIndexTile">
      <div className="flex flex-col justify-between h-full py-0.5">
        <div className="flex items-baseline justify-between">
          <span className="text-[9px] font-mono text-muted-foreground">Stability Index</span>
          <span className="text-base font-bold font-mono text-teal-400">{persistencePct.toFixed(1)}%</span>
        </div>
        <span className="text-[9px] font-mono text-foreground/85 truncate">
          {topShift
            ? `Top Shift: ${String(topShift.source).replace(/\s*\(Start\)$/i, '')} → ${String(topShift.target).replace(/\s*\(End\)$/i, '')} (${fmtNum(Number(topShift.value), 1)})`
            : 'All classes stable'}
        </span>
      </div>
    </BentoWidgetShell>
  );
};

export const FLOW_WIDGETS: Record<string, WidgetRenderer> = {
  SankeyFlow: SankeyFlowView as WidgetRenderer,
  PolarRose: PolarRoseView as WidgetRenderer,
  PersistenceGauge: PersistenceGaugeView,
  GainLossMirrorBar: GainLossMirrorBarView,
  ChordTransitionRing: ChordTransitionRingView,
  CompassAspectDial: CompassAspectDialView,
  CardinalVectorBars: CardinalVectorBarsView,
  TransitionMatrixMini: TransitionMatrixMiniView,
  NetFluxWaterfall: NetFluxWaterfallView,
  StabilityIndexTile: StabilityIndexTileView,
};
