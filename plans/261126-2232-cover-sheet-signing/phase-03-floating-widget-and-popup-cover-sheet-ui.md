# Phase 03: Unified 1-Click Cover Sheet Signing UI (Floating Widget & Toolbar Popup)

> **Status:** Completed (2026-11-26) — Verified via `extension/test/cover-sheet-phase-03-ui-and-popup.test.mjs` (4/4 tests passing).  
> **Dependencies:** Phases 01 & 02 (`constants.js`, `cover-sheet-domain.js`, `his-api-service.js`, `cover-sheet-service.js`)

## Objective
Expose unified 1-click **"Gán ký Tờ bìa BA"** and **"Mở Tờ bìa BA"** actions across both the Shadow DOM Floating Widget and the Toolbar Popup, displaying the logged-in clinician signer identity and cover-sheet signing status directly on-screen with zero confirmation friction and full backward compatibility with all existing v1.0/v2.0 UI and tests.

## Scope
- Modify `extension/src/content/floating-widget.js`:
  - Add a 1-click floating pill `.fab-cover-btn` (`"Gán ký Tờ bìa"`) beside `.fab-btn` (`"PT mới nhất"`) inside `.fab-bar`.
  - Add a persistent `.cover-sheet-section` mounted inside `.card` right after `.card-body` (so `clearBody()` for surgery preview loading/errors never wipes cover-sheet controls/feedback).
  - Display: section header (`"Tờ bìa bệnh án (P478)"`), `.cover-sheet-badge` (`Chưa kiểm tra` / `Chưa gán ký` / `Đã gán ký`), `.cover-sheet-check-btn` (`"Kiểm tra"`), `.cover-sheet-signer` (`Người ký: ...`), 1-click `.cover-sheet-sign-btn` (`"Gán ký Tờ bìa BA"`), `.cover-sheet-open-btn` (`"Mở Tờ bìa BA"`), and `.cover-sheet-status-slot`.
  - Expose widget methods (`setCoverSheetBusy`, `setCoverSheetState`, `openCardForCoverSheet`) and callbacks (`onSignCoverSheet`, `onCheckCoverSheetStatus`, `onOpenCoverSheet`).
- Modify `extension/src/content/content-main.js`:
  - Connect `onSignCoverSheet`, `onCheckCoverSheetStatus`, and `onOpenCoverSheet` to `ASSIGN_COVER_SHEET_SIGNER`, `GET_COVER_SHEET_STATUS`, and `win.open(url, "_blank", "noopener,noreferrer")`.
  - Add `coverSheetSequence` guard to discard stale async responses after SPA patient changes and reset cover-sheet UI state when switching patients.
  - **Regression Guard:** Fire cover-sheet messages **only** when the user explicitly clicks `.fab-cover-btn`, `.cover-sheet-sign-btn`, or `.cover-sheet-check-btn` (never auto-fire on widget mount or during `fabBtn.click()` so existing v1.0/v2.0 message counts and single-stub tests stay untouched).
- Modify `extension/src/popup/popup.html`, `extension/src/popup/popup.css`, and `extension/src/popup/popup.js`:
  - Add `#cover-sheet-section` inside `#main-view` below `#discharge-section` with strict MV3 CSP compliance (no inline scripts or event handlers).
  - Hydrate `#cover-sheet-signer` from `GET_AUTH_STATUS.signer` and non-blockingly check `#cover-sheet-badge` via `GET_COVER_SHEET_STATUS` when `activePatientId && hasAuthToken`.
  - Wire 1-click `#cover-sheet-sign-btn` (`ASSIGN_COVER_SHEET_SIGNER`) and `#cover-sheet-open-btn` (`tabs.create({ url })`), keeping all new DOM queries null-safe for minimal popup stubs in earlier test suites.
- **Out of scope:** Real `Flows/` E2E integration replay, manifest packaging audit, and live-HIS XML verification checklist (Phase 04).

## Requirements

### Functional
1. **1-Click Signing Without Confirmation Modal:**
   - Clicking `.fab-cover-btn` (from collapsed floating bar), `.cover-sheet-sign-btn` (inside widget card), or `#cover-sheet-sign-btn` (in Popup) immediately triggers `ASSIGN_COVER_SHEET_SIGNER` for the active patient ID without popping up any extra confirmation modal.
   - While signing is in progress, disable sign buttons (`"Đang gán ký..."`) to prevent double-clicks.
   - When `GET_COVER_SHEET_STATUS` or `ASSIGN_COVER_SHEET_SIGNER` confirms `signed: true` (or `status: "already_signed"`), update badge to `"Đã gán ký"`, display the assigned signer name (`signerName`), disable `.cover-sheet-sign-btn` / `#cover-sheet-sign-btn` / `.fab-cover-btn` (preventing redundant repeat mutations), and keep `"Mở Tờ bìa BA"` enabled.
