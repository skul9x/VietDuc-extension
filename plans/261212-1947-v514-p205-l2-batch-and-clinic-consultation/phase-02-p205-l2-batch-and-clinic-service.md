# Phase 02: Background P205 Level-2 Batch Queue Service, Mutex, Crash Recovery & Clinic Context

**Status:** ✅ Completed  
**Dependencies:** Phase 01 (`extension/src/shared/constants.js`, `extension/src/shared/url-parser.js`, `extension/src/shared/consultation-domain.js`) + `extension/src/background/cover-sheet-service.js` (`fetchPermissionCatalogWithCache`, `readValidatedSigner`, `requestHisApi`)  
**Single Verification Test:** `extension/test/v514-phase-02-p205-l2-batch-and-clinic-service.test.mjs`

---

## 1. Objective

Implement the MV3 background orchestration layer for both `v5.14` features:
1. **Clinic Consultation Context:** Teach `getConsultationContext()` in `extension/src/background/consultation-service.js` to handle `routeType: "clinic_consultation"` (and outpatient `noiTru: false` records) without failing on `noi-tru/{id}`, forcing `Mời khoa hội chẩn` to `TRUNG TÂM PHẪU THUẬT CỘT SỐNG` (`id: 180`).
2. **Crash-Resilient Origin-Scoped Queue & Level-2 Batch Signer:** Auto-enqueue consultations after Level-1 `P205` signing, provide Promise-mutex serialized queue CRUD (`getP205L2QueueState`, `addP205L2QueueItem`, `removeP205L2QueueItemFromStorage`, `clearP205L2Queue`), and execute `runP205L2BatchSign` with SW crash recovery, server-truth `phieu-in` pre-check, L1 digital signature gating (`trangThai === 50`), per-record `chuTriId` resolution via cached `dsQuyenKyId=2202`, timeout post-check reconciliation, batched storage checkpoints, and immediate `401`/`403` short-circuiting.

---

## 2. Scope

**In Scope:**
- `extension/src/background/consultation-service.js`: clinic-aware `getConsultationContext`, enriched `fetchRecordSummary` & `executeSignConsultationExtract` auto-enqueue, Promise-mutex queue storage operations, and `runP205L2BatchSign`.
- `extension/src/background/his-api-service.js`: `p205BatchInFlightMap`, passing `localStorage` into consultation/queue calls, passing `routeType` into `getConsultationContext`, and routing all 5 `P205` L2 queue/batch message types.
- `extension/src/content/content-main.js`: forwarding `routeType: route.routeType` inside `handleConsultationAutofillMessage`.
- `extension/test/v514-phase-02-p205-l2-batch-and-clinic-service.test.mjs`.

**Out of Scope:**
- Shared constants/pure domain helpers (Phase 01).
- Popup UI & `chrome.storage.onChanged` rendering (Phase 03).
- Fixtures, `.gitignore`, legacy test reconciliation, `esbuild` bundle, and QA checklist (Phase 04).

---

## 3. Requirements

### Functional
1. **Clinic-Aware `getConsultationContext(input, deps)`:**
   - Read `routeType = normalizeOptionalText(normalizedInput.routeType)`.
   - If `routeType === "clinic_consultation"`, skip `GET /api/his/v1/nb-dot-dieu-tri/noi-tru/{patientId}` completely and run `Promise.all([requestHisApi(GET /api/his/v1/nb-dot-dieu-tri/{patientId}), settingsPromise])` directly (`0` `/noi-tru/` requests).
   - If `routeType !== "clinic_consultation"`, keep `Promise.all([requestHisApi(GET /noi-tru/{patientId}), settingsPromise])`; if `noiTruRes` fails with a non-auth error, fall back to `GET /nb-dot-dieu-tri/{patientId}` instead of failing hard when outpatient data exists; return error only if auth failed or both fail.
   - Resolve `department = resolveConsultationDepartment({ patientSource, routeType })` so clinic/outpatient records always resolve `TRUNG TÂM PHẪU THUẬT CỘT SỐNG`.
   - Maintain 100% compatibility for existing inpatient callers that omit `routeType`.

