# Plan: v5.4 — Collapsible 5-Code Form Legend & Badge Tooltips (Popup & Floating Widget)

**Created:** 2026-12-03  
**Source Brief:** [docs/BRIEF-v54-form-code-legend-and-tooltips.md](../../docs/BRIEF-v54-form-code-legend-and-tooltips.md)  
**Status:** ✅ Completed  
**Target Directory:** `extension/` (Chrome Extension Manifest V3, native ES Modules, zero external npm runtime dependencies)

---

## 1. Executive Summary & Requirement Mapping

This plan delivers the `v5.4` UI clarity upgrade across two focused phases:

| # | User Requirement | Target Phases | Concrete Implementation Decision |
|---|---|---|---|
| R1 | Explain `P036`, `P060`, `P1324`, `P025`, `P054` at the bottom of the UI so users understand what each code means | Phase 01, 02 | Derive a 5-item legend list (`P036`, `P060`, `P1324`, `P025`, `P054`) from `ALL_FOUR_FORM_SPECS` in `constants.js` via `getFourFormLegendEntries()` in `referral-domain.js` (single source of truth). Render a compact 2-column grid (monospace code pill on the left, Vietnamese name + mode hint on the right) at the bottom of Tab 1 in both Popup and Floating Widget. |
| R2 | Collapsed by default at the bottom; click to expand and remember open/closed state | Phase 01, 02 | Use native `<details class="form-legend">` + `<summary>` (collapsed by default, `1` compact line) inside `#panel-discharge` / `panelDischarge`. Persist boolean state under `STORAGE_KEYS.FORM_LEGEND_OPEN` in `chrome.storage.local` via `discharge-settings.js` helpers, and sync across Popup/tabs via `chrome.storage.onChanged`. |
| R3 | Show hover tooltips on every form badge (`P036`, `P060`, `P1324`, `P025`, `P054`) in both Popup and Floating Widget | Phase 01, 02 | Extend `computeFourFormsDisplay()` in `referral-domain.js` so each `subBadges[key]` returns `{ text, tone, tooltip }` formatted as `"<Code> — <Label>: <Status>"`. Bind `.title = badge.tooltip` in both `popup.js` and `floating-widget.js`. |

---

## 2. Target Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│ Shared Domain & Storage Layer (extension/src/shared/)                   │
│  • constants.js: STORAGE_KEYS.FORM_LEGEND_OPEN = "formLegendOpen"       │
│  • referral-domain.js (100% pure):                                      │
│      - getFourFormLegendEntries() -> 5 items (P036, P060, P1324,        │
│        P025 [Ra viện], P054 [Chuyển tuyến]) from ALL_FOUR_FORM_SPECS    │
│      - computeFourFormsDisplay() -> subBadges[k] = { text, tone,        │
│        tooltip: "<Code> — <Label>: <Status>" }                          │
│  • discharge-settings.js:                                               │
│      - loadFormLegendOpen() / saveFormLegendOpen(open)                  │
│      - subscribeFormLegendOpen(onChange) via chrome.storage.onChanged   │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │
        ┌───────────────────────┴───────────────────────┐
        ▼                                               ▼
┌───────────────────────────────┐     ┌───────────────────────────────────┐
│ Extension Popup               │     │ Shadow DOM Floating Widget        │
│ (popup.html / css / js)       │     │ (floating-widget.js)              │
│  • #panel-discharge bottom:   │     │  • panelDischarge bottom:         │
│    <details id="form-legend"> │     │    <details class="form-legend">  │
│  • 5 sub-badges bind .title   │     │  • 5 sub-badges bind .title       │
│  • toggle -> saveFormLegend.. │     │  • toggle -> saveFormLegend..     │
└───────────────────────────────┘     └───────────────────────────────────┘
```

---

## 3. Coding Best Practices Applied

1. **Single Source of Truth (`ALL_FOUR_FORM_SPECS`):** Never hardcode duplicate Vietnamese form names in `popup.html`, `popup.js`, or `floating-widget.js`. Generate legend entries from `ALL_FOUR_FORM_SPECS` in `referral-domain.js` so labels stay synchronized with `computeFourFormsDisplay` and `constants.js`.
2. **Native Progressive Disclosure (`<details>` / `<summary>`):** Use semantic HTML `<details>` for zero-JS toggle, built-in keyboard accessibility (`Enter`/`Space`), and clean `toggle` event handling without custom accordion ARIA state machines.
3. **Data-Dense Typography & Shadow DOM Isolation:** Render codes in `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` (`11px`, semi-bold badge pill) paired with `11.5px–12px` muted Vietnamese labels. Scope all rules inside `WIDGET_STYLES` (Shadow DOM) and `popup.css`, preserving `720p/768p` `.card` scroll ergonomics.
4. **MV3 Ephemeral-Safe Persistence & Cross-Surface Sync:** Persist `formLegendOpen` in `chrome.storage.local` (not module memory) and listen to `chrome.storage.onChanged` (`areaName === "local"`) with an equality guard (`detailsEl.open !== nextOpen`) to avoid redundant `toggle` loops.
5. **Pure View-Model Parity & XSS Safety:** Keep `referral-domain.js` 100% pure (zero `window`/`document`/`chrome.*`). Render all legend text and tooltips strictly via `.textContent` and `.title` (never `innerHTML`).

---

## 4. Phased Delivery Roadmap

| Phase | Name | Status | Single Verification Test |
|---|---|---|---|
| 01 | [Shared Legend Model, Sub-Badge Tooltips & Storage Persistence](./phase-01-shared-legend-data-tooltips-and-storage.md) | ✅ Completed | `extension/test/v54-phase-01-legend-domain-and-storage.test.mjs` |
| 02 | [Collapsible Legend UI, Badge Tooltips, Storage Sync & E2E Verification](./phase-02-collapsible-legend-ui-tooltips-and-e2e.md) | ✅ Completed | `extension/test/v54-phase-02-legend-ui-and-e2e.test.mjs` |

---

## 5. Global Cross-Phase Constraints

- **Zero API Traffic & Zero Permissions Added:** `0` HIS network calls for legend rendering/toggling; `manifest.json` remains untouched (reuses existing `storage` permission).
- **Zero Regression on Existing Flows:** Preserve all `v5.3` behaviors (`Ra viện ↔ Chuyển tuyến` mode toggle, `Mục A [HC]` in Tab 2, `P025`/`P054` signing, `720p/768p` layout, zero-mount-traffic on Floating Widget).
- **Strict 1-Test-Per-Phase Rule:** Phase 01 runs only `extension/test/v54-phase-01-legend-domain-and-storage.test.mjs`. Phase 02 runs `extension/test/v54-phase-02-legend-ui-and-e2e.test.mjs` and reconciles the full `npm --prefix extension test` suite.
