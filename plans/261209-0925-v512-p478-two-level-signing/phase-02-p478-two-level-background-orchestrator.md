# Phase 02: Resumable Background 2-Level `P478` & `signDirectorTwoForms` Orchestrators + Shared KCV Cache

**Status:** ✅ Completed  
**Dependencies:** Phase 01 (`constants.js`, `cover-sheet-domain.js`, `referral-domain.js`), `extension/src/background/session-catalog-cache.js`, `extension/src/shared/discharge-settings.js`  
**Single Verification Test:** `extension/test/v512-phase-02-p478-two-level-background-service.test.mjs`

---

## 1. Objective

Implement:
1. Shared `fetchPermissionCatalogWithCache(2202)` in `cover-sheet-service.js` (zero circular imports, reused by `referral-service.js`).
2. Resumable 2-level `P478` signing (`Level 1` → `Level 2` via `hospitalDirectorCode` → `Mục B P116` Level 1) in `cover-sheet-service.js` with `soCapKy === 1` skip, non-blocking Level-2 partial failure continuation into `Mục B`, and `phieu-in` timeout reconciliation.
3. `signDirectorTwoForms()` in `referral-service.js` for `"Gán kí thủ trưởng"` (`P036` + all `P060` items) with strict `3B` Level-1 digital signature gating, silent missing-`P060` skip, per-item non-blocking continuation (`partial: true`), and `his-api-service.js` message routing.

---

## 2. Scope

**In Scope:**
- `extension/src/background/cover-sheet-service.js` (`fetchPermissionCatalogWithCache`, `getCoverSheetStatus`, `runCoverSheetPhase`, `assignCoverSheetSigner`, `buildPartialCoverSheetFailure`, `buildCombinedSuccessMessage`)
- `extension/src/background/referral-service.js` (reuse `fetchPermissionCatalogWithCache` from `./cover-sheet-service.js`, implement `signDirectorTwoForms`, preserve `directorTwoForms` in `getReferralStatus` and `buildResultData`)
- `extension/src/background/his-api-service.js` (forward `message.settings` in `ASSIGN_COVER_SHEET_SIGNER` and route `MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS`)
- Creation of `extension/test/v512-phase-02-p478-two-level-background-service.test.mjs`

**Out of Scope:**
- Popup HTML/CSS/JS UI bindings and settings change listeners (Phase 03)
- `ki-to-bia/` & `Gan-ki-thu-truong/` fixture extraction, legacy test reconciliation, `esbuild` dist bundle, and QA checklist (Phase 04)

---

## 3. Requirements

### Functional
1. **Shared `KCV (2202)` 2-Tier Catalog Cache (Zero Circular Imports):**
   - Export `fetchPermissionCatalogWithCache({ permissionId, errorLabel, fetchImpl, storage, bearerToken, apiOrigin, timeoutMs, nowMs })` from `extension/src/background/cover-sheet-service.js` using `STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX` and `fetchWithTwoTierCache`.
   - Import and reuse `fetchPermissionCatalogWithCache` in `extension/src/background/referral-service.js` (removing the duplicate local copy) so `P054`, `P478` Level 2, and `P036`/`P060` Level 2 share the exact same Tier-1 RAM + Tier-2 `chrome.storage.session` cache per `(apiOrigin, permissionId)`.
