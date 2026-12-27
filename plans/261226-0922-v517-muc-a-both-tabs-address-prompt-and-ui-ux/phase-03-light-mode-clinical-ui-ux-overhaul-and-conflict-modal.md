# Phase 03: Light-Mode Clinical UI/UX Overhaul & Conflict Modal Sync

**Status:** ✅ Completed  
**Covers:** D3 Light-Mode-only clinical design system, Sticky Chrome + independent scroll viewport, 3-tier button hierarchy, high-legibility disabled controls, non-color-only badges, Pre-op CSS stepper, and Shadow DOM Conflict Modal UX sync

---

## 1. Objective

Transform the visual clarity, ergonomic density, accessibility, and cross-component consistency of the entire extension UI — strictly in Light Mode (D3) matching the bright Viet Duc HIS portal — via CSS-first design tokens, Sticky Chrome independent scrolling (`396px × 580px`), legible disabled buttons, semantic badges, Pre-op step pills, and an upgraded Shadow DOM conflict dialog.

---

## 2. Scope

**In Scope:**
- `extension/src/popup/popup.html`:
  - Group Header, `#auth-error-banner`, compact `#patient-address-section`, and `.tab-list` inside `<div class="popup-chrome">`.
  - Group `#panel-discharge` and `#panel-consultation` inside `<div class="popup-panels">` within `#main-view` (still closing `#main-view` directly before `<section id="settings-section"`).
  - Add decorative `<span class="address-pin-icon" aria-hidden="true">📍</span>` inside `#patient-address-section`.
  - Add `data-step="1"` on `#preop-care-btn`, `data-step="2"` on `#preop-enema-btn`, and `data-step="3"` on `#preop-medicine-btn` (pure CSS `::before` step pills; button `.textContent` untouched).
- `extension/src/popup/popup.css`:
  - Full Light-Mode-only design token refresh (`#f1f5f9` canvas, `#ffffff` elevated cards, subtle borders & shadows, `10px` card radius, `120ms` micro-transitions).
  - Sticky Chrome + Flexbox `min-height: 0` independent scrolling for both `#main-view` (`.popup-panels`) and `#settings-section` (`.settings-body`), `scroll-padding-block` (WCAG 2.2 SC 2.4.11 focus-not-obscured), and thin native scrollbars.
  - 3-tier button hierarchy, smooth segmented pill styling for `.template-toggle`, high-legibility `:disabled` styling (`#e2e8f0` bg / `#64748b` text / `#cbd5e1` border instead of washed-out `opacity: 0.5`), `.is-copied` emerald feedback (with alt-suppressed `::before` `"✓ "` prefix), `.is-dirty` Settings Save highlight.
  - Non-color-only badge markers via two-declaration CSS `::before` fallback with alt-text suppression (`content: "✓ "; content: "✓ " / "";`, `"• "`, `"! "`).
  - Compact signed Mục A styling (`.muc-a-section.is-signed-compact`), compact 2-line clamped address bar with `user-select: text`, Pre-op `data-step` pills and left-accented Cement callout (preserving dashed border regex), polished P205 L2 queue rows, `.sr-only`, crisp `2px` `:focus-visible` outlines, standalone explicit `[hidden] { display: none; }` specificity rules, and `@media (prefers-reduced-motion: reduce)`.
- `extension/src/content/discharge-conflict-modal.js`:
  - Synchronize Light-Mode-only CSS tokens on `:host`.
  - Add top-right header close button `.conflict-close-btn` (`×`, `aria-label="Đóng"`, `title="Đóng"`, resolves `CONFLICT_CHOICES.CANCEL`).
  - Separate destructive `Ghi đè tất cả` button to the left (`margin-right: auto`) away from safe actions (`Hủy` + `Chỉ điền vào ô đang trống`).
  - Add WAI-ARIA dialog `Tab` / `Shift+Tab` focus trap across `[closeBtn, overwriteBtn, cancelBtn, fillEmptyBtn]` inside `handleKeyDown`.
  - Add `:focus-visible` outlines and reduced-motion-safe entrance animation.
- `extension/test/v517-phase-03-light-mode-ui-ux-and-conflict-modal.test.mjs`: Single comprehensive verification suite for Phase 03.

**Out of Scope:**
- Dark Mode (`@media (prefers-color-scheme: dark)` is strictly forbidden per D3).
- Any JS logic changes to `popup.js` or `src/shared/*` (completed in Phases 01–02).
- Legacy test suite reconciliation and `extension/dist/` rebuild (Phase 04).

---

