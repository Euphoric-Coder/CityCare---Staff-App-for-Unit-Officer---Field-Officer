import { requireApprovedFieldOfficer } from './officerAuth';
import { v, ConvexError } from 'convex/values';
import { mutation, query } from './_generated/server';
import { Id } from './_generated/dataModel';
import { auditIssueActionMobile } from './mobileAuditLogger';
import { evaluateIssueVisitCompliance, resolveApprovedFieldOfficer } from './fieldVisits';
import { evaluateIssueChecklistCompliance, markChecklistSubmitted } from './workChecklists';
import {
  resolveEffectiveVisitVerification,
  resolveIssueWorkCycle,
  SITE_VISIT_POLICY,
} from '../lib/siteVisitConfig';

export const getFieldOfficerByUserId = query({
  args: { userId: v.id('users') },
  handler: async (ctx, args) => {
    const officer = await ctx.db
      .query('fieldOfficers')
      .withIndex('by_user', (q) => q.eq('userId', args.userId))
      .unique();

    if (!officer) return null;

    let profilePictureUrl = null;
    if (officer.profilePicture) {
      profilePictureUrl = await ctx.storage.getUrl(officer.profilePicture);
    }

    return {
      ...officer,
      profilePictureUrl,
    };
  },
});

export const updateFieldOfficerProfilePicture = mutation({
  args: {
    userId: v.id('users'),
    profilePicture: v.optional(v.id('_storage')),
  },
  handler: async (ctx, args) => {
    const officer = await ctx.db
      .query('fieldOfficers')
      .withIndex('by_user', (q) => q.eq('userId', args.userId))
      .unique();

    if (!officer) throw new Error('Field Officer not found');

    // Delete old profile picture from storage
    if (officer.profilePicture) {
      await ctx.storage.delete(officer.profilePicture);
    }

    await ctx.db.patch(officer._id, {
      profilePicture: args.profilePicture,
    });

    return { success: true };
  },
});

export const getFieldOfficerIssues = query({
  args: { userId: v.id('users') },

  handler: async (ctx, args) => {
    await requireApprovedFieldOfficer(ctx, args.userId);
    const officer = await ctx.db
      .query('fieldOfficers')
      .withIndex('by_user', (q) => q.eq('userId', args.userId))
      .unique();

    if (!officer) return [];

    // Fetch Issues using by_assigned_field_officer index (canonical source for Field Officer issues)
    const issues = await ctx.db
      .query('issues')
      .withIndex('by_assigned_field_officer', (q) => q.eq('assignedFieldOfficer', officer.userId))
      .collect();

    const validIssues = issues.filter(Boolean);

    const enrichedIssues = await Promise.all(
      validIssues.map(async (issue) => {
        if (!issue) return null;

        const citizen = await ctx.db
          .query('citizens')
          .withIndex('by_user', (q) => q.eq('userId', issue.reportedBy))
          .unique();

        const photoUrl = await Promise.all(
          (issue.photos || []).map(async (fileId) => {
            const url = await ctx.storage.getUrl(fileId);
            return url;
          })
        );

        let videoUrl = null;
        if (issue.videos) {
          videoUrl = await ctx.storage.getUrl(issue.videos);
        }

        return {
          ...issue,
          photoUrl,
          videoUrl,

          citizenDetails: {
            fullName: citizen?.fullName ?? 'Unknown',
            email: citizen?.email ?? 'N/A',
            phone: citizen?.phone ?? 'N/A',
          },
        };
      })
    );

    return enrichedIssues.filter(Boolean);
  },
});

