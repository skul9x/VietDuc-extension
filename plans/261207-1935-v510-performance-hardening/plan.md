# Plan: v5.10 — Performance Hardening (Network Parallelization, 2-Tier Caching, Popup Lazy Hydration, DOM Recycling & MV3 esbuild Pipeline)

**Created:** 2026-12-07  
**Base Version:** `v5.9` (`plans/261207-1656-v59-cement-preop-and-popup-only/`)  
**Approved Brief:** `docs/BRIEF-v510-performance-hardening.md`  
**Audit Source:** `docs/reports/audit_20261207_1917.md`  
**Status:** ✅ Completed  
**Target Directory:** `extension/` (Chrome Extension MV3, native ES Modules source + `esbuild` production bundle at `extension/dist/`)

---

## 1. Executive Summary & Requirement Mapping

Performance audit `docs/reports/audit_20261207_1917.md` confirmed that `v5.2`–`v5.9` resolved all 3 Critical issues from `v5.1` (zero idle DOM, `webRequest` XHR filtering + `WeakMap` token fast-path, single-pass `LabelIndex`). However, rapid feature growth through `v5.9` introduced **3 High** (`AUD-001`, `AUD-002`, `AUD-003`) and **3 Medium** (`AUD-004`, `AUD-005`, `AUD-006`) performance bottlenecks: up to 18 sequential HTTP RTTs in pre-op workflows, a Tab 1→Tab 2 Popup startup waterfall plus wasted `/nb-chuyen-vien` requests in `ra_vien` mode, bloated static import graphs (`470.8 KB` Service Worker / `335.9 KB` Popup with ~155 KB backend dead code), 10,000–20,000 redundant `<option>` DOM rebuilds in Settings, $O(\text{Text} \times D)$ label normalization + 10× redundant Consultation DOM scans + full-`body` `getComputedStyle` walks, and uncached signing/counter catalogs.

This plan implements all 6 findings across 4 phases, locking in both confirmed user decisions:
- **Q1 (Option A):** When Popup opens on Tab 2 (`consultation`), Tab 2 hydrates immediately with zero Tab 1 blocking, followed by a lightweight non-blocking `GET_PATIENT_ADDRESS` background call once Tab 2 settles.
- **Q2 (Dual-Mode Pure ESM + `esbuild` Build):** Keep `extension/src/` 100% pure ESM for zero-build `node --test` and dev unpacked loading, while adding `npm run build` (`esbuild` strictly in `devDependencies`) outputting a CSP-compliant production bundle at `extension/dist/`.

| # | Audit Finding / Confirmed Decision | Target Phases | Functional Scope Summary |
|---|---|---|---|
| R1 | **`AUD-001` — Pre-Op Parallelization & Duplicate `phieu-in` Elimination:** Parallelize `approveDeptHeadAndSignP088` (`sheetDetail` + `phieu-in`), reuse `preCheckPhieuIn` in `signTreatmentSheetP088`, parallelize `tinh-tien` + `tuong-tac-thuoc`, parallelize `stt-hien-thi` + post-check `phieu-in`, parallelize `existingEnema` + `noiTru`, and skip `loadPatientClinicalContext` on `runPreopMeal` retry | Phase 01 | Reduce `runPreopCement` from 18 RTTs to 13–14 RTTs (~25–35% faster on WAN) and eliminate 4 unused retry calls in `runPreopMeal`. |
| R2 | **`AUD-006` — Shared 2-Tier 15-Min Catalog Cache:** Extract reusable RAM `WeakMap` + `chrome.storage.session` TTL cache helper and apply it to `dm-nhan-vien/tong-hop`, `dm-nhan-vien-quyen-ky` (`dsQuyenKyId=3`, `2202`), and `dm-quay-tiep-don/theo-tai-khoan` with 401/403 origin-scoped eviction | Phase 01 | Save 1–2 sequential RTTs and hospital-wide JSON downloads per patient after initial load. |
| R3 | **`AUD-002` (Option A) — Bidirectional Lazy Tab Hydration & Batched Storage:** Hydrate only the active Popup tab on startup; on Consultation routes run Tab 2 first then non-blocking `GET_PATIENT_ADDRESS` (1 request); skip `/nb-chuyen-vien` in `getReferralStatus` for `ra_vien` mode (lazy-fetch on first `Chuyển tuyến` toggle); batch `DISCHARGE_SETTINGS` + `FORM_LEGEND_OPEN` into 1 `storage.local.get` | Phase 01, Phase 02 | Eliminate 4-stage Popup waterfall on Consultation routes and unnecessary startup/IPC calls. |
| R4 | **`AUD-003` — Dual-Mode Code Splitting & MV3 `esbuild` Production Bundle:** Move 7 lightweight UI/date/legend helpers into `ui-helpers.js` (re-exporting from domain modules for test compatibility, cutting Popup ESM ~48% from `335.9 KB` to `~175 KB`), and add `npm run build` (`extension/scripts/build.mjs` with `esbuild` in `devDependencies`) | Phase 02, Phase 04 | Cut Popup parse footprint by ~48% in dev ESM and consolidate Service Worker (16→1 file) & Popup in `extension/dist/`. |
| R5 | **`AUD-004` — Settings Picker DOM Recycling & Self-Echo Suppression:** Cache `(lastRenderedCatalog, lastRenderedQuery)` per picker for O(1) `selectEl.value` updates, suppress `chrome.storage.onChanged` self-echo via `areSettingsEqual()`, sync only changed pickers, and cap unfiltered `<option>` lists at `250` items + search hint | Phase 03 | Eliminate 10,000–20,000 redundant `<option>` DOM mutations per Settings toggle/selection. |
| R6 | **`AUD-005` — Consultation DOM & Reflow Hardening:** Add `maxLabelLength = 200` guard in `buildLabelIndex` and `hasAnyConsultationMarker`, reuse container & Phase A `LabelIndex` across triggers (10→2–3 scans), and replace full-`body` `getComputedStyle` with `isFastElementHidden` + header-first lookup in `readConsultationDemographicsFromDom` | Phase 03 | Eliminate $O(\text{Text} \times D)$ NFD string blowup and full-page forced style recalculation. |
| R7 | **Legacy Reconciliation, Repo Hygiene & QA Checklist:** Update `.gitignore` (`extension/dist/`, `extension/node_modules/`), reconcile affected legacy tests, run full E2E & bundle CSP audit, and publish `docs/CHECKLIST-v510-performance-verification.md` | Phase 04 | Guarantee 0 regressions, strict MV3 CSP compliance, and live profiling verification steps. |

