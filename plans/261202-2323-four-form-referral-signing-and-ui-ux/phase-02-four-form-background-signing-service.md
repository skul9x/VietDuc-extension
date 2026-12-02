# Phase 02: Sequential Fail-Fast 4-Form Background Signing Service

**Target Plan:** `261202-2323-four-form-referral-signing-and-ui-ux`  
**Phase File:** `phase-02-four-form-background-signing-service.md`  
**Status:** ✅ Completed  

---

## Objective

Implement the sequential, fail-fast, dual-origin 4-form referral signing orchestrator (`P036` → all unsigned `P060` → `P1324` → `P054`) inside `extension/src/background/referral-service.js` and wire it in `extension/src/background/his-api-service.js`, eliminating obsolete `POST /api/his/v1/nb-chuyen-vien` referral creation and enforcing Option A permission checks (`dsQuyenKyId=3` before Group 1; `dsQuyenKyId=2202` immediately before `P054`).

---

## Scope

- Modify `extension/src/background/referral-service.js`:
  - Switch `phieu-in` queries to `FOUR_FORM_PHIEU_IN_QUERY` (`maManHinh=001&maViTri=00101`).
  - Upgrade `getReferralStatus` to return full 4-form status (`forms`, `signedFormsCount`, `allFourSigned`) alongside `patientAddress` and `P054` metadata.
  - Implement `signReferralFourForms(nbDotDieuTriId, options, deps)` executing sequentially across `REFERRAL_FOUR_FORM_SPECS`, halting immediately on any real error or uncreated `P054`, running best-effort post-check `phieu-in` refresh, and returning structured per-form outcomes.
  - Remove `createReferralSlip` and any `POST /api/his/v1/nb-chuyen-vien` mutation calls (delegating `createAndSignReferral` alias cleanly to `signReferralFourForms`).
- Modify `extension/src/background/his-api-service.js` to dispatch `MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS` (and `CREATE_AND_SIGN_REFERRAL`) through `signReferralFourForms` with `referralInFlightMap` and origin context (`{ apiOrigin, webOrigin }`).
- **Out of scope:** Pure domain logic (Phase 01), Floating Widget / Popup UI changes (Phase 03), and legacy test updates / `Ki-4-to/` fixture creation (Phase 04).

---

## Requirements

### Functional
1. **4-Form URL Builders (`extension/src/background/referral-service.js`):**
   - `buildPhieuInUrl(patientId, apiOrigin)`: `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/phieu-in/${encodeURIComponent(patientId)}?${FOUR_FORM_PHIEU_IN_QUERY}` (`maManHinh=001&maViTri=00101`).
   - `buildLoginPermissionCatalogUrl(apiOrigin)`: `${apiOrigin}/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=${encodeURIComponent(LOGIN_SIGN_PERMISSION_ID)}` (`3`).
   - `buildKcvCatalogUrl(apiOrigin)`: `${apiOrigin}/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=${encodeURIComponent(REFERRAL_SIGN_PERMISSION_ID)}` (`2202`).
   - Print render URLs per form:
     - `P036`: `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/phieu-ra-vien/${encodeURIComponent(patientId)}`
     - `P060`: `${apiOrigin}/api/his/v1/nb-dv-cdha-tdcn-pt-tt/pt-tt/giay-chung-nhan-pt-tt?nbDotDieuTriId=${encodeURIComponent(patientId)}&soPhieu=${encodeURIComponent(soPhieu)}`
     - `P1324`: `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/phieu-hen-kham/${encodeURIComponent(patientId)}`
     - `P054`: `${apiOrigin}/api/his/v1/nb-chuyen-vien/phieu-chuyen-vien/${encodeURIComponent(chuyenVienId)}`

2. **Upgraded Read-Only Status (`getReferralStatus`):**
   - Validates JWT via `readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin })` without network writes.
   - Fetches `noi-tru/{id}`, `nb-chuyen-vien?nbDotDieuTriId={id}`, and `phieu-in/{id}?maManHinh=001&maViTri=00101` in parallel (`pickFirstError` prioritizing `AUTH_ERROR_CODES`).
   - Computes `extractFourFormStatuses({ phieuInPayload: phieuInRes.json, referralList: chuyenVienRes.data })`.
   - Returns `{ ok: true, data: { patientId, patientAddress, ...fourFormStatus } }`.

