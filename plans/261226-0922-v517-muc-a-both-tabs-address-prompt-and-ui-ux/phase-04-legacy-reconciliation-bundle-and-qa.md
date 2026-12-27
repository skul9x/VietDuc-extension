# Phase 04: Legacy Reconciliation, `esbuild` Bundle & Dual-Origin QA

**Status:** ✅ Completed  
**Covers:** D4 `500 KB` budget update, legacy test reconciliation, production `esbuild` bundle rebuild, dual-origin manual QA checklist, and end-to-end/static audit

---

## 1. Objective

Align all impacted legacy tests to the confirmed `v5.17` contracts (D1 dual-tab Mục A, D2 verbatim 63-province address prompt, D3 Light-Mode-only UI, and D4 `500 KB` `popup.js` raw source budget with `<= 6` static modules) without weakening any security, XSS, token-isolation, or CSP assertion; rebuild and validate `extension/dist/`; publish the dual-origin manual QA checklist; and pass a dedicated end-to-end release-gate suite plus the full `npm --prefix extension test` run.

---

## 2. Scope

**In Scope:**
- **D4 Budget Reconciliation (`260 * 1024` → `500 * 1024`, preserving `<= 6` static modules):**
  1. `extension/test/v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs`
  2. `extension/test/v514-phase-01-routes-p205-l2-domain-and-viewmodel.test.mjs`
  3. `extension/test/v514-phase-03-popup-p205-l2-queue-and-clinic-ui.test.mjs`
  4. `extension/test/v514-phase-04-e2e-dist-and-static-audit.test.mjs`
  5. `extension/test/v515-phase-01-popup-hydration-drafts-p205-list-and-sort.test.mjs`
  6. `extension/test/v515-phase-04-e2e-dist-and-static-audit.test.mjs`
  7. `extension/test/v516-phase-03-popup-slimming-drafts-and-cloning.test.mjs`
  8. `extension/test/v516-phase-04-cross-origin-workflow-sync.test.mjs`
  9. `extension/test/v516-phase-05-e2e-dist-and-static-audit.test.mjs`
- **D1 / D2 / D3 Legacy Test Reconciliation (verified classification):**
  - *Address-copy contract updates (confirmed impacted):*
    - `extension/test/referral-phase-03-ui-and-popup.test.mjs` (`execCalls[0].value` → `buildPatientAddressLookupPrompt(...)`)
    - `extension/test/referral-phase-04-e2e-verification.test.mjs` (`execCalls[0].value` → `buildPatientAddressLookupPrompt(...)`)
    - `extension/test/v51-phase-03-ui-ux-and-four-form-ui.test.mjs` (1500ms reset text `"Copy"` → `"Copy prompt"`; keep `pagehide` cleared-timer assertion intact)
    - `extension/test/v51-phase-04-e2e-verification.test.mjs` (`execCalls[0].value` → `buildPatientAddressLookupPrompt(...)`)
  - *Mục A Tab 1 draft hydration update (confirmed impacted):*
    - `extension/test/v515-phase-01-popup-hydration-drafts-p205-list-and-sort.test.mjs` (test `1a`: Tab 1 mocks `mucA: { exists: true, signed: false }` — update assertion to verify Tab 1 smart-hydrates `MUC_A_DRAFTS` once for unsigned inpatient Mục A with 0 duplicate reads on Tab 2 switch, while keeping 0 `MUC_A_DRAFTS` reads for unauthenticated, `clinic_consultation`, absent, and signed cases).
  - *Verify-only legacy suites (expected 0 edits when Phase 02–03 invariants are honored; inspect if any fails):*
    - `v53-phase-03`, `v53-phase-04`, `v55-phase-02`, `v55-phase-03`, `v59-phase-03` (`.preop-cement-group` dashed border regex), `v512-phase-03`, `v513-phase-03`, `v515-phase-04` (bundle compression ratio `< 0.45`), `discharge-phase-03/04`, `v510-phase-03`.
- **Production Bundle & Full Test Suite:**
  - `npm --prefix extension run build` (`validateDistBundle()` passes cleanly).
  - `npm --prefix extension test` (100% pass, 0 failures, 0 skipped).
