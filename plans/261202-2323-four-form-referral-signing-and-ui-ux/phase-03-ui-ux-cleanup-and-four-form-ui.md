# Phase 03: Extension-Wide UI/UX Optimization, Obsolete Button Removal & 4-Badge Signing UI

**Target Plan:** `261202-2323-four-form-referral-signing-and-ui-ux`  
**Phase File:** `phase-03-ui-ux-cleanup-and-four-form-ui.md`  
**Status:** ✅ Completed  

---

## Objective

Streamline and polish the UI/UX across the entire extension (Popup, Shadow DOM Floating Widget, Speed Dial, and Content Controller): remove `"Lấy thông tin PT"`, `"Mở trang HIS"`, and the surgery preview box; expose Discharge Autofill controls immediately upon opening Widget Tab 1; rename Speed Dial actions (`"Ra viện / Chuyển tuyến"` and `"Gán kí 4 tờ chuyển tuyến"`); render the 4-sub-badge `"Gán kí 4 tờ chuyển tuyến"` card (`P036`, `P060`, `P1324`, `P054`) driven by `computeReferralFourFormsDisplay`; and unify CSS design tokens and copy feedback across Popup and Widget.

---

## Scope

- Modify `extension/src/popup/popup.html`, `extension/src/popup/popup.css`, and `extension/src/popup/popup.js`.
- Modify `extension/src/content/floating-widget.js` and `extension/src/content/content-main.js`.
- **Out of scope:** Domain/service backend changes (Phases 01–02), legacy test suite alignment, and `Ki-4-to/` E2E fixture creation (Phase 04).

---

## Requirements

### Functional
1. **Remove Obsolete Buttons & Surgery Preview UI:**
   - **Popup (`popup.html`, `popup.js`):**
     - Delete `<section class="actions-section">` containing `#fetch-btn` (`"Lấy thông tin PT"`) and `#open-his-btn` (`"Mở trang HIS"`).
     - Delete `<section id="result-section">` (P114 diagnosis/procedure preview + copy buttons) and remove dead UI handlers (`fetchBtn`, `openHisBtn`, `resultSection`, `renderResult`, `renderError`).
     - Keep silent `GET_LATEST_SURGERY` retrieval inside `#autofill-btn` (`"Điền thông tin ra viện"`) click handler (`fetchSurgeryDataForAutofill`), caching `currentSurgeryData` **only** when `Boolean(normalizeDiagnosis(data?.chanDoan))` so if `P114` was initially unsigned (`chanDoan: null`), signing `P114` on HIS and clicking `"Điền thông tin ra viện"` again automatically re-fetches `GET_LATEST_SURGERY`.
   - **Floating Widget (`floating-widget.js`, `content-main.js`):**
     - Remove P114 surgery preview DOM (`Chẩn đoán sau phẫu thuật`, `Tên phẫu thuật`, `Copy cả 2`) and `"Bấm 'PT mới nhất' nếu cần xem Phiếu phẫu thuật (P114)."` idle hint.
     - Mount the Discharge Autofill card (`Chế độ: Ra viện | Chuyển tuyến`, `Mẫu diễn biến: Lưng | Cổ`, `"Điền thông tin ra viện"`, helper note, and `.autofill-status-slot`) **permanently** inside `#panel-discharge` so opening Tab 1 immediately shows all 4 compact cards:
       1. `Địa chỉ bệnh nhân` (selectable text + `Copy`)
       2. `Điền thông tin ra viện` (toggle `Ra viện | Chuyển tuyến`, `Lưng | Cổ`, button `"Điền thông tin ra viện"`, status slot)
       3. `Tờ bìa BA (P478) & Mục B (P116)`
       4. `4 tờ Chuyển tuyến` (`P036`, `P060`, `P1324`, `P054`)
     - Update `syncAutofillButtonState()` in `floating-widget.js` so `.autofill-btn` is disabled ONLY when `!currentPatientId || isAutofillBusy` (removing the legacy `!hasDiagnosis` check on `currentData?.chanDoan`, which would leave `"Điền thông tin ra viện"` permanently disabled on mount now that `"PT mới nhất"` is removed). Ensure `setPatientId()`, `hide()`, `openCardForCoverSheet()`, and `openCardForReferral()` never destroy the permanently mounted Discharge Autofill controls (only resetting `currentData = null`, `isAutofillBusy = false`, clearing `autofillStatusSlot`, and syncing toggle/button states).
     - In `content-main.js` (`runAutofillFlow`), preserve silent `GET_LATEST_SURGERY` fetching when `activeSurgeryData` is null, caching `activeSurgeryData` **only** when `Boolean(normalizeDiagnosis(data?.chanDoan))` for retry safety; set `widget.setAutofillBusy(true)` + info status during the silent fetch, reset `widget.setAutofillBusy(false)` on early error returns, and route errors strictly to `widget.setAutofillStatus` (never rendering P114 preview UI via `widget.setResult`/`widget.setError`).
     - Concrete header `refreshBtn` (`"↻"`) behavior: clicking `refreshBtn` on Tab 1 (`discharge`) when `currentPatientId` is set explicitly calls both `onCheckCoverSheetStatus(currentPatientId)` and `onCheckReferralStatus(currentPatientId)` (and on Tab 2 calls `onCheckConsultationStatus(currentPatientId)`).

