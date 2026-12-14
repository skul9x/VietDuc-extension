# Performance Audit — Prioritized Optimization Roadmap

**Target:** HIS Surgery & Diagnosis Quick-View (`extension/`, Chrome Manifest V3, v5.14)  
**Guiding Principle:** Maximize user-perceived speed, storage durability, and main-thread responsiveness with minimal architectural churn—preserving 100% of existing business logic, concurrency/crash recovery, least-privilege permissions, Chrome 112+ compatibility, and `v510`–`v514` test/bundle invariants.

---

## Priority Matrix Overview

| Wave | Focus | Findings Included | Engineering Effort | Risk | Primary Expected Gain |
|---|---|---|---|---|---|
| **Wave 1 (Quick Wins / High ROI)** | Popup startup, DOM polling, O(1) hot-path fast-paths, P205 list updates | `PERF-005`, `PERF-006`, `PERF-009`, `PERF-003`, `PERF-010`, `PERF-011`, `PERF-012`, `PERF-028` | Low–Medium | Low | Eliminates Tab 1 hidden RPCs/bugs, -1 RTT on Tab 2 address, >80% faster dropdown misses & P205 list updates, 3.8×–33.8× CPU speedups |
| **Wave 2 (Network & Cache Hardening)** | Parallel HIS RPCs, session quota & 401 safety, per-key Pre-op locks | `PERF-001`, `PERF-007`, `PERF-008`, `PERF-013`, `PERF-025`, `PERF-026` | Medium | Low–Medium | **2–4 full RTT waves saved** per workflow, prevents `QUOTA_BYTES` errors, fixes post-restart 401 eviction, removes 5.4× Pre-op lock contention |
| **Wave 3 (Content & Payload Efficiency)** | $O(N)$ `buildLabelIndex`, bfcache recovery, idle JS trim, clone/scan reduction | `PERF-004`, `PERF-014`, `PERF-015`, `PERF-016`, `PERF-017`, `PERF-018`, `PERF-019`, `PERF-020`, `PERF-021`, `PERF-022`, `PERF-023`, `PERF-024` | Medium | Low–Medium | Eliminates $5.5\times$ `.textContent` walks, fixes bfcache & modal-close hangs, `-97.6 KB` consult lazy JS, `-21.8 KB` Popup JS, `-50%` deep-clones |
| **Wave 4 (SW Splitting, Deduplication & Polish)** | SW deduplication, cycle removal & P3 hygiene | `PERF-002`, `PERF-027`, `PERF-029`–`PERF-034` | Medium–High | Low–Medium | Smaller single-file SW bundle (or optional lazy SW chunks), zero circular imports, cleaner CSS/listeners |

---

## Detailed Execution Plan

### Wave 1 — Highest-ROI Quick Wins (Target First)

1. **Fix Popup Startup Waterfall, Early-Switch Hydration Bug & Address Serialization (`PERF-005`, `PERF-009`, `PERF-028`)**
   - *Changes (`extension/src/popup/popup.js`):*
     - Defer `hydrateP205L2QueueState()` and `hydrateMucADraft()` when Tab 1 (`discharge`) is active; only run them when Tab 2 becomes active (or batch `MUC_A_DRAFTS` into `loadPopupLocalPreferences()` when Tab 2 starts active).
     - Set `startupComplete = true` *before* `await Promise.allSettled(tab1Tasks)` so rapid Tab 2 switches never drop hydration.
     - Launch `hydrateBackgroundPatientAddress()` inside `tab2Tasks` (`Promise.allSettled`) instead of after it.
     - Add `if (cleanedUp) return ...;` immediately after `GET_AUTH_STATUS` (`L3977`).
     - Cache `mucADraftsMap` in memory so `flushMucADraftSave()` dispatches `storage.set()` synchronously on `visibilitychange`/`pagehide` without awaiting `storage.get()`.
   - *Validation:* `v510-phase-02`, `v513-phase-03`, `v514-phase-03`.

2. **Eliminate `renderP205L2QueueList()` 100-Row Churn (`PERF-006`)**
   - *Changes (`popup.js`, `ui-helpers.js`):*
     - Replace per-row `removeBtn.addEventListener("click")` with 1 delegated listener on `p205L2QueueListEl`.
     - Split batch status header updates from list row updates so `batchKey`-only storage ticks do not tear down/rebuild 100 DOM rows (preserve scroll & focus).
     - Skip DOM updates while Tab 2 is hidden and flush on tab activation; pass already-sanitized `batchState` or compute once.
   - *Validation:* `v514-phase-03` + DevTools DOM mutation check during 50-item batch replay.

