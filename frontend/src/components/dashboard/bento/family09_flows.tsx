import { EChartBox } from '@/components/a2ui/EChartBox';
import { getPalette, HeatmapMatrixView, SankeyFlowView } from '../ScientificWidgets';
import { BentoCard } from './BentoCard';
import { BentoWidgetRenderer, resolveBentoChartHeight } from './types';
import { extractFlows, extractMatrix, fmtVal, useLiveDataModel } from './extractors';

export const TransitionChordBarView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const { links, unit } = extractFlows(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 160);
  const top = [...links].sort((a, b) => b.value - a.value).slice(0, 7).reverse();

  return (
    <BentoCard widgetType="TransitionChordBar" widgetProps={props} expandable>
      {top.length ? (
        <EChartBox
          height={h}
          fill
          option={{
            legend: { show: true, top: 0 },
            tooltip: { trigger: 'axis' },
            xAxis: { type: 'value', name: unit || 'Area' },
            yAxis: { type: 'category', name: 'Transition', data: top.map((l) => `${l.source} -> ${l.target}`) },
            series: [{ name: unit ? `Flow (${unit})` : 'Transition Flow', type: 'bar', data: top.map((l) => Number(l.value.toFixed(2))), itemStyle: { color: pal.primary } }],
          }}
        />
      ) : (
        <div className="text-xs text-muted-foreground m-auto">No transition flows available.</div>
      )}
    </BentoCard>
  );
};

export const NetGainLossBarsView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const { links, unit } = extractFlows(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 160);
  const net = new Map<string, number>();
  links.forEach((l) => {
    const src = l.source.replace(/\s*\(Start\)$/i, '');
    const tgt = l.target.replace(/\s*\(End\)$/i, '');
    if (src === tgt) return;
    net.set(src, (net.get(src) || 0) - l.value);
    net.set(tgt, (net.get(tgt) || 0) + l.value);
  });
  const items = Array.from(net.entries()).slice(0, 8);

  return (
    <BentoCard widgetType="NetGainLossBars" widgetProps={props} expandable>
      {items.length ? (
        <EChartBox
          height={h}
          fill
          option={{
            legend: { show: true, top: 0 },
            tooltip: { trigger: 'axis' },
            xAxis: { type: 'category', name: 'Class', data: items.map((x) => x[0]) },
            yAxis: { type: 'value', name: `Net ${unit}` },
            series: [
              {
                name: unit ? `Net Gain/Loss (${unit})` : 'Net Gain/Loss',
                type: 'bar',
                data: items.map(([, v]) => ({
                  value: Number(v.toFixed(2)),
                  itemStyle: { color: v >= 0 ? pal.primary : '#f43f5e' },
                })),
              },
            ],
          }}
        />
      ) : (
        <div className="text-xs text-muted-foreground m-auto">No net transition flows available.</div>
      )}
    </BentoCard>
  );
};

export const StateChangeMatrixView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const mat = extractMatrix(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 160);
  const maxVal = Math.max(...mat.cells.map((c) => c[2]), 1);

  return (
    <BentoCard widgetType="StateChangeMatrix" widgetProps={props} expandable>
      {mat.cells.length ? (
        <EChartBox
          height={h}
          fill
          option={{
            tooltip: { trigger: 'item' },
            xAxis: {
              type: 'category',
              name: 'Target Class',
              data: mat.cols.slice(0, 6),
              axisLabel: { show: true, interval: 0, rotate: 18, fontSize: 9.5 },
            },
            yAxis: {
              type: 'category',
              name: 'Source',
              data: mat.rows.slice(0, 6),
              axisLabel: { show: true, interval: 0, fontSize: 9.5 },
            },
            visualMap: { min: 0, max: maxVal, show: true, orient: 'horizontal', top: 0, right: 8, itemWidth: 10, itemHeight: 68, textStyle: { color: '#94a3b8', fontSize: 8.5 }, text: ['High', 'Low'], inRange: { color: ['#0f172a', pal.secondary, pal.primary] } },
            series: [{ name: mat.unit ? `Value (${mat.unit})` : 'Transition Share', type: 'heatmap', data: mat.cells, label: { show: true, fontSize: 9 } }],
          }}
        />
      ) : (
        <div className="text-xs text-muted-foreground m-auto">No 2D matrix available.</div>
      )}
    </BentoCard>
  );
};

