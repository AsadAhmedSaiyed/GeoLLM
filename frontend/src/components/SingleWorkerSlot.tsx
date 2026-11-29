import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { TaskState, ActivityItem } from '@/types/task';
import { ArtifactItem } from '@/types/sse';
import { MarkdownView } from '@/components/MarkdownView';
import { OpenUIRenderer } from '@/components/OpenUIRenderer';
import { ValidationViewer } from '@/components/ValidationViewer';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  ChatMessageList,
  ChatMessage,
  ChatMessageBubble,
  ChatMessageMetadata,
  ChatSystemMessage,
  Timestamp,
} from '@/components/ui/chat';
import {
  Satellite,
  ClipboardList,
  CheckCircle2,
  XCircle,
  Trees,
  Mountain,
  Layers,
  Brain,
  Wrench,
  Code2,
  FolderOpen,
  Download,
  Eye,
  Microscope,
  Square,
  RotateCcw,
  Trash2,
  ArrowDown,
  ArrowUp,
  Map,
  Sparkles,
} from 'lucide-react';

const getBasename = (p?: string | null): string => {
  if (!p) return '';
  return p.replace(/\\/g, '/').split('/').pop() || p;
};

export interface ConversationTurnItem {
  id?: string;
  seq?: number;
  role: 'user' | 'assistant';
  content: string;
  timestamp?: number;
  type?: 'conversational_reply' | 'visual_reply' | 'task_delegated' | 'clarification';
  question?: string;
  thumb_url?: string;
  fly_to_bbox?: number[];
  follow_ups?: string[];
}

export interface SingleWorkerSlotProps {
  taskId: string;
  task: TaskState;
  conversationTurns?: ConversationTurnItem[];
  onSelectFollowUp?: (prompt: string) => void;
  onFlyToBbox?: (bbox: number[]) => void;
  onApprovePlan?: (taskId: string) => void;
  onRevisePlan?: (taskId: string, feedback: string) => void;
  onCancelTask?: (taskId: string) => void;
  onResetTask?: (taskId: string) => void;
  onClearHistory?: (taskId: string) => void;
  onPreviewFile?: (artifact: string | ArtifactItem) => void;
  onSwitchToGlobe?: (artifact?: string | ArtifactItem) => void;
  onSeeOutputs?: () => void;
  onOpenDashboard?: (filePath?: string) => void;
  onAnimateOnGlobe?: () => void;
  onOpenTerrain3D?: (info: {
    taskId: string;
    payloadUrl: string;
    availableTextures: Array<string | ArtifactItem>;
    title: string;
  }) => void;
  onNotify?: (message: string, type?: 'info' | 'warning' | 'error' | 'success') => void;
  renderTimeSeriesPanel?: (props: {
    taskId: string;
    runDir?: string;
    onFrameChange: (frame: {
      file?: string;
      png_url?: string;
      gif_url?: string;
      raster_path?: string;
      bbox?: [number, number, number, number];
      label?: string;
      date?: string | null;
    } | null) => void;
  }) => React.ReactNode;
}