2. **Logged-In Signer Visibility & Editor Preview Link:**
   - Display `Người ký: {displayLabel}` (from `currentSigner.displayLabel`, or `"Tài khoản HIS đang đăng nhập"` prior to first fetch in Content Widget).
   - Provide `"Mở Tờ bìa BA"` button opening `editorUrl` (or `buildCoverSheetEditorUrl(activePatientId)` fallback if clicked before status check) via `win.open(url, "_blank", "noopener,noreferrer")` in Content Script or `tabs.create({ url })` in Popup.
3. **Independent Widget Card & SPA Lifecycle (`floating-widget.js`, `content-main.js`):**
   - Clicking `.fab-cover-btn` opens `.card` via `openCardForCoverSheet()`. If `currentState === "idle"`, render a clean neutral hint inside `cardBody` (`"Bấm 'PT mới nhất' nếu cần xem Phiếu phẫu thuật (P114)."`) without starting a P114 fetch or altering `currentState === "idle"` (so clicking `.fab-btn` afterward still fetches P114 normally).
   - Switching to another patient (`patientId !== activePatientId`) increments `coverSheetSequence`, closes `.card`, clears `cardBody`, and resets cover-sheet UI state (`signed: false`, default badge `"Chưa kiểm tra"`, empty `.cover-sheet-status-slot`).
   - Navigating off a patient route (`patientId === null`) hides the widget cleanly.
   - Invalidated extension context (`CONTEXT_INVALIDATED` / `!isExtensionContextValid(runtime)`) renders F5 reload guidance in `.cover-sheet-status-slot`.
4. **Popup Integration & Minimal-Stub Compatibility (`popup.html`, `popup.css`, `popup.js`):**
   - `popup.html` contains `#cover-sheet-section`, `#cover-sheet-badge`, `#cover-sheet-signer`, `#cover-sheet-sign-btn`, `#cover-sheet-open-btn`, and `#cover-sheet-status` with zero inline scripts or `on*` attributes.
   - When `activePatientId` is null (non-patient tab), disable `#cover-sheet-sign-btn` and `#cover-sheet-open-btn`.
   - Null-guard every cover-sheet element in `popup.js` so existing `phase-04-e2e-integration.test.mjs` (`createPopupDocument()` with 5 elements) continues passing unchanged.
   - During initial Popup status check (`GET_COVER_SHEET_STATUS`), only call `markAuthDisconnected()` if `res?.code === "NO_TOKEN" || res?.code === "UNAUTHORIZED"`; ignore unmocked `{ ok: false }` gracefully.
   - Handle `NO_TOKEN` / `UNAUTHORIZED` during `#cover-sheet-sign-btn` click by flipping auth badge via `markAuthDisconnected()` and showing F5 guidance in `#cover-sheet-status`.
5. **XSS & Isolation Safety:**
   - Render all dynamic strings (`signerName`, `displayLabel`, `message`) strictly via `.textContent` — never `innerHTML`.

### Non-Functional
- Maintain `:host { all: initial !important; }` Shadow DOM isolation (`mode: "open"`) and z-index `2147483000`.
- Keep all existing CSS class names and IDs intact (`.fab-btn`, `.card`, `.card-body`, `.field-value`, `.copy-btn`, `.copy-all-btn`, `.autofill-btn`, `.autofill-status-slot`, `.status-box.status-error`, `#his-surgery-helper-root`) so every existing selector assertion passes verbatim.

## How to Implement

### Step 1: Upgrade `extension/src/content/floating-widget.js`
- Import `buildCoverSheetEditorUrl` from `../shared/cover-sheet-domain.js`.
- In `WIDGET_STYLES`, add styles for `.fab-bar` (flex row, gap `8px`, `align-items: center`), `.fab-cover-btn` (distinct indigo/emerald pill accent `#4f46e5`, disabled state), `.cover-sheet-section` (`padding: 0 12px 12px`, `border-top: 1px solid #e2e8f0`, `.cover-sheet-section[hidden] { display: none; }`), `.cover-sheet-header`, `.cover-sheet-badge` (`.badge-muted`, `.badge-ok`, `.badge-warn`), `.cover-sheet-actions` (2-button row), `.cover-sheet-sign-btn`, `.cover-sheet-open-btn`, and `.cover-sheet-status-slot`.
- Mount `coverSheetSection` inside `card` as a sibling immediately after `cardBody`, so `clearBody()` only clears `cardBody`.
- Track cover-sheet state inside widget closure:
  `let coverSheetState = { busy: false, signed: false, signerName: null, currentSigner: null, editorUrl: null, statusType: null, statusMessage: null };`
