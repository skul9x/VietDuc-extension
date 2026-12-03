# Phase 04: Anonymized Fixtures, Legacy Reconciliation, E2E Audit & QA Checklist

**Status:** ✅ Completed  
**Dependencies:** Phases 01, 02, and 03  
**Single Verification Test:** `extension/test/v56-phase-04-e2e-and-static-audit.test.mjs` (plus full `npm --prefix extension test` reconciliation)

---

## 1. Objective

Create anonymized JSON replay fixtures scrubbed from the 7 raw capture directories (`cham-soc-cap-2-mo-co/`, `cham-soc-cap-2-mo-LUNG/`, `flow-thut-thao/`, `flow-cho-thuoc/`, `flow-ganki-to-dieutri-cho-cbmcs/`, `suat-an-1/`, `suat-an-2/`), reconcile any existing tests affected by the new top-of-Tab-2 section, verify end-to-end cross-surface execution and static security invariants, and publish the manual QA checklist.

---

## 2. Scope

**In Scope:**
- `extension/test/fixtures/preop-597314/*.json` (anonymized HIS API fixtures)
- `extension/test/v56-phase-04-e2e-and-static-audit.test.mjs`
- `docs/CHECKLIST-v56-preop-prep-flows.md`
- Minimal reconciliation of any legacy `extension/test/*.test.mjs` files affected by the added Tab 2 controls — specifically `extension/test/v53-phase-03-muc-a-tab2-and-dynamic-mode-ui.test.mjs` (which currently asserts `panelConsultation.children` classes equal `["consultation-autofill-section", "muc-a-section", "consultation-extract-section"]`, updating it to include `"preop-prep-section"` as the first child while keeping all v5.3 assertions intact).

**Out of Scope:**
- New feature development beyond `v5.6`
- Committing or reading raw un-scrubbed PII/JWT files inside `extension/`

---

## 3. Dependencies

- Phases 01, 02, and 03 completed.

---

## 4. Requirements

### Functional
1. **Anonymized Fixture Suite (`extension/test/fixtures/preop-597314/`):**
   Create minimal, PII-scrubbed JSON fixtures derived from the 7 capture traces preserving exact HIS schemas and IDs (`nbDotDieuTriId: 597314`, `khoaId: 180`, `toDieuTriId: 1281905` & `1281923`, `dichVuId: 17891` [`09090090`], `boChiDinhId: 21605` [`46161` `Agatop - 133ml`, `46074` `Seduxen - 5mg`], `25236` [`PT00.Trưa`], `baoCaoId: 369` [`P088` / `EMR_BA077`]):
   - `nb-dot-dieu-tri-597314.json`
   - `nb-dot-dieu-tri-noi-tru-597314.json`
   - `nb-chi-so-song-597314.json`
   - `nb-to-dieu-tri-create-1281905.json`
   - `dm-dv-ky-thuat-thut-thao.json`
   - `dm-quay-tiep-don.json`
   - `kho-thiet-lap-chon-kho.json`
   - `kho-ton-kho-21605.json`
   - `nb-to-dieu-tri-editor-1281905.json`
   - `phieu-in-597314-007-before.json`
   - `phieu-in-597314-007-after.json`
   - `dm-dv-ky-thuat-pt00.json`
   Replace all real clinician/patient names, addresses, phone numbers, CCCD/BHXH/license numbers, and signature asset paths with synthetic test placeholders (`Bệnh nhân Kiểm thử`, `Bác sĩ Kiểm thử`, `BS_KIEM_THU`, `Địa chỉ Kiểm thử`, `0000000000`).

2. **End-to-End & Cross-Surface Continuity Verification (`extension/test/v56-phase-04-e2e-and-static-audit.test.mjs`):**
   - **Full 4-step replay E2E:** Exercise `createMessageHandler()` + `initPopupApp()` + `initContentApp()` against the anonymized `preop-597314` fixtures for:
     - `Chăm sóc cấp 2` (`Mổ cổ` and `Mổ lưng` text assertions + local timestamp format + `selectLatestVitalSigns` choosing latest `thoiGianThucHien`),
     - `Thụt tháo` (verifying `POST nb-dv-cdha-tdcn-pt-tt` with `phongThucHienId: 2706`, `quayTiepDonId`, `giaBaoHiem`/`giaKhongBaoHiem`, and **zero** signing calls),
     - `Thuốc cbm cs` (both partial stock `Agatop: 0, Seduxen: 4257` -> warning + `"Đồng ý"` + `P088` signed only, no `P058`; and full stock `Agatop: 10, Seduxen: 4257` -> both drugs batched in one array call per endpoint in `tinh-tien -> tuong-tac-thuoc -> nb-dv-thuoc` order with `loaiDonThuoc: 20` + `"Đồng ý"` + `P088`),
     - `Suất ăn` (`06:00:00`, `"suất ăn"`, `PT00.Trưa`, `P088` signed, plus mid-flow retry recovering from `pendingMealsByDate` without creating a duplicate treatment sheet).
   - **Cross-surface session continuity & live sync:** Run Step 1 in Popup -> verify simultaneous Floating Widget receives `PREOP_PIPELINE_UPDATED` (or hydrates cleanly on expand) with `Chăm sóc cấp 2` disabled and `Thụt tháo` enabled -> run Step 2 in Widget -> reopen Popup -> run Step 3 -> verify `COMPLETED`.

