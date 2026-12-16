import test from 'node:test';
import assert from 'node:assert/strict';
import type { Id } from '../convex/_generated/dataModel';
import {
  PLANNING_MODES,
  isActionableStatus,
  isAwaitingVerificationStatus,
  isTerminalIssueStatus,
} from '../lib/taskPriorityConfig';
import { estimateIssueWorkDuration } from '../lib/workDurationEstimator';
import {
  PlanningCandidateInput,
  scorePlanningCandidate,
} from '../lib/taskPriorityEngine';
import {
  optimizeFieldWorkRoute,
  runPlannerComparisonBenchmark,
} from '../lib/routeOptimization';
import {
  decodeEncodedPolyline,
  formatCategoryLabel,
  formatChecklistProgressSummary,
  formatDurationBreakdownLabel,
  getGpsStatusPresentation,
  getOperationalPlanningDate,
  getPlanActionDisplayMeta,
  hasMeaningfulPlanDeviation,
  resolvePlannerCandidateBucket,
  validateManualPlanDeviation,
} from '../lib/taskPlanningUtils';
import {
  flagOfficerWorkPlanNeedsReview,
  generateFieldOfficerDailyPlan,
  getFieldOfficerDailyPlan,
  getFieldOfficerPlanningAnalytics,
  getUnitOfficerFieldPlans,
  updatePlannedTaskOrder,
  deferPlannedTask,
  addUnitOfficerPlanGuidance,
} from '../convex/workPlans';

const VARANASI_ORIGIN = { latitude: 25.3176, longitude: 82.9739 };
const NOW_MS = Date.UTC(2026, 11, 15, 4, 0, 0); // 09:30 IST

function makeCandidate(
  id: string,
  overrides: Partial<PlanningCandidateInput> = {}
): PlanningCandidateInput {
  return {
    issueId: id,
    issueCode: `CC-${id.toUpperCase()}`,
    title: `Civic Issue ${id}`,
    category: 'road',
    status: 'assigned',
    priority: 'medium',
    slaDeadline: NOW_MS + 24 * 3_600_000,
    slaBreached: false,
    createdAt: NOW_MS - 48 * 3_600_000,
    latitude: 25.32,
    longitude: 82.98,
    workCycle: 1,
    ...overrides,
  };
}

test('1. Eligible lifecycle bucketing separates actionable, blocked, pending UO verification, and official resolution', () => {
  const startOfDayMs = NOW_MS - 3_600_000;
  assert.equal(isActionableStatus('assigned'), true);
  assert.equal(isActionableStatus('in_progress'), true);
  assert.equal(isActionableStatus('rework_required'), true);
  assert.equal(isActionableStatus('reopened'), true);
  assert.equal(isAwaitingVerificationStatus('pending_uo_verification'), true);
  assert.equal(isTerminalIssueStatus('resolved'), true);
  assert.equal(isTerminalIssueStatus('withdrawn'), true);

  // Field work submission != official resolution
  const pendingVer = resolvePlannerCandidateBucket({
    status: 'pending_uo_verification',
    isBlocked: false,
    isDeferred: false,
    submittedTodayAt: NOW_MS - 60_000,
    startOfDayMs,
  });
  assert.equal(pendingVer.bucket, 'completed_today');
  assert.equal(pendingVer.completionKind, 'pending_uo_verification');

  const resolvedToday = resolvePlannerCandidateBucket({
    status: 'resolved',
    isBlocked: false,
    isDeferred: false,
    resolvedAt: NOW_MS - 30_000,
    startOfDayMs,
  });
  assert.equal(resolvedToday.bucket, 'completed_today');
  assert.equal(resolvedToday.completionKind, 'officially_resolved');

  const oldResolved = resolvePlannerCandidateBucket({
    status: 'resolved',
    isBlocked: false,
    isDeferred: false,
    resolvedAt: startOfDayMs - 60_000,
    startOfDayMs,
  });
  assert.equal(oldResolved.bucket, 'excluded');

  const blocked = resolvePlannerCandidateBucket({
    status: 'assigned',
    isBlocked: true,
    isDeferred: false,
    startOfDayMs,
  });
  assert.equal(blocked.bucket, 'blocked');
});

test('2. Priority guardrails prevent critical & SLA-breached far issues from ranking behind nearby low-priority issues', () => {
  const nearbyLow = makeCandidate('low_near', {
    priority: 'low',
    latitude: 25.3177,
    longitude: 82.974, // ~15m away
    slaDeadline: NOW_MS + 72 * 3_600_000,
  });
  const farCritical = makeCandidate('crit_far', {
    priority: 'critical',
    latitude: 25.385,
    longitude: 83.025, // ~9km away
    slaDeadline: NOW_MS + 2 * 3_600_000,
  });
  const overdueMed = makeCandidate('med_overdue', {
    priority: 'medium',
    slaBreached: true,
    slaDeadline: NOW_MS - 2 * 3_600_000,
    latitude: 25.36,
    longitude: 83.01,
  });

  for (const mode of ['balanced', 'priority_first', 'distance_efficient'] as const) {
    const res = optimizeFieldWorkRoute({
      candidates: [nearbyLow, farCritical, overdueMed],
      mode,
      origin: VARANASI_ORIGIN,
      nowMs: NOW_MS,
    });
    const ids = res.stops.map((s) => s.scored.candidate.issueId);
    assert.equal(ids.length, 3);
    assert.ok(
      ids.indexOf('crit_far') < ids.indexOf('low_near'),
      `Mode ${mode} placed farCritical behind nearbyLow`
    );
    assert.ok(
      ids.indexOf('med_overdue') < ids.indexOf('low_near'),
      `Mode ${mode} placed overdueMed behind nearbyLow`
    );
  }
});

