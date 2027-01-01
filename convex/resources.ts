import { ConvexError, v } from 'convex/values';
import { Id } from './_generated/dataModel';
import { internalMutation, internalQuery, mutation, query } from './_generated/server';
import { createAuditLog } from './mobileAuditLogger';
import {
  evaluateIssueVisitCompliance,
  isUnitOfficerInJurisdiction,
  resolveApprovedFieldOfficer,
  resolveApprovedUnitOfficer,
  resolveAuthenticatedUser,
  resolveIssueWorkCycle,
} from './fieldVisits';
import {
  resolveAnalyticsDateWindow,
  resolveAuthenticatedCityAdmin,
  resolveAuthenticatedSystemAdmin,
} from './siteVisitAnalytics';
import {
  canTransitionResourceRequestStatus,
  canTransitionShortageEscalationStatus,
  computeInventoryAvailabilityStatus,
  computeLineItemQuantities,
  deriveRequestStatusFromItems,
  evaluateIssueResourceReadiness,
  getDeterministicResourceRecommendations,
  getResourceRequestStatusLabel,
  getShortageEscalationStatusLabel,
  getUnitLabel,
  isActiveShortageEscalationStatus,
  isConsumableResourceType,
  isReusableOrFleetType,
  normalizeShortageEscalationStatus,
  RESOURCE_POLICY,
  ResourceCondition,
  ResourceRequestStatus,
  ResourceType,
  ResourceUnit,
  ShortageEscalationStatus,
  validateGeminiResourceSuggestions,
  validatePositiveUnitQuantity,
} from '../lib/resourceConfig';

const resourceTypeValidator = v.union(
  v.literal('consumable_material'),
  v.literal('reusable_equipment'),
  v.literal('manpower'),
  v.literal('vehicle')
);

const resourceCategoryValidator = v.union(
  v.literal('electrical'),
  v.literal('road_civil'),
  v.literal('plumbing_water'),
  v.literal('drainage_sewer'),
  v.literal('sanitation_cleaning'),
  v.literal('safety_gear'),
  v.literal('heavy_machinery'),
  v.literal('skilled_labour'),
  v.literal('transport_vehicle'),
  v.literal('other')
);

const resourceUnitValidator = v.union(
  v.literal('pieces'),
  v.literal('kilograms'),
  v.literal('litres'),
  v.literal('metres'),
  v.literal('sets'),
  v.literal('bags'),
  v.literal('workers'),
  v.literal('vehicles'),
  v.literal('hours'),
  v.literal('units')
);

const resourceConditionValidator = v.union(
  v.literal('operational'),
  v.literal('needs_maintenance'),
  v.literal('damaged'),
  v.literal('lost'),
  v.literal('retired')
);

function normalizeCityKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase();
}

function generateShortCode(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  const tail = String(Date.now()).slice(-4);
  return `${prefix}-${tail}${rand}`;
}

async function resolveAuthenticatedCityAdminOrSystemAdmin(
  ctx: any,
  userId: Id<'users'>,
  requestedCity?: string
) {
  const user = await resolveAuthenticatedUser(ctx, userId);
  if (user.role === 'city_admin') {
    const { profile: cityAdmin } = await resolveAuthenticatedCityAdmin(ctx, userId);
    if (requestedCity && normalizeCityKey(requestedCity) !== normalizeCityKey(cityAdmin.city)) {
      throw new ConvexError('Unauthorized: City Admin operations are strictly restricted to your city.');
    }
    return {
      role: 'city_admin' as const,
      user,
      cityAdmin,
      city: cityAdmin.city as string,
      canMutate: true,
    };
  }
  if (user.role === 'admin') {
    await resolveAuthenticatedSystemAdmin(ctx, userId);
    return {
      role: 'admin' as const,
      user,
      cityAdmin: null,
      city: requestedCity?.trim() || null,
      canMutate: false,
    };
  }
  throw new ConvexError('Unauthorized: City Admin or System Admin role is required.');
}

async function resolveResourceViewerForIssue(
  ctx: any,
  userId: Id<'users'>,
  issue: any
) {
  const user = await resolveAuthenticatedUser(ctx, userId);
  if (user.role === 'field_officer') {
    const { officer } = await resolveApprovedFieldOfficer(ctx, userId);
    if (issue.assignedFieldOfficer !== officer.userId) {
      throw new ConvexError('Unauthorized: this issue is not assigned to you.');
    }
    return { role: 'field_officer' as const, user, officer };
  }
  if (user.role === 'unit_officer') {
    const { officer } = await resolveApprovedUnitOfficer(ctx, userId);
    if (!isUnitOfficerInJurisdiction(officer, issue)) {
      throw new ConvexError('Unauthorized: issue is outside your Unit Officer jurisdiction.');
    }
    return { role: 'unit_officer' as const, user, officer };
  }
  if (user.role === 'city_admin') {
    const { profile: cityAdmin } = await resolveAuthenticatedCityAdmin(ctx, userId);
    if (normalizeCityKey(cityAdmin.city) !== normalizeCityKey(issue.city)) {
      throw new ConvexError('Unauthorized: issue belongs to another city.');
    }
    return { role: 'city_admin' as const, user, officer: cityAdmin };
  }
  if (user.role === 'admin') {
    return { role: 'admin' as const, user, officer: null };
  }
  throw new ConvexError('Unauthorized role for resource visibility.');
}

async function resolveUnitOfficerTargetForIssue(ctx: any, issue: any, fieldOfficer: any) {
  if (issue.assignedUnitOfficer) {
    const uo = await ctx.db
      .query('unitOfficers')
      .withIndex('by_user', (q: any) => q.eq('userId', issue.assignedUnitOfficer))
      .unique();
    if (uo) return uo;
  }
  if (fieldOfficer?.reportingUnitOfficerId) {
    const uo = await ctx.db.get(fieldOfficer.reportingUnitOfficerId);
    if (uo) return uo;
  }
  return null;
}

async function sendResourceNotification(
  ctx: any,
  params: {
    userId: string;
    issueId?: Id<'issues'>;
    resourceRequestId?: Id<'resourceRequests'>;
    resourceEscalationId?: Id<'resourceShortageEscalations'>;
    title: string;
    message: string;
    type: string;
    dedupeKey: string;
  }
) {
  const existing = await ctx.db
    .query('notifications')
    .withIndex('by_user_dedupe', (q: any) =>
      q.eq('userId', String(params.userId)).eq('dedupeKey', params.dedupeKey)
    )
    .first();
  if (existing) {
    return { deduplicated: true, notificationId: existing._id };
  }

  const notificationId = await ctx.db.insert('notifications', {
    userId: String(params.userId),
    issueId: params.issueId,
    resourceRequestId: params.resourceRequestId,
    resourceEscalationId: params.resourceEscalationId,
    dedupeKey: params.dedupeKey,
    title: params.title,
    message: params.message,
    type: params.type,
    read: false,
    createdAt: Date.now(),
  });
  return { deduplicated: false, notificationId };
}

async function recordInventoryLedgerEntry(
  ctx: any,
  params: {
    idempotencyKey?: string;
    city: string;
    department: string;
    inventoryId: Id<'resourceInventory'>;
    catalogueId?: Id<'resourceCatalogue'>;
    requestId?: Id<'resourceRequests'>;
    allocationId?: Id<'resourceAllocations'>;
    issueId?: Id<'issues'>;
    issueCode?: string;
    workCycle?: number;
    resourceName: string;
    resourceCode: string;
    resourceType: ResourceType;
    unit: ResourceUnit;
    transactionType:
      | 'stock_addition'
      | 'reservation'
      | 'reservation_release'
      | 'issuance'
      | 'acknowledgement'
      | 'consumption'
      | 'return_submission'
      | 'return_confirmation'
      | 'damage_loss'
      | 'adjustment'
      | 'transfer'
      | 'escalation_restock';
    quantityMoved: number;
    quantityDeltaAvailable: number;
    quantityDeltaReserved: number;
    quantityDeltaIssued: number;
    quantityDeltaConsumed: number;
    quantityDeltaDamaged: number;
    balanceAfterAvailable: number;
    balanceAfterReserved: number;
    balanceAfterIssued: number;
    assetIds?: string[];
    reason?: string;
    performedByUserId?: Id<'users'>;
    performerRole: string;
    performerName: string;
  }
) {
  if (params.idempotencyKey) {
    const dup = await ctx.db
      .query('resourceTransactions')
      .withIndex('by_idempotency', (q: any) => q.eq('idempotencyKey', params.idempotencyKey))
      .first();
    if (dup) {
      return { duplicate: true, transactionId: dup._id };
    }
  }

  const transactionId = await ctx.db.insert('resourceTransactions', {
    idempotencyKey: params.idempotencyKey,
    city: params.city,
    department: params.department,
    inventoryId: params.inventoryId,
    catalogueId: params.catalogueId,
    requestId: params.requestId,
    allocationId: params.allocationId,
    issueId: params.issueId,
    issueCode: params.issueCode,
    workCycle: params.workCycle,
    resourceName: params.resourceName,
    resourceCode: params.resourceCode,
    resourceType: params.resourceType,
    unit: params.unit,
    transactionType: params.transactionType,
    quantityMoved: params.quantityMoved,
    quantityDeltaAvailable: params.quantityDeltaAvailable,
    quantityDeltaReserved: params.quantityDeltaReserved,
    quantityDeltaIssued: params.quantityDeltaIssued,
    quantityDeltaConsumed: params.quantityDeltaConsumed,
    quantityDeltaDamaged: params.quantityDeltaDamaged,
    balanceAfterAvailable: params.balanceAfterAvailable,
    balanceAfterReserved: params.balanceAfterReserved,
    balanceAfterIssued: params.balanceAfterIssued,
    assetIds: params.assetIds,
    reason: params.reason,
    performedByUserId: params.performedByUserId,
    performerRole: params.performerRole,
    performerName: params.performerName,
    createdAt: Date.now(),
  });
  return { duplicate: false, transactionId };
}

async function applyInventoryBalances(
  ctx: any,
  inventory: any,
  next: {
    totalStock?: number;
    availableQuantity?: number;
    reservedQuantity?: number;
    issuedQuantity?: number;
    consumedQuantity?: number;
    damagedQuantity?: number;
    lostQuantity?: number;
    operationalCondition?: ResourceCondition;
    assetIdentifiers?: any[];
    isArchived?: boolean;
  },
  updatedBy?: Id<'users'>
) {
  const totalStock = next.totalStock ?? inventory.totalStock;
  const availableQuantity = next.availableQuantity ?? inventory.availableQuantity;
  const reservedQuantity = next.reservedQuantity ?? inventory.reservedQuantity;
  const issuedQuantity = next.issuedQuantity ?? inventory.issuedQuantity;
  const consumedQuantity = next.consumedQuantity ?? inventory.consumedQuantity;
  const damagedQuantity = next.damagedQuantity ?? inventory.damagedQuantity;
  const lostQuantity = next.lostQuantity ?? inventory.lostQuantity ?? 0;
  const operationalCondition: ResourceCondition =
    next.operationalCondition ?? inventory.operationalCondition ?? 'operational';
  const isArchived = next.isArchived ?? inventory.isArchived ?? false;

  if (
    totalStock < 0 ||
    availableQuantity < 0 ||
    reservedQuantity < 0 ||
    issuedQuantity < 0 ||
    consumedQuantity < 0 ||
    damagedQuantity < 0 ||
    lostQuantity < 0
  ) {
    throw new ConvexError(
      `Invalid inventory balance for ${inventory.resourceName}: quantities cannot become negative.`
    );
  }

  const availabilityStatus = computeInventoryAvailabilityStatus({
    resourceType: inventory.resourceType,
    totalStock,
    availableQuantity,
    reservedQuantity,
    issuedQuantity,
    minStockThreshold: inventory.minStockThreshold ?? 0,
    operationalCondition,
    isArchived,
  });

  const now = Date.now();
  await ctx.db.patch(inventory._id, {
    totalStock,
    availableQuantity,
    reservedQuantity,
    issuedQuantity,
    consumedQuantity,
    damagedQuantity,
    lostQuantity,
    operationalCondition,
    availabilityStatus,
    assetIdentifiers: next.assetIdentifiers ?? inventory.assetIdentifiers,
    isArchived,
    lastUpdatedBy: updatedBy,
    lastUpdatedAt: now,
  });

  return {
    totalStock,
    availableQuantity,
    reservedQuantity,
    issuedQuantity,
    consumedQuantity,
    damagedQuantity,
    lostQuantity,
    availabilityStatus,
  };
}

/**
 * Shared readiness summary helper used by Checklist queries, Smart Work Planner, and Issue Detail.
 */
export async function computeIssueResourceReadinessSummary(
  ctx: any,
  issueId: Id<'issues'>,
  workCycle?: number
) {
  const requests =
    typeof workCycle === 'number'
      ? await ctx.db
          .query('resourceRequests')
          .withIndex('by_issue_cycle', (q: any) =>
            q.eq('issueId', issueId).eq('workCycle', Math.max(1, workCycle))
          )
          .collect()
      : await ctx.db
          .query('resourceRequests')
          .withIndex('by_issue', (q: any) => q.eq('issueId', issueId))
          .collect();

  const issueEscalations = await ctx.db
    .query('resourceShortageEscalations')
    .withIndex('by_primary_issue', (q: any) => q.eq('primaryIssueId', issueId))
    .collect();

  const readiness = evaluateIssueResourceReadiness(requests, issueEscalations);

  const byChecklistItemId: Record<
    string,
    {
      status: string;
      label: string;
      resourceNames: string[];
      requestedTotal: number;
      issuedTotal: number;
      awaitingTotal: number;
    }
  > = {};

  for (const req of requests) {
    if (req.status === 'cancelled' || req.status === 'rejected') continue;
    for (const item of req.items ?? []) {
      if (!item.checklistItemId) continue;
      const entry = byChecklistItemId[item.checklistItemId] ?? {
        status: 'not_requested',
        label: 'No Resources Requested',
        resourceNames: [],
        requestedTotal: 0,
        issuedTotal: 0,
        awaitingTotal: 0,
      };
      entry.resourceNames.push(item.resourceName);
      entry.requestedTotal += item.requestedQuantity ?? 0;
      entry.issuedTotal += item.issuedQuantity ?? 0;
      entry.awaitingTotal += item.awaitingQuantity ?? 0;
      const itemEval = evaluateIssueResourceReadiness([{ status: req.status, hasShortageEscalation: req.hasShortageEscalation, items: [item] }]);
      entry.status = itemEval.status;
      entry.label = itemEval.label;
      byChecklistItemId[item.checklistItemId] = entry;
    }
  }

  return {
    ...readiness,
    requestCount: requests.length,
    byChecklistItemId,
  };
}

/**
 * Releases unissued reservations when an issue is cancelled, rejected, closed, or withdrawn,
 * while strictly preserving issued-resource custody records and flagging outstanding returns.
 */
export async function handleIssueCancelledResourceRelease(
  ctx: any,
  issue: any,
  actorUserId: Id<'users'> | undefined,
  actorRole: string,
  reason: string
) {
  const requests = await ctx.db
    .query('resourceRequests')
    .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
    .collect();

  if (!requests || requests.length === 0) return { releasedCount: 0, returnPendingCount: 0 };

  const actor = actorUserId ? await ctx.db.get(actorUserId) : null;
  const actorName = actor?.fullName || actor?.name || 'System';
  const now = Date.now();
  let releasedCount = 0;
  let returnPendingCount = 0;

  for (const req of requests) {
    if (req.status === 'cancelled' || req.status === 'rejected' || req.status === 'completed') {
      continue;
    }

    let releasedAnyOnReq = false;
    let hasIssuedCustody = false;
    const updatedItems = await Promise.all(
      (req.items ?? []).map(async (item: any) => {
        const resQty = Math.max(0, item.reservedQuantity ?? 0);
        if (resQty > 0 && item.inventoryId) {
          const inv: any = await ctx.db.get(item.inventoryId as Id<'resourceInventory'>);
          if (inv) {
            const releaseQty = Math.min(resQty, inv.reservedQuantity ?? 0);
            if (releaseQty > 0) {
              const bal = await applyInventoryBalances(
                ctx,
                inv,
                {
                  availableQuantity: inv.availableQuantity + releaseQty,
                  reservedQuantity: inv.reservedQuantity - releaseQty,
                },
                actorUserId
              );
              await recordInventoryLedgerEntry(ctx, {
                idempotencyKey: `issue_cancel_rel_${req._id}_${item.itemId}`,
                city: inv.city,
                department: inv.department,
                inventoryId: inv._id,
                catalogueId: inv.catalogueId,
                requestId: req._id,
                issueId: issue._id,
                issueCode: issue.issueCode,
                workCycle: req.workCycle,
                resourceName: inv.resourceName,
                resourceCode: inv.resourceCode,
                resourceType: inv.resourceType,
                unit: inv.unit,
                transactionType: 'reservation_release',
                quantityMoved: releaseQty,
                quantityDeltaAvailable: releaseQty,
                quantityDeltaReserved: -releaseQty,
                quantityDeltaIssued: 0,
                quantityDeltaConsumed: 0,
                quantityDeltaDamaged: 0,
                balanceAfterAvailable: bal.availableQuantity,
                balanceAfterReserved: bal.reservedQuantity,
                balanceAfterIssued: bal.issuedQuantity,
                reason: reason || 'Released reservation on issue lifecycle closure',
                performedByUserId: actorUserId,
                performerRole: actorRole,
                performerName: actorName,
              });
              releasedCount += releaseQty;
              releasedAnyOnReq = true;
            }
          }
        }

        const unreturnedIssued = Math.max(
          0,
          (item.issuedQuantity ?? 0) -
            (item.consumedQuantity ?? 0) -
            (item.returnedQuantity ?? 0) -
            (item.damagedQuantity ?? 0)
        );
        if (unreturnedIssued > 0) {
          hasIssuedCustody = true;
          returnPendingCount += 1;
        }

        return {
          ...item,
          reservedQuantity: 0,
          awaitingQuantity: 0,
          itemStatus: unreturnedIssued > 0 ? item.itemStatus : 'cancelled',
        };
      })
    );

    const allocs = await ctx.db
      .query('resourceAllocations')
      .withIndex('by_request', (q: any) => q.eq('requestId', req._id))
      .collect();

    for (const alloc of allocs) {
      if (alloc.allocationStatus === 'reserved') {
        await ctx.db.patch(alloc._id, {
          allocationStatus: 'cancelled',
          notes: reason,
          updatedAt: now,
        });
      } else if (alloc.allocationStatus === 'issued' || alloc.allocationStatus === 'in_use') {
        await ctx.db.patch(alloc._id, {
          allocationStatus: 'return_pending',
          notes: `Return initiated: ${reason}`,
          updatedAt: now,
        });
      }
    }

    const nextStatus = hasIssuedCustody ? 'in_use' : 'cancelled';
    if (releasedAnyOnReq || !hasIssuedCustody) {
      await ctx.db.patch(req._id, {
        status: nextStatus,
        cancellationReason: hasIssuedCustody ? undefined : reason,
        items: updatedItems,
        history: [
          ...(req.history ?? []).slice(-49),
          {
            action: hasIssuedCustody
              ? 'unissued_reservations_released_return_required'
              : 'request_cancelled_on_issue_closure',
            actorUserId,
            actorName,
            actorRole,
            previousStatus: req.status,
            newStatus: nextStatus,
            note: reason,
            timestamp: now,
          },
        ],
        updatedAt: now,
      });

      if (hasIssuedCustody && req.fieldOfficerUserId) {
        await sendResourceNotification(ctx, {
          userId: String(req.fieldOfficerUserId),
          issueId: issue._id,
          resourceRequestId: req._id,
          title: 'Resource Return Required',
          message: `Issue #${issue.issueCode} was closed/cancelled. Please submit return for issued resources on request #${req.requestCode}.`,
          type: 'resource_return_overdue',
          dedupeKey: `cancel_return_${req._id}`,
        });
      }
    }
  }

  return { releasedCount, returnPendingCount };
}

/**
 * Preserves previous Field Officer custody and allocation history on issue reassignment,
 * preventing automatic physical custody transfers to the incoming officer.
 */
export async function handleIssueReassignmentResources(
  ctx: any,
  issue: any,
  previousFoUserId: Id<'users'> | undefined,
  newFoUserId: Id<'users'>,
  actorUserId: Id<'users'> | undefined,
  actorRole: string
) {
  if (!previousFoUserId || String(previousFoUserId) === String(newFoUserId)) {
    return { preservedRequests: 0 };
  }
  const requests = await ctx.db
    .query('resourceRequests')
    .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
    .collect();

  const actor = actorUserId ? await ctx.db.get(actorUserId) : null;
  const actorName = actor?.fullName || actor?.name || 'Unit Officer';
  const now = Date.now();
  let preservedRequests = 0;

  for (const req of requests) {
    if (req.status === 'cancelled' || req.status === 'rejected' || req.status === 'completed') {
      continue;
    }

    const hasIssuedCustody = (req.items ?? []).some(
      (i: any) =>
        (i.issuedQuantity ?? 0) >
        (i.consumedQuantity ?? 0) + (i.returnedQuantity ?? 0) + (i.damagedQuantity ?? 0)
    );

    if (hasIssuedCustody) {
      // Preserve physical custody under the previous FO until reconciled/returned
      await ctx.db.patch(req._id, {
        history: [
          ...(req.history ?? []).slice(-49),
          {
            action: 'custody_preserved_on_reassignment',
            actorUserId,
            actorName,
            actorRole,
            note: 'Issue reassigned; issued resources remain under prior Field Officer custody until returned or reconciled.',
            timestamp: now,
          },
        ],
        updatedAt: now,
      });
      preservedRequests += 1;

      await sendResourceNotification(ctx, {
        userId: String(req.fieldOfficerUserId),
        issueId: issue._id,
        resourceRequestId: req._id,
        title: 'Reassign Reconciliation Required',
        message: `Issue #${issue.issueCode} was reassigned. Reconcile or return issued resources for request #${req.requestCode}.`,
        type: 'resource_return_overdue',
        dedupeKey: `reassign_custody_${req._id}_${String(newFoUserId)}`,
      });
    } else {
      // Unissued requests can have their unissued reservations released cleanly so incoming FO requests fresh
      await handleIssueCancelledResourceRelease(
        ctx,
        issue,
        actorUserId,
        actorRole,
        'Unissued request cancelled upon Field Officer reassignment'
      );
    }
  }

  return { preservedRequests };
}

// ============================================================================
// CITY ADMIN RESOURCE CATALOGUE, INVENTORY & SHORTAGE MANAGEMENT (WEB)
// ============================================================================

export const getResourceCatalogue = query({
  args: {
    userId: v.id('users'),
    city: v.optional(v.string()),
    includeArchived: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const scope = await resolveAuthenticatedCityAdminOrSystemAdmin(ctx, args.userId, args.city);
    const items = scope.city
      ? await ctx.db
          .query('resourceCatalogue')
          .withIndex('by_city', (q: any) => q.eq('city', scope.city))
          .collect()
      : await ctx.db.query('resourceCatalogue').collect();

    return items
      .filter((i: any) => (args.includeArchived ? true : !i.isArchived))
      .sort((a: any, b: any) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  },
});

export const getResourceInventory = query({
  args: {
    userId: v.id('users'),
    city: v.optional(v.string()),
    resourceType: v.optional(resourceTypeValidator),
    includeArchived: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const scope = await resolveAuthenticatedCityAdminOrSystemAdmin(ctx, args.userId, args.city);
    const inventoryRows = scope.city
      ? await ctx.db
          .query('resourceInventory')
          .withIndex('by_city', (q: any) => q.eq('city', scope.city))
          .collect()
      : await ctx.db.query('resourceInventory').collect();

    const filtered = inventoryRows
      .filter((r: any) => (args.includeArchived ? true : !r.isArchived))
      .filter((r: any) => (args.resourceType ? r.resourceType === args.resourceType : true))
      .sort((a: any, b: any) => (b.lastUpdatedAt ?? 0) - (a.lastUpdatedAt ?? 0));

    const summary = {
      totalRegisteredResources: filtered.length,
      availableResourcesCount: filtered.filter((r: any) => r.availabilityStatus === 'available').length,
      lowStockCount: filtered.filter((r: any) => r.availabilityStatus === 'low_stock').length,
      outOfStockCount: filtered.filter(
        (r: any) => r.availabilityStatus === 'out_of_stock' || r.availabilityStatus === 'unavailable'
      ).length,
      allocatedCount: filtered.filter((r: any) => (r.reservedQuantity ?? 0) + (r.issuedQuantity ?? 0) > 0).length,
      damagedOrMaintenanceCount: filtered.filter(
        (r: any) =>
          r.operationalCondition === 'damaged' ||
          r.operationalCondition === 'lost' ||
          r.operationalCondition === 'needs_maintenance' ||
          (r.damagedQuantity ?? 0) > 0
      ).length,
    };

    return {
      city: scope.city,
      role: scope.role,
      canMutate: scope.canMutate,
      summary,
      items: filtered,
    };
  },
});

export const createResourceInventoryItem = mutation({
  args: {
    userId: v.id('users'),
    name: v.string(),
    code: v.string(),
    resourceCategory: resourceCategoryValidator,
    resourceType: resourceTypeValidator,
    unit: resourceUnitValidator,
    description: v.optional(v.string()),
    initialQuantity: v.number(),
    minStockThreshold: v.number(),
    storageLocation: v.string(),
    department: v.string(),
    operationalCondition: v.optional(resourceConditionValidator),
    assetIdentifiers: v.optional(v.array(v.string())),
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user, profile: cityAdmin } = await resolveAuthenticatedCityAdmin(ctx, args.userId);
    const city = cityAdmin.city;

    const name = args.name.trim();
    const code = args.code.trim().toUpperCase();
    const storageLocation = args.storageLocation.trim();
    const department = args.department.trim();

    if (name.length < 2 || code.length < 2 || storageLocation.length < 2 || department.length < 2) {
      throw new ConvexError('Resource name, code, department, and storage location are required.');
    }
    if (!Number.isFinite(args.initialQuantity) || args.initialQuantity < 0) {
      throw new ConvexError('Initial quantity cannot be negative.');
    }
    if (!Number.isFinite(args.minStockThreshold) || args.minStockThreshold < 0) {
      throw new ConvexError('Minimum stock threshold cannot be negative.');
    }

    const existingSameCode = await ctx.db
      .query('resourceCatalogue')
      .withIndex('by_code', (q: any) => q.eq('code', code))
      .collect();
    if (existingSameCode.some((c: any) => normalizeCityKey(c.city) === normalizeCityKey(city) && !c.isArchived)) {
      throw new ConvexError(`Resource code ${code} already exists in ${city}.`);
    }

    const now = Date.now();
    const qty = Math.round(args.initialQuantity);
    const threshold = Math.round(args.minStockThreshold);
    const condition: ResourceCondition = args.operationalCondition ?? 'operational';
    const isReusableAsset = !isConsumableResourceType(args.resourceType);

    const parsedAssets = (args.assetIdentifiers ?? [])
      .map((a) => a.trim())
      .filter(Boolean)
      .slice(0, 200)
      .map((assetId) => ({
        assetId,
        condition,
        status: condition === 'operational' ? ('available' as const) : ('maintenance' as const),
      }));

    const catalogueId = await ctx.db.insert('resourceCatalogue', {
      name,
      code,
      resourceCategory: args.resourceCategory,
      resourceType: args.resourceType,
      unit: args.unit,
      description: args.description?.trim() || undefined,
      city,
      department,
      isReusableAsset,
      trackAssetIds: parsedAssets.length > 0,
      minStockThreshold: threshold,
      isArchived: false,
      createdBy: user._id,
      createdAt: now,
      updatedAt: now,
    });

    const availQty = condition === 'operational' ? qty : 0;
    const availabilityStatus = computeInventoryAvailabilityStatus({
      resourceType: args.resourceType,
      totalStock: qty,
      availableQuantity: availQty,
      reservedQuantity: 0,
      issuedQuantity: 0,
      minStockThreshold: threshold,
      operationalCondition: condition,
      isArchived: false,
    });

    const inventoryId = await ctx.db.insert('resourceInventory', {
      catalogueId,
      resourceCode: code,
      resourceName: name,
      resourceType: args.resourceType,
      resourceCategory: args.resourceCategory,
      unit: args.unit,
      description: args.description?.trim() || undefined,
      city,
      department,
      storageLocation,
      totalStock: qty,
      availableQuantity: availQty,
      reservedQuantity: 0,
      issuedQuantity: 0,
      consumedQuantity: 0,
      damagedQuantity: condition === 'damaged' ? qty : 0,
      lostQuantity: 0,
      minStockThreshold: threshold,
      assetIdentifiers: parsedAssets.length > 0 ? parsedAssets : undefined,
      operationalCondition: condition,
      availabilityStatus,
      isArchived: false,
      lastUpdatedBy: user._id,
      lastUpdatedAt: now,
      createdAt: now,
    });

    if (qty > 0) {
      await recordInventoryLedgerEntry(ctx, {
        idempotencyKey: args.idempotencyKey,
        city,
        department,
        inventoryId,
        catalogueId,
        resourceName: name,
        resourceCode: code,
        resourceType: args.resourceType,
        unit: args.unit,
        transactionType: 'stock_addition',
        quantityMoved: qty,
        quantityDeltaAvailable: availQty,
        quantityDeltaReserved: 0,
        quantityDeltaIssued: 0,
        quantityDeltaConsumed: 0,
        quantityDeltaDamaged: condition === 'damaged' ? qty : 0,
        balanceAfterAvailable: availQty,
        balanceAfterReserved: 0,
        balanceAfterIssued: 0,
        assetIds: parsedAssets.map((a) => a.assetId),
        reason: 'Initial inventory registration',
        performedByUserId: user._id,
        performerRole: 'city_admin',
        performerName: cityAdmin.fullName || user.fullName || 'City Admin',
      });
    }

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: 'city_admin',
      action: 'RESOURCE_CREATED',
      actionCategory: 'resources',
      affectedEntityType: 'resourceInventory',
      affectedEntityId: inventoryId,
      city,
      department,
      newValue: { code, name, resourceType: args.resourceType, qty, unit: args.unit },
      reason: 'Registered municipal resource in catalogue and inventory',
      source: 'web',
    });

    return { catalogueId, inventoryId, availabilityStatus };
  },
});

