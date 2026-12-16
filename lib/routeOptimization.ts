import {
  Coordinates,
  calculateStraightLineDistanceMeters,
  formatDistance,
  parseCoordinates,
} from './location';
import {
  normalizePlanningMode,
  PLANNING_CAPACITY_CONFIG,
  PLANNING_MODES,
  PlanningMode,
} from './taskPriorityConfig';
import {
  compareScoredCandidatesDeterministic,
  PlanningCandidateInput,
  ScoredPlanningCandidate,
  scorePlanningCandidate,
} from './taskPriorityEngine';

export interface PlannedStopOutput {
  scored: ScoredPlanningCandidate;
  sequenceOrder: number; // 1-based for active/upcoming stops
  legDistanceMeters: number | null;
  legDistanceSource: 'google_routes' | 'straight_line';
  legTravelMinutes: number;
  estimatedArrivalAt: number;
  estimatedCompletionAt: number;
  atSlaRisk: boolean;
  exceedsCapacity: boolean;
  recommendationReasons: string[];
}

export interface RouteOptimizationResult {
  mode: PlanningMode;
  stops: PlannedStopOutput[];
  totalStraightLineDistanceMeters: number;
  totalRoadDistanceMeters: number | null;
  estimatedTravelMinutes: number;
  travelEstimateSource: 'google_routes' | 'straight_line_approx';
  estimatedWorkMinutes: number;
  estimatedTotalMinutes: number;
  workdayCapacityMinutes: number;
  capacityOverflowMinutes: number;
  capacityUtilizationPercent: number;
  projectedSlaViolations: number;
  twoOptImprovementsApplied: number;
  executionTimeMs: number;
  roadDataAvailable: boolean;
}

export interface GoogleRouteLegEstimate {
  fromIssueId: string | 'origin';
  toIssueId: string;
  distanceMeters: number;
  durationMinutes: number;
}

export function estimateApproxTravelMinutesFromMeters(distanceMeters: number | null): number {
  if (distanceMeters === null || !Number.isFinite(distanceMeters) || distanceMeters <= 0) {
    return 0;
  }
  const effectiveMeters = distanceMeters * PLANNING_CAPACITY_CONFIG.APPROX_ROAD_TIME_FACTOR;
  const speedMetersPerMin = (PLANNING_CAPACITY_CONFIG.APPROX_URBAN_SPEED_KMH * 1000) / 60;
  const rawMinutes = effectiveMeters / speedMetersPerMin;
  return Math.max(PLANNING_CAPACITY_CONFIG.MIN_LEG_TRAVEL_MINUTES, Math.round(rawMinutes));
}

function getLegDistanceMeters(
  fromCoord: Coordinates | null,
  toCoord: Coordinates | null
): number | null {
  if (!fromCoord || !toCoord) return null;
  return calculateStraightLineDistanceMeters(fromCoord, toCoord);
}

/**
 * Evaluates a candidate stop sequence: simulates arrival times, travel distance,
 * SLA breach count, and checks whether critical/tier constraints are respected.
 */
