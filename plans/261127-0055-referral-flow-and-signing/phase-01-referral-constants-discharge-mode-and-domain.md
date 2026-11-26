# Phase 01: Shared Referral Constants, Discharge Mode Templates & Referral Domain Logic

**Status:** Completed (2026-11-27) — Verified via `extension/test/referral-phase-01-domain.test.mjs` (12/12 tests passing).
**Dependencies:** Existing `extension/src/shared/constants.js`, `extension/src/shared/discharge-domain.js`, `extension/src/shared/discharge-settings.js`

## Objective
Implement pure, zero-dependency, environment-agnostic shared domain modules to support both the `"chuyen_tuyen"` mode inside `Thông tin ra viện` and the standalone `Giấy chuyển tuyến` (`P054` / `EMR_BA072` / `baoCaoId: 7`) creation and `KCV` (`2202`) signing payload builders.

## Scope
- Extend `extension/src/shared/constants.js` with discharge modes (`DISCHARGE_MODES`), referral report/permission constants (`P054`, `EMR_BA072`, `baoCaoId: 7`, `KCV` `2202`, default hospital `43`), `REFERRAL_DEFAULTS`, and `MESSAGE_TYPES` (`GET_REFERRAL_STATUS`, `CREATE_AND_SIGN_REFERRAL`).
- Extend `extension/src/shared/discharge-domain.js` to support `dischargeMode` (`"ra_vien"` default vs `"chuyen_tuyen"`) in `buildDischargePayload`, updating `loiDanBacSi`, `huongDieuTri`, and `tinhTrangRaVien` for `"chuyen_tuyen"` while keeping all 13 fields and existing `"ra_vien"` defaults 100% intact.
- Create `extension/src/shared/referral-domain.js` for:
  - Fixed `Asia/Bangkok` (`+07:00`) timestamp formatting (`Intl.DateTimeFormat` with `hourCycle: "h23"`) and HIS date/datetime normalization.
  - Strict `P054` / `EMR_BA072` / `baoCaoId: 7` form selection (excluding `P597` / `EMR_BA310` and `P607` / `EMR_BA346`).
  - Existing referral & signing-status extraction (`extractReferralSignStatus`).
  - Exact `KCV` (`2202`) signer matching by configured employee code (`resolveReferralSignerFromCatalog`).
  - Patient address extraction (`extractPatientAddress`).
  - Validated `POST /api/his/v1/nb-chuyen-vien` payload assembly (`buildCreateReferralPayload`) and `POST /api/his/v1/nv-lich-su-ky/trinh-ky` payload assembly (`buildReferralTrinhKyPayload`).
- **Out of scope:** Service Worker HTTP orchestration (Phase 02), DOM autofill engine plumbing & Popup/Widget UI (Phase 03), and full real-fixture E2E replay (Phase 04).

## Requirements

### Functional
1. **Shared Constants (`constants.js`):**
   - Preserve every existing export and key in `constants.js` (including `DEFAULT_DISCHARGE_SETTINGS`, `STORAGE_KEYS`, `TEMPLATE_CASES`, and existing `MESSAGE_TYPES`).
   - Add:
     - `DISCHARGE_MODES = Object.freeze({ RA_VIEN: "ra_vien", CHUYEN_TUYEN: "chuyen_tuyen" })`
     - `REFERRAL_FORM_CODE = "P054"`
     - `REFERRAL_REPORT_CODE = "EMR_BA072"`
     - `REFERRAL_REPORT_ID = 7`
     - `REFERRAL_SIGN_PERMISSION_CODE = "KCV"`
     - `REFERRAL_SIGN_PERMISSION_ID = 2202`
     - `REFERRAL_DEFAULT_HOSPITAL_ID = 43`
     - `REFERRAL_DEFAULTS = Object.freeze({ loai: 10, lyDoChuyenTuyen: 1, duDieuKienChuyenTuyen: 1, giaTri1Nam: false, phuongTienVanChuyen: "Tự túc", tinhTrangChuyenVien: "Ổn định", dieuTriTai1Id: 43 })`
   - Extend `MESSAGE_TYPES` with:
     - `GET_REFERRAL_STATUS: "GET_REFERRAL_STATUS"`
     - `CREATE_AND_SIGN_REFERRAL: "CREATE_AND_SIGN_REFERRAL"`
