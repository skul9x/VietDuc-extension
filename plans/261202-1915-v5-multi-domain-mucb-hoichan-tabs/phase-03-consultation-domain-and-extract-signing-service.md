# Phase 03: Consultation (`Hội chẩn`) Domain Templates & Trích Biên bản (`P205`) Signing Service

**Target Plan:** `261202-1915-v5-multi-domain-mucb-hoichan-tabs`  
**Phase File:** `phase-03-consultation-domain-and-extract-signing-service.md`  
**Status:** Completed

---

## Objective

Implement the pure Consultation (`Hội chẩn thông qua mổ`) domain builders—extracting patient gender, age, and current department (`tenKhoaNb`/`khoaNbVietTat`), ordering the live HIS trigger sequence (`Cấp hội chẩn` → `Tiên lượng` → `Loại hội chẩn`), normalizing clinical Vietnamese texts for the 2-column surgical form (`2. Tóm tắt tình trạng trước mổ *`, `4. Hình ảnh X-quang, CT-Scanner *`, `12. Loại PT *`), and resolving `Mời khoa hội chẩn *`, `Chủ trì *`, `13. Phẫu thuật viên chính *`, and `Thư ký *` (defaulting to the logged-in HIS user)—alongside the stateless MV3 background Consultation Context & Extract of Consultation Minutes (`P205` / `trich_bien_ban` / `baoCaoId: 41`) check and signing service (`GET_CONSULTATION_CONTEXT`, `GET_CONSULTATION_STATUS`, `SIGN_CONSULTATION_EXTRACT`, `RESOLVE_CONSULTATION_PATIENT`).

---

## Scope

- Create pure domain module `extension/src/shared/consultation-domain.js` containing ordered trigger & surgical field specifications, template generators, demographic & department extractors, consultation staff resolution, and `P205` extract selection/signing helpers verified against `Hoi chan/`, `Ki-Trich-Bien-Ban-HC/`, and live Chrome HIS inspection.
- Create stateless background service `extension/src/background/consultation-service.js` implementing:
  - `resolveConsultationPatientId(consultationId, deps)` (maps `/bien-ban-hoi-chan/chi-tiet/{id}` → `nbDotDieuTriId`)
  - `getConsultationContext(input, deps)` (fetches patient demographics + logged-in signer + settings and returns a validated consultation autofill payload)
  - `getConsultationExtractStatus(input, deps)` (lists `nb-bien-ban-hoi-chan`, sorts newest-first, checks `P205` state on each record, and identifies the latest unsigned consultation)
  - `signConsultationExtract(input, deps)` (per-key in-flight lock, unsigned-target verification, `GET trich-bien-ban`, `POST nv-lich-su-ky/trinh-ky` Cap 1 `THƯ KÝ` signature using JWT `nguoiKyId`, and post-check verification).
- Wire the four consultation message types in `extension/src/background/his-api-service.js` via `createMessageHandler` using origin-aware `resolveRequestOrigins`.
- **Out of scope:** DOM locator/autofill UI execution in the content script (Phase 04) and 2-Tab Widget/Popup rendering (Phase 05).

---

## Requirements

### Functional
1. **Patient Demographics Extraction (`extractPatientDemographics` in `consultation-domain.js`):**
   - Extract patient biological gender string from HIS `noi-tru/{id}`, `nb-dot-dieu-tri/{id}`, or `mac-dinh` responses:
     - Numeric `gioiTinh === 1` → `"Nam"`; `gioiTinh === 2` → `"Nữ"`.
     - String values matching `/nam|male|m/i` → `"Nam"`; `/nữ|nu|female|f/i` → `"Nữ"`.
     - Unknown/missing → `null`.
   - Extract patient age in years (`ageYears`):
     - Use positive integer `tuoi` if valid (`0..130`), else derive from `ngaySinh` against `nowMs` in `Asia/Bangkok` (`+07:00`).
     - Unknown/missing → `null`.
   - Format header phrase cleanly: `"Nam 65 tuổi"` when both known, `"Nam"` or `"65 tuổi"` if one known, or `"...... tuổi"` graceful fallback when demographics are unavailable.
