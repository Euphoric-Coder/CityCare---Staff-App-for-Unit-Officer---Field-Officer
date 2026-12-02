import { Coordinates, formatDistance, isValidCoordinates } from './location';

export const SITE_VISIT_CONFIG = {
  CHECK_IN_RADIUS_METRES: 500,
  CHECK_OUT_RADIUS_METRES: 500,
  MAX_GPS_ACCURACY_METRES: 50,
  LOCATION_TIMEOUT_MS: 15000,
  MAX_LOCATION_AGE_MS: 30000,
} as const;

/**
 * Centralized enforcement, validation, and anti-abuse policy flags (V2.1).
 * Mandatory work, evidence upload, and check-out submission policies are enabled
 * here for development and controlled testing while remaining toggleable server-side.
 */
export const SITE_VISIT_POLICY = {
  ENFORCE_CHECKIN_FOR_WORK: true,
  ENFORCE_CHECKIN_FOR_EVIDENCE_UPLOAD: true,
  ENFORCE_CHECKOUT_FOR_SUBMISSION: true,
  VISIT_ACTION_COOLDOWN_MS: 4000,
  MIN_EXCEPTION_REASON_LENGTH: 3,
  MAX_EXCEPTION_TEXT_LENGTH: 500,
  MIN_EXCEPTION_REJECTION_REASON_LENGTH: 5,
  MAX_EXCEPTION_REVIEW_NOTES_LENGTH: 300,
  EVIDENCE_UPLOAD_AUTH_TTL_MS: 30 * 60 * 1000,
  MAX_EVIDENCE_UPLOAD_RETRIES: 5,
  MIN_CANCELLATION_REASON_LENGTH: 5,
  MIN_CUSTOM_PURPOSE_LENGTH: 3,
  MAX_CUSTOM_PURPOSE_LENGTH: 150,
  MAX_CHECK_IN_NOTES_LENGTH: 500,
  MIN_CHECK_OUT_NOTES_LENGTH: 5,
  MAX_CHECK_OUT_NOTES_LENGTH: 1000,
  MIN_PURPOSE_CHANGE_REASON_LENGTH: 5,
  MAX_PURPOSE_CHANGE_REASON_LENGTH: 300,
  MAX_PURPOSE_HISTORY_ENTRIES: 20,
  MAX_FUTURE_TIMESTAMP_DRIFT_MS: 5000,
} as const;

export const SITE_VISIT_REASON_CODES = [
  'COMPLIANT',
  'CHECK_IN_REQUIRED',
  'CHECK_OUT_REQUIRED',
  'WORK_PURPOSE_REQUIRED',
  'REWORK_VISIT_REQUIRED',
  'ACTIVE_VISIT_CONFLICT',
  'WORK_NOT_COMPLETED',
  'EXCEPTION_APPROVAL_REQUIRED',
  'EXCEPTION_REJECTED',
  'STALE_WORK_CYCLE',
  'LEGACY_VISIT_NOT_ELIGIBLE',
  'ISSUE_NOT_ASSIGNED',
  'INVALID_ISSUE_STATUS',
] as const;

export type ComplianceReasonCode = (typeof SITE_VISIT_REASON_CODES)[number];
export type ExceptionReviewStatus = 'pending' | 'approved' | 'rejected';

export const SITE_VISIT_ELIGIBLE_STATUSES = [
  'assigned',
  'in_progress',
  'rework_required',
  'rework_requested',
  'reopened',
] as const;

export const SITE_VISIT_EXCEPTION_REASONS = [
  'GPS signal unavailable',
  'Incorrect reported issue location',
  'Restricted site access',
  'Issue spans a large geographical area',
  'Working at nearby authorized location',
] as const;

export const VISIT_PURPOSE_VALUES = [
  'site_inspection',
  'start_work',
  'continue_work',
  'resource_assessment',
  'follow_up_inspection',
  'rework',
  'emergency_response',
  'other',
] as const;

export type VisitPurpose = (typeof VISIT_PURPOSE_VALUES)[number];

export interface VisitPurposeDefinition {
  value: VisitPurpose;
  label: string;
  description: string;
}

export const VISIT_PURPOSES: Record<VisitPurpose, VisitPurposeDefinition> = {
  site_inspection: {
    value: 'site_inspection',
    label: 'Site Inspection',
    description: 'Inspect the reported issue and assess site conditions.',
  },
  start_work: {
    value: 'start_work',
    label: 'Start Work',
    description: 'Begin actual resolution work.',
  },
  continue_work: {
    value: 'continue_work',
    label: 'Continue Work',
    description: 'Resume previously started work.',
  },
  resource_assessment: {
    value: 'resource_assessment',
    label: 'Resource Assessment',
    description: 'Identify materials, equipment or manpower requirements.',
  },
  follow_up_inspection: {
    value: 'follow_up_inspection',
    label: 'Follow-up Inspection',
    description: 'Inspect work that was previously performed.',
  },
  rework: {
    value: 'rework',
    label: 'Rework',
    description: 'Address deficiencies identified during verification.',
  },
  emergency_response: {
    value: 'emergency_response',
    label: 'Emergency Response',
    description: 'Attend to an eligible urgent or critical issue.',
  },
  other: {
    value: 'other',
    label: 'Other',
    description: 'Specify another legitimate visit purpose.',
  },
};

