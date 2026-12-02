# Phase 04: Captured-Fixture E2E Replay, Legacy Regression Alignment, Security Audit & Live QA Checklist

**Target Plan:** `261202-2323-four-form-referral-signing-and-ui-ux`  
**Phase File:** `phase-04-e2e-replay-regression-alignment-and-qa.md`  
**Status:** ✅ Completed  

---

## Objective

Create self-contained anonymized HTTP fixtures modeled directly on `Ki-4-to/`, align intentionally superseded assertions in legacy tests (`v1`–`v5.0`) with v5.1 contracts without weakening security or regression invariants, publish the live-HIS manual QA checklist (`docs/CHECKLIST-v51-four-form-and-ui-verification.md`), and verify the entire v5.1 flow + static security/dead-code audit in a single comprehensive E2E test file.

---

## Scope

- Create anonymized offline fixtures under `extension/test/fixtures/ki-4-to-587722/` derived from `Ki-4-to/`.
- Reconcile deliberately superseded assertions in existing test files (`phase-03-content-ui.test.mjs`, `phase-04-e2e-integration.test.mjs`, `discharge-phase-03-ui-ux-and-settings.test.mjs`, `discharge-phase-04-e2e-verification.test.mjs`, `cover-sheet-phase-03-ui-and-popup.test.mjs`, `cover-sheet-phase-04-e2e-verification.test.mjs`, `referral-phase-01-domain.test.mjs`, `referral-phase-02-background-service.test.mjs`, `referral-phase-03-ui-and-popup.test.mjs`, `referral-phase-04-e2e-verification.test.mjs`, `speed-dial-phase-01-widget.test.mjs`, `speed-dial-phase-02-e2e-verification.test.mjs`, `v5-phase-02-discharge-time-and-muc-b-signing.test.mjs`, `v5-phase-05-two-tab-ui-and-popup.test.mjs`, `v5-phase-06-e2e-verification.test.mjs`) to match v5.1 UI cleanup, `"Đã copy!"` feedback, 4-form signing, and removal of `POST /nb-chuyen-vien` creation.
- Create `docs/CHECKLIST-v51-four-form-and-ui-verification.md`.
- Create `extension/test/v51-phase-04-e2e-verification.test.mjs`.
- **Out of scope:** New product features beyond v5.1 brief.

---

## Requirements

### Functional
1. **Self-Contained `Ki-4-to` Replay Fixtures (`extension/test/fixtures/ki-4-to-587722/`):**
   - Store sanitized JSON fixtures (zero real/live secrets or external `../Ki-4-to/` path dependencies):
     - `phieu-in-001-pre-sign.json` and `phieu-in-001-post-sign.json` (`maManHinh=001&maViTri=00101` containing `P036`, `P060`, `P1324`, `P054` plus decoy `P065`, `P597`, `P607`). **Fixture pitfall:** in `Ki-4-to/20261202_225011_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_587722.txt`, `P036` was captured *after* its `22:50:11` `POST /trinh-ky` (`trangThai: 10`, `lichSuKyId: 3391468`), so `phieu-in-001-pre-sign.json` MUST reset `P036` (alongside `P060`, `P1324`, `P054`) to unsigned (`trangThai: 0`, `lichSuKyId: null`, `dsChuKy: []`) so the E2E happy path genuinely signs all 4 forms (`4586` / `VD01263` for Group 1; `VD01244` → `4585` or `VD01207` → `4584` for `P054`).
     - `phieu-ra-vien-587722.json` (`data.id`, `EMR_BA070`, `baoCaoId: 128`)
     - `giay-chung-nhan-pt-tt-20119758.json` (`data: [{ id, ... }]` Array shape, `giay_chung_nhan_phau_thuat`, `baoCaoId: 130`)
     - `phieu-hen-kham-587722.json` (`data.id`, `EMR_BA125`, `baoCaoId: 53`)
     - `phieu-chuyen-vien-47780.json` (`data.id`, `EMR_BA072`, `baoCaoId: 7`)
     - `nb-chuyen-vien-587722.json`, `quyen-ky-3.json`, `quyen-ky-2202.json`
   - Ensure tests operate deterministically offline with synthetic future-exp JWTs (`nhanVienId: 4586`).

