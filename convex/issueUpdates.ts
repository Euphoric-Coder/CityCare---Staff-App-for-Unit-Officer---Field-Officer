import { Id } from './_generated/dataModel';
import { mutation, query } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { resolveApprovedFieldOfficer } from './fieldVisits';

export const getByIssueId = query({
  args: {
    issueId: v.id('issues'),
  },
  handler: async (ctx, args) => {
    const updates = await ctx.db
      .query('issueUpdates')
      .withIndex('by_issue', (q) => q.eq('issueId', args.issueId))
      .order('asc')
      .collect();

    const enriched = await Promise.all(
      updates.map(async (u) => {
        const user = await ctx.db.get(u.updatedBy as Id<'users'>);

        const attachments = await Promise.all(
          (u.attachments || []).map(async (fileId) => {
            const url = await ctx.storage.getUrl(fileId);

            // KEY PART
            const meta = await ctx.db.system.get(fileId);

            return {
              url,
              contentType: meta?.contentType || '',
              storageId: fileId,
            };
          })
        );

        return {
          ...u,
          updater: user,
          attachments,
        };
      })
    );

    return enriched;
  },
});

export const createIssueUpdate = mutation({
  args: {
    issueId: v.id('issues'),
    status: v.string(),
    comment: v.optional(v.string()),
    updatedBy: v.optional(v.id('users')),
    role: v.union(
      v.literal('citizen'),
      v.literal('unit_officer'),
      v.literal('field_officer'),
      v.literal('admin')
    ),
    attachments: v.optional(v.array(v.id('_storage'))),
    scope: v.union(v.literal('officer_and_citizen'), v.literal('citizen'), v.literal('admin_only')),
  },

  handler: async (ctx, args) => {
    if (args.role === 'field_officer') {
      if (!args.updatedBy) {
        throw new ConvexError('Field Officer identity is required for officer issue updates.');
      }
      const { officer } = await resolveApprovedFieldOfficer(ctx, args.updatedBy);
      const issue = await ctx.db.get(args.issueId);
      if (!issue || issue.assignedFieldOfficer !== officer.userId) {
        throw new ConvexError('Unauthorized: you are not assigned to this issue.');
      }
    }

    const updateId = await ctx.db.insert('issueUpdates', {
      issueId: args.issueId,
      status: args.status,
      comment: args.comment ?? null,
      updatedBy: args.updatedBy,
      role: args.role,
      attachments: args.attachments ?? [],
      scope: args.scope,
      createdAt: Date.now(),
    });

    return updateId;
  },
});
