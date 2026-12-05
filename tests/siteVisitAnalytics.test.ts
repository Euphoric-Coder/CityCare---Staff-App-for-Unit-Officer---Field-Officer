import test from 'node:test';
import assert from 'node:assert/strict';

import * as siteVisitAnalytics from '../convex/siteVisitAnalytics';

function handlerOf(fn: unknown): (ctx: any, args: any) => Promise<any> {
  const candidate = fn as { _handler?: (ctx: any, args: any) => Promise<any> };
  if (!candidate || typeof candidate._handler !== 'function') {
    throw new Error('Expected Convex query with _handler');
  }
  return candidate._handler;
}

class InMemoryAnalyticsDb {
  private tables = new Map<string, Map<string, any>>();

  private ensureTable(name: string): Map<string, any> {
    let tbl = this.tables.get(name);
    if (!tbl) {
      tbl = new Map();
      this.tables.set(name, tbl);
    }
    return tbl;
  }

  seed(table: string, id: string, doc: Record<string, any>) {
    this.ensureTable(table).set(id, { _id: id, _creationTime: Date.now(), ...doc });
    return id;
  }

  async get(id: string) {
    for (const tbl of this.tables.values()) {
      if (tbl.has(id)) {
        const doc = tbl.get(id);
        return doc ? { ...doc } : null;
      }
    }
    return null;
  }

  all(table: string) {
    return Array.from(this.ensureTable(table).values()).map((d) => ({ ...d }));
  }

  query(table: string) {
    let items = this.all(table);
    let orderDir: 'asc' | 'desc' = 'asc';
    const applyOrder = (arr: any[]) => (orderDir === 'desc' ? [...arr].reverse() : [...arr]);

    const chain: any = {
      withIndex: (_name: string, cb?: (q: any) => any) => {
        if (cb) {
          const ops: ((doc: any) => boolean)[] = [];
          const q: any = {
            eq: (f: string, v: any) => {
              ops.push((d) => d[f] === v);
              return q;
            },
            gte: (f: string, v: any) => {
              ops.push((d) => typeof d[f] === 'number' && d[f] >= v);
              return q;
            },
            gt: (f: string, v: any) => {
              ops.push((d) => typeof d[f] === 'number' && d[f] > v);
              return q;
            },
            lte: (f: string, v: any) => {
              ops.push((d) => typeof d[f] === 'number' && d[f] <= v);
              return q;
            },
            lt: (f: string, v: any) => {
              ops.push((d) => typeof d[f] === 'number' && d[f] < v);
              return q;
            },
          };
          cb(q);
          items = items.filter((d) => ops.every((fn) => fn(d)));
        }
        return chain;
      },
      order: (dir: 'asc' | 'desc') => {
        orderDir = dir;
        return chain;
      },
      collect: async () => applyOrder(items),
      first: async () => applyOrder(items)[0] ?? null,
      unique: async () => {
        const res = applyOrder(items);
        if (res.length > 1) throw new Error(`Expected unique result, got ${res.length}`);
        return res[0] ?? null;
      },
    };
    return chain;
  }
}

function createCtx(db: InMemoryAnalyticsDb, identitySubject?: string) {
  return {
    db,
    auth: {
      getUserIdentity: async () => (identitySubject ? { subject: identitySubject } : null),
    },
  };
}

