# CityCare V2.3.2 – Multi-Photo Evidence Selection & Bulk Attachment Management Checkpoint

## 1. Summary

CityCare **V2.3.2** incrementally extends V2.3.1 (Checklist-Specific Photographic Evidence & Attachment Management) to support seamless multi-photo capture, multi-image gallery picking, and bulk reuse of existing issue evidence across **Before Work** and **After Work** verification flows, while preserving all V2.0–V2.3.1 GPS, site-visit, checklist, and work-cycle enforcement guarantees.

## 2. Modified and Created Files

### CityCareMobile
- **Configuration & Helpers**:
  - `lib/checklistConfig.ts` – Added `MAX_VERIFICATION_BEFORE_PHOTOS: 10`, `MAX_VERIFICATION_AFTER_PHOTOS: 10`, `MAX_CONSECUTIVE_CAMERA_CAPTURES: 10`, `MAX_BATCH_EVIDENCE_SELECTION: 10`, `MAX_CONCURRENT_EVIDENCE_UPLOADS: 2`, and `EVIDENCE_LIBRARY_DEFAULT_LIMIT: 50`; updated `validateEvidenceReuseEligibility` default section capacity handling (5 per checklist item, 10 per verification section).
  - `lib/evidenceMedia.ts` – Added `pickGalleryBatchWithValidation(maxCount)` with duplicate asset filtering, platform fallback, truncation tracking, and per-asset MIME/size validation + compression.
  - `lib/types.ts` – Added `beforePhotosId?: string[]` and `afterPhotosId?: string[]` to `MappedIssue`.
- **Convex Backend**:
  - `convex/fieldOfficers.ts` – Updated `getIssueById` (`beforePhotoMeta` / `afterPhotoMeta` draft metadata arrays), `authorizeResolutionUpload` (10-photo section capacity check), `attachResolutionEvidence` (append instead of overwrite, duplicate/contradictory guards, capacity check, stopped superseding earlier cycle attachments), added `attachExistingVerificationSelectionBatch` and `selectMultipleExistingEvidenceForVerification`, updated `removeVerificationDraftEvidence` (supports `storageId` / `storageIds` partial removal with reference-aware `_storage` deletion), and updated `verifySubmittedEvidenceIds` (10-photo limit & duplicate check).
  - `convex/workChecklists.ts` – Added optional `offset` / `limit` (`totalCount`, `hasMore`) pagination on `getIssueEvidenceLibrary` and remaining-capacity enforcement in `linkExistingEvidenceToChecklistItem`.
  - `convex/unitOfficers.ts` – Exposed `beforePhotosId` and `afterPhotosId` storage ID arrays in `getIssueById`.
- **Field Officer UI**:
  - `components/FieldOfficer/MultiCameraCaptureModal.tsx` *(new)* – Consecutive camera capture modal supporting **Retake**, **Capture Another**, **Remove**, **Done**, thumbnail strip, and remaining-capacity counter.
  - `components/FieldOfficer/IssueEvidencePickerModal.tsx` – Added consecutive multi-camera handoff, `gallery_batch` preview/confirmation flow, and a 2-column selectable **Existing Issue Evidence** grid with checkboxes, preview eye button, **Select All Eligible**, **Clear Selection**, pagination (**Load More**), dynamic `"Add N Photos"` CTA, and a collapsible ineligible/already-attached section.
  - `components/FieldOfficer/FullScreenImagePreviewModal.tsx` – Extended with multi-image carousel (`images`, `initialIndex`, `N / M` counter, prev/next controls, thumbnail strip, zoom, per-photo `onSaveCaptionAt` / `onRemoveAt`, and Reused provenance badge).
  - `components/FieldOfficer/WorkExecutionFlow.tsx` – Upgraded Before Work and After Work sections to multi-photo `VerificationPhotoItem[]` queues with bounded concurrent upload (`MAX_CONCURRENT_EVIDENCE_UPLOADS = 2`), per-item retry / failed removal, bulk `selectMultipleExistingEvidenceForVerification`, manage/remove draft photos, and multi-photo final submission.
  - `components/FieldOfficer/WorkChecklistExecutionCard.tsx` – Wired carousel preview (`images` / `initialIndex` / `onSaveCaptionAt` / `onRemoveAt`) on checklist item thumbnails.
  - `screens/FieldOfficer/FieldIssueDetailScreen.tsx` – Synchronized multi-photo Before/After draft hydration and rework carry-forward evidence state.
