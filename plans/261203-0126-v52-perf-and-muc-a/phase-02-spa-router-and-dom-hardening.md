# Phase 02: SPA Router & Single-Pass DOM Engine Hardening

**Target Plan:** `261203-0126-v52-perf-and-muc-a`  
**Phase File:** `phase-02-spa-router-and-dom-hardening.md`  
**Status:** ✅ Completed  

---

## Objective

Eliminate main-thread DOM mutation overhead on HIS pages, replace $O(F \times N)$ `querySelectorAll("*")` + per-node `getComputedStyle()` scans with a single-pass pruned DOM `LabelIndex` ($O(N)$), isolate the surgical form swap observer to `initialContainer` without `attributes: true`, scope patient address DOM scanning to patient header banners first, and prevent re-entrant Conflict Modal `keydown` listener leaks.

---

## Scope

- Optimize `extension/src/content/spa-router.js` (`currententrychange` + `navigatesuccess` + `popstate`, O(1) URL check before `parseHisRoute()`, conditional `MutationObserver` fallback only when `window.navigation` is absent).
- Enhance `extension/src/content/antd-dom-helpers.js` with `isFastElementHidden`, pruned single-pass `buildLabelIndex`, and O(1) `findActiveDropdown` `getElementById` lookup.
- Upgrade `extension/src/content/discharge-modal-locator.js` and `extension/src/content/discharge-autofill-engine.js` with single-pass `LabelIndex`, `locateFieldControlFromIndex`, and O(1) `isModalStillOpen()` checks.
- Upgrade `extension/src/content/consultation-modal-locator.js` and `extension/src/content/consultation-autofill-engine.js` with pruned single-pass `buildLabelIndex`, staged early-exit `findConsultationContainer`, `hasAnyConsultationMarker`, and rAF-coalesced `initialContainer`-scoped `waitForConsultationSurgicalSwap` (`childList: true, subtree: true`, `150ms` default poll fallback).
- Scope `extractPatientAddressFromDocument` in `extension/src/content/floating-widget.js` to check header/banner containers before falling back to `doc.body`.
- Guard `showDischargeConflictModal` in `extension/src/content/discharge-conflict-modal.js` via `WeakMap` closing prior modal instances per `doc` (reusing `CONFLICT_CHOICES` from `constants.js`).
- **Out of scope:** `ui-helpers.js` extraction, lazy widget mount, dynamic `import()`, Popup parallelization, Mục A UI changes (Phase 03), and legacy test updates (Phase 04).

---

## Requirements

### Functional
1. **SPA Router Optimization (`extension/src/content/spa-router.js`):**
   - At top of `evaluateRoute()`: compare `const currentUrl = win?.location?.href ?? ""; if (currentUrl === lastUrl) return;` **before** invoking `parseHisRoute(currentUrl)`.
   - When `win?.navigation?.addEventListener` exists: listen to `"currententrychange"`, `"navigatesuccess"`, and `win` `"popstate"`, and **do NOT create any `MutationObserver`**.
   - Only when `win?.navigation?.addEventListener` is absent (`else if`): attach `MutationObserver` on `doc?.body ?? doc?.documentElement` with `{ childList: true, subtree: true }`.
   - Disconnect all listeners/observers cleanly in the returned cleanup function.

2. **Pruned Single-Pass `LabelIndex` & O(1) Dropdown Lookup (`extension/src/content/antd-dom-helpers.js`):**
   - Export `isFastElementHidden(el)` checking `el.hidden === true`, `aria-hidden === "true"`, AntD hidden classes, and inline `display: none` / `visibility: hidden` without invoking `getComputedStyle()`.
   - Export `buildLabelIndex(root, options = {})` traversing `root.children` top-down recursively (`O(N)`):
     - Prune `el` and its entire subtree on `EXTENSION_ROOT_IDS`, non-label tags (`SCRIPT`, `STYLE`, `NOSCRIPT`, `TEMPLATE`, `TEXTAREA`, `INPUT`, `BUTTON`, `SVG`), `contenteditable`, AntD controls/dropdowns/pickers/footer, `options.skipHidden && isFastElementHidden(el)`, and `options.excludeModals && hasClass(el, "ant-modal-wrap")`.
     - Populate exact and optional folded secondary maps keeping deepest matching elements (`depth >= existing.depth`) + normalized text array.
   - Update `findActiveDropdown(doc, win, searchInput)` to check `doc.getElementById?.(listboxId)?.closest?.(".ant-select-dropdown")` first (falling back to `queryAllSafe(dd, "[id]")` only if needed for minimal stubs).

