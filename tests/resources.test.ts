import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ALLOWED_REQUEST_STATUS_TRANSITIONS,
  canTransitionResourceRequestStatus,
  canTransitionShortageEscalationStatus,
  computeInventoryAvailabilityStatus,
  computeLineItemQuantities,
  deriveRequestStatusFromItems,
  evaluateIssueResourceReadiness,
  getDeterministicResourceRecommendations,
  isActiveShortageEscalationStatus,
  normalizeShortageEscalationStatus,
  validateGeminiResourceSuggestions,
  validatePositiveUnitQuantity,
} from '../lib/resourceConfig';
import * as resources from '../convex/resources';
import * as workChecklists from '../convex/workChecklists';
import * as workPlans from '../convex/workPlans';
import * as issues from '../convex/issues';
import * as unitOfficers from '../convex/unitOfficers';
import * as fieldVisits from '../convex/fieldVisits';

function handlerOf(fn: unknown): (ctx: any, args: any) => Promise<any> {
  const candidate = fn as { _handler?: (ctx: any, args: any) => Promise<any> };
  if (!candidate || typeof candidate._handler !== 'function') {
    throw new Error('Expected Convex function with _handler');
  }
  return candidate._handler;
}

class InMemoryResourceDb {
  private tables = new Map<string, Map<string, any>>();
  private seq = 1;
  system = {
    get: async (id: string) => this.get(id),
  };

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

  async insert(table: string, doc: Record<string, any>) {
    const id = `${table}_${this.seq++}`;
    this.ensureTable(table).set(id, { _id: id, _creationTime: Date.now(), ...doc });
    return id;
  }

  async patch(id: string, fields: Record<string, any>) {
    for (const tbl of this.tables.values()) {
      if (tbl.has(id)) {
        const existing = tbl.get(id);
        tbl.set(id, { ...existing, ...fields });
        return;
      }
    }
    throw new Error(`Document not found for patch: ${id}`);
  }

  async delete(id: string) {
    for (const tbl of this.tables.values()) {
      if (tbl.has(id)) {
        tbl.delete(id);
        return;
      }
    }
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
            lte: (f: string, v: any) => {
              ops.push((d) => typeof d[f] === 'number' && d[f] <= v);
              return q;
            },
          };
          cb(q);
          items = items.filter((doc) => ops.every((fn) => fn(doc)));
        }
        return chain;
      },
      filter: (cb: (q: any) => any) => {
        const evalExpr = (expr: any, doc: any): boolean => {
          if (typeof expr === 'function') return Boolean(expr(doc));
          return Boolean(expr);
        };
        const q: any = {
          field: (f: string) => (doc: any) => doc[f],
          eq: (a: any, b: any) => (doc: any) => {
            const left = typeof a === 'function' ? a(doc) : a;
            const right = typeof b === 'function' ? b(doc) : b;
            return left === right;
          },
          and: (...parts: any[]) => (doc: any) => parts.every((p) => evalExpr(p, doc)),
        };
        const pred = cb(q);
        items = items.filter((doc) => evalExpr(pred, doc));
        return chain;
      },
      order: (dir: 'asc' | 'desc') => {
        orderDir = dir;
        return chain;
      },
      take: async (n: number) => applyOrder(items).slice(0, n),
      collect: async () => applyOrder(items),
      first: async () => applyOrder(items)[0] ?? null,
      unique: async () => {
        const res = applyOrder(items);
        return res[0] ?? null;
      },
    };
    return chain;
  }
}

function makeCtx(db: InMemoryResourceDb, authUserId?: string) {
  return {
    db,
    auth: authUserId
      ? {
          getUserIdentity: async () => ({ subject: authUserId }),
        }
      : undefined,
    storage: {
      generateUploadUrl: async () => 'https://upload.convex.test/signed-url',
      getUrl: async (sid: string) => `https://storage.convex.test/${sid}`,
      delete: async (sid: string) => {
        await db.delete(sid);
      },
    },
  };
}

function seedCoreWorld(db: InMemoryResourceDb) {
  const now = Date.now();
  db.seed('users', 'user_admin', {
    fullName: 'System Admin',
    email: 'sysadmin@citycare.in',
    role: 'admin',
    city: 'Varanasi',
  });
  db.seed('users', 'user_ca', {
    fullName: 'City Admin VNS',
    email: 'ca@citycare.in',
    role: 'city_admin',
    city: 'Varanasi',
  });
  db.seed('cityAdmins', 'ca_1', {
    userId: 'user_ca',
    city: 'Varanasi',
    state: 'Uttar Pradesh',
    status: 'approved',
    accountApproved: true,
    fullName: 'City Admin VNS',
  });
  db.seed('users', 'user_ca_other', {
    fullName: 'City Admin LKO',
    email: 'ca_lko@citycare.in',
    role: 'city_admin',
    city: 'Lucknow',
  });
  db.seed('cityAdmins', 'ca_lko', {
    userId: 'user_ca_other',
    city: 'Lucknow',
    state: 'Uttar Pradesh',
    status: 'approved',
    accountApproved: true,
    fullName: 'City Admin LKO',
  });
  db.seed('users', 'user_uo', {
    fullName: 'Anita Sharma',
    email: 'anita@citycare.in',
    role: 'unit_officer',
    city: 'Varanasi',
  });
  db.seed('unitOfficers', 'uo_1', {
    userId: 'user_uo',
    fullName: 'Anita Sharma',
    city: 'Varanasi',
    state: 'Uttar Pradesh',
    department: 'electricity',
    status: 'approved',
    accountApproved: true,
    assignedFieldOfficers: ['fo_1', 'fo_2'],
  });
  db.seed('users', 'user_fo', {
    fullName: 'Ravi Kumar',
    email: 'ravi@citycare.in',
    role: 'field_officer',
    city: 'Varanasi',
  });
  db.seed('fieldOfficers', 'fo_1', {
    userId: 'user_fo',
    fullName: 'Ravi Kumar',
    city: 'Varanasi',
    state: 'Uttar Pradesh',
    department: 'electricity',
    reportingUnitOfficerId: 'uo_1',
    status: 'approved',
    accountApproved: true,
    assignedIssueIds: ['issue_1'],
    rating: 4.9,
  });
  db.seed('users', 'user_fo2', {
    fullName: 'Mohan Verma',
    email: 'mohan@citycare.in',
    role: 'field_officer',
    city: 'Varanasi',
  });
  db.seed('fieldOfficers', 'fo_2', {
    userId: 'user_fo2',
    fullName: 'Mohan Verma',
    city: 'Varanasi',
    state: 'Uttar Pradesh',
    department: 'electricity',
    reportingUnitOfficerId: 'uo_1',
    status: 'approved',
    accountApproved: true,
    assignedIssueIds: [],
    rating: 4.6,
  });
  db.seed('users', 'user_citizen', {
    fullName: 'Asha Devi',
    email: 'asha@citizen.in',
    role: 'citizen',
    city: 'Varanasi',
  });
  db.seed('issues', 'issue_1', {
    issueCode: 'EL-STREET-01',
    title: 'Replace non-functioning streetlights near Dashashwamedh',
    description: 'Three pole LED fixtures have burnt drivers and need ladder + electrician team.',
    category: 'electricity',
    subcategory: ['Streetlight Repair'],
    priority: 'high',
    status: 'assigned',
    city: 'Varanasi',
    state: 'Uttar Pradesh',
    latitude: '25.3069',
    longitude: '83.0104',
    reportedBy: 'user_citizen',
    assignedUnitOfficer: 'user_uo',
    assignedFieldOfficer: 'user_fo',
    workCycle: 1,
    slaDeadline: now + 8 * 3600000,
    createdAt: now - 3600000,
  });
}