export const VISIT_OUTCOME_VALUES = [
  'inspection_completed',
  'assessment_completed',
  'work_completed',
  'partial_work_completed',
  'awaiting_materials',
  'manpower_required',
  'unable_to_proceed',
  'follow_up_required',
  'other',
] as const;

export type VisitOutcome = (typeof VISIT_OUTCOME_VALUES)[number];

export interface VisitOutcomeDefinition {
  value: VisitOutcome;
  label: string;
}

export const VISIT_OUTCOMES: Record<VisitOutcome, VisitOutcomeDefinition> = {
  inspection_completed: {
    value: 'inspection_completed',
    label: 'Inspection Completed',
  },
  assessment_completed: {
    value: 'assessment_completed',
    label: 'Assessment Completed',
  },
  work_completed: {
    value: 'work_completed',
    label: 'Work Completed',
  },
  partial_work_completed: {
    value: 'partial_work_completed',
    label: 'Partial Work Completed',
  },
  awaiting_materials: {
    value: 'awaiting_materials',
    label: 'Awaiting Materials or Equipment',
  },
  manpower_required: {
    value: 'manpower_required',
    label: 'Additional Manpower Required',
  },
  unable_to_proceed: {
    value: 'unable_to_proceed',
    label: 'Unable to Proceed',
  },
  follow_up_required: {
    value: 'follow_up_required',
    label: 'Follow-up Required',
  },
  other: {
    value: 'other',
    label: 'Other',
  },
};

/**
 * Valid outcomes permitted for each visit purpose (Section 7).
 * Inspection/Assessment/Follow-up/Other visits cannot claim Work Completed
 * unless transitioned into an eligible work purpose first.
 */
export const PURPOSE_OUTCOME_MATRIX: Record<VisitPurpose, readonly VisitOutcome[]> = {
  site_inspection: [
    'inspection_completed',
    'awaiting_materials',
    'manpower_required',
    'unable_to_proceed',
    'follow_up_required',
    'other',
  ],
  resource_assessment: [
    'assessment_completed',
    'awaiting_materials',
    'manpower_required',
    'unable_to_proceed',
    'follow_up_required',
    'other',
  ],
  start_work: [
    'work_completed',
    'partial_work_completed',
    'awaiting_materials',
    'manpower_required',
    'unable_to_proceed',
    'follow_up_required',
    'other',
  ],
  continue_work: [
    'work_completed',
    'partial_work_completed',
    'awaiting_materials',
    'manpower_required',
    'unable_to_proceed',
    'follow_up_required',
    'other',
  ],
  rework: [
    'work_completed',
    'partial_work_completed',
    'awaiting_materials',
    'manpower_required',
    'unable_to_proceed',
    'follow_up_required',
    'other',
  ],
  follow_up_inspection: [
    'inspection_completed',
    'follow_up_required',
    'unable_to_proceed',
    'other',
  ],
  emergency_response: [
    'work_completed',
    'partial_work_completed',
    'inspection_completed',
    'awaiting_materials',
    'manpower_required',
    'unable_to_proceed',
    'follow_up_required',
    'other',
  ],
  other: [
    'inspection_completed',
    'assessment_completed',
    'partial_work_completed',
    'awaiting_materials',
    'manpower_required',
    'unable_to_proceed',
    'follow_up_required',
    'other',
  ],
};

/**
 * Valid mid-visit purpose transition matrix (Section 8).
 * Target purpose must also satisfy current issue-status eligibility.
 */
export const ALLOWED_PURPOSE_TRANSITIONS: Record<VisitPurpose, readonly VisitPurpose[]> = {
  site_inspection: [
    'start_work',
    'continue_work',
    'resource_assessment',
    'follow_up_inspection',
    'rework',
    'emergency_response',
    'other',
  ],
  resource_assessment: [
    'site_inspection',
    'start_work',
    'continue_work',
    'rework',
    'emergency_response',
    'other',
  ],
  follow_up_inspection: [
    'site_inspection',
    'continue_work',
    'resource_assessment',
    'rework',
    'emergency_response',
    'other',
  ],
  start_work: [
    'continue_work',
    'resource_assessment',
    'site_inspection',
    'follow_up_inspection',
    'emergency_response',
    'other',
  ],
  continue_work: [
    'resource_assessment',
    'follow_up_inspection',
    'site_inspection',
    'emergency_response',
    'other',
  ],
  rework: ['site_inspection', 'resource_assessment', 'follow_up_inspection', 'other'],
  emergency_response: [
    'site_inspection',
    'start_work',
    'continue_work',
    'resource_assessment',
    'follow_up_inspection',
    'other',
  ],
  other: [
    'site_inspection',
    'start_work',
    'continue_work',
    'resource_assessment',
    'follow_up_inspection',
    'rework',
    'emergency_response',
  ],
};

