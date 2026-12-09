# Phase 01: Shared Constants, Pure 2-Level `P478` + Director (`P036`/`P060`) Domain & UI View-Models

**Status:** ✅ Completed  
**Dependencies:** `v5.11` baseline (`extension/src/shared/constants.js`, `extension/src/shared/cover-sheet-domain.js`, `extension/src/shared/referral-domain.js`, `extension/src/shared/ui-helpers.js`)  
**Single Verification Test:** `extension/test/v512-phase-01-p478-two-level-domain-and-viewmodel.test.mjs`

---

## 1. Objective

Add pure, dependency-free domain constants, shared placeholder-safe Level-2 signature detection (`isSignatureEntryAssigned`), 2-level `P478` extraction & Level-2 payload construction (`ki-to-bia/`), `Gán kí thủ trưởng` (`P036`/`P060` Level 2) gating, payload & status extraction (`Gan-ki-thu-truong/`), and pure UI view-models (`computeCoverSheetDisplay` Option 4A + `computeDirectorTwoFormsDisplay`) across `extension/src/shared/`.

---

## 2. Scope

**In Scope:**
- `extension/src/shared/constants.js` (Level-2 `P478` constants + `MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS` + `DIRECTOR_SIGN_FORM_SPECS`)
- `extension/src/shared/cover-sheet-domain.js` (`isSignatureEntryAssigned`, `selectCoverSheetForm`, `findSignatureByLevel`, `resolveCoverSheetRequiredLevels`, `extractCoverSheetSignStatus`, `flattenCoverSheetLevel2DuLieu`, `buildCoverSheetLevel2TrinhKyPayload`)
- `extension/src/shared/referral-domain.js` (`isFormEntryLevel1DigitallySigned`, `isFormEntryLevel2Assigned`, `buildDirectorLevel2TrinhKyPayload`, `extractDirectorTwoFormStatus`, `directorTwoForms` field on `extractFourFormStatuses`)
- `extension/src/shared/ui-helpers.js` (Option 4A `computeCoverSheetDisplay` + `computeDirectorTwoFormsDisplay`)
- Creation of `extension/test/v512-phase-01-p478-two-level-domain-and-viewmodel.test.mjs`

**Out of Scope:**
- Background API orchestration and KCV catalog caching (Phase 02)
- Popup HTML/CSS/JS UI bindings and settings forwarding (Phase 03)
- Fixture extraction, legacy test reconciliation, `esbuild` dist bundle, and QA checklist (Phase 04)

---

## 3. Requirements

### Functional
1. **`extension/src/shared/constants.js` Additions:**
   - Export `COVER_SHEET_LEVEL2_SIGN_LEVEL = 2`, `COVER_SHEET_LEVEL2_SIGN_POSITION = 1`, `COVER_SHEET_LEVEL2_PERMISSION_ID = REFERRAL_SIGN_PERMISSION_ID` (`2202`), and `COVER_SHEET_DEFAULT_SIGN_LEVELS = 2`.
   - Export `DIRECTOR_SIGN_LEVEL = 2`, `DIRECTOR_SIGN_PERMISSION_ID = REFERRAL_SIGN_PERMISSION_ID` (`2202`), and `DIRECTOR_SIGN_FORM_SPECS = Object.freeze([DISCHARGE_CERT_FORM_SPEC, SURGERY_CERT_FORM_SPEC])`.
   - Add `SIGN_DIRECTOR_TWO_FORMS: "SIGN_DIRECTOR_TWO_FORMS"` to frozen `MESSAGE_TYPES`.
