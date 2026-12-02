# Phase 01: Background Performance Fast-Path + Mục A (`P123`) Domain & Service

**Target Plan:** `261203-0126-v52-perf-and-muc-a`  
**Phase File:** `phase-01-backend-perf-and-muc-a.md`  
**Status:** ✅ Completed  

---

## Objective

Eliminate Service Worker IPC contention, static-asset wakeups, repeated Staff Directory HTTP round-trips, redundant `storage.get()` calls, and sequential consultation scan bottlenecks across `service-worker.js`, `his-api-service.js`, and `consultation-service.js`, while establishing the pure `P123` (`Mục A [HC]`) domain foundation and read-only status integration in `constants.js`, `cover-sheet-domain.js`, and `cover-sheet-service.js`.

---

## Scope

- Narrow `chrome.webRequest.onSendHeaders` filter in `extension/src/background/service-worker.js` to `types: ["xmlhttprequest"]`.
- Extend `extension/src/shared/constants.js` with `STAFF_CATALOG_TTL_MS`, `STORAGE_KEYS.STAFF_CATALOG_ORIGIN_PREFIX`, `CONFLICT_CHOICES`, and `MUC_A_*` constants (`P123` / `EMR_BA012` / `463`).
- Extend `extension/src/shared/cover-sheet-domain.js` with DRY shared helpers (`buildBaoCaoEditorUrl`, `extractLevel1FormSignStatus`), `selectMucAForm`, `extractMucASignStatus`, and `buildMucAEditorUrl`.
- Upgrade `extension/src/background/his-api-service.js` with `tokenCacheByStorage` `WeakMap` fast-path, single-IPC `resolveAuthStatus()`, and 2-tier 15m Staff Directory cache (`forceRefresh` support).
- Upgrade `extension/src/background/consultation-service.js` to reuse cached `fetchStaffDirectory` and execute hybrid newest-first + parallel tail scanning in `getConsultationExtractStatus` (`totalConsultationsCount`).
- Upgrade `extension/src/background/cover-sheet-service.js` to piggyback read-only `mucA` status onto existing `phieu-in` (`200` → `201` fallback when `P116` or `P123` is missing) without calling `/nb-benh-an-muc-a`.
- **Out of scope:** SPA router & DOM locators/engines (Phase 02), UI/Popup/Content-Main updates & `ui-helpers.js` (Phase 03), and legacy test updates / fixtures (Phase 04).

---

## Requirements

### Functional
1. **`webRequest` XHR/Fetch Filtering (`extension/src/background/service-worker.js`):**
   - Register `chrome.webRequest.onSendHeaders.addListener` with `{ urls: WEB_REQUEST_URL_FILTERS, types: ["xmlhttprequest"] }` (covering both `fetch` and `XHR` while ignoring static PDF/image/font assets under `/api/his/v1/files/*`).

2. **Shared Constants (`extension/src/shared/constants.js`):**
   - Export `STAFF_CATALOG_TTL_MS = 15 * 60 * 1000` and `STORAGE_KEYS.STAFF_CATALOG_ORIGIN_PREFIX = "hisStaffCatalog::"`.
   - Export frozen `CONFLICT_CHOICES = Object.freeze({ FILL_EMPTY_ONLY: "fill_empty_only", OVERWRITE_ALL: "overwrite_all", CANCEL: "cancel" })` so `content-main.js` can abort conflict modals without statically importing `discharge-conflict-modal.js` in Phase 03.
   - Export `MUC_A_FORM_CODE = "P123"`, `MUC_A_REPORT_CODE = "EMR_BA012"`, `MUC_A_REPORT_ID = 463`, `MUC_A_API_PATH = "api/his/v1/nb-benh-an-muc-a"`, and frozen `MUC_A_EXCLUDED_FORM_CODES = Object.freeze(["P117", "P035", "P661", "P647", "P627", "P704"])`.

3. **Bearer Token O(1) Fast-Path, Batch Auth Read & 2-Tier Staff Cache (`extension/src/background/his-api-service.js`):**
   - **Token fast-path (`tokenCacheByStorage = new WeakMap()`):**
     - Map each `storage` instance to `Map<apiOrigin, string>`.
     - In `writeBearerToken(storage, token, apiOrigin)`: return `false` immediately BEFORE `runWithStorageLock` if `cachedToken === cleanToken` (`0` IPC calls, `0` mutex queue allocation); also re-check at top of `runWithStorageLock` so cold concurrent bursts skip duplicate `storage.get()` reads; populate cache on read (`readBearerToken`) and write, and clear in `clearBearerToken(storage, apiOrigin)`.
   - **Single-IPC `resolveAuthStatus()`:**
     - When `!hasExplicitOrigin`, read all scoped keys for every `HIS_ORIGIN_PAIRS` entry plus legacy keys in **exactly 1 `await storage.get(allKeys)`** call and derive `snapshots` via a shared `buildOriginAuthSnapshot(stored, pair, nowMs)` helper.
   - **2-Tier 15-Minute Staff Directory Cache:**
     - Export `getStaffCatalogStorageKey(apiOrigin, query)`.
     - Maintain Tier 1 RAM `staffCacheByStorage` (`WeakMap<StorageArea, Map<cacheKey, { data, expiresAt }>>`) and Tier 2 `chrome.storage.session` (`hisStaffCatalog::...`, TTL `STAFF_CATALOG_TTL_MS`, `nowMs` DI support).
     - Lazily evict expired entries (`expiresAt <= now`) on read without `alarms` permission; clear Tier 1 + default Tier 2 staff key inside `clearBearerToken(storage, apiOrigin)` single `storage.remove(keysToRemove)` batch (preserving `removeCalls === 1`).
     - Keep `normalizeStaffDirectory()` return shape strictly `{ id, ma, ten, tenChucVu, label }`.
     - Bypass cache when `deps.forceRefresh === true` and forward `message.forceRefresh === true` in `createMessageHandler` for `GET_STAFF_DIRECTORY`. Deduplicate concurrent non-forced fetches per `(storage, cacheKey)`.

