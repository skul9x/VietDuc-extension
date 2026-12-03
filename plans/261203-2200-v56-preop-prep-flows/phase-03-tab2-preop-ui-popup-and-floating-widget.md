# Phase 03: Tab 2 Pre-Op UI in Popup & Shadow DOM Floating Widget

**Status:** ✅ Completed  
**Dependencies:** Phases 01 & 02 (`constants.js`, `preop-domain.js`, `ui-helpers.js`, `preop-service.js`, `his-api-service.js`)  
**Single Verification Test:** `extension/test/v56-phase-03-tab2-preop-ui.test.mjs`

---

## 1. Objective

Implement the compact Pre-Operative Preparation control group at the very top of Tab 2 (`Làm Hội chẩn`, directly above `Tự động điền Hội chẩn`) in both the Extension Popup (`popup.html`, `popup.css`, `popup.js`) and the Shadow DOM Floating Widget (`floating-widget.js`, `content-main.js`), keeping zero HIS page reload after actions, strict sequential button gating, `Mổ lưng` & `+1 ngày (Ngày mai)` defaults, and cross-surface synchronization.

---

## 2. Scope

**In Scope:**
- `extension/src/popup/popup.html`
- `extension/src/popup/popup.css`
- `extension/src/popup/popup.js`
- `extension/src/content/floating-widget.js`
- `extension/src/content/content-main.js`
- `extension/test/v56-phase-03-tab2-preop-ui.test.mjs`

**Out of Scope:**
- Speed Dial launcher changes or Settings view schema changes
- Showing Floating Widget on `/to-dieu-tri/{id}` routes (stays on existing patient detail and consultation routes per Brief)
- Anonymized fixtures and legacy test reconciliation (Phase 04)

---

## 3. Dependencies

- Phase 01 (`PREOP_STAGES`, `PREOP_CARE_DEFAULT_DATE_OFFSET`, `PREOP_MEAL_DEFAULT_DATE_OFFSET`, `MESSAGE_TYPES`, `buildPreopDateOptions`, `computePreopPanelDisplay`)
- Phase 02 (`GET_PREOP_PIPELINE_STATE`, `RUN_PREOP_CARE_LEVEL2`, `RUN_PREOP_ENEMA`, `RUN_PREOP_MEDICINE`, `RUN_PREOP_MEAL`, `PREOP_PIPELINE_UPDATED`)

---

## 4. Requirements

### Functional
1. **Top-of-Tab-2 DOM Layout & WAI-ARIA Accessibility (Popup & Floating Widget):**
   Insert `#preop-prep-section` (Popup) / `.preop-prep-section` (Widget) as the **first child** of `#panel-consultation`, above `consultationAutofillSection`:
   - **Header row:** Title `"Chuẩn bị mổ cột sống"` + Stage Badge (`#preop-stage-badge` / `.preop-stage-badge`).
   - **Block A (`Chăm sóc cấp 2`):**
     - Date row: `<label for="preop-care-date-select">` `"Ngày y lệnh:"` + `<select id="preop-care-date-select" class="select-input preop-date-select">` populated from `buildPreopDateOptions()` (6 options `0..5`, default value `"0"` = `Hôm nay`; kept strictly inside the same document or shadow root with zero cross-shadow ID references).
     - Case + Action row: Segmented toggle (`role="group"`, `aria-label="Chọn mẫu Chăm sóc cấp 2"`) with `Mổ lưng` (`#preop-case-lung-btn` / `.preop-case-lung-btn`, default active `aria-pressed="true"`) and `Mổ cổ` (`#preop-case-co-btn` / `.preop-case-co-btn`), supporting `ArrowLeft` / `ArrowRight` keyboard navigation between the two segment buttons, paired with `#preop-care-btn` / `.preop-care-btn` (`"Chăm sóc cấp 2"`).
   - **Block B (Sequential Steps 2 & 3):**
     - Compact 2-column action row containing `#preop-enema-btn` / `.preop-enema-btn` (`"Thụt tháo"`, initially `disabled`) and `#preop-medicine-btn` / `.preop-medicine-btn` (`"Thuốc cbm cs"`, initially `disabled`).
   - **Block C (`Suất ăn`):**
     - Row containing `<label for="preop-meal-date-select">` `"Ngày ăn:"` + `<select id="preop-meal-date-select" class="select-input preop-date-select">` (6 options `0..5`, default value `"1"` = `Ngày mai`; scoped inside the same document/shadow root) + `#preop-meal-btn` / `.preop-meal-btn` (`"Suất ăn"`).
   - **Status slot:** `<div id="preop-status" class="status-slot" role="status" aria-live="polite" hidden></div>` (Popup) and `.preop-status-slot` (`role="status"`, `aria-live="polite"`, `hidden`) (Widget). When updating status messages consecutively, clear text/wrapper first before setting the new message (clear-then-set) so screen readers reliably announce back-to-back updates.