2. **Discharge Domain `"chuyen_tuyen"` Mode (`discharge-domain.js`):**
   - Export:
     - `REFERRAL_ADVICE_TEXT = "Kính chuyển bệnh viện theo dõi điều trị tiếp. Khám lại sau 4 tuần hoặc khi có bất thường."`
     - `REFERRAL_DISCHARGE_STATUS_TEXT = "Chuyển tuyến/Chuyển cơ sở KBCB theo yêu cầu chuyên môn"`
     - `REFERRAL_DISCHARGE_STATUS_SEARCH_TEXT = "Chuyển tuyến"`
     - `REFERRAL_DISCHARGE_STATUS_FALLBACKS = Object.freeze(["Chuyển tuyến"])`
   - Export `normalizeDischargeMode(rawMode)`:
     - Return `DISCHARGE_MODES.CHUYEN_TUYEN` when trimmed/lowercased input matches `"chuyen_tuyen"`, `"chuyển tuyến"`, `"chuyen-tuyen"`, or `"referral"`.
     - Return `DISCHARGE_MODES.RA_VIEN` for everything else (including `undefined`/`null`).
   - Update `buildDischargePayload(surgeryData, options = {})`:
     - Resolve `dischargeMode = normalizeDischargeMode(options?.dischargeMode)`.
     - Preserve the exact 13-field structure (`DISCHARGE_FIELD_SPECS`) and exact `"ra_vien"` values when `dischargeMode === DISCHARGE_MODES.RA_VIEN` (zero breaking changes).
     - When `dischargeMode === DISCHARGE_MODES.CHUYEN_TUYEN`:
       - Override only these 3 fields:
         - `loiDanBacSi`: `{ value: REFERRAL_ADVICE_TEXT }`
         - `huongDieuTri` (*Hướng điều trị và các chế độ tiếp theo*): `{ value: REFERRAL_ADVICE_TEXT, html: wrapBoldHtml(REFERRAL_ADVICE_TEXT) }`
         - `tinhTrangRaVien`: `{ value: REFERRAL_DISCHARGE_STATUS_TEXT, searchQuery: REFERRAL_DISCHARGE_STATUS_SEARCH_TEXT, fallbackValues: REFERRAL_DISCHARGE_STATUS_FALLBACKS }`
       - Keep all other 10 fields identical (`chanDoanRaVienMoTa`, `phuongPhapDieuTri`, `quaTrinhBenhLy` bold `Lưng`/`Cổ`, `tomTatKetQuaCls`, `tinhTrangNguoiBenh: "Ổn định"`, `ketQuaDieuTri: "Đỡ"`, `phongHenKham: "B015.LS27.1 - PHÒNG KHÁM CỘT SỐNG"`, `loaiHenKham: "Hẹn tái khám"`, `tenTruongKhoa`, `thuTruongDonVi`).
       - Do **not** include `Viện chuyển đến` in `DISCHARGE_FIELD_SPECS` (user chooses destination hospital manually on HIS).
     - Return `dischargeMode` on the payload envelope alongside `ok`, `templateCase`, `normalizedDiagnosis`, `doctor`, and `fields`.