2. **Patient Department Extraction (`extractPatientDepartment` in `consultation-domain.js`):**
   - Extract patient's current inpatient department for `Mời khoa hội chẩn *` from `noi-tru/{id}` (`khoaNbId`, `maKhoaNb`, `tenKhoaNb`, `khoaNbVietTat`) with `nb-dot-dieu-tri/{id}` (`khoa.id`, `khoa.ma`, `khoa.ten`, `khoa.vietTat`) fallback, returning `{ id, code, name, shortName }` (e.g., `{ id: 180, code: "B015", name: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG", shortName: "PTCS" }`).
3. **Consultation Staff Resolution (`resolveConsultationStaff` in `consultation-domain.js`):**
   - Resolve 3 independent roles from sanitized settings + logged-in JWT claims (`jwtSigner` from `jwt-decoder.js`: `{ nhanVienId, userName, fullName, exp, isExpired, displayLabel }`):
     - `chuTri` ("Chủ trì"): uses `settings.consultationChairCode` / `settings.consultationChairName` (defaults to `VD01244 - Đỗ Mạnh Hùng`).
     - `ptvChinh` ("13. Phẫu thuật viên chính" / "PTV chính"): uses `settings.consultationSurgeonCode` / `settings.consultationSurgeonName` (defaults to `VD01244 - Đỗ Mạnh Hùng`).
     - `thuKy` ("Thư ký"): if `settings.consultationSecretaryCode` is non-empty, use configured code/name; **if empty**, dynamically resolve from `staffCatalog` matched by `jwtSigner?.nhanVienId` (`{ code: staff.ma, name: staff.ten, nhanVienId, display }`), falling back cleanly to `{ code: jwtSigner?.userName ?? "", name: jwtSigner?.fullName ?? jwtSigner?.userName ?? "", nhanVienId: jwtSigner?.nhanVienId ?? null, display }` from the logged-in HIS JWT when `staffCatalog` lacks an entry (HIS JWT carries `nhanVienId`, `user_name`, `full_name` — not employee code `ma`). Note: on the live HIS form, `Thư ký *` defaults empty when switching to `"Hội chẩn thông qua mổ"`, so autofill always populates it.
