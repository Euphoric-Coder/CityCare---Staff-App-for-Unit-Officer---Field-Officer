# CityCare V2.5.1 — Resource Management Completion, Partial Fulfilment, Shortage Escalation & Web Administration

**Version**: V2.5.1  
**Repositories**: `CityCareMobile` (React Native / Expo / TypeScript) & `../CityCare` (Next.js 15 / Tailwind CSS / shadcn/ui) sharing synchronized Convex backend modules (`convex/`).

---

## 1. Initial V2.5 Audit Summary

| Area | Pre-V2.5.1 Classification | V2.5.1 Resolution |
|---|---|---|
| Core inventory ledger (`reserve` → `issue` → `consume` / `return`) | Fully implemented | Preserved and extended |
| Apply Partial Quantity (draft vs confirmation + presets + 8 metrics) | Partially implemented | Completed in [UnitOfficerResourceCentreScreen.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/screens/UnitOfficer/UnitOfficerResourceCentreScreen.tsx) & `reviewResourceRequest` |
| Cumulative partial approval & `partially_issued` status continuity | Functionally incorrect (`deriveRequestStatusFromItems` could prematurely resolve `issued`) | Fixed in [lib/resourceConfig.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/lib/resourceConfig.ts) & [convex/resources.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/convex/resources.ts); added `approve_remaining` & `approvalRounds` |
| Line-item quantity accounting consistency | Duplicated across components | Centralized via `computeLineItemQuantities` & `validatePositiveUnitQuantity` in [lib/resourceConfig.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/lib/resourceConfig.ts) |
| Custom/unlinked item reservation loophole | Functionally incorrect (allowed unlinked custom reservations directly) | Enforced `sourceType` (`custom_awaiting_sourcing` blocked until `confirmResourceItemSourcing`) |
| Double-reserve / double-issue / stale version UX errors | Raw `ConvexError` surfaced on no-op actions | Returns structured responses (`ALL_RESERVED`, `NOTHING_READY_TO_ISSUE`, `STALE_REQUEST`) while preserving strict validation/auth `ConvexError`s |
| Shortage Escalation end-to-end lifecycle & City Admin Centre | Partially implemented (single-status resolve & missing centre UI) | Added full lifecycle, multi-item escalation, duplicate prevention, comments, alternative proposal/response, external sourcing & Web Escalation Centre |
| Web City Admin archive flow | Used browser `window.prompt` | Replaced with accessible in-app Archive / Restore confirmation modal in [CityAdminResourceManagement.jsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCare/components/city-admin/resources/CityAdminResourceManagement.jsx) |
| Web System Admin partial & escalation analytics | Partially implemented | Added `partialApprovalRate`, `avgShortageResolutionMinutes`, `criticalShortagesCount`, `outstandingReturnsCount`, and `externalAllocationsCount` in [ResourceAnalyticsSection.jsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCare/components/analytics/ResourceAnalyticsSection.jsx) |
| Smart Work Planner partial availability & escalation restock drift | Partially implemented | Updated `evaluateIssueResourceReadiness` & [convex/workPlans.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/convex/workPlans.ts) (`driftReasons` / `needsRecalculation`) |

---

## 2. Schema, Configuration & Backend Architecture

### Shared Configuration ([lib/resourceConfig.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/lib/resourceConfig.ts), synced to [../CityCare/convex/lib/resourceConfig.js](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCare/convex/lib/resourceConfig.js))
- **Authoritative Quantity Helper (`computeLineItemQuantities`)**: Single source of truth computing `requestedQuantity`, `approvedQuantity`, `remainingUnapprovedQuantity`, `reservedQuantity` (always current outstanding unissued reservations), `unreservedApprovedQuantity`, `reservedReadyToIssueQuantity`, `unissuedApprovedQuantity`, `pendingReceiptQuantity`, `returnableInPossessionQuantity`, `outstandingUnreconciledIssuedQuantity`, `outstandingFulfilmentQuantity`, `sourceType`, `isSupplyConfirmed`, and `confirmedExternalQuantity`.
- **Unit Validation (`validatePositiveUnitQuantity`)**: Enforces positive, finite, whole-number quantities up to `RESOURCE_POLICY.MAX_QUANTITY`.
- **Lifecycle Status Fix (`deriveRequestStatusFromItems`)**: Preserves `partially_issued` whenever `totalIssued > 0` and `(totalIssued < totalApproved || anyAwaitingAvail || anyPending)`. Once prior batches are already received (`totalReceived > 0`) and subsequent batches are issued to complete `totalApproved`, moves cleanly through `in_use` → `received` (on cumulative acknowledgement) → `completed` (on full reconciliation).
- **Source & Escalation Enums**:
  - `RESOURCE_SOURCE_TYPE_VALUES`: `catalogue_linked`, `alternative_linked`, `externally_sourced`, `custom_awaiting_sourcing`.
  - `EXTERNAL_SOURCING_STATUS_VALUES`: `not_required`, `pending_sourcing`, `confirmed`, `rejected`.
  - `SHORTAGE_ESCALATION_STATUS_VALUES`: `draft`, `escalated_to_city_admin`, `under_review`, `replenishment_pending`, `alternative_proposed`, `partially_addressed`, `resolved`, `rejected`, `cancelled` (plus normalization aliases `normalizeShortageEscalationStatus`, `canTransitionShortageEscalationStatus`, `isActiveShortageEscalationStatus`).
  - `PARTIAL_APPROVAL_REASONS`: Standard Unit Officer preset explanations alongside custom notes.
