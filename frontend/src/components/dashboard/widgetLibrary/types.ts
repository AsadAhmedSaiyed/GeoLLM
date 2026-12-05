import React from 'react';
import type { ScientificWidgetProps } from '../ScientificWidgets';

export interface BentoWidgetProps extends ScientificWidgetProps {
  size?: string;
  cellW?: number;
  cellH?: number;
  gridCol?: number;
  gridRow?: number;
  isModal?: boolean;
}

export type BentoMode = 'micro' | 'strip' | 'tall' | 'card' | 'hero';

export function getBentoMode(
  cellW?: number,
  cellH?: number,
  isModal?: boolean
): BentoMode {
  if (isModal) return 'hero';
  const w = Number(cellW || 2);
  const h = Number(cellH || 2);
  if (w === 1 && h === 1) return 'micro';
  if (w >= 2 && h === 1) return 'strip';
  if (w === 1 && h >= 2) return 'tall';
  if (w >= 3 || h >= 3) return 'hero';
  return 'card';
}

export type WidgetRenderer = React.FC<BentoWidgetProps>;
