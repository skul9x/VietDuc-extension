# Phase 03: Floating Button UI, Shadow DOM & SPA Navigation

> **Status:** Completed (2026-11-25) — Verified via `extension/test/phase-03-content-ui.test.mjs` (5/5 tests passing).

## Objective
Implement the Content Script injected on `http://10.212.1.100:2320/*` featuring a Shadow DOM-isolated floating button and result card on patient detail pages, SPA route-change tracking, and an HTTP-safe clipboard copy utility.

## Scope
- `spa-router.js`: Detect client-side SPA navigation (`window.navigation` API + `MutationObserver` fallback) and notify the widget whenever `nbDotDieuTriId` changes or leaves a patient detail route.
- `clipboard.js`: Synchronous HTTP-safe copy helper (uses `navigator.clipboard.writeText` when `isSecureContext === true`, with synchronous `<textarea>` + `document.execCommand('copy')` fallback inside the user click gesture for `http://10.212.1.100:2320`).
- `floating-widget.js`: Shadow DOM (`mode: "open"`) UI component with `all: initial` reset, floating trigger button, loading spinner, result card showing `chanDoan` + cleaned `tenDichVu` (plus toggle/note if `chanDoan` is unavailable in fallback mode), per-field Copy buttons, and a "Copy cả 2" button.
- `content.js`: Orchestrates `spa-router`, `floating-widget`, and `chrome.runtime.sendMessage({ type: "GET_LATEST_SURGERY", nbDotDieuTriId })`.
- Out of scope: Popup UI, extension icons, and full captured-fixture E2E harness (covered in Phase 04).

