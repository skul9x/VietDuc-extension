# Phase 04: Real-Fixture E2E Verification, Edge-Case Hardening & Manifest Audit

**Status:** Completed (2026-11-27) — Verified via `extension/test/referral-phase-04-e2e-verification.test.mjs` (4/4 tests passing).  
**Dependencies:** Phases 01, 02, and 03 (`constants.js`, `discharge-domain.js`, `referral-domain.js`, `cover-sheet-service.js`, `referral-service.js`, `his-api-service.js`, `discharge-autofill-engine.js`, `floating-widget.js`, `content-main.js`, `popup.{html,css,js}`), read-only captures in `Flows/Chuyen-tuyen/` and `Flows/Gan-ky-Chuyen-tuyen-2/`

## Objective
Verify the complete v4.0 Referral Flow (Discharge `"chuyen_tuyen"` DOM autofill, selectable Patient Address display, `POST /nb-chuyen-vien` creation, and `P054 / EMR_BA072` `KCV 2202` signing) end-to-end against real captured HIS fixtures from `Flows/Chuyen-tuyen/` and `Flows/Gan-ky-Chuyen-tuyen-2/`, harden all edge cases across layers, audit `extension/manifest.json` & CSP compliance, confirm 100% test pass rate across v1.0–v4.0, and provide a live-HIS manual verification checklist.

## Scope
- Create `extension/test/referral-phase-04-e2e-verification.test.mjs` replaying real captured HIS HTTP fixtures read-only from `Flows/Chuyen-tuyen/` and `Flows/Gan-ky-Chuyen-tuyen-2/` through the full real stack (`captureBearerFromHeaders` → `createMessageHandler` → `referral-service.js` → `initContentApp` + `autofillDischargeModal` & `initPopupApp`).
- Harden any edge cases uncovered during real-fixture E2E replay across `referral-domain.js`, `discharge-domain.js`, `referral-service.js`, `floating-widget.js`, `content-main.js`, and `popup.js`.
- Audit `extension/manifest.json` and static HTML/imports confirming zero extra permissions (`activeTab`, `storage`, `webRequest`, `clipboardWrite`), scoped `host_permissions`, `web_accessible_resources` coverage of `src/shared/referral-domain.js`, and strict `popup.html` MV3 CSP.
- Create `docs/CHECKLIST-referral-manual-verification.md` documenting live-HIS Chrome `Load unpacked` validation steps.
- Verify the complete suite (`npm --prefix extension test`) passes with zero regressions across v1.0, v2.0, v3.0, and v4.0.

## Requirements

### Functional
1. **Real-Fixture E2E Parity (Patient `582732`):**
   - Build synthetic non-secret UTF-8 JWT in test memory matching clinician schema (`nhanVienId: 11152`, `user_name: "BM090"`, `full_name: "Lê Văn Bình"`, future `exp`) and capture via `captureBearerFromHeaders`.
   - Read real capture files strictly read-only (`Flows/Chuyen-tuyen/` and `Flows/Gan-ky-Chuyen-tuyen-2/`):
     - `Flows/Chuyen-tuyen/20261127_001211_GET_api_his_v1_nb-dot-dieu-tri_noi-tru_582732.txt` (`diaChi: "Xã Nguyễn Văn Linh, Tỉnh Hưng Yên, Việt Nam"`, `ngheNghiepId: 4213`, `thoiGianVaoVien`)
     - `Flows/Chuyen-tuyen/20261127_001211_GET_api_his_v1_nb-dot-dieu-tri_tong-ket-ra-vien_582732.txt` (`vienChuyenDenId: 1264`, `dsCdChinhId: [15353]`, `dsCdKemTheoId: [15442]`, `thoiGianRaVien`)
     - `Flows/Chuyen-tuyen/20261127_001213_GET_api_his_v1_nb-chuyen-vien.txt` (pre-create empty `data: []`)
     - `Flows/Chuyen-tuyen/20261127_001228_POST_api_his_v1_nb-chuyen-vien.txt` (expected request body + created response `id: 47055`, `soPhieu: "25733/2026/GCT"`)
     - `Flows/Chuyen-tuyen/20261127_001229_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_582732.txt` (contains signed `P114` and unsigned `P054`)
     - `Flows/Gan-ky-Chuyen-tuyen-2/20261127_001415_GET_api_his_v1_dm-nhan-vien-quyen-ky_nhan-vien.txt` (`KCV 2202` list containing `4584 - VD01207` and excluding `11152 - BM090`)
     - `Flows/Gan-ky-Chuyen-tuyen-2/20261127_001415_GET_api_his_v1_nb-chuyen-vien_phieu-chuyen-vien_47055.txt` (`baoCaoDaInId: 29365502`)
     - `Flows/Gan-ky-Chuyen-tuyen-2/20261127_001441_POST_api_his_v1_nv-lich-su-ky_trinh-ky.txt` (expected `{"baoCaoDaInId": 29365502, "trinhKyVaiTroId": null, "nguoiKyId": 4584}` and response `id: 3236151`, `trangThai: 10`)
     - `Flows/Gan-ky-Chuyen-tuyen-2/20261127_001442_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_582732.txt` (post-sign `P054` `trangThai: 10`, `lichSuKyId: 3236151`, `nguoiKyId: 4584`)
   - Verify exact structural parity between extension-generated `POST /nb-chuyen-vien` payload and the captured request (with expected intentional overrides: `tinhTrangChuyenVien: "Ổn định"`, fresh P114+`Lưng`/`Cổ` `dauHieuLamSang` & `huongDieuTri` bold HTML, and omitted `ketQuaXnCls`/`phuongPhapDaSuDung`/`kyThuatSuDung`/`phauThuat`/`nguoiUyQuyenId`) and exact 1:1 parity on `POST /nv-lich-su-ky/trinh-ky`.
