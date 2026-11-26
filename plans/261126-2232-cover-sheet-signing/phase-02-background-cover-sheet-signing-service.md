# Phase 02: Background Cover Sheet Signing Service & Auth Status Enrichment

> **Status:** Completed (2026-11-26) — Verified via `extension/test/cover-sheet-phase-02-background-service.test.mjs` (5/5 tests passing).  
> **Dependencies:** Phase 01 (`constants.js`, `jwt-decoder.js`, `cover-sheet-domain.js`)

## Objective
Implement the MV3 Background Service Worker direct API orchestration for reading cover-sheet signing state (`GET_COVER_SHEET_STATUS`) and executing 1-click Level-1 signer assignment (`ASSIGN_COVER_SHEET_SIGNER`), with safe handling of empty `200 OK` responses, HIS business errors (`code !== 0`), 2-layer idempotency, per-patient in-flight deduplication, and enriched logged-in signer summary in `GET_AUTH_STATUS`.

## Scope
- Create `extension/src/background/cover-sheet-service.js` containing:
  - Resilient HIS API fetch wrapper (`requestHisApi`) supporting `GET`/`PUT`/`POST`, `AbortController` timeouts, `Authorization: Bearer ...` and optional `uri`/`Content-Type` headers, `401`/`403` session cleanup, safe text-before-JSON parsing (accepting empty `200 OK` bodies), and HIS business error code mapping (`code !== 0`).
  - Pre-flight token & JWT signer validation (`readValidatedSigner`).
  - `getCoverSheetStatus(nbDotDieuTriId, deps)` for lightweight read-only status & signer lookup.
  - `assignCoverSheetSigner(nbDotDieuTriId, deps)` implementing the sequential 5-step direct signing workflow with per-patient in-flight promise deduplication.
- Modify `extension/src/background/his-api-service.js`:
  - Route `MESSAGE_TYPES.GET_COVER_SHEET_STATUS` and `MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER` through `createMessageHandler` under `isAuthorizedSender` enforcement and per-handler `inFlightMap`.
  - Enrich `MESSAGE_TYPES.GET_AUTH_STATUS` responses with an optional `signer` field (`{ nhanVienId, userName, fullName, displayLabel, isExpired } | null`) while maintaining 100% backward compatibility when stored tokens are absent or non-JWT test tokens.
- **Out of scope:** UI components in Floating Widget or Popup (Phase 03), and full `Flows/` E2E integration replay (Phase 04).

## Requirements

### Functional
1. **Resilient Empty-Body & Business-Code Fetch Wrapper (`requestHisApi`):**
   - Wrap `fetchImpl(url, { method, headers, body, signal })` with `AbortController` + `setTimeout` (`timeoutMs`, default `10_000`), clearing timeout in `finally`.
   - On HTTP `401` or `403`, remove `BEARER_TOKEN` and `TOKEN_CAPTURED_AT` from `storage` and return `{ ok: false, code: "UNAUTHORIZED", message }`.
   - Always read `const rawText = await res.text()` before parsing JSON:
     - When `res.ok` and `!rawText.trim()` (e.g., `POST /api/his/v1/nv-lich-su-ky/trinh-ky` returning `200 OK` with `0 bytes`), return `{ ok: true, status: res.status, data: null, isEmpty: true }`.
     - When `rawText.trim()` is present, wrap `JSON.parse(rawText)` in `try/catch`; if parsing fails on `res.ok`, return `{ ok: false, code: "INVALID_RESPONSE", message }`.
   - When `!res.ok`, prefer parsed `json.message` if available or fall back to `${errorMessagePrefix} (HTTP ${res.status}).`.
   - When `res.ok` and parsed JSON contains `typeof json.code === "number" && json.code !== 0`, return `{ ok: false, code: mapHisBusinessErrorCode(json), hisCode: json.code, message: json.message || ... }` (detecting permission errors such as missing `QK003` signing rights via message/code inspection and mapping to `SIGNING_PERMISSION_DENIED` or `HIS_BUSINESS_ERROR`).