export const updateResourceInventoryItem = mutation({
  args: {
    userId: v.id('users'),
    inventoryId: v.id('resourceInventory'),
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    storageLocation: v.optional(v.string()),
    department: v.optional(v.string()),
    minStockThreshold: v.optional(v.number()),
    operationalCondition: v.optional(resourceConditionValidator),
  },
  handler: async (ctx, args) => {
    const { user, profile: cityAdmin } = await resolveAuthenticatedCityAdmin(ctx, args.userId);
    const inv = await ctx.db.get(args.inventoryId);
    if (!inv) throw new ConvexError('Resource inventory record not found.');
    if (normalizeCityKey(inv.city) !== normalizeCityKey(cityAdmin.city)) {
      throw new ConvexError('Unauthorized: cannot modify resource belonging to another city.');
    }

    const now = Date.now();
    const nextName = args.name?.trim() || inv.resourceName;
    const nextThreshold =
      typeof args.minStockThreshold === 'number' && args.minStockThreshold >= 0
        ? Math.round(args.minStockThreshold)
        : inv.minStockThreshold;
    const nextCondition: ResourceCondition = args.operationalCondition ?? inv.operationalCondition;

    const availabilityStatus = computeInventoryAvailabilityStatus({
      resourceType: inv.resourceType,
      totalStock: inv.totalStock,
      availableQuantity: inv.availableQuantity,
      reservedQuantity: inv.reservedQuantity,
      issuedQuantity: inv.issuedQuantity,
      minStockThreshold: nextThreshold,
      operationalCondition: nextCondition,
      isArchived: inv.isArchived,
    });

    await ctx.db.patch(inv._id, {
      resourceName: nextName,
      description: args.description !== undefined ? args.description.trim() : inv.description,
      storageLocation: args.storageLocation?.trim() || inv.storageLocation,
      department: args.department?.trim() || inv.department,
      minStockThreshold: nextThreshold,
      operationalCondition: nextCondition,
      availabilityStatus,
      lastUpdatedBy: user._id,
      lastUpdatedAt: now,
    });

    if (inv.catalogueId) {
      await ctx.db.patch(inv.catalogueId, {
        name: nextName,
        description: args.description !== undefined ? args.description.trim() : undefined,
        department: args.department?.trim() || inv.department,
        minStockThreshold: nextThreshold,
        updatedAt: now,
      });
    }

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: 'city_admin',
      action: 'RESOURCE_UPDATED',
      actionCategory: 'resources',
      affectedEntityType: 'resourceInventory',
      affectedEntityId: inv._id,
      city: inv.city,
      department: inv.department,
      newValue: { name: nextName, minStockThreshold: nextThreshold, operationalCondition: nextCondition },
      source: 'web',
    });

    return { success: true, availabilityStatus };
  },
});

export const archiveResourceInventoryItem = mutation({
  args: {
    userId: v.id('users'),
    inventoryId: v.id('resourceInventory'),
    archive: v.boolean(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { user, profile: cityAdmin } = await resolveAuthenticatedCityAdmin(ctx, args.userId);
    const inv = await ctx.db.get(args.inventoryId);
    if (!inv) throw new ConvexError('Resource inventory item not found.');
    if (normalizeCityKey(inv.city) !== normalizeCityKey(cityAdmin.city)) {
      throw new ConvexError('Unauthorized: cannot modify resource belonging to another city.');
    }
    const reason = args.reason.trim();
    if (reason.length < RESOURCE_POLICY.MIN_ADJUSTMENT_REASON_LENGTH) {
      throw new ConvexError('Please provide a clear reason for archiving or restoring this resource.');
    }

    if (args.archive && (inv.reservedQuantity > 0 || inv.issuedQuantity > 0)) {
      throw new ConvexError(
        'Cannot archive a resource with active reservations or unreturned issued items.'
      );
    }

    const bal = await applyInventoryBalances(ctx, inv, { isArchived: args.archive }, user._id);
    if (inv.catalogueId) {
      await ctx.db.patch(inv.catalogueId, {
        isArchived: args.archive,
        updatedAt: Date.now(),
      });
    }

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: 'city_admin',
      action: args.archive ? 'RESOURCE_ARCHIVED' : 'RESOURCE_RESTORED',
      actionCategory: 'resources',
      affectedEntityType: 'resourceInventory',
      affectedEntityId: inv._id,
      city: inv.city,
      department: inv.department,
      reason,
      source: 'web',
    });

    return { success: true, availabilityStatus: bal.availabilityStatus };
  },
});

export const recordStockAdjustment = mutation({
  args: {
    userId: v.id('users'),
    inventoryId: v.id('resourceInventory'),
    adjustmentType: v.union(v.literal('add'), v.literal('deduct'), v.literal('set_condition')),
    quantity: v.optional(v.number()),
    operationalCondition: v.optional(resourceConditionValidator),
    reason: v.string(),
    replenishmentReference: v.optional(v.string()),
    associatedEscalationId: v.optional(v.id('resourceShortageEscalations')),
    storageLocation: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user, profile: cityAdmin } = await resolveAuthenticatedCityAdmin(ctx, args.userId);
    const inv = await ctx.db.get(args.inventoryId);
    if (!inv) throw new ConvexError('Resource inventory record not found.');
    if (normalizeCityKey(inv.city) !== normalizeCityKey(cityAdmin.city)) {
      throw new ConvexError('Unauthorized: cross-city inventory modification is blocked.');
    }
    const reason = args.reason.trim();
    if (reason.length < RESOURCE_POLICY.MIN_ADJUSTMENT_REASON_LENGTH) {
      throw new ConvexError('A detailed reason is required for manual inventory adjustments.');
    }

    if (args.idempotencyKey) {
      const dup = await ctx.db
        .query('resourceTransactions')
        .withIndex('by_idempotency', (q: any) => q.eq('idempotencyKey', args.idempotencyKey))
        .first();
      if (dup) {
        return {
          duplicate: true,
          availableQuantity: inv.availableQuantity,
          availabilityStatus: inv.availabilityStatus,
        };
      }
    }

    let qty = 0;
    if (args.adjustmentType !== 'set_condition') {
      const check = validatePositiveUnitQuantity(args.quantity, inv.unit, 'Adjustment quantity');
      if (!check.valid) {
        throw new ConvexError(check.error || 'Adjustment quantity must be greater than zero.');
      }
      qty = check.normalized;
    }

    let deltaAvail = 0;
    let deltaDamaged = 0;
    let nextTotal = inv.totalStock;
    let nextAvail = inv.availableQuantity;
    let nextDamaged = inv.damagedQuantity;
    let nextCondition: ResourceCondition = args.operationalCondition ?? inv.operationalCondition;
    let txType: 'stock_addition' | 'adjustment' | 'damage_loss' | 'escalation_restock' = 'adjustment';

    if (args.adjustmentType === 'add') {
      deltaAvail = qty;
      nextAvail += qty;
      nextTotal += qty;
      txType = args.associatedEscalationId ? 'escalation_restock' : 'stock_addition';
      if (inv.operationalCondition === 'damaged' || inv.operationalCondition === 'lost') {
        nextCondition = args.operationalCondition ?? 'operational';
      }
    } else if (args.adjustmentType === 'deduct') {
      if (qty > inv.availableQuantity) {
        throw new ConvexError(
          `Cannot deduct ${qty} ${getUnitLabel(inv.unit)}: only ${inv.availableQuantity} currently available.`
        );
      }
      deltaAvail = -qty;
      nextAvail -= qty;
      if (nextCondition === 'damaged' || nextCondition === 'lost') {
        deltaDamaged = qty;
        nextDamaged += qty;
        txType = 'damage_loss';
      } else {
        nextTotal = Math.max(0, inv.totalStock - qty);
      }
    } else {
      nextCondition = args.operationalCondition ?? inv.operationalCondition;
    }

    const bal = await applyInventoryBalances(
      ctx,
      inv,
      {
        totalStock: nextTotal,
        availableQuantity: nextAvail,
        damagedQuantity: nextDamaged,
        operationalCondition: nextCondition,
      },
      user._id
    );

    if (args.storageLocation?.trim() && args.storageLocation.trim() !== inv.storageLocation) {
      await ctx.db.patch(inv._id, { storageLocation: args.storageLocation.trim() });
    }

    const refSuffix = args.replenishmentReference?.trim()
      ? ` [Ref: ${args.replenishmentReference.trim()}]`
      : '';
    await recordInventoryLedgerEntry(ctx, {
      idempotencyKey: args.idempotencyKey,
      city: inv.city,
      department: inv.department,
      inventoryId: inv._id,
      catalogueId: inv.catalogueId,
      resourceName: inv.resourceName,
      resourceCode: inv.resourceCode,
      resourceType: inv.resourceType,
      unit: inv.unit,
      transactionType: txType,
      quantityMoved: qty,
      quantityDeltaAvailable: deltaAvail,
      quantityDeltaReserved: 0,
      quantityDeltaIssued: 0,
      quantityDeltaConsumed: 0,
      quantityDeltaDamaged: deltaDamaged,
      balanceAfterAvailable: bal.availableQuantity,
      balanceAfterReserved: bal.reservedQuantity,
      balanceAfterIssued: bal.issuedQuantity,
      reason: `${reason}${refSuffix}`,
      performedByUserId: user._id,
      performerRole: 'city_admin',
      performerName: cityAdmin.fullName || user.fullName || 'City Admin',
    });

    const now = Date.now();
    const adminName = cityAdmin.fullName || user.fullName || 'City Admin';

    // When stock is replenished, notify Unit Officers managing requests waiting for this resource!
    // Never auto-reserve or auto-issue without explicit Unit Officer authorization.
    if (args.adjustmentType === 'add' && qty > 0) {
      const cityRequests = await ctx.db
        .query('resourceRequests')
        .withIndex('by_city', (q: any) => q.eq('city', inv.city))
        .collect();
      const waitingRequests = cityRequests.filter(
        (r: any) =>
          !['completed', 'cancelled', 'rejected'].includes(r.status) &&
          (r.items ?? []).some(
            (i: any) =>
              (String(i.inventoryId ?? '') === String(inv._id) ||
                String(i.alternativeInventoryId ?? '') === String(inv._id)) &&
              computeLineItemQuantities(i).remainingUnapprovedQuantity > 0
          )
      );

      const notifiedUoIds = new Set<string>();
      for (const wr of waitingRequests) {
        if (wr.unitOfficerUserId && !notifiedUoIds.has(String(wr.unitOfficerUserId))) {
          notifiedUoIds.add(String(wr.unitOfficerUserId));
          await sendResourceNotification(ctx, {
            userId: String(wr.unitOfficerUserId),
            issueId: wr.issueId,
            resourceRequestId: wr._id,
            resourceEscalationId: args.associatedEscalationId ?? wr.escalatedShortageId,
            title: 'Inventory Replenished — Stock Available',
            message: `${adminName} added +${qty} ${getUnitLabel(inv.unit)} of ${inv.resourceName} (now ${bal.availableQuantity} available). Review request #${wr.requestCode} to approve remaining requirement.`,
            type: 'resource_availability_restored',
            dedupeKey: `restock_uo_${inv._id}_${wr._id}_${bal.availableQuantity}_${args.idempotencyKey ?? now}`,
          });
        }
      }

      if (args.associatedEscalationId) {
        const linkedEsc = await ctx.db.get(args.associatedEscalationId);
        if (
          linkedEsc &&
          normalizeCityKey(linkedEsc.city) === normalizeCityKey(inv.city) &&
          isActiveShortageEscalationStatus(linkedEsc.status)
        ) {
          const prevAddressed = linkedEsc.addressedQuantity ?? 0;
          const nextAddressed = Math.min(linkedEsc.shortfallQuantity, prevAddressed + qty);
          const fullyAddressed = nextAddressed >= linkedEsc.shortfallQuantity;
          const nextEscStatus: ShortageEscalationStatus = fullyAddressed
            ? 'resolved'
            : 'partially_addressed';

          await ctx.db.patch(linkedEsc._id, {
            addressedQuantity: nextAddressed,
            status: nextEscStatus,
            resolutionType: fullyAddressed ? 'replenished' : 'partially_addressed',
            resolutionNotes: `${reason}${refSuffix}`,
            replenishmentReference: args.replenishmentReference?.trim() || linkedEsc.replenishmentReference,
            resolvedByUserId: fullyAddressed ? user._id : linkedEsc.resolvedByUserId,
            resolvedAt: fullyAddressed ? now : linkedEsc.resolvedAt,
            reviewHistory: [
              ...(linkedEsc.reviewHistory ?? []).slice(-49),
              {
                action: fullyAddressed ? 'replenished_and_resolved' : 'partially_replenished',
                previousStatus: linkedEsc.status,
                newStatus: nextEscStatus,
                actorUserId: user._id,
                actorName: adminName,
                actorRole: 'city_admin',
                note: `+${qty} ${getUnitLabel(inv.unit)} replenished${refSuffix}: ${reason}`,
                addressedDelta: qty,
                timestamp: now,
              },
            ],
            updatedAt: now,
          });

          await sendResourceNotification(ctx, {
            userId: String(linkedEsc.escalatedByUserId),
            issueId: linkedEsc.affectedIssueIds[0],
            resourceRequestId: linkedEsc.requestId,
            resourceEscalationId: linkedEsc._id,
            title: fullyAddressed
              ? 'Shortage Replenished & Resolved'
              : 'Shortage Partially Addressed',
            message: `${adminName} replenished +${qty} ${getUnitLabel(inv.unit)} for escalation #${linkedEsc.escalationCode} (${inv.resourceName}).`,
            type: 'resource_availability_restored',
            dedupeKey: `esc_restock_${linkedEsc._id}_${nextEscStatus}_${nextAddressed}`,
          });
        }
      }
    }

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: 'city_admin',
      action: 'INVENTORY_ADJUSTED',
      actionCategory: 'resources',
      affectedEntityType: 'resourceInventory',
      affectedEntityId: inv._id,
      city: inv.city,
      department: inv.department,
      oldValue: { available: inv.availableQuantity, condition: inv.operationalCondition },
      newValue: { available: bal.availableQuantity, condition: nextCondition },
      reason: `${reason}${refSuffix}`,
      source: 'web',
    });

    return {
      duplicate: false,
      availableQuantity: bal.availableQuantity,
      totalStock: bal.totalStock,
      availabilityStatus: bal.availabilityStatus,
    };
  },
});

export const getCityResourceTransactions = query({
  args: {
    userId: v.id('users'),
    city: v.optional(v.string()),
    inventoryId: v.optional(v.id('resourceInventory')),
    transactionType: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const scope = await resolveAuthenticatedCityAdminOrSystemAdmin(ctx, args.userId, args.city);
    const maxRows = Math.min(200, Math.max(10, args.limit ?? 80));

    let rows = args.inventoryId
      ? await ctx.db
          .query('resourceTransactions')
          .withIndex('by_inventory', (q: any) => q.eq('inventoryId', args.inventoryId))
          .order('desc')
          .take(maxRows)
      : scope.city
        ? await ctx.db
            .query('resourceTransactions')
            .withIndex('by_city_date', (q: any) => q.eq('city', scope.city))
            .order('desc')
            .take(maxRows)
        : await ctx.db.query('resourceTransactions').order('desc').take(maxRows);

    if (scope.city) {
      rows = rows.filter((r: any) => normalizeCityKey(r.city) === normalizeCityKey(scope.city));
    }
    if (args.transactionType) {
      rows = rows.filter((r: any) => r.transactionType === args.transactionType);
    }
    return rows;
  },
});

export const getCityResourceRequestsForAdmin = query({
  args: {
    userId: v.id('users'),
    city: v.optional(v.string()),
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await resolveAuthenticatedCityAdminOrSystemAdmin(ctx, args.userId, args.city);
    let reqs = scope.city
      ? await ctx.db
          .query('resourceRequests')
          .withIndex('by_city', (q: any) => q.eq('city', scope.city))
          .collect()
      : await ctx.db.query('resourceRequests').collect();

    if (args.status) {
      reqs = reqs.filter((r: any) => r.status === args.status);
    }
    reqs.sort((a: any, b: any) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));

    return await Promise.all(
      reqs.slice(0, 100).map(async (r: any) => {
        const fo: any = await ctx.db.get(r.fieldOfficerId as Id<'fieldOfficers'>);
        const uo: any = r.unitOfficerId
          ? await ctx.db.get(r.unitOfficerId as Id<'unitOfficers'>)
          : null;
        return {
          ...r,
          fieldOfficerName: fo?.fullName ?? 'Field Officer',
          unitOfficerName: uo?.fullName ?? 'Unit Officer',
        };
      })
    );
  },
});

async function notifyEscalationStakeholders(
  ctx: any,
  esc: any,
  params: { title: string; message: string; type: string; dedupeKey: string }
) {
  await sendResourceNotification(ctx, {
    userId: String(esc.escalatedByUserId),
    issueId: esc.affectedIssueIds?.[0],
    resourceRequestId: esc.requestId,
    resourceEscalationId: esc._id,
    title: params.title,
    message: params.message,
    type: params.type,
    dedupeKey: `uo_${params.dedupeKey}`,
  });

  const foUsersNotified = new Set<string>();
  for (const foId of esc.affectedFieldOfficerIds ?? []) {
    const fo: any = await ctx.db.get(foId as Id<'fieldOfficers'>);
    if (fo?.userId && !foUsersNotified.has(String(fo.userId))) {
      foUsersNotified.add(String(fo.userId));
      await sendResourceNotification(ctx, {
        userId: String(fo.userId),
        issueId: esc.affectedIssueIds?.[0],
        resourceRequestId: esc.requestId,
        resourceEscalationId: esc._id,
        title: params.title,
        message: params.message,
        type: params.type,
        dedupeKey: `fo_${String(fo.userId)}_${params.dedupeKey}`,
      });
    }
  }
}

export const getCityShortageEscalations = query({
  args: {
    userId: v.id('users'),
    city: v.optional(v.string()),
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await resolveAuthenticatedCityAdminOrSystemAdmin(ctx, args.userId, args.city);
    let escalations = scope.city
      ? await ctx.db
          .query('resourceShortageEscalations')
          .withIndex('by_city_status', (q: any) => q.eq('city', scope.city))
          .collect()
      : await ctx.db.query('resourceShortageEscalations').collect();

    if (args.status) {
      const targetNorm = normalizeShortageEscalationStatus(args.status);
      escalations = escalations.filter(
        (e: any) =>
          e.status === args.status || normalizeShortageEscalationStatus(e.status) === targetNorm
      );
    }

    escalations.sort((a: any, b: any) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0));

    return await Promise.all(
      escalations.map(async (e: any) => {
        const primaryIssue: any = e.affectedIssueIds?.[0]
          ? await ctx.db.get(e.affectedIssueIds[0] as Id<'issues'>)
          : null;
        const reqDoc: any = e.requestId ? await ctx.db.get(e.requestId as Id<'resourceRequests'>) : null;
        const foDoc: any = e.affectedFieldOfficerIds?.[0]
          ? await ctx.db.get(e.affectedFieldOfficerIds[0] as Id<'fieldOfficers'>)
          : null;
        const normStatus = normalizeShortageEscalationStatus(e.status);
        return {
          ...e,
          normalizedStatus: normStatus,
          statusLabel: getShortageEscalationStatusLabel(normStatus),
          issueTitle: primaryIssue?.title ?? `Issue #${e.affectedIssueCodes?.[0] ?? ''}`,
          issueCategory: primaryIssue?.category ?? e.department,
          issuePriority: primaryIssue?.priority ?? e.priority,
          issueSlaDeadline: e.slaDeadline ?? primaryIssue?.slaDeadline ?? null,
          issueSlaBreached: Boolean(primaryIssue?.slaBreached),
          fieldOfficerName: foDoc?.fullName ?? 'Assigned Field Officer',
          requestCode: reqDoc?.requestCode ?? null,
          requestStatus: reqDoc?.status ?? null,
          requiredByDate: e.requiredByDate ?? reqDoc?.requiredByDate ?? null,
        };
      })
    );
  },
});

