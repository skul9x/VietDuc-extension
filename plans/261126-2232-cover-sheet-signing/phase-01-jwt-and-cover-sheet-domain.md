# Phase 01: JWT Signer Decoder & Cover Sheet Domain Logic

> **Status:** Completed (2026-11-26) — Verified via `extension/test/cover-sheet-phase-01-domain.test.mjs` (12/12 tests passing).

## Objective
Build pure, zero-dependency, environment-agnostic shared modules for extracting logged-in clinician identity from HIS JWT Bearer tokens and performing Surgical Cover Sheet (`P478` / `EMR_BA001.1` / `baoCaoId: 1002`) selection, signing-status inspection, conditional pre/post-op diagnosis assignment, and `PUT`/`trinh-ky` request payload construction.

## Scope
- Extend `extension/src/shared/constants.js` with cover-sheet form/report constants, default editor query parameters, signing level/position constants, and new runtime message types (`GET_COVER_SHEET_STATUS`, `ASSIGN_COVER_SHEET_SIGNER`).
- Create `extension/src/shared/jwt-decoder.js` for pure Base64URL + UTF-8 JWT payload decoding and logged-in signer extraction without client-side cryptographic verification.
- Create `extension/src/shared/cover-sheet-domain.js` for strict `P478`/`EMR_BA001.1` form selection, 2-layer idempotent signing status inspection, HIS Editor URL generation, conditional `cdTruocPhauThuatId`/`cdSauPhauThuatId` fill, `PUT /api/his/v1/nb-benh-an-to-bia/{id}` payload creation, and `POST /api/his/v1/nv-lich-su-ky/trinh-ky` `duLieu` flattening and payload assembly.
- **Out of scope:** HTTP `fetch` orchestration and Background Service Worker message handlers (Phase 02), Floating Widget/Toolbar Popup UI controls (Phase 03), and full real-fixture end-to-end replay (Phase 04).

## Requirements

### Functional
1. **Shared Cover Sheet Constants (`constants.js`):**
   - Add:
     - `COVER_SHEET_FORM_CODE = "P478"`
     - `COVER_SHEET_REPORT_CODE = "EMR_BA001.1"`
     - `COVER_SHEET_REPORT_ID = 1002`
     - `COVER_SHEET_API_PATH = "api/his/v1/nb-benh-an-to-bia"`
     - `COVER_SHEET_SIGN_LEVEL = 1`
     - `COVER_SHEET_SIGN_POSITION = 1`
     - `COVER_SHEET_EDITOR_QUERY_DEFAULTS = Object.freeze({ maManHinh: "006", maViTri: "00601", chiDinhTuLoaiDichVu: "201", kySo: "true", khongIn: "false" })`
   - Extend `MESSAGE_TYPES` (preserving all existing keys):
     - `GET_COVER_SHEET_STATUS: "GET_COVER_SHEET_STATUS"`
     - `ASSIGN_COVER_SHEET_SIGNER: "ASSIGN_COVER_SHEET_SIGNER"`
2. **UTF-8 Safe JWT Signer Decoding (`jwt-decoder.js`):**
   - Accept raw JWT string or `"Bearer <jwt>"` string; validate 3 dot-separated segments (`header.payload.signature`).
   - Decode Base64URL (`-` → `+`, `_` → `/`, pad `=` via `length % 4`) into bytes via `atob` → `Uint8Array` → `new TextDecoder("utf-8").decode(bytes)` so Vietnamese names (e.g., `"Lê Văn Bình"`) decode without `escape()`/`unescape()` corruption.
   - Extract `nhanVienId` (validated as finite positive numeric ID or positive digit string coerced to Number), `userName` (`user_name`), `fullName` (`full_name`), `exp` (finite epoch seconds or `null`), `isExpired` (evaluated against injectable `nowMs = Date.now()` and optional `clockSkewMs = 0`: `exp !== null && exp * 1000 <= nowMs + clockSkewMs`), and `displayLabel` (`"${userName} - ${fullName}"` when both exist, else `fullName || userName || null`).
   - Return structured non-throwing error objects:
     - `{ ok: false, code: "MALFORMED_JWT", message: ... }` for non-strings, wrong segment counts, invalid Base64URL, or invalid JSON objects.
     - `{ ok: false, code: "MISSING_STAFF_ID", message: ... }` when decoded payload lacks a valid `nhanVienId`.
