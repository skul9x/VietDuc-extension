# Phase 04: Anonymized `ganki-donthuoc` Fixtures, Legacy Alignment, E2E Verification & QA Checklist

**Target Plan:** `261203-1546-v53-muc-a-tab-and-four-form-discharge`  
**Phase File:** `phase-04-fixtures-legacy-alignment-and-e2e.md`  
**Status:** ✅ Completed  

---

## Objective

Create anonymized replay fixtures from the `ganki-donthuoc/` (`566701`) HIS network capture, reconcile superseded UI/badge/button assertions across existing `extension/test/*.test.mjs` suites with zero test-coverage weakening, deliver an end-to-end dual-origin (`http://10.212.1.100:2320` and `https://his.vdug.org`) verification suite, and publish a live Chrome `Load unpacked` manual QA checklist for `v5.3`.

---

## Scope

- Create anonymized fixtures under `extension/test/fixtures/don-thuoc-566701/` from `ganki-donthuoc/` (`566701`).
- Reconcile superseded UI assertions across affected legacy test files without loosening any security, auth, MV3, or workflow guarantees.
- Write `extension/test/v53-phase-04-e2e-verification.test.mjs` verifying full E2E flows across Service Worker + Content App + Floating Widget + Toolbar Popup + Static Security/Manifest Audit.
- Publish `docs/CHECKLIST-v53-muc-a-tab-and-discharge-signing.md`.

---

## Requirements

### Functional

1. **Anonymized Capture Fixtures (`extension/test/fixtures/don-thuoc-566701/`):**
   - Extract and anonymize patient PII (preserving clinical schema, report codes, `baoCaoId`, `dsSoPhieu`, `soPhieu`, `baoCaoDaInId`, `trangThai`, `dsTenChanKy1`) from `ganki-donthuoc/` (`566701`):
     - `phieu-in-566701-001.json` (contains `P036`, `P060`, `P025` unsigned, `P123` signed, **and omits `P1324`** matching the real capture).
     - `don-thuoc-29960860.json` (array response from `GET /api/his/v1/nb-dv-thuoc/don-thuoc`).
     - `trinh-ky-p025-response.json` (`POST /api/his/v1/nv-lich-su-ky/trinh-ky` `trangThai: 10` response).

2. **Reconcile Superseded Assertions in Legacy Tests:**
   Update **only** superseded assertions where `v5.3` intentionally changed UI placement, mode defaults, or button visibility:
   - **`extension/test/cover-sheet-phase-03-ui-and-popup.test.mjs` & `extension/test/cover-sheet-phase-04-e2e-verification.test.mjs`:**
     - Update expectations asserting `.cover-sheet-open-btn` / `#cover-sheet-open-btn` inside Tab 1 Cover Sheet to assert `.muc-a-open-btn` / `#muc-a-open-btn` inside Tab 2 `#muc-a-section` / `.muc-a-section`.
   - **`extension/test/v52-phase-03-ui-lazy-and-muc-a.test.mjs` & `extension/test/v52-phase-04-e2e-perf-and-muc-a.test.mjs`:**
     - Align `computeCoverSheetDisplay` assertions (no `"Thiếu Mục A [HC]"` or `mucABadge` in Tab 1 Cover Sheet; assert `computeMucADisplay` instead), update DOM ID/class assertions from `cover-sheet-muca-badge` / `cover-sheet-open-btn` to `muc-a-badge` / `muc-a-subbadge` / `muc-a-open-btn` inside Tab 2 (`panel-consultation`), and adjust Popup Tab 2 lazy assertion when Tab 1 did not pre-fetch `Mục A`.
   - **`extension/test/v51-phase-03-ui-ux-and-four-form-ui.test.mjs`, `extension/test/v51-phase-04-e2e-verification.test.mjs`, `extension/test/referral-phase-03-ui-and-popup.test.mjs`, `extension/test/referral-phase-04-e2e-verification.test.mjs`, `extension/test/speed-dial-phase-01-widget.test.mjs`, `extension/test/speed-dial-phase-02-e2e-verification.test.mjs`, `extension/test/v5-phase-06-e2e-verification.test.mjs`:**
     - Update tests that click `.referral-action-btn`, `#referral-sign-btn`, or `.fab-referral-btn` (which now require `activeDischargeMode === DISCHARGE_MODES.CHUYEN_TUYEN` to be visible/active) so they explicitly toggle `Chuyển tuyến` mode (or pass `initialDischargeMode: DISCHARGE_MODES.CHUYEN_TUYEN` / settings) where testing the referral flow, and verify `RA_VIEN` hides referral buttons in favor of `"Gán kí 4 tờ ra viện"`.
     - In `extension/test/v51-phase-03-ui-ux-and-four-form-ui.test.mjs`, also update the Tab 2 header `refreshBtn.click()` assertion to expect both `GET_COVER_SHEET_STATUS` (`Mục A [HC]`) and `GET_CONSULTATION_STATUS` (`P205`).