2. **Pre-Flight Token & JWT Validation:**
   - Validate `nbDotDieuTriId` against `/^\d+$/` → `{ ok: false, code: "INVALID_PATIENT_ID", message: "Mã đợt điều trị không hợp lệ." }`.
   - Read Bearer token from `storage` → `{ ok: false, code: "NO_TOKEN", ... }` if missing.
   - Decode token using `decodeJwtSigner(token, { nowMs })`:
     - If `!decoded.ok`, return `{ ok: false, code: "INVALID_TOKEN", message: "Phiên đăng nhập không hợp lệ. Vui lòng F5 tải lại trang HIS để lấy phiên mới." }`.
     - If `decoded.signer.isExpired`, clear stored token and return `UNAUTHORIZED`.
3. **Read-Only Status Check (`getCoverSheetStatus`):**
   - Call `GET ${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/${patientId}?${PHIEU_IN_QUERY}`.
   - Locate `P478` / `EMR_BA001.1` / `1002` via `selectCoverSheetForm`; if missing, return `{ ok: false, code: "NO_COVER_SHEET_FORM", message: "Bệnh nhân chưa có Tờ bìa bệnh án Ngoại khoa [HC] (P478)." }`.
   - Compute `editorUrl = buildCoverSheetEditorUrl(patientId, formMeta)` and `signStatus = extractCoverSheetSignStatus({ formMeta })`.
   - Return `{ ok: true, data: { patientId, ...signStatus, editorUrl, currentSigner: signer } }`.
4. **Sequential 5-Step Direct Signing & In-Flight Deduplication (`assignCoverSheetSigner`):**
   - **Per-Patient In-Flight Deduplication Lock:** Look up `patientId` in `inFlightMap` (`Map<string, Promise>`). If an active signing promise exists for that patient, return that existing promise directly; otherwise store the execution promise and delete `inFlightMap.delete(patientId)` inside `finally`.
   - **Step 1 (`GET phieu-in` — Layer-1 Idempotency):** Resolve `formMeta`, `editorUrl`, and `layer1Status`. If `layer1Status.signed` is `true`, abort mutations immediately and return:
     `{ ok: true, status: "already_signed", data: { patientId, ...layer1Status, editorUrl, currentSigner: signer }, message: ... }`.
   - **Step 2 (`GET nb-benh-an-to-bia/{id}` — Layer-2 Idempotency):** Request `${HIS_API_ORIGIN}/api/his/v1/nb-benh-an-to-bia/${patientId}?maManHinh=...` with header `uri: editorUrl`. Inspect `coverSheetData` via `extractCoverSheetSignStatus({ formMeta, coverSheetData })`. If `layer2Status.signed` is `true`, abort mutations and return `{ ok: true, status: "already_signed", ... }`.
   - **Step 3 (`PUT nb-benh-an-to-bia/{id}`):** Build `PUT` body via `buildCoverSheetPutPayload({ coverSheetData, patientId, formMeta })` and send `PUT` with `Content-Type: application/json` and `uri: editorUrl`. Validate `putRes.data` is an object; otherwise return `API_ERROR`.
   - **Step 4 (`POST nv-lich-su-ky/trinh-ky`):** Build body via `buildTrinhKyPayload({ savedCoverSheetData: putRes.data, patientId, formMeta, nguoiKyId: signer.nhanVienId, uuidGenerator })` and send `POST` with `Content-Type: application/json` and `uri: editorUrl`. Accept empty `200 OK` response safely.
   - **Step 5 (Best-Effort Post-Check `GET phieu-in`):** Re-query `phieu-in` to extract the newly generated `lichSuKyId` and verify `trangThai === 10`. If this verification `GET` fails transiently (network/timeout/HTTP 5xx) after `POST trinh-ky` succeeded, still return `{ ok: true, status: "assigned", verified: false, data: { patientId, signed: true, trangThai: 10, lichSuKyId: null, signerName: signer.fullName || signer.userName, signerId: signer.nhanVienId, editorUrl, currentSigner: signer, filledDiagnoses }, message: ... }` rather than reporting failure for an already-committed signature.