3. **Fixed UTC+7 Timestamp & Date Helpers (`referral-domain.js`):**
   - `formatVietnamDateTimeParts(dateOrMs)`:
     - Use `Intl.DateTimeFormat("en-US", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })` (`formatToParts`), normalizing `"24"` hour edge output to `"00"` if encountered.
     - Return `{ dateOnly: "YYYY-MM-DD", spaceDateTime: "YYYY-MM-DD HH:mm:ss", isoPlus07: "YYYY-MM-DDTHH:mm:ss+07:00" }`.
   - `resolveHisTimestampParts(rawTimestamp, fallbackNowMs)`:
     - Support HIS strings `"YYYY-MM-DD HH:mm:ss"` and ISO-8601 strings (`"2026-11-27T00:09:57+07:00"`, `"2026-11-21T10:20:15.800+07:00"`, `"Z"`).
     - When `rawTimestamp` is empty/invalid, fall back to `fallbackNowMs ?? Date.now()` and mark `usedFallbackNow: true`.
   - `extractDateOnly(rawTimestamp, fallbackNowMs)` returning `"YYYY-MM-DD"`.
4. **Strict `P054` Selection & Referral Signing Status (`referral-domain.js`):**
   - `selectReferralForm(phieuInPayload)`:
     - Scan `phieuInPayload?.data` and match strictly `item?.ma === "P054" || item?.maBaoCao === "EMR_BA072" || Number(item?.baoCaoId) === 7`.
     - Must never match `P597` (`EMR_BA310`, `959`) or `P607` (`EMR_BA346`, `957`).
     - Select newest entry in `dsSoPhieu` (if multiple exist, sort by `thoiGianThucHien` descending or fall back to `dsSoPhieu[0]`), returning normalized `{ baoCaoId, maBaoCao, maPhieu, soPhieu, soCapKy, trangThai, lichSuKyId, dsChuKy, quyenKyTiepTheoId, ten1, thoiGianThucHien }` or `null`.
   - `extractReferralSignStatus({ formMeta, referralList })`:
     - Normalize `records` from `Array.isArray(referralList?.data) ? referralList.data : Array.isArray(referralList) ? referralList : []`.
     - Pick matching record: match `String(rec.id) === String(formMeta?.soPhieu)` if `formMeta?.soPhieu` exists, else pick the latest record (highest numeric `id` / `createdAt`).
     - Mark `signed: true` if `Number(formMeta?.trangThai) >= 10 || formMeta?.lichSuKyId != null || (Array.isArray(formMeta?.dsChuKy) && formMeta.dsChuKy.length > 0)`.
     - Extract `signerName` (from `dsChuKy[0]?.tenNguoiKy`) and `signerId` (`dsChuKy[0]?.nguoiKyId`).
     - Return `{ hasExistingReferral: Boolean(existing?.id != null), chuyenVienId: existing?.id ?? null, soPhieu: existing?.soPhieu ?? null, hospitalName: existing?.vienChuyenDen?.ten ?? formMeta?.ten1 ?? null, signed, trangThai: formMeta?.trangThai ?? null, lichSuKyId: formMeta?.lichSuKyId ?? null, signerName, signerId }`.
5. **Exact `KCV` (`2202`) Signer Verification (`resolveReferralSignerFromCatalog`):**
   - Accept raw response `{ data: [...] }` or array `[...]` from `/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=2202` and `settings`.
   - Resolve target `doctorCode` from `settings?.doctorCode` (defaulting to `DEFAULT_DISCHARGE_SETTINGS.doctorCode` `"VD01207"` when blank).
   - Match strictly on `String(item?.ma ?? "").trim().toLowerCase() === doctorCode.toLowerCase()` (exact code match only, preventing `VD01207` vs `VD01772` collisions) with finite positive `Number(item?.id) > 0`.
   - When missing: return `{ ok: false, code: "SIGNER_MISSING_KCV_PERMISSION", message: "Bác sĩ ${doctorCode} chưa có quyền Ký Chuyển viện (KCV). Vui lòng kiểm tra lại cấu hình bác sĩ trong Cài đặt." }`.
   - When matched: return `{ ok: true, signer: { id: Number(item.id), ma: item.ma.trim(), ten: item.ten?.trim() || settings?.doctorName || "", display: formatDoctorDisplay(item.ma, item.ten) } }`.
