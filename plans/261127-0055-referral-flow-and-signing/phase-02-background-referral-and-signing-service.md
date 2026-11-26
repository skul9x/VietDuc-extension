# Phase 02: Background Referral Orchestration & Signing Service

**Status:** Completed (2026-11-27) — Verified via `extension/test/referral-phase-02-background-service.test.mjs` (5/5 tests passing).  
**Dependencies:** Phase 01 (`constants.js`, `discharge-domain.js`, `referral-domain.js`), existing `extension/src/background/cover-sheet-service.js`, `extension/src/background/his-api-service.js`, `extension/src/shared/discharge-settings.js`

## Objective
Implement the stateless MV3 Background Service Worker orchestration for querying patient referral context (`GET_REFERRAL_STATUS` — including patient address `diaChi`, existing `nb-chuyen-vien` slip, and `P054` sign state) and executing 1-click referral creation and `KCV` signing (`CREATE_AND_SIGN_REFERRAL`), with strict duplicate-creation prevention, `KCV (2202)` privilege pre-checking, and per-patient in-flight deduplication.

## Scope
- Reuse `requestHisApi` and `readValidatedSigner` from `extension/src/background/cover-sheet-service.js` (adding optional `defaultPermissionMessage` parameter to `requestHisApi` without altering existing `cover-sheet-service.js` behavior).
- Create `extension/src/background/referral-service.js` containing:
  - `getReferralStatus(nbDotDieuTriId, deps)`: read-only patient address (`diaChi`), existing `nb-chuyen-vien` slip lookup, and `P054 / EMR_BA072` signing state lookup.
  - `createAndSignReferral(nbDotDieuTriId, options, deps)`: full guarded workflow with `KCV (2202)` check, existing-`GCT` duplicate guard, P114 `chanDoan` validation, `POST /nb-chuyen-vien` (only when no existing slip exists), `GET /nb-chuyen-vien/phieu-chuyen-vien/{id}`, `POST /nv-lich-su-ky/trinh-ky`, and best-effort post-check `GET phieu-in`.
- Modify `extension/src/background/his-api-service.js`:
  - Route `MESSAGE_TYPES.GET_REFERRAL_STATUS` and `MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL` through `createMessageHandler(deps)` with `isAuthorizedSender` enforcement and dedicated `referralInFlightMap`.
- **Out of scope:** DOM autofill engine & Floating Widget / Popup UI (Phase 03), and full real-fixture E2E replay (Phase 04).

## Requirements

### Functional
1. **Shared Fetch Wrapper Enhancement (`cover-sheet-service.js`):**
   - Add optional `defaultPermissionMessage` parameter to `requestHisApi` (defaulting to existing `"Tài khoản hiện tại không có quyền ký (QK003) Tờ bìa bệnh án."`) so `referral-service.js` can supply a `KCV` / referral-specific fallback message without duplicating HTTP fetch, timeout, `401/403` cleanup, or text-before-JSON logic.
2. **Read-Only Referral Context & Address Check (`getReferralStatus`):**
   - Validate `nbDotDieuTriId` (`/^\d+$/`) → `INVALID_PATIENT_ID`.
   - Validate Bearer token & expiry via `readValidatedSigner(storage, { nowMs, clockSkewMs })`.
   - Fetch in parallel via `requestHisApi`:
     - `GET ${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/noi-tru/${patientId}` (`errorLabel: "Lỗi tải thông tin bệnh nhân nội trú"`)
     - `GET ${HIS_API_ORIGIN}/api/his/v1/nb-chuyen-vien?nbDotDieuTriId=${patientId}` (`errorLabel: "Lỗi kiểm tra danh sách giấy chuyển tuyến"`)
     - `GET ${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/${patientId}?${PHIEU_IN_QUERY}` (`errorLabel: "Lỗi tải danh sách phiếu in"`)
   - Extract `patientAddress = extractPatientAddress(noiTruRes.data)` (non-fatal fallback to `null` if `noi-tru` fails on `getReferralStatus`? No: surface `401/403` `UNAUTHORIZED` immediately; if `noiTruRes` fails with non-auth error while `nb-chuyen-vien` and `phieu-in` succeed, still fail cleanly or surface the first error — failing fast on any `!res.ok` keeps error reporting predictable).
   - Extract `formMeta = selectReferralForm(phieuInRes.json)` and `status = extractReferralSignStatus({ formMeta, referralList: chuyenVienRes.data })`.
   - Return `{ ok: true, data: { patientId, patientAddress, ...status } }`.