5. **Service Worker Message Routing & `GET_AUTH_STATUS` (`his-api-service.js`):**
   - Register handlers in `createMessageHandler(deps)` for `GET_COVER_SHEET_STATUS` and `ASSIGN_COVER_SHEET_SIGNER`, checking `isAuthorizedSender(sender, runtimeId)` and returning `true` to keep the async channel open.
   - Enhance `GET_AUTH_STATUS` response:
     - Keep `{ ok: true, hasToken, tokenCapturedAt }` intact.
     - Add `signer`: decode `stored[STORAGE_KEYS.BEARER_TOKEN]` via `decodeJwtSigner`; if valid, return `{ nhanVienId, userName, fullName, displayLabel, isExpired }`, else `null` (never throw on non-JWT stub tokens).

### Non-Functional
- Stateless across MV3 Service Worker suspensions: never persist signing state in Service Worker RAM; `inFlightMap` exists strictly to deduplicate concurrent in-flight calls and is cleaned up in `finally`.
- Full dependency injection (`{ fetchImpl, storage, timeoutMs, nowMs, uuidGenerator, inFlightMap }`) for deterministic offline `node --test` execution.

## How to Implement

### Step 1: Create `extension/src/background/cover-sheet-service.js`
- Reuse `STORAGE_KEYS`, `HIS_API_ORIGIN`, `COVER_SHEET_EDITOR_QUERY_DEFAULTS`, and `PHIEU_IN_QUERY` from `../shared/constants.js`.
- Reuse `decodeJwtSigner` from `../shared/jwt-decoder.js`.
- Reuse `selectCoverSheetForm`, `extractCoverSheetSignStatus`, `buildCoverSheetEditorUrl`, `buildCoverSheetPutPayload`, and `buildTrinhKyPayload` from `../shared/cover-sheet-domain.js`.
- Implement `requestHisApi({ fetchImpl, storage, url, method = "GET", headers = {}, body, timeoutMs, errorLabel })`:
  - Set `Authorization: Bearer ${bearerToken}` and `Accept: application/json, text/plain, */*` plus any `headers` (`Content-Type`, `uri`).
  - Read `const rawText = await res.text()`, parse conditionally only when `rawText.trim() !== ""`, handle `401`/`403` token eviction, handle `code !== 0` business envelope checks (detecting signing-permission text such as `/quyền ký|chức vụ|không có quyền/i` → `SIGNING_PERMISSION_DENIED`), and map `AbortError` → `TIMEOUT`.
- Implement `buildEditorGetUrl(patientId, formMeta)` using `COVER_SHEET_EDITOR_QUERY_DEFAULTS`, `formMeta.kySo`, `formMeta.maPhieu`, `formMeta.baoCaoId`, `formMeta.khongIn`.
- Implement `assignCoverSheetSigner(nbDotDieuTriId, deps = {})` wrapping `executeAssignCoverSheetSigner` inside the `inFlightMap` lock (with default module `Map` fallback if `deps.inFlightMap` is omitted).

### Step 2: Modify `extension/src/background/his-api-service.js`
- Import `decodeJwtSigner` from `../shared/jwt-decoder.js`.
- Import `assignCoverSheetSigner`, `getCoverSheetStatus` from `./cover-sheet-service.js`.
- Inside `createMessageHandler(deps = {})`:
  - Allocate `const coverSheetInFlightMap = deps.inFlightMap ?? new Map();` per handler instance.
  - Handle `MESSAGE_TYPES.GET_COVER_SHEET_STATUS`: call `getCoverSheetStatus(message.nbDotDieuTriId, { ...deps, storage })`.
  - Handle `MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER`: call `assignCoverSheetSigner(message.nbDotDieuTriId, { ...deps, storage, inFlightMap: coverSheetInFlightMap })`.
  - Update `MESSAGE_TYPES.GET_AUTH_STATUS`: decode `signer` safely via `decodeJwtSigner(token, { nowMs: deps.nowMs })` and attach `signer: decoded.ok ? decoded.signer : null` to the existing response object.

## Files to Create / Modify
- **Create:** `extension/src/background/cover-sheet-service.js` — Safe HIS API request wrapper, JWT pre-flight validator, read-only status checker, and 5-step idempotent cover-sheet signer orchestration.
- **Modify:** `extension/src/background/his-api-service.js` — Wire `GET_COVER_SHEET_STATUS`, `ASSIGN_COVER_SHEET_SIGNER`, and `GET_AUTH_STATUS` signer summary.

