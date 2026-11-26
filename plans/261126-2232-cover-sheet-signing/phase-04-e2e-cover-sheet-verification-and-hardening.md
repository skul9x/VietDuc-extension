# Phase 04: Real-Fixture E2E Verification, Edge-Case Hardening & Manifest Audit

> **Status:** Completed (2026-11-26) — Verified via `extension/test/cover-sheet-phase-04-e2e-verification.test.mjs` (4/4 tests passing).  
> **Dependencies:** Phases 01, 02, and 03 (`constants.js`, `jwt-decoder.js`, `cover-sheet-domain.js`, `cover-sheet-service.js`, `his-api-service.js`, `floating-widget.js`, `content-main.js`, `popup.{html,css,js}`)

## Objective
Verify the complete v3.0 Cover Sheet Signing pipeline end-to-end against real captured HIS fixtures from `Flows/Click to bia benh an/` and `Flows/Gan-ki-to-bia-BA/`, harden edge cases across all layers, confirm exact `PUT` and `POST trinh-ky` parity, audit `extension/manifest.json` and unpacked module accessibility, and produce a live-HIS manual & XML-parity verification checklist.

## Scope
- Create `extension/test/cover-sheet-phase-04-e2e-verification.test.mjs` replaying real captured HIS HTTP responses read-only from `Flows/Click to bia benh an/` and `Flows/Gan-ki-to-bia-BA/` through the full real stack (`captureBearerFromHeaders` → `createMessageHandler` → `cover-sheet-service.js` → `initContentApp` & `initPopupApp`).
- Perform edge-case hardening across shared, background, content, and popup modules (modifying implementation files only if testing uncovers edge cases).
- Audit `extension/manifest.json` and `src/` imports confirming:
  - Zero added permissions (strictly `activeTab`, `storage`, `webRequest`, `clipboardWrite`).
  - Scoped `host_permissions` (`http://10.212.1.100:2320/*`, `http://10.212.1.100:2301/*`).
  - `web_accessible_resources` covers all modules imported dynamically by `content-main.js` (including `src/shared/jwt-decoder.js` and `src/shared/cover-sheet-domain.js`).
  - `popup.html` remains strictly MV3 CSP-compliant.
- Create `docs/CHECKLIST-cover-sheet-signing-verification.md` documenting live-HIS Chrome `Load unpacked` testing and **XML `fileTruocKy` (`EMR_BA001.1.xml`) parity inspection**.
- Verify the complete test suite (`npm --prefix extension test`) passes with zero regressions across v1.0, v2.0, and v3.0.

## Requirements

### Functional
1. **Real-Fixture E2E Parity (Patient `582732`):**
   - Construct a synthetic non-secret UTF-8 JWT in test memory matching clinician schema (`nhanVienId: 11152`, `user_name`, `full_name`, future `exp`) and capture it via `captureBearerFromHeaders`.
   - Replay real fixture files strictly read-only (stripping cURL log headers via `── RESPONSE BODY ─────────────────────────` and extracting expected request JSONs from `--data-raw`):
     - `Flows/Gan-ki-to-bia-BA/20261126_221903_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_582732.txt` (pre-sign `trangThai: 0`)
     - `Flows/Gan-ki-to-bia-BA/20261126_221903_GET_api_his_v1_nb-benh-an-to-bia_582732.txt` (`lichSuKy: null`, empty `cdTruocPhauThuatId`/`cdSauPhauThuatId`)
     - `Flows/Gan-ki-to-bia-BA/20261126_221929_PUT_api_his_v1_nb-benh-an-to-bia_582732.txt` (expected `PUT` request & hydrated response `.data`)
     - `Flows/Gan-ki-to-bia-BA/20261126_221930_POST_api_his_v1_nv-lich-su-ky_trinh-ky.txt` (expected flattened `trinh-ky` request body & `0-byte` `200 OK` empty response)
     - `Flows/Gan-ki-to-bia-BA/20261126_221932_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_582732.txt` (post-sign `trangThai: 10`, `lichSuKyId: 3235452`)
     - `Flows/Click to bia benh an/20261126_222148_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_582732.txt` (contains both `P035` and `P478` signed `trangThai: 10`)
   - Assert exact structural & field parity between generated `PUT` / `POST trinh-ky` payloads and the real captured request bodies (all non-null fields, `cdTruocPhauThuatId: "15353"`, `cdSauPhauThuatId: "15353"`, all 1-level flattened keys `benhAn_*`, `cdKhoaKhamBenh_*`, `cdTruocPhauThuat_*`, `cdSauPhauThuat_*`, `cdVaoDieuTri_*`, `khoaNhapVien_*`, `cdTuVong: {}`, `duLieu1: { thanhTien: null }`, UUID v4 `uniqKey`, `chuKySo: 1`, `viTri: 1`, `nguoiKyId: 11152`).
   - Verify both Floating Widget 1-click signing and Toolbar Popup status + signing + `"Mở Tờ bìa BA"` editor URL output.
