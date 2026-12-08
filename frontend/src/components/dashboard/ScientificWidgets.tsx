import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { EChartBox } from '@/components/a2ui/EChartBox';
import {
  DomainTheme,
  DeclarativeToolDTO,
  ToolConfigDTO,
  taskModeKey,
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
  region?: 'sidebar' | 'bottom_middle';
  title: string;
  subtitle?: string;
  scope?: string;
  dataPath?: string;
  colSpan?: number;
  rowSpan?: number;
  heightTier?: 'sm' | 'md' | 'lg' | string;
  allocatedHeightPx?: number | null;
  allocatedWidthPx?: number | null;
  domainTheme?: DomainTheme | string;
  data?: any;
  toolConfig?: ToolConfigDTO;
  isModal?: boolean;
}

function resolveChartHeight(
  tier?: string,
  isModal?: boolean,
  minHeight = 115,
  allocatedHeightPx?: number | null
): number {
  if (isModal) return 430;
  if (typeof allocatedHeightPx === 'number' && allocatedHeightPx >= 150) {
    // Subtract header + subtitle + footer + padding (~96px) without an artificial 260px cap
    return Math.max(95, allocatedHeightPx - 96);
  }
  if (tier === 'sm') return Math.max(96, minHeight - 15);
  if (tier === 'lg') return Math.max(138, minHeight + 18);
  return Math.max(115, minHeight);
}

function compactUnitStr(raw?: string): string {
  const u = String(raw || '').trim();
  if (!u || u.toLowerCase() === 'units' || u.toLowerCase() === 'unit') return '';
  if (u.length <= 10) return u;
  const first = u.split(/\s+/)[0].toLowerCase();
  if (first.startsWith('metre') || first.startsWith('meter')) return 'm';
  if (first.startsWith('kilometre') || first.startsWith('kilometer')) return 'km';
  if (first.startsWith('hectare')) return 'ha';
  if (first.startsWith('percent')) return '%';
  return u.slice(0, 10).trim();
}

