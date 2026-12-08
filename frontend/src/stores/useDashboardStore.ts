import { create } from 'zustand';

export type DashboardLayoutMode = 'classic_1d' | 'bento_2d';

const LAYOUT_MODE_STORAGE_KEY = 'geollm_dashboard_layout_mode';

function readInitialLayoutMode(): DashboardLayoutMode {
  if (typeof window === 'undefined') return 'classic_1d';
  try {
    return window.localStorage.getItem(LAYOUT_MODE_STORAGE_KEY) === 'bento_2d'
      ? 'bento_2d'
      : 'classic_1d';
  } catch {
    return 'classic_1d';
  }
}

export function taskModeKey(taskId: string, mode: DashboardLayoutMode): string {
  return `${taskId}::${mode}`;
}

export type DomainTheme =
  | 'hydrology_cyan'
  | 'lidar_emerald'
  | 'thermal_coral'
  | 'spectral_violet'
  | 'terrain_amber'
  | 'ocean_teal';

export interface DynamicControlDTO {
  id: string;
  label: string;
  control_type: 'slider' | 'select' | 'toggle';
  min?: number | null;
  max?: number | null;
  step?: number | null;
  default?: any;
  unit?: string;
  options?: Array<{ label: string; value: string }>;
}

export interface DeclarativeToolDTO {
  tool_title: string;
  scientific_goal?: string;
  pipeline_op?: string;
  kernel_code?: string;
  formula?: string;
  target_layer?: string;
  secondary_layer?: string;
  unit?: string;
  controls: DynamicControlDTO[];
  action_label?: string;
}

export interface ToolConfigDTO {
  tool_mode:
    | 'threshold_mask'
    | 'band_math'
    | 'zonal_stats'
    | 'hotspot_gi'
    | 'spatial_autocorr_lisa'
    | 'layer_diff'
    | 'transect_profile'
    | 'temporal_anomaly'
    | 'pixel_probe';
  declarative_tool?: DeclarativeToolDTO | null;
  target_layer: string;
  compare_layer?: string;
  expression?: string;
  threshold_min: number;
  threshold_max: number;
  threshold_default: number;
  threshold_step: number;
  percentile_default?: number;
  transect_direction?: 'sw_ne' | 'nw_se' | 'w_e' | 's_n';
  unit: string;
  button_label: string;
  parameter_label?: string;
}

export interface WidgetSpecDTO {
  id: string;
  widget_type: string;
  title: string;
  subtitle: string;
  scope: 'task' | 'active_file';
  data_path: string;
  side?: 'left' | 'right' | 'bottom';
  order?: number;
  span?: number;
  size?: string | null;
  cell_w?: number | null;
  cell_h?: number | null;
  grid_col?: number | null;
  grid_row?: number | null;
  col_span: number;
  row_span?: number;
  min_height_px?: number | null;
  allocated_height_px?: number | null;
  allocated_width_px?: number | null;
  height_tier: 'sm' | 'md' | 'lg';
  tool_config?: ToolConfigDTO | null;
}

export interface DashboardPlanDTO {
  scientific_domain: string;
  domain_theme: DomainTheme;
  u_layout?: 'full_bottom' | 'left_bottom' | 'right_bottom' | 'pillars';
  widgets?: WidgetSpecDTO[];
  left: WidgetSpecDTO[];
  right: WidgetSpecDTO[];
  bottom_middle: WidgetSpecDTO[];
}

export interface TempGlobeOverlayLegend {
  low_color: string;
  high_color: string;
  low_label: string;
  high_label: string;
  meaning: string;
}

export interface TempGlobeToolOverlay {
  taskId: string;
  title: string;
  subtitle?: string;
  pngUrl?: string;
  bounds?: [number, number, number, number];
  coordinates?: [[number, number], [number, number], [number, number], [number, number]];
  hotspots?: Array<{
    lat: number;
    lon: number;
    z_score?: number;
    value?: number;
    label?: string;
    color?: string;
    bbox?: [number, number, number, number];
  }>;
  transectLine?: [[number, number], [number, number]];
  legend?: TempGlobeOverlayLegend;
}

export interface ExpandedWidgetModal {
  title: string;
  subtitle?: string;
  widgetType: string;
  data: any;
  domainTheme: DomainTheme;
}

export interface TaskDashboardState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  isRegenerating: boolean;
  regenError: string | null;
  fromCache: boolean;
  scientificDomain: string;
  domainTheme: DomainTheme;
  plan: DashboardPlanDTO | null;
  dataModel: Record<string, any> | null;
  a2uiMessages: any[];
  pendingPatches: any[];
  activeFilePath: string | null;
  versionNonce: number;
}

interface DashboardStoreState {
  currentTaskId: string;
  layoutMode: DashboardLayoutMode;
  byTaskId: Record<string, TaskDashboardState>;
  isVisible: boolean;
  expandedWidget: ExpandedWidgetModal | null;
  tempGlobeOverlay: TempGlobeToolOverlay | null;

