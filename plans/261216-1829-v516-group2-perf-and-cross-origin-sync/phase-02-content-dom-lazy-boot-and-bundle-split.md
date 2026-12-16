# Phase 02: Content Script DOM, Lazy Boot & Bundle Split

**Status:** ✅ Completed  
**Wave:** Wave 2B (Content Script DOM, Lazy Boot & Bundle Split)  
**Covers:** `PERF-004`, `PERF-017`, `PERF-018`, `PERF-019`

---

## 1. Objective

Eliminate $O(N \times D)$ top-down `.textContent` serialization in label indexing and consultation marker detection, remove 14 interleaved `getComputedStyle()` style checks and missing-control modal rescans in Discharge autofill, defer settings loading and `discharge-domain.js` initialization out of idle HIS tab startup (stopping cross-tab `storage.onChanged` wakeups), and decouple Content Script consultation autofill specs from `cover-sheet-domain.js` and `ui-helpers.js` (~97.64 KB lazy load savings).

---

## 2. Scope

**In Scope:**
- `extension/src/content/antd-dom-helpers.js`: Bottom-up $O(N)$ bounded text accumulation in `buildLabelIndex()`, stub-DOM `.textContent` compatibility fallback, and `{ includeMaps }` opt-out.
- `extension/src/content/consultation-modal-locator.js`: Pass `{ includeMaps: false }` in `collectNormalizedLabels()`, convert `hasAnyConsultationMarker()` to bounded bottom-up scanning, short-circuit `countMatchedMarkers()` at threshold, and switch domain import to `consultation-autofill-domain.js`.
- `extension/src/content/discharge-autofill-engine.js`: `isFastElementHidden`-based `isModalStillOpen()` (0 `getComputedStyle()`) and `inspection.fieldStates` gate avoiding missing-field rescans.
- `extension/src/content/content-main.js`: Interaction-driven lazy loading of `discharge-domain.js`, `discharge-settings.js`, and `loadDischargeSettings()` (0 `storage.local.get` and 0 `storage.onChanged` on idle HIS tabs).
- `extension/src/shared/consultation-autofill-domain.js` (new) & `extension/src/shared/consultation-domain.js` (re-exports): Split pure consultation autofill helpers from P205 queue / cover-sheet imports while preserving strict `===` identity.
- `extension/src/content/consultation-autofill-engine.js`: Import directly from `consultation-autofill-domain.js`.
- `extension/test/v516-phase-02-content-dom-lazy-boot-and-split.test.mjs`.

**Out of Scope:**
- Service Worker network, auth, and cache work (Phase 01).
- Popup slimming and shared-domain cloning/scanning refactors (Phase 03).
- Cross-origin workflow state sharing (Phase 04).
- Legacy test reconciliation and `extension/dist/` bundle verification (Phase 05).

---

## 3. Requirements

### Functional
1. **Strict $O(N)$ Two-Pass Bottom-Up Label & Marker Scanning (`PERF-004`):**
   - `buildLabelIndex(root, options)` must compute subtree text lengths bottom-up (post-order) in linear $O(N)$ time and cap/abandon subtrees exceeding `effectiveMaxLabelLength` (default 200 chars), never invoking `.textContent` on multi-descendant ancestor containers (`main`, `.ant-form`, `document.body`), while preserving exact document-order `texts` and `depth >= existing.depth` equal-depth sibling tie-breaking.
   - Preserve compatibility with headless `node:test` stub elements that expose `.children` or `.textContent` directly without `.childNodes` (leaf or childless stub fallback).
   - `buildLabelIndex()` must support `{ includeMaps = true }` so `collectNormalizedLabels()` skips building `exactMap` and `foldedMap` when only `texts` are needed.
   - `hasAnyConsultationMarker()` must scan without top-down ancestor `.textContent` reads (short-circuiting during bottom-up accumulation as soon as a bounded node matches `markerSet`), and `countMatchedMarkers(normalizedTexts, markers, threshold)` must short-circuit immediately once `matched.size >= threshold`.

2. **Reflow-Free Discharge Modal Liveness & Missing-Control Guard (`PERF-019`):**
   - `isModalStillOpen(activeModal, win)` must verify connectivity and visibility using `modalWrap.isConnected !== false && Boolean(modalWrap.parentNode)`, `!isFastElementHidden(modalWrap)`, and `!hasClass(modalWrap, "ant-modal-wrap-hidden")` without calling `win.getComputedStyle()` (preserving `parentNode` checks for `node:test` DOM stubs where `isConnected` is `undefined`).
   - In `autofillDischargeModal()`, track `let expandedSectionNow = false;` (set `true` only when `ensureSectionExpanded()` returns `expanded && !alreadyExpanded`), and if `inspection.fieldStates?.[field.key]?.found === false && !(field.section && expandedSectionNow)`, do not invoke `locateFieldControl(activeModal.modalContent, field)` to rescan the modal.