- Wire `.fab-cover-btn` click → guard `!currentPatientId || coverSheetState.busy || coverSheetState.signed`, call `openCardForCoverSheet()`, and invoke `onSignCoverSheet(currentPatientId)`.
- Wire `.cover-sheet-sign-btn` click → same guard + `onSignCoverSheet(currentPatientId)`.
- Wire `.cover-sheet-check-btn` click → guard `!currentPatientId || coverSheetState.busy`, invoke `onCheckCoverSheetStatus(currentPatientId)`.
- Wire `.cover-sheet-open-btn` click → guard `!currentPatientId`, resolve `coverSheetState.editorUrl || buildCoverSheetEditorUrl(currentPatientId)` and call `onOpenCoverSheet(url)`.
- Implement `setPatientId(patientId)` and `hide()` to reset `coverSheetState` cleanly whenever `normalized !== currentPatientId` or hiding.

### Step 2: Upgrade `extension/src/content/content-main.js`
- Track `let coverSheetSequence = 0;` alongside `fetchSequence` and `fillSequence`.
- Increment `coverSheetSequence += 1` whenever `patientId !== activePatientId` in `observeSpaRouteChanges`.
- Implement `runCoverSheetAction(patientId, messageType, busyStatusMessage)`:
  - Guard `!patientId || patientId !== activePatientId`.
  - Check `isRuntimeInvalidated(runtime)` → update widget status to error `CONTEXT_INVALIDATED_MESSAGE`.
  - Increment `const reqSeq = ++coverSheetSequence;`, call `widget.setCoverSheetBusy(true)` and `widget.setCoverSheetState({ statusType: "info", statusMessage: busyStatusMessage })`.
  - `await sendRuntimeMessage({ type: messageType, nbDotDieuTriId: patientId })`.
  - Discard result if `reqSeq !== coverSheetSequence || activePatientId !== patientId`.
  - Map response (`ok && status === "assigned"`, `ok && status === "already_signed"`, `ok` from `GET_COVER_SHEET_STATUS`, or `!ok` error) cleanly into `widget.setCoverSheetState(...)`.
  - Always clear `widget.setCoverSheetBusy(false)` in `finally` if `reqSeq === coverSheetSequence`.
- Wire `onOpenCoverSheet`: `win?.open?.(url, "_blank", "noopener,noreferrer")`.

### Step 3: Upgrade `extension/src/popup/popup.html`, `popup.css`, and `popup.js`
- **`popup.html`:** Add `<section id="cover-sheet-section" class="cover-sheet-section">` inside `#main-view` after `#discharge-section` containing:
  - `#cover-sheet-badge`
  - `#cover-sheet-signer`
  - `#cover-sheet-sign-btn` (`disabled`)
  - `#cover-sheet-open-btn` (`disabled`)
  - `#cover-sheet-status` (`hidden`)
- **`popup.css`:** Style `.cover-sheet-section`, `.cover-sheet-actions`, `.btn-cover` (`#4f46e5`), and reuse `.badge` / `.status-box` styles cleanly within `356px` width.
- **`popup.js`:**
  - Import `buildCoverSheetEditorUrl` from `../shared/cover-sheet-domain.js`.
  - Query new DOM elements (`coverSheetBadgeEl`, `coverSheetSignerEl`, `coverSheetSignBtn`, `coverSheetOpenBtn`, `coverSheetStatusEl`) with full null-checks.
  - Render helper `renderCoverSheetStatus(type, message)` and `syncCoverSheetUI(...)`.
  - Hydrate `#cover-sheet-signer` from `auth.signer?.displayLabel` right after `GET_AUTH_STATUS`.
  - After inspecting `activePatientId`, enable `#cover-sheet-sign-btn` & `#cover-sheet-open-btn` when `activePatientId` exists; if `hasAuthToken && (coverSheetSignBtn || coverSheetBadgeEl)`, fetch initial `GET_COVER_SHEET_STATUS` cleanly.
  - Handle `#cover-sheet-sign-btn` click (`ASSIGN_COVER_SHEET_SIGNER`) and `#cover-sheet-open-btn` click (`tabs.create({ url })`).

