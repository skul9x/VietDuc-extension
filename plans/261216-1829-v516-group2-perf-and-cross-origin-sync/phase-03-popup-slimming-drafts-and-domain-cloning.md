# Phase 03: Popup Slimming, Draft Dirty-Check & Domain Cloning

**Status:** ✅ Completed  
**Wave:** Wave 2C (Popup Slimming, Draft Dirty-Check & Domain Clone/Scan)  
**Covers:** `PERF-022`, `PERF-023`, `PERF-014`, `PERF-015`

---

## 1. Objective

Reduce `popup.js`'s static module closure from 8 to 6 modules (-21.82 KB raw) by moving 4 pure helpers into `ui-helpers.js`, eliminate hidden Settings `<select>` rendering on startup and cap short-query staff picker results, eliminate redundant ~20.3 KB Mục A draft storage writes and duplicate startup `syncCoverSheetUI()` passes, and cut 40–65% of redundant `structuredClone` allocations and multi-pass `phieu-in` array scans across clinical signing domains.

---

## 2. Scope

**In Scope:**
- `extension/src/shared/ui-helpers.js` & `extension/src/shared/discharge-domain.js`: Move `normalizeDiagnosis`, `normalizeTemplateCase`, `normalizeDischargeMode`, and `formatDoctorDisplay` into `ui-helpers.js` and re-export from `discharge-domain.js`.
- `extension/src/shared/discharge-settings.js`: Import `normalizeDischargeMode` and `normalizeTemplateCase` from `ui-helpers.js`.
- `extension/src/popup/popup.js`: Import the 4 helpers from `ui-helpers.js` (dropping `discharge-domain.js` & `his-parser.js`), defer Settings `<select>` `<option>` DOM creation in both `syncSettingsUI()` and `loadStaffDirectory()` while `#settings-section` is hidden, enforce `maxOptions` cap on filtered staff queries with `Map<ma, staff>` lookup and `DocumentFragment` + `replaceChildren()`, dirty-check Mục A draft writes, guard `revertMucAReasonOverride()` when `null`, deduplicate startup `syncCoverSheetUI()` / `syncReferralUI()`, and compute `extractReasonFromNgoaiKhoa()` once per keystroke.
- `extension/src/shared/cover-sheet-domain.js`, `extension/src/shared/muc-a-domain.js`, `extension/src/shared/preop-domain.js`: Eliminate redundant multi-pass cloning of nested plain objects inside `flattenCoverSheetDuLieu`, `flattenCoverSheetLevel2DuLieu`, `flattenMucBDuLieu`, and `flattenMucADuLieu`, add `{ cloneInput = true }` option across flatten/sign builders (passing `false` internally from `cover-sheet-service.js`, `muc-a-service.js`, and `preop-service.js`), and copy `editorData` shallowly without deep-cloning `editorData.dsToDieuTri` in `buildP088TrinhKyPayload()`.
- `extension/src/shared/referral-domain.js`: Single-pass `phieuInPayload.data` indexing in `selectModeForms()` (with per-item spec deduplication and `{ cloneEntries = true }`), $O(N)$ max-scan `pickNewestEntry()`, single-loop `signedItems`/`unsignedItems` partitioning without double-cloning in `extractFourFormStatuses()`, and single-loop `dsChuKy` resolution/counting in `extractDirectorTwoFormStatus()`.
- `extension/test/v516-phase-03-popup-slimming-drafts-and-cloning.test.mjs`.

**Out of Scope:**
- Service Worker network, auth, and cache work (Phase 01).
- Content Script DOM, lazy boot, and consultation split (Phase 02).
- Cross-origin workflow state sharing (Phase 04).
- Group 3 `PERF-016` $O(N)$ refactors in `his-parser.js` / `cover-sheet-domain.js` or `resolveConsultationStaff` (`PERF-024`).

---

## 3. Requirements