3. **Zero-Wakeup Idle `content-main.js` Boot & `esbuild` Chunk Splitting (`PERF-018`):**
   - `content-main.js` must statically import only lightweight routing/constant primitives (`constants.js`, `url-parser.js`) and perform **0 `chrome.storage.local.get` calls**, **0 `chrome.storage.onChanged` registrations**, and **0 `Intl.DateTimeFormat` constructions** during idle page load (`initContentApp()`) or `pageshow` restore.
   - `discharge-domain.js` and `discharge-settings.js` must load lazily via **static string-literal relative dynamic `import()`** (`import("../shared/discharge-domain.js")`, `import("../shared/discharge-settings.js")`)—NEVER `chrome.runtime.getURL(...)` for bundled modules—so `esbuild` (`splitting: true, format: "esm", outdir: "dist/src/content"`) emits all split chunks under `dist/src/content/` covered by `web_accessible_resources` (`content.js` already boots `content-main.js` via `chrome.runtime.getURL()`).
   - Keep `getLazyDischargeDomainModule()` and `getLazySettingsModule()` separate from `getDischargeModules()` (so `loadDischargeModules` test hooks remain backward-compatible), memoize only the module import promises (clearing on `.catch()` for transient chunk error recovery), and call `loadDischargeSettings({ storage, runtime })` **fresh on each autofill trigger** when `message?.settings` is absent (never caching stale settings after removing `observeDischargeSettings()`).

4. **Decoupled Consultation Autofill Domain (`PERF-017`):**
   - Extract consultation autofill constants, specs, and pure builders into `extension/src/shared/consultation-autofill-domain.js`, importing **only** from `./constants.js` (inlining tiny `isPlainObject` and `formatDoctorDisplay` helpers, with zero imports from `cover-sheet-domain.js`, `ui-helpers.js`, `discharge-domain.js`, or `his-parser.js`, and lazily instantiating `Intl.DateTimeFormat` on first use rather than at module top-level).
   - Update `consultation-autofill-engine.js` and `consultation-modal-locator.js` to import from `consultation-autofill-domain.js`.
   - Re-export all extracted symbols from `consultation-domain.js` so existing callers and `v514-phase-04` strict `===` identity tests remain intact.

### Non-Functional
- Idle HIS pages must continue to inject **0 floating DOM elements**, **0 timers**, and **0 MutationObservers**.
- `extension/src/shared/consultation-autofill-domain.js` must contain zero references to `window`, `document`, or `chrome.*`.
- Any dynamic chunks emitted by `esbuild` under `dist/src/content/` must remain covered by `web_accessible_resources` in `extension/manifest.json`.

---

## 4. How to Implement

1. **`extension/src/content/antd-dom-helpers.js` & `extension/src/content/consultation-modal-locator.js` (`PERF-004`):**
   - Write a two-pass linear $O(N)$ collector `collectBoundedElementTexts(root, { maxLength, skipHidden, excludeModals })`:
     - **Pass 1 (iterative pre-order stack):** Walk elements iteratively in document order (pushing children in reverse onto the stack), pruning via `shouldPruneLabelSubtree(el, { skipHidden, excludeModals })` before descending, and collecting `{ el, depth }` into `nodes[]`.
     - **Pass 2 (reverse bottom-up loop `i = nodes.length - 1` down to `0`):** Compute each node's bounded string into `textByEl = new Map()` (`TOO_LONG` sentinel when exceeding `maxLength`):
       - If `el.childNodes?.length > 0`, concatenate `nodeType === 3` text nodes (`nodeValue ?? textContent`) and element-child entries from `textByEl`; stop immediately and store `TOO_LONG` if total length exceeds `maxLength`.
       - Else if `el.children?.length > 0`, sum entries from `el.children` via `textByEl` (for stub DOMs exposing `.children` without `.childNodes`).
       - Else if `typeof el.textContent === "string"`, read `el.textContent` once (mock-DOM leaf compatibility) and treat length `> maxLength` as `TOO_LONG`.
     - **Pass 3 (forward document-order loop `i = 0` to `nodes.length - 1`):** Normalize valid bounded strings and emit `texts` (when `collectTexts`) and `exactMap`/`foldedMap` (when `includeMaps`), preserving exact document order and `depth >= existing.depth` equal-depth sibling tie-breaking.
   - Add `{ includeMaps = true }` to `buildLabelIndex()`, skipping `exactMap` and `foldedMap` creation when `false`.
   - In `hasAnyConsultationMarker()`, run the same iterative pre-order + reverse bottom-up bounded pass, returning `true` immediately during Pass 2 as soon as any bounded non-`TOO_LONG` node matches `markerSet`.
   - Pass `{ includeMaps: false }` in `collectNormalizedLabels()` and pass `threshold` into `countMatchedMarkers()` to `return matched.size` as soon as `matched.size >= threshold`.

