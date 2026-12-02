# Phase 01: 4-Form Constants, Pure Domain Selectors & Shared UI View-Model

**Target Plan:** `261202-2323-four-form-referral-signing-and-ui-ux`  
**Phase File:** `phase-01-four-form-domain-and-view-model.md`  
**Status:** ✅ Completed  

---

## Objective

Establish the pure, table-driven domain foundation and shared UI view-model for the 4-form referral signing workflow (`P036`, `P060`, `P1324`, `P054`) inside `extension/src/shared/constants.js` and `extension/src/shared/referral-domain.js`, with zero browser or Chrome runtime dependencies.

---

## Scope

- Update `extension/src/shared/constants.js` with 4-form `phieu-in` query (`FOUR_FORM_PHIEU_IN_QUERY`), login permission ID (`LOGIN_SIGN_PERMISSION_ID = 3`), report identifiers for `P036`, `P060`, `P1324`, frozen table-driven `REFERRAL_FOUR_FORM_SPECS`, and `MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS`.
- Update `extension/src/shared/referral-domain.js` with pure selectors (`selectFourReferralForms`), Level-1 signed checks (`isFormEntrySigned`), 4-form status extraction (`extractFourFormStatuses`), logged-in permission catalog verification (`resolveLoggedInSignerFromPermissionCatalog`), render ID normalization (`extractPrintReportId`), and the shared UI view-model (`computeReferralFourFormsDisplay`).
- **Out of scope:** Background HTTP orchestration (`referral-service.js`, `his-api-service.js` — Phase 02), UI/DOM rendering updates (Phase 03), and legacy test alignment / E2E fixtures (Phase 04).

---

## Requirements

### Functional
1. **4-Form Constants & Table-Driven Descriptor (`extension/src/shared/constants.js`):**
   - Export `FOUR_FORM_PHIEU_IN_QUERY = "maManHinh=001&maViTri=00101"`.
   - Export `LOGIN_SIGN_PERMISSION_ID = 3`.
   - Export form constants matching `Ki-4-to/` captures:
     - `DISCHARGE_CERT_FORM_CODE = "P036"`, `DISCHARGE_CERT_REPORT_CODE = "EMR_BA070"`, `DISCHARGE_CERT_REPORT_ID = 128`
     - `SURGERY_CERT_FORM_CODE = "P060"`, `SURGERY_CERT_REPORT_CODE = "giay_chung_nhan_phau_thuat"`, `SURGERY_CERT_REPORT_ID = 130`
     - `APPOINTMENT_FORM_CODE = "P1324"`, `APPOINTMENT_REPORT_CODE = "EMR_BA125"`, `APPOINTMENT_REPORT_ID = 53`
     - (Existing `REFERRAL_FORM_CODE = "P054"`, `REFERRAL_REPORT_CODE = "EMR_BA072"`, `REFERRAL_REPORT_ID = 7`, `REFERRAL_SIGN_PERMISSION_ID = 2202` preserved.)
   - Export deeply frozen `REFERRAL_FOUR_FORM_SPECS` in strict execution order:
     1. `P036`: `{ key: "P036", formCode: "P036", reportCode: "EMR_BA070", reportId: 128, label: "Giấy ra viện", shortLabel: "P036", signerGroup: "jwt", permissionId: 3, multiItem: false, responseShape: "object", required: false }`
     2. `P060`: `{ key: "P060", formCode: "P060", reportCode: "giay_chung_nhan_phau_thuat", reportId: 130, label: "Giấy chứng nhận PT", shortLabel: "P060", signerGroup: "jwt", permissionId: 3, multiItem: true, responseShape: "array", required: false }`
     3. `P1324`: `{ key: "P1324", formCode: "P1324", reportCode: "EMR_BA125", reportId: 53, label: "Giấy hẹn khám", shortLabel: "P1324", signerGroup: "jwt", permissionId: 3, multiItem: false, responseShape: "object", required: false }`
     4. `P054`: `{ key: "P054", formCode: "P054", reportCode: "EMR_BA072", reportId: 7, label: "Giấy chuyển tuyến", shortLabel: "P054", signerGroup: "director_kcv", permissionId: 2202, multiItem: false, responseShape: "object", required: true }`
   - Add `SIGN_REFERRAL_FOUR_FORMS: "SIGN_REFERRAL_FOUR_FORMS"` to `MESSAGE_TYPES` while retaining `GET_REFERRAL_STATUS` and `CREATE_AND_SIGN_REFERRAL` during transition.