test('Section 29.1 & 29.2: Deterministic config helpers, status state machine, and Gemini suggestion validation', () => {
  assert.equal(
    computeInventoryAvailabilityStatus({
      resourceType: 'consumable_material',
      totalStock: 10,
      availableQuantity: 10,
      reservedQuantity: 0,
      issuedQuantity: 0,
      minStockThreshold: 3,
      operationalCondition: 'operational',
    }),
    'available'
  );
  assert.equal(
    computeInventoryAvailabilityStatus({
      resourceType: 'consumable_material',
      totalStock: 10,
      availableQuantity: 2,
      reservedQuantity: 0,
      issuedQuantity: 0,
      minStockThreshold: 3,
      operationalCondition: 'operational',
    }),
    'low_stock'
  );
  assert.equal(
    computeInventoryAvailabilityStatus({
      resourceType: 'reusable_equipment',
      totalStock: 4,
      availableQuantity: 0,
      reservedQuantity: 4,
      issuedQuantity: 0,
      minStockThreshold: 2,
      operationalCondition: 'operational',
    }),
    'allocated'
  );
  assert.equal(
    computeInventoryAvailabilityStatus({
      resourceType: 'consumable_material',
      totalStock: 0,
      availableQuantity: 0,
      reservedQuantity: 0,
      issuedQuantity: 0,
      minStockThreshold: 2,
      operationalCondition: 'operational',
    }),
    'out_of_stock'
  );
  assert.equal(
    computeInventoryAvailabilityStatus({
      resourceType: 'reusable_equipment',
      totalStock: 5,
      availableQuantity: 5,
      reservedQuantity: 0,
      issuedQuantity: 0,
      minStockThreshold: 1,
      operationalCondition: 'needs_maintenance',
    }),
    'maintenance'
  );

  assert.ok(canTransitionResourceRequestStatus('pending_approval', 'approved'));
  assert.ok(!canTransitionResourceRequestStatus('completed', 'approved'));
  assert.ok(ALLOWED_REQUEST_STATUS_TRANSITIONS.issued.includes('received'));

  const recs = getDeterministicResourceRecommendations({
    category: 'electricity',
    subcategory: 'Streetlight Repair',
    description: 'LED fixture dark on street pole wiring',
  });
  assert.ok(recs.length >= 2);
  assert.ok(recs.every((r) => Boolean(r.source) && r.isAdvisory === true));

  const validated = validateGeminiResourceSuggestions([
    { resourceName: 'Insulation Tape', resourceType: 'consumable_material', resourceCategory: 'electrical', unit: 'pieces', suggestedQuantity: 2, rationale: 'Seal joints' },
    { resourceName: 'AB', resourceType: 'invalid_type', unit: 'unknown', suggestedQuantity: -5 },
  ]);
  assert.equal(validated.length, 1);
  assert.equal(validated[0].isAdvisory, true);
  assert.equal(validated[0].source, 'gemini_advisory');

  assert.equal(
    deriveRequestStatusFromItems('pending_approval', [
      {
        requestedQuantity: 5,
        approvedQuantity: 3,
        awaitingQuantity: 2,
        reservedQuantity: 0,
        issuedQuantity: 0,
        receivedQuantity: 0,
        consumedQuantity: 0,
        unusedQuantity: 0,
        damagedQuantity: 0,
        returnedQuantity: 0,
        pendingReturnQuantity: 0,
        itemStatus: 'partially_approved',
        resourceType: 'consumable_material',
      },
    ]),
    'partially_approved'
  );
});

test('Section 30 Complete E2E Workflow: City Admin seeds 10 LED lights -> FO requests 3 -> UO approves, reserves & issues 3 -> FO acks remotely -> GPS check-in -> consumes 2 -> returns 1 -> UO confirms 1 -> 8 available & 2 consumed', async () => {
  const db = new InMemoryResourceDb();
  seedCoreWorld(db);
  const caCtx = makeCtx(db, 'user_ca');
  const foCtx = makeCtx(db, 'user_fo');
  const uoCtx = makeCtx(db, 'user_uo');

  // 1. City Admin adds LED Streetlights inventory with initial stock of 10
  const created = await handlerOf(resources.createResourceInventoryItem)(caCtx, {
    userId: 'user_ca',
    name: 'LED Streetlight 60W',
    code: 'EL-LED-60',
    resourceCategory: 'electrical',
    resourceType: 'consumable_material',
    unit: 'pieces',
    description: '60W municipal LED luminaire',
    initialQuantity: 10,
    minStockThreshold: 3,
    storageLocation: 'Central Electrical Depot, Sigra',
    department: 'electricity',
    operationalCondition: 'operational',
  });
  const invId = created.inventoryId;
  assert.ok(invId);

  // 2. FO opens Issue Details and gets recommendations matched to live inventory
  const recView = await handlerOf(resources.getIssueResourceRecommendations)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_1',
  });
  assert.ok(recView.deterministicRecommendations.length > 0);
  const ledMatch = recView.deterministicRecommendations.find((r: any) =>
    String(r.resourceName).toLowerCase().includes('led streetlight')
  );
  assert.ok(ledMatch, 'Expected LED recommendation to match live inventory');
  assert.equal(ledMatch.inventoryMatch.availableQuantity, 10);

  // 3. FO requests 3 units remotely (NO active GPS check-in required for request submission!)
  const reqCreated = await handlerOf(resources.createResourceRequest)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_1',
    items: [
      {
        inventoryId: invId,
        isCustomRequest: false,
        resourceName: 'LED Streetlight 60W',
        resourceType: 'consumable_material',
        resourceCategory: 'electrical',
        unit: 'pieces',
        requestedQuantity: 3,
      },
    ],
    justification: 'Three poles reported burnt drivers during inspection.',
    urgency: 'normal',
  });
  const requestId = reqCreated.requestId;

  // Verify UO sees pending request on console queries
  const uoReqs = await handlerOf(resources.getUnitOfficerResourceRequests)(uoCtx, {
    userId: 'user_uo',
  });
  assert.equal(uoReqs.summary.pendingCount, 1);
  const uoDash = await handlerOf(resources.getUnitOfficerResourceDashboard)(uoCtx, {
    userId: 'user_uo',
  });
  assert.equal(uoDash.inventorySummary.totalItems, 1);

  // 4. UO reviews and approves the request
  await handlerOf(resources.reviewResourceRequest)(uoCtx, {
    userId: 'user_uo',
    requestId,
    decision: 'approve_all',
    notes: 'Approved 3 LED fixtures.',
  });

  // 5. UO reserves 3 units -> available = 7, reserved = 3
  await handlerOf(resources.reserveResources)(uoCtx, {
    userId: 'user_uo',
    requestId,
    collectionLocation: 'Central Electrical Depot, Sigra',
  });
  let inv = await db.get(invId);
  assert.equal(inv.availableQuantity, 7);
  assert.equal(inv.reservedQuantity, 3);
  assert.equal(inv.totalStock, 10);

  // 6. UO issues 3 units -> reserved = 0, issued = 3
  await handlerOf(resources.issueResources)(uoCtx, {
    userId: 'user_uo',
    requestId,
    collectionLocation: 'Central Electrical Depot, Sigra',
    notes: 'Handed over at depot counter.',
  });
  inv = await db.get(invId);
  assert.equal(inv.availableQuantity, 7);
  assert.equal(inv.reservedQuantity, 0);
  assert.equal(inv.issuedQuantity, 3);

  // 7. FO remotely acknowledges receipt of 3 units (no GPS check-in required for depot pickup)
  let reqDoc = await db.get(requestId);
  const itemId = reqDoc.items[0].itemId;
  await handlerOf(resources.acknowledgeResourceReceipt)(foCtx, {
    userId: 'user_fo',
    requestId,
    receipts: [{ itemId, receivedQuantity: 3 }],
    notes: 'Verified 3 sealed boxes.',
  });

  // 8. Attempting on-site consumption WITHOUT GPS check-in (even when issue is in_progress) MUST fail!
  await db.patch('issue_1', { status: 'in_progress' });
  await assert.rejects(
    () =>
      handlerOf(resources.recordResourceConsumption)(foCtx, {
        userId: 'user_fo',
        requestId,
        itemId,
        consumedDelta: 2,
      }),
    /check in|check-in|GPS/i
  );

  // 9. FO checks in with GPS at issue site using real checkInToIssue and consumes 2 units on site
  await handlerOf(fieldVisits.checkInToIssue)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_1',
    latitude: 25.3069,
    longitude: 83.0104,
    accuracy: 10,
    visitPurpose: 'continue_work',
  });
  await handlerOf(resources.recordResourceConsumption)(foCtx, {
    userId: 'user_fo',
    requestId,
    itemId,
    consumedDelta: 2,
    notes: 'Replaced 2 damaged fixtures on poles #4 and #5.',
  });
  inv = await db.get(invId);
  assert.equal(inv.issuedQuantity, 1);
  assert.equal(inv.consumedQuantity, 2);
  assert.equal(inv.totalStock, 8);
  assert.equal(inv.availableQuantity, 7);

  // 10. FO returns remaining 1 unused unit (works without requiring check-in too)
  await handlerOf(resources.requestResourceReturn)(foCtx, {
    userId: 'user_fo',
    requestId,
    itemId,
    returnQuantity: 1,
    condition: 'operational',
    notes: 'Third pole only needed fuse reset; returning sealed LED unit.',
  });

  // 11. UO confirms return of 1 unit
  await handlerOf(resources.confirmResourceReturn)(uoCtx, {
    userId: 'user_uo',
    requestId,
    itemId,
    returnedGoodQuantity: 1,
    damagedOrLostQuantity: 0,
    condition: 'operational',
    notes: 'Sealed box returned in operational condition.',
  });

  // 12. Verify final ledger & City Admin inventory: 8 available, 2 consumed, 0 reserved, 0 issued, request completed!
  inv = await db.get(invId);
  reqDoc = await db.get(requestId);
  assert.equal(inv.totalStock, 8);
  assert.equal(inv.availableQuantity, 8);
  assert.equal(inv.reservedQuantity, 0);
  assert.equal(inv.issuedQuantity, 0);
  assert.equal(inv.consumedQuantity, 2);
  assert.equal(reqDoc.status, 'completed');

  const analytics = await handlerOf(resources.getResourceAnalytics)(caCtx, {
    requesterUserId: 'user_ca',
    period: '30d',
  });
  assert.equal(analytics.summary.fulfilledRequestsCount, 1);
  assert.equal(analytics.mostConsumedMaterials[0].consumedQty, 2);
});