3. **Strict Cover-Sheet Form Selection (`selectCoverSheetForm`):**
   - Scan `phieuInPayload.data` array and select the group strictly matching `item?.ma === "P478"` OR `item?.maBaoCao === "EMR_BA001.1"` OR `Number(item?.baoCaoId) === 1002`.
   - Must **never** match `P035` (`EMR_BA254`, `baoCaoId: 331` — *"Bìa quyển Hồ sơ bệnh án"*) despite sharing `apiBaoCao: "api/his/v1/nb-benh-an-to-bia"`.
   - Normalize and return metadata from the matched group and `group.dsSoPhieu?.[0]`:
     - `{ baoCaoId, maBaoCao, maPhieu, apiBaoCao, kySo, khongIn, soPhieu, soCapKy, trangThai, lichSuKyId, dsChuKy, quyenKyTiepTheoId }` (returning `null` if no matching form exists).
4. **2-Layer Idempotent Signing Status Extraction (`extractCoverSheetSignStatus`):**
   - Inspect both `formMeta` (from `phieu-in` `dsSoPhieu[0]`) and optional `coverSheetData` (from `GET /nb-benh-an-to-bia/{id}`).
   - Determine Level-1 entry in `dsChuKy` (`entry?.chuKySo === 1 || entry?.id?.chuKySo === 1`) or `coverSheetData?.lichSuKy?.dsChuKy` Level-1 entry.
   - Mark `signed: true` if ANY of the following holds:
     - `Number(formMeta?.trangThai) >= 10`
     - `formMeta?.lichSuKyId != null`
     - Level-1 `dsChuKy` entry exists
     - `coverSheetData?.lichSuKy != null`
   - Extract and return `{ signed, trangThai, lichSuKyId, signerName, signerId, fileTruocKy, fileSauKy }`.
5. **HIS Editor URL Builder (`buildCoverSheetEditorUrl`):**
   - Generate exact Editor URL matching HIS web client:
     `${HIS_WEB_ORIGIN}/editor/bao-cao/${maBaoCao}/${patientId}?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=${kySo}&maPhieuKy=${maPhieu}&nbDotDieuTriId=${patientId}&baoCaoId=${baoCaoId}&khongIn=${khongIn}`.
6. **Conditional Pre/Post-Op ICD Resolution (`resolvePrimaryDiagnosisId`, `applyConditionalSurgeryDiagnoses`):**
   - Resolve primary diagnosis ID in strict fallback order:
     1. `coverSheetData.cdVaoDieuTriId`
     2. `coverSheetData.cdKhoaKhamBenhId`
     3. `coverSheetData.dsCdVaoVienId?.[0]`
     4. `coverSheetData.benhAn?.dsCdChinhId?.[0]`
     5. `coverSheetData.dsCdChinh?.[0]?.id`
     6. `null`
   - Fill `cdTruocPhauThuatId` **only** when empty (`null`, `undefined`, or blank string); preserve any existing non-empty value.
   - Fill `cdSauPhauThuatId` **only** when empty (`null`, `undefined`, or blank string); preserve any existing non-empty value.
   - If `primaryDiagnosisId` is `null`, leave empty fields as `null` (never send placeholder IDs).
   - Return `{ data, filledPreOp, filledPostOp, primaryDiagnosisId }` without mutating input `coverSheetData`.
