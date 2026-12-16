# CityCare V2.4.1 – Smart Work Planner Stabilization, Functional Corrections & UI Modernization

**Status**: Implemented & Verified in Codebase (Development Testing Build — Not Deployed to Production)  
**Repositories**: `CityCareMobile` (Mobile Frontend, Canonical Convex Schema, Backend Functions & Planning Utilities) and `../CityCare` (Synchronized Convex JS Backend & Web Jest Regression Suite)

---

## 1. Root Causes Identified & Resolved

1. **No-Op Reordering Creating Fake Plan Revisions & Deviations**:
   - In `convex/workPlans.ts` (`updatePlannedTaskOrder`), boundary conditions (`stopIndex <= minMovableIdx` or `stopIndex >= activeStops.length - 1`) skipped array splicing yet still incremented `planRevision`, appended `manualAdjustments`, patched `fieldOfficerWorkPlans`, and inserted `WORK_PLAN_MANUALLY_ADJUSTED` audit logs.
   - `updatePlannedTaskOrder` also did not enforce Tier-1 urgent protection during `move_up`, did not persist `manualSequenceLocked` across same-mode refreshes (`persistDailyPlanForOfficer`), and `restore_recommended` cleared prior adjustment history instead of preserving the timeline.
2. **Duplicate Active Site Visit Cards**:
   - `getFieldOfficerDailyPlan` set `recommendedNextTask = remainingTasks[0]`, causing an active checked-in issue to appear simultaneously under both *Recommended Next Task* and *Currently In Progress*.
3. **Compressed Action Row & Clipped Segmented Controls**:
   - `SmartWorkPlannerScreen.tsx` rendered seven action buttons inside one horizontal row and placed `Reset Sequence` beside `Sequence` / `Route Map`, causing button overflow and clipping on standard phone viewports.
4. **Inconsistent Labels, Technical GPS Errors & Raw Metadata**:
   - `lib/taskPriorityConfig.ts` exposed `shortLabel: 'Priority'` and `'Compact Route'` instead of `'Priority First'` and `'Distance Efficient'`.
   - Raw categories (`'electricity'`), raw duration strings, cryptic photo counts, raw GPS state strings, and raw revision strings leaked directly into officer cards.
5. **Unit Officer Multi-Day Visit Visibility & Verification Discrepancy**:
   - `getUnitOfficerFieldPlans` queried `fieldVisits` solely by `by_officer_check_in_time >= startOfDayMs`, omitting ongoing `active` visits checked in on an earlier day (`startedPriorDay`) and omitting effective verification badges derived from `resolveEffectiveVisitVerification`.
6. **Unit Officer Activity Timeline & Guidance UX Gaps**:
   - Raw action identifiers (`move_up`, `move_down`) and `.slice(-5)` slicing caused history count mismatches and poor readability; the header displayed redundant back and close controls; the guidance composer lacked keyboard avoidance and removable issue context chips.

---

## 2. Backend & Schema Stabilization (`convex/schema.ts`, `convex/workPlans.ts`)

- **`convex/schema.ts`**: Added optional, backward-compatible fields to `fieldOfficerWorkPlans`:
  - `orderedTasks[]`: `recommendedSequenceOrder`, `manualSequenceLocked`.
  - `manualAdjustments[]`: `issueCode`, `issueTitle`, `previousPosition`, `newPosition`, `previousDurationMinutes`, `newDurationMinutes`, `officerName`.
- **`convex/workPlans.ts`**:
  - Extracted shared `recomputeActiveStopMetrics` helper so manual reorder/pin/duration operations consistently recalculate stop travel distances, ETA minutes, and shift capacity without duplicating logic.
  - Updated `buildOrderedPlanPayload` and `persistDailyPlanForOfficer` to stamp `recommendedSequenceOrder`, preserve `manualSequenceLocked` order during same-mode refreshes (`keepManualSequence`), clear manual locks on mode changes or `restore_recommended`, and preserve historical `manualAdjustments`.
  - Updated `getFieldOfficerDailyPlan` to return separate `activeVisitTask`, `recommendedUpcomingTask`, `hasManualDeviation`, and newest-first `manualAdjustments` (reverse-sorted to maintain chronological order on sub-millisecond operations).
  - Updated `updatePlannedTaskOrder` and `deferPlannedTask` with strict pre-write no-op validation returning non-error structured responses (`{ updated: false, changed: false, reasonCode, message }`) for `ALREADY_AT_TOP`, `ALREADY_AT_BOTTOM`, `ACTIVE_VISIT_LOCKED`, `URGENT_ISSUE_PROTECTED`, `UNCHANGED_DURATION`, and `ALREADY_RECOMMENDED` — ensuring zero spurious revision increments, adjustment entries, or audit logs.
  - Updated `getUnitOfficerFieldPlans` to combine `by_officer_status('active')` with recent `by_officer` visits (`take(100)`), distinguishing `activeVisitsCount` and `checkedInTodayCount` (`recordedVisitsTodayCount`) while flagging `startedPriorDay`, attaching `resolveEffectiveVisitVerification` / `getVisitLocationVerificationBadgeLabel` metadata (`effectiveVerificationLabel`, `hasPendingReview`, `isExceptionApproved`), and returning enriched newest-first `manualAdjustments`.