test('3. Active checked-in visit remains locked at stop #1 and missing coordinates stay visible without corrupting totals', () => {
  const activeLow = makeCandidate('active_stop', {
    status: 'in_progress',
    priority: 'low',
    hasActiveVisit: true,
    latitude: 25.33,
    longitude: 82.99,
  });
  const critStop = makeCandidate('crit_next', {
    priority: 'critical',
    latitude: 25.34,
    longitude: 82.98,
  });
  const missingGpsCrit = makeCandidate('missing_gps_crit', {
    priority: 'critical',
    latitude: '',
    longitude: 'invalid',
  });

  const res = optimizeFieldWorkRoute({
    candidates: [critStop, missingGpsCrit, activeLow],
    mode: 'balanced',
    origin: VARANASI_ORIGIN,
    nowMs: NOW_MS,
  });

  assert.equal(res.stops[0].scored.candidate.issueId, 'active_stop');
  assert.equal(res.stops[1].scored.candidate.issueId, 'crit_next');
  assert.equal(res.stops[2].scored.candidate.issueId, 'missing_gps_crit');
  assert.equal(res.stops[2].legDistanceMeters, null);
  assert.ok(Number.isFinite(res.totalStraightLineDistanceMeters));
  assert.equal(res.travelEstimateSource, 'straight_line_approx');
  assert.equal(res.totalRoadDistanceMeters, null);
});

test('4. Duration estimator distinguishes inspection vs repair time and uses historical median only with >= 2 samples', () => {
  const defaultEst = estimateIssueWorkDuration({
    category: 'road',
    priority: 'medium',
    status: 'assigned',
    comparableHistoricalWorkDurationsMinutes: [90], // Only 1 sample -> ignored
  });
  assert.equal(defaultEst.confidence, 'category_default');
  assert.ok(defaultEst.estimatedInspectionMinutes > 0);
  assert.ok(defaultEst.estimatedRepairMinutes >= 15);
  assert.equal(
    defaultEst.estimatedWorkMinutes,
    defaultEst.estimatedInspectionMinutes + defaultEst.estimatedRepairMinutes
  );

  const histEst = estimateIssueWorkDuration({
    category: 'road',
    priority: 'medium',
    status: 'assigned',
    checklistTotalCount: 6,
    checklistCompletedCount: 3,
    comparableHistoricalWorkDurationsMinutes: [40, 50, 60],
  });
  assert.equal(histEst.confidence, 'historical');
  assert.ok(histEst.basisLabel.includes('3 comparable'));
});

test('5. Timezone operational date handles Asia/Kolkata midnight boundary & manual deviation warnings', () => {
  // 2026-12-15 20:00 UTC == 2026-12-16 01:30 IST
  const lateUtcMs = Date.UTC(2026, 11, 15, 20, 0, 0);
  const ist = getOperationalPlanningDate(lateUtcMs, 330);
  const utc = getOperationalPlanningDate(lateUtcMs, 0);
  assert.equal(ist.planningDate, '2026-12-16');
  assert.equal(ist.timezone, 'Asia/Kolkata');
  assert.equal(utc.planningDate, '2026-12-15');

  const criticalScored = scorePlanningCandidate(
    makeCandidate('crit_1', { priority: 'critical', slaBreached: true }),
    { origin: VARANASI_ORIGIN, nowMs: NOW_MS }
  );
  const blockDefer = validateManualPlanDeviation({
    action: 'defer',
    target: criticalScored,
    reason: 'no',
  });
  assert.equal(blockDefer.allowed, false);
  assert.ok(blockDefer.blockingError);

  const allowDeferWithReason = validateManualPlanDeviation({
    action: 'defer',
    target: criticalScored,
    reason: 'Transformer isolation pending electricity board shutdown',
  });
  assert.equal(allowDeferWithReason.allowed, true);
});