2. **Legacy Test Alignment (No Weakened Invariants):**
   - Inspect and update ONLY assertions intentionally superseded by v5.1:
     - Removed `#fetch-btn` (`"Lấy thông tin PT"`), `#open-his-btn` (`"Mở trang HIS"`), `#result-section`, and Widget surgery preview box.
     - Renamed `.fab-btn` (`"PT mới nhất"` → `"Ra viện / Chuyển tuyến"`) and `.fab-referral-btn` / `#referral-sign-btn` (`"Tạo & Ký Giấy chuyển tuyến"` → `"Gán kí 4 tờ chuyển tuyến"`), plus unified `"Đã copy"` → `"Đã copy!"` in `referral-phase-03-ui-and-popup.test.mjs` and `referral-phase-04-e2e-verification.test.mjs`.
     - Upgraded `getReferralStatus` / `signReferralFourForms` (`maManHinh=001&maViTri=00101`, zero `POST /nb-chuyen-vien` auto-creation — including `v5-phase-02-discharge-time-and-muc-b-signing.test.mjs` test #5 which previously invoked `CREATE_AND_SIGN_REFERRAL` and asserted `POST /api/his/v1/nb-chuyen-vien`).
   - Keep 100% intact: Discharge 14-field autofill (`11:00:00`), Cover Sheet `P478` + Mục B `P116` signing, Consultation autofill + `P205` signing, Dual-origin isolation, XSS `.textContent` checks, manifest security assertions, and 2-step `Escape` isolation.

3. **Live-HIS Manual QA Checklist (`docs/CHECKLIST-v51-four-form-and-ui-verification.md`):**
   - Concise Chrome `Load unpacked` QA checklist covering both `http://10.212.1.100:2320` and `https://his.vdug.org`:
     - Verify streamlined Tab 1 layout (no `"Lấy thông tin PT"`, no `"Mở trang HIS"`, no PT preview box; `"Điền thông tin ra viện"` ready on open; `"Đã copy!"` on Popup address copy).
     - Verify Speed Dial labels (`"Ra viện / Chuyển tuyến"`, `"Gán kí 4 tờ chuyển tuyến"`).
     - Verify 4 sub-badges (`P036`, `P060`, `P1324`, `P054`) accuracy before and after signing, multi-surgery `P060`, missing `P054` error after signing first 3 forms, and 4/4 lock state (`"Đã gán ký"`).

4. **End-to-End Replay & Static Audit Suite (`extension/test/v51-phase-04-e2e-verification.test.mjs`):**
   - Build a stateful dual-origin HIS simulator (`http://10.212.1.100:2301` & `https://his.vdug.org`) driving real Popup + Floating Widget + Content Controller + Background Service Worker + Pure Domain modules end-to-end.

### Non-Functional
- **Strict 1-Test Verification Discipline:** After completing Phase 04 implementation, execute **only** `extension/test/v51-phase-04-e2e-verification.test.mjs` and stop for user review (do NOT run multiple test files or batch suites).
- **Zero Untracked External Dependencies:** Never reference `../Ki-4-to/` or `../Flows/` from test files.
- **Security & Dead-Code Verification:** Programmatically audit `manifest.json` WAR globs, zero `.innerHTML`, zero `<all_urls>`/`tabs`, pure `src/shared/*`, zero `#fetch-btn`/`#open-his-btn`/`#result-section` in `popup.html`, and zero `POST` `/nb-chuyen-vien` creation logic (`createReferralSlip` / `buildCreateReferralUrl`) inside executable `extension/src/background/` code (while keeping pure `referral-domain.js` helpers intact for `referral-phase-01-domain.test.mjs`).

---

## How to Implement

### Step 1: Create `extension/test/fixtures/ki-4-to-587722/*`
- Sanitize and save representative JSON snapshots from `Ki-4-to/` under `extension/test/fixtures/ki-4-to-587722/`.

### Step 2: Reconcile Superseded Legacy Tests
- Update superseded assertions across affected legacy test files cleanly while retaining all core behavioral, security, and idempotency checks.

### Step 3: Create `docs/CHECKLIST-v51-four-form-and-ui-verification.md`
- Author concise manual browser verification checklist for LAN + `https://his.vdug.org`.

### Step 4: Create `extension/test/v51-phase-04-e2e-verification.test.mjs`
- Implement comprehensive E2E replay + static security/dead-code/WAR audit test file, and verify by running ONLY this single file.

---

## Files to Create / Modify

- **Create (Fixtures):** `extension/test/fixtures/ki-4-to-587722/*.json` — Self-contained anonymized `Ki-4-to` HTTP replay fixtures.
- **Modify (Legacy Test Alignment):** Superseded assertions in `extension/test/phase-03-content-ui.test.mjs`, `phase-04-e2e-integration.test.mjs`, `discharge-phase-03-ui-ux-and-settings.test.mjs`, `discharge-phase-04-e2e-verification.test.mjs`, `cover-sheet-phase-03-ui-and-popup.test.mjs`, `cover-sheet-phase-04-e2e-verification.test.mjs`, `referral-phase-01-domain.test.mjs`, `referral-phase-02-background-service.test.mjs`, `referral-phase-03-ui-and-popup.test.mjs`, `referral-phase-04-e2e-verification.test.mjs`, `speed-dial-phase-01-widget.test.mjs`, `speed-dial-phase-02-e2e-verification.test.mjs`, `v5-phase-02-discharge-time-and-muc-b-signing.test.mjs`, `v5-phase-05-two-tab-ui-and-popup.test.mjs`, `v5-phase-06-e2e-verification.test.mjs` (only where v5.1 contracts intentionally changed).
- **Create:** `docs/CHECKLIST-v51-four-form-and-ui-verification.md` — Manual live-HIS verification runbook.
- **Create (Test Only):** `extension/test/v51-phase-04-e2e-verification.test.mjs` — Single comprehensive file-based E2E + audit test for Phase 04.

---

## Dependencies

- Phases 01–03 completed cleanly.

---

## Constraints

- **Single-Test Rule:** Do **not** create more than one test file in Phase 04, and after completing Phase 04, run **only** `extension/test/v51-phase-04-e2e-verification.test.mjs` and stop for user review.
- Never relax XSS, `<all_urls>`, `tabs` permission, sender-origin validation, or idempotency assertions in any legacy test.
- Zero filesystem reads pointing outside `extension/test/fixtures/`.

---

## Acceptance Criteria

1. Stateful `Ki-4-to` E2E replay passes across both `http://10.212.1.100:2320` and `https://his.vdug.org` with exact split signers (`jwt.nhanVienId` for `P036`/`P060`/`P1324`, `hospitalDirectorCode` for `P054`), 4/4 badge updates, lock at 4/4, and zero duplicate writes on repeat click.
2. Failure & recovery E2E journeys pass: missing `P054` signs 3 forms then stops + surfaces error and recovers cleanly to 4/4 once `P054` exists; missing `KCV (2202)` signs Group 1 then halts at `P054`; mid-chain `P060` error halts immediately before `P1324`/`P054`.
3. Streamlined Tab 1 UX E2E passes: Speed Dial `"Ra viện / Chuyển tuyến"` opens Tab 1 with 0 network traffic, `"Điền thông tin ra viện"` silently fetches `P114` and fills 14 fields, and Popup address copy triggers `"Đã copy!"`.
4. Static audit passes: zero `#fetch-btn`/`#open-his-btn`/`#result-section`, zero `POST` `/nb-chuyen-vien` creation logic (`createReferralSlip` / `buildCreateReferralUrl`) in `extension/src/background/`, zero `.innerHTML`/`<all_urls>`, full `manifest.json` WAR coverage, and clean ES module imports.
5. `docs/CHECKLIST-v51-four-form-and-ui-verification.md` is complete and accurate.

---

## Comprehensive File-Based Test

- **Test File:** `extension/test/v51-phase-04-e2e-verification.test.mjs`
- **Execution Command (run ONLY this test after completing Phase 04, then stop for user review):**  
  `node --test --import ./extension/test/setup.mjs ./extension/test/v51-phase-04-e2e-verification.test.mjs`
- **Required Test Cases Covered Inside This Single File:**
  1. **Full `Ki-4-to` 4-Form Stateful E2E Replay (`10.212.1.100` & `https://his.vdug.org`):** Verifies initial status check → 4 badges → 1-click `"Gán kí 4 tờ chuyển tuyến"` (Popup & Speed Dial) → `P036`, `P060` (multi-surgery), `P1324` signed with `jwt.nhanVienId` (`dsQuyenKyId=3`) and `P054` signed with `hospitalDirectorCode` (`dsQuyenKyId=2202`) → 4/4 green badges & `"Đã gán ký"` lock → repeat click executes 0 writes.
  2. **E2E Failure & Recovery Journeys:** (a) uncreated `P054` signs Group 1 (`P036`, `P060`, `P1324`), halts + renders error below button, then recovers to 4/4 once `P054` exists without re-signing Group 1; (b) `hospitalDirectorCode` lacking `KCV (2202)` signs Group 1 then stops at `P054` (Option A); (c) mid-chain `P060` error halts immediately before `P1324`/`P054` and reports error cleanly.
  3. **Streamlined Tab 1 UX E2E:** Opens `"Ra viện / Chuyển tuyến"` with 0 background messages → triggers `"Điền thông tin ra viện"` (silent `P114` fetch + 14-field autofill without preview box) → copies address in Popup with `"Đã copy!"` feedback.
  4. **Static MV3 Manifest, WAR Coverage, Dead-Code & XSS Security Audit:** Verifies zero `#fetch-btn`/`#open-his-btn`/`#result-section` in `popup.html`, zero `POST` `/nb-chuyen-vien` creation logic (`createReferralSlip` / `buildCreateReferralUrl`) in `extension/src/background/`, zero `.innerHTML`/`eval`/`<all_urls>`, pure `src/shared/*`, valid `manifest.json` WAR globs, and clean ES module imports across every source file.
