import React from 'react';
import { getPalette, KpiSparkStripView } from '../ScientificWidgets';
import { BentoCard } from './BentoCard';
import { BentoWidgetProps, BentoWidgetRenderer, resolveBentoDensity } from './types';
import { extractCategories, fmtVal, useLiveBentoMetrics, useLiveDataModel } from './extractors';

const TileStatBlock: React.FC<{
  widgetType: string;
  props: BentoWidgetProps;
  primary: string;
  unit?: string;
  subLeft: string;
  subRight?: string;
  barPct?: number | null;
}> = ({ widgetType, props, primary, unit, subLeft, subRight }) => {
  const pal = getPalette(props.domainTheme);
  const density = resolveBentoDensity(props.cellW, props.cellH, props.allocatedWidthPx, props.allocatedHeightPx, props.isModal);
  const isMicro = density === 'micro';

  return (
    <BentoCard widgetType={widgetType} widgetProps={props} expandable={false}>
      <div className="flex flex-col justify-between h-full gap-1.5">
        <div className="flex items-baseline gap-1.5 min-w-0">
          <span
            className={`font-bold tabular-nums tracking-tight truncate ${
              isMicro ? 'text-[22px] leading-none' : 'text-[26px] leading-none'
            }`}
            style={{ color: pal.primary }}
          >
            {primary}
          </span>
          {unit && (
            <span className="text-[11px] font-medium text-muted-foreground shrink-0">{unit}</span>
          )}
        </div>

        {isMicro ? (
          <>
            <div className="text-[10.5px] leading-snug text-foreground/85 line-clamp-2 my-auto" title={subLeft}>
              {subLeft}
            </div>
            {subRight && (
              <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1 min-w-0 shrink-0">
                <div className="text-[9.5px] font-mono text-muted-foreground truncate" title={subRight}>
                  {subRight}
                </div>
              </div>
            )}
          </>
        ) : (
          <div className={`grid ${subRight ? 'grid-cols-2' : 'grid-cols-1'} gap-1.5 text-[9.5px] shrink-0`}>
            <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1 min-w-0">
              <div className="text-muted-foreground line-clamp-2 leading-tight" title={subLeft}>{subLeft}</div>
            </div>
            {subRight && (
              <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1 min-w-0">
                <div className="font-mono font-semibold text-foreground line-clamp-2 leading-tight text-right" title={subRight}>{subRight}</div>
              </div>
            )}
          </div>
        )}
      </div>
    </BentoCard>
  );
};

export const HeroMetricTileView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const m = useLiveBentoMetrics(props.data);
  if (m.isCategorical) {
    const cats = extractCategories(props.data, dm);
    const top = cats[0];
    return (
      <TileStatBlock
        widgetType="HeroMetricTile"
        props={props}
        primary={top ? `${fmtVal(top.pct, 1)}%` : `${fmtVal(m.validPct, 1)}%`}
        subLeft={top ? top.name : `${m.classCount} classes`}
        subRight={`${fmtVal(m.validPct, 1)}% valid`}
        barPct={top ? top.pct : m.validPct}
      />
    );
  }
  const pct =
    m.min !== null && m.max !== null && m.mean !== null && m.max > m.min
      ? ((m.mean - m.min) / (m.max - m.min)) * 100
      : null;
  return (
    <TileStatBlock
      widgetType="HeroMetricTile"
      props={props}
      primary={fmtVal(m.mean)}
      unit={m.unit}
      subLeft={`Median ${fmtVal(m.median)}`}
      subRight={m.std !== null ? `Spread ${fmtVal(m.std)}` : `Valid ${fmtVal(m.validPct, 1)}%`}
      barPct={pct}
    />
  );
};

