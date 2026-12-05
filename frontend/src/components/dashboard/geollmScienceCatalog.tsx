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
import { WIDGET_RENDERER_MAP } from './widgetLibrary';

export const GEOLLM_SCIENCE_CATALOG_ID =
  'https://geollm.stellaria.ai/catalogs/science-v1.json';

const RegionBentoSchema = z
  .object({
    children: ChildListSchema,
    region: z.string().optional(),
    layoutMode: z.string().optional(),
    gridCols: z.number().optional(),
    gridRows: z.number().optional(),
    cellWidthPx: z.number().optional(),
    cellHeightPx: z.number().optional(),
    placements: z
      .array(
        z.object({
          id: z.string(),
          gridCol: z.number(),
          gridRow: z.number(),
          cellW: z.number(),
          cellH: z.number(),
          size: z.string().optional(),
        })
      )
      .optional(),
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
    size: z.string().optional(),
    cellW: z.number().optional(),
    cellH: z.number().optional(),
    gridCol: z.number().optional(),
    gridRow: z.number().optional(),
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
    const placements: Array<{
      id: string;
      gridCol: number;
      gridRow: number;
      cellW: number;
      cellH: number;
    }> = Array.isArray(props.placements) ? props.placements : [];
    const colsList: number[] = Array.isArray(props.gridColsList) ? props.gridColsList : [];
    const rowsList: number[] = Array.isArray(props.gridRowsList) ? props.gridRowsList : [];
    const wList: number[] = Array.isArray(props.cellWList) ? props.cellWList : [];
    const hList: number[] = Array.isArray(props.cellHList) ? props.cellHList : [];

    // 2D Bento Cell Grid Mode (iOS/Android inspired cell slots with click-through empty cells)
    if (placements.length > 0 || colsList.length > 0 || props.layoutMode === 'bento') {
      const resolvedPlacements = childIds.map((cid, idx) => {
        const keyStr = typeof cid === 'string' ? cid : (cid as any)?.id || '';
        const byObj = placements.find((p) => p.id === keyStr);
        const p = placements[idx] || byObj;
        return {
          gridCol: Number(colsList[idx] ?? p?.gridCol ?? 1),
          gridRow: Number(rowsList[idx] ?? p?.gridRow ?? idx + 1),
          cellW: Number(wList[idx] ?? p?.cellW ?? 2),
          cellH: Number(hList[idx] ?? p?.cellH ?? 2),
        };
      });

      const maxPlacedCol = resolvedPlacements.reduce(
        (acc, p) => Math.max(acc, p.gridCol + p.cellW - 1),
        isBottom ? 4 : 2
      );
      const maxPlacedRow = resolvedPlacements.reduce(
        (acc, p) => Math.max(acc, p.gridRow + p.cellH - 1),
        isBottom ? 2 : 1
      );
      const cols = isBottom
        ? Math.max(2, maxPlacedCol)
        : Math.max(2, Number(props.gridCols || 2));
      const rows = isBottom
        ? Math.max(2, Number(props.gridRows || maxPlacedRow || 2))
        : maxPlacedRow;

      const rowHeightCss = isBottom
        ? `repeat(${rows}, minmax(0, 1fr))`
        : `repeat(${rows}, minmax(112px, auto))`;

      return (
        <div
          style={{
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            gridTemplateRows: rowHeightCss,
          }}
          className={`grid gap-2.5 w-full pointer-events-none ${
            isBottom ? 'h-full items-stretch' : 'content-start items-stretch'
          }`}
        >
          {childIds.map((cid, idx) => {
            const p = resolvedPlacements[idx];
            const spanW = Math.max(1, Math.min(cols, p.cellW));
            const spanH = Math.max(1, p.cellH);
            const wingMinH = !isBottom ? spanH * 112 + (spanH - 1) * 10 : undefined;
            const style: React.CSSProperties = {
              gridColumn: `${Math.max(1, p.gridCol)} / span ${spanW}`,
              gridRow: `${Math.max(1, p.gridRow)} / span ${spanH}`,
              ...(wingMinH ? { minHeight: `${wingMinH}px` } : {}),
            };
            const childIdStr = typeof cid === 'string' ? cid : String((cid as any)?.id || idx);
            const childBasePath =
              cid && typeof cid === 'object' ? (cid as any)?.basePath : undefined;
            return (
              <div
                key={childIdStr}
                style={style}
                className="pointer-events-auto min-w-0 min-h-0 h-full"
              >
                {buildChild(childIdStr, childBasePath)}
              </div>
            );
          })}
        </div>
      );
    }

    // Legacy 1D stack fallback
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
  ...Object.entries(WIDGET_RENDERER_MAP).map(([name, View]) =>
    makeWidgetComponent(name, View)
  ),
];

export const geollmScienceCatalog = new Catalog(
  GEOLLM_SCIENCE_CATALOG_ID,
  'v0.9',
  GEOLLM_SCIENCE_COMPONENTS
);