export const WORK_ELIGIBLE_PURPOSES: readonly VisitPurpose[] = [
  'start_work',
  'continue_work',
  'rework',
  'emergency_response',
];

export const WORK_QUALIFYING_OUTCOMES: readonly VisitOutcome[] = [
  'work_completed',
  'partial_work_completed',
];

export type SiteVisitStatus = 'active' | 'completed' | 'cancelled';
export type SiteVisitVerificationStatus = 'verified' | 'requires_review';

export interface IssuePurposeEligibilityInput {
  status?: string | null;
  priority?: string | null;
  slaBreached?: boolean | null;
  escalation?: {
    category?: string | null;
    priority?: string | null;
  } | null;
}

export interface GpsReadingInput {
  latitude: number;
  longitude: number;
  accuracy: number;
  sampledAt?: number;
  isMocked?: boolean;
}

export type GpsValidationErrorCode =
  | 'INVALID_COORDINATES'
  | 'INVALID_ACCURACY'
  | 'WEAK_GPS_ACCURACY'
  | 'STALE_LOCATION'
  | 'INVALID_TIMESTAMP';

export type GpsValidationResult =
  | {
      valid: true;
      coordinates: Coordinates;
      accuracy: number;
    }
  | {
      valid: false;
      code: GpsValidationErrorCode;
      message: string;
    };

export function isVisitPurpose(value: unknown): value is VisitPurpose {
  return typeof value === 'string' && (VISIT_PURPOSE_VALUES as readonly string[]).includes(value);
}

export function isVisitOutcome(value: unknown): value is VisitOutcome {
  return typeof value === 'string' && (VISIT_OUTCOME_VALUES as readonly string[]).includes(value);
}

export function isIssueEligibleForSiteVisit(status?: string | null): boolean {
  if (!status || typeof status !== 'string') return false;
  const normalized = status.trim().toLowerCase();
  return (SITE_VISIT_ELIGIBLE_STATUSES as readonly string[]).includes(normalized);
}

export function isIssueEmergencyEligible(issue: IssuePurposeEligibilityInput): boolean {
  const priority = String(issue.priority ?? '')
    .trim()
    .toLowerCase();
  if (priority === 'critical' || priority === 'urgent' || priority === 'emergency') {
    return true;
  }
  const escPriority = String(issue.escalation?.priority ?? '')
    .trim()
    .toLowerCase();
  const escCategory = String(issue.escalation?.category ?? '')
    .trim()
    .toLowerCase();
  if (escPriority === 'critical' || escCategory === 'emergency_response') {
    return true;
  }
  return issue.slaBreached === true;
}

export function getEligibleVisitPurposes(issue: IssuePurposeEligibilityInput): VisitPurpose[] {
  const status = String(issue.status ?? '')
    .trim()
    .toLowerCase();

  if (!isIssueEligibleForSiteVisit(status)) {
    return [];
  }

  const emergencyEligible = isIssueEmergencyEligible(issue);

  if (status === 'assigned') {
    return emergencyEligible
      ? ['site_inspection', 'start_work', 'resource_assessment', 'emergency_response', 'other']
      : ['site_inspection', 'start_work', 'resource_assessment', 'other'];
  }

  if (status === 'in_progress') {
    return emergencyEligible
      ? [
          'continue_work',
          'site_inspection',
          'resource_assessment',
          'follow_up_inspection',
          'emergency_response',
          'other',
        ]
      : [
          'continue_work',
          'site_inspection',
          'resource_assessment',
          'follow_up_inspection',
          'other',
        ];
  }

  if (status === 'rework_required' || status === 'rework_requested') {
    return ['rework', 'site_inspection', 'resource_assessment', 'follow_up_inspection', 'other'];
  }

  if (status === 'reopened') {
    return emergencyEligible
      ? [
          'rework',
          'site_inspection',
          'start_work',
          'continue_work',
          'resource_assessment',
          'follow_up_inspection',
          'emergency_response',
          'other',
        ]
      : [
          'rework',
          'site_inspection',
          'start_work',
          'continue_work',
          'resource_assessment',
          'follow_up_inspection',
          'other',
        ];
  }

  return [];
}

export function isPurposeEligibleForIssue(
  purpose: VisitPurpose,
  issue: IssuePurposeEligibilityInput
): boolean {
  return getEligibleVisitPurposes(issue).includes(purpose);
}

export function getEligibleTransitionPurposes(params: {
  currentPurpose?: VisitPurpose | null;
  issue: IssuePurposeEligibilityInput;
}): VisitPurpose[] {
  const issueEligible = getEligibleVisitPurposes(params.issue);
  if (!params.currentPurpose) {
    return issueEligible;
  }

  const allowedTargets = ALLOWED_PURPOSE_TRANSITIONS[params.currentPurpose] ?? [];
  return issueEligible.filter(
    (purpose) => purpose !== params.currentPurpose && allowedTargets.includes(purpose)
  );
}

