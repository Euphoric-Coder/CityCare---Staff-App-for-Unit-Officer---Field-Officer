# CityCare V2.4 – Smart Field Task Planning, Intelligent Scheduling & Route Optimization Checkpoint

**Status**: Implemented & Verified (Development Testing Build — Not Deployed to Production)  
**Repositories**: `CityCareMobile` (Mobile Frontend + Canonical Convex Schema/Functions/Algorithms) & `../CityCare` (Synchronized Convex JS Backend + Web City Admin / System Admin Efficiency Analytics)  
**Algorithm Version**: `v2.4.0`

---

## 1. Completed Functionality

1. **Deterministic Task Prioritization & Explainability Engine**:
   - Implemented non-LLM multi-factor priority scoring (`slaUrgency`, `issueSeverity`, `geographicalProximity`, `existingPriority`, `reworkUrgency`, `issueAge`) with explicit urgency-tier guardrails (`Tier 1–3`) applied prior to route optimization.
   - Separated discrete ticket priority (`critical`/`high`/`medium`/`low`) from orthogonal hazard/escalation/reopen severity to avoid double-counting.
   - Generated deterministic, transparent recommendation reasons directly from live scoring factors.
2. **In-House Constrained Route Optimization Engine**:
   - Priority-aware nearest-neighbour initial route construction + bounded 2-opt local search (`<= 40` iterations) rejecting swaps that demote critical/overdue Tier 1 stops or increase projected SLA violations.
   - Supports three planning modes (`balanced`, `priority_first`, `distance_efficient`), locks any currently active checked-in site visit as stop #1, and keeps issues with missing GPS coordinates visible in urgency order without corrupting spatial totals.
3. **Approximate On-Site Work Duration & Workday Capacity Planning**:
   - Computes separate inspection and repair durations from category defaults, severity/priority multipliers, checklist progress, in-progress work credits, historical comparable work-purpose visits (`>= 2` samples median), and authorized manual/Unit Officer overrides.
   - Evaluates shift capacity (`480 min` workday minus `30 min` break = `450 min` net default capacity) and surfaces overflow warnings & SLA-risk stop flags without mutating official deadlines.
4. **Field Officer Smart Work Planner UI & Map**:
   - Compact **Smart Work Planner** summary card on Field Officer Dashboard (`SmartWorkPlannerCard.tsx`) with **View Work Plan** navigation into `SmartWorkPlannerScreen.tsx`.
   - Interactive `WorkPlanMapView.tsx` (React Native Maps) with priority/rework/completed/active color-coded numbered markers, decoded Google route polyline (or clearly labeled straight-line fallback), foreground-only location support, stop preview sheet, and external navigation handoff (`openExternalNavigation`).
   - Manual stop reordering, pinning, duration adjustment, deferral with mandatory critical/overdue reason checks, and sequence restoration.
   - Clear visual separation between **Field Work Submitted — Pending UO Verification** and **Officially Resolved by Unit Officer**.
5. **Unit Officer Workload Supervision & Auditable Guidance**:
   - Added `UnitOfficerPlanningSummaryCard.tsx` (integrated into Unit Officer Dashboard & Analytics Team tab) and `UnitOfficerPlanningModal.tsx` scoped strictly to supervised Field Officers.
   - Displays Planned Sequence vs Recorded Site Visits Today cleanly separated, deviation history, capacity conflicts, and auditable guidance actions (`prioritize`, `sequence_change`, `instruction`).
6. **Synchronized Convex Backend & Optional Google Routes Enrichment**:
   - Added `fieldOfficerWorkPlans` schema table + 5 targeted indexes (`by_officer_date`, `by_officer_status`, `by_city_date`, `by_unit_officer_date`, `by_planning_date`) and `planning` audit category.
   - Added optimistic concurrency checks (`expectedRevision`), single-active-plan deduplication per `(fieldOfficerId, planningDate)`, timezone-aware operational dates (`Asia/Kolkata` `+05:30` default), urgent assignment/rework/SLA drift flags, and server-side Google Routes API v2 action (`enrichWorkPlanWithGoogleRoutes`) with 15-minute cache, 10-stop cap, 8-second timeout, and straight-line fallback.
7. **CityCare Web Admin Integration**:
   - Synchronized all Convex schema/lib/query/mutation/action modules into `../CityCare/convex/`.
   - Added **Field Task Planning & Operational Efficiency (V2.4)** panel to `../CityCare/components/analytics/SiteVisitAnalyticsDashboard.jsx` consumed by both City Admin (`city_admin` city-scoped) and System Admin (`admin` global/filtered) analytics pages.

