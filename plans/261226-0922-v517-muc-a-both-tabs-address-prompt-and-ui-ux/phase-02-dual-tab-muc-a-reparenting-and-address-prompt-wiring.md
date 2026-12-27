# Phase 02: Dual-Tab Mục A Reparenting & Address Prompt Popup Wiring

**Status:** ✅ Completed  
**Covers:** D1 single-instance Mục A [HC] on both Tab 1 and Tab 2 (`moveBefore()` + `appendChild()` fallback), smart Tab 1 draft hydration, D2 `Copy prompt` button wiring, `aria-busy` & Settings unsaved indicator

---

## 1. Objective

Mount the single existing `#muc-a-section` DOM card inside both Tab 1 (directly below `#cover-sheet-section`, D1) and Tab 2 (above `#consultation-extract-section`) using atomic DOM reparenting with zero duplicated IDs and zero extra Tab 1 HTTP calls, wire `#copy-address-btn` to copy the exact 2025 pre-merger 63-province lookup prompt (D2) with accessible live feedback, and add runtime `aria-busy`, signed-card compact state, and Settings dirty-state tracking without using `classList` or `innerHTML`.

---

## 2. Scope

**In Scope:**
- `extension/src/popup/popup.html`:
  - Add `<div id="muc-a-slot-discharge" class="muc-a-slot"></div>` directly after `#cover-sheet-section` inside `#panel-discharge` (D1).
  - Wrap the existing `<section id="muc-a-section">` in `<div id="muc-a-slot-consultation" class="muc-a-slot">...</div>` inside `#panel-consultation`.
  - Update `#copy-address-btn` text to `"Copy prompt"`, update `title` / `aria-label`, and add `<span id="copy-address-live" class="sr-only" role="status" aria-live="polite"></span>` inside `#patient-address-section` (D2).
  - Add static initial `title` tooltips on the 5 four-form sub-badges (`#referral-p036-badge`, `#referral-p060-badge`, `#referral-p1324-badge`, `#referral-p025-badge`, `#referral-p054-badge`) and 2 cover-sheet sub-badges (`#cover-sheet-p478-badge`, `#cover-sheet-mucb-badge`) so Vietnamese form names appear on hover even before hydration.
- `extension/src/popup/popup.js`:
  - Import new constants/helpers from `constants.js` and `ui-helpers.js` (remove local duplicate `normalizeAddressText`).
  - Implement `mountMucASectionForTab(tabName)` using `slot.moveBefore(mucASectionEl, null)` with `slot.appendChild(mucASectionEl)` fallback.
  - Trigger smart one-shot `hydrateMucADraft(activePatientId)` inside `applyCoverSheetPayload()` only when Tab 1 receives an unsigned existing Mục A on an inpatient route.
  - Update `copyAddressBtn` click handler to copy `buildPatientAddressLookupPrompt(patientAddress)`, toggle `is-copied` className and `#copy-address-live` announcement, and clear timers on `pagehide`.
  - Toggle `is-signed-compact` on `#muc-a-section`, `aria-busy` on async action buttons, and unsaved dirty indicator on `#settings-save-btn`.
  - Expose `getMucAMountSlot` on `getPopupApi()`.
- `extension/test/v517-phase-02-dual-tab-muc-a-and-address-prompt-popup.test.mjs`: Single comprehensive test suite for Phase 02.

**Out of Scope:**
- Full CSS visual overhaul, Sticky Chrome layout wrappers (`.popup-chrome`, `.popup-panels`), Pre-op `data-step` attributes, and Conflict Modal changes (Phase 03).
- Updating legacy test budgets (`260 KB` → `500 KB`) or reconciling legacy test files (Phase 04).

---

## 3. Requirements