export function canTransitionVisitPurpose(params: {
  currentPurpose?: VisitPurpose | null;
  newPurpose: VisitPurpose;
  issue: IssuePurposeEligibilityInput;
}): { allowed: boolean; reason?: string } {
  if (!isVisitPurpose(params.newPurpose)) {
    return { allowed: false, reason: 'Invalid target visit purpose.' };
  }

  if (params.currentPurpose && params.currentPurpose === params.newPurpose) {
    return {
      allowed: false,
      reason: `Visit purpose is already set to ${VISIT_PURPOSES[params.newPurpose].label}.`,
    };
  }

  if (!isPurposeEligibleForIssue(params.newPurpose, params.issue)) {
    return {
      allowed: false,
      reason: `Visit purpose "${VISIT_PURPOSES[params.newPurpose].label}" is not permitted for the current issue state.`,
    };
  }

  if (params.currentPurpose) {
    const allowedTargets = ALLOWED_PURPOSE_TRANSITIONS[params.currentPurpose] ?? [];
    if (!allowedTargets.includes(params.newPurpose)) {
      return {
        allowed: false,
        reason: `Cannot transition visit purpose from ${VISIT_PURPOSES[params.currentPurpose].label} to ${VISIT_PURPOSES[params.newPurpose].label}.`,
      };
    }
  }

  return { allowed: true };
}

export function getEligibleVisitOutcomes(purpose?: VisitPurpose | null): VisitOutcome[] {
  if (!purpose || !isVisitPurpose(purpose)) {
    // Fallback for V1 legacy active visits lacking visitPurpose: exclude work_completed
    // so legacy visits cannot claim work_completed without a V2 work purpose.
    return [
      'inspection_completed',
      'assessment_completed',
      'partial_work_completed',
      'awaiting_materials',
      'manpower_required',
      'unable_to_proceed',
      'follow_up_required',
      'other',
    ];
  }
  return [...PURPOSE_OUTCOME_MATRIX[purpose]];
}

export function isOutcomeCompatibleWithPurpose(
  purpose: VisitPurpose | null | undefined,
  outcome: VisitOutcome
): boolean {
  if (!isVisitOutcome(outcome)) return false;
  return getEligibleVisitOutcomes(purpose).includes(outcome);
}

export function getVisitPurposeLabel(
  purpose?: string | null,
  customPurpose?: string | null
): string {
  if (!purpose) return 'Legacy Visit';
  if (purpose === 'other' && customPurpose && customPurpose.trim().length > 0) {
    return `Other: ${customPurpose.trim()}`;
  }
  if (isVisitPurpose(purpose)) {
    return VISIT_PURPOSES[purpose].label;
  }
  return purpose;
}

export function getVisitOutcomeLabel(outcome?: string | null): string {
  if (!outcome) return 'Not Recorded';
  if (isVisitOutcome(outcome)) {
    return VISIT_OUTCOMES[outcome].label;
  }
  return outcome;
}

// V2.1 Enforcement & Cycle Helpers
export interface ExceptionPhaseReviewRecord {
  status: ExceptionReviewStatus;
  reason?: string | null;
  requestedAt?: number | null;
  reviewedBy?: string | null;
  reviewerName?: string | null;
  reviewerRole?: 'unit_officer' | 'city_admin' | 'admin' | null;
  reviewedAt?: number | null;
  reviewNotes?: string | null;
}

export interface VisitExceptionHistoryRecord {
  decision: 'approved' | 'rejected';
  reviewedBy: string;
  reviewerName?: string | null;
  reviewerRole: string;
  reviewedAt: number;
  notes?: string;
  phase: 'check_in' | 'check_out';
}

export interface VisitVerificationInput {
  status?: string | null;
  isExceptionVisit?: boolean | null;
  verificationStatus?: string | null;
  exceptionReviewStatus?: string | null;
  exceptionReason?: string | null;
  checkInDistance?: number | null;
  checkOutDistance?: number | null;
  isMockedCheckIn?: boolean | null;
  isMockedCheckOut?: boolean | null;
  checkInExceptionReview?: ExceptionPhaseReviewRecord | null;
  checkOutExceptionReview?: ExceptionPhaseReviewRecord | null;
  exceptionReviewHistory?: VisitExceptionHistoryRecord[] | null;
}

export interface EffectiveVisitVerification {
  rawVerificationStatus: SiteVisitVerificationStatus;
  requiresExceptionReview: boolean;
  hasCheckInException: boolean;
  hasCheckOutException: boolean;
  checkInStatus: ExceptionReviewStatus | null;
  checkOutStatus: ExceptionReviewStatus | null;
  aggregateReviewStatus: ExceptionReviewStatus | null;
  isCompliantForVisit: boolean;
  hasPendingReview: boolean;
  hasPendingCheckInReview: boolean;
  hasPendingCheckOutReview: boolean;
  hasRejectedReview: boolean;
  hasAmbiguousLegacyReview: boolean;
  badgeLabel: string;
  checkInReason: string | null;
  checkOutReason: string | null;
}

