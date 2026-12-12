# Phase 01: Shared Clinic Routes, Pure P205 Level-2 Domain & Queue View-Models

**Status:** ✅ Completed  
**Dependencies:** `v5.13` baseline (`extension/src/shared/constants.js`, `extension/src/shared/url-parser.js`, `extension/src/shared/ui-helpers.js`, `extension/src/shared/consultation-domain.js`)  
**Single Verification Test:** `extension/test/v514-phase-01-routes-p205-l2-domain-and-viewmodel.test.mjs`

---

## 1. Objective

Extend the pure shared layer (`extension/src/shared/`) to:
1. Recognize outpatient clinic routes (`/kham-benh/{phongId}/{dvKhamId}/{nbDotDieuTriId}(/{maHoSo})?` on any `?tab=*`) and define the mandatory clinic consultation department (`TRUNG TÂM PHẪU THUẬT CỘT SỐNG`, `id: 180`).
2. Add pure `P205` Level-2 (`CHỦ TỌA`, `chuKySo: 2`, `quyenKyId: 2202`) status extraction, consultation chair (`chuTriId` / `chuTri`) extraction, `2202`-catalog signer resolution with Settings fallback, and Level-2 `POST /trinh-ky` payload construction.
3. Add lightweight, prototype-safe `P205` Level-2 queue sanitization, upsert/remove/TTL-pruning helpers, batch-state sanitization, and UI view-model descriptors inside `ui-helpers.js` (re-exported with strict `===` identity by `consultation-domain.js` to preserve the `v5.10` Popup bundle-splitting boundary).

---

## 2. Scope

**In Scope:**
- `extension/src/shared/constants.js`: clinic route regex, `CLINIC_DEFAULT_CONSULTATION_DEPARTMENT`, `EXTRACT_LEVEL2_*` constants, `P205_L2_*` queue/batch constants, `STORAGE_KEYS`, and `MESSAGE_TYPES`.
- `extension/src/shared/url-parser.js`: parse `/kham-benh/{phongId}/{dvKhamId}/{nbDotDieuTriId}(/{maHoSo})?` as `routeType: "clinic_consultation"`.
- `extension/src/shared/ui-helpers.js`: lightweight origin-scoped queue/batch storage key & sanitization helpers, `computeP205L2QueueDisplay`, and additive `canEnqueueL2` / `level2Signed` / `level1DigitallySigned` / `chairDisplay` fields on `computeConsultationExtractDisplay`.
- `extension/src/shared/consultation-domain.js`: `===` re-exports of queue helpers from `ui-helpers.js`, upgraded `extractExtractMinutesSignStatus`, `extractConsultationChair`, `resolveP205Level2Signer`, `buildExtractLevel2TrinhKyPayload`, and clinic-aware `extractPatientDepartment` / `resolveConsultationDepartment`.
- `extension/test/v514-phase-01-routes-p205-l2-domain-and-viewmodel.test.mjs`.

**Out of Scope:**
- Service Worker storage mutex, API orchestration, and batch execution loop (Phase 02).
- Popup HTML/CSS/JS queue UI and clinic startup behavior (Phase 03).
- Anonymized fixtures, `.gitignore`, legacy test reconciliation, `esbuild` bundle, and QA checklist (Phase 04).

---

## 3. Requirements

### Functional
1. **Shared Constants (`extension/src/shared/constants.js`):**
   - Add `CLINIC_CONSULTATION_ROUTE_REGEX = /^\/kham-benh\/(\d+)\/(\d+)\/(\d+)(?:\/([^/]+))?$/;`.
   - Export frozen `CLINIC_DEFAULT_CONSULTATION_DEPARTMENT`:
     ```js
     { id: 180, code: "B015", name: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG", shortName: "PTCS" }
     ```
   - Export `P205` Level-2 constants:
     - `EXTRACT_LEVEL2_SIGN_LEVEL = 2`
     - `EXTRACT_LEVEL2_PERMISSION_ID = REFERRAL_SIGN_PERMISSION_ID` (`2202`)
     - `EXTRACT_LEVEL1_DIGITAL_SIGNED_STATE = 50`
     - `P205_L2_QUEUE_MAX_ENTRIES = 100`
     - `P205_L2_QUEUE_TTL_MS = 14 * 24 * 60 * 60 * 1000`
     - `P205_L2_BATCH_STAGGER_MS = 200`
     - Frozen `P205_L2_ITEM_STATUSES`:
       `{ PENDING: "pending", RUNNING: "running", WAITING_L1_DIGITAL: "waiting_l1_digital", ERROR: "error" }`
   - Add to frozen `STORAGE_KEYS`:
     - `P205_L2_QUEUE_ORIGIN_PREFIX: "hisP205L2Queue::"`
     - `P205_L2_BATCH_ORIGIN_PREFIX: "hisP205L2Batch::"`
   - Add to frozen `MESSAGE_TYPES`:
     - `GET_P205_L2_QUEUE_STATE: "GET_P205_L2_QUEUE_STATE"`
     - `ADD_P205_L2_QUEUE_ITEM: "ADD_P205_L2_QUEUE_ITEM"`
     - `REMOVE_P205_L2_QUEUE_ITEM: "REMOVE_P205_L2_QUEUE_ITEM"`
     - `CLEAR_P205_L2_QUEUE: "CLEAR_P205_L2_QUEUE"`
     - `RUN_P205_L2_BATCH_SIGN: "RUN_P205_L2_BATCH_SIGN"`

