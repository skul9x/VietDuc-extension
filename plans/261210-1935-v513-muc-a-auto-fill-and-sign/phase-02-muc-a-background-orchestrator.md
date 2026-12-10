# Phase 02: Background Mục A Auto-Fill & Sign Orchestrator (`muc-a-service.js`), Progress Broadcast & Message Routing

**Status:** ✅ Completed  
**Dependencies:** Phase 01 (`extension/src/shared/constants.js`, `extension/src/shared/muc-a-domain.js`), `extension/src/background/cover-sheet-service.js`, `extension/src/background/his-api-service.js`  
**Single Verification Test:** `extension/test/v513-phase-02-muc-a-background-service.test.mjs`

---

## 1. Objective

Implement the MV3 Background Service Worker orchestrator `extension/src/background/muc-a-service.js` executing the full `GET phieu-in` pre-check → `GET nb-benh-an-muc-a` → `PUT nb-benh-an-muc-a` → `POST /trinh-ky` → post-check `GET phieu-in` pipeline with live `MUC_A_PROGRESS_UPDATED` phase broadcasts, per-patient concurrency locking (`mucAInFlightMap`), partial-failure & timeout reconciliation, and message routing in `extension/src/background/his-api-service.js`.

---

## 2. Scope

**In Scope:**
- `extension/src/background/cover-sheet-service.js` (export existing `fetchPhieuInWithMucBFallback` and `buildMucAState`, upgrading `buildMucAState` with an optional 4th parameter `editorRecord = null`)
- `extension/src/background/muc-a-service.js` (new background service orchestrator)
- `extension/src/background/his-api-service.js` (wire `MESSAGE_TYPES.AUTO_FILL_AND_SIGN_MUC_A` and `mucAInFlightMap`)
- `extension/test/v513-phase-02-muc-a-background-service.test.mjs`

**Out of Scope:**
- Modifying `assignCoverSheetSigner` (`P478` + `P116` behavior remains untouched)
- Popup HTML/CSS/JS UI & `chrome.storage.local` draft persistence (Phase 03)
- Fixtures, legacy test reconciliation, `esbuild` bundle, and QA checklist (Phase 04)

---

## 3. Requirements

### Functional
1. **Zero-Circular Helper Reuse (`extension/src/background/cover-sheet-service.js`):**
   - Export existing internal helpers `fetchPhieuInWithMucBFallback` and `buildMucAState` (alongside existing exports `readValidatedSigner` and `requestHisApi`).
   - Add an optional 4th parameter `editorRecord = null` to `buildMucAState(patientId, mucAMeta, webOrigin, editorRecord = null)` passing `(mucAMeta, editorRecord)` to `extractMucASignStatus` so Layer-2 signed blocks return an accurate `signed: true` `mucA` state while remaining 100% backward-compatible with all 3-argument callers.
   - Do **not** import `muc-a-service.js` into `cover-sheet-service.js` or `referral-service.js`.

2. **Progress Broadcast Helper (`broadcastMucAProgress(payload, deps = {})` in `muc-a-service.js`):**
   - Accepts `(payload, deps = {})`, reading `const runtimeApi = deps.runtime ?? globalThis.chrome?.runtime`, matching `broadcastPreopPipelineUpdate` in `preop-service.js` so unit tests can inject mock `deps.runtime`.
   - Broadcasts `{ type: MESSAGE_TYPES.MUC_A_PROGRESS_UPDATED, apiOrigin, patientId: String(patientId), phase }` via `runtimeApi.sendMessage`, catching disconnected-popup errors silently.