4. **Hybrid Consultation Scan & Cached Staff Reuse (`extension/src/background/consultation-service.js`):**
   - Replace direct `/dm-nhan-vien/tong-hop` request in `getConsultationContext()` with `fetchStaffDirectory({ fetchImpl, storage, timeoutMs, apiOrigin, webOrigin, nowMs })`, propagating auth errors while keeping non-auth failures best-effort.
   - Refactor `getConsultationExtractStatus()`: check `toScan[0]` first (**1 RTT** when newest is unsigned); if `toScan[0]` is signed/lacks `P205` and `toScan.length > 1`, fetch `toScan.slice(1)` concurrently via `Promise.all` (worst-case **5 RTT → 2 RTT**), preserve chronological `targetConsultation` selection, propagate errors cleanly, and return `totalConsultationsCount: sorted.length`.

5. **Pure Mục A (`P123`) Domain Helpers & Read-Only Service (`cover-sheet-domain.js`, `cover-sheet-service.js`):**
   - In `extension/src/shared/cover-sheet-domain.js`:
     - Factor shared `buildBaoCaoEditorUrl` used by `buildCoverSheetEditorUrl`, `buildMucBEditorUrl`, and new `buildMucAEditorUrl(patientId, formMeta = null, webOrigin = HIS_WEB_ORIGIN)` (defaulting to `EMR_BA012` / `P123` / `463`, matching `Check_vo_benh-an/`).
     - Factor shared `extractLevel1FormSignStatus` used by `extractMucBSignStatus` and new `extractMucASignStatus(formMeta = null, editorRecord = null)`.
     - Export `selectMucAForm(phieuInPayload)` matching strictly `P123` / `EMR_BA012` / `463` while excluding `MUC_A_EXCLUDED_FORM_CODES` (`P117`, `P035`, eye Mục A decoys) and choosing newest `dsSoPhieu` via `selectLatestSoPhieuEntry`.
   - In `extension/src/background/cover-sheet-service.js`:
     - Extend `fetchPhieuInWithMucBFallback` with `includeMucA = true`, falling back to `MUC_B_PHIEU_IN_QUERY (201)` whenever `(includeMucB && !mucBMeta) || (includeMucA && !mucAMeta)`.
     - Add `buildMucAState(patientId, mucAMeta, webOrigin)` and attach `mucA` onto `getCoverSheetStatus`, `executeAssignCoverSheetSigner`, and `buildPartialMucBFailure`.
     - Keep `assignCoverSheetSigner` post-check passing `includeMucB: mucBAssigned, includeMucA: false` (carrying Step 1 `mucA` forward so `P478` + `Mục B` signing never triggers an extra `201` post-check or modifies `P123`), keeping `data.editorUrl` (`P478`) and `allSigned` (`P478` + `Mục B`) intact.

### Non-Functional
- **Zero Extra Permissions & Shared Purity:** Zero `alarms` permission; zero `window`/`document`/`chrome.*` inside `constants.js` or `cover-sheet-domain.js`.
- **Zero Extra Network Calls for Mục A:** Zero `GET / PUT /nb-benh-an-muc-a` or `P123` `POST /trinh-ky` requests.

---

## How to Implement

### Step 1: Constants & Service Worker Filter
- Update `extension/src/shared/constants.js` (`STAFF_CATALOG_*`, `CONFLICT_CHOICES`, `MUC_A_*`) and `extension/src/background/service-worker.js` (`types: ["xmlhttprequest"]`).

### Step 2: Token Fast-Path, Batch Auth Read & 2-Tier Staff Cache
- Implement `tokenCacheByStorage`, batched `resolveAuthStatus`, and 2-tier 15m Staff Cache in `extension/src/background/his-api-service.js`, and wire `fetchStaffDirectory` + hybrid scan in `extension/src/background/consultation-service.js`.

### Step 3: Mục A (`P123`) Pure Domain & Read-Only Service Integration
- Implement DRY helpers + `selectMucAForm` / `extractMucASignStatus` / `buildMucAEditorUrl` in `extension/src/shared/cover-sheet-domain.js` and `mucA` status piggybacking in `extension/src/background/cover-sheet-service.js`.

