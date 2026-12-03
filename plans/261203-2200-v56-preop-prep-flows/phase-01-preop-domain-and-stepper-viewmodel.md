# Phase 01: Pre-Op Domain, Local Date/Time Helpers & Stepper View-Model

**Status:** ✅ Completed  
**Dependencies:** None (`v5.5` baseline; reuses `TEMPLATE_CASES` from `extension/src/shared/constants.js` and `isPlainObject` from `extension/src/shared/cover-sheet-domain.js`)  
**Single Verification Test:** `extension/test/v56-phase-01-preop-domain-and-viewmodel.test.mjs`

---

## 1. Objective

Build the 100% pure domain, local date/time composition, HIS API payload builders/selectors, finite-state-machine (FSM) transition validators, and Tab 2 pre-operative stepper view-model in `extension/src/shared/` with zero `chrome.*` or DOM dependencies.

---

## 2. Scope

**In Scope:**
- `extension/src/shared/constants.js` (pre-op constants, message types, storage key prefix)
- `extension/src/shared/preop-domain.js` (new pure domain module)
- `extension/src/shared/ui-helpers.js` (`computePreopPanelDisplay()` pure view-model)
- `extension/test/v56-phase-01-preop-domain-and-viewmodel.test.mjs`

**Out of Scope:**
- MV3 Service Worker HTTP orchestration and `chrome.storage.session` persistence (Phase 02)
- Popup HTML/CSS/JS and Shadow DOM Floating Widget UI changes (Phase 03)
- Anonymized capture fixtures and legacy test reconciliation (Phase 04)

---

## 3. Dependencies

- `extension/src/shared/constants.js` (`TEMPLATE_CASES`, `HIS_API_ORIGIN`, `HIS_WEB_ORIGIN`)
- `extension/src/shared/cover-sheet-domain.js` (`isPlainObject`)

---

## 4. Requirements

### Functional
1. **Pre-Op Constants (`extension/src/shared/constants.js`):**
   - `PREOP_STAGES = Object.freeze({ IDLE: "IDLE", CARE_CREATED: "CARE_CREATED", ENEMA_ORDERED: "ENEMA_ORDERED", COMPLETED: "COMPLETED" })`
   - `PREOP_CARE_PROGRESS_BY_CASE = Object.freeze({ [TEMPLATE_CASES.LUNG]: "BỆNH NHÂN CÓ LỊCH MỔ, NHỊN ĂN, VỆ SINH THÂN THỂ. 01 ÁO NẸP CỘT SỐNG THẮT LƯNG CỨNG.", [TEMPLATE_CASES.CO]: "BỆNH NHÂN CÓ LỊCH MỔ, NHỊN ĂN, VỆ SINH THÂN THỂ. 01 COLIER CỔ" })`
   - `PREOP_MEAL_PROGRESS_TEXT = "suất ăn"`, `PREOP_CARE_LEVEL_ID = 2`, `PREOP_TREATMENT_SHEET_TYPE = 10`
   - `PREOP_ENEMA_SERVICE_CODE = "09090090"`, `PREOP_ENEMA_FALLBACK_ID = 17891`
   - `PREOP_ORDER_SET_ID = 21605`, `PREOP_PHARMACY_CODE = "KL"`, `PREOP_FALLBACK_PHARMACY_ID = 402`, `PREOP_DRUG_ORDER_TYPE = 20` (always send `loaiDonThuoc: 20` on `POST nb-dv-thuoc`; never copy `10`/`30` from `kho-ton-kho`)
   - `PREOP_DRUG_ACTIVE_REFUND_STATES = "0,10,20"`, `PREOP_SERVICE_ACTIVE_REFUND_STATES = "0,10,20,40,42"`
   - `PREOP_MEAL_SERVICE_CODE = "PT00.Trưa"`, `PREOP_MEAL_FALLBACK_ID = 25236`, `PREOP_MEAL_TYPE_ID = 2`
   - `TREATMENT_SHEET_FORM_CODE = "P088"`, `TREATMENT_SHEET_REPORT_CODE = "EMR_BA077"`, `TREATMENT_SHEET_REPORT_ID = 369`, `TREATMENT_SHEET_PHIEU_IN_QUERY = "maManHinh=007&maViTri=00701&dsChiDinhTuLoaiDichVu=210"`
   - `PREOP_DATE_MAX_OFFSET = 5`, `PREOP_CARE_DEFAULT_DATE_OFFSET = 0`, `PREOP_MEAL_DEFAULT_DATE_OFFSET = 1`
   - `STORAGE_KEYS.PREOP_PIPELINE_PREFIX = "hisPreopPipeline::"`
   - `MESSAGE_TYPES` additions: `GET_PREOP_PIPELINE_STATE`, `RUN_PREOP_CARE_LEVEL2`, `RUN_PREOP_ENEMA`, `RUN_PREOP_MEDICINE`, `RUN_PREOP_MEAL`, `PREOP_PIPELINE_UPDATED`.