2. **Clinic Route Parsing (`extension/src/shared/url-parser.js`):**
   - Update `parseHisRoute(urlString)` to match `CLINIC_CONSULTATION_ROUTE_REGEX` (on any allowed `webOrigin`, ignoring `?tab=*` or other query params).
   - Validate `phongId`, `dvKhamId`, and `nbDotDieuTriId` via `parsePositiveIntegerString()`. Return:
     ```js
     {
       webOrigin: originContext.webOrigin,
       apiOrigin: originContext.apiOrigin,
       routeType: "clinic_consultation",
       patientId: nbDotDieuTriId,
       consultationId: null,
     }
     ```
   - Ensure `extractPatientIdFromUrl(urlString)` automatically returns `nbDotDieuTriId` for `/kham-benh/...` routes while preserving all existing inpatient and consultation route matches.

3. **Lightweight Queue Helpers & View-Models (`extension/src/shared/ui-helpers.js`):**
   - `getP205L2QueueStorageKey(apiOrigin)`: normalizes trailing slashes, falls back to `HIS_API_ORIGIN`, returns `${STORAGE_KEYS.P205_L2_QUEUE_ORIGIN_PREFIX}${normalizedOrigin}`.
   - `getP205L2BatchStateStorageKey(apiOrigin)`: returns `${STORAGE_KEYS.P205_L2_BATCH_ORIGIN_PREFIX}${normalizedOrigin}`.
   - `sanitizeP205L2QueueItem(rawItem, nowMs = Date.now())`:
     - Validates plain object (rejects arrays/null/non-objects).
     - Requires valid positive integer strings for `consultationId` and `patientId`.
     - Normalizes optional metadata: `maHoSo` (string|null), `patientName` (string|null), `lichSuKyId` (positive integer|null), `chairId` (positive integer|null), `chairCode` (string|null), `chairName` (string|null), `status` (enum in `P205_L2_ITEM_STATUSES`, defaulting to `"pending"`), `lastMessage` (string|null), `addedAt` (finite ms timestamp defaulting to `nowMs`), `updatedAt` (finite ms timestamp defaulting to `addedAt`).
     - Returns `null` if invalid or expired (`nowMs - updatedAt > P205_L2_QUEUE_TTL_MS`).
   - `sanitizeP205L2Queue(rawQueue, nowMs = Date.now())`:
     - Sanitizes array items, drops expired/invalid entries, deduplicates by `consultationId` (keeping the entry with newer `updatedAt`), sorts newest `updatedAt` first (tie-broken by numeric `consultationId` descending), and slices to `P205_L2_QUEUE_MAX_ENTRIES` (`100`).
   - `upsertP205L2Queue(queue, rawItem, nowMs = Date.now())`:
     - Deduplicates by `consultationId`; merges existing optional metadata (`maHoSo`, `patientName`, `lichSuKyId`, `chairId`, `chairCode`, `chairName`) when new values are nullish; when re-enqueuing an existing item without an explicit `status` override, resets `status` to `"pending"` and `lastMessage` to `null` (so re-adding/retrying clears stale `"error"` or `"waiting_l1_digital"` labels); sets `updatedAt = nowMs`; runs through `sanitizeP205L2Queue(..., nowMs)`.
   - `removeP205L2QueueItem(queue, consultationId, nowMs = Date.now())`:
     - Removes any entry matching `String(consultationId).trim()` and returns sanitized list.
   - `sanitizeP205L2BatchState(rawState)`:
     - Returns normalized `{ running: boolean, total: number, completed: number, assignedCount: number, alreadySignedCount: number, waitingL1Count: number, failedCount: number, authStopped: boolean, currentPatientId: string | null, currentConsultationId: string | null, currentPatientName: string | null, lastMessage: string | null, startedAt: number | null, finishedAt: number | null }`.
   - `computeP205L2QueueDisplay({ queue, batchState, hasAuthToken, loading })`:
     - Computes header badge (`Chưa có BN` / `Chờ gán C2: N` / `Đang chạy x/N`), `canRunBatch` (`!running && !loading && hasAuthToken && queue.length > 0`), `canClear` (`!running && queue.length > 0`), primary batch button label (`Gán ký Chủ tọa tất cả (N)` or `Đang gán C2 (x/N)...`), and concise summary status text.
   - Additive fields on `computeConsultationExtractDisplay(state)`:
     - Preserve all existing fields and behavior; add `level1DigitallySigned`, `level2Signed`, `canEnqueueL2` (`Boolean(!busy && !loading && state.hasConsultations && !state.hasUnsignedExtract && !level2Signed && targetOrLatestId)`), and `inQueue`.