2. **Strict Form Selection & Decoy Exclusion (`selectFourReferralForms`):**
   - Given a `phieu-in` payload (`{ data: [...] }`), match each spec in `REFERRAL_FOUR_FORM_SPECS` strictly by `item.ma === spec.formCode || item.maPhieu === spec.formCode || item.maBaoCao === spec.reportCode || Number(item.baoCaoId) === spec.reportId`.
   - Explicitly exclude decoys including `P065` (`giay_chung_nhan_thu_thuat`, `baoCaoId: 131`), `P597` (`EMR_BA310`, `baoCaoId: 310`), and `P607` (`EMR_BA346`, `baoCaoId: 346`).
   - Preserve ALL `dsSoPhieu` entries per matched form (never collapsing multi-surgery `P060` entries into a single item).

3. **Level-1 Signed Evaluation (`isFormEntrySigned`):**
   - Return `true` when `Number(entry?.trangThai) >= 10` (with finite check for `null`/`undefined`/non-numeric), OR `entry?.lichSuKyId != null`, OR `(Array.isArray(entry?.dsChuKy) && entry.dsChuKy.length > 0)`.
   - Correctly treats `soCapKy: 2` forms (`P036`, `P060`) as signed once Level 1 (`chuKySo: 1`, `trinhKyVaiTroId: null`) is assigned, preventing accidental Level-2 double-signing.

4. **4-Form Status Aggregation (`extractFourFormStatuses`):**
   - Accept `{ phieuInPayload = null, referralList = null }` and return:
     - `forms`: object keyed by `P036`, `P060`, `P1324`, `P054`, each containing `{ key, formCode, label, shortLabel, exists, totalCount, signedCount, signed, unsignedItems, signedItems, trangThai, lichSuKyId, signerName, signerId }`.
     - **Single-item vs multi-item cardinality:**
       - For `spec.multiItem === true` (`P060`), evaluate ALL `dsSoPhieu` entries (`totalCount = entries.length`, `signedCount = signedItems.length`, `signed = totalCount > 0 && signedCount === totalCount`).
       - For `spec.multiItem === false` (`P036`, `P1324`, `P054`), resolve only the single active entry (matching `String(entry.soPhieu) === String(chuyenVienId)` for `P054` when available, otherwise newest by `thoiGianThucHien` descending) so historical or superseded `dsSoPhieu` entries never cause a single-item form to report `1/2`.
     - **Consistent `P054` existence & `nb-chuyen-vien` correlation:** Keep `forms.P054.exists` and top-level `hasExistingReferral` 100% consistent (never allowing `forms.P054.exists === true` while `hasExistingReferral === false` or `chuyenVienId === null`):
       - When `referralList != null` (`GET /nb-chuyen-vien` array or `{ data: [...] }`): match `existing` by `String(rec.id) === targetSoPhieu || rec.soPhieu === targetSoPhieu`, falling back to `selectLatestReferralRecord(records)`. If `existing?.id != null`, set `chuyenVienId = existing.id`, `hasExistingReferral = true`, and `forms.P054.exists = true` (even if `phieu-in` omits `dsSoPhieu` on `P054` before print). If `referralList` is explicitly empty (`records.length === 0`) and `P054` is not already signed, set `hasExistingReferral = false`, `chuyenVienId = null`, and `forms.P054.exists = false`.
       - When `referralList == null` (omitted, e.g., standalone `Ki-4-to` `phieu-in?maManHinh=001&maViTri=00101` where `P054.dsSoPhieu[0].soPhieu` holds numeric `chuyenVienId` `"47780"` and `ten1` holds `"Bệnh viện Đa khoa Vĩnh Phúc"`): fall back to `chuyenVienId = parsePositiveInteger(latestP054Entry?.soPhieu)`, `soPhieu = normalizeOptionalText(latestP054Entry?.soPhieu)`, `hospitalName = normalizeOptionalText(latestP054Entry?.ten1)`, `hasExistingReferral = Boolean(chuyenVienId != null || p054Signed)`, and `forms.P054.exists = hasExistingReferral`.
     - `signedFormsCount`: count of forms (`0..4`) with `exists === true && signed === true`.
     - `existingFormsCount`: count of forms (`0..4`) with `exists === true`.
     - `allFourSigned`: strictly `true` ONLY when ALL 4/4 forms (`P036`, `P060`, `P1324`, `P054`) have `exists === true && signed === true`.
     - Keep legacy top-level `P054` fields (`hasExistingReferral`, `chuyenVienId`, `soPhieu`, `hospitalName`, `signed`, `trangThai`, `lichSuKyId`, `signerName`, `signerId`) compatible for consumers reading `P054` details.

