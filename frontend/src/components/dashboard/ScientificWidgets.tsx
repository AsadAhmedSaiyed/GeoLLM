import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { EChartBox } from '@/components/a2ui/EChartBox';
import {
  DomainTheme,
  ToolConfigDTO,
  useDashboardStore,
} from '@/stores/useDashboardStore';
import {
  Maximize2,
  X,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Info,
} from 'lucide-react';

export interface ThemePalette {
  primary: string;
  secondary: string;
  tertiary: string;
  accentBg: string;
  accentBorder: string;
  accentText: string;
  seriesColors: string[];
}

export const DOMAIN_THEMES: Record<DomainTheme, ThemePalette> = {
  hydrology_cyan: {
    primary: '#38bdf8',
    secondary: '#2dd4bf',
    tertiary: '#f59e0b',
    accentBg: 'bg-sky-500/10',
    accentBorder: 'border-sky-500/30',
    accentText: 'text-sky-300',
    seriesColors: ['#38bdf8', '#2dd4bf', '#818cf8', '#f59e0b', '#34d399', '#f43f5e'],
  },
  lidar_emerald: {
    primary: '#34d399',
    secondary: '#fbbf24',
    tertiary: '#38bdf8',
    accentBg: 'bg-emerald-500/10',
    accentBorder: 'border-emerald-500/30',
    accentText: 'text-emerald-300',
    seriesColors: ['#34d399', '#fbbf24', '#2dd4bf', '#a78bfa', '#38bdf8', '#fb7185'],
  },
  thermal_coral: {
    primary: '#fb7185',
    secondary: '#f59e0b',
    tertiary: '#38bdf8',
    accentBg: 'bg-rose-500/10',
    accentBorder: 'border-rose-500/30',
    accentText: 'text-rose-300',
    seriesColors: ['#fb7185', '#f59e0b', '#f43f5e', '#fbbf24', '#38bdf8', '#a78bfa'],
  },
  spectral_violet: {
    primary: '#a78bfa',
    secondary: '#38bdf8',
    tertiary: '#34d399',
    accentBg: 'bg-violet-500/10',
    accentBorder: 'border-violet-500/30',
    accentText: 'text-violet-300',
    seriesColors: ['#a78bfa', '#38bdf8', '#34d399', '#f59e0b', '#fb7185', '#2dd4bf'],
  },
  terrain_amber: {
    primary: '#f59e0b',
    secondary: '#38bdf8',
    tertiary: '#34d399',
    accentBg: 'bg-amber-500/10',
    accentBorder: 'border-amber-500/30',
    accentText: 'text-amber-300',
    seriesColors: ['#f59e0b', '#38bdf8', '#34d399', '#a78bfa', '#fb7185', '#2dd4bf'],
  },
  ocean_teal: {
    primary: '#2dd4bf',
    secondary: '#38bdf8',
    tertiary: '#818cf8',
    accentBg: 'bg-teal-500/10',
    accentBorder: 'border-teal-500/30',
    accentText: 'text-teal-300',
    seriesColors: ['#2dd4bf', '#38bdf8', '#818cf8', '#34d399', '#f59e0b', '#fb7185'],
  },
};

export function getPalette(theme?: string): ThemePalette {
  return DOMAIN_THEMES[(theme as DomainTheme) || 'hydrology_cyan'] || DOMAIN_THEMES.hydrology_cyan;
}

class WidgetErrorBoundary extends React.Component<
  { title: string; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { title: string; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="p-3 rounded-lg bg-card border border-border text-xs text-muted-foreground">
          Unable to render widget: {this.props.title}
        </div>
      );
    }
    return this.props.children;
  }
}

export interface ScientificWidgetProps {
  widgetId?: string;
  title: string;
  subtitle?: string;
  scope?: string;
  dataPath?: string;
  colSpan?: number;
  heightTier?: 'sm' | 'md' | 'lg' | string;
  domainTheme?: DomainTheme | string;
  data?: any;
  toolConfig?: ToolConfigDTO;
  isModal?: boolean;
}

function resolveChartHeight(tier?: string, isModal?: boolean, minHeight = 165): number {
  if (isModal) return 430;
  if (tier === 'sm') return Math.max(135, minHeight - 25);
  if (tier === 'lg') return Math.max(215, minHeight + 35);
  return Math.max(172, minHeight);
}

export const ScientificCardShell: React.FC<{
  title: string;
  subtitle?: string;
  scope?: string;
  colSpan?: number;
  domainTheme?: string;
  widgetType: string;
  data?: any;
  badgeText?: string;
  interpretation?: string;
  isModal?: boolean;
  children: React.ReactNode;
}> = ({
  title,
  subtitle,
  scope,
  colSpan = 2,
  domainTheme = 'hydrology_cyan',
  widgetType,
  data,
  badgeText,
  interpretation,
  isModal = false,
  children,
}) => {
  const setExpandedWidget = useDashboardStore((s) => s.setExpandedWidget);

  const spanStyle: React.CSSProperties = isModal
    ? {}
    : {
        gridColumn: `span ${Math.max(1, Number(colSpan || 2))} / span ${Math.max(
          1,
          Number(colSpan || 2)
        )}`,
      };

  const takeaway =
    interpretation ||
    data?.interpretation ||
    data?.distribution?.interpretation ||
    '';

  return (
    <WidgetErrorBoundary title={title}>
      <div
        style={spanStyle}
        className={`group relative flex flex-col justify-between bg-card border border-border rounded-lg shadow-2xl transition-colors overflow-hidden ${
          isModal ? 'p-5 w-full h-full' : 'p-3'
        }`}
      >
        {/* Header — identical typography & badge styling to Analysis Overlays */}
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
              <h4
                title={title}
                className="font-semibold text-[11.5px] text-foreground leading-snug"
              >
                {title}
              </h4>
              {scope === 'active_file' && (
                <span className="font-mono text-[9.5px] text-teal-400 bg-teal-500/15 border border-teal-500/40 px-1.5 py-0.5 rounded-md shrink-0">
                  Active Layer
                </span>
              )}
              {badgeText && (
                <span className="font-mono text-[9.5px] text-sky-400 bg-sky-400/15 px-1.5 py-0.5 rounded-md shrink-0">
                  {badgeText}
                </span>
              )}
            </div>
            {subtitle && (
              <p
                title={subtitle}
                className="font-mono text-[9.5px] text-muted-foreground line-clamp-1 mt-0.5"
              >
                {subtitle}
              </p>
            )}
          </div>

          {!isModal && widgetType !== 'ToolWorkbench' && (
            <button
              type="button"
              onClick={() =>
                setExpandedWidget({
                  title,
                  subtitle,
                  widgetType,
                  data,
                  domainTheme: (domainTheme as DomainTheme) || 'hydrology_cyan',
                })
              }
              title="Expand chart for detailed inspection"
              className="text-muted-foreground hover:text-sky-400 p-0.5 transition-colors shrink-0"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 flex flex-col justify-center min-h-0">{children}</div>

        {/* Plain-English Layman Interpretation Footer */}
        {takeaway && widgetType !== 'ToolWorkbench' && (
          <div className="mt-2 pt-1.5 border-t border-border/70 flex items-start gap-1.5 text-[10px] text-muted-foreground leading-snug">
            <Info className="w-3 h-3 text-sky-400 shrink-0 mt-0.5" />
            <span className="line-clamp-2">{takeaway}</span>
          </div>
        )}
      </div>
    </WidgetErrorBoundary>
  );
};

/**
 * 1. DistributionPlotView (Histogram + Gaussian KDE + Layman Axis Titles)
 * Automatically swaps to DonutBreakdownView if active_file switches to a categorical raster!
 */
export const DistributionPlotView: React.FC<ScientificWidgetProps> = (props) => {
  const { data, domainTheme, heightTier, isModal } = props;
  const palette = getPalette(domainTheme);

  if (data?.is_categorical && Array.isArray(data?.classes) && data.classes.length > 0) {
    return (
      <DonutBreakdownView
        {...props}
        title={`${data.title || props.title} Class Share`}
        subtitle={data.file_name || props.subtitle}
        data={data.classes}
      />
    );
  }

  const dist = data?.distribution || data;
  const bins = Array.isArray(dist?.bins)
    ? dist.bins
    : Array.isArray(data?.histogram)
    ? data.histogram
    : [];
  const kde = dist?.kde || { x: [], y: [] };
  const summary = dist?.summary || {};
  const unit = dist?.unit || data?.unit || '';

  const option = useMemo(() => {
    const labels = bins.map((b: any) => String(b.label ?? b.mid ?? ''));
    const barVals = bins.map((b: any) => Number(b.pct ?? 0));

    let kdeAligned: number[] = [];
    if (Array.isArray(kde?.y) && kde.y.length > 0 && bins.length > 0) {
      kdeAligned = bins.map((_: any, i: number) => {
        const idx = Math.min(
          kde.y.length - 1,
          Math.round((i / Math.max(1, bins.length - 1)) * (kde.y.length - 1))
        );
        return Number(kde.y[idx] ?? 0);
      });
    }

    return {
      color: [palette.primary, palette.secondary],
      legend: {
        show: true,
        top: 0,
        right: 4,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: '#94a3b8', fontSize: 9.5 },
      },
      xAxis: {
        type: 'category',
        name: unit ? `Value (${unit})` : 'Measured Value',
        nameLocation: 'middle',
        nameGap: 18,
        nameTextStyle: { color: '#94a3b8', fontSize: 9.5 },
        data: labels,
        axisLabel: {
          color: '#94a3b8',
          fontSize: 9.5,
          hideOverlap: true,
        },
        axisLine: { lineStyle: { color: 'rgba(148,163,184,0.2)' } },
      },
      yAxis: {
        type: 'value',
        name: 'Share of Area (%)',
        nameTextStyle: { color: '#94a3b8', fontSize: 9 },
        axisLabel: { color: '#94a3b8', fontSize: 9.5, formatter: '{value}%' },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.1)' } },
      },
      series: [
        {
          name: 'Area Share (%)',
          type: 'bar',
          data: barVals,
          barMaxWidth: 18,
          itemStyle: {
            color: palette.primary,
            opacity: 0.55,
            borderRadius: [3, 3, 0, 0],
          },
        },
        ...(kdeAligned.length > 0
          ? [
              {
                name: 'Smooth Density Curve',
                type: 'line',
                smooth: true,
                showSymbol: false,
                data: kdeAligned,
                lineStyle: { width: 2.2, color: palette.secondary },
                areaStyle: {
                  color: palette.secondary,
                  opacity: 0.12,
                },
              },
            ]
          : []),
      ],
    };
  }, [bins, kde, palette, unit]);

  const badge =
    summary.mean !== undefined
      ? `Avg ${Number(summary.mean).toFixed(2)}${unit ? ' ' + unit : ''} · Median ${Number(
          summary.median ?? summary.mean
        ).toFixed(2)}`
      : unit;

  return (
    <ScientificCardShell
      {...props}
      widgetType="DistributionPlot"
      badgeText={badge}
    >
      {bins.length > 0 ? (
        <EChartBox option={option} height={resolveChartHeight(heightTier, isModal)} />
      ) : (
        <div className="text-[11px] text-muted-foreground py-6 text-center font-mono">
          No continuous distribution bins available
        </div>
      )}
    </ScientificCardShell>
  );
};