---

## 2. Target Architecture

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Dual-Mode Source Layout (extension/src/ — 100% Pure ESM, Zero Build for Dev) │
├──────────────────────────────────────────────────────────────────────────────┤
│  MV3 Service Worker (TRUSTED_CONTEXTS, Static ES Modules — NO dynamic import)│
│   • service-worker.js -> his-api-service.js                                  │
│   • session-catalog-cache.js (2-Tier WeakMap + storage.session, 15m TTL)     │
│     ├── dm-nhan-vien/tong-hop                                                │
│     ├── dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=3 | 2202                 │
│     └── dm-quay-tiep-don/theo-tai-khoan (scoped by signerNhanVienId)         │
│   • preop-service.js (parallel waves + shared preCheckPhieuIn + retry fast-path)│
│   • referral-service.js (getPatientAddress + mode-aware getReferralStatus)      │
├──────────────────────────────────────────────────────────────────────────────┤
│  Toolbar Popup (popup.js ~175 KB ESM — Zero heavy backend domain imports)     │
│   • Single batched storage.local.get([DISCHARGE_SETTINGS, FORM_LEGEND_OPEN]) │
│   • Active-Tab-Only Hydration:                                               │
│       - Discharge tab active  -> Cover Sheet + Referral (ra_vien skips KCV)  │
│       - Consult tab active    -> Tab 2 immediately -> non-blocking           │
│                                  GET_PATIENT_ADDRESS -> lazy Tab 1 on click  │
│   • Settings Pickers: catalog/query cache + areSettingsEqual self-echo guard │
│                       + DEFAULT_MAX_UNFILTERED_OPTIONS = 250                 │
├──────────────────────────────────────────────────────────────────────────────┤
│  Headless Content Bridge (content.js -> content-main.js -> lazy autofill)    │
│   • Passes initial container into autofillConsultationForm (reused in Ph. A) │
│   • buildLabelIndex / hasAnyConsultationMarker: rawText.length <= 200 guard   │
│   • collectVisibleBannerSegments: header-first + isFastElementHidden (0 GCS) │
└──────────────────────────────────────┬───────────────────────────────────────┘
                                       │ npm run build (extension/scripts/build.mjs)
                                       ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ Production Dist Bundle (extension/dist/ — Single V8 Cache & CSP-Verified)    │
