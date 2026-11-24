import React, { useState, useEffect, useMemo } from 'react';
import { TimelineFrame, TimelinePayload } from '@/types/geospatial';
import { Play, Pause, Sliders, Sparkles } from 'lucide-react';

export interface GlobeTimelineBarProps {
  timeline: TimelinePayload | null;
  stopPlaybackNonce?: number;
  activeBand?: number;
  bandCount?: number;
  wavelengthsNm?: number[];
  bandDescriptions?: string[];
  isHyperspectral?: boolean;
  onTimelineFrameChange?: (frame: TimelineFrame, index: number) => void;
  onBandChange?: (band: number) => void;
}

const SPEED_OPTIONS = [
  { label: '0.5x', ms: 1600 },
  { label: '1x', ms: 850 },
  { label: '2x', ms: 420 },
];

function extractFrameValue(f?: TimelineFrame | null): number | null {
  if (!f) return null;
  if (typeof f.value === 'number' && Number.isFinite(f.value)) return f.value;
  if (typeof f.metric === 'number' && Number.isFinite(f.metric)) return f.metric;
  if (f.metrics && typeof f.metrics === 'object') {
    const firstNum = Object.values(f.metrics).find(
      (v) => typeof v === 'number' && Number.isFinite(v)
    );
    if (typeof firstNum === 'number') return firstNum;
  }
  return null;
}