## Files to Create / Modify
- **Modify:** `extension/src/content/floating-widget.js` — Add `.fab-bar`, `.fab-cover-btn`, persistent `.cover-sheet-section`, and cover-sheet state API.
- **Modify:** `extension/src/content/content-main.js` — Wire cover-sheet signing/status/open callbacks with SPA sequence guards and context-invalidation handling.
- **Modify:** `extension/src/popup/popup.html` — Add `#cover-sheet-section` markup (strict CSP).
- **Modify:** `extension/src/popup/popup.css` — Style `#cover-sheet-section` and action buttons.
- **Modify:** `extension/src/popup/popup.js` — Hydrate signer/status, handle 1-click `#cover-sheet-sign-btn` and `#cover-sheet-open-btn`.

## Dependencies
- Phases 01 & 02 completed.
- Existing `extension/src/content/floating-widget.js`, `extension/src/content/content-main.js`, and `extension/src/popup/popup.{html,css,js}`.

## Constraints
- Preserve 100% compatibility with existing `phase-03-content-ui.test.mjs`, `phase-04-e2e-integration.test.mjs`, and `discharge-phase-03-ui-ux-and-settings.test.mjs`.
- Strictly no `innerHTML` for API/JWT text; strictly `.textContent`.
- Strictly no inline `<script>` or `on*` handlers in `popup.html`.
- Do not dispatch extra background messages on `initContentApp()` mount or `fabBtn.click()`.

## Acceptance Criteria
- Floating Widget `.fab-cover-btn` triggers 1-click `ASSIGN_COVER_SHEET_SIGNER` without invoking `GET_LATEST_SURGERY`, prevents double-clicks, shows signer & success status, disables duplicate sign clicks once signed, and keeps `"Mở Tờ bìa BA"` opening `editorUrl` via `win.open(..., "_blank", "noopener,noreferrer")`.
- Independent `"PT mới nhất"` preview (`fabBtn`) continues working before or after cover-sheet signing.
- SPA route transitions discard in-flight cover-sheet responses and reset cover-sheet UI state; context invalidation displays F5 guidance cleanly.
- Toolbar Popup hydrates signer from `GET_AUTH_STATUS.signer`, loads initial cover-sheet status via `GET_COVER_SHEET_STATUS`, signs in 1 click via `#cover-sheet-sign-btn`, handles `already_signed` and `NO_TOKEN`/`UNAUTHORIZED` auth disconnect, opens editor tab via `tabs.create`, and disables cover-sheet buttons on non-patient pages.
- XSS payloads in `signerName`/`fullName`/`message` render harmlessly via `.textContent`.
- Zero regressions in existing `phase-03`, `phase-04`, and `discharge-phase-03` tests.

## Comprehensive File-Based Test
- **Test File:** `extension/test/cover-sheet-phase-03-ui-and-popup.test.mjs`
- **Command:** `node --test --import ./extension/test/setup.mjs extension/test/cover-sheet-phase-03-ui-and-popup.test.mjs`
- **Coverage:**
  1. Floating Widget + `initContentApp` happy path: 1-click `.fab-cover-btn` triggers `ASSIGN_COVER_SHEET_SIGNER` only (no `GET_LATEST_SURGERY`), guards duplicate click while busy, updates badge/signer/status, opens `editorUrl` with `"noopener,noreferrer"`, and leaves `PT mới nhất` preview functional afterward.
  2. Floating Widget resilience: `already_signed` feedback, `NO_TOKEN` & `CONTEXT_INVALIDATED` errors, XSS `.textContent` safety, and SPA patient-switch sequence guard discarding stale in-flight signing results.
  3. Toolbar Popup (`popup.html` parsed + MV3 CSP verified): hydrates signer from `GET_AUTH_STATUS.signer`, reads initial status via `GET_COVER_SHEET_STATUS`, executes 1-click `#cover-sheet-sign-btn`, updates badge/status, and opens HIS Editor URL via `tabs.create` on `#cover-sheet-open-btn`.
  4. Toolbar Popup error & tab states: pre-signed `already_signed` state, `NO_TOKEN`/`UNAUTHORIZED` auth badge disconnect, and non-patient URL disabling `#cover-sheet-sign-btn` & `#cover-sheet-open-btn`.
