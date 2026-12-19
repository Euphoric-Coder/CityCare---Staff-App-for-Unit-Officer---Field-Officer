// @ts-nocheck
import { awardCitizenPoints, checkAndAwardCitizenBadges } from 'lib/gamificationAwards';
import { Id } from './_generated/dataModel';
import { action, internalMutation, mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import { Redis } from '@upstash/redis';
import { Ratelimit } from '@upstash/ratelimit';
import { auditIssueAction } from 'lib/auditLogger';
import { autoCloseActiveVisitForIssue, resolveIssueWorkCycle } from './fieldVisits';
import { supersedeChecklistsForIssue } from './workChecklists';
import { handleIssueCancelledResourceRelease } from './resources';

const CATEGORY_PREFIX = {
  road: 'RD',
  electricity: 'EL',
  water: 'WT',
  sanitation: 'SN',
  drainage: 'DR',
  solid_waste: 'SW',
  public_health: 'PH',
  other: 'OT',
};

const ISSUE_REPORT_WINDOW_LIMIT = Number(process.env.ISSUE_REPORT_WINDOW_LIMIT ?? 3);

const ISSUE_REPORT_WINDOW = process.env.ISSUE_REPORT_WINDOW ?? '8 h';

const ISSUE_REPORT_COOLDOWN_LIMIT = Number(process.env.ISSUE_REPORT_COOLDOWN_LIMIT ?? 1);

const ISSUE_REPORT_COOLDOWN_WINDOW = process.env.ISSUE_REPORT_COOLDOWN_WINDOW ?? '30 m';

function validateIssueRateLimitConfig() {
  if (!Number.isFinite(ISSUE_REPORT_WINDOW_LIMIT) || ISSUE_REPORT_WINDOW_LIMIT <= 0) {
    throw new Error('Invalid ISSUE_REPORT_WINDOW_LIMIT configuration.');
  }

  if (!Number.isFinite(ISSUE_REPORT_COOLDOWN_LIMIT) || ISSUE_REPORT_COOLDOWN_LIMIT <= 0) {
    throw new Error('Invalid ISSUE_REPORT_COOLDOWN_LIMIT configuration.');
  }
}

function getIssueReportWindowLimiter() {
  validateIssueRateLimitConfig();

  return new Ratelimit({
    redis: Redis.fromEnv(),
    limiter: Ratelimit.slidingWindow(ISSUE_REPORT_WINDOW_LIMIT, ISSUE_REPORT_WINDOW),
    analytics: false,
    prefix: 'citycare:issue_reports:window',
  });
}

function getIssueReportCooldownLimiter() {
  validateIssueRateLimitConfig();

  return new Ratelimit({
    redis: Redis.fromEnv(),
    limiter: Ratelimit.slidingWindow(ISSUE_REPORT_COOLDOWN_LIMIT, ISSUE_REPORT_COOLDOWN_WINDOW),
    analytics: false,
    prefix: 'citycare:issue_reports:cooldown',
  });
}

function generateRandomCode(length = 6) {
  return Math.random()
    .toString(36)
    .substring(2, 2 + length)
    .toUpperCase();
}

export const internalCreateIssue = internalMutation({
  args: {
    // --- Issue Details ---
    title: v.string(),
    description: v.string(),

    category: v.string(),

    // Now array
    subcategory: v.array(v.string()),

    otherCategoryName: v.optional(v.string()),

    priority: v.string(),

    tags: v.array(v.string()),

    // --- Location (numbers, not strings) ---
    latitude: v.string(),
    longitude: v.string(),

    address: v.string(),
    city: v.string(),
    state: v.string(),
    postal: v.string(),

    googleMapUrl: v.string(),

    // --- Reporter ---
    reportedBy: v.id('users'),

    isAnonymous: v.boolean(),

    additionalEmail: v.optional(v.union(v.string(), v.null())),

    // --- Media ---
    photos: v.array(v.id('_storage')),

    // Single videos (optional)
    videos: v.union(v.id('_storage'), v.null()),
  },

  handler: async (ctx, args) => {
    // Generate Issue Code
    // @ts-ignore
    const prefix = CATEGORY_PREFIX[args.category] ?? 'OT';

    const randomPart = generateRandomCode(6);

    const issueCode = `${prefix}-${randomPart}`;

    const issueId = await ctx.db.insert('issues', {
      // --- Core ---
      issueCode,

      title: args.title,
      description: args.description,

      category: args.category,

      subcategory: args.subcategory,
      otherCategoryName: args.otherCategoryName ?? null,

      priority: args.priority,

      tags: args.tags,

      // --- Location ---
      latitude: args.latitude,
      longitude: args.longitude,

      address: args.address,
      city: args.city,
      state: args.state,
      postal: args.postal,

      googleMapUrl: args.googleMapUrl,

      // --- Reporter ---
      reportedBy: args.reportedBy,

      isAnonymous: args.isAnonymous,

      additionalEmail: args.additionalEmail ?? null,

      // --- Media ---
      photos: args.photos,

      // Store as single ID (nullable)
      videos: args.videos ?? null,

      // --- Workflow ---
      status: 'pending',
      workCycle: 1,

      assignedUnitOfficer: null,
      assignedFieldOfficer: null,

      possibleDuplicateIds: [],

      escalatedToAdmin: false,

      slaCategory: 'standard',
      slaDeadline: null,
      slaBreached: false,

      resolvedAt: null,
      closedAt: null,

      citizenRating: null,
      citizenFeedback: null,

      reopenCount: 0,
      reopenReason: null,
      isReopened: false,

      createdAt: Date.now(),
    });

    const citizen = await ctx.db
      .query('citizens')
      .withIndex('by_user', (q) => q.eq('userId', args.reportedBy))
      .first();

    if (citizen) {
      await awardCitizenPoints(ctx, {
        citizenId: citizen._id,
        userId: citizen.userId,
        type: 'issue_submitted',
        relatedIssueId: issueId,
        reason: 'Citizen submitted a civic issue',
        metadata: {
          source: 'issue_creation',
        },
      });

      if (args.videos) {
        await awardCitizenPoints(ctx, {
          citizenId: citizen._id,
          userId: citizen.userId,
          type: 'video_evidence_added',
          relatedIssueId: issueId,
          reason: 'Citizen added video evidence to strengthen the issue report',
          metadata: {
            source: 'issue_creation',
          },
        });
      }

      await checkAndAwardCitizenBadges(ctx, {
        citizenId: citizen._id,
        userId: citizen.userId,
        relatedIssueId: issueId,
      });
    }

    // Universal Audit Log
    await auditIssueAction(ctx, {
      issue: {
        _id: issueId,
        issueCode,
        city: args.city,
        department: args.category,
        category: args.category,
      },
      performedByUserId: args.reportedBy,
      performerRole: 'citizen',
      action: 'issue_created',
      actionCategory: 'issue',
      oldValue: null,
      newValue: {
        status: 'pending',
        category: args.category,
        priority: args.priority,
      },
      description: `Citizen reported issue ${issueCode}.`,
      source: 'web',
    });

    return {
      success: true,
      issueCode,
    };
  },
});

export const getCitizenDashboardIssues = query({
  args: {
    userId: v.id('users'),
  },

  handler: async (ctx, args) => {
    // 1. Get citizen profile
    const citizen = await ctx.db
      .query('citizens')
      .withIndex('by_user', (q) => q.eq('userId', args.userId))
      .unique();

    if (!citizen || !citizen.city) return [];

    // 2. Fetch ONLY issues reported by this citizen
    const issues = await ctx.db
      .query('issues')
      .withIndex('by_reporter', (q) => q.eq('reportedBy', args.userId))
      .collect();

    // 3. Attach photo preview
    const resolvedIssues = await Promise.all(
      issues.map(async (issue) => {
        let photoUrl = null;

        if (issue.photos?.length > 0) {
          photoUrl = await ctx.storage.getUrl(issue.photos[0]);
        }

        // Fetch Field Officer using userId stored in issue
        let fieldOfficerDetails = null;

        if (issue.assignedFieldOfficer) {
          const fo = await ctx.db
            .query('fieldOfficers')
            .withIndex('by_user', (q) => q.eq('userId', issue.assignedFieldOfficer))
            .unique();

          if (fo) {
            fieldOfficerDetails = {
              id: fo._id,
              userId: fo.userId,
              role: 'field_officer',
              fullName: fo.fullName,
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

        // Also fetch Unit Officer
        let unitOfficerDetails = null;

        if (issue.assignedUnitOfficer) {
          const uo = await ctx.db
            .query('unitOfficers')
            .withIndex('by_user', (q) => q.eq('userId', issue.assignedUnitOfficer))
            .unique();

          if (uo) {
            unitOfficerDetails = {
              id: uo._id,
              userId: uo.userId,
              role: 'unit_officer',
              fullName: uo.fullName,
              email: uo.email,
              phone: uo.phone,
              department: uo.department,
              rating: uo.rating,
              efficiencyScore: uo.efficiencyScore,
            };
          }
        }

        return {
          ...issue,
          photoUrl,
          assignedFieldOfficer: fieldOfficerDetails,
          assignedUnitOfficer: unitOfficerDetails,
        };
      })
    );

    // 4. Sort latest first
    return resolvedIssues.sort((a, b) => b.createdAt - a.createdAt);
  },
});

export const getCitizenCityByUserId = query({
  args: {
    userId: v.id('users'),
  },

  handler: async (ctx, args) => {
    const citizen = await ctx.db
      .query('citizens')
      .withIndex('by_user', (q) => q.eq('userId', args.userId))
      .unique();

    if (!citizen) return null;

    return {
      city: citizen.city,
      state: citizen.state,
      region: citizen.region,
      postal: citizen.postal,
    };
  },
});

export const withdrawIssue = mutation({
  args: {
    issueId: v.id('issues'),
    userId: v.id('users'),
    withdrawalReason: v.string(),
    withdrawalCategory: v.string(),
  },

  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);

    if (!issue) {
      throw new Error('Issue not found');
    }

    // Ensure only reporter can withdraw
    if (issue.reportedBy !== args.userId) {
      throw new Error('Unauthorized action');
    }

    // Prevent invalid cases
    if (
      issue.status === 'resolved' ||
      issue.status === 'rejected' ||
      issue.status === 'withdrawn'
    ) {
      throw new Error('Cannot withdraw this issue');
    }

    // Update issue details
    await ctx.db.patch(args.issueId, {
      status: 'withdrawn',

      withdrawnAt: Date.now(),
      withdrawalReason: args.withdrawalReason,
      withdrawalCategory: args.withdrawalCategory,
    });

    await autoCloseActiveVisitForIssue(ctx, {
      issue: { ...issue, status: 'withdrawn' },
      reason: 'Automatically cancelled: issue withdrawn by citizen.',
      performedByUserId: args.userId,
      performerRole: 'citizen',
    });

    await supersedeChecklistsForIssue(ctx, args.issueId, 'Issue withdrawn by citizen');

    await handleIssueCancelledResourceRelease(
      ctx,
      issue,
      args.userId,
      'citizen',
      'Issue withdrawn by citizen'
    );

    // Add timeline entry
    await ctx.db.insert('issueUpdates', {
      issueId: args.issueId,
      status: 'withdrawn',

      comment: `Issue withdrawn.\nCategory: ${args.withdrawalCategory}\nReason: ${args.withdrawalReason}`,

      updatedBy: args.userId,
      role: 'citizen',

      attachments: [],
      scope: 'citizen',

      createdAt: Date.now(),
    });

    // Withdrawn Issue Gamification Penalty
    const citizen = await ctx.db
      .query('citizens')
      .withIndex('by_user', (q) => q.eq('userId', args.userId))
      .first();

    if (citizen) {
      const existingWithdrawPenalty = await ctx.db
        .query('citizenPointTransactions')
        .withIndex('by_issue', (q) => q.eq('relatedIssueId', args.issueId))
        .filter((q) => q.eq(q.field('type'), 'issue_withdrawn'))
        .first();

      if (!existingWithdrawPenalty) {
        await awardCitizenPoints(ctx, {
          citizenId: citizen._id,
          userId: citizen.userId,
          type: 'issue_withdrawn',
          points: -5,
          reason: 'Issue withdrawn by citizen',
          relatedIssueId: args.issueId,
          metadata: {
            source: 'issue_withdrawal',
          },
        });

        await checkAndAwardCitizenBadges(ctx, {
          citizenId: citizen._id,
          userId: citizen.userId,
          relatedIssueId: args.issueId,
        });
      }
    }

    // Universal Audit Log
    await auditIssueAction(ctx, {
      issue,
      performedByUserId: args.userId,
      performerRole: 'citizen',
      action: 'issue_withdrawn',
      actionCategory: 'withdrawal',
      oldValue: {
        status: issue.status,
      },
      newValue: {
        status: 'withdrawn',
      },
      reason: args.withdrawalReason,
      description: `Citizen withdrew issue ${issue.issueCode}.`,
      source: 'web',
    });

    return { success: true };
  },
});

export const reopenIssue = mutation({
  args: {
    issueId: v.id('issues'),
    userId: v.id('users'),
    reason: v.string(),
    category: v.string(),
  },

  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);
    if (!issue) throw new Error('Issue not found');

    // Changes issue status to "reopened" and advances workCycle atomically
    await ctx.db.patch(args.issueId, {
      status: 'reopened',
      workCycle: resolveIssueWorkCycle(issue) + 1,
      verificationDraft: undefined,
      isReopened: true,
      reopenCount: (issue.reopenCount || 0) + 1,
      reopenReason: args.reason,
      reopenCategory: args.category,
    });

    await autoCloseActiveVisitForIssue(ctx, {
      issue: { ...issue, status: 'reopened' },
      reason: 'Automatically cancelled: issue reopened.',
      performedByUserId: args.userId,
      performerRole: 'citizen',
    });

    await supersedeChecklistsForIssue(
      ctx,
      args.issueId,
      'Issue reopened by citizen',
      resolveIssueWorkCycle(issue)
    );
    await ctx.db.patch(args.issueId, {
      activeChecklistId: undefined,
      workChecklistPolicyApplied: true,
    });

    // Adds the Issue Update for reopening with reason and category details
    await ctx.db.insert('issueUpdates', {
      issueId: args.issueId,
      status: 'reopened',
      comment: `Issue reopened.\nCategory: ${args.category.toUpperCase().replace('_', ' ')}\nReason: ${args.reason}`,
      updatedBy: args.userId,
      role: 'citizen',
      attachments: [],
      scope: 'officer_and_citizen',
      createdAt: Date.now(),
    });

    // Notification for Citizen
    await ctx.db.insert('notifications', {
      userId: issue.reportedBy,
      issueId: args.issueId,
      title: `Reopened Issue - "${issue.title} (${issue.issueCode})"`,
      message: `The Issue "${issue.title}" with Issue Code: ${issue.issueCode} has been reopened by the citizen.`,
      type: 'reopened',
      read: false,
      createdAt: Date.now(),
    });

    // Notification for Unit Officer
    if (issue.assignedUnitOfficer) {
      await ctx.db.insert('notifications', {
        userId: issue.assignedUnitOfficer,
        issueId: args.issueId,
        title: `Reopened Issue - "${issue.title} (${issue.issueCode})"`,
        message: `The Issue "${issue.title}" with Issue Code: ${issue.issueCode} has been reopened by the citizen.`,
        type: 'reopened',
        read: false,
        createdAt: Date.now(),
      });
    }

    // Universal Audit Log
    await auditIssueAction(ctx, {
      issue,
      performedByUserId: args.userId,
      performerRole: 'citizen',
      action: 'issue_reopened',
      actionCategory: 'reopen',
      oldValue: {
        status: issue.status,
      },
      newValue: {
        status: 'reopened',
      },
      reason: args.reason,
      description: `Issue ${issue.issueCode} reopened by citizen.`,
      source: 'web',
    });
  },
});