function simulateSequenceMetrics(
  sequence: ScoredPlanningCandidate[],
  origin: Coordinates | null,
  startTimeMs: number
): {
  totalDistanceMeters: number;
  totalTravelMinutes: number;
  totalWorkMinutes: number;
  slaViolationCount: number;
  slaViolationPenalty: number;
} {
  let cursorCoord = origin;
  let currentTimeMs = startTimeMs;
  let totalDistanceMeters = 0;
  let totalTravelMinutes = 0;
  let totalWorkMinutes = 0;
  let slaViolationCount = 0;
  let slaViolationPenalty = 0;

  for (const item of sequence) {
    const legMeters = getLegDistanceMeters(cursorCoord, item.coordinates);
    if (legMeters !== null) {
      totalDistanceMeters += legMeters;
    }
    const legMinutes = estimateApproxTravelMinutesFromMeters(legMeters);
    totalTravelMinutes += legMinutes;
    currentTimeMs += legMinutes * 60_000;
    const completionMs = currentTimeMs + item.estimatedWorkMinutes * 60_000;
    totalWorkMinutes += item.estimatedWorkMinutes;

    const deadline = item.candidate.slaDeadline;
    if (typeof deadline === 'number' && Number.isFinite(deadline)) {
      if (item.slaState === 'breached' || completionMs > deadline) {
        slaViolationCount += 1;
        // Weight critical & overdue severity so 2-opt never drops an urgent stop for short mileage
        slaViolationPenalty += item.urgencyTier === 1 ? 80_000 : item.urgencyTier === 2 ? 25_000 : 8_000;
      }
    }

    currentTimeMs = completionMs;
    if (item.coordinates) {
      cursorCoord = item.coordinates;
    }
  }

  return {
    totalDistanceMeters,
    totalTravelMinutes,
    totalWorkMinutes,
    slaViolationCount,
    slaViolationPenalty,
  };
}

