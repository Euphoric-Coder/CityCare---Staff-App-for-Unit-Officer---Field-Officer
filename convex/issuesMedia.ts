import { ConvexError, v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { evaluateIssueVisitCompliance, resolveApprovedFieldOfficer } from './fieldVisits';

/* Generate Upload URL */
export const generateUploadUrl = mutation({
  args: {
    userId: v.optional(v.id('users')),
    issueId: v.optional(v.id('issues')),
    purpose: v.optional(
      v.union(v.literal('general'), v.literal('resolution_evidence'), v.literal('rework_evidence'))
    ),
  },
  handler: async (ctx, args) => {
    if (args.purpose === 'resolution_evidence' || args.purpose === 'rework_evidence') {
      if (!args.userId || !args.issueId) {
        throw new ConvexError(
          'Field Officer userId and issueId are required for resolution evidence uploads.'
        );
      }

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
    }

    return await ctx.storage.generateUploadUrl();
  },
});

/* Get Public URL */
export const getMediaUrl = query({
  args: {
    storageId: v.id('_storage'),
  },

  handler: async (ctx, args) => {
    return await ctx.storage.getUrl(args.storageId);
  },
});

/* Delete Media */
export const deleteMedia = mutation({
  args: {
    storageId: v.id('_storage'),
  },

  handler: async (ctx, args) => {
    await ctx.storage.delete(args.storageId);
    return { success: true };
  },
});

export const getFileMeta = query({
  args: {
    storageId: v.id('_storage'),
  },
  handler: async (ctx, args) => {
    const url = await ctx.storage.getUrl(args.storageId);
    const meta = await ctx.db.system.get(args.storageId);

    return {
      url,
      contentType: meta?.contentType || '',
    };
  },
});
