# Phase 04: Cross-Origin Clinical Workflow State Sync

**Status:** ✅ Completed  
**Wave:** Wave 2D (Cross-Origin Clinical Workflow State Sync)  
**Covers:** `SYNC-001`, `SYNC-002`, `SYNC-003`

---

## 1. Objective

Unify persistent and session clinical workflow state across both Viet Duc Hospital HIS mirror origins (`http://10.212.1.100:2320` / `:2301` and `https://his.vduh.org` / `https://api-his.vduh.org`) so clinicians seamlessly retain: (1) the **P205 Level-2 Chair signing queue (`DS chờ ký Chủ tọa (P205 C2)`)**, `"Đã lưu DS"` state, and active batch locks/progress (`SYNC-001`), (2) remembered **Consultation P205 L1/L2 signed status** reconciled with authoritative Server Truth (`SYNC-002`), and (3) **Pre-operative Preparation (`Pre-op`) pipeline stage and meal dates** (`SYNC-003`)—while preserving strict per-origin isolation for Bearer Tokens and API Catalog caches (**D5**).

---

## 2. Scope

**In Scope:**
- `extension/src/shared/constants.js` & `extension/src/shared/url-parser.js`: Canonical `HIS_SHARED_WORKFLOW_SCOPE = "vduh-his"`, `P205_L2_QUEUE_SCHEMA_VERSION = 2`, `P205_SIGNED_CACHE` constants/storage keys, and `resolveHisSharedWorkflowScope()`.
- `extension/src/shared/ui-helpers.js` & `extension/src/shared/consultation-domain.js`: Shared-scope `getP205L2QueueStorageKey()` / `getP205L2BatchStateStorageKey()` / `getP205SignedCacheStorageKey()`, `getLegacyP205L2OriginStorageKeys()`, plus `sanitizeP205SignedCache()`, `upsertP205SignedCache()`, and `findLatestP205SignedRecord()`.
- `extension/src/background/consultation-service.js`: Shared-scope `enqueueP205QueueMutation()` & `defaultBatchInFlightMap`, non-reentrant single-owner idempotent v1→v2 migration merging legacy LAN + VDUH queues/batch snapshots, `hisP205SignedCache` updates (folded into per-item batch `storage.local.set()` to keep `<= 1` write/item) & Server-Truth reconciliation (including removing stale queue entries when server confirms `level2Signed === true`).
- `extension/src/shared/preop-domain.js` & `extension/src/background/preop-service.js`: Shared-scope `buildPreopSessionKey()` / `selectPreopSessionKeysToPrune()` / `prunePreopSessionStates()`, shared `defaultInFlightMap` lock key (`${sharedScope}::${patientId}`), and `sharedScope` field on `PREOP_PIPELINE_UPDATED` broadcasts.
- `extension/src/popup/popup.js`: Cross-origin `hisP205SignedCache` memory hydration + `storage.onChanged` live sync + remembered fallback display before/without Server Truth, and `sharedScope`-based `PREOP_PIPELINE_UPDATED` listener matching.
- `extension/test/v516-phase-04-cross-origin-workflow-sync.test.mjs`.

**Out of Scope:**
- Sharing `hisBearerToken::*`, `hisTokenCapturedAt::*`, `hisStaffCatalog::*`, `hisPermCatalog::*`, or `hisReceptionCounter::*` across origins (strictly forbidden by **D5**).
- Legacy test reconciliation across `v56`/`v511`/`v514`/`v515` suites (Phase 05).

---

## 3. Requirements

### Functional
1. **Shared Workflow Scope Resolution (`D4`, `D5`):**
   - `resolveHisSharedWorkflowScope(urlOrOrigin)` must be idempotent: map all 4 authorized Viet Duc HIS origins (`http://10.212.1.100:2320`, `http://10.212.1.100:2301`, `https://his.vduh.org`, `https://api-his.vduh.org`) AND already-canonical `"vduh-his"` to `"vduh-his"` (`HIS_SHARED_WORKFLOW_SCOPE`), return `parsed.origin` for other valid HTTP(S) URLs/origins, and return `""` for empty/null inputs (callers that default `apiOrigin = HIS_API_ORIGIN` resolve to `"vduh-his"`).

