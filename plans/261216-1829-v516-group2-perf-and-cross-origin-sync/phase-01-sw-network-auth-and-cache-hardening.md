# Phase 01: Service Worker Network, Auth & Cache Hardening

**Status:** ✅ Completed  
**Wave:** Wave 2A (Service Worker Network, Auth & Cache)  
**Covers:** `PERF-001`, `PERF-013`, `PERF-026`

---

## 1. Objective

Eliminate 2–4 sequential network round-trip waves across Service Worker clinical signing and pre-check workflows by parallelizing independent reads and removing redundant HTTP fetches, remove duplicate `readValidatedSigner()` IPC/JWT work in nested consultation helpers, replace 2-IPC expired Tier-2 cache refreshes with 1-IPC overwrites, coalesce concurrent `401` token/cache evictions, and separate `403 Forbidden` permission errors from `401 Unauthorized` session eviction.

---

## 2. Scope

**In Scope:**
- `extension/src/background/cover-sheet-service.js`: `fetchPhieuInWithMucBFallback()` query preference (`201`-first when `includeMucA && !includeMucB`), parallel preconditions in `runCoverSheetPhase()` Step B (Level 2) invoked by `assignCoverSheetSigner()`, and `401`-only eviction in `requestHisApi()`.
- `extension/src/background/muc-a-service.js`: `201`-first pre-check and post-check `fetchPhieuInWithMucBFallback()` usage.
- `extension/src/background/referral-service.js`: `{ includeNoiTru = true }` option on `fetchFourFormContext()`, parallel `loadDischargeSettings()` + `fetchFourFormContext()` in 4-form signing, and parallel preconditions in `signDirectorTwoForms()`.
- `extension/src/background/consultation-service.js`: Overlap `fetchStaffDirectory()` with `noiTruRes` when `secretaryCode` is empty, return consultation metadata from `resolvePatientAndConsultationIds()` / `resolveConsultationPatientId()` to eliminate duplicate `GET /nb-bien-ban-hoi-chan/{cid}` and non-blocking L1 sign return, and pass `{ bearerToken, signer }` down internal helper trees (`PERF-013`).
- `extension/src/background/preop-service.js`: Overlap `GET /nb-to-dieu-tri/ton-tai-to-dieu-tri` concurrently inside Wave 2 of `loadPatientClinicalContext()` alongside `GET /nb-to-dieu-tri/tong-hop` (D1), reuse single-fetched `noiTru` detail per RPC, treat `403` / `FORBIDDEN` as fail-closed without token eviction in `isLazyFallbackAuthError()`, and parallelize independent Pre-op read pairs (`orderPreopMedicine`, `runPreopMeal`, `signTreatmentSheetP088`).
- `extension/src/background/session-catalog-cache.js`: 1-IPC overwrite on successful expired Tier-2 refresh (`PERF-026`).
- `extension/src/background/his-api-service.js`: Coalesced concurrent `clearBearerToken()` per `(storage, apiOrigin)` and `401`-only eviction (`D2`).
- `extension/test/v516-phase-01-sw-network-auth-and-cache.test.mjs`.

**Out of Scope:**
- Content Script DOM traversal, lazy boot, and bundle splitting (Phase 02).
- Popup slimming, Mục A dirty-checks, and shared-domain cloning/scanning refactors (Phase 03).
- Cross-origin workflow state sharing (`SYNC-001`–`SYNC-003`, Phase 04).
- Adding blind RAM read caching inside `readBearerToken()` (explicitly rejected by **D3**).
- Legacy test suite reconciliation (Phase 05).

---

## 3. Requirements