5. **Permission & Render ID Helpers:**
   - `resolveLoggedInSignerFromPermissionCatalog(catalogPayload, jwtSigner)`: verifies `jwtSigner?.nhanVienId` (positive integer) matches an entry (`Number(row.id) === Number(jwtSigner.nhanVienId)`) in `dsQuyenKyId=3` payload; returns `{ ok: true, signer: { id, ma, ten, display } }` or `{ ok: false, code: "SIGNER_MISSING_LOGIN_PERMISSION", message }`.
   - `extractPrintReportId(renderData, responseShape)`:
     - When `responseShape === "array"`: reads `renderData[0]?.id` and validates positive safe integer.
     - When `responseShape === "object"`: reads `renderData?.id` and validates positive safe integer.
     - Returns `null` when missing or invalid.

6. **Shared UI View-Model (`computeReferralFourFormsDisplay`):**
   - Pure function consumed identically by both Floating Widget and Popup:
   - Inputs: `{ checked, busy, allFourSigned, forms, failedForm, statusType, hasExistingReferral }`.
   - Outputs: `{ allFourSigned, headerBadgeText, headerBadgeTone, subBadges: { P036, P060, P1324, P054 }, buttonText, buttonDisabledReason }`.
   - Rules:
     - `allFourSigned` is `true` strictly when all 4/4 forms exist and are signed.
     - Header badge: `"Chưa kiểm tra"` (`badge-muted`) when `!checked`; `"Đủ 4/4"` (`badge-ok`) when `allFourSigned`; `"Lỗi ở <failedForm>"` (`badge-error`) when `failedForm` is set; `"Thiếu P054"` (`badge-warn`) when `checked && forms?.P054 && !forms.P054.exists`; otherwise `"${signedFormsCount}/4 đã ký"` (`badge-warn`).
     - Sub-badges (`{ text, tone }`):
       - Before check (`!checked`): `"<CODE>: Chưa kiểm tra"` (`badge-muted`).
       - If `failedForm === code`: `"<CODE>: Lỗi"` (`badge-error`).
       - If `!form.exists`: for `P054` → `"P054: Chưa tạo"` (`badge-warn`); for `P036`/`P060`/`P1324` → `"<CODE>: Không có"` (`badge-muted`).
       - Multi-item (`P060` with `totalCount > 1`): if `signedCount === totalCount` → `"P060: ${signedCount}/${totalCount} đã ký"` (`badge-ok`), else `"P060: ${signedCount}/${totalCount} đã ký"` (`badge-warn`).
       - Single-item (`totalCount === 1` or `signed`): `"<CODE>: Đã ký"` (`badge-ok`) if `form.signed`, else `"<CODE>: Chưa ký"` (`badge-warn`).
     - Button text: `"Đang gán kí 4 tờ..."` when `busy`; `"Đã gán ký"` when `allFourSigned`; otherwise `"Gán kí 4 tờ chuyển tuyến"`.

### Non-Functional
- **Pure ES Module:** Zero `window`, `document`, `chrome.*`, or `fetch` dependencies in `constants.js` or `referral-domain.js`.
- **Immutability & Defensive Cloning:** `REFERRAL_FOUR_FORM_SPECS` and nested items must be `Object.freeze()`d; cloned outputs must never mutate input fixtures.
- **No Duplicated Logic:** Reuse `isPlainObject`, `cloneJsonSafe`, `parsePositiveInteger`, `extractReferralSignStatus`, and `resolveReferralSignerFromCatalog` cleanly inside `referral-domain.js`.

---

## How to Implement

### Step 1: Extend `extension/src/shared/constants.js`
- Add `FOUR_FORM_PHIEU_IN_QUERY`, `LOGIN_SIGN_PERMISSION_ID`, `P036`/`P060`/`P1324` constants, frozen `REFERRAL_FOUR_FORM_SPECS`, and `MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS`.

### Step 2: Extend `extension/src/shared/referral-domain.js`
- Implement `selectFourReferralForms`, `isFormEntrySigned`, `extractFourFormStatuses`, `resolveLoggedInSignerFromPermissionCatalog`, `extractPrintReportId`, and `computeReferralFourFormsDisplay` cleanly using table-driven iteration over `REFERRAL_FOUR_FORM_SPECS`.
- Keep existing exported helpers (`extractPatientAddress`, `resolveReferralSignerFromCatalog`, `buildReferralTrinhKyPayload`, `selectReferralForm`, `extractReferralSignStatus`, etc.) intact for backward compatibility until Phase 04 test alignment.

### Step 3: Write the Phase 01 Single Verification Test
- Create `extension/test/v51-phase-01-four-form-domain.test.mjs` covering every rule above.