2. **Shared P205 Level-2 Chair Queue, Shared Batch Lock & Idempotent Non-Reentrant Migration (`SYNC-001`):**
   - `getP205L2QueueStorageKey(apiOrigin)` and `getP205L2BatchStateStorageKey(apiOrigin)` must return `"hisP205L2Queue::vduh-his"` and `"hisP205L2Batch::vduh-his"` for both Viet Duc origins.
   - `enqueueP205QueueMutation` and `defaultBatchInFlightMap` must key locks and active-batch state by `resolveHisSharedWorkflowScope(apiOrigin)` so a batch running on `his.vduh.org` prevents concurrent mutation or duplicate batch starts on `10.212.1.100:2320` (and vice versa).
   - **Non-Reentrant Lock Hygiene:** `enqueueP205QueueMutation(workflowScope, ...)` MUST NEVER be nested for the same `workflowScope` (nesting deadlocks the promise chain / Web Lock). Migration must use an internal unlocked helper `ensureP205SharedQueueMigratedUnlocked()` executed **inside** `enqueueP205QueueMutation()`.
   - On `getP205L2QueueState()`, read `[schemaVersionKey, queueKey, batchKey]` in 1 fast-path `localStorage.get()` and only enter `enqueueP205QueueMutation(workflowScope, ...)` when `needsMigration || needsPrune || needsRecovery`. Inside the lock (when `workflowScope === HIS_SHARED_WORKFLOW_SCOPE` and not yet cached in `migratedScopesByStorage` `WeakMap`), double-check `schemaVersion < 2` and run idempotent single-owner migration:
     - Read `[schemaVersionKey, sharedQueueKey, sharedBatchKey, ...legacyLanAndVduhQueueAndBatchKeys]` in 1 `localStorage.get()`.
     - Merge and deduplicate queue entries across legacy LAN, legacy VDUH, and shared keys via `sanitizeP205L2Queue` (Last-Write-Wins by `updatedAt`, 14-day TTL, 100-item cap).
     - Select the newest non-running batch snapshot by `finishedAt ?? startedAt` if no shared snapshot exists.
     - Persist merged queue, batch snapshot, and `hisP205L2SchemaVersion: 2` in **1 atomic `storage.set()`**, then remove existing legacy origin keys in **1 batched `storage.remove(existingLegacyKeys)`** only after `writeRes.ok` succeeds.
   - `executeRunP205L2BatchSign` must continue using the calling tab's `apiOrigin` and its origin-isolated `bearerToken`.

3. **Shared Consultation Signed-Status Cache + Server-Truth Reconciliation (`SYNC-002`):**
   - Persist `hisP205SignedCache` in `chrome.storage.local` under a workflow-scoped key `getP205SignedCacheStorageKey(apiOrigin)` (`"hisP205SignedCache::vduh-his"` for both Viet Duc origins, preserving custom-origin isolation) as a prototype-safe keyed dictionary by `consultationId` (14-day TTL, max 200 entries pruned LRU/oldest `updatedAt`), storing `{ consultationId, patientId, level1Signed, level1DigitallySigned, level2Signed, level1TrangThai, level2TrangThai, signerName, level2SignerName, chairCode, chairName, updatedAt }`.
   - Update `hisP205SignedCache` (skipping redundant writes when status is unchanged):
     - On `getConsultationExtractStatus()` (**Server Truth** always overwrites local cache; if server reports `level2Signed === true` and no batch is active for `workflowScope`, also reconcile the shared P205 L2 queue by removing any stale entry for that `consultationId`).
     - On `executeSignConsultationExtract()` (`level1Signed: true`).
     - On `executeRunP205L2BatchSign()` (`assigned`/`alreadySigned` → `level2Signed: true`; `waitingL1` → `level1Signed: true, level1DigitallySigned: false`), folding the signed-cache patch into the **same** per-item `localStorage.set({ [queueKey], [batchKey], [signedCacheKey] })` call to preserve `<= 1` `storage.local.set()` per item. Standalone status/sign cache writes use a separate lightweight per-scope lock so a running batch does not stall status updates.
   - In Popup Tab 2, hydrate `hisP205SignedCache` from `chrome.storage.local` (and sync via `chrome.storage.onChanged`), tracking `consultationExtractServerLoaded` (reset on patient/consultation change): when opening a patient/consultation on either LAN or `his.vduh.org`, immediately show remembered C1/C2 signed status (with a clear remembered indicator) while `GET_CONSULTATION_STATUS` is loading or when auth token is temporarily missing, and overwrite immediately with **Server Truth** once `GET_CONSULTATION_STATUS` resolves.

