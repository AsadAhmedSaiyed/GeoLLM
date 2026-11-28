import React, { useState, useEffect, useRef, useCallback, useMemo, memo } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

if (typeof maplibregl.setWorkerUrl === 'function') {
  maplibregl.setWorkerUrl(maplibreWorkerUrl);
}
import { TaskState } from '@/types/task';
import { ArtifactItem } from '@/types/sse';
import {
  FileHudVectorOption,
  ExplainPixelResponse,
  TimelineFrame,
} from '@/types/geospatial';
import { api } from '@/services/api';
import { A2UIBentoHost, type ScientificToolResult } from '@/components/a2ui/A2UIBentoHost';
import type { GeoHudAction } from '@/components/a2ui/geollmCatalog';
import {
  SquareDashedMousePointer,
  Satellite,
  Zap,
  X,
  Info,
  Layers,
  Search,
  ChevronDown,
  ChevronUp,
  Download,
  Image as ImageIcon,
  FileText,
  Map as MapIcon,
  Loader2,
  AlertTriangle,
  Eye,
  ShieldCheck,
} from 'lucide-react';

export interface GlobeViewProps {
  tasks: Record<string, TaskState>;
  activeTaskId?: string;
  activeWorkspaceName?: string;
  isConsoleOpen?: boolean;
  onAskAboutFile?: (prompt: string) => void;
  onOpenStacSearchWithAoi?: (bbox: number[]) => void;
  onSendAoiToTask?: (bbox: number[], taskId: string) => void;
  pendingOverlay?: string | ArtifactItem | null;
  onPendingOverlayConsumed?: () => void;
  onPreviewArtifact?: (artifact: string | ArtifactItem) => void;
  focusOutputsNonce?: number;
  flyToBbox?: number[] | null;
  onOpenTerrain3D?: (taskId: string) => void;
}

interface ActiveOverlayLayer {
  id: string;
  title: string;
  taskId?: string;
  bbox?: [number, number, number, number];
  crs?: string;
  fullPath?: string;
}

function bboxesOverlap(
  a?: [number, number, number, number],
  b?: [number, number, number, number]
): boolean {
  if (!a || !b || a.length < 4 || b.length < 4) return false;
  const eps = 1e-6;
  return a[0] < b[2] - eps && a[2] > b[0] + eps && a[1] < b[3] - eps && a[3] > b[1] + eps;
}

function getArtifactMeta(art: string | ArtifactItem, taskId: string) {
  const rawName = typeof art === 'string' ? art : art.name || art.path || '';
  const filename = rawName.replace(/\\/g, '/').split('/').pop() || rawName;
  const artUrl = typeof art === 'string' ? null : art.url || art.path || null;
  const fullPath = artUrl || rawName;
  const lower = filename.toLowerCase();
  const isTiff = lower.endsWith('.tif') || lower.endsWith('.tiff');
  const isPng = lower.endsWith('.png') || lower.endsWith('.svg');
  const downloadUrl =
    artUrl && (artUrl.startsWith('http://') || artUrl.startsWith('https://') || artUrl.startsWith('/'))
      ? artUrl
      : `/runs/${encodeURIComponent(taskId)}/outputs/${encodeURIComponent(filename)}`;
  return { rawName, filename, fullPath, lower, isTiff, isPng, downloadUrl };
}

function filterWorkspaceOutputs(
  artifacts: Array<string | ArtifactItem>,
  timelineFrames?: string[]
): Array<string | ArtifactItem> {
  const frameSet = new Set(
    (timelineFrames || []).map((f) => f.replace(/\\/g, '/').split('/').pop()?.toLowerCase() || '')
  );
  const hasTimeSeries =
    frameSet.size > 0 ||
    artifacts.some((art) => {
      const name = (typeof art === 'string' ? art : art.name || '').toLowerCase();
      return name.endsWith('.gif') || name.endsWith('timeline.json');
    });

  return artifacts.filter((art) => {
    const raw = typeof art === 'string' ? art : art.name || art.path || '';
    const basename = raw.replace(/\\/g, '/').split('/').pop() || raw;
    const lower = basename.toLowerCase();
    if (!lower) return false;
    if (lower.endsWith('.gif')) return false;
    if (frameSet.has(lower)) return false;
    if (hasTimeSeries && /^(?:thematic_)?frame_\d+\.(png|jpg|jpeg|webp)$/i.test(basename)) {
      return false;
    }
    return true;
  });
}

