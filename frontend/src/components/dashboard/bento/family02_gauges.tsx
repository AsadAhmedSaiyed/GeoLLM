import React from 'react';
import { EChartBox } from '@/components/a2ui/EChartBox';
import { getPalette } from '../ScientificWidgets';
import { BentoCard } from './BentoCard';
import { BentoWidgetProps, BentoWidgetRenderer, resolveBentoChartHeight, resolveBentoDensity } from './types';
import { extractBins, extractCategories, fmtVal, useLiveBentoMetrics, useLiveDataModel } from './extractors';

const EChartGaugeView: React.FC<{
  widgetType: string;
  props: BentoWidgetProps;
  value: number;
  min: number;
  max: number;
  unit?: string;
  startAngle?: number;
  endAngle?: number;
  label: string;
  footer?: string;
}> = ({ widgetType, props, value, min, max, unit = '', startAngle = 195, endAngle = -15, label, footer }) => {
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 140);
  const density = resolveBentoDensity(props.cellW, props.cellH, props.allocatedWidthPx, props.allocatedHeightPx, props.isModal);
  const isMicro = density === 'micro';
  const isFullRing = Math.abs(startAngle - endAngle) >= 300;
  const safeMax = max > min ? max : min + 1;
  const clamped = Math.max(min, Math.min(safeMax, value));

  const option = {
    series: [
      {
        type: 'gauge',
        startAngle,
        endAngle,
        min,
        max: safeMax,
        splitNumber: 2,
        radius: isFullRing ? '88%' : '98%',
        center: isFullRing ? ['50%', '50%'] : ['50%', '70%'],
        progress: { show: true, width: isMicro ? 7 : 9, roundCap: true, itemStyle: { color: pal.primary } },
        axisLine: { lineStyle: { width: isMicro ? 7 : 9, color: [[1, 'rgba(148,163,184,0.18)']] } },
        pointer: { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
        axisLabel: {
          show: !isFullRing && !isMicro,
          distance: 11,
          fontSize: 8.5,
          color: '#64748b',
          formatter: (v: number) => fmtVal(v, 0),
        },
        detail: {
          valueAnimation: true,
          offsetCenter: isFullRing ? [0, '2%'] : [0, '-12%'],
          fontSize: isMicro ? 13 : 16,
          fontWeight: 700,
          color: '#f8fafc',
          formatter: (v: number) => `${fmtVal(v, 1)}${unit}`,
        },
        title: {
          show: !isFullRing && !isMicro,
          offsetCenter: [0, '20%'],
          fontSize: 10,
          color: '#94a3b8',
        },
        data: [{ value: Number(clamped.toFixed(2)), name: label }],
      },
    ],
  };

  return (
    <BentoCard widgetType={widgetType} widgetProps={props} expandable={!isMicro}>
      <div className="flex flex-col h-full gap-1">
        <div className="flex-1 min-h-0">
          <EChartBox option={option} height={h} fill />
        </div>
        {footer && (
          <div className="text-[9.5px] text-muted-foreground text-center truncate px-1 shrink-0" title={footer}>
            {footer}
          </div>
        )}
      </div>
    </BentoCard>
  );
};

export const SemiArcGaugeView: BentoWidgetRenderer = (props) => {
  const m = useLiveBentoMetrics(props.data);
  return (
    <EChartGaugeView
      widgetType="SemiArcGauge"
      props={props}
      value={m.mean ?? 0}
      min={m.p02 ?? 0}
      max={m.p98 ?? 100}
      unit={m.unit ? ` ${m.unit}` : ''}
      startAngle={180}
      endAngle={0}
      label={`Average (${m.unit || 'val'})`}
      footer={`Range ${fmtVal(m.p02)}–${fmtVal(m.p98)} ${m.unit}`}
    />
  );
};

export const RadialProgressDialView: BentoWidgetRenderer = (props) => {
  const m = useLiveBentoMetrics(props.data);
  return (
    <EChartGaugeView
      widgetType="RadialProgressDial"
      props={props}
      value={m.validPct}
      min={0}
      max={100}
      unit="%"
      startAngle={90}
      endAngle={-270}
      label="Valid Coverage"
      footer={`Mapped area · Missing ${fmtVal(m.nodataPct, 1)}%`}
    />
  );
};

