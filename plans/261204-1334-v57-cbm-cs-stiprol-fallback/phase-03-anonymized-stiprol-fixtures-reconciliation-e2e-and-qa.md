# Phase 03: Anonymized Stiprol Fixtures, Legacy Reconciliation, E2E Audit & QA Checklist

**Status:** ✅ Completed  
**Dependencies:** Phases 01 & 02 (`constants.js`, `preop-domain.js`, `ui-helpers.js`, `preop-service.js`, `popup.js`, `content-main.js`)  
**Single Verification Test:** `extension/test/v57-phase-03-stiprol-e2e-and-audit.test.mjs` (plus full `npm --prefix extension test` reconciliation)

---

## 1. Objective

Create anonymized JSON replay fixtures scrubbed from `stiprol-flow/`, reconcile existing `v56` test mocks whose `PUT /api/his/v1/kho-ton-kho/tong-hop` handlers did not distinguish order-set queries (`boChiDinhId: 21605`) from Stiprol fallback searches (`timKiem: "stip"`), verify end-to-end 4-step cross-surface replay + static security/PII audits, and publish the live manual verification checklist.

---

## 2. Scope

**In Scope:**
- `extension/test/fixtures/stiprol-594809/*.json` (anonymized JSON fixtures scrubbed from `stiprol-flow/`)
- `extension/test/v56-phase-02-preop-background-service.test.mjs` (reconcile `PUT kho-ton-kho` mock router and `partial` warning expectations)
- `extension/test/v56-phase-04-e2e-and-static-audit.test.mjs` (reconcile `createFixtureReplayFetch` `PUT kho-ton-kho` router and partial-mode expectations without altering `preop-597314/` file list or weakening security assertions)
- `extension/test/v57-phase-03-stiprol-e2e-and-audit.test.mjs`
- `docs/CHECKLIST-v57-cbm-cs-stiprol-fallback.md`

**Out of Scope:**
- Modifying `extension/test/fixtures/preop-597314/*` (must stay intact because `v56-phase-04` enforces exact `EXPECTED_FIXTURE_FILES` equality)
- Adding runtime features beyond Option 1 Stiprol substitution

---

## 3. Dependencies

- Phases 01 and 02 implemented.

---

## 4. Requirements

### Functional
1. **Anonymized Stiprol Fixture Suite (`extension/test/fixtures/stiprol-594809/`):**
   Extract and scrub 6 JSON fixtures from `stiprol-flow/` preserving exact HIS schemas and service IDs (`nbDotDieuTriId: 594809`, `toDieuTriId: 1286926`, `khoId: 402`, `46161` `Agatop - 133ml`, `46074` `Seduxen - 5mg`, `46119` `Stiprol - 6.75g/9g`, `duongDungId: 29`):
   - `kho-ton-kho-21605.json` (from `20261204_130142_PUT_api_his_v1_kho-ton-kho_tong-hop.txt`: `Agatop: 0`, `Seduxen: 4173`)
   - `kho-ton-kho-stiprol.json` (from `20261204_130150_PUT_api_his_v1_kho-ton-kho_tong-hop.txt`: `Stiprol: 2163`, `dsDuongDungId: [29]`)
   - `dm-dv-kho-46119.json` (from `20261204_130152_GET_api_his_v1_dm-dv-kho_46119.txt`)
   - `nb-dv-thuoc-tinh-tien-batch.json` (from `20261204_130159_POST_api_his_v1_nb-dv-thuoc_tinh-tien.txt`)
   - `nb-dv-thuoc-tuong-tac-batch.json` (from `20261204_130205_POST_api_his_v1_nb-dv-thuoc_tuong-tac-thuoc.txt`)
   - `nb-dv-thuoc-create-batch.json` (from `20261204_130206_POST_api_his_v1_nb-dv-thuoc.txt`)
   Replace **all** real clinician/patient names, usernames, emails, BHXH/CCCD/license numbers, birthdates, addresses, signature image paths, `"trace"` strings, and JWT tokens (`eyJ...`) with synthetic test placeholders (`Bệnh nhân Kiểm thử`, `Bác sĩ Kiểm thử`, `BS_KIEM_THU`, `bskiemthu@example.org`, `0000000000`, `Địa chỉ Kiểm thử`), and strip `"trace"` keys from all fixtures.