2. **Idempotency & Disambiguation on Real Fixtures:**
   - Replaying against `Flows/Click to bia benh an/20261126_222148_...` (containing both `P035` and `P478`) strictly targets `P478` (`EMR_BA001.1`, `baoCaoId: 1002`), detects `trangThai: 10` / `lichSuKyId: 3235452`, displays `"Đã gán ký"`, and issues zero `PUT` or `POST` requests.
3. **Hardening Scenarios:**
   - **Concurrent Popup + Widget Collision:** Simultaneous trigger from Popup and Floating Widget for patient `582732` shares the Service Worker in-flight lock and produces exactly 1 `PUT` and 1 `POST`.
   - **Pre-Filled Pre/Post-Op ICD Preservation:** When `cdTruocPhauThuatId` or `cdSauPhauThuatId` is already set on `nb-benh-an-to-bia`, conditional fill preserves the pre-existing ID instead of overwriting it.
   - **Missing Primary ICD Safety:** When no ICD exists on the record, pre/post-op IDs remain `null` cleanly rather than sending invalid IDs.
   - **Expired JWT & HIS Permission Denial:** Expired JWT clears `chrome.storage.session` and notifies user; HIS `code !== 0` response (e.g. account lacking `QK003` signing privilege) surfaces HIS error text cleanly without fake success.
   - **SPA Navigation Mid-Signing:** Switching patient ID before signing resolves aborts UI updates cleanly without leaking patient A's status onto patient B's widget.
4. **Manual & XML-Parity Verification Checklist (`docs/CHECKLIST-cover-sheet-signing-verification.md`):**
   - Document step-by-step live Chrome `Load unpacked` checks:
     - Token capture & logged-in signer display (`GET_AUTH_STATUS`).
     - Unsigned `582xxx` patient test via Floating Widget 1-click & Popup 1-click.
     - Verification of `GET /api/his/v1/files/{fileTruocKy}` (`EMR_BA001.1.xml`) parity against an editor-signed cover sheet (confirming no blank fields in `<duLieuKy>` or rendered PDF/Editor preview via `"Mở Tờ bìa BA"`).
     - Idempotent repeat-click check & digital signing readiness check in HIS Editor.

### Non-Functional
- Completely offline, deterministic `node --test` execution under `npm --prefix extension test`.
- Zero regressions across all existing v1.0 (`phase-01..04`) and v2.0 (`discharge-phase-01..04`) test suites.

## How to Implement

### Step 1: Create `extension/test/cover-sheet-phase-04-e2e-verification.test.mjs`
- Implement pure test fixture helpers inside the test file:
  - `extractCurlResponseJson(filePath)` and `extractCurlRequestJson(filePath)` parsing capture files read-only without ever writing to `Flows/`.
  - `createSyntheticJwt(claims)` encoding header + UTF-8 JSON payload as Base64URL to avoid embedding any real credentials from `Flows/`.
  - `assertCoverSheetPayloadParity(actual, expected, ignoredKeys = new Set(["uniqKey"]))` comparing every non-null field and flattened key accurately.
- Wire full end-to-end harness: `captureBearerFromHeaders` → `createMessageHandler` (with shared `storage` and real `fetchImpl` mock backed by parsed `Flows/` payloads) → `createRuntimeBridge` → both `initContentApp` and `initPopupApp`.
- Include Manifest V3 & static resource audit test reading `extension/manifest.json` and scanning `src/content/` + `src/shared/` ES module files to confirm every module is reachable under `web_accessible_resources` and permissions remain strictly `["activeTab", "storage", "webRequest", "clipboardWrite"]`.