export const getIssueById = query({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
  },

  handler: async (ctx, args) => {
    await requireApprovedFieldOfficer(ctx, args.userId);
    const issue = await ctx.db.get(args.issueId);

    if (!issue) return null;

    const citizen = await ctx.db
      .query('citizens')
      .withIndex('by_user', (q) => q.eq('userId', issue.reportedBy))
      .unique();

    let fieldOfficerDetails = null;

    if (issue.assignedFieldOfficer) {
      const fo = await ctx.db
        .query('fieldOfficers')
        .withIndex('by_user', (q) => q.eq('userId', issue.assignedFieldOfficer as Id<'users'>))
        .unique();

      if (fo) {
        const foUser = await ctx.db.get(fo.userId);

        fieldOfficerDetails = {
          _id: fo._id,
          userId: fo.userId,
          fullName: foUser?.fullName || fo.fullName,
          email: fo.email,
          phone: fo.phone,
          rating: fo.rating,
          efficiencyScore: fo.efficiencyScore,
          currentActiveIssues: fo.currentActiveIssues,
          maxIssueCapacity: fo.maxIssueCapacity,
          workloadPercentage: (fo.currentActiveIssues / fo.maxIssueCapacity) * 100,
          specialisations: fo.specialisations,
        };
      }
    }

    const photoUrl = await Promise.all(
      (issue.photos || []).map(async (fileId) => {
        const url = await ctx.storage.getUrl(fileId);
        return url;
      })
    );

    const beforePhotos = await Promise.all(
      (issue.beforePhotos || []).map(async (fileId) => {
        const url = await ctx.storage.getUrl(fileId);
        return url;
      })
    );

    const afterPhotos = await Promise.all(
      (issue.afterPhotos || []).map(async (fileId) => {
        const url = await ctx.storage.getUrl(fileId);
        return url;
      })
    );

    let videoUrl = null;
    if (issue.videos) {
      videoUrl = await ctx.storage.getUrl(issue.videos);
    }

    // Resolve active-cycle verification draft if present
    const currentWorkCycle = resolveIssueWorkCycle(issue);
    let resolvedDraft = null;
    if (issue.verificationDraft && issue.verificationDraft.workCycle === currentWorkCycle) {
      const draftBeforeUrls = await Promise.all(
        (issue.verificationDraft.beforePhotos || []).map((id) => ctx.storage.getUrl(id))
      );
      const draftAfterUrls = await Promise.all(
        (issue.verificationDraft.afterPhotos || []).map((id) => ctx.storage.getUrl(id))
      );
      resolvedDraft = {
        ...issue.verificationDraft,
        beforePhotoUrls: draftBeforeUrls,
        afterPhotoUrls: draftAfterUrls,
      };
    }

    return {
      ...issue,
      workCycle: currentWorkCycle,
      verificationDraft: resolvedDraft,
      citizenDetails: {
        fullName: citizen?.fullName ?? 'Unknown',
        email: citizen?.email ?? 'N/A',
        phone: citizen?.phone ?? 'N/A',
      },
      photoUrl,
      beforePhotos,
      beforePhotosId: issue.beforePhotos,
      afterPhotos,
      afterPhotosId: issue.afterPhotos,
      videoUrl,
      fieldOfficerDetails,
    };
  },
});

export const authorizeResolutionUpload = mutation({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
    evidenceType: v.union(v.literal('before'), v.literal('after')),
  },

  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const issue = await ctx.db.get(args.issueId);
    if (!issue) {
      throw new ConvexError('Issue not found.');
    }

    const compliance = await evaluateIssueVisitCompliance(ctx, {
      issue,
      officerUserId: user._id,
      officerProfileId: officer._id,
    });

    if (!compliance.actions.uploadEvidence.allowed) {
      throw new ConvexError(compliance.actions.uploadEvidence.message);
    }

    const checklistGate = await evaluateIssueChecklistCompliance(ctx, {
      issue,
      context: 'evidence',
    });
    if (!checklistGate.compliance.canUploadEvidence) {
      throw new ConvexError(
        checklistGate.compliance.blockingReasons[0] ||
          'An approved Work Checklist is required before authorizing evidence uploads.'
      );
    }

    const activeVisit = compliance.activeVisit;
    if (!activeVisit) {
      throw new ConvexError(
        'An active work-related site visit is required before authorizing evidence uploads.'
      );
    }

    const now = Date.now();
    const expiresAt = now + SITE_VISIT_POLICY.EVIDENCE_UPLOAD_AUTH_TTL_MS;
    const workCycle = compliance.workCycle;

    if (typeof issue.workCycle !== 'number') {
      await ctx.db.patch(issue._id, { workCycle });
    }

    const evidenceId = await ctx.db.insert('issueEvidence', {
      issueId: issue._id,
      visitId: activeVisit._id,
      fieldOfficerId: officer._id,
      fieldOfficerUserId: officer.userId,
      workCycle,
      evidenceType: args.evidenceType,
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
      workCycle,
      authorizedAt: now,
      expiresAt,
    };
  },
});

