# Phase 05: Legacy Reconciliation, `esbuild` Bundle, Static Audit & QA

**Status:** ✅ Completed  
**Wave:** Release Gate (Post-Wave 2A–2D Integration, Reconciliation, Build & QA)  
**Covers:** Legacy test reconciliation, full regression suite verification, `extension/dist/` bundle validation, tightened static security/architecture audit, and dual-origin manual QA checklist

---

## 1. Objective

Integrate and validate Waves 2A–2D into a production-ready `v5.16` Chrome MV3 build by reconciling all legacy test expectations affected by confirmed decisions **D1–D5**, rebuilding and validating `extension/dist/` via `esbuild`, proving a 100% pass rate across all unit, integration, and `dist` E2E test suites with zero skipped assertions, enforcing tightened bundle/purity invariants, and publishing a dual-origin manual QA checklist.

---

## 2. Scope

**In Scope:**
- Reconciling impacted legacy test files in `extension/test/` (`v510-phase-01`, `v510-phase-02`, `v510-phase-03`, `v513-phase-03`, `v514-phase-02`, `v514-phase-03`, `v514-phase-04`, `v56-phase-01`, `v56-phase-04`, `v511-phase-01`, `v515-phase-01`, `v515-phase-02`, `v59-phase-03`, `v52-phase-02` where applicable).
- Rebuilding `extension/dist/` via `npm --prefix extension run build` and running `validateDistBundle()`.
- Running the full regression suite `npm --prefix extension test` (zero failures, zero skipped tests).
- Publishing `docs/CHECKLIST-v516-group2-perf-and-cross-origin-sync.md`.
- Creating `extension/test/v516-phase-05-e2e-dist-and-static-audit.test.mjs`.

**Out of Scope:**
- Implementing any Group 3 (`fix.md`) or `PERF-035` items.
- Adding external runtime dependencies or modifying `extension/manifest.json` permissions/origins.

---

## 3. Requirements

### Functional
1. **Legacy Test Reconciliation (Without Weakening Invariants):**
   - **`PERF-001` & `PERF-026` (`D1`, `D2`):** Reconcile `v510-phase-01-backend-perf-and-caching.test.mjs` for parallel read wave ordering, `201`-first Mục A query preference, 1-IPC TTL overwrite, coalesced 401 eviction, and `403` non-eviction; reconcile `v514-phase-02-p205-l2-batch-and-clinic-service.test.mjs` for non-blocking L1 sign `addP205L2QueueItem(..., { skipEnrichment: true })` behavior (`enqueuedL2` / `queueLength`) alongside `SYNC-001`/`SYNC-002`.
   - **`PERF-022` & `PERF-023`:** Tighten `v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs` to assert `popup.js <= 6` static modules (`< 240 KB` raw source target, strictly `< 260 KB`, zero `discharge-domain.js` or `his-parser.js`), strict `ui-helpers.js` purity (`constants.js` + `url-parser.js` only), and `===` identity for the 4 moved normalizer/formatter helpers; reconcile any `v510-phase-03` or `v513-phase-03` expectations tied to hidden Settings `<option>` rendering or redundant Mục A draft writes.
   - **`PERF-018`:** Reconcile `v59-phase-03-popup-cement-and-headless-content.test.mjs` / `v52-phase-02` if they assert upfront `loadDischargeSettings()` or `storage.onChanged` registration during idle `initContentApp()`.
   - **`SYNC-001` & `SYNC-002` (`D4`, `D5`):** Reconcile `v514-phase-02`, `v514-phase-03`, `v514-phase-04`, and `v515-phase-01` tests that previously asserted P205 Level-2 queue separation between LAN and VDUH to assert shared Viet Duc workflow queue + scoped `hisP205SignedCache::vduh-his` + strict `hisBearerToken::*` isolation, while retaining all `===` re-export identity checks (`PERF-017`).
   - **`SYNC-003` (`D4`):** Reconcile `v56-phase-01`, `v56-phase-04`, `v511-phase-01`, and `v515-phase-02` `buildPreopSessionKey()` assertions to reflect `"vduh-his"` scope for Viet Duc origins while verifying custom-origin isolation, 24h TTL, LRU-100 cap, and per-key locks remain enforced.

