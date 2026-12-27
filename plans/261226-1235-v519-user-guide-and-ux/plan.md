# Plan: v5.19 — Detailed User Guide & UX Optimization

**Created:** 2026-12-26  
**Base Version:** `v5.18` (`501/501` tests passing across `109` suites, `0` failures, `0` skipped; `extension/dist/`: `service-worker.js` `288.83 KB`, `popup.js` `125.12 KB`, `popup.css` `28.18 KB`, `content-main.js` `12.93 KB`; `popup.js` static closure = `319,024 bytes` (`311.55 KB`) across `6` static ES modules, budget ceiling `< 500 KB`, `<= 6` modules)  
**Status:** ✅ Completed  
**Target Directory:** `extension/` (Chrome Extension MV3, pure ESM source + `esbuild` production bundle at `extension/dist/`)  
**Source Inputs:** [docs/BRIEF-v519-user-guide-and-ux.md](../../docs/BRIEF-v519-user-guide-and-ux.md)

---

## 1. Executive Summary & Confirmed Decisions (D1–D4)

After 18 incremental releases (`v5.0` → `v5.18`), the extension provides deep clinical workflows across two Popup tabs, Settings, two durable cross-origin Level-2 batch queues (`P036, P060` Director and `P205` Chair), and dual-origin mirroring (`http://10.212.1.100:2320` ↔ `https://his.vduh.org`), yet lacks an integrated, clinician-friendly user guide. Existing guidance is limited to a collapsed 5-code legend at the bottom of Tab 1.

`v5.19` adds a **full-tab, searchable, print-ready Vietnamese User Guide (`extension/src/guide/`)** paired with minimal, zero-permission Popup entry points and a dismissible 1-line onboarding strip for first-time clinicians — adding **0 bytes** of guide prose to the `popup.js` static closure and preserving every MV3 security, purity, and performance invariant.

### Confirmed Decisions (D1–D4)

- **D1 — Standalone Full-Tab Guide Page (`extension/src/guide/`):**
  - Build three dedicated files: `guide.html`, `guide.css`, `guide.js` (plus pure search module `guide-search.js`).
  - Launch from the Popup via `chrome.tabs.create({ url: chrome.runtime.getURL("src/guide/guide.html") + (hash ? `#${hash}` : "") })` — **zero new permissions** and **no `web_accessible_resources` exposure** required because the Popup is an extension-origin page.
  - Clinicians can pin the tab or place it side-by-side with HIS without losing their place when clicking outside the Popup.
  - Add `guide.js` / `guide.css` compilation and `guide.html` copy to `extension/scripts/build.mjs`, validated by `validateDistBundle()`.
- **D2 — Popup Entry Points & Contextual Deep-Links:**
  - Compact **`?`** icon button (`#guide-open-btn`) in `.popup-header` beside `⚙️ Cài đặt`, sized to fit the `396px` header without clipping `.popup-title` or `.origin-chip`.
  - Contextual link **`Xem cách khắc phục →`** (`#auth-error-guide-btn`) inside `#auth-error-banner` opening `guide.html#troubleshoot-session`.
  - Contextual link **`Xem hướng dẫn đầy đủ & 11 mã phiếu →`** (`#form-legend-guide-btn`) at the bottom of `#form-legend` opening `guide.html#form-codes`.
  - Deep-link `#hash` handling in `guide.js` auto-opens target/enclosing `<details>` elements, clears conflicting search filters if needed, scrolls smoothly (respecting reduced motion), highlights the target briefly, and updates TOC `aria-current="location"`.
- **D3 — Lightweight First-Run Onboarding (`guideHintDismissed`):**
  - Slim 1-line banner (`#guide-onboarding-banner`, `hidden` by default to prevent flash before hydration) inside `.popup-chrome`: `"Mới dùng? Xem hướng dẫn nhanh 2 phút"` + **`Xem`** (`#guide-onboarding-open-btn`, opens `#quickstart` and dismisses permanently) + **`×`** (`#guide-onboarding-dismiss-btn`, dismisses permanently).
  - Persist `STORAGE_KEYS.GUIDE_HINT_DISMISSED` (`"guideHintDismissed"`) in `chrome.storage.local` and batch its read into `loadPopupLocalPreferences()` (**0 extra `storage.local.get` IPCs** on Popup startup).
  - Auto-dismiss permanently when clicking `×`, `Xem`, or the header `?` button; sync live across open popups via `chrome.storage.onChanged`.
