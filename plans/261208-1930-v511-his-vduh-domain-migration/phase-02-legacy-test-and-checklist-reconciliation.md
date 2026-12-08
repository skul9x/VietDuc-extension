# Phase 02: Legacy Test Suite & Manual Checklist Reconciliation

**Status:** ✅ Completed  
**Dependencies:** Phase 01 completed (`HIS_VDUH_ORIGIN` exported in `extension/src/shared/constants.js` and `extension/manifest.json` updated)  
**Single Verification Test:** `extension/test/v511-phase-02-reconciliation-verification.test.mjs`

---

## 1. Objective

Reconcile all 34 existing test suites under `extension/test/` and all 12 active manual verification checklists under `docs/CHECKLIST-*.md` from `HIS_VDUG_ORIGIN` / `his.vdug.org` / `vdug` to `HIS_VDUH_ORIGIN` / `his.vduh.org` / `vduh` without weakening any security, XSS, MV3, autofill, or clinical safety invariants, restoring a 100% green `npm --prefix extension test` run.

---

## 2. Scope

**In Scope:**
- All 34 existing test files under `extension/test/` currently referencing `HIS_VDUG_ORIGIN`, `his.vdug.org`, or `vdug` identifiers
- All 12 active manual verification checklist files under `docs/CHECKLIST-*.md` currently referencing `his.vdug.org`
- Creation of `extension/test/v511-phase-02-reconciliation-verification.test.mjs`

**Out of Scope:**
- Historical `docs/BRIEF-*.md` files (including `docs/BRIEF-v511-his-vduh-domain-migration.md`, which records the migration problem/solution) and historical audit reports (`docs/reports/audit_*.md`)
- Historical plan folders (`plans/261125-*` through `plans/261207-*`) and `.brain/` (updated only during `/save-brain`)
- Rebuilding `extension/dist/` and authoring `docs/CHECKLIST-v511-his-vduh-domain-verification.md` (Phase 03)

---

## 3. Requirements

### Functional
1. **Complete `HIS_VDUG_ORIGIN` → `HIS_VDUH_ORIGIN` Import & Symbol Reconciliation:**
   - Every test file importing `HIS_VDUG_ORIGIN` must import and reference `HIS_VDUH_ORIGIN`.
   - Every positive URL literal (`https://his.vdug.org...`), hostname (`his.vdug.org`), storage key literal (e.g., `hisPreopPipeline::https://his.vduh.org::597314::11152`), regex assertion (`/his\.vduh\.org/`), test description, and local variable (`tokenVdug` → `tokenVduh`, `vdugPopup` → `vduhPopup`, `VDUG_JWT` → `VDUH_JWT`, `vdugEnv` → `vduhEnv`, etc.) must be cleanly updated.
2. **Preserved & Strengthened Spoofing / Legacy Rejection Checks:**
   - In `extension/test/v5-phase-01-multi-domain-routes-and-settings.test.mjs`, update spoofing assertions (`https://his.vduh.org.evil.com`) and explicitly assert that legacy `https://his.vdug.org` is rejected (`isAllowedHisOrigin("https://his.vdug.org") === false`, `parseHisRoute("https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722") === null`).
3. **Active Manual Checklist Synchronization (`docs/CHECKLIST-*.md`):**
   - Replace `his.vdug.org` / `https://his.vdug.org` with `his.vduh.org` / `https://his.vduh.org` across all 12 active checklist files so manual QA procedures align with the updated runtime and the 7 E2E tests that read `docs/CHECKLIST-*.md`.

### Non-Functional
- Zero weakened security, XSS, MV3, autofill, or clinical safety assertions.
- Zero skipped or deleted legacy test cases.
- Full `npm --prefix extension test` execution passes with 0 failures and 0 skipped tests.

---

## 4. How to Implement

Execute edits cleanly in 4 deterministic batches, then run `npm --prefix extension test`:

1. **Batch A — Foundation & Core Multi-Domain Tests (10 files):**
   - `extension/test/phase-01-parsers.test.mjs`
   - `extension/test/phase-02-background-service.test.mjs`
   - `extension/test/phase-03-content-ui.test.mjs`
   - `extension/test/cover-sheet-phase-02-background-service.test.mjs`
   - `extension/test/cover-sheet-phase-04-e2e-verification.test.mjs`
   - `extension/test/discharge-phase-04-e2e-verification.test.mjs`
   - `extension/test/referral-phase-04-e2e-verification.test.mjs`
   - `extension/test/v5-phase-01-multi-domain-routes-and-settings.test.mjs` *(ensure `https://his.vdug.org` remains asserted as rejected while updating positive and `.evil.com` spoofing checks to `his.vduh.org`)*
   - `extension/test/v5-phase-02-discharge-time-and-muc-b-signing.test.mjs`
   - `extension/test/v5-phase-03-consultation-and-extract-signing.test.mjs`