test('Section 29 Edge Cases: Negative stock / double reservation prevention, cross-city isolation, partial approval, rejection reason, equipment return vs damage', async () => {
  const db = new InMemoryResourceDb();
  seedCoreWorld(db);
  const caCtx = makeCtx(db, 'user_ca');
  const caOtherCtx = makeCtx(db, 'user_ca_other');
  const foCtx = makeCtx(db, 'user_fo');
  const uoCtx = makeCtx(db, 'user_uo');

  const { inventoryId: matId } = await handlerOf(resources.createResourceInventoryItem)(caCtx, {
    userId: 'user_ca',
    name: 'Armoured Cable',
    code: 'EL-CBL-1',
    resourceCategory: 'electrical',
    resourceType: 'consumable_material',
    unit: 'metres',
    initialQuantity: 5,
    minStockThreshold: 2,
    storageLocation: 'Sigra Depot',
    department: 'electricity',
  });

  const { inventoryId: eqId } = await handlerOf(resources.createResourceInventoryItem)(caCtx, {
    userId: 'user_ca',
    name: 'Hydraulic Ladder',
    code: 'EQ-LAD-1',
    resourceCategory: 'heavy_machinery',
    resourceType: 'reusable_equipment',
    unit: 'pieces',
    initialQuantity: 2,
    minStockThreshold: 1,
    storageLocation: 'Sigra Depot',
    department: 'electricity',
    assetIdentifiers: ['LAD-01', 'LAD-02'],
  });

  // Cross-city City Admin cannot adjust Varanasi stock
  await assert.rejects(
    () =>
      handlerOf(resources.recordStockAdjustment)(caOtherCtx, {
        userId: 'user_ca_other',
        inventoryId: matId,
        adjustmentType: 'add',
        quantity: 10,
        reason: 'Cross city test',
      }),
    /another city|cross-city/i
  );

  // Stock deduction below available is rejected
  await assert.rejects(
    () =>
      handlerOf(resources.recordStockAdjustment)(caCtx, {
        userId: 'user_ca',
        inventoryId: matId,
        adjustmentType: 'deduct',
        quantity: 99,
        reason: 'Should fail on negative stock',
      }),
    /cannot deduct|currently available/i
  );

  // Rejection requires a clear reason
  const reqRej = await handlerOf(resources.createResourceRequest)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_1',
    items: [
      {
        inventoryId: matId,
        isCustomRequest: false,
        resourceName: 'Armoured Cable',
        resourceType: 'consumable_material',
        resourceCategory: 'electrical',
        unit: 'metres',
        requestedQuantity: 4,
      },
    ],
    justification: 'Need cable run replacement',
  });

  await assert.rejects(
    () =>
      handlerOf(resources.reviewResourceRequest)(uoCtx, {
        userId: 'user_uo',
        requestId: reqRej.requestId,
        decision: 'reject',
        reason: 'no',
      }),
    /reason/i
  );

  await handlerOf(resources.reviewResourceRequest)(uoCtx, {
    userId: 'user_uo',
    requestId: reqRej.requestId,
    decision: 'reject',
    reason: 'Duplicate request from inspection visit',
  });
  assert.equal((await db.get(reqRej.requestId)).status, 'rejected');

  // Partial approval + concurrent reservation check + equipment return with 1 damaged & 1 good
  const reqEq = await handlerOf(resources.createResourceRequest)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_1',
    items: [
      {
        inventoryId: matId,
        isCustomRequest: false,
        resourceName: 'Armoured Cable',
        resourceType: 'consumable_material',
        resourceCategory: 'electrical',
        unit: 'metres',
        requestedQuantity: 8, // more than 5 available -> partial approve 3, awaiting 5
      },
      {
        inventoryId: eqId,
        isCustomRequest: false,
        resourceName: 'Hydraulic Ladder',
        resourceType: 'reusable_equipment',
        resourceCategory: 'heavy_machinery',
        unit: 'pieces',
        requestedQuantity: 2,
      },
    ],
    justification: 'Need ladder and cable for pole #7',
  });

  const reqDoc = await db.get(reqEq.requestId);
  const matItem = reqDoc.items[0];
  const eqItem = reqDoc.items[1];

  await handlerOf(resources.reviewResourceRequest)(uoCtx, {
    userId: 'user_uo',
    requestId: reqEq.requestId,
    decision: 'partial_approve',
    itemDecisions: [
      { itemId: matItem.itemId, approvedQuantity: 3, awaitingQuantity: 5, decisionReason: 'Reserve 3m immediately, rest pending shipment' },
      { itemId: eqItem.itemId, approvedQuantity: 2, awaitingQuantity: 0 },
    ],
    notes: 'Partial cable approved + 2 ladders approved.',
  });
  assert.equal((await db.get(reqEq.requestId)).status, 'partially_approved');

  // Reserve & double-reserve structured no-op check (V2.5.1)
  await handlerOf(resources.reserveResources)(uoCtx, {
    userId: 'user_uo',
    requestId: reqEq.requestId,
  });
  const dupReserve = await handlerOf(resources.reserveResources)(uoCtx, {
    userId: 'user_uo',
    requestId: reqEq.requestId,
  });
  assert.equal(dupReserve.success, false);
  assert.equal(dupReserve.noOp, true);
  assert.equal(dupReserve.code, 'ALL_RESERVED');

  // Issue & double-issue structured no-op check (V2.5.1)
  await handlerOf(resources.issueResources)(uoCtx, {
    userId: 'user_uo',
    requestId: reqEq.requestId,
    collectionLocation: 'Sigra Depot',
  });
  const dupIssue = await handlerOf(resources.issueResources)(uoCtx, {
    userId: 'user_uo',
    requestId: reqEq.requestId,
    collectionLocation: 'Sigra Depot',
  });
  assert.equal(dupIssue.success, false);
  assert.equal(dupIssue.noOp, true);
  assert.equal(dupIssue.code, 'NOTHING_READY_TO_ISSUE');

  // Ack receipt of 2 ladders & check equipment damage tracking (damaged NOT restored to available)
  await handlerOf(resources.acknowledgeResourceReceipt)(foCtx, {
    userId: 'user_fo',
    requestId: reqEq.requestId,
    receipts: [
      { itemId: matItem.itemId, receivedQuantity: 3 },
      { itemId: eqItem.itemId, receivedQuantity: 2 },
    ],
  });
  await handlerOf(resources.requestResourceReturn)(foCtx, {
    userId: 'user_fo',
    requestId: reqEq.requestId,
    itemId: eqItem.itemId,
    returnQuantity: 2,
    notes: '1 ladder fine, 1 rung cracked',
  });
  await handlerOf(resources.confirmResourceReturn)(uoCtx, {
    userId: 'user_uo',
    requestId: reqEq.requestId,
    itemId: eqItem.itemId,
    returnedGoodQuantity: 1,
    damagedOrLostQuantity: 1,
    condition: 'partially_damaged',
    notes: 'One ladder sent for repair',
  });

  const eqInv = await db.get(eqId);
  assert.equal(eqInv.availableQuantity, 1); // Only the 1 good ladder returned to available!
  assert.equal(eqInv.issuedQuantity, 0);
  assert.equal(eqInv.totalStock, 1); // Total active usable stock reflects 1 removed as damaged
});