export const SingleWorkerSlot: React.FC<SingleWorkerSlotProps> = ({
  taskId,
  task,
  conversationTurns = [],
  onSelectFollowUp,
  onFlyToBbox,
  onApprovePlan,
  onRevisePlan,
  onCancelTask,
  onResetTask,
  onClearHistory,
  onPreviewFile: _onPreviewFile,
  onSwitchToGlobe: _onSwitchToGlobe,
  onSeeOutputs,
  onOpenDashboard,
  onAnimateOnGlobe,
  onOpenTerrain3D,
  onNotify,
  renderTimeSeriesPanel,
}) => {
  const [revisionFeedback, setRevisionFeedback] = useState('');
  const [showLogs, setShowLogs] = useState(false);
  useEffect(() => {
    setShowLogs(false);
  }, [taskId]);
  const [timelineFrame, setTimelineFrame] = useState<{
    file?: string;
    png_url?: string;
    gif_url?: string;
    raster_path?: string;
    bbox?: [number, number, number, number];
    label?: string;
    date?: string | null;
  } | null>(null);

  const activityRef = useRef<HTMLDivElement | null>(null);
  const isUserScrolledUp = useRef(false);
  const [showScrollBottomBtn, setShowScrollBottomBtn] = useState(false);
  const [showScrollTopBtn, setShowScrollTopBtn] = useState(false);

  // When user uses the wheel or touches, immediately pause auto-scroll if scrolling upward
  const handleWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    if (e.deltaY < 0) {
      isUserScrolledUp.current = true;
      setShowScrollBottomBtn(true);
    }
  }, []);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (!el) return;
    setShowScrollTopBtn(el.scrollTop > 40);
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    // Re-engage auto-scroll when user returns to within 24px of bottom
    if (distanceToBottom <= 24) {
      isUserScrolledUp.current = false;
      setShowScrollBottomBtn(false);
    } else if (distanceToBottom > 40) {
      isUserScrolledUp.current = true;
      setShowScrollBottomBtn(true);
    }
  }, []);

  const scrollToTop = useCallback(() => {
    if (activityRef.current) {
      isUserScrolledUp.current = true;
      setShowScrollBottomBtn(true);
      activityRef.current.scrollTo({
        top: 0,
        behavior: 'smooth',
      });
    }
  }, []);

  const scrollToBottom = useCallback(() => {
    if (activityRef.current) {
      activityRef.current.scrollTo({
        top: activityRef.current.scrollHeight,
        behavior: 'smooth',
      });
      isUserScrolledUp.current = false;
      setShowScrollBottomBtn(false);
    }
  }, []);

  // Smooth auto-scroll activity feed to bottom using rAF without fighting user gestures
  useEffect(() => {
    if (!activityRef.current || !showLogs || isUserScrolledUp.current) return;
    const el = activityRef.current;
    const rafId = requestAnimationFrame(() => {
      if (el && !isUserScrolledUp.current) {
        el.scrollTop = el.scrollHeight;
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [task.activities, showLogs]);

  const taskNum = taskId ? taskId.replace('task_', '') : '1';

  const formatSeconds = (t: TaskState): string => {
    if (!t || t.status === 'idle') return 'Not started';
    if (!t.elapsed) return '00:00';
    const total = Math.floor(t.elapsed);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const statusLabel =
    task.status === 'queued'
      ? task.step || 'Queued — waiting for free RAM…'
      : task.status === 'running'
      ? task.step || 'Running…'
      : task.status === 'pending_stac_approval'
      ? 'STAC Satellite Preview Pending Review'
      : task.status === 'pending_approval'
      ? 'Plan Pending Approval'
      : task.status === 'done'
      ? 'Completed'
      : task.status === 'failed'
      ? task.error || 'Failed'
      : 'Idle';

  const inputGateActivity = (task.activities || [])
    .slice()
    .reverse()
    .find((a) => a.type === 'vision_input_gate');

  const artifacts = task.artifacts || [];
  const gifArt = artifacts.find((a) => {
    const name = typeof a === 'string' ? a : a.name || '';
    return name.toLowerCase().endsWith('.gif');
  });
  const hasTimeline =
    artifacts.some((a) => {
      const name = typeof a === 'string' ? a : a.name || '';
      return name.toLowerCase().includes('timeline.json');
    }) || !!gifArt;

  const terrain3dArt = artifacts.find((a) => {
    const name = getBasename(typeof a === 'string' ? a : a.name || '').toLowerCase();
    return name === 'terrain_3d.json' || name === 'lidar_3d.json';
  });

  const lidarPattern =
    /(?:^|[_\-/.\s])(lidar|chm|canopy_height|above_ground|height_above_ground|tree_height|building_height|pointcloud|point_cloud|canopy)(?:$|[_\-/.\s])|\.(las|laz)$/i;
  const terrainPattern =
    /(?:^|[_\-/.\s])(dsm|dtm|dem|cop-dem|elevation|terrain|slope|hillshade|bathymetry|relief)(?:$|[_\-/.\s])/i;

  const isTiffName = (name: string) => {
    const lower = getBasename(name).toLowerCase();
    return lower.endsWith('.tif') || lower.endsWith('.tiff');
  };

  const has3dRaster = artifacts.some((a) => {
    const name = typeof a === 'string' ? a : a.name || '';
    return isTiffName(name) && (lidarPattern.test(name) || terrainPattern.test(name));
  });

  const hasLidarInput = (task.files || []).some((f) => lidarPattern.test(f || ''));
  const hasTerrainInput = (task.files || []).some(
    (f) => isTiffName(f || '') && terrainPattern.test(f || '')
  );

  const isLidar =
    (terrain3dArt &&
      getBasename(typeof terrain3dArt === 'string' ? terrain3dArt : terrain3dArt.name || '').toLowerCase() ===
        'lidar_3d.json') ||
    artifacts.some((a) => {
      const name = typeof a === 'string' ? a : a.name || '';
      return lidarPattern.test(name);
    }) ||
    hasLidarInput ||
    /\b(lidar|canopy height|point cloud)\b/i.test(task.question || '');

  const canShow3D =
    Boolean(terrain3dArt) ||
    Boolean(task.has3dTerrain) ||
    has3dRaster ||
    hasLidarInput ||
    hasTerrainInput;

  const profileSvgArt = artifacts.find((a) => {
    const name = typeof a === 'string' ? a : a.name || '';
    return (
      name.toLowerCase().includes('profile.svg') ||
      (name.toLowerCase().includes('profile') && name.toLowerCase().endsWith('.svg'))
    );
  });

  const htmlCardArt = artifacts.find((a) => {
    const name = typeof a === 'string' ? a : a.name || '';
    return name.toLowerCase().endsWith('.html') || name.toLowerCase().endsWith('.htm');
  });

  const isDone = task.status === 'done';
  const isFailed = task.status === 'failed';

  // Collect the assistant findings / narrative from accumulated text activities
  // Persists across vision feedback loops and file changes
  const findingsContent = useMemo(() => {
    const textParts = (task.activities || [])
      .filter((a): a is { type: 'text'; text: string; timestamp: number } => a.type === 'text' && !!a.text?.trim())
      .map((a) => a.text);

    if (task.answer && task.answer.trim()) {
      // If task.answer already includes an OpenUI block, always prefer task.answer
      if (task.answer.includes('root =') || task.answer.toLowerCase().includes('```openui')) {
        return task.answer;
      }
      // Guard against vision revision updates overwriting detailed measurement tables
      const hasTable = task.answer.includes('|') || task.answer.includes('MEASURED') || task.answer.includes('Spectral class');
      if (!hasTable && textParts.length > 1) {
        const earlierWithTable = textParts.find(
          (t) => (t.includes('|') || t.includes('MEASURED') || t.includes('Spectral class')) && t !== task.answer
        );
        if (earlierWithTable) {
          return `${earlierWithTable}\n\n---\n\n### Visual Revision & Updated Deliverables\n${task.answer}`;
        }
      }
      return task.answer;
    }

    return textParts.length > 0 ? textParts.join('\n\n') : null;
  }, [task.answer, task.activities]);

  const relevantActivities = useMemo(() => {
    const raw = (task.activities || []).filter(
      (act) => (act as { type: string }).type !== 'vision_input_gate'
    );
    const coalesced: ActivityItem[] = [];
    for (const act of raw) {
      if (act.type === 'thinking' && 'text' in act) {
        const last = coalesced[coalesced.length - 1];
        if (last && last.type === 'thinking' && 'text' in last) {
          last.text = (last.text || '') + (act.text || '');
          continue;
        }
        coalesced.push({ ...act, text: act.text || '' });
        continue;
      }
      coalesced.push(act);
    }
    return coalesced;
  }, [task.activities]);

  const stacStagingSummary = useMemo(() => {
    type StacDlItem = Extract<ActivityItem, { type: 'stac_download' }>;
    const downloads = relevantActivities.filter(
      (a): a is StacDlItem => a.type === 'stac_download'
    );
    const stagedItem = relevantActivities.find(
      (a): a is Extract<ActivityItem, { type: 'stac_staged' }> => a.type === 'stac_staged'
    );
    const firstStacIndex = relevantActivities.findIndex(
      (a) => a.type === 'stac_download' || a.type === 'stac_staged'
    );

    const totalBands = Math.max(
      downloads.length,
      stagedItem?.files?.length || 0,
      ...downloads.map((d) => d.total_bands || 0)
    );
    const doneDownloads = downloads.filter((d) => !d.running && d.ok);
    const failedDownloads = downloads.filter((d) => !d.running && d.ok === false);
    const activeDownload = downloads.find((d) => d.running) || null;
    const totalSizeMb = Math.round(
      doneDownloads.reduce((sum, d) => sum + (Number(d.size_mb) || 0), 0) * 10
    ) / 10;
    const totalDurationS = Math.round(
      doneDownloads.reduce((sum, d) => sum + (Number(d.duration_s) || 0), 0) * 10
    ) / 10;

    // Group bands by collection + date
    interface StacSceneGroup {
      key: string;
      label: string;
      bands: string[];
      sizeMb: number;
      durationS: number;
      allOk: boolean;
    }
    const sceneMap: Record<string, StacSceneGroup> = {};
    for (const d of downloads) {
      const dateStr = d.date || 'scene';
      const colStr = d.collection || 'STAC';
      const key = `${colStr}_${dateStr}`;
      const existing = sceneMap[key];
      if (existing) {
        if (d.asset_key) existing.bands.push(d.asset_key);
        existing.sizeMb = Math.round((existing.sizeMb + (Number(d.size_mb) || 0)) * 100) / 100;
        existing.durationS = Math.round((existing.durationS + (Number(d.duration_s) || 0)) * 10) / 10;
        existing.allOk = existing.allOk && d.ok !== false;
      } else {
        sceneMap[key] = {
          key,
          label: `${colStr} (${dateStr})`,
          bands: d.asset_key ? [d.asset_key] : [],
          sizeMb: Math.round((Number(d.size_mb) || 0) * 100) / 100,
          durationS: Math.round((Number(d.duration_s) || 0) * 10) / 10,
          allOk: d.ok !== false,
        };
      }
    }

    const isStagingActive =
      Boolean(activeDownload) ||
      (!stagedItem &&
        task.status === 'running' &&
        totalBands > 0 &&
        doneDownloads.length + failedDownloads.length < totalBands);

    const overallPct = isStagingActive
      ? activeDownload?.overall_pct ??
        Math.round((doneDownloads.length / Math.max(1, totalBands)) * 100)
      : 100;

    return {
      firstStacIndex,
      downloads,
      stagedFiles: stagedItem?.files || [],
      totalBands,
      doneCount: stagedItem && doneDownloads.length === 0 ? stagedItem.files.length : doneDownloads.length,
      failedDownloads,
      activeDownload,
      totalSizeMb,
      totalDurationS,
      scenes: Object.values(sceneMap),
      isStagingActive,
      overallPct,
    };
  }, [relevantActivities, task.status]);

  const handleOpen3D = () => {
    if (!onOpenTerrain3D) {
      onNotify?.('3D Terrain & LiDAR Viewer will be mounted in Phase 5.', 'info');
      return;
    }
    const payloadUrl = terrain3dArt
      ? typeof terrain3dArt === 'object' && terrain3dArt.url
        ? terrain3dArt.url
        : `/api/tasks/${taskId}/artifacts/${getBasename(
            typeof terrain3dArt === 'string' ? terrain3dArt : terrain3dArt.name
          )}`
      : `/api/runs/${taskId}/terrain_3d.json`;

    const availableTextures = artifacts.filter((a) => {
      const n = (typeof a === 'string' ? a : a.name || '').toLowerCase();
      return (
        (n.endsWith('.png') || n.endsWith('.jpg') || n.endsWith('.tif')) &&
        !n.includes('profile.svg') &&
        !n.includes('terrain_3d')
      );
    });

    onOpenTerrain3D({
      taskId,
      payloadUrl,
      availableTextures,
      title: isLidar
        ? 'Interactive 3D LiDAR Canopy & Structures'
        : 'Interactive 3D Digital Elevation Model',
    });
  };

  const sortedTurns = useMemo(() => {
    return [...conversationTurns].sort((a, b) => {
      const ta = a.timestamp ?? 0;
      const tb = b.timestamp ?? 0;
      if (ta !== tb) return ta - tb;
      return (a.seq ?? 0) - (b.seq ?? 0);
    });
  }, [conversationTurns]);

  const latestDelegatedIdx = useMemo(() => {
    let idx = -1;
    sortedTurns.forEach((t, i) => {
      if (t.type === 'task_delegated') idx = i;
    });
    return idx;
  }, [sortedTurns]);

  const hasTaskRunContent = Boolean(
    inputGateActivity ||
      task.status !== 'idle' ||
      task.answer ||
      task.plan ||
      task.stacPreview ||
      artifacts.length > 0 ||
      relevantActivities.length > 0
  );

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [sortedTurns.length]);

  const statusBadgeVariant: 'running' | 'success' | 'destructive' | 'warning' | 'secondary' =
    task.status === 'running'
      ? 'running'
      : task.status === 'done'
        ? 'success'
        : task.status === 'failed'
          ? 'destructive'
          : task.status === 'pending_approval' || task.status === 'pending_stac_approval'
            ? 'warning'
            : 'secondary';

  const renderTaskRunSections = () => (
    <div className="flex flex-col gap-3 w-full my-1">
      {/* 1. Queued Status Banner */}
      {task.status === 'queued' && (
        <div
          className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-3.5 flex items-center justify-between gap-3"
          style={{ borderLeft: '4px solid #F59E0B' }}
        >
          <div className="flex flex-col gap-1">
            <span className="text-xs font-bold text-amber-400">
              ⏳ Task Queued — Waiting for Container RAM
            </span>
            <span className="text-[11.5px] text-muted-foreground font-mono">
              {task.step || 'This job will start automatically as soon as an active container finishes and frees RAM.'}
            </span>
          </div>
          {onCancelTask && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-xs border-amber-500/40 text-amber-300 hover:bg-amber-500/20"
              onClick={() => onCancelTask(taskId)}
            >
              Cancel Queue
            </Button>
          )}
        </div>
      )}

      {/* 2. Input Quality Gate Status Card */}
      {inputGateActivity && (
        <div>
          <ValidationViewer activity={inputGateActivity} />
        </div>
      )}

      {/* 3. Autonomous STAC Satellite Preview & Approval Gate */}
      {task.status === 'pending_stac_approval' && task.stacPreview && (
        <div
          className="bg-card border border-border rounded-lg p-3.5"
          style={{ borderLeft: '4px solid var(--primary)' }}
        >
          <div className="flex justify-between items-center mb-2.5 flex-wrap gap-1.5">
            <span className="flex items-center gap-1.5 text-[13px] font-bold text-sky-400">
              <Satellite className="h-4 w-4 shrink-0" />
              <span>Satellite Scene Previews — Review Before Native-Resolution Staging</span>
            </span>
            <span className="font-mono text-[10.5px] text-sky-400 bg-sky-500/15 px-2 py-0.5 rounded-lg border border-sky-500/30">
              100% Native Resolution Preserved
            </span>
          </div>

          {task.stacPreview.explanation && (
            <div className="text-xs text-foreground mb-2.5 leading-relaxed">
              <MarkdownView content={task.stacPreview.explanation} />
            </div>
          )}

          <div className="font-mono text-[11px] text-muted-foreground bg-muted px-2.5 py-2 rounded-lg mb-3 flex flex-wrap gap-3.5">
            <span>
              <strong className="text-foreground">Location:</strong>{' '}
              {task.stacPreview.location_name || 'Custom AOI'}
            </span>
            {task.stacPreview.bbox && (
              <span>
                <strong className="text-foreground">BBox:</strong> [
                {task.stacPreview.bbox.map((n) => Number(n).toFixed(4)).join(', ')}]
              </span>
            )}
            {task.stacPreview.native_grid_estimate && (
              <span>
                <strong className="text-foreground">Native Grid:</strong> ~
                {task.stacPreview.native_grid_estimate.estimated_width_px}×
                {task.stacPreview.native_grid_estimate.estimated_height_px} px (
                {task.stacPreview.native_grid_estimate.native_resolution_m}m native res,{' '}
                {task.stacPreview.native_grid_estimate.area_km2} km²)
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-3.5">
            {(task.stacPreview.scenes || []).map((sc, idx) => (
              <div
                key={sc.id || idx}
                className="bg-muted border border-border rounded-lg overflow-hidden"
              >
                {sc.thumbnail ? (
                  <div className="bg-background text-center h-[140px] flex items-center justify-center overflow-hidden">
                    <img
                      src={sc.thumbnail}
                      alt={sc.label || sc.id || `Scene ${idx + 1}`}
                      className="max-h-[140px] max-w-full object-contain"
                    />
                  </div>
                ) : (
                  <div className="font-mono h-[100px] bg-background text-muted-foreground flex items-center justify-center text-[11px]">
                    No preview thumbnail
                  </div>
                )}
                <div className="p-2 text-[11px]">
                  <div className="font-bold text-foreground mb-1">
                    {sc.label || `Scene ${idx + 1}`}
                  </div>
                  <div className="font-mono text-[10px] text-muted-foreground leading-relaxed space-y-0.5">
                    <div>
                      <strong className="text-foreground">Collection:</strong> {sc.collection}
                    </div>
                    <div>
                      <strong className="text-foreground">Date:</strong>{' '}
                      {(sc.datetime || '').slice(0, 10) || 'N/A'}
                    </div>
                    {sc.cloud_cover !== null && sc.cloud_cover !== undefined && (
                      <div>
                        <strong className="text-foreground">Cloud Cover:</strong> {sc.cloud_cover}%
                      </div>
                    )}
                    {sc.aoi_coverage_pct !== null && sc.aoi_coverage_pct !== undefined && (
                      <div>
                        <strong className="text-foreground">AOI Coverage:</strong>{' '}
                        {sc.aoi_coverage_pct}%
                      </div>
                    )}
                    <div>
                      <strong className="text-foreground">Bands:</strong>{' '}
                      {(sc.assets || []).join(', ')}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-2">
            <Button
              type="button"
              variant="primary"
              className="w-full bg-[var(--primary)] hover:bg-sky-500 text-white font-bold text-xs h-8"
              onClick={() => onApprovePlan?.(taskId)}
            >
              ✓ Approve & Stage Native-Resolution Images
            </Button>
            <div className="flex gap-2">
              <Input
                type="text"
                className="flex-1 h-8 text-[11.5px] bg-muted border-border"
                placeholder="Or give feedback (e.g., 'cloudy, search July 2024 instead')…"
                value={revisionFeedback}
                onChange={(e) => setRevisionFeedback(e.target.value)}
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-8 px-3 text-xs bg-muted border border-border"
                onClick={() => {
                  if (!revisionFeedback.trim()) {
                    onNotify?.('Please enter feedback for the satellite search.', 'warning');
                    return;
                  }
                  onRevisePlan?.(taskId, revisionFeedback.trim());
                  setRevisionFeedback('');
                }}
              >
                Search Again
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 4. Plan Approval Gate */}
      {task.status === 'pending_approval' && (
        <div
          className="bg-card border border-border rounded-lg p-3.5"
          style={{ borderLeft: '4px solid #14B8A6' }}
        >
          <div className="flex justify-between items-center mb-2">
            <span className="flex items-center gap-1.5 text-[13px] font-semibold text-sky-400">
              <ClipboardList className="h-4 w-4 shrink-0" />
              <span>Plan Proposed — User Review Required</span>
            </span>
            <span className="font-mono text-[10.5px] text-muted-foreground">
              Autonomous container paused
            </span>
          </div>
          <div className="text-foreground text-xs mb-3">
            <MarkdownView content={task.plan || 'No plan details provided.'} />
          </div>
          <div className="flex flex-col gap-2">
            <Button
              type="button"
              variant="teal"
              className="w-full font-bold text-xs h-8"
              onClick={() => onApprovePlan?.(taskId)}
            >
              ✓ Approve Plan & Execute Analysis
            </Button>
            <div className="flex gap-2">
              <Input
                type="text"
                className="flex-1 h-8 text-[11.5px] bg-muted border-border"
                placeholder="Request plan revisions (e.g., 'use threshold 0.25 and add confidence map')…"
                value={revisionFeedback}
                onChange={(e) => setRevisionFeedback(e.target.value)}
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-8 px-3 text-xs bg-muted border border-border"
                onClick={() => {
                  if (!revisionFeedback.trim()) {
                    onNotify?.('Please enter revision feedback.', 'warning');
                    return;
                  }
                  onRevisePlan?.(taskId, revisionFeedback.trim());
                  setRevisionFeedback('');
                }}
              >
                Send Revision
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 5. Findings / Summary Card (Persistent across vision feedback loops) */}
      {findingsContent && (
        <div className="bg-muted border border-border rounded-lg p-3.5 shadow-sm">
          <div className="flex items-center gap-2 mb-2.5">
            {isDone ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
            ) : isFailed ? (
              <XCircle className="h-4 w-4 text-rose-400 shrink-0" />
            ) : (
              <Sparkles className="h-4 w-4 text-sky-400 shrink-0 animate-pulse" />
            )}
            <span className="font-bold text-[13px] text-foreground">
              {isDone
                ? 'Analysis Complete — Findings & Evidence'
                : isFailed
                ? 'Task Failed — Details'
                : 'Current Analysis Findings'}
            </span>
            {isDone && (
              <span className="text-[10px] bg-emerald-500/20 text-emerald-400 px-2 py-0.5 rounded-lg font-semibold font-mono">
                DONE
              </span>
            )}
            {!isDone && !isFailed && (
              <span className="text-[10px] bg-sky-500/20 text-sky-400 px-2 py-0.5 rounded-lg font-semibold font-mono">
                LIVE
              </span>
            )}
          </div>
          <div className="max-h-[550px] overflow-y-auto text-foreground text-xs leading-relaxed">
            <OpenUIRenderer content={findingsContent} isStreaming={!isDone && !isFailed} />
          </div>
        </div>
      )}

      {/* 5b. Interactive Generative HTML Card if produced */}
      {htmlCardArt && (
        <div className="bg-card rounded-xl p-3 border border-sky-500/30 shadow-md">
          <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-border text-[11px] text-sky-400">
            <span className="flex items-center gap-1.5 font-semibold">
              <Sparkles className="h-4 w-4 text-sky-400" />
              <span>
                Interactive Analysis Card (
                {getBasename(typeof htmlCardArt === 'string' ? htmlCardArt : htmlCardArt.name)})
              </span>
            </span>
            <span className="text-[10px] font-mono bg-sky-500/20 text-sky-400 px-2 py-0.5 rounded-full">
              Interactive Generative UI
            </span>
          </div>
          <iframe
            src={
              typeof htmlCardArt === 'object' && htmlCardArt.url
                ? htmlCardArt.url
                : `/api/tasks/${taskId}/artifacts/${getBasename(
                    typeof htmlCardArt === 'string' ? htmlCardArt : htmlCardArt.name
                  )}`
            }
            title="Interactive Analysis Card"
            className="w-full h-[500px] rounded-lg border border-border bg-white"
            sandbox="allow-scripts allow-same-origin"
          />
        </div>
      )}

      {/* 6. Time Series Animation & Synchronized Frame Viewer */}
      {hasTimeline && (
        <div className="bg-card rounded-lg p-3 border border-border">
          {onAnimateOnGlobe && (
            <div className="flex items-center justify-between gap-2 mb-2 pb-1.5 border-b border-border/70">
              <span className="text-[11px] font-semibold text-foreground">
                Time-Series Frames
              </span>
              <button
                type="button"
                onClick={onAnimateOnGlobe}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-primary/15 hover:bg-primary/25 border border-primary/40 text-[10.5px] font-semibold text-teal-400 transition-colors"
              >
                <Map className="h-3 w-3 shrink-0" />
                <span>Animate on 3D Globe</span>
              </button>
            </div>
          )}
          {(timelineFrame || gifArt) &&
            (() => {
              const frameFname =
                timelineFrame && timelineFrame.file ? getBasename(timelineFrame.file) : '';
              const matchingArt = frameFname
                ? artifacts.find(
                    (a) => getBasename(typeof a === 'string' ? a : a.name) === frameFname
                  )
                : null;
              const gifUrl = gifArt
                ? typeof gifArt === 'string'
                  ? `/runs/${gifArt}`
                  : gifArt.url
                : timelineFrame && timelineFrame.gif_url
                ? timelineFrame.gif_url
                : null;
              const initialSrc =
                matchingArt && typeof matchingArt === 'object' && matchingArt.url
                  ? matchingArt.url
                  : timelineFrame && timelineFrame.png_url
                  ? timelineFrame.png_url
                  : frameFname
                  ? `/api/tasks/${taskId}/artifacts/${frameFname}`
                  : gifUrl;

              if (!initialSrc) return null;

              return (
                <div className="text-center mb-2.5">
                  <div className="relative inline-block max-w-full">
                    <img
                      src={initialSrc}
                      alt="Time Series Frame"
                      className="max-h-[400px] max-w-full h-auto mx-auto rounded-lg border border-border block"
                      onError={(e) => {
                        const imgEl = e.currentTarget;
                        if (imgEl.dataset.triedFallback === 'true') {
                          if (gifUrl && imgEl.src !== gifUrl) {
                            imgEl.dataset.triedFallback = 'gif';
                            imgEl.src = gifUrl;
                          }
                          return;
                        }
                        imgEl.dataset.triedFallback = 'true';
                        if (frameFname) {
                          const fbUrl = `/api/tasks/${taskId}/artifacts/${frameFname}`;
                          if (imgEl.src !== fbUrl) {
                            imgEl.src = fbUrl;
                            return;
                          }
                        }
                        if (gifUrl && imgEl.src !== gifUrl) {
                          imgEl.src = gifUrl;
                        }
                      }}
                    />
                    {timelineFrame && (timelineFrame.label || timelineFrame.date) && (
                      <div className="absolute bottom-2.5 left-3 bg-card/85 backdrop-blur-xs text-sky-400 px-2.5 py-1 rounded-lg text-[11px] font-semibold font-mono border border-sky-400/30">
                        {timelineFrame.label || timelineFrame.date || ''}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}
          {renderTimeSeriesPanel?.({
            taskId,
            runDir: task.run_dir,
            onFrameChange: (frame) => setTimelineFrame(frame),
          })}
        </div>
      )}

      {/* 7. See Outputs, 3D Terrain / LiDAR & Profile Section */}
      {(() => {
        const frameSet = new Set(
          (task.timelineFrames || []).map(
            (f) => f.replace(/\\/g, '/').split('/').pop()?.toLowerCase() || ''
          )
        );
        const visibleOutputs = (task.artifacts || []).filter((art) => {
          const raw = typeof art === 'string' ? art : art.name || art.path || '';
          const base = raw.replace(/\\/g, '/').split('/').pop() || raw;
          const lower = base.toLowerCase();
          if (!lower || lower.endsWith('.gif') || frameSet.has(lower)) return false;
          if (
            (frameSet.size > 0 || task.artifacts?.some((a) => (typeof a === 'string' ? a : a.name || '').toLowerCase().endsWith('.gif'))) &&
            /^(?:thematic_)?frame_\d+\.(png|jpg|jpeg|webp)$/i.test(base)
          ) {
            return false;
          }
          return true;
        });

        if (visibleOutputs.length === 0 && !canShow3D && !profileSvgArt) return null;

        return (
          <div className="bg-muted border border-border rounded-lg p-3 flex flex-col gap-2.5">
            {visibleOutputs.length > 0 && (onSeeOutputs || onOpenDashboard) && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">
                  {visibleOutputs.length} {visibleOutputs.length === 1 ? 'Output' : 'Outputs'} Ready
                </span>
                <div className="flex items-center gap-1.5">
                  {onOpenDashboard && (
                    <Button
                      type="button"
                      size="sm"
                      className="h-7 text-[11px] px-2.5 gap-1.5 text-white bg-sky-600 hover:bg-sky-500"
                      onClick={() => onOpenDashboard()}
                      title="Open full-screen LLM-generated Scientific Dashboard for this task"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Scientific Dashboard</span>
                    </Button>
                  )}
                  {onSeeOutputs && (
                    <Button
                      type="button"
                      size="sm"
                      className="h-7 text-[11px] px-2.5 gap-1.5 text-white bg-teal-600 hover:bg-teal-500"
                      onClick={onSeeOutputs}
                      title="Zoom globe to this workspace location and open Analysis Overlays"
                    >
                      <Layers className="h-3.5 w-3.5" />
                      <span>See Outputs</span>
                    </Button>
                  )}
                </div>
              </div>
            )}

            {canShow3D && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">
                  {isLidar ? '3D LiDAR & Canopy Model Ready' : '3D Terrain Elevation Model Ready'}
                </span>
                <Button
                  type="button"
                  size="sm"
                  className="h-7 text-[11px] px-2.5 gap-1 text-white"
                  style={{ backgroundColor: isLidar ? '#047857' : 'var(--primary)' }}
                  onClick={handleOpen3D}
                  title={
                    isLidar
                      ? 'Open interactive 3D LiDAR Canopy & Structures Inspector'
                      : 'Open interactive 3D terrain viewer'
                  }
                >
                  {isLidar ? (
                    <>
                      <Trees className="h-3.5 w-3.5" />
                      <span>View 3D LiDAR & Canopy</span>
                    </>
                  ) : (
                    <>
                      <Mountain className="h-3.5 w-3.5" />
                      <span>View 3D Terrain</span>
                    </>
                  )}
                </Button>
              </div>
            )}

            {/* Embedded Elevation Cross-Section Chart if available */}
            {profileSvgArt && (
              <div className="bg-card rounded-lg p-2.5 border border-border text-center">
                <img
                  src={
                    typeof profileSvgArt === 'object' && profileSvgArt.url
                      ? profileSvgArt.url
                      : `/api/tasks/${taskId}/artifacts/${getBasename(
                          typeof profileSvgArt === 'string' ? profileSvgArt : profileSvgArt.name
                        )}`
                  }
                  alt="Elevation Cross-Section Profile"
                  className="max-w-full h-auto block mx-auto rounded-lg"
                />
              </div>
            )}
          </div>
        );
      })()}

      {/* 8. Live Execution & Reasoning Activity Feed */}
      {relevantActivities.length > 0 && (
        <div className="bg-muted border border-border rounded-lg p-3.5">
          <div className={`flex items-center justify-between ${showLogs ? 'mb-2' : ''}`}>
            <span className="flex items-center gap-1.5 font-semibold text-xs text-foreground">
              <Microscope className="h-4 w-4 text-sky-400 shrink-0" />
              <span>Execution Log & Reasoning ({relevantActivities.length} events)</span>
            </span>
            <button
              type="button"
              className="text-[11px] bg-muted text-foreground border border-border hover:border-border px-2 py-0.5 rounded-lg cursor-pointer"
              onClick={() => setShowLogs(!showLogs)}
            >
              {showLogs ? 'Hide Events' : 'Show Events'}
            </button>
          </div>

          {showLogs && (
            <div className="relative mt-2.5">
              <div
                ref={activityRef}
                onWheel={handleWheel}
                onScroll={handleScroll}
                className="max-h-[540px] overflow-y-auto overflow-x-hidden flex flex-col gap-2 scroll-smooth"
                style={{ overscrollBehavior: 'contain' }}
              >
                {relevantActivities.map((act: ActivityItem, i: number) => {
                  // A. Claude Thinking Trace
                  if (act.type === 'thinking' && 'text' in act) {
                    const textStr = act.text || '';
                    const wordCount = textStr.trim()
                      ? textStr.trim().split(/\s+/).filter(Boolean).length
                      : 0;
                    const charCount = textStr.length;

                    return (
                      <details
                        key={i}
                        className="border border-border rounded-lg bg-background px-3 py-2"
                      >
                        <summary className="font-mono text-[11px] cursor-pointer text-sky-400 font-semibold select-none flex items-center justify-between">
                          <span className="flex items-center gap-1.5">
                            <Brain className="h-3.5 w-3.5 shrink-0 inline text-teal-400" />
                            <span>
                              Reasoning trace ({wordCount} words · {charCount} chars)
                            </span>
                          </span>
                          <span className="text-[10px] text-muted-foreground font-normal">
                            ↕ scrollable
                          </span>
                        </summary>
                        <div
                          className="font-mono whitespace-pre-wrap text-[11px] mt-2 text-foreground break-words max-h-[360px] overflow-y-auto p-3 bg-background rounded-lg border border-border leading-relaxed select-text"
                          style={{
                            borderLeft: '3px solid var(--primary)',
                          }}
                        >
                          {textStr || 'Thinking…'}
                        </div>
                      </details>
                  );
                }

                // B. Assistant Markdown & OpenUI Text
                if (act.type === 'text' && 'text' in act) {
                  if (!act.text || !act.text.trim()) return null;
                  return (
                    <div
                      key={i}
                      className="px-2.5 py-1.5 bg-card rounded-lg border border-border text-foreground text-[11.5px]"
                    >
                      <OpenUIRenderer content={act.text} isStreaming={!isDone && !isFailed} />
                    </div>
                  );
                }

                // C. Tool Execution Card
                if (act.type === 'tool') {
                  const argsObj =
                    typeof act.args === 'object' && act.args !== null
                      ? (act.args as Record<string, unknown>)
                      : null;
                  const codeStr =
                    argsObj && typeof argsObj.code === 'string' ? argsObj.code : null;
                  const inputFilesList =
                    argsObj && Array.isArray(argsObj.input_files)
                      ? (argsObj.input_files as string[])
                      : null;
                  const isStacSearch = act.toolName === 'search_stac';
                  const isStacPropose = act.toolName === 'propose_stac_scenes';
                  const shortArgs =
                    !codeStr && !isStacSearch && !isStacPropose
                      ? typeof act.args === 'string'
                        ? act.args
                        : JSON.stringify(act.args || {})
                      : '';

                  const borderColor = act.running
                    ? '#38BDF8'
                    : act.ok
                    ? '#10B981'
                    : '#EF4444';
                  const leftBorderColor = act.running
                    ? '#38BDF8'
                    : act.ok
                    ? '#10B981'
                    : '#EF4444';

                  return (
                    <div
                      key={i}
                      className="bg-card rounded-lg px-2.5 py-2"
                      style={{
                        border: `1px solid ${borderColor}`,
                        borderLeft: `3px solid ${leftBorderColor}`,
                      }}
                    >
                      <div className="flex items-center gap-2 text-[11.5px] flex-wrap">
                        <span
                          className={`font-mono font-semibold flex items-center gap-1.5 ${
                            act.running
                              ? 'text-sky-400'
                              : act.ok
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                          }`}
                        >
                          {isStacSearch || isStacPropose ? (
                            <Satellite className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <Wrench className="h-3.5 w-3.5 shrink-0" />
                          )}
                          <span>
                            {isStacSearch
                              ? 'STAC Catalog Search (search_stac)'
                              : isStacPropose
                              ? 'Propose Satellite Previews (propose_stac_scenes)'
                              : act.toolName}
                          </span>
                        </span>
                        {(act.code_attempt || act.attempt) && (() => {
                          const isCodeTool =
                            act.toolName === 'run_geospatial_code' ||
                            act.toolName === 'run_sandbox_python_code';
                          const shownAtt = isCodeTool
                            ? act.code_attempt || act.attempt
                            : act.attempt;
                          if (!shownAtt) return null;
                          const label = isCodeTool
                            ? act.max_attempts
                              ? shownAtt <= act.max_attempts
                                ? `att ${shownAtt}/${act.max_attempts}`
                                : `fix #${shownAtt - act.max_attempts}`
                              : `att ${shownAtt}`
                            : `step #${shownAtt}`;
                          return (
                            <span className="font-mono text-[10px] bg-muted text-foreground px-1.5 py-0.5 rounded-lg">
                              {label}
                            </span>
                          );
                        })()}
                        <span
                          className="font-mono ml-auto text-[10.5px] font-semibold"
                          style={{
                            color: act.running
                              ? '#38BDF8'
                              : act.ok
                              ? '#10B981'
                              : '#F87171',
                          }}
                        >
                          {act.running
                            ? isStacSearch
                              ? '⏳ querying Planetary Computer STAC…'
                              : '⏳ running in sandbox…'
                            : `${act.duration_s != null ? `${act.duration_s}s · ` : ''}exit ${
                                act.exit_code ?? '—'
                              }`}
                        </span>
                      </div>

                      {isStacSearch && argsObj && (
                        <div className="font-mono text-[10.5px] text-foreground mt-1.5 bg-background px-2 py-1.5 rounded-lg border border-border flex flex-wrap gap-2.5">
                          {Boolean(argsObj.location_name) && (
                            <span>
                              <strong>Location:</strong> {String(argsObj.location_name)}
                            </span>
                          )}
                          {Boolean(argsObj.collections) && (
                            <span>
                              <strong>Collections:</strong>{' '}
                              {Array.isArray(argsObj.collections)
                                ? argsObj.collections.join(', ')
                                : String(argsObj.collections)}
                            </span>
                          )}
                          {Boolean(argsObj.start_date || argsObj.end_date) && (
                            <span>
                              <strong>Dates:</strong> {String(argsObj.start_date || '…')} →{' '}
                              {String(argsObj.end_date || '…')}
                            </span>
                          )}
                          {Array.isArray(argsObj.bbox) && (
                            <span>
                              <strong>BBox:</strong> [
                              {argsObj.bbox.map((n) => Number(n).toFixed(3)).join(', ')}]
                            </span>
                          )}
                          {argsObj.max_cloud_cover != null && (
                            <span>
                              <strong>Max Cloud:</strong> {String(argsObj.max_cloud_cover)}%
                            </span>
                          )}
                        </div>
                      )}

                      {isStacPropose && argsObj && (
                        <div className="font-mono text-[10.5px] text-foreground mt-1.5 bg-background px-2 py-1.5 rounded-lg border border-border">
                          <div>
                            <strong>Location:</strong>{' '}
                            {String(argsObj.location_name || 'Target AOI')} •{' '}
                            <strong>Proposed Scenes:</strong>{' '}
                            {Array.isArray(argsObj.scenes) ? argsObj.scenes.length : 0}
                          </div>
                          {Array.isArray(argsObj.scenes) && argsObj.scenes.length > 0 && (
                            <div className="mt-1 text-muted-foreground text-[10px]">
                              {argsObj.scenes
                                .map(
                                  (s: Record<string, unknown>) =>
                                    `${s.collection || 'STAC'} (${String(
                                      s.datetime || s.id || ''
                                    ).slice(0, 10)})`
                                )
                                .join(' · ')}
                            </div>
                          )}
                        </div>
                      )}

                      {inputFilesList && inputFilesList.length > 0 && (
                        <div className="font-mono text-[10px] text-muted-foreground mt-1 flex items-center gap-1">
                          <FolderOpen className="h-3 w-3 shrink-0" />
                          <span>
                            Inputs ({inputFilesList.length}):{' '}
                            {inputFilesList.map(getBasename).slice(0, 6).join(', ')}
                            {inputFilesList.length > 6
                              ? ` +${inputFilesList.length - 6} more`
                              : ''}
                          </span>
                        </div>
                      )}

                      {codeStr && (
                        <details className="mt-1.5 text-[10.5px]">
                          <summary className="font-mono cursor-pointer text-sky-400 font-semibold select-none flex items-center gap-1">
                            <Code2 className="h-3.5 w-3.5 shrink-0 inline" />
                            <span>
                              Agent Python Code ({codeStr.split('\n').length} lines)
                            </span>
                          </summary>
                          <pre className="font-mono mt-1 p-2 bg-background border border-border rounded-lg overflow-x-auto overflow-y-auto whitespace-pre-wrap break-words max-h-[260px] text-[10px] text-foreground">
                            {codeStr}
                          </pre>
                        </details>
                      )}

                      {shortArgs && (
                        <div className="font-mono text-[10.5px] text-muted-foreground break-all mt-1">
                          {shortArgs.length > 260 ? `${shortArgs.slice(0, 257)}…` : shortArgs}
                        </div>
                      )}

                      {(act.error || act.stdout) && (
                        <details
                          open={act.ok === false || undefined}
                          className="mt-1.5 text-[10.5px]"
                        >
                          <summary
                            className="font-mono cursor-pointer select-none"
                            style={{ color: act.ok === false ? '#FCA5A5' : '#94A3B8' }}
                          >
                            {isStacSearch ? '📄 STAC Search Results' : '📄 Output / Logs'}
                          </summary>
                          <pre
                            className="font-mono mt-1 px-2 py-1.5 bg-background border border-border rounded-lg overflow-x-auto overflow-y-auto whitespace-pre-wrap break-all max-h-[220px] max-w-full text-[10px]"
                            style={{ color: act.ok === false ? '#FECACA' : '#CBD5E1' }}
                          >
                            {act.error || act.stdout}
                          </pre>
                        </details>
                      )}
                    </div>
                  );
                }

                // D. Unified STAC Satellite Imagery Staging Card (real-time progress + auto-collapsing summary)
                if (act.type === 'stac_download' || act.type === 'stac_staged') {
                  if (i !== stacStagingSummary.firstStacIndex) {
                    return null;
                  }
                  const {
                    totalBands,
                    doneCount,
                    failedDownloads,
                    activeDownload,
                    totalSizeMb,
                    totalDurationS,
                    scenes,
                    isStagingActive,
                    overallPct,
                    stagedFiles,
                  } = stacStagingSummary;
                  const hasFailure = failedDownloads.length > 0 && !isStagingActive;
                  const borderColor = isStagingActive
                    ? '#38BDF8'
                    : hasFailure
                    ? '#EF4444'
                    : 'var(--primary)';
                  const leftBorderColor = isStagingActive
                    ? '#38BDF8'
                    : hasFailure
                    ? '#EF4444'
                    : '#10B981';

                  return (
                    <div
                      key="stac-staging-unified"
                      className="bg-card rounded-lg p-3 text-foreground"
                      style={{
                        border: `1px solid ${borderColor}`,
                        borderLeft: `4px solid ${leftBorderColor}`,
                      }}
                    >
                      <div className="flex items-center gap-2 text-xs font-bold mb-1">
                        <Download
                          className={`h-4 w-4 shrink-0 ${
                            isStagingActive
                              ? 'text-sky-400 animate-pulse'
                              : hasFailure
                              ? 'text-rose-400'
                              : 'text-emerald-400'
                          }`}
                        />
                        <span>
                          {isStagingActive
                            ? 'Staging Satellite Imagery'
                            : 'Satellite Imagery Staged'}
                        </span>
                        <span className="font-mono text-[10.5px] text-muted-foreground font-medium">
                          ({doneCount}/{totalBands || stagedFiles.length} bands)
                        </span>
                        <span
                          className="ml-auto font-mono text-[10px] px-2 py-0.5 rounded-lg font-bold uppercase"
                          style={{
                            background: isStagingActive
                              ? 'rgba(56, 189, 248, 0.15)'
                              : hasFailure
                              ? 'rgba(239, 68, 68, 0.15)'
                              : 'rgba(16, 185, 129, 0.15)',
                            color: isStagingActive
                              ? '#38BDF8'
                              : hasFailure
                              ? '#FCA5A5'
                              : '#34D399',
                          }}
                        >
                          {isStagingActive
                            ? `${overallPct}%`
                            : hasFailure
                            ? 'PARTIAL'
                            : 'STAGED'}
                        </span>
                      </div>

                      {/* Real-time active download progress bar */}
                      {isStagingActive ? (
                        <div className="mt-1.5 space-y-1.5">
                          <div className="w-full h-1.5 bg-muted overflow-hidden">
                            <div
                              className="h-full bg-sky-400 transition-all duration-300"
                              style={{ width: `${Math.max(4, Math.min(100, overallPct))}%` }}
                            />
                          </div>
                          {activeDownload && (
                            <div className="font-mono text-[10.5px] text-muted-foreground flex items-center justify-between gap-2">
                              <span className="truncate text-sky-400">
                                {activeDownload.filename}
                              </span>
                              <span className="shrink-0">
                                {activeDownload.band_pct != null
                                  ? `${activeDownload.band_pct}%`
                                  : 'reading…'}
                                {activeDownload.elapsed_s != null
                                  ? ` · ${activeDownload.elapsed_s}s`
                                  : ''}
                              </span>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="font-mono text-[10.5px] text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-0.5">
                          <span>
                            <strong className={hasFailure ? 'text-rose-400' : 'text-emerald-400'}>
                              {doneCount}/{totalBands || stagedFiles.length}
                            </strong>{' '}
                            staged
                          </span>
                          {totalSizeMb > 0 && (
                            <span>
                              Size: <strong className="text-foreground">{totalSizeMb} MB</strong>
                            </span>
                          )}
                          {totalDurationS > 0 && (
                            <span>
                              Time:{' '}
                              <strong className="text-foreground">
                                {totalDurationS >= 60
                                  ? `${Math.floor(totalDurationS / 60)}m ${Math.round(totalDurationS % 60)}s`
                                  : `${totalDurationS}s`}
                              </strong>
                            </span>
                          )}
                          {scenes.length > 0 && (
                            <span>
                              Scenes: <strong className="text-foreground">{scenes.length}</strong>
                            </span>
                          )}
                        </div>
                      )}

                      {/* Immediately surface failed bands if any */}
                      {failedDownloads.length > 0 && (
                        <div className="mt-2 space-y-1">
                          {failedDownloads.map((fd) => (
                            <div
                              key={fd.filename}
                              className="text-[11px] border border-rose-500/40 bg-rose-500/10 px-2 py-1 font-mono flex justify-between gap-2"
                            >
                              <span className="truncate text-foreground">{fd.filename}</span>
                              <span className="text-rose-400 shrink-0">{fd.error || 'failed'}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Collapsed Details Dropdown (Grouped by Scene/Date) */}
                      {(scenes.length > 0 || stagedFiles.length > 0) && (
                        <details className="mt-2 text-[10.5px]">
                          <summary className="font-mono cursor-pointer text-muted-foreground hover:text-foreground select-none">
                            Details ({scenes.length > 0 ? `${scenes.length} scene${scenes.length === 1 ? '' : 's'}` : `${stagedFiles.length} files`})
                          </summary>
                          <div className="mt-1.5 border-t border-border pt-1 space-y-1 max-h-[240px] overflow-y-auto">
                            {scenes.length > 0
                              ? scenes.map((sc) => (
                                  <div
                                    key={sc.key}
                                    className="text-[11px] text-foreground border-b border-border/60 last:border-none pb-1.5 pt-1"
                                  >
                                    <div className="flex justify-between items-center gap-2">
                                      <span className="font-mono font-semibold text-foreground truncate">
                                        {sc.label}
                                        {sc.bands.length > 0 && (
                                          <span className="text-muted-foreground font-normal ml-1.5">
                                            ({sc.bands.length} bands: {sc.bands.join(', ')})
                                          </span>
                                        )}
                                      </span>
                                      <span
                                        className="font-mono font-bold text-[10.5px] shrink-0"
                                        style={{ color: sc.allOk ? '#34D399' : '#F87171' }}
                                      >
                                        {sc.allOk ? 'STAGED' : 'ERROR'}
                                      </span>
                                    </div>
                                    <div className="flex gap-4 mt-0.5 text-muted-foreground font-mono text-[10px]">
                                      <span>Size: {sc.sizeMb} MB</span>
                                      <span>Duration: {sc.durationS}s</span>
                                    </div>
                                  </div>
                                ))
                              : stagedFiles.map((sf) => (
                                  <div key={sf} className="font-mono text-[10.5px] text-foreground py-0.5 truncate">
                                    {getBasename(sf)}
                                  </div>
                                ))}
                          </div>
                        </details>
                      )}
                    </div>
                  );
                }

                // F. STAC Preview Ready Event Card
                if (act.type === 'stac_preview_ready' && 'preview' in act) {
                  const scCount =
                    act.preview && Array.isArray(act.preview.scenes)
                      ? act.preview.scenes.length
                      : 0;
                  return (
                    <div
                      key={i}
                      className="bg-muted rounded-lg px-2.5 py-2"
                      style={{
                        border: '1px solid var(--primary)',
                        borderLeft: '3px solid #38BDF8',
                      }}
                    >
                      <div className="font-mono font-semibold text-[11.5px] text-sky-400 flex items-center gap-1.5">
                        <Satellite className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          STAC Satellite Previews Ready ({scCount} scene
                          {scCount === 1 ? '' : 's'} proposed for review)
                        </span>
                      </div>
                    </div>
                  );
                }

                // G. Vision Check Status Card
                if (act.type === 'vision_check' && 'image' in act) {
                  const imgName = getBasename(act.image) || 'image';
                  const isStarted = act.state === 'started';
                  const isOk = act.verdict === 'ok';
                  const isBad =
                    act.verdict === 'needs_revision' ||
                    act.verdict === 'not_verified' ||
                    act.verdict === 'insufficient_data';

                  if (isStarted) {
                    return (
                      <div
                        key={i}
                        className="px-2 py-1.5 mt-1 bg-card rounded-lg"
                        style={{ borderLeft: '3px solid #3B82F6' }}
                      >
                        <div className="flex items-center gap-2 text-[11px] text-sky-400">
                          <Eye className="h-3.5 w-3.5 shrink-0" />
                          <span className="font-mono font-semibold">
                            Starting Visual QA: {imgName}
                          </span>
                          {act.index && act.total && (
                            <span className="font-mono ml-auto text-[10.5px] text-muted-foreground">
                              {act.index} / {act.total}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={i}
                      className="px-2 py-1.5 bg-card border border-border rounded-lg"
                    >
                      <div className="flex items-center gap-2 text-[11px]">
                        <Eye className="h-3.5 w-3.5 text-foreground shrink-0" />
                        <span className="font-mono font-semibold text-foreground">
                          Visual QA: {imgName}
                        </span>
                        <span
                          className="font-mono ml-auto text-[10.5px] font-semibold"
                          style={{
                            color: isOk ? '#10B981' : isBad ? '#EF4444' : '#F59E0B',
                          }}
                        >
                          {act.verdict || 'checking…'}
                        </span>
                      </div>
                      {act.text && act.text !== 'ok' && (
                        <div className="text-[10.5px] text-foreground mt-1 whitespace-pre-wrap break-words">
                          {act.text}
                        </div>
                      )}
                    </div>
                  );
                }

                // H. All other vision_* events delegated to ValidationViewer
                if (act.type && act.type.startsWith('vision_')) {
                  return <ValidationViewer key={i} activity={act} />;
                }

                return null;
              })}
            </div>

              {/* Floating Jump to Top Pill when scrolled down */}
              {showScrollTopBtn && (
                <button
                  type="button"
                  onClick={scrollToTop}
                  title="Scroll to top of activity log"
                  className="absolute top-2.5 right-4 z-10 flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-card/90 hover:bg-muted text-foreground text-[11px] font-medium shadow-lg backdrop-blur-sm transition-all duration-150 cursor-pointer border border-border"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                  <span>Scroll to top</span>
                </button>
              )}

              {/* Floating Jump to Bottom Pill when user scrolled up during active stream */}
              {showScrollBottomBtn && task.status === 'running' && (
                <button
                  type="button"
                  onClick={scrollToBottom}
                  className="absolute bottom-2.5 right-4 z-10 flex items-center gap-1.5 px-3 py-1 rounded-lg bg-sky-600/90 hover:bg-sky-500 text-white text-[11px] font-medium shadow-lg backdrop-blur-sm transition-all duration-150 animate-in fade-in slide-in-from-bottom-2 cursor-pointer border border-sky-400/30"
                >
                  <ArrowDown className="h-3.5 w-3.5 animate-bounce" />
                  <span>Resume auto-scroll</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* Sticky Workspace Sub-Header */}
      <div className="shrink-0 flex items-center justify-between gap-2 border-b border-border bg-background/95 px-4 py-2.5 backdrop-blur-md">
        <div className="flex items-center gap-2 min-w-0">
          <Badge variant="secondary" className="font-mono text-[11px] shrink-0">
            #{taskNum}
          </Badge>
          <span className="truncate text-xs font-semibold text-foreground">
            {task.question && !task.question.startsWith('Slot idle')
              ? task.question
              : 'GeoLLM Assistant'}
          </span>
          <Badge variant={statusBadgeVariant} className="shrink-0">
            {statusLabel}
          </Badge>
          {task.status !== 'idle' && (
            <span className="hidden sm:inline font-mono text-[11px] text-muted-foreground tabular-nums shrink-0">
              {formatSeconds(task)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {sortedTurns.length > 0 && onClearHistory && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-[11px] gap-1 text-muted-foreground hover:text-destructive"
              onClick={() => onClearHistory(taskId)}
              title="Clear all chat messages in this workspace"
            >
              <Trash2 className="h-3 w-3" />
              <span>Clear History</span>
            </Button>
          )}

          {(task.status === 'queued' ||
            task.status === 'running' ||
            task.status === 'pending_approval' ||
            task.status === 'pending_stac_approval') && (
            <Button
              type="button"
              size="sm"
              variant="destructive"
              className="h-7 px-2 text-[11px] gap-1"
              onClick={() => onCancelTask?.(taskId)}
            >
              <Square className="h-3 w-3 fill-current" />
              <span>Stop</span>
            </Button>
          )}

          {(task.status === 'failed' || task.status === 'done' || task.status === 'partial') && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-[11px] gap-1 text-muted-foreground hover:text-foreground"
              onClick={() => onResetTask?.(taskId)}
              title="Reset this container sandbox and clear outputs"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset</span>
            </Button>
          )}
        </div>
      </div>

      {/* Unified Chronological Chatbot Feed */}
      <ChatMessageList className="flex-1 min-h-0">
        {sortedTurns.length === 0 && !hasTaskRunContent && (
          <div className="my-auto flex flex-col items-center justify-center py-12 text-center">
            <div className="mb-2 text-sm font-semibold text-foreground">
              GeoLLM Geospatial Workbench
            </div>
            <p className="max-w-sm text-xs text-muted-foreground leading-relaxed">
              Ask a geospatial question, inspect existing satellite outputs, or attach files below to run an autonomous analysis.
            </p>
          </div>
        )}

        {sortedTurns.map((turn, tIdx) => {
          const isUser = turn.role === 'user';

          if (turn.type === 'task_delegated') {
            if (tIdx === latestDelegatedIdx && hasTaskRunContent) {
              return <React.Fragment key={turn.id || `run-${tIdx}`}>{renderTaskRunSections()}</React.Fragment>;
            }
            return (
              <ChatSystemMessage key={turn.id || `delegated-${tIdx}`} variant="divider">
                Sub-agent run: {turn.question || turn.content}
              </ChatSystemMessage>
            );
          }

          if (isUser) {
            return (
              <ChatMessage key={turn.id || `turn-${tIdx}`} sender="user">
                <ChatMessageBubble
                  group="single"
                  metadata={
                    <ChatMessageMetadata timestamp={<Timestamp value={turn.timestamp} />} />
                  }
                >
                  <div className="whitespace-pre-wrap break-words">{turn.content}</div>
                </ChatMessageBubble>
              </ChatMessage>
            );
          }

          const badgeLabel =
            turn.type === 'visual_reply'
              ? 'VLM Inspection'
              : turn.type === 'clarification'
                ? 'Clarification'
                : null;

          return (
            <ChatMessage key={turn.id || `turn-${tIdx}`} sender="assistant">
              <ChatMessageBubble
                variant="ghost"
                metadata={
                  <ChatMessageMetadata timestamp={<Timestamp value={turn.timestamp} />} />
                }
              >
                {badgeLabel && (
                  <div className="mb-1.5">
                    <Badge variant={turn.type === 'clarification' ? 'warning' : 'secondary'}>
                      {badgeLabel}
                    </Badge>
                  </div>
                )}

                <OpenUIRenderer content={turn.content} onSendMessage={onSelectFollowUp} />

                {turn.thumb_url && (
                  <div className="mt-2.5 inline-flex flex-col gap-2 rounded-lg border border-border bg-card p-2">
                    <img
                      src={turn.thumb_url}
                      alt="VLM Visual Crop"
                      className="max-h-[240px] max-w-full rounded-md border border-border"
                    />
                    {turn.fly_to_bbox && onFlyToBbox && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => onFlyToBbox(turn.fly_to_bbox!)}
                        className="h-7 text-xs gap-1.5 self-start"
                      >
                        <Map className="h-3.5 w-3.5" />
                        <span>Zoom Globe to Feature</span>
                      </Button>
                    )}
                  </div>
                )}

                {turn.follow_ups && turn.follow_ups.length > 0 && onSelectFollowUp && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {turn.follow_ups.map((fu, fuIdx) => (
                      <button
                        key={`fu-${tIdx}-${fuIdx}`}
                        type="button"
                        onClick={() => onSelectFollowUp(fu)}
                        className="rounded-full border border-border bg-secondary/70 px-3 py-1 text-[11px] font-medium text-secondary-foreground hover:bg-secondary transition-colors cursor-pointer"
                      >
                        {fu}
                      </button>
                    ))}
                  </div>
                )}
              </ChatMessageBubble>
            </ChatMessage>
          );
        })}

        {hasTaskRunContent && latestDelegatedIdx === -1 && renderTaskRunSections()}
        <div ref={chatEndRef} />
      </ChatMessageList>
    </div>
  );
};

