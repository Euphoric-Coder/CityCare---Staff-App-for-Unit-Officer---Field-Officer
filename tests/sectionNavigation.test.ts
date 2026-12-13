import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildFieldOfficerNavigationItems,
  buildUnitOfficerNavigationItems,
  filterSectionNavigationItems,
  getVisibleNavigationItems,
  resolveActiveSectionId,
} from '../lib/sectionNavigation';

test('Unit Officer Quick Navigation reflects rendered sections in exact screen order and hides empty ones', () => {
  const items = buildUnitOfficerNavigationItems({
    status: 'pending_uo_verification',
    hasSla: true,
    hasAssignedOfficer: true,
    showCognitiveReview: false, // hidden during pending_uo_verification
    hasChecklistCard: true,
    hasDuplicateGroups: false,
    hasTrendAnalysis: true,
    hasCitizenFeedback: false,
    hasPhotos: true,
    hasCitizenPhotos: true,
    hasBeforePhotos: true,
    hasAfterPhotos: true,
    hasVideo: false,
    hasOperationsHub: true,
    showVerificationTab: true,
    showEscalateTab: true,
    isResolvedOrClosed: false,
    galleryPhotoCount: 7,
    checklistEvidenceItemsCount: 3,
    checklistAttentionCount: 1,
  });

  const visible = getVisibleNavigationItems(items);
  const ids = visible.map((i) => i.id);

  assert.equal(ids[0], 'back_to_top');
  assert.equal(ids[1], 'issue_photo_gallery');
  assert.equal(ids[2], 'checklist_evidence_review');
  assert.equal(visible[1].badgeText, '7 photos');
  assert.equal(visible[2].badgeText, '1 attention');

  // Hidden sections must NOT appear
  assert.ok(!ids.includes('cognitive_review'));
  assert.ok(!ids.includes('duplicate_check'));
  assert.ok(!ids.includes('citizen_feedback'));
  assert.ok(!ids.includes('video_evidence'));
  assert.ok(!ids.includes('resolution_actions'));

  // Screen order preserved
  assert.ok(ids.indexOf('overview') < ids.indexOf('work_checklist'));
  assert.ok(ids.indexOf('work_checklist') < ids.indexOf('classification'));
  assert.ok(ids.indexOf('classification') < ids.indexOf('visit_compliance'));
  assert.ok(ids.indexOf('visit_compliance') < ids.indexOf('site_visit_history'));
  assert.ok(ids.indexOf('description') < ids.indexOf('evidence_photos'));
  assert.ok(ids.indexOf('photos_before') < ids.indexOf('photos_after'));
  assert.ok(ids.indexOf('activity_timeline') < ids.indexOf('operations_hub'));
  assert.ok(ids.indexOf('operations_hub') < ids.indexOf('ops_field_verification'));
});

test('Field Officer Quick Navigation adapts across lifecycle states and hides unauthorized/nonexistent sections', () => {
  const reworkItems = getVisibleNavigationItems(
    buildFieldOfficerNavigationItems({
      status: 'rework_required',
      hasSla: true,
      isReworkRequired: true,
      isPendingVerification: false,
      isAssignedToCurrentOfficer: true,
      hasChecklistCard: true,
      hasPreWorkChecklist: true,
      hasExecutionChecklist: true,
      hasPostWorkChecklist: true,
      hasReportedPhotos: true,
      hasVideo: false,
      galleryPhotoCount: 5,
      unreadEvidenceCommentsCount: 2,
    })
  );

  const reworkIds = reworkItems.map((i) => i.id);
  assert.ok(reworkIds.includes('rework_banner'));
  assert.ok(!reworkIds.includes('work_submitted_banner'));
  assert.ok(reworkIds.includes('work_checklist'));
  assert.ok(reworkIds.includes('checklist_pre_work'));
  assert.ok(reworkIds.includes('checklist_execution'));
  assert.ok(reworkIds.includes('checklist_post_work'));
  assert.equal(reworkItems.find((i) => i.id === 'issue_photo_gallery')?.badgeText, '2 unread');

  // Unassigned Field Officer cannot see checklist tasks
  const unassignedIds = getVisibleNavigationItems(
    buildFieldOfficerNavigationItems({
      status: 'assigned',
      hasSla: false,
      isReworkRequired: false,
      isPendingVerification: false,
      isAssignedToCurrentOfficer: false,
      hasChecklistCard: true,
      hasPreWorkChecklist: true,
      hasExecutionChecklist: true,
      hasPostWorkChecklist: true,
      hasReportedPhotos: false,
      hasVideo: false,
      galleryPhotoCount: 0,
      unreadEvidenceCommentsCount: 0,
    })
  ).map((i) => i.id);
  assert.ok(!unassignedIds.includes('work_checklist'));
  assert.ok(!unassignedIds.includes('checklist_pre_work'));
  assert.ok(!unassignedIds.includes('evidence_photos'));
});

test('Local section search filters case-insensitively while preserving screen order & returning empty state cleanly', () => {
  const items = buildUnitOfficerNavigationItems({
    status: 'in_progress',
    hasSla: true,
    hasAssignedOfficer: true,
    showCognitiveReview: true,
    hasChecklistCard: true,
    hasDuplicateGroups: true,
    hasTrendAnalysis: true,
    hasCitizenFeedback: false,
    hasPhotos: true,
    hasCitizenPhotos: true,
    hasBeforePhotos: true,
    hasAfterPhotos: false,
    hasVideo: false,
    hasOperationsHub: true,
    showVerificationTab: false,
    showEscalateTab: true,
    isResolvedOrClosed: false,
    galleryPhotoCount: 4,
    checklistEvidenceItemsCount: 2,
    checklistAttentionCount: 0,
  });

  const photoMatches = filterSectionNavigationItems(items, 'photo');
  assert.ok(photoMatches.length >= 4);
  assert.equal(photoMatches[0].id, 'issue_photo_gallery');
  assert.ok(photoMatches.some((i) => i.id === 'photos_citizen'));
  assert.ok(photoMatches.some((i) => i.id === 'photos_before'));

  const checkMatches = filterSectionNavigationItems(items, 'CHECK');
  assert.ok(checkMatches.some((i) => i.id === 'work_checklist'));
  assert.ok(checkMatches.some((i) => i.id === 'duplicate_check'));

  const none = filterSectionNavigationItems(items, 'nonexistent_xyz_123');
  assert.equal(none.length, 0);
});

test('Active section resolver tracks manual scroll position accurately across measured layouts', () => {
  const sections = [
    { id: 'overview', y: 0, height: 320 },
    { id: 'site_visit_section', y: 340, height: 260 },
    { id: 'work_checklist', y: 620, height: 480 },
    { id: 'description', y: 1120, height: 220 },
    { id: 'post_update', y: 1400, height: 280 },
  ];

  assert.equal(resolveActiveSectionId(0, 16, sections), 'overview');
  assert.equal(resolveActiveSectionId(310, 16, sections), 'site_visit_section');
  assert.equal(resolveActiveSectionId(600, 16, sections), 'work_checklist');
  assert.equal(resolveActiveSectionId(1360, 16, sections), 'post_update');
  assert.equal(resolveActiveSectionId(50, 16, []), null);
});