3. **Discharge Locator & Autofill Loop Hardening (`discharge-modal-locator.js`, `discharge-autofill-engine.js`):**
   - Export `locateFieldControlFromIndex(labelIndex, searchRoot, spec)` and index `modal.modalContent` **once** inside `inspectDischargeModalOccupancy()` after `ensureSectionExpanded`, resolving all 14 fields in $O(1)$ per field instead of 14× `querySelectorAll("*")`.
   - Replace per-field `findDischargeModal({ doc, win })` inside `autofillDischargeModal()` loop with O(1) `isModalStillOpen(activeModal, win)` checking `modalWrap.isConnected !== false && Boolean(modalWrap.parentNode) && isElementVisible(modalWrap, win)`.

4. **Consultation Locator & Surgical Swap Optimization (`consultation-modal-locator.js`, `consultation-autofill-engine.js`):**
   - Refactor `collectNormalizedLabels()` and `inspectConsultationFormOccupancy()` to use `buildLabelIndex` single-pass pruned traversal (`0` `querySelectorAll("*")` and `0` inner `getComputedStyle()` calls).
   - Stage `findConsultationContainer()` page-mode candidate checks with immediate early exit (`>= 3` markers): `.ant-form` → `form` → `main` → `doc.body`.
   - Export lightweight early-return `hasAnyConsultationMarker(container, markerLabels)`.
   - Refactor `waitForConsultationSurgicalSwap()`: observe `initialContainer ?? doc?.body ?? doc?.documentElement`, omit `attributes: true` (keep `{ childList: true, subtree: true }`), coalesce mutation callbacks via `win.requestAnimationFrame` (fallback `setTimeout(..., 16)`, cleaned up on settle/abort), set `DEFAULT_SWAP_POLL_INTERVAL_MS = 150` (preserving explicit `pollIntervalMs` overrides), and test swap completion via `hasAnyConsultationMarker` without re-calling `findConsultationContainer()` unless `initialContainer` detached.

5. **Scoped Patient Address Scan & Conflict Modal Listener Cleanup (`floating-widget.js`, `discharge-conflict-modal.js`):**
   - Update `extractPatientAddressFromDocument(doc)` to inspect probable patient header/banner containers first (`.patient-header-banner`, `.ant-descriptions`, `.ant-page-header`, `header`, `[class*='thong-tin']`) before falling back to `doc.body`.
   - In `showDischargeConflictModal()`: track `activeCloseByDoc = new WeakMap()` and invoke any active `close(CONFLICT_CHOICES.CANCEL)` before mounting a replacement modal so `doc`/`win`/`dialog` `"keydown"` listeners never leak; import & re-export `CONFLICT_CHOICES` from `constants.js`.

### Non-Functional
- Maintain 100% compatibility with all existing DOM locator/autofill exports and Node test stubs.

---

## How to Implement

### Step 1: Optimize `spa-router.js`
- Add O(1) `currentUrl === lastUrl` check, `currententrychange` listener, and conditional `MutationObserver` fallback.

### Step 2: Shared `buildLabelIndex` & O(1) Helpers in `antd-dom-helpers.js`
- Add `isFastElementHidden`, `buildLabelIndex`, and `getElementById` lookup in `findActiveDropdown`.

### Step 3: Upgrade Discharge & Consultation Locators / Engines
- Wire single-pass `LabelIndex` + `isModalStillOpen` into `discharge-modal-locator.js` & `discharge-autofill-engine.js`; wire `buildLabelIndex`, staged early-exit container search, `hasAnyConsultationMarker`, and rAF-coalesced `waitForConsultationSurgicalSwap` into `consultation-modal-locator.js` & `consultation-autofill-engine.js`.

### Step 4: Scoped Address Extraction & Conflict Modal Re-Entrancy Guard
- Update `extractPatientAddressFromDocument` in `floating-widget.js` and `activeCloseByDoc` + `CONFLICT_CHOICES` import in `discharge-conflict-modal.js`.

### Step 5: Write the Phase 02 Single Verification Test
- Create `extension/test/v52-phase-02-spa-router-and-dom-hardening.test.mjs`.

---

## Files to Create / Modify

