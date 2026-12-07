# Phase 02: Cement Background Orchestrator & Broadcast Cleanup

**Status:** ✅ Completed  
**Dependencies:** Phase 01 (`extension/src/shared/constants.js`, `extension/src/shared/preop-domain.js`, `extension/src/shared/ui-helpers.js`)  
**Single Verification Test:** `extension/test/v59-phase-02-cement-background-orchestrator.test.mjs`

---

## 1. Objective

Implement the 1-click `CBM Bơm xi măng` Service Worker orchestrator in `extension/src/background/preop-service.js` with durable `CARE_CREATED` checkpointing, mid-flow diversion reuse, zero enema/Stiprol calls, fail-closed stock enforcement, pre-existing enema warnings, and v5.8 diagnosis fallback/P088 self-healing; wire its message route in `extension/src/background/his-api-service.js`; and simplify `broadcastPreopPipelineUpdate` for Popup-only delivery.

---

## 2. Scope

**In Scope:**
- `extension/src/background/preop-service.js` (1-click cement pre-op orchestrator, reuse of shared care/medicine/P088 building blocks, and `runtime.sendMessage`-only broadcast cleanup)
- `extension/src/background/his-api-service.js` (routing the new cement pre-op message in `createMessageHandler`)
- `extension/test/v59-phase-02-cement-background-orchestrator.test.mjs`

**Out of Scope:**
- Toolbar Popup HTML/CSS/JS changes (`extension/src/popup/*` — Phase 03)
- Content scripts, Floating Widget deletion, and SPA Router removal (`extension/src/content/*` — Phase 03)
- Legacy test reconciliation and E2E fixtures (Phase 04)

---

## 3. Dependencies

- Phase 01 pure domain constants, transition validator, `21605` cement filter, and pre-existing enema warning helper
- Existing `extension/src/background/preop-service.js` infrastructure (`preopInFlightMap`, `runWithPreopStorageLock`, `loadPatientClinicalContext`, `createNewTreatmentSheet`, `signTreatmentSheetP088`, v5.8 diagnosis fallback & self-healing, `requestHisApi`, `readValidatedSigner`)
- `extension/src/background/his-api-service.js` (`createMessageHandler`)

---

## 4. Requirements

### Functional

1. **1-Click Cement Pre-Op Orchestrator (`extension/src/background/preop-service.js`):**
   - **Concurrency & Auth Guards:**
     - Acquire the synchronous per-`(apiOrigin, patientId)` lock in `preopInFlightMap` before any async token/storage `await`, returning `OPERATION_IN_PROGRESS` on concurrent calls, and always clean up in `finally`.
     - Validate auth token, JWT signer, and origin context using `readValidatedSigner` / `resolveRequestOrigins`.
   - **Stage Validation & Mid-Flow Diversion / Checkpointing:**
     - Read and sanitize session state under `TRUSTED_CONTEXTS` (`runWithPreopStorageLock`), rejecting `ENEMA_ORDERED` and `COMPLETED` with `STAGE_VIOLATION`.
     - When starting from `IDLE`: resolve clinical context and diagnosis (using v5.8 lazy multi-source fallback and pre-flight `MISSING_DIAGNOSIS` guard), create the Level-2 Care treatment sheet (`cheDoChamSocId = 2`, selected `Ngày y lệnh`, selected `Mổ lưng` / `Mổ cổ` progress template), and **immediately persist** `stage: "CARE_CREATED"`, `toDieuTriId`, `thoiGianYLenh`, and `templateCase` to `chrome.storage.session` before moving to prescribing.
     - When starting from `CARE_CREATED` (either mid-flow diversion after `Chăm sóc cấp 2` or forward recovery after a prior failure): reuse the stored `toDieuTriId` with `0` duplicate sheet creation calls (`POST /nb-to-dieu-tri` is never called again).
   - **Zero Enema & Filtered Order-Set `21605` Prescribing:**
     - Issue `0` requests for *Thụt tháo* (`09090090` catalog, pricing, or creation).
     - Query inpatient pharmacy (`KL`) and order-set `21605` stock (`PUT /kho-ton-kho/tong-hop`), apply the Phase 01 cement filter to exclude `Agatop` (`46161` / `26.13124.4`), and issue `0` `Stiprol` (`46119` / `26.13062.4`) fallback stock or route lookup requests.
     - Inspect existing drugs on the target sheet (`dsThuoc`): if `Agatop` or `Stiprol` is already present, do **not** delete or modify existing orders, and append the non-destructive clinical warning to `warnings`.
     - Prescribe all remaining stocked non-enema drugs (e.g., `Seduxen 5mg`) via the existing `tinh-tien` → `tuong-tac-thuoc` → `nb-dv-thuoc` (`loaiDonThuoc: 20`) batch pipeline.
     - Fail closed without calling Department Head approval or `P088` signing when all remaining non-enema drugs are out of stock (`OUT_OF_STOCK_ALL`) or when any prescribing, interaction, batch, or auth error occurs—preserving the `CARE_CREATED` + `toDieuTriId` checkpoint.
   - **Approval, P088 Signing & Completion:**
     - Execute Department Head `"Đồng ý"` approval + conditional `PUT /nb-dich-vu/stt-hien-thi` + v5.8 diagnosis self-healing + Level-1 `P088` signing (`signTreatmentSheetP088`).
     - If signing succeeds (or returns `already_signed`), transition session state to `stage: "COMPLETED"` and broadcast the updated state; if signing fails (e.g., `MISSING_DIAGNOSIS` or auth error), preserve `CARE_CREATED` cleanly.
     - Return a structured response containing `ok: true`, `pipelineState`, `data` (including `toDieuTriId`, `orderedDrugs`, `alreadyOrderedDrugs`, `skippedEnema: true`, `skippedDrugs`, `preExistingEnemaWarning`), explicit summary `message`, and deduplicated `warnings` (combining diagnosis fallback provenance and any pre-existing enema drug warning).