3. **Optimize 25 ms AntD Dropdown Polling Hot Loop (`PERF-003`)**
   - *Changes (`extension/src/content/antd-dom-helpers.js`):*
     - Use `isFastElementHidden(opt)` instead of `isElementVisible(opt, win)` (`getComputedStyle`) inside `getVisibleVirtualOptions()`.
     - Precompute `{ opt, label, lower, title: null, folded: null }` once at the top of `matchSelectOption()`.
     - Break out of `resolveOptionAcrossQueries()` after `idx === 0` when `!opened.searchInput || opened.searchInput.readOnly || opened.searchInput.disabled`.
   - *Validation:* `discharge-phase-02`, `v5-phase-04`, `v510-phase-03` (expect >80% CPU reduction in mock 72-poll miss benchmark).

4. **O(1) Hot-Path Fast-Paths in Shared Domain Utilities (`PERF-010`, `PERF-011`, `PERF-012`)**
   - *Changes:*
     - `url-parser.js`: Add `ORIGIN_PAIR_BY_ORIGIN` `Map` + boundary-checked prefix fast-path before falling back to `new URL()` (measured **25.5×** origin / **3.8×** URL speedup); reuse `originCtx` in `content-main.js`.
     - `jwt-decoder.js`: Hoist `TextDecoder`, replace `Uint8Array.from` with `charCodeAt` loop, combine Base64URL replace, and memoize immutable decoded claims in a bounded 4-entry `Map` (measured **4.25×** cold speedup, ~O(1) warm).
     - `consultation-domain.js` + `consultation-service.js`: Export `buildPermissionCatalogIndex()` (`Map` by ID & lowercase code/username) once before the P205 L2 batch loop (measured **33.8×** batch lookup speedup).
   - *Validation:* `cover-sheet-phase-01`, `v511-phase-01`, `v514-phase-01`, `v514-phase-02` + Node benchmark re-run.

---

### Wave 2 — Network Waterfalls, Caching & Concurrency Hardening

5. **Parallelize Independent Clinical RPCs & Cut Redundant HTTP Calls (`PERF-001`, `PERF-025`)**
   - *Changes (`background/*-service.js`):*
     - Confirm with HIS backend that `GET /nb-to-dieu-tri/ton-tai-to-dieu-tri` (`preop-service.js:L875`) is read-only parity; if safe, remove or overlap it (-1 RTT on Care/Cement/Meal sheet creation).
     - Add `preferQuery` or query `201` first when `includeMucA && !includeMucB` in `fetchPhieuInWithMucBFallback` (`cover-sheet-service.js`, `muc-a-service.js`) (-2 RTTs on Mục A when P123 is under `201`).
     - Parallelize via `Promise.all`: `loadDischargeSettings` + `fetchPermissionCatalogWithCache(2202)` + initial `GET to-bia` / `phieu-in` (`cover-sheet-service.js:L948`, `referral-service.js:L1387`); `fetchStaffDirectory` with `noiTruRes` (`consultation-service.js:L425`); `GET /nb-dv-thuoc/tong-hop` with `kho-thiet-lap-chon-kho` (`preop-service.js:L2074, L2105`); `GET /nb-dv-suat-an/tong-hop` with `GET /dm-dv-ky-thuat` (`preop-service.js:L3020, L3081`); `GET /phieu-in` with `GET /to-dieu-tri/{id}` (`preop-service.js:L991, L1029`).
     - Pass `includeNoiTru: false` when `fetchFourFormContext` runs for signing; reuse `noiTru` / `bien-ban-hoi-chan` data across steps instead of re-fetching; move `fetchWithTimeout` body reads inside the timeout `try/finally` and make `broadcastMucAProgress`/`broadcastPreopPipelineUpdate` fire-and-forget.
   - *Validation:* All `v51`–`v514` service & E2E suites + verify reduced wave budgets in `v510-phase-01` & `v510-phase-04`.

