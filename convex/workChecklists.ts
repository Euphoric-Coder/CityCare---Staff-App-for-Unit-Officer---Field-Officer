import { ConvexError, v } from 'convex/values';
import { internalMutation, internalQuery, mutation, query } from './_generated/server';
import { Id } from './_generated/dataModel';
import {
  CHECKLIST_BLOCKED_REASON_CODES,
  CHECKLIST_NA_REASON_CODES,
  ChecklistAttachmentMeta,
  ChecklistEvidenceRequirement,
  ChecklistItemSource,
  ChecklistPhase,
  EVIDENCE_ADVISORY_STATUS_META,
  EvidenceAdvisoryStatus,
  EvidenceClassType,
  IssueChecklistItemRecord,
  WORK_CHECKLIST_POLICY,
  buildChecklistGenerationFingerprint,
  doesItemHaveRequiredEvidence,
  evaluateChecklistCompliance,
  extractIssueSubCategory,
  makeItemId,
  normalizeCategoryKey,
  sanitizeItemText,
  sanitizeTextForAiPrompt,
  templateItemsToIssueItems,
  validateEvidenceReuseEligibility,
} from '../lib/checklistConfig';
import { SITE_VISIT_POLICY } from '../lib/siteVisitConfig';
import {
  evaluateIssueVisitCompliance,
  isUnitOfficerInJurisdiction,
  resolveApprovedFieldOfficer,
  resolveApprovedUnitOfficer,
  resolveAuthenticatedUser,
  resolveIssueWorkCycle,
} from './fieldVisits';
import { computeIssueResourceReadinessSummary } from './resources';
import { resolveEffectiveTemplateForIssue } from './checklistTemplates';
import { auditIssueActionMobile } from './mobileAuditLogger';

const checklistItemInputValidator = v.object({
  itemId: v.optional(v.string()),
  title: v.string(),
  description: v.optional(v.string()),
  phase: v.union(v.literal('pre_work'), v.literal('work_execution'), v.literal('post_work')),
  required: v.boolean(),
  protected: v.boolean(),
  startWorkGate: v.optional(v.boolean()),
  evidenceRequirement: v.union(
    v.literal('none'),
    v.literal('before_photo'),
    v.literal('after_photo'),
    v.literal('both'),
    v.literal('note')
  ),
  minPhotos: v.optional(v.number()),
  photoGuidance: v.optional(v.string()),
  source: v.optional(
    v.union(
      v.literal('system_template'),
      v.literal('city_template'),
      v.literal('ai_suggested'),
      v.literal('unit_officer_custom'),
      v.literal('rework')
    )
  ),
  aiConfidence: v.optional(v.number()),
  aiRationale: v.optional(v.string()),
  order: v.optional(v.number()),
});

export async function resolveActiveIssueChecklist(
  ctx: any,
  issueId: Id<'issues'>,
  targetWorkCycle?: number | null
) {
  const issue = await ctx.db.get(issueId);
  const cycle = Math.max(1, Number(targetWorkCycle ?? resolveIssueWorkCycle(issue)));

  const cycleChecklists = await ctx.db
    .query('issueChecklists')
    .withIndex('by_issue_cycle', (q: any) => q.eq('issueId', issueId).eq('workCycle', cycle))
    .collect();

  const nonSuperseded = cycleChecklists
    .filter((c: any) => c.status !== 'superseded')
    .sort((a: any, b: any) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));

  if (nonSuperseded.length > 0) {
    // Prefer approved/in_progress/submitted/verified over draft if both somehow exist
    const nonDraft = nonSuperseded.find((c: any) => c.status !== 'draft');
    return nonDraft ?? nonSuperseded[0];
  }

  return null;
}

export async function evaluateIssueChecklistCompliance(
  ctx: any,
  params: {
    issue: any;
    context?: 'general' | 'assignment' | 'start_work' | 'evidence' | 'checkout' | 'submit';
    visitOutcome?: string | null;
  }
) {
  const workCycle = resolveIssueWorkCycle(params.issue);
  const checklist = await resolveActiveIssueChecklist(ctx, params.issue._id, workCycle);
  return {
    checklist,
    compliance: evaluateChecklistCompliance({
      issue: {
        status: params.issue.status,
        workCycle,
        assignedFieldOfficer: params.issue.assignedFieldOfficer
          ? String(params.issue.assignedFieldOfficer)
          : null,
        workChecklistPolicyApplied: params.issue.workChecklistPolicyApplied ?? false,
        beforePhotos: Array.isArray(params.issue.beforePhotos)
          ? params.issue.beforePhotos.map(String)
          : [],
        afterPhotos: Array.isArray(params.issue.afterPhotos)
          ? params.issue.afterPhotos.map(String)
          : [],
      },
      checklist: checklist
        ? {
            _id: String(checklist._id),
            status: checklist.status,
            workCycle: checklist.workCycle,
            items: checklist.items ?? [],
          }
        : null,
      context: params.context,
      visitOutcome: params.visitOutcome,
    }),
  };
}

function validateProtectedItemsPreserved(
  existingItems: IssueChecklistItemRecord[],
  incomingItems: IssueChecklistItemRecord[]
) {
  const existingProtected = existingItems.filter((item) => item.protected);
  for (const prot of existingProtected) {
    const match = incomingItems.find(
      (candidate) =>
        candidate.itemId === prot.itemId ||
        candidate.title.trim().toLowerCase() === prot.title.trim().toLowerCase()
    );
    if (!match) {
      throw new ConvexError(
        `Protected baseline safety task cannot be removed: "${prot.title}".`
      );
    }
    if (!match.required || !match.protected) {
      throw new ConvexError(
        `Protected baseline safety task must remain mandatory: "${prot.title}".`
      );
    }
  }
}

function normalizeEditableItems(
  rawItems: Array<{
    itemId?: string;
    title: string;
    description?: string;
    phase: ChecklistPhase;
    required: boolean;
    protected: boolean;
    startWorkGate?: boolean;
    evidenceRequirement: ChecklistEvidenceRequirement;
    source?: ChecklistItemSource;
    aiConfidence?: number;
    aiRationale?: string;
    order?: number;
  }>,
  existingMap?: Map<string, IssueChecklistItemRecord>
): IssueChecklistItemRecord[] {
  if (!Array.isArray(rawItems) || rawItems.length < WORK_CHECKLIST_POLICY.MIN_ITEMS_PER_CHECKLIST) {
    throw new ConvexError(
      `Work checklist must contain at least ${WORK_CHECKLIST_POLICY.MIN_ITEMS_PER_CHECKLIST} items.`
    );
  }
  if (rawItems.length > WORK_CHECKLIST_POLICY.MAX_ITEMS_PER_CHECKLIST) {
    throw new ConvexError(
      `Work checklist cannot exceed ${WORK_CHECKLIST_POLICY.MAX_ITEMS_PER_CHECKLIST} items.`
    );
  }

  const seenIds = new Set<string>();

  return rawItems.map((raw, idx) => {
    const title = sanitizeItemText(raw.title, WORK_CHECKLIST_POLICY.MAX_TITLE_LENGTH);
    if (title.length < WORK_CHECKLIST_POLICY.MIN_TITLE_LENGTH) {
      throw new ConvexError(
        `Checklist item ${idx + 1} title must be at least ${WORK_CHECKLIST_POLICY.MIN_TITLE_LENGTH} characters.`
      );
    }

    let itemId = (raw.itemId || '').trim() || makeItemId('uo', idx, title);
    while (seenIds.has(itemId)) {
      itemId = `${itemId}_${idx + 1}`;
    }
    seenIds.add(itemId);

    const existing = existingMap?.get(itemId);
    const isProtected = existing?.protected ? true : Boolean(raw.protected);
    const required = isProtected ? true : Boolean(raw.required);

    return {
      itemId,
      title,
      description: raw.description
        ? sanitizeItemText(raw.description, WORK_CHECKLIST_POLICY.MAX_DESCRIPTION_LENGTH)
        : undefined,
      phase: raw.phase,
      required,
      protected: isProtected,
      startWorkGate: raw.phase === 'pre_work' ? Boolean(raw.startWorkGate) : false,
      evidenceRequirement:
        raw.phase === 'pre_work' && raw.startWorkGate && raw.evidenceRequirement !== 'none'
          ? 'note'
          : raw.evidenceRequirement,
      source: existing?.source ?? raw.source ?? 'unit_officer_custom',
      aiConfidence: existing?.aiConfidence ?? raw.aiConfidence,
      aiRationale: existing?.aiRationale ?? raw.aiRationale,
      order: idx + 1,
      status: existing?.status ?? 'pending',
      completedBy: existing?.completedBy,
      completedAt: existing?.completedAt,
      completionNotes: existing?.completionNotes,
      blockedReasonCode: existing?.blockedReasonCode,
      blockedReason: existing?.blockedReason,
      notApplicableReasonCode: existing?.notApplicableReasonCode,
      notApplicableReason: existing?.notApplicableReason,
      notApplicableReviewStatus: existing?.notApplicableReviewStatus ?? 'not_required',
      notApplicableReviewedBy: existing?.notApplicableReviewedBy,
      notApplicableReviewedAt: existing?.notApplicableReviewedAt,
      linkedEvidenceStorageIds: existing?.linkedEvidenceStorageIds ?? [],
      linkedBeforeStorageIds: existing?.linkedBeforeStorageIds ?? [],
      linkedAfterStorageIds: existing?.linkedAfterStorageIds ?? [],
      addedPostApproval: existing?.addedPostApproval,
      addedBy: existing?.addedBy,
      addedAt: existing?.addedAt,
    };
  });
}

async function authorizeChecklistViewer(ctx: any, userId: Id<'users'>, issue: any) {
  const user = await resolveAuthenticatedUser(ctx, userId);

  if (user.role === 'unit_officer') {
    const { officer } = await resolveApprovedUnitOfficer(ctx, userId);
    if (!isUnitOfficerInJurisdiction(officer, issue)) {
      throw new ConvexError('Unauthorized: issue is outside your assigned jurisdiction.');
    }
    return { user, role: 'unit_officer' as const, officer };
  }

  if (user.role === 'field_officer') {
    const { officer } = await resolveApprovedFieldOfficer(ctx, userId);
    if (!issue.assignedFieldOfficer || String(issue.assignedFieldOfficer) !== String(officer.userId)) {
      throw new ConvexError('Unauthorized: only the assigned Field Officer can view this checklist.');
    }
    return { user, role: 'field_officer' as const, officer };
  }

  if (user.role === 'city_admin') {
    const ca = await ctx.db
      .query('cityAdmins')
      .withIndex('by_user', (q: any) => q.eq('userId', user._id))
      .unique();
    if (!ca || String(ca.city).trim().toLowerCase() !== String(issue.city ?? '').trim().toLowerCase()) {
      throw new ConvexError('Unauthorized: issue is outside your city jurisdiction.');
    }
    return { user, role: 'city_admin' as const, officer: ca };
  }

  if (user.role === 'admin') {
    return { user, role: 'admin' as const, officer: null };
  }

  throw new ConvexError('Unauthorized: Work Checklists are restricted to municipal operations personnel.');
}

export const getIssueChecklist = query({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
    workCycle: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) {
      throw new ConvexError('Issue not found.');
    }

    const viewer = await authorizeChecklistViewer(ctx, args.userId, issue);
    const workCycle = Math.max(1, Number(args.workCycle ?? resolveIssueWorkCycle(issue)));
    const checklist = await resolveActiveIssueChecklist(ctx, issue._id, workCycle);
    const [{ compliance }, resourceReadiness] = await Promise.all([
      evaluateIssueChecklistCompliance(ctx, { issue }),
      computeIssueResourceReadinessSummary(ctx, issue._id, workCycle),
    ]);

    const templateInfo =
      viewer.role === 'unit_officer' || viewer.role === 'admin' || viewer.role === 'city_admin'
        ? await resolveEffectiveTemplateForIssue(ctx, {
            category: issue.category,
            subCategory: extractIssueSubCategory(issue),
            priority: issue.priority,
            city: issue.city,
          })
        : null;

    // Load active dedicated checklistEvidence attachments with resolved thumbnail URLs + comment metrics
    const [rawChecklistEvidence, issueComments] = await Promise.all([
      checklist
        ? ctx.db
            .query('checklistEvidence')
            .withIndex('by_checklist', (q: any) => q.eq('checklistId', checklist._id))
            .collect()
        : Promise.resolve([]),
      ctx.db
        .query('evidenceComments')
        .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
        .collect(),
    ]);
    const activeChecklistEvidence = rawChecklistEvidence.filter((e: any) => e.status === 'active');

    const itemEvidence: Record<string, any[]> = {};
    const commentedItemIds = new Set<string>();
    const attentionItemIds = new Set<string>();
    for (const att of activeChecklistEvidence) {
      const url = await ctx.storage.getUrl(att.storageId);
      const visit = att.visitId ? await ctx.db.get(att.visitId) : null;
      const metrics = computeEvidenceCommentMetrics(issueComments, {
        storageId: String(att.storageId),
        attachmentId: String(att._id),
        checklistItemId: att.checklistItemId,
      });
      if (metrics.commentCount > 0) commentedItemIds.add(att.checklistItemId);
      if (
        metrics.latestAdvisoryStatus === 'clarification_requested' ||
        metrics.latestAdvisoryStatus === 'additional_evidence_requested'
      ) {
        attentionItemIds.add(att.checklistItemId);
      }
      const list = itemEvidence[att.checklistItemId] ?? [];
      list.push({
        ...att,
        imageUrl: url,
        visitPurpose: visit?.visitPurpose ?? null,
        visitCheckInTime: visit?.checkInTime ?? null,
        visitVerificationStatus: visit?.verificationStatus ?? null,
        commentCount: metrics.commentCount,
        unreadCommentCount: metrics.unreadCommentCount,
        advisoryStatus: metrics.latestAdvisoryStatus,
      });
      itemEvidence[att.checklistItemId] = list;
    }

    const totalComments = issueComments.length;
    const unreadComments = issueComments.filter(
      (c: any) => c.authorRole !== 'field_officer' && !c.readByFieldOfficerAt
    ).length;

    return {
      checklist,
      compliance,
      itemEvidence,
      checklistEvidenceCommentSummary: {
        totalComments,
        unreadComments,
        commentedItemsCount: commentedItemIds.size,
        attentionRequiredCount: attentionItemIds.size,
      },
      checklistRevision: checklist?.revision ?? 1,
      maxPhotosPerItem: WORK_CHECKLIST_POLICY.DEFAULT_MAX_PHOTOS_PER_ITEM,
      verificationEvidenceProvenance: issue.verificationEvidenceProvenance ?? [],
      templateInfo: templateInfo
        ? {
            templateId: templateInfo.templateId,
            templateVersion: templateInfo.templateVersion,
            templateName: templateInfo.templateName,
            sourceScope: templateInfo.sourceScope,
            defaultItemCount: templateInfo.items.length,
          }
        : null,
      workCycle,
      issueStatus: issue.status,
      reworkNote: issue.reworkNote ?? null,
      reworkReasons: issue.reworkReasons ?? [],
      advisoryReview: issue.checklistAdvisoryReview ?? null,
      resourceReadiness,
      blockedReasonCodes: CHECKLIST_BLOCKED_REASON_CODES,
      naReasonCodes: CHECKLIST_NA_REASON_CODES,
    };
  },
});

export const getIssueChecklistHistory = query({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
  },
  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) {
      throw new ConvexError('Issue not found.');
    }
    await authorizeChecklistViewer(ctx, args.userId, issue);

    const all = await ctx.db
      .query('issueChecklists')
      .withIndex('by_issue', (q: any) => q.eq('issueId', args.issueId))
      .collect();

    return all.sort((a: any, b: any) => {
      if ((b.workCycle ?? 1) !== (a.workCycle ?? 1)) {
        return (b.workCycle ?? 1) - (a.workCycle ?? 1);
      }
      return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
    });
  },
});

export const getChecklistCompliance = query({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
    visitOutcome: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) {
      throw new ConvexError('Issue not found.');
    }
    await authorizeChecklistViewer(ctx, args.userId, issue);

    const { compliance } = await evaluateIssueChecklistCompliance(ctx, {
      issue,
      visitOutcome: args.visitOutcome,
    });
    return compliance;
  },
});

