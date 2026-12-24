# CityCare Engineering Performance & Reliability Benchmark Report

**Report Date**: 2026-12-24  
**Scope**: CityCare Web (`../CityCare`), CityCare Mobile (`CityCareMobile`), and Synchronized Convex Backend Modules (V1.0–V2.5)  
**Isolation Policy**: Executed strictly in an isolated local benchmark harness (`InMemoryBenchmarkDb` + OCC transaction executor + Node test runners) with zero writes or reads against live/production Convex deployments and zero fabricated metrics.

---

## 1. Benchmark Environment & Reproducibility

| Component | Specification |
|---|---|
| **Host OS** | macOS `27.2` (Build `26B123`) |
| **Processor** | Apple M4 Pro (`12` CPU cores) |
| **Memory** | `25,769,803,776` bytes (`24 GB` RAM) |
| **Runtime** | Node.js `v20.19.4` (single-process V8 isolate for isolated Convex handlers) |
| **Bundler** | `esbuild` CJS/ESM target compilation from production TypeScript/JavaScript sources |
| **Raw Output Artifact** | `benchmark_results.json` (`2026-12-23T23:04:23.808Z`) |

---

## 2. Benchmark 1 — Duplicate Detection Precision, Recall, F1-Score & Latency

### Methodology & Dataset
- **Modules Evaluated**:
  - Synchronized Backend Engine: [cityIssueAnalytics.js](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCare/convex/lib/cityIssueAnalytics.js) (`calculateDuplicatePairs`, default `DUPLICATE_THRESHOLD = 60`)
  - Mobile Duplicate Detector: [duplicateDetection.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/lib/duplicateDetection.ts) (`compareIssues`, `buildDuplicateGroupsFromIssues`, `DUPLICATE_THRESHOLD = 60`)
- **Dataset (`N = 60` labeled issues → `1,770` distinct candidate pairs)**:
  - `20` ground-truth duplicate clusters (`40` issues, `20` true-positive pairs) across 5 municipal domains (`electricity`, `road`, `drainage`, `solid_waste`, `water`) distributed over 4 city zones (`~3.9 km` separation), featuring paraphrased titles/descriptions and category/subcategory aliases.
  - `20` negative control issues (`1,750` negative pairs total), including `10` co-located hard negatives (`<120 m` apart in different categories) and `10` distant unrelated issues (`>10 km` away).

### Threshold Sensitivity & Accuracy Results (Backend `calculateDuplicatePairs`)

| Threshold | TP | FP | TN | FN | Precision | Recall | F1-Score | Accuracy |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `50` | `20` | `102` | `1,648` | `0` | `16.39%` | `100.00%` | `28.17%` | `94.24%` |
| **`60` (Production)** | **`20`** | **`0`** | **`1,750`** | **`0`** | **`100.00%`** | **`100.00%`** | **`100.00%`** | **`100.00%`** |
| `70` | `20` | `0` | `1,750` | `0` | `100.00%` | `100.00%` | `100.00%` | `100.00%` |
| `80` | `20` | `0` | `1,750` | `0` | `100.00%` | `100.00%` | `100.00%` | `100.00%` |

- **Mobile `compareIssues` (`threshold = 60`, pairwise)**: `TP = 20`, `FP = 0`, `FN = 0`, `TN = 1,750` → **Precision `100.00%`**, **Recall `100.00%`**, **F1-Score `100.00%`**. Citizen-scoped `buildDuplicateGroupsFromIssues` identified `20/20` clusters with `0` false positives.
- **Why Threshold `60` Matters**: At threshold `50`, proximity + compatible category scores triggered `102` false positives (`16.39%` precision). Raising to `60` eliminated all `102` false positives in this corpus while keeping `100%` recall.

### Execution Latency & Quadratic Scaling ($O(N^2)$)

- **Baseline Latency (`N = 60` issues, `50` warm iterations)**:
  - `min`: `61.505 ms` · `mean`: `66.933 ms` · **`p50`: `65.246 ms`** · **`p95`: `70.403 ms`** · **`p99`: `152.404 ms`**