### Functional
1. **Popup Static Closure Reduction & Lazy Settings Pickers (`PERF-022`):**
   - `popup.js` static import graph must drop `discharge-domain.js` and `his-parser.js`, achieving `<= 6` static modules total while preserving `ui-helpers.js` purity (`constants.js` and `url-parser.js` imports only).
   - `discharge-domain.js` must re-export `normalizeDiagnosis`, `normalizeTemplateCase`, `normalizeDischargeMode`, and `formatDoctorDisplay` with strict `===` identity to `ui-helpers.js`.
   - While `#settings-section` is `hidden`, both `syncSettingsUI()` and `loadStaffDirectory()` must update internal JS state (`currentCode`/`currentName`, `staffByCodeMap`, and `settingsPickersDirty = true`) without creating `<option>` DOM nodes in the 5 staff `<select>` pickers. Opening Settings (via `setSettingsOpen(true)`) renders the pickers once if dirty, and subsequent updates while Settings is open render immediately.
   - `createSearchableStaffPicker()` / `renderOptions()` must apply `maxOptions` truncation to **both** empty and non-empty filtered queries (preserving `currentCode` inside the slice if matched at `index >= maxOptions`, while only prepending a synthetic missing `currentCode` entry when `!trimmedQuery`), pre-index staff lookup via `Map`, and commit options via `DocumentFragment` + `replaceChildren(fragment)` (with minimal-DOM fallback).

2. **Mục A Draft Dirty-Check & Startup `sync*UI()` Deduplication (`PERF-023`):**
   - `persistMucADraftSnapshot()` must compare normalized incoming `{ ngoaiKhoa, reasonOverride }` against `mucADraftsCache` and skip `chrome.storage.local.set` when identical (or when blank and no entry exists in `mucADraftsCache`).
   - `clearMucADraftState({ persist: true })` must skip `storage.local.set` when `patientId` has no stored draft in `mucADraftsCache`.
   - `revertMucAReasonOverride()` must early-return without setting `mucADraftDirty = true` when `mucADraftReasonOverride === null`.
   - Order Popup startup initialization so `tabInfo` is resolved before initial UI sync and coalesce redundant startup `syncCoverSheetUI()` / `syncReferralUI()` calls; avoid computing `extractReasonFromNgoaiKhoa()` twice per `#muc-a-ngoai-khoa` keystroke.

3. **Targeted Cloning & Internal `{ cloneInput = false }` Fast-Paths (`PERF-014`):**
   - Eliminate redundant multi-pass cloning of nested plain objects inside `flattenCoverSheetDuLieu()`, `flattenCoverSheetLevel2DuLieu()`, `flattenMucBDuLieu()`, and `flattenMucADuLieu()` (avoid cloning `savedData`, then re-cloning child properties in `flattenOneLevelPlainObjects()`, then re-cloning `cdTuVong`/`duLieu1` a third time; note `cloneJsonSafe` already returns early on primitives).
   - `flattenCoverSheetDuLieu()`, `buildTrinhKyPayload()`, `flattenCoverSheetLevel2DuLieu()`, `buildCoverSheetLevel2TrinhKyPayload()`, `flattenMucBDuLieu()`, `buildMucBTrinhKyPayload()`, `flattenMucADuLieu()`, `buildMucATrinhKyPayload()`, `mergeP088PatchedSheet()`, and `buildP088TrinhKyPayload()` must accept `{ cloneInput = true }`: default `true` guarantees immutability for external/test callers, while when `cloneInput === false` internal service callers (`cover-sheet-service.js` P478 L1/L2 & Mục B, `muc-a-service.js`, `preop-service.js`) reference freshly owned objects directly right before `JSON.stringify()`.
   - `buildP088TrinhKyPayload()` must copy `editorData` shallowly (`{ ...editorData, dsToDieuTri: [...] }`) without deep-cloning `editorData.dsToDieuTri` since it immediately replaces `dsToDieuTri`.