## 3. Requirements

### Functional
1. **Light-Mode-Only Enforcement (D3):**
   - Zero occurrences of `prefers-color-scheme: dark` in `popup.css` and `discharge-conflict-modal.js`.
2. **Sticky Chrome + Independent Scroll Layout:**
   - Popup viewport: `width: 396px; height: 580px; overflow: hidden;` on `html, body` (zero horizontal scrolling).
   - `.popup-root` uses `display: flex; flex-direction: column; height: 100%; overflow: hidden;`.
   - `.view-panel` uses `display: flex; flex-direction: column; flex: 1; min-height: 0; overflow: hidden;`.
   - `.popup-chrome` stays pinned (`flex-shrink: 0; z-index: 2;`) with white surface, bottom border, and subtle shadow.
   - `.popup-panels` scrolls independently (`flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable; scroll-padding-top: 8px; scroll-padding-bottom: 12px;`) so keyboard-focused controls are never obscured by sticky chrome (WCAG 2.2 SC 2.4.11).
   - `#settings-section` replaces legacy `max-height: 512px;` with `flex: 1; min-height: 0; overflow: hidden;` so sticky `.settings-header` and sticky `.settings-footer` (subtle top border/shadow) frame scrollable `.settings-body` (`flex: 1; min-height: 0; overflow-y: auto; scroll-padding-top: 8px; scroll-padding-bottom: 12px;`) naturally inside the `580px` viewport.
3. **3-Tier Button Hierarchy & Legible Disabled States:**
   - Primary autofill / care CTAs use Clinical Blue (`#0284c7`, hover `#0369a1`); primary digital signing CTAs (`.btn-cover`, `.btn-director`, `.btn-inline-sign`, `.muc-a-run-btn`) consistently use Signing Indigo (`#4f46e5`, hover `#4338ca`); 4-form bundle / cement fast-track accents use Deep Teal (`#0f766e`).
   - Secondary/utility buttons (`.btn-secondary`, `.address-copy-btn`, `.preop-enema-btn`, `.preop-medicine-btn`, `.preop-meal-btn`) use crisp neutral outline or soft-tinted styling so each card has at most 1 solid high-emphasis CTA.
   - Disabled solid buttons (`.btn:disabled`, `.btn-inline-sign:disabled`, `.muc-a-run-btn:disabled`) render with `#e2e8f0` background, `#64748b` text, `1px solid #cbd5e1` border, and `opacity: 1` (eliminating washed-out lavender text on disabled `Làm mục A`).
   - `.address-copy-btn.is-copied` displays emerald confirmation styling (`var(--his-badge-ok-bg)` / `var(--his-badge-ok-text)`) and renders the visual `"✓ "` prefix via alt-suppressed two-declaration CSS `.address-copy-btn.is-copied::before { content: "✓ "; content: "✓ " / ""; }` (visually `"✓ Đã copy!"` per Brief §2.2 while keeping `.textContent === "Đã copy!"`).
   - `.template-toggle` (`Chế độ` & `Mẫu diễn biến`) renders as a smooth segmented pill track (soft muted track with subtle inner padding, elevated active pill, and `120ms` transition).
   - `.btn-primary.is-dirty` visually signals unsaved Settings changes (subtle border/ring highlight).
4. **WCAG 2.2 AA Semantics, Compact Cards & Pre-op Stepper:**
   - Status badges add two-declaration alt-text-suppressed CSS markers for maximum Chromium compatibility: `.badge-ok::before { content: "✓ "; content: "✓ " / ""; }`, `.badge-warn::before { content: "• "; content: "• " / ""; }`, `.badge-error::before { content: "! "; content: "! " / ""; }`.
   - `.muc-a-section.is-signed-compact` uses tighter padding (`6px 10px`) & gap (`4px`) with a compact CSS grid/flex layout placing the header + `#muc-a-info` (preserving visible signer name) alongside a compact auto-width `#muc-a-open-btn` without mutating `#muc-a-open-btn`'s `"Mở Mục A [HC]"` `.textContent`.
   - `.patient-address-value` clamps visually to 2 lines (`-webkit-line-clamp: 2` with `overflow-wrap: anywhere`) while preserving `user-select: text`, `-webkit-user-select: text`, and readable full text on selection/copy.
   - `.preop-btn[data-step]::before` renders circular step pills (`1`, `2`, `3`) using two-declaration fallback `content: attr(data-step); content: attr(data-step) / "";` so button `.textContent` remains unchanged.
   - `.preop-cement-group` keeps `background: var(--his-referral-soft)` and `border: 1px dashed var(--his-referral)` and layers `border-left: 3px solid var(--his-referral);` **after** `border:` so the left-accent callout renders while preserving `v59-phase-03`'s regex.
   - `.sr-only` utility class hides `#copy-address-live` visually while keeping it announced by screen readers.