export function resolveIssueWorkCycle(issue?: { workCycle?: number | null } | null): number {
  if (
    typeof issue?.workCycle === 'number' &&
    Number.isFinite(issue.workCycle) &&
    issue.workCycle > 0
  ) {
    return Math.floor(issue.workCycle);
  }
  return 1;
}

export function isLegacySiteVisit(visit: { visitPurpose?: string | null }): boolean {
  return !visit?.visitPurpose;
}

export function isWorkEligiblePurpose(purpose?: string | null): boolean {
  return isVisitPurpose(purpose) && WORK_ELIGIBLE_PURPOSES.includes(purpose);
}

/**
 * Separates legacy semicolon-joined arrival and departure exception descriptions
 * without mutating historical records.
 */
export function parseLegacyExceptionReasons(reasonText?: string | null): {
  checkInReason: string | null;
  checkOutReason: string | null;
} {
  const raw = typeof reasonText === 'string' ? reasonText.trim() : '';
  if (!raw) {
    return { checkInReason: null, checkOutReason: null };
  }

  const parts = raw
    .split(/\s*;\s*/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const checkInParts: string[] = [];
  const checkOutParts: string[] = [];

  for (const part of parts) {
    if (
      /^Check-out without verified GPS/i.test(part) ||
      /^Check-out recorded/i.test(part) ||
      /^Issue coordinates unavailable during check-out/i.test(part) ||
      /detected during check-out/i.test(part)
    ) {
      checkOutParts.push(part);
    } else {
      checkInParts.push(part);
    }
  }

  return {
    checkInReason: checkInParts.length > 0 ? checkInParts.join('; ') : null,
    checkOutReason: checkOutParts.length > 0 ? checkOutParts.join('; ') : null,
  };
}

export function formatStructuredExceptionReason(rawReason?: string | null): {
  category: string;
  explanation: string | null;
} {
  const clean = typeof rawReason === 'string' ? rawReason.trim() : '';
  if (!clean) {
    return { category: 'Location Exception', explanation: null };
  }

  if (/^Check-out without verified GPS:\s*/i.test(clean)) {
    const rest = clean.replace(/^Check-out without verified GPS:\s*/i, '').trim();
    return {
      category: 'GPS unavailable at departure',
      explanation: rest || null,
    };
  }

  const colonIdx = clean.indexOf(':');
  if (colonIdx > 0 && colonIdx <= 60) {
    const category = clean.slice(0, colonIdx).trim();
    const explanation = clean.slice(colonIdx + 1).trim();
    return {
      category: category || 'Location Exception',
      explanation: explanation || null,
    };
  }

  return {
    category: clean,
    explanation: null,
  };
}

function normalizeReviewStatus(val?: string | null): ExceptionReviewStatus | null {
  if (val === 'pending' || val === 'approved' || val === 'rejected') {
    return val;
  }
  return null;
}

/**
 * Single authoritative effective verification resolver shared by backend queries
 * and both Field Officer & Unit Officer mobile interfaces.
 * Preserves raw `verificationStatus` while resolving per-event approval state.
 */
export function resolveEffectiveVisitVerification(
  visit?: VisitVerificationInput | null
): EffectiveVisitVerification {
  if (!visit) {
    return {
      rawVerificationStatus: 'verified',
      requiresExceptionReview: false,
      hasCheckInException: false,
      hasCheckOutException: false,
      checkInStatus: null,
      checkOutStatus: null,
      aggregateReviewStatus: null,
      isCompliantForVisit: false,
      hasPendingReview: false,
      hasPendingCheckInReview: false,
      hasPendingCheckOutReview: false,
      hasRejectedReview: false,
      hasAmbiguousLegacyReview: false,
      badgeLabel: 'Not Recorded',
      checkInReason: null,
      checkOutReason: null,
    };
  }

  const rawVerificationStatus: SiteVisitVerificationStatus =
    visit.verificationStatus === 'requires_review' ? 'requires_review' : 'verified';
  const isCancelled = visit.status === 'cancelled';
  const isCompleted = visit.status === 'completed';

  const hasStructuredCheckIn = Boolean(visit.checkInExceptionReview);
  const hasStructuredCheckOut = Boolean(visit.checkOutExceptionReview);

  let hasCheckInException = hasStructuredCheckIn;
  let hasCheckOutException = hasStructuredCheckOut;
  let checkInStatus: ExceptionReviewStatus | null = normalizeReviewStatus(
    visit.checkInExceptionReview?.status
  );
  let checkOutStatus: ExceptionReviewStatus | null = normalizeReviewStatus(
    visit.checkOutExceptionReview?.status
  );
  let hasAmbiguousLegacyReview = false;

  const parsedLegacy = parseLegacyExceptionReasons(visit.exceptionReason);
  let checkInReason: string | null =
    visit.checkInExceptionReview?.reason ?? parsedLegacy.checkInReason;
  let checkOutReason: string | null =
    visit.checkOutExceptionReview?.reason ?? parsedLegacy.checkOutReason;

  if (!hasStructuredCheckIn && !hasStructuredCheckOut) {
    const legacyNeedsAnyReview =
      visit.isExceptionVisit === true || rawVerificationStatus === 'requires_review';

    if (legacyNeedsAnyReview) {
      const hasCheckInCoordVariance =
        typeof visit.checkInDistance === 'number' &&
        (visit.checkInDistance < 0 ||
          visit.checkInDistance > SITE_VISIT_CONFIG.CHECK_IN_RADIUS_METRES);
      const hasCheckOutCoordVariance =
        isCompleted &&
        typeof visit.checkOutDistance === 'number' &&
        (visit.checkOutDistance < 0 ||
          visit.checkOutDistance > SITE_VISIT_CONFIG.CHECK_OUT_RADIUS_METRES);

      hasCheckInException =
        visit.isMockedCheckIn === true ||
        hasCheckInCoordVariance ||
        Boolean(parsedLegacy.checkInReason) ||
        (visit.isExceptionVisit === true &&
          !parsedLegacy.checkOutReason &&
          !hasCheckOutCoordVariance &&
          visit.isMockedCheckOut !== true);

      hasCheckOutException =
        isCompleted &&
        (visit.isMockedCheckOut === true ||
          hasCheckOutCoordVariance ||
          Boolean(parsedLegacy.checkOutReason));

      if (!hasCheckInException && !hasCheckOutException) {
        hasCheckInException = true;
      }

      const history = Array.isArray(visit.exceptionReviewHistory)
        ? visit.exceptionReviewHistory
        : [];
      const latestCheckInHist = [...history].reverse().find((entry) => entry?.phase === 'check_in');
      const latestCheckOutHist = [...history]
        .reverse()
        .find((entry) => entry?.phase === 'check_out');
      const fallbackStatus = normalizeReviewStatus(visit.exceptionReviewStatus) ?? 'pending';

      if (hasCheckInException && !hasCheckOutException) {
        // Only check-in had an exception; any recorded review applies solely to arrival.
        checkInStatus = latestCheckInHist?.decision ?? fallbackStatus;
      } else if (!hasCheckInException && hasCheckOutException) {
        // Only check-out had an exception; arrival was GPS verified.
        checkOutStatus = latestCheckOutHist?.decision ?? fallbackStatus;
      } else if (hasCheckInException && hasCheckOutException) {
        // Both arrival and departure had exceptions on a legacy single-status record.
        if (latestCheckInHist && latestCheckOutHist) {
          checkInStatus = latestCheckInHist.decision;
          checkOutStatus = latestCheckOutHist.decision;
        } else if (fallbackStatus === 'rejected') {
          checkInStatus = latestCheckInHist?.decision ?? 'rejected';
          checkOutStatus = latestCheckOutHist?.decision ?? 'rejected';
        } else if (fallbackStatus === 'pending') {
          checkInStatus = latestCheckInHist?.decision ?? 'pending';
          checkOutStatus = latestCheckOutHist?.decision ?? 'pending';
        } else {
          // Single legacy 'approved' cannot prove both arrival and departure were individually approved.
          hasAmbiguousLegacyReview = true;
          checkInStatus = latestCheckInHist?.decision ?? null;
          checkOutStatus = latestCheckOutHist?.decision ?? null;
        }
      }
    }
  } else {
    // Structured record may have been created on check-in and later checked out cleanly, or vice versa.
    if (hasStructuredCheckIn && !checkInReason) {
      checkInReason = parsedLegacy.checkInReason;
    }
    if (hasStructuredCheckOut && !checkOutReason) {
      checkOutReason = parsedLegacy.checkOutReason;
    }
  }

  const requiresExceptionReview =
    hasCheckInException ||
    hasCheckOutException ||
    visit.isExceptionVisit === true ||
    rawVerificationStatus === 'requires_review';

  if (!requiresExceptionReview) {
    return {
      rawVerificationStatus,
      requiresExceptionReview: false,
      hasCheckInException: false,
      hasCheckOutException: false,
      checkInStatus: null,
      checkOutStatus: null,
      aggregateReviewStatus: null,
      isCompliantForVisit: !isCancelled,
      hasPendingReview: false,
      hasPendingCheckInReview: false,
      hasPendingCheckOutReview: false,
      hasRejectedReview: false,
      hasAmbiguousLegacyReview: false,
      badgeLabel: isCancelled ? 'Cancelled' : 'GPS Verified',
      checkInReason: null,
      checkOutReason: null,
    };
  }

  const hasRejectedReview = checkInStatus === 'rejected' || checkOutStatus === 'rejected';
  const hasPendingCheckInReview = !hasRejectedReview && checkInStatus === 'pending';
  const hasPendingCheckOutReview = !hasRejectedReview && checkOutStatus === 'pending';
  const hasPendingReview =
    !hasRejectedReview &&
    (hasPendingCheckInReview || hasPendingCheckOutReview || hasAmbiguousLegacyReview);

  let aggregateReviewStatus: ExceptionReviewStatus | null = null;
  if (hasRejectedReview) {
    aggregateReviewStatus = 'rejected';
  } else if (hasPendingReview) {
    aggregateReviewStatus = 'pending';
  } else if (checkInStatus === 'approved' || checkOutStatus === 'approved') {
    aggregateReviewStatus = 'approved';
  } else {
    aggregateReviewStatus = 'pending';
  }

  let badgeLabel = 'GPS Verified';
  if (isCancelled) {
    badgeLabel = 'Cancelled';
  } else if (hasAmbiguousLegacyReview) {
    badgeLabel = 'Legacy Exception Review';
  } else if (hasRejectedReview) {
    badgeLabel = 'Exception Rejected';
  } else if (hasPendingCheckOutReview) {
    badgeLabel = 'Check-Out Review Pending';
  } else if (hasPendingCheckInReview) {
    badgeLabel = 'Check-In Review Pending';
  } else if (visit.status === 'active' && checkInStatus === 'approved' && !hasCheckOutException) {
    badgeLabel = 'Check-In Exception Approved';
  } else if (aggregateReviewStatus === 'approved') {
    badgeLabel = 'Approved Exception';
  } else {
    badgeLabel = 'Check-In Review Pending';
  }

  const isCompliantForVisit =
    !isCancelled &&
    !hasAmbiguousLegacyReview &&
    !hasRejectedReview &&
    !hasPendingReview &&
    aggregateReviewStatus === 'approved';

  return {
    rawVerificationStatus,
    requiresExceptionReview: true,
    hasCheckInException,
    hasCheckOutException,
    checkInStatus,
    checkOutStatus,
    aggregateReviewStatus,
    isCompliantForVisit,
    hasPendingReview,
    hasPendingCheckInReview,
    hasPendingCheckOutReview,
    hasRejectedReview,
    hasAmbiguousLegacyReview,
    badgeLabel,
    checkInReason,
    checkOutReason,
  };
}

export function isVisitRequiringExceptionReview(visit?: VisitVerificationInput | null): boolean {
  return resolveEffectiveVisitVerification(visit).requiresExceptionReview;
}

export function isExceptionApprovedForCompliance(visit?: VisitVerificationInput | null): boolean {
  if (!visit) return false;
  return resolveEffectiveVisitVerification(visit).isCompliantForVisit;
}

export function getVisitLocationVerificationBadgeLabel(
  visit?: VisitVerificationInput | null
): string {
  return resolveEffectiveVisitVerification(visit).badgeLabel;
}

export function hasTransitionedToWorkPurpose(visit: {
  visitPurpose?: string | null;
  purposeHistory?: { newPurpose?: string | null }[] | null;
}): boolean {
  if (isWorkEligiblePurpose(visit?.visitPurpose)) {
    return true;
  }
  if (Array.isArray(visit?.purposeHistory)) {
    return visit.purposeHistory.some((entry) => isWorkEligiblePurpose(entry?.newPurpose));
  }
  return false;
}

export function hasEligibleWorkOutcome(visit: {
  status?: string | null;
  visitPurpose?: string | null;
  visitOutcome?: string | null;
}): boolean {
  if (isLegacySiteVisit(visit)) return false;
  if (visit.status !== 'completed') return false;
  if (!isWorkEligiblePurpose(visit.visitPurpose)) return false;
  return (
    isVisitOutcome(visit.visitOutcome) && WORK_QUALIFYING_OUTCOMES.includes(visit.visitOutcome)
  );
}

export function isStrictFinalSubmissionOutcome(visit: {
  status?: string | null;
  visitPurpose?: string | null;
  visitOutcome?: string | null;
}): boolean {
  if (isLegacySiteVisit(visit)) return false;
  if (visit.status !== 'completed') return false;
  if (!isWorkEligiblePurpose(visit.visitPurpose)) return false;
  return visit.visitOutcome === 'work_completed';
}

export function isVisitRelevantToCycle(
  visit: {
    status?: string | null;
    checkInTime?: number;
    fieldOfficerId?: string | null;
    fieldOfficerUserId?: string | null;
    workCycle?: number | null;
  },
  issue: {
    assignedFieldOfficer?: string | null;
    lastReworkRequestedAt?: number | null;
    workCycle?: number | null;
    isReopened?: boolean | null;
  },
  officerProfileId?: string | null
): boolean {
  if (!visit || visit.status === 'cancelled') return false;
  if (officerProfileId && visit.fieldOfficerId && visit.fieldOfficerId !== officerProfileId) {
    return false;
  }
  if (
    issue.assignedFieldOfficer &&
    visit.fieldOfficerUserId &&
    visit.fieldOfficerUserId !== issue.assignedFieldOfficer
  ) {
    return false;
  }

  const issueCycle = resolveIssueWorkCycle(issue);
  if (typeof visit.workCycle === 'number') {
    if (visit.workCycle !== issueCycle) {
      return false;
    }
  } else if (issueCycle > 1 || (issue as { isReopened?: boolean | null }).isReopened === true) {
    // Historical visit lacking workCycle cannot satisfy any subsequent rework/reopen/reassignment cycle.
    return false;
  }

  if (
    typeof issue.lastReworkRequestedAt === 'number' &&
    issue.lastReworkRequestedAt > 0 &&
    typeof visit.checkInTime === 'number' &&
    visit.checkInTime < issue.lastReworkRequestedAt
  ) {
    return false;
  }
  return true;
}

export function roundDistanceMeters(distanceMeters: number | null | undefined): number {
  if (
    typeof distanceMeters !== 'number' ||
    !Number.isFinite(distanceMeters) ||
    distanceMeters < 0
  ) {
    return -1;
  }
  return Math.round(distanceMeters * 100) / 100;
}

export function validateGpsReading(
  input: GpsReadingInput,
  serverNow: number = Date.now(),
  maxAccuracyMetres: number = SITE_VISIT_CONFIG.MAX_GPS_ACCURACY_METRES,
  maxAgeMs: number = SITE_VISIT_CONFIG.MAX_LOCATION_AGE_MS
): GpsValidationResult {
  const coords: Coordinates = {
    latitude: input.latitude,
    longitude: input.longitude,
  };

  if (!isValidCoordinates(coords)) {
    return {
      valid: false,
      code: 'INVALID_COORDINATES',
      message: 'GPS coordinates are invalid or outside geographical limits.',
    };
  }

  if (
    typeof input.accuracy !== 'number' ||
    !Number.isFinite(input.accuracy) ||
    input.accuracy < 0
  ) {
    return {
      valid: false,
      code: 'INVALID_ACCURACY',
      message: 'GPS accuracy reading is invalid. Please refresh your location and try again.',
    };
  }

  if (input.accuracy > maxAccuracyMetres) {
    return {
      valid: false,
      code: 'WEAK_GPS_ACCURACY',
      message: `GPS accuracy (±${Math.round(input.accuracy)} m) exceeds the ${maxAccuracyMetres} m limit. Move to a clearer area and retry.`,
    };
  }

  if (input.sampledAt !== undefined) {
    if (typeof input.sampledAt !== 'number' || !Number.isFinite(input.sampledAt)) {
      return {
        valid: false,
        code: 'INVALID_TIMESTAMP',
        message: 'Location reading timestamp is invalid. Please refresh your GPS location.',
      };
    }

    if (input.sampledAt > serverNow + SITE_VISIT_POLICY.MAX_FUTURE_TIMESTAMP_DRIFT_MS) {
      return {
        valid: false,
        code: 'INVALID_TIMESTAMP',
        message: 'Device clock is ahead of server time. Refresh your GPS location and try again.',
      };
    }

    if (serverNow - input.sampledAt > maxAgeMs) {
      return {
        valid: false,
        code: 'STALE_LOCATION',
        message: 'Location reading is too old. Please refresh your GPS location before continuing.',
      };
    }
  }

  return {
    valid: true,
    coordinates: coords,
    accuracy: Math.round(input.accuracy * 100) / 100,
  };
}

export function formatVisitDate(timestampMs: number): string {
  if (!Number.isFinite(timestampMs)) return 'Unknown date';
  return new Date(timestampMs).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function formatVisitTime(timestampMs: number): string {
  if (!Number.isFinite(timestampMs)) return '--:--';
  return new Date(timestampMs).toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatVisitDuration(durationMs?: number | null): string {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) {
    return '—';
  }
  if (durationMs === 0) return '0m';
  if (durationMs < 60_000) return '< 1m';

  const totalMinutes = Math.floor(durationMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

export function formatElapsedTimer(elapsedMs: number): string {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return '00m 00s';
  const totalSeconds = Math.floor(elapsedMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${hours}h ${pad(minutes)}m ${pad(seconds)}s`;
  }
  return `${pad(minutes)}m ${pad(seconds)}s`;
}

export function formatAccuracyLabel(accuracy?: number | null): string {
  if (typeof accuracy !== 'number' || !Number.isFinite(accuracy) || accuracy < 0) {
    return 'Accuracy N/A';
  }
  return `±${Math.round(accuracy)} m`;
}

export function formatVisitDistanceLabel(distanceMeters?: number | null): string {
  if (
    typeof distanceMeters !== 'number' ||
    !Number.isFinite(distanceMeters) ||
    distanceMeters < 0
  ) {
    return 'Distance N/A';
  }
  return formatDistance(distanceMeters) ?? 'Distance N/A';
}

export function formatVisitNumber(visitNumber: number): string {
  const safe = Math.max(1, Math.floor(visitNumber));
  return `Visit ${String(safe).padStart(2, '0')}`;
}