export const retryResolutionUploadUrl = mutation({
  args: {
    userId: v.id('users'),
    evidenceId: v.id('issueEvidence'),
  },

  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const evidence = await ctx.db.get(args.evidenceId);
    if (!evidence) {
      throw new ConvexError('Upload authorization record not found.');
    }

    if (evidence.fieldOfficerId !== officer._id || evidence.fieldOfficerUserId !== user._id) {
      throw new ConvexError('Unauthorized: you cannot retry another officer’s evidence upload.');
    }

    if (evidence.uploadStatus !== 'authorized') {
      throw new ConvexError(
        'This evidence upload is no longer pending and cannot be retried to upload new files.'
      );
    }

    const issue = await ctx.db.get(evidence.issueId);
    if (!issue) {
      throw new ConvexError('Associated issue not found.');
    }

    if (!issue.assignedFieldOfficer || issue.assignedFieldOfficer !== officer.userId) {
      throw new ConvexError('Unauthorized: this issue is no longer assigned to you.');
    }

    const currentCycle = resolveIssueWorkCycle(issue);
    if (evidence.workCycle !== currentCycle) {
      throw new ConvexError('Upload authorization expired because a new work cycle has begun.');
    }

    const boundVisit = await ctx.db.get(evidence.visitId);
    if (
      !boundVisit ||
      boundVisit.status === 'cancelled' ||
      resolveEffectiveVisitVerification(boundVisit).hasRejectedReview
    ) {
      throw new ConvexError('The site visit backing this upload authorization is no longer valid.');
    }

    const now = Date.now();
    if (now > evidence.expiresAt) {
      throw new ConvexError(
        'The retry window for this upload has expired. Start a valid work visit to authorize new uploads.'
      );
    }

    if ((evidence.retryCount ?? 0) >= SITE_VISIT_POLICY.MAX_EVIDENCE_UPLOAD_RETRIES) {
      throw new ConvexError('Maximum upload retries exceeded for this evidence item.');
    }

    await ctx.db.patch(evidence._id, {
      retryCount: (evidence.retryCount ?? 0) + 1,
    });

    const uploadUrl = await ctx.storage.generateUploadUrl();

    return {
      evidenceId: evidence._id,
      uploadUrl,
      workCycle: currentCycle,
      retryCount: (evidence.retryCount ?? 0) + 1,
      expiresAt: evidence.expiresAt,
    };
  },
});