- **Unit Officer UI**:
  - `components/UnitOfficer/UOVerificationPanel.tsx` & `components/UnitOfficer/WorkChecklistReviewCard.tsx` – Replaced single-photo `.slice(0, 1)` slicing with full Before Work & After Work multi-photo thumbnail galleries, deduplication, provenance tags, and carousel `FullScreenImagePreviewModal` inspection.
- **Tests**:
  - `tests/workChecklists.test.ts` – Added end-to-end V2.3.2 verification coverage (location exception gate, multi-photo checklist & verification upload, bulk reuse, reference-aware partial removal, 10-photo capacity limit, duplicate rejection, UO multi-photo inspection, and rework carry-forward vs photo-quality restrictions).

### CityCare Web (`../CityCare`) — Backend Parity Only
- `convex/lib/checklistConfig.js`
- `convex/fieldOfficers.js`
- `convex/workChecklists.js`
- `convex/unitOfficers.js`
- `tests/workChecklists.test.js`

*(No Field Officer or Unit Officer web UI interfaces were created or modified.)*

## 3. Enforcement, Storage & Rework Guarantees

- **Check-in & Work-Cycle Enforcement Preserved**: All upload authorization, attachment, and batch existing-evidence selection calls enforce the 500-metre GPS check-in or UO-approved location exception and active cycle rules in Convex.
- **Reference-Aware Storage Cleanup**: Removing an attached verification photo removes its `issueEvidence` / draft reference and only calls `ctx.storage.delete(storageId)` when no active `checklistEvidence`, remaining `issueEvidence`, `verificationDraft`, or submitted `beforePhotos`/`afterPhotos` record still references that `storageId`.
- **Contradictory & Rework Guards**: The same photograph cannot satisfy both Before Work and After Work on an issue, duplicates are rejected across draft and final submission, and prior After Work photographs cannot be reused to satisfy rework After evidence when rework was requested for photo quality (`reasons: ['photo']`).

## 4. Known Architecture / Security Limitation (Unchanged by Scope)

- As documented in V2.0–V2.3.1, Convex queries and mutations continue to use client-supplied `userId` parameters validated against role profile tables (`fieldOfficers`, `unitOfficers`) rather than verified Convex server-side auth tokens (`ctx.auth.getUserIdentity()`). Authentication migration was explicitly out of scope for V2.3.2 and remains required before production deployment.

## 5. Verification Status

### Automated Checks Executed
- `CityCareMobile`: `./node_modules/.bin/tsc --noEmit` — passed (exit code `0`).
- `CityCareMobile`: `./node_modules/.bin/eslint` on all modified/created UI & lib files — `0` errors (`2` pre-existing `@typescript-eslint/array-type` warnings in `lib/checklistConfig.ts:143` and `components/UnitOfficer/WorkChecklistReviewCard.tsx:53`).
- `CityCareMobile`: Node test runner (`tests/workChecklists.test.ts`, `tests/siteVisitAnalytics.test.ts` bundled via `esbuild`) — `12/12` tests passed.
- `CityCareMobile`: `npx expo export --platform ios` and `npx expo export --platform android` — both succeeded (`exit code 0`).
- `CityCare`: `npm --prefix ../CityCare test` — `8/8` test suites passed (`35/35` tests).
- `CityCare`: `npm --prefix ../CityCare run build` — Next.js production build succeeded (`exit code 0`).

### Manual Device Testing Still Required
- End-to-end physical iOS & Android Expo client verification of:
  - Camera consecutive capture (`Retake`, `Capture Another`, `Remove`, `Done`) and hardware permission flows.
  - Native OS multi-image gallery picker selection and batch compression performance under low-connectivity conditions.
  - Visual layout and touch ergonomics across light and dark modes for the 2-column evidence picker grid, thumbnail carousels, and upload progress indicators.