- **Dual-Origin Manual QA Checklist:**
  - Create `docs/CHECKLIST-v517-muc-a-both-tabs-address-prompt-and-ui-ux.md`.
- **Release Gate Test File:**
  - Create `extension/test/v517-phase-04-e2e-dist-and-static-audit.test.mjs`.

**Out of Scope:**
- Any new feature additions beyond `docs/BRIEF-v517-muc-a-both-tabs-address-prompt-and-ui-ux-overhaul.md`.
- Any changes to `extension/manifest.json` permissions/origins or Service Worker API/storage logic.

---

## 3. Requirements

### Functional
1. **Budget Updates (D4):** Update raw source closure checks from `260 * 1024` to `500 * 1024` across the 9 listed test suites while preserving `<= 6` (or legacy `<= 8`) static module count assertions and all import-isolation checks.
2. **Contract Reconciliation (D1/D2/D3):**
   - Update address-copy tests to assert exact `buildPatientAddressLookupPrompt(address)` clipboard output and `"Copy prompt"` idle text (keeping XSS inertness and disabled-when-empty checks intact).
   - Update `v515-phase-01` test 1a so it asserts: Tab 1 startup still issues **0** P205/Preop/Consultation RPCs and **0** `MUC_A_DRAFTS` reads when unauthenticated, clinic route, or Mục A signed/absent; when Tab 1 receives an unsigned existing Mục A, it reads `MUC_A_DRAFTS` once (and 0 duplicate reads upon switching to Tab 2).
   - Keep `v53-phase-03` assertion that `#cover-sheet-section` contains zero Mục A badges/buttons (now `#muc-a-slot-discharge` sits *after* `</section>` of `#cover-sheet-section`).
3. **Production Bundle (`extension/dist/`):**
   - `npm --prefix extension run build` exits 0 and `validateDistBundle()` succeeds.
   - Built `dist/src/popup/popup.js` contains the verbatim 2025 63-province lookup prompt prefix and `moveBefore` reparenting call.
   - Built `dist/src/popup/popup.css` and **all** `.js` files in `extension/dist/src/content/` (because `esbuild` splits content modules into chunks) contain zero `prefers-color-scheme: dark` blocks, and the conflict modal chunk includes `.conflict-close-btn`.
4. **Dual-Origin Manual QA Checklist (`docs/CHECKLIST-v517-muc-a-both-tabs-address-prompt-and-ui-ux.md`):**
   - Cover both `http://10.212.1.100:2320` and `https://his.vduh.org`:
     - Tab 1 Mục A [HC] directly below `Bìa BA & Mục B [HC]`, editing draft on Tab 1 → switching to Tab 2 → draft/focus/override intact, running `Làm mục A` updates both tabs, signed Mục A compacts cleanly.
     - `clinic_consultation` (`/kham-benh/...`) hides Mục A cleanly with 0 inpatient RPCs.
     - Clicking `Copy prompt` and pasting verifies verbatim 2025 63-province prompt with normalized patient address; highlighting `#patient-address-value` still copies raw address.
     - Visual Light-Mode polish, Sticky Chrome stays pinned while scrolling both tabs and Settings, disabled `Làm mục A` reads clearly, badge symbols (`✓`/`•`/`!`) + tooltips visible on hover, Pre-op `1 → 2 → 3` step pills visible without clipping, Settings `Lưu cài đặt •` dirty cue clears on save.
     - Keyboard-only navigation (`Tab`, `Shift+Tab`, `ArrowLeft/ArrowRight`, `Home/End`, `Esc`) and Conflict Modal `×` / destructive `Ghi đè tất cả` visual separation.

### Non-Functional
- Never weaken any security, XSS, CSP, token-isolation, or `ui-helpers.js` purity assertion when reconciling legacy tests.
- Full `npm --prefix extension test` must report **0 failures and 0 skipped**.

---

## 4. How to Implement

