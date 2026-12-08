import React from 'react';
import { Info, Maximize2 } from 'lucide-react';
import { DomainTheme, useDashboardStore } from '@/stores/useDashboardStore';
import { getPalette } from '../ScientificWidgets';
import { BentoWidgetProps, resolveBentoDensity } from './types';

interface BentoCardProps {
  widgetType: string;
  widgetProps: BentoWidgetProps;
  badgeText?: string;
  expandable?: boolean;
  children: React.ReactNode;
}

/**
 * Unified dark cockpit card shell shared by all 100 Bento widgets.
 * Uses opaque `bg-card` / `bg-muted` surfaces (zero CSS-variable opacity modifiers)
 * and `pointer-events-auto` so placed cards capture interaction while open grid slots stay click-through.
 */
export const BentoCard: React.FC<BentoCardProps> = ({
  widgetType,
  widgetProps,
  badgeText,
  expandable = false,
  children,
}) => {
  const {
    title,
    subtitle,
    domainTheme = 'hydrology_cyan',
    scope,
    data,
    cellW,
    cellH,
    allocatedWidthPx,
    allocatedHeightPx,
    isModal,
  } = widgetProps;

  const setExpandedWidget = useDashboardStore((s) => s.setExpandedWidget);
  const palette = getPalette(domainTheme as DomainTheme);
  const density = resolveBentoDensity(cellW, cellH, allocatedWidthPx, allocatedHeightPx, isModal);
  const isMicro = density === 'micro';
  const isCompact = density === 'compact';

  const cellArea = Math.max(1, Number(cellW || 2)) * Math.max(1, Number(cellH || 2));
  const canExpand = !isModal && expandable && !isMicro && cellArea >= 4;
  const takeaway = String(
    data?.interpretation ||
      data?.distribution?.interpretation ||
      data?.primary_chart_data?.interpretation ||
      ''
  ).trim();

  return (
    <div
      className={`pointer-events-auto relative w-full h-full min-w-0 min-h-0 flex flex-col rounded-xl bg-card border border-border shadow-xl overflow-hidden ${
        isMicro ? 'p-2 gap-1' : isCompact ? 'p-2 gap-1' : 'p-2.5 gap-1.5'
      }`}
    >
      {/* Header row */}
      <div className="flex items-start justify-between gap-1.5 shrink-0 min-w-0">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: palette.primary }}
            />
            <h4
              className={`font-semibold text-foreground leading-tight ${
                isModal
                  ? 'text-base pr-10 break-words'
                  : isMicro
                  ? 'text-[11px] truncate'
                  : 'text-[12px] truncate'
              }`}
              title={title}
            >
              {title}
            </h4>
          </div>
          {subtitle && !isMicro && (
            <p
              className={`text-muted-foreground leading-snug mt-0.5 ${
                isModal
                  ? 'text-xs break-words pr-8'
                  : Number(allocatedHeightPx || 0) >= 240
                  ? 'text-[10px] line-clamp-2'
                  : 'text-[10px] line-clamp-1'
              }`}
              title={subtitle}
            >
              {subtitle}
            </p>
          )}
        </div>

        <div className={`flex items-center gap-1 shrink-0 ${isModal ? 'mr-8' : ''}`}>
          {badgeText && !isMicro && (
            <span
              className={`px-1.5 py-0.5 rounded text-[9px] font-medium border ${palette.accentBg} ${palette.accentBorder} ${palette.accentText}`}
            >
              {badgeText}
            </span>
          )}
          {!badgeText && scope === 'active_file' && !isMicro && (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-muted text-muted-foreground border border-border">
              Layer
            </span>
          )}
          {!isModal && !isMicro && takeaway && (
            <span
              title={takeaway}
              className="text-sky-400/80 hover:text-sky-300 p-0.5 cursor-help"
            >
              <Info className="w-3 h-3" />
            </span>
          )}
          {canExpand && (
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
              className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
              title="Expand chart"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Main content */}
      <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
        {children}
      </div>

      {/* Full Plain-English Explanation in Expanded View */}
      {isModal && takeaway && (
        <div className="border-t border-border/70 pt-2.5 mt-1 flex items-start gap-2 text-xs text-foreground/90 leading-relaxed shrink-0">
          <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
          <span className="break-words">{takeaway}</span>
        </div>
      )}
    </div>
  );
};