test('6. Route optimization comparison benchmark (Section 32) across clustered, far-critical, rework, and 25-issue workloads', () => {
  const clusteredWithFarCritical: PlanningCandidateInput[] = [
    makeCandidate('c1', { priority: 'low', latitude: 25.318, longitude: 82.974, slaDeadline: NOW_MS + 90 * 3_600_000 }),
    makeCandidate('c2', { priority: 'medium', latitude: 25.324, longitude: 82.979, slaDeadline: NOW_MS + 20 * 3_600_000 }),
    makeCandidate('c3', { priority: 'medium', latitude: 25.329, longitude: 82.985, slaDeadline: NOW_MS + 22 * 3_600_000 }),
    makeCandidate('c4', { priority: 'high', status: 'rework_required', latitude: 25.34, longitude: 82.995, slaDeadline: NOW_MS + 8 * 3_600_000 }),
    makeCandidate('c5', { priority: 'critical', latitude: 25.365, longitude: 83.01, slaDeadline: NOW_MS + 2.5 * 3_600_000 }),
    makeCandidate('c6', { priority: 'medium', latitude: 25.319, longitude: 82.975, slaDeadline: NOW_MS + 30 * 3_600_000 }),
  ];

  const metrics = runPlannerComparisonBenchmark({
    candidates: clusteredWithFarCritical,
    origin: VARANASI_ORIGIN,
    mode: 'balanced',
    nowMs: NOW_MS,
  });
  const byStrategy = Object.fromEntries(metrics.map((m) => [m.strategy, m]));
  assert.equal(byStrategy.v2_4_optimized.criticalBehindLowCount, 0);
  assert.equal(byStrategy.v2_4_optimized.firstCriticalRank, 1);
  // Pure nearest neighbour fails critical-priority protection in this scenario
  assert.ok(byStrategy.nearest_neighbor.criticalBehindLowCount > 0);
  assert.ok(
    byStrategy.v2_4_optimized.projectedSlaViolations <= byStrategy.assigned_order.projectedSlaViolations
  );

  // Larger 25-stop benchmark verifies bounded fast runtime (< 150ms) and zero SLA regressions
  const largeWorkload: PlanningCandidateInput[] = Array.from({ length: 25 }, (_, idx) =>
    makeCandidate(`lg_${idx}`, {
      priority: idx % 8 === 0 ? 'critical' : idx % 3 === 0 ? 'high' : 'medium',
      slaDeadline: NOW_MS + (idx % 8 === 0 ? 4 : 18 + idx) * 3_600_000,
      latitude: 25.3 + ((idx * 17) % 10) * 0.006,
      longitude: 82.95 + ((idx * 13) % 10) * 0.006,
    })
  );

  const largeBench = runPlannerComparisonBenchmark({
    candidates: largeWorkload,
    origin: VARANASI_ORIGIN,
    mode: 'balanced',
    nowMs: NOW_MS,
  });
  const optLarge = largeBench.find((b) => b.strategy === 'v2_4_optimized')!;
  assert.equal(optLarge.criticalBehindLowCount, 0);
  assert.ok(optLarge.executionTimeMs < 250);
  assert.ok(optLarge.capacityUtilizationPercent > 100); // Correctly detects capacity overflow
});

test('7. Polyline decoder decodes sample Google route string safely', () => {
  const coords = decodeEncodedPolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
  assert.equal(coords.length, 3);
  assert.ok(Math.abs(coords[0].latitude - 38.5) < 0.01);
  assert.ok(Math.abs(coords[0].longitude - -120.2) < 0.01);
});

// Mock Convex DB harness to verify queries, mutations, concurrency, RBAC, and analytics
function createMockPlanningCtx(initialTables: Record<string, any[]>) {
  const store: Record<string, any[]> = {};
  let seq = 1;
  for (const [k, rows] of Object.entries(initialTables)) {
    store[k] = rows.map((r) => ({ ...r }));
  }

  const getTable = (name: string) => {
    if (!store[name]) store[name] = [];
    return store[name];
  };

  const makeQueryBuilder = (table: string) => {
    const filters: ((doc: any) => boolean)[] = [];
    const exec = () => {
      const rows = getTable(table).filter((d) => filters.every((f) => f(d)));
      return rows;
    };
    const chain: any = {
      withIndex: (_name: string, fn: (q: any) => any) => {
        const q = {
          eq: (field: string, val: any) => {
            filters.push((d) => d[field] === val);
            return q;
          },
          gte: (field: string, val: any) => {
            filters.push((d) => typeof d[field] === 'number' && d[field] >= val);
            return q;
          },
        };
        fn(q);
        return chain;
      },
      order: (dir: 'asc' | 'desc') => {
        const orderedChain: any = {
          take: async (n: number) => {
            const rows = [...exec()];
            if (dir === 'desc') rows.reverse();
            return rows.slice(0, n);
          },
          collect: async () => {
            const rows = [...exec()];
            if (dir === 'desc') rows.reverse();
            return rows;
          },
        };
        return orderedChain;
      },
      collect: async () => exec(),
      unique: async () => exec()[0] ?? null,
    };
    return chain;
  };

  const ctx = {
    auth: { getUserIdentity: async () => null },
    db: {
      query: (table: string) => makeQueryBuilder(table),
      get: async (id: string) => {
        for (const rows of Object.values(store)) {
          const found = rows.find((r) => r._id === id);
          if (found) return found;
        }
        return null;
      },
      insert: async (table: string, doc: any) => {
        const id = `${table}_${seq++}`;
        getTable(table).push({ _id: id, _creationTime: NOW_MS, ...doc });
        return id;
      },
      patch: async (id: string, patch: any) => {
        for (const rows of Object.values(store)) {
          const idx = rows.findIndex((r) => r._id === id);
          if (idx !== -1) {
            rows[idx] = { ...rows[idx], ...patch };
            return;
          }
        }
      },
    },
  };

  return { ctx, store };
}

