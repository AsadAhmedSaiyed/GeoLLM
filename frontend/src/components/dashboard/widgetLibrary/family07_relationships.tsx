import React, { useMemo } from 'react';
import { EChartBox } from '@/components/a2ui/EChartBox';
import {
  ScatterRegressionView,
  HeatmapMatrixView,
  ComboBarLineView,
  getPalette,
} from '../ScientificWidgets';
import { BentoWidgetShell } from './BentoWidgetShell';
import { BentoWidgetProps, WidgetRenderer } from './types';
import { fmtNum } from './dataExtractors';

export const ResidualErrorPlotView: React.FC<BentoWidgetProps> = (props) => {
  const palette = getPalette(props.domainTheme);
  const pts: number[][] = Array.isArray(props.data?.points) ? props.data.points : [];
  const slope = Number(props.data?.slope ?? 0);
  const intercept = Number(props.data?.intercept ?? 0);
  const resPts = pts.map((p) => [p[0], Number((p[1] - (slope * p[0] + intercept)).toFixed(4))]);

  const option = useMemo(() => ({
    xAxis: { type: 'value', name: props.data?.x_label || 'X', nameLocation: 'middle', scale: true },
    yAxis: { type: 'value', name: 'Residual', scale: true },
    series: [{
      type: 'scatter',
      symbolSize: 5,
      data: resPts,
      itemStyle: { color: palette.secondary, opacity: 0.7 },
      markLine: { silent: true, data: [{ yAxis: 0 }], lineStyle: { color: '#fb7185', type: 'dashed' } },
    }],
  }), [resPts, props.data?.x_label, palette.secondary]);

  return (
    <BentoWidgetShell {...props} widgetType="ResidualErrorPlot" badgeText={props.data?.r2 !== undefined ? `R²=${Number(props.data.r2).toFixed(2)}` : undefined}>
      {resPts.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No residuals</div>}
    </BentoWidgetShell>
  );
};

export const DensityHexScatterView: React.FC<BentoWidgetProps> = (props) => {
  const pts: number[][] = Array.isArray(props.data?.points) ? props.data.points : [];
  const palette = getPalette(props.domainTheme);
  const gSize = 6;
  const cells = useMemo(() => {
    if (pts.length === 0) return [];
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs) || minX + 1;
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys) || minY + 1;
    const grid: Record<string, number> = {};
    for (const [x, y] of pts) {
      const ix = Math.min(gSize - 1, Math.max(0, Math.floor(((x - minX) / Math.max(1e-9, maxX - minX)) * gSize)));
      const iy = Math.min(gSize - 1, Math.max(0, Math.floor(((y - minY) / Math.max(1e-9, maxY - minY)) * gSize)));
      const k = `${ix},${iy}`;
      grid[k] = (grid[k] || 0) + 1;
    }
    return Object.entries(grid).map(([k, v]) => {
      const [ix, iy] = k.split(',').map(Number);
      return [ix, iy, v];
    });
  }, [pts]);

  const maxC = Math.max(...cells.map((c) => c[2]), 1);
  const option = useMemo(() => ({
    xAxis: { type: 'category', data: ['1', '2', '3', '4', '5', '6'], name: props.data?.x_label || 'X Bin', nameLocation: 'middle' },
    yAxis: { type: 'category', data: ['1', '2', '3', '4', '5', '6'], name: props.data?.y_label || 'Y Bin' },
    visualMap: { min: 0, max: maxC, show: false, inRange: { color: ['#0f172a', palette.primary, '#fde047'] } },
    series: [{ type: 'heatmap', data: cells }],
  }), [cells, maxC, props.data?.x_label, props.data?.y_label, palette.primary]);

  return (
    <BentoWidgetShell {...props} widgetType="DensityHexScatter" badgeText={`${pts.length} pts`}>
      {cells.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No density cloud</div>}
    </BentoWidgetShell>
  );
};

