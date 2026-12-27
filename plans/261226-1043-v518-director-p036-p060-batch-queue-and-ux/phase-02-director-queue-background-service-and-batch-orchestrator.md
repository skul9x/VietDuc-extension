# Phase 02: Background Queue Service, Mutex, Crash Recovery & Batch Orchestrator

**Status:** ✅ Completed  
**Covers:** D1 auto-enqueue & outside-lock enrichment, D3 shared single/batch Gate 3B signing + 1x KCV fetch + partial per-form retention + passive reconciliation, D4 `chrome.storage.local` persistence + Web Locks mutex + SW crash recovery, Service Worker message routing

---

## 1. Objective

Implement the persistent, cross-origin Director Level-2 (`P036, P060`) queue CRUD, concurrency mutex, Service Worker crash recovery, auto-enqueue after 4-form signing, passive server-truth reconciliation, and sequential batch runner (`runDirectorL2BatchSign`) in `referral-service.js`, reusing a single factored per-patient assignment helper, and wire all 5 new RPC message types in `his-api-service.js`.

---

## 2. Scope

**In Scope:**
- `extension/src/background/referral-service.js`:
  - Factor out `assignDirectorFormsForPatient(...)` shared by `executeSignDirectorTwoForms` and `executeRunDirectorL2BatchSign`.
  - Extract `patientName` (`tenNb`) and `maHoSo` from `noiTruRes.data` inside `fetchFourFormContext` (0 extra HTTP calls when `includeNoiTru !== false`, i.e., `getReferralStatus`).
  - Implement Web Locks + Promise queue mutex (`enqueueDirectorQueueMutation`), `safeLocalStorageSet`, crash recovery, queue CRUD exports, zero-extra-HTTP auto-enqueue in `executeSignFourFormsPipeline` (accepting forwarded `patientName`/`maHoSo` and passing `skipEnrichment: true`), passive reconciliation (plus metadata backfill) in `getReferralStatus` and `signDirectorTwoForms`, and `runDirectorL2BatchSign`.
- `extension/src/background/his-api-service.js`:
  - Add `directorBatchInFlightMap` and route all 5 `MESSAGE_TYPES.*DIRECTOR_L2*` messages with `storage`, `localStorage`, `apiOrigin`, `webOrigin`, and `inFlightMap`.
  - Forward optional `patientName`/`maHoSo`, `localStorage`, and `batchInFlightMap: directorBatchInFlightMap` on referral status/sign routes.
- `extension/test/v518-phase-02-director-queue-background-service.test.mjs`: Single comprehensive backend verification suite for Phase 02.

**Out of Scope:**
- Shared constants/domain/view-models (Phase 01).
- Popup HTML/CSS/JS changes (Phase 03).
- Legacy test updates or `extension/dist/` rebuild (Phase 04).

---

## 3. Requirements

### Functional
1. **Shared Per-Patient Gate 3B Signing Helper (`assignDirectorFormsForPatient`):**
   - Accepts `{ patientId, directorTwoForms, directorSigner, fetchImpl, storage, bearerToken, apiOrigin, webOrigin, timeoutMs }`.
   - Loops through `directorTwoForms.items` (`[...P036, ...P060]`):
     - Skips items with `level2Assigned === true` (records in `alreadyAssignedItems`).
     - Blocks upfront via Gate 3B when `!item.level1DigitallySigned || item.lichSuKyId == null` (`attempted: false`, records in `failedItems`).
     - Sends `POST /api/his/v1/nv-lich-su-ky/trinh-ky` with `buildDirectorLevel2TrinhKyPayload({ lichSuKyId, nguoiKyId: directorSigner.id })` and `uri: buildPatientDetailUrl(patientId, webOrigin)`.
     - Immediately returns `{ authStopped: true, authError }` on `AUTH_ERROR_CODES` (HTTP 401/token expiry).
     - On non-auth failure, records in `failedItems` (`attempted: true`) and continues to the remaining items (Rule 4C).
   - Performs a single post-check `GET /phieu-in/{patientId}?maManHinh=001&maViTri=00101` whenever any `POST` was dispatched to reconcile timed-out writes into `completedItems`. Explicitly check `AUTH_ERROR_CODES.has(postRes.code)` on the post-check response and return `{ authStopped: true, authError: postRes }` so `runDirectorL2BatchSign` stops cleanly on token expiry during post-check; otherwise fall back to `applyOptimisticDirectorTwoFormsFallback` if post-check fails.
   - Returns `{ authStopped, authError, verified, directorTwoForms, completedItems, alreadyAssignedItems, failedItems }`.