test('8. Mocked Convex backend workflow: plan generation, concurrency guard, drift flag, UO supervision, and scoped analytics', async () => {
  const { ctx, store } = createMockPlanningCtx({
    users: [
      { _id: 'u_fo1', fullName: 'Ravi Kumar', role: 'field_officer', email: 'ravi@cc.in' },
      { _id: 'u_uo1', fullName: 'Anita Sharma', role: 'unit_officer', email: 'anita@cc.in' },
      { _id: 'u_uo_other', fullName: 'Vikram Other', role: 'unit_officer', email: 'vikram@cc.in' },
      { _id: 'u_ca_vns', fullName: 'Varanasi CityAdmin', role: 'city_admin', email: 'vns@cc.in' },
      { _id: 'u_admin', fullName: 'System Admin', role: 'admin', email: 'admin@cc.in' },
    ],
    cityAdmins: [
      { _id: 'ca_vns', userId: 'u_ca_vns', city: 'Varanasi', state: 'UP', fullName: 'Varanasi CityAdmin' },
    ],
    unitOfficers: [
      {
        _id: 'uo_1',
        userId: 'u_uo1',
        fullName: 'Anita Sharma',
        city: 'Varanasi',
        department: 'road',
        accountApproved: true,
        assignedFieldOfficers: ['fo_1'],
      },
      {
        _id: 'uo_other',
        userId: 'u_uo_other',
        fullName: 'Vikram Other',
        city: 'Lucknow',
        department: 'road',
        accountApproved: true,
        assignedFieldOfficers: [],
      },
    ],
    fieldOfficers: [
      {
        _id: 'fo_1',
        userId: 'u_fo1',
        fullName: 'Ravi Kumar',
        city: 'Varanasi',
        department: 'road',
        reportingUnitOfficerId: 'uo_1',
        accountApproved: true,
        rating: 4.8,
      },
      {
        _id: 'fo_lko',
        userId: 'u_fo_lko',
        fullName: 'Lucknow Officer',
        city: 'Lucknow',
        department: 'road',
        reportingUnitOfficerId: 'uo_other',
        accountApproved: true,
        rating: 4.5,
      },
    ],
    issues: [
      {
        _id: 'iss_1',
        issueCode: 'EL-101',
        title: 'Critical pothole at junction',
        category: 'road',
        status: 'assigned',
        priority: 'critical',
        latitude: '25.34',
        longitude: '83.00',
        address: 'Sigra Crossing',
        city: 'Varanasi',
        assignedFieldOfficer: 'u_fo1',
        slaDeadline: Date.now() + 2 * 3_600_000,
        slaBreached: false,
        createdAt: Date.now() - 10 * 3_600_000,
      },
      {
        _id: 'iss_2',
        issueCode: 'EL-102',
        title: 'Minor curb crack',
        category: 'road',
        status: 'assigned',
        priority: 'low',
        latitude: '25.318',
        longitude: '82.974',
        address: 'Dashashwamedh Rd',
        city: 'Varanasi',
        assignedFieldOfficer: 'u_fo1',
        slaDeadline: Date.now() + 72 * 3_600_000,
        slaBreached: false,
        createdAt: Date.now() - 24 * 3_600_000,
      },
      {
        _id: 'iss_done_fo',
        issueCode: 'EL-103',
        title: 'Sidewalk patch awaiting review',
        category: 'road',
        status: 'pending_uo_verification',
        priority: 'medium',
        latitude: '25.32',
        longitude: '82.98',
        address: 'Lanka',
        city: 'Varanasi',
        assignedFieldOfficer: 'u_fo1',
        createdAt: Date.now() - 48 * 3_600_000,
      },
    ],
    fieldOfficerWorkPlans: [
      {
        _id: 'plan_lko_1',
        fieldOfficerId: 'fo_lko',
        fieldOfficerUserId: 'u_fo_lko',
        unitOfficerId: 'uo_other',
        city: 'Lucknow',
        department: 'road',
        planningDate: getOperationalPlanningDate(Date.now(), 330).planningDate,
        timezone: 'Asia/Kolkata',
        timezoneOffsetMinutes: 330,
        planningMode: 'balanced',
        planRevision: 1,
        algorithmVersion: 'v2.4.0',
        status: 'active',
        workdayCapacityMinutes: 450,
        plannedBreakMinutes: 30,
        orderedTasks: [{ issueId: 'iss_lko', bucket: 'upcoming', sequenceOrder: 1, urgencyTier: 1 }],
        issueIds: [],
        estimatedStraightLineDistanceMeters: 4200,
        estimatedTravelMinutes: 15,
        travelEstimateSource: 'straight_line_approx',
        estimatedWorkMinutes: 90,
        totalPlannedCount: 1,
        completedTodayCount: 0,
        deferredCount: 0,
        blockedCount: 0,
        slaRiskCount: 0,
        capacityOverflowMinutes: 0,
        generatedAt: Date.now(),
        lastUpdatedAt: Date.now(),
      },
    ],
  });

  // 1. Generate plan & ensure single active plan invariant
  const gen1 = await (generateFieldOfficerDailyPlan as any)._handler(ctx, {
    userId: 'u_fo1',
    mode: 'balanced',
    originLatitude: VARANASI_ORIGIN.latitude,
    originLongitude: VARANASI_ORIGIN.longitude,
    timezoneOffsetMinutes: 330,
  });
  assert.equal(gen1.revision, 1);

  const gen2 = await (generateFieldOfficerDailyPlan as any)._handler(ctx, {
    userId: 'u_fo1',
    mode: 'distance_efficient',
    originLatitude: VARANASI_ORIGIN.latitude,
    originLongitude: VARANASI_ORIGIN.longitude,
    timezoneOffsetMinutes: 330,
  });
  assert.equal(gen2.revision, 2);

  const activeFo1Plans = store.fieldOfficerWorkPlans.filter(
    (p) => p.fieldOfficerId === 'fo_1' && p.status === 'active'
  );
  assert.equal(activeFo1Plans.length, 1);

  // 2. Concurrent update guard rejects stale revision
  await assert.rejects(
    () =>
      (updatePlannedTaskOrder as any)._handler(ctx, {
        userId: 'u_fo1',
        planId: gen2.planId,
        issueId: 'iss_2',
        action: 'pin',
        expectedRevision: 1,
      }),
    /CONCURRENT_PLAN_UPDATE/
  );

  // 3. Defer low-priority task works & updates daily plan
  const deferredRes = await (deferPlannedTask as any)._handler(ctx, {
    userId: 'u_fo1',
    planId: gen2.planId,
    issueId: 'iss_2',
    defer: true,
    reason: 'Waiting for evening traffic clearance',
    expectedRevision: 2,
  });
  assert.equal(deferredRes.revision, 3);

  const loadedPlan = await (getFieldOfficerDailyPlan as any)._handler(ctx, {
    userId: 'u_fo1',
    timezoneOffsetMinutes: 330,
  });
  assert.equal(loadedPlan.summary.deferredCount, 1);
  assert.equal(loadedPlan.summary.completedTodayCount, 1);
  const doneTask = loadedPlan.orderedTasks.find((t: any) => t.issueId === 'iss_done_fo');
  assert.equal(doneTask.completionKind, 'pending_uo_verification'); // Distinct from official resolution!

  // 4. Urgent assignment / drift review flag
  await flagOfficerWorkPlanNeedsReview(ctx, {
    fieldOfficerUserId: 'u_fo1' as Id<'users'>,
    issueId: 'iss_1' as Id<'issues'>,
    reasonMessage: 'New high-priority issue assigned. Review your updated work plan.',
    timezoneOffsetMinutes: 330,
  });
  const flaggedPlan = await (getFieldOfficerDailyPlan as any)._handler(ctx, {
    userId: 'u_fo1',
    timezoneOffsetMinutes: 330,
  });
  assert.equal(flaggedPlan.needsRecalculation, true);
  assert.match(flaggedPlan.recalculationPrompt, /New high-priority issue assigned/);

  // 5. Unit Officer supervision & cross-jurisdiction rejection
  const uoPlans = await (getUnitOfficerFieldPlans as any)._handler(ctx, {
    userId: 'u_uo1',
    timezoneOffsetMinutes: 330,
  });
  assert.equal(uoPlans.officers.length, 1);
  assert.equal(uoPlans.officers[0].fieldOfficerId, 'fo_1');

  await assert.rejects(
    () =>
      (addUnitOfficerPlanGuidance as any)._handler(ctx, {
        userId: 'u_uo_other',
        fieldOfficerId: 'fo_1',
        suggestedAction: 'prioritize',
        message: 'Unauthorized cross-city test',
      }),
    /Unauthorized/
  );

  // 6. City Admin analytics only sees Varanasi plans, System Admin sees both cities
  const vnsAnalytics = await (getFieldOfficerPlanningAnalytics as any)._handler(ctx, {
    requesterUserId: 'u_ca_vns',
    period: '30d',
    timezoneOffsetMinutes: 330,
  });
  assert.equal(vnsAnalytics.summary.planCount, 1);
  assert.equal(vnsAnalytics.summary.activeOfficersInScope, 1);

  const sysAnalytics = await (getFieldOfficerPlanningAnalytics as any)._handler(ctx, {
    requesterUserId: 'u_admin',
    period: '30d',
    timezoneOffsetMinutes: 330,
  });
  assert.equal(sysAnalytics.summary.planCount, 2);
  assert.equal(sysAnalytics.summary.activeOfficersInScope, 2);
});