4. **Shared Pre-op Pipeline State Across Both Viet Duc Origins (`SYNC-003`):**
   - `buildPreopSessionKey(apiOrigin, patientId, signerNhanVienId)` must normalize `apiOrigin` via `resolveHisSharedWorkflowScope(apiOrigin)` → `hisPreopPipeline::vduh-his::${patientId}::${signerNhanVienId}` in `chrome.storage.session`.
   - `selectPreopSessionKeysToPrune()` and `prunePreopSessionStates()` must normalize `apiOrigin` filters via `resolveHisSharedWorkflowScope(apiOrigin)` (idempotent if `"vduh-his"` is passed directly), preserving 24h TTL and LRU-100 pruning from `v5.15`.
   - `defaultInFlightMap` in `preop-service.js` must lock by `${resolveHisSharedWorkflowScope(apiOrigin)}::${patientId}`.
   - `broadcastPreopPipelineUpdate()` must include `sharedScope`, and `popup.js`'s `PREOP_PIPELINE_UPDATED` handler must match `resolveHisSharedWorkflowScope(message.apiOrigin) === resolveHisSharedWorkflowScope(currentApiOrigin)` and `String(message.patientId) === String(activePatientId)`.

### Non-Functional
- **D5 Security Boundary:** Bearer tokens and origin catalog caches must remain 100% origin-scoped and isolated.
- **Rate-Limit Hygiene:** Migration uses 1 batched `storage.set()` and 1 batched `storage.remove()`; `hisP205SignedCache` skips identical no-op writes.
- **UI Helpers Purity:** Keep `ui-helpers.js` imports strictly limited to `constants.js` and `url-parser.js`.

---

## 4. How to Implement

1. **`extension/src/shared/constants.js` & `extension/src/shared/url-parser.js`:**
   - Export `HIS_SHARED_WORKFLOW_SCOPE = "vduh-his"`, `P205_L2_QUEUE_SCHEMA_VERSION = 2`, `P205_SIGNED_CACHE_MAX_ENTRIES = 200`, `P205_SIGNED_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000`, and add `P205_L2_QUEUE_SCHEMA_VERSION` + `P205_SIGNED_CACHE` to `STORAGE_KEYS`.
   - Implement `resolveHisSharedWorkflowScope(urlOrOrigin)` in `url-parser.js` using `resolveHisOriginContext(urlOrOrigin)` (matching any of the 4 Viet Duc origins → `HIS_SHARED_WORKFLOW_SCOPE`, else normalized origin string).

2. **`extension/src/shared/ui-helpers.js` & `extension/src/shared/consultation-domain.js` (`SYNC-001`, `SYNC-002`):**
   - Update `getP205L2QueueStorageKey(apiOrigin)` and `getP205L2BatchStateStorageKey(apiOrigin)` to pass `resolveHisSharedWorkflowScope(apiOrigin)` instead of `normalizeApiOrigin(apiOrigin)`.
   - Export `getP205SignedCacheStorageKey(apiOrigin)` (`${STORAGE_KEYS.P205_SIGNED_CACHE}::${scope}`), plus `getLegacyP205L2OriginStorageKeys()` returning the 4 legacy LAN + VDUH keys.
   - Implement `sanitizeP205SignedCache(rawCache, nowMs)`, `upsertP205SignedCache(rawCache, record, nowMs)`, and `findLatestP205SignedRecord(cache, { consultationId, patientId })` in `ui-helpers.js` (using `Object.create(null)` / `Object.hasOwn` prototype-safe guards, pruning expired entries and capping to 200 newest entries), and re-export them from `consultation-domain.js`.

