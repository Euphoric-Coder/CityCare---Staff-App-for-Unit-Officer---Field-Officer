import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

const siteVisitPurposeValidator = v.union(
  v.literal('site_inspection'),
  v.literal('start_work'),
  v.literal('continue_work'),
  v.literal('resource_assessment'),
  v.literal('follow_up_inspection'),
  v.literal('rework'),
  v.literal('emergency_response'),
  v.literal('other')
);

const siteVisitOutcomeValidator = v.union(
  v.literal('inspection_completed'),
  v.literal('assessment_completed'),
  v.literal('work_completed'),
  v.literal('partial_work_completed'),
  v.literal('awaiting_materials'),
  v.literal('manpower_required'),
  v.literal('unable_to_proceed'),
  v.literal('follow_up_required'),
  v.literal('other')
);

const siteVisitPhaseReviewValidator = v.object({
  status: v.union(v.literal('pending'), v.literal('approved'), v.literal('rejected')),
  reason: v.optional(v.string()),
  requestedAt: v.optional(v.number()),
  reviewedBy: v.optional(v.id('users')),
  reviewerRole: v.optional(
    v.union(v.literal('unit_officer'), v.literal('city_admin'), v.literal('admin'))
  ),
  reviewedAt: v.optional(v.number()),
  reviewNotes: v.optional(v.string()),
});

const checklistPhaseValidator = v.union(
  v.literal('pre_work'),
  v.literal('work_execution'),
  v.literal('post_work')
);

const checklistEvidenceRequirementValidator = v.union(
  v.literal('none'),
  v.literal('before_photo'),
  v.literal('after_photo'),
  v.literal('both'),
  v.literal('note')
);

const checklistItemSourceValidator = v.union(
  v.literal('system_template'),
  v.literal('city_template'),
  v.literal('ai_suggested'),
  v.literal('unit_officer_custom'),
  v.literal('rework')
);

const checklistItemStatusValidator = v.union(
  v.literal('pending'),
  v.literal('completed'),
  v.literal('blocked'),
  v.literal('not_applicable')
);

const checklistEvidenceSourceValidator = v.union(
  v.literal('camera'),
  v.literal('gallery'),
  v.literal('existing_verification'),
  v.literal('existing_checklist'),
  v.literal('rework_carry_forward')
);

const checklistEvidenceClassValidator = v.union(
  v.literal('before'),
  v.literal('after'),
  v.literal('checklist')
);

const evidenceAdvisoryStatusValidator = v.union(
  v.literal('not_reviewed'),
  v.literal('reviewed'),
  v.literal('clarification_requested'),
  v.literal('additional_evidence_requested')
);

const checklistAttachmentMetaValidator = v.object({
  attachmentId: v.string(),
  storageId: v.string(),
  evidenceType: checklistEvidenceClassValidator,
  evidenceSource: checklistEvidenceSourceValidator,
  visitId: v.optional(v.string()),
  caption: v.optional(v.string()),
  uploadedAt: v.number(),
  attachedAt: v.number(),
  reusedFromCycle: v.optional(v.number()),
  isReusedReference: v.optional(v.boolean()),
});

const checklistTemplateItemValidator = v.object({
  itemKey: v.string(),
  title: v.string(),
  description: v.optional(v.string()),
  phase: checklistPhaseValidator,
  required: v.boolean(),
  protected: v.boolean(),
  startWorkGate: v.optional(v.boolean()),
  evidenceRequirement: checklistEvidenceRequirementValidator,
  minPhotos: v.optional(v.number()),
  photoGuidance: v.optional(v.string()),
  order: v.number(),
  source: v.optional(checklistItemSourceValidator),
  rationale: v.optional(v.string()),
});

const issueChecklistItemValidator = v.object({
  itemId: v.string(),
  title: v.string(),
  description: v.optional(v.string()),
  phase: checklistPhaseValidator,
  required: v.boolean(),
  protected: v.boolean(),
  startWorkGate: v.optional(v.boolean()),
  evidenceRequirement: checklistEvidenceRequirementValidator,
  minPhotos: v.optional(v.number()),
  photoGuidance: v.optional(v.string()),
  source: checklistItemSourceValidator,
  aiConfidence: v.optional(v.number()),
  aiRationale: v.optional(v.string()),
  order: v.number(),
  status: checklistItemStatusValidator,
  completedBy: v.optional(v.string()),
  completedAt: v.optional(v.number()),
  completionNotes: v.optional(v.string()),
  blockedReasonCode: v.optional(v.string()),
  blockedReason: v.optional(v.string()),
  notApplicableReasonCode: v.optional(v.string()),
  notApplicableReason: v.optional(v.string()),
  notApplicableReviewStatus: v.optional(
    v.union(
      v.literal('not_required'),
      v.literal('pending'),
      v.literal('approved'),
      v.literal('rejected')
    )
  ),
  notApplicableReviewedBy: v.optional(v.string()),
  notApplicableReviewedAt: v.optional(v.number()),
  linkedEvidenceStorageIds: v.optional(v.array(v.string())),
  linkedBeforeStorageIds: v.optional(v.array(v.string())),
  linkedAfterStorageIds: v.optional(v.array(v.string())),
  attachments: v.optional(v.array(checklistAttachmentMetaValidator)),
  addedPostApproval: v.optional(v.boolean()),
  addedBy: v.optional(v.string()),
  addedAt: v.optional(v.number()),
});

