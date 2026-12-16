import { Coordinates } from './location';
import {
  isActionableStatus,
  isAwaitingVerificationStatus,
  isTerminalIssueStatus,
  normalizeIssuePriorityKey,
  normalizeIssueStatusKey,
  PLANNING_CAPACITY_CONFIG,
  TaskPlanBucket,
} from './taskPriorityConfig';
import { ScoredPlanningCandidate } from './taskPriorityEngine';

export interface OperationalDateInfo {
  planningDate: string; // YYYY-MM-DD
  timezone: string;
  timezoneOffsetMinutes: number;
  startOfDayMs: number;
}

export function resolveTimezoneOffsetMinutes(offsetMinutes?: number | null): {
  offsetMinutes: number;
  timezone: string;
} {
  if (
    typeof offsetMinutes === 'number' &&
    Number.isFinite(offsetMinutes) &&
    Math.abs(offsetMinutes) <= 840
  ) {
    const clean = Math.trunc(offsetMinutes);
    if (clean === 330) {
      return { offsetMinutes: 330, timezone: 'Asia/Kolkata' };
    }
    if (clean === 0) {
      return { offsetMinutes: 0, timezone: 'UTC' };
    }
    const sign = clean >= 0 ? '+' : '-';
    const abs = Math.abs(clean);
    const hrs = String(Math.floor(abs / 60)).padStart(2, '0');
    const mins = String(abs % 60).padStart(2, '0');
    return { offsetMinutes: clean, timezone: `UTC${sign}${hrs}:${mins}` };
  }

  return {
    offsetMinutes: PLANNING_CAPACITY_CONFIG.DEFAULT_TIMEZONE_OFFSET_MINUTES,
    timezone: PLANNING_CAPACITY_CONFIG.DEFAULT_TIMEZONE,
  };
}

/**
 * Computes YYYY-MM-DD and start-of-day epoch ms in the operational city timezone
 * (default Asia/Kolkata +05:30) rather than the Convex/server local timezone.
 */
export function getOperationalPlanningDate(
  timestampMs: number = Date.now(),
  timezoneOffsetMinutes?: number | null
): OperationalDateInfo {
  const { offsetMinutes, timezone } = resolveTimezoneOffsetMinutes(timezoneOffsetMinutes);
  const offsetMs = offsetMinutes * 60_000;
  const shifted = new Date(timestampMs + offsetMs);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  const startOfDayMs =
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - offsetMs;

  return {
    planningDate: `${year}-${month}-${day}`,
    timezone,
    timezoneOffsetMinutes: offsetMinutes,
    startOfDayMs,
  };
}

export function formatMinutesAsCompactDuration(minutes?: number | null): string {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0) {
    return '—';
  }
  const rounded = Math.round(minutes);
  if (rounded < 60) return `${rounded}m`;
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function formatSlaCountdownCompact(
  slaDeadline: number | null | undefined,
  slaBreached: boolean | null | undefined,
  nowMs: number = Date.now()
): { label: string; isOverdue: boolean; isUrgent: boolean } {
  if (typeof slaDeadline !== 'number' || !Number.isFinite(slaDeadline)) {
    if (slaBreached) {
      return { label: 'SLA Overdue', isOverdue: true, isUrgent: true };
    }
    return { label: 'No SLA deadline', isOverdue: false, isUrgent: false };
  }

  const diffMs = slaDeadline - nowMs;
  if (diffMs < 0 || slaBreached) {
    const overdueHrs = Math.max(1, Math.round(Math.abs(Math.min(0, diffMs)) / 3_600_000));
    if (overdueHrs >= 24) {
      const days = Math.floor(overdueHrs / 24);
      return { label: `Overdue ${days}d`, isOverdue: true, isUrgent: true };
    }
    return { label: `Overdue ${overdueHrs}h`, isOverdue: true, isUrgent: true };
  }

  const mins = Math.round(diffMs / 60_000);
  if (mins < 60) {
    return { label: `${Math.max(1, mins)}m left`, isOverdue: false, isUrgent: true };
  }
  const hrs = Math.round(diffMs / 3_600_000);
  if (hrs <= 6) {
    return { label: `${hrs}h left`, isOverdue: false, isUrgent: true };
  }
  if (hrs < 48) {
    return { label: `${hrs}h left`, isOverdue: false, isUrgent: hrs <= 12 };
  }
  const days = Math.floor(hrs / 24);
  return { label: `${days}d left`, isOverdue: false, isUrgent: false };
}

