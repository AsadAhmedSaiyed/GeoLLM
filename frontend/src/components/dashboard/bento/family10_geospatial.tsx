import { EChartBox } from '@/components/a2ui/EChartBox';
import { getPalette, PolarRoseView, ToolWorkbenchView } from '../ScientificWidgets';
import { BentoCard } from './BentoCard';
import { BentoWidgetRenderer, resolveBentoChartHeight } from './types';
import {
  extractBoxGroups,
  extractPolar,
  extractSeries,
  fmtVal,
  useLiveBentoMetrics,
  useLiveDataModel,
} from './extractors';

export const SpatialTransectProfileView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const { labels, values, unit } = extractSeries(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 155);

  return (
    <BentoCard widgetType="SpatialTransectProfile" widgetProps={props} expandable>
      {values.length ? (
        <EChartBox
          height={h}
          fill
          option={{
            legend: { show: true, top: 0 },
            tooltip: { trigger: 'axis' },
            xAxis: { type: 'category', data: labels, name: 'West → East' },
            yAxis: { type: 'value', name: unit || 'Value', scale: true },
            series: [{ name: unit ? `Spatial Profile (${unit})` : 'Spatial Profile', type: 'line', smooth: true, showSymbol: false, data: values, lineStyle: { color: pal.primary, width: 2.2 }, areaStyle: { color: pal.primary, opacity: 0.18 } }],
          }}
        />
      ) : (
        <div className="text-xs text-muted-foreground m-auto">No spatial transect available.</div>
      )}
    </BentoCard>
  );
};

const COMPASS_LABELS: Record<string, string> = {
  NW: 'North-West (NW)',
  NE: 'North-East (NE)',
  SW: 'South-West (SW)',
  SE: 'South-East (SE)',
  N: 'North (N)',
  S: 'South (S)',
  E: 'East (E)',
  W: 'West (W)',
};