6. **Patient Address Extraction (`extractPatientAddress`):**
   - Read `patientRecord?.diaChi`, collapse internal whitespace/newlines cleanly, and return trimmed string or `null` if blank.
7. **`POST /api/his/v1/nb-chuyen-vien` & `POST /api/his/v1/nv-lich-su-ky/trinh-ky` Builders:**
   - `buildCreateReferralPayload({ patientId, surgeryData, tongKetRaVien, noiTru, settings, templateCase, nowMs } = {})`:
     - Validate `patientId` matches `/^\d+$/`.
     - Enforce all-or-nothing P114 guard: `normalizedDiagnosis = normalizeDiagnosis(surgeryData?.chanDoan)`; if empty, return `{ ok: false, code: "MISSING_DIAGNOSIS", message: "Thiếu Chẩn đoán sau phẫu thuật (phiếu phẫu thuật chưa có XML chữ ký). Không thể tạo Giấy chuyển tuyến." }`.
     - Resolve `vienChuyenDenId = tongKetRaVien?.vienChuyenDenId ?? noiTru?.vienChuyenDenId ?? null`; if missing/non-positive, return `{ ok: false, code: "MISSING_TARGET_HOSPITAL", message: "Chưa có Bệnh viện chuyển đến. Vui lòng chọn Viện chuyển đến và bấm Lưu Thông tin ra viện trước." }`.
     - Render fresh `dauHieuLamSang = wrapBoldHtml(buildClinicalCourseText(normalizedDiagnosis, resolvedCase))` and `huongDieuTri = wrapBoldHtml(REFERRAL_ADVICE_TEXT)` from P114 + `[Lưng | Cổ]` (`templateCase ?? settings?.templateCase`).
     - Resolve `dsCdChinhId` (`Array.isArray(tongKetRaVien?.dsCdChinhId) ? tongKetRaVien.dsCdChinhId : noiTru?.dsCdChinhId ?? []`) and `dsCdKemTheoId` (`Array.isArray(tongKetRaVien?.dsCdKemTheoId) ? tongKetRaVien.dsCdKemTheoId : noiTru?.dsCdKemTheoId ?? []`).
     - Resolve discharge/transfer timestamps from `tongKetRaVien?.thoiGianRaVien || noiTru?.thoiGianRaVien`, falling back to `nowMs ?? Date.now()` (`usedFallbackNow`).
     - Resolve `dieuTriTuNgay1` from `noiTru?.thoiGianVaoVien ?? tongKetRaVien?.thoiGianVaoVien` (`extractDateOnly`), defaulting to `dieuTriDenNgay1` if absent.
     - Build exact payload matching `Flows/Chuyen-tuyen/20261127_001228_POST_api_his_v1_nb-chuyen-vien.txt`, setting `tinhTrangChuyenVien: "Ổn định"`, keeping `ketQuaXnCls`/`phuongPhapDaSuDung`/`kyThuatSuDung`/`phauThuat`/`nguoiUyQuyenId` unset (not populated), and setting `ngheNghiepId: noiTru?.ngheNghiepId ?? null`, `noiLamViec: noiTru?.noiLamViec ?? null`.
     - Return `{ ok: true, payload, usedFallbackNow, templateCase: resolvedCase, hospitalName: tongKetRaVien?.vienChuyenDen?.ten ?? null }`.
   - `buildReferralTrinhKyPayload({ baoCaoDaInId, nguoiKyId })`:
     - Validate both as positive finite numbers (throw Error if invalid so callers never send `null`/`NaN`).
     - Return `{ baoCaoDaInId: Number(baoCaoDaInId), trinhKyVaiTroId: null, nguoiKyId: Number(nguoiKyId) }`.