2. **Legacy `v56` Mock Reconciliation (`v56-phase-02` & `v56-phase-04`):**
   - Update `PUT /api/his/v1/kho-ton-kho/tong-hop` in `createMockHisEnvironment()` (`v56-phase-02-preop-background-service.test.mjs`) and `createFixtureReplayFetch()` (`v56-phase-04-e2e-and-static-audit.test.mjs`) to differentiate `body?.boChiDinhId === 21605` (returns order set `[Agatop, Seduxen]`) from `body?.timKiem === "stip"` (returns either `[]`/OOS Stiprol when testing fallback-unavailable partial stock, or stocked Stiprol when testing substitution).
   - Keep every existing `v56` FSM, duplicate-enema, `OUT_OF_STOCK_ALL`, retry idempotency, cross-surface, and static security assertion intact with `0` skipped tests.

3. **End-to-End Replay & Static Hygiene Audit (`extension/test/v57-phase-03-stiprol-e2e-and-audit.test.mjs`):**
   - **Full E2E Replay (Popup + Floating Widget + Service Worker):**
     - Replay `Care -> Enema -> Medicine (Agatop: 0 -> Stiprol fallback) -> Meal` against `preop-597314` + `stiprol-594809` fixtures.
     - Assert single batched `[46074, 46119]` POST to `tinh-tien`, `tuong-tac-thuoc`, and `nb-dv-thuoc` (`duongDungId: 29`, `chiDinhDichVuKemTheo: true`, `loaiDonThuoc: 20`, `cachDung: "Thụt hậu môn - trực tràng ngày 1 lần, mỗi lần 1 tuýp"`).
     - Assert zero calls to `kiem-tra-tuoi-thuoc` and `kiem-tra-trung-nhom-thuoc`.
     - Assert `"Đồng ý"` PATCH + `P088` signing (`trinh-ky` `baoCaoId: 369`, zero `P058`).
     - Assert yellow `status-warning` UI state in both Popup (`#preop-status`) and Floating Widget (`.preop-status-slot`), live `PREOP_PIPELINE_UPDATED` sync across surfaces, and `0` HIS page reloads.
   - **Static Security, Purity & `stiprol-flow` PII Audit:**
     - Assert all 6 fixtures in `stiprol-594809/` exist, parse cleanly with `code === 0`, and contain no `"trace"` or `"eyJhbGciOi"`.
     - Assert zero `stiprol-flow` PII needles (real patient/doctor names, `VD01263`, `drnambh@vduh.org`, `VD2611020404`, `2612011388`, `2685809`, `GD4010124055163`, `0009165/BYT-CCHN`, `0111121082`, `033085005472`, `Thôn Hiệp Thuận 3`, `VD-HIS-APP`, `screenshot2026`) exist anywhere in `extension/src/`, `extension/test/fixtures/stiprol-594809/`, or `v57-*.test.mjs`.
     - Assert zero `setAccessLevel` in `extension/src/`, zero `.toISOString` in `preop-domain.js` / `preop-service.js`, zero `chrome.`/`window`/`document` in `preop-domain.js` / `ui-helpers.js`.

4. **Manual QA Checklist (`docs/CHECKLIST-v57-cbm-cs-stiprol-fallback.md`):**
   - Document step-by-step live verification on `http://10.212.1.100:2320` and `https://his.vdug.org` covering:
     1. When `Agatop` is out of stock (`0`): clicking `Thuốc cbm cs` creates `Seduxen - 5mg` (`KLHT`) + `Stiprol - 6.75g/9g` (`KLO2`, `Thụt hậu môn - trực tràng ngày 1 lần, mỗi lần 1 tuýp`), updates `Ý kiến trưởng khoa: "Đồng ý"`, signs `P088`, and shows yellow status in Popup & Floating Widget without reloading the page.
     2. When `Agatop` is back in stock (`>= 1`): clicking `Thuốc cbm cs` does **not** add `Stiprol` (prevents therapeutic duplication).
     3. Retrying after simulated network interruption never duplicates `Stiprol`.

### Non-Functional
- Full `npm --prefix extension test` passes with `0` failures and `0` skipped tests.
- `extension/manifest.json` remains unchanged.

---