3. **Static Security & Quality Audit:**
   - Assert `setAccessLevel` does not appear anywhere in `extension/src/`.
   - Assert `.toISOString` does not appear anywhere in `extension/src/shared/preop-domain.js` or `extension/src/background/preop-service.js`.
   - Assert `extension/src/shared/preop-domain.js` and `extension/src/shared/ui-helpers.js` contain zero `chrome.`, `window`, or `document` references.
   - Assert `[hidden] { display: none; }` rules exist for `.preop-status-slot[hidden]` / `.status-slot[hidden]` in `popup.css` and `floating-widget.js`.
   - Assert `PREOP_PIPELINE_UPDATED` broadcast payloads contain zero `bearerToken` or `Authorization` fields.
   - Assert zero raw JWT tokens (`eyJ...`) or real PII strings from the capture traces appear anywhere inside `extension/`.

4. **Legacy Test Reconciliation & Full Suite Verification:**
   - Update `extension/test/v53-phase-03-muc-a-tab2-and-dynamic-mode-ui.test.mjs` (`panelConsultation.children` to include `"preop-prep-section"` as the first child) and verify all legacy Popup/Widget tests (`v52`–`v55`) pass cleanly with null-guarded `#preop-*` wiring without weakening security/auth/regression assertions, then run `npm --prefix extension test` to confirm 100% pass rate (`0` failures, `0` skipped tests).

5. **QA Checklist (`docs/CHECKLIST-v56-preop-prep-flows.md`):**
   - Publish step-by-step live verification instructions for both `http://10.212.1.100:2320` and `https://his.vdug.org`.

### Non-Functional
- Maintain zero skipped tests across the entire test suite.
- Ensure `extension/manifest.json` contains zero new permissions.

---

## 5. How to Implement

1. Extract and scrub the 12 JSON fixtures from the capture directories into `extension/test/fixtures/preop-597314/`.
2. Write `extension/test/v56-phase-04-e2e-and-static-audit.test.mjs` covering full E2E replay, cross-surface continuity, and static security/PII audits.
3. Run `node --test --import ./extension/test/setup.mjs ./extension/test/v56-phase-04-e2e-and-static-audit.test.mjs` and then `npm --prefix extension test`, reconciling any legacy test DOM assumptions discovered.
4. Write `docs/CHECKLIST-v56-preop-prep-flows.md`.

---

## 6. Files to Create / Modify

- **Create:** `extension/test/fixtures/preop-597314/*.json` (12 scrubbed JSON fixture files)
- **Create:** `extension/test/v56-phase-04-e2e-and-static-audit.test.mjs` — single comprehensive verification test for Phase 04.
- **Create:** `docs/CHECKLIST-v56-preop-prep-flows.md` — manual QA checklist.
- **Modify:** `extension/test/v53-phase-03-muc-a-tab2-and-dynamic-mode-ui.test.mjs` (and any other legacy `extension/test/*.test.mjs` affected by the new Tab 2 pre-op section).

---

## 7. Constraints

- Never store real patient names, clinician names, CCCD/BHXH numbers, addresses, or live Bearer JWTs in fixtures or tests.
- Never relax or delete existing auth/security test assertions during reconciliation.
- Do not modify `extension/manifest.json`.

---

## 8. Acceptance Criteria

- [x] All 12 scrubbed JSON fixtures exist under `extension/test/fixtures/preop-597314/` with zero PII/JWT leakage.
- [x] `v56-phase-04-e2e-and-static-audit.test.mjs` passes 100% across full 4-step replay, cross-surface Popup <-> Widget continuity, and static security/timezone/purity audits.
- [x] Full `npm --prefix extension test` passes 100% (`0` failures, `0` skipped tests).
- [x] `docs/CHECKLIST-v56-preop-prep-flows.md` is complete and accurate.

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v56-phase-04-e2e-and-static-audit.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v56-phase-04-e2e-and-static-audit.test.mjs`

Test cases covered:
1. End-to-end replay against scrubbed `preop-597314` fixtures (`Care -> Enema -> Medicine [partial & full stock batched array] -> Meal [including pendingMealsByDate mid-flow retry]`) via `createMessageHandler` + Popup + Widget.
2. Cross-surface Popup <-> Floating Widget session state synchronization via `chrome.storage.session` (`TRUSTED_CONTEXTS`) and `PREOP_PIPELINE_UPDATED`.
3. Static security/quality audit (`setAccessLevel` absence, `.toISOString()` absence in pre-op modules, pure module checks, `[hidden]` CSS coverage, zero `bearerToken`/`Authorization` in `PREOP_PIPELINE_UPDATED`, zero PII/JWT strings in `extension/`).
