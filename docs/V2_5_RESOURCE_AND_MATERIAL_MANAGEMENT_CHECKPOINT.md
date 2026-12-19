# CityCare V2.5 — Smart Resource, Inventory, Equipment & Manpower Management Checkpoint

**Version**: V2.5  
**Repositories Covered**: `CityCareMobile` (React Native / Expo SDK 54 / TypeScript) & `../CityCare` (Next.js 15 / Tailwind CSS / shadcn/ui) sharing the synchronized Convex backend.

---

## 1. Architecture Overview & Role Boundaries

CityCare V2.5 implements a full-lifecycle municipal resource, material inventory, reusable equipment, vehicle, and manpower management system integrated with V2.1–V2.4.1 workflows:

- **Field Officer & Unit Officer**: Strictly mobile-only (`CityCareMobile`). No Field Officer or Unit Officer web interfaces were created or modified.
- **City Admin (`city_admin`)**: Web-based city-scoped catalogue, stock, request, shortage escalation, and immutable transaction ledger management (`../CityCare/components/city-admin/resources/CityAdminResourceManagement.jsx`). Cross-city reads/writes are blocked on the backend.
- **System Admin (`admin`)**: Web-based cross-city operational resource analytics oversight (`../CityCare/components/analytics/ResourceAnalyticsSection.jsx`, integrated into `AdminDashboard.jsx` and `SiteVisitAnalyticsDashboard.jsx`), with methodology disclosures and zero cross-unit quantity conflation.

---

## 2. Database Schema & Shared Configuration

### Shared Configuration ([lib/resourceConfig.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/lib/resourceConfig.ts), synced to `../CityCare/convex/lib/resourceConfig.js`)
- **Resource Types (`RESOURCE_TYPE_VALUES`)**:
  - `consumable_material` (e.g., LED streetlights, cables, cement, asphalt, pipes)
  - `reusable_equipment` (e.g., ladders, testing kits, PPE sets, asset ID tracking)
  - `manpower` (e.g., electricians, plumbers, road & sanitation workers — never treated as consumable stock)
  - `vehicle` (e.g., tippers, drain cleaning trucks, transport vehicles)
- **Measurement Units (`RESOURCE_UNIT_VALUES`)**: `pieces`, `kilograms`, `litres`, `metres`, `sets`, `bags`, `workers`, `vehicles`, `hours`.
- **Availability Statuses (`computeInventoryAvailabilityStatus`)**: Derived server-side from balances and condition (`available`, `low_stock`, `allocated`, `out_of_stock`, `under_maintenance` / `maintenance`, `unavailable`, `archived`).
- **Request State Machine (`ALLOWED_REQUEST_STATUS_TRANSITIONS`, `deriveRequestStatusFromItems`)**: `draft` → `pending_approval` → `partially_approved` / `approved` / `awaiting_availability` / `rejected` → `partially_issued` / `issued` → `received` → `in_use` → `completed` / `cancelled`.

### Additive Convex Schema Tables ([convex/schema.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/convex/schema.ts), synced to `../CityCare/convex/schema.js`)
1. `resourceCatalogue` — normalized resource catalogue definitions per city & department.
2. `resourceInventory` — authoritative stock balances (`totalStock`, `availableQuantity`, `reservedQuantity`, `issuedQuantity`, `consumedQuantity`, `damagedQuantity`, `lostQuantity`, `minStockThreshold`, optional `assetIdentifiers`).
3. `resourceRequests` — issue & work-cycle scoped multi-item / custom requests with per-item quantities, decision metadata, `history` audit trail, and linkage to checklist items.
4. `resourceTransactions` — immutable movement ledger (adjustments, reservations, issuances, receipts, consumption, returns, damage/loss, cancellation releases).
5. `resourceAllocations` — active custody & asset allocation tracking per request line item and Field Officer.
6. `resourceShortageEscalations` — Unit Officer escalations to City Admin with SLA impact summary and City Admin resolution tracking (`replenished`, `stock_transfer`, `alternative_approved`, `external_intervention`, `dismissed`).
7. Additive fields on existing tables:
   - `issues.aiResourceSuggestions`
   - `notifications.resourceRequestId`, `notifications.dedupeKey`, and `.index('by_user_dedupe', ['userId', 'dedupeKey'])`
   - `auditLogs.actionCategory` extended with `'resources'`

---

## 3. Authoritative Inventory Accounting & Backend RPCs

Implemented in [convex/resources.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/convex/resources.ts) (and synced to `../CityCare/convex/resources.js`):

