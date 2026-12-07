# Phase 03: Popup Cement UI & Floating Widget Removal

**Status:** ✅ Completed  
**Dependencies:** Phase 01, Phase 02 (`computePreopPanelDisplay`, `formatPreopActionOutcome`, cement message routing)  
**Single Verification Test:** `extension/test/v59-phase-03-popup-cement-and-headless-content.test.mjs`

---

## 1. Objective

Add the visually separated 1-click `CBM Bơm xi măng` button and explicit exclusion feedback to Tab 2 of the Toolbar Popup (`extension/src/popup/`), while decommissioning the unused Floating Widget and background SPA router (`floating-widget.js`, `spa-router.js`) and reducing `extension/src/content/content-main.js` to a zero-DOM-on-idle Headless Autofill Bridge supporting Popup-triggered Discharge and Consultation autofill.

---

## 2. Scope

**In Scope:**
- `extension/src/popup/popup.html` (separated `CBM Bơm xi măng` button and explicit exclusion sub-label in Tab 2 `#preop-prep-section`)
- `extension/src/popup/popup.css` (styling for the separated cement action container/button and helper text matching `--his-*` tokens)
- `extension/src/popup/popup.js` (cement button wiring, `computePreopPanelDisplay()` lock synchronization, `formatPreopActionOutcome()` outcome rendering, auth banner sync, null-safe DOM handling)
- Delete `extension/src/content/floating-widget.js`
- Delete `extension/src/content/spa-router.js`
- `extension/src/content/content-main.js` (refactor into a lean Headless Autofill Bridge for `AUTOFILL_DISCHARGE` and `RUN_CONSULTATION_AUTOFILL_FROM_POPUP`)
- Verify `extension/src/content/clipboard.js` and `extension/manifest.json` integrity
- `extension/test/v59-phase-03-popup-cement-and-headless-content.test.mjs`

**Out of Scope:**
- Background orchestrator changes (Phase 02)
- Updating or deleting legacy test suites from v1–v5.8 (`extension/test/*.test.mjs` — Phase 04)
- Publishing the v5.9 manual QA checklist (Phase 04)

---

## 3. Dependencies

- Phase 01 (`MESSAGE_TYPES`, `computePreopPanelDisplay`, `formatPreopActionOutcome`)
- Phase 02 (background handler for cement pre-op and `runtime.sendMessage`-only `PREOP_PIPELINE_UPDATED`)
- Existing `extension/src/content/clipboard.js`, `discharge-autofill-engine.js`, `discharge-modal-locator.js`, `discharge-conflict-modal.js`, `consultation-autofill-engine.js`, `consultation-modal-locator.js`, and `extension/src/shared/url-parser.js`

---

## 4. Requirements

### Functional

1. **Popup Tab 2 Cement Pre-Op UI (`extension/src/popup/popup.html`, `popup.css`, `popup.js`):**
   - Place a visually separated `CBM Bơm xi măng` action container inside `#preop-prep-section` (distinct from the `Mổ lưng | Mổ cổ` segmented toggle and standard 3-step controls) accompanied by clear Vietnamese helper/sub-text (`Không thụt tháo · Không Agatop/Stiprol`).
   - Bind button enabled/disabled state, busy text, and stage badge strictly to `computePreopPanelDisplay()` so:
     - Active patient in `IDLE` or `CARE_CREATED` enables `CBM Bơm xi măng`.
     - `ENEMA_ORDERED`, `COMPLETED`, busy, or missing patient disables `CBM Bơm xi măng`.
     - `COMPLETED` locks all 4 CBM buttons (`Chăm sóc cấp 2`, `Thụt tháo`, `Thuốc cbm cs`, `CBM Bơm xi măng`) while keeping `Suất ăn` independent per date.
   - On click, resolve active patient ID (including `consultation_detail` routes), forward `selectedDateKey` (from `#preop-care-date-select`), `templateCase` (`Mổ lưng`/`Mổ cổ`), `hisOrigin`, and patient ID to the background cement action, prevent duplicate clicks while `preopBusy` is true, and render outcomes in `#preop-status` via `formatPreopActionOutcome()` while syncing `#auth-error-banner`.
   - Keep all DOM lookups null-guarded so minimal legacy Popup DOM stubs continue to initialize cleanly; leave *Tự động điền Hội chẩn*, *Mục A [HC]*, *Trích BBHC (P205)*, Tab 1, and Settings unchanged.

