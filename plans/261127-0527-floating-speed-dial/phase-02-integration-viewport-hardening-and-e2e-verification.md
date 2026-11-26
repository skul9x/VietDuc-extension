# Phase 02: Viewport Hardening, Content-App Integration & E2E Speed Dial Verification

**Status:** Completed  
**Dependencies:** Phase 01 (`plans/261127-0527-floating-speed-dial/phase-01-bottom-left-vertical-speed-dial-widget.md`)

## Objective

Harden the bottom-left `.card` + vertical Speed Dial stack for smaller hospital monitor viewports, ensure `Escape` key handling and `card` collapse behaviors never interfere with HIS page modals during live `initContentApp()` execution, verify zero regressions across all v1–v4 flows (P114, Discharge Autofill, Cover Sheet Signing, Referral Flow) via full E2E integration testing, and produce a concise live-HIS manual verification checklist.

## Scope

- Viewport & interaction hardening in `extension/src/content/floating-widget.js`:
  - Bound `.card` height safely (`max-height: calc(100vh - 220px); overflow-y: auto;` or sticky `.card-header` + scrollable `.card-content` / `.card`) so that when both `.card` and the 3-button vertical Speed Dial are open simultaneously on 720p/768p screens, `.card` never clips off the top edge of the viewport.
  - Ensure `Escape` inside Shadow DOM also handles collapsing `.card` cleanly if Speed Dial is already collapsed (or collapses Speed Dial first without bubbling to HIS AntD modal), and verify `mouseenter` / outside HIS interactions do not unexpectedly mutate widget state.
- Integration verification with `extension/src/content/content-main.js` (read-only unless a concrete integration fix is needed, e.g., verifying SPA route changes reset Speed Dial and abort in-flight operations cleanly).
- Audit `extension/manifest.json` and `web_accessible_resources` (no new files added to `src/content/`, confirming `floating-widget.js` remains exposed strictly to `HIS_WEB_ORIGIN`).
- Author live-HIS manual visual/interaction checklist in `docs/CHECKLIST-speed-dial-manual-verification.md`.

## Requirements

