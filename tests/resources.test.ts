import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ALLOWED_REQUEST_STATUS_TRANSITIONS,
  canTransitionResourceRequestStatus,
  computeInventoryAvailabilityStatus,
  deriveRequestStatusFromItems,
  evaluateIssueResourceReadiness,
  getDeterministicResourceRecommendations,
  validateGeminiResourceSuggestions,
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

  // Reserve & double-reserve check
  await handlerOf(resources.reserveResources)(uoCtx, {
    userId: 'user_uo',
    requestId: reqEq.requestId,
  });
  await assert.rejects(
    () =>
      handlerOf(resources.reserveResources)(uoCtx, {
        userId: 'user_uo',
        requestId: reqEq.requestId,
      }),
    /unreserved|no eligible/i
  );

  // Issue & double-issue check
  await handlerOf(resources.issueResources)(uoCtx, {
    userId: 'user_uo',
    requestId: reqEq.requestId,
    collectionLocation: 'Sigra Depot',
  });
  await assert.rejects(
    () =>
      handlerOf(resources.issueResources)(uoCtx, {
        userId: 'user_uo',
        requestId: reqEq.requestId,
        collectionLocation: 'Sigra Depot',
      }),
    /already issued|no reserved/i
  );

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

  // Unlinked custom / advisory-recommended items approved without inventoryId can be reserved & issued cleanly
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