4. **Live-Verified Consultation Field Specs & Two-Phase Order (`CONSULTATION_FIELD_SPECS`, `buildConsultationAutofillPayload`):**
   - Verified directly on live HIS Chrome DOM (`/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=587722`):
   - **Phase A — Trigger Selects (`phase: "trigger"`, strict sequential order before waiting for DOM swap):**
     1. `capHoiChan`: `{ phase: "trigger", order: 1, controlType: "single_select", codeValue: 10, matchAliases: ["Hội chẩn khoa"], labelAliases: ["Cấp hội chẩn"] }` — selecting `"Hội chẩn khoa"` first causes HIS to filter staff options by patient department (`khoaId` & `dsKhoaId`); `"Cấp 1"` does NOT exist on HIS.
     2. `tienLuong`: `{ phase: "trigger", order: 2, controlType: "single_select", codeValue: 10, matchAliases: ["Nặng"], labelAliases: ["Tiên lượng"] }` — matches user preference `"Nặng"` (`10` in both `Hoi chan/` `POST` capture and live `/utils/enums`, distinct from `"Tốt"` = `40`); match strictly by normalized option text `"Nặng"` (not `"Nặng"` substring inside `"Rất nặng"`!).
     3. `loaiHoiChan`: `{ phase: "trigger", order: 3, controlType: "single_select", codeValue: 30, text: "Hội chẩn thông qua mổ", matchAliases: ["Hội chẩn thông qua mổ"], labelAliases: ["Loại hội chẩn"], triggersFormSwap: true }` — swaps form from default `"Hội chẩn thường"` into 2-column `"Hội chẩn thông qua mổ"` (`TÓM TẮT BỆNH ÁN VÀ TÌNH TRẠNG TRƯỚC MỔ` `1..5` + `THÔNG TIN DỰ KIẾN PHẪU THUẬT` `1..16`); `"Hội chẩn phẫu thuật"` does NOT exist on HIS.
   - **Phase B — Surgical Form Controls (`phase: "body"`, located AFTER swap completes):**
     - Header & surgical selects/multi-select:
       - `moiKhoaHoiChan`: `{ phase: "body", controlType: "multi_select", labelAliases: ["Mời khoa hội chẩn"] }` — populated from `patientDepartment` (`[department.name, department.shortName, department.code]`, required `*` once swapped).
       - `chuTri` (`["Chủ trì"]`), `thuKy` (`["Thư ký"]`), `ptvChinh` (`["13. Phẫu thuật viên chính", "Phẫu thuật viên chính", "PTV chính"]`) (`controlType: "single_select"` staff search `{ code, name, display }`).
       - `loaiPt`: `{ phase: "body", controlType: "single_select", labelAliases: ["12. Loại PT", "Loại PT"], matchAliases: ["Theo yêu cầu"] }` — confirmed with user (`Phiên`, `Cấp cứu`, `Bán cấp cứu`, `Bổ sung`, **`Theo yêu cầu`**; replaces non-existent `Loại PTTT` / `"Phẫu thuật"`).
     - Clinical `<textarea>` fields (`controlType: "textarea"`, normalized label matcher strips optional `"N. "` numbering & `*`/`:`):
       - `truocPt` (`["2. Tóm tắt tình trạng trước mổ", "Tóm tắt tình trạng trước mổ", "Tóm tắt trước phẫu thuật"]`):
         ```
         Bệnh nhân ${demographicPhrase}, vào viện với lí do. Hiện tại khám thấy:
         Bệnh nhân tỉnh, da niêm mạc hồng
         Không phù, không sốt

         Tim đều, T1, T2 rõ
         Phổi không ran thông khí tốt
         Bụng mềm, gan lách không to
         ```
         (typo `"Tiêm đều"` fixed to `"Tim đều"`).
       - `xetNghiem` (`["3. Xét nghiệm", "Xét nghiệm"]`): `"Các xét nghiệm trong giới hạn bình thường"` (typo `"giwois hạn"` fixed).
       - `ketQuaXqClvtNguc` (`["4. Hình ảnh X-quang, CT-Scanner", "Hình ảnh X-quang, CT-Scanner", "Kết quả XQ, CLVT ngực", "XQ/CLVT ngực"]`): `"................."`.
       - `chanDoanTruocPt` (`["2. Chẩn đoán trước Phẫu thuật", "Chẩn đoán trước phẫu thuật"]`): `"................."`.
       - `phuongPhapPt` (`["4. Dự kiến phương pháp phẫu thuật", "Dự kiến phương pháp phẫu thuật", "Phương pháp phẫu thuật"]`): `"Phẫu thuật ................."`.
       - `yKienThongQuaMo` (`["11. Ý kiến thông qua duyệt mổ", "Ý kiến thông qua duyệt mổ", "Ý kiến thông qua mổ"]`): `"................."`.
     - **HIS-Managed / Mode-Specific Fields (Never Overwritten or Optional):**
       - Pre-filled by HIS in `"Hội chẩn thông qua mổ"`: `1. Chẩn đoán`, `3. Bệnh kèm theo`, disabled `5. Nhóm máu`, and `Ngày hội chẩn *` are excluded from autofill writes so existing patient clinical data stays intact.
       - Mode-specific optional specs (`optional: true, fillMode: "if_empty_only"`): `ketQuaLamSang` (`"xét nghiệm cơ bản"`), `tienSuBanThan`, `tienSuGiaDinh`, `toanThan`, `cacBoPhan` only exist in `"Hội chẩn thường"` mode (HIS unmounts them in `"Hội chẩn thông qua mổ"` DOM) — safely skip when absent in DOM!