export const PersistenceTurnoverBarView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const { links, unit } = extractFlows(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 160);
  const stable = new Map<string, number>();
  const changed = new Map<string, number>();
  links.forEach((l) => {
    const src = l.source.replace(/\s*\(Start\)$/i, '');
    const tgt = l.target.replace(/\s*\(End\)$/i, '');
    if (src === tgt) {
      stable.set(src, (stable.get(src) || 0) + l.value);
    } else {
      changed.set(src, (changed.get(src) || 0) + l.value);
    }
  });
  const keys = Array.from(new Set([...stable.keys(), ...changed.keys()])).slice(0, 6);

  return (
    <BentoCard widgetType="PersistenceTurnoverBar" widgetProps={props} expandable>
      {keys.length ? (
        <EChartBox
          height={h}
          fill
          option={{
            tooltip: { trigger: 'axis' },
            legend: { show: true, top: 0 },
            xAxis: { type: 'category', name: 'Class', data: keys },
            yAxis: { type: 'value', name: unit || 'Area' },
            series: [
              { name: 'Stable', type: 'bar', stack: 'st', data: keys.map((k) => Number((stable.get(k) || 0).toFixed(2))), itemStyle: { color: pal.primary } },
              { name: 'Converted', type: 'bar', stack: 'st', data: keys.map((k) => Number((changed.get(k) || 0).toFixed(2))), itemStyle: { color: pal.tertiary } },
            ],
          }}
        />
      ) : (
        <div className="text-xs text-muted-foreground m-auto">No persistence data available.</div>
      )}
    </BentoCard>
  );
};

export const FlowMagnitudeListView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const { links, unit } = extractFlows(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const top = [...links].sort((a, b) => b.value - a.value).slice(0, 8);
  const maxV = top[0]?.value || 1;

  return (
    <BentoCard widgetType="FlowMagnitudeList" widgetProps={props}>
      <div className="flex flex-col gap-1.5 overflow-y-auto no-scrollbar">
        {top.map((l, i) => (
          <div key={i} className="rounded-md bg-muted px-2 py-1 text-[10.5px]">
            <div className="flex justify-between gap-2">
              <span className="truncate text-foreground">{l.source} &rarr; {l.target}</span>
              <span className="font-mono font-semibold shrink-0">{fmtVal(l.value, 1)} {unit}</span>
            </div>
            <div className="w-full h-1 rounded-full bg-card mt-1 overflow-hidden">
              <div className="h-full" style={{ width: `${(l.value / maxV) * 100}%`, backgroundColor: pal.primary }} />
            </div>
          </div>
        ))}
      </div>
    </BentoCard>
  );
};

export const CrossClassMatrixView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const mat = extractMatrix(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 160);
  const rowSums = new Map<number, number>();
  mat.cells.forEach(([_, r, v]) => rowSums.set(r, (rowSums.get(r) || 0) + v));
  const normCells = mat.cells.map(([c, r, v]) => [c, r, Number(((v / Math.max(1e-6, rowSums.get(r) || 1)) * 100).toFixed(1))]);

  return (
    <BentoCard widgetType="CrossClassMatrix" widgetProps={props} expandable>
      {normCells.length ? (
        <EChartBox
          height={h}
          fill
          option={{
            tooltip: { trigger: 'item' },
            xAxis: {
              type: 'category',
              name: 'Target Class',
              data: mat.cols.slice(0, 6),
              axisLabel: { show: true, interval: 0, rotate: 18, fontSize: 9.5 },
            },
            yAxis: {
              type: 'category',
              name: 'Source',
              data: mat.rows.slice(0, 6),
              axisLabel: { show: true, interval: 0, fontSize: 9.5 },
            },
            visualMap: { min: 0, max: 100, show: true, orient: 'horizontal', top: 0, right: 8, itemWidth: 10, itemHeight: 68, textStyle: { color: '#94a3b8', fontSize: 8.5 }, text: ['100%', '0%'], inRange: { color: ['#0f172a', pal.primary] } },
            series: [{ name: 'Row Transition %', type: 'heatmap', data: normCells, label: { show: true, formatter: (p: any) => `${p.data[2]}%`, fontSize: 9 } }],
          }}
        />
      ) : (
        <div className="text-xs text-muted-foreground m-auto">No matrix data available.</div>
      )}
    </BentoCard>
  );
};