2. **Timezone-Safe Local Date/Time Helpers (`extension/src/shared/preop-domain.js`):**
   - `extractIsoDatePrefix(raw)`: pure regex/slice extractor (`/^\d{4}-\d{2}-\d{2}/`) to extract `"YYYY-MM-DD"` from fields such as `ngaySinh` (`"1963-10-25T00:00:00+07:00"` -> `"1963-10-25"`) and `thoiGianVaoVien` (`"2026-12-03T00:13:02+07:00"` -> `"2026-12-03"`) without `new Date()` UTC shifting.
   - `normalizeDateOffset(rawOffset, fallback = 0)`: parses integer `0..PREOP_DATE_MAX_OFFSET` (`0..5`), returning `fallback` when out of range or non-finite.
   - `buildPreopDateOptions(nowDate = new Date(), maxOffset = PREOP_DATE_MAX_OFFSET)`: constructs each day via `new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() + offset)` to return 6 entries `{ offset, dateKey: "YYYY-MM-DD", displayDate: "DD/MM/YYYY", label }` where `offset === 0` -> `"Hôm nay (DD/MM/YYYY)"`, `offset === 1` -> `"Ngày mai (DD/MM/YYYY)"`, `offset >= 2` -> `"+${offset} ngày (DD/MM/YYYY)"`.
   - `resolveSelectedDateKey(dateKeyOrOffset, nowDate = new Date(), fallbackOffset = 0)`: accepts either a valid `"YYYY-MM-DD"` key (verified within `0..5` days or matching ISO calendar format) or numeric offset `0..5` and resolves the local `"YYYY-MM-DD"` string.
   - `composePreopLiveTimestamp(dateKeyOrOffset, nowDate = new Date())`: combines the resolved local `"YYYY-MM-DD"` date with `nowDate.getHours()`, `getMinutes()`, `getSeconds()` to return `"YYYY-MM-DD HH:mm:ss"`.
   - `composePreopMealTimestamps(dateKeyOrOffset, nowDate = new Date())`: returns `{ dateKey: "YYYY-MM-DD", sheetTimestamp: "YYYY-MM-DD 06:00:00", executionIsoTimestamp: "YYYY-MM-DDT06:00:00+07:00" }`.

3. **FSM & Session State Helpers (`extension/src/shared/preop-domain.js`):**
   - `buildPreopSessionKey(apiOrigin, patientId, signerNhanVienId)` -> `"hisPreopPipeline::${origin}::${patientId}::${signerNhanVienId}"`.
   - `createDefaultPreopSessionState()` -> `{ stage: PREOP_STAGES.IDLE, toDieuTriId: null, thoiGianYLenh: null, templateCase: TEMPLATE_CASES.LUNG, mealOrderedDates: [], pendingMealsByDate: {}, updatedAt: null }`.
   - `sanitizePreopSessionState(raw)` -> enforces valid `PREOP_STAGES`, resets to `IDLE` if `stage` is `CARE_CREATED` or `ENEMA_ORDERED` without a positive numeric `toDieuTriId`, deduplicates `mealOrderedDates` (`YYYY-MM-DD[]`), and sanitizes `pendingMealsByDate` (lightweight map `{ [dateKey]: { toDieuTriId, thoiGianYLenh, mealOrdered } }` with valid `YYYY-MM-DD` keys, positive numeric `toDieuTriId`, boolean `mealOrdered`, pruning any `dateKey` already in `mealOrderedDates`).
   - `validatePreopStageTransition(state, action)` where `action` is `"care" | "enema" | "medicine" | "meal"`:
     - `"care"` requires `stage === PREOP_STAGES.IDLE`.
     - `"enema"` requires `stage === PREOP_STAGES.CARE_CREATED` and positive `toDieuTriId`.
     - `"medicine"` requires `stage === PREOP_STAGES.ENEMA_ORDERED` and positive `toDieuTriId`.
     - `"meal"` is independent of `stage` (checks `mealOrderedDates` separately for same-day duplicate prevention).