function seedActors(db: InMemoryAnalyticsDb) {
  db.seed('users', 'user_fo1', {
    role: 'field_officer',
    fullName: 'Rohan Sharma',
    email: 'fo1@city.in',
  });
  db.seed('users', 'user_fo2', {
    role: 'field_officer',
    fullName: 'Amit Verma',
    email: 'fo2@city.in',
  });
  db.seed('users', 'user_fo_lucknow', {
    role: 'field_officer',
    fullName: 'Vikram Singh',
    email: 'fo3@city.in',
  });
  db.seed('users', 'user_uo1', {
    role: 'unit_officer',
    fullName: 'Ankit Tripathi',
    email: 'uo1@city.in',
  });
  db.seed('users', 'user_uo_water', {
    role: 'unit_officer',
    fullName: 'Neha Gupta',
    email: 'uo2@city.in',
  });
  db.seed('users', 'user_ca_varanasi', {
    role: 'city_admin',
    fullName: 'City Admin VNS',
    email: 'ca@city.in',
  });
  db.seed('users', 'user_admin', {
    role: 'admin',
    fullName: 'System Admin',
    email: 'admin@city.in',
  });
  db.seed('users', 'user_citizen', {
    role: 'citizen',
    fullName: 'Citizen One',
    email: 'cit@city.in',
  });

  db.seed('unitOfficers', 'uo_1', {
    userId: 'user_uo1',
    fullName: 'Ankit Tripathi',
    city: 'Varanasi',
    department: 'road',
    accountApproved: true,
    assignedFieldOfficers: ['fo_1'],
  });
  db.seed('unitOfficers', 'uo_water', {
    userId: 'user_uo_water',
    fullName: 'Neha Gupta',
    city: 'Varanasi',
    department: 'water',
    accountApproved: true,
    assignedFieldOfficers: ['fo_2'],
  });

  db.seed('fieldOfficers', 'fo_1', {
    userId: 'user_fo1',
    fullName: 'Rohan Sharma',
    city: 'Varanasi',
    department: 'road',
    reportingUnitOfficerId: 'uo_1',
    accountApproved: true,
  });
  db.seed('fieldOfficers', 'fo_2', {
    userId: 'user_fo2',
    fullName: 'Amit Verma',
    city: 'Varanasi',
    department: 'water',
    reportingUnitOfficerId: 'uo_water',
    accountApproved: true,
  });
  db.seed('fieldOfficers', 'fo_lucknow', {
    userId: 'user_fo_lucknow',
    fullName: 'Vikram Singh',
    city: 'Lucknow',
    department: 'road',
    accountApproved: true,
  });

  db.seed('cityAdmins', 'ca_1', {
    userId: 'user_ca_varanasi',
    fullName: 'City Admin VNS',
    city: 'Varanasi',
    state: 'Uttar Pradesh',
  });

  return db;
}

const getFOAnalytics = handlerOf(siteVisitAnalytics.getFieldOfficerVisitAnalytics);
const getUOAnalytics = handlerOf(siteVisitAnalytics.getUnitOfficerVisitAnalytics);
const getCityAnalytics = handlerOf(siteVisitAnalytics.getCitySiteVisitAnalytics);
const getSystemAnalytics = handlerOf(siteVisitAnalytics.getSystemSiteVisitAnalytics);
const getExportCsv = handlerOf(siteVisitAnalytics.getSiteVisitAnalyticsExportData);

test('1. Empty database returns safe null rates and zero counts without throwing', async () => {
  const db = seedActors(new InMemoryAnalyticsDb());
  const ctx = createCtx(db);

  const foRes = await getFOAnalytics(ctx, { userId: 'user_fo1', period: '30d' });
  assert.equal(foRes.summary.totalVisits, 0);
  assert.equal(foRes.summary.completedVisits, 0);
  assert.equal(foRes.summary.gpsVerificationRate, null);
  assert.equal(foRes.summary.locationComplianceRate, null);
  assert.equal(foRes.summary.averageDurationMs, null);
  assert.equal(foRes.summary.medianDurationMs, null);
  assert.equal(foRes.summary.averageVisitsPerResolvedIssue, null);
  assert.equal(foRes.workCycleSummary.complianceRate, null);
  assert.equal(foRes.weeklyActivity.length, 7);

  const sysRes = await getSystemAnalytics(ctx, { adminUserId: 'user_admin', period: '30d' });
  assert.equal(sysRes.summary.totalVisits, 0);
  assert.equal(sysRes.cityBreakdown.length, 0);
});