### Functional
1. **Parallel Clinical Read Waves & Redundant Fetch Removal (`PERF-001`):**
   - `fetchPhieuInWithMucBFallback()` must query `chiDinhTuLoaiDichVu=201` first when `includeMucA && !includeMucB` (or explicit `preferQuery: "201"`), falling back to `200` only if `(includeMucA && !mucAMeta) || (includeMucB && !mucBMeta)` (never falling back solely for `formMeta` when only Mục A is requested); when `includeMucB` is requested, keep `200` first and fetch `201` only on miss.
   - `runCoverSheetPhase()` Step B (Level 2, invoked by `assignCoverSheetSigner()`), `executeSignFourFormsPipeline()` (`SIGN_REFERRAL_FOUR_FORMS` / `SIGN_DISCHARGE_FOUR_FORMS`), and `executeSignDirectorTwoForms()` must execute independent precondition reads (`loadDischargeSettings()`, `fetchPermissionCatalogWithCache(2202)`, `GET /nb-benh-an-to-bia/{id}` or `GET /phieu-in`) concurrently via `Promise.all`.
   - `fetchFourFormContext()` must support `{ includeNoiTru = true }` and skip `GET /noi-tru/{id}` when called from 4-form signing (`includeNoiTru: false`), returning `patientAddress: null` while keeping `includeNoiTru: true` for `getReferralStatus()` (and verifying `popup.js` preserves existing `patientAddress` when response `patientAddress` is `null`/empty).
   - `getConsultationContext()` must resolve settings before branching so that when `consultationSecretaryCode` is empty and `deps.staffCatalog` is absent, `fetchStaffDirectory()` runs in parallel with `noiTruRes` (or `dotDieuTriRes` for `clinic_consultation`).
   - `resolvePatientAndConsultationIds()` / `resolveConsultationPatientId()` must propagate fetched `consultationRecord` (`chair`, `maHoSo`, `tenNb`) to `executeSignConsultationExtract()`, and `executeSignConsultationExtract()` must call `addP205L2QueueItem(..., { ..., skipEnrichment: true })` so local queue insertion (~1ms) completes non-blockingly with `enqueuedL2: true`, `queueLength`, and `chair` without re-fetching `GET /nb-bien-ban-hoi-chan/{cid}` or stalling L1 sign response on HTTP enrichment (optionally triggering a detached best-effort background enrichment if metadata is still missing).
   - In `preop-service.js`, extend `loadPatientClinicalContext()` with optional `{ preCheckCreateSheet }` to run `GET /api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri` (**D1**) concurrently inside Wave 2 `Promise.all` alongside `GET /nb-to-dieu-tri/tong-hop` using `khoaId` resolved from Wave 1, passing `preCheckedExistsRes` into `createNewTreatmentSheet()` while keeping standalone `ton-tai-to-dieu-tri` intact when `createNewTreatmentSheet()` is invoked directly; within a single Pre-op RPC invocation, pass already-fetched `noiTru` data down across sub-steps instead of re-fetching `GET /noi-tru/{id}` 3–4×; parallelize independent read pairs (`GET /kho-thiet-lap-chon-kho/theo-tai-khoan` + `GET /nb-dv-thuoc/tong-hop` before conditional `PUT /kho-ton-kho/tong-hop`, `GET /nb-dv-suat-an/tong-hop` + `GET /dm-dv-ky-thuat/tong-hop` or `GET /noi-tru/{id}`, and `GET /phieu-in` + `GET /nb-to-dieu-tri/to-dieu-tri/{id}` when `preCheckPhieuIn` is not pre-supplied).
   - All write mutations (`POST`, `PUT`, `PATCH`, `POST /trinh-ky`) must remain strictly sequential after their precondition wave succeeds.

2. **Internal Consultation Auth Reuse (`PERF-013`, D3):**
   - `resolvePatientAndConsultationIds()`, `resolveConsultationPatientId()`, `getConsultationExtractStatus()`, and internal helpers invoked by `getConsultationContext()`, `executeSignConsultationExtract()`, and `addP205L2QueueItem()` must accept an optional validated `auth` (`{ bearerToken, signer }`) object and skip redundant `readValidatedSigner()` calls when provided.
   - Do not add blind RAM caching inside `readBearerToken()`.

3. **1-IPC Cache TTL Overwrite, Coalesced 401 Eviction & 403 Separation (`PERF-026`, D2):**
   - When `fetchWithTwoTierCache()` encounters an expired Tier-2 cache entry, do not call `storage.remove(cacheKey)` before attempting the network refresh. If refresh succeeds (`result?.ok && resolvedToken`), overwrite `cacheKey` in 1 `storage.set()` IPC; only call `storage.remove(cacheKey)` if `!resolvedToken` or refresh fails (`!result?.ok`).
   - `clearBearerToken(storage, apiOrigin)` must coalesce concurrent calls for the same `(storage, resolvedOrigin)` via an in-flight `WeakMap<StorageArea, Map<string, Promise>>` so simultaneous `401` responses from a `Promise.all` batch trigger exactly 1 key-discovery scan and 1 batched `storage.remove([...keys])`.
   - Across `cover-sheet-service.js` and `his-api-service.js`, invoke `clearBearerToken()` exclusively on HTTP `401`. On HTTP `403`, return a structured permission-denied error (`{ ok: false, code: "FORBIDDEN", status: 403, message }`) without deleting bearer tokens or catalog caches, and ensure `preop-service.js` `isLazyFallbackAuthError()` treats `code === "FORBIDDEN"` / `status === 403` as fail-closed.