3. **`autoFillAndSignMucA(nbDotDieuTriId, input = {}, deps = {})` Pipeline:**
   - **Step 0 — Input, Origin & Signer Validation:**
     - Normalize `patientId`; return `INVALID_PATIENT_ID` if invalid.
     - Validate `ngoaiKhoa` is non-empty after trim; return `{ ok: false, code: "INVALID_INPUT", message: "Vui lòng nhập nội dung 2. Bệnh ngoại khoa." }` if empty.
     - Resolve `{ apiOrigin, webOrigin }` cleanly (`HIS_API_ORIGIN` / `HIS_VDUH_API_ORIGIN`).
     - Validate active token and signer (`nhanVienId`) via two positional arguments: `readValidatedSigner(storage, { nowMs: deps.nowMs, clockSkewMs: deps.clockSkewMs, apiOrigin })` (handles `NO_TOKEN`, `UNAUTHORIZED` with expired JWT eviction, and `INVALID_TOKEN`).
   - **Step 1 — Per-Patient Concurrency Lock:**
     - Deduplicate in-flight runs keyed by `${apiOrigin}::${patientId}` using `deps.inFlightMap` (always deleting the key inside `finally`).
     - Wrap Steps 2–6 inside the locked execution body with `try { ... } finally { await broadcastMucAProgress({ apiOrigin, patientId, phase: MUC_A_PHASES.DONE }, deps); }` (so `DONE` is emitted after active pipeline runs, not on early Step-0 validation rejections).
   - **Step 2 — Pre-Check (`GET phieu-in`):**
     - Broadcast `MUC_A_PHASES.CHECKING`.
     - Fetch `fetchPhieuInWithMucBFallback({ patientId, fetchImpl, storage, bearerToken, apiOrigin, timeoutMs, includeMucB: false, includeMucA: true, errorLabel: "Lỗi kiểm tra Mục A [HC]" })`.
     - If `!phieuInRes.ok` → return `phieuInRes.error`.
     - If `!phieuInRes.mucAMeta` → return `{ ok: false, code: "NO_MUC_A_FORM", message: "Bệnh án không có Mục A Ngoại khoa (P123)." }`.
     - Compute `mucAState = buildMucAState(patientId, mucAMeta, webOrigin)` and `const mucAEditorUrl = buildMucAEditorUrl(patientId, mucAMeta, webOrigin)` (imported from `../shared/ui-helpers.js`).
     - If `mucAState.signed === true` → hard-block `{ ok: false, code: "ALREADY_SIGNED", message: "Mục A [HC] (P123) đã được ký — không cho phép ghi đè.", data: { mucA: mucAState } }` with **zero `GET nb-benh-an-muc-a`, zero `PUT`, zero `POST /trinh-ky`**.
   - **Step 3 — Fetch Current Record & Validate Demographics (`GET nb-benh-an-muc-a/{id}`):**
     - Broadcast `MUC_A_PHASES.SAVING`.
     - Fetch `GET ${buildMucAEditorGetUrl(patientId, mucAMeta, apiOrigin)}` with `headers: { uri: mucAEditorUrl }`.
     - Check layer-2 signed state via `extractMucASignStatus(mucAMeta, mucAData)`; if already signed on server → build `data.mucA` via `buildMucAState(patientId, mucAMeta, webOrigin, mucAData)` (ensuring `signed: true`) and return `ALREADY_SIGNED` before any `PUT`.
     - Build payload via `buildMucAPutPayload({ editorRecord: mucAData, patientId, formMeta: mucAMeta, ngoaiKhoaText: input.ngoaiKhoa, reasonText: input.reasonOverride, rng: deps.rng, nowDate: deps.nowDate })`.
     - Catch both `MISSING_PATIENT_DEMOGRAPHICS` and `INVALID_INPUT` (e.g., `lyDoDenKham > 100` chars) cleanly before `PUT` and return `{ ok: false, code: err.code, message: err.message }`.
   - **Step 4 — Save Record (`PUT nb-benh-an-muc-a/{id}`):**
     - Send `PUT ${apiOrigin}/${MUC_A_API_PATH}/${encodeURIComponent(patientId)}` with `Content-Type: application/json`, `uri: mucAEditorUrl`, body `JSON.stringify(payload)`.
     - Validate `isPlainObject(putRes.data)`; short-circuit immediately on auth errors (`AUTH_ERROR_CODES`) or return `{ ok: false, ...putRes }`.
   - **Step 5 — Assign Level-1 Signer (`POST /api/his/v1/nv-lich-su-ky/trinh-ky`):**
     - Broadcast `MUC_A_PHASES.SIGNING`.
     - Build `duLieu = flattenMucADuLieu(putRes.data)` and `trinhKyPayload = buildMucATrinhKyPayload({ duLieu, patientId, formMeta: mucAMeta, nguoiKyId: signer.nhanVienId })`.
     - Send `POST ${apiOrigin}/api/his/v1/nv-lich-su-ky/trinh-ky` with `Content-Type: application/json`, `uri: mucAEditorUrl`, `errorLabel: "Lỗi gán ký Mục A [HC]"`, and `defaultPermissionMessage: "Tài khoản hiện tại không có quyền ký Mục A [HC] (P123)."` (so permission errors do not fall back to the default `P478` message).
     - Treat `200 OK` empty body as success (per `Muc-A-HC/` capture).
     - If `AUTH_ERROR_CODES.has(trinhKyRes.code)`: abort immediately and return error (token already evicted by `requestHisApi`).
   - **Step 6 — Post-Check Verification & Timeout Reconciliation (`GET phieu-in/{id}`):**
     - Broadcast `MUC_A_PHASES.VERIFYING`.
     - Re-fetch `postCheckRes = await fetchPhieuInWithMucBFallback(..., { includeMucB: false, includeMucA: true })` (which returns `{ ok: true, formMeta, mucBMeta, mucAMeta }` or `{ ok: false, error }`).
     - If `!postCheckRes.ok && AUTH_ERROR_CODES.has(postCheckRes.error?.code)` and `trinhKyRes.ok === false` → surface `postCheckRes.error` immediately.
     - Compute `postMucAState = postCheckRes.ok && postCheckRes.mucAMeta ? buildMucAState(patientId, postCheckRes.mucAMeta, webOrigin) : null`.
     - If `trinhKyRes.ok === false`:
       - If `postCheckRes.ok && postMucAState?.signed === true` (e.g. `POST /trinh-ky` timed out after server succeeded) → return reconciled success `{ ok: true, partial: false, reconciled: true, data: { putSucceeded: true, signed: true, verified: true, vitals, vitalsSummary, resolvedReason, genderText, age, mucA: postMucAState }, message }`.
       - Otherwise → return partial failure `{ ok: false, partial: true, code: trinhKyRes.code || "SIGN_FAILED", message: "Đã lưu nội dung Mục A [HC], nhưng gán ký thất bại: ...", data: { putSucceeded: true, signed: false, verified: Boolean(postCheckRes.ok), vitals, vitalsSummary, resolvedReason, genderText, age, mucA: postMucAState ?? mucAState } }`.
     - If `trinhKyRes.ok === true`:
       - Return `{ ok: true, partial: false, reconciled: false, data: { putSucceeded: true, signed: postCheckRes.ok ? Boolean(postMucAState?.signed) : true, verified: Boolean(postCheckRes.ok && postMucAState?.signed), vitals, vitalsSummary: formatMucAVitalsSummary(vitals), resolvedReason, genderText, age, mucA: postMucAState ?? buildFallbackSignedMucAState(...) }, message }`.

