# Phase 01: Bottom-Left Vertical Speed Dial Layout, Launcher State & Accessibility

**Status:** Completed  
**Dependencies:** None (builds directly on existing `extension/src/content/floating-widget.js`)

## Objective

Refactor the Floating Widget in `extension/src/content/floating-widget.js` from a permanently expanded horizontal bottom-right 3-button bar into a compact **bottom-left circular launcher** that expands vertically upward into the 3 existing pill buttons on click, stays open across multi-action workflows until explicitly collapsed, resets to collapsed per patient/navigation, and enforces WAI-ARIA + Shadow DOM `Escape` isolation + `prefers-reduced-motion` best practices.

## Scope

- CSS layout & motion updates in `WIDGET_STYLES` inside `extension/src/content/floating-widget.js`:
  - Anchor `:host` at bottom-left (`bottom: 24px`, `left: 24px`, removing `right: 24px`).
  - Align `.widget-shell` and `.card` to `flex-start` so `.card` expands upward from the bottom-left control stack.
  - Style `.fab-launcher-btn` (`48px x 48px` circular FAB with clear collapsed/open visual morph and tooltip) and vertical `.fab-bar` stack (`flex-direction: column; align-items: flex-start; gap: 8px;`).
  - Add smooth `200ms` `cubic-bezier(0.4, 0, 0.2, 1)` open transitions with slight stagger and `@media (prefers-reduced-motion: reduce)` override.
- DOM & state management updates in `createFloatingWidget()` inside `extension/src/content/floating-widget.js`:
  - Add `speedDialOpen` boolean state (`false` by default).
  - Add `.fab-launcher-btn` below `.fab-bar` inside `.widget-shell`.
  - Keep `.fab-bar` hidden by default (`fabBar.hidden = true`) and toggle on launcher click only (no hover expansion).
  - Keep Speed Dial open when any of the 3 action buttons (`.fab-referral-btn`, `.fab-cover-btn`, `.fab-btn`) is clicked.
  - Reset `speedDialOpen = false` in `setPatientId()` (when switching to a different patient) and `hide()`.
  - Support `Escape` key collapse on `shadowRoot`/`shell` with `event.stopPropagation?.()` so it never closes host HIS AntD modals, returning focus to `.fab-launcher-btn`.
  - Expose read-only `isSpeedDialOpen()` (and optionally `setSpeedDialOpen(open)` if needed for testing/controls) on the widget return object without breaking existing returned methods.

## Requirements

### Functional
1. Widget root (`#his-surgery-helper-root`) is positioned at bottom-left (`bottom: 24px; left: 24px;`).
2. Default state on mount, patient change (`setPatientId` with new ID), and `hide()` is **collapsed** (`speedDialOpen === false`, `fabBar.hidden === true`).
3. Clicking `.fab-launcher-btn` toggles `speedDialOpen` (`false <-> true`), updating `fabBar.hidden`, `aria-expanded` (`"false"` / `"true"`), `title` (`"Mở công cụ HIS"` / `"Thu gọn công cụ HIS"`), and launcher icon/text state (compact icon when collapsed, clear close `✕` indicator when expanded).
4. Hovering over `.fab-launcher-btn` does **not** open `.fab-bar` (click-only intent).
5. When expanded, `.fab-bar` displays the 3 existing pill buttons vertically stacked above the launcher, aligned left (`flex-start`), preserving their exact labels, colors, and class names:
   - `"Tạo & Ký Chuyển tuyến"` (`.fab-referral-btn`)
   - `"Gán ký Tờ bìa"` (`.fab-cover-btn`)
   - `"PT mới nhất"` (`.fab-btn`)
6. Clicking any of the 3 action buttons triggers its respective workflow and `.card` opening without collapsing the Speed Dial (`speedDialOpen` remains `true`).
7. Clicking `.fab-launcher-btn` while open collapses `.fab-bar` (`speedDialOpen = false`, `fabBar.hidden = true`), while leaving `.card` state intact unless `.card` close `×` is clicked (or keep `.card` independent so users can still read copied data after collapsing the 3 pills).
8. Pressing `Escape` inside the Shadow DOM widget collapses the Speed Dial (if open) and calls `event.stopPropagation?.()` so the host HIS page/modals do not receive the `Escape` event; focus returns to `.fab-launcher-btn` if `focus` is supported.

### Non-Functional
1. **Strict Backward Compatibility with Existing Selectors & Test Stubs:**
   - Do **not** alter the `className` strings `"fab-btn"`, `"fab-cover-btn"`, or `"fab-referral-btn"` (existing tests use `el.className === "fab-btn"` and `querySelectorByClass`).
   - Do **not** rely on browser-only APIs missing in Node test stubs (`classList`, `removeAttribute`, `animate`, `matchMedia`) without optional chaining or property/attribute primitives (`hidden`, `setAttribute?.()`, `focus?.()`).
