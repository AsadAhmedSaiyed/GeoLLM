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
    const isCompactCanvas = liveH < 175;
    const isLargeCanvas = liveH >= 300;
    const axisFontSize = isLargeCanvas ? 12 : 9.5;
    const titleFontSize = isLargeCanvas ? 12.5 : 9.5;
    const hasCartesian = Boolean(option.xAxis || option.yAxis);
    const hasVisibleLegend = Boolean(option.legend && option.legend?.show !== false);

    const patchXAxis = (x: any) => {
      if (!x || typeof x !== 'object') return x;
      const stripMiddleName = isCompactCanvas && x.nameLocation === 'middle';
      const labelMargin = x.axisLabel?.margin ?? (isLargeCanvas ? 10 : 8);
      const hasRotate = Math.abs(Number(x.axisLabel?.rotate || 0)) > 0;
      const dynamicNameGap = Math.ceil(
        labelMargin + axisFontSize * (hasRotate ? 2.4 : 1.45) + (isLargeCanvas ? 10 : 7)
      );
      const effectiveNameGap = Math.max(Number(x.nameGap || 0), dynamicNameGap);
      return {
        ...x,
        ...(stripMiddleName ? { name: '', nameGap: 0 } : {}),
        ...(x.name && !stripMiddleName
          ? {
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
        ? option.xAxis.some((x: any) => Boolean(x?.name && x?.nameLocation === 'middle'))
        : Boolean(option.xAxis?.name && option.xAxis?.nameLocation === 'middle'));

    const topPad =
      hasVisibleLegend && keepYName
        ? isLargeCanvas
          ? 58
          : 46
        : hasVisibleLegend
        ? isLargeCanvas
          ? 38
          : 28
        : keepYName
        ? isLargeCanvas
          ? 36
          : 26
        : 14;
    const bottomPad = xHasMiddleName ? (isLargeCanvas ? 42 : 30) : isLargeCanvas ? 14 : 10;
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
            nameGap: Math.max(Number(y.nameGap || 0), isLargeCanvas ? 14 : 10),
            nameTextStyle: {
              align: y.position === 'right' || idx === 1 ? 'right' : 'left',
              padding: [0, 0, 2, 0],
              ...(y.nameTextStyle || {}),
              fontSize: titleFontSize,
            },
            axisLabel: {
              hideOverlap: true,
              margin: isLargeCanvas ? 10 : 8,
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
            top: option.legend.top ?? 2,
            ...(hasDualYAxis ? { left: 'center', right: undefined } : {}),
            itemGap: isLargeCanvas ? 16 : option.legend.itemGap ?? 10,
            itemWidth: isLargeCanvas ? 14 : option.legend.itemWidth ?? 10,
            itemHeight: isLargeCanvas ? 8 : option.legend.itemHeight ?? 6,
            padding: [2, 4, 6, 4],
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
          left: isLargeCanvas ? 16 : 10,
          right: isLargeCanvas ? 20 : 14,
          containLabel: true,
          ...userGrid,
          top: resolvedTop,
          bottom: resolvedBottom,
        }
      : option.grid;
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
        trigger: hasCartesian ? 'axis' : 'item',
        ...(option.tooltip || {}),
        confine: false,
        appendToBody: true,
        backgroundColor: '#18181b',
        borderColor: 'rgba(148,163,184,0.28)',
        borderWidth: 1,
        padding: [6, 10],
        textStyle: {
          color: '#e2e8f0',
          fontSize: 10.5,
          fontFamily: 'Inter, system-ui, sans-serif',
        },
        extraCssText:
          'z-index: 99999 !important; box-shadow: 0 12px 28px rgba(0,0,0,0.65); border-radius: 6px; max-width: 280px; white-space: normal;',
      },
      ...(safeGrid ? { grid: safeGrid } : {}),
    };
    try {
      chart.setOption(merged, { notMerge: true, lazyUpdate: true });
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

  const clampedH = Math.max(54, Math.min(440, height));
  return (
    <div
      ref={containerRef}
      style={fill ? { minHeight: 0, height: '100%' } : { height: `${clampedH}px` }}
      className={`w-full min-w-0 min-h-0 ${fill ? 'flex-1 h-full' : ''} ${className}`}
    />
  );
};