export const updateShortageEscalation = mutation({
  args: {
    userId: v.id('users'),
    escalationId: v.id('resourceShortageEscalations'),
    action: v.union(
      v.literal('submit_draft'),
      v.literal('acknowledge'),
      v.literal('mark_replenishment_pending'),
      v.literal('add_comment'),
      v.literal('propose_alternative'),
      v.literal('partial_replenishment'),
      v.literal('stock_transfer'),
      v.literal('confirm_external_sourcing'),
      v.literal('reject'),
      v.literal('cancel')
    ),
    note: v.optional(v.string()),
    replenishQuantity: v.optional(v.number()),
    replenishmentReference: v.optional(v.string()),
    alternativeInventoryId: v.optional(v.id('resourceInventory')),
    externalSourceDetails: v.optional(v.string()),
    externalConfirmedQuantity: v.optional(v.number()),
    targetItemName: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await resolveAuthenticatedUser(ctx, args.userId);
    const esc = await ctx.db.get(args.escalationId);
    if (!esc) throw new ConvexError('Resource shortage escalation not found.');

    let actorName = user.fullName || user.name || 'Officer';
    let actorRole = user.role;
    if (user.role === 'city_admin') {
      const { profile: cityAdmin } = await resolveAuthenticatedCityAdmin(ctx, args.userId);
      if (normalizeCityKey(esc.city) !== normalizeCityKey(cityAdmin.city)) {
        throw new ConvexError('Unauthorized: escalation belongs to another city.');
      }
      actorName = cityAdmin.fullName || actorName;
    } else if (user.role === 'unit_officer') {
      const { officer } = await resolveApprovedUnitOfficer(ctx, args.userId);
      if (normalizeCityKey(esc.city) !== normalizeCityKey(officer.city)) {
        throw new ConvexError('Unauthorized: escalation belongs to another city.');
      }
      if (!['submit_draft', 'add_comment', 'cancel'].includes(args.action)) {
        throw new ConvexError('Only City Admin can perform replenishment or sourcing resolution actions.');
      }
      actorName = officer.fullName || actorName;
    } else {
      throw new ConvexError('Unauthorized role for shortage escalation action.');
    }

    const currNorm = normalizeShortageEscalationStatus(esc.status);
    if (['resolved', 'rejected', 'cancelled', 'dismissed'].includes(currNorm) && args.action !== 'add_comment') {
      throw new ConvexError(`Shortage escalation is already ${getShortageEscalationStatusLabel(currNorm)}.`);
    }

    const note = (args.note ?? '').trim();
    const now = Date.now();
    const existingComments = Array.isArray(esc.comments) ? esc.comments : [];
    const existingHistory = Array.isArray(esc.reviewHistory) ? esc.reviewHistory : [];
    const existingItems = Array.isArray(esc.items) ? esc.items : [];

    if (args.action === 'add_comment') {
      if (note.length < 3) throw new ConvexError('Comment must be at least 3 characters.');
      const nextComments = [
        ...existingComments.slice(-49),
        {
          commentId: `cmt_${now}_${Math.random().toString(36).slice(2, 6)}`,
          authorUserId: user._id,
          authorName: actorName,
          authorRole: actorRole,
          message: note,
          createdAt: now,
        },
      ];
      await ctx.db.patch(esc._id, {
        comments: nextComments,
        reviewHistory: [
          ...existingHistory.slice(-49),
          {
            action: 'comment_added',
            previousStatus: currNorm,
            newStatus: currNorm,
            actorUserId: user._id,
            actorName,
            actorRole,
            note,
            timestamp: now,
          },
        ],
        updatedAt: now,
      });
      await notifyEscalationStakeholders(ctx, esc, {
        title: `Update on Shortage #${esc.escalationCode}`,
        message: `${actorName} commented: ${note}`,
        type: 'resource_shortage_escalated',
        dedupeKey: `cmt_${esc._id}_${now}`,
      });
      return { success: true, status: currNorm };
    }

    if (args.action === 'submit_draft') {
      if (currNorm !== 'draft') throw new ConvexError('Only draft escalations can be submitted.');
      await ctx.db.patch(esc._id, {
        status: 'escalated_to_city_admin',
        reviewHistory: [
          ...existingHistory.slice(-49),
          {
            action: 'escalated_to_city_admin',
            previousStatus: 'draft',
            newStatus: 'escalated_to_city_admin',
            actorUserId: user._id,
            actorName,
            actorRole,
            note: note || esc.shortageExplanation,
            timestamp: now,
          },
        ],
        updatedAt: now,
      });
      return { success: true, status: 'escalated_to_city_admin' };
    }

    if (args.action === 'acknowledge' || args.action === 'mark_replenishment_pending') {
      // Viewing / acknowledging NEVER marks resolved!
      const nextStatus: ShortageEscalationStatus =
        args.action === 'acknowledge' ? 'under_review' : 'replenishment_pending';
      if (!canTransitionShortageEscalationStatus(currNorm, nextStatus)) {
        throw new ConvexError(`Cannot transition escalation from ${currNorm} to ${nextStatus}.`);
      }
      const nextComments = note
        ? [
            ...existingComments.slice(-49),
            {
              commentId: `cmt_${now}_${Math.random().toString(36).slice(2, 6)}`,
              authorUserId: user._id,
              authorName: actorName,
              authorRole: actorRole,
              message: note,
              createdAt: now,
            },
          ]
        : existingComments;

      await ctx.db.patch(esc._id, {
        status: nextStatus,
        comments: nextComments,
        reviewHistory: [
          ...existingHistory.slice(-49),
          {
            action: args.action,
            previousStatus: currNorm,
            newStatus: nextStatus,
            actorUserId: user._id,
            actorName,
            actorRole,
            note: note || getShortageEscalationStatusLabel(nextStatus),
            timestamp: now,
          },
        ],
        updatedAt: now,
      });
      await notifyEscalationStakeholders(ctx, esc, {
        title: `Shortage #${esc.escalationCode} — ${getShortageEscalationStatusLabel(nextStatus)}`,
        message: note || `${actorName} marked shortage #${esc.escalationCode} (${esc.resourceName}) as ${getShortageEscalationStatusLabel(nextStatus)}.`,
        type: 'resource_shortage_escalated',
        dedupeKey: `esc_ack_${esc._id}_${nextStatus}`,
      });
      return { success: true, status: nextStatus };
    }

    if (args.action === 'propose_alternative') {
      if (!args.alternativeInventoryId) {
        throw new ConvexError('Select a valid substitute inventory item to propose.');
      }
      const altInv: any = await ctx.db.get(args.alternativeInventoryId);
      if (!altInv || altInv.isArchived || normalizeCityKey(altInv.city) !== normalizeCityKey(esc.city)) {
        throw new ConvexError('Alternative resource must be an active inventory SKU in the same city.');
      }
      if (note.length < 5) {
        throw new ConvexError('Provide operational notes (min 5 chars) when proposing an alternative resource.');
      }

      const nextItems = existingItems.map((it: any) =>
        !args.targetItemName || it.resourceName.toLowerCase() === args.targetItemName.toLowerCase()
          ? {
              ...it,
              alternativeInventoryId: altInv._id,
              alternativeResourceName: altInv.resourceName,
              itemStatus: 'alternative_proposed',
            }
          : it
      );

      await ctx.db.patch(esc._id, {
        status: 'alternative_proposed',
        alternativeInventoryId: altInv._id,
        alternativeResourceName: altInv.resourceName,
        alternativeProposedByUserId: user._id,
        alternativeProposedAt: now,
        alternativeAcceptedByUo: undefined,
        items: nextItems.length > 0 ? nextItems : undefined,
        resolutionNotes: note,
        reviewHistory: [
          ...existingHistory.slice(-49),
          {
            action: 'alternative_proposed',
            previousStatus: currNorm,
            newStatus: 'alternative_proposed',
            actorUserId: user._id,
            actorName,
            actorRole,
            note: `Proposed alternative ${altInv.resourceName} (${altInv.availableQuantity} ${getUnitLabel(altInv.unit)} avail): ${note}`,
            timestamp: now,
          },
        ],
        updatedAt: now,
      });

      if (esc.requestId) {
        const req = await ctx.db.get(esc.requestId);
        if (req) {
          const targetNameLower = (args.targetItemName || esc.resourceName).toLowerCase();
          const updatedReqItems = (req.items ?? []).map((item: any) =>
            item.resourceName.toLowerCase() === targetNameLower ||
            (esc.inventoryId && String(item.inventoryId ?? '') === String(esc.inventoryId))
              ? {
                  ...item,
                  originalRequestedResourceName: item.originalRequestedResourceName ?? item.resourceName,
                  alternativeInventoryId: altInv._id,
                  alternativeResourceName: altInv.resourceName,
                  alternativeProposalStatus: 'pending_uo_acceptance' as const,
                }
              : item
          );
          await ctx.db.patch(req._id, {
            items: updatedReqItems,
            history: [
              ...(req.history ?? []).slice(-49),
              {
                action: 'alternative_resource_proposed',
                actorUserId: user._id,
                actorName,
                actorRole: 'city_admin',
                note: `Proposed ${altInv.resourceName} as substitute for ${esc.resourceName}: ${note}`,
                timestamp: now,
              },
            ],
            updatedAt: now,
          });
        }
      }

      await notifyEscalationStakeholders(ctx, esc, {
        title: `Alternative Resource Proposed (#${esc.escalationCode})`,
        message: `${actorName} proposed ${altInv.resourceName} (${altInv.availableQuantity} ${getUnitLabel(altInv.unit)} avail) for ${esc.resourceName}. Unit Officer review required.`,
        type: 'alternative_resource_proposed',
        dedupeKey: `alt_prop_${esc._id}_${altInv._id}`,
      });
      return { success: true, status: 'alternative_proposed' };
    }

    if (args.action === 'confirm_external_sourcing') {
      const sourceDetails = (args.externalSourceDetails ?? '').trim();
      if (sourceDetails.length < 2) {
        throw new ConvexError('Enter external supplier / hiring / contract source details.');
      }
      if (note.length < 5) {
        throw new ConvexError('Enter sourcing confirmation notes (min 5 characters).');
      }
      const prevAddressed = esc.addressedQuantity ?? 0;
      const remainingShortfall = Math.max(1, esc.shortfallQuantity - prevAddressed);
      const extQtyCheck = validatePositiveUnitQuantity(
        args.externalConfirmedQuantity ?? remainingShortfall,
        esc.unit,
        'External confirmed quantity'
      );
      if (!extQtyCheck.valid) throw new ConvexError(extQtyCheck.error || 'Invalid external quantity.');

      const confQty = extQtyCheck.normalized;
      const nextAddressed = Math.min(esc.shortfallQuantity, prevAddressed + confQty);
      const fullyAddressed = nextAddressed >= esc.shortfallQuantity;
      const nextStatus: ShortageEscalationStatus = fullyAddressed ? 'resolved' : 'partially_addressed';

      const nextItems = existingItems.map((it: any) =>
        !args.targetItemName || it.resourceName.toLowerCase() === args.targetItemName.toLowerCase()
          ? {
              ...it,
              addressedQuantity: Math.min(it.shortfallQuantity, (it.addressedQuantity ?? 0) + confQty),
              externalConfirmedQuantity: (it.externalConfirmedQuantity ?? 0) + confQty,
              externalSourceDetails: sourceDetails,
              itemStatus:
                (it.addressedQuantity ?? 0) + confQty >= it.shortfallQuantity
                  ? 'resolved'
                  : 'partially_addressed',
            }
          : it
      );

      await ctx.db.patch(esc._id, {
        status: nextStatus,
        addressedQuantity: nextAddressed,
        externalSourceDetails: sourceDetails,
        externalConfirmedQuantity: (esc.externalConfirmedQuantity ?? 0) + confQty,
        resolutionType: fullyAddressed ? 'external_intervention' : 'partially_addressed',
        resolutionNotes: note,
        items: nextItems.length > 0 ? nextItems : undefined,
        resolvedByUserId: fullyAddressed ? user._id : esc.resolvedByUserId,
        resolvedAt: fullyAddressed ? now : esc.resolvedAt,
        reviewHistory: [
          ...existingHistory.slice(-49),
          {
            action: 'external_sourcing_confirmed',
            previousStatus: currNorm,
            newStatus: nextStatus,
            actorUserId: user._id,
            actorName,
            actorRole,
            note: `Confirmed ${confQty} ${getUnitLabel(esc.unit)} via ${sourceDetails}: ${note}`,
            addressedDelta: confQty,
            timestamp: now,
          },
        ],
        updatedAt: now,
      });

      // Confirm external supply on the associated request line item WITHOUT altering municipal warehouse inventory!
      if (esc.requestId) {
        const req = await ctx.db.get(esc.requestId);
        if (req) {
          const confirmedNames = new Set(
            (args.targetItemName
              ? [args.targetItemName]
              : existingItems.length > 0
                ? existingItems.map((it: any) => it.resourceName)
                : [esc.resourceName]
            ).map((name: any) => String(name ?? '').trim().toLowerCase())
          );
          const updatedReqItems = (req.items ?? []).map((item: any) =>
            confirmedNames.has(String(item.resourceName ?? '').trim().toLowerCase())
              ? {
                  ...item,
                  sourceType: 'externally_sourced' as const,
                  externalSourcingStatus: 'confirmed' as const,
                  confirmedExternalQuantity: Math.min(
                    item.requestedQuantity,
                    (item.confirmedExternalQuantity ?? 0) + confQty
                  ),
                  externalVendorOrSource: sourceDetails,
                  externalSourcingNotes: note,
                  sourcingConfirmedByUserId: user._id,
                  sourcingConfirmedByName: actorName,
                  sourcingConfirmedAt: now,
                  customReviewStatus: item.isCustomRequest ? ('linked' as const) : item.customReviewStatus,
                }
              : item
          );
          await ctx.db.patch(req._id, {
            version: (req.version ?? 1) + 1,
            items: updatedReqItems,
            history: [
              ...(req.history ?? []).slice(-49),
              {
                action: 'external_sourcing_confirmed',
                actorUserId: user._id,
                actorName,
                actorRole: 'city_admin',
                note: `Confirmed ${confQty} ${getUnitLabel(esc.unit)} external supply (${sourceDetails})`,
                timestamp: now,
              },
            ],
            updatedAt: now,
          });
        }
      }

      await notifyEscalationStakeholders(ctx, esc, {
        title: fullyAddressed
          ? `External Sourcing Confirmed (#${esc.escalationCode})`
          : `Partial External Supply Confirmed (#${esc.escalationCode})`,
        message: `${actorName} confirmed ${confQty} ${getUnitLabel(esc.unit)} of ${esc.resourceName} via ${sourceDetails}.`,
        type: 'external_sourcing_confirmed',
        dedupeKey: `ext_conf_${esc._id}_${nextAddressed}`,
      });
      return { success: true, status: nextStatus, addressedQuantity: nextAddressed };
    }

    if (args.action === 'partial_replenishment' || args.action === 'stock_transfer') {
      if (note.length < 5) {
        throw new ConvexError('Enter replenishment notes (min 5 characters).');
      }
      const prevAddressed = esc.addressedQuantity ?? 0;
      const qtyCheck = validatePositiveUnitQuantity(
        args.replenishQuantity ?? Math.max(1, esc.shortfallQuantity - prevAddressed),
        esc.unit,
        'Replenishment quantity'
      );
      if (!qtyCheck.valid) throw new ConvexError(qtyCheck.error || 'Invalid quantity.');
      const addQty = qtyCheck.normalized;

      if (esc.inventoryId) {
        const inv = await ctx.db.get(esc.inventoryId);
        if (!inv || normalizeCityKey(inv.city) !== normalizeCityKey(esc.city)) {
          throw new ConvexError('Linked city inventory item not found.');
        }
        const bal = await applyInventoryBalances(
          ctx,
          inv,
          {
            totalStock: inv.totalStock + addQty,
            availableQuantity: inv.availableQuantity + addQty,
            operationalCondition: 'operational',
          },
          user._id
        );
        await recordInventoryLedgerEntry(ctx, {
          idempotencyKey: args.idempotencyKey || `esc_part_${esc._id}_${now}`,
          city: inv.city,
          department: inv.department,
          inventoryId: inv._id,
          catalogueId: inv.catalogueId,
          requestId: esc.requestId,
          resourceName: inv.resourceName,
          resourceCode: inv.resourceCode,
          resourceType: inv.resourceType,
          unit: inv.unit,
          transactionType: args.action === 'stock_transfer' ? 'transfer' : 'escalation_restock',
          quantityMoved: addQty,
          quantityDeltaAvailable: addQty,
          quantityDeltaReserved: 0,
          quantityDeltaIssued: 0,
          quantityDeltaConsumed: 0,
          quantityDeltaDamaged: 0,
          balanceAfterAvailable: bal.availableQuantity,
          balanceAfterReserved: bal.reservedQuantity,
          balanceAfterIssued: bal.issuedQuantity,
          reason: `${note}${args.replenishmentReference ? ` [Ref: ${args.replenishmentReference}]` : ''}`,
          performedByUserId: user._id,
          performerRole: 'city_admin',
          performerName: actorName,
        });
      }

      const nextAddressed = Math.min(esc.shortfallQuantity, prevAddressed + addQty);
      const fullyAddressed = nextAddressed >= esc.shortfallQuantity;
      const nextStatus: ShortageEscalationStatus = fullyAddressed ? 'resolved' : 'partially_addressed';

      const nextItems = existingItems.map((it: any) =>
        !args.targetItemName || it.resourceName.toLowerCase() === args.targetItemName.toLowerCase()
          ? {
              ...it,
              addressedQuantity: Math.min(it.shortfallQuantity, (it.addressedQuantity ?? 0) + addQty),
              itemStatus:
                (it.addressedQuantity ?? 0) + addQty >= it.shortfallQuantity
                  ? 'resolved'
                  : 'partially_addressed',
            }
          : it
      );

      await ctx.db.patch(esc._id, {
        status: nextStatus,
        addressedQuantity: nextAddressed,
        replenishmentReference: args.replenishmentReference?.trim() || esc.replenishmentReference,
        resolutionType: fullyAddressed
          ? args.action === 'stock_transfer'
            ? 'stock_transfer'
            : 'replenished'
          : 'partially_addressed',
        resolutionNotes: note,
        items: nextItems.length > 0 ? nextItems : undefined,
        resolvedByUserId: fullyAddressed ? user._id : esc.resolvedByUserId,
        resolvedAt: fullyAddressed ? now : esc.resolvedAt,
        reviewHistory: [
          ...existingHistory.slice(-49),
          {
            action: args.action,
            previousStatus: currNorm,
            newStatus: nextStatus,
            actorUserId: user._id,
            actorName,
            actorRole,
            note: `+${addQty} ${getUnitLabel(esc.unit)}: ${note}`,
            addressedDelta: addQty,
            timestamp: now,
          },
        ],
        updatedAt: now,
      });

      await notifyEscalationStakeholders(ctx, esc, {
        title: fullyAddressed
          ? `Stock Replenished (#${esc.escalationCode})`
          : `Partial Stock Replenished (#${esc.escalationCode})`,
        message: `${actorName} added +${addQty} ${getUnitLabel(esc.unit)} for ${esc.resourceName}. (${nextAddressed}/${esc.shortfallQuantity} addressed — Unit Officer authorization needed to approve/reserve).`,
        type: 'resource_availability_restored',
        dedupeKey: `esc_part_notif_${esc._id}_${nextAddressed}`,
      });
      return { success: true, status: nextStatus, addressedQuantity: nextAddressed };
    }

    // reject or cancel
    if (note.length < 5) {
      throw new ConvexError(`A clear reason (min 5 characters) is required to ${args.action} this escalation.`);
    }
    const nextStatus: ShortageEscalationStatus = args.action === 'reject' ? 'rejected' : 'cancelled';
    await ctx.db.patch(esc._id, {
      status: nextStatus,
      resolutionType: nextStatus,
      resolutionNotes: note,
      resolvedByUserId: user._id,
      resolvedAt: now,
      reviewHistory: [
        ...existingHistory.slice(-49),
        {
          action: `escalation_${nextStatus}`,
          previousStatus: currNorm,
          newStatus: nextStatus,
          actorUserId: user._id,
          actorName,
          actorRole,
          note,
          timestamp: now,
        },
      ],
      updatedAt: now,
    });
    await notifyEscalationStakeholders(ctx, esc, {
      title: `Shortage Escalation ${nextStatus === 'rejected' ? 'Rejected' : 'Cancelled'}`,
      message: `${actorName} ${nextStatus} shortage #${esc.escalationCode} (${esc.resourceName}): ${note}`,
      type: 'resource_shortage_escalated',
      dedupeKey: `esc_${nextStatus}_${esc._id}`,
    });
    return { success: true, status: nextStatus };
  },
});

export const respondToEscalationAlternative = mutation({
  args: {
    userId: v.id('users'),
    escalationId: v.id('resourceShortageEscalations'),
    decision: v.union(v.literal('accept'), v.literal('decline')),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user, officer: unitOfficer } = await resolveApprovedUnitOfficer(ctx, args.userId);
    const esc = await ctx.db.get(args.escalationId);
    if (!esc) throw new ConvexError('Shortage escalation not found.');
    if (normalizeCityKey(esc.city) !== normalizeCityKey(unitOfficer.city)) {
      throw new ConvexError('Unauthorized: escalation belongs to another city.');
    }
    if (normalizeShortageEscalationStatus(esc.status) !== 'alternative_proposed' || !esc.alternativeInventoryId) {
      throw new ConvexError('No pending alternative resource proposal on this escalation.');
    }

    const altInv: any = await ctx.db.get(esc.alternativeInventoryId);
    if (!altInv || altInv.isArchived) {
      throw new ConvexError('Proposed alternative inventory item is no longer available.');
    }

    const uoName = unitOfficer.fullName || user.fullName || 'Unit Officer';
    const note = (args.notes ?? '').trim();
    const now = Date.now();
    const existingHistory = Array.isArray(esc.reviewHistory) ? esc.reviewHistory : [];

    if (args.decision === 'accept') {
      await ctx.db.patch(esc._id, {
        status: 'resolved',
        resolutionType: 'alternative_approved',
        alternativeAcceptedByUo: true,
        alternativeRespondedAt: now,
        addressedQuantity: esc.shortfallQuantity,
        resolvedByUserId: user._id,
        resolvedAt: now,
        reviewHistory: [
          ...existingHistory.slice(-49),
          {
            action: 'alternative_accepted_by_uo',
            previousStatus: 'alternative_proposed',
            newStatus: 'resolved',
            actorUserId: user._id,
            actorName: uoName,
            actorRole: 'unit_officer',
            note: note || `Accepted substitute ${altInv.resourceName}`,
            addressedDelta: esc.shortfallQuantity,
            timestamp: now,
          },
        ],
        updatedAt: now,
      });

      if (esc.requestId) {
        const req = await ctx.db.get(esc.requestId);
        if (req) {
          const updatedItems = (req.items ?? []).map((item: any) =>
            String(item.alternativeInventoryId ?? '') === String(altInv._id) ||
            item.resourceName.toLowerCase() === esc.resourceName.toLowerCase()
              ? {
                  ...item,
                  originalRequestedResourceName: item.originalRequestedResourceName ?? item.resourceName,
                  inventoryId: altInv._id,
                  catalogueId: altInv.catalogueId ?? item.catalogueId,
                  resourceCode: altInv.resourceCode,
                  alternativeInventoryId: altInv._id,
                  alternativeResourceName: altInv.resourceName,
                  sourceType: 'alternative_linked' as const,
                  alternativeProposalStatus: 'accepted' as const,
                  customReviewStatus: item.isCustomRequest ? ('linked' as const) : item.customReviewStatus,
                }
              : item
          );
          await ctx.db.patch(req._id, {
            items: updatedItems,
            hasShortageEscalation: false,
            history: [
              ...(req.history ?? []).slice(-49),
              {
                action: 'alternative_accepted',
                actorUserId: user._id,
                actorName: uoName,
                actorRole: 'unit_officer',
                note: `Accepted ${altInv.resourceName} as substitute for ${esc.resourceName}`,
                timestamp: now,
              },
            ],
            updatedAt: now,
          });
        }
      }

      return { success: true, status: 'resolved', alternativeResourceName: altInv.resourceName };
    }

    if (note.length < 5) {
      throw new ConvexError('Explain (min 5 chars) why the proposed alternative cannot be used.');
    }

    await ctx.db.patch(esc._id, {
      status: 'under_review',
      alternativeAcceptedByUo: false,
      alternativeRespondedAt: now,
      reviewHistory: [
        ...existingHistory.slice(-49),
        {
          action: 'alternative_declined_by_uo',
          previousStatus: 'alternative_proposed',
          newStatus: 'under_review',
          actorUserId: user._id,
          actorName: uoName,
          actorRole: 'unit_officer',
          note,
          timestamp: now,
        },
      ],
      updatedAt: now,
    });

    if (esc.requestId) {
      const req = await ctx.db.get(esc.requestId);
      if (req) {
        const updatedItems = (req.items ?? []).map((item: any) =>
          String(item.alternativeInventoryId ?? '') === String(altInv._id)
            ? { ...item, alternativeProposalStatus: 'rejected' as const }
            : item
        );
        await ctx.db.patch(req._id, { items: updatedItems, updatedAt: now });
      }
    }

    return { success: true, status: 'under_review' };
  },
});

