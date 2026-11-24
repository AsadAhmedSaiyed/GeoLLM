import React from 'react';
import {
  FileHudResponse,
  FileHudVectorOption,
} from '@/types/geospatial';
import { sampleColormapHex } from '@/components/RasterLegendWidget';
import {
  SlidersHorizontal,
  RotateCcw,
  Layers,
  Crosshair,
  AlertCircle,
  Loader2,
} from 'lucide-react';

export interface GlobeControlPanelProps {
  hudData: FileHudResponse | null;
  loading: boolean;
  activeCmap?: string;
  useCustomPalette?: boolean;
  hiddenClasses: number[];
  onToggleClass: (classValue: number) => void;
  maskBelow: number | null;
  maskAbove: number | null;
  onMaskRangeChange: (below: number | null, above: number | null) => void;
  activeBand: number;
  onBandChange: (band: number) => void;
  activeVectorIds: string[];
  onToggleVector: (vec: FileHudVectorOption) => void;
  highlightNodata: boolean;
  onToggleHighlightNodata: () => void;
  explainMode: boolean;
  onToggleExplainMode: () => void;
  onResetControls: () => void;
}

export const GlobeControlPanel: React.FC<GlobeControlPanelProps> = ({
  hudData,
  loading,
  activeCmap = 'viridis',
  useCustomPalette = false,
  hiddenClasses,
  onToggleClass,
  maskBelow,
  maskAbove,
  onMaskRangeChange,
  activeBand,
  onBandChange,
  activeVectorIds,
  onToggleVector,
  highlightNodata,
  onToggleHighlightNodata,
  explainMode,
  onToggleExplainMode,
  onResetControls,
}) => {
  if (!hudData || !hudData.ok || !hudData.controls) return null;

  const { controls } = hudData;
  const hasFilters =
    hiddenClasses.length > 0 ||
    maskBelow !== null ||
    maskAbove !== null ||
    highlightNodata ||
    activeVectorIds.length > 0;

  const cont = controls.continuous_range;
  const curBelow = maskBelow !== null ? maskBelow : cont?.min ?? 0;
  const curAbove = maskAbove !== null ? maskAbove : cont?.max ?? 1;
  const step = cont
    ? Math.max((cont.max - cont.min) / 100, 0.001)
    : 0.01;

  return (
    <div className="w-[300px] bg-card border border-border rounded-lg p-3.5 shadow-2xl pointer-events-auto flex flex-col shrink-0">
      {/* Static Header (always open, non-collapsible) */}
      <div className="flex justify-between items-center mb-3 pb-2 border-b border-border">
        <div className="flex items-center gap-1.5 min-w-0">
          <SlidersHorizontal className="h-3.5 w-3.5 text-teal-400 shrink-0" />
          <span className="font-semibold text-[11.5px] text-foreground truncate">
            Scientific Controls
          </span>
          {loading && (
            <Loader2 className="h-3 w-3 text-teal-400 animate-spin shrink-0" />
          )}
        </div>
        {hasFilters && (
          <button
            type="button"
            onClick={onResetControls}
            title="Reset all filters"
            className="inline-flex items-center gap-1 text-[10px] font-mono text-sky-400 hover:text-sky-300 bg-sky-400/15 px-1.5 py-0.5 rounded transition-colors shrink-0"
          >
            <RotateCcw className="h-2.5 w-2.5" />
            <span>Reset</span>
          </button>
        )}
      </div>

      <div className="flex flex-col gap-3 text-[11px]">
        {/* 1. Classified Raster: Per-Class Visibility Toggles */}
        {controls.is_classified && controls.classes.length > 0 && (
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-sky-400 mb-1.5">
              Class Isolation ({controls.classes.length})
            </div>
            <div className="flex flex-col gap-1.5">
              {(() => {
                const classVals = controls.classes.map((c) => c.value);
                const minC = Math.min(...classVals);
                const maxC = Math.max(...classVals);
                return controls.classes.map((cls) => {
                  const isHidden = hiddenClasses.includes(cls.value);
                  const swatchColor = useCustomPalette
                    ? sampleColormapHex(activeCmap, cls.value, minC, maxC)
                    : cls.color;
                  return (
                    <label
                      key={cls.value}
                      className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border cursor-pointer transition-colors ${
                        isHidden
                          ? 'bg-background border-border opacity-55'
                          : 'bg-muted border-border hover:border-sky-400/50'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={!isHidden}
                          onChange={() => onToggleClass(cls.value)}
                          className="accent-teal-500 h-3 w-3 rounded cursor-pointer shrink-0"
                        />
                        <span
                          className="h-2.5 w-2.5 rounded-sm shrink-0 border border-white/20"
                          style={{ backgroundColor: swatchColor }}
                        />
                        <span className="text-foreground truncate" title={cls.label}>
                          {cls.label}
                        </span>
                      </span>
                      <span className="font-mono text-[10px] text-muted-foreground shrink-0">
                        {cls.pct != null ? `${cls.pct.toFixed(1)}%` : `[${cls.value}]`}
                      </span>
                    </label>
                  );
                });
              })()}
            </div>
          </div>
        )}

        {/* 2. Continuous Raster: Physical Cutoff Sliders */}
        {!controls.is_classified && cont && cont.max > cont.min && (
          <div className="bg-background border border-border rounded-lg p-2.5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-sky-400">
                Value Threshold Mask
              </span>
              {cont.units && (
                <span className="font-mono text-[10px] text-teal-400">
                  {cont.units}
                </span>
              )}
            </div>

            <div className="mb-2.5">
              <div className="flex justify-between font-mono text-[10px] text-muted-foreground mb-1">
                <span>Hide Below</span>
                <span className="text-foreground">{curBelow.toFixed(3)}</span>
              </div>
              <input
                type="range"
                min={cont.min}
                max={cont.max}
                step={step}
                value={curBelow}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  const nextBelow = v <= cont.min + step * 0.5 ? null : v;
                  onMaskRangeChange(nextBelow, maskAbove);
                }}
                className="w-full accent-teal-500 cursor-pointer h-1.5"
              />
            </div>

            <div>
              <div className="flex justify-between font-mono text-[10px] text-muted-foreground mb-1">
                <span>Hide Above</span>
                <span className="text-foreground">{curAbove.toFixed(3)}</span>
              </div>
              <input
                type="range"
                min={cont.min}
                max={cont.max}
                step={step}
                value={curAbove}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  const nextAbove = v >= cont.max - step * 0.5 ? null : v;
                  onMaskRangeChange(maskBelow, nextAbove);
                }}
                className="w-full accent-teal-500 cursor-pointer h-1.5"
              />
            </div>
          </div>
        )}

        {/* 3. Multi-Band Selector */}
        {controls.band_count > 1 && (
          <div className="flex items-center justify-between gap-2 bg-muted border border-border rounded-lg px-2.5 py-1.5">
            <span className="text-[10.5px] font-semibold text-muted-foreground shrink-0">
              Active Band
            </span>
            <select
              value={activeBand}
              onChange={(e) => onBandChange(parseInt(e.target.value, 10))}
              className="bg-background border border-border rounded px-2 py-0.5 font-mono text-[10px] text-foreground max-w-[165px] truncate focus:outline-none focus:border-teal-500"
            >
              {Array.from({ length: controls.band_count }, (_, i) => i + 1).map(
                (b) => {
                  const wl = controls.wavelengths_nm?.[b - 1];
                  const desc = controls.band_descriptions?.[b - 1];
                  const label = wl
                    ? `Band ${b} (${Math.round(wl)} nm)`
                    : desc
                      ? `Band ${b} — ${desc}`
                      : `Band ${b}`;
                  return (
                    <option key={b} value={b}>
                      {label}
                    </option>
                  );
                }
              )}
            </select>
          </div>
        )}

        {/* 4. Sibling GeoJSON Vector Overlays */}
        {controls.vectors && controls.vectors.length > 0 && (
          <div>
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-sky-400 mb-1.5">
              <Layers className="h-3 w-3" />
              <span>Vector Overlays</span>
            </div>
            <div className="flex flex-col gap-1.5">
              {controls.vectors.map((vec) => {
                const checked = activeVectorIds.includes(vec.id);
                return (
                  <label
                    key={vec.id}
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border cursor-pointer transition-colors ${
                      checked
                        ? 'bg-teal-500/15 border-teal-500/40'
                        : 'bg-muted border-border hover:border-sky-400/50'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => onToggleVector(vec)}
                        className="accent-teal-500 h-3 w-3 rounded cursor-pointer shrink-0"
                      />
                      <span className="text-foreground truncate" title={vec.name}>
                        {vec.label}
                      </span>
                    </span>
                    <span className="font-mono text-[9.5px] text-muted-foreground shrink-0">
                      GeoJSON
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {/* 5. Explainable AI (XAI) Interactive Controls */}
        <div className="border-t border-border pt-2.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-sky-400 mb-1.5">
            Explainable AI & QA
          </div>
          <div className="flex flex-col gap-1.5">
            <button
              type="button"
              onClick={onToggleExplainMode}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors ${
                explainMode
                  ? 'bg-sky-500/20 border-sky-400/60 text-sky-300'
                  : 'bg-muted border-border text-foreground hover:border-sky-400/50'
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                <Crosshair className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                <span>Explain Clicked Pixel</span>
              </span>
              <span className="font-mono text-[10px] uppercase">
                {explainMode ? 'ON' : 'OFF'}
              </span>
            </button>

            <label className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border bg-muted border-border hover:border-sky-400/50 cursor-pointer">
              <span className="flex items-center gap-2 min-w-0">
                <input
                  type="checkbox"
                  checked={highlightNodata}
                  onChange={onToggleHighlightNodata}
                  className="accent-teal-500 h-3 w-3 rounded cursor-pointer shrink-0"
                />
                <AlertCircle className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                <span className="text-foreground truncate">
                  Highlight NoData / Gaps
                </span>
              </span>
              <span className="font-mono text-[10px] text-muted-foreground shrink-0">
                {controls.nodata_pct.toFixed(1)}%
              </span>
            </label>
          </div>
        </div>
      </div>
    </div>
  );
};