test('Section 29 Shortage Escalation, Checklist Readiness & Planner Blocker Protection + Cancellation/Reassignment Custody', async () => {
  const db = new InMemoryResourceDb();
  seedCoreWorld(db);
  const caCtx = makeCtx(db, 'user_ca');
  const foCtx = makeCtx(db, 'user_fo');
  const uoCtx = makeCtx(db, 'user_uo');

  const { inventoryId: pipeId } = await handlerOf(resources.createResourceInventoryItem)(caCtx, {
    userId: 'user_ca',
    name: 'Copper Busbar',
    code: 'EL-BUS-0',
    resourceCategory: 'electrical',
    resourceType: 'consumable_material',
    unit: 'pieces',
    initialQuantity: 0,
    minStockThreshold: 2,
    storageLocation: 'Sigra Depot',
    department: 'electricity',
  });

  // Escalate shortage -> City Admin resolves with replenish -> Planner & Checklist reflect readiness
  const reqOut = await handlerOf(resources.createResourceRequest)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_1',
    items: [
      {
        inventoryId: pipeId,
        isCustomRequest: false,
        resourceName: 'Copper Busbar',
        resourceType: 'consumable_material',
        resourceCategory: 'electrical',
        unit: 'pieces',
        requestedQuantity: 2,
      },
    ],
    justification: 'Feeder pillar busbar corroded',
  });

  const reqDocBefore = await db.get(reqOut.requestId);
  await handlerOf(resources.reviewResourceRequest)(uoCtx, {
    userId: 'user_uo',
    requestId: reqOut.requestId,
    decision: 'partial_approve',
    itemDecisions: [{ itemId: reqDocBefore.items[0].itemId, approvedQuantity: 0, awaitingQuantity: 2, decisionReason: 'Zero stock in depot' }],
  });

  const { escalationId } = await handlerOf(resources.escalateResourceShortage)(uoCtx, {
    userId: 'user_uo',
    requestId: reqOut.requestId,
    inventoryId: pipeId,
    resourceName: 'Copper Busbar',
    resourceType: 'consumable_material',
    unit: 'pieces',
    requiredQuantity: 2,
    availableQuantity: 0,
    affectedIssueIds: ['issue_1'],
    priority: 'high',
    slaImpactSummary: 'SLA expires within 8h',
    shortageExplanation: 'Urgent depot restock required for feeder pillar repair.',
  });

  // Readiness helper reports blocker on awaiting_availability + open shortage escalation
  const reqsForIssue = await handlerOf(resources.getIssueResourceRequests)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_1',
  });
  const readinessBlocked = evaluateIssueResourceReadiness(reqsForIssue.requests);
  assert.equal(readinessBlocked.status, 'awaiting_materials');
  assert.equal(readinessBlocked.isConfirmedBlocker, true);

  // Smart Work Planner preserves confirmed blocker flag while keeping critical issues visible
  const now = Date.now();
  db.seed('issues', 'issue_crit', {
    issueCode: 'EL-CRIT-01',
    title: 'Live wire sparking over main market',
    description: 'High voltage hazard',
    category: 'electricity',
    priority: 'critical',
    status: 'assigned',
    city: 'Varanasi',
    state: 'Uttar Pradesh',
    latitude: '25.3110',
    longitude: '83.0080',
    reportedBy: 'user_citizen',
    assignedUnitOfficer: 'user_uo',
    assignedFieldOfficer: 'user_fo',
    workCycle: 1,
    slaDeadline: now + 1 * 3600000,
    createdAt: now - 1800000,
  });
  await handlerOf(workPlans.generateFieldOfficerDailyPlan)(foCtx, {
    userId: 'user_fo',
    mode: 'priority_first',
    originLatitude: 25.307,
    originLongitude: 83.01,
  });
  const dailyPlan = await handlerOf(workPlans.getFieldOfficerDailyPlan)(foCtx, {
    userId: 'user_fo',
  });
  assert.ok(dailyPlan?.plan, 'Expected Smart Work Plan to be generated');
  const blockedTask = dailyPlan.orderedTasks.find((t: any) => t.issueId === 'issue_1');
  const critTask = dailyPlan.orderedTasks.find((t: any) => t.issueId === 'issue_crit');
  assert.equal(blockedTask.bucket, 'blocked');
  assert.equal(critTask.bucket, 'upcoming');

  // City Admin resolves shortage by replenishing 5 busbars -> escalation marked resolved
  await handlerOf(resources.resolveResourceShortageEscalation)(caCtx, {
    userId: 'user_ca',
    escalationId,
    resolutionType: 'replenished',
    replenishQuantity: 5,
    resolutionNotes: 'Emergency procurement delivered 5 copper busbars to Sigra depot.',
  });
  const resolvedEsc = await db.get(escalationId);
  assert.equal(resolvedEsc.status, 'resolved');
  assert.equal((await db.get(pipeId)).availableQuantity, 5);

  // Notification deduplication check
  const notifsBefore = db.all('notifications').length;
  assert.ok(notifsBefore > 0);
  const dedupeKeys = db.all('notifications').map((n: any) => n.dedupeKey).filter(Boolean);
  assert.equal(dedupeKeys.length, new Set(dedupeKeys).size);

  // Work Checklist integration returns resourceReadiness summary
  const clView = await handlerOf(workChecklists.getIssueChecklist)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_1',
  });
  assert.ok(clView.resourceReadiness, 'Expected getIssueChecklist to expose resourceReadiness');

  // Test reassignment preserves existing FO custody & issue cancellation releases unissued reservations
  const { inventoryId: helmetId } = await handlerOf(resources.createResourceInventoryItem)(caCtx, {
    userId: 'user_ca',
    name: 'Insulated Gloves',
    code: 'SF-GLV-1',
    resourceCategory: 'safety_gear',
    resourceType: 'reusable_equipment',
    unit: 'sets',
    initialQuantity: 4,
    minStockThreshold: 1,
    storageLocation: 'Sigra Depot',
    department: 'electricity',
  });

  const reqReservedOnly = await handlerOf(resources.createResourceRequest)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_1',
    items: [
      {
        inventoryId: helmetId,
        isCustomRequest: false,
        resourceName: 'Insulated Gloves',
        resourceType: 'reusable_equipment',
        resourceCategory: 'safety_gear',
        unit: 'sets',
        requestedQuantity: 2,
      },
    ],
    justification: 'Safety gloves for live testing',
  });
  await handlerOf(resources.reviewResourceRequest)(uoCtx, {
    userId: 'user_uo',
    requestId: reqReservedOnly.requestId,
    decision: 'approve_all',
  });
  await handlerOf(resources.reserveResources)(uoCtx, {
    userId: 'user_uo',
    requestId: reqReservedOnly.requestId,
  });
  assert.equal((await db.get(helmetId)).reservedQuantity, 2);

  // Cancel issue -> unissued reservation MUST be released automatically!
  await handlerOf(issues.withdrawIssue)(makeCtx(db, 'user_citizen'), {
    issueId: 'issue_1',
    userId: 'user_citizen',
    withdrawalReason: 'Citizen withdrew test issue',
    withdrawalCategory: 'resolved_on_own',
  });
  const helmetAfterCancel = await db.get(helmetId);
  assert.equal(helmetAfterCancel.reservedQuantity, 0);
  assert.equal(helmetAfterCancel.availableQuantity, 4);
  assert.equal((await db.get(reqReservedOnly.requestId)).status, 'cancelled');

  // Reassignment preserves issued custody on active issue
  const { inventoryId: fuseId } = await handlerOf(resources.createResourceInventoryItem)(caCtx, {
    userId: 'user_ca',
    name: 'HRC Fuse',
    code: 'EL-FUSE-1',
    resourceCategory: 'electrical',
    resourceType: 'consumable_material',
    unit: 'pieces',
    initialQuantity: 6,
    minStockThreshold: 1,
    storageLocation: 'Sigra Depot',
    department: 'electricity',
  });
  const reqIssued = await handlerOf(resources.createResourceRequest)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_crit',
    items: [
      {
        inventoryId: fuseId,
        isCustomRequest: false,
        resourceName: 'HRC Fuse',
        resourceType: 'consumable_material',
        resourceCategory: 'electrical',
        unit: 'pieces',
        requestedQuantity: 2,
      },
    ],
    justification: 'Replace blown feeder fuses',
  });
  await handlerOf(resources.reviewResourceRequest)(uoCtx, {
    userId: 'user_uo',
    requestId: reqIssued.requestId,
    decision: 'approve_all',
  });
  await handlerOf(resources.reserveResources)(uoCtx, {
    userId: 'user_uo',
    requestId: reqIssued.requestId,
  });
  await handlerOf(resources.issueResources)(uoCtx, {
    userId: 'user_uo',
    requestId: reqIssued.requestId,
    collectionLocation: 'Sigra Depot',
  });
  await handlerOf(unitOfficers.assignIssueToFieldOfficer)(uoCtx, {
    issueId: 'issue_crit',
    fieldOfficerId: 'fo_2',
    assignedBy: 'user_uo',
    issueTitle: 'Live wire sparking over main market',
    issueCode: 'EL-CRIT-01',
    isReassign: true,
    reassignmentReason: 'Shift handover',
  });
  // Issued custody stays with prior FO until reconciled/returned, and history records handover
  const reassignedReq = await db.get(reqIssued.requestId);
  assert.equal(reassignedReq.fieldOfficerUserId, 'user_fo');
  assert.ok(
    reassignedReq.history.some((h: any) => h.action === 'custody_preserved_on_reassignment'),
    'Expected custody_preserved_on_reassignment history entry'
  );
  assert.equal((await db.get(fuseId)).issuedQuantity, 2);
});