2. **Speed Dial Updates (`floating-widget.js`):**
   - Rename `.fab-btn` text from `"PT mới nhất"` to **`"Ra viện / Chuyển tuyến"`**: clicking it opens/toggles `.card` directly on Tab 1 (`discharge`) with **zero background API requests** (preserving the zero-mount-traffic invariant).
   - Rename `.fab-referral-btn` text from `"Tạo & Ký Chuyển tuyến"` to **`"Gán kí 4 tờ chuyển tuyến"`**: clicking it opens `.card` on Tab 1 and triggers `onSignReferralFourForms(currentPatientId)` (falling back to `onCreateAndSignReferral` if injected); while busy displays `"Đang gán kí 4 tờ..."`; disabled ONLY when `!currentPatientId || busy || allFourSigned`.

3. **4-Sub-Badge `"Gán kí 4 tờ chuyển tuyến"` Section (Both Popup & Floating Widget):**
   - Mirror the `P478 + Mục B (P116)` badge architecture using `computeReferralFourFormsDisplay(state)` imported from `../shared/referral-domain.js`:
   - **Header:** Title `"4 tờ Chuyển tuyến"` + overall badge (`#referral-badge` / `.referral-badge`) + `"Kiểm tra"` button on Floating Widget (`.referral-check-btn`, explicit user trigger) while Popup auto-checks `GET_REFERRAL_STATUS` on open.
   - **2×2 Sub-Badges Grid (`.referral-subbadges`):**
     - Popup IDs: `#referral-p036-badge`, `#referral-p060-badge`, `#referral-p1324-badge`, `#referral-p054-badge`.
     - Widget classes: `.referral-p036-badge`, `.referral-p060-badge`, `.referral-p1324-badge`, `.referral-p054-badge`.
     - Each renders `{ text, tone }` from `computeReferralFourFormsDisplay`: e.g. `"P036: Đã ký"` (`badge-ok`), `"P060: 1/2 đã ký"` (`badge-warn`), `"P060: Không có"` (`badge-muted`), `"P054: Chưa tạo"` (`badge-warn`), `"P054: Lỗi"` (`badge-error`).
   - **Compact Info Line (`#referral-info` / `.referral-info`):** Displays `P054` details when created (`Số phiếu`, `Viện chuyển đến`, `Người ký KCV`) or concise guidance when uncreated (`"P054 chưa tạo — tự tạo trên HIS trước khi gán ký"`).
   - **Primary Action Button (`#referral-sign-btn` / `.referral-action-btn`):**
     - Text: **`"Gán kí 4 tờ chuyển tuyến"`** (idle), **`"Đang gán kí 4 tờ..."`** (busy), **`"Đã gán ký"`** (when `allFourSigned === true`).
     - Disabled strictly ONLY when `!hasPatient || busy || allFourSigned === true`.
   - **Status / Error Slot (`#referral-status` / `.referral-status-slot`):** Positioned directly beneath `"Gán kí 4 tờ chuyển tuyến"` (`aria-live="polite"`); renders exact error message + failing form (`failedForm`) + summary of completed forms when execution stops mid-chain or fails on `P054`.

