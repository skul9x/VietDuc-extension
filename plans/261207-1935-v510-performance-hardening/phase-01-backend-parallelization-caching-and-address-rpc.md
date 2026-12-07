# Phase 01: Backend Parallelization, 2-Tier Caching & Address RPC

**Status:** ✅ Completed  
**Dependencies:** `v5.9` baseline (`extension/src/shared/constants.js`, `extension/src/background/his-api-service.js`, `extension/src/background/preop-service.js`, `extension/src/background/referral-service.js`)  
**Single Verification Test:** `extension/test/v510-phase-01-backend-perf-and-caching.test.mjs`

---

## 1. Objective

Eliminate 4–6 sequential HTTP round-trips (RTTs) per pre-operative workflow (`AUD-001`), generalize 2-tier 15-minute `chrome.storage.session` + RAM caching to signing permission catalogs and reception counters (`AUD-006`), skip redundant `/nb-chuyen-vien` queries during `ra_vien` status checks (`AUD-002` backend), and add a single-request `GET_PATIENT_ADDRESS` RPC to support non-blocking Option A header hydration in Popup Tab 2.

---

## 2. Scope

**In Scope:**
- `extension/src/shared/constants.js` (`GET_PATIENT_ADDRESS`, cache prefix constants, TTL alias)
- `extension/src/background/session-catalog-cache.js` (new shared 2-tier RAM + `chrome.storage.session` TTL cache helper)
- `extension/src/background/his-api-service.js` (refactor `fetchStaffDirectory` onto shared cache helper, extend origin-scoped eviction in `clearBearerToken`, route `GET_PATIENT_ADDRESS`)
- `extension/src/background/referral-service.js` (`getPatientAddress`, mode-scoped `includeChuyenVien` in `getReferralStatus`, cached `dsQuyenKyId=3` and `2202` catalogs)
- `extension/src/background/preop-service.js` (parallelize `approveDeptHeadAndSignP088`, reuse `preCheckPhieuIn` in `signTreatmentSheetP088`, parallelize `stt-hien-thi` + post-check, parallelize `prescribeMedicineBatch`, parallelize `runPreopEnema`, cache reception counter, and skip `loadPatientClinicalContext` on `runPreopMeal` retry)
- `extension/test/v510-phase-01-backend-perf-and-caching.test.mjs`

**Out of Scope:**
- Toolbar Popup UI, lazy tab switching, and Pure ESM helper extraction (`extension/src/popup/*`, `extension/src/shared/ui-helpers.js` — Phase 02)
- Settings DOM recycling and Content DOM locator/autofill changes (Phase 03)
- `esbuild` build script and legacy test file edits (Phase 04)

---

## 3. Requirements

### Functional
1. **Shared 2-Tier TTL Catalog Cache (`session-catalog-cache.js` + `his-api-service.js` — `AUD-006`):**
   - Provide a reusable `fetchWithTwoTierCache(...)` utility storing `{ data, expiresAt }` in Tier 1 (`WeakMap<StorageArea, Map<string, CacheEntry>>`) and Tier 2 (`chrome.storage.session`), with `WeakMap<StorageArea, Map<string, Promise>>` in-flight deduplication, lazy TTL eviction (`expiresAt <= now`), and `forceRefresh` bypass.
   - Refactor `fetchStaffDirectory()` in `his-api-service.js` to delegate caching to this shared module without changing any public behavior or `NO_TOKEN`/`UNAUTHORIZED` semantics.
   - Cache `GET /api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=3` and `dsQuyenKyId=2202` in `referral-service.js` (`15 min` TTL, scoped by `apiOrigin` + `permissionId`).
   - Cache `GET /api/his/v1/dm-quay-tiep-don/theo-tai-khoan?active=true&dsCoSoKcbId=1` in `preop-service.js` (`15 min` TTL, scoped by `apiOrigin` + `signer.nhanVienId`).
   - Update `clearBearerToken(storage, apiOrigin)` in `his-api-service.js` to evict all Tier 1 and Tier 2 cache keys (`hisStaffCatalog::`, `hisPermCatalog::`, `hisReceptionCounter::`) belonging to that `apiOrigin`, leaving other origins untouched.