## 5. How to Implement

1. Extract and scrub the 6 `stiprol-flow` JSON responses into `extension/test/fixtures/stiprol-594809/*.json` (stripping `"trace"`, JWTs, and replacing all PII strings).
2. Reconcile `PUT /api/his/v1/kho-ton-kho/tong-hop` routing in `extension/test/v56-phase-02-preop-background-service.test.mjs` and `extension/test/v56-phase-04-e2e-and-static-audit.test.mjs` so existing partial-only assertions remain deterministic and accurate under v5.7 fallback behavior.
3. Create `extension/test/v57-phase-03-stiprol-e2e-and-audit.test.mjs` implementing full E2E replay, cross-surface sync, and static security/PII audits.
4. Create `docs/CHECKLIST-v57-cbm-cs-stiprol-fallback.md`.
5. Verify `v57-phase-03-stiprol-e2e-and-audit.test.mjs` and then run full `npm --prefix extension test` (reconciling any unexpected test assumption without weakening security/regression checks).

---

## 6. Files to Create / Modify

- **Create:** `extension/test/fixtures/stiprol-594809/*.json` (6 anonymized JSON fixture files)
- **Create:** `extension/test/v57-phase-03-stiprol-e2e-and-audit.test.mjs` — single comprehensive verification test for Phase 03.
- **Create:** `docs/CHECKLIST-v57-cbm-cs-stiprol-fallback.md` — manual live QA verification checklist.
- **Modify:** `extension/test/v56-phase-02-preop-background-service.test.mjs` — distinguish `boChiDinhId` vs `timKiem` in `PUT kho-ton-kho` mock router and update dual-OOS warning assertion cleanly.
- **Modify:** `extension/test/v56-phase-04-e2e-and-static-audit.test.mjs` — distinguish `boChiDinhId` vs `timKiem` in `createFixtureReplayFetch` and align partial-stock replay expectation cleanly.

---

## 7. Constraints

- Never store real patient names, clinician names, emails, CCCD/BHXH numbers, addresses, `"trace"` identifiers, or raw JWTs inside `extension/`.
- Never alter `extension/test/fixtures/preop-597314/*` filenames or skip/weaken existing security/FSM tests.
- Never modify `extension/manifest.json`.

---

## 8. Acceptance Criteria

- [x] All 6 scrubbed JSON fixtures exist under `extension/test/fixtures/stiprol-594809/` with zero PII, JWT, or `"trace"` leakage.
- [x] `v57-phase-03-stiprol-e2e-and-audit.test.mjs` passes 100% across full E2E replay, cross-surface yellow warning verification, zero-unrequested-check audit, and static security/PII audits.
- [x] Full `npm --prefix extension test` passes 100% (`0` failures, `0` skipped tests).
- [x] `docs/CHECKLIST-v57-cbm-cs-stiprol-fallback.md` covers both LAN (`10.212.1.100:2320`) and `https://his.vdug.org`.

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v57-phase-03-stiprol-e2e-and-audit.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v57-phase-03-stiprol-e2e-and-audit.test.mjs` (followed by `npm --prefix extension test`)

Test cases covered:
1. Full 4-step E2E replay (`Care -> Enema -> Medicine [Agatop: 0 -> Stiprol 46119 fallback] -> Meal`) via `createMessageHandler()` + `initPopupApp()` + `initContentApp()` + `createFloatingWidget()` against `stiprol-594809` fixtures, asserting `[46074, 46119]` batch order, `duongDungId: 29`, `chiDinhDichVuKemTheo: true`, `loaiDonThuoc: 20`, zero `kiem-tra-tuoi-thuoc`/`kiem-tra-trung-nhom-thuoc` calls, `"Đồng ý"`, `P088` signed (zero `P058`), yellow `status-warning` on both Popup and Widget, live `PREOP_PIPELINE_UPDATED` sync, and zero HIS reloads.
2. No-duplication E2E guard when `Agatop` is stocked (`Agatop: 10`) or when `Stiprol` was already ordered on the sheet before retry.
3. Static security, purity, `[hidden]` CSS, manifest, raw-JWT, and `stiprol-flow` PII hygiene audit across `extension/` and `docs/CHECKLIST-v57-cbm-cs-stiprol-fallback.md`.