export const resolveResourceShortageEscalation = mutation({
  args: {
    userId: v.id('users'),
    escalationId: v.id('resourceShortageEscalations'),
    resolutionType: v.union(
      v.literal('replenished'),
      v.literal('stock_transfer'),
      v.literal('alternative_approved'),
      v.literal('external_intervention'),
      v.literal('partially_addressed'),
      v.literal('rejected'),
      v.literal('cancelled'),
      v.literal('dismissed')
    ),
    replenishQuantity: v.optional(v.number()),
    replenishmentReference: v.optional(v.string()),
    alternativeInventoryId: v.optional(v.id('resourceInventory')),
    externalSourceDetails: v.optional(v.string()),
    externalConfirmedQuantity: v.optional(v.number()),
    resolutionNotes: v.string(),
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user, profile: cityAdmin } = await resolveAuthenticatedCityAdmin(ctx, args.userId);
    const esc = await ctx.db.get(args.escalationId);
    if (!esc) throw new ConvexError('Resource shortage escalation not found.');
    if (normalizeCityKey(esc.city) !== normalizeCityKey(cityAdmin.city)) {
      throw new ConvexError('Unauthorized: cannot resolve escalation belonging to another city.');
    }
    const currNorm = normalizeShortageEscalationStatus(esc.status);
    if (['resolved', 'rejected', 'cancelled', 'dismissed'].includes(currNorm)) {
      throw new ConvexError('This shortage escalation has already been finalized.');
    }
    const notes = args.resolutionNotes.trim();
    if (notes.length < 5) {
      throw new ConvexError('Resolution notes must be at least 5 characters.');
    }

    const now = Date.now();
    const adminName = cityAdmin.fullName || user.fullName || 'City Admin';
    const prevAddressed = esc.addressedQuantity ?? 0;
    let addedAddressed = 0;

    if (
      (args.resolutionType === 'replenished' ||
        args.resolutionType === 'stock_transfer' ||
        args.resolutionType === 'partially_addressed') &&
      esc.inventoryId
    ) {
      const addQty = Math.round(
        args.replenishQuantity ?? Math.max(1, esc.shortfallQuantity - prevAddressed)
      );
      if (addQty <= 0) {
        throw new ConvexError('Replenishment quantity must be greater than zero.');
      }
      const inv = await ctx.db.get(esc.inventoryId);
      if (!inv || normalizeCityKey(inv.city) !== normalizeCityKey(cityAdmin.city)) {
        throw new ConvexError('Linked city inventory item not found.');
      }
      const bal = await applyInventoryBalances(
        ctx,
        inv,
        {
          totalStock: inv.totalStock + addQty,
          availableQuantity: inv.availableQuantity + addQty,
          operationalCondition: 'operational',
        },
        user._id
      );
      addedAddressed = addQty;

      await recordInventoryLedgerEntry(ctx, {
        idempotencyKey: args.idempotencyKey || `esc_res_${esc._id}_${now}`,
        city: inv.city,
        department: inv.department,
        inventoryId: inv._id,
        catalogueId: inv.catalogueId,
        requestId: esc.requestId,
        resourceName: inv.resourceName,
        resourceCode: inv.resourceCode,
        resourceType: inv.resourceType,
        unit: inv.unit,
        transactionType: args.resolutionType === 'stock_transfer' ? 'transfer' : 'escalation_restock',
        quantityMoved: addQty,
        quantityDeltaAvailable: addQty,
        quantityDeltaReserved: 0,
        quantityDeltaIssued: 0,
        quantityDeltaConsumed: 0,
        quantityDeltaDamaged: 0,
        balanceAfterAvailable: bal.availableQuantity,
        balanceAfterReserved: bal.reservedQuantity,
        balanceAfterIssued: bal.issuedQuantity,
        reason: `${notes}${args.replenishmentReference ? ` [Ref: ${args.replenishmentReference}]` : ''}`,
        performedByUserId: user._id,
        performerRole: 'city_admin',
        performerName: adminName,
      });
    } else if (args.resolutionType === 'replenished' || args.resolutionType === 'stock_transfer') {
      addedAddressed = Math.round(args.replenishQuantity ?? esc.shortfallQuantity);
    }

    let altInv: any = null;
    if (args.alternativeInventoryId) {
      altInv = await ctx.db.get(args.alternativeInventoryId);
      if (!altInv || normalizeCityKey(altInv.city) !== normalizeCityKey(cityAdmin.city)) {
        throw new ConvexError('Selected alternative resource is invalid or outside your city.');
      }
    }

    if (args.resolutionType === 'external_intervention') {
      addedAddressed = Math.round(
        args.externalConfirmedQuantity ?? args.replenishQuantity ?? Math.max(1, esc.shortfallQuantity - prevAddressed)
      );
    }

    const nextAddressed =
      args.resolutionType === 'rejected' || args.resolutionType === 'dismissed' || args.resolutionType === 'cancelled'
        ? prevAddressed
        : args.resolutionType === 'alternative_approved'
          ? esc.shortfallQuantity
          : Math.min(esc.shortfallQuantity, prevAddressed + addedAddressed);

    const isPartialOutcome =
      args.resolutionType === 'partially_addressed' ||
      ((args.resolutionType === 'replenished' || args.resolutionType === 'stock_transfer' || args.resolutionType === 'external_intervention') &&
        nextAddressed < esc.shortfallQuantity);

    const nextStatus: ShortageEscalationStatus =
      args.resolutionType === 'dismissed' || args.resolutionType === 'rejected'
        ? 'rejected'
        : args.resolutionType === 'cancelled'
          ? 'cancelled'
          : isPartialOutcome
            ? 'partially_addressed'
            : 'resolved';

    await ctx.db.patch(esc._id, {
      status: nextStatus,
      addressedQuantity: nextAddressed,
      resolutionType: args.resolutionType,
      resolutionNotes: notes,
      replenishmentReference: args.replenishmentReference?.trim() || esc.replenishmentReference,
      alternativeInventoryId: args.alternativeInventoryId ?? esc.alternativeInventoryId,
      alternativeResourceName: altInv?.resourceName ?? esc.alternativeResourceName,
      externalSourceDetails: args.externalSourceDetails?.trim() || esc.externalSourceDetails,
      externalConfirmedQuantity:
        args.resolutionType === 'external_intervention'
          ? (esc.externalConfirmedQuantity ?? 0) + addedAddressed
          : esc.externalConfirmedQuantity,
      resolvedByUserId: nextStatus === 'resolved' || nextStatus === 'rejected' ? user._id : esc.resolvedByUserId,
      resolvedAt: nextStatus === 'resolved' || nextStatus === 'rejected' ? now : esc.resolvedAt,
      reviewHistory: [
        ...(esc.reviewHistory ?? []).slice(-49),
        {
          action: `shortage_${nextStatus}`,
          previousStatus: currNorm,
          newStatus: nextStatus,
          actorUserId: user._id,
          actorName: adminName,
          actorRole: 'city_admin',
          note: `${args.resolutionType.replace(/_/g, ' ')}: ${notes}`,
          addressedDelta: addedAddressed || undefined,
          timestamp: now,
        },
      ],
      updatedAt: now,
    });

    if (esc.requestId) {
      const req = await ctx.db.get(esc.requestId);
      if (req) {
        let updatedItems = req.items ?? [];
        if (altInv) {
          updatedItems = updatedItems.map((item: any) =>
            item.resourceName.toLowerCase() === esc.resourceName.toLowerCase()
              ? {
                  ...item,
                  originalRequestedResourceName: item.originalRequestedResourceName ?? item.resourceName,
                  alternativeInventoryId: altInv._id,
                  alternativeResourceName: altInv.resourceName,
                  sourceType: 'alternative_linked' as const,
                  alternativeProposalStatus: 'accepted' as const,
                }
              : item
          );
        } else if (args.resolutionType === 'external_intervention') {
          updatedItems = updatedItems.map((item: any) =>
            item.resourceName.toLowerCase() === esc.resourceName.toLowerCase()
              ? {
                  ...item,
                  sourceType: 'externally_sourced' as const,
                  externalSourcingStatus: 'confirmed' as const,
                  confirmedExternalQuantity: Math.min(
                    item.requestedQuantity,
                    (item.confirmedExternalQuantity ?? 0) + addedAddressed
                  ),
                  externalVendorOrSource:
                    args.externalSourceDetails?.trim() || 'City Admin External Intervention',
                  externalSourcingNotes: notes,
                  sourcingConfirmedByUserId: user._id,
                  sourcingConfirmedByName: adminName,
                  sourcingConfirmedAt: now,
                  customReviewStatus: item.isCustomRequest ? ('linked' as const) : item.customReviewStatus,
                }
              : item
          );
        }

        await ctx.db.patch(req._id, {
          items: updatedItems,
          hasShortageEscalation: nextStatus === 'partially_addressed',
          history: [
            ...(req.history ?? []).slice(-49),
            {
              action: `shortage_${nextStatus}`,
              actorUserId: user._id,
              actorName: adminName,
              actorRole: 'city_admin',
              note: `${args.resolutionType.replace(/_/g, ' ')}: ${notes}`,
              timestamp: now,
            },
          ],
          updatedAt: now,
        });
      }
    }

    await notifyEscalationStakeholders(ctx, esc, {
      title: `Shortage Escalation ${getShortageEscalationStatusLabel(nextStatus)}`,
      message: `City Admin updated shortage #${esc.escalationCode} (${esc.resourceName}): ${notes}`,
      type:
        nextStatus === 'resolved' || nextStatus === 'partially_addressed'
          ? 'resource_availability_restored'
          : 'resource_shortage_escalated',
      dedupeKey: `esc_resolved_${esc._id}_${nextStatus}_${nextAddressed}`,
    });

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: 'city_admin',
      action: 'RESOURCE_SHORTAGE_RESOLVED',
      actionCategory: 'resources',
      affectedEntityType: 'resourceShortageEscalation',
      affectedEntityId: esc._id,
      city: esc.city,
      department: esc.department,
      newValue: { resolutionType: args.resolutionType, status: nextStatus, addressedQuantity: nextAddressed },
      reason: notes,
      source: 'web',
    });

    return { success: true, status: nextStatus, addressedQuantity: nextAddressed };
  },
});

// ============================================================================
// RESOURCE DISCOVERY & DETERMINISTIC / GEMINI RECOMMENDATIONS
// ============================================================================

export const getAvailableResources = query({
  args: {
    userId: v.id('users'),
    issueId: v.optional(v.id('issues')),
    search: v.optional(v.string()),
    resourceType: v.optional(resourceTypeValidator),
  },
  handler: async (ctx, args) => {
    const user = await resolveAuthenticatedUser(ctx, args.userId);
    let city: string | null = null;

    if (args.issueId) {
      const issue = await ctx.db.get(args.issueId);
      if (!issue) throw new ConvexError('Issue not found.');
      await resolveResourceViewerForIssue(ctx, args.userId, issue);
      city = issue.city;
    } else if (user.role === 'field_officer') {
      const { officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
      city = officer.city;
    } else if (user.role === 'unit_officer') {
      const { officer } = await resolveApprovedUnitOfficer(ctx, args.userId);
      city = officer.city;
    } else if (user.role === 'city_admin') {
      const { profile: cityAdmin } = await resolveAuthenticatedCityAdmin(ctx, args.userId);
      city = cityAdmin.city;
    } else {
      throw new ConvexError('Unauthorized role.');
    }

    const rows = await ctx.db
      .query('resourceInventory')
      .withIndex('by_city', (q: any) => q.eq('city', city))
      .collect();

    const searchQ = (args.search ?? '').trim().toLowerCase();
    return rows
      .filter((r: any) => !r.isArchived)
      .filter((r: any) => (args.resourceType ? r.resourceType === args.resourceType : true))
      .filter((r: any) =>
        searchQ
          ? r.resourceName.toLowerCase().includes(searchQ) ||
            r.resourceCode.toLowerCase().includes(searchQ) ||
            r.resourceCategory.toLowerCase().includes(searchQ) ||
            r.storageLocation.toLowerCase().includes(searchQ)
          : true
      )
      .sort((a: any, b: any) => {
        if ((b.availableQuantity > 0 ? 1 : 0) !== (a.availableQuantity > 0 ? 1 : 0)) {
          return (b.availableQuantity > 0 ? 1 : 0) - (a.availableQuantity > 0 ? 1 : 0);
        }
        return a.resourceName.localeCompare(b.resourceName);
      });
  },
});

export const getIssueResourceRecommendations = query({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
  },
  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) throw new ConvexError('Issue not found.');
    await resolveResourceViewerForIssue(ctx, args.userId, issue);

    const workCycle = resolveIssueWorkCycle(issue);
    const checklists = await ctx.db
      .query('issueChecklists')
      .withIndex('by_issue_cycle', (q: any) =>
        q.eq('issueId', issue._id).eq('workCycle', workCycle)
      )
      .collect();
    const activeChecklist = checklists.find((c: any) => c.status !== 'superseded') ?? null;
    const checklistTitles = (activeChecklist?.items ?? []).map((i: any) => String(i.title ?? ''));

    const deterministic = getDeterministicResourceRecommendations({
      category: issue.category,
      subcategory: Array.isArray(issue.subcategory)
        ? issue.subcategory.join(', ')
        : String(issue.subcategory ?? ''),
      description: issue.description,
      checklistTitles,
    });

    const cityInventory = await ctx.db
      .query('resourceInventory')
      .withIndex('by_city', (q: any) => q.eq('city', issue.city))
      .collect();
    const activeInventory = cityInventory.filter((r: any) => !r.isArchived);

    const matchInventory = (recName: string, recCat: string, recType: string) => {
      const tokens = recName
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 4);
      const match =
        activeInventory.find(
          (inv: any) =>
            inv.resourceType === recType &&
            (inv.resourceName.toLowerCase().includes(recName.toLowerCase()) ||
              tokens.some((tok) => inv.resourceName.toLowerCase().includes(tok)))
        ) ??
        activeInventory.find(
          (inv: any) => inv.resourceType === recType && inv.resourceCategory === recCat
        );
      return match
        ? {
            inventoryId: match._id,
            catalogueId: match.catalogueId,
            matchedResourceName: match.resourceName,
            matchedResourceCode: match.resourceCode,
            availableQuantity: match.availableQuantity,
            availabilityStatus: match.availabilityStatus,
            storageLocation: match.storageLocation,
            unit: match.unit,
          }
        : null;
    };

    const hydratedDeterministic = deterministic.map((d) => ({
      ...d,
      inventoryMatch: matchInventory(d.resourceName, d.resourceCategory, d.resourceType),
    }));

    const rawAi = Array.isArray(issue.aiResourceSuggestions?.suggestions)
      ? issue.aiResourceSuggestions.suggestions
      : [];
    const hydratedAi = rawAi.map((d: any) => ({
      ...d,
      isAdvisory: true,
      inventoryMatch: matchInventory(d.resourceName, d.resourceCategory, d.resourceType),
    }));

    return {
      deterministicRecommendations: hydratedDeterministic,
      aiAdvisoryRecommendations: hydratedAi,
      aiMeta: issue.aiResourceSuggestions
        ? {
            model: issue.aiResourceSuggestions.model,
            generatedAt: issue.aiResourceSuggestions.generatedAt,
          }
        : null,
    };
  },
});

export const getResourceRecommendationContextInternal = internalQuery({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
  },
  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) throw new ConvexError('Issue not found.');
    const viewer = await resolveResourceViewerForIssue(ctx, args.userId, issue);
    if (viewer.role !== 'field_officer' && viewer.role !== 'unit_officer') {
      throw new ConvexError('Only assigned officers can trigger resource recommendations.');
    }

    const workCycle = resolveIssueWorkCycle(issue);
    const checklists = await ctx.db
      .query('issueChecklists')
      .withIndex('by_issue_cycle', (q: any) =>
        q.eq('issueId', issue._id).eq('workCycle', workCycle)
      )
      .collect();
    const activeChecklist = checklists.find((c: any) => c.status !== 'superseded') ?? null;

    const clean = (s: string, max: number) =>
      String(s || '')
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/[<>]/g, '')
        .trim()
        .slice(0, max);

    return {
      issueId: issue._id,
      city: issue.city,
      category: issue.category,
      subCategory: Array.isArray(issue.subcategory)
        ? issue.subcategory.join(', ')
        : String(issue.subcategory ?? ''),
      sanitizedTitle: clean(issue.title, 160),
      sanitizedDescription: clean(issue.description, 500),
      checklistTitles: (activeChecklist?.items ?? []).map((i: any) => clean(i.title, 100)),
      lastGeneratedAt: issue.aiResourceSuggestions?.generatedAt ?? 0,
    };
  },
});

export const saveIssueResourceAiSuggestionsInternal = internalMutation({
  args: {
    issueId: v.id('issues'),
    userId: v.id('users'),
    suggestions: v.array(v.any()),
    model: v.string(),
  },
  handler: async (ctx, args) => {
    const validated = validateGeminiResourceSuggestions(args.suggestions);
    const now = Date.now();
    await ctx.db.patch(args.issueId, {
      aiResourceSuggestions: {
        suggestions: validated,
        model: args.model,
        generatedAt: now,
        requestedBy: args.userId,
      },
    });
    return { savedCount: validated.length, suggestions: validated };
  },
});

// ============================================================================
// FIELD OFFICER RESOURCE REQUESTS, RECEIPT ACKNOWLEDGEMENT, USAGE & RETURNS
// ============================================================================

export const createResourceRequest = mutation({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
    items: v.array(
      v.object({
        inventoryId: v.optional(v.id('resourceInventory')),
        isCustomRequest: v.boolean(),
        resourceName: v.string(),
        resourceType: resourceTypeValidator,
        resourceCategory: resourceCategoryValidator,
        unit: resourceUnitValidator,
        requestedQuantity: v.number(),
        checklistItemId: v.optional(v.string()),
        checklistItemTitle: v.optional(v.string()),
      })
    ),
    justification: v.string(),
    requiredByDate: v.optional(v.number()),
    urgency: v.optional(v.union(v.literal('normal'), v.literal('urgent'))),
    urgencyJustification: v.optional(v.string()),
    saveAsDraft: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { user, officer: fieldOfficer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const issue = await ctx.db.get(args.issueId);
    if (!issue) throw new ConvexError('Issue not found.');
    if (issue.assignedFieldOfficer !== fieldOfficer.userId) {
      throw new ConvexError('Unauthorized: you can only request resources for issues assigned to you.');
    }
    if (['resolved', 'closed', 'rejected', 'withdrawn'].includes(issue.status)) {
      throw new ConvexError(`Cannot create resource requests when issue is ${issue.status}.`);
    }

    const justification = args.justification.trim();
    if (justification.length < RESOURCE_POLICY.MIN_JUSTIFICATION_LENGTH) {
      throw new ConvexError('Please provide an operational justification (at least 5 characters).');
    }
    if (args.items.length === 0 || args.items.length > RESOURCE_POLICY.MAX_ITEMS_PER_REQUEST) {
      throw new ConvexError(
        `Specify between 1 and ${RESOURCE_POLICY.MAX_ITEMS_PER_REQUEST} resource items.`
      );
    }

    const urgency = args.urgency ?? 'normal';
    const urgencyJustification = args.urgencyJustification?.trim();
    if (urgency === 'urgent' && (!urgencyJustification || urgencyJustification.length < 5)) {
      throw new ConvexError('Urgent resource requests require a specific urgency justification.');
    }

    const now = Date.now();
    const workCycle = resolveIssueWorkCycle(issue);
    const uoTarget = await resolveUnitOfficerTargetForIssue(ctx, issue, fieldOfficer);
    const initialStatus: ResourceRequestStatus = args.saveAsDraft ? 'draft' : 'pending_approval';

    const builtItems = await Promise.all(
      args.items.map(async (raw, idx) => {
        const qtyCheck = validatePositiveUnitQuantity(
          raw.requestedQuantity,
          raw.unit,
          `Requested quantity for "${raw.resourceName}"`
        );
        if (!qtyCheck.valid) {
          throw new ConvexError(
            qtyCheck.error ||
              `Requested quantity for "${raw.resourceName}" must be between 1 and ${RESOURCE_POLICY.MAX_QUANTITY}.`
          );
        }
        const qty = qtyCheck.normalized;

        let inv: any = null;
        if (!raw.isCustomRequest && raw.inventoryId) {
          inv = await ctx.db.get(raw.inventoryId);
          if (!inv || inv.isArchived) {
            throw new ConvexError(`Selected inventory item "${raw.resourceName}" is unavailable.`);
          }
          if (normalizeCityKey(inv.city) !== normalizeCityKey(issue.city)) {
            throw new ConvexError('Cannot request municipal inventory belonging to another city.');
          }
        } else if (raw.resourceName.trim().length < 2) {
          throw new ConvexError('Custom resource name must be at least 2 characters.');
        }

        const effectiveType: ResourceType = inv?.resourceType ?? raw.resourceType;
        const returnRequired = isReusableOrFleetType(effectiveType);
        const isCustom = Boolean(raw.isCustomRequest || !inv);
        const displayName = inv?.resourceName ?? raw.resourceName.trim();

        return {
          itemId: `rli_${idx + 1}_${Math.random().toString(36).slice(2, 6)}`,
          catalogueId: inv?.catalogueId,
          inventoryId: inv?._id,
          isCustomRequest: isCustom,
          customReviewStatus: isCustom ? ('pending_review' as const) : undefined,
          sourceType: inv ? ('catalogue_linked' as const) : ('custom_awaiting_sourcing' as const),
          externalSourcingStatus: inv
            ? ('not_applicable' as const)
            : ('awaiting_sourcing' as const),
          resourceName: displayName,
          originalRequestedResourceName: displayName,
          resourceCode: inv?.resourceCode,
          resourceType: effectiveType,
          resourceCategory: inv?.resourceCategory ?? raw.resourceCategory,
          unit: inv?.unit ?? raw.unit,
          requestedQuantity: qty,
          approvedQuantity: 0,
          awaitingQuantity: 0,
          reservedQuantity: 0,
          issuedQuantity: 0,
          receivedQuantity: 0,
          consumedQuantity: 0,
          unusedQuantity: 0,
          damagedQuantity: 0,
          returnedQuantity: 0,
          pendingReturnQuantity: 0,
          checklistItemId: raw.checklistItemId,
          checklistItemTitle: raw.checklistItemTitle,
          itemStatus: initialStatus,
          returnRequired,
          approvalRounds: [],
        };
      })
    );

    const requestCode = generateShortCode('REQ');
    const requestId = await ctx.db.insert('resourceRequests', {
      requestCode,
      issueId: issue._id,
      issueCode: issue.issueCode,
      workCycle,
      city: issue.city,
      department: issue.category,
      fieldOfficerId: fieldOfficer._id,
      fieldOfficerUserId: user._id,
      unitOfficerId: uoTarget?._id,
      unitOfficerUserId: uoTarget?.userId,
      status: initialStatus,
      version: 1,
      urgency,
      urgencyJustification,
      justification,
      requiredByDate: args.requiredByDate,
      items: builtItems,
      history: [
        {
          action: args.saveAsDraft ? 'request_saved_draft' : 'request_submitted',
          actorUserId: user._id,
          actorName: fieldOfficer.fullName || user.fullName || 'Field Officer',
          actorRole: 'field_officer',
          newStatus: initialStatus,
          note: `${builtItems.length} resource line item(s) requested`,
          timestamp: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    });

    if (!args.saveAsDraft && uoTarget?.userId) {
      await sendResourceNotification(ctx, {
        userId: String(uoTarget.userId),
        issueId: issue._id,
        resourceRequestId: requestId,
        title: urgency === 'urgent' ? 'Urgent Resource Request' : 'New Resource Request',
        message: `${fieldOfficer.fullName} requested ${builtItems.length} resource item(s) for #${issue.issueCode} (${requestCode}).`,
        type: 'new_resource_request',
        dedupeKey: `new_req_${requestId}`,
      });
    }

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: 'field_officer',
      action: args.saveAsDraft ? 'RESOURCE_REQUEST_DRAFT_SAVED' : 'RESOURCE_REQUEST_SUBMITTED',
      actionCategory: 'resources',
      affectedEntityType: 'resourceRequest',
      affectedEntityId: requestId,
      issueId: issue._id,
      issueCode: issue.issueCode,
      city: issue.city,
      department: issue.category,
      newValue: { requestCode, itemCount: builtItems.length, urgency, status: initialStatus },
      reason: justification,
      source: 'mobile',
    });

    return { requestId, requestCode, status: initialStatus };
  },
});

export const submitDraftResourceRequest = mutation({
  args: {
    userId: v.id('users'),
    requestId: v.id('resourceRequests'),
  },
  handler: async (ctx, args) => {
    const { user, officer: fieldOfficer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const req = await ctx.db.get(args.requestId);
    if (!req || req.fieldOfficerId !== fieldOfficer._id) {
      throw new ConvexError('Resource request not found or unauthorized.');
    }
    if (req.status !== 'draft') {
      throw new ConvexError('Only draft requests can be submitted.');
    }

    const now = Date.now();
    const updatedItems = (req.items ?? []).map((item: any) => ({
      ...item,
      itemStatus: 'pending_approval',
    }));

    await ctx.db.patch(req._id, {
      status: 'pending_approval',
      items: updatedItems,
      history: [
        ...(req.history ?? []).slice(-49),
        {
          action: 'draft_submitted',
          actorUserId: user._id,
          actorName: fieldOfficer.fullName || user.fullName || 'Field Officer',
          actorRole: 'field_officer',
          previousStatus: 'draft',
          newStatus: 'pending_approval',
          timestamp: now,
        },
      ],
      updatedAt: now,
    });

    if (req.unitOfficerUserId) {
      await sendResourceNotification(ctx, {
        userId: String(req.unitOfficerUserId),
        issueId: req.issueId,
        resourceRequestId: req._id,
        title: req.urgency === 'urgent' ? 'Urgent Resource Request' : 'New Resource Request',
        message: `${fieldOfficer.fullName} submitted draft request #${req.requestCode} for #${req.issueCode}.`,
        type: 'new_resource_request',
        dedupeKey: `submit_draft_${req._id}`,
      });
    }

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: 'field_officer',
      action: 'RESOURCE_REQUEST_SUBMITTED',
      actionCategory: 'resources',
      affectedEntityType: 'resourceRequest',
      affectedEntityId: req._id,
      issueId: req.issueId,
      issueCode: req.issueCode,
      city: req.city,
      department: req.department,
      source: 'mobile',
    });

    return { success: true, status: 'pending_approval' };
  },
});

export const answerResourceClarification = mutation({
  args: {
    userId: v.id('users'),
    requestId: v.id('resourceRequests'),
    response: v.string(),
  },
  handler: async (ctx, args) => {
    const { user, officer: fieldOfficer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const req = await ctx.db.get(args.requestId);
    if (!req || req.fieldOfficerId !== fieldOfficer._id) {
      throw new ConvexError('Resource request not found or unauthorized.');
    }
    const response = args.response.trim();
    if (response.length < 3) {
      throw new ConvexError('Clarification response must be at least 3 characters.');
    }
    const now = Date.now();
    await ctx.db.patch(req._id, {
      clarificationResponse: response,
      history: [
        ...(req.history ?? []).slice(-49),
        {
          action: 'clarification_answered',
          actorUserId: user._id,
          actorName: fieldOfficer.fullName || user.fullName || 'Field Officer',
          actorRole: 'field_officer',
          note: response,
          timestamp: now,
        },
      ],
      updatedAt: now,
    });

    if (req.unitOfficerUserId) {
      await sendResourceNotification(ctx, {
        userId: String(req.unitOfficerUserId),
        issueId: req.issueId,
        resourceRequestId: req._id,
        title: 'Resource Clarification Provided',
        message: `${fieldOfficer.fullName} replied to clarification on #${req.requestCode}.`,
        type: 'resource_clarification_requested',
        dedupeKey: `clarif_ans_${req._id}_${now}`,
      });
    }

    return { success: true };
  },
});

export const cancelResourceRequest = mutation({
  args: {
    userId: v.id('users'),
    requestId: v.id('resourceRequests'),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await resolveAuthenticatedUser(ctx, args.userId);
    const req = await ctx.db.get(args.requestId);
    if (!req) throw new ConvexError('Resource request not found.');

    let performerName = user.fullName || user.name || 'Officer';
    if (user.role === 'field_officer') {
      const { officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
      if (req.fieldOfficerId !== officer._id) {
        throw new ConvexError('Unauthorized: cannot cancel another Field Officer request.');
      }
      performerName = officer.fullName;
    } else if (user.role === 'unit_officer') {
      const { officer } = await resolveApprovedUnitOfficer(ctx, args.userId);
      const issue = await ctx.db.get(req.issueId);
      if (!issue || !isUnitOfficerInJurisdiction(officer, issue)) {
        throw new ConvexError('Unauthorized: request outside jurisdiction.');
      }
      performerName = officer.fullName;
    } else {
      throw new ConvexError('Unauthorized role.');
    }

    const reason = args.reason.trim();
    if (reason.length < 5) {
      throw new ConvexError('Cancellation reason must be at least 5 characters.');
    }
    if (!canTransitionResourceRequestStatus(req.status as ResourceRequestStatus, 'cancelled')) {
      throw new ConvexError(
        `Cannot cancel request in "${getResourceRequestStatusLabel(req.status)}" status (resources already in active field custody).`
      );
    }

    const now = Date.now();
    const updatedItems = await Promise.all(
      (req.items ?? []).map(async (item: any) => {
        const resQty = Math.max(0, item.reservedQuantity ?? 0);
        if (resQty > 0 && item.inventoryId) {
          const inv: any = await ctx.db.get(item.inventoryId as Id<'resourceInventory'>);
          if (inv) {
            const releaseQty = Math.min(resQty, inv.reservedQuantity ?? 0);
            if (releaseQty > 0) {
              const bal = await applyInventoryBalances(
                ctx,
                inv,
                {
                  availableQuantity: inv.availableQuantity + releaseQty,
                  reservedQuantity: inv.reservedQuantity - releaseQty,
                },
                user._id
              );
              await recordInventoryLedgerEntry(ctx, {
                idempotencyKey: `cancel_rel_${req._id}_${item.itemId}`,
                city: inv.city,
                department: inv.department,
                inventoryId: inv._id,
                catalogueId: inv.catalogueId,
                requestId: req._id,
                issueId: req.issueId,
                issueCode: req.issueCode,
                workCycle: req.workCycle,
                resourceName: inv.resourceName,
                resourceCode: inv.resourceCode,
                resourceType: inv.resourceType,
                unit: inv.unit,
                transactionType: 'reservation_release',
                quantityMoved: releaseQty,
                quantityDeltaAvailable: releaseQty,
                quantityDeltaReserved: -releaseQty,
                quantityDeltaIssued: 0,
                quantityDeltaConsumed: 0,
                quantityDeltaDamaged: 0,
                balanceAfterAvailable: bal.availableQuantity,
                balanceAfterReserved: bal.reservedQuantity,
                balanceAfterIssued: bal.issuedQuantity,
                reason: `Request cancelled: ${reason}`,
                performedByUserId: user._id,
                performerRole: user.role,
                performerName,
              });
            }
          }
        }
        return {
          ...item,
          reservedQuantity: 0,
          awaitingQuantity: 0,
          itemStatus: 'cancelled' as const,
        };
      })
    );

    const allocs = await ctx.db
      .query('resourceAllocations')
      .withIndex('by_request', (q: any) => q.eq('requestId', req._id))
      .collect();
    for (const alloc of allocs) {
      if (alloc.allocationStatus === 'reserved') {
        await ctx.db.patch(alloc._id, {
          allocationStatus: 'cancelled',
          notes: reason,
          updatedAt: now,
        });
      }
    }

    await ctx.db.patch(req._id, {
      status: 'cancelled',
      cancellationReason: reason,
      items: updatedItems,
      history: [
        ...(req.history ?? []).slice(-49),
        {
          action: 'request_cancelled',
          actorUserId: user._id,
          actorName: performerName,
          actorRole: user.role,
          previousStatus: req.status,
          newStatus: 'cancelled',
          note: reason,
          timestamp: now,
        },
      ],
      updatedAt: now,
    });

    const notifyTarget =
      user.role === 'field_officer' ? req.unitOfficerUserId : req.fieldOfficerUserId;
    if (notifyTarget) {
      await sendResourceNotification(ctx, {
        userId: String(notifyTarget),
        issueId: req.issueId,
        resourceRequestId: req._id,
        title: 'Resource Request Cancelled',
        message: `Request #${req.requestCode} for #${req.issueCode} was cancelled by ${performerName}.`,
        type: 'resource_request_cancelled',
        dedupeKey: `req_cancelled_${req._id}`,
      });
    }

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: user.role,
      action: 'RESOURCE_REQUEST_CANCELLED',
      actionCategory: 'resources',
      affectedEntityType: 'resourceRequest',
      affectedEntityId: req._id,
      issueId: req.issueId,
      issueCode: req.issueCode,
      city: req.city,
      department: req.department,
      reason,
      source: 'mobile',
    });

    return { success: true, status: 'cancelled' };
  },
});