/**
 * 2. DonutBreakdownView (Centered Donut Ring — Zero Left Clipping — + Readable Category List)
 */
export const DonutBreakdownView: React.FC<ScientificWidgetProps> = (props) => {
  const { data, domainTheme, heightTier, isModal } = props;
  const palette = getPalette(domainTheme);

  if (
    data &&
    !Array.isArray(data) &&
    data.is_categorical === false &&
    (data.distribution?.bins?.length || data.histogram?.length)
  ) {
    return (
      <DistributionPlotView
        {...props}
        title={`${data.title || props.title} Distribution`}
        subtitle={data.file_name || props.subtitle}
      />
    );
  }

  const items: any[] = useMemo(() => {
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.classes)) return data.classes;
    if (Array.isArray(data?.items)) return data.items;
    return [];
  }, [data]);

  const option = useMemo(() => {
    const pieData = items.slice(0, 8).map((it, idx) => ({
      name: String(it.label || it.name || `Category ${idx + 1}`),
      value: Number(it.value ?? it.pct ?? it.count ?? 0),
      itemStyle: {
        color: it.color || palette.seriesColors[idx % palette.seriesColors.length],
      },
    }));

    return {
      tooltip: {
        trigger: 'item',
        formatter: (p: any) =>
          `<b>${p.name}</b><br/>${p.value} ${items[0]?.unit || '%'} (${p.percent}%)`,
      },
      series: [
        {
          type: 'pie',
          // Centered at ['50%', '50%'] with safe radius ['42%', '72%'] so the ring NEVER clips on any edge!
          radius: ['42%', '72%'],
          center: ['50%', '50%'],
          avoidLabelOverlap: true,
          label: { show: false },
          emphasis: {
            scale: true,
            scaleSize: 4,
          },
          data: pieData,
        },
      ],
    };
  }, [items, palette]);

  const chartH = Math.max(130, resolveChartHeight(heightTier, isModal) - 10);

  return (
    <ScientificCardShell
      {...props}
      widgetType="DonutBreakdown"
      badgeText={items.length ? `${items.length} categories` : undefined}
    >
      {items.length > 0 ? (
        <div className="flex items-center gap-3 w-full">
          <div className="w-[124px] min-w-[124px] shrink-0 flex items-center justify-center">
            <EChartBox option={option} height={chartH} className="w-full" />
          </div>
          <div className="flex-1 min-w-0 flex flex-col gap-1.5 max-h-[175px] overflow-y-auto no-scrollbar pr-0.5">
            {items.slice(0, 6).map((it, idx) => {
              const color =
                it.color || palette.seriesColors[idx % palette.seriesColors.length];
              const val = Number(it.value ?? it.pct ?? 0);
              const unit = it.unit || '%';
              return (
                <div
                  key={it.id || idx}
                  title={String(it.label || it.name || '')}
                  className="flex flex-col gap-0.5 px-2.5 py-1.5 rounded-md bg-muted/80 border border-border text-[10.5px]"
                >
                  <div className="flex items-center gap-1.5 text-foreground min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: color }}
                    />
                    <span className="font-mono text-[10px] leading-tight line-clamp-1">
                      {it.label || it.name}
                    </span>
                  </div>
                  <div className="font-mono text-[10px] text-sky-400 pl-3.5">
                    {val.toFixed(1)}
                    {unit}
                    {it.area_km2 !== undefined ? ` · ${it.area_km2} km²` : ''}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="text-[11px] text-muted-foreground py-6 text-center font-mono">
          No categorical breakdown available
        </div>
      )}
    </ScientificCardShell>
  );
};

/**
 * 2B. RankedBarChartView (Horizontal Ranked Progress Bars — Distinct Alternative to DonutBreakdown)
 */
export const RankedBarChartView: React.FC<ScientificWidgetProps> = (props) => {
  const { data, domainTheme } = props;
  const palette = getPalette(domainTheme);

  const items: any[] = useMemo(() => {
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.classes)) return data.classes;
    if (Array.isArray(data?.items)) return data.items;
    return [];
  }, [data]);

  const maxVal = useMemo(() => {
    const vals = items.map((it) => Math.abs(Number(it.value ?? it.pct ?? 0)));
    return Math.max(...vals, 1);
  }, [items]);

  return (
    <ScientificCardShell
      {...props}
      widgetType="RankedBarChart"
      badgeText={items.length ? `${items.length} ranked items` : undefined}
    >
      {items.length > 0 ? (
        <div className="flex flex-col gap-2 py-1 max-h-[195px] overflow-y-auto no-scrollbar">
          {items.slice(0, 7).map((it, idx) => {
            const val = Number(it.value ?? it.pct ?? 0);
            const unit = it.unit || '%';
            const widthPct = Math.min(100, Math.max(4, (Math.abs(val) / maxVal) * 100));
            const color =
              it.color || palette.seriesColors[idx % palette.seriesColors.length];
            return (
              <div
                key={it.id || idx}
                className="px-2.5 py-1.5 rounded-md bg-muted/80 border border-border space-y-1"
              >
                <div className="flex items-center justify-between gap-2 text-[10.5px]">
                  <span
                    title={String(it.label || it.name || '')}
                    className="font-mono text-foreground truncate"
                  >
                    {it.label || it.name}
                  </span>
                  <span className="font-mono text-sky-400 shrink-0">
                    {val.toFixed(1)} {unit}
                    {it.area_km2 !== undefined ? ` (${it.area_km2} km²)` : ''}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-card rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{ width: `${widthPct}%`, backgroundColor: color }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="text-[11px] text-muted-foreground py-6 text-center font-mono">
          No ranked items available
        </div>
      )}
    </ScientificCardShell>
  );
};

/**
 * 3. SankeyFlowView (Multi-Period or Land-Cover Transition Sankey — Generous Right Margin & Dynamic Height)
 */
export const SankeyFlowView: React.FC<ScientificWidgetProps> = (props) => {
  const { data, domainTheme, heightTier, isModal } = props;
  const palette = getPalette(domainTheme);
  const nodes = Array.isArray(data?.nodes) ? data.nodes : [];
  const links = Array.isArray(data?.links) ? data.links : [];

  const option = useMemo(() => {
    const coloredNodes = nodes.map((n: any, idx: number) => ({
      name: n.name,
      itemStyle: {
        color: palette.seriesColors[idx % palette.seriesColors.length],
        borderColor: '#0f172a',
      },
    }));
    return {
      tooltip: {
        trigger: 'item',
        triggerOn: 'mousemove',
        formatter: (p: any) => {
          if (p.dataType === 'edge') {
            return `<b>${p.data.source} → ${p.data.target}</b><br/>Transition: ${p.data.value} ${
              data?.unit || '%'
            }`;
          }
          return `<b>${p.name}</b>`;
        },
      },
      series: [
        {
          type: 'sankey',
          left: 10,
          right: '32%',
          top: 10,
          bottom: 10,
          nodeWidth: 12,
          nodeGap: 10,
          emphasis: { focus: 'adjacency' },
          lineStyle: {
            color: 'gradient',
            curveness: 0.5,
            opacity: 0.45,
          },
          label: {
            color: '#e2e8f0',
            fontSize: 9.5,
            overflow: 'truncate',
            width: 115,
          },
          data: coloredNodes,
          links,
        },
      ],
    };
  }, [nodes, links, palette, data?.unit]);

  const badge =
    data?.persistence_pct !== undefined
      ? `Unchanged ${data.persistence_pct}%`
      : data?.unit || '';

  const dynamicHeight = Math.max(
    resolveChartHeight(heightTier, isModal),
    Math.min(240, nodes.length * 22)
  );

  return (
    <ScientificCardShell {...props} widgetType="SankeyFlow" badgeText={badge}>
      {nodes.length >= 2 && links.length >= 1 ? (
        <EChartBox option={option} height={dynamicHeight} />
      ) : (
        <div className="text-[11px] text-muted-foreground py-6 text-center font-mono">
          No transition flow ribbons available
        </div>
      )}
    </ScientificCardShell>
  );
};

/**
 * 4. HeatmapMatrixView (Pearson Correlation Matrix or 2D Transition Heatmap)
 */
export const HeatmapMatrixView: React.FC<ScientificWidgetProps> = (props) => {
  const { data, domainTheme, heightTier, isModal } = props;
  const palette = getPalette(domainTheme);
  const rows: string[] = Array.isArray(data?.row_labels) ? data.row_labels : [];
  const cols: string[] = Array.isArray(data?.col_labels) ? data.col_labels : [];
  const cells: any[] = Array.isArray(data?.cells) ? data.cells : [];
  const diverging = Boolean(data?.diverging);

  const option = useMemo(() => {
    return {
      grid: { left: 8, right: 12, top: 12, bottom: 24, containLabel: true },
      xAxis: {
        type: 'category',
        data: cols,
        axisLabel: {
          color: '#94a3b8',
          fontSize: 9,
          rotate: cols.length > 3 ? 20 : 0,
          hideOverlap: true,
        },
        splitArea: { show: true },
      },
      yAxis: {
        type: 'category',
        data: rows,
        axisLabel: { color: '#94a3b8', fontSize: 9 },
        splitArea: { show: true },
      },
      visualMap: {
        min: data?.min_val ?? (diverging ? -1 : 0),
        max: data?.max_val ?? 1,
        calculable: false,
        show: false,
        inRange: {
          color: diverging
            ? ['#f43f5e', '#1e293b', palette.primary]
            : ['#0f172a', '#1e3a8a', palette.primary, palette.secondary],
        },
      },
      series: [
        {
          type: 'heatmap',
          data: cells,
          label: {
            show: cells.length <= 49,
            color: '#e2e8f0',
            fontSize: 9,
            formatter: (p: any) => Number(p.value?.[2] ?? 0).toFixed(2),
          },
          itemStyle: {
            borderColor: '#0b0f17',
            borderWidth: 1.5,
            borderRadius: 2,
          },
        },
      ],
    };
  }, [rows, cols, cells, diverging, data, palette]);

  const badge =
    data?.diagonal_pct !== undefined && data?.diagonal_pct !== null
      ? `Persistence ${data.diagonal_pct}%`
      : diverging
      ? 'Correlation (-1 to +1)'
      : data?.unit || '';

  const dynamicH = Math.max(
    resolveChartHeight(heightTier, isModal),
    Math.min(235, rows.length * 32 + 40)
  );

  return (
    <ScientificCardShell {...props} widgetType="HeatmapMatrix" badgeText={badge}>
      {cells.length > 0 ? (
        <EChartBox option={option} height={dynamicH} />
      ) : (
        <div className="text-[11px] text-muted-foreground py-6 text-center font-mono">
          No matrix cells available
        </div>
      )}
    </ScientificCardShell>
  );
};

/**
 * 5. ScatterRegressionView (Bivariate Scatter + OLS Linear Trendline)
 */
export const ScatterRegressionView: React.FC<ScientificWidgetProps> = (props) => {
  const { data, domainTheme, heightTier, isModal } = props;
  const palette = getPalette(domainTheme);
  const points: number[][] = Array.isArray(data?.points) ? data.points : [];

  const option = useMemo(() => {
    let linePts: number[][] = [];
    if (points.length >= 2 && typeof data?.slope === 'number' && typeof data?.intercept === 'number') {
      const xs = points.map((p) => p[0]);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      linePts = [
        [minX, Number((data.slope * minX + data.intercept).toFixed(4))],
        [maxX, Number((data.slope * maxX + data.intercept).toFixed(4))],
      ];
    }

    const xUnit = data?.x_unit ? ` (${data.x_unit})` : '';
    const yUnit = data?.y_unit ? ` (${data.y_unit})` : '';

    return {
      xAxis: {
        type: 'value',
        name: `${data?.x_label || 'Layer A'}${xUnit}`,
        nameLocation: 'middle',
        nameGap: 18,
        nameTextStyle: { color: '#94a3b8', fontSize: 9.5 },
        scale: true,
        axisLabel: { color: '#94a3b8', fontSize: 9, hideOverlap: true },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.1)' } },
      },
      yAxis: {
        type: 'value',
        name: `${data?.y_label || 'Layer B'}${yUnit}`,
        nameTextStyle: { color: '#94a3b8', fontSize: 9 },
        scale: true,
        axisLabel: { color: '#94a3b8', fontSize: 9 },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.1)' } },
      },
      series: [
        {
          name: 'Sampled Locations',
          type: 'scatter',
          symbolSize: 5,
          data: points,
          itemStyle: { color: palette.primary, opacity: 0.65 },
        },
        ...(linePts.length === 2
          ? [
              {
                name: 'Linear Trend Fit',
                type: 'line',
                showSymbol: false,
                data: linePts,
                lineStyle: { color: '#fb7185', width: 2, type: 'dashed' },
              },
            ]
          : []),
      ],
    };
  }, [points, data, palette]);

  const badge =
    data?.r2 !== undefined
      ? `Fit R²=${Number(data.r2).toFixed(2)} · Corr r=${Number(data.pearson_r ?? 0).toFixed(2)}`
      : undefined;

  return (
    <ScientificCardShell {...props} widgetType="ScatterRegression" badgeText={badge}>
      {points.length > 0 ? (
        <EChartBox option={option} height={resolveChartHeight(heightTier, isModal)} />
      ) : (
        <div className="text-[11px] text-muted-foreground py-6 text-center font-mono">
          No bivariate scatter samples available
        </div>
      )}
    </ScientificCardShell>
  );
};

/**
 * 6. TimeSeriesPlotView (Temporal Trajectory + Linear Trendline)
 */
export const TimeSeriesPlotView: React.FC<ScientificWidgetProps> = (props) => {
  const { data, domainTheme, heightTier, isModal } = props;
  const palette = getPalette(domainTheme);
  const labels: string[] = Array.isArray(data?.labels) ? data.labels : [];
  const values: number[] = Array.isArray(data?.values) ? data.values : [];
  const unit = data?.unit || '';

  const option = useMemo(() => {
    let trendVals: number[] = [];
    if (values.length >= 3) {
      const n = values.length;
      const meanX = (n - 1) / 2;
      const meanY = values.reduce((a, b) => a + b, 0) / n;
      let num = 0;
      let den = 0;
      for (let i = 0; i < n; i++) {
        num += (i - meanX) * (values[i] - meanY);
        den += (i - meanX) * (i - meanX);
      }
      const slope = den > 0 ? num / den : 0;
      const intercept = meanY - slope * meanX;
      trendVals = values.map((_, i) => Number((slope * i + intercept).toFixed(3)));
    }

    return {
      legend: {
        show: trendVals.length > 0,
        top: 0,
        right: 4,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: '#94a3b8', fontSize: 9 },
      },
      xAxis: {
        type: 'category',
        name: 'Observation Date',
        nameLocation: 'middle',
        nameGap: 18,
        nameTextStyle: { color: '#94a3b8', fontSize: 9 },
        data: labels,
        axisLabel: { color: '#94a3b8', fontSize: 9.5, hideOverlap: true },
        axisLine: { lineStyle: { color: 'rgba(148,163,184,0.2)' } },
      },
      yAxis: {
        type: 'value',
        name: unit ? `Measured (${unit})` : 'Value',
        nameTextStyle: { color: '#94a3b8', fontSize: 9 },
        scale: true,
        axisLabel: { color: '#94a3b8', fontSize: 9.5 },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.1)' } },
      },
      series: [
        {
          name: data?.title || 'Measured Value',
          type: 'line',
          smooth: true,
          symbolSize: 6,
          data: values,
          lineStyle: { width: 2.5, color: palette.primary },
          itemStyle: { color: palette.primary },
          areaStyle: { color: palette.primary, opacity: 0.16 },
        },
        ...(trendVals.length > 0
          ? [
              {
                name: 'Overall Trend',
                type: 'line',
                showSymbol: false,
                data: trendVals,
                lineStyle: { width: 1.6, type: 'dashed', color: palette.tertiary },
              },
            ]
          : []),
      ],
    };
  }, [labels, values, unit, data, palette]);

  const deltaBadge = useMemo(() => {
    if (values.length < 2) return unit;
    const diff = values[values.length - 1] - values[0];
    const sign = diff >= 0 ? '+' : '';
    return `Net Change ${sign}${diff.toFixed(2)} ${unit}`.trim();
  }, [values, unit]);

  return (
    <ScientificCardShell {...props} widgetType="TimeSeriesPlot" badgeText={deltaBadge}>
      {values.length > 0 ? (
        <EChartBox option={option} height={resolveChartHeight(heightTier, isModal)} />
      ) : (
        <div className="text-[11px] text-muted-foreground py-6 text-center font-mono">
          No temporal trajectory available
        </div>
      )}
    </ScientificCardShell>
  );
};

/**
 * 6B. TemporalAnimationPlayerView (Globe-Synchronized Multi-Date Time-Series Player)
 */
export const TemporalAnimationPlayerView: React.FC<ScientificWidgetProps> = (props) => {
  const { data, domainTheme } = props;
  const palette = getPalette(domainTheme);
  const setTempGlobeOverlay = useDashboardStore((s) => s.setTempGlobeOverlay);
  const activeTaskId = useDashboardStore((s) => s.currentTaskId || 'task_1');

  const frames: any[] = useMemo(() => {
    if (Array.isArray(data?.frames)) return data.frames;
    return [];
  }, [data]);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speedMs, setSpeedMs] = useState(900);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const projectFrameToGlobe = useCallback(
    (idx: number) => {
      const fr = frames[idx];
      if (!fr) return;
      const dateStr = String(fr.date || fr.year || `Frame ${idx + 1}`).slice(0, 10);
      const pngUrl =
        fr.png_url ||
        (fr.raster_path
          ? `/api/raster/png?path=${encodeURIComponent(fr.raster_path)}&cmap=viridis`
          : undefined);
      const bbox = fr.bbox || data?.bbox;
      const coords = fr.coordinates;
      if (pngUrl && (coords || bbox)) {
        setTempGlobeOverlay({
          taskId: activeTaskId,
          title: `${props.title} · ${dateStr}`,
          subtitle:
            typeof fr.value === 'number'
              ? `${fr.value.toFixed(2)} ${data?.unit || ''}`
              : dateStr,
          pngUrl,
          coordinates: coords,
          bounds: bbox,
        });
      }
    },
    [frames, activeTaskId, props.title, data?.bbox, data?.unit, setTempGlobeOverlay]
  );

  useEffect(() => {
    if (isPlaying && frames.length > 1) {
      timerRef.current = setInterval(() => {
        setCurrentIndex((prev) => {
          const next = (prev + 1) % frames.length;
          projectFrameToGlobe(next);
          return next;
        });
      }, speedMs);
    } else if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isPlaying, speedMs, frames.length, projectFrameToGlobe]);

  if (frames.length < 2) {
    return <TimeSeriesPlotView {...props} />;
  }

  const currentFrame = frames[currentIndex] || frames[0];
  const currentDate = String(
    currentFrame?.date || currentFrame?.year || `Frame ${currentIndex + 1}`
  ).slice(0, 10);
  const unit = data?.unit || '';
  const labels = frames.map((f, i) =>
    String(f.date || f.year || `T${i + 1}`).slice(0, 10)
  );
  const values = frames.map((f) => Number(f.value ?? 0));

  const option = useMemo(() => {
    return {
      xAxis: {
        type: 'category',
        data: labels,
        axisLabel: { color: '#94a3b8', fontSize: 9, hideOverlap: true },
      },
      yAxis: {
        type: 'value',
        name: unit,
        scale: true,
        axisLabel: { color: '#94a3b8', fontSize: 9 },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.1)' } },
      },
      series: [
        {
          name: data?.metric_name || props.title,
          type: 'line',
          smooth: true,
          symbolSize: 6,
          data: values.map((v, idx) => ({
            value: v,
            itemStyle: {
              color: idx === currentIndex ? '#f59e0b' : palette.primary,
            },
          })),
          lineStyle: { width: 2.2, color: palette.primary },
          areaStyle: { color: palette.primary, opacity: 0.14 },
        },
      ],
    };
  }, [labels, values, unit, currentIndex, palette, data?.metric_name, props.title]);

  const stepTo = (nextIdx: number) => {
    const clamped = (nextIdx + frames.length) % frames.length;
    setCurrentIndex(clamped);
    projectFrameToGlobe(clamped);
  };

  return (
    <ScientificCardShell
      {...props}
      widgetType="TemporalAnimationPlayer"
      badgeText={`${currentDate} (${currentIndex + 1}/${frames.length})`}
    >
      <div className="space-y-2">
        <EChartBox
          option={option}
          height={115}
          onPointClick={(p) => {
            if (typeof p?.dataIndex === 'number') {
              setIsPlaying(false);
              stepTo(p.dataIndex);
            }
          }}
        />

        {/* Playback & Date Scrubber Controls Synchronized with 3D Globe */}
        <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-muted/80 border border-border">
          <button
            type="button"
            onClick={() => {
              const nextPlay = !isPlaying;
              setIsPlaying(nextPlay);
              if (nextPlay) projectFrameToGlobe(currentIndex);
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-teal-500/15 border border-teal-500/40 text-teal-400 hover:border-sky-400/50 text-[10.5px] font-medium shrink-0"
          >
            {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            <span>{isPlaying ? 'Pause' : 'Animate Globe'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              stepTo(currentIndex - 1);
            }}
            title="Previous Date"
            className="p-1 rounded bg-card border border-border text-muted-foreground hover:text-foreground"
          >
            <SkipBack className="w-3 h-3" />
          </button>

          <input
            type="range"
            min={0}
            max={frames.length - 1}
            step={1}
            value={currentIndex}
            onChange={(e) => {
              setIsPlaying(false);
              stepTo(Number(e.target.value));
            }}
            className="flex-1 accent-teal-500 h-1.5 cursor-pointer"
          />

          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              stepTo(currentIndex + 1);
            }}
            title="Next Date"
            className="p-1 rounded bg-card border border-border text-muted-foreground hover:text-foreground"
          >
            <SkipForward className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={() => setSpeedMs((s) => (s === 900 ? 450 : 900))}
            title="Toggle playback speed"
            className="px-1.5 py-0.5 rounded bg-card border border-border font-mono text-[9.5px] text-sky-400 shrink-0"
          >
            {speedMs === 450 ? '2×' : '1×'}
          </button>
        </div>
      </div>
    </ScientificCardShell>
  );
};