### Step 4: Write the Phase 01 Single Verification Test
- Create `extension/test/v52-phase-01-backend-perf-and-muc-a.test.mjs`.

---

## Files to Create / Modify

- **Modify:** `extension/src/shared/constants.js` — Add Staff TTL/prefix, `CONFLICT_CHOICES`, and `MUC_A_*` constants.
- **Modify:** `extension/src/background/service-worker.js` — Restrict `webRequest.onSendHeaders` filter with `types: ["xmlhttprequest"]`.
- **Modify:** `extension/src/background/his-api-service.js` — Add `tokenCacheByStorage`, batched `resolveAuthStatus`, 2-tier Staff Cache, and `forceRefresh`.
- **Modify:** `extension/src/background/consultation-service.js` — Reuse `fetchStaffDirectory` and implement hybrid 1-first + parallel-tail consultation scan (`totalConsultationsCount`).
- **Modify:** `extension/src/shared/cover-sheet-domain.js` — Factor shared DRY helpers and export `selectMucAForm`, `extractMucASignStatus`, `buildMucAEditorUrl`.
- **Modify:** `extension/src/background/cover-sheet-service.js` — Extend `phieu-in` `201` fallback and expose read-only `mucA` across status & signing outputs.
- **Create (Test Only):** `extension/test/v52-phase-01-backend-perf-and-muc-a.test.mjs` — Single comprehensive file-based test for Phase 01.

---

## Dependencies

- Existing `v5.1` codebase at commit `617f62d`.

---

## Constraints

- Never store process-global token/staff caches without `WeakMap` scoping per `storage`.
- Never call `/nb-benh-an-muc-a` or alter `allSigned` (`P478 + Mục B`) for `P123`.
- **Single-Test Rule:** Do **not** create or run more than one test file for Phase 01. After completing implementation, run **only** `extension/test/v52-phase-01-backend-perf-and-muc-a.test.mjs` and stop for user review.

---

## Acceptance Criteria

1. `service-worker.js` registers `webRequest.onSendHeaders` with `types: ["xmlhttprequest"]`.
2. 60 concurrent/sequential `captureBearerFromHeaders` calls with identical JWT execute `<= 1` `storage.get`/`set`, `0` IPC once warm, and `clearBearerToken` evicts cleanly per origin.
3. `resolveAuthStatus` without `hisOrigin` performs **1** `storage.get()` call; `fetchStaffDirectory` hits Tier 1 RAM / Tier 2 session across cold restarts, expires after 15m lazily, bypasses on `forceRefresh: true`, and is reused by `getConsultationContext`.
4. `getConsultationExtractStatus` uses 1 `phieu-in` RTT when newest is unsigned and parallelizes `toScan.slice(1)` when newest is signed, returning `totalConsultationsCount`.
5. `selectMucAForm`, `extractMucASignStatus`, `buildMucAEditorUrl`, and `getCoverSheetStatus` / `assignCoverSheetSigner` return accurate read-only `mucA` state (ignoring `P117`/`P035` decoys, using `201` fallback when needed, issuing `0` `/nb-benh-an-muc-a` calls).

---

## Comprehensive File-Based Test

- **Test File:** `extension/test/v52-phase-01-backend-perf-and-muc-a.test.mjs`
- **Execution Command (run ONLY this test after completing Phase 01, then stop for user review):**  
  `node --test --import ./extension/test/setup.mjs ./extension/test/v52-phase-01-backend-perf-and-muc-a.test.mjs`
- **Required Test Cases Covered Inside This Single File:**
  1. `service-worker.js` `webRequest` filter includes `types: ["xmlhttprequest"]`; `captureBearerFromHeaders` 60-request burst exercises O(1) `tokenCacheByStorage` (`getCalls <= 1`, `setCalls === 1`), `401` eviction, and `WeakMap` multi-storage isolation.
  2. `GET_AUTH_STATUS` without explicit `hisOrigin` executes **1** `storage.get()` IPC across both origins; 2-tier 15m Staff Cache covers Tier 1 hit, Tier 2 session hit, lazy 15m TTL expiration via `nowMs`, `forceRefresh: true`, `401` eviction, and `getConsultationContext` reuse.
  3. Hybrid `getConsultationExtractStatus`: 1 consultation `phieu-in` request on unsigned latest vs parallel `inFlightPeak >= 2` tail scan when latest is signed (`totalConsultationsCount === 5`).
  4. `MUC_A_*` purity (`0` DOM/`chrome.*`), `selectMucAForm` + `extractMucASignStatus` (matching `P123` `60`/`3204424`, rejecting `P117`/`P035`/eye decoys), and `buildMucAEditorUrl` on both LAN & `his.vdug.org`.
  5. `getCoverSheetStatus` & `assignCoverSheetSigner` read-only `mucA` integration (`200 -> 201` fallback when `P123` or `P116` missing, unsigned `P123` with `allSigned: true` for P478+P116, partial failure `mucA`, `0` `/nb-benh-an-muc-a` calls).

---
Next Phase: [Phase 02: SPA Router & Single-Pass DOM Engine Hardening](./phase-02-spa-router-and-dom-hardening.md)