3. **Dual-Origin E2E & Static Security Audit Test (`extension/test/v53-phase-04-e2e-verification.test.mjs`):**
   - **Scenario 1 — `ganki-donthuoc` (`566701`) End-to-End Discharge Signing Replay (LAN Origin `10.212.1.100`):**
     - Mount `initContentApp` (zero mount RPCs) with default `RA_VIEN` settings → verify `"Gán kí 4 tờ chuyển tuyến"` and `P054` are hidden while `"Gán kí 4 tờ ra viện"` and `P025` are visible on both card and Speed Dial.
     - Click `"Gán kí 4 tờ ra viện"` via Speed Dial (`.fab-discharge-btn`) → replays `phieu-in-566701-001.json` → `dsQuyenKyId=3` → renders/signs `P036`, `P060`, skips missing `P1324`, renders/signs `P025` (`don-thuoc-29960860.json`) → verifies `"Bỏ qua tờ chưa phát sinh: P1324"` status, unlocked button (`allFourSigned === false` because `P1324` missing), `0` `2202` calls, `0` `/nb-chuyen-vien` calls.
     - Toggle to `Chuyển tuyến` (`0` RPCs) → verifies `"Gán kí 4 tờ chuyển tuyến"` & `P054` appear cleanly while cached `P054` pre-print/metadata survives an earlier `SIGN_DISCHARGE_FOUR_FORMS` run.
     - Verify Shadow DOM `WIDGET_STYLES` includes `[hidden] { display: none; }` for `.referral-p054-badge[hidden]` and `.referral-p025-badge[hidden]` as well as mode buttons.
   - **Scenario 2 — External Origin (`https://his.vdug.org`) Popup E2E: Missing `P025` Recovery → 4/4 Lock + Mục A [HC] Tab 2 Flow:**
     - Open Popup in `RA_VIEN` mode where patient has `P036 + P060 + P1324` signed, `P025` missing, and `P123` (`Mục A [HC]`) unsigned → verifies Tab 1 header badge `"Thiếu P025"` (`badge-warn`), `#discharge-sign-btn` enabled, Tab 1 Cover Sheet badge `"Đã gán ký"` (`badge-ok`).
     - Switch to Tab 2 (`Làm Hội chẩn`) → verifies `0` duplicate `GET_COVER_SHEET_STATUS` calls, `Mục A [HC]` card renders above `P205` with `"Thiếu Mục A [HC]"` (`badge-warn`), click `"Mở Mục A [HC]"` → opens `EMR_BA012` URL on `https://his.vdug.org`.
     - Simulate clinician prescribing `P025` (with 2 prescriptions) on HIS, return to Tab 1 and click `"Gán kí 4 tờ ra viện"` → signs both prescriptions sequentially → verifies `4/4` `"Đủ 4/4"` & locked `"Đã gán ký"` button.
   - **Scenario 3 — Static Audit:** Verify `manifest.json` unchanged (`["activeTab", "storage", "webRequest", "clipboardWrite"]`), `0` `innerHTML` / `eval` / `Function` / `querySelectorAll("*")` introduced in touched files, and `src/shared/*` purity.

