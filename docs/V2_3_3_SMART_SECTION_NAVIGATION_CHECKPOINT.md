# CityCare V2.3.3 – Animated Smart Section Navigation, Issue Photo Gallery & Interactive Evidence Review Checkpoint

## 1. Summary

**CityCare V2.3.3** introduces:
1. An animated, accessibility-aware floating **Quick Section Navigation** system across both Unit Officer (`screens/UnitOfficer/IssueDetailScreen.tsx`) and Field Officer (`screens/FieldOfficer/FieldIssueDetailScreen.tsx`) issue detail screens.
2. A centralized **Issue Photo Gallery** (`components/shared/IssuePhotoGalleryModal.tsx`) accessible from Quick Navigation on both roles, including read-only Field Officer browsing without an active GPS site check-in.
3. A Unit Officer **Checklist Evidence Review** interface (`components/UnitOfficer/ChecklistEvidenceReviewModal.tsx`) and **Photograph-Specific Comments & Lightweight Advisory Indicators** (`components/shared/EvidenceCommentsSheet.tsx`, backed by the additive `evidenceComments` Convex table and synchronized across `CityCareMobile` and `../CityCare`).

## 2. Files Created & Modified

### CityCareMobile
- **Navigation Logic & Hook**:
  - `lib/sectionNavigation.ts` *(new)* – Section types, group labels (`Quick Tools`, `Issue Information`, `AI & Work Management`, `Location & Assignment`, `Site Visits`, `Photographic & Media Evidence`, `Verification & Resolution`, `Communication & History`), top-to-bottom Unit Officer and Field Officer navigation builders (`buildUnitOfficerNavigationItems`, `buildFieldOfficerNavigationItems`), local case-insensitive filtering (`filterSectionNavigationItems`), and scroll position resolver (`resolveActiveSectionId`).
  - `hooks/useSectionNavigation.ts` *(new)* – Reusable `useSectionNavigation` controller handling `measureLayout` coordinate resolution relative to `ScrollView` content, throttled manual scroll tracking (`120ms`), automatic collapsible section expansion with layout settle waiting, destination highlight timer (`1.65s`), reduced-motion support via `AccessibilityInfo`, and unmount timer/listener cleanup.
- **Shared UI Components**:
  - `components/shared/HighlightedSection.tsx` *(new)* – Section layout wrapper registering relative coordinates with `useSectionNavigation` and rendering a transient non-intrusive emerald highlight border on jump.
  - `components/shared/QuickSectionNavigator.tsx` *(new)* – Animated bottom-right floating action button and expanded table-of-contents menu (`190–220ms` Animated transitions, icon rotation, emerald accents, `"Find a section..."` search, pinned Back-to-Top / Photo Gallery / Checklist Evidence Review entries, active indicator auto-scroll, Android `BackHandler`, outside dismissal, `expo-haptics`, safe-area & bottom CTA bar offsets, and hiding behind active modals).
  - `components/shared/IssuePhotoGalleryModal.tsx` *(new)* – Centralized gallery consuming `api.workChecklists.getIssuePhotoGallery` with read-only Field Officer banner when not checked in, non-empty horizontally scrollable category chips (`All Photographs`, `Citizen-Reported`, `Before Work`, `After Work`, `Work Checklist`, `Site Inspection`, `Previous Verification`, `Rework`, `Historical Evidence`), deduplicated `All Photographs` grid with cycle/source/comment badges, loading skeletons, and full-screen carousel preview.
  - `components/shared/EvidenceCommentsSheet.tsx` *(new)* – Animated bottom sheet for photograph-specific comments, author-only edit (`editHistory` tracked), replies, lightweight advisory indicator management (`Not Reviewed`, `Reviewed`, `Clarification Requested`, `Additional Evidence Requested`), and Field Officer read-receipt marking (`markEvidenceCommentsRead`) without requiring GPS check-in.