export const CorrelationBubbleGridView: React.FC<BentoWidgetProps> = (props) => {
  const palette = getPalette(props.domainTheme);
  const rows: string[] = Array.isArray(props.data?.row_labels) ? props.data.row_labels : [];
  const cols: string[] = Array.isArray(props.data?.col_labels) ? props.data.col_labels : [];
  const cells: any[] = Array.isArray(props.data?.cells) ? props.data.cells : [];

  const option = useMemo(() => ({
    xAxis: { type: 'category', data: cols },
    yAxis: { type: 'category', data: rows },
    series: [{
      type: 'scatter',
      symbolSize: (val: any) => Math.max(8, Math.min(28, Math.abs(Number(val[2] ?? 0)) * (props.data?.diverging ? 26 : 0.35))),
      data: cells.map((c) => ({
        value: c,
        itemStyle: { color: Number(c[2]) >= 0 ? palette.primary : '#fb7185', opacity: 0.85 },
      })),
    }],
  }), [rows, cols, cells, props.data?.diverging, palette.primary]);

  return (
    <BentoWidgetShell {...props} widgetType="CorrelationBubbleGrid">
      {cells.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No matrix cells</div>}
    </BentoWidgetShell>
  );
};

export const CrossTabMatrixView: React.FC<BentoWidgetProps> = (props) => {
  const rows: string[] = Array.isArray(props.data?.row_labels) ? props.data.row_labels.slice(0, 5) : [];
  const cols: string[] = Array.isArray(props.data?.col_labels) ? props.data.col_labels.slice(0, 5) : [];
  const cells: any[] = Array.isArray(props.data?.cells) ? props.data.cells : [];
  const valAt = (r: number, c: number) => {
    const hit = cells.find((x) => x[1] === r && x[0] === c);
    return hit ? Number(hit[2]) : null;
  };

  return (
    <BentoWidgetShell {...props} widgetType="CrossTabMatrix">
      {rows.length > 0 && cols.length > 0 ? (
        <div className="overflow-auto h-full text-[9px] font-mono">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th className="text-left p-1" />
                {cols.map((c, j) => (
                  <th key={j} className="text-right p-1 truncate max-w-[56px]" title={c}>{c.slice(0, 8)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-b border-border/50">
                  <td className="p-1 text-foreground truncate max-w-[68px]" title={r}>{r.slice(0, 10)}</td>
                  {cols.map((_, j) => {
                    const v = valAt(i, j);
                    return (
                      <td key={j} className="p-1 text-right text-sky-400">
                        {v !== null ? v.toFixed(2) : '—'}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="text-[10px] font-mono text-muted-foreground text-center">No contingency grid</div>
      )}
    </BentoWidgetShell>
  );
};

export const BivariateQuadrantPlotView: React.FC<BentoWidgetProps> = (props) => {
  const palette = getPalette(props.domainTheme);
  const pts: number[][] = Array.isArray(props.data?.points) ? props.data.points : [];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const midX = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
  const midY = ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : 0;

  const option = useMemo(() => ({
    xAxis: { type: 'value', name: props.data?.x_label || 'X', nameLocation: 'middle', scale: true },
    yAxis: { type: 'value', name: props.data?.y_label || 'Y', scale: true },
    series: [{
      type: 'scatter',
      symbolSize: 5,
      data: pts,
      itemStyle: { color: palette.primary, opacity: 0.7 },
      markLine: {
        silent: true,
        lineStyle: { color: 'rgba(245,158,11,0.6)', type: 'dashed' },
        data: [{ xAxis: midX }, { yAxis: midY }],
      },
    }],
  }), [pts, midX, midY, props.data?.x_label, props.data?.y_label, palette.primary]);

  return (
    <BentoWidgetShell {...props} widgetType="BivariateQuadrantPlot">
      {pts.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No scatter points</div>}
    </BentoWidgetShell>
  );
};

export const RegressionStatsCardView: React.FC<BentoWidgetProps> = (props) => {
  const r2 = props.data?.r2;
  const r = props.data?.pearson_r;
  const n = props.data?.n_samples ?? (Array.isArray(props.data?.points) ? props.data.points.length : 0);

  return (
    <BentoWidgetShell {...props} widgetType="RegressionStatsCard">
      <div className="grid grid-cols-3 gap-1.5 h-full py-0.5">
        <div className="rounded bg-muted border border-border px-2 py-1 flex flex-col justify-center">
          <span className="text-[8px] font-mono text-muted-foreground">Fit R²</span>
          <span className="text-sm font-bold font-mono text-sky-400">{fmtNum(r2, 2)}</span>
        </div>
        <div className="rounded bg-muted border border-border px-2 py-1 flex flex-col justify-center">
          <span className="text-[8px] font-mono text-muted-foreground">Pearson r</span>
          <span className="text-sm font-bold font-mono text-teal-400">{fmtNum(r, 2)}</span>
        </div>
        <div className="rounded bg-muted border border-border px-2 py-1 flex flex-col justify-center">
          <span className="text-[8px] font-mono text-muted-foreground">Samples</span>
          <span className="text-sm font-bold font-mono text-foreground">{n}</span>
        </div>
      </div>
    </BentoWidgetShell>
  );
};

export const PairwiseR2BarsView: React.FC<BentoWidgetProps> = (props) => {
  const palette = getPalette(props.domainTheme);
  const rows: string[] = Array.isArray(props.data?.row_labels) ? props.data.row_labels : [];
  const cols: string[] = Array.isArray(props.data?.col_labels) ? props.data.col_labels : [];
  const cells: any[] = Array.isArray(props.data?.cells) ? props.data.cells : [];

  const pairs = cells
    .filter((c) => c[0] !== c[1] || !props.data?.diverging)
    .map((c) => ({
      pair: `${rows[c[1]] || c[1]} × ${cols[c[0]] || c[0]}`,
      val: Number(c[2] ?? 0),
    }))
    .sort((a, b) => Math.abs(b.val) - Math.abs(a.val))
    .slice(0, 6)
    .reverse();

  const option = useMemo(() => ({
    grid: { left: 8, right: 20, top: 6, bottom: 10, containLabel: true },
    xAxis: { type: 'value', scale: true },
    yAxis: { type: 'category', data: pairs.map((p) => p.pair), axisLabel: { color: '#cbd5e1', fontSize: 8.5, width: 105, overflow: 'truncate' } },
    series: [{
      type: 'bar',
      data: pairs.map((p) => ({
        value: p.val,
        itemStyle: { color: p.val >= 0 ? palette.primary : '#fb7185' },
      })),
    }],
  }), [pairs, palette.primary]);

  return (
    <BentoWidgetShell {...props} widgetType="PairwiseR2Bars">
      {pairs.length > 0 ? <EChartBox option={option} fill height={props.isModal ? 420 : 140} /> : <div className="text-[10px] font-mono text-muted-foreground text-center">No pairwise cells</div>}
    </BentoWidgetShell>
  );
};

export const RELATIONSHIP_WIDGETS: Record<string, WidgetRenderer> = {
  ScatterRegression: ScatterRegressionView as WidgetRenderer,
  HeatmapMatrix: HeatmapMatrixView as WidgetRenderer,
  ComboBarLine: ComboBarLineView as WidgetRenderer,
  ResidualErrorPlot: ResidualErrorPlotView,
  DensityHexScatter: DensityHexScatterView,
  CorrelationBubbleGrid: CorrelationBubbleGridView,
  CrossTabMatrix: CrossTabMatrixView,
  BivariateQuadrantPlot: BivariateQuadrantPlotView,
  RegressionStatsCard: RegressionStatsCardView,
  PairwiseR2Bars: PairwiseR2BarsView,
};