export const attachResolutionEvidence = mutation({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
    evidenceId: v.id('issueEvidence'),
    storageId: v.id('_storage'),
    coordinates: v.optional(
      v.object({
        latitude: v.number(),
        longitude: v.number(),
      })
    ),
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

    const normalizedStatus = String(issue.status ?? '')
      .trim()
      .toLowerCase();
    if (
      !['in_progress', 'rework_required', 'rework_requested', 'reopened'].includes(normalizedStatus)
    ) {
      throw new ConvexError(`Evidence cannot be attached while issue status is "${issue.status}".`);
    }

    const evidence = await ctx.db.get(args.evidenceId);
    if (!evidence) {
      throw new ConvexError('Missing server upload authorization for this evidence item.');
    }

    if (
      evidence.issueId !== issue._id ||
      evidence.fieldOfficerId !== officer._id ||
      evidence.fieldOfficerUserId !== user._id
    ) {
      throw new ConvexError('Unauthorized evidence attachment reference.');
    }

    if (evidence.uploadStatus !== 'authorized') {
      throw new ConvexError('This upload authorization has already been used or revoked.');
    }

    const currentCycle = resolveIssueWorkCycle(issue);
    if (evidence.workCycle !== currentCycle) {
      throw new ConvexError('Stale upload authorization from a previous work cycle.');
    }

    const now = Date.now();
    if (now > evidence.expiresAt) {
      throw new ConvexError('Upload authorization window has expired.');
    }

    const boundVisit = await ctx.db.get(evidence.visitId);
    if (
      !boundVisit ||
      boundVisit.issueId !== issue._id ||
      boundVisit.fieldOfficerId !== officer._id ||
      boundVisit.status === 'cancelled' ||
      resolveEffectiveVisitVerification(boundVisit).hasRejectedReview
    ) {
      throw new ConvexError('The site visit authorizing this upload is no longer valid.');
    }

    if (
      SITE_VISIT_POLICY.ENFORCE_CHECKIN_FOR_EVIDENCE_UPLOAD &&
      boundVisit.status !== 'completed'
    ) {
      const compliance = await evaluateIssueVisitCompliance(ctx, {
        issue,
        officerUserId: user._id,
        officerProfileId: officer._id,
      });
      if (!compliance.actions.uploadEvidence.allowed) {
        throw new ConvexError(compliance.actions.uploadEvidence.message);
      }
    }

    // Verify storage object actually exists and is not bound elsewhere
    const storageMeta = await ctx.db.system.get(args.storageId);
    if (!storageMeta) {
      throw new ConvexError('Uploaded storage object was not found.');
    }

    const duplicateStorageUse = await ctx.db
      .query('issueEvidence')
      .withIndex('by_storage', (q) => q.eq('storageId', args.storageId))
      .first();
    if (duplicateStorageUse && duplicateStorageUse._id !== evidence._id) {
      throw new ConvexError('This storage object is already attached to another evidence record.');
    }

    // Supersede earlier attached items of the same type in this cycle (preserving historical storage files)
    const priorInCycle = await ctx.db
      .query('issueEvidence')
      .withIndex('by_issue_cycle', (q) => q.eq('issueId', issue._id).eq('workCycle', currentCycle))
      .collect();

    for (const prev of priorInCycle) {
      if (
        prev._id !== evidence._id &&
        prev.evidenceType === evidence.evidenceType &&
        prev.uploadStatus === 'attached'
      ) {
        await ctx.db.patch(prev._id, { uploadStatus: 'superseded' });
      }
    }

    await ctx.db.patch(evidence._id, {
      storageId: args.storageId,
      uploadStatus: 'attached',
      attachedAt: now,
    });

    const existingDraft =
      issue.verificationDraft && issue.verificationDraft.workCycle === currentCycle
        ? issue.verificationDraft
        : {
            workCycle: currentCycle,
            notes: undefined,
            beforePhotos: undefined,
            afterPhotos: undefined,
            beforeLocation: undefined,
            afterLocation: undefined,
            updatedAt: now,
          };

    const nextDraft = {
      ...existingDraft,
      workCycle: currentCycle,
      beforePhotos:
        evidence.evidenceType === 'before' ? [args.storageId] : existingDraft.beforePhotos,
      afterPhotos: evidence.evidenceType === 'after' ? [args.storageId] : existingDraft.afterPhotos,
      beforeLocation:
        evidence.evidenceType === 'before' && args.coordinates
          ? args.coordinates
          : existingDraft.beforeLocation,
      afterLocation:
        evidence.evidenceType === 'after' && args.coordinates
          ? args.coordinates
          : existingDraft.afterLocation,
      updatedAt: now,
    };

    await ctx.db.patch(issue._id, {
      workCycle: currentCycle,
      verificationDraft: nextDraft,
    });

    const imageUrl = await ctx.storage.getUrl(args.storageId);

    return {
      evidenceId: evidence._id,
      storageId: args.storageId,
      url: imageUrl,
      evidenceType: evidence.evidenceType,
      visitId: evidence.visitId,
      workCycle: currentCycle,
      attachedAt: now,
    };
  },
});

