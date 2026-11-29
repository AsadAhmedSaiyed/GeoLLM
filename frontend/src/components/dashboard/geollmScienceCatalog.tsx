import React from 'react';
import { z } from 'zod';
import {
  createComponentImplementation,
  ReactCatalogComponent,
} from '@a2ui/react/v0_9';
import {
  Catalog,
  ChildListSchema,
  DynamicValueSchema,
} from '@a2ui/web_core/v0_9';
import {
  DistributionPlotView,
  DonutBreakdownView,
  RankedBarChartView,
  SankeyFlowView,
  HeatmapMatrixView,
  ScatterRegressionView,
  TimeSeriesPlotView,
  TemporalAnimationPlayerView,
  BoxViolinPlotView,
  PolarRoseView,
  ComboBarLineView,
  KpiSparkStripView,
  ToolWorkbenchView,
} from './ScientificWidgets';

export const GEOLLM_SCIENCE_CATALOG_ID =
  'https://geollm.stellaria.ai/catalogs/science-v1.json';

const RegionBentoSchema = z
  .object({
    children: ChildListSchema,
    region: z.string().optional(),
    domainTheme: z.string().optional(),
  })
  .passthrough();

const BaseWidgetSchema = z
  .object({
    widgetId: z.string().optional(),
    title: z.string(),
    subtitle: z.string().optional(),
    scope: z.string().optional(),
    dataPath: z.string().optional(),
    colSpan: z.number().optional(),
    heightTier: z.string().optional(),
    domainTheme: z.string().optional(),
    data: DynamicValueSchema.optional(),
    toolConfig: z.any().optional(),
  })
  .passthrough();

export const RegionBentoComponent = createComponentImplementation(
  {
    name: 'RegionBento',
    schema: RegionBentoSchema,
  },
  ({ props, buildChild }) => {
    const childIds = Array.isArray(props.children) ? props.children : [];
    const isBottom = props.region === 'bottom_middle';
    return (
      <div
        className={
          isBottom
            ? 'grid grid-cols-12 gap-2 w-full items-stretch'
            : 'grid grid-cols-2 gap-2 w-full content-start'
        }
      >
        {childIds.map((cid) => (
          <React.Fragment key={String(cid)}>
            {buildChild(String(cid))}
          </React.Fragment>
        ))}
      </div>
    );
  }
);

function makeWidgetComponent(
  name: string,
  ViewComponent: React.FC<any>
): ReactCatalogComponent {
  return createComponentImplementation(
    {
      name,
      schema: BaseWidgetSchema,
    },
    ({ props }) => <ViewComponent {...props} />
  );
}

export const GEOLLM_SCIENCE_COMPONENTS: ReactCatalogComponent[] = [
  RegionBentoComponent,
  makeWidgetComponent('DistributionPlot', DistributionPlotView),
  makeWidgetComponent('DonutBreakdown', DonutBreakdownView),
  makeWidgetComponent('RankedBarChart', RankedBarChartView),
  makeWidgetComponent('SankeyFlow', SankeyFlowView),
  makeWidgetComponent('HeatmapMatrix', HeatmapMatrixView),
  makeWidgetComponent('ScatterRegression', ScatterRegressionView),
  makeWidgetComponent('TimeSeriesPlot', TimeSeriesPlotView),
  makeWidgetComponent('TemporalAnimationPlayer', TemporalAnimationPlayerView),
  makeWidgetComponent('BoxViolinPlot', BoxViolinPlotView),
  makeWidgetComponent('PolarRose', PolarRoseView),
  makeWidgetComponent('ComboBarLine', ComboBarLineView),
  makeWidgetComponent('KpiSparkStrip', KpiSparkStripView),
  makeWidgetComponent('ToolWorkbench', ToolWorkbenchView),
];

export const geollmScienceCatalog = new Catalog(
  GEOLLM_SCIENCE_CATALOG_ID,
  'v0.9',
  GEOLLM_SCIENCE_COMPONENTS
);