export const DirectionalShiftBarsView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const { links, unit } = extractFlows(props.data, dm);
  const pal = getPalette(props.domainTheme);
  const h = resolveBentoChartHeight(props, 160);
  const inflow = new Map<string, number>();
  const outflow = new Map<string, number>();
  links.forEach((l) => {
    const src = l.source.replace(/\s*\(Start\)$/i, '');
    const tgt = l.target.replace(/\s*\(End\)$/i, '');
    if (src === tgt) return;
    outflow.set(src, (outflow.get(src) || 0) + l.value);
    inflow.set(tgt, (inflow.get(tgt) || 0) + l.value);
  });
  const keys = Array.from(new Set([...inflow.keys(), ...outflow.keys()])).slice(0, 6);

  return (
    <BentoCard widgetType="DirectionalShiftBars" widgetProps={props} expandable>
      {keys.length ? (
        <EChartBox
          height={h}
          fill
          option={{
            tooltip: { trigger: 'axis' },
            legend: { show: true, top: 0 },
            xAxis: { type: 'category', name: 'Class', data: keys },
            yAxis: { type: 'value', name: unit || 'Area' },
            series: [
              { name: 'Inflow', type: 'bar', data: keys.map((k) => Number((inflow.get(k) || 0).toFixed(2))), itemStyle: { color: pal.primary } },
              { name: 'Outflow', type: 'bar', data: keys.map((k) => -Number((outflow.get(k) || 0).toFixed(2))), itemStyle: { color: '#f43f5e' } },
            ],
          }}
        />
      ) : (
        <div className="text-xs text-muted-foreground m-auto">No directional flows available.</div>
      )}
    </BentoCard>
  );
};

export const FluxBalanceChartView: BentoWidgetRenderer = (props) => {
  const dm = useLiveDataModel();
  const { links, unit } = extractFlows(props.data, dm);
  const pal = getPalette(props.domainTheme);
  let stableTotal = 0;
  let churnTotal = 0;
  links.forEach((l) => {
    const src = l.source.replace(/\s*\(Start\)$/i, '');
    const tgt = l.target.replace(/\s*\(End\)$/i, '');
    if (src === tgt) stableTotal += l.value;
    else churnTotal += l.value;
  });
  const total = Math.max(1e-6, stableTotal + churnTotal);

  return (
    <BentoCard widgetType="FluxBalanceChart" widgetProps={props}>
      <div className="flex flex-col justify-between h-full gap-2">
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg bg-muted p-2">
            <div className="text-[10px] text-muted-foreground">Stable Core</div>
            <div className="text-sm font-bold font-mono" style={{ color: pal.primary }}>
              {fmtVal(stableTotal, 1)} {unit}
            </div>
          </div>
          <div className="rounded-lg bg-muted p-2">
            <div className="text-[10px] text-muted-foreground">Active Flux</div>
            <div className="text-sm font-bold font-mono" style={{ color: pal.tertiary }}>
              {fmtVal(churnTotal, 1)} {unit}
            </div>
          </div>
        </div>
        <div className="w-full h-2.5 rounded-full bg-muted overflow-hidden flex">
          <div style={{ width: `${(stableTotal / total) * 100}%`, backgroundColor: pal.primary }} />
          <div style={{ width: `${(churnTotal / total) * 100}%`, backgroundColor: pal.tertiary }} />
        </div>
        <div className="text-[10px] text-muted-foreground">
          {fmtVal((churnTotal / total) * 100, 1)}% total area converted across states
        </div>
      </div>
    </BentoCard>
  );
};

export const FLOW_WIDGETS: Record<string, BentoWidgetRenderer> = {
  SankeyFlow: SankeyFlowView,
  HeatmapMatrix: HeatmapMatrixView,
  TransitionChordBar: TransitionChordBarView,
  NetGainLossBars: NetGainLossBarsView,
  StateChangeMatrix: StateChangeMatrixView,
  PersistenceTurnoverBar: PersistenceTurnoverBarView,
  FlowMagnitudeList: FlowMagnitudeListView,
  CrossClassMatrix: CrossClassMatrixView,
  DirectionalShiftBars: DirectionalShiftBarsView,
  FluxBalanceChart: FluxBalanceChartView,
};
