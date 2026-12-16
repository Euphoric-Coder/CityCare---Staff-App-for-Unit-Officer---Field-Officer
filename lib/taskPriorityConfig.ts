export const TASK_PLANNER_ALGORITHM_VERSION = 'v2.4.0' as const;

export type PlanningMode = 'balanced' | 'priority_first' | 'distance_efficient';

export type TaskPlanBucket =
  | 'in_progress'
  | 'upcoming'
  | 'blocked'
  | 'completed_today'
  | 'deferred';

export type SlaUrgencyState =
  | 'breached'
  | 'critical_soon'
  | 'due_soon'
  | 'at_risk'
  | 'on_track'
  | 'no_deadline';

export interface ScoringWeights {
  slaUrgency: number;
  issueSeverity: number;
  geographicalProximity: number;
  existingPriority: number;
  reworkUrgency: number;
  issueAge: number;
}

export interface PlanningModeDefinition {
  mode: PlanningMode;
  label: string;
  shortLabel: string;
  description: string;
  weights: ScoringWeights;
  /**
   * Relative importance (0..1) of spatial distance when sequencing candidates
   * inside the same protected urgency tier.
   */
  routeDistanceBias: number;
}

/**
 * Configurable scoring weights per planning mode (V2.4).
 * Default (`balanced`) aligns with the CityCare operational heuristic while
 * separating discrete ticket priority from orthogonal hazard/escalation severity
 * to avoid double-counting.
 */
export const PLANNING_MODES: Record<PlanningMode, PlanningModeDefinition> = {
  balanced: {
    mode: 'balanced',
    label: 'Balanced',
    shortLabel: 'Balanced',
    description: 'Balances SLA urgency, severity, and travel efficiency across stops.',
    weights: {
      slaUrgency: 0.35,
      issueSeverity: 0.25,
      geographicalProximity: 0.15,
      existingPriority: 0.1,
      reworkUrgency: 0.1,
      issueAge: 0.05,
    },
    routeDistanceBias: 0.52,
  },
  priority_first: {
    mode: 'priority_first',
    label: 'Priority First',
    shortLabel: 'Priority First',
    description: 'Strict urgency-first order for critical issues and imminent SLA deadlines.',
    weights: {
      slaUrgency: 0.42,
      issueSeverity: 0.28,
      geographicalProximity: 0.05,
      existingPriority: 0.1,
      reworkUrgency: 0.1,
      issueAge: 0.05,
    },
    routeDistanceBias: 0.18,
  },
  distance_efficient: {
    mode: 'distance_efficient',
    label: 'Distance Efficient',
    shortLabel: 'Distance Efficient',
    description:
      'Minimizes travel distance between stops while still protecting critical & overdue tasks.',
    weights: {
      slaUrgency: 0.24,
      issueSeverity: 0.16,
      geographicalProximity: 0.4,
      existingPriority: 0.08,
      reworkUrgency: 0.08,
      issueAge: 0.04,
    },
    routeDistanceBias: 0.8,
  },
};

export const PLANNING_CAPACITY_CONFIG = {
  DEFAULT_TIMEZONE: 'Asia/Kolkata',
  DEFAULT_TIMEZONE_OFFSET_MINUTES: 330,
  DEFAULT_WORKDAY_TOTAL_MINUTES: 480, // 8 hours shift
  DEFAULT_BREAK_MINUTES: 30,
  DEFAULT_NET_CAPACITY_MINUTES: 450, // 7.5 hours net field work + transit
  MIN_CAPACITY_MINUTES: 120,
  MAX_CAPACITY_MINUTES: 720,
  /**
   * Approximate straight-line urban fallback speed used ONLY when Google Routes API
   * driving estimates are unavailable.
   */
  APPROX_URBAN_SPEED_KMH: 22,
  /**
   * Tortuosity multiplier applied only for travel-time fallback approximation (not shown as road distance).
   */
  APPROX_ROAD_TIME_FACTOR: 1.28,
  MIN_LEG_TRAVEL_MINUTES: 3,
  PROXIMITY_DECAY_METERS: 12_000, // 12 km reference horizon for normalized proximity score
} as const;

export const GOOGLE_ROUTING_CONFIG = {
  MAX_ROUTE_CANDIDATES: 10,
  REQUEST_TIMEOUT_MS: 8000,
  CACHE_TTL_MS: 15 * 60 * 1000,
  RECALC_MIN_DISTANCE_DELTA_METERS: 400,
} as const;

