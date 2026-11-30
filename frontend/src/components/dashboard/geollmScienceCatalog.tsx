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
import { useDashboardStore } from '@/stores/useDashboardStore';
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
    rowSpan: z.number().optional(),
    heightTier: z.string().optional(),
    allocatedHeightPx: z.number().nullable().optional(),
    allocatedWidthPx: z.number().nullable().optional(),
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
            ? 'grid grid-cols-12 gap-2.5 w-full h-full items-stretch'
            : 'flex flex-col gap-2.5 w-full h-full min-h-0'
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

function resolveJsonPointer(root: any, pointer?: string): any {
  if (!root || !pointer || typeof pointer !== 'string' || !pointer.startsWith('/')) {
    return undefined;
  }
  const parts = pointer
    .split('/')
    .slice(1)
    .map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur = root;
  for (const seg of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[seg];
  }
  return cur;
}

const LiveDataWidgetWrapper: React.FC<{
  ViewComponent: React.FC<any>;
  props: any;
}> = ({ ViewComponent, props }) => {
  const activeTaskId = useDashboardStore((s) => s.currentTaskId || 'task_1');
  // Subscribe to versionNonce and dataModel so every widget immediately re-renders whenever a file is clicked in Analysis Overlays!
  const versionNonce = useDashboardStore(
    (s) => s.byTaskId[activeTaskId]?.versionNonce ?? 0
  );
  const dataModel = useDashboardStore(
    (s) => s.byTaskId[activeTaskId]?.dataModel
  );

  const liveData = React.useMemo(() => {
    const resolved = resolveJsonPointer(dataModel, props.dataPath);
    return resolved !== undefined ? resolved : props.data;
  }, [dataModel, props.dataPath, props.data, versionNonce]);

  const region =
    typeof props.widgetId === 'string' && props.widgetId.startsWith('region-bottom')
      ? 'bottom_middle'
      : 'sidebar';

  return <ViewComponent {...props} data={liveData} region={region} />;
};

function makeWidgetComponent(
  name: string,
  ViewComponent: React.FC<any>
): ReactCatalogComponent {
  return createComponentImplementation(
    {
      name,
      schema: BaseWidgetSchema,
    },
    ({ props }) => (
      <LiveDataWidgetWrapper ViewComponent={ViewComponent} props={props} />
    )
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