4. **Pure Domain Logic (`extension/src/shared/consultation-domain.js`):**
   - Re-export all lightweight queue/storage-key helpers from `ui-helpers.js` with strict `===` identity.
   - Upgrade `extractExtractMinutesSignStatus(formMeta)`:
     - Preserve all existing fields (`exists`, `signed`, `trangThai`, `lichSuKyId`, `signerName`, `signerId`, `quyenKyTiepTheoId`, `dsChuKy`).
     - Inspect Level-1 (`chuKySo === 1`) and Level-2 (`Number(entry.chuKySo) === EXTRACT_LEVEL2_SIGN_LEVEL || Number(entry?.id?.chuKySo) === EXTRACT_LEVEL2_SIGN_LEVEL`) entries inside `dsChuKy`:
       - `soCapKy`: numeric `formMeta.soCapKy ?? null`
       - `level1TrangThai`: `level1?.trangThai ?? null`
       - `level1DigitallySigned`: `Boolean(Number(level1?.trangThai) === EXTRACT_LEVEL1_DIGITAL_SIGNED_STATE || (typeof level1?.fileSauKy === "string" && level1.fileSauKy.trim() !== ""))`
       - `level2TrangThai`: `level2?.trangThai ?? null`
       - `level2Signed`: `Boolean(level2 && (parsePositiveInteger(level2.nguoiKyId) !== null || normalizeOptionalText(level2.tenNguoiKy) !== null || normalizeOptionalText(level2.fileSauKy) !== null))` — explicitly `false` when `level2` exists with `nguoiKyId: null, tenNguoiKy: null, fileSauKy: null, trangThai: 10` (as verified in `gan-ki-to-HC-bm055/` before Level-2 assignment!).
       - `level2SignerId`: `level2?.nguoiKyId ?? null`
       - `level2SignerName`: `normalizeOptionalText(level2?.tenNguoiKy)`
       - `level2PermissionId`: `level2?.quyenKyId ?? formMeta.quyenKyTiepTheoId ?? null`
   - Add `extractConsultationChair(consultationRecord)`:
     - Reads `chuTriId`, `chuTri.id`, `chuTri.ma` / `chuTri.taiKhoan`, and `chuTri.ten` from a `GET /nb-bien-ban-hoi-chan` item or detail record. Returns `{ id: number | null, code: string | null, name: string | null } | null`.
   - Add `resolveP205Level2Signer({ recordChair, settings, permissionCatalog })`:
     - Accepts `permissionCatalog` as either an `Array` or `{ data: Array }` (normalizing rows via `extractStaffCatalogRows(permissionCatalog)`), validating candidates against `dsQuyenKyId=2202` rows `{ id, ma, taiKhoan, ten }`:
       1. Primary: `recordChair` (`id` match first, then `code` case-insensitive match).
       2. Fallback: `settings.consultationChairCode` (`code` case-insensitive match in `permissionCatalog`, falling back to `settings.consultationChairName` only for display if catalog unavailable).
     - Returns `{ ok: true, source: "record_chair" | "settings_fallback", fallbackReason: string | null, nhanVienId, ma, ten, display }` or `{ ok: false, code: "NO_SIGN_PERMISSION" | "SIGNER_NOT_FOUND", message }`.
   - Add `buildExtractLevel2TrinhKyPayload({ lichSuKyId, nguoiKyId })`:
     - Validates positive finite integers for both parameters and returns `{ id: validatedLichSuKyId, chuKySo: 2, nguoiKyId: validatedNguoiKyId }` (exact payload observed in `gan-ki-to-HC-bm055/`).
   - Add `resolveConsultationDepartment({ patientSource, routeType })` (and update `extractPatientDepartment` usage):
     - If `routeType === "clinic_consultation"` or `toCandidateRecords(patientSource).some((record) => record.noiTru === false)` (handling raw outpatient records as well as `{ noiTru: null, dotDieuTri: { noiTru: false } }` or `{ noiTru: { noiTru: false }, dotDieuTri: null }` wrappers), return `{ ...CLINIC_DEFAULT_CONSULTATION_DEPARTMENT }` (`TRUNG TÂM PHẪU THUẬT CỘT SỐNG`, `id: 180, code: "B015", shortName: "PTCS"`). Otherwise use existing `extractPatientDepartment(patientSource)`.