- **Consumable Accounting Equation** (verified by Section 30 E2E tests):
  - Initial `totalStock = 10, available = 10, reserved = 0, issued = 0, consumed = 0`
  - Reserve 3 → `available = 7, reserved = 3`
  - Issue 3 → `reserved = 0, issued = 3`
  - On-site Consume 2 → `issued = 1, consumed = 2, totalStock = 8`
  - Submit Return 1 + UO Confirm Good Return 1 → `issued = 0, available = 8, totalStock = 8, consumed = 2`
- **Equipment Return vs Damage/Loss**: Returned good equipment restores `availableQuantity`; damaged/lost units are logged and never returned to usable `availableQuantity`.
- **Atomic Concurrency & Idempotency Guards**: Prevents negative stock adjustments, double reservations, double issuances, missing rejection reasons, cross-city modifications, and cross-unit aggregation in analytics.
- **Deduplicated Notifications**: Uses deterministic `dedupeKey` checks via `by_user_dedupe` to prevent notification flooding on retries.

---

## 4. Advisory Recommendations & Gemini AI Integration

- **Deterministic Baseline (`getDeterministicResourceRecommendations`)**: Category/subcategory/description/checklist-based baseline matcher hydrated against live city inventory (`getIssueResourceRecommendations`).
- **Gemini Advisory Action ([convex/resourceRecommendationsAi.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/convex/resourceRecommendationsAi.ts))**: `'use node'` action `generateIssueResourceRecommendationsWithGemini` using `@google/genai` with structured JSON parsing and `validateGeminiResourceSuggestions`.
  - Suggestions remain strictly `isAdvisory: true` (`source: 'gemini_advisory'`), editable by the Field Officer, never auto-approved, never invent stock, and fall back safely to deterministic baseline if Gemini API key is unavailable or returns invalid output.

---

## 5. V2.1–V2.4.1 Cross-Module Workflow Integrations

1. **V2.1 GPS Check-In Policy Matrix**:
   - **Allowed without check-in**: Viewing recommendations & available stock, drafting/submitting/answering clarifications/cancelling requests, remotely acknowledging depot pickup (`acknowledgeResourceReceipt`), and submitting unused/equipment return handovers (`requestResourceReturn`).
   - **Requires eligible active GPS check-in (`evaluateIssueVisitCompliance`)**: On-site usage/consumption logging (`recordResourceConsumption`).
2. **V2.3 Work Checklists ([convex/workChecklists.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/convex/workChecklists.ts))**: `getIssueChecklist` returns live `resourceReadiness` via `computeIssueResourceReadinessSummary`, displayed cleanly inside [components/FieldOfficer/WorkChecklistExecutionCard.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/components/FieldOfficer/WorkChecklistExecutionCard.tsx).
3. **V2.4 / V2.4.1 Smart Work Planner ([convex/workPlans.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/convex/workPlans.ts), [lib/taskPriorityEngine.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/lib/taskPriorityEngine.ts), [screens/FieldOfficer/SmartWorkPlannerScreen.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/screens/FieldOfficer/SmartWorkPlannerScreen.tsx))**: Confirmed essential shortages block non-critical issues into the `blocked` bucket with reason banners while keeping `critical` / SLA-breached issues visible in `upcoming` with shortage escalation context.
4. **Lifecycle Hooks (`issues.ts`, `unitOfficers.ts`, `escalation.ts`, `cityAdmin.ts`, `admin.ts`)**:
   - Withdraw / reject / duplicate-reject / close automatically releases unissued reservations via `handleIssueCancelledResourceRelease` while preserving already-issued physical custody logs.
   - Field Officer reassignment runs `handleIssueReassignmentResources` to record handover context and preserve custody accountability on the prior officer until returned.
   - Rework cycles (`workCycle`) scope new requests independently without conflating prior completed cycles.
5. **V2.3.3 / V2.3.4 Quick Navigation ([lib/sectionNavigation.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/lib/sectionNavigation.ts), [components/shared/QuickSectionNavigator.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/components/shared/QuickSectionNavigator.tsx))**: Added `package` icon support and role-appropriate `resources` quick-jump entries for Field Officer and Unit Officer Issue Detail screens.

---

## 6. Mobile & Web UI Components Implemented

### CityCare Mobile (`CityCareMobile`)
- **Field Officer**:
  - [components/FieldOfficer/IssueResourcesSection.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/components/FieldOfficer/IssueResourcesSection.tsx) & [components/FieldOfficer/ResourceCentreCard.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/components/FieldOfficer/ResourceCentreCard.tsx)
  - [screens/FieldOfficer/FieldResourceCentreScreen.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/screens/FieldOfficer/FieldResourceCentreScreen.tsx)
  - Wired into [screens/FieldOfficer/FieldIssueDetailScreen.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/screens/FieldOfficer/FieldIssueDetailScreen.tsx), [screens/FieldOfficer/FieldDashboardScreen.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/screens/FieldOfficer/FieldDashboardScreen.tsx), and [App.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/App.tsx).