2. **Production `esbuild` Bundle Build & Verification:**
   - Execute `npm --prefix extension run build` and verify `validateDistBundle()` succeeds on `extension/dist/`.
   - Verify `extension/src/content/content-main.js` uses static string-literal relative dynamic `import()` paths (no `chrome.runtime.getURL(...)` for bundled chunks) so all dynamically split content chunks (from `content-main.js` lazy `discharge-domain.js` / `discharge-settings.js` and `consultation-autofill-domain.js`) are emitted inside `dist/src/content/` and matched by `manifest.json`'s `src/content/*.js` `web_accessible_resources` rule.
   - Verify `dist/src/background/service-worker.js` contains zero dynamic `import()` and zero external relative imports.

3. **Dual-Origin Manual QA Checklist:**
   - Publish `docs/CHECKLIST-v516-group2-perf-and-cross-origin-sync.md` detailing live verification steps on both `http://10.212.1.100:2320` and `https://his.vduh.org` covering:
     - **Wave 2A:** DevTools Network parallel waterfalls, Mục A `201`-first requests, `403` keeping active session vs `401` evicting token/cache.
     - **Wave 2B:** Idle HIS tab zero `storage.local` reads / zero `storage.onChanged` wakeups, smooth Consultation/Discharge autofill without reflow jank, smaller consultation lazy chunk.
     - **Wave 2C:** Fast Popup open (deferred Settings options), bounded 1-char staff search in Settings, zero no-op Mục A writes, and exact clinical signing payload parity.
     - **Wave 2D:** Cross-origin continuity between `10.212.1.100:2320` and `his.vduh.org` for **DS chờ ký Chủ tọa (P205 C2)**, `"Đã lưu DS"`, remembered L1/L2 signed status + Server Truth override, and **Pre-op pipeline stages**, while confirming Bearer Tokens remain origin-isolated.

### Non-Functional
- `npm --prefix extension test` achieves 100% pass across all suites with 0 failures and 0 skipped tests.
- Programmatically verify every tightened `v5.16` static security and bundle-budget invariant.

---

## 4. How to Implement

1. **Audit & Reconcile Legacy Suites:**
   - Run `npm --prefix extension test` after Phases 01–04 to identify every legacy assertion impacted solely by confirmed decisions D1–D5 (expected list enumerated in Section 3.1).
   - Update only those assertions whose contracts intentionally evolved in `v5.16` (parallelized read ordering, `403` non-eviction, lazy idle content boot, `popup.js <= 6` static modules, shared Viet Duc P205 queue/Pre-op scope), keeping every security, error-handling, and token-isolation assertion intact.

2. **Rebuild & Inspect `extension/dist/`:**
   - Run `npm --prefix extension run build` (`extension/scripts/build.mjs`).
   - Verify `validateDistBundle()` passes and inspect `dist/src/popup/popup.js`, `dist/src/content/`, and `dist/src/background/service-worker.js` sizes and chunk coverage.

3. **Create Phase 05 Verification Suite & Manual QA Checklist:**
   - Author `extension/test/v516-phase-05-e2e-dist-and-static-audit.test.mjs` covering integrated cross-wave E2E flows, `dist/` bundle validation, and tightened static security/architecture invariants.
   - Author `docs/CHECKLIST-v516-group2-perf-and-cross-origin-sync.md` using strictly anonymized IDs (zero PII/JWTs).
   - Re-run `npm --prefix extension run build` and `npm --prefix extension test` as the final release gate.

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Modify | Impacted legacy tests in `extension/test/` | Reconcile assertions aligned with D1–D5 (`v510`, `v511`, `v513`, `v514`, `v515`, `v56`, `v59`, `v52` as needed) |
| Modify | `extension/dist/` (generated via build script) | Rebuild production MV3 bundle |
| Create | `docs/CHECKLIST-v516-group2-perf-and-cross-origin-sync.md` | Dual-origin live QA checklist for Waves 2A–2D |
| Create | `extension/test/v516-phase-05-e2e-dist-and-static-audit.test.mjs` | Final E2E, `dist/` validation, and static security/architecture audit suite |