test('Section 29 Custom Requests Linking & Rework Cycle Separation', async () => {
  const db = new InMemoryResourceDb();
  seedCoreWorld(db);
  const caCtx = makeCtx(db, 'user_ca');
  const foCtx = makeCtx(db, 'user_fo');
  const uoCtx = makeCtx(db, 'user_uo');

  // FO requests a custom item not yet in inventory
  const customReq = await handlerOf(resources.createResourceRequest)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_1',
    items: [
      {
        isCustomRequest: true,
        resourceName: 'Weatherproof Junction Box',
        resourceType: 'consumable_material',
        resourceCategory: 'electrical',
        unit: 'pieces',
        requestedQuantity: 2,
      },
    ],
    justification: 'Pole junction box cracked cleanly',
  });
  const reqDoc = await db.get(customReq.requestId);
  const customItemId = reqDoc.items[0].itemId;

  // City Admin later stocks it
  const { inventoryId: boxId } = await handlerOf(resources.createResourceInventoryItem)(caCtx, {
    userId: 'user_ca',
    name: 'Weatherproof Junction Box',
    code: 'EL-JBOX-1',
    resourceCategory: 'electrical',
    resourceType: 'consumable_material',
    unit: 'pieces',
    initialQuantity: 10,
    minStockThreshold: 2,
    storageLocation: 'Sigra Depot',
    department: 'electricity',
  });

  // UO approves & links custom item to newly stocked inventory
  await handlerOf(resources.reviewResourceRequest)(uoCtx, {
    userId: 'user_uo',
    requestId: customReq.requestId,
    decision: 'approve_all',
    itemDecisions: [{ itemId: customItemId, approvedQuantity: 2, linkInventoryId: boxId }],
    notes: 'Linked custom item to Sigra depot stock.',
  });

  const updatedCustom = await db.get(customReq.requestId);
  assert.equal(updatedCustom.items[0].inventoryId, boxId);
  assert.equal(updatedCustom.status, 'approved');

  // Advance issue to rework workCycle 2 and verify cycle-scoped request visibility
  await db.patch('issue_1', { status: 'rework_required', workCycle: 2 });
  const rwReq = await handlerOf(resources.createResourceRequest)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_1',
    items: [
      {
        inventoryId: boxId,
        isCustomRequest: false,
        resourceName: 'Weatherproof Junction Box',
        resourceType: 'consumable_material',
        resourceCategory: 'electrical',
        unit: 'pieces',
        requestedQuantity: 1,
      },
    ],
    justification: 'Additional gasket seal box for rework verification',
  });
  const rwDoc = await db.get(rwReq.requestId);
  assert.equal(rwDoc.workCycle, 2);

  const cycle2View = await handlerOf(resources.getIssueResourceRequests)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_1',
    workCycle: 2,
  });
  assert.equal(cycle2View.requests.length, 1);
  assert.equal(cycle2View.requests[0]._id, rwReq.requestId);

  // Unlinked custom item is blocked from reservation until sourcing is confirmed via confirmResourceItemSourcing (V2.5.1 Section 8)
  const unlinkedReq = await handlerOf(resources.createResourceRequest)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_1',
    items: [
      {
        isCustomRequest: true,
        resourceName: 'Portable Diesel Floodlight',
        resourceType: 'reusable_equipment',
        resourceCategory: 'electrical',
        unit: 'sets',
        requestedQuantity: 1,
      },
    ],
    justification: 'Night emergency illumination equipment',
  });
  await handlerOf(resources.reviewResourceRequest)(uoCtx, {
    userId: 'user_uo',
    requestId: unlinkedReq.requestId,
    decision: 'approve_all',
  });
  await assert.rejects(
    () =>
      handlerOf(resources.reserveResources)(uoCtx, {
        userId: 'user_uo',
        requestId: unlinkedReq.requestId,
      }),
    /sourcing confirmation/i
  );

  const unlinkedDoc = await db.get(unlinkedReq.requestId);
  await handlerOf(resources.confirmResourceItemSourcing)(uoCtx, {
    userId: 'user_uo',
    requestId: unlinkedReq.requestId,
    itemId: unlinkedDoc.items[0].itemId,
    sourcingAction: 'confirm_external',
    confirmedQuantity: 1,
    externalVendorOrSource: 'Municipal Emergency Hire Depot',
    notes: 'Standby portable diesel floodlight confirmed for night shift',
  });

  const resCustom = await handlerOf(resources.reserveResources)(uoCtx, {
    userId: 'user_uo',
    requestId: unlinkedReq.requestId,
  });
  assert.equal(resCustom.reservedTotal, 1);
  const issCustom = await handlerOf(resources.issueResources)(uoCtx, {
    userId: 'user_uo',
    requestId: unlinkedReq.requestId,
    collectionLocation: 'Central Municipal Depot',
  });
  assert.equal(issCustom.issuedTotal, 1);
  assert.equal((await db.get(unlinkedReq.requestId)).status, 'issued');
});