4. **HIS Payload Builders & Selectors (`extension/src/shared/preop-domain.js`):**
   - `selectLatestVitalSigns(vitalsList)`: explicitly picks the record with the highest `thoiGianThucHien` (never blindly `vitalsList[0]`, as live HIS returns unsorted entries where index `1` can be newer than index `0`).
   - `selectLatestTreatmentSheet(sheets)`: picks the treatment sheet with the highest `thoiGianYLenh` (tie-breaking by descending `id`).
   - `extractHisBatchItemError(resJson)`: inspects array responses (`resJson?.data`) for any item where `typeof item?.code === "number" && item.code !== 0`, returning `{ code, message }` (catches HTTP 200 `{ code: 0, data: [{ code: 7902, message }] }` batch failures across Enema, Medicine, and Meal).
   - `buildTreatmentSheetCreatePayload({ patientId, signerNhanVienId, thoiGianYLenh, dienBienBenh, cheDoChamSocId = 2, patientDetail, noiTruDetail, latestVitalSigns, latestSheet })`:
     - Derives `khoaChiDinhId = noiTruDetail?.khoaNbId ?? patientDetail?.khoaId ?? latestSheet?.khoaChiDinhId ?? null`.
     - Because `GET /api/his/v1/nb-to-dieu-tri/tong-hop` omits `dsMoTaChinh`, `dsMoTaKemTheo`, and `moTaChanDoan`, ALWAYS synthesize them by mapping `{ id: item.id, maChanDoan: item.ma, tenChanDoan: item.ten, defaultTenChanDoan: item.ten }` from `latestSheet?.dsCdChinh` / `latestSheet?.dsCdKemTheo` (falling back to `noiTruDetail?.dsCdChinh` / `noiTruDetail?.dsCdKemTheo`), and set `moTa` from `latestSheet?.moTa || noiTruDetail?.moTa` or formatted ICD descriptions.
     - Attaches `thongTinChiSoSong` (from `selectLatestVitalSigns`, or `null`), `dienBienChuyenKhoa: { saLechIol: null, rachMongMat: null, rotIol: null, rachBaoSau: null }`, `theoDoiDacBiet: false`, `loai: 10`, `cheDoAn: null`, `dsCheDoAnId: null`, `nbDotDieuTriId: String(patientId)`.
   - **Enema (`Thụt tháo`):** `selectEnemaServiceItem(items)`, `selectWardExecutionRoom(dsPhongThucHien, maKhoaNb)` (matches `room.ma` starting with `${maKhoaNb}.` such as `B015.TTPT` -> `phongId: 2706`, falling back to first room with `phongId`), `selectPreferredPaymentType(dsLoaiHinhThanhToan, loaiDoiTuongId)` (filters matching `loaiDoiTuongId` when present, sorts by descending `uuTien`), `hasExistingEnemaOrder(serviceItems)` (checks `ma === "09090090"` or `dichVuId === 17891`), `buildEnemaTinhTienPayload(...)`, `buildEnemaCreatePayload(...)` (propagates `giaBaoHiem` & `giaKhongBaoHiem` from `tinhTienItem.nbDichVu`, sets `nbDvKyThuat.quayTiepDonId`, `nbChanDoan: { cdSoBo: "" }`, `thanhTien: 0`, and `thoiGianThucHien` at both root and `nbDichVu`).
   - **Medicine (`Thuốc cbm cs`):** `selectInpatientPharmacy(pharmacies)` (prefers `ma === "KL"` or `id === 402`), `partitionOrderSet21605Items(stockItems, existingDrugItems)` (extracts `soLuongChiDinh = item.soLuongChiDinh ?? item.soLuong1Lan ?? 1`, `soLan1Ngay = item.soLan1Ngay ?? 1`, `soLuong1Lan = item.soLuong1Lan ?? soLuongChiDinh`, `cachDung = item.cachDung || "Ngày " + soLan1Ngay + " lần"`; partitions into `{ alreadyOrdered, toOrder, outOfStock }`), `buildMedicineTinhTienPayload(items, ctx)` (accepts array of `toOrder` items), `buildMedicineInteractionPayload(items, ctx)` (accepts array of `toOrder` items with `_dichVuId` for pre-prescribe `POST tuong-tac-thuoc`), `buildMedicineCreatePayload(items, ctx)` (accepts array of `toOrder` items and ALWAYS sets `loaiDonThuoc: PREOP_DRUG_ORDER_TYPE` [`20`], never copying `10`/`30` from `kho-ton-kho`), `isDeptHeadAgreed(sheetDetail)` (checks `yKienTruongKhoa === "Đồng ý" || YKienTruongKhoa === "Đồng ý"`), `buildDeptHeadAgreePatchPayload(sheetDetail, listPhieu)` (sets camelCase `yKienTruongKhoa: "Đồng ý"` and numeric `nbDotDieuTriId: Number(patientId)`).
   - **Meal (`Suất ăn`):** `selectPreopMealServiceItem(items)` (prefers `ma === "PT00.Trưa"` or `dichVuId === 25236`, extracting `loaiBuaAnId = item.dsLoaiBuaAnId?.[0] ?? PREOP_MEAL_TYPE_ID`), `hasExistingMealOrder(mealItems, serviceCodeOrId)` (matches `dichVuId === 25236` or `ma === "PT00.Trưa"` or `loaiBuaAnId === 2` for idempotent retry check-before-act), `buildMealTinhTienPayload(...)`, `buildMealCreatePayload(...)` (`loaiBuaAnId: 2`, `loaiChiDinh: 0`, `soLuong: 1`).
   - **`P088` Signing:** `selectTreatmentSheetP088Entry(phieuInJson, toDieuTriId)` & `extractP088SignStatus(phieuInJson, toDieuTriId)` (selects `P088`/`EMR_BA077`/`baoCaoId: 369`, matches `dsSoPhieu` item with `String(soPhieu) === String(toDieuTriId)`, and computes `signed = Number(entry.trangThai) > 0 || (Array.isArray(entry.dsChuKy) && entry.dsChuKy.length > 0)` covering both `trangThai: 10` assigned and `trangThai: 60` signed), `buildP088PreSignPatchPayload(editorData, { forceDeptHeadAgree })` (projects `editorData.dsToDieuTri[0]`, sets `yKienTruongKhoa`, `YKienTruongKhoa`, and `yKienTruongKhoaTruocKy` to `"Đồng ý"` when `forceDeptHeadAgree === true`, builds `moTaToDieuTri`, `trangThaiTruocKy`, and `sttHienThi` entries `{ id, sttHienThi: d.sttHienThi ?? null, thuocChiDinhNgoai: Boolean(d.thuocChiDinhNgoai) }` from `dsThuoc`), `buildP088TrinhKyPayload({ patientId, toDieuTriId, signerNhanVienId, editorData, patchedSheet })` (`soPhieu: String(toDieuTriId)`, `nbDotDieuTriId: String(patientId)`, `baoCaoId: 369`, `khoaChiDinhId: null`, `khoaThucHienId: null`, `chuKySo: 1`, `viTri: 1`, `nguoiKyId: signerNhanVienId`, `duLieu: { ...editorData, dsToDieuTri: [patchedSheet], duLieu1: editorData?.duLieu1 ?? { thanhTien: null } }`), `buildDrugSttHienThiPayload(dsThuoc)`.