export const saveResolutionDraft = mutation({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
    notes: v.optional(v.string()),
    beforeLocation: v.optional(
      v.object({
        latitude: v.number(),
        longitude: v.number(),
      })
    ),
    afterLocation: v.optional(
      v.object({
        latitude: v.number(),
        longitude: v.number(),
      })
    ),
  },

  handler: async (ctx, args) => {
    const { user, officer } = await resolveApprovedFieldOfficer(ctx, args.userId);
    const issue = await ctx.db.get(args.issueId);
    if (!issue) {
      throw new ConvexError('Issue not found.');
    }

    if (!issue.assignedFieldOfficer || issue.assignedFieldOfficer !== user._id) {
      throw new ConvexError('Unauthorized: this issue is not assigned to you.');
    }

    const compliance = await evaluateIssueVisitCompliance(ctx, {
      issue,
      officerUserId: user._id,
      officerProfileId: officer._id,
    });

    const currentCycle = compliance.workCycle;
    const hasExistingCycleDraft =
      Boolean(issue.verificationDraft) && issue.verificationDraft?.workCycle === currentCycle;

    // Allow saving notes/locations while checked in OR updating draft remarks post-checkout before submit
    if (
      !compliance.actions.uploadEvidence.allowed &&
      !compliance.actions.submitResolution.allowed &&
      !hasExistingCycleDraft
    ) {
      throw new ConvexError(compliance.actions.uploadEvidence.message);
    }

    const now = Date.now();
    const existing = hasExistingCycleDraft
      ? issue.verificationDraft!
      : {
          workCycle: currentCycle,
          notes: undefined,
          beforePhotos: undefined,
          afterPhotos: undefined,
          beforeLocation: undefined,
          afterLocation: undefined,
          updatedAt: now,
        };

    const nextDraft = {
      ...existing,
      workCycle: currentCycle,
      notes: args.notes !== undefined ? args.notes : existing.notes,
      beforeLocation: args.beforeLocation ?? existing.beforeLocation,
      afterLocation: args.afterLocation ?? existing.afterLocation,
      updatedAt: now,
    };

    await ctx.db.patch(issue._id, {
      workCycle: currentCycle,
      verificationDraft: nextDraft,
    });

    return {
      success: true,
      verificationDraft: nextDraft,
    };
  },
});

export const startWork = mutation({
  args: {
    issueId: v.id('issues'),
    userId: v.id('users'),
  },

  handler: async (ctx, args) => {
    const { user: fieldOfficer, officer: officerProfile } = await resolveApprovedFieldOfficer(
      ctx,
      args.userId
    );
    const issue = await ctx.db.get(args.issueId);
    if (!issue) throw new ConvexError('Issue not found');

    const compliance = await evaluateIssueVisitCompliance(ctx, {
      issue,
      officerUserId: fieldOfficer._id,
      officerProfileId: officerProfile._id,
    });

    if (!compliance.actions.startWork.allowed) {
      throw new ConvexError(compliance.actions.startWork.message);
    }

    const checklistGate = await evaluateIssueChecklistCompliance(ctx, {
      issue,
      context: 'start_work',
    });
    if (!checklistGate.compliance.canStartWork) {
      throw new ConvexError(
        checklistGate.compliance.blockingReasons[0] ||
          'Work Checklist must be approved and pre-work gates completed before starting work.'
      );
    }

    const now = Date.now();

    // Update issue status to "in_progress" and ensure workCycle is initialized
    await ctx.db.patch(args.issueId, {
      status: 'in_progress',
      workCycle: compliance.workCycle,
    });

    // Add entry to issue timeline
    await ctx.db.insert('issueUpdates', {
      issueId: args.issueId,
      status: 'in_progress',
      comment: `Field Officer ${fieldOfficer.fullName} has started work on this issue - "${issue.title}" with Issue Code "${issue.issueCode}".`,
      updatedBy: args.userId,
      role: 'field_officer',
      attachments: [],
      scope: 'officer_and_citizen',
      createdAt: now,
    });

    // Notify Citizen
    await ctx.db.insert('notifications', {
      userId: issue.reportedBy,
      issueId: args.issueId,
      title: `Field Officer ${fieldOfficer.fullName} has started work on ${issue.issueCode}`,
      message: `Field Officer ${fieldOfficer.fullName} has started work on your issue "${issue.title}" (${issue.issueCode}).`,
      type: 'in_progress',
      read: false,
      createdAt: now,
    });

    // Notify Field Officer
    await ctx.db.insert('notifications', {
      userId: issue.assignedFieldOfficer as Id<'users'>,
      issueId: args.issueId,
      title: `You have started work on ${issue.issueCode}`,
      message: `You have started work on this issue - "${issue.title}" (${issue.issueCode}).`,
      type: 'in_progress',
      read: false,
      createdAt: now,
    });

    // Notify Unit Officer
    if (issue.assignedUnitOfficer) {
      await ctx.db.insert('notifications', {
        userId: issue.assignedUnitOfficer as Id<'users'>,
        issueId: args.issueId,
        title: `Field Officer ${fieldOfficer.fullName} has started work on ${issue.issueCode}`,
        message: `Field Officer ${fieldOfficer.fullName} has started work on this issue - "${issue.title}" (${issue.issueCode}).`,
        type: 'in_progress',
        read: false,
        createdAt: now,
      });
    }

    // Audit log
    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: args.userId,
      performerRole: 'field_officer',
      action: 'work_started',
      actionCategory: 'issue',
      oldValue: {
        status: issue.status,
      },
      newValue: {
        status: 'in_progress',
        workCycle: compliance.workCycle,
        activeVisitId: compliance.activeVisit?._id ? String(compliance.activeVisit._id) : null,
      },
      description: `Field Officer started work on ${issue.issueCode}.`,
    });

    return { success: true };
  },
});