/**
 * 7. BoxViolinPlotView (5-Number Boxplot + Mean Markers across Bands or Zonal Classes)
 */
export const BoxViolinPlotView: React.FC<ScientificWidgetProps> = (props) => {
  const { data, domainTheme, heightTier, isModal } = props;
  const palette = getPalette(domainTheme);
  const categories: string[] = Array.isArray(data?.categories) ? data.categories : [];
  const boxes: number[][] = Array.isArray(data?.boxes) ? data.boxes : [];
  const means: number[] = Array.isArray(data?.means) ? data.means : [];

  const option = useMemo(() => {
    return {
      legend: {
        show: true,
        top: 0,
        right: 4,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: '#94a3b8', fontSize: 9 },
      },
      xAxis: {
        type: 'category',
        data: categories,
        axisLabel: { color: '#94a3b8', fontSize: 9, hideOverlap: true },
      },
      yAxis: {
        type: 'value',
        name: data?.unit ? `Value (${data.unit})` : 'ValueSpread',
        nameTextStyle: { color: '#94a3b8', fontSize: 9 },
        scale: true,
        axisLabel: { color: '#94a3b8', fontSize: 9 },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.1)' } },
      },
      series: [
        {
          name: 'Range (p5–p95)',
          type: 'boxplot',
          data: boxes,
          itemStyle: {
            color: 'rgba(56, 189, 248, 0.2)',
            borderColor: palette.primary,
            borderWidth: 1.6,
          },
        },
        ...(means.length === categories.length
          ? [
              {
                name: 'Average',
                type: 'scatter',
                data: means,
                symbol: 'diamond',
                symbolSize: 7,
                itemStyle: { color: palette.tertiary },
              },
            ]
          : []),
      ],
    };
  }, [categories, boxes, means, data, palette]);

  return (
    <ScientificCardShell
      {...props}
      widgetType="BoxViolinPlot"
      badgeText={data?.unit || `${categories.length} groups`}
    >
      {boxes.length > 0 ? (
        <EChartBox option={option} height={resolveChartHeight(heightTier, isModal)} />
      ) : (
        <div className="text-[11px] text-muted-foreground py-6 text-center font-mono">
          No boxplot quantiles available
        </div>
      )}
    </ScientificCardShell>
  );
};

