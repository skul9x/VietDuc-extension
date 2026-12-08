# Phase 03: Production `esbuild` Bundle, Dual-Origin E2E Replay & Static Audit

**Status:** ✅ Completed  
**Dependencies:** Phase 01 and Phase 02 completed (all runtime source, manifest, 34 legacy tests, and 12 active checklists reconciled)  
**Single Verification Test:** `extension/test/v511-phase-03-dist-e2e-and-static-audit.test.mjs`

---

## 1. Objective

Produce and validate the updated MV3 `esbuild` production bundle (`extension/dist/`) configured for `https://his.vduh.org`, publish the v5.11 manual QA verification checklist (`docs/CHECKLIST-v511-his-vduh-domain-verification.md`), and execute a full dual-origin E2E replay (`http://10.212.1.100:2320` → `:2301` and `https://his.vduh.org` → `https://his.vduh.org`) alongside a production bundle and static security audit.

---

## 2. Scope

**In Scope:**
- Regenerating `extension/dist/` via `npm --prefix extension run build` (`extension/scripts/build.mjs`)
- Creating `docs/CHECKLIST-v511-his-vduh-domain-verification.md`
- Creating `extension/test/v511-phase-03-dist-e2e-and-static-audit.test.mjs`
- Executing full regression verification (`npm --prefix extension run build` and `npm --prefix extension test`)

**Out of Scope:**
- Any new clinical features, Popup UI changes, or changes to `extension/scripts/build.mjs` (unless an unexpected validation failure requires re-planning)

---

## 3. Requirements

### Functional
1. **Production MV3 Bundle Generation & Integrity (`extension/dist/`):**
   - `npm --prefix extension run build` exits `0` and `validateDistBundle()` passes on `extension/dist/`.
   - Built `extension/dist/manifest.json` declares `https://his.vduh.org/*` in `host_permissions`, `content_scripts[0].matches`, and `web_accessible_resources[0].matches` with zero `his.vdug.org`.
   - Bundled `extension/dist/src/background/service-worker.js` and `extension/dist/src/popup/popup.js` contain `https://his.vduh.org` and zero `/vdug/i` matches across all emitted `.js`, `.json`, and `.html` bundle files.
2. **Dual-Origin Service Worker E2E & Clipboard Parity:**
   - Concurrent Service Worker sessions for `http://10.212.1.100:2320` (API `:2301`) and `https://his.vduh.org` (same-origin API `https://his.vduh.org`) route requests strictly to their respective `apiOrigin`, isolate Bearer tokens and session catalogs, reject `https://his.vdug.org` senders, and preserve HTTPS `navigator.clipboard.writeText` vs HTTP `document.execCommand("copy")` clipboard parity.
3. **v5.11 Manual QA Checklist (`docs/CHECKLIST-v511-his-vduh-domain-verification.md`):**
   - Document step-by-step live Chrome verification: reloading `extension/dist/` in `chrome://extensions`, confirming `https://his.vduh.org/api/his/v1/*` requests in DevTools Network, verifying Popup origin chip `his.vduh.org` + `Đã kết nối HIS`, verifying parallel 2-tab isolation (`10.212.1.100:2320` + `his.vduh.org`), verifying HTTPS address clipboard copy, and confirming `https://his.vdug.org` is no longer matched.

### Non-Functional
- Maintain `.gitignore` coverage (`extension/dist/` and `extension/node_modules/` remain gitignored).
- Preserve strict MV3 CSP compliance in `extension/dist/` (`no eval`, `no new Function`, no inline `<script>`, no inline event handlers, no dynamic `import()` in `dist/src/background/service-worker.js`).
- Isolate test builds inside `fs.mkdtempSync` with `finally` cleanup so running tests never mutates or races with `extension/dist/`.

---

## 4. How to Implement

