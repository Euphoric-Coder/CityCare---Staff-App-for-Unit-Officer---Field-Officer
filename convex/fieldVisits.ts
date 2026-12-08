import { ConvexError, v } from 'convex/values';
import { Id } from './_generated/dataModel';
import { mutation, query } from './_generated/server';
import { auditIssueActionMobile } from './mobileAuditLogger';
import {
  calculateStraightLineDistanceMeters,
  Coordinates,
  formatDistance,
  isValidCoordinates,
  parseCoordinates,
} from '../lib/location';
import {
  evaluateChecklistCompliance,
} from '../lib/checklistConfig';
import {
  canTransitionVisitPurpose,
  ComplianceReasonCode,
  formatVisitDuration,
  getVisitLocationVerificationBadgeLabel,
  getVisitOutcomeLabel,
  getVisitPurposeLabel,
  hasTransitionedToWorkPurpose,
  isExceptionApprovedForCompliance,
  isIssueEligibleForSiteVisit,
  isLegacySiteVisit,
  isOutcomeCompatibleWithPurpose,
  isPurposeEligibleForIssue,
  isStrictFinalSubmissionOutcome,
  isVisitOutcome,
  isVisitPurpose,
  isVisitRelevantToCycle,
  isWorkEligiblePurpose,
  resolveEffectiveVisitVerification,
  resolveIssueWorkCycle,
  roundDistanceMeters,
  SITE_VISIT_CONFIG,
  SITE_VISIT_POLICY,
  validateGpsReading,
  VisitOutcome,
  VisitPurpose,
  VISIT_OUTCOMES,
  VISIT_PURPOSES,
} from '../lib/siteVisitConfig';

export { resolveIssueWorkCycle };

type VisitSystemPerformerRole =
  'field_officer' | 'unit_officer' | 'admin' | 'city_admin' | 'citizen' | 'system';

const siteVisitPurposeValidator = v.union(
  v.literal('site_inspection'),
  v.literal('start_work'),
  v.literal('continue_work'),
  v.literal('resource_assessment'),
  v.literal('follow_up_inspection'),
  v.literal('rework'),
  v.literal('emergency_response'),
  v.literal('other')
);

const siteVisitOutcomeValidator = v.union(
  v.literal('inspection_completed'),
  v.literal('assessment_completed'),
  v.literal('work_completed'),
  v.literal('partial_work_completed'),
  v.literal('awaiting_materials'),
  v.literal('manpower_required'),
  v.literal('unable_to_proceed'),
  v.literal('follow_up_required'),
  v.literal('other')
);

export interface ActionComplianceDecision {
  allowed: boolean;
  reasonCode: ComplianceReasonCode;
  message: string;
  requiresCheckIn: boolean;
  requiresCheckOut: boolean;
  requiresPurposeChange: boolean;
  requiresExceptionApproval: boolean;
  hasConflictingActiveVisit: boolean;
  recommendedPurpose: VisitPurpose | null;
}

/**
 * Verifies the optional Convex auth identity (when configured) strictly matches args.userId
 * and returns the user document.
 *
 * SECURITY NOTE (V2.1): Both CityCareMobile and CityCare use plain ConvexProvider without
 * OIDC JWTs or server-verified opaque session tokens on RPC arguments. When ctx.auth identity
 * is present it must match userId; full unauthenticated impersonation protection requires
 * a future coordinated frontend + backend auth migration. Mandatory site visit enforcement
 * does not resolve this upstream authentication limitation.
 */
export async function resolveAuthenticatedUser(ctx: any, userId: Id<'users'>) {
  const identity = await ctx.auth?.getUserIdentity?.();
  if (identity && (!identity.subject || identity.subject !== String(userId))) {
    throw new ConvexError('Unauthorized: session identity mismatch.');
  }

  const user = await ctx.db.get(userId);
  if (!user) {
    throw new ConvexError('User account not found.');
  }
  return user;
}

/**
 * Server-side Field Officer authentication and approval verification.
 * Resolves the `fieldOfficers` record exclusively from `userId`, never trusting client IDs.
 */
export async function resolveApprovedFieldOfficer(ctx: any, userId: Id<'users'>) {
  const user = await resolveAuthenticatedUser(ctx, userId);

  if (user.role !== 'field_officer') {
    throw new ConvexError('Unauthorized: Field Officer role is required.');
  }

  const officer = await ctx.db
    .query('fieldOfficers')
    .withIndex('by_user', (q: any) => q.eq('userId', user._id))
    .unique();

  if (!officer) {
    throw new ConvexError('Field Officer profile not found.');
  }

  if (officer.accountApproved !== true) {
    throw new ConvexError('ACCOUNT_NOT_APPROVED');
  }

  return { user, officer };
}

/**
 * Server-side Unit Officer authentication and approval verification.
 */
export async function resolveApprovedUnitOfficer(ctx: any, userId: Id<'users'>) {
  const user = await resolveAuthenticatedUser(ctx, userId);

  if (user.role !== 'unit_officer') {
    throw new ConvexError('Unauthorized: Unit Officer role is required.');
  }

  const officer = await ctx.db
    .query('unitOfficers')
    .withIndex('by_user', (q: any) => q.eq('userId', user._id))
    .unique();

  if (!officer) {
    throw new ConvexError('Unit Officer profile not found.');
  }

  if (officer.accountApproved !== true) {
    throw new ConvexError('ACCOUNT_NOT_APPROVED');
  }

  return { user, officer };
}

export function isUnitOfficerInJurisdiction(unitOfficer: any, issue: any): boolean {
  if (issue.assignedUnitOfficer && issue.assignedUnitOfficer === unitOfficer.userId) {
    return true;
  }

  const sameCity =
    typeof issue.city === 'string' &&
    typeof unitOfficer.city === 'string' &&
    issue.city.trim().toLowerCase() === unitOfficer.city.trim().toLowerCase();

  if (!sameCity) return false;

  const uoDept = String(unitOfficer.department ?? '')
    .trim()
    .toLowerCase();
  const issueCategory = String(issue.category ?? '')
    .trim()
    .toLowerCase();
  const issueDept = String(issue.department ?? '')
    .trim()
    .toLowerCase();

  return Boolean(uoDept && (uoDept === issueCategory || uoDept === issueDept));
}

async function resolveIssueVisitViewer(ctx: any, userId: Id<'users'>, issue: any) {
  const user = await resolveAuthenticatedUser(ctx, userId);

  if (user.role === 'field_officer') {
    const { officer } = await resolveApprovedFieldOfficer(ctx, userId);
    const isAssigned = issue.assignedFieldOfficer === officer.userId;

    if (!isAssigned) {
      throw new ConvexError('Unauthorized: this issue is not assigned to you.');
    }

    return {
      role: 'field_officer' as const,
      user,
      fieldOfficer: officer,
      unitOfficer: null,
    };
  }

  if (user.role === 'unit_officer') {
    const { officer } = await resolveApprovedUnitOfficer(ctx, userId);
    if (!isUnitOfficerInJurisdiction(officer, issue)) {
      throw new ConvexError('Unauthorized: issue is outside your assigned jurisdiction.');
    }

    return {
      role: 'unit_officer' as const,
      user,
      fieldOfficer: null,
      unitOfficer: officer,
    };
  }

  if (user.role === 'city_admin') {
    const cityAdmin = await ctx.db
      .query('cityAdmins')
      .withIndex('by_user', (q: any) => q.eq('userId', user._id))
      .unique();

    const sameCity =
      cityAdmin &&
      typeof cityAdmin.city === 'string' &&
      typeof issue.city === 'string' &&
      cityAdmin.city.trim().toLowerCase() === issue.city.trim().toLowerCase();

    if (!sameCity) {
      throw new ConvexError('Unauthorized: issue is outside your assigned city.');
    }

    return {
      role: 'city_admin' as const,
      user,
      fieldOfficer: null,
      unitOfficer: null,
    };
  }

  if (user.role === 'admin') {
    return {
      role: 'admin' as const,
      user,
      fieldOfficer: null,
      unitOfficer: null,
    };
  }

  throw new ConvexError('Unauthorized: site visit history is restricted to authorized officers.');
}

async function checkRateLimitCooldown(ctx: any, officerId: Id<'fieldOfficers'>, now: number) {
  const recent = await ctx.db
    .query('fieldVisits')
    .withIndex('by_officer', (q: any) => q.eq('fieldOfficerId', officerId))
    .order('desc')
    .first();

  if (recent && now - recent.createdAt < SITE_VISIT_POLICY.VISIT_ACTION_COOLDOWN_MS) {
    throw new ConvexError(
      'Please wait a few seconds before submitting another site visit request.'
    );
  }
}

async function ensureNoConflictingActiveVisit(
  ctx: any,
  officerId: Id<'fieldOfficers'>,
  issueId: Id<'issues'>
) {
  const officerActiveVisits = await ctx.db
    .query('fieldVisits')
    .withIndex('by_officer_status', (q: any) =>
      q.eq('fieldOfficerId', officerId).eq('status', 'active')
    )
    .collect();

  for (const active of officerActiveVisits) {
    if (active.issueId === issueId) {
      throw new ConvexError('You already have an active site visit on this issue.');
    }

    const otherIssue = await ctx.db.get(active.issueId);
    const otherCode = otherIssue?.issueCode ? `Issue #${otherIssue.issueCode}` : 'another issue';
    throw new ConvexError(
      `You already have an active site visit on ${otherCode}. Check out or cancel that visit before checking in here.`
    );
  }

  const issueActiveVisits = await ctx.db
    .query('fieldVisits')
    .withIndex('by_issue_status', (q: any) => q.eq('issueId', issueId).eq('status', 'active'))
    .collect();

  if (issueActiveVisits.length > 0) {
    throw new ConvexError('An active site visit is already recorded for this issue.');
  }
}

function appendReasonText(existing: string | undefined, addition: string): string {
  const cleanAdd = addition.trim();
  if (!existing || !existing.trim()) return cleanAdd;
  if (existing.includes(cleanAdd)) return existing;
  return `${existing.trim()}; ${cleanAdd}`;
}

function validateCustomPurposeText(
  purpose: VisitPurpose,
  rawCustomPurpose?: string
): string | undefined {
  if (purpose !== 'other') {
    return undefined;
  }

  const clean = (rawCustomPurpose ?? '').trim();
  if (clean.length < SITE_VISIT_POLICY.MIN_CUSTOM_PURPOSE_LENGTH) {
    throw new ConvexError(
      `Please enter a custom visit purpose description (at least ${SITE_VISIT_POLICY.MIN_CUSTOM_PURPOSE_LENGTH} characters).`
    );
  }
  if (clean.length > SITE_VISIT_POLICY.MAX_CUSTOM_PURPOSE_LENGTH) {
    throw new ConvexError(
      `Custom visit purpose description must be ${SITE_VISIT_POLICY.MAX_CUSTOM_PURPOSE_LENGTH} characters or less.`
    );
  }
  return clean;
}

function validateOptionalCheckInNotes(rawNotes?: string): string | undefined {
  if (rawNotes === undefined) return undefined;
  const clean = rawNotes.trim();
  if (clean.length === 0) return undefined;
  if (clean.length > SITE_VISIT_POLICY.MAX_CHECK_IN_NOTES_LENGTH) {
    throw new ConvexError(
      `Check-in notes must be ${SITE_VISIT_POLICY.MAX_CHECK_IN_NOTES_LENGTH} characters or less.`
    );
  }
  return clean;
}

function normalizeCheckInPurposeArgs(params: {
  issue: any;
  visitPurpose?: string;
  customPurpose?: string;
  checkInNotes?: string;
}): {
  visitPurpose?: VisitPurpose;
  customPurpose?: string;
  checkInNotes?: string;
} {
  if (params.visitPurpose === undefined) {
    if (
      (params.customPurpose && params.customPurpose.trim().length > 0) ||
      (params.checkInNotes && params.checkInNotes.trim().length > 0)
    ) {
      throw new ConvexError(
        'Visit purpose is required when providing a custom purpose or check-in notes.'
      );
    }
    return {
      visitPurpose: undefined,
      customPurpose: undefined,
      checkInNotes: undefined,
    };
  }

  if (!isVisitPurpose(params.visitPurpose)) {
    throw new ConvexError('Invalid visit purpose selected.');
  }

  if (!isPurposeEligibleForIssue(params.visitPurpose, params.issue)) {
    throw new ConvexError(
      `Visit purpose "${VISIT_PURPOSES[params.visitPurpose].label}" is not permitted for the current issue state ("${params.issue.status}").`
    );
  }

  return {
    visitPurpose: params.visitPurpose,
    customPurpose: validateCustomPurposeText(params.visitPurpose, params.customPurpose),
    checkInNotes: validateOptionalCheckInNotes(params.checkInNotes),
  };
}