### Non-Functional
- **Zero DOM / `chrome.*` dependencies** inside `extension/src/shared/*`.
- **Prototype-pollution immunity:** Guard any object normalization against `__proto__`, `constructor`, `prototype`.
- **Backward compatibility:** Existing `v5`, `v5.5`, `v5.10`, `v5.11`, `v5.12`, and `v5.13` exports and callers must remain 100% compatible.

---

## 4. How to Implement

1. **`extension/src/shared/constants.js`:**
   - Place `CLINIC_CONSULTATION_ROUTE_REGEX` right below `CONSULTATION_DETAIL_ROUTE_REGEX`.
   - Place `CLINIC_DEFAULT_CONSULTATION_DEPARTMENT`, `EXTRACT_LEVEL2_*`, `P205_L2_*` constants alongside `EXTRACT_*` constants.
   - Extend `STORAGE_KEYS` and `MESSAGE_TYPES` frozen objects.
2. **`extension/src/shared/url-parser.js`:**
   - Import `CLINIC_CONSULTATION_ROUTE_REGEX` from `./constants.js`.
   - In `parseHisRoute()`, add clinic regex matching after `CONSULTATION_DETAIL_ROUTE_REGEX` and before the `"other"` fallback.
3. **`extension/src/shared/ui-helpers.js`:**
   - Import `P205_L2_ITEM_STATUSES`, `P205_L2_QUEUE_MAX_ENTRIES`, `P205_L2_QUEUE_TTL_MS` from `./constants.js` (note `HIS_API_ORIGIN` and `STORAGE_KEYS` are already or easily imported there).
   - Implement queue storage key helpers, item/queue/batch sanitizers, upsert/remove helpers, and `computeP205L2QueueDisplay`.
   - Update `computeConsultationExtractDisplay` additively without breaking any existing property values or assertions.
4. **`extension/src/shared/consultation-domain.js`:**
   - Import the lightweight queue helpers from `./ui-helpers.js` and re-export them identically.
   - Implement `extractConsultationChair`, `resolveP205Level2Signer`, `buildExtractLevel2TrinhKyPayload`, `resolveConsultationDepartment`, and upgrade `extractExtractMinutesSignStatus`.
   - Pay special attention to `gan-ki-to-HC-bm055/`'s `dsChuKy[1]` shape where HIS populates `{ chuKySo: 2, nguoiKyId: null, tenNguoiKy: null, trangThai: 10, quyenKyId: 2202 }` BEFORE Level-2 is assigned: `level2Signed` MUST return `false` when `nguoiKyId == null && tenNguoiKy == null` even though `trangThai === 10`!

---

## 5. Files to Create / Modify

| File | Action | Purpose |
|---|---|---|
| `extension/src/shared/constants.js` | Modify | Clinic route regex, Spine Center department constant, P205 L2 constants, storage keys, message types |
| `extension/src/shared/url-parser.js` | Modify | Parse `/kham-benh/{phongId}/{dvKhamId}/{nbDotDieuTriId}(/{maHoSo})?` as `clinic_consultation` |
| `extension/src/shared/ui-helpers.js` | Modify | Lightweight P205 L2 queue/batch helpers, `computeP205L2QueueDisplay`, additive L2 flags in `computeConsultationExtractDisplay` |
| `extension/src/shared/consultation-domain.js` | Modify | `===` re-exports, upgraded L1/L2 `extractExtractMinutesSignStatus`, `extractConsultationChair`, `resolveP205Level2Signer`, `buildExtractLevel2TrinhKyPayload`, `resolveConsultationDepartment` |
| `extension/test/v514-phase-01-routes-p205-l2-domain-and-viewmodel.test.mjs` | Create | Comprehensive Phase 01 unit & contract test suite |

---

## 6. Dependencies

- Existing `REFERRAL_SIGN_PERMISSION_ID` (`2202`) and `DEFAULT_CONSULTATION_STAFF` in `extension/src/shared/constants.js`.
- Existing `isPlainObject`, `cloneJsonSafe` in `extension/src/shared/cover-sheet-domain.js` (already imported by `consultation-domain.js`; `ui-helpers.js` keeps local tiny `isPlainObject` check so `ui-helpers.js` stays zero-domain-import).