- **Planner & Readiness Integration**: Extended `RESOURCE_READINESS_VALUES` with `shortage_escalated`, `awaiting_external_resources`, and `resources_available_again`. `evaluateIssueResourceReadiness` ensures partial availability permits initial inspection/partial field execution rather than unconditionally blocking tasks.

### Convex Schema Additions ([convex/schema.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/convex/schema.ts), synced to [../CityCare/convex/schema.js](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCare/convex/schema.js))
- `notifications`: Added `resourceEscalationId: v.optional(v.id('resourceShortageEscalations'))`.
- `resourceRequests`: Added `version`, `hasPendingPartialDraft`, and per-item fields `sourceType`, `externalSourcingStatus`, `confirmedExternalQuantity`, `externalVendorOrSource`, `externalSourcingNotes`, `sourcingConfirmedByUserId`, `sourcingConfirmedByName`, `sourcingConfirmedAt`, `originalRequestedResourceName`, `alternativeProposalStatus`, and `approvalRounds`.
- `resourceShortageEscalations`: Added `primaryIssueId` with `.index('by_primary_issue', ['primaryIssueId'])`, `addressedQuantity`, multi-item `items[]`, expanded `status` & `resolutionType`, `slaDeadline`, `requiredByDate`, `operationalImpact`, `replenishmentReference`, `alternativeResourceName`, `alternativeProposedByUserId`, `alternativeProposedAt`, `alternativeAcceptedByUo`, `alternativeRespondedAt`, `externalSourceDetails`, `externalConfirmedQuantity`, `comments`, and `reviewHistory`.

### Convex Backend Enhancements ([convex/resources.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/convex/resources.ts), synced to [../CityCare/convex/resources.js](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCare/convex/resources.js))
- `reviewResourceRequest`: Supports `partial_approve` and cumulative `approve_remaining` with `approvalRounds` audit history, `expectedVersion` optimistic concurrency (`STALE_REQUEST` structured no-op response), and downward guard preventing approval reduction below already-committed stock.
- `confirmResourceItemSourcing`: Confirms external vendor hire/supply or links custom items to catalogue/alternative inventory before reservation is permitted.
- `reserveResources` & `issueResources`: Enforce `isLineItemSupplyConfirmed` (blocking `custom_awaiting_sourcing` items), preserve atomic balance checks, support `expectedVersion`, and return structured no-op feedback (`ALL_RESERVED`, `NOTHING_READY_TO_ISSUE`) on redundant taps instead of raw uncaught errors.
- `escalateResourceShortage`, `updateShortageEscalation`, `respondToEscalationAlternative`, `resolveResourceShortageEscalation`, `getCityShortageEscalations`: Full multi-item escalation workflow with duplicate active escalation blocking, city-scoped isolation, acknowledgement (`under_review` — distinct from `resolved`), partial/full replenishment, stock transfer, alternative proposal + UO accept/decline preserving `originalRequestedResourceName`, external sourcing without warehouse stock mutation, comment threads, and real-time notifications.
- `recordStockAdjustment`: Supports `replenishmentReference` and optional `associatedEscalationId`, notifies waiting Unit Officers when stock is added without auto-reserving or auto-issuing, and transitions linked escalations (`partially_addressed` or `resolved` depending on quantity vs shortfall).
- `getResourceAnalytics`: Computes `partialApprovalRate`, `avgShortageResolutionMinutes`, `criticalShortagesCount`, `outstandingReturnsCount`, `externalAllocationsCount`, and `externalItemsSummary`.
- **Smart Work Planner Drift Sync** ([convex/workPlans.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/convex/workPlans.ts), synced to [../CityCare/convex/workPlans.js](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCare/convex/workPlans.js)): Flags `driftReasons` and `needsRecalculation` when a previously blocked issue recovers resource readiness (`resources_available_again`, `resources_ready`, or `partially_available`).

---

## 3. Mobile & Web Interface Updates