- **Unit Officer**:
  - [components/UnitOfficer/IssueResourceSummarySection.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/components/UnitOfficer/IssueResourceSummarySection.tsx) & [components/UnitOfficer/UnitOfficerResourceSummaryCard.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/components/UnitOfficer/UnitOfficerResourceSummaryCard.tsx)
  - [screens/UnitOfficer/UnitOfficerResourceCentreScreen.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/screens/UnitOfficer/UnitOfficerResourceCentreScreen.tsx)
  - Wired into [screens/UnitOfficer/IssueDetailScreen.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/screens/UnitOfficer/IssueDetailScreen.tsx), [screens/UnitOfficer/UnitOfficerDashboard.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/screens/UnitOfficer/UnitOfficerDashboard.tsx), [screens/UnitOfficer/AnalyticsTab.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/screens/UnitOfficer/AnalyticsTab.tsx), and [App.tsx](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/App.tsx).

### CityCare Web (`../CityCare`)
- `components/city-admin/resources/CityAdminResourceManagement.jsx` wired into `components/CityAdmin/CityAdminDashboard.jsx` (`resources` tab).
- `components/analytics/ResourceAnalyticsSection.jsx` wired into `components/Admin/AdminDashboard.jsx` (`resources` tab) and `components/analytics/SiteVisitAnalyticsDashboard.jsx`.

---

## 7. Known Security & Authentication Limitation (Unresolved by Scope)

As explicitly required, **no authentication migration was undertaken in V2.5**. The previously identified limitation remains unresolved for development and controlled testing:
- Mobile/Convex RPC endpoints continue accepting client-supplied `userId` / role identifiers validated against database user and approved officer records (`resolveApprovedFieldOfficer`, `resolveApprovedUnitOfficer`, `resolveAuthenticatedCityAdmin`, `resolveAuthenticatedSystemAdmin`) rather than enforcing cryptographic session tokens from a unified Convex Auth / Clerk identity provider on every mutation.
- Do not deploy V2.5 to public production without completing the unified authentication & session token verification upgrade.

---

## 8. Post-Final-Edit Verification Results

All automated checks below were executed after all final edits:

| Check | Scope | Result |
|---|---|---|
| Mobile TypeScript (`npx tsc --noEmit`) | Entire `CityCareMobile` workspace | Exit `0` (0 errors) |
| Mobile ESLint (V2.5 core & tests) | `lib/resourceConfig.ts`, `lib/sectionNavigation.ts`, `lib/taskPriorityEngine.ts`, `convex/resources.ts`, `convex/resourceRecommendationsAi.ts`, all V2.5 FO/UO components & screens, `QuickSectionNavigator.tsx`, `tests/resources.test.ts` | Exit `0` (0 errors, 0 warnings); 5 shared legacy screen/router files (`App.tsx`, `FieldDashboardScreen.tsx`, `FieldIssueDetailScreen.tsx`, `IssueDetailScreen.tsx`, `UnitOfficerDashboard.tsx`) still retain pre-existing untouched `react/no-children-prop` / `react/no-unescaped-entities` / impure-render lint items outside V2.5 sections |
| Mobile Node Tests (`node --test`) | `resources.test.ts`, `sectionNavigation.test.ts`, `workChecklists.test.ts`, `workPlans.test.ts`, `siteVisitAnalytics.test.ts` | **33 passed, 0 failed, 0 skipped** (including Section 30 full 15-step E2E workflow & Section 29 edge cases) |
| Mobile Expo Bundle Export | `npx expo export --platform ios` & `--platform android` | Exit `0` for both iOS (3253 modules) and Android (3257 modules) |
| Web Jest Suite (`npm --prefix ../CityCare test`) | All 10 suites including `tests/resources.test.js` | **10 suites passed, 43 tests passed, 0 failed** |
| Web Production Build (`npm --prefix ../CityCare run build`) | Next.js 15.5.27 compile, lint, typecheck & 24/24 static page generation | Exit `0` |

### Pending Live / Physical Verification (Not Automated in Sandbox)
- Live Convex deployment (`npx convex dev` / schema push against development deployment).
- Live Gemini API call (`generateIssueResourceRecommendationsWithGemini`) with live `GEMINI_API_KEY`.
- Interactive physical Android/iOS device manual walkthrough (light/dark themes, keyboard handling, GPS check-in banner transitions, real-time subscriptions).