- **D4 — Complete v5.18 Content, Instant Search, Pure-CSS Mockups & Print/PDF Support:**
  - Two-column **Light-Mode-only** layout matching `--his-*` tokens: sticky topbar (`v5.19` badge, Vietnamese diacritic-insensitive instant search with `/` and `Esc` shortcuts, `In / Lưu PDF` button), sticky left TOC sidebar with `IntersectionObserver` scroll-spy (`aria-current="location"`) collapsing to a mobile `<select>` below `900px`, and `max-width: ~820px` reading column.
  - 7 structured sections: `#quickstart` (3-step setup, 5 scenario quick-start cards, Clinical Safety Golden Rules), `#overview` (pure HTML/CSS annotated Popup mockup + 4 supported HIS routes table), `#tab-discharge` (14-field autofill + pure-CSS Conflict Modal mockup, `P478`/`P116`, `P123`, side-by-side 4-form comparison, 2-phase Director L2 queue), `#tab-consultation` (Pre-op `1 → 2 → 3` + `CBM Bơm xi măng` + `Suất ăn`, Consultation Autofill incl. `PTCS`, `P205` + Chair L2 queue), `#settings` (5-role staff table), `#form-codes` (complete 11-form reference: `P114, P478, P116, P123, P036, P060, P1324, P025, P054, P205, P088`), and `#troubleshoot` (8 native `<details>` FAQ items including `#troubleshoot-session`).
  - Complete A4 print/PDF styling via `@media print` plus `beforeprint` / `afterprint` lifecycle expanding and restoring `<details>` accordions.

---

## 2. Phased Delivery Roadmap

| Phase | Name | Covers | Status | Phase File | Single Verification Test |
|---|---|---|---|---|---|
| 01 | Guide Constants, Preferences & Pure Search Helpers | D1/D2 constants & `buildGuidePageUrl()`, D3 batched `guideHintDismissed`, D4 Vietnamese diacritic-insensitive search | ✅ Completed | [phase-01-guide-constants-preferences-and-search-helpers.md](./phase-01-guide-constants-preferences-and-search-helpers.md) | `extension/test/v519-phase-01-guide-constants-prefs-and-search.test.mjs` |
| 02 | Standalone Guide Page UI & Interactions | D1/D4 `guide.html`, Light-Mode + A4 `@media print` `guide.css`, pure-CSS mockups, `guide.js` search/scroll-spy/hash/print | ✅ Completed | [phase-02-standalone-guide-page-ui-and-interactions.md](./phase-02-standalone-guide-page-ui-and-interactions.md) | `extension/test/v519-phase-02-standalone-guide-page-and-interactions.test.mjs` |
| 03 | Popup Guide Entry Points & Onboarding | D2 header `?` + auth-banner/form-legend deep-links, D3 onboarding banner + `storage.onChanged` sync | ✅ Completed | [phase-03-popup-guide-entry-points-and-onboarding.md](./phase-03-popup-guide-entry-points-and-onboarding.md) | `extension/test/v519-phase-03-popup-guide-entry-and-onboarding.test.mjs` |
| 04 | Build Pipeline, Legacy Reconciliation & QA | `build.mjs` `src/guide/*` + CSP audit, `v510-phase-02` reconciliation, `extension/dist/`, QA checklist, E2E audit | ✅ Completed | [phase-04-build-pipeline-reconciliation-and-qa.md](./phase-04-build-pipeline-reconciliation-and-qa.md) | `extension/test/v519-phase-04-e2e-dist-and-static-audit.test.mjs` |

---

## 3. Cross-Cutting Architecture & 2025–2026 Best-Practice Guardrails