export const getChecklistContextForAiInternal = internalQuery({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
  },
  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) {
      throw new ConvexError('Issue not found.');
    }

    const { user, officer } = await resolveApprovedUnitOfficer(ctx, args.userId);
    if (!isUnitOfficerInJurisdiction(officer, issue)) {
      throw new ConvexError('Unauthorized: issue is outside your assigned jurisdiction.');
    }

    const workCycle = resolveIssueWorkCycle(issue);
    const existingChecklist = await resolveActiveIssueChecklist(ctx, issue._id, workCycle);

    if (
      existingChecklist &&
      existingChecklist.status !== 'draft' &&
      existingChecklist.status !== 'rework_required'
    ) {
      throw new ConvexError(
        'Cannot regenerate draft checklist once approved or in progress. Use controlled post-approval amendment instead.'
      );
    }

    const cycleChecklists = await ctx.db
      .query('issueChecklists')
      .withIndex('by_issue_cycle', (q: any) => q.eq('issueId', issue._id).eq('workCycle', workCycle))
      .collect();

    const totalAttempts = cycleChecklists.reduce(
      (max: number, c: any) => Math.max(max, Number(c.generationAttempts ?? 0)),
      0
    );
    const latestGenAt = cycleChecklists.reduce(
      (max: number, c: any) => Math.max(max, Number(c.lastGeneratedAt ?? 0)),
      0
    );

    const effectiveTemplate = await resolveEffectiveTemplateForIssue(ctx, {
      category: issue.category,
      subCategory: extractIssueSubCategory(issue),
      priority: issue.priority,
      city: issue.city,
    });

    const fingerprint = buildChecklistGenerationFingerprint({
      category: issue.category,
      subCategory: extractIssueSubCategory(issue),
      priority: issue.priority,
      title: issue.title,
      description: issue.description,
      workCycle,
      templateId: effectiveTemplate.templateId ? String(effectiveTemplate.templateId) : 'builtin',
      templateVersion: effectiveTemplate.templateVersion,
    });

    let previousCycleChecklist = null;
    if (workCycle > 1) {
      previousCycleChecklist = await resolveActiveIssueChecklist(ctx, issue._id, workCycle - 1);
    }

    // Minimal sanitized issue metadata ONLY (zero citizen/officer PII, zero GPS coords, zero private messages)
    return {
      issueId: issue._id,
      issueCode: issue.issueCode,
      city: issue.city,
      department: issue.department,
      category: normalizeCategoryKey(issue.category),
      subCategory: extractIssueSubCategory(issue) ?? null,
      priority: issue.priority ?? 'medium',
      status: issue.status,
      workCycle,
      sanitizedTitle: sanitizeTextForAiPrompt(issue.title, 140),
      sanitizedDescription: sanitizeTextForAiPrompt(issue.description, 350),
      sanitizedReworkNote: issue.reworkNote ? sanitizeTextForAiPrompt(issue.reworkNote, 240) : null,
      reworkReasons: Array.isArray(issue.reworkReasons) ? issue.reworkReasons : [],
      photoUrls: Array.isArray(issue.photos) ? issue.photos.slice(0, 2) : [],
      effectiveTemplate,
      fingerprint,
      existingDraft: existingChecklist,
      generationAttempts: totalAttempts,
      lastGeneratedAt: latestGenAt,
      requestedByUserId: user._id,
      previousCycleIncompleteItems: previousCycleChecklist
        ? (previousCycleChecklist.items ?? [])
            .filter((item: any) => item.status !== 'completed')
            .map((item: any) => ({
              title: sanitizeTextForAiPrompt(item.title, 100),
              phase: item.phase,
              status: item.status,
            }))
        : [],
    };
  },
});

export const getAdvisoryReviewContextInternal = internalQuery({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
  },
  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) throw new ConvexError('Issue not found.');

    const { user, officer } = await resolveApprovedUnitOfficer(ctx, args.userId);
    if (!isUnitOfficerInJurisdiction(officer, issue)) {
      throw new ConvexError('Unauthorized: issue is outside your assigned jurisdiction.');
    }

    const checklist = await resolveActiveIssueChecklist(ctx, issue._id);
    if (!checklist) {
      throw new ConvexError('No active work checklist found for this issue.');
    }

    return {
      issueId: issue._id,
      issueCode: issue.issueCode,
      category: normalizeCategoryKey(issue.category),
      subCategory: extractIssueSubCategory(issue) ?? null,
      priority: issue.priority,
      sanitizedTitle: sanitizeTextForAiPrompt(issue.title, 140),
      sanitizedDescription: sanitizeTextForAiPrompt(issue.description, 260),
      checklistStatus: checklist.status,
      itemsSummary: (checklist.items ?? []).map((item: any) => ({
        title: item.title,
        phase: item.phase,
        required: Boolean(item.required),
        status: item.status,
        evidenceRequirement: item.evidenceRequirement,
        hasNotes: Boolean(item.completionNotes && item.completionNotes.trim()),
        linkedPhotoCount:
          (item.linkedBeforeStorageIds?.length ?? 0) +
          (item.linkedAfterStorageIds?.length ?? 0) +
          (item.linkedEvidenceStorageIds?.length ?? 0),
        blockedReason: item.blockedReason ?? null,
        naStatus: item.notApplicableReviewStatus ?? 'not_required',
      })),
      beforePhotoCount: Array.isArray(issue.beforePhotos) ? issue.beforePhotos.length : 0,
      afterPhotoCount: Array.isArray(issue.afterPhotos) ? issue.afterPhotos.length : 0,
      requestedBy: user._id,
    };
  },
});

export const saveAdvisoryReviewInternal = internalMutation({
  args: {
    issueId: v.id('issues'),
    requestedBy: v.id('users'),
    summary: v.string(),
    overallReadiness: v.union(
      v.literal('ready_for_review'),
      v.literal('needs_attention'),
      v.literal('incomplete_evidence')
    ),
    concerns: v.array(v.string()),
    model: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) return;
    await ctx.db.patch(args.issueId, {
      checklistAdvisoryReview: {
        summary: sanitizeItemText(args.summary, 320),
        overallReadiness: args.overallReadiness,
        concerns: args.concerns.slice(0, 6).map((c) => sanitizeItemText(c, 160)),
        model: args.model,
        reviewedAt: Date.now(),
        requestedBy: args.requestedBy,
      },
    });
  },
});

export const saveGeneratedChecklistDraftInternal = internalMutation({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
    workCycle: v.number(),
    templateId: v.optional(v.id('checklistTemplates')),
    templateVersion: v.optional(v.number()),
    generationSource: v.union(
      v.literal('template'),
      v.literal('ai_plus_template'),
      v.literal('unit_officer_manual'),
      v.literal('rework_carry_forward')
    ),
    aiModel: v.optional(v.string()),
    aiPromptVersion: v.optional(v.string()),
    generationFingerprint: v.string(),
    generationAttempts: v.number(),
    aiFallbackUsed: v.boolean(),
    aiFallbackReason: v.optional(v.string()),
    items: v.array(v.any()),
  },
  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) throw new ConvexError('Issue not found.');

    const existingSameCycle = await ctx.db
      .query('issueChecklists')
      .withIndex('by_issue_cycle', (q: any) =>
        q.eq('issueId', args.issueId).eq('workCycle', args.workCycle)
      )
      .collect();

    const approvedAlready = existingSameCycle.find(
      (c: any) => c.status !== 'draft' && c.status !== 'superseded' && c.status !== 'rework_required'
    );
    if (approvedAlready) {
      return approvedAlready;
    }

    const now = Date.now();
    for (const prevDraft of existingSameCycle) {
      if (prevDraft.status === 'draft') {
        await ctx.db.patch(prevDraft._id, {
          status: 'superseded',
          supersededReason: 'Regenerated new draft checklist',
          updatedAt: now,
        });
      }
    }

    const checklistId = await ctx.db.insert('issueChecklists', {
      issueId: args.issueId,
      workCycle: args.workCycle,
      category: normalizeCategoryKey(issue.category),
      subCategory: extractIssueSubCategory(issue),
      templateId: args.templateId,
      templateVersion: args.templateVersion,
      generationSource: args.generationSource,
      aiModel: args.aiModel,
      aiPromptVersion: args.aiPromptVersion,
      generationFingerprint: args.generationFingerprint,
      generationAttempts: args.generationAttempts,
      lastGeneratedAt: now,
      aiFallbackUsed: args.aiFallbackUsed,
      aiFallbackReason: args.aiFallbackReason,
      status: 'draft',
      items: args.items,
      createdBy: args.userId,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(issue._id, {
      activeChecklistId: checklistId,
      workChecklistPolicyApplied: true,
    });

    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: args.userId,
      performerRole: 'unit_officer',
      action: args.aiFallbackUsed ? 'checklist_draft_template_fallback' : 'checklist_draft_generated',
      actionCategory: 'verification',
      newValue: {
        checklistId: String(checklistId),
        generationSource: args.generationSource,
        itemCount: args.items.length,
        aiModel: args.aiModel ?? null,
        aiFallbackUsed: args.aiFallbackUsed,
      },
      description: `Generated work checklist draft for issue ${issue.issueCode} (${args.items.length} tasks).`,
    });

    return await ctx.db.get(checklistId);
  },
});

export const createChecklistFromTemplate = mutation({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
    includeCarryForwardFromPriorCycle: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedUnitOfficer(ctx, args.userId);
    const issue = await ctx.db.get(args.issueId);
    if (!issue) throw new ConvexError('Issue not found.');

    if (!isUnitOfficerInJurisdiction(officer, issue)) {
      throw new ConvexError('Unauthorized: issue is outside your assigned jurisdiction.');
    }

    const workCycle = resolveIssueWorkCycle(issue);
    const existing = await resolveActiveIssueChecklist(ctx, issue._id, workCycle);
    if (existing && existing.status !== 'draft') {
      throw new ConvexError('An approved or active work checklist already exists for this work cycle.');
    }

    const effectiveTemplate = await resolveEffectiveTemplateForIssue(ctx, {
      category: issue.category,
      subCategory: extractIssueSubCategory(issue),
      priority: issue.priority,
      city: issue.city,
    });

    let items = templateItemsToIssueItems(
      effectiveTemplate.items,
      effectiveTemplate.sourceScope === 'city' ? 'city_template' : 'system_template'
    );

    let generationSource: 'template' | 'rework_carry_forward' = 'template';

    if (args.includeCarryForwardFromPriorCycle && workCycle > 1) {
      const prior = await resolveActiveIssueChecklist(ctx, issue._id, workCycle - 1);
      if (prior && Array.isArray(prior.items)) {
        const carryItems: IssueChecklistItemRecord[] = prior.items
          .filter((item: any) => item.status !== 'completed')
          .slice(0, 4)
          .map((item: any, idx: number) => ({
            itemId: makeItemId('rwk', idx, item.title),
            title: item.title,
            description: item.description,
            phase: item.phase,
            required: true,
            protected: Boolean(item.protected),
            startWorkGate: item.phase === 'pre_work' ? Boolean(item.startWorkGate) : false,
            evidenceRequirement: item.evidenceRequirement,
            source: 'rework',
            order: items.length + idx + 1,
            status: 'pending',
            notApplicableReviewStatus: 'not_required',
            linkedEvidenceStorageIds: [],
            linkedBeforeStorageIds: [],
            linkedAfterStorageIds: [],
          }));
        const existingTitles = new Set(items.map((i) => i.title.toLowerCase().trim()));
        for (const carry of carryItems) {
          if (items.length >= WORK_CHECKLIST_POLICY.MAX_ITEMS_PER_CHECKLIST) break;
          if (!existingTitles.has(carry.title.toLowerCase().trim())) {
            items.push(carry);
          }
        }
        generationSource = 'rework_carry_forward';
      }
    }

    const now = Date.now();
    if (existing && existing.status === 'draft') {
      await ctx.db.patch(existing._id, {
        status: 'superseded',
        supersededReason: 'Replaced by template baseline checklist',
        updatedAt: now,
      });
    }

    const checklistId = await ctx.db.insert('issueChecklists', {
      issueId: issue._id,
      workCycle,
      category: normalizeCategoryKey(issue.category),
      subCategory: extractIssueSubCategory(issue),
      templateId: effectiveTemplate.templateId ?? undefined,
      templateVersion: effectiveTemplate.templateVersion,
      generationSource,
      generationFingerprint: buildChecklistGenerationFingerprint({
        category: issue.category,
        subCategory: extractIssueSubCategory(issue),
        priority: issue.priority,
        title: issue.title,
        description: issue.description,
        workCycle,
        templateId: effectiveTemplate.templateId ? String(effectiveTemplate.templateId) : 'builtin',
        templateVersion: effectiveTemplate.templateVersion,
      }),
      aiFallbackUsed: false,
      status: 'draft',
      items: items.map((item, idx) => ({ ...item, order: idx + 1 })),
      createdBy: user._id,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(issue._id, {
      activeChecklistId: checklistId,
      workChecklistPolicyApplied: true,
    });

    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: user._id,
      performerRole: 'unit_officer',
      action: 'checklist_created_from_template',
      actionCategory: 'verification',
      newValue: {
        checklistId: String(checklistId),
        templateName: effectiveTemplate.templateName,
        itemCount: items.length,
        generationSource,
      },
      description: `Created work checklist draft from template "${effectiveTemplate.templateName}" for issue ${issue.issueCode}.`,
    });

    return await ctx.db.get(checklistId);
  },
});

export const updateChecklistDraft = mutation({
  args: {
    userId: v.id('users'),
    checklistId: v.id('issueChecklists'),
    items: v.array(checklistItemInputValidator),
  },
  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedUnitOfficer(ctx, args.userId);
    const checklist = await ctx.db.get(args.checklistId);
    if (!checklist) throw new ConvexError('Work checklist not found.');

    const issue = await ctx.db.get(checklist.issueId);
    if (!issue) throw new ConvexError('Issue not found.');
    if (!isUnitOfficerInJurisdiction(officer, issue)) {
      throw new ConvexError('Unauthorized: issue is outside your assigned jurisdiction.');
    }

    if (checklist.status !== 'draft') {
      throw new ConvexError(
        'Only draft checklists can be edited freely. Use post-approval amendment for approved checklists.'
      );
    }

    const existingMap = new Map<string, IssueChecklistItemRecord>(
      (checklist.items ?? []).map((item: IssueChecklistItemRecord) => [item.itemId, item])
    );
    const normalizedItems = normalizeEditableItems(args.items, existingMap);
    validateProtectedItemsPreserved(checklist.items ?? [], normalizedItems);

    const now = Date.now();
    await ctx.db.patch(checklist._id, {
      items: normalizedItems,
      updatedAt: now,
    });

    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: user._id,
      performerRole: 'unit_officer',
      action: 'checklist_draft_updated',
      actionCategory: 'verification',
      oldValue: { itemCount: checklist.items?.length ?? 0 },
      newValue: { itemCount: normalizedItems.length },
      description: `Unit Officer updated draft work checklist for issue ${issue.issueCode} (${normalizedItems.length} items).`,
    });

    return await ctx.db.get(checklist._id);
  },
});

export const approveIssueChecklist = mutation({
  args: {
    userId: v.id('users'),
    checklistId: v.id('issueChecklists'),
    approvalNotes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedUnitOfficer(ctx, args.userId);
    const checklist = await ctx.db.get(args.checklistId);
    if (!checklist) throw new ConvexError('Work checklist not found.');

    const issue = await ctx.db.get(checklist.issueId);
    if (!issue) throw new ConvexError('Issue not found.');
    if (!isUnitOfficerInJurisdiction(officer, issue)) {
      throw new ConvexError('Unauthorized: issue is outside your assigned jurisdiction.');
    }

    if (['resolved', 'closed', 'withdrawn', 'rejected'].includes(String(issue.status).toLowerCase())) {
      throw new ConvexError(`Cannot approve checklist when issue status is "${issue.status}".`);
    }

    const workCycle = resolveIssueWorkCycle(issue);
    if ((checklist.workCycle ?? 1) !== workCycle) {
      throw new ConvexError('Cannot approve a stale checklist from an earlier work cycle.');
    }

    if (checklist.status === 'approved' || checklist.status === 'in_progress') {
      return checklist;
    }
    if (checklist.status !== 'draft') {
      throw new ConvexError(`Checklist in status "${checklist.status}" cannot be approved.`);
    }

    const items = checklist.items ?? [];
    if (items.length < WORK_CHECKLIST_POLICY.MIN_ITEMS_PER_CHECKLIST) {
      throw new ConvexError(
        `Checklist must contain at least ${WORK_CHECKLIST_POLICY.MIN_ITEMS_PER_CHECKLIST} tasks before approval.`
      );
    }

    const now = Date.now();
    const notes = args.approvalNotes ? sanitizeItemText(args.approvalNotes, 240) : undefined;

    await ctx.db.patch(checklist._id, {
      status: 'approved',
      approvedBy: user._id,
      approvedAt: now,
      approvalNotes: notes,
      updatedAt: now,
    });

    await ctx.db.patch(issue._id, {
      activeChecklistId: checklist._id,
      workChecklistPolicyApplied: true,
    });

    await ctx.db.insert('issueUpdates', {
      issueId: issue._id,
      status: issue.status,
      comment: `Unit Officer approved the Work Checklist (${items.length} tasks, ${
        items.filter((i: any) => i.required).length
      } mandatory) for Work Cycle #${workCycle}.`,
      updatedBy: user._id,
      role: 'unit_officer',
      attachments: [],
      scope: 'officer',
      createdAt: now,
    });

    if (issue.assignedFieldOfficer) {
      await ctx.db.insert('notifications', {
        userId: String(issue.assignedFieldOfficer),
        issueId: issue._id,
        title: `Work Checklist Approved - ${issue.issueCode}`,
        message: `Unit Officer approved the ${items.length}-item Work Checklist for "${issue.title}" (${issue.issueCode}). Review safety gates and required evidence before proceeding.`,
        type: 'checklist_approved',
        read: false,
        createdAt: now,
      });
    }

    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: user._id,
      performerRole: 'unit_officer',
      action: 'checklist_approved',
      actionCategory: 'verification',
      newValue: {
        checklistId: String(checklist._id),
        workCycle,
        itemCount: items.length,
        mandatoryCount: items.filter((i: any) => i.required).length,
      },
      description: `Unit Officer approved work checklist for issue ${issue.issueCode}.`,
    });

    return await ctx.db.get(checklist._id);
  },
});