5. **`P205` Trích Biên bản Hội chẩn Domain Helpers (`consultation-domain.js`):**
   - Verified against `Ki-Trich-Bien-Ban-HC/` logs:
   - `sortConsultationsLatestFirst(listResponse)`: extracts array from `listResponse?.data`, filters plain objects with valid positive integer `id`, sorts by `Date.parse(thoiGianThucHien)` descending, breaking ties by `Number(id)` descending (guaranteeing `134593` precedes `132074`).
   - `selectExtractMinutesForm(phieuInPayload)`: finds group/form where `ma === "P205"` or `maBaoCao === "trich_bien_ban"` or `Number(baoCaoId) === 41`, returning `{ baoCaoId, maBaoCao, maPhieu, soCapKy, trangThai, lichSuKyId, dsChuKy, quyenKyTiepTheoId }`.
   - `extractExtractMinutesSignStatus(formMeta)`: returns `{ exists, signed, trangThai, lichSuKyId, signerName, signerId, quyenKyTiepTheoId, dsChuKy }` (`signed === true` iff `lichSuKyId != null || Number(trangThai) >= 10 || dsChuKy.length > 0`).
   - `extractBaoCaoDaInIdFromTrichBienBan(payload)`: inspects `payload?.data` array, parses `data[0]?.id` as positive finite integer (`29863046` in capture), else returns `null`.
   - `buildExtractTrinhKyPayload({ baoCaoDaInId, nguoiKyId })`: `{ baoCaoDaInId: Number(baoCaoDaInId), trinhKyVaiTroId: null, nguoiKyId: Number(nguoiKyId) }`.