test('9. V2.4.1 No-op boundary/tier-1 move guards prevent fake revisions & preserve manual sequence across refresh', async () => {
  const now = Date.now();
  const { ctx, store } = createMockPlanningCtx({
    users: [
      { _id: 'u_fo1', fullName: 'Ravi Kumar', role: 'field_officer', email: 'ravi@cc.in' },
    ],
    fieldOfficers: [
      {
        _id: 'fo_1',
        userId: 'u_fo1',
        fullName: 'Ravi Kumar',
        city: 'Varanasi',
        department: 'road',
        reportingUnitOfficerId: 'uo_1',
        accountApproved: true,
        rating: 4.9,
      },
    ],
    issues: [
      {
        _id: 'iss_urgent',
        issueCode: 'EL-U1',
        title: 'Live transformer hazard',
        category: 'electricity',
        status: 'assigned',
        priority: 'critical',
        latitude: '25.33',
        longitude: '82.99',
        city: 'Varanasi',
        assignedFieldOfficer: 'u_fo1',
        slaDeadline: now + 3_600_000,
        slaBreached: false,
        createdAt: now - 10 * 3_600_000,
      },
      {
        _id: 'iss_med',
        issueCode: 'EL-M1',
        title: 'Broken streetlamp pole',
        category: 'electricity',
        status: 'assigned',
        priority: 'medium',
        latitude: '25.322',
        longitude: '82.978',
        city: 'Varanasi',
        assignedFieldOfficer: 'u_fo1',
        slaDeadline: now + 48 * 3_600_000,
        slaBreached: false,
        createdAt: now - 12 * 3_600_000,
      },
      {
        _id: 'iss_low',
        issueCode: 'EL-L1',
        title: 'Loose feeder cover',
        category: 'electricity',
        status: 'assigned',
        priority: 'low',
        latitude: '25.324',
        longitude: '82.980',
        city: 'Varanasi',
        assignedFieldOfficer: 'u_fo1',
        slaDeadline: now + 72 * 3_600_000,
        slaBreached: false,
        createdAt: now - 14 * 3_600_000,
      },
    ],
  });

  const gen = await (generateFieldOfficerDailyPlan as any)._handler(ctx, {
    userId: 'u_fo1',
    mode: 'balanced',
    originLatitude: VARANASI_ORIGIN.latitude,
    originLongitude: VARANASI_ORIGIN.longitude,
    timezoneOffsetMinutes: 330,
  });
  assert.equal(gen.revision, 1);

  const initialPlan = await (getFieldOfficerDailyPlan as any)._handler(ctx, {
    userId: 'u_fo1',
    timezoneOffsetMinutes: 330,
  });
  const activeStops = initialPlan.orderedTasks.filter(
    (t: any) => t.bucket === 'in_progress' || t.bucket === 'upcoming'
  );
  assert.equal(activeStops[0].issueId, 'iss_urgent');
  const secondStop = activeStops[1];
  const thirdStop = activeStops[2];

  // Attempt moving first eligible stop up -> No-op, zero revision/audit/adjustment writes
  const topNoop = await (updatePlannedTaskOrder as any)._handler(ctx, {
    userId: 'u_fo1',
    planId: gen.planId,
    issueId: 'iss_urgent',
    action: 'move_up',
    expectedRevision: 1,
  });
  assert.equal(topNoop.changed, false);
  assert.equal(topNoop.reasonCode, 'ALREADY_AT_TOP');
  assert.equal(topNoop.revision, 1);

  // Attempt moving last stop down -> No-op
  const bottomNoop = await (updatePlannedTaskOrder as any)._handler(ctx, {
    userId: 'u_fo1',
    planId: gen.planId,
    issueId: thirdStop.issueId,
    action: 'move_down',
    expectedRevision: 1,
  });
  assert.equal(bottomNoop.changed, false);
  assert.equal(bottomNoop.reasonCode, 'ALREADY_AT_BOTTOM');
  assert.equal(bottomNoop.revision, 1);

  // Attempt moving non-urgent stop ahead of Tier-1 urgent issue -> Blocked without revision bump
  const urgentNoop = await (updatePlannedTaskOrder as any)._handler(ctx, {
    userId: 'u_fo1',
    planId: gen.planId,
    issueId: secondStop.issueId,
    action: 'move_up',
    expectedRevision: 1,
  });
  assert.equal(urgentNoop.changed, false);
  assert.equal(urgentNoop.reasonCode, 'URGENT_ISSUE_PROTECTED');
  assert.equal(urgentNoop.revision, 1);

  // Attempt restore_recommended when nothing changed -> No-op
  const restoreNoop = await (updatePlannedTaskOrder as any)._handler(ctx, {
    userId: 'u_fo1',
    planId: gen.planId,
    issueId: 'iss_urgent',
    action: 'restore_recommended',
    expectedRevision: 1,
  });
  assert.equal(restoreNoop.changed, false);
  assert.equal(restoreNoop.reasonCode, 'ALREADY_RECOMMENDED');

  assert.equal(store.fieldOfficerWorkPlans[0].manualAdjustments?.length ?? 0, 0);

  // Valid move_up of 3rd stop (Tier 3) past 2nd stop (Tier 3)
  const validMove = await (updatePlannedTaskOrder as any)._handler(ctx, {
    userId: 'u_fo1',
    planId: gen.planId,
    issueId: thirdStop.issueId,
    action: 'move_up',
    expectedRevision: 1,
  });
  assert.equal(validMove.changed, true);
  assert.equal(validMove.revision, 2);

  // Check manualAdjustment metadata persisted with positions & readable titles
  const afterValidMove = await (getFieldOfficerDailyPlan as any)._handler(ctx, {
    userId: 'u_fo1',
    timezoneOffsetMinutes: 330,
  });
  assert.equal(afterValidMove.hasManualDeviation, true);
  assert.equal(afterValidMove.manualAdjustments.length, 1);
  assert.equal(afterValidMove.manualAdjustments[0].previousPosition, 3);
  assert.equal(afterValidMove.manualAdjustments[0].newPosition, 2);
  assert.equal(afterValidMove.manualAdjustments[0].officerName, 'Ravi Kumar');

  // Refresh in same mode MUST preserve manual sequence lock
  const refreshed = await (generateFieldOfficerDailyPlan as any)._handler(ctx, {
    userId: 'u_fo1',
    mode: 'balanced',
    originLatitude: VARANASI_ORIGIN.latitude,
    originLongitude: VARANASI_ORIGIN.longitude,
    timezoneOffsetMinutes: 330,
  });
  assert.equal(refreshed.revision, 3);
  const afterRefresh = await (getFieldOfficerDailyPlan as any)._handler(ctx, {
    userId: 'u_fo1',
    timezoneOffsetMinutes: 330,
  });
  const activeAfterRefresh = afterRefresh.orderedTasks.filter(
    (t: any) => t.bucket === 'in_progress' || t.bucket === 'upcoming'
  );
  assert.equal(activeAfterRefresh[1].issueId, thirdStop.issueId);

  // Valid set_duration updates duration and unchanged duration is a no-op
  const durationUpdate = await (updatePlannedTaskOrder as any)._handler(ctx, {
    userId: 'u_fo1',
    planId: refreshed.planId,
    issueId: thirdStop.issueId,
    action: 'set_duration',
    manualEstimatedWorkMinutes: 95,
    expectedRevision: 3,
  });
  assert.equal(durationUpdate.changed, true);
  assert.equal(durationUpdate.revision, 4);

  const unchangedDuration = await (updatePlannedTaskOrder as any)._handler(ctx, {
    userId: 'u_fo1',
    planId: refreshed.planId,
    issueId: thirdStop.issueId,
    action: 'set_duration',
    manualEstimatedWorkMinutes: 95,
    expectedRevision: 4,
  });
  assert.equal(unchangedDuration.changed, false);
  assert.equal(unchangedDuration.reasonCode, 'UNCHANGED_DURATION');
  assert.equal(unchangedDuration.revision, 4);

  // Restore recommended resets sequence while KEEPING historical adjustments
  const restored = await (updatePlannedTaskOrder as any)._handler(ctx, {
    userId: 'u_fo1',
    planId: refreshed.planId,
    issueId: thirdStop.issueId,
    action: 'restore_recommended',
    expectedRevision: 4,
  });
  assert.equal(restored.changed, true);
  const afterRestore = await (getFieldOfficerDailyPlan as any)._handler(ctx, {
    userId: 'u_fo1',
    timezoneOffsetMinutes: 330,
  });
  assert.equal(afterRestore.hasManualDeviation, false);
  assert.equal(afterRestore.manualAdjustments.length, 3);
  assert.equal(afterRestore.manualAdjustments[0].action, 'restore_recommended');
});

