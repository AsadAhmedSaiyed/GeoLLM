import { create } from 'zustand';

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
  size?: string;
  cell_w?: number;
  cell_h?: number;
  grid_col?: number | null;
  grid_row?: number | null;
  span?: number;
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
  byTaskId: Record<string, TaskDashboardState>;
  isVisible: boolean;
  expandedWidget: ExpandedWidgetModal | null;
  tempGlobeOverlay: TempGlobeToolOverlay | null;

  setCurrentTaskId: (taskId: string) => void;
  setVisible: (visible: boolean) => void;
  toggleVisible: () => void;
  setExpandedWidget: (modal: ExpandedWidgetModal | null) => void;
  setTempGlobeOverlay: (overlay: TempGlobeToolOverlay | null) => void;

  setTaskLoading: (taskId: string, activeFilePath?: string | null, isRegen?: boolean) => void;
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
    activeFilePath?: string | null
  ) => void;
  setRegenError: (taskId: string, error: string) => void;
  clearRegenError: (taskId: string) => void;
  setTaskSnapshot: (
    taskId: string,
    payload: {
      fromCache: boolean;
      scientificDomain: string;
      domainTheme: DomainTheme;
      plan: DashboardPlanDTO;
      dataModel: Record<string, any>;
    }
  ) => void;
  appendA2uiMessage: (taskId: string, msg: any) => void;
  setTaskReady: (taskId: string) => void;
  setTaskError: (taskId: string, error: string) => void;
  applyActiveFilePatch: (
    taskId: string,
    filePath: string,
    activeFileBundle: Record<string, any>,
    a2uiPatches: any[],
    patchedDatasets?: Record<string, any>
  ) => void;
  consumePendingPatches: (taskId: string) => any[];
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
  byTaskId: {},
  isVisible: true,
  expandedWidget: null,
  tempGlobeOverlay: null,

  setCurrentTaskId: (taskId) => set({ currentTaskId: taskId }),
  setVisible: (visible) => set({ isVisible: visible }),
  toggleVisible: () => set((s) => ({ isVisible: !s.isVisible })),
  setExpandedWidget: (modal) => set({ expandedWidget: modal }),
  setTempGlobeOverlay: (overlay) => set({ tempGlobeOverlay: overlay }),

  setTaskLoading: (taskId, activeFilePath, isRegen = false) =>
    set((state) => {
      const prev = state.byTaskId[taskId] || DEFAULT_TASK_DASH;
      if (isRegen && prev.status === 'ready' && prev.a2uiMessages.length > 0) {
        // Atomic regeneration: preserve existing visible dashboard while replacement generates
        return {
          byTaskId: {
            ...state.byTaskId,
            [taskId]: {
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
          [taskId]: {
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

  commitDashboardAtomic: (taskId, snapshot, a2uiMessages, activeFilePath) =>
    set((state) => {
      const prev = state.byTaskId[taskId] || DEFAULT_TASK_DASH;
      return {
        byTaskId: {
          ...state.byTaskId,
          [taskId]: {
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

  setRegenError: (taskId, error) =>
    set((state) => {
      const prev = state.byTaskId[taskId] || DEFAULT_TASK_DASH;
      return {
        byTaskId: {
          ...state.byTaskId,
          [taskId]: {
            ...prev,
            isRegenerating: false,
            regenError: error,
          },
        },
      };
    }),

  clearRegenError: (taskId) =>
    set((state) => {
      const prev = state.byTaskId[taskId];
      if (!prev) return state;
      return {
        byTaskId: {
          ...state.byTaskId,
          [taskId]: {
            ...prev,
            regenError: null,
          },
        },
      };
    }),

  setTaskSnapshot: (taskId, payload) =>
    set((state) => {
      const prev = state.byTaskId[taskId] || DEFAULT_TASK_DASH;
      return {
        byTaskId: {
          ...state.byTaskId,
          [taskId]: {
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

  appendA2uiMessage: (taskId, msg) =>
    set((state) => {
      const prev = state.byTaskId[taskId] || DEFAULT_TASK_DASH;
      return {
        byTaskId: {
          ...state.byTaskId,
          [taskId]: {
            ...prev,
            a2uiMessages: [...prev.a2uiMessages, msg],
          },
        },
      };
    }),

  setTaskReady: (taskId) =>
    set((state) => {
      const prev = state.byTaskId[taskId] || DEFAULT_TASK_DASH;
      return {
        byTaskId: {
          ...state.byTaskId,
          [taskId]: {
            ...prev,
            status: 'ready',
            error: null,
            versionNonce: prev.versionNonce + 1,
          },
        },
      };
    }),

  setTaskError: (taskId, error) =>
    set((state) => {
      const prev = state.byTaskId[taskId] || DEFAULT_TASK_DASH;
      return {
        byTaskId: {
          ...state.byTaskId,
          [taskId]: {
            ...prev,
            status: 'error',
            error,
          },
        },
      };
    }),

  applyActiveFilePatch: (taskId, filePath, activeFileBundle, a2uiPatches, patchedDatasets) =>
    set((state) => {
      const prev = state.byTaskId[taskId];
      if (!prev) return state;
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
      return {
        byTaskId: {
          ...state.byTaskId,
          [taskId]: {
            ...prev,
            activeFilePath: filePath,
            dataModel: nextDataModel,
            pendingPatches: [...prev.pendingPatches, ...a2uiPatches],
            versionNonce: prev.versionNonce + 1,
          },
        },
      };
    }),

  consumePendingPatches: (taskId) => {
    const cur = get().byTaskId[taskId];
    if (!cur || cur.pendingPatches.length === 0) return [];
    const patches = cur.pendingPatches;
    set((state) => ({
      byTaskId: {
        ...state.byTaskId,
        [taskId]: {
          ...state.byTaskId[taskId],
          pendingPatches: [],
        },
      },
    }));
    return patches;
  },
}));