2. **Placeholder-Safe Signature Helper & `P478` 2-Level Domain (`cover-sheet-domain.js`):**
   - Export `isSignatureEntryAssigned(entry)`: returns `true` only when `isPlainObject(entry)` and at least one of `entry.nguoiKyId != null`, `normalizeOptionalText(entry.tenNguoiKy) !== null`, `normalizeOptionalText(entry.nguoiKy) !== null`, `Number(entry.trangThai) >= 50`, or `normalizeOptionalText(entry.fileSauKy) !== null` holds. (Empty HIS placeholder `{ chuKySo: 2, nguoiKyId: null, tenNguoiKy: null, trangThai: 10 }` returns `false`!)
   - Update `selectCoverSheetForm(phieuInPayload)` to also expose `chuKySo: firstForm?.chuKySo ?? null` and `hasLevel2Config: group.loaiKy2 != null || group.dieuKienKy2 != null || Number(firstForm?.soCapKy) >= 2`.
   - Add `findSignatureByLevel(dsChuKy, targetLevel)` (reused by `findLevel1Signature`) and `resolveCoverSheetRequiredLevels({ formMeta, coverSheetData })` (`1` if `soCapKy === 1`, `2` if `soCapKy >= 2` or omitted/null).
   - Update `extractCoverSheetSignStatus({ formMeta, coverSheetData })`:
     - `level1Entry = findSignatureByLevel(formMeta?.dsChuKy, 1) ?? findSignatureByLevel(dataLichSuKy?.dsChuKy, 1)`
     - `level2Raw = findSignatureByLevel(formMeta?.dsChuKy, 2) ?? findSignatureByLevel(dataLichSuKy?.dsChuKy, 2)`
     - `level2AssignedEntry = isSignatureEntryAssigned(level2Raw) ? level2Raw : null`
     - `level1Signed`: `Boolean(level1Entry !== null || hasSignedTrangThai || formMeta?.lichSuKyId != null || dataLichSuKy !== null)`
     - `level2Signed`: `Boolean(level2AssignedEntry !== null || Number(formMeta?.chuKySo) >= 2 || Number(dataLichSuKy?.chuKySo) >= 2)` — NEVER inferred from `trangThai >= 10`, `lichSuKyId != null`, or an unassigned `chuKySo === 2` placeholder alone.
     - Compute `requiredLevels`, `signedLevelsCount`, `signed = Boolean(level1Signed && (requiredLevels < 2 || level2Signed))`, `level1SignerName`, `level1SignerId`, `level2SignerName`, `level2SignerId`, `level2Skipped: requiredLevels === 1`, `quyenKyTiepTheoId`, plus backward-compatible `signerName`, `signerId`, `trangThai`, `lichSuKyId`, `fileTruocKy`, `fileSauKy`.
   - Keep `buildTrinhKyPayload()` (Level 1) unchanged.
   - Add `flattenCoverSheetLevel2DuLieu(savedCoverSheetData)` (clones, runs `flattenOneLevelPlainObjects` including `lichSuKy_*`, preserves `cdTuVong: null` when null, omits `uniqKey`) and `buildCoverSheetLevel2TrinhKyPayload({ savedCoverSheetData, patientId, formMeta, lichSuKyId, nguoiKyId })` (validating positive finite `lichSuKyId` & `nguoiKyId` and returning `{ baoCaoId, soPhieu, nbDotDieuTriId, khoaChiDinhId: null, khoaThucHienId: null, duLieu, chuKySo: 2, id: validatedLichSuKyId, viTri: 1, nguoiKyId: validatedSignerId }`).
3. **`Gán kí thủ trưởng` (`P036` & `P060` Level 2) Pure Domain (`referral-domain.js`):**
   - Import `isSignatureEntryAssigned` from `./cover-sheet-domain.js` and `DIRECTOR_SIGN_FORM_SPECS`, `DIRECTOR_SIGN_LEVEL` from `./constants.js`.
   - Export `isFormEntryLevel1DigitallySigned(entry)` (Decision `3B` strict gate):
     - Requires `parsePositiveInteger(entry?.lichSuKyId) !== null` (or `l1.id`) AND Level-1 `dsChuKy` entry (matching `chuKySo === 1` or first entry when omitted) satisfying `Number(l1.trangThai) >= 50 || normalizeOptionalText(l1.fileSauKy) !== null || normalizeOptionalText(l1.thoiGianKy) !== null` (or entry-level `Number(entry.trangThai) >= 50` when `dsChuKy` omits per-level `trangThai`). Returns `false` when Level 1 is unsigned (`0`) or only assigned (`trangThai: 10`, `fileSauKy: null`, `thoiGianKy: null`).
   - Export `isFormEntryLevel2Assigned(entry)`:
     - Checks `Number(entry?.chuKySo) >= 2` OR `isSignatureEntryAssigned(findSignatureByLevel(entry?.dsChuKy, 2))` (ignoring empty placeholders where `nguoiKyId == null`).
   - Export `buildDirectorLevel2TrinhKyPayload({ lichSuKyId, nguoiKyId })`:
     - Validates positive finite integer `lichSuKyId` and `nguoiKyId`; returns exact minimal wire payload `{ id: validatedLichSuKyId, chuKySo: DIRECTOR_SIGN_LEVEL, nguoiKyId: validatedNguoiKyId }`.
   - Export `extractDirectorTwoFormStatus(forms)`:
     - Inspects `P036` and all `P060` items in `forms` (`entries` / `signedItems` + `unsignedItems`).
     - Per item computes `{ formCode, label, soPhieu, lichSuKyId, level1DigitallySigned, level2Assigned, level2SignerName, level2SignerId, blockedReason }` (`"MISSING_LICH_SU_KY_ID"` or `"LEVEL1_NOT_DIGITALLY_SIGNED"` when not ready).
     - Aggregates `{ forms: { P036, P060 }, items, existingCount, assignedCount, readyCount, blockedCount, allAssigned: existingCount > 0 && assignedCount === existingCount, hasAnyForm: existingCount > 0 }`.
   - Attach `directorTwoForms: extractDirectorTwoFormStatus(forms)` on the return object of `extractFourFormStatuses()` (zero extra API work; preserves all existing keys).