2. **`extension/src/content/discharge-autofill-engine.js` (`PERF-019`):**
   - Update `isModalStillOpen(activeModal)` to check `modalWrap && modalWrap.isConnected !== false && Boolean(modalWrap.parentNode) && !isFastElementHidden(modalWrap) && !hasClass(modalWrap, "ant-modal-wrap-hidden")`.
   - Track `let expandedSectionNow = false;` inside `autofillDischargeModal()` (set `true` only when `ensureSectionExpanded()` returns `expanded && !alreadyExpanded`). Before calling `locateFieldControl` at `L464`, compute `const hasInspectedField = Boolean(inspection?.fieldStates && Object.hasOwn(inspection.fieldStates, field.key));` and only fall back to `locateFieldControl` when `!hasInspectedField || (Boolean(field.section) && expandedSectionNow)`.

3. **`extension/src/content/content-main.js` (`PERF-018`):**
   - Remove top-level imports of `discharge-domain.js` and `discharge-settings.js`. Inline the tiny `isExtensionContextValid(runtime)` helper (`try { return Boolean(runtime?.id); } catch { return false; }`) for the existing `isRuntimeInvalidated()` check.
   - Remove `settingsReadyPromise`, eager `loadDischargeSettings()`, `observeDischargeSettings()`, and `refreshSettings()` from `initContentApp()` and `handlePageShow()`.
   - Add separate memoized lazy module loaders `getLazyDischargeDomainModule()` (`import("../shared/discharge-domain.js")`) and `getLazySettingsModule()` (`import("../shared/discharge-settings.js")`) using **static string-literal relative paths** (for `esbuild` chunk splitting into `dist/src/content/` and Node ESM parity), clearing the cached promise in `.catch()`. Keep `getDischargeModules()` independent so injected `loadDischargeModules` test hooks continue working unchanged.
   - Inside `handleDischargeAutofillMessage()` and `handleConsultationAutofillMessage()`, resolve `loadDischargeSettings({ storage, runtime })` fresh on each trigger when `message?.settings` is absent (wrapped in `try/catch` for stale chunk/storage resilience), and use `normalizeTemplateCase` / `normalizeDischargeMode` / `buildDischargePayload` from `getLazyDischargeDomainModule()`.

4. **`extension/src/shared/consultation-autofill-domain.js` & `consultation-domain.js` (`PERF-017`):**
   - Move `CONSULTATION_SELECT_DEFAULTS`, `CONSULTATION_TEXT_TEMPLATES`, `CONSULTATION_FIELD_SPECS`, `formatDemographicPhrase`, `extractPatientDemographics`, `extractPatientDepartment`, `resolveConsultationDepartment`, `buildConsultationPreOpSummaryText`, `buildConsultationAutofillPayload` (and their tiny internal `isPlainObject`, `formatDoctorDisplay`, and lazily initialized `Intl.DateTimeFormat` date helpers) into `consultation-autofill-domain.js`, importing **only** from `./constants.js`.
   - Re-export all moved symbols from `consultation-domain.js` (`export { ... } from "./consultation-autofill-domain.js"`), keeping `consultation-domain.js`'s P205 / `ui-helpers.js` / `cover-sheet-domain.js` exports untouched for SW and Popup/test parity.
   - Switch `consultation-autofill-engine.js` and `consultation-modal-locator.js` imports from `../shared/consultation-domain.js` to `../shared/consultation-autofill-domain.js`.

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Create | `extension/src/shared/consultation-autofill-domain.js` | Pure consultation autofill specs & payload builders without cover-sheet/UI dependencies |
| Modify | `extension/src/shared/consultation-domain.js` | Re-export autofill symbols from `consultation-autofill-domain.js` preserving `===` identity |
| Modify | `extension/src/content/consultation-autofill-engine.js` | Import from `consultation-autofill-domain.js` instead of `consultation-domain.js` |
| Modify | `extension/src/content/consultation-modal-locator.js` | Import from `consultation-autofill-domain.js`; $O(N)$ marker checks & threshold short-circuit |
| Modify | `extension/src/content/antd-dom-helpers.js` | Bottom-up bounded $O(N)$ `buildLabelIndex()` with `{ includeMaps }` and mock-DOM leaf fallback |
| Modify | `extension/src/content/discharge-autofill-engine.js` | Reflow-free `isModalStillOpen()` and `inspection.fieldStates` missing-field guard |
| Modify | `extension/src/content/content-main.js` | Remove idle settings/domain loads & `storage.onChanged`; load lazily on autofill trigger |
| Create | `extension/test/v516-phase-02-content-dom-lazy-boot-and-split.test.mjs` | Single comprehensive verification suite for Wave 2B |