async function verifySubmittedEvidenceIds(
  ctx: any,
  params: {
    issue: any;
    officerProfileId: Id<'fieldOfficers'>;
    officerUserId: Id<'users'>;
    workCycle: number;
    submittedIds: Id<'_storage'>[] | undefined;
    evidenceType: 'before' | 'after';
  }
) {
  const list = params.submittedIds ?? [];
  if (list.length === 0) return;

  const isReworkState =
    params.issue.status === 'rework_required' ||
    params.issue.status === 'rework_requested' ||
    params.issue.isReopened === true;

  const priorAttachedOnIssue =
    params.evidenceType === 'before'
      ? (params.issue.beforePhotos ?? []).map(String)
      : (params.issue.afterPhotos ?? []).map(String);

  const cycleEvidenceDocs = await ctx.db
    .query('issueEvidence')
    .withIndex('by_issue_cycle', (q: any) =>
      q.eq('issueId', params.issue._id).eq('workCycle', params.workCycle)
    )
    .collect();

  for (const storageId of list) {
    // Allow unchanged evidence carried forward from an earlier rework/reopen cycle on this issue
    if (isReworkState && priorAttachedOnIssue.includes(String(storageId))) {
      continue;
    }

    const storageMeta = await ctx.db.system.get(storageId);
    if (!storageMeta) {
      throw new ConvexError('Submitted evidence storage reference does not exist.');
    }

    if (SITE_VISIT_POLICY.ENFORCE_CHECKIN_FOR_EVIDENCE_UPLOAD) {
      const authorizedMatch = cycleEvidenceDocs.find(
        (doc: any) =>
          String(doc.storageId) === String(storageId) &&
          doc.fieldOfficerId === params.officerProfileId &&
          doc.fieldOfficerUserId === params.officerUserId &&
          doc.evidenceType === params.evidenceType &&
          doc.uploadStatus === 'attached'
      );

      if (!authorizedMatch) {
        throw new ConvexError(
          `Official ${params.evidenceType} evidence must be uploaded during an authorized active work visit in the current work cycle.`
        );
      }
    }
  }
}

