# Performance Audit — Metrics, Baselines & Benchmarks

**Environment:** Linux x64 | Intel Core i5-14400F (16 logical CPUs) | 33.5 GB RAM | Node.js `v22.14.0`  
**Audit Date:** 2026-12-14  
**Scope:** Static source & closure metrics across all 32 source files in `extension/src/`, baseline test suite execution, and Node.js v22.14.0 microbenchmarks against real anonymized HIS JSON fixtures and synthetic scale workloads.

---

## 1. Measurement Methodology & Explicit Instrumentation Limitations

### 1.1 What Was Directly Measured
1. **Baseline Test Suite Execution:** `npm --prefix extension test` (`node --test --import ./test/setup.mjs test/*.test.mjs`).
2. **Source File & Transitive Module Closure Analysis:** Exact byte sizes (`fs.readFileSync`), gzip level-9 compressed sizes (`zlib.gzipSync`), static ESM dependency closures, and circular import graphs across all 32 files in `extension/src/`.
3. **Cold Node.js ESM Evaluation Latency:** 5 isolated child-process runs per entry point/closure via `execFileSync(process.execPath, ...)` measuring `performance.now()` across `await import(...)` with minimal global `chrome.*` stubs.
4. **Node.js CPU & Contention Microbenchmarks:** 5 independent runs (with explicit warmup passes) using `node:perf_hooks` `performance.now()` on real anonymized fixtures (`muc-a-hc-603797`, `preop-597314`, `ki-to-bia-594441`, `ki-4-to-587722`), scaled hospital workloads (1,500 staff rows, 300 KCV rows, 100-item P205 queue, 50-entry Mục A draft map, 200 KB signed XML, depth-6 1,093-node DOM tree mock), and in-memory prototype optimization comparisons (without modifying any repository file).
5. **Storage Payload Sizing:** Exact `Buffer.byteLength(JSON.stringify(...))` measurements on representative storage structures.

### 1.2 What Could NOT Be Measured (Missing Instrumentation)
| Gap | Reason | Impact on Audit Confidence |
|---|---|---|
| **Production `esbuild` bundle sizes & 5 `dist/` E2E tests** | `extension/node_modules/` (`esbuild`) and `extension/dist/` are absent in this checkout, and `execution_policy.install_dependencies` is `false`. | Exact minified bundle sizes and tree-shaken dead-code elimination deltas could not be directly verified; raw/gzip source closure measurements are reported instead. |
| **Live Chrome Blink Layout / Style / Paint Timings** | No live Chrome browser / DevTools trace against `http://10.212.1.100:2320` or `https://his.vduh.org` in CLI-only environment. | Exact Blink C++ `getComputedStyle()` cost, `textContent` layout-tree serialization cost, and Popup first-paint timing are analyzed from source + simulated DOM mocks rather than live DevTools flamegraphs. |
| **Real `chrome.storage` & `chrome.runtime` IPC Latency** | Chromium LevelDB / IPC bridge requires browser runtime. | IPC round-trip savings are quantified in IPC count and payload bytes rather than exact wall-clock milliseconds. |
| **Live HIS Server RTT & Cache Hit Rates** | Hospital LAN/VPN network & live API telemetry unavailable. | Network efficiency is measured precisely in RTT wave counts and HTTP request counts per clinical workflow. |

---

## 2. Baseline Test Suite & Production Build Status

| Check | Command | Observed Result | Notes |
|---|---|---|---|
| **Full Test Suite** | `npm --prefix extension test` | **376 pass / 5 fail / 0 skipped** (381 tests, 82 suites, `2,157.14 ms`) | All 376 pure unit, background-service, popup, content, and fixture-replay tests passed. |
| **Failing 5 Suites** | `v510-phase-04`, `v511-phase-03`, `v512-phase-04`, `v513-phase-04`, `v514-phase-04` | Exit code 1 (`ERR_MODULE_NOT_FOUND: Cannot find package 'esbuild'`) | Verified via direct targeted run: all 5 import `../scripts/build.mjs`, which fails solely because `esbuild` is not installed in `extension/node_modules/`. |
| **Production Build** | `npm --prefix extension run build` | Exit code 1 (`Cannot find package 'esbuild'`) | `extension/dist/` is absent in this workspace snapshot. |

---

## 3. Source Code, Entry-Point Closures & Bundle Metrics