2. **Pre-Op RTT Parallelization & Deduplication (`preop-service.js` — `AUD-001`):**
   - **`approveDeptHeadAndSignP088` -> `signTreatmentSheetP088`:** Fetch `GET /nb-to-dieu-tri/tong-hop/{toDieuTriId}` and `GET phieu-in` concurrently via `Promise.all` (instead of conditional sequential fetch), reuse `phieuInRes` for `buildDeptHeadAgreePatchPayload` when `!isDeptHeadAgreed(sheetDetail)`, and pass `preCheckPhieuIn: phieuInRes` into `signTreatmentSheetP088` so `signTreatmentSheetP088` executes **zero** duplicate pre-check `GET phieu-in` requests.
   - **Post-sign `P088` verification:** After `POST /nv-lich-su-ky/trinh-ky` succeeds in `signTreatmentSheetP088`, execute `PUT /nb-dich-vu/stt-hien-thi` (when `sttPayload.length > 0`) and post-check `GET phieu-in` concurrently via `Promise.all`.
   - **`prescribeMedicineBatch`:** Execute `POST /nb-dv-thuoc/tinh-tien` and `POST /nb-dv-thuoc/tuong-tac-thuoc` concurrently via `Promise.all`, checking auth errors (`401`/`403`) first and then HIS batch/HTTP errors before issuing `POST /nb-dv-thuoc`.
   - **`runPreopEnema`:** Execute `GET /nb-dv-cdha-tdcn-pt-tt/tong-hop` (duplicate check) and `GET /nb-dot-dieu-tri/noi-tru/{id}` concurrently via `Promise.all`; still return `DUPLICATE_ENEMA` short-circuit if an enema order already exists.
   - **`runPreopMeal` retry fast-path:** Inspect `state.pendingMealsByDate[mealTimes.dateKey]` before calling `loadPatientClinicalContext()`. When `pendingEntry?.toDieuTriId` already exists, skip `loadPatientClinicalContext()` completely (saving 4 HTTP requests / 2 RTTs), check `existingMealRes` directly, and lazily fetch `GET /nb-dot-dieu-tri/noi-tru/{id}` only if `!hasExistingMealOrder(...)`.

3. **Mode-Scoped Referral Status & Lightweight Address RPC (`referral-service.js` & `his-api-service.js` — `AUD-002`):**
   - In `getReferralStatus(nbDotDieuTriId, deps)`: default `includeChuyenVien` to `mode === DISCHARGE_MODES.CHUYEN_TUYEN` (skipping `GET /nb-chuyen-vien` in `ra_vien` mode unless `deps.includeChuyenVien === true` is explicitly passed) and return `chuyenVienLoaded: includeChuyenVien` inside `data`.
   - Export `getPatientAddress(nbDotDieuTriId, deps)` in `referral-service.js` and wire `MESSAGE_TYPES.GET_PATIENT_ADDRESS` in `createMessageHandler()` (`his-api-service.js`) to execute one single `GET /api/his/v1/nb-dot-dieu-tri/noi-tru/{id}` and return `{ ok: true, data: { patientId, patientAddress } }`.

### Non-Functional
- Maintain zero dynamic `import()` anywhere under `extension/src/background/`.
- Preserve strict `WeakMap`-per-storage isolation so concurrent unit tests using isolated mock storage objects never share state or leak memory.
- Preserve fail-closed `401`/`403`/`UNAUTHORIZED`/`NO_TOKEN`/`INVALID_TOKEN` handling before checking secondary results.

---

## 4. How to Implement

1. **Extend `extension/src/shared/constants.js`:**
   - Add `GET_PATIENT_ADDRESS: "GET_PATIENT_ADDRESS"` inside `MESSAGE_TYPES`.
   - Add `PERMISSION_CATALOG_ORIGIN_PREFIX: "hisPermCatalog::"` and `RECEPTION_COUNTER_ORIGIN_PREFIX: "hisReceptionCounter::"` inside `STORAGE_KEYS`.
   - Export `export const CATALOG_CACHE_TTL_MS = STAFF_CATALOG_TTL_MS;`.

