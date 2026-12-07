# Phase 04: MV3 esbuild Production Bundle, Reconciliation & E2E Audit

**Status:** ✅ Completed  
**Dependencies:** Phases 01, 02, and 03 completed  
**Single Verification Test:** `extension/test/v510-phase-04-esbuild-e2e-and-perf-audit.test.mjs`

---

## 1. Objective

Implement the Chrome MV3 `esbuild` production build pipeline (`npm run build` → `extension/dist/`, `AUD-003` Layer 2) obeying context-specific formats and strict `no-eval` CSP, update `.gitignore` for build/node artifacts, reconcile any legacy tests impacted by `v5.10` optimizations, verify combined dual-origin E2E performance invariants, pass the entire `npm --prefix extension test` suite, and publish `docs/CHECKLIST-v510-performance-verification.md`.

---

## 2. Scope

**In Scope:**
- `extension/package.json` (add `"devDependencies": { "esbuild": "^0.25.0" }` and `"build": "node ./scripts/build.mjs"`; keep `"dependencies"` absent)
- `extension/scripts/build.mjs` (**New:** programmatic 4-target MV3 `esbuild` script + static asset copy + metafile size report + post-build CSP/manifest validator)
- `.gitignore` (ignore `extension/dist/` and `extension/node_modules/`)
- Legacy test reconciliation (`extension/test/v53-phase-04-e2e-verification.test.mjs` and any other suite affected by `v5.10` `ra_vien` lazy `Chuyển tuyến` or Pre-Op parallelization)
- `docs/CHECKLIST-v510-performance-verification.md` (**New:** live Chrome DevTools & HIS profiling verification checklist)
- `extension/test/v510-phase-04-esbuild-e2e-and-perf-audit.test.mjs`

**Out of Scope:**
- New clinical features or manifest permission additions
- Modifying `extension/src/` logic unless a bug is uncovered during full-suite reconciliation

---

## 3. Requirements

### Functional
1. **`esbuild` MV3 Build Pipeline (`extension/package.json` + `extension/scripts/build.mjs` — `AUD-003` Layer 2):**
   - Install `esbuild` strictly inside `devDependencies` (zero runtime `dependencies`).
   - Export `buildExtension({ outDir, minify, writeMetafile } = {})` and `validateDistBundle(outDir)` from `extension/scripts/build.mjs`, and invoke `buildExtension()` when executed as CLI (`npm run build`).
   - Produce a self-contained, loadable unpacked/zippable MV3 package in `extension/dist/`:
     - **Service Worker (`dist/src/background/service-worker.js`):** `bundle: true`, `format: "esm"`, **`splitting: false`**, `minify: true`, `target: ["chrome112"]`, `sourcemap: false` → **1 single self-contained JS file** (consolidating 16 V8 code cache entries into 1, with 0 dynamic `import(` and 0 external relative imports).
     - **Popup (`dist/src/popup/popup.js` + `dist/src/popup/popup.css`):** `bundle: true`, `format: "esm"`, `splitting: false`, `minify: true` (JS & CSS).
     - **Content Loader (`dist/src/content/content.js`):** `bundle: true`, **`format: "iife"`**, `splitting: false`, `minify: true`.
     - **Headless Content Bridge + Lazy Autofill (`dist/src/content/content-main.js` + flat chunks):** `bundle: true`, `format: "esm"`, **`splitting: true`**, `chunkNames: "[name]-[hash]"`, `outdir: path.join(outDir, "src/content")`, `minify: true` — keeping dynamic `import()` chunks flat inside `dist/src/content/` so `manifest.json` `web_accessible_resources: ["src/content/*.js"]` matches verbatim with zero manifest edits.
     - **Static Assets:** Copy `extension/manifest.json`, `extension/src/popup/popup.html`, and `extension/public/icons/*` cleanly into `dist/`.
   - Post-build validator (`validateDistBundle(outDir)`):
     - Confirm every file referenced by `dist/manifest.json` (`service_worker`, `content_scripts[].js`, `action.default_popup`, `icons`) exists.
     - Confirm all `.js` files inside `dist/src/content/` match `web_accessible_resources` (`src/content/*.js`).
     - Scan all `.js` and `.html` files in `dist/` to enforce strict MV3 CSP: `0 eval(`, `0 new Function(`, `0 inline <script>`, and `0 dynamic import(` inside `dist/src/background/service-worker.js`.

2. **Git Hygiene & Legacy Test Reconciliation:**
   - Add `extension/dist/` and `extension/node_modules/` to root `.gitignore` without removing any existing entries.
   - Reconcile any legacy tests whose strict call-order or `ra_vien` mode-toggle assertions were affected by Phase 01–03 optimizations (specifically inspecting `extension/test/v53-phase-04-e2e-verification.test.mjs` around lines 716–728 and `extension/test/v56-phase-04-e2e-and-static-audit.test.mjs` around line 1055) while preserving 100% of clinical, security, and idempotency invariants.
   - Run full `npm --prefix extension test` (`0` failed, `0` skipped) and `npm --prefix extension run build`.