2. **Web Locks + Promise-Mutex Serialized Persistent Queue (`chrome.storage.local`):**
   - Resolve `localStorage = deps.localStorage ?? chrome?.storage?.local` (separate from `deps.storage` which holds `chrome.storage.session` bearer tokens).
   - Serialize all read-modify-write mutations per `apiOrigin` via `enqueueP205QueueMutation(apiOrigin, fn)`: use the Web Locks API (`globalThis.navigator?.locks?.request(\`his-p205-l2-queue::\${apiOrigin}\`, fn)`) when available to coordinate across Service Worker and Popup contexts, falling back to (and chaining cleanly in Node tests via) the per-origin in-module Promise chain map `queueMutexMap`. Locks MUST NEVER be nested with the same lock name and MUST NEVER be held across network `fetch()` calls (hold strictly for `localStorage.get` -> transform -> `localStorage.set`).
   - Wrap `localStorage.set(...)` in `try/catch` to handle `QUOTA_BYTES` errors gracefully without crashing callers.
   - Export:
     - `getP205L2QueueState(input, deps)`: reads `hisP205L2Queue::${apiOrigin}` and `hisP205L2Batch::${apiOrigin}`, prunes expired/invalid items, and performs **SW crash/restart recovery**: if `batchState.running === true` while `!p205BatchInFlightMap.has(apiOrigin)`, resets `batchState.running = false`, converts any `"running"` queue items back to `"pending"`, and persists the recovered state cleanly.
     - `addP205L2QueueItem(input, deps)`: validates `patientId` & `consultationId`, runs any best-effort HTTP enrichment (`GET /nb-dot-dieu-tri/{patientId}` for missing `patientName`/`maHoSo`, `GET /nb-bien-ban-hoi-chan/{consultationId}` for missing `chair`) **outside** the storage lock, then acquires the lock strictly for `get -> upsertP205L2Queue -> set`, returning `{ ok: true, data: { queue, addedItem } }`.
     - `removeP205L2QueueItemFromStorage(input, deps)`: blocked with `{ ok: false, code: "BATCH_IN_PROGRESS", message: "..." }` while `inFlightMap.has(apiOrigin)` (preventing concurrent delete-during-sign races); otherwise removes `consultationId` inside `enqueueP205QueueMutation` and returns updated `{ queue }`.
     - `clearP205L2Queue(input, deps)`: clears `hisP205L2Queue::${apiOrigin}` to `[]` inside `enqueueP205QueueMutation` (blocked with `{ ok: false, code: "BATCH_IN_PROGRESS", message: "..." }` if `inFlightMap.has(apiOrigin)`).

