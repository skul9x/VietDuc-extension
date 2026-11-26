# Phase 04: End-to-End Discharge Verification & Edge-Case Hardening

> **Status:** Completed (2026-11-26) — Verified via `extension/test/discharge-phase-04-e2e-verification.test.mjs` (4/4 tests passing).

## Objective
Verify the complete end-to-end discharge autofill pipeline against real captured HIS data fixtures from `Flows/Thong-tin-ra-vien/`, harden real-world clinical and browser edge cases, and validate that the unpacked extension manifest and assets remain clean and ready for hospital deployment.

## Scope
- End-to-end integration test suite replaying real captured `Flows/Thong-tin-ra-vien/` responses (`phieu-in`, `<duLieuKy>` XML, `dm-nhan-vien`, and `tong-ket-ra-vien` field expectations) through the full pipeline (auth token capture → Service Worker → Popup/Floating Widget → Settings → Conflict Dialog → DOM Autofill Engine).
- Edge-case hardening across Content Script, Background Service Worker, and Popup:
  - Rapid SPA route transitions cancelling in-flight autofill/fetch requests cleanly.
  - Pre-filled HIS default values (such as auto-populated ICD strings or pre-selected discharge status) handled accurately by the on-fill conflict prompt.
  - Consecutive repeat fills (`Điền thông tin ra viện` clicked multiple times on the same modal without duplicate tags or duplicate bold wrapper corruption).
  - Expired/missing Bearer token recovery (`NO_TOKEN` / `UNAUTHORIZED`) in both surgery fetch and staff settings lookup.
- Manifest & packaging audit confirming `extension/manifest.json` permissions, `web_accessible_resources`, and zero unused/missing module paths.
- Out of scope: Automated `"Lưu"` submission (explicitly forbidden by workflow requirements), server-side `PUT` mutation, or third-party build bundlers.

## Requirements
### Functional
- **Real-Fixture E2E Parity:**
  - Replaying patient `582732` captures (`Flows/Thong-tin-ra-vien/`) through the full extension pipeline must populate all 13 target fields to match the verified target values (including bold HTML in `Quá trình bệnh lý` and `Hướng điều trị`, `"B015.LS27.1 - PHÒNG KHÁM CỘT SỐNG"`, `"Hẹn tái khám"`, and `"VD01207 - Vũ Văn Cường"` in both `"Tên trưởng khoa*"` and `"Thủ trưởng đơn vị*"`) without clicking `"Lưu"`.
  - Verify both `"Lưng"` (default) and `"Cổ"` templates end-to-end.
- **Edge-Case Hardening:**
  - **Idempotent Repeated Fills:** Running `"overwrite_all"` twice consecutively on `"Thông tin ra viện"` produces clean single-layer bold content (no nested duplicate `<b>` corruption) and exactly one `"B015.LS27.1 - PHÒNG KHÁM CỘT SỐNG"` tag (no duplicates).
  - **Pre-Filled Partial Modal State:** Running `"fill_empty_only"` when fields such as `"Chẩn đoán ra viện (mô tả chi tiết)"` or `"Tình trạng ra viện*"` are already populated preserves those fields while accurately filling remaining empty fields and expanding collapsed `"Thông tin khác"`.
  - **SPA Race Safety:** Navigating away from patient `582732` to another patient (or back to the inpatient list) closes any open conflict confirmation modal, aborts pending async dropdown steps, and resets widget state immediately.
  - **Unsigned XML / Missing Diagnosis Safety:** Using a P114 report without signed `<duLieuKy>` `chanDoan` blocks all 13 autofill writes cleanly with a clear error message while preserving copyable `tenDichVu` in the preview card.
  - **Expired / Invalidated Context Recovery:** Verify clean error recovery for `NO_TOKEN` / `UNAUTHORIZED` in both surgery fetch and staff settings lookup, and verify graceful user guidance when a Content Script encounters an invalidated extension context after extension reload.
  - **Manifest & Resource Audit:** Verify `manifest.json` stays valid MV3 with `"activeTab"`, `"storage"`, `"webRequest"`, `"clipboardWrite"`, strict `host_permissions`, and `web_accessible_resources` globs covering every ES module path dynamically imported by Content Scripts (flagging any nested subdirectory mismatch).
  - **Live HIS React-State & Bold-HTML Verification (Manual Browser Check):** Include a documented post-test manual verification checklist on the live HIS modal `"Thông tin ra viện"` to confirm React state retains bold HTML (`Quá trình bệnh lý`, `Hướng điều trị`), `Phòng hẹn khám`, and doctor selections (`VD01207`) through real user `"Lưu"` / outgoing `PUT /tong-ket-ra-vien/{id}` inspection without test-side mutation.