function normalizeCheckOutDetails(params: {
  visit: any;
  visitOutcome?: string;
  checkOutNotes?: string;
}): {
  visitOutcome?: VisitOutcome;
  checkOutNotes?: string;
} {
  const isLegacy = isLegacySiteVisit(params.visit);
  const cleanNotes = (params.checkOutNotes ?? '').trim();

  if (!isLegacy) {
    if (!params.visitOutcome || !isVisitOutcome(params.visitOutcome)) {
      throw new ConvexError('Please select a valid visit outcome before checking out.');
    }

    if (!isOutcomeCompatibleWithPurpose(params.visit.visitPurpose, params.visitOutcome)) {
      throw new ConvexError(
        `Visit outcome "${VISIT_OUTCOMES[params.visitOutcome].label}" is not permitted for a "${getVisitPurposeLabel(
          params.visit.visitPurpose,
          params.visit.customPurpose
        )}" visit.`
      );
    }

    if (cleanNotes.length < SITE_VISIT_POLICY.MIN_CHECK_OUT_NOTES_LENGTH) {
      throw new ConvexError(
        `Please enter a brief work or visit summary (at least ${SITE_VISIT_POLICY.MIN_CHECK_OUT_NOTES_LENGTH} characters).`
      );
    }

    if (cleanNotes.length > SITE_VISIT_POLICY.MAX_CHECK_OUT_NOTES_LENGTH) {
      throw new ConvexError(
        `Visit summary must be ${SITE_VISIT_POLICY.MAX_CHECK_OUT_NOTES_LENGTH} characters or less.`
      );
    }

    return {
      visitOutcome: params.visitOutcome,
      checkOutNotes: cleanNotes,
    };
  }

  // V1.x legacy active visit compatibility for historical records,
  // while preventing work_completed without an eligible work purpose.
  let verifiedOutcome: VisitOutcome | undefined;
  if (params.visitOutcome !== undefined) {
    if (!isVisitOutcome(params.visitOutcome)) {
      throw new ConvexError('Invalid visit outcome selected.');
    }
    if (!isOutcomeCompatibleWithPurpose(undefined, params.visitOutcome)) {
      throw new ConvexError(
        'Outcome "Work Completed" cannot be recorded without an active work visit purpose.'
      );
    }
    verifiedOutcome = params.visitOutcome;
  }

  if (params.checkOutNotes !== undefined) {
    if (cleanNotes.length > 0 && cleanNotes.length < SITE_VISIT_POLICY.MIN_CHECK_OUT_NOTES_LENGTH) {
      throw new ConvexError(
        `Visit summary must be at least ${SITE_VISIT_POLICY.MIN_CHECK_OUT_NOTES_LENGTH} characters when provided.`
      );
    }
    if (cleanNotes.length > SITE_VISIT_POLICY.MAX_CHECK_OUT_NOTES_LENGTH) {
      throw new ConvexError(
        `Visit summary must be ${SITE_VISIT_POLICY.MAX_CHECK_OUT_NOTES_LENGTH} characters or less.`
      );
    }
  }

  return {
    visitOutcome: verifiedOutcome,
    checkOutNotes: cleanNotes.length > 0 ? cleanNotes : undefined,
  };
}

function createReviewerNameResolver(ctx: any) {
  const userCache = new Map<string, string | null>();
  return async (userId?: Id<'users'> | null): Promise<string | null> => {
    if (!userId) return null;
    const key = String(userId);
    if (userCache.has(key)) return userCache.get(key) ?? null;
    const u = await ctx.db.get(userId);
    const name = u?.fullName ?? null;
    userCache.set(key, name);
    return name;
  };
}

async function enrichVisitVerificationFields(
  visit: any,
  getUserName: (userId?: Id<'users'> | null) => Promise<string | null>
) {
  const effective = resolveEffectiveVisitVerification(visit);
  const reviewerName = await getUserName(visit.exceptionReviewedBy);

  const checkInExceptionReview = visit.checkInExceptionReview
    ? {
        ...visit.checkInExceptionReview,
        reviewerName: await getUserName(visit.checkInExceptionReview.reviewedBy),
      }
    : null;

  const checkOutExceptionReview = visit.checkOutExceptionReview
    ? {
        ...visit.checkOutExceptionReview,
        reviewerName: await getUserName(visit.checkOutExceptionReview.reviewedBy),
      }
    : null;

  const rawHistory = Array.isArray(visit.exceptionReviewHistory)
    ? visit.exceptionReviewHistory
    : [];
  const exceptionReviewHistory = await Promise.all(
    rawHistory.map(async (entry: any) => ({
      ...entry,
      reviewerName: await getUserName(entry?.reviewedBy),
    }))
  );

  return {
    locationVerificationLabel: effective.badgeLabel,
    effectiveVerification: effective,
    requiresExceptionReview: effective.requiresExceptionReview,
    hasCheckInException: effective.hasCheckInException,
    hasCheckOutException: effective.hasCheckOutException,
    checkInExceptionStatus: effective.checkInStatus,
    checkOutExceptionStatus: effective.checkOutStatus,
    hasPendingExceptionReview: effective.hasPendingReview,
    hasPendingCheckInReview: effective.hasPendingCheckInReview,
    hasPendingCheckOutReview: effective.hasPendingCheckOutReview,
    hasAmbiguousLegacyReview: effective.hasAmbiguousLegacyReview,
    exceptionReviewStatus: effective.aggregateReviewStatus,
    exceptionReviewedBy: visit.exceptionReviewedBy ?? null,
    exceptionReviewerName: reviewerName,
    exceptionReviewedAt: visit.exceptionReviewedAt ?? null,
    exceptionReviewNotes: visit.exceptionReviewNotes ?? null,
    checkInExceptionReview,
    checkOutExceptionReview,
    exceptionReviewHistory,
  };
}

async function buildEnrichedIssueVisits(ctx: any, visits: any[], includeRawCoordinates: boolean) {
  const officerCache = new Map<string, any>();
  const getUserName = createReviewerNameResolver(ctx);

  const getOfficerSummary = async (fieldOfficerId: Id<'fieldOfficers'>, userId?: Id<'users'>) => {
    const cacheKey = String(fieldOfficerId);
    if (officerCache.has(cacheKey)) {
      return officerCache.get(cacheKey);
    }

    const foDoc = await ctx.db.get(fieldOfficerId);
    const foUser = foDoc?.userId
      ? await ctx.db.get(foDoc.userId)
      : userId
        ? await ctx.db.get(userId)
        : null;

    const summary = {
      name: foUser?.fullName || foDoc?.fullName || 'Field Officer',
      department: foDoc?.department || null,
    };

    officerCache.set(cacheKey, summary);
    return summary;
  };

  const sorted = [...visits].sort((a, b) => a.checkInTime - b.checkInTime);

  return Promise.all(
    sorted.map(async (visit, index) => {
      const officerInfo = await getOfficerSummary(visit.fieldOfficerId, visit.fieldOfficerUserId);
      const verificationMeta = await enrichVisitVerificationFields(visit, getUserName);

      const base = {
        _id: visit._id,
        issueId: visit.issueId,
        fieldOfficerId: visit.fieldOfficerId,
        fieldOfficerUserId: visit.fieldOfficerUserId,
        visitNumber: index + 1,
        officerName: officerInfo.name,
        officerDepartment: officerInfo.department,
        checkInTime: visit.checkInTime,
        checkInAccuracy: visit.checkInAccuracy,
        checkInDistance: visit.checkInDistance,
        checkOutTime: visit.checkOutTime ?? null,
        checkOutAccuracy: visit.checkOutAccuracy ?? null,
        checkOutDistance: visit.checkOutDistance ?? null,
        duration:
          visit.duration ??
          (typeof visit.checkOutTime === 'number'
            ? Math.max(0, visit.checkOutTime - visit.checkInTime)
            : null),
        initialVisitPurpose: visit.initialVisitPurpose ?? null,
        visitPurpose: visit.visitPurpose ?? null,
        customPurpose: visit.customPurpose ?? null,
        checkInNotes: visit.checkInNotes ?? null,
        visitOutcome: visit.visitOutcome ?? null,
        checkOutNotes: visit.checkOutNotes ?? null,
        purposeHistory: Array.isArray(visit.purposeHistory) ? visit.purposeHistory : [],
        isLegacyVisit: isLegacySiteVisit(visit),
        workCycle: typeof visit.workCycle === 'number' ? visit.workCycle : null,
        status: visit.status,
        verificationStatus: visit.verificationStatus,
        ...verificationMeta,
        exceptionReason: visit.exceptionReason ?? null,
        cancellationReason: visit.cancellationReason ?? null,
        isExceptionVisit: visit.isExceptionVisit === true,
        isMockedCheckIn: visit.isMockedCheckIn === true,
        isMockedCheckOut: visit.isMockedCheckOut === true,
        createdAt: visit.createdAt,
        updatedAt: visit.updatedAt,
      };

      if (!includeRawCoordinates) {
        return base;
      }

      return {
        ...base,
        checkInLatitude: visit.checkInLatitude,
        checkInLongitude: visit.checkInLongitude,
        checkOutLatitude: visit.checkOutLatitude ?? null,
        checkOutLongitude: visit.checkOutLongitude ?? null,
      };
    })
  );
}

/**
 * Shared atomic lifecycle hook for automatically closing any open active visit
 * when an issue is reassigned, rejected, withdrawn, closed, or returned for rework.
 */
export async function autoCloseActiveVisitForIssue(
  ctx: any,
  params: {
    issue: any;
    reason: string;
    performedByUserId?: Id<'users'>;
    performerRole: VisitSystemPerformerRole;
  }
) {
  if (!params.issue?._id) return 0;

  const activeVisits = await ctx.db
    .query('fieldVisits')
    .withIndex('by_issue_status', (q: any) =>
      q.eq('issueId', params.issue._id).eq('status', 'active')
    )
    .collect();

  if (activeVisits.length === 0) return 0;

  const now = Date.now();
  const cleanReason = params.reason.trim();

  for (const visit of activeVisits) {
    await ctx.db.patch(visit._id, {
      status: 'cancelled',
      cancellationReason: cleanReason,
      cancelledByUserId: params.performedByUserId,
      cancelledByRole: params.performerRole,
      updatedAt: now,
    });

    if (params.performerRole !== 'system') {
      await ctx.db.insert('issueUpdates', {
        issueId: params.issue._id,
        status: params.issue.status,
        comment: `Active site visit automatically cancelled.\nReason: ${cleanReason}`,
        updatedBy: params.performedByUserId,
        role: params.performerRole,
        attachments: [],
        scope: 'officer',
        createdAt: now,
      });
    }

    await auditIssueActionMobile(ctx, {
      issue: params.issue,
      performedByUserId: params.performedByUserId,
      performerRole: params.performerRole,
      action: 'site_visit_auto_cancelled',
      actionCategory: 'issue',
      oldValue: {
        visitId: String(visit._id),
        status: visit.status,
        visitPurpose: visit.visitPurpose ?? null,
      },
      newValue: {
        visitId: String(visit._id),
        status: 'cancelled',
      },
      reason: cleanReason,
      description: `Active site visit on issue ${params.issue.issueCode} auto-cancelled: ${cleanReason}`,
    });
  }

  return activeVisits.length;
}

function buildDeniedDecision(
  reasonCode: ComplianceReasonCode,
  message: string,
  recommendedPurpose: VisitPurpose | null = null,
  flags: Partial<{
    requiresCheckIn: boolean;
    requiresCheckOut: boolean;
    requiresPurposeChange: boolean;
    requiresExceptionApproval: boolean;
    hasConflictingActiveVisit: boolean;
  }> = {}
): ActionComplianceDecision {
  return {
    allowed: false,
    reasonCode,
    message,
    requiresCheckIn: flags.requiresCheckIn === true,
    requiresCheckOut: flags.requiresCheckOut === true,
    requiresPurposeChange: flags.requiresPurposeChange === true,
    requiresExceptionApproval: flags.requiresExceptionApproval === true,
    hasConflictingActiveVisit: flags.hasConflictingActiveVisit === true,
    recommendedPurpose,
  };
}

function buildAllowedDecision(
  recommendedPurpose: VisitPurpose | null = null
): ActionComplianceDecision {
  return {
    allowed: true,
    reasonCode: 'COMPLIANT',
    message: 'All site visit requirements are satisfied.',
    requiresCheckIn: false,
    requiresCheckOut: false,
    requiresPurposeChange: false,
    requiresExceptionApproval: false,
    hasConflictingActiveVisit: false,
    recommendedPurpose,
  };
}

/**
 * Centralized V2.1 site visit enforcement and compliance evaluator.
 * Server-authoritative logic consumed directly by Start Work, Evidence Upload,
 * Resolution Submission, and compliance inspection queries.
 */