2. **Create `extension/src/background/session-catalog-cache.js`:**
   - Export `getStorageScopedMap(weakMap, storage)` and `isValidCatalogCacheEntry(entry)` (`isPlainObject(entry)` with `entry.data !== undefined && typeof entry.expiresAt === "number" && Number.isFinite(entry.expiresAt)`).
   - Export `async function fetchWithTwoTierCache({ storage, cacheKey, apiOrigin, tokenReader, forceRefresh = false, ttlMs = CATALOG_CACHE_TTL_MS, nowMs, fetcher })`:
     - Tier 1 (`tier1ByStorage` `WeakMap`): return immediately if `!forceRefresh` and valid non-expired entry exists (`expiresAt > resolveNow()`).
     - In-flight deduplication (`inFlightByStorage` `WeakMap`): share pending Promise across concurrent callers for the same `(storage, cacheKey)` when `!forceRefresh`.
     - Tier 2 (`storage.get(keys)`): read `cacheKey` alongside token keys (or call `tokenReader()`) in one `storage.get` call; validate `bearerToken` before returning cached `tier2Entry.data` (so logged-out/evicted sessions fail closed with `NO_TOKEN`), and lazily call `storage.remove(cacheKey)` if expired.
     - Execute `fetcher(bearerToken)`; on `{ ok: true, data }` write `{ data, expiresAt: resolveNow() + ttlMs }` to both Tier 1 and `storage.set({ [cacheKey]: entry })`.
   - Export `evictOriginCatalogCaches(storage, apiOrigin, prefixes)` that deletes matching Tier 1 keys (`key.startsWith(`${prefix}${apiOrigin}`)`) and returns known keys to remove from Tier 2 (`storage.remove(keysToRemove)`), plus tracks created `cacheKey`s per `(storage, apiOrigin)` in a `WeakMap<StorageArea, Map<string, Set<string>>>` so dynamic keys (e.g., `dsQuyenKyId=3`, `dsQuyenKyId=2202`, `signerNhanVienId`) are all removed cleanly on `clearBearerToken(storage, apiOrigin)` without calling `storage.get(null)`!

3. **Update `extension/src/background/his-api-service.js`:**
   - Import `fetchWithTwoTierCache` and `evictOriginCatalogCaches` from `./session-catalog-cache.js`.
   - Update `clearBearerToken` to run `evictOriginCatalogCaches(storage, resolvedOrigin, [STORAGE_KEYS.STAFF_CATALOG_ORIGIN_PREFIX, STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX, STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX])` and include all tracked Tier 2 keys in the single batched `storage.remove(keysToRemove)` call.
   - Refactor `fetchStaffDirectory` to use `fetchWithTwoTierCache` (preserving `getStaffCatalogStorageKey`, normalized array validation, `tokenCacheByStorage` sync, and exact error messages).
   - Add `if (message.type === MESSAGE_TYPES.GET_PATIENT_ADDRESS)` in `createMessageHandler` delegating to `getPatientAddress(message.nbDotDieuTriId, { ...deps, storage, apiOrigin, webOrigin })`.

4. **Update `extension/src/background/referral-service.js`:**
   - Export `async function getPatientAddress(nbDotDieuTriId, deps = {})`: normalize `patientId`, validate signer via `readValidatedSigner`, request `GET ${apiOrigin}/api/his/v1/nb-dot-dieu-tri/noi-tru/${encodeURIComponent(patientId)}`, return `{ ok: true, data: { patientId, patientAddress: extractPatientAddress(noiTruRes.data) } }`.
   - In `getReferralStatus(nbDotDieuTriId, deps = {})`: compute `const includeChuyenVien = typeof deps.includeChuyenVien === "boolean" ? deps.includeChuyenVien : mode === DISCHARGE_MODES.CHUYEN_TUYEN;`, pass `includeChuyenVien` into `fetchFourFormContext`, and include `chuyenVienLoaded: includeChuyenVien` in the returned `data`.
   - Add helper `fetchPermissionCatalogWithCache({ permissionId, errorLabel, fetchImpl, storage, bearerToken, apiOrigin, timeoutMs, nowMs })` using `fetchWithTwoTierCache` with key `${STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX}${apiOrigin}::${permissionId}`. Use it in `executeSignFourFormsPipeline` for both `LOGIN_SIGN_PERMISSION_ID` (`3`) and `REFERRAL_SIGN_PERMISSION_ID` (`2202`), preserving exact `hisCode` / `errorLabel` / `401`/`403` eviction semantics on failure.

