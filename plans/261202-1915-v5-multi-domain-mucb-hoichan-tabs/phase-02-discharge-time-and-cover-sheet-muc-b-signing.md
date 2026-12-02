# Phase 02: Discharge Time (`11:00:00` Today) & Combined Cover Sheet (`P478`) + Mục B (`P116`) Signing

**Target Plan:** `261202-1915-v5-multi-domain-mucb-hoichan-tabs`  
**Phase File:** `phase-02-discharge-time-and-cover-sheet-muc-b-signing.md`  
**Status:** Completed

---

## Objective

Extend the Discharge module to autofill `"Thời gian ra viện:"` as `11:00:00` of the current calendar day in `Asia/Bangkok` (`+07:00`) via a dedicated Ant Design v4 `DatePicker` writer, wire split `departmentHead*` ("Tên trưởng khoa\*") and `hospitalDirector*` ("Thủ trưởng đơn vị\*") values across Discharge and Referral (`KCV 2202`) signing, and implement the Mục B (`P116` / `EMR_BA002.2` / `baoCaoId: 493`) pure domain builders and combined sequential Cover Sheet (`P478`) + Mục B (`P116`) signing orchestration in `cover-sheet-service.js`.

---

## Scope

- Update `extension/src/shared/discharge-domain.js` with `buildTodayDischargeDateTimeText(nowMs)`, the 14th `DISCHARGE_FIELD_SPECS` item (`thoiGianRaVien`, label `"Thời gian ra viện:"`), and split `truongKhoa` / `thuTruongDonVi` display resolution.
- Update `extension/src/shared/referral-domain.js` so `resolveReferralSignerFromCatalog` reads `hospitalDirectorCode || departmentHeadCode || doctorCode`.
- Update `extension/src/content/discharge-modal-locator.js` and `extension/src/content/discharge-autofill-engine.js` to locate, inspect occupancy, and reliably write AntD v4 `DatePicker` controls (`DD/MM/YYYY 11:00:00`) without triggering accidental modal dismissal.
- Update `extension/src/shared/cover-sheet-domain.js` with origin-aware `buildCoverSheetEditorUrl(patientId, formMeta, webOrigin)` plus pure Mục B (`P116` / `493`) helpers derived verbatim from `gan-ki-muc-B/` logs (`selectMucBForm`, `extractMucBSignStatus`, `buildMucBEditorUrl`, `buildMucBPutPayload`, `flattenMucBDuLieu`, `buildMucBTrinhKyPayload`).
- Update `extension/src/background/cover-sheet-service.js` and `extension/src/background/his-api-service.js` (plus `referral-service.js` origin forwarding) to make `requestHisApi`/`readValidatedSigner`/`buildEditorGetUrl` origin-aware (`apiOrigin`/`webOrigin`) and upgrade `getCoverSheetStatus` + `assignCoverSheetSigner` to handle both `P478` and `P116` (`200` + `201` `phieu-in` fallback) with strict per-form idempotency and structured partial-result reporting.
- **Out of scope:** Consultation (`Hội chẩn`) domain/service (Phase 03), Consultation DOM autofill (Phase 04), and 2-Tab Widget/Popup UI changes (Phase 05).

---

## Requirements

### Functional
1. **Discharge Time (`Thời gian ra viện:` = `11:00:00` Today):**
   - `buildTodayDischargeDateTimeText(nowMs = Date.now())` formats `nowMs` in `Asia/Bangkok` (`+07:00`) using `Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" })` + `" 11:00:00"` → e.g. `"02/12/2026 11:00:00"`.
   - `DISCHARGE_FIELD_SPECS` includes `{ index: 14, key: "thoiGianRaVien", label: "Thời gian ra viện:", controlType: "dateTime", section: null, isBold: false }`. Total specs = 14 (preserving `controlType` property used across all specs, locators, and writers).
   - `buildDischargePayload(surgeryData, { dischargeMode, settings, nowMs })` populates `thoiGianRaVien` for **both** `"ra_vien"` and `"chuyen_tuyen"` modes; `autofillDischargeModal(options)` forwards `options.nowMs` into `buildDischargePayload`.
