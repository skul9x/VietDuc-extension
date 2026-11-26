# Phase 03: Unified Referral UI, Selectable Patient Address & Discharge Mode Toggle (Floating Widget & Toolbar Popup)

**Status:** Completed (2026-11-27) — Verified via `extension/test/referral-phase-03-ui-and-popup.test.mjs` (4/4 tests passing).  
**Dependencies:** Phases 01 & 02 (`constants.js`, `discharge-domain.js`, `referral-domain.js`, `referral-service.js`, `his-api-service.js`), existing `discharge-autofill-engine.js`, `floating-widget.js`, `content-main.js`, `popup.{html,css,js}`

## Objective
Integrate the v4.0 Referral UX consistently across both the Shadow DOM Floating Widget and the Toolbar Popup: (1) selectable & copyable Patient Address display (`diaChi`) for drag-select right-click hospital search, (2) `[Ra viện | Chuyển tuyến]` mode toggle attached to the existing `Điền thông tin ra viện` workflow, and (3) 1-click `Tạo & Ký Giấy chuyển tuyến` controls, while preserving 100% compatibility with all v1.0, v2.0, and v3.0 tests.

## Scope
- Modify `extension/src/content/discharge-autofill-engine.js`:
  - Forward optional `options.dischargeMode` into `buildDischargePayload` (defaulting cleanly to `DISCHARGE_MODES.RA_VIEN` when omitted).
