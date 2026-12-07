# Phase 04: Legacy Reconciliation, E2E Audit & QA Checklist

**Status:** ✅ Completed  
**Dependencies:** Phase 01, Phase 02, Phase 03  
**Single Verification Test:** `extension/test/v59-phase-04-e2e-and-static-audit.test.mjs` (plus full `npm --prefix extension test` regression gate)

---

## 1. Objective

Audit and reconcile or decommission legacy test suites affected by the removal of the Floating Widget and SPA Router without weakening any Popup, Background, Autofill, MV3 security, or clinical safety invariants; verify end-to-end dual-origin replay and programmatic static audits in `extension/test/v59-phase-04-e2e-and-static-audit.test.mjs`; achieve 100% pass (`0` failures, `0` skipped) across `npm --prefix extension test`; and publish the live-Chrome manual QA checklist `docs/CHECKLIST-v59-cement-preop-and-popup-only.md`.

---

## 2. Scope

**In Scope:**
- Systematic audit, decommissioning (for widget/speed-dial-only suites), and reconciliation of impacted legacy tests under `extension/test/*.test.mjs`
- `extension/test/v59-phase-04-e2e-and-static-audit.test.mjs` (dual-origin cement E2E replay, headless Popup -> Content autofill E2E, and comprehensive static security/architecture/hygiene audit)
- `docs/CHECKLIST-v59-cement-preop-and-popup-only.md`
- Full test suite verification (`npm --prefix extension test`)

**Out of Scope:**
- Any new production feature behavior beyond Phases 01–03
- Live hospital production network calls or modifying real patient records

---

## 3. Dependencies

- Completed implementation from Phases 01, 02, and 03
- Existing anonymized fixtures under `extension/test/fixtures/preop-597314/`, `extension/test/fixtures/stiprol-594809/`, `extension/test/fixtures/preop-diagnosis-fallback/`, `extension/test/fixtures/discharge-582732/`, and `extension/test/fixtures/v5-587722/`

---

## 4. Requirements

### Functional

1. **Legacy Test Suite Decommissioning & Reconciliation (`extension/test/*.test.mjs`):**
   - Audit all test suites referencing `floating-widget.js`, `spa-router.js`, Speed Dial (`.fab-*`), or `content-main.js` (covering `speed-dial-phase-01/02`, `phase-03/04`, `cover-sheet-phase-03/04`, `discharge-phase-03/04`, `referral-phase-03/04`, `v5-phase-01/04/05/06`, `v51-phase-03/04`, `v52-phase-02/03/04`, `v53-phase-03/04`, `v54-phase-02`, `v55-phase-02/03`, `v56-phase-03/04`, `v57-phase-02/03`, and `v58-phase-02/03`).
   - **Decommission cleanly:** Remove test files whose exclusive purpose was testing the retired Floating Widget or Speed Dial UI (e.g., `speed-dial-phase-01-widget.test.mjs`, `speed-dial-phase-02-e2e-verification.test.mjs`, and any widget-only suites where Popup/headless coverage already lives in surviving suites).
   - **Reconcile hybrid suites:** Update test suites that cover shared Popup, Background, Autofill, DOM locator/hardening, URL routing, or MV3 audit behaviors so widget-only assertions and `floating-widget.js`/`spa-router.js` imports are cleanly removed or shifted to the Popup and Headless Autofill Bridge interfaces—**without weakening** any security, XSS, idempotency, clinical safety, or autofill invariant.

2. **Comprehensive E2E Replay & Static Audit (`extension/test/v59-phase-04-e2e-and-static-audit.test.mjs`):**
   - **Dual-Origin Cement Pre-Op E2E Replay (`http://10.212.1.100:2320` and `https://his.vdug.org`):**
     - Replay realistic anonymized fixture payloads from `preop-597314/`, `stiprol-594809/`, and `preop-diagnosis-fallback/` through the real Popup (`popup.js`), Background (`his-api-service.js` + `preop-service.js`), and Domain layers (`preop-domain.js`, `ui-helpers.js`).
     - Verify full 1-click cement pre-op from `IDLE` (`0` Enema HTTP calls, `0` Stiprol lookups, `Seduxen 5mg` prescribed, `"Đồng ý"` + `stt-hien-thi` + `P088` signed, `COMPLETED` stage locking all 4 CBM buttons while `Suất ăn` stays independent, and explicit exclusion message in `#preop-status`).
     - Verify mid-flow diversion and forward recovery from `CARE_CREATED` (reusing `toDieuTriId`), fail-closed `OUT_OF_STOCK_ALL` without `P088` signing, non-destructive yellow warning when `Agatop`/`Stiprol` already exists on the sheet, and v5.8 admission-diagnosis fallback provenance warning.
   - **Headless Content Autofill E2E Replay:**
     - Verify `initContentApp()` mounts `0` floating widget nodes and fires `0` init RPCs, while Popup-triggered `AUTOFILL_DISCHARGE` (including Shadow DOM conflict modal `#his-discharge-conflict-root`) and `RUN_CONSULTATION_AUTOFILL_FROM_POPUP` succeed end-to-end.
   - **Programmatic Static Security, Architecture & Hygiene Audit:**
     - Assert `extension/src/content/floating-widget.js` and `extension/src/content/spa-router.js` do not exist on disk and have `0` imports or references across `extension/src/` and `extension/test/`.
     - Assert `extension/src/content/clipboard.js` exists and `popup.js` clipboard functionality remains intact.
     - Verify `extension/manifest.json` keeps minimal permissions (`activeTab`, `storage`, `webRequest`, `clipboardWrite` — zero `"scripting"` permission), valid MV3 CSP, and valid `web_accessible_resources`.
     - Verify zero `setAccessLevel`, zero `.toISOString()` in pre-op shared modules, zero `innerHTML` XSS sinks, zero `chrome.*`/DOM leaks in `extension/src/shared/*`, and zero real PII/JWTs in test fixtures or tests.