3. **`extension/src/background/consultation-service.js` (`SYNC-001`, `SYNC-002`):**
   - Resolve `const workflowScope = resolveHisSharedWorkflowScope(apiOrigin);` for `enqueueP205QueueMutation(workflowScope, ...)` and `inFlightMap.has(workflowScope)` / `.set(workflowScope, ...)`.
   - Add `migratedScopesByStorage = new WeakMap()` and an internal unlocked `ensureP205SharedQueueMigratedUnlocked(localStorage, workflowScope, now)` called **inside** `enqueueP205QueueMutation()` (never nesting `enqueueP205QueueMutation`). In `getP205L2QueueState()`, read `[schemaVersionKey, queueKey, batchKey]` in 1 fast-path `localStorage.get()` and enter `enqueueP205QueueMutation()` only when `needsMigration || needsPrune || needsRecovery`.
   - Implement `recordP205SignedCacheUpdate(localStorage, scope, records, now)` (using a separate per-scope lock for standalone `getConsultationExtractStatus` and `executeSignConsultationExtract`, skipping `storage.set` if normalized cache entries match existing ones). Inside `executeRunP205L2BatchSign()`, fold `signedCacheKey` updates into the same per-item `localStorage.set({ [queueKey], [batchKey], [signedCacheKey] })` call (`<= 1` write/item). In `getConsultationExtractStatus()`, when Server Truth confirms `level2Signed === true` and no batch is in-flight for `workflowScope`, also reconcile/remove any stale matching entry from the shared P205 L2 queue.

4. **`extension/src/shared/preop-domain.js` & `extension/src/background/preop-service.js` (`SYNC-003`):**
   - In `preop-domain.js`, import `resolveHisSharedWorkflowScope` from `./url-parser.js` and use it inside `buildPreopSessionKey()` and `selectPreopSessionKeysToPrune()`.
   - In `preop-service.js`, use `resolveHisSharedWorkflowScope(apiOrigin)` for `originPrefix` in `prunePreopSessionStates()`, for `defaultInFlightMap` lock keys (`${scope}::${patientId}`), and include `sharedScope` in `broadcastPreopPipelineUpdate()`.

5. **`extension/src/popup/popup.js` (`SYNC-001`, `SYNC-002`, `SYNC-003`):**
   - Hydrate `p205SignedCache` on Tab 2 activation (alongside `hydrateP205L2QueueState()`), keep it synced via `chrome.storage.onChanged` on `getP205SignedCacheStorageKey(getActiveApiOrigin())`, track `consultationExtractServerLoaded` (reset on patient/consultation change), and seed `consultationExtractState` with non-blocking remembered L1/L2 badge/info text via `findLatestP205SignedRecord()` when `!consultationExtractServerLoaded` or auth is disconnected (overwriting immediately once `GET_CONSULTATION_STATUS` settles).
   - Update `PREOP_PIPELINE_UPDATED` listener to compare `resolveHisSharedWorkflowScope(message.apiOrigin) === resolveHisSharedWorkflowScope(currentApiOrigin)` alongside `patientId` (and `signerNhanVienId` when known).

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Modify | `extension/src/shared/constants.js` | Add `HIS_SHARED_WORKFLOW_SCOPE`, schema version, `hisP205SignedCache` keys & TTL/cap constants |
| Modify | `extension/src/shared/url-parser.js` | Add `resolveHisSharedWorkflowScope()` mapping Viet Duc mirror origins to `"vduh-his"` |
| Modify | `extension/src/shared/ui-helpers.js` | Shared-scope P205 queue/batch keys, legacy key list, `hisP205SignedCache` pure helpers |
| Modify | `extension/src/shared/consultation-domain.js` | Re-export new P205 signed-cache helpers from `ui-helpers.js` |
| Modify | `extension/src/background/consultation-service.js` | Shared-scope locks, idempotent v1→v2 queue migration, `hisP205SignedCache` updates & Server-Truth reconciliation |
| Modify | `extension/src/shared/preop-domain.js` | Shared-scope `buildPreopSessionKey()` & `selectPreopSessionKeysToPrune()` |
| Modify | `extension/src/background/preop-service.js` | Shared-scope `prunePreopSessionStates()`, `defaultInFlightMap`, and `sharedScope` broadcasts |
| Modify | `extension/src/popup/popup.js` | Remembered C1/C2 signed status display + Server Truth overwrite; `sharedScope` Pre-op listener |
| Create | `extension/test/v516-phase-04-cross-origin-workflow-sync.test.mjs` | Single comprehensive verification suite for Wave 2D |

---

## 6. Dependencies

- Phases 01–03 completed (or compatible `popup.js` lazy Tab 2 & P205 list rendering from `v5.15`).
- Legacy test updates for `v514` queue separation and `v56`/`v511`/`v515` `buildPreopSessionKey()` origin scoping are reconciled in Phase 05.