2. **Discharge `"chuyen_tuyen"` DOM Autofill E2E:**
   - Simulate realistic AntD `Thông tin ra viện` modal DOM (with `Tình trạng ra viện*` options including `"Ra viện"` and `"Chuyển tuyến/Chuyển cơ sở KBCB theo yêu cầu chuyên môn"`, plus `Phòng hẹn khám`, `Loại hẹn khám`, `Viện chuyển đến`, and collapsed `Thông tin khác`), switch mode to `Chuyển tuyến`, trigger autofill via both Floating Widget and Popup, and verify:
     - `Tình trạng ra viện*` selects `"Chuyển tuyến/Chuyển cơ sở KBCB theo yêu cầu chuyên môn"`.
     - `Lời dặn bác sĩ` & `Hướng điều trị và các chế độ tiếp theo` use `"Kính chuyển bệnh viện theo dõi điều trị tiếp. Khám lại sau 4 tuần hoặc khi có bất thường."`.
     - `Phòng hẹn khám` and `Loại hẹn khám` are filled normally.
     - `Viện chuyển đến` is never modified by autofill.
3. **Hardening Scenarios:**
   - **Existing Unsigned Slip (`47055`):** `GET /nb-chuyen-vien` returns `[existing47055]` while `P054` is `trangThai: 0` → skips `POST /nb-chuyen-vien` and signs `47055`.
   - **Existing Already-Signed Slip (`001442` fixture):** Zero `POST /nb-chuyen-vien`, zero `GET phieu-chuyen-vien/{id}`, zero `POST trinh-ky`, displays `soPhieu` + `"Vũ Văn Cường"`.
   - **Fallback Current Time:** When `tong-ket-ra-vien` lacks `thoiGianRaVien`, verifies `+07:00` timestamp derivation from `nowMs`.
   - **Missing Target Hospital / Missing P114 Diagnosis / Missing `KCV` Permission:** Each blocks cleanly before any mutation.
   - **Concurrent Popup + Widget Collision:** Shared `inFlightMap` ensures exactly 1 `POST /nb-chuyen-vien` and 1 `POST /trinh-ky`.
   - **SPA Navigation Race & Expired JWT Eviction:** Clean abort and storage eviction.
   - **Manifest & Resource Audit:** Permissions strictly `["activeTab", "storage", "webRequest", "clipboardWrite"]`, `web_accessible_resources` covers all `src/content/*.js` and `src/shared/*.js`, `popup.html` meets MV3 CSP.
4. **Manual Verification Checklist (`docs/CHECKLIST-referral-manual-verification.md`):**
   - Document live-HIS Chrome `Load unpacked` checks:
     - Patient address display & right-click search + copy button.
     - `Thông tin ra viện` `[Chuyển tuyến]` toggle autofill, manual `Viện chuyển đến` selection + manual `Lưu`.
     - 1-click `Tạo & Ký Giấy chuyển tuyến`, confirming `25xxx/2026/GCT` appears in `Giấy chuyển cấp` and `P054 / EMR_BA072` shows `Trình ký` for `VD01207` in `In - Bác sĩ`.
     - Repeat-click idempotency check (both unsigned-existing and already-signed cases).

### Non-Functional
- Completely offline, deterministic `node --test` execution under `npm --prefix extension test`.
- Zero regressions across all existing v1.0, v2.0, and v3.0 suites.

## How to Implement

