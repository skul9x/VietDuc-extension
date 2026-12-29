# Phase 02: Background Pre-Op Service Cleanup & Legacy Cache Pruning

**Status:** ✅ Completed  
**Covers:** D1/D3 removal of `runPreopEnema()`, `projectReceptionCounters()`, and `RUN_PREOP_ENEMA` routing; `runPreopMedicine()` direct `CARE_CREATED -> COMPLETED` flow; `runPreopCement()` updated copy and clean `data` payload; explicit legacy `hisReceptionCounter::` cache pruning in `his-api-service.js`

---

## 1. Objective

Remove the dead Enema execution pipeline and its `dm-quay-tiep-don` reception-counter cache from the Service Worker, verify that `runPreopMedicine()` executes seamlessly directly after `CARE_CREATED` (and after upgrading a legacy `ENEMA_ORDERED` session), update `runPreopCement()` outcome copy/payload to drop obsolete Enema phrasing, and ensure `his-api-service.js` still explicitly prunes orphaned `hisReceptionCounter::*` keys during token-clear and `401` evictions.

---

## 2. Scope

**In Scope:**
- `extension/src/background/preop-service.js`: Remove Enema-only imports (`fetchWithTwoTierCache`, 7 deleted `preop-domain.js` helpers), delete `projectReceptionCounters()` and `runPreopEnema()`, update `runPreopMedicine()` JSDoc, update `buildCementOutcomeSummary()` wording, and remove redundant `skippedEnema: true` field from `runPreopCement()` response `data`.
- `extension/src/background/his-api-service.js`: Remove `runPreopEnema` import, replace `STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX` with module-private `LEGACY_CATALOG_CACHE_PREFIXES = Object.freeze(["hisReceptionCounter::"])` spread into `CATALOG_CACHE_PREFIXES`, and remove the `MESSAGE_TYPES.RUN_PREOP_ENEMA` dispatch branch.
- `extension/test/v520-phase-02-background-preop-service-and-cache-pruning.test.mjs`: Single comprehensive background service, router, upgrade-migration, and legacy-cache-pruning test suite for Phase 02.

**Out of Scope:**
- Shared constants/domain/view-model edits (Phase 01).
- Popup UI, `guide.html`, and `README.md` edits (Phase 03).
- Fixture deletion, legacy test reconciliation, `extension/dist/` rebuild, and QA checklist (Phase 04).

---

## 3. Requirements