### Non-Functional
- Preserve exact `401` short-circuit behavior across `Promise.all` read waves (if any concurrent read fails with `401`, evict once and abort before issuing any write request).
- Zero `eval`, `new Function`, or dynamic `import()` in `extension/src/background/*`.
- Maintain full Chrome 112+ MV3 compatibility and zero external runtime dependencies.

---

## 4. How to Implement

1. **`extension/src/background/session-catalog-cache.js` (`PERF-026`):**
   - Locate the expired Tier-2 branch in `fetchWithTwoTierCache()` (`~L201`). Remove the eager `await storage.remove(cacheKey)` before refresh.
   - Track whether an expired Tier-2 entry existed (`hasExpiredStorageEntry = true`). After the refresh attempt:
     - If `!resolvedToken` or `!result?.ok`: call `await storage.remove(cacheKey)` inside `try/catch` to clear stale invalid cache data.
     - If `result?.ok`: let the existing `try { await storage.set({ [cacheKey]: cacheEntry }); } catch {}` overwrite `cacheKey` in a single IPC.

2. **`extension/src/background/his-api-service.js`, `cover-sheet-service.js` & `preop-service.js` (`PERF-026`, D2):**
   - In `his-api-service.js`, introduce `const clearTokenInFlightByStorage = new WeakMap();` keyed by `storage` → `Map<string, Promise<void>>` keyed by `resolvedOrigin`.
   - Inside `clearBearerToken(storage, apiOrigin)`: wrap `runWithStorageLock()` at the entry of `clearBearerToken()`—look up an existing promise for `(storage, resolvedOrigin)` and return it immediately if active; otherwise store the async work promise and clean it up in `.finally()` only when `originMap.get(resolvedOrigin) === executionPromise`.
   - Update status checks in `cover-sheet-service.js` (`requestHisApi`, `L290`) and `his-api-service.js` (`L401`, `L491`, `L525`, `L644`):
     - `if (res.status === 401)` → `await clearBearerToken(storage, resolvedApiOrigin)` + return `UNAUTHORIZED` error.
     - `if (res.status === 403)` → in `cover-sheet-service.js` `requestHisApi()`, read optional JSON `message` (falling back to `defaultPermissionMessage` or `${errorLabel} (HTTP 403)`) and return `{ ok: false, code: "FORBIDDEN", status: 403, message }`; in `his-api-service.js`, return `{ ok: false, code: "FORBIDDEN", status: 403, message }` **without** calling `clearBearerToken()`.
   - In `preop-service.js`, ensure `isLazyFallbackAuthError()` treats `res.code === "FORBIDDEN"` / `res.status === 403` as fail-closed alongside `AUTH_ERROR_CODES`.

3. **`extension/src/background/cover-sheet-service.js` & `extension/src/background/muc-a-service.js` (`PERF-001`):**
   - In `fetchPhieuInWithMucBFallback()`: add `preferQuery = includeMucA && !includeMucB ? "201" : "200"` option. Build query order `[preferQuery, preferQuery === "201" ? "200" : "201"]`, and fall back to the second query only when `(includeMucB && !mucBMeta) || (includeMucA && !mucAMeta)` (do not fall back solely for `formMeta` when only Mục A is requested).
   - In `runCoverSheetPhase()` Step B (Level 2, `L980-1028`, invoked by `assignCoverSheetSigner()`), launch `[settingsPromise, catalogPromise, l2GetPromise]` via `Promise.all` (reading `settings` before or via `settingsPromise`, `fetchPermissionCatalogWithCache(2202)`, and `GET /nb-benh-an-to-bia/{id}` simultaneously), then evaluate errors deterministically in precedence order: `AUTH_ERROR_CODES` across `[catalogRes, l2GetRes]` (`fatalAuth: true`), then `!catalogRes.ok`, then `!directorLookup.ok`, then `!l2GetRes.ok`.

4. **`extension/src/background/referral-service.js` (`PERF-001`):**
   - Add `{ includeNoiTru = true }` to `fetchFourFormContext()`. Only add `GET /noi-tru/{id}` to the internal `Promise.all` when `includeNoiTru === true` (returning `patientAddress: null` when `false`, which `popup.js` L1347/L3039 already guards via `if (addrText)` so existing displayed address is preserved).
   - In `executeSignFourFormsPipeline()` (`L742-757`), launch `loadDischargeSettings()` concurrently with `fetchFourFormContext({ ..., includeNoiTru: false })`.
   - In `executeSignDirectorTwoForms()` (`L1387-1425`), run `loadDischargeSettings()`, `fetchPermissionCatalogWithCache(2202)`, and `GET /phieu-in` concurrently via `Promise.all`, checking auth/catalog/director errors before inspecting `phieuInRes`.