export const ACTIONABLE_PLANNING_STATUSES = [
  'assigned',
  'in_progress',
  'rework_required',
  'rework_requested',
  'reopened',
  'escalated',
] as const;

export const BLOCKING_VISIT_OUTCOMES = [
  'awaiting_materials',
  'manpower_required',
  'unable_to_proceed',
] as const;

export const TERMINAL_ISSUE_STATUSES = [
  'resolved',
  'closed',
  'rejected',
  'withdrawn',
] as const;

export const AWAITING_VERIFICATION_STATUSES = [
  'pending_uo_verification',
  'submitted_for_review',
] as const;

export interface CategoryDurationBaseline {
  inspectionMinutes: number;
  repairMinutes: number;
  label: string;
}

export const CATEGORY_DURATION_DEFAULTS: Record<string, CategoryDurationBaseline> = {
  road: { inspectionMinutes: 15, repairMinutes: 55, label: 'Road & Infrastructure' },
  electricity: { inspectionMinutes: 15, repairMinutes: 40, label: 'Electricity & Lighting' },
  water: { inspectionMinutes: 20, repairMinutes: 60, label: 'Water Supply' },
  drainage: { inspectionMinutes: 20, repairMinutes: 55, label: 'Drainage & Sewerage' },
  sanitation: { inspectionMinutes: 12, repairMinutes: 35, label: 'Sanitation & Hygiene' },
  solid_waste: { inspectionMinutes: 10, repairMinutes: 30, label: 'Solid Waste Management' },
  public_health: { inspectionMinutes: 15, repairMinutes: 35, label: 'Public Health' },
  other: { inspectionMinutes: 15, repairMinutes: 45, label: 'General Civic Issue' },
};

export const PRIORITY_DURATION_MULTIPLIERS: Record<string, number> = {
  critical: 1.35,
  urgent: 1.35,
  emergency: 1.35,
  high: 1.18,
  medium: 1.0,
  low: 0.85,
};

export function normalizePlanningMode(mode?: string | null): PlanningMode {
  if (mode === 'priority_first' || mode === 'distance_efficient' || mode === 'balanced') {
    return mode;
  }
  return 'balanced';
}

export function normalizeIssueStatusKey(status?: string | null): string {
  return String(status ?? '')
    .trim()
    .toLowerCase();
}

export function normalizeIssuePriorityKey(priority?: string | null): 'critical' | 'high' | 'medium' | 'low' {
  const p = String(priority ?? '')
    .trim()
    .toLowerCase();
  if (p === 'critical' || p === 'urgent' || p === 'emergency') return 'critical';
  if (p === 'high') return 'high';
  if (p === 'low') return 'low';
  return 'medium';
}

export function normalizeCategoryBaselineKey(category?: string | null): string {
  const slug = String(category ?? '')
    .trim()
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!slug) return 'other';
  if (slug.includes('road') || slug.includes('pothole') || slug.includes('asphalt')) return 'road';
  if (slug.includes('electr') || slug.includes('light')) return 'electricity';
  if (slug.includes('water') || slug.includes('pipe')) return 'water';
  if (slug.includes('drain') || slug.includes('sewer') || slug.includes('manhole')) return 'drainage';
  if (slug.includes('sanit') || slug.includes('toilet')) return 'sanitation';
  if (slug.includes('waste') || slug.includes('garbage')) return 'solid_waste';
  if (slug.includes('health') || slug.includes('mosquito')) return 'public_health';
  return CATEGORY_DURATION_DEFAULTS[slug] ? slug : 'other';
}

export function isActionableStatus(status?: string | null): boolean {
  return (ACTIONABLE_PLANNING_STATUSES as readonly string[]).includes(
    normalizeIssueStatusKey(status)
  );
}

export function isTerminalIssueStatus(status?: string | null): boolean {
  return (TERMINAL_ISSUE_STATUSES as readonly string[]).includes(normalizeIssueStatusKey(status));
}

export function isAwaitingVerificationStatus(status?: string | null): boolean {
  return (AWAITING_VERIFICATION_STATUSES as readonly string[]).includes(
    normalizeIssueStatusKey(status)
  );
}