test('V2.5.1 pure helpers: quantity calculation, unit validation, and escalation state machine', () => {
  const q = computeLineItemQuantities({
    requestedQuantity: 10,
    approvedQuantity: 6,
    reservedQuantity: 2,
    issuedQuantity: 4,
    receivedQuantity: 4,
    consumedQuantity: 1,
    returnedQuantity: 1,
  });
  assert.equal(q.remainingUnapprovedQuantity, 4);
  assert.equal(q.unreservedApprovedQuantity, 0);
  assert.equal(q.reservedReadyToIssueQuantity, 2);
  assert.equal(q.pendingReceiptQuantity, 0);
  assert.equal(q.returnableInPossessionQuantity, 2);
  assert.equal(q.outstandingFulfilmentQuantity, 6);

  assert.equal(validatePositiveUnitQuantity(2, 'pieces', 'Qty').valid, true);
  assert.equal(validatePositiveUnitQuantity(2.5, 'pieces', 'Qty').valid, false);
  assert.equal(validatePositiveUnitQuantity(0, 'litres', 'Qty').valid, false);
  assert.equal(validatePositiveUnitQuantity(2.5, 'litres', 'Qty').valid, false);
  assert.equal(validatePositiveUnitQuantity(5, 'litres', 'Qty').valid, true);

  assert.equal(normalizeShortageEscalationStatus('open'), 'escalated_to_city_admin');
  assert.equal(isActiveShortageEscalationStatus('under_review'), true);
  assert.equal(isActiveShortageEscalationStatus('resolved'), false);
  assert.equal(canTransitionShortageEscalationStatus('escalated_to_city_admin', 'under_review'), true);
  assert.equal(canTransitionShortageEscalationStatus('resolved', 'under_review'), false);
});

test('V2.5.1 Section 19 Complete E2E: partial approve -> escalate -> replenish -> approve remaining -> consume & return', async () => {
  const db = new InMemoryResourceDb();
  seedCoreWorld(db);
  const caCtx = makeCtx(db, 'user_ca');
  const uoCtx = makeCtx(db, 'user_uo');
  const foCtx = makeCtx(db, 'user_fo');

  // Step 1: Seed 6 LED Streetlights
  const { inventoryId: ledId } = await handlerOf(resources.createResourceInventoryItem)(caCtx, {
    userId: 'user_ca',
    name: 'LED Streetlight 60W',
    code: 'EL-LED-E2E',
    resourceCategory: 'electrical',
    resourceType: 'consumable_material',
    unit: 'pieces',
    initialQuantity: 6,
    minStockThreshold: 2,
    storageLocation: 'Sigra Depot',
    department: 'electricity',
  });

  // Step 2: FO requests 10 units
  const reqRes = await handlerOf(resources.createResourceRequest)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_1',
    items: [
      {
        inventoryId: ledId,
        isCustomRequest: false,
        resourceName: 'LED Streetlight 60W',
        resourceType: 'consumable_material',
        resourceCategory: 'electrical',
        unit: 'pieces',
        requestedQuantity: 10,
      },
    ],
    justification: 'Full stretch replacement of burnt poles',
    priority: 'high',
  });
  const requestId = reqRes.requestId;
  const reqDoc1 = await db.get(requestId);
  const itemId = reqDoc1.items[0].itemId;

  // Step 3: UO partially approves 6 leaving 4 outstanding
  await handlerOf(resources.reviewResourceRequest)(uoCtx, {
    userId: 'user_uo',
    requestId,
    decision: 'partial_approve',
    itemDecisions: [
      {
        itemId,
        approvedQuantity: 6,
        awaitingQuantity: 4,
        decisionReason: 'Insufficient inventory: only 6 in Sigra Depot',
      },
    ],
    notes: 'Round 1 partial approval for immediate poles',
  });
  const afterPartialApprove = await db.get(requestId);
  assert.equal(afterPartialApprove.status, 'partially_approved');
  assert.equal(afterPartialApprove.items[0].requestedQuantity, 10);
  assert.equal(afterPartialApprove.items[0].approvedQuantity, 6);
  assert.equal(afterPartialApprove.items[0].approvalRounds.length, 1);

  // Steps 4 & 5: Reserve 6 & Issue 6 -> status MUST stay partially_issued (not issued!)
  await handlerOf(resources.reserveResources)(uoCtx, { userId: 'user_uo', requestId });
  await handlerOf(resources.issueResources)(uoCtx, {
    userId: 'user_uo',
    requestId,
    collectionLocation: 'Sigra Depot',
  });
  const afterFirstIssue = await db.get(requestId);
  assert.equal(afterFirstIssue.status, 'partially_issued');
  assert.equal((await db.get(ledId)).availableQuantity, 0);
  assert.equal((await db.get(ledId)).issuedQuantity, 6);

  // Step 6: FO acknowledges receipt of 6
  await handlerOf(resources.acknowledgeResourceReceipt)(foCtx, {
    userId: 'user_fo',
    requestId,
    receipts: [{ itemId, receivedQuantity: 6 }],
  });

  // Steps 7 & 8: UO escalates shortage for remaining 4; duplicate escalation is prevented
  const esc = await handlerOf(resources.escalateResourceShortage)(uoCtx, {
    userId: 'user_uo',
    requestId,
    inventoryId: ledId,
    resourceName: 'LED Streetlight 60W',
    resourceType: 'consumable_material',
    unit: 'pieces',
    requiredQuantity: 10,
    availableQuantity: 0,
    shortfallQuantity: 4,
    affectedIssueIds: ['issue_1'],
    priority: 'high',
    shortageExplanation: '4 remaining luminaires needed to complete full stretch',
  });
  assert.equal(esc.shortfallQuantity, 4);
  assert.equal(esc.status, 'escalated_to_city_admin');

  await assert.rejects(
    () =>
      handlerOf(resources.escalateResourceShortage)(uoCtx, {
        userId: 'user_uo',
        requestId,
        inventoryId: ledId,
        resourceName: 'LED Streetlight 60W',
        resourceType: 'consumable_material',
        unit: 'pieces',
        requiredQuantity: 4,
        availableQuantity: 0,
        affectedIssueIds: ['issue_1'],
        priority: 'high',
        shortageExplanation: 'Duplicate escalation attempt should be rejected',
      }),
    /already exists for "LED Streetlight 60W"/i
  );

  // Step 9: City Admin acknowledges -> status is under_review, NOT resolved
  await handlerOf(resources.updateShortageEscalation)(caCtx, {
    userId: 'user_ca',
    escalationId: esc.escalationId,
    action: 'acknowledge',
    note: 'Emergency PO placed for afternoon batch',
  });
  assert.equal((await db.get(esc.escalationId)).status, 'under_review');

  // Step 10: City Admin replenishes +2 linked to escalation (partially addressed), then +8 warehouse batch
  await handlerOf(resources.recordStockAdjustment)(caCtx, {
    userId: 'user_ca',
    inventoryId: ledId,
    adjustmentType: 'add',
    quantity: 2,
    reason: 'Warehouse emergency transfer batch #1',
    replenishmentReference: 'PO-76',
    associatedEscalationId: esc.escalationId,
  });
  assert.equal((await db.get(esc.escalationId)).status, 'partially_addressed');
  await handlerOf(resources.recordStockAdjustment)(caCtx, {
    userId: 'user_ca',
    inventoryId: ledId,
    adjustmentType: 'add',
    quantity: 8,
    reason: 'Warehouse batch #PO-77 received',
    replenishmentReference: 'PO-77',
  });
  assert.equal((await db.get(ledId)).availableQuantity, 10);

  // Step 11: UO approves remaining 4 cumulatively using approve_remaining
  const beforeRound2 = await db.get(requestId);
  await handlerOf(resources.reviewResourceRequest)(uoCtx, {
    userId: 'user_uo',
    requestId,
    decision: 'approve_remaining',
    expectedVersion: beforeRound2.version,
    notes: 'Round 2 approved after PO-77 stock arrival',
  });
  const afterRound2 = await db.get(requestId);
  assert.equal(afterRound2.items[0].approvedQuantity, 10);
  assert.equal(afterRound2.items[0].approvalRounds.length, 2);

  // Steps 12 & 13: Reserve 4 & Issue 4 -> since batch 1 (6) was already received, status moves to 'in_use' with all 10 issued
  await handlerOf(resources.reserveResources)(uoCtx, { userId: 'user_uo', requestId });
  await handlerOf(resources.issueResources)(uoCtx, {
    userId: 'user_uo',
    requestId,
    collectionLocation: 'Sigra Depot',
  });
  const afterRound2Issue = await db.get(requestId);
  assert.equal(afterRound2Issue.status, 'in_use');
  assert.equal(afterRound2Issue.items[0].issuedQuantity, 10);
  assert.equal((await db.get(ledId)).availableQuantity, 6);
  assert.equal((await db.get(ledId)).issuedQuantity, 10);

  // Step 14: FO acknowledges remaining 4 (cumulative total received 10) -> status moves to 'received'
  await handlerOf(resources.acknowledgeResourceReceipt)(foCtx, {
    userId: 'user_fo',
    requestId,
    receipts: [{ itemId, receivedQuantity: 10 }],
  });
  assert.equal((await db.get(requestId)).status, 'received');

  // Resolve escalation officially
  await handlerOf(resources.resolveResourceShortageEscalation)(caCtx, {
    userId: 'user_ca',
    escalationId: esc.escalationId,
    resolutionType: 'restocked',
    resolutionNotes: 'All 4 remaining units issued and received by officer',
    addressedQuantity: 4,
  });
  assert.equal((await db.get(esc.escalationId)).status, 'resolved');

  // Steps 15 & 16: GPS check-in at Dashashwamedh coordinates ('assigned' -> 'start_work'), consume 8, return 2
  await handlerOf(fieldVisits.checkInToIssue)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_1',
    latitude: 25.3069,
    longitude: 83.0104,
    accuracy: 10,
    visitPurpose: 'start_work',
  });
  await handlerOf(resources.recordResourceConsumption)(foCtx, {
    userId: 'user_fo',
    requestId,
    itemId,
    consumedDelta: 8,
  });
  await handlerOf(resources.requestResourceReturn)(foCtx, {
    userId: 'user_fo',
    requestId,
    itemId,
    returnQuantity: 2,
    condition: 'operational',
  });
  await handlerOf(resources.confirmResourceReturn)(uoCtx, {
    userId: 'user_uo',
    requestId,
    itemId,
    returnedGoodQuantity: 2,
    damagedOrLostQuantity: 0,
    condition: 'operational',
  });

  // Steps 17 & 18 & 19: Request status completed & final inventory balances reconciled
  assert.equal((await db.get(requestId)).status, 'completed');
  const finalLed = await db.get(ledId);
  assert.equal(finalLed.availableQuantity, 8);
  assert.equal(finalLed.consumedQuantity, 8);
  assert.equal(finalLed.reservedQuantity, 0);
  assert.equal(finalLed.issuedQuantity, 0);
});