### Functional
1. **`extension/src/background/preop-service.js`:**
   - Remove unused imports:
     - From `../shared/preop-domain.js`: `buildEnemaCreatePayload`, `buildEnemaTinhTienPayload`, `hasExistingEnemaOrder`, `selectEnemaServiceItem`, `selectPreferredPaymentType`, `resolvePreferredPaymentTypeId`, `selectWardExecutionRoom`.
     - From `./session-catalog-cache.js`: `fetchWithTwoTierCache` (only `runPreopEnema` called it in this file; keep `listStorageKeys`).
     - Keep `PREOP_SERVICE_ACTIVE_REFUND_STATES` (still used by `runPreopMeal`).
   - Delete `function projectReceptionCounters(rawData)` (~lines 276–291).
   - Delete `export async function runPreopEnema(rawInput, deps = {})` (~lines 1845–2179).
   - Update `runPreopMedicine()` JSDoc to `Flow 2 (CARE_CREATED -> COMPLETED)`. Confirm it reads state via `readPreopSessionState()` (which invokes `sanitizePreopSessionState()`, migrating legacy `ENEMA_ORDERED` -> `CARE_CREATED`), validates via `validatePreopStageTransition(state, "medicine")`, executes order-set `21605` prescribing + `Agatop -> Stiprol` fallback + Department Head `"Đồng ý"` + `P088` signing, and transitions directly to `PREOP_STAGES.COMPLETED`.
   - Update `buildCementOutcomeSummary()` prefix from:
     - ``Đã hoàn tất CBM Bơm xi măng (Tờ #${toDieuTriId}) — ${drugSummary} & ký Tờ điều trị (P088) (đã bỏ qua Thụt tháo & Agatop/Stiprol)``
     to:
     - ``Đã hoàn tất CBM Bơm xi măng (Tờ #${toDieuTriId}) — ${drugSummary} & ký Tờ điều trị (P088) (đã bỏ qua Agatop/Stiprol)``
   - Update `runPreopCement()` JSDoc to **mandatorily** remove `"09090090"` (and any `"17891"` mention) — e.g., replace `*  - Issues 0 Enema (\`09090090\`) calls and 0 \`Stiprol\` (\`46119\`) lookup/route calls.` with `*  - Issues 0 \`Stiprol\` (\`46119\`) lookup/route calls.` — so Phase 04's raw-source dead-code audit for `09090090` passes cleanly. Remove dead `skippedEnema: true` boolean from the returned `data` object while preserving `skippedDrugs: excludedItems`, `preExistingEnemaWarning`, `preExistingEnemaDrugs`, `detectPreExistingCementEnemaDrugs()`, and fail-closed `OUT_OF_STOCK_ALL`.
   - Update `runPreopMeal()` JSDoc header from `Flow 4 (Independent)` to `Flow 3 (Independent)` to stay consistent with `Flow 1` (`runPreopCareLevel2`) and `Flow 2` (`runPreopMedicine`).
2. **`extension/src/background/his-api-service.js`:**
   - Remove `runPreopEnema` from the `./preop-service.js` import block.
   - Define module-private legacy pruning array immediately above `CATALOG_CACHE_PREFIXES`:
     ```js
     const LEGACY_CATALOG_CACHE_PREFIXES = Object.freeze([
       "hisReceptionCounter::",
     ]);
     const CATALOG_CACHE_PREFIXES = Object.freeze([
       STORAGE_KEYS.STAFF_CATALOG_ORIGIN_PREFIX,
       STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX,
       ...LEGACY_CATALOG_CACHE_PREFIXES,
     ]);
     ```
     This keeps zero `STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX` references while guaranteeing stale `hisReceptionCounter::*` keys in `chrome.storage.session` are still purged via `collectOriginCatalogKeysForEviction(storage, resolvedOrigin, CATALOG_CACHE_PREFIXES)` inside `clearBearerToken()` on token clear and `401` eviction (supporting both Chrome 130+ `storage.getKeys()` and Chrome 112–129 `storage.get(null)` fallback, without affecting other origins). Note: `chrome.runtime.onInstalled` is intentionally omitted from `service-worker.js` because `chrome.storage.session` is ephemeral per browser session, `extension/test/setup.mjs` does not stub `chrome.runtime.onInstalled`, and lazy read-time migration + `clearBearerToken()` pruning already handles mid-session upgrades safely.
   - Delete the `if (message.type === MESSAGE_TYPES.RUN_PREOP_ENEMA) { ... }` block from the message handler.
   - Keep `GET_PREOP_PIPELINE_STATE`, `RUN_PREOP_CARE_LEVEL2`, `RUN_PREOP_MEDICINE`, `RUN_PREOP_MEAL`, and `RUN_PREOP_CEMENT` routing intact.

### Non-Functional
- **Zero Enema Network Traffic:** Standard 2-step flow (`runPreopCareLevel2` -> `runPreopMedicine`) makes 0 requests to `/dm-dv-ky-thuat/tong-hop?ma=09090090`, `/dm-quay-tiep-don/theo-tai-khoan`, or `/nb-dv-cdha-tdcn-pt-tt`.
- **Preserved Concurrency & Security:** `runWithPatientPreopLock`, `broadcastPreopPipelineUpdate`, token origin isolation, and `401` eviction remain intact.
- **No Unintended Edits:** `session-catalog-cache.js` retains `fetchWithTwoTierCache` untouched (used by `his-api-service.js` and `cover-sheet-service.js`).

---

## 4. How to Implement

1. Edit `extension/src/background/preop-service.js`:
   - Remove the 7 deleted `preop-domain.js` imports and `fetchWithTwoTierCache`.
   - Delete `projectReceptionCounters()` and `runPreopEnema()`.
   - Update `runPreopMedicine()` JSDoc.
   - Update `buildCementOutcomeSummary()` prefix, `runPreopCement()` JSDoc, and remove `skippedEnema: true` from `runPreopCement()` return `data`.
2. Edit `extension/src/background/his-api-service.js`:
   - Remove `runPreopEnema` import.
   - Replace `STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX` in `CATALOG_CACHE_PREFIXES` with `...LEGACY_CATALOG_CACHE_PREFIXES`.
   - Delete the `MESSAGE_TYPES.RUN_PREOP_ENEMA` routing branch.
3. Create `extension/test/v520-phase-02-background-preop-service-and-cache-pruning.test.mjs` verifying all flows, router contracts, upgrade migration, and legacy cache pruning.

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Modify | `extension/src/background/preop-service.js` | Delete `runPreopEnema`, `projectReceptionCounters`, unused imports, and `skippedEnema`; update `runPreopMedicine` JSDoc and `buildCementOutcomeSummary` copy |
| Modify | `extension/src/background/his-api-service.js` | Remove `runPreopEnema` import & `RUN_PREOP_ENEMA` route; keep explicit legacy `"hisReceptionCounter::"` pruning in `CATALOG_CACHE_PREFIXES` |
| Create | `extension/test/v520-phase-02-background-preop-service-and-cache-pruning.test.mjs` | Single comprehensive background service, router, migration, and cache-pruning test suite for Phase 02 |

---

## 6. Dependencies

- Phase 01 completed (`constants.js`, `preop-domain.js`, `ui-helpers.js`).
- Zero new runtime or dev dependencies.

---

## 7. Constraints

- Keep `PREOP_SERVICE_ACTIVE_REFUND_STATES` imported and used in `runPreopMeal()`.
- Keep `fetchWithTwoTierCache` exported from `extension/src/background/session-catalog-cache.js`.
- Do not touch `resolveSubstitutionsForOutOfStock()`, `hasOrderedReplacementDrug()`, `buildMedicineOutcomeSummary()`, `detectPreExistingCementEnemaDrugs()`, or `approveDeptHeadAndSignP088()`.
- Keep `"hisReceptionCounter::"` strictly inside `LEGACY_CATALOG_CACHE_PREFIXES` in `his-api-service.js` (never reintroduced to `constants.js`).

---

## 8. Acceptance Criteria

1. `runPreopEnema` is not exported from `preop-service.js`; `projectReceptionCounters` and `fetchWithTwoTierCache` import are removed from `preop-service.js`.
2. `runPreopCareLevel2()` -> `runPreopMedicine()` completes cleanly in 2 steps with `0` Enema/reception-counter HTTP calls, preserves `Agatop -> Stiprol` fallback, and signs `P088`.
3. `getPreopPipelineState()`, `runPreopMedicine()`, and `runPreopCement()` seamlessly migrate a persisted legacy `ENEMA_ORDERED` session entry to `CARE_CREATED` and reuse `toDieuTriId` with zero duplicate sheet creation.
4. `runPreopCement()` emits `"(đã bỏ qua Agatop/Stiprol)"` with zero `"Thụt tháo"` wording, omits `data.skippedEnema`, preserves `data.skippedDrugs` and pre-existing `Agatop`/`Stiprol` warnings, and fails closed on `OUT_OF_STOCK_ALL`.
5. `createMessageHandler()` no longer handles `"RUN_PREOP_ENEMA"` (returns `false`) while routing all 5 remaining Pre-Op messages properly.
6. Clearing bearer token / `401` eviction for Origin A deletes `hisReceptionCounter::<originA>::*` along with staff/permission caches while leaving Origin B keys untouched.
7. Phase 02 test suite passes 100% (0 failures, 0 skipped) once implemented.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v520-phase-02-background-preop-service-and-cache-pruning.test.mjs`
- **Required Verification Coverage (`node:test` + `node:assert/strict`):**
  1. **2-step background flow & `Agatop -> Stiprol` preservation:** runs `runPreopCareLevel2()` -> `runPreopMedicine()` from `IDLE` (both `Agatop` in-stock and `Agatop` out-of-stock triggering `Stiprol` substitution), asserting `stage === "COMPLETED"`, `P088` signed, and `0` calls to `/dm-dv-ky-thuat/tong-hop`, `/dm-quay-tiep-don/theo-tai-khoan`, or `/nb-dv-cdha-tdcn-pt-tt`.
  2. **Legacy `ENEMA_ORDERED` session upgrade replay:** seeds `chrome.storage.session` with `{ stage: "ENEMA_ORDERED", toDieuTriId: 1281905, thoiGianYLenh: "2026-12-29 08:00:00", templateCase: "lung" }`; verifies `getPreopPipelineState()` returns `stage: "CARE_CREATED"`, `toDieuTriId: 1281905`; verifies both `runPreopMedicine()` and `runPreopCement()` reuse `1281905` with `0` `POST /api/his/v1/nb-to-dieu-tri` calls.
  3. **Cement Pre-Op updated contract:** tests `runPreopCement()` from `IDLE` and `CARE_CREATED`, asserting message contains `"(đã bỏ qua Agatop/Stiprol)"` and does NOT contain `"Thụt tháo"`, `"skippedEnema" in res.data === false`, `res.data.skippedDrugs` contains excluded `Agatop`, pre-existing `Agatop`/`Stiprol` warning still fires, and `OUT_OF_STOCK_ALL` fails closed without signing `P088`.
  4. **Service exports & MV3 message router:** asserts `preopService.runPreopEnema === undefined`; dispatches `"RUN_PREOP_ENEMA"` to `createMessageHandler()` and asserts it returns `false` (unhandled); confirms `GET_PREOP_PIPELINE_STATE`, `RUN_PREOP_CARE_LEVEL2`, `RUN_PREOP_MEDICINE`, `RUN_PREOP_CEMENT`, and `RUN_PREOP_MEAL` still dispatch cleanly.
  5. **Explicit legacy `hisReceptionCounter::` cache pruning:** seeds `hisReceptionCounter::http://10.212.1.100:2301::4586` (Origin A) and `hisReceptionCounter::https://api-his.vduh.org::9001` (Origin B) alongside staff/permission caches; triggers `clearBearerToken(storage, HIS_API_ORIGIN)` (Origin A) under **both** Chrome 130+ (`supportsGetKeys: true`) and Chrome 112–129 (`supportsGetKeys: false`) storage paths (matching `v515-phase-04`), and confirms Origin A's `hisReceptionCounter::` key is deleted while Origin B's keys remain intact.
