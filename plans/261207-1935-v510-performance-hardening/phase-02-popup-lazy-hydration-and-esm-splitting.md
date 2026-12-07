# Phase 02: Popup Lazy Hydration & Pure ESM Module Splitting

**Status:** ✅ Completed  
**Dependencies:** Phase 01 (`MESSAGE_TYPES.GET_PATIENT_ADDRESS`, `chuyenVienLoaded` flag in `getReferralStatus`)  
**Single Verification Test:** `extension/test/v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs`

---

## 1. Objective

Eliminate the Tab 1→Tab 2 startup waterfall in Toolbar Popup using confirmed **Option A** (hydrate Tab 2 immediately on Consultation routes, then trigger a non-blocking `GET_PATIENT_ADDRESS` background call; lazy-load Tab 1 only when switching to Tab 1; lazy-load `Chuyển tuyến` referral metadata on first mode toggle when deferred), batch `chrome.storage.local.get` IPCs, and cut Popup static JS parse footprint by ~48% (`335.9 KB → ~175 KB`) by extracting 7 pure UI helpers into `ui-helpers.js` (`AUD-002`, `AUD-003` Layer 1).

---

## 2. Scope

**In Scope:**
- `extension/src/shared/ui-helpers.js` (receive canonical implementations of 7 lightweight pure helpers)
- `extension/src/shared/cover-sheet-domain.js` (re-export `buildMucAEditorUrl` from `ui-helpers.js`)
- `extension/src/shared/preop-domain.js` (re-export `buildPreopDateOptions`, `createDefaultPreopSessionState`, `normalizeDateOffset`, `sanitizePreopSessionState` from `ui-helpers.js`)
- `extension/src/shared/referral-domain.js` (re-export `computeFourFormsDisplay`, `getFourFormLegendEntries` from `ui-helpers.js`)
- `extension/src/shared/discharge-settings.js` (add batched `loadPopupLocalPreferences`)
- `extension/src/popup/popup.js` (update imports to `ui-helpers.js`, bidirectional lazy tab hydration + Option A `GET_PATIENT_ADDRESS`, lazy `Chuyển tuyến` toggle hydration, batched local preferences, unified `pagehide` legend cleanup)
- `extension/test/v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs`

**Out of Scope:**
- Settings `<option>` recycling and self-echo suppression (`AUD-004` — Phase 03)
- Content script DOM locators and autofill engines (`AUD-005` — Phase 03)
- `esbuild` production bundle pipeline (`AUD-003` Layer 2 — Phase 04)

---

## 3. Requirements

### Functional
1. **Pure ESM Module Splitting (`AUD-003` Layer 1):**
   - Move the 7 lightweight helpers used by `popup.js` into `extension/src/shared/ui-helpers.js` without adding any dependency from `ui-helpers.js` onto `cover-sheet-domain.js`, `preop-domain.js`, or `referral-domain.js`:
     - `buildMucAEditorUrl`
     - `buildPreopDateOptions`, `createDefaultPreopSessionState`, `normalizeDateOffset`, `sanitizePreopSessionState`
     - `computeFourFormsDisplay`, `getFourFormLegendEntries`
   - Re-export those 7 symbols from their original domain files (`cover-sheet-domain.js`, `preop-domain.js`, `referral-domain.js`) so every background service and existing test import continues to work identically.
   - Update `extension/src/popup/popup.js` to import all 7 from `../shared/ui-helpers.js` and remove all static imports of `cover-sheet-domain.js`, `preop-domain.js`, and `referral-domain.js`.

2. **Batched Local Preferences IPC (`discharge-settings.js` + `popup.js`):**
   - Provide `loadPopupLocalPreferences(deps)` in `discharge-settings.js` reading `[STORAGE_KEYS.DISCHARGE_SETTINGS, STORAGE_KEYS.FORM_LEGEND_OPEN]` in a single `storage.get([...])` call and returning `{ settings, formLegendOpen }`.
   - Call `loadPopupLocalPreferences` inside `initPopupApp()`'s startup `Promise.all` instead of calling `loadDischargeSettings` + `loadFormLegendOpen` separately.

