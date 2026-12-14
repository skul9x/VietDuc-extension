# Phase 04: Legacy Reconciliation, `esbuild` Bundle, Static Audit & Dual-Origin QA

**Status:** ✅ Completed  
**Wave:** Release Gate (Post-Wave 1A & 1B Integration, Build & QA)  
**Covers:** Dev tooling prerequisite (`esbuild`), legacy test reconciliation, full regression pass, `extension/dist/` build validation, static security/architecture audit, and dual-origin QA checklist

---

## 1. Objective

Complete and validate `v5.15` for production Chrome installation by ensuring `esbuild` is installed in the local/CI build environment, reconciling any legacy test assertions impacted by the confirmed `v5.15` lazy Tab 2 contract, rebuilding and verifying `extension/dist/` against MV3 CSP and bundle budgets, and publishing a dual-origin manual QA checklist.

---

## 2. Scope

**In Scope:**
- Installing locked devDependencies (`esbuild`) via `npm --prefix extension ci` without adding runtime dependencies.
- Auditing and reconciling impacted legacy tests in `extension/test/` (specifically checking `v514-phase-03-popup-p205-l2-queue-and-clinic-ui.test.mjs`, `v513-phase-03-popup-muc-a-ui-and-drafts.test.mjs`, and `v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs` for expectations tied to eager Tab 1 P205 queue or Mục A draft reads).
- Rebuilding `extension/dist/` via `npm --prefix extension run build` and verifying `validateDistBundle()`.
- Creating `docs/CHECKLIST-v515-group1-reliability-and-perf-fixes.md`.
- Creating `extension/test/v515-phase-04-e2e-dist-and-static-audit.test.mjs`.

**Out of Scope:**
- Implementing any Group 2, Group 3, or `PERF-035` items from `fix.md`.
- Modifying clinical business rules or HIS API payload schemas beyond genuine regressions uncovered during full suite verification.

---

## 3. Requirements

### Functional
1. **Dev Tooling Prerequisite (`esbuild`) & Full Test Suite Pass:**
   - Ensure `extension/node_modules/esbuild` is installed via `npm --prefix extension ci` so all previously failing `dist` suites (`v510-phase-04`, `v511-phase-03`, `v512-phase-04`, `v513-phase-04`, `v514-phase-04`) execute cleanly.
   - Verify the complete `npm --prefix extension test` run passes 100% with 0 failures and 0 skipped assertions.

2. **Legacy Test Reconciliation:**
   - Reconcile legacy assertions in `v514-phase-03-popup-p205-l2-queue-and-clinic-ui.test.mjs` and `v513-phase-03-popup-muc-a-ui-and-drafts.test.mjs` (and any other affected suite) where tests previously expected Tab 1 startup to invoke `GET_P205_L2_QUEUE_STATE` or read `MUC_A_DRAFTS` eagerly, updating them to reflect the confirmed lazy Tab 2 contract without weakening any auth-guard, error-handling, or functional assertions.

3. **Production Bundle Build & Validation:**
   - Execute `npm --prefix extension run build` (`extension/scripts/build.mjs`) and confirm `validateDistBundle()` passes on `extension/dist/`, verifying manifest entry points, `web_accessible_resources` coverage, zero dynamic `import()` inside `dist/src/background/service-worker.js`, and zero CSP violations (`eval`, `new Function`, inline scripts).

4. **Dual-Origin Manual QA Checklist:**
   - Publish `docs/CHECKLIST-v515-group1-reliability-and-perf-fixes.md` covering live verification on both `http://10.212.1.100:2320` and `https://his.vduh.org`, explicitly documenting step-by-step verification for:
     - **Popup Lazy Hydration & Address Timing (`PERF-005`, `PERF-009`):** Tab 1 opens with zero Tab 2 requests; rapid Tab 1→Tab 2 switch hydrates Tab 2 cleanly; patient address loads in parallel on Tab 2.
     - **Mục A Draft Teardown & P205 List Stability (`PERF-028`, `PERF-006`):** Typing in Mục A and closing popup immediately preserves the draft; batch signing updates P205 queue status without losing scroll position or button focus.
     - **Service Worker Termination & 401 Eviction (`PERF-007`, `PERF-008`, `PERF-025`):** Terminating SW via `chrome://serviceworker-internals` (with SW DevTools **closed**) and forcing a 401 cleanly clears cached catalogs across restarts; multi-patient Pre-op operations do not stall each other.
     - **Content Polling, Closed Modal & `bfcache` (`PERF-003`, `PERF-020`, `PERF-021`):** Fast read-only dropdown misses, closing Consultation modal during conflict prompt aborts immediately, and Chrome DevTools **Application → Back/forward cache** test confirms Popup autofill still responds after Back/Forward navigation.

### Non-Functional
- **Static Security & Architecture Audit:** Programmatically verify all hard invariants across `extension/src/`, `extension/manifest.json`, and `extension/dist/`:
  - `popup.js` static import closure `<= 8` modules and `< 260 KB` raw source.
  - Zero `classList` and zero `innerHTML` in `popup.js`; zero `innerHTML` outside `discharge-autofill-engine.js`.
  - Zero `window`/`document`/`chrome.*` in `extension/src/shared/*`.
  - Zero `unload`/`beforeunload` listeners across `extension/src/content/*`.
  - Zero external runtime dependencies in `extension/package.json`; exact 4 permissions (`["activeTab", "storage", "webRequest", "clipboardWrite"]`) and exact 4 host origins in `extension/manifest.json`.

---

## 4. Constraints

- No secrets, JWTs, or patient PII in test fixtures or QA documentation.
- Do not relax any existing architectural budget or security assertions during legacy test reconciliation.
- Do not bundle or commit `extension/node_modules/` if `.gitignore` excludes it (verify `.gitignore` hygiene).

---

## 5. Dependencies

- Phases 01, 02, and 03 completed and passing.
- `extension/package-lock.json` and `extension/scripts/build.mjs` (`buildExtension`, `validateDistBundle`).

---

## 6. Acceptance Criteria

1. `npm --prefix extension run build` succeeds and `validateDistBundle()` passes cleanly on `extension/dist/`.
2. `npm --prefix extension test` passes 100% across all legacy suites and all four `v515-phase-*` suites with 0 failures and 0 skipped tests.
3. All hard static security, bundle-budget, and MV3 manifest invariants pass programmatically.
4. `docs/CHECKLIST-v515-group1-reliability-and-perf-fixes.md` is published with complete dual-origin QA steps.

---

## 7. Comprehensive File-Based Test

- **Test File:** `extension/test/v515-phase-04-e2e-dist-and-static-audit.test.mjs`
- **Required Verification Coverage (Node.js `node:test` & `node:assert/strict`):**
  - Integrated cross-layer E2E scenarios verifying Wave 1A + Wave 1B interactions (lazy Tab 2 popup + fast Mục A draft close, cold-restarted SW 401 eviction across origins + Pre-op multi-patient concurrency, and content `bfcache` restore + closed-modal abort).
  - Production build & bundle verification invoking `buildExtension()` / `validateDistBundle()` against `extension/dist/` and asserting strict CSP compliance (`0` `eval`, `0` `new Function`, `0` inline scripts, zero dynamic `import()` in SW).
  - Programmatic static audit enforcing `popup.js <= 8` static modules and `< 260 KB` raw closure size, zero `classList`, zero `innerHTML` outside `discharge-autofill-engine.js`, zero `unload`/`beforeunload` in `content/`, zero `window`/`document`/`chrome.*` in `shared/`, `0` runtime dependencies in `package.json`, and exact `manifest.json` permissions/origins.