- **Mobile (`CityCareMobile`)** — strictly Field Officer & Unit Officer:
  - [ResourceUiPrimitives.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/components/shared/ResourceUiPrimitives.tsx): 7-step `ResourceLifecycleStepper` (`Received`, `Review`, `Reserved`, `Issued`, `Acked`, `Usage/Ret`, `Done`), `getEscalationStatusTone`, and `ResourceFulfilmentProgressBar`.
  - [UnitOfficerResourceCentreScreen.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/screens/UnitOfficer/UnitOfficerResourceCentreScreen.tsx): In-app `actionBanner` for no-op/stale/success feedback, **Apply Partial Quantity** draft modal (8-metric summary, stepper + manual input, Apply Max Available shortcut, preset/custom reasons), `Approve Remaining`, `Confirm External Sourcing` modal, multi-item `Escalate Shortage` modal, and live escalation viewer with comments and `Accept / Decline Alternative` controls.
  - [IssueResourcesSection.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/components/FieldOfficer/IssueResourcesSection.tsx), [FieldResourceCentreScreen.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/screens/FieldOfficer/FieldResourceCentreScreen.tsx), [IssueResourceSummarySection.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/components/UnitOfficer/IssueResourceSummarySection.tsx): Full quantity breakdown (`Requested`, `Approved`, `Reserved`, `Issued`, `Received`, `Outstanding`, `Consumed/Returned`), progress bar, source-type indicator, partial notes, and live escalation status tracker viewable without GPS check-in.
- **Web (`../CityCare`)** — strictly City Admin & System Admin:
  - [CityAdminResourceManagement.jsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCare/components/city-admin/resources/CityAdminResourceManagement.jsx): In-app Archive/Restore confirmation modal, damaged/consumed metrics, replenishment escalation linking & PO reference input, and dedicated **Shortage Escalation Centre** sub-tab with KPI strip, 5 filters + search, detail drawer, comment thread, and resolution actions.
  - [ResourceAnalyticsSection.jsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCare/components/analytics/ResourceAnalyticsSection.jsx): Added partial approval rate, shortage escalation metrics & resolution duration, critical shortage indicator, outstanding returns, and external allocations KPI card & table.

---

## 4. Security & Authentication Limitation Note

As carried forward from V2.0–V2.5, both `CityCareMobile` and `../CityCare` still pass client-supplied `userId` / `requesterUserId` RPC arguments over `ConvexProvider` without production OIDC/JWT session enforcement (`ctx.auth` is verified only when an identity token is present). This release is for development and controlled testing; full authentication migration must precede production deployment.

---

## 5. Verification Results (Latest Post-Edit Runs)

| Check | Command | Scope & Outcome |
|---|---|---|
| Mobile TypeScript check | `npx tsc --noEmit` | Exited `0` (0 errors across `CityCareMobile`) |
| Mobile ESLint | `npx eslint lib/resourceConfig.ts convex/schema.ts convex/resources.ts convex/workPlans.ts components/shared/ResourceUiPrimitives.tsx screens/UnitOfficer/UnitOfficerResourceCentreScreen.tsx screens/FieldOfficer/FieldResourceCentreScreen.tsx components/FieldOfficer/IssueResourcesSection.tsx components/UnitOfficer/IssueResourceSummarySection.tsx tests/resources.test.ts` | Exited `0` (0 errors, 0 warnings) |
| Mobile Unit & E2E Tests (mocked Convex DB) | `npx esbuild tests/*.test.ts --bundle --platform=node --format=cjs --outdir=/tmp/cc_tests && node --test /tmp/cc_tests/*.test.js` | **37/37 tests passed** across 5 suites (`resources.test.ts`, `workChecklists.test.ts`, `workPlans.test.ts`, `siteVisitAnalytics.test.ts`, `sectionNavigation.test.ts`), covering Section 19 19-step partial fulfilment + escalation + replenishment + consume/return reconciliation, custom sourcing blocks, duplicate escalation prevention, alternative propose/accept/decline, cross-city isolation, stale version conflict, and planner drift detection |
| Mobile iOS & Android Expo Bundle Export | `EXPO_NO_TELEMETRY=1 HOME=/tmp/cc_expo_home npx expo export --platform ios --platform android --output-dir /tmp/cc_expo_dist && rm -rf /tmp/cc_expo_dist` | Exited `0` (`Android` 3256 modules / 7.8MB `.hbc`, `iOS` 3254 modules / 7.8MB `.hbc`) |
| Synced Convex JS Syntax Check | `node --check ../CityCare/convex/lib/resourceConfig.js && node --check ../CityCare/convex/schema.js && node --check ../CityCare/convex/resources.js && node --check ../CityCare/convex/workPlans.js` | Exited `0` |
| Web Jest Suite (mocked Convex DB) | `npm --prefix ../CityCare test -- --watchman=false` | **10/10 suites, 44/44 tests passed** (`tests/resources.test.js` includes V2.5.1 parity & Section 19 escalation/replenishment flow) |
| Web Production Build & Lint/Types | `npm --prefix ../CityCare run build` | Exited `0` (`Compiled successfully`, `Linting and checking validity of types`, 24/24 static pages generated) |

*(Note: All backend functional & E2E tests ran against in-memory mocked Convex DB handlers without mutating live deployment data.)*

---

## 6. Compact Git Commit Messages

**CityCareMobile**:
```text
feat(resources): complete V2.5.1 partial fulfilment, shortage escalation & custom sourcing workflows
```

**CityCare (Web)**:
```text
feat(resources): add V2.5.1 Shortage Escalation Centre, partial/external analytics & Convex sync
```
