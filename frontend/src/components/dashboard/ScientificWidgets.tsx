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
  if (typeof allocatedHeightPx === 'number' && allocatedHeightPx >= 175) {
    // Subtract header (~54px) + footer (~36px) + padding (20px) = 110px
    return Math.max(95, Math.min(260, allocatedHeightPx - 110));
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
  colSpan = 2,
  rowSpan,
  heightTier = 'md',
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

  const isTool = widgetType === 'ToolWorkbench';
  const cardH = isModal ? 560 : measuredH || initialBudgetH;
  const extraControlsH = widgetType === 'TemporalAnimationPlayer' ? 32 : 0;
  const effectiveH = cardH - extraControlsH;

  // Keep consistent internal structure across all cards on the screen (1-line header + 1-line subtitle + body + 1-line footer)
  const showSubtitleRow = Boolean(dynamicSubtitle) && (isModal || isTool || effectiveH >= 170);
  const showBottomFooter = Boolean(takeaway) && !isTool && (isModal || effectiveH >= 175);
  const singleLineFooter = !isModal;

  const tierGrow = heightTier === 'lg' ? 1.85 : heightTier === 'sm' ? 1 : 1.35;
  const flexWeight =
    typeof rowSpan === 'number' && rowSpan > 0
      ? rowSpan * 100
      : typeof allocatedHeightPx === 'number' && allocatedHeightPx > 120
      ? allocatedHeightPx
      : Math.round(tierGrow * 200);
  const cardStyle: React.CSSProperties = isModal
    ? {}
    : {
        ...spanStyle,
        ...(region !== 'bottom_middle'
          ? { flexGrow: flexWeight, flexBasis: 0 }
          : {}),
      };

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
        className={`group relative flex flex-col gap-1.5 flex-1 min-h-0 h-full bg-card border ${
          isTool ? 'border-teal-500/45' : 'border-border'
        } rounded-lg shadow-2xl transition-colors overflow-hidden ${
          isModal ? 'p-5 w-full h-full' : 'p-2.5'
        }`}
      >
        {/* Header — strictly single-line on dashboard cards so badges NEVER wrap and steal chart height */}
        <div className="flex items-center justify-between gap-1.5 shrink-0">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-1.5 min-w-0 flex-nowrap">
              <h4
                title={
                  !showSubtitleRow && dynamicSubtitle
                    ? `${dynamicTitle} — ${dynamicSubtitle}`
                    : dynamicTitle
                }
                className="font-semibold text-[11px] text-foreground leading-snug truncate min-w-0"
              >
                {dynamicTitle}
              </h4>
              {isModal ? (
                <>
                  {isTool && (
                    <span className="font-mono text-[8.5px] text-amber-300 bg-amber-500/15 border border-amber-500/35 px-1.5 py-0.5 rounded-md shrink-0">
                      3D Globe Tool
                    </span>
                  )}
                  {scope === 'active_file' && !isTool && (
                    <span className="font-mono text-[8.5px] text-teal-400 bg-teal-500/15 border border-teal-500/40 px-1.5 py-0.5 rounded-md shrink-0">
                      Active Layer
                    </span>
                  )}
                  {badgeText && (
                    <span className="font-mono text-[8.5px] text-sky-400 bg-sky-400/15 px-1.5 py-0.5 rounded-md shrink-0">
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
                className={`font-mono text-[9px] text-muted-foreground leading-tight break-words ${
                  isModal || isTool ? '' : 'line-clamp-1'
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
            {!isModal && !isTool && (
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

        {/* Body — flex-1 min-h-0 overflow-hidden so content is constructed at exact remaining height */}
        <div
          className={`flex flex-col flex-1 min-h-0 overflow-hidden ${
            isTool ? 'justify-between' : 'justify-start'
          }`}
        >
          {children}
        </div>

        {/* Plain-English Layman Interpretation Footer (constructed only when vertical budget allows) */}
        {showBottomFooter && (
          <div
            title={takeaway}
            className="pt-1 border-t border-border/70 flex items-start gap-1.5 text-[9.5px] text-muted-foreground leading-tight shrink-0"
          >
            <Info className="w-3 h-3 text-sky-400 shrink-0 mt-0.5" />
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
          fill={!isModal}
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

  const chartH = isModal ? 320 : 125;
  const maxCats = isModal
    ? 10
    : Math.max(3, Math.min(6, Math.floor(((props.allocatedHeightPx ?? 224) - 52) / 30)));

  return (
    <ScientificCardShell
      {...props}
      widgetType="DonutBreakdown"
      badgeText={items.length ? `${items.length} categories` : undefined}
    >
      {items.length > 0 ? (
        <div className="flex items-stretch gap-2.5 w-full flex-1 h-full min-h-0">
          <div className="w-[42%] max-w-[145px] min-w-[104px] h-full shrink-0 flex items-center justify-center">
            <EChartBox option={option} fill={!isModal} height={chartH} className="w-full h-full" />
          </div>
          <div className="flex-1 min-w-0 h-full flex flex-col justify-evenly gap-1 overflow-hidden">
            {items.slice(0, maxCats).map((it, idx) => {
              const color =
                it.color || palette.seriesColors[idx % palette.seriesColors.length];
              const val = Number(it.value ?? it.pct ?? 0);
              const unit = compactUnitStr(it.unit || '%');
              return (
                <div
                  key={it.id || idx}
                  title={`${it.label || it.name}: ${val.toFixed(1)} ${unit}`}
                  className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-md bg-muted/80 border border-border text-[9.5px]"
                >
                  <div className="flex items-center gap-1.5 text-foreground min-w-0 flex-1">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: color }}
                    />
                    <span className="font-mono text-[9px] leading-tight truncate">
                      {it.label || it.name}
                    </span>
                  </div>
                  <span className="font-mono text-[9px] text-sky-400 shrink-0">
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
 * 2B. RankedBarChartView (Horizontal Ranked Progress Bars — Distinct Alternative to DonutBreakdown)
 */
export const RankedBarChartView: React.FC<ScientificWidgetProps> = (props) => {
  const { data, domainTheme, isModal } = props;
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
        <div className="flex-1 min-h-0 h-full flex flex-col justify-evenly gap-1.5 py-0.5">
          {items.slice(0, isModal ? 12 : Math.max(3, Math.min(6, Math.floor(((props.allocatedHeightPx ?? 224) - 65) / 38)))).map((it, idx) => {
            const val = Number(it.value ?? it.pct ?? 0);
            const unit = it.unit || '%';
            const widthPct = Math.min(100, Math.max(4, (Math.abs(val) / maxVal) * 100));
            const color =
              it.color || palette.seriesColors[idx % palette.seriesColors.length];
            return (
              <div
                key={it.id || idx}
                className="flex-1 max-h-[56px] px-2.5 py-1.5 rounded-md bg-muted/80 border border-border flex flex-col justify-center gap-1"
              >
                <div className="flex items-start justify-between gap-2 text-[10px]">
                  <span
                    title={String(it.label || it.name || '')}
                    className="font-mono text-foreground leading-snug break-words"
                  >
                    {it.label || it.name}
                  </span>
                  <span className="font-mono text-sky-400 shrink-0">
                    {val.toFixed(1)} {unit}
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
          right: '36%',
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
            fontSize: 9,
            overflow: 'truncate',
            ellipsis: '…',
            width: 128,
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
        <EChartBox option={option} fill={!isModal} height={dynamicHeight} />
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
        <EChartBox option={option} fill={!isModal} height={dynamicH} />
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
        <EChartBox
          option={option}
          fill={!isModal}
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
        <EChartBox
          option={option}
          fill={!isModal}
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
            fill={!props.isModal}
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
        data: categories,
        axisLabel: {
          color: '#94a3b8',
          fontSize: 9,
          interval: 0,
          width: 112,
          overflow: 'truncate',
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
          fill={!isModal}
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
          radius: ['16%', '78%'],
          center: ['50%', '51%'],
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
        <EChartBox
          option={option}
          fill={!isModal}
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
          fill={!isModal}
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
      <div className="grid grid-cols-2 gap-1.5 flex-1 min-h-0 h-full items-stretch">
        {items.slice(0, 4).map((m, idx) => (
          <div
            key={idx}
            title={String(m.label || '')}
            className={`px-2.5 py-2 rounded-md border flex flex-col justify-between ${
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
 * 11. ToolWorkbenchView (Interactive 3D Globe Manipulator — Synchronized with Active Selected Output File, Zero Redundant Mini-Charts)
 */
export const ToolWorkbenchView: React.FC<ScientificWidgetProps> = (props) => {
  const { toolConfig } = props;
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

  // Strict task-specific mode authored by the LLM planner
  const mode: ToolConfigDTO['tool_mode'] = toolConfig?.tool_mode || 'threshold_mask';

  const [targetLayer, setTargetLayer] = useState<string>(
    activeFile?.file_name ||
      toolConfig?.target_layer ||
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
  const [resultMetrics, setResultMetrics] = useState<
    Array<{ label: string; value: string; accent?: string }>
  >([]);
  const [resultInterpretation, setResultInterpretation] = useState<string | null>(
    null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Resolve live min/max/step/unit for the selected targetLayer so switching files updates slider ranges!
  const targetLayerMeta = useMemo(() => {
    const match = siblingRasters.find((s) => s.file_name === targetLayer);
    if (match) return match;
    if (activeFile?.file_name === targetLayer) return activeFile;
    return null;
  }, [siblingRasters, activeFile, targetLayer]);

  const dynMin = useMemo(() => {
    const v = targetLayerMeta?.p02 ?? targetLayerMeta?.p2 ?? targetLayerMeta?.min ?? toolConfig?.threshold_min ?? 0;
    return Number(Number(v).toFixed(4));
  }, [targetLayerMeta, toolConfig?.threshold_min]);

  const dynMax = useMemo(() => {
    const v = targetLayerMeta?.p98 ?? targetLayerMeta?.max ?? toolConfig?.threshold_max ?? 100;
    const num = Number(Number(v).toFixed(4));
    return num > dynMin ? num : dynMin + 1;
  }, [targetLayerMeta, toolConfig?.threshold_max, dynMin]);

  const dynStep = useMemo(() => {
    const span = dynMax - dynMin;
    if (span <= 0) return 0.01;
    if (span < 2) return Number((span / 100).toFixed(4));
    if (span < 20) return Number((span / 100).toFixed(2));
    return Math.max(1, Math.round(span / 100));
  }, [dynMin, dynMax]);

  const dynUnit = useMemo(() => {
    return String(targetLayerMeta?.unit ?? activeFile?.unit ?? toolConfig?.unit ?? '');
  }, [targetLayerMeta, activeFile?.unit, toolConfig?.unit]);

  // Automatically sync tool's targetLayer and thresholdVal when the user clicks a different GeoTIFF file in Analysis Overlays!
  useEffect(() => {
    if (!activeFile?.file_name) return;
    const isContOnly =
      mode === 'threshold_mask' ||
      mode === 'hotspot_gi' ||
      mode === 'spatial_autocorr_lisa' ||
      mode === 'transect_profile' ||
      mode === 'zonal_stats';
    if (!isContOnly || !activeFile.is_categorical || contRasters.length === 0) {
      setTargetLayer(activeFile.file_name);
    }
    if (siblingRasters.length > 1) {
      const other =
        siblingRasters.find((s) => s.file_name !== activeFile.file_name) ||
        siblingRasters[siblingRasters.length - 1];
      if (other?.file_name && compareLayer === activeFile.file_name) {
        setCompareLayer(other.file_name);
      }
    }
  }, [activeFile?.file_name, activeFile?.is_categorical, mode, contRasters.length, siblingRasters, compareLayer]);

  // Reset thresholdVal to the newly selected targetLayer's median when targetLayer changes
  useEffect(() => {
    if (!targetLayerMeta) return;
    const med =
      targetLayerMeta.median ??
      ((dynMin + dynMax) / 2);
    const clamped = Math.min(dynMax, Math.max(dynMin, Number(Number(med).toFixed(3))));
    setThresholdVal(clamped);
  }, [targetLayer, targetLayerMeta, dynMin, dynMax]);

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

  const executeTool = useCallback(
    async (projectToGlobe: boolean = true) => {
      if (!targetLayer) return;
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
          const metrics: Array<{ label: string; value: string; accent?: string }> = [
            { label: 'Matched Area', value: `${km2} km²`, accent: 'text-teal-400' },
            { label: 'Scene Share', value: `${pct}%`, accent: 'text-sky-400' },
          ];
          if (typeof fJson.volume_m3 === 'number' && fJson.volume_m3 > 0) {
            metrics.push({
              label: 'Est. Volume',
              value: `${(fJson.volume_m3 / 1e6).toFixed(2)}M m³`,
              accent: 'text-amber-300',
            });
          } else if (fJson.mean !== undefined) {
            metrics.push({
              label: 'Zone Mean',
              value: `${Number(fJson.mean).toFixed(2)} ${toolConfig?.unit || ''}`,
            });
          }
          setResultMetrics(metrics);
          if (fJson.interpretation) {
            setResultInterpretation(fJson.interpretation);
          }

          const bbox = bJson?.bbox || bJson?.bounds;
          if (projectToGlobe && bbox) {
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
          const totalHa = spots
            .reduce((acc, s) => acc + Number(s.value ?? 0), 0)
            .toFixed(1);
          const peakVal = spots.length
            ? Math.max(...spots.map((s) => Number(s.peak ?? 0))).toFixed(2)
            : '—';
          setResultMetrics([
            { label: `Clusters ≥ p${percentileVal}`, value: `${spots.length}`, accent: 'text-rose-400' },
            { label: 'Hotspot Area', value: `${totalHa} ha`, accent: 'text-sky-400' },
            { label: 'Peak Value', value: `${peakVal}` },
          ]);
          if (projectToGlobe && spots.length > 0) {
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
          setResultMetrics([
            { label: "Moran's I", value: `${lJson.global_morans_i}`, accent: 'text-teal-400' },
            { label: 'Hotspots (HH)', value: `${lJson.hh_pct}%`, accent: 'text-rose-400' },
            { label: 'Coldspots (LL)', value: `${lJson.ll_pct}%`, accent: 'text-sky-400' },
          ]);
          if (projectToGlobe && clusters.length > 0) {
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

          setResultMetrics([
            { label: 'Transect Span', value: `${pJson.distance_km} km`, accent: 'text-amber-300' },
            { label: 'Min → Max', value: `${pJson.min} → ${pJson.max}`, accent: 'text-sky-400' },
            { label: 'Mean Along Line', value: `${pJson.mean} ${pJson.unit || ''}` },
          ]);
          if (projectToGlobe) {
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
          const [dResp, bResp] = await Promise.all([
            fetch(
              `/api/raster/diff_stats?path_a=${encodeURIComponent(
                fullTargetPath
              )}&path_b=${encodeURIComponent(fullComparePath)}`
            ),
            fetch(`/api/raster/bounds?path=${encodeURIComponent(fullComparePath)}`),
          ]);
          const dJson = await dResp.json();
          const bJson = await bResp.json();
          if (!dJson?.ok) throw new Error(dJson?.error || 'Layer difference failed');

          setResultMetrics([
            { label: 'Area Changed', value: `${dJson.disagreement_pct}%`, accent: 'text-amber-300' },
            { label: 'Gain Area', value: `+${dJson.gain_ha} ha`, accent: 'text-teal-400' },
            { label: 'Loss Area', value: `-${dJson.loss_ha} ha`, accent: 'text-rose-400' },
          ]);
          const bbox = bJson?.bbox || bJson?.bounds;
          if (projectToGlobe && bbox) {
            setTempGlobeOverlay({
              taskId: activeTaskId,
              title: `Diff: ${targetLayer} → ${compareLayer}`,
              subtitle: `Changed ${dJson.disagreement_pct}%`,
              pngUrl: `/api/raster/png?path=${encodeURIComponent(fullComparePath)}&cmap=coolwarm`,
              bounds: bbox,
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
          setResultMetrics(
            items.slice(0, 3).map((it: any, idx: number) => ({
              label: String(it.label || `Zone ${idx + 1}`),
              value: `${Number(it.value ?? 0).toFixed(2)} ${it.unit || ''}`.trim(),
              accent: idx === 0 ? 'text-teal-400' : 'text-sky-400',
            }))
          );
          if (projectToGlobe && rJson.png && rJson.bbox) {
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
          const worst = rows.reduce(
            (acc, r) => (Math.abs(r.z_score ?? 0) > Math.abs(acc?.z_score ?? 0) ? r : acc),
            rows[0]
          );
          setResultMetrics([
            {
              label: 'Change Velocity',
              value: `${tJson.rate_per_year >= 0 ? '+' : ''}${tJson.rate_per_year} ${tJson.unit}/yr`,
              accent: 'text-teal-400',
            },
            {
              label: 'Peak Anomaly Date',
              value: worst ? `${worst.date} (${worst.z_score}σ)` : 'None',
              accent: 'text-rose-400',
            },
            {
              label: 'Shock Snapshots',
              value: `${shocks.length} / ${rows.length}`,
              accent: 'text-sky-400',
            },
          ]);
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
          setResultMetrics([
            { label: 'Formula Status', value: 'Projected on Globe', accent: 'text-teal-400' },
            { label: 'Target Layer', value: targetLayer, accent: 'text-sky-400' },
          ]);
          if (rJson.summary) setResultInterpretation(rJson.summary);
          if (projectToGlobe && rJson.png && rJson.bbox) {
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
          setResultMetrics(
            layers.slice(0, 3).map((l: any, idx: number) => ({
              label: String(l.title || l.file),
              value: `${l.value} ${l.unit || ''}`.trim(),
              accent: idx === 0 ? 'text-teal-400' : 'text-sky-400',
            }))
          );
          if (projectToGlobe && layers.length > 0) {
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
    },
    [
      targetLayer,
      compareLayer,
      mode,
      thresholdVal,
      percentileVal,
      alphaVal,
      transectDir,
      probePreset,
      expression,
      activeTaskId,
      resolveFullPath,
      toolConfig?.unit,
      setTempGlobeOverlay,
    ]
  );

  // Auto-run initial scientific telemetry readout when targetLayer changes
  useEffect(() => {
    if (!targetLayer) return;
    void executeTool(false);
  }, [targetLayer, executeTool]);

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
      badgeText={targetLayer || toolConfig?.parameter_label || mode.replace(/_/g, ' ')}
    >
      <div className="flex-1 min-h-0 h-full flex flex-col justify-between gap-1.5 text-[10.5px]">
        {/* Task-Specific Interactive Globe Controls */}
        {mode === 'threshold_mask' && (
          <div className="flex flex-col gap-1">
            <select
              value={targetLayer}
              onChange={(e) => setTargetLayer(e.target.value)}
              style={darkSelectStyle}
              className="w-full bg-muted border border-border rounded-md px-2 py-1 text-[10px] text-foreground font-mono"
            >
              {(contRasters.length ? contRasters : siblingRasters).map((s: any) => (
                <option key={s.file_name} value={s.file_name} style={darkSelectStyle}>
                  Active Output: {s.file_name}
                </option>
              ))}
            </select>
            <div className="w-full flex items-center gap-2 px-2 py-1 rounded-md bg-muted/80 border border-border">
              <span className="text-[9px] font-mono text-muted-foreground shrink-0">
                Cutoff ≥
              </span>
              <input
                type="range"
                min={dynMin}
                max={dynMax}
                step={dynStep}
                value={thresholdVal}
                onChange={(e) => setThresholdVal(Number(e.target.value))}
                className="flex-1 accent-teal-500 h-1.5 cursor-pointer"
              />
              <span className="font-mono text-[9.5px] text-sky-400 shrink-0">
                {thresholdVal} {dynUnit}
              </span>
            </div>
          </div>
        )}

        {mode === 'layer_diff' && (
          <div className="flex flex-col gap-1">
            <select
              value={targetLayer}
              onChange={(e) => setTargetLayer(e.target.value)}
              style={darkSelectStyle}
              className="w-full bg-muted border border-border rounded-md px-2 py-1 text-[10px] text-foreground font-mono"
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
              className="w-full bg-muted border border-border rounded-md px-2 py-1 text-[10px] text-foreground font-mono"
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
          <div className="flex flex-col gap-1">
            <select
              value={targetLayer}
              onChange={(e) => setTargetLayer(e.target.value)}
              style={darkSelectStyle}
              className="w-full bg-muted border border-border rounded-md px-2 py-1 text-[10px] text-foreground font-mono"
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
              className="w-full bg-muted border border-border rounded-md px-2 py-1 text-[10px] text-foreground font-mono"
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
          <div className="flex flex-col gap-1">
            <select
              value={targetLayer}
              onChange={(e) => setTargetLayer(e.target.value)}
              style={darkSelectStyle}
              className="w-full bg-muted border border-border rounded-md px-2 py-1 text-[10px] text-foreground font-mono"
            >
              {(contRasters.length ? contRasters : siblingRasters).map((s: any) => (
                <option key={s.file_name} value={s.file_name} style={darkSelectStyle}>
                  Active Output: {s.file_name}
                </option>
              ))}
            </select>
            <div className="w-full flex items-center gap-2 px-2 py-1 rounded-md bg-muted/80 border border-border">
              <span className="text-[9px] font-mono text-muted-foreground shrink-0">
                Hotspot Tail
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
              <span className="font-mono text-[9.5px] text-sky-400 shrink-0">
                Top p{percentileVal}
              </span>
            </div>
          </div>
        )}

        {mode === 'spatial_autocorr_lisa' && (
          <div className="flex flex-col gap-1">
            <select
              value={targetLayer}
              onChange={(e) => setTargetLayer(e.target.value)}
              style={darkSelectStyle}
              className="w-full bg-muted border border-border rounded-md px-2 py-1 text-[10px] text-foreground font-mono"
            >
              {(contRasters.length ? contRasters : siblingRasters).map((s: any) => (
                <option key={s.file_name} value={s.file_name} style={darkSelectStyle}>
                  Layer: {s.file_name}
                </option>
              ))}
            </select>
            <select
              value={alphaVal}
              onChange={(e) => setAlphaVal(Number(e.target.value))}
              style={darkSelectStyle}
              className="w-full bg-muted border border-border rounded-md px-2 py-1 text-[10px] text-foreground font-mono"
            >
              <option value={0.05} style={darkSelectStyle}>
                Significance: p ≤ 0.05 (95% Confidence)
              </option>
              <option value={0.01} style={darkSelectStyle}>
                Significance: p ≤ 0.01 (99% Confidence)
              </option>
            </select>
          </div>
        )}

        {mode === 'transect_profile' && (
          <div className="flex flex-col gap-1">
            <select
              value={targetLayer}
              onChange={(e) => setTargetLayer(e.target.value)}
              style={darkSelectStyle}
              className="w-full bg-muted border border-border rounded-md px-2 py-1 text-[10px] text-foreground font-mono"
            >
              {(contRasters.length ? contRasters : siblingRasters).map((s: any) => (
                <option key={s.file_name} value={s.file_name} style={darkSelectStyle}>
                  Layer: {s.file_name}
                </option>
              ))}
            </select>
            <select
              value={transectDir}
              onChange={(e) => setTransectDir(e.target.value as any)}
              style={darkSelectStyle}
              className="w-full bg-muted border border-border rounded-md px-2 py-1 text-[10px] text-foreground font-mono"
            >
              <option value="sw_ne" style={darkSelectStyle}>
                Orientation: SW → NE Transect
              </option>
              <option value="nw_se" style={darkSelectStyle}>
                Orientation: NW → SE Transect
              </option>
              <option value="w_e" style={darkSelectStyle}>
                Orientation: West → East Line
              </option>
              <option value="s_n" style={darkSelectStyle}>
                Orientation: South → North Line
              </option>
            </select>
          </div>
        )}

        {mode === 'band_math' && (
          <div className="flex flex-col gap-1">
            <select
              value={targetLayer}
              onChange={(e) => setTargetLayer(e.target.value)}
              style={darkSelectStyle}
              className="w-full bg-muted border border-border rounded-md px-2 py-1 text-[10px] text-foreground font-mono"
            >
              {siblingRasters.map((s: any) => (
                <option key={s.file_name} value={s.file_name} style={darkSelectStyle}>
                  Active Output: {s.file_name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={expression}
              onChange={(e) => setExpression(e.target.value)}
              placeholder="e.g. layer > 25"
              style={darkSelectStyle}
              className="w-full bg-muted border border-border rounded-md px-2 py-1 text-[10px] text-foreground font-mono"
            />
          </div>
        )}

        {mode === 'pixel_probe' && (
          <select
            value={probePreset}
            onChange={(e) => setProbePreset(e.target.value as any)}
            style={darkSelectStyle}
            className="w-full bg-muted border border-border rounded-md px-2 py-1 text-[10px] text-foreground font-mono"
          >
            <option value="center" style={darkSelectStyle}>
              Probe Location: Scene Centroid (50%, 50%)
            </option>
            <option value="nw" style={darkSelectStyle}>
              Probe Location: Northwest Sector (28%, 72%)
            </option>
            <option value="ne" style={darkSelectStyle}>
              Probe Location: Northeast Sector (72%, 72%)
            </option>
            <option value="sw" style={darkSelectStyle}>
              Probe Location: Southwest Sector (28%, 28%)
            </option>
            <option value="se" style={darkSelectStyle}>
              Probe Location: Southeast Sector (72%, 28%)
            </option>
          </select>
        )}

        {/* Live Quantitative Telemetry Readout Pills (No Redundant Embedded Chart!) */}
        {resultMetrics.length > 0 && (
          <div className="grid grid-cols-3 gap-1.5 flex-1 min-h-0 items-stretch">
            {resultMetrics.map((m, idx) => (
              <div
                key={idx}
                className="px-2 py-1.5 rounded bg-muted/80 border border-border flex flex-col justify-center gap-0.5"
              >
                <span className="text-[8.5px] font-mono text-muted-foreground leading-tight truncate">
                  {m.label}
                </span>
                <span
                  className={`text-[10.5px] font-mono font-bold truncate ${
                    m.accent || 'text-foreground'
                  }`}
                >
                  {m.value}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Project / Highlight on 3D Globe Action Button */}
        <button
          type="button"
          disabled={running}
          onClick={() => void executeTool(true)}
          className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-md text-[10px] font-medium bg-teal-500/15 border border-teal-500/40 text-teal-400 hover:border-sky-400/50 transition-colors disabled:opacity-50"
        >
          <Play className="w-3 h-3 shrink-0" />
          <span>
            {running
              ? 'Projecting on 3D Globe…'
              : toolConfig?.button_label || 'Highlight on 3D Globe'}
          </span>
        </button>

        {resultInterpretation && (
          <div className="text-[9px] text-muted-foreground leading-tight line-clamp-1">
            {resultInterpretation}
          </div>
        )}

        {errorMsg && (
          <div className="text-[9px] font-mono text-red-400 bg-red-500/10 border border-red-500/30 rounded px-2 py-0.5 truncate">
            {errorMsg}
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