2. **Default Sync & User Override Behavior:**
   - Initialize the `Chăm sóc cấp 2` toggle to `"lung"` (`Mổ lưng`), updating automatically from `savedSettings.templateCase` (`setDefaultPreopTemplateCase(templateCase, { preserveUserSelection })`) until the user manually clicks `Mổ lưng` or `Mổ cổ`.
   - Initialize `#preop-care-date-select` to offset `"0"` (`Hôm nay`) and `#preop-meal-date-select` to offset `"1"` (`Ngày mai`).

3. **Lazy Hydration, Zero Mount Traffic, Cross-Surface Live Sync & Route Reset:**
   - **Zero Mount Traffic Invariant:** `createFloatingWidget()` must send `0` RPCs when mounted.
   - **Widget (`content-main.js`):** Hydrate `GET_PREOP_PIPELINE_STATE` lazily when the user opens/switches to Tab 2 (`consultation`) on a patient or consultation route (or automatically after resolving `activePatientId` via `ensureActivePatientResolved()` if Tab 2 is currently active). Re-hydrate on tab refresh (`onFetch`) while Tab 2 is active.
   - **Popup (`popup.js`):** Hydrate `GET_PREOP_PIPELINE_STATE` when patient context is resolved (on open if Tab 2 is active, or lazily on first switch to Tab 2).
   - **Live Sync (`PREOP_PIPELINE_UPDATED`):** Register a `runtime.onMessage` listener in both `content-main.js` and `popup.js` for `MESSAGE_TYPES.PREOP_PIPELINE_UPDATED`. When `message.apiOrigin === currentApiOrigin` and `String(message.patientId) === String(activePatientId)`, immediately update local `preopState` and re-render `computePreopPanelDisplay()` without extra RPCs. Clean up the listener on `destroy()` (`content-main.js`) and `pagehide` (`popup.js`).
   - **Route Changes:** When `setRouteContext({ patientId: null, consultationId: null })` runs in `floating-widget.js`, `resetPatientScopedState()` resets `preopState` to `IDLE`, restores default offsets (`0` and `1`), clears `.preop-status-slot`, and disables all 4 pre-op buttons.

4. **Action Handlers & Zero HIS Reload:**
   - Wire all 4 buttons in both `popup.js` and `content-main.js` + `floating-widget.js` to send `RUN_PREOP_CARE_LEVEL2`, `RUN_PREOP_ENEMA`, `RUN_PREOP_MEDICINE`, and `RUN_PREOP_MEAL` via `chrome.runtime.sendMessage`.
   - Support consultation routes (`/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=...` and `/bien-ban-hoi-chan/chi-tiet/{id}`) by resolving `activePatientId` cleanly before dispatching (`ensureActivePatientResolved()` in `content-main.js`, and creating a shared `ensureActivePatientId()` helper inside `initPopupApp()` in `popup.js` reusing the existing `RESOLVE_CONSULTATION_PATIENT` RPC pattern).
   - On response: immediately apply `response.pipelineState` to `computePreopPanelDisplay()`, surface `AUTH_ERROR_CODES` via `setAuthErrorBanner` / `markAuthDisconnected` in `popup.js` and `syncWidgetAuthError` in `content-main.js` (clearing banner on `{ ok: true }`), render success (`green`), warning (`yellow`, e.g., partial stock `Agatop` OOS or `DUPLICATE_ENEMA`), or error (`red`) inline via `renderStatusBox` / `setPreopStatus` (`role="status"`), and **never reload or navigate the HIS page**.

### Non-Functional
- **Defensive Null-Guarding (`popup.js`):** All `#preop-*` DOM element lookups and sync calls in `popup.js` MUST be strictly null-guarded (`if (el)`) so legacy Popup tests constructing minimal mock DOMs without `#preop-*` elements continue passing cleanly.
- Explicit `.preop-status-slot[hidden]`, `.status-slot[hidden]` CSS rules in both `popup.css` and `WIDGET_STYLES`.
- Compact flex/grid sizing that fits cleanly inside the `360px` Popup and Floating Widget card without horizontal overflow.
- All dynamic messages rendered via `.textContent` (zero `innerHTML` injection).

---

## 5. How to Implement

1. **`extension/src/popup/popup.html` & `extension/src/popup/popup.css`:**
   - Add `<section id="preop-prep-section" class="consultation-section preop-prep-section">` as the first child of `#panel-consultation`.
   - Add compact CSS classes (`.preop-prep-section`, `.preop-row`, `.preop-date-select`, `.preop-pair-actions`, `.preop-btn`, `.preop-meal-row`) matching existing v5.5 design tokens.
2. **`extension/src/content/floating-widget.js`:**
   - Add matching `.preop-*` styles inside `WIDGET_STYLES` (including `.preop-status-slot[hidden] { display: none; }`).
   - Construct the matching DOM block at the top of `panelConsultation`.
   - Add callbacks (`onRunPreopCare`, `onRunPreopEnema`, `onRunPreopMedicine`, `onRunPreopMeal`, `onPreopTemplateChange`) and public widget methods (`setPreopState()`, `setPreopBusy()`, `setPreopStatus()`, `setDefaultPreopTemplateCase()`), and reset pre-op state inside `resetPatientScopedState()`.