2. **Mutex, Storage Safety & Crash Recovery:**
   - Resolve `workflowScope = resolveHisSharedWorkflowScope(apiOrigin) ?? apiOrigin`.
   - `enqueueDirectorQueueMutation(workflowScope, task, deps)` uses `navigator.locks.request("his-director-l2-queue::" + workflowScope, { mode: "exclusive" }, ...)` when available, chained behind a per-scope Promise queue fallback (matching `consultation-service.js`).
   - **Never** perform network `fetch()` calls while holding the queue lock.
   - `safeLocalStorageSet(localStorage, patch)` wraps `localStorage.set(patch)` in `try/catch`, matching `consultation-service.js` error codes: `"STORAGE_UNAVAILABLE"` when storage is missing, `"STORAGE_QUOTA_EXCEEDED"` when `/QUOTA_BYTES/i` matches, and `"STORAGE_ERROR"` for other failures.
3. **Queue CRUD Exports (`referral-service.js`):**
   - `getDirectorL2QueueState(input = {}, deps = {})`:
     - Reads `[queueKey, batchKey]` from `chrome.storage.local`.
     - Sanitizes and prunes expired/corrupt rows.
     - Detects orphaned `"running"` state (`!inFlightMap.has(workflowScope) && (batchState.running === true || queue.some(item => item.status === "running"))`), resets those rows to `"pending"` and `batchState.running = false`, clears `currentPatientId`/`currentPatientName`, persists the recovered snapshot, and returns `{ ok: true, data: { apiOrigin, sharedScope: workflowScope, queue, batchState, recovered } }`.
   - `addDirectorL2QueueItem(input = {}, deps = {})`:
     - Validates positive integer `patientId`.
     - When `deps.skipEnrichment !== true` and `!patientName || !maHoSo` and a Bearer token is available, enriches **outside the lock** via `GET /api/his/v1/nb-dot-dieu-tri/noi-tru/{id}` with fallback to `GET /api/his/v1/nb-dot-dieu-tri/{id}` (non-fatal on errors).
     - Acquires lock, reads `queueKey`, calls `upsertDirectorL2Queue()`, writes back, returns `{ ok: true, data: { apiOrigin, sharedScope, queue, addedItem } }`.
   - `removeDirectorL2QueueItemFromStorage(input = {}, deps = {})`:
     - Performs a TOCTOU double-check of `inFlightMap.has(workflowScope)` **both before and inside** `enqueueDirectorQueueMutation`, rejecting with `{ ok: false, code: "BATCH_IN_PROGRESS", message: "Đang chạy gán kí Thủ trưởng hàng loạt — vui lòng chờ hoàn tất." }` while a batch is active (matching `consultation-service.js`).
     - Removes matching `patientId` inside lock and returns updated queue.
   - `clearDirectorL2Queue(input = {}, deps = {})`:
     - Performs a TOCTOU double-check of `inFlightMap.has(workflowScope)` **both before and inside** `enqueueDirectorQueueMutation`, rejecting with `BATCH_IN_PROGRESS` while a batch is active for `workflowScope`.
     - Writes `{ [queueKey]: [], [batchKey]: sanitizeDirectorL2BatchState(null) }` inside lock.
4. **Auto-Enqueue Hook (`executeSignFourFormsPipeline`):**
   - `executeSignFourFormsPipeline` calls `fetchFourFormContext(..., { includeNoiTru: false })`, so it accepts optional `safeOptions.patientName` / `safeOptions.maHoSo` (forwarded from Popup via `his-api-service.js`) and calls `addDirectorL2QueueItem(..., { ...deps, localStorage, apiOrigin, webOrigin, bearerToken, skipEnrichment: true })` (matching `signConsultationExtract` in `consultation-service.js`) — avoiding unexpected extra `GET /noi-tru` calls in legacy 4-form tests and keeping 4-form signing fast. Silently no-op auto-enqueue when `localStorage` is unavailable.
   - Run best-effort auto-enqueue on **all** Brief D1 completion paths whenever `directorTwoForms.existingCount > 0 && !directorTwoForms.allAssigned`:
     - Success paths: `signed_all`, `signed_available`, `already_signed`, and `already_signed_available`.
     - Partial failure path inside `failWithRefresh` when `completedForms.length > 0 && !AUTH_ERROR_CODES.has(code)`.
   - Build `formsSnapshot = buildDirectorFormsSnapshot(directorTwoForms)` and `status = deriveDirectorQueueItemStatus(formsSnapshot)`, execute inside `try/catch` (NEVER fails the 4-form result), and attach `enqueuedDirectorL2: Boolean(enqueueRes?.ok)` onto returned `data`.