1. Run `npm --prefix extension run build` to rebuild `extension/dist/` from the updated `extension/manifest.json` and `extension/src/`.
2. Author `docs/CHECKLIST-v511-his-vduh-domain-verification.md` matching the existing checklist structure (`docs/CHECKLIST-v510-performance-verification.md`, `docs/CHECKLIST-v59-cement-preop-and-popup-only.md`) with a two-column sign-off matrix for `http://10.212.1.100:2320` and `https://his.vduh.org`.
3. Create `extension/test/v511-phase-03-dist-e2e-and-static-audit.test.mjs` importing `buildExtension` & `validateDistBundle` from `../scripts/build.mjs`, `createMessageHandler` & `captureBearerFromHeaders` from `../src/background/his-api-service.js`, `copyTextToClipboard` from `../src/content/clipboard.js`, and shared constants/parsers.
4. Run `npm --prefix extension run build` and `npm --prefix extension test`, verifying 100% pass (0 failures, 0 skipped across all 75 suites: 72 existing + 3 new v5.11 suites).

---

## 5. Files to Create/Modify

- **Regenerate (gitignored):** `extension/dist/**` (via `npm --prefix extension run build`)
- **Create:** `docs/CHECKLIST-v511-his-vduh-domain-verification.md` — Manual Chrome QA verification checklist for `https://his.vduh.org` and LAN `:2320`.
- **Create:** `extension/test/v511-phase-03-dist-e2e-and-static-audit.test.mjs` — Production bundle integrity, dual-origin E2E replay, clipboard parity, and static audit test suite.

---

## 6. Dependencies

- Phase 01 and Phase 02 completed.

---

## 7. Constraints

- Keep `extension/dist/` and `extension/node_modules/` gitignored in `.gitignore`.
- Do **not** weaken or bypass any check inside `validateDistBundle()` in `extension/scripts/build.mjs`.
- Test builds in `v511-phase-03-dist-e2e-and-static-audit.test.mjs` must write to a temporary directory (`os.tmpdir()`) and clean it up in a `finally` block.

---

## 8. Acceptance Criteria

- [x] `npm --prefix extension run build` succeeds and emits `extension/dist/` with `https://his.vduh.org` and zero `vdug`.
- [x] `extension/test/v511-phase-03-dist-e2e-and-static-audit.test.mjs` passes 100%.
- [ ] Full `npm --prefix extension test` passes 100% across all suites (0 failures, 0 skipped). *(Not executed in this turn due to Step 4 single-file test constraint; Phase 03 comprehensive suite verified 4/4 passing.)*
- [x] `docs/CHECKLIST-v511-his-vduh-domain-verification.md` exists and passes all checklist assertions.

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v511-phase-03-dist-e2e-and-static-audit.test.mjs`

Concrete test cases:
1. **Production `esbuild` Bundle Audit (`buildExtension` + `validateDistBundle` in isolated temp directory):** Builds into a temporary directory, asserts `validateDistBundle(tmpOutDir)` succeeds, verifies built `manifest.json` declares `https://his.vduh.org/*` in `host_permissions`, `content_scripts[0].matches`, and `web_accessible_resources[0].matches`, verifies `service-worker.js` and `popup.js` contain `https://his.vduh.org`, and scans every `.js`, `.json`, and `.html` file in the bundle to assert zero `/vdug/i` matches.
2. **Dual-Origin Service Worker E2E Replay (`10.212.1.100:2320/:2301` vs `https://his.vduh.org`):** Simulates concurrent sessions on both origins with distinct JWTs through `captureBearerFromHeaders` + `createMessageHandler` (`GET_AUTH_STATUS`, `GET_SURGERY_INFO`, `GET_PATIENT_ADDRESS`, `GET_COVER_SHEET_STATUS`, `GET_REFERRAL_STATUS`), asserting every `vduh` request hits `https://his.vduh.org/api/his/v1/*`, every LAN request hits `http://10.212.1.100:2301/api/his/v1/*`, `clearBearerToken` on one origin leaves the other intact, and messages from `https://his.vdug.org` fail closed as unauthorized.
3. **HTTPS vs HTTP Clipboard Context Parity:** Verifies `copyTextToClipboard` calls `navigator.clipboard.writeText` when `win.isSecureContext === true` (`https://his.vduh.org`) and falls back to `document.execCommand("copy")` when `win.isSecureContext === false` (`http://10.212.1.100:2320`).
4. **QA Checklist & Static Hygiene Audit:** Verifies `docs/CHECKLIST-v511-his-vduh-domain-verification.md` exists, exceeds 500 bytes, references `10.212.1.100:2320`, `https://his.vduh.org`, `chrome://extensions`, and DevTools Network API verification, and confirms `.gitignore` retains `extension/dist/` and `extension/node_modules/`.