5. **Pure Stepper View-Model (`extension/src/shared/ui-helpers.js`):**
   - `computePreopPanelDisplay(state = {})` returns `{ hasPatient, stage, busy, busyAction, stageBadgeText, stageBadgeTone, careToggleDisabled, careDateDisabled, careEnabled, enemaEnabled, medicineEnabled, mealEnabled, mealDateDisabled, careButtonText, enemaButtonText, medicineButtonText, mealButtonText }`:
     - When `hasPatient` is `false`: all 4 buttons disabled, stageBadgeText `"Chưa chọn BN"`.
     - `stage === "IDLE"`: `careEnabled: !busy`, `enemaEnabled: false`, `medicineEnabled: false`, `careToggleDisabled: busy`, `careDateDisabled: busy`, `stageBadgeText: "Bước 1/3: Chờ CS cấp 2"`.
     - `stage === "CARE_CREATED"`: `careEnabled: false`, `enemaEnabled: !busy`, `medicineEnabled: false`, `careToggleDisabled: true`, `careDateDisabled: true`, `stageBadgeText: "Bước 2/3: Chờ Thụt tháo"`.
     - `stage === "ENEMA_ORDERED"`: `careEnabled: false`, `enemaEnabled: false`, `medicineEnabled: !busy`, `careToggleDisabled: true`, `careDateDisabled: true`, `stageBadgeText: "Bước 3/3: Chờ Thuốc & ký"`.
     - `stage === "COMPLETED"`: all 3 pipeline buttons disabled, `stageBadgeText: "Đã xong 3 bước CBM"` (`badge-ok`).
     - `mealEnabled`: `hasPatient && !busy && !mealAlreadyOrderedForSelectedDate`; `mealButtonText`: `busyAction === "meal" ? "Đang đặt Suất ăn..." : mealAlreadyOrderedForSelectedDate ? "Đã đặt Suất ăn" : "Suất ăn"`.

