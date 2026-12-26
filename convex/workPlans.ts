import { ConvexError, v } from 'convex/values';
import { Id } from './_generated/dataModel';
import { internalMutation, internalQuery, mutation, query } from './_generated/server';
import {
  resolveApprovedFieldOfficer,
  resolveApprovedUnitOfficer,
  resolveIssueWorkCycle,
} from './fieldVisits';
import { computeIssueResourceReadinessSummary } from './resources';
import { createAuditLog } from './mobileAuditLogger';
import {
  resolveAnalyticsDateWindow,
  resolveAuthenticatedCityAdmin,
  resolveAuthenticatedSystemAdmin,
} from './siteVisitAnalytics';
import {
  calculateStraightLineDistanceMeters,
  Coordinates,
  parseCoordinates,
} from '../lib/location';
import {
  getVisitLocationVerificationBadgeLabel,
  isLegacySiteVisit,
  isWorkEligiblePurpose,
  resolveEffectiveVisitVerification,
} from '../lib/siteVisitConfig';
import {
  isActionableStatus,
  isAwaitingVerificationStatus,
  isTerminalIssueStatus,
  normalizeCategoryBaselineKey,
  normalizeIssuePriorityKey,
  normalizeIssueStatusKey,
  normalizePlanningMode,
  PLANNING_CAPACITY_CONFIG,
  PlanningMode,
  TASK_PLANNER_ALGORITHM_VERSION,
} from '../lib/taskPriorityConfig';
import {
  PlanningCandidateInput,
  scorePlanningCandidate,
} from '../lib/taskPriorityEngine';
import {
  GoogleRouteLegEstimate,
  optimizeFieldWorkRoute,
} from '../lib/routeOptimization';
import {
  formatCategoryLabel,
  getOperationalPlanningDate,
  hasMeaningfulPlanDeviation,
  resolvePlannerCandidateBucket,
  validateManualPlanDeviation,
} from '../lib/taskPlanningUtils';

const MAX_RECENT_OFFICER_VISITS = 250;
const MAX_PLANNED_ITEMS_PER_DAY = 50;

const planningModeValidator = v.union(
  v.literal('balanced'),
  v.literal('priority_first'),
  v.literal('distance_efficient')
);

/**
 * SECURITY NOTE (V2.4): Both CityCareMobile and CityCare use plain ConvexProvider
 * without OIDC JWTs or opaque session tokens on RPC arguments. When ctx.auth identity
 * is present it must match userId; production deployment requires a coordinated
 * frontend + backend authentication migration before production release.
 */

function parseOriginCoordinates(
  lat?: number,
  lng?: number
): Coordinates | null {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  return parseCoordinates(lat, lng);
}

function resolveOfficerUnitId(officer: any): Id<'unitOfficers'> | undefined {
  return officer?.reportingUnitOfficerId ?? undefined;
}

async function ensureSingleActiveDailyPlan(
  ctx: any,
  fieldOfficerId: Id<'fieldOfficers'>,
  planningDate: string
) {
  const existing = await ctx.db
    .query('fieldOfficerWorkPlans')
    .withIndex('by_officer_date', (q: any) =>
      q.eq('fieldOfficerId', fieldOfficerId).eq('planningDate', planningDate)
    )
    .collect();

  const activePlans = existing
    .filter((p: any) => p.status === 'active')
    .sort((a: any, b: any) => (b.planRevision ?? 0) - (a.planRevision ?? 0));

  const latestRevision = existing.reduce(
    (max: number, p: any) => Math.max(max, typeof p.planRevision === 'number' ? p.planRevision : 0),
    0
  );

  return {
    allPlans: existing,
    activePlan: activePlans[0] ?? null,
    extraActivePlans: activePlans.slice(1),
    latestRevision,
  };
}

/**
 * Non-blocking helper invoked by assignment/rework/SLA mutations when an active
 * daily plan exists so the Field Officer sees a prompt to review their updated plan
 * without abruptly interrupting in-progress site work.
 */
export async function flagOfficerWorkPlanNeedsReview(
  ctx: any,
  params: {
    fieldOfficerUserId?: Id<'users'> | null;
    issueId?: Id<'issues'>;
    reasonMessage: string;
    timezoneOffsetMinutes?: number;
  }
) {
  if (!params.fieldOfficerUserId) return;

  const officer = await ctx.db
    .query('fieldOfficers')
    .withIndex('by_user', (q: any) => q.eq('userId', params.fieldOfficerUserId))
    .unique();
  if (!officer) return;

  const dateInfo = getOperationalPlanningDate(
    Date.now(),
    params.timezoneOffsetMinutes ?? PLANNING_CAPACITY_CONFIG.DEFAULT_TIMEZONE_OFFSET_MINUTES
  );

  const { activePlan } = await ensureSingleActiveDailyPlan(
    ctx,
    officer._id,
    dateInfo.planningDate
  );

  if (!activePlan) return;

  await ctx.db.patch(activePlan._id, {
    needsRecalculation: true,
    recalculationPrompt: params.reasonMessage,
    lastUpdatedAt: Date.now(),
  });
}

async function collectFieldOfficerPlanningContext(
  ctx: any,
  fieldOfficer: any,
  nowMs: number,
  timezoneOffsetMinutes?: number
) {
  const dateInfo = getOperationalPlanningDate(nowMs, timezoneOffsetMinutes);

  const [assignedIssues, recentVisitsDesc] = await Promise.all([
    ctx.db
      .query('issues')
      .withIndex('by_assigned_field_officer', (q: any) =>
        q.eq('assignedFieldOfficer', fieldOfficer.userId)
      )
      .collect(),
    ctx.db
      .query('fieldVisits')
      .withIndex('by_officer_check_in_time', (q: any) =>
        q.eq('fieldOfficerId', fieldOfficer._id)
      )
      .order('desc')
      .take(MAX_RECENT_OFFICER_VISITS),
  ]);

  const activeVisit = recentVisitsDesc.find((v: any) => v.status === 'active') ?? null;

  // Build historical completed work-purpose visit durations per normalized category
  const issueCategoryLookup = new Map<string, string>();
  for (const issue of assignedIssues) {
    issueCategoryLookup.set(String(issue._id), normalizeCategoryBaselineKey(issue.category));
  }

  const categoryDurationSamples = new Map<string, number[]>();
  const visitsByIssueId = new Map<string, any[]>();
  let recordedVisitsTodayCount = 0;

  for (const visit of recentVisitsDesc) {
    const key = String(visit.issueId);
    const list = visitsByIssueId.get(key) ?? [];
    list.push(visit);
    visitsByIssueId.set(key, list);

    if (typeof visit.checkInTime === 'number' && visit.checkInTime >= dateInfo.startOfDayMs) {
      if (visit.status !== 'cancelled') {
        recordedVisitsTodayCount++;
      }
    }

    if (
      visit.status === 'completed' &&
      !isLegacySiteVisit(visit) &&
      isWorkEligiblePurpose(visit.visitPurpose) &&
      typeof visit.duration === 'number' &&
      Number.isFinite(visit.duration) &&
      visit.duration >= 5 * 60_000 &&
      visit.duration <= 8 * 60 * 60_000
    ) {
      let catKey = issueCategoryLookup.get(key);
      if (!catKey) {
        const linkedIssue = await ctx.db.get(visit.issueId);
        if (linkedIssue) {
          catKey = normalizeCategoryBaselineKey(linkedIssue.category);
          issueCategoryLookup.set(key, catKey);
        }
      }
      if (catKey) {
        const samples = categoryDurationSamples.get(catKey) ?? [];
        if (samples.length < 25) {
          samples.push(Math.round(visit.duration / 60_000));
          categoryDurationSamples.set(catKey, samples);
        }
      }
    }
  }

  const actionableCandidates: PlanningCandidateInput[] = [];
  const completedTodayCandidates: PlanningCandidateInput[] = [];
  const liveIssueMap = new Map<string, any>();
  const checklistSummaryByIssueId = new Map<string, any>();
  const resourceReadinessByIssueId = new Map<string, any>();

  for (const issue of assignedIssues) {
    if (!issue) continue;
    const statusKey = normalizeIssueStatusKey(issue.status);
    const isResolvedToday =
      isTerminalIssueStatus(statusKey) &&
      (statusKey === 'resolved' || statusKey === 'closed') &&
      typeof issue.resolvedAt === 'number' &&
      issue.resolvedAt >= dateInfo.startOfDayMs;

    const isPendingVerification = isAwaitingVerificationStatus(statusKey);
    const isActionable = isActionableStatus(statusKey);

    if (!isActionable && !isPendingVerification && !isResolvedToday) {
      continue;
    }

    liveIssueMap.set(String(issue._id), issue);
    const workCycle = resolveIssueWorkCycle(issue);
    const issueVisits = visitsByIssueId.get(String(issue._id)) ?? [];
    const cycleVisits = issueVisits.filter(
      (v: any) => (typeof v.workCycle === 'number' ? v.workCycle : 1) === workCycle
    );
    const completedCycleVisits = cycleVisits.filter((v: any) => v.status === 'completed');
    const latestCycleOutcome = completedCycleVisits[0]?.visitOutcome ?? null;
    const priorWorkVisitsCount = completedCycleVisits.filter(
      (v: any) => !isLegacySiteVisit(v) && isWorkEligiblePurpose(v.visitPurpose)
    ).length;

    const completedWorkVisitToday = completedCycleVisits.find(
      (v: any) =>
        typeof v.checkOutTime === 'number' &&
        v.checkOutTime >= dateInfo.startOfDayMs &&
        v.visitOutcome === 'work_completed'
    );

    // Fetch current cycle checklist progress for duration + UI summary
    const checklists = await ctx.db
      .query('issueChecklists')
      .withIndex('by_issue_cycle', (q: any) =>
        q.eq('issueId', issue._id).eq('workCycle', workCycle)
      )
      .collect();
    const activeChecklist =
      checklists.find((c: any) => c.status !== 'superseded') ?? checklists[0] ?? null;

    let checklistTotalCount = 0;
    let checklistCompletedCount = 0;
    let checklistMandatoryPendingCount = 0;
    let checklistMissingEvidenceCount = 0;
    let hasBlockedChecklistItem = false;

    if (activeChecklist && Array.isArray(activeChecklist.items)) {
      checklistTotalCount = activeChecklist.items.length;
      for (const item of activeChecklist.items) {
        if (item.status === 'completed' || item.status === 'not_applicable') {
          checklistCompletedCount++;
        } else {
          if (item.required) checklistMandatoryPendingCount++;
          if (item.status === 'blocked') hasBlockedChecklistItem = true;
          const req = item.evidenceRequirement ?? 'none';
          const attCount = Array.isArray(item.attachments) ? item.attachments.length : 0;
          const legacyCount =
            (item.linkedEvidenceStorageIds?.length ?? 0) +
            (item.linkedBeforeStorageIds?.length ?? 0) +
            (item.linkedAfterStorageIds?.length ?? 0);
          if ((req === 'before_photo' || req === 'after_photo' || req === 'both') && attCount + legacyCount === 0) {
            checklistMissingEvidenceCount++;
          }
        }
      }
    }

    checklistSummaryByIssueId.set(String(issue._id), {
      checklistId: activeChecklist?._id ?? null,
      checklistStatus: activeChecklist?.status ?? null,
      totalCount: checklistTotalCount,
      completedCount: checklistCompletedCount,
      mandatoryPendingCount: checklistMandatoryPendingCount,
      missingEvidenceCount: checklistMissingEvidenceCount,
      hasBlockedItem: hasBlockedChecklistItem,
    });

    const resReadiness = await computeIssueResourceReadinessSummary(ctx, issue._id, workCycle);
    resourceReadinessByIssueId.set(String(issue._id), resReadiness);

    const catKey = normalizeCategoryBaselineKey(issue.category);
    const candidateInput: PlanningCandidateInput = {
      issueId: String(issue._id),
      issueCode: issue.issueCode,
      title: issue.title,
      category: issue.category,
      department: issue.department ?? fieldOfficer.department,
      status: issue.status,
      priority: issue.priority,
      slaDeadline: issue.slaDeadline ?? null,
      slaBreached: Boolean(issue.slaBreached),
      createdAt: issue.createdAt,
      latitude: issue.latitude,
      longitude: issue.longitude,
      address: issue.address,
      city: issue.city,
      state: issue.state,
      postal: issue.postal,
      workCycle,
      isReopened: Boolean(issue.isReopened),
      reopenCount: issue.reopenCount ?? 0,
      escalatedToAdmin: Boolean(issue.escalatedToAdmin),
      escalation: issue.escalation
        ? {
            category: issue.escalation.category,
            priority: issue.escalation.priority,
            resolved: issue.escalation.resolved,
          }
        : null,
      hasActiveVisit: Boolean(activeVisit && String(activeVisit.issueId) === String(issue._id)),
      activeVisitId:
        activeVisit && String(activeVisit.issueId) === String(issue._id)
          ? String(activeVisit._id)
          : null,
      activeVisitPurpose:
        activeVisit && String(activeVisit.issueId) === String(issue._id)
          ? (activeVisit.visitPurpose ?? null)
          : null,
      priorWorkVisitsCount,
      latestCycleVisitOutcome: latestCycleOutcome,
      hasBlockedChecklistItem,
      checklistTotalCount,
      checklistCompletedCount,
      checklistMandatoryPendingCount,
      checklistMissingEvidenceCount,
      comparableHistoricalWorkDurationsMinutes: categoryDurationSamples.get(catKey) ?? null,
      reworkNote: issue.reworkNote ?? null,
      lastReworkRequestedAt: issue.lastReworkRequestedAt ?? null,
      submittedTodayAt: completedWorkVisitToday?.checkOutTime ?? null,
      resolvedAt: issue.resolvedAt ?? null,
      resourceReadinessStatus: resReadiness.status,
      resourceReadinessLabel: resReadiness.label,
      isConfirmedResourceBlocker: resReadiness.isConfirmedBlocker,
      resourceBlockerReason: resReadiness.blockerReason,
    };

    if (isPendingVerification || isResolvedToday) {
      completedTodayCandidates.push(candidateInput);
    } else {
      actionableCandidates.push(candidateInput);
    }
  }

  return {
    dateInfo,
    activeVisit,
    recordedVisitsTodayCount,
    actionableCandidates,
    completedTodayCandidates,
    liveIssueMap,
    checklistSummaryByIssueId,
    resourceReadinessByIssueId,
  };
}

