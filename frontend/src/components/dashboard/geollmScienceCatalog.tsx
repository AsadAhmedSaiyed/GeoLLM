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
import { taskModeKey, useDashboardStore } from '@/stores/useDashboardStore';
import { BENTO_WIDGET_MAP } from './bento';

export const GEOLLM_SCIENCE_CATALOG_ID =
  'https://geollm.stellaria.ai/catalogs/science-v1.json';

const RegionBentoSchema = z
  .object({
    children: ChildListSchema,
    region: z.string().optional(),
    layoutMode: z.string().optional(),
    gridCols: z.number().optional(),
    gridRows: z.number().optional(),
    cellHpx: z.number().optional(),
    placements: z.array(z.any()).optional(),
    gridColsList: z.array(z.number()).optional(),
    gridRowsList: z.array(z.number()).optional(),
    cellWList: z.array(z.number()).optional(),
    cellHList: z.array(z.number()).optional(),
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
    size: z.string().optional(),
    cellW: z.number().optional(),
    cellH: z.number().optional(),
    gridCol: z.number().optional(),
    gridRow: z.number().optional(),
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

    // 2D Bento Grid path (`bento_2d` mode)
    if (props.layoutMode === 'bento') {
      const gridCols = Math.max(1, Number(props.gridCols || (isBottom ? 6 : 2)));
      const gridRows = Math.max(1, Number(props.gridRows || 2));
      const placements: any[] = Array.isArray(props.placements) ? props.placements : [];
      const byId = new Map<string, any>(placements.map((p) => [String(p?.id), p]));

      const gridColsList: number[] = Array.isArray(props.gridColsList) ? props.gridColsList : [];
      const gridRowsList: number[] = Array.isArray(props.gridRowsList) ? props.gridRowsList : [];
      const cellWList: number[] = Array.isArray(props.cellWList) ? props.cellWList : [];
      const cellHList: number[] = Array.isArray(props.cellHList) ? props.cellHList : [];

      const placed = childIds
        .map((cid, idx) => {
          const p = byId.get(String(cid)) || placements[idx] || {};
          const colStart = Number(gridColsList[idx] ?? p.gridCol ?? 0);
          const rawRowStart = Number(gridRowsList[idx] ?? p.gridRow ?? 0);
          const colSpan = Math.max(1, Number(cellWList[idx] ?? p.cellW ?? (isBottom ? 2 : 1)));
          const rawRowSpan = Math.max(1, Number(cellHList[idx] ?? p.cellH ?? 1));
          if (rawRowStart > gridRows) {
            return null;
          }
          const rowStart = rawRowStart;
          const rowSpan =
            rowStart > 0
              ? Math.min(rawRowSpan, Math.max(1, gridRows - rowStart + 1))
              : rawRowSpan;
          return { cid: String(cid), colStart, rowStart, colSpan, rowSpan };
        })
        .filter(
          (
            x
          ): x is {
            cid: string;
            colStart: number;
            rowStart: number;
            colSpan: number;
            rowSpan: number;
          } => x !== null
        );

      const rowAllSingle = Array.from({ length: gridRows }, (_, idx) => {
        const r = idx + 1;
        const covering = placed.filter(
          (c) => c.rowStart > 0 && r >= c.rowStart && r <= c.rowStart + c.rowSpan - 1
        );
        return covering.length > 0 && covering.every((c) => c.rowSpan === 1);
      });
      const hasMultiRow = placed.some((c) => c.rowSpan >= 2);
      const compactWingOnly = !isBottom && !hasMultiRow;

      let gridTemplateRows = `repeat(${gridRows}, minmax(0, 1fr))`;
      if (!isBottom && hasMultiRow && rowAllSingle.some(Boolean)) {
        gridTemplateRows = Array.from({ length: gridRows }, (_, idx) =>
          rowAllSingle[idx] ? 'minmax(108px, 144px)' : 'minmax(0, 1fr)'
        ).join(' ');
      } else if (compactWingOnly) {
        gridTemplateRows = Array.from({ length: gridRows }, () => 'minmax(108px, 1fr)').join(' ');
      }

      const gridStyle: React.CSSProperties = {
        gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`,
        gridTemplateRows,
      };

      return (
        <div
          style={gridStyle}
          className="grid gap-2.5 w-full h-full items-stretch pointer-events-none"
        >
          {placed.map(({ cid, colStart, rowStart, colSpan, rowSpan }) => {
            const cellStyle: React.CSSProperties = {
              ...(colStart > 0
                ? { gridColumn: `${colStart} / span ${colSpan}` }
                : { gridColumn: `span ${colSpan} / span ${colSpan}` }),
              ...(rowStart > 0
                ? { gridRow: `${rowStart} / span ${rowSpan}` }
                : { gridRow: `span ${rowSpan} / span ${rowSpan}` }),
            };
            return (
              <div
                key={cid}
                style={cellStyle}
                className="pointer-events-auto min-w-0 min-h-0 h-full w-full flex flex-col [&>*]:flex-1 [&>*]:h-full [&>*]:min-h-0"
              >
                {buildChild(cid)}
              </div>
            );
          })}
        </div>
      );
    }

    // Classic 1D U-layout path (`classic_1d` mode — completely untouched behavior)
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
  const layoutMode = useDashboardStore((s) => s.layoutMode);
  // Subscribe to versionNonce and dataModel so every widget immediately re-renders whenever a file is clicked in Analysis Overlays!
  const versionNonce = useDashboardStore(
    (s) => s.byTaskId[taskModeKey(activeTaskId, layoutMode)]?.versionNonce ?? 0
  );
  const dataModel = useDashboardStore(
    (s) => s.byTaskId[taskModeKey(activeTaskId, layoutMode)]?.dataModel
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
  ...Object.entries(BENTO_WIDGET_MAP).map(([name, View]) =>
    makeWidgetComponent(name, View)
  ),
];

export const geollmScienceCatalog = new Catalog(
  GEOLLM_SCIENCE_CATALOG_ID,
  'v0.9',
  GEOLLM_SCIENCE_COMPONENTS
);