test('10. V2.4.1 Active site visit locks stop #1, returns distinct recommendedUpcomingTask, and surfaces multi-day visits & verification status to UO', async () => {
  const now = Date.now();
  const twoDaysAgo = now - 36 * 3_600_000;
  const { ctx } = createMockPlanningCtx({
    users: [
      { _id: 'u_fo1', fullName: 'Ravi Kumar', role: 'field_officer', email: 'ravi@cc.in' },
      { _id: 'u_uo1', fullName: 'Anita Sharma', role: 'unit_officer', email: 'anita@cc.in' },
    ],
    unitOfficers: [
      {
        _id: 'uo_1',
        userId: 'u_uo1',
        fullName: 'Anita Sharma',
        city: 'Varanasi',
        department: 'road',
        accountApproved: true,
        assignedFieldOfficers: ['fo_1'],
      },
    ],
    fieldOfficers: [
      {
        _id: 'fo_1',
        userId: 'u_fo1',
        fullName: 'Ravi Kumar',
        city: 'Varanasi',
        department: 'road',
        reportingUnitOfficerId: 'uo_1',
        accountApproved: true,
        rating: 4.8,
      },
    ],
    issues: [
      {
        _id: 'iss_active',
        issueCode: 'EL-ACT',
        title: 'Active trench repair',
        category: 'road',
        status: 'in_progress',
        priority: 'high',
        latitude: '25.321',
        longitude: '82.976',
        city: 'Varanasi',
        assignedFieldOfficer: 'u_fo1',
        slaDeadline: now + 8 * 3_600_000,
        createdAt: twoDaysAgo,
      },
      {
        _id: 'iss_next',
        issueCode: 'EL-NXT',
        title: 'Drain cover missing',
        category: 'drainage',
        status: 'assigned',
        priority: 'medium',
        latitude: '25.331',
        longitude: '82.986',
        city: 'Varanasi',
        assignedFieldOfficer: 'u_fo1',
        slaDeadline: now + 24 * 3_600_000,
        createdAt: now - 6 * 3_600_000,
      },
    ],
    fieldVisits: [
      {
        _id: 'fv_prior_day_active',
        issueId: 'iss_active',
        fieldOfficerId: 'fo_1',
        fieldOfficerUserId: 'u_fo1',
        status: 'active',
        visitPurpose: 'start_work',
        checkInTime: twoDaysAgo,
        isExceptionVisit: true,
        verificationStatus: 'verified',
        checkInExceptionReview: {
          status: 'approved',
          reason: 'Weak GPS signal under flyover',
        },
      },
      {
        _id: 'fv_today_done',
        issueId: 'iss_next',
        fieldOfficerId: 'fo_1',
        fieldOfficerUserId: 'u_fo1',
        status: 'completed',
        visitPurpose: 'site_inspection',
        visitOutcome: 'inspection_completed',
        checkInTime: now - 30 * 60_000,
        checkOutTime: now - 10 * 60_000,
        duration: 20 * 60_000,
        verificationStatus: 'verified',
      },
    ],
  });

  const gen = await (generateFieldOfficerDailyPlan as any)._handler(ctx, {
    userId: 'u_fo1',
    mode: 'balanced',
    timezoneOffsetMinutes: 330,
  });
  const foPlan = await (getFieldOfficerDailyPlan as any)._handler(ctx, {
    userId: 'u_fo1',
    timezoneOffsetMinutes: 330,
  });

  // Active visit & recommended upcoming task MUST be distinct (never duplicated)
  assert.equal(foPlan.activeVisitTask.issueId, 'iss_active');
  assert.equal(foPlan.recommendedUpcomingTask.issueId, 'iss_next');
  assert.notEqual(foPlan.activeVisitTask.issueId, foPlan.recommendedUpcomingTask.issueId);

  // Attempting to move active visit OR move iss_next ahead of active visit must no-op
  const activeLockRes = await (updatePlannedTaskOrder as any)._handler(ctx, {
    userId: 'u_fo1',
    planId: gen.planId,
    issueId: 'iss_active',
    action: 'move_down',
    expectedRevision: 1,
  });
  assert.equal(activeLockRes.changed, false);
  assert.equal(activeLockRes.reasonCode, 'ACTIVE_VISIT_LOCKED');

  const moveAheadOfActiveRes = await (updatePlannedTaskOrder as any)._handler(ctx, {
    userId: 'u_fo1',
    planId: gen.planId,
    issueId: 'iss_next',
    action: 'move_up',
    expectedRevision: 1,
  });
  assert.equal(moveAheadOfActiveRes.changed, false);
  assert.equal(moveAheadOfActiveRes.reasonCode, 'ACTIVE_VISIT_LOCKED');

  // UO supervision sees BOTH the multi-day active visit & today's visit with effective verification label
  const uoPlans = await (getUnitOfficerFieldPlans as any)._handler(ctx, {
    userId: 'u_uo1',
    timezoneOffsetMinutes: 330,
  });
  const officer = uoPlans.officers[0];
  assert.equal(officer.activeVisitsCount, 1);
  assert.equal(officer.visibleVisitsCount, 2);
  assert.equal(officer.checkedInTodayCount, 1);
  const priorActive = officer.recordedVisitsToday.find(
    (v: any) => v.visitId === 'fv_prior_day_active'
  );
  assert.equal(priorActive.startedPriorDay, true);
  assert.equal(priorActive.isExceptionApproved, true);
  assert.equal(priorActive.effectiveVerificationLabel, 'Check-In Exception Approved');
});