6. **Stateless Background Service (`extension/src/background/consultation-service.js`):**
   - Reuse `readValidatedSigner` and `requestHisApi` from `cover-sheet-service.js` (respecting `apiOrigin` & `webOrigin`).
   - **Action 1 — `resolveConsultationPatientId(consultationId, deps)`:**
     - Validate numeric `consultationId`.
     - Call `GET ${apiOrigin}/api/his/v1/nb-bien-ban-hoi-chan/${consultationId}`.
     - Extract `patientId = String(res.data?.nbDotDieuTriId ?? "")`. Fail clearly (`NOT_FOUND` / `API_ERROR`) if absent.
   - **Action 2 — `getConsultationContext(input, deps)`:**
     - Resolve `patientId` directly from `input.nbDotDieuTriId` or via `resolveConsultationPatientId(input.consultationId)`.
     - Call in parallel:
       - `GET ${apiOrigin}/api/his/v1/nb-dot-dieu-tri/noi-tru/${patientId}`
       - `GET ${apiOrigin}/api/his/v1/nb-dot-dieu-tri/${patientId}` (only needed if `noi-tru` lacks `gioiTinh` or `tuoi`, OR fetch `noi-tru/{id}` first and lazily fetch `nb-dot-dieu-tri/{id}` when gender/age missing to save a request!).
       - `loadDischargeSettings({ storage: settingsStorage, runtime })`
       - Optional `staffCatalog` lookup when `settings.consultationSecretaryCode` is blank so `signer.nhanVienId` (`readValidatedSigner` already returns `{ ok, signer: { nhanVienId, userName, fullName, exp, isExpired, displayLabel } }`) resolves exact HIS employee `ma` + `ten` cleanly (`GET /api/his/v1/dm-nhan-vien?page=0&size=2000` or `?page=0&size=20&nhanVienId=...`), falling back to `signer.fullName` / `signer.userName` if no catalog row matches.
      - Return `{ ok: true, data: { patientId, consultationId, demographics, department, staff, fieldPayloads } }` (where `department` resolves patient's current department from `noi-tru/{id}` / `nb-dot-dieu-tri/{id}` for `Mời khoa hội chẩn *`).
   - **Action 3 — `getConsultationExtractStatus(input, deps)`:**
     - Resolve `patientId`.
     - Call `GET ${apiOrigin}/api/his/v1/nb-bien-ban-hoi-chan?page=0&size=10&dsTrangThaiHoiChan=0%2C150&nbDotDieuTriId=${patientId}`.
     - Sort via `sortConsultationsLatestFirst`.
     - If empty → `{ ok: true, data: { patientId, hasConsultations: false, hasUnsignedExtract: false, targetConsultation: null, latestConsultation: null, consultations: [] } }`.
     - Check each consultation sequentially newest-first via `GET ${apiOrigin}/api/his/v1/nb-dot-dieu-tri/phieu-in/${patientId}?${EXTRACT_PHIEU_IN_QUERY}&chiDinhTuDichVuId=${c.id}` (`EXTRACT_PHIEU_IN_QUERY = "maManHinh=023&maViTri=02301"`):
       - Stop scanning early or collect concise summary until the **latest unsigned** `P205` consultation is identified (`targetConsultation` where `formStatus.exists && !formStatus.signed`) while tracking `latestConsultation` status for badge display! (Checking up to first 5 consultations sequentially prevents burst traffic while finding any realistic unsigned record; stops immediately once first unsigned record is found AND latest record is known!).
   - **Action 4 — `signConsultationExtract(input, deps)`:**
     - Per-(origin, patient/consultation) key in-flight lock (`${apiOrigin}:patient:${patientId}` / `${apiOrigin}:consultation:${targetId}` in `inFlightMap`) matching multi-origin isolation.
     - Validate JWT `signer.nhanVienId` (`readValidatedSigner`).
     - Identify target consultation: if `input.consultationId` is supplied, check that consultation's `P205` first (or if already signed/unspecified, resolve via `getConsultationExtractStatus` to pick the latest unsigned consultation!).
     - If no unsigned `P205` exists:
       - If consultations exist and are already signed → return `{ ok: true, status: "already_signed", data: { ... }, message: "Tất cả Trích biên bản hội chẩn (P205) đã được gán ký." }` with zero writes.
       - If no consultation exists → return `{ ok: false, code: "NO_CONSULTATION_FOUND", message: "Bệnh nhân chưa có Biên bản hội chẩn nào." }`.
     - Otherwise execute exact `Ki-Trich-Bien-Ban-HC/` write sequence:
       1. `GET ${apiOrigin}/api/his/v1/nb-bien-ban-hoi-chan/trich-bien-ban?id=${targetId}&maBaoCao=trich_bien_ban` → extract `baoCaoDaInId`.
       2. `POST ${apiOrigin}/api/his/v1/nv-lich-su-ky/trinh-ky` with `{ baoCaoDaInId, trinhKyVaiTroId: null, nguoiKyId: signer.nhanVienId }`, header `uri: ${webOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/${targetId}`, `defaultPermissionMessage: "Tài khoản hiện tại không có quyền ký (QK003 - THƯ KÝ) Trích biên bản hội chẩn."`.
       3. Best-effort post-check `GET phieu-in/{patientId}?maManHinh=023&maViTri=02301&chiDinhTuDichVuId=${targetId}` to confirm `trangThai >= 10`.
7. **Service Worker Routing (`extension/src/background/his-api-service.js`):**
   - Handle `RESOLVE_CONSULTATION_PATIENT`, `GET_CONSULTATION_CONTEXT`, `GET_CONSULTATION_STATUS`, and `SIGN_CONSULTATION_EXTRACT` inside `createMessageHandler` using dedicated `consultationInFlightMap` and `resolveRequestOrigins(message, sender)`.

### Non-Functional
- `extension/src/shared/consultation-domain.js` MUST have zero `window`, `document`, or `chrome.*` references.
- Reuses `requestHisApi`, `readValidatedSigner` from `cover-sheet-service.js` without duplicating `fetch` + timeout + error normalization code.
- Injectability of `fetchImpl`, `storage`, `settingsStorage`, `runtime`, `nowMs`, `clockSkewMs`, `inFlightMap` for deterministic unit testing.

---

## How to Implement

### Step 1: Create `extension/src/shared/consultation-domain.js`
- Export `CONSULTATION_SELECT_DEFAULTS`, `CONSULTATION_TEXT_TEMPLATES`, `CONSULTATION_FIELD_SPECS`, `EXTRACT_MINUTES_SPEC`.
- Export `extractPatientDemographics`, `extractPatientDepartment`, `resolveConsultationStaff`, `buildConsultationAutofillPayload`.
- Export `sortConsultationsLatestFirst`, `selectExtractMinutesForm`, `extractExtractMinutesSignStatus`, `extractBaoCaoDaInIdFromTrichBienBan`, `buildExtractTrinhKyPayload`.

### Step 2: Verify `jwt-decoder.js` Signer Contract (No Breaking Edit Needed)
- Keep existing `extension/src/shared/jwt-decoder.js` intact: `readValidatedSigner` ALREADY parses HIS JWT claims (`nhanVienId`, `user_name`, `full_name`, `exp`) into `{ ok: true, signer: { nhanVienId, userName, fullName, exp, isExpired, displayLabel } }` (note: HIS JWT does not embed employee `ma` like `VD0xxxx`, so `consultation-service.js` resolves `ma` from `staffCatalog` by `signer.nhanVienId` when `consultationSecretaryCode` is unset, falling back to `signer.fullName` / `signer.userName`).

### Step 3: Create `extension/src/background/consultation-service.js`
- Implement `resolveConsultationPatientId`, `getConsultationContext`, `getConsultationExtractStatus`, `signConsultationExtract`.
- Ensure early exit and clear Vietnamese clinician error messages for missing bearer token, `403` missing `QK003` signing permission, `NO_CONSULTATION_FOUND`, or transient network errors.

### Step 4: Modify `extension/src/background/his-api-service.js`
- Import the 4 consultation service functions from `./consultation-service.js`.
- Allocate `const consultationInFlightMap = deps.consultationInFlightMap ?? new Map();`.
- Dispatch `RESOLVE_CONSULTATION_PATIENT`, `GET_CONSULTATION_CONTEXT`, `GET_CONSULTATION_STATUS`, and `SIGN_CONSULTATION_EXTRACT` cleanly with `resolveRequestOrigins(message, sender)`.

---

## Files to Create / Modify

- **Create:** `extension/src/shared/consultation-domain.js` — Pure Hội chẩn clinical template builders, demographic formatters, staff role resolvers, and `P205` Trích BBHC helpers.
- **No Change Needed:** `extension/src/shared/jwt-decoder.js` — Already returns `{ ok, signer: { nhanVienId, userName, fullName, exp, isExpired, displayLabel } }`; keep existing public contract untouched.
- **Create:** `extension/src/background/consultation-service.js` — Stateless background orchestration for Hội chẩn context, `P205` status polling, patient ID resolution, and Cap 1 `THƯ KÝ` signing.
- **Modify:** `extension/src/background/his-api-service.js` — Register the 4 consultation message handlers with origin routing and dedicated in-flight deduplication.
- **Create (Test Only):** `extension/test/v5-phase-03-consultation-and-extract-signing.test.mjs` — Phase 03 test suite.

---

## Dependencies

- Phase 01 (`HIS_ORIGIN_PAIRS`, `MESSAGE_TYPES`, `EXTRACT_*` constants, `sanitizeDischargeSettings`, `resolveRequestOrigins`).
- Phase 02 (`cover-sheet-service.js` origin-aware `requestHisApi` and `readValidatedSigner`).

---

## Constraints

- Strict selection of `ma === "P205"` (`trich_bien_ban`, `baoCaoId: 41`) when scanning consultation `phieu-in` arrays; ignore unrelated print forms in `phieu-in?maManHinh=023`.
- Never hardcode a personal `nguoiKyId` (e.g., never hardcode `4586`); always extract `nguoiKyId` from the authenticated user's JWT (`signer.nhanVienId`).
- Default `Thư ký` follows the logged-in user unless overridden in Settings; `Chủ trì` and `Phẫu thuật viên chính` (`13. Phẫu thuật viên chính *`) follow Settings; `Mời khoa hội chẩn *` defaults to patient's current department; `12. Loại PT *` defaults to `"Theo yêu cầu"`.
- Corrected Vietnamese medical text MUST be exact: `"Tim đều, T1, T2 rõ"` and `"Các xét nghiệm trong giới hạn bình thường"`.

---

## Acceptance Criteria

1. `buildConsultationAutofillPayload` outputs exact ordered Phase A triggers (`Cấp hội chẩn`="Hội chẩn khoa" → `Tiên lượng`="Nặng" → `Loại hội chẩn`="Hội chẩn thông qua mổ"), resolves `moiKhoaHoiChan` from `tenKhoaNb`/`khoaNbVietTat`, sets `loaiPt`="Theo yêu cầu", generates `"Bệnh nhân Nữ 42 tuổi, vào viện với lí do..."` for `gioiTinh: 2, tuoi: 42` in `truocPt` (`2. Tóm tắt tình trạng trước mổ *`), includes `"Tim đều, T1, T2 rõ"` and `"Các xét nghiệm trong giới hạn bình thường"`, and preserves `thuKy` matching logged-in JWT user when `consultationSecretaryCode` is blank.
2. `getConsultationExtractStatus` inspects multiple consultation records (`134593`, `132074`), prioritizes `134593` by `thoiGianThucHien` desc, and sets `hasUnsignedExtract: true` ONLY when at least one record has unsigned `P205` (`trangThai === 0`).
3. If the newest consultation (`134593`) is already signed (`trangThai: 10`) and an older consultation (`132074`) is unsigned (`trangThai: 0`), `targetConsultation.id` selects `"132074"` accurately; if all are signed, `hasUnsignedExtract` is `false`.
4. `signConsultationExtract` calls `GET trich-bien-ban`, `POST trinh-ky` with `{ baoCaoDaInId, trinhKyVaiTroId: null, nguoiKyId }`, and post-check `phieu-in`, skipping writes cleanly on retry when already signed, and aborting safely on `403` permission errors.
5. `RESOLVE_CONSULTATION_PATIENT` accurately resolves `consultationId = "134593"` to `patientId = "587722"` via `/api/his/v1/nb-bien-ban-hoi-chan/134593`.

---

## Comprehensive File-Based Test

- **Test File:** `extension/test/v5-phase-03-consultation-and-extract-signing.test.mjs`
- **Execution Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v5-phase-03-consultation-and-extract-signing.test.mjs`
- **Required Test Cases Covered Inside This Single File:**
  1. **Demographics, Department & Typo-Clean Clinical Template Generation:** Tests `gioiTinh: 1` (Nam), `gioiTinh: 2` (Nữ), `ngaySinh` fallback age math in `+07:00`, missing demographics fallback, `extractPatientDepartment` (`tenKhoaNb`/`khoaNbVietTat`), ordered triggers (`Hội chẩn khoa` → `Nặng` → `Hội chẩn thông qua mổ`), `12. Loại PT *` (`"Theo yêu cầu"`), `"Tim đều, T1, T2 rõ"`, and `"Các xét nghiệm trong giới hạn bình thường"`.
  2. **Staff Role Resolution (`Chủ trì`, `Phẫu thuật viên chính`, `Thư ký`):** Verifies default `VD01244 - Đỗ Mạnh Hùng` for Chair/Surgeon and dynamic logged-in JWT user fallback for `Thư ký`, plus explicit Settings override for all 3 roles.
  3. **Consultation List Sorting & `P205` Status Scanning Matrix:** Verifies `0` consultations → `hasUnsignedExtract: false`; 2 consultations where newest (`134593`) unsigned → selects `134593`; newest signed & older (`132074`) unsigned → selects `132074`; both signed → `hasUnsignedExtract: false, allSigned: true`.
  4. **Full `P205` Signing & Idempotency Flow on `https://his.vdug.org`:** Verifies `GET trich-bien-ban` (`baoCaoDaInId: 29863046`), `POST trinh-ky` (`{ baoCaoDaInId: 29863046, trinhKyVaiTroId: null, nguoiKyId: 4586 }`), post-check `phieu-in`, idempotent zero-write when already signed, concurrent in-flight dedup, and `403 SIGNING_PERMISSION_DENIED` handling.
  5. **Background Message Routing (`createMessageHandler`):** Exercises `RESOLVE_CONSULTATION_PATIENT`, `GET_CONSULTATION_CONTEXT`, `GET_CONSULTATION_STATUS`, and `SIGN_CONSULTATION_EXTRACT` with origin-pair routing and authorized sender enforcement.