---

## 3. Shared Planning Config & Utilities (`lib/taskPriorityConfig.ts`, `lib/taskPlanningUtils.ts`)

- **`lib/taskPriorityConfig.ts`**: Standardized `PLANNING_MODES.priority_first.shortLabel` to `'Priority First'` and `PLANNING_MODES.distance_efficient.shortLabel` to `'Distance Efficient'`.
- **`lib/taskPlanningUtils.ts`**: Added centralized helpers:
  - `formatCategoryLabel`
  - `formatDurationBreakdownLabel`
  - `formatChecklistProgressSummary`
  - `getPlanActionDisplayMeta` (`PLAN_ACTION_META_MAP`)
  - `formatActivityTimestamp`
  - `getGpsStatusPresentation`
  - `hasMeaningfulPlanDeviation`

---

## 4. Field Officer Mobile UI Modernization (`SmartWorkPlannerScreen.tsx`, `SmartWorkPlannerCard.tsx`, `WorkPlanMapView.tsx`)

- **`screens/FieldOfficer/SmartWorkPlannerScreen.tsx`**:
  - Enforced the deduplicated task hierarchy separating `Active Site Visit` (with prominent `Continue Work` CTA), `Recommended Upcoming Task`, remaining upcoming stops, deferred, blocked, pending verification, and officially resolved tasks.
  - Replaced the overcrowded 7-button row with two clear primary actions (`View Issue`, `Navigate`) plus an animated **Manage Task** bottom sheet (`Move Up`, `Move Down`, `Pin/Unpin Task`, `Adjust Estimated Duration`, `Defer Task`) showing explicit disabled reasons instead of failing silently.
  - Added a non-blocking animated toast feedback banner, `isMutating` concurrency lock against rapid double-taps, 15-second debounced road-route enrichment (`ROUTE_ENRICH_DEBOUNCE_MS`), user-friendly GPS banners with Retry / Enable / Open Settings actions, visual checklist progress bars, readable durations/categories, Plan Details modal (`Revision`, `Timezone`), responsive full-width `Sequence | Route Map` toggle, and a confirmation-protected **Restore Recommended Sequence** action.
- **`components/FieldOfficer/SmartWorkPlannerCard.tsx`**:
  - Updated mode badge labels (`modeInfo.label`), honest `'—'` / `'Unavailable'` missing-distance fallbacks, and explicit `ACTIVE SITE VISIT` vs `RECOMMENDED NEXT` labels.
- **`components/FieldOfficer/WorkPlanMapView.tsx`**:
  - Sorted mappable stops strictly by `sequenceOrder` so numbered markers and route polylines reflect manual sequence changes, and replaced internal mode tokens with readable labels (`straight-line`, `road estimate`, `coordinates`).

---

## 5. Unit Officer Mobile Supervision Improvements (`UnitOfficerPlanningModal.tsx`, `UnitOfficerPlanningSummaryCard.tsx`)

- **`components/UnitOfficer/UnitOfficerPlanningModal.tsx`**:
  - Consolidated header navigation to a single context-appropriate control (Back in detail view, Close on root list) plus collapsible Plan Details (`Revision`, `Timezone`).
  - Surfaced both active ongoing multi-day site visits and same-day check-ins with verification badges (`Check-In Exception Approved`, `GPS Verified`, etc.) via `resolveEffectiveVisitVerification`.
  - Replaced raw adjustment strings with human-readable titles/positions (`getPlanActionDisplayMeta`), filter pills (`All`, `Reordering`, `Pinning`, `Duration`, `Deferrals`), accurate adjustment count, and `View All` expansion (`slice(0, 5)` default).
  - Wrapped guidance composer in `KeyboardAvoidingView` with a removable selected-issue chip and duplicate-submission guard.
- **`components/UnitOfficer/UnitOfficerPlanningSummaryCard.tsx`**: Verified summary KPI counts (`Planned Done`, `Crit / SLA Risk`, `Overloaded`) remain consistent without clipping.

---

## 6. CityCare Web Synchronization (`../CityCare`)

- Transpiled shared TypeScript utilities (`lib/location.ts`, `lib/taskPriorityConfig.ts`, `lib/workDurationEstimator.ts`, `lib/taskPriorityEngine.ts`, `lib/routeOptimization.ts`, `lib/taskPlanningUtils.ts`) and modified Convex modules (`convex/schema.ts`, `convex/workPlans.ts`) into `../CityCare/convex/`.
- Preserved `../CityCare/convex/lib/siteVisitConfig.js` from `HEAD` so existing `../CityCare/convex/fieldVisits.js` exports (`calculateStraightLineDistanceMeters`, `formatDistance`, `isValidCoordinates`, `parseCoordinates`) remain intact.
- Verified `../CityCare/components/analytics/SiteVisitAnalyticsDashboard.jsx` V2.4 efficiency panel labels and layout remain consistent; no web Field Officer or Unit Officer interfaces were added.