5. **Passive Server-Truth Reconciliation (`reconcileDirectorQueueFromStatus`):**
   - Called best-effort inside `getReferralStatus` (when `ok`, passing `context.patientName` and `context.maHoSo`) and `executeSignDirectorTwoForms` (after `directorTwoForms` resolves or finishes).
   - Fast-path: return immediately with **0 locks and 0 writes** when `batchInFlightMap.has(workflowScope)` or `patientId` is not present in `localStorage.get(queueKey)`.
   - Inside lock: re-check `batchInFlightMap.has(workflowScope)`; if `directorTwoForms.allAssigned === true` remove the patient; else refresh `formsSnapshot`, `status`, and backfill any missing `patientName` / `maHoSo` from `context` (0 extra HTTP cost) only when snapshot, status, or metadata actually changed.
6. **Sequential Batch Runner (`runDirectorL2BatchSign(input = {}, deps = {})`):**
   - Single-flight lock keyed by `workflowScope` on `deps.inFlightMap ?? defaultDirectorBatchInFlightMap`.
   - Step 1: `readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin })`.
   - Step 2: Load `settings` (from `input.settings` or `loadDischargeSettings`), read queue inside lock (recovering orphaned state if needed), exit cleanly with `{ ok: true, status: "empty" }` if empty.
   - Step 3: Fetch `KCV (2202)` permission catalog **exactly once** via `fetchPermissionCatalogWithCache` and verify `hospitalDirectorCode` via `resolveReferralSignerFromCatalog` **before** the patient loop.
   - Wrap Steps 4–6 in `try { ... } finally { ... }` so any unexpected exception still persists `batchState.running = false` and releases `inFlightMap`.
   - Step 4: Write **only** `{ [batchKey]: batchState }` (`running: true, total: snapshot.length, completed: 0, currentPatientId: snapshot[0].patientId, currentPatientName: snapshot[0].patientName, startedAt`) in **1** `localStorage.set()`. Do **not** mark all queued rows `"running"` upfront (the UI derives the active row indicator from `currentBatchPatientId`, while crash recovery still resets any persisted `"running"` rows to `"pending"`).
   - Step 5: Loop sequentially over `snapshot` (await `delayImpl(staggerMs)` between items when `i > 0 && staggerMs > 0`):
     - Fetch server-truth `GET /phieu-in/{patientId}?maManHinh=001&maViTri=00101`.
     - On `AUTH_ERROR_CODES`: set `authStopped = true`, `authError`, break immediately.
     - Extract `directorTwoForms`.
     - If `existingCount === 0`: keep with `ERROR` (`"Chưa có phiếu P036/P060 trên HIS"`).
     - Else if `allAssigned === true`: `alreadySignedCount += 1`, remove from queue.
     - Else call `assignDirectorFormsForPatient(...)`:
       - If `authStopped`: break immediately (covers both POST and post-check `401`).
       - If post `directorTwoForms.allAssigned === true`: `assignedCount += 1`, remove from queue.
       - Else compute `formsSnapshot = buildDirectorFormsSnapshot(directorTwoForms, failedItems)` and `nextStatus = deriveDirectorQueueItemStatus(formsSnapshot, { failedCount: attemptedFailures.length })`:
         - Keep patient in queue with updated `formsSnapshot`, `status`, and concise Vietnamese `lastMessage` (e.g., `"P036 ✓ · P060 chờ ký số C1"` or primary failure message).
         - Increment `failedCount` if `attemptedFailures.length > 0`, else increment `partialCount` (when `assignedCount > 0`) or `waitingL1Count`.
     - Commit **at most 1 `localStorage.set()`** per processed patient updating both `[queueKey]` and `[batchKey]` inside the lock.
   - Step 6: Write final `batchState` (`running: false`, `finishedAt`, `lastMessage` summary); if `authStopped` or an unexpected error occurred, also reset any persisted `"running"` rows back to `"pending"` in the same final write.