3. **Guarded 1-Click Create & Sign Workflow (`createAndSignReferral`):**
   - **Per-Patient In-Flight Lock:** Keyed by `patientId` on injectable `inFlightMap` (`Map<string, Promise>`). Microtask yield before `try/finally` ensures `lockMap.set` runs before `finally` cleanup (identical to `assignCoverSheetSigner`).
   - **Step 1 (Pre-Flight Auth & Settings):**
     - Validate `patientId` & token via `readValidatedSigner`.
     - Load Settings via `loadDischargeSettings({ storage: settingsStorage, runtime })` (or use sanitized `options.settings` when explicitly supplied).
   - **Step 2 (Pre-Flight `KCV 2202` Signer Permission Check — before ANY write):**
     - Fetch `GET ${HIS_API_ORIGIN}/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=${REFERRAL_SIGN_PERMISSION_ID}`.
     - Validate configured `doctorCode` against catalog via `resolveReferralSignerFromCatalog(kcvRes.data, settings)`.
     - If missing: abort immediately with `{ ok: false, code: "SIGNER_MISSING_KCV_PERMISSION", message }` (zero `POST` calls).
   - **Step 3 (Existing Referral & Signing Idempotency Check):**
     - Fetch `GET /api/his/v1/nb-chuyen-vien?nbDotDieuTriId=${patientId}` and `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/${patientId}?${PHIEU_IN_QUERY}` (and `GET /api/his/v1/nb-dot-dieu-tri/noi-tru/${patientId}` for `patientAddress`).
     - Extract `existingStatus = extractReferralSignStatus({ formMeta, referralList })`.
     - **Case A — Already exists AND already signed (`hasExistingReferral && existingStatus.signed`):**
       - Return `{ ok: true, status: "already_signed", data: { patientId, patientAddress, ...existingStatus, assignedSigner: kcvSigner }, message: "Bệnh nhân đã có Giấy chuyển tuyến (${soPhieu}) và đã được gán ký (${signerName})." }`. Zero writes!
     - **Case B — Already exists AND NOT signed (`hasExistingReferral && !existingStatus.signed`):**
       - **Block creating a new referral slip** (zero `POST /nb-chuyen-vien` calls).
       - Set `chuyenVienId = existingStatus.chuyenVienId`, `soPhieu = existingStatus.soPhieu`, `hospitalName = existingStatus.hospitalName`, `createdNew = false`, and proceed directly to Step 5 (Print + Sign).
   - **Case C — No existing referral (`!hasExistingReferral`) → Create Referral (`POST /api/his/v1/nb-chuyen-vien`):**
     - Resolve `surgeryData`: use `options.surgeryData` if passed with non-empty `chanDoan`, else call `fetchLatestSurgery(patientId, { fetchImpl, storage, timeoutMs })` (propagating `NO_SURGERY_REPORT` / `UNAUTHORIZED` / `TIMEOUT` cleanly).
     - Fetch `GET ${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/tong-ket-ra-vien/${patientId}` (`noiTruRes` is already fetched in Step 3!).
     - Call `buildCreateReferralPayload({ patientId, surgeryData, tongKetRaVien: tongKetRes.data, noiTru: noiTruRes.data, settings, templateCase: options.templateCase, nowMs })`.
     - If `!built.ok` (`MISSING_DIAGNOSIS` or `MISSING_TARGET_HOSPITAL`): abort before `POST /nb-chuyen-vien` and return `{ ok: false, code: built.code, message: built.message, patientAddress }`.
     - Send `POST ${HIS_API_ORIGIN}/api/his/v1/nb-chuyen-vien` with headers `{ "Content-Type": "application/json", uri: patientDetailUrl }` and `body: JSON.stringify(built.payload)`.
     - Extract `chuyenVienId = postRes.data?.id`, `soPhieu = postRes.data?.soPhieu ?? null`, `hospitalName = postRes.data?.vienChuyenDen?.ten ?? built.hospitalName`. Validate `chuyenVienId != null`, else return `API_ERROR`.
   - **Step 5 (Print Slip + Assign `KCV` Signature):**
     - Call `GET ${HIS_API_ORIGIN}/api/his/v1/nb-chuyen-vien/phieu-chuyen-vien/${encodeURIComponent(chuyenVienId)}`.
     - Extract `baoCaoDaInId = printRes.data?.id`, `pdfPath = printRes.data?.file?.pdf ?? null`. If `!baoCaoDaInId`, return `API_ERROR`.
     - Call `POST ${HIS_API_ORIGIN}/api/his/v1/nv-lich-su-ky/trinh-ky` with `buildReferralTrinhKyPayload({ baoCaoDaInId, nguoiKyId: kcvSigner.id })`, `uri: patientDetailUrl`, and referral-specific `defaultPermissionMessage`.
   - **Step 6 (Best-Effort Post-Check `GET phieu-in`):**
     - Re-query `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/${patientId}?${PHIEU_IN_QUERY}` to read `lichSuKyId` and `trangThai`.
     - If post-check fails transiently after `POST trinh-ky` succeeded, return `{ ok: true, status: createdNew ? "created_and_signed" : "signed_existing", verified: false, data: { ... }, message }`.
     - Otherwise return `{ ok: true, status: createdNew ? "created_and_signed" : "signed_existing", verified: Boolean(postStatus.signed), data: { patientId, patientAddress, hasExistingReferral: true, chuyenVienId, soPhieu, hospitalName, pdfPath, signed: true, trangThai: postStatus.trangThai ?? 10, lichSuKyId: postStatus.lichSuKyId ?? trinhKyRes.data?.id ?? null, signerName: postStatus.signerName || kcvSigner.ten, signerId: postStatus.signerId ?? kcvSigner.id, assignedSigner: kcvSigner }, message }`.