4. **Pure View-Models (`ui-helpers.js`):**
   - Update `computeCoverSheetDisplay(state)` for Option 4A (`P478: Chưa kiểm tra`, `P478: Chưa ký`, `P478: 1/2 cấp`, `P478: Đã ký (2/2)`, `P478: Đã ký`, `"Thiếu P478 cấp 2"`, `"Thiếu P478 cấp 2 & Mục B"`, and `signerSummaryText` `Cấp 1: ... · Cấp 2: ...`, with legacy `{ signed: true }` fallback).
   - Export `computeDirectorTwoFormsDisplay(state = {})`:
     - Inputs: `{ checked, busy, directorTwoForms, directorCode, directorName }`.
     - Outputs: `{ statusText, statusTone, buttonText, allAssigned, disabled, existingCount, assignedCount, readyCount, blockedCount }`.
     - Behavior:
       - Unchecked → `statusText: "Thủ trưởng (P036, P060): Chưa kiểm tra"`, `buttonText: "Gán kí thủ trưởng"`, `disabled: true`.
       - Checked & `existingCount === 0` → `statusText: "Thủ trưởng (P036, P060): Chưa có phiếu"`, `statusTone: "badge-muted"`, `disabled: true`.
       - `allAssigned` → `statusText: "Thủ trưởng (P036, P060): Đã gán (${assignedCount}/${existingCount})"`, `statusTone: "badge-ok"`, `buttonText: "Đã gán kí thủ trưởng"`, `disabled: true`.
       - Busy → `buttonText: "Đang gán kí thủ trưởng..."`, `disabled: true`.
       - Ready or partially blocked → `statusText` summarizes `${assignedCount}/${existingCount} đã gán` (plus count needing L1 digital signature when `readyCount === 0 && blockedCount > 0`), `statusTone: "badge-warn"`, `buttonText: "Gán kí thủ trưởng"`, `disabled: busy || (readyCount === 0 && blockedCount === 0)`. (Keep enabled when `blockedCount > 0` so clicking gives clear explicit `3B` feedback, or when `readyCount > 0`!)

### Non-Functional
- Zero `window`, `document`, or `chrome.*` references anywhere under `extension/src/shared/`.
- Prototype-pollution safe object cloning and key flattening (`UNSAFE_OBJECT_KEYS` guard retained).
- Zero mutations to input objects passed into domain/view-model functions.

---

## 4. How to Implement

1. **Edit `extension/src/shared/constants.js`:** Add `COVER_SHEET_LEVEL2_*`, `COVER_SHEET_DEFAULT_SIGN_LEVELS`, `DIRECTOR_SIGN_LEVEL`, `DIRECTOR_SIGN_PERMISSION_ID`, `DIRECTOR_SIGN_FORM_SPECS`, and `MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS`.
2. **Edit `extension/src/shared/cover-sheet-domain.js`:** Add/export `isSignatureEntryAssigned`, `findSignatureByLevel`, `resolveCoverSheetRequiredLevels`, update `selectCoverSheetForm` and `extractCoverSheetSignStatus`, and add `flattenCoverSheetLevel2DuLieu` + `buildCoverSheetLevel2TrinhKyPayload`.
3. **Edit `extension/src/shared/referral-domain.js`:** Import `isSignatureEntryAssigned` from `./cover-sheet-domain.js` and new constants; implement `isFormEntryLevel1DigitallySigned`, `isFormEntryLevel2Assigned`, `buildDirectorLevel2TrinhKyPayload`, `extractDirectorTwoFormStatus`, and include `directorTwoForms` in `extractFourFormStatuses()`.
4. **Edit `extension/src/shared/ui-helpers.js`:** Update `computeCoverSheetDisplay` and add `computeDirectorTwoFormsDisplay`.
5. **Create `extension/test/v512-phase-01-p478-two-level-domain-and-viewmodel.test.mjs`** covering all test cases in Section 9.