3. **Sequential Fail-Fast 4-Form Signing (`signReferralFourForms`):**
   - Protected by per-origin, per-patient concurrency lock (`inFlightMap`, cleaned in `finally`).
   - **Step 1 — Auth, Settings & Context:**
     - `readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin })` + `loadDischargeSettings` (or sanitized `options.settings`).
     - Fetch `noi-tru/{id}`, `nb-chuyen-vien?nbDotDieuTriId={id}`, `phieu-in/{id}?maManHinh=001&maViTri=00101`.
     - If `allFourSigned === true`: return `{ ok: true, status: "already_signed", data: { patientId, patientAddress, ...context.status }, message: "Cả 4 tờ chuyển tuyến (P036, P060, P1324, P054) đã được gán ký." }` with zero writes.
   - **Step 2 — Group 1 (`P036`, `P060` all unsigned `dsSoPhieu` entries, `P1324`):**
     - Partition Group 1 specs cleanly:
       - If `!form.exists` (`dsSoPhieu` empty): add `spec.formCode` to `skippedMissingForms` and skip silently without error.
       - If `form.signed`: record in `alreadySignedForms` and skip writes.
       - Collect unsigned items (for `P060`, ALL entries in `form.unsignedItems`).
     - **Pre-flight Group 1 Permission (`dsQuyenKyId=3`):** Only when at least 1 Group 1 item needs signing, call `GET buildLoginPermissionCatalogUrl(apiOrigin)` and validate via `resolveLoggedInSignerFromPermissionCatalog(permRes.data, jwtSigner)`. If missing permission `3` or catalog request fails → **fail-fast immediately** (zero writes) returning `{ ok: false, partial: false, code, failedForm: firstUnsignedGroup1Code, message, data }`.
     - **Sequential Group 1 Execution:** For each Group 1 item (`P036` → each unsigned `P060.soPhieu` → `P1324`):
       1. For `P060`, validate that the unsigned entry has a non-empty `soPhieu` before requesting `giay-chung-nhan-pt-tt`; if `soPhieu` is missing/blank → **fail-fast immediately** (`code: "API_ERROR"`, `failedForm: "P060"`) rather than requesting `?soPhieu=undefined`.
       2. `GET` form print render URL via `requestHisApi`.
       3. Extract `baoCaoDaInId` via `extractPrintReportId(printRes.data, spec.responseShape)`. If null → fail-fast error (`API_ERROR`) naming the form and `soPhieu`.
       4. `POST /api/his/v1/nv-lich-su-ky/trinh-ky` with `{ baoCaoDaInId, trinhKyVaiTroId: null, nguoiKyId: jwtSigner.nhanVienId }` and header `uri: buildPatientDetailUrl(patientId, webOrigin)` via `requestHisApi` (accepting empty `200 OK` bodies and checking `code !== 0`).
       5. On ANY failure in (1)–(4): **halt immediately** (do not run remaining Group 1 items or `P054`), perform best-effort `phieu-in` + `nb-chuyen-vien` refresh, and return `{ ok: false, partial: completedForms.length > 0, code, failedForm: spec.formCode, failedSoPhieu, completedForms, alreadySignedForms, skippedMissingForms, message, data: refreshedState }`.
       6. On success: push entry into `completedForms`.
   - **Step 3 — Group 2 (`P054`, Option A):**
     - **Existing already-signed `P054` (`p054Status.exists && p054Status.signed`):** Push `"P054"` into `alreadySignedForms`, leave `kcvSigner = null` safely, and **skip** both `dsQuyenKyId=2202` lookup and `GET /phieu-chuyen-vien` / `POST /trinh-ky` (never double-signing `P054` or failing on `KCV` when `P054` was already signed).
     - **Uncreated `P054` (`!p054Status.hasExistingReferral || p054Status.chuyenVienId == null`):**
       - Never call `POST /nb-chuyen-vien`. Refresh context (best-effort if Group 1 wrote anything) and return `{ ok: false, partial: completedForms.length > 0, code: "REFERRAL_NOT_CREATED", failedForm: "P054", completedForms, alreadySignedForms, skippedMissingForms, message: "...Chưa tạo Giấy chuyển tuyến (P054) trên HIS nên chưa gán ký được P054...", data: refreshedState }`.
     - **Existing unsigned `P054`:**
       - Check `dsQuyenKyId=2202` (`buildKcvCatalogUrl(apiOrigin)`) **only now (Option A — immediately before signing `P054`)** and validate `settings.hospitalDirectorCode` via `resolveReferralSignerFromCatalog`. If missing KCV `2202` or catalog fails → **fail-fast at `P054`** (Group 1 signatures remain intact!), refresh context, return `{ ok: false, partial: completedForms.length > 0, code, failedForm: "P054", completedForms, alreadySignedForms, skippedMissingForms, message, data: refreshedState }`.
       - Call `GET buildPrintReferralUrl(chuyenVienId, apiOrigin)` → extract `baoCaoDaInId` → `POST /api/his/v1/nv-lich-su-ky/trinh-ky` with `nguoiKyId: kcvSigner.id` and `uri: buildPatientDetailUrl(patientId, webOrigin)`. On failure → fail-fast + refresh + structured error naming `P054`.
   - **Step 4 — Final Post-Check & Return:**
     - When `completedForms.length === 0` (e.g., `P036`, `P1324`, `P054` were already signed while `P060` is `Không có` in `skippedMissingForms`), skip redundant post-check HTTP calls and return `{ ok: true, status: "already_signed_available", verified: true, data: { patientId, patientAddress, ...context.status, completedForms, alreadySignedForms, skippedMissingForms, assignedDirectorSigner: null, loggedInSigner: jwtSigner }, message }` with `allFourSigned: false`.
     - Otherwise (`completedForms.length > 0`), run best-effort refresh of `phieu-in?maManHinh=001&maViTri=00101` + `nb-chuyen-vien` so `forms`, `signedFormsCount`, and `allFourSigned` mirror server truth.
     - Return `{ ok: true, status, verified, data: { patientId, patientAddress, ...finalStatus, completedForms, alreadySignedForms, skippedMissingForms, assignedDirectorSigner: kcvSigner, loggedInSigner: jwtSigner }, message }`.