/**
 * 8. PolarRoseView (8-Sector Nightingale Compass Rose of Spatial Gradient & Aspect)
 */
export const PolarRoseView: React.FC<ScientificWidgetProps> = (props) => {
  const { data, domainTheme, heightTier, isModal } = props;
  const palette = getPalette(domainTheme);
  const sectors: any[] = Array.isArray(data?.sectors) ? data.sectors : [];

  const option = useMemo(() => {
    return {
      tooltip: {
        trigger: 'item',
        formatter: (p: any) =>
          `<b>Compass Direction ${p.name}</b><br/>Directional Share: ${p.value}%`,
      },
      series: [
        {
          name: 'Directional Gradient',
          type: 'pie',
          roseType: 'area',
          radius: ['16%', '70%'],
          center: ['50%', '52%'],
          itemStyle: {
            borderRadius: 4,
            borderColor: '#0b0f17',
            borderWidth: 1.5,
          },
          label: {
            show: true,
            color: '#cbd5e1',
            fontSize: 9.5,
            formatter: '{b}: {c}%',
          },
          data: sectors.map((s, idx) => ({
            name: s.label,
            value: Number(s.pct ?? 0),
            itemStyle: {
              color: palette.seriesColors[idx % palette.seriesColors.length],
            },
          })),
        },
      ],
    };
  }, [sectors, palette]);

  const badge = data?.dominant_direction
    ? `Dominant: ${data.dominant_direction} (${data.dominant_pct}%)`
    : undefined;

  return (
    <ScientificCardShell {...props} widgetType="PolarRose" badgeText={badge}>
      {sectors.length > 0 ? (
        <EChartBox option={option} height={resolveChartHeight(heightTier, isModal)} />
      ) : (
        <div className="text-[11px] text-muted-foreground py-6 text-center font-mono">
          No directional gradient sectors available
        </div>
      )}
    </ScientificCardShell>
  );
};