- **Modify:** `extension/src/content/spa-router.js` — O(1) URL check, `currententrychange`, conditional `MutationObserver` fallback.
- **Modify:** `extension/src/content/antd-dom-helpers.js` — `isFastElementHidden`, single-pass pruned `buildLabelIndex`, O(1) `findActiveDropdown`.
- **Modify:** `extension/src/content/discharge-modal-locator.js` — Single-pass `LabelIndex` inside `inspectDischargeModalOccupancy` + `locateFieldControlFromIndex`.
- **Modify:** `extension/src/content/discharge-autofill-engine.js` — O(1) `isModalStillOpen` in 14-field loop.
- **Modify:** `extension/src/content/consultation-modal-locator.js` — Pruned `buildLabelIndex`, staged early-exit `findConsultationContainer`, `hasAnyConsultationMarker`.
- **Modify:** `extension/src/content/consultation-autofill-engine.js` — `initialContainer`-scoped swap observer (no `attributes: true`), rAF coalescing, `150ms` fallback poll.
- **Modify:** `extension/src/content/floating-widget.js` — Header-first scoping in `extractPatientAddressFromDocument`.
- **Modify:** `extension/src/content/discharge-conflict-modal.js` — `WeakMap` re-entrancy cleanup + `CONFLICT_CHOICES` import from `constants.js`.
- **Create (Test Only):** `extension/test/v52-phase-02-spa-router-and-dom-hardening.test.mjs` — Single comprehensive file-based test for Phase 02.

---

## Dependencies

- Phase 01 completed cleanly (`CONFLICT_CHOICES` exported from `constants.js`).

---

## Constraints

- Preserve collapsed `"Thông tin khác"` auto-expansion, duplicate-id `Lời dặn bác sĩ` targeting, and Consultation 0 `Lưu [F4]` click guarantees.
- **Single-Test Rule:** Do **not** create or run more than one test file for Phase 02. After completing implementation, run **only** `extension/test/v52-phase-02-spa-router-and-dom-hardening.test.mjs` and stop for user review.

---

## Acceptance Criteria

1. `observeSpaRouteChanges` creates 0 `MutationObserver`s when `win.navigation` exists, handles `currententrychange`/`navigatesuccess`, falls back to `MutationObserver` when `win.navigation` is absent, and performs 0 URL parses on repeated same-URL triggers.
2. `inspectDischargeModalOccupancy` and `inspectConsultationFormOccupancy` execute `0` `querySelectorAll("*")` calls and `0` inner-leaf `getComputedStyle()` calls while resolving all fields accurately.
3. `findConsultationContainer` exits after `.ant-form` without scanning `doc.body`; `waitForConsultationSurgicalSwap` observes `initialContainer` without `attributes: true`, coalesces burst mutations via rAF, and uses 150ms default fallback poll.
4. Re-entrant `showDischargeConflictModal` cleans up prior `keydown` listeners (`0` leaks); `extractPatientAddressFromDocument` prioritizes header banners.

---

## Comprehensive File-Based Test

- **Test File:** `extension/test/v52-phase-02-spa-router-and-dom-hardening.test.mjs`
- **Execution Command (run ONLY this test after completing Phase 02, then stop for user review):**  
  `node --test --import ./extension/test/setup.mjs ./extension/test/v52-phase-02-spa-router-and-dom-hardening.test.mjs`
- **Required Test Cases Covered Inside This Single File:**
  1. `observeSpaRouteChanges`: Navigation API primary mode (`0` `MutationObserver` instances, `currententrychange` transition, `0` URL parses when `href` unchanged) + absent-`navigation` `MutationObserver` fallback mode.
  2. Single-pass `LabelIndex` & pruning benchmark: 1,500+ node DOM tree with hidden branches, SVGs, and extension Shadow hosts verifies `0` `querySelectorAll("*")` calls, top-level-only `getComputedStyle()`, early-exit `.ant-form` detection, and accurate 14-field Discharge + Consultation occupancy resolution.
  3. `waitForConsultationSurgicalSwap`: verifies target is `initialContainer` (not `doc.body`), `attributes` is omitted/false, rAF coalescing handles burst mutations, `150ms` default poll fallback, and `AbortSignal` cleanup.
  4. Re-entrant `showDischargeConflictModal` listener cleanup (`0` leaked `keydown` handlers) & header-first `extractPatientAddressFromDocument`.

---
Next Phase: [Phase 03: Code Splitting, Lazy Content/Popup UX & Mục A [HC] Card UI](./phase-03-ui-lazy-and-muc-a.md)