export const QuadrantCompassGridView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const groups = extractBoxGroups(props.data, dm);
  const m = useLiveBentoMetrics(props.data);
  const pal = getPalette(props.domainTheme);
  const sectors = groups.slice(0, 4);

  return (
    <BentoCard widgetType="QuadrantCompassGrid" widgetProps={props} expandable={false}>
      <div className="grid grid-cols-2 grid-rows-2 gap-2 h-full">
        {(sectors.length ? sectors : [
          { name: 'NW', median: m.median ?? 0, q1: m.p25 ?? 0, q3: m.p75 ?? 0 },
          { name: 'NE', median: m.median ?? 0, q1: m.p25 ?? 0, q3: m.p75 ?? 0 },
          { name: 'SW', median: m.median ?? 0, q1: m.p25 ?? 0, q3: m.p75 ?? 0 },
          { name: 'SE', median: m.median ?? 0, q1: m.p25 ?? 0, q3: m.p75 ?? 0 },
        ]).map((q) => {
          const fullLabel = COMPASS_LABELS[String(q.name || '').trim().toUpperCase()] || q.name;
          return (
            <div key={q.name} className="rounded-lg bg-muted border border-border/50 px-2.5 py-2 flex flex-col justify-between min-w-0">
              <div className="flex items-center justify-between gap-1.5 min-w-0">
                <span className="text-[10.5px] font-semibold text-foreground/90 truncate" title={fullLabel}>
                  {fullLabel}
                </span>
                <span className="text-[9px] uppercase tracking-wider text-muted-foreground shrink-0">
                  Median
                </span>
              </div>
              <div className="text-lg font-bold font-mono tabular-nums leading-tight my-auto" style={{ color: pal.primary }}>
                {fmtVal(q.median)} {m.unit}
              </div>
              <div className="rounded bg-background/55 border border-border/40 px-2 py-1 flex items-center justify-between gap-1.5 text-[9.5px] min-w-0">
                <span className="text-muted-foreground truncate">Middle 50% range</span>
                <span className="font-mono font-semibold text-foreground shrink-0">
                  {fmtVal(q.q1, 1)}–{fmtVal(q.q3, 1)} {m.unit}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </BentoCard>
  );
};

export const BoundingBoxFootprintView: BentoWidgetRenderer = (props) => {
  const m = useLiveBentoMetrics(props.data);
  const b = m.boundsWgs84;
  return (
    <BentoCard widgetType="BoundingBoxFootprint" widgetProps={props} expandable={false}>
      <div className="grid grid-cols-2 gap-1.5 h-full items-center text-[10px]">
        <div className="rounded bg-muted px-2 py-1.5">
          <div className="text-muted-foreground">West / East</div>
          <div className="font-mono font-semibold text-foreground truncate">
            {b ? `${b[0].toFixed(3)}°, ${b[2].toFixed(3)}°` : '—'}
          </div>
        </div>
        <div className="rounded bg-muted px-2 py-1.5">
          <div className="text-muted-foreground">South / North</div>
          <div className="font-mono font-semibold text-foreground truncate">
            {b ? `${b[1].toFixed(3)}°, ${b[3].toFixed(3)}°` : '—'}
          </div>
        </div>
        <div className="rounded bg-muted px-2 py-1 col-span-2 flex justify-between">
          <span className="text-muted-foreground">{m.crs}</span>
          <span className="font-mono text-foreground">{m.dimensionsLabel} ({m.resolutionLabel})</span>
        </div>
      </div>
    </BentoCard>
  );
};

export const ElevationSlopeProfileView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const { labels, values, unit } = extractSeries(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 155);
  const slopes = values.map((v, i) => (i === 0 ? 0 : Number(Math.abs(v - values[i - 1]).toFixed(3))));

  return (
    <BentoCard widgetType="ElevationSlopeProfile" widgetProps={props} expandable>
      {slopes.length ? (
        <EChartBox
          height={h}
          fill
          option={{
            legend: { show: true, top: 0 },
            tooltip: { trigger: 'axis' },
            xAxis: { type: 'category', name: 'West → East', data: labels },
            yAxis: { type: 'value', name: unit ? `Step Change (${unit})` : 'Step Change' },
            series: [{ name: 'Step Change', type: 'bar', data: slopes, itemStyle: { color: pal.secondary } }],
          }}
        />
      ) : (
        <div className="text-xs text-muted-foreground m-auto">No gradient profile available.</div>
      )}
    </BentoCard>
  );
};

export const AspectRoseCompassView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const { sectors, values, unit } = extractPolar(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 155);

  return (
    <BentoCard widgetType="AspectRoseCompass" widgetProps={props} expandable>
      {values.length ? (
        <EChartBox
          height={h}
          fill
          option={{
            legend: { show: true, top: 0 },
            tooltip: { trigger: 'item' },
            polar: { radius: '66%', center: ['50%', '58%'] },
            angleAxis: {
              type: 'category',
              data: sectors,
              startAngle: 90,
              axisLabel: { fontSize: 10, color: '#cbd5e1', margin: 10 },
            },
            radiusAxis: {
              splitNumber: 3,
              z: 10,
              axisLabel: {
                fontSize: 8.5,
                color: '#e2e8f0',
                backgroundColor: 'rgba(11, 15, 23, 0.86)',
                padding: [1, 4],
                borderRadius: 3,
                formatter: '{value}%',
              },
            },
            series: [{ name: unit ? `Directional Share (${unit})` : 'Directional Share (%)', type: 'bar', data: values, coordinateSystem: 'polar', itemStyle: { color: pal.primary, opacity: 0.85 } }],
          }}
        />
      ) : (
        <div className="text-xs text-muted-foreground m-auto">No directional rose available.</div>
      )}
    </BentoCard>
  );
};

export const SpatialHotspotStripView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const { labels, values, unit } = extractSeries(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const maxV = Math.max(...values, 1);
  const minV = Math.min(...values, 0);
  const span = maxV > minV ? maxV - minV : 1;

  return (
    <BentoCard widgetType="SpatialHotspotStrip" widgetProps={props}>
      <div className="flex flex-col justify-between h-full gap-1.5">
        <div className="flex-1 min-h-[44px] flex items-end gap-1">
          {values.slice(0, 20).map((v, i) => {
            const pct = Math.max(12, ((v - minV) / span) * 100);
            const isPeak = v >= minV + 0.8 * span;
            return (
              <div
                key={i}
                className="flex-1 rounded-t-sm"
                style={{ height: `${pct}%`, backgroundColor: isPeak ? pal.tertiary : pal.primary }}
                title={`${labels[i]}: ${fmtVal(v)} ${unit}`}
              />
            );
          })}
        </div>
        <div className="flex justify-between text-[9.5px] font-mono text-muted-foreground shrink-0">
          <span>West Low {fmtVal(minV)}</span>
          <span>Peak {fmtVal(maxV)} {unit} East</span>
        </div>
      </div>
    </BentoCard>
  );
};

export const LayerComparisonCardView: BentoWidgetRenderer = (props) => {
  const m = useLiveBentoMetrics(props.data);
  const pal = getPalette(props.domainTheme);
  return (
    <BentoCard widgetType="LayerComparisonCard" widgetProps={props} expandable={false}>
      <div className="flex flex-col justify-between h-full gap-1.5 text-[10.5px]">
        <div className="flex items-center justify-between">
          <span className="font-mono font-semibold text-foreground truncate">{m.fileName}</span>
          <span className="font-mono font-semibold" style={{ color: pal.primary }}>
            {fmtVal(m.validPct, 1)}% valid
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5 font-mono text-[10px]">
          <div className="rounded bg-muted p-1.5">
            <div className="text-muted-foreground">Min</div>
            <div>{fmtVal(m.min)}</div>
          </div>
          <div className="rounded bg-muted p-1.5">
            <div className="text-muted-foreground">Mean</div>
            <div>{fmtVal(m.mean)}</div>
          </div>
          <div className="rounded bg-muted p-1.5">
            <div className="text-muted-foreground">Max</div>
            <div>{fmtVal(m.max)}</div>
          </div>
        </div>
      </div>
    </BentoCard>
  );
};

export const SpectralBandProfileView: BentoWidgetRenderer = (props) => {
  const m = useLiveBentoMetrics(props.data);
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 155);
  const layers = (m.siblingRasters || [])
    .filter((s: any) => typeof s?.mean === 'number')
    .slice(0, 6);

  return (
    <BentoCard widgetType="SpectralBandProfile" widgetProps={props} expandable>
      {layers.length ? (
        <EChartBox
          height={h}
          fill
          option={{
            legend: { show: true, top: 0 },
            tooltip: { trigger: 'axis' },
            xAxis: { type: 'category', name: 'Workspace Layer', data: layers.map((s: any) => String(s.file_name || '').replace(/\.tif+$/i, '')) },
            yAxis: { type: 'value', name: 'Mean Value', scale: true },
            series: [{ name: 'Layer Mean', type: 'bar', data: layers.map((s: any) => Number(s.mean.toFixed(2))), itemStyle: { color: pal.primary } }],
          }}
        />
      ) : (
        <div className="text-xs text-muted-foreground m-auto">Single raster layer in workspace.</div>
      )}
    </BentoCard>
  );
};

export const GEOSPATIAL_WIDGETS: Record<string, BentoWidgetRenderer> = {
  ToolWorkbench: ToolWorkbenchView,
  PolarRose: PolarRoseView,
  SpatialTransectProfile: SpatialTransectProfileView,
  QuadrantCompassGrid: QuadrantCompassGridView,
  BoundingBoxFootprint: BoundingBoxFootprintView,
  ElevationSlopeProfile: ElevationSlopeProfileView,
  AspectRoseCompass: AspectRoseCompassView,
  SpatialHotspotStrip: SpatialHotspotStripView,
  LayerComparisonCard: LayerComparisonCardView,
  SpectralBandProfile: SpectralBandProfileView,
};