export const amendApprovedChecklist = mutation({
  args: {
    userId: v.id('users'),
    checklistId: v.id('issueChecklists'),
    reason: v.string(),
    addItems: v.optional(v.array(checklistItemInputValidator)),
    markItemNotApplicableDecision: v.optional(
      v.object({
        itemId: v.string(),
        decision: v.union(v.literal('approved'), v.literal('rejected')),
        reviewNote: v.optional(v.string()),
      })
    ),
  },
  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedUnitOfficer(ctx, args.userId);
    const checklist = await ctx.db.get(args.checklistId);
    if (!checklist) throw new ConvexError('Work checklist not found.');

    const issue = await ctx.db.get(checklist.issueId);
    if (!issue) throw new ConvexError('Issue not found.');
    if (!isUnitOfficerInJurisdiction(officer, issue)) {
      throw new ConvexError('Unauthorized: issue is outside your assigned jurisdiction.');
    }

    if (!['approved', 'in_progress', 'submitted'].includes(checklist.status)) {
      throw new ConvexError(
        `Controlled amendment is only available on approved/active checklists (current: "${checklist.status}").`
      );
    }

    const reason = args.reason.trim();
    if (reason.length < WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH) {
      throw new ConvexError(
        `Amendment reason must be at least ${WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH} characters.`
      );
    }

    const now = Date.now();
    let updatedItems: IssueChecklistItemRecord[] = [...(checklist.items ?? [])];
    const changeSummaries: string[] = [];

    if (args.markItemNotApplicableDecision) {
      const dec = args.markItemNotApplicableDecision;
      const targetIdx = updatedItems.findIndex((i) => i.itemId === dec.itemId);
      if (targetIdx === -1) {
        throw new ConvexError('Checklist item not found for N/A authorization.');
      }
      const target = updatedItems[targetIdx];
      if (target.protected && dec.decision === 'approved') {
        throw new ConvexError(
          `Protected safety item "${target.title}" cannot be waived via Not Applicable.`
        );
      }
      updatedItems[targetIdx] = {
        ...target,
        notApplicableReviewStatus: dec.decision,
        notApplicableReviewedBy: String(user._id),
        notApplicableReviewedAt: now,
        status: dec.decision === 'approved' ? 'not_applicable' : 'pending',
        completionNotes: dec.reviewNote
          ? sanitizeItemText(dec.reviewNote, WORK_CHECKLIST_POLICY.MAX_NOTES_LENGTH)
          : target.completionNotes,
      };
      changeSummaries.push(
        `${dec.decision === 'approved' ? 'Approved' : 'Rejected'} N/A request for "${target.title}"`
      );
    }

    if (args.addItems && args.addItems.length > 0) {
      if (
        updatedItems.length + args.addItems.length >
        WORK_CHECKLIST_POLICY.MAX_ITEMS_PER_CHECKLIST
      ) {
        throw new ConvexError(
          `Adding ${args.addItems.length} task(s) would exceed the ${WORK_CHECKLIST_POLICY.MAX_ITEMS_PER_CHECKLIST}-item checklist limit.`
        );
      }

      args.addItems.forEach((raw, idx) => {
        const title = sanitizeItemText(raw.title, WORK_CHECKLIST_POLICY.MAX_TITLE_LENGTH);
        if (title.length < WORK_CHECKLIST_POLICY.MIN_TITLE_LENGTH) {
          throw new ConvexError('Added amendment task title is too short.');
        }
        updatedItems.push({
          itemId: makeItemId('amd', updatedItems.length + idx, title),
          title,
          description: raw.description
            ? sanitizeItemText(raw.description, WORK_CHECKLIST_POLICY.MAX_DESCRIPTION_LENGTH)
            : undefined,
          phase: raw.phase,
          required: Boolean(raw.required),
          protected: false,
          startWorkGate: false,
          evidenceRequirement: raw.evidenceRequirement,
          source: 'unit_officer_custom',
          order: updatedItems.length + 1,
          status: 'pending',
          notApplicableReviewStatus: 'not_required',
          linkedEvidenceStorageIds: [],
          linkedBeforeStorageIds: [],
          linkedAfterStorageIds: [],
          addedPostApproval: true,
          addedBy: String(user._id),
          addedAt: now,
        });
      });
      changeSummaries.push(`Added ${args.addItems.length} post-approval task(s)`);
    }

    if (changeSummaries.length === 0) {
      throw new ConvexError('No amendment changes were provided.');
    }

    const summary = changeSummaries.join('; ');
    const history = Array.isArray(checklist.amendmentHistory) ? checklist.amendmentHistory : [];

    // Re-open submitted status back to in_progress if a task was added or N/A rejected
    const nextChecklistStatus =
      checklist.status === 'submitted' &&
      (Boolean(args.addItems?.length) || args.markItemNotApplicableDecision?.decision === 'rejected')
        ? 'in_progress'
        : checklist.status;

    await ctx.db.patch(checklist._id, {
      status: nextChecklistStatus,
      items: updatedItems.map((i, idx) => ({ ...i, order: idx + 1 })),
      amendmentHistory: [
        ...history,
        {
          amendedBy: user._id,
          amendedAt: now,
          reason,
          summary,
        },
      ],
      updatedAt: now,
    });

    if (issue.assignedFieldOfficer) {
      await ctx.db.insert('notifications', {
        userId: String(issue.assignedFieldOfficer),
        issueId: issue._id,
        title: `Work Checklist Updated - ${issue.issueCode}`,
        message: `Unit Officer updated the Work Checklist for ${issue.issueCode}: ${summary}. Reason: ${reason}`,
        type: 'checklist_amended',
        read: false,
        createdAt: now,
      });
    }

    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: user._id,
      performerRole: 'unit_officer',
      action: 'checklist_amended',
      actionCategory: 'verification',
      reason,
      newValue: { summary, itemCount: updatedItems.length },
      description: `Unit Officer amended work checklist for ${issue.issueCode}: ${summary}.`,
    });

    return await ctx.db.get(checklist._id);
  },
});

async function assertFieldOfficerChecklistExecutionAllowed(
  ctx: any,
  issue: any,
  user: any,
  officer: any,
  targetItem: IssueChecklistItemRecord
) {
  const visitCompliance = await evaluateIssueVisitCompliance(ctx, {
    issue,
    officerUserId: user._id,
    officerProfileId: officer._id,
  });

  if (visitCompliance.hasPendingExceptionReview || visitCompliance.hasRejectedExceptionReview) {
    throw new ConvexError(
      visitCompliance.actions.startWork.message ||
        'Site check-in location exception must be approved before executing checklist items.'
    );
  }

  if (targetItem.phase === 'pre_work') {
    if (!visitCompliance.hasActiveVisit) {
      throw new ConvexError(
        'Check in at the issue site before updating Pre-Work checklist items.'
      );
    }
    return visitCompliance;
  }

  // Work execution & post-work items require an eligible active work visit
  if (!visitCompliance.actions.uploadEvidence.allowed) {
    throw new ConvexError(
      visitCompliance.actions.uploadEvidence.message ||
        'An active verified work visit (Start Work / Continue Work / Rework) is required to update execution checklist tasks.'
    );
  }

  return visitCompliance;
}

export const updateChecklistItemProgress = mutation({
  args: {
    userId: v.id('users'),
    checklistId: v.id('issueChecklists'),
    itemId: v.string(),
    status: v.union(
      v.literal('pending'),
      v.literal('completed'),
      v.literal('blocked'),
      v.literal('not_applicable')
    ),
    completionNotes: v.optional(v.string()),
    blockedReasonCode: v.optional(v.string()),
    blockedReason: v.optional(v.string()),
    notApplicableReasonCode: v.optional(v.string()),
    notApplicableReason: v.optional(v.string()),
    linkedBeforeStorageIds: v.optional(v.array(v.string())),
    linkedAfterStorageIds: v.optional(v.array(v.string())),
    linkedEvidenceStorageIds: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const checklist = await ctx.db.get(args.checklistId);
    if (!checklist) throw new ConvexError('Work checklist not found.');

    const issue = await ctx.db.get(checklist.issueId);
    if (!issue) throw new ConvexError('Issue not found.');

    if (!issue.assignedFieldOfficer || String(issue.assignedFieldOfficer) !== String(officer.userId)) {
      throw new ConvexError('Unauthorized: this issue is not assigned to you.');
    }

    if (!['approved', 'in_progress'].includes(checklist.status)) {
      throw new ConvexError(
        `Checklist tasks cannot be updated while checklist status is "${checklist.status}".`
      );
    }

    const items: IssueChecklistItemRecord[] = [...(checklist.items ?? [])];
    const idx = items.findIndex((i) => i.itemId === args.itemId);
    if (idx === -1) {
      throw new ConvexError('Checklist item not found.');
    }
    const targetItem = items[idx];

    await assertFieldOfficerChecklistExecutionAllowed(ctx, issue, user, officer, targetItem);

    const now = Date.now();
    const notes = args.completionNotes
      ? sanitizeItemText(args.completionNotes, WORK_CHECKLIST_POLICY.MAX_NOTES_LENGTH)
      : targetItem.completionNotes;

    const nextItem: IssueChecklistItemRecord = {
      ...targetItem,
      status: args.status,
      completionNotes: notes,
    };

    if (args.linkedBeforeStorageIds !== undefined) {
      const allowedBefore = new Set((issue.beforePhotos ?? []).map(String));
      for (const sid of args.linkedBeforeStorageIds) {
        if (!allowedBefore.has(String(sid))) {
          throw new ConvexError('Linked before-photo must be uploaded through verified issue evidence first.');
        }
      }
      nextItem.linkedBeforeStorageIds = Array.from(new Set(args.linkedBeforeStorageIds.map(String)));
    }

    if (args.linkedAfterStorageIds !== undefined) {
      const allowedAfter = new Set((issue.afterPhotos ?? []).map(String));
      for (const sid of args.linkedAfterStorageIds) {
        if (!allowedAfter.has(String(sid))) {
          throw new ConvexError('Linked after-photo must be uploaded through verified issue evidence first.');
        }
      }
      nextItem.linkedAfterStorageIds = Array.from(new Set(args.linkedAfterStorageIds.map(String)));
    }

    if (args.linkedEvidenceStorageIds !== undefined) {
      const allowedAll = new Set([
        ...(issue.beforePhotos ?? []).map(String),
        ...(issue.afterPhotos ?? []).map(String),
      ]);
      for (const sid of args.linkedEvidenceStorageIds) {
        if (!allowedAll.has(String(sid))) {
          throw new ConvexError('Linked evidence file must belong to this issue.');
        }
      }
      nextItem.linkedEvidenceStorageIds = Array.from(new Set(args.linkedEvidenceStorageIds.map(String)));
    }

    if (args.status === 'completed') {
      if (targetItem.evidenceRequirement === 'note') {
        if (!notes || notes.trim().length < WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH) {
          throw new ConvexError(
            `This task requires a completion note (at least ${WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH} characters).`
          );
        }
      }
      if (
        (targetItem.evidenceRequirement === 'before_photo' ||
          targetItem.evidenceRequirement === 'after_photo' ||
          targetItem.evidenceRequirement === 'both') &&
        !doesItemHaveRequiredEvidence(
          nextItem,
          (issue.beforePhotos ?? []).map(String),
          (issue.afterPhotos ?? []).map(String)
        )
      ) {
        throw new ConvexError('Photographic evidence is required to complete this checklist item.');
      }

      // Guard against unfinished/pending in-flight uploads on this item
      const pendingUploads = await ctx.db
        .query('issueEvidence')
        .withIndex('by_checklist_item', (q: any) =>
          q.eq('checklistId', checklist._id).eq('checklistItemId', targetItem.itemId)
        )
        .collect();
      if (
        pendingUploads.some((u: any) => u.uploadStatus === 'authorized') &&
        !doesItemHaveRequiredEvidence(nextItem)
      ) {
        throw new ConvexError(
          'A photograph upload is still in progress or failed. Finish uploading before completing this item.'
        );
      }

      nextItem.completedBy = String(user._id);
      nextItem.completedAt = now;
      nextItem.blockedReasonCode = undefined;
      nextItem.blockedReason = undefined;
      nextItem.notApplicableReviewStatus = 'not_required';
    } else if (args.status === 'blocked') {
      const code = args.blockedReasonCode?.trim();
      const reason = args.blockedReason?.trim() ?? '';
      if (!code || reason.length < WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH) {
        throw new ConvexError(
          `Blocked status requires a reason code and explanation (at least ${WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH} characters).`
        );
      }
      nextItem.blockedReasonCode = code;
      nextItem.blockedReason = sanitizeItemText(reason, WORK_CHECKLIST_POLICY.MAX_REASON_LENGTH);
      nextItem.completedBy = undefined;
      nextItem.completedAt = undefined;
    } else if (args.status === 'not_applicable') {
      if (targetItem.protected) {
        throw new ConvexError(
          `Protected safety item "${targetItem.title}" cannot be marked Not Applicable by Field Officer.`
        );
      }
      const code = args.notApplicableReasonCode?.trim();
      const reason = args.notApplicableReason?.trim() ?? '';
      if (!code || reason.length < WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH) {
        throw new ConvexError(
          `Not Applicable request requires a reason code and justification (at least ${WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH} characters).`
        );
      }
      nextItem.notApplicableReasonCode = code;
      nextItem.notApplicableReason = sanitizeItemText(reason, WORK_CHECKLIST_POLICY.MAX_REASON_LENGTH);
      nextItem.notApplicableReviewStatus = targetItem.required ? 'pending' : 'approved';
      nextItem.completedBy = undefined;
      nextItem.completedAt = undefined;
    } else {
      // pending
      nextItem.completedBy = undefined;
      nextItem.completedAt = undefined;
      nextItem.blockedReasonCode = undefined;
      nextItem.blockedReason = undefined;
      nextItem.notApplicableReviewStatus = 'not_required';
    }

    items[idx] = nextItem;

    const nextChecklistStatus = checklist.status === 'approved' ? 'in_progress' : checklist.status;

    await ctx.db.patch(checklist._id, {
      status: nextChecklistStatus,
      items,
      updatedAt: now,
    });

    // Selective notifications & audit: avoid notification spam on normal completions
    if (args.status === 'blocked' && issue.assignedUnitOfficer) {
      await ctx.db.insert('notifications', {
        userId: String(issue.assignedUnitOfficer),
        issueId: issue._id,
        title: `Checklist Item Blocked - ${issue.issueCode}`,
        message: `Field Officer reported blocker on "${targetItem.title}" for ${issue.issueCode}: ${nextItem.blockedReason}`,
        type: 'checklist_item_blocked',
        read: false,
        createdAt: now,
      });
      await auditIssueActionMobile(ctx, {
        issue,
        performedByUserId: user._id,
        performerRole: 'field_officer',
        action: 'checklist_item_blocked',
        actionCategory: 'verification',
        reason: nextItem.blockedReason,
        newValue: { itemId: targetItem.itemId, code: nextItem.blockedReasonCode },
        description: `Checklist item "${targetItem.title}" marked Blocked on ${issue.issueCode}.`,
      });
    } else if (
      args.status === 'not_applicable' &&
      nextItem.notApplicableReviewStatus === 'pending' &&
      issue.assignedUnitOfficer
    ) {
      await ctx.db.insert('notifications', {
        userId: String(issue.assignedUnitOfficer),
        issueId: issue._id,
        title: `Checklist N/A Request - ${issue.issueCode}`,
        message: `Field Officer requested N/A exemption for "${targetItem.title}" on ${issue.issueCode}. Review and approve/reject in Work Checklist.`,
        type: 'checklist_na_requested',
        read: false,
        createdAt: now,
      });
      await auditIssueActionMobile(ctx, {
        issue,
        performedByUserId: user._id,
        performerRole: 'field_officer',
        action: 'checklist_item_na_requested',
        actionCategory: 'verification',
        reason: nextItem.notApplicableReason,
        newValue: { itemId: targetItem.itemId, code: nextItem.notApplicableReasonCode },
        description: `Checklist item "${targetItem.title}" N/A exemption requested on ${issue.issueCode}.`,
      });
    }

    const updatedChecklist = await ctx.db.get(checklist._id);
    const { compliance } = await evaluateIssueChecklistCompliance(ctx, { issue });

    return {
      checklist: updatedChecklist,
      compliance,
    };
  },
});

export const attachChecklistItemEvidence = mutation({
  args: {
    userId: v.id('users'),
    checklistId: v.id('issueChecklists'),
    itemId: v.string(),
    evidenceType: v.union(v.literal('before'), v.literal('after')),
    storageId: v.string(),
  },
  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const checklist = await ctx.db.get(args.checklistId);
    if (!checklist) throw new ConvexError('Work checklist not found.');

    const issue = await ctx.db.get(checklist.issueId);
    if (!issue) throw new ConvexError('Issue not found.');
    if (!issue.assignedFieldOfficer || String(issue.assignedFieldOfficer) !== String(officer.userId)) {
      throw new ConvexError('Unauthorized: issue is not assigned to you.');
    }

    const items: IssueChecklistItemRecord[] = [...(checklist.items ?? [])];
    const idx = items.findIndex((i) => i.itemId === args.itemId);
    if (idx === -1) throw new ConvexError('Checklist item not found.');

    await assertFieldOfficerChecklistExecutionAllowed(ctx, issue, user, officer, items[idx]);

    const allowedList =
      args.evidenceType === 'before'
        ? (issue.beforePhotos ?? []).map(String)
        : (issue.afterPhotos ?? []).map(String);

    if (!allowedList.includes(String(args.storageId))) {
      throw new ConvexError(
        `Photo must be uploaded and attached as "${args.evidenceType}" evidence on this issue first.`
      );
    }

    const item = items[idx];
    const beforeIds = new Set((item.linkedBeforeStorageIds ?? []).map(String));
    const afterIds = new Set((item.linkedAfterStorageIds ?? []).map(String));
    const allIds = new Set((item.linkedEvidenceStorageIds ?? []).map(String));

    if (args.evidenceType === 'before') {
      beforeIds.add(String(args.storageId));
    } else {
      afterIds.add(String(args.storageId));
    }
    allIds.add(String(args.storageId));

    items[idx] = {
      ...item,
      linkedBeforeStorageIds: Array.from(beforeIds),
      linkedAfterStorageIds: Array.from(afterIds),
      linkedEvidenceStorageIds: Array.from(allIds),
    };

    await ctx.db.patch(checklist._id, {
      items,
      updatedAt: Date.now(),
    });

    return await ctx.db.get(checklist._id);
  },
});

