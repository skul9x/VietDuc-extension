# Phase 02: Background `P025` Prescription Signing & Mode-Parameterized 4-Form Pipeline

**Target Plan:** `261203-1546-v53-muc-a-tab-and-four-form-discharge`  
**Phase File:** `phase-02-discharge-four-form-background-service.md`  
**Status:** ✅ Completed  

---

## Objective

Implement the MV3 Background Service Worker pipeline for `"Gán kí 4 tờ ra viện"` (`P036 → P060 → P1324 → P025`) by factoring `referral-service.js` onto a shared table-driven 4-form execution engine parameterized by `dischargeMode`, wiring the verified `P025` prescription print endpoint (`GET /api/his/v1/nb-dv-thuoc/don-thuoc`), and routing `MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS` in `his-api-service.js`.

---

## Scope

- Refactor `extension/src/background/referral-service.js` to execute both `CHUYEN_TUYEN` (`signReferralFourForms`) and `RA_VIEN` (`signDischargeFourForms`) through one unified, sequential, fail-fast pipeline (`executeSignFourFormsPipeline`).
- Add `P025` render URL builder (`buildPrintPrescriptionUrl`) and multi-prescription sequential signing loop (`dsQuyenKyId=3` Level-1 JWT signer only, zero `2202` KCV lookups).
- Ensure missing `P025` (as well as missing `P036`/`P060`/`P1324`) is skipped gracefully into `skippedMissingForms` during `RA_VIEN` signing without aborting or throwing an error, while `P054` retains its strict `REFERRAL_NOT_CREATED` stop in `CHUYEN_TUYEN` mode.
- Update `getReferralStatus` to return unified 5-form statuses (`P036`, `P060`, `P1324`, `P054`, `P025`) + `modeSummaries` in the existing parallel fetch.
- Wire `MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS` in `extension/src/background/his-api-service.js` sharing `referralInFlightMap`.
- **Out of scope:** UI components / HTML / CSS / Popup / Content scripts (Phase 03) and fixture/legacy test suite reconciliation (Phase 04).

---

## Requirements

### Functional

1. **Prescription Render URL Builder (`extension/src/background/referral-service.js`):**
   - Implement `buildPrintPrescriptionUrl(patientId, soPhieu, apiOrigin = HIS_API_ORIGIN)`:
     - Returns `` `${apiOrigin}/api/his/v1/nb-dv-thuoc/don-thuoc?nbDotDieuTriId=${encodeURIComponent(patientId)}&dsDonThuocId=${encodeURIComponent(soPhieu)}&maPhieuIn=P025&maViTri=00101` ``.
   - Extend `buildFormRenderUrl(spec, { patientId, soPhieu, chuyenVienId, apiOrigin })` to dispatch `PRESCRIPTION_FORM_CODE` (`"P025"`) → `buildPrintPrescriptionUrl(patientId, soPhieu, apiOrigin)`.