export async function evaluateIssueVisitCompliance(
  ctx: any,
  params: {
    issue: any;
    officerUserId?: Id<'users'>;
    officerProfileId?: Id<'fieldOfficers'>;
  }
) {
  const issue = params.issue;
  const targetOfficerUserId = params.officerUserId ?? issue?.assignedFieldOfficer ?? undefined;
  let officerProfileId = params.officerProfileId;

  if (!officerProfileId && targetOfficerUserId) {
    const foProfile = await ctx.db
      .query('fieldOfficers')
      .withIndex('by_user', (q: any) => q.eq('userId', targetOfficerUserId))
      .unique();
    if (foProfile) {
      officerProfileId = foProfile._id;
    }
  }

  const normalizedStatus = String(issue?.status ?? '')
    .trim()
    .toLowerCase();
  const currentWorkCycle = resolveIssueWorkCycle(issue);
  const isReworkState =
    normalizedStatus === 'rework_required' || normalizedStatus === 'rework_requested';

  const startRecommendedPurpose: VisitPurpose = isReworkState ? 'rework' : 'start_work';
  const evidenceRecommendedPurpose: VisitPurpose = isReworkState ? 'rework' : 'continue_work';

  const allVisits = issue?._id
    ? await ctx.db
        .query('fieldVisits')
        .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
        .collect()
    : [];

  const sortedVisits = [...allVisits].sort((a: any, b: any) => a.checkInTime - b.checkInTime);

  const cycleVisits = targetOfficerUserId
    ? sortedVisits.filter((visit: any) =>
        isVisitRelevantToCycle(
          visit,
          {
            assignedFieldOfficer: targetOfficerUserId,
            lastReworkRequestedAt: issue?.lastReworkRequestedAt,
            workCycle: currentWorkCycle,
            isReopened: issue?.isReopened,
          },
          officerProfileId ? String(officerProfileId) : null
        )
      )
    : [];

  const activeVisitOnIssue =
    sortedVisits.find(
      (v: any) =>
        v.status === 'active' && (!officerProfileId || v.fieldOfficerId === officerProfileId)
    ) ?? null;

  const activeVisitInCycle = cycleVisits.find((v: any) => v.status === 'active') ?? null;

  const completedCycleVisits = cycleVisits.filter((v: any) => v.status === 'completed');

  // Check if officer has an active visit open on a DIFFERENT issue
  let conflictingActiveVisit: any = null;
  let conflictingIssueSummary: {
    _id: Id<'issues'>;
    issueCode?: string;
    title?: string;
    status?: string;
  } | null = null;

  if (officerProfileId) {
    const officerActiveVisits = await ctx.db
      .query('fieldVisits')
      .withIndex('by_officer_status', (q: any) =>
        q.eq('fieldOfficerId', officerProfileId).eq('status', 'active')
      )
      .collect();

    const otherActive = officerActiveVisits.find(
      (v: any) => String(v.issueId) !== String(issue?._id)
    );
    if (otherActive) {
      conflictingActiveVisit = otherActive;
      const otherIssue = await ctx.db.get(otherActive.issueId);
      if (otherIssue) {
        conflictingIssueSummary = {
          _id: otherIssue._id,
          issueCode: otherIssue.issueCode,
          title: otherIssue.title,
          status: otherIssue.status,
        };
      }
    }
  }

  const hasStaleCycleVisits =
    cycleVisits.length === 0 &&
    sortedVisits.some(
      (v: any) =>
        v.status !== 'cancelled' && (!officerProfileId || v.fieldOfficerId === officerProfileId)
    );

  const isAssignedToTarget = Boolean(
    targetOfficerUserId &&
    issue?.assignedFieldOfficer &&
    String(issue.assignedFieldOfficer) === String(targetOfficerUserId)
  );

  // Common assignment gate
  if (!isAssignedToTarget) {
    const msg = 'Unauthorized: this issue is not assigned to the evaluating Field Officer.';
    const unassigned = buildDeniedDecision('ISSUE_NOT_ASSIGNED', msg, null);
    return {
      enforceCheckInForWork: SITE_VISIT_POLICY.ENFORCE_CHECKIN_FOR_WORK,
      enforceCheckInForEvidenceUpload: SITE_VISIT_POLICY.ENFORCE_CHECKIN_FOR_EVIDENCE_UPLOAD,
      enforceCheckOutForSubmission: SITE_VISIT_POLICY.ENFORCE_CHECKOUT_FOR_SUBMISSION,
      workCycle: currentWorkCycle,
      canStartWork: false,
      canUploadEvidence: false,
      canSubmitResolution: false,
      requiresCheckIn: false,
      requiresCheckOut: false,
      requiresPurposeChange: false,
      requiresExceptionApproval: false,
      hasConflictingActiveVisit: Boolean(conflictingActiveVisit),
      reasonCode: 'ISSUE_NOT_ASSIGNED' as ComplianceReasonCode,
      message: msg,
      actions: {
        startWork: unassigned,
        uploadEvidence: unassigned,
        submitResolution: unassigned,
      },
      relevantVisitCount: 0,
      completedCycleVisitCount: 0,
      preliminaryVisitCount: 0,
      eligibleWorkVisitCount: 0,
      hasActiveVisit: Boolean(activeVisitOnIssue),
      activeVisit: activeVisitOnIssue,
      hasEligibleWorkVisit: false,
      hasEligibleWorkVisitRecorded: false,
      hasEligibleWorkVisitCheckedOut: false,
      hasCompletedWorkVisit: false,
      hasWorkCompletedOutcome: false,
      isLocationVerificationSatisfied: null,
      hasPendingExceptionReview: false,
      hasRejectedExceptionReview: false,
      operationalStatus: 'work_not_started' as const,
      operationalStatusLabel: 'Work Not Started',
      operationalStatusDescription: 'No Field Officer is currently assigned to this issue.',
      qualifyingCompletedVisit: null,
      latestCompletedWorkVisit: null,
      latestRelevantVisit: null,
      cycleWorkDurationMs: 0,
      totalCycleDurationMs: 0,
      legacyVisitCount: 0,
      conflictingActiveVisit,
      conflictingIssueSummary,
    };
  }

  const conflictLabel = conflictingIssueSummary?.issueCode
    ? `Issue #${conflictingIssueSummary.issueCode}`
    : 'another issue';
  const conflictMsg = `You are currently checked in to ${conflictLabel}. Complete or cancel that visit before checking in here.`;

  // Evaluate ACTIVE visit eligibility for Work / Evidence actions
  const evaluateActiveWorkVisit = (
    recommendedPurpose: VisitPurpose,
    requireReworkPurpose: boolean
  ): ActionComplianceDecision => {
    if (!activeVisitOnIssue) {
      if (conflictingActiveVisit) {
        return buildDeniedDecision('ACTIVE_VISIT_CONFLICT', conflictMsg, recommendedPurpose, {
          hasConflictingActiveVisit: true,
        });
      }
      if (isReworkState) {
        return buildDeniedDecision(
          'REWORK_VISIT_REQUIRED',
          `This issue has been returned for rework. Check in within ${SITE_VISIT_CONFIG.CHECK_IN_RADIUS_METRES} metres of the issue location before continuing.`,
          recommendedPurpose,
          { requiresCheckIn: true }
        );
      }
      if (hasStaleCycleVisits && issue?.isReopened) {
        return buildDeniedDecision(
          'STALE_WORK_CYCLE',
          `Previous visits belong to an earlier resolution cycle. Check in within ${SITE_VISIT_CONFIG.CHECK_IN_RADIUS_METRES} metres to start this work cycle.`,
          recommendedPurpose,
          { requiresCheckIn: true }
        );
      }
      return buildDeniedDecision(
        'CHECK_IN_REQUIRED',
        `You must check in within ${SITE_VISIT_CONFIG.CHECK_IN_RADIUS_METRES} metres of the issue location before continuing.`,
        recommendedPurpose,
        { requiresCheckIn: true }
      );
    }

    if (
      !isVisitRelevantToCycle(
        activeVisitOnIssue,
        {
          assignedFieldOfficer: targetOfficerUserId,
          lastReworkRequestedAt: issue?.lastReworkRequestedAt,
          workCycle: currentWorkCycle,
          isReopened: issue?.isReopened,
        },
        officerProfileId ? String(officerProfileId) : null
      )
    ) {
      return buildDeniedDecision(
        'STALE_WORK_CYCLE',
        'Active visit does not belong to the current work cycle. Cancel and start a new visit for this cycle.',
        recommendedPurpose,
        { requiresCheckIn: true }
      );
    }

    if (isLegacySiteVisit(activeVisitOnIssue)) {
      return buildDeniedDecision(
        'LEGACY_VISIT_NOT_ELIGIBLE',
        'Legacy site visits without a recorded work purpose cannot satisfy V2.1 work enforcement. Start a purpose-based visit.',
        recommendedPurpose,
        { requiresCheckIn: true }
      );
    }

    const currentPurpose = activeVisitOnIssue.visitPurpose;
    if (!isWorkEligiblePurpose(currentPurpose)) {
      const currentLabel = getVisitPurposeLabel(currentPurpose, activeVisitOnIssue.customPurpose);
      return buildDeniedDecision(
        'WORK_PURPOSE_REQUIRED',
        `Your current site visit is for ${currentLabel}. Change your visit purpose to an eligible work purpose before continuing.`,
        recommendedPurpose,
        { requiresPurposeChange: true }
      );
    }

    if (requireReworkPurpose && currentPurpose !== 'rework') {
      return buildDeniedDecision(
        'WORK_PURPOSE_REQUIRED',
        'This issue requires a Rework visit purpose before uploading rectification evidence.',
        'rework',
        { requiresPurposeChange: true }
      );
    }

    const activeVerification = resolveEffectiveVisitVerification(activeVisitOnIssue);
    if (activeVerification.requiresExceptionReview) {
      if (activeVerification.hasRejectedReview) {
        return buildDeniedDecision(
          'EXCEPTION_REJECTED',
          'Your location exception for this visit was rejected by Unit Officer review. Cancel this visit and check in within 500 metres or submit a new exception.',
          recommendedPurpose,
          { requiresExceptionApproval: true }
        );
      }
      if (!activeVerification.isCompliantForVisit) {
        return buildDeniedDecision(
          'EXCEPTION_APPROVAL_REQUIRED',
          'Your location exception visit is pending Unit Officer approval before work actions can proceed.',
          recommendedPurpose,
          { requiresExceptionApproval: true }
        );
      }
    }

    return buildAllowedDecision(recommendedPurpose);
  };

  // 1. Evaluate START WORK
  let startWorkDecision: ActionComplianceDecision;
  const startWorkStatuses = [
    'assigned',
    'in_progress',
    'rework_required',
    'rework_requested',
    'reopened',
  ];
  if (!startWorkStatuses.includes(normalizedStatus)) {
    startWorkDecision = buildDeniedDecision(
      'INVALID_ISSUE_STATUS',
      `Start Work is not permitted while issue status is "${issue?.status}".`,
      startRecommendedPurpose
    );
  } else if (!SITE_VISIT_POLICY.ENFORCE_CHECKIN_FOR_WORK) {
    startWorkDecision = buildAllowedDecision(startRecommendedPurpose);
  } else {
    startWorkDecision = evaluateActiveWorkVisit(startRecommendedPurpose, isReworkState);
  }

  // 2. Evaluate UPLOAD FIELD EVIDENCE
  let uploadEvidenceDecision: ActionComplianceDecision;
  const uploadStatuses = ['in_progress', 'rework_required', 'rework_requested', 'reopened'];
  if (!uploadStatuses.includes(normalizedStatus)) {
    uploadEvidenceDecision = buildDeniedDecision(
      'INVALID_ISSUE_STATUS',
      `Resolution evidence upload is only available while the issue is In Progress, Reopened, or Rework Required (current: "${issue?.status}").`,
      evidenceRecommendedPurpose
    );
  } else if (!SITE_VISIT_POLICY.ENFORCE_CHECKIN_FOR_EVIDENCE_UPLOAD) {
    uploadEvidenceDecision = buildAllowedDecision(evidenceRecommendedPurpose);
  } else {
    uploadEvidenceDecision = evaluateActiveWorkVisit(evidenceRecommendedPurpose, isReworkState);
  }

  // 3. Evaluate SUBMIT FINAL RESOLUTION
  const evaluateFinalSubmission = (): {
    decision: ActionComplianceDecision;
    qualifyingVisit: any;
  } => {
    const workCompletedCandidates = completedCycleVisits.filter(
      (v: any) =>
        isStrictFinalSubmissionOutcome(v) &&
        (!isReworkState || v.visitPurpose === 'rework') &&
        typeof v.checkOutNotes === 'string' &&
        v.checkOutNotes.trim().length >= SITE_VISIT_POLICY.MIN_CHECK_OUT_NOTES_LENGTH
    );

    const qualifyingVisit =
      workCompletedCandidates.find((v: any) => isExceptionApprovedForCompliance(v)) ?? null;

    const submitStatuses = ['in_progress', 'rework_required', 'rework_requested', 'reopened'];
    if (!submitStatuses.includes(normalizedStatus)) {
      return {
        decision: buildDeniedDecision(
          'INVALID_ISSUE_STATUS',
          `Final resolution cannot be submitted while issue status is "${issue?.status}".`,
          evidenceRecommendedPurpose
        ),
        qualifyingVisit,
      };
    }

    if (!SITE_VISIT_POLICY.ENFORCE_CHECKOUT_FOR_SUBMISSION) {
      return {
        decision: buildAllowedDecision(evidenceRecommendedPurpose),
        qualifyingVisit,
      };
    }

    // Active visit currently open ON THIS issue must ALWAYS be checked out before final submission
    if (activeVisitOnIssue) {
      if (isLegacySiteVisit(activeVisitOnIssue)) {
        return {
          decision: buildDeniedDecision(
            'LEGACY_VISIT_NOT_ELIGIBLE',
            'Active legacy site visit cannot authorize V2.1 submission. Cancel it and complete a purpose-based work visit.',
            evidenceRecommendedPurpose,
            { requiresCheckOut: true }
          ),
          qualifyingVisit: null,
        };
      }

      if (!isWorkEligiblePurpose(activeVisitOnIssue.visitPurpose) && !qualifyingVisit) {
        const currentLabel = getVisitPurposeLabel(
          activeVisitOnIssue.visitPurpose,
          activeVisitOnIssue.customPurpose
        );
        return {
          decision: buildDeniedDecision(
            'WORK_PURPOSE_REQUIRED',
            `Your current active visit is for ${currentLabel}. Change purpose to an eligible work purpose and complete work check-out before submitting.`,
            evidenceRecommendedPurpose,
            { requiresPurposeChange: true }
          ),
          qualifyingVisit: null,
        };
      }

      return {
        decision: buildDeniedDecision(
          'CHECK_OUT_REQUIRED',
          'Complete your current site visit check-out with a Work Completed outcome and summary before submitting resolution details.',
          evidenceRecommendedPurpose,
          { requiresCheckOut: true }
        ),
        qualifyingVisit: null,
      };
    }

    // Also block if any other officer still holds an active visit on this issue
    const otherActiveOnIssue = sortedVisits.find(
      (v: any) =>
        v.status === 'active' && (!officerProfileId || v.fieldOfficerId !== officerProfileId)
    );
    if (otherActiveOnIssue) {
      return {
        decision: buildDeniedDecision(
          'CHECK_OUT_REQUIRED',
          'Another active site visit is open on this issue and must be closed before submission.',
          evidenceRecommendedPurpose,
          { requiresCheckOut: true }
        ),
        qualifyingVisit: null,
      };
    }

    if (qualifyingVisit) {
      return {
        decision: buildAllowedDecision(evidenceRecommendedPurpose),
        qualifyingVisit,
      };
    }

    // No qualifying completed visit found: explain exact reason
    if (workCompletedCandidates.length > 0) {
      const hasRejected = workCompletedCandidates.some(
        (v: any) => resolveEffectiveVisitVerification(v).hasRejectedReview
      );
      if (hasRejected) {
        return {
          decision: buildDeniedDecision(
            'EXCEPTION_REJECTED',
            'Your site visit exception was rejected during review and cannot authorize final submission. Conduct a verified work visit or submit a new approved exception.',
            evidenceRecommendedPurpose,
            { requiresExceptionApproval: true, requiresCheckIn: true }
          ),
          qualifyingVisit: null,
        };
      }
      return {
        decision: buildDeniedDecision(
          'EXCEPTION_APPROVAL_REQUIRED',
          'Your completed site visit requires Unit Officer exception approval before final resolution can be submitted.',
          evidenceRecommendedPurpose,
          { requiresExceptionApproval: true }
        ),
        qualifyingVisit: null,
      };
    }

    if (completedCycleVisits.length > 0) {
      if (completedCycleVisits.every((v: any) => isLegacySiteVisit(v))) {
        return {
          decision: buildDeniedDecision(
            'LEGACY_VISIT_NOT_ELIGIBLE',
            'Legacy visits without purpose/outcome records cannot authorize V2.1 submission. Complete an eligible work visit first.',
            evidenceRecommendedPurpose,
            { requiresCheckIn: true }
          ),
          qualifyingVisit: null,
        };
      }

      if (conflictingActiveVisit) {
        return {
          decision: buildDeniedDecision(
            'ACTIVE_VISIT_CONFLICT',
            conflictMsg,
            evidenceRecommendedPurpose,
            { hasConflictingActiveVisit: true }
          ),
          qualifyingVisit: null,
        };
      }

      return {
        decision: buildDeniedDecision(
          'WORK_NOT_COMPLETED',
          'No visit in this cycle has been checked out with outcome "Work Completed". Check in for an eligible work visit and check out with "Work Completed" to submit.',
          evidenceRecommendedPurpose,
          { requiresCheckIn: true }
        ),
        qualifyingVisit: null,
      };
    }

    if (conflictingActiveVisit) {
      return {
        decision: buildDeniedDecision(
          'ACTIVE_VISIT_CONFLICT',
          conflictMsg,
          evidenceRecommendedPurpose,
          { hasConflictingActiveVisit: true }
        ),
        qualifyingVisit: null,
      };
    }

    if (isReworkState) {
      return {
        decision: buildDeniedDecision(
          'REWORK_VISIT_REQUIRED',
          'Complete a new rework site visit (check in with Rework and check out with Work Completed) before resubmitting.',
          'rework',
          { requiresCheckIn: true }
        ),
        qualifyingVisit: null,
      };
    }

    if (hasStaleCycleVisits) {
      return {
        decision: buildDeniedDecision(
          'STALE_WORK_CYCLE',
          'Previous visits were completed in an earlier work cycle. Complete a new work visit for this cycle before submitting.',
          evidenceRecommendedPurpose,
          { requiresCheckIn: true }
        ),
        qualifyingVisit: null,
      };
    }

    return {
      decision: buildDeniedDecision(
        'CHECK_IN_REQUIRED',
        'Check in at the site and check out with Work Completed before submitting final resolution.',
        evidenceRecommendedPurpose,
        { requiresCheckIn: true }
      ),
      qualifyingVisit: null,
    };
  };

  const { decision: submitResolutionDecision, qualifyingVisit } = evaluateFinalSubmission();

  // Select contextual primary diagnostic aligned with current workflow stage
  const primaryDecision =
    normalizedStatus === 'assigned'
      ? startWorkDecision
      : !uploadEvidenceDecision.allowed && !submitResolutionDecision.allowed
        ? uploadEvidenceDecision
        : submitResolutionDecision;

  const totalCycleDurationMs = completedCycleVisits.reduce(
    (sum: number, v: any) =>
      sum + (typeof v.duration === 'number' && v.duration > 0 ? v.duration : 0),
    0
  );

  const completedWorkVisits = completedCycleVisits.filter(
    (v: any) => !isLegacySiteVisit(v) && isWorkEligiblePurpose(v.visitPurpose)
  );
  const preliminaryCompletedVisits = completedCycleVisits.filter(
    (v: any) => !isLegacySiteVisit(v) && !isWorkEligiblePurpose(v.visitPurpose)
  );
  const eligibleWorkVisits = cycleVisits.filter(
    (v: any) => !isLegacySiteVisit(v) && hasTransitionedToWorkPurpose(v)
  );

  const cycleWorkDurationMs = completedWorkVisits.reduce(
    (sum: number, v: any) =>
      sum + (typeof v.duration === 'number' && v.duration > 0 ? v.duration : 0),
    0
  );

  const latestRelevantVisit = cycleVisits.length > 0 ? cycleVisits[cycleVisits.length - 1] : null;
  const latestCompletedWorkVisit =
    completedWorkVisits.length > 0 ? completedWorkVisits[completedWorkVisits.length - 1] : null;

  const cycleVerifications = cycleVisits.map((v: any) => ({
    visit: v,
    verification: resolveEffectiveVisitVerification(v),
  }));
  const hasPendingExceptionReview = cycleVerifications.some(
    (item: any) => item.verification.hasPendingReview
  );
  const hasRejectedExceptionReview = cycleVerifications.some(
    (item: any) => item.verification.hasRejectedReview
  );
  const isLocationVerificationSatisfied =
    cycleVerifications.length === 0
      ? null
      : cycleVerifications.every((item: any) => item.verification.isCompliantForVisit);

  const hasEligibleWorkVisit = cycleVisits.some(
    (v: any) => hasTransitionedToWorkPurpose(v) && isExceptionApprovedForCompliance(v)
  );
  const hasEligibleWorkVisitRecorded = eligibleWorkVisits.length > 0;
  const hasEligibleWorkVisitCheckedOut = completedWorkVisits.some((v: any) =>
    isExceptionApprovedForCompliance(v)
  );
  const hasCompletedWorkVisit = Boolean(qualifyingVisit);
  const hasWorkCompletedOutcome = completedCycleVisits.some((v: any) =>
    isStrictFinalSubmissionOutcome(v)
  );

  let operationalStatus:
    | 'compliant'
    | 'work_in_progress'
    | 'further_work_required'
    | 'awaiting_location_review'
    | 'exception_rejected'
    | 'active_visit_conflict'
    | 'work_not_started' = 'work_not_started';
  let operationalStatusLabel = 'Work Not Started';
  let operationalStatusDescription = 'No site visit has been recorded in the current work cycle.';

  if (hasCompletedWorkVisit && !activeVisitOnIssue) {
    operationalStatus = 'compliant';
    operationalStatusLabel = 'Compliant';
    operationalStatusDescription =
      'Eligible work visit completed with Work Completed outcome and satisfied location verification.';
  } else if (conflictingActiveVisit && !activeVisitOnIssue) {
    operationalStatus = 'active_visit_conflict';
    operationalStatusLabel = 'Active Visit Elsewhere';
    operationalStatusDescription = conflictMsg;
  } else if (
    hasWorkCompletedOutcome &&
    !hasCompletedWorkVisit &&
    completedWorkVisits.some((v: any) => resolveEffectiveVisitVerification(v).hasRejectedReview)
  ) {
    operationalStatus = 'exception_rejected';
    operationalStatusLabel = 'Exception Rejected';
    operationalStatusDescription =
      'Location exception on the completed work visit was rejected and requires a new verified visit.';
  } else if (
    (hasWorkCompletedOutcome && !hasCompletedWorkVisit) ||
    (activeVisitInCycle && resolveEffectiveVisitVerification(activeVisitInCycle).hasPendingReview)
  ) {
    operationalStatus = 'awaiting_location_review';
    operationalStatusLabel = 'Awaiting Location Review';
    operationalStatusDescription = activeVisitInCycle
      ? 'Active visit location exception is awaiting Unit Officer review.'
      : 'Work completion is recorded, awaiting Unit Officer location exception review.';
  } else if (
    activeVisitInCycle &&
    resolveEffectiveVisitVerification(activeVisitInCycle).hasRejectedReview
  ) {
    operationalStatus = 'exception_rejected';
    operationalStatusLabel = 'Exception Rejected';
    operationalStatusDescription =
      'Active visit location exception was rejected. Cancel and check in again within 500 metres.';
  } else if (activeVisitInCycle && isWorkEligiblePurpose(activeVisitInCycle.visitPurpose)) {
    operationalStatus = 'work_in_progress';
    operationalStatusLabel = 'Work In Progress';
    operationalStatusDescription =
      'An eligible work visit is currently active on site. Check out with Work Completed once finished.';
  } else if (completedWorkVisits.length > 0 && !hasWorkCompletedOutcome) {
    operationalStatus = 'further_work_required';
    operationalStatusLabel = 'Further Work Required';
    const lastWorkOutcomeLabel = latestCompletedWorkVisit?.visitOutcome
      ? getVisitOutcomeLabel(latestCompletedWorkVisit.visitOutcome)
      : 'Partial completion';
    operationalStatusDescription = `Previous work visit ended with "${lastWorkOutcomeLabel}". A subsequent visit ending in Work Completed is required before submission.`;
  } else if (preliminaryCompletedVisits.length > 0 || activeVisitInCycle) {
    operationalStatus = 'work_not_started';
    operationalStatusLabel = hasPendingExceptionReview
      ? 'Awaiting Location Review'
      : 'Work Not Started';
    if (activeVisitInCycle) {
      operationalStatusDescription = `Active preliminary visit (${getVisitPurposeLabel(
        activeVisitInCycle.visitPurpose,
        activeVisitInCycle.customPurpose
      )}). Transition purpose or start an eligible work visit before starting repair.`;
    } else {
      operationalStatusDescription = `${preliminaryCompletedVisits.length} preliminary visit${
        preliminaryCompletedVisits.length === 1 ? '' : 's'
      } completed (${preliminaryCompletedVisits
        .map((v: any) => getVisitPurposeLabel(v.visitPurpose, v.customPurpose))
        .join(', ')}). An eligible work visit is required before starting work.`;
    }
  } else if (hasPendingExceptionReview) {
    operationalStatus = 'awaiting_location_review';
    operationalStatusLabel = 'Awaiting Location Review';
    operationalStatusDescription = 'A location exception is awaiting Unit Officer review.';
  }

  return {
    enforceCheckInForWork: SITE_VISIT_POLICY.ENFORCE_CHECKIN_FOR_WORK,
    enforceCheckInForEvidenceUpload: SITE_VISIT_POLICY.ENFORCE_CHECKIN_FOR_EVIDENCE_UPLOAD,
    enforceCheckOutForSubmission: SITE_VISIT_POLICY.ENFORCE_CHECKOUT_FOR_SUBMISSION,
    workCycle: currentWorkCycle,
    canStartWork: startWorkDecision.allowed,
    canUploadEvidence: uploadEvidenceDecision.allowed,
    canSubmitResolution: submitResolutionDecision.allowed,
    requiresCheckIn: primaryDecision.requiresCheckIn,
    requiresCheckOut: primaryDecision.requiresCheckOut,
    requiresPurposeChange: primaryDecision.requiresPurposeChange,
    requiresExceptionApproval: primaryDecision.requiresExceptionApproval,
    hasConflictingActiveVisit: primaryDecision.hasConflictingActiveVisit,
    reasonCode: primaryDecision.reasonCode,
    message: primaryDecision.message,
    actions: {
      startWork: startWorkDecision,
      uploadEvidence: uploadEvidenceDecision,
      submitResolution: submitResolutionDecision,
    },
    relevantVisitCount: cycleVisits.length,
    completedCycleVisitCount: completedCycleVisits.length,
    preliminaryVisitCount: preliminaryCompletedVisits.length,
    eligibleWorkVisitCount: eligibleWorkVisits.length,
    hasActiveVisit: Boolean(activeVisitInCycle ?? activeVisitOnIssue),
    activeVisit: activeVisitOnIssue,
    hasEligibleWorkVisit,
    hasEligibleWorkVisitRecorded,
    hasEligibleWorkVisitCheckedOut,
    hasCompletedWorkVisit,
    hasWorkCompletedOutcome,
    isLocationVerificationSatisfied,
    hasPendingExceptionReview,
    hasRejectedExceptionReview,
    operationalStatus,
    operationalStatusLabel,
    operationalStatusDescription,
    qualifyingCompletedVisit: qualifyingVisit,
    latestCompletedWorkVisit,
    latestRelevantVisit,
    cycleWorkDurationMs,
    totalCycleDurationMs,
    legacyVisitCount: cycleVisits.filter((v: any) => isLegacySiteVisit(v)).length,
    conflictingActiveVisit,
    conflictingIssueSummary,
  };
}