2. **Cover Sheet (`P478` 2-Level + `Mục B P116`) Pipeline (`cover-sheet-service.js`):**
   - Resolve `settings` via `deps.settings` or `loadDischargeSettings({ storage: deps.settingsStorage ?? globalThis.chrome?.storage?.local, runtime: deps.runtime })`, sanitized via `sanitizeDischargeSettings()`.
   - Return full 2-level fields in `getCoverSheetStatus()` (`data` and `data.coverSheet`) with `allSigned = Boolean(signStatus.signed && (!mucB.exists || mucB.signed))`.
   - `runCoverSheetPhase()`:
     - If `layer1Status.signed` (`2/2` or `1/1` when `soCapKy === 1`) → return `already_signed` immediately.
     - **Step A (Level 1 — `chuKySo: 1`, `jwt.nhanVienId`):** If `!layer1Status.level1Signed`: `GET /nb-benh-an-to-bia/{id}?...` → `PUT` → `POST /nv-lich-su-ky/trinh-ky` (halt immediately on Level-1 failure). If `layer1Status.level1Signed` (including signed by **another clinician**): skip Level 1 (0 L1 writes) and proceed to Step B.
     - **Step B (Level 2 — `chuKySo: 2`, `hospitalDirectorCode`, `KCV / 2202`):**
       - Skip if `requiredLevels === 1` (`level2Skipped: true, signed: true`) or `level2Signed` already.
       - Resolve `hospitalDirectorCode` via `fetchPermissionCatalogWithCache({ permissionId: COVER_SHEET_LEVEL2_PERMISSION_ID, ... })` + `resolveReferralSignerFromCatalog(catalogRes.data, directorCode)`. Auth error → `{ ok: false, fatalAuth: true, error }`. Non-auth error / missing KCV permission → record `level2Error` and return `{ ok: true, result: { ..., level1Signed: true, level2Signed: false, signed: false, level2Error } }` so **Phase B (`Mục B`) still executes**.
       - Always `GET /nb-benh-an-to-bia/{id}?...` fresh before Level 2 (mandatory after L1 empty `200 OK` response, and on resume). Re-check `soCapKy === 1` / `level2Signed`.
       - Resolve `lichSuKyId = refreshedStatus.lichSuKyId ?? formMeta.lichSuKyId` with 1 `GET phieu-in` fallback if null; if still null, record `level2Error` (`MISSING_LICH_SU_KY_ID`) and continue to `Mục B`.
       - Call `PUT /nb-benh-an-to-bia/{id}` (`buildCoverSheetPutPayload`), then `POST /nv-lich-su-ky/trinh-ky` (`buildCoverSheetLevel2TrinhKyPayload`). Auth error → short-circuit (`fatalAuth: true`); non-auth error → record `level2Error` (with `level2Attempted: true` if `POST` dispatched) and continue to `Mục B`.
   - **Phase B (`Mục B P116`, Level 1 only):** Always executes when `includeMucB && mucBMeta`, even if `coverSheetResult.level2Error` is set (unless auth failed).
   - **Post-Check (`GET phieu-in`):** Reconciles ambiguous Level-2 `POST` timeouts (`p478Level2Attempted && postStatus.level2Signed` clears `level2Error`) and merges verified server state. Returns `buildPartialCoverSheetFailure` (`ok: false, partial: true`) if `level2Error` or `mucBError` remains, otherwise `{ ok: true, status, verified, data, message }`.