### Non-Functional
- Pure ES Modules with zero `chrome.*`, `window`, or `document` globals.
- All dynamic clinical text inside HTML wrappers escaped with `escapeHtml`.
- Defensive shallow/deep cloning of arrays (`dsCdChinhId`, `dsCdKemTheoId`) without mutating input objects.

## How to Implement

### Step 1: Extend `extension/src/shared/constants.js`
Append `DISCHARGE_MODES`, referral constants, `REFERRAL_DEFAULTS`, and extend `MESSAGE_TYPES` with `GET_REFERRAL_STATUS` and `CREATE_AND_SIGN_REFERRAL`. Keep `DEFAULT_DISCHARGE_SETTINGS` strictly `{ templateCase, doctorCode, doctorName }` so existing storage equality assertions stay intact.

### Step 2: Extend `extension/src/shared/discharge-domain.js`
- Export `REFERRAL_ADVICE_TEXT`, `REFERRAL_DISCHARGE_STATUS_TEXT`, `REFERRAL_DISCHARGE_STATUS_SEARCH_TEXT`, `REFERRAL_DISCHARGE_STATUS_FALLBACKS`, and `normalizeDischargeMode`.
- Export `buildClinicalCourseText`, `wrapBoldHtml`, `escapeHtml` (already exported; ensure cleanly usable by `referral-domain.js`).
- Update `buildDischargePayload(surgeryData, options = {})` to branch cleanly on `normalizeDischargeMode(options?.dischargeMode)` for `loiDanBacSi`, `huongDieuTri`, and `tinhTrangRaVien` while keeping `DISCHARGE_FIELD_SPECS` and `"ra_vien"` values unchanged.

### Step 3: Create `extension/src/shared/referral-domain.js`
- Import constants from `./constants.js` and `buildClinicalCourseText`, `formatDoctorDisplay`, `normalizeDiagnosis`, `normalizeTemplateCase`, `wrapBoldHtml` from `./discharge-domain.js`.
- Implement `formatVietnamDateTimeParts`, `resolveHisTimestampParts`, `extractDateOnly`, `selectReferralForm`, `extractReferralSignStatus`, `resolveReferralSignerFromCatalog`, `extractPatientAddress`, `buildCreateReferralPayload`, and `buildReferralTrinhKyPayload`.
- In `resolveHisTimestampParts`, handle:
  1. `"YYYY-MM-DD HH:mm:ss"` -> directly build `dateOnly`, `spaceDateTime`, `isoPlus07` (`T` + `+07:00`) without shifting local clock.
  2. `"YYYY-MM-DDTHH:mm:ss+07:00"` (or `.sss+07:00`) -> preserve `+07:00` date/time components cleanly, or parse `Date.parse` and format via `Asia/Bangkok` `Intl.DateTimeFormat` when offset differs (e.g., `Z`).

## Files to Create / Modify
- **Modify:** `extension/src/shared/constants.js` — Add `DISCHARGE_MODES`, referral constants, `REFERRAL_DEFAULTS`, and `GET_REFERRAL_STATUS` / `CREATE_AND_SIGN_REFERRAL` message types.
- **Modify:** `extension/src/shared/discharge-domain.js` — Add `normalizeDischargeMode`, referral constants, and `"chuyen_tuyen"` field mapping in `buildDischargePayload`.
- **Create:** `extension/src/shared/referral-domain.js` — Pure referral form selector, status extractor, UTC+7 formatter, `KCV 2202` signer resolver, address extractor, and payload builders.

## Dependencies
- Existing `extension/src/shared/constants.js` and `extension/src/shared/discharge-domain.js`.
- Verified HIS schemas from `Flows/Chuyen-tuyen/` (`001211`, `001213`, `001228`, `001229`, `001230`) and `Flows/Gan-ky-Chuyen-tuyen-2/` (`001415`, `001441`, `001442`).