3. **Live Profiling & QA Checklist (`docs/CHECKLIST-v510-performance-verification.md`):**
   - Document exact Chrome DevTools profiling steps (loading `extension/dist/`, SW cold-start single-file verification, Popup Inspect Performance flame chart on Consultation vs Discharge routes, Settings 2,000-staff interaction INP, and WAN `his.vdug.org` `runPreopCement` RTT waterfall check).

### Non-Functional
- Keep `extension/src/` runnable directly in Node `v22` and Chrome dev unpacked mode without requiring `npm run build` for tests.
- Ensure `extension/dist/` is strictly smaller (>55% reduction vs raw `470.8 KB` SW + `335.9 KB` Popup source graphs).

---

## 4. How to Implement

1. **Update `.gitignore` & `extension/package.json`:**
   - Append `extension/dist/` and `extension/node_modules/` to `/home/skul9x/Desktop/Code/VietDuc-extension-main/.gitignore`.
   - Update `extension/package.json` to add `"build": "node ./scripts/build.mjs"` inside `"scripts"` and `"devDependencies": { "esbuild": "^0.25.0" }`, then install `esbuild` inside `extension/` (`npm --prefix extension install --save-dev esbuild`) ONLY during Phase 04 implementation.

2. **Create `extension/scripts/build.mjs`:**
   - Resolve `EXTENSION_ROOT = path.resolve(import.meta.dirname, "..")`.
   - Implement `buildExtension({ outDir = path.join(EXTENSION_ROOT, "dist"), minify = true, writeMetafile = false } = {})`:
     - Clean `outDir` via `fs.rmSync(outDir, { recursive: true, force: true })` and `fs.mkdirSync(outDir, { recursive: true })`.
     - Shared base options: `platform: "browser"`, `target: ["chrome112"]`, `sourcemap: false`, `legalComments: "none"`, `treeShaking: true`, `metafile: true`, `minify`.
     - Build targets:
       1. `esbuild.build({ ...base, entryPoints: [src("background/service-worker.js")], outfile: out("src/background/service-worker.js"), format: "esm", splitting: false })`
       2. `esbuild.build({ ...base, entryPoints: [src("popup/popup.js")], outfile: out("src/popup/popup.js"), format: "esm", splitting: false })`
       3. `esbuild.build({ ...base, entryPoints: [src("popup/popup.css")], outfile: out("src/popup/popup.css") })`
       4. `esbuild.build({ ...base, entryPoints: [src("content/content.js")], outfile: out("src/content/content.js"), format: "iife", splitting: false })`
       5. `esbuild.build({ ...base, entryPoints: [src("content/content-main.js")], outdir: out("src/content"), format: "esm", splitting: true, chunkNames: "[name]-[hash]" })`
     - Copy `manifest.json`, `src/popup/popup.html`, and `public/icons/*` into `outDir`.
     - Run `validateDistBundle(outDir)` throwing an explicit Error on any missing manifest target, unmapped content chunk outside `src/content/*.js`, inline `<script>`, `eval(`, `new Function(`, or dynamic `import(` inside `service-worker.js`.
     - Optionally write `meta.json` only when `writeMetafile === true`, and log byte sizes of bundled outputs (when executed as CLI entry).
   - Detect direct CLI execution via `import.meta.url === pathToFileURL(process.argv[1]).href` (so importing `buildExtension` in tests has zero side effects!).

3. **Reconcile Legacy Tests & Verify Full Suite:**
   - Run `npm --prefix extension test` and inspect any failures caused by `AUD-001`..`AUD-006` improvements:
     - In `v53-phase-04-e2e-verification.test.mjs` (line 716): `GET_REFERRAL_STATUS` in `ra_vien` mode now defers `/nb-chuyen-vien` until toggling to `Chuyển tuyến` (`1` lazy RPC on first toggle, `0` on subsequent toggles); update that test's assertion to verify the lazy `1` RPC behavior and preserved `25999/2026/GCT` display.
     - In `v56-phase-04-e2e-and-static-audit.test.mjs` (line 1055): if `tinh-tien` and `tuong-tac-thuoc` start concurrently (`Promise.all`) with `tinh-tien` dispatched synchronously first, `interIdx > tinhTienIdx && createIdx > interIdx` remains true if `tinh-tien` is invoked before `tuong-tac-thuoc`; verify and adjust only if mock server timestamps alter order.
   - Re-run full `npm --prefix extension test` until `100%` pass (`0` failures, `0` skipped).