/**
 * 9. ComboBarLineView (Dual-Axis Bar + Line Chart)
 */
export const ComboBarLineView: React.FC<ScientificWidgetProps> = (props) => {
  const { data, domainTheme, heightTier, isModal } = props;
  const palette = getPalette(domainTheme);
  const labels: string[] = Array.isArray(data?.labels) ? data.labels : [];
  const barValues: number[] = Array.isArray(data?.bar_values)
    ? data.bar_values
    : Array.isArray(data?.values)
    ? data.values
    : [];
  const lineValues: number[] = Array.isArray(data?.line_values)
    ? data.line_values
    : barValues;

  const option = useMemo(() => {
    return {
      legend: {
        show: true,
        top: 0,
        right: 4,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: '#94a3b8', fontSize: 9 },
      },
      xAxis: {
        type: 'category',
        data: labels,
        axisLabel: {
          color: '#94a3b8',
          fontSize: 9,
          hideOverlap: true,
        },
      },
      yAxis: [
        {
          type: 'value',
          name: data?.bar_unit || '',
          nameTextStyle: { color: '#94a3b8', fontSize: 9 },
          axisLabel: { color: '#94a3b8', fontSize: 9 },
          splitLine: { lineStyle: { color: 'rgba(148,163,184,0.1)' } },
        },
        {
          type: 'value',
          name: data?.line_unit || '',
          nameTextStyle: { color: '#94a3b8', fontSize: 9 },
          axisLabel: { color: '#94a3b8', fontSize: 9 },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: data?.bar_label || 'Deviation / Share',
          type: 'bar',
          yAxisIndex: 0,
          barMaxWidth: 18,
          data: barValues.map((v) => ({
            value: v,
            itemStyle: {
              color: v < 0 ? '#fb7185' : palette.primary,
              opacity: 0.55,
              borderRadius: [2, 2, 0, 0],
            },
          })),
        },
        {
          name: data?.line_label || 'Trajectory',
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          symbolSize: 5,
          data: lineValues,
          lineStyle: { width: 2.2, color: palette.secondary },
          itemStyle: { color: palette.secondary },
        },
      ],
    };
  }, [labels, barValues, lineValues, data, palette]);

  return (
    <ScientificCardShell {...props} widgetType="ComboBarLine">
      {labels.length > 0 ? (
        <EChartBox option={option} height={resolveChartHeight(heightTier, isModal)} />
      ) : (
        <div className="text-[11px] text-muted-foreground py-6 text-center font-mono">
          No dual-series data available
        </div>
      )}
    </ScientificCardShell>
  );
};

/**
 * 10. KpiSparkStripView (Compact Scientific Telemetry Strip)
 */