function recomputeActiveStopMetrics(params: {
  activeStops: any[];
  origin: Coordinates | null;
  liveIssueMap: Map<string, any>;
  nowMs: number;
  workdayCapacityMinutes: number;
}) {
  let prevCoord: Coordinates | null = params.origin;
  let elapsedMins = 0;
  let totalStraightMeters = 0;
  let totalTravelMins = 0;
  let totalWorkMins = 0;
  let slaRiskCount = 0;

  const stops = params.activeStops.map((stop, idx) => {
    const issue = params.liveIssueMap.get(String(stop.issueId));
    const coords = issue ? parseCoordinates(issue.latitude, issue.longitude) : null;
    const distMeters =
      prevCoord && coords ? calculateStraightLineDistanceMeters(prevCoord, coords) : null;
    const legMeters = distMeters !== null ? Math.round(distMeters) : undefined;
    const legTravelMins =
      typeof legMeters === 'number' && legMeters > 0
        ? Math.max(
            PLANNING_CAPACITY_CONFIG.MIN_LEG_TRAVEL_MINUTES,
            Math.round(
              (legMeters * PLANNING_CAPACITY_CONFIG.APPROX_ROAD_TIME_FACTOR) /
                ((PLANNING_CAPACITY_CONFIG.APPROX_URBAN_SPEED_KMH * 1000) / 60)
            )
          )
        : 0;
    if (typeof legMeters === 'number') totalStraightMeters += legMeters;
    elapsedMins += legTravelMins;
    const estArrival = params.nowMs + elapsedMins * 60_000;
    const estDone = estArrival + stop.estimatedWorkMinutes * 60_000;
    elapsedMins += stop.estimatedWorkMinutes;

    totalTravelMins += legTravelMins;
    totalWorkMins += stop.estimatedWorkMinutes;

    const deadline = issue?.slaDeadline;
    const atSlaRisk =
      Boolean(issue?.slaBreached) ||
      (typeof deadline === 'number' && Number.isFinite(deadline) && estDone > deadline);
    if (atSlaRisk) slaRiskCount++;

    const exceedsCapacity = elapsedMins > params.workdayCapacityMinutes && idx > 0;
    if (coords) prevCoord = coords;

    return {
      ...stop,
      sequenceOrder: idx + 1,
      legDistanceMeters: legMeters,
      legDistanceSource: typeof legMeters === 'number' ? ('straight_line' as const) : undefined,
      legTravelMinutes: legTravelMins,
      estimatedArrivalAt: estArrival,
      atSlaRisk,
      exceedsCapacity,
    };
  });

  const capacityOverflowMinutes = Math.max(
    0,
    totalTravelMins + totalWorkMins - params.workdayCapacityMinutes
  );

  return {
    stops,
    totalStraightMeters,
    totalTravelMins,
    totalWorkMins,
    slaRiskCount,
    capacityOverflowMinutes,
  };
}

function buildOrderedPlanPayload(params: {
  candidates: PlanningCandidateInput[];
  completedTodayCandidates: PlanningCandidateInput[];
  liveIssueMap: Map<string, any>;
  mode: PlanningMode;
  origin: Coordinates | null;
  nowMs: number;
  startOfDayMs: number;
  workdayCapacityMinutes: number;
  existingPlan?: any | null;
  keepManualOverrides?: boolean;
  keepManualSequence?: boolean;
  googleLegEstimates?: GoogleRouteLegEstimate[] | null;
  routePolyline?: string | null;
}) {
  const existingTaskMap = new Map<string, any>();
  for (const prevTask of params.existingPlan?.orderedTasks ?? []) {
    existingTaskMap.set(String(prevTask.issueId), prevTask);
  }

  // Extract deferred IDs and manual duration overrides when preserving
  const deferredMetaMap = new Map<string, string | undefined>();
  const pinnedIds: string[] = [];
  const enrichedCandidates = params.candidates.map((cand) => {
    const prev = existingTaskMap.get(cand.issueId);
    let nextCand = cand;
    if (params.keepManualOverrides && prev) {
      if (prev.deferredByOfficer) {
        deferredMetaMap.set(cand.issueId, prev.deferReason);
      }
      if (params.keepManualSequence && prev.pinnedByOfficer) {
        pinnedIds.push(cand.issueId);
      }
      if (typeof prev.manualEstimatedWorkMinutes === 'number') {
        nextCand = {
          ...nextCand,
          manualEstimatedWorkMinutes: prev.manualEstimatedWorkMinutes,
        };
      }
    }
    // Check UO guidance priority hint on active plan
    const uoPriorityHint = (params.existingPlan?.unitOfficerGuidance ?? []).some(
      (g: any) => String(g.issueId ?? '') === cand.issueId && g.suggestedAction === 'prioritize'
    );
    return uoPriorityHint ? { ...nextCand, unitOfficerPriorityHint: true } : nextCand;
  });

  // Score all actionable items to separate blocked & deferred cleanly before route optimization
  const preScored = enrichedCandidates.map((c) =>
    scorePlanningCandidate(c, {
      mode: params.mode,
      origin: params.origin,
      nowMs: params.nowMs,
    })
  );

  const routePool: PlanningCandidateInput[] = [];
  const blockedList: typeof preScored = [];
  const deferredList: typeof preScored = [];

  for (const item of preScored) {
    const id = item.candidate.issueId;
    const isDeferred = deferredMetaMap.has(id);
    const bucketEval = resolvePlannerCandidateBucket({
      status: item.candidate.status,
      isBlocked: item.isBlocked,
      isDeferred,
      hasActiveVisit: item.candidate.hasActiveVisit,
      resolvedAt: item.candidate.resolvedAt,
      startOfDayMs: params.startOfDayMs,
    });

    if (bucketEval.bucket === 'deferred') {
      deferredList.push(item);
    } else if (bucketEval.bucket === 'blocked') {
      blockedList.push(item);
    } else if (bucketEval.bucket === 'in_progress' || bucketEval.bucket === 'upcoming') {
      routePool.push(item.candidate);
    }
  }

  const routeResult = optimizeFieldWorkRoute({
    candidates: routePool,
    mode: params.mode,
    origin: params.origin,
    nowMs: params.nowMs,
    workdayCapacityMinutes: params.workdayCapacityMinutes,
    pinnedIssueIds: pinnedIds,
    googleLegEstimates: params.googleLegEstimates,
  });

  let activeStops: any[] = [];
  let slaRiskCount = 0;

  for (const stop of routeResult.stops) {
    const s = stop.scored;
    const prev = existingTaskMap.get(s.candidate.issueId);
    const isInProg = s.isInProgress || Boolean(s.candidate.hasActiveVisit);
    if (stop.atSlaRisk) slaRiskCount++;

    activeStops.push({
      issueId: s.candidate.issueId as Id<'issues'>,
      issueCode: s.candidate.issueCode,
      workCycle: s.candidate.workCycle ?? 1,
      sequenceOrder: stop.sequenceOrder,
      recommendedSequenceOrder: stop.sequenceOrder,
      manualSequenceLocked: params.keepManualSequence ? Boolean(prev?.manualSequenceLocked) : false,
      bucket: isInProg ? 'in_progress' : 'upcoming',
      priorityScore: s.compositeScore,
      urgencyTier: s.urgencyTier,
      factorBreakdown: s.factorBreakdown,
      recommendationReasons: stop.recommendationReasons,
      estimatedInspectionMinutes: s.estimatedInspectionMinutes,
      estimatedRepairMinutes: s.estimatedRepairMinutes,
      estimatedWorkMinutes: s.estimatedWorkMinutes,
      durationConfidence: s.durationConfidence,
      durationBasisLabel: s.durationBasisLabel,
      legDistanceMeters: stop.legDistanceMeters ?? undefined,
      legDistanceSource: stop.legDistanceMeters !== null ? stop.legDistanceSource : undefined,
      legTravelMinutes: stop.legTravelMinutes,
      estimatedArrivalAt: stop.estimatedArrivalAt,
      atSlaRisk: stop.atSlaRisk,
      exceedsCapacity: stop.exceedsCapacity,
      pinnedByOfficer: params.keepManualSequence ? Boolean(prev?.pinnedByOfficer) : false,
      deferredByOfficer: false,
      manualEstimatedWorkMinutes:
        params.keepManualOverrides && typeof prev?.manualEstimatedWorkMinutes === 'number'
          ? prev.manualEstimatedWorkMinutes
          : undefined,
    });
  }

  let totalStraightMeters = routeResult.totalStraightLineDistanceMeters;
  let totalRoadMeters = routeResult.totalRoadDistanceMeters ?? undefined;
  let estimatedTravelMinutes = routeResult.estimatedTravelMinutes;
  let travelEstimateSource = routeResult.travelEstimateSource;
  let estimatedWorkMinutes = routeResult.estimatedWorkMinutes;
  let capacityOverflowMinutes = routeResult.capacityOverflowMinutes;
  let routePolyline = params.routePolyline ?? undefined;

  // Preserve manual sequence across refreshes/reopens when officer explicitly reordered stops
  const existingHadManualSequence =
    params.keepManualSequence &&
    (params.existingPlan?.orderedTasks ?? []).some((t: any) => Boolean(t.manualSequenceLocked));

  if (existingHadManualSequence && activeStops.length > 1) {
    const prevActiveOrder = (params.existingPlan?.orderedTasks ?? [])
      .filter((t: any) => t.bucket === 'in_progress' || t.bucket === 'upcoming')
      .sort((a: any, b: any) => (a.sequenceOrder ?? 999) - (b.sequenceOrder ?? 999))
      .map((t: any) => String(t.issueId));

    const prevIndexMap = new Map<string, number>();
    prevActiveOrder.forEach((id: string, i: number) => prevIndexMap.set(id, i));

    const activeVisitIds = new Set(
      routePool.filter((c) => Boolean(c.hasActiveVisit)).map((c) => String(c.issueId))
    );

    activeStops.sort((a, b) => {
      const aActive = activeVisitIds.has(String(a.issueId));
      const bActive = activeVisitIds.has(String(b.issueId));
      if (aActive !== bActive) return aActive ? -1 : 1;

      const aPrev = prevIndexMap.get(String(a.issueId));
      const bPrev = prevIndexMap.get(String(b.issueId));
      if (aPrev !== undefined && bPrev !== undefined) return aPrev - bPrev;
      if (aPrev !== undefined) return -1;
      if (bPrev !== undefined) return 1;
      return (a.recommendedSequenceOrder ?? 999) - (b.recommendedSequenceOrder ?? 999);
    });

    const recomputed = recomputeActiveStopMetrics({
      activeStops,
      origin: params.origin,
      liveIssueMap: params.liveIssueMap,
      nowMs: params.nowMs,
      workdayCapacityMinutes: params.workdayCapacityMinutes,
    });
    activeStops = recomputed.stops;
    totalStraightMeters = recomputed.totalStraightMeters;
    totalRoadMeters = undefined;
    estimatedTravelMinutes = recomputed.totalTravelMins;
    travelEstimateSource = 'straight_line_approx';
    estimatedWorkMinutes = recomputed.totalWorkMins;
    slaRiskCount = recomputed.slaRiskCount;
    capacityOverflowMinutes = recomputed.capacityOverflowMinutes;
    routePolyline = undefined;
  }

  const orderedTasks: any[] = [...activeStops];

  for (const b of blockedList) {
    orderedTasks.push({
      issueId: b.candidate.issueId as Id<'issues'>,
      issueCode: b.candidate.issueCode,
      workCycle: b.candidate.workCycle ?? 1,
      sequenceOrder: 0,
      bucket: 'blocked',
      priorityScore: b.compositeScore,
      urgencyTier: b.urgencyTier,
      factorBreakdown: b.factorBreakdown,
      recommendationReasons: b.recommendationReasons,
      estimatedInspectionMinutes: b.estimatedInspectionMinutes,
      estimatedRepairMinutes: b.estimatedRepairMinutes,
      estimatedWorkMinutes: b.estimatedWorkMinutes,
      durationConfidence: b.durationConfidence,
      durationBasisLabel: b.durationBasisLabel,
      atSlaRisk: b.slaState === 'breached' || b.slaState === 'critical_soon',
      exceedsCapacity: false,
      pinnedByOfficer: false,
      deferredByOfficer: false,
    });
  }

  for (const d of deferredList) {
    orderedTasks.push({
      issueId: d.candidate.issueId as Id<'issues'>,
      issueCode: d.candidate.issueCode,
      workCycle: d.candidate.workCycle ?? 1,
      sequenceOrder: 0,
      bucket: 'deferred',
      priorityScore: d.compositeScore,
      urgencyTier: d.urgencyTier,
      factorBreakdown: d.factorBreakdown,
      recommendationReasons: d.recommendationReasons,
      estimatedInspectionMinutes: d.estimatedInspectionMinutes,
      estimatedRepairMinutes: d.estimatedRepairMinutes,
      estimatedWorkMinutes: d.estimatedWorkMinutes,
      durationConfidence: d.durationConfidence,
      durationBasisLabel: d.durationBasisLabel,
      atSlaRisk: d.slaState === 'breached' || d.slaState === 'critical_soon',
      exceedsCapacity: false,
      pinnedByOfficer: false,
      deferredByOfficer: true,
      deferReason: deferredMetaMap.get(d.candidate.issueId),
    });
  }

  for (const c of params.completedTodayCandidates) {
    const scoredDone = scorePlanningCandidate(c, {
      mode: params.mode,
      origin: params.origin,
      nowMs: params.nowMs,
    });
    orderedTasks.push({
      issueId: c.issueId as Id<'issues'>,
      issueCode: c.issueCode,
      workCycle: c.workCycle ?? 1,
      sequenceOrder: 0,
      bucket: 'completed_today',
      priorityScore: scoredDone.compositeScore,
      urgencyTier: scoredDone.urgencyTier,
      factorBreakdown: scoredDone.factorBreakdown,
      recommendationReasons: [
        isAwaitingVerificationStatus(c.status)
          ? 'Field work submitted today — pending Unit Officer verification'
          : 'Officially resolved by Unit Officer today',
      ],
      estimatedInspectionMinutes: scoredDone.estimatedInspectionMinutes,
      estimatedRepairMinutes: scoredDone.estimatedRepairMinutes,
      estimatedWorkMinutes: scoredDone.estimatedWorkMinutes,
      durationConfidence: scoredDone.durationConfidence,
      durationBasisLabel: scoredDone.durationBasisLabel,
      atSlaRisk: false,
      exceedsCapacity: false,
      pinnedByOfficer: false,
      deferredByOfficer: false,
      completedFieldWorkAt: c.submittedTodayAt ?? c.resolvedAt ?? params.nowMs,
    });
  }

  const boundedTasks = orderedTasks.slice(0, MAX_PLANNED_ITEMS_PER_DAY);

  return {
    orderedTasks: boundedTasks,
    issueIds: boundedTasks.map((t) => t.issueId),
    estimatedStraightLineDistanceMeters: totalStraightMeters,
    estimatedRoadDistanceMeters: totalRoadMeters,
    estimatedTravelMinutes,
    travelEstimateSource,
    routePolyline,
    estimatedWorkMinutes,
    totalPlannedCount: activeStops.length,
    completedTodayCount: params.completedTodayCandidates.length,
    deferredCount: deferredList.length,
    blockedCount: blockedList.length,
    slaRiskCount,
    capacityOverflowMinutes,
  };
}

