# Plan: v5.17 — Dual-Tab Mục A [HC], 63-Province Address Lookup Prompt & Light-Mode Clinical UI/UX Overhaul

**Created:** 2026-12-26  
**Base Version:** `v5.16.1` (`461/461` tests passing across 102 suites; `extension/dist/`: SW `266.35 KB`, Popup `105.42 KB`, content-main `12.93 KB`; `popup.js` static closure currently `265,574 bytes` / `259.35 KB` across 6 modules)  
**Status:** ✅ Completed  
**Target Directory:** `extension/` (Chrome Extension MV3, pure ESM source + `esbuild` production bundle at `extension/dist/`)  
**Source Inputs:** [docs/BRIEF-v517-muc-a-both-tabs-address-prompt-and-ui-ux-overhaul.md](../../docs/BRIEF-v517-muc-a-both-tabs-address-prompt-and-ui-ux-overhaul.md)

---

## 1. Executive Summary & Confirmed Decisions (D1–D4)

`v5.17` delivers three user-facing upgrades across the MV3 extension popup and conflict modal while maintaining full compatibility with all existing HIS flows, Node.js DOM stubs, and MV3 security boundaries:

1. **Dual-Tab Mục A [HC] (P123):** Expose the exact same interactive Mục A [HC] card on both Tab 1 (`Ra viện + Chuyển tuyến`) and Tab 2 (`Làm Hội chẩn`) via **Single-Instance Atomic DOM Reparenting** (`moveBefore()` with `appendChild()` fallback), reusing `payload.mucA` already fetched by Tab 1's `GET_COVER_SHEET_STATUS` call.
2. **2025 Pre-Merger 63-Province Address Lookup Prompt:** Upgrade `#copy-address-btn` to copy a verbatim lookup prompt with normalized `{địa chỉ bệnh nhân}` injected while keeping `#patient-address-value` selectable (`user-select: text`) for manual raw-address copying.
3. **Light-Mode-Only Clinical UI/UX Overhaul:** Establish a crisp, zero-dependency Light-Mode design token system, Sticky Chrome + independent scrolling viewport (`396px × 580px`), 3-tier semantic button hierarchy with high-legibility disabled buttons, non-color-only badge indicators, CSS Pre-op stepper pills, unsaved Settings indicator, `aria-busy` / `aria-live` accessibility, `prefers-reduced-motion: reduce`, and a synchronized Shadow DOM conflict modal.

### Confirmed Decisions (D1–D4)

- **D1 — Tab 1 Mục A [HC] Placement:** Mount `#muc-a-section` directly below `#cover-sheet-section` (`Bìa BA & Mục B [HC]`) inside `#panel-discharge` via `#muc-a-slot-discharge`, while preserving its Tab 2 slot `#muc-a-slot-consultation` between `#consultation-autofill-section` and `#consultation-extract-section`. Use a single `#muc-a-section` DOM instance moved atomically (`slot.moveBefore(mucASectionEl, null)` with `slot.appendChild(mucASectionEl)` fallback) so all 15 element IDs and `<label for>` bindings stay unique and live draft/focus/progress state stays 100% synchronized across tabs with zero extra Tab 1 HTTP calls.
- **D2 — Patient Address Copy Control:** Keep a single `#copy-address-btn` labeled `"Copy prompt"` that copies the exact verbatim prompt with normalized `{địa chỉ bệnh nhân}`:
  ```text
  Tra cứu online địa chỉ dưới đây trước sáp nhập năm 2025 thuộc tỉnh/thành phố nào trong hệ thống 63 tỉnh thành cũ. Chỉ trả lời tên tỉnh/thành phố cũ, đối chiếu nguồn chính thức, không suy đoán. Địa chỉ: ${normalizedAddress}
  ```
  Retain `user-select: text` on `#patient-address-value` so clinicians can still highlight and copy the raw address directly.
- **D3 — Light-Mode-Only Clinical Design System:** Do **not** implement Dark Mode (`@media (prefers-color-scheme: dark)` MUST NOT appear in `popup.css` or `discharge-conflict-modal.js`). Optimize exclusively for a calm, high-contrast Light-Mode palette matching the bright Viet Duc HIS portal (canvas `#f1f5f9`, elevated `#ffffff` cards, WCAG 2.2 AA `>= 4.5:1` text contrast, legible disabled buttons, and `@media (prefers-reduced-motion: reduce)`).
- **D4 — `popup.js` Static Closure Raw Budget:** Raise the raw source static closure budget from `260 KB` (`260 * 1024`) to **`500 KB` (`500 * 1024`)** across static audit suites while strictly enforcing **`<= 6` static ES modules** in `popup.js` and keeping `ui-helpers.js` imports restricted to `constants.js` and `url-parser.js`.

---

## 2. Phased Delivery Roadmap