### 3.1 Aggregate Source Metrics (`extension/src/`)
- **Total files:** 32 files (30 `.js`, 1 `.html`, 1 `.css`)
- **Total lines:** `33,141` lines (`wc -l extension/src/*/*`)
- **Total raw size:** `1,012,187 B` (**988.46 KB**)
- **Sum of per-file gzip (`level: 9`) sizes:** `225,905 B` (**220.61 KB**)

### 3.2 Per-File Source Breakdown

| File (`extension/src/...`) | Lines | Raw Bytes | Raw KB | Gzip Bytes | Role / Context |
|---|---:|---:|---:|---:|---|
| `popup/popup.js` | 4,259 | 140,996 | 137.69 | 28,608 | Popup UI monolith |
| `background/preop-service.js` | 3,251 | 95,492 | 93.25 | 18,345 | Pre-op Care/Enema/Med/Meal/Cement SW service |
| `shared/preop-domain.js` | 2,923 | 90,844 | 88.71 | 19,490 | Pre-op pure domain logic & templates |
| `shared/ui-helpers.js` | 1,983 | 62,328 | 60.87 | 15,125 | Pure view-models, P205 queue & Mục A draft helpers |
| `background/consultation-service.js` | 1,978 | 61,708 | 60.26 | 12,311 | Consultation & P205 L2 batch SW service |
| `background/referral-service.js` | 1,713 | 50,946 | 49.75 | 10,230 | 4-form Referral/Discharge & Director L2 SW service |
| `background/cover-sheet-service.js` | 1,648 | 49,279 | 48.12 | 9,774 | P478 2-level, Mục B & HTTP/KCV cache helper |
| `shared/referral-domain.js` | 1,383 | 43,413 | 42.40 | 10,472 | 4-form & Director L2 domain logic |
| `shared/consultation-domain.js` | 1,273 | 39,555 | 38.63 | 9,430 | Consultation autofill & P205 L1/L2 domain logic |
| `background/his-api-service.js` | 1,312 | 38,285 | 37.39 | 7,695 | Token capture, Staff API, Message router |
| `shared/cover-sheet-domain.js` | 1,202 | 37,654 | 36.77 | 6,868 | P478 & Mục B flattening/signing domain logic |
| `content/consultation-autofill-engine.js` | 1,113 | 32,185 | 31.43 | 8,386 | Consultation Phase A/swap/Phase B DOM engine |
| `content/antd-dom-helpers.js` | 1,122 | 31,782 | 31.04 | 7,968 | AntD v4 / React control & label index helpers |
| `popup/popup.html` | 449 | 23,922 | 23.36 | 4,250 | Popup markup |
| `content/content-main.js` | 775 | 23,938 | 23.38 | 5,029 | Headless content script bridge |
| `popup/popup.css` | 1,128 | 21,002 | 20.51 | 3,623 | Popup stylesheet |
| `content/consultation-modal-locator.js` | 655 | 18,711 | 18.27 | 4,921 | Consultation DOM locator |
| `shared/muc-a-domain.js` | 605 | 18,224 | 17.80 | 5,499 | Mục A domain, vitals & payload flattener |
| `content/discharge-modal-locator.js` | 601 | 17,412 | 17.00 | 4,450 | Discharge modal locator |
| `shared/constants.js` | 487 | 16,598 | 16.21 | 4,705 | Shared constants, origins, message types |
| `shared/discharge-domain.js` | 517 | 16,603 | 16.21 | 4,633 | Discharge autofill domain & formatter |
| `content/discharge-autofill-engine.js` | 546 | 15,809 | 15.44 | 4,480 | Discharge DOM autofill engine |
| `shared/discharge-settings.js` | 459 | 15,204 | 14.85 | 3,168 | Settings & legend persistence |
| `background/muc-a-service.js` | 465 | 14,008 | 13.68 | 4,091 | Mục A SW orchestrator |
| `content/discharge-conflict-modal.js` | 387 | 9,691 | 9.46 | 3,109 | Shadow DOM conflict resolution modal |
| `background/session-catalog-cache.js` | 236 | 6,874 | 6.71 | 2,135 | 2-tier RAM + session cache |
| `shared/url-parser.js` | 201 | 6,035 | 5.89 | 1,624 | Route & origin parser |
| `shared/his-parser.js` | 194 | 5,745 | 5.61 | 2,180 | Surgery XML & staff directory parser |
| `shared/jwt-decoder.js` | 193 | 5,312 | 5.19 | 1,924 | Base64URL/UTF-8 JWT decoder |
| `content/clipboard.js` | 56 | 1,663 | 1.62 | 748 | Clipboard helper (used only by Popup) |
| `background/service-worker.js` | 19 | 693 | 0.68 | 417 | MV3 SW listener registration |
| `content/content.js` | 8 | 276 | 0.27 | 217 | MV3 dynamic ESM content loader |