4. **Extension-Wide UI/UX Polish (`popup.css`, `popup.html`, `floating-widget.js`):**
   - Define cohesive CSS Design Tokens in both `:root` (`popup.css`) and `:host` (`WIDGET_STYLES`), including semantic `.badge-error` (`#fee2e2` / `#b91c1c`), 2×2 `.referral-subbadges` grid (`grid-template-columns: repeat(2, minmax(0, 1fr))`), consistent card borders/radii/gaps, clear primary vs secondary button hierarchy, and compact vertical spacing reducing scrolling on 720p/768p screens and inside the `392px × 580px` Popup.
   - Unify `"Đã copy!"` visual feedback (`1500ms`, tracked and cleared cleanly on unload/destroy) across both Popup `#copy-address-btn` and `floating-widget.js` `attachCopyFeedback` (updating `"Đã copy"` → `"Đã copy!"`).
   - Preserve emphasized visual styling (`.referral-section-emphasized`) when `dischargeMode === "chuyen_tuyen"`.

### Non-Functional
- **Strict XSS Safety:** Every dynamic string (`patientAddress`, `soPhieu`, `hospitalName`, `signerName`, error messages, badge labels) rendered via `.textContent` or `createElement` only — zero `.innerHTML`.
- **Zero-Mount-Traffic Invariant:** Mounting Floating Widget, expanding `.fab-launcher-btn`, switching to Tab 1, or clicking `.fab-btn` (`"Ra viện / Chuyển tuyến"`) must issue zero background runtime messages.
- **Accessibility & Isolation:** Maintain WAI-ARIA `role="tablist"` / `role="tab"` / `role="tabpanel"` keyboard navigation (`ArrowLeft`, `ArrowRight`, `Home`, `End`), `:focus-visible` rings, `prefers-reduced-motion`, and 2-step Shadow DOM `Escape` isolation via `composedPath()`.

---

## How to Implement

### Step 1: Update `extension/src/popup/popup.html` & `extension/src/popup/popup.css`
- Remove `#fetch-btn`, `#open-his-btn`, `.actions-section`, and `#result-section`.
- Update `#referral-section` markup with 2×2 `.referral-subbadges` (4 `<span class="badge badge-muted">` elements), `#referral-sign-btn` (`"Gán kí 4 tờ chuyển tuyến"`), and `#referral-status`.
- Refactor `popup.css` with `:root` design tokens, `.badge-error`, `.referral-subbadges` 2×2 grid, and streamlined spacing.

### Step 2: Update `extension/src/popup/popup.js`
- Remove dead DOM queries/handlers for `#fetch-btn`, `#open-his-btn`, `#result-section` (`renderResult`, `renderError`).
- Keep lazy silent `GET_LATEST_SURGERY` inside `autofillBtn` click handler (`fetchSurgeryDataForAutofill`, caching `currentSurgeryData` only when `Boolean(normalizeDiagnosis(data?.chanDoan))`), and add `"Đã copy!"` temporary feedback (`1500ms`, cleared on unload) on `#copy-address-btn`.
- Import `computeReferralFourFormsDisplay` from `../shared/referral-domain.js`, store 4-form referral state (`forms`, `allFourSigned`, `failedForm`, etc.), null-guard all `#referral-p036-badge` / `#referral-p060-badge` / `#referral-p1324-badge` / `#referral-p054-badge` elements for minimal test stubs, drive `#referral-section` via `syncReferralUI()`, dispatch `MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS` on click, clear `failedForm: null` when starting a check/sign or on `ok: true`, and apply refreshed `response.data` + `failedForm: response.failedForm ?? null` even when `ok: false`.