export const GlobeTimelineBar: React.FC<GlobeTimelineBarProps> = ({
  timeline,
  stopPlaybackNonce = 0,
  activeBand = 1,
  bandCount = 1,
  wavelengthsNm,
  bandDescriptions,
  isHyperspectral = false,
  onTimelineFrameChange,
  onBandChange,
}) => {
  const frames = useMemo(() => timeline?.frames || [], [timeline]);
  const hasTimeline = frames.length > 1;
  const hasBandScrubber = !hasTimeline && bandCount >= 4;

  const [currentIdx, setCurrentIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speedMs, setSpeedMs] = useState(850);

  // Reset playback index when timeline changes
  useEffect(() => {
    setCurrentIdx(0);
    setIsPlaying(false);
  }, [timeline]);

  // Pause playback whenever user explicitly selects a static GeoTIFF overlay
  useEffect(() => {
    if (stopPlaybackNonce > 0) {
      setIsPlaying(false);
    }
  }, [stopPlaybackNonce]);

  // Playback timer
  useEffect(() => {
    if (!isPlaying || !hasTimeline) return;
    const timer = window.setInterval(() => {
      setCurrentIdx((prev) => {
        const next = (prev + 1) % frames.length;
        const f = frames[next];
        if (f && onTimelineFrameChange) {
          onTimelineFrameChange(f, next);
        }
        return next;
      });
    }, speedMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, hasTimeline, speedMs, frames, onTimelineFrameChange]);

  const selectFrame = (idx: number) => {
    if (!hasTimeline) return;
    const clamped = Math.max(0, Math.min(frames.length - 1, idx));
    setCurrentIdx(clamped);
    const f = frames[clamped];
    if (f && onTimelineFrameChange) {
      onTimelineFrameChange(f, clamped);
    }
  };

  // Build synchronized Time-Series Chart identical to TimeSeriesPanel.tsx
  const chartData = useMemo(() => {
    if (!hasTimeline) return null;
    const values = frames.map((f) => extractFrameValue(f));
    const validVals = values.filter((v): v is number => v !== null);
    if (validVals.length < 2) return null;

    const minVal = Math.min(...validVals);
    const maxVal = Math.max(...validVals);
    const range = maxVal - minVal > 0 ? maxVal - minVal : 1;
    const width = 420;
    const height = 52;
    const padding = 6;
    const bottomY = height - padding;

    const pointCoords = values
      .map((v, i) => {
        if (v === null) return null;
        const x = padding + (i / (frames.length - 1 || 1)) * (width - 2 * padding);
        const y = height - padding - ((v - minVal) / range) * (height - 2 * padding);
        return [x, y] as [number, number];
      })
      .filter((pt): pt is [number, number] => pt !== null);

    const points = pointCoords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    const firstX = pointCoords[0] ? pointCoords[0][0].toFixed(1) : String(padding);
    const lastX = pointCoords[pointCoords.length - 1]
      ? pointCoords[pointCoords.length - 1][0].toFixed(1)
      : String(width - padding);
    const areaPoints = `${firstX},${bottomY} ${points} ${lastX},${bottomY}`;

    return { width, height, padding, minVal, maxVal, range, points, areaPoints };
  }, [frames, hasTimeline]);

  if (!hasTimeline && !hasBandScrubber) return null;

  // Mode A: On-Globe Time-Series Animation + Synchronized Chart (matching TimeSeriesPanel & Analysis Overlays)
  if (hasTimeline) {
    const activeFrame = frames[currentIdx] || frames[0];
    const totalFrames = frames.length;
    const unit = timeline?.unit || timeline?.metric_unit || '';
    const chartTitle = timeline?.metric_name || timeline?.title || 'Temporal Trend';
    const curVal = extractFrameValue(activeFrame);
    const startDate = frames[0]?.date ? String(frames[0].date).substring(0, 10) : '';
    const endDate = frames[totalFrames - 1]?.date
      ? String(frames[totalFrames - 1].date).substring(0, 10)
      : '';
    const activeDate = activeFrame?.date
      ? String(activeFrame.date).substring(0, 10)
      : activeFrame?.label || `Frame ${currentIdx + 1}`;

    const curX = chartData
      ? chartData.padding +
        (currentIdx / (totalFrames - 1 || 1)) * (chartData.width - 2 * chartData.padding)
      : 0;
    const curY =
      chartData && curVal !== null
        ? chartData.height -
          chartData.padding -
          ((curVal - chartData.minVal) / chartData.range) *
            (chartData.height - 2 * chartData.padding)
        : chartData
          ? chartData.height / 2
          : 0;

    return (
      <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-[17] w-[min(500px,calc(100%-790px))] min-w-[320px] bg-card border border-border rounded-lg p-3.5 shadow-2xl pointer-events-auto">
        {/* Header row */}
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-xs font-bold text-foreground truncate">
              Time Series Animation
            </span>
            <span className="text-[11px] font-mono text-muted-foreground shrink-0">
              ({totalFrames} dates)
            </span>
          </div>
          {curVal !== null && (
            <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-lg bg-sky-500/15 text-sky-400 border border-sky-500/30 shrink-0">
              {curVal.toFixed(4)}
              {unit ? ` ${unit}` : ''}
            </span>
          )}
        </div>

        {/* Synchronized Time-Series Chart (identical to chat TimeSeriesPanel) */}
        {chartData && (
          <div className="bg-background border border-border rounded-lg p-2 mb-2.5">
            <div className="flex items-center justify-between text-[10px] font-mono mb-1">
              <span className="font-semibold text-foreground truncate">{chartTitle}</span>
              <span className="text-muted-foreground shrink-0">
                Range: {chartData.minVal.toFixed(2)} – {chartData.maxVal.toFixed(2)}
                {unit ? ` ${unit}` : ''}
              </span>
            </div>
            <svg
              viewBox={`0 0 ${chartData.width} ${chartData.height}`}
              className="w-full h-[52px] block"
            >
              <defs>
                <linearGradient id="globeSparkGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.45" />
                  <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0.0" />
                </linearGradient>
              </defs>
              <polygon points={chartData.areaPoints} fill="url(#globeSparkGrad)" />
              <polyline
                fill="none"
                stroke="#0ea5e9"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={chartData.points}
              />
              {curVal !== null && (
                <>
                  <line
                    x1={curX}
                    y1="0"
                    x2={curX}
                    y2={chartData.height}
                    stroke="#38bdf8"
                    strokeWidth="1.2"
                    strokeDasharray="2,2"
                    opacity="0.8"
                  />
                  <circle
                    cx={curX}
                    cy={curY}
                    r="4.5"
                    fill="#38bdf8"
                    stroke="#0b1120"
                    strokeWidth="2"
                  />
                </>
              )}
            </svg>
            <div className="flex items-center justify-between text-[10px] font-mono text-muted-foreground mt-1">
              <span>{startDate}</span>
              <span className="text-sky-400 font-semibold">
                Current: {curVal !== null ? curVal.toFixed(4) : '—'}
              </span>
              <span>{endDate}</span>
            </div>
          </div>
        )}

        {/* Scrubber & Play/Pause Row */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              if (!isPlaying && frames[currentIdx] && onTimelineFrameChange) {
                onTimelineFrameChange(frames[currentIdx], currentIdx);
              }
              setIsPlaying((p) => !p);
            }}
            title={isPlaying ? 'Pause on-globe animation' : 'Play on-globe animation'}
            className="h-7 w-7 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-400 flex items-center justify-center shrink-0 transition-colors"
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </button>

          <input
            type="range"
            min={0}
            max={totalFrames - 1}
            step={1}
            value={currentIdx}
            onChange={(e) => {
              setIsPlaying(false);
              selectFrame(parseInt(e.target.value, 10));
            }}
            className="flex-1 accent-sky-400 cursor-pointer h-1.5"
          />

          <span className="font-mono text-[10.5px] text-foreground shrink-0">
            {currentIdx + 1} / {totalFrames}
          </span>
        </div>

        {/* Footer Date + Speed Selector */}
        <div className="flex items-center justify-between mt-1.5 text-[10.5px] font-mono text-muted-foreground">
          <span>{activeDate}</span>
          <div className="flex items-center gap-1.5">
            <span>Speed:</span>
            <select
              value={speedMs}
              onChange={(e) => setSpeedMs(parseInt(e.target.value, 10))}
              className="bg-muted border border-border rounded px-1.5 py-0.5 text-[10px] text-foreground focus:outline-none focus:border-sky-400"
            >
              {SPEED_OPTIONS.map((opt) => (
                <option key={opt.label} value={opt.ms}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
    );
  }

  // Mode B: Multi-Band / Hyperspectral Wavelength Scrubber (solid bg-card)
  const activeWl =
    wavelengthsNm && wavelengthsNm[activeBand - 1]
      ? `${Math.round(wavelengthsNm[activeBand - 1])} nm`
      : null;
  const activeDesc =
    bandDescriptions && bandDescriptions[activeBand - 1]
      ? bandDescriptions[activeBand - 1]
      : null;

  return (
    <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-[17] w-[min(480px,calc(100%-690px))] min-w-[300px] bg-card border border-border rounded-lg p-3 shadow-2xl pointer-events-auto">
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {isHyperspectral ? (
            <Sparkles className="h-3.5 w-3.5 text-teal-400 shrink-0" />
          ) : (
            <Sliders className="h-3.5 w-3.5 text-sky-400 shrink-0" />
          )}
          <span className="text-xs font-bold text-foreground truncate">
            {isHyperspectral ? 'Spectral Wavelength Scrubber' : 'Multi-Band Scrubber'}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10.5px]">
          <span className="text-sky-400 font-semibold">
            Band {activeBand}/{bandCount}
          </span>
          {activeWl && (
            <span className="text-teal-400 bg-teal-500/15 border border-teal-500/30 px-1.5 py-0.5 rounded">
              {activeWl}
            </span>
          )}
          {!activeWl && activeDesc && (
            <span className="text-muted-foreground truncate max-w-[120px]">
              {activeDesc}
            </span>
          )}
        </div>
      </div>

      <input
        type="range"
        min={1}
        max={bandCount}
        step={1}
        value={activeBand}
        onChange={(e) => {
          const b = parseInt(e.target.value, 10);
          if (onBandChange) onBandChange(b);
        }}
        className="w-full accent-teal-500 cursor-pointer h-1.5"
      />
    </div>
  );
};