export const GlobeView: React.FC<GlobeViewProps> = memo(function GlobeView({
  tasks = {},
  activeTaskId = 'task_1',
  activeWorkspaceName = '',
  isConsoleOpen = false,
  onAskAboutFile,
  onOpenStacSearchWithAoi,
  onSendAoiToTask,
  pendingOverlay,
  onPendingOverlayConsumed,
  onPreviewArtifact,
  focusOutputsNonce = 0,
  flyToBbox = null,
  onOpenTerrain3D,
}) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<maplibregl.Map | null>(null);
  const requestSeqRef = useRef<number>(0);

  const [aoiMode, setAoiMode] = useState(false);
  const [selectedBbox, setSelectedBbox] = useState<number[] | null>(null);
  const [aoiAreaKm2, setAoiAreaKm2] = useState<string | null>(null);
  const [activeLayers, setActiveLayers] = useState<ActiveOverlayLayer[]>([]);
  const [layerOpacity, setLayerOpacity] = useState<number>(0.85);
  const [showInspector, setShowInspector] = useState<boolean>(false);
  const [overlaysCollapsed, setOverlaysCollapsed] = useState<boolean>(false);
  const [overlayLoadingId, setOverlayLoadingId] = useState<string | null>(null);
  const [overlayError, setOverlayError] = useState<string | null>(null);
  const [rasterCmap, setRasterCmap] = useState<string>('viridis');
  const rasterCmapRef = useRef<string>('viridis');
  rasterCmapRef.current = rasterCmap;
  const [rasterStretch, setRasterStretch] = useState<{ vmin?: number; vmax?: number }>({});

  const [fileTab, setFileTab] = useState<'all' | 'rasters' | 'images' | 'data'>('all');
  const [hiddenClasses, setHiddenClasses] = useState<number[]>([]);
  const [maskBelow, setMaskBelow] = useState<number | null>(null);
  const [maskAbove, setMaskAbove] = useState<number | null>(null);
  const [activeBand, setActiveBand] = useState<number>(1);
  const [highlightNodata, setHighlightNodata] = useState<boolean>(false);
  const [activeVectorIds, setActiveVectorIds] = useState<string[]>([]);
  const activeVectorIdsRef = useRef<string[]>([]);
  activeVectorIdsRef.current = activeVectorIds;
  const [explainMode, setExplainMode] = useState<boolean>(false);
  const [explainLoading, setExplainLoading] = useState<boolean>(false);
  const [explainedPixel, setExplainedPixel] = useState<ExplainPixelResponse | null>(null);
  const [probeAllLayers, setProbeAllLayers] = useState<Array<{ file: string; title: string; value: number; unit: string }>>([]);
  const [profileDrawMode, setProfileDrawMode] = useState<boolean>(false);
  const profilePointsRef = useRef<Array<[number, number]>>([]);
  const [scientificResult, setScientificResult] = useState<ScientificToolResult | null>(null);
  const featureFlagMarkerRef = useRef<maplibregl.Marker | null>(null);
  const featurePinnedRef = useRef<boolean>(false);
  const pendingAoiRef = useRef<boolean>(false);
  const [analysisOverlay, setAnalysisOverlay] = useState<{ png: string; bbox: number[] } | null>(null);

  // Render / clear the georeferenced result map of the last analysis recipe on the globe
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const sid = 'analysis-result-src';
    const lid = 'analysis-result-layer';
    const remove = () => {
      if (map.getLayer(lid)) map.removeLayer(lid);
      if (map.getSource(sid)) map.removeSource(sid);
    };
    remove();
    if (!analysisOverlay) return;
    const [w, s, e, n] = analysisOverlay.bbox;
    map.addSource(sid, {
      type: 'image',
      url: analysisOverlay.png,
      coordinates: [
        [w, n],
        [e, n],
        [e, s],
        [w, s],
      ],
    });
    map.addLayer({ id: lid, type: 'raster', source: sid, paint: { 'raster-opacity': 0.85, 'raster-fade-duration': 0 } });
    return remove;
  }, [analysisOverlay]);

  const runZonalForBbox = useCallback(
    (bbox: number[]) => {
      const targetPath = activeLayersRef.current[0]?.fullPath;
      if (!targetPath) {
        setScientificResult({ kind: 'error', message: 'Select a raster layer first.' });
        return;
      }
      setScientificResult({ kind: 'loading', label: 'Computing zonal statistics & vector exposure...' });
      fetch(
        `/api/raster/filtered_stats?path=${encodeURIComponent(targetPath)}&band=${activeBand}&bbox=${bbox.join(',')}&task_id=${encodeURIComponent(activeTaskId)}`
      )
        .then((r) => r.json())
        .then((d) => {
          if (d?.ok) setScientificResult({ kind: 'zonal', ...d });
          else setScientificResult({ kind: 'error', message: d?.error || 'Zonal calculation failed.' });
        })
        .catch(() => setScientificResult({ kind: 'error', message: 'Zonal calculation failed.' }));
    },
    [activeTaskId, activeBand]
  );

  useEffect(() => {
    if (pendingAoiRef.current && selectedBbox && selectedBbox.length >= 4) {
      pendingAoiRef.current = false;
      runZonalForBbox(selectedBbox);
    }
  }, [selectedBbox, runZonalForBbox]);
  const [stopPlaybackNonce, setStopPlaybackNonce] = useState<number>(0);

  const showFeatureHighlight = useCallback(
    (
      opts: { lat?: number; lon?: number; bbox?: number[]; label?: string; value?: number; unit?: string },
      pinned: boolean = false
    ) => {
      const map = mapInstanceRef.current;
      if (!map) return;

      let centerLon = typeof opts.lon === 'number' ? opts.lon : undefined;
      let centerLat = typeof opts.lat === 'number' ? opts.lat : undefined;
      let polyCoords: [number, number][] | null = null;

      if (Array.isArray(opts.bbox) && opts.bbox.length >= 4) {
        const [w, s, e, n] = opts.bbox.map(Number);
        centerLon = (w + e) / 2;
        centerLat = (s + n) / 2;
        polyCoords = [
          [w, s],
          [e, s],
          [e, n],
          [w, n],
          [w, s],
        ];
      } else if (centerLon !== undefined && centerLat !== undefined) {
        // Compute a proportional polygon footprint around the coordinate (from area_ha if available)
        const areaHa = typeof opts.value === 'number' && opts.unit === 'ha' && opts.value > 0 ? opts.value : 4;
        const radiusM = Math.max(140, Math.min(2500, Math.sqrt((areaHa * 10000) / Math.PI)));
        const dLat = radiusM / 111132.92;
        const dLon = radiusM / (111412.84 * Math.max(0.15, Math.cos((centerLat * Math.PI) / 180)));
        const pts: [number, number][] = [];
        const sides = 24;
        for (let i = 0; i <= sides; i++) {
          const ang = (i / sides) * Math.PI * 2;
          pts.push([centerLon + Math.cos(ang) * dLon, centerLat + Math.sin(ang) * dLat]);
        }
        polyCoords = pts;
      }

      if (centerLon === undefined || centerLat === undefined) return;
      if (pinned) featurePinnedRef.current = true;

      // 1. Render glowing polygon on MapLibre
      const fc: any = {
        type: 'FeatureCollection',
        features: polyCoords
          ? [
              {
                type: 'Feature',
                properties: { label: opts.label || '' },
                geometry: { type: 'Polygon', coordinates: [polyCoords] },
              },
            ]
          : [],
      };
      const existingSrc = map.getSource('feature-highlight-source') as maplibregl.GeoJSONSource | undefined;
      if (existingSrc) {
        existingSrc.setData(fc);
      } else {
        map.addSource('feature-highlight-source', { type: 'geojson', data: fc });
        map.addLayer({
          id: 'feature-highlight-fill',
          type: 'fill',
          source: 'feature-highlight-source',
          paint: { 'fill-color': '#f59e0b', 'fill-opacity': 0.28 },
        });
        map.addLayer({
          id: 'feature-highlight-outline',
          type: 'line',
          source: 'feature-highlight-source',
          paint: { 'line-color': '#fbbf24', 'line-width': 2.5 },
        });
      }

      // 2. Render crisp Flag Marker badge on the globe
      if (featureFlagMarkerRef.current) {
        featureFlagMarkerRef.current.remove();
        featureFlagMarkerRef.current = null;
      }
      const el = document.createElement('div');
      el.style.cssText =
        'display:flex;align-items:center;gap:5px;padding:3px 8px;border-radius:6px;background:#0f172a;border:1.5px solid #fbbf24;color:#fef3c7;font-size:11px;font-weight:600;box-shadow:0 4px 14px rgba(0,0,0,0.65);pointer-events:none;white-space:nowrap;';
      const shortLbl = String(opts.label || 'Selected Spot').slice(0, 38);
      const valBadge =
        typeof opts.value === 'number' ? ` · ${opts.value.toLocaleString(undefined, { maximumFractionDigits: 2 })}${opts.unit ? ' ' + opts.unit : ''}` : '';
      el.innerHTML = `<span style="color:#fbbf24;font-size:12px;">⚑</span><span>${shortLbl}${valBadge}</span>`;
      featureFlagMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([centerLon, centerLat])
        .addTo(map);
    },
    []
  );

  const clearFeatureHighlight = useCallback((force: boolean = false) => {
    if (!force && featurePinnedRef.current) return;
    featurePinnedRef.current = false;
    if (featureFlagMarkerRef.current) {
      featureFlagMarkerRef.current.remove();
      featureFlagMarkerRef.current = null;
    }
    const map = mapInstanceRef.current;
    const src = map?.getSource('feature-highlight-source') as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData({ type: 'FeatureCollection', features: [] });
    }
  }, []);

  const clearAoi = () => {
    setSelectedBbox(null);
    setAoiAreaKm2(null);
    setAoiMode(false);
    const map = mapInstanceRef.current;
    if (map) {
      map.getCanvas().style.cursor = '';
      const source = map.getSource('aoi-source') as maplibregl.GeoJSONSource | undefined;
      if (source) {
        source.setData({ type: 'FeatureCollection', features: [] });
      }
    }
  };

  // Initialize MapLibre 3D Globe + ResizeObserver for smooth ResizablePanel dragging
  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (mapInstanceRef.current) return;

    let resizeObserver: ResizeObserver | null = null;
    let rafId: number | null = null;

    try {
      const map = new maplibregl.Map({
        container: mapContainerRef.current,
        canvasContextAttributes: { preserveDrawingBuffer: true },
        fadeDuration: 0,
        style: {
          version: 8,
          sources: {
            'satellite-tiles': {
              type: 'raster',
              tiles: [
                'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
              ],
              tileSize: 256,
              attribution: 'Esri, Maxar, Earthstar Geographics',
            },
          },
          layers: [
            {
              id: 'satellite-basemap',
              type: 'raster',
              source: 'satellite-tiles',
              minzoom: 0,
              maxzoom: 19,
            },
          ],
          sky: {
            'sky-color': '#0B1015',
            'sky-horizon-blend': 0.6,
            'horizon-color': '#1E2C33',
            'horizon-fog-blend': 0.8,
            'fog-color': '#080E13',
            'fog-ground-blend': 0.5,
          },
        } as maplibregl.StyleSpecification,
        center: [55.27, 25.2],
        zoom: 3.2,
        pitch: 25,
        bearing: 0,
      });

      map.on('style.load', () => {
        try {
          if (typeof map.setProjection === 'function') {
            map.setProjection({ type: 'globe' });
          }
        } catch (e) {
          console.warn('Globe projection fallback:', e);
        }

        map.addSource('aoi-source', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        });

        map.addLayer({
          id: 'aoi-fill',
          type: 'fill',
          source: 'aoi-source',
          paint: {
            'fill-color': '#0F766E',
            'fill-opacity': 0.25,
          },
        });

        map.addLayer({
          id: 'aoi-stroke',
          type: 'line',
          source: 'aoi-source',
          paint: {
            'line-color': '#14B8A6',
            'line-width': 2.5,
            'line-dasharray': [2, 1],
          },
        });
      });

      map.addControl(
        new maplibregl.NavigationControl({ visualizePitch: true }),
        'bottom-right'
      );

      mapInstanceRef.current = map;

      resizeObserver = new ResizeObserver(() => {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          mapInstanceRef.current?.resize();
        });
      });
      resizeObserver.observe(mapContainerRef.current);
    } catch (err) {
      console.error('Failed to initialize 3D Globe:', err);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []);

  // Handle ESC key to clear AOI or cancel draw mode
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (aoiMode) {
          setAoiMode(false);
          if (mapInstanceRef.current) {
            mapInstanceRef.current.getCanvas().style.cursor = '';
          }
        } else if (selectedBbox) {
          clearAoi();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [aoiMode, selectedBbox]);

  // Handle Interactive AOI Drag Selection
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    let startCoord: [number, number] | null = null;
    let isDrawing = false;

    const onMouseDown = (e: maplibregl.MapMouseEvent) => {
      if (!aoiMode) return;
      if (e.originalEvent.button !== 0) return;
      isDrawing = true;
      startCoord = [e.lngLat.lng, e.lngLat.lat];
      map.getCanvas().style.cursor = 'crosshair';
      e.preventDefault();
    };

    const onMouseMove = (e: maplibregl.MapMouseEvent) => {
      if (!isDrawing || !startCoord) return;
      const curCoord: [number, number] = [e.lngLat.lng, e.lngLat.lat];
      const minX = Math.min(startCoord[0], curCoord[0]);
      const maxX = Math.max(startCoord[0], curCoord[0]);
      const minY = Math.min(startCoord[1], curCoord[1]);
      const maxY = Math.max(startCoord[1], curCoord[1]);

      const source = map.getSource('aoi-source') as maplibregl.GeoJSONSource | undefined;
      if (source) {
        source.setData({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [minX, minY],
                    [maxX, minY],
                    [maxX, maxY],
                    [minX, maxY],
                    [minX, minY],
                  ],
                ],
              },
            },
          ],
        });
      }
    };

    const onMouseUp = (e: maplibregl.MapMouseEvent) => {
      if (!isDrawing || !startCoord) return;
      isDrawing = false;
      const curCoord: [number, number] = [e.lngLat.lng, e.lngLat.lat];
      const minX = Math.min(startCoord[0], curCoord[0]);
      const maxX = Math.max(startCoord[0], curCoord[0]);
      const minY = Math.min(startCoord[1], curCoord[1]);
      const maxY = Math.max(startCoord[1], curCoord[1]);

      if (Math.abs(maxX - minX) > 0.005 && Math.abs(maxY - minY) > 0.005) {
        const bbox = [
          parseFloat(minX.toFixed(5)),
          parseFloat(minY.toFixed(5)),
          parseFloat(maxX.toFixed(5)),
          parseFloat(maxY.toFixed(5)),
        ];
        setSelectedBbox(bbox);

        const midLat = (minY + maxY) / 2;
        const widthKm =
          Math.abs(maxX - minX) * 111.32 * Math.cos((midLat * Math.PI) / 180);
        const heightKm = Math.abs(maxY - minY) * 110.574;
        const area = (widthKm * heightKm).toFixed(2);
        setAoiAreaKm2(area);
      }
      setAoiMode(false);
      map.getCanvas().style.cursor = '';
    };

    map.on('mousedown', onMouseDown);
    map.on('mousemove', onMouseMove);
    map.on('mouseup', onMouseUp);

    return () => {
      map.off('mousedown', onMouseDown);
      map.off('mousemove', onMouseMove);
      map.off('mouseup', onMouseUp);
    };
  }, [aoiMode]);

  const activeLayersRef = useRef<ActiveOverlayLayer[]>([]);
  const layerOpacityRef = useRef<number>(layerOpacity);
  layerOpacityRef.current = layerOpacity;

  const currentTaskState = tasks[activeTaskId];
  const workspaceOutputs = useMemo(
    () =>
      filterWorkspaceOutputs(
        currentTaskState?.artifacts || [],
        currentTaskState?.timelineFrames
      ),
    [currentTaskState?.artifacts, currentTaskState?.timelineFrames]
  );

  // Reset mounted overlays, vectors, timeline layer & HUD state when switching workspaces
  useEffect(() => {
    requestSeqRef.current += 1;
    setOverlayLoadingId(null);
    setOverlayError(null);
    setRasterCmap('viridis');
    rasterCmapRef.current = 'viridis';
    setFileTab('all');
    setHiddenClasses([]);
    setMaskBelow(null);
    setMaskAbove(null);
    setActiveBand(1);
    setHighlightNodata(false);
    setExplainMode(false);
    setExplainedPixel(null);

    const map = mapInstanceRef.current;
    if (map) {
      activeLayersRef.current.forEach((old) => {
        if (map.getLayer(old.id)) map.removeLayer(old.id);
        const oldSrc = `src-${old.id}`;
        if (map.getSource(oldSrc)) map.removeSource(oldSrc);
      });
      if (map.getLayer('timeline-aoi-border')) map.removeLayer('timeline-aoi-border');
      if (map.getSource('src-timeline-aoi-border')) map.removeSource('src-timeline-aoi-border');
      if (map.getLayer('timeline-anim-layer')) map.removeLayer('timeline-anim-layer');
      if (map.getSource('src-timeline-anim-layer')) map.removeSource('src-timeline-anim-layer');
      activeVectorIdsRef.current.forEach((vid) => {
        if (map.getLayer(`vec-fill-${vid}`)) map.removeLayer(`vec-fill-${vid}`);
        if (map.getLayer(`vec-line-${vid}`)) map.removeLayer(`vec-line-${vid}`);
        if (map.getLayer(`vec-pt-${vid}`)) map.removeLayer(`vec-pt-${vid}`);
        if (map.getSource(`src-vec-${vid}`)) map.removeSource(`src-vec-${vid}`);
      });
    }
    activeLayersRef.current = [];
    activeVectorIdsRef.current = [];
    setActiveLayers([]);
    setActiveVectorIds([]);
  }, [activeTaskId]);

  // "See Outputs" trigger from chat panel: expand Analysis Overlays & zoom globe to workspace location
  useEffect(() => {
    if (!focusOutputsNonce) return;
    setOverlaysCollapsed(false);

    const mounted = activeLayersRef.current.find(
      (l) => l.taskId === activeTaskId && l.bbox
    );
    if (mounted?.bbox) {
      const map = mapInstanceRef.current;
      if (map) {
        map.fitBounds(
          [
            [mounted.bbox[0], mounted.bbox[1]],
            [mounted.bbox[2], mounted.bbox[3]],
          ],
          { padding: 80, duration: 1200 }
        );
      }
      return;
    }

    const firstTiff = workspaceOutputs.find(
      (art) => getArtifactMeta(art, activeTaskId).isTiff
    );
    if (firstTiff) {
      void loadGeoTiffOverlay(firstTiff);
    }
  }, [focusOutputsNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // VLM inspection fly-to directive
  useEffect(() => {
    if (!flyToBbox || flyToBbox.length < 4) return;
    const map = mapInstanceRef.current;
    if (!map) return;
    map.fitBounds(
      [
        [flyToBbox[0], flyToBbox[1]],
        [flyToBbox[2], flyToBbox[3]],
      ],
      { padding: 100, duration: 1500 }
    );
  }, [flyToBbox]);

  // Load or replace a GeoTIFF overlay on the globe (replaces overlapping rasters at the same location)
  const loadGeoTiffOverlay = useCallback(
    async (art: string | ArtifactItem, taskIdOverride?: string) => {
      const map = mapInstanceRef.current;
      if (!map) return;

      const tid = taskIdOverride || activeTaskId;
      const { filename, fullPath, isTiff } = getArtifactMeta(art, tid);
      if (!isTiff || !fullPath) {
        setOverlayError(`Unsupported raster format: ${filename || 'unknown'}`);
        return;
      }

      const layerId = `overlay-${tid}-${filename.replace(/[^a-zA-Z0-9]/g, '_')}`;
      const sourceId = `src-${layerId}`;
      const seq = ++requestSeqRef.current;
      setOverlayLoadingId(layerId);
      setOverlayError(null);

      try {
        const data = await api.getRasterBounds(fullPath);
        if (seq !== requestSeqRef.current) return;

        if (!data.ok || !data.coordinates) {
          setOverlayError(data.error || `Could not load raster bounds for ${filename}`);
          return;
        }

        // Remove any previously mounted overlay at the same/overlapping location
        const toRemove = activeLayersRef.current.filter(
          (l) => l.id === layerId || bboxesOverlap(l.bbox, data.bbox)
        );
        toRemove.forEach((old) => {
          if (map.getLayer(old.id)) map.removeLayer(old.id);
          const oldSrc = `src-${old.id}`;
          if (map.getSource(oldSrc)) map.removeSource(oldSrc);
        });

        if (map.getLayer(layerId)) map.removeLayer(layerId);
        if (map.getSource(sourceId)) map.removeSource(sourceId);

        // Remove any active time-series animation layer & AOI border so the clicked GeoTIFF never overlaps with animation
        if (map.getLayer('timeline-aoi-border')) map.removeLayer('timeline-aoi-border');
        if (map.getSource('src-timeline-aoi-border')) map.removeSource('src-timeline-aoi-border');
        if (map.getLayer('timeline-anim-layer')) map.removeLayer('timeline-anim-layer');
        if (map.getSource('src-timeline-anim-layer')) map.removeSource('src-timeline-anim-layer');
        setStopPlaybackNonce((n) => n + 1);

        const pngUrl = api.getRasterPngUrl(fullPath, { cmap: rasterCmapRef.current });
        setAnalysisOverlay(null);
        map.addSource(sourceId, {
          type: 'image',
          url: pngUrl,
          coordinates: data.coordinates,
        });

        map.addLayer({
          id: layerId,
          type: 'raster',
          source: sourceId,
          paint: {
            'raster-opacity': layerOpacityRef.current,
            'raster-fade-duration': 300,
          },
        });

        setActiveLayers((prev) => {
          const next = [
            ...prev.filter((l) => l.id !== layerId && !bboxesOverlap(l.bbox, data.bbox)),
            {
              id: layerId,
              title: filename,
              taskId: tid,
              bbox: data.bbox,
              crs: data.crs,
              fullPath,
            },
          ];
          activeLayersRef.current = next;
          return next;
        });

        if (data.bbox) {
          map.fitBounds(
            [
              [data.bbox[0], data.bbox[1]],
              [data.bbox[2], data.bbox[3]],
            ],
            { padding: 80, duration: 1200 }
          );
        }
      } catch (err) {
        if (seq === requestSeqRef.current) {
          const msg = err instanceof Error ? err.message : `Failed to load ${filename}`;
          setOverlayError(msg);
          console.warn('Could not overlay raster:', filename, err);
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setOverlayLoadingId(null);
        }
      }
    },
    [activeTaskId]
  );

  // Auto-load the primary thematic GeoTIFF when switching to or finishing a workspace with outputs
  const autoMountedTaskRef = useRef<string | null>(null);
  useEffect(() => {
    if (activeLayers.length > 0) return;
    if (autoMountedTaskRef.current === `${activeTaskId}:${workspaceOutputs.length}`) return;

    const tiffItems = workspaceOutputs.filter((art) => getArtifactMeta(art, activeTaskId).isTiff);
    if (tiffItems.length === 0) return;

    // Prefer thematic outputs (change, transition, landcover, accumulation, corridor, index) over raw rgb_frame base maps
    const primaryTiff =
      tiffItems.find((art) => {
        const fn = getArtifactMeta(art, activeTaskId).filename.toLowerCase();
        return !fn.includes('rgb_frame') && !fn.includes('truecolor_frame');
      }) || tiffItems[0];

    if (primaryTiff) {
      autoMountedTaskRef.current = `${activeTaskId}:${workspaceOutputs.length}`;
      void loadGeoTiffOverlay(primaryTiff);
    }
  }, [activeTaskId, workspaceOutputs, activeLayers.length, loadGeoTiffOverlay]);

  const primaryLayerPath = useMemo(() => {
    const match = activeLayers.find(
      (l) =>
        l.id.startsWith(`overlay-${activeTaskId}-`) ||
        Boolean(l.fullPath?.includes(`/${activeTaskId}/`)) ||
        Boolean(l.fullPath?.includes(`\\${activeTaskId}\\`))
    );
    return match?.fullPath || null;
  }, [activeLayers, activeTaskId]);

  // Reset file-specific filter controls whenever a new GeoTIFF is selected
  useEffect(() => {
    setHiddenClasses([]);
    setMaskBelow(null);
    setMaskAbove(null);
    setRasterStretch({});
    setActiveBand(1);
    setHighlightNodata(false);
    setExplainedPixel(null);
    clearFeatureHighlight(true);
  }, [primaryLayerPath, clearFeatureHighlight]);

  const surfaceVersion = currentTaskState?.surfaceVersion || 0;

  const updateActiveRasterImage = useCallback(
    (overrides?: {
      cmap?: string;
      vmin?: number;
      vmax?: number;
      band?: number;
      hideClasses?: number[];
      maskBelow?: number | null;
      maskAbove?: number | null;
      highlightNodata?: boolean;
    }) => {
      const map = mapInstanceRef.current;
      if (!map || activeLayersRef.current.length === 0) return;
      const active = activeLayersRef.current[0];
      if (!active || !active.fullPath) return;

      const sourceId = `src-${active.id}`;
      const source = map.getSource(sourceId) as maplibregl.ImageSource | undefined;
      if (source && typeof source.updateImage === 'function') {
        const nextHidden =
          overrides?.hideClasses !== undefined ? overrides.hideClasses : hiddenClasses;
        const nextBelow =
          overrides?.maskBelow !== undefined ? overrides.maskBelow : maskBelow;
        const nextAbove =
          overrides?.maskAbove !== undefined ? overrides.maskAbove : maskAbove;
        const nextHighlight =
          overrides?.highlightNodata !== undefined
            ? overrides.highlightNodata
            : highlightNodata;

        const newUrl = api.getRasterPngUrl(active.fullPath, {
          cmap: overrides?.cmap ?? rasterCmap,
          vmin: overrides?.vmin !== undefined ? overrides.vmin : rasterStretch.vmin,
          vmax: overrides?.vmax !== undefined ? overrides.vmax : rasterStretch.vmax,
          band: overrides?.band ?? activeBand,
          hideClasses: nextHidden.length > 0 ? nextHidden : undefined,
          maskBelow: nextBelow,
          maskAbove: nextAbove,
          highlightNodata: nextHighlight,
        });
        source.updateImage({ url: newUrl });
      }
    },
    [rasterCmap, rasterStretch, activeBand, hiddenClasses, maskBelow, maskAbove, highlightNodata]
  );

  const handleColormapChange = (cmap: string) => {
    setRasterCmap(cmap);
    updateActiveRasterImage({ cmap });
  };

  const handleStretchChange = (vmin: number, vmax: number) => {
    setRasterStretch({ vmin, vmax });
    updateActiveRasterImage({ vmin, vmax });
  };

  const handleToggleClass = (classValue: number) => {
    const next = hiddenClasses.includes(classValue)
      ? hiddenClasses.filter((v) => v !== classValue)
      : [...hiddenClasses, classValue];
    setHiddenClasses(next);
    updateActiveRasterImage({ hideClasses: next });
  };

  const handleMaskRangeChange = (below: number | null, above: number | null) => {
    setMaskBelow(below);
    setMaskAbove(above);
    updateActiveRasterImage({ maskBelow: below, maskAbove: above });
  };

  const handleBandChange = (band: number) => {
    setActiveBand(band);
    updateActiveRasterImage({ band });
  };

  const handleToggleHighlightNodata = () => {
    const next = !highlightNodata;
    setHighlightNodata(next);
    updateActiveRasterImage({ highlightNodata: next });
  };

  const handleToggleVector = useCallback(async (vec: FileHudVectorOption) => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const srcId = `src-vec-${vec.id}`;
    const fillId = `vec-fill-${vec.id}`;
    const lineId = `vec-line-${vec.id}`;
    const ptId = `vec-pt-${vec.id}`;

    if (activeVectorIdsRef.current.includes(vec.id)) {
      if (map.getLayer(ptId)) map.removeLayer(ptId);
      if (map.getLayer(lineId)) map.removeLayer(lineId);
      if (map.getLayer(fillId)) map.removeLayer(fillId);
      if (map.getSource(srcId)) map.removeSource(srcId);
      setActiveVectorIds((prev) => prev.filter((id) => id !== vec.id));
      return;
    }

    try {
      const res = await fetch(vec.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const geojson = await res.json();

      if (map.getLayer(ptId)) map.removeLayer(ptId);
      if (map.getLayer(lineId)) map.removeLayer(lineId);
      if (map.getLayer(fillId)) map.removeLayer(fillId);
      if (map.getSource(srcId)) map.removeSource(srcId);

      map.addSource(srcId, { type: 'geojson', data: geojson });
      map.addLayer({
        id: fillId,
        type: 'fill',
        source: srcId,
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': '#38BDF8', 'fill-opacity': 0.22 },
      });
      map.addLayer({
        id: lineId,
        type: 'line',
        source: srcId,
        paint: { 'line-color': '#38BDF8', 'line-width': 1.6, 'line-opacity': 0.9 },
      });
      map.addLayer({
        id: ptId,
        type: 'circle',
        source: srcId,
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 4,
          'circle-color': '#F59E0B',
          'circle-stroke-color': '#0F172A',
          'circle-stroke-width': 1,
        },
      });
      setActiveVectorIds((prev) => (prev.includes(vec.id) ? prev : [...prev, vec.id]));
    } catch (err) {
      console.warn('Could not mount GeoJSON vector overlay:', vec.name, err);
    }
  }, []);

  const handleResetControls = () => {
    setHiddenClasses([]);
    setMaskBelow(null);
    setMaskAbove(null);
    setHighlightNodata(false);
    updateActiveRasterImage({
      hideClasses: [],
      maskBelow: null,
      maskAbove: null,
      highlightNodata: false,
    });
    const map = mapInstanceRef.current;
    if (map && activeVectorIdsRef.current.length > 0) {
      activeVectorIdsRef.current.forEach((vid) => {
        if (map.getLayer(`vec-pt-${vid}`)) map.removeLayer(`vec-pt-${vid}`);
        if (map.getLayer(`vec-line-${vid}`)) map.removeLayer(`vec-line-${vid}`);
        if (map.getLayer(`vec-fill-${vid}`)) map.removeLayer(`vec-fill-${vid}`);
        if (map.getSource(`src-vec-${vid}`)) map.removeSource(`src-vec-${vid}`);
      });
      setActiveVectorIds([]);
    }
  };

  // On-globe Time-Series Frame Animation (driven by dynamic A2UI Time-Series widget when requested)
  const handleTimelineFrameChange = useCallback(
    (frame: TimelineFrame, _idx?: number, timeline?: any) => {
      const map = mapInstanceRef.current;
      if (!map) return;

      const coords =
        timeline?.coordinates ||
        (activeLayersRef.current[0]?.bbox
          ? ([
            [activeLayersRef.current[0].bbox[0], activeLayersRef.current[0].bbox[3]],
            [activeLayersRef.current[0].bbox[2], activeLayersRef.current[0].bbox[3]],
            [activeLayersRef.current[0].bbox[2], activeLayersRef.current[0].bbox[1]],
            [activeLayersRef.current[0].bbox[0], activeLayersRef.current[0].bbox[1]],
          ] as [[number, number], [number, number], [number, number], [number, number]])
          : null);
      if (!coords) return;

      // Only drape georeferenced GeoTIFF frames on the 3D Globe (independent of selected file's cmap)
      if (!frame.raster_path) return;
      const frameUrl = api.getTimelineRasterUrl(frame.raster_path);

      const layerId = 'timeline-anim-layer';
      const sourceId = 'src-timeline-anim-layer';

      // Hide static GeoTIFF overlay(s) while time-series animation is active to prevent visual overlap
      activeLayersRef.current.forEach((l) => {
        if (map.getLayer(l.id)) {
          map.setLayoutProperty(l.id, 'visibility', 'none');
        }
      });

      const existingSrc = map.getSource(sourceId) as maplibregl.ImageSource | undefined;

      if (existingSrc && typeof existingSrc.updateImage === 'function') {
        existingSrc.updateImage({ url: frameUrl, coordinates: coords });
      } else {
        if (map.getLayer(layerId)) map.removeLayer(layerId);
        if (map.getSource(sourceId)) map.removeSource(sourceId);
        map.addSource(sourceId, {
          type: 'image',
          url: frameUrl,
          coordinates: coords,
        });
        map.addLayer({
          id: layerId,
          type: 'raster',
          source: sourceId,
          paint: {
            'raster-opacity': layerOpacityRef.current,
            'raster-fade-duration': 0,
          },
        });
        if (timeline?.bbox && activeLayersRef.current.length === 0) {
          map.fitBounds(
            [
              [timeline.bbox[0], timeline.bbox[1]],
              [timeline.bbox[2], timeline.bbox[3]],
            ],
            { padding: 80, duration: 900 }
          );
        }
      }

      // Draw a crisp AOI outline border around the animated time-series footprint
      const borderSrcId = 'src-timeline-aoi-border';
      const borderLayerId = 'timeline-aoi-border';
      const borderGeoJson = {
        type: 'FeatureCollection' as const,
        features: [
          {
            type: 'Feature' as const,
            properties: {},
            geometry: {
              type: 'Polygon' as const,
              coordinates: [[coords[0], coords[1], coords[2], coords[3], coords[0]]],
            },
          },
        ],
      };
      const existingBorderSrc = map.getSource(borderSrcId) as maplibregl.GeoJSONSource | undefined;
      if (existingBorderSrc) {
        existingBorderSrc.setData(borderGeoJson);
      } else {
        if (map.getLayer(borderLayerId)) map.removeLayer(borderLayerId);
        map.addSource(borderSrcId, { type: 'geojson', data: borderGeoJson });
        map.addLayer({
          id: borderLayerId,
          type: 'line',
          source: borderSrcId,
          paint: {
            'line-color': '#38BDF8',
            'line-width': 2.2,
            'line-opacity': 0.95,
          },
        });
      }
    },
    []
  );

  // Explainable AI: Click-to-Explain Pixel on the 3D Globe
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !explainMode) return;

    map.getCanvas().style.cursor = 'help';
    const onClickExplain = (e: maplibregl.MapMouseEvent) => {
      if (aoiMode || activeLayersRef.current.length === 0) return;
      const active = activeLayersRef.current[0];
      if (!active?.fullPath) return;

      setExplainLoading(true);
      setProbeAllLayers([]);
      api
        .explainTaskPixel(activeTaskId, {
          path: active.fullPath,
          lon: e.lngLat.lng,
          lat: e.lngLat.lat,
          band: activeBand,
        })
        .then((res) => setExplainedPixel(res))
        .catch((err) => console.warn('Explain pixel failed:', err))
        .finally(() => setExplainLoading(false));

      fetch(
        `/api/tasks/${encodeURIComponent(activeTaskId)}/probe_all?lon=${e.lngLat.lng}&lat=${e.lngLat.lat}`
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.ok && Array.isArray(d.layers)) setProbeAllLayers(d.layers);
        })
        .catch(() => { });
    };

    map.on('click', onClickExplain);
    return () => {
      map.off('click', onClickExplain);
      if (map.getCanvas() && !aoiMode) {
        map.getCanvas().style.cursor = '';
      }
    };
  }, [explainMode, activeTaskId, activeBand, aoiMode]);

  // Interactive 2-point Transect / Cross-Section Profile Line on the 3D Globe
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !profileDrawMode) return;

    profilePointsRef.current = [];
    map.getCanvas().style.cursor = 'crosshair';
    const onProfileClick = (e: maplibregl.MapMouseEvent) => {
      const pts = profilePointsRef.current;
      pts.push([e.lngLat.lng, e.lngLat.lat]);
      if (pts.length === 1) {
        setScientificResult({
          kind: 'loading',
          label: 'Start point set — click end point on globe...',
        });
        return;
      }
      const [p1, p2] = pts;
      setProfileDrawMode(false);
      profilePointsRef.current = [];
      const active = activeLayersRef.current[0];
      if (!active?.fullPath) {
        setScientificResult({ kind: 'error', message: 'Select a raster layer first to sample a profile.' });
        return;
      }
      setScientificResult({ kind: 'loading', label: 'Sampling transect profile...' });
      fetch(
        `/api/raster/profile?path=${encodeURIComponent(active.fullPath)}&lon1=${p1[0]}&lat1=${p1[1]}&lon2=${p2[0]}&lat2=${p2[1]}&band=${activeBand}`
      )
        .then((r) => r.json())
        .then((d) => {
          if (d?.ok) setScientificResult({ kind: 'profile', ...d });
          else setScientificResult({ kind: 'error', message: d?.error || 'Profile sampling failed.' });
        })
        .catch(() => setScientificResult({ kind: 'error', message: 'Failed to sample raster profile.' }));
    };

    map.on('click', onProfileClick);
    return () => {
      map.off('click', onProfileClick);
      if (map.getCanvas() && !aoiMode && !explainMode) {
        map.getCanvas().style.cursor = '';
      }
    };
  }, [profileDrawMode, activeBand, aoiMode, explainMode]);

  // Handle explicit artifact overlay request (e.g. from TiffPreviewModal "Overlay on Globe")
  useEffect(() => {
    if (!pendingOverlay) return;

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const execute = () => {
      if (cancelled) return;
      const map = mapInstanceRef.current;
      if (!map) {
        timerId = setTimeout(execute, 100);
        return;
      }

      let called = false;
      const safeLoadOverlay = () => {
        if (called || cancelled) return;
        called = true;
        loadGeoTiffOverlay(pendingOverlay).finally(() => {
          onPendingOverlayConsumed?.();
        });
      };

      if (map.isStyleLoaded()) {
        safeLoadOverlay();
      } else {
        map.once('load', safeLoadOverlay);
        map.once('style.load', safeLoadOverlay);
      }
    };

    execute();

    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
    };
  }, [pendingOverlay, loadGeoTiffOverlay, onPendingOverlayConsumed]);

  // Remove / deselect a mounted GeoTIFF overlay from the 3D Globe
  const removeGeoTiffOverlay = useCallback((layerId: string) => {
    const map = mapInstanceRef.current;
    if (map) {
      if (map.getLayer(layerId)) map.removeLayer(layerId);
      const srcId = `src-${layerId}`;
      if (map.getSource(srcId)) map.removeSource(srcId);
    }
    setActiveLayers((prev) => {
      const next = prev.filter((l) => l.id !== layerId);
      activeLayersRef.current = next;
      return next;
    });
  }, []);

  const zoomToExtent = (bbox?: [number, number, number, number]) => {
    const map = mapInstanceRef.current;
    if (!map || !bbox) return;
    map.fitBounds(
      [
        [bbox[0], bbox[1]],
        [bbox[2], bbox[3]],
      ],
      { padding: 80, duration: 1800 }
    );
  };

  // Dynamic Inspector Data (Zero hardcoded values)
  const activeTask = tasks[activeTaskId];
  const stacPreview = activeTask?.stacPreview || null;
  const activeScene =
    stacPreview?.scenes && stacPreview.scenes.length > 0 ? stacPreview.scenes[0] : null;

  const currentBbox =
    selectedBbox || (activeLayers.length > 0 ? activeLayers[0].bbox : null);
  const activeCrs =
    activeLayers.length > 0 && activeLayers[0].crs
      ? activeLayers[0].crs
      : selectedBbox
        ? 'EPSG:4326 (WGS 84)'
        : null;

  const footprintStr = currentBbox
    ? `${currentBbox[0].toFixed(4)}, ${currentBbox[1].toFixed(4)} → ${currentBbox[2].toFixed(
      4
    )}, ${currentBbox[3].toFixed(4)}`
    : null;
  const centreStr = currentBbox
    ? `${((currentBbox[0] + currentBbox[2]) / 2).toFixed(4)}, ${(
      (currentBbox[1] + currentBbox[3]) /
      2
    ).toFixed(4)}`
    : null;

  return (
    <div className="relative w-full h-full overflow-hidden bg-background">
      {/* 3D Globe WebGL Container */}
      <div ref={mapContainerRef} className="w-full h-full" />

      {/* Top Floating HUD Toolbar on Far Right Corner */}
      <div className="absolute top-3.5 right-4 z-20 flex flex-wrap gap-2 items-center justify-end">
        {/* Draw AOI Button or Active Drawing Status */}
        {!aoiMode ? (
          <button
            type="button"
            onClick={() => setAoiMode(true)}
            title="Click and drag on the 3D globe to draw an Area of Interest"
            className="inline-flex items-center gap-1.5 bg-primary hover:bg-primary/90 text-primary-foreground px-3.5 py-1.5 rounded-lg text-xs font-semibold shadow-lg transition-colors"
          >
            <SquareDashedMousePointer className="h-3.5 w-3.5" />
            <span>Draw AOI Bounding Box</span>
          </button>
        ) : (
          <div className="flex items-center gap-1.5 bg-slate-900/95 px-2.5 py-1 rounded-lg border border-teal-500 shadow-lg">
            <span className="text-[11.5px] text-teal-400 font-semibold px-1">
              Click & Drag on Globe...
            </span>
            <button
              type="button"
              onClick={clearAoi}
              className="bg-rose-600 hover:bg-rose-500 text-white px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors"
            >
              Cancel Drawing
            </button>
          </div>
        )}

        {/* When AOI is active: stats + Clear / Retrieve STAC / Send to Workspace */}
        {selectedBbox && (
          <div className="flex items-center gap-1.5 bg-slate-900/95 backdrop-blur-md px-2.5 py-1 rounded-lg border border-slate-700 shadow-xl">
            <span className="font-mono text-sky-400 text-[11px] font-semibold px-1">
              AOI: {aoiAreaKm2 ? `${aoiAreaKm2} km²` : 'Selected'}
            </span>

            <button
              type="button"
              onClick={clearAoi}
              title="Clear selected Area of Interest (Esc)"
              className="inline-flex items-center gap-1 bg-rose-600 hover:bg-rose-500 text-white px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors"
            >
              <X className="h-3 w-3" />
              <span>Clear AOI</span>
            </button>

            {onOpenStacSearchWithAoi && (
              <button
                type="button"
                onClick={() => onOpenStacSearchWithAoi(selectedBbox)}
                title="Search Microsoft Planetary Computer satellite data for this area"
                className="inline-flex items-center gap-1 bg-sky-600 hover:bg-sky-500 text-white px-3 py-1 rounded-lg text-[11px] font-semibold transition-colors"
              >
                <Satellite className="h-3 w-3" />
                <span>Retrieve Satellite Data</span>
              </button>
            )}

            {onSendAoiToTask && (
              <button
                type="button"
                onClick={() => onSendAoiToTask(selectedBbox, activeTaskId)}
                title={`Send AOI coordinates into ${activeWorkspaceName || activeTaskId}`}
                className="inline-flex items-center gap-1 bg-primary hover:bg-[#0D9488] text-white px-3 py-1 rounded-lg text-[11px] font-semibold transition-colors"
              >
                <Zap className="h-3 w-3" />
                <span>Send to Workspace</span>
              </button>
            )}
          </div>
        )}

        {/* Toggle Metadata Inspector Button */}
        <button
          type="button"
          onClick={() => setShowInspector((prev) => !prev)}
          title="Toggle Metadata Inspector Panel"
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11.5px] font-medium border shadow-lg transition-colors ${showInspector
              ? 'bg-card text-sky-400 border-sky-400/50'
              : 'bg-card text-muted-foreground border-border hover:text-foreground'
            }`}
        >
          <Info className="h-3.5 w-3.5" />
          <span>{showInspector ? 'Hide Inspector' : 'Show Inspector'}</span>
        </button>
      </div>

      {/* Explainable AI Pixel Explanation Floating Card */}
      {(explainLoading || explainedPixel) && (
        <div className="absolute top-3.5 left-1/2 -translate-x-1/2 z-30 w-[340px] max-w-[90vw] max-h-[calc(100vh-290px)] overflow-y-auto no-scrollbar bg-card border border-sky-400/50 rounded-lg p-3 shadow-2xl pointer-events-auto text-[11px]">
          <div className="flex items-center justify-between gap-2 mb-1.5 pb-1 border-b border-border">
            <span className="inline-flex items-center gap-1.5 font-semibold text-sky-400">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              <span>Explainable AI — Pixel Probe</span>
            </span>
            <button
              type="button"
              onClick={() => setExplainedPixel(null)}
              className="text-muted-foreground hover:text-foreground"
              title="Close explanation"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {explainLoading ? (
            <div className="flex items-center gap-2 py-2 text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 text-teal-400 animate-spin" />
              <span>Inspecting pixel & methodology…</span>
            </div>
          ) : explainedPixel?.ok && explainedPixel.inside ? (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between font-mono text-[10px] text-muted-foreground">
                <span>
                  {explainedPixel.lat != null ? explainedPixel.lat.toFixed(4) : '—'}°,{' '}
                  {explainedPixel.lon != null ? explainedPixel.lon.toFixed(4) : '—'}°
                </span>
                {explainedPixel.is_nodata ? (
                  <span className="text-rose-400 font-semibold">NoData / Masked</span>
                ) : explainedPixel.value != null ? (
                  <span className="text-teal-400 font-semibold">
                    {explainedPixel.class_label
                      ? `${explainedPixel.class_label} (${explainedPixel.value})`
                      : `${explainedPixel.value.toFixed(3)}${explainedPixel.units ? ` ${explainedPixel.units}` : ''}`}
                  </span>
                ) : null}
              </div>
              <p className="text-foreground leading-snug">
                {explainedPixel.is_nodata
                  ? `This pixel is masked or outside valid sensor coverage in ${explainedPixel.file_name || 'this raster'}.`
                  : explainedPixel.class_label
                    ? `Classified as "${explainedPixel.class_label}" (code ${explainedPixel.value}) in ${explainedPixel.file_name || 'this raster'}${explainedPixel.threshold ? ` using ${explainedPixel.threshold}` : ''}.`
                    : `Measured ${explainedPixel.value != null ? explainedPixel.value.toFixed(3) : 'N/A'}${explainedPixel.units ? ` ${explainedPixel.units}` : ''} in ${explainedPixel.file_name || 'this raster'}${explainedPixel.relative_position_pct != null ? ` (${explainedPixel.relative_position_pct.toFixed(0)}th percentile across the scene)` : ''}.`}
              </p>
              {explainedPixel.formula && (
                <div className="font-mono text-[10px] bg-muted/70 border border-border rounded px-2 py-1 text-sky-300">
                  Formula: {explainedPixel.formula}
                </div>
              )}
              {explainedPixel.neighborhood_mean != null && (
                <div className="flex justify-between font-mono text-[10px] text-muted-foreground">
                  <span>3×3 Neighborhood Mean</span>
                  <span className="text-foreground">
                    {explainedPixel.neighborhood_mean.toFixed(3)}
                    {explainedPixel.relative_position_pct != null
                      ? ` (p${Math.round(explainedPixel.relative_position_pct)})`
                      : ''}
                  </span>
                </div>
              )}
              {explainedPixel.caveat && (
                <div className="text-[10px] text-muted-foreground italic border-t border-border/60 pt-1">
                  Note: {explainedPixel.caveat}
                </div>
              )}
              {probeAllLayers.length > 1 && (
                <div className="border-t border-border pt-1.5 mt-1 space-y-0.5">
                  <div className="text-[9.5px] font-semibold text-teal-400">All Workspace Layers Here:</div>
                  {probeAllLayers.map((pl) => (
                    <div key={pl.file} className="flex justify-between font-mono text-[9.5px]">
                      <span className="text-muted-foreground truncate max-w-[155px]">{pl.title}</span>
                      <span className="text-foreground">{pl.value} {pl.unit}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="text-muted-foreground py-1">
              {explainedPixel?.error ||
                'Clicked point is outside the active GeoTIFF footprint.'}
            </div>
          )}
        </div>
      )}

      {/* True LLM-Driven A2UI v0.9 + AG-UI 3-Zone Dynamic Bento Grid around the 3D Globe */}
      <A2UIBentoHost
        taskId={activeTaskId}
        workspaceName={activeWorkspaceName || activeTaskId}
        hasWorkspaceOutputs={workspaceOutputs.length > 0 || Boolean(primaryLayerPath)}
        rasterPath={primaryLayerPath}
        band={activeBand}
        refreshNonce={surfaceVersion}
        showLeftZone={!isConsoleOpen}
        activeCmap={rasterCmap}
        rasterStretch={rasterStretch}
        maskRange={{
          min: maskBelow ?? undefined,
          max: maskAbove ?? undefined,
        }}
        hiddenClasses={hiddenClasses}
        activeVectors={activeVectorIds}
        highlightNoData={highlightNodata}
        explainMode={explainMode}
        stopPlaybackNonce={stopPlaybackNonce}
        availableRasters={workspaceOutputs
          .map((art) => getArtifactMeta(art, activeTaskId))
          .filter((m) => m.isTiff && m.fullPath)
          .map((m) => ({ label: m.filename, path: m.fullPath! }))}
        scientificResult={scientificResult}
        onClearScientificResult={() => {
          setScientificResult(null);
          setAnalysisOverlay(null);
        }}
        onTimelineFrameChange={handleTimelineFrameChange}
        onAction={(action: GeoHudAction, dataModel: Record<string, any>) => {
          const ctx = action.context || {};
          switch (action.name) {
            case 'toggle_class':
              if (typeof ctx.classId === 'number') handleToggleClass(ctx.classId);
              break;
            case 'isolate_changes': {
              const unchangedIds = (dataModel?.classes || [])
                .filter((c: any) => c.group === 'unchanged' || /unchanged/i.test(String(c.label || '')))
                .map((c: any) => Number(c.id))
                .filter((n: number) => !Number.isNaN(n));
              setHiddenClasses(unchangedIds);
              updateActiveRasterImage({ hideClasses: unchangedIds });
              break;
            }
            case 'set_mask_below':
              handleMaskRangeChange(Number(ctx.value), maskAbove);
              break;
            case 'set_mask_above':
              handleMaskRangeChange(maskBelow, Number(ctx.value));
              break;
            case 'set_cmap':
              if (typeof ctx.cmap === 'string') handleColormapChange(ctx.cmap);
              break;
            case 'set_stretch_min':
              handleStretchChange(
                Number(ctx.value),
                rasterStretch.vmax ?? Number(dataModel?.raster?.p98 ?? dataModel?.raster?.max ?? 1)
              );
              break;
            case 'set_stretch_max':
              handleStretchChange(
                rasterStretch.vmin ?? Number(dataModel?.raster?.p2 ?? dataModel?.raster?.min ?? 0),
                Number(ctx.value)
              );
              break;
            case 'set_band':
              if (typeof ctx.band === 'number') handleBandChange(ctx.band);
              break;
            case 'toggle_vector': {
              const rawPath = String(ctx.path || '').trim();
              const rawLabel = String(ctx.label || '').trim();
              const vectorsList: Array<any> = Array.isArray((dataModel as any)?.vectors)
                ? (dataModel as any).vectors
                : [];
              const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
              const tail = rawPath.split('/').pop() || rawPath;
              const matched = vectorsList.find((v) => {
                const vid = String(v?.id || '');
                const vpath = String(v?.path || '');
                const vurl = String(v?.url || '');
                const vlabel = String(v?.label || '');
                return (
                  (rawPath && (vid === rawPath || vpath === rawPath || vurl === rawPath)) ||
                  (tail && (norm(vlabel) === norm(tail) || norm(vpath).includes(norm(tail)))) ||
                  (rawLabel && norm(vlabel) === norm(rawLabel))
                );
              });
              const resolvedPath = String(matched?.path || matched?.id || rawPath);
              const resolvedUrl =
                (typeof matched?.url === 'string' && matched.url) ||
                (typeof ctx.url === 'string' && ctx.url) ||
                (resolvedPath && resolvedPath.includes('.') ? `/${resolvedPath.replace(/^\/+/, '')}` : '');
              if (resolvedPath && resolvedUrl) {
                const vecName = String(matched?.label || rawLabel || resolvedPath.split('/').pop() || 'Vector');
                const vecObj: FileHudVectorOption = {
                  id: resolvedPath,
                  name: vecName,
                  label: vecName,
                  url: resolvedUrl,
                };
                void handleToggleVector(vecObj);
              }
              break;
            }
            case 'toggle_nodata':
              handleToggleHighlightNodata();
              break;
            case 'toggle_explain':
              setExplainMode((prev) => {
                if (prev) setExplainedPixel(null);
                return !prev;
              });
              break;
            case 'reset_filters':
              handleResetControls();
              break;
            case 'ask_ai':
              if (typeof ctx.prompt === 'string') onAskAboutFile?.(ctx.prompt);
              break;
            case 'open_3d':
              onOpenTerrain3D?.(activeTaskId);
              break;
            case 'hover_feature':
              showFeatureHighlight(
                {
                  lat: typeof ctx.lat === 'number' ? ctx.lat : undefined,
                  lon: typeof ctx.lon === 'number' ? ctx.lon : undefined,
                  bbox: Array.isArray(ctx.bbox) ? ctx.bbox : undefined,
                  label: typeof ctx.label === 'string' ? ctx.label : undefined,
                  value: typeof ctx.value === 'number' ? ctx.value : undefined,
                  unit: typeof ctx.unit === 'string' ? ctx.unit : undefined,
                },
                false
              );
              break;
            case 'hover_feature_clear':
              clearFeatureHighlight(false);
              break;
            case 'focus_feature': {
              showFeatureHighlight(
                {
                  lat: typeof ctx.lat === 'number' ? ctx.lat : undefined,
                  lon: typeof ctx.lon === 'number' ? ctx.lon : undefined,
                  bbox: Array.isArray(ctx.bbox) ? ctx.bbox : undefined,
                  label: typeof ctx.label === 'string' ? ctx.label : undefined,
                  value: typeof ctx.value === 'number' ? ctx.value : undefined,
                  unit: typeof ctx.unit === 'string' ? ctx.unit : undefined,
                },
                true
              );
              const map = mapInstanceRef.current;
              if (map) {
                if (Array.isArray(ctx.bbox) && ctx.bbox.length >= 4) {
                  zoomToExtent([
                    Number(ctx.bbox[0]),
                    Number(ctx.bbox[1]),
                    Number(ctx.bbox[2]),
                    Number(ctx.bbox[3]),
                  ]);
                } else if (typeof ctx.lat === 'number' && typeof ctx.lon === 'number') {
                  map.flyTo({ center: [ctx.lon, ctx.lat], zoom: 14, duration: 1500 });
                }
              }
              break;
            }
            case 'select_chart_date': {
              const lbl = String(ctx.label || '').trim();
              if (lbl) {
                const yearToken = lbl.slice(0, 4);
                const match = workspaceOutputs.find((art) => {
                  const m = getArtifactMeta(art, activeTaskId);
                  if (!m.isTiff) return false;
                  const fn = m.filename.toLowerCase();
                  return fn.includes(lbl.toLowerCase()) || (yearToken.length === 4 && fn.includes(yearToken));
                });
                if (match) {
                  void loadGeoTiffOverlay(match);
                }
              }
              break;
            }
            case 'apply_threshold': {
              const targetPath = primaryLayerPath || activeLayersRef.current[0]?.fullPath;
              if (typeof ctx.percentile === 'number' && targetPath) {
                setScientificResult({ kind: 'loading', label: `Computing p${ctx.percentile} cutoff...` });
                fetch(`/api/raster/hotspots?path=${encodeURIComponent(targetPath)}&band=${activeBand}&percentile=${ctx.percentile}`)
                  .then((r) => r.json())
                  .then((d) => {
                    if (d?.ok && typeof d.threshold === 'number') {
                      handleMaskRangeChange(d.threshold, null);
                      setScientificResult({ kind: 'hotspots', ...d });
                    } else {
                      setScientificResult({ kind: 'error', message: d?.error || 'Could not compute percentile threshold.' });
                    }
                  })
                  .catch(() => setScientificResult({ kind: 'error', message: 'Threshold calculation failed.' }));
              } else {
                const mn = typeof ctx.min === 'number' ? ctx.min : null;
                const mx = typeof ctx.max === 'number' ? ctx.max : null;
                handleMaskRangeChange(mn, mx);
              }
              break;
            }
            case 'draw_profile':
              setExplainMode(false);
              setAoiMode(false);
              setProfileDrawMode(true);
              setScientificResult({
                kind: 'loading',
                label: 'Click 2 points on the globe to sample a cross-section profile...',
              });
              break;
            case 'find_hotspots': {
              const targetPath = primaryLayerPath || activeLayersRef.current[0]?.fullPath;
              if (!targetPath) break;
              const pct = typeof ctx.percentile === 'number' ? ctx.percentile : 95;
              setScientificResult({ kind: 'loading', label: `Detecting extreme clusters (≥ p${pct})...` });
              fetch(`/api/raster/hotspots?path=${encodeURIComponent(targetPath)}&band=${activeBand}&percentile=${pct}`)
                .then((r) => r.json())
                .then((d) => {
                  if (d?.ok) setScientificResult({ kind: 'hotspots', ...d });
                  else setScientificResult({ kind: 'error', message: d?.error || 'Hotspot detection failed.' });
                })
                .catch(() => setScientificResult({ kind: 'error', message: 'Hotspot detection failed.' }));
              break;
            }
            case 'analyze_aoi': {
              if (!selectedBbox) {
                pendingAoiRef.current = true;
                setAoiMode(true);
                setScientificResult({
                  kind: 'loading',
                  label: 'Box tool is active — drag a rectangle on the globe; zonal statistics run automatically when you release.',
                });
                break;
              }
              runZonalForBbox(selectedBbox);
              break;
            }
            case 'run_analysis':
            case 'evaluate_recipe': {
              const title = String(ctx.title || 'Analysis');
              const nextExpr = String(ctx.expr || '');
              const rawLayers = ctx.layers;
              let layersParam = '';
              if (typeof rawLayers === 'string') {
                layersParam = rawLayers;
              } else if (rawLayers && typeof rawLayers === 'object') {
                layersParam = Object.entries(rawLayers)
                  .map(([k, v]) => `${k}=${v}`)
                  .join(';');
              }
              const qs = new URLSearchParams({
                task_id: activeTaskId,
                title,
                layers: layersParam,
                expr: nextExpr,
                group_by: String(ctx.group_by || ''),
                unit: String(ctx.unit || ''),
              });
              setScientificResult((prev) =>
                prev && prev.kind === 'recipe' && prev.title === title
                  ? { ...prev, expr: nextExpr, isRunning: true, runError: null }
                  : { kind: 'loading', label: `Running: ${title}` }
              );
              fetch(`/api/analysis/run?${qs.toString()}`)
                .then((r) => r.json())
                .then((d) => {
                  if (d?.ok) {
                    setScientificResult({ ...d, result_kind: d.kind, kind: 'recipe', isRunning: false, runError: null });
                    setAnalysisOverlay(d.overlay || null);
                  } else {
                    setScientificResult((prev) =>
                      prev && prev.kind === 'recipe' && prev.title === title
                        ? { ...prev, isRunning: false, runError: d?.error || 'Expression evaluation failed.' }
                        : { kind: 'error', message: d?.error || 'Analysis failed.' }
                    );
                  }
                })
                .catch(() =>
                  setScientificResult((prev) =>
                    prev && prev.kind === 'recipe' && prev.title === title
                      ? { ...prev, isRunning: false, runError: 'Analysis request failed.' }
                      : { kind: 'error', message: 'Analysis request failed.' }
                  )
                );
              break;
            }
            case 'spatial_autocorr': {
              const targetPath = primaryLayerPath || activeLayersRef.current[0]?.fullPath;
              if (!targetPath) break;
              setScientificResult({ kind: 'loading', label: "Running Local Moran's I (LISA) permutation test..." });
              fetch(`/api/raster/spatial_autocorr?path=${encodeURIComponent(targetPath)}&band=${activeBand}&alpha=0.05`)
                .then((r) => r.json())
                .then((d) => {
                  if (d?.ok) setScientificResult({ kind: 'lisa', ...d });
                  else setScientificResult({ kind: 'error', message: d?.error || "Moran's I calculation failed." });
                })
                .catch(() => setScientificResult({ kind: 'error', message: "Moran's I calculation failed." }));
              break;
            }
            case 'temporal_anomaly': {
              setScientificResult({ kind: 'loading', label: 'Computing annualized velocity & z-score anomalies...' });
              fetch(`/api/tasks/${encodeURIComponent(activeTaskId)}/temporal_anomaly`)
                .then((r) => r.json())
                .then((d) => {
                  if (d?.ok) setScientificResult({ kind: 'temporal_anomaly', ...d });
                  else setScientificResult({ kind: 'error', message: d?.error || 'Temporal anomaly analysis failed.' });
                })
                .catch(() => setScientificResult({ kind: 'error', message: 'Temporal anomaly analysis failed.' }));
              break;
            }
            case 'compare_layers': {
              const tifs = workspaceOutputs
                .map((art) => getArtifactMeta(art, activeTaskId))
                .filter((m) => m.isTiff);
              const resolveTif = (p?: string | null) => {
                if (!p) return null;
                const match = tifs.find(
                  (t) =>
                    t.fullPath === p ||
                    t.filename === p ||
                    t.fullPath.endsWith('/' + p) ||
                    t.fullPath.endsWith('\\' + p)
                );
                return match?.fullPath || p;
              };
              let pathA =
                resolveTif(typeof ctx.path_a === 'string' ? ctx.path_a : (primaryLayerPath || undefined)) ||
                tifs.find((t) => !t.filename.toLowerCase().includes('rgb'))?.fullPath ||
                tifs[0]?.fullPath;
              let pathB =
                resolveTif(typeof ctx.path_b === 'string' ? ctx.path_b : undefined) ||
                tifs.find((t) => t.fullPath !== pathA && !t.filename.toLowerCase().includes('rgb'))?.fullPath ||
                tifs.find((t) => t.fullPath !== pathA)?.fullPath;
              if (!pathA || !pathB || pathA === pathB) {
                setScientificResult({
                  kind: 'error',
                  message: 'Need at least 2 distinct GeoTIFF layers in this workspace to compare.',
                });
                break;
              }
              const nameA = pathA.split('/').pop()?.split('\\').pop();
              const nameB = pathB.split('/').pop()?.split('\\').pop();
              setScientificResult({
                kind: 'loading',
                label: `Comparing ${nameA} → ${nameB}...`,
              });
              fetch(
                `/api/raster/diff_stats?path_a=${encodeURIComponent(pathA)}&path_b=${encodeURIComponent(
                  pathB
                )}`
              )
                .then((r) => r.json())
                .then((d) => {
                  if (d?.ok) setScientificResult({ kind: 'diff', ...d, path_a: pathA, path_b: pathB });
                  else setScientificResult({ kind: 'error', message: d?.error || 'Layer comparison failed.' });
                })
                .catch(() => setScientificResult({ kind: 'error', message: 'Layer comparison failed.' }));
              break;
            }
          }
        }}
        rightTopContent={
          showInspector || activeLayers.length > 0 || workspaceOutputs.length > 0 || overlayError ? (
            <>
              {/* Floating Metadata Inspector Card */}
              {showInspector && (
                <div className="w-full bg-card border border-border rounded-lg p-3 text-[11px] text-muted-foreground shadow-2xl pointer-events-auto shrink-0">
                  <div className="flex items-center justify-between mb-2 border-b border-border pb-1.5">
                    <span className="font-semibold text-foreground text-[11.5px]">
                      Metadata Inspector
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowInspector(false)}
                      className="text-muted-foreground hover:text-foreground px-1"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {currentBbox ? (
                    <>
                      <div className="mb-2.5">
                        <div className="font-bold text-sky-400 text-[10px] uppercase tracking-wider mb-1">
                          Geometry
                        </div>
                        <div className="flex flex-col gap-1 font-mono text-[10px]">
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Footprint</span>
                            <span
                              className="text-foreground max-w-[175px] truncate"
                              title={footprintStr || ''}
                            >
                              {footprintStr}
                            </span>
                          </div>
                          {aoiAreaKm2 && (
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Area</span>
                              <span className="text-foreground">{aoiAreaKm2} km²</span>
                            </div>
                          )}
                          {centreStr && (
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Centre</span>
                              <span className="text-foreground">{centreStr}</span>
                            </div>
                          )}
                          {activeCrs && (
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">CRS</span>
                              <span className="text-teal-400">{activeCrs}</span>
                            </div>
                          )}
                          {Boolean(activeScene?.native_resolution_m) && (
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Pixel size</span>
                              <span className="text-foreground">
                                {String(activeScene?.native_resolution_m)} m
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      {activeScene && (
                        <div>
                          <div className="font-bold text-sky-400 text-[10px] uppercase tracking-wider mb-1">
                            Acquisition
                          </div>
                          <div className="flex flex-col gap-1 font-mono text-[10px]">
                            {activeScene.datetime && (
                              <div className="flex justify-between">
                                <span className="text-muted-foreground">Captured</span>
                                <span className="text-foreground">
                                  {activeScene.datetime.slice(0, 10)}
                                </span>
                              </div>
                            )}
                            {activeScene.collection && (
                              <div className="flex justify-between">
                                <span className="text-muted-foreground">Platform</span>
                                <span className="text-foreground">{activeScene.collection}</span>
                              </div>
                            )}
                            {activeScene.cloud_cover != null && (
                              <div className="flex justify-between">
                                <span className="text-muted-foreground">Cloud cover</span>
                                <span className="text-foreground">{activeScene.cloud_cover}%</span>
                              </div>
                            )}
                            {activeScene.aoi_coverage_pct != null && (
                              <div className="flex justify-between">
                                <span className="text-muted-foreground">AOI Coverage</span>
                                <span className="text-foreground">
                                  {activeScene.aoi_coverage_pct}%
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="py-3 px-1 text-center text-muted-foreground text-[11px]">
                      No active selection. Draw a bounding box on the globe to inspect coordinates.
                    </div>
                  )}
                </div>
              )}

              {/* Clean Analysis Overlays File Picker (All | Rasters | Images | Data) */}
              {(workspaceOutputs.length > 0 || activeLayers.length > 0 || overlayError) && (
                <div className="w-full bg-card border border-border rounded-lg p-3 shadow-2xl pointer-events-auto flex flex-col shrink-0">
                  <div
                    onClick={() => setOverlaysCollapsed((prev) => !prev)}
                    className={`flex justify-between items-center cursor-pointer select-none ${overlaysCollapsed ? '' : 'mb-2'
                      }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Layers className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                      <span className="font-semibold text-[11.5px] text-foreground truncate">
                        Analysis Overlays
                      </span>
                      {activeWorkspaceName && (
                        <span
                          title={activeWorkspaceName}
                          className="font-mono text-[9.5px] text-muted-foreground truncate max-w-[85px]"
                        >
                          · {activeWorkspaceName}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="font-mono text-[10px] text-sky-400 bg-sky-400/15 px-1.5 py-0.5 rounded-md">
                        {workspaceOutputs.length}
                      </span>
                      {overlaysCollapsed ? (
                        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                      ) : (
                        <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
                      )}
                    </div>
                  </div>

                  {!overlaysCollapsed &&
                    (() => {
                      const categorized = workspaceOutputs.map((art) => {
                        const meta = getArtifactMeta(art, activeTaskId);
                        const kind: 'rasters' | 'images' | 'data' = meta.isTiff
                          ? 'rasters'
                          : meta.isPng
                            ? 'images'
                            : 'data';
                        return { art, meta, kind };
                      });
                      const rasterCount = categorized.filter((x) => x.kind === 'rasters').length;
                      const imageCount = categorized.filter((x) => x.kind === 'images').length;
                      const dataCount = categorized.filter((x) => x.kind === 'data').length;
                      const visibleFiles =
                        fileTab === 'all'
                          ? categorized
                          : categorized.filter((x) => x.kind === fileTab);

                      return (
                        <>
                          {overlayError && (
                            <div className="mb-2 flex items-start justify-between gap-1.5 bg-red-500/10 border border-red-500/30 rounded px-2 py-1.5 text-[10px] text-red-400">
                              <span className="inline-flex items-start gap-1 leading-tight">
                                <AlertTriangle className="h-3 w-3 shrink-0 mt-0.5" />
                                <span>{overlayError}</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => setOverlayError(null)}
                                className="text-red-400/80 hover:text-red-300 shrink-0"
                                title="Dismiss"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          )}

                          {activeLayers.length > 0 && (
                            <div className="mb-2">
                              <label className="text-[10px] text-muted-foreground font-mono flex justify-between mb-1">
                                <span className="font-sans">Overlay Opacity</span>
                                <span className="text-foreground">
                                  {Math.round(layerOpacity * 100)}%
                                </span>
                              </label>
                              <input
                                type="range"
                                min="0"
                                max="1"
                                step="0.05"
                                value={layerOpacity}
                                onChange={(e) => {
                                  const val = parseFloat(e.target.value);
                                  setLayerOpacity(val);
                                  const map = mapInstanceRef.current;
                                  if (map) {
                                    activeLayers.forEach((l) => {
                                      if (map.getLayer(l.id)) {
                                        map.setPaintProperty(l.id, 'raster-opacity', val);
                                      }
                                    });
                                    if (map.getLayer('timeline-anim-layer')) {
                                      map.setPaintProperty(
                                        'timeline-anim-layer',
                                        'raster-opacity',
                                        val
                                      );
                                    }
                                  }
                                }}
                                className="w-full accent-teal-500 cursor-pointer h-1.5"
                              />
                            </div>
                          )}

                          {/* Accurate File-Type Filter Tabs: All | Rasters | Images | Data */}
                          {workspaceOutputs.length > 4 && (
                            <div className="grid grid-cols-4 gap-1 p-0.5 mb-2 rounded-md bg-muted border border-border text-[10px]">
                              {(
                                [
                                  { id: 'all', label: `All (${workspaceOutputs.length})` },
                                  { id: 'rasters', label: `Rasters (${rasterCount})` },
                                  { id: 'images', label: `Images (${imageCount})` },
                                  { id: 'data', label: `Data (${dataCount})` },
                                ] as const
                              ).map((t) => (
                                <button
                                  key={t.id}
                                  type="button"
                                  onClick={() => setFileTab(t.id)}
                                  className={`py-1 px-1 rounded font-medium truncate transition-colors ${fileTab === t.id
                                      ? 'bg-card text-sky-400 shadow-sm'
                                      : 'text-muted-foreground hover:text-foreground'
                                    }`}
                                >
                                  {t.label}
                                </button>
                              ))}
                            </div>
                          )}

                          <div className="flex flex-col gap-1.5 max-h-[210px] overflow-y-auto no-scrollbar">
                            {visibleFiles.length === 0 ? (
                              <div className="py-2 text-center text-[10.5px] text-muted-foreground">
                                No files in this category.
                              </div>
                            ) : (
                              visibleFiles.map(({ art, meta }, idx) => {
                                const { filename, isTiff, isPng, downloadUrl } = meta;
                                const layerId = `overlay-${activeTaskId}-${filename.replace(
                                  /[^a-zA-Z0-9]/g,
                                  '_'
                                )}`;
                                const mountedLayer = activeLayers.find((l) => l.id === layerId);
                                const isLoading = overlayLoadingId === layerId;
                                const isInteractive =
                                  isTiff || (isPng && Boolean(onPreviewArtifact));

                                return (
                                  <div
                                    key={`${activeTaskId}-${filename}-${idx}`}
                                    onClick={() => {
                                      if (isTiff) {
                                        if (mountedLayer) {
                                          removeGeoTiffOverlay(layerId);
                                        } else {
                                          void loadGeoTiffOverlay(art);
                                        }
                                      } else if (isPng && onPreviewArtifact) {
                                        onPreviewArtifact(art);
                                      }
                                    }}
                                    title={
                                      isTiff
                                        ? mountedLayer
                                          ? 'Click to deselect and remove from globe'
                                          : 'Click to load on globe'
                                        : isPng
                                          ? 'Click to preview image'
                                          : filename
                                    }
                                    className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-md border transition-colors ${mountedLayer
                                        ? 'bg-teal-500/15 border-teal-500/40'
                                        : 'bg-muted/80 border-border'
                                      } ${isInteractive ? 'cursor-pointer hover:border-sky-400/50' : ''
                                      }`}
                                  >
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      {isTiff ? (
                                        <MapIcon className="h-3 w-3 shrink-0 text-teal-400" />
                                      ) : isPng ? (
                                        <ImageIcon className="h-3 w-3 shrink-0 text-sky-400" />
                                      ) : (
                                        <FileText className="h-3 w-3 shrink-0 text-muted-foreground" />
                                      )}
                                      <span className="font-mono text-[10.5px] text-foreground truncate">
                                        {filename}
                                      </span>
                                    </div>

                                    <div
                                      className="flex items-center gap-1 shrink-0"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      {isLoading && (
                                        <Loader2 className="h-3 w-3 animate-spin text-teal-400" />
                                      )}
                                      {mountedLayer && (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => zoomToExtent(mountedLayer.bbox)}
                                            title="Zoom to raster bounds"
                                            className="text-teal-400 hover:text-sky-400 p-0.5 transition-colors"
                                          >
                                            <Search className="h-3 w-3" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => removeGeoTiffOverlay(mountedLayer.id)}
                                            title="Deselect & remove from globe"
                                            className="text-muted-foreground hover:text-rose-400 p-0.5 transition-colors"
                                          >
                                            <X className="h-3 w-3" />
                                          </button>
                                        </>
                                      )}
                                      {isPng && onPreviewArtifact && (
                                        <button
                                          type="button"
                                          onClick={() => onPreviewArtifact(art)}
                                          title="Preview image"
                                          className="text-muted-foreground hover:text-sky-400 p-0.5 transition-colors"
                                        >
                                          <Eye className="h-3 w-3" />
                                        </button>
                                      )}
                                      <a
                                        href={downloadUrl}
                                        download={filename}
                                        title={`Download ${filename}`}
                                        className="text-muted-foreground hover:text-foreground p-0.5 transition-colors"
                                      >
                                        <Download className="h-3 w-3" />
                                      </a>
                                    </div>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        </>
                      );
                    })()}
                </div>
              )}
            </>
          ) : null
        }
      />
    </div>
  );
});
