# CityCare V2.3 – AI-Assisted Work Checklists & Resolution Quality Assurance Checkpoint

> Guiding Principle: **AI recommends, Unit Officer approves, Field Officer executes, and Convex enforces.**

## Phase Tracker
- [x] **Phase 1: Repository, Schema, AI & Lifecycle Audit**
  - Audited `CityCareMobile` and `../CityCare` sharing `dev:quiet-seahorse-422`.
  - Audited `convex/issueReview.ts` (`@google/genai`, `GEMINI_API_KEY`, `GEMINI_REVIEW_MODEL || 'gemini-3.5-flash-lite'`).
  - Confirmed `issues.verificationChecklist` remains untouched for Unit Officer initial triage.
- [x] **Phase 2: Checklist Policy, Config, Validation & Schema** (`lib/checklistConfig.ts`, `convex/schema.ts`, `convex/checklistTemplates.ts`, `convex/workChecklists.ts`)
  - Added `checklistTemplates` and `issueChecklists` tables with minimal justified indexes plus optional additive fields on `issues`.
  - Built 8-category system baseline templates, PII/prompt-injection sanitization, fingerprint caching, and centralized `evaluateChecklistCompliance`.
- [x] **Phase 3: Gemini AI Recommendation & Advisory Review** (`convex/workChecklistAi.ts`, `convex/issueReview.ts`)
  - Implemented `generateIssueChecklistWithGemini` and non-blocking `assessSubmittedChecklistWithGemini`, with schema validation and automatic baseline template fallback.
- [x] **Phase 4: Unit Officer Mobile Work Checklist Workflow** (`components/UnitOfficer/WorkChecklistReviewCard.tsx`, `screens/UnitOfficer/IssueDetailScreen.tsx`, `components/UnitOfficer/UOVerificationPanel.tsx`)
- [x] **Phase 5: Field Officer Mobile Work Execution & Evidence Linking** (`components/FieldOfficer/WorkChecklistExecutionCard.tsx`, `screens/FieldOfficer/FieldIssueDetailScreen.tsx`, `components/FieldOfficer/WorkExecutionFlow.tsx`)
- [x] **Phase 6: Convex Backend Enforcement & Deadlock Prevention** (`fieldVisits.ts`, `fieldOfficers.ts`, `unitOfficers.ts`)
  - Enforced UO checklist approval before assignment (`WORK_CHECKLIST_APPROVAL_REQUIRED`), note-only `pre_work` `startWorkGate` before `startWork` (zero photo deadlock), flexible partial/incomplete site check-out, mandatory completion + linked evidence before `work_completed` check-out and final submission.
- [x] **Phase 7: Rework, Reassignment, Withdrawal, Reopen & Rollout Compatibility** (`unitOfficers.ts`, `issues.ts`, `cityAdmin.ts`, `admin.ts`, `escalation.ts`)
  - Automatic rework draft carry-forward on Cycle N+1, safe clone on FO reassignment, supersession on withdraw/reopen/reject/reclassify, and legacy carry-forward without stranding active pre-V2.3 issues.
- [x] **Phase 8: CityCare Web Checklist Templates & Compliance Administration** (`../CityCare/components/analytics/ChecklistTemplatesManager.jsx`, `CityAdminDashboard.jsx`, `AdminDashboard.jsx`)
- [x] **Phase 9: Checklist & QA Analytics (Backend + Mobile + Web)** (`siteVisitAnalytics.ts/.js`, `FieldOperationsAnalyticsCard.tsx`, `FieldOperationsAnalyticsSection.tsx`, `SiteVisitAnalyticsDashboard.jsx`)
- [x] **Phase 10: Cross-Repo Convex Backend Synchronization** (`../CityCare/convex/` & `../CityCare/lib/checklistConfig.js`)
- [x] **Phase 11: Automated Test Suite** (`CityCareMobile/tests/workChecklists.test.ts`, `../CityCare/tests/workChecklists.test.js`)
- [x] **Phase 12: End-to-End Verification, Builds & Type/Lint Checks**

## Architecture & Known Limitations
- **Deadlock Prevention Rule**: Any `pre_work` item flagged with `startWorkGate: true` is normalized to `'note'` or `'none'` evidence (never pre-start photo upload, because `authorizeResolutionUpload` requires issue status `'in_progress'`). Incomplete-work site check-out (`partial_work_completed`, `awaiting_materials`, etc.) always succeeds regardless of unfinished checklist items.
- **Known Auth Limitation**: Preserves existing Convex pattern where mobile RPC mutations accept client-supplied `userId` without OIDC JWT verification.
