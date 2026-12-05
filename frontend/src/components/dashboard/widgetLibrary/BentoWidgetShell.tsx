import React, { useMemo } from 'react';
import { Maximize2, Info } from 'lucide-react';
import { DomainTheme, useDashboardStore } from '@/stores/useDashboardStore';
import { BentoMode, BentoWidgetProps, getBentoMode } from './types';

interface BentoWidgetShellProps extends BentoWidgetProps {
  widgetType: string;
  badgeText?: string;
  interpretation?: string;
  allowExpand?: boolean;
  children: React.ReactNode;
}

class BentoErrorBoundary extends React.Component<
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
        <div className="h-full w-full p-2.5 rounded-xl bg-card border border-border text-[11px] text-muted-foreground flex items-center justify-center text-center">
          Unable to render {this.props.title}
        </div>
      );
    }
    return this.props.children;
  }
}

export const BentoWidgetShell: React.FC<BentoWidgetShellProps> = ({
  title,
  subtitle,
  scope,
  cellW,
  cellH,
  domainTheme = 'hydrology_cyan',
  widgetType,
  data,
  badgeText,
  interpretation,
  allowExpand = true,
  isModal = false,
  children,
}) => {
  const setExpandedWidget = useDashboardStore((s) => s.setExpandedWidget);
  const mode: BentoMode = getBentoMode(cellW, cellH, isModal);
  const isCompactTile = mode === 'micro' || mode === 'strip';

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

  const showSubtitle = Boolean(dynamicSubtitle) && (isModal || mode === 'hero');
  const showFooter = Boolean(takeaway) && (isModal || mode === 'hero');

  return (
    <BentoErrorBoundary title={dynamicTitle}>
      <div
        className={`group relative pointer-events-auto flex flex-col min-h-0 h-full w-full bg-card border border-border hover:border-sky-400/40 rounded-lg shadow-2xl transition-colors overflow-hidden ${
          isModal
            ? 'p-6 gap-3'
            : mode === 'micro'
            ? 'p-2.5 gap-1'
            : mode === 'strip'
            ? 'px-3 py-2 gap-1'
            : 'p-2.5 gap-1.5'
        }`}
      >
        <div className={`flex items-center justify-between gap-1.5 shrink-0 ${isModal ? 'pr-10' : ''}`}>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <h4
                title={
                  !showSubtitle && dynamicSubtitle
                    ? `${dynamicTitle} — ${dynamicSubtitle}`
                    : dynamicTitle
                }
                className={`font-semibold text-foreground leading-tight truncate min-w-0 ${
                  isModal
                    ? 'text-base'
                    : mode === 'micro'
                    ? 'text-[10.5px]'
                    : 'text-[11px]'
                }`}
              >
                {dynamicTitle}
              </h4>
              {!isCompactTile && badgeText && (
                <span
                  title={badgeText}
                  className="font-mono text-[8.5px] text-sky-400 bg-sky-400/15 px-1.5 py-0.5 rounded-md shrink-0 max-w-[115px] truncate tabular-nums"
                >
                  {badgeText}
                </span>
              )}
              {!isCompactTile && !badgeText && scope === 'active_file' && !isModal && (
                <span className="font-mono text-[8px] text-teal-400 bg-teal-500/15 border border-teal-500/35 px-1.5 py-0.5 rounded-md shrink-0">
                  Layer
                </span>
              )}
            </div>
            {showSubtitle && (
              <p
                title={dynamicSubtitle}
                className={`font-mono text-muted-foreground leading-snug mt-0.5 ${
                  isModal ? 'text-xs' : 'text-[9px] line-clamp-1'
                }`}
              >
                {dynamicSubtitle}
              </p>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {!showFooter && takeaway && (
              <span
                title={takeaway}
                className="text-sky-400/80 hover:text-sky-300 p-0.5 cursor-help"
              >
                <Info className="w-3 h-3" />
              </span>
            )}
            {!isModal && allowExpand && (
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
                title="Expand widget"
                className="text-muted-foreground hover:text-sky-400 p-0.5 transition-colors shrink-0 opacity-75 group-hover:opacity-100"
              >
                <Maximize2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col justify-center overflow-hidden tabular-nums">
          {children}
        </div>

        {showFooter && (
          <p
            title={takeaway}
            className={`text-foreground/80 border-t border-border/70 pt-1.5 leading-snug shrink-0 ${
              isModal ? 'text-xs' : 'text-[9.5px] line-clamp-1'
            }`}
          >
            {takeaway}
          </p>
        )}
      </div>
    </BentoErrorBoundary>
  );
};