### 3.3 Entry-Point & Lazy-Graph Transitive Closures

| Entry Point / Graph | Load Timing | Modules | Raw Source (KB) | Sum Gzip (KB) | Notes / Waste Observed |
|---|---|---:|---:|---:|---|
| `background/service-worker.js` | Every SW cold wake-up | 20 | **658.98** | 146.60 | Full SW graph parsed even for `webRequest.onSendHeaders`-only wakeups; contains 5 circular import cycles through `his-api-service.js`. |
| `popup/popup.js` | Every Popup open | 8 | **258.96** | 59.37 | Sits right at `<= 8` module / `< 260 KB` budget; pulls `discharge-domain.js` + `his-parser.js` (**21.82 KB** unused). |
| `content/content.js` | Idle on matching HIS page | 1 | **0.27** | 0.21 | Minimal IIFE bootstrapper. |
| `content/content-main.js` | Idle on matching HIS page | 6 | **82.15** | 20.84 | Eagerly pulls `discharge-domain.js` (`Intl.DateTimeFormat`), `his-parser.js`, `discharge-settings.js`. |
| Discharge lazy graph | First `AUTOFILL_DISCHARGE` | 7 (4 net new) | **110.98** (72.95 net) | 30.79 | Reuses `constants.js`, `discharge-domain.js`, `his-parser.js` from `content-main.js`. |
| Consultation lazy graph | First `RUN_CONSULTATION_AUTOFILL_FROM_POPUP` | 10 (7 net new) | **264.50** (226.47 net) | 65.75 | Pulls `cover-sheet-domain.js` (36.77 KB) + `ui-helpers.js` (60.87 KB) = **97.64 KB (43.1%)** unused code. |

---

## 4. Cold ESM Import Latency (Node.js v22.14.0, 5 Isolated Processes Each)

| Import Target | Median (ms) | Mean (ms) | Individual Runs (ms) |
|---|---:|---:|---|
| `constants.js` only | **2.20** | 2.16 | `[2.0, 2.1, 2.2, 2.2, 2.2]` |
| `url-parser.js` only | **2.67** | 3.01 | `[2.6, 2.7, 2.7, 2.7, 4.4]` |
| `ui-helpers.js` only | **3.09** | 3.25 | `[3.0, 3.1, 3.1, 3.4, 3.7]` |
| `discharge-domain.js` (top-level `Intl.DateTimeFormat`) | **12.46** | 12.54 | `[12.2, 12.4, 12.5, 12.8, 12.9]` |
| `content-main.js` closure (6 modules, 82.15 KB) | **13.04** | 13.52 | `[12.7, 12.7, 13.0, 14.0, 15.2]` |
| `discharge-autofill` lazy graph (7 modules, 110.98 KB) | **15.18** | 15.28 | `[13.8, 14.8, 15.2, 15.2, 17.4]` |
| `popup.js` closure (8 modules, 258.96 KB) | **17.08** | 16.75 | `[15.4, 15.8, 17.1, 17.4, 18.1]` |
| `consultation-autofill` lazy graph (10 modules, 264.50 KB) | **19.85** | 19.43 | `[17.9, 19.2, 19.8, 20.0, 20.2]` |
| `service-worker.js` closure (20 modules, 658.98 KB) | **27.09** | 26.69 | `[25.7, 26.2, 27.1, 27.2, 27.3]` |

*Observation:* Note the jump from `constants.js` (`2.20 ms`) / `url-parser.js` (`2.67 ms`) to `discharge-domain.js` (`12.46 ms`)—module-top-level `Intl.DateTimeFormat` + transitive imports dominate `content-main.js` cold-load cost (`13.04 ms`).

---

## 5. CPU, Algorithmic & Contention Benchmarks (Node.js v22.14.0, 5 Runs Each)

### 5.1 Baseline Measurements on Current Code