5. **Update `extension/src/background/preop-service.js`:**
   - **`signTreatmentSheetP088`:** Accept `preCheckPhieuIn = null` in the first parameter object. If `preCheckPhieuIn?.ok`, reuse it directly (`const preCheckRes = preCheckPhieuIn`) without a second `GET phieu-in`; otherwise perform `requestHisApi` `GET phieuInUrl` as before. After `POST trinh-ky`, create `sttPromise` (if `sttPayload.length > 0`) and `postCheckPromise` (`GET phieuInUrl`) and await `Promise.all([sttPromise, postCheckPromise])`. Return auth errors first (`pickFirstAuthError`), otherwise preserve existing non-fatal `postCheckRes` degradation (`verified = false`).
   - **`approveDeptHeadAndSignP088`:** Run `Promise.all([sheetDetailPromise, phieuInPromise])` up front. Check `pickFirstAuthError([sheetDetailRes, phieuInRes])`, then `!sheetDetailRes.ok`, then `!isDeptHeadAgreed(sheetDetail) && !phieuInRes.ok`. Pass `preCheckPhieuIn: phieuInRes.ok ? phieuInRes : null` into `signTreatmentSheetP088`.
   - **`prescribeMedicineBatch`:** Invoke `tinhTienPromise = requestHisApi(...tinh-tien...)` and `interactionPromise = requestHisApi(...tuong-tac-thuoc...)` concurrently via `Promise.all([tinhTienPromise, interactionPromise])`. Check `pickFirstAuthError`, then `tinhTienRes` HTTP/batch errors, then `interactionRes` HTTP/batch errors, then `POST /nb-dv-thuoc`.
   - **`runPreopEnema`:** Run `Promise.all([existingPromise, noiTruPromise])` first; check `pickFirstAuthError([existingRes, noiTruRes])`, then `!existingRes.ok`, then `hasExistingEnemaOrder(...)` short-circuit, then `!noiTruRes.ok`. Wrap `GET /dm-quay-tiep-don/theo-tai-khoan?active=true&dsCoSoKcbId=1` through `fetchWithTwoTierCache` with key `${STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX}${apiOrigin}::${signer.nhanVienId}`.
   - **`runPreopMeal`:** Move `const mealTimes = ...`, `mealOrderedDates` check, and `const pendingEntry = state.pendingMealsByDate?.[mealTimes.dateKey]` BEFORE `loadPatientClinicalContext()`. Only call `loadPatientClinicalContext()` when `!pendingEntry?.toDieuTriId`. When `pendingEntry?.toDieuTriId` exists, call `GET existingMealRes` directly; only if `!hasExistingMealOrder(extractArrayData(existingMealRes))` fetch `GET /nb-dot-dieu-tri/noi-tru/${encodedPid}` to populate `clinicalContext = { khoaId: noiTru.khoaNbId ?? null, noiTruDetail: noiTru }` for catalog/create and P088 self-healing.

---

## 5. Files to Create/Modify

- `extension/src/shared/constants.js` — Add `MESSAGE_TYPES.GET_PATIENT_ADDRESS`, `STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX`, `STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX`, and `CATALOG_CACHE_TTL_MS`.
- `extension/src/background/session-catalog-cache.js` — **New:** Shared 2-tier RAM `WeakMap` + `chrome.storage.session` TTL cache with in-flight deduplication and origin-key tracking.
- `extension/src/background/his-api-service.js` — Use `session-catalog-cache.js` in `fetchStaffDirectory`, extend `clearBearerToken` eviction across all 3 catalog prefixes, route `GET_PATIENT_ADDRESS`.
- `extension/src/background/referral-service.js` — Add `getPatientAddress`, mode-aware `includeChuyenVien` + `chuyenVienLoaded` in `getReferralStatus`, and 2-tier cache for `dsQuyenKyId=3` & `2202`.
- `extension/src/background/preop-service.js` — Parallelize `approveDeptHeadAndSignP088`, `signTreatmentSheetP088`, `prescribeMedicineBatch`, `runPreopEnema`; cache `dm-quay-tiep-don/theo-tai-khoan`; fast-path `runPreopMeal` retry.
- `extension/test/v510-phase-01-backend-perf-and-caching.test.mjs` — **New:** Phase 01 comprehensive test suite.

---

## 6. Dependencies

- Existing pure helpers in `extension/src/shared/referral-domain.js` (`extractPatientAddress`), `extension/src/shared/preop-domain.js`, and `extension/src/background/cover-sheet-service.js` (`readValidatedSigner`, `requestHisApi`).
- Node.js `v22.14.0` test runner with `extension/test/setup.mjs`.

---

## 7. Constraints

- **Zero dynamic `import()`** in `extension/src/background/*.js` (strict Chrome MV3 `ServiceWorkerGlobalScope` compliance).
- **Zero changes** to `extension/src/popup/*`, `extension/src/content/*`, or `extension/manifest.json` in Phase 01.
- **Strict fail-closed & origin isolation:** Evicting origin A's caches on `401`/`403` must never evict origin B's cached tokens or catalogs.
- **Strict 1-Test-Per-Phase Rule:** Verify Phase 01 exclusively with `extension/test/v510-phase-01-backend-perf-and-caching.test.mjs`.

