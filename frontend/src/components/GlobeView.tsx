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
  ExplainPixelResponse,
} from '@/types/geospatial';
import { api } from '@/services/api';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { useDashboardStore } from '@/stores/useDashboardStore';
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

function waitForMapStyle(map: maplibregl.Map): Promise<void> {
  if (map.isStyleLoaded()) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      map.off('style.load', done);
      map.off('load', done);
      map.off('idle', done);
      resolve();
    };
    map.once('style.load', done);
    map.once('load', done);
    map.once('idle', done);
  });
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
  onOpenStacSearchWithAoi,
  onSendAoiToTask,
  pendingOverlay,
  onPendingOverlayConsumed,
  onPreviewArtifact,
  focusOutputsNonce = 0,
  flyToBbox = null,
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
  const layoutMode = useDashboardStore((s) => s.layoutMode);
  const isBentoMode = layoutMode === 'bento_2d';
  const overlaysOpen = isBentoMode ? true : !overlaysCollapsed;
  const [overlayLoadingId, setOverlayLoadingId] = useState<string | null>(null);
  const [overlayError, setOverlayError] = useState<string | null>(null);
  const [rasterCmap, setRasterCmap] = useState<string>('viridis');
  const rasterCmapRef = useRef<string>('viridis');
  rasterCmapRef.current = rasterCmap;

  const [fileTab, setFileTab] = useState<'all' | 'rasters' | 'images' | 'data'>('all');
  const [activeBand, setActiveBand] = useState<number>(1);
  const [activeVectorIds, setActiveVectorIds] = useState<string[]>([]);
  const activeVectorIdsRef = useRef<string[]>([]);
  activeVectorIdsRef.current = activeVectorIds;
  const [explainMode, setExplainMode] = useState<boolean>(false);
  const [explainLoading, setExplainLoading] = useState<boolean>(false);
  const [explainedPixel, setExplainedPixel] = useState<ExplainPixelResponse | null>(null);
  const [probeAllLayers, setProbeAllLayers] = useState<Array<{ file: string; title: string; value: number; unit: string }>>([]);
  const featureFlagMarkerRef = useRef<maplibregl.Marker | null>(null);
  const featurePinnedRef = useRef<boolean>(false);
  const [analysisOverlay, setAnalysisOverlay] = useState<{
    png: string;
    bbox?: number[];
    coordinates?: [[number, number], [number, number], [number, number], [number, number]];
  } | null>(null);
  const tempGlobeOverlay = useDashboardStore((s) => s.tempGlobeOverlay);

  // Sync interactive scientific tool & temporal animation overlays with the 3D MapLibre globe
  useEffect(() => {
    const map = mapInstanceRef.current;
    const vecSrcId = 'tool-vector-overlay-src';
    const vecFillId = 'tool-vector-overlay-fill';
    const vecLineId = 'tool-vector-overlay-line';
    const vecPtId = 'tool-vector-overlay-pt';

    const clearVectorToolLayers = () => {
      if (!map || !map.isStyleLoaded()) return;
      if (map.getLayer(vecPtId)) map.removeLayer(vecPtId);
      if (map.getLayer(vecLineId)) map.removeLayer(vecLineId);
      if (map.getLayer(vecFillId)) map.removeLayer(vecFillId);
      if (map.getSource(vecSrcId)) map.removeSource(vecSrcId);
    };

    if (!tempGlobeOverlay || tempGlobeOverlay.taskId !== activeTaskId) {
      setAnalysisOverlay(null);
      clearVectorToolLayers();
      return;
    }

    if (tempGlobeOverlay.pngUrl && (tempGlobeOverlay.bounds || tempGlobeOverlay.coordinates)) {
      setAnalysisOverlay({
        png: tempGlobeOverlay.pngUrl,
        bbox: tempGlobeOverlay.bounds,
        coordinates: tempGlobeOverlay.coordinates,
      });
    } else {
      setAnalysisOverlay(null);
    }

    clearVectorToolLayers();
    if (!map || !map.isStyleLoaded()) return;

    const features: any[] = [];
    if (Array.isArray(tempGlobeOverlay.hotspots) && tempGlobeOverlay.hotspots.length > 0) {
      for (const h of tempGlobeOverlay.hotspots) {
        const color = h.color || '#f43f5e';
        if (Array.isArray(h.bbox) && h.bbox.length >= 4) {
          const [w, s, e, n] = h.bbox;
          features.push({
            type: 'Feature',
            properties: { color, label: h.label || '' },
            geometry: {
              type: 'Polygon',
              coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]],
            },
          });
        }
        if (typeof h.lon === 'number' && typeof h.lat === 'number') {
          features.push({
            type: 'Feature',
            properties: { color, label: h.label || '' },
            geometry: { type: 'Point', coordinates: [h.lon, h.lat] },
          });
        }
      }
    }

    if (Array.isArray(tempGlobeOverlay.transectLine) && tempGlobeOverlay.transectLine.length === 2) {
      const [p1, p2] = tempGlobeOverlay.transectLine;
      features.push({
        type: 'Feature',
        properties: { color: '#38bdf8', label: 'Transect' },
        geometry: { type: 'LineString', coordinates: [p1, p2] },
      });
      features.push(
        {
          type: 'Feature',
          properties: { color: '#2dd4bf', label: 'Start' },
          geometry: { type: 'Point', coordinates: p1 },
        },
        {
          type: 'Feature',
          properties: { color: '#f59e0b', label: 'End' },
          geometry: { type: 'Point', coordinates: p2 },
        }
      );
    }

    if (features.length > 0) {
      map.addSource(vecSrcId, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features },
      });
      map.addLayer({
        id: vecFillId,
        type: 'fill',
        source: vecSrcId,
        filter: ['==', '$type', 'Polygon'],
        paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.28 },
      });
      map.addLayer({
        id: vecLineId,
        type: 'line',
        source: vecSrcId,
        paint: { 'line-color': ['get', 'color'], 'line-width': 2.5 },
      });
      map.addLayer({
        id: vecPtId,
        type: 'circle',
        source: vecSrcId,
        filter: ['==', '$type', 'Point'],
        paint: {
          'circle-radius': 5.5,
          'circle-color': ['get', 'color'],
          'circle-stroke-width': 1.5,
          'circle-stroke-color': '#0b0f17',
        },
      });
    }

    return clearVectorToolLayers;
  }, [tempGlobeOverlay, activeTaskId]);

  // Render / clear the georeferenced result map of the last analysis recipe or temporal frame on the globe
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const sid = 'analysis-result-src';
    const lid = 'analysis-result-layer';
    const setBaseRastersVisibility = (vis: 'visible' | 'none') => {
      if (!map.isStyleLoaded()) return;
      for (const l of activeLayers) {
        if (map.getLayer(l.id)) {
          try {
            map.setLayoutProperty(l.id, 'visibility', vis);
          } catch {
            // ignore if style is reloading
          }
        }
      }
    };
    const remove = () => {
      if (!map.isStyleLoaded()) return;
      if (map.getLayer(lid)) map.removeLayer(lid);
      if (map.getSource(sid)) map.removeSource(sid);
    };

    if (!analysisOverlay) {
      remove();
      setBaseRastersVisibility('visible');
      return;
    }

    let coords = analysisOverlay.coordinates;
    if (!coords && analysisOverlay.bbox && analysisOverlay.bbox.length >= 4) {
      const [w, s, e, n] = analysisOverlay.bbox;
      coords = [
        [w, n],
        [e, n],
        [e, s],
        [w, s],
      ];
    }
    if (!coords) return;

    let cancelled = false;
    // Wait until the raster PNG is decoded in browser cache before swapping onto the globe (prevents blank/invisible frames!)
    const applyOverlayToMap = () => {
      if (cancelled || !mapInstanceRef.current) return;
      const m = mapInstanceRef.current;
      if (!m.isStyleLoaded()) {
        m.once('style.load', applyOverlayToMap);
        m.once('load', applyOverlayToMap);
        return;
      }
      m.off('style.load', applyOverlayToMap);
      m.off('load', applyOverlayToMap);
      // Hide base selected raster layers while animation/tool overlay is active so previous file never bleeds through
      setBaseRastersVisibility('none');

      const existingSrc = m.getSource(sid) as maplibregl.ImageSource | undefined;
      if (existingSrc && typeof existingSrc.updateImage === 'function' && m.getLayer(lid)) {
        try {
          existingSrc.updateImage({
            url: analysisOverlay.png,
            coordinates: coords!,
          });
          m.setPaintProperty(lid, 'raster-opacity', Math.max(0.88, layerOpacityRef.current));
          return;
        } catch {
          // fallback to clean add below
        }
      }
      remove();
      m.addSource(sid, {
        type: 'image',
        url: analysisOverlay.png,
        coordinates: coords!,
      });
      m.addLayer({
        id: lid,
        type: 'raster',
        source: sid,
        paint: {
          'raster-opacity': Math.max(0.88, layerOpacityRef.current),
          'raster-fade-duration': 0,
        },
      });
    };

    const preloadImg = new Image();
    preloadImg.onload = applyOverlayToMap;
    preloadImg.onerror = applyOverlayToMap;
    preloadImg.src = analysisOverlay.png;

    return () => {
      cancelled = true;
      map.off('style.load', applyOverlayToMap);
      map.off('load', applyOverlayToMap);
    };
  }, [analysisOverlay, activeLayers]);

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
    setActiveBand(1);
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

        await waitForMapStyle(map);
        if (seq !== requestSeqRef.current || mapInstanceRef.current !== map) return;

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

  // Reset file-specific state whenever a new GeoTIFF is selected
  useEffect(() => {
    setActiveBand(1);
    setExplainedPixel(null);
    clearFeatureHighlight(true);
  }, [primaryLayerPath, clearFeatureHighlight]);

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
    if (map && map.isStyleLoaded()) {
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

      {/* Top Floating HUD Toolbar Centered (drops below top-left cockpit controls on narrower screens) */}
      <div className="absolute top-14 lg:top-3.5 left-1/2 -translate-x-1/2 z-20 flex flex-wrap gap-2 items-center justify-center max-w-[90vw]">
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
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-30 w-[340px] max-w-[90vw] max-h-[calc(100vh-320px)] overflow-y-auto no-scrollbar bg-card border border-sky-400/50 rounded-lg p-3 shadow-2xl pointer-events-auto text-[11px]">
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

      {/* 3-Region LLM-Planned A2UI v0.9 Scientific Dashboard Around the Central 3D Globe
          (Left scrollable column, Bottom-Middle 12-col dock, Right scrollable column with Analysis Overlays docked at top) */}
      <DashboardShell
        taskId={activeTaskId}
        hasOutputs={workspaceOutputs.length > 0}
        isConsoleOpen={Boolean(isConsoleOpen)}
        primaryLayerPath={primaryLayerPath}
        activeBand={activeBand}
        rightColumnTopSlot={
          (showInspector || activeLayers.length > 0 || workspaceOutputs.length > 0 || overlayError) ? (
            <>
              {/* Floating Metadata Inspector Card */}
              {showInspector && (
                <div className="w-full bg-card border border-border rounded-lg p-2.5 text-[11px] text-muted-foreground shadow-2xl pointer-events-auto shrink-0">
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

              {/* Clean Analysis Overlays File Picker (All | Rasters | Images | Data) — Fixed non-collapsible height in Bento mode */}
              {(workspaceOutputs.length > 0 || activeLayers.length > 0 || overlayError) && (
                <div
                  className={`w-full ${
                    isBentoMode ? 'h-[224px]' : 'max-h-[46vh]'
                  } bg-card border border-border rounded-lg p-2.5 shadow-2xl pointer-events-auto flex flex-col overflow-hidden shrink-0`}
                >
                  <div
                    onClick={isBentoMode ? undefined : () => setOverlaysCollapsed((prev) => !prev)}
                    className={`flex justify-between items-center select-none ${
                      isBentoMode ? 'cursor-default' : 'cursor-pointer'
                    } ${overlaysOpen ? 'mb-2' : ''}`}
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
                      {!isBentoMode &&
                        (overlaysCollapsed ? (
                          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                        ) : (
                          <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
                        ))}
                    </div>
                  </div>

                  {overlaysOpen &&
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
                                  if (map && map.isStyleLoaded()) {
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

                          <div
                            className={
                              isBentoMode
                                ? 'flex flex-col gap-1 flex-1 min-h-0 overflow-y-auto no-scrollbar'
                                : 'flex flex-col gap-1 max-h-[120px] overflow-y-auto no-scrollbar'
                            }
                          >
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