export const DeltaBadgeTileView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const m = useLiveBentoMetrics(props.data);
  if (m.isCategorical) {
    const cats = extractCategories(props.data, dm);
    const top1 = cats[0];
    const top2 = cats[1];
    const leadGap = top1 && top2 ? top1.pct - top2.pct : top1?.pct ?? 0;
    return (
      <TileStatBlock
        widgetType="DeltaBadgeTile"
        props={props}
        primary={`+${fmtVal(leadGap, 1)}%`}
        subLeft={top1 ? `${top1.name} lead` : 'Class Lead'}
        subRight={top2 ? `vs ${top2.name}` : undefined}
      />
    );
  }
  const diff = m.mean !== null && m.median !== null ? m.mean - m.median : null;
  const skewDir = diff === null ? 'Symmetric' : Math.abs(diff) < 1e-6 ? 'Balanced' : diff > 0 ? 'Right-skew' : 'Left-skew';
  const sign = diff !== null && diff > 0 ? '+' : '';
  return (
    <TileStatBlock
      widgetType="DeltaBadgeTile"
      props={props}
      primary={diff !== null ? `${sign}${fmtVal(diff)}` : '—'}
      unit={m.unit}
      subLeft={skewDir}
      subRight={m.skewness !== null ? `Skew ${fmtVal(m.skewness)}` : undefined}
    />
  );
};

export const RangeSpanTileView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const m = useLiveBentoMetrics(props.data);
  const pal = getPalette(props.domainTheme);
  if (m.isCategorical) {
    const cats = extractCategories(props.data, dm);
    const top1 = cats[0];
    const top2 = cats[1];
    return (
      <BentoCard widgetType="RangeSpanTile" widgetProps={props} expandable={false}>
        <div className="flex flex-col justify-between h-full gap-1.5">
          <div className="flex items-baseline justify-between gap-2 my-auto">
            <span className="text-xl font-bold tabular-nums" style={{ color: pal.primary }}>
              {cats.length || m.classCount} Classes
            </span>
            <span className="text-[10px] font-mono text-muted-foreground">
              {fmtVal(m.validPct, 1)}% valid
            </span>
          </div>
          <div className={`grid ${top2 ? 'grid-cols-2' : 'grid-cols-1'} gap-1.5 text-[9.5px] shrink-0`}>
            <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1 min-w-0">
              <div className="text-muted-foreground truncate" title={top1?.name}>#1 {top1?.name || m.fileName}</div>
              <div className="font-mono font-semibold text-foreground">{top1 ? `${fmtVal(top1.pct, 1)}%` : '—'}</div>
            </div>
            {top2 && (
              <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1 min-w-0">
                <div className="text-muted-foreground truncate" title={top2.name}>#2 {top2.name}</div>
                <div className="font-mono font-semibold text-foreground">{fmtVal(top2.pct, 1)}%</div>
              </div>
            )}
          </div>
        </div>
      </BentoCard>
    );
  }
  const span = m.min !== null && m.max !== null ? m.max - m.min : null;

  return (
    <BentoCard widgetType="RangeSpanTile" widgetProps={props} expandable={false}>
      <div className="flex flex-col justify-between h-full gap-1.5">
        <div className="flex items-baseline justify-between gap-2 my-auto">
          <span className="text-lg font-bold font-mono tabular-nums" style={{ color: pal.primary }}>
            {fmtVal(span)} {m.unit}
          </span>
          <span className="text-[9.5px] text-muted-foreground font-mono">
            {m.iqr !== null ? `Middle 50%: ${fmtVal(m.iqr)}` : `Valid ${fmtVal(m.validPct, 1)}%`}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5 text-[9.5px] shrink-0">
          <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1 min-w-0">
            <div className="text-muted-foreground">Min</div>
            <div className="font-mono font-semibold text-foreground truncate">{fmtVal(m.min)}</div>
          </div>
          <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1 min-w-0">
            <div className="text-muted-foreground">Median</div>
            <div className="font-mono font-semibold text-foreground truncate">{fmtVal(m.median)}</div>
          </div>
          <div className="rounded-md bg-muted/85 border border-border/60 px-2 py-1 min-w-0">
            <div className="text-muted-foreground">Max</div>
            <div className="font-mono font-semibold text-foreground truncate">{fmtVal(m.max)}</div>
          </div>
        </div>
      </div>
    </BentoCard>
  );
};