function hydratePlanTasksWithLiveIssues(
  orderedTasks: any[],
  liveIssueMap: Map<string, any>,
  checklistSummaryByIssueId: Map<string, any>,
  activeVisit: any,
  startOfDayMs: number,
  resourceReadinessByIssueId?: Map<string, any>
) {
  const driftReasons: string[] = [];
  const taskIssueIds = new Set(orderedTasks.map((t) => String(t.issueId)));

  // Detect newly assigned actionable issues not present in the plan
  for (const [idStr, liveIssue] of liveIssueMap.entries()) {
    if (!taskIssueIds.has(idStr) && isActionableStatus(liveIssue.status)) {
      const pKey = normalizeIssuePriorityKey(liveIssue.priority);
      if (pKey === 'critical' || pKey === 'high') {
        driftReasons.push(`New high-priority issue #${liveIssue.issueCode} assigned.`);
      } else {
        driftReasons.push(`New issue #${liveIssue.issueCode} added to your workload.`);
      }
    }
  }

  const hydratedTasks = orderedTasks
    .map((task) => {
      const liveIssue = liveIssueMap.get(String(task.issueId));
      const checklist = checklistSummaryByIssueId.get(String(task.issueId)) ?? null;
      const isActiveVisitIssue = Boolean(
        activeVisit && String(activeVisit.issueId) === String(task.issueId)
      );

      if (!liveIssue) {
        return {
          ...task,
          liveMissing: true,
          liveStatus: 'unavailable',
          completionKind: null,
        };
      }

      const stKey = normalizeIssueStatusKey(liveIssue.status);
      if (isTerminalIssueStatus(stKey) && !(stKey === 'resolved' || stKey === 'closed')) {
        driftReasons.push(`Issue #${liveIssue.issueCode} is now ${stKey}.`);
      }

      const completionKind = isAwaitingVerificationStatus(stKey)
        ? 'pending_uo_verification'
        : stKey === 'resolved' || stKey === 'closed'
          ? 'officially_resolved'
          : null;

      // Sync bucket safely if issue transitioned to verification/resolved after plan generation
      let effectiveBucket = task.bucket;
      if (completionKind !== null && effectiveBucket !== 'completed_today') {
        effectiveBucket = 'completed_today';
        driftReasons.push(
          `Issue #${liveIssue.issueCode} field work completed (${completionKind === 'pending_uo_verification' ? 'awaiting UO verification' : 'resolved'}).`
        );
      } else if (isActiveVisitIssue && effectiveBucket !== 'in_progress') {
        effectiveBucket = 'in_progress';
      }

      const resReadiness = resourceReadinessByIssueId?.get(String(task.issueId)) ?? null;
      if (
        resReadiness?.needsPlanReassessment ||
        (task.bucket === 'blocked' &&
          resReadiness &&
          !resReadiness.isConfirmedBlocker &&
          ['resources_available_again', 'resources_ready', 'partially_available'].includes(
            resReadiness.status
          ))
      ) {
        driftReasons.push(
          `Resource availability updated for #${liveIssue.issueCode} (${resReadiness.label}) — refresh plan to reassess order.`
        );
      }

      const coords = parseCoordinates(liveIssue.latitude, liveIssue.longitude);
      return {
        ...task,
        bucket: effectiveBucket,
        title: liveIssue.title,
        category: liveIssue.category,
        categoryLabel: formatCategoryLabel(liveIssue.category),
        department: liveIssue.department ?? null,
        priority: liveIssue.priority,
        status: liveIssue.status,
        liveStatus: liveIssue.status,
        slaDeadline: liveIssue.slaDeadline ?? null,
        slaBreached: Boolean(liveIssue.slaBreached),
        address: liveIssue.address,
        city: liveIssue.city,
        state: liveIssue.state,
        postal: liveIssue.postal,
        latitude: coords?.latitude ?? null,
        longitude: coords?.longitude ?? null,
        hasValidCoordinates: coords !== null,
        reworkNote: liveIssue.reworkNote ?? null,
        hasActiveVisit: isActiveVisitIssue,
        activeVisitId: isActiveVisitIssue ? activeVisit._id : null,
        activeVisitPurpose: isActiveVisitIssue ? (activeVisit.visitPurpose ?? null) : null,
        checklistSummary: checklist,
        resourceReadiness: resReadiness,
        completionKind,
        isResolvedToday:
          (stKey === 'resolved' || stKey === 'closed') &&
          typeof liveIssue.resolvedAt === 'number' &&
          liveIssue.resolvedAt >= startOfDayMs,
      };
    })
    .filter((t) => !t.liveMissing);

  return {
    hydratedTasks,
    driftReasons: Array.from(new Set(driftReasons)),
  };
}

/**
 * Retrieves live actionable, blocked, and completed-today planning candidates for
 * the authenticated approved Field Officer along with deterministic scoring previews.
 */
export const getFieldOfficerPlanningCandidates = query({
  args: {
    userId: v.id('users'),
    originLatitude: v.optional(v.number()),
    originLongitude: v.optional(v.number()),
    mode: v.optional(planningModeValidator),
    timezoneOffsetMinutes: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const nowMs = Date.now();
    const context = await collectFieldOfficerPlanningContext(
      ctx,
      officer,
      nowMs,
      args.timezoneOffsetMinutes
    );
    const origin = parseOriginCoordinates(args.originLatitude, args.originLongitude);
    const mode = normalizePlanningMode(args.mode);
    const scored = context.actionableCandidates.map((c) =>
      scorePlanningCandidate(c, { mode, origin, nowMs })
    );

    const preview = buildOrderedPlanPayload({
      candidates: context.actionableCandidates,
      completedTodayCandidates: context.completedTodayCandidates,
      liveIssueMap: context.liveIssueMap,
      mode,
      origin,
      nowMs,
      startOfDayMs: context.dateInfo.startOfDayMs,
      workdayCapacityMinutes: PLANNING_CAPACITY_CONFIG.DEFAULT_NET_CAPACITY_MINUTES,
    });

    return {
      planningDate: context.dateInfo.planningDate,
      timezone: context.dateInfo.timezone,
      timezoneOffsetMinutes: context.dateInfo.timezoneOffsetMinutes,
      mode,
      recordedVisitsTodayCount: context.recordedVisitsTodayCount,
      activeVisitIssueId: context.activeVisit ? String(context.activeVisit.issueId) : null,
      scoredCount: scored.length,
      previewSummary: {
        totalPlannedCount: preview.totalPlannedCount,
        completedTodayCount: preview.completedTodayCount,
        blockedCount: preview.blockedCount,
        deferredCount: preview.deferredCount,
        slaRiskCount: preview.slaRiskCount,
        estimatedStraightLineDistanceMeters: preview.estimatedStraightLineDistanceMeters,
        estimatedTravelMinutes: preview.estimatedTravelMinutes,
        estimatedWorkMinutes: preview.estimatedWorkMinutes,
        capacityOverflowMinutes: preview.capacityOverflowMinutes,
      },
      candidates: scored,
      completedToday: context.completedTodayCandidates,
    };
  },
});

/**
 * Returns the Field Officer's active daily work plan (or live preview summary when
 * no plan has been saved yet today), overlaid with authoritative live issue & visit states.
 */