### Non-Functional
- Keep total test execution fast, deterministic, and completely offline using captured repository fixtures and Node built-in test runner (`node --test`).
- Ensure zero regressions across all existing Phase 01–04 tests (`phase-01-parsers`, `phase-02-background-service`, `phase-03-content-ui`, `phase-04-e2e-integration`).

## Constraints
- Never modify `Flows/Thong-tin-ra-vien/` or `all-flow/` fixture files; read them strictly read-only.
- Never add automatic `"Lưu"` submission or direct `PUT` requests to `/tong-ket-ra-vien/{id}`.
- All modules must load cleanly via Chrome `Load unpacked` pointing to `extension/`.

## Dependencies
- Phases 01, 02, and 03 of this plan completed.
- Existing Phase 01–04 implementation and tests (`extension/test/phase-*.test.mjs`).
- Real repository captures in `Flows/Thong-tin-ra-vien/`:
  - `20261126_172815_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_582732.txt`
  - `20261126_172815_GET_api_his_v1_dm-nhan-vien_tong-hop.txt`
  - `20261126_173315_PUT_api_his_v1_nb-dot-dieu-tri_tong-ket-ra-vien_582732.txt`

## Acceptance Criteria
- Full E2E test replaying `Flows/Thong-tin-ra-vien` fixtures verifies 100% parity across all 13 fields for patient `582732` (`"Lưng"` and `"Cổ"` flows), both from Floating Widget and Toolbar Popup triggers.
- Conflict prompt branching (`"fill_empty_only"`, `"overwrite_all"`, `"cancel"`), repeat-fill idempotency, unsigned-XML full block, closed-modal block, SPA patient-switch cancellation, and doctor mismatch warning all pass deterministically.
- `extension/manifest.json` passes structural validation for permissions, CSP, icons, popup, service worker, and `web_accessible_resources` coverage of all imported content/shared modules.
- Manual live-HIS verification checklist confirms React state preserves bold HTML and AntD selections upon real user save (`PUT /tong-ket-ra-vien/{id}`).
- Zero regressions in existing Phase 01–04 tests.

## Comprehensive File-Based Test
- **Test File:** `extension/test/discharge-phase-04-e2e-verification.test.mjs`
- **Coverage:** Executed via `node --test`, reading real `Flows/Thong-tin-ra-vien/` captures (stripped of cURL log headers) and a faithful AntD v4 `"Thông tin ra viện"` DOM simulator to verify:
  1. End-to-end happy path: `webRequest` Bearer capture → Popup/Widget `"Lấy thông tin PT"` (`582732`) → `"Điền thông tin ra viện"` (`"Lưng"` and `"Cổ"`) → all 13 DOM fields match expected values/bold HTML/doctor `VD01207` without triggering `"Lưu"`.
  2. Pre-populated modal conflict flow: Shadow DOM confirmation modal appears only on fill trigger, validating both `"Chỉ điền vào ô đang trống"` and `"Ghi đè tất cả"` (including repeated consecutive overwrites).
  3. Safety & error branches: missing `chanDoan` blocks all autofill writes; closed `"Thông tin ra viện"` modal (or only `"Kết thúc điều trị"` open) returns clear reminder without touching DOM; SPA navigation mid-fill cancels cleanly and dismisses conflict dialog.
  4. Manifest V3 structural & resource-accessibility integrity check across all `src/` modules.