test('V2.5.1 escalation lifecycle, alternative accept/decline, external sourcing, and cross-city isolation', async () => {
  const db = new InMemoryResourceDb();
  seedCoreWorld(db);
  const caCtx = makeCtx(db, 'user_ca');
  const caOtherCtx = makeCtx(db, 'user_ca_other');
  const uoCtx = makeCtx(db, 'user_uo');
  const foCtx = makeCtx(db, 'user_fo');

  const { inventoryId: altLedId } = await handlerOf(resources.createResourceInventoryItem)(caCtx, {
    userId: 'user_ca',
    name: 'LED Streetlight 70W Warm',
    code: 'EL-LED-70W',
    resourceCategory: 'electrical',
    resourceType: 'consumable_material',
    unit: 'pieces',
    initialQuantity: 5,
    minStockThreshold: 1,
    storageLocation: 'Sigra Depot',
    department: 'electricity',
  });

  // FO creates request with custom unstocked transformer
  const reqRes = await handlerOf(resources.createResourceRequest)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_1',
    items: [
      {
        isCustomRequest: true,
        resourceName: 'Pole-Mounted Surge Arrester',
        resourceType: 'consumable_material',
        resourceCategory: 'electrical',
        unit: 'pieces',
        requestedQuantity: 3,
      },
    ],
    justification: 'Replacement surge protection unit',
  });
  await handlerOf(resources.reviewResourceRequest)(uoCtx, {
    userId: 'user_uo',
    requestId: reqRes.requestId,
    decision: 'approve_all',
  });

  const esc = await handlerOf(resources.escalateResourceShortage)(uoCtx, {
    userId: 'user_uo',
    requestId: reqRes.requestId,
    resourceName: 'Pole-Mounted Surge Arrester',
    resourceType: 'consumable_material',
    unit: 'pieces',
    requiredQuantity: 3,
    availableQuantity: 0,
    affectedIssueIds: ['issue_1'],
    priority: 'critical',
    shortageExplanation: 'Unstocked specialized electrical component',
  });

  // Cross-city admin (Lucknow) must be rejected when accessing Varanasi escalation
  await assert.rejects(
    () =>
      handlerOf(resources.updateShortageEscalation)(caOtherCtx, {
        userId: 'user_ca_other',
        escalationId: esc.escalationId,
        action: 'acknowledge',
      }),
    /unauthorized|city/i
  );

  // City Admin proposes an alternative from warehouse inventory
  await handlerOf(resources.updateShortageEscalation)(caCtx, {
    userId: 'user_ca',
    escalationId: esc.escalationId,
    action: 'propose_alternative',
    alternativeInventoryId: altLedId,
    note: 'Use 70W Warm retrofit kit until arrester arrives',
  });
  assert.equal((await db.get(esc.escalationId)).status, 'alternative_proposed');

  // UO declines alternative -> returns to under_review with reason logged
  await handlerOf(resources.respondToEscalationAlternative)(uoCtx, {
    userId: 'user_uo',
    escalationId: esc.escalationId,
    decision: 'decline',
    notes: 'Different mounting bracket incompatible',
  });
  assert.equal((await db.get(esc.escalationId)).status, 'under_review');

  // City Admin proposes again & UO accepts -> originalRequestedResourceName preserved and item linked
  await handlerOf(resources.updateShortageEscalation)(caCtx, {
    userId: 'user_ca',
    escalationId: esc.escalationId,
    action: 'propose_alternative',
    alternativeInventoryId: altLedId,
    note: 'Adapter bracket included with LED 70W Warm unit',
  });
  await handlerOf(resources.respondToEscalationAlternative)(uoCtx, {
    userId: 'user_uo',
    escalationId: esc.escalationId,
    decision: 'accept',
    notes: 'Adapter confirmed compatible',
  });
  const linkedReq = await db.get(reqRes.requestId);
  assert.equal(linkedReq.items[0].originalRequestedResourceName, 'Pole-Mounted Surge Arrester');
  assert.equal(linkedReq.items[0].alternativeInventoryId, altLedId);

  // Confirming external sourcing on a custom vehicle escalation unlocks reserveResources -> issueResources
  const extVehicleReq = await handlerOf(resources.createResourceRequest)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_1',
    items: [
      {
        isCustomRequest: true,
        resourceName: 'Mini Tipper Transport Truck',
        resourceType: 'vehicle',
        resourceCategory: 'transport_vehicle',
        unit: 'vehicles',
        requestedQuantity: 1,
      },
    ],
    justification: 'Debris hauling vehicle',
  });
  await handlerOf(resources.reviewResourceRequest)(uoCtx, {
    userId: 'user_uo',
    requestId: extVehicleReq.requestId,
    decision: 'approve_all',
  });
  const vehEsc = await handlerOf(resources.escalateResourceShortage)(uoCtx, {
    userId: 'user_uo',
    requestId: extVehicleReq.requestId,
    resourceName: 'Mini Tipper Transport Truck',
    resourceType: 'vehicle',
    unit: 'vehicles',
    requiredQuantity: 1,
    availableQuantity: 0,
    affectedIssueIds: ['issue_1'],
    priority: 'high',
    shortageExplanation: 'No municipal tipper truck available at depot',
  });
  await handlerOf(resources.updateShortageEscalation)(caCtx, {
    userId: 'user_ca',
    escalationId: vehEsc.escalationId,
    action: 'confirm_external_sourcing',
    externalSourceDetails: 'Authorized Municipal Transport Hire',
    externalConfirmedQuantity: 1,
    note: 'External tipper truck booked for 8-hour shift',
  });
  const unlockedVehReq = await db.get(extVehicleReq.requestId);
  assert.equal(unlockedVehReq.items[0].sourceType, 'externally_sourced');
  assert.equal(unlockedVehReq.items[0].externalSourcingStatus, 'confirmed');
  const vehReserve = await handlerOf(resources.reserveResources)(uoCtx, {
    userId: 'user_uo',
    requestId: extVehicleReq.requestId,
    expectedVersion: unlockedVehReq.version,
  });
  assert.equal(vehReserve.reservedTotal, 1);
  const vehIssue = await handlerOf(resources.issueResources)(uoCtx, {
    userId: 'user_uo',
    requestId: extVehicleReq.requestId,
    collectionLocation: 'Central Municipal Depot',
  });
  assert.equal(vehIssue.issuedTotal, 1);
});