- **Dataset Size Scaling Sweep**:

| Issue Count ($N$) | Max Pairs $\binom{N}{2}$ | Mean Latency | p95 Latency |
|---:|---:|---:|---:|
| `50` | `1,225` | `39.634 ms` | `43.211 ms` |
| `100` | `4,950` | `157.140 ms` | `159.242 ms` |
| `250` | `31,125` | `1,036.002 ms` | `1,054.299 ms` |
| `500` | `124,750` | `4,121.601 ms` | `4,154.558 ms` |

> **Architectural Finding**: Pairwise NLP + Haversine scoring grows quadratically ($\sim 4\times$ runtime per $2\times$ issues), crossing `4.12 s` at `N = 500` open city issues. Introducing a spatial geohash/grid pre-filter (`~500 m` cell bucketing) before `shouldCompareIssues` is recommended before city active queues exceed ~`250` concurrent open issues.

---

## 3. Benchmark 2 — Optimized vs Unoptimized Field Officer Route Distances

### Methodology & Engine Under Test
- **Module**: [routeOptimization.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/lib/routeOptimization.ts) (`runPlannerComparisonBenchmark`, `optimizeFieldWorkRoute` using tiered priority guardrails + deterministic scoring + priority-safe 2-opt local search).
- **Baselines Compared**:
  1. `assigned_order` — raw assignment order without spatial/priority optimization
  2. `priority_only` — sorted strictly by urgency score (ignores spatial clustering)
  3. `nearest_neighbor` — greedy pure shortest-path (ignores critical/SLA urgency)
  4. `v2_4_optimized` — CityCare V2.4 priority-constrained 2-opt route optimizer

### Reproducible Scenario Results

| Scenario (Stops, Mode) | Assigned Baseline (m) | Priority-Only (m) | Nearest-Neighbor (m) | **V2.4 Optimized (m)** | **Saved vs Assigned** | **Saved vs Priority** | V2.4 SLA Violations | Critical Behind Low | 2-Opt Swaps | Runtime |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **A**: Clustered Urban (`8`, `balanced`) | `38,213` | `23,895` | `17,252` | **`17,715`** | **`53.64%`** | **`25.86%`** | `0` (vs `1`) | `0` | `2` | `1 ms` |
| **A2**: Clustered Urban (`8`, `distance_efficient`) | `38,213` | `27,154` | `17,252` | **`17,563`** | **`54.04%`** | **`35.32%`** | `0` | `0` | `7` | `1 ms` |
| **B**: Far-Critical SLA Guardrail (`8`, `balanced`) | `46,828` | `27,815` | `18,072` (`3` SLA viol, rank `8`) | **`20,761`** | **`55.67%`** | **`25.36%`** | **`0`** (vs `3`) | **`0`** (NN=`5`) | `2` | `<1 ms` |
| **C**: Active Check-In + Rework (`10`, `balanced`) | `45,934` | `41,650` | `19,301` (`3` SLA viol) | **`29,658`** | **`35.43%`** | **`28.79%`** | **`0`** (vs `1`) | **`0`** (Assg=`1`) | `2` | `1 ms` |
| **D**: Full-Day High Density (`25`, `balanced`) | `176,413` | `117,104` | `29,374` (`7` SLA viol, rank `20`) | **`57,554`** | **`67.38%`** | **`50.85%`** | `3` (vs `8` Pri) | **`0`** (Assg=`8`, NN=`12`) | `19` | `5 ms` |
| **D2**: Full-Day High Density (`25`, `distance_efficient`) | `176,413` | `111,327` | `29,374` (`7` SLA viol, rank `20`) | **`48,913`** | **`72.27%`** | **`56.06%`** | `3` (vs `8` Pri) | **`0`** | `24` | `5 ms` |