### Non-Functional
- Zero `window`, `document`, or `chrome.*` references in `constants.js`, `preop-domain.js`, and `ui-helpers.js`.
- Zero `.toISOString()` calls anywhere in `preop-domain.js`.

---

## 5. How to Implement

1. Update `extension/src/shared/constants.js` to append all `PREOP_*`, `TREATMENT_SHEET_*`, `STORAGE_KEYS.PREOP_PIPELINE_PREFIX`, and `MESSAGE_TYPES` constants cleanly without altering existing exports.
2. Create `extension/src/shared/preop-domain.js` exporting the local calendar/timestamp helpers, FSM state sanitizer & transition validator, and pure HIS payload builders/selectors. Ensure `buildTreatmentSheetCreatePayload` gracefully handles both patients with prior treatment sheets (`latestSheet`) and newly admitted patients without prior sheets (`noiTruDetail` fallback), and preserves numeric/string types expected by HIS (`nbDotDieuTriId: String(patientId)` on `POST nb-to-dieu-tri`, numeric `Number(patientId)` on `tinh-tien`/order payloads).
3. Update `extension/src/shared/ui-helpers.js` to export `computePreopPanelDisplay(state = {})`.

---

## 6. Files to Create / Modify

- **Modify:** `extension/src/shared/constants.js` — add v5.6 pre-op constants, storage prefix, and message types.
- **Create:** `extension/src/shared/preop-domain.js` — pure domain logic for 6-day local date options, live/06:00 timestamps, FSM rules, and HIS payloads.
- **Modify:** `extension/src/shared/ui-helpers.js` — export `computePreopPanelDisplay()`.
- **Create:** `extension/test/v56-phase-01-preop-domain-and-viewmodel.test.mjs` — single comprehensive verification test for Phase 01.

---

## 7. Constraints