6. **Harden Two-Tier Session Cache & Pre-op Storage Lifecycle (`PERF-007`, `PERF-008`, `PERF-013`, `PERF-026`)**
   - *Changes (`session-catalog-cache.js`, `cover-sheet-service.js`, `preop-service.js`, `his-api-service.js`):*
     - Project permission catalogs (`dsQuyenKyId=3`, `2202`) and reception counters (`dm-quay-tiep-don`) before caching to cut `storage.session` footprint by ~50–70%.
     - Wrap `storage.set` in `session-catalog-cache.js:L174` in `try/catch` and skip `storage.remove` on expired Tier-2 hits when a fresh refresh succeeds in overwriting it.
     - Discover all origin-scoped keys in `clearBearerToken()` via `storage.getKeys?.()` / `Object.keys(await storage.get(null))` so 401 eviction works cleanly after SW restarts; coalesce concurrent `clearBearerToken()` calls.
     - Scope `preopStorageMutexes` per `(storage, key)` with `tail.finally()` self-cleanup and bound `hisPreopPipeline::*` cardinality/TTL.
     - Pass `{ bearerToken, signer }` into internal `consultation-service.js` helpers to eliminate 2–3× redundant `readValidatedSigner()` IPCs.
   - *Validation:* `v510-phase-01`, `v56-phase-02`, `v59-phase-02`, plus new SW-restart 401 eviction & Pre-op concurrency tests.

---

### Wave 3 — Content DOM Traversal, Bundle Trimming & Payload Cloning

7. **Convert `buildLabelIndex()` & `hasAnyConsultationMarker()` to Strict $O(N)$ Bottom-Up Accumulation (`PERF-004`)**
   - *Changes (`antd-dom-helpers.js`, `consultation-modal-locator.js`):* Accumulate child text bottom-up with early cap cutoff at `effectiveMaxLabelLength + 1` (preventing ancestor `.textContent` serialization); pass `threshold` into `countMatchedMarkers` to short-circuit early; skip building `exactMap`/`foldedMap` when only `texts` are requested.
   - *Validation:* `v5-phase-04`, `v510-phase-03`, and re-run 1,093-node DOM mock benchmark.

8. **Fix Content Lifecycle & Modal Automation Edge Cases (`PERF-019`, `PERF-020`, `PERF-021`)**
   - *Changes (`content-main.js`, `discharge-autofill-engine.js`, `consultation-autofill-engine.js`):*
     - Preserve bfcache across `pagehide({ persisted: true })` / `pageshow` (`PERF-021`).
     - Use `isFastElementHidden` in `isModalStillOpen` and gate `discharge-autofill-engine.js:L464` with `hasInspectedField` (`PERF-019`).
     - Check `activeContainer.isConnected` / visibility in Consultation Phase B loop, wrap `checkMounted()` in `try/catch`, re-observe re-anchored swap containers, and restrict swap polling override to `swapPollIntervalMs` (`PERF-020`).
   - *Validation:* `discharge-phase-02`, `v5-phase-04`, `v52-phase-02`, `v59-phase-03`.

9. **Trim Idle Content Script, Consultation Lazy Graph & Popup Graph (`PERF-017`, `PERF-018`, `PERF-022`, `PERF-023`)**
   - *Changes:*
     - Move `loadDischargeSettings()` + `discharge-domain.js` imports in `content-main.js` behind the lazy autofill triggers (eliminating idle `storage.local.get`, cross-tab `storage.onChanged` wakeups, and top-level `Intl.DateTimeFormat` on idle HIS tabs).
     - Decouple consultation autofill pure specs from `cover-sheet-domain.js` + `ui-helpers.js` re-exports (`-97.64 KB` net lazy load).
     - Move the 4 pure functions (`normalizeDiagnosis`, `normalizeTemplateCase`, `normalizeDischargeMode`, `formatDoctorDisplay`) into `ui-helpers.js` so `popup.js` drops `discharge-domain.js` + `his-parser.js` (`-21.82 KB`, `8 -> 6` static modules); defer Settings picker DOM rendering until Settings opens and cap filtered `<option>` counts; skip no-op Mục A draft writes and duplicate startup `sync*UI()` bursts.
   - *Validation:* `v510-phase-02`, `v510-phase-03`, `v514-phase-04` budget tests + cold ESM import re-measurement.