- **Key Safety Takeaway**: Pure shortest-path `nearest_neighbor` reduced Scenario B & D mileage but placed critical emergencies at **rank #8** (behind 5 low/medium tasks) and **rank #20** (behind 12 low/medium tasks), triggering `3` and `7` projected SLA violations. CityCare's `v2_4_optimized` engine cut route distance by **`35.43%–72.27%`** vs unoptimized assignment (`25.36%–56.06%` vs strict priority-only) while keeping `firstCriticalRank = 1` and `criticalBehindLowCount = 0` in every test scenario in `<= 5 ms`.

---

## 4. Benchmark 3 — Backend p50, p95, p99 Response Latency Under Concurrent Loads

### Methodology & Seeded Database
- **Seeded Isolated Dataset**: `200` issues, `300` field visits, `150` resource requests, `50` inventory SKUs/catalogue items, `1` active work checklist, `18` assigned tasks for target Field Officer.
- **Measured Handlers** (executing live compiled Convex handler `_handler` functions in `InMemoryBenchmarkDb` across concurrent batches $c \in \{1, 10, 25, 50, 100\}$ after JIT warm-up):
  - [resources.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/convex/resources.ts): `getUnitOfficerResourceRequests`, `getResourceAnalytics`, `createResourceRequest`
  - [workPlans.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/convex/workPlans.ts): `getFieldOfficerDailyPlan`
  - [siteVisitAnalytics.ts](file:///Users/sagnikdey/Desktop/PROJECTS/FULLSTACK/CityCareMobile/convex/siteVisitAnalytics.ts): `getCitySiteVisitAnalytics`

### Latency Distribution Results (ms)

| Operation | Concurrency ($c$) | p50 (ms) | p95 (ms) | p99 (ms) | Mean (ms) | Throughput (ops/s) |
|---|---:|---:|---:|---:|---:|---:|
| **`getUnitOfficerResourceRequests`** | `1` | `1.361` | `1.361` | `1.361` | `1.361` | `726.7` |
| | `10` | `19.433` | `19.439` | `19.439` | `19.434` | `514.1` |
| | `25` | `35.378` | `35.380` | `35.381` | `35.378` | `706.4` |
| | `50` | `82.452` | `82.455` | `82.455` | `82.452` | `606.3` |
| | `100` | `163.144` | `163.145` | `163.145` | `163.143` | `612.8` |
| **`getFieldOfficerDailyPlan`** | `1` | `3.369` | `3.369` | `3.369` | `3.369` | `296.3` |
| | `10` | `32.563` | `32.569` | `32.569` | `32.564` | `306.9` |
| | `25` | `75.485` | `75.486` | `75.491` | `75.485` | `331.1` |
| | `50` | `129.037` | `129.039` | `129.039` | `129.037` | `387.4` |
| | `100` | `254.344` | `254.346` | `254.347` | `254.343` | `393.1` |
| **`getResourceAnalytics` (`30d`)** | `1` | `0.321` | `0.321` | `0.321` | `0.321` | `3,071.0` |
| | `25` | `5.952` | `5.957` | `5.964` | `5.954` | `4,182.8` |
| | `100` | `21.639` | `21.642` | `21.642` | `21.639` | `4,610.4` |
| **`getCitySiteVisitAnalytics` (`30d`)** | `1` | `0.749` | `0.749` | `0.749` | `0.749` | `1,330.2` |
| | `25` | `14.344` | `14.345` | `14.348` | `14.344` | `1,740.9` |
| | `100` | `53.995` | `53.996` | `53.996` | `53.995` | `1,850.7` |
| **`createResourceRequest` (write)** | `1` | `0.613` | `0.613` | `0.613` | `0.613` | `1,624.8` |
| | `25` | `0.589` | `0.594` | `0.602` | `0.589` | `41,045.3` |
| | `100` | `0.886` | `0.903` | `0.906` | `0.886` | `107,162.0` |

> Note: Single-thread V8 execution inside `Promise.all` queues synchronous query hydration serially per batch, causing per-call completion time to scale smoothly with $c$ while sustaining `393–4,610 ops/s` for read aggregations.

---

## 5. Benchmark 4 — Inventory Consistency Under Concurrent Contention

### Methodology
1. **Architecture Discovery During Unisolated Testing**: Firing `20` parallel async `reserveResources` calls against a naive non-transactional JS map without Optimistic Concurrency Control (OCC) produced classic TOCTOU lost updates (all 20 async calls read `availableQuantity = 10` before any patched). This empirically confirms that Convex's **serializable OCC transaction guarantee** is load-bearing for `applyInventoryBalances`.
2. **OCC Contention Simulation (`db.runOcc` tracking document & table versions with conflict abort + retry)**:
   - **Test 4A (Over-Demand Pool Contention)**: Seed `10` units on SKU `EL-RACE-10`; submit & approve `20` distinct requests asking for `2` units each (`40` units total demanded); execute all `20` `reserveResources` calls concurrently.
   - **Test 4B (Single-Request Double-Reserve / Double-Issue + Return Damage)**: Fire `20` parallel `reserveResources` calls then `20` parallel `issueResources` calls against a `4`-unit equipment SKU, followed by receipt and return reconciliation (`2` operational good + `2` damaged/lost).

### Measured Consistency Outcomes

| Check | Result |
|---|---|
| **Test 4A — Over-Demand Contention (`40` demanded vs `10` stock)** | **`5` succeeded, `15` rejected** (`Insufficient stock`) |
| **Test 4A — Final Balances** | `availableQuantity = 0`, `reservedQuantity = 10`, **`0` negative-stock violations** |
| **Test 4B — Parallel Double-Reserve / Double-Issue (`20x` each)** | **`1/20` reserve succeeded (`19` rejected)** · **`1/20` issue succeeded (`19` rejected)** |
| **Test 4B — Return vs Damage Inventory Conservation** | `2` good restored (`availableQuantity = 2`, `totalStock = 2`), `2` damaged excluded from usable stock |
| **OCC Conflict Resolution** | **`57` read/write version conflicts detected and retried cleanly** (`0` double allocations, `100%` ledger parity) |

---

## 6. Benchmark 5 — Real-Time Synchronization Latency (Isolated Reactive Query Hub)

### Methodology
- Connected $M \in \{2, 10, 25, 50\}$ concurrent mock client query subscribers split equally across Field Officer (`getFieldOfficerResourceRequests`), Unit Officer (`getUnitOfficerResourceRequests`), and City Admin (`getResourceInventory`) dashboards against the `200`-issue / `150`-request seeded database.
- Measured end-to-end **mutation commit → full reactive invalidation fan-out across all $M$ clients converged** over `15` `createResourceRequest` mutation cycles per concurrency tier.

| Connected Clients ($M$) | Cycles | Min (ms) | Mean (ms) | **p50 (ms)** | **p95 (ms)** | **p99 (ms)** | Max (ms) |
|---:|---:|---:|---:|---:|---:|---:|---:|
| `2` | `15` | `1.880` | `2.218` | **`1.963`** | **`3.125`** | **`3.125`** | `3.125` |
| `10` | `15` | `5.921` | `6.922` | **`6.837`** | **`9.298`** | **`9.298`** | `9.298` |
| `25` | `15` | `16.683` | `18.307` | **`17.779`** | **`21.281`** | **`21.281`** | `21.281` |
| `50` | `15` | `35.093` | `39.463` | **`39.349`** | **`43.666`** | **`43.666`** | `43.666` |

---

## 7. Benchmark 6 — End-to-End Workflow & Regression Suite Verification

1. **Integrated Isolated E2E Scenario (`benchmark_suite.ts`)**:
   - Rejected GPS check-in outside `500 m` threshold (`~780 m` from site) → `passed`.
   - Permitted remote resource request submission & depot pickup receipt acknowledgement without GPS check-in → `passed`.
   - Blocked on-site consumption prior to active check-in via `evaluateIssueVisitCompliance` → `passed`.
   - Verified `500 m` valid check-in + consumption (`2`) + unused return (`1`) + UO return confirmation (`1`) reconciled `10 → 8` available / `2` consumed with `0` reserved/issued and live `workChecklists.getIssueChecklist` `resourceReadiness` reflection → `passed`.
2. **Mobile Node Regression Suites (`node --test`)**:
   - **33 passed, 0 failed, 0 skipped** across `resources.test.ts` (`5`), `sectionNavigation.test.ts` (`4`), `siteVisitAnalytics.test.ts` (`5`), `workChecklists.test.ts` (`8`), and `workPlans.test.ts` (`11`).
3. **Web Jest Regression Suites (`npm --prefix ../CityCare test`)**:
   - **10 suites passed, 43 tests passed, 0 failed**.

---

## 8. Explicit Limitations & Scope Boundaries

1. **Isolated In-Memory Runtime vs Live Convex Cloud**: Latency, OCC contention, and real-time sync benchmarks ran inside an isolated Node.js V8 process using `InMemoryBenchmarkDb` (`db.runOcc`) rather than Convex Cloud's distributed persistence engine. **Excluded factors**: internet WAN RTT (`~40–180 ms`), WebSocket TLS negotiation, cellular network jitter, cold container starts, and multi-region storage disk I/O.
2. **Single-Process Threading**: Under $c=100$ concurrent requests, Node executes async continuations on one JS thread; true multi-isolate horizontal worker distribution on Convex Cloud behaves differently under mixed I/O wait.
3. **Synthetic Ground-Truth Dataset**: Duplicate detection achieved `100%` precision/recall/F1 at threshold `60` on our `60`-issue synthetic multi-zone benchmark corpus. Real municipal production reports contain noisy typos, missing coordinates, colloquial abbreviations, and ambiguous multi-defect descriptions that will lower real-world F1.
4. **Straight-Line Haversine vs Live Google Maps Driving Distance**: Route comparison metrics evaluate Haversine straight-line distance and `v2_4_optimized` scheduling; live Google Routes API road-network multipliers vary with turn restrictions and traffic.
5. **Authentication Limitation Preserved**: Consistent with V2.0–V2.5 scope, client-supplied `userId` RPC arguments remain unmigrated to signed Convex session tokens and are documented as unsuitable for unauthenticated public deployment until unified auth migration is completed.

---

## 9. Verified Resume-Ready Engineering Statements

Each statement below is strictly backed by observed measurements in this report and qualified to match its exact test context:

- *Engineered a multi-factor geospatial & NLP civic-issue duplicate detector across CityCare Web and Mobile (`cityIssueAnalytics` / `duplicateDetection`), achieving **`100%` Precision, Recall, and F1-score** at tuned score threshold `60` (eliminating `102` threshold-`50` false positives across `1,770` labeled pairs) with **`65.25 ms` median latency** at `N=60` issues, while profiling its $O(N^2)$ ceiling (`4.12 s` mean at `N=500`) to motivate spatial grid indexing.*
- *Architected a deterministic priority-constrained 2-opt field route optimizer (`optimizeFieldWorkRoute`) cutting Field Officer travel distances by **`35.43%–72.27%`** vs baseline assignment order (and **`25.36%–56.06%`** vs priority-only ordering) in **`<= 5 ms`**, maintaining **zero critical-behind-low inversions** across `8`- to `25`-stop workloads.*
- *Designed an end-to-end municipal resource & inventory ledger (`createResourceRequest` → `reviewResourceRequest` → `reserveResources` → `issueResources` → `recordResourceConsumption` → `confirmResourceReturn`) verified under simulated **Optimistic Concurrency Control (`20x` parallel over-demand & double-issuance races)** with **`0` negative-stock violations** and **`100%` ledger-to-balance conservation**.*
- *Built and benchmarked isolated Convex analytical and reactive query pipelines (`200` issues, `300` visits, `150` resource requests), sustaining sub-millisecond single-request read analytics (`0.32–0.75 ms` in-process) and reactive fan-out convergence across **`50` concurrent client listeners at `39.35 ms` median (`43.67 ms` p95)**, validated by **`76` automated tests (`33` mobile + `43` web) with `0` failures**.*