export const getIssueResourceRequests = query({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
    workCycle: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) throw new ConvexError('Issue not found.');
    await resolveResourceViewerForIssue(ctx, args.userId, issue);

    const activeCycle = resolveIssueWorkCycle(issue);
    const targetCycle = args.workCycle ? Math.max(1, args.workCycle) : undefined;

    const allRequests = await ctx.db
      .query('resourceRequests')
      .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
      .collect();
    const issueEscalations = await ctx.db
      .query('resourceShortageEscalations')
      .withIndex('by_primary_issue', (q: any) => q.eq('primaryIssueId', issue._id))
      .collect();
    const legacyEscsByReq =
      issueEscalations.length === 0
        ? (
            await ctx.db
              .query('resourceShortageEscalations')
              .withIndex('by_city_status', (q: any) => q.eq('city', issue.city))
              .collect()
          ).filter((e: any) =>
            (e.affectedIssueIds ?? []).some((id: any) => String(id) === String(issue._id))
          )
        : issueEscalations;

    const filtered = targetCycle
      ? allRequests.filter((r: any) => r.workCycle === targetCycle)
      : allRequests;
    filtered.sort((a: any, b: any) => (b.createdAt ?? 0) - (a.createdAt ?? 0));

    const currentCycleRequests = allRequests.filter((r: any) => r.workCycle === activeCycle);
    const readiness = evaluateIssueResourceReadiness(currentCycleRequests, legacyEscsByReq);

    const hydrated = await Promise.all(
      filtered.map(async (r: any) => {
        const linkedEscalations = legacyEscsByReq
          .filter((e: any) => String(e.requestId ?? '') === String(r._id))
          .map((e: any) => ({
            ...e,
            normalizedStatus: normalizeShortageEscalationStatus(e.status),
            statusLabel: getShortageEscalationStatusLabel(e.status),
          }));
        const itemsWithLiveStock = await Promise.all(
          (r.items ?? []).map(async (item: any) => {
            const inv: any = item.inventoryId
              ? await ctx.db.get(item.inventoryId as Id<'resourceInventory'>)
              : null;
            const quantities = computeLineItemQuantities(item);
            return {
              ...item,
              quantities,
              liveAvailableQuantity: inv?.availableQuantity ?? null,
              liveAvailabilityStatus: inv?.availabilityStatus ?? null,
              storageLocation: inv?.storageLocation ?? r.collectionLocation ?? null,
            };
          })
        );
        return {
          ...r,
          items: itemsWithLiveStock,
          escalations: linkedEscalations,
        };
      })
    );

    return {
      activeWorkCycle: activeCycle,
      readiness,
      escalations: legacyEscsByReq.map((e: any) => ({
        ...e,
        normalizedStatus: normalizeShortageEscalationStatus(e.status),
        statusLabel: getShortageEscalationStatusLabel(e.status),
      })),
      requests: hydrated,
    };
  },
});

export const getFieldOfficerResourceRequests = query({
  args: {
    userId: v.id('users'),
    status: v.optional(v.string()),
    issueId: v.optional(v.id('issues')),
  },
  handler: async (ctx, args) => {
    const { officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const [allReqs, cityEscs] = await Promise.all([
      ctx.db
        .query('resourceRequests')
        .withIndex('by_field_officer', (q: any) => q.eq('fieldOfficerId', officer._id))
        .collect(),
      ctx.db
        .query('resourceShortageEscalations')
        .withIndex('by_city_status', (q: any) => q.eq('city', officer.city))
        .collect(),
    ]);

    const nonCancelled = allReqs.filter((r: any) => r.status !== 'cancelled' && r.status !== 'rejected');
    const summary = {
      activeRequestsCount: nonCancelled.filter((r: any) => r.status !== 'completed').length,
      pendingApprovalCount: nonCancelled.filter(
        (r: any) =>
          r.status === 'pending_approval' ||
          r.status === 'partially_approved' ||
          r.status === 'awaiting_availability' ||
          (r.items ?? []).some((i: any) => (i.awaitingQuantity ?? 0) > 0)
      ).length,
      approvedCount: nonCancelled.filter(
        (r: any) => r.status === 'approved' || r.status === 'partially_approved'
      ).length,
      readyForCollectionCount: nonCancelled.filter(
        (r: any) =>
          r.status === 'issued' ||
          r.status === 'partially_issued' ||
          (r.items ?? []).some((i: any) => (i.issuedQuantity ?? 0) > (i.receivedQuantity ?? 0))
      ).length,
      outstandingReturnsCount: nonCancelled.reduce((cnt: number, r: any) => {
        const itemsPendingReturn = (r.items ?? []).filter(
          (i: any) =>
            (i.pendingReturnQuantity ?? 0) > 0 ||
            (i.returnRequired &&
              (i.issuedQuantity ?? 0) > (i.returnedQuantity ?? 0) + (i.damagedQuantity ?? 0))
        ).length;
        return cnt + itemsPendingReturn;
      }, 0),
    };

    const filtered = allReqs
      .filter((r: any) => (args.status ? r.status === args.status : true))
      .filter((r: any) => (args.issueId ? String(r.issueId) === String(args.issueId) : true))
      .sort((a: any, b: any) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));

    const hydrated = await Promise.all(
      filtered.map(async (r: any) => {
        const issue: any = await ctx.db.get(r.issueId as Id<'issues'>);
        const linkedEscalations = cityEscs
          .filter((e: any) => String(e.requestId ?? '') === String(r._id))
          .map((e: any) => ({
            ...e,
            normalizedStatus: normalizeShortageEscalationStatus(e.status),
            statusLabel: getShortageEscalationStatusLabel(e.status),
          }));
        const itemsWithMeta = (r.items ?? []).map((item: any) => ({
          ...item,
          quantities: computeLineItemQuantities(item),
        }));
        return {
          ...r,
          items: itemsWithMeta,
          escalations: linkedEscalations,
          issueTitle: issue?.title ?? `Issue #${r.issueCode}`,
          issueStatus: issue?.status ?? 'assigned',
          issuePriority: issue?.priority ?? 'medium',
        };
      })
    );

    return {
      summary,
      requests: hydrated,
    };
  },
});

export const acknowledgeResourceReceipt = mutation({
  args: {
    userId: v.id('users'),
    requestId: v.id('resourceRequests'),
    receipts: v.array(
      v.object({
        itemId: v.string(),
        receivedQuantity: v.number(),
        discrepancyNotes: v.optional(v.string()),
      })
    ),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user, officer: fieldOfficer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const req = await ctx.db.get(args.requestId);
    if (!req || req.fieldOfficerId !== fieldOfficer._id) {
      throw new ConvexError('Resource request not found or unauthorized.');
    }

    const totalIssuedOnReq = (req.items ?? []).reduce((s: number, i: any) => s + (i.issuedQuantity ?? 0), 0);
    if (
      totalIssuedOnReq <= 0 ||
      !['partially_issued', 'issued', 'received', 'in_use'].includes(req.status)
    ) {
      throw new ConvexError(
        'Resources cannot be acknowledged until they are authorized and issued.'
      );
    }

    const receiptMap = new Map(args.receipts.map((r) => [r.itemId, r]));
    const now = Date.now();
    let acknowledgedAny = false;

    const updatedItems = await Promise.all(
      (req.items ?? []).map(async (item: any) => {
        const input = receiptMap.get(item.itemId);
        if (!input) return item;
        const nextReceived = Math.round(input.receivedQuantity);
        if (!Number.isFinite(nextReceived) || nextReceived < 0) {
          throw new ConvexError(`Invalid receipt quantity for ${item.resourceName}.`);
        }
        if (nextReceived > (item.issuedQuantity ?? 0)) {
          throw new ConvexError(
            `Cannot acknowledge ${nextReceived} for ${item.resourceName}: only ${item.issuedQuantity} issued.`
          );
        }
        if (nextReceived < (item.issuedQuantity ?? 0) && (!input.discrepancyNotes || input.discrepancyNotes.trim().length < 5)) {
          throw new ConvexError(
            `Explain discrepancy (min 5 chars) when received quantity differs from issued quantity for ${item.resourceName}.`
          );
        }
        if (nextReceived === (item.receivedQuantity ?? 0) && !input.discrepancyNotes) {
          return item;
        }
        acknowledgedAny = true;

        // Audit acknowledgement ONLY — NO inventory deduction!
        if (item.inventoryId) {
          const inv: any = await ctx.db.get(item.inventoryId as Id<'resourceInventory'>);
          if (inv) {
            await recordInventoryLedgerEntry(ctx, {
              idempotencyKey: `ack_${req._id}_${item.itemId}_${nextReceived}`,
              city: inv.city,
              department: inv.department,
              inventoryId: inv._id,
              catalogueId: inv.catalogueId,
              requestId: req._id,
              issueId: req.issueId,
              issueCode: req.issueCode,
              workCycle: req.workCycle,
              resourceName: inv.resourceName,
              resourceCode: inv.resourceCode,
              resourceType: inv.resourceType,
              unit: inv.unit,
              transactionType: 'acknowledgement',
              quantityMoved: nextReceived,
              quantityDeltaAvailable: 0,
              quantityDeltaReserved: 0,
              quantityDeltaIssued: 0,
              quantityDeltaConsumed: 0,
              quantityDeltaDamaged: 0,
              balanceAfterAvailable: inv.availableQuantity,
              balanceAfterReserved: inv.reservedQuantity,
              balanceAfterIssued: inv.issuedQuantity,
              reason: input.discrepancyNotes?.trim() || 'Field Officer acknowledged receipt',
              performedByUserId: user._id,
              performerRole: 'field_officer',
              performerName: fieldOfficer.fullName || user.fullName || 'Field Officer',
            });
          }
        }

        const stillIssuedMore = nextReceived < (item.issuedQuantity ?? 0);
        return {
          ...item,
          receivedQuantity: nextReceived,
          discrepancyNotes: input.discrepancyNotes?.trim() || item.discrepancyNotes,
          itemStatus: stillIssuedMore ? item.itemStatus : 'received',
        };
      })
    );

    if (!acknowledgedAny) {
      return { success: true, status: req.status, unchanged: true };
    }

    const nextStatus = deriveRequestStatusFromItems(req.status as ResourceRequestStatus, updatedItems);
    await ctx.db.patch(req._id, {
      status: nextStatus,
      acknowledgedByUserId: user._id,
      acknowledgedAt: now,
      items: updatedItems,
      history: [
        ...(req.history ?? []).slice(-49),
        {
          action: 'receipt_acknowledged',
          actorUserId: user._id,
          actorName: fieldOfficer.fullName || user.fullName || 'Field Officer',
          actorRole: 'field_officer',
          previousStatus: req.status,
          newStatus: nextStatus,
          note: args.notes?.trim() || 'Confirmed receipt of issued resources',
          timestamp: now,
        },
      ],
      updatedAt: now,
    });

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: 'field_officer',
      action: 'RESOURCE_RECEIPT_ACKNOWLEDGED',
      actionCategory: 'resources',
      affectedEntityType: 'resourceRequest',
      affectedEntityId: req._id,
      issueId: req.issueId,
      issueCode: req.issueCode,
      city: req.city,
      department: req.department,
      newValue: { status: nextStatus },
      reason: args.notes?.trim(),
      source: 'mobile',
    });

    return { success: true, status: nextStatus, unchanged: false };
  },
});

export const recordResourceConsumption = mutation({
  args: {
    userId: v.id('users'),
    requestId: v.id('resourceRequests'),
    itemId: v.string(),
    consumedDelta: v.number(),
    unusedQuantity: v.optional(v.number()),
    damagedDelta: v.optional(v.number()),
    submitUnusedForReturn: v.optional(v.boolean()),
    equipmentConditionAfterUse: v.optional(resourceConditionValidator),
    notes: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user, officer: fieldOfficer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const req = await ctx.db.get(args.requestId);
    if (!req || req.fieldOfficerId !== fieldOfficer._id) {
      throw new ConvexError('Resource request not found or unauthorized.');
    }
    const issue = await ctx.db.get(req.issueId);
    if (!issue) throw new ConvexError('Associated issue not found.');

    const consumedDelta = Math.round(args.consumedDelta);
    const damagedDelta = Math.round(args.damagedDelta ?? 0);
    if (!Number.isFinite(consumedDelta) || consumedDelta < 0 || !Number.isFinite(damagedDelta) || damagedDelta < 0) {
      throw new ConvexError('Consumption and damage quantities must be non-negative integers.');
    }

    // V2.1 Site Visit Policy: Recording on-site usage/consumption requires an eligible GPS check-in!
    const compliance = await evaluateIssueVisitCompliance(ctx, {
      issue,
      officerUserId: user._id,
      officerProfileId: fieldOfficer._id,
    });
    const hasEligibleActiveVisit =
      Boolean(compliance.hasActiveVisit) &&
      !compliance.hasPendingExceptionReview &&
      !compliance.hasRejectedExceptionReview &&
      !compliance.hasConflictingActiveVisit;

    if (consumedDelta > 0 && !hasEligibleActiveVisit) {
      throw new ConvexError(
        compliance.actions.uploadEvidence.message ||
          'Active eligible GPS site check-in is required at the issue location to record on-site resource consumption.'
      );
    }

    if (args.idempotencyKey) {
      const dup = await ctx.db
        .query('resourceTransactions')
        .withIndex('by_idempotency', (q: any) => q.eq('idempotencyKey', args.idempotencyKey))
        .first();
      if (dup) {
        return { duplicate: true, status: req.status };
      }
    }

    const idx = (req.items ?? []).findIndex((i: any) => i.itemId === args.itemId);
    if (idx === -1) throw new ConvexError('Request line item not found.');
    const item = req.items[idx];

    if ((item.receivedQuantity ?? 0) <= 0) {
      throw new ConvexError('Acknowledge receipt of resources before recording consumption.');
    }

    if (!isConsumableResourceType(item.resourceType) && consumedDelta > 0) {
      throw new ConvexError(
        `${item.resourceName} is non-consumable (${item.resourceType}); track condition/damage or submit return instead of consumable consumption.`
      );
    }

    const nextConsumed = (item.consumedQuantity ?? 0) + consumedDelta;
    const nextDamaged = (item.damagedQuantity ?? 0) + damagedDelta;
    const accountedBeforeUnused =
      nextConsumed + nextDamaged + (item.returnedQuantity ?? 0) + (item.pendingReturnQuantity ?? 0);

    if (accountedBeforeUnused > (item.receivedQuantity ?? 0)) {
      throw new ConvexError(
        `Accounted total (${accountedBeforeUnused}) cannot exceed received quantity (${item.receivedQuantity}) for ${item.resourceName}.`
      );
    }

    const remainingPossession = Math.max(0, (item.receivedQuantity ?? 0) - accountedBeforeUnused);
    const nextUnused =
      typeof args.unusedQuantity === 'number'
        ? Math.min(remainingPossession, Math.max(0, Math.round(args.unusedQuantity)))
        : remainingPossession;

    const returnSubmissionQty = args.submitUnusedForReturn ? nextUnused : 0;
    const nextPendingReturn = (item.pendingReturnQuantity ?? 0) + returnSubmissionQty;
    const finalUnused = args.submitUnusedForReturn ? 0 : nextUnused;

    if (damagedDelta > 0 && (!args.notes || args.notes.trim().length < RESOURCE_POLICY.MIN_DISCREPANCY_REASON_LENGTH)) {
      throw new ConvexError('Please provide an explanation (min 5 chars) when reporting damaged or lost items.');
    }

    const now = Date.now();
    if (item.inventoryId && (consumedDelta > 0 || damagedDelta > 0 || returnSubmissionQty > 0)) {
      const inv = await ctx.db.get(item.inventoryId);
      if (inv) {
        const invDeduction = Math.min(inv.issuedQuantity ?? 0, consumedDelta + damagedDelta);
        const bal = await applyInventoryBalances(
          ctx,
          inv,
          {
            totalStock: isConsumableResourceType(inv.resourceType)
              ? Math.max(0, inv.totalStock - consumedDelta - damagedDelta)
              : Math.max(0, inv.totalStock - damagedDelta),
            issuedQuantity: Math.max(0, inv.issuedQuantity - invDeduction),
            consumedQuantity: inv.consumedQuantity + consumedDelta,
            damagedQuantity: inv.damagedQuantity + damagedDelta,
          },
          user._id
        );

        if (consumedDelta > 0) {
          await recordInventoryLedgerEntry(ctx, {
            idempotencyKey: args.idempotencyKey
              ? `${args.idempotencyKey}_consume`
              : undefined,
            city: inv.city,
            department: inv.department,
            inventoryId: inv._id,
            catalogueId: inv.catalogueId,
            requestId: req._id,
            issueId: req.issueId,
            issueCode: req.issueCode,
            workCycle: req.workCycle,
            resourceName: inv.resourceName,
            resourceCode: inv.resourceCode,
            resourceType: inv.resourceType,
            unit: inv.unit,
            transactionType: 'consumption',
            quantityMoved: consumedDelta,
            quantityDeltaAvailable: 0,
            quantityDeltaReserved: 0,
            quantityDeltaIssued: -consumedDelta,
            quantityDeltaConsumed: consumedDelta,
            quantityDeltaDamaged: 0,
            balanceAfterAvailable: bal.availableQuantity,
            balanceAfterReserved: bal.reservedQuantity,
            balanceAfterIssued: bal.issuedQuantity,
            reason: args.notes?.trim() || 'On-site consumption recorded',
            performedByUserId: user._id,
            performerRole: 'field_officer',
            performerName: fieldOfficer.fullName || user.fullName || 'Field Officer',
          });
        }

        if (damagedDelta > 0) {
          await recordInventoryLedgerEntry(ctx, {
            idempotencyKey: args.idempotencyKey ? `${args.idempotencyKey}_dmg` : undefined,
            city: inv.city,
            department: inv.department,
            inventoryId: inv._id,
            catalogueId: inv.catalogueId,
            requestId: req._id,
            issueId: req.issueId,
            issueCode: req.issueCode,
            workCycle: req.workCycle,
            resourceName: inv.resourceName,
            resourceCode: inv.resourceCode,
            resourceType: inv.resourceType,
            unit: inv.unit,
            transactionType: 'damage_loss',
            quantityMoved: damagedDelta,
            quantityDeltaAvailable: 0,
            quantityDeltaReserved: 0,
            quantityDeltaIssued: -damagedDelta,
            quantityDeltaConsumed: 0,
            quantityDeltaDamaged: damagedDelta,
            balanceAfterAvailable: bal.availableQuantity,
            balanceAfterReserved: bal.reservedQuantity,
            balanceAfterIssued: bal.issuedQuantity,
            reason: args.notes?.trim() || 'Damaged/lost in field operations',
            performedByUserId: user._id,
            performerRole: 'field_officer',
            performerName: fieldOfficer.fullName || user.fullName || 'Field Officer',
          });
        }
      }
    }

    const updatedItem = {
      ...item,
      consumedQuantity: nextConsumed,
      damagedQuantity: nextDamaged,
      unusedQuantity: finalUnused,
      pendingReturnQuantity: nextPendingReturn,
      equipmentConditionAfterUse:
        args.equipmentConditionAfterUse ?? item.equipmentConditionAfterUse,
      usageNotes: args.notes?.trim() || item.usageNotes,
      itemStatus: 'in_use' as ResourceRequestStatus,
    };

    const nextItems = [...req.items];
    nextItems[idx] = updatedItem;
    const nextStatus = deriveRequestStatusFromItems(req.status as ResourceRequestStatus, nextItems);

    await ctx.db.patch(req._id, {
      status: nextStatus,
      items: nextItems,
      history: [
        ...(req.history ?? []).slice(-49),
        {
          action: returnSubmissionQty > 0 ? 'usage_and_return_submitted' : 'consumption_recorded',
          actorUserId: user._id,
          actorName: fieldOfficer.fullName || user.fullName || 'Field Officer',
          actorRole: 'field_officer',
          previousStatus: req.status,
          newStatus: nextStatus,
          note: `${item.resourceName}: +${consumedDelta} consumed${damagedDelta > 0 ? `, +${damagedDelta} damaged` : ''}${returnSubmissionQty > 0 ? `, ${returnSubmissionQty} submitted for return` : ''}`,
          timestamp: now,
        },
      ],
      updatedAt: now,
    });

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: 'field_officer',
      action: 'RESOURCE_CONSUMPTION_RECORDED',
      actionCategory: 'resources',
      affectedEntityType: 'resourceRequest',
      affectedEntityId: req._id,
      issueId: req.issueId,
      issueCode: req.issueCode,
      city: req.city,
      department: req.department,
      newValue: { itemId: item.itemId, consumedDelta, damagedDelta, returnSubmissionQty },
      reason: args.notes?.trim(),
      source: 'mobile',
    });

    return { duplicate: false, status: nextStatus, item: updatedItem };
  },
});

export const requestResourceReturn = mutation({
  args: {
    userId: v.id('users'),
    requestId: v.id('resourceRequests'),
    itemId: v.string(),
    returnQuantity: v.number(),
    condition: v.optional(resourceConditionValidator),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user, officer: fieldOfficer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const req = await ctx.db.get(args.requestId);
    if (!req || req.fieldOfficerId !== fieldOfficer._id) {
      throw new ConvexError('Resource request not found or unauthorized.');
    }

    const idx = (req.items ?? []).findIndex((i: any) => i.itemId === args.itemId);
    if (idx === -1) throw new ConvexError('Request line item not found.');
    const item = req.items[idx];

    const retQty = Math.round(args.returnQuantity);
    if (!Number.isFinite(retQty) || retQty <= 0) {
      throw new ConvexError('Return quantity must be greater than zero.');
    }

    const returnable = Math.max(
      0,
      (item.receivedQuantity ?? 0) -
        (item.consumedQuantity ?? 0) -
        (item.damagedQuantity ?? 0) -
        (item.returnedQuantity ?? 0) -
        (item.pendingReturnQuantity ?? 0)
    );
    if (retQty > returnable) {
      throw new ConvexError(
        `Cannot submit return for ${retQty}: only ${returnable} ${getUnitLabel(item.unit)} unconsumed & unreturned.`
      );
    }

    const now = Date.now();
    const nextItems = [...req.items];
    nextItems[idx] = {
      ...item,
      pendingReturnQuantity: (item.pendingReturnQuantity ?? 0) + retQty,
      unusedQuantity: Math.max(0, returnable - retQty),
      equipmentConditionAfterUse: args.condition ?? item.equipmentConditionAfterUse,
      usageNotes: args.notes?.trim() || item.usageNotes,
      itemStatus: 'in_use' as const,
    };

    const allocs = await ctx.db
      .query('resourceAllocations')
      .withIndex('by_request', (q: any) => q.eq('requestId', req._id))
      .collect();
    for (const alloc of allocs) {
      if (alloc.requestItemId === item.itemId && !['returned', 'cancelled', 'damaged', 'lost'].includes(alloc.allocationStatus)) {
        await ctx.db.patch(alloc._id, {
          allocationStatus: 'return_pending',
          conditionOnReturn: args.condition ?? alloc.conditionOnReturn,
          notes: args.notes?.trim() || alloc.notes,
          updatedAt: now,
        });
      }
    }

    await ctx.db.patch(req._id, {
      status: deriveRequestStatusFromItems(req.status as ResourceRequestStatus, nextItems),
      items: nextItems,
      history: [
        ...(req.history ?? []).slice(-49),
        {
          action: 'return_submitted',
          actorUserId: user._id,
          actorName: fieldOfficer.fullName || user.fullName || 'Field Officer',
          actorRole: 'field_officer',
          note: `Submitted ${retQty} ${getUnitLabel(item.unit)} of ${item.resourceName} for return confirmation`,
          timestamp: now,
        },
      ],
      updatedAt: now,
    });

    if (req.unitOfficerUserId) {
      await sendResourceNotification(ctx, {
        userId: String(req.unitOfficerUserId),
        issueId: req.issueId,
        resourceRequestId: req._id,
        title: 'Resource Return Pending Confirmation',
        message: `${fieldOfficer.fullName} submitted ${retQty} ${getUnitLabel(item.unit)} of ${item.resourceName} (#${req.requestCode}) for return.`,
        type: 'resource_return_overdue',
        dedupeKey: `ret_sub_${req._id}_${item.itemId}_${nextItems[idx].pendingReturnQuantity}`,
      });
    }

    return { success: true, pendingReturnQuantity: nextItems[idx].pendingReturnQuantity };
  },
});