4. **Message Routing (`extension/src/background/his-api-service.js`):**
   - Import `autoFillAndSignMucA` from `./muc-a-service.js`.
   - Instantiate `const mucAInFlightMap = deps.mucAInFlightMap ?? new Map();` in `createMessageHandler`.
   - Route `MESSAGE_TYPES.AUTO_FILL_AND_SIGN_MUC_A` to `autoFillAndSignMucA(message.nbDotDieuTriId ?? message.patientId, { ngoaiKhoa: message.ngoaiKhoa, reasonOverride: message.reasonOverride }, { ...deps, storage, apiOrigin, webOrigin, inFlightMap: mucAInFlightMap })`.

### Non-Functional
- Zero dynamic `import()` anywhere in `extension/src/background/`.
- Strict dual-origin isolation (`http://10.212.1.100:2301` vs `https://api-his.vduh.org`) for tokens, requests, and `inFlightMap` keys.
- No mutable state retained in Service Worker memory across runs beyond active `inFlightMap` promises.

---

## 4. How to Implement

1. **Edit `extension/src/background/cover-sheet-service.js`:** Add `export` keyword to `fetchPhieuInWithMucBFallback` and `buildMucAState`, and add optional 4th parameter `editorRecord = null` to `buildMucAState`.
2. **Create `extension/src/background/muc-a-service.js`:** Implement `broadcastMucAProgress` and `autoFillAndSignMucA` following the 6-step pipeline above (calling `readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin })` positionally and passing Mục A-specific `errorLabel`/`defaultPermissionMessage`).
3. **Edit `extension/src/background/his-api-service.js`:** Import `autoFillAndSignMucA`, add `mucAInFlightMap`, and handle `MESSAGE_TYPES.AUTO_FILL_AND_SIGN_MUC_A` (`message.nbDotDieuTriId ?? message.patientId`).
4. **Create `extension/test/v513-phase-02-muc-a-background-service.test.mjs`** covering all test cases in Section 9.

---

## 5. Files to Create/Modify

- **Modify:** `extension/src/background/cover-sheet-service.js`
- **Create:** `extension/src/background/muc-a-service.js`
- **Modify:** `extension/src/background/his-api-service.js`
- **Create:** `extension/test/v513-phase-02-muc-a-background-service.test.mjs`

---

## 6. Dependencies

- Phase 01 (`extension/src/shared/constants.js`, `extension/src/shared/muc-a-domain.js`)
- `extension/src/background/cover-sheet-service.js` (`readValidatedSigner`, `requestHisApi`, `fetchPhieuInWithMucBFallback`, `buildMucAState`)
- `extension/src/background/his-api-service.js`

---

## 7. Constraints

- Do **not** modify `assignCoverSheetSigner` or `getCoverSheetStatus` behavior (`P478` + `P116` + `P123` read-only status must remain backward-compatible).
- Do **not** skip post-check `GET phieu-in` when `POST /trinh-ky` fails with a non-auth error (timeout reconciliation depends on it).
- Do **not** introduce circular imports between `cover-sheet-service.js`, `referral-service.js`, and `muc-a-service.js`.

