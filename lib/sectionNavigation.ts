export type SectionNavigationGroup =
  | 'pinned'
  | 'overview'
  | 'location'
  | 'ai_work'
  | 'site_visits'
  | 'evidence'
  | 'verification'
  | 'communication';

export type SectionNavigationIconKey =
  | 'arrow_up'
  | 'images'
  | 'clipboard_check'
  | 'info'
  | 'clock'
  | 'user_check'
  | 'sparkles'
  | 'copy'
  | 'trending'
  | 'layers'
  | 'user'
  | 'map_pin'
  | 'shield_check'
  | 'history'
  | 'star'
  | 'file_text'
  | 'camera'
  | 'video'
  | 'activity'
  | 'send'
  | 'sliders'
  | 'alert_triangle'
  | 'check_circle'
  | 'rotate_ccw'
  | 'package';

export interface SectionNavigationItem {
  id: string;
  label: string;
  subtitle?: string;
  group: SectionNavigationGroup;
  groupLabel: string;
  iconKey: SectionNavigationIconKey;
  visible: boolean;
  order: number;
  parentId?: string;
  indented?: boolean;
  badgeText?: string;
  badgeTone?: 'emerald' | 'amber' | 'red' | 'slate' | 'blue';
  actionType?: 'scroll' | 'open_gallery' | 'open_checklist_review' | 'back_to_top';
}

export interface SectionMeasurement {
  id: string;
  y: number;
  height: number;
}

export const SECTION_GROUP_LABELS: Record<SectionNavigationGroup, string> = {
  pinned: 'Quick Tools',
  overview: 'Issue Information',
  ai_work: 'AI & Work Management',
  location: 'Location & Assignment',
  site_visits: 'Site Visits',
  evidence: 'Photographic & Media Evidence',
  verification: 'Verification & Resolution',
  communication: 'Communication & History',
};

export function getVisibleNavigationItems(
  items: SectionNavigationItem[]
): SectionNavigationItem[] {
  return items
    .filter((item) => item.visible)
    .slice()
    .sort((a, b) => a.order - b.order);
}

export function filterSectionNavigationItems(
  items: SectionNavigationItem[],
  searchQuery: string
): SectionNavigationItem[] {
  const visible = getVisibleNavigationItems(items);
  const q = searchQuery.trim().toLowerCase();
  if (!q) return visible;
  return visible.filter((item) => {
    const labelMatch = item.label.toLowerCase().includes(q);
    const subMatch = item.subtitle ? item.subtitle.toLowerCase().includes(q) : false;
    const groupMatch = item.groupLabel.toLowerCase().includes(q);
    return labelMatch || subMatch || groupMatch;
  });
}

/**
 * Determines the active section during manual scrolling from measured Y offsets.
 */
export function resolveActiveSectionId(
  scrollY: number,
  headerClearance: number,
  sections: SectionMeasurement[]
): string | null {
  const measured = sections
    .filter((s) => Number.isFinite(s.y) && s.height > 0)
    .slice()
    .sort((a, b) => a.y - b.y);

  if (measured.length === 0) return null;
  if (scrollY <= 16) return measured[0].id;

  const anchorY = scrollY + Math.max(0, headerClearance) + 48;
  let current = measured[0].id;
  for (const s of measured) {
    if (s.y <= anchorY) {
      current = s.id;
    } else {
      break;
    }
  }
  return current;
}

export interface UnitOfficerNavContext {
  status: string;
  hasSla: boolean;
  hasAssignedOfficer: boolean;
  showCognitiveReview: boolean;
  hasChecklistCard: boolean;
  hasDuplicateGroups: boolean;
  hasTrendAnalysis: boolean;
  hasCitizenFeedback: boolean;
  hasPhotos: boolean;
  hasCitizenPhotos: boolean;
  hasBeforePhotos: boolean;
  hasAfterPhotos: boolean;
  hasVideo: boolean;
  hasOperationsHub: boolean;
  showVerificationTab: boolean;
  showEscalateTab: boolean;
  isResolvedOrClosed: boolean;
  galleryPhotoCount: number;
  checklistEvidenceItemsCount: number;
  checklistAttentionCount: number;
  hasResourceSection?: boolean;
  hasPendingResourceApprovals?: boolean;
  hasResourceAllocations?: boolean;
}