2. **Batch B — v5.0–v5.5 UI, Signing, Perf & Legend Tests (12 files):**
   - `extension/test/v5-phase-04-consultation-autofill-and-content-wiring.test.mjs`
   - `extension/test/v5-phase-05-two-tab-ui-and-popup.test.mjs`
   - `extension/test/v5-phase-06-e2e-verification.test.mjs`
   - `extension/test/v51-phase-02-four-form-background-service.test.mjs`
   - `extension/test/v51-phase-04-e2e-verification.test.mjs`
   - `extension/test/v52-phase-01-backend-perf-and-muc-a.test.mjs`
   - `extension/test/v52-phase-02-spa-router-and-dom-hardening.test.mjs`
   - `extension/test/v52-phase-04-e2e-perf-and-muc-a.test.mjs`
   - `extension/test/v53-phase-02-discharge-four-form-background-service.test.mjs`
   - `extension/test/v53-phase-04-e2e-verification.test.mjs`
   - `extension/test/v54-phase-02-legend-ui-and-e2e.test.mjs` *(update checklist regex `/his\.vdug\.org/` → `/his\.vduh\.org/`)*
   - `extension/test/v55-phase-03-e2e-and-static-audit.test.mjs`

3. **Batch C — v5.6–v5.10 Pre-Op, Stiprol, Diagnosis, Cement & Perf Tests (12 files):**
   - `extension/test/v56-phase-01-preop-domain-and-viewmodel.test.mjs`
   - `extension/test/v56-phase-02-preop-background-service.test.mjs`
   - `extension/test/v56-phase-03-tab2-preop-ui.test.mjs`
   - `extension/test/v56-phase-04-e2e-and-static-audit.test.mjs`
   - `extension/test/v57-phase-03-stiprol-e2e-and-audit.test.mjs`
   - `extension/test/v58-phase-03-diagnosis-fallback-e2e-and-audit.test.mjs`
   - `extension/test/v59-phase-02-cement-background-orchestrator.test.mjs`
   - `extension/test/v59-phase-03-popup-cement-and-headless-content.test.mjs`
   - `extension/test/v59-phase-04-e2e-and-static-audit.test.mjs` *(update checklist regex `/his\.vdug\.org/` → `/his\.vduh\.org/`)*
   - `extension/test/v510-phase-01-backend-perf-and-caching.test.mjs`
   - `extension/test/v510-phase-03-dom-recycling-and-consultation-hardening.test.mjs`
   - `extension/test/v510-phase-04-esbuild-e2e-and-perf-audit.test.mjs`

4. **Batch D — 12 Active Checklists (`docs/CHECKLIST-*.md`) & Verification Test:**
   - Replace `his.vdug.org` → `his.vduh.org` in all 12 checklist files listed in Section 5.
   - Create `extension/test/v511-phase-02-reconciliation-verification.test.mjs` and run `npm --prefix extension test`.

---

## 5. Files to Create/Modify

**Modify — 34 Test Files:**
- `extension/test/phase-01-parsers.test.mjs`
- `extension/test/phase-02-background-service.test.mjs`
- `extension/test/phase-03-content-ui.test.mjs`
- `extension/test/cover-sheet-phase-02-background-service.test.mjs`
- `extension/test/cover-sheet-phase-04-e2e-verification.test.mjs`
- `extension/test/discharge-phase-04-e2e-verification.test.mjs`
- `extension/test/referral-phase-04-e2e-verification.test.mjs`
- `extension/test/v5-phase-01-multi-domain-routes-and-settings.test.mjs`
- `extension/test/v5-phase-02-discharge-time-and-muc-b-signing.test.mjs`
- `extension/test/v5-phase-03-consultation-and-extract-signing.test.mjs`
- `extension/test/v5-phase-04-consultation-autofill-and-content-wiring.test.mjs`
- `extension/test/v5-phase-05-two-tab-ui-and-popup.test.mjs`
- `extension/test/v5-phase-06-e2e-verification.test.mjs`
- `extension/test/v51-phase-02-four-form-background-service.test.mjs`
- `extension/test/v51-phase-04-e2e-verification.test.mjs`
- `extension/test/v52-phase-01-backend-perf-and-muc-a.test.mjs`
- `extension/test/v52-phase-02-spa-router-and-dom-hardening.test.mjs`
- `extension/test/v52-phase-04-e2e-perf-and-muc-a.test.mjs`
- `extension/test/v53-phase-02-discharge-four-form-background-service.test.mjs`
- `extension/test/v53-phase-04-e2e-verification.test.mjs`
- `extension/test/v54-phase-02-legend-ui-and-e2e.test.mjs`
- `extension/test/v55-phase-03-e2e-and-static-audit.test.mjs`
- `extension/test/v56-phase-01-preop-domain-and-viewmodel.test.mjs`
- `extension/test/v56-phase-02-preop-background-service.test.mjs`
- `extension/test/v56-phase-03-tab2-preop-ui.test.mjs`
- `extension/test/v56-phase-04-e2e-and-static-audit.test.mjs`
- `extension/test/v57-phase-03-stiprol-e2e-and-audit.test.mjs`
- `extension/test/v58-phase-03-diagnosis-fallback-e2e-and-audit.test.mjs`
- `extension/test/v59-phase-02-cement-background-orchestrator.test.mjs`
- `extension/test/v59-phase-03-popup-cement-and-headless-content.test.mjs`
- `extension/test/v59-phase-04-e2e-and-static-audit.test.mjs`
- `extension/test/v510-phase-01-backend-perf-and-caching.test.mjs`
- `extension/test/v510-phase-03-dom-recycling-and-consultation-hardening.test.mjs`
- `extension/test/v510-phase-04-esbuild-e2e-and-perf-audit.test.mjs`