### Functional
1. **Single-Instance Dual-Tab Mục A Placement (D1):**
   - `#panel-discharge` contains `#muc-a-slot-discharge` immediately after `</section>` of `#cover-sheet-section` and before `#referral-section`. `#cover-sheet-section` itself remains 100% free of Mục A nodes/badges.
   - `#panel-consultation` wraps `#muc-a-section` inside `#muc-a-slot-consultation` between `#consultation-autofill-section` and `#consultation-extract-section`.
   - `mountMucASectionForTab(tabName)` uses `resolveMucAMountTarget({ activeTab: tabName, isClinicRoute: isClinicConsultationRoute() })`:
     - When `null` (`clinic_consultation`), sets `mucASectionEl.hidden = true` and leaves its parent unchanged.
     - Otherwise, if `mucASectionEl.parentNode !== targetSlot`, attempt `targetSlot.moveBefore(mucASectionEl, null)` wrapped in `try/catch` (falling back to `targetSlot.appendChild(mucASectionEl)` if `moveBefore` is absent OR throws `HierarchyRequestError` on detached/cross-tree nodes).
   - Must execute safely as a no-op when `#muc-a-section`, `#muc-a-slot-discharge`, or `#muc-a-slot-consultation` is missing (minimal-DOM test stubs).
   - **Hoisting & TDZ Guard:** `setupAriaTabs(...)` invokes `onSelect(initialTab)` **synchronously** before `const ariaTabs = setupAriaTabs(...)` returns; therefore declare `function mountMucASectionForTab(tabName)` **above** `setupAriaTabs(...)` (never referencing `ariaTabs` inside `mountMucASectionForTab`) and invoke it inside `onSelect(tabName)` and `syncMucAUI()` (as well as route-context resolution).
2. **Zero Extra Tab 1 HTTP Calls & Smart Draft Hydration:**
   - Tab 1 startup reuses `payload.mucA` already returned by `GET_COVER_SHEET_STATUS` (0 extra HIS HTTP requests).
   - Inside `applyCoverSheetPayload(payload, ...)`: when `isInpatientPatientContext() && mucANgoaiKhoaInput && coverSheetMucAData?.exists && !coverSheetMucAData?.signed && hydratedMucADraftPatientId !== activePatientId && mucADraftHydratingPatientId !== activePatientId`, trigger `void hydrateMucADraft(activePatientId)`.
   - Unauthenticated Tab 1, `clinic_consultation`, absent P123, or already-signed P123 MUST issue **0** `MUC_A_DRAFTS` storage reads on Tab 1 startup.
   - Switching from Tab 1 (after hydrating unsigned draft) to Tab 2 MUST issue **0** duplicate `MUC_A_DRAFTS` reads.
3. **Signed Compact State:**
   - In `syncMucAUI()`, set `mucASectionEl.className` to `"consultation-section muc-a-section is-signed-compact"` when `display.compactCard === true`, and `"consultation-section muc-a-section"` otherwise.