- Modify `extension/src/content/floating-widget.js`:
  - Add `.patient-address-section` mounted inside `.card` directly between `.card-header` and `.card-body` (so `clearBody()` preserves it and `.card-body`'s `.field-value` / `.copy-btn` counts stay strictly `2`), featuring `user-select: text` on `.patient-address-value` and `.address-copy-btn`.
  - Add `.discharge-mode-toggle` (`[Ra viện | Chuyển tuyến]`) inside `.discharge-controls` alongside `[Lưng | Cổ]`, passing `dischargeMode` to `onAutofill`.
  - Add `.fab-referral-btn` (`"Tạo & Ký Chuyển tuyến"`) inside `.fab-bar` and persistent `.referral-section` inside `.card` after `.cover-sheet-section` with `.referral-badge`, `.referral-check-btn` (`"Kiểm tra"`), `.referral-info` (`Số phiếu`, `Viện chuyển đến`, `Người ký KCV`), `.referral-action-btn` (`"Tạo & Ký Giấy chuyển tuyến"`), and `.referral-status-slot`.
  - Export pure DOM helper `extractPatientAddressFromDocument(doc)` to read `- Địa chỉ: ...` from the live HIS page banner with zero extra background messages on mount or `fabBtn.click()`.
- Modify `extension/src/content/content-main.js`:
  - Forward `dischargeMode` from widget `onAutofill` and `MESSAGE_TYPES.AUTOFILL_DISCHARGE` into `buildDischargePayload` and `autofillDischargeModal`.
  - Track `referralSequence`, hydrate address cleanly from DOM on `setPatientId` / card open, update address from `GET_REFERRAL_STATUS` / `CREATE_AND_SIGN_REFERRAL` responses, and wire `onCreateAndSignReferral` / `onCheckReferralStatus` with SPA patient-switch guards and `CONTEXT_INVALIDATED` handling.
  - **Regression Guard:** Do NOT emit any background messages on `initContentApp()` mount, `fabBtn.click()`, or `fabCoverBtn.click()`.
- Modify `extension/src/popup/popup.html`, `extension/src/popup/popup.css`, and `extension/src/popup/popup.js`:
  - Add `#patient-address-section` (`#patient-address-value` with `user-select: text` + `#copy-address-btn` with class `address-copy-btn`, placed outside `#result-section` so `#result-section .copy-btn` count remains `2`).
  - Add `Chế độ:` `[Ra viện | Chuyển tuyến]` toggle (`#mode-ravien-btn`, `#mode-chuyentuyen-btn`) inside `#discharge-section`, passing `dischargeMode` in `MESSAGE_TYPES.AUTOFILL_DISCHARGE`.
  - Add `#referral-section` (`#referral-badge`, `#referral-info`, `#referral-sign-btn`, `#referral-status`) below `#cover-sheet-section` with strict MV3 CSP compliance and full null-guards for minimal test stubs.
- **Out of scope:** Real `Flows/` E2E integration replay, manifest packaging audit, and manual live-HIS verification checklist (Phase 04).

## Requirements

### Functional
1. **Selectable Patient Address Display (`diaChi`):**
   - Enable `user-select: text; -webkit-user-select: text; cursor: text;` on `.patient-address-value` (Widget) and `#patient-address-value` (Popup) so clinicians can drag-select the address and right-click to search nearby hospitals, while keeping `user-select: none` on action buttons.
   - Provide Copy button (`.address-copy-btn` / `#copy-address-btn`) using `copyTextToClipboard` (HTTP-safe `execCommand('copy')` fallback), disabled when address is empty (`"Chưa tải địa chỉ"`).
   - Render address strictly via `.textContent` (XSS-safe).
   - In Content Script, extract initial address safely via `extractPatientAddressFromDocument(doc)` (matching `- Địa chỉ: ...` / `Địa chỉ: ...` text on the HIS page header, ignoring script/style/extension shadow host nodes), and overwrite with authoritative `data.patientAddress` whenever `GET_REFERRAL_STATUS` or `CREATE_AND_SIGN_REFERRAL` succeeds.
2. **Discharge Mode Toggle (`[Ra viện | Chuyển tuyến]`):**
   - Default active mode is `"ra_vien"` (`DISCHARGE_MODES.RA_VIEN`), keeping `DISCHARGE_SETTINGS` in `chrome.storage.local` unchanged (`{ templateCase, doctorCode, doctorName }`).
   - Switching to `"chuyen_tuyen"` (`DISCHARGE_MODES.CHUYEN_TUYEN`) updates `aria-pressed` and `.toggle-btn-active` cleanly in the current widget/popup session.
   - Clicking `Điền thông tin ra viện` sends `dischargeMode` through `buildDischargePayload` pre-check and `autofillDischargeModal` (via `onAutofill` in Widget or `MESSAGE_TYPES.AUTOFILL_DISCHARGE` in Popup).
   - Switching patients in SPA resets active `dischargeMode` to `DISCHARGE_MODES.RA_VIEN` (and `templateCase` to saved default).
3. **1-Click `Tạo & Ký Giấy chuyển tuyến` Controls:**
   - Clicking `.fab-referral-btn`, `.referral-action-btn`, or `#referral-sign-btn` sends `MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL` with `{ nbDotDieuTriId, templateCase, surgeryData }` (no confirmation modal).
   - While busy, disable referral action/check buttons (`"Đang tạo & ký..."`) to prevent duplicate submissions.
   - Map statuses clearly:
     - `created_and_signed`: badge `"Đã gán ký"` (`badge-ok`), show `soPhieu` (`Số phiếu: 25733/2026/GCT`), `hospitalName`, `signerName`, disable sign button (`"Đã gán ký"`).
     - `signed_existing`: badge `"Đã gán ký"` (`badge-ok`), show existing `soPhieu` + notice that existing referral was signed.
     - `already_signed`: badge `"Đã gán ký"` (`badge-ok`), show existing `soPhieu` + signer name (`info` status).
     - `GET_REFERRAL_STATUS` unsigned existing slip: badge `"Đã tạo - Chưa ký"` (`badge-warn`), keep `"Tạo & Ký Giấy chuyển tuyến"` enabled (so clicking signs the existing `GCT` without creating a duplicate!).
     - `GET_REFERRAL_STATUS` no slip yet: badge `"Chưa tạo"` (`badge-muted`), keep button enabled.
     - Errors (`NO_TOKEN`, `UNAUTHORIZED`, `SIGNER_MISSING_KCV_PERMISSION`, `MISSING_TARGET_HOSPITAL`, `MISSING_DIAGNOSIS`, `CONTEXT_INVALIDATED`): surface exact Vietnamese guidance via `.textContent`; flip `markAuthDisconnected()` on `NO_TOKEN`/`UNAUTHORIZED`.
4. **Strict Backward Compatibility Guards:**
   - **Floating Widget (`phase-03-content-ui.test.mjs`, `cover-sheet-phase-03-ui-and-popup.test.mjs`):**
     - `initContentApp()` mount sends `0` runtime messages.
     - `fabBtn.click()` sends `1` message (`GET_LATEST_SURGERY` only).
     - `fabCoverBtn.click()` sends `1` message (`ASSIGN_COVER_SHEET_SIGNER` only).
     - `.card-body` keeps strictly `2` `.field-value` nodes and `2` `.copy-btn` nodes (`.patient-address-value` & `.address-copy-btn` use distinct class names outside `.card-body`).
   - **Toolbar Popup (`phase-04-e2e-integration.test.mjs`, `discharge-phase-03-ui-ux-and-settings.test.mjs`, `cover-sheet-phase-03-ui-and-popup.test.mjs`):**
     - Null-guard every new element ID so 5-element minimal stubs continue passing.
     - `#result-section` keeps strictly `2` `.copy-btn` elements (`#copy-address-btn` uses `.address-copy-btn` outside `#result-section`).
     - Initial `GET_REFERRAL_STATUS` only fires when `(referralSignBtn || referralBadgeEl || patientAddressEl)` exists AND `activePatientId && hasAuthToken`, tolerating unmocked `{ ok: false }` responses without calling `markAuthDisconnected()`.
     - On non-patient tabs (`!activePatientId`), disable `#referral-sign-btn` and `#copy-address-btn`.

### Non-Functional
- Maintain `:host { all: initial !important; }` Shadow DOM isolation (`mode: "open"`) and z-index `2147483000`.
- Zero inline `<script>` or `on*` handlers in `popup.html`.
- Strictly `.textContent` for all dynamic HIS strings.

## How to Implement

### Step 1: Update `extension/src/content/discharge-autofill-engine.js`
- Destructure `dischargeMode` from `options` in `autofillDischargeModal(options = {})`.
- Pass `dischargeMode` into `buildDischargePayload(surgeryData, { settings, templateCase: templateCase ?? settings?.templateCase, dischargeMode })`.
- Return `dischargeMode: payload.dischargeMode` on the return object (optional additive property).

### Step 2: Upgrade `extension/src/content/floating-widget.js`
- Import `DISCHARGE_MODES` from `../shared/constants.js` and `normalizeDischargeMode` from `../shared/discharge-domain.js`.
- Export `extractPatientAddressFromDocument(doc)` scanning visible banner nodes (`doc.body`) while excluding `#his-surgery-helper-root` / `#his-discharge-conflict-root`, matching `/(?:^|[\s-])Địa chỉ\s*:\s*([^\n\r]+)/i`, cleaning trailing labels if multiple fields sit on one line (or trimming cleanly).
- Add CSS rules in `WIDGET_STYLES` for `.patient-address-section`, `.patient-address-value` (`user-select: text; -webkit-user-select: text; cursor: text;`), `.address-copy-btn` (`user-select: none;`), `.discharge-mode-toggle`, `.fab-referral-btn` (amber/teal accent `#0f766e`), `.referral-section`, `.referral-header`, `.referral-badge`, `.referral-check-btn`, `.referral-info`, `.referral-action-btn`, and `.referral-status-slot`.
- Mount `patientAddressSection` in `card` right after `header` and before `cardBody`, and mount `referralSection` after `coverSheetSection`.
- Inside `setResult(data)`, add the `Chế độ:` `.discharge-mode-toggle` (`Ra viện` / `Chuyển tuyến`) row above `Mẫu diễn biến:` inside `dischargeControls`, keeping `lungToggleBtn` and `coToggleBtn` intact and passing `dischargeMode: activeDischargeMode` in `onAutofill(...)`.
- Add `openCardForReferral()` (opens `card` with neutral hint `"Bấm 'PT mới nhất' nếu cần xem Phiếu phẫu thuật (P114)."` when `currentState === "idle"` without triggering P114 fetch), `setPatientAddress(address)`, `setDischargeMode(mode)`, `getDischargeMode()`, `setReferralBusy(busy)`, and `setReferralState(nextState)`.

### Step 3: Upgrade `extension/src/content/content-main.js`
- Import `DISCHARGE_MODES` from `../shared/constants.js` and `normalizeDischargeMode` from `../shared/discharge-domain.js`.
- Import `extractPatientAddressFromDocument` from `./floating-widget.js`.
- Track `let referralSequence = 0;` and increment it on patient switch in `observeSpaRouteChanges`.
- In `runAutofillFlow({ patientId, surgeryData, templateCase, dischargeMode, fromPopup })`:
  - Resolve `resolvedDischargeMode = normalizeDischargeMode(dischargeMode ?? widget.getDischargeMode())`.
  - Sync `if (dischargeMode) widget.setDischargeMode(resolvedDischargeMode);`.
  - Pass `dischargeMode: resolvedDischargeMode` to `buildDischargePayload` and `executeAutofillWithMode` → `autofillDischargeModal`.
- Wire `onCreateAndSignReferral` and `onCheckReferralStatus` to `runReferralAction(patientId, messageType, busyMessage)`:
  - Pass `templateCase: widget.getTemplateCase()` and `surgeryData: activeSurgeryData` on `CREATE_AND_SIGN_REFERRAL`.
  - Discard stale results when `reqSeq !== referralSequence || activePatientId !== patientId`.
  - Update `widget.setPatientAddress(data.patientAddress)` when non-empty and update `widget.setReferralState(...)`.
- Hydrate address safely from `extractPatientAddressFromDocument(doc)` inside `observeSpaRouteChanges` when `patientId` changes (and when opening the card if still blank), without firing any background messages.

### Step 4: Upgrade `extension/src/popup/popup.html`, `popup.css`, and `popup.js`
- **`popup.html`:**
  - Add `<section id="patient-address-section" class="patient-address-section">` below `.status-section` with `#patient-address-value` and `#copy-address-btn`.
  - Add `Chế độ:` row inside `#discharge-section` with `#mode-ravien-btn` (`aria-pressed="true"`) and `#mode-chuyentuyen-btn` (`aria-pressed="false"`).
  - Add `<section id="referral-section" class="referral-section">` below `#cover-sheet-section` with `#referral-badge`, `#referral-info`, `#referral-sign-btn` (`disabled`), and `#referral-status` (`hidden`).
- **`popup.css`:** Style `.patient-address-section`, `.patient-address-value` (`user-select: text`), `.address-copy-btn`, `.referral-section`, and `.btn-referral` (`#0f766e`).
- **`popup.js`:**
  - Import `DISCHARGE_MODES` and `normalizeDischargeMode`.
  - Query & null-guard all new nodes, manage `activeDischargeMode`, `patientAddress`, `referralState`, and `referralActionSeq`.
  - Wire `#copy-address-btn`, `#mode-ravien-btn`, `#mode-chuyentuyen-btn`, pass `dischargeMode` in `#autofill-btn`'s `AUTOFILL_DISCHARGE` message, hydrate `#patient-address-value` + `#referral-badge` via `GET_REFERRAL_STATUS` when `activePatientId && hasAuthToken`, and wire 1-click `#referral-sign-btn` (`CREATE_AND_SIGN_REFERRAL`).

## Files to Create / Modify
- **Modify:** `extension/src/content/discharge-autofill-engine.js` — Forward `dischargeMode` to `buildDischargePayload`.
- **Modify:** `extension/src/content/floating-widget.js` — Add selectable address bar, `[Ra viện | Chuyển tuyến]` toggle, `.fab-referral-btn`, `.referral-section`, and `extractPatientAddressFromDocument`.
- **Modify:** `extension/src/content/content-main.js` — Forward `dischargeMode`, hydrate DOM address with zero extra messages on mount/P114 click, and wire `runReferralAction` with SPA sequence guards.
- **Modify:** `extension/src/popup/popup.html` — Add `#patient-address-section`, `#mode-ravien-btn`/`#mode-chuyentuyen-btn`, and `#referral-section`.
- **Modify:** `extension/src/popup/popup.css` — Style address selection box and referral controls.
- **Modify:** `extension/src/popup/popup.js` — Wire address copy, mode toggle, `GET_REFERRAL_STATUS` hydration, and 1-click `#referral-sign-btn`.

## Dependencies
- Phases 01 & 02 completed.
- Existing `extension/src/content/*` and `extension/src/popup/*`.

## Constraints
- Zero regressions across `phase-01..04`, `discharge-phase-01..04`, and `cover-sheet-phase-01..04`.
- Strictly `.textContent` (never `innerHTML`) and strict MV3 CSP in `popup.html`.
- Keep `DISCHARGE_SETTINGS` storage schema strictly `{ templateCase, doctorCode, doctorName }`.
- Zero background messages emitted on `initContentApp()` mount or `fabBtn.click()` / `fabCoverBtn.click()`.

## Acceptance Criteria
- Floating Widget and Popup both display selectable patient address (`user-select: text`) and copy it cleanly via HTTP-safe clipboard helper without altering `.field-value` (`2`) or `.copy-btn` (`2`) counts.
- Selecting `Chuyển tuyến` in Widget or Popup writes `"Chuyển tuyến/Chuyển cơ sở KBCB theo yêu cầu chuyên môn"`, referral advice, bold referral direction, preserves `Phòng hẹn khám` + `Hẹn tái khám`, and leaves `Viện chuyển đến` untouched for manual doctor input.
- 1-click `Tạo & Ký Giấy chuyển tuyến` (`.fab-referral-btn`, `.referral-action-btn`, `#referral-sign-btn`) guards against double-clicks, shows `soPhieu` + `hospitalName` + `signerName`, discards stale SPA responses, handles `already_signed` / `signed_existing` / `SIGNER_MISSING_KCV_PERMISSION` / `MISSING_TARGET_HOSPITAL` / `NO_TOKEN` / `CONTEXT_INVALIDATED`, and escapes XSS payloads via `.textContent`.
- Non-patient tabs disable `#referral-sign-btn` and `#copy-address-btn`.

## Comprehensive File-Based Test
- **Test File:** `extension/test/referral-phase-03-ui-and-popup.test.mjs`
- **Command:** `node --test --import ./extension/test/setup.mjs extension/test/referral-phase-03-ui-and-popup.test.mjs`
- **Coverage:**
  1. Floating Widget + `initContentApp` address & referral UX: zero messages on mount, DOM address extraction (`extractPatientAddressFromDocument`), selectable `.patient-address-value` (`user-select: text`) + `.address-copy-btn` HTTP copy, 1-click `.fab-referral-btn` sending `CREATE_AND_SIGN_REFERRAL` without `GET_LATEST_SURGERY`, double-click busy lock, `.card-body` keeping `.field-value` (`2`) & `.copy-btn` (`2`).
  2. Discharge `"chuyen_tuyen"` toggle in Widget & `content-main.js`: switching `[Ra viện | Chuyển tuyến]` autofills `"Chuyển tuyến/Chuyển cơ sở KBCB theo yêu cầu chuyên môn"` + referral advice + follow-up room without modifying `DISCHARGE_SETTINGS` storage or touching `Viện chuyển đến`.
  3. Resilience & SPA safety: `signed_existing`, `already_signed`, `SIGNER_MISSING_KCV_PERMISSION`, `MISSING_TARGET_HOSPITAL`, `NO_TOKEN`, `CONTEXT_INVALIDATED`, XSS `.textContent` escaping, and SPA patient-switch discarding stale in-flight referral responses.
  4. Toolbar Popup (`popup.html` parsed + MV3 CSP verified): hydrates `#patient-address-value` & `#referral-badge` from `GET_REFERRAL_STATUS`, copies address via `#copy-address-btn`, switches `#mode-chuyentuyen-btn` and forwards `dischargeMode` in `AUTOFILL_DISCHARGE`, executes 1-click `#referral-sign-btn`, handles `UNAUTHORIZED` auth disconnect and non-patient tab disabling.