export const getFieldOfficerDailyPlan = query({
  args: {
    userId: v.id('users'),
    planningDate: v.optional(v.string()),
    originLatitude: v.optional(v.number()),
    originLongitude: v.optional(v.number()),
    timezoneOffsetMinutes: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const nowMs = Date.now();
    const context = await collectFieldOfficerPlanningContext(
      ctx,
      officer,
      nowMs,
      args.timezoneOffsetMinutes
    );
    const targetDate = args.planningDate || context.dateInfo.planningDate;
    const { activePlan } = await ensureSingleActiveDailyPlan(ctx, officer._id, targetDate);

    // Live dashboard counts computed directly from authoritative issues
    const highPriorityCount = context.actionableCandidates.filter((c) => {
      const p = normalizeIssuePriorityKey(c.priority);
      return p === 'critical' || p === 'high';
    }).length;
    const slaCriticalCount = context.actionableCandidates.filter((c) => {
      if (c.slaBreached) return true;
      if (typeof c.slaDeadline === 'number' && c.slaDeadline - nowMs <= 12 * 3_600_000) return true;
      return false;
    }).length;
    const reworkCount = context.actionableCandidates.filter((c) => {
      const st = normalizeIssueStatusKey(c.status);
      return st === 'rework_required' || st === 'rework_requested';
    }).length;

    if (!activePlan) {
      const origin = parseOriginCoordinates(args.originLatitude, args.originLongitude);
      const previewPayload = buildOrderedPlanPayload({
        candidates: context.actionableCandidates,
        completedTodayCandidates: context.completedTodayCandidates,
        liveIssueMap: context.liveIssueMap,
        mode: 'balanced',
        origin,
        nowMs,
        startOfDayMs: context.dateInfo.startOfDayMs,
        workdayCapacityMinutes: PLANNING_CAPACITY_CONFIG.DEFAULT_NET_CAPACITY_MINUTES,
      });

      const { hydratedTasks } = hydratePlanTasksWithLiveIssues(
        previewPayload.orderedTasks,
        context.liveIssueMap,
        context.checklistSummaryByIssueId,
        context.activeVisit,
        context.dateInfo.startOfDayMs,
        context.resourceReadinessByIssueId
      );

      const previewRemaining = hydratedTasks.filter(
        (t) => t.bucket === 'in_progress' || t.bucket === 'upcoming'
      );
      const activeVisitTask = previewRemaining.find((t) => Boolean(t.hasActiveVisit)) ?? null;
      const recommendedUpcomingTask =
        previewRemaining.find((t) => !t.hasActiveVisit) ?? null;

      return {
        hasPersistedPlan: false,
        plan: null,
        planningDate: targetDate,
        timezone: context.dateInfo.timezone,
        timezoneOffsetMinutes: context.dateInfo.timezoneOffsetMinutes,
        mode: 'balanced' as PlanningMode,
        planRevision: 0,
        generatedAt: null,
        workdayCapacityMinutes: PLANNING_CAPACITY_CONFIG.DEFAULT_NET_CAPACITY_MINUTES,
        plannedBreakMinutes: PLANNING_CAPACITY_CONFIG.DEFAULT_BREAK_MINUTES,
        summary: {
          actionableCount: context.actionableCandidates.length,
          plannedCount: previewPayload.totalPlannedCount,
          completedTodayCount: previewPayload.completedTodayCount,
          remainingCount: previewPayload.totalPlannedCount,
          blockedCount: previewPayload.blockedCount,
          deferredCount: previewPayload.deferredCount,
          highPriorityCount,
          slaCriticalCount,
          slaRiskCount: previewPayload.slaRiskCount,
          reworkCount,
          estimatedStraightLineDistanceMeters: previewPayload.estimatedStraightLineDistanceMeters,
          estimatedRoadDistanceMeters: null,
          estimatedTravelMinutes: previewPayload.estimatedTravelMinutes,
          travelEstimateSource: previewPayload.travelEstimateSource,
          estimatedWorkMinutes: previewPayload.estimatedWorkMinutes,
          capacityOverflowMinutes: previewPayload.capacityOverflowMinutes,
          recordedVisitsTodayCount: context.recordedVisitsTodayCount,
        },
        orderedTasks: hydratedTasks,
        activeVisitTask,
        recommendedUpcomingTask,
        recommendedNextTask: activeVisitTask ?? recommendedUpcomingTask,
        hasManualDeviation: false,
        needsRecalculation: false,
        recalculationPrompt: null,
        driftReasons: [],
        unitOfficerGuidance: [],
        manualAdjustments: [],
      };
    }

    const { hydratedTasks, driftReasons } = hydratePlanTasksWithLiveIssues(
      activePlan.orderedTasks ?? [],
      context.liveIssueMap,
      context.checklistSummaryByIssueId,
      context.activeVisit,
      context.dateInfo.startOfDayMs,
      context.resourceReadinessByIssueId
    );

    const remainingTasks = hydratedTasks.filter(
      (t) => t.bucket === 'in_progress' || t.bucket === 'upcoming'
    );
    const completedTasks = hydratedTasks.filter((t) => t.bucket === 'completed_today');
    const blockedTasks = hydratedTasks.filter((t) => t.bucket === 'blocked');
    const deferredTasks = hydratedTasks.filter((t) => t.bucket === 'deferred');
    const activeVisitTask = remainingTasks.find((t) => Boolean(t.hasActiveVisit)) ?? null;
    const recommendedUpcomingTask =
      remainingTasks.find((t) => !t.hasActiveVisit) ?? null;
    const recommendedNextTask = activeVisitTask ?? recommendedUpcomingTask;
    const hasManualDeviation = hasMeaningfulPlanDeviation(hydratedTasks);
    const sortedAdjustments = [...(activePlan.manualAdjustments ?? [])]
      .reverse()
      .sort((a: any, b: any) => (b.adjustedAt ?? 0) - (a.adjustedAt ?? 0));

    const needsRecalculation = Boolean(activePlan.needsRecalculation) || driftReasons.length > 0;
    const recalculationPrompt =
      activePlan.recalculationPrompt ||
      (driftReasons.length > 0
        ? driftReasons[0]
        : null);

    return {
      hasPersistedPlan: true,
      plan: {
        _id: activePlan._id,
        planningDate: activePlan.planningDate,
        timezone: activePlan.timezone,
        planningMode: activePlan.planningMode,
        planRevision: activePlan.planRevision,
        algorithmVersion: activePlan.algorithmVersion,
        originCoordinates: activePlan.originCoordinates ?? null,
        routePolyline: activePlan.routePolyline ?? null,
        routeEnrichedAt: activePlan.routeEnrichedAt ?? null,
        generatedAt: activePlan.generatedAt,
        lastUpdatedAt: activePlan.lastUpdatedAt,
        lastRecalculationReason: activePlan.lastRecalculationReason ?? null,
      },
      planningDate: activePlan.planningDate,
      timezone: activePlan.timezone,
      timezoneOffsetMinutes: activePlan.timezoneOffsetMinutes,
      mode: activePlan.planningMode as PlanningMode,
      planRevision: activePlan.planRevision,
      generatedAt: activePlan.generatedAt,
      workdayCapacityMinutes: activePlan.workdayCapacityMinutes,
      plannedBreakMinutes: activePlan.plannedBreakMinutes,
      summary: {
        actionableCount: context.actionableCandidates.length,
        plannedCount: remainingTasks.length + completedTasks.length,
        completedTodayCount: completedTasks.length,
        remainingCount: remainingTasks.length,
        blockedCount: blockedTasks.length,
        deferredCount: deferredTasks.length,
        highPriorityCount,
        slaCriticalCount,
        slaRiskCount: activePlan.slaRiskCount ?? 0,
        reworkCount,
        estimatedStraightLineDistanceMeters: activePlan.estimatedStraightLineDistanceMeters ?? 0,
        estimatedRoadDistanceMeters: activePlan.estimatedRoadDistanceMeters ?? null,
        estimatedTravelMinutes: activePlan.estimatedTravelMinutes ?? 0,
        travelEstimateSource: activePlan.travelEstimateSource ?? 'straight_line_approx',
        estimatedWorkMinutes: activePlan.estimatedWorkMinutes ?? 0,
        capacityOverflowMinutes: activePlan.capacityOverflowMinutes ?? 0,
        recordedVisitsTodayCount: context.recordedVisitsTodayCount,
      },
      orderedTasks: hydratedTasks,
      activeVisitTask,
      recommendedUpcomingTask,
      recommendedNextTask,
      hasManualDeviation,
      needsRecalculation,
      recalculationPrompt,
      driftReasons,
      unitOfficerGuidance: activePlan.unitOfficerGuidance ?? [],
      manualAdjustments: sortedAdjustments,
    };
  },
});

async function persistDailyPlanForOfficer(
  ctx: any,
  params: {
    officer: any;
    mode: PlanningMode;
    origin: Coordinates | null;
    workdayCapacityMinutes?: number;
    timezoneOffsetMinutes?: number;
    expectedRevision?: number;
    keepManualOverrides: boolean;
    keepManualSequence?: boolean;
    appendHistoryAction?: string;
    reason: string;
  }
) {
  const nowMs = Date.now();
  const context = await collectFieldOfficerPlanningContext(
    ctx,
    params.officer,
    nowMs,
    params.timezoneOffsetMinutes
  );

  const capacity =
    typeof params.workdayCapacityMinutes === 'number' &&
    Number.isFinite(params.workdayCapacityMinutes)
      ? Math.max(
          PLANNING_CAPACITY_CONFIG.MIN_CAPACITY_MINUTES,
          Math.min(PLANNING_CAPACITY_CONFIG.MAX_CAPACITY_MINUTES, Math.round(params.workdayCapacityMinutes))
        )
      : PLANNING_CAPACITY_CONFIG.DEFAULT_NET_CAPACITY_MINUTES;

  const { activePlan, extraActivePlans, latestRevision } = await ensureSingleActiveDailyPlan(
    ctx,
    params.officer._id,
    context.dateInfo.planningDate
  );

  if (
    typeof params.expectedRevision === 'number' &&
    activePlan &&
    activePlan.planRevision !== params.expectedRevision
  ) {
    throw new ConvexError(
      'CONCURRENT_PLAN_UPDATE: Your daily work plan was updated elsewhere. Refresh to load the latest revision.'
    );
  }

  const effectiveOrigin =
    params.origin ??
    (activePlan?.originCoordinates
      ? parseCoordinates(activePlan.originCoordinates.latitude, activePlan.originCoordinates.longitude)
      : null);

  const modeChanged = Boolean(activePlan && activePlan.planningMode !== params.mode);
  const preserveSeq =
    typeof params.keepManualSequence === 'boolean'
      ? params.keepManualSequence
      : params.keepManualOverrides && !modeChanged;

  const payload = buildOrderedPlanPayload({
    candidates: context.actionableCandidates,
    completedTodayCandidates: context.completedTodayCandidates,
    liveIssueMap: context.liveIssueMap,
    mode: params.mode,
    origin: effectiveOrigin,
    nowMs,
    startOfDayMs: context.dateInfo.startOfDayMs,
    workdayCapacityMinutes: capacity,
    existingPlan: activePlan,
    keepManualOverrides: params.keepManualOverrides,
    keepManualSequence: preserveSeq,
  });

  // Preserve historical plan adjustment timeline (never erase past audit trail on reset!)
  const preservedHistory = Array.isArray(activePlan?.manualAdjustments)
    ? activePlan.manualAdjustments.slice(-49)
    : [];
  const nextHistory = params.appendHistoryAction
    ? [
        ...preservedHistory,
        {
          adjustedByUserId: params.officer.userId,
          adjustedByRole: 'field_officer' as const,
          action: params.appendHistoryAction,
          officerName: params.officer.fullName,
          reason: params.reason,
          adjustedAt: nowMs,
        },
      ]
    : preservedHistory;

  // Supersede previous active plan(s) so only ONE active daily plan exists per officer + date
  if (activePlan) {
    await ctx.db.patch(activePlan._id, {
      status: 'superseded',
      lastUpdatedAt: nowMs,
    });
  }
  for (const extra of extraActivePlans) {
    await ctx.db.patch(extra._id, {
      status: 'superseded',
      lastUpdatedAt: nowMs,
    });
  }

  const newRevision = latestRevision + 1;
  const planId = await ctx.db.insert('fieldOfficerWorkPlans', {
    fieldOfficerId: params.officer._id,
    fieldOfficerUserId: params.officer.userId,
    unitOfficerId: resolveOfficerUnitId(params.officer),
    city: params.officer.city,
    department: params.officer.department,
    planningDate: context.dateInfo.planningDate,
    timezone: context.dateInfo.timezone,
    timezoneOffsetMinutes: context.dateInfo.timezoneOffsetMinutes,
    planningMode: params.mode,
    planRevision: newRevision,
    algorithmVersion: TASK_PLANNER_ALGORITHM_VERSION,
    status: 'active',
    workdayCapacityMinutes: capacity,
    plannedBreakMinutes: PLANNING_CAPACITY_CONFIG.DEFAULT_BREAK_MINUTES,
    originCoordinates: effectiveOrigin ?? undefined,
    orderedTasks: payload.orderedTasks,
    issueIds: payload.issueIds,
    estimatedStraightLineDistanceMeters: payload.estimatedStraightLineDistanceMeters,
    estimatedRoadDistanceMeters: payload.estimatedRoadDistanceMeters,
    estimatedTravelMinutes: payload.estimatedTravelMinutes,
    travelEstimateSource: payload.travelEstimateSource,
    routePolyline: payload.routePolyline,
    estimatedWorkMinutes: payload.estimatedWorkMinutes,
    totalPlannedCount: payload.totalPlannedCount,
    completedTodayCount: payload.completedTodayCount,
    deferredCount: payload.deferredCount,
    blockedCount: payload.blockedCount,
    slaRiskCount: payload.slaRiskCount,
    capacityOverflowMinutes: payload.capacityOverflowMinutes,
    manualAdjustments: nextHistory.length > 0 ? nextHistory : undefined,
    unitOfficerGuidance: activePlan?.unitOfficerGuidance,
    needsRecalculation: false,
    recalculationPrompt: undefined,
    generatedAt: nowMs,
    lastUpdatedAt: nowMs,
    lastRecalculationReason: params.reason,
  });

  await createAuditLog(ctx, {
    performedByUserId: params.officer.userId,
    performerRole: 'field_officer',
    action: activePlan ? 'DAILY_WORK_PLAN_REFRESHED' : 'DAILY_WORK_PLAN_GENERATED',
    actionCategory: 'planning',
    affectedEntityType: 'fieldOfficerWorkPlan',
    affectedEntityId: planId,
    city: params.officer.city,
    department: params.officer.department,
    newValue: {
      planningDate: context.dateInfo.planningDate,
      mode: params.mode,
      revision: newRevision,
      plannedCount: payload.totalPlannedCount,
    },
    reason: params.reason,
    source: 'mobile',
  });

  return {
    planId,
    revision: newRevision,
    planningDate: context.dateInfo.planningDate,
  };
}

