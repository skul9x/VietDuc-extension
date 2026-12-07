# Phase 03: Settings DOM Recycling & Consultation DOM Hardening

**Status:** ✅ Completed  
**Dependencies:** Phase 02 (`extension/src/popup/popup.js` refactored cleanly)  
**Single Verification Test:** `extension/test/v510-phase-03-dom-recycling-and-consultation-hardening.test.mjs`

---

## 1. Objective

Eliminate 10,000–20,000 redundant `<option>` DOM node creations per Settings interaction (`AUD-004`), and eliminate $O(\text{Text} \times D)$ NFD string blowup, 10× redundant container/index scans, and full-`document.body` `getComputedStyle()` layout thrashing during Consultation autofill (`AUD-005`).

---

## 2. Scope

**In Scope:**
- `extension/src/popup/popup.js` (`DEFAULT_MAX_UNFILTERED_OPTIONS = 250`, picker render cache `(lastRenderedCatalog, lastRenderedQuery, renderedCodes)`, `areSettingsEqual()`, `syncSettingsUI()` self-echo & per-picker diff guard)
- `extension/src/content/antd-dom-helpers.js` (`DEFAULT_MAX_LABEL_TEXT_LENGTH = 200` guard in `buildLabelIndex`)
- `extension/src/content/consultation-modal-locator.js` (`maxLabelLength` guard in `hasAnyConsultationMarker`)
- `extension/src/content/content-main.js` (pass `containerFound.container` into `autofillConsultationForm`)
- `extension/src/content/consultation-autofill-engine.js` (reuse connected container in `refreshContainer`, share 1 Phase A `LabelIndex`, header-first & `isFastElementHidden` in `collectVisibleBannerSegments` / `readConsultationDemographicsFromDom`)
- `extension/test/v510-phase-03-dom-recycling-and-consultation-hardening.test.mjs`

**Out of Scope:**
- Background service worker and caching logic (Phase 01)
- `esbuild` production bundle script and legacy test reconciliation (Phase 04)

---

## 3. Requirements

### Functional
1. **Settings Picker DOM Recycling & Unfiltered Capping (`popup.js` — `AUD-004`):**
   - Cache `(lastRenderedCatalog, lastRenderedQuery, hasRenderedOptions, renderedCodes)` inside `createStaffPickerController`: when `setValues()` or `renderOptions()` is invoked and `catalog === lastRenderedCatalog`, `trimmedQuery === lastRenderedQuery`, and `!currentCode || renderedCodes.has(currentCode)`, skip clearing/rebuilding `<option>` nodes and update `selectEl.value = currentCode` in O(1).
   - When `searchInput` is empty and `optionsToRender.length > maxUnfilteredOptions` (`DEFAULT_MAX_UNFILTERED_OPTIONS = 250`, overridable via `deps`), preserve any currently selected `currentCode` item, render the first `maxUnfilteredOptions` entries, and append a disabled informational `<option value="" disabled>` prompting the user to type a name/code to filter. When typing a non-empty search query, filter across the entire `staffCatalog` without truncation.
   - Add `areSettingsEqual(a, b)` comparing all keys of `DEFAULT_DISCHARGE_SETTINGS`:
     - In `syncSettingsUI(settings)`, track `hasSyncedSettingsOnce` and short-circuit immediately when `hasSyncedSettingsOnce && areSettingsEqual(savedSettings, settings)` (suppressing `chrome.storage.onChanged` self-echoes completely).
     - When settings do change (e.g. changing `templateCase` or `dischargeMode`), sync only the pickers whose `[codeKey]` or `[nameKey]` actually changed compared to the previous `savedSettings`.

2. **String-Length Guard in `buildLabelIndex` & `hasAnyConsultationMarker` (`antd-dom-helpers.js`, `consultation-modal-locator.js` — `AUD-005`):**
   - Export `DEFAULT_MAX_LABEL_TEXT_LENGTH = 200` in `antd-dom-helpers.js`.
   - In `buildLabelIndex(root, options)`: accept `maxLabelLength = DEFAULT_MAX_LABEL_TEXT_LENGTH`; skip calling `normalizer(rawText)` and skip indexing `el` when `rawText.length > maxLabelLength` (still recursing into children so all nested label elements are indexed).
   - Apply the same `rawText.length <= maxLabelLength` guard inside `hasAnyConsultationMarker(container, markerLabels)` before invoking `normalizeConsultationLabel(rawText)`.

