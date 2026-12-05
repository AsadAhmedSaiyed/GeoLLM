import { WidgetRenderer } from './types';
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

export const WIDGET_RENDERER_MAP: Record<string, WidgetRenderer> = {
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

export const WIDGET_IDS_100: string[] = Object.keys(WIDGET_RENDERER_MAP);

export * from './types';