export const CoverageRatioTileView: BentoWidgetRenderer = (props) => {
  const m = useLiveBentoMetrics(props.data);
  return (
    <TileStatBlock
      widgetType="CoverageRatioTile"
      props={props}
      primary={`${fmtVal(m.validPct, 1)}%`}
      subLeft="Valid mapped area"
      subRight={`Missing data ${fmtVal(m.nodataPct, 1)}%`}
      barPct={m.validPct}
    />
  );
};

export const ExtremePairTileView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const m = useLiveBentoMetrics(props.data);
  const pal = getPalette(props.domainTheme);
  if (m.isCategorical) {
    const cats = extractCategories(props.data, dm);
    const top1 = cats[0];
    const top2 = cats[1] || cats[cats.length - 1];
    return (
      <BentoCard widgetType="ExtremePairTile" widgetProps={props} expandable={false}>
        <div className="grid grid-cols-2 gap-2 h-full items-center">
          <div className="rounded-lg bg-muted p-2 flex flex-col justify-center min-w-0">
            <span className="text-[9.5px] uppercase tracking-wider text-muted-foreground line-clamp-2 leading-tight">
              {top1?.name || 'Primary'}
            </span>
            <span className="text-sm font-bold font-mono mt-0.5" style={{ color: pal.primary }}>
              {top1 ? `${fmtVal(top1.pct, 1)}%` : '—'}
            </span>
          </div>
          <div className="rounded-lg bg-muted p-2 flex flex-col justify-center min-w-0">
            <span className="text-[9.5px] uppercase tracking-wider text-muted-foreground line-clamp-2 leading-tight">
              {top2?.name || 'Secondary'}
            </span>
            <span className="text-sm font-bold font-mono mt-0.5" style={{ color: pal.secondary }}>
              {top2 ? `${fmtVal(top2.pct, 1)}%` : '—'}
            </span>
          </div>
        </div>
      </BentoCard>
    );
  }
  return (
    <BentoCard widgetType="ExtremePairTile" widgetProps={props} expandable={false}>
      <div className="grid grid-cols-2 gap-2 h-full items-center">
        <div className="rounded-lg bg-muted p-2 flex flex-col justify-center">
          <span className="text-[9.5px] uppercase tracking-wider text-muted-foreground">Typical Low</span>
          <span className="text-sm font-bold font-mono mt-0.5" style={{ color: pal.secondary }}>
            {fmtVal(m.p02)} {m.unit}
          </span>
        </div>
        <div className="rounded-lg bg-muted p-2 flex flex-col justify-center">
          <span className="text-[9.5px] uppercase tracking-wider text-muted-foreground">Typical High</span>
          <span className="text-sm font-bold font-mono mt-0.5" style={{ color: pal.primary }}>
            {fmtVal(m.p98)} {m.unit}
          </span>
        </div>
      </div>
    </BentoCard>
  );
};

export const QualityHealthTileView: BentoWidgetRenderer = (props) => {
  const m = useLiveBentoMetrics(props.data);
  const cv = m.mean && Math.abs(m.mean) > 1e-6 && m.std !== null ? (m.std / Math.abs(m.mean)) * 100 : null;
  const hasIqr = m.iqr !== null;
  return (
    <TileStatBlock
      widgetType="QualityHealthTile"
      props={props}
      primary={hasIqr ? fmtVal(m.iqr) : `${fmtVal(m.validPct, 1)}%`}
      unit={hasIqr ? (m.unit ? `${m.unit} middle 50%` : 'middle 50%') : 'valid'}
      subLeft={m.std !== null ? `Spread ${fmtVal(m.std)}` : m.dimensionsLabel}
      subRight={cv !== null ? `Variability ${fmtVal(cv, 0)}%` : m.resolutionLabel}
    />
  );
};

export const GridResolutionTileView: BentoWidgetRenderer = (props) => {
  const m = useLiveBentoMetrics(props.data);
  return (
    <TileStatBlock
      widgetType="GridResolutionTile"
      props={props}
      primary={m.resolutionLabel}
      subLeft={m.dimensionsLabel}
      subRight={m.crs}
    />
  );
};