### Step 2: Harden Any Edge Cases Uncovered During E2E Replay
- Inspect any mismatches revealed by `assertCoverSheetPayloadParity` or concurrency/SPA tests and refine the corresponding Phase 01–03 module while re-running all tests.

### Step 3: Create `docs/CHECKLIST-cover-sheet-signing-verification.md`
- Write a clear, concise Vietnamese/technical manual checklist for Chrome `Load unpacked` validation on the live HIS hospital server, explicitly covering **XML `EMR_BA001.1.xml` parity comparison** and **"Mở Tờ bìa BA"** visual confirmation before/after real digital signing.

## Files to Create / Modify
- **Create:** `extension/test/cover-sheet-phase-04-e2e-verification.test.mjs` — Real-fixture E2E replay, payload parity checks, hardening scenarios, and manifest/packaging audit.
- **Create:** `docs/CHECKLIST-cover-sheet-signing-verification.md` — Manual live-HIS verification & XML parity checklist.
- **Modify (only if hardening uncovers defects):** `extension/src/shared/cover-sheet-domain.js`, `extension/src/background/cover-sheet-service.js`, `extension/src/content/content-main.js`, `extension/src/content/floating-widget.js`, or `extension/src/popup/popup.js`.

## Dependencies
- Phases 01, 02, and 03 completed.
- Read-only repository captures in `Flows/Click to bia benh an/` and `Flows/Gan-ki-to-bia-BA/`.
- Existing v1.0 & v2.0 test suites in `extension/test/`.

## Constraints
- Never modify any capture files in `Flows/` or `all-flow/`.
- Never commit real captured Bearer JWT tokens or patient PII inside test source files or checklists.
- Keep `extension/manifest.json` permissions strictly unchanged.
- Do not introduce external npm packages or build steps.

## Acceptance Criteria
- Real-fixture E2E tests replay `Flows/Gan-ki-to-bia-BA/` and `Flows/Click to bia benh an/` successfully across both Floating Widget and Toolbar Popup, confirming exact `PUT` & `POST trinh-ky` payload parity, empty `200 OK` handling, `P035` vs `P478` disambiguation, and idempotent post-sign short-circuiting.
- All hardening scenarios (concurrent lock deduplication, pre-filled ICD preservation, missing primary ICD safety, expired JWT eviction, HIS `code !== 0` permission errors, SPA navigation race abort) pass deterministically.
- Manifest V3 & `web_accessible_resources` audit passes with zero extra permissions and full coverage of all dynamically imported files.
- Entire suite (`npm --prefix extension test`) passes 100% with zero regressions across v1.0, v2.0, and v3.0.
- `docs/CHECKLIST-cover-sheet-signing-verification.md` exists and is complete for live-HIS testing.

## Comprehensive File-Based Test
- **Test File:** `extension/test/cover-sheet-phase-04-e2e-verification.test.mjs`
- **Command:** `node --test --import ./extension/test/setup.mjs extension/test/cover-sheet-phase-04-e2e-verification.test.mjs`
- **Coverage:**
  1. Real-fixture Floating Widget E2E (`582732` `Flows/Gan-ki-to-bia-BA/`): `captureBearerFromHeaders` → 1-click `.fab-cover-btn` → exact parity check on `PUT` & flattened `POST trinh-ky` payloads vs captured requests, `0-byte` `200 OK` response handling, `lichSuKyId: 3235452` extraction, and `"Mở Tờ bìa BA"` Editor URL verification.
  2. Real-fixture Toolbar Popup E2E & post-sign idempotency (`Flows/Click to bia benh an/`): strictly matches `P478` (`EMR_BA001.1`) over `P035` (`EMR_BA254`), renders `"Đã gán ký"`, and verifies zero `PUT`/`POST` calls on repeat sign attempts.
  3. Edge-case hardening suite: concurrent Popup + Widget lock deduplication, partial/full pre-filled ICD preservation, missing primary ICD safety, expired JWT eviction, HIS `code !== 0` signing-permission error surfacing, and mid-signing SPA patient switch abort.
  4. Manifest V3 & resource accessibility audit across `extension/manifest.json`, `popup.html`, and all `src/content/*.js` & `src/shared/*.js` files.