test('2. Manual Scenario (Section 34): 4 visits in 1 work cycle produce exact totals, durations, verification & compliance', async () => {
  const db = seedActors(new InMemoryAnalyticsDb());
  const ctx = createCtx(db);
  const now = Date.now();
  const min = 60_000;

  db.seed('issues', 'issue_1', {
    issueCode: 'EL-JQH4W1',
    title: 'Road pothole cluster',
    category: 'road',
    department: 'road',
    city: 'Varanasi',
    status: 'pending_uo_verification',
    assignedUnitOfficer: 'user_uo1',
    assignedFieldOfficer: 'user_fo1',
    workCycle: 1,
    createdAt: now - 6 * 3600_000,
  });

  // Visit 01: Site Inspection, 45 minutes, GPS Verified
  db.seed('fieldVisits', 'visit_1', {
    issueId: 'issue_1',
    fieldOfficerId: 'fo_1',
    fieldOfficerUserId: 'user_fo1',
    checkInTime: now - 300 * min,
    checkOutTime: now - 255 * min,
    duration: 45 * min,
    checkInLatitude: 25.282,
    checkInLongitude: 82.996,
    checkInAccuracy: 8,
    checkInDistance: 32,
    checkOutDistance: 26,
    initialVisitPurpose: 'site_inspection',
    visitPurpose: 'site_inspection',
    visitOutcome: 'inspection_completed',
    status: 'completed',
    verificationStatus: 'verified',
    workCycle: 1,
    createdAt: now - 300 * min,
    updatedAt: now - 255 * min,
  });

  // Visit 02: Resource Assessment, 7 minutes, Approved location exception
  db.seed('fieldVisits', 'visit_2', {
    issueId: 'issue_1',
    fieldOfficerId: 'fo_1',
    fieldOfficerUserId: 'user_fo1',
    checkInTime: now - 240 * min,
    checkOutTime: now - 233 * min,
    duration: 7 * min,
    checkInLatitude: 25.291,
    checkInLongitude: 83.01,
    checkInAccuracy: 12,
    checkInDistance: 900,
    checkOutDistance: 910,
    initialVisitPurpose: 'resource_assessment',
    visitPurpose: 'resource_assessment',
    visitOutcome: 'assessment_completed',
    status: 'completed',
    verificationStatus: 'requires_review',
    isExceptionVisit: true,
    exceptionReviewStatus: 'approved',
    checkInExceptionReview: {
      status: 'approved',
      requestedAt: now - 240 * min,
      reviewedAt: now - 236 * min,
      reviewedBy: 'user_uo1',
      reviewerRole: 'unit_officer',
      reason: 'Restricted site access',
    },
    checkOutExceptionReview: {
      status: 'approved',
      requestedAt: now - 233 * min,
      reviewedAt: now - 231 * min,
      reviewedBy: 'user_uo1',
      reviewerRole: 'unit_officer',
      reason: 'Working at nearby authorized location',
    },
    workCycle: 1,
    createdAt: now - 240 * min,
    updatedAt: now - 231 * min,
  });

  // Visit 03: Start Work, 60 minutes, Partial Work Completed, GPS Verified
  db.seed('fieldVisits', 'visit_3', {
    issueId: 'issue_1',
    fieldOfficerId: 'fo_1',
    fieldOfficerUserId: 'user_fo1',
    checkInTime: now - 180 * min,
    checkOutTime: now - 120 * min,
    duration: 60 * min,
    checkInLatitude: 25.282,
    checkInLongitude: 82.996,
    checkInAccuracy: 10,
    checkInDistance: 15,
    checkOutDistance: 18,
    initialVisitPurpose: 'start_work',
    visitPurpose: 'start_work',
    visitOutcome: 'partial_work_completed',
    status: 'completed',
    verificationStatus: 'verified',
    workCycle: 1,
    createdAt: now - 180 * min,
    updatedAt: now - 120 * min,
  });

  // Visit 04: Continue Work, 90 minutes, Work Completed, GPS Verified
  db.seed('fieldVisits', 'visit_4', {
    issueId: 'issue_1',
    fieldOfficerId: 'fo_1',
    fieldOfficerUserId: 'user_fo1',
    checkInTime: now - 100 * min,
    checkOutTime: now - 10 * min,
    duration: 90 * min,
    checkInLatitude: 25.282,
    checkInLongitude: 82.996,
    checkInAccuracy: 9,
    checkInDistance: 12,
    checkOutDistance: 14,
    initialVisitPurpose: 'continue_work',
    visitPurpose: 'continue_work',
    visitOutcome: 'work_completed',
    status: 'completed',
    verificationStatus: 'verified',
    workCycle: 1,
    createdAt: now - 100 * min,
    updatedAt: now - 10 * min,
  });

  const [fo, uo, city, sys] = await Promise.all([
    getFOAnalytics(ctx, { userId: 'user_fo1', period: '30d' }),
    getUOAnalytics(ctx, { userId: 'user_uo1', period: '30d' }),
    getCityAnalytics(ctx, { cityAdminUserId: 'user_ca_varanasi', period: '30d' }),
    getSystemAnalytics(ctx, { adminUserId: 'user_admin', period: '30d' }),
  ]);

  for (const res of [fo, uo, city, sys]) {
    assert.equal(res.summary.totalVisits, 4);
    assert.equal(res.summary.completedVisits, 4);
    assert.equal(res.summary.totalDurationMs, 202 * min);
    assert.equal(res.summary.workPurposeDurationMs, 150 * min);
    assert.equal(res.summary.preliminaryDurationMs, 52 * min);
    assert.equal(res.summary.workCompletedOutcomes, 1);
    assert.equal(res.summary.partialWorkCompletedOutcomes, 1);
    assert.equal(res.summary.gpsVerifiedVisits, 3);
    assert.equal(res.summary.approvedExceptionVisits, 1); // Never counted as GPS verified
    assert.equal(res.summary.gpsVerificationRate, 75);
    assert.equal(res.summary.locationComplianceRate, 100);
    assert.equal(res.workCycleSummary.totalDistinctCycles, 1);
    assert.equal(res.workCycleSummary.cyclesReadyForSubmission, 1);
    assert.equal(res.exceptionSummary.arrivalExceptionRequests, 1);
    assert.equal(res.exceptionSummary.departureExceptionRequests, 1);
    assert.equal(res.exceptionSummary.approvedArrivalExceptions, 1);
    assert.equal(res.exceptionSummary.approvedDepartureExceptions, 1);
    assert.equal(res.exceptionSummary.averageReviewResponseMs, 3 * min); // avg(4m, 2m) = 3m
    assert.equal(res.exceptionSummary.medianReviewResponseMs, 3 * min);
  }
});

