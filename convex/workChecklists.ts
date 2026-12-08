import { ConvexError, v } from 'convex/values';
import { internalMutation, internalQuery, mutation, query } from './_generated/server';
import { Id } from './_generated/dataModel';
import {
  CHECKLIST_BLOCKED_REASON_CODES,
  CHECKLIST_NA_REASON_CODES,
  ChecklistEvidenceRequirement,
  ChecklistItemSource,
  ChecklistItemStatus,
  ChecklistPhase,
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
} from '../lib/checklistConfig';
import {
  evaluateIssueVisitCompliance,
  isUnitOfficerInJurisdiction,
  resolveApprovedFieldOfficer,
  resolveApprovedUnitOfficer,
  resolveAuthenticatedUser,
  resolveIssueWorkCycle,
} from './fieldVisits';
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
    const { compliance } = await evaluateIssueChecklistCompliance(ctx, { issue });

    const templateInfo =
      viewer.role === 'unit_officer' || viewer.role === 'admin' || viewer.role === 'city_admin'
        ? await resolveEffectiveTemplateForIssue(ctx, {
            category: issue.category,
            subCategory: extractIssueSubCategory(issue),
            priority: issue.priority,
            city: issue.city,
          })
        : null;

    return {
      checklist,
      compliance,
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
        // Auto-link latest matching issue photo if exactly 1+ exists and Field Officer marks completed
        const issueBefore = (issue.beforePhotos ?? []).map(String);
        const issueAfter = (issue.afterPhotos ?? []).map(String);
        if (
          (targetItem.evidenceRequirement === 'before_photo' || targetItem.evidenceRequirement === 'both') &&
          (nextItem.linkedBeforeStorageIds?.length ?? 0) === 0 &&
          issueBefore.length > 0
        ) {
          nextItem.linkedBeforeStorageIds = [issueBefore[issueBefore.length - 1]];
        }
        if (
          (targetItem.evidenceRequirement === 'after_photo' || targetItem.evidenceRequirement === 'both') &&
          (nextItem.linkedAfterStorageIds?.length ?? 0) === 0 &&
          issueAfter.length > 0
        ) {
          nextItem.linkedAfterStorageIds = [issueAfter[issueAfter.length - 1]];
        }
        nextItem.linkedEvidenceStorageIds = Array.from(
          new Set([
            ...(nextItem.linkedEvidenceStorageIds ?? []),
            ...(nextItem.linkedBeforeStorageIds ?? []),
            ...(nextItem.linkedAfterStorageIds ?? []),
          ])
        );

        if (
          !doesItemHaveRequiredEvidence(nextItem, issueBefore, issueAfter)
        ) {
          const label =
            targetItem.evidenceRequirement === 'before_photo'
              ? 'a Before photo'
              : targetItem.evidenceRequirement === 'after_photo'
              ? 'an After photo'
              : 'Before and After photos';
          throw new ConvexError(`Upload and attach ${label} before marking this task Complete.`);
        }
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