export const ScientificCardShell: React.FC<{
  title: string;
  subtitle?: string;
  scope?: string;
  region?: 'sidebar' | 'bottom_middle';
  colSpan?: number;
  rowSpan?: number;
  heightTier?: 'sm' | 'md' | 'lg' | string;
  allocatedHeightPx?: number | null;
  allocatedWidthPx?: number | null;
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
  region = 'sidebar',
  allocatedHeightPx,
  domainTheme = 'hydrology_cyan',
  widgetType,
  data,
  badgeText,
  interpretation,
  isModal = false,
  children,
}) => {
  const setExpandedWidget = useDashboardStore((s) => s.setExpandedWidget);
  const cardRef = React.useRef<HTMLDivElement | null>(null);
  const initialBudgetH =
    typeof allocatedHeightPx === 'number' && allocatedHeightPx > 120
      ? allocatedHeightPx
      : region === 'bottom_middle'
      ? 224
      : 265;
  const [measuredH, setMeasuredH] = useState<number>(initialBudgetH);

  useEffect(() => {
    const el = cardRef.current;
    if (!el || isModal) return;
    if (el.clientHeight > 80) {
      setMeasuredH(el.clientHeight);
    }
    const ro = new ResizeObserver(() => {
      if (el.clientHeight > 80) {
        const nextH = el.clientHeight;
        setMeasuredH((prev) => (Math.abs(prev - nextH) >= 4 ? nextH : prev));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [isModal]);

  // Dynamically resolve title AND subtitle from the patched dataset when the user clicks a different GeoTIFF file!
  const dynamicTitle = useMemo(() => {
    if (
      data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      typeof data.title === 'string' &&
      data.title.trim().length > 0 &&
      widgetType !== 'ToolWorkbench'
    ) {
      return data.title;
    }
    return title;
  }, [data, title, widgetType]);

  const dynamicSubtitle = useMemo(() => {
    if (
      data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      typeof data.subtitle === 'string' &&
      data.subtitle.trim().length > 0 &&
      widgetType !== 'ToolWorkbench'
    ) {
      return data.subtitle;
    }
    if (
      data?.distribution &&
      typeof data.distribution.subtitle === 'string' &&
      data.distribution.subtitle.trim().length > 0 &&
      widgetType !== 'ToolWorkbench'
    ) {
      return data.distribution.subtitle;
    }
    return subtitle;
  }, [data, subtitle, widgetType]);

  const takeaway =
    interpretation ||
    data?.interpretation ||
    data?.distribution?.interpretation ||
    '';

  const isTool = widgetType === 'ToolWorkbench';
  const cardH = isModal ? 560 : measuredH || initialBudgetH;
  const extraControlsH = widgetType === 'TemporalAnimationPlayer' ? 32 : 0;
  const effectiveH = cardH - extraControlsH;

  const isBottom = region === 'bottom_middle';
  // Keep consistent internal structure across cards, reclaiming ~45px in compact bottom-dock cards (<210px) so nothing is clipped
  const showSubtitleRow = Boolean(dynamicSubtitle) && (isModal || (!isBottom && (isTool || effectiveH >= 155)) || (isBottom && effectiveH >= 218));
  const showBottomFooter = Boolean(takeaway) && !isTool && (isModal || (!isBottom && effectiveH >= 165) || (isBottom && effectiveH >= 220));
  const singleLineFooter = !isModal;

  // Dynamic sizing: let the parent CSS Grid track (`minmax(minH, span fr)`) control exact card dimensions
  const cardStyle: React.CSSProperties = isModal ? {} : {};

  const primaryBadge = badgeText
    ? {
        text: badgeText,
        cls: 'text-sky-400 bg-sky-400/15',
      }
    : isTool
    ? {
        text: '3D Globe Tool',
        cls: 'text-amber-300 bg-amber-500/15 border border-amber-500/35',
      }
    : scope === 'active_file'
    ? {
        text: 'Active Layer',
        cls: 'text-teal-400 bg-teal-500/15 border border-teal-500/40',
      }
    : null;

  return (
    <WidgetErrorBoundary title={dynamicTitle}>
      <div
        ref={cardRef}
        style={cardStyle}
        className={`group relative pointer-events-auto flex flex-col ${
          isModal ? 'gap-3' : isBottom ? 'gap-1' : 'gap-1.5'
        } min-h-0 h-full w-full bg-card border ${
          isTool ? 'border-teal-500/45' : 'border-border'
        } rounded-lg shadow-2xl transition-colors overflow-hidden ${
          isModal ? 'p-6 w-full h-full' : isBottom ? 'p-2' : 'p-2.5'
        }`}
      >
        {/* Header — strictly single-line on dashboard cards; scaled up cleanly in expanded modal */}
        <div className={`flex items-center justify-between gap-2 shrink-0 ${isModal ? 'pr-10' : ''}`}>
          <div className="min-w-0 flex-1 space-y-1">
            <div className={`flex items-center gap-2 min-w-0 ${isModal ? 'flex-wrap' : 'flex-nowrap'}`}>
              <h4
                title={
                  !showSubtitleRow && dynamicSubtitle
                    ? `${dynamicTitle} — ${dynamicSubtitle}`
                    : dynamicTitle
                }
                className={`font-semibold text-foreground leading-snug min-w-0 ${
                  isModal ? 'text-base break-words' : 'text-[11px] truncate'
                }`}
              >
                {dynamicTitle}
              </h4>
              {isModal ? (
                <>
                  {isTool && (
                    <span className="font-mono text-xs text-amber-300 bg-amber-500/15 border border-amber-500/35 px-2.5 py-0.5 rounded-md shrink-0">
                      3D Globe Tool
                    </span>
                  )}
                  {scope === 'active_file' && !isTool && (
                    <span className="font-mono text-xs text-teal-400 bg-teal-500/15 border border-teal-500/40 px-2.5 py-0.5 rounded-md shrink-0">
                      Active Layer
                    </span>
                  )}
                  {badgeText && (
                    <span className="font-mono text-xs text-sky-400 bg-sky-400/15 px-2.5 py-0.5 rounded-md shrink-0">
                      {badgeText}
                    </span>
                  )}
                </>
              ) : (
                primaryBadge && (
                  <span
                    title={primaryBadge.text}
                    className={`font-mono text-[8.5px] ${primaryBadge.cls} px-1.5 py-0.5 rounded-md shrink-0 max-w-[140px] truncate`}
                  >
                    {primaryBadge.text}
                  </span>
                )
              )}
            </div>
            {showSubtitleRow && (
              <p
                title={dynamicSubtitle}
                className={`font-mono text-muted-foreground leading-snug break-words ${
                  isModal ? 'text-xs' : 'text-[9px] line-clamp-1'
                }`}
              >
                {dynamicSubtitle}
              </p>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {!showBottomFooter && takeaway && !isTool && (
              <span
                title={takeaway}
                className="text-sky-400/80 hover:text-sky-300 p-0.5 cursor-help"
              >
                <Info className="w-3.5 h-3.5" />
              </span>
            )}
            {!isModal && !isTool && widgetType !== 'KpiSparkStrip' && (
              <button
                type="button"
                onClick={() =>
                  setExpandedWidget({
                    title: dynamicTitle,
                    subtitle: dynamicSubtitle,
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
        </div>

        {/* Body — flex-1 min-h-0; allow clean wheel scroll on tool/KPI cards inside compact bottom dock so controls are never clipped */}
        <div
          className={`flex flex-col flex-1 min-h-0 justify-start ${
            isBottom && (isTool || widgetType === 'KpiSparkStrip')
              ? 'overflow-y-auto no-scrollbar'
              : 'overflow-hidden'
          }`}
        >
          {children}
        </div>

        {/* Plain-English Layman Interpretation Footer (scaled responsively for modal vs compact card) */}
        {showBottomFooter && (
          <div
            title={takeaway}
            className={`border-t border-border/70 flex items-start text-muted-foreground leading-snug shrink-0 ${
              isModal ? 'pt-2.5 gap-2 text-xs' : 'pt-1 gap-1.5 text-[9.5px]'
            }`}
          >
            <Info className={`text-sky-400 shrink-0 mt-0.5 ${isModal ? 'w-4 h-4' : 'w-3 h-3'}`} />
            <span className={`break-words ${singleLineFooter ? 'line-clamp-1' : ''}`}>
              {takeaway}
            </span>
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

  const isCatSwap = Boolean(
    data?.is_categorical && Array.isArray(data?.classes) && data.classes.length > 0
  );
  const dist = data?.distribution || data;
  const bins = Array.isArray(dist?.bins)
    ? dist.bins
    : Array.isArray(data?.histogram)
    ? data.histogram
    : Array.isArray(dist?.labels) && Array.isArray(dist?.bar_values || dist?.counts)
    ? dist.labels.map((lbl: any, i: number) => ({
        label: String(lbl),
        pct: Number((dist.bar_values || dist.counts)[i] ?? 0),
      }))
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

  if (isCatSwap) {
    return (
      <DonutBreakdownView
        {...props}
        title={`${data.title || props.title} Class Share`}
        subtitle={data.file_name || props.subtitle}
        data={data.classes}
      />
    );
  }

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
        <EChartBox
          option={option}
          fill
          height={resolveChartHeight(heightTier, isModal)}
        />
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
  const { data, domainTheme, isModal } = props;
  const palette = getPalette(domainTheme);

  const isContSwap = Boolean(
    data &&
      !Array.isArray(data) &&
      data.is_categorical === false &&
      (data.distribution?.bins?.length || data.histogram?.length)
  );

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
          radius: ['46%', '80%'],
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

  if (isContSwap) {
    return (
      <DistributionPlotView
        {...props}
        title={`${data.title || props.title} Distribution`}
        subtitle={data.file_name || props.subtitle}
      />
    );
  }

  const isTallSidebar =
    !isModal &&
    props.region !== 'bottom_middle' &&
    (props.allocatedHeightPx ?? 250) >= 285;
  const chartH = isModal ? 320 : isTallSidebar ? 185 : 125;
  const maxCats = isModal ? 10 : isTallSidebar ? 6 : 5;

  return (
    <ScientificCardShell
      {...props}
      widgetType="DonutBreakdown"
      badgeText={items.length ? `${items.length} categories` : undefined}
    >
      {items.length > 0 ? (
        <div
          className={`flex ${
            isTallSidebar ? 'flex-col gap-2' : 'flex-row gap-2.5'
          } items-stretch w-full flex-1 h-full min-h-0`}
        >
          <div
            className={`${
              isModal
                ? 'w-[44%] h-full shrink-0'
                : isTallSidebar
                ? 'w-full flex-1 min-h-[130px]'
                : 'w-[42%] max-w-[145px] min-w-[104px] h-full shrink-0'
            } flex items-center justify-center`}
          >
            <EChartBox option={option} fill height={chartH} className="w-full h-full" />
          </div>
          <div
            className={`${
              isTallSidebar
                ? 'w-full shrink-0 grid grid-cols-2 gap-1.5'
                : 'flex-1 min-w-0 h-full flex flex-col justify-center gap-1.5'
            } overflow-hidden`}
          >
            {items.slice(0, isModal ? 10 : isTallSidebar ? 6 : 5).map((it, idx) => {
              const color =
                it.color || palette.seriesColors[idx % palette.seriesColors.length];
              const val = Number(it.value ?? it.pct ?? 0);
              const unit = compactUnitStr(it.unit || '%');
              return (
                <div
                  key={it.id || idx}
                  title={`${it.label || it.name}: ${val.toFixed(1)} ${unit}`}
                  className={`flex items-center justify-between gap-2 rounded-md bg-muted/80 border border-border ${
                    isModal ? 'px-3.5 py-2.5 text-sm' : 'px-2 py-1 text-[9.5px]'
                  }`}
                >
                  <div className="flex items-center gap-2 text-foreground min-w-0 flex-1">
                    <span
                      className={`rounded-full shrink-0 ${isModal ? 'w-3 h-3' : 'w-2 h-2'}`}
                      style={{ backgroundColor: color }}
                    />
                    <span className={`font-mono leading-tight truncate ${isModal ? 'text-xs' : 'text-[9px]'}`}>
                      {it.label || it.name}
                    </span>
                  </div>
                  <span className={`font-mono text-sky-400 shrink-0 ${isModal ? 'text-xs font-semibold' : 'text-[9px]'}`}>
                    {val.toFixed(1)}
                    {unit === '%' ? '%' : ` ${unit}`}
                  </span>
                </div>
              );
            })}
            {!isModal && items.length > maxCats && (
              <div className="text-[8.5px] font-mono text-muted-foreground pl-1">
                +{items.length - maxCats} more categories (hover chart or expand)
              </div>
            )}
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
 * 2B. RankedBarChartView (Real ECharts Horizontal Ranked Bar Chart with Axes, Gridlines & Tooltips)
 */
export const RankedBarChartView: React.FC<ScientificWidgetProps> = (props) => {
  const { data, domainTheme, heightTier, isModal, allocatedHeightPx } = props;
  const palette = getPalette(domainTheme);

  const items: any[] = useMemo(() => {
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.classes)) return data.classes;
    if (Array.isArray(data?.items)) return data.items;
    return [];
  }, [data]);

  const option = useMemo(() => {
    const topItems = items.slice(0, isModal ? 12 : 7);
    if (!topItems.length) return null;
    // Reverse so highest-ranked item appears at the top of the horizontal bar chart
    const ordered = [...topItems].reverse();
    const unit = compactUnitStr(ordered[0]?.unit || '%');
    const labels = ordered.map((it) => {
      const raw = String(it.label || it.name || '');
      const maxLen = isModal ? 36 : 20;
      return raw.length > maxLen ? `${raw.slice(0, maxLen - 1)}…` : raw;
    });
    const seriesData = ordered.map((it, idx) => {
      const origIdx = ordered.length - 1 - idx;
      const val = Number(it.value ?? it.pct ?? 0);
      const color =
        it.color || palette.seriesColors[origIdx % palette.seriesColors.length];
      return {
        value: Number(val.toFixed(2)),
        fullLabel: String(it.label || it.name || ''),
        unit: compactUnitStr(it.unit || unit),
        itemStyle: {
          color,
          borderRadius: [0, 4, 4, 0],
        },
      };
    });

    return {
      legend: {
        show: true,
        top: 0,
        right: 4,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: '#94a3b8', fontSize: 9 },
      },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: '#0f172a',
        borderColor: 'rgba(56,189,248,0.35)',
        textStyle: { color: '#f1f5f9', fontSize: isModal ? 12 : 10.5 },
        formatter: (params: any) => {
          const p = Array.isArray(params) ? params[0] : params;
          const d = p?.data || {};
          const metricName = p?.seriesName || (unit === '%' ? 'Area Share' : 'Value');
          return `<div style="font-weight:600;color:#f8fafc;margin-bottom:2px">${d.fullLabel || p?.name}</div><div style="color:#cbd5e1">${metricName}: <b style="color:#f8fafc;font-family:monospace">${p?.value}${d.unit ? ` ${d.unit}` : ''}</b></div>`;
        },
      },
      grid: {
        left: isModal ? 14 : 8,
        right: isModal ? 54 : 38,
        top: isModal ? 32 : 24,
        bottom: isModal ? 32 : 22,
        containLabel: true,
      },
      xAxis: {
        type: 'value',
        name: unit === '%' ? 'Share (%)' : unit || 'Value',
        nameLocation: 'middle',
        nameGap: isModal ? 22 : 16,
        nameTextStyle: { color: '#94a3b8', fontSize: isModal ? 11 : 9 },
        axisLabel: { color: '#94a3b8', fontSize: isModal ? 11 : 8.5 },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.14)', type: 'dashed' } },
      },
      yAxis: {
        type: 'category',
        name: 'Class',
        data: labels,
        axisLine: { lineStyle: { color: 'rgba(148,163,184,0.25)' } },
        axisTick: { show: false },
        axisLabel: {
          color: '#cbd5e1',
          fontSize: isModal ? 11.5 : 9,
          width: isModal ? 220 : 110,
          overflow: isModal ? 'break' : 'truncate',
        },
      },
      series: [
        {
          name: unit === '%' ? 'Area Share (%)' : unit ? `Value (${unit})` : 'Measured Value',
          type: 'bar',
          data: seriesData,
          barMaxWidth: isModal ? 30 : 16,
          label: {
            show: true,
            position: 'right',
            color: '#e2e8f0',
            fontSize: isModal ? 11 : 8.5,
            fontFamily: 'monospace',
            formatter: (p: any) => {
              const u = p?.data?.unit || unit;
              return `${Number(p?.value ?? 0).toFixed(1)}${u ? ` ${u}` : ''}`;
            },
          },
        },
      ],
    };
  }, [items, palette, isModal]);

  return (
    <ScientificCardShell
      {...props}
      widgetType="RankedBarChart"
      badgeText={items.length ? `${items.length} ranked items` : undefined}
    >
      {option ? (
        <div className="flex-1 min-h-0 w-full">
          <EChartBox
            option={option}
            fill
            height={resolveChartHeight(heightTier, isModal, 125, allocatedHeightPx)}
          />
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
 * 3. SankeyFlowView (Multi-Period or Land-Cover Transition Sankey — Wrapped Readable Labels)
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
          left: '2%',
          right: isModal ? '22%' : '36%',
          top: 6,
          bottom: 6,
          nodeWidth: 10,
          nodeGap: 9,
          emphasis: { focus: 'adjacency' },
          lineStyle: {
            color: 'gradient',
            curveness: 0.5,
            opacity: 0.45,
          },
          label: {
            color: '#e2e8f0',
            fontSize: isModal ? 12.5 : 9,
            overflow: isModal ? 'none' : 'truncate',
            ellipsis: '…',
            width: isModal ? 220 : 128,
            formatter: (p: any) =>
              String(p.name || '')
                .replace(/\s*\(Start\)$/i, '')
                .replace(/\s*\(End\)$/i, ''),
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

  const dynamicHeight = isModal
    ? 420
    : Math.max(resolveChartHeight(heightTier, isModal, 155), Math.min(185, nodes.length * 19));

  return (
    <ScientificCardShell {...props} widgetType="SankeyFlow" badgeText={badge}>
      {nodes.length >= 2 && links.length >= 1 ? (
        <EChartBox option={option} fill height={dynamicHeight} />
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
      xAxis: {
        type: 'category',
        name: 'Target Class',
        data: cols,
        axisLabel: {
          color: '#94a3b8',
          fontSize: 9,
          rotate: cols.length > 3 ? 22 : 0,
          hideOverlap: false,
        },
        splitArea: { show: true },
      },
      yAxis: {
        type: 'category',
        name: 'Source',
        data: rows,
        axisLabel: { color: '#94a3b8', fontSize: 9 },
        splitArea: { show: true },
      },
      visualMap: {
        min: data?.min_val ?? (diverging ? -1 : 0),
        max: data?.max_val ?? 1,
        calculable: false,
        show: true,
        orient: 'horizontal',
        top: 0,
        right: 8,
        itemWidth: 10,
        itemHeight: 72,
        textStyle: { color: '#94a3b8', fontSize: 8.5 },
        text: ['High', 'Low'],
        inRange: {
          color: diverging
            ? ['#f43f5e', '#1e293b', palette.primary]
            : ['#0f172a', '#1e3a8a', palette.primary, palette.secondary],
        },
      },
      series: [
        {
          name: data?.unit ? `Share (${data.unit})` : diverging ? 'Correlation r' : 'Cell Value',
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
        <EChartBox option={option} fill height={dynamicH} />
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
      legend: {
        show: true,
        top: 0,
        right: 4,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: '#94a3b8', fontSize: 9 },
      },
      tooltip: { trigger: 'item' },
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
        <EChartBox
          option={option}
          fill
          height={resolveChartHeight(heightTier, isModal)}
        />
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
        show: true,
        top: 0,
        right: 4,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: '#94a3b8', fontSize: 9 },
      },
      xAxis: {
        type: 'category',
        name: data?.x_label || 'Observation Date',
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
        <EChartBox
          option={option}
          fill
          height={resolveChartHeight(heightTier, isModal)}
        />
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

  const resolveChatFrameUrl = useCallback(
    (fr: any): string | undefined => {
      if (!fr) return data?.gif_url || undefined;
      if (fr.png_url) return fr.png_url;
      if (fr.raster_path) {
        return `/api/raster/png?path=${encodeURIComponent(fr.raster_path)}&cmap=viridis`;
      }
      return fr.gif_url || data?.gif_url || undefined;
    },
    [data?.gif_url]
  );

  // Preload all frame PNGs into browser cache so playback matches the exact chat animation with zero flicker
  useEffect(() => {
    frames.forEach((fr) => {
      const url = resolveChatFrameUrl(fr);
      if (url) {
        const img = new Image();
        img.src = url;
      }
    });
  }, [frames, resolveChatFrameUrl]);

  const projectFrameToGlobe = useCallback(
    (idx: number) => {
      const fr = frames[idx];
      if (!fr) return;
      const dateStr = String(fr.date || fr.year || `Frame ${idx + 1}`).slice(0, 10);
      const pngUrl = resolveChatFrameUrl(fr);
      const bbox = fr.bbox || data?.bbox;
      const coords = fr.coordinates || data?.coordinates;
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
    [frames, activeTaskId, props.title, data?.bbox, data?.coordinates, data?.unit, resolveChatFrameUrl, setTempGlobeOverlay]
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
        name: data?.x_label || 'Observation Date',
        data: labels,
        axisLabel: { color: '#94a3b8', fontSize: 9, hideOverlap: true },
      },
      yAxis: {
        type: 'value',
        name: unit ? `Measured (${unit})` : 'Value',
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

  if (frames.length < 2) {
    return <TimeSeriesPlotView {...props} />;
  }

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
      <div className="flex-1 min-h-0 flex flex-col gap-1.5">
        <div className="flex-1 min-h-0 w-full">
          <EChartBox
            option={option}
            fill
            height={props.isModal ? 390 : 125}
            onPointClick={(p) => {
              if (typeof p?.dataIndex === 'number') {
                setIsPlaying(false);
                stepTo(p.dataIndex);
              }
            }}
          />
        </div>

        {/* Playback & Date Scrubber Controls Synchronized with 3D Globe */}
        <div className="flex items-center gap-1 px-2 py-1 rounded-md bg-muted/80 border border-border shrink-0">
          <button
            type="button"
            onClick={() => {
              const nextPlay = !isPlaying;
              setIsPlaying(nextPlay);
              if (nextPlay) projectFrameToGlobe(currentIndex);
            }}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-teal-500/15 border border-teal-500/40 text-teal-400 hover:border-sky-400/50 text-[9.5px] font-medium shrink-0"
          >
            {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              stepTo(currentIndex - 1);
            }}
            title="Previous Date"
            className="p-0.5 rounded bg-card border border-border text-muted-foreground hover:text-foreground shrink-0"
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
            className="flex-1 min-w-[60px] accent-teal-500 h-1.5 cursor-pointer"
          />

          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              stepTo(currentIndex + 1);
            }}
            title="Next Date"
            className="p-0.5 rounded bg-card border border-border text-muted-foreground hover:text-foreground shrink-0"
          >
            <SkipForward className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={() => setSpeedMs((s) => (s === 900 ? 450 : 900))}
            title="Toggle playback speed"
            className="px-1.5 py-0.5 rounded bg-card border border-border font-mono text-[9px] text-sky-400 shrink-0"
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
        name: 'Zone / Class',
        data: categories,
        axisLabel: {
          color: '#94a3b8',
          fontSize: isModal ? 11 : 9,
          interval: 0,
          width: isModal ? 220 : 112,
          overflow: isModal ? 'break' : 'truncate',
          ellipsis: '…',
        },
      },
      yAxis: {
        type: 'value',
        name: data?.unit ? `Value (${data.unit})` : 'Value Spread',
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
        <EChartBox
          option={option}
          fill
          height={resolveChartHeight(heightTier, isModal)}
        />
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
          radius: isModal ? ['16%', '70%'] : ['14%', '54%'],
          center: ['50%', '51%'],
          itemStyle: {
            borderRadius: 4,
            borderColor: '#0b0f17',
            borderWidth: 1.5,
          },
          label: {
            show: true,
            color: '#cbd5e1',
            fontSize: isModal ? 13 : 9,
            formatter: '{b}: {c}%',
          },
          labelLine: {
            length: isModal ? 14 : 6,
            length2: isModal ? 12 : 6,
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
        <EChartBox
          option={option}
          fill
          height={resolveChartHeight(heightTier, isModal)}
        />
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

  const isDistSwap = Boolean(data?.distribution?.bins?.length || data?.histogram?.length);
  const isCatSwap = Boolean(Array.isArray(data?.classes) && data.classes.length > 0);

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
      grid: { top: 34, bottom: 12, left: 10, right: 14, containLabel: true },
      legend: {
        show: true,
        top: 0,
        left: 4,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: '#94a3b8', fontSize: 9 },
      },
      xAxis: {
        type: 'category',
        data: labels,
        name: 'Period / Category',
        nameLocation: 'middle',
        nameGap: 18,
        nameTextStyle: { color: '#94a3b8', fontSize: 9.5 },
        axisLabel: {
          color: '#94a3b8',
          fontSize: 9,
          hideOverlap: true,
        },
      },
      yAxis: [
        {
          type: 'value',
          name: data?.bar_unit || data?.bar_label || 'Share',
          nameTextStyle: { color: '#94a3b8', fontSize: 9 },
          axisLabel: { color: '#94a3b8', fontSize: 9 },
          splitLine: { lineStyle: { color: 'rgba(148,163,184,0.1)' } },
        },
        {
          type: 'value',
          name: data?.line_unit || data?.line_label || 'Trajectory',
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

  if (isDistSwap) {
    return <DistributionPlotView {...props} />;
  }
  if (isCatSwap) {
    return <RankedBarChartView {...props} />;
  }

  return (
    <ScientificCardShell {...props} widgetType="ComboBarLine">
      {labels.length > 0 ? (
        <EChartBox
          option={option}
          fill
          height={resolveChartHeight(heightTier, isModal)}
        />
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
      <div className="grid grid-cols-2 gap-1.5 overflow-hidden">
        {items.slice(0, 4).map((m, idx) => (
          <div
            key={idx}
            title={String(m.label || '')}
            className={`px-2 py-1.5 rounded-md border flex flex-col gap-0.5 ${
              idx === 0
                ? 'bg-teal-500/15 border-teal-500/40'
                : 'bg-muted/80 border-border'
            }`}
          >
            <span className="text-[9.5px] text-muted-foreground font-mono leading-snug break-words">
              {m.label}
            </span>
            <div className="flex items-baseline justify-between gap-1 mt-0.5 flex-wrap">
              <span
                className={`text-[12px] font-mono font-bold ${
                  idx === 0 ? 'text-teal-400' : 'text-foreground'
                }`}
              >
                {m.value}
              </span>
              {m.sub && (
                <span className="text-[8.5px] font-mono text-muted-foreground">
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
 * 11A. DeclarativeScientificToolView (LLM-Authored Task-Specific & File-Specific Interactive Scientific Tool)
 */
const DeclarativeScientificToolView: React.FC<
  ScientificWidgetProps & { spec: DeclarativeToolDTO }
> = (props) => {
  const { spec, domainTheme } = props;
  const palette = getPalette(domainTheme);
  const setTempGlobeOverlay = useDashboardStore((s) => s.setTempGlobeOverlay);
  const activeTaskId = useDashboardStore((s) => s.currentTaskId || 'task_1');
  const activeFile = useDashboardStore(
    (s) => s.byTaskId[taskModeKey(activeTaskId, s.layoutMode)]?.dataModel?.active_file
  );

  const [liveSpec, setLiveSpec] = useState<DeclarativeToolDTO>(spec);
  const [params, setParams] = useState<Record<string, any>>(() => {
    const init: Record<string, any> = {};
    for (const c of spec.controls || []) {
      init[c.id] = c.default ?? (c.control_type === 'toggle' ? true : c.min ?? 0);
    }
    return init;
  });
  const [running, setRunning] = useState(false);
  const [adapting, setAdapting] = useState(false);
  const [metrics, setMetrics] = useState<
    Array<{ label: string; value: string; accent?: string }>
  >([]);
  const [resultChart, setResultChart] = useState<any>(null);
  const [resultTable, setResultTable] = useState<{
    headers: string[];
    rows: string[][];
    title?: string;
  } | null>(null);
  const [overlayLegend, setOverlayLegend] = useState<{
    low_color: string;
    high_color: string;
    low_label: string;
    high_label: string;
    meaning: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const lastAdaptedFileRef = useRef<string>(spec.target_layer || '');

  // Automatically load or synthesize a file-specific Docker tool kernel when user clicks another GeoTIFF
  useEffect(() => {
    const nextFile = activeFile?.file_name;
    if (!nextFile || nextFile === lastAdaptedFileRef.current) return;
    lastAdaptedFileRef.current = nextFile;
    let cancelled = false;
    setAdapting(true);
    setErrorMsg(null);
    (async () => {
      try {
        const resp = await fetch(
          `/api/tasks/${encodeURIComponent(activeTaskId)}/adapt_tool_for_file`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              tool_spec: liveSpec,
              path: activeFile?.file_path || nextFile,
              band: 1,
            }),
          }
        );
        const res = await resp.json();
        if (!cancelled) {
          if (!resp.ok || !res?.ok) {
            setErrorMsg(res?.error || `Tool adaptation failed (HTTP ${resp.status})`);
          } else if (res.tool_spec) {
            const nextSpec: DeclarativeToolDTO = res.tool_spec;
            setLiveSpec(nextSpec);
            const nextParams: Record<string, any> = {};
            for (const c of nextSpec.controls || []) {
              nextParams[c.id] = c.default ?? (c.control_type === 'toggle' ? true : c.min ?? 0);
            }
            setParams(nextParams);
          }
        }
      } catch (err: any) {
        if (!cancelled) {
          setErrorMsg(err?.message || 'Failed to adapt tool for selected file');
        }
      } finally {
        if (!cancelled) setAdapting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeFile?.file_name, activeFile?.file_path, activeTaskId, liveSpec]);

  const runTool = useCallback(
    async (projectToGlobe: boolean) => {
      setRunning(true);
      setErrorMsg(null);
      try {
        const resp = await fetch(
          `/api/tasks/${encodeURIComponent(activeTaskId)}/run_scientific_tool`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              tool_spec: liveSpec,
              params,
              target_layer: activeFile?.file_name || liveSpec.target_layer,
              secondary_layer: liveSpec.secondary_layer,
              band: 1,
            }),
          }
        );
        const res = await resp.json();
        if (!resp.ok || res?.ok === false) {
          throw new Error(res?.error || `HTTP ${resp.status}`);
        }
        setMetrics(Array.isArray(res.metrics) ? res.metrics : []);
        setResultChart(res.result_chart || null);
        setResultTable(
          res.table && Array.isArray(res.table.headers) && Array.isArray(res.table.rows)
            ? res.table
            : null
        );
        setOverlayLegend(res.overlay?.legend || null);
        if (projectToGlobe && res.overlay) {
          setTempGlobeOverlay({
            taskId: activeTaskId,
            title: liveSpec.tool_title || props.title,
            subtitle: res.interpretation || '',
            pngUrl: res.overlay.png_url,
            bounds: res.overlay.bounds,
            coordinates: res.overlay.coordinates,
            transectLine: res.overlay.transect_line,
            hotspots: res.overlay.hotspots,
            legend: res.overlay.legend,
          });
        }
      } catch (err: any) {
        setErrorMsg(err?.message || 'Scientific tool execution failed');
      } finally {
        setRunning(false);
      }
    },
    [activeTaskId, liveSpec, params, activeFile?.file_name, props.title, setTempGlobeOverlay]
  );

  // Auto-run once on mount and whenever liveSpec changes (e.g. file switch)
  useEffect(() => {
    void runTool(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveSpec]);

  const miniChartOption = useMemo(() => {
    if (!resultChart || !Array.isArray(resultChart.labels) || resultChart.labels.length === 0) {
      return null;
    }
    const ctype = String(resultChart.type || 'bar').toLowerCase();
    const isLine = ctype === 'line' || ctype === 'area';
    const isScatter = ctype === 'scatter';
    const series: any[] = [
      {
        name: resultChart.y_label || 'Result',
        type: isScatter ? 'scatter' : isLine ? 'line' : 'bar',
        smooth: isLine,
        symbolSize: isScatter ? 5 : 4,
        data: resultChart.values,
        itemStyle: { color: palette.primary, borderRadius: isLine || isScatter ? 0 : [2, 2, 0, 0] },
        lineStyle: isLine ? { width: 2, color: palette.primary } : undefined,
        areaStyle: ctype === 'area' || ctype === 'line' ? { color: palette.primary, opacity: 0.14 } : undefined,
      },
    ];
    if (Array.isArray(resultChart.secondary_values) && resultChart.secondary_values.length === resultChart.labels.length) {
      series.push({
        name: resultChart.secondary_label || 'Secondary',
        type: 'line',
        smooth: true,
        symbolSize: 3,
        data: resultChart.secondary_values,
        itemStyle: { color: palette.secondary },
        lineStyle: { width: 1.5, color: palette.secondary },
      });
    }
    return {
      legend: { show: series.length > 1, top: 0 },
      tooltip: { trigger: isScatter ? 'item' : 'axis' },
      xAxis: {
        type: 'category',
        name: resultChart.x_label || '',
        data: resultChart.labels,
        axisLabel: { color: '#94a3b8', fontSize: 8.5, hideOverlap: true },
      },
      yAxis: {
        type: 'value',
        name: resultChart.y_label || '',
        splitNumber: 2,
        axisLabel: { color: '#94a3b8', fontSize: 8.5 },
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.1)' } },
      },
      series,
    };
  }, [resultChart, palette.primary, palette.secondary]);

  const darkSelectStyle: React.CSSProperties = {
    backgroundColor: 'var(--muted)',
    color: 'var(--foreground)',
    borderColor: 'var(--border)',
    colorScheme: 'dark',
  };

  const controls = (liveSpec.controls || []).slice(0, props.region === 'bottom_middle' ? 2 : 3);
  const allSelectPair =
    controls.length === 2 && controls.every((c) => c.control_type === 'select');

  return (
    <ScientificCardShell
      {...props}
      title={liveSpec.tool_title || props.title}
      subtitle={liveSpec.scientific_goal || props.subtitle}
      widgetType="ToolWorkbench"
      badgeText={adapting ? 'Synthesizing…' : activeFile?.file_name || liveSpec.target_layer || 'Docker Tool'}
    >
      <div className="flex-1 min-h-0 flex flex-col gap-1.5 text-[10px] overflow-y-auto no-scrollbar">
        {/* Dynamic Controls (Zero Hardcoded Op Branches) */}
        {allSelectPair ? (
          <div className="grid grid-cols-2 gap-1.5">
            {controls.map((ctrl) => (
              <select
                key={ctrl.id}
                value={String(params[ctrl.id] ?? ctrl.default ?? '')}
                onChange={(e) =>
                  setParams((prev) => ({ ...prev, [ctrl.id]: e.target.value }))
                }
                style={darkSelectStyle}
                className="w-full bg-muted border border-border rounded-md px-1.5 py-1 text-[9px] text-foreground font-mono"
              >
                {(ctrl.options || []).map((opt) => (
                  <option key={opt.value} value={opt.value} style={darkSelectStyle}>
                    {ctrl.label}: {opt.label}
                  </option>
                ))}
              </select>
            ))}
          </div>
        ) : (
          controls.map((ctrl) => (
            <div key={ctrl.id} className="w-full">
              {ctrl.control_type === 'slider' && (
                <div className="w-full flex items-center gap-2 px-2 py-1 rounded-md bg-muted/80 border border-border">
                  <span className="text-[9px] font-mono text-muted-foreground shrink-0 truncate max-w-[105px]">
                    {ctrl.label}
                  </span>
                  <input
                    type="range"
                    min={ctrl.min ?? 0}
                    max={ctrl.max ?? 100}
                    step={ctrl.step ?? 1}
                    value={Number(params[ctrl.id] ?? ctrl.default ?? 0)}
                    onChange={(e) =>
                      setParams((prev) => ({ ...prev, [ctrl.id]: Number(e.target.value) }))
                    }
                    style={{ accentColor: palette.primary }}
                    className="flex-1 min-w-0 h-1.5 cursor-pointer"
                  />
                  <span className={`font-mono text-[9px] shrink-0 ${palette.accentText}`}>
                    {Number(params[ctrl.id] ?? ctrl.default ?? 0)}
                    {ctrl.unit ? ` ${ctrl.unit}` : ''}
                  </span>
                </div>
              )}
              {ctrl.control_type === 'select' && (
                <select
                  value={String(params[ctrl.id] ?? ctrl.default ?? '')}
                  onChange={(e) =>
                    setParams((prev) => ({ ...prev, [ctrl.id]: e.target.value }))
                  }
                  style={darkSelectStyle}
                  className="w-full bg-muted border border-border rounded-md px-2 py-1 text-[9.5px] text-foreground font-mono"
                >
                  {(ctrl.options || []).map((opt) => (
                    <option key={opt.value} value={opt.value} style={darkSelectStyle}>
                      {ctrl.label}: {opt.label}
                    </option>
                  ))}
                </select>
              )}
              {ctrl.control_type === 'toggle' && (
                <label className="flex items-center justify-between gap-2 px-2 py-1 rounded-md bg-muted/80 border border-border cursor-pointer">
                  <span className="text-[9px] font-mono text-muted-foreground">{ctrl.label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(params[ctrl.id] ?? ctrl.default)}
                    onChange={(e) =>
                      setParams((prev) => ({ ...prev, [ctrl.id]: e.target.checked }))
                    }
                    style={{ accentColor: palette.primary }}
                    className="cursor-pointer"
                  />
                </label>
              )}
            </div>
          ))
        )}

        {/* Live Domain-Specific Quantitative Metrics (Clean 2x2 for 4 metrics, 3-col for 3, 2-col for 2) */}
        {metrics.length > 0 && (
          <div
            className="grid gap-1"
            style={{
              gridTemplateColumns: `repeat(${
                metrics.length === 4 ? 2 : Math.min(3, metrics.length)
              }, minmax(0, 1fr))`,
            }}
          >
            {metrics.slice(0, 4).map((m, idx) => (
              <div
                key={idx}
                className={`px-2 py-1 rounded border flex flex-col gap-0.5 ${
                  idx === 0 ? `${palette.accentBg} ${palette.accentBorder}` : 'bg-muted/80 border-border'
                }`}
              >
                <span className="text-[8px] font-mono text-muted-foreground leading-tight truncate">
                  {m.label}
                </span>
                <span
                  className={`text-[10px] font-mono font-bold truncate ${
                    idx === 0 ? palette.accentText : m.accent || 'text-foreground'
                  }`}
                >
                  {m.value}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Live Result Chart */}
        {miniChartOption && props.region !== 'bottom_middle' && (
          <div className="w-full h-[90px] rounded bg-muted/40 border border-border/60 px-1 py-0.5">
            <EChartBox option={miniChartOption} height={84} />
          </div>
        )}

        {/* Optional Compact Scientific Breakdown Table */}
        {resultTable && props.region !== 'bottom_middle' && (
          <div className="w-full rounded bg-muted/40 border border-border/60 overflow-x-auto no-scrollbar">
            <table className="w-full text-[8.5px] font-mono border-collapse">
              <thead>
                <tr className="border-b border-border/70 text-muted-foreground">
                  {resultTable.headers.map((h, i) => (
                    <th key={i} className="text-left px-1.5 py-0.5 font-semibold truncate max-w-[90px]">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {resultTable.rows.slice(0, 5).map((row, rIdx) => (
                  <tr key={rIdx} className="border-b border-border/30 last:border-b-0 text-foreground">
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="px-1.5 py-0.5 truncate max-w-[90px]">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Highlight Color Legend — Shown Whenever the Tool Emits a 3D Globe Overlay */}
        {overlayLegend && (
          <div className="px-2 py-1 rounded bg-muted/60 border border-border/70 flex flex-col gap-0.5">
            <div className="flex items-center justify-between gap-1.5 text-[8.5px] font-mono text-muted-foreground">
              <span className="truncate">{overlayLegend.low_label}</span>
              <span
                className="flex-1 h-1.5 rounded-full"
                style={{
                  background: `linear-gradient(90deg, ${overlayLegend.low_color}, ${overlayLegend.high_color})`,
                }}
              />
              <span className="truncate">{overlayLegend.high_label}</span>
            </div>
            {props.region !== 'bottom_middle' && (
              <div className="text-[8.5px] text-muted-foreground leading-tight truncate" title={overlayLegend.meaning}>
                {overlayLegend.meaning}
              </div>
            )}
          </div>
        )}

        {/* Run Scientific Analysis Button */}
        <button
          type="button"
          disabled={running || adapting}
          onClick={() => void runTool(true)}
          className={`w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-md text-[10px] font-medium ${palette.accentBg} border ${palette.accentBorder} ${palette.accentText} hover:brightness-110 transition-all disabled:opacity-50`}
        >
          <Play className="w-3 h-3 shrink-0" />
          <span className="truncate">
            {adapting
              ? 'Synthesizing file tool…'
              : running
              ? 'Running in Docker…'
              : liveSpec.action_label || 'Run Scientific Analysis'}
          </span>
        </button>

        {errorMsg && (
          <div className="text-[9px] text-rose-400 font-mono break-words">{errorMsg}</div>
        )}
      </div>
    </ScientificCardShell>
  );
};

/**
 * 11. ToolWorkbenchView (Routes to DeclarativeScientificToolView when LLM authored a declarative_tool)
 */
export const ToolWorkbenchView: React.FC<ScientificWidgetProps> = (props) => {
  const cfg = props.toolConfig;
  const spec: DeclarativeToolDTO = cfg?.declarative_tool || {
    tool_title: props.title || cfg?.parameter_label || 'Scientific Raster Analyzer',
    scientific_goal: props.subtitle || 'Analyze physical zones and measure area & volume on the active layer.',
    pipeline_op:
      cfg?.tool_mode === 'transect_profile'
        ? 'line_transect'
        : cfg?.tool_mode === 'layer_diff'
        ? 'class_transition'
        : 'range_filter',
    target_layer: cfg?.target_layer || '',
    secondary_layer: cfg?.compare_layer || '',
    unit: cfg?.unit || '',
    controls:
      cfg?.tool_mode === 'transect_profile'
        ? [
            {
              id: 'direction',
              label: 'Orientation',
              control_type: 'select',
              default: cfg?.transect_direction || 'sw_ne',
              options: [
                { label: 'SW -> NE', value: 'sw_ne' },
                { label: 'NW -> SE', value: 'nw_se' },
                { label: 'W -> E', value: 'w_e' },
                { label: 'S -> N', value: 's_n' },
              ],
            },
          ]
        : [
            {
              id: 'min_val',
              label: cfg?.parameter_label || 'Threshold Cutoff',
              control_type: 'slider',
              min: cfg?.threshold_min ?? 0,
              max: cfg?.threshold_max ?? 100,
              step: cfg?.threshold_step ?? 1,
              default: cfg?.threshold_default ?? 50,
              unit: cfg?.unit || '',
            },
          ],
    action_label: cfg?.button_label || 'Run Scientific Analysis',
  };
  return <DeclarativeScientificToolView {...props} spec={spec} />;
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
        className="relative w-[min(92vw,960px)] h-[min(82vh,640px)] bg-card border border-border rounded-lg shadow-2xl overflow-hidden"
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