**Modify — 12 Active Checklist Files:**
- `docs/CHECKLIST-muc-a-manual-verification.md`
- `docs/CHECKLIST-v5-manual-verification.md`
- `docs/CHECKLIST-v51-four-form-and-ui-verification.md`
- `docs/CHECKLIST-v52-performance-profiling.md`
- `docs/CHECKLIST-v53-muc-a-tab-and-discharge-signing.md`
- `docs/CHECKLIST-v54-form-code-legend.md`
- `docs/CHECKLIST-v55-top-address-auth-banner-and-inline-p205-sign.md`
- `docs/CHECKLIST-v56-preop-prep-flows.md`
- `docs/CHECKLIST-v57-cbm-cs-stiprol-fallback.md`
- `docs/CHECKLIST-v58-preop-diagnosis-fallback.md`
- `docs/CHECKLIST-v59-cement-preop-and-popup-only.md`
- `docs/CHECKLIST-v510-performance-verification.md`

**Create:**
- `extension/test/v511-phase-02-reconciliation-verification.test.mjs` — Phase 02 static reconciliation & hygiene verification suite.

---

## 6. Dependencies

- Phase 01 completed (`extension/manifest.json` and `extension/src/shared/constants.js` updated).

---

## 7. Constraints

- Do **not** delete, skip, or relax assertions in any legacy test file.
- Do **not** modify historical `docs/reports/*.md` or historical `docs/BRIEF-*.md` documents.
- Preserve explicit `https://his.vdug.org` negative-rejection assertions in `v5-phase-01-multi-domain-routes-and-settings.test.mjs` during bulk replacement.

---

## 8. Acceptance Criteria

- [x] All 34 legacy test files and 12 active checklist files updated cleanly.
- [x] Zero `HIS_VDUG_ORIGIN` references anywhere in `extension/`.
- [x] Zero unintended `vdug` occurrences in `extension/test/` (allowed **only** inside explicit negative-rejection test files: `v5-phase-01-multi-domain-routes-and-settings.test.mjs`, `v511-phase-01-vduh-origin-core.test.mjs`, `v511-phase-02-reconciliation-verification.test.mjs`, `v511-phase-03-dist-e2e-and-static-audit.test.mjs`).
- [x] Zero `vdug` occurrences across all `docs/CHECKLIST-*.md` files.
- [ ] `npm --prefix extension test` passes 100% (0 failures, 0 skipped). *(Deferred to Phase 03 full-suite run; Phase 02 verification test `v511-phase-02-reconciliation-verification.test.mjs` passed 4/4.)*

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v511-phase-02-reconciliation-verification.test.mjs`

Concrete test cases:
1. **Zero `HIS_VDUG_ORIGIN` Symbol Residue:** Scans `extension/manifest.json`, `extension/src/`, `extension/scripts/`, and `extension/test/` and asserts zero occurrences of `HIS_VDUG_ORIGIN`.
2. **Test Suite Hygiene & Negative-Allowlist Audit:** Scans every `.mjs` file under `extension/test/` (including fixtures) and asserts that every file outside the 4 explicit negative-rejection allowlist files (`v5-phase-01-multi-domain-routes-and-settings.test.mjs`, `v511-phase-01-vduh-origin-core.test.mjs`, `v511-phase-02-reconciliation-verification.test.mjs`, `v511-phase-03-dist-e2e-and-static-audit.test.mjs`) contains zero `/vdug/i` matches; within `v5-phase-01`, verifies `his.vdug.org` appears solely in negative-rejection assertions.
3. **Active Checklist Synchronization Check:** Verifies all 12 updated `docs/CHECKLIST-*.md` files exist, contain zero `/vdug/i` matches, and explicitly reference `his.vduh.org` and `10.212.1.100:2320`.
4. **Historical Audit Report Preservation Check:** Asserts `docs/reports/audit_2026-12-03.md` and `docs/reports/audit_20261207_1917.md` remain intact on disk.