3. **Container & Phase A `LabelIndex` Reuse (`content-main.js`, `consultation-autofill-engine.js` — `AUD-005`):**
   - Pass `container: containerFound.container` from `content-main.js` into `autofillConsultationForm(...)` so `autofillConsultationForm` does not re-run `findConsultationContainer()` on entry.
   - Update `refreshContainer({ force = false } = {})` inside `autofillConsultationForm` to reuse `activeContainer` whenever `!force && activeContainer && activeContainer.isConnected !== false`, only calling `findConsultationContainer()` when `force === true` or `activeContainer` is detached.
   - Build ONE shared `LabelIndex` (`buildLabelIndex(activeContainer, ...)`) before the Phase A `triggers` loop and resolve each trigger with `locateConsultationFieldControlFromIndex(...)` (falling back to `locateConsultationFieldControl` only if a trigger triggers re-anchoring).

4. **Zero-`getComputedStyle` Header-First Demographics Fallback (`consultation-autofill-engine.js` — `AUD-005`):**
   - Replace `isElementVisible(node, win)` (`getComputedStyle`) with `isFastElementHidden(node)` inside `collectVisibleBannerSegments()`.
   - Parameterize `collectVisibleBannerSegments(root, win)` and update `readConsultationDemographicsFromDom(doc, win)` to scan header/banner candidate nodes first (`header, .ant-page-header, [class*="header"], [class*="banner"], [class*="patient"]`, skipping extension hosts) and return immediately upon matching both `genderRegex` and `ageRegex`, falling back to `doc.body ?? doc.documentElement` only when header/banner candidates yield incomplete demographics.

### Non-Functional
- Zero regression on existing Discharge (`14` fields) and Consultation (`Phase A + Phase B`) autofill accuracy, label aliases, or `isConnected` re-anchoring after React surgical form swap.
- Zero `getComputedStyle()` calls inside `readConsultationDemographicsFromDom()`.
- Preserve `export` compatibility for `createStaffPickerController` and all `antd-dom-helpers.js` helpers.

---

## 4. How to Implement