export const generateFieldOfficerDailyPlan = mutation({
  args: {
    userId: v.id('users'),
    mode: v.optional(planningModeValidator),
    originLatitude: v.optional(v.number()),
    originLongitude: v.optional(v.number()),
    workdayCapacityMinutes: v.optional(v.number()),
    timezoneOffsetMinutes: v.optional(v.number()),
    expectedRevision: v.optional(v.number()),
    recalculateReason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    return persistDailyPlanForOfficer(ctx, {
      officer,
      mode: normalizePlanningMode(args.mode),
      origin: parseOriginCoordinates(args.originLatitude, args.originLongitude),
      workdayCapacityMinutes: args.workdayCapacityMinutes,
      timezoneOffsetMinutes: args.timezoneOffsetMinutes,
      expectedRevision: args.expectedRevision,
      keepManualOverrides: true,
      reason: args.recalculateReason?.trim() || 'Generated daily work plan',
    });
  },
});

export const saveFieldOfficerDailyPlan = mutation({
  args: {
    userId: v.id('users'),
    mode: v.optional(planningModeValidator),
    originLatitude: v.optional(v.number()),
    originLongitude: v.optional(v.number()),
    workdayCapacityMinutes: v.optional(v.number()),
    timezoneOffsetMinutes: v.optional(v.number()),
    expectedRevision: v.optional(v.number()),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    return persistDailyPlanForOfficer(ctx, {
      officer,
      mode: normalizePlanningMode(args.mode),
      origin: parseOriginCoordinates(args.originLatitude, args.originLongitude),
      workdayCapacityMinutes: args.workdayCapacityMinutes,
      timezoneOffsetMinutes: args.timezoneOffsetMinutes,
      expectedRevision: args.expectedRevision,
      keepManualOverrides: true,
      reason: args.reason?.trim() || 'Saved daily work plan settings',
    });
  },
});

export const refreshFieldOfficerDailyPlan = mutation({
  args: {
    userId: v.id('users'),
    mode: v.optional(planningModeValidator),
    originLatitude: v.optional(v.number()),
    originLongitude: v.optional(v.number()),
    workdayCapacityMinutes: v.optional(v.number()),
    timezoneOffsetMinutes: v.optional(v.number()),
    expectedRevision: v.optional(v.number()),
    clearManualOverrides: v.optional(v.boolean()),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    return persistDailyPlanForOfficer(ctx, {
      officer,
      mode: normalizePlanningMode(args.mode),
      origin: parseOriginCoordinates(args.originLatitude, args.originLongitude),
      workdayCapacityMinutes: args.workdayCapacityMinutes,
      timezoneOffsetMinutes: args.timezoneOffsetMinutes,
      expectedRevision: args.expectedRevision,
      keepManualOverrides: args.clearManualOverrides !== true,
      reason: args.reason?.trim() || 'Officer refreshed daily work plan',
    });
  },
});

export const updatePlannedTaskOrder = mutation({
  args: {
    userId: v.id('users'),
    planId: v.id('fieldOfficerWorkPlans'),
    issueId: v.id('issues'),
    action: v.union(
      v.literal('move_up'),
      v.literal('move_down'),
      v.literal('pin'),
      v.literal('unpin'),
      v.literal('set_duration'),
      v.literal('restore_recommended')
    ),
    manualEstimatedWorkMinutes: v.optional(v.number()),
    reason: v.optional(v.string()),
    expectedRevision: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const plan = await ctx.db.get(args.planId);
    if (!plan || plan.fieldOfficerId !== officer._id || plan.status !== 'active') {
      throw new ConvexError('Active work plan not found for your account.');
    }

    if (
      typeof args.expectedRevision === 'number' &&
      plan.planRevision !== args.expectedRevision
    ) {
      throw new ConvexError(
        'CONCURRENT_PLAN_UPDATE: Your plan was modified. Please refresh before reordering.'
      );
    }

    const nowMs = Date.now();
    if (args.action === 'restore_recommended') {
      if (!hasMeaningfulPlanDeviation(plan.orderedTasks ?? [])) {
        return {
          updated: false,
          changed: false,
          planId: plan._id,
          revision: plan.planRevision,
          reasonCode: 'ALREADY_RECOMMENDED',
          message: 'Your work plan already matches the recommended sequence.',
          warningShown: null,
        };
      }
      const restored = await persistDailyPlanForOfficer(ctx, {
        officer,
        mode: plan.planningMode,
        origin: plan.originCoordinates ?? null,
        workdayCapacityMinutes: plan.workdayCapacityMinutes,
        timezoneOffsetMinutes: plan.timezoneOffsetMinutes,
        expectedRevision: plan.planRevision,
        keepManualOverrides: false,
        keepManualSequence: false,
        appendHistoryAction: 'restore_recommended',
        reason: args.reason?.trim() || 'Restored recommended optimized sequence',
      });
      return {
        updated: true,
        changed: true,
        planId: restored.planId,
        revision: restored.revision,
        reasonCode: 'RESTORED',
        message: 'Recommended sequence restored.',
        warningShown: null,
      };
    }

    const tasks = [...(plan.orderedTasks ?? [])];
    const activeStops = tasks.filter((t) => t.bucket === 'in_progress' || t.bucket === 'upcoming');
    const nonActiveStops = tasks.filter(
      (t) => t.bucket !== 'in_progress' && t.bucket !== 'upcoming'
    );

    const stopIndex = activeStops.findIndex((t) => String(t.issueId) === String(args.issueId));
    if (stopIndex === -1) {
      throw new ConvexError('Issue is not in your active planned stop list.');
    }

    const context = await collectFieldOfficerPlanningContext(
      ctx,
      officer,
      nowMs,
      plan.timezoneOffsetMinutes
    );
    const activeVisitIssueId = context.activeVisit ? String(context.activeVisit.issueId) : null;
    const activeVisitAtZero = Boolean(
      activeVisitIssueId && String(activeStops[0]?.issueId) === activeVisitIssueId
    );
    const minMovableIdx = activeVisitAtZero ? 1 : 0;

    const targetStop = activeStops[stopIndex];
    const liveIssue = context.liveIssueMap.get(String(args.issueId));
    const targetCand = context.actionableCandidates.find((c) => c.issueId === String(args.issueId));
    const previousPosition = stopIndex + 1;
    let newPosition = previousPosition;
    let previousDurationMinutes: number | undefined;
    let newDurationMinutes: number | undefined;
    let warningShown: string | undefined;
    let lockSequence = Boolean(targetStop.manualSequenceLocked);
    let actionMessage = 'Work plan updated.';

    if (args.action === 'set_duration') {
      if (
        typeof args.manualEstimatedWorkMinutes !== 'number' ||
        !Number.isFinite(args.manualEstimatedWorkMinutes) ||
        args.manualEstimatedWorkMinutes < 10 ||
        args.manualEstimatedWorkMinutes > 360
      ) {
        throw new ConvexError('Estimated work duration must be between 10 and 360 minutes.');
      }
      const mins = Math.round(args.manualEstimatedWorkMinutes);
      if (mins === Math.round(targetStop.estimatedWorkMinutes ?? 0)) {
        return {
          updated: false,
          changed: false,
          planId: plan._id,
          revision: plan.planRevision,
          reasonCode: 'UNCHANGED_DURATION',
          message: 'Estimated work duration is unchanged.',
          warningShown: null,
        };
      }
      previousDurationMinutes = Math.round(targetStop.estimatedWorkMinutes ?? 0);
      newDurationMinutes = mins;
      const insp = Math.min(targetStop.estimatedInspectionMinutes ?? 10, Math.round(mins * 0.3));
      activeStops[stopIndex] = {
        ...targetStop,
        manualEstimatedWorkMinutes: mins,
        estimatedInspectionMinutes: insp,
        estimatedRepairMinutes: Math.max(5, mins - insp),
        estimatedWorkMinutes: mins,
        durationConfidence: 'template_adjusted',
        durationBasisLabel: 'Officer adjusted work estimate (approx.)',
      };
      actionMessage = `Estimated work duration updated to ${mins} min.`;
    } else if (args.action === 'pin' || args.action === 'unpin') {
      const pinned = args.action === 'pin';
      if (pinned) {
        if (activeVisitIssueId && String(args.issueId) === activeVisitIssueId) {
          return {
            updated: false,
            changed: false,
            planId: plan._id,
            revision: plan.planRevision,
            reasonCode: 'ACTIVE_VISIT_LOCKED',
            message: 'The current site visit is already first.',
            warningShown: null,
          };
        }
        // Protect urgent Tier 1 issues: pinned task moves to front of movable stops matching tier rules
        let dest = minMovableIdx;
        if ((targetStop.urgencyTier ?? 3) > 1) {
          while (dest < activeStops.length && (activeStops[dest]?.urgencyTier ?? 3) === 1) {
            dest++;
          }
        }
        const safeDest = Math.min(dest, stopIndex);
        const alreadyPinnedInPlace = Boolean(targetStop.pinnedByOfficer) && stopIndex <= safeDest;
        if (alreadyPinnedInPlace) {
          return {
            updated: false,
            changed: false,
            planId: plan._id,
            revision: plan.planRevision,
            reasonCode: 'ALREADY_PINNED',
            message: 'This task is already pinned at its highest available position.',
            warningShown: null,
          };
        }
        activeStops[stopIndex] = {
          ...targetStop,
          pinnedByOfficer: true,
          manualSequenceLocked: true,
        };
        if (stopIndex > safeDest) {
          const [moved] = activeStops.splice(stopIndex, 1);
          activeStops.splice(safeDest, 0, moved);
          newPosition = safeDest + 1;
        }
        lockSequence = true;
        actionMessage = 'Task pinned to your work plan.';
      } else {
        if (!targetStop.pinnedByOfficer) {
          return {
            updated: false,
            changed: false,
            planId: plan._id,
            revision: plan.planRevision,
            reasonCode: 'NOT_PINNED',
            message: 'This task is not pinned.',
            warningShown: null,
          };
        }
        activeStops[stopIndex] = { ...targetStop, pinnedByOfficer: false };
        actionMessage = 'Task unpinned from your work plan.';
      }
    } else if (args.action === 'move_up') {
      if (activeVisitIssueId && String(args.issueId) === activeVisitIssueId) {
        return {
          updated: false,
          changed: false,
          planId: plan._id,
          revision: plan.planRevision,
          reasonCode: 'ACTIVE_VISIT_LOCKED',
          message: 'The current site visit must remain first.',
          warningShown: null,
        };
      }
      if (stopIndex <= minMovableIdx) {
        return {
          updated: false,
          changed: false,
          planId: plan._id,
          revision: plan.planRevision,
          reasonCode: activeVisitAtZero && stopIndex === 1 ? 'ACTIVE_VISIT_LOCKED' : 'ALREADY_AT_TOP',
          message:
            activeVisitAtZero && stopIndex === 1
              ? 'The current site visit must remain first.'
              : 'This task is already at the highest available position.',
          warningShown: null,
        };
      }
      const prevStop = activeStops[stopIndex - 1];
      if ((prevStop?.urgencyTier ?? 3) === 1 && (targetStop.urgencyTier ?? 3) > 1) {
        return {
          updated: false,
          changed: false,
          planId: plan._id,
          revision: plan.planRevision,
          reasonCode: 'URGENT_ISSUE_PROTECTED',
          message: 'This task cannot be moved ahead of an urgent issue.',
          warningShown: null,
        };
      }
      const [moved] = activeStops.splice(stopIndex, 1);
      activeStops.splice(stopIndex - 1, 0, { ...moved, manualSequenceLocked: true });
      newPosition = stopIndex; // 1-based of (stopIndex - 1)
      lockSequence = true;
      actionMessage = 'Task moved successfully.';
    } else if (args.action === 'move_down') {
      if (activeVisitIssueId && String(args.issueId) === activeVisitIssueId) {
        return {
          updated: false,
          changed: false,
          planId: plan._id,
          revision: plan.planRevision,
          reasonCode: 'ACTIVE_VISIT_LOCKED',
          message: 'The current site visit must remain first.',
          warningShown: null,
        };
      }
      if (stopIndex >= activeStops.length - 1) {
        return {
          updated: false,
          changed: false,
          planId: plan._id,
          revision: plan.planRevision,
          reasonCode: 'ALREADY_AT_BOTTOM',
          message: 'This task is already at the lowest available position.',
          warningShown: null,
        };
      }
      const nextStop = activeStops[stopIndex + 1];
      if ((targetStop.urgencyTier ?? 3) === 1 && (nextStop?.urgencyTier ?? 3) > 1) {
        warningShown = 'Warning: Moving an urgent task later increases SLA breach risk.';
      } else if (targetCand) {
        const scoredTarget = scorePlanningCandidate(targetCand, {
          mode: plan.planningMode,
          nowMs,
        });
        const nextItem = context.actionableCandidates.find(
          (c) => c.issueId === String(nextStop.issueId)
        );
        const preceding = nextItem
          ? [scorePlanningCandidate(nextItem, { mode: plan.planningMode, nowMs })]
          : [];
        const check = validateManualPlanDeviation({
          action: 'reorder',
          target: scoredTarget,
          precedingCandidates: preceding,
          reason: args.reason,
        });
        if (check.warning) {
          warningShown = check.warning;
        }
      }
      const [moved] = activeStops.splice(stopIndex, 1);
      activeStops.splice(stopIndex + 1, 0, { ...moved, manualSequenceLocked: true });
      newPosition = stopIndex + 2; // 1-based of (stopIndex + 1)
      lockSequence = true;
      actionMessage = 'Task moved successfully.';
    }

    if (lockSequence) {
      for (let i = 0; i < activeStops.length; i++) {
        activeStops[i] = { ...activeStops[i], manualSequenceLocked: true };
      }
    }

    const originCoords = plan.originCoordinates
      ? parseCoordinates(plan.originCoordinates.latitude, plan.originCoordinates.longitude)
      : null;
    const recomputed = recomputeActiveStopMetrics({
      activeStops,
      origin: originCoords,
      liveIssueMap: context.liveIssueMap,
      nowMs,
      workdayCapacityMinutes: plan.workdayCapacityMinutes,
    });

    const newRevision = (plan.planRevision ?? 1) + 1;
    const adjEntry = {
      adjustedByUserId: officer.userId,
      adjustedByRole: 'field_officer' as const,
      action: args.action,
      issueId: args.issueId,
      issueCode: liveIssue?.issueCode ?? targetStop.issueCode,
      issueTitle: liveIssue?.title ?? undefined,
      previousPosition:
        args.action === 'move_up' || args.action === 'move_down' || args.action === 'pin'
          ? previousPosition
          : undefined,
      newPosition:
        args.action === 'move_up' || args.action === 'move_down' || args.action === 'pin'
          ? newPosition
          : undefined,
      previousDurationMinutes,
      newDurationMinutes,
      officerName: officer.fullName,
      reason: args.reason?.trim() || undefined,
      warningShown,
      adjustedAt: nowMs,
    };

    const existingAdj = Array.isArray(plan.manualAdjustments) ? plan.manualAdjustments.slice(-49) : [];

    await ctx.db.patch(plan._id, {
      planRevision: newRevision,
      orderedTasks: [...recomputed.stops, ...nonActiveStops],
      estimatedStraightLineDistanceMeters: recomputed.totalStraightMeters,
      estimatedRoadDistanceMeters: undefined,
      estimatedTravelMinutes: recomputed.totalTravelMins,
      travelEstimateSource: 'straight_line_approx',
      routePolyline: undefined,
      estimatedWorkMinutes: recomputed.totalWorkMins,
      slaRiskCount: recomputed.slaRiskCount,
      capacityOverflowMinutes: recomputed.capacityOverflowMinutes,
      manualAdjustments: [...existingAdj, adjEntry],
      lastUpdatedAt: nowMs,
      lastRecalculationReason: `Manual adjustment: ${args.action}`,
    });

    await createAuditLog(ctx, {
      performedByUserId: officer.userId,
      performerRole: 'field_officer',
      action: 'WORK_PLAN_MANUALLY_ADJUSTED',
      actionCategory: 'planning',
      affectedEntityType: 'fieldOfficerWorkPlan',
      affectedEntityId: plan._id,
      issueId: args.issueId,
      issueCode: liveIssue?.issueCode ?? targetStop.issueCode,
      city: officer.city,
      department: officer.department,
      reason: args.reason?.trim() || warningShown || actionMessage,
      source: 'mobile',
    });

    return {
      updated: true,
      changed: true,
      planId: plan._id,
      revision: newRevision,
      reasonCode: 'UPDATED',
      message: actionMessage,
      warningShown: warningShown ?? null,
    };
  },
});