async function assertChecklistAttachmentVisitEligible(
  ctx: any,
  issue: any,
  user: any,
  officer: any,
  targetItem?: IssueChecklistItemRecord | null
) {
  const visitCompliance = await evaluateIssueVisitCompliance(ctx, {
    issue,
    officerUserId: user._id,
    officerProfileId: officer._id,
  });

  if (visitCompliance.hasPendingExceptionReview || visitCompliance.hasRejectedExceptionReview) {
    throw new ConvexError(
      visitCompliance.actions.uploadEvidence.message ||
        'Site check-in location exception must be approved before attaching photographic evidence.'
    );
  }

  if (!visitCompliance.hasActiveVisit || !visitCompliance.activeVisit) {
    throw new ConvexError(
      'Site Check-In Required: Please check in at the issue location before attaching photographic evidence to this checklist item.'
    );
  }

  if (targetItem?.phase === 'pre_work') {
    // Pre-work checklist photo capture is permitted as soon as the Field Officer is checked in at the site,
    // prior to starting work (even while issue status is still "assigned").
    return visitCompliance;
  }

  if (!visitCompliance.actions.uploadEvidence.allowed) {
    throw new ConvexError(
      visitCompliance.actions.uploadEvidence.message ||
        'An active verified work visit (Start Work / Continue Work / Rework) is required to attach checklist evidence.'
    );
  }

  return visitCompliance;
}

function resolveDefaultClassForItemRequirement(
  req: ChecklistEvidenceRequirement,
  explicit?: EvidenceClassType
): EvidenceClassType {
  if (explicit) return explicit;
  if (req === 'before_photo') return 'before';
  if (req === 'after_photo') return 'after';
  return 'checklist';
}

export const authorizeChecklistEvidenceUpload = mutation({
  args: {
    userId: v.id('users'),
    checklistId: v.id('issueChecklists'),
    itemId: v.string(),
    evidenceSource: v.union(v.literal('camera'), v.literal('gallery')),
    evidenceType: v.optional(v.union(v.literal('before'), v.literal('after'), v.literal('checklist'))),
    caption: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const checklist = await ctx.db.get(args.checklistId);
    if (!checklist) throw new ConvexError('Work checklist not found.');

    const issue = await ctx.db.get(checklist.issueId);
    if (!issue) throw new ConvexError('Issue not found.');

    if (!issue.assignedFieldOfficer || String(issue.assignedFieldOfficer) !== String(officer.userId)) {
      throw new ConvexError('Unauthorized: this issue is not assigned to you.');
    }

    const normalizedStatus = String(issue.status ?? '').trim().toLowerCase();
    if (!['assigned', 'in_progress', 'rework_required', 'rework_requested', 'reopened'].includes(normalizedStatus)) {
      throw new ConvexError(
        `Checklist evidence cannot be uploaded while issue status is "${issue.status}".`
      );
    }

    if (!['approved', 'in_progress'].includes(checklist.status)) {
      throw new ConvexError(
        `Checklist must be Approved before uploading photographic evidence (current: "${checklist.status}").`
      );
    }

    const currentCycle = resolveIssueWorkCycle(issue);
    if ((checklist.workCycle ?? 1) !== currentCycle) {
      throw new ConvexError('Cannot upload evidence to a stale checklist from an earlier work cycle.');
    }

    const items: IssueChecklistItemRecord[] = [...(checklist.items ?? [])];
    const targetItem = items.find((i) => i.itemId === args.itemId);
    if (!targetItem) throw new ConvexError('Checklist item not found.');

    const activeExisting = await ctx.db
      .query('checklistEvidence')
      .withIndex('by_checklist_item', (q: any) =>
        q.eq('checklistId', checklist._id).eq('checklistItemId', args.itemId)
      )
      .collect();
    const activeCount = activeExisting.filter((e: any) => e.status === 'active').length;
    if (activeCount >= WORK_CHECKLIST_POLICY.DEFAULT_MAX_PHOTOS_PER_ITEM) {
      throw new ConvexError(
        `Maximum of ${WORK_CHECKLIST_POLICY.DEFAULT_MAX_PHOTOS_PER_ITEM} photographs reached for this checklist item.`
      );
    }

    const visitCompliance = await assertChecklistAttachmentVisitEligible(
      ctx,
      issue,
      user,
      officer,
      targetItem
    );
    const activeVisit = visitCompliance.activeVisit;
    const evidenceType = resolveDefaultClassForItemRequirement(
      targetItem.evidenceRequirement,
      args.evidenceType
    );

    const now = Date.now();
    const expiresAt = now + SITE_VISIT_POLICY.EVIDENCE_UPLOAD_AUTH_TTL_MS;
    const checklistRevision = Number(checklist.revision ?? 1);

    const evidenceId = await ctx.db.insert('issueEvidence', {
      issueId: issue._id,
      visitId: activeVisit._id,
      fieldOfficerId: officer._id,
      fieldOfficerUserId: user._id,
      workCycle: currentCycle,
      evidenceScope: 'checklist_item',
      evidenceType,
      evidenceSource: args.evidenceSource,
      checklistId: checklist._id,
      checklistRevision,
      checklistItemId: args.itemId,
      caption: args.caption
        ? sanitizeItemText(args.caption, WORK_CHECKLIST_POLICY.MAX_EVIDENCE_CAPTION_LENGTH)
        : undefined,
      uploadStatus: 'authorized',
      authorizedAt: now,
      expiresAt,
      retryCount: 0,
    });

    const uploadUrl = await ctx.storage.generateUploadUrl();

    return {
      evidenceId,
      uploadUrl,
      visitId: activeVisit._id,
      workCycle: currentCycle,
      checklistRevision,
      evidenceType,
      authorizedAt: now,
      expiresAt,
    };
  },
});

export const retryChecklistEvidenceUploadUrl = mutation({
  args: {
    userId: v.id('users'),
    evidenceId: v.id('issueEvidence'),
  },
  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const evidence = await ctx.db.get(args.evidenceId);
    if (!evidence || evidence.evidenceScope !== 'checklist_item') {
      throw new ConvexError('Checklist upload authorization not found.');
    }
    if (evidence.fieldOfficerUserId !== user._id) {
      throw new ConvexError('Unauthorized retry attempt.');
    }
    if (evidence.uploadStatus !== 'authorized') {
      throw new ConvexError('This upload authorization can no longer be retried.');
    }
    const issue = await ctx.db.get(evidence.issueId);
    if (!issue) throw new ConvexError('Issue not found.');

    const retryChecklist = evidence.checklistId ? await ctx.db.get(evidence.checklistId) : null;
    const retryTargetItem = retryChecklist
      ? (retryChecklist.items ?? []).find((i: any) => i.itemId === evidence.checklistItemId) ?? null
      : null;

    await assertChecklistAttachmentVisitEligible(ctx, issue, user, officer, retryTargetItem);

    const now = Date.now();
    const uploadUrl = await ctx.storage.generateUploadUrl();
    const expiresAt = now + SITE_VISIT_POLICY.EVIDENCE_UPLOAD_AUTH_TTL_MS;

    await ctx.db.patch(evidence._id, {
      expiresAt,
      retryCount: (evidence.retryCount ?? 0) + 1,
    });

    return {
      evidenceId: evidence._id,
      uploadUrl,
      expiresAt,
      retryCount: (evidence.retryCount ?? 0) + 1,
    };
  },
});

export const attachChecklistUploadedEvidence = mutation({
  args: {
    userId: v.id('users'),
    checklistId: v.id('issueChecklists'),
    itemId: v.string(),
    evidenceId: v.id('issueEvidence'),
    storageId: v.id('_storage'),
    caption: v.optional(v.string()),
    contentType: v.optional(v.string()),
    fileSizeBytes: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const checklist = await ctx.db.get(args.checklistId);
    if (!checklist) throw new ConvexError('Work checklist not found.');

    const issue = await ctx.db.get(checklist.issueId);
    if (!issue) throw new ConvexError('Issue not found.');

    if (!issue.assignedFieldOfficer || String(issue.assignedFieldOfficer) !== String(officer.userId)) {
      throw new ConvexError('Unauthorized: this issue is not assigned to you.');
    }

    const evidence = await ctx.db.get(args.evidenceId);
    if (!evidence || evidence.evidenceScope !== 'checklist_item') {
      throw new ConvexError('Missing checklist upload authorization.');
    }
    if (
      String(evidence.issueId) !== String(issue._id) ||
      String(evidence.checklistId) !== String(checklist._id) ||
      evidence.checklistItemId !== args.itemId ||
      String(evidence.fieldOfficerUserId) !== String(user._id)
    ) {
      throw new ConvexError('Unauthorized or mismatched checklist evidence reference.');
    }
    if (evidence.uploadStatus !== 'authorized') {
      throw new ConvexError('Upload authorization has already been consumed or revoked.');
    }

    const currentCycle = resolveIssueWorkCycle(issue);
    if (evidence.workCycle !== currentCycle || (checklist.workCycle ?? 1) !== currentCycle) {
      throw new ConvexError('Stale upload authorization from a previous work cycle.');
    }

    const now = Date.now();
    if (now > evidence.expiresAt) {
      throw new ConvexError('Upload authorization window expired. Retry upload.');
    }

    const attachTargetItem =
      (checklist.items ?? []).find((i: any) => i.itemId === args.itemId) ?? null;
    await assertChecklistAttachmentVisitEligible(ctx, issue, user, officer, attachTargetItem);

    const storageMeta = await ctx.db.system.get(args.storageId);
    if (!storageMeta) {
      throw new ConvexError('Uploaded storage object was not found.');
    }

    const effectiveMime = String(storageMeta.contentType ?? args.contentType ?? '').toLowerCase();
    if (
      effectiveMime &&
      !WORK_CHECKLIST_POLICY.ALLOWED_EVIDENCE_MIME_TYPES.includes(effectiveMime)
    ) {
      throw new ConvexError('Unsupported image format uploaded.');
    }
    const effectiveSize =
      typeof storageMeta.size === 'number' ? storageMeta.size : args.fileSizeBytes;
    if (
      typeof effectiveSize === 'number' &&
      effectiveSize > WORK_CHECKLIST_POLICY.MAX_EVIDENCE_FILE_SIZE_BYTES
    ) {
      throw new ConvexError('Uploaded photograph exceeds maximum allowed size.');
    }

    // Prevent hijacking storage object already owned by a different issue or authorization
    const existingEvidenceForStorage = await ctx.db
      .query('issueEvidence')
      .withIndex('by_storage', (q: any) => q.eq('storageId', args.storageId))
      .first();
    if (existingEvidenceForStorage && existingEvidenceForStorage._id !== evidence._id) {
      throw new ConvexError('This storage object is already bound to another upload record.');
    }

    const activeForItem = (
      await ctx.db
        .query('checklistEvidence')
        .withIndex('by_checklist_item', (q: any) =>
          q.eq('checklistId', checklist._id).eq('checklistItemId', args.itemId)
        )
        .collect()
    ).filter((e: any) => e.status === 'active');

    if (activeForItem.length >= WORK_CHECKLIST_POLICY.DEFAULT_MAX_PHOTOS_PER_ITEM) {
      throw new ConvexError(
        `Maximum of ${WORK_CHECKLIST_POLICY.DEFAULT_MAX_PHOTOS_PER_ITEM} photographs reached for this checklist item.`
      );
    }
    if (activeForItem.some((e: any) => String(e.storageId) === String(args.storageId))) {
      throw new ConvexError('Duplicate attachment reference is not allowed.');
    }

    const items: IssueChecklistItemRecord[] = [...(checklist.items ?? [])];
    const idx = items.findIndex((i) => i.itemId === args.itemId);
    if (idx === -1) throw new ConvexError('Checklist item not found.');

    const cleanCaption = args.caption
      ? sanitizeItemText(args.caption, WORK_CHECKLIST_POLICY.MAX_EVIDENCE_CAPTION_LENGTH)
      : evidence.caption;

    await ctx.db.patch(evidence._id, {
      storageId: args.storageId,
      uploadStatus: 'attached',
      attachedAt: now,
      caption: cleanCaption,
      contentType: effectiveMime || undefined,
      fileSizeBytes: typeof effectiveSize === 'number' ? effectiveSize : undefined,
    });

    const nextRevision = Number(checklist.revision ?? 1) + 1;

    const attachmentId = await ctx.db.insert('checklistEvidence', {
      issueId: issue._id,
      checklistId: checklist._id,
      checklistItemId: args.itemId,
      checklistRevision: nextRevision,
      workCycle: currentCycle,
      fieldOfficerId: officer._id,
      fieldOfficerUserId: user._id,
      visitId: evidence.visitId,
      storageId: args.storageId,
      sourceEvidenceId: evidence._id,
      evidenceSource: evidence.evidenceSource ?? 'camera',
      evidenceType: evidence.evidenceType,
      caption: cleanCaption,
      contentType: effectiveMime || undefined,
      fileSizeBytes: typeof effectiveSize === 'number' ? effectiveSize : undefined,
      isReusedReference: false,
      uploadedAt: now,
      attachedAt: now,
      status: 'active',
    });

    const item = items[idx];
    const attachmentMeta: ChecklistAttachmentMeta = {
      attachmentId: String(attachmentId),
      storageId: String(args.storageId),
      evidenceType: evidence.evidenceType,
      evidenceSource: evidence.evidenceSource ?? 'camera',
      visitId: String(evidence.visitId),
      caption: cleanCaption,
      uploadedAt: now,
      attachedAt: now,
      isReusedReference: false,
    };

    const nextAttachments = [...(item.attachments ?? []), attachmentMeta];
    const nextBefore = new Set((item.linkedBeforeStorageIds ?? []).map(String));
    const nextAfter = new Set((item.linkedAfterStorageIds ?? []).map(String));
    const nextAll = new Set((item.linkedEvidenceStorageIds ?? []).map(String));
    if (evidence.evidenceType === 'before') nextBefore.add(String(args.storageId));
    if (evidence.evidenceType === 'after') nextAfter.add(String(args.storageId));
    nextAll.add(String(args.storageId));

    // Notice: do NOT auto-mark item completed merely because photo was uploaded; FO must explicitly confirm.
    items[idx] = {
      ...item,
      attachments: nextAttachments,
      linkedBeforeStorageIds: Array.from(nextBefore),
      linkedAfterStorageIds: Array.from(nextAfter),
      linkedEvidenceStorageIds: Array.from(nextAll),
    };

    await ctx.db.patch(checklist._id, {
      status: checklist.status === 'approved' ? 'in_progress' : checklist.status,
      revision: nextRevision,
      items,
      updatedAt: now,
    });

    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: user._id,
      performerRole: 'field_officer',
      action: 'checklist_evidence_uploaded',
      actionCategory: 'verification',
      newValue: {
        itemId: args.itemId,
        storageId: String(args.storageId),
        evidenceSource: evidence.evidenceSource ?? 'camera',
        evidenceType: evidence.evidenceType,
      },
      description: `Uploaded checklist photo (${evidence.evidenceSource ?? 'camera'}) for "${item.title}" on ${issue.issueCode}.`,
    });

    const imageUrl = await ctx.storage.getUrl(args.storageId);

    return {
      attachmentId,
      storageId: args.storageId,
      imageUrl,
      checklistRevision: nextRevision,
    };
  },
});

