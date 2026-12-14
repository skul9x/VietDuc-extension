# Performance Audit — Detailed Findings

**Target:** HIS Surgery & Diagnosis Quick-View (`extension/`, Chrome Manifest V3, v5.14)  
**Audit Date:** 2026-12-14  
**Classification:** **0 P0** | **12 P1** | **16 P2** | **6 P3** | **1 INFO** (35 total items)

---

## Table of Contents
- [P1 — High-Impact Bottlenecks (`PERF-001` to `PERF-012`)](#p1--high-impact-bottlenecks)
- [P2 — Moderate Performance Issues (`PERF-013` to `PERF-028`)](#p2--moderate-performance-issues)
- [P3 — Minor Optimization Opportunities (`PERF-029` to `PERF-034`)](#p3--minor-optimization-opportunities)
- [INFO — Architectural & Hygiene Observations (`PERF-035`)](#info--architectural--hygiene-observations)

---

## P1 — High-Impact Bottlenecks

### PERF-001
- **id:** `PERF-001`
- **title:** Excessive Sequential Network Waterfalls & Redundant/Unused HTTP Requests Across Clinical Workflows
- **severity:** `P1`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/background/preop-service.js` (`L869-888`, `L1029`, `L2074`, `L2105-2112`, `L2416-2443`, `L2638-2880`, `L2890-3251`)
  - `extension/src/background/muc-a-service.js` (`L135-145`, `L299-309`)
  - `extension/src/background/cover-sheet-service.js` (`L434-495`, `L656-727`, `L948-990`, `L1340-1648`)
  - `extension/src/background/referral-service.js` (`L184-219`, `L742-757`, `L1387-1425`)
  - `extension/src/background/consultation-service.js` (`L262`, `L344-439`, `L696-744`, `L908-933`, `L1200-1271`)
- **execution_path:** End-to-end Service Worker RPC orchestrators triggered by Popup buttons (`ASSIGN_COVER_SHEET_SIGNER`, `SIGN_REFERRAL_FOUR_FORMS`, `SIGN_DISCHARGE_FOUR_FORMS`, `SIGN_DIRECTOR_TWO_FORMS`, `AUTO_FILL_AND_SIGN_MUC_A`, `GET_CONSULTATION_CONTEXT`, `SIGN_CONSULTATION_EXTRACT`, `RUN_PREOP_*`).
- **root_cause:**
  1. **Discarded HTTP request (`preop-service.js:L869-888`):** `createNewTreatmentSheet()` sequentially awaits `GET /api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri`, checks only `AUTH_ERROR_CODES`, and never reads `existsRes.data` before `POST /nb-to-dieu-tri` (`L906`), adding +1 sequential RTT to Care Level 2, Cement, and Meal creation.
  2. **Mục A double `200` -> `201` fallback (`muc-a-service.js:L135-145, L299-309`; `cover-sheet-service.js:L434-495`):** `fetchPhieuInWithMucBFallback` always requests `chiDinhTuLoaiDichVu=200` first, then `201` sequentially if `!mucAMeta` (or `!mucBMeta`). Since Mục A runs pre-check and post-check with `includeMucB: false, includeMucA: true`, whenever P123 resides under `201`, Mục A incurs 4 sequential `phieu-in` RTTs instead of 2. Same 2-RTT sequential fallback hits `getCoverSheetStatus` when Mục A/B is absent.
  3. **Serialized independent preconditions:**
     - `cover-sheet-service.js:L948-990`: `loadDischargeSettings()` -> `fetchPermissionCatalogWithCache(2202)` -> `GET /nb-benh-an-to-bia/{id}` run sequentially instead of `Promise.all`.
     - `referral-service.js:L1387-1425`: `loadDischargeSettings()` -> `fetchPermissionCatalogWithCache(2202)` -> `GET /phieu-in` run sequentially.
     - `referral-service.js:L745-748` & `L184`: `loadDischargeSettings()` runs before `fetchFourFormContext()`, and `fetchFourFormContext()` always fetches `GET /noi-tru/{id}` during signing even though signing never uses `patientAddress`.
     - `consultation-service.js:L425`: `fetchStaffDirectory()` waits behind `noiTruRes` (and fallback `dotDieuTriRes`) instead of overlapping once settings confirm `secretaryCode` is empty.
     - `preop-service.js:L2416-2443` & `L2105-2112`: `GET /noi-tru/{id}` is re-fetched 3–4× across Pre-op steps for the same patient; `GET /nb-dv-thuoc/tong-hop` waits behind both `noi-tru` and `kho-thiet-lap-chon-kho`. `runPreopMeal` (`L3020-3092`) serializes `GET /nb-dv-suat-an/tong-hop` before `GET /dm-dv-ky-thuat/tong-hop` and `signTreatmentSheetP088` serializes `GET /phieu-in` before `GET /to-dieu-tri/{id}`.
  4. **Duplicate consultation fetch & blocking enqueue (`consultation-service.js:L262, L737, L910, L1239`):** When signing by `consultationId`, `resolveConsultationPatientId` fetches `GET /nb-bien-ban-hoi-chan/{cid}` and discards `chair`/`maHoSo`/`tenNb`, then `addP205L2QueueItem` fetches the exact same URL again while blocking the L1 sign response.
- **evidence:** Direct inspection of all 5 service orchestrators and network waterfall trace (see `METRICS_AND_BENCHMARKS.md` Section 6.2: `ASSIGN_COVER_SHEET_SIGNER` 11–14 sequential RTTs, `RUN_PREOP_CEMENT` 14 sequential RTTs / 19 HTTP calls, `RUN_PREOP_MEAL` 13 sequential RTTs, `AUTO_FILL_AND_SIGN_MUC_A` 5–7 RTTs).
- **real_world_impact:** Network RTT is the single largest contributor to user-perceived latency on hospital LAN and remote VPN (`his.vduh.org`), making multi-step Pre-op and Cover Sheet operations take several seconds longer than server dependencies require.
- **recommended_fix:**
  1. Remove or overlap `GET /ton-tai-to-dieu-tri` after confirming with HIS backend it has no server-side mutation; query `201` first when `includeMucA && !includeMucB` (or parallelize `200` + `201` when both are needed).
  2. Parallelize independent read groups via `Promise.all` (`loadDischargeSettings` + KCV `2202` + `GET to-bia` / `phieu-in`; `fetchStaffDirectory` with `noiTruRes`; `GET /nb-dv-thuoc/tong-hop` with `kho-thiet-lap-chon-kho`; `GET /nb-dv-suat-an/tong-hop` with `GET /dm-dv-ky-thuat`).
  3. Pass `includeNoiTru: false` when signing 4-forms (`referral-service.js`), pass fetched `noiTru`/consultation metadata across steps, and avoid blocking `SIGN_CONSULTATION_EXTRACT` return on already-available metadata fetches.
- **expected_improvement:** Estimated **2–4 full RTT waves saved** per workflow (~20–35% lower end-to-end wall-clock latency assuming typical 50–300 ms HIS LAN/HTTPS RTTs).
- **regression_risk:** `Medium` (must preserve exact write ordering and existing `v510` mock-order / RTT tests, plus confirm `ton-tai-to-dieu-tri` has no server side effects).
- **validation_method:** Replay all fixture tests in `extension/test/v510-phase-01*.test.mjs` through `v514-phase-04*.test.mjs`, verify wave counts in E2E mocks, and execute live dual-origin QA checklists (`CHECKLIST-v512`, `CHECKLIST-v513`, `CHECKLIST-v514`).

---

### PERF-002
- **id:** `PERF-002`
- **title:** Full 20-Module / 658.98 KB Eager Parse & Evaluation on Every Service Worker Cold Wake-Up
- **severity:** `P1`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/background/service-worker.js` (`L1-19`)
  - `extension/src/background/his-api-service.js` (`L1-50`, `L808-1312`)
  - `extension/src/background/muc-a-service.js` (`L10`)
- **execution_path:** Every MV3 Service Worker cold wake-up (after ~30 s idle timeout), including frequent `chrome.webRequest.onSendHeaders` callbacks triggered by HIS SPA XHR traffic (`${origin}/api/*`).
- **root_cause:** `service-worker.js` imports `his-api-service.js`, which statically imports all 6 feature services (`preop-service.js` 93.25 KB, `consultation-service.js` 60.26 KB, `referral-service.js` 49.75 KB, `cover-sheet-service.js` 48.12 KB, `muc-a-service.js` 13.68 KB, `session-catalog-cache.js` 6.71 KB) and transitively all 12 shared modules (`preop-domain.js` 88.71 KB, `ui-helpers.js` 60.87 KB, etc.). Notably, `muc-a-service.js:L10` imports 60.87 KB `ui-helpers.js` for just two small functions (`buildMucAEditorUrl`, already exported by `cover-sheet-domain.js`, and `formatMucAVitalsSummary`).
- **evidence:** Transitive closure scan recorded **20 modules, 658.98 KB raw source (146.60 KB sum-gzip)** evaluated on every SW boot. Cold Node.js ESM import across 5 isolated processes measured **27.09 ms median** (longest cold startup of any context). Note `v510-phase-01` explicitly budgeted zero dynamic `import()` in `background/` specifically because `build.mjs:L156` bundles `service-worker.js` with `splitting: false` (validating zero runtime relative imports in `dist/src/background/service-worker.js`).
- **real_world_impact:** Every background XHR after a 30 s idle pause wakes the Service Worker and parses/compiles/executes all ~659 KB of JS (and retains all 20 module scopes in SW V8 heap) just to run a 20-line `captureBearerFromHeaders()` check.
- **recommended_fix:** Keep `service-worker.js` single-file bundling or split a tiny top-level `token-capture` fast-path; inside the bundled SW, defer feature module scope/table initialization lazily per domain group (or if Chrome 112+ SW chunked `import()` is intentionally avoided by `v510`/`validateDistBundle`, wrap heavy feature state/tables in lazy initializers and shrink the SW bundle via helper deduplication `PERF-027` + dropping `ui-helpers.js` redundancy in `muc-a-service.js`). *Note:* Dynamic `import()` in SW would require relaxing `validateDistBundle()` (`build.mjs:L86-91`) and `v510-phase-01:L133-144`, whereas V8 lazy-compiled inner functions + bundle deduplication avoid changing `build.mjs` invariants.
- **expected_improvement:** Shrinking eager SW top-level init and deduplicating shared helpers reduces SW cold footprint by an estimated ~15–25% without breaking single-file SW invariants; full lazy chunking (if `validateDistBundle` were updated) would drop token-only wakeups by ~95% (~659 KB -> ~25 KB).
- **regression_risk:** `Low` for helper deduplication / lazy initializers; `Medium-High` if introducing SW dynamic chunks (touches `build.mjs` + `v510` static test invariants).
- **validation_method:** Run `npm --prefix extension run build`, inspect `dist/src/background/service-worker.js` size, run `v510`–`v514` static audits, and measure SW cold start in Chrome DevTools.

---

### PERF-003
- **id:** `PERF-003`
- **title:** Repeated `querySelector`, Unicode NFD Normalization, `getComputedStyle()`, and Read-Only Retries Inside 25 ms Dropdown Polling Loop
- **severity:** `P1`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/content/antd-dom-helpers.js` (`L312-327`, `L574-597`, `L619-720`, `L863-898`)
- **execution_path:** `writeSingleSelectField` / `writeMultiSelectField` -> `resolveOptionAcrossQueries` -> `waitUntil(..., { pollIntervalMs: 25, timeoutMs: 1800 })` -> `getVisibleVirtualOptions` (`L574`) + `matchSelectOption` (`L619`).
- **root_cause:**
  1. `getVisibleVirtualOptions` (`L587`) invokes `isElementVisible(opt, win)` -> `win.getComputedStyle(opt)` on **every** `.ant-select-item-option` element on **every 25 ms tick** while React updates the dropdown DOM. When `.rc-virtual-list .ant-select-item-option` returns `0` elements (empty/loading), `L582` immediately runs a second `querySelectorAll(".ant-select-item-option")`.
  2. `matchSelectOption` (`L619-720`) never memoizes `getOptionLabel(opt)` (which calls `opt.querySelector(".ant-select-item-option-content")` + regex `normalizeDomText`). Across passes 1–6 (`L631, L638, L645, L655, L665, L674, L694, L711, L712`), each option is queried and NFD-normalized (`stripVietnameseDiacritics`) multiple times per poll.
  3. `resolveOptionAcrossQueries` (`L877-895`) checks `!opened.searchInput.readOnly` before typing query `idx > 0`, yet **continues executing `waitUntil` for every subsequent fallback query** on an immutable read-only dropdown, burning the full 1800 ms timeout when an option is missing.
- **evidence:** Pure-JS Node microbenchmark (mock options without Blink C++ `getComputedStyle` overhead) measured **11.28 ms** (`10.56 ms` in comparison harness) for a single 72-poll miss over 26 options. Replacing per-option re-parsing with per-poll cached label/folded metadata dropped pure-JS cost from **10,564.54 µs to 1,699.40 µs (6.2× faster, -83.9%)**. In live Chrome, up to ~1,440 `getComputedStyle()` calls occur per missed dropdown.
- **real_world_impact:** Degraded or unmatched AntD selects freeze/jank the HIS main thread and stall sequential autofill (up to 6–8 selects in Consultation/Discharge) for 2–5+ seconds.
- **recommended_fix:**
  1. In `getVisibleVirtualOptions`, use `isFastElementHidden(opt)` (skipping `getComputedStyle()` per option since `findActiveDropdown` already verified dropdown visibility and `isHiddenListboxAncestor` checks ancestor visibility).
  2. Extract option `{ opt, label, lower, title: null, folded: null }` once per `matchSelectOption()` call (computing `title` and `folded` lazily).
  3. In `resolveOptionAcrossQueries`, break after `idx === 0` if `!opened.searchInput || opened.searchInput.readOnly || opened.searchInput.disabled`.
- **expected_improvement:** **~84% lower pure-JS polling CPU** (measured in Node prototype), elimination of ~1,440 `getComputedStyle()` forced style checks per miss, and up to **1.2–1.5 s saved** per missing option on non-searchable multi-query selects.
- **regression_risk:** `Low` (preserves exact option matching order and code-bound disambiguation; requires care only if HIS hides individual `.ant-select-item-option` nodes exclusively via external CSS class rather than inline style/`aria-hidden`/AntD disabled class).
- **validation_method:** Run `discharge-phase-02`, `v5-phase-04`, and `v510-phase-03` tests plus live Chrome DevTools Performance recording during Discharge/Consultation autofill.

---

### PERF-004
- **id:** `PERF-004`
- **title:** `buildLabelIndex()` & `hasAnyConsultationMarker()` Trigger $O(N \times D)$ Blink `textContent` Serialization on Ancestor Containers
- **severity:** `P1`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/content/antd-dom-helpers.js` (`L214-302`, specifically `L267`)
  - `extension/src/content/consultation-modal-locator.js` (`L74-82`, `L93-161`, `L243-275`, specifically `L126`)
- **execution_path:** `findConsultationContainer()` -> `collectNormalizedLabels()` -> `buildLabelIndex()`; `inspectDischargeModalOccupancy()` -> `buildLabelIndex()`; `waitForConsultationSurgicalSwap()` -> `hasSurgicalSwapMounted()` -> `hasAnyConsultationMarker()`.
- **root_cause:** Both `buildLabelIndex` (`antd-dom-helpers.js:L267`) and `hasAnyConsultationMarker` (`consultation-modal-locator.js:L126`) read `el.textContent` on every visited element top-down before checking `rawText.length <= 200`. In Blink/DOM, reading `el.textContent` on container nodes (`main`, `.ant-form`, `.ant-row`, `doc.body`) recursively concatenates every descendant text node in C++, producing $O(N \times D)$ string allocation. Additionally, `collectNormalizedLabels()` (`consultation-modal-locator.js:L74-82`) builds and discards an entire `exactMap`, `countMatchedMarkers()` (`L147-161`) never short-circuits when `matched.size >= threshold`, and `findConsultationContainer()` falls through to `main` and `doc.body` when no consultation modal is open.
- **evidence:** Simulated 1,093-node depth-6 AntD tree benchmark (`makeMockTree(6, 3)`) recorded **6,015 `textContent` accesses** (`5.51×` visited nodes), **581,742 characters concatenated**, and **1.68 ms** pure-JS cost per call (higher in real Blink C++ DOM).
- **real_world_impact:** Main-thread GC churn and jank when scanning open HIS pages (`findConsultationContainer()` miss) or polling surgical layout swaps (`waitForConsultationSurgicalSwap()`).
- **recommended_fix:**
  1. Replace top-down `el.textContent` reads in `buildLabelIndex` and `hasAnyConsultationMarker` with a **post-order (bottom-up) bounded text accumulator** that sums child text lengths and stops/returns `null` as soon as a subtree exceeds `effectiveMaxLabelLength` (200 chars), ensuring strict $O(N)$ complexity.
  2. Pass `threshold` into `countMatchedMarkers` to short-circuit immediately when met, and skip populating `exactMap`/`foldedMap` when only `texts` (or marker matching) is requested.
- **expected_improvement:** Eliminates `5.5×+` redundant `textContent` walks and multi-KB temporary string allocations on ancestor containers (`O(N * D)` -> strict `O(N)`).
- **regression_risk:** `Low` (post-order concatenation must accurately handle `nodeType === 3` text nodes and stub elements in JSDOM/Node mock tests that only expose `.textContent` without `.childNodes`).
- **validation_method:** Verify stub-DOM compatibility across `discharge-phase-02`, `v5-phase-04`, and `v510-phase-03` tests, plus Chrome DevTools trace on `findConsultationContainer()`.

---

### PERF-005
- **id:** `PERF-005`
- **title:** Hidden Tab 2 RPC & Storage Reads on Tab 1 Startup + Early Tab-Switch Hydration Drop
- **severity:** `P1`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/popup/popup.js` (`L871-895`, `L1760-1814`, `L4009-4011`, `L4207-4247`)
  - `extension/src/popup/popup.html` (`L206-292`)
- **execution_path:** `initPopupApp()` startup on default inpatient routes (Tab 1 `discharge` active) -> `hydrateMucADraft()` (`L4010`) + `hydrateP205L2QueueState()` (`L4208`, awaited inside `tab1Tasks` at `L4245`) -> `ariaTabs.onSelect` (`L871`).
- **root_cause:**
  1. Even though `#panel-consultation` (`#muc-a-section` and `#p205-l2-queue-panel`) is `hidden` on Tab 1 startup, `popup.js:L4207-4208` unconditionally fires `GET_P205_L2_QUEUE_STATE` (even on non-HIS/unauthenticated tabs!) and awaits it inside `tab1Tasks`, sanitizing up to 100 items and building hidden DOM nodes.
  2. `popup.js:L4009-4011` unconditionally fires a separate `chrome.storage.local.get([MUC_A_DRAFTS])` on Tab 1 and calls `syncMucAUI()` (`L1805`) even when `draft === null`.
  3. `startupComplete = true` is assigned **after** `await Promise.allSettled(tab1Tasks)` (`L4246`), unlike Tab 2 which sets it **before** (`L4210`). Clicking Tab 2 while Tab 1 RPCs are in-flight hits `if (!startupComplete) return;` (`L871`), silently dropping Tab 2 hydration.
- **evidence:** Direct inspection of `popup.js:L4009-4011, L4207-4247` and startup IPC timeline (`METRICS_AND_BENCHMARKS.md` Section 6.2: 7 IPCs on Tab 1 startup including hidden Tab 2 work).
- **real_world_impact:** Unnecessary Service Worker wake/IPC + `storage.local` read + hidden DOM construction on every Tab 1 popup open, plus broken Tab 2 hydration when users switch tabs quickly (<1 s after opening popup).
- **recommended_fix:** Defer `hydrateP205L2QueueState()` (via `p205QueueLazyLoaded` flag) and `hydrateMucADraft()` until Tab 2 is active (or batch `MUC_A_DRAFTS` with `loadPopupLocalPreferences` when Tab 2 starts active), and set `startupComplete = true` before `await Promise.allSettled(tab1Tasks)`.
- **expected_improvement:** Eliminates **1 SW RPC + 1 `storage.local.get` IPC + up to 100 hidden DOM rows** from every Tab 1 startup and prevents silent Tab 2 hydration misses.
- **regression_risk:** `Low` (Tab 2 badge/list only need to populate when Tab 2 is active or clicked; note `v514-phase-03` tests should be checked for Tab 1 queue assertions if any).
- **validation_method:** Run `v510-phase-02` and `v514-phase-03` tests and inspect Popup startup network/IPC calls on Tab 1 vs Tab 2.

---

### PERF-006
- **id:** `PERF-006`
- **title:** Full 100-Row DOM Teardown/Rebuild & Per-Row Closure Allocation in `renderP205L2QueueList()` on Every Storage Event
- **severity:** `P1`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/popup/popup.js` (`L1474-1564`, `L3881-3906`)
  - `extension/src/shared/ui-helpers.js` (`L1685`)
- **execution_path:** Batch progress write (`hisP205L2Batch::*` or `hisP205L2Queue::*`) -> `chrome.storage.onChanged` -> `onP205QueueStorageChanged` (`L3882`) -> `syncP205L2QueueUI()` (`L1540`) -> `renderP205L2QueueList()` (`L1474`).
- **root_cause:**
  1. `renderP205L2QueueList()` runs `clearElement(p205L2QueueListEl)` (`while (firstChild) removeChild`), destroys up to 100 rows (~800 DOM elements), rebuilds all rows, and allocates up to **100 per-row click closures** (`L1528-1530`) on every update.
  2. `onP205QueueStorageChanged` sets `touched = true` even when only `batchKey` changed, triggering a full 100-row list rebuild and `syncConsultationExtractUI()`, even when **Tab 2 is hidden**.
  3. `sanitizeP205L2BatchState` is redundantly executed 3× per batch tick (`L3898`, `renderP205BatchSnapshotStatus`, and `computeP205L2QueueDisplay` at `ui-helpers.js:L1685`).
- **evidence:** Direct inspection of `popup.js:L1474-1564, L3881-3906`. With `P205_L2_QUEUE_MAX_ENTRIES = 100`, a 100-item batch triggers 100+ full list reconstructions (~80,000 DOM node creations/removals + 10,000 closures).
- **real_world_impact:** Resets scroll position of `#p205-l2-queue-list`, drops button focus during batch runs, and causes main-thread UI stutter/GC churn while watching batch progress.
- **recommended_fix:** Use single delegated `click` handling on `p205L2QueueListEl` (`data-consultation-id`), separate batch header updates from list row updates (patching only changed rows by key/index or disabling remove buttons via parent state), defer DOM rendering while Tab 2 is hidden until tab switch, and use `replaceChildren(fragment)`.
- **expected_improvement:** **>90% reduction in DOM mutations and zero closure churn** during P205 batch execution; preserves scroll & focus.
- **regression_risk:** `Low` (preserves exact DOM structure, `aria-label`, and status badge classes).
- **validation_method:** Run `v514-phase-03` tests and verify DOM mutation count / scroll preservation during a mock 50-item batch in Chrome DevTools.

---

### PERF-007
- **id:** `PERF-007`
- **title:** Incomplete Post-Restart 401/403 Eviction, Unprojected Raw Catalog Payloads & Unwrapped Blocking `storage.set`
- **severity:** `P1`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/background/session-catalog-cache.js` (`L4-6`, `L42-56`, `L165-176`, `L206-236`)
  - `extension/src/background/cover-sheet-service.js` (`L399-428`)
  - `extension/src/background/preop-service.js` (`L1697-1715`)
  - `extension/src/background/his-api-service.js` (`L233-264`)
- **execution_path:** `fetchPermissionCatalogWithCache` (`dsQuyenKyId=3`, `2202`) & Pre-op `RECEPTION_COUNTER` -> `fetchWithTwoTierCache` -> `storage.set`; 401/403 -> `clearBearerToken` -> `evictOriginCatalogCaches`.
- **root_cause:**
  1. `evictOriginCatalogCaches` (`L206-236`) discovers persisted Tier-2 keys exclusively via RAM `originKeysByStorage` (`L6`). After an SW restart, `originKeysByStorage` is empty, so `clearBearerToken` (`his-api-service.js:L246-262`) only deletes `defaultStaffKey` and **misses** `hisPermCatalog::*::3`, `hisPermCatalog::*::2202`, `hisReceptionCounter::*`, and custom staff queries in `chrome.storage.session`.
  2. Unlike `fetchStaffDirectory` (`normalizeStaffDirectory`), `fetchPermissionCatalogWithCache` and `RECEPTION_COUNTER` cache raw, unprojected HIS records verbatim (`71.6 KB` measured for 300-row `2202` sample; much larger for hospital-wide `dsQuyenKyId=3`).
  3. `await storage.set({ [cacheKey]: cacheEntry })` (`session-catalog-cache.js:L174`) is **unwrapped (no `try/catch`)** and blocks return on serialization IPC. Exceeding the 10 MB `chrome.storage.session` quota aborts a successful clinical HTTP operation.
- **evidence:** Direct inspection of `session-catalog-cache.js:L174, L206-236`, `his-api-service.js:L245-262`, `cover-sheet-service.js:L399-428`, and JSON payload sizing (`71,591 B` for 300 raw KCV rows; `243,781 B` for 1,500 normalized staff rows).
- **real_world_impact:** Risk of `QUOTA_BYTES` workflow failure under multi-origin / multi-user sessions and stale permission/counter caches surviving logout/401 across SW restarts for up to 15 minutes.
- **recommended_fix:** Project permission/counter entries to minimal required fields (`id`, `ma`, `ten`, `taiKhoan`/`active`) before caching; wrap `storage.set` in `try/catch` (non-fatal write-through); on rare `clearBearerToken()` calls, discover keys via `storage.getKeys?.()` (Chrome 130+) or `Object.keys(await storage.get(null))` filtered by origin prefixes.
- **expected_improvement:** Prevents `QUOTA_BYTES` crashes, shrinks permission catalog session footprint by ~50–70%, and guarantees 100% post-restart 401 cache eviction.
- **regression_risk:** `Low` (projection must preserve every field read by `referral-domain.js`, `cover-sheet-domain.js`, `consultation-domain.js`, and `preop-service.js`).
- **validation_method:** Add SW-restart 401 eviction test (fresh WeakMap instance + populated mock `storage`) and quota-error tolerance test in `v510-phase-01`.

---

### PERF-008
- **id:** `PERF-008`
- **title:** Unbounded `hisPreopPipeline::*` Session Key Growth & Coarse Global `preopStorageMutexes` Contention
- **severity:** `P1`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/background/preop-service.js` (`L81`, `L304-393`)
  - `extension/src/shared/preop-domain.js` (`L771-776`)
- **execution_path:** Every `GET_PREOP_PIPELINE_STATE`, `RUN_PREOP_*` step -> `buildPreopSessionKey` -> `runWithPreopStorageLock(storage, ...)` -> `storage.get/set`.
- **root_cause:**
  1. `hisPreopPipeline::${apiOrigin}::${patientId}::${signerNhanVienId}` keys are written to `chrome.storage.session` with **no TTL, no max-entry cap, and no cleanup** anywhere in the codebase.
  2. `runWithPreopStorageLock` (`L304-312`) keys `preopStorageMutexes` by the singleton `storage` object (`chrome.storage.session`), not by `(storage, key)`—serializing unrelated patients, blocking pure reads (`readPreopSessionState` at `L329`), and never deleting settled tail Promises from the map (retaining the last `nextState` in memory).
- **evidence:** Node contention benchmark across 5 concurrent unrelated patients (`5 ms` simulated storage IPC each) took **27.02 ms** (**5.4×** ideal `~5 ms` parallel time). Repo-wide inspection confirmed zero cleanup calls for `hisPreopPipeline::*`.
- **real_world_impact:** Unbounded session storage growth across busy multi-patient hospital shifts (competing for the 10 MB pool alongside catalog caches) and cross-patient serialization when users switch tabs quickly.
- **recommended_fix:** Scope `preopStorageMutexes` per `(storage, key)` with `tail.finally()` self-cleanup (matching `consultation-service.js:L114-125`), let pure reads bypass the lock if no write is pending for that key, and cap `hisPreopPipeline::*` cardinality (e.g. lazy sweep / LRU-100 on writes or TTL pruning on `updatedAt`).
- **expected_improvement:** Eliminates cross-patient lock contention (`5.4×` -> `1×` in 5-patient concurrency) and caps Pre-op session storage usage permanently.
- **regression_risk:** `Low` (`runWithPreopStorageLock` signature in tests passes `(storage, fn)` — keep optional `key` parameter defaulting to `"__default__"` for backwards test compatibility).
- **validation_method:** Update/run `v56-phase-02` and `v59-phase-02` concurrency tests plus multi-patient Pre-op contention test.

---

### PERF-009
- **id:** `PERF-009`
- **title:** Serialized `GET_PATIENT_ADDRESS` Waterfall Blocks Topmost Card on Tab 2 Routes
- **severity:** `P1`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/popup/popup.js` (`L4170-4237`)
  - `extension/src/popup/popup.html` (`L30-40`)
- **execution_path:** `initPopupApp()` Tab 2 (`consultation_create` / `consultation_detail`) branch -> `await Promise.allSettled(tab2Tasks)` (`L4233`) -> `hydrateBackgroundPatientAddress()` (`L4236`).
- **root_cause:** `#patient-address-section` sits at the very top of `#main-view` (visible on both tabs), yet on Tab 2 routes `hydrateBackgroundPatientAddress()` is not launched until *after* all 4 Tab 2 RPCs (`GET_P205_L2_QUEUE_STATE`, `GET_PREOP_PIPELINE_STATE`, `GET_CONSULTATION_STATUS`, `GET_COVER_SHEET_STATUS`) finish—none of which return `patientAddress`.
- **evidence:** Direct inspection of `popup.js:L4209-4237` (4–5 serialized IPC waves on Tab 2 startup; `GET_PATIENT_ADDRESS` sits alone in Wave 5).
- **real_world_impact:** The topmost patient address box stays `"Chưa tải địa chỉ"` with disabled Copy button for an unnecessary extra full RTT wave on every consultation popup open.
- **recommended_fix:** Push `hydrateBackgroundPatientAddress()` into `tab2Tasks` (`Promise.allSettled`) in parallel with the other Tab 2 RPCs (preserving existing `!patientAddress` and `addressFetchSeq` guards).
- **expected_improvement:** Shaves **1 full sequential RTT wave** off Tab 2 time-to-address-ready.
- **regression_risk:** `Low` (`GET_PATIENT_ADDRESS` is a pure read and already guarded by `addressFetchSeq` and `!patientAddress`).
- **validation_method:** Run `v55-phase-02`, `v510-phase-02`, and `v514-phase-03` tests and verify parallel launch in Popup Network trace.

---

### PERF-010
- **id:** `PERF-010`
- **title:** Repeated Full-Catalog Filtering & Linear Scans per Item in `resolveP205Level2Signer()` ($O(M \times K)$)
- **severity:** `P1`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/shared/consultation-domain.js` (`L591-599`, `L1117-1137`, `L1145-1207`)
  - `extension/src/background/consultation-service.js` (`L1684`)
- **execution_path:** `runP205L2BatchSign` item loop (up to 100 items) -> `resolveP205Level2Signer({ recordChair, settings, permissionCatalog })` -> `extractStaffCatalogRows()` -> `findPermissionCatalogMatch()`.
- **root_cause:** For every item in the batch, `resolveP205Level2Signer` allocates a new filtered array via `extractStaffCatalogRows(permissionCatalog)` (`L1150`) and runs up to 3 linear `.find()` scans (`L1120` by ID, `L1128` by code/username, `L1177` for settings fallback), calling `parsePositiveInteger()` and `normalizeOptionalText()?.toLowerCase()` on every row per scan.
- **evidence:** Node benchmark (`resolveP205Level2Signer × 100` against 300 rows with settings fallback) measured **1,652.81 µs/batch** (up to 90,000 redundant normalizations). Pre-indexing into `{ byId, byCode }` `Map`s once before the loop dropped 100 lookups from **1,677.80 µs to 49.71 µs/batch (33.8× faster, -97.0%)**.
- **real_world_impact:** Unnecessary SW CPU burst and GC churn inside large P205 batch signing runs (`<= 100` items), scaling linearly with KCV `2202` catalog size.
- **recommended_fix:** Export `buildPermissionCatalogIndex(permissionCatalog)` returning `{ byId: Map, byCode: Map }` once before the loop in `runP205L2BatchSign` and allow `resolveP205Level2Signer` to accept a pre-built index (or raw catalog).
- **expected_improvement:** **~33× faster** signer resolution across 100-item batches (measured `1,678 µs` -> `50 µs`) and 100× fewer array allocations.
- **regression_risk:** `Low` (must preserve exact priority order: `id` match before `code`/`taiKhoan` match, first-row wins on duplicates).
- **validation_method:** Run `v514-phase-01`, `v514-phase-02`, and `v514-phase-04` tests.

---

### PERF-011
- **id:** `PERF-011`
- **title:** Uncached JWT Decoding with Per-Call `new TextDecoder()` and `Uint8Array.from()` Allocation
- **severity:** `P1`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/shared/jwt-decoder.js` (`L29`, `L59`, `L62`, `L110-193`)
  - `extension/src/background/his-api-service.js` (`L697`), `extension/src/background/cover-sheet-service.js` (`L215`)
- **execution_path:** Every `GET_AUTH_STATUS` and every authenticated workflow calling `readValidatedSigner()` -> `decodeJwtSigner()`.
- **root_cause:** Every decode instantiates a fresh `new TextDecoder("utf-8", { fatal: true })` (`L62`), uses `Uint8Array.from(binary, ch => ch.charCodeAt(0))` (`L59` creating 1-char string allocations + iterator callback per byte), runs two chained regex `.replace()` calls (`L29`), and performs zero memoization across repeated decodes of the exact same clinician JWT string.
- **evidence:** Node benchmark measured **8.73 µs** (`7.36 µs` in comparison harness) per uncached decode; hoisting `TextDecoder` + using a `charCodeAt` `for`-loop dropped uncached cost to **1.73 µs/op (4.25× faster, -76.5%)** before even adding token-level memoization.
- **real_world_impact:** Repeated ICU decoder instantiation and Base64/JSON parsing across every RPC and up to 3× inside nested consultation workflows.
- **recommended_fix:** Hoist a module-level `UTF8_FATAL_DECODER`, replace `Uint8Array.from` with a direct `for` loop, combine Base64URL replacement into one `.replace(/[-_]/g, ...)` pass, and memoize immutable decoded claims (`nhanVienId`, `userName`, `fullName`, `exp`, `displayLabel`) in a bounded LRU/Map (`max 4` entries) keyed by stripped JWT string (computing `isExpired` fresh against `nowMs` + `clockSkewMs` per call).
- **expected_improvement:** **4.25× faster** cold decode (`-76.5%` CPU) and near-O(1) (~0.1 µs) warm hits.
- **regression_risk:** `Low` (`isExpired` must still be computed dynamically per call using caller's `nowMs`/`clockSkewMs`; cache must stay bounded).
- **validation_method:** Run `cover-sheet-phase-01` and `v511-phase-01` JWT tests.

---

### PERF-012
- **id:** `PERF-012`
- **title:** Unconditional `new URL()` Allocation & Linear Origin Scanning on Every `webRequest` and IPC Call
- **severity:** `P1`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/shared/url-parser.js` (`L19-36`, `L64-75`, `L84-94`, `L109-118`)
  - `extension/src/background/his-api-service.js` (`L66-72`, `L176`, `L287`, `L626-645`, `L676`)
  - `extension/src/background/cover-sheet-service.js` (`L93-114`, `L209`, `L265-267`)
  - `extension/src/content/content-main.js` (`L139-140`)
- **execution_path:** Every `chrome.webRequest.onSendHeaders` callback (`service-worker.js:L11`), every `chrome.runtime.onMessage` dispatch (`his-api-service.js:L823, L832`), every `requestHisApi`, and every `getCurrentRouteContext()` call.
- **root_cause:** `parseHttpUrl()` trims the input twice (`L20`, `L26`) and always allocates a `new URL(...)` object + linearly searches `HIS_ORIGIN_PAIRS`, even when callers pass one of the 4 canonical origin strings (`http://10.212.1.100:2320`, `:2301`, `https://his.vduh.org`, `https://api-his.vduh.org`) or a full `/api/...` URL. `captureBearerFromHeaders` -> `writeBearerToken` parses the origin twice (`L287`, `L176`), and `content-main.js:L139-140` calls both `parseHisRoute(url)` and `resolveHisOriginContext(url)` back-to-back.
- **evidence:** Node benchmark measured `0.484 µs/op` (`origin`) and `0.482 µs/op` (`full URL`). In-memory prototype `Map` + prefix fast-path achieved **0.019 µs/op (25.5× faster, -96.1%)** for origin strings and **0.127 µs/op (3.8× faster, -73.7%)** for full URLs with zero `URL` allocations.
- **real_world_impact:** Hundreds of unnecessary `URL` object allocations per minute during active HIS SPA browsing (`webRequest.onSendHeaders`) and 8–25 redundant `URL` parses per workflow.
- **recommended_fix:** Build a module-level `ORIGIN_PAIR_BY_ORIGIN = new Map(...)` for exact origin hits, plus boundary-checked origin prefix matching (falling back to `new URL()` only on unknown inputs or strings containing `@`/credentials), and cache `originCtx` in `content-main.js` from `parseHisRoute()`.
- **expected_improvement:** **25.5× faster** on canonical origin lookups and **3.8× faster** on HIS API URLs, eliminating hot-path `URL` GC pressure.
- **regression_risk:** `Low` (must still reject userinfo URLs like `https://user@his.vduh.org` and non-boundary prefixes like `https://his.vduh.org.evil.com` — e.g. fallback to `new URL()` whenever `@` is present or next char is not `/`, `?`, `#`, or end-of-string).
- **validation_method:** Run `v5-phase-01`, `v511-phase-01`, `v514-phase-01`, and `phase-01-parsers` URL security tests.

---

## P2 — Moderate Performance Issues

### PERF-013
- **id:** `PERF-013`
- **title:** `readBearerToken()` Ignores Warm `tokenCacheByStorage` & Nested Consultation Flows Repeat Auth/Token IPCs
- **severity:** `P2`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/background/his-api-service.js` (`L54`, `L140-163`, `L188-191`)
  - `extension/src/background/consultation-service.js` (`L257`, `L314`, `L499`, `L687`, `L737`, `L767`)
- **execution_path:** Every `readValidatedSigner()` / `readBearerToken()` call across background services; specifically nested calls inside `getConsultationContext()` and `executeSignConsultationExtract()`.
- **root_cause:** `readBearerToken()` populates `tokenCacheByStorage` (`L157`) and `writeBearerToken()` fast-paths off it (`L189`), but `readBearerToken()` itself never reads `tokenCacheByStorage`—always awaiting `storage.get(keysToRead)` (`L152`). Furthermore, `consultation-service.js` calls `readValidatedSigner` 2–3× inside a single RPC (`L314` -> `L257`, `L687` -> `L257` -> `L499`), repeating `storage.session.get` IPCs and JWT decodes.
- **evidence:** Direct inspection of `his-api-service.js:L140-163` and `consultation-service.js` call sites.
- **real_world_impact:** Redundant `chrome.storage.session.get` IPC round-trips on every background workflow (2–3× in consultation flows).
- **recommended_fix:** Pass already-validated `{ bearerToken, signer }` down into internal consultation helpers (`resolveConsultationPatientId`, `getConsultationExtractStatus`), and optionally cache token reads in `tokenCacheByStorage` invalidated by `clearBearerToken` and `chrome.storage.onChanged` (being careful not to break tests that mutate mock `storage` directly without `writeBearerToken`).
- **expected_improvement:** Eliminates 1–2 redundant `storage.session.get` IPCs per consultation call and 1 IPC per warm SW request.
- **regression_risk:** `Medium` for `readBearerToken()` caching (unit tests that pre-populate a mock `storage` object directly across separate calls without `writeBearerToken` could hit stale RAM if `storage` doesn't emit `onChanged`; passing `{ bearerToken, signer }` down internal call trees is `Low` risk).
- **validation_method:** Run `v5-phase-03`, `v514-phase-02`, and `cover-sheet-phase-02` test suites.

---

### PERF-014
- **id:** `PERF-014`
- **title:** 2×–4× Redundant Deep-Cloning (`structuredClone` / Recursive Walk) in P478, P116, P123 & P088 Signing Pipelines
- **severity:** `P2`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/shared/cover-sheet-domain.js` (`L451`, `L570-602`, `L613-633`, `L698-724`, `L1102-1202`)
  - `extension/src/shared/muc-a-domain.js` (`L452-501`, `L520-605`)
  - `extension/src/shared/preop-domain.js` (`L2729-2923`)
  - `extension/src/background/cover-sheet-service.js` (`L1293-1298`), `muc-a-service.js` (`L267-273`), `preop-service.js` (`L1142, L1182, L1184`)
- **execution_path:** Cover Sheet P478 L1+L2, Mục B (P116), Mục A (P123), and Pre-op P088 signing payload builders right before `JSON.stringify()`.
- **root_cause:**
  1. **Mục A (`muc-a-domain.js:L520-605`):** `flattenMucADuLieu()` walks `Object.entries` twice, deep-cloning every key and nested property, re-cloning `duLieu1`, and then `buildMucATrinhKyPayload()` deep-clones the entire ~2×-expanded flattened object *again* (`L591`) right before `JSON.stringify()` (`muc-a-service.js:L285`). Same pattern occurs in **Mục B (`cover-sheet-domain.js:L1133-1202`)** and **P478 (`L613-633, L698-724`)** (`flattenCoverSheetLevel2DuLieu` calls `structuredClone` once per top-level key at `L708`).
  2. **P088 (`preop-domain.js:L2729-2923`):** Sequentially deep-clones the treatment sheet **4×** (`buildP088PreSignPatchPayload` -> `mergeP088PatchedSheet` -> `buildP088TrinhKyPayload(patchedSheet)`), plus deep-clones `editorData.dsToDieuTri` (`L2902`) only to immediately overwrite `dsToDieuTri` at `L2916`.
- **evidence:** Node real-fixture benchmarks measured **412.37 µs** per Mục A PUT+flatten+`trinh-ky` on the 26.8 KB `muc-a-603797` fixture, **70.35 µs** per P088 patch+merge+`trinh-ky` on the 17.2 KB `preop-597314` fixture, **33.65 µs** for Mục B, and **28.16 µs** for P478 L1+L2.
- **real_world_impact:** Unnecessary peak allocation and CPU work on large clinical EMR JSON records immediately prior to `JSON.stringify()`.
- **recommended_fix:** Skip `structuredClone` on primitive child properties during flattening, pass already-owned `duLieu` directly into internal `build*TrinhKyPayload` calls (or add `{ cloneInput = false }` for background services), and avoid cloning `editorData.dsToDieuTri` in `buildP088TrinhKyPayload`.
- **expected_improvement:** ~50–65% fewer object allocations and ~40–55% CPU reduction in EMR payload assembly (verified non-mutating contracts preserved).
- **regression_risk:** `Low` (public callers keeping `cloneInput = true` default preserve full immutability guarantees tested in domain specs).
- **validation_method:** Run `cover-sheet-phase-01`, `v5-phase-02`, `v56-phase-01`, `v512-phase-01`, and `v513-phase-01` tests.

---

### PERF-015
- **id:** `PERF-015`
- **title:** 5× `phieuInPayload.data` Scans, Double `cloneJsonSafe()`, Double Signature Checks & Unnecessary `.sort()` in 4-Form Status Extraction
- **severity:** `P2`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/shared/referral-domain.js` (`L666-687`, `L941-1037`, `L1067-1112`, `L1188-1295`)
- **execution_path:** `GET_REFERRAL_STATUS` and pre/post-sign checks in `referral-service.js` (`L231, L375, L1430, L1568`).
- **root_cause:** `selectModeForms()` (`L1072-1109`) iterates over up to 5 specs filtering `phieuInPayload.data` 5 separate times and deep-clones every matched `dsSoPhieu` entry (`L1098`), then `extractFourFormStatuses()` (`L1217, L1239`) clones those entries a **2nd time** and checks `isFormEntrySigned()` **twice per item** for `multiItem` forms (`L1227-1228`). `pickNewestEntry()` (`L682-687`) runs a 3-array `.map().sort()[0]` just to pick the newest item, and `extractDirectorTwoFormStatus()` (`L941-1037`) searches `entry.dsChuKy` 4× per item plus 3 redundant `.filter().length` passes (`L1019-1025`).
- **evidence:** Direct source inspection; current benchmark took `3.00 µs` on the minimal 10-group `ki-4-to-587722` fixture (small in test data, scales linearly with multi-dozen `P025`/`P060` prescriptions and `phieu-in` groups).
- **real_world_impact:** Redundant cloning and multi-pass array scanning on long-stay patients with large `phieu-in` arrays and many `P025` prescriptions.
- **recommended_fix:** Index `phieuInPayload.data` in a single pass against spec code/ID maps, replace `pickNewestEntry` with an $O(N)$ max-scan, partition `signedItems`/`unsignedItems` in a single loop without re-cloning, and reuse `level1Entry`/`level2Raw` + loop counters in `extractDirectorTwoFormStatus`.
- **expected_improvement:** ~3–5× fewer array passes and ~50% fewer `structuredClone` calls on multi-prescription `phieu-in` payloads.
- **regression_risk:** `Low`.
- **validation_method:** Run `referral-phase-01`, `v51-phase-01`, `v53-phase-01`, and `v512-phase-01` tests.

---

### PERF-016
- **id:** `PERF-016`
- **title:** Repeated `Date.parse()` Inside `.sort()` Comparators & $O(N \log N)$ Sorts Just to Pick Latest Element
- **severity:** `P2`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/shared/his-parser.js` (`L55-73` `selectLatestSurgeryReport`)
  - `extension/src/shared/consultation-domain.js` (`L915-934` `sortConsultationsLatestFirst`)
  - `extension/src/shared/cover-sheet-domain.js` (`L417-440` `selectLatestSoPhieuEntry`)
  - `extension/src/shared/referral-domain.js` (`L280-351` `selectReferralForm`, `selectLatestReferralRecord`)
- **execution_path:** Surgery lookup (`GET_LATEST_SURGERY`), consultation list selection (`GET_CONSULTATION_STATUS` / `SIGN_CONSULTATION_EXTRACT`), cover-sheet `phieu-in` selection, and referral record selection.
- **root_cause:** `selectLatestSurgeryReport` and `sortConsultationsLatestFirst` call `Date.parse()` **twice per comparator invocation** ($O(N \log N)$ parses), and `selectLatestSurgeryReport`, `selectLatestSoPhieuEntry`, `selectReferralForm`, and `selectLatestReferralRecord` allocate intermediate `.map()`/`.sort()` arrays solely to return index `[0]`. Additionally, `sortConsultationsLatestFirst` (`consultation-domain.js:L925`) has a `(-Infinity) - (-Infinity) === NaN` edge case where `NaN !== 0` is `true`, skipping the `Number(b.id) - Number(a.id)` tie-breaker when both items lack valid timestamps.
- **evidence:** Direct inspection of `his-parser.js:L70-73` and `consultation-domain.js:L922-932`.
- **real_world_impact:** Extra `Date.parse()` allocations and multi-array churn on long patient histories, plus non-deterministic ID tie-breaking when timestamps are missing.
- **recommended_fix:** Use a single-pass $O(N)$ max-scan (matching `preop-domain.js:L157-189` `pickLatestByTimeAndId`) for all pick-latest functions, and pre-compute `timeMs` once per entry + use explicit `b.timeMs > a.timeMs ? 1 : -1` comparison in `sortConsultationsLatestFirst`.
- **expected_improvement:** Eliminates $O(N \log N)$ `Date.parse()` calls and array allocations; fixes missing-timestamp tie-breaking.
- **regression_risk:** `Low`.
- **validation_method:** Run `phase-01-parsers`, `cover-sheet-phase-01`, `referral-phase-01`, and `v5-phase-03` tests.

---

### PERF-017
- **id:** `PERF-017`
- **title:** Consultation Lazy Import Pulls ~97.64 KB of Unused Popup/CoverSheet/P205 Code Into Content Script
- **severity:** `P2`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/content/content-main.js` (`L177-200`)
  - `extension/src/content/consultation-autofill-engine.js` (`L1-6`)
  - `extension/src/shared/consultation-domain.js` (`L13-25`)
- **execution_path:** First `RUN_CONSULTATION_AUTOFILL_FROM_POPUP` -> `getConsultationModules()` -> `import("./consultation-autofill-engine.js")` -> `consultation-domain.js`.
- **root_cause:** `consultation-domain.js` statically imports `cover-sheet-domain.js` (36.77 KB, solely for `cloneJsonSafe` & `isPlainObject`) and re-exports 8 P205 queue functions from `ui-helpers.js` (60.87 KB) to satisfy `v514` `===` re-export tests. Neither `cover-sheet-domain.js` nor `ui-helpers.js` is used by the content script.
- **evidence:** Exact closure measurement showed the consultation lazy graph totals **10 modules / 264.50 KB raw** (`226.47 KB` net new beyond `content-main.js`), of which `cover-sheet-domain.js` (`36.77 KB`) + `ui-helpers.js` (`60.87 KB`) = **97.64 KB (43.1% of net lazy load)**. Cold Node import measured `19.85 ms`.
- **real_world_impact:** Extra module fetch/parse/compile latency on first consultation autofill and permanent ~98 KB unused JS retained in the page's isolated world.
- **recommended_fix:** Split consultation-autofill pure helpers (`CONSULTATION_FIELD_SPECS`, payload builders, text helpers) away from SW/Popup P205 queue re-exports (or move `cloneJsonSafe`/`isPlainObject` to `domain-primitives.js` and avoid pulling `ui-helpers.js` into content-facing `consultation-autofill-engine.js`).
- **expected_improvement:** Cuts net consultation lazy JS load by **~97.64 KB (-43%)** and removes 2 module fetches/parses.
- **regression_risk:** `Low-Medium` (must preserve `v514-phase-04` `===` re-export identity checks on `consultation-domain.js` or import a split `consultation-autofill-domain.js` directly from `consultation-autofill-engine.js` & `consultation-modal-locator.js`).
- **validation_method:** Run `v5-phase-04`, `v514-phase-01`, and `v514-phase-04` tests + `npm --prefix extension run build` chunk inspection.

---

### PERF-018
- **id:** `PERF-018`
- **title:** Eager Idle Content Script Load (~82.15 KB / 6 Modules, Top-Level `Intl.DateTimeFormat`) & Persistent Cross-Tab `storage.onChanged` Wakeups
- **severity:** `P2`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/content/content-main.js` (`L1-16`, `L257-271`, `L773-775`)
  - `extension/src/shared/discharge-domain.js` (`L159-164`)
- **execution_path:** Every matching HIS page (`http://10.212.1.100:2320/*`, `https://his.vduh.org/*`) at `document_idle` -> `content.js` -> `content-main.js`.
- **root_cause:** `content-main.js` statically imports `discharge-domain.js` (16.21 KB, constructing `Intl.DateTimeFormat` at module top-level `L159`) + `his-parser.js` (5.61 KB) + `discharge-settings.js` (14.85 KB) even though `buildDischargePayload` is only needed if `AUTOFILL_DISCHARGE` arrives. On idle load, every tab also immediately executes `chrome.storage.local.get` (`L259`) and registers a persistent `chrome.storage.onChanged` listener (`L266`), waking every open HIS tab whenever any unrelated `storage.local` key (e.g. 400 ms Mục A drafts or P205 batch updates) changes.
- **evidence:** Transitive closure of `content-main.js` is **6 modules / 82.15 KB raw**, taking **13.04 ms** cold in Node—where `discharge-domain.js` alone costs **12.46 ms** vs `constants.js` (`2.20 ms`) + `url-parser.js` (`2.67 ms`).
- **real_world_impact:** Multiplies idle memory, startup CPU, and cross-tab `storage.onChanged` IPC wakeups linearly across 5–15 concurrently open HIS browser tabs.
- **recommended_fix:** Remove `loadDischargeSettings()` and `observeDischargeSettings()` from idle boot and read settings on-demand inside `handleDischargeAutofillMessage` / `handleConsultationAutofillMessage`; move `discharge-domain.js` usage behind the lazy `getDischargeModules()` import.
- **expected_improvement:** Cuts idle `content-main.js` cold-load latency by ~60–75% (`13.04 ms` -> ~`3–4 ms` in Node), drops ~36.7 KB from idle tabs, and eliminates cross-tab `storage.onChanged` wakeups on idle pages.
- **regression_risk:** `Low` (verify `v59-phase-03` headless content tests do not assert an upfront `storage.local.get` at `initContentApp()` time).
- **validation_method:** Run `v59-phase-03`, `v59-phase-04`, and `v52-phase-02` content tests + measure cold import latency.

---

### PERF-019
- **id:** `PERF-019`
- **title:** Interleaved `isModalStillOpen()` `getComputedStyle()` Calls & Missing-Control Rescans in Discharge Autofill
- **severity:** `P2`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/content/discharge-autofill-engine.js` (`L39-48`, `L432`, `L462-464`)
  - `extension/src/content/discharge-modal-locator.js` (`L369-403`)
- **execution_path:** `autofillDischargeModal()` loop across 14 target fields.
- **root_cause:**
  1. Each of the 14 field iterations calls `isModalStillOpen()` -> `isElementVisible()` -> `win.getComputedStyle(modalWrap)` (`L47`) immediately after mutating the previous field (write-then-read style recalc interleaving).
  2. Unlike `consultation-autofill-engine.js` (`L947-953`), `discharge-autofill-engine.js:L462-464` checks `inspection.controlsByKey?.[field.key] ?? locateFieldControl(...)`. Any field known missing (`inspection.fieldStates[key].found === false`) triggers `locateFieldControl()` and up to 2 fresh full-modal `buildLabelIndex()` traversals per missing field.
- **evidence:** Direct inspection of `discharge-autofill-engine.js:L39-48, L432, L462-464` vs `consultation-autofill-engine.js:L947-953`.
- **real_world_impact:** Up to 14 interleaved style recalcs on synchronous bursts and up to 6 redundant full-modal DOM traversals if 2–3 fields are missing/renamed on HIS.
- **recommended_fix:** Use `isFastElementHidden(modalWrap)` + `isConnected` in `isModalStillOpen` (no `getComputedStyle` during synchronous field loops), and gate `L464` with `hasInspectedField` using `inspection.fieldStates` (matching consultation).
- **expected_improvement:** Eliminates 14 interleaved `getComputedStyle()` calls and up to 6 redundant modal scans per degraded run.
- **regression_risk:** `Low` (AntD modals hide via `display: none` or `.ant-modal-wrap-hidden`, both handled by `isFastElementHidden`).
- **validation_method:** Run `discharge-phase-02` and `discharge-phase-04` tests.

---

### PERF-020
- **id:** `PERF-020`
- **title:** Consultation Phase B Lacks Modal Liveness Checks After Conflict Prompt & Swap Container-Detachment Blind Spot
- **severity:** `P2`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/content/consultation-autofill-engine.js` (`L360-570`, `L882-891`, `L916-1099`)
- **execution_path:** `autofillConsultationForm()` -> `waitForConsultationSurgicalSwap()` (`L884`) -> `await resolveConflictMode()` (`L920`) -> Phase B loop (`L941`).
- **root_cause:**
  1. In `waitForConsultationSurgicalSwap()`, if React replaces `initialContainer`, `observer` stays attached to the detached element while the 150 ms `pollTimer` repeatedly invokes full `findConsultationContainer()` scans through `doc.body` without re-attaching `observer`. Also, `L883` reads `options.pollIntervalMs ?? options.deps?.pollIntervalMs`, so passing `pollIntervalMs: 25` for dropdowns accidentally lowers swap polling from `150 ms` to `25 ms`, and uncaught exceptions in `checkMounted()` leak the observer until the 4000 ms timeout.
  2. After `await resolveConflictMode(inspection)` (`L920`), Phase B never checks `activeContainer.isConnected` or `isFastElementHidden(activeContainer)`. If the user closed the modal while the conflict dialog was open, each detached select burns `300 ms + 1800 ms = 2,100 ms` waiting for a dropdown that cannot open (~10.5 s across 5 Phase B selects).
- **evidence:** Direct inspection of `consultation-autofill-engine.js:L394-570, L882-891, L941-1099`.
- **real_world_impact:** Up to ~10.5 s of wasted polling if modal closes mid-confirmation; extra `doc.body` rescans and 25 ms swap polling if React swaps root elements.
- **recommended_fix:** Check `activeContainer.isConnected && !isFastElementHidden(activeContainer)` at the top of the Phase B loop (`CONSULTATION_CLOSED`), re-observe re-anchored containers (or parent) on detachment, wrap `checkMounted()` in `try/catch`, and only accept explicit `swapPollIntervalMs` in `L883`.
- **expected_improvement:** Prevents ~10.5 s hang on closed modals and eliminates excess swap polling overhead.
- **regression_risk:** `Low`.
- **validation_method:** Run `v5-phase-04`, `v52-phase-02`, `v59-phase-03`, and `v510-phase-03` tests (plus add a closed-after-conflict abort test).

---

### PERF-021
- **id:** `PERF-021`
- **title:** `pagehide` Permanently Kills Content Script Bridge on bfcache Restoration
- **severity:** `P2`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/content/content-main.js` (`L750-775`)
- **execution_path:** User navigates away from HIS page (stored in Chrome Back-Forward Cache) -> `pagehide` (`event.persisted === true`) -> `cleanup()` (`L750`) -> User hits Back button -> page restores from bfcache.
- **root_cause:** `cleanup()` unconditionally sets `cleanedUp = true` and permanently removes `runtime.onMessage`, `storage.onChanged`, and `pagehide` listeners without inspecting `event.persisted` or restoring listeners on `pageshow`.
- **evidence:** Direct inspection of `content-main.js:L750-769`.
- **real_world_impact:** Clicking Popup autofill buttons after Chrome Back/Forward navigation fails with `"Receiving end does not exist"` until the clinician reloads the tab.
- **recommended_fix:** On `pagehide`, always abort in-flight operations/conflict modals; only mark `cleanedUp = true` and remove listeners when `!event?.persisted`, or re-register listeners on `pageshow` when `event?.persisted === true`.
- **expected_improvement:** Restores 100% bfcache reliability with zero extra idle cost.
- **regression_risk:** `Low`.
- **validation_method:** Update `v52-phase-02` / `v59-phase-03` lifecycle tests to verify both `pagehide({ persisted: false })` teardown and `pagehide({ persisted: true })` -> `pageshow({ persisted: true })` recovery.

---

### PERF-022
- **id:** `PERF-022`
- **title:** Monolithic `popup.js` (137.69 KB) + Unused `discharge-domain.js` → `his-parser.js` Pull + Hidden Settings Picker Rebuilds & Uncapped Filtered Search
- **severity:** `P2`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/popup/popup.js` (`L19-24`, `L377-498`, `L598-4255`, `L2094`, `L3858`)
  - `extension/src/shared/discharge-settings.js` (`L2`)
- **execution_path:** Every Popup open (`initPopupApp`) -> `syncSettingsUI()` (`L3858`); Settings open -> `loadStaffDirectory()` -> `renderAllStaffPickerOptions()` (`L2094`).
- **root_cause:**
  1. `popup.js` and `discharge-settings.js` use only 4 tiny pure functions (`normalizeDiagnosis`, `normalizeTemplateCase`, `normalizeDischargeMode`, `formatDoctorDisplay`) from `discharge-domain.js`, pulling all 21.82 KB / 711 lines of `discharge-domain.js` + `his-parser.js` (pushing `popup.js` right against the `<= 8` module / `< 260 KB` limit at 8 modules / 258.96 KB).
  2. `syncSettingsUI(loadedSettings)` at `L3858` populates all **5 hidden `<select>` pickers** inside `#settings-section[hidden]` even if Settings is never opened.
  3. When Settings opens and loads 1,500+ staff, `renderAllStaffPickerOptions()` synchronously constructs up to `5 × 250 = 1,250` `<option>` nodes in one turn via `clearElement` loops, clones `[...filtered]` 5×, and runs 2 linear scans per picker. Worse, `maxOptions` truncation (`L429`) only applies when `!trimmedQuery`—typing a 1–2 char search (`"a"`, `"VD"`) inserts all 1,000+ matching `<option>` nodes synchronously.
- **evidence:** Exact closure measurement (removing `discharge-domain.js` + `his-parser.js` saves **21.82 KB raw** and 2 modules); cold Node import of `popup.js` closure took `17.08 ms`; `prepareStaffCatalog` on 1,500 rows measured `2.60 ms` (`259.59 ms` / 100 runs) due to 1,500 `normalize("NFD")` calls.
- **real_world_impact:** Extra startup bundle parse and hidden DOM work on every popup open; noticeable UI jank (50–150 ms+) when opening Settings or typing short queries in large hospital staff catalogs.
- **recommended_fix:** Move the 4 pure normalizer/formatter functions into `ui-helpers.js` (dropping `discharge-domain.js` + `his-parser.js`, freeing 2 module slots and `-21.82 KB`); defer Settings picker `renderOptions()` until Settings opens; apply `maxOptions` cap to filtered searches too; replace `clearElement` + `appendChild` with `selectEl.replaceChildren(fragment)` and a pre-indexed `Map<ma, staff>`.
- **expected_improvement:** `-21.82 KB` (`-8.4%`) Popup JS closure, 0 `<option>` DOM mutations when Settings stays closed, and bounded `<= 252` `<option>` nodes even during 1-char staff queries.
- **regression_risk:** `Low` (improves `v510-phase-02` and `v514-phase-04` bundle budgets; note `v510-phase-03` tests expect `renderOptions` behavior when pickers are exercised).
- **validation_method:** Run `discharge-phase-03`, `v510-phase-02`, `v510-phase-03`, and `v514-phase-04` tests.

---

### PERF-023
- **id:** `PERF-023`
- **title:** Monolithic 50-Entry `MUC_A_DRAFTS` Write Amplification, Redundant Saves & High-Frequency `sync*UI()` Rewrites
- **severity:** `P2`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/popup/popup.js` (`L991-1075`, `L1256-1313`, `L1816-1904`, `L2266-2271`, `L2752-2792`, `L3858`, `L3978`, `L4007-4018`)
  - `extension/src/shared/ui-helpers.js` (`L1087-1154`)
- **execution_path:** Mục A textarea typing (`400 ms` debounce) & `Escape`/clear actions; Popup startup initialization.
- **root_cause:**
  1. All `<= 50` patient drafts share one `hisMucADrafts` key (~20.3 KB at 50 entries). Every save reads, re-sanitizes/clones all 50 entries, and rewrites the whole ~20.3 KB blob, firing `storage.onChanged` across all open tabs.
  2. `clearMucADraftState({ persist: true })` always calls `storage.set` even if the patient has no stored draft; `persistMucADraftSnapshot()` has no equality check when text returns to the previously stored value; `revertMucAReasonOverride()` (`L2784`) marks `mucADraftDirty = true` even when `mucADraftReasonOverride === null`.
  3. Every keystroke in `#muc-a-ngoai-khoa` runs `extractReasonFromNgoaiKhoa()` twice (`L2761`, `L988`) and unconditionally writes ~28 DOM properties across 13 elements in `syncMucAUI()` (paired with `field-sizing: content`).
  4. On startup, `syncCoverSheetUI()` runs up to **4×** (`L3858`, `L3978`, `L2266`, `L4007`) and `syncReferralUI()` tears down/rebuilds `referralInfoEl` children redundantly before `tabInfo` is even set (`L3858`).
- **evidence:** Direct inspection of `popup.js` + measured `20,791 B` payload size for 50 Mục A drafts.
- **real_world_impact:** Unnecessary LevelDB/storage write amplification, cross-tab IPC wakeups, and redundant startup/keystroke DOM writes.
- **recommended_fix:** Early-return before `storage.set` when draft equals existing stored entry or `isBlank && !Object.hasOwn(stored, key)`; guard `revertMucAReasonOverride()` when already `null`; assign `tabInfo` before `syncSettingsUI()` and eliminate duplicate startup `sync*UI()` bursts; split input-level counter updates from header badge updates in `syncMucAUI()`.
- **expected_improvement:** Eliminates redundant ~20 KB `storage.local` writes and 2–3 redundant full-popup sync passes on every startup.
- **regression_risk:** `Low`.
- **validation_method:** Run `v510-phase-02` and `v513-phase-03` tests.

---

### PERF-024
- **id:** `PERF-024`
- **title:** 4× Linear Scans Over 1,500+ Staff Rows in `resolveConsultationStaff()` & Eager Historical ICD Sanitization in `resolvePreopDiagnosis()`
- **severity:** `P2`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/shared/consultation-domain.js` (`L591-617`, `L637-753`)
  - `extension/src/shared/preop-domain.js` (`L292-372`, `L1110-1153`)
- **execution_path:** `GET_CONSULTATION_CONTEXT` -> `resolveConsultationStaff()`; `RUN_PREOP_CARE_LEVEL2` / `CEMENT` / `MEAL` -> `resolvePreopDiagnosis()`.
- **root_cause:**
  1. `resolveConsultationStaff()` copies 1,500+ rows via `extractStaffCatalogRows` (`L674`) and performs 3–4 separate linear `.find()` scans (`chuTri`, `ptvChinh` — often identical to `chairCode`, `thuKy` by code, `thuKy` by JWT ID).
  2. `resolvePreopDiagnosis()` (`L1124`) eagerly runs `buildIcdMetadataCatalog()`—deep-cloning via `sanitizeSafePlainObject()` across all historical sheets (`sameWardSheets`, `otherWardSheets`, `coverSheetData`, `noiTruDetail`, even duplicating `latestSheet` if inside `sameWardSheets`)—before checking whether Tier 1 (`latestSheet`) already has complete ICD codes/names.
- **evidence:** Node benchmark measured `29.58 µs` per `resolveConsultationStaff` call on 1,500 rows; direct inspection of `preop-domain.js:L1124`.
- **real_world_impact:** Avoidable allocation and traversal overhead on large hospital staff catalogs and multi-sheet inpatient histories.
- **recommended_fix:** Resolve all 3 staff roles in a single `for` loop (with early exit and skipping duplicate `surgeonCode === chairCode` lookup); build `metadataCatalog` lazily in `resolvePreopDiagnosis()` only when a resolved tier has incomplete ICD metadata.
- **expected_improvement:** ~65–75% CPU reduction in `resolveConsultationStaff()` and zero historical ICD cloning on Tier-1 Pre-op fast path.
- **regression_risk:** `Low`.
- **validation_method:** Run `v5-phase-03`, `v56-phase-01`, and `v58-phase-01` tests.

---

### PERF-025
- **id:** `PERF-025`
- **title:** `fetchWithTimeout()` Clears Timer Before Response Body Read & `await`ed Fire-and-Forget Progress Broadcasts
- **severity:** `P2`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/background/his-api-service.js` (`L323-338`, `L411-467`, `L564-585`)
  - `extension/src/background/muc-a-service.js` (`L85-104`, `L131`, `L171`, `L263`, `L295`, `L390`)
  - `extension/src/background/preop-service.js` (`L409-431`, `L1446`, `L1634`, `L1844`, `L2550`, `L2826`, `L2999`, `L3221`)
- **execution_path:** `fetchLatestSurgery()` & `fetchStaffDirectory()` body reads; `broadcastMucAProgress()` (5× per run) and `broadcastPreopPipelineUpdate()` (1–2× per run).
- **root_cause:**
  1. `fetchWithTimeout()` clears its `AbortController` timer in `finally` (`his-api-service.js:L336`) immediately upon header arrival—before `phieuInRes.json()`, `xmlRes.text()`, or `res.json()` (~240 KB staff directory) completes streaming. On stalled HTTP body transfers, `fetchStaffDirectory` can hang indefinitely and pin `inFlightByStorage`.
  2. Both `broadcastMucAProgress` and `broadcastPreopPipelineUpdate` `await` `chrome.runtime.sendMessage` inline on the critical workflow path even though callers discard the result.
- **evidence:** Direct comparison of `his-api-service.js:L323-338` vs `cover-sheet-service.js:L279-378` (`requestHisApi` keeps timer active across `res.text()`).
- **real_world_impact:** Half-open stream hangs on flaky hospital networks can wedge staff-directory fetching; awaited broadcasts add micro-latency and stall risk if any listener leaves a message channel open.
- **recommended_fix:** Move `res.json()` / `res.text()` inside the `try { ... } finally { clearTimeout(timer); }` timeout guard (or route through `requestHisApi`); make progress/pipeline broadcasts fire-and-forget (`void Promise.resolve(runtimeApi.sendMessage(...)).catch(() => undefined)`).
- **expected_improvement:** Eliminates unbounded body-stream hang risk and removes 5 awaited IPC turns from Mục A critical path.
- **regression_risk:** `Low` (verify `v59-phase-02` & `v513-phase-02` mock runtime broadcast order assertions still observe synchronous calls).
- **validation_method:** Run `phase-02-background-service`, `v59-phase-02`, and `v513-phase-02` tests.

---

### PERF-026
- **id:** `PERF-026`
- **title:** Redundant `storage.remove` Before `storage.set` on Expired Tier-2 Hit & Duplicate 401 Eviction Storms
- **severity:** `P2`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/background/session-catalog-cache.js` (`L142-176`)
  - `extension/src/background/his-api-service.js` (`L233-264`)
  - `extension/src/background/cover-sheet-service.js` (`L290-293`)
- **execution_path:** Expired 15m TTL catalog refresh in `fetchWithTwoTierCache`; concurrent `Promise.all` 401 failures in `fetchFourFormContext` / `loadPatientClinicalContext`.
- **root_cause:** On an expired Tier-2 hit, `session-catalog-cache.js:L157` awaits `storage.remove(cacheKey)`, fetches fresh data, then awaits `storage.set({ [cacheKey]: cacheEntry })` (`L174`)—2 write IPCs instead of 1 overwrite. On parallel 401 bursts (3 concurrent HTTP requests failing simultaneously), all 3 invoke `clearBearerToken()`, queueing 3 serialized `storage.remove(...)` calls under `runWithStorageLock`. Additionally, HTTP `403` (role denial) triggers full token/catalog eviction identically to `401`.
- **evidence:** Direct inspection of `session-catalog-cache.js:L155-175` and `his-api-service.js:L242-263`.
- **real_world_impact:** Double storage write IPC on every 15-minute catalog refresh and burst `storage.remove` contention on expired sessions.
- **recommended_fix:** Only call `storage.remove(cacheKey)` when `!resolvedToken` or `!result?.ok`; otherwise let `storage.set` overwrite in 1 IPC. Coalesce concurrent `clearBearerToken()` calls or short-circuit inside the lock when already cleared. Verify whether HIS HTTP 403 ever signifies an expired token vs role denial.
- **expected_improvement:** -50% storage write IPCs on TTL expiry refresh and fewer redundant `storage.remove` calls on 401 bursts.
- **regression_risk:** `Low` (keep stale entry removed on failed refresh so invalid data isn't left in storage).
- **validation_method:** Run `v510-phase-01` and `cover-sheet-phase-02` tests.

---

### PERF-027
- **id:** `PERF-027`
- **title:** Cross-Module Helper Duplication Inflating Service Worker Bundle & 5 Legacy `his-api-service.js` Import Cycles
- **severity:** `P2`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/shared/` (`cover-sheet-domain.js`, `referral-domain.js`, `consultation-domain.js`, `preop-domain.js`, `muc-a-domain.js`, `discharge-domain.js`, `his-parser.js`, `jwt-decoder.js`, `url-parser.js`, `ui-helpers.js`)
  - `extension/src/background/` (`his-api-service.js` <-> `cover-sheet-service.js` / `referral-service.js` / `consultation-service.js` / `preop-service.js` / `muc-a-service.js`)
- **execution_path:** Build-time single-file bundling of `service-worker.js` (`build.mjs:L150-157`) and static ESM module graph evaluation.
- **root_cause:** Because `service-worker.js` bundles 20 modules into one file (`splitting: false`), private helpers duplicated across `shared/` are emitted verbatim multiple times: `parsePositiveInteger*` (**8 copies**), `normalizeOptionalText*` (**7 copies**), `parseTimestampMs*` (**5 copies**), `isValidCalendarYmd*` (**5 copies**), `UNSAFE_OBJECT_KEYS` (**4 copies**), `isPlainObject` / `normalizeRequiredIdString` / `cloneJsonSafe` (**3 copies each**), `HTML_ESCAPE_MAP` (**2 copies**), plus 4 copies of `invalidPatientIdResult` / `normalizePatientId` in `background/`. Also, `his-api-service.js` forms 5 circular ESM cycles with feature services (explicitly excluded by `v514-phase-04:L925`).
- **evidence:** Static AST/regex scan across `extension/src/` verified all duplicate counts and all 5 circular dependency loops (`his-api-service.js` <-> `cover-sheet-service.js`, `muc-a-service.js`, `consultation-service.js`, `referral-service.js`, `preop-service.js`).
- **real_world_impact:** Bloats the single-file SW bundle and complicates module initialization ordering / dead-code analysis.
- **recommended_fix:** Extract a zero-dependency `extension/src/shared/domain-primitives.js` used by backend/domain modules (keeping `ui-helpers.js` strictly isolated per `v510-phase-02` invariant), and break the 5 `his-api-service.js` cycles by moving token storage helpers (`readBearerToken`, `clearBearerToken`, `captureBearerFromHeaders`) into `token-store.js`.
- **expected_improvement:** Eliminates ~80% of duplicated utility code across SW and content bundles and removes all circular ESM imports.
- **regression_risk:** `Low` (preserves `popup.js <= 8` module count and `ui-helpers.js` import isolation).
- **validation_method:** Run `npm --prefix extension run build`, full `npm --prefix extension test`, and verify 0 circular imports in graph check.

---

### PERF-028
- **id:** `PERF-028`
- **title:** `flushMucADraftSave()` Double-IPC Teardown Race & Missing `cleanedUp` Guard After `GET_AUTH_STATUS`
- **severity:** `P2`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/popup/popup.js` (`L1816-1883`, `L3788-3801`, `L3959-3994`)
- **execution_path:** Closing popup within 400 ms of typing in Mục A (`visibilitychange`/`pagehide` -> `flushMucADraftSave()`); closing popup while `GET_AUTH_STATUS` is pending (`L3959`).
- **root_cause:**
  1. `flushMucADraftSave()` calls `persistMucADraftSnapshot()`, which performs `await storage.get([MUC_A_DRAFTS])` (`L1831`) *before* `storage.set(...)` (`L1844`). When MV3 tears down the popup window immediately after `pagehide`, Chrome can destroy the popup JS context before the `storage.get` callback fires, dropping the pending write.
  2. `initPopupApp()` checks `cleanedUp` at `L3851` and `L3994`, but **not** immediately after `await sendRuntimeRpc(GET_AUTH_STATUS)` (`L3959`), allowing an orphan `RESOLVE_CONSULTATION_PATIENT` RPC (`L3992`) and `syncCoverSheetUI()` (`L3978`) on a closed popup.
- **evidence:** Direct inspection of `popup.js:L1830-1849, L3959-3994`.
- **real_world_impact:** Potential silent loss of the last <400 ms of Mục A draft edits on quick popup close; wasted background RPC if popup closes immediately after opening.
- **recommended_fix:** Cache `mucADraftsMap` in memory (updated on hydrate & `storage.onChanged`) so `flushMucADraftSave()` dispatches `storage.set(...)` synchronously without awaiting `storage.get` (or relays via `runtime.sendMessage`); add `if (cleanedUp) return ...;` at `L3977`.
- **expected_improvement:** Eliminates 1 IPC latency turn during popup teardown and closes orphan-RPC window.
- **regression_risk:** `Low`.
- **validation_method:** Run `v513-phase-03` draft flush & `pagehide` tests.

---

## P3 — Minor Optimization Opportunities

### PERF-029
- **id:** `PERF-029`
- **title:** P205 L2 Batch Triple Queue Sanitization Per Item & 34 KB Rewrite Loop
- **severity:** `P3`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/background/consultation-service.js` (`L1812-1842`)
  - `extension/src/shared/ui-helpers.js` (`L1536-1646`)
- **execution_path:** `executeRunP205L2BatchSign()` per-item storage checkpoint.
- **root_cause:** `consultation-service.js:L1816` calls `sanitizeP205L2Queue(latestStored?.[queueKey])`, then passes the result to `removeP205L2QueueItem` or `upsertP205L2Queue`, each of which calls `sanitizeP205L2Queue` **twice more** (3 full Map+sort passes per item = 300 sorts for 100 items, plus ~34 KB JSON rewrite per item).
- **evidence:** Node benchmark (`sanitizeP205L2Queue`: `6.02 µs` per 100 items; 100 sequential pops: `34.61 µs`). Intentionally traded off for `<= 1` write/item crash durability.
- **real_world_impact:** Minor CPU overhead (~1.8 ms CPU across 100 items) compared to ~3.4 MB cumulative `storage.local` serialization.
- **recommended_fix:** Remove the redundant `sanitizeP205L2Queue` pre-call at `consultation-service.js:L1816`, skip re-sorting in `removeP205L2QueueItem` (filtering preserves order), and skip input re-sanitization when already normalized.
- **expected_improvement:** Cuts pure-JS queue mutation work by ~66% per item while preserving exact crash durability.
- **regression_risk:** `Low`.
- **validation_method:** Run `v514-phase-01` and `v514-phase-02` tests.

---

### PERF-030
- **id:** `PERF-030`
- **title:** Broad Substring-Attribute Selector `[class*="header"]` & Full-Body Text Walk in `readConsultationDemographicsFromDom()`
- **severity:** `P3`
- **status:** `CONFIRMED`
- **location:** `extension/src/content/consultation-autofill-engine.js` (`L99-100`, `L119-181`, `L246-332`)
- **execution_path:** API-fallback path in `resolveEffectivePayload()` (`L634-635`) when API demographics lack gender or age.
- **root_cause:** `DEMOGRAPHICS_HEADER_SELECTOR` uses `[class*="header"], [class*="banner"], [class*="patient"]`, bypassing Blink's fast class-name hash lookup and matching `.ant-modal-header`, `.ant-table-header`, etc.; fallback `collectVisibleBannerSegments(doc.body)` collects every text node in `document.body` into an array before matching regexes. (Properly uses `isFastElementHidden` with 0 `getComputedStyle()` calls.)
- **evidence:** Direct inspection of `consultation-autofill-engine.js:L99-100, L262, L317-325`.
- **real_world_impact:** Low frequency (only triggered when HIS API omits patient gender/age), moderate DOM scan cost when triggered.
- **recommended_fix:** Narrow selector to concrete AntD/HIS header classes (`.ant-layout-header`, `.ant-page-header`, `header`, specific patient-banner selectors) and short-circuit `collectVisibleBannerSegments` once both gender and age match.
- **expected_improvement:** Faster selector matching and early-exit body fallback on rare API-missing records.
- **regression_risk:** `Low-Medium` (must preserve matching across HIS banner variations tested in `v5-phase-04` and `v510-phase-03`).
- **validation_method:** Run `v5-phase-04` and `v510-phase-03` tests.

---

### PERF-031
- **id:** `PERF-031`
- **title:** Duplicate Synthetic `focusout`/`input` Events, Repeated `selectAllContentEditable()`, & Array-Allocating Existence Checks
- **severity:** `P3`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/content/antd-dom-helpers.js` (`L403-423`)
  - `extension/src/content/discharge-autofill-engine.js` (`L54-212`, specifically `L153, L157, L168, L191`)
  - `extension/src/content/discharge-modal-locator.js` (`L210`), `extension/src/content/consultation-modal-locator.js` (`L416`)
- **execution_path:** Text/autocomplete/contenteditable writes and label-to-control resolution during Discharge & Consultation autofill.
- **root_cause:** `blurElement()` calls `el.blur()` (natively dispatching `blur` + `focusout`) and unconditionally dispatches a duplicate synthetic `focusout`; `writeContentEditableField()` runs `selectAllContentEditable()` 2–4× per field and dispatches synthetic `input` after `execCommand` (which natively fires `input`); `resolveControlFrom*Label()` calls `queryAllSafe(sibling, ...).length > 0` instead of `Boolean(sibling.querySelector(...))`.
- **evidence:** Direct inspection of listed line ranges.
- **real_world_impact:** Minor (~1–3 ms per autofill run) + duplicate React `onBlur`/`onInput` handler triggers.
- **recommended_fix:** Only dispatch synthetic `focusout` if `el !== el.ownerDocument?.activeElement`; drop duplicate `selectAllContentEditable` at `L153`; switch existence checks to `querySelector(...) !== null`.
- **expected_improvement:** ~50% fewer synthetic DOM events and small allocation savings during autofill.
- **regression_risk:** `Low-Medium` (some React stub tests may check event counts or lack native `execCommand` event dispatch—verify carefully in mock tests).
- **validation_method:** Run `discharge-phase-02` and `v5-phase-04` tests.

---

### PERF-032
- **id:** `PERF-032`
- **title:** Full-String `.trim()` + Non-Greedy Regex in `parseSurgeryXmlPayload()` & Linear Drug/Order-Set Scans in Pre-op
- **severity:** `P3`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/shared/his-parser.js` (`L102-123`)
  - `extension/src/shared/preop-domain.js` (`L1894-1915`, `L2015-2055`, `L2142-2208`)
- **execution_path:** `GET_LATEST_SURGERY` XML extraction; Pre-op Cement pre-existing check & Medicine substitution check.
- **root_cause:** `parseSurgeryXmlPayload` calls `xmlText.trim()` on the entire 100–300 KB signed XML string solely to test emptiness (`L103`) and runs non-greedy regex `/<duLieuKy>([\s\S]*?)<\/duLieuKy>/` (`L107`). In `preop-domain.js`, `detectPreExistingCementEnemaDrugs` calls `findMatchingDrugSpec` (linear scan) + double `extractDrugKey()` (`L2035`), and `getNeededPreopSubstitutions` scans `rules` linearly.
- **evidence:** Node benchmark on 200 KB XML with `<duLieuKy>` at the end measured `11.73 µs/op` vs `3.50 µs/op` using `indexOf` slicing without full-string `.trim()` (**3.35× faster, -70.2%**).
- **real_world_impact:** Minor (~8 µs saved per XML parse; linear drug scans are small today because `excludedDrugs.length === 2` and `rules.length === 1`).
- **recommended_fix:** Extract `<duLieuKy>...</duLieuKy>` via `indexOf` in `parseSurgeryXmlPayload`; pre-index `excludedDrugs`/`rules` into `Map`s if catalogs grow.
- **expected_improvement:** **3.35× faster** large signed XML parsing.
- **regression_risk:** `Low`.
- **validation_method:** Run `phase-01-parsers` and `v57`/`v59` Pre-op domain tests.

---

### PERF-033
- **id:** `PERF-033`
- **title:** Popup Listener Multiplexing, Dead Debounce Branch, Unqueued Settings Write, Triple Status Clear & `popup.css` Redundancies
- **severity:** `P3`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/popup/popup.js` (`L1742-1749`, `L2046-2071`, `L3662-3707`, `L3737-3786`, `L3874-3940`, `L752/1153`)
  - `extension/src/shared/discharge-settings.js` (`L266-309`, `L334-343`)
  - `extension/src/shared/ui-helpers.js` (`L650-716`)
  - `extension/src/popup/popup.css` (`L112-153`, `L257-281`, `L533-542`, `L692-702`, `L743`, `L995-1003`)
- **execution_path:** Popup settings toggles, `storage.onChanged`/`runtime.onMessage` events, `renderPreopStatus`, `setupAriaTabs`, and popup CSS stylesheet parsing.
- **root_cause:**
  - 3 separate `storage.onChanged` listeners and 2 `runtime.onMessage` listeners duplicate origin resolution (`getActiveApiOrigin()`) and `oldValue` sanitization (`discharge-settings.js:L341`); `updateDischargeSettings()` lacks a write queue (possible race on rapid double-click); `persistSettingsPatch()` carries dead `SAVE_DEBOUNCE_MS = 200` code; `renderPreopStatus()` clears `preopStatusEl` 3×; `setupAriaTabs()` binds `keydown` on both tabs and tablist with a `WeakSet` guard; `coverSheetEditorUrl` is write-only; `popup.css` repeats 17 `[hidden]` selectors, 2 dead rules (`.referral-section-subtle`, `.status-loading`), duplicate `.consultation-header`/`.btn-director`/`.muc-a-run-btn` styles, and redundant `position: sticky` on `.settings-footer`.
- **evidence:** Direct inspection of `popup.js`, `popup.css`, `discharge-settings.js`, and `ui-helpers.js`.
- **real_world_impact:** Minor code complexity, small CSS size overhead, and theoretical rapid-toggle race in Settings.
- **recommended_fix:** Multiplex Chrome listeners (1 `storage.onChanged`, 1 `runtime.onMessage`), queue `updateDischargeSettings()`, delete dead debounce/CSS/state code, consolidate `[hidden] { display: none !important; }`.
- **expected_improvement:** Cleaner event dispatch (~1–2 KB smaller popup JS/CSS) and eliminates rapid settings toggle RMW races.
- **regression_risk:** `Low`.
- **validation_method:** Run `discharge-phase-03`, `v510-phase-02`, and `v514-phase-03` tests.

---

### PERF-034
- **id:** `PERF-034`
- **title:** Minor `inFlightMap` Key Asymmetries & Missing Read-Status Coalescing
- **severity:** `P3`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/background/referral-service.js` (`L1138`)
  - `extension/src/background/consultation-service.js` (`L995`)
  - `extension/src/background/his-api-service.js` (`L1166`) vs `preop-service.js` (`L1331`)
- **execution_path:** Concurrent 4-form `ra_vien`/`chuyen_tuyen` calls; concurrent `SIGN_CONSULTATION_EXTRACT` using `patientId` vs `consultationId`; rapid read-status triggers.
- **root_cause:** `runWithFourFormLock` keys `inFlightMap` by `${apiOrigin}::${patientId}` without `mode` (cross-mode coalescing); `signConsultationExtract` keys by `patient:${id}` OR `consultation:${id}`; `getPreopPipelineState` ignores the passed `preopInFlightMap`; read-only status calls (`getCoverSheetStatus`, `getReferralStatus`, `getConsultationContext`, `getConsultationExtractStatus`, `fetchLatestSurgery`) do not coalesce concurrent requests.
- **evidence:** Direct inspection of listed files.
- **real_world_impact:** Low in normal single-user popup flow; mostly affects rapid automated/double-triggered requests.
- **recommended_fix:** Include `mode` in `runWithFourFormLock` key (`${apiOrigin}::${mode}::${patientId}`), drop unused `preopInFlightMap` prop on `getPreopPipelineState` (or use it if needed), and optionally add short in-flight coalescing on status GETs.
- **expected_improvement:** Prevents cross-mode lock collision and redundant rapid GET bursts.
- **regression_risk:** `Low`.
- **validation_method:** Run `v51-phase-02`, `v53-phase-02`, and `v514-phase-02` tests.

---

## INFO — Architectural & Hygiene Observations

### PERF-035
- **id:** `PERF-035`
- **title:** Intentional MV3 Constraints & Benign Patterns (Do Not Over-Optimize)
- **severity:** `INFO`
- **status:** `CONFIRMED`
- **location:**
  - `extension/src/background/service-worker.js` (`L15-16` `extraHeaders`)
  - `extension/src/background/cover-sheet-service.js` (`L295-319` `res.text()` + `JSON.parse()`)
  - `extension/src/content/discharge-conflict-modal.js` (`L230-232`, `L373-375`)
  - `extension/src/content/clipboard.js` (`L1-56`)
  - `extension/src/shared/constants.js` (`L31`), `extension/src/shared/preop-domain.js` (`L53`)
- **execution_path:** Static / runtime behaviors intentionally preserved for correctness or negligible cost.
- **root_cause:**
  1. `extraHeaders` in `webRequest.onSendHeaders` (`service-worker.js:L16`) is required in Chrome MV3 to reliably read `Authorization` headers; URL filtering (`${origin}/api/*`, `xmlhttprequest`) is already tight.
  2. `requestHisApi()` uses `res.text()` + `JSON.parse()` (`cover-sheet-service.js:L295`) specifically because HIS `POST /trinh-ky` returns empty `200 OK` responses.
  3. `discharge-conflict-modal.js` injects ~2.9 KB Shadow DOM `<style>` only on conflict (`<0.3 ms`) and cleanly removes all 3 `keydown` listeners on `close()`.
  4. `clipboard.js` (1.62 KB) lives in `src/content/` and `web_accessible_resources` even though only `popup.js` imports it—zero runtime cost on HIS pages, just packaging hygiene (plus add `{ preventScroll: true }` on fallback `focus()`).
  5. `PATIENT_ROUTE_REGEX` (`constants.js:L31`) and `INTEGER_STRING_REGEX` (`preop-domain.js:L53`) are dead constants with negligible bundle impact (~100 B).
- **evidence:** Direct inspection across all listed files and `manifest.json`.
- **real_world_impact:** Negligible or positive (required correctness behavior).
- **recommended_fix:** Preserve #1–#3 verbatim; optionally clean up #4–#5 during routine maintenance.
- **expected_improvement:** Zero runtime impact; minor packaging hygiene.
- **regression_risk:** `Low`.
- **validation_method:** `validateDistBundle()` and existing E2E suites.
