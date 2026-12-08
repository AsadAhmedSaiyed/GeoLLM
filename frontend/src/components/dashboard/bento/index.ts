import { BentoWidgetRenderer } from './types';
import { GLANCE_WIDGETS } from './family01_glance';
import { GAUGE_WIDGETS } from './family02_gauges';
import { DISTRIBUTION_WIDGETS } from './family03_distributions';
import { COMPOSITION_WIDGETS } from './family04_composition';
import { RANKING_WIDGETS } from './family05_rankings';
import { TEMPORAL_WIDGETS } from './family06_temporal';
import { RELATIONSHIP_WIDGETS } from './family07_relationships';
import { SPREAD_WIDGETS } from './family08_spread';
import { FLOW_WIDGETS } from './family09_flows';
import { GEOSPATIAL_WIDGETS } from './family10_geospatial';

export const BENTO_WIDGET_MAP: Record<string, BentoWidgetRenderer> = {
  ...GLANCE_WIDGETS,
  ...GAUGE_WIDGETS,
  ...DISTRIBUTION_WIDGETS,
  ...COMPOSITION_WIDGETS,
  ...RANKING_WIDGETS,
  ...TEMPORAL_WIDGETS,
  ...RELATIONSHIP_WIDGETS,
  ...SPREAD_WIDGETS,
  ...FLOW_WIDGETS,
  ...GEOSPATIAL_WIDGETS,
};

export const BENTO_WIDGET_IDS: string[] = Object.keys(BENTO_WIDGET_MAP);

export * from './types';
