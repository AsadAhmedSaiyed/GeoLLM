import React, { useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts/core';
import {
  BarChart,
  LineChart,
  PieChart,
  ScatterChart,
  BoxplotChart,
  HeatmapChart,
  SankeyChart,
  RadarChart,
  GaugeChart,
  TreemapChart,
  SunburstChart,
  PictorialBarChart,
  EffectScatterChart,
} from 'echarts/charts';
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
  TitleComponent,
  VisualMapComponent,
  DataZoomComponent,
  MarkLineComponent,
  MarkPointComponent,
  DatasetComponent,
  PolarComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([
  BarChart,
  LineChart,
  PieChart,
  ScatterChart,
  BoxplotChart,
  HeatmapChart,
  SankeyChart,
  RadarChart,
  GaugeChart,
  TreemapChart,
  SunburstChart,
  PictorialBarChart,
  EffectScatterChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  TitleComponent,
  VisualMapComponent,
  DataZoomComponent,
  MarkLineComponent,
  MarkPointComponent,
  DatasetComponent,
  PolarComponent,
  CanvasRenderer,
]);

export const GEO_CHART_PALETTE = [
  '#2dd4bf',
  '#38bdf8',
  '#f59e0b',
  '#a78bfa',
  '#f43f5e',
  '#34d399',
  '#fb7185',
  '#94a3b8',
];

function getThemeColors() {
  if (typeof window === 'undefined') {
    return { fg: '#e2e8f0', muted: '#94a3b8', border: 'rgba(148,163,184,0.2)', bg: '#18181b' };
  }
  const cs = getComputedStyle(document.documentElement);
  const pick = (v: string, fb: string) => cs.getPropertyValue(v).trim() || fb;
  return {
    fg: pick('--foreground', '#e2e8f0'),
    muted: pick('--muted-foreground', '#94a3b8'),
    border: pick('--border', 'rgba(148,163,184,0.2)'),
    bg: pick('--popover', '#18181b'),
  };
}

export interface EChartBoxProps {
  option: Record<string, any>;
  height?: number;
  fill?: boolean;
  className?: string;
  onPointClick?: (params: any) => void;
  onPointHover?: (params: any) => void;
  onPointLeave?: () => void;
}

export const EChartBox: React.FC<EChartBoxProps> = ({
  option,
  height = 165,
  fill = false,
  className = '',
  onPointClick,
  onPointHover,
  onPointLeave,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);
  const [boxH, setBoxH] = useState<number>(height);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = echarts.init(el, undefined, { renderer: 'canvas' });
    instanceRef.current = chart;
    if (el.clientHeight > 0) {
      setBoxH(el.clientHeight);
    }

    const ro = new ResizeObserver(() => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        chart.resize();
        const nextH = el.clientHeight;
        setBoxH((prev) => (Math.abs(prev - nextH) >= 3 ? nextH : prev));
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.dispose();
      instanceRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = instanceRef.current;
    const el = containerRef.current;
    if (!chart) return;
    const theme = getThemeColors();
    const liveH = boxH > 0 ? boxH : el?.clientHeight || height || 155;
    const isCompactCanvas = liveH < 85;
    const isLargeCanvas = liveH >= 300;
    const axisFontSize = isLargeCanvas ? 12 : 9.5;
    const titleFontSize = isLargeCanvas ? 12.5 : 9.5;
    const hasCartesian = Boolean(option.xAxis || option.yAxis);
    const hasVisibleLegend = Boolean(option.legend && option.legend?.show !== false);
    const hasVisibleTopVisualMap = Boolean(
      option.visualMap &&
        option.visualMap?.show !== false &&
        (option.visualMap?.top !== undefined || option.visualMap?.orient === 'horizontal')
    );
    const hasTopLegendOrMap = hasVisibleLegend || hasVisibleTopVisualMap;
    const seriesList: any[] = Array.isArray(option.series) ? option.series : [];
    const xAxisIsValue = Array.isArray(option.xAxis)
      ? option.xAxis[0]?.type === 'value'
      : option.xAxis?.type === 'value';
    const hasScatterSeries = seriesList.some(
      (s) => s?.type === 'scatter' || s?.type === 'effectScatter'
    );
    const maxCatChars = isLargeCanvas ? 42 : 18;
    const truncateCat = (v: unknown) => {
      const s = String(v ?? '');
      return s.length > maxCatChars ? `${s.slice(0, maxCatChars - 1)}…` : s;
    };

    const patchXAxis = (x: any) => {
      if (!x || typeof x !== 'object') return x;
      const stripMiddleName = isCompactCanvas && Boolean(x.name);
      const labelMargin = x.axisLabel?.margin ?? (isLargeCanvas ? 10 : 6);
      const hasRotate = Math.abs(Number(x.axisLabel?.rotate || 0)) > 0;
      const dynamicNameGap = Math.ceil(
        labelMargin + axisFontSize * (hasRotate ? 3.5 : 1.4) + (isLargeCanvas ? 12 : 8)
      );
      const effectiveNameGap = Math.max(Number(x.nameGap || 0), dynamicNameGap);
      return {
        ...x,
        ...(stripMiddleName ? { name: '', nameGap: 0 } : {}),
        ...(x.name && !stripMiddleName
          ? {
              nameLocation: x.nameLocation || 'middle',
              nameGap: effectiveNameGap,
              nameTextStyle: {
                ...(x.nameTextStyle || {}),
                fontSize: titleFontSize,
              },
            }
          : {}),
        axisLabel: {
          hideOverlap: true,
          margin: labelMargin,
          ...(x.type === 'category' && !x.axisLabel?.formatter ? { formatter: truncateCat } : {}),
          ...(x.axisLabel || {}),
          fontSize: axisFontSize,
        },
      };
    };
    const patchedXAxis = Array.isArray(option.xAxis)
      ? option.xAxis.map(patchXAxis)
      : patchXAxis(option.xAxis);

    const rawYHasName = Array.isArray(option.yAxis)
      ? option.yAxis.some((y: any) => Boolean(y?.name))
      : Boolean(option.yAxis?.name);
    const hasDualYAxis = Array.isArray(option.yAxis) && option.yAxis.length >= 2;
    const keepYName = rawYHasName && !(isCompactCanvas && hasVisibleLegend);
    const xHasMiddleName =
      !isCompactCanvas &&
      (Array.isArray(option.xAxis)
        ? option.xAxis.some((x: any) => Boolean(x?.name))
        : Boolean(option.xAxis?.name));

    const topPad =
      hasTopLegendOrMap && keepYName
        ? isLargeCanvas
          ? 44
          : 32
        : hasTopLegendOrMap
        ? isLargeCanvas
          ? 30
          : 22
        : keepYName
        ? isLargeCanvas
          ? 24
          : 18
        : 6;
    const xHasRotate = Array.isArray(option.xAxis)
      ? option.xAxis.some((x: any) => Math.abs(Number(x?.axisLabel?.rotate || 0)) > 0)
      : Math.abs(Number(option.xAxis?.axisLabel?.rotate || 0)) > 0;
    const bottomPad = xHasMiddleName
      ? (isLargeCanvas ? (xHasRotate ? 42 : 30) : xHasRotate ? 30 : 20)
      : 6;
    const plotH = Math.max(40, liveH - topPad - bottomPad - 16);
    const dynamicSplits = plotH < 75 ? 2 : plotH < 115 ? 3 : plotH < 165 ? 4 : 5;

    const patchYAxis = (y: any, idx = 0) =>
      y && typeof y === 'object'
        ? {
            ...(y.type === 'value' && y.splitNumber === undefined
              ? { splitNumber: dynamicSplits }
              : {}),
            ...y,
            ...(isCompactCanvas && hasVisibleLegend ? { name: '' } : {}),
            nameGap: Math.max(Number(y.nameGap || 0), isLargeCanvas ? 14 : 9),
            nameTextStyle: {
              align: y.position === 'right' || idx === 1 ? 'right' : 'left',
              padding: [0, 0, 2, 0],
              ...(y.nameTextStyle || {}),
              fontSize: titleFontSize,
            },
            axisLabel: {
              hideOverlap: true,
              margin: isLargeCanvas ? 10 : 7,
              ...(y.type === 'category' && !y.axisLabel?.formatter ? { formatter: truncateCat } : {}),
              ...(y.axisLabel || {}),
              fontSize: axisFontSize,
            },
          }
        : y;
    const patchedYAxis = Array.isArray(option.yAxis)
      ? option.yAxis.map((y: any, idx: number) => patchYAxis(y, idx))
      : patchYAxis(option.yAxis, 0);

    const patchedLegend =
      option.legend && typeof option.legend === 'object'
        ? {
            ...option.legend,
            top: 0,
            bottom: undefined,
            ...(hasDualYAxis ? { left: 'center', right: undefined } : {}),
            itemGap: isLargeCanvas ? 16 : option.legend.itemGap ?? 10,
            itemWidth: isLargeCanvas ? 14 : option.legend.itemWidth ?? 10,
            itemHeight: isLargeCanvas ? 8 : option.legend.itemHeight ?? 6,
            padding: [0, 4, 4, 4],
            textStyle: {
              ...(option.legend.textStyle || {}),
              fontSize: isLargeCanvas ? 12 : option.legend.textStyle?.fontSize ?? 9.5,
            },
          }
        : option.legend;

    const userGrid = typeof option.grid === 'object' && option.grid ? { ...option.grid } : {};
    if (isCompactCanvas) {
      delete (userGrid as any).top;
      delete (userGrid as any).bottom;
    }
    const resolvedTop =
      typeof userGrid.top === 'number' ? Math.max(topPad, userGrid.top) : topPad;
    const resolvedBottom =
      typeof userGrid.bottom === 'number' ? Math.max(bottomPad, userGrid.bottom) : bottomPad;

    const safeGrid = hasCartesian
      ? {
          left: isLargeCanvas ? 12 : 6,
          right: isLargeCanvas ? 14 : 8,
          containLabel: true,
          ...userGrid,
          top: resolvedTop,
          bottom: resolvedBottom,
        }
      : option.grid;

    const xAxis0 = Array.isArray(option.xAxis) ? option.xAxis[0] : option.xAxis;
    const yAxis0 = Array.isArray(option.yAxis) ? option.yAxis[0] : option.yAxis;
    const xAxisName = String(xAxis0?.name || '').trim();
    const yAxisName = String(yAxis0?.name || '').trim();
    const xCats: any[] | undefined = Array.isArray(xAxis0?.data) ? xAxis0.data : undefined;
    const yCats: any[] | undefined = Array.isArray(yAxis0?.data) ? yAxis0.data : undefined;
    const radarIndicators: any[] | undefined = Array.isArray(option.radar?.indicator)
      ? option.radar.indicator
      : undefined;

    const esc = (s: unknown) =>
      String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    const fmtTipNum = (v: unknown): string => {
      if (typeof v !== 'number' || !Number.isFinite(v)) return esc(v);
      const abs = Math.abs(v);
      if (abs >= 10000) return Math.round(v).toLocaleString();
      if (Number.isInteger(v)) return v.toLocaleString();
      if (abs >= 100) return v.toFixed(1);
      if (abs > 0 && abs < 0.01) return v.toExponential(2);
      return Number(v.toFixed(3)).toString();
    };
    const inferTipUnit = (sName: string, axName: string): string => {
      const comb = `${sName} ${axName}`.toLowerCase();
      if (comb.includes('%') || /\b(share|pct|percent|cumulative|cum)\b/.test(comb)) return '%';
      return '';
    };
    const resolveSeriesLabel = (rawName: unknown): string => {
      const n = String(rawName || '').trim();
      if (!n || /^series\d*$/i.test(n)) return yAxisName || 'Measured Value';
      return n;
    };

    const defaultTooltipFormatter = (params: any): string => {
      if (Array.isArray(params)) {
        const valid = params.filter(
          (p) => p && (p.seriesName !== '' || p.value !== undefined) && p.seriesType !== 'custom'
        );
        if (valid.length === 0) return '';
        const headRaw = valid[0].axisValueLabel || valid[0].name || '';
        const headText = xAxisName ? `${esc(xAxisName)}: ${esc(headRaw)}` : esc(headRaw);
        const rows = valid
          .map((p) => {
            const label = resolveSeriesLabel(p.seriesName);
            const rawV = p.value;
            if (Array.isArray(rawV) && p.seriesType === 'boxplot' && rawV.length >= 6) {
              return `<div style="margin-top:3px"><div style="color:#94a3b8;font-size:10px">${p.marker || ''}${esc(label)}</div><div style="font-family:monospace;font-size:10.5px">P05: <b>${fmtTipNum(rawV[1])}</b> · P25: <b>${fmtTipNum(rawV[2])}</b> · Med: <b>${fmtTipNum(rawV[3])}</b> · P75: <b>${fmtTipNum(rawV[4])}</b> · P95: <b>${fmtTipNum(rawV[5])}</b></div></div>`;
            }
            const val = Array.isArray(rawV) ? rawV[rawV.length - 1] : rawV;
            if (val === null || val === undefined || (typeof val === 'number' && !Number.isFinite(val))) {
              return '';
            }
            const unit = inferTipUnit(label, yAxisName);
            const valText = `${fmtTipNum(val)}${unit && !String(label).includes(unit) ? unit : ''}`;
            return `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:2px"><span style="color:#cbd5e1">${p.marker || ''}${esc(label)}</span><b style="color:#f8fafc;font-family:monospace">${valText}</b></div>`;
          })
          .filter(Boolean)
          .join('');
        if (!rows) return '';
        return `<div style="font-weight:600;color:#f8fafc;margin-bottom:4px;border-bottom:1px solid rgba(148,163,184,0.22);padding-bottom:3px">${headText}</div>${rows}`;
      }

      const p = params;
      if (!p) return '';
      const label = resolveSeriesLabel(p.seriesName);
      if (p.seriesType === 'heatmap' && Array.isArray(p.value) && p.value.length >= 3) {
        const xl = xCats?.[p.value[0]] ?? p.value[0];
        const yl = yCats?.[p.value[1]] ?? p.value[1];
        const unit = inferTipUnit(label, yAxisName);
        return `<div style="font-weight:600;color:#f8fafc;margin-bottom:3px">${esc(yl)} × ${esc(xl)}</div><div style="display:flex;justify-content:space-between;gap:12px"><span style="color:#cbd5e1">${p.marker || ''}${esc(label)}</span><b style="color:#f8fafc;font-family:monospace">${fmtTipNum(p.value[2])}${unit}</b></div>`;
      }
      if (p.seriesType === 'boxplot' && Array.isArray(p.value) && p.value.length >= 6) {
        return `<div style="font-weight:600;color:#f8fafc;margin-bottom:4px;border-bottom:1px solid rgba(148,163,184,0.22);padding-bottom:3px">${esc(p.name || label)}</div><div style="font-family:monospace;font-size:10.5px;line-height:1.5">P05: <b>${fmtTipNum(p.value[1])}</b><br/>P25: <b>${fmtTipNum(p.value[2])}</b> · Median: <b>${fmtTipNum(p.value[3])}</b><br/>P75: <b>${fmtTipNum(p.value[4])}</b> · P95: <b>${fmtTipNum(p.value[5])}</b></div>`;
      }
      if (
        (p.seriesType === 'scatter' || p.seriesType === 'effectScatter') &&
        Array.isArray(p.value) &&
        p.value.length >= 2
      ) {
        const xTitle = xAxisName || 'X';
        const yTitle = yAxisName || 'Y';
        return `<div style="font-weight:600;color:#f8fafc;margin-bottom:4px;border-bottom:1px solid rgba(148,163,184,0.22);padding-bottom:3px">${p.marker || ''}${esc(label)}</div><div style="display:flex;justify-content:space-between;gap:12px"><span style="color:#cbd5e1">${esc(xTitle)}</span><b style="font-family:monospace">${fmtTipNum(p.value[0])}</b></div><div style="display:flex;justify-content:space-between;gap:12px;margin-top:2px"><span style="color:#cbd5e1">${esc(yTitle)}</span><b style="font-family:monospace">${fmtTipNum(p.value[1])}</b></div>`;
      }
      if (p.seriesType === 'radar' && Array.isArray(p.value)) {
        const rows = p.value
          .map((v: any, idx: number) => {
            const indName = radarIndicators?.[idx]?.name || `Sector ${idx + 1}`;
            return `<div style="display:flex;justify-content:space-between;gap:12px;margin-top:2px"><span style="color:#cbd5e1">${esc(indName)}</span><b style="font-family:monospace">${fmtTipNum(v)}</b></div>`;
          })
          .join('');
        return `<div style="font-weight:600;color:#f8fafc;margin-bottom:4px;border-bottom:1px solid rgba(148,163,184,0.22);padding-bottom:3px">${p.marker || ''}${esc(p.name || label)}</div>${rows}`;
      }
      const itemVal = Array.isArray(p.value) ? p.value[p.value.length - 1] : p.value;
      const pctSuffix = typeof p.percent === 'number' ? ` (${p.percent.toFixed(1)}%)` : '';
      const unit = inferTipUnit(label, yAxisName);
      return `<div style="font-weight:600;color:#f8fafc;margin-bottom:3px">${esc(p.name || label)}</div><div style="display:flex;justify-content:space-between;gap:12px"><span style="color:#cbd5e1">${p.marker || ''}${esc(label)}</span><b style="color:#f8fafc;font-family:monospace">${fmtTipNum(itemVal)}${unit}${pctSuffix}</b></div>`;
    };

    const userTooltip =
      option.tooltip && typeof option.tooltip === 'object' ? option.tooltip : {};
    const merged: Record<string, any> = {
      backgroundColor: 'transparent',
      color: GEO_CHART_PALETTE,
      animationDuration: 260,
      textStyle: {
        color: theme.muted,
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize: isLargeCanvas ? 12 : 10,
      },
      ...option,
      ...(option.legend ? { legend: patchedLegend } : {}),
      ...(option.xAxis ? { xAxis: patchedXAxis } : {}),
      ...(option.yAxis ? { yAxis: patchedYAxis } : {}),
      tooltip: {
        trigger: hasCartesian && !(xAxisIsValue && hasScatterSeries) ? 'axis' : 'item',
        formatter: defaultTooltipFormatter,
        ...userTooltip,
        confine: false,
        appendToBody: true,
        backgroundColor: '#0f172a',
        borderColor: 'rgba(56,189,248,0.35)',
        borderWidth: 1,
        padding: [8, 11],
        textStyle: {
          color: '#e2e8f0',
          fontSize: 11,
          fontFamily: 'Inter, system-ui, sans-serif',
        },
        extraCssText:
          'z-index: 99999 !important; box-shadow: 0 12px 28px rgba(0,0,0,0.72); border-radius: 8px; max-width: 300px; white-space: normal;',
      },
      ...(safeGrid ? { grid: safeGrid } : {}),
    };
    try {
      chart.setOption(merged, { notMerge: true });
    } catch (err) {
      console.warn('[EChartBox] Failed to render option:', err);
    }
  }, [option, boxH, height]);

  useEffect(() => {
    const chart = instanceRef.current;
    if (!chart) return;
    chart.off('click');
    chart.off('mouseover');
    chart.off('mouseout');
    if (onPointClick) chart.on('click', onPointClick);
    if (onPointHover) chart.on('mouseover', onPointHover);
    if (onPointLeave) chart.on('mouseout', onPointLeave);
  }, [onPointClick, onPointHover, onPointLeave]);

  const clampedH = Math.max(85, Math.min(540, height));
  return (
    <div
      ref={containerRef}
      style={fill ? { minHeight: 0, height: '100%' } : { height: `${clampedH}px` }}
      className={`w-full min-w-0 min-h-0 ${fill ? 'flex-1 h-full' : ''} ${className}`}
    />
  );
};