2. **Accessibility (WAI-ARIA):**
   - `.fab-launcher-btn`: `type="button"`, `aria-haspopup="menu"`, `aria-expanded="false|true"`, `aria-controls="his-fab-speed-dial-menu"`, `aria-label`.
   - `.fab-bar`: `id="his-fab-speed-dial-menu"`, `role="menu"`, `aria-label="Công cụ nhanh HIS"`.
   - Each of the 3 action buttons: `role="menuitem"`, `tabindex="-1"` when collapsed and `"0"` when expanded.
3. **XSS & Isolation:** Keep `:host { all: initial !important; }` and `.textContent` rendering only (never `innerHTML`).

## HOW to Implement

1. **Update `:host` and `.widget-shell` in `WIDGET_STYLES` (`extension/src/content/floating-widget.js`):**
   - Replace `right: 24px !important;` on `:host` with `left: 24px !important;` and keep `bottom: calc(20px + env(safe-area-inset-bottom, 0px)) !important;` (or `bottom: 24px !important;` with safe-area fallback `bottom: 24px !important; bottom: calc(24px + env(safe-area-inset-bottom, 0px)) !important;`).
   - Change `.widget-shell` `align-items: flex-end;` to `align-items: flex-start;`.

2. **Add Speed Dial & Launcher CSS in `WIDGET_STYLES`:**
   - Style `.fab-bar` as a vertical column above the launcher:
     ```css
     .fab-bar {
       display: flex;
       flex-direction: column;
       align-items: flex-start;
       gap: 8px;
     }

     .fab-bar[hidden] {
       display: none;
     }
     ```
   - Add smooth entrance keyframe/transition on `.fab-bar[data-open="true"] > button` (e.g., `opacity` + `translateY(6px)` -> `translateY(0)` over `200ms cubic-bezier(0.4, 0, 0.2, 1)` with `nth-child` stagger from bottom-to-top: child 3 `0ms`, child 2 `30ms`, child 1 `60ms`) and wrap transitions/animations in:
     ```css
     @media (prefers-reduced-motion: reduce) {
       .fab-launcher-btn,
       .fab-bar[data-open="true"] > button {
         animation: none !important;
         transition: none !important;
       }
     }
     ```
   - Style `.fab-launcher-btn` as a `48px x 48px` circular button (`border-radius: 9999px; background: #0284c7; color: #ffffff; box-shadow: 0 6px 18px rgba(2, 132, 199, 0.35); display: inline-flex; align-items: center; justify-content: center;`) with distinct open state styling via `.fab-launcher-btn[aria-expanded="true"]` (e.g., `#334155` slate background when open so the `✕` close affordance is immediately distinct from the blue `"PT mới nhất"` pill).
   - Ensure `:focus-visible` outline (`outline: 3px solid #93c5fd; outline-offset: 2px;`) on `.fab-launcher-btn` and `.fab-bar` buttons.

3. **Construct `.fab-launcher-btn` and Wire State Sync in `createFloatingWidget()`:**
   - Keep `fabBar` (`id="his-fab-speed-dial-menu"`, `role="menu"`) containing `fabReferralBtn`, `fabCoverBtn`, `fabBtn` in vertical order so `"PT mới nhất"` sits closest to the bottom launcher and `"Tạo & Ký Chuyển tuyến"` sits at the top of the stack (matching visual hierarchy near `.card`).
   - Create `fabLauncherBtn = createEl(doc, "button", "fab-launcher-btn")` (`type = "button"`, initial icon span/text `"☰"` or `"⚡"`/`"＋"` via `textContent` — or pure SVG/Unicode glyph using `textContent` like `"✦"` / `"☰"` when collapsed and `"✕"` when open so it works cleanly in Node test stubs without SVG DOM complexity!).
   - Append `card`, `fabBar`, then `fabLauncherBtn` to `shell` (`.widget-shell`).
   - Maintain `let speedDialOpen = false;` and implement `syncSpeedDialUI()`:
     - Sets `fabBar.hidden = !speedDialOpen`.
     - Sets `fabBar.setAttribute?.("data-open", speedDialOpen ? "true" : "false")`.
     - Sets `fabLauncherBtn.setAttribute?.("aria-expanded", speedDialOpen ? "true" : "false")`.
     - Updates `fabLauncherBtn.textContent = speedDialOpen ? "✕" : "☰"` (or `"+"` / `"✕"`, with clean `aria-label` and `title`: `"Thu gọn công cụ HIS"` vs `"Mở công cụ HIS"`).
     - Updates `tabindex` on the 3 child buttons (`speedDialOpen ? "0" : "-1"`).
   - Attach `click` listener on `fabLauncherBtn` to toggle `speedDialOpen` and call `syncSpeedDialUI()`.
   - Attach `keydown` listener on `shell` (or `shadowRoot`): when `event?.key === "Escape"` and `speedDialOpen` is `true`, call `event.preventDefault?.()`, `event.stopPropagation?.()`, set `speedDialOpen = false`, call `syncSpeedDialUI()`, and call `fabLauncherBtn.focus?.()`.
   - In `setPatientId()` (when `normalized !== currentPatientId`) and `hide()`, set `speedDialOpen = false` and call `syncSpeedDialUI()`.
   - Call `syncSpeedDialUI()` during widget initialization before returning.
   - Return `isSpeedDialOpen: () => speedDialOpen` on the widget API object alongside existing methods.