7. **Service Worker Routing (`extension/src/background/his-api-service.js`):**
   - Add `directorBatchInFlightMap = new Map()` alongside `p205BatchInFlightMap`.
   - Route `GET_DIRECTOR_L2_QUEUE_STATE`, `ADD_DIRECTOR_L2_QUEUE_ITEM`, `REMOVE_DIRECTOR_L2_QUEUE_ITEM`, `CLEAR_DIRECTOR_L2_QUEUE`, and `RUN_DIRECTOR_L2_BATCH_SIGN` passing `storage`, `localStorage`, `apiOrigin`, `webOrigin`, and `inFlightMap: directorBatchInFlightMap`.
   - Forward `localStorage` and `batchInFlightMap: directorBatchInFlightMap` to `GET_REFERRAL_STATUS`, `SIGN_REFERRAL_FOUR_FORMS`, `CREATE_AND_SIGN_REFERRAL`, `SIGN_DISCHARGE_FOUR_FORMS`, and `SIGN_DIRECTOR_TWO_FORMS`, and forward optional `patientName` and `maHoSo` on `SIGN_REFERRAL_FOUR_FORMS`, `CREATE_AND_SIGN_REFERRAL`, and `SIGN_DISCHARGE_FOUR_FORMS`.

### Non-Functional
- `<= 1` `chrome.storage.local.set()` per patient inside the batch loop.
- Bearer token and KCV catalog cache remain strictly isolated per `apiOrigin`; queue and batch snapshots share `HIS_SHARED_WORKFLOW_SCOPE` (`"vduh-his"`).
- HTTP `403 FORBIDDEN` MUST NOT evict the Bearer token or trigger `authStopped` (matching `v5.16` D2).

---

## 4. How to Implement

1. Edit `extension/src/background/referral-service.js`:
   - Import the new constants and helpers from `constants.js` and `referral-domain.js`.
   - Add module-level `defaultDirectorBatchInFlightMap`, `directorQueueMutexByScope`, `resolveWorkflowScope`, `resolveLocalStorage`, `safeLocalStorageSet`, `enqueueDirectorQueueMutation`, and `reconcileDirectorQueueFromStatus`.
   - Capture `patientName` and `maHoSo` from `noiTruRes.data` inside `fetchFourFormContext` and return them on the context object.
   - Extract `assignDirectorFormsForPatient` from `executeSignDirectorTwoForms` and call it from both `executeSignDirectorTwoForms` and `executeRunDirectorL2BatchSign`.
   - Wire auto-enqueue in `executeSignFourFormsPipeline` and passive reconciliation in `getReferralStatus` and `executeSignDirectorTwoForms`.
   - Export `getDirectorL2QueueState`, `addDirectorL2QueueItem`, `removeDirectorL2QueueItemFromStorage`, `clearDirectorL2Queue`, and `runDirectorL2BatchSign`.
2. Edit `extension/src/background/his-api-service.js`:
   - Import the 5 new exports from `./referral-service.js`.
   - Initialize `directorBatchInFlightMap = new Map()` inside `createMessageHandler`.
   - Pass `localStorage` and `batchInFlightMap: directorBatchInFlightMap` to referral status/sign handlers.
   - Add the 5 `MESSAGE_TYPES.*DIRECTOR_L2*` branches mirroring the P205 L2 routing block.

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Modify | `extension/src/background/referral-service.js` | Shared Gate 3B helper, mutex, crash recovery, queue CRUD, auto-enqueue, passive reconciliation, `runDirectorL2BatchSign` |
| Modify | `extension/src/background/his-api-service.js` | Add `directorBatchInFlightMap` and route 5 Director L2 message types |
| Create | `extension/test/v518-phase-02-director-queue-background-service.test.mjs` | Single comprehensive backend verification suite for Phase 02 |

---

## 6. Dependencies