4. **Single-Pass `phieu-in` Indexing & Partitioning (`PERF-015`):**
   - `selectModeForms()` must index `phieuInPayload.data` in a single pass against `Map`s built from `specs` (`ma` / `baoCaoId`), deduplicating matched specs per `item` so an entry matching both `ma` and `baoCaoId` is added at most once, and support `{ cloneEntries = true }` so `extractFourFormStatuses()` passes `{ cloneEntries: false }` and clones surviving entries only once.
   - `pickNewestEntry()` must use a single-pass $O(N)$ max-scan instead of `.map().sort()[0]`, preserving identical ordering/tie-breaking.
   - `extractFourFormStatuses()` must partition `signedItems` and `unsignedItems` in one loop (evaluating `isFormEntrySigned()` once per item) without re-cloning items already cloned.
   - `extractDirectorTwoFormStatus()` must derive `level1DigitallySigned` and `level2Assigned` directly from the already-found `level1Entry` / `level2Raw` (eliminating 2 extra `dsChuKy` scans per entry) and accumulate overall `assignedCount`/`readyCount`/`blockedCount` in the outer loop (eliminating the 3 `.filter().length` passes).

### Non-Functional
- Maintain zero `classList` usage and zero `innerHTML` usage in `popup.js`.
- Maintain strict `ui-helpers.js` purity (zero `window`, `document`, `chrome.*`, `.toISOString()`).
- Preserve byte-for-byte JSON parity on all P478, Mục A, Mục B, P088, and 4-form/2-form referral outputs.

---

## 4. How to Implement

1. **`extension/src/shared/ui-helpers.js`, `discharge-domain.js`, `discharge-settings.js` (`PERF-022`):**
   - Copy/move `normalizeDiagnosis`, `normalizeTemplateCase`, `normalizeDischargeMode`, and `formatDoctorDisplay` (and any tiny regex/constant helpers they depend on, using only `constants.js` primitives) into `ui-helpers.js`. Verify zero `toISOString()`, `window`, `document`, or `chrome.*` calls are introduced.
   - Replace their definitions in `discharge-domain.js` with `export { ... } from "./ui-helpers.js"`.
   - Update `discharge-settings.js` (`L2`) and `popup.js` (`L19-24`) to import those functions from `./ui-helpers.js` / `../shared/ui-helpers.js`.

2. **`extension/src/popup/popup.js` (`PERF-022`, `PERF-023`):**
   - **Settings Pickers:** Add `let settingsPickersDirty = false;` and `const staffByCodeMap = new Map();` rebuilt when `staffCatalog` loads. Inside both `syncSettingsUI()` and `loadStaffDirectory()`, if `settingsSection?.hidden === true`, update internal picker state (`currentCode`/`currentName`) and set `settingsPickersDirty = true` without creating `<option>` DOM nodes (`setValue(val, { deferRender: isSettingsHidden })`). Inside `setSettingsOpen(true)`, flush `renderAllStaffPickerOptions()` once if `settingsPickersDirty` and reset `settingsPickersDirty = false`.
   - **Picker `renderOptions()`:** Remove the `!trimmedQuery &&` truncation guard so `.slice(0, maxOptions)` applies to **both** filtered and unfiltered matches; if `currentCode` is present in the filtered list at `index >= maxOptions`, move it to the front of the slice (while still only prepending a synthetic missing `currentCode` entry when `!trimmedQuery`). Build `<option>` elements inside a `DocumentFragment` and commit via `selectEl.replaceChildren(fragment)` (falling back to `clearElement` + `appendChild` when `replaceChildren` is unavailable in minimal mocks).
   - **Mục A Dirty-Check & Startup Sync:** Compare incoming `{ ngoaiKhoa, reasonOverride }` against `getMucADraftFromMap(mucADraftsCache, patientId)` before mutating/writing `MUC_A_DRAFTS`. Guard `clearMucADraftState({ persist: true })` on `Boolean(getMucADraftFromMap(mucADraftsCache, activePatientId))`. Guard `revertMucAReasonOverride()` with `if (mucADraftReasonOverride === null) return false;`. Ensure `tabInfo` is initialized before `syncSettingsUI()`, remove duplicate startup `syncCoverSheetUI()` bursts, and pass precomputed `extractedReason` in the Mục A `input` handler so `extractReasonFromNgoaiKhoa()` runs once per keystroke.