export const getIssueEvidenceLibrary = query({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
    targetUsage: v.optional(
      v.union(
        v.literal('checklist_item'),
        v.literal('verification_before'),
        v.literal('verification_after')
      )
    ),
    targetItemId: v.optional(v.string()),
    existingTargetStorageIds: v.optional(v.array(v.string())),
    contradictoryStorageIds: v.optional(v.array(v.string())),
    offset: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) throw new ConvexError('Issue not found.');

    await authorizeChecklistViewer(ctx, args.userId, issue);

    const currentCycle = resolveIssueWorkCycle(issue);
    const activeChecklist = await resolveActiveIssueChecklist(ctx, issue._id, currentCycle);

    const [allIssueChecklists, allIssueEvidences, allChecklistEvidences, visits] = await Promise.all([
      ctx.db
        .query('issueChecklists')
        .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
        .collect(),
      ctx.db
        .query('issueEvidence')
        .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
        .collect(),
      ctx.db
        .query('checklistEvidence')
        .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
        .collect(),
      ctx.db
        .query('fieldVisits')
        .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
        .collect(),
    ]);

    const itemTitleMap = new Map<string, string>();
    for (const c of allIssueChecklists) {
      for (const it of c.items ?? []) {
        itemTitleMap.set(it.itemId, it.title);
      }
    }
    const visitMap = new Map<string, any>(visits.map((v: any) => [String(v._id), v]));
    const activeVisit = visits.find((v: any) => v.status === 'active') ?? null;

    const targetItem =
      args.targetItemId && activeChecklist
        ? (activeChecklist.items ?? []).find((i: any) => i.itemId === args.targetItemId)
        : null;

    const submittedBeforeSet = new Set((issue.beforePhotos ?? []).map(String));
    const submittedAfterSet = new Set((issue.afterPhotos ?? []).map(String));
    const draftBeforeSet = new Set((issue.verificationDraft?.beforePhotos ?? []).map(String));
    const draftAfterSet = new Set((issue.verificationDraft?.afterPhotos ?? []).map(String));

    // Build deduplicated map keyed by storageId, prioritizing original non-reused provenance
    const libraryMap = new Map<string, any>();

    for (const ev of allIssueEvidences) {
      if (!ev.storageId) continue;
      if (ev.uploadStatus !== 'attached' && ev.uploadStatus !== 'superseded') continue;
      const sid = String(ev.storageId);
      const existing = libraryMap.get(sid);
      // Prefer original upload over reused reference row
      if (existing && ev.isReusedReference) continue;
      const visit = ev.visitId ? visitMap.get(String(ev.visitId)) : null;
      libraryMap.set(sid, {
        storageId: sid,
        evidenceId: String(ev._id),
        issueId: String(issue._id),
        workCycle: ev.workCycle,
        visitId: ev.visitId ? String(ev.visitId) : null,
        visitPurpose: visit?.visitPurpose ?? null,
        visitCheckInTime: visit?.checkInTime ?? null,
        isCurrentVisit: Boolean(activeVisit && ev.visitId && String(ev.visitId) === String(activeVisit._id)),
        evidenceScope: ev.evidenceScope ?? 'field_verification',
        evidenceType: ev.evidenceType as EvidenceClassType,
        evidenceSource: ev.evidenceSource ?? 'camera',
        checklistItemId: ev.checklistItemId ?? null,
        checklistItemTitle: ev.checklistItemId ? itemTitleMap.get(ev.checklistItemId) ?? null : null,
        caption: ev.caption ?? null,
        uploadedAt: ev.attachedAt ?? ev.authorizedAt,
        uploadStatus: ev.uploadStatus,
        isFromChecklist: ev.evidenceScope === 'checklist_item',
        isSubmittedBefore: submittedBeforeSet.has(sid) || draftBeforeSet.has(sid),
        isSubmittedAfter: submittedAfterSet.has(sid) || draftAfterSet.has(sid),
      });
    }

    for (const ce of allChecklistEvidences) {
      if (ce.status !== 'active') continue;
      const sid = String(ce.storageId);
      const visit = ce.visitId ? visitMap.get(String(ce.visitId)) : null;
      const prev = libraryMap.get(sid);
      if (!prev) {
        libraryMap.set(sid, {
          storageId: sid,
          evidenceId: ce.sourceEvidenceId ? String(ce.sourceEvidenceId) : null,
          issueId: String(issue._id),
          workCycle: ce.workCycle,
          visitId: String(ce.visitId),
          visitPurpose: visit?.visitPurpose ?? null,
          visitCheckInTime: visit?.checkInTime ?? null,
          isCurrentVisit: Boolean(activeVisit && String(ce.visitId) === String(activeVisit._id)),
          evidenceScope: 'checklist_item',
          evidenceType: ce.evidenceType as EvidenceClassType,
          evidenceSource: ce.evidenceSource,
          checklistItemId: ce.checklistItemId,
          checklistItemTitle: itemTitleMap.get(ce.checklistItemId) ?? null,
          caption: ce.caption ?? null,
          uploadedAt: ce.uploadedAt,
          uploadStatus: 'attached',
          isFromChecklist: true,
          isSubmittedBefore: submittedBeforeSet.has(sid) || draftBeforeSet.has(sid),
          isSubmittedAfter: submittedAfterSet.has(sid) || draftAfterSet.has(sid),
        });
      } else {
        prev.isFromChecklist = true;
        if (!prev.checklistItemId) {
          prev.checklistItemId = ce.checklistItemId;
          prev.checklistItemTitle = itemTitleMap.get(ce.checklistItemId) ?? null;
        }
        if (!prev.caption && ce.caption) prev.caption = ce.caption;
      }
    }

    // Legacy fallback if issue has photos stored directly without issueEvidence rows
    for (const sid of submittedBeforeSet) {
      if (!libraryMap.has(sid)) {
        libraryMap.set(sid, {
          storageId: sid,
          evidenceId: null,
          issueId: String(issue._id),
          workCycle: Math.max(1, currentCycle - (issue.status === 'rework_required' ? 1 : 0)),
          visitId: null,
          visitPurpose: null,
          visitCheckInTime: null,
          isCurrentVisit: false,
          evidenceScope: 'field_verification',
          evidenceType: 'before' as EvidenceClassType,
          evidenceSource: 'existing_verification',
          checklistItemId: null,
          checklistItemTitle: null,
          caption: null,
          uploadedAt: issue.lastReworkRequestedAt ?? issue.createdAt,
          uploadStatus: 'attached',
          isFromChecklist: false,
          isSubmittedBefore: true,
          isSubmittedAfter: false,
        });
      }
    }
    for (const sid of submittedAfterSet) {
      if (!libraryMap.has(sid)) {
        libraryMap.set(sid, {
          storageId: sid,
          evidenceId: null,
          issueId: String(issue._id),
          workCycle: Math.max(1, currentCycle - (issue.status === 'rework_required' ? 1 : 0)),
          visitId: null,
          visitPurpose: null,
          visitCheckInTime: null,
          isCurrentVisit: false,
          evidenceScope: 'field_verification',
          evidenceType: 'after' as EvidenceClassType,
          evidenceSource: 'existing_verification',
          checklistItemId: null,
          checklistItemTitle: null,
          caption: null,
          uploadedAt: issue.lastReworkRequestedAt ?? issue.createdAt,
          uploadStatus: 'attached',
          isFromChecklist: false,
          isSubmittedBefore: false,
          isSubmittedAfter: true,
        });
      }
    }

    const isReworkCycle =
      currentCycle > 1 ||
      String(issue.status ?? '').toLowerCase() === 'rework_required' ||
      Boolean(issue.lastReworkRequestedAt);

    const existingTargetSet =
      args.existingTargetStorageIds ??
      (args.targetUsage === 'checklist_item' && targetItem
        ? [
            ...(targetItem.linkedEvidenceStorageIds ?? []),
            ...(targetItem.linkedBeforeStorageIds ?? []),
            ...(targetItem.linkedAfterStorageIds ?? []),
            ...((targetItem.attachments ?? []).map((a: any) => a.storageId)),
          ]
        : []);

    const allItems = await Promise.all(
      Array.from(libraryMap.values())
        .sort((a, b) => (b.uploadedAt ?? 0) - (a.uploadedAt ?? 0))
        .map(async (entry) => {
          const imageUrl = await ctx.storage.getUrl(entry.storageId as Id<'_storage'>);
          const eligibility = args.targetUsage
            ? validateEvidenceReuseEligibility({
                targetIssueId: String(issue._id),
                targetWorkCycle: currentCycle,
                isReworkCycle,
                reworkReasons: issue.reworkReasons ?? [],
                targetUsage: args.targetUsage,
                targetItemRequirement: targetItem?.evidenceRequirement,
                existingTargetStorageIds: Array.from(new Set(existingTargetSet)),
                contradictoryStorageIds: args.contradictoryStorageIds ?? [],
                candidate: {
                  issueId: entry.issueId,
                  workCycle: entry.workCycle,
                  storageId: entry.storageId,
                  evidenceType: entry.evidenceType,
                  uploadStatus: entry.uploadStatus,
                },
              })
            : { eligible: true, isHistoricalCarryForward: false };

          return {
            ...entry,
            imageUrl,
            eligible: eligibility.eligible,
            ineligibleReason: eligibility.reason ?? null,
            isHistoricalCarryForward: Boolean(eligibility.isHistoricalCarryForward),
          };
        })
    );

    const totalCount = allItems.length;
    const safeOffset = Math.max(0, Math.floor(args.offset ?? 0));
    const safeLimit =
      typeof args.limit === 'number' && args.limit > 0
        ? Math.min(200, Math.floor(args.limit))
        : totalCount;
    const pagedItems =
      args.limit !== undefined || args.offset !== undefined
        ? allItems.slice(safeOffset, safeOffset + safeLimit)
        : allItems;

    return {
      issueId: String(issue._id),
      currentWorkCycle: currentCycle,
      isReworkCycle,
      items: pagedItems,
      totalCount,
      hasMore: safeOffset + pagedItems.length < totalCount,
      offset: safeOffset,
      limit: safeLimit,
    };
  },
});

export const linkExistingEvidenceToChecklistItem = mutation({
  args: {
    userId: v.id('users'),
    checklistId: v.id('issueChecklists'),
    itemId: v.string(),
    storageIds: v.array(v.string()),
    caption: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const checklist = await ctx.db.get(args.checklistId);
    if (!checklist) throw new ConvexError('Work checklist not found.');

    const issue = await ctx.db.get(checklist.issueId);
    if (!issue) throw new ConvexError('Issue not found.');

    if (!issue.assignedFieldOfficer || String(issue.assignedFieldOfficer) !== String(officer.userId)) {
      throw new ConvexError('Unauthorized: this issue is not assigned to you.');
    }
    if (!['approved', 'in_progress'].includes(checklist.status)) {
      throw new ConvexError('Checklist is not open for attaching evidence.');
    }

    const items: IssueChecklistItemRecord[] = [...(checklist.items ?? [])];
    const idx = items.findIndex((i) => i.itemId === args.itemId);
    if (idx === -1) throw new ConvexError('Checklist item not found.');
    const targetItem = items[idx];

    const visitCompliance = await assertChecklistAttachmentVisitEligible(
      ctx,
      issue,
      user,
      officer,
      targetItem
    );
    const currentCycle = resolveIssueWorkCycle(issue);
    if ((checklist.workCycle ?? 1) !== currentCycle) {
      throw new ConvexError('Cannot link evidence to a stale checklist.');
    }

    const issueEvidences = await ctx.db
      .query('issueEvidence')
      .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
      .collect();
    const issueChecklistEvidences = await ctx.db
      .query('checklistEvidence')
      .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
      .collect();

    const activeOnTarget = issueChecklistEvidences.filter(
      (e: any) =>
        String(e.checklistId) === String(checklist._id) &&
        e.checklistItemId === args.itemId &&
        e.status === 'active'
    );

    const existingStorageIds = Array.from(
      new Set([
        ...activeOnTarget.map((e: any) => String(e.storageId)),
        ...(targetItem.linkedEvidenceStorageIds ?? []).map(String),
        ...(targetItem.linkedBeforeStorageIds ?? []).map(String),
        ...(targetItem.linkedAfterStorageIds ?? []).map(String),
      ])
    );

    const isReworkCycle =
      currentCycle > 1 ||
      String(issue.status ?? '').toLowerCase() === 'rework_required' ||
      Boolean(issue.lastReworkRequestedAt);

    const uniqueRequestedIds = Array.from(new Set(args.storageIds.map(String)));
    const remainingChecklistSlots = Math.max(
      0,
      WORK_CHECKLIST_POLICY.DEFAULT_MAX_PHOTOS_PER_ITEM - existingStorageIds.length
    );
    if (uniqueRequestedIds.length > remainingChecklistSlots) {
      throw new ConvexError(
        `Only ${remainingChecklistSlots} more photograph(s) can be attached to this checklist item (maximum ${WORK_CHECKLIST_POLICY.DEFAULT_MAX_PHOTOS_PER_ITEM}).`
      );
    }

    const now = Date.now();
    let nextRevision = Number(checklist.revision ?? 1);
    const nextAttachments = [...(targetItem.attachments ?? [])];
    const nextBefore = new Set((targetItem.linkedBeforeStorageIds ?? []).map(String));
    const nextAfter = new Set((targetItem.linkedAfterStorageIds ?? []).map(String));
    const nextAll = new Set((targetItem.linkedEvidenceStorageIds ?? []).map(String));

    for (const rawSid of args.storageIds) {
      const sid = String(rawSid);
      // Strictly verify ownership: candidate MUST exist on an issueEvidence or checklistEvidence or issue photo list of THIS issue
      const matchedEv = issueEvidences.find(
        (e: any) =>
          String(e.storageId) === sid &&
          (e.uploadStatus === 'attached' || e.uploadStatus === 'superseded')
      );
      const matchedCe = issueChecklistEvidences.find(
        (e: any) => String(e.storageId) === sid && e.status === 'active'
      );
      const inIssueBefore = (issue.beforePhotos ?? []).map(String).includes(sid);
      const inIssueAfter = (issue.afterPhotos ?? []).map(String).includes(sid);
      const inDraftBefore = (issue.verificationDraft?.beforePhotos ?? []).map(String).includes(sid);
      const inDraftAfter = (issue.verificationDraft?.afterPhotos ?? []).map(String).includes(sid);

      if (!matchedEv && !matchedCe && !inIssueBefore && !inIssueAfter && !inDraftBefore && !inDraftAfter) {
        throw new ConvexError(
          'Unauthorized evidence reference: photograph does not belong to this issue.'
        );
      }

      const candidateType: EvidenceClassType = matchedEv
        ? matchedEv.evidenceType
        : matchedCe
        ? matchedCe.evidenceType
        : inIssueBefore || inDraftBefore
        ? 'before'
        : 'after';
      const candidateCycle = matchedEv?.workCycle ?? matchedCe?.workCycle ?? currentCycle;

      const check = validateEvidenceReuseEligibility({
        targetIssueId: String(issue._id),
        targetWorkCycle: currentCycle,
        isReworkCycle,
        reworkReasons: issue.reworkReasons ?? [],
        targetUsage: 'checklist_item',
        targetItemRequirement: targetItem.evidenceRequirement,
        existingTargetStorageIds: existingStorageIds,
        maxPhotos: WORK_CHECKLIST_POLICY.DEFAULT_MAX_PHOTOS_PER_ITEM,
        candidate: {
          issueId: String(issue._id),
          workCycle: candidateCycle,
          storageId: sid,
          evidenceType: candidateType,
          uploadStatus: matchedEv?.uploadStatus ?? 'attached',
        },
      });

      if (!check.eligible) {
        throw new ConvexError(check.reason || 'Photograph is not eligible for this checklist item.');
      }

      existingStorageIds.push(sid);
      nextRevision += 1;
      const sourceOrigin =
        matchedCe && !matchedEv?.evidenceScope?.includes('field_verification')
          ? 'existing_checklist'
          : 'existing_verification';
      const cleanCaption = args.caption
        ? sanitizeItemText(args.caption, WORK_CHECKLIST_POLICY.MAX_EVIDENCE_CAPTION_LENGTH)
        : matchedEv?.caption ?? matchedCe?.caption;

      const attachmentId = await ctx.db.insert('checklistEvidence', {
        issueId: issue._id,
        checklistId: checklist._id,
        checklistItemId: args.itemId,
        checklistRevision: nextRevision,
        workCycle: currentCycle,
        fieldOfficerId: officer._id,
        fieldOfficerUserId: user._id,
        visitId: visitCompliance.activeVisit._id,
        storageId: sid as Id<'_storage'>,
        sourceEvidenceId: matchedEv?._id ?? matchedCe?.sourceEvidenceId,
        evidenceSource: sourceOrigin,
        evidenceType: candidateType,
        caption: cleanCaption,
        isReusedReference: true,
        reusedFromCycle: candidateCycle < currentCycle ? candidateCycle : undefined,
        uploadedAt: matchedEv?.attachedAt ?? matchedCe?.uploadedAt ?? now,
        attachedAt: now,
        status: 'active',
      });

      nextAttachments.push({
        attachmentId: String(attachmentId),
        storageId: sid,
        evidenceType: candidateType,
        evidenceSource: sourceOrigin,
        visitId: String(visitCompliance.activeVisit._id),
        caption: cleanCaption,
        uploadedAt: matchedEv?.attachedAt ?? matchedCe?.uploadedAt ?? now,
        attachedAt: now,
        isReusedReference: true,
      });

      if (candidateType === 'before') nextBefore.add(sid);
      if (candidateType === 'after') nextAfter.add(sid);
      nextAll.add(sid);
    }

    items[idx] = {
      ...targetItem,
      attachments: nextAttachments,
      linkedBeforeStorageIds: Array.from(nextBefore),
      linkedAfterStorageIds: Array.from(nextAfter),
      linkedEvidenceStorageIds: Array.from(nextAll),
    };

    await ctx.db.patch(checklist._id, {
      status: checklist.status === 'approved' ? 'in_progress' : checklist.status,
      revision: nextRevision,
      items,
      updatedAt: now,
    });

    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: user._id,
      performerRole: 'field_officer',
      action: 'checklist_existing_evidence_linked',
      actionCategory: 'verification',
      newValue: {
        itemId: args.itemId,
        linkedCount: args.storageIds.length,
      },
      description: `Linked ${args.storageIds.length} existing issue photograph(s) to checklist item "${targetItem.title}" without duplicating storage.`,
    });

    return await ctx.db.get(checklist._id);
  },
});