3. **Auto-Enqueue on Level-1 `signConsultationExtract()`:**
   - During `executeSignConsultationExtract`, capture chair & patient metadata best-effort (`chair` from matching consultation list item or `GET /nb-bien-ban-hoi-chan/{targetId}` if `explicitConsultationId` was used and chair isn't known yet; `patientName` / `maHoSo` from `GET /nb-dot-dieu-tri/{patientId}` best-effort, never blocking or failing L1 sign if metadata fetch fails).
   - Immediately after Level-1 returns `"assigned"`, call `addP205L2QueueItem` (best-effort `try/catch`) with `{ patientId, consultationId: targetId, maHoSo, patientName, lichSuKyId: postStatus?.lichSuKyId ?? trinhKyId, chairId: chair?.id, chairCode: chair?.code, chairName: chair?.name, status: "pending" }`.
   - Include `enqueuedL2: boolean` and `queueLength` in the `"assigned"` return `data` (preserving all existing fields).

4. **`runP205L2BatchSign(input, deps)` Sequential Batch Orchestrator:**
   - Guard concurrency per `apiOrigin` using `deps.inFlightMap ?? defaultBatchInFlightMap` (`p205BatchInFlightMap` in `his-api-service.js`). If already running for `apiOrigin`, return the active promise.
   - Validate auth token via `readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin })`; if missing/expired, return auth error without clearing the queue.
   - Snapshot queue items from `localStorage`. If empty, persist clean idle `batchState` and return `{ ok: true, status: "empty", data: { processed: 0, ... } }`.
   - Fetch `permissionCatalog` once upfront via `fetchPermissionCatalogWithCache({ permissionId: EXTRACT_LEVEL2_PERMISSION_ID, errorLabel: "Lỗi tải danh sách Chủ tọa có quyền ký (2202)", fetchImpl, storage, bearerToken: auth.bearerToken, apiOrigin, timeoutMs, nowMs })` (matching `cover-sheet-service.js` exact signature — pass `bearerToken` and `errorLabel`, do NOT pass `webOrigin`) and load `settings` once upfront via `loadDischargeSettings({ storage: settingsStorage, runtime })`. If permission catalog returns an auth error, abort and return it.
   - Initialize `batchState` in **1** start `localStorage.set(...)` (`running: true, total: snapshot.length, completed: 0, currentPatientId: snapshot[0].patientId, currentConsultationId: snapshot[0].consultationId, currentPatientName: snapshot[0].patientName ?? null, ...`).
   - Loop sequentially over each item `snapshot[i]` (staggering subsequent items by `staggerMs = deps.staggerMs ?? P205_L2_BATCH_STAGGER_MS` via `deps.delayImpl ?? defaultDelay`):
     1. **Track in-memory progress** without issuing a separate pre-HTTP `localStorage.set(...)` call (note: `current*` was already initialized in the batch-start write or previous item's checkpoint!).
     2. **Server-Truth Pre-Check:** `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{patientId}?maManHinh=023&maViTri=02301&chiDinhTuDichVuId={consultationId}`.
        - On auth error (`UNAUTHORIZED` / `NO_TOKEN` / `INVALID_TOKEN`) → set `authStopped: true`, stop loop immediately, reset current item to `"pending"`, save checkpoint, return `{ ok: false, code: preRes.code, authStopped: true, ... }`.
        - On non-auth network error → mark item `"error"` with message, keep in queue, increment `failedCount`, continue to next item.
     3. **Evaluate Pre-Check Status:**
        - If `!status.exists` → mark item `"error"` (`"Chưa tìm thấy phiếu P205 trên HIS"`), keep in queue, continue.
        - If `status.level2Signed === true` → increment `alreadySignedCount`, **remove item from queue**, continue.
        - If `!status.level1DigitallySigned` → increment `waitingL1Count`, update item status to `"waiting_l1_digital"` (`"Chờ ký số cấp 1 (Thư ký)"`), **keep in queue**, continue.
     4. **Resolve `lichSuKyId` & Chair (`nguoiKyId`):**
        - `lichSuKyId = status.lichSuKyId ?? item.lichSuKyId`. If missing → mark `"error"`, keep in queue, continue.
        - If `!item.chairId && !item.chairCode`, fetch `GET /api/his/v1/nb-bien-ban-hoi-chan/{consultationId}` (auth error aborts loop; non-auth error falls through to Settings fallback).
        - Call `resolveP205Level2Signer({ recordChair, settings, permissionCatalog })`. If `!signerRes.ok` → mark item `"error"` with `signerRes.message`, keep in queue, continue.
     5. **Assign Level-2 Signature (`POST /nv-lich-su-ky/trinh-ky`):**
        - Payload: `buildExtractLevel2TrinhKyPayload({ lichSuKyId, nguoiKyId: signerRes.nhanVienId })` → `{ id: lichSuKyId, chuKySo: 2, nguoiKyId }`.
        - Headers: `{ "Content-Type": "application/json", uri: buildConsultationDetailUrl(consultationId, webOrigin) }`.
        - On auth error → short-circuit batch immediately (`authStopped: true`), reset item to `"pending"`, preserve remaining queue.
        - On network/timeout error (`!postRes.ok`) → run post-check `GET phieu-in`: if `postStatus.level2Signed === true`, reconcile as **success** and remove item from queue; otherwise mark item `"error"` and keep in queue.
        - On `postRes.ok` → increment `assignedCount` and **remove item from queue**.
     6. **Single Batched Storage Checkpoint per Item (`<= 1` write/item):** Serialize inside `enqueueP205QueueMutation` to read latest queue (respecting any concurrent additions while the item's HTTP call was in flight), apply this item's removal or status update, advance `nextItem = snapshot[i + 1]` into `currentPatientId` / `currentConsultationId` / `currentPatientName` (or `null` after the last item), and write `{ [queueKey]: updatedQueue, [batchKey]: updatedBatchState }` in **one** `localStorage.set(...)` call.
   - Finalize `batchState` (`running: false`, `currentPatientId: null`, `currentConsultationId: null`, `currentPatientName: null`, `finishedAt`, summary `lastMessage`) in one `localStorage.set(...)` call.

5. **Message Routing (`his-api-service.js`) & Content Forwarding (`content-main.js`):**
   - Create `p205BatchInFlightMap = deps.p205BatchInFlightMap ?? new Map()` inside `createMessageHandler(deps = {})`.
   - Pass `localStorage: deps.localStorage ?? chrome?.storage?.local` to `signConsultationExtract` and all 5 new message handlers (`GET_P205_L2_QUEUE_STATE`, `ADD_P205_L2_QUEUE_ITEM`, `REMOVE_P205_L2_QUEUE_ITEM`, `CLEAR_P205_L2_QUEUE`, `RUN_P205_L2_BATCH_SIGN`), passing `inFlightMap: p205BatchInFlightMap` so `remove`/`clear`/`run` share the exact same in-flight guard.
   - Pass `routeType: message.routeType` in `GET_CONSULTATION_CONTEXT` handler inside `createMessageHandler` and emit `routeType: route.routeType` from `content-main.js`.

### Non-Functional
- **Zero circular imports:** `consultation-service.js` imports `fetchPermissionCatalogWithCache` from `cover-sheet-service.js`; `cover-sheet-service.js` must NEVER import `consultation-service.js`.
- **Storage safety:** Batch writes stay `<= 1` `localStorage.set()` per completed item (+1 start, +1 finish).

---

## 4. How to Implement

1. Update `extension/src/background/consultation-service.js`:
   - Add import `fetchPermissionCatalogWithCache` from `./cover-sheet-service.js`.
   - Add `queueMutexMap` and `defaultBatchInFlightMap`.
   - Update `getConsultationContext` for `routeType === "clinic_consultation"` and non-auth `noi-tru` fallback + `resolveConsultationDepartment`.
   - Enrich `fetchRecordSummary` with `soCapKy`, `level1DigitallySigned`, `level1TrangThai`, `level2Signed`, `level2TrangThai`, `level2SignerId`, `level2SignerName`, `chair: extractConsultationChair(record)`.
   - Update `executeSignConsultationExtract` to capture chair/patient metadata best-effort and auto-enqueue via `addP205L2QueueItem` on `"assigned"`.
   - Implement and export `getP205L2QueueState`, `addP205L2QueueItem`, `removeP205L2QueueItemFromStorage`, `clearP205L2Queue`, and `runP205L2BatchSign`.
2. Update `extension/src/background/his-api-service.js`:
   - Import the 5 new functions from `./consultation-service.js`.
   - Inside `createMessageHandler`, wire `routeType`, `localStorage`, `p205BatchInFlightMap`, and the 5 new `MESSAGE_TYPES` branches.
3. Update `extension/src/content/content-main.js`:
   - Include `routeType: route.routeType` in the `GET_CONSULTATION_CONTEXT` message sent inside `handleConsultationAutofillMessage`.

---

## 5. Files to Create / Modify

| File | Action | Purpose |
|---|---|---|
| `extension/src/background/consultation-service.js` | Modify | Clinic context fallback, chair/L2 summary propagation, auto-enqueue, mutex queue CRUD, sequential `runP205L2BatchSign` |
| `extension/src/background/his-api-service.js` | Modify | Route 5 P205 L2 queue/batch messages, pass `localStorage` & `routeType` |
| `extension/src/content/content-main.js` | Modify | Forward `routeType` when requesting `GET_CONSULTATION_CONTEXT` |
| `extension/test/v514-phase-02-p205-l2-batch-and-clinic-service.test.mjs` | Create | Comprehensive Phase 02 background service & routing test suite |

---

## 6. Dependencies

- Phase 01 shared exports (`constants.js`, `url-parser.js`, `consultation-domain.js`).
- `fetchPermissionCatalogWithCache`, `readValidatedSigner`, and `requestHisApi` in `extension/src/background/cover-sheet-service.js`.

---

## 7. Constraints

- `executeSignConsultationExtract` must NEVER fail or reject if best-effort patient-name lookup or `localStorage` enqueue throws.
- `runP205L2BatchSign` must use injectable `delayImpl` (`default 200ms`) so tests execute instantaneously without real sleeps.
- Auth errors (`401`/`403`/`NO_TOKEN`/`INVALID_TOKEN`) must stop the batch loop immediately without discarding unprocessed queue items.
- LAN and `https://api-his.vduh.org` queues and batch states must never bleed across origins.

---

## 8. Acceptance Criteria

1. `getConsultationContext({ nbDotDieuTriId: "609248", routeType: "clinic_consultation" })` makes `0` requests to `/noi-tru/`, fetches `/nb-dot-dieu-tri/609248`, and resolves `department.name === "TRUNG TÂM PHẪU THUẬT CỘT SỐNG"` (`id: 180`).
2. `signConsultationExtract()` on `status: "assigned"` automatically persists the item into `hisP205L2Queue::<apiOrigin>` with resolved `chairId`/`chairCode`/`chairName` and `lichSuKyId`, surviving fresh service invocations.
3. Parallel `addP205L2QueueItem` / `removeP205L2QueueItemFromStorage` calls execute serially through the Promise mutex without losing items.
4. `getP205L2QueueState` recovers orphaned `running: true` batch state and `"running"` items back to `"pending"` after simulated SW crash.
5. `runP205L2BatchSign` handles a mixed queue cleanly: signs L1-digitally-signed items (`{ id, chuKySo: 2, nguoiKyId }`) via record `chuTriId` or Settings fallback, reconciles ambiguous timeouts, removes `already_signed` items, retains `waiting_l1_digital` items (`trangThai: 10`), and halts immediately on `401` while preserving remaining items.
6. `his-api-service.js` routes all 5 new messages cleanly and `content-main.js` forwards `routeType`.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v514-phase-02-p205-l2-batch-and-clinic-service.test.mjs`
- **Scenarios Covered:**
  1. Clinic consultation context (`routeType: "clinic_consultation"`): verifies zero `/noi-tru/` calls, outpatient demographics extraction (`609248`), mandatory `TRUNG TÂM PHẪU THUẬT CỘT SỐNG` department, plus non-clinic fallback when `/noi-tru/` returns 404/500.
  2. Auto-enqueue after `signConsultationExtract`: verifies `"assigned"` triggers automatic origin-scoped storage persistence with `chuTriId` & `lichSuKyId`, and verifies storage quota/write errors do not break L1 sign success.
  3. Web Locks + Promise-mutex concurrency & `BATCH_IN_PROGRESS` guard test: fires 5 concurrent `addP205L2QueueItem` + `removeP205L2QueueItemFromStorage` mutations and verifies zero lost updates, plus verifies `removeP205L2QueueItemFromStorage` and `clearP205L2Queue` return `{ ok: false, code: "BATCH_IN_PROGRESS" }` while `inFlightMap.has(apiOrigin)` is active.
  4. SW crash recovery test: seeds `hisP205L2Batch` with `running: true` and an item in `"running"` status; verifies `getP205L2QueueState` resets `running: false` and restores item to `"pending"`.
  5. Mixed batch execution test across 5 items (also asserting `<= 1` `localStorage.set` call per settled item + 1 start + 1 finish):
     - Item A (L1 `trangThai: 50`, `chuTriId: 4564` in `2202` catalog) → `POST /trinh-ky { id, chuKySo: 2, nguoiKyId: 4564 }` → removed from queue.
     - Item B (L1 `trangThai: 50`, missing `chuTriId`) → falls back to Settings `consultationChairCode` (`VD01244` → `4585`) → removed from queue.
     - Item C (L1 `trangThai: 10`, not digitally signed) → no `POST /trinh-ky`, retained in queue as `waiting_l1_digital`.
     - Item D (L2 already assigned on HIS) → no `POST /trinh-ky`, removed from queue (`already_signed`).
     - Item E (initial `POST /trinh-ky` network timeout, post-check `phieu-in` confirms L2 signed) → reconciled as `assigned` and removed from queue.
  6. Auth `401` short-circuit & dual-origin isolation test: stops immediately at the failing item, preserves remaining items, and keeps LAN vs `https://api-his.vduh.org` queues completely separate.
  7. `createMessageHandler` routing in `his-api-service.js` & `content-main.js` `routeType` forwarding integration checks.