export const submitIssueFeedback = mutation({
  args: {
    issueId: v.id('issues'),
    userId: v.id('users'),
    rating: v.number(),
    feedback: v.string(),
  },

  handler: async (ctx, args) => {
    const { issueId, userId, rating, feedback } = args;

    const issue = await ctx.db.get(issueId);
    if (!issue) throw new Error('Issue not found');

    // Fallback to ensures only the reporter can give feedback
    if (issue.reportedBy !== userId) {
      throw new Error('Unauthorized');
    }

    const now = Date.now();

    // Update Issue with citizen feedback and rating
    await ctx.db.patch(issueId, {
      citizenRating: rating,
      citizenFeedback: feedback,
      citizenFeedbackAt: now,
      status: issue.status,
      closedAt: issue.status === 'resolved' ? now : issue.closedAt,
    });

    // Adds the Issue Update with feedback and rating details
    await ctx.db.insert('issueUpdates', {
      issueId,
      status: issue.status,
      comment: `Citizen submitted a feedback for the issue.\nRating: ${rating}/5 ${feedback ? `\nFeedback: ${feedback}` : ''}`,
      updatedBy: userId,
      role: 'citizen',
      attachments: [],
      scope: 'officer_and_citizen',
      createdAt: now,
    });

    // Notifications for Unit Officer and Citizen

    // Notify Unit Officer about the feedback submission
    if (issue.assignedUnitOfficer) {
      await ctx.db.insert('notifications', {
        userId: issue.assignedUnitOfficer,
        issueId,
        title: `Feedback received on "${issue.title} (${issue.issueCode})"`,
        message: `Feedback received for issue "${issue.title} (${issue.issueCode})" from the citizen. \nRating: ${rating}/5 ${feedback ? ` \nFeedback: ${feedback}` : ''}`,
        type: 'feedback',
        read: false,
        createdAt: now,
      });
    }

    // Notify Citizen about the feedback submission
    await ctx.db.insert('notifications', {
      userId: userId,
      issueId,
      title: `Feedback submitted for issue "${issue.title} (${issue.issueCode})"`,
      message: `Your feedback for issue "${issue.title} (${issue.issueCode})" has been successfully submitted.`,
      type: 'feedback_confirmation',
      read: false,
      createdAt: now,
    });

    // Universal Audit Log
    await auditIssueAction(ctx, {
      issue,
      performedByUserId: userId,
      performerRole: 'citizen',
      action: 'citizen_feedback_submitted',
      actionCategory: 'issue',
      oldValue: {
        rating: issue.citizenRating ?? null,
      },
      newValue: {
        rating: rating,
      },
      description: 'Citizen submitted resolution feedback.',
      source: 'web',
    });

    return { success: true };
  },
});