5. **Upgraded Shadow DOM Conflict Modal (`discharge-conflict-modal.js`):**
   - `:host` defines matching Light-Mode CSS tokens (`--his-primary`, `--his-danger`, `--his-border`, `--his-surface`, `--his-card-bg`, `--his-text`).
   - `.conflict-header` uses flexbox to display title on the left and a top-right `.conflict-close-btn` (`×`, `type="button"`, `aria-label="Đóng"`, `title="Đóng"`) wired to `close(CONFLICT_CHOICES.CANCEL)`.
   - `.conflict-actions` separates destructive `.conflict-btn-overwrite` to the left (`margin-right: auto`) away from safe `.conflict-btn-cancel` and `.conflict-btn-empty` on the right.
   - **WAI-ARIA Dialog Focus Trap (`Tab` / `Shift+Tab`):** In `handleKeyDown`, trap `Tab` and `Shift+Tab` across `[closeBtn, overwriteBtn, cancelBtn, fillEmptyBtn]` using `shadowRoot.activeElement` (with safe fallback when a Node test stub lacks `shadowRoot.activeElement`), calling `event.preventDefault?.()` and focusing the wrapped button so keyboard focus cannot escape behind the modal onto the HIS page.
   - Add `:focus-visible` `2px` outlines on `.conflict-btn` and `.conflict-close-btn`.
   - Wrap modal entrance animation in `@media (prefers-reduced-motion: no-preference)`.
   - Preserve 100% `.textContent` rendering (zero `innerHTML`), `Escape` & backdrop cancel, focus restoration, and re-entrant dialog cancellation via `activeCloseByDoc`.

### Non-Functional
- Maintain all explicit `[hidden] { display: none; }` specificity guards (`.view-panel[hidden]`, `.tab-panel[hidden]`, `.settings-section[hidden]`, `.btn[hidden]`, `.badge[hidden]`, `.auth-error-banner[hidden]`, `.muc-a-form-body[hidden]`, `.muc-a-reason-group[hidden]`, `.consultation-section[hidden]`, `.p205-l2-queue-panel[hidden]`, `.btn-link[hidden]`, `.status-slot[hidden]`, `.preop-status-slot[hidden]`, `.muc-a-slot[hidden]`).
- Keep `@media (prefers-reduced-motion: reduce)` disabling transitions and animations across `popup.css`.
- Preserve every existing element `id`, `role`, `aria-controls`, `aria-labelledby`, and `tabindex` in `popup.html`.

---

## 4. How to Implement

1. **`extension/src/popup/popup.html`:**
   - Keep `<header class="popup-header">` pinned at the top of `.popup-root` (sticky across both `#main-view` and `#settings-section`).
   - Inside `<div id="main-view" class="view-panel">`: place `<div class="popup-chrome">` wrapping `#auth-error-banner`, `#patient-address-section`, and `.tab-list`, followed by `<div class="popup-panels">` wrapping `#panel-discharge` and `#panel-consultation`, closing `</div>` for `.popup-panels` and then `</div>` for `#main-view` directly before `<section id="settings-section"` (preserving existing HTML section-boundary regexes).
   - Add `<span class="address-pin-icon" aria-hidden="true">📍</span>` beside `Địa chỉ bệnh nhân` label inside `#patient-address-section`.
   - Add `data-step="1"` to `#preop-care-btn`, `data-step="2"` to `#preop-enema-btn`, and `data-step="3"` to `#preop-medicine-btn`.
2. **`extension/src/popup/popup.css`:**
   - Define the Light-Mode clinical token block on `:root`.
   - Implement Flexbox `min-height: 0` viewport + `.popup-chrome` + `.popup-panels` (with `scroll-padding-top: 8px; scroll-padding-bottom: 12px;`) + thin scrollbars + `.settings-section { flex: 1; min-height: 0; overflow: hidden; }` (removing legacy `max-height: 512px;`) + sticky `.settings-header` / `.settings-footer` + `.settings-body` scroll padding.
   - Apply card elevation, 3-tier button styling, smooth segmented pill styling on `.template-toggle`, legible `:disabled` overrides, `.address-copy-btn.is-copied` (with alt-suppressed `::before` `"✓ "`), `.btn-primary.is-dirty`, two-declaration `.badge-*::before` alt-suppressed markers, compact grid/flex `.muc-a-section.is-signed-compact` (keeping `#muc-a-info` signer visible), compact `.patient-address-value` (`user-select: text` + `-webkit-user-select: text`), two-declaration `.preop-btn[data-step]::before` pills, left-accented `.preop-cement-group` (layering `border-left: 3px solid var(--his-referral)` after `border: 1px dashed var(--his-referral)`), refined `.p205-l2-row` spacing/hover, `.sr-only`, `:focus-visible`, standalone explicit `[hidden]` rules, and `@media (prefers-reduced-motion: reduce)`.