### Step 3: Upgrade `extension/src/content/floating-widget.js` & `extension/src/content/content-main.js`
- Refactor `floating-widget.js` `:host` styles with matching design tokens, `.badge-error`, and `.referral-subbadges` 2×2 grid, and unify `attachCopyFeedback` text to `"Đã copy!"`.
- Make Discharge Autofill controls permanently mounted inside `#panel-discharge` (updating `syncAutofillButtonState()` to disable `.autofill-btn` only on `!currentPatientId || isAutofillBusy`, and preserving the controls across `setPatientId()`/`hide()`/`openCardForCoverSheet()`/`openCardForReferral()`), remove P114 preview rendering from `cardBody`, update `.fab-btn` (`"Ra viện / Chuyển tuyến"`) and `.fab-referral-btn` (`"Gán kí 4 tờ chuyển tuyến"`), wire `refreshBtn` on Tab 1 to check Cover Sheet + 4-form Referral status, and wire `computeReferralFourFormsDisplay` into `syncReferralUI()`.
- Update `content-main.js` to dispatch `MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS`, remove P114 preview pushing (`setResult`/`setError`), keep silent `GET_LATEST_SURGERY` inside `runAutofillFlow` (setting `setAutofillBusy(true/false)`, caching only when `chanDoan` is valid, and routing errors to `widget.setAutofillStatus`), clear `failedForm: null` when starting a check/sign or on `ok: true`, and map both `ok: true` and `ok: false` (`failedForm: response.failedForm ?? null`, `partial`, refreshed `response.data` fields) into `widget.setReferralState(...)`.

### Step 4: Write the Phase 03 Single Verification Test
- Create `extension/test/v51-phase-03-ui-ux-and-four-form-ui.test.mjs` covering all Popup, Floating Widget, Speed Dial, Content Controller, and accessibility assertions.

---

## Files to Create / Modify

- **Modify:** `extension/src/popup/popup.html` — Remove `#fetch-btn`, `#open-his-btn`, `#result-section`; add 4 sub-badges & `"Gán kí 4 tờ chuyển tuyến"` markup.
- **Modify:** `extension/src/popup/popup.css` — Add `:root` CSS design tokens, `.badge-error`, 2×2 `.referral-subbadges` grid, and compact spacing.
- **Modify:** `extension/src/popup/popup.js` — Prune dead fetch/open-HIS UI code, keep silent P114 fetch for autofill, add `"Đã copy!"` feedback, and integrate `computeReferralFourFormsDisplay` + `SIGN_REFERRAL_FOUR_FORMS`.
- **Modify:** `extension/src/content/floating-widget.js` — Mount Discharge Autofill directly on Tab 1, remove P114 preview UI, rename Speed Dial buttons (`"Ra viện / Chuyển tuyến"`, `"Gán kí 4 tờ chuyển tuyến"`), render 4 sub-badges, and apply unified CSS tokens.
- **Modify:** `extension/src/content/content-main.js` — Wire `SIGN_REFERRAL_FOUR_FORMS`, fail-fast error state propagation (`failedForm` + refreshed `forms`), and silent `GET_LATEST_SURGERY` autofill flow.
- **Create (Test Only):** `extension/test/v51-phase-03-ui-ux-and-four-form-ui.test.mjs` — Single comprehensive file-based test for Phase 03.

---

## Dependencies

- Phases 01 & 02 (`computeReferralFourFormsDisplay`, `MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS`, `getReferralStatus`, `signReferralFourForms`).

---

## Constraints