export const getIssueById = query({
  args: {
    issueId: v.id('issues'),
  },

  handler: async (ctx, args) => {
    const issue = await ctx.db.get(args.issueId);

    if (!issue) return null;

    // Main preview (first photo)
    const photoUrl = await Promise.all(
      (issue.photos || []).map(async (fileId) => {
        const url = await ctx.storage.getUrl(fileId);
        return url;
      })
    );

    // Resolve BEFORE photos
    const beforePhotos = await Promise.all(
      (issue.beforePhotos || []).map(async (fileId) => {
        const url = await ctx.storage.getUrl(fileId);
        return url;
      })
    );

    // Resolve AFTER photos
    const afterPhotos = await Promise.all(
      (issue.afterPhotos || []).map(async (fileId) => {
        const url = await ctx.storage.getUrl(fileId);
        return url;
      })
    );

    // Resolve videos (if exists)
    let videoUrl = null;
    if (issue.videos) {
      videoUrl = await ctx.storage.getUrl(issue.videos);
    }

    return {
      ...issue,
      photoUrl,
      beforePhotos,
      afterPhotos,
      videoUrl,
    };
  },
});

export const autoAssignIssues = internalMutation({
  args: {},

  handler: async (ctx) => {
    const now = Date.now();

    // 1. Get all unassigned issues
    const issues = await ctx.db
      .query('issues')
      .filter((q) =>
        q.and(
          q.eq(q.field('assignedUnitOfficer'), null),
          q.eq(q.field('status'), 'pending'),
          q.eq(q.field('escalatedToAdmin'), false)
        )
      )
      .collect();

    if (issues.length === 0) return 'No issues to assign';

    for (const issue of issues) {
      // 2. Get eligible unit officers
      const officers = await ctx.db
        .query('unitOfficers')
        .filter((q) =>
          q.and(
            q.eq(q.field('city'), issue.city),
            q.eq(q.field('department'), issue.category),
            q.eq(q.field('accountApproved'), true)
          )
        )
        .collect();

      if (officers.length === 0) {
        console.log('No officer found for:', issue._id);
        continue;
      }

      // 3. Load balancing (least active issues)
      let selectedOfficer = officers[0];

      for (const officer of officers) {
        if ((officer.activeIssueIds?.length || 0) < (selectedOfficer.activeIssueIds?.length || 0)) {
          selectedOfficer = officer;
        }
      }

      // 4. Get officer user details (for name)
      const officerUser = await ctx.db.get(selectedOfficer.userId);

      const officerName = officerUser?.fullName || 'Unit Officer';

      // 5. Assign issue
      await ctx.db.patch(issue._id, {
        assignedUnitOfficer: selectedOfficer.userId,
      });

      // 6. Update officer workload
      await ctx.db.patch(selectedOfficer._id, {
        activeIssueIds: [...(selectedOfficer.activeIssueIds || []), issue._id],
      });

      // 7. ISSUE UPDATE ENTRY
      await ctx.db.insert('issueUpdates', {
        issueId: issue._id,
        status: 'pending',
        comment: `Issue has been assigned to ${officerName} for further processing.`,
        updatedBy: selectedOfficer.userId,
        role: 'unit_officer',
        attachments: [],
        scope: 'citizen',
        createdAt: now,
      });

      // 8. NOTIFICATION → Citizen
      await ctx.db.insert('notifications', {
        userId: issue.reportedBy,
        issueId: issue._id,
        title: `Issue Assigned to Unit Officer ${officerName} - "${issue.title} (${issue.issueCode})"`,
        message: `Your issue "${issue.title}" with Issue Code "${issue.issueCode}" has been assigned to Unit Officer ${officerName}.`,
        type: 'assigned',
        read: false,
        createdAt: now,
      });

      // 9. NOTIFICATION → Unit Officer
      await ctx.db.insert('notifications', {
        userId: selectedOfficer.userId,
        issueId: issue._id,
        title: `New Issue Assigned - "${issue.title} (${issue.issueCode})"`,
        message: `You have been assigned a new issue: "${issue.title} (${issue.issueCode})".`,
        type: 'assigned',
        read: false,
        createdAt: now,
      });
    }

    return `Assigned ${issues.length} issues successfully`;
  },
});