---

## 2. Newly Created & Modified Files

### CityCareMobile
- **Algorithms & Config**:
  - `lib/taskPriorityConfig.ts` (weights, modes, capacity defaults, lifecycle buckets, normalization helpers)
  - `lib/workDurationEstimator.ts` (inspection vs repair duration estimator)
  - `lib/taskPriorityEngine.ts` (multi-factor scorer, urgency tiers, blocker detection, deterministic tie-breakers, explanations)
  - `lib/routeOptimization.ts` (priority-aware NN + bounded 2-opt, simulation, benchmark suite)
  - `lib/taskPlanningUtils.ts` (timezone operational date, bucket resolver, manual deviation validator, polyline decoder)
- **Convex Backend**:
  - `convex/schema.ts` (added `fieldOfficerWorkPlans` table & `planning` audit category)
  - `convex/mobileAuditLogger.ts` (added `planning` category union)
  - `convex/siteVisitAnalytics.ts` (exported `resolveAuthenticatedCityAdmin`, `resolveAuthenticatedSystemAdmin`)
  - `convex/workPlans.ts` (candidates, daily plan lifecycle, generate/save/refresh, reorder, defer, guidance, UO plans, planning analytics, Google route internal helpers)
  - `convex/workPlansActions.ts` (`'use node'` bounded Google Routes API v2 enrichment action)
  - `convex/unitOfficers.ts` (non-blocking drift flags on assignment, rework, and SLA extension)
  - `convex/_generated/api.d.ts` (registered `workPlans` and `workPlansActions`)
- **Mobile UI & Navigation**:
  - `App.tsx` (registered `SmartWorkPlanner` in `FieldDashboardStack`)
  - `screens/FieldOfficer/FieldDashboardScreen.tsx` & `screens/FieldOfficer/SmartWorkPlannerScreen.tsx`
  - `components/FieldOfficer/SmartWorkPlannerCard.tsx` & `components/FieldOfficer/WorkPlanMapView.tsx`
  - `components/UnitOfficer/UnitOfficerPlanningSummaryCard.tsx` & `components/UnitOfficer/UnitOfficerPlanningModal.tsx`
  - `screens/UnitOfficer/UnitOfficerDashboard.tsx` & `screens/UnitOfficer/AnalyticsTab.tsx`
- **Tests**:
  - `tests/workPlans.test.ts`

### Sibling Repository (`../CityCare`)
- **Synchronized Convex JS Modules**:
  - `convex/schema.js`, `convex/mobileAuditLogger.js`, `convex/siteVisitAnalytics.js`, `convex/unitOfficers.js`, `convex/workPlans.js`, `convex/workPlansActions.js`, `convex/_generated/api.d.ts`
  - `convex/lib/{location,taskPriorityConfig,workDurationEstimator,taskPriorityEngine,routeOptimization,taskPlanningUtils}.js`
- **Web Admin UI & Tests**:
  - `components/analytics/SiteVisitAnalyticsDashboard.jsx` (added V2.4 Field Task Planning & Operational Efficiency panel)
  - `tests/workPlans.test.js`

---

## 3. Priority Scoring & Route Optimization Summary

- **Priority Score Formula** (Balanced Default):
  `0.35 * slaUrgency + 0.25 * issueSeverity + 0.15 * geographicalProximity + 0.10 * existingPriority + 0.10 * reworkUrgency + 0.05 * issueAge`
- **Urgency Tiers** (enforced strictly prior to distance swaps):
  - `Tier 1`: Active checked-in visit, `critical` priority/escalation, breached SLA, or `< 3h` SLA deadline
  - `Tier 2`: `high` priority, rework required, `< 12h` SLA deadline, or Unit Officer priority guidance
  - `Tier 3`: Standard actionable workload
- **Optimization Complexity**:
  - Nearest-neighbour construction: $O(n^2)$ bounded (`<= 50` active items, `< 2 ms` observed on 25 stops).
  - Constrained 2-opt refinement: Bounded `<= 40` sweeps evaluating contiguous reversals that strictly preserve active stops, urgency tier ordering, and non-increasing SLA violations.

---

## 4. Google Maps & Google Routes Configuration