- **Unit Officer & Field Officer Components & Screens**:
  - `components/UnitOfficer/ChecklistEvidenceReviewModal.tsx` *(new)* – Item-grouped checklist evidence review modal with filters (`All Checklist Items`, `Evidence Available`, `Missing Evidence`, `Commented`, `Requires Attention`), provenance/visit/cycle details, full-screen preview, and comment launch.
  - `components/FieldOfficer/FullScreenImagePreviewModal.tsx` – Added `attachmentId`, `checklistId`, `checklistItemId`, `advisoryStatus`, `commentCount`, `unreadCommentCount`, advisory badge rendering, and integrated **Comments (N)** trigger launching `EvidenceCommentsSheet`.
  - `components/SiteVisitHistorySection.tsx`, `components/UnitOfficer/WorkChecklistReviewCard.tsx`, `components/FieldOfficer/WorkChecklistExecutionCard.tsx` – Added `onRegisterControls` callbacks so Quick Navigation automatically expands collapsed sections (and selects requested checklist phase tab) without triggering consequential actions; wired comment metadata into `FullScreenImagePreviewModal`.
  - `components/UnitOfficer/UOVerificationPanel.tsx`, `components/FieldOfficer/WorkExecutionFlow.tsx` – Passed `issueId` and `userId` to `FullScreenImagePreviewModal` for seamless comment access.
  - `screens/UnitOfficer/IssueDetailScreen.tsx` & `screens/FieldOfficer/FieldIssueDetailScreen.tsx` – Integrated `HighlightedSection`, `QuickSectionNavigator`, `IssuePhotoGalleryModal`, and (UO) `ChecklistEvidenceReviewModal`.
- **Configuration, Convex Schema & Backend**:
  - `lib/checklistConfig.ts` – Added `EvidenceAdvisoryStatus`, `EVIDENCE_ADVISORY_STATUS_META`, `MIN_EVIDENCE_COMMENT_LENGTH: 2`, and `MAX_EVIDENCE_COMMENT_LENGTH: 600`.
  - `convex/schema.ts` – Added `evidenceComments` table (`by_issue`, `by_issue_storage`, `by_attachment`, `by_checklist_item`).
  - `convex/workChecklists.ts` – Enriched `getIssueChecklist` with comment counts and `checklistEvidenceCommentSummary`; added `getIssuePhotoGallery`, `getEvidenceComments`, `addEvidenceComment`, `updateEvidenceAdvisoryStatus`, `editEvidenceComment`, and `markEvidenceCommentsRead`.
- **Tests**:
  - `tests/sectionNavigation.test.ts` *(new)* – Section order, lifecycle visibility, unassigned security hiding, search filtering, and active section resolution tests.
  - `tests/workChecklists.test.ts` – Added V2.3.3 tests covering read-only photo gallery without check-in, `All Photographs` deduplication, cross-issue blocking, comment CRUD, advisory review role gating, notifications, and edit permissions.

### CityCare Web (`../CityCare`) — Convex Backend Parity Only
- Synchronized `convex/lib/checklistConfig.js`, `convex/schema.js`, `convex/workChecklists.js`, and `tests/workChecklists.test.js`.
- No web Field Officer or Unit Officer UI pages were created or modified, and public citizen previews (`publicIssues.ts`) do not expose `evidenceComments`.

## 3. Complete Screen Section Inventories

### Unit Officer (`screens/UnitOfficer/IssueDetailScreen.tsx`)
1. `back_to_top` – Back to Top (pinned)
2. `issue_photo_gallery` – Issue Photo Gallery (pinned, total unique count badge)
3. `checklist_evidence_review` – Checklist Evidence Review (pinned, item / attention badge)
4. `overview` – Issue Overview (`sla_deadline`, `assigned_officer` nested shortcuts when visible)
5. `cognitive_review` – CityCare Cognitive Review (hidden on terminal/pending verification states)
6. `work_checklist` – AI-Assisted Work Checklist (expands automatically if collapsed)
7. `duplicate_check` – Duplicate Issue Check (when duplicate groups present)
8. `trend_analysis` – Issue Trend Analysis (when trend data loaded)
9. `classification` – Issue Classification
10. `reporter_info` – Citizen Reporter Information
11. `location_map` – Location & Geospatial Data
12. `visit_compliance` – Site Visit Compliance & `site_visit_history` (nested; expands collapsed history)
13. `citizen_feedback` – Citizen Review & Feedback (when resolved/closed/feedback exists)
14. `description` – Issue Description
15. `evidence_photos` – Evidence Photographs (`photos_citizen`, `photos_before`, `photos_after` nested when present)
16. `video_evidence` – Video Evidence (when clips exist)
17. `activity_timeline` – Activity Timeline
18. `post_update` – Post Operational Update
19. `operations_hub` – Available Issue Actions (`ops_field_verification` on `pending_uo_verification`, `ops_escalate` when escalatable)
20. `resolution_actions` – Resolution & Reopen Actions (when `resolved` or `closed`)