export const removeChecklistItemEvidence = mutation({
  args: {
    userId: v.id('users'),
    checklistId: v.id('issueChecklists'),
    itemId: v.string(),
    storageId: v.string(),
  },
  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const checklist = await ctx.db.get(args.checklistId);
    if (!checklist) throw new ConvexError('Work checklist not found.');

    const issue = await ctx.db.get(checklist.issueId);
    if (!issue) throw new ConvexError('Issue not found.');

    if (!issue.assignedFieldOfficer || String(issue.assignedFieldOfficer) !== String(officer.userId)) {
      throw new ConvexError('Unauthorized: this issue is not assigned to you.');
    }

    if (!['approved', 'in_progress'].includes(checklist.status)) {
      throw new ConvexError('Evidence is read-only after final submission or verification.');
    }

    if (
      ['pending_uo_verification', 'resolved', 'closed', 'withdrawn', 'rejected'].includes(
        String(issue.status ?? '').toLowerCase()
      )
    ) {
      throw new ConvexError('Evidence cannot be modified in the current issue lifecycle state.');
    }

    const items: IssueChecklistItemRecord[] = [...(checklist.items ?? [])];
    const idx = items.findIndex((i) => i.itemId === args.itemId);
    if (idx === -1) throw new ConvexError('Checklist item not found.');

    const now = Date.now();
    const targetStorage = String(args.storageId);

    const matchingRows = await ctx.db
      .query('checklistEvidence')
      .withIndex('by_checklist_item', (q: any) =>
        q.eq('checklistId', checklist._id).eq('checklistItemId', args.itemId)
      )
      .collect();

    for (const row of matchingRows) {
      if (row.status === 'active' && String(row.storageId) === targetStorage) {
        await ctx.db.patch(row._id, {
          status: 'removed',
          removedAt: now,
          removedBy: user._id,
        });
      }
    }

    const item = items[idx];
    const nextItem: IssueChecklistItemRecord = {
      ...item,
      attachments: (item.attachments ?? []).filter((a) => String(a.storageId) !== targetStorage),
      linkedBeforeStorageIds: (item.linkedBeforeStorageIds ?? []).filter(
        (s) => String(s) !== targetStorage
      ),
      linkedAfterStorageIds: (item.linkedAfterStorageIds ?? []).filter(
        (s) => String(s) !== targetStorage
      ),
      linkedEvidenceStorageIds: (item.linkedEvidenceStorageIds ?? []).filter(
        (s) => String(s) !== targetStorage
      ),
    };

    // Recalculate item completion status if removing mandatory evidence leaves requirements unmet
    let statusRecalculated = false;
    if (
      nextItem.status === 'completed' &&
      !doesItemHaveRequiredEvidence(
        nextItem,
        (issue.beforePhotos ?? []).map(String),
        (issue.afterPhotos ?? []).map(String)
      )
    ) {
      nextItem.status = 'pending';
      nextItem.completedBy = undefined;
      nextItem.completedAt = undefined;
      statusRecalculated = true;
    }

    items[idx] = nextItem;
    const nextRevision = Number(checklist.revision ?? 1) + 1;

    await ctx.db.patch(checklist._id, {
      revision: nextRevision,
      items,
      updatedAt: now,
    });

    // Reference-aware safeguard: ONLY delete storage file & revoke issueEvidence when ZERO other refs remain
    // (never delete shared checklist links, issue photos, drafts, or historical records)
    const remainingChecklistRefs = (
      await ctx.db
        .query('checklistEvidence')
        .withIndex('by_storage', (q: any) => q.eq('storageId', args.storageId))
        .collect()
    ).filter((r: any) => r.status === 'active');

    const issueChecklists = await ctx.db
      .query('issueChecklists')
      .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
      .collect();

    const hasChecklistArrayRef = issueChecklists.some((chk: any) =>
      (chk.items ?? []).some(
        (it: any) =>
          (it.attachments ?? []).some((a: any) => String(a.storageId) === targetStorage) ||
          (it.linkedBeforeStorageIds ?? []).map(String).includes(targetStorage) ||
          (it.linkedAfterStorageIds ?? []).map(String).includes(targetStorage) ||
          (it.linkedEvidenceStorageIds ?? []).map(String).includes(targetStorage)
      )
    );

    const allStorageIssueEvidence = await ctx.db
      .query('issueEvidence')
      .withIndex('by_storage', (q: any) => q.eq('storageId', args.storageId))
      .collect();

    const hasOtherOrVerificationEvidenceRef = allStorageIssueEvidence.some(
      (ev: any) =>
        (ev.uploadStatus === 'attached' || ev.uploadStatus === 'superseded') &&
        (String(ev.issueId) !== String(issue._id) ||
          (ev.evidenceScope ?? 'field_verification') !== 'checklist_item')
    );

    const isReferencedElsewhere =
      remainingChecklistRefs.length > 0 ||
      hasChecklistArrayRef ||
      hasOtherOrVerificationEvidenceRef ||
      (issue.photos ?? []).map(String).includes(targetStorage) ||
      (issue.beforePhotos ?? []).map(String).includes(targetStorage) ||
      (issue.afterPhotos ?? []).map(String).includes(targetStorage) ||
      (issue.verificationDraft?.beforePhotos ?? []).map(String).includes(targetStorage) ||
      (issue.verificationDraft?.afterPhotos ?? []).map(String).includes(targetStorage);

    let deletedStorageFile = false;
    if (!isReferencedElsewhere) {
      for (const ev of allStorageIssueEvidence) {
        if (
          String(ev.issueId) === String(issue._id) &&
          ev.evidenceScope === 'checklist_item' &&
          ev.uploadStatus !== 'revoked'
        ) {
          await ctx.db.patch(ev._id, { uploadStatus: 'revoked' });
        }
      }

      if (typeof (ctx.storage as any)?.delete === 'function') {
        try {
          await ctx.storage.delete(args.storageId as Id<'_storage'>);
          deletedStorageFile = true;
        } catch {
          deletedStorageFile = false;
        }
      }
    }

    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: user._id,
      performerRole: 'field_officer',
      action: 'checklist_evidence_removed',
      actionCategory: 'verification',
      newValue: {
        itemId: args.itemId,
        storageId: targetStorage,
        statusRecalculated,
        preservedSharedStorage: isReferencedElsewhere,
        deletedStorageFile,
      },
      description: `Removed checklist photo attachment from "${item.title}" on ${issue.issueCode}${
        deletedStorageFile ? ' (deleted from storage).' : '.'
      }`,
    });

    const { compliance } = await evaluateIssueChecklistCompliance(ctx, { issue });

    return {
      checklist: await ctx.db.get(checklist._id),
      compliance,
      statusRecalculated,
      preservedSharedStorage: isReferencedElsewhere,
      deletedStorageFile,
    };
  },
});

export const updateChecklistItemEvidenceCaption = mutation({
  args: {
    userId: v.id('users'),
    checklistId: v.id('issueChecklists'),
    itemId: v.string(),
    storageId: v.string(),
    caption: v.string(),
  },
  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const checklist = await ctx.db.get(args.checklistId);
    if (!checklist) throw new ConvexError('Work checklist not found.');

    const issue = await ctx.db.get(checklist.issueId);
    if (!issue) throw new ConvexError('Issue not found.');

    if (!issue.assignedFieldOfficer || String(issue.assignedFieldOfficer) !== String(officer.userId)) {
      throw new ConvexError('Unauthorized: issue is not assigned to you.');
    }
    if (!['approved', 'in_progress'].includes(checklist.status)) {
      throw new ConvexError('Checklist evidence is read-only after submission.');
    }

    const cleanCaption = sanitizeItemText(
      args.caption,
      WORK_CHECKLIST_POLICY.MAX_EVIDENCE_CAPTION_LENGTH
    );
    const rows = await ctx.db
      .query('checklistEvidence')
      .withIndex('by_checklist_item', (q: any) =>
        q.eq('checklistId', checklist._id).eq('checklistItemId', args.itemId)
      )
      .collect();

    for (const row of rows) {
      if (row.status === 'active' && String(row.storageId) === String(args.storageId)) {
        await ctx.db.patch(row._id, { caption: cleanCaption || undefined });
      }
    }

    const items: IssueChecklistItemRecord[] = [...(checklist.items ?? [])];
    const idx = items.findIndex((i) => i.itemId === args.itemId);
    if (idx !== -1 && Array.isArray(items[idx].attachments)) {
      items[idx] = {
        ...items[idx],
        attachments: items[idx].attachments!.map((a) =>
          String(a.storageId) === String(args.storageId)
            ? { ...a, caption: cleanCaption || undefined }
            : a
        ),
      };
      await ctx.db.patch(checklist._id, {
        items,
        updatedAt: Date.now(),
      });
    }

    return { success: true, caption: cleanCaption, updatedBy: user._id };
  },
});

const evidenceAdvisoryStatusValidator = v.union(
  v.literal('not_reviewed'),
  v.literal('reviewed'),
  v.literal('clarification_requested'),
  v.literal('additional_evidence_requested')
);

function doesCommentMatchTarget(
  comment: any,
  target: {
    storageId?: string | null;
    attachmentId?: string | null;
    checklistItemId?: string | null;
  }
): boolean {
  if (target.attachmentId) {
    if (comment.attachmentId && String(comment.attachmentId) === String(target.attachmentId)) {
      return true;
    }
    if (!comment.attachmentId && target.storageId && String(comment.storageId) === String(target.storageId)) {
      return !comment.checklistItemId || comment.checklistItemId === target.checklistItemId;
    }
    return false;
  }

  if (target.checklistItemId) {
    return (
      comment.checklistItemId === target.checklistItemId &&
      (!target.storageId || String(comment.storageId) === String(target.storageId))
    );
  }

  if (target.storageId) {
    return String(comment.storageId) === String(target.storageId);
  }

  return true;
}

function computeEvidenceCommentMetrics(
  comments: any[],
  target: {
    storageId?: string | null;
    attachmentId?: string | null;
    checklistItemId?: string | null;
  }
) {
  const matching = comments
    .filter((c) => doesCommentMatchTarget(c, target))
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));

  let latestAdvisoryStatus: EvidenceAdvisoryStatus = 'not_reviewed';
  for (let i = matching.length - 1; i >= 0; i -= 1) {
    if (matching[i]?.advisoryStatus) {
      latestAdvisoryStatus = matching[i].advisoryStatus as EvidenceAdvisoryStatus;
      break;
    }
  }

  const unreadCommentCount = matching.filter(
    (c) => c.authorRole !== 'field_officer' && !c.readByFieldOfficerAt
  ).length;

  return {
    matching,
    commentCount: matching.length,
    unreadCommentCount,
    latestAdvisoryStatus,
  };
}

async function resolveAuthorizedIssueStorageMap(ctx: any, issue: any) {
  const [issueEvs, checklistEvs] = await Promise.all([
    ctx.db
      .query('issueEvidence')
      .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
      .collect(),
    ctx.db
      .query('checklistEvidence')
      .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
      .collect(),
  ]);

  const validMap = new Map<
    string,
    {
      workCycle: number;
      evidenceId?: Id<'issueEvidence'>;
      attachmentId?: Id<'checklistEvidence'>;
      checklistId?: Id<'issueChecklists'>;
      checklistItemId?: string;
    }
  >();

  const defaultCycle = resolveIssueWorkCycle(issue);
  for (const pid of issue.photos ?? []) {
    validMap.set(String(pid), { workCycle: 1 });
  }
  for (const sid of issue.beforePhotos ?? []) {
    if (!validMap.has(String(sid))) validMap.set(String(sid), { workCycle: defaultCycle });
  }
  for (const sid of issue.afterPhotos ?? []) {
    if (!validMap.has(String(sid))) validMap.set(String(sid), { workCycle: defaultCycle });
  }
  for (const sid of issue.verificationDraft?.beforePhotos ?? []) {
    if (!validMap.has(String(sid))) {
      validMap.set(String(sid), { workCycle: issue.verificationDraft?.workCycle ?? defaultCycle });
    }
  }
  for (const sid of issue.verificationDraft?.afterPhotos ?? []) {
    if (!validMap.has(String(sid))) {
      validMap.set(String(sid), { workCycle: issue.verificationDraft?.workCycle ?? defaultCycle });
    }
  }
  for (const ev of issueEvs) {
    if (!ev.storageId) continue;
    if (ev.uploadStatus !== 'attached' && ev.uploadStatus !== 'superseded') continue;
    validMap.set(String(ev.storageId), {
      workCycle: ev.workCycle ?? defaultCycle,
      evidenceId: ev._id,
      checklistId: ev.checklistId,
      checklistItemId: ev.checklistItemId,
    });
  }
  for (const ce of checklistEvs) {
    if (ce.status === 'removed') continue;
    validMap.set(String(ce.storageId), {
      workCycle: ce.workCycle ?? defaultCycle,
      attachmentId: ce._id,
      evidenceId: ce.sourceEvidenceId,
      checklistId: ce.checklistId,
      checklistItemId: ce.checklistItemId,
    });
  }

  return validMap;
}

async function notifyFieldOfficerAboutEvidenceComment(
  ctx: any,
  params: {
    issue: any;
    authorName: string;
    storageId: string;
    checklistItemTitle?: string | null;
    advisoryStatus?: EvidenceAdvisoryStatus;
    commentText: string;
  }
) {
  if (!params.issue.assignedFieldOfficer) return;
  const recipientId = String(params.issue.assignedFieldOfficer);
  const statusLabel =
    params.advisoryStatus && params.advisoryStatus !== 'not_reviewed'
      ? EVIDENCE_ADVISORY_STATUS_META[params.advisoryStatus]?.label
      : null;

  const targetContext = params.checklistItemTitle
    ? ` on "${params.checklistItemTitle}"`
    : '';
  const summary =
    params.commentText.length > 90
      ? `${params.commentText.slice(0, 87)}...`
      : params.commentText;
  const message = `${params.authorName}${statusLabel ? ` [${statusLabel}]` : ''} commented on evidence${targetContext} for ${params.issue.issueCode}: "${summary}"`;

  // Prevent duplicate unread notifications in a short window or for identical message
  const existing = await ctx.db
    .query('notifications')
    .withIndex('by_user_unread', (q: any) => q.eq('userId', recipientId).eq('read', false))
    .collect();
  const now = Date.now();
  const duplicate = existing.find(
    (n: any) =>
      String(n.issueId ?? '') === String(params.issue._id) &&
      n.type === 'evidence_comment' &&
      n.message === message &&
      now - (n.createdAt ?? 0) < 15_000
  );
  if (duplicate) return;

  await ctx.db.insert('notifications', {
    userId: recipientId,
    issueId: params.issue._id,
    title: statusLabel ? `Evidence Review: ${statusLabel}` : 'New Evidence Comment',
    message,
    type: 'evidence_comment',
    read: false,
    createdAt: now,
  });
}