function preservesUrgencyConstraints(
  sequence: ScoredPlanningCandidate[],
  mode: PlanningMode
): boolean {
  for (let i = 0; i < sequence.length; i++) {
    const item = sequence[i];
    // Active checked-in site visit MUST stay #1
    if (item.candidate.hasActiveVisit && i !== 0) {
      return false;
    }
    if (i > 0) {
      const prev = sequence[i - 1];
      // Critical / SLA-breached Tier 1 items NEVER follow Tier 2/3 items in any mode
      if (item.urgencyTier === 1 && prev.urgencyTier > 1) {
        return false;
      }
      // In priority_first and balanced modes, Tier 2 items cannot fall behind Tier 3 items
      if (mode !== 'distance_efficient' && item.urgencyTier < prev.urgencyTier) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Constrained Visiting-Order Optimization Engine (V2.4):
 * 1. Scores all actionable candidates deterministically.
 * 2. Preserves active checked-in issue first, protects critical/SLA Tier 1 stops,
 *    and runs a priority-aware nearest-neighbour construction on geocoordinated items.
 * 3. Runs bounded 2-opt local search (<= 40 iterations) rejecting any move that violates
 *    urgency tier guardrails or increases projected SLA violations.
 * 4. Merges missing-coordinate items smoothly in urgency order without fabricating distances.
 */
export function optimizeFieldWorkRoute(params: {
  candidates: PlanningCandidateInput[];
  mode?: PlanningMode | null;
  origin?: Coordinates | null;
  nowMs?: number;
  workdayCapacityMinutes?: number;
  pinnedIssueIds?: string[];
  googleLegEstimates?: GoogleRouteLegEstimate[] | null;
}): RouteOptimizationResult {
  const startedAt = Date.now();
  const nowMs =
    typeof params.nowMs === 'number' && Number.isFinite(params.nowMs) ? params.nowMs : startedAt;
  const mode = normalizePlanningMode(params.mode);
  const modeConfig = PLANNING_MODES[mode];
  const validOrigin = params.origin
    ? parseCoordinates(params.origin.latitude, params.origin.longitude)
    : null;
  const capacityMinutes =
    typeof params.workdayCapacityMinutes === 'number' &&
    Number.isFinite(params.workdayCapacityMinutes) &&
    params.workdayCapacityMinutes >= 60
      ? Math.round(params.workdayCapacityMinutes)
      : PLANNING_CAPACITY_CONFIG.DEFAULT_NET_CAPACITY_MINUTES;

  const pinnedSet = new Set(params.pinnedIssueIds ?? []);

  const scoredAll = params.candidates
    .map((candidate) =>
      scorePlanningCandidate(candidate, {
        mode,
        origin: validOrigin,
        nowMs,
      })
    )
    .sort(compareScoredCandidatesDeterministic);

  if (scoredAll.length === 0) {
    return {
      mode,
      stops: [],
      totalStraightLineDistanceMeters: 0,
      totalRoadDistanceMeters: null,
      estimatedTravelMinutes: 0,
      travelEstimateSource: 'straight_line_approx',
      estimatedWorkMinutes: 0,
      estimatedTotalMinutes: 0,
      workdayCapacityMinutes: capacityMinutes,
      capacityOverflowMinutes: 0,
      capacityUtilizationPercent: 0,
      projectedSlaViolations: 0,
      twoOptImprovementsApplied: 0,
      executionTimeMs: Math.max(0, Date.now() - startedAt),
      roadDataAvailable: false,
    };
  }

  // Partition active visit lock, geocoordinated candidates, and missing-coordinate candidates
  const activeLocked = scoredAll.filter((s) => Boolean(s.candidate.hasActiveVisit));
  const geoPool = scoredAll.filter((s) => !s.candidate.hasActiveVisit && s.hasValidCoordinates);
  const noGeoPool = scoredAll.filter((s) => !s.candidate.hasActiveVisit && !s.hasValidCoordinates);

  // Step 1: Priority-aware nearest-neighbour construction on geoPool
  const constructedGeo: ScoredPlanningCandidate[] = [];
  const remaining = [...geoPool];
  let cursorCoord: Coordinates | null =
    activeLocked[activeLocked.length - 1]?.coordinates ?? validOrigin;

  while (remaining.length > 0) {
    // Determine highest urgency tier currently remaining that must be protected
    const minRemainingTier = Math.min(...remaining.map((r) => r.urgencyTier));

    // Eligible frontier respects urgency tier rules per planning mode
    const frontier = remaining.filter((item) => {
      if (pinnedSet.has(item.candidate.issueId) && minRemainingTier >= 2) {
        return true;
      }
      if (minRemainingTier === 1) {
        return item.urgencyTier === 1;
      }
      if (mode === 'distance_efficient') {
        // Tier 1 already handled above; Tier 2 and Tier 3 can mix when nearby in Compact Route
        return true;
      }
      return item.urgencyTier === minRemainingTier;
    });

    const poolToEvaluate = frontier.length > 0 ? frontier : remaining;

    let bestItem = poolToEvaluate[0];
    let bestCost = Number.POSITIVE_INFINITY;

    for (const item of poolToEvaluate) {
      const distMeters = getLegDistanceMeters(cursorCoord, item.coordinates) ?? 3000;
      const normalizedDist = Math.min(1.5, distMeters / PLANNING_CAPACITY_CONFIG.PROXIMITY_DECAY_METERS);
      const normalizedPriority = item.compositeScore / 100;
      const pinBonus = pinnedSet.has(item.candidate.issueId) ? -0.4 : 0;

      const cost =
        normalizedDist * modeConfig.routeDistanceBias -
        normalizedPriority * (1 - modeConfig.routeDistanceBias) +
        pinBonus;

      if (Math.abs(cost - bestCost) < 1e-6) {
        if (compareScoredCandidatesDeterministic(item, bestItem) < 0) {
          bestItem = item;
          bestCost = cost;
        }
      } else if (cost < bestCost) {
        bestItem = item;
        bestCost = cost;
      }
    }

    constructedGeo.push(bestItem);
    const idx = remaining.findIndex((r) => r.candidate.issueId === bestItem.candidate.issueId);
    if (idx !== -1) {
      remaining.splice(idx, 1);
    }
    if (bestItem.coordinates) {
      cursorCoord = bestItem.coordinates;
    }
  }

  let workingSequence = [...activeLocked, ...constructedGeo];

  // Step 2: Bounded 2-opt local search (preserves active stop & urgency tier constraints)
  let twoOptImprovements = 0;
  const maxIterations = 40;
  if (workingSequence.length >= 4 && mode !== 'priority_first') {
    const startIdx = activeLocked.length; // Never swap locked active stop(s)
    let baseline = simulateSequenceMetrics(workingSequence, validOrigin, nowMs);
    let baselineObjective = baseline.totalDistanceMeters + baseline.slaViolationPenalty;

    let iterations = 0;
    let improved = true;

    while (improved && iterations < maxIterations) {
      improved = false;
      iterations++;

      for (let i = startIdx; i < workingSequence.length - 1; i++) {
        for (let k = i + 1; k < workingSequence.length; k++) {
          const candidateSeq = [
            ...workingSequence.slice(0, i),
            ...workingSequence.slice(i, k + 1).reverse(),
            ...workingSequence.slice(k + 1),
          ];

          if (!preservesUrgencyConstraints(candidateSeq, mode)) {
            continue;
          }

          const nextMetrics = simulateSequenceMetrics(candidateSeq, validOrigin, nowMs);
          if (nextMetrics.slaViolationCount > baseline.slaViolationCount) {
            continue;
          }

          const nextObjective = nextMetrics.totalDistanceMeters + nextMetrics.slaViolationPenalty;
          if (nextObjective + 25 < baselineObjective) {
            workingSequence = candidateSeq;
            baseline = nextMetrics;
            baselineObjective = nextObjective;
            twoOptImprovements++;
            improved = true;
          }
        }
      }
    }
  }

  // Step 3: Insert non-geolocated issues cleanly at the end of their urgency tier
  // so Tier 1 critical items without GPS still appear ahead of Tier 2/3 items!
  const finalOrdered: ScoredPlanningCandidate[] = [...workingSequence];
  for (const noGeo of noGeoPool) {
    let insertAt = finalOrdered.length;
    for (let i = 0; i < finalOrdered.length; i++) {
      if (finalOrdered[i].urgencyTier > noGeo.urgencyTier) {
        insertAt = i;
        break;
      }
    }
    finalOrdered.splice(insertAt, 0, noGeo);
  }

  // Step 4: Build rich route stop details + integrate optional Google Routes estimates
  const googleLegMap = new Map<string, GoogleRouteLegEstimate>();
  for (const est of params.googleLegEstimates ?? []) {
    googleLegMap.set(`${est.fromIssueId}->${est.toIssueId}`, est);
  }

  const stops: PlannedStopOutput[] = [];
  let prevCoord: Coordinates | null = validOrigin;
  let prevIssueId: string | 'origin' = 'origin';
  let elapsedMinutes = 0;
  let totalStraightLineMeters = 0;
  let totalRoadMeters = 0;
  let allLegsHaveGoogleRoad = (params.googleLegEstimates?.length ?? 0) > 0;
  let totalTravelMinutes = 0;
  let totalWorkMinutes = 0;
  let projectedSlaViolations = 0;

  for (let idx = 0; idx < finalOrdered.length; idx++) {
    const scored = finalOrdered[idx];
    const straightMeters = getLegDistanceMeters(prevCoord, scored.coordinates);
    const googleLeg = googleLegMap.get(`${prevIssueId}->${scored.candidate.issueId}`);

    let legDistanceMeters: number | null = straightMeters;
    let legDistanceSource: 'google_routes' | 'straight_line' = 'straight_line';
    let legTravelMinutes = estimateApproxTravelMinutesFromMeters(straightMeters);

    if (straightMeters !== null) {
      totalStraightLineMeters += Math.round(straightMeters);
    }

    if (googleLeg && Number.isFinite(googleLeg.distanceMeters)) {
      legDistanceMeters = Math.round(googleLeg.distanceMeters);
      legDistanceSource = 'google_routes';
      legTravelMinutes = Math.max(1, Math.round(googleLeg.durationMinutes));
      totalRoadMeters += legDistanceMeters;
    } else if (scored.hasValidCoordinates && prevCoord !== null) {
      allLegsHaveGoogleRoad = false;
    }

    elapsedMinutes += legTravelMinutes;
    const estimatedArrivalAt = nowMs + elapsedMinutes * 60_000;
    const estimatedCompletionAt = estimatedArrivalAt + scored.estimatedWorkMinutes * 60_000;
    elapsedMinutes += scored.estimatedWorkMinutes;

    totalTravelMinutes += legTravelMinutes;
    totalWorkMinutes += scored.estimatedWorkMinutes;

    const deadline = scored.candidate.slaDeadline;
    const atSlaRisk =
      scored.slaState === 'breached' ||
      (typeof deadline === 'number' &&
        Number.isFinite(deadline) &&
        estimatedCompletionAt > deadline);
    if (atSlaRisk) {
      projectedSlaViolations++;
    }

    const exceedsCapacity = elapsedMinutes > capacityMinutes && idx > 0;

    // Enrich stop reasons with leg proximity if consecutive stop is close
    const stopReasons = [...scored.recommendationReasons];
    if (
      idx > 0 &&
      straightMeters !== null &&
      straightMeters <= 1200 &&
      !stopReasons.some((r) => r.includes('nearby') || r.includes('away') || r.includes('stop'))
    ) {
      const distStr = formatDistance(straightMeters);
      stopReasons.push(
        distStr
          ? `Efficient next stop (${distStr} from previous)`
          : 'Efficient stop along planned route'
      );
    }
    if (!scored.hasValidCoordinates) {
      stopReasons.push('Coordinates missing — excluded from spatial route');
    }

    stops.push({
      scored,
      sequenceOrder: idx + 1,
      legDistanceMeters: legDistanceMeters !== null ? Math.round(legDistanceMeters) : null,
      legDistanceSource,
      legTravelMinutes,
      estimatedArrivalAt,
      estimatedCompletionAt,
      atSlaRisk,
      exceedsCapacity,
      recommendationReasons: stopReasons.slice(0, 3),
    });

    if (scored.coordinates) {
      prevCoord = scored.coordinates;
      prevIssueId = scored.candidate.issueId;
    }
  }

  const estimatedTotalMinutes = totalTravelMinutes + totalWorkMinutes;
  const capacityOverflowMinutes = Math.max(0, estimatedTotalMinutes - capacityMinutes);
  const capacityUtilizationPercent = Math.round((estimatedTotalMinutes / capacityMinutes) * 100);
  const hasGoogleRoadData = allLegsHaveGoogleRoad && totalRoadMeters > 0;

  return {
    mode,
    stops,
    totalStraightLineDistanceMeters: Math.round(totalStraightLineMeters),
    totalRoadDistanceMeters: hasGoogleRoadData ? Math.round(totalRoadMeters) : null,
    estimatedTravelMinutes: totalTravelMinutes,
    travelEstimateSource: hasGoogleRoadData ? 'google_routes' : 'straight_line_approx',
    estimatedWorkMinutes: totalWorkMinutes,
    estimatedTotalMinutes,
    workdayCapacityMinutes: capacityMinutes,
    capacityOverflowMinutes,
    capacityUtilizationPercent,
    projectedSlaViolations,
    twoOptImprovementsApplied: twoOptImprovements,
    executionTimeMs: Math.max(0, Date.now() - startedAt),
    roadDataAvailable: hasGoogleRoadData,
  };
}

export interface StrategyBenchmarkMetrics {
  strategy: 'assigned_order' | 'priority_only' | 'nearest_neighbor' | 'v2_4_optimized';
  orderedIssueIds: string[];
  totalStraightLineDistanceMeters: number;
  estimatedTravelMinutes: number;
  projectedSlaViolations: number;
  firstCriticalRank: number | null;
  criticalBehindLowCount: number;
  capacityUtilizationPercent: number;
  executionTimeMs: number;
}

/**
 * Reproducible algorithm evaluation benchmark comparing existing assignment order,
 * priority-only, pure nearest-neighbour, and V2.4 priority-constrained optimization (Section 32).
 */
export function runPlannerComparisonBenchmark(params: {
  candidates: PlanningCandidateInput[];
  origin: Coordinates;
  mode?: PlanningMode;
  nowMs?: number;
  workdayCapacityMinutes?: number;
}): StrategyBenchmarkMetrics[] {
  const nowMs = params.nowMs ?? Date.now();
  const mode = params.mode ?? 'balanced';
  const capacity = params.workdayCapacityMinutes ?? PLANNING_CAPACITY_CONFIG.DEFAULT_NET_CAPACITY_MINUTES;

  const evaluateFixedList = (
    strategy: StrategyBenchmarkMetrics['strategy'],
    ordered: ScoredPlanningCandidate[],
    startedMs: number
  ): StrategyBenchmarkMetrics => {
    const sim = simulateSequenceMetrics(ordered, params.origin, nowMs);
    let firstCriticalRank: number | null = null;
    let lowestCriticalSeen = -1;
    let criticalBehindLowCount = 0;

    ordered.forEach((item, idx) => {
      const p = String(item.candidate.priority).toLowerCase();
      if (p === 'critical') {
        if (firstCriticalRank === null) firstCriticalRank = idx + 1;
        lowestCriticalSeen = Math.max(lowestCriticalSeen, idx);
      }
    });
    if (lowestCriticalSeen > 0) {
      for (let i = 0; i < lowestCriticalSeen; i++) {
        const p = String(ordered[i].candidate.priority).toLowerCase();
        if (p === 'low' || p === 'medium') {
          criticalBehindLowCount++;
        }
      }
    }

    const totalMins = sim.totalTravelMinutes + sim.totalWorkMinutes;
    return {
      strategy,
      orderedIssueIds: ordered.map((o) => o.candidate.issueId),
      totalStraightLineDistanceMeters: Math.round(sim.totalDistanceMeters),
      estimatedTravelMinutes: sim.totalTravelMinutes,
      projectedSlaViolations: sim.slaViolationCount,
      firstCriticalRank,
      criticalBehindLowCount,
      capacityUtilizationPercent: Math.round((totalMins / capacity) * 100),
      executionTimeMs: Math.max(0, Date.now() - startedMs),
    };
  };

  const baseScored = params.candidates.map((c) =>
    scorePlanningCandidate(c, { mode, origin: params.origin, nowMs })
  );

  // 1. Existing assigned order
  const t1 = Date.now();
  const m1 = evaluateFixedList('assigned_order', baseScored, t1);

  // 2. Priority-only ordering
  const t2 = Date.now();
  const priorityOnly = [...baseScored].sort(compareScoredCandidatesDeterministic);
  const m2 = evaluateFixedList('priority_only', priorityOnly, t2);

  // 3. Pure nearest-neighbour (ignores priority/SLA)
  const t3 = Date.now();
  const nnPool = [...baseScored];
  const nnSeq: ScoredPlanningCandidate[] = [];
  let cursor: Coordinates | null = params.origin;
  while (nnPool.length > 0) {
    let bestIdx = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < nnPool.length; i++) {
      const d = getLegDistanceMeters(cursor, nnPool[i].coordinates) ?? Number.POSITIVE_INFINITY;
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const picked = nnPool.splice(bestIdx, 1)[0];
    nnSeq.push(picked);
    if (picked.coordinates) cursor = picked.coordinates;
  }
  const m3 = evaluateFixedList('nearest_neighbor', nnSeq, t3);

  // 4. V2.4 Proposed priority-aware optimized route
  const v24 = optimizeFieldWorkRoute({
    candidates: params.candidates,
    mode,
    origin: params.origin,
    nowMs,
    workdayCapacityMinutes: capacity,
  });

  const m4 = evaluateFixedList(
    'v2_4_optimized',
    v24.stops.map((s) => s.scored),
    Date.now() - v24.executionTimeMs
  );
  m4.executionTimeMs = v24.executionTimeMs;

  return [m1, m2, m3, m4];
}