export const BulletTargetBarView: BentoWidgetRenderer = (props) => {
  const m = useLiveBentoMetrics(props.data);
  const pal = getPalette(props.domainTheme);
  const min = m.p02 ?? m.min ?? 0;
  const max = m.p98 ?? m.max ?? 100;

  return (
    <BentoCard widgetType="BulletTargetBar" widgetProps={props} expandable={false}>
      <div className="flex flex-col justify-between h-full gap-1.5">
        <div className="flex items-baseline justify-between gap-2 my-auto">
          <span className="text-xl font-bold font-mono tabular-nums" style={{ color: pal.primary }}>
            {fmtVal(m.mean)} {m.unit}
          </span>
          <span className="text-[10px] font-mono text-muted-foreground">
            Median {fmtVal(m.median)} {m.unit}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5 text-[9.5px] shrink-0">
          <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1">
            <div className="text-muted-foreground">Low (2%)</div>
            <div className="font-mono font-semibold text-foreground">{fmtVal(min)}</div>
          </div>
          <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1">
            <div className="text-muted-foreground">Middle 50%</div>
            <div className="font-mono font-semibold text-foreground">{fmtVal(m.iqr)}</div>
          </div>
          <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1">
            <div className="text-muted-foreground">High (98%)</div>
            <div className="font-mono font-semibold text-foreground">{fmtVal(max)}</div>
          </div>
        </div>
      </div>
    </BentoCard>
  );
};

export const ThresholdMeterView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const m = useLiveBentoMetrics(props.data);
  const bins = extractBins(props.data, dm);
  const p75 = m.p75 ?? m.median ?? 0;
  const abovePct = bins.length
    ? bins.filter((b) => b.center >= p75).reduce((a, b) => a + b.pct, 0)
    : 25;
  const pal = getPalette(props.domainTheme);

  return (
    <BentoCard widgetType="ThresholdMeter" widgetProps={props} expandable={false}>
      <div className="flex flex-col justify-between h-full gap-1.5">
        <div className="flex items-baseline justify-between my-auto">
          <span className="text-xl font-bold font-mono" style={{ color: pal.primary }}>
            {fmtVal(abovePct, 1)}%
          </span>
          <span className="text-[10px] text-muted-foreground font-mono">
            Cutoff ≥ {fmtVal(p75)} {m.unit}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5 text-[9.5px] shrink-0">
          <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1">
            <div className="text-muted-foreground">Top 25%</div>
            <div className="font-mono font-semibold text-foreground">{fmtVal(abovePct, 1)}%</div>
          </div>
          <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1">
            <div className="text-muted-foreground">Lower 75%</div>
            <div className="font-mono font-semibold text-foreground">{fmtVal(Math.max(0, 100 - abovePct), 1)}%</div>
          </div>
        </div>
      </div>
    </BentoCard>
  );
};

export const BalanceScaleGaugeView: BentoWidgetRenderer = (props) => {
  const m = useLiveBentoMetrics(props.data);
  const pal = getPalette(props.domainTheme);
  const min = m.min ?? 0;
  const max = m.max ?? 100;
  const med = m.median ?? (min + max) / 2;
  const pct = max > min ? Math.max(4, Math.min(96, ((med - min) / (max - min)) * 100)) : 50;

  return (
    <BentoCard widgetType="BalanceScaleGauge" widgetProps={props} expandable={false}>
      <div className="flex flex-col justify-between h-full gap-1.5">
        <div className="flex items-baseline justify-between my-auto">
          <span className="text-xl font-bold font-mono" style={{ color: pal.primary }}>
            {fmtVal(pct, 0)}%
          </span>
          <span className="text-[10px] text-muted-foreground">Median position in span</span>
        </div>
        <div className="grid grid-cols-3 gap-1.5 text-[9.5px] shrink-0">
          <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1">
            <div className="text-muted-foreground">Min</div>
            <div className="font-mono font-semibold text-foreground truncate">{fmtVal(min)}</div>
          </div>
          <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1">
            <div className="text-muted-foreground">Median</div>
            <div className="font-mono font-semibold text-foreground truncate">{fmtVal(med)}</div>
          </div>
          <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1">
            <div className="text-muted-foreground">Max</div>
            <div className="font-mono font-semibold text-foreground truncate">{fmtVal(max)}</div>
          </div>
        </div>
      </div>
    </BentoCard>
  );
};

export const SkewnessMeterView: BentoWidgetRenderer = (props) => {
  const m = useLiveBentoMetrics(props.data);
  const skew = m.skewness ?? 0;
  const pal = getPalette(props.domainTheme);
  const label = Math.abs(skew) < 0.25 ? 'Near Symmetric' : skew > 0 ? 'Right-Tailed' : 'Left-Tailed';

  return (
    <BentoCard widgetType="SkewnessMeter" widgetProps={props} expandable={false}>
      <div className="flex flex-col justify-between h-full gap-1.5">
        <div className="flex items-baseline justify-between my-auto">
          <span className="text-xl font-bold font-mono" style={{ color: pal.primary }}>
            {skew >= 0 ? '+' : ''}{fmtVal(skew)}
          </span>
          <span className="text-[10.5px] font-medium text-foreground">{label}</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5 text-[9.5px] shrink-0">
          <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1">
            <div className="text-muted-foreground">Mean</div>
            <div className="font-mono font-semibold text-foreground">{fmtVal(m.mean)} {m.unit}</div>
          </div>
          <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1">
            <div className="text-muted-foreground">Median</div>
            <div className="font-mono font-semibold text-foreground">{fmtVal(m.median)} {m.unit}</div>
          </div>
        </div>
      </div>
    </BentoCard>
  );
};