export function buildUnitOfficerNavigationItems(
  ctx: UnitOfficerNavContext
): SectionNavigationItem[] {
  const checklistReviewBadge =
    ctx.checklistAttentionCount > 0
      ? `${ctx.checklistAttentionCount} attention`
      : ctx.checklistEvidenceItemsCount > 0
      ? `${ctx.checklistEvidenceItemsCount} items`
      : undefined;

  return [
    {
      id: 'back_to_top',
      label: 'Back to Top',
      subtitle: 'Jump to issue header & overview',
      group: 'pinned',
      groupLabel: SECTION_GROUP_LABELS.pinned,
      iconKey: 'arrow_up',
      visible: true,
      order: 0,
      actionType: 'back_to_top',
    },
    {
      id: 'issue_photo_gallery',
      label: 'Issue Photo Gallery',
      subtitle: 'Browse all categorized issue photos',
      group: 'pinned',
      groupLabel: SECTION_GROUP_LABELS.pinned,
      iconKey: 'images',
      visible: true,
      order: 1,
      badgeText: ctx.galleryPhotoCount > 0 ? `${ctx.galleryPhotoCount} photos` : 'Empty',
      badgeTone: ctx.galleryPhotoCount > 0 ? 'emerald' : 'slate',
      actionType: 'open_gallery',
    },
    {
      id: 'checklist_evidence_review',
      label: 'Checklist Evidence Review',
      subtitle: 'Inspect item photos & leave comments',
      group: 'pinned',
      groupLabel: SECTION_GROUP_LABELS.pinned,
      iconKey: 'clipboard_check',
      visible: ctx.hasChecklistCard,
      order: 2,
      badgeText: checklistReviewBadge,
      badgeTone: ctx.checklistAttentionCount > 0 ? 'amber' : 'blue',
      actionType: 'open_checklist_review',
    },
    {
      id: 'overview',
      label: 'Issue Overview',
      subtitle: 'Status, priority & title',
      group: 'overview',
      groupLabel: SECTION_GROUP_LABELS.overview,
      iconKey: 'info',
      visible: true,
      order: 10,
      actionType: 'scroll',
    },
    {
      id: 'sla_deadline',
      label: 'SLA & Resolution Deadline',
      group: 'overview',
      groupLabel: SECTION_GROUP_LABELS.overview,
      iconKey: 'clock',
      visible: ctx.hasSla,
      order: 11,
      parentId: 'overview',
      indented: true,
      actionType: 'scroll',
    },
    {
      id: 'assigned_officer',
      label: 'Assigned Field Officer',
      group: 'location',
      groupLabel: SECTION_GROUP_LABELS.location,
      iconKey: 'user_check',
      visible: ctx.hasAssignedOfficer,
      order: 12,
      parentId: 'overview',
      indented: true,
      actionType: 'scroll',
    },
    {
      id: 'cognitive_review',
      label: 'CityCare Cognitive Review',
      subtitle: 'AI priority, safety & integrity scan',
      group: 'ai_work',
      groupLabel: SECTION_GROUP_LABELS.ai_work,
      iconKey: 'sparkles',
      visible: ctx.showCognitiveReview,
      order: 20,
      actionType: 'scroll',
    },
    {
      id: 'work_checklist',
      label: 'AI-Assisted Work Checklist',
      subtitle: 'Approval, amendments & N/A review',
      group: 'ai_work',
      groupLabel: SECTION_GROUP_LABELS.ai_work,
      iconKey: 'clipboard_check',
      visible: ctx.hasChecklistCard,
      order: 21,
      actionType: 'scroll',
    },
    {
      id: 'uo_resource_requirements',
      label: 'Resource Requirements',
      subtitle: 'Requests, approvals & utilization',
      group: 'ai_work',
      groupLabel: SECTION_GROUP_LABELS.ai_work,
      iconKey: 'package',
      visible: Boolean(ctx.hasResourceSection),
      order: 24,
      actionType: 'scroll',
    },
    {
      id: 'uo_resource_approval',
      label: 'Resource Approval Queue',
      group: 'ai_work',
      groupLabel: SECTION_GROUP_LABELS.ai_work,
      iconKey: 'package',
      visible: Boolean(ctx.hasResourceSection && ctx.hasPendingResourceApprovals),
      order: 25,
      parentId: 'uo_resource_requirements',
      indented: true,
      badgeText: 'Pending',
      badgeTone: 'amber',
      actionType: 'scroll',
    },
    {
      id: 'uo_allocation_history',
      label: 'Allocation History & Utilization',
      group: 'ai_work',
      groupLabel: SECTION_GROUP_LABELS.ai_work,
      iconKey: 'package',
      visible: Boolean(ctx.hasResourceSection && ctx.hasResourceAllocations),
      order: 26,
      parentId: 'uo_resource_requirements',
      indented: true,
      actionType: 'scroll',
    },
    {
      id: 'duplicate_check',
      label: 'Duplicate Issue Check',
      group: 'ai_work',
      groupLabel: SECTION_GROUP_LABELS.ai_work,
      iconKey: 'copy',
      visible: ctx.hasDuplicateGroups,
      order: 22,
      actionType: 'scroll',
    },
    {
      id: 'trend_analysis',
      label: 'Issue Trend Analysis',
      group: 'ai_work',
      groupLabel: SECTION_GROUP_LABELS.ai_work,
      iconKey: 'trending',
      visible: ctx.hasTrendAnalysis,
      order: 23,
      actionType: 'scroll',
    },
    {
      id: 'classification',
      label: 'Issue Classification',
      subtitle: 'Category, sub-domains & tags',
      group: 'overview',
      groupLabel: SECTION_GROUP_LABELS.overview,
      iconKey: 'layers',
      visible: true,
      order: 30,
      actionType: 'scroll',
    },
    {
      id: 'reporter_info',
      label: 'Citizen Reporter Information',
      group: 'location',
      groupLabel: SECTION_GROUP_LABELS.location,
      iconKey: 'user',
      visible: true,
      order: 31,
      actionType: 'scroll',
    },
    {
      id: 'location_map',
      label: 'Location & Geospatial Data',
      group: 'location',
      groupLabel: SECTION_GROUP_LABELS.location,
      iconKey: 'map_pin',
      visible: true,
      order: 32,
      actionType: 'scroll',
    },
    {
      id: 'visit_compliance',
      label: 'Site Visit Compliance',
      subtitle: '500m GPS verification & work cycle',
      group: 'site_visits',
      groupLabel: SECTION_GROUP_LABELS.site_visits,
      iconKey: 'shield_check',
      visible: true,
      order: 40,
      actionType: 'scroll',
    },
    {
      id: 'site_visit_history',
      label: 'Site Visit History & Exceptions',
      group: 'site_visits',
      groupLabel: SECTION_GROUP_LABELS.site_visits,
      iconKey: 'history',
      visible: true,
      order: 41,
      parentId: 'visit_compliance',
      indented: true,
      actionType: 'scroll',
    },
    {
      id: 'citizen_feedback',
      label: 'Citizen Review & Feedback',
      group: 'verification',
      groupLabel: SECTION_GROUP_LABELS.verification,
      iconKey: 'star',
      visible: ctx.hasCitizenFeedback,
      order: 45,
      actionType: 'scroll',
    },
    {
      id: 'description',
      label: 'Issue Description',
      group: 'overview',
      groupLabel: SECTION_GROUP_LABELS.overview,
      iconKey: 'file_text',
      visible: true,
      order: 50,
      actionType: 'scroll',
    },
    {
      id: 'evidence_photos',
      label: 'Evidence Photographs',
      group: 'evidence',
      groupLabel: SECTION_GROUP_LABELS.evidence,
      iconKey: 'camera',
      visible: ctx.hasPhotos,
      order: 60,
      actionType: 'scroll',
    },
    {
      id: 'photos_citizen',
      label: 'Reported Photographs',
      group: 'evidence',
      groupLabel: SECTION_GROUP_LABELS.evidence,
      iconKey: 'camera',
      visible: ctx.hasPhotos && ctx.hasCitizenPhotos,
      order: 61,
      parentId: 'evidence_photos',
      indented: true,
      actionType: 'scroll',
    },
    {
      id: 'photos_before',
      label: 'Before Work Photographs',
      group: 'evidence',
      groupLabel: SECTION_GROUP_LABELS.evidence,
      iconKey: 'camera',
      visible: ctx.hasPhotos && ctx.hasBeforePhotos,
      order: 62,
      parentId: 'evidence_photos',
      indented: true,
      actionType: 'scroll',
    },
    {
      id: 'photos_after',
      label: 'After Work Photographs',
      group: 'evidence',
      groupLabel: SECTION_GROUP_LABELS.evidence,
      iconKey: 'camera',
      visible: ctx.hasPhotos && ctx.hasAfterPhotos,
      order: 63,
      parentId: 'evidence_photos',
      indented: true,
      actionType: 'scroll',
    },
    {
      id: 'video_evidence',
      label: 'Video Evidence',
      group: 'evidence',
      groupLabel: SECTION_GROUP_LABELS.evidence,
      iconKey: 'video',
      visible: ctx.hasVideo,
      order: 65,
      actionType: 'scroll',
    },
    {
      id: 'activity_timeline',
      label: 'Activity Timeline',
      subtitle: 'Issue lifecycle & updates',
      group: 'communication',
      groupLabel: SECTION_GROUP_LABELS.communication,
      iconKey: 'activity',
      visible: true,
      order: 70,
      actionType: 'scroll',
    },
    {
      id: 'post_update',
      label: 'Post Operational Update',
      group: 'communication',
      groupLabel: SECTION_GROUP_LABELS.communication,
      iconKey: 'send',
      visible: true,
      order: 71,
      actionType: 'scroll',
    },
    {
      id: 'operations_hub',
      label: 'Available Issue Actions',
      subtitle: 'Verify, Assign, Review or Escalate',
      group: 'verification',
      groupLabel: SECTION_GROUP_LABELS.verification,
      iconKey: 'sliders',
      visible: ctx.hasOperationsHub,
      order: 80,
      actionType: 'scroll',
    },
    {
      id: 'ops_field_verification',
      label: 'Field Verification & QA Panel',
      group: 'verification',
      groupLabel: SECTION_GROUP_LABELS.verification,
      iconKey: 'check_circle',
      visible: ctx.hasOperationsHub && ctx.showVerificationTab,
      order: 81,
      parentId: 'operations_hub',
      indented: true,
      actionType: 'scroll',
    },
    {
      id: 'ops_escalate',
      label: 'SLA Overdue & Escalation',
      group: 'verification',
      groupLabel: SECTION_GROUP_LABELS.verification,
      iconKey: 'alert_triangle',
      visible: ctx.hasOperationsHub && ctx.showEscalateTab,
      order: 82,
      parentId: 'operations_hub',
      indented: true,
      actionType: 'scroll',
    },
    {
      id: 'resolution_actions',
      label: 'Resolution & Reopen Actions',
      group: 'verification',
      groupLabel: SECTION_GROUP_LABELS.verification,
      iconKey: 'rotate_ccw',
      visible: ctx.isResolvedOrClosed,
      order: 90,
      actionType: 'scroll',
    },
  ];
}