4. **Message Dispatcher Wiring (`extension/src/background/his-api-service.js`):**
   - Handle `MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS` (and keep `CREATE_AND_SIGN_REFERRAL` forwarding to `signReferralFourForms`) with `{ ...deps, storage, apiOrigin, webOrigin, inFlightMap: referralInFlightMap }`.

### Non-Functional
- **No Auto-Creation:** Remove `createReferralSlip` and any `POST /api/his/v1/nb-chuyen-vien` calls from `referral-service.js`.
- **Stateless Service Worker & Per-Origin Isolation:** Zero module-level patient state; all HTTP calls use `apiOrigin` and `uri` uses `webOrigin`.
- **Clear Vietnamese Error Messages:** Every failure response must clearly identify the failing form (`P036`, `P060 (số phiếu ...)`, `P1324`, `P054`), the error reason, and summarize forms already signed in the same run if `completedForms.length > 0`.

---

## How to Implement

### Step 1: Refactor `extension/src/background/referral-service.js`
- Remove `createReferralSlip`, `buildTongKetRaVienUrl`, `buildCreateReferralUrl`, and `fetchLatestSurgery` import from `referral-service.js`.
- Update `buildPhieuInUrl` to `FOUR_FORM_PHIEU_IN_QUERY`, add URL builders for `dsQuyenKyId=3` and the 3 Group 1 print endpoints, and parameterize a single `signSingleFormStep` helper executing `GET render -> extractPrintReportId -> POST trinh-ky` cleanly for any spec.
- Implement `getReferralStatus` and `signReferralFourForms` (plus `createAndSignReferral` alias forwarding to `signReferralFourForms`).

### Step 2: Update `extension/src/background/his-api-service.js`
- Import `signReferralFourForms` alongside `getReferralStatus` and handle `MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS`.

### Step 3: Write the Phase 02 Single Verification Test
- Create `extension/test/v51-phase-02-four-form-background-service.test.mjs` testing every sequential path, Option A permission check, fail-fast halt, and concurrency lock.

---

## Files to Create / Modify

- **Modify:** `extension/src/background/referral-service.js` — Implement 4-form status check and sequential fail-fast `signReferralFourForms`; remove `POST /nb-chuyen-vien` creation.
- **Modify:** `extension/src/background/his-api-service.js` — Wire `MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS` to `signReferralFourForms`.
- **Create (Test Only):** `extension/test/v51-phase-02-four-form-background-service.test.mjs` — Single comprehensive file-based test for Phase 02.