### Step 1: Create `extension/test/referral-phase-04-e2e-verification.test.mjs`
- Implement local test-only fixture helpers (`extractCurlResponseJson`, `extractCurlRequestJson`, `createSyntheticJwt`) reading `Flows/Chuyen-tuyen/` and `Flows/Gan-ky-Chuyen-tuyen-2/` read-only.
- Wire full end-to-end harness (`captureBearerFromHeaders` → `createMessageHandler` → `referral-service.js` → `initContentApp` + `autofillDischargeModal` & `initPopupApp`) with deterministic `nowMs: 1795713000_000` (matching the `2026-11-27 00:12` capture window so synthetic JWT `exp` stays valid regardless of wall clock).
- Add all real-fixture E2E, hardening, concurrency, SPA abort, and Manifest V3 audit tests.

### Step 2: Harden Any Edge Cases Uncovered During E2E Replay
- Fix any payload, DOM matching, or sequence-guard discrepancies discovered during real-fixture replay and re-run `npm --prefix extension test`.

### Step 3: Create `docs/CHECKLIST-referral-manual-verification.md`
- Write a clear Vietnamese/technical step-by-step manual checklist for Chrome `Load unpacked` validation on the live HIS hospital server.

## Files to Create / Modify
- **Create:** `extension/test/referral-phase-04-e2e-verification.test.mjs` — Real-fixture E2E replay, discharge `"chuyen_tuyen"` autofill E2E, hardening scenarios, and Manifest V3 audit.
- **Create:** `docs/CHECKLIST-referral-manual-verification.md` — Manual live-HIS Chrome verification checklist.
- **Modify (only if hardening uncovers defects):** `extension/src/shared/referral-domain.js`, `extension/src/shared/discharge-domain.js`, `extension/src/background/referral-service.js`, `extension/src/content/floating-widget.js`, `extension/src/content/content-main.js`, or `extension/src/popup/popup.js`.

## Dependencies
- Phases 01, 02, and 03 completed.
- Read-only captures in `Flows/Chuyen-tuyen/` and `Flows/Gan-ky-Chuyen-tuyen-2/`.

## Constraints
- Never modify any file in `Flows/` or `all-flow/`.
- Never commit real captured Bearer tokens or patient PII inside test source files or docs.
- Keep `extension/manifest.json` permissions unchanged and avoid introducing build tools or npm dependencies.

## Acceptance Criteria
- Real-fixture E2E tests replay `Flows/Chuyen-tuyen/` and `Flows/Gan-ky-Chuyen-tuyen-2/` cleanly across Discharge `"chuyen_tuyen"` autofill, Floating Widget, and Toolbar Popup.
- All hardening scenarios (existing unsigned `GCT`, existing signed `P054`, fallback `+07:00` time, missing hospital, missing P114 diagnosis, missing `KCV 2202`, concurrent lock deduplication, SPA abort, expired JWT) pass deterministically.
- Manifest V3 & `web_accessible_resources` audit passes.
- Entire suite (`npm --prefix extension test`) passes 100% across v1.0, v2.0, v3.0, and v4.0.
- `docs/CHECKLIST-referral-manual-verification.md` exists and is complete.

## Comprehensive File-Based Test
- **Test File:** `extension/test/referral-phase-04-e2e-verification.test.mjs`
- **Command:** `node --test --import ./extension/test/setup.mjs extension/test/referral-phase-04-e2e-verification.test.mjs`
- **Coverage:**
  1. End-to-end Discharge `"chuyen_tuyen"` DOM autofill (`"Chuyển tuyến/Chuyển cơ sở KBCB theo yêu cầu chuyên môn"`, referral advice, follow-up room, `Viện chuyển đến` untouched) + selectable Patient Address copy in both Widget and Popup.
  2. Real-fixture E2E (`582732` `Flows/Chuyen-tuyen/` + `Flows/Gan-ky-Chuyen-tuyen-2/`): `captureBearerFromHeaders` → 1-click `.fab-referral-btn` & `#referral-sign-btn` → parity verification for `POST /nb-chuyen-vien` (`tinhTrangChuyenVien: "Ổn định"`) & `POST /trinh-ky` (`nguoiKyId: 4584`), `47055` / `25733/2026/GCT`, and post-check `lichSuKyId: 3236151`.
  3. Idempotency & edge-case hardening: existing unsigned `GCT` skips `POST /nb-chuyen-vien`, existing signed `P054` skips all writes and `phieu-chuyen-vien`, missing `thoiGianRaVien` uses UTC+7 `nowMs`, missing `vienChuyenDenId` / missing `chanDoan` / missing `KCV 2202` abort before mutations, concurrent lock deduplication, expired JWT eviction, and SPA navigation abort.
  4. Manifest V3, `web_accessible_resources`, and `popup.html` CSP audit.