---

## 6. Dependencies

- `v5.15` codebase baseline (`extension/src/content/*`, `extension/src/shared/consultation-domain.js`).
- Independent of Phases 01, 03, and 04; any `esbuild` content chunk impacts and `v59-phase-03` idle expectations are reconciled in Phase 05.

---

## 7. Constraints

- **Shared Layer Purity:** `consultation-autofill-domain.js` must import only `./constants.js`, contain zero `window`, `document`, or `chrome.*` references, have zero top-level `Intl.DateTimeFormat` instantiation, and have zero imports from `cover-sheet-domain.js`, `ui-helpers.js`, `discharge-domain.js`, or `his-parser.js`.
- **Re-export Identity:** All symbols previously exported by `consultation-domain.js` must remain exported with strict `===` equality.
- **Stub-DOM Compatibility:** `buildLabelIndex()` and `hasAnyConsultationMarker()` must work identically on real browser DOMs (`childNodes` + `nodeType === 3`) and minimal Node test DOM stubs (`textContent`-only leaves).
- **Idle Purity:** `initContentApp()` on idle HIS pages must create 0 floating DOM nodes, 0 timers, 0 observers, and 0 `storage.onChanged` listeners.

---

## 8. Acceptance Criteria

1. `buildLabelIndex()` on a deep container tree makes **0** ancestor `.textContent` accesses (strict $O(N)$ bounded accumulation), works on childless `.textContent` mock nodes, and `countMatchedMarkers()` stops at `threshold`.
2. `isModalStillOpen()` calls `getComputedStyle()` **0** times during Discharge autofill, and fields marked `found: false` in `inspection.fieldStates` trigger **0** `locateFieldControl()` rescans.
3. `initContentApp()` on an idle HIS route invokes **0** `storage.local.get` calls, registers **0** `storage.onChanged` listeners, statically imports only `constants.js` + `url-parser.js` from `shared/`, and loads settings lazily on autofill.
4. Transitive static import closure of `consultation-autofill-engine.js` excludes `cover-sheet-domain.js` and `ui-helpers.js`, while `consultation-domain.js` preserves strict `===` identity on all exports.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v516-phase-02-content-dom-lazy-boot-and-split.test.mjs`
- **Required Verification Coverage (Node.js `node:test` & `node:assert/strict`):**
  - **Bottom-Up $O(N)$ Traversal (`PERF-004`):** Build a deep multi-level mock DOM tree with getter counters on ancestor `.textContent`; assert `buildLabelIndex()` and `hasAnyConsultationMarker()` trigger **0** ancestor `.textContent` reads, preserve exact document-order `texts` and equal-depth tie-breaking, support `{ includeMaps: false }`, and still match childless `.textContent`-only / `.children`-only stub elements. Verify `countMatchedMarkers` short-circuits when threshold is reached.
  - **Reflow-Free Modal Check & Rescan Guard (`PERF-019`):** Spy on `win.getComputedStyle` during `autofillDischargeModal()` and assert 0 calls from `isModalStillOpen()`; supply `inspection.fieldStates` with `found: false` and assert `locateFieldControl` is not invoked for missing non-newly-expanded fields, while verifying newly expanded `"Thông tin khác"` fields still resolve.
  - **Idle Content Boot & Lazy Trigger (`PERF-018`):** Run `initContentApp()` on a HIS route with spy `chrome.storage.local.get` and `chrome.storage.onChanged.addListener`; assert 0 calls on idle boot and `pageshow({ persisted: true })`, verify static import graph of `content-main.js` excludes `discharge-domain.js` and `discharge-settings.js`, then dispatch `AUTOFILL_DISCHARGE` twice (updating `storage.local` settings between runs) and verify fresh settings are loaded lazily each time and injected `loadDischargeModules` hooks still work.
  - **Bundle Split & Re-export Parity (`PERF-017`):** Walk static imports from `consultation-autofill-engine.js` and `consultation-modal-locator.js` asserting `cover-sheet-domain.js` and `ui-helpers.js` are absent, and assert strict `===` equality between `consultation-domain.js` and `consultation-autofill-domain.js` exports.