| Phase | Name | Covers | Status | Phase File | Single Verification Test |
|---|---|---|---|---|---|
| 01 | Shared Address Prompt & Mục A View-Model Helpers | Constants, pure prompt builder, mount resolver, `compactCard` flag | ✅ Completed | [phase-01-shared-address-prompt-and-muc-a-viewmodel.md](./phase-01-shared-address-prompt-and-muc-a-viewmodel.md) | `extension/test/v517-phase-01-address-prompt-and-muc-a-helpers.test.mjs` |
| 02 | Dual-Tab Mục A Reparenting & Address Prompt Popup Wiring | D1 atomic reparenting, smart draft hydration, D2 copy prompt, `aria-busy`, Settings dirty state | ✅ Completed | [phase-02-dual-tab-muc-a-reparenting-and-address-prompt-wiring.md](./phase-02-dual-tab-muc-a-reparenting-and-address-prompt-wiring.md) | `extension/test/v517-phase-02-dual-tab-muc-a-and-address-prompt-popup.test.mjs` |
| 03 | Light-Mode Clinical UI/UX Overhaul & Conflict Modal Sync | D3 tokens, Sticky Chrome scroll, button hierarchy, badges, Pre-op stepper, Conflict Modal `×` | ✅ Completed | [phase-03-light-mode-clinical-ui-ux-overhaul-and-conflict-modal.md](./phase-03-light-mode-clinical-ui-ux-overhaul-and-conflict-modal.md) | `extension/test/v517-phase-03-light-mode-ui-ux-and-conflict-modal.test.mjs` |
| 04 | Legacy Reconciliation, `esbuild` Bundle & Dual-Origin QA | D4 `500 KB` budget update, legacy tests, `dist/`, checklist, E2E/static audit | ✅ Completed | [phase-04-legacy-reconciliation-bundle-and-qa.md](./phase-04-legacy-reconciliation-bundle-and-qa.md) | `extension/test/v517-phase-04-e2e-dist-and-static-audit.test.mjs` |

---

## 3. Cross-Cutting Architecture & Best-Practice Guardrails

- **Atomic DOM Reparenting (`moveBefore()` + `try/catch` + `appendChild()` Fallback):** Moving `#muc-a-section` via `slot.moveBefore(mucASectionEl, null)` (Chrome 133+) preserves focus, cursor selection, and input state without disconnect/reconnect cycles; wrapping it in `try/catch` (for `HierarchyRequestError`) and falling back to `slot.appendChild(mucASectionEl)` guarantees full compatibility on older Chrome builds and Node DOM test stubs. Hoist `function mountMucASectionForTab(tabName)` above `setupAriaTabs(...)` because `onSelect(initialTab)` runs synchronously during init.
- **Sticky Chrome + Independent Scroll Viewport (Flexbox `min-height: 0` + WCAG 2.2 SC 2.4.11):** Locking `.popup-chrome` (`flex-shrink: 0`) above `.popup-panels` (`flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; scroll-padding-top: 8px; scroll-padding-bottom: 12px;`) inside a `height: 580px; overflow: hidden;` root — and replacing `.settings-section`'s legacy `max-height: 512px;` with `flex: 1; min-height: 0; overflow: hidden;` plus matching `scroll-padding` on `.settings-body` — keeps Header, `origin-chip`, `auth-error-banner`, compact `patient-address-section`, and `tab-list` permanently visible and keeps focused controls unobstructed.
- **WCAG 2.2 AA Contrast & Non-Color-Only Status Indicators:** Keep text/background contrast `>= 4.5:1` on active controls and badges; add two-declaration CSS `::before` markers using CSS alt-text suppression (`content: "✓ "; content: "✓ " / "";`, `"• "`, `"! "`) on badges and `.address-copy-btn.is-copied::before` so visual cues help color-blind users while keeping `.textContent` identical for screen readers and existing tests.
- **CSS-Only Pre-op Stepper Indicators:** Use `data-step="1|2|3"` attributes with two-declaration CSS `::before` pills (`content: attr(data-step); content: attr(data-step) / "";`) on `#preop-care-btn`, `#preop-enema-btn`, and `#preop-medicine-btn` so step order reads clearly without mutating button `.textContent`.
- **WAI-ARIA Dialog Focus Trap (`discharge-conflict-modal.js`):** Trap `Tab` / `Shift+Tab` across `[closeBtn, overwriteBtn, cancelBtn, fillEmptyBtn]` via `shadowRoot.activeElement` (with safe Node stub fallback) so keyboard focus stays inside the conflict dialog.
- **Legacy CSS Regex Preservation Contract:** Preserve standalone `[hidden]` blocks (`.auth-error-banner[hidden]`, `.badge[hidden]`, `.btn[hidden]`), `.preop-cement-group`'s dashed border (layering `border-left: 3px solid var(--his-referral)` after `border:`), and selectors checked by `v51`, `v53`, `v54`, `v55`, `v59`, `v512`, and `v513`.
- **Light-Mode-Only Enforcement (D3):** Zero `@media (prefers-color-scheme: dark)` blocks anywhere in `popup.css` or `discharge-conflict-modal.js`.
- **Security, Purity & Compatibility Invariants:**
  - `extension/src/shared/*`: zero `window`, `document`, `chrome.*`, or `.toISOString()`.
  - `ui-helpers.js`: imports strictly limited to `./constants.js` and `./url-parser.js`.
  - `popup.js`: `<= 6` static ES modules, `< 500 KB` (`500 * 1024` bytes) raw source closure, zero `classList`, zero `innerHTML`.
  - `discharge-conflict-modal.js`: zero `innerHTML` (strict `.textContent` rendering for all dynamic field labels/values).
  - `extension/manifest.json`: exact 4 permissions (`["activeTab", "storage", "webRequest", "clipboardWrite"]`) and 4 host origins unchanged.
- **Do Not Implement During Planning:** All implementation and test execution wait until plan review is approved.