3. **`cover-sheet-domain.js`, `muc-a-domain.js`, `preop-domain.js` & SW Services (`PERF-014`):**
   - Add `{ cloneInput = true } = {}` to `flattenCoverSheetDuLieu`, `buildTrinhKyPayload`, `flattenCoverSheetLevel2DuLieu`, `buildCoverSheetLevel2TrinhKyPayload`, `flattenMucBDuLieu`, `buildMucBTrinhKyPayload`, `flattenMucADuLieu`, `buildMucATrinhKyPayload`, `mergeP088PatchedSheet`, and `buildP088TrinhKyPayload`.
   - Inside `flattenCoverSheetDuLieu`, `flattenCoverSheetLevel2DuLieu`, `flattenMucBDuLieu`, and `flattenMucADuLieu`: eliminate redundant 2×–3× cloning of already-cloned sub-objects (and when `cloneInput === false`, copy shallowly/mutate only the newly flattened keys and reference owned nested properties directly without `cloneJsonSafe()`).
   - In `buildP088TrinhKyPayload()`, replace `cloneJsonSafe(editorData)` with `{ ...editorData, dsToDieuTri: [...] }`, skipping any clone of `editorData.dsToDieuTri`.
   - Pass `{ cloneInput: false }` from `cover-sheet-service.js` (P478 L1, P478 L2, Mục B), `muc-a-service.js`, and `preop-service.js` right before `JSON.stringify()`.

4. **`extension/src/shared/referral-domain.js` (`PERF-015`):**
   - In `selectModeForms(phieuInPayload, specs, { cloneEntries = true } = {})`: build `byMa` and `byId` `Map`s from `specs`; iterate `phieuInPayload.data` once using a per-item `matchedSpecs = new Set()` to collect matched groups per spec key without duplicates, cloning entries only when `cloneEntries !== false`. Pass `{ cloneEntries: false }` from `extractFourFormStatuses()` so surviving entries are cloned once.
   - Replace `pickNewestEntry()` `.map().sort()[0]` with a single `for` loop tracking the best entry by timestamp/ID comparison.
   - In `extractFourFormStatuses()` and `extractDirectorTwoFormStatus()`: combine duplicate `.filter()` / `isFormEntrySigned()` / `.map()` checks into single-pass loops without re-cloning already-copied entries, derive `level1DigitallySigned`/`level2Assigned` from `level1Entry`/`level2Raw`, and accumulate `assignedCount`/`readyCount`/`blockedCount` in the outer loop.

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Modify | `extension/src/shared/ui-helpers.js` | Host `normalizeDiagnosis`, `normalizeTemplateCase`, `normalizeDischargeMode`, `formatDoctorDisplay` with zero new disallowed deps |
| Modify | `extension/src/shared/discharge-domain.js` | Re-export the 4 moved helpers from `ui-helpers.js` |
| Modify | `extension/src/shared/discharge-settings.js` | Import normalizers from `ui-helpers.js` instead of `discharge-domain.js` |
| Modify | `extension/src/popup/popup.js` | Drop `discharge-domain.js`, lazy Settings pickers + `maxOptions` search cap, Mục A dirty-check, deduplicated startup `syncCoverSheetUI` |
| Modify | `extension/src/shared/cover-sheet-domain.js` | Eliminate multi-pass flatten cloning + `{ cloneInput = true }` on P478 L1/L2 and Mục B builders |
| Modify | `extension/src/shared/muc-a-domain.js` | Eliminate multi-pass flatten cloning + `{ cloneInput = true }` on `flattenMucADuLieu` / `buildMucATrinhKyPayload` |
| Modify | `extension/src/shared/preop-domain.js` | `{ cloneInput = true }` on P088 merge/sign builders; skip cloning `editorData.dsToDieuTri` |
| Modify | `extension/src/shared/referral-domain.js` | Single-pass `selectModeForms` (`{ cloneEntries }`), $O(N)$ `pickNewestEntry`, single-loop status/director extraction |
| Modify | `extension/src/background/cover-sheet-service.js` | Pass `{ cloneInput: false }` before `JSON.stringify()` |
| Modify | `extension/src/background/muc-a-service.js` | Pass `{ cloneInput: false }` before `JSON.stringify()` |
| Modify | `extension/src/background/preop-service.js` | Pass `{ cloneInput: false }` before `JSON.stringify()` |
| Create | `extension/test/v516-phase-03-popup-slimming-drafts-and-cloning.test.mjs` | Single comprehensive verification suite for Wave 2C |