| Operation & Workload | Iterations/Run | Median Batch (ms) | Mean Batch (ms) | Time / Op | Key Finding Ref |
|---|---:|---:|---:|---:|---|
| `url-parser`: `resolveHisOriginContext` (full URL) | 10,000 | 6.08 | 7.22 | **0.61 µs** | PERF-012 |
| `url-parser`: `resolveHisOriginContext` (origin string) | 10,000 | 5.06 | 5.12 | **0.51 µs** | PERF-012 |
| `jwt-decoder`: `decodeJwtSigner` (uncached, realistic JWT) | 5,000 | 43.64 | 45.51 | **8.73 µs** | PERF-011 |
| `his-parser`: `parseSurgeryXmlPayload` (150 KB, tag at start) | 1,000 | 0.85 | 0.89 | **0.85 µs** | PERF-032 |
| `his-parser`: `parseSurgeryXmlPayload` (200 KB, tag at end) | 500 | 5.80 | 5.83 | **11.60 µs** | PERF-032 |
| `his-parser`: `normalizeStaffDirectory` (1,500 rows) | 200 | 20.25 | 20.69 | **101.25 µs** | Baseline (O(N) Set) |
| `consultation-domain`: `resolveConsultationStaff` (1,500 rows) | 200 | 5.92 | 5.90 | **29.58 µs** | PERF-024 |
| `consultation-domain`: `resolveP205Level2Signer` ×100 (chair hit at idx 299) | 20 | 3.24 | 4.99 | **161.91 µs/batch** | PERF-010 |
| `consultation-domain`: `resolveP205Level2Signer` ×100 (fallback to settings) | 20 | 33.06 | 33.16 | **1,652.81 µs/batch** | PERF-010 |
| `muc-a-domain`: PUT + flatten + `trinh-ky` (real 26.8 KB fixture) | 200 | 82.47 | 82.56 | **412.37 µs** | PERF-014 |
| `preop-domain`: P088 patch + merge + `trinh-ky` (real 17.2 KB fixture) | 200 | 14.07 | 14.13 | **70.35 µs** | PERF-014 |
| `cover-sheet-domain`: P478 L1 + L2 `trinh-ky` (real fixture) | 200 | 5.63 | 6.55 | **28.16 µs** | PERF-014 |
| `cover-sheet-domain`: Mục B flatten + `trinh-ky` (real fixture) | 200 | 6.73 | 7.36 | **33.65 µs** | PERF-014 |
| `referral-domain`: `extractFourFormStatuses` (real 10-group fixture) | 500 | 1.50 | 1.66 | **3.00 µs** | PERF-015 |
| `referral-domain`: `extractFourFormStatuses` (scaled 80-group payload) | 500 | 1.33 | 1.32 | **2.66 µs** | PERF-015 |
| `popup.js`: `prepareStaffCatalog` (1,500 rows) | 100 | 259.59 | 260.18 | **2,595.90 µs** | Info (1500× NFD) |
| `popup.js`: `filterStaffOptions` (1,500 rows, query `'nguy'`) | 500 | 13.92 | 14.08 | **27.83 µs** | Baseline |
| `ui-helpers`: `sanitizeP205L2Queue` (100 items) | 200 | 1.20 | 1.24 | **6.02 µs** | PERF-029 |
| `ui-helpers`: `removeP205L2QueueItem` ×100 sequential pops | 5 | 0.17 | 0.20 | **34.61 µs/100-pops** | PERF-029 |
| `ui-helpers`: `upsertMucADraftMap` (50-entry LRU) | 500 | 4.21 | 4.42 | **8.42 µs** | PERF-023 |
| `antd-helpers`: `matchSelectOption` (26 opts, coded hit) | 2,000 | 16.23 | 16.18 | **8.11 µs** | PERF-003 |
| `antd-helpers`: `matchSelectOption` (26 opts, miss × 72 polls) | 20 | 225.56 | 227.37 | **11,277.97 µs** | PERF-003 |

### 5.2 Simulated DOM Amplification & Lock Contention Measurements

1. **Top-Down `.textContent` Amplification (`PERF-004`):**  
   On a synthetic 1,093-node depth-6 tree (`makeMockTree(6, 3)` where `visitedCount = 1,092` due to pruning 0 non-root nodes after root):
   - `textContent` getter invocations: **`6,015`** (`5.51×` visited nodes)
   - Total characters concatenated across `.textContent` reads: **`581,742`** characters
   - Pure JS traversal median (50 iterations): **`84.11 ms`** (`1,682.16 µs` per scan) — in live Blink, each ancestor `.textContent` access walks descendant C++ text nodes and allocates temporary DOM strings.