4. **Service Worker Routing (`his-api-service.js`):**
   - Allocate `const referralInFlightMap = deps.referralInFlightMap ?? deps.inFlightMap ?? new Map();` inside `createMessageHandler(deps)`.
   - Note on `inFlightMap`: keep `coverSheetInFlightMap` and `referralInFlightMap` **separate** by default (`deps.coverSheetInFlightMap ?? new Map()`, `deps.referralInFlightMap ?? new Map()`, or fallback cleanly if `deps.inFlightMap` is only passed in cover-sheet tests? Actually allocating `const referralInFlightMap = deps.referralInFlightMap ?? new Map();` guarantees cover-sheet and referral calls for the same patient ID never collide in the same `Map`, while Phase 02 referral tests can inject `deps.referralInFlightMap`!).
   - Register handlers for `MESSAGE_TYPES.GET_REFERRAL_STATUS` and `MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL` using `respondWithPromise`.

### Non-Functional
- Completely stateless across MV3 Service Worker terminations; zero long-lived caching of `nb-chuyen-vien`, `phieu-in`, or `dsQuyenKyId=2202` in RAM.
- All dependencies (`fetchImpl`, `storage`, `settingsStorage`, `runtime`, `timeoutMs`, `nowMs`, `clockSkewMs`, `inFlightMap`) injectable for deterministic offline testing.

## How to Implement

### Step 1: Update `extension/src/background/cover-sheet-service.js`
Add optional `defaultPermissionMessage` to `requestHisApi` destructuring (`defaultPermissionMessage = "Tài khoản hiện tại không có quyền ký (QK003) Tờ bìa bệnh án."`) and use it at line 286 when `code === "SIGNING_PERMISSION_DENIED"` and `parsedJson.message` is empty. Zero behavior change for existing cover-sheet callers.

### Step 2: Create `extension/src/background/referral-service.js`
- Import `HIS_API_ORIGIN`, `HIS_WEB_ORIGIN`, `PHIEU_IN_QUERY`, `REFERRAL_SIGN_PERMISSION_ID` from `../shared/constants.js`.
- Import `loadDischargeSettings` from `../shared/discharge-settings.js`.
- Import `buildCreateReferralPayload`, `buildReferralTrinhKyPayload`, `extractPatientAddress`, `extractReferralSignStatus`, `resolveReferralSignerFromCatalog`, `selectReferralForm` from `../shared/referral-domain.js`.
- Import `requestHisApi`, `readValidatedSigner` from `./cover-sheet-service.js` and `fetchLatestSurgery` from `./his-api-service.js`.
- Note on circular import check: `his-api-service.js` imports `./referral-service.js` AND `referral-service.js` only calls `fetchLatestSurgery` inside an async function body (never at module top-level evaluation). Even better, pass `fetchLatestSurgeryImpl = fetchLatestSurgery` or move `fetchLatestSurgery` / keep `fetchLatestSurgery` import cleanly (ES modules resolve live function bindings cleanly at runtime, and testing both direct import and `createMessageHandler` verifies there is zero TDZ issue).
- Implement `getReferralStatus(nbDotDieuTriId, deps = {})` and `createAndSignReferral(nbDotDieuTriId, options = {}, deps = {})`.

### Step 3: Modify `extension/src/background/his-api-service.js`
- Import `getReferralStatus`, `createAndSignReferral` from `./referral-service.js`.
- Inside `createMessageHandler(deps = {})`:
  - Allocate `const referralInFlightMap = deps.referralInFlightMap ?? new Map();`.
  - Handle `MESSAGE_TYPES.GET_REFERRAL_STATUS`: call `getReferralStatus(message.nbDotDieuTriId, { ...deps, storage })`.
  - Handle `MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL`: call `createAndSignReferral(message.nbDotDieuTriId, { templateCase: message.templateCase, surgeryData: message.surgeryData, settings: message.settings }, { ...deps, storage, inFlightMap: referralInFlightMap })`.