test('3. Purpose-transition interval attribution splits time accurately without double-counting visit', async () => {
  const db = seedActors(new InMemoryAnalyticsDb());
  const ctx = createCtx(db);
  const now = Date.now();
  const min = 60_000;

  db.seed('issues', 'issue_t1', {
    issueCode: 'TR-100',
    category: 'road',
    department: 'road',
    city: 'Varanasi',
    status: 'in_progress',
    assignedUnitOfficer: 'user_uo1',
    assignedFieldOfficer: 'user_fo1',
    workCycle: 1,
  });

  // 10:00 check-in (site_inspection) -> 10:20 changed to start_work -> 12:00 check-out
  // Total: 120m (20m inspection, 100m work)
  db.seed('fieldVisits', 'visit_trans', {
    issueId: 'issue_t1',
    fieldOfficerId: 'fo_1',
    fieldOfficerUserId: 'user_fo1',
    checkInTime: now - 120 * min,
    checkOutTime: now,
    duration: 120 * min,
    checkInDistance: 20,
    checkOutDistance: 20,
    initialVisitPurpose: 'site_inspection',
    visitPurpose: 'start_work',
    purposeHistory: [
      {
        previousPurpose: 'site_inspection',
        newPurpose: 'start_work',
        reason: 'Inspection complete, starting repair',
        changedAt: now - 100 * min,
      },
    ],
    visitOutcome: 'work_completed',
    status: 'completed',
    verificationStatus: 'verified',
    workCycle: 1,
  });

  const uo = await getUOAnalytics(ctx, { userId: 'user_uo1', period: '7d' });
  assert.equal(uo.summary.totalVisits, 1); // NOT 2 visits
  assert.equal(uo.summary.totalDurationMs, 120 * min);
  assert.equal(uo.summary.inspectionDurationMs, 20 * min);
  assert.equal(uo.summary.workPurposeDurationMs, 100 * min);
  assert.equal(uo.purposeDistribution.visitsWithPurposeChange, 1);
  assert.equal(uo.purposeDistribution.commonTransitions[0].label, 'Site Inspection -> Start Work');
});