2. **Table-Driven Mode Signing Pipeline (`executeSignFourFormsPipeline`):**
   - Parameterize mode config via a lookup map (`MODE_PIPELINE_CONFIG`):
     - `DISCHARGE_MODES.RA_VIEN`:
       - `specs: DISCHARGE_FOUR_FORM_SPECS` (`P036`, `P060`, `P1324`, `P025`)
       - `includeChuyenVienContext: false` (during both initial `fetchFourFormContext` AND post-check `refreshFourFormStatus`; guarantees `0` `/nb-chuyen-vien` requests in `RA_VIEN` mode)
       - `requiresSettings: false` (skip `loadDischargeSettings` storage read in `RA_VIEN` mode)
       - `allSignedMessage: "Cả 4 tờ ra viện (P036, P060, P1324, P025) đã được gán ký."`
       - `alreadySignedAvailablePrefix: "Các tờ ra viện hiện có đã được gán ký trước đó."`
       - `noAvailableFormsMessage: "Chưa có tờ nào trong nhóm 4 tờ ra viện (P036, P060, P1324, P025) phát sinh trên HIS."`
       - `defaultSuccessFallback: "Đã gán kí 4 tờ ra viện thành công."`
     - `DISCHARGE_MODES.CHUYEN_TUYEN`:
       - `specs: REFERRAL_FOUR_FORM_SPECS` (`P036`, `P060`, `P1324`, `P054`)
       - `includeChuyenVienContext: true`
       - `requiresSettings: true`
       - Preserves 100% of existing `P054` messages (`"Cả 4 tờ chuyển tuyến (P036, P060, P1324, P054) đã được gán ký."`, `"Các tờ chuyển tuyến hiện có đã được gán ký trước đó."`, `REFERRAL_NOT_CREATED`).
   - **Pre-flight & Execution for `RA_VIEN` (`signDischargeFourForms`):**
     - Validate JWT signer (`readValidatedSigner`).
     - Fetch `noiTru` + `phieuIn` (`maManHinh=001&maViTri=00101`) concurrently via `fetchFourFormContext({ ..., includeChuyenVien: false })`.
     - Extract status with `mode: DISCHARGE_MODES.RA_VIEN`. If `allFourSigned === true`, return `ok: true, status: "already_signed"`.
     - Partition Group-1/JWT tasks across `DISCHARGE_FOUR_FORM_SPECS` (`P036`, all unsigned `P060`, `P1324`, all unsigned `P025`):
       - Missing forms (`!formState?.exists`, including `P025` when no prescription exists) are appended to `skippedMissingForms` without error.
       - Already-signed forms are appended to `alreadySignedForms`.
       - Multi-item forms (`P060` and `P025`) enqueue every entry in `formState.unsignedItems` using its `soPhieu` (`dsDonThuocId`).
     - If `group1Tasks.length > 0`, perform **exactly one** pre-flight `GET /api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=3` check matching `jwtSigner.nhanVienId` (`SIGNER_MISSING_LOGIN_PERMISSION` stops immediately if absent). Never call `dsQuyenKyId=2202` in `RA_VIEN` mode.
     - Execute queued tasks sequentially (`for (const task of group1Tasks)`):
       - For `P025`, call `GET /nb-dv-thuoc/don-thuoc?...&dsDonThuocId=${soPhieu}...` with `headers: { uri: patientDetailUrl }`, validate `baoCaoDaInId = extractPrintReportId(printRes.data, "array")` (`data[0].id`), and `POST /nv-lich-su-ky/trinh-ky` with `{ baoCaoDaInId, trinhKyVaiTroId: null, nguoiKyId: verifiedLoginSigner.id }`.
       - Fail-fast immediately on network/HIS/missing-ID errors, run best-effort post-check `refreshFourFormStatus`, and return `buildFailureResponse` with `failedForm`, `failedSoPhieu`, `completedForms`, and refreshed `status`.
     - Record `multiItem: Boolean(spec.multiItem)` in each `completedForms` entry and parameterize `areCompletedFormsVerified(refreshedStatus, completedForms)` by `entry.multiItem && entry.soPhieu` (replacing the hardcoded `SURGERY_CERT_FORM_CODE` check so `P025` multi-prescription verification checks `signedItems` per `soPhieu` identically to `P060`).
     - If `completedForms.length === 0 && alreadySignedForms.length === 0` (e.g., all 4 forms in `RA_VIEN` are missing on HIS), return `ok: true, status: "no_available_forms", verified: true` with `modeConfig.noAvailableFormsMessage` (avoiding misleading `"đã được gán ký trước đó"` messaging when `0` forms existed).
     - Else if `completedForms.length === 0` (at least 1 form was already signed and ≥ 1 form was missing such as `P1324` or `P025`), return `ok: true, status: "already_signed_available"` with clear message listing `skippedMissingForms` (`"Bỏ qua tờ chưa phát sinh: ..."`).
     - After ≥ 1 signature succeeds, run best-effort post-check `refreshFourFormStatus({ ..., mode: DISCHARGE_MODES.RA_VIEN, includeChuyenVien: false })` and return `ok: true`, `status: skippedMissingForms.length > 0 ? "signed_available" : "signed_all"`, `verified`, `data` (including `mode: DISCHARGE_MODES.RA_VIEN`, `forms`, `modeSummaries`, `completedForms`, `alreadySignedForms`, `skippedMissingForms`, `loggedInSigner`).

