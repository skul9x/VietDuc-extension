# Phase 01: Shared Constants, Pure Mục A Domain (`muc-a-domain.js`) & Upgraded `computeMucADisplay` View-Model

**Status:** ✅ Completed  
**Dependencies:** `v5.12` baseline (`extension/src/shared/constants.js`, `extension/src/shared/cover-sheet-domain.js`, `extension/src/shared/ui-helpers.js`)  
**Single Verification Test:** `extension/test/v513-phase-01-muc-a-domain-and-viewmodel.test.mjs`

---

## 1. Objective

Add shared Mục A constants, implement lightweight Popup-shared pure helpers (`extractReasonFromNgoaiKhoa`, `formatMucAVitalsSummary`, LRU-50 draft map helpers) and the upgraded `computeMucADisplay` view-model inside `extension/src/shared/ui-helpers.js` (preserving v5.10's `<= 8` module bundle-splitting boundary), and create `extension/src/shared/muc-a-domain.js` (Unicode-safe Vietnamese lowercasing, HTML escaping, exact `tomtatBA.txt` rendering, injectable-RNG physiological vitals generation, `PUT`/`trinh-ky` payload builders, plus strict `===` re-exports of the lightweight helpers).

---

## 2. Scope

**In Scope:**
- `extension/src/shared/constants.js` (Mục A signing, vital range, default field, draft storage, phase, and message constants)
- `extension/src/shared/ui-helpers.js` (lightweight Mục A helpers `extractReasonFromNgoaiKhoa`, `formatMucAVitalsSummary`, `sanitizeMucADraftMap`, `getMucADraftFromMap`, `upsertMucADraftMap`, `removeMucADraftFromMap`, plus upgraded `computeMucADisplay` view-model)
- `extension/src/shared/muc-a-domain.js` (new pure domain module importing ONLY `./constants.js` and `./ui-helpers.js`, defining tiny local `isPlainObject` / `cloneJsonSafe` / `UNSAFE_OBJECT_KEYS` helpers instead of importing `cover-sheet-domain.js`, and re-exporting the lightweight helpers with `===` reference identity)
- `extension/test/v513-phase-01-muc-a-domain-and-viewmodel.test.mjs`

**Out of Scope:**
- Background API orchestration and Service Worker routing (Phase 02)
- Popup HTML/CSS/JS bindings and `chrome.storage.local` side effects (Phase 03)
- Anonymized `Muc-A-HC/` fixtures, legacy test reconciliation, `esbuild` bundle, and QA checklist (Phase 04)

---

## 3. Requirements

### Functional
1. **`extension/src/shared/constants.js` Additions:**
   - Export:
     - `MUC_A_SIGN_LEVEL = 1`
     - `MUC_A_SIGN_POSITION = 1`
     - `MUC_A_REASON_MAX_LENGTH = 100`
     - `MUC_A_REASON_WARN_THRESHOLD = 80`
     - `MUC_A_DRAFT_MAX_ENTRIES = 50`
     - `MUC_A_DRAFT_DEBOUNCE_MS = 400`
   - Export frozen `MUC_A_PHASES`:
     `{ IDLE: "IDLE", CHECKING: "CHECKING", SAVING: "SAVING", SIGNING: "SIGNING", VERIFYING: "VERIFYING", DONE: "DONE" }`
   - Export frozen `MUC_A_VITAL_RANGES`:
     - `mach`: `{ min: 70, max: 100 }`
     - `nhietDo`: `{ min: 36.5, max: 37.0, step: 0.1 }`
     - `huyetApTamThu`: `{ min: 105, max: 130 }`
     - `huyetApTamTruong`: `{ min: 60, max: 70 }`
     - `nhipTho`: `{ min: 18, max: 21 }`
   - Export frozen `MUC_A_DEFAULT_FIELDS` matching `Muc-A-HC/` BN `603797`:
     - `tienSuBanThan: "khỏe mạnh"`
     - `tienSuGiaDinh: "KHOẺ"`
     - `toanThan: "BN Tỉnh\nda niêm mạc bình thường"`
     - `tuanHoan: "Tim đều T1 T2 rõ"`
     - `hoHap: "Phổi thông khí được"`
     - `tieuHoa: "Bụng mềm không chướng"`
     - `thanTietNieu: "Hố thận hai bên không căng gồ"`
     - `coXuongKhop: "Chưa phát hiện bất thường"`
     - `taiMuiHong: "Chưa phát hiện bất thường"`
     - `rangHamMat: "Chưa phát hiện bất thường"`
     - `mat: "Chưa phát hiện bất thường"`
     - `noiTiet: "Chưa phát hiện bất thường"`
     - `tienLuong: "DÈ DẶT"`
     - `huongDieuTriMoTa: "CHUYÊN KHOA"`
   - Add `MUC_A_DRAFTS: "hisMucADrafts"` to frozen `STORAGE_KEYS`.
   - Add `AUTO_FILL_AND_SIGN_MUC_A: "AUTO_FILL_AND_SIGN_MUC_A"` and `MUC_A_PROGRESS_UPDATED: "MUC_A_PROGRESS_UPDATED"` to frozen `MESSAGE_TYPES`.

2. **Pure Text, Demographics & Vitals Helpers (`extension/src/shared/muc-a-domain.js` + `ui-helpers.js`):**
   - `extractReasonFromNgoaiKhoa(ngoaiKhoaText)` *(defined in `ui-helpers.js`, re-exported `===` from `muc-a-domain.js`)*:
     - Trims text and returns the leading segment before the first delimiter matching `[,;.\r\n]`, trimmed (empty string when blank).
   - `lowerFirstGraphemeVi(text)`:
     - Normalizes input via `String(text ?? "").trim().normalize("NFC")`.
     - Uses `new Intl.Segmenter("vi", { granularity: "grapheme" })` to extract the first grapheme cluster and lowercases it with `.toLocaleLowerCase("vi")`, preserving the remainder verbatim.
     - Always lowercases the first grapheme even for uppercase abbreviations (e.g., `"CSTL đau..."` → `"cSTL đau..."`, `"Đau vùng cổ gáy"` → `"đau vùng cổ gáy"`).
   - `escapeHtmlForEmr(text)` & `formatPlainTextToEmrHtml(text)`:
     - Escapes `&`, `<`, `>`, `"`, `'` safely, then converts `\r?\n` to `<br>`.
   - `resolvePatientGenderText(editorRecord)`:
     - Returns `"nam"` when `Number(editorRecord?.gioiTinh) === 1`, `"nữ"` when `Number(editorRecord?.gioiTinh) === 2`, otherwise `null`.
   - `resolvePatientAge(editorRecord, nowDate = new Date())`:
     - Uses `editorRecord?.tuoi` if it is a finite non-negative integer `number` or numeric integer `string` (e.g., `37` or `"37"`, rejecting `""`, `null`, `undefined`, `boolean`, negative, or fractional values).
     - Otherwise extracts `YYYY-MM-DD` prefix from `editorRecord?.ngaySinh` via `/^(\d{4})-(\d{2})-(\d{2})/`, validates calendar Y/M/D, and compares `(year, month, day)` against local `nowDate` (`getFullYear()`, `getMonth() + 1`, `getDate()`) to prevent UTC timezone off-by-one drift; returns `null` when unavailable, invalid, or in the future relative to `nowDate`.
   - `generateRandomMucAVitals(rng = Math.random)`:
     - Clamps `rng()` into `[0, 0.999999999999]` and generates inclusive values:
       - `mach`: integer `[70, 100]`
       - `nhietDo`: `Number((36.5 + Math.floor(u * 6) * 0.1).toFixed(1))` (`36.5` through `37.0`)
       - `huyetApTamThu`: integer `[105, 130]`
       - `huyetApTamTruong`: integer `[60, 70]`
       - `nhipTho`: integer `[18, 21]`
   - `buildQuaTrinhBenhLy(reasonText)`:
     - Strips trailing period(s) (`trim().replace(/\.+$/, "").trim()`) before applying `lowerFirstGraphemeVi` (handling manual overrides ending in `.`), produces `"Theo bệnh nhân kể lại, bệnh nhân bị " + lowerFirstGraphemeVi(strippedReason) + " từ lâu. Chưa điều trị gì đợt này vào Bệnh viện Việt Đức khám và điều trị. "`, and escapes HTML safely.
   - `buildTomTatBenhAn({ genderText, age, reasonText, ngoaiKhoaText })`:
     - Strips trailing period(s) (`trim().replace(/\.+$/, "").trim()`) on `reasonText` before applying `lowerFirstGraphemeVi` for `{XXX3}` (avoiding double periods before `. Khám thấy:`).
     - Formats the exact 6 lines from `tomtatBA.txt` (preserving `"lí do"`), escaping each interpolated segment and joining lines with `<br>`:
       - Line 1: `Bệnh nhân ${genderText} ${age} tuổi, vào viện với lí do ${lowerReason}. Khám thấy:`
       - Line 2: `Bệnh nhân tỉnh, da niêm mạc hồng`
       - Line 3: `Không sốt`
       - Line 4: `${formatPlainTextToEmrHtml(ngoaiKhoaText)}`
       - Line 5: `Tim đều, T1, T2 rõ`
       - Line 6: `Phổi không ran, thông khí tốt`
   - `formatMucAVitalsSummary(vitals)` *(defined in `ui-helpers.js`, re-exported `===` from `muc-a-domain.js`)*:
     - Returns `"M " + mach + " · " + nhietDo + "°C · HA " + huyetApTamThu + "/" + huyetApTamTruong + " · NT " + nhipTho`.

3. **API URL & Payload Builders (`extension/src/shared/muc-a-domain.js`):**
   - `buildMucAEditorGetUrl(patientId, formMeta = null, apiOrigin = HIS_API_ORIGIN)`:
     - Trims trailing slashes on `apiOrigin` and builds `${normalizedOrigin}/${MUC_A_API_PATH}/${encodeURIComponent(id)}?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=${String(formMeta?.kySo ?? COVER_SHEET_EDITOR_QUERY_DEFAULTS.kySo)}&maPhieuKy=${maPhieu}&nbDotDieuTriId=${id}&baoCaoId=${baoCaoId}&khongIn=${khongIn}`.
   - `buildMucAPutPayload({ editorRecord, patientId, formMeta = null, ngoaiKhoaText, reasonText = null, vitals = null, nowDate = new Date(), rng = Math.random })`:
     - Validates `editorRecord` is a plain object, `patientId` is valid, and trimmed `ngoaiKhoaText` is non-empty.
     - Resolves `resolvedReason = normalizeOptionalText(reasonText) ?? extractReasonFromNgoaiKhoa(ngoaiKhoaText)`; throws structured error (`code: "INVALID_INPUT"`) if empty or if `resolvedReason.length > MUC_A_REASON_MAX_LENGTH` (`100`).
     - Resolves `genderText = resolvePatientGenderText(editorRecord)` and `age = resolvePatientAge(editorRecord, nowDate)`; if either is `null`, throws Error with `err.code = "MISSING_PATIENT_DEMOGRAPHICS"`.
     - Clones `editorRecord` (prototype-pollution safe via local `UNSAFE_OBJECT_KEYS` guard) without mutating the input; deletes top-level `id`.
     - Overwrites all 14 `MUC_A_DEFAULT_FIELDS` **verbatim as plain text** (preserving literal `\n` in `toanThan: "BN Tỉnh\nda niêm mạc bình thường"`, matching the live `Muc-A-HC/` BN `603797` `PUT` payload).
     - Overwrites `lyDoDenKham` (HTML-escaped), `quaTrinhBenhLy`, `ngoaiKhoa` (HTML-escaped with `<br>`), `thanKinh` (identical to `ngoaiKhoa`), and `tomTatBenhAn`.
     - Merges `chiSoSong`: preserves existing `canNang`, `chieuCao`, `bmi`, `hoTro`, `thoiGian` (or defaults them to `null` if `editorRecord.chiSoSong` is missing) while setting ONLY `mach`, `nhietDo`, `huyetApTamThu`, `huyetApTamTruong`, `nhipTho`. Does **not** overwrite top-level `mach`, `nhietDo`, `huyetApTamThu`, `huyetApTamTruong`, `nhipTho` or `lyDoVaoVien`.
     - Sets HIS submission metadata: `baoCaoId: String(formMeta?.baoCaoId ?? MUC_A_REPORT_ID)`, `chiDinhTuLoaiDichVu: "201"`, `khongIn: String(formMeta?.khongIn ?? false)`, `kySo: String(formMeta?.kySo ?? true)`, `maManHinh: "006"`, `maPhieuKy: formMeta?.maPhieu ?? MUC_A_FORM_CODE`, `maViTri: "00601"`, `nbDotDieuTriId: normalizedPatientId`, `duLieu1: isPlainObject(editorRecord.duLieu1) ? cloneJsonSafe(editorRecord.duLieu1) : { thanhTien: null }`.
     - Returns `{ payload, vitals: resolvedVitals, resolvedReason, genderText, age }`.
   - `flattenMucADuLieu(savedMucAData)`:
     - Deep-clones `savedMucAData` while filtering `UNSAFE_OBJECT_KEYS` on **both top-level keys and flattened child keys**, performs 1-level plain-object flattening (`${parentKey}_${childKey}`, e.g. `chiSoSong_mach`, `benhAn_*`, `keHoachDieuTri_*`), omits `uniqKey` (matching live `Muc-A-HC/` `POST /trinh-ky` capture), and enforces numeric `baoCaoId: Number(savedMucAData.baoCaoId ?? MUC_A_REPORT_ID)` and `duLieu1: { thanhTien: null }`.
   - `buildMucATrinhKyPayload({ duLieu, patientId, formMeta = null, nguoiKyId })`:
     - Validates positive finite integer `nguoiKyId`.
     - Returns `{ baoCaoId: Number(formMeta?.baoCaoId ?? MUC_A_REPORT_ID), soPhieu: formMeta?.soPhieu ?? normalizedPatientId, nbDotDieuTriId: normalizedPatientId, khoaChiDinhId: null, khoaThucHienId: null, chuKySo: MUC_A_SIGN_LEVEL, viTri: MUC_A_SIGN_POSITION, nguoiKyId: Number(nguoiKyId), duLieu }`.

4. **Pure LRU-50 Draft Map Helpers (`extension/src/shared/ui-helpers.js`, re-exported `===` from `muc-a-domain.js`):**
   - `sanitizeMucADraftMap(rawMap)`: drops invalid/`UNSAFE_OBJECT_KEYS` keys and invalid entries; preserves valid `{ ngoaiKhoa, lyDoOverride, updatedAt }` records.
   - `getMucADraftFromMap(rawMap, patientId)`: returns sanitized draft or `null`.
   - `upsertMucADraftMap(rawMap, patientId, { ngoaiKhoa, lyDoOverride }, nowMs = Date.now(), maxEntries = MUC_A_DRAFT_MAX_ENTRIES)`: removes entry if both `ngoaiKhoa` and `lyDoOverride` are empty; otherwise upserts with `updatedAt: nowMs` and evicts oldest entries by `updatedAt` when count exceeds `maxEntries`.
   - `removeMucADraftFromMap(rawMap, patientId)`: returns cloned map without `patientId`.

5. **Upgraded View-Model (`computeMucADisplay` in `extension/src/shared/ui-helpers.js`):**
   - Inputs: `{ checked, loading, busy, phase, error, mucA, ngoaiKhoaText, reasonText, reasonOverridden, hasDraft }`.
   - Retains existing return keys (`exists`, `signed`, `badgeText`, `badgeTone`, `subBadge`, `infoText`, `openButtonText`) for null-safe compatibility while upgrading:
     - Unsigned header `badgeText`: `"Chưa ký"` (`badgeTone: "badge-warn"`); signed header `badgeText`: `"Đã ký"` (`badgeTone: "badge-ok"`).
     - `collapsed`: `Boolean(signed)` (hides form when signed)
     - `showForm`: `Boolean(checked && exists && !signed)`
     - `openButtonText`: `checked && exists && !signed ? "Mở ↗" : "Mở Mục A [HC]"`
     - `openButtonCompact`: `Boolean(checked && exists && !signed)`
     - `submitButtonText`: maps `MUC_A_PHASES` (`SAVING` → `"Đang lưu..."`, `SIGNING` → `"Đang gán ký..."`, `VERIFYING` → `"Đang xác nhận..."`, `CHECKING` → `"Đang kiểm tra..."`, default → `"Làm mục A"`)
     - `reasonVisible`: `trimmedNgoaiKhoa.length > 0`
     - `reasonOverridden`: `Boolean(reasonOverridden)`
     - `reasonCharCount`: `trimmedReason.length`
     - `showReasonCounter`: `trimmedReason.length > MUC_A_REASON_WARN_THRESHOLD` (`80`)
     - `reasonOverLimit`: `trimmedReason.length > MUC_A_REASON_MAX_LENGTH` (`100`)
     - `canSubmit`: `Boolean(checked && exists && !signed && !busy && !loading && trimmedNgoaiKhoa.length > 0 && trimmedReason.length > 0 && !reasonOverLimit)`
     - `showDraftIndicator`: `Boolean(hasDraft)`
     - `showClearButton`: `trimmedNgoaiKhoa.length > 0 || Boolean(reasonOverridden)`
     - Compact `infoText` when signed: `signerName ? "P123 · Đã ký — " + signerName : "P123 · Đã ký"`; when unsigned: `"P123 · Chưa gán ký"`.

### Non-Functional
- Zero `window`, `document`, or `chrome.*` references in `extension/src/shared/`.
- Prototype-pollution safe object cloning/flattening (`UNSAFE_OBJECT_KEYS` guard for `__proto__`, `constructor`, `prototype`).
- Zero mutation of caller-supplied `editorRecord`, `rawMap`, or `formMeta` objects.

---

## 4. How to Implement

1. **Edit `extension/src/shared/constants.js`:** Export `MUC_A_SIGN_LEVEL`, `MUC_A_SIGN_POSITION`, `MUC_A_REASON_MAX_LENGTH`, `MUC_A_REASON_WARN_THRESHOLD`, `MUC_A_DRAFT_MAX_ENTRIES`, `MUC_A_DRAFT_DEBOUNCE_MS`, `MUC_A_PHASES`, `MUC_A_VITAL_RANGES`, `MUC_A_DEFAULT_FIELDS`, `STORAGE_KEYS.MUC_A_DRAFTS`, and `MESSAGE_TYPES.AUTO_FILL_AND_SIGN_MUC_A` / `MESSAGE_TYPES.MUC_A_PROGRESS_UPDATED`.
2. **Edit `extension/src/shared/ui-helpers.js`:** Import `MUC_A_PHASES`, `MUC_A_REASON_MAX_LENGTH`, `MUC_A_REASON_WARN_THRESHOLD`, `MUC_A_DRAFT_MAX_ENTRIES` from `./constants.js`; implement and export `extractReasonFromNgoaiKhoa`, `formatMucAVitalsSummary`, `sanitizeMucADraftMap`, `getMucADraftFromMap`, `upsertMucADraftMap`, `removeMucADraftFromMap`; and upgrade `computeMucADisplay()`.
3. **Create `extension/src/shared/muc-a-domain.js`:** Import ONLY from `./constants.js` and `./ui-helpers.js` (zero import from `cover-sheet-domain.js`, defining tiny local `isPlainObject` / `cloneJsonSafe` / `UNSAFE_OBJECT_KEYS` helpers); implement and export all pure text, demographic, vitals, URL, and `PUT`/`trinh-ky` payload functions; and re-export the lightweight helpers from `./ui-helpers.js` with strict `===` identity.
4. **Create `extension/test/v513-phase-01-muc-a-domain-and-viewmodel.test.mjs`** covering all test cases in Section 9.

---

## 5. Files to Create/Modify

- **Modify:** `extension/src/shared/constants.js`
- **Create:** `extension/src/shared/muc-a-domain.js`
- **Modify:** `extension/src/shared/ui-helpers.js`
- **Create:** `extension/test/v513-phase-01-muc-a-domain-and-viewmodel.test.mjs`

---

## 6. Dependencies

- `v5.12` baseline repository state (`extension/src/shared/constants.js`, `extension/src/shared/cover-sheet-domain.js`, `extension/src/shared/ui-helpers.js`).

---

## 7. Constraints

- Do **not** alter `selectMucAForm`, `extractMucASignStatus`, or `buildMucAEditorUrl` signatures or decoy rejection rules in `cover-sheet-domain.js`.
- Do **not** modify `lyDoVaoVien` or top-level `mach`/`nhietDo`/`huyetApTamThu`/`huyetApTamTruong`/`nhipTho` in `buildMucAPutPayload()`.
- Preserve `"lí do"` spelling and exact 6-line structure from `tomtatBA.txt`.
- Do **not** skip lowercasing uppercase abbreviations in `lowerFirstGraphemeVi()`.

---

## 8. Acceptance Criteria

- [x] `constants.js` exports all Mục A v5.13 constants, `MUC_A_PHASES`, `MUC_A_VITAL_RANGES`, `MUC_A_DEFAULT_FIELDS`, `STORAGE_KEYS.MUC_A_DRAFTS`, and both new `MESSAGE_TYPES`.
- [x] `lowerFirstGraphemeVi` handles Vietnamese combining diacritics and uppercase abbreviations (`"Đau..."` → `"đau..."`, `"CSTL..."` → `"cSTL..."`), and `extractReasonFromNgoaiKhoa` splits on the first `[,;.\r\n]`.
- [x] `generateRandomMucAVitals` produces inclusive integers for `mach` (`70..100`), `huyetApTamThu` (`105..130`), `huyetApTamTruong` (`60..70`), `nhipTho` (`18..21`), and `0.1`-step `nhietDo` (`36.5..37.0`).
- [x] `resolvePatientAge` supports numeric & integer-string `tuoi` and local-calendar `YYYY-MM-DD` `ngaySinh` fallback without UTC off-by-one drift.
- [x] `buildMucAPutPayload` populates all 14 `MUC_A_DEFAULT_FIELDS` verbatim, `lyDoDenKham` (rejecting `> 100` chars with `INVALID_INPUT`), `quaTrinhBenhLy` (trailing `.` stripped), `ngoaiKhoa`, `thanKinh` (identical to `ngoaiKhoa`), `tomTatBenhAn` (using `gioiTinh` + `tuoi`/`ngaySinh`), and `chiSoSong` while leaving `chiSoSong.canNang`/top-level vitals/`lyDoVaoVien` intact.
- [x] `flattenMucADuLieu` and `buildMucATrinhKyPayload` match `Muc-A-HC/` wire format (`baoCaoId: 463`, `chuKySo: 1`, `viTri: 1`, no `uniqKey`, `UNSAFE_OBJECT_KEYS` guarded at top-level and child keys).
- [x] Draft map helpers in `ui-helpers.js` enforce LRU eviction at `50` entries, zero input mutation, and `===` reference identity with `muc-a-domain.js` re-exports (`ui-helpers.js` imports only `constants.js`/`url-parser.js`; `muc-a-domain.js` does not import `cover-sheet-domain.js`).
- [x] `computeMucADisplay` handles collapsed signed state (`"Đã ký"`), expanded unsigned state (`"Chưa ký"`), phase labels, reason counter/override flags, and `canSubmit` gating (including `!reasonOverLimit` for `> 100` chars).
- [x] `node --import ./extension/test/setup.mjs --test extension/test/v513-phase-01-muc-a-domain-and-viewmodel.test.mjs` passes 100% (0 failures, 0 skipped).

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v513-phase-01-muc-a-domain-and-viewmodel.test.mjs`

Concrete test cases:
1. **Constants Integrity & Immutability:** Verifies frozen `MUC_A_PHASES`, `MUC_A_VITAL_RANGES`, `MUC_A_DEFAULT_FIELDS` (all 14 exact values), `STORAGE_KEYS.MUC_A_DRAFTS`, and new `MESSAGE_TYPES`.
2. **Unicode Vietnamese Text, Reason Extraction & HTML Escaping:** Tests `lowerFirstGraphemeVi` (NFC + NFD decomposed `"Đau"`, `"Ăn"`, `"CSTL"`, `"TVĐĐ"`), `extractReasonFromNgoaiKhoa` across `,`, `;`, `.`, `\n`, and no-delimiter sentences, plus `<script>` / `->` / `< 5cm` escaping in `formatPlainTextToEmrHtml`.
3. **Deterministic Vitals Generator & Demographics Resolution:** Tests `rng = () => 0` (exact minimums `70, 36.5, 105, 60, 18`), `rng = () => 0.999999` (exact maximums `100, 37.0, 130, 70, 21`), all 6 `nhietDo` `0.1`-step buckets, `gioiTinh: 1/2` → `"nam"`/`"nữ"`, `tuoi` direct (number + numeric string `"37"`, rejecting negative/boolean) + local-calendar `ngaySinh` fallback (testing UTC boundary timestamps), and `MISSING_PATIENT_DEMOGRAPHICS` error when missing or future birth date.
4. **`buildMucAPutPayload`, `flattenMucADuLieu` & `buildMucATrinhKyPayload`:** Verifies exact 6-line `tomtatBA.txt` output (`"lí do"`, trailing `.` stripped on `{XXX3}`), `quaTrinhBenhLy` spacing + trailing `.` stripped, identical `ngoaiKhoa` & `thanKinh`, all 14 overwritten defaults verbatim (`toanThan` literal `\n`), preserved `chiSoSong.canNang` and top-level vitals, deleted `id`, `duLieu1: { thanhTien: null }`, `INVALID_INPUT` when `reasonText.length > 100`, top-level + child-level prototype-pollution filtering, omitted `uniqKey`, and `trinh-ky` wire schema.
5. **LRU-50 Draft Map Helpers:** Verifies upsert, removal on blank input, oldest-by-`updatedAt` eviction at 51+ patients, invalid/`UNSAFE_OBJECT_KEYS` sanitization, and input immutability.
6. **`computeMucADisplay` View-Model Matrix, Re-Export `===` Identity & Shared Purity Audit:** Tests loading, unchecked, error, missing, unsigned (empty/filled/busy phases `SAVING`/`SIGNING`/`VERIFYING`/reason `81` chars counter & `101` chars `reasonOverLimit` gating `canSubmit === false`), signed (collapsed + compact info `"P123 · Đã ký..."`), verifies strict `===` identity between `ui-helpers.js` and `muc-a-domain.js` re-exports, confirms `ui-helpers.js` imports only `constants.js`/`url-parser.js` and `muc-a-domain.js` does not import `cover-sheet-domain.js`, and verifies 0 `window`/`document`/`chrome.` tokens in `constants.js`, `muc-a-domain.js`, and `ui-helpers.js`.

---
Next Phase: [phase-02-muc-a-background-orchestrator.md](./phase-02-muc-a-background-orchestrator.md)