export const checkInToIssue = mutation({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
    latitude: v.number(),
    longitude: v.number(),
    accuracy: v.number(),
    sampledAt: v.optional(v.number()),
    isMocked: v.optional(v.boolean()),
    visitPurpose: v.optional(siteVisitPurposeValidator),
    customPurpose: v.optional(v.string()),
    checkInNotes: v.optional(v.string()),
  },

  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const issue = await ctx.db.get(args.issueId);

    if (!issue) {
      throw new ConvexError('Issue not found.');
    }

    if (!issue.assignedFieldOfficer || issue.assignedFieldOfficer !== officer.userId) {
      throw new ConvexError('Unauthorized: this issue is not assigned to you.');
    }

    if (!isIssueEligibleForSiteVisit(issue.status)) {
      throw new ConvexError(
        `Site check-in is not permitted while the issue status is "${issue.status}".`
      );
    }

    const normalizedPurpose = normalizeCheckInPurposeArgs({
      issue,
      visitPurpose: args.visitPurpose,
      customPurpose: args.customPurpose,
      checkInNotes: args.checkInNotes,
    });

    const now = Date.now();
    await checkRateLimitCooldown(ctx, officer._id, now);
    await ensureNoConflictingActiveVisit(ctx, officer._id, args.issueId);

    const issueCoords = parseCoordinates(issue.latitude, issue.longitude);
    if (!issueCoords || !isValidCoordinates(issueCoords)) {
      throw new ConvexError(
        'Issue coordinates are missing or invalid. Please submit a Location Exception for review.'
      );
    }

    const gpsValidation = validateGpsReading(
      {
        latitude: args.latitude,
        longitude: args.longitude,
        accuracy: args.accuracy,
        sampledAt: args.sampledAt,
        isMocked: args.isMocked,
      },
      now
    );

    if (!gpsValidation.valid) {
      throw new ConvexError(gpsValidation.message);
    }

    const distanceMeters = roundDistanceMeters(
      calculateStraightLineDistanceMeters(gpsValidation.coordinates, issueCoords)
    );

    if (distanceMeters < 0 || !Number.isFinite(distanceMeters)) {
      throw new ConvexError('Unable to compute distance to the issue location.');
    }

    if (distanceMeters > SITE_VISIT_CONFIG.CHECK_IN_RADIUS_METRES) {
      throw new ConvexError(
        `You are ${formatDistance(distanceMeters)} from the issue location (permitted check-in radius: ${SITE_VISIT_CONFIG.CHECK_IN_RADIUS_METRES} m). Move closer or submit a Location Exception.`
      );
    }

    const isMocked = args.isMocked === true;
    const verificationStatus = isMocked ? 'requires_review' : 'verified';
    const exceptionReason = isMocked
      ? 'Mock/simulated GPS location indicator detected during check-in.'
      : undefined;

    const currentWorkCycle = resolveIssueWorkCycle(issue);
    if (typeof issue.workCycle !== 'number') {
      await ctx.db.patch(issue._id, { workCycle: currentWorkCycle });
    }

    const visitId = await ctx.db.insert('fieldVisits', {
      issueId: args.issueId,
      fieldOfficerId: officer._id,
      fieldOfficerUserId: officer.userId,
      checkInTime: now,
      checkInLatitude: gpsValidation.coordinates.latitude,
      checkInLongitude: gpsValidation.coordinates.longitude,
      checkInAccuracy: gpsValidation.accuracy,
      checkInDistance: distanceMeters,
      initialVisitPurpose: normalizedPurpose.visitPurpose,
      visitPurpose: normalizedPurpose.visitPurpose,
      customPurpose: normalizedPurpose.customPurpose,
      checkInNotes: normalizedPurpose.checkInNotes,
      purposeHistory: normalizedPurpose.visitPurpose ? [] : undefined,
      workCycle: currentWorkCycle,
      status: 'active',
      verificationStatus,
      exceptionReason,
      exceptionReviewStatus: isMocked ? 'pending' : undefined,
      checkInExceptionReview: isMocked
        ? {
            status: 'pending',
            reason: exceptionReason,
            requestedAt: now,
          }
        : undefined,
      isExceptionVisit: false,
      isMockedCheckIn: isMocked ? true : undefined,
      createdAt: now,
      updatedAt: now,
    });

    const officerName = user.fullName || officer.fullName || 'Field Officer';
    const purposeSuffix = normalizedPurpose.visitPurpose
      ? ` Purpose: ${getVisitPurposeLabel(normalizedPurpose.visitPurpose, normalizedPurpose.customPurpose)}.`
      : '';
    const notesSuffix = normalizedPurpose.checkInNotes
      ? `\nCheck-in note: ${normalizedPurpose.checkInNotes}`
      : '';

    await ctx.db.insert('issueUpdates', {
      issueId: args.issueId,
      status: issue.status,
      comment: `Field Officer ${officerName} checked in at the issue site (${formatDistance(distanceMeters)} from reported pin, accuracy ±${Math.round(gpsValidation.accuracy)} m).${purposeSuffix}${
        isMocked ? ' Marked as Requires Review due to simulated GPS detection.' : ''
      }${notesSuffix}`,
      updatedBy: officer.userId,
      role: 'field_officer',
      attachments: [],
      scope: 'officer',
      createdAt: now,
    });

    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: officer.userId,
      performerRole: 'field_officer',
      action: 'site_visit_checked_in',
      actionCategory: 'verification',
      newValue: {
        visitId: String(visitId),
        visitPurpose: normalizedPurpose.visitPurpose ?? null,
        customPurpose: normalizedPurpose.customPurpose ?? null,
        workCycle: currentWorkCycle,
        checkInDistance: distanceMeters,
        checkInAccuracy: gpsValidation.accuracy,
        verificationStatus,
      },
      reason: exceptionReason,
      description: `Field Officer ${officerName} checked in to issue ${issue.issueCode} (${distanceMeters} m, ${verificationStatus}${
        normalizedPurpose.visitPurpose
          ? `, ${getVisitPurposeLabel(normalizedPurpose.visitPurpose, normalizedPurpose.customPurpose)}`
          : ''
      }).`,
    });

    const createdVisit = await ctx.db.get(visitId);

    return {
      visitId,
      visit: createdVisit,
      distanceMeters,
      verificationStatus,
    };
  },
});