3. **`extension/src/content/discharge-conflict-modal.js`:**
   - Update `CONFLICT_MODAL_STYLES` with Light-Mode tokens on `:host`, `.conflict-close-btn`, `.conflict-btn-overwrite { margin-right: auto; }`, `:focus-visible` rings, and `@media (prefers-reduced-motion: no-preference)` entrance transition.
   - Create `closeBtn` (`button`, `className: "conflict-close-btn"`, `type: "button"`, `textContent: "×"`, `aria-label: "Đóng"`, `title: "Đóng"`), append it to `header`, and attach `click` listener calling `close(CONFLICT_CHOICES.CANCEL)`.
   - Reorder action appends cleanly (`overwriteBtn`, `cancelBtn`, `fillEmptyBtn`) so destructive `Ghi đè tất cả` sits left and safe `Hủy` + `Chỉ điền vào ô đang trống` sit right.
   - Extend `handleKeyDown` to trap `Tab` / `Shift+Tab` across `[closeBtn, overwriteBtn, cancelBtn, fillEmptyBtn]` via `shadowRoot.activeElement` (with safe fallback if undefined on Node test stubs), calling `event.preventDefault?.()` and wrapping focus cleanly.

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Modify | `extension/src/popup/popup.html` | Add `.popup-chrome` / `.popup-panels` wrappers, address pin icon, and Pre-op `data-step="1|2|3"` attributes |
| Modify | `extension/src/popup/popup.css` | Light-Mode-only clinical design system, Sticky Chrome scroll, button hierarchy, legible `:disabled`, semantic badges, stepper pills, `.sr-only`, reduced motion |
| Modify | `extension/src/content/discharge-conflict-modal.js` | Light-Mode token sync, `×` close button, destructive-button separation, `:focus-visible`, reduced-motion animation |
| Create | `extension/test/v517-phase-03-light-mode-ui-ux-and-conflict-modal.test.mjs` | Single comprehensive verification suite for Phase 03 |

---

## 6. Dependencies

- Phase 02 completed (provides `#muc-a-slot-*`, `#copy-address-live`, `.is-signed-compact`, `.is-copied`, `.is-dirty`, and `"Copy prompt"` button markup).
- Blocks Phase 04 (production `esbuild` bundle and full regression gate).

---

## 7. Constraints

- **Strictly Light Mode (D3):** Zero `prefers-color-scheme: dark` in any CSS/JS file.
- **No Button Label Mutation:** CSS `::before` markers and `data-step` pills MUST NOT alter `.textContent` of badges or Pre-op buttons.
- **Unique IDs & Exact Section Boundaries:** `#main-view` closes immediately before `#settings-section`; zero duplicate `id` attributes in `popup.html`.
- **Zero `innerHTML`:** `discharge-conflict-modal.js` renders all dynamic content via `.textContent`.
- **Keep `popup-chrome` Compact:** Sticky chrome height must remain compact enough on `580px` popups that the first card's primary action stays comfortably visible above the fold.
- **Legacy CSS Regex Preservation Contract (do NOT break existing suites):**
  - `.preop-cement-group`: keep `background: var(--his-referral-soft)` and `border: 1px dashed var(--his-referral)`, then layer `border-left: 3px solid var(--his-referral);` **after** `border:` (`v59-phase-03` line 706).
  - Keep `.btn-cement { ... background: var(--his-referral); }` and `.preop-cement-note`.
  - Keep **standalone single-selector blocks** (do NOT merge into a comma-grouped selector) for `.auth-error-banner[hidden] { display: none; }`, `.badge[hidden] { display: none; }`, and `.btn[hidden] { display: none; }` (`v55-phase-02`, `v53-phase-03/04`), alongside `.preop-status-slot[hidden]`, `.status-slot[hidden]`, `.consultation-section[hidden]`, `.view-panel[hidden]`, `.tab-panel[hidden]`, `.settings-section[hidden]`, `.p205-l2-queue-panel[hidden]`, `.btn-link[hidden]`, `.muc-a-slot[hidden]`, and all 5 `.muc-a-*[hidden]` selectors.
  - Keep `user-select: text` and `-webkit-user-select: text` inside `.patient-address-value` (`referral-phase-03`), `#0f766e` (`--his-referral`), and `--his-badge-error-bg: #fee2e2` (`v51-phase-03`).
  - Keep `overflow-wrap: anywhere` and `line-height: 1.35` on `.cover-sheet-signer` (`v512-phase-03`), `grid-template-columns: repeat(2, minmax(0, 1fr))` on `.referral-subbadges` (`v51-phase-03`), `grid-template-columns: auto 1fr` on `.form-legend-list` & `ui-monospace` on `.form-legend-code` (`v54-phase-02`), and `field-sizing: content` / `min-block-size: 3lh` / `max-block-size: 8lh` / `.muc-a-textarea:focus-visible` / `.muc-a-open-btn.is-compact` (`v513-phase-03`).