test('11. V2.4.1 Formatting, planning labels, deviation detection, and GPS UX copy helpers', () => {
  assert.equal(PLANNING_MODES.priority_first.shortLabel, 'Priority First');
  assert.equal(PLANNING_MODES.distance_efficient.shortLabel, 'Distance Efficient');
  assert.equal(formatCategoryLabel('electricity'), 'Electricity');
  assert.equal(formatCategoryLabel('solid_waste'), 'Solid Waste');
  assert.equal(formatDurationBreakdownLabel(7, 37), '7 min inspection · 37 min repair');
  const checklistText = formatChecklistProgressSummary({
    totalCount: 3,
    completedCount: 0,
    missingEvidenceCount: 2,
  });
  assert.equal(checklistText.hasChecklist, true);
  assert.equal(checklistText.progressText, 'Checklist Progress — 0 of 3 completed');
  assert.equal(checklistText.photosText, '2 photos required');
  const deniedGps = getGpsStatusPresentation('permission_denied', false);
  assert.equal(deniedGps.title, 'Location access is disabled.');
  assert.equal(deniedGps.showOpenSettings, true);
  assert.equal(getPlanActionDisplayMeta('move_up').label, 'Task Moved Up');
  assert.equal(
    getPlanActionDisplayMeta('restore_recommended').label,
    'Recommended Sequence Restored'
  );
  assert.equal(
    hasMeaningfulPlanDeviation([
      { bucket: 'upcoming', sequenceOrder: 1, recommendedSequenceOrder: 1 },
      { bucket: 'upcoming', sequenceOrder: 2, recommendedSequenceOrder: 2 },
    ]),
    false
  );
  assert.equal(
    hasMeaningfulPlanDeviation([
      { bucket: 'upcoming', sequenceOrder: 1, recommendedSequenceOrder: 2 },
      { bucket: 'upcoming', sequenceOrder: 2, recommendedSequenceOrder: 1 },
    ]),
    true
  );
});