export const deferPlannedTask = mutation({
  args: {
    userId: v.id('users'),
    planId: v.id('fieldOfficerWorkPlans'),
    issueId: v.id('issues'),
    defer: v.boolean(),
    reason: v.optional(v.string()),
    expectedRevision: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const plan = await ctx.db.get(args.planId);
    if (!plan || plan.fieldOfficerId !== officer._id || plan.status !== 'active') {
      throw new ConvexError('Active work plan not found for your account.');
    }

    if (
      typeof args.expectedRevision === 'number' &&
      plan.planRevision !== args.expectedRevision
    ) {
      throw new ConvexError(
        'CONCURRENT_PLAN_UPDATE: Your work plan was modified elsewhere. Refresh before continuing.'
      );
    }

    const nowMs = Date.now();
    const context = await collectFieldOfficerPlanningContext(
      ctx,
      officer,
      nowMs,
      plan.timezoneOffsetMinutes
    );

    const candidate = context.actionableCandidates.find((c) => c.issueId === String(args.issueId));
    if (!candidate) {
      throw new ConvexError('Issue is not eligible in your current actionable workload.');
    }

    if (args.defer) {
      const scored = scorePlanningCandidate(candidate, {
        mode: plan.planningMode,
        origin: plan.originCoordinates ?? null,
        nowMs,
      });
      const check = validateManualPlanDeviation({
        action: 'defer',
        target: scored,
        reason: args.reason,
      });
      if (!check.allowed) {
        throw new ConvexError(check.blockingError || 'Cannot defer this task right now.');
      }
    }

    const existingTarget = (plan.orderedTasks ?? []).find(
      (t: any) => String(t.issueId) === String(args.issueId)
    );
    if (Boolean(existingTarget?.deferredByOfficer) === args.defer) {
      return {
        planId: plan._id,
        revision: plan.planRevision,
        planningDate: plan.planningDate,
      };
    }

    const updatedTasks = (plan.orderedTasks ?? []).map((t: any) =>
      String(t.issueId) === String(args.issueId)
        ? {
            ...t,
            deferredByOfficer: args.defer,
            deferReason: args.defer ? args.reason?.trim() || 'Deferred by officer' : undefined,
            pinnedByOfficer: args.defer ? false : t.pinnedByOfficer,
          }
        : t
    );

    // Temporarily patch defer state then regenerate clean sequence keeping manual overrides
    const adjEntry = {
      adjustedByUserId: officer.userId,
      adjustedByRole: 'field_officer' as const,
      action: args.defer ? 'defer_task' : 'restore_deferred_task',
      issueId: args.issueId,
      issueCode: candidate.issueCode,
      issueTitle: candidate.title,
      officerName: officer.fullName,
      reason: args.reason?.trim() || undefined,
      adjustedAt: nowMs,
    };
    const existingAdj = Array.isArray(plan.manualAdjustments) ? plan.manualAdjustments.slice(-49) : [];

    await ctx.db.patch(plan._id, {
      orderedTasks: updatedTasks,
      manualAdjustments: [...existingAdj, adjEntry],
      lastUpdatedAt: nowMs,
    });

    return persistDailyPlanForOfficer(ctx, {
      officer,
      mode: plan.planningMode,
      origin: plan.originCoordinates ?? null,
      workdayCapacityMinutes: plan.workdayCapacityMinutes,
      timezoneOffsetMinutes: plan.timezoneOffsetMinutes,
      keepManualOverrides: true,
      keepManualSequence: true,
      reason: args.defer
        ? `Deferred task ${candidate.issueCode}`
        : `Restored task ${candidate.issueCode} to plan`,
    });
  },
});