export const CoverageRingGaugeView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const m = useLiveBentoMetrics(props.data);
  const cats = extractCategories(props.data, dm);
  const topShare = cats[0]?.pct ?? m.validPct;
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 145);

  const option = {
    tooltip: { trigger: 'item', formatter: '{b}: {c}%' },
    legend: { bottom: 0, textStyle: { color: '#94a3b8', fontSize: 10 }, itemWidth: 9, itemHeight: 9 },
    series: [
      {
        name: 'Coverage vs Lead Share',
        type: 'pie',
        radius: ['46%', '70%'],
        center: ['50%', '43%'],
        label: { show: false },
        data: [
          { name: cats[0]?.name || 'Mapped', value: Number(topShare.toFixed(1)), itemStyle: { color: pal.primary } },
          {
            name: 'Other Valid',
            value: Number(Math.max(0, m.validPct - topShare).toFixed(1)),
            itemStyle: { color: pal.secondary },
          },
          ...(m.nodataPct > 0.2
            ? [{ name: 'NoData', value: Number(m.nodataPct.toFixed(1)), itemStyle: { color: '#334155' } }]
            : []),
        ],
      },
    ],
  };

  return (
    <BentoCard widgetType="CoverageRingGauge" widgetProps={props} expandable>
      <EChartBox option={option} height={h} fill />
    </BentoCard>
  );
};

export const ConfidenceDialView: BentoWidgetRenderer = (props) => {
  const m = useLiveBentoMetrics(props.data);
  const stability =
    m.mean && Math.abs(m.mean) > 1e-6 && m.iqr !== null
      ? Math.max(0, Math.min(100, 100 - Math.min(100, (m.iqr / Math.abs(m.mean)) * 45)))
      : 75;
  return (
    <EChartGaugeView
      widgetType="ConfidenceDial"
      props={props}
      value={stability}
      min={0}
      max={100}
      unit="%"
      label="Uniformity"
    />
  );
};

export const RiskIndexGaugeView: BentoWidgetRenderer = (props) => {
  const m = useLiveBentoMetrics(props.data);
  return (
    <EChartGaugeView
      widgetType="RiskIndexGauge"
      props={props}
      value={m.p90 ?? m.max ?? 0}
      min={m.min ?? 0}
      max={m.max ?? 100}
      unit={m.unit ? ` ${m.unit}` : ''}
      label="P90 Intensity"
    />
  );
};

export const ConcentrationMeterView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const cats = extractCategories(props.data, dm);
  const top1 = cats[0]?.pct ?? 0;
  const top2 = top1 + (cats[1]?.pct ?? 0);
  const pal = getPalette(props.domainTheme);

  return (
    <BentoCard widgetType="ConcentrationMeter" widgetProps={props} expandable={false}>
      <div className="flex flex-col justify-between h-full gap-1.5">
        <div className="flex items-baseline justify-between my-auto">
          <span className="text-xl font-bold font-mono" style={{ color: pal.primary }}>
            {fmtVal(top2, 1)}%
          </span>
          <span className="text-[10px] text-muted-foreground">Top-2 Combined Share</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5 text-[9.5px] shrink-0">
          <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1 min-w-0">
            <div className="text-muted-foreground truncate" title={cats[0]?.name}>#1 {cats[0]?.name || '—'}</div>
            <div className="font-mono font-semibold text-foreground">{fmtVal(top1, 1)}%</div>
          </div>
          <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1 min-w-0">
            <div className="text-muted-foreground truncate" title={cats[1]?.name}>#2 {cats[1]?.name || '—'}</div>
            <div className="font-mono font-semibold text-foreground">{cats[1] ? `${fmtVal(cats[1].pct, 1)}%` : '0.0%'}</div>
          </div>
        </div>
      </div>
    </BentoCard>
  );
};

export const GAUGE_WIDGETS: Record<string, BentoWidgetRenderer> = {
  SemiArcGauge: SemiArcGaugeView,
  RadialProgressDial: RadialProgressDialView,
  BulletTargetBar: BulletTargetBarView,
  ThresholdMeter: ThresholdMeterView,
  BalanceScaleGauge: BalanceScaleGaugeView,
  SkewnessMeter: SkewnessMeterView,
  CoverageRingGauge: CoverageRingGaugeView,
  ConfidenceDial: ConfidenceDialView,
  RiskIndexGauge: RiskIndexGaugeView,
  ConcentrationMeter: ConcentrationMeterView,
};