export const changeVisitPurpose = mutation({
  args: {
    userId: v.id('users'),
    visitId: v.id('fieldVisits'),
    newPurpose: siteVisitPurposeValidator,
    reason: v.string(),
    newCustomPurpose: v.optional(v.string()),
  },

  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const visit = await ctx.db.get(args.visitId);

    if (!visit) {
      throw new ConvexError('Site visit record not found.');
    }

    if (visit.fieldOfficerId !== officer._id) {
      throw new ConvexError('Unauthorized: you can only update your own active site visit.');
    }

    if (visit.status !== 'active') {
      throw new ConvexError('Visit purpose can only be changed while the visit is active.');
    }

    if (!visit.visitPurpose || !isVisitPurpose(visit.visitPurpose)) {
      throw new ConvexError(
        'Cannot change purpose on a legacy site visit that has no initial visit purpose recorded.'
      );
    }

    const issue = await ctx.db.get(visit.issueId);
    if (!issue) {
      throw new ConvexError('Associated issue not found.');
    }

    if (!issue.assignedFieldOfficer || issue.assignedFieldOfficer !== officer.userId) {
      throw new ConvexError('Unauthorized: this issue is no longer assigned to you.');
    }

    if (!isIssueEligibleForSiteVisit(issue.status)) {
      throw new ConvexError(
        `Visit purpose cannot be changed while the issue status is "${issue.status}".`
      );
    }

    const transition = canTransitionVisitPurpose({
      currentPurpose: visit.visitPurpose,
      newPurpose: args.newPurpose,
      issue,
    });
    if (!transition.allowed) {
      throw new ConvexError(transition.reason ?? 'Invalid visit purpose transition.');
    }

    const cleanReason = args.reason.trim();
    if (cleanReason.length < SITE_VISIT_POLICY.MIN_PURPOSE_CHANGE_REASON_LENGTH) {
      throw new ConvexError(
        `Please enter a clear reason for changing visit purpose (at least ${SITE_VISIT_POLICY.MIN_PURPOSE_CHANGE_REASON_LENGTH} characters).`
      );
    }
    if (cleanReason.length > SITE_VISIT_POLICY.MAX_PURPOSE_CHANGE_REASON_LENGTH) {
      throw new ConvexError(
        `Purpose change reason must be ${SITE_VISIT_POLICY.MAX_PURPOSE_CHANGE_REASON_LENGTH} characters or less.`
      );
    }

    const cleanNewCustomPurpose = validateCustomPurposeText(args.newPurpose, args.newCustomPurpose);
    const existingHistory = Array.isArray(visit.purposeHistory) ? visit.purposeHistory : [];

    if (existingHistory.length >= SITE_VISIT_POLICY.MAX_PURPOSE_HISTORY_ENTRIES) {
      throw new ConvexError(
        `Maximum of ${SITE_VISIT_POLICY.MAX_PURPOSE_HISTORY_ENTRIES} purpose changes reached for a single site visit.`
      );
    }

    const now = Date.now();
    const historyEntry = {
      previousPurpose: visit.visitPurpose,
      newPurpose: args.newPurpose,
      reason: cleanReason,
      changedAt: now,
      previousCustomPurpose: visit.visitPurpose === 'other' ? visit.customPurpose : undefined,
      newCustomPurpose: cleanNewCustomPurpose,
    };

    const nextHistory = [...existingHistory, historyEntry];

    // Purpose transition NEVER clears or bypasses exceptionReviewStatus / verificationStatus
    // and NEVER alters checkInTime or initialVisitPurpose.
    await ctx.db.patch(visit._id, {
      visitPurpose: args.newPurpose,
      customPurpose: cleanNewCustomPurpose,
      purposeHistory: nextHistory,
      updatedAt: now,
    });

    const officerName = user.fullName || officer.fullName || 'Field Officer';
    const prevLabel = getVisitPurposeLabel(visit.visitPurpose, visit.customPurpose);
    const nextLabel = getVisitPurposeLabel(args.newPurpose, cleanNewCustomPurpose);

    await ctx.db.insert('issueUpdates', {
      issueId: issue._id,
      status: issue.status,
      comment: `Field Officer ${officerName} changed site visit purpose from "${prevLabel}" to "${nextLabel}".\nReason: ${cleanReason}`,
      updatedBy: officer.userId,
      role: 'field_officer',
      attachments: [],
      scope: 'officer',
      createdAt: now,
    });

    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: officer.userId,
      performerRole: 'field_officer',
      action: 'site_visit_purpose_changed',
      actionCategory: 'verification',
      oldValue: {
        visitId: String(visit._id),
        visitPurpose: visit.visitPurpose,
        customPurpose: visit.customPurpose ?? null,
      },
      newValue: {
        visitId: String(visit._id),
        visitPurpose: args.newPurpose,
        customPurpose: cleanNewCustomPurpose ?? null,
        historyCount: nextHistory.length,
      },
      reason: cleanReason,
      description: `Field Officer ${officerName} changed visit purpose on issue ${issue.issueCode} from ${prevLabel} to ${nextLabel}.`,
    });

    const updatedVisit = await ctx.db.get(visit._id);

    return {
      visitId: visit._id,
      visit: updatedVisit,
      previousPurpose: visit.visitPurpose,
      newPurpose: args.newPurpose,
      purposeHistory: nextHistory,
    };
  },
});

