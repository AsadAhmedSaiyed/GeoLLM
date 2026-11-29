import React, { useEffect, useRef } from 'react';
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
  GridComponent,
  TooltipComponent,
  LegendComponent,
  TitleComponent,
  VisualMapComponent,
  DataZoomComponent,
  MarkLineComponent,
  MarkPointComponent,
  DatasetComponent,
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

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = echarts.init(el, undefined, { renderer: 'canvas' });
    instanceRef.current = chart;

    const ro = new ResizeObserver(() => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        chart.resize();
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
    if (!chart) return;
    const theme = getThemeColors();
    const hasCartesian = Boolean(option.xAxis || option.yAxis);
    const yHasName = Array.isArray(option.yAxis)
      ? option.yAxis.some((y: any) => Boolean(y?.name))
      : Boolean(option.yAxis?.name);
    const xHasMiddleName = Array.isArray(option.xAxis)
      ? option.xAxis.some((x: any) => Boolean(x?.name && x?.nameLocation === 'middle'))
      : Boolean(option.xAxis?.name && option.xAxis?.nameLocation === 'middle');
    const safeGrid = hasCartesian
      ? {
          left: 10,
          right: 14,
          top: option.legend ? 30 : yHasName ? 26 : 16,
          bottom: xHasMiddleName ? 22 : 10,
          containLabel: true,
          ...(typeof option.grid === 'object' ? option.grid : {}),
        }
      : option.grid;
    const merged: Record<string, any> = {
      backgroundColor: 'transparent',
      color: GEO_CHART_PALETTE,
      animationDuration: 260,
      textStyle: {
        color: theme.muted,
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize: 10,
      },
      tooltip: {
        trigger: hasCartesian ? 'axis' : 'item',
        confine: true,
        backgroundColor: theme.bg,
        borderColor: theme.border,
        borderWidth: 1,
        textStyle: { color: theme.fg, fontSize: 10.5 },
        ...(option.tooltip || {}),
      },
      ...option,
      ...(safeGrid ? { grid: safeGrid } : {}),
    };
    try {
      chart.setOption(merged, { notMerge: true, lazyUpdate: true });
    } catch (err) {
      console.warn('[EChartBox] Failed to render option:', err);
    }
  }, [option]);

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

  const clampedH = Math.max(100, Math.min(340, height));
  return (
    <div
      ref={containerRef}
      style={fill ? { minHeight: `${clampedH}px` } : { height: `${clampedH}px` }}
      className={`w-full min-w-0 ${fill ? 'flex-1 h-full' : ''} ${className}`}
    />
  );
};
