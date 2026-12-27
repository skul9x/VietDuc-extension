# Phase 04: Build Pipeline, Legacy Reconciliation & QA

**Status:** ✅ Completed  
**Covers:** `esbuild` compilation of `src/guide/*`, `validateDistBundle()` coverage, `v510-phase-02` legacy reconciliation, production `extension/dist/` rebuild, dual-origin manual QA checklist, and unified E2E/dist/static audit

---

## 1. Objective

Extend the `esbuild` MV3 build pipeline to bundle and validate `extension/src/guide/` into `extension/dist/src/guide/`, reconcile impacted legacy tests (specifically `v510-phase-02` Test 3) without weakening any security/IPC/budget assertions, rebuild and verify `extension/dist/`, publish the dual-origin manual QA checklist, and run the complete regression suite alongside a unified `v5.19` E2E + dist + static security/purity audit.

---

## 2. Scope

**In Scope:**
- `extension/scripts/build.mjs`: Bundle `src/guide/guide.js` (ESM, `splitting: false`) and `src/guide/guide.css` (minified CSS), copy `src/guide/guide.html` into `dist/src/guide/`, include sizes in return payload & `meta.json`, and assert their presence in `validateDistBundle()`.
- `extension/test/v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs`: Reconcile Test 3 to the 3-key batched `loadPopupLocalPreferences()` contract (`DISCHARGE_SETTINGS`, `FORM_LEGEND_OPEN`, `GUIDE_HINT_DISMISSED`) and `guideHintDismissed: false` default while keeping the strict `1 storage.local.get` check intact. (Reconcile any additional impacted legacy suite discovered during full regression run without weakening invariants.)
- `extension/dist/`: Rebuild via `npm --prefix extension run build`.
- `docs/CHECKLIST-v519-user-guide-and-ux.md`: Dual-origin manual Chrome QA checklist (`http://10.212.1.100:2320` and `https://his.vduh.org`).
- `extension/test/v519-phase-04-e2e-dist-and-static-audit.test.mjs`: Single comprehensive E2E + dist + static audit suite for Phase 04.
- Full `npm --prefix extension test` confirming `0` failures and `0` skipped tests.

**Out of Scope:**
- New feature development or unrequested refactoring outside `v5.19`.
- Adding `"tabs"` permission or exposing `src/guide/*` inside `web_accessible_resources` in `extension/manifest.json`.
- Implementing backlog items from the Brief (videos/GIFs, live HIS walkthrough tooltips, i18n).

---

## 3. Requirements

### Functional
1. **`esbuild` Build Pipeline (`extension/scripts/build.mjs`):**
   - Add two parallel `esbuild.build` targets inside `Promise.all`:
     - `src("guide/guide.js")` -> `out("src/guide/guide.js")` (`format: "esm"`, `splitting: false`).
     - `src("guide/guide.css")` -> `out("src/guide/guide.css")`.
   - Ensure `out("src/guide")` directory is created and copy `src("guide/guide.html")` -> `out("src/guide/guide.html")`.
   - Add `guideJs` and `guideCss` metafiles when `writeMetafile: true`.
   - Add `"src/guide/guide.js"` and `"src/guide/guide.css"` to `result.sizes` and CLI summary output.
   - Update `validateDistBundle(outDir)` to verify `src/guide/guide.html`, `src/guide/guide.js`, and `src/guide/guide.css` exist in `outDir` (existing recursive CSP scan automatically enforces zero `eval`, `new Function`, inline `<script>`, and inline `on*=` on `dist/src/guide/*`).
2. **Legacy Test Reconciliation:**
   - Update `extension/test/v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs` Test 3:
     - `trackedUnit.getCalls[0]` -> `[STORAGE_KEYS.DISCHARGE_SETTINGS, STORAGE_KEYS.FORM_LEGEND_OPEN, STORAGE_KEYS.GUIDE_HINT_DISMISSED]`.
     - Default return objects -> `{ settings: { ...DEFAULT_DISCHARGE_SETTINGS }, formLegendOpen: false, guideHintDismissed: false }`.
     - Keep `assert.equal(trackedUnit.getCalls.length, 1)` and every budget/security check untouched.
   - Run full `npm --prefix extension test` and reconcile only genuinely impacted contract assertions without weakening security, CSP, token-isolation, or budget checks.
3. **Production Bundle (`extension/dist/`):**
   - Run `npm --prefix extension run build` and verify `validateDistBundle()` succeeds with zero errors.
   - Confirm `dist/manifest.json` stays byte-equivalent to `extension/manifest.json` (exact 4 permissions, 4 host origins, and `web_accessible_resources` NOT exposing `src/guide/*`).
4. **Dual-Origin Manual QA Checklist (`docs/CHECKLIST-v519-user-guide-and-ux.md`):**
   - Cover both `http://10.212.1.100:2320` (LAN) and `https://his.vduh.org`:
     - `396px` header fit (`HIS Phẫu thuật & Chẩn đoán` + `origin-chip` + `?` + `⚙️ Cài đặt`).
     - Fresh install onboarding strip visible -> `Xem` opens `#quickstart` & hides permanently -> reopen Popup stays hidden; test `×` dismiss path.
     - Deep-links from `#auth-error-banner` (`#troubleshoot-session` auto-opens accordion) and `#form-legend` (`#form-codes`).
     - Instant Vietnamese accent-insensitive search (`"bom xi mang"`, `"cho c1"`, `"p036"`, `"mat phien"`, `"f5"`), `/` shortcut, `Esc` clear, empty state reset.
     - Sticky TOC scroll-spy highlight (`aria-current="location"`), responsive mobile `<select>` below `900px`, pure-CSS Popup & Conflict Modal mockups, and 11-form table accuracy.
     - Chrome Print / Save-as-PDF preview (`A4`, chrome hidden, all `<details>` expanded in PDF, previously closed `<details>` restored after closing print preview).