export const checkOutFromIssue = mutation({
  args: {
    userId: v.id('users'),
    visitId: v.id('fieldVisits'),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    accuracy: v.optional(v.number()),
    sampledAt: v.optional(v.number()),
    isMocked: v.optional(v.boolean()),
    bypassGpsReason: v.optional(v.string()),
    visitOutcome: v.optional(siteVisitOutcomeValidator),
    checkOutNotes: v.optional(v.string()),
  },

  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const visit = await ctx.db.get(args.visitId);

    if (!visit) {
      throw new ConvexError('Site visit record not found.');
    }

    if (visit.fieldOfficerId !== officer._id) {
      throw new ConvexError('Unauthorized: you can only check out of your own site visit.');
    }

    if (visit.status !== 'active') {
      throw new ConvexError('This site visit has already been completed or cancelled.');
    }

    const issue = await ctx.db.get(visit.issueId);
    if (!issue) {
      throw new ConvexError('Associated issue not found.');
    }

    if (!issue.assignedFieldOfficer || issue.assignedFieldOfficer !== officer.userId) {
      throw new ConvexError('Unauthorized: this issue is no longer assigned to you.');
    }

    const normalizedCheckOut = normalizeCheckOutDetails({
      visit,
      visitOutcome: args.visitOutcome,
      checkOutNotes: args.checkOutNotes,
    });

    if (normalizedCheckOut.visitOutcome === 'work_completed') {
      const checklistCompliance = await resolveIssueChecklistComplianceForVisits(
        ctx,
        issue,
        normalizedCheckOut.visitOutcome
      );
      if (!checklistCompliance.canCompleteWorkCheckout) {
        throw new ConvexError(
          checklistCompliance.blockingReasons[0] ||
            'All mandatory Work Checklist tasks and required evidence must be completed before checking out with Work Completed.'
        );
      }
    }

    const now = Date.now();
    const issueCoords = parseCoordinates(issue.latitude, issue.longitude);
    const hasClientGps =
      typeof args.latitude === 'number' &&
      typeof args.longitude === 'number' &&
      typeof args.accuracy === 'number';

    let checkOutLatitude = 0;
    let checkOutLongitude = 0;
    let checkOutAccuracy = -1;
    let checkOutDistance = -1;
    let verificationStatus: 'verified' | 'requires_review' = visit.verificationStatus;
    let updatedExceptionReason = visit.exceptionReason;
    let isExceptionVisit = visit.isExceptionVisit === true;
    let departureNeedsReview = false;
    const departureExceptionReasons: string[] = [];
    const isMocked = args.isMocked === true;

    if (args.bypassGpsReason && args.bypassGpsReason.trim().length > 0) {
      const cleanBypass = args.bypassGpsReason
        .trim()
        .slice(0, SITE_VISIT_POLICY.MAX_EXCEPTION_TEXT_LENGTH);
      if (cleanBypass.length < SITE_VISIT_POLICY.MIN_EXCEPTION_REASON_LENGTH) {
        throw new ConvexError(
          'Please provide a clear reason to check out without GPS verification.'
        );
      }

      if (
        hasClientGps &&
        isValidCoordinates({ latitude: args.latitude!, longitude: args.longitude! })
      ) {
        checkOutLatitude = args.latitude!;
        checkOutLongitude = args.longitude!;
        if (
          typeof args.accuracy === 'number' &&
          Number.isFinite(args.accuracy) &&
          args.accuracy >= 0
        ) {
          checkOutAccuracy = Math.round(args.accuracy * 100) / 100;
        }
        if (issueCoords && isValidCoordinates(issueCoords)) {
          checkOutDistance = roundDistanceMeters(
            calculateStraightLineDistanceMeters(
              { latitude: checkOutLatitude, longitude: checkOutLongitude },
              issueCoords
            )
          );
        }
      }

      verificationStatus = 'requires_review';
      isExceptionVisit = true;
      departureNeedsReview = true;
      const bypassMsg = `Check-out without verified GPS: ${cleanBypass}`;
      departureExceptionReasons.push(bypassMsg);
      updatedExceptionReason = appendReasonText(updatedExceptionReason, bypassMsg);
    } else {
      if (!hasClientGps) {
        throw new ConvexError('Current GPS location is required to check out.');
      }

      const gpsValidation = validateGpsReading(
        {
          latitude: args.latitude!,
          longitude: args.longitude!,
          accuracy: args.accuracy!,
          sampledAt: args.sampledAt,
          isMocked,
        },
        now
      );

      if (!gpsValidation.valid) {
        throw new ConvexError(gpsValidation.message);
      }

      checkOutLatitude = gpsValidation.coordinates.latitude;
      checkOutLongitude = gpsValidation.coordinates.longitude;
      checkOutAccuracy = gpsValidation.accuracy;

      if (issueCoords && isValidCoordinates(issueCoords)) {
        checkOutDistance = roundDistanceMeters(
          calculateStraightLineDistanceMeters(gpsValidation.coordinates, issueCoords)
        );
      } else {
        verificationStatus = 'requires_review';
        departureNeedsReview = true;
        const missingCoordsMsg = 'Issue coordinates unavailable during check-out verification.';
        departureExceptionReasons.push(missingCoordsMsg);
        updatedExceptionReason = appendReasonText(updatedExceptionReason, missingCoordsMsg);
      }

      if (checkOutDistance >= 0 && checkOutDistance > SITE_VISIT_CONFIG.CHECK_OUT_RADIUS_METRES) {
        verificationStatus = 'requires_review';
        departureNeedsReview = true;
        const outRadiusMsg = `Check-out recorded ${formatDistance(checkOutDistance)} from site (outside ${SITE_VISIT_CONFIG.CHECK_OUT_RADIUS_METRES} m radius).`;
        departureExceptionReasons.push(outRadiusMsg);
        updatedExceptionReason = appendReasonText(updatedExceptionReason, outRadiusMsg);
      }

      if (isMocked) {
        verificationStatus = 'requires_review';
        departureNeedsReview = true;
        const mockedMsg = 'Mock/simulated GPS location indicator detected during check-out.';
        departureExceptionReasons.push(mockedMsg);
        updatedExceptionReason = appendReasonText(updatedExceptionReason, mockedMsg);
      }
    }

    const duration = Math.max(0, now - visit.checkInTime);
    const nextCheckOutExceptionReview = departureNeedsReview
      ? {
          status: 'pending' as const,
          reason: departureExceptionReasons.join('; '),
          requestedAt: now,
        }
      : visit.checkOutExceptionReview;

    // Preserve any existing arrival review (whether pending, approved, or rejected).
    // Valid GPS check-out must NEVER reopen an already approved arrival exception or fabricate departure review.
    const nextEffective = resolveEffectiveVisitVerification({
      ...visit,
      status: 'completed',
      verificationStatus,
      isExceptionVisit,
      isMockedCheckOut: isMocked ? true : visit.isMockedCheckOut,
      checkOutDistance,
      exceptionReason: updatedExceptionReason,
      checkInExceptionReview: visit.checkInExceptionReview,
      checkOutExceptionReview: nextCheckOutExceptionReview,
    });
    const nextExceptionReviewStatus =
      nextEffective.aggregateReviewStatus ?? visit.exceptionReviewStatus;

    await ctx.db.patch(visit._id, {
      checkOutTime: now,
      checkOutLatitude,
      checkOutLongitude,
      checkOutAccuracy,
      checkOutDistance,
      duration,
      visitOutcome: normalizedCheckOut.visitOutcome ?? visit.visitOutcome,
      checkOutNotes: normalizedCheckOut.checkOutNotes ?? visit.checkOutNotes,
      status: 'completed',
      verificationStatus,
      exceptionReason: updatedExceptionReason,
      exceptionReviewStatus: nextExceptionReviewStatus,
      checkOutExceptionReview: nextCheckOutExceptionReview,
      isExceptionVisit,
      isMockedCheckOut: isMocked ? true : visit.isMockedCheckOut,
      updatedAt: now,
    });

    const officerName = user.fullName || officer.fullName || 'Field Officer';
    const distanceNote =
      checkOutDistance >= 0
        ? `${formatDistance(checkOutDistance)} from reported pin`
        : 'distance N/A';
    const purposeNote = visit.visitPurpose
      ? ` Purpose: ${getVisitPurposeLabel(visit.visitPurpose, visit.customPurpose)}.`
      : '';
    const outcomeNote = normalizedCheckOut.visitOutcome
      ? ` Outcome: ${getVisitOutcomeLabel(normalizedCheckOut.visitOutcome)}.`
      : '';
    const summaryNote = normalizedCheckOut.checkOutNotes
      ? `\nSummary: ${normalizedCheckOut.checkOutNotes}`
      : '';

    await ctx.db.insert('issueUpdates', {
      issueId: visit.issueId,
      status: issue.status,
      comment: `Field Officer ${officerName} checked out from site (Duration: ${formatVisitDuration(
        duration
      )}, ${distanceNote}).${purposeNote}${outcomeNote}${
        verificationStatus === 'requires_review'
          ? ' Marked as Requires Review for Unit Officer inspection.'
          : ''
      }${summaryNote}`,
      updatedBy: officer.userId,
      role: 'field_officer',
      attachments: [],
      scope: 'officer',
      createdAt: now,
    });

    if (departureNeedsReview && issue.assignedUnitOfficer) {
      await ctx.db.insert('notifications', {
        userId: issue.assignedUnitOfficer,
        issueId: visit.issueId,
        title: `Check-Out Review Required (${issue.issueCode})`,
        message: `Field Officer ${officerName} checked out with a location variance/exception on "${issue.title}" and requires Unit Officer approval before final submission.`,
        type: 'site_visit_exception',
        read: false,
        createdAt: now,
      });
    }

    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: officer.userId,
      performerRole: 'field_officer',
      action: 'site_visit_checked_out',
      actionCategory: 'verification',
      oldValue: {
        visitId: String(visit._id),
        status: visit.status,
        visitPurpose: visit.visitPurpose ?? null,
      },
      newValue: {
        visitId: String(visit._id),
        status: 'completed',
        duration,
        checkOutDistance,
        verificationStatus,
        exceptionReviewStatus: nextExceptionReviewStatus ?? null,
        visitPurpose: visit.visitPurpose ?? null,
        visitOutcome: normalizedCheckOut.visitOutcome ?? null,
      },
      reason: updatedExceptionReason,
      description: `Field Officer ${officerName} checked out of issue ${issue.issueCode} (${formatVisitDuration(
        duration
      )}, ${verificationStatus}${
        normalizedCheckOut.visitOutcome
          ? `, ${getVisitOutcomeLabel(normalizedCheckOut.visitOutcome)}`
          : ''
      }).`,
    });

    const updatedVisit = await ctx.db.get(visit._id);

    return {
      visitId: visit._id,
      visit: updatedVisit,
      duration,
      checkOutDistance,
      verificationStatus,
      exceptionReviewStatus: nextExceptionReviewStatus ?? null,
    };
  },
});

export const requestLocationException = mutation({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
    reason: v.string(),
    details: v.optional(v.string()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    accuracy: v.optional(v.number()),
    sampledAt: v.optional(v.number()),
    isMocked: v.optional(v.boolean()),
    visitPurpose: v.optional(siteVisitPurposeValidator),
    customPurpose: v.optional(v.string()),
    checkInNotes: v.optional(v.string()),
  },

  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const issue = await ctx.db.get(args.issueId);

    if (!issue) {
      throw new ConvexError('Issue not found.');
    }

    if (!issue.assignedFieldOfficer || issue.assignedFieldOfficer !== officer.userId) {
      throw new ConvexError('Unauthorized: this issue is not assigned to you.');
    }

    if (!isIssueEligibleForSiteVisit(issue.status)) {
      throw new ConvexError(
        `Location exception cannot be logged while the issue status is "${issue.status}".`
      );
    }

    const baseReason = args.reason.trim();
    const extraDetails = args.details?.trim() ?? '';
    const combinedReason = (extraDetails ? `${baseReason}: ${extraDetails}` : baseReason).slice(
      0,
      SITE_VISIT_POLICY.MAX_EXCEPTION_TEXT_LENGTH
    );

    if (baseReason.length < SITE_VISIT_POLICY.MIN_EXCEPTION_REASON_LENGTH) {
      throw new ConvexError('Please select or enter a valid location exception reason.');
    }

    const normalizedPurpose = normalizeCheckInPurposeArgs({
      issue,
      visitPurpose: args.visitPurpose,
      customPurpose: args.customPurpose,
      checkInNotes: args.checkInNotes,
    });

    const now = Date.now();
    await checkRateLimitCooldown(ctx, officer._id, now);
    await ensureNoConflictingActiveVisit(ctx, officer._id, args.issueId);

    let checkInLatitude = 0;
    let checkInLongitude = 0;
    let checkInAccuracy = -1;
    let checkInDistance = -1;

    const issueCoords = parseCoordinates(issue.latitude, issue.longitude);
    const hasCoords =
      typeof args.latitude === 'number' &&
      typeof args.longitude === 'number' &&
      isValidCoordinates({ latitude: args.latitude, longitude: args.longitude });

    if (hasCoords) {
      const coords: Coordinates = {
        latitude: args.latitude!,
        longitude: args.longitude!,
      };
      checkInLatitude = coords.latitude;
      checkInLongitude = coords.longitude;
      if (
        typeof args.accuracy === 'number' &&
        Number.isFinite(args.accuracy) &&
        args.accuracy >= 0
      ) {
        checkInAccuracy = Math.round(args.accuracy * 100) / 100;
      }
      if (issueCoords && isValidCoordinates(issueCoords)) {
        checkInDistance = roundDistanceMeters(
          calculateStraightLineDistanceMeters(coords, issueCoords)
        );
      }
    }

    const finalExceptionReason =
      args.isMocked === true
        ? appendReasonText(combinedReason, 'Simulated GPS indicator detected')
        : combinedReason;

    const currentWorkCycle = resolveIssueWorkCycle(issue);
    if (typeof issue.workCycle !== 'number') {
      await ctx.db.patch(issue._id, { workCycle: currentWorkCycle });
    }

    // Exception-based visits MUST ALWAYS remain Requires Review and require explicit approval
    // (`exceptionReviewStatus: 'pending'`) before satisfying enforcement.
    const visitId = await ctx.db.insert('fieldVisits', {
      issueId: args.issueId,
      fieldOfficerId: officer._id,
      fieldOfficerUserId: officer.userId,
      checkInTime: now,
      checkInLatitude,
      checkInLongitude,
      checkInAccuracy,
      checkInDistance,
      initialVisitPurpose: normalizedPurpose.visitPurpose,
      visitPurpose: normalizedPurpose.visitPurpose,
      customPurpose: normalizedPurpose.customPurpose,
      checkInNotes: normalizedPurpose.checkInNotes,
      purposeHistory: normalizedPurpose.visitPurpose ? [] : undefined,
      workCycle: currentWorkCycle,
      status: 'active',
      verificationStatus: 'requires_review',
      exceptionReviewStatus: 'pending',
      checkInExceptionReview: {
        status: 'pending',
        reason: finalExceptionReason,
        requestedAt: now,
      },
      exceptionReason: finalExceptionReason,
      isExceptionVisit: true,
      isMockedCheckIn: args.isMocked === true ? true : undefined,
      createdAt: now,
      updatedAt: now,
    });

    const officerName = user.fullName || officer.fullName || 'Field Officer';
    const purposeLine = normalizedPurpose.visitPurpose
      ? `\nPurpose: ${getVisitPurposeLabel(normalizedPurpose.visitPurpose, normalizedPurpose.customPurpose)}`
      : '';
    const notesLine = normalizedPurpose.checkInNotes
      ? `\nNotes: ${normalizedPurpose.checkInNotes}`
      : '';

    await ctx.db.insert('issueUpdates', {
      issueId: args.issueId,
      status: issue.status,
      comment: `Field Officer ${officerName} requested a site location exception (Pending Approval).${purposeLine}\nReason: ${finalExceptionReason}${notesLine}`,
      updatedBy: officer.userId,
      role: 'field_officer',
      attachments: [],
      scope: 'officer',
      createdAt: now,
    });

    if (issue.assignedUnitOfficer) {
      await ctx.db.insert('notifications', {
        userId: issue.assignedUnitOfficer,
        issueId: args.issueId,
        title: `Site Visit Exception Pending Approval (${issue.issueCode})`,
        message: `Field Officer ${officerName} requested a location exception on "${issue.title}": ${finalExceptionReason}`,
        type: 'site_visit_exception',
        read: false,
        createdAt: now,
      });
    }

    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: officer.userId,
      performerRole: 'field_officer',
      action: 'site_visit_exception_logged',
      actionCategory: 'verification',
      newValue: {
        visitId: String(visitId),
        verificationStatus: 'requires_review',
        exceptionReviewStatus: 'pending',
        workCycle: currentWorkCycle,
        checkInDistance,
        visitPurpose: normalizedPurpose.visitPurpose ?? null,
        customPurpose: normalizedPurpose.customPurpose ?? null,
      },
      reason: finalExceptionReason,
      description: `Location exception visit logged on issue ${issue.issueCode}: ${finalExceptionReason}`,
    });

    const createdVisit = await ctx.db.get(visitId);

    return {
      visitId,
      visit: createdVisit,
      distanceMeters: checkInDistance,
      verificationStatus: 'requires_review' as const,
      exceptionReviewStatus: 'pending' as const,
    };
  },
});