  setCurrentTaskId: (taskId: string) => void;
  setLayoutMode: (mode: DashboardLayoutMode) => void;
  setVisible: (visible: boolean) => void;
  toggleVisible: () => void;
  setExpandedWidget: (modal: ExpandedWidgetModal | null) => void;
  setTempGlobeOverlay: (overlay: TempGlobeToolOverlay | null) => void;

  setTaskLoading: (
    taskId: string,
    activeFilePath?: string | null,
    isRegen?: boolean,
    mode?: DashboardLayoutMode
  ) => void;
  commitDashboardAtomic: (
    taskId: string,
    snapshot: {
      fromCache: boolean;
      scientificDomain: string;
      domainTheme: DomainTheme;
      plan: DashboardPlanDTO;
      dataModel: Record<string, any>;
    },
    a2uiMessages: any[],
    activeFilePath?: string | null,
    mode?: DashboardLayoutMode
  ) => void;
  setRegenError: (taskId: string, error: string, mode?: DashboardLayoutMode) => void;
  clearRegenError: (taskId: string, mode?: DashboardLayoutMode) => void;
  setTaskSnapshot: (
    taskId: string,
    payload: {
      fromCache: boolean;
      scientificDomain: string;
      domainTheme: DomainTheme;
      plan: DashboardPlanDTO;
      dataModel: Record<string, any>;
    },
    mode?: DashboardLayoutMode
  ) => void;
  appendA2uiMessage: (taskId: string, msg: any, mode?: DashboardLayoutMode) => void;
  setTaskReady: (taskId: string, mode?: DashboardLayoutMode) => void;
  setTaskError: (taskId: string, error: string, mode?: DashboardLayoutMode) => void;
  applyActiveFilePatch: (
    taskId: string,
    filePath: string,
    activeFileBundle: Record<string, any>,
    a2uiPatches: any[],
    patchedDatasets?: Record<string, any>
  ) => void;
  consumePendingPatches: (taskId: string, mode?: DashboardLayoutMode) => any[];
}

const DEFAULT_TASK_DASH: TaskDashboardState = {
  status: 'idle',
  error: null,
  isRegenerating: false,
  regenError: null,
  fromCache: false,
  scientificDomain: 'Geospatial Scientific Analysis',
  domainTheme: 'hydrology_cyan',
  plan: null,
  dataModel: null,
  a2uiMessages: [],
  pendingPatches: [],
  activeFilePath: null,
  versionNonce: 0,
};