2. **Coarse Global Pre-op Lock Contention (`PERF-008`):**  
   5 concurrent `runWithPreopStorageLock(fakeStorage, ...)` calls simulating `5 ms` async `chrome.storage.session` operations across 5 unrelated patients:
   - Observed elapsed wall-clock time: **`27.02 ms`** (**5.4×** the `~5 ms` ideal parallel duration with per-key locking).

### 5.3 In-Memory Prototype Optimization Comparisons (Node.js v22.14.0, 5 Runs Each)

These comparisons were executed in an isolated inline Node script without modifying repository files to quantify expected CPU improvements for targeted hotspots:

| Hotspot | Baseline Time/Op | Prototype Optimization | Optimized Time/Op | Measured Speedup |
|---|---:|---|---:|---:|
| `resolveHisOriginContext` (origin string, 20k iters) | `0.484 µs` | `Map` exact-match fast-path | `0.019 µs` | **25.5× faster** (`-96.1%`) |
| `resolveHisOriginContext` (full URL, 20k iters) | `0.482 µs` | Origin-prefix fast-path | `0.127 µs` | **3.8× faster** (`-73.7%`) |
| `decodeJwtSigner` (uncached, 5k iters) | `7.362 µs` | Hoisted `TextDecoder` + `charCodeAt` loop | `1.730 µs` | **4.25× faster** (`-76.5%`) |
| `parseSurgeryXmlPayload` (200 KB tail XML, 1k iters) | `11.731 µs` | `indexOf` slice without full-string `.trim()` | `3.501 µs` | **3.35× faster** (`-70.2%`) |
| `matchSelectOption` (26 opts, miss × 72 polls, 20 iters) | `10,564.54 µs` | Per-option `label`/`folded` caching per poll | `1,699.40 µs` | **6.2× faster** (`-83.9%`) |
| `resolveP205Level2Signer` ×100 (fallback, 20 iters) | `1,677.80 µs/batch` | Pre-indexed `Map` (`byId`, `byCode`) | `49.71 µs/batch` | **33.8× faster** (`-97.0%`) |

---

## 6. Storage Payload & Network Workflow Baselines

### 6.1 Measured JSON Storage Payload Sizes

| Storage Key | Scope | Representative Workload | Measured JSON Size | Eviction / Write Frequency |
|---|---|---|---:|---|
| `hisStaffCatalog::*` | `session` | 1,500 normalized staff rows | **243,781 B** (~238 KB) | 15m TTL; default key evicted on 401 |
| `hisPermCatalog::*::3` / `2202` | `session` | 300 unprojected rows (2202 sample); ID 3 can exceed 1,500 rows | **71,591 B** (~70 KB; est. 350+ KB for ID 3) | 15m TTL; **survives 401 after SW restart** |
| `hisP205L2Queue::*` | `local` | 100 queued patients (max) | **34,191 B** (~33.4 KB) | 14-day TTL / max 100; rewritten per batch item |
| `hisMucADrafts` | `local` | 50 patient drafts (LRU-50 max) | **20,791 B** (~20.3 KB) | LRU-50; entire blob rewritten on every 400 ms save |
| `hisPreopPipeline::*` | `session` | Single patient state | **190 B** | **No TTL / no cap (unbounded per session)** |

### 6.2 Observed Network Round-Trip (RTT) Waves per Workflow