// ============================================================================
// UNIT OFFICER SUPERVISION, REVIEW, RESERVATION, ISSUANCE & RETURN CONFIRMATION
// ============================================================================

export const getUnitOfficerResourceRequests = query({
  args: {
    userId: v.id('users'),
    status: v.optional(v.string()),
    urgentOnly: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { officer: unitOfficer } = await resolveApprovedUnitOfficer(ctx, args.userId);
    const cityRequests = await ctx.db
      .query('resourceRequests')
      .withIndex('by_city', (q: any) => q.eq('city', unitOfficer.city))
      .collect();

    const scoped: any[] = [];
    for (const req of cityRequests) {
      const issue = await ctx.db.get(req.issueId);
      if (!issue || !isUnitOfficerInJurisdiction(unitOfficer, issue)) continue;
      if (req.status === 'draft') continue;
      scoped.push({ req, issue });
    }

    scoped.sort((a, b) => {
      if (a.req.urgency !== b.req.urgency) {
        return a.req.urgency === 'urgent' ? -1 : 1;
      }
      return (b.req.updatedAt ?? 0) - (a.req.updatedAt ?? 0);
    });

    const cityEscalations = await ctx.db
      .query('resourceShortageEscalations')
      .withIndex('by_city_status', (q: any) => q.eq('city', unitOfficer.city))
      .collect();

    const summary = {
      pendingCount: scoped.filter(
        (s) =>
          s.req.status === 'pending_approval' ||
          s.req.status === 'partially_approved' ||
          (s.req.items ?? []).some((i: any) => (i.awaitingQuantity ?? 0) > 0)
      ).length,
      urgentCount: scoped.filter(
        (s) => s.req.urgency === 'urgent' && !['completed', 'cancelled', 'rejected'].includes(s.req.status)
      ).length,
      approvedCount: scoped.filter((s) =>
        ['approved', 'partially_approved', 'partially_issued'].includes(s.req.status)
      ).length,
      awaitingAvailabilityCount: scoped.filter(
        (s) =>
          s.req.status === 'awaiting_availability' ||
          s.req.hasShortageEscalation ||
          (s.req.items ?? []).some((i: any) => (i.awaitingQuantity ?? 0) > 0)
      ).length,
      awaitingAckCount: scoped.filter(
        (s) => s.req.status === 'issued' || s.req.status === 'partially_issued'
      ).length,
      outstandingReturnsCount: scoped.filter((s) =>
        (s.req.items ?? []).some(
          (i: any) =>
            (i.pendingReturnQuantity ?? 0) > 0 ||
            (i.returnRequired &&
              (i.issuedQuantity ?? 0) > (i.returnedQuantity ?? 0) + (i.damagedQuantity ?? 0))
        )
      ).length,
      completedCount: scoped.filter((s) => s.req.status === 'completed').length,
    };

    const hydrated = await Promise.all(
      scoped
        .filter((s) => (args.status ? s.req.status === args.status : true))
        .filter((s) => (args.urgentOnly ? s.req.urgency === 'urgent' : true))
        .map(async ({ req, issue }) => {
          const fo: any = await ctx.db.get(req.fieldOfficerId as Id<'fieldOfficers'>);
          const linkedEscalations = cityEscalations
            .filter((e: any) => String(e.requestId ?? '') === String(req._id))
            .map((e: any) => ({
              ...e,
              normalizedStatus: normalizeShortageEscalationStatus(e.status),
              statusLabel: getShortageEscalationStatusLabel(e.status),
            }));
          const itemsWithStock = await Promise.all(
            (req.items ?? []).map(async (item: any) => {
              const effectiveInvId = item.inventoryId ?? item.alternativeInventoryId;
              const inv: any = effectiveInvId
                ? await ctx.db.get(effectiveInvId as Id<'resourceInventory'>)
                : null;
              return {
                ...item,
                quantities: computeLineItemQuantities(item),
                liveAvailableQuantity: inv?.availableQuantity ?? null,
                liveAvailabilityStatus: inv?.availabilityStatus ?? null,
                storageLocation: inv?.storageLocation ?? null,
              };
            })
          );
          return {
            ...req,
            items: itemsWithStock,
            escalations: linkedEscalations,
            fieldOfficerName: fo?.fullName ?? 'Field Officer',
            fieldOfficerPhone: fo?.phone ?? null,
            issueTitle: issue.title,
            issuePriority: issue.priority,
            issueStatus: issue.status,
            issueSlaDeadline: issue.slaDeadline ?? null,
            issueSlaBreached: Boolean(issue.slaBreached),
          };
        })
    );

    return {
      summary,
      requests: hydrated,
    };
  },
});

export const getUnitOfficerResourceDashboard = query({
  args: {
    userId: v.id('users'),
  },
  handler: async (ctx, args) => {
    const { officer: unitOfficer } = await resolveApprovedUnitOfficer(ctx, args.userId);
    const [cityInventory, cityEscalations, cityAllocations] = await Promise.all([
      ctx.db
        .query('resourceInventory')
        .withIndex('by_city', (q: any) => q.eq('city', unitOfficer.city))
        .collect(),
      ctx.db
        .query('resourceShortageEscalations')
        .withIndex('by_city_status', (q: any) => q.eq('city', unitOfficer.city))
        .collect(),
      ctx.db
        .query('resourceAllocations')
        .withIndex('by_city_status', (q: any) => q.eq('city', unitOfficer.city))
        .collect(),
    ]);

    const deptKey = String(unitOfficer.department ?? '').trim().toLowerCase();
    const activeInventory = cityInventory.filter((i: any) => !i.isArchived);
    const deptInventory = activeInventory.filter(
      (i: any) => !deptKey || i.department.toLowerCase().includes(deptKey) || i.resourceCategory.includes(deptKey)
    );

    const openEscalations = cityEscalations
      .filter((e: any) => isActiveShortageEscalationStatus(e.status))
      .map((e: any) => ({
        ...e,
        normalizedStatus: normalizeShortageEscalationStatus(e.status),
        statusLabel: getShortageEscalationStatusLabel(e.status),
      }));
    const activeAllocations = cityAllocations.filter((a: any) =>
      ['reserved', 'issued', 'in_use', 'return_pending'].includes(a.allocationStatus)
    );

    return {
      inventorySummary: {
        totalItems: activeInventory.length,
        departmentItems: deptInventory.length,
        lowStockItems: activeInventory.filter((i: any) => i.availabilityStatus === 'low_stock').length,
        outOfStockItems: activeInventory.filter(
          (i: any) => i.availabilityStatus === 'out_of_stock' || i.availabilityStatus === 'unavailable'
        ).length,
      },
      inventoryPreview: (deptInventory.length > 0 ? deptInventory : activeInventory).slice(0, 30),
      openEscalations,
      activeAllocations: activeAllocations.slice(0, 30),
    };
  },
});

export const reviewResourceRequest = mutation({
  args: {
    userId: v.id('users'),
    requestId: v.id('resourceRequests'),
    decision: v.union(
      v.literal('approve_all'),
      v.literal('partial_approve'),
      v.literal('approve_remaining'),
      v.literal('reject'),
      v.literal('request_clarification'),
      v.literal('suggest_alternative')
    ),
    itemDecisions: v.optional(
      v.array(
        v.object({
          itemId: v.string(),
          approvedQuantity: v.number(),
          awaitingQuantity: v.optional(v.number()),
          linkInventoryId: v.optional(v.id('resourceInventory')),
          alternativeInventoryId: v.optional(v.id('resourceInventory')),
          decisionReason: v.optional(v.string()),
        })
      )
    ),
    notes: v.optional(v.string()),
    reason: v.optional(v.string()),
    expectedVersion: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { user, officer: unitOfficer } = await resolveApprovedUnitOfficer(ctx, args.userId);
    const req = await ctx.db.get(args.requestId);
    if (!req) throw new ConvexError('Resource request not found.');
    const issue = await ctx.db.get(req.issueId);
    if (!issue || !isUnitOfficerInJurisdiction(unitOfficer, issue)) {
      throw new ConvexError('Unauthorized: resource request belongs to another jurisdiction.');
    }

    if (
      typeof args.expectedVersion === 'number' &&
      (req.version ?? 1) !== args.expectedVersion
    ) {
      return {
        success: false,
        noOp: true,
        code: 'STALE_REQUEST',
        status: req.status,
        message: 'Your request has changed. Please refresh and try again.',
      };
    }

    const hasRemainingUnapproved = (req.items ?? []).some(
      (i: any) => computeLineItemQuantities(i).remainingUnapprovedQuantity > 0
    );
    if (
      ['cancelled', 'rejected', 'completed'].includes(req.status) ||
      (req.status === 'issued' && !hasRemainingUnapproved)
    ) {
      throw new ConvexError(`Cannot review request in "${getResourceRequestStatusLabel(req.status)}" status.`);
    }

    const now = Date.now();
    const uoName = unitOfficer.fullName || user.fullName || 'Unit Officer';

    if (args.decision === 'request_clarification') {
      const prompt = (args.notes || args.reason || '').trim();
      if (prompt.length < 5) {
        throw new ConvexError('Clarification request message must be at least 5 characters.');
      }
      await ctx.db.patch(req._id, {
        clarificationPrompt: prompt,
        unitOfficerId: unitOfficer._id,
        unitOfficerUserId: user._id,
        history: [
          ...(req.history ?? []).slice(-49),
          {
            action: 'clarification_requested',
            actorUserId: user._id,
            actorName: uoName,
            actorRole: 'unit_officer',
            note: prompt,
            timestamp: now,
          },
        ],
        updatedAt: now,
      });

      await sendResourceNotification(ctx, {
        userId: String(req.fieldOfficerUserId),
        issueId: req.issueId,
        resourceRequestId: req._id,
        title: 'Resource Clarification Requested',
        message: `${uoName} requested clarification on #${req.requestCode}: ${prompt}`,
        type: 'resource_clarification_requested',
        dedupeKey: `clarif_${req._id}_${now}`,
      });

      return { success: true, status: req.status };
    }

    if (args.decision === 'reject') {
      const reason = (args.reason || args.notes || '').trim();
      if (reason.length < RESOURCE_POLICY.MIN_REJECTION_REASON_LENGTH) {
        throw new ConvexError('Rejection reason is mandatory (at least 5 characters).');
      }

      // Release any reserved items if previously partially approved+reserved
      const rejectedItems = await Promise.all(
        (req.items ?? []).map(async (item: any) => {
          const resQty = Math.max(0, item.reservedQuantity ?? 0);
          if (resQty > 0 && item.inventoryId) {
            const inv: any = await ctx.db.get(item.inventoryId as Id<'resourceInventory'>);
            if (inv) {
              const rel = Math.min(resQty, inv.reservedQuantity ?? 0);
              if (rel > 0) {
                const bal = await applyInventoryBalances(
                  ctx,
                  inv,
                  {
                    availableQuantity: inv.availableQuantity + rel,
                    reservedQuantity: inv.reservedQuantity - rel,
                  },
                  user._id
                );
                await recordInventoryLedgerEntry(ctx, {
                  idempotencyKey: `rej_rel_${req._id}_${item.itemId}`,
                  city: inv.city,
                  department: inv.department,
                  inventoryId: inv._id,
                  catalogueId: inv.catalogueId,
                  requestId: req._id,
                  issueId: req.issueId,
                  issueCode: req.issueCode,
                  workCycle: req.workCycle,
                  resourceName: inv.resourceName,
                  resourceCode: inv.resourceCode,
                  resourceType: inv.resourceType,
                  unit: inv.unit,
                  transactionType: 'reservation_release',
                  quantityMoved: rel,
                  quantityDeltaAvailable: rel,
                  quantityDeltaReserved: -rel,
                  quantityDeltaIssued: 0,
                  quantityDeltaConsumed: 0,
                  quantityDeltaDamaged: 0,
                  balanceAfterAvailable: bal.availableQuantity,
                  balanceAfterReserved: bal.reservedQuantity,
                  balanceAfterIssued: bal.issuedQuantity,
                  reason: `Request rejected: ${reason}`,
                  performedByUserId: user._id,
                  performerRole: 'unit_officer',
                  performerName: uoName,
                });
              }
            }
          }
          return {
            ...item,
            approvedQuantity: 0,
            reservedQuantity: 0,
            awaitingQuantity: 0,
            itemStatus: 'rejected' as const,
            decisionReason: reason,
          };
        })
      );

      await ctx.db.patch(req._id, {
        status: 'rejected',
        version: (req.version ?? 1) + 1,
        rejectionReason: reason,
        unitOfficerId: unitOfficer._id,
        unitOfficerUserId: user._id,
        items: rejectedItems,
        history: [
          ...(req.history ?? []).slice(-49),
          {
            action: 'request_rejected',
            actorUserId: user._id,
            actorName: uoName,
            actorRole: 'unit_officer',
            previousStatus: req.status,
            newStatus: 'rejected',
            note: reason,
            timestamp: now,
          },
        ],
        updatedAt: now,
      });

      await sendResourceNotification(ctx, {
        userId: String(req.fieldOfficerUserId),
        issueId: req.issueId,
        resourceRequestId: req._id,
        title: 'Resource Request Rejected',
        message: `${uoName} rejected #${req.requestCode} for #${req.issueCode}: ${reason}`,
        type: 'resource_request_rejected',
        dedupeKey: `req_rejected_${req._id}`,
      });

      await createAuditLog(ctx, {
        performedByUserId: user._id,
        performerRole: 'unit_officer',
        action: 'RESOURCE_REQUEST_REJECTED',
        actionCategory: 'resources',
        affectedEntityType: 'resourceRequest',
        affectedEntityId: req._id,
        issueId: req.issueId,
        issueCode: req.issueCode,
        city: req.city,
        department: req.department,
        reason,
        source: 'mobile',
      });

      return { success: true, status: 'rejected' };
    }

    // approve_all, partial_approve, approve_remaining, suggest_alternative
    const itemDecMap = new Map((args.itemDecisions ?? []).map((d) => [d.itemId, d]));
    let anyReducedOrAwaiting = false;
    let isCumulativeIncrement = false;

    const nextItems = await Promise.all(
      (req.items ?? []).map(async (item: any) => {
        const d = itemDecMap.get(item.itemId);
        let linkedInv: any = item.inventoryId
          ? await ctx.db.get(item.inventoryId as Id<'resourceInventory'>)
          : null;

        if (d?.linkInventoryId) {
          const candidateInv = await ctx.db.get(d.linkInventoryId);
          if (!candidateInv || normalizeCityKey(candidateInv.city) !== normalizeCityKey(req.city)) {
            throw new ConvexError('Linked inventory item is invalid or outside your city.');
          }
          linkedInv = candidateInv;
        }

        let altInv: any = null;
        if (d?.alternativeInventoryId) {
          altInv = await ctx.db.get(d.alternativeInventoryId);
          if (!altInv || normalizeCityKey(altInv.city) !== normalizeCityKey(req.city)) {
            throw new ConvexError('Alternative inventory item must belong to the same city.');
          }
          if (!linkedInv) {
            linkedInv = altInv;
          }
        }

        const prevApproved = Math.max(0, item.approvedQuantity ?? 0);
        const committedMin = Math.max(0, (item.issuedQuantity ?? 0) + (item.reservedQuantity ?? 0));
        const rawTargetQty =
          args.decision === 'approve_all' || args.decision === 'approve_remaining'
            ? d?.approvedQuantity ?? item.requestedQuantity
            : d?.approvedQuantity ?? Math.max(prevApproved, item.requestedQuantity);

        if (rawTargetQty === 0 && (typeof d?.awaitingQuantity !== 'number' || d.awaitingQuantity === 0)) {
          if (committedMin > 0) {
            throw new ConvexError(
              `Cannot reduce approved quantity for ${item.resourceName} below ${committedMin} already reserved/issued.`
            );
          }
        }

        const approvedQty =
          rawTargetQty === 0
            ? 0
            : (() => {
                const check = validatePositiveUnitQuantity(
                  rawTargetQty,
                  item.unit,
                  `Approved quantity for ${item.resourceName}`
                );
                if (!check.valid) {
                  throw new ConvexError(check.error || `Invalid approved quantity for ${item.resourceName}.`);
                }
                return check.normalized;
              })();

        if (approvedQty < 0 || approvedQty > item.requestedQuantity) {
          throw new ConvexError(
            `Approved quantity for ${item.resourceName} must be between 0 and ${item.requestedQuantity}.`
          );
        }
        if (approvedQty < committedMin) {
          throw new ConvexError(
            `Cannot reduce approved quantity for ${item.resourceName} (${approvedQty}) below already reserved/issued quantity (${committedMin}).`
          );
        }

        const awaitingQty =
          typeof d?.awaitingQuantity === 'number'
            ? Math.max(0, Math.round(d.awaitingQuantity))
            : Math.max(0, item.requestedQuantity - approvedQty);

        if (awaitingQty + approvedQty > item.requestedQuantity) {
          throw new ConvexError(
            `Approved (${approvedQty}) + awaiting (${awaitingQty}) cannot exceed original requested quantity (${item.requestedQuantity}) for ${item.resourceName}.`
          );
        }

        if (approvedQty < item.requestedQuantity) {
          const decReason = (d?.decisionReason || args.reason || args.notes || '').trim();
          if (decReason.length < RESOURCE_POLICY.MIN_REJECTION_REASON_LENGTH) {
            throw new ConvexError(
              `A reason (min 5 chars) is required when partially approving ${item.resourceName}.`
            );
          }
          anyReducedOrAwaiting = true;
        }

        const deltaApproved = approvedQty - prevApproved;
        if (prevApproved > 0 && deltaApproved > 0) {
          isCumulativeIncrement = true;
        }

        const existingRounds = Array.isArray(item.approvalRounds) ? item.approvalRounds : [];
        const nextRounds =
          deltaApproved > 0
            ? [
                ...existingRounds,
                {
                  round: existingRounds.length + 1,
                  deltaApproved,
                  cumulativeApproved: approvedQty,
                  reason:
                    d?.decisionReason?.trim() ||
                    args.reason?.trim() ||
                    args.notes?.trim() ||
                    'Approved by Unit Officer',
                  actorUserId: user._id,
                  actorName: uoName,
                  approvedAt: now,
                },
              ]
            : existingRounds;

        const nextItemStatus: ResourceRequestStatus =
          approvedQty === 0 && awaitingQty > 0
            ? 'awaiting_availability'
            : approvedQty === 0
              ? 'rejected'
              : (item.issuedQuantity ?? 0) > 0 &&
                  ((item.issuedQuantity ?? 0) < approvedQty || awaitingQty > 0)
                ? 'partially_issued'
                : (item.issuedQuantity ?? 0) >= approvedQty && awaitingQty === 0 && approvedQty > 0
                  ? 'issued'
                  : awaitingQty > 0
                    ? 'partially_approved'
                    : 'approved';

        const nextSourceType =
          altInv
            ? ('alternative_linked' as const)
            : linkedInv
              ? ('catalogue_linked' as const)
              : item.externalSourcingStatus === 'confirmed'
                ? ('externally_sourced' as const)
                : ('custom_awaiting_sourcing' as const);

        return {
          ...item,
          inventoryId: linkedInv?._id ?? item.inventoryId,
          catalogueId: linkedInv?.catalogueId ?? item.catalogueId,
          resourceCode: linkedInv?.resourceCode ?? item.resourceCode,
          sourceType: nextSourceType,
          externalSourcingStatus:
            nextSourceType === 'catalogue_linked' || nextSourceType === 'alternative_linked'
              ? ('not_applicable' as const)
              : item.externalSourcingStatus ?? ('awaiting_sourcing' as const),
          customReviewStatus: item.isCustomRequest
            ? linkedInv || item.externalSourcingStatus === 'confirmed'
              ? ('linked' as const)
              : item.customReviewStatus
            : undefined,
          originalRequestedResourceName:
            item.originalRequestedResourceName ?? item.resourceName,
          alternativeInventoryId: altInv?._id ?? item.alternativeInventoryId,
          alternativeResourceName: altInv?.resourceName ?? item.alternativeResourceName,
          alternativeProposalStatus: altInv
            ? ('accepted' as const)
            : item.alternativeProposalStatus,
          approvedQuantity: approvedQty,
          awaitingQuantity: awaitingQty,
          itemStatus: nextItemStatus,
          approvalRounds: nextRounds,
          decisionReason: d?.decisionReason?.trim() || args.reason?.trim() || item.decisionReason,
        };
      })
    );

    const nextStatus = deriveRequestStatusFromItems(req.status as ResourceRequestStatus, nextItems);

    await ctx.db.patch(req._id, {
      status: nextStatus,
      version: (req.version ?? 1) + 1,
      unitOfficerId: unitOfficer._id,
      unitOfficerUserId: user._id,
      approvalNotes: args.notes?.trim() || req.approvalNotes,
      approvedAt: req.approvedAt ?? now,
      items: nextItems,
      history: [
        ...(req.history ?? []).slice(-49),
        {
          action:
            args.decision === 'suggest_alternative'
              ? 'alternative_suggested'
              : isCumulativeIncrement
                ? 'remaining_quantity_approved'
                : anyReducedOrAwaiting
                  ? 'partially_approved'
                  : 'approved',
          actorUserId: user._id,
          actorName: uoName,
          actorRole: 'unit_officer',
          previousStatus: req.status,
          newStatus: nextStatus,
          note:
            args.notes?.trim() ||
            args.reason?.trim() ||
            getResourceRequestStatusLabel(nextStatus),
          timestamp: now,
        },
      ],
      updatedAt: now,
    });

    await sendResourceNotification(ctx, {
      userId: String(req.fieldOfficerUserId),
      issueId: req.issueId,
      resourceRequestId: req._id,
      title: isCumulativeIncrement
        ? 'Remaining Resource Quantities Approved'
        : nextStatus === 'partially_approved' || nextStatus === 'awaiting_availability'
          ? 'Resource Request Partially Approved'
          : 'Resource Request Approved',
      message: `${uoName} reviewed #${req.requestCode} (${getResourceRequestStatusLabel(nextStatus)}).`,
      type: isCumulativeIncrement
        ? 'remaining_qty_approved'
        : nextStatus === 'partially_approved'
          ? 'resource_request_partially_approved'
          : 'resource_request_approved',
      dedupeKey: `reviewed_${req._id}_${nextStatus}_${nextItems.map((i: any) => i.approvedQuantity).join('_')}`,
    });

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: 'unit_officer',
      action: isCumulativeIncrement
        ? 'RESOURCE_REMAINING_APPROVED'
        : nextStatus === 'partially_approved'
          ? 'RESOURCE_REQUEST_PARTIALLY_APPROVED'
          : 'RESOURCE_REQUEST_APPROVED',
      actionCategory: 'resources',
      affectedEntityType: 'resourceRequest',
      affectedEntityId: req._id,
      issueId: req.issueId,
      issueCode: req.issueCode,
      city: req.city,
      department: req.department,
      newValue: { status: nextStatus, version: (req.version ?? 1) + 1 },
      reason: args.reason?.trim() || args.notes?.trim(),
      source: 'mobile',
    });

    return { success: true, status: nextStatus, version: (req.version ?? 1) + 1 };
  },
});