5. **`extension/src/background/consultation-service.js` (`PERF-001`, `PERF-013`):**
   - Thread optional `auth` (`{ bearerToken, signer }`) into `resolvePatientAndConsultationIds()`, `resolveConsultationPatientId()`, and `getConsultationExtractStatus()` so `getConsultationContext()`, `executeSignConsultationExtract()`, and `addP205L2QueueItem()` perform only 1 `readValidatedSigner()` IPC per top-level RPC.
   - In `getConsultationContext()`, resolve settings before the patient lookup branch and overlap `fetchStaffDirectory()` inside `Promise.all` alongside `noiTruRes` (or `dotDieuTriRes` for `clinic_consultation`) whenever `!deps.staffCatalog && !String(settings.consultationSecretaryCode ?? "").trim()`.
   - Extend `resolvePatientAndConsultationIds()` / `resolveConsultationPatientId()` to return optional `consultationRecord` (`chair`, `maHoSo`, `tenNb`) when it already fetched `/nb-bien-ban-hoi-chan/{cid}`. In `executeSignConsultationExtract()`, pass this metadata into `addP205L2QueueItem(..., { ..., skipEnrichment: true })` so local queue write completes immediately without any blocking HTTP enrichment RTT (preserving `enqueuedL2` and `queueLength`), and optionally fire-and-forget non-blocking enrichment if metadata is still missing.

6. **`extension/src/background/preop-service.js` (`PERF-001`, D1):**
   - Extend `loadPatientClinicalContext()` with optional `{ preCheckCreateSheet?: { thoiGianYLenh, createUri } }`: after Wave 1 (`patientRes`, `noiTruRes`, `vitalsRes`) resolves `khoaId`, run Wave 2 `Promise.all` with `GET /nb-to-dieu-tri/tong-hop?dsLoai=10` and `GET /nb-to-dieu-tri/ton-tai-to-dieu-tri`. Pass `{ preCheckedExistsRes }` into `createNewTreatmentSheet()` while keeping standalone `GET /nb-to-dieu-tri/ton-tai-to-dieu-tri` intact when `createNewTreatmentSheet()` is called directly.
   - Pass pre-fetched `noiTru` / `clinicalContext` across Pre-op helper calls within `runPreopCareLevel2`, `runPreopEnema`, `runPreopMedicine`, `runPreopCement`, and `runPreopMeal` to eliminate 3–4× duplicate `GET /noi-tru/{id}` fetches per RPC.
   - Parallelize independent read pairs via `Promise.all`: `(GET /kho-thiet-lap-chon-kho/theo-tai-khoan, GET /nb-dv-thuoc/tong-hop)` in `orderPreopMedicine()` before conditional `PUT /kho-ton-kho/tong-hop`; `(GET /nb-dv-suat-an/tong-hop, GET /dm-dv-ky-thuat/tong-hop)` (or `GET /noi-tru/{id}` when `clinicalContext` is absent) in `runPreopMeal()`; and `(GET /phieu-in, GET /nb-to-dieu-tri/to-dieu-tri/{id})` in `signTreatmentSheetP088()` when `preCheckPhieuIn` is not pre-supplied (checking `AUTH_ERROR_CODES` first and returning `already_signed` immediately if `preStatus.signed`).

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Modify | `extension/src/background/session-catalog-cache.js` | 1-IPC overwrite on expired Tier-2 cache refresh; remove only on failed/unauthenticated refresh |
| Modify | `extension/src/background/his-api-service.js` | Coalesce concurrent `clearBearerToken()` per `(storage, apiOrigin)`; separate `403` from `401` eviction |
| Modify | `extension/src/background/cover-sheet-service.js` | `201`-first fallback preference, parallel `runCoverSheetPhase()` Step B (L2) reads, `401`-only eviction |
| Modify | `extension/src/background/muc-a-service.js` | Use `201`-first query preference in Mục A pre/post checks |
| Modify | `extension/src/background/referral-service.js` | `includeNoiTru: false` during 4-form signing, parallel preconditions in 4-form & director 2-form signing |
| Modify | `extension/src/background/consultation-service.js` | Parallel `fetchStaffDirectory`, reuse resolved consultation metadata, pass `{ bearerToken, signer }` internally |
| Modify | `extension/src/background/preop-service.js` | Overlap `ton-tai-to-dieu-tri` in Wave 2 (D1), reuse `noiTru`, `403` fail-closed, parallelize read pairs |
| Create | `extension/test/v516-phase-01-sw-network-auth-and-cache.test.mjs` | Single comprehensive verification suite for Wave 2A |