| Workflow | Current Sequential RTT Waves | Current Total HTTP Calls | Redundant / Parallelizable Waves Identified |
|---|---:|---:|---|
| **Cover Sheet `GET_COVER_SHEET_STATUS`** | 1–2 | 1–2 | `200` + `201` serialized when Mục A/B absent or under `201` |
| **Cover Sheet `ASSIGN_COVER_SHEET_SIGNER` (L1+L2+Mục B)** | **11–14** | 11–14 | `loadDischargeSettings` + `KCV 2202` + `GET to-bia` serialized; `200`->`201` fallback twice |
| **Referral / Discharge 4-Forms (`SIGN_*_FOUR_FORMS`)** | **10–12** | 12–15 | `loadDischargeSettings` serialized; unused `GET /noi-tru` in `fetchFourFormContext` |
| **Director 2-Forms (`SIGN_DIRECTOR_TWO_FORMS`)** | **4–5** | 4–6 | `loadDischargeSettings` -> `KCV 2202` -> `GET /phieu-in` serialized (3->1 wave) |
| **Mục A (`AUTO_FILL_AND_SIGN_MUC_A`)** | **5–7** | 5–7 | `200`->`201` sequential fallback twice (+2 RTTs when P123 in `201`) + 5 `await`ed broadcasts |
| **Consultation `GET_CONSULTATION_CONTEXT`** | **1–4** | 2–5 | `fetchStaffDirectory` waits behind `noi-tru` / `dot-dieu-tri` |
| **Consultation `SIGN_CONSULTATION_EXTRACT`** | **5–8** | 6–10 | `GET /nb-bien-ban-hoi-chan/{id}` fetched twice; `addP205L2QueueItem` blocks sign return |
| **Pre-op `RUN_PREOP_CARE_LEVEL2`** | **4** | 6 | Unused `GET /ton-tai-to-dieu-tri` awaited before `POST /nb-to-dieu-tri` |
| **Pre-op `RUN_PREOP_MEDICINE`** | **11** (+1–2 sub) | 15 (+1–2) | Re-fetches `noi-tru`; `existingDrugs` waits behind `kho-thiet-lap-chon-kho` |
| **Pre-op `RUN_PREOP_CEMENT` (from IDLE)** | **14** | 19 | Inherits `ton-tai-to-dieu-tri` + `existingDrugs` serialization |
| **Pre-op `RUN_PREOP_MEAL` (from IDLE)** | **13** | 15 | `GET /nb-dv-suat-an` -> `GET /dm-dv-ky-thuat` serialized; `GET /phieu-in` -> `GET /to-dieu-tri` serialized |
| **Popup Tab 1 Startup (default inpatient)** | **3** SW phases | 4 SW RPCs + 2 `storage.get` + 1 `tabs.query` | Includes hidden Tab 2 `GET_P205_L2_QUEUE_STATE` + unbatched `MUC_A_DRAFTS` |
| **Popup Tab 2 Startup (inpatient consultation)** | **4–5** SW phases | 6–7 SW RPCs + 2 `storage.get` + 1 `tabs.query` | `GET_PATIENT_ADDRESS` deferred to Wave 5 after all 4 Tab 2 RPCs |

---

## 7. Reproducible Browser Instrumentation Plan (Chrome DevTools)

Because live Chrome traces were unavailable in this CLI audit, execute the following protocol after building `extension/dist/` (`npm --prefix extension ci && npm --prefix extension run build`):

1. **Service Worker Cold Wake-Up & Memory Trace (`chrome://serviceworker-internals` + SW DevTools):**
   - Close SW DevTools after attaching initial profiler or record via `chrome://tracing` (`v8`, `devtools.timeline`, `blink`, `net`), terminate the SW, press `F5` on `https://his.vduh.org`, and measure: (a) cold SW script parse/eval duration on `webRequest.onSendHeaders`, (b) `chrome.storage.session.getBytesInUse()` before and after 20 patient visits + Pre-op flows, and (c) heap size before/after 401 eviction.
2. **Popup First-Render & Interaction Trace (Popup Inspect -> Performance + Network):**
   - Right-click extension icon -> **Inspect popup** -> record Performance + Memory snapshot -> reload popup on both a Tab 1 inpatient URL and Tab 2 consultation URL. Verify total IPC waterfall (`< 2` waves post-auth), zero Tab 2 requests on Tab 1 load, and DOM node count (`#p205-l2-queue-list`, `#settings-section` `<option>` nodes).
   - Run a 20+ item P205 L2 batch with Popup open and capture a 5-second Performance trace + JS heap allocation timeline to verify zero 100-row DOM teardown spikes per progress tick.
3. **Content Script Autofill & Forced-Layout Trace (HIS Page DevTools -> Performance):**
   - Open Discharge modal and Consultation modal on a real HIS record, start Performance recording, trigger `Điền thông tin Ra viện` and `Điền thông tin Hội chẩn` (including surgical swap), and inspect: (a) **Recalculate Style** / **Layout** purple bars inside 25 ms `setTimeout` dropdown tasks, (b) `buildLabelIndex` / `findConsultationContainer` main-thread task duration, and (c) detached DOM nodes in Memory Heap Snapshot after closing modals and navigating via Browser Back/Forward (`bfcache`).