test('4. Active carry-over, cancelled visits, invalid durations, legacy ambiguous approvals, & preliminary-only cycles handled safely', async () => {
  const db = seedActors(new InMemoryAnalyticsDb());
  const ctx = createCtx(db);
  const now = Date.now();
  const day = 86_400_000;

  db.seed('issues', 'issue_mix', {
    issueCode: 'MIX-1',
    category: 'road',
    department: 'road',
    city: 'Varanasi',
    status: 'assigned',
    assignedUnitOfficer: 'user_uo1',
    assignedFieldOfficer: 'user_fo1',
    workCycle: 1,
  });

  // Active visit that started 10 days ago (carried over into '7d' window; must NOT count as started in 7d)
  db.seed('fieldVisits', 'visit_carry_active', {
    issueId: 'issue_mix',
    fieldOfficerId: 'fo_1',
    fieldOfficerUserId: 'user_fo1',
    checkInTime: now - 10 * day,
    checkInDistance: 30,
    initialVisitPurpose: 'site_inspection',
    visitPurpose: 'site_inspection',
    status: 'active',
    verificationStatus: 'verified',
    workCycle: 1,
  });

  // Cancelled visit in 7d (must NOT get fabricated outcome or enter work duration)
  db.seed('fieldVisits', 'visit_cancelled', {
    issueId: 'issue_mix',
    fieldOfficerId: 'fo_1',
    fieldOfficerUserId: 'user_fo1',
    checkInTime: now - 2 * day,
    checkOutTime: now - 2 * day + 600_000,
    initialVisitPurpose: 'start_work',
    visitPurpose: 'start_work',
    status: 'cancelled',
    verificationStatus: 'verified',
    workCycle: 1,
  });

  // Legacy completed visit with invalid negative duration & no purpose/outcome
  db.seed('fieldVisits', 'visit_legacy_bad', {
    issueId: 'issue_mix',
    fieldOfficerId: 'fo_1',
    fieldOfficerUserId: 'user_fo1',
    checkInTime: now - 1 * day,
    checkOutTime: now - 1 * day - 1000, // invalid negative duration
    duration: -1000,
    checkInDistance: 900,
    checkOutDistance: 900,
    status: 'completed',
    verificationStatus: 'requires_review',
    isExceptionVisit: true,
    exceptionReviewStatus: 'approved', // Legacy single approval with both arrival + departure variance => ambiguous
  });

  // Preliminary-only inspection visit completed in 7d on issue_prelim
  db.seed('issues', 'issue_prelim', {
    issueCode: 'PRE-1',
    category: 'road',
    department: 'road',
    city: 'Varanasi',
    status: 'assigned',
    assignedUnitOfficer: 'user_uo1',
    assignedFieldOfficer: 'user_fo1',
    workCycle: 1,
  });
  db.seed('fieldVisits', 'visit_prelim', {
    issueId: 'issue_prelim',
    fieldOfficerId: 'fo_1',
    fieldOfficerUserId: 'user_fo1',
    checkInTime: now - 3 * day,
    checkOutTime: now - 3 * day + 1_200_000,
    duration: 1_200_000,
    checkInDistance: 20,
    checkOutDistance: 25,
    initialVisitPurpose: 'site_inspection',
    visitPurpose: 'site_inspection',
    visitOutcome: 'inspection_completed',
    status: 'completed',
    verificationStatus: 'verified',
    workCycle: 1,
  });

  const uo = await getUOAnalytics(ctx, { userId: 'user_uo1', period: '7d' });
  assert.equal(uo.summary.visitsStartedInPeriod, 3); // carry-over active NOT counted as started in 7d
  assert.equal(uo.summary.activeVisits, 1);
  assert.equal(uo.summary.activeCarriedOver, 1);
  assert.equal(uo.summary.cancelledVisits, 1);
  assert.equal(uo.summary.completedVisits, 2); // visit_legacy_bad + visit_prelim
  assert.equal(uo.summary.totalDurationMs, 1_200_000); // negative duration ignored cleanly
  assert.equal(uo.dataQuality.invalidDurationCount, 1);
  assert.equal(uo.dataQuality.legacyVisitsCount, 1);
  assert.equal(uo.dataQuality.ambiguousLegacyReviews, 1);
  // Ambiguous legacy approval must NOT increment arrival or departure approved totals
  assert.equal(uo.exceptionSummary.approvedArrivalExceptions, 0);
  assert.equal(uo.exceptionSummary.approvedDepartureExceptions, 0);
  // Inspection-only cycle is preliminaryOnly, not readyForSubmission
  assert.equal(uo.workCycleSummary.cyclesPreliminaryOnly, 1);
  assert.equal(uo.workCycleSummary.cyclesReadyForSubmission, 0);
  assert.equal(uo.workCycleSummary.cyclesUnknownLegacy, 1);
});