---

## 8. Acceptance Criteria

1. `popup.css` and `discharge-conflict-modal.js` contain **0** occurrences of `prefers-color-scheme: dark`, define Light-Mode clinical tokens, and respect `prefers-reduced-motion`.
2. `popup.css` enforces `height: 580px; overflow: hidden;` root, `.popup-chrome` (`flex-shrink: 0`), `.popup-panels` (`flex: 1; min-height: 0; overflow-y: auto;`), legible disabled buttons (`#e2e8f0` / `#64748b` / `opacity: 1`), `.badge-*::before` markers, `.preop-btn[data-step]::before` pills, `.sr-only`, `:focus-visible`, and all explicit `[hidden] { display: none; }` rules.
3. `popup.html` has strictly unique `id` attributes, closes `#main-view` directly before `#settings-section`, places `#muc-a-slot-discharge` directly after `#cover-sheet-section`, wraps `#muc-a-section` inside `#muc-a-slot-consultation`, and sets `data-step="1|2|3"` on the 3 sequential Pre-op buttons.
4. `showDischargeConflictModal()` renders a top-right `×` close button that resolves `"cancel"` and restores focus, traps `Tab` / `Shift+Tab` within `[closeBtn, overwriteBtn, cancelBtn, fillEmptyBtn]`, keeps `Escape` and backdrop click cancel behavior, separates `Ghi đè tất cả` on the left from `Hủy` / `Chỉ điền vào ô đang trống` on the right, escapes malicious labels/values via `.textContent` only (0 `<script>`/`<img>` injection), and cancels any prior active dialog on re-entrant invocation.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v517-phase-03-light-mode-ui-ux-and-conflict-modal.test.mjs`
- **Required Verification Coverage (Node.js `node:test` & `node:assert/strict`):**
  - **Light-Mode-Only & Design Token Audit:** Assert 0 `prefers-color-scheme: dark` in `popup.css` and `discharge-conflict-modal.js`; assert presence of `--his-canvas`, `--his-card-bg`, Sticky Chrome Flexbox rules (`min-height: 0`, `overflow-y: auto`), legible `:disabled` rules, `.badge-*::before`, `.preop-btn[data-step]::before`, `.is-signed-compact`, `.is-copied`, `.is-dirty`, `.sr-only`, `:focus-visible`, explicit `[hidden]` rules, and `@media (prefers-reduced-motion: reduce)`.
  - **HTML Structural & Uniqueness Audit:** Extract all `id="..."` values in `popup.html` and assert zero duplicates; verify `#main-view` closes directly before `#settings-section`, `#muc-a-slot-discharge` immediately follows `#cover-sheet-section`, `#muc-a-slot-consultation` wraps `#muc-a-section` between `#consultation-autofill-section` and `#consultation-extract-section`, and `data-step="1|2|3"` exist on the 3 Pre-op buttons.
  - **Conflict Modal Functional & XSS Tests:** Exercise `showDischargeConflictModal()` with Node DOM harness: click `×` close button (resolves `"cancel"`, restores focus, removes host), press `Escape`, click backdrop, verify `Tab` / `Shift+Tab` focus trap wraps across `[closeBtn, overwriteBtn, cancelBtn, fillEmptyBtn]`, verify button order (`overwrite` left before `cancel` and `fill_empty_only` + `margin-right: auto` rule in CSS), verify XSS payload in `label`/`text` stays inert text, and verify re-entrant call closes the previous dialog with `"cancel"`.