### Functional
1. When `.card` is open above the expanded vertical Speed Dial on shorter viewports, `.card` stays constrained inside the viewport (`max-height` + `overflow-y: auto`) with `.card-header` reachable.
2. When `initContentApp()` mounts on a patient detail page (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`), the widget mounts at bottom-left in collapsed state (only `.fab-launcher-btn` visible, `.fab-bar.hidden === true`, `.card.hidden === true`) and fires **zero** background API messages on mount.
3. Opening the Speed Dial and running P114 fetch, Cover Sheet status/sign, and Referral status/sign sequentially in a single patient session keeps the Speed Dial expanded after each action until the clinician explicitly collapses it.
4. Navigating to another patient via SPA (`history.pushState` / `popstate`) aborts in-flight operations and resets the Speed Dial back to collapsed (`fabBar.hidden === true`, `.card.hidden === true`).
5. Navigating away from a patient detail URL hides `#his-surgery-helper-root` (`host.hidden === true`) and resets Speed Dial state.
6. Pressing `Escape` inside `#his-surgery-helper-root` while a HIS AntD modal (`Thông tin ra viện`) is also mounted in `document.body` does **not** bubble `Escape` to `document` / AntD modal listeners.

### Non-Functional
1. Maintain 100% pass rate across all existing `extension/test/*.test.mjs` suites (v1–v4) without modifying existing test files (note: Phase 04 flow tests referencing `Flows/` follow existing workspace path expectations).
2. Keep `manifest.json` least-privilege permissions unchanged (`activeTab`, `storage`, `webRequest`, `clipboardWrite`).
3. Keep zero external dependencies and strict CSP compliance.

## HOW to Implement

1. **Add Viewport-Safe `.card` Sizing & Sticky Header in `extension/src/content/floating-widget.js`:**
   - Update `.card` rule in `WIDGET_STYLES`:
     ```css
     .card {
       width: 376px;
       max-width: calc(100vw - 48px);
       max-height: calc(100vh - 220px);
       overflow-y: auto;
       overscroll-behavior: contain;
       ...
     }
     ```
   - Make `.card-header` `position: sticky; top: 0; z-index: 2;` so the title, refresh button (`↻`), and close button (`×`) stay pinned at the top if `.card` scrolls on compact screens.
   - Use `overscroll-behavior: contain` on `.card` so scrolling inside the card does not scroll the underlying HIS patient table.

2. **Refine Shadow DOM `Escape` Precedence in `extension/src/content/floating-widget.js`:**
   - In the `shell` `keydown` listener for `Escape`:
     - Always call `event.preventDefault?.()` and `event.stopPropagation?.()` when either `speedDialOpen` is `true` or `!card.hidden`.
     - If `speedDialOpen` is `true`, collapse Speed Dial (`speedDialOpen = false`, `syncSpeedDialUI()`) and focus `fabLauncherBtn`.
     - Else if `!card.hidden`, close `.card` (`card.hidden = true`).
     - This ensures pressing `Escape` once collapses the Speed Dial while preserving the visible `.card`, pressing `Escape` a second time closes `.card`, and neither leaks `Escape` to HIS AntD modals.

3. **Verify `content-main.js` & `manifest.json` Compatibility:**
   - Confirm `content-main.js` calls `widget.setPatientId(patientId)` on initial mount and SPA route changes, and `widget.hide()` on non-patient routes—automatically enforcing collapsed-by-default on every patient entry with zero changes required to `content-main.js`.
   - Confirm `manifest.json` already lists `src/content/floating-widget.js` in `web_accessible_resources` scoped strictly to `http://10.212.1.100:2320/*`.

4. **Create Manual Live-HIS Verification Checklist:**
   - Write `docs/CHECKLIST-speed-dial-manual-verification.md` covering visual placement at bottom-left on live HIS (`10.212.1.100:2320`), non-overlap with HIS left sidebar / bottom controls, click-to-expand vertical 3-button layout, sticky-open multi-action behavior, `.card` scroll on smaller screens, `Escape` isolation when `Thông tin ra viện` modal is open, and SPA navigation reset.

## Files to Create / Modify

- **Modify:** `extension/src/content/floating-widget.js` — add `.card` viewport `max-height` + `overflow-y: auto` + sticky `.card-header` + `overscroll-behavior: contain`, and 2-step `Escape` isolation (Speed Dial -> `.card`).
- **Create:** `docs/CHECKLIST-speed-dial-manual-verification.md` — concise live-HIS browser verification checklist.
- **Create:** `extension/test/speed-dial-phase-02-e2e-verification.test.mjs` — comprehensive Phase 02 E2E integration & manifest audit test file.

## Dependencies

- Phase 01 completed (`extension/src/content/floating-widget.js` Speed Dial structure and `isSpeedDialOpen()` API).
- `extension/src/content/content-main.js` (read-only verification).
- `extension/manifest.json` (read-only audit).

## Constraints

- Zero new permissions in `extension/manifest.json`.
- Zero background API calls triggered on `initContentApp()` mount or `.fab-launcher-btn` toggle.
- Must not break `v1`–`v4` UI contracts (`.field-value` count, `.copy-btn` count, `.patient-address-section`, `.cover-sheet-section`, `.referral-section`).

## Acceptance Criteria

1. `.card` includes `max-height: calc(...)`, `overflow-y: auto`, `overscroll-behavior: contain`, and sticky `.card-header`.
2. `initContentApp()` mounts collapsed at bottom-left with zero runtime messages, allows expanding Speed Dial via `.fab-launcher-btn`, keeps Speed Dial open across P114 + Cover Sheet + Referral actions, and resets cleanly to collapsed on SPA patient switch or route exit.
3. Dispatching `Escape` inside `#his-surgery-helper-root` while a document-level HIS modal listener is attached collapses the Speed Dial (first press) then `.card` (second press) without triggering the document-level `Escape` listener.
4. `manifest.json` passes least-privilege and `web_accessible_resources` audit.
5. `docs/CHECKLIST-speed-dial-manual-verification.md` is created and accurate.
6. Phase 02 comprehensive test file passes alongside all existing UI/domain/background tests.

## Comprehensive File-Based Test

- **Test File:** `extension/test/speed-dial-phase-02-e2e-verification.test.mjs`
- **Assertions to cover in this single test file:**
  1. **Full `initContentApp()` Lifecycle & Zero-Eager-Fetch:** Mount `initContentApp()` on patient `582732`, verify `#his-surgery-helper-root` is mounted with collapsed Speed Dial (`fabBar.hidden === true`, `card.hidden === true`) and `0` `runtime.sendMessage` calls before user interaction; open launcher and verify still `0` `runtime.sendMessage` calls until an action button is clicked.
  2. **Multi-Action Sticky-Open Flow (P114 + Cover Sheet + Referral):** Click `.fab-btn` (P114), `.fab-cover-btn` (Cover Sheet), and `.fab-referral-btn` (Referral) sequentially via `initContentApp()` runtime mocks; verify all 3 workflows update `.card` sections accurately while `.fab-bar.hidden` stays `false` throughout.
  3. **SPA Navigation Reset & Host AntD Modal `Escape` Isolation:** Register a `document`-level `keydown` spy (simulating AntD modal `Escape` close); verify `Escape` on `.widget-shell` collapses Speed Dial first, then `.card` second, with `0` invocations of the document-level `Escape` listener; then trigger SPA `pushState` to patient `582733` and verify Speed Dial resets to collapsed (`fabBar.hidden === true`, `card.hidden === true`) and hides on non-patient URL.
  4. **Viewport CSS & Manifest Audit:** Assert `WIDGET_STYLES` includes `.card` `max-height`, `overflow-y: auto`, `overscroll-behavior: contain`, and sticky `.card-header`; audit `extension/manifest.json` permissions and `web_accessible_resources` for `floating-widget.js`.