1. **Update `extension/src/popup/popup.js`:**
   - Export `export const DEFAULT_MAX_UNFILTERED_OPTIONS = 250;` and `export function areSettingsEqual(a, b)` (checking `Boolean(a && b)` and strict equality across `Object.keys(DEFAULT_DISCHARGE_SETTINGS)`).
   - Update `createStaffPickerController(config, { doc, getStaffCatalog, onChange, searchDebounceMs, maxUnfilteredOptions })`:
     - Resolve `const maxOptions = Number.isFinite(Number(maxUnfilteredOptions)) && Number(maxUnfilteredOptions) > 0 ? Math.floor(Number(maxUnfilteredOptions)) : DEFAULT_MAX_UNFILTERED_OPTIONS;`.
     - Track `let lastRenderedCatalog = null; let lastRenderedQuery = null; let hasRenderedOptions = false; let renderedCodes = new Set();`.
     - In `renderOptions({ force = false } = {})`:
       - Read `const catalog = getStaffCatalog(); const query = searchInput?.value ?? ""; const trimmedQuery = String(query).trim();`.
       - Fast-path return: if `!force && hasRenderedOptions && catalog === lastRenderedCatalog && trimmedQuery === lastRenderedQuery && (!currentCode || renderedCodes.has(currentCode))`, set `selectEl.value = currentCode; return;`.
       - Compute `filtered = filterStaffOptions(catalog, query)` and `optionsToRender = [...filtered]`.
       - Ensure `currentCode` is preserved at the front when `!trimmedQuery` (existing logic), then if `!trimmedQuery && optionsToRender.length > maxOptions`: slice to `maxOptions`, ensuring `currentCode` remains present if it was beyond index `maxOptions`, and set `truncatedTotal = optionsToRender.length`.
       - Populate `nextRenderedCodes` while building `<option>` nodes via `DocumentFragment`, append optional truncation hint `<option value="" disabled>` (`"Hiển thị ${renderedCount}/${truncatedTotal} nhân viên — nhập tên hoặc mã để lọc thêm"`), attach fragment, set `selectEl.value = currentCode`, and update `lastRenderedCatalog = catalog`, `lastRenderedQuery = trimmedQuery`, `hasRenderedOptions = true`, `renderedCodes = nextRenderedCodes`.
     - In `setValues(code, name, { notify = false } = {})`: call `renderOptions()` (fast-paths automatically when catalog/query didn't change and `currentCode` is in `renderedCodes`; rebuilds only when `currentCode` was missing or catalog/query changed).
   - Add `let hasSyncedSettingsOnce = false;` in `initPopupApp`, pass `maxUnfilteredOptions` option through `initPopupApp` deps into `createStaffPickerController`, and update `syncSettingsUI(settings)`:
     - If `hasSyncedSettingsOnce && areSettingsEqual(savedSettings, settings)`, `return;` immediately!
     - Store `const prevSettings = savedSettings;` and `hasSyncedSettingsOnce = true;`.
     - Iterate `[key, picker]` over `Object.entries(staffPickers)` paired with `pickerConfigs` (`codeKey`, `nameKey`), calling `picker.syncFromSettings(settings)` only when `!hadPrev || prevSettings[cfg.codeKey] !== settings[cfg.codeKey] || prevSettings[cfg.nameKey] !== settings[cfg.nameKey]`.

2. **Update `extension/src/content/antd-dom-helpers.js`:**
   - Export `export const DEFAULT_MAX_LABEL_TEXT_LENGTH = 200;`.
   - In `buildLabelIndex(root, options = {})`: destructure `maxLabelLength = DEFAULT_MAX_LABEL_TEXT_LENGTH`. Inside `visit(parent, depth)`:
     - Read `const rawText = el.textContent;`.
     - Only if `typeof rawText === "string" && rawText.length > 0 && rawText.length <= maxLabelLength`: compute `const exact = normalizer(rawText);` and update `texts`, `exactMap`, `foldedMap`.
     - Always call `visit(el, depth + 1);` regardless of `rawText.length`.

3. **Update `extension/src/content/consultation-modal-locator.js`:**
   - Import `DEFAULT_MAX_LABEL_TEXT_LENGTH` from `./antd-dom-helpers.js`.
   - In `hasAnyConsultationMarker(container, markerLabels, { maxLabelLength = DEFAULT_MAX_LABEL_TEXT_LENGTH } = {})`: only compute `normalizeConsultationLabel(rawText)` when `typeof rawText === "string" && rawText.length > 0 && rawText.length <= maxLabelLength`, always recursing into `visit(el)`.

4. **Update `extension/src/content/content-main.js` & `extension/src/content/consultation-autofill-engine.js`:**
   - In `content-main.js:673`, pass `container: containerFound.container` to `autofillConsultationForm(...)`.
   - In `consultation-autofill-engine.js`:
     - Import `isFastElementHidden`, `DEFAULT_MAX_LABEL_TEXT_LENGTH`, `buildLabelIndex`, `normalizeDomText`, `queryAllSafe` from `./antd-dom-helpers.js` and `locateConsultationFieldControlFromIndex` from `./consultation-modal-locator.js`.
     - Update `refreshContainer = ({ force = false } = {}) => { ... }`: if `explicitContainer && explicitContainer.isConnected !== false` return `explicitContainer`; if `!force && activeContainer && activeContainer.isConnected !== false` return `activeContainer`; otherwise call `findConsultationContainer({ doc, win })`.
     - Update `waitForConsultationSurgicalSwap` `containerGetter`: pass `() => refreshContainer({ force: true })` so if HIS detaches `initialContainer` during surgical swap, it re-discovers the swapped container accurately!
     - Build `let phaseALabelIndex = buildLabelIndex(activeContainer, { skipHidden: true, normalizer: normalizeConsultationLabel, includeFolded: false, collectTexts: false });` before the Phase A loop, resolve each trigger using `locateConsultationFieldControlFromIndex(phaseALabelIndex, activeContainer, trigger)` (rebuilding only if `activeContainer` changed after `refreshContainer()`).
     - Refactor `collectVisibleBannerSegments(root, win)` to accept `root` and skip hidden nodes via `isFastElementHidden(node)` (zero `getComputedStyle`), and update `readConsultationDemographicsFromDom(doc, win)` to scan deduplicated header/banner elements first (`header, .ant-page-header, [class*="header"], [class*="banner"], [class*="patient"]`) returning early when `genderText && ageYears !== null` before falling back to `doc?.body ?? doc?.documentElement`.

---

## 5. Files to Create/Modify

- `extension/src/popup/popup.js` — Picker render cache, `DEFAULT_MAX_UNFILTERED_OPTIONS = 250`, `areSettingsEqual()`, `syncSettingsUI()` self-echo + per-picker diff guard.
- `extension/src/content/antd-dom-helpers.js` — `DEFAULT_MAX_LABEL_TEXT_LENGTH = 200` guard in `buildLabelIndex`.
- `extension/src/content/consultation-modal-locator.js` — `maxLabelLength` guard in `hasAnyConsultationMarker`.
- `extension/src/content/content-main.js` — Pass `container: containerFound.container` into `autofillConsultationForm`.
- `extension/src/content/consultation-autofill-engine.js` — `refreshContainer` live reuse, shared Phase A `LabelIndex`, header-first + zero-`getComputedStyle` `readConsultationDemographicsFromDom`.
- `extension/test/v510-phase-03-dom-recycling-and-consultation-hardening.test.mjs` — **New:** Phase 03 comprehensive test suite.

---

## 6. Dependencies

- Phase 02 completed (`popup.js` pure ESM split).
- Existing exports in `antd-dom-helpers.js` (`isFastElementHidden`, `buildLabelIndex`, `queryAllSafe`) and `consultation-modal-locator.js` (`locateConsultationFieldControlFromIndex`).

---

## 7. Constraints

- **Zero behavioral regressions** in `filterStaffOptions` search across full catalogs, `syncSettingsUI` cross-tab updates when settings *actually* change, or Consultation surgical-swap re-anchoring when `initialContainer` unmounts.
- **No modifications** to `extension/src/background/*`, `extension/package.json`, or build scripts in Phase 03.
- **Strict 1-Test-Per-Phase Rule:** Verify Phase 03 exclusively with `extension/test/v510-phase-03-dom-recycling-and-consultation-hardening.test.mjs`.

---

## 8. Acceptance Criteria

- [x] With a 1,500-item `staffCatalog`, choosing an option in `<select>` (`change` event) creates `0` new `<option>` nodes; toggling `setting-case-co` + firing echoed `storage.onChanged` creates `0` new `<option>` nodes across all 5 pickers.
- [x] Initial unfiltered render of a 1,500-item `staffCatalog` creates `<= 252` `<option>` nodes per picker (preserving current code + disabled truncation hint), while typing a search query matches item `#1500` cleanly.
- [x] Cross-tab external `storage.onChanged` updates (with different values) still update the affected picker/toggle accurately.
- [x] `buildLabelIndex()` skips normalizing wrapper nodes whose `textContent.length > 200` (spy on custom `normalizer` confirms `0` calls on oversized wrappers) while still locating 100% of nested leaf labels.
- [x] Running `autofillConsultationForm()` from `content-main.js` executes `<= 3` total `findConsultationContainer` + `buildLabelIndex` scans (vs 10 prior) and handles surgical swap container replacement cleanly.
- [x] `readConsultationDemographicsFromDom()` triggers `0` `getComputedStyle()` calls and resolves demographics from header/banner nodes without scanning `document.body` body tables.

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v510-phase-03-dom-recycling-and-consultation-hardening.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v510-phase-03-dom-recycling-and-consultation-hardening.test.mjs`

Required test scenarios:
1. **Picker DOM Recycling & Echo Suppression (`createElement("option")` Spy):** Initialize Popup with a 1,500-item `staffCatalog`, load staff into Settings, reset `optionCreateCount`, trigger `<select>` `change`, click `setting-case-co`, and emit an identical echoed `storage.onChanged` event -> assert `optionCreateCount === 0`; emit an external `storage.onChanged` changing only `consultationChairCode` -> assert only 1 picker updates without rebuilding the other 4.
2. **Unfiltered `<option>` Cap & Full-Catalog Search:** Verify initial `<select>` renders `<= 252` options with disabled truncation hint when catalog has 1,500 items, while typing a query for item `#1499` finds and selects it cleanly.
3. **`buildLabelIndex` & `hasAnyConsultationMarker` `maxLabelLength` Pruning:** Construct a deep DOM tree where outer wrappers have `> 1,000` chars of descendant text; instrument a `normalizer` spy and assert `0` wrapper invocations `> 200` chars while `locateFieldControlFromIndex` and `hasAnyConsultationMarker` still match deep leaf labels.
4. **Consultation Container & Phase A `LabelIndex` Reuse:** Spy on DOM queries / `findConsultationContainer` across `RUN_CONSULTATION_AUTOFILL_FROM_POPUP` (with `container` passed from `content-main.js` and 3 Phase A triggers + surgical swap + Phase B body fill) and assert container/index scan count `<= 3` with 100% filled fields.
5. **Zero-`getComputedStyle` Header-First `readConsultationDemographicsFromDom`:** Instrument `win.getComputedStyle` counter (`assert.equal(gcsCount, 0)`) and large non-header `document.body` spy; verify demographics resolve from `.ant-page-header` / header segment without touching body rows, and still fall back cleanly via `isFastElementHidden` when no header selector is present.