- **Android/iOS Client Map**: Existing `react-native-maps` config via `GOOGLE_MAPS_ANDROID_API_KEY` / `EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY` in `app.config.ts`.
- **Server-Side Road Distance & Polyline Enrichment** (`convex/workPlansActions.ts`):
  - Uses Convex server environment variable `GOOGLE_MAPS_ROUTES_API_KEY` (or fallback `GOOGLE_MAPS_SERVER_API_KEY` / `GOOGLE_MAPS_API_KEY` configured in Convex Dashboard — never exposed in client bundles).
  - Calls Google **Routes API v2** (`directions/v2:computeRoutes`, `DRIVE`), capped at `10` route stops with `15 min` result caching and `8000 ms` timeout.
  - Note: Checked local environment — `GOOGLE_MAPS_ROUTES_API_KEY` is currently unset locally, so live Google Routes API responses were not exercised; planner cleanly operates with straight-line approximation and explicit `"Straight-line"` labels until configured in Convex deployment env vars.

---

## 5. Algorithm Evaluation Benchmark Results (Observed)

| Scenario | Strategy | Straight-Line Dist | Est. Travel | SLA Violations | Critical Behind Low | Exec Time |
|---|---|---:|---:|---:|---:|---:|
| `small_4_stops` | `assigned_order` | 8,522 m | 33m | 1 | 1 | 0 ms |
| `small_4_stops` | `priority_only` | 9,501 m | 33m | 0 | 0 | 0 ms |
| `small_4_stops` | `nearest_neighbor` | 4,777 m | 19m | 1 | 2 | 0 ms |
| `small_4_stops` | **`v2_4_optimized`** | **9,501 m** | **33m** | **0** | **0** | **1 ms** |
| `clustered_8_far_critical` | `assigned_order` | 21,597 m | 80m | 2 | 3 | 0 ms |
| `clustered_8_far_critical` | `priority_only` | 20,993 m | 76m | 0 | 0 | 0 ms |
| `clustered_8_far_critical` | `nearest_neighbor` | 7,921 m | 38m | 2 | 5 | 0 ms |
| `clustered_8_far_critical` | **`v2_4_optimized`** | **15,763 m** | **63m** | **0** | **0** | **1 ms** |
| `dispersed_25_stops` | `assigned_order` | 159,679 m | 561m | 4 | 14 | 0 ms |
| `dispersed_25_stops` | `priority_only` | 145,850 m | 510m | 13 | 0 | 0 ms |
| `dispersed_25_stops` | `nearest_neighbor` | 40,173 m | 141m | 6 | 12 | 1 ms |
| `dispersed_25_stops` | **`v2_4_optimized`** | **83,874 m** | **294m** | **7** | **0** | **2 ms** |

Notice in `small_4_stops`, `v2_4_optimized` intentionally chooses the longer `9,501 m` path over the `4,777 m` `nearest_neighbor` path because visiting the far critical issue first eliminates the SLA violation (`1 -> 0`).

---

## 6. Verification Summary

- **Automated Unit & Mocked Convex Tests (`CityCareMobile`)**: `25/25` passed (`sectionNavigation.test.ts`, `workChecklists.test.ts`, `siteVisitAnalytics.test.ts`, `workPlans.test.ts`).
- **Mobile TypeScript (`tsc --noEmit`)**: Passed (0 errors).
- **Mobile ESLint (all V2.4 modules & tests)**: Passed (0 errors, 0 warnings).
- **Mobile Expo Bundle Export**:
  - `npx expo export --platform ios`: Bundled 3246 modules cleanly.
  - `npx expo export --platform android`: Bundled 3250 modules cleanly.
- **CityCare Web Jest Suites (`../CityCare`)**: `9/9` suites, `39/39` tests passed (including synced `tests/workPlans.test.js`).
- **CityCare Web Production Build (`next build`)**: Exited 0 cleanly across all 24 routes.

### Known Limitations & Remaining Live Verification
- **Authentication**: Existing upstream client-supplied `userId` Convex RPC limitation remains unchanged (protected only when `ctx.auth` identity is present); full token/OIDC session enforcement is deferred outside V2.4.
- **Not Yet Live-Exercised in This Session**:
  - Live `npx convex dev` deployment push to the shared development backend (`Node v20.19.4` active in shell; `convex` CLI requires `>= v22.0`).
  - Live Google Routes API v2 HTTP call (requires setting `GOOGLE_MAPS_ROUTES_API_KEY` in Convex environment variables).
  - Interactive iOS/Android physical-device or simulator QA (MapView gestures, GPS permissions prompt, Dark/Light visual review, Web `/city-admin` & `/admin` browser inspection).
