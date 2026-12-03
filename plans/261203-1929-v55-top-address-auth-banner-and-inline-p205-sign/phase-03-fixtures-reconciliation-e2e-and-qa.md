# Phase 03: Anonymized P205 Fixtures, Legacy Reconciliation, E2E Audit & QA Checklist

**Status:** ✅ Completed  
**Dependencies:** Phase 01, Phase 02  
**Single Verification Test:** `extension/test/v55-phase-03-e2e-and-static-audit.test.mjs`

---

## 1. Objective

Complete `v5.5` release readiness by:
1. Creating scrubbed, anonymized JSON replay fixtures derived from `gan-ki-trich-bien-ban-HC/` under `extension/test/fixtures/trich-bien-ban-597314/` (zero JWTs, zero real clinician names, zero internal server trace hostnames).
2. Reconciling all 11 affected legacy test suites that previously asserted `#auth-status`, `#patient-id`, or `consult-extract-sign-btn.hidden = true`, without weakening any security, authentication, or MV3 invariants.
3. Writing an end-to-end replay and static security/CSS/HTML audit test (`v55-phase-03-e2e-and-static-audit.test.mjs`), publishing the live-HIS manual QA checklist, and verifying the entire `npm --prefix extension test` suite passes 100%.

---

## 2. Scope

**In Scope:**
- `extension/test/fixtures/trich-bien-ban-597314/phieu-in-597314-023-135169-before.json`
- `extension/test/fixtures/trich-bien-ban-597314/trich-bien-ban-135169.json`
- `extension/test/fixtures/trich-bien-ban-597314/trinh-ky-p205-response.json`
- `extension/test/fixtures/trich-bien-ban-597314/phieu-in-597314-023-135169-after.json`
- Legacy test reconciliation across:
  - `extension/test/phase-04-e2e-integration.test.mjs`
  - `extension/test/cover-sheet-phase-03-ui-and-popup.test.mjs`
  - `extension/test/cover-sheet-phase-04-e2e-verification.test.mjs`
  - `extension/test/discharge-phase-03-ui-ux-and-settings.test.mjs`
  - `extension/test/discharge-phase-04-e2e-verification.test.mjs`
  - `extension/test/referral-phase-03-ui-and-popup.test.mjs`
  - `extension/test/v5-phase-05-two-tab-ui-and-popup.test.mjs`
  - `extension/test/v51-phase-03-ui-ux-and-four-form-ui.test.mjs`
  - `extension/test/v52-phase-03-ui-lazy-and-muc-a.test.mjs`
  - `extension/test/v53-phase-03-muc-a-tab2-and-dynamic-mode-ui.test.mjs`
  - `extension/test/v54-phase-02-legend-ui-and-e2e.test.mjs`
- `docs/CHECKLIST-v55-top-address-auth-banner-and-inline-p205-sign.md`
- `extension/test/v55-phase-03-e2e-and-static-audit.test.mjs`

**Out of Scope:**
- New runtime features beyond the `v5.5` Brief.
- Deleting or modifying user capture folder `gan-ki-trich-bien-ban-HC/`.

---

## 3. Requirements

### Functional
- **Anonymized Replay Fixtures (`extension/test/fixtures/trich-bien-ban-597314/`):**
  - Mirror the exact JSON schema and IDs (`nbDotDieuTriId: 597314`, `consultationId/soPhieu: "135169"`, `baoCaoId: 41`, `maPhieu: "P205"`, `maBaoCao: "trich_bien_ban"`, `baoCaoDaInId: 29980740`, `lichSuKyId: 3419858`, `quyenKyTiepTheoId: 3`, `trangThai: 0 -> 10`) from `gan-ki-trich-bien-ban-HC/`.
  - Replace all real personal names with anonymized placeholders (e.g. `"Bác sĩ Kiểm thử"`, `"B.S.Kiểm thử"`), strip all JWT tokens, `trace` hostnames, and unrelated patient/session headers.
- **Legacy Test Reconciliation:**
  - Replace assertions on removed `#auth-status` / `#patient-id` DOM nodes with assertions on `#auth-error-banner` (`hidden: true` when connected; `hidden: false` and `#auth-error-text` = `"Chưa có token — hãy F5 trang HIS"` when disconnected) and button enablement (`autofill-btn`, `copy-address-btn`) for patient vs non-patient tabs.
  - Update Popup DOM stubs in legacy tests to include `auth-error-banner` and `auth-error-text` instead of `auth-status` / `patient-id`.
  - Update `v5-phase-05-two-tab-ui-and-popup.test.mjs`, `v52-phase-03-ui-lazy-and-muc-a.test.mjs`, and `v53-phase-03-muc-a-tab2-and-dynamic-mode-ui.test.mjs` so `consult-extract-sign-btn` is asserted as always visible (`hidden: false`) and `disabled: true` when signed/empty (rather than `hidden: true`).
  - Keep every security, auth, multi-domain, and zero-mount-traffic assertion intact.
- **Manual Live-HIS QA Checklist (`docs/CHECKLIST-v55-top-address-auth-banner-and-inline-p205-sign.md`):**
  - Cover both `http://10.212.1.100:2320` and `https://his.vdug.org`.
  - Include verification steps for: Popup header removal (`Phiên HIS` & `Mã đợt điều trị:` gone), auth error banner hidden on valid session and visible after token expiry/clear, `Địa chỉ bệnh nhân` + `Copy` pinned above 2-tab bar across Tab 1 & Tab 2 on both Popup and Floating Widget, inline `Gán ký` button on the `Trích biên bản hội chẩn (P205)` header row (1-click sign before `Kiểm tra`, already-signed disable, `/bien-ban-hoi-chan/chi-tiet/{id}` direct lookup), and `720p/768p` narrow viewport layout check.