3. **Unified Status Check & Single-Flight Lock (`getReferralStatus`, `his-api-service.js`):**
   - `getReferralStatus(nbDotDieuTriId, deps)`: continues fetching `[noiTru, chuyenVien, phieuIn]` in parallel (`0` extra RTT), passes `mode: normalizeDischargeMode(deps.mode ?? DISCHARGE_MODES.CHUYEN_TUYEN)` to `extractFourFormStatuses`, and returns all 5 `forms` (`P036`, `P060`, `P1324`, `P054`, `P025`) + `modeSummaries` + `patientAddress`.
   - Export `signDischargeFourForms(nbDotDieuTriId, options, deps)` sharing the per-`(apiOrigin, patientId)` `inFlightMap` lock (`lockKey`) so rapid clicks across `RA_VIEN`/`CHUYEN_TUYEN` or Popup/Widget cannot race on HIS backend state.
   - In `extension/src/background/his-api-service.js`:
     - Import `signDischargeFourForms` from `./referral-service.js`.
     - Route `MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS` via `createMessageHandler` using `referralInFlightMap`.
     - Forward optional `mode: message.mode` into `getReferralStatus` deps if provided.

### Non-Functional
- **Stateless Service Worker:** Zero mutable workflow state persisted across invocations outside `chrome.storage.*`; `inFlightMap` is strictly cleaned up in `finally`.
- **Sequential Safety:** Never parallelize `trinh-ky` calls within a patient; preserve `1`-at-a-time sequential `GET render -> POST trinh-ky`.

---

## How to Implement

### Step 1: Generalize `extension/src/background/referral-service.js`
- Import `DISCHARGE_FOUR_FORM_SPECS`, `DISCHARGE_MODES`, `PRESCRIPTION_FORM_CODE` from `../shared/constants.js` and `normalizeDischargeMode` from `../shared/discharge-domain.js`.
- Implement `buildPrintPrescriptionUrl` and wire it in `buildFormRenderUrl`.
- Parameterize `fetchFourFormContext`, `refreshFourFormStatus` (respecting `includeChuyenVien`), `areCompletedFormsVerified` (`entry.multiItem && entry.soPhieu`), and message builders (`buildFourFormSuccessMessage` including `"no_available_forms"`) by `mode` + `modeConfig`.
- Refactor `executeSignReferralFourForms` into `executeSignFourFormsPipeline(patientId, options, deps)` reading `mode = normalizeDischargeMode(options.mode ?? DISCHARGE_MODES.CHUYEN_TUYEN)`, skipping `loadDischargeSettings` when `!modeConfig.requiresSettings`.
- Guard Group 2 (`P054`) strictly under `if (mode === DISCHARGE_MODES.CHUYEN_TUYEN)` so `RA_VIEN` completes directly after Group 1 (`P036`, `P060`, `P1324`, `P025`).
- Export `signDischargeFourForms` delegating to the shared lock wrapper with `{ ...options, mode: DISCHARGE_MODES.RA_VIEN }`, keeping `signReferralFourForms` defaulting to `DISCHARGE_MODES.CHUYEN_TUYEN`.

### Step 2: Wire `SIGN_DISCHARGE_FOUR_FORMS` in `extension/src/background/his-api-service.js`
- Add `signDischargeFourForms` import and `MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS` handler branch in `createMessageHandler`.