- Phase 01 completed (`constants.js`, `ui-helpers.js`, `referral-domain.js` exports).
- Existing `fetchPermissionCatalogWithCache`, `requestHisApi`, and `readValidatedSigner` in `cover-sheet-service.js`.
- Blocks Phase 03 integration tests and Phase 04 E2E suite.

---

## 7. Constraints

- Never hold `navigator.locks` or Promise mutex across HTTP `fetch()` calls.
- Never allow auto-enqueue or passive reconciliation errors to fail primary `GET_REFERRAL_STATUS`, `SIGN_DISCHARGE_FOUR_FORMS`, `SIGN_REFERRAL_FOUR_FORMS`, or `SIGN_DIRECTOR_TWO_FORMS` responses.
- Never auto-remove a patient from the queue when any existing `P036`/`P060` item remains unassigned.
- Fetch `dsQuyenKyId=2202` exactly **once** per `runDirectorL2BatchSign` call (not once per patient).
- Do not change `chrome.storage.session` token key format or `manifest.json`.

---

## 8. Acceptance Criteria

1. `getDirectorL2QueueState` recovers orphaned `"running"` rows/batch state after simulated SW termination without dropping any patient.
2. Concurrent `addDirectorL2QueueItem` calls serialize cleanly via Web Locks / Promise mutex without losing items, and metadata enrichment runs outside the lock.
3. Completing 4-form signing (in either `ra_vien` or `chuyen_tuyen` mode) auto-enqueues patients with unassigned `P036`/`P060` forms; storage write failures do not break the 4-form response.
4. Passive reconciliation performs 0 locks / 0 writes when a patient is not in the queue, auto-removes when `allAssigned === true`, and refreshes partial snapshots when changed.
5. `runDirectorL2BatchSign` fetches KCV `2202` once, writes storage `<= 1` time per patient, removes fully completed / already-signed patients, retains partial `P036 ✓ · P060 chờ C1` patients and completes them on the next run, reconciles timed-out POSTs, and stops immediately on `401` leaving remaining patients intact.
6. Queue state written on `http://10.212.1.100:2301` is immediately visible on `https://api-his.vduh.org` while Bearer tokens stay strictly isolated per origin.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v518-phase-02-director-queue-background-service.test.mjs`
- **Required Verification Coverage (`node:test` + `node:assert/strict`):**
  1. Queue CRUD (`get`, `add` with enrichment outside lock & `skipEnrichment`, `remove`, `clear`), concurrent mutex serialization, TOCTOU `BATCH_IN_PROGRESS` guard (checked before and inside lock), storage error codes (`STORAGE_UNAVAILABLE`, `STORAGE_QUOTA_EXCEEDED`, `STORAGE_ERROR`), and SW crash recovery of orphaned `"running"` states.
  2. Auto-enqueue after `signDischargeFourForms` & `signReferralFourForms` across success (`signed_all`, `signed_available`, `already_signed`, `already_signed_available`) and partial failure (`completedForms.length > 0`) with `skipEnrichment: true` (0 extra `GET /noi-tru` calls), missing `localStorage` no-op, and storage-failure tolerance; passive server-truth reconciliation in `getReferralStatus` (with zero-HTTP `patientName`/`maHoSo` backfill) and `signDirectorTwoForms` (0 writes when absent, auto-remove on `allAssigned`, snapshot refresh on partial).
  3. `runDirectorL2BatchSign`: 1x `dsQuyenKyId=2202` fetch across 3 patients, Step 4 writes only `batchState` (no upfront row mutation to `"running"`), `alreadySigned` auto-removal, full `assigned` auto-removal, partial `P036 ✓` / `P060` waiting C1 retention followed by second-pass completion, timeout reconciliation on post-check (including `401` on post-check triggering `authStopped`), `<= 1` `localStorage.set()` per item assertion, unexpected exception `try/finally` resetting `batchState.running = false`, HTTP `403` non-evicting per-item error vs HTTP `401` immediate stop preserving remaining rows and reverting `"running"` to `"pending"`.
  4. Cross-origin shared workflow sync (`10.212.1.100:2301` <-> `https://api-his.vduh.org`) with isolated Bearer tokens (LAN token unavailable on `vduh`).
  5. `createMessageHandler` routing in `his-api-service.js` for all 5 new `MESSAGE_TYPES` plus `localStorage`, `batchInFlightMap`, and optional `patientName`/`maHoSo` forwarding.