1. **MV3 Extension Page Launch without Permission Bloat:** Open `chrome.runtime.getURL("src/guide/guide.html")` (+ optional `#hash`) via `chrome.tabs.create({ url })`. Because the popup is an extension-origin page, **neither `"tabs"` permission nor exposing `src/guide/*` in `web_accessible_resources` is needed**. Keep `extension/manifest.json` 100% unchanged (`["activeTab", "storage", "webRequest", "clipboardWrite"]` and the exact 4 host origins).
2. **Strict MV3 CSP & Zero `innerHTML`:** Zero inline `<script>`, zero inline `on*=` attributes in `guide.html`; zero `innerHTML`, `eval()`, or `new Function()` across all `extension/src/**/*.js` (outside the existing `discharge-autofill-engine.js` exception). Keep all guide prose, mockups, 11-form table, and troubleshooting `<details>` declaratively in `guide.html`; `guide.js` only attaches listeners, toggles `[hidden]` / `aria-current` / `details.open`, and writes counts/status via `.textContent`.
3. **Zero Popup Closure Bloat for Guide Content:** Place pure Vietnamese search normalization/matching in `extension/src/guide/guide-search.js` (zero DOM/`chrome.*` deps, imported only by `guide.js`, `0` bytes added to `popup.js`). Keep only tiny shared constants in `constants.js`, `buildGuidePageUrl()` in `ui-helpers.js`, and `guideHintDismissed` batched in `loadPopupLocalPreferences()` inside `discharge-settings.js` (`0` extra `storage.local.get` IPCs on startup).
4. **Accessible Sticky TOC + Scroll-Spy:** Use semantic landmarks (`<header>`, `<aside>` + `<nav aria-label="Mục lục hướng dẫn">`, `<main>`), strict heading hierarchy (`<h1>` → `<h2>` → `<h3>`), `scroll-margin-top` matching sticky topbar height, `IntersectionObserver` with viewport band `rootMargin: "-15% 0px -65% 0px"` (gracefully no-oping when `IntersectionObserver` is absent in older envs/stubs), and semantic `aria-current="location"` styled via attribute selector.
5. **Instant Vietnamese Diacritic-Insensitive Search:** Normalize via `NFD` + strip `/[\u0300-\u036f]/g` + fold `[đĐ]` → `"d"` + lowercase + whitespace collapse so queries like `"bom xi mang"`, `"cho c1"`, `"p036"`, `"mat phien"`, and `"f5"` match accented Vietnamese text and `data-search-keywords`. Use AND semantics across tokens. Bind `/` to focus search (when not inside input/textarea/select) and `Esc` to clear active search or blur. Announce match counts via `role="status" aria-live="polite"`.
6. **Print / Save-to-PDF Fidelity (`@media print` + `beforeprint`/`afterprint`):** In Chromium, CSS alone cannot expand closed `<details>` inner content when printing. `guide.js` tracks previously closed `<details>` in a `Set` on `beforeprint` (setting `el.open = true` on all `<details>`) and restores them on `afterprint`. `@media print` hides sticky topbar, search controls, TOC sidebar, and quick-jump buttons, applies `@page { size: A4; margin: 14mm; }`, `break-inside: avoid` on cards/callouts/table rows, and `break-after: avoid` on headings.
7. **Deep-Link `#hash` Auto-Reveal:** On initial boot and `hashchange`, sanitize the hash against known IDs; if the target is a `<details>` element (e.g., `#troubleshoot-session`) or nested inside one, set `details.open = true`; clear conflicting active search if it hides the target; scroll smoothly (or instant when `prefers-reduced-motion: reduce`); apply a brief `.is-hash-target` highlight; and update TOC `aria-current="location"`.
8. **Light-Mode-Only Consistency & Popup Parity Guards:** Zero `@media (prefers-color-scheme: dark)` in both `popup.css` and `guide.css` (enforced by `v517-phase-04` and `v518-phase-04`). Zero `classList` in `popup.js`. All 6 new Popup elements (`#guide-open-btn`, `#guide-onboarding-banner`, `#guide-onboarding-open-btn`, `#guide-onboarding-dismiss-btn`, `#auth-error-guide-btn`, `#form-legend-guide-btn`) must be optional-safe (`?.`) so minimal-DOM legacy tests pass untouched.
9. **Known Legacy Test Impact (`v510-phase-02`):** `extension/test/v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs` Test 3 asserts `trackedUnit.getCalls[0]` equals `[STORAGE_KEYS.DISCHARGE_SETTINGS, STORAGE_KEYS.FORM_LEGEND_OPEN]` and `assert.deepEqual(..., { settings, formLegendOpen: false })`. Phase 04 reconciles this test to the 3-key batched call (`[..., STORAGE_KEYS.GUIDE_HINT_DISMISSED]`) and `{ settings, formLegendOpen: false, guideHintDismissed: false }` while keeping the strict `1 storage.local.get` IPC check intact.
10. **Planning Boundary:** No `extension/` source edits, builds, or test runs occur during planning. All execution begins only after this plan is approved.