### Step 3: Write the Phase 02 Single Verification Test
- Create `extension/test/v53-phase-02-discharge-four-form-background-service.test.mjs` testing:
  1. Happy path `signDischargeFourForms` replay matching `ganki-donthuoc/` (`566701`: `P036` + `P060` + missing `P1324` skipped + `P025` `2889428` → `GET don-thuoc` → `baoCaoDaInId: 29960860` → `POST trinh-ky`), verifying `0` `dsQuyenKyId=2202` calls, `0` `/nb-chuyen-vien` calls, `status: "signed_available"`, `skippedMissingForms: ["P1324"]`, and `verified: true`.
  2. Full 4/4 `RA_VIEN` (`P036 + P060 + P1324 + P025` all present) → `status: "signed_all"` + `allFourSigned: true`, followed by idempotent repeat call returning `status: "already_signed"` with `0` write requests.
  3. Multi-prescription `P025` (2 items: 1 already signed, 1 unsigned verifying `areCompletedFormsVerified` checks `P025` `signedItems` per `soPhieu`; plus 2 unsigned failing on item #2) verifying fail-fast with `failedForm: "P025"`, `failedSoPhieu`, `partial: true`, and post-check synchronization.
  4. Missing `P025` (no prescription on chart) signing `P036`/`P060` without blocking, returning `skippedMissingForms` containing `"P025"` (`status: "signed_available"` and `"already_signed_available"` when earlier forms already signed), `allFourSigned: false`, plus all-4-missing chart returning `status: "no_available_forms"` (`0` writes).
  5. Pre-flight missing `dsQuyenKyId=3` stopping immediately with `SIGNER_MISSING_LOGIN_PERMISSION`, `getReferralStatus` returning both `P054` and `P025` + `modeSummaries`, `createMessageHandler` routing `SIGN_DISCHARGE_FOUR_FORMS`, and concurrent `referralInFlightMap` deduplication.

---

## Files to Create / Modify

- **Modify:** `extension/src/background/referral-service.js` — Add `P025` print URL, mode-parameterized pipeline `executeSignFourFormsPipeline`, `signDischargeFourForms`, and 5-form `getReferralStatus`.
- **Modify:** `extension/src/background/his-api-service.js` — Route `MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS` to `signDischargeFourForms` via `referralInFlightMap`.
- **Create (Test Only):** `extension/test/v53-phase-02-discharge-four-form-background-service.test.mjs` — Single comprehensive file-based test for Phase 02.

---

## Dependencies

- Phase 01 completed (`P025` constants, `DISCHARGE_FOUR_FORM_SPECS`, `extractFourFormStatuses` 5-form + `modeSummaries`, `MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS`).

---

## Constraints

- Never auto-create prescriptions or referrals on HIS.
- Never call `dsQuyenKyId=2202` or read Settings `hospitalDirectorCode` during `SIGN_DISCHARGE_FOUR_FORMS`.
- **Single-Test Rule:** Do **not** create or run more than one test file for Phase 02. Run **only** `node --test --import ./extension/test/setup.mjs extension/test/v53-phase-02-discharge-four-form-background-service.test.mjs` and stop for review.

---

## Acceptance Criteria

1. `signDischargeFourForms` signs `P036 → all unsigned P060 → P1324 → all unsigned P025` sequentially using `dsQuyenKyId=3` and JWT `nhanVienId`.
2. Missing `P025` or `P1324` never aborts or fails `signDischargeFourForms`; remaining forms sign cleanly and `skippedMissingForms` accurately reports skipped codes.
3. Errors on `P025` (or earlier forms) fail fast, post-check `phieu-in`, and return `failedForm`, `failedSoPhieu`, and `completedForms`.
4. `getReferralStatus` returns all 5 form statuses + `modeSummaries` in the existing parallel fetch without extra RTT.
5. `extension/test/v53-phase-02-discharge-four-form-background-service.test.mjs` passes 100%.