3. **Bidirectional Active-Tab-Only Hydration & Option A Background Address (`popup.js` — `AUD-002`):**
   - **Startup on Tab 1 (`discharge` active):** Keep existing parallel `Promise.allSettled([hydrateCoverSheetStatus(), hydrateReferralStatus()])` behavior, marking `dischargeLazyLoaded = true`, while Tab 2 remains lazy until tab switch.
   - **Startup on Tab 2 (`consultation` active):**
     - Do **NOT** await or start `hydrateCoverSheetStatus()` or `hydrateReferralStatus()` before Tab 2!
     - Set `startupComplete = true` and immediately execute `await Promise.allSettled(tab2Tasks)` (`hydratePreopState()`, `checkConsultationStatus()`, `checkMucAStatus()`).
     - After `tab2Tasks` settle, invoke non-blocking `void hydrateBackgroundPatientAddress()` (Option A): only when `!cleanedUp && activePatientId && hasAuthToken && !patientAddress && !dischargeLazyLoaded`, send `GET_PATIENT_ADDRESS` and apply `patientAddress` if `seq === addressFetchSeq && !cleanedUp && !patientAddress`.
   - **Lazy Tab 1 on Switch (`ariaTabs` `onSelect("discharge")`):** When switching to `"discharge"` with `!dischargeLazyLoaded && hasAuthToken && (activePatientId || activeConsultationId)`, mark `dischargeLazyLoaded = true` and run `Promise.allSettled` for `hydrateReferralStatus()` plus `hydrateCoverSheetStatus()` **only if `!coverSheetChecked`** (reusing cover sheet / Mục A state already fetched by Tab 2's `checkMucAStatus()`).
   - **Lazy `Chuyển tuyến` Toggle Hydration:** Track `chuyenVienHydrated` in Popup state (defaulting to `true` when `payload.chuyenVienLoaded !== false` so existing minimal test mocks keep `0` toggle RPCs, and `false` when `payload.chuyenVienLoaded === false`). When switching mode to `CHUYEN_TUYEN` while `referralState.checked && !chuyenVienHydrated && activePatientId && hasAuthToken`, issue 1 `GET_REFERRAL_STATUS` (`mode: "chuyen_tuyen"`) to populate P054 metadata on demand, then `0` RPCs on subsequent toggles.

### Non-Functional
- Keep `extension/src/shared/ui-helpers.js` 100% pure ESM (zero `chrome.*`, `window`, or `document`).
- Popup static import graph total size (`popup.js` + transitive static imports) must drop below `195 KB` (`<= 8` modules).
- Guard background `GET_PATIENT_ADDRESS` against stale async writes after `pagehide` (`cleanedUp`) or after Tab 1 hydration already populated `patientAddress`.

---

## 4. How to Implement

1. **Relocate 7 Helpers into `extension/src/shared/ui-helpers.js`:**
   - Verify `ui-helpers.js` only imports from `./constants.js` and `./url-parser.js` (no circular or heavy domain imports).
   - Copy/move the exact implementations (plus any private helper constants/functions they exclusively use, such as `VALID_STAGE_SET`, `STRICT_DATE_KEY_REGEX`, `FOUR_FORM_SPECS_BY_MODE`, `DISCHARGE_FOUR_FORM_SPECS`, `REFERRAL_FOUR_FORM_SPECS`, `MUC_A_API_PATH`, `MUC_A_FORM_CODE`, `MUC_A_REPORT_CODE`, `MUC_A_REPORT_ID`, `COVER_SHEET_EDITOR_QUERY_DEFAULTS`, `HIS_WEB_ORIGIN`, etc. already in `constants.js`) into `ui-helpers.js`.
   - Ensure zero duplication by importing + re-exporting those exact 7 symbols in `cover-sheet-domain.js`, `preop-domain.js`, and `referral-domain.js` (if any helper like `isPlainObject`, `isValidDateKey`, or `normalizeDischargeMode` is needed in both, keep small pure primitives in `ui-helpers.js` or `constants.js` and import them into the domain files — avoiding circular imports by making `ui-helpers.js` strictly lower in the DAG than `*-domain.js`).
   - Check the exact import DAG order: `constants.js` -> `url-parser.js` -> `ui-helpers.js` -> `*-domain.js`. Verify zero circular dependencies!

2. **Update `extension/src/shared/discharge-settings.js`:**
   - Add and export `async function loadPopupLocalPreferences(deps = {})`:
     - If `!isExtensionContextValid(runtime) || !storage || typeof storage.get !== "function"`, return `{ settings: { ...DEFAULT_DISCHARGE_SETTINGS }, formLegendOpen: false }`.
     - Execute `const stored = await storage.get([STORAGE_KEYS.DISCHARGE_SETTINGS, STORAGE_KEYS.FORM_LEGEND_OPEN]);` inside `try/catch`.
     - Return `{ settings: sanitizeDischargeSettings(stored?.[STORAGE_KEYS.DISCHARGE_SETTINGS]), formLegendOpen: Boolean(stored?.[STORAGE_KEYS.FORM_LEGEND_OPEN]) }`.

3. **Update `extension/src/popup/popup.js`:**
   - Replace imports from `cover-sheet-domain.js`, `preop-domain.js`, and `referral-domain.js` with `../shared/ui-helpers.js`.
   - Add state variables: `let dischargeLazyLoaded = false;`, `let chuyenVienHydrated = false;`, `let addressFetchSeq = 0;`.
   - Use `loadPopupLocalPreferences` in the startup `Promise.all` and apply `formLegendOpen` synchronously once DOM elements exist (replacing the separate `loadFormLegendOpen(...)` call).
   - Register `stopObservingLegend` cleanup directly inside `cleanupPopupResources()` instead of adding a second `win.addEventListener("pagehide", ...)`.
   - Add `async function hydrateBackgroundPatientAddress()`:
     - Guard: `if (cleanedUp || !activePatientId || !hasAuthToken || patientAddress || dischargeLazyLoaded || !runtime?.sendMessage) return null;`.
     - Increment `const reqSeq = ++addressFetchSeq;`, call `sendRuntimeRpc(MESSAGE_TYPES.GET_PATIENT_ADDRESS, { nbDotDieuTriId: activePatientId })`.
     - If `reqSeq === addressFetchSeq && !cleanedUp && !patientAddress && res?.ok && typeof res.data?.patientAddress === "string" && res.data.patientAddress.trim() !== ""`: normalize whitespace, assign `patientAddress`, and call `syncPatientAddressUI()`.
   - Branch startup hydration cleanly on `ariaTabs.getActiveTab()`:
     - If `"consultation"`: set `startupComplete = true`, build `tab2Tasks`, `await Promise.allSettled(tab2Tasks)`, then `void hydrateBackgroundPatientAddress()` (non-blocking!).
     - Otherwise (`"discharge"`): mark `dischargeLazyLoaded = true`, `await Promise.allSettled([hydrateCoverSheetStatus(), hydrateReferralStatus()])`, then set `startupComplete = true`.
   - In `ariaTabs` `onSelect`:
     - Keep Tab 2 lazy-load block.
     - Add Tab 1 lazy-load block when `tabName === "discharge"` and `!dischargeLazyLoaded`: set `dischargeLazyLoaded = true`, run `Promise.allSettled([!coverSheetChecked ? hydrateCoverSheetStatus() : null, hydrateReferralStatus()].filter(Boolean))`.
   - In `applyReferralPayload`:
     - Update `chuyenVienHydrated`: if `payload.chuyenVienLoaded === false`, set `chuyenVienHydrated = Boolean(payload.hasExistingReferral || mergedForms?.P054?.exists)`; else set `chuyenVienHydrated = true`.
   - In `switchPopupDischargeMode(nextMode)`:
     - When `normalized === DISCHARGE_MODES.CHUYEN_TUYEN && referralState.checked && !chuyenVienHydrated && activePatientId && hasAuthToken`: call `void hydrateReferralStatus()` (note: `hydrateReferralStatus` reads `activeDischargeMode`, which is updated to `normalized` right before the call!).

---

## 5. Files to Create/Modify

- `extension/src/shared/ui-helpers.js` — Canonical home for the 7 lightweight Popup helpers (imports only `constants.js` and `url-parser.js`).
- `extension/src/shared/cover-sheet-domain.js` — Import and re-export `buildMucAEditorUrl` from `./ui-helpers.js`.
- `extension/src/shared/preop-domain.js` — Import and re-export `buildPreopDateOptions`, `createDefaultPreopSessionState`, `normalizeDateOffset`, `sanitizePreopSessionState` from `./ui-helpers.js`.
- `extension/src/shared/referral-domain.js` — Import and re-export `computeFourFormsDisplay`, `getFourFormLegendEntries` from `./ui-helpers.js`.
- `extension/src/shared/discharge-settings.js` — Add `loadPopupLocalPreferences`.
- `extension/src/popup/popup.js` — Switch imports to `ui-helpers.js`, use batched preferences, bidirectional lazy tab hydration, Option A background `GET_PATIENT_ADDRESS`, and lazy `Chuyển tuyến` hydration.
- `extension/test/v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs` — **New:** Phase 02 comprehensive test suite.

---

## 6. Dependencies

- Phase 01 completed (`GET_PATIENT_ADDRESS` RPC and `chuyenVienLoaded` metadata in `GET_REFERRAL_STATUS`).

---

## 7. Constraints

- **Zero circular ES module imports** between `ui-helpers.js` and `*-domain.js`.
- **100% API compatibility:** All existing exports of `cover-sheet-domain.js`, `preop-domain.js`, and `referral-domain.js` must remain exported with identical signatures and behavior.
- **No modifications** to `extension/src/background/*`, `extension/src/content/*`, or `extension/package.json` in Phase 02.
- **Strict 1-Test-Per-Phase Rule:** Verify Phase 02 exclusively with `extension/test/v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs`.

---

## 8. Acceptance Criteria

- [x] Static import trace of `extension/src/popup/popup.js` contains `<= 8` modules and `< 195 KB` total source size, with zero direct or transitive imports of `cover-sheet-domain.js`, `preop-domain.js`, or `referral-domain.js`.
- [x] `extension/src/shared/ui-helpers.js` has zero imports from `*-domain.js`, `chrome.*`, `window`, or `document`.
- [x] Re-exported functions on `cover-sheet-domain.js`, `preop-domain.js`, and `referral-domain.js` are reference-identical (`===`) to `ui-helpers.js` exports.
- [x] `initPopupApp()` performs exactly `1` `storage.local.get` call during startup (`[DISCHARGE_SETTINGS, FORM_LEGEND_OPEN]`).
- [x] Opening Popup on `consultation_create` / `consultation_detail` runs Tab 2 RPCs immediately with `0` `GET_REFERRAL_STATUS` calls, then fires `1` non-blocking `GET_PATIENT_ADDRESS` call after Tab 2 settles, and switching to Tab 1 lazily loads `GET_REFERRAL_STATUS` without duplicate `GET_COVER_SHEET_STATUS`.
- [x] Opening Popup in `ra_vien` mode (`chuyenVienLoaded: false`) triggers `1` lazy `GET_REFERRAL_STATUS` (`mode: "chuyen_tuyen"`) on first toggle to `Chuyển tuyến` and `0` RPCs on subsequent toggles.

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs`

Required test scenarios:
1. **Static Import Graph & Purity Audit:** Walk `popup.js` static imports programmatically to assert `< 195 KB` total source, `<= 8` modules, zero transitive imports of `cover-sheet-domain.js`/`preop-domain.js`/`referral-domain.js`, zero circular imports, and strict purity of `ui-helpers.js`.
2. **Re-Export Parity:** Verify `===` export identity and functional parity for all 7 relocated helpers across `ui-helpers.js` and original domain modules.
3. **Batched `storage.local.get` Startup:** Spy on `storage.get` during `initPopupApp()` and verify exactly `1` call requesting `[STORAGE_KEYS.DISCHARGE_SETTINGS, STORAGE_KEYS.FORM_LEGEND_OPEN]` with `formLegendOpen` applied accurately.
4. **Consultation Route Tab 2 Instant Hydration + Option A Background Address + Lazy Tab 1:** Simulate `consultation_create` route, assert `GET_PREOP_PIPELINE_STATE`, `GET_CONSULTATION_STATUS`, and `GET_COVER_SHEET_STATUS` execute before any `GET_REFERRAL_STATUS`, `GET_PATIENT_ADDRESS` fires non-blocking after Tab 2 settles to hydrate `#patient-address-value`, and clicking `#tab-discharge` triggers `GET_REFERRAL_STATUS` with `0` duplicate `GET_COVER_SHEET_STATUS`.
5. **Race Guard & Lazy `Chuyển tuyến` Toggle:** Verify `GET_PATIENT_ADDRESS` ignores stale/post-`pagehide` responses, and verify `ra_vien` (`chuyenVienLoaded: false`) triggers `1` `GET_REFERRAL_STATUS` (`mode: "chuyen_tuyen"`) on first toggle and `0` on subsequent toggles.
