import React from 'react';
import { X } from 'lucide-react';
import { useDashboardStore } from '@/stores/useDashboardStore';
import { WIDGET_RENDERER_MAP, BentoWidgetProps } from './index';
import { KpiSparkStripView } from '../ScientificWidgets';

export const ExpandedWidgetModalView: React.FC = () => {
  const expanded = useDashboardStore((s) => s.expandedWidget);
  const setExpanded = useDashboardStore((s) => s.setExpandedWidget);

  if (!expanded) return null;

  const commonProps: BentoWidgetProps = {
    title: expanded.title,
    subtitle: expanded.subtitle,
    domainTheme: expanded.domainTheme,
    data: expanded.data,
    heightTier: 'lg',
    cellW: 4,
    cellH: 3,
    isModal: true,
  };

  const Renderer = WIDGET_RENDERER_MAP[expanded.widgetType] || KpiSparkStripView;

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-md flex items-center justify-center p-6"
      onClick={() => setExpanded(null)}
    >
      <div
        className="relative w-[min(92vw,960px)] h-[min(82vh,640px)] bg-card border border-border rounded-xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => setExpanded(null)}
          className="absolute top-3.5 right-3.5 z-10 p-1.5 rounded-md bg-muted border border-border text-muted-foreground hover:text-foreground"
        >
          <X className="w-4 h-4" />
        </button>
        <Renderer {...commonProps} />
      </div>
    </div>
  );
};