## Requirements
### Functional
- **Visibility Control:** Floating button appears ONLY when the current URL matches a patient detail route (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`). Navigating back to the inpatient list hides and unmounts/hides the widget; switching from patient A to patient B immediately clears stale data and closes or resets the card.
- **One-Click Fetch:** Clicking the floating button sends `{ type: "GET_LATEST_SURGERY", nbDotDieuTriId }` to the Service Worker, displays a loading state while fetching, and renders:
  - Label `Chẩn đoán sau phẫu thuật` + value (`Trượt đốt sống L5S1`) + `Copy` button.
  - Label `Tên phẫu thuật` + cleaned value (`Cố định cột sống và hàn khớp liên thân đốt cột sống thắt lưng - cùng đường sau qua lỗ liên hợp (TLIF)`) + `Copy` button.
  - Action `Copy cả 2` (copies formatted multi-line text: `Sau phẫu thuật: <chanDoan>\nTên phẫu thuật: <tenDichVu>`).
- **Copy Feedback:** Clicking any Copy button updates button text/badge to `"Đã copy"` for ~1.5 seconds without closing the card.
- **Close / Refresh:** Card includes a close (`×`) button and a refresh (`↻`) button to re-fetch if a surgical form was just signed.

### Non-Functional
- **CSS Isolation:** Wrap all widget DOM and `<style>` inside a Shadow Root with `:host { all: initial; ... }` and high `z-index` (`2147483000`) so HIS Ant Design / Bootstrap styles never leak in or break layout.
- **HTTP Compatibility:** Copy must succeed on plain `http://10.212.1.100:2320` without throwing `Cannot read properties of undefined (reading 'writeText')`.
- **Single Instance:** Content script must guard against duplicate root containers (`#his-surgery-helper-root`) on re-injection.

## How to Implement
1. **Create `extension/src/content/clipboard.js`:**
   - Export `copyTextToClipboard(text, { doc = document, nav = navigator, win = window } = {})`:
     - If `win.isSecureContext && nav?.clipboard?.writeText`, try `await nav.clipboard.writeText(text)`.
     - Otherwise (or on catch), create an off-screen `<textarea readonly>`, set `.value = text`, append to `doc.body` (or active container), call `.select()` + `.setSelectionRange(0, text.length)`, execute `doc.execCommand('copy')`, remove the textarea, and return boolean success.
2. **Create `extension/src/content/spa-router.js`:**
   - Export `observeSpaRouteChanges(onRouteChange, { win = window, doc = document, Observer = MutationObserver } = {})`:
     - Evaluate initial `win.location.href` via `extractPatientIdFromUrl`.
     - Attach `win.navigation?.addEventListener('navigatesuccess', ...)` if available, plus `popstate` and a lightweight `Observer` watching `doc` and comparing `win.location.href !== lastHref`.
     - Invoke `onRouteChange({ url, patientId })` only when `href` or `patientId` actually changes, and return a `cleanup()` function disconnecting observers/listeners.
3. **Create `extension/src/content/floating-widget.js`:**
   - Export `createFloatingWidget({ doc = document, onFetch, onCopy })`:
     - Creates host `<div id="his-surgery-helper-root">` (reusing or replacing existing node) with `attachShadow({ mode: 'open' })`.
     - Injects scoped `<style>` with `all: initial` reset, floating pill button (`bottom: 24px; right: 24px; position: fixed;`), and compact card panel above the button.
     - Exposes `setPatientId(patientId)`, `hide()`, `setLoading()`, `setResult(data)`, `setError(message)`, and `destroy()`.
     - Note: Use `textContent` (never `innerHTML`) when rendering API strings (`chanDoan`, `tenDichVu`, error messages) to prevent XSS.
4. **Create `extension/src/content/content.js`:**
   - Because MV3 static content scripts default to classic scripts (unless bundled or dynamically imported via `chrome.runtime.getURL`), use `import(chrome.runtime.getURL('src/content/content-main.js'))` (with `"web_accessible_resources"` declared in `manifest.json` for `src/content/*.js` and `src/shared/*.js` matched to `http://10.212.1.100:2320/*`) so all modules remain clean ES modules testable in Node!
   - Update `extension/manifest.json` to add `web_accessible_resources` for `http://10.212.1.100:2320/*`.

## Files to Create/Modify
- `extension/src/content/clipboard.js` - Secure-context + HTTP `execCommand('copy')` fallback helper
- `extension/src/content/spa-router.js` - SPA URL & `nbDotDieuTriId` change observer with cleanup
- `extension/src/content/floating-widget.js` - Shadow DOM floating button + result card controller
- `extension/src/content/content-main.js` - ES module entry point connecting router, widget, and `chrome.runtime.sendMessage`
- `extension/src/content/content.js` - Thin loader dynamically importing `content-main.js` via `chrome.runtime.getURL`
- `extension/manifest.json` - Add `web_accessible_resources` for ES module content imports

## Dependencies
- Phase 01 (`manifest.json`, `src/shared/url-parser.js`, `src/shared/constants.js`).
- Phase 02 (`GET_LATEST_SURGERY` message contract in `service-worker.js`).

## Constraints
- Never inject API strings via `innerHTML`; always bind dynamic text with `.textContent`.
- `web_accessible_resources` must restrict `matches` to `["http://10.212.1.100:2320/*"]` (never `<all_urls>`).
- Clicking Copy must execute synchronously enough to preserve user activation for `execCommand('copy')`.

## Acceptance Criteria
- Floating button is hidden on non-patient URLs and visible on `/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`.
- Switching between two patient IDs in SPA mode resets previous results immediately without leaking patient A's diagnosis onto patient B's screen.
- Shadow DOM root isolates widget styles (`mode: 'open'`, `:host` reset) and prevents duplicate root injection.
- `copyTextToClipboard` succeeds in both HTTPS (`navigator.clipboard.writeText`) and non-HTTPS (`isSecureContext === false`, `execCommand('copy')`) environments.

## Comprehensive File-Based Test
- **Test File:** `extension/test/phase-03-content-ui.test.mjs`
- **Coverage:** Runs via `node --test` using minimal DOM/ShadowRoot/Window stubs to verify:
  1. `observeSpaRouteChanges` emitting initial `patientId`, detecting `location.href` transitions to another patient ID, emitting `null` when navigating back to the list, and stopping callbacks after `cleanup()`.
  2. `createFloatingWidget` mounting cleanly into a Shadow Root, hiding when `patientId` is `null`, transitioning `loading` -> `success` (rendering `chanDoan` and `tenDichVu` safely via `textContent`), resetting state when `setPatientId` changes, and rendering errors via `setError`.
  3. `copyTextToClipboard` testing both `isSecureContext: true` (`navigator.clipboard.writeText`) and `isSecureContext: false` (`textarea` + `document.execCommand('copy')` fallback).