3. **Director Two-Form Signing (`signDirectorTwoForms` in `referral-service.js`):**
   - Signature: `export function signDirectorTwoForms(nbDotDieuTriId, payload = {}, deps = {})` serialized via `inFlightMap` (`referralInFlightMap`) per `(apiOrigin, patientId)`.
   - **Step 1:** Validate `patientId` and `readValidatedSigner` (`apiOrigin`).
   - **Step 2:** Resolve `hospitalDirectorCode` from `payload.settings` or `loadDischargeSettings`, then resolve `directorSigner` via `fetchPermissionCatalogWithCache({ permissionId: DIRECTOR_SIGN_PERMISSION_ID, ... })` + `resolveReferralSignerFromCatalog`. Short-circuit on auth error or missing KCV permission (`REFERRAL_SIGNER_NOT_FOUND`).
   - **Step 3:** Fetch `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{patientId}?maManHinh=001&maViTri=00101` (`FOUR_FORM_PHIEU_IN_QUERY`) and extract `directorTwoForms`.
     - If `directorTwoForms.existingCount === 0` → return `{ ok: false, code: "NO_DIRECTOR_FORMS", message: "Bệnh nhân chưa có Giấy ra viện (P036) hoặc Giấy chứng nhận phẫu thuật (P060)." }`.
     - If `directorTwoForms.allAssigned` → return `{ ok: true, status: "already_signed", data: { patientId, directorTwoForms, assignedDirectorSigner: directorSigner }, message: "Các phiếu P036, P060 hiện có đã được gán kí thủ trưởng trước đó." }`.
   - **Step 4 (Per-Item Non-Blocking Loop across `[...P036, ...P060]`):**
     - Skip items where `item.level2Assigned === true` (record in `alreadyAssignedItems`).
     - **Gate `3B`:** If `!item.level1DigitallySigned`, do NOT call `POST /trinh-ky` for this item; append `{ formCode, soPhieu, code: item.blockedReason || "LEVEL1_NOT_DIGITALLY_SIGNED", message: "${formLabel} chưa ký số cấp 1 — cần ký số cấp 1 trước khi gán kí thủ trưởng." }` to `failedItems` and **continue to the next item**!
     - Otherwise call `POST /api/his/v1/nv-lich-su-ky/trinh-ky` with `buildDirectorLevel2TrinhKyPayload({ lichSuKyId: item.lichSuKyId, nguoiKyId: directorSigner.id })` and `headers: { "Content-Type": "application/json", uri: buildPatientDetailUrl(patientId, webOrigin) }`.
     - If `trinhKyRes` is an auth error (`AUTH_ERROR_CODES.has(code)`) → short-circuit immediately (no post-check, no further items).
     - If `trinhKyRes` is a non-auth error → append to `failedItems` (marking `attempted: true` for timeout reconciliation) and **continue to the next item**!
     - If `trinhKyRes.ok` → append to `completedItems`.
   - **Step 5 (Post-Check Reconciliation & Outcome Formatting):**
     - If any item had a `POST` dispatched (`completedItems.length > 0 || attemptedFailedItems.length > 0`), re-fetch `GET phieu-in` (`maManHinh=001&maViTri=00101`) to verify/reconcile `directorTwoForms`.
     - If `failedItems.length > 0`:
       - Return `{ ok: false, partial: completedItems.length > 0 || alreadyAssignedItems.length > 0, code: failedItems[0].code, message: <clear summary listing completed vs failed items & reasons>, data: { patientId, directorTwoForms, completedItems, alreadyAssignedItems, failedItems, assignedDirectorSigner: directorSigner } }`.
     - Otherwise return `{ ok: true, status: "assigned", verified, data: { patientId, directorTwoForms, completedItems, alreadyAssignedItems, failedItems: [], assignedDirectorSigner: directorSigner }, message: <summary mentioning completed P036/P060 and skipped missing P060 if any> }`.
   - Also preserve `directorTwoForms` in `getReferralStatus` / `buildResultData` (via `...status`).
4. **Message Routing (`his-api-service.js`):**
   - Forward `settings: message.settings` inside `MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER`.
   - Add handler for `MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS` calling `signDirectorTwoForms(...)` with `referralInFlightMap`.

### Non-Functional
- Zero circular imports (`cover-sheet-service.js` → `session-catalog-cache.js`; `referral-service.js` → `cover-sheet-service.js`).
- Zero dynamic `import()` in `extension/src/background/`.
- Preserve full origin isolation across `http://10.212.1.100:2301` and `https://his.vduh.org`.

---

## 4. How to Implement

1. **Edit `extension/src/background/cover-sheet-service.js`:** Export `fetchPermissionCatalogWithCache`, implement resumable 2-level `P478` pipeline + `Mục B` partial continuation + post-check reconciliation.
2. **Edit `extension/src/background/referral-service.js`:** Import `fetchPermissionCatalogWithCache` from `./cover-sheet-service.js`; implement and export `signDirectorTwoForms` using pure helpers from `../shared/referral-domain.js`.
3. **Edit `extension/src/background/his-api-service.js`:** Import `signDirectorTwoForms`, forward `settings` in `ASSIGN_COVER_SHEET_SIGNER`, and route `MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS`.
4. **Create `extension/test/v512-phase-02-p478-two-level-background-service.test.mjs`** covering all test cases in Section 9.