export const KpiSparkStripView: React.FC<ScientificWidgetProps> = (props) => {
  const { data } = props;
  const items: any[] = Array.isArray(data)
    ? data
    : Array.isArray(data?.kpis)
    ? data.kpis
    : [];

  return (
    <ScientificCardShell {...props} widgetType="KpiSparkStrip">
      <div className="grid grid-cols-2 gap-1.5">
        {items.slice(0, 6).map((m, idx) => (
          <div
            key={idx}
            title={String(m.label || '')}
            className={`px-2.5 py-1.5 rounded-md border flex flex-col justify-between ${
              idx === 0
                ? 'bg-teal-500/15 border-teal-500/40'
                : 'bg-muted/80 border-border'
            }`}
          >
            <span className="text-[9.5px] text-muted-foreground font-mono line-clamp-1">
              {m.label}
            </span>
            <div className="flex items-baseline justify-between gap-1 mt-0.5">
              <span
                className={`text-[12.5px] font-mono font-bold truncate ${
                  idx === 0 ? 'text-teal-400' : 'text-foreground'
                }`}
              >
                {m.value}
              </span>
              {m.sub && (
                <span className="text-[9px] font-mono text-muted-foreground truncate">
                  {m.sub}
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
    </ScientificCardShell>
  );
};

/**
 * 11. ToolWorkbenchView (100% Task-Specific Geospatial Tool — Zero Generic 5-Tab Bar)
 */
export const ToolWorkbenchView: React.FC<ScientificWidgetProps> = (props) => {
  const { toolConfig, domainTheme } = props;
  const palette = getPalette(domainTheme);
  const setTempGlobeOverlay = useDashboardStore((s) => s.setTempGlobeOverlay);
  const activeTaskId = useDashboardStore((s) => s.currentTaskId || 'task_1');

  const taskData = useDashboardStore(
    (s) => s.byTaskId[activeTaskId]?.dataModel?.task
  );
  const activeFile = useDashboardStore(
    (s) => s.byTaskId[activeTaskId]?.dataModel?.active_file
  );
  const siblingRasters: any[] = taskData?.sibling_rasters || [];
  const contRasters = siblingRasters.filter((s) => !s.categorical);
  const catRasters = siblingRasters.filter((s) => s.categorical);

  // Strict task-specific mode authored by the LLM planner (no generic 5-tab bar!)
  const mode: ToolConfigDTO['tool_mode'] = toolConfig?.tool_mode || 'threshold_mask';

  const [targetLayer, setTargetLayer] = useState<string>(
    toolConfig?.target_layer ||
      activeFile?.file_name ||
      siblingRasters[0]?.file_name ||
      ''
  );
  const [compareLayer, setCompareLayer] = useState<string>(
    toolConfig?.compare_layer ||
      siblingRasters[siblingRasters.length - 1]?.file_name ||
      ''
  );
  const [thresholdVal, setThresholdVal] = useState<number>(
    toolConfig?.threshold_default ?? 50
  );
  const [percentileVal, setPercentileVal] = useState<number>(
    toolConfig?.percentile_default ?? 95
  );
  const [alphaVal, setAlphaVal] = useState<number>(0.05);
  const [transectDir, setTransectDir] = useState<'sw_ne' | 'nw_se' | 'w_e' | 's_n'>(
    toolConfig?.transect_direction || 'sw_ne'
  );
  const [probePreset, setProbePreset] = useState<'center' | 'nw' | 'ne' | 'sw' | 'se'>(
    'center'
  );
  const [expression, setExpression] = useState<string>(
    toolConfig?.expression || ''
  );
  const [running, setRunning] = useState(false);
  const [resultSummary, setResultSummary] = useState<string | null>(null);
  const [resultInterpretation, setResultInterpretation] = useState<string | null>(
    null
  );
  const [resultChartOption, setResultChartOption] = useState<Record<string, any> | null>(
    null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!targetLayer && (activeFile?.file_name || siblingRasters[0]?.file_name)) {
      setTargetLayer(activeFile?.file_name || siblingRasters[0]?.file_name || '');
    }
    if (!compareLayer && siblingRasters.length > 0) {
      const other =
        siblingRasters.find((s) => s.file_name !== targetLayer) ||
        siblingRasters[siblingRasters.length - 1];
      setCompareLayer(other?.file_name || '');
    }
  }, [activeFile?.file_name, siblingRasters, targetLayer, compareLayer]);

  const resolveFullPath = useCallback(
    (fileNameOrPath: string): string => {
      if (!fileNameOrPath) return activeFile?.path || '';
      if (fileNameOrPath.includes('/')) return fileNameOrPath;
      const match = (taskData?.output_files || []).find(
        (f: any) => f.file_name === fileNameOrPath
      );
      if (match?.path) return match.path;
      if (activeFile?.path && activeFile?.file_name === fileNameOrPath) {
        return activeFile.path;
      }
      return `runs/${activeTaskId}/outputs/${fileNameOrPath}`;
    },
    [activeFile, taskData, activeTaskId]
  );

  const executeTool = async () => {
    setRunning(true);
    setErrorMsg(null);
    setResultInterpretation(null);
    const fullTargetPath = resolveFullPath(targetLayer);

    try {
      if (mode === 'threshold_mask') {
        const qs = new URLSearchParams({
          path: fullTargetPath,
          mask_min: String(thresholdVal),
          task_id: activeTaskId,
        });
        const [fResp, bResp] = await Promise.all([
          fetch(`/api/raster/filtered_stats?${qs.toString()}`),
          fetch(`/api/raster/bounds?path=${encodeURIComponent(fullTargetPath)}`),
        ]);
        const fJson = await fResp.json();
        const bJson = await bResp.json();
        if (!fJson?.ok) throw new Error(fJson?.error || 'Threshold analysis failed');

        const pct = Number(fJson.pct_valid ?? 0).toFixed(1);
        const km2 = Number(fJson.area_km2 ?? 0).toFixed(2);
        const volStr =
          typeof fJson.volume_m3 === 'number' && fJson.volume_m3 > 0
            ? ` · Vol ${(fJson.volume_m3 / 1e6).toFixed(2)}M m³`
            : '';
        setResultSummary(
          `≥ ${thresholdVal} ${toolConfig?.unit || ''}: ${pct}% (${km2} km²${volStr})`
        );
        if (fJson.interpretation) {
          setResultInterpretation(fJson.interpretation);
        }

        if (Array.isArray(fJson.class_breakdown) && fJson.class_breakdown.length > 0) {
          setResultChartOption({
            xAxis: {
              type: 'category',
              data: fJson.class_breakdown.map((c: any) => String(c.label).slice(0, 14)),
              axisLabel: { color: '#94a3b8', fontSize: 8.5, hideOverlap: true },
            },
            yAxis: {
              type: 'value',
              name: '%',
              axisLabel: { color: '#94a3b8', fontSize: 8.5 },
            },
            series: [
              {
                type: 'bar',
                barMaxWidth: 20,
                data: fJson.class_breakdown.map((c: any, i: number) => ({
                  value: c.pct,
                  itemStyle: {
                    color: palette.seriesColors[i % palette.seriesColors.length],
                  },
                })),
              },
            ],
          });
        }

        const bbox = bJson?.bbox || bJson?.bounds;
        if (bbox) {
          const pngUrl = `/api/raster/png?path=${encodeURIComponent(
            fullTargetPath
          )}&mask_below=${thresholdVal}&cmap=plasma`;
          setTempGlobeOverlay({
            taskId: activeTaskId,
            title: `${targetLayer} ≥ ${thresholdVal}`,
            subtitle: `${pct}% (${km2} km²)`,
            pngUrl,
            bounds: bbox,
          });
        }
      } else if (mode === 'hotspot_gi') {
        const resp = await fetch(
          `/api/raster/hotspots?path=${encodeURIComponent(
            fullTargetPath
          )}&percentile=${percentileVal}&limit=8`
        );
        const hJson = await resp.json();
        if (!hJson?.ok) throw new Error(hJson?.error || 'Hotspot extraction failed');
        const spots: any[] = hJson.items || [];
        setResultSummary(
          `Extracted ${spots.length} contiguous clusters above p${percentileVal} (cutoff ≥ ${Number(
            hJson.threshold ?? 0
          ).toFixed(2)})`
        );
        if (spots.length > 0) {
          setResultChartOption({
            xAxis: {
              type: 'category',
              data: spots.map((_, i) => `C#${i + 1}`),
              axisLabel: { color: '#94a3b8', fontSize: 9 },
            },
            yAxis: {
              type: 'value',
              name: 'Area (ha)',
              axisLabel: { color: '#94a3b8', fontSize: 9 },
            },
            series: [
              {
                type: 'bar',
                barMaxWidth: 22,
                data: spots.map((s) => ({
                  value: Number(s.value ?? 0),
                  itemStyle: { color: s.color || '#fb7185' },
                })),
              },
            ],
          });
          setTempGlobeOverlay({
            taskId: activeTaskId,
            title: `p${percentileVal} Hotspots · ${targetLayer}`,
            subtitle: `${spots.length} spatial clusters`,
            hotspots: spots,
          });
        }
      } else if (mode === 'spatial_autocorr_lisa') {
        const resp = await fetch(
          `/api/raster/spatial_autocorr?path=${encodeURIComponent(
            fullTargetPath
          )}&alpha=${alphaVal}`
        );
        const lJson = await resp.json();
        if (!lJson?.ok) throw new Error(lJson?.error || 'Moran LISA analysis failed');
        const clusters: any[] = lJson.clusters || [];
        setResultSummary(
          `Global Moran's I = ${lJson.global_morans_i} · Hotspots (HH) ${lJson.hh_pct}% · Coldspots (LL) ${lJson.ll_pct}%`
        );
        setResultChartOption({
          xAxis: {
            type: 'category',
            data: ['High-High', 'Low-Low', 'High-Low', 'Low-High'],
            axisLabel: { color: '#94a3b8', fontSize: 8.5 },
          },
          yAxis: {
            type: 'value',
            name: '% Area',
            axisLabel: { color: '#94a3b8', fontSize: 8.5 },
          },
          series: [
            {
              type: 'bar',
              barMaxWidth: 22,
              data: [
                { value: lJson.hh_pct, itemStyle: { color: '#f43f5e' } },
                { value: lJson.ll_pct, itemStyle: { color: '#38bdf8' } },
                { value: lJson.hl_pct, itemStyle: { color: '#f59e0b' } },
                { value: lJson.lh_pct, itemStyle: { color: '#a78bfa' } },
              ],
            },
          ],
        });
        if (clusters.length > 0) {
          setTempGlobeOverlay({
            taskId: activeTaskId,
            title: `LISA Clusters (I=${lJson.global_morans_i})`,
            hotspots: clusters,
          });
        }
      } else if (mode === 'transect_profile') {
        const bResp = await fetch(
          `/api/raster/bounds?path=${encodeURIComponent(fullTargetPath)}`
        );
        const bJson = await bResp.json();
        const b = bJson?.bbox || bJson?.bounds;
        if (!b || b.length < 4) {
          throw new Error('Could not resolve WGS84 bounding box for transect');
        }
        const [w, s, e, n] = b;
        let lon1 = w,
          lat1 = s,
          lon2 = e,
          lat2 = n;
        if (transectDir === 'nw_se') {
          lon1 = w;
          lat1 = n;
          lon2 = e;
          lat2 = s;
        } else if (transectDir === 'w_e') {
          lat1 = (s + n) / 2;
          lat2 = lat1;
        } else if (transectDir === 's_n') {
          lon1 = (w + e) / 2;
          lon2 = lon1;
        }

        const pResp = await fetch(
          `/api/raster/profile?path=${encodeURIComponent(
            fullTargetPath
          )}&lon1=${lon1}&lat1=${lat1}&lon2=${lon2}&lat2=${lat2}&samples=44`
        );
        const pJson = await pResp.json();
        if (!pJson?.ok) throw new Error(pJson?.error || 'Transect sampling failed');

        const vals: number[] = pJson.values || [];
        const lbls: string[] = pJson.labels || vals.map((_, i) => `${i + 1}`);
        setResultSummary(
          `${pJson.distance_km} km transect · Min ${pJson.min} · Max ${pJson.max} · Mean ${pJson.mean} ${pJson.unit || ''}`
        );
        if (vals.length > 1) {
          setResultChartOption({
            xAxis: {
              type: 'category',
              data: lbls,
              axisLabel: { color: '#94a3b8', fontSize: 8.5, hideOverlap: true },
            },
            yAxis: {
              type: 'value',
              name: pJson.unit || '',
              scale: true,
              axisLabel: { color: '#94a3b8', fontSize: 8.5 },
            },
            series: [
              {
                type: 'line',
                smooth: true,
                showSymbol: false,
                data: vals,
                lineStyle: { color: palette.primary, width: 2 },
                areaStyle: { color: palette.primary, opacity: 0.18 },
              },
            ],
          });
          setTempGlobeOverlay({
            taskId: activeTaskId,
            title: `Transect (${pJson.distance_km} km) · ${targetLayer}`,
            transectLine: [
              [lon1, lat1],
              [lon2, lat2],
            ],
          });
        }
      } else if (mode === 'layer_diff') {
        const fullComparePath = resolveFullPath(compareLayer || targetLayer);
        const dResp = await fetch(
          `/api/raster/diff_stats?path_a=${encodeURIComponent(
            fullTargetPath
          )}&path_b=${encodeURIComponent(fullComparePath)}`
        );
        const dJson = await dResp.json();
        if (!dJson?.ok) throw new Error(dJson?.error || 'Layer difference failed');

        setResultSummary(
          `Δ Mean = ${Number(dJson.mean_delta ?? 0).toFixed(3)} · Changed ${
            dJson.disagreement_pct
          }% · Gain ${dJson.gain_ha} ha / Loss ${dJson.loss_ha} ha`
        );

        if (Array.isArray(dJson.transitions) && dJson.transitions.length > 0) {
          setResultChartOption({
            xAxis: {
              type: 'category',
              data: dJson.transitions.map((t: any) => String(t.label).slice(0, 16)),
              axisLabel: { color: '#94a3b8', fontSize: 8.5, hideOverlap: true },
            },
            yAxis: {
              type: 'value',
              name: '%',
              axisLabel: { color: '#94a3b8', fontSize: 8.5 },
            },
            series: [
              {
                type: 'bar',
                barMaxWidth: 22,
                data: dJson.transitions.map((t: any) => ({
                  value: Number(t.pct ?? 0),
                  itemStyle: { color: t.color || palette.primary },
                })),
              },
            ],
          });
        } else {
          setResultChartOption({
            xAxis: {
              type: 'category',
              data: ['Loss (ha)', 'Gain (ha)'],
              axisLabel: { color: '#94a3b8', fontSize: 9 },
            },
            yAxis: {
              type: 'value',
              name: 'ha',
              axisLabel: { color: '#94a3b8', fontSize: 9 },
            },
            series: [
              {
                type: 'bar',
                barMaxWidth: 26,
                data: [
                  { value: Number(dJson.loss_ha ?? 0), itemStyle: { color: '#fb7185' } },
                  { value: Number(dJson.gain_ha ?? 0), itemStyle: { color: '#34d399' } },
                ],
              },
            ],
          });
        }
      } else if (mode === 'zonal_stats') {
        const aliasC = targetLayer.replace(/\.tiff?$/i, '').replace(/[^a-zA-Z0-9_]/g, '_');
        const aliasZ = (compareLayer || targetLayer)
          .replace(/\.tiff?$/i, '')
          .replace(/[^a-zA-Z0-9_]/g, '_');
        const qs = new URLSearchParams({
          task_id: activeTaskId,
          layers: `${aliasC}=${targetLayer},${aliasZ}=${compareLayer}`,
          expr: aliasC,
          group_by: aliasZ,
          title: `${targetLayer} by ${compareLayer}`,
        });
        const resp = await fetch(`/api/analysis/run?${qs.toString()}`);
        const rJson = await resp.json();
        if (!rJson?.ok) throw new Error(rJson?.error || 'Zonal cross-tabulation failed');
        const items: any[] = rJson.items || [];
        setResultSummary(
          rJson.summary || `Cross-tabulated ${items.length} zones across ${compareLayer}`
        );
        if (items.length > 0) {
          setResultChartOption({
            xAxis: {
              type: 'category',
              data: items.map((it: any) => String(it.label).slice(0, 14)),
              axisLabel: { color: '#94a3b8', fontSize: 8.5, hideOverlap: true },
            },
            yAxis: {
              type: 'value',
              axisLabel: { color: '#94a3b8', fontSize: 8.5 },
            },
            series: [
              {
                type: 'bar',
                barMaxWidth: 22,
                data: items.map((it: any, i: number) => ({
                  value: Number(it.value ?? 0),
                  itemStyle: {
                    color: palette.seriesColors[i % palette.seriesColors.length],
                  },
                })),
              },
            ],
          });
        }
        if (rJson.png && rJson.bbox) {
          setTempGlobeOverlay({
            taskId: activeTaskId,
            title: `Zonal · ${targetLayer}`,
            pngUrl: rJson.png,
            bounds: rJson.bbox,
          });
        }
      } else if (mode === 'temporal_anomaly') {
        const resp = await fetch(
          `/api/tasks/${encodeURIComponent(activeTaskId)}/temporal_anomaly`
        );
        const tJson = await resp.json();
        if (!tJson?.ok) throw new Error(tJson?.error || 'Temporal anomaly analysis failed');
        const rows: any[] = tJson.rows || [];
        const shocks = rows.filter((r) => r.is_anomaly);
        setResultSummary(
          `Velocity: ${tJson.rate_per_year >= 0 ? '+' : ''}${tJson.rate_per_year} ${
            tJson.unit
          }/yr · Mean ${tJson.mean} ${tJson.unit} · ${shocks.length} anomaly dates (|z| ≥ 1.4σ)`
        );
        if (rows.length > 0) {
          setResultChartOption({
            xAxis: {
              type: 'category',
              data: rows.map((r) => r.date),
              axisLabel: { color: '#94a3b8', fontSize: 8.5, hideOverlap: true },
            },
            yAxis: {
              type: 'value',
              name: 'Z-Score (σ)',
              axisLabel: { color: '#94a3b8', fontSize: 8.5 },
            },
            series: [
              {
                type: 'bar',
                barMaxWidth: 20,
                data: rows.map((r) => ({
                  value: r.z_score,
                  itemStyle: {
                    color: r.is_anomaly
                      ? r.z_score < 0
                        ? '#f43f5e'
                        : '#f59e0b'
                      : palette.primary,
                  },
                })),
              },
            ],
          });
        }
      } else if (mode === 'band_math') {
        const alias = targetLayer.replace(/\.tiff?$/i, '').replace(/[^a-zA-Z0-9_]/g, '_');
        const exprToRun = expression || `${alias} > ${thresholdVal}`;
        const qs = new URLSearchParams({
          task_id: activeTaskId,
          layers: `${alias}=${targetLayer}`,
          expr: exprToRun,
          title: exprToRun,
        });
        const resp = await fetch(`/api/analysis/run?${qs.toString()}`);
        const rJson = await resp.json();
        if (!rJson?.ok) throw new Error(rJson?.error || 'Formula evaluation failed');
        setResultSummary(rJson.summary || `Evaluated: ${exprToRun}`);
        if (rJson.png && rJson.bbox) {
          setTempGlobeOverlay({
            taskId: activeTaskId,
            title: `Formula: ${exprToRun}`,
            pngUrl: rJson.png,
            bounds: rJson.bbox,
          });
        }
      } else {
        // pixel_probe
        const bResp = await fetch(
          `/api/raster/bounds?path=${encodeURIComponent(fullTargetPath)}`
        );
        const bJson = await bResp.json();
        const b = bJson?.bbox || bJson?.bounds;
        if (!b || b.length < 4) {
          throw new Error('Could not resolve raster extent for coordinate probe');
        }
        const [w, s, e, n] = b;
        const ratios: Record<typeof probePreset, [number, number]> = {
          center: [0.5, 0.5],
          nw: [0.28, 0.72],
          ne: [0.72, 0.72],
          sw: [0.28, 0.28],
          se: [0.72, 0.28],
        };
        const [rx, ry] = ratios[probePreset];
        const lon = Number((w + (e - w) * rx).toFixed(4));
        const lat = Number((s + (n - s) * ry).toFixed(4));

        const pResp = await fetch(
          `/api/tasks/${encodeURIComponent(activeTaskId)}/probe_all?lon=${lon}&lat=${lat}`
        );
        const pJson = await pResp.json();
        const layers: any[] = pJson?.layers || [];
        setResultSummary(
          `Sampled ${layers.length} layers at (${lat}°N, ${lon}°E)`
        );
        if (layers.length > 0) {
          setResultChartOption({
            xAxis: {
              type: 'category',
              data: layers.map((l) => String(l.title || l.file).slice(0, 14)),
              axisLabel: { color: '#94a3b8', fontSize: 8.5, hideOverlap: true },
            },
            yAxis: {
              type: 'value',
              axisLabel: { color: '#94a3b8', fontSize: 8.5 },
            },
            series: [
              {
                type: 'bar',
                barMaxWidth: 22,
                data: layers.map((l, i) => ({
                  value: Number(l.value ?? 0),
                  itemStyle: {
                    color: palette.seriesColors[i % palette.seriesColors.length],
                  },
                })),
              },
            ],
          });
          setTempGlobeOverlay({
            taskId: activeTaskId,
            title: `Probe (${lat}°N, ${lon}°E)`,
            hotspots: [{ lat, lon, label: `Probe (${lat}°, ${lon}°)`, color: '#2dd4bf' }],
          });
        }
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Tool execution failed');
    } finally {
      setRunning(false);
    }
  };

  const darkSelectStyle: React.CSSProperties = {
    backgroundColor: 'var(--muted)',
    color: 'var(--foreground)',
    borderColor: 'var(--border)',
    colorScheme: 'dark',
  };

  return (
    <ScientificCardShell
      {...props}
      widgetType="ToolWorkbench"
      badgeText={toolConfig?.parameter_label || mode.replace(/_/g, ' ')}
    >
      <div className="space-y-2 text-[11px]">
        {/* Task-Specific Controls ONLY (No Generic 5-Tab Bar!) */}
        {mode === 'threshold_mask' && (
          <div className="grid grid-cols-12 gap-1.5 items-center">
            <select
              value={targetLayer}
              onChange={(e) => setTargetLayer(e.target.value)}
              style={darkSelectStyle}
              className="col-span-5 bg-muted border border-border rounded-md px-2 py-1.5 text-[10.5px] text-foreground font-mono truncate"
            >
              {(contRasters.length ? contRasters : siblingRasters).map((s: any) => (
                <option key={s.file_name} value={s.file_name} style={darkSelectStyle}>
                  {s.file_name}
                </option>
              ))}
            </select>
            <div className="col-span-7 flex items-center gap-1.5 px-2 py-1 rounded-md bg-muted/80 border border-border">
              <span className="text-[9.5px] font-mono text-muted-foreground shrink-0">
                ≥
              </span>
              <input
                type="range"
                min={toolConfig?.threshold_min ?? 0}
                max={toolConfig?.threshold_max ?? 100}
                step={toolConfig?.threshold_step ?? 1}
                value={thresholdVal}
                onChange={(e) => setThresholdVal(Number(e.target.value))}
                className="flex-1 accent-teal-500 h-1.5 cursor-pointer"
              />
              <span className="font-mono text-[10px] text-sky-400 shrink-0">
                {thresholdVal} {toolConfig?.unit || ''}
              </span>
            </div>
          </div>
        )}

        {mode === 'layer_diff' && (
          <div className="grid grid-cols-12 gap-1.5 items-center">
            <select
              value={targetLayer}
              onChange={(e) => setTargetLayer(e.target.value)}
              style={darkSelectStyle}
              className="col-span-6 bg-muted border border-border rounded-md px-2 py-1.5 text-[10.5px] text-foreground font-mono truncate"
            >
              {siblingRasters.map((s: any) => (
                <option key={s.file_name} value={s.file_name} style={darkSelectStyle}>
                  Base: {s.file_name}
                </option>
              ))}
            </select>
            <select
              value={compareLayer}
              onChange={(e) => setCompareLayer(e.target.value)}
              style={darkSelectStyle}
              className="col-span-6 bg-muted border border-border rounded-md px-2 py-1.5 text-[10.5px] text-foreground font-mono truncate"
            >
              {siblingRasters.map((s: any) => (
                <option key={s.file_name} value={s.file_name} style={darkSelectStyle}>
                  Compare: {s.file_name}
                </option>
              ))}
            </select>
          </div>
        )}

        {mode === 'zonal_stats' && (
          <div className="grid grid-cols-12 gap-1.5 items-center">
            <select
              value={targetLayer}
              onChange={(e) => setTargetLayer(e.target.value)}
              style={darkSelectStyle}
              className="col-span-6 bg-muted border border-border rounded-md px-2 py-1.5 text-[10.5px] text-foreground font-mono truncate"
            >
              {(contRasters.length ? contRasters : siblingRasters).map((s: any) => (
                <option key={s.file_name} value={s.file_name} style={darkSelectStyle}>
                  Value: {s.file_name}
                </option>
              ))}
            </select>
            <select
              value={compareLayer}
              onChange={(e) => setCompareLayer(e.target.value)}
              style={darkSelectStyle}
              className="col-span-6 bg-muted border border-border rounded-md px-2 py-1.5 text-[10.5px] text-foreground font-mono truncate"
            >
              {(catRasters.length ? catRasters : siblingRasters).map((s: any) => (
                <option key={s.file_name} value={s.file_name} style={darkSelectStyle}>
                  Zones: {s.file_name}
                </option>
              ))}
            </select>
          </div>
        )}

        {mode === 'hotspot_gi' && (
          <div className="grid grid-cols-12 gap-1.5 items-center">
            <select
              value={targetLayer}
              onChange={(e) => setTargetLayer(e.target.value)}
              style={darkSelectStyle}
              className="col-span-6 bg-muted border border-border rounded-md px-2 py-1.5 text-[10.5px] text-foreground font-mono truncate"
            >
              {(contRasters.length ? contRasters : siblingRasters).map((s: any) => (
                <option key={s.file_name} value={s.file_name} style={darkSelectStyle}>
                  {s.file_name}
                </option>
              ))}
            </select>
            <div className="col-span-6 flex items-center gap-1.5 px-2 py-1 rounded-md bg-muted/80 border border-border">
              <span className="text-[9.5px] font-mono text-muted-foreground shrink-0">
                Top
              </span>
              <input
                type="range"
                min={80}
                max={99}
                step={1}
                value={percentileVal}
                onChange={(e) => setPercentileVal(Number(e.target.value))}
                className="flex-1 accent-teal-500 h-1.5 cursor-pointer"
              />
              <span className="font-mono text-[10px] text-sky-400 shrink-0">
                p{percentileVal}
              </span>
            </div>
          </div>
        )}

        {mode === 'spatial_autocorr_lisa' && (
          <div className="grid grid-cols-12 gap-1.5 items-center">
            <select
              value={targetLayer}
              onChange={(e) => setTargetLayer(e.target.value)}
              style={darkSelectStyle}
              className="col-span-7 bg-muted border border-border rounded-md px-2 py-1.5 text-[10.5px] text-foreground font-mono truncate"
            >
              {(contRasters.length ? contRasters : siblingRasters).map((s: any) => (
                <option key={s.file_name} value={s.file_name} style={darkSelectStyle}>
                  {s.file_name}
                </option>
              ))}
            </select>
            <select
              value={alphaVal}
              onChange={(e) => setAlphaVal(Number(e.target.value))}
              style={darkSelectStyle}
              className="col-span-5 bg-muted border border-border rounded-md px-2 py-1.5 text-[10.5px] text-foreground font-mono"
            >
              <option value={0.05} style={darkSelectStyle}>
                p ≤ 0.05 (95% Sig)
              </option>
              <option value={0.01} style={darkSelectStyle}>
                p ≤ 0.01 (99% Sig)
              </option>
            </select>
          </div>
        )}

        {mode === 'transect_profile' && (
          <div className="grid grid-cols-12 gap-1.5 items-center">
            <select
              value={targetLayer}
              onChange={(e) => setTargetLayer(e.target.value)}
              style={darkSelectStyle}
              className="col-span-6 bg-muted border border-border rounded-md px-2 py-1.5 text-[10.5px] text-foreground font-mono truncate"
            >
              {(contRasters.length ? contRasters : siblingRasters).map((s: any) => (
                <option key={s.file_name} value={s.file_name} style={darkSelectStyle}>
                  {s.file_name}
                </option>
              ))}
            </select>
            <select
              value={transectDir}
              onChange={(e) => setTransectDir(e.target.value as any)}
              style={darkSelectStyle}
              className="col-span-6 bg-muted border border-border rounded-md px-2 py-1.5 text-[10.5px] text-foreground font-mono"
            >
              <option value="sw_ne" style={darkSelectStyle}>
                SW → NE Diagonal
              </option>
              <option value="nw_se" style={darkSelectStyle}>
                NW → SE Diagonal
              </option>
              <option value="w_e" style={darkSelectStyle}>
                West → East Midline
              </option>
              <option value="s_n" style={darkSelectStyle}>
                South → North Midline
              </option>
            </select>
          </div>
        )}

        {mode === 'band_math' && (
          <div className="grid grid-cols-12 gap-1.5 items-center">
            <select
              value={targetLayer}
              onChange={(e) => setTargetLayer(e.target.value)}
              style={darkSelectStyle}
              className="col-span-5 bg-muted border border-border rounded-md px-2 py-1.5 text-[10.5px] text-foreground font-mono truncate"
            >
              {siblingRasters.map((s: any) => (
                <option key={s.file_name} value={s.file_name} style={darkSelectStyle}>
                  {s.file_name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={expression}
              onChange={(e) => setExpression(e.target.value)}
              placeholder="e.g. layer > 25"
              style={darkSelectStyle}
              className="col-span-7 bg-muted border border-border rounded-md px-2 py-1.5 text-[10.5px] text-foreground font-mono"
            />
          </div>
        )}

        {mode === 'pixel_probe' && (
          <div className="grid grid-cols-12 gap-1.5 items-center">
            <span className="col-span-5 text-[10px] font-mono text-muted-foreground">
              Sample Location:
            </span>
            <select
              value={probePreset}
              onChange={(e) => setProbePreset(e.target.value as any)}
              style={darkSelectStyle}
              className="col-span-7 bg-muted border border-border rounded-md px-2 py-1.5 text-[10.5px] text-foreground font-mono"
            >
              <option value="center" style={darkSelectStyle}>
                Scene Centroid (50%, 50%)
              </option>
              <option value="nw" style={darkSelectStyle}>
                Northwest Sector (28%, 72%)
              </option>
              <option value="ne" style={darkSelectStyle}>
                Northeast Sector (72%, 72%)
              </option>
              <option value="sw" style={darkSelectStyle}>
                Southwest Sector (28%, 28%)
              </option>
              <option value="se" style={darkSelectStyle}>
                Southeast Sector (72%, 28%)
              </option>
            </select>
          </div>
        )}

        {/* Execute Button & Live Quantitative Readout */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={running}
            onClick={executeTool}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[10.5px] font-medium bg-teal-500/15 border border-teal-500/40 text-teal-400 hover:border-sky-400/50 transition-colors disabled:opacity-50 shrink-0"
          >
            <Play className="w-3 h-3" />
            {running ? 'Running Computation…' : toolConfig?.button_label || 'Run on 3D Globe'}
          </button>

          {resultSummary && (
            <span
              title={resultSummary}
              className="text-[10px] font-mono text-sky-400 truncate"
            >
              {resultSummary}
            </span>
          )}
        </div>

        {resultInterpretation && (
          <div className="text-[10px] text-muted-foreground bg-muted/60 border border-border rounded px-2 py-1 leading-snug">
            {resultInterpretation}
          </div>
        )}

        {errorMsg && (
          <div className="text-[10px] font-mono text-red-400 bg-red-500/10 border border-red-500/30 rounded px-2 py-1 truncate">
            {errorMsg}
          </div>
        )}

        {resultChartOption && (
          <div className="pt-1 border-t border-border">
            <EChartBox option={resultChartOption} height={105} />
          </div>
        )}
      </div>
    </ScientificCardShell>
  );
};

/**
 * Click-to-Expand Fullscreen Modal for Any Scientific Chart
 */
export const ExpandedWidgetModalView: React.FC = () => {
  const expanded = useDashboardStore((s) => s.expandedWidget);
  const setExpanded = useDashboardStore((s) => s.setExpandedWidget);

  if (!expanded) return null;

  const commonProps: ScientificWidgetProps = {
    title: expanded.title,
    subtitle: expanded.subtitle,
    domainTheme: expanded.domainTheme,
    data: expanded.data,
    heightTier: 'lg',
    isModal: true,
  };

  let content: React.ReactNode = null;
  switch (expanded.widgetType) {
    case 'DistributionPlot':
      content = <DistributionPlotView {...commonProps} />;
      break;
    case 'DonutBreakdown':
      content = <DonutBreakdownView {...commonProps} />;
      break;
    case 'RankedBarChart':
      content = <RankedBarChartView {...commonProps} />;
      break;
    case 'SankeyFlow':
      content = <SankeyFlowView {...commonProps} />;
      break;
    case 'HeatmapMatrix':
      content = <HeatmapMatrixView {...commonProps} />;
      break;
    case 'ScatterRegression':
      content = <ScatterRegressionView {...commonProps} />;
      break;
    case 'TimeSeriesPlot':
      content = <TimeSeriesPlotView {...commonProps} />;
      break;
    case 'TemporalAnimationPlayer':
      content = <TemporalAnimationPlayerView {...commonProps} />;
      break;
    case 'BoxViolinPlot':
      content = <BoxViolinPlotView {...commonProps} />;
      break;
    case 'PolarRose':
      content = <PolarRoseView {...commonProps} />;
      break;
    case 'ComboBarLine':
      content = <ComboBarLineView {...commonProps} />;
      break;
    default:
      content = <KpiSparkStripView {...commonProps} />;
  }

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-md flex items-center justify-center p-6"
      onClick={() => setExpanded(null)}
    >
      <div
        className="relative w-full max-w-4xl bg-card border border-border rounded-lg shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => setExpanded(null)}
          className="absolute top-3.5 right-3.5 z-10 p-1.5 rounded-md bg-muted border border-border text-muted-foreground hover:text-foreground"
        >
          <X className="w-4 h-4" />
        </button>
        {content}
      </div>
    </div>
  );
};