---

## 6. Dependencies

- `v5.15` codebase baseline (`418/418` passing tests).
- Independent of Phases 02, 03, and 04; legacy wave/mock-order assertions impacted by parallel reads or `403` non-eviction are reconciled in Phase 05.

---

## 7. Constraints

- **Strict Write Ordering:** Never parallelize dependent writes (`POST`/`PUT`/`PATCH`/`trinh-ky`).
- **D1 Compliance:** Do NOT delete `GET /api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri`; only overlap it with independent reads.
- **D2 Compliance:** HTTP `403` must never evict `hisBearerToken::*` or session catalog caches; HTTP `401` must always evict them.
- **D3 Compliance:** Do NOT add blind RAM read-caching to `readBearerToken()`.
- **Bundle Invariant:** Zero dynamic `import()` in `extension/src/background/*`.

---

## 8. Acceptance Criteria

1. Pre-check reads in `runCoverSheetPhase()` Step B (`assignCoverSheetSigner`), `executeSignFourFormsPipeline`, `executeSignDirectorTwoForms`, `getConsultationContext`, and `preop-service.js` overlap concurrently in `Promise.all` (proven by deferred mock `fetchImpl` barriers), while write calls execute strictly sequentially afterward.
2. Mục A queries `201` first (2 `phieu-in` RTTs total when P123 is under `201`), 4-form signing skips `GET /noi-tru/{id}`, `loadPatientClinicalContext` Wave 2 overlaps `ton-tai-to-dieu-tri` alongside `tong-hop` (while direct `createNewTreatmentSheet()` still issues `ton-tai-to-dieu-tri`), and consultation L1 sign + non-blocking `addP205L2QueueItem(..., { skipEnrichment: true })` issues at most 1 `GET /nb-bien-ban-hoi-chan/{cid}`.
3. Nested consultation RPCs (`getConsultationContext`, `executeSignConsultationExtract`) invoke `readValidatedSigner()` / `storage.session.get` for auth once per RPC.
4. Expired Tier-2 cache refresh issues 0 `storage.remove()` calls when refresh succeeds (1 `storage.set()` overwrite) and 1 `storage.remove()` when refresh fails.
5. Three simultaneous `401` responses in a `Promise.all` batch trigger exactly 1 `clearBearerToken()` scan and 1 batched `storage.remove()`; an HTTP `403` response returns permission denied while leaving bearer token and catalog caches intact.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v516-phase-01-sw-network-auth-and-cache.test.mjs`
- **Required Verification Coverage (Node.js `node:test` & `node:assert/strict`):**
  - **Parallel Read Waves & Write Ordering (`PERF-001`):** Deferred barrier mock `fetchImpl` proving `runCoverSheetPhase` Step B (`assignCoverSheetSigner`), `signReferralFourForms` (`includeNoiTru: false`), `signDirectorTwoForms`, `getConsultationContext` (overlapping `fetchStaffDirectory` with `noiTruRes`), and `preop-service` (Wave 2 `ton-tai-to-dieu-tri` overlapped, single `GET /noi-tru/{id}`, parallel drug/warehouse, meal/tech-service, and `phieu-in`/`to-dieu-tri` reads) resolve independent reads concurrently while sequencing all `POST`/`PATCH`/`trinh-ky` writes strictly after.
  - **Mục A `201`-First & Consultation Metadata Reuse (`PERF-001`):** Verify Mục A pre/post checks hit `201` first without fetching `200` when P123 is found in `201`, and `executeSignConsultationExtract` + `addP205L2QueueItem` (`skipEnrichment: true`) performs only 1 `GET /nb-bien-ban-hoi-chan/{cid}` without blocking L1 sign return.
  - **Single-Auth Consultation Flow (`PERF-013`):** Spy on `storage.get` during `getConsultationContext` and `executeSignConsultationExtract` confirming `readValidatedSigner()` token reads occur once per RPC.
  - **1-IPC Cache Overwrite, Coalesced 401 & `403` Non-Eviction (`PERF-026`):** Verify 0 `storage.remove` + 1 `storage.set` on successful expired Tier-2 refresh; verify `storage.remove` executes on failed refresh; trigger 3 concurrent `401`s and assert `clearBearerToken` performs 1 `storage.remove`; trigger `403` and assert token + `hisPermCatalog` remain untouched in `storage.session`.