---

## 5. Files to Create/Modify

- **Modify:** `extension/src/background/cover-sheet-service.js`
- **Modify:** `extension/src/background/referral-service.js`
- **Modify:** `extension/src/background/his-api-service.js`
- **Create:** `extension/test/v512-phase-02-p478-two-level-background-service.test.mjs`

---

## 6. Dependencies

- Phase 01 (`constants.js`, `cover-sheet-domain.js`, `referral-domain.js`).

---

## 7. Constraints

- Never create a circular import between `cover-sheet-service.js` and `referral-service.js`.
- Never execute `P478` Level 2 if `P478` Level 1 failed, and never skip `Mục B (P116)` on non-auth Level-2 failure.
- Never call `POST /trinh-ky` Level 2 for `P036`/`P060` when Level 1 is not digitally signed (`3B`), and never let 1 blocked/failed item prevent remaining items from running (`4C`).
- Never continue either pipeline after `NO_TOKEN`, `UNAUTHORIZED`, or `INVALID_TOKEN`.

---

## 8. Acceptance Criteria

- [x] `P478` fresh `0/2` → L1 + L2 (`ki-to-bia/` payload) + `Mục B` + post-check (`2/2` verified).
- [x] `P478` `1/2` resume (including other clinician's L1) skips L1 and completes L2 + `Mục B`; `soCapKy === 1` skips L2 & KCV catalog.
- [x] `P478` non-auth L2 failure returns `partial: true` while `Mục B` still signs, and retry finishes L2 only.
- [x] `signDirectorTwoForms`: assigns `{ id, chuKySo: 2, nguoiKyId }` for `P036` + all `P060` items; skips missing `P060` without error; blocks L1-not-digitally-signed items (`3B`) while continuing remaining items (`4C`); short-circuits on `401`; reconciles timeouts.
- [x] Shared 2-tier `dsQuyenKyId=2202` cache hits across `P478`, `P054`, and `signDirectorTwoForms` with origin isolation.
- [x] `node --import ./extension/test/setup.mjs --test extension/test/v512-phase-02-p478-two-level-background-service.test.mjs` passes 100% (0 failures, 0 skipped).

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v512-phase-02-p478-two-level-background-service.test.mjs`

Concrete test cases:
1. **`P478` Fresh `0/2` + `Mục B` Full Lifecycle & `1/2` Resume (Other Clinician's L1) & `2/2` Idempotency.**
2. **`P478` `soCapKy === 1` Adaptation, `lichSuKyId` Fallback & Timeout Reconciliation.**
3. **`P478` Partial L2 Failure Continuation (`Mục B` still signs) + Retry Recovery & `401` Short-Circuit.**
4. **`signDirectorTwoForms` Happy Path (`P036` + Multi-Item `P060`), Missing `P060` Non-Error Skip, and `already_signed` Idempotency.**
5. **`signDirectorTwoForms` Gate `3B` (`P036` `trangThai: 10` blocked, `P060` `trangThai: 50` STILL signs → `partial: true`, 0 `POST` for `P036`) & `4C` Non-Auth HIS Error Continuation & `401` Short-Circuit.**
6. **Shared 2-Tier `dsQuyenKyId=2202` Cache Hit (`P478` ↔ `signDirectorTwoForms` ↔ `P054`), Origin Isolation (`:2301` vs `https://his.vduh.org`), In-Flight Dedup, and `createMessageHandler` Routing (`ASSIGN_COVER_SHEET_SIGNER` + `SIGN_DIRECTOR_TWO_FORMS`).**