│   • dist/src/background/service-worker.js  (ESM, splitting:false, 1 file)    │
│   • dist/src/popup/popup.js + popup.css    (ESM, splitting:false, minified)  │
│   • dist/src/content/content.js            (IIFE, splitting:false)           │
│   • dist/src/content/content-main.js +     (ESM, splitting:true, flat chunks │
│     dist/src/content/[name]-[hash].js       matching web_accessible_resources│
│   • dist/manifest.json, dist/src/popup/popup.html, dist/public/icons/*       │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Online-Verified Engineering Best Practices

1. **Chrome MV3 `ServiceWorkerGlobalScope` Restriction:** Dynamic `import()` is strictly disallowed inside extension Service Workers. All background orchestration remains statically imported in `extension/src/background/` and is compiled into a single `splitting: false` ESM file in `extension/dist/` so V8 caches one bytecode entry and avoids chunk-loading failures on 30-second idle wakeups.
2. **Context-Specific `esbuild` MV3 Targets & Strict CSP (`no eval`):** Build Service Worker (`esm`, `splitting: false`), Popup (`esm`, `splitting: false`), classic `content.js` (`iife`, `splitting: false`), and `content-main.js` (`esm`, `splitting: true`, `chunkNames: "[name]-[hash]"` flat inside `dist/src/content/` matching `web_accessible_resources: ["src/content/*.js"]`). Set `target: ["chrome112"]`, `sourcemap: false`, `legalComments: "none"`, and `metafile: true`, ensuring zero `eval(` or `new Function(`.
3. **MDN `Promise.all` vs `Promise.allSettled`:** Use `Promise.all` for mutually required backend pre-checks (`tinh-tien` + `tuong-tac-thuoc`, `sheetDetail` + `phieu-in`, `existingEnema` + `noiTru`, `stt-hien-thi` + post-check), always evaluating `pickFirstAuthError` (`401`/`403`) before business/batch errors. Use `Promise.allSettled` for independent Popup panel hydrations so partial failures degrade gracefully.
4. **2-Tier `chrome.storage.session` TTL Caching & Origin Eviction:** Wrap cached entries with `{ data, expiresAt }` (`Date.now() + 15 * 60 * 1000`), deduplicate concurrent reads/fetches per `(storage, cacheKey)`, lazily evict expired entries on read, and clear all origin-scoped entries in `clearBearerToken(storage, apiOrigin)`.
5. **`chrome.storage.onChanged` Self-Echo Guard & Large `<select>` Performance:** Suppress self-echoed `syncSettingsUI()` re-renders using `areSettingsEqual(savedSettings, settings)`, recycle existing `<option>` nodes in O(1) when `(catalog, query)` is unchanged, and cap unfiltered `<select>` rendering to `250` items + search prompt to avoid creating thousands of accessibility/layout nodes on hospital catalogs.
6. **Avoiding Forced Reflows & String Amplification (`web.dev`):** Never invoke `getComputedStyle()` inside full-`document.body` traversals (`isFastElementHidden` only), skip normalizing wrapper `textContent` exceeding `200` characters while still descending to child labels, and reuse live containers/`LabelIndex` instances across sequential form phases.

---

## 4. Phased Delivery Roadmap

| Phase | Name | Status | Single Verification Test |
|---|---|---|---|
| 01 | [Backend Parallelization, 2-Tier Caching & Address RPC](./phase-01-backend-parallelization-caching-and-address-rpc.md) | ✅ Completed | `extension/test/v510-phase-01-backend-perf-and-caching.test.mjs` |
| 02 | [Popup Lazy Hydration & Pure ESM Module Splitting](./phase-02-popup-lazy-hydration-and-esm-splitting.md) | ✅ Completed | `extension/test/v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs` |
| 03 | [Settings DOM Recycling & Consultation DOM Hardening](./phase-03-settings-dom-recycling-and-consultation-dom-hardening.md) | ✅ Completed | `extension/test/v510-phase-03-dom-recycling-and-consultation-hardening.test.mjs` |
| 04 | [MV3 esbuild Production Bundle, Reconciliation & E2E Audit](./phase-04-esbuild-production-bundle-reconciliation-and-e2e-audit.md) | ✅ Completed | `extension/test/v510-phase-04-esbuild-e2e-and-perf-audit.test.mjs` |

---

## 5. Global Cross-Phase Constraints

- **Zero Runtime Dependencies & Zero New Permissions:** Keep `dependencies` absent from `extension/package.json` (`esbuild` strictly in `devDependencies`, added only in Phase 04) and keep `extension/manifest.json` permissions unchanged (`activeTab`, `storage`, `webRequest`, `clipboardWrite`).
- **Zero Dynamic `import()` in Service Worker:** Never introduce `import(...)` anywhere under `extension/src/background/`.
- **Zero Clinical Regressions & Fail-Closed Auth:** Preserve all v5.9 workflows (14-field Discharge autofill, P478 + P116, 4-form signing, Consultation 2-phase autofill without auto-Save, P205, Pre-Op 3-step + Stiprol + Diagnosis fallback + 1-click Cement + Meal), idempotency guarantees, and immediate `401`/`403` token/cache eviction.
- **Zero XSS & Storage Safety:** Preserve `.textContent`-only DOM rendering, `TRUSTED_CONTEXTS` isolation (zero `setAccessLevel`), and timezone-safe local date helpers (zero `.toISOString()`).
- **Strict 1-Test-Per-Phase Verification Rule:** Phases 01–03 verify only their own dedicated `.test.mjs` file; Phase 04 verifies its dedicated bundle/E2E test file and reconciles the full `npm --prefix extension test` suite (`0` failures, `0` skipped tests).