test('V2.5.1 validation guards, stale version protection, planner partial readiness & analytics metrics', async () => {
  const db = new InMemoryResourceDb();
  seedCoreWorld(db);
  const caCtx = makeCtx(db, 'user_ca');
  const uoCtx = makeCtx(db, 'user_uo');
  const foCtx = makeCtx(db, 'user_fo');

  const { inventoryId: pipeId } = await handlerOf(resources.createResourceInventoryItem)(caCtx, {
    userId: 'user_ca',
    name: 'HDPE Conduit Pipe',
    code: 'EL-PIPE-10',
    resourceCategory: 'electrical',
    resourceType: 'consumable_material',
    unit: 'pieces',
    initialQuantity: 3,
    minStockThreshold: 1,
    storageLocation: 'Central Store',
    department: 'electricity',
  });

  const req = await handlerOf(resources.createResourceRequest)(foCtx, {
    userId: 'user_fo',
    issueId: 'issue_1',
    items: [
      {
        inventoryId: pipeId,
        isCustomRequest: false,
        resourceName: 'HDPE Conduit Pipe',
        resourceType: 'consumable_material',
        resourceCategory: 'electrical',
        unit: 'pieces',
        requestedQuantity: 5,
      },
    ],
    justification: 'Underground conduit trenching',
  });
  const itemId = (await db.get(req.requestId)).items[0].itemId;

  // Reject fractional quantity on whole-unit item
  await assert.rejects(
    () =>
      handlerOf(resources.reviewResourceRequest)(uoCtx, {
        userId: 'user_uo',
        requestId: req.requestId,
        decision: 'partial_approve',
        itemDecisions: [{ itemId, approvedQuantity: 1.5, decisionReason: 'Test fractional' }],
      }),
    /whole number|positive/i
  );

  // Partial approve 3 out of 5 -> issue resourceReadiness should become partially_available (non-blocking in planner)
  await handlerOf(resources.reviewResourceRequest)(uoCtx, {
    userId: 'user_uo',
    requestId: req.requestId,
    decision: 'partial_approve',
    expectedVersion: 1,
    itemDecisions: [{ itemId, approvedQuantity: 3, awaitingQuantity: 2, decisionReason: 'Partial stock released' }],
  });

  // Stale expectedVersion check must return structured STALE_REQUEST conflict response
  const staleRes = await handlerOf(resources.reviewResourceRequest)(uoCtx, {
    userId: 'user_uo',
    requestId: req.requestId,
    decision: 'approve_remaining',
    expectedVersion: 1,
  });
  assert.equal(staleRes.success, false);
  assert.equal(staleRes.noOp, true);
  assert.equal(staleRes.code, 'STALE_REQUEST');
  assert.match(staleRes.message, /changed|refresh/i);

  // Escalate remaining 2 and check planner & analytics outputs
  await handlerOf(resources.reserveResources)(uoCtx, { userId: 'user_uo', requestId: req.requestId });
  await handlerOf(resources.issueResources)(uoCtx, {
    userId: 'user_uo',
    requestId: req.requestId,
    collectionLocation: 'Central Store',
  });
  const esc = await handlerOf(resources.escalateResourceShortage)(uoCtx, {
    userId: 'user_uo',
    requestId: req.requestId,
    inventoryId: pipeId,
    resourceName: 'HDPE Conduit Pipe',
    resourceType: 'consumable_material',
    unit: 'pieces',
    requiredQuantity: 5,
    availableQuantity: 0,
    shortfallQuantity: 2,
    affectedIssueIds: ['issue_1'],
    priority: 'high',
    shortageExplanation: 'Need 2 more conduit sections',
  });

  const analytics = await handlerOf(resources.getResourceAnalytics)(caCtx, { requesterUserId: 'user_ca' });
  assert.equal(analytics.summary.totalRequestsCount >= 1, true);
  assert.equal(analytics.summary.partialApprovalRate > 0, true);
  assert.equal(analytics.summary.shortageEscalationsCount >= 1, true);
  assert.equal(analytics.summary.openShortageEscalationsCount >= 1, true);

  // Verify planner hydration flags driftReasons when issue was flagged blocked and resources become partially/ready again
  const today = new Date().toISOString().slice(0, 10);
  await db.insert('fieldOfficerWorkPlans', {
    fieldOfficerId: 'fo_1',
    fieldOfficerUserId: 'user_fo',
    city: 'Varanasi',
    department: 'electricity',
    planningDate: today,
    planningMode: 'balanced',
    status: 'active',
    planRevision: 1,
    needsRecalculation: true,
    orderedTasks: [
      {
        issueId: 'issue_1',
        issueCode: 'EL-001',
        title: 'Streetlight repair',
        category: 'electricity',
        priority: 'high',
        status: 'in_progress',
        orderIndex: 0,
        bucket: 'blocked',
        priorityScore: 70,
        estimatedWorkMinutes: 45,
        distanceFromPrevMeters: 1200,
        estimatedTravelMinutes: 5,
        isPinned: false,
        isDeferred: false,
      },
    ],
    estimatedStraightLineDistanceMeters: 1200,
    estimatedTravelMinutes: 5,
    estimatedWorkMinutes: 45,
    generatedAt: Date.now(),
    lastUpdatedAt: Date.now(),
  });
  await handlerOf(resources.resolveResourceShortageEscalation)(caCtx, {
    userId: 'user_ca',
    escalationId: esc.escalationId,
    resolutionType: 'restocked',
    resolutionNotes: 'Conduits restocked',
    addressedQuantity: 2,
  });
  const planView = await handlerOf(workPlans.getFieldOfficerDailyPlan)(foCtx, {
    userId: 'user_fo',
    planningDate: today,
    timezoneOffsetMinutes: 0,
  });
  assert.equal(planView.hasPersistedPlan, true);
  assert.equal(Boolean(planView.needsRecalculation), true);
  assert.equal(Array.isArray(planView.driftReasons) && planView.driftReasons.length > 0, true);
});
