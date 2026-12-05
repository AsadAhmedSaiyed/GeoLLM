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
    trackWeights: z.array(z.number()).optional(),
    minHeights: z.array(z.number()).optional(),
    trackModes: z.array(z.string()).optional(),
  })
  .passthrough();

const BaseWidgetSchema = z
  .object({
    widgetId: z.string().optional(),
    title: z.string(),
    subtitle: z.string().optional(),
    scope: z.string().optional(),
    dataPath: z.string().optional(),
    side: z.string().optional(),
    span: z.number().optional(),
    colSpan: z.number().optional(),
    rowSpan: z.number().optional(),
    heightTier: z.string().optional(),
    minHeightPx: z.number().nullable().optional(),
    aspectPreference: z.string().optional(),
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
    if (childIds.length === 0) return null;

    const isBottom = props.region === 'bottom_middle';
    const rawWeights: number[] = Array.isArray(props.trackWeights)
      ? props.trackWeights
      : childIds.map(() => 6);
    const rawMinH: number[] = Array.isArray(props.minHeights)
      ? props.minHeights
      : childIds.map(() => 155);
    const rawModes: string[] = Array.isArray(props.trackModes)
      ? props.trackModes
      : childIds.map(() => 'fr');

    const gridStyle: React.CSSProperties = isBottom
      ? {
          gridTemplateColumns: childIds
            .map((_, i) => `minmax(0, ${Math.max(1, Number(rawWeights[i] || 4))}fr)`)
            .join(' '),
        }
      : {
          gridTemplateRows: childIds
            .map((_, i) => {
              if (rawModes[i] === 'auto') {
                return 'auto';
              }
              const weight = Math.max(1, Number(rawWeights[i] || 6));
              const minH = Math.max(100, Math.round(Number(rawMinH[i] || 150)));
              return `minmax(${minH}px, ${weight}fr)`;
            })
            .join(' '),
        };

    const allAutoVertical =
      !isBottom && childIds.every((_, i) => rawModes[i] === 'auto');
    const isSingleRightFlex =
      props.region === 'right' && childIds.length === 1 && !allAutoVertical;

    return (
      <div
        style={
          isSingleRightFlex
            ? { gridTemplateRows: 'minmax(180px, 340px)' }
            : gridStyle
        }
        className={
          isBottom
            ? 'grid gap-2.5 w-full h-full items-stretch'
            : allAutoVertical || isSingleRightFlex
            ? 'grid gap-2.5 w-full content-start items-start'
            : 'grid gap-2.5 w-full min-h-full items-stretch'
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