---

## 6. Dependencies

- Phases 01, 02, 03, and 04 completed and passing.
- `extension/scripts/build.mjs` and installed `esbuild` devDependency.

---

## 7. Constraints

- Zero patient PII, real clinician tokens, or secrets in test fixtures or QA docs.
- Never weaken security invariants, MV3 CSP checks, or token isolation assertions during test reconciliation.
- Keep `extension/manifest.json` unchanged (`["activeTab", "storage", "webRequest", "clipboardWrite"]` and exact 4 host origins).

---

## 8. Acceptance Criteria

1. `npm --prefix extension run build` succeeds and `validateDistBundle()` passes cleanly on `extension/dist/`.
2. `npm --prefix extension test` passes 100% across all legacy suites and all five `v516-phase-*` suites with **0 failures** and **0 skipped assertions**.
3. Static audit confirms: `popup.js <= 6` static modules (`< 240 KB` raw source target, strictly `< 260 KB`), `ui-helpers.js` deps strictly `constants.js` + `url-parser.js`, consultation content chunk excludes `cover-sheet-domain.js` and `ui-helpers.js`, idle `content-main.js` excludes `discharge-domain.js` and `discharge-settings.js` (with zero top-level `Intl.DateTimeFormat` in `content-main.js` and `consultation-autofill-domain.js` and static relative dynamic `import()` literals for `esbuild` splitting), scoped `hisP205SignedCache::vduh-his` + strict `hisBearerToken::*` isolation, zero `classList`, zero `innerHTML` outside `discharge-autofill-engine.js`, zero `unload`/`beforeunload` in `content/`, zero `window`/`document`/`chrome.*` in `shared/`, and exact `manifest.json` permissions/origins.
4. `docs/CHECKLIST-v516-group2-perf-and-cross-origin-sync.md` is complete and accurate for both `http://10.212.1.100:2320` and `https://his.vduh.org`.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v516-phase-05-e2e-dist-and-static-audit.test.mjs`
- **Required Verification Coverage (Node.js `node:test` & `node:assert/strict`):**
  - **Cross-Wave E2E Scenario:** Simulate an integrated clinician workflow across `http://10.212.1.100:2320` and `https://his.vduh.org`: idle HIS page zero-IPC load → parallelized clinical read/signing + `403` non-eviction → slim Popup Mục A/Settings behavior → L1 sign & P205 L2 enqueue + Pre-op `CARE_CREATED` on LAN → seamless queue `"Đã lưu DS"`, remembered signed status + Server Truth reconciliation, and Pre-op `ENEMA_ORDERED` continuation on `his.vduh.org` with strict per-origin token isolation.
  - **Production `dist/` Validation:** Invoke `buildExtension()` / `validateDistBundle()` on `extension/dist/`, assert zero CSP violations (`eval`, `new Function`, inline `<script>`/handlers), zero SW dynamic `import()`, static relative `import()` literals in `content-main.js` yielding full `web_accessible_resources` coverage for all content chunks under `dist/src/content/`, and verify `dist/src/popup/popup.js` and idle `dist/src/content/content-main.js` exclude trimmed modules.
  - **Tightened Static Security & Architecture Audit:** Assert `popup.js <= 6` static modules (`< 240 KB` target, `< 260 KB` ceiling), `ui-helpers.js` allowed deps strictly `constants.js` + `url-parser.js`, `consultation-autofill-engine.js` closure excludes `cover-sheet-domain.js` and `ui-helpers.js`, `content-main.js` static closure excludes `discharge-domain.js` and `discharge-settings.js`, zero top-level `Intl.DateTimeFormat` in `content-main.js` and `consultation-autofill-domain.js`, scoped `hisP205SignedCache::vduh-his` alongside strict per-origin `hisBearerToken::*` isolation, zero `classList`, zero `innerHTML` outside `discharge-autofill-engine.js`, zero `window`/`document`/`chrome.*` in `shared/*`, zero runtime dependencies in `extension/package.json`, and exact 4 permissions + 4 host origins in `extension/manifest.json`.