## Dependencies
- Phase 01 modules (`constants.js`, `jwt-decoder.js`, `cover-sheet-domain.js`).
- Existing `extension/src/background/his-api-service.js` and `extension/src/background/service-worker.js`.

## Constraints
- Do not add any new permissions to `extension/manifest.json`.
- Never return raw Bearer tokens in any message response.
- Keep `GET_LATEST_SURGERY`, `GET_STAFF_DIRECTORY`, and existing `GET_AUTH_STATUS` fields (`ok`, `hasToken`, `tokenCapturedAt`) 100% compatible with existing tests.
- Never allow `POST nv-lich-su-ky/trinh-ky`'s empty `200 OK` response to throw a JSON parse error.

## Acceptance Criteria
- `assignCoverSheetSigner` executes `GET phieu-in` → `GET nb-benh-an-to-bia` → `PUT nb-benh-an-to-bia` → `POST nv-lich-su-ky/trinh-ky` → post-check `GET phieu-in` in order with exact headers (`Authorization`, `Content-Type`, `uri`) and returns `{ ok: true, status: "assigned", verified: true }`.
- Empty `200 OK` body on `POST trinh-ky` succeeds cleanly without JSON syntax errors.
- Layer-1 (`phieu-in` signed) and Layer-2 (`nb-benh-an-to-bia.lichSuKy != null`) idempotency both stop before `PUT`/`POST` with `status: "already_signed"`.
- Concurrent calls for the same `patientId` execute only one `PUT` and one `POST` and share the resolved result cleanly.
- Missing token (`NO_TOKEN`), expired JWT (`UNAUTHORIZED` + token cleared), missing `nhanVienId` (`INVALID_TOKEN`), HTTP `401`/`403` (`UNAUTHORIZED` + token cleared), HIS `code !== 0` permission errors (`SIGNING_PERMISSION_DENIED`), missing `P478` form (`NO_COVER_SHEET_FORM`), and `AbortController` timeouts (`TIMEOUT`) all return clear Vietnamese messages and clean error codes.
- Transient post-check failure returns `{ ok: true, status: "assigned", verified: false }`.
- `GET_AUTH_STATUS` returns decoded `signer` for valid JWT tokens and `signer: null` for opaque test tokens.

## Comprehensive File-Based Test
- **Test File:** `extension/test/cover-sheet-phase-02-background-service.test.mjs`
- **Command:** `node --test --import ./extension/test/setup.mjs extension/test/cover-sheet-phase-02-background-service.test.mjs`
- **Coverage:**
  1. Happy-path `assignCoverSheetSigner`: verifies exact 5-request sequence, `Authorization` & `uri` headers, conditional pre/post-op ICD update in `PUT`, flattened `duLieu` + `nguoiKyId` in `POST`, empty `200 OK` response handling, and post-check `lichSuKyId` extraction.
  2. 2-layer idempotency: Layer-1 (`phieu-in` `trangThai: 10` or Level-1 `dsChuKy`) and Layer-2 (`nb-benh-an-to-bia` `lichSuKy != null`) both return `already_signed` with zero `PUT`/`POST` requests.
  3. Concurrent in-flight deduplication: two simultaneous calls for the same `nbDotDieuTriId` trigger only 1 `PUT` + 1 `POST`, resolve identically, and clean up `inFlightMap` on completion or error.
  4. Error & resilience branches: `INVALID_PATIENT_ID`, `NO_TOKEN`, expired JWT clearing storage, `INVALID_TOKEN` (missing `nhanVienId`), `NO_COVER_SHEET_FORM`, HTTP `401`/`403` clearing storage, HIS `code !== 0` permission error on `trinh-ky`, `AbortController` `TIMEOUT`, and transient post-check failure returning `ok: true, status: "assigned", verified: false`.
  5. `createMessageHandler` routing: tests `GET_COVER_SHEET_STATUS`, `ASSIGN_COVER_SHEET_SIGNER`, `GET_AUTH_STATUS` (JWT vs opaque token), and `FORBIDDEN` sender validation.