test('5. Authorization, privacy (no raw GPS / private notes), custom date bounds, multi-city filters & CSV formula injection protection', async () => {
  const db = seedActors(new InMemoryAnalyticsDb());
  const ctx = createCtx(db);
  const now = Date.now();

  db.seed('issues', 'issue_lko', {
    issueCode: 'LKO-1',
    category: 'road',
    department: 'road',
    city: 'Lucknow',
    status: 'resolved',
    resolvedAt: now - 3600_000,
    assignedFieldOfficer: 'user_fo_lucknow',
    workCycle: 2,
  });

  db.seed('fieldVisits', 'visit_lko', {
    issueId: 'issue_lko',
    fieldOfficerId: 'fo_lucknow',
    fieldOfficerUserId: 'user_fo_lucknow',
    checkInTime: now - 7200_000,
    checkOutTime: now - 3600_000,
    duration: 3600_000,
    checkInLatitude: 26.8467,
    checkInLongitude: 80.9462,
    checkInNotes: 'PRIVATE_NOTE_DO_NOT_LEAK',
    checkOutNotes: 'PRIVATE_CHECKOUT_DO_NOT_LEAK',
    initialVisitPurpose: 'rework',
    visitPurpose: 'rework',
    visitOutcome: 'work_completed',
    status: 'completed',
    verificationStatus: 'verified',
    workCycle: 2,
  });

  // Citizen denied all staff endpoints & exports
  await assert.rejects(
    () => getFOAnalytics(ctx, { userId: 'user_citizen', period: '30d' }),
    /Unauthorized/i
  );
  await assert.rejects(
    () => getCityAnalytics(ctx, { cityAdminUserId: 'user_citizen', period: '30d' }),
    /Unauthorized/i
  );
  await assert.rejects(
    () => getSystemAnalytics(ctx, { adminUserId: 'user_citizen', period: '30d' }),
    /Unauthorized/i
  );
  await assert.rejects(
    () =>
      getExportCsv(ctx, {
        requesterUserId: 'user_fo1',
        exportType: 'officer_summary',
      }),
    /Unauthorized/i
  );

  // Unit officer denied officer from other department/city
  await assert.rejects(
    () =>
      getUOAnalytics(ctx, {
        userId: 'user_uo1',
        period: '30d',
        fieldOfficerId: 'fo_2',
      }),
    /outside your jurisdiction/i
  );

  // City admin denied officer outside Varanasi & denied cross-city summary export
  await assert.rejects(
    () =>
      getCityAnalytics(ctx, {
        cityAdminUserId: 'user_ca_varanasi',
        period: '30d',
        fieldOfficerId: 'fo_lucknow',
      }),
    /outside your city/i
  );
  await assert.rejects(
    () =>
      getExportCsv(ctx, {
        requesterUserId: 'user_ca_varanasi',
        exportType: 'city_summary',
      }),
    /Unauthorized/i
  );

  // Custom date range exceeding 366 days rejected
  await assert.rejects(
    () =>
      getSystemAnalytics(ctx, {
        adminUserId: 'user_admin',
        period: 'custom',
        customStartMs: now - 400 * 86_400_000,
        customEndMs: now,
      }),
    /366 days/i
  );

  // System admin sees Lucknow visit + privacy guaranteed (no GPS coords or private notes)
  const sys = await getSystemAnalytics(ctx, {
    adminUserId: 'user_admin',
    period: '30d',
    city: 'Lucknow',
  });
  assert.equal(sys.summary.totalVisits, 1);
  assert.equal(sys.workCycleSummary.reworkCycles, 1);
  assert.equal(sys.summary.averageVisitsPerResolvedIssue, 1);
  const serialized = JSON.stringify(sys);
  assert.equal(serialized.includes('26.8467'), false);
  assert.equal(serialized.includes('80.9462'), false);
  assert.equal(serialized.includes('PRIVATE_NOTE_DO_NOT_LEAK'), false);
  assert.equal(serialized.includes('PRIVATE_CHECKOUT_DO_NOT_LEAK'), false);

  // CSV Formula Injection sanitization check
  db.seed('fieldOfficers', 'fo_formula', {
    userId: 'user_fo_lucknow',
    fullName: '=CMD("calc")',
    city: 'Lucknow',
    department: 'road',
    accountApproved: true,
  });
  db.seed('fieldVisits', 'visit_formula', {
    issueId: 'issue_lko',
    fieldOfficerId: 'fo_formula',
    checkInTime: now - 5000_000,
    checkOutTime: now - 4000_000,
    duration: 1000_000,
    initialVisitPurpose: 'start_work',
    visitPurpose: 'start_work',
    visitOutcome: 'work_completed',
    status: 'completed',
    verificationStatus: 'verified',
    workCycle: 2,
  });

  const csvRes = await getExportCsv(ctx, {
    requesterUserId: 'user_admin',
    exportType: 'officer_summary',
    city: 'Lucknow',
  });
  assert.equal(csvRes.csvContent.includes('"\'=CMD(""calc"")"'), true);
});