2. **Floating Widget & SPA Router Removal (`extension/src/content/`):**
   - Remove `extension/src/content/floating-widget.js` and `extension/src/content/spa-router.js` from the codebase.
   - Refactor `extension/src/content/content-main.js` into a **Headless Autofill Bridge**:
     - Mount zero floating widget DOM (`#his-surgery-helper-root`) on any HIS page load or SPA navigation.
     - Register zero `window.navigation` / `MutationObserver` SPA watchers and trigger zero background HIS API RPCs on page load.
     - Listen via `chrome.runtime.onMessage` exclusively for Popup-initiated `AUTOFILL_DISCHARGE` and `RUN_CONSULTATION_AUTOFILL_FROM_POPUP` commands (returning `true` for async responses and `false` otherwise).
     - Resolve `nbDotDieuTriId` and `hisOrigin` on demand from `win.location.href` (using `parseHisRoute` / `resolveHisOriginContext`) when executing `AUTOFILL_DISCHARGE` or `RUN_CONSULTATION_AUTOFILL_FROM_POPUP`.
     - Retain lazy dynamic `import()` loading for Discharge and Consultation autofill/locator/conflict modules and retain Shadow DOM conflict confirmation modal (`#his-discharge-conflict-root` via `discharge-conflict-modal.js`) when occupied fields require confirmation.
     - Clean up `runtime.onMessage` and `storage.onChanged` listeners on `pagehide` (respecting MV3 bfcache).
   - Preserve `extension/src/content/clipboard.js` intact for `popup.js` address copying.
   - Keep `extension/manifest.json` minimal permissions unchanged (`activeTab`, `storage`, `webRequest`, `clipboardWrite`; zero `"scripting"` permission added) and ensure `content_scripts` and `web_accessible_resources` remain valid.

### Non-Functional
- Zero `innerHTML` XSS sinks across Popup and Headless Content scripts (use `.textContent` for all dynamic values).
- Strict MV3 CSP compliance in `popup.html` / `popup.js` (zero inline `<script>` or inline event handlers).
- Zero HIS page reloads across all Popup and autofill workflows.

---

## 5. Constraints

- Do not modify `extension/src/background/*` or `extension/src/shared/*` in Phase 03.
- Do not break `popup.js` import of `../content/clipboard.js` or Popup-to-tab `AUTOFILL_DISCHARGE` / `RUN_CONSULTATION_AUTOFILL_FROM_POPUP` contracts.
- Do not modify legacy `extension/test/*.test.mjs` files in Phase 03 (deferred to Phase 04); verify Phase 03 using only `extension/test/v59-phase-03-popup-cement-and-headless-content.test.mjs`.

---

## 6. Acceptance Criteria

- [x] `popup.html` and `popup.css` render a visually separated `CBM Bơm xi măng` button with explicit exclusion text (`Không thụt tháo · Không Agatop/Stiprol`) inside Tab 2's `#preop-prep-section`.
- [x] Clicking `CBM Bơm xi măng` in `popup.js` works from `IDLE` and `CARE_CREATED`, respects `Ngày y lệnh` & `Mổ lưng`/`Mổ cổ`, renders explicit exclusion / warning / error feedback via `formatPreopActionOutcome()`, locks all 4 CBM buttons on `COMPLETED`, and leaves `Suất ăn` independent.
- [x] `extension/src/content/floating-widget.js` and `extension/src/content/spa-router.js` are deleted, with zero remaining imports in `extension/src/`.
- [x] `content-main.js` mounts zero `#his-surgery-helper-root` elements, attaches zero `MutationObserver` / `window.navigation` SPA listeners, sends zero RPCs on init, and executes Popup-triggered `AUTOFILL_DISCHARGE` and `RUN_CONSULTATION_AUTOFILL_FROM_POPUP` (including `#his-discharge-conflict-root` conflict confirmation) cleanly.
- [x] `extension/src/content/clipboard.js` remains intact and functional for `popup.js`.
- [x] `extension/manifest.json` permissions remain strictly minimal (`activeTab`, `storage`, `webRequest`, `clipboardWrite`).

---

## 7. Single Comprehensive File-Based Test

**File:** `extension/test/v59-phase-03-popup-cement-and-headless-content.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v59-phase-03-popup-cement-and-headless-content.test.mjs`

Required test coverage:
1. Popup Tab 2 HTML/DOM structure verifying separated `CBM Bơm xi măng` button, exclusion sub-label, preserved `Mổ lưng | Mổ cổ` toggle, `Chăm sóc cấp 2`, `Thụt tháo`, `Thuốc cbm cs`, `Suất ăn`, and *Tự động điền Hội chẩn*.
2. Popup controller interactions: clicking `CBM Bơm xi măng` from `IDLE` and `CARE_CREATED`, forwarding `selectedDateKey` / `templateCase` / `hisOrigin`, locking all 4 CBM buttons on `COMPLETED` while keeping `Suất ăn` active, rendering yellow warnings and `OUT_OF_STOCK_ALL` errors, and syncing `#auth-error-banner` + `PREOP_PIPELINE_UPDATED`.
3. Headless `initContentApp()` verification: zero floating widget nodes (`#his-surgery-helper-root`), zero `MutationObserver` / `window.navigation` SPA observers, zero init RPCs, and successful Popup-triggered `AUTOFILL_DISCHARGE` (including conflict modal handling) and `RUN_CONSULTATION_AUTOFILL_FROM_POPUP` plus `pagehide` cleanup.
4. Verification that `floating-widget.js` and `spa-router.js` are removed, `clipboard.js` is preserved, `manifest.json` permissions are unchanged, and no `innerHTML` or inline script CSP violations exist.