1. Update the 9 listed test files changing `260 * 1024` raw budget checks to `500 * 1024` (and comment labels to `500 KB`), leaving module-count (`<= 6` / `<= 8`) and import-allowlist assertions intact.
2. Search and reconcile address-copy, Mục A Tab 1 draft hydration, and HTML-boundary assertions across the legacy test files listed in Section 2.
3. Run `npm --prefix extension run build` and verify `validateDistBundle()` passes cleanly.
4. Create `docs/CHECKLIST-v517-muc-a-both-tabs-address-prompt-and-ui-ux.md`.
5. Create `extension/test/v517-phase-04-e2e-dist-and-static-audit.test.mjs` covering dual-origin E2E replay, `extension/dist/` bundle inspection, and static security/architecture audit.
6. Run `npm --prefix extension test` and confirm 100% pass (0 failures, 0 skipped), then update `plan.md` and phase statuses.

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Modify | 9 legacy budget test files listed in Section 2 | Raise `popup.js` raw source ceiling from `260 KB` to `500 KB` (D4) while keeping `<= 6` static modules |
| Modify | Impacted legacy UI/hydration test files listed in Section 2 | Reconcile D1/D2/D3 assertions without weakening security or isolation invariants |
| Create | `docs/CHECKLIST-v517-muc-a-both-tabs-address-prompt-and-ui-ux.md` | Dual-origin live-Chrome QA checklist |
| Create | `extension/test/v517-phase-04-e2e-dist-and-static-audit.test.mjs` | Single comprehensive release-gate E2E, dist, and static audit suite |
| Rebuild | `extension/dist/` | Production MV3 bundle rebuilt via `npm --prefix extension run build` |

---

## 6. Dependencies

- Phases 01, 02, and 03 completed.
- Locked `esbuild ^0.25.12` already installed in `extension/node_modules/`.

---

## 7. Constraints

- **No Test Weakening:** Keep every XSS, CSP, `manifest.json` 4-permission/4-origin, per-origin Bearer token isolation, `ui-helpers.js` purity, and zero `classList`/`innerHTML` check intact.
- **No Source Drift:** If any legacy test reveals a real regression in Phases 01–03, fix the root cause rather than weakening the test.

---

## 8. Acceptance Criteria

1. `npm --prefix extension run build` exits 0 and passes `validateDistBundle()`.
2. `npm --prefix extension test` exits 0 with **0 failures and 0 skipped** across all suites (including all 4 new `v517` test suites).
3. `extension/test/v517-phase-04-e2e-dist-and-static-audit.test.mjs` passes 100%, verifying dual-origin replay, built `extension/dist/` contents, Light-Mode-only enforcement, `<= 6` static modules & `< 500 KB` raw closure in `popup.js`, and all MV3 security invariants.
4. `docs/CHECKLIST-v517-muc-a-both-tabs-address-prompt-and-ui-ux.md` exists and covers both Viet Duc HIS origins.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v517-phase-04-e2e-dist-and-static-audit.test.mjs`
- **Required Verification Coverage (Node.js `node:test` & `node:assert/strict`):**
  - **Dual-Origin E2E Replay (`10.212.1.100:2320` & `his.vduh.org`):** Replay full Popup flow with existing anonymized fixtures (`vo-benh-an-587722` / `muc-a-hc-603797`): verify Tab 1 mounts Mục A below Cover Sheet with 0 extra HTTP requests, edits draft, reparents cleanly to Tab 2 retaining exact DOM node and draft text, runs `Làm mục A` or marks signed → `is-signed-compact`, copies verbatim 2025 63-province address lookup prompt, and hides Mục A on `clinic_consultation`.
  - **Production `dist/` Bundle Inspection:** Confirm `extension/dist/manifest.json` has exact 4 permissions and 4 host origins; assert `dist/src/popup/popup.js` includes the verbatim prompt prefix and `moveBefore`; assert `dist/src/popup/popup.css` and **all** `.js` files under `extension/dist/src/content/` contain zero `prefers-color-scheme: dark`; confirm the conflict modal chunk in `extension/dist/src/content/` includes `.conflict-close-btn`.
  - **Final Static Architecture & Security Audit:** Confirm `popup.js` `<= 6` static ES modules and `< 500 KB` raw source closure, zero `classList`, zero `innerHTML` outside `discharge-autofill-engine.js`, `ui-helpers.js` imports restricted to `constants.js` and `url-parser.js`, and zero `window`/`document`/`chrome.*` in `extension/src/shared/*`.