4. **Write `docs/CHECKLIST-v510-performance-verification.md`:**
   - Document concrete manual QA & Chrome DevTools checks for both unpacked dev and `extension/dist/` production builds.

---

## 5. Files to Create/Modify

- `extension/package.json` — Add `"build"` script and `"devDependencies": { "esbuild": "^0.25.0" }`.
- `extension/scripts/build.mjs` — **New:** MV3 `esbuild` programmatic builder and post-build CSP/manifest validator.
- `.gitignore` — Add `extension/dist/` and `extension/node_modules/`.
- `extension/test/v53-phase-04-e2e-verification.test.mjs` (and any other affected legacy test files identified during reconciliation) — Align mode-toggle/network-wave assertions with `v5.10` behavior.
- `docs/CHECKLIST-v510-performance-verification.md` — **New:** Live Chrome DevTools & HIS profiling QA checklist.
- `extension/test/v510-phase-04-esbuild-e2e-and-perf-audit.test.mjs` — **New:** Phase 04 bundle verification, static audit & dual-origin E2E test suite.

---

## 6. Dependencies

- Phases 01, 02, and 03 implemented.
- `esbuild` installed in `extension/node_modules` (`devDependencies`) via `npm --prefix extension install --save-dev esbuild`.

---

## 7. Constraints

- **Zero runtime dependencies:** `extension/package.json` must never contain `"dependencies"`.
- **Zero `eval` / `new Function` / inline `<script>`** in any file inside `extension/dist/`.
- **Zero dynamic `import()`** inside `dist/src/background/service-worker.js` and `extension/src/background/*.js`.
- **Zero changes to `extension/manifest.json` permissions** (`activeTab`, `storage`, `webRequest`, `clipboardWrite`).

---

## 8. Acceptance Criteria

- [x] `npm --prefix extension run build` succeeds and generates a complete, valid MV3 package inside `extension/dist/`.
- [x] `dist/src/background/service-worker.js` is a single file (`0` relative `import`s, `0` dynamic `import(`) and bundled SW + Popup size is `> 55%` smaller than raw `470.8 KB + 335.9 KB` sources.
- [x] `dist/src/content/content.js` is valid classic IIFE, and `dist/src/content/content-main.js` + lazy chunks reside flat in `dist/src/content/*.js` matching `manifest.json` `web_accessible_resources`.
- [x] `validateDistBundle()` passes with `0 eval(`, `0 new Function(`, `0 inline <script>`, and `100%` manifest asset parity.
- [x] Dual-origin (`:2320/:2301` and `https://his.vdug.org`) E2E replay passes combining `AUD-001`..`AUD-006` performance assertions.
- [x] Full `npm --prefix extension test` passes with `0` failures and `0` skipped tests.
- [x] `docs/CHECKLIST-v510-performance-verification.md` is published and `.gitignore` ignores `extension/dist/` and `extension/node_modules/`.

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v510-phase-04-esbuild-e2e-and-perf-audit.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v510-phase-04-esbuild-e2e-and-perf-audit.test.mjs`

Required test scenarios:
1. **Programmatic `esbuild` MV3 Build & Bundle Size Audit:** Run `buildExtension({ outDir: tempDir })` into a temporary directory; verify `dist/src/background/service-worker.js` is a single self-contained file (`0` static `import ... from "./..."`, `0` dynamic `import(`), `dist/src/popup/popup.js` is a single file, `dist/src/content/content.js` is IIFE-wrapped, `dist/src/content/content-main.js` + chunks reside flat in `src/content/*.js`, and total SW + Popup JS size is `< 45%` of raw `extension/src/` import graphs.
2. **Strict MV3 CSP & Manifest Integrity Validation:** Run `validateDistBundle(tempDir)` and scan all `.js`/`.html` files in `tempDir` for zero `eval(`, zero `new Function(`, zero inline `<script>`, valid JSON `manifest.json`, and zero runtime `"dependencies"` in `extension/package.json`.
3. **Dual-Origin E2E Performance Replay (`:2320/:2301` & `https://his.vdug.org`):** Replay full clinical workflows (Tab 2 Consultation route instant hydration -> Option A `GET_PATIENT_ADDRESS` -> `runPreopCement` parallelized wave count <= 14 -> 4-form signing with cached `dsQuyenKyId=3`/`2202` -> Settings 1,500-staff zero-rebuild echo guard -> Consultation autofill `<= 3` DOM scans & `0` `getComputedStyle` banner walks).
4. **Static Hygiene Audit:** Verify `.gitignore` contains `extension/dist/` and `extension/node_modules/`, `extension/manifest.json` permissions remain minimal (`activeTab`, `storage`, `webRequest`, `clipboardWrite`), and `extension/src/background/` contains zero dynamic `import(`.