export default defineSchema({
  users: defineTable({
    fullName: v.string(),
    email: v.string(),
    password: v.string(),

    role: v.union(
      v.literal('citizen'),
      v.literal('unit_officer'),
      v.literal('field_officer'),
      v.literal('admin'),
      v.literal('city_admin')
    ),

    createdAt: v.string(),
    nextPasswordChangeAllowedAt: v.optional(v.number()),
  })
    .index('by_email', ['email'])
    .index('by_role', ['role']),

  citizens: defineTable({
    userId: v.id('users'),

    fullName: v.string(),
    email: v.string(),
    phone: v.optional(v.string()),

    city: v.string(),
    state: v.string(),
    region: v.string(),

    postal: v.string(),
    fullAddress: v.string(),

    latitude: v.string(),
    longitude: v.string(),

    // Fast summary total
    points: v.number(),

    // Gamification summary
    level: v.optional(v.number()),
    levelTitle: v.optional(v.string()),
    badgeCount: v.optional(v.number()),

    // Activity statistics
    reportsSubmitted: v.optional(v.number()),
    reportsVerified: v.optional(v.number()),
    reportsResolved: v.optional(v.number()),
    reportsRejected: v.optional(v.number()),
    duplicateReports: v.optional(v.number()),

    commentsAdded: v.optional(v.number()),
    upvotesReceived: v.optional(v.number()),

    // Optional evidence statistics
    videoEvidenceAdded: v.optional(v.number()),

    // Streaks
    currentStreak: v.optional(v.number()),
    longestStreak: v.optional(v.number()),
    lastActivityAt: v.optional(v.number()),

    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    nextPasswordChangeAllowedAt: v.optional(v.number()),
  })
    .index('by_user', ['userId'])
    .index('by_city', ['city'])
    .index('by_points', ['points'])
    .index('by_city_points', ['city', 'points'])
    .index('by_region_points', ['region', 'points']),

  citizenPointTransactions: defineTable({
    citizenId: v.id('citizens'),
    userId: v.id('users'),

    type: v.union(
      v.literal('issue_submitted'),
      v.literal('video_evidence_added'),
      v.literal('issue_verified'),
      v.literal('issue_assigned'),
      v.literal('issue_resolved'),
      v.literal('issue_closed'),
      v.literal('issue_rejected'),
      v.literal('duplicate_report'),
      v.literal('issue_withdrawn'),
      v.literal('comment_added'),
      v.literal('comment_liked'),
      v.literal('streak_bonus'),
      v.literal('badge_bonus'),
      v.literal('manual_adjustment')
    ),

    points: v.number(),
    reason: v.string(),

    relatedIssueId: v.optional(v.id('issues')),
    relatedCommentId: v.optional(v.id('issueDiscussionForum')),
    relatedReplyId: v.optional(v.id('issueDiscussionReplies')),
    relatedBadgeId: v.optional(v.id('badges')),

    metadata: v.optional(
      v.object({
        previousPoints: v.optional(v.number()),
        newPoints: v.optional(v.number()),
        officerId: v.optional(v.string()),
        duplicateGroupId: v.optional(v.string()),
        source: v.optional(v.string()),
      })
    ),

    createdAt: v.number(),
  })
    .index('by_citizen', ['citizenId'])
    .index('by_user', ['userId'])
    .index('by_type', ['type'])
    .index('by_issue', ['relatedIssueId'])
    .index('by_citizen_type', ['citizenId', 'type'])
    .index('by_citizen_created', ['citizenId', 'createdAt']),

  badges: defineTable({
    code: v.string(),

    name: v.string(),
    description: v.string(),

    icon: v.string(),

    category: v.union(
      v.literal('reporting'),
      v.literal('resolution'),
      v.literal('community'),
      v.literal('streak'),
      v.literal('quality'),
      v.literal('special')
    ),

    criteriaType: v.union(
      v.literal('reports_submitted'),
      v.literal('video_evidence_added'),
      v.literal('reports_verified'),
      v.literal('reports_resolved'),
      v.literal('comments_added'),
      v.literal('upvotes_received'),
      v.literal('current_streak'),
      v.literal('longest_streak'),
      v.literal('points_reached'),
      v.literal('manual')
    ),

    requiredCount: v.number(),

    rewardPoints: v.number(),

    isActive: v.boolean(),

    // true = default/system badge, cannot be deactivated
    // false = custom/admin-created badge, can be deactivated
    isSystemBadge: v.boolean(),

    createdByAdminId: v.optional(v.id('users')),

    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
  })
    .index('by_code', ['code'])
    .index('by_category', ['category'])
    .index('by_active', ['isActive'])
    .index('by_system', ['isSystemBadge'])
    .index('by_criteria', ['criteriaType']),

  citizenBadges: defineTable({
    citizenId: v.id('citizens'),
    userId: v.id('users'),

    badgeId: v.id('badges'),
    badgeCode: v.string(),

    earnedAt: v.number(),

    relatedIssueId: v.optional(v.id('issues')),

    metadata: v.optional(
      v.object({
        reason: v.optional(v.string()),
        pointsAwarded: v.optional(v.number()),
      })
    ),
  })
    .index('by_citizen', ['citizenId'])
    .index('by_user', ['userId'])
    .index('by_badge', ['badgeId'])
    .index('by_citizen_badge_code', ['citizenId', 'badgeCode']),

  cityAdmins: defineTable({
    userId: v.id('users'),
    fullName: v.string(),
    email: v.string(),
    phone: v.string(),
    state: v.string(),
    city: v.string(),
    managedUnitOfficers: v.array(v.id('unitOfficers')),
    managedFieldOfficers: v.array(v.id('fieldOfficers')),
    mustChangePassword: v.boolean(),
    totalIssuesInCity: v.number(),
    issuesResolved: v.number(),
    issuesPending: v.number(),
    avgResolutionTime: v.number(),
    slaComplianceRate: v.number(),
    createdAt: v.number(),
    createdBy: v.id('users'),
    profileImage: v.optional(v.id('_storage')),
    notes: v.optional(v.string()),
    nextPasswordChangeAllowedAt: v.optional(v.number()),
  })
    .index('by_user', ['userId'])
    .index('by_email', ['email'])
    .index('by_city', ['city'])
    .index('by_state_city', ['state', 'city']),

  unitOfficers: defineTable({
    userId: v.id('users'),
    profilePicture: v.optional(v.id('_storage')),

    fullName: v.string(),
    email: v.string(),
    phone: v.string(),

    state: v.string(),
    city: v.string(),
    district: v.string(),

    department: v.string(),

    totalVerifiedIssues: v.number(),
    totalRejectedIssues: v.number(),

    avgResolutionTime: v.number(),

    accountApproved: v.boolean(),

    rating: v.number(),
    efficiencyScore: v.number(),

    lastLogin: v.optional(v.string()),

    assignedFieldOfficers: v.array(v.id('fieldOfficers')),

    activeIssueIds: v.array(v.id('issues')),
    resolvedIssueIds: v.array(v.id('issues')),

    mustChangePassword: v.optional(v.boolean()),
    passwordChangedAt: v.optional(v.number()),
    nextPasswordChangeAllowedAt: v.optional(v.number()),
    passwordChangeCooldownDays: v.optional(v.number()),
  })
    .index('by_user', ['userId'])
    .index('by_department', ['department'])
    .index('by_city', ['city']),

  fieldOfficers: defineTable({
    userId: v.id('users'),
    profilePicture: v.optional(v.id('_storage')),

    fullName: v.string(),
    email: v.string(),
    phone: v.string(),

    state: v.string(),
    city: v.string(),
    district: v.string(),

    department: v.string(),

    specialisations: v.array(v.string()),

    reportingUnitOfficerId: v.optional(v.id('unitOfficers')),

    currentActiveIssues: v.number(),
    maxIssueCapacity: v.number(),

    assignedIssueIds: v.array(v.id('issues')),
    completedIssueIds: v.array(v.id('issues')),

    totalResolvedIssues: v.number(),

    avgResolutionTime: v.number(),
    onTimeCompletionRate: v.number(),

    accountApproved: v.boolean(),

    rating: v.number(),
    efficiencyScore: v.number(),

    lastLogin: v.optional(v.string()),

    mustChangePassword: v.optional(v.boolean()),
    passwordChangedAt: v.optional(v.number()),
    nextPasswordChangeAllowedAt: v.optional(v.number()),
    passwordChangeCooldownDays: v.optional(v.number()),
  })
    .index('by_user', ['userId'])
    .index('by_department', ['department'])
    .index('by_unit_officer', ['reportingUnitOfficerId'])
    .index('by_city', ['city']),

  issues: defineTable({
    // Core
    issueCode: v.string(),

    title: v.string(),
    description: v.string(),

    category: v.string(),
    department: v.optional(v.string()),

    subcategory: v.array(v.string()),

    otherCategoryName: v.union(v.string(), v.null()),

    priority: v.string(),

    tags: v.array(v.string()),

    // Location
    latitude: v.string(),
    longitude: v.string(),

    address: v.string(),
    city: v.string(),
    state: v.string(),
    postal: v.string(),

    googleMapUrl: v.string(),

    // Reporter
    reportedBy: v.id('users'),

    isAnonymous: v.boolean(),

    additionalEmail: v.union(v.string(), v.null()),

    // Media
    photos: v.array(v.id('_storage')),

    // Single videos
    videos: v.union(v.id('_storage'), v.null()),

    // Field Officer Reports
    beforePhotos: v.optional(v.array(v.id('_storage'))),
    beforeLocation: v.optional(
      v.object({
        latitude: v.number(),
        longitude: v.number(),
      })
    ),
    afterPhotos: v.optional(v.array(v.id('_storage'))),
    afterLocation: v.optional(
      v.object({
        latitude: v.number(),
        longitude: v.number(),
      })
    ),
    verificationEvidenceProvenance: v.optional(
      v.array(
        v.object({
          storageId: v.id('_storage'),
          role: v.union(v.literal('before'), v.literal('after')),
          evidenceSource: checklistEvidenceSourceValidator,
          workCycle: v.number(),
          checklistItemId: v.optional(v.string()),
          checklistItemTitle: v.optional(v.string()),
          visitId: v.optional(v.id('fieldVisits')),
          caption: v.optional(v.string()),
          uploadedAt: v.optional(v.number()),
          selectedAt: v.number(),
          isReusedReference: v.optional(v.boolean()),
          reusedFromCycle: v.optional(v.number()),
        })
      )
    ),
    notes: v.optional(v.string()),

    // Workflow
    status: v.string(),
    workCycle: v.optional(v.number()),

    // Staged V2.1 Resolution Evidence Draft (separate from final submission)
    verificationDraft: v.optional(
      v.object({
        workCycle: v.number(),
        notes: v.optional(v.string()),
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
        beforeSource: v.optional(checklistEvidenceSourceValidator),
        afterSource: v.optional(checklistEvidenceSourceValidator),
        beforeChecklistItemId: v.optional(v.string()),
        afterChecklistItemId: v.optional(v.string()),
        updatedAt: v.number(),
      })
    ),

    // Citizen Withdrawal
    withdrawnAt: v.optional(v.number()),
    withdrawalReason: v.optional(v.string()),
    withdrawalCategory: v.optional(v.string()),

    // Assignments
    assignedUnitOfficer: v.union(v.id('users'), v.null()),
    assignedFieldOfficer: v.union(v.id('users'), v.null()),

    // Issue Verification
    verificationChecklist: v.optional(
      v.object({
        locationValid: v.boolean(),
        hasSufficientEvidence: v.boolean(),
        notDuplicate: v.boolean(),
        isWithinJurisdiction: v.boolean(),
        notes: v.optional(v.string()),
        verifiedBy: v.id('users'),
        verifiedAt: v.number(),
      })
    ),

    // Issue Rejection
    rejection: v.optional(
      v.object({
        reason: v.string(),
        comment: v.string(),
        rejectedBy: v.id('users'),
        rejectedAt: v.number(),
      })
    ),

    // Rework Workflow
    reworkNote: v.optional(v.string()),
    reworkReasons: v.optional(v.array(v.string())),
    lastReworkRequestedAt: v.optional(v.number()),

    possibleDuplicateIds: v.array(v.id('issues')),

    escalatedToAdmin: v.optional(v.boolean()),

    escalation: v.optional(
      v.object({
        category: v.union(
          v.literal('sla_breach'),
          v.literal('resource_shortage'),
          v.literal('technical_complexity'),
          v.literal('public_safety_risk'),
          v.literal('legal_or_regulatory'),
          v.literal('citizen_escalation'),
          v.literal('repeat_failure'),
          v.literal('cross_department_dependency'),
          v.literal('budget_approval_required'),
          v.literal('emergency_response'),
          v.literal('officer_non_responsiveness'),
          v.literal('technical_dependency'),
          v.literal('third_party_dependency'),
          v.literal('environmental_risk'),
          v.literal('administrative_approval_pending'),
          v.literal('other')
        ),
        priority: v.union(v.literal('medium'), v.literal('high'), v.literal('critical')),
        reason: v.string(),
        comments: v.optional(v.string()),
        escalatedBy: v.id('users'),
        prevIssueStatus: v.optional(v.string()),
        escalatedAt: v.number(),
        resolved: v.optional(v.boolean()),
        resolvedAt: v.optional(v.number()),
        resolutionNote: v.optional(v.string()),
        adminReviewStatus: v.optional(
          v.union(
            v.literal('pending'),
            v.literal('reviewed'),
            v.literal('resolved'),
            v.literal('rejected')
          )
        ),
        escalationCount: v.optional(v.number()),
      })
    ),

    slaExtendedCount: v.optional(v.number()),

    lastSlaExtensionAt: v.optional(v.number()),

    slaCategory: v.string(),
    slaDeadline: v.union(v.number(), v.null()),
    slaBreached: v.boolean(),

    slaBreachedCount: v.optional(v.number()),

    slaExtension: v.optional(
      v.object({
        reason: v.string(),
        comment: v.optional(v.string()),
        extendedBy: v.id('users'),
        extendedAt: v.number(),
        newSlaDeadline: v.number(),
      })
    ),

    slaReassignment: v.optional(
      v.object({
        reason: v.string(),
        comment: v.optional(v.string()),
        previousFieldOfficer: v.id('users'),
        newFieldOfficer: v.id('users'),
        reassignedBy: v.id('users'),
        reassignedAt: v.number(),
        newSlaDeadline: v.number(),
      })
    ),

    slaRejection: v.optional(
      v.object({
        reason: v.string(),
        comment: v.optional(v.string()),
        rejectedBy: v.id('users'),
        rejectedAt: v.number(),
      })
    ),

    resolvedAt: v.union(v.number(), v.null()),
    closedAt: v.union(v.number(), v.null()),

    citizenRating: v.union(v.number(), v.null()),
    citizenFeedback: v.union(v.string(), v.null()),

    reopenCount: v.number(),
    reopenCategory: v.optional(v.string()),
    reopenReason: v.union(v.string(), v.null()),
    isReopened: v.boolean(),

    workChecklistPolicyApplied: v.optional(v.boolean()),
    activeChecklistId: v.optional(v.id('issueChecklists')),
    checklistAdvisoryReview: v.optional(
      v.object({
        summary: v.string(),
        overallReadiness: v.union(
          v.literal('ready_for_review'),
          v.literal('needs_attention'),
          v.literal('incomplete_evidence')
        ),
        concerns: v.array(v.string()),
        model: v.optional(v.string()),
        reviewedAt: v.number(),
        requestedBy: v.optional(v.id('users')),
      })
    ),

    createdAt: v.number(),
  })
    .index('by_reporter', ['reportedBy'])
    .index('by_status', ['status'])
    .index('by_city', ['city'])
    .index('by_category', ['category'])
    .index('by_assigned_unit_officer', ['assignedUnitOfficer'])
    .index('by_assigned_field_officer', ['assignedFieldOfficer'])
    .index('by_issue_code', ['issueCode']),

  issueUpdates: defineTable({
    // Reference
    issueId: v.id('issues'),

    // Workflow status after update
    status: v.string(),

    // Remarks / notes
    comment: v.union(v.string(), v.null()),

    // Who performed the update
    updatedBy: v.optional(v.id('users')),

    role: v.union(
      v.literal('citizen'),
      v.literal('unit_officer'),
      v.literal('field_officer'),
      v.literal('admin'),
      v.literal('city_admin')
    ),

    // Attachments (photos/videos/documents)
    attachments: v.optional(v.array(v.id('_storage'))),

    // Visibility scope
    scope: v.union(
      v.literal('officer_and_citizen'), // visible to citizen and officers
      v.literal('citizen'), // citizens only
      v.literal('officer'),
      v.literal('admin_only') // admin only
    ),

    // Timestamp
    createdAt: v.number(),
  })
    .index('by_issue', ['issueId'])
    .index('by_issue_status', ['issueId', 'status'])
    .index('by_updated_by', ['updatedBy'])
    .index('by_role', ['role']),

  fieldVisits: defineTable({
    issueId: v.id('issues'),
    fieldOfficerId: v.id('fieldOfficers'),
    fieldOfficerUserId: v.optional(v.id('users')),

    checkInTime: v.number(),
    checkInLatitude: v.number(),
    checkInLongitude: v.number(),
    checkInAccuracy: v.number(),
    checkInDistance: v.number(),

    checkOutTime: v.optional(v.number()),
    checkOutLatitude: v.optional(v.number()),
    checkOutLongitude: v.optional(v.number()),
    checkOutAccuracy: v.optional(v.number()),
    checkOutDistance: v.optional(v.number()),

    duration: v.optional(v.number()),

    initialVisitPurpose: v.optional(siteVisitPurposeValidator),
    visitPurpose: v.optional(siteVisitPurposeValidator),
    customPurpose: v.optional(v.string()),
    checkInNotes: v.optional(v.string()),

    visitOutcome: v.optional(siteVisitOutcomeValidator),
    checkOutNotes: v.optional(v.string()),

    purposeHistory: v.optional(
      v.array(
        v.object({
          previousPurpose: siteVisitPurposeValidator,
          newPurpose: siteVisitPurposeValidator,
          reason: v.string(),
          changedAt: v.number(),
          previousCustomPurpose: v.optional(v.string()),
          newCustomPurpose: v.optional(v.string()),
        })
      )
    ),

    status: v.union(v.literal('active'), v.literal('completed'), v.literal('cancelled')),

    verificationStatus: v.union(v.literal('verified'), v.literal('requires_review')),

    exceptionReason: v.optional(v.string()),
    cancellationReason: v.optional(v.string()),

    isExceptionVisit: v.optional(v.boolean()),
    isMockedCheckIn: v.optional(v.boolean()),
    isMockedCheckOut: v.optional(v.boolean()),
    workCycle: v.optional(v.number()),

    exceptionReviewStatus: v.optional(
      v.union(v.literal('pending'), v.literal('approved'), v.literal('rejected'))
    ),
    exceptionReviewedBy: v.optional(v.id('users')),
    exceptionReviewedAt: v.optional(v.number()),
    exceptionReviewNotes: v.optional(v.string()),
    checkInExceptionReview: v.optional(siteVisitPhaseReviewValidator),
    checkOutExceptionReview: v.optional(siteVisitPhaseReviewValidator),
    exceptionReviewHistory: v.optional(
      v.array(
        v.object({
          decision: v.union(v.literal('approved'), v.literal('rejected')),
          reviewedBy: v.id('users'),
          reviewerRole: v.union(
            v.literal('unit_officer'),
            v.literal('city_admin'),
            v.literal('admin')
          ),
          reviewedAt: v.number(),
          notes: v.optional(v.string()),
          phase: v.union(v.literal('check_in'), v.literal('check_out')),
        })
      )
    ),

    cancelledByUserId: v.optional(v.id('users')),
    cancelledByRole: v.optional(
      v.union(
        v.literal('field_officer'),
        v.literal('unit_officer'),
        v.literal('admin'),
        v.literal('city_admin'),
        v.literal('citizen'),
        v.literal('system')
      )
    ),

    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_issue', ['issueId'])
    .index('by_officer', ['fieldOfficerId'])
    .index('by_officer_status', ['fieldOfficerId', 'status'])
    .index('by_issue_status', ['issueId', 'status'])
    .index('by_officer_user', ['fieldOfficerUserId'])
    .index('by_check_in_time', ['checkInTime'])
    .index('by_officer_check_in_time', ['fieldOfficerId', 'checkInTime'])
    .index('by_issue_check_in_time', ['issueId', 'checkInTime'])
    .index('by_status_check_out_time', ['status', 'checkOutTime']),

  issueEvidence: defineTable({
    issueId: v.id('issues'),
    visitId: v.id('fieldVisits'),
    fieldOfficerId: v.id('fieldOfficers'),
    fieldOfficerUserId: v.id('users'),
    workCycle: v.number(),
    evidenceScope: v.optional(
      v.union(v.literal('field_verification'), v.literal('checklist_item'))
    ),
    evidenceType: checklistEvidenceClassValidator,
    evidenceSource: v.optional(checklistEvidenceSourceValidator),
    checklistId: v.optional(v.id('issueChecklists')),
    checklistRevision: v.optional(v.number()),
    checklistItemId: v.optional(v.string()),
    caption: v.optional(v.string()),
    contentType: v.optional(v.string()),
    fileSizeBytes: v.optional(v.number()),
    isReusedReference: v.optional(v.boolean()),
    reusedFromEvidenceId: v.optional(v.id('issueEvidence')),
    storageId: v.optional(v.id('_storage')),
    uploadStatus: v.union(
      v.literal('authorized'),
      v.literal('attached'),
      v.literal('superseded'),
      v.literal('revoked')
    ),
    authorizedAt: v.number(),
    attachedAt: v.optional(v.number()),
    expiresAt: v.number(),
    retryCount: v.number(),
  })
    .index('by_issue', ['issueId'])
    .index('by_visit', ['visitId'])
    .index('by_storage', ['storageId'])
    .index('by_issue_cycle', ['issueId', 'workCycle'])
    .index('by_checklist_item', ['checklistId', 'checklistItemId']),

  checklistEvidence: defineTable({
    issueId: v.id('issues'),
    checklistId: v.id('issueChecklists'),
    checklistItemId: v.string(),
    checklistRevision: v.number(),
    workCycle: v.number(),
    fieldOfficerId: v.id('fieldOfficers'),
    fieldOfficerUserId: v.id('users'),
    visitId: v.id('fieldVisits'),
    storageId: v.id('_storage'),
    sourceEvidenceId: v.optional(v.id('issueEvidence')),
    evidenceSource: checklistEvidenceSourceValidator,
    evidenceType: checklistEvidenceClassValidator,
    caption: v.optional(v.string()),
    contentType: v.optional(v.string()),
    fileSizeBytes: v.optional(v.number()),
    isReusedReference: v.optional(v.boolean()),
    reusedFromCycle: v.optional(v.number()),
    uploadedAt: v.number(),
    attachedAt: v.number(),
    status: v.union(v.literal('active'), v.literal('removed'), v.literal('superseded')),
    removedAt: v.optional(v.number()),
    removedBy: v.optional(v.id('users')),
  })
    .index('by_issue', ['issueId'])
    .index('by_checklist', ['checklistId'])
    .index('by_checklist_item', ['checklistId', 'checklistItemId'])
    .index('by_storage', ['storageId'])
    .index('by_issue_cycle', ['issueId', 'workCycle']),

  evidenceComments: defineTable({
    issueId: v.id('issues'),
    storageId: v.string(),
    attachmentId: v.optional(v.id('checklistEvidence')),
    evidenceId: v.optional(v.id('issueEvidence')),
    checklistId: v.optional(v.id('issueChecklists')),
    checklistItemId: v.optional(v.string()),
    checklistItemTitle: v.optional(v.string()),
    workCycle: v.number(),
    authorUserId: v.id('users'),
    authorName: v.string(),
    authorRole: v.union(
      v.literal('unit_officer'),
      v.literal('field_officer'),
      v.literal('city_admin'),
      v.literal('admin')
    ),
    commentText: v.string(),
    parentCommentId: v.optional(v.id('evidenceComments')),
    advisoryStatus: v.optional(evidenceAdvisoryStatusValidator),
    isEdited: v.optional(v.boolean()),
    editHistory: v.optional(
      v.array(
        v.object({
          previousText: v.string(),
          editedAt: v.number(),
        })
      )
    ),
    readByFieldOfficerAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_issue', ['issueId'])
    .index('by_issue_storage', ['issueId', 'storageId'])
    .index('by_attachment', ['attachmentId'])
    .index('by_checklist_item', ['checklistId', 'checklistItemId']),

  notifications: defineTable({
    userId: v.string(),
    issueId: v.optional(v.id('issues')),
    title: v.optional(v.string()),
    message: v.string(),
    type: v.optional(v.string()),
    read: v.boolean(),
    createdAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_user_unread', ['userId', 'read']),

  issueMessages: defineTable({
    issueId: v.id('issues'),

    senderId: v.id('users'),
    recipientId: v.id('users'),

    message: v.string(),

    isRead: v.boolean(),

    createdAt: v.number(),
  })
    .index('by_issue', ['issueId'])
    .index('by_sender', ['senderId'])
    .index('by_recipient', ['recipientId'])
    .index('by_issue_createdAt', ['issueId', 'createdAt'])
    .index('by_recipient_read', ['recipientId', 'isRead']),

  publicIssues: defineTable({
    issueId: v.id('issues'),

    issueCode: v.string(),
    title: v.string(),
    description: v.string(),

    category: v.string(),
    status: v.union(v.literal('resolved'), v.literal('rejected'), v.literal('reopened')),

    ward: v.string(),

    address: v.string(),
    city: v.string(),
    state: v.string(),
    postal: v.string(),

    latitude: v.number(),
    longitude: v.number(),

    createdAt: v.string(),
    reviewedAt: v.union(v.string(), v.null()),
    resolvedAt: v.union(v.string(), v.null()),
    rejectedAt: v.union(v.string(), v.null()),

    foVisible: v.optional(v.boolean()),

    publicCompletionNote: v.union(v.string(), v.null()),
    rejectionReason: v.union(v.string(), v.null()),

    photosBefore: v.array(v.string()),
    photosAfter: v.array(v.string()),

    publicVisible: v.boolean(),
    publishStatus: v.union(v.literal('published'), v.literal('draft')),

    moderatedAt: v.optional(v.number()),
    createdPublicAt: v.number(),
  })
    .index('by_city', ['city'])
    .index('by_issue', ['issueId'])
    .index('by_status', ['status'])
    .index('by_resolved_at', ['resolvedAt'])
    .index('by_rejected_at', ['rejectedAt'])
    .index('by_created_at', ['createdAt']),

  issueDiscussionForum: defineTable({
    issueId: v.id('publicIssues'),

    citizenId: v.id('users'),

    comments: v.string(),

    isAnonymous: v.boolean(),

    createdAt: v.number(),

    likeCount: v.number(),

    likedBy: v.optional(v.array(v.id('users'))),
    isHidden: v.boolean(),

    replyCount: v.number(),
  })
    .index('by_issue', ['issueId'])
    .index('by_citizen', ['citizenId'])
    .index('by_issue_created', ['issueId', 'createdAt']),

  issueDiscussionReplies: defineTable({
    issueId: v.id('publicIssues'),

    discussionId: v.id('issueDiscussionForum'),

    userId: v.id('users'),

    reply: v.string(),

    isAnonymous: v.boolean(),

    createdAt: v.number(),

    likeCount: v.number(),

    likedBy: v.optional(v.array(v.id('users'))),
    isHidden: v.boolean(),
  })
    .index('by_issue', ['issueId'])
    .index('by_discussion', ['discussionId'])
    .index('by_user', ['userId']),

  messages: defineTable({
    conversationId: v.id('conversations'),
    fromId: v.id('users'),
    toId: v.id('users'),
    message: v.string(),
    createdAt: v.number(),
    read: v.boolean(),
    issueIds: v.optional(v.array(v.id('issues'))),
    fromRole: v.string(),
    fromName: v.string(),
    isDeleted: v.optional(v.boolean()),
  })
    .index('by_conversation', ['conversationId'])
    .index('by_receiver', ['toId'])
    .index('by_sender', ['fromId']),

  conversations: defineTable({
    participantIds: v.array(v.id('users')),
    lastMessage: v.optional(v.string()),
    lastMessageTime: v.optional(v.number()),
    lastMessageSenderId: v.optional(v.id('users')),
    unreadCountMap: v.optional(v.record(v.id('users'), v.number())),
    issueRef: v.optional(
      v.object({
        issueId: v.id('issues'),
        issueTitle: v.string(),
        status: v.string(),
      })
    ),
  }).index('by_participants', ['participantIds']),

  escalationResolutionActions: defineTable({
    issueId: v.id('issues'),
    actionType: v.string(),
    performedBy: v.id('users'),
    performedAt: v.number(),
    oldValue: v.optional(v.string()),
    newValue: v.optional(v.string()),
    notes: v.optional(v.string()),
  }).index('by_issue', ['issueId']),

  cityAdminAuditLogs: defineTable({
    action: v.string(),
    performedByUserId: v.id('users'),
    performerRole: v.literal('city_admin'),
    city: v.string(),
    affectedEntityType: v.string(),
    affectedEntityId: v.id('issues'),
    issueCode: v.string(),
    oldValue: v.string(),
    newValue: v.string(),
    reason: v.string(),
    timestamp: v.number(),
  })
    .index('by_city', ['city'])
    .index('by_issue', ['affectedEntityId']),

  passwordResetRequests: defineTable({
    userId: v.id('users'),
    // Historical field name retained for mobile backward compatibility.
    // Represents the account role participating in password recovery.
    officerRole: v.union(
      v.literal('citizen'),
      v.literal('unit_officer'),
      v.literal('field_officer'),
      v.literal('city_admin'),
      v.literal('admin')
    ),
    emailNormalized: v.string(),
    maskedDeliveryEmail: v.string(),
    otpHash: v.string(),
    expiresAt: v.number(),
    resendAllowedAt: v.number(),
    attemptsRemaining: v.number(),
    status: v.union(
      v.literal('pending'),
      v.literal('verified'),
      v.literal('completed'),
      v.literal('expired'),
      v.literal('locked'),
      v.literal('cancelled')
    ),
    deliveryStatus: v.union(v.literal('pending'), v.literal('sent'), v.literal('failed')),
    emailSentAt: v.optional(v.number()),
    providerMessageId: v.optional(v.string()),
    deliveryFailureCategory: v.optional(v.string()),
    verifiedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    invalidatedAt: v.optional(v.number()),
    supersededByRequestId: v.optional(v.id('passwordResetRequests')),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_email', ['emailNormalized'])
    .index('by_status', ['status'])
    .index('by_user_status', ['userId', 'status'])
    .index('by_email_created', ['emailNormalized', 'createdAt']),

  passwordResetSessions: defineTable({
    userId: v.id('users'),
    requestId: v.id('passwordResetRequests'),
    tokenHash: v.string(),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_request', ['requestId'])
    .index('by_token_hash', ['tokenHash']),

  accountProvisioningImports: defineTable({
    importType: v.union(v.literal('officers'), v.literal('city_admins')),
    fileName: v.string(),
    uploadedBy: v.id('users'),
    totalRows: v.number(),
    validRows: v.number(),
    createdRows: v.number(),
    skippedRows: v.number(),
    failedRows: v.number(),
    status: v.string(), // "completed", "partially_completed", "failed"
    details: v.optional(v.string()), // JSON string of row results
    createdAt: v.number(),
  })
    .index('by_uploaded_by', ['uploadedBy'])
    .index('by_created_at', ['createdAt']),

  monthlyProvisioningLimits: defineTable({
    yearMonth: v.string(), // "YYYY-MM"
    count: v.number(), // count of provisioned officers/admins this month
    limit: v.number(), // limit (default 1000)
    lastUpdated: v.number(),
  }).index('by_year_month', ['yearMonth']),

  auditLogs: defineTable({
    performedByUserId: v.optional(v.id('users')),

    performerRole: v.union(
      v.literal('citizen'),
      v.literal('unit_officer'),
      v.literal('field_officer'),
      v.literal('city_admin'),
      v.literal('admin'),
      v.literal('system')
    ),

    action: v.string(),

    actionCategory: v.union(
      v.literal('issue'),
      v.literal('verification'),
      v.literal('assignment'),
      v.literal('resolution'),
      v.literal('rework'),
      v.literal('rejection'),
      v.literal('withdrawal'),
      v.literal('reopen'),
      v.literal('sla'),
      v.literal('escalation'),
      v.literal('classification'),
      v.literal('priority'),
      v.literal('planning'),
      v.literal('other')
    ),

    affectedEntityType: v.string(),
    affectedEntityId: v.optional(v.string()),

    issueId: v.optional(v.id('issues')),
    issueCode: v.optional(v.string()),

    city: v.optional(v.string()),
    department: v.optional(v.string()),

    oldValue: v.optional(v.any()),
    newValue: v.optional(v.any()),

    reason: v.optional(v.string()),
    description: v.optional(v.string()),

    source: v.union(v.literal('web'), v.literal('mobile'), v.literal('system')),

    timestamp: v.number(),
  })
    .index('by_user', ['performedByUserId'])
    .index('by_role', ['performerRole'])
    .index('by_issue', ['issueId'])
    .index('by_city', ['city'])
    .index('by_city_timestamp', ['city', 'timestamp'])
    .index('by_category', ['actionCategory'])
    .index('by_timestamp', ['timestamp']),

  checklistTemplates: defineTable({
    templateKey: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    scope: v.union(v.literal('system'), v.literal('city')),
    city: v.optional(v.string()),
    category: v.string(),
    subCategory: v.optional(v.string()),
    department: v.optional(v.string()),
    version: v.number(),
    status: v.union(v.literal('draft'), v.literal('published'), v.literal('archived')),
    parentTemplateId: v.optional(v.id('checklistTemplates')),
    baseSystemTemplateId: v.optional(v.id('checklistTemplates')),
    items: v.array(checklistTemplateItemValidator),
    createdBy: v.optional(v.id('users')),
    createdByRole: v.optional(v.union(v.literal('admin'), v.literal('city_admin'), v.literal('system'))),
    updatedBy: v.optional(v.id('users')),
    publishedBy: v.optional(v.id('users')),
    publishedAt: v.optional(v.number()),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_category', ['category'])
    .index('by_category_subcategory', ['category', 'subCategory'])
    .index('by_scope_status', ['scope', 'status'])
    .index('by_city_status', ['city', 'status']),

  issueChecklists: defineTable({
    issueId: v.id('issues'),
    workCycle: v.number(),
    revision: v.optional(v.number()),
    category: v.string(),
    subCategory: v.optional(v.string()),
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
    generationFingerprint: v.optional(v.string()),
    generationAttempts: v.optional(v.number()),
    lastGeneratedAt: v.optional(v.number()),
    aiFallbackUsed: v.optional(v.boolean()),
    aiFallbackReason: v.optional(v.string()),
    status: v.union(
      v.literal('draft'),
      v.literal('approved'),
      v.literal('in_progress'),
      v.literal('submitted'),
      v.literal('verified'),
      v.literal('rework_required'),
      v.literal('superseded')
    ),
    approvedBy: v.optional(v.id('users')),
    approvedAt: v.optional(v.number()),
    approvalNotes: v.optional(v.string()),
    supersededReason: v.optional(v.string()),
    amendmentHistory: v.optional(
      v.array(
        v.object({
          amendedBy: v.id('users'),
          amendedAt: v.number(),
          reason: v.string(),
          summary: v.string(),
        })
      )
    ),
    items: v.array(issueChecklistItemValidator),
    createdBy: v.optional(v.id('users')),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_issue', ['issueId'])
    .index('by_issue_cycle', ['issueId', 'workCycle'])
    .index('by_issue_cycle_status', ['issueId', 'workCycle', 'status']),

  fieldOfficerWorkPlans: defineTable({
    fieldOfficerId: v.id('fieldOfficers'),
    fieldOfficerUserId: v.id('users'),
    unitOfficerId: v.optional(v.id('unitOfficers')),
    city: v.string(),
    department: v.string(),
    planningDate: v.string(), // Operational local date "YYYY-MM-DD"
    timezone: v.string(),
    timezoneOffsetMinutes: v.number(),
    planningMode: v.union(
      v.literal('balanced'),
      v.literal('priority_first'),
      v.literal('distance_efficient')
    ),
    planRevision: v.number(),
    algorithmVersion: v.string(),
    status: v.union(v.literal('active'), v.literal('superseded'), v.literal('archived')),
    workdayCapacityMinutes: v.number(),
    plannedBreakMinutes: v.number(),
    originCoordinates: v.optional(
      v.object({
        latitude: v.number(),
        longitude: v.number(),
      })
    ),
    orderedTasks: v.array(
      v.object({
        issueId: v.id('issues'),
        issueCode: v.string(),
        workCycle: v.number(),
        sequenceOrder: v.number(),
        bucket: v.union(
          v.literal('in_progress'),
          v.literal('upcoming'),
          v.literal('blocked'),
          v.literal('completed_today'),
          v.literal('deferred')
        ),
        priorityScore: v.number(),
        urgencyTier: v.number(),
        factorBreakdown: v.object({
          slaUrgency: v.number(),
          issueSeverity: v.number(),
          geographicalProximity: v.number(),
          existingPriority: v.number(),
          reworkUrgency: v.number(),
          issueAge: v.number(),
        }),
        recommendationReasons: v.array(v.string()),
        estimatedInspectionMinutes: v.number(),
        estimatedRepairMinutes: v.number(),
        estimatedWorkMinutes: v.number(),
        durationConfidence: v.union(
          v.literal('historical'),
          v.literal('template_adjusted'),
          v.literal('category_default')
        ),
        durationBasisLabel: v.optional(v.string()),
        legDistanceMeters: v.optional(v.number()),
        legDistanceSource: v.optional(
          v.union(v.literal('google_routes'), v.literal('straight_line'))
        ),
        legTravelMinutes: v.optional(v.number()),
        estimatedArrivalAt: v.optional(v.number()),
        atSlaRisk: v.boolean(),
        exceedsCapacity: v.boolean(),
        recommendedSequenceOrder: v.optional(v.number()),
        manualSequenceLocked: v.optional(v.boolean()),
        pinnedByOfficer: v.optional(v.boolean()),
        deferredByOfficer: v.optional(v.boolean()),
        deferReason: v.optional(v.string()),
        manualEstimatedWorkMinutes: v.optional(v.number()),
        completedFieldWorkAt: v.optional(v.number()),
      })
    ),
    issueIds: v.array(v.id('issues')),
    estimatedStraightLineDistanceMeters: v.number(),
    estimatedRoadDistanceMeters: v.optional(v.number()),
    estimatedTravelMinutes: v.number(),
    travelEstimateSource: v.union(
      v.literal('google_routes'),
      v.literal('straight_line_approx')
    ),
    routePolyline: v.optional(v.string()),
    routeEnrichedAt: v.optional(v.number()),
    estimatedWorkMinutes: v.number(),
    totalPlannedCount: v.number(),
    completedTodayCount: v.number(),
    deferredCount: v.number(),
    blockedCount: v.number(),
    slaRiskCount: v.number(),
    capacityOverflowMinutes: v.number(),
    manualAdjustments: v.optional(
      v.array(
        v.object({
          adjustedByUserId: v.id('users'),
          adjustedByRole: v.union(v.literal('field_officer'), v.literal('unit_officer')),
          action: v.string(),
          issueId: v.optional(v.id('issues')),
          issueCode: v.optional(v.string()),
          issueTitle: v.optional(v.string()),
          previousPosition: v.optional(v.number()),
          newPosition: v.optional(v.number()),
          previousDurationMinutes: v.optional(v.number()),
          newDurationMinutes: v.optional(v.number()),
          officerName: v.optional(v.string()),
          reason: v.optional(v.string()),
          warningShown: v.optional(v.string()),
          adjustedAt: v.number(),
        })
      )
    ),
    unitOfficerGuidance: v.optional(
      v.array(
        v.object({
          guidanceId: v.string(),
          unitOfficerUserId: v.id('users'),
          unitOfficerName: v.string(),
          issueId: v.optional(v.id('issues')),
          suggestedAction: v.union(
            v.literal('prioritize'),
            v.literal('sequence_change'),
            v.literal('instruction')
          ),
          message: v.string(),
          acknowledgedAt: v.optional(v.number()),
          createdAt: v.number(),
        })
      )
    ),
    needsRecalculation: v.optional(v.boolean()),
    recalculationPrompt: v.optional(v.string()),
    generatedAt: v.number(),
    lastUpdatedAt: v.number(),
    lastRecalculationReason: v.optional(v.string()),
  })
    .index('by_officer_date', ['fieldOfficerId', 'planningDate'])
    .index('by_officer_status', ['fieldOfficerId', 'status'])
    .index('by_city_date', ['city', 'planningDate'])
    .index('by_unit_officer_date', ['unitOfficerId', 'planningDate'])
    .index('by_planning_date', ['planningDate']),
});