### Non-Functional
- Static audit confirms zero PII (`Lê Văn Bình`, `BM090`), zero JWT strings (`eyJhbGci`), zero `innerHTML` regressions, zero new `manifest.json` permissions, and `.auth-error-banner[hidden]` present in both `popup.css` and `floating-widget.js`.
- Full test suite `npm --prefix extension test` passes with 0 failures and 0 skipped tests.

---

## 4. How to Implement

1. **Create Anonymized Fixtures:**
   - Write the 4 minimal, schema-faithful JSON files under `extension/test/fixtures/trich-bien-ban-597314/`.
2. **Reconcile Legacy Tests:**
   - Update each of the 11 impacted test files carefully, preserving original test intent (auth disconnect detection, non-patient tab gating, lazy-loading, mode switching, legend sync) while targeting the `v5.5` DOM contract (`#auth-error-banner`, `#auth-error-text`, always-visible `#consult-extract-sign-btn`).
3. **Create E2E & Static Audit Test:**
   - Write `extension/test/v55-phase-03-e2e-and-static-audit.test.mjs` loading the 4 anonymized fixtures via `fs.readFileSync`, replaying the full `/bien-ban-hoi-chan/chi-tiet/135169` consultation workflow end-to-end through `consultation-service.js`, `popup.js`, and `content-main.js` + `floating-widget.js`, plus static HTML/CSS/fixture/manifest audits.
4. **Publish Live QA Checklist & Run Full Verification:**
   - Write `docs/CHECKLIST-v55-top-address-auth-banner-and-inline-p205-sign.md`.
   - Run `v55-phase-03-e2e-and-static-audit.test.mjs`, then run `npm --prefix extension test` and confirm 100% pass rate.

---

## 5. Files to Create / Modify

- **Create:** `extension/test/fixtures/trich-bien-ban-597314/phieu-in-597314-023-135169-before.json`
- **Create:** `extension/test/fixtures/trich-bien-ban-597314/trich-bien-ban-135169.json`
- **Create:** `extension/test/fixtures/trich-bien-ban-597314/trinh-ky-p205-response.json`
- **Create:** `extension/test/fixtures/trich-bien-ban-597314/phieu-in-597314-023-135169-after.json`
- **Modify:** The 11 legacy test files listed in Section 2 to align with the `v5.5` DOM contract.
- **Create:** `docs/CHECKLIST-v55-top-address-auth-banner-and-inline-p205-sign.md` — manual live-HIS QA checklist.
- **Create:** `extension/test/v55-phase-03-e2e-and-static-audit.test.mjs` — single comprehensive verification test for Phase 03.

---

## 6. Constraints

- Never copy JWT Bearer tokens, real clinician names, or real patient identifiers from `gan-ki-trich-bien-ban-HC/` into fixtures or tests.
- Never weaken authentication, origin validation, or zero-mount-traffic assertions while reconciling legacy tests.
- Do not modify `manifest.json`.

---

## 7. Acceptance Criteria

- [x] All 4 anonymized fixtures under `extension/test/fixtures/trich-bien-ban-597314/` replay the exact `P205` signing sequence cleanly and contain zero JWTs or PII.
- [x] `extension/test/v55-phase-03-e2e-and-static-audit.test.mjs` passes 100%.
- [x] Full suite `npm --prefix extension test` passes 100% with 0 failures and 0 skipped tests.
- [x] `docs/CHECKLIST-v55-top-address-auth-banner-and-inline-p205-sign.md` is published and covers both supported HIS domains (`10.212.1.100:2320` and `his.vdug.org`).

---

## 8. Single Comprehensive Verification Test

**File:** `extension/test/v55-phase-03-e2e-and-static-audit.test.mjs`  
**Commands:**
- `node --test --import ./extension/test/setup.mjs ./extension/test/v55-phase-03-e2e-and-static-audit.test.mjs`
- `npm --prefix extension test` (final full-suite reconciliation)

Test cases to cover in this single file:
1. Full E2E replay of `trich-bien-ban-597314` fixtures across `consultation-service.js` (`getConsultationExtractStatus` direct 1-RTT lookup + `signConsultationExtract` 1-click flow + `already_signed` idempotency) and Popup (`initPopupApp` on `/bien-ban-hoi-chan/chi-tiet/135169`, hidden auth banner, top address visible on Tab 2, inline `Gán ký` click before `Kiểm tra`).
2. Full E2E replay across `content-main.js` + `floating-widget.js` Shadow DOM (mount with 0 traffic, auth disconnect banner shown on `UNAUTHORIZED` and cleared on recovery, top address above tabs, inline `Gán ký` 1-click flow and post-sign disabled state).
3. Static security, layout & hygiene audit: asserts `popup.html` has no `Phiên HIS` / `Mã đợt điều trị:` / `#auth-status` / `#patient-id`, both `popup.css` and `floating-widget.js` define `.auth-error-banner[hidden]`, `manifest.json` permissions are unchanged, zero `innerHTML` usages introduced, and `extension/test/fixtures/trich-bien-ban-597314/*.json` contain zero JWT tokens or real personal names.