## Files to Create / Modify

- **Modify:** `extension/src/content/floating-widget.js` — update `WIDGET_STYLES`, add `.fab-launcher-btn`, vertical `.fab-bar` state sync, `Escape` handling, and patient-switch reset.
- **Create:** `extension/test/speed-dial-phase-01-widget.test.mjs` — comprehensive Phase 01 unit & widget DOM test file.

## Dependencies

- `extension/src/shared/constants.js` (read-only)
- `extension/src/shared/cover-sheet-domain.js` (read-only)
- `extension/src/shared/discharge-domain.js` (read-only)

## Constraints

- Zero external dependencies; strict ES Modules.
- Do not change `.fab-btn`, `.fab-cover-btn`, or `.fab-referral-btn` `className` values.
- Do not add hover (`mouseenter`/`mouseover`) listeners that auto-open `.fab-bar`.
- Do not modify `extension/src/content/content-main.js` or any background/domain files in Phase 01.
- Must run cleanly in both Chrome MV3 Shadow DOM and existing Node stub DOM harnesses (`phase-03-content-ui.test.mjs`, `cover-sheet-phase-03-ui-and-popup.test.mjs`, `referral-phase-03-ui-and-popup.test.mjs`).

## Acceptance Criteria

1. `:host` in `WIDGET_STYLES` is anchored at bottom-left (`left: 24px`, no `right: 24px`) and `.widget-shell` uses `align-items: flex-start`.
2. `.fab-bar` uses `flex-direction: column; align-items: flex-start;` and is hidden (`hidden = true`) by default on mount, on patient switch, and on `hide()`.
3. Clicking `.fab-launcher-btn` opens `.fab-bar` (`aria-expanded="true"`, `fabBar.hidden === false`) and clicking again collapses it (`aria-expanded="false"`, `fabBar.hidden === true`).
4. Clicking `.fab-btn`, `.fab-cover-btn`, or `.fab-referral-btn` invokes their callbacks and opens `.card` while keeping `isSpeedDialOpen() === true`.
5. Pressing `Escape` on `.widget-shell` when open collapses the Speed Dial, returns focus to `.fab-launcher-btn`, and calls `stopPropagation()`.
6. `@media (prefers-reduced-motion: reduce)` disables Speed Dial animations/transitions.
7. All existing tests in `extension/test/` plus the new Phase 01 test file pass.

## Comprehensive File-Based Test

- **Test File:** `extension/test/speed-dial-phase-01-widget.test.mjs`
- **Assertions to cover in this single test file:**
  1. **Styles & Positioning Contract:** Inspect `WIDGET_STYLES` inside rendered `<style>` to assert `:host` uses `left:` (and not `right: 24px`), `.widget-shell` uses `align-items: flex-start`, `.fab-bar` uses `flex-direction: column`, `.fab-launcher-btn` is circular (`48px x 48px`, `border-radius: 9999px`), and `@media (prefers-reduced-motion: reduce)` is present.
  2. **Collapsed-by-Default & Click-Only Toggle:** Assert `widget.isSpeedDialOpen() === false`, `fabBar.hidden === true`, `aria-expanded === "false"` after `setPatientId("582732")`; assert `mouseenter` on `.fab-launcher-btn` keeps it collapsed; assert clicking `.fab-launcher-btn` expands `.fab-bar` (`hidden === false`, `aria-expanded === "true"`, `"✕"` close glyph) and clicking again collapses it.
  3. **Sticky-Open Multi-Action & Exact Class Preservation:** With Speed Dial open, click `.fab-btn`, `.fab-cover-btn`, and `.fab-referral-btn` sequentially and verify callbacks fire, `.card` opens (`card.hidden === false`), `isSpeedDialOpen()` remains `true`, and `className` values remain strictly `"fab-btn"`, `"fab-cover-btn"`, and `"fab-referral-btn"`.
  4. **Patient Switch & Hide Reset + Escape Isolation:** Verify `setPatientId("582733")` and `hide()` reset `isSpeedDialOpen()` to `false` and `fabBar.hidden` to `true`; verify dispatching `keydown` (`Escape`) on `.widget-shell` collapses Speed Dial, calls `stopPropagation()`, restores focus to `.fab-launcher-btn`, and ignores non-`Escape` keys.