---

## Files to Create / Modify

- **Modify:** `extension/src/shared/constants.js` — Add 4-form constants, `REFERRAL_FOUR_FORM_SPECS`, `FOUR_FORM_PHIEU_IN_QUERY`, `LOGIN_SIGN_PERMISSION_ID`, and `SIGN_REFERRAL_FOUR_FORMS`.
- **Modify:** `extension/src/shared/referral-domain.js` — Add pure 4-form selectors, signed status evaluator, `dsQuyenKyId=3` resolver, print ID normalizer, and shared `computeReferralFourFormsDisplay` view-model.
- **Create (Test Only):** `extension/test/v51-phase-01-four-form-domain.test.mjs` — Single comprehensive file-based test for Phase 01.

---

## Dependencies

- Existing v5.0 `extension/src/shared/constants.js`, `extension/src/shared/cover-sheet-domain.js` (`isPlainObject`, `cloneJsonSafe`), and `extension/src/shared/discharge-domain.js` (`formatDoctorDisplay`).

---

## Constraints

- Zero DOM (`document`, `window`) or Chrome (`chrome.*`) references in `constants.js` and `referral-domain.js`.
- `allFourSigned` MUST NEVER be `true` when any of `P036`, `P060`, `P1324`, `P054` is missing or partially signed (`1/2`).
- Strictly exclude decoys (`P065` / `131`, `P597` / `310`, `P607` / `346`).
- **Single-Test Rule:** Do **not** create or run more than one test file for Phase 01. After completing implementation, run **only** `extension/test/v51-phase-01-four-form-domain.test.mjs` and stop for user review.

---

## Acceptance Criteria

1. `REFERRAL_FOUR_FORM_SPECS` is frozen in strict order `P036` → `P060` → `P1324` → `P054` with accurate `permissionId` (`3` vs `2202`) and `responseShape` (`object` vs `array`).
2. `selectFourReferralForms` ignores `P065`/`P597`/`P607` and retains all `dsSoPhieu` items for multi-surgery `P060`.
3. `extractFourFormStatuses` accurately distinguishes 4/4 signed (including `soCapKy: 2` Level-1 signed forms), partial `P060` (`1/2`), empty `dsSoPhieu` on `P036`/`P060`/`P1324`, and uncreated `P054`.
4. `resolveLoggedInSignerFromPermissionCatalog` and `extractPrintReportId` validate integer IDs and both `"object"` and `"array"` print responses cleanly.
5. `computeReferralFourFormsDisplay` returns exact badge labels/tones (`"Không có"`, `"Chưa tạo"`, `"1/2 đã ký"`, `"Lỗi"`, `"Đã gán ký"`) and keeps the action button unlocked unless all 4/4 forms are signed.

---

## Comprehensive File-Based Test

- **Test File:** `extension/test/v51-phase-01-four-form-domain.test.mjs`
- **Execution Command (run ONLY this test after completing Phase 01, then stop for user review):**  
  `node --test --import ./extension/test/setup.mjs ./extension/test/v51-phase-01-four-form-domain.test.mjs`
- **Required Test Cases Covered Inside This Single File:**
  1. `REFERRAL_FOUR_FORM_SPECS` ordering, immutability, `FOUR_FORM_PHIEU_IN_QUERY`, `LOGIN_SIGN_PERMISSION_ID`, and `MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS`.
  2. `selectFourReferralForms` matching `P036`/`P060`/`P1324`/`P054`, rejecting decoy forms (`P065`, `P597`, `P607`), and preserving multiple `P060` surgery entries.
  3. `extractFourFormStatuses` matrix: all 4 unsigned, all 4 Level-1 signed (including `soCapKy: 2` `P036`/`P060`), multi-surgery `P060` (`1/2` vs `2/2`), missing `P036`/`P060`/`P1324` (`dsSoPhieu: []`), and missing `P054` (`referralList: []`).
  4. `resolveLoggedInSignerFromPermissionCatalog` (valid `nhanVienId` vs unauthorized user) and `extractPrintReportId` (`object`, `array`, empty/invalid inputs).
  5. `computeReferralFourFormsDisplay` full state matrix verifying `"Không có"`, `"Chưa tạo"`, `"1/2 đã ký"`, `"Lỗi"` (`badge-error`), `"Gán kí 4 tờ chuyển tuyến"`, and strict `4/4` `"Đã gán ký"` lock behavior.

---
Next Phase: [Phase 02: Sequential Fail-Fast 4-Form Background Signing Service](./phase-02-four-form-background-signing-service.md)