### Field Officer (`screens/FieldOfficer/FieldIssueDetailScreen.tsx`)
1. `back_to_top` – Back to Top (pinned)
2. `issue_photo_gallery` – Issue Photo Gallery (pinned, read-only badge / unread comment counter)
3. `overview` – Issue Overview & SLA
4. `rework_banner` – Rework Instructions (only when `rework_required`)
5. `work_submitted_banner` – Submitted Resolution Status (only when `pending_uo_verification`)
6. `site_visit_section` – Site Check-In & Active Visit
7. `work_checklist` – Work Checklist & Evidence (assigned FO only; expands + selects `checklist_pre_work`, `checklist_execution`, `checklist_post_work` nested phase tabs)
8. `site_visit_history` – Site Visit History (expands collapsed history)
9. `classification` – Classification & Region
10. `description` – Issue Description
11. `evidence_photos` – Reported Photographs (when citizen photos exist)
12. `video_evidence` – Video Evidence (when clips exist)
13. `location_map` – Location & Directions & `proximity_map` (nested)
14. `reporter_info` – Citizen Reporter & Contact
15. `activity_timeline` – Operations Log
16. `post_update` – Post Update

## 4. Database, Enforcement & Known Limitations

- **Schema Impact**: Additive `evidenceComments` table only (`convex/schema.ts` and `../CityCare/convex/schema.js`); no changes to GPS validation (500m threshold preserved), work cycle transition rules, or checklist completion gating.
- **No Check-In Bypass**: Reading the gallery, viewing comments, or posting acknowledgment replies does not require an active GPS check-in; capturing/uploading/linking/removing photos or modifying work checklist completion remains strictly gated in Convex.
- **Known Auth Limitation**: Existing client-supplied `userId` RPC authentication validated against role tables (`fieldOfficers`, `unitOfficers`) remains unchanged per scope; server-verified auth migration is deferred prior to production release.

## 5. Verification Results

- **TypeScript (`CityCareMobile`)**: `./node_modules/.bin/tsc --noEmit` — passed (`exit code 0`).
- **ESLint (`CityCareMobile`)**: `./node_modules/.bin/eslint` across all V2.3.3 modules (`lib/checklistConfig.ts`, `lib/sectionNavigation.ts`, `hooks/useSectionNavigation.ts`, `components/shared/*`, `components/UnitOfficer/ChecklistEvidenceReviewModal.tsx`, `FullScreenImagePreviewModal.tsx`, `SiteVisitHistorySection.tsx`, `WorkChecklistReviewCard.tsx`, `WorkChecklistExecutionCard.tsx`, `UOVerificationPanel.tsx`, `WorkExecutionFlow.tsx`) — `0` errors (`1` pre-existing `Array<T>` warning in `WorkChecklistReviewCard.tsx:55`). `FieldIssueDetailScreen.tsx` and `IssueDetailScreen.tsx` have `0` hook/navigation errors.
- **Mobile Node Tests**: `tests/sectionNavigation.test.ts`, `tests/workChecklists.test.ts`, `tests/siteVisitAnalytics.test.ts` — **17/17 passed**.
- **Expo Bundle Exports (`CityCareMobile`)**: `npx expo export --platform ios` and `npx expo export --platform android` — both exited `0`.
- **Web Backend Jest (`../CityCare`)**: `npm --prefix ../CityCare test` — **8/8 suites, 36/36 tests passed**.
- **Web Production Build (`../CityCare`)**: `npm --prefix ../CityCare run build` — exited `0` (24/24 static pages).

### Remaining Physical-Device Manual Verification
- Physical iOS/Android verification of smooth scroll animation, light/dark mode contrast on modals/sheets, TalkBack/VoiceOver focus behavior, Android hardware back button handling, pinch-to-zoom inside `FullScreenImagePreviewModal`, and visual verification that bottom CTA bars (`Start Work` / `Upload Resolution`) remain unobstructed by `QuickSectionNavigator`.