2. **Split Doctor Settings Consumption:**
   - `resolveDoctorConfig(settings)` in `discharge-domain.js` returns:
     - `departmentHead: { code, name, display }` resolved from `settings.departmentHeadCode` / `departmentHeadName` (fallback `settings.doctorCode`/`Name` then `DEFAULT_DOCTOR`).
     - `hospitalDirector: { code, name, display }` resolved from `settings.hospitalDirectorCode` / `hospitalDirectorName` (fallback `settings.doctorCode`/`Name` then `DEFAULT_DOCTOR`).
     - Keep legacy top-level properties (`code: departmentHead.code`, `name: departmentHead.name`, `display: departmentHead.display`) ONLY if legacy unit tests inspect `resolveDoctorConfig()` directly, while `truongKhoa` receives `departmentHead.display` and `thuTruongDonVi` receives `hospitalDirector.display`.
   - `resolveReferralSignerFromCatalog(catalogPayload, settings)` in `referral-domain.js` matches `hospitalDirectorCode || departmentHeadCode || doctorCode || DEFAULT_DISCHARGE_SETTINGS.hospitalDirectorCode`.
3. **AntD v4 DatePicker Locator & Writer (`discharge-modal-locator.js`, `discharge-autofill-engine.js`):**
   - **Locator:** Add `"dateTime"` support to `findMatchingControls` (`.ant-picker-input > input, .ant-picker input, input`), `isControlElement`, `isInsideControlOrIgnored` (ignore `.ant-picker` and `.ant-picker-dropdown`), `resolveControlFromLabel` sibling boundary check (`".ant-select, .ant-picker, textarea, [contenteditable='true']"`), and `readControlOccupancy` (treating non-empty `.value.trim()` as occupied so it participates in Conflict Modal *Chỉ điền ô trống* vs *Ghi đè tất cả*).
   - **Writer (`writeDateTimePickerField`):**
     1. Ensure section expanded if needed (`ensureSectionExpanded`), scroll control into view, focus and mousedown/click the `<input>` so AntD (`rc-picker`) opens its floating `.ant-picker-dropdown` portal on `document.body`.
     2. Set `.value` via native `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set` (bypassing React's input value tracker cleanly).
     3. Dispatch bubbling `InputEvent("input")` / `Event("input", { bubbles: true })` and `Event("change", { bubbles: true })`.
     4. Dispatch full `Enter` keyboard sequence (`keydown`, `keypress`, `keyup`, `key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true`) on the input.
     5. Inspect visible `.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)` inside `doc.body`; if an enabled `.ant-picker-ok > button:not([disabled])` exists, click it and yield poll ticks.
     6. Call `blurElement(control, win)` so `rc-picker` validates and commits the parsed date/time if not already committed on `Enter` / `OK` — **MUST NEVER** dispatch bubbling `Escape` to close the picker or modal.
     7. Verify `input.value.trim()` reflects target date/time; return `{ key: field.key, label: field.label, status: "filled", value: field.value, verification: "verified" | "unverified_dom_value" }`.
4. **Mục B (`P116` / `EMR_BA002.2` / `baoCaoId: 493`) Domain Helpers (`cover-sheet-domain.js`):**
   - Verified against `gan-ki-muc-B/` HTTP captures:
   - Also update `buildCoverSheetEditorUrl(patientId, formMeta = null, webOrigin = HIS_WEB_ORIGIN)` so P478 editor URLs and `uri` headers use the active `webOrigin` (`10.212.1.100:2320` or `https://his.vdug.org`).
   - `selectMucBForm(phieuInPayload)`: searches `phieuInPayload.data` strictly matching `ma === "P116" || maPhieu === "P116" || maBaoCao === "EMR_BA002.2" || Number(baoCaoId) === 493`, **explicitly rejecting** decoy `P126` (`EMR_BA005.2`, `baoCaoId: 349`). Extracts latest `dsSoPhieu` entry cleanly returning `{ baoCaoId, maBaoCao, maPhieu, soPhieu, soCapKy, trangThai, lichSuKyId, dsChuKy, quyenKyTiepTheoId }`.
   - `extractMucBSignStatus(formMeta, editorRecord = null)`: computes `signed` (`true` when `lichSuKyId != null || Number(trangThai) >= 10 || dsChuKy.length > 0 || editorRecord?.lichSuKy != null`).
   - `buildMucBEditorUrl(patientId, formMeta = null, webOrigin = HIS_WEB_ORIGIN)`:
     `${resolvedWebOrigin}/editor/bao-cao/EMR_BA002.2/${patientId}?baoCaoId=493&maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P116&nbDotDieuTriId=${patientId}&khongIn=false` (strictly `webOrigin`, never `apiOrigin`).
   - `buildMucBPutPayload(editorRecord, patientId)`: deep-clones `editorRecord`, **`delete payload.id;`**, and sets:
     `baoCaoId: "493"`, `nbDotDieuTriId: String(patientId)`, `duLieu1: { thanhTien: null }`, `maManHinh: "006"`, `maViTri: "00601"`, `chiDinhTuLoaiDichVu: "201"`, `kySo: "true"`, `maPhieuKy: "P116"`, `khongIn: "false"`.
   - `flattenMucBDuLieu(savedMucBData)`:
     - Builds the `duLieu` map expected by `POST /api/his/v1/nv-lich-su-ky/trinh-ky`, verified verbatim against `gan-ki-muc-B/20261202_184101_POST_api_his_v1_nv-lich-su-ky_trinh-ky.txt`:
     - **Preserves** all top-level fields INCLUDING the 7 original nested plain objects (`cdhaTdcn`, `congThucMau`, `giaiPhauBenh`, `sanKhoa`, `sinhHoaMau`, `viSinh`, `xetNghiemKhac`), keeps arrays (`dsCdChinhId`, `dsPhauThuat`, etc.) intact, sets `duLieu1: { thanhTien: null }`, **AND appends** `${parentKey}_${childKey}` 1-level flattened keys for every plain nested object (74 keys in capture: `cdhaTdcn_*`, `congThucMau_*`, `giaiPhauBenh_*`, `sanKhoa_*`, `sinhHoaMau_*`, `viSinh_*`, `xetNghiemKhac_*`)—matching `flattenCoverSheetDuLieu` without dropping original container objects and without injecting `cdTuVong` when absent from Mục B!
   - `buildMucBTrinhKyPayload({ duLieu, patientId, nguoiKyId })`:
     `{ baoCaoId: 493, soPhieu: String(patientId), nbDotDieuTriId: String(patientId), khoaChiDinhId: null, khoaThucHienId: null, duLieu, chuKySo: 1, viTri: 1, nguoiKyId: Number(nguoiKyId) }`.
5. **Combined Sequential Signing Orchestration (`cover-sheet-service.js` + `referral-service.js`):**
   - `readValidatedSigner(storage, options)` accepts optional `apiOrigin = HIS_API_ORIGIN` and uses `readBearerToken(storage, apiOrigin)`.
   - `requestHisApi(url, options)` accepts optional `{ apiOrigin = HIS_API_ORIGIN, webOrigin = HIS_WEB_ORIGIN }`, clears expired `401` tokens ONLY for `apiOrigin`, and checks permissions cleanly.
   - `buildEditorGetUrl(patientId, formMeta = null, apiOrigin = HIS_API_ORIGIN)` and `buildMucBEditorGetUrl(patientId, formMeta = null, apiOrigin = HIS_API_ORIGIN)` build `${apiOrigin}/api/his/v1/...` endpoints cleanly.
   - **Mục B `phieu-in` Discovery (`chiDinhTuLoaiDichVu=200` + `201` fallback):** `getCoverSheetStatus` and `assignCoverSheetSigner` first call `phieu-in/{id}?${PHIEU_IN_QUERY}`; if `selectMucBForm` returns `null`, perform a single fallback `GET phieu-in/{id}?${MUC_B_PHIEU_IN_QUERY}` (`chiDinhTuLoaiDichVu=201`, matching `gan-ki-muc-B/`) so `P116` is reliably found without breaking existing `P478` (`200`) mocks/tests.
   - Forward `{ apiOrigin, webOrigin }` cleanly in `referral-service.js` (`getReferralStatus`, `createAndSignReferral`) so referral signing works identically on `https://his.vdug.org`.
   - `getCoverSheetStatus(nbDotDieuTriId, deps)`:
     - Returns all existing `P478` top-level fields (`signed`, `trangThai`, `lichSuKyId`, `signerName`, `signerId`, etc., with `editorUrl` bound to `webOrigin`) PLUS `mucB: { exists, signed, trangThai, lichSuKyId, signerName, signerId, quyenKyTiepTheoId, editorUrl }` and `allSigned: Boolean(p478Status.signed && (!mucBStatus.exists || mucBStatus.signed))`.
   - `assignCoverSheetSigner(nbDotDieuTriId, deps)`:
     - Executes **Phase A (`P478` Cover Sheet)** using Layer 1 (`phieu-in`) + Layer 2 (`GET nb-benh-an-to-bia/{id}`) idempotency, skipping `PUT` + `POST trinh-ky` if `P478` is already signed. If `P478` signing fails with a blocking error (`UNAUTHORIZED`, `SIGNING_PERMISSION_DENIED`, `API_ERROR`), abort before Mục B and return failure cleanly.
     - Executes **Phase B (`P116` Mục B)** unless `deps.includeMucB === false` OR neither `200` nor `201` `phieu-in` lists `P116` (`mucBOutcome = { exists: false, status: "missing_form", signed: false }`; when `P478` was `already_signed` and `P116` is missing, top-level status remains `"already_signed"`):
       1. Layer 1 (`selectMucBForm(phieuInJson)`) + Layer 2 (`GET ${apiOrigin}/api/his/v1/nb-benh-an-muc-b/${patientId}?...` with `uri: mucBEditorUrl`, checking `lichSuKy != null`): if already signed → `{ exists: true, status: "already_signed", signed: true }` (zero writes for Mục B).
       2. `PUT ${apiOrigin}/api/his/v1/nb-benh-an-muc-b/${patientId}` (`buildMucBPutPayload(editorRecord, patientId)` with `uri: mucBEditorUrl`).
       3. `POST ${apiOrigin}/api/his/v1/nv-lich-su-ky/trinh-ky` (`buildMucBTrinhKyPayload({ duLieu: flattenMucBDuLieu(mucBRecordForSign), patientId, nguoiKyId: signer.nhanVienId })`, header `uri: mucBEditorUrl`). Note: HTTP 200 empty body on Mục B `trinh-ky` MUST be accepted cleanly via text-before-JSON check.
       4. Re-check `GET phieu-in/{patientId}` to confirm both `P478` and `P116` status.
     - **Structured Return Contract:**
       - Preserves top-level `{ ok, status, message, data }` where `data` retains `P478` fields AND adds `{ coverSheet: coverSheetResult, mucB: mucBResult }`.
       - If `P478` succeeded (or was already signed) and `P116` failed: return `{ ok: false, partial: true, code: mucBError.code, message: "Tờ bìa BA (P478): đã xử lý. Mục B (P116): ...", data: { ..., coverSheet: coverSheetResult, mucB: mucBError } }` so retrying immediately skips `P478` and completes `P116` idempotently!

### Non-Functional
- **Idempotency & Safe Retries:** Calling `assignCoverSheetSigner` twice on the same patient performs zero duplicate `PUT` or `trinh-ky` calls for any already-signed document.
- **Timezone Correctness:** `"Thời gian ra viện:"` MUST always compute today's date in `Asia/Bangkok` (`+07:00`), never the host OS's local timezone or UTC midnight skew.
- **Modal Stability:** AntD `DatePicker` automation MUST never propagate an `Escape` event to `.ant-modal-wrap`.

---

## How to Implement

### Step 1: Enhance `extension/src/shared/discharge-domain.js` and `extension/src/shared/referral-domain.js`
- Add `buildTodayDischargeDateTimeText(nowMs)` using `Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" })` formatted as `${day}/${month}/${year} 11:00:00`.
- Insert `thoiGianRaVien` into `DISCHARGE_FIELD_SPECS` (matching `"Thời gian ra viện:"`, `controlType: "dateTime"`) and populate it inside `buildDischargePayload` unconditionally across `ra_vien` and `chuyen_tuyen`.
- Update `resolveDoctorConfig` to produce distinct `departmentHead` & `hospitalDirector` objects and assign them to `truongKhoa` & `thuTruongDonVi` respectively.
- Update `resolveReferralSignerFromCatalog` in `referral-domain.js` to read `settings?.hospitalDirectorCode || settings?.departmentHeadCode || settings?.doctorCode`.

### Step 2: Update `discharge-modal-locator.js` and `discharge-autofill-engine.js`
- In `discharge-modal-locator.js`: recognize `controlType === "dateTime"` fields inside `locateFieldControl` (`findMatchingControls`, `isControlElement`, `resolveControlFromLabel` with `.ant-picker`) and read input `.value` inside `readControlOccupancy`.
- In `discharge-autofill-engine.js`: add `writeDateTimePickerField` using native `HTMLInputElement.prototype.value` setter, bubbling `input`/`change` + `Enter` (`keydown`/`keypress`/`keyup`), `.ant-picker-dropdown:not(.ant-picker-dropdown-hidden) .ant-picker-ok > button` click, and `blurElement` fallback; wire `case "dateTime":` and forward `nowMs` inside `autofillDischargeModal`.

### Step 3: Add Origin-Aware Editor URLs & Mục B (`P116`) Helpers to `extension/src/shared/cover-sheet-domain.js`
- Update `buildCoverSheetEditorUrl(patientId, formMeta, webOrigin)` and export `selectMucBForm`, `extractMucBSignStatus`, `buildMucBEditorUrl`, `buildMucBPutPayload`, `flattenMucBDuLieu`, and `buildMucBTrinhKyPayload`.
- Re-use internal cloning/1-level flattening helpers cleanly between Cover Sheet (`P478`) and Mục B (`P116`), preserving nested container objects + appending `${parentKey}_${childKey}` flattened keys to match `gan-ki-muc-B/`.

### Step 4: Upgrade `extension/src/background/cover-sheet-service.js` & `extension/src/background/referral-service.js`
- Thread `{ apiOrigin, webOrigin }` through `readValidatedSigner` and `requestHisApi` (and `his-api-service.js` message dispatchers).
- Update `getCoverSheetStatus` and `assignCoverSheetSigner` to sign `P478` and `P116` sequentially with per-form Layer 1+2 checks, per-origin `uri` header, and partial-outcome tolerance.
- Thread `{ apiOrigin, webOrigin }` into `referral-service.js` endpoints (`noi-tru`, `nb-chuyen-vien`, `phieu-in`, `dsQuyenKyId=2202`, `tong-ket-ra-vien`, `trinh-ky`).

---

## Files to Create / Modify

- **Modify:** `extension/src/shared/discharge-domain.js` — Add `buildTodayDischargeDateTimeText`, 14th field spec `thoiGianRaVien`, and split `departmentHead` / `hospitalDirector` resolution.
- **Modify:** `extension/src/shared/referral-domain.js` — Update `resolveReferralSignerFromCatalog` to prioritize `hospitalDirectorCode` with fallback to legacy `doctorCode`.
- **Modify:** `extension/src/content/discharge-modal-locator.js` — Add `dateTime` control locator and occupancy reader for `"Thời gian ra viện:"`.
- **Modify:** `extension/src/content/discharge-autofill-engine.js` — Implement `writeDateTimePickerField` for AntD v4 DatePicker.
- **Modify:** `extension/src/shared/cover-sheet-domain.js` — Add `P116` (`EMR_BA002.2`, `493`) Mục B form selection, PUT payload builder, 1-level `duLieu` flattener, and `trinh-ky` builder.
- **Modify:** `extension/src/background/cover-sheet-service.js` — Origin-aware `requestHisApi`/`readValidatedSigner`, combined `P478 + P116` status check and idempotent sequential signing.
- **Modify:** `extension/src/background/referral-service.js` — Origin-aware URL construction (`apiOrigin`, `webOrigin`) across `getReferralStatus` and `createAndSignReferral`.
- **Modify:** `extension/src/background/his-api-service.js` — Forward `{ apiOrigin, webOrigin }` from `resolveRequestOrigins(message, sender)` into cover sheet and referral service calls.
- **Create (Test Only):** `extension/test/v5-phase-02-discharge-time-and-muc-b-signing.test.mjs` — Phase 02 test suite.

---

## Dependencies

- Phase 01 (`HIS_ORIGIN_PAIRS`, `readBearerToken`, `clearBearerToken`, `resolveRequestOrigins`, `sanitizeDischargeSettings`, Mục B constants).

---

## Constraints

- NEVER dispatch bubbling `Escape` while automating AntD `DatePicker`.
- NEVER match `P126` (`EMR_BA005.2`, `baoCaoId: 349`) when looking up Mục B (`P116`).
- Handle HTTP 200 empty response bodies on `POST /api/his/v1/nv-lich-su-ky/trinh-ky` cleanly for both `P478` and `P116`.
- Do not modify existing discharge/referral test contracts unintentionally without tracking them in Phase 06.

---

## Acceptance Criteria

1. `buildDischargePayload` returns 14 fields including `thoiGianRaVien === "DD/MM/YYYY 11:00:00"` (GMT+7 date at boundary timestamps such as `2026-12-02T17:30:00.000Z` → `"03/12/2026 11:00:00"`) for both `ra_vien` and `chuyen_tuyen`.
2. Setting `departmentHeadCode: "VD01111"` and `hospitalDirectorCode: "VD02222"` fills `Tên trưởng khoa*` with `VD01111 - ...`, `Thủ trưởng đơn vị*` with `VD02222 - ...`, and resolves Referral `KCV` signer using `VD02222`.
3. `writeDateTimePickerField` sets the DatePicker input value, clicks `.ant-picker-ok > button` if shown, commits `"02/12/2026 11:00:00"`, and leaves the parent AntD modal open (zero `Escape` events).
4. `assignCoverSheetSigner` executes `P478` + `P116` end-to-end when both are unsigned; skips `P478` writes when `P478` is already signed; performs zero writes when both are already signed; and handles partial failures cleanly so retry succeeds without duplicating `P478` writes.
5. `createAndSignReferral` routes all HTTP calls to `https://his.vdug.org/api/...` with `https://his.vdug.org` `uri` header when invoked from a `his.vdug.org` tab.

---

## Comprehensive File-Based Test

- **Test File:** `extension/test/v5-phase-02-discharge-time-and-muc-b-signing.test.mjs`
- **Execution Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v5-phase-02-discharge-time-and-muc-b-signing.test.mjs`
- **Required Test Cases Covered Inside This Single File:**
  1. **Vietnam Date & Time Formatting:** Tests `buildTodayDischargeDateTimeText` across GMT+7 midnight boundaries (`16:59:59 UTC` vs `17:00:00 UTC`) returning `"DD/MM/YYYY 11:00:00"`, plus `thoiGianRaVien` inclusion in both `ra_vien` and `chuyen_tuyen` payloads (14 fields).
  2. **Split Doctor & KCV Resolution:** Tests independent `truongKhoa` vs `thuTruongDonVi` display formatting in `buildDischargePayload` and `KCV (2202)` lookup against `hospitalDirectorCode` in `resolveReferralSignerFromCatalog`.
  3. **AntD DatePicker Locator, Occupancy & Writer (jsdom / mock DOM):** Verifies `locateFieldControl` & `readControlOccupancy` on `"Thời gian ra viện:"`, and `writeDateTimePickerField` native value setting + `input`/`change`/`Enter` events + portal `.ant-picker-ok > button` click + zero `Escape` propagation.
  4. **Mục B (`P116`) Domain Builders:** Verifies `selectMucBForm` selects `P116` (`493`) while ignoring `P126` (`349`), `buildMucBEditorUrl` targets `webOrigin` (not `apiOrigin`), `buildMucBPutPayload` strips `id` + injects string query params & `duLieu1: { thanhTien: null }`, and `flattenMucBDuLieu` preserves the 7 nested category objects while appending the 74 flattened keys (`cdhaTdcn_*`, `congThucMau_*`, `viSinh_*`, etc.) matching `gan-ki-muc-B/`.
  5. **Combined `P478 + P116` Service Matrix:** Covers all 4 signing permutations (`both unsigned` → signs both sequentially; `P478 signed / P116 unsigned` → signs only `P116`; `both signed` → zero writes; `P478 ok / P116 500` → partial error + idempotent retry) on `https://his.vdug.org`, plus HTTP 200 empty-body `trinh-ky` acceptance and `referral-service` dual-origin routing.
