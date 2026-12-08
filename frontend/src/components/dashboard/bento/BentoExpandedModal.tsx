import React from 'react';
import { X } from 'lucide-react';
import { useDashboardStore } from '@/stores/useDashboardStore';
import { BENTO_WIDGET_MAP, BentoWidgetProps } from './index';

export const BentoExpandedModalView: React.FC = () => {
  const expanded = useDashboardStore((s) => s.expandedWidget);
  const setExpanded = useDashboardStore((s) => s.setExpandedWidget);

  if (!expanded) return null;

  const ViewComp: React.FC<BentoWidgetProps> =
    BENTO_WIDGET_MAP[expanded.widgetType] || BENTO_WIDGET_MAP.KpiSparkStrip;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 pointer-events-auto"
      onClick={() => setExpanded(null)}
    >
      <div
        className="relative w-full max-w-5xl h-[min(86vh,680px)] flex flex-col rounded-xl bg-card border border-border shadow-2xl p-4"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => setExpanded(null)}
          className="absolute top-3 right-3 z-20 p-1.5 rounded-md bg-muted text-muted-foreground hover:text-foreground transition-colors"
          title="Close enlarged view"
        >
          <X className="w-4 h-4" />
        </button>
        <div className="flex-1 min-h-0 w-full flex flex-col [&>*]:flex-1 [&>*]:h-full [&>*]:min-h-0">
          <ViewComp
            title={expanded.title}
            subtitle={expanded.subtitle}
            domainTheme={expanded.domainTheme}
            data={expanded.data}
            heightTier="lg"
            cellW={4}
            cellH={3}
            allocatedWidthPx={920}
            allocatedHeightPx={610}
            isModal
          />
        </div>
      </div>
    </div>
  );
};