4. **Manual Browser Verification Checklist (`docs/CHECKLIST-v53-muc-a-tab-and-discharge-signing.md`):**
   - Document step-by-step live Chrome `Load unpacked` checks across `http://10.212.1.100:2320` and `https://his.vdug.org` for:
     - Tab 1 Cover Sheet cleanup (no `Mục A [HC]`) vs Tab 2 `Mục A [HC]` placement above `P205`, Popup cache reuse, and Floating Widget `"Kiểm tra"` / `"Mở Mục A [HC]"`.
     - Toggle `Ra viện ↔ Chuyển tuyến` button visibility, Speed Dial button switch, `Thiếu P025` warning, `"Gán kí 4 tờ ra viện"` signing (`P036, P060, P1324, P025`) including multi-Rx and missing-form skip messaging + 4/4 lock.

---

## How to Implement

### Step 1: Build Anonymized Fixtures
- Save sanitized JSON fixtures into `extension/test/fixtures/don-thuoc-566701/`.

### Step 2: Reconcile Legacy Tests
- Update the 11 listed legacy test files cleanly to align with `v5.3` layout and mode rules.

### Step 3: Author `extension/test/v53-phase-04-e2e-verification.test.mjs` & QA Checklist
- Create the comprehensive E2E + static audit test and `docs/CHECKLIST-v53-muc-a-tab-and-discharge-signing.md`.

### Step 4: Verify Phase 04 Test & Full Suite
- Run `node --test --import ./extension/test/setup.mjs extension/test/v53-phase-04-e2e-verification.test.mjs` and then verify the full `npm --prefix extension test` suite passes 100%.

---

## Files to Create / Modify

- **Create:** `extension/test/fixtures/don-thuoc-566701/phieu-in-566701-001.json`
- **Create:** `extension/test/fixtures/don-thuoc-566701/don-thuoc-29960860.json`
- **Create:** `extension/test/fixtures/don-thuoc-566701/trinh-ky-p025-response.json`
- **Modify:** `extension/test/cover-sheet-phase-03-ui-and-popup.test.mjs`, `extension/test/cover-sheet-phase-04-e2e-verification.test.mjs`, `extension/test/v52-phase-03-ui-lazy-and-muc-a.test.mjs`, `extension/test/v52-phase-04-e2e-perf-and-muc-a.test.mjs`, `extension/test/v51-phase-03-ui-ux-and-four-form-ui.test.mjs`, `extension/test/v51-phase-04-e2e-verification.test.mjs`, `extension/test/referral-phase-03-ui-and-popup.test.mjs`, `extension/test/referral-phase-04-e2e-verification.test.mjs`, `extension/test/speed-dial-phase-01-widget.test.mjs`, `extension/test/speed-dial-phase-02-e2e-verification.test.mjs`, `extension/test/v5-phase-06-e2e-verification.test.mjs`.
- **Create:** `docs/CHECKLIST-v53-muc-a-tab-and-discharge-signing.md`
- **Create (Test Only):** `extension/test/v53-phase-04-e2e-verification.test.mjs`

---

## Dependencies

- Phases 01, 02, and 03 completed.

---

## Constraints

- Never store real patient names, citizen IDs, or real live JWT tokens in fixtures.
- Never relax existing security/auth/zero-mount-traffic assertions while updating legacy UI location tests.
- **Single-Test Rule (Phase Verification):** First verify `extension/test/v53-phase-04-e2e-verification.test.mjs`, then run `npm --prefix extension test` once legacy test reconciliation in this phase is complete.

---

## Acceptance Criteria

1. Anonymized `don-thuoc-566701` fixtures accurately mirror `ganki-donthuoc/` schema without PII/tokens.
2. `extension/test/v53-phase-04-e2e-verification.test.mjs` passes 100% across LAN & external origin E2E scenarios and static security audit.
3. All existing tests in `extension/test/*.test.mjs` pass 100% via `npm --prefix extension test` after reconciliation.
4. `docs/CHECKLIST-v53-muc-a-tab-and-discharge-signing.md` covers every `v5.3` live browser QA scenario.