---

## Dependencies

- Phase 01 (`REFERRAL_FOUR_FORM_SPECS`, `FOUR_FORM_PHIEU_IN_QUERY`, `LOGIN_SIGN_PERMISSION_ID`, `selectFourReferralForms`, `extractFourFormStatuses`, `resolveLoggedInSignerFromPermissionCatalog`, `extractPrintReportId`, `MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS`).

---

## Constraints

- NEVER send `POST /api/his/v1/nb-chuyen-vien`.
- NEVER verify `dsQuyenKyId=2202` before Group 1 (`P036`, `P060`, `P1324`) finishes (Option A).
- NEVER continue to subsequent forms after any permission error, render failure, or `trinh-ky` failure.
- **Single-Test Rule:** Do **not** create or run more than one test file for Phase 02. After completing implementation, run **only** `extension/test/v51-phase-02-four-form-background-service.test.mjs` and stop for user review.

---

## Acceptance Criteria

1. `signReferralFourForms` signs `P036` → `P060` (all unsigned entries) → `P1324` using `jwt.nhanVienId` (`dsQuyenKyId=3`) and then `P054` using `hospitalDirectorCode` (`dsQuyenKyId=2202`), with zero `POST /nb-chuyen-vien` calls.
2. Empty `dsSoPhieu` on `P036`/`P060`/`P1324` skips silently without failing the batch, while `allFourSigned` remains `false`.
3. Missing `P054` allows Group 1 (`P036`, `P060`, `P1324`) to sign cleanly, then halts at `P054` with `code: "REFERRAL_NOT_CREATED"`, `failedForm: "P054"`, and refreshed server status.
4. `hospitalDirectorCode` missing `KCV (2202)` allows Group 1 to sign cleanly, then halts at `P054` with `code: "SIGNER_MISSING_KCV_PERMISSION"`, `failedForm: "P054"`.
5. Mid-chain errors (e.g., `P060` network failure or `code !== 0`, or missing permission `3`) halt immediately without calling later forms, post-check `phieu-in`, and preserve idempotent re-entry via `inFlightMap`.

---

## Comprehensive File-Based Test

- **Test File:** `extension/test/v51-phase-02-four-form-background-service.test.mjs`
- **Execution Command (run ONLY this test after completing Phase 02, then stop for user review):**  
  `node --test --import ./extension/test/setup.mjs ./extension/test/v51-phase-02-four-form-background-service.test.mjs`
- **Required Test Cases Covered Inside This Single File:**
  1. Full 4/4 sequential signing happy path (`P036` → `P060` → `P1324` → `P054`) asserting exact HTTP call order, `dsQuyenKyId=3` before Group 1, `dsQuyenKyId=2202` before `P054`, `Array` extraction (`data[0].id`) for `P060`, split `nguoiKyId`, `uri` header, post-check, and zero `POST /nb-chuyen-vien`.
  2. Multi-surgery `P060` (1 signed + 2 unsigned entries): verifies only the 2 unsigned `soPhieu` entries are rendered and signed sequentially.
  3. Missing Group 1 form (`P060` empty `dsSoPhieu`): silently skipped while `P036`, `P1324`, `P054` succeed and `allFourSigned === false`.
  4. Missing `P054` (`nb-chuyen-vien: []`): verifies Group 1 signs completely, then returns `{ ok: false, partial: true, code: "REFERRAL_NOT_CREATED", failedForm: "P054" }` with refreshed status.
  5. Option A `KCV (2202)` missing permission: Group 1 signs completely, then halts at `P054` with `SIGNER_MISSING_KCV_PERMISSION`.
  6. Fail-fast mid-chain error on `P060` (and pre-Group-1 missing permission `3`): halts immediately without invoking `P1324`/`P054`, runs post-check, and returns structured `failedForm` + `completedForms`.
  7. 4/4 `already_signed` idempotency (zero writes), `https://his.vdug.org` dual-origin routing, and concurrent `inFlightMap` deduplication via `dispatchApiMessage`.

---
Next Phase: [Phase 03: Extension-Wide UI/UX Optimization, Obsolete Button Removal & 4-Badge Signing UI](./phase-03-ui-ux-cleanup-and-four-form-ui.md)