---

## 8. Acceptance Criteria

- [x] `cover-sheet-service.js` exports `fetchPhieuInWithMucBFallback` and `buildMucAState` (with optional `editorRecord = null`) with zero circular imports.
- [x] `autoFillAndSignMucA` calls `readValidatedSigner(storage, { ... })` with two positional arguments, completes `GET phieu-in` → `GET muc-a` → `PUT muc-a` → empty-body `POST trinh-ky` → post-check `GET phieu-in`, and emits `MUC_A_PROGRESS_UPDATED` phases in order (via `deps.runtime ?? chrome.runtime`).
- [x] Already-signed `P123` (at `phieu-in` or `nb-benh-an-muc-a`, returning `signed: true` via `buildMucAState(..., mucAData)`) hard-blocks with `ALREADY_SIGNED` and zero `PUT`/`POST` calls.
- [x] Missing `gioiTinh`/`tuoi`/`ngaySinh` returns `MISSING_PATIENT_DEMOGRAPHICS` and `reasonOverride > 100` chars returns `INVALID_INPUT` before sending `PUT`.
- [x] `PUT` success + `trinh-ky` failure returns `partial: true, putSucceeded: true, signed: false` (and `trinh-ky` 403/permission error uses Mục A `defaultPermissionMessage`); `trinh-ky` timeout reconciled by signed post-check returns `ok: true, reconciled: true`.
- [x] `401 Unauthorized` short-circuits immediately and evicts only the active `apiOrigin` token; `his-api-service.js` routes `AUTO_FILL_AND_SIGN_MUC_A` (`nbDotDieuTriId ?? patientId`) with per-patient `mucAInFlightMap` deduplication.
- [x] `node --import ./extension/test/setup.mjs --test extension/test/v513-phase-02-muc-a-background-service.test.mjs` passes 100% (0 failures, 0 skipped).

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v513-phase-02-muc-a-background-service.test.mjs`

Concrete test cases:
1. **Happy Path E2E Service Pipeline & Progress Broadcasts:** Verifies positional `readValidatedSigner(storage, ...)` call, exact HTTP call order (`GET phieu-in` → `GET nb-benh-an-muc-a/603797` → `PUT` with merged `tomtatBA.txt` + 14 defaults + deterministic injected vitals → empty-body `200 OK` `POST trinh-ky` → post-check `GET phieu-in`), `uri` header across `GET`/`PUT`/`POST`, and exact `MUC_A_PROGRESS_UPDATED` broadcast sequence (`CHECKING` → `SAVING` → `SIGNING` → `VERIFYING` → `DONE`) via mock `deps.runtime`.
2. **Signed Lock (`ALREADY_SIGNED`) at Both Pre-Check & Layer-2:** Tests signed `phieu-in` and unsigned `phieu-in` + signed `nb-benh-an-muc-a` record (`data.mucA.signed === true`); verifies zero `PUT` and zero `POST /trinh-ky` requests.
3. **Validation & Demographics Fail-Fast:** Tests invalid patientId, blank `ngoaiKhoa`, missing `P123` (`NO_MUC_A_FORM`), `reasonOverride` > 100 chars (`INVALID_INPUT` with zero `PUT` calls), and missing `gioiTinh`/`tuoi`/`ngaySinh` (`MISSING_PATIENT_DEMOGRAPHICS` with zero `PUT` calls).
4. **Partial Failure (`PUT` ok, `trinh-ky` fails), Mục A Permission Message & Timeout Reconciliation:** Tests business/permission error on `trinh-ky` returning `partial: true, putSucceeded: true, signed: false` with Mục A `defaultPermissionMessage` and `vitalsSummary` preserved, and tests `trinh-ky` timeout where post-check `phieu-in` shows signed → `ok: true, reconciled: true`.
5. **Auth `401` Short-Circuit & Dual-Origin (`https://api-his.vduh.org`) Isolation:** Verifies `401` on `PUT`, `trinh-ky`, or post-check (when `trinhKyRes` failed) aborts, evicts only the active origin token, and preserves LAN token; verifies `https://his.vduh.org` routes to `https://api-his.vduh.org`.
6. **Message Router & Per-Patient `mucAInFlightMap` Deduplication:** Tests two concurrent `AUTO_FILL_AND_SIGN_MUC_A` messages (both `nbDotDieuTriId` and `patientId` aliases) through `createMessageHandler` executing only one upstream `PUT` + `POST /trinh-ky` cycle.

---
Next Phase: [phase-03-popup-muc-a-ui-and-drafts.md](./phase-03-popup-muc-a-ui-and-drafts.md)