export const getIssuePhotoGallery = query({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
  },
  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) throw new ConvexError('Issue not found.');

    // Read-only gallery access permitted for authorized officers without active GPS check-in
    const viewer = await authorizeChecklistViewer(ctx, args.userId, issue);
    const currentCycle = resolveIssueWorkCycle(issue);
    const activeChecklist = await resolveActiveIssueChecklist(ctx, issue._id, currentCycle);

    const [allIssueChecklists, allIssueEvidences, allChecklistEvidences, visits, comments] =
      await Promise.all([
        ctx.db
          .query('issueChecklists')
          .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
          .collect(),
        ctx.db
          .query('issueEvidence')
          .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
          .collect(),
        ctx.db
          .query('checklistEvidence')
          .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
          .collect(),
        ctx.db
          .query('fieldVisits')
          .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
          .collect(),
        ctx.db
          .query('evidenceComments')
          .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
          .collect(),
      ]);

    const itemTitleMap = new Map<string, string>();
    for (const c of allIssueChecklists) {
      for (const it of c.items ?? []) {
        itemTitleMap.set(it.itemId, it.title);
      }
    }
    const visitMap = new Map<string, any>(visits.map((v: any) => [String(v._id), v]));
    const activeVisit = visits.find((v: any) => v.status === 'active') ?? null;

    const inspectionPurposes = new Set([
      'site_inspection',
      'resource_assessment',
      'follow_up_inspection',
    ]);

    type GalleryEntry = {
      storageId: string;
      primaryAttachmentId: string | null;
      primaryEvidenceId: string | null;
      primaryChecklistId: string | null;
      primaryChecklistItemId: string | null;
      primaryChecklistItemTitle: string | null;
      evidenceSource: string;
      evidenceType: string;
      workCycle: number;
      visitId: string | null;
      visitPurpose: string | null;
      uploadedAt: number;
      caption: string | null;
      isReusedReference: boolean;
      isHistorical: boolean;
      categories: Set<string>;
      checklistAssociations: {
        attachmentId: string;
        checklistId: string;
        checklistItemId: string;
        checklistItemTitle: string;
        workCycle: number;
        evidenceType: string;
        evidenceSource: string;
        caption: string | null;
        uploadedAt: number;
        visitPurpose: string | null;
      }[];
    };

    const galleryMap = new Map<string, GalleryEntry>();
    const ensureEntry = (sid: string, seed: Partial<GalleryEntry>): GalleryEntry => {
      const existing = galleryMap.get(sid);
      if (existing) {
        if (seed.categories) {
          for (const cat of seed.categories) existing.categories.add(cat);
        }
        if (seed.caption && !existing.caption) existing.caption = seed.caption;
        if (seed.primaryAttachmentId && !existing.primaryAttachmentId) {
          existing.primaryAttachmentId = seed.primaryAttachmentId;
          existing.primaryChecklistId = seed.primaryChecklistId ?? existing.primaryChecklistId;
          existing.primaryChecklistItemId =
            seed.primaryChecklistItemId ?? existing.primaryChecklistItemId;
          existing.primaryChecklistItemTitle =
            seed.primaryChecklistItemTitle ?? existing.primaryChecklistItemTitle;
        }
        if (seed.primaryEvidenceId && !existing.primaryEvidenceId) {
          existing.primaryEvidenceId = seed.primaryEvidenceId;
        }
        if (seed.visitPurpose && !existing.visitPurpose) {
          existing.visitPurpose = seed.visitPurpose;
          existing.visitId = seed.visitId ?? existing.visitId;
        }
        return existing;
      }
      const created: GalleryEntry = {
        storageId: sid,
        primaryAttachmentId: seed.primaryAttachmentId ?? null,
        primaryEvidenceId: seed.primaryEvidenceId ?? null,
        primaryChecklistId: seed.primaryChecklistId ?? null,
        primaryChecklistItemId: seed.primaryChecklistItemId ?? null,
        primaryChecklistItemTitle: seed.primaryChecklistItemTitle ?? null,
        evidenceSource: seed.evidenceSource ?? 'camera',
        evidenceType: seed.evidenceType ?? 'checklist',
        workCycle: seed.workCycle ?? currentCycle,
        visitId: seed.visitId ?? null,
        visitPurpose: seed.visitPurpose ?? null,
        uploadedAt: seed.uploadedAt ?? issue.createdAt ?? Date.now(),
        caption: seed.caption ?? null,
        isReusedReference: Boolean(seed.isReusedReference),
        isHistorical: Boolean(seed.isHistorical),
        categories: new Set(seed.categories ?? ['all']),
        checklistAssociations: [],
      };
      galleryMap.set(sid, created);
      return created;
    };

    // 1. Citizen-Reported Photographs
    for (const pid of issue.photos ?? []) {
      const sid = String(pid);
      ensureEntry(sid, {
        evidenceSource: 'citizen',
        evidenceType: 'citizen',
        workCycle: 1,
        uploadedAt: issue.createdAt ?? Date.now(),
        categories: new Set(['all', 'citizen_reported']),
      });
    }

    // 2. issueEvidence records (preserves upload cycle, scope, visit purpose, superseded)
    for (const ev of allIssueEvidences) {
      if (!ev.storageId) continue;
      if (ev.uploadStatus !== 'attached' && ev.uploadStatus !== 'superseded') continue;
      const sid = String(ev.storageId);
      const visit = ev.visitId ? visitMap.get(String(ev.visitId)) : null;
      const visitPurpose = visit?.visitPurpose ?? null;
      const isHist = ev.workCycle < currentCycle || ev.uploadStatus === 'superseded';
      const cats = new Set<string>(['all']);

      if (ev.evidenceType === 'before') cats.add('before_work');
      if (ev.evidenceType === 'after') cats.add('after_work');
      if (ev.evidenceScope === 'checklist_item') cats.add('work_checklist');
      if (visitPurpose && inspectionPurposes.has(visitPurpose)) cats.add('site_inspection');
      if (visitPurpose === 'rework' || ev.workCycle > 1) {
        if (ev.workCycle > 1 || visitPurpose === 'rework') cats.add('rework');
      }
      if ((ev.evidenceScope ?? 'field_verification') === 'field_verification' && isHist) {
        cats.add('previous_verification');
      }
      if (isHist) cats.add('historical');

      const entry = ensureEntry(sid, {
        primaryEvidenceId: String(ev._id),
        primaryChecklistId: ev.checklistId ? String(ev.checklistId) : null,
        primaryChecklistItemId: ev.checklistItemId ?? null,
        primaryChecklistItemTitle: ev.checklistItemId ? itemTitleMap.get(ev.checklistItemId) ?? null : null,
        evidenceSource: ev.evidenceSource ?? 'camera',
        evidenceType: ev.evidenceType,
        workCycle: ev.workCycle,
        visitId: ev.visitId ? String(ev.visitId) : null,
        visitPurpose,
        uploadedAt: ev.attachedAt ?? ev.authorizedAt ?? Date.now(),
        caption: ev.caption ?? null,
        isReusedReference: Boolean(ev.isReusedReference),
        isHistorical: isHist,
        categories: cats,
      });
      if (isHist) entry.isHistorical = true;
    }

    // 3. Dedicated checklistEvidence rows (including superseded historical checklist rows)
    for (const ce of allChecklistEvidences) {
      if (ce.status === 'removed') continue;
      const sid = String(ce.storageId);
      const visit = ce.visitId ? visitMap.get(String(ce.visitId)) : null;
      const visitPurpose = visit?.visitPurpose ?? null;
      const isHist = ce.workCycle < currentCycle || ce.status === 'superseded';
      const cats = new Set<string>(['all', 'work_checklist']);
      if (visitPurpose && inspectionPurposes.has(visitPurpose)) cats.add('site_inspection');
      if (visitPurpose === 'rework' || ce.workCycle > 1) cats.add('rework');
      if (isHist) cats.add('historical');
      const taskTitle = itemTitleMap.get(ce.checklistItemId) ?? 'Checklist Task';

      const entry = ensureEntry(sid, {
        primaryAttachmentId: String(ce._id),
        primaryEvidenceId: ce.sourceEvidenceId ? String(ce.sourceEvidenceId) : null,
        primaryChecklistId: String(ce.checklistId),
        primaryChecklistItemId: ce.checklistItemId,
        primaryChecklistItemTitle: taskTitle,
        evidenceSource: ce.evidenceSource,
        evidenceType: ce.evidenceType,
        workCycle: ce.workCycle,
        visitId: String(ce.visitId),
        visitPurpose,
        uploadedAt: ce.uploadedAt ?? ce.attachedAt,
        caption: ce.caption ?? null,
        isReusedReference: Boolean(ce.isReusedReference),
        isHistorical: isHist,
        categories: cats,
      });

      entry.checklistAssociations.push({
        attachmentId: String(ce._id),
        checklistId: String(ce.checklistId),
        checklistItemId: ce.checklistItemId,
        checklistItemTitle: taskTitle,
        workCycle: ce.workCycle,
        evidenceType: ce.evidenceType,
        evidenceSource: ce.evidenceSource,
        caption: ce.caption ?? null,
        uploadedAt: ce.uploadedAt ?? ce.attachedAt,
        visitPurpose,
      });
    }

    // 4. Current & Submitted Before/After issue arrays (covers legacy / direct arrays)
    const isSubmittedState = [
      'pending_uo_verification',
      'rework_required',
      'resolved',
      'closed',
    ].includes(String(issue.status ?? '').toLowerCase());
    for (const sid of (issue.beforePhotos ?? []).map(String)) {
      const cats = new Set<string>(['all', 'before_work']);
      if (isSubmittedState || currentCycle > 1) cats.add('previous_verification');
      if (issue.status === 'rework_required' || currentCycle > 1) cats.add('historical');
      ensureEntry(sid, {
        evidenceSource: 'existing_verification',
        evidenceType: 'before',
        workCycle: Math.max(1, currentCycle - (issue.status === 'rework_required' ? 1 : 0)),
        uploadedAt: (issue as any).submissionTimestamp ?? issue.lastReworkRequestedAt ?? issue.createdAt ?? Date.now(),
        categories: cats,
      });
    }
    for (const sid of (issue.afterPhotos ?? []).map(String)) {
      const cats = new Set<string>(['all', 'after_work']);
      if (isSubmittedState || currentCycle > 1) cats.add('previous_verification');
      if (issue.status === 'rework_required' || currentCycle > 1) cats.add('historical');
      ensureEntry(sid, {
        evidenceSource: 'existing_verification',
        evidenceType: 'after',
        workCycle: Math.max(1, currentCycle - (issue.status === 'rework_required' ? 1 : 0)),
        uploadedAt: (issue as any).submissionTimestamp ?? issue.lastReworkRequestedAt ?? issue.createdAt ?? Date.now(),
        categories: cats,
      });
    }
    for (const sid of (issue.verificationDraft?.beforePhotos ?? []).map(String)) {
      const cats = new Set<string>(['all', 'before_work']);
      if (currentCycle > 1) cats.add('rework');
      ensureEntry(sid, {
        evidenceSource: issue.verificationDraft?.beforeSource ?? 'camera',
        evidenceType: 'before',
        workCycle: issue.verificationDraft?.workCycle ?? currentCycle,
        uploadedAt: issue.verificationDraft?.updatedAt ?? Date.now(),
        categories: cats,
      });
    }
    for (const sid of (issue.verificationDraft?.afterPhotos ?? []).map(String)) {
      const cats = new Set<string>(['all', 'after_work']);
      if (currentCycle > 1) cats.add('rework');
      ensureEntry(sid, {
        evidenceSource: issue.verificationDraft?.afterSource ?? 'camera',
        evidenceType: 'after',
        workCycle: issue.verificationDraft?.workCycle ?? currentCycle,
        uploadedAt: issue.verificationDraft?.updatedAt ?? Date.now(),
        categories: cats,
      });
    }

    const rawEntries = Array.from(galleryMap.values()).sort(
      (a, b) => (b.uploadedAt ?? 0) - (a.uploadedAt ?? 0)
    );

    const photos = await Promise.all(
      rawEntries.map(async (entry) => {
        const imageUrl = await ctx.storage.getUrl(entry.storageId as Id<'_storage'>);
        const metrics = computeEvidenceCommentMetrics(comments, {
          storageId: entry.storageId,
        });
        return {
          storageId: entry.storageId,
          imageUrl,
          primaryAttachmentId: entry.primaryAttachmentId,
          primaryEvidenceId: entry.primaryEvidenceId,
          primaryChecklistId: entry.primaryChecklistId,
          primaryChecklistItemId: entry.primaryChecklistItemId,
          primaryChecklistItemTitle: entry.primaryChecklistItemTitle,
          evidenceSource: entry.evidenceSource,
          evidenceType: entry.evidenceType,
          workCycle: entry.workCycle,
          visitId: entry.visitId,
          visitPurpose: entry.visitPurpose,
          uploadedAt: entry.uploadedAt,
          caption: entry.caption,
          isReusedReference: entry.isReusedReference,
          isHistorical: entry.isHistorical,
          categories: Array.from(entry.categories),
          checklistAssociations: entry.checklistAssociations,
          commentCount: metrics.commentCount,
          unreadCommentCount: metrics.unreadCommentCount,
          latestAdvisoryStatus: metrics.latestAdvisoryStatus,
        };
      })
    );

    const CATEGORY_ORDER: { key: string; label: string }[] = [
      { key: 'all', label: 'All Photographs' },
      { key: 'citizen_reported', label: 'Citizen-Reported' },
      { key: 'before_work', label: 'Before Work' },
      { key: 'after_work', label: 'After Work' },
      { key: 'work_checklist', label: 'Work Checklist' },
      { key: 'site_inspection', label: 'Site Inspection' },
      { key: 'previous_verification', label: 'Previous Verification' },
      { key: 'rework', label: 'Rework' },
      { key: 'historical', label: 'Historical Evidence' },
    ];

    const categories = CATEGORY_ORDER.map((cat) => {
      const count =
        cat.key === 'all'
          ? photos.length
          : photos.filter((p) => p.categories.includes(cat.key)).length;
      return { ...cat, count };
    }).filter((cat) => cat.key === 'all' || cat.count > 0);

    // Build item-grouped Checklist Evidence Review payload
    const photoUrlByStorage = new Map(photos.map((p) => [p.storageId, p.imageUrl]));
    const activeRows = activeChecklist
      ? allChecklistEvidences.filter(
          (ce: any) => ce.status === 'active' && String(ce.checklistId) === String(activeChecklist._id)
        )
      : [];

    const checklistReviewItems = (activeChecklist?.items ?? []).map((item: any) => {
      const matchingRows = activeRows.filter((r: any) => r.checklistItemId === item.itemId);
      const attachedPhotos = matchingRows.map((row: any) => {
        const metrics = computeEvidenceCommentMetrics(comments, {
          storageId: String(row.storageId),
          attachmentId: String(row._id),
          checklistItemId: item.itemId,
        });
        const visit = row.visitId ? visitMap.get(String(row.visitId)) : null;
        return {
          attachmentId: String(row._id),
          storageId: String(row.storageId),
          imageUrl: photoUrlByStorage.get(String(row.storageId)) ?? null,
          evidenceSource: row.evidenceSource,
          evidenceType: row.evidenceType,
          uploadedAt: row.uploadedAt ?? row.attachedAt,
          caption: row.caption ?? null,
          workCycle: row.workCycle,
          visitId: String(row.visitId),
          visitPurpose: visit?.visitPurpose ?? null,
          checklistId: String(row.checklistId),
          checklistItemId: item.itemId,
          checklistItemTitle: item.title,
          isReusedReference: Boolean(row.isReusedReference),
          commentCount: metrics.commentCount,
          unreadCommentCount: metrics.unreadCommentCount,
          advisoryStatus: metrics.latestAdvisoryStatus,
        };
      });

      const requiresPhoto =
        item.evidenceRequirement === 'before_photo' ||
        item.evidenceRequirement === 'after_photo' ||
        item.evidenceRequirement === 'both';
      const minRequiredCount =
        item.minPhotos ?? (item.evidenceRequirement === 'both' ? 2 : requiresPhoto ? 1 : 0);
      const totalCommentCount = attachedPhotos.reduce((s: number, p: any) => s + p.commentCount, 0);
      const unreadCommentCount = attachedPhotos.reduce(
        (s: number, p: any) => s + p.unreadCommentCount,
        0
      );
      const hasAttentionPhoto = attachedPhotos.some(
        (p: any) =>
          p.advisoryStatus === 'clarification_requested' ||
          p.advisoryStatus === 'additional_evidence_requested'
      );
      const isMissingEvidence = requiresPhoto && attachedPhotos.length < minRequiredCount;

      return {
        itemId: item.itemId,
        title: item.title,
        description: item.description ?? '',
        phase: item.phase,
        required: Boolean(item.required),
        status: item.status,
        evidenceRequirement: item.evidenceRequirement,
        minRequiredCount,
        attachedCount: attachedPhotos.length,
        completionNotes: item.completionNotes ?? null,
        blockedReason: item.blockedReason ?? null,
        attachedPhotos,
        totalCommentCount,
        unreadCommentCount,
        hasAttentionPhoto,
        isMissingEvidence,
      };
    });

    const totalComments = comments.length;
    const unreadComments = comments.filter(
      (c: any) => c.authorRole !== 'field_officer' && !c.readByFieldOfficerAt
    ).length;
    const attentionCount = checklistReviewItems.filter(
      (i: any) => i.hasAttentionPhoto || i.isMissingEvidence
    ).length;

    return {
      issueId: issue._id,
      issueCode: issue.issueCode,
      issueTitle: issue.title,
      issueStatus: issue.status,
      currentWorkCycle: currentCycle,
      viewerRole: viewer.role,
      hasActiveCheckIn: Boolean(activeVisit),
      totalUniqueCount: photos.length,
      totalComments,
      unreadComments,
      attentionCount,
      categories,
      photos,
      checklistId: activeChecklist?._id ?? null,
      checklistStatus: activeChecklist?.status ?? null,
      checklistReviewItems,
    };
  },
});

export const getEvidenceComments = query({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
    storageId: v.optional(v.string()),
    attachmentId: v.optional(v.id('checklistEvidence')),
    checklistItemId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) throw new ConvexError('Issue not found.');

    const viewer = await authorizeChecklistViewer(ctx, args.userId, issue);

    const raw = args.storageId
      ? await ctx.db
          .query('evidenceComments')
          .withIndex('by_issue_storage', (q: any) =>
            q.eq('issueId', issue._id).eq('storageId', args.storageId)
          )
          .collect()
      : await ctx.db
          .query('evidenceComments')
          .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
          .collect();

    const { matching, latestAdvisoryStatus } = computeEvidenceCommentMetrics(raw, {
      storageId: args.storageId ?? null,
      attachmentId: args.attachmentId ? String(args.attachmentId) : null,
      checklistItemId: args.checklistItemId ?? null,
    });

    return {
      comments: matching,
      latestAdvisoryStatus,
      canAddComment: true,
      canSetAdvisoryStatus: viewer.role !== 'field_officer',
      viewerRole: viewer.role,
    };
  },
});

