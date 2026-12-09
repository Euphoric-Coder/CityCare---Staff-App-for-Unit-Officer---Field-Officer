# CityCare V2.3.1 – Checklist-Specific Photographic Evidence & Unified Selection Checkpoint

## Status Tracker
- [x] **Phase 1: Schema, Config & Centralized Evidence Eligibility Validator** (`lib/checklistConfig.ts`, `convex/schema.ts`, `lib/evidenceMedia.ts`)
- [x] **Phase 2: Backend Checklist Evidence & Unified Reuse Mutations/Queries** (`convex/workChecklists.ts`, `convex/fieldOfficers.ts`, `convex/workChecklistAi.ts`, `convex/checklistTemplates.ts`, `convex/siteVisitAnalytics.ts`)
- [x] **Phase 3: Shared Evidence Library, Compression & Full-Screen Preview Components** (`IssueEvidencePickerModal.tsx`, `FullScreenImagePreviewModal.tsx`)
- [x] **Phase 4: Field Officer Checklist & Field Verification Integration** (`WorkChecklistExecutionCard.tsx`, `WorkExecutionFlow.tsx`, `FieldIssueDetailScreen.tsx`)
- [x] **Phase 5: Unit Officer Evidence Provenance Review & Analytics** (`WorkChecklistReviewCard.tsx`, `UOVerificationPanel.tsx`, mobile/web analytics)
- [x] **Phase 6: Cross-Repo Convex & Web Synchronization** (`../CityCare/convex/` & `ChecklistTemplatesManager.jsx` / `SiteVisitAnalyticsDashboard.jsx`)
- [x] **Phase 7: Comprehensive V2.3.1 Automated Tests & Final Verification**

## Implemented Functionality & Architecture
- **Database Schema (`convex/schema.ts`)**:
  - Extended `issueEvidence` with `evidenceScope` (`field_verification` | `checklist_item`), `evidenceType` (`before` | `after` | `checklist`), `evidenceSource`, `checklistId`, `checklistRevision`, `checklistItemId`, `caption`, `contentType`, `fileSizeBytes`, `isReusedReference`, `reusedFromEvidenceId`, and index `by_checklist_item`.
  - Added additive `checklistEvidence` table (`by_issue`, `by_checklist`, `by_checklist_item`, `by_storage`, `by_issue_cycle`) tracking non-destructive attachment references (issueId, checklistId, itemId, revision, workCycle, officerId, visitId, storageId, source, class, caption, timestamps, `active | removed | superseded`).
  - Extended `checklistTemplates` / `issueChecklists` item definitions with `minPhotos`, `photoGuidance`, `attachments`, and `revision`; extended `issues` with `verificationEvidenceProvenance` and `verificationDraft` source provenance fields.
- **Backend Functions**:
  - `convex/workChecklists.ts`: `authorizeChecklistEvidenceUpload`, `retryChecklistEvidenceUploadUrl`, `attachChecklistUploadedEvidence`, `getIssueEvidenceLibrary`, `linkExistingEvidenceToChecklistItem`, `removeChecklistItemEvidence`, `updateChecklistItemEvidenceCaption`; hardened `updateChecklistItemProgress` against missing/in-flight evidence and added live URL resolution + provenance to `getIssueChecklist`.
  - `convex/fieldOfficers.ts`: extended `authorizeResolutionUpload`, `attachResolutionEvidence`, `verifySubmittedEvidenceIds`, and `submitFieldOfficerWork`; added `selectExistingEvidenceForVerification` and `removeVerificationDraftEvidence`.
  - `convex/siteVisitAnalytics.ts`: added privacy-safe checklist evidence metrics (`evidenceComplianceRate`, `missingMandatoryPhotoItems`, `avgPhotosPerChecklist`, `newUploadsCount`, `reusedEvidenceCount`, `cameraUploadsCount`, `galleryUploadsCount`, `evidenceRelatedReworkCount`).
- **Media, Compression & Mobile UI**:
  - `lib/evidenceMedia.ts`: `expo-image-manipulator` resize (`width: 1600`) + JPEG compression (`0.78`), MIME/size validation (`8MB` limit, `MAX 5` photos per checklist item).
  - `IssueEvidencePickerModal.tsx` & `FullScreenImagePreviewModal.tsx`: shared 3-source picker (Take Photo, Choose from Gallery, Link/Select Existing Evidence library with filters & eligibility checks) and full-screen zoomable preview with provenance, caption edit, and confirmation-guarded reference removal.
  - Updated `WorkChecklistExecutionCard.tsx` (status badges, thumbnails, failed upload retry via `AsyncStorage`, contextual GPS check-in prompt), `WorkExecutionFlow.tsx` (unified camera/gallery/existing selection + rework provenance badges), `WorkChecklistReviewCard.tsx`, and `UOVerificationPanel.tsx`.
- **Cross-Repo Sync & Web Analytics**:
  - Synchronized all 14 shared Convex backend/config modules to `../CityCare/convex/` and extended `ChecklistTemplatesManager.jsx` (`minPhotos`) and `SiteVisitAnalyticsDashboard.jsx` (evidence QA metrics).

## Known Limitations & Live Verification Remaining
- **Auth Pattern**: Preserves existing client-supplied `userId` RPC convention across Convex mobile/web mutations until a coordinated auth/token migration is adopted.
- **Live Verification Required**: Push updated schema/functions to `dev:quiet-seahorse-422` via `npx convex dev` / `npx convex deploy` and run physical iOS/Android camera/gallery upload tests against live Convex Storage.