3. **Full Regression Gate:**
   - Run `npm --prefix extension test` and confirm every remaining suite passes with `0` failures and `0` skipped tests.

4. **Manual Live-Chrome QA Checklist (`docs/CHECKLIST-v59-cement-preop-and-popup-only.md`):**
   - Document step-by-step live Chrome verification for both `http://10.212.1.100:2320` and `https://his.vdug.org` covering:
     - Complete absence of Floating Widget / Speed Dial on HIS patient and consultation pages (`0` injected floating DOM on idle).
     - `CBM Bơm xi măng` 1-click from `IDLE` (verifying HIS Treatment Sheet has Level-2 Care, `Seduxen 5mg`, `"Đồng ý"`, `P088` signed, and zero Thụt tháo / Agatop / Stiprol).
     - Mid-flow diversion from `CARE_CREATED` after clicking `Chăm sóc cấp 2`, pre-existing `Agatop`/`Stiprol` yellow warning, independent `Suất ăn`, and 4-button lock on `COMPLETED`.
     - Popup-triggered `Điền thông tin ra viện` (including conflict modal) and `Điền thông tin Hội chẩn`.

### Non-Functional
- Maintain strict PII/JWT hygiene across all fixtures and test assertions.
- Keep `extension/package.json` zero external runtime dependencies.

---

## 5. Constraints

- Do not relax or delete security, XSS, idempotency, MV3 isolation, or clinical safety assertions when reconciling legacy test suites.
- Only report tests as passing after running the full `npm --prefix extension test` command following the final edit, with `0` failures and `0` skipped tests.

---

## 6. Acceptance Criteria

- [x] All obsolete widget-only test suites are cleanly decommissioned and all hybrid suites pass without weakened security/autofill/clinical invariants.
- [x] `extension/test/v59-phase-04-e2e-and-static-audit.test.mjs` passes all dual-origin E2E replay, headless content autofill, and static security/hygiene audit checks.
- [x] `npm --prefix extension test` completes with `0` failures and `0` skipped tests across all remaining suites.
- [x] `docs/CHECKLIST-v59-cement-preop-and-popup-only.md` is published covering both `:2320` and `his.vdug.org`.

---

## 7. Single Comprehensive File-Based Test

**File:** `extension/test/v59-phase-04-e2e-and-static-audit.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v59-phase-04-e2e-and-static-audit.test.mjs`  
**Full Regression Command:** `npm --prefix extension test`

Required test coverage:
1. Dual-origin (`:2320` & `his.vdug.org`) E2E replay of 1-click `CBM Bơm xi măng` (from `IDLE`, from `CARE_CREATED`, `OUT_OF_STOCK_ALL` fail-closed + retry recovery, pre-existing `Agatop`/`Stiprol` non-destructive warning, v5.8 admission-diagnosis fallback, 4-button lock on `COMPLETED`, and independent `Suất ăn`).
2. Headless content autofill E2E verifying `0` floating widget nodes on page load and successful Popup-triggered `AUTOFILL_DISCHARGE` (with conflict modal) and `RUN_CONSULTATION_AUTOFILL_FROM_POPUP`.
3. Programmatic static audit confirming absence of `floating-widget.js` and `spa-router.js`, zero dangling imports/references in `extension/src/` and `extension/test/`, preserved `clipboard.js`, minimal `manifest.json` permissions, zero `setAccessLevel` / `.toISOString()` / `innerHTML` / shared-purity violations, and zero PII/JWT leaks.
