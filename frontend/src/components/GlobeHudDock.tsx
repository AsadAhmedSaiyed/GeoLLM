import React, { useState } from 'react';
import { FileHudResponse } from '@/types/geospatial';
import { OpenUIRenderer } from '@/components/OpenUIRenderer';
import {
  Sparkles,
  ChevronLeft,
  ChevronRight,
  Loader2,
  ShieldCheck,
  MessageSquare,
} from 'lucide-react';

export interface GlobeHudDockProps {
  hudData: FileHudResponse | null;
  loading: boolean;
  visible: boolean;
  onAskAboutFile?: (prompt: string) => void;
}

export const GlobeHudDock: React.FC<GlobeHudDockProps> = ({
  hudData,
  loading,
  visible,
  onAskAboutFile,
}) => {
  const [collapsed, setCollapsed] = useState(false);

  if (!visible) return null;
  if (!loading && (!hudData || !hudData.ok || !hudData.openui_cards?.length)) {
    return null;
  }

  return (
    <div className="absolute left-[68px] top-4 bottom-4 z-[17] flex flex-col gap-3.5 pointer-events-none">
      {/* Compact Header Bar — exact Analysis Overlays styling */}
      <div className="w-[360px] flex items-center justify-between gap-2 bg-card border border-border rounded-lg px-3.5 py-2.5 shadow-2xl pointer-events-auto shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 text-teal-400 animate-spin shrink-0" />
          ) : (
            <Sparkles className="h-3.5 w-3.5 text-sky-400 shrink-0" />
          )}
          <span className="font-semibold text-xs text-foreground truncate">
            {hudData?.file_name || 'File Insights'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          title={collapsed ? 'Expand File Insights' : 'Collapse File Insights'}
          className="text-muted-foreground hover:text-foreground p-0.5 rounded transition-colors shrink-0"
        >
          {collapsed ? (
            <ChevronRight className="h-3.5 w-3.5" />
          ) : (
            <ChevronLeft className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {/* Stacked Dynamic OpenUI Cards — solid bg-card, roomy spacing, hidden scrollbar */}
      {!collapsed && (
        <div className="w-[360px] flex flex-col gap-4 overflow-y-auto no-scrollbar pb-4 pointer-events-none">
          {loading && !hudData ? (
            <div className="bg-card border border-border rounded-lg p-4 shadow-2xl pointer-events-auto flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 text-teal-400 animate-spin shrink-0" />
              <span>Generating live OpenUI widgets…</span>
            </div>
          ) : (
            hudData?.openui_cards.map((card) => (
              <div
                key={card.id}
                className={`bg-card border rounded-lg p-4 shadow-2xl pointer-events-auto transition-opacity ${
                  loading ? 'opacity-75' : 'opacity-100'
                } ${
                  card.id === 'xai'
                    ? 'border-sky-400/40'
                    : 'border-border'
                }`}
              >
                {card.id === 'xai' && (
                  <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-border">
                    <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-sky-400">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                      <span>Explainable AI</span>
                    </span>
                    {hudData.xai?.confidence && (
                      <span className="font-mono text-[10px] text-teal-400 bg-teal-500/15 border border-teal-500/30 px-1.5 py-0.5 rounded">
                        {hudData.xai.confidence}
                      </span>
                    )}
                  </div>
                )}

                <div className="hud-openui-content text-[11.5px] leading-snug [&_.openui-host]:my-0 [&_.openui-host]:rounded-none">
                  <OpenUIRenderer
                    content={card.openui}
                    onSendMessage={onAskAboutFile}
                  />
                </div>

                {card.id === 'xai' && onAskAboutFile && (
                  <button
                    type="button"
                    onClick={() =>
                      onAskAboutFile(
                        `Explain the methodology, formula, key findings, and limitations of ${hudData.file_name}.`
                      )
                    }
                    className="mt-2.5 w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-muted hover:bg-muted/80 border border-border hover:border-sky-400/50 text-[11px] font-medium text-sky-400 transition-colors"
                  >
                    <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                    <span>Ask AI about this file</span>
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