export const acknowledgePlanGuidance = mutation({
  args: {
    userId: v.id('users'),
    planId: v.id('fieldOfficerWorkPlans'),
    guidanceId: v.string(),
  },
  handler: async (ctx, args) => {
    const { officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const plan = await ctx.db.get(args.planId);
    if (!plan || plan.fieldOfficerId !== officer._id) {
      throw new ConvexError('Work plan not found for your account.');
    }

    const nowMs = Date.now();
    const updated = (plan.unitOfficerGuidance ?? []).map((g: any) =>
      g.guidanceId === args.guidanceId ? { ...g, acknowledgedAt: g.acknowledgedAt ?? nowMs } : g
    );

    await ctx.db.patch(plan._id, {
      unitOfficerGuidance: updated,
      lastUpdatedAt: nowMs,
    });

    return { success: true };
  },
});

/**
 * Unit Officer team planning monitor: returns authorized supervised Field Officers,
 * workload & capacity metrics, planned sequences alongside recorded site visits,
 * deferred items, and deviation logs. Never exposes background location streams.
 */
export const getUnitOfficerFieldPlans = query({
  args: {
    userId: v.id('users'),
    planningDate: v.optional(v.string()),
    timezoneOffsetMinutes: v.optional(v.number()),
    fieldOfficerId: v.optional(v.id('fieldOfficers')),
  },
  handler: async (ctx, args) => {
    const { officer: unitOfficer } = await resolveApprovedUnitOfficer(ctx, args.userId);
    const nowMs = Date.now();
    const dateInfo = getOperationalPlanningDate(nowMs, args.timezoneOffsetMinutes);
    const targetDate = args.planningDate || dateInfo.planningDate;

    const [byUnitList, directList] = await Promise.all([
      ctx.db
        .query('fieldOfficers')
        .withIndex('by_unit_officer', (q: any) => q.eq('reportingUnitOfficerId', unitOfficer._id))
        .collect(),
      Promise.all((unitOfficer.assignedFieldOfficers ?? []).map((id: Id<'fieldOfficers'>) => ctx.db.get(id))),
    ]);

    const officerMap = new Map<string, any>();
    for (const fo of [...byUnitList, ...directList]) {
      if (fo && fo.accountApproved) {
        officerMap.set(String(fo._id), fo);
      }
    }

    if (args.fieldOfficerId && !officerMap.has(String(args.fieldOfficerId))) {
      throw new ConvexError('Unauthorized: Field Officer is outside your supervision scope.');
    }

    const targetOfficers = args.fieldOfficerId
      ? [officerMap.get(String(args.fieldOfficerId))].filter(Boolean)
      : Array.from(officerMap.values());

    const officerSummaries = await Promise.all(
      targetOfficers.map(async (fo: any) => {
        const context = await collectFieldOfficerPlanningContext(
          ctx,
          fo,
          nowMs,
          args.timezoneOffsetMinutes
        );
        const { activePlan } = await ensureSingleActiveDailyPlan(ctx, fo._id, targetDate);

        // Fetch ALL active visits (including prior-day ongoing) + recent visits in operational day
        const [activeOfficerVisits, recentOfficerVisits] = await Promise.all([
          ctx.db
            .query('fieldVisits')
            .withIndex('by_officer_status', (q: any) =>
              q.eq('fieldOfficerId', fo._id).eq('status', 'active')
            )
            .collect(),
          ctx.db
            .query('fieldVisits')
            .withIndex('by_officer', (q: any) => q.eq('fieldOfficerId', fo._id))
            .order('desc')
            .take(100),
        ]);

        const visitMap = new Map<string, any>();
        for (const v of [...activeOfficerVisits, ...recentOfficerVisits]) {
          if (!v || v.status === 'cancelled') continue;
          const checkedInToday =
            typeof v.checkInTime === 'number' && v.checkInTime >= dateInfo.startOfDayMs;
          const checkedOutToday =
            v.status === 'completed' &&
            typeof v.checkOutTime === 'number' &&
            v.checkOutTime >= dateInfo.startOfDayMs;
          if (v.status === 'active' || checkedInToday || checkedOutToday) {
            visitMap.set(String(v._id), v);
          }
        }
        const relevantVisits = Array.from(visitMap.values()).sort((a: any, b: any) => {
          if (a.status === 'active' && b.status !== 'active') return -1;
          if (b.status === 'active' && a.status !== 'active') return 1;
          return (b.checkInTime ?? 0) - (a.checkInTime ?? 0);
        });
        const activeVisitIssueId = context.activeVisit ? String(context.activeVisit.issueId) : null;

        let orderedStops: any[] = [];
        let estimatedTravelMeters = 0;
        let estimatedWorkMinutes = 0;
        let estimatedTravelMinutes = 0;
        let capacityOverflowMinutes = 0;
        let capacityMinutes = PLANNING_CAPACITY_CONFIG.DEFAULT_NET_CAPACITY_MINUTES;
        let completedPlannedCount = context.completedTodayCandidates.length;
        let deferredCount = 0;
        let blockedCount = 0;
        let slaRiskCount = 0;

        if (activePlan) {
          const { hydratedTasks } = hydratePlanTasksWithLiveIssues(
            activePlan.orderedTasks ?? [],
            context.liveIssueMap,
            context.checklistSummaryByIssueId,
            context.activeVisit,
            dateInfo.startOfDayMs
          );
          orderedStops = hydratedTasks;
          estimatedTravelMeters = activePlan.estimatedStraightLineDistanceMeters ?? 0;
          estimatedWorkMinutes = activePlan.estimatedWorkMinutes ?? 0;
          estimatedTravelMinutes = activePlan.estimatedTravelMinutes ?? 0;
          capacityMinutes = activePlan.workdayCapacityMinutes ?? capacityMinutes;
          capacityOverflowMinutes = activePlan.capacityOverflowMinutes ?? 0;
          completedPlannedCount = hydratedTasks.filter((t) => t.bucket === 'completed_today').length;
          deferredCount = hydratedTasks.filter((t) => t.bucket === 'deferred').length;
          blockedCount = hydratedTasks.filter((t) => t.bucket === 'blocked').length;
          slaRiskCount = hydratedTasks.filter((t) => t.atSlaRisk).length;
        } else {
          const preview = buildOrderedPlanPayload({
            candidates: context.actionableCandidates,
            completedTodayCandidates: context.completedTodayCandidates,
            liveIssueMap: context.liveIssueMap,
            mode: 'balanced',
            origin: null,
            nowMs,
            startOfDayMs: dateInfo.startOfDayMs,
            workdayCapacityMinutes: capacityMinutes,
          });
          const { hydratedTasks } = hydratePlanTasksWithLiveIssues(
            preview.orderedTasks,
            context.liveIssueMap,
            context.checklistSummaryByIssueId,
            context.activeVisit,
            dateInfo.startOfDayMs
          );
          orderedStops = hydratedTasks;
          estimatedTravelMeters = preview.estimatedStraightLineDistanceMeters;
          estimatedWorkMinutes = preview.estimatedWorkMinutes;
          estimatedTravelMinutes = preview.estimatedTravelMinutes;
          capacityOverflowMinutes = preview.capacityOverflowMinutes;
          deferredCount = preview.deferredCount;
          blockedCount = preview.blockedCount;
          slaRiskCount = preview.slaRiskCount;
        }

        const criticalAndSlaRiskCount = context.actionableCandidates.filter((c) => {
          const p = normalizeIssuePriorityKey(c.priority);
          const nearSla =
            Boolean(c.slaBreached) ||
            (typeof c.slaDeadline === 'number' && c.slaDeadline - nowMs <= 12 * 3_600_000);
          return p === 'critical' || nearSla;
        }).length;

        const remainingWorkloadCount = orderedStops.filter(
          (t) => t.bucket === 'in_progress' || t.bucket === 'upcoming'
        ).length;
        const plannedTasksCount = remainingWorkloadCount + completedPlannedCount;
        const utilizationPercent = Math.round(
          ((estimatedWorkMinutes + estimatedTravelMinutes) / Math.max(1, capacityMinutes)) * 100
        );

        const recordedVisitsToday = await Promise.all(
          relevantVisits.map(async (v: any) => {
            const issue = context.liveIssueMap.get(String(v.issueId)) ?? (await ctx.db.get(v.issueId));
            const effective = resolveEffectiveVisitVerification(v);
            const startedPriorDay =
              typeof v.checkInTime === 'number' && v.checkInTime < dateInfo.startOfDayMs;
            return {
              visitId: v._id,
              issueId: v.issueId,
              issueCode: issue?.issueCode ?? 'Unknown',
              issueTitle: issue?.title ?? 'Issue',
              status: v.status,
              visitPurpose: v.visitPurpose ?? 'legacy',
              visitOutcome: v.visitOutcome ?? null,
              checkInTime: v.checkInTime,
              checkOutTime: v.checkOutTime ?? null,
              durationMs: v.duration ?? null,
              startedPriorDay,
              verificationStatus: v.verificationStatus ?? 'verified',
              effectiveVerificationLabel: getVisitLocationVerificationBadgeLabel(v),
              hasPendingReview: effective.hasPendingReview,
              isExceptionApproved:
                effective.isCompliantForVisit && effective.requiresExceptionReview,
            };
          })
        );

        const activeVisitsCount = recordedVisitsToday.filter((v) => v.status === 'active').length;
        const checkedInTodayCount = recordedVisitsToday.filter((v) => !v.startedPriorDay).length;

        // Enrich historical manual adjustments cleanly (newest-first, fallback safe for older entries)
        const enrichedAdjustments = await Promise.all(
          [...(activePlan?.manualAdjustments ?? [])]
            .reverse()
            .sort((a: any, b: any) => (b.adjustedAt ?? 0) - (a.adjustedAt ?? 0))
            .map(async (adj: any) => {
              let issueCode = adj.issueCode;
              let issueTitle = adj.issueTitle;
              if ((!issueCode || !issueTitle) && adj.issueId) {
                const iss =
                  context.liveIssueMap.get(String(adj.issueId)) ?? (await ctx.db.get(adj.issueId));
                if (iss) {
                  issueCode = issueCode || iss.issueCode;
                  issueTitle = issueTitle || iss.title;
                }
              }
              return {
                ...adj,
                issueCode: issueCode ?? undefined,
                issueTitle: issueTitle ?? undefined,
                officerName: adj.officerName ?? fo.fullName,
              };
            })
        );

        return {
          fieldOfficerId: fo._id,
          fieldOfficerUserId: fo.userId,
          fullName: fo.fullName,
          department: fo.department,
          city: fo.city,
          rating: fo.rating ?? 0,
          hasActivePlan: Boolean(activePlan),
          planId: activePlan?._id ?? null,
          planRevision: activePlan?.planRevision ?? 0,
          planningMode: (activePlan?.planningMode ?? 'balanced') as PlanningMode,
          generatedAt: activePlan?.generatedAt ?? null,
          totalAssignedIssues: context.actionableCandidates.length + context.completedTodayCandidates.length,
          actionableCount: context.actionableCandidates.length,
          plannedTasksCount,
          completedPlannedCount,
          remainingWorkloadCount,
          criticalAndSlaRiskCount,
          slaRiskCount,
          blockedCount,
          deferredCount,
          estimatedTravelMeters,
          estimatedTravelMinutes,
          estimatedWorkMinutes,
          workdayCapacityMinutes: capacityMinutes,
          capacityOverflowMinutes,
          capacityUtilizationPercent: utilizationPercent,
          activeVisitIssueId,
          activeVisitsCount,
          checkedInTodayCount,
          recordedVisitsTodayCount: checkedInTodayCount,
          visibleVisitsCount: recordedVisitsToday.length,
          recordedVisitsToday,
          timezone: activePlan?.timezone ?? dateInfo.timezone,
          orderedStops,
          manualAdjustments: enrichedAdjustments,
          unitOfficerGuidance: activePlan?.unitOfficerGuidance ?? [],
        };
      })
    );

    return {
      planningDate: targetDate,
      timezone: dateInfo.timezone,
      officers: officerSummaries.sort((a, b) => b.criticalAndSlaRiskCount - a.criticalAndSlaRiskCount),
    };
  },
});

export const addUnitOfficerPlanGuidance = mutation({
  args: {
    userId: v.id('users'),
    fieldOfficerId: v.id('fieldOfficers'),
    issueId: v.optional(v.id('issues')),
    suggestedAction: v.union(
      v.literal('prioritize'),
      v.literal('sequence_change'),
      v.literal('instruction')
    ),
    message: v.string(),
    timezoneOffsetMinutes: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { user, officer: unitOfficer } = await resolveApprovedUnitOfficer(ctx, args.userId);
    const fo = await ctx.db.get(args.fieldOfficerId);
    if (!fo || !fo.accountApproved) {
      throw new ConvexError('Field Officer not found.');
    }

    const supervised =
      fo.reportingUnitOfficerId === unitOfficer._id ||
      (unitOfficer.assignedFieldOfficers ?? []).some((id: any) => String(id) === String(fo._id));
    if (!supervised) {
      throw new ConvexError('Unauthorized: Field Officer is outside your supervision scope.');
    }

    const message = args.message.trim();
    if (message.length < 3 || message.length > 400) {
      throw new ConvexError('Planning instruction must be between 3 and 400 characters.');
    }

    if (args.issueId) {
      const issue = await ctx.db.get(args.issueId);
      if (!issue || issue.assignedFieldOfficer !== fo.userId) {
        throw new ConvexError('Selected issue is not assigned to this Field Officer.');
      }
    }

    const nowMs = Date.now();
    const dateInfo = getOperationalPlanningDate(nowMs, args.timezoneOffsetMinutes);
    const { activePlan } = await ensureSingleActiveDailyPlan(ctx, fo._id, dateInfo.planningDate);

    let targetPlanId: Id<'fieldOfficerWorkPlans'>;
    if (activePlan?._id) {
      targetPlanId = activePlan._id;
    } else {
      const created = await persistDailyPlanForOfficer(ctx, {
        officer: fo,
        mode: 'balanced',
        origin: null,
        timezoneOffsetMinutes: args.timezoneOffsetMinutes,
        keepManualOverrides: true,
        reason: 'Initialized daily plan for Unit Officer guidance',
      });
      targetPlanId = created.planId;
    }

    const plan: any = await ctx.db.get(targetPlanId);
    const guidanceItem = {
      guidanceId: `guid_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
      unitOfficerUserId: user._id,
      unitOfficerName: unitOfficer.fullName,
      issueId: args.issueId,
      suggestedAction: args.suggestedAction,
      message,
      createdAt: nowMs,
    };

    const existingGuidance = Array.isArray(plan?.unitOfficerGuidance)
      ? plan.unitOfficerGuidance.slice(-19)
      : [];

    await ctx.db.patch(targetPlanId, {
      unitOfficerGuidance: [...existingGuidance, guidanceItem],
      needsRecalculation: args.suggestedAction === 'prioritize',
      recalculationPrompt:
        args.suggestedAction === 'prioritize'
          ? `Unit Officer ${unitOfficer.fullName}: ${message}`
          : plan?.recalculationPrompt,
      lastUpdatedAt: nowMs,
    });

    await ctx.db.insert('notifications', {
      userId: String(fo.userId),
      issueId: args.issueId,
      title: 'Work Plan Guidance',
      message: `${unitOfficer.fullName}: ${message}`,
      type: 'work_plan_guidance',
      read: false,
      createdAt: nowMs,
    });

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: 'unit_officer',
      action: 'UNIT_OFFICER_PLAN_GUIDANCE_ADDED',
      actionCategory: 'planning',
      affectedEntityType: 'fieldOfficerWorkPlan',
      affectedEntityId: targetPlanId,
      issueId: args.issueId,
      city: unitOfficer.city,
      department: unitOfficer.department,
      newValue: {
        fieldOfficerId: fo._id,
        suggestedAction: args.suggestedAction,
      },
      reason: message,
      source: 'mobile',
    });

    return { success: true, planId: targetPlanId, guidanceId: guidanceItem.guidanceId };
  },
});

/**
 * Aggregate operational planning analytics across V2.4 daily work plans for
 * Unit Officers (mobile supervision), City Admins (city-scoped web), and System Admins (web).
 */
export const getFieldOfficerPlanningAnalytics = query({
  args: {
    requesterUserId: v.id('users'),
    period: v.optional(v.union(v.literal('7d'), v.literal('30d'), v.literal('90d'), v.literal('all'))),
    city: v.optional(v.string()),
    timezoneOffsetMinutes: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const nowMs = Date.now();
    const requester = await ctx.db.get(args.requesterUserId);
    if (!requester) {
      throw new ConvexError('User account not found.');
    }

    const window = resolveAnalyticsDateWindow({
      period: args.period ?? '30d',
      now: nowMs,
      timezoneOffsetMinutes: args.timezoneOffsetMinutes,
    });

    let scopedOfficers: any[] = [];
    let scopedPlans: any[] = [];

    if (requester.role === 'unit_officer') {
      const { officer: uo } = await resolveApprovedUnitOfficer(ctx, args.requesterUserId);
      const [byUnit, direct] = await Promise.all([
        ctx.db
          .query('fieldOfficers')
          .withIndex('by_unit_officer', (q: any) => q.eq('reportingUnitOfficerId', uo._id))
          .collect(),
        Promise.all((uo.assignedFieldOfficers ?? []).map((id: Id<'fieldOfficers'>) => ctx.db.get(id))),
      ]);
      const foMap = new Map<string, any>();
      for (const fo of [...byUnit, ...direct]) {
        if (fo && fo.accountApproved) foMap.set(String(fo._id), fo);
      }
      scopedOfficers = Array.from(foMap.values());
      const planBatches = await Promise.all(
        scopedOfficers.map((fo) =>
          ctx.db
            .query('fieldOfficerWorkPlans')
            .withIndex('by_officer_date', (q: any) => q.eq('fieldOfficerId', fo._id))
            .collect()
        )
      );
      scopedPlans = planBatches.flat();
    } else if (requester.role === 'city_admin') {
      const { city } = await resolveAuthenticatedCityAdmin(ctx, args.requesterUserId);
      scopedOfficers = await ctx.db
        .query('fieldOfficers')
        .withIndex('by_city', (q: any) => q.eq('city', city))
        .collect();
      scopedPlans = await ctx.db
        .query('fieldOfficerWorkPlans')
        .withIndex('by_city_date', (q: any) => q.eq('city', city))
        .collect();
    } else if (requester.role === 'admin') {
      await resolveAuthenticatedSystemAdmin(ctx, args.requesterUserId);
      if (args.city && args.city !== 'all') {
        scopedOfficers = await ctx.db
          .query('fieldOfficers')
          .withIndex('by_city', (q: any) => q.eq('city', args.city))
          .collect();
        scopedPlans = await ctx.db
          .query('fieldOfficerWorkPlans')
          .withIndex('by_city_date', (q: any) => q.eq('city', args.city))
          .collect();
      } else {
        [scopedOfficers, scopedPlans] = await Promise.all([
          ctx.db.query('fieldOfficers').collect(),
          ctx.db.query('fieldOfficerWorkPlans').collect(),
        ]);
      }
    } else {
      throw new ConvexError('Unauthorized role for planning analytics.');
    }

    const activeApprovedOfficers = scopedOfficers.filter((o: any) => o.accountApproved);
    const activePlansInWindow = scopedPlans.filter(
      (p: any) =>
        p.status === 'active' &&
        (window.isAllTime || (p.generatedAt >= window.start && p.generatedAt <= window.end))
    );

    const uniquePlannedOfficers = new Set<string>(
      activePlansInWindow.map((p: any) => String(p.fieldOfficerId))
    );

    let totalPlannedTasks = 0;
    let totalCompletedPlannedTasks = 0;
    let totalDeferredTasks = 0;
    let totalSlaRiskTasks = 0;
    let totalEstimatedTravelMeters = 0;
    let totalEstimatedWorkMinutes = 0;
    let capacityUtilSum = 0;
    let plansWithCritical = 0;
    let plansAdheringToPriority = 0;
    let totalOfficiallyResolvedFromPlans = 0;
    let modeCounts = { balanced: 0, priority_first: 0, distance_efficient: 0 };

    const officerStatsMap = new Map<
      string,
      {
        fieldOfficerId: string;
        fullName: string;
        department: string;
        city: string;
        plansCount: number;
        plannedTasks: number;
        completedPlannedTasks: number;
        deferredTasks: number;
        avgEstTravelKm: number;
        avgUtilizationPercent: number;
        _travelMetersSum: number;
        _utilSum: number;
      }
    >();

    for (const fo of activeApprovedOfficers) {
      officerStatsMap.set(String(fo._id), {
        fieldOfficerId: String(fo._id),
        fullName: fo.fullName,
        department: fo.department,
        city: fo.city,
        plansCount: 0,
        plannedTasks: 0,
        completedPlannedTasks: 0,
        deferredTasks: 0,
        avgEstTravelKm: 0,
        avgUtilizationPercent: 0,
        _travelMetersSum: 0,
        _utilSum: 0,
      });
    }

    // Track unique issueIds to check official resolution distinction cleanly
    const seenPlanIssueIds = new Set<string>();
    for (const plan of activePlansInWindow) {
      const m = plan.planningMode as keyof typeof modeCounts;
      if (modeCounts[m] !== undefined) modeCounts[m]++;

      const tasks = Array.isArray(plan.orderedTasks) ? plan.orderedTasks : [];
      const activeOrDone = tasks.filter(
        (t: any) => t.bucket === 'in_progress' || t.bucket === 'upcoming' || t.bucket === 'completed_today'
      );
      totalPlannedTasks += activeOrDone.length;
      totalCompletedPlannedTasks += plan.completedTodayCount ?? 0;
      totalDeferredTasks += plan.deferredCount ?? 0;
      totalSlaRiskTasks += plan.slaRiskCount ?? 0;
      totalEstimatedTravelMeters += plan.estimatedStraightLineDistanceMeters ?? 0;
      totalEstimatedWorkMinutes += plan.estimatedWorkMinutes ?? 0;

      const cap = Math.max(1, plan.workdayCapacityMinutes ?? 450);
      const util = Math.round(
        (((plan.estimatedWorkMinutes ?? 0) + (plan.estimatedTravelMinutes ?? 0)) / cap) * 100
      );
      capacityUtilSum += util;

      // Priority adherence: checks whether Tier 1 critical stops stay ahead of Tier 3 stops
      const sequenced = tasks
        .filter((t: any) => t.sequenceOrder > 0)
        .sort((a: any, b: any) => a.sequenceOrder - b.sequenceOrder);
      if (sequenced.some((t: any) => t.urgencyTier === 1)) {
        plansWithCritical++;
        let seenLowerTier = false;
        let adhered = true;
        for (const t of sequenced) {
          if (t.urgencyTier > 1) seenLowerTier = true;
          else if (t.urgencyTier === 1 && seenLowerTier) {
            adhered = false;
            break;
          }
        }
        if (adhered) plansAdheringToPriority++;
      }

      for (const id of plan.issueIds ?? []) {
        seenPlanIssueIds.add(String(id));
      }

      const st = officerStatsMap.get(String(plan.fieldOfficerId));
      if (st) {
        st.plansCount++;
        st.plannedTasks += activeOrDone.length;
        st.completedPlannedTasks += plan.completedTodayCount ?? 0;
        st.deferredTasks += plan.deferredCount ?? 0;
        st._travelMetersSum += plan.estimatedStraightLineDistanceMeters ?? 0;
        st._utilSum += util;
      }
    }

    // Resolve authoritative official resolution count for issues touched by plans
    const issueDocs = await Promise.all(
      Array.from(seenPlanIssueIds)
        .slice(0, 250)
        .map((id) => ctx.db.get(id as Id<'issues'>))
    );
    for (const iss of issueDocs) {
      if (iss && (iss.status === 'resolved' || iss.status === 'closed')) {
        totalOfficiallyResolvedFromPlans++;
      }
    }

    const planCount = activePlansInWindow.length;
    const planAdoptionRate =
      activeApprovedOfficers.length > 0
        ? Math.round((uniquePlannedOfficers.size / activeApprovedOfficers.length) * 1000) / 10
        : null;
    const planCompletionRate =
      totalPlannedTasks > 0
        ? Math.round((totalCompletedPlannedTasks / totalPlannedTasks) * 1000) / 10
        : null;
    const priorityAdherenceRate =
      plansWithCritical > 0
        ? Math.round((plansAdheringToPriority / plansWithCritical) * 1000) / 10
        : null;

    const officerBreakdown = Array.from(officerStatsMap.values())
      .map((row) => ({
        fieldOfficerId: row.fieldOfficerId,
        fullName: row.fullName,
        department: row.department,
        city: row.city,
        plansCount: row.plansCount,
        plannedTasks: row.plannedTasks,
        completedPlannedTasks: row.completedPlannedTasks,
        deferredTasks: row.deferredTasks,
        avgEstTravelKm:
          row.plansCount > 0 ? Math.round((row._travelMetersSum / row.plansCount / 1000) * 10) / 10 : 0,
        avgUtilizationPercent: row.plansCount > 0 ? Math.round(row._utilSum / row.plansCount) : 0,
      }))
      .sort((a, b) => b.plansCount - a.plansCount || b.plannedTasks - a.plannedTasks);

    return {
      period: args.period ?? '30d',
      summary: {
        activeOfficersInScope: activeApprovedOfficers.length,
        activeOfficersPlannedCount: uniquePlannedOfficers.size,
        planAdoptionRate,
        planCount,
        totalPlannedTasks,
        totalCompletedPlannedTasks,
        totalOfficiallyResolvedFromPlans,
        planCompletionRate,
        totalDeferredTasks,
        totalSlaRiskTasks,
        avgEstimatedTravelMeters: planCount > 0 ? Math.round(totalEstimatedTravelMeters / planCount) : 0,
        totalEstimatedWorkMinutes,
        avgCapacityUtilizationPercent: planCount > 0 ? Math.round(capacityUtilSum / planCount) : null,
        priorityAdherenceRate,
        modeDistribution: modeCounts,
      },
      officerBreakdown,
      disclaimer:
        'Travel figures reflect straight-line or estimated road route distances from active plans (not continuous GPS tracking). Field work completion differs from official Unit Officer resolution.',
    };
  },
});

export const getGoogleRouteContextInternal = internalQuery({
  args: {
    userId: v.id('users'),
    planId: v.id('fieldOfficerWorkPlans'),
  },
  handler: async (ctx, args) => {
    const { officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const plan = await ctx.db.get(args.planId);
    if (!plan || plan.fieldOfficerId !== officer._id || plan.status !== 'active') {
      throw new ConvexError('Active work plan not found.');
    }

    const sequenced = (plan.orderedTasks ?? [])
      .filter((t: any) => t.sequenceOrder > 0)
      .sort((a: any, b: any) => a.sequenceOrder - b.sequenceOrder)
      .slice(0, 10);

    const stops: { issueId: Id<'issues'>; latitude: number; longitude: number }[] = [];
    for (const s of sequenced) {
      const issue = await ctx.db.get(s.issueId);
      const coords = issue ? parseCoordinates(issue.latitude, issue.longitude) : null;
      if (coords) {
        stops.push({
          issueId: s.issueId,
          latitude: coords.latitude,
          longitude: coords.longitude,
        });
      }
    }

    return {
      planId: plan._id,
      planRevision: plan.planRevision,
      routeEnrichedAt: plan.routeEnrichedAt ?? null,
      origin: plan.originCoordinates ?? null,
      stops,
    };
  },
});

export const applyGoogleRouteEstimatesInternal = internalMutation({
  args: {
    planId: v.id('fieldOfficerWorkPlans'),
    expectedRevision: v.number(),
    legEstimates: v.array(
      v.object({
        issueId: v.id('issues'),
        distanceMeters: v.number(),
        durationMinutes: v.number(),
      })
    ),
    totalRoadDistanceMeters: v.number(),
    estimatedTravelMinutes: v.number(),
    routePolyline: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const plan = await ctx.db.get(args.planId);
    if (!plan || plan.status !== 'active' || plan.planRevision !== args.expectedRevision) {
      return { updated: false };
    }

    const legMap = new Map<string, { distanceMeters: number; durationMinutes: number }>();
    for (const leg of args.legEstimates) {
      legMap.set(String(leg.issueId), leg);
    }

    const nowMs = Date.now();
    let elapsedMins = 0;
    const updatedTasks = (plan.orderedTasks ?? []).map((t: any) => {
      if (t.sequenceOrder <= 0) return t;
      const leg = legMap.get(String(t.issueId));
      const legDist = leg ? Math.round(leg.distanceMeters) : t.legDistanceMeters;
      const legTravel = leg ? Math.max(1, Math.round(leg.durationMinutes)) : (t.legTravelMinutes ?? 0);
      elapsedMins += legTravel;
      const estArrival = (plan.generatedAt ?? nowMs) + elapsedMins * 60_000;
      elapsedMins += t.estimatedWorkMinutes ?? 0;

      return {
        ...t,
        legDistanceMeters: legDist,
        legDistanceSource: leg ? ('google_routes' as const) : t.legDistanceSource,
        legTravelMinutes: legTravel,
        estimatedArrivalAt: estArrival,
      };
    });

    const totalWorkMins = plan.estimatedWorkMinutes ?? 0;
    const cap = Math.max(1, plan.workdayCapacityMinutes ?? 450);

    await ctx.db.patch(plan._id, {
      orderedTasks: updatedTasks,
      estimatedRoadDistanceMeters: Math.round(args.totalRoadDistanceMeters),
      estimatedTravelMinutes: Math.round(args.estimatedTravelMinutes),
      travelEstimateSource: 'google_routes',
      routePolyline: args.routePolyline,
      routeEnrichedAt: nowMs,
      capacityOverflowMinutes: Math.max(0, Math.round(args.estimatedTravelMinutes) + totalWorkMins - cap),
      lastUpdatedAt: nowMs,
    });

    return { updated: true };
  },
});