10. **Eliminate Multi-Pass Deep-Cloning, Redundant Sorts & Linear Catalog Scans (`PERF-014`, `PERF-015`, `PERF-016`, `PERF-024`)**
    - *Changes (`cover-sheet-domain.js`, `muc-a-domain.js`, `preop-domain.js`, `referral-domain.js`, `his-parser.js`, `consultation-domain.js`):*
      - Internal `{ cloneInput = false }` fast-paths and primitive-skip flattening in P478, Mục B, Mục A, and P088 builders.
      - Single-pass `phieu-in` indexing, single-loop signed/unsigned partitioning, and $O(N)$ pick-latest scans replacing `.sort()[0]` (fixing `sortConsultationsLatestFirst` `NaN` tie-breaker).
      - Single-pass `resolveConsultationStaff()` and lazy `buildIcdMetadataCatalog()` in `resolvePreopDiagnosis()`.
    - *Validation:* All `*-phase-01` pure domain tests + Node real-fixture benchmark suite.

---

### Wave 4 — Service Worker Deduplication & Minor P3 Polish

11. **Deduplicate Shared Domain Primitives & Break Legacy `his-api-service.js` Cycles (`PERF-002`, `PERF-027`)**
    - *Changes:* Extract zero-dependency `domain-primitives.js` (`normalizeOptionalText`, `parsePositiveInteger`, `parseTimestampMs`, `isValidCalendarYmd`, `UNSAFE_OBJECT_KEYS`, `isPlainObject`, `cloneJsonSafe`, `escapeHtml`) shared by domain/parser modules without modifying `ui-helpers.js`'s `v510` import rule; extract `token-store.js` from `his-api-service.js` to eliminate all 5 circular ESM imports; drop `muc-a-service.js`'s dependency on `ui-helpers.js` by reading `buildMucAEditorUrl` from `cover-sheet-domain.js`.
    - *(Optional architectural evaluation)*: If Chrome DevTools profiling shows SW wake-up >50 ms even after deduplication, evaluate relaxing `validateDistBundle` (`build.mjs:L86-91`) & `v510-phase-01` to enable dynamic `import()` inside the MV3 SW (`~659 KB -> ~25 KB` token-only wakeups).

12. **Low-Risk P3 Cleanup (`PERF-029` to `PERF-034`)**
    - Remove pre-sanitize in `executeRunP205L2BatchSign` & re-sort in `removeP205L2QueueItem` (`PERF-029`).
    - Narrow `DEMOGRAPHICS_HEADER_SELECTOR` & early-exit body fallback (`PERF-030`).
    - Replace `queryAllSafe().length > 0` with `Boolean(querySelector())`, deduplicate `blurElement` `focusout` (`PERF-031`), and switch `parseSurgeryXmlPayload` to `indexOf` (`PERF-032`).
    - Multiplex Popup `storage.onChanged`/`runtime.onMessage`, queue `updateDischargeSettings()`, clean up dead `popup.css` rules & dead `SAVE_DEBOUNCE_MS` (`PERF-033`), and add `mode` to `runWithFourFormLock` (`PERF-034`).

---

## Global Validation Gates (Must Pass After Each Wave)

1. `npm --prefix extension test` — **100% pass (including `v510`–`v514` `esbuild`/`dist` tests once `esbuild` is installed in CI/local build environment)**, 0 skipped assertions.
2. `npm --prefix extension run build` — `validateDistBundle()` passes cleanly with strict MV3 CSP (`0` `eval`, `0` `new Function`, `0` inline scripts, full `web_accessible_resources` coverage).
3. **Preserved Hard Invariants:**
   - `popup.js` static import closure `<= 8` modules (`<= 6` post-Wave 3) and `< 260 KB` raw source; zero `classList`; zero `innerHTML` outside `discharge-autofill-engine.js`.
   - Zero `window`/`document`/`chrome.*` in `extension/src/shared/*.js`; zero floating content DOM on idle HIS tabs.
   - Least-privilege `manifest.json` (`["activeTab", "storage", "webRequest", "clipboardWrite"]`) and exact 4 host permissions preserved.
   - Node.js microbenchmark suite confirms zero regression on baseline operations and meets wave targets (`url-parser`, `jwt-decoder`, `resolveP205Level2Signer`, `matchSelectOption`, `buildLabelIndex`).