export const addEvidenceComment = mutation({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
    storageId: v.string(),
    commentText: v.string(),
    attachmentId: v.optional(v.id('checklistEvidence')),
    checklistId: v.optional(v.id('issueChecklists')),
    checklistItemId: v.optional(v.string()),
    parentCommentId: v.optional(v.id('evidenceComments')),
    advisoryStatus: v.optional(evidenceAdvisoryStatusValidator),
  },
  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) throw new ConvexError('Issue not found.');

    // No active GPS check-in required: viewing/commenting is communication, not field mutation
    const viewer = await authorizeChecklistViewer(ctx, args.userId, issue);

    const validStorageMap = await resolveAuthorizedIssueStorageMap(ctx, issue);
    const ownedMeta = validStorageMap.get(String(args.storageId));
    if (!ownedMeta) {
      throw new ConvexError('Unauthorized: photograph does not belong to this issue.');
    }

    const cleanComment = sanitizeItemText(
      args.commentText,
      WORK_CHECKLIST_POLICY.MAX_EVIDENCE_COMMENT_LENGTH
    );
    if (cleanComment.length < WORK_CHECKLIST_POLICY.MIN_EVIDENCE_COMMENT_LENGTH) {
      throw new ConvexError(
        `Comment must be at least ${WORK_CHECKLIST_POLICY.MIN_EVIDENCE_COMMENT_LENGTH} characters.`
      );
    }

    if (args.advisoryStatus && viewer.role === 'field_officer') {
      throw new ConvexError(
        'Only Unit Officers or Administrators may update evidence review indicators.'
      );
    }

    let attachmentId = args.attachmentId ?? ownedMeta.attachmentId;
    let checklistId = args.checklistId ?? ownedMeta.checklistId;
    let checklistItemId = args.checklistItemId ?? ownedMeta.checklistItemId;
    let workCycle = ownedMeta.workCycle ?? resolveIssueWorkCycle(issue);

    if (args.attachmentId) {
      const att = await ctx.db.get(args.attachmentId);
      if (!att || String(att.issueId) !== String(issue._id) || String(att.storageId) !== String(args.storageId)) {
        throw new ConvexError('Invalid checklist attachment context for comment.');
      }
      attachmentId = att._id;
      checklistId = att.checklistId;
      checklistItemId = att.checklistItemId;
      workCycle = att.workCycle;
    }

    if (args.parentCommentId) {
      const parent = await ctx.db.get(args.parentCommentId);
      if (!parent || String(parent.issueId) !== String(issue._id) || String(parent.storageId) !== String(args.storageId)) {
        throw new ConvexError('Invalid parent comment reference.');
      }
    }

    let checklistItemTitle: string | undefined;
    if (checklistId && checklistItemId) {
      const cl = await ctx.db.get(checklistId);
      const found = (cl?.items ?? []).find((i: any) => i.itemId === checklistItemId);
      if (found?.title) checklistItemTitle = found.title;
    } else if (checklistItemId) {
      const checklists = await ctx.db
        .query('issueChecklists')
        .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
        .collect();
      for (const cl of checklists) {
        const found = (cl.items ?? []).find((i: any) => i.itemId === checklistItemId);
        if (found?.title) {
          checklistItemTitle = found.title;
          break;
        }
      }
    }

    const now = Date.now();
    const authorName = viewer.user.fullName || viewer.officer?.fullName || 'Officer';
    const commentId = await ctx.db.insert('evidenceComments', {
      issueId: issue._id,
      storageId: String(args.storageId),
      attachmentId: attachmentId ?? undefined,
      evidenceId: ownedMeta.evidenceId ?? undefined,
      checklistId: checklistId ?? undefined,
      checklistItemId: checklistItemId ?? undefined,
      checklistItemTitle,
      workCycle,
      authorUserId: viewer.user._id,
      authorName,
      authorRole: viewer.role,
      commentText: cleanComment,
      parentCommentId: args.parentCommentId ?? undefined,
      advisoryStatus: args.advisoryStatus ?? undefined,
      isEdited: false,
      editHistory: [],
      readByFieldOfficerAt: viewer.role === 'field_officer' ? now : undefined,
      createdAt: now,
      updatedAt: now,
    });

    if (viewer.role !== 'field_officer') {
      await notifyFieldOfficerAboutEvidenceComment(ctx, {
        issue,
        authorName,
        storageId: String(args.storageId),
        checklistItemTitle,
        advisoryStatus: args.advisoryStatus,
        commentText: cleanComment,
      });
    }

    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: viewer.user._id,
      performerRole: viewer.role,
      action: 'evidence_comment_added',
      actionCategory: 'verification',
      newValue: {
        commentId: String(commentId),
        storageId: String(args.storageId),
        checklistItemId: checklistItemId ?? null,
        advisoryStatus: args.advisoryStatus ?? null,
      },
      description: `${authorName} commented on evidence${checklistItemTitle ? ` (${checklistItemTitle})` : ''} for ${issue.issueCode}.`,
    });

    return await ctx.db.get(commentId);
  },
});

export const updateEvidenceAdvisoryStatus = mutation({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
    storageId: v.string(),
    advisoryStatus: evidenceAdvisoryStatusValidator,
    attachmentId: v.optional(v.id('checklistEvidence')),
    checklistId: v.optional(v.id('issueChecklists')),
    checklistItemId: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) throw new ConvexError('Issue not found.');

    const viewer = await authorizeChecklistViewer(ctx, args.userId, issue);
    if (viewer.role === 'field_officer') {
      throw new ConvexError('Only Unit Officers or Administrators can update evidence indicators.');
    }

    const validStorageMap = await resolveAuthorizedIssueStorageMap(ctx, issue);
    const ownedMeta = validStorageMap.get(String(args.storageId));
    if (!ownedMeta) {
      throw new ConvexError('Unauthorized: photograph does not belong to this issue.');
    }

    let attachmentId = args.attachmentId ?? ownedMeta.attachmentId;
    let checklistId = args.checklistId ?? ownedMeta.checklistId;
    let checklistItemId = args.checklistItemId ?? ownedMeta.checklistItemId;
    let workCycle = ownedMeta.workCycle ?? resolveIssueWorkCycle(issue);

    if (args.attachmentId) {
      const att = await ctx.db.get(args.attachmentId);
      if (!att || String(att.issueId) !== String(issue._id) || String(att.storageId) !== String(args.storageId)) {
        throw new ConvexError('Invalid checklist attachment reference.');
      }
      attachmentId = att._id;
      checklistId = att.checklistId;
      checklistItemId = att.checklistItemId;
      workCycle = att.workCycle;
    }

    let checklistItemTitle: string | undefined;
    if (checklistId && checklistItemId) {
      const cl = await ctx.db.get(checklistId);
      const found = (cl?.items ?? []).find((i: any) => i.itemId === checklistItemId);
      if (found?.title) checklistItemTitle = found.title;
    }

    const now = Date.now();
    const authorName = viewer.user.fullName || viewer.officer?.fullName || 'Unit Officer';
    const label = EVIDENCE_ADVISORY_STATUS_META[args.advisoryStatus]?.label ?? args.advisoryStatus;
    const cleanNote = args.note
      ? sanitizeItemText(args.note, WORK_CHECKLIST_POLICY.MAX_EVIDENCE_COMMENT_LENGTH)
      : '';
    const commentText =
      cleanNote.length >= WORK_CHECKLIST_POLICY.MIN_EVIDENCE_COMMENT_LENGTH
        ? cleanNote
        : `Advisory status updated to: ${label}.`;

    const commentId = await ctx.db.insert('evidenceComments', {
      issueId: issue._id,
      storageId: String(args.storageId),
      attachmentId: attachmentId ?? undefined,
      evidenceId: ownedMeta.evidenceId ?? undefined,
      checklistId: checklistId ?? undefined,
      checklistItemId: checklistItemId ?? undefined,
      checklistItemTitle,
      workCycle,
      authorUserId: viewer.user._id,
      authorName,
      authorRole: viewer.role,
      commentText,
      advisoryStatus: args.advisoryStatus,
      isEdited: false,
      editHistory: [],
      createdAt: now,
      updatedAt: now,
    });

    if (
      args.advisoryStatus === 'clarification_requested' ||
      args.advisoryStatus === 'additional_evidence_requested'
    ) {
      await notifyFieldOfficerAboutEvidenceComment(ctx, {
        issue,
        authorName,
        storageId: String(args.storageId),
        checklistItemTitle,
        advisoryStatus: args.advisoryStatus,
        commentText,
      });
    }

    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: viewer.user._id,
      performerRole: viewer.role,
      action: 'evidence_advisory_status_updated',
      actionCategory: 'verification',
      newValue: {
        commentId: String(commentId),
        storageId: String(args.storageId),
        advisoryStatus: args.advisoryStatus,
      },
      description: `${authorName} marked evidence${checklistItemTitle ? ` (${checklistItemTitle})` : ''} as ${label} on ${issue.issueCode}.`,
    });

    return { success: true, advisoryStatus: args.advisoryStatus, commentId };
  },
});

export const editEvidenceComment = mutation({
  args: {
    userId: v.id('users'),
    commentId: v.id('evidenceComments'),
    commentText: v.string(),
    advisoryStatus: v.optional(evidenceAdvisoryStatusValidator),
  },
  handler: async (ctx, args) => {
    const comment = await ctx.db.get(args.commentId);
    if (!comment) throw new ConvexError('Comment not found.');

    const issue = await ctx.db.get(comment.issueId);
    if (!issue) throw new ConvexError('Issue not found.');

    const viewer = await authorizeChecklistViewer(ctx, args.userId, issue);
    if (String(comment.authorUserId) !== String(viewer.user._id)) {
      throw new ConvexError('Unauthorized: you may only edit your own comments.');
    }

    const cleanComment = sanitizeItemText(
      args.commentText,
      WORK_CHECKLIST_POLICY.MAX_EVIDENCE_COMMENT_LENGTH
    );
    if (cleanComment.length < WORK_CHECKLIST_POLICY.MIN_EVIDENCE_COMMENT_LENGTH) {
      throw new ConvexError(
        `Comment must be at least ${WORK_CHECKLIST_POLICY.MIN_EVIDENCE_COMMENT_LENGTH} characters.`
      );
    }

    if (args.advisoryStatus && viewer.role === 'field_officer') {
      throw new ConvexError('Field Officers cannot modify advisory review statuses.');
    }

    const now = Date.now();
    const editHistory = [...(comment.editHistory ?? [])];
    if (comment.commentText !== cleanComment) {
      editHistory.push({
        previousText: comment.commentText,
        editedAt: now,
      });
    }

    await ctx.db.patch(comment._id, {
      commentText: cleanComment,
      advisoryStatus: args.advisoryStatus ?? comment.advisoryStatus,
      isEdited: true,
      editHistory,
      updatedAt: now,
    });

    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: viewer.user._id,
      performerRole: viewer.role,
      action: 'evidence_comment_edited',
      actionCategory: 'verification',
      oldValue: { commentText: comment.commentText },
      newValue: { commentText: cleanComment },
      description: `Edited evidence comment on ${issue.issueCode}.`,
    });

    return await ctx.db.get(comment._id);
  },
});

export const markEvidenceCommentsRead = mutation({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
    storageId: v.optional(v.string()),
    attachmentId: v.optional(v.id('checklistEvidence')),
  },
  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) throw new ConvexError('Issue not found.');

    const viewer = await authorizeChecklistViewer(ctx, args.userId, issue);
    if (viewer.role !== 'field_officer') {
      return { markedCount: 0 };
    }

    const comments = args.storageId
      ? await ctx.db
          .query('evidenceComments')
          .withIndex('by_issue_storage', (q: any) =>
            q.eq('issueId', issue._id).eq('storageId', args.storageId)
          )
          .collect()
      : await ctx.db
          .query('evidenceComments')
          .withIndex('by_issue', (q: any) => q.eq('issueId', issue._id))
          .collect();

    const now = Date.now();
    let markedCount = 0;
    for (const c of comments) {
      if (
        c.authorRole !== 'field_officer' &&
        !c.readByFieldOfficerAt &&
        doesCommentMatchTarget(c, {
          storageId: args.storageId ?? null,
          attachmentId: args.attachmentId ? String(args.attachmentId) : null,
        })
      ) {
        await ctx.db.patch(c._id, { readByFieldOfficerAt: now });
        markedCount += 1;
      }
    }

    return { markedCount };
  },
});

export async function handleIssueReworkChecklistTransition(
  ctx: any,
  params: {
    issue: any;
    nextWorkCycle: number;
    performedByUserId: Id<'users'>;
    reworkNote?: string;
    reasons?: string[];
  }
) {
  const prevCycle = Math.max(1, params.nextWorkCycle - 1);
  const existingPrev = await ctx.db
    .query('issueChecklists')
    .withIndex('by_issue_cycle', (q: any) =>
      q.eq('issueId', params.issue._id).eq('workCycle', prevCycle)
    )
    .collect();

  const now = Date.now();
  let priorItems: IssueChecklistItemRecord[] = [];
  let hadPriorChecklist = false;

  for (const prev of existingPrev) {
    if (prev.status !== 'superseded') {
      hadPriorChecklist = true;
      priorItems = prev.items ?? [];
      await ctx.db.patch(prev._id, {
        status: 'rework_required',
        supersededReason: params.reworkNote || 'Returned for rework by Unit Officer',
        updatedAt: now,
      });
    }
  }

  // Carry forward incomplete or rework-focused checklist as draft for UO review (never auto-approved)
  if (hadPriorChecklist || params.issue.workChecklistPolicyApplied) {
    const effectiveTemplate = await resolveEffectiveTemplateForIssue(ctx, {
      category: params.issue.category,
      subCategory: extractIssueSubCategory(params.issue),
      priority: params.issue.priority,
      city: params.issue.city,
    });

    const baseItems = templateItemsToIssueItems(
      effectiveTemplate.items,
      effectiveTemplate.sourceScope === 'city' ? 'city_template' : 'system_template'
    );

    const existingTitles = new Set(baseItems.map((i) => i.title.toLowerCase().trim()));
    const reworkCarryItems: IssueChecklistItemRecord[] = priorItems
      .filter((item) => item.status !== 'completed')
      .slice(0, 4)
      .map((item, idx) => ({
        itemId: makeItemId('rwk', idx, item.title),
        title: item.title,
        description: item.description,
        phase: item.phase,
        required: true,
        protected: Boolean(item.protected),
        startWorkGate: item.phase === 'pre_work' ? Boolean(item.startWorkGate) : false,
        evidenceRequirement: item.evidenceRequirement,
        source: 'rework',
        order: baseItems.length + idx + 1,
        status: 'pending',
        notApplicableReviewStatus: 'not_required',
        linkedEvidenceStorageIds: [],
        linkedBeforeStorageIds: [],
        linkedAfterStorageIds: [],
      }));

    if (params.reworkNote && params.reworkNote.trim().length >= 5) {
      reworkCarryItems.unshift({
        itemId: makeItemId('rwk_note', 0, params.reworkNote),
        title: sanitizeItemText(`Address rework directive: ${params.reworkNote.trim()}`, 120),
        description: params.reasons?.length ? `Rework reasons: ${params.reasons.join(', ')}` : undefined,
        phase: 'work_execution',
        required: true,
        protected: false,
        startWorkGate: false,
        evidenceRequirement: 'after_photo',
        source: 'rework',
        order: 1,
        status: 'pending',
        notApplicableReviewStatus: 'not_required',
        linkedEvidenceStorageIds: [],
        linkedBeforeStorageIds: [],
        linkedAfterStorageIds: [],
      });
    }

    const combined = [...baseItems];
    for (const c of reworkCarryItems) {
      if (combined.length >= WORK_CHECKLIST_POLICY.MAX_ITEMS_PER_CHECKLIST) break;
      if (!existingTitles.has(c.title.toLowerCase().trim())) {
        existingTitles.add(c.title.toLowerCase().trim());
        combined.push(c);
      }
    }

    const newDraftId = await ctx.db.insert('issueChecklists', {
      issueId: params.issue._id,
      workCycle: params.nextWorkCycle,
      category: normalizeCategoryKey(params.issue.category),
      subCategory: extractIssueSubCategory(params.issue),
      templateId: effectiveTemplate.templateId ?? undefined,
      templateVersion: effectiveTemplate.templateVersion,
      generationSource: 'rework_carry_forward',
      status: 'draft',
      items: combined.map((i, idx) => ({ ...i, order: idx + 1 })),
      createdBy: params.performedByUserId,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(params.issue._id, {
      activeChecklistId: newDraftId,
      workChecklistPolicyApplied: true,
    });

    await auditIssueActionMobile(ctx, {
      issue: params.issue,
      performedByUserId: params.performedByUserId,
      performerRole: 'unit_officer',
      action: 'rework_checklist_draft_created',
      actionCategory: 'rework',
      newValue: {
        checklistId: String(newDraftId),
        workCycle: params.nextWorkCycle,
        itemCount: combined.length,
      },
      description: `Created Cycle #${params.nextWorkCycle} rework checklist draft (pending UO approval) for issue ${params.issue.issueCode}.`,
    });
  }
}

export async function markChecklistSubmitted(ctx: any, issueId: Id<'issues'>, workCycle: number) {
  const checklist = await resolveActiveIssueChecklist(ctx, issueId, workCycle);
  if (checklist && ['approved', 'in_progress'].includes(checklist.status)) {
    await ctx.db.patch(checklist._id, {
      status: 'submitted',
      updatedAt: Date.now(),
    });
  }
}

export async function markChecklistVerified(ctx: any, issueId: Id<'issues'>, workCycle: number) {
  const checklist = await resolveActiveIssueChecklist(ctx, issueId, workCycle);
  if (checklist && checklist.status !== 'superseded') {
    await ctx.db.patch(checklist._id, {
      status: 'verified',
      updatedAt: Date.now(),
    });
  }
}

export async function supersedeChecklistsForIssue(
  ctx: any,
  issueId: Id<'issues'>,
  reason: string,
  workCycle?: number
) {
  const checklists =
    workCycle !== undefined
      ? await ctx.db
          .query('issueChecklists')
          .withIndex('by_issue_cycle', (q: any) => q.eq('issueId', issueId).eq('workCycle', workCycle))
          .collect()
      : await ctx.db
          .query('issueChecklists')
          .withIndex('by_issue', (q: any) => q.eq('issueId', issueId))
          .collect();

  const now = Date.now();
  for (const c of checklists) {
    if (c.status !== 'superseded' && c.status !== 'verified') {
      await ctx.db.patch(c._id, {
        status: 'superseded',
        supersededReason: reason,
        updatedAt: now,
      });
    }
  }
}