4. **Address Lookup Prompt Copy Handler (D2):**
   - `#copy-address-btn` displays `"Copy prompt"` when idle, with `title="Copy prompt tra cứu 63 tỉnh/TP cũ (trước sáp nhập 2025) kèm địa chỉ bệnh nhân"` and `aria-label="Copy prompt tra cứu tỉnh/thành phố cũ kèm địa chỉ bệnh nhân"`.
   - Clicking `#copy-address-btn` computes `const promptText = buildPatientAddressLookupPrompt(patientAddress)`; if `!promptText || !activePatientId`, returns early.
   - Calls `copyTextToClipboard(promptText, { doc, nav, win })`. On truthy completion:
     - Sets `copyAddressBtn.textContent = ADDRESS_COPY_FEEDBACK_LABEL` (`"Đã copy!"`).
     - Sets `copyAddressBtn.className = "address-copy-btn is-copied"`.
     - Sets `copyAddressLiveEl.textContent = "Đã copy prompt tra cứu địa chỉ bệnh nhân"` (if element exists).
     - Clears any prior timer and schedules a `COPY_FEEDBACK_MS` (`1500ms`) reset back to `ADDRESS_COPY_BUTTON_LABEL` (`"Copy prompt"`), `className = "address-copy-btn"`, and `copyAddressLiveEl.textContent = ""`.
   - `cleanupPopupResources()` (on `pagehide`) clears `copyAddressTimer` and resets `copyAddressLiveEl.textContent = ""`. It MUST **NOT** reset `copyAddressBtn.textContent` back to `"Copy prompt"` on `pagehide` (preserving `v51-phase-03` line 850's test asserting the cleared timer does not mutate the button text after `pagehide`).
5. **Accessibility (`aria-busy`) & Settings Dirty Indicator:**
   - Toggle `aria-busy="true"` / `"false"` (via `setAttribute?.`) using the exact existing busy state variables in `popup.js`:
     - `#autofill-btn`: `isAutofilling`
     - `#cover-sheet-sign-btn`: `isCoverSheetBusy`
     - `#discharge-sign-btn` & `#referral-sign-btn`: `referralState.busy`
     - `#director-sign-btn`: `directorBusy`
     - `#consult-autofill-btn`: `isConsultationAutofilling`
     - `#muc-a-run-btn`: `mucABusy`
     - `#consult-extract-sign-btn`: `consultationExtractState.busy`
     - `#p205-l2-batch-btn`: `Boolean(p205BatchBusy || p205L2BatchState.running)`
     - `#preop-care-btn` / `#preop-enema-btn` / `#preop-medicine-btn` / `#preop-cement-btn` / `#preop-meal-btn`: `Boolean(preopBusy && preopBusyAction === actionKey)`
   - **Settings Dirty State (5 `staffPickers` only):** The 4 default toggle buttons (`settingCaseLungBtn`, `settingCaseCoBtn`, `settingModeRaVienBtn`, `settingModeChuyenTuyenBtn`) persist **immediately** via `persistSettingsPatch(..., true)` — only the 5 `staffPickers` (`departmentHead`, `hospitalDirector`, `chair`, `surgeon`, `secretary`) hold unsaved edits committed by `#settings-save-btn`. Define a new `collectSettingsFromForm()` helper inside `initPopupApp()` and track `hasUnsavedSettings = !areSettingsEqual(collectSettingsFromForm(), savedSettings)`; reflect on `#settings-save-btn` (`className = "btn btn-primary is-dirty"` and `textContent = "Lưu cài đặt •"` when dirty; `"btn btn-primary"` and `"Lưu cài đặt"` when clean or after save/reset). Guard strictly when `#settings-save-btn` is null.
   - **Reset Edge Case:** When the user edits a staff picker and clicks **Khôi phục mặc định** (`settingsResetBtn`) while `savedSettings` ALREADY equals `DEFAULT_DISCHARGE_SETTINGS`, `syncSettingsUI()` short-circuits on `areSettingsEqual(savedSettings, settings)`. Explicitly re-sync all `staffPickers` from `res.settings` on reset (or pass `{ forceSyncPickers: true }`) before calling `syncSettingsDirtyUI()` so dirty inputs and `"Lưu cài đặt •"` clear reliably.
6. **Test Introspection Hook:**
   - Add `getMucAMountSlot: () => mucASectionEl?.parentNode?.id ?? null` to `getPopupApi()`.

### Non-Functional
- Maintain `<= 6` static ES modules in `popup.js` and `< 500 KB` (`500 * 1024` bytes) raw source closure (D4).
- Zero `classList` usage and zero `innerHTML` usage in `popup.js`.
- Zero duplicated element IDs in `popup.html`.
- Keep all existing `#main-view` / `#settings-section` boundary and ARIA tab attributes intact.

---

## 4. How to Implement

1. **`extension/src/popup/popup.html`:**
   - Inside `#panel-discharge`, right after `</section>` of `#cover-sheet-section`:
     ```html
     <div id="muc-a-slot-discharge" class="muc-a-slot"></div>
     ```
   - Inside `#panel-consultation`, wrap `<section id="muc-a-section" ...>...</section>` inside:
     ```html
     <div id="muc-a-slot-consultation" class="muc-a-slot">
       <section id="muc-a-section" class="consultation-section muc-a-section">
         ...
       </section>
     </div>
     ```
   - Inside `#patient-address-section`, update `#copy-address-btn`:
     ```html
     <button id="copy-address-btn" type="button" class="address-copy-btn"
       title="Copy prompt tra cứu 63 tỉnh/TP cũ (trước sáp nhập 2025) kèm địa chỉ bệnh nhân"
       aria-label="Copy prompt tra cứu tỉnh/thành phố cũ kèm địa chỉ bệnh nhân" disabled>
       Copy prompt
     </button>
     ```
     and append `<span id="copy-address-live" class="sr-only" role="status" aria-live="polite"></span>` at the end of `#patient-address-section`.
   - Add initial static `title` attributes on the sub-badges so tooltips work before hydration (while `syncReferralUI()` continues updating the 4-form tooltips dynamically via `descriptor.tooltip`):
     - `#cover-sheet-p478-badge`: `title="Tờ bìa bệnh án (P478): Chưa kiểm tra"`
     - `#cover-sheet-mucb-badge`: `title="Mục B bệnh án ngoại khoa (P116): Chưa kiểm tra"`
     - `#referral-p036-badge`: `title="Giấy ra viện (P036): Chưa kiểm tra"`
     - `#referral-p060-badge`: `title="Giấy chứng nhận PT (P060): Chưa kiểm tra"`
     - `#referral-p1324-badge`: `title="Giấy hẹn khám (P1324): Chưa kiểm tra"`
     - `#referral-p025-badge`: `title="Đơn thuốc (P025): Chưa kiểm tra"`
     - `#referral-p054-badge`: `title="Giấy chuyển tuyến (P054): Chưa kiểm tra"`
2. **`extension/src/popup/popup.js`:**
   - Import `ADDRESS_COPY_BUTTON_LABEL`, `ADDRESS_COPY_FEEDBACK_LABEL`, `MUC_A_MOUNT_SLOTS` from `../shared/constants.js` and `buildPatientAddressLookupPrompt`, `normalizeAddressText`, `resolveMucAMountTarget` from `../shared/ui-helpers.js`. Remove the local `function normalizeAddressText(raw)` declaration.
   - Cache `mucASlotDischargeEl`, `mucASlotConsultationEl`, and `copyAddressLiveEl` alongside existing element lookups.
   - Declare `mountMucASectionForTab(tabName)` **above** `setupAriaTabs(...)` (never referencing `ariaTabs` inside it):
     ```js
     function mountMucASectionForTab(tabName) {
       if (!mucASectionEl) {
         return;
       }
       const target = resolveMucAMountTarget({
         activeTab: tabName,
         isClinicRoute: isClinicConsultationRoute(),
       });
       if (!target) {
         mucASectionEl.hidden = true;
         return;
       }
       const targetSlot =
         target === MUC_A_MOUNT_SLOTS.CONSULTATION
           ? mucASlotConsultationEl
           : mucASlotDischargeEl;
       if (!targetSlot) {
         return;
       }
       if (mucASectionEl.parentNode !== targetSlot) {
         if (typeof targetSlot.moveBefore === "function") {
           try {
             targetSlot.moveBefore(mucASectionEl, null);
           } catch {
             targetSlot.appendChild(mucASectionEl);
           }
         } else {
           targetSlot.appendChild(mucASectionEl);
         }
       }
     }
     ```
   - Invoke `mountMucASectionForTab(tabName)` inside `setupAriaTabs`'s `onSelect(tabName)` callback (which also runs synchronously for `initialTab`) and inside `syncMucAUI()` (before updating `mucASectionEl.hidden` and `className`).
   - Add helper `setBusyAttr(el, busy) { el?.setAttribute?.("aria-busy", busy ? "true" : "false"); }` and invoke it inside the existing `sync*UI()` / click-handler busy toggles using the exact flags mapped in Section 3.5.
   - Inside `applyCoverSheetPayload()`, add the smart unsigned-draft hydration trigger right before/after `syncMucAUI()`.
   - Update `copyAddressBtn` click handler and `cleanupPopupResources()` timer reset (clearing `copyAddressTimer` and `copyAddressLiveEl.textContent = ""`, without mutating `copyAddressBtn.textContent`).
   - Define `collectSettingsFromForm()` inside `initPopupApp()`:
     ```js
     function collectSettingsFromForm() {
       return {
         templateCase: savedSettings.templateCase,
         dischargeMode: savedSettings.dischargeMode,
         ...staffPickers.departmentHead.getValues(),
         ...staffPickers.hospitalDirector.getValues(),
         ...staffPickers.chair.getValues(),
         ...staffPickers.surgeon.getValues(),
         ...staffPickers.secretary.getValues(),
       };
     }
     ```
   - Add `syncSettingsDirtyUI()` called inside: (1) `staffPickers` `onChange` callback (alongside `renderSettingsSaveFeedback(true, "")`), (2) `syncSettingsUI()` (after pickers sync), (3) `setSettingsOpen(true)`, and (4) `persistSettingsPatch()` on `res.ok`. In `settingsResetBtn`'s click handler (or via `{ forceSyncPickers: true }`), explicitly re-sync all `staffPickers` from `res.settings` before calling `syncSettingsDirtyUI()` so resetting while `savedSettings` already equals `DEFAULT_DISCHARGE_SETTINGS` still clears dirty inputs and `"Lưu cài đặt •"`.
   - Add `getMucAMountSlot` to `getPopupApi()`.

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Modify | `extension/src/popup/popup.html` | Add `#muc-a-slot-discharge` (D1), wrap `#muc-a-section` in `#muc-a-slot-consultation`, update `#copy-address-btn` & add `#copy-address-live` (D2) |
| Modify | `extension/src/popup/popup.js` | Wire `mountMucASectionForTab` (`moveBefore` + `appendChild`), smart Tab 1 draft hydration, prompt copy handler, `is-signed-compact`, `aria-busy`, Settings dirty state |
| Create | `extension/test/v517-phase-02-dual-tab-muc-a-and-address-prompt-popup.test.mjs` | Single comprehensive verification suite for Phase 02 |

---

## 6. Dependencies

- Phase 01 completed (`PATIENT_ADDRESS_LOOKUP_PROMPT_PREFIX`, `ADDRESS_COPY_BUTTON_LABEL`, `ADDRESS_COPY_FEEDBACK_LABEL`, `MUC_A_MOUNT_SLOTS`, `normalizeAddressText`, `buildPatientAddressLookupPrompt`, `resolveMucAMountTarget`, `computeMucADisplay().compactCard`).
- Blocks Phase 03 (CSS styles target `.muc-a-slot`, `.is-signed-compact`, `.is-copied`, `.is-dirty`, `.sr-only`).

---

## 7. Constraints

- Never duplicate `#muc-a-section` or any child ID in `popup.html`.
- Never fire a second `GET_COVER_SHEET_STATUS` or any new HIS HTTP request when rendering Mục A on Tab 1.
- Preserve `clinic_consultation` behavior: `#muc-a-section` stays hidden and `0` inpatient RPCs / `0` `MUC_A_DRAFTS` reads occur.
- Zero `classList`, zero `innerHTML`, `<= 6` static ES modules, `< 500 KB` raw source closure in `popup.js`.
- Check `typeof targetSlot.moveBefore === "function"` and wrap the call in `try/catch` so Chrome `< 133`, `HierarchyRequestError` (detached/cross-tree nodes), and Node test stubs fall back seamlessly to `appendChild()`.
- Do **not** reset `copyAddressBtn.textContent` back to `"Copy prompt"` inside `cleanupPopupResources()` (`pagehide`) — only clear `copyAddressTimer` and `copyAddressLiveEl.textContent = ""` to preserve `v51-phase-03`'s cleared-timer assertion.

---

## 8. Acceptance Criteria

1. Opening Popup on Tab 1 mounts `#muc-a-section` inside `#muc-a-slot-discharge` (directly below `#cover-sheet-section`); switching to Tab 2 moves the exact same node (`===` object identity) into `#muc-a-slot-consultation` using `moveBefore()` when present and `appendChild()` when absent, preserving typed `2. Bệnh ngoại khoa`, `I. Lý do vào viện` override, and running `mucABusy` state.
2. Zero duplicate HTTP calls occur on Tab 1 startup or Tab 1 ↔ Tab 2 switching; `MUC_A_DRAFTS` is read once when Tab 1 receives an unsigned Mục A and 0 times when unauthenticated, `clinic_consultation`, absent, or already signed.
3. Clicking `#copy-address-btn` copies the exact verbatim 2025 63-province lookup prompt containing the normalized patient address, flips button text `"Copy prompt"` → `"Đã copy!"` with `is-copied` className and `#copy-address-live` announcement, resets after 1500ms, and clears its timer on `pagehide`.
4. Signed Mục A sets `is-signed-compact` className; active async actions set `aria-busy="true"` and clear to `"false"`; modifying a Settings field marks `#settings-save-btn` with `is-dirty` and `"Lưu cài đặt •"` until saved/reset.
5. Minimal-DOM test stubs without the new slot/live-region nodes still initialize and operate without throwing.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v517-phase-02-dual-tab-muc-a-and-address-prompt-popup.test.mjs`
- **Required Verification Coverage (Node.js `node:test` & `node:assert/strict`):**
  - **Atomic Reparenting & Fallback:** Test with stub slots implementing `moveBefore` (assert `moveBefore` called, zero `appendChild` on reparent), stub slots where `moveBefore` throws `HierarchyRequestError` (assert graceful `appendChild` fallback), and stub slots without `moveBefore` (assert `appendChild` fallback works cleanly).
  - **State Continuity Across Tabs:** Type into `#muc-a-ngoai-khoa-input` on Tab 1, toggle override reason, switch Tab 1 → Tab 2 → Tab 1; assert exact same `#muc-a-section` node identity, retained input value, retained override, and 0 duplicate `GET_COVER_SHEET_STATUS` / `MUC_A_DRAFTS` calls.
  - **Smart Draft Hydration Matrix:** Verify unsigned Tab 1 Mục A reads `MUC_A_DRAFTS` once (0 duplicate reads on Tab 2 switch); verify signed/absent/unauthenticated/clinic routes perform 0 `MUC_A_DRAFTS` reads and hide `#muc-a-section` on `clinic_consultation`.
  - **Address Prompt Copy & Timer Cleanup:** Verify exact clipboard text with NBSP/newline normalization and HTML-like text preserved verbatim, `"Đã copy!"` / `is-copied` / `#copy-address-live` update & 1500ms reset, disabled when address empty, and timer cleared on `pagehide` without mutating `copyAddressBtn.textContent`.
  - **Compact Signed Card, `aria-busy` & Settings Dirty State:** Verify `is-signed-compact` toggle, `aria-busy` toggling during async actions, Settings `is-dirty` / `"Lưu cài đặt •"` cycle on edit → save / reset, and specifically resetting (`#settings-reset-btn`) while dirty when `savedSettings` already equals `DEFAULT_DISCHARGE_SETTINGS` (clears `is-dirty` and restores picker values).
  - **Minimal-DOM & Static Audit:** Verify initialization with omitted `#muc-a-slot-*` and `#copy-address-live` elements; confirm `popup.js` has 0 `classList`, 0 `innerHTML`, `<= 6` static modules, and `< 500 KB` raw source closure.