export const DominantClassTileView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const m = useLiveBentoMetrics(props.data);
  const cats = extractCategories(props.data, dm);
  const top = cats[0];
  return (
    <TileStatBlock
      widgetType="DominantClassTile"
      props={props}
      primary={top ? `${fmtVal(top.pct, 1)}%` : `${fmtVal(m.validPct, 1)}%`}
      subLeft={top ? top.name : m.fileName}
      subRight={cats.length > 1 ? `2nd largest: ${fmtVal(cats[1].pct, 1)}%` : undefined}
      barPct={top ? top.pct : m.validPct}
    />
  );
};

export const ScientificTakeawayCardView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const m = useLiveBentoMetrics(props.data);
  const pal = getPalette(props.domainTheme);
  const af = (dm?.active_file || {}) as Record<string, any>;
  const taskObj = (dm?.task || {}) as Record<string, any>;
  const isTaskScope = props.scope === 'task';
  const fileName = String(af.file_name || '');
  const artifactDesc =
    fileName && taskObj.artifact_descriptions && typeof taskObj.artifact_descriptions === 'object'
      ? String(taskObj.artifact_descriptions[fileName] || '').trim()
      : '';
  const interp = typeof props.data?.interpretation === 'string' ? props.data.interpretation.trim() : '';
  const primaryInterp =
    typeof af.primary_chart_data?.interpretation === 'string'
      ? af.primary_chart_data.interpretation.trim()
      : '';
  const taskSummary = typeof taskObj.summary === 'string' ? taskObj.summary.trim() : '';
  const subtitleStr = String(props.subtitle || '').trim();

  const candidates = isTaskScope
    ? [interp, taskSummary, primaryInterp, artifactDesc, subtitleStr]
    : [interp, artifactDesc, primaryInterp, taskSummary, subtitleStr];
  const bodyText =
    candidates.find((c) => c.length > 0 && c !== subtitleStr) ||
    candidates.find((c) => c.length > 0) ||
    '';

  const rawKpis: any[] = Array.isArray(props.data)
    ? props.data
    : isTaskScope && Array.isArray(taskObj.kpis) && taskObj.kpis.length > 0
    ? taskObj.kpis
    : m.kpis;
  const chips = rawKpis
    .filter((k) => k && typeof k === 'object' && k.label && k.value !== undefined && String(k.value).trim() !== '')
    .slice(0, 3);

  return (
    <BentoCard widgetType="ScientificTakeawayCard" widgetProps={props} expandable={false}>
      <div className="flex flex-col justify-between h-full gap-2">
        {bodyText && (
          <p className="text-[11px] leading-relaxed text-foreground overflow-y-auto no-scrollbar">
            {bodyText}
          </p>
        )}
        {chips.length > 0 && (
          <div
            className="grid gap-1.5 border-t border-border pt-1.5 text-[10px] shrink-0"
            style={{ gridTemplateColumns: `repeat(${chips.length}, minmax(0, 1fr))` }}
          >
            {chips.map((k, idx) => (
              <div key={String(k.label)} className="rounded bg-muted px-2 py-1 min-w-0">
                <div className="text-muted-foreground truncate" title={String(k.label)}>
                  {String(k.label)}
                </div>
                <div
                  className="font-mono font-semibold text-foreground truncate"
                  style={idx === 0 ? { color: pal.primary } : undefined}
                  title={String(k.value)}
                >
                  {String(k.value)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </BentoCard>
  );
};

export const GLANCE_WIDGETS: Record<string, BentoWidgetRenderer> = {
  KpiSparkStrip: KpiSparkStripView,
  HeroMetricTile: HeroMetricTileView,
  DeltaBadgeTile: DeltaBadgeTileView,
  RangeSpanTile: RangeSpanTileView,
  CoverageRatioTile: CoverageRatioTileView,
  ExtremePairTile: ExtremePairTileView,
  QualityHealthTile: QualityHealthTileView,
  GridResolutionTile: GridResolutionTileView,
  DominantClassTile: DominantClassTileView,
  ScientificTakeawayCard: ScientificTakeawayCardView,
};
