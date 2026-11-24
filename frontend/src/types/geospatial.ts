// TypeScript definitions for GeoLLM geospatial analysis & raster data models.

export interface FileInfo {
  name: string;
  size_bytes?: number;
  size_mb: number;
  modified: string;
}

export interface RasterBoundsResponse {
  ok: boolean;
  bbox?: [number, number, number, number]; // [min_lon, min_lat, max_lon, max_lat]
  coordinates?: [
    [number, number], // top-left
    [number, number], // top-right
    [number, number], // bottom-right
    [number, number]  // bottom-left
  ];
  crs?: string;
  width?: number;
  height?: number;
  count?: number;
  path?: string;
  png_url?: string;
  error?: string;
}

export interface TimelineFrame {
  index?: number;
  file?: string;
  date?: string | null;
  value?: number | null;
  label?: string;
  png_url?: string;
  gif_url?: string;
  raster_path?: string;
  bbox?: [number, number, number, number];
  [key: string]: unknown;
}

export interface TimelinePayload {
  dates?: string[];
  series_values?: number[];
  frames: TimelineFrame[];
  gif_url?: string;
  metric_name?: string;
  title?: string;
  unit?: string;
  bbox?: [number, number, number, number];
  coordinates?: [
    [number, number],
    [number, number],
    [number, number],
    [number, number]
  ];
  [key: string]: unknown;
}

export interface FileHudOpenUICard {
  id: string;
  title: string;
  openui: string;
}

export interface FileHudVectorOption {
  id: string;
  name: string;
  label: string;
  url: string;
}

export interface FileHudControlsSpec {
  is_classified: boolean;
  classes: Array<RasterClassItem & { pct?: number }>;
  continuous_range?: {
    min: number;
    max: number;
    p02: number;
    p98: number;
    units?: string;
  } | null;
  band_count: number;
  active_band: number;
  band_descriptions: string[];
  wavelengths_nm: number[];
  is_hyperspectral: boolean;
  vectors: FileHudVectorOption[];
  nodata_pct: number;
}

export interface FileHudResponse {
  ok: boolean;
  task_id: string;
  file_name: string;
  path: string;
  openui_cards: FileHudOpenUICard[];
  xai: {
    formula: string;
    threshold: string;
    crs: string;
    resolution_m: number;
    confidence: string;
    vision_verdict: string;
    limitation: string;
    nodata_pct: number;
  };
  controls: FileHudControlsSpec;
  error?: string;
}

export interface ExplainPixelResponse {
  ok: boolean;
  inside: boolean;
  lon?: number;
  lat?: number;
  file_name?: string;
  is_nodata?: boolean;
  value?: number | null;
  units?: string;
  class_label?: string | null;
  neighborhood_mean?: number | null;
  relative_position_pct?: number | null;
  formula?: string;
  threshold?: string;
  caveat?: string;
  error?: string;
}

export interface Building3DItem {
  name?: string;
  u_v: [number, number][];
  base_m: number;
  height_m: number;
}

export interface Terrain3DPayload {
  elevations: number[];
  hillshade?: number[];
  width: number;
  height: number;
  orthophoto_url?: string;
  buildings_3d?: Building3DItem[];
  min_elevation_m: number;
  max_elevation_m: number;
  elevation_range_m: number;
  is_lidar?: boolean;
  source?: string;
  default_surface?: string;
  cell_size_m?: [number, number];
  crs?: string;
  [key: string]: unknown;
}

export interface SupervisorChatMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp?: number;
}

export interface SupervisorChatResponse {
  reply: string;
  is_run_job: boolean;
  proposed_job?: string;
  error?: string;
}

export interface RasterClassItem {
  value: number;
  label: string;
  color: string;
}

export interface RasterNumericStats {
  min: number;
  max: number;
  mean: number;
  median: number;
  p02: number;
  p98: number;
}

export interface RasterStatsResponse {
  ok: boolean;
  file_name?: string;
  path?: string;
  band?: number;
  band_count?: number;
  band_description?: string;
  artifact_description?: string;
  units?: string;
  crs?: string;
  width?: number;
  height?: number;
  is_classified?: boolean;
  classes?: RasterClassItem[];
  recommended_cmap?: string;
  stats?: RasterNumericStats;
  error?: string;
}

export interface RasterPixelResponse {
  ok: boolean;
  inside: boolean;
  value?: number | null;
  is_nodata?: boolean;
  row?: number;
  col?: number;
  units?: string;
  band?: number;
  error?: string;
}

export interface FileInspectResponse {
  ok: boolean;
  filename?: string;
  path?: string;
  size_mb?: number;
  extension?: string;
  category?: 'raster' | 'lidar' | 'vector' | 'image' | 'other';
  crs?: string;
  width?: number;
  height?: number;
  count?: number;
  dtypes?: string[];
  nodata?: number | null;
  bounds_wgs84?: [number, number, number, number] | null;
  png_url?: string;
  point_count?: number;
  version?: string;
  feature_count?: number;
  geometry_types?: string[];
  format?: string;
  mode?: string;
  error?: string;
}