---

## 8. Acceptance Criteria

- [x] `runPreopCement` from `IDLE` executes `approveDeptHeadAndSignP088` + `signTreatmentSheetP088` with **0 duplicate pre-check `GET phieu-in` calls**, runs `tinh-tien` + `tuong-tac-thuoc` in **1 concurrent RTT wave**, and runs `stt-hien-thi` + post-check `phieu-in` in **1 concurrent RTT wave** (reducing total sequential waves from 18 to `<= 14`).
- [x] `runPreopEnema` runs `existingEnema` + `noi-tru` concurrently and caches `dm-quay-tiep-don/theo-tai-khoan` across calls (`0` repeated network fetches within 15 min for the same origin/signer).
- [x] `runPreopMeal` retry with `pendingMealsByDate[dateKey].toDieuTriId` issues `0` calls to `loadPatientClinicalContext` (`nb-dot-dieu-tri/{id}`, `nb-chi-so-song`, `nb-to-dieu-tri/tong-hop`).
- [x] `signDischargeFourForms` / `signReferralFourForms` caches `dsQuyenKyId=3` and `dsQuyenKyId=2202` across patients (Tier 1 RAM & Tier 2 `chrome.storage.session`), respects 15-min TTL expiry, and evicts on `401`/`403` scoped strictly per `apiOrigin`.
- [x] `getReferralStatus(..., { mode: "ra_vien" })` makes `0` `GET /nb-chuyen-vien` requests and sets `chuyenVienLoaded: false`; `mode: "chuyen_tuyen"` fetches `/nb-chuyen-vien` and sets `chuyenVienLoaded: true`.
- [x] `GET_PATIENT_ADDRESS` routes through `createMessageHandler`, validates sender & signer, makes exactly 1 `GET /nb-dot-dieu-tri/noi-tru/{id}`, and fails closed on `NO_TOKEN`/`401`.

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v510-phase-01-backend-perf-and-caching.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v510-phase-01-backend-perf-and-caching.test.mjs`

Required test scenarios:
1. **Concurrent RTT Wave Verification (`runPreopCement` & `runPreopMedicine`):** Instrument a deferred/barrier mock `fetchImpl` tracking simultaneous in-flight requests to prove `tinh-tien` + `tuong-tac-thuoc`, `sheetDetail` + `phieu-in`, and `stt-hien-thi` + post-check `phieu-in` overlap concurrently, with `0` duplicate pre-check `phieu-in` calls and `<= 14` total sequential waves from `IDLE`.
2. **Enema Parallelization & Reception Counter Cache (`runPreopEnema`):** Verify `existingEnema` + `noi-tru` run concurrently and `dm-quay-tiep-don/theo-tai-khoan` hits Tier 1 RAM and Tier 2 `chrome.storage.session` on subsequent patients (isolated by `signer.nhanVienId` and `apiOrigin`).
3. **Meal Retry Fast-Path (`runPreopMeal`):** Seed `pendingMealsByDate[dateKey]` with `{ toDieuTriId, mealOrdered: true }` and `{ toDieuTriId, mealOrdered: false }`; assert `0` calls to `/nb-dot-dieu-tri/{id}`, `/nb-chi-so-song`, and `/nb-to-dieu-tri/tong-hop`, while completing `P088` signing cleanly.
4. **2-Tier Permission Catalog Cache (`dsQuyenKyId=3` & `2202`):** Verify second-patient 4-form signing hits RAM cache (`0` catalog HTTP calls), fresh-SW simulation hits `chrome.storage.session` Tier 2 (`0` catalog HTTP calls), expired `expiresAt` triggers lazy eviction & re-fetch, and `401` on `apiOrigin` A evicts A's caches without touching `apiOrigin` B.
5. **Mode-Scoped `getReferralStatus` & `GET_PATIENT_ADDRESS` RPC:** Verify `ra_vien` makes `0` `/nb-chuyen-vien` calls (`chuyenVienLoaded: false`), `chuyen_tuyen` fetches `/nb-chuyen-vien` (`chuyenVienLoaded: true`), and `createMessageHandler` routes `GET_PATIENT_ADDRESS` (valid address, missing address, `FORBIDDEN` unauthorized sender, `NO_TOKEN`/`UNAUTHORIZED` fail-closed).