export interface FieldOfficerNavContext {
  status: string;
  hasSla: boolean;
  isReworkRequired: boolean;
  isPendingVerification: boolean;
  isAssignedToCurrentOfficer: boolean;
  hasChecklistCard: boolean;
  hasPreWorkChecklist: boolean;
  hasExecutionChecklist: boolean;
  hasPostWorkChecklist: boolean;
  hasReportedPhotos: boolean;
  hasVideo: boolean;
  galleryPhotoCount: number;
  unreadEvidenceCommentsCount: number;
  hasResourceSection?: boolean;
  hasResourceRequests?: boolean;
  hasReceivedResources?: boolean;
  hasConsumedResources?: boolean;
}

export function buildFieldOfficerNavigationItems(
  ctx: FieldOfficerNavContext
): SectionNavigationItem[] {
  return [
    {
      id: 'back_to_top',
      label: 'Back to Top',
      subtitle: 'Return to mission overview',
      group: 'pinned',
      groupLabel: SECTION_GROUP_LABELS.pinned,
      iconKey: 'arrow_up',
      visible: true,
      order: 0,
      actionType: 'back_to_top',
    },
    {
      id: 'issue_photo_gallery',
      label: 'Issue Photo Gallery',
      subtitle: 'Read-only access without check-in',
      group: 'pinned',
      groupLabel: SECTION_GROUP_LABELS.pinned,
      iconKey: 'images',
      visible: true,
      order: 1,
      badgeText:
        ctx.unreadEvidenceCommentsCount > 0
          ? `${ctx.unreadEvidenceCommentsCount} unread`
          : ctx.galleryPhotoCount > 0
          ? `${ctx.galleryPhotoCount} photos`
          : 'Empty',
      badgeTone: ctx.unreadEvidenceCommentsCount > 0 ? 'amber' : 'emerald',
      actionType: 'open_gallery',
    },
    {
      id: 'overview',
      label: 'Issue Overview & SLA',
      subtitle: 'Status, priority & deadline',
      group: 'overview',
      groupLabel: SECTION_GROUP_LABELS.overview,
      iconKey: 'info',
      visible: true,
      order: 10,
      actionType: 'scroll',
    },
    {
      id: 'rework_banner',
      label: 'Rework Instructions',
      group: 'verification',
      groupLabel: SECTION_GROUP_LABELS.verification,
      iconKey: 'rotate_ccw',
      visible: ctx.isReworkRequired,
      order: 15,
      badgeText: 'Action',
      badgeTone: 'red',
      actionType: 'scroll',
    },
    {
      id: 'work_submitted_banner',
      label: 'Submitted Resolution Status',
      group: 'verification',
      groupLabel: SECTION_GROUP_LABELS.verification,
      iconKey: 'check_circle',
      visible: ctx.isPendingVerification,
      order: 16,
      actionType: 'scroll',
    },
    {
      id: 'site_visit_section',
      label: 'Site Check-In & Active Visit',
      subtitle: '500m GPS check-in, purpose & check-out',
      group: 'site_visits',
      groupLabel: SECTION_GROUP_LABELS.site_visits,
      iconKey: 'shield_check',
      visible: true,
      order: 20,
      actionType: 'scroll',
    },
    {
      id: 'work_checklist',
      label: 'Work Checklist & Evidence',
      subtitle: 'Pre-work, execution & QA tasks',
      group: 'ai_work',
      groupLabel: SECTION_GROUP_LABELS.ai_work,
      iconKey: 'clipboard_check',
      visible: ctx.isAssignedToCurrentOfficer && ctx.hasChecklistCard,
      order: 30,
      badgeText:
        ctx.unreadEvidenceCommentsCount > 0
          ? `${ctx.unreadEvidenceCommentsCount} comment${ctx.unreadEvidenceCommentsCount === 1 ? '' : 's'}`
          : undefined,
      badgeTone: ctx.unreadEvidenceCommentsCount > 0 ? 'amber' : undefined,
      actionType: 'scroll',
    },
    {
      id: 'checklist_pre_work',
      label: 'Pre-Work Tasks',
      group: 'ai_work',
      groupLabel: SECTION_GROUP_LABELS.ai_work,
      iconKey: 'clipboard_check',
      visible: ctx.isAssignedToCurrentOfficer && ctx.hasChecklistCard && ctx.hasPreWorkChecklist,
      order: 31,
      parentId: 'work_checklist',
      indented: true,
      actionType: 'scroll',
    },
    {
      id: 'checklist_execution',
      label: 'Work Execution Tasks',
      group: 'ai_work',
      groupLabel: SECTION_GROUP_LABELS.ai_work,
      iconKey: 'clipboard_check',
      visible: ctx.isAssignedToCurrentOfficer && ctx.hasChecklistCard && ctx.hasExecutionChecklist,
      order: 32,
      parentId: 'work_checklist',
      indented: true,
      actionType: 'scroll',
    },
    {
      id: 'checklist_post_work',
      label: 'Post-Work & QA Tasks',
      group: 'ai_work',
      groupLabel: SECTION_GROUP_LABELS.ai_work,
      iconKey: 'clipboard_check',
      visible: ctx.isAssignedToCurrentOfficer && ctx.hasChecklistCard && ctx.hasPostWorkChecklist,
      order: 33,
      parentId: 'work_checklist',
      indented: true,
      actionType: 'scroll',
    },
    {
      id: 'resource_requirements',
      label: 'Resource Requirements',
      subtitle: 'Materials, tools, vehicles & manpower',
      group: 'ai_work',
      groupLabel: SECTION_GROUP_LABELS.ai_work,
      iconKey: 'package',
      visible: Boolean(ctx.isAssignedToCurrentOfficer && ctx.hasResourceSection),
      order: 35,
      actionType: 'scroll',
    },
    {
      id: 'resource_requests',
      label: 'Resource Requests',
      group: 'ai_work',
      groupLabel: SECTION_GROUP_LABELS.ai_work,
      iconKey: 'package',
      visible: Boolean(ctx.isAssignedToCurrentOfficer && ctx.hasResourceRequests),
      order: 36,
      parentId: 'resource_requirements',
      indented: true,
      actionType: 'scroll',
    },
    {
      id: 'resource_received',
      label: 'Received Materials & Tools',
      group: 'ai_work',
      groupLabel: SECTION_GROUP_LABELS.ai_work,
      iconKey: 'package',
      visible: Boolean(ctx.isAssignedToCurrentOfficer && ctx.hasReceivedResources),
      order: 37,
      parentId: 'resource_requirements',
      indented: true,
      actionType: 'scroll',
    },
    {
      id: 'resource_consumption',
      label: 'Resource Consumption & Returns',
      group: 'ai_work',
      groupLabel: SECTION_GROUP_LABELS.ai_work,
      iconKey: 'package',
      visible: Boolean(ctx.isAssignedToCurrentOfficer && ctx.hasConsumedResources),
      order: 38,
      parentId: 'resource_requirements',
      indented: true,
      actionType: 'scroll',
    },
    {
      id: 'site_visit_history',
      label: 'Site Visit History',
      subtitle: 'Past visits & exception outcomes',
      group: 'site_visits',
      groupLabel: SECTION_GROUP_LABELS.site_visits,
      iconKey: 'history',
      visible: true,
      order: 40,
      actionType: 'scroll',
    },
    {
      id: 'classification',
      label: 'Classification & Region',
      group: 'overview',
      groupLabel: SECTION_GROUP_LABELS.overview,
      iconKey: 'layers',
      visible: true,
      order: 50,
      actionType: 'scroll',
    },
    {
      id: 'description',
      label: 'Issue Description',
      group: 'overview',
      groupLabel: SECTION_GROUP_LABELS.overview,
      iconKey: 'file_text',
      visible: true,
      order: 60,
      actionType: 'scroll',
    },
    {
      id: 'evidence_photos',
      label: 'Reported Photographs',
      group: 'evidence',
      groupLabel: SECTION_GROUP_LABELS.evidence,
      iconKey: 'camera',
      visible: ctx.hasReportedPhotos,
      order: 70,
      actionType: 'scroll',
    },
    {
      id: 'video_evidence',
      label: 'Video Evidence',
      group: 'evidence',
      groupLabel: SECTION_GROUP_LABELS.evidence,
      iconKey: 'video',
      visible: ctx.hasVideo,
      order: 75,
      actionType: 'scroll',
    },
    {
      id: 'location_map',
      label: 'Location & Directions',
      group: 'location',
      groupLabel: SECTION_GROUP_LABELS.location,
      iconKey: 'map_pin',
      visible: true,
      order: 80,
      actionType: 'scroll',
    },
    {
      id: 'proximity_map',
      label: 'Interactive Proximity Map',
      group: 'location',
      groupLabel: SECTION_GROUP_LABELS.location,
      iconKey: 'map_pin',
      visible: true,
      order: 81,
      parentId: 'location_map',
      indented: true,
      actionType: 'scroll',
    },
    {
      id: 'reporter_info',
      label: 'Citizen Reporter & Contact',
      group: 'communication',
      groupLabel: SECTION_GROUP_LABELS.communication,
      iconKey: 'user',
      visible: true,
      order: 90,
      actionType: 'scroll',
    },
    {
      id: 'activity_timeline',
      label: 'Operations Log',
      subtitle: 'Chronological updates & attachments',
      group: 'communication',
      groupLabel: SECTION_GROUP_LABELS.communication,
      iconKey: 'activity',
      visible: true,
      order: 95,
      actionType: 'scroll',
    },
    {
      id: 'post_update',
      label: 'Post Update',
      group: 'communication',
      groupLabel: SECTION_GROUP_LABELS.communication,
      iconKey: 'send',
      visible: true,
      order: 100,
      actionType: 'scroll',
    },
  ];
}