export const reviewVisitException = mutation({
  args: {
    userId: v.id('users'),
    visitId: v.id('fieldVisits'),
    decision: v.union(v.literal('approved'), v.literal('rejected')),
    targetEvent: v.optional(v.union(v.literal('check_in'), v.literal('check_out'))),
    notes: v.optional(v.string()),
  },

  handler: async (ctx, args) => {
    const visit = await ctx.db.get(args.visitId);
    if (!visit) {
      throw new ConvexError('Site visit record not found.');
    }

    if (visit.status === 'cancelled') {
      throw new ConvexError('Cancelled site visits cannot be exception-reviewed.');
    }

    const effective = resolveEffectiveVisitVerification(visit);
    if (!effective.requiresExceptionReview) {
      throw new ConvexError('This site visit does not require location exception review.');
    }

    const issue = await ctx.db.get(visit.issueId);
    if (!issue) {
      throw new ConvexError('Associated issue not found.');
    }

    const user = await resolveAuthenticatedUser(ctx, args.userId);
    let reviewerRole: 'unit_officer' | 'city_admin' | 'admin';

    if (user.role === 'unit_officer') {
      const { officer } = await resolveApprovedUnitOfficer(ctx, args.userId);
      if (!isUnitOfficerInJurisdiction(officer, issue)) {
        throw new ConvexError('Unauthorized: issue is outside your assigned jurisdiction.');
      }
      reviewerRole = 'unit_officer';
    } else if (user.role === 'city_admin') {
      const cityAdmin = await ctx.db
        .query('cityAdmins')
        .withIndex('by_user', (q: any) => q.eq('userId', user._id))
        .unique();
      const sameCity =
        cityAdmin &&
        typeof cityAdmin.city === 'string' &&
        typeof issue.city === 'string' &&
        cityAdmin.city.trim().toLowerCase() === issue.city.trim().toLowerCase();
      if (!sameCity) {
        throw new ConvexError('Unauthorized: issue is outside your assigned city.');
      }
      reviewerRole = 'city_admin';
    } else if (user.role === 'admin') {
      reviewerRole = 'admin';
    } else {
      throw new ConvexError(
        'Unauthorized: only Unit Officers or administrators may review exceptions.'
      );
    }

    const cleanNotes = (args.notes ?? '').trim();
    if (
      args.decision === 'rejected' &&
      cleanNotes.length < SITE_VISIT_POLICY.MIN_EXCEPTION_REJECTION_REASON_LENGTH
    ) {
      throw new ConvexError(
        `Please enter a clear rejection reason (at least ${SITE_VISIT_POLICY.MIN_EXCEPTION_REJECTION_REASON_LENGTH} characters).`
      );
    }
    if (cleanNotes.length > SITE_VISIT_POLICY.MAX_EXCEPTION_REVIEW_NOTES_LENGTH) {
      throw new ConvexError(
        `Review notes must be ${SITE_VISIT_POLICY.MAX_EXCEPTION_REVIEW_NOTES_LENGTH} characters or less.`
      );
    }

    // Identify the exact verification event being reviewed (arrival vs departure).
    let targetPhase: 'check_in' | 'check_out';
    if (args.targetEvent) {
      if (args.targetEvent === 'check_in' && !effective.hasCheckInException) {
        throw new ConvexError(
          'This site visit does not have a check-in location exception to review.'
        );
      }
      if (args.targetEvent === 'check_out' && !effective.hasCheckOutException) {
        throw new ConvexError(
          'This site visit does not have a check-out location exception to review.'
        );
      }
      targetPhase = args.targetEvent;
    } else if (effective.checkInStatus === 'pending' && effective.checkOutStatus === 'pending') {
      throw new ConvexError(
        'Both check-in and check-out location exceptions are pending review. Specify targetEvent ("check_in" or "check_out").'
      );
    } else if (effective.checkInStatus === 'pending') {
      targetPhase = 'check_in';
    } else if (effective.checkOutStatus === 'pending') {
      targetPhase = 'check_out';
    } else if (effective.checkOutStatus === 'rejected') {
      targetPhase = 'check_out';
    } else if (effective.checkInStatus === 'rejected') {
      targetPhase = 'check_in';
    } else if (effective.hasAmbiguousLegacyReview) {
      targetPhase = effective.hasCheckOutException ? 'check_out' : 'check_in';
    } else {
      throw new ConvexError(
        'All location exceptions for this site visit have already been approved.'
      );
    }

    const currentPhaseStatus =
      targetPhase === 'check_in' ? effective.checkInStatus : effective.checkOutStatus;

    if (currentPhaseStatus === 'approved') {
      const eventLabel = targetPhase === 'check_in' ? 'check-in' : 'check-out';
      if (args.decision === 'approved') {
        throw new ConvexError(`The ${eventLabel} location exception has already been approved.`);
      }
      throw new ConvexError(
        `An already approved ${eventLabel} location exception cannot be overwritten.`
      );
    }

    const now = Date.now();
    const existingHistory = Array.isArray(visit.exceptionReviewHistory)
      ? visit.exceptionReviewHistory
      : [];

    const historyEntry = {
      decision: args.decision,
      reviewedBy: user._id,
      reviewerRole,
      reviewedAt: now,
      notes: cleanNotes || undefined,
      phase: targetPhase,
    };

    const existingCheckInReview =
      visit.checkInExceptionReview ??
      (effective.hasCheckInException
        ? {
            status: (effective.checkInStatus ?? 'pending') as 'pending' | 'approved' | 'rejected',
            reason: effective.checkInReason ?? undefined,
            requestedAt: visit.checkInTime,
          }
        : undefined);

    const existingCheckOutReview =
      visit.checkOutExceptionReview ??
      (effective.hasCheckOutException
        ? {
            status: (effective.checkOutStatus ?? 'pending') as 'pending' | 'approved' | 'rejected',
            reason: effective.checkOutReason ?? undefined,
            requestedAt: visit.checkOutTime ?? now,
          }
        : undefined);

    const nextCheckInReview =
      targetPhase === 'check_in'
        ? {
            status: args.decision,
            reason: existingCheckInReview?.reason ?? effective.checkInReason ?? undefined,
            requestedAt: existingCheckInReview?.requestedAt ?? visit.checkInTime,
            reviewedBy: user._id,
            reviewerRole,
            reviewedAt: now,
            reviewNotes: cleanNotes || undefined,
          }
        : existingCheckInReview;

    const nextCheckOutReview =
      targetPhase === 'check_out'
        ? {
            status: args.decision,
            reason: existingCheckOutReview?.reason ?? effective.checkOutReason ?? undefined,
            requestedAt: existingCheckOutReview?.requestedAt ?? visit.checkOutTime ?? now,
            reviewedBy: user._id,
            reviewerRole,
            reviewedAt: now,
            reviewNotes: cleanNotes || undefined,
          }
        : existingCheckOutReview;

    const nextEffective = resolveEffectiveVisitVerification({
      ...visit,
      checkInExceptionReview: nextCheckInReview,
      checkOutExceptionReview: nextCheckOutReview,
      exceptionReviewHistory: [...existingHistory, historyEntry],
    });
    const nextAggregateStatus = nextEffective.aggregateReviewStatus ?? args.decision;

    // IMPORTANT: Approving an exception NEVER changes `verificationStatus` to `'verified'`.
    // The underlying GPS reading stays `requires_review` for permanent truthfulness.
    const patchPayload: Record<string, any> = {
      exceptionReviewStatus: nextAggregateStatus,
      exceptionReviewedBy: user._id,
      exceptionReviewedAt: now,
      exceptionReviewNotes: cleanNotes || undefined,
      exceptionReviewHistory: [...existingHistory, historyEntry],
      updatedAt: now,
    };
    if (nextCheckInReview !== undefined) {
      patchPayload.checkInExceptionReview = nextCheckInReview;
    }
    if (nextCheckOutReview !== undefined) {
      patchPayload.checkOutExceptionReview = nextCheckOutReview;
    }

    await ctx.db.patch(visit._id, patchPayload);

    const reviewerName = user.fullName || 'Reviewer';
    const decisionText = args.decision === 'approved' ? 'Approved' : 'Rejected';
    const eventTitle = targetPhase === 'check_in' ? 'Check-In Exception' : 'Check-Out Exception';

    await ctx.db.insert('issueUpdates', {
      issueId: issue._id,
      status: issue.status,
      comment: `${eventTitle} ${decisionText.toLowerCase()} by ${reviewerName}.${
        cleanNotes ? `\nReview Note: ${cleanNotes}` : ''
      }`,
      updatedBy: user._id,
      role: reviewerRole,
      attachments: [],
      scope: 'officer',
      createdAt: now,
    });

    if (visit.fieldOfficerUserId) {
      await ctx.db.insert('notifications', {
        userId: visit.fieldOfficerUserId,
        issueId: issue._id,
        title: `${eventTitle} ${decisionText} (${issue.issueCode})`,
        message:
          args.decision === 'approved'
            ? `Your ${targetPhase === 'check_in' ? 'check-in' : 'check-out'} location exception on "${issue.title}" was approved by ${reviewerName}.`
            : `Your ${targetPhase === 'check_in' ? 'check-in' : 'check-out'} location exception on "${issue.title}" was rejected by ${reviewerName}: ${cleanNotes}`,
        type: 'site_visit_exception_review',
        read: false,
        createdAt: now,
      });
    }

    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: user._id,
      performerRole: reviewerRole,
      action:
        args.decision === 'approved'
          ? 'site_visit_exception_approved'
          : 'site_visit_exception_rejected',
      actionCategory: 'verification',
      oldValue: {
        visitId: String(visit._id),
        exceptionReviewStatus: effective.aggregateReviewStatus ?? 'pending',
        phaseStatus: currentPhaseStatus ?? 'pending',
        verificationStatus: visit.verificationStatus,
      },
      newValue: {
        visitId: String(visit._id),
        exceptionReviewStatus: nextAggregateStatus,
        phaseStatus: args.decision,
        verificationStatus: visit.verificationStatus,
        phase: targetPhase,
      },
      reason: cleanNotes || undefined,
      description: `${eventTitle} on issue ${issue.issueCode} ${decisionText.toLowerCase()} by ${reviewerName}.`,
    });

    const updatedVisit = await ctx.db.get(visit._id);
    const getUserName = createReviewerNameResolver(ctx);
    const verificationMeta = updatedVisit
      ? await enrichVisitVerificationFields(updatedVisit, getUserName)
      : {};

    return {
      visitId: visit._id,
      visit: updatedVisit ? { ...updatedVisit, ...verificationMeta } : null,
      exceptionReviewStatus: nextAggregateStatus,
      reviewedPhase: targetPhase,
      phaseReviewStatus: args.decision,
      reviewedAt: now,
    };
  },
});

export const cancelActiveVisit = mutation({
  args: {
    userId: v.id('users'),
    visitId: v.id('fieldVisits'),
    reason: v.string(),
  },

  handler: async (ctx, args) => {
    const cleanReason = args.reason.trim().slice(0, SITE_VISIT_POLICY.MAX_EXCEPTION_TEXT_LENGTH);
    if (cleanReason.length < SITE_VISIT_POLICY.MIN_CANCELLATION_REASON_LENGTH) {
      throw new ConvexError('Please provide a clear cancellation reason (at least 5 characters).');
    }

    const visit = await ctx.db.get(args.visitId);
    if (!visit) {
      throw new ConvexError('Site visit record not found.');
    }

    if (visit.status !== 'active') {
      throw new ConvexError('Only an active site visit can be cancelled.');
    }

    const issue = await ctx.db.get(visit.issueId);
    if (!issue) {
      throw new ConvexError('Associated issue not found.');
    }

    const user = await resolveAuthenticatedUser(ctx, args.userId);
    let actorRole: VisitSystemPerformerRole = 'field_officer';

    if (user.role === 'field_officer') {
      const { officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
      if (visit.fieldOfficerId !== officer._id) {
        throw new ConvexError('Unauthorized: you cannot cancel another officer’s site visit.');
      }
      actorRole = 'field_officer';
    } else if (user.role === 'unit_officer') {
      const { officer } = await resolveApprovedUnitOfficer(ctx, args.userId);
      if (!isUnitOfficerInJurisdiction(officer, issue)) {
        throw new ConvexError('Unauthorized: issue is outside your jurisdiction.');
      }
      actorRole = 'unit_officer';
    } else if (user.role === 'city_admin' || user.role === 'admin') {
      if (user.role === 'city_admin') {
        const cityAdmin = await ctx.db
          .query('cityAdmins')
          .withIndex('by_user', (q: any) => q.eq('userId', user._id))
          .unique();
        if (
          !cityAdmin ||
          String(cityAdmin.city ?? '')
            .trim()
            .toLowerCase() !==
            String(issue.city ?? '')
              .trim()
              .toLowerCase()
        ) {
          throw new ConvexError('Unauthorized: issue is outside your assigned city.');
        }
      }
      actorRole = user.role;
    } else {
      throw new ConvexError('Unauthorized: you cannot cancel site visits.');
    }

    const now = Date.now();
    // Preserve initialVisitPurpose, visitPurpose, customPurpose, and purposeHistory without setting an outcome.
    await ctx.db.patch(visit._id, {
      status: 'cancelled',
      cancellationReason: cleanReason,
      cancelledByUserId: user._id,
      cancelledByRole: actorRole,
      updatedAt: now,
    });

    const actorName = user.fullName || 'Officer';
    const purposeNote = visit.visitPurpose
      ? `\nPurpose at cancellation: ${getVisitPurposeLabel(visit.visitPurpose, visit.customPurpose)}`
      : '';

    await ctx.db.insert('issueUpdates', {
      issueId: issue._id,
      status: issue.status,
      comment: `Active site visit cancelled by ${actorName}.${purposeNote}\nReason: ${cleanReason}`,
      updatedBy: user._id,
      role: actorRole === 'system' ? 'admin' : actorRole,
      attachments: [],
      scope: 'officer',
      createdAt: now,
    });

    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: user._id,
      performerRole: actorRole,
      action: 'site_visit_cancelled',
      actionCategory: 'issue',
      oldValue: {
        visitId: String(visit._id),
        status: visit.status,
        visitPurpose: visit.visitPurpose ?? null,
      },
      newValue: {
        visitId: String(visit._id),
        status: 'cancelled',
      },
      reason: cleanReason,
      description: `Site visit cancelled on issue ${issue.issueCode} by ${actorName}.`,
    });

    const updatedVisit = await ctx.db.get(visit._id);
    return {
      visitId: visit._id,
      visit: updatedVisit,
    };
  },
});