## Files to Create / Modify
- **Modify:** `extension/src/background/cover-sheet-service.js` — Add optional `defaultPermissionMessage` parameter to `requestHisApi`.
- **Create:** `extension/src/background/referral-service.js` — Stateless MV3 referral status check and 1-click create-and-sign orchestration.
- **Modify:** `extension/src/background/his-api-service.js` — Wire `GET_REFERRAL_STATUS` and `CREATE_AND_SIGN_REFERRAL` in `createMessageHandler`.

## Dependencies
- Phase 01 modules (`constants.js`, `discharge-domain.js`, `referral-domain.js`).
- Existing `cover-sheet-service.js`, `his-api-service.js`, `discharge-settings.js`.

## Constraints
- Do not add any new permissions to `extension/manifest.json`.
- Never return raw Bearer tokens in responses.
- Never call `GET /nb-chuyen-vien/phieu-chuyen-vien/{id}` when `P054` is already signed (prevents orphaned print records).
- Never create a second `nb-chuyen-vien` slip if `GET /nb-chuyen-vien?nbDotDieuTriId={id}` already returns a record.
- Keep `GET_LATEST_SURGERY`, `GET_STAFF_DIRECTORY`, `GET_AUTH_STATUS`, `GET_COVER_SHEET_STATUS`, and `ASSIGN_COVER_SHEET_SIGNER` 100% backward compatible.

## Acceptance Criteria
- `getReferralStatus` fetches `noi-tru`, `nb-chuyen-vien`, and `phieu-in`, returning `patientAddress`, `hasExistingReferral`, `soPhieu`, `hospitalName`, and `P054` signing state.
- `createAndSignReferral` executes `KCV (2202)` validation first, blocks `BM090` / unauthorized doctors before any mutation, blocks duplicate `POST /nb-chuyen-vien` when a referral already exists, signs existing unsigned slips (`status: "signed_existing"`), short-circuits when already signed (`status: "already_signed"`), and executes the full create → print → sign → post-check chain (`status: "created_and_signed"`) when new.
- `MISSING_TARGET_HOSPITAL` and `MISSING_DIAGNOSIS` abort cleanly before `POST /nb-chuyen-vien`.
- Missing `thoiGianRaVien` falls back cleanly to injected `nowMs` (`+07:00`).
- Concurrent calls for the same `patientId` execute only 1 `POST /nb-chuyen-vien` and 1 `POST /trinh-ky`.
- `createMessageHandler` validates `isAuthorizedSender` and routes `GET_REFERRAL_STATUS` and `CREATE_AND_SIGN_REFERRAL`.

## Comprehensive File-Based Test
- **Test File:** `extension/test/referral-phase-02-background-service.test.mjs`
- **Command:** `node --test --import ./extension/test/setup.mjs extension/test/referral-phase-02-background-service.test.mjs`
- **Coverage:**
  1. `getReferralStatus`: reads `patientAddress` (`diaChi`), unsigned & signed states, existing referral `soPhieu`/`hospitalName`, and auth errors (`NO_TOKEN`, expired JWT clearing storage).
  2. `createAndSignReferral` happy path: validates `KCV 2202` (`VD01207`), creates `nb-chuyen-vien` with `"Ổn định"` & fallback UTC+7 timestamp when `thoiGianRaVien` is absent, fetches `phieu-chuyen-vien/{id}`, sends `trinh-ky` with `nguoiKyId: 4584`, verifies `P054` post-check `trangThai: 10`.
  3. Idempotency & duplicate prevention: existing unsigned referral skips `POST /nb-chuyen-vien` and signs existing `chuyenVienId`; existing signed referral executes zero `POST`s and skips `phieu-chuyen-vien/{id}` (`already_signed`).
  4. Guard & error resilience: `SIGNER_MISSING_KCV_PERMISSION` (doctor not in `2202`), `MISSING_TARGET_HOSPITAL` (`vienChuyenDenId: null`), `MISSING_DIAGNOSIS` (unsigned P114 XML), concurrent `inFlightMap` deduplication, HTTP `401` eviction, HIS `code !== 0`, `AbortController` `TIMEOUT`, and transient post-check failure (`verified: false`).
  5. `createMessageHandler` routing: tests `GET_REFERRAL_STATUS`, `CREATE_AND_SIGN_REFERRAL`, and `FORBIDDEN` sender rejection.