3. **`extension/src/popup/popup.js` & `extension/src/content/content-main.js`:**
   - Populate the 6-day `<select>` options using `buildPreopDateOptions()`, wire the `Mổ lưng | Mổ cổ` toggle, wire lazy `GET_PREOP_PIPELINE_STATE` hydration on Tab 2 selection, and wire the 4 execution handlers using `computePreopPanelDisplay()`.

---

## 6. Files to Create / Modify

- **Modify:** `extension/src/popup/popup.html` — add `#preop-prep-section` at top of `#panel-consultation`.
- **Modify:** `extension/src/popup/popup.css` — add compact styling and `[hidden]` rules for pre-op controls.
- **Modify:** `extension/src/popup/popup.js` — hydrate date dropdowns, bind events, render `computePreopPanelDisplay()`, handle all 4 pre-op actions without page reload.
- **Modify:** `extension/src/content/floating-widget.js` — add matching Shadow DOM controls, `WIDGET_STYLES`, callbacks, setters, and `resetPatientScopedState()` cleanup.
- **Modify:** `extension/src/content/content-main.js` — wire `GET_PREOP_PIPELINE_STATE` lazy hydration, patient resolution on consultation routes, and all 4 pre-op actions + auth banner sync.
- **Create:** `extension/test/v56-phase-03-tab2-preop-ui.test.mjs` — single comprehensive verification test for Phase 03.

---

## 7. Constraints

- Never call `chrome.tabs.reload`, `window.location.reload`, or `window.location.assign` from any pre-op action.
- Preserve `zero mount traffic` in `createFloatingWidget()` and `initContentApp()`.
- Preserve WAI-ARIA tab keyboard navigation (`ArrowLeft`/`ArrowRight`/`Home`/`End`) in Tab 1 <-> Tab 2 switching.
- Run only `v56-phase-03-tab2-preop-ui.test.mjs` when verifying Phase 03.

---

## 8. Acceptance Criteria

- [x] `#preop-prep-section` / `.preop-prep-section` is rendered at the top of Tab 2 (`#panel-consultation`) in both Popup and Floating Widget, ahead of `Tự động điền Hội chẩn`, with `<label for>` scoped within each root, `role="status"` + `aria-live="polite"` on status slots, and `ArrowLeft`/`ArrowRight` keyboard support on the `Mổ lưng | Mổ cổ` segmented control.
- [x] Defaults on open: `Mổ lưng` active, `Ngày y lệnh` = offset `0` (`Hôm nay`), `Suất ăn` date = offset `1` (`Ngày mai`); `Thụt tháo` & `Thuốc cbm cs` start `disabled`.
- [x] Sequential step progression unlocks `Thụt tháo` and locks `Chăm sóc cấp 2` after `CARE_CREATED`, unlocks `Thuốc cbm cs` and locks `Thụt tháo` after `ENEMA_ORDERED`, and locks all 3 after `COMPLETED`.
- [x] Live `PREOP_PIPELINE_UPDATED` messages synchronize open Popup and Floating Widget views immediately (and clean up on `destroy()` / `pagehide`); `#preop-*` lookups in `popup.js` are safely null-guarded.
- [x] Partial-stock and duplicate-enema warnings render with warning styling; auth errors surface via `setAuthErrorBanner` / `syncWidgetAuthError` and clear on `{ ok: true }`.
- [x] Zero HIS page reloads and zero mount-time network calls occur.
- [x] Route change to an unrelated route resets pre-op UI state cleanly.

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v56-phase-03-tab2-preop-ui.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v56-phase-03-tab2-preop-ui.test.mjs`

Test cases covered:
1. Popup (`initPopupApp`) Tab 2 DOM order (`#preop-prep-section` before `#consultation-autofill-section`), `<label for>` + `role="status"` + `aria-live="polite"` attributes, `ArrowLeft`/`ArrowRight` on `Mổ lưng | Mổ cổ`, default values (`Mổ lưng`, `offset 0` Care, `offset 1` Meal), sequential unlock/lock through `Care -> Enema -> Medicine` + `Meal`, partial-stock warning rendering, `PREOP_PIPELINE_UPDATED` live sync + `pagehide` cleanup, auth banner toggle, and null-safe graceful execution when `#preop-*` elements are omitted.
2. Floating Widget (`createFloatingWidget` + `initContentApp`) Shadow DOM parity (including `<label for>` inside shadow root, `role="status"` + `aria-live="polite"` clear-then-set announcements, `ArrowLeft`/`ArrowRight` segment switching), zero-mount-traffic invariant, lazy `GET_PREOP_PIPELINE_STATE` on Tab 2 switch, `PREOP_PIPELINE_UPDATED` live sync + `destroy()` cleanup, consultation-detail route resolution (`/bien-ban-hoi-chan/chi-tiet/135169`), zero `location.reload` / `tabs.reload` calls, and `setRouteContext` reset on leaving patient/consultation routes.