async function resolveIssueChecklistComplianceForVisits(
  ctx: any,
  issue: any,
  visitOutcome?: string | null
) {
  const workCycle = resolveIssueWorkCycle(issue);
  const cycleChecklists = await ctx.db
    .query('issueChecklists')
    .withIndex('by_issue_cycle', (q: any) => q.eq('issueId', issue._id).eq('workCycle', workCycle))
    .collect();
  const nonSuperseded = cycleChecklists
    .filter((c: any) => c.status !== 'superseded')
    .sort((a: any, b: any) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  const checklist =
    nonSuperseded.find((c: any) => c.status !== 'draft') ?? nonSuperseded[0] ?? null;

  return evaluateChecklistCompliance({
    issue: {
      status: issue.status,
      workCycle,
      assignedFieldOfficer: issue.assignedFieldOfficer
        ? String(issue.assignedFieldOfficer)
        : null,
      workChecklistPolicyApplied: issue.workChecklistPolicyApplied ?? false,
      beforePhotos: Array.isArray(issue.beforePhotos) ? issue.beforePhotos.map(String) : [],
      afterPhotos: Array.isArray(issue.afterPhotos) ? issue.afterPhotos.map(String) : [],
    },
    checklist: checklist
      ? {
          _id: String(checklist._id),
          status: checklist.status,
          workCycle: checklist.workCycle,
          items: checklist.items ?? [],
        }
      : null,
    context: 'checkout',
    visitOutcome,
  });
}

export const getIssueVisitCompliance = query({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
  },

  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) {
      throw new ConvexError('Issue not found.');
    }

    const viewer = await resolveIssueVisitViewer(ctx, args.userId, issue);
    const checklistCompliance = await resolveIssueChecklistComplianceForVisits(ctx, issue, null);
    const compliance = await evaluateIssueVisitCompliance(ctx, {
      issue,
      officerUserId:
        viewer.role === 'field_officer'
          ? viewer.user._id
          : (issue.assignedFieldOfficer ?? undefined),
      officerProfileId: viewer.fieldOfficer?._id,
    });

    const workSummaryVisit =
      compliance.qualifyingCompletedVisit ?? compliance.latestCompletedWorkVisit;
    const latestCycleVisit = compliance.latestRelevantVisit;
    const activeEffective = compliance.activeVisit
      ? resolveEffectiveVisitVerification(compliance.activeVisit)
      : null;

    let cycleLocationVerificationLabel = 'Not Recorded';
    if (workSummaryVisit) {
      cycleLocationVerificationLabel = getVisitLocationVerificationBadgeLabel(workSummaryVisit);
    } else if (compliance.activeVisit) {
      cycleLocationVerificationLabel = getVisitLocationVerificationBadgeLabel(
        compliance.activeVisit
      );
    } else if (latestCycleVisit) {
      cycleLocationVerificationLabel = getVisitLocationVerificationBadgeLabel(latestCycleVisit);
    }

    return {
      issueId: args.issueId,
      workCycle: compliance.workCycle,
      policy: {
        enforceCheckInForWork: compliance.enforceCheckInForWork,
        enforceCheckInForEvidenceUpload: compliance.enforceCheckInForEvidenceUpload,
        enforceCheckOutForSubmission: compliance.enforceCheckOutForSubmission,
      },
      canStartWork: compliance.canStartWork && checklistCompliance.canStartWork,
      canUploadEvidence: compliance.canUploadEvidence && checklistCompliance.canUploadEvidence,
      canSubmitResolution: compliance.canSubmitResolution && checklistCompliance.canSubmitResolution,
      checklistCompliance,
      requiresCheckIn: compliance.requiresCheckIn,
      requiresCheckOut: compliance.requiresCheckOut,
      requiresPurposeChange: compliance.requiresPurposeChange,
      requiresExceptionApproval: compliance.requiresExceptionApproval,
      hasConflictingActiveVisit: compliance.hasConflictingActiveVisit,
      reasonCode: compliance.reasonCode,
      message: compliance.message,
      actions: compliance.actions,
      summary: {
        hasActiveVisit: compliance.hasActiveVisit,
        activeVisitId: compliance.activeVisit?._id ?? null,
        activeVisitPurpose: compliance.activeVisit?.visitPurpose ?? null,
        activeVisitCustomPurpose: compliance.activeVisit?.customPurpose ?? null,
        activeVisitIsException: activeEffective?.requiresExceptionReview ?? false,
        activeVisitExceptionReviewStatus: activeEffective?.aggregateReviewStatus ?? null,
        activeVisitLocationLabel: activeEffective?.badgeLabel ?? null,
        preliminaryVisitCount: compliance.preliminaryVisitCount,
        eligibleWorkVisitCount: compliance.eligibleWorkVisitCount,
        hasEligibleWorkVisit: compliance.hasEligibleWorkVisit,
        hasEligibleWorkVisitRecorded: compliance.hasEligibleWorkVisitRecorded,
        hasEligibleWorkVisitCheckedOut: compliance.hasEligibleWorkVisitCheckedOut,
        hasCompletedWorkVisit: compliance.hasCompletedWorkVisit,
        hasWorkCompletedOutcome: compliance.hasWorkCompletedOutcome,
        isLocationVerificationSatisfied: compliance.isLocationVerificationSatisfied,
        hasPendingExceptionReview: compliance.hasPendingExceptionReview,
        hasRejectedExceptionReview: compliance.hasRejectedExceptionReview,
        operationalStatus: compliance.operationalStatus,
        operationalStatusLabel: compliance.operationalStatusLabel,
        operationalStatusDescription: compliance.operationalStatusDescription,
        qualifyingVisitId: compliance.qualifyingCompletedVisit?._id ?? null,
        qualifyingVisitPurpose: workSummaryVisit?.visitPurpose ?? null,
        qualifyingVisitCustomPurpose: workSummaryVisit?.customPurpose ?? null,
        qualifyingVisitOutcome: workSummaryVisit?.visitOutcome ?? null,
        qualifyingCheckInTime: workSummaryVisit?.checkInTime ?? null,
        qualifyingCheckOutTime: workSummaryVisit?.checkOutTime ?? null,
        latestVisitPurpose: latestCycleVisit?.visitPurpose ?? null,
        latestVisitCustomPurpose: latestCycleVisit?.customPurpose ?? null,
        latestVisitOutcome: latestCycleVisit?.visitOutcome ?? null,
        latestVisitCheckInTime: latestCycleVisit?.checkInTime ?? null,
        latestVisitCheckOutTime: latestCycleVisit?.checkOutTime ?? null,
        locationVerificationLabel: cycleLocationVerificationLabel,
        exceptionReviewStatus:
          (workSummaryVisit ?? latestCycleVisit)
            ? resolveEffectiveVisitVerification(workSummaryVisit ?? latestCycleVisit)
                .aggregateReviewStatus
            : null,
        relevantVisitCount: compliance.relevantVisitCount,
        completedCycleVisitCount: compliance.completedCycleVisitCount,
        cycleWorkDurationMs: compliance.cycleWorkDurationMs,
        totalCycleDurationMs: compliance.totalCycleDurationMs,
        conflictingActiveVisit: compliance.conflictingActiveVisit
          ? {
              _id: compliance.conflictingActiveVisit._id,
              issueId: compliance.conflictingActiveVisit.issueId,
              issueSummary: compliance.conflictingIssueSummary,
            }
          : null,
      },
    };
  },
});

export const getActiveVisit = query({
  args: {
    userId: v.id('users'),
  },

  handler: async (ctx, args) => {
    const { officer } = await resolveApprovedFieldOfficer(ctx, args.userId);

    const activeVisit = await ctx.db
      .query('fieldVisits')
      .withIndex('by_officer_status', (q: any) =>
        q.eq('fieldOfficerId', officer._id).eq('status', 'active')
      )
      .first();

    if (!activeVisit) return null;

    const issue = await ctx.db.get(activeVisit.issueId);
    const getUserName = createReviewerNameResolver(ctx);
    const verificationMeta = await enrichVisitVerificationFields(activeVisit, getUserName);

    return {
      ...activeVisit,
      purposeHistory: Array.isArray(activeVisit.purposeHistory) ? activeVisit.purposeHistory : [],
      isLegacyVisit: isLegacySiteVisit(activeVisit),
      ...verificationMeta,
      issueSummary: issue
        ? {
            _id: issue._id,
            issueCode: issue.issueCode,
            title: issue.title,
            status: issue.status,
            address: issue.address,
          }
        : null,
    };
  },
});

export const getActiveVisitForIssue = query({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
  },

  handler: async (ctx, args) => {
    const { officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const issue = await ctx.db.get(args.issueId);

    if (!issue || issue.assignedFieldOfficer !== officer.userId) {
      return null;
    }

    const activeVisits = await ctx.db
      .query('fieldVisits')
      .withIndex('by_issue_status', (q: any) =>
        q.eq('issueId', args.issueId).eq('status', 'active')
      )
      .collect();

    const officerVisit = activeVisits.find((v: any) => v.fieldOfficerId === officer._id) ?? null;
    if (!officerVisit) return null;

    const getUserName = createReviewerNameResolver(ctx);
    const verificationMeta = await enrichVisitVerificationFields(officerVisit, getUserName);

    return {
      ...officerVisit,
      purposeHistory: Array.isArray(officerVisit.purposeHistory) ? officerVisit.purposeHistory : [],
      isLegacyVisit: isLegacySiteVisit(officerVisit),
      ...verificationMeta,
    };
  },
});

export const getIssueVisitHistory = query({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
  },

  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) {
      throw new ConvexError('Issue not found.');
    }

    const viewer = await resolveIssueVisitViewer(ctx, args.userId, issue);

    const allVisits = await ctx.db
      .query('fieldVisits')
      .withIndex('by_issue', (q: any) => q.eq('issueId', args.issueId))
      .collect();

    const visibleVisits =
      viewer.role === 'field_officer' && viewer.fieldOfficer
        ? allVisits.filter((v: any) => v.fieldOfficerId === viewer.fieldOfficer._id)
        : allVisits;

    // Raw GPS coordinates are retained only for authorized officers inside this private query.
    return buildEnrichedIssueVisits(ctx, visibleVisits, true);
  },
});

export const getOfficerVisitHistory = query({
  args: {
    userId: v.id('users'),
    limit: v.optional(v.number()),
  },

  handler: async (ctx, args) => {
    const { officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const maxItems = Math.min(Math.max(args.limit ?? 50, 1), 100);

    const visits = await ctx.db
      .query('fieldVisits')
      .withIndex('by_officer', (q: any) => q.eq('fieldOfficerId', officer._id))
      .order('desc')
      .take(maxItems);

    const getUserName = createReviewerNameResolver(ctx);

    const enriched = await Promise.all(
      visits.map(async (visit) => {
        const issue = await ctx.db.get(visit.issueId);
        const verificationMeta = await enrichVisitVerificationFields(visit, getUserName);
        return {
          ...visit,
          purposeHistory: Array.isArray(visit.purposeHistory) ? visit.purposeHistory : [],
          isLegacyVisit: isLegacySiteVisit(visit),
          ...verificationMeta,
          issueSummary: issue
            ? {
                _id: issue._id,
                issueCode: issue.issueCode,
                title: issue.title,
                status: issue.status,
                address: issue.address,
              }
            : null,
        };
      })
    );

    return enriched;
  },
});

export const getIssueVisitSummary = query({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
  },

  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) {
      throw new ConvexError('Issue not found.');
    }

    const viewer = await resolveIssueVisitViewer(ctx, args.userId, issue);

    const allVisits = await ctx.db
      .query('fieldVisits')
      .withIndex('by_issue', (q: any) => q.eq('issueId', args.issueId))
      .collect();

    const visibleVisits =
      viewer.role === 'field_officer' && viewer.fieldOfficer
        ? allVisits.filter((v: any) => v.fieldOfficerId === viewer.fieldOfficer._id)
        : allVisits;

    // Redact raw officer lat/lng from summary payload; expose distances, times, and statuses only.
    const enrichedVisits = await buildEnrichedIssueVisits(ctx, visibleVisits, false);

    let completedVisits = 0;
    let activeVisits = 0;
    let cancelledVisits = 0;
    let verifiedVisits = 0;
    let requiresReviewVisits = 0;
    let pendingExceptionReviews = 0;
    let approvedExceptions = 0;
    let totalDurationMs = 0;

    for (const vRecord of enrichedVisits) {
      if (vRecord.status === 'completed') completedVisits += 1;
      else if (vRecord.status === 'active') activeVisits += 1;
      else if (vRecord.status === 'cancelled') cancelledVisits += 1;

      if (vRecord.verificationStatus === 'verified') verifiedVisits += 1;
      else if (vRecord.verificationStatus === 'requires_review') requiresReviewVisits += 1;

      if (vRecord.status !== 'cancelled' && vRecord.requiresExceptionReview) {
        if (vRecord.exceptionReviewStatus === 'approved') approvedExceptions += 1;
        else if (vRecord.exceptionReviewStatus !== 'rejected') pendingExceptionReviews += 1;
      }

      if (typeof vRecord.duration === 'number' && vRecord.status === 'completed') {
        totalDurationMs += vRecord.duration;
      }
    }

    const latestVisit =
      enrichedVisits.length > 0 ? enrichedVisits[enrichedVisits.length - 1] : null;
    const activeVisit = enrichedVisits.find((vRecord) => vRecord.status === 'active') ?? null;

    return {
      issueId: args.issueId,
      workCycle: resolveIssueWorkCycle(issue),
      totalVisits: enrichedVisits.length,
      completedVisits,
      activeVisits,
      cancelledVisits,
      verifiedVisits,
      requiresReviewVisits,
      pendingExceptionReviews,
      approvedExceptions,
      totalDurationMs,
      hasActiveVisit: activeVisit !== null,
      activeVisit,
      latestVisit,
      visits: enrichedVisits,
    };
  },
});