---

## 5. Files to Create/Modify

- **Modify:** `extension/src/shared/constants.js`
- **Modify:** `extension/src/shared/cover-sheet-domain.js`
- **Modify:** `extension/src/shared/referral-domain.js`
- **Modify:** `extension/src/shared/ui-helpers.js`
- **Create:** `extension/test/v512-phase-01-p478-two-level-domain-and-viewmodel.test.mjs`

---

## 6. Dependencies

- `v5.11` baseline repository state.

---

## 7. Constraints

- Do **not** change `buildTrinhKyPayload()` (`P478` Level 1) signature or `uniqKey` / `cdTuVong: {}` behavior.
- Do **not** alter `isFormEntrySigned()` (`P036`/`P060` Level-1 status inside `4 tờ` card remains unchanged).
- Do **not** introduce `chrome.*`, `window`, or `document` references in `extension/src/shared/`.

---

## 8. Acceptance Criteria

- [x] `constants.js` exports `COVER_SHEET_LEVEL2_*`, `DIRECTOR_SIGN_FORM_SPECS`, and `MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS`.
- [x] `isSignatureEntryAssigned()` rejects HIS empty Level-2 placeholders (`nguoiKyId: null, trangThai: 10`) in both `extractCoverSheetSignStatus` and `isFormEntryLevel2Assigned`.
- [x] `buildCoverSheetLevel2TrinhKyPayload` and `buildDirectorLevel2TrinhKyPayload` match `ki-to-bia/` and `Gan-ki-thu-truong/` payloads respectively.
- [x] `isFormEntryLevel1DigitallySigned` enforces Decision `3B` (`trangThai >= 50` or `fileSauKy`/`thoiGianKy` present), rejecting `trangThai: 10` assigned-only entries.
- [x] `extractDirectorTwoFormStatus` handles multi-item `P060`, missing `P060`, and `allAssigned` locking accurately.
- [x] `computeCoverSheetDisplay` (Option 4A) and `computeDirectorTwoFormsDisplay` pass all pure state matrix assertions.
- [x] `node --import ./extension/test/setup.mjs --test extension/test/v512-phase-01-p478-two-level-domain-and-viewmodel.test.mjs` passes 100% (0 failures, 0 skipped).

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v512-phase-01-p478-two-level-domain-and-viewmodel.test.mjs`

Concrete test cases:
1. **Constants & `selectCoverSheetForm` Verification:** Asserts Level-2 `P478` + `DIRECTOR_SIGN_*` constants and `MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS`, plus `selectCoverSheetForm` enrichment (`chuKySo`, `hasLevel2Config`) while rejecting `P035`.
2. **`P478` 2-Level `extractCoverSheetSignStatus` Matrix & Placeholder Guard:** Tests `0/2`, `1/2` (`chuKySo: 1`), `1/2` with empty L2 placeholder (`nguoiKyId: null, trangThai: 10` → still `level2Signed: false`!), `2/2` (`nguoiKyId` present on L2), and `soCapKy === 1` (`level2Skipped: true, signed: true`).
3. **`buildCoverSheetLevel2TrinhKyPayload` & `flattenCoverSheetLevel2DuLieu` Parity:** Verifies `id: lichSuKyId`, `chuKySo: 2`, `viTri: 1`, `nguoiKyId`, `lichSuKy_*`, `cdTuVong: null`, absence of `uniqKey`, immutability, prototype-pollution filtering, and validation errors.
4. **Director 2-Form (`P036`, `P060`) Domain & Gate `3B`:** Verifies `isFormEntryLevel1DigitallySigned` (`trangThai: 10` blocked vs `trangThai: 50` / `fileSauKy` allowed), `isFormEntryLevel2Assigned` (placeholder ignored vs assigned detected), `buildDirectorLevel2TrinhKyPayload` (`{ id, chuKySo: 2, nguoiKyId }`), and `extractDirectorTwoFormStatus` across single `P036`, multi-item `P060`, missing `P060`, and `extractFourFormStatuses().directorTwoForms`.
5. **View-Models (`computeCoverSheetDisplay` & `computeDirectorTwoFormsDisplay`) + Purity Audit:** Tests all Option 4A states (`1/2 cấp`, `Đã ký (2/2)`, `signerSummaryText`, legacy fallback), all Director UI states, and asserts 0 `window`/`document`/`chrome.` tokens across all 4 shared files.