export const submitFieldOfficerWork = mutation({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),

    beforePhotos: v.optional(v.array(v.id('_storage'))),
    afterPhotos: v.optional(v.array(v.id('_storage'))),

    beforeLocation: v.optional(
      v.object({
        latitude: v.number(),
        longitude: v.number(),
      })
    ),

    afterLocation: v.optional(
      v.object({
        latitude: v.number(),
        longitude: v.number(),
      })
    ),

    notes: v.string(),

    fieldOfficerId: v.id('users'),
  },

  handler: async (ctx, args) => {
    const { user: fieldOfficer, officer: officerProfile } = await resolveApprovedFieldOfficer(
      ctx,
      args.userId
    );
    const issue = await ctx.db.get(args.issueId);
    if (!issue) throw new ConvexError('Issue not found');

    if (String(args.fieldOfficerId) !== String(args.userId)) {
      throw new ConvexError('Unauthorized: submitter identity mismatch.');
    }

    const compliance = await evaluateIssueVisitCompliance(ctx, {
      issue,
      officerUserId: fieldOfficer._id,
      officerProfileId: officerProfile._id,
    });

    if (!compliance.actions.submitResolution.allowed) {
      throw new ConvexError(compliance.actions.submitResolution.message);
    }

    const checklistGate = await evaluateIssueChecklistCompliance(ctx, {
      issue: {
        ...issue,
        beforePhotos: args.beforePhotos,
        afterPhotos: args.afterPhotos,
      },
      context: 'submit',
    });
    if (!checklistGate.compliance.canSubmitResolution) {
      throw new ConvexError(
        checklistGate.compliance.blockingReasons[0] ||
          'All mandatory Work Checklist tasks and linked evidence must be completed before final submission.'
      );
    }

    await verifySubmittedEvidenceIds(ctx, {
      issue,
      officerProfileId: officerProfile._id,
      officerUserId: fieldOfficer._id,
      workCycle: compliance.workCycle,
      submittedIds: args.beforePhotos,
      evidenceType: 'before',
    });

    await verifySubmittedEvidenceIds(ctx, {
      issue,
      officerProfileId: officerProfile._id,
      officerUserId: fieldOfficer._id,
      workCycle: compliance.workCycle,
      submittedIds: args.afterPhotos,
      evidenceType: 'after',
    });

    const now = Date.now();

    // Update Issue (FO submission) and clear working draft cleanly
    await ctx.db.patch(args.issueId, {
      beforePhotos: args.beforePhotos,
      afterPhotos: args.afterPhotos,
      beforeLocation: args.beforeLocation,
      afterLocation: args.afterLocation,
      notes: args.notes,
      status: 'pending_uo_verification',
      workCycle: compliance.workCycle,
      verificationDraft: undefined,
    });

    await markChecklistSubmitted(ctx, args.issueId, compliance.workCycle);

    // Timeline entry
    await ctx.db.insert('issueUpdates', {
      issueId: args.issueId,
      status: issue.status === 'rework_required' ? issue.status : 'pending_uo_verification',
      updatedBy: args.fieldOfficerId,
      comment: `Field Officer ${fieldOfficer.fullName} has ${issue.status === 'rework_required' ? 'reworked and resubmitted' : 'submitted'} the resolution for issue "${issue.title}" (${issue.issueCode}).`,
      role: 'field_officer',
      scope: 'officer_and_citizen',
      attachments: [],
      createdAt: now,
    });

    // Notify Unit Officer
    if (issue.assignedUnitOfficer) {
      await ctx.db.insert('notifications', {
        userId: issue.assignedUnitOfficer,
        issueId: args.issueId,
        type: 'submission_success',
        title:
          issue.status === 'rework_required'
            ? `Resolution rework submitted successfully for issue "${issue.title}" (${issue.issueCode})`
            : `Resolution submitted successfully for issue "${issue.title}" (${issue.issueCode})`,
        message:
          issue.status === 'rework_required'
            ? `Resolution rework submitted successfully by Field Officer ${fieldOfficer.fullName} for issue "${issue.title}" (${issue.issueCode}).`
            : `Resolution submitted successfully by Field Officer ${fieldOfficer.fullName} for issue "${issue.title}" (${issue.issueCode}).`,
        read: false,
        createdAt: now,
      });
    }

    // Notify Field Officer (confirmation)
    await ctx.db.insert('notifications', {
      userId: args.fieldOfficerId,
      issueId: args.issueId,
      type: 'submission_success',
      title:
        issue.status === 'rework_required'
          ? `Resolution rework submitted successfully for issue "${issue.title}" (${issue.issueCode})`
          : `Resolution submitted successfully for issue "${issue.title}" (${issue.issueCode})`,
      message:
        issue.status === 'rework_required'
          ? `Resolution rework submitted successfully by you for issue "${issue.title}" (${issue.issueCode}).`
          : `Resolution submitted successfully by you for issue "${issue.title}" (${issue.issueCode}).`,
      read: false,
      createdAt: now,
    });

    const isRework = issue.status === 'rework_required' || issue.status === 'rework_requested';

    await auditIssueActionMobile(ctx, {
      issue,
      performedByUserId: args.fieldOfficerId,
      performerRole: 'field_officer',
      action: isRework ? 'rework_resubmitted' : 'resolution_submitted',
      actionCategory: isRework ? 'rework' : 'resolution',
      oldValue: {
        status: issue.status,
      },
      newValue: {
        status: 'pending_uo_verification',
        workCycle: compliance.workCycle,
        qualifyingVisitId: compliance.qualifyingCompletedVisit?._id
          ? String(compliance.qualifyingCompletedVisit._id)
          : null,
        hasBeforeEvidence: Array.isArray(args.beforePhotos) && args.beforePhotos.length > 0,
        hasAfterEvidence: Array.isArray(args.afterPhotos) && args.afterPhotos.length > 0,
      },
      reason: args.notes,
      description: `Resolution ${isRework ? 'rework resubmitted' : 'submitted'} for issue ${issue.issueCode}.`,
    });

    return { success: true };
  },
});