## Constraints
- Zero external npm dependencies; strict ES Modules (`"type": "module"`).
- Keep all shared modules flat under `extension/src/shared/` to match `manifest.json` `web_accessible_resources` (`src/shared/*.js`).
- Do **not** alter `DEFAULT_DISCHARGE_SETTINGS` keys or `"ra_vien"` outputs in `buildDischargePayload`.
- Never embed real captured JWTs or patient PII inside source code.

## Acceptance Criteria
- `buildDischargePayload(surgeryData)` without `dischargeMode` produces 100% identical outputs to v2.0 (`Ra viện`).
- `buildDischargePayload(surgeryData, { dischargeMode: "chuyen_tuyen", templateCase: "co" })` fills `"Chuyển tuyến/Chuyển cơ sở KBCB theo yêu cầu chuyên môn"`, referral advice text, bold referral direction, bold `Cổ` clinical course, keeps `Phòng hẹn khám` + `Hẹn tái khám`, and omits `Viện chuyển đến`.
- `selectReferralForm` matches `P054` / `EMR_BA072` / `7` while ignoring `P597` (`EMR_BA310`) and `P607` (`EMR_BA346`).
- `resolveReferralSignerFromCatalog` matches `VD01207` strictly by exact employee code (never colliding with `VD01772`) and returns `SIGNER_MISSING_KCV_PERMISSION` when absent (e.g., `BM090`).
- `buildCreateReferralPayload` enforces `MISSING_DIAGNOSIS` and `MISSING_TARGET_HOSPITAL` guards, uses saved `thoiGianRaVien` or falls back to UTC+7 `nowMs` (`Intl.DateTimeFormat` with `hourCycle: "h23"`), sends `tinhTrangChuyenVien: "Ổn định"`, keeps optional clinical fields & `nguoiUyQuyenId` omitted, and escapes HTML in `dauHieuLamSang` / `huongDieuTri`.
- `buildReferralTrinhKyPayload` builds exact `{"baoCaoDaInId", "trinhKyVaiTroId": null, "nguoiKyId"}` payload.

## Comprehensive File-Based Test
- **Test File:** `extension/test/referral-phase-01-domain.test.mjs`
- **Command:** `node --test --import ./extension/test/setup.mjs extension/test/referral-phase-01-domain.test.mjs`
- **Coverage:**
  1. `buildDischargePayload` `"ra_vien"` backward compatibility vs `"chuyen_tuyen"` mode (`Lưng` & `Cổ`, HTML escaping, missing `chanDoan` all-or-nothing guard, preservation of `Phòng hẹn khám` + `Hẹn tái khám`).
  2. `formatVietnamDateTimeParts` & `resolveHisTimestampParts`: midnight `00:xx:xx` edge case (`hourCycle: "h23"` avoiding `"24"`), UTC `Z` to `+07:00` conversion, HIS space-separated string preservation, and `fallbackNowMs` resolution.
  3. `selectReferralForm` & `extractReferralSignStatus`: distinguishes `P054` (`EMR_BA072`, `7`) from `P597`/`P607`, parses unsigned vs signed (`trangThai: 10`, `lichSuKyId`, `dsChuKy`) and existing `nb-chuyen-vien` list matching (`47055` / `25733/2026/GCT`).
  4. `resolveReferralSignerFromCatalog`: exact match for `VD01207` (`id: 4584`), disambiguation against `VD01772`, rejection of unauthorized staff (`BM090` / `11152`) with `SIGNER_MISSING_KCV_PERMISSION`.
  5. `extractPatientAddress`, `buildCreateReferralPayload`, and `buildReferralTrinhKyPayload`: `MISSING_DIAGNOSIS`, `MISSING_TARGET_HOSPITAL`, fallback timestamp when `thoiGianRaVien` is null, exact JSON keys matching captured `POST /nb-chuyen-vien` with `tinhTrangChuyenVien: "Ổn định"`, and `POST /nv-lich-su-ky/trinh-ky` body verification.