---

## 7. Security & Authentication Limitation Notice

- As required across V2.0–V2.4.1, **no authentication migration was undertaken**.
- **Documented Limitation**: Convex mutations and queries continue to accept client-supplied `userId` parameters validated through database role/approval/assignment helpers (`resolveApprovedFieldOfficer`, `resolveApprovedUnitOfficer`) rather than deriving verified identity from server-validated cryptographic session claims (`ctx.auth.getUserIdentity()`). This known architectural limitation remains unresolved and requires future authentication hardening before unrestricted production rollout.

---

## 8. Preserved V2.1–V2.4 Functional Invariants

- 500-metre GPS check-in/check-out radius, `SITE_VISIT_POLICY` work/evidence/checkout enforcement flags, purpose/outcome rules, work cycle scoping, separate arrival/departure exception review via `resolveEffectiveVisitVerification`, V2.2 analytics, V2.3/V2.3.1/V2.3.2 AI-assisted work checklists & multi-photo evidence, and V2.3.3/V2.3.4 Quick Navigation remain untouched and verified.

---

## 9. Post-Final-Edit Automated Verification Results

All checks below ran cleanly **after the final code edit**:

1. **TypeScript & ESLint (`CityCareMobile`)**:
   - `./node_modules/.bin/tsc --noEmit` -> **Exit 0**.
   - `./node_modules/.bin/eslint lib/taskPriorityConfig.ts lib/taskPlanningUtils.ts components/FieldOfficer/SmartWorkPlannerCard.tsx components/FieldOfficer/WorkPlanMapView.tsx screens/FieldOfficer/SmartWorkPlannerScreen.tsx components/UnitOfficer/UnitOfficerPlanningModal.tsx convex/schema.ts convex/workPlans.ts tests/workPlans.test.ts` -> **Exit 0 (0 errors, 0 warnings)**.
2. **Mobile Node Unit & Backend Tests (`CityCareMobile/tests/`)**:
   - `sectionNavigation.test.ts`: **4 passed, 0 failed**.
   - `siteVisitAnalytics.test.ts`: **5 passed, 0 failed**.
   - `workChecklists.test.ts`: **8 passed, 0 failed**.
   - `workPlans.test.ts`: **11 passed, 0 failed** (includes new Tests 9, 10, 11 covering no-op guards, Tier-1 urgent protection, sequence lock persistence across refresh, sequence restoration retaining history, distinct `activeVisitTask` vs `recommendedUpcomingTask`, prior-day active visits + `Check-In Exception Approved` resolution in `getUnitOfficerFieldPlans`, and V2.4.1 label/GPS formatters).
3. **Expo Bundle Exports (`CityCareMobile`)**:
   - `npx expo export --platform ios` -> **Exit 0** (`3246 modules`, Hermes bundle built cleanly).
   - `npx expo export --platform android` -> **Exit 0** (`3250 modules`, Hermes bundle built cleanly).
4. **CityCare Web Tests & Production Build (`../CityCare`)**:
   - `npm --prefix ../CityCare test` (Jest) -> **9/9 suites, 41/41 tests passed** (includes V2.4.1 assertions in `tests/workPlans.test.js`).
   - `npm --prefix ../CityCare run build` (`next build`) -> **Exit 0** (compiled cleanly, linted, typechecked, `24/24` static pages generated).

---

## 10. Pending Physical-Device & Live Environment Verification

The following items were **not** executed in this offline/test pass and require manual/live validation:
- Interactive touch testing on physical iOS and Android devices (React Native Animated toast transitions, bottom-sheet gestures, haptic feedback, and narrow-screen wrapping across dark/light themes).
- Live Convex backend deployment (`npx convex dev` / `npx convex deploy`) and real-time subscription updates across two concurrent FO/UO client sessions.
- Live device GPS permission denial/enable flows (`expo-location`) and live Google Maps / Google Routes API key calls (`enrichWorkPlanWithGoogleRoutes`).

---

## 11. Summary of Modified & Added Files

### `CityCareMobile`
- `convex/schema.ts`
- `convex/workPlans.ts`
- `lib/taskPriorityConfig.ts`
- `lib/taskPlanningUtils.ts`
- `components/FieldOfficer/SmartWorkPlannerCard.tsx`
- `components/FieldOfficer/WorkPlanMapView.tsx`
- `screens/FieldOfficer/SmartWorkPlannerScreen.tsx`
- `components/UnitOfficer/UnitOfficerPlanningModal.tsx`
- `tests/workPlans.test.ts`
- `docs/V2_4_1_SMART_WORK_PLANNER_STABILIZATION.md`

### `../CityCare`
- `convex/schema.js`
- `convex/workPlans.js`
- `convex/lib/location.js`
- `convex/lib/taskPriorityConfig.js`
- `convex/lib/workDurationEstimator.js`
- `convex/lib/taskPriorityEngine.js`
- `convex/lib/routeOptimization.js`
- `convex/lib/taskPlanningUtils.js`
- `tests/workPlans.test.js`