- Do not touch any background services (`extension/src/background/*`), content scripts (`extension/src/content/*`), or popup files (`extension/src/popup/*`) in Phase 01.
- Do not call `.toISOString()` in `preop-domain.js` (to avoid `00:00–06:59` GMT+7 day-shift bugs).
- Run only `v56-phase-01-preop-domain-and-viewmodel.test.mjs` when verifying Phase 01.

---

## 8. Acceptance Criteria

- [x] `buildPreopDateOptions()` returns 6 local date options (`offset = 0..5`) and correctly rolls over month/year boundaries (e.g., `2026-12-31 + 2 days` -> `2027-01-02`), while `extractIsoDatePrefix()` preserves `YYYY-MM-DD` without UTC shifts.
- [x] `composePreopLiveTimestamp()` and `composePreopMealTimestamps()` preserve local date even at `00:15:00+07:00` (never shifting backward to UTC yesterday).
- [x] `validatePreopStageTransition()` strictly enforces `IDLE -> CARE_CREATED -> ENEMA_ORDERED -> COMPLETED`, rejecting `"enema"` at `IDLE`, `"medicine"` at `CARE_CREATED`, and `"care"` after `CARE_CREATED`, and `sanitizePreopSessionState()` safely cleans `pendingMealsByDate`.
- [x] `partitionOrderSet21605Items()` accurately separates stocked items, out-of-stock items (`Agatop` `soLuongKhaDung: 0`), and already-ordered drugs; batched `buildMedicine*` builders send `loaiDonThuoc: 20` and `_dichVuId` properly.
- [x] `selectLatestVitalSigns()`, `selectLatestTreatmentSheet()`, `extractHisBatchItemError()`, `hasExistingMealOrder()`, `extractP088SignStatus()` (`0` vs `10` vs `60`), and all payload builders match the exact field structures observed in the 7 captures.
- [x] `computePreopPanelDisplay()` produces accurate button locks, toggle/date locks, busy labels, and meal duplicate-date disables across all states.
- [x] Static purity check confirms zero `chrome.*`, `window`, `document`, and `.toISOString()` references in `preop-domain.js` and `ui-helpers.js`.

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v56-phase-01-preop-domain-and-viewmodel.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v56-phase-01-preop-domain-and-viewmodel.test.mjs`

Test cases covered:
1. `extractIsoDatePrefix`, `buildPreopDateOptions`, `composePreopLiveTimestamp`, and `composePreopMealTimestamps` across midnight/early-morning GMT+7 (`00:15:00+07:00`) and year-end rollover (`2026-12-31`).
2. `sanitizePreopSessionState` (including `pendingMealsByDate` cleanup/pruning and corrupt/missing `toDieuTriId` self-healing back to `IDLE`) & `validatePreopStageTransition` across all `PREOP_STAGES x actions` combinations.
3. `selectLatestVitalSigns` (picking highest `thoiGianThucHien` at index `1` over index `0`), `selectLatestTreatmentSheet`, `buildTreatmentSheetCreatePayload` (synthesizing `dsMoTaChinh`/`dsMoTaKemTheo` from both `latestSheet` and `noiTruDetail` fallback for `Mổ lưng` and `Mổ cổ`), `extractHisBatchItemError`, `selectWardExecutionRoom` (`B015.TTPT`), `selectPreferredPaymentType`, `hasExistingEnemaOrder`, `partitionOrderSet21605Items` (partial stock, all OOS, full stock, duplicate drug), batched `buildMedicine*` arrays (`loaiDonThuoc: 20`, `_dichVuId`), `hasExistingMealOrder`, `selectTreatmentSheetP088Entry` + `extractP088SignStatus` (`trangThai: 0` vs `10` vs `60`), and `buildP088PreSignPatchPayload` / `buildP088TrinhKyPayload`.
4. `computePreopPanelDisplay` state matrix across `no patient`, `IDLE`, `CARE_CREATED`, `ENEMA_ORDERED`, `COMPLETED`, `busyAction` states, and `mealOrderedDates` lock.
5. Static AST/regex check ensuring zero `.toISOString()`, `chrome.`, `window`, or `document` leaks in `preop-domain.js` and `ui-helpers.js`.