export const confirmResourceItemSourcing = mutation({
  args: {
    userId: v.id('users'),
    requestId: v.id('resourceRequests'),
    itemId: v.string(),
    sourcingAction: v.union(
      v.literal('confirm_external'),
      v.literal('link_catalogue'),
      v.literal('link_alternative'),
      v.literal('reject_sourcing')
    ),
    inventoryId: v.optional(v.id('resourceInventory')),
    confirmedQuantity: v.optional(v.number()),
    externalVendorOrSource: v.optional(v.string()),
    notes: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await resolveAuthenticatedUser(ctx, args.userId);
    const req = await ctx.db.get(args.requestId);
    if (!req) throw new ConvexError('Resource request not found.');

    let actorName = user.fullName || user.name || 'Officer';
    if (user.role === 'unit_officer') {
      const { officer } = await resolveApprovedUnitOfficer(ctx, args.userId);
      const issue = await ctx.db.get(req.issueId);
      if (!issue || !isUnitOfficerInJurisdiction(officer, issue)) {
        throw new ConvexError('Unauthorized: resource request outside jurisdiction.');
      }
      actorName = officer.fullName;
    } else if (user.role === 'city_admin') {
      const { profile: cityAdmin } = await resolveAuthenticatedCityAdmin(ctx, args.userId);
      if (normalizeCityKey(cityAdmin.city) !== normalizeCityKey(req.city)) {
        throw new ConvexError('Unauthorized: request belongs to another city.');
      }
      actorName = cityAdmin.fullName;
    } else {
      throw new ConvexError('Only Unit Officers or City Admins can confirm resource sourcing.');
    }

    const notes = args.notes.trim();
    if (notes.length < 5) {
      throw new ConvexError('Provide sourcing confirmation operational notes (min 5 characters).');
    }

    const idx = (req.items ?? []).findIndex((i: any) => i.itemId === args.itemId);
    if (idx === -1) throw new ConvexError('Request line item not found.');
    const item = req.items[idx];
    const now = Date.now();
    let updatedItem = { ...item };

    if (args.sourcingAction === 'confirm_external') {
      const source = (args.externalVendorOrSource ?? '').trim();
      if (source.length < 2) {
        throw new ConvexError('Enter external supplier / hiring / contract source name.');
      }
      const qtyCheck = validatePositiveUnitQuantity(
        args.confirmedQuantity ?? item.requestedQuantity,
        item.unit,
        'Confirmed external quantity'
      );
      if (!qtyCheck.valid || qtyCheck.normalized > item.requestedQuantity) {
        throw new ConvexError(
          qtyCheck.error ||
            `Confirmed quantity must be between 1 and ${item.requestedQuantity}.`
        );
      }
      updatedItem = {
        ...updatedItem,
        sourceType: 'externally_sourced' as const,
        externalSourcingStatus: 'confirmed' as const,
        confirmedExternalQuantity: qtyCheck.normalized,
        externalVendorOrSource: source,
        externalSourcingNotes: notes,
        sourcingConfirmedByUserId: user._id,
        sourcingConfirmedByName: actorName,
        sourcingConfirmedAt: now,
        customReviewStatus: 'linked' as const,
      };
    } else if (args.sourcingAction === 'link_catalogue' || args.sourcingAction === 'link_alternative') {
      if (!args.inventoryId) {
        throw new ConvexError('Select a municipal inventory item to link.');
      }
      const inv: any = await ctx.db.get(args.inventoryId);
      if (!inv || inv.isArchived || normalizeCityKey(inv.city) !== normalizeCityKey(req.city)) {
        throw new ConvexError('Selected municipal inventory item is unavailable or belongs to another city.');
      }
      const isAlt = args.sourcingAction === 'link_alternative';
      updatedItem = {
        ...updatedItem,
        originalRequestedResourceName:
          updatedItem.originalRequestedResourceName ?? updatedItem.resourceName,
        inventoryId: inv._id,
        catalogueId: inv.catalogueId ?? updatedItem.catalogueId,
        resourceCode: inv.resourceCode,
        alternativeInventoryId: isAlt ? inv._id : updatedItem.alternativeInventoryId,
        alternativeResourceName: isAlt ? inv.resourceName : updatedItem.alternativeResourceName,
        alternativeProposalStatus: isAlt ? ('accepted' as const) : updatedItem.alternativeProposalStatus,
        sourceType: isAlt ? ('alternative_linked' as const) : ('catalogue_linked' as const),
        externalSourcingStatus: 'not_applicable' as const,
        sourcingConfirmedByUserId: user._id,
        sourcingConfirmedByName: actorName,
        sourcingConfirmedAt: now,
        customReviewStatus: 'linked' as const,
      };
    } else {
      updatedItem = {
        ...updatedItem,
        externalSourcingStatus: 'rejected' as const,
        externalSourcingNotes: notes,
        sourcingConfirmedByUserId: user._id,
        sourcingConfirmedByName: actorName,
        sourcingConfirmedAt: now,
      };
    }

    const nextItems = [...req.items];
    nextItems[idx] = updatedItem;

    await ctx.db.patch(req._id, {
      version: (req.version ?? 1) + 1,
      items: nextItems,
      history: [
        ...(req.history ?? []).slice(-49),
        {
          action: `sourcing_${args.sourcingAction}`,
          actorUserId: user._id,
          actorName,
          actorRole: user.role,
          note: `${item.resourceName}: ${notes}`,
          timestamp: now,
        },
      ],
      updatedAt: now,
    });

    await sendResourceNotification(ctx, {
      userId: String(req.fieldOfficerUserId),
      issueId: req.issueId,
      resourceRequestId: req._id,
      title: 'Resource Sourcing Updated',
      message: `${actorName} updated sourcing for ${item.resourceName} (#${req.requestCode}): ${notes}`,
      type: 'external_sourcing_confirmed',
      dedupeKey: `src_${req._id}_${item.itemId}_${now}`,
    });

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: user.role,
      action: 'RESOURCE_SOURCING_UPDATED',
      actionCategory: 'resources',
      affectedEntityType: 'resourceRequest',
      affectedEntityId: req._id,
      issueId: req.issueId,
      issueCode: req.issueCode,
      city: req.city,
      department: req.department,
      newValue: { itemId: item.itemId, action: args.sourcingAction },
      reason: notes,
      source: user.role === 'city_admin' ? 'web' : 'mobile',
    });

    return { success: true, item: updatedItem };
  },
});

export const reserveResources = mutation({
  args: {
    userId: v.id('users'),
    requestId: v.id('resourceRequests'),
    itemReservations: v.optional(
      v.array(
        v.object({
          itemId: v.string(),
          quantity: v.number(),
        })
      )
    ),
    collectionLocation: v.optional(v.string()),
    expectedVersion: v.optional(v.number()),
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user, officer: unitOfficer } = await resolveApprovedUnitOfficer(ctx, args.userId);
    const req = await ctx.db.get(args.requestId);
    if (!req) throw new ConvexError('Resource request not found.');
    const issue = await ctx.db.get(req.issueId);
    if (!issue || !isUnitOfficerInJurisdiction(unitOfficer, issue)) {
      throw new ConvexError('Unauthorized: resource request is outside your jurisdiction.');
    }
    if (
      typeof args.expectedVersion === 'number' &&
      (req.version ?? 1) !== args.expectedVersion
    ) {
      return {
        success: false,
        noOp: true,
        duplicate: false,
        code: 'STALE_REQUEST',
        status: req.status,
        reservedTotal: 0,
        message: 'Your request has changed. Please refresh and try again.',
      };
    }
    if (['draft', 'pending_approval', 'rejected', 'cancelled', 'completed'].includes(req.status)) {
      throw new ConvexError(`Approve the request before reserving resources (status: ${req.status}).`);
    }

    if (args.idempotencyKey) {
      const dup = await ctx.db
        .query('resourceTransactions')
        .withIndex('by_idempotency', (q: any) => q.eq('idempotencyKey', args.idempotencyKey))
        .first();
      if (dup) {
        return { success: true, noOp: false, duplicate: true, status: req.status, reservedTotal: 0 };
      }
    }

    const totalUnreservedEligible = (req.items ?? []).reduce(
      (s: number, it: any) => s + computeLineItemQuantities(it).unreservedApprovedQuantity,
      0
    );
    if (totalUnreservedEligible === 0) {
      return {
        success: false,
        noOp: true,
        duplicate: false,
        code: 'ALL_RESERVED',
        status: req.status,
        reservedTotal: 0,
        message: 'All approved resources have already been reserved.',
      };
    }

    const reqMap = new Map((args.itemReservations ?? []).map((r) => [r.itemId, r.quantity]));
    const now = Date.now();
    const uoName = unitOfficer.fullName || user.fullName || 'Unit Officer';
    let reservedTotal = 0;

    const updatedItems = await Promise.all(
      (req.items ?? []).map(async (item: any) => {
        const q = computeLineItemQuantities(item);
        const unreservedApproved = q.unreservedApprovedQuantity;
        if (unreservedApproved <= 0) return item;

        const requestedToReserve = args.itemReservations
          ? Math.round(reqMap.get(item.itemId) ?? 0)
          : unreservedApproved;
        if (requestedToReserve <= 0) return item;
        if (requestedToReserve > unreservedApproved) {
          throw new ConvexError(
            `Cannot reserve ${requestedToReserve} for ${item.resourceName}: only ${unreservedApproved} approved unreserved remaining.`
          );
        }

        const effectiveInvId = (item.inventoryId ?? item.alternativeInventoryId) as
          | Id<'resourceInventory'>
          | undefined;

        if (!effectiveInvId) {
          if (
            q.sourceType === 'externally_sourced' &&
            item.externalSourcingStatus === 'confirmed'
          ) {
            const availExternal = Math.max(
              0,
              (item.confirmedExternalQuantity ?? 0) -
                (item.reservedQuantity ?? 0) -
                (item.issuedQuantity ?? 0)
            );
            if (availExternal < requestedToReserve) {
              throw new ConvexError(
                `Insufficient confirmed external supply for ${item.resourceName}: confirmed ${availExternal}, requested ${requestedToReserve}.`
              );
            }
            reservedTotal += requestedToReserve;
            return {
              ...item,
              reservedQuantity: (item.reservedQuantity ?? 0) + requestedToReserve,
            };
          }

          throw new ConvexError(
            `${item.resourceName} is awaiting sourcing confirmation. Link municipal inventory or confirm external availability before reserving.`
          );
        }

        const inv: any = await ctx.db.get(effectiveInvId);
        if (!inv || inv.isArchived) {
          throw new ConvexError(`Inventory record for ${item.resourceName} is unavailable.`);
        }
        if (normalizeCityKey(inv.city) !== normalizeCityKey(req.city)) {
          throw new ConvexError(`Cannot reserve inventory from another city (${inv.city}).`);
        }
        if (inv.operationalCondition !== 'operational') {
          throw new ConvexError(
            `${inv.resourceName} cannot be reserved (condition: ${inv.operationalCondition}).`
          );
        }
        if (inv.availableQuantity < requestedToReserve) {
          throw new ConvexError(
            `Insufficient stock for ${inv.resourceName}: Additional stock is required (requested ${requestedToReserve} ${getUnitLabel(inv.unit)}, available ${inv.availableQuantity}).`
          );
        }

        const bal = await applyInventoryBalances(
          ctx,
          inv,
          {
            availableQuantity: inv.availableQuantity - requestedToReserve,
            reservedQuantity: inv.reservedQuantity + requestedToReserve,
          },
          user._id
        );

        let allocationId: Id<'resourceAllocations'> | undefined;
        if (!isConsumableResourceType(inv.resourceType) && inv.catalogueId) {
          allocationId = await ctx.db.insert('resourceAllocations', {
            city: inv.city,
            department: inv.department,
            inventoryId: inv._id,
            catalogueId: inv.catalogueId,
            requestId: req._id,
            requestItemId: item.itemId,
            issueId: req.issueId,
            issueCode: req.issueCode,
            workCycle: req.workCycle,
            fieldOfficerId: req.fieldOfficerId,
            fieldOfficerUserId: req.fieldOfficerUserId,
            resourceName: inv.resourceName,
            resourceCode: inv.resourceCode,
            resourceType: inv.resourceType as 'reusable_equipment' | 'vehicle' | 'manpower',
            allocatedQuantity: requestedToReserve,
            returnedQuantity: 0,
            damagedQuantity: 0,
            lostQuantity: 0,
            allocationStatus: 'reserved',
            conditionOnIssue: inv.operationalCondition,
            createdAt: now,
            updatedAt: now,
          });
        }

        await recordInventoryLedgerEntry(ctx, {
          idempotencyKey: args.idempotencyKey
            ? `${args.idempotencyKey}_${item.itemId}`
            : undefined,
          city: inv.city,
          department: inv.department,
          inventoryId: inv._id,
          catalogueId: inv.catalogueId,
          requestId: req._id,
          allocationId,
          issueId: req.issueId,
          issueCode: req.issueCode,
          workCycle: req.workCycle,
          resourceName: inv.resourceName,
          resourceCode: inv.resourceCode,
          resourceType: inv.resourceType,
          unit: inv.unit,
          transactionType: 'reservation',
          quantityMoved: requestedToReserve,
          quantityDeltaAvailable: -requestedToReserve,
          quantityDeltaReserved: requestedToReserve,
          quantityDeltaIssued: 0,
          quantityDeltaConsumed: 0,
          quantityDeltaDamaged: 0,
          balanceAfterAvailable: bal.availableQuantity,
          balanceAfterReserved: bal.reservedQuantity,
          balanceAfterIssued: bal.issuedQuantity,
          reason: `Reserved for issue #${req.issueCode}`,
          performedByUserId: user._id,
          performerRole: 'unit_officer',
          performerName: uoName,
        });

        reservedTotal += requestedToReserve;
        return {
          ...item,
          inventoryId: effectiveInvId,
          catalogueId: inv.catalogueId ?? item.catalogueId,
          resourceCode: inv.resourceCode ?? item.resourceCode,
          reservedQuantity: (item.reservedQuantity ?? 0) + requestedToReserve,
        };
      })
    );

    if (reservedTotal === 0) {
      return {
        success: false,
        noOp: true,
        duplicate: false,
        code: 'ALL_RESERVED',
        status: req.status,
        reservedTotal: 0,
        message: 'All approved resources have already been reserved.',
      };
    }

    await ctx.db.patch(req._id, {
      version: (req.version ?? 1) + 1,
      collectionLocation: args.collectionLocation?.trim() || req.collectionLocation,
      items: updatedItems,
      history: [
        ...(req.history ?? []).slice(-49),
        {
          action: 'resources_reserved',
          actorUserId: user._id,
          actorName: uoName,
          actorRole: 'unit_officer',
          note: `Reserved ${reservedTotal} total units across approved line items`,
          timestamp: now,
        },
      ],
      updatedAt: now,
    });

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: 'unit_officer',
      action: 'RESOURCES_RESERVED',
      actionCategory: 'resources',
      affectedEntityType: 'resourceRequest',
      affectedEntityId: req._id,
      issueId: req.issueId,
      issueCode: req.issueCode,
      city: req.city,
      department: req.department,
      newValue: { reservedTotal },
      source: 'mobile',
    });

    return {
      success: true,
      noOp: false,
      duplicate: false,
      status: req.status,
      reservedTotal,
    };
  },
});

export const issueResources = mutation({
  args: {
    userId: v.id('users'),
    requestId: v.id('resourceRequests'),
    itemIssuances: v.optional(
      v.array(
        v.object({
          itemId: v.string(),
          quantity: v.number(),
        })
      )
    ),
    collectionLocation: v.string(),
    notes: v.optional(v.string()),
    expectedVersion: v.optional(v.number()),
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user, officer: unitOfficer } = await resolveApprovedUnitOfficer(ctx, args.userId);
    const req = await ctx.db.get(args.requestId);
    if (!req) throw new ConvexError('Resource request not found.');
    const issue = await ctx.db.get(req.issueId);
    if (!issue || !isUnitOfficerInJurisdiction(unitOfficer, issue)) {
      throw new ConvexError('Unauthorized: resource request is outside your jurisdiction.');
    }
    if (
      typeof args.expectedVersion === 'number' &&
      (req.version ?? 1) !== args.expectedVersion
    ) {
      return {
        success: false,
        noOp: true,
        duplicate: false,
        code: 'STALE_REQUEST',
        status: req.status,
        issuedTotal: 0,
        message: 'Your request has changed. Please refresh and try again.',
      };
    }
    if (['draft', 'pending_approval', 'rejected', 'cancelled', 'completed'].includes(req.status)) {
      throw new ConvexError(`Cannot issue resources when request status is ${req.status}.`);
    }
    const collectionLocation = args.collectionLocation.trim();
    if (collectionLocation.length < 2) {
      throw new ConvexError('Collection location is required when issuing resources.');
    }

    if (args.idempotencyKey) {
      const dup = await ctx.db
        .query('resourceTransactions')
        .withIndex('by_idempotency', (q: any) => q.eq('idempotencyKey', args.idempotencyKey))
        .first();
      if (dup) {
        return { success: true, noOp: false, duplicate: true, status: req.status, issuedTotal: 0 };
      }
    }

    const totalReservedReady = (req.items ?? []).reduce(
      (s: number, it: any) => s + computeLineItemQuantities(it).reservedReadyToIssueQuantity,
      0
    );
    if (totalReservedReady === 0 && !args.itemIssuances) {
      return {
        success: false,
        noOp: true,
        duplicate: false,
        code: 'NOTHING_READY_TO_ISSUE',
        status: req.status,
        issuedTotal: 0,
        message: 'No resources are currently ready for issuance.',
      };
    }

    const reqMap = new Map((args.itemIssuances ?? []).map((i) => [i.itemId, i.quantity]));
    const now = Date.now();
    const uoName = unitOfficer.fullName || user.fullName || 'Unit Officer';
    let issuedTotal = 0;

    const updatedItems = await Promise.all(
      (req.items ?? []).map(async (item: any) => {
        const q = computeLineItemQuantities(item);
        const reserved = q.reservedQuantity;
        const remainingApprovedCap = q.unissuedApprovedQuantity;
        if (remainingApprovedCap <= 0) return item;

        const targetQty = args.itemIssuances
          ? Math.round(reqMap.get(item.itemId) ?? 0)
          : reserved > 0
            ? q.reservedReadyToIssueQuantity
            : 0;

        if (targetQty <= 0) return item;

        if (targetQty > remainingApprovedCap) {
          throw new ConvexError(
            `Cannot issue ${targetQty} for ${item.resourceName}: only ${remainingApprovedCap} approved unissued remaining.`
          );
        }
        if (targetQty > reserved) {
          throw new ConvexError(
            `Reserve ${item.resourceName} before issuing (${reserved} reserved, ${targetQty} requested to issue).`
          );
        }

        if (item.inventoryId) {
          const inv: any = await ctx.db.get(item.inventoryId as Id<'resourceInventory'>);
          if (!inv) throw new ConvexError(`Inventory record missing for ${item.resourceName}.`);
          if (normalizeCityKey(inv.city) !== normalizeCityKey(req.city)) {
            throw new ConvexError('Cross-city issuance blocked.');
          }
          if (inv.reservedQuantity < targetQty) {
            throw new ConvexError(
              `Concurrent reservation mismatch on ${inv.resourceName} (reserved ${inv.reservedQuantity} < ${targetQty}).`
            );
          }

          const bal = await applyInventoryBalances(
            ctx,
            inv,
            {
              reservedQuantity: inv.reservedQuantity - targetQty,
              issuedQuantity: inv.issuedQuantity + targetQty,
            },
            user._id
          );

          const allocs = await ctx.db
            .query('resourceAllocations')
            .withIndex('by_request', (q2: any) => q2.eq('requestId', req._id))
            .collect();
          for (const alloc of allocs) {
            if (alloc.requestItemId === item.itemId && alloc.allocationStatus === 'reserved') {
              await ctx.db.patch(alloc._id, {
                allocationStatus: 'issued',
                issuedAt: now,
                returnDueAt: now + RESOURCE_POLICY.RETURN_OVERDUE_DEFAULT_HOURS * 3_600_000,
                updatedAt: now,
              });
            }
          }

          await recordInventoryLedgerEntry(ctx, {
            idempotencyKey: args.idempotencyKey
              ? `${args.idempotencyKey}_${item.itemId}`
              : undefined,
            city: inv.city,
            department: inv.department,
            inventoryId: inv._id,
            catalogueId: inv.catalogueId,
            requestId: req._id,
            issueId: req.issueId,
            issueCode: req.issueCode,
            workCycle: req.workCycle,
            resourceName: inv.resourceName,
            resourceCode: inv.resourceCode,
            resourceType: inv.resourceType,
            unit: inv.unit,
            transactionType: 'issuance',
            quantityMoved: targetQty,
            quantityDeltaAvailable: 0,
            quantityDeltaReserved: -targetQty,
            quantityDeltaIssued: targetQty,
            quantityDeltaConsumed: 0,
            quantityDeltaDamaged: 0,
            balanceAfterAvailable: bal.availableQuantity,
            balanceAfterReserved: bal.reservedQuantity,
            balanceAfterIssued: bal.issuedQuantity,
            reason: args.notes?.trim() || `Issued at ${collectionLocation}`,
            performedByUserId: user._id,
            performerRole: 'unit_officer',
            performerName: uoName,
          });
        }

        issuedTotal += targetQty;
        const newIssued = (item.issuedQuantity ?? 0) + targetQty;
        const newReserved = Math.max(0, reserved - targetQty);
        const stillNeedsFulfilment =
          newIssued < (item.approvedQuantity ?? 0) || (item.awaitingQuantity ?? 0) > 0;
        return {
          ...item,
          reservedQuantity: newReserved,
          issuedQuantity: newIssued,
          itemStatus: stillNeedsFulfilment
            ? ('partially_issued' as const)
            : ('issued' as const),
        };
      })
    );

    if (issuedTotal === 0) {
      return {
        success: false,
        noOp: true,
        duplicate: false,
        code: 'NOTHING_READY_TO_ISSUE',
        status: req.status,
        issuedTotal: 0,
        message: 'No resources are currently ready for issuance.',
      };
    }

    const nextStatus = deriveRequestStatusFromItems(req.status as ResourceRequestStatus, updatedItems);
    await ctx.db.patch(req._id, {
      status: nextStatus,
      version: (req.version ?? 1) + 1,
      collectionLocation,
      issuedByUserId: user._id,
      issuedAt: now,
      fulfilledAt: nextStatus === 'issued' ? now : req.fulfilledAt,
      items: updatedItems,
      history: [
        ...(req.history ?? []).slice(-49),
        {
          action: 'resources_issued',
          actorUserId: user._id,
          actorName: uoName,
          actorRole: 'unit_officer',
          previousStatus: req.status,
          newStatus: nextStatus,
          note: `Issued ${issuedTotal} unit(s) at ${collectionLocation}`,
          timestamp: now,
        },
      ],
      updatedAt: now,
    });

    await sendResourceNotification(ctx, {
      userId: String(req.fieldOfficerUserId),
      issueId: req.issueId,
      resourceRequestId: req._id,
      title: 'Resources Issued — Ready for Collection',
      message: `${uoName} issued resources for #${req.issueCode} (${req.requestCode}). Collect at: ${collectionLocation}.`,
      type: 'resources_issued',
      dedupeKey: `issued_${req._id}_${updatedItems.map((i: any) => i.issuedQuantity).join('_')}`,
    });

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: 'unit_officer',
      action: 'RESOURCES_ISSUED',
      actionCategory: 'resources',
      affectedEntityType: 'resourceRequest',
      affectedEntityId: req._id,
      issueId: req.issueId,
      issueCode: req.issueCode,
      city: req.city,
      department: req.department,
      newValue: { status: nextStatus, issuedTotal, collectionLocation },
      source: 'mobile',
    });

    return {
      success: true,
      noOp: false,
      duplicate: false,
      status: nextStatus,
      issuedTotal,
    };
  },
});

export const confirmResourceReturn = mutation({
  args: {
    userId: v.id('users'),
    requestId: v.id('resourceRequests'),
    itemId: v.string(),
    returnedGoodQuantity: v.number(),
    damagedOrLostQuantity: v.optional(v.number()),
    condition: v.optional(resourceConditionValidator),
    notes: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await resolveAuthenticatedUser(ctx, args.userId);
    const req = await ctx.db.get(args.requestId);
    if (!req) throw new ConvexError('Resource request not found.');

    let confirmerName = user.fullName || user.name || 'Officer';
    if (user.role === 'unit_officer') {
      const { officer } = await resolveApprovedUnitOfficer(ctx, args.userId);
      const issue = await ctx.db.get(req.issueId);
      if (!issue || !isUnitOfficerInJurisdiction(officer, issue)) {
        throw new ConvexError('Unauthorized: request outside jurisdiction.');
      }
      confirmerName = officer.fullName;
    } else if (user.role === 'city_admin') {
      const { profile: cityAdmin } = await resolveAuthenticatedCityAdmin(ctx, args.userId);
      if (normalizeCityKey(cityAdmin.city) !== normalizeCityKey(req.city)) {
        throw new ConvexError('Unauthorized: request outside your city.');
      }
      confirmerName = cityAdmin.fullName;
    } else {
      throw new ConvexError('Only an authorized Unit Officer or City Admin can confirm inventory returns.');
    }

    if (args.idempotencyKey) {
      const dup = await ctx.db
        .query('resourceTransactions')
        .withIndex('by_idempotency', (q: any) => q.eq('idempotencyKey', args.idempotencyKey))
        .first();
      if (dup) {
        return { duplicate: true, status: req.status };
      }
    }

    const idx = (req.items ?? []).findIndex((i: any) => i.itemId === args.itemId);
    if (idx === -1) throw new ConvexError('Request line item not found.');
    const item = req.items[idx];

    const goodQty = Math.round(args.returnedGoodQuantity);
    const badQty = Math.round(args.damagedOrLostQuantity ?? 0);
    if (goodQty < 0 || badQty < 0 || goodQty + badQty <= 0) {
      throw new ConvexError('Returned or damaged/lost quantity must total at least 1.');
    }

    const outstandingUnreconciled = Math.max(
      0,
      (item.issuedQuantity ?? 0) -
        (item.consumedQuantity ?? 0) -
        (item.returnedQuantity ?? 0) -
        (item.damagedQuantity ?? 0)
    );
    if (goodQty + badQty > outstandingUnreconciled) {
      throw new ConvexError(
        `Cannot confirm ${goodQty + badQty}: only ${outstandingUnreconciled} unreturned/unconsumed issued.`
      );
    }

    const now = Date.now();
    if (item.inventoryId) {
      const inv = await ctx.db.get(item.inventoryId);
      if (inv) {
        const deductIssued = Math.min(inv.issuedQuantity ?? 0, goodQty + badQty);
        const bal = await applyInventoryBalances(
          ctx,
          inv,
          {
            // Good returns restore availableQuantity! Damaged/lost items are NEVER auto-restored to available stock!
            totalStock: Math.max(0, inv.totalStock - badQty),
            availableQuantity: inv.availableQuantity + goodQty,
            issuedQuantity: Math.max(0, inv.issuedQuantity - deductIssued),
            damagedQuantity: inv.damagedQuantity + badQty,
            operationalCondition:
              badQty > 0 && inv.totalStock - badQty <= 0 ? 'damaged' : inv.operationalCondition,
          },
          user._id
        );

        if (goodQty > 0) {
          await recordInventoryLedgerEntry(ctx, {
            idempotencyKey: args.idempotencyKey ? `${args.idempotencyKey}_good` : undefined,
            city: inv.city,
            department: inv.department,
            inventoryId: inv._id,
            catalogueId: inv.catalogueId,
            requestId: req._id,
            issueId: req.issueId,
            issueCode: req.issueCode,
            workCycle: req.workCycle,
            resourceName: inv.resourceName,
            resourceCode: inv.resourceCode,
            resourceType: inv.resourceType,
            unit: inv.unit,
            transactionType: 'return_confirmation',
            quantityMoved: goodQty,
            quantityDeltaAvailable: goodQty,
            quantityDeltaReserved: 0,
            quantityDeltaIssued: -goodQty,
            quantityDeltaConsumed: 0,
            quantityDeltaDamaged: 0,
            balanceAfterAvailable: bal.availableQuantity,
            balanceAfterReserved: bal.reservedQuantity,
            balanceAfterIssued: bal.issuedQuantity,
            reason: args.notes?.trim() || 'Authorized return confirmed to available inventory',
            performedByUserId: user._id,
            performerRole: user.role,
            performerName: confirmerName,
          });
        }

        if (badQty > 0) {
          await recordInventoryLedgerEntry(ctx, {
            idempotencyKey: args.idempotencyKey ? `${args.idempotencyKey}_bad` : undefined,
            city: inv.city,
            department: inv.department,
            inventoryId: inv._id,
            catalogueId: inv.catalogueId,
            requestId: req._id,
            issueId: req.issueId,
            issueCode: req.issueCode,
            workCycle: req.workCycle,
            resourceName: inv.resourceName,
            resourceCode: inv.resourceCode,
            resourceType: inv.resourceType,
            unit: inv.unit,
            transactionType: 'damage_loss',
            quantityMoved: badQty,
            quantityDeltaAvailable: 0,
            quantityDeltaReserved: 0,
            quantityDeltaIssued: -badQty,
            quantityDeltaConsumed: 0,
            quantityDeltaDamaged: badQty,
            balanceAfterAvailable: bal.availableQuantity,
            balanceAfterReserved: bal.reservedQuantity,
            balanceAfterIssued: bal.issuedQuantity,
            reason: args.notes?.trim() || 'Damaged/lost during return verification',
            performedByUserId: user._id,
            performerRole: user.role,
            performerName: confirmerName,
          });
        }
      }
    }

    const nextPendingRet = Math.max(0, (item.pendingReturnQuantity ?? 0) - (goodQty + badQty));
    const updatedItem = {
      ...item,
      returnedQuantity: (item.returnedQuantity ?? 0) + goodQty,
      damagedQuantity: (item.damagedQuantity ?? 0) + badQty,
      pendingReturnQuantity: nextPendingRet,
      equipmentConditionAfterUse: args.condition ?? item.equipmentConditionAfterUse,
    };

    const nextItems = [...req.items];
    nextItems[idx] = updatedItem;

    const allocs = await ctx.db
      .query('resourceAllocations')
      .withIndex('by_request', (q: any) => q.eq('requestId', req._id))
      .collect();
    for (const alloc of allocs) {
      if (alloc.requestItemId === item.itemId && !['returned', 'cancelled'].includes(alloc.allocationStatus)) {
        await ctx.db.patch(alloc._id, {
          returnedQuantity: (alloc.returnedQuantity ?? 0) + goodQty,
          damagedQuantity: (alloc.damagedQuantity ?? 0) + badQty,
          allocationStatus: badQty > 0 && goodQty === 0 ? 'damaged' : 'returned',
          conditionOnReturn: args.condition ?? (badQty > 0 ? 'damaged' : 'operational'),
          returnedAt: now,
          reconciledBy: user._id,
          updatedAt: now,
        });
      }
    }

    const nextStatus = deriveRequestStatusFromItems(req.status as ResourceRequestStatus, nextItems);
    await ctx.db.patch(req._id, {
      status: nextStatus,
      completedAt: nextStatus === 'completed' ? now : req.completedAt,
      items: nextItems,
      history: [
        ...(req.history ?? []).slice(-49),
        {
          action: 'return_confirmed',
          actorUserId: user._id,
          actorName: confirmerName,
          actorRole: user.role,
          previousStatus: req.status,
          newStatus: nextStatus,
          note: `${item.resourceName}: ${goodQty} returned to stock${badQty > 0 ? `, ${badQty} damaged/lost` : ''}`,
          timestamp: now,
        },
      ],
      updatedAt: now,
    });

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: user.role,
      action: 'RESOURCE_RETURN_CONFIRMED',
      actionCategory: 'resources',
      affectedEntityType: 'resourceRequest',
      affectedEntityId: req._id,
      issueId: req.issueId,
      issueCode: req.issueCode,
      city: req.city,
      department: req.department,
      newValue: { goodQty, badQty, status: nextStatus },
      reason: args.notes?.trim(),
      source: user.role === 'city_admin' ? 'web' : 'mobile',
    });

    return { duplicate: false, status: nextStatus, item: nextItems[idx] };
  },
});