---

## 6. Dependencies

- `v5.15` codebase baseline (`popup.js`, `ui-helpers.js`, `discharge-settings.js`, `*-domain.js`, `*-service.js`).
- Independent of Phases 01, 02, and 04; Phase 05 reconciles `v510-phase-02` (`<= 6` modules budget check) and any legacy tests checking Settings startup `<option>` count.

---

## 7. Constraints

- **Popup Module Budget:** `popup.js` static closure must drop to `<= 6` modules and `< 240 KB` raw source (well under the `< 260 KB` ceiling).
- **UI Helpers Purity:** `ui-helpers.js` imports must remain strictly limited to `constants.js` and `url-parser.js`; zero `window`, `document`, `chrome.*`, or `.toISOString()`.
- **Public Immutability:** Calling domain payload builders without `{ cloneInput: false }` must never mutate caller-provided input objects.
- **Zero `classList` / `innerHTML`:** Preserve `popup.js` DOM styling rules (`className` / attributes only).

---

## 8. Acceptance Criteria

1. `popup.js` static import closure contains `<= 6` modules, excludes `discharge-domain.js` and `his-parser.js`, and preserves strict `===` identity between `ui-helpers.js` and `discharge-domain.js`.
2. Opening Popup with `#settings-section` hidden creates **0** `<option>` elements in the 5 staff `<select>` pickers (both on initial `syncSettingsUI()` and when `loadStaffDirectory()` completes while hidden); opening Settings renders them, and typing a 1-character search caps rendered `<option>` count to `<= maxOptions + 2`.
3. Persisting an unchanged Mục A draft, clearing a patient with no stored draft, and calling `revertMucAReasonOverride()` when `null` produce **0** `chrome.storage.local.set` calls; initial startup calls `syncCoverSheetUI()` at most once per auth/settings cycle.
4. P478, Mục B, Mục A (`muc-a-603797`), and P088 (`preop-597314`) builders produce identical JSON strings with `{ cloneInput: false }` and `{ cloneInput: true }`, while `{ cloneInput: true }` guarantees input non-mutation.
5. `selectModeForms()`, `extractFourFormStatuses()`, and `extractDirectorTwoFormStatus()` produce identical structured results on multi-form/multi-prescription fixtures in a single `phieuInPayload.data` pass.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v516-phase-03-popup-slimming-drafts-and-cloning.test.mjs`
- **Required Verification Coverage (Node.js `node:test` & `node:assert/strict`):**
  - **Popup Static Graph & Purity (`PERF-022`):** Audit static imports of `popup.js` (`<= 6` modules, excludes `discharge-domain.js` and `his-parser.js`), `ui-helpers.js` allowed deps (`constants.js`, `url-parser.js`), and `===` identity with `discharge-domain.js`.
  - **Lazy Settings Pickers & Filtered Cap (`PERF-022`):** Mount Popup DOM with `#settings-section` hidden and 1,500 staff rows; assert 0 `<option>` nodes created during startup, verify `<option>` rendering upon clicking Settings open, and verify typing `"a"` caps `<option>` count (`<= 252`) while keeping a selected match outside top 250.
  - **Mục A Draft Dirty-Check & Startup Sync (`PERF-023`):** Spy on `chrome.storage.local.set` and assert 0 writes on unchanged draft, 0 writes on clearing absent draft, and 0 writes / non-dirty state on `revertMucAReasonOverride()` when `null`; assert `syncCoverSheetUI` runs without 4× startup bursts.
  - **Cloning Parity & Immutability (`PERF-014`):** Compare `JSON.stringify` outputs between default `{ cloneInput: true }` and `{ cloneInput: false }` on `muc-a-603797`, `preop-597314`, P478, and Mục B fixtures; assert caller objects remain unmutated under default `{ cloneInput: true }`.
  - **Single-Pass Referral Domain (`PERF-015`):** Test `selectModeForms()`, `extractFourFormStatuses()`, and `extractDirectorTwoFormStatus()` on multi-item prescription fixtures (`P025`/`P060` + `P036`/`P054`), verifying exact parity and $O(N)$ `pickNewestEntry` ordering.