7. **`PUT /nb-benh-an-to-bia/{id}` Payload Builder (`buildCoverSheetPutPayload`):**
   - Clone `coverSheetData` safely and apply conditional pre/post-op diagnoses (coercing newly filled IDs to `String(primaryDiagnosisId)` to match HIS Editor's serialized `PUT` payload).
   - Delete top-level `id` property (sent in URL path).
   - Set `baoCaoId: String(formMeta?.baoCaoId ?? COVER_SHEET_REPORT_ID)`, `nbDotDieuTriId: String(patientId)`, `duLieu1: coverSheetData?.duLieu1 ?? { thanhTien: null }`, and editor metadata string fields (`maManHinh`, `maViTri`, `chiDinhTuLoaiDichVu`, `kySo`, `maPhieuKy`, `khongIn`).
   - Return `{ payload, filledPreOp, filledPostOp, primaryDiagnosisId }`.
8. **`POST /nv-lich-su-ky/trinh-ky` Payload & `duLieu` Flattener (`flattenCoverSheetDuLieu`, `buildTrinhKyPayload`):**
   - Clone `savedCoverSheetData` (the server-hydrated response `.data` returned by `PUT`).
   - Preserve every own property in `duLieu`. For each property whose value is a non-null plain object (`!Array.isArray(val)`), also assign 1-level flattened keys `${parentKey}_${childKey}` for every own entry of that child object (covering `benhAn_*`, `cdKhoaKhamBenh_*`, `cdTruocPhauThuat_*`, `cdSauPhauThuat_*`, `cdVaoDieuTri_*`, `khoaNhapVien_*`, etc.). Do **not** flatten arrays (`khoaDieuTri`, `dsCdChinh`, `dsCdKemTheo`, etc.).
   - Ensure `duLieu.cdTuVong = isPlainObject(savedCoverSheetData.cdTuVong) ? { ...savedCoverSheetData.cdTuVong } : {}`, `duLieu.duLieu1 = savedCoverSheetData?.duLieu1 ?? { thanhTien: null }`, and `duLieu.uniqKey = uuidGenerator()`.
   - Return exact `trinh-ky` request body:
     `{ baoCaoId: Number(formMeta?.baoCaoId ?? COVER_SHEET_REPORT_ID), soPhieu: String(formMeta?.soPhieu ?? patientId), nbDotDieuTriId: String(patientId), khoaChiDinhId: null, khoaThucHienId: null, duLieu, chuKySo: COVER_SHEET_SIGN_LEVEL, viTri: COVER_SHEET_SIGN_POSITION, nguoiKyId: Number(nguoiKyId) }`.

### Non-Functional
- Pure ES Modules with zero `chrome.*`, `window`, or `document` globals so every function runs identically in MV3 Service Workers, Content Scripts, Popup, and Node.js.
- Defensive non-mutating clones for all payload builders.

## How to Implement

### Step 1: Extend `extension/src/shared/constants.js`
Add cover-sheet constants and `MESSAGE_TYPES` entries while keeping all existing exports intact:
```js
export const COVER_SHEET_FORM_CODE = "P478";
export const COVER_SHEET_REPORT_CODE = "EMR_BA001.1";
export const COVER_SHEET_REPORT_ID = 1002;
export const COVER_SHEET_API_PATH = "api/his/v1/nb-benh-an-to-bia";
export const COVER_SHEET_SIGN_LEVEL = 1;
export const COVER_SHEET_SIGN_POSITION = 1;

export const COVER_SHEET_EDITOR_QUERY_DEFAULTS = Object.freeze({
  maManHinh: "006",
  maViTri: "00601",
  chiDinhTuLoaiDichVu: "201",
  kySo: "true",
  khongIn: "false",
});
```
Add `GET_COVER_SHEET_STATUS` and `ASSIGN_COVER_SHEET_SIGNER` to `MESSAGE_TYPES`.

### Step 2: Create `extension/src/shared/jwt-decoder.js`
- Export `decodeJwtPayload(token)` and `decodeJwtSigner(token, options = {})`.
- Implementation details:
  - Strip `/^Bearer\s+/i` if present, split by `.` requiring `parts.length === 3`.
  - Normalize Base64URL: `let base64 = segment.replace(/-/g, "+").replace(/_/g, "/");` and pad `=` for `base64.length % 4 === 2` (`"=="`) or `3` (`"="`). Reject invalid `% 4 === 1`.
  - Decode via `atob(base64)` into `Uint8Array` and decode UTF-8 via `new TextDecoder("utf-8", { fatal: true }).decode(bytes)`, then `JSON.parse`.
  - Validate `nhanVienId`: accept positive finite integer (number or `/^\d+$/` string) > `0`.
  - Normalize `userName` (`payload.user_name`), `fullName` (`payload.full_name`), `exp` (`typeof payload.exp === "number" && Number.isFinite(payload.exp) ? payload.exp : null`), `isExpired`, and `displayLabel`.

### Step 3: Create `extension/src/shared/cover-sheet-domain.js`
- Helper predicates:
  - `isPlainObject(value)`: `value !== null && typeof value === "object" && !Array.isArray(value)`
  - `isEmptyFieldValue(value)`: `value === null || value === undefined || (typeof value === "string" && value.trim() === "")`
  - `cloneJsonSafe(value)`: `structuredClone ? structuredClone(value) : JSON.parse(JSON.stringify(value))` (falling back safely on plain values).
- Exported functions:
  - `selectCoverSheetForm(phieuInPayload)`
  - `extractCoverSheetSignStatus({ formMeta, coverSheetData })`
  - `buildCoverSheetEditorUrl(patientId, formMeta)`
  - `resolvePrimaryDiagnosisId(coverSheetData)`
  - `applyConditionalSurgeryDiagnoses(coverSheetData)`
  - `buildCoverSheetPutPayload({ coverSheetData, patientId, formMeta })`
  - `flattenCoverSheetDuLieu(savedCoverSheetData, { uuidGenerator } = {})`
  - `buildTrinhKyPayload({ savedCoverSheetData, patientId, formMeta, nguoiKyId, uuidGenerator } = {})`
- In `flattenCoverSheetDuLieu`, copy top-level keys first via shallow/deep clone, then iterate `Object.entries(savedCoverSheetData)` for keys where `isPlainObject(value)` is `true` and set `duLieu[`${key}_${childKey}`] = childVal` for each own key of `value`. Explicitly ensure `cdTuVong: isPlainObject(savedCoverSheetData.cdTuVong) ? { ...savedCoverSheetData.cdTuVong } : {}`, `duLieu1: savedCoverSheetData.duLieu1 ?? { thanhTien: null }`, and `uniqKey: uuidGenerator()`.
- Validate `nguoiKyId` in `buildTrinhKyPayload` (must be finite positive number > `0`, throwing an explicit Error if missing so callers never send `NaN` or `null` to HIS).

## Files to Create / Modify
- **Modify:** `extension/src/shared/constants.js` — Add cover-sheet constants, query defaults, and `GET_COVER_SHEET_STATUS` / `ASSIGN_COVER_SHEET_SIGNER` message types.
- **Create:** `extension/src/shared/jwt-decoder.js` — Pure Base64URL UTF-8 JWT payload & clinician identity decoder.
- **Create:** `extension/src/shared/cover-sheet-domain.js` — Cover-sheet form selector, signing-status inspector, editor URL builder, conditional ICD fill, `PUT` payload builder, and flattened `trinh-ky` payload builder.

## Dependencies
- Existing `extension/src/shared/constants.js`.
- Verified HIS schemas from `Flows/Click to bia benh an/20261126_222148_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_582732.txt` and `Flows/Gan-ki-to-bia-BA/` (`221903`, `221929`, `221930`, `221933`).

## Constraints
- Zero external npm dependencies; strict ES Modules (`"type": "module"`).
- Keep all new shared modules flat directly under `extension/src/shared/` to match `manifest.json` `web_accessible_resources` (`src/shared/*.js`).
- Preserve all existing exports in `constants.js`.
- Never verify JWT signatures client-side or infer authorization from client-side claims; JWT decoding is strictly for reading logged-in user display identity and pre-flight expiration check.

## Acceptance Criteria
- `decodeJwtSigner` decodes Vietnamese UTF-8 names from padded/unpadded Base64URL JWTs (including `"Bearer "` prefix), flags expired tokens accurately via `nowMs`, and returns structured errors for malformed JWTs or missing `nhanVienId`.
- `selectCoverSheetForm` selects `P478` / `EMR_BA001.1` / `1002` while rejecting `P035` / `EMR_BA254` / `331`.
- `extractCoverSheetSignStatus` reports `signed: false` when `trangThai === 0` and `lichSuKy === null`, and `signed: true` with signer name/ID when `trangThai >= 10`, `lichSuKyId != null`, Level-1 `dsChuKy` exists, or `coverSheetData.lichSuKy != null`.
- `buildCoverSheetPutPayload` conditionally populates `cdTruocPhauThuatId`/`cdSauPhauThuatId` from fallback chain only when empty, preserves existing values, omits top-level `id`, and populates stringified metadata and `duLieu1`.
- `buildTrinhKyPayload` generates exact 1-level flattened keys (`benhAn_*`, `cdKhoaKhamBenh_*`, `cdTruocPhauThuat_*`, `cdSauPhauThuat_*`, `cdVaoDieuTri_*`, `khoaNhapVien_*`), leaves arrays untouched, sets `cdTuVong: {}`, injects `duLieu1` and `uniqKey`, and populates `chuKySo: 1`, `viTri: 1`, `nguoiKyId`.

## Comprehensive File-Based Test
- **Test File:** `extension/test/cover-sheet-phase-01-domain.test.mjs`
- **Command:** `node --test --import ./extension/test/setup.mjs extension/test/cover-sheet-phase-01-domain.test.mjs`
- **Coverage:**
  1. JWT decoding: UTF-8 Vietnamese diacritics (`"Lê Văn Bình"`), `"Bearer "` stripping, unpadded Base64URL, valid vs expired `exp` with custom `nowMs`, malformed inputs, and missing `nhanVienId`.
  2. `selectCoverSheetForm` & `buildCoverSheetEditorUrl`: distinguishes `P478` (`EMR_BA001.1`, `1002`) from `P035` (`EMR_BA254`, `331`), handles missing/empty `phieu-in` arrays, and formats exact HIS Editor query string.
  3. `extractCoverSheetSignStatus`: validates unsigned state (`trangThai: 0`, `lichSuKy: null`) and signed state across `trangThai: 10`, `lichSuKyId`, `dsChuKy` Level-1, and `coverSheetData.lichSuKy`.
  4. Conditional ICD fill & `PUT` builder: both empty -> filled from fallback; one populated -> only empty one filled; both populated -> both preserved; no primary ICD -> left `null` cleanly; input objects unmutated and top-level `id` omitted.
  5. `flattenCoverSheetDuLieu` & `buildTrinhKyPayload`: 1-level nested plain-object flattening, non-flattened arrays (`khoaDieuTri`, `dsCdChinh`), `cdTuVong: {}` default, `duLieu1`, deterministic injected `uuidGenerator`, and top-level `trinh-ky` envelope fields (`chuKySo: 1`, `viTri: 1`, `nguoiKyId`).