2. **Message Router Wiring (`extension/src/background/his-api-service.js`):**
   - Route the new cement pre-op message inside `createMessageHandler` through the existing origin/sender/runtime validation and dependency injection pipeline.

3. **Popup-Only Broadcast Simplification (`extension/src/background/preop-service.js`):**
   - Update `broadcastPreopPipelineUpdate` to dispatch metadata-only `PREOP_PIPELINE_UPDATED` via `runtime.sendMessage` only, removing `tabs.sendMessage` fan-out that only existed for the removed Floating Widget, while keeping `try/catch` error swallowing when no Popup is open.

### Non-Functional
- Preserve `chrome.storage.session` `TRUSTED_CONTEXTS` isolation (zero `setAccessLevel`).
- Share internal helpers cleanly with `runPreopCareLevel2` / `runPreopMedicine` rather than duplicating pharmacy lookup, `tinh-tien`, `tuong-tac-thuoc`, `nb-dv-thuoc`, or `P088` orchestration logic.
- Propagate all auth errors (`401`, `403`, `UNAUTHORIZED`, `NO_TOKEN`, `INVALID_TOKEN`) fail-closed and evict stale tokens as in existing pre-op flows.

---

## 5. Constraints

- Do not modify `extension/src/popup/*`, `extension/src/content/*`, or `extension/manifest.json` in Phase 02.
- Do not break existing 3-step `runPreopCareLevel2`, `runPreopEnema`, `runPreopMedicine`, or independent `runPreopMeal` workflows.
- Verify Phase 02 using only `extension/test/v59-phase-02-cement-background-orchestrator.test.mjs`.

---

## 6. Acceptance Criteria

- [x] Running cement pre-op from `IDLE` creates 1 Care Level-2 sheet, persists `CARE_CREATED`, issues `0` Enema and `0` Stiprol requests, prescribes `Seduxen 5mg`, completes `"Đồng ý"` + `stt-hien-thi` + `P088`, and transitions to `COMPLETED`.
- [x] Running cement pre-op from `CARE_CREATED` reuses the existing `toDieuTriId` with `0` `POST /nb-to-dieu-tri` create calls, skips Enema, and finishes at `COMPLETED`.
- [x] Running cement pre-op from `ENEMA_ORDERED` or `COMPLETED` fails with `STAGE_VIOLATION` and issues `0` write requests.
- [x] `OUT_OF_STOCK_ALL` on `Seduxen 5mg` (when `Agatop` is excluded) fails closed without signing `P088` and preserves the `CARE_CREATED` + `toDieuTriId` checkpoint for safe retry.
- [x] Pre-existing `Agatop` or `Stiprol` on the sheet triggers a non-destructive yellow warning without calling any cancel/delete endpoint.
- [x] v5.8 lazy admission-diagnosis fallback (`MISSING_DIAGNOSIS` pre-flight guard + provenance warnings + `P088` self-healing) works seamlessly inside the cement pre-op flow.
- [x] Concurrent cement / pre-op requests for the same `(apiOrigin, patientId)` return `OPERATION_IN_PROGRESS`.
- [x] `broadcastPreopPipelineUpdate` invokes `runtime.sendMessage` only and never calls `tabs.sendMessage`.

---

## 7. Single Comprehensive File-Based Test

**File:** `extension/test/v59-phase-02-cement-background-orchestrator.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v59-phase-02-cement-background-orchestrator.test.mjs`

Required test coverage:
1. Full 1-click cement happy path from `IDLE` across both `Mổ lưng` and `Mổ cổ` templates and selected `Ngày y lệnh`, asserting `0` Enema HTTP calls, `0` Stiprol lookup HTTP calls, `Seduxen 5mg` batch order (`loaiDonThuoc: 20`), `"Đồng ý"` + `stt-hien-thi` + `P088` signing, `COMPLETED` stage, and `runtime.sendMessage`-only broadcast.
2. Mid-flow diversion and forward recovery from `CARE_CREATED` reusing existing `toDieuTriId` (`0` duplicate sheet creation), plus `STAGE_VIOLATION` guards on `ENEMA_ORDERED` and `COMPLETED`.
3. `OUT_OF_STOCK_ALL` fail-closed test (excluding `Agatop` while `Seduxen 5mg` has `soLuongKhaDung: 0`), asserting `0` Stiprol lookups, `0` `P088` signing calls, and preserved `CARE_CREATED` checkpoint enabling subsequent retry after restock.
4. Pre-existing `Agatop`/`Stiprol` on `dsThuoc` producing non-destructive yellow warning while completing `Seduxen 5mg` + `P088`, and `alreadyOrdered` idempotency when `Seduxen 5mg` is already on the sheet.
5. v5.8 pre-flight `MISSING_DIAGNOSIS` guard (aborting at `IDLE`), lazy admission-diagnosis fallback provenance warning, and `P088` self-healing on a bare `CARE_CREATED` sheet.
6. Synchronous `OPERATION_IN_PROGRESS` concurrency lock, auth failure propagation, and `createMessageHandler` routing through `his-api-service.js`.