/**
 * Classifies an issue assigned to a Field Officer into its planner bucket without
 * ever treating field work submission (`pending_uo_verification`) as official resolution.
 */
export function resolvePlannerCandidateBucket(params: {
  status: string;
  isBlocked: boolean;
  isDeferred: boolean;
  hasActiveVisit?: boolean;
  submittedTodayAt?: number | null;
  resolvedAt?: number | null;
  startOfDayMs: number;
}): {
  bucket: TaskPlanBucket | 'excluded';
  completionKind: 'pending_uo_verification' | 'officially_resolved' | null;
} {
  const st = normalizeIssueStatusKey(params.status);

  // Completed official lifecycle today (Unit Officer already verified/resolved/closed)
  if (isTerminalIssueStatus(st)) {
    if (
      (st === 'resolved' || st === 'closed') &&
      typeof params.resolvedAt === 'number' &&
      params.resolvedAt >= params.startOfDayMs
    ) {
      return { bucket: 'completed_today', completionKind: 'officially_resolved' };
    }
    return { bucket: 'excluded', completionKind: null };
  }

  // Submitted by Field Officer today, awaiting Unit Officer verification
  if (isAwaitingVerificationStatus(st)) {
    return {
      bucket: 'completed_today',
      completionKind: 'pending_uo_verification',
    };
  }

  if (!isActionableStatus(st)) {
    return { bucket: 'excluded', completionKind: null };
  }

  if (params.isDeferred && !params.hasActiveVisit) {
    return { bucket: 'deferred', completionKind: null };
  }

  if (params.isBlocked && !params.hasActiveVisit) {
    return { bucket: 'blocked', completionKind: null };
  }

  if (params.hasActiveVisit || st === 'in_progress') {
    return { bucket: 'in_progress', completionKind: null };
  }

  return { bucket: 'upcoming', completionKind: null };
}

export function validateManualPlanDeviation(params: {
  action: 'reorder' | 'defer' | 'pin';
  target: ScoredPlanningCandidate;
  newSequenceIndex?: number;
  precedingCandidates?: ScoredPlanningCandidate[];
  reason?: string;
}): {
  allowed: boolean;
  requiresReason: boolean;
  warning: string | null;
  blockingError: string | null;
} {
  const priority = normalizeIssuePriorityKey(params.target.candidate.priority);
  const trimmedReason = typeof params.reason === 'string' ? params.reason.trim() : '';

  if (params.target.candidate.hasActiveVisit && params.action === 'defer') {
    return {
      allowed: false,
      requiresReason: true,
      warning: null,
      blockingError: 'Check out from your active site visit before deferring this task.',
    };
  }

  if (params.action === 'defer') {
    if (
      (priority === 'critical' || params.target.slaState === 'breached') &&
      trimmedReason.length < 5
    ) {
      return {
        allowed: false,
        requiresReason: true,
        warning: 'Deferring a critical or SLA-overdue issue requires an explicit reason.',
        blockingError:
          'Provide a clear operational reason (min 5 characters) to defer a critical or overdue issue.',
      };
    }

    if (params.target.slaState === 'critical_soon' || params.target.slaState === 'due_soon') {
      return {
        allowed: true,
        requiresReason: true,
        warning: 'Warning: Deferring this task may cause its SLA deadline to be missed.',
        blockingError: null,
      };
    }

    return {
      allowed: true,
      requiresReason: false,
      warning: null,
      blockingError: null,
    };
  }

  if (params.action === 'reorder' && Array.isArray(params.precedingCandidates)) {
    const movedBelowCritical =
      params.target.urgencyTier === 1 &&
      params.precedingCandidates.some((p) => p.urgencyTier > 1);
    if (movedBelowCritical) {
      return {
        allowed: true,
        requiresReason: true,
        warning:
          'Warning: Moving a critical or SLA-overdue issue later in the sequence increases SLA breach risk.',
        blockingError: null,
      };
    }
  }

  return {
    allowed: true,
    requiresReason: false,
    warning: null,
    blockingError: null,
  };
}

/**
 * Decodes Google Routes encoded polyline string into coordinates for MapView Polyline.
 */