---

## 7. Constraints

- **D5 Security Boundary:** Never share `hisBearerToken::*`, `hisTokenCapturedAt::*`, `hisStaffCatalog::*`, `hisPermCatalog::*`, or `hisReceptionCounter::*` across origins.
- **No Data Loss on Migration:** Legacy LAN and VDUH queue items must merge cleanly with LWW deduplication and never drop pending consultations; legacy keys are deleted only after the shared write succeeds.
- **Server Truth Wins:** Remembered `hisP205SignedCache` state must never override fresher HIS server responses.
- **Popup & Shared Invariants:** Maintain `popup.js <= 6` static modules, `< 260 KB`, zero `classList`, and `ui-helpers.js` purity.

---

## 8. Acceptance Criteria

1. Adding a consultation to **DS chờ ký Chủ tọa (P205 C2)** on `http://10.212.1.100:2320` immediately makes it visible and `"Đã lưu DS"` on `https://his.vduh.org`, and running batch signing on one origin locks queue mutations and exposes live progress on the other—while `hisBearerToken::*` remains strictly origin-isolated.
2. First Service Worker queue access automatically migrates and deduplicates pre-existing LAN + VDUH queues in 1 `storage.set()` + 1 `storage.remove()`, and re-running after a simulated SW restart is an idempotent no-op.
3. Signing L1 or L2 (or fetching status) on LAN writes `hisP205SignedCache`; opening the same case on `his.vduh.org` immediately displays remembered signed status (even while loading or temporarily unauthenticated), and `GET_CONSULTATION_STATUS` overwrites it cleanly with Server Truth.
4. Advancing Pre-op from `IDLE` → `CARE_CREATED` on `10.212.1.100:2320` carries over seamlessly to `ENEMA_ORDERED` → `COMPLETED` on `his.vduh.org`, with cross-origin `PREOP_PIPELINE_UPDATED` sync, shared `preopInFlight` locking, and intact 24h TTL / LRU-100 pruning.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v516-phase-04-cross-origin-workflow-sync.test.mjs`
- **Required Verification Coverage (Node.js `node:test` & `node:assert/strict`):**
  - **Scope Mapping (`D4`):** Verify `resolveHisSharedWorkflowScope()` maps all 4 Viet Duc origins and already-canonical `"vduh-his"` idempotently to `"vduh-his"`, returns `""` for empty input, and preserves isolation for custom origins.
  - **Idempotent Queue Migration (`SYNC-001`):** Seed legacy LAN and VDUH P205 queues containing overlapping `consultationId` with different `updatedAt` plus distinct items and batch snapshots; verify migration merges via LWW, caps at 100, writes once (`schemaVersion: 2`), removes legacy keys only after `set()` succeeds, and stays non-reentrant and idempotent across a simulated SW restart.
  - **Cross-Origin Queue & Credential Isolation (`SYNC-001`, `D5`):** Enqueue on LAN → read queue and verify `"Đã lưu DS"` on VDUH Popup; verify batch in-flight on VDUH blocks `remove`/`clear` from LAN and writes `<= 1` `storage.local.set()` per item; verify `hisBearerToken::*` and `hisPermCatalog::*` remain strictly separate and batch signing on VDUH fails cleanly if only LAN has a token.
  - **Signed-Status Memory & Server Truth (`SYNC-002`):** Sign L1 on LAN → verify VDUH Popup remembers signed C1 state while disconnected/loading → resolve `GET_CONSULTATION_STATUS` with `level2Signed: true` from VDUH server → verify Server Truth overwrites `hisP205SignedCache::vduh-his`, reconciles/removes any stale item from the shared P205 L2 queue, and updates UI.
  - **Cross-Origin Pre-op Continuity (`SYNC-003`):** Run `CARE_CREATED` on LAN → verify `GET_PREOP_PIPELINE_STATE` and `ENEMA_ORDERED` step succeed on `his.vduh.org` for the same `(patientId, signerNhanVienId)`, verify `PREOP_PIPELINE_UPDATED` emitted from LAN updates VDUH Popup UI, verify shared `defaultInFlightMap` lock, and confirm 24h TTL / LRU-100 pruning still holds.