5. **Full Regression Gate:**
   - `npm --prefix extension test` passes 100% with `0` failures and `0` skipped tests.

### Non-Functional
- Zero `@media (prefers-color-scheme: dark)` across all `dist/**/*.css`.
- Zero `innerHTML` across all `extension/src/**/*.js` outside `discharge-autofill-engine.js`.
- Zero `classList` in `popup.js`, `<= 6` static ES modules, `< 500 KB` raw source closure.
- Zero real PII, CCCD, BHXH, or live JWT tokens in any `v5.19` source, test, or doc file.

---

## 4. How to Implement

1. Update `extension/scripts/build.mjs` with the `src/guide/*` build targets, copy step, `sizes` entries, and `validateDistBundle()` existence checks.
2. Run `npm --prefix extension test` to confirm every impacted legacy test (starting with `v510-phase-02` Test 3).
3. Apply minimal accurate reconciliations to `extension/test/v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs` (and any other impacted suite).
4. Run `npm --prefix extension run build` to rebuild `extension/dist/` cleanly.
5. Create `docs/CHECKLIST-v519-user-guide-and-ux.md`.
6. Create `extension/test/v519-phase-04-e2e-dist-and-static-audit.test.mjs`.
7. Run `npm --prefix extension test` and verify 100% pass (0 failures, 0 skipped).
8. Update `plans/261226-1235-v519-user-guide-and-ux/plan.md` and phase statuses to completed once verification passes.

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Modify | `extension/scripts/build.mjs` | Bundle/copy `src/guide/*` and validate presence + CSP in `validateDistBundle()` |
| Modify | `extension/test/v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs` | Reconcile Test 3 to 3-key batched `loadPopupLocalPreferences()` contract |
| Modify | `extension/dist/` (generated by `esbuild`) | Rebuilt production MV3 bundle including `dist/src/guide/` |
| Create | `docs/CHECKLIST-v519-user-guide-and-ux.md` | Dual-origin manual Chrome QA checklist for `v5.19` |
| Create | `extension/test/v519-phase-04-e2e-dist-and-static-audit.test.mjs` | Single comprehensive E2E + dist + static security/purity/budget audit suite |

---

## 6. Dependencies

- Phases 01, 02, and 03 completed.
- Locked `esbuild ^0.25.12` already declared in `extension/package.json`.

---

## 7. Constraints

- Keep `extension/manifest.json` unchanged (exact 4 permissions, 4 host origins, and `src/guide/*` excluded from `web_accessible_resources`).
- Never weaken legacy test assertions on `innerHTML`, `classList`, CSP, token isolation, single-IPC batching, or `popup.js` budget (`<= 6` static ES modules, `< 500 KB` raw closure).
- Do not add any external runtime dependency to `extension/package.json`.

---

## 8. Acceptance Criteria

1. `npm --prefix extension run build` succeeds and `validateDistBundle()` validates `dist/src/guide/{guide.html,guide.css,guide.js}` alongside all existing manifest targets.
2. `dist/manifest.json` retains the exact 4 permissions, 4 host origins, and does not expose `src/guide/*` in `web_accessible_resources`.
3. All legacy suites plus all 4 `v5.19` test suites pass 100% (0 failures, 0 skipped).
4. `docs/CHECKLIST-v519-user-guide-and-ux.md` covers both HIS mirror origins and Chrome Print/PDF verification.
5. Static audit confirms zero `innerHTML`/`classList` in `popup.js`, zero `innerHTML` across `src/` (except `discharge-autofill-engine.js`), `<= 6` static ES modules / `< 500 KB` raw closure, pure `src/shared/*` + `src/guide/guide-search.js`, strict `ui-helpers.js` import boundary, zero dark-mode CSS across `dist/**/*.css`, and zero real JWT/PII leakage.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v519-phase-04-e2e-dist-and-static-audit.test.mjs`
- **Required Verification Coverage (`node:test` + `node:assert/strict`):**
  1. **End-to-end user flow replay:** fresh popup shows `#guide-onboarding-banner` -> clicking `Xem` calls `tabs.create({ url: ".../src/guide/guide.html#quickstart" })` and persists `guideHintDismissed: true` -> reopening popup keeps banner hidden -> auth error banner deep-link opens `#troubleshoot-session` and `initGuidePage()` auto-opens the `#troubleshoot-session` `<details>` -> searching `"bom xi mang"` and `"p036"` filters matching blocks accurately -> `beforeprint`/`afterprint` expands and restores closed `<details>`.
  2. **Production `extension/dist/` bundle integrity:** runs `validateDistBundle(DIST_DIR)`, verifies `dist/manifest.json` permissions/origins and that `web_accessible_resources` does NOT expose `src/guide/*`, confirms `dist/src/guide/guide.{html,css,js}` exist and contain key `v5.19` symbols (all 11 form codes, `#troubleshoot-session`, search/print wiring), and confirms zero `prefers-color-scheme: dark` across all `dist/**/*.css`.
  3. **Static security, purity, budget & PII audit:** `popup.js` static closure `<= 6` ES modules and `< 500 KB` raw bytes, zero `classList` in `popup.js`, zero `innerHTML` across all `extension/src/**/*.js` outside `discharge-autofill-engine.js`, pure `src/shared/*` and `src/guide/guide-search.js` (zero `window`/`document`/`chrome.*`/`.toISOString()`), strict `ui-helpers.js` import boundary (`./constants.js` and `./url-parser.js` only), `docs/CHECKLIST-v519-user-guide-and-ux.md` covers both origins and Print/PDF QA, and zero real JWT/PII patterns across all `v5.19` files.