export const useDashboardStore = create<DashboardStoreState>((set, get) => ({
  currentTaskId: 'task_1',
  layoutMode: readInitialLayoutMode(),
  byTaskId: {},
  isVisible: true,
  expandedWidget: null,
  tempGlobeOverlay: null,

  setCurrentTaskId: (taskId) => set({ currentTaskId: taskId }),
  setLayoutMode: (mode) => {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(LAYOUT_MODE_STORAGE_KEY, mode);
      }
    } catch {
      // Ignore storage errors in sandboxed iframes
    }
    set({ layoutMode: mode, expandedWidget: null });
  },
  setVisible: (visible) => set({ isVisible: visible }),
  toggleVisible: () => set((s) => ({ isVisible: !s.isVisible })),
  setExpandedWidget: (modal) => set({ expandedWidget: modal }),
  setTempGlobeOverlay: (overlay) => set({ tempGlobeOverlay: overlay }),

  setTaskLoading: (taskId, activeFilePath, isRegen = false, mode) =>
    set((state) => {
      const key = taskModeKey(taskId, mode || state.layoutMode);
      const prev = state.byTaskId[key] || DEFAULT_TASK_DASH;
      if (isRegen && prev.status === 'ready' && prev.a2uiMessages.length > 0) {
        // Atomic regeneration: preserve existing visible dashboard while replacement generates
        return {
          byTaskId: {
            ...state.byTaskId,
            [key]: {
              ...prev,
              isRegenerating: true,
              regenError: null,
            },
          },
        };
      }
      return {
        byTaskId: {
          ...state.byTaskId,
          [key]: {
            ...prev,
            status: 'loading',
            error: null,
            isRegenerating: false,
            regenError: null,
            a2uiMessages: [],
            pendingPatches: [],
            activeFilePath: activeFilePath ?? prev.activeFilePath,
          },
        },
      };
    }),

  commitDashboardAtomic: (taskId, snapshot, a2uiMessages, activeFilePath, mode) =>
    set((state) => {
      const key = taskModeKey(taskId, mode || state.layoutMode);
      const prev = state.byTaskId[key] || DEFAULT_TASK_DASH;
      return {
        byTaskId: {
          ...state.byTaskId,
          [key]: {
            ...prev,
            status: 'ready',
            error: null,
            isRegenerating: false,
            regenError: null,
            fromCache: snapshot.fromCache,
            scientificDomain: snapshot.scientificDomain,
            domainTheme: snapshot.domainTheme || 'hydrology_cyan',
            plan: snapshot.plan,
            dataModel: snapshot.dataModel,
            a2uiMessages,
            pendingPatches: [],
            activeFilePath:
              snapshot.dataModel?.active_file?.path || activeFilePath || prev.activeFilePath,
            versionNonce: prev.versionNonce + 1,
          },
        },
      };
    }),

  setRegenError: (taskId, error, mode) =>
    set((state) => {
      const key = taskModeKey(taskId, mode || state.layoutMode);
      const prev = state.byTaskId[key] || DEFAULT_TASK_DASH;
      return {
        byTaskId: {
          ...state.byTaskId,
          [key]: {
            ...prev,
            isRegenerating: false,
            regenError: error,
          },
        },
      };
    }),

  clearRegenError: (taskId, mode) =>
    set((state) => {
      const key = taskModeKey(taskId, mode || state.layoutMode);
      const prev = state.byTaskId[key];
      if (!prev) return state;
      return {
        byTaskId: {
          ...state.byTaskId,
          [key]: {
            ...prev,
            regenError: null,
          },
        },
      };
    }),

  setTaskSnapshot: (taskId, payload, mode) =>
    set((state) => {
      const key = taskModeKey(taskId, mode || state.layoutMode);
      const prev = state.byTaskId[key] || DEFAULT_TASK_DASH;
      return {
        byTaskId: {
          ...state.byTaskId,
          [key]: {
            ...prev,
            fromCache: payload.fromCache,
            scientificDomain: payload.scientificDomain,
            domainTheme: payload.domainTheme || 'hydrology_cyan',
            plan: payload.plan,
            dataModel: payload.dataModel,
            activeFilePath:
              payload.dataModel?.active_file?.path || prev.activeFilePath,
          },
        },
      };
    }),

  appendA2uiMessage: (taskId, msg, mode) =>
    set((state) => {
      const key = taskModeKey(taskId, mode || state.layoutMode);
      const prev = state.byTaskId[key] || DEFAULT_TASK_DASH;
      return {
        byTaskId: {
          ...state.byTaskId,
          [key]: {
            ...prev,
            a2uiMessages: [...prev.a2uiMessages, msg],
          },
        },
      };
    }),

  setTaskReady: (taskId, mode) =>
    set((state) => {
      const key = taskModeKey(taskId, mode || state.layoutMode);
      const prev = state.byTaskId[key] || DEFAULT_TASK_DASH;
      return {
        byTaskId: {
          ...state.byTaskId,
          [key]: {
            ...prev,
            status: 'ready',
            error: null,
            versionNonce: prev.versionNonce + 1,
          },
        },
      };
    }),

  setTaskError: (taskId, error, mode) =>
    set((state) => {
      const key = taskModeKey(taskId, mode || state.layoutMode);
      const prev = state.byTaskId[key] || DEFAULT_TASK_DASH;
      return {
        byTaskId: {
          ...state.byTaskId,
          [key]: {
            ...prev,
            status: 'error',
            error,
          },
        },
      };
    }),

  applyActiveFilePatch: (taskId, filePath, activeFileBundle, a2uiPatches, patchedDatasets) =>
    set((state) => {
      const nextByTaskId = { ...state.byTaskId };
      let updatedAny = false;
      for (const m of ['classic_1d', 'bento_2d'] as DashboardLayoutMode[]) {
        const key = taskModeKey(taskId, m);
        const prev = state.byTaskId[key];
        if (!prev) continue;
        updatedAny = true;
        const prevTask = prev.dataModel?.task || {};
        const nextDatasets = {
          ...(prevTask.datasets || {}),
          ...(patchedDatasets || {}),
        };
        const nextDataModel = prev.dataModel
          ? {
              ...prev.dataModel,
              active_file: activeFileBundle,
              task: {
                ...prevTask,
                datasets: nextDatasets,
                kpis: activeFileBundle.kpis || prevTask.kpis,
              },
            }
          : { active_file: activeFileBundle };
        nextByTaskId[key] = {
          ...prev,
          activeFilePath: filePath,
          dataModel: nextDataModel,
          pendingPatches: [...prev.pendingPatches, ...a2uiPatches],
          versionNonce: prev.versionNonce + 1,
        };
      }
      return updatedAny ? { byTaskId: nextByTaskId } : state;
    }),

  consumePendingPatches: (taskId, mode) => {
    const state = get();
    const key = taskModeKey(taskId, mode || state.layoutMode);
    const cur = state.byTaskId[key];
    if (!cur || cur.pendingPatches.length === 0) return [];
    const patches = cur.pendingPatches;
    set((s) => ({
      byTaskId: {
        ...s.byTaskId,
        [key]: {
          ...s.byTaskId[key],
          pendingPatches: [],
        },
      },
    }));
    return patches;
  },
}));