export const getIssuesByOfficial = query({
  args: {
    officialId: v.id('users'),
  },

  handler: async (ctx, args) => {
    const unitOfficerIssues = await ctx.db
      .query('issues')
      .withIndex('by_assigned_unit_officer', (q) => q.eq('assignedUnitOfficer', args.officialId))
      .collect();

    const fieldOfficerIssues = await ctx.db
      .query('issues')
      .withIndex('by_assigned_field_officer', (q) => q.eq('assignedFieldOfficer', args.officialId))
      .collect();

    const merged = [...unitOfficerIssues, ...fieldOfficerIssues];

    const uniqueIssues = Array.from(new Map(merged.map((issue) => [issue._id, issue])).values());

    return uniqueIssues.sort((a, b) => b.createdAt - a.createdAt);
  },
});

export const createIssue = action({
  args: {
    title: v.string(),
    description: v.string(),
    category: v.string(),
    subcategory: v.array(v.string()),
    otherCategoryName: v.optional(v.string()),
    priority: v.string(),
    tags: v.array(v.string()),
    latitude: v.string(),
    longitude: v.string(),
    address: v.string(),
    city: v.string(),
    state: v.string(),
    postal: v.string(),
    googleMapUrl: v.string(),
    reportedBy: v.id('users'),
    isAnonymous: v.boolean(),
    additionalEmail: v.optional(v.union(v.string(), v.null())),
    photos: v.array(v.id('_storage')),
    videos: v.union(v.id('_storage'), v.null()),
  },

  handler: async (ctx, args) => {
    const identifier = String(args.reportedBy);

    const windowLimiter = getIssueReportWindowLimiter();
    const cooldownLimiter = getIssueReportCooldownLimiter();

    const windowResult = await windowLimiter.limit(identifier);

    if (!windowResult.success) {
      const resetTime = new Date(windowResult.reset).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'short',
      });

      throw new Error(
        `Issue report limit reached. You can submit only ${windowResult.limit} reports every 8 hours. Please try again after ${resetTime}.`
      );
    }

    const cooldownResult = await cooldownLimiter.limit(identifier);

    if (!cooldownResult.success) {
      const resetTime = new Date(cooldownResult.reset).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'short',
      });

      throw new Error(
        `Please wait before submitting another issue report. You can report again after ${resetTime}.`
      );
    }

    try {
      const result = await ctx.runMutation(internal.issues.internalCreateIssue, args);

      return {
        ...result,
        rateLimit: {
          limit: windowResult.limit,
          remaining: windowResult.remaining,
          used: windowResult.limit - windowResult.remaining,
          reset: windowResult.reset,
          window: '8 hours',
          cooldown: {
            limit: cooldownResult.limit,
            remaining: cooldownResult.remaining,
            used: cooldownResult.limit - cooldownResult.remaining,
            reset: cooldownResult.reset,
            window: '30 minutes',
          },
        },
      };
    } catch (error) {
      throw error;
    }
  },
});

export const getIssueReportLimitStatus = action({
  args: {
    userId: v.id('users'),
  },

  handler: async (ctx, args) => {
    const identifier = String(args.userId);

    const windowLimiter = getIssueReportWindowLimiter();
    const cooldownLimiter = getIssueReportCooldownLimiter();

    const windowStatus = await windowLimiter.getRemaining(identifier);
    const cooldownStatus = await cooldownLimiter.getRemaining(identifier);

    return {
      limit: windowStatus.limit,
      remaining: windowStatus.remaining,
      used: windowStatus.limit - windowStatus.remaining,
      reset: windowStatus.reset,
      allowed: windowStatus.remaining > 0 && cooldownStatus.remaining > 0,
      window: '8 hours',
      cooldown: {
        limit: cooldownStatus.limit,
        remaining: cooldownStatus.remaining,
        used: cooldownStatus.limit - cooldownStatus.remaining,
        reset: cooldownStatus.reset,
        allowed: cooldownStatus.remaining > 0,
        window: '30 minutes',
      },
    };
  },
});
