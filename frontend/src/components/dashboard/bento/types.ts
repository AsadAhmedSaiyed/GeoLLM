import React from 'react';
import { ScientificWidgetProps } from '../ScientificWidgets';

export type BentoDensity = 'micro' | 'compact' | 'standard' | 'expanded';

export interface BentoWidgetProps extends ScientificWidgetProps {
  size?: string | null;
  cellW?: number | null;
  cellH?: number | null;
  gridCol?: number | null;
  gridRow?: number | null;
}

export type BentoWidgetRenderer = React.FC<BentoWidgetProps>;

export function resolveBentoDensity(
  cellW?: number | null,
  cellH?: number | null,
  allocatedW?: number | null,
  allocatedH?: number | null,
  isModal?: boolean
): BentoDensity {
  if (isModal) return 'expanded';
  const cols = Number(cellW || 2);
  const rows = Number(cellH || 2);
  const w = Number(allocatedW || cols * 175);
  const h = Number(allocatedH || rows * 120);
  if (cols === 1 && rows === 1) return 'micro';
  if (rows === 1 || h < 155 || w < 200) return 'compact';
  return 'standard';
}

export function resolveBentoChartHeight(props: BentoWidgetProps, fallback = 155): number {
  if (props.isModal) return 420;
  const allocH = Number(props.allocatedHeightPx || 0);
  if (allocH >= 150) {
    return Math.max(92, Math.min(340, allocH - 74));
  }
  const rows = Number(props.cellH || 2);
  if (rows === 1) return 88;
  if (rows >= 3) return 240;
  return fallback;
}