export const escalateResourceShortage = mutation({
  args: {
    userId: v.id('users'),
    requestId: v.optional(v.id('resourceRequests')),
    inventoryId: v.optional(v.id('resourceInventory')),
    resourceName: v.string(),
    resourceType: resourceTypeValidator,
    unit: resourceUnitValidator,
    requiredQuantity: v.number(),
    availableQuantity: v.number(),
    shortfallQuantity: v.optional(v.number()),
    items: v.optional(
      v.array(
        v.object({
          itemId: v.optional(v.string()),
          inventoryId: v.optional(v.id('resourceInventory')),
          resourceName: v.string(),
          resourceType: resourceTypeValidator,
          resourceCategory: v.optional(resourceCategoryValidator),
          unit: resourceUnitValidator,
          requestedQuantity: v.number(),
          approvedQuantity: v.number(),
          availableQuantity: v.number(),
          shortfallQuantity: v.number(),
        })
      )
    ),
    affectedIssueIds: v.array(v.id('issues')),
    priority: v.union(v.literal('medium'), v.literal('high'), v.literal('critical')),
    slaImpactSummary: v.optional(v.string()),
    operationalImpact: v.optional(v.string()),
    requiredByDate: v.optional(v.number()),
    estimatedDelayHours: v.optional(v.number()),
    shortageExplanation: v.string(),
    saveAsDraft: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { user, officer: unitOfficer } = await resolveApprovedUnitOfficer(ctx, args.userId);
    const explanation = args.shortageExplanation.trim();
    if (explanation.length < 5) {
      throw new ConvexError('Please provide a clear shortage explanation (at least 5 characters).');
    }

    const affectedIssues = await Promise.all(args.affectedIssueIds.map((id) => ctx.db.get(id)));
    const validIssues: any[] = affectedIssues.filter((i): i is NonNullable<typeof i> => Boolean(i));
    if (validIssues.length === 0) {
      throw new ConvexError('At least one valid civic issue must be associated with the escalation.');
    }
    for (const iss of validIssues) {
      if (!isUnitOfficerInJurisdiction(unitOfficer, iss)) {
        throw new ConvexError('Unauthorized: cannot escalate shortage for an issue outside your jurisdiction.');
      }
    }

    const reqDoc: any = args.requestId ? await ctx.db.get(args.requestId) : null;
    const inv = args.inventoryId ? await ctx.db.get(args.inventoryId) : null;
    if (inv && normalizeCityKey(inv.city) !== normalizeCityKey(unitOfficer.city)) {
      throw new ConvexError('Inventory item belongs to another city.');
    }

    const normalizedItems =
      args.items && args.items.length > 0
        ? args.items.map((it) => {
            const shortfall = Math.max(0, Math.round(it.shortfallQuantity));
            if (shortfall <= 0) {
              throw new ConvexError(`Cannot escalate fulfilled resource "${it.resourceName}" with zero shortfall.`);
            }
            return {
              itemId: it.itemId,
              inventoryId: it.inventoryId,
              resourceName: it.resourceName.trim(),
              resourceType: it.resourceType,
              resourceCategory: it.resourceCategory,
              unit: it.unit,
              requestedQuantity: Math.max(1, Math.round(it.requestedQuantity)),
              approvedQuantity: Math.max(0, Math.round(it.approvedQuantity)),
              availableQuantity: Math.max(0, Math.round(it.availableQuantity)),
              shortfallQuantity: shortfall,
              addressedQuantity: 0,
              itemStatus: args.saveAsDraft ? 'draft' : 'escalated_to_city_admin',
            };
          })
        : [
            {
              inventoryId: inv?._id,
              catalogueId: inv?.catalogueId,
              resourceName: inv?.resourceName ?? args.resourceName.trim(),
              resourceCode: inv?.resourceCode,
              resourceType: inv?.resourceType ?? args.resourceType,
              unit: inv?.unit ?? args.unit,
              requestedQuantity: Math.max(1, Math.round(args.requiredQuantity)),
              approvedQuantity: Math.max(
                0,
                Math.round(args.requiredQuantity) -
                  Math.max(
                    1,
                    Math.round(
                      args.shortfallQuantity ??
                        Math.max(1, Math.round(args.requiredQuantity) - Math.max(0, Math.round(args.availableQuantity)))
                    )
                  )
              ),
              availableQuantity: Math.max(0, Math.round(args.availableQuantity)),
              shortfallQuantity: Math.max(
                1,
                Math.round(
                  args.shortfallQuantity ??
                    Math.max(1, Math.round(args.requiredQuantity) - Math.max(0, Math.round(args.availableQuantity)))
                )
              ),
              addressedQuantity: 0,
              itemStatus: args.saveAsDraft ? 'draft' : 'escalated_to_city_admin',
            },
          ];

    const totalShortfall = normalizedItems.reduce((s, it) => s + it.shortfallQuantity, 0);
    const totalReqQty = normalizedItems.reduce((s, it) => s + it.requestedQuantity, 0);
    const totalAvailQty = normalizedItems.reduce((s, it) => s + it.availableQuantity, 0);
    const primaryItem = normalizedItems[0];

    // Prevent duplicate active escalations for the same request + resource requirement
    if (args.requestId) {
      const existingReqEscs = await ctx.db
        .query('resourceShortageEscalations')
        .withIndex('by_request', (q: any) => q.eq('requestId', args.requestId))
        .collect();
      const activeForReq = existingReqEscs.filter((e: any) =>
        isActiveShortageEscalationStatus(e.status)
      );
      for (const item of normalizedItems) {
        const dup = activeForReq.find((e: any) => {
          if (item.inventoryId && e.inventoryId && String(item.inventoryId) === String(e.inventoryId)) {
            return true;
          }
          const eNames = new Set([
            String(e.resourceName ?? '').toLowerCase(),
            ...(e.items ?? []).map((ei: any) => String(ei.resourceName ?? '').toLowerCase()),
          ]);
          return eNames.has(item.resourceName.toLowerCase());
        });
        if (dup) {
          throw new ConvexError(
            `An active shortage escalation (#${dup.escalationCode}) already exists for "${item.resourceName}". View or update the existing escalation instead.`
          );
        }
      }
    }

    const foIdsSet = new Set<string>();
    for (const iss of validIssues) {
      if (iss.assignedFieldOfficer) {
        const fo = await ctx.db
          .query('fieldOfficers')
          .withIndex('by_user', (q: any) => q.eq('userId', iss.assignedFieldOfficer))
          .unique();
        if (fo) foIdsSet.add(String(fo._id));
      }
    }

    const now = Date.now();
    const escCode = generateShortCode('SHRT');
    const uoName = unitOfficer.fullName || user.fullName || 'Unit Officer';
    const initStatus: ShortageEscalationStatus = args.saveAsDraft
      ? 'draft'
      : 'escalated_to_city_admin';

    const escalationId = await ctx.db.insert('resourceShortageEscalations', {
      escalationCode: escCode,
      city: unitOfficer.city,
      department: unitOfficer.department,
      requestId: args.requestId,
      primaryIssueId: validIssues[0]._id,
      inventoryId: inv?._id ?? primaryItem.inventoryId,
      catalogueId: inv?.catalogueId,
      resourceName:
        normalizedItems.length > 1
          ? `${primaryItem.resourceName} (+${normalizedItems.length - 1} more)`
          : primaryItem.resourceName,
      resourceCode: inv?.resourceCode,
      resourceType: inv?.resourceType ?? primaryItem.resourceType,
      unit: inv?.unit ?? primaryItem.unit,
      requiredQuantity: totalReqQty,
      availableQuantity: totalAvailQty,
      shortfallQuantity: totalShortfall,
      addressedQuantity: 0,
      items: normalizedItems,
      affectedIssueIds: validIssues.map((i: any) => i._id),
      affectedIssueCodes: validIssues.map((i: any) => i.issueCode),
      affectedFieldOfficerIds: Array.from(foIdsSet) as Id<'fieldOfficers'>[],
      priority: args.priority,
      slaDeadline: validIssues[0].slaDeadline ?? undefined,
      requiredByDate: args.requiredByDate ?? reqDoc?.requiredByDate ?? undefined,
      operationalImpact: args.operationalImpact?.trim() || undefined,
      slaImpactSummary: args.slaImpactSummary?.trim() || undefined,
      estimatedDelayHours: args.estimatedDelayHours,
      shortageExplanation: explanation,
      escalatedByUserId: user._id,
      escalatedByName: uoName,
      status: initStatus,
      comments: [],
      reviewHistory: [
        {
          action: args.saveAsDraft ? 'escalation_saved_draft' : 'escalated_to_city_admin',
          newStatus: initStatus,
          actorUserId: user._id,
          actorName: uoName,
          actorRole: 'unit_officer',
          note: explanation,
          timestamp: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    });

    if (reqDoc && !args.saveAsDraft) {
      await ctx.db.patch(reqDoc._id, {
        hasShortageEscalation: true,
        escalatedShortageId: escalationId,
        status:
          reqDoc.status === 'pending_approval' || reqDoc.status === 'approved'
            ? 'awaiting_availability'
            : reqDoc.status,
        history: [
          ...(reqDoc.history ?? []).slice(-49),
          {
            action: 'shortage_escalated_to_city_admin',
            actorUserId: user._id,
            actorName: uoName,
            actorRole: 'unit_officer',
            note: `Escalation #${escCode}: ${explanation}`,
            timestamp: now,
          },
        ],
        updatedAt: now,
      });
    }

    if (!args.saveAsDraft) {
      const cityAdmins = await ctx.db
        .query('cityAdmins')
        .withIndex('by_city', (q: any) => q.eq('city', unitOfficer.city))
        .collect();
      for (const ca of cityAdmins) {
        await sendResourceNotification(ctx, {
          userId: String(ca.userId),
          issueId: validIssues[0]._id,
          resourceRequestId: args.requestId,
          resourceEscalationId: escalationId,
          title: `Resource Shortage Escalated (${args.priority.toUpperCase()})`,
          message: `${uoName} escalated shortage #${escCode} for ${primaryItem.resourceName} (shortfall ${totalShortfall} ${getUnitLabel(primaryItem.unit)}).`,
          type: 'resource_shortage_escalated',
          dedupeKey: `esc_ca_${escalationId}_${ca._id}`,
        });
      }

      if (reqDoc?.fieldOfficerUserId) {
        await sendResourceNotification(ctx, {
          userId: String(reqDoc.fieldOfficerUserId),
          issueId: validIssues[0]._id,
          resourceRequestId: args.requestId,
          resourceEscalationId: escalationId,
          title: 'Shortage Escalated to City Admin',
          message: `${uoName} escalated shortage #${escCode} for ${primaryItem.resourceName} on #${validIssues[0].issueCode}.`,
          type: 'resource_shortage_escalated',
          dedupeKey: `esc_fo_${escalationId}`,
        });
      }
    }

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: 'unit_officer',
      action: 'RESOURCE_SHORTAGE_ESCALATED',
      actionCategory: 'resources',
      affectedEntityType: 'resourceShortageEscalation',
      affectedEntityId: escalationId,
      issueId: validIssues[0]._id,
      issueCode: validIssues[0].issueCode,
      city: unitOfficer.city,
      department: unitOfficer.department,
      newValue: { escCode, shortfall: totalShortfall, priority: args.priority, itemCount: normalizedItems.length },
      reason: explanation,
      source: 'mobile',
    });

    return {
      escalationId,
      escalationCode: escCode,
      shortfallQuantity: totalShortfall,
      status: initStatus,
    };
  },
});

// ============================================================================
// RESOURCE OPERATIONAL ANALYTICS (CITY ADMIN + SYSTEM ADMIN)
// ============================================================================

export const getResourceAnalytics = query({
  args: {
    requesterUserId: v.id('users'),
    period: v.optional(v.string()),
    startMs: v.optional(v.number()),
    endMs: v.optional(v.number()),
    city: v.optional(v.string()),
    department: v.optional(v.string()),
    category: v.optional(v.string()),
    timezoneOffsetMinutes: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const scope = await resolveAuthenticatedCityAdminOrSystemAdmin(
      ctx,
      args.requesterUserId,
      args.city
    );
    const window = resolveAnalyticsDateWindow({
      period: args.period ?? '30d',
      customStartMs: args.startMs,
      customEndMs: args.endMs,
      timezoneOffsetMinutes: args.timezoneOffsetMinutes,
    });

    let allRequests = scope.city
      ? await ctx.db
          .query('resourceRequests')
          .withIndex('by_city', (q: any) => q.eq('city', scope.city))
          .collect()
      : await ctx.db.query('resourceRequests').collect();

    let allInventory = scope.city
      ? await ctx.db
          .query('resourceInventory')
          .withIndex('by_city', (q: any) => q.eq('city', scope.city))
          .collect()
      : await ctx.db.query('resourceInventory').collect();

    let allEscalations = scope.city
      ? await ctx.db
          .query('resourceShortageEscalations')
          .withIndex('by_city_status', (q: any) => q.eq('city', scope.city))
          .collect()
      : await ctx.db.query('resourceShortageEscalations').collect();

    const deptFilter = args.department?.trim().toLowerCase();
    const catFilter = args.category?.trim().toLowerCase();

    allRequests = allRequests
      .filter((r: any) => r.status !== 'draft')
      .filter((r: any) => (r.createdAt ?? 0) >= window.start && (r.createdAt ?? 0) <= window.end)
      .filter((r: any) => (!deptFilter ? true : String(r.department ?? '').toLowerCase() === deptFilter))
      .filter((r: any) =>
        !catFilter
          ? true
          : (r.items ?? []).some((i: any) => String(i.resourceCategory ?? '').toLowerCase() === catFilter)
      );

    allInventory = allInventory.filter((i: any) => !i.isArchived);
    allEscalations = allEscalations.filter(
      (e: any) => (e.createdAt ?? 0) >= window.start && (e.createdAt ?? 0) <= window.end
    );

    const totalRequests = allRequests.length;
    const approvedRequests = allRequests.filter((r: any) =>
      ['approved', 'partially_approved', 'partially_issued', 'issued', 'received', 'in_use', 'completed'].includes(
        r.status
      )
    );
    const fulfilledRequests = allRequests.filter((r: any) =>
      ['issued', 'received', 'in_use', 'completed'].includes(r.status)
    );
    const pendingOrOutstandingRequests = allRequests.filter((r: any) =>
      ['pending_approval', 'partially_approved', 'awaiting_availability', 'approved', 'partially_issued'].includes(
        r.status
      )
    );

    const approvalDurations = approvedRequests
      .filter((r: any) => typeof r.approvedAt === 'number' && r.approvedAt >= r.createdAt)
      .map((r: any) => r.approvedAt - r.createdAt);
    const fulfillmentDurations = fulfilledRequests
      .filter((r: any) => typeof r.fulfilledAt === 'number' && r.fulfilledAt >= r.createdAt)
      .map((r: any) => r.fulfilledAt - r.createdAt);

    const avgApprovalTimeMs =
      approvalDurations.length > 0
        ? Math.round(approvalDurations.reduce((a: number, b: number) => a + b, 0) / approvalDurations.length)
        : null;
    const avgFulfillmentTimeMs =
      fulfillmentDurations.length > 0
        ? Math.round(
            fulfillmentDurations.reduce((a: number, b: number) => a + b, 0) / fulfillmentDurations.length
          )
        : null;

    const approvalRate =
      totalRequests > 0 ? Math.round((approvedRequests.length / totalRequests) * 100) : null;
    const fulfillmentRate =
      approvedRequests.length > 0
        ? Math.round((fulfilledRequests.length / approvedRequests.length) * 100)
        : null;

    // Aggregate material consumption WITHOUT mixing incompatible measurement units!
    const consumedByResourceUnit = new Map<
      string,
      {
        resourceName: string;
        resourceCode?: string;
        resourceType: string;
        unit: string;
        requestedQty: number;
        approvedQty: number;
        issuedQty: number;
        consumedQty: number;
        returnedQty: number;
        damagedQty: number;
        issueCategoryCounts: Record<string, number>;
      }
    >();

    const blockedIssueIds = new Set<string>();
    const slaRiskIssueIds = new Set<string>();
    const cityUtilizationMap = new Map<
      string,
      { city: string; requestCount: number; approvedCount: number; fulfilledCount: number; shortageCount: number; damageEvents: number }
    >();

    let unusedReturnsQtyTotalCount = 0;
    let damageLossEvents = 0;

    for (const req of allRequests) {
      const cEntry = cityUtilizationMap.get(req.city) ?? {
        city: req.city,
        requestCount: 0,
        approvedCount: 0,
        fulfilledCount: 0,
        shortageCount: 0,
        damageEvents: 0,
      };
      cEntry.requestCount += 1;
      if (approvedRequests.includes(req)) cEntry.approvedCount += 1;
      if (fulfilledRequests.includes(req)) cEntry.fulfilledCount += 1;
      if (req.status === 'awaiting_availability' || req.hasShortageEscalation) {
        cEntry.shortageCount += 1;
        blockedIssueIds.add(String(req.issueId));
        if (req.urgency === 'urgent') slaRiskIssueIds.add(String(req.issueId));
      }

      for (const item of req.items ?? []) {
        const key = `${item.resourceName}__${item.unit}`;
        const stat = consumedByResourceUnit.get(key) ?? {
          resourceName: item.resourceName,
          resourceCode: item.resourceCode,
          resourceType: item.resourceType,
          unit: item.unit,
          requestedQty: 0,
          approvedQty: 0,
          issuedQty: 0,
          consumedQty: 0,
          returnedQty: 0,
          damagedQty: 0,
          issueCategoryCounts: {},
        };
        stat.requestedQty += item.requestedQuantity ?? 0;
        stat.approvedQty += item.approvedQuantity ?? 0;
        stat.issuedQty += item.issuedQuantity ?? 0;
        stat.consumedQty += item.consumedQuantity ?? 0;
        stat.returnedQty += item.returnedQuantity ?? 0;
        stat.damagedQty += item.damagedQuantity ?? 0;
        const catKey = req.department || 'other';
        stat.issueCategoryCounts[catKey] =
          (stat.issueCategoryCounts[catKey] ?? 0) + (item.consumedQuantity ?? 0);
        consumedByResourceUnit.set(key, stat);

        if ((item.returnedQuantity ?? 0) > 0 && isConsumableResourceType(item.resourceType)) {
          unusedReturnsQtyTotalCount += 1;
        }
        if ((item.damagedQuantity ?? 0) > 0) {
          damageLossEvents += 1;
          cEntry.damageEvents += 1;
        }
      }

      cityUtilizationMap.set(req.city, cEntry);
    }

    const equipmentInventory = allInventory.filter((i: any) =>
      isReusableOrFleetType(i.resourceType)
    );
    const totalEquipUnits = equipmentInventory.reduce((s: number, i: any) => s + (i.totalStock ?? 0), 0);
    const activeEquipUnits = equipmentInventory.reduce(
      (s: number, i: any) => s + (i.reservedQuantity ?? 0) + (i.issuedQuantity ?? 0),
      0
    );
    const equipmentUtilizationRate =
      totalEquipUnits > 0 ? Math.round((activeEquipUnits / totalEquipUnits) * 100) : null;

    const mostConsumedMaterials = Array.from(consumedByResourceUnit.values())
      .filter((m) => m.consumedQty > 0 || m.requestedQty > 0)
      .sort((a, b) => b.consumedQty - a.consumedQty || b.requestedQty - a.requestedQty)
      .slice(0, 15);

    const partialApprovedRequests = allRequests.filter(
      (r: any) =>
        r.status === 'partially_approved' ||
        r.status === 'partially_issued' ||
        (r.history ?? []).some((h: any) => h.action === 'partially_approved')
    );
    const partialApprovalRate =
      totalRequests > 0
        ? Math.round((partialApprovedRequests.length / totalRequests) * 100)
        : null;

    let externalAllocationsCount = 0;
    const externalItemsSummary: {
      resourceName: string;
      unit: string;
      confirmedQty: number;
      issuedQty: number;
      city: string;
    }[] = [];
    let outstandingReturnsUnits = 0;

    for (const req of allRequests) {
      for (const item of req.items ?? []) {
        const q = computeLineItemQuantities(item);
        if (q.sourceType === 'externally_sourced' && item.externalSourcingStatus === 'confirmed') {
          externalAllocationsCount += 1;
          externalItemsSummary.push({
            resourceName: item.resourceName,
            unit: item.unit,
            confirmedQty: q.confirmedExternalQuantity,
            issuedQty: q.issuedQuantity,
            city: req.city,
          });
        }
        if (
          q.pendingReturnQuantity > 0 ||
          (item.returnRequired && q.outstandingUnreconciledIssuedQuantity > 0)
        ) {
          outstandingReturnsUnits += Math.max(
            q.pendingReturnQuantity,
            q.outstandingUnreconciledIssuedQuantity
          );
        }
      }
    }

    const openEscalationsCount = allEscalations.filter((e: any) =>
      isActiveShortageEscalationStatus(e.status)
    ).length;
    const criticalShortagesCount = allEscalations.filter(
      (e: any) => isActiveShortageEscalationStatus(e.status) && e.priority === 'critical'
    ).length;
    const resolvedEscDurations = allEscalations
      .filter(
        (e: any) =>
          normalizeShortageEscalationStatus(e.status) === 'resolved' &&
          typeof e.resolvedAt === 'number' &&
          e.resolvedAt >= e.createdAt
      )
      .map((e: any) => e.resolvedAt - e.createdAt);
    const avgShortageResolutionMinutes =
      resolvedEscDurations.length > 0
        ? Math.round(
            resolvedEscDurations.reduce((a: number, b: number) => a + b, 0) /
              resolvedEscDurations.length /
              60_000
          )
        : null;

    return {
      period: window.period,
      startMs: window.start,
      endMs: window.end,
      city: scope.city,
      role: scope.role,
      summary: {
        totalRequestsCount: totalRequests,
        approvedRequestsCount: approvedRequests.length,
        partiallyApprovedRequestsCount: partialApprovedRequests.length,
        partialApprovalRate,
        fulfilledRequestsCount: fulfilledRequests.length,
        outstandingRequestsCount: pendingOrOutstandingRequests.length,
        approvalRate,
        fulfillmentRate,
        avgApprovalTimeMinutes:
          avgApprovalTimeMs !== null ? Math.round(avgApprovalTimeMs / 60_000) : null,
        avgFulfillmentTimeMinutes:
          avgFulfillmentTimeMs !== null ? Math.round(avgFulfillmentTimeMs / 60_000) : null,
        blockedIssuesDueToShortagesCount: blockedIssueIds.size,
        shortageEscalationsCount: allEscalations.length,
        openShortageEscalationsCount: openEscalationsCount,
        criticalShortagesCount,
        avgShortageResolutionMinutes,
        resourceRelatedSlaRiskCount: slaRiskIssueIds.size,
        equipmentUtilizationRate,
        unusedMaterialReturnEvents: unusedReturnsQtyTotalCount,
        outstandingReturnsCount: outstandingReturnsUnits,
        damageAndLossEvents: damageLossEvents,
        externalAllocationsCount,
      },
      mostConsumedMaterials,
      externalItemsSummary,
      byCityUtilization: Array.from(cityUtilizationMap.values()).sort(
        (a, b) => b.requestCount - a.requestCount
      ),
      methodology: {
        approvalRateDenominator: 'Non-draft submitted resource requests within date window',
        fulfillmentRateDenominator: 'Approved / partially approved requests within date window',
        unitIntegrityNote:
          'Material requested, approved, issued, and consumed quantities are grouped strictly by individual resource and measurement unit without cross-unit summation.',
      },
    };
  },
});