- Zero `.innerHTML` usage across Popup and Shadow DOM Widget.
- Zero background runtime traffic on Widget mount, `.fab-launcher-btn` click, or `.fab-btn` (`"Ra viện / Chuyển tuyến"`) click.
- Button `"Gán kí 4 tờ chuyển tuyến"` MUST remain enabled whenever `allFourSigned !== true` (including when `P054` is uncreated or `P060` is `1/2`).
- **Single-Test Rule:** Do **not** create or run more than one test file for Phase 03. After completing implementation, run **only** `extension/test/v51-phase-03-ui-ux-and-four-form-ui.test.mjs` and stop for user review.

---

## Acceptance Criteria

1. `popup.html` contains zero `#fetch-btn`, `#open-his-btn`, or `#result-section` elements, and Floating Widget displays `"Điền thông tin ra viện"` immediately on Tab 1 open with zero `"PT mới nhất"` or P114 preview box.
2. Clicking `"Điền thông tin ra viện"` still silently fetches `GET_LATEST_SURGERY` and populates the 14-field modal without needing any removed button.
3. Speed Dial `.fab-btn` displays `"Ra viện / Chuyển tuyến"` (opens Tab 1 with zero API calls), and `.fab-referral-btn` displays `"Gán kí 4 tờ chuyển tuyến"` (triggers 4-form signing).
4. Both Popup and Floating Widget render the 4 sub-badges (`P036`, `P060`, `P1324`, `P054`), show detailed fail-fast error messages inside the status slot right below `"Gán kí 4 tờ chuyển tuyến"`, and disable the button strictly ONLY when 4/4 forms are signed.
5. Popup `#copy-address-btn` shows `"Đã copy!"` feedback, WAI-ARIA tab keyboard switching works across both surfaces, and Shadow DOM 2-step `Escape` isolation remains intact.

---

## Comprehensive File-Based Test

- **Test File:** `extension/test/v51-phase-03-ui-ux-and-four-form-ui.test.mjs`
- **Execution Command (run ONLY this test after completing Phase 03, then stop for user review):**  
  `node --test --import ./extension/test/setup.mjs ./extension/test/v51-phase-03-ui-ux-and-four-form-ui.test.mjs`
- **Required Test Cases Covered Inside This Single File:**
  1. Obsolete UI removal & immediate Tab 1 access: asserts `#fetch-btn`, `#open-his-btn`, `#result-section` are absent from `popup.html`, `"PT mới nhất"` / surgery preview box absent from Floating Widget, `"Điền thông tin ra viện"` immediately visible on Tab 1, and silent `GET_LATEST_SURGERY` invocation on autofill click.
  2. Speed Dial ergonomics & zero-mount-traffic: verifies `.fab-btn` (`"Ra viện / Chuyển tuyến"`) opens Tab 1 with 0 runtime RPCs and `.fab-referral-btn` (`"Gán kí 4 tờ chuyển tuyến"`) dispatches `SIGN_REFERRAL_FOUR_FORMS`.
  3. 4-badge parity & 4/4 lock rule across Widget & Popup: exercises unchecked, partial (`P060: 1/2 đã ký`), missing (`Không có` / `Chưa tạo`), error (`Lỗi` + `badge-error`), and 4/4 signed (`Đã gán ký`, button disabled strictly at 4/4).
  4. Error slot placement & XSS safety: simulates fail-fast response (`failedForm: "P054"`, `<script>` payload in hospital/error text) and asserts `.textContent` safety and visibility directly below `"Gán kí 4 tờ chuyển tuyến"`.
  5. Popup `"Đã copy!"` address copy feedback timer, WAI-ARIA tab keyboard navigation, and 2-step Shadow DOM `Escape` isolation.

---
Next Phase: [Phase 04: Captured-Fixture E2E Replay, Legacy Regression Alignment, Security Audit & Live QA Checklist](./phase-04-e2e-replay-regression-alignment-and-qa.md)
