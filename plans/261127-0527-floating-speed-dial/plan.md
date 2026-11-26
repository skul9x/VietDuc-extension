# Implementation Plan: Bottom-Left Vertical Speed Dial Floating Widget (v4.1)

**Created:** 2026-11-27  
**Source Brief:** [docs/BRIEF-floating-speed-dial.md](../../docs/BRIEF-floating-speed-dial.md)  
**Target Environment:** Chrome Extension Manifest V3 (`http://10.212.1.100:2320/*` SPA)  
**Primary Module:** `extension/src/content/floating-widget.js`

## Architectural Principles

1. **Bottom-Left Vertical Speed Dial with Strict Collapsed-by-Default Entry:** Anchor `:host` at `bottom: 24px; left: 24px;` (using `env(safe-area-inset-bottom)` fallback) with `.widget-shell` aligned `flex-start`. Render a compact circular launcher button (`.fab-launcher-btn`, `48px x 48px`) at the bottom-left corner, always starting collapsed (`speedDialOpen = false`) on initial mount, patient switch (`setPatientId`), and `hide()`.
2. **Explicit Click Toggle & Sticky-Open Multi-Action Workflow:** Expand `.fab-bar` vertically upward only on launcher click (never on hover). Keep the 3 action buttons open after clicking any action (`Tạo & Ký Chuyển tuyến`, `Gán ký Tờ bìa`, `PT mới nhất`) so clinicians can chain actions without reopening, collapsing only when clicking the launcher again or pressing `Escape` inside the Shadow DOM widget.
3. **Full Backward Compatibility with Existing DOM Selectors & Minimal Node Test Stubs:** Keep exact `className` values `"fab-btn"`, `"fab-cover-btn"`, and `"fab-referral-btn"` on the 3 action buttons (no appended state classes on those buttons), manage Speed Dial visibility via `.fab-bar.hidden` (`fabBar.hidden = !speedDialOpen`) and `data-open` attributes on `.fab-bar`/`.widget-shell`, and guard DOM calls (`setAttribute?.()`, `focus?.()`, `stopPropagation?.()`) so all v1–v4 Node stub tests continue passing untouched.
4. **Shadow DOM Escape Isolation, Accessibility & Viewport Safety:** Stop `Escape` event propagation inside the Shadow DOM keydown handler so closing the Speed Dial or `.card` never bubbles to close live HIS AntD modals. Provide `aria-expanded`, `aria-controls`, `aria-label`, `role="menu"` / `role="menuitem"`, staggered `180ms–220ms` transitions with `@media (prefers-reduced-motion: reduce)`, and viewport-bounded `.card` `max-height` with `overflow-y: auto` for smaller hospital monitors.

## Phases

| Phase | File | Focus | Comprehensive Test File |
| :--- | :--- | :--- | :--- |
| 01 | [phase-01-bottom-left-vertical-speed-dial-widget.md](./phase-01-bottom-left-vertical-speed-dial-widget.md) | Bottom-left `:host` anchor, `.fab-launcher-btn` collapsed-by-default toggle, vertical `.fab-bar` stack, sticky-open action clicks, `setPatientId`/`hide` reset, WAI-ARIA, `Escape` isolation, and reduced-motion CSS | `extension/test/speed-dial-phase-01-widget.test.mjs` |
| 02 | [phase-02-integration-viewport-hardening-and-e2e-verification.md](./phase-02-integration-viewport-hardening-and-e2e-verification.md) | Viewport overflow/scroll hardening for `.card` + Speed Dial, `initContentApp` SPA & host AntD modal `Escape` isolation E2E verification, full-suite regression check, and live-HIS manual checklist | `extension/test/speed-dial-phase-02-e2e-verification.test.mjs` |