---

## 7. Constraints

- **No heavy imports in `ui-helpers.js`:** `ui-helpers.js` must NEVER import `consultation-domain.js` or `cover-sheet-domain.js`.
- **Popup static graph budget discipline (`v510-phase-02`):** Keep additions in `constants.js`, `url-parser.js`, and `ui-helpers.js` compact so the `popup.js` static import graph remains well under `< 260 KB` (currently `226.3 KB`, `~33.7 KB` headroom).
- **Strict `===` identity:** Every queue helper re-exported from `consultation-domain.js` must pass `assert.equal(consultationDomain[fn], uiHelpers[fn])`.
- **Exact `P205` Level-2 semantics:** `level1DigitallySigned` requires `trangThai === 50` (or non-empty `fileSauKy`); `level2Signed` requires `parsePositiveInteger(nguoiKyId) !== null`, non-empty `tenNguoiKy`, or non-empty `fileSauKy` (not merely `trangThai: 10`).

---

## 8. Acceptance Criteria

1. `parseHisRoute` parses `/kham-benh/2084/21141105/610115/2612120326?tab=4`, `?tab=0`, without `?tab`, and without `maHoSo` on both LAN and `https://his.vduh.org` into `routeType: "clinic_consultation"`, `patientId: "610115"`, and rejects malformed/zero IDs.
2. `extractExtractMinutesSignStatus` distinguishes L1 assigned-only (`trangThai: 10`, `level1DigitallySigned: false`), L1 digitally signed + L2 placeholder (`level1DigitallySigned: true`, `level2Signed: false`), and L2 assigned (`level2Signed: true`, `level2SignerId: 4564`).
3. `resolveP205Level2Signer` selects record `chuTriId` when present in `dsQuyenKyId=2202`, falls back to `settings.consultationChairCode` when `chuTriId` is missing or unauthorized, and returns structured errors when neither is authorized.
4. `buildExtractLevel2TrinhKyPayload` returns exact `{ id: 3624976, chuKySo: 2, nguoiKyId: 4564 }` and rejects non-positive/invalid IDs.
5. Queue sanitization enforces origin-scoped keys, `consultationId` dedupe, 100-item cap, and 14-day TTL pruning.
6. `resolveConsultationDepartment` always returns `TRUNG TÂM PHẪU THUẬT CỘT SỐNG` (`id: 180`) for `clinic_consultation` or `noiTru: false`.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v514-phase-01-routes-p205-l2-domain-and-viewmodel.test.mjs`
- **Scenarios Covered:**
  1. `parseHisRoute` and `extractPatientIdFromUrl` across clinic URLs (`?tab=0`, `?tab=4`, no query, 3-segment without `maHoSo`, `https://his.vduh.org/kham-benh/...`, invalid/zero IDs, disallowed origins) plus regression checks for inpatient and consultation routes.
  2. `extractExtractMinutesSignStatus` across 4 states: unsigned, L1 assigned-only (`trangThai: 10`, `level1DigitallySigned: false`), L1 digitally signed (`trangThai: 50`, `fileSauKy: "..."`) + L2 unassigned placeholder (`trangThai: 10, nguoiKyId: null`, `level2Signed: false`), and L2 assigned (`nguoiKyId: 4564, tenNguoiKy: "Đinh Ngọc Sơn"`, `level2Signed: true`).
  3. `extractConsultationChair` and `resolveP205Level2Signer`: primary match by `chuTriId: 4564`, match by `chuTri.ma`, fallback to Settings `consultationChairCode` when `chuTriId` is null or lacks `2202`, and error result when neither exists in `2202` catalog.
  4. `buildExtractLevel2TrinhKyPayload`: exact `{ id, chuKySo: 2, nguoiKyId }` verification and invalid-input throws.
  5. `resolveConsultationDepartment`: clinic route override + `noiTru: false` override returning `{ id: 180, code: "B015", name: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG", shortName: "PTCS" }`, versus normal inpatient department preservation.
  6. Queue & batch helpers (`getP205L2QueueStorageKey`, `sanitizeP205L2Queue`, `upsertP205L2Queue`, `removeP205L2QueueItem`, `sanitizeP205L2BatchState`, `computeP205L2QueueDisplay`, `computeConsultationExtractDisplay`): dedupe, 14-day TTL expiry, 100-item LRU cap, prototype-pollution key rejection, and strict `===` identity between `ui-helpers.js` and `consultation-domain.js`.