export function decodeEncodedPolyline(encoded?: string | null): Coordinates[] {
  if (!encoded || typeof encoded !== 'string') return [];
  const points: Coordinates[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;

    do {
      if (index >= encoded.length) return points;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);

    const deltaLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += deltaLat;

    shift = 0;
    result = 0;
    do {
      if (index >= encoded.length) return points;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);

    const deltaLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += deltaLng;

    points.push({
      latitude: lat / 1e5,
      longitude: lng / 1e5,
    });
  }

  return points;
}

const CATEGORY_DISPLAY_NAMES: Record<string, string> = {
  road: 'Road & Infrastructure',
  roads: 'Road & Infrastructure',
  electricity: 'Electricity',
  water: 'Water Supply',
  drainage: 'Drainage',
  sanitation: 'Sanitation',
  solid_waste: 'Solid Waste',
  public_health: 'Public Health',
  other: 'General Civic Issue',
};

export function formatCategoryLabel(category?: string | null): string {
  const raw = String(category ?? '').trim();
  if (!raw) return 'General Civic Issue';
  const key = raw.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (CATEGORY_DISPLAY_NAMES[key]) return CATEGORY_DISPLAY_NAMES[key];
  return raw
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function formatDurationBreakdownLabel(
  inspectionMinutes?: number | null,
  repairMinutes?: number | null
): string {
  const insp =
    typeof inspectionMinutes === 'number' && Number.isFinite(inspectionMinutes)
      ? Math.max(0, Math.round(inspectionMinutes))
      : null;
  const rep =
    typeof repairMinutes === 'number' && Number.isFinite(repairMinutes)
      ? Math.max(0, Math.round(repairMinutes))
      : null;
  if (insp === null && rep === null) return 'Work time estimate unavailable';
  if (insp !== null && rep !== null) {
    return `${insp} min inspection · ${rep} min repair`;
  }
  return `${insp ?? rep} min estimated on-site`;
}

export function formatChecklistProgressSummary(checklist?: {
  totalCount?: number | null;
  completedCount?: number | null;
  missingEvidenceCount?: number | null;
} | null): {
  hasChecklist: boolean;
  progressText: string;
  photosText: string | null;
  ratio: number;
} {
  const total =
    typeof checklist?.totalCount === 'number' && checklist.totalCount > 0
      ? Math.floor(checklist.totalCount)
      : 0;
  const completed =
    typeof checklist?.completedCount === 'number' && checklist.completedCount > 0
      ? Math.min(total, Math.floor(checklist.completedCount))
      : 0;
  const missingPhotos =
    typeof checklist?.missingEvidenceCount === 'number' && checklist.missingEvidenceCount > 0
      ? Math.floor(checklist.missingEvidenceCount)
      : 0;

  if (total <= 0) {
    return {
      hasChecklist: false,
      progressText: 'No work checklist assigned',
      photosText: null,
      ratio: 0,
    };
  }

  return {
    hasChecklist: true,
    progressText: `Checklist Progress — ${completed} of ${total} completed`,
    photosText:
      missingPhotos > 0
        ? `${missingPhotos} ${missingPhotos === 1 ? 'photo' : 'photos'} required`
        : null,
    ratio: Math.max(0, Math.min(1, completed / total)),
  };
}

export type PlanActivityFilterKey = 'all' | 'reordering' | 'pinning' | 'duration' | 'deferrals';

export interface PlanActionDisplayMeta {
  label: string;
  filterGroup: PlanActivityFilterKey;
  tone: 'blue' | 'teal' | 'amber' | 'violet' | 'slate';
}

const PLAN_ACTION_META_MAP: Record<string, PlanActionDisplayMeta> = {
  move_up: { label: 'Task Moved Up', filterGroup: 'reordering', tone: 'blue' },
  move_down: { label: 'Task Moved Down', filterGroup: 'reordering', tone: 'blue' },
  pin: { label: 'Task Pinned', filterGroup: 'pinning', tone: 'teal' },
  unpin: { label: 'Task Unpinned', filterGroup: 'pinning', tone: 'slate' },
  set_duration: { label: 'Work Duration Updated', filterGroup: 'duration', tone: 'violet' },
  defer: { label: 'Task Deferred', filterGroup: 'deferrals', tone: 'amber' },
  defer_task: { label: 'Task Deferred', filterGroup: 'deferrals', tone: 'amber' },
  restore_deferred_task: { label: 'Task Restored', filterGroup: 'deferrals', tone: 'teal' },
  restore_recommended: {
    label: 'Recommended Sequence Restored',
    filterGroup: 'reordering',
    tone: 'teal',
  },
};

export function getPlanActionDisplayMeta(action?: string | null): PlanActionDisplayMeta {
  const key = String(action ?? '')
    .trim()
    .toLowerCase();
  if (PLAN_ACTION_META_MAP[key]) {
    return PLAN_ACTION_META_MAP[key];
  }
  return {
    label: key ? key.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'Plan Updated',
    filterGroup: 'all',
    tone: 'slate',
  };
}

export function formatActivityTimestamp(
  timestampMs?: number | null,
  timezoneOffsetMinutes?: number | null,
  nowMs: number = Date.now()
): string {
  if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs)) {
    return 'Time unavailable';
  }
  const { offsetMinutes } = resolveTimezoneOffsetMinutes(timezoneOffsetMinutes);
  const offsetMs = offsetMinutes * 60_000;
  const targetDay = getOperationalPlanningDate(timestampMs, offsetMinutes).planningDate;
  const todayDay = getOperationalPlanningDate(nowMs, offsetMinutes).planningDate;
  const yesterdayDay = getOperationalPlanningDate(nowMs - 86_400_000, offsetMinutes).planningDate;

  const shifted = new Date(timestampMs + offsetMs);
  const rawHours = shifted.getUTCHours();
  const mins = String(shifted.getUTCMinutes()).padStart(2, '0');
  const ampm = rawHours >= 12 ? 'PM' : 'AM';
  const hrs12 = rawHours % 12 === 0 ? 12 : rawHours % 12;
  const timeStr = `${hrs12}:${mins} ${ampm}`;

  if (targetDay === todayDay) return `Today, ${timeStr}`;
  if (targetDay === yesterdayDay) return `Yesterday, ${timeStr}`;

  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${shifted.getUTCDate()} ${months[shifted.getUTCMonth()]} , ${timeStr}`.replace(' ,', ',');
}

export interface GpsStatusPresentation {
  title: string;
  subtitle: string;
  showRetry: boolean;
  showEnable: boolean;
  showOpenSettings: boolean;
}

export function getGpsStatusPresentation(
  status: 'acquiring' | 'granted' | 'permission_denied' | 'services_disabled' | 'unavailable',
  canAskAgain: boolean = true
): GpsStatusPresentation {
  switch (status) {
    case 'granted':
      return {
        title: 'Location active',
        subtitle: 'Route ordering uses your current coordinates as the starting point.',
        showRetry: false,
        showEnable: false,
        showOpenSettings: false,
      };
    case 'acquiring':
      return {
        title: 'Obtaining current location...',
        subtitle: 'Using issue locations and priorities while GPS locks in.',
        showRetry: false,
        showEnable: false,
        showOpenSettings: false,
      };
    case 'permission_denied':
      return {
        title: 'Location access is disabled.',
        subtitle: canAskAgain
          ? 'Enable location access for more accurate route planning.'
          : 'Open Settings to allow location access. Planning using issue locations and priorities.',
        showRetry: false,
        showEnable: canAskAgain,
        showOpenSettings: !canAskAgain,
      };
    case 'services_disabled':
      return {
        title: 'Location access is disabled.',
        subtitle: 'Planning using issue locations and priorities until device GPS is turned on.',
        showRetry: true,
        showEnable: true,
        showOpenSettings: false,
      };
    case 'unavailable':
    default:
      return {
        title: 'Your current location could not be determined.',
        subtitle: 'Planning using issue locations and priorities.',
        showRetry: true,
        showEnable: false,
        showOpenSettings: false,
      };
  }
}

export function hasMeaningfulPlanDeviation(
  orderedTasks: {
    bucket?: string;
    sequenceOrder?: number;
    recommendedSequenceOrder?: number;
    manualSequenceLocked?: boolean;
    pinnedByOfficer?: boolean;
    deferredByOfficer?: boolean;
    manualEstimatedWorkMinutes?: number;
  }[] = []
): boolean {
  for (const t of orderedTasks) {
    if (
      t.manualSequenceLocked ||
      t.pinnedByOfficer ||
      t.deferredByOfficer ||
      typeof t.manualEstimatedWorkMinutes === 'number'
    ) {
      return true;
    }
    if (
      (t.bucket === 'in_progress' || t.bucket === 'upcoming') &&
      typeof t.recommendedSequenceOrder === 'number' &&
      typeof t.sequenceOrder === 'number' &&
      t.recommendedSequenceOrder !== t.sequenceOrder
    ) {
      return true;
    }
  }
  return false;
}
