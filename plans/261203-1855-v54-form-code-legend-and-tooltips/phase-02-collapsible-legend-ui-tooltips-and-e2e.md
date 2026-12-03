# Phase 02: Collapsible Legend UI, Badge Tooltips, Storage Sync & E2E Verification

**Status:** ✅ Completed  
**Dependencies:** Phase 01 (`getFourFormLegendEntries`, `subBadges[k].tooltip`, `loadFormLegendOpen`, `saveFormLegendOpen`, `subscribeFormLegendOpen`)  
**Single Verification Test:** `extension/test/v54-phase-02-legend-ui-and-e2e.test.mjs`

---

## 1. Objective

Render the collapsed-by-default 5-code legend (`P036`, `P060`, `P1324`, `P025`, `P054`) at the bottom of Tab 1 in both **Extension Popup** and **Floating Widget (Shadow DOM)**, bind dynamic hover `title` tooltips onto all 5 sub-badges, wire `chrome.storage.local` persistence + live cross-surface sync, reconcile any affected legacy tests, and publish the manual live-HIS QA checklist.

---

## 2. Scope

**In Scope:**
- `extension/src/popup/popup.html`
- `extension/src/popup/popup.css`
- `extension/src/popup/popup.js`
- `extension/src/content/floating-widget.js`
- `docs/CHECKLIST-v54-form-code-legend.md`
- `extension/test/v54-phase-02-legend-ui-and-e2e.test.mjs`
- Any legacy test stubs needing minor alignment (e.g., `chrome.storage.onChanged` or `<details>` stubbing if exercised).

**Out of Scope:**
- Adding `P478`, `P116`, `P123`, or `P205` to the legend.
- Modifying background service workers or adding `manifest.json` permissions.

---

## 3. Requirements

### Functional
- **Popup (`#panel-discharge`):**
  - Place `<details id="form-legend" class="form-legend">` at the bottom of `#panel-discharge` (below `#referral-section`).
  - `<summary class="form-legend-summary">Chú thích mã phiếu (P036, P060, P1324, P025, P054)</summary>` (collapsed by default).
  - Inside `<div id="form-legend-list" class="form-legend-list">`, populate rows dynamically from `getFourFormLegendEntries()` using DOM `createElement` + `.textContent` (no hardcoded duplicate form names in HTML).
  - Bind `.title = badge.tooltip` for `P036`, `P060`, `P1324`, `P025`, `P054` badges inside `syncReferralUI()`.
- **Floating Widget (`panelDischarge` in Shadow DOM):**
  - Place `<details class="form-legend">` at the bottom of `panelDischarge` (below `referralSection`).
  - Populate rows dynamically from `getFourFormLegendEntries()` using `createEl(doc, ...)` + `.textContent`.
  - Bind `.title = display.subBadges[code].tooltip` for `P036`, `P060`, `P1324`, `P025`, `P054` badges inside `syncReferralUI()`.
- **State Persistence & Sync (Both Surfaces):**
  - On initialization, call `loadFormLegendOpen()` and set `detailsEl.open = Boolean(savedOpen)` (guarded against redundant writes).
  - On `detailsEl.addEventListener("toggle", ...)`, call `saveFormLegendOpen(detailsEl.open)` only when the user-toggled state differs from the last synced state (prevents feedback loops when `loadFormLegendOpen` or `subscribeFormLegendOpen` updates `.open`).
  - Subscribe via `subscribeFormLegendOpen((nextOpen) => { if (detailsEl.open !== nextOpen) detailsEl.open = nextOpen; })` and clean up on widget unmount/destroy if applicable.

### Non-Functional
- **Compact Data-Dense Styling (`popup.css` & `WIDGET_STYLES`):**
  - Summary: `11.5px`, muted `#475569`, subtle border-top or card container (`#f8fafc`), cursor `pointer`, `focus-visible` outline.
  - 2-column grid (`grid-template-columns: auto 1fr; gap: 4px 8px; align-items: baseline;`): monospace code pill (`font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; font-weight: 600;`) on the left, Vietnamese label + optional muted mode note (`11.5px`) on the right.
  - Zero impact on `720p/768p` `.card` scrolling when collapsed; clean internal scroll when expanded.
- **Security & Performance:** `0` `innerHTML` with dynamic data, `0` HIS API calls on legend toggle or mount.

---

## 4. How to Implement

1. **Shared DOM-safe Legend Builder (or consistent per-surface helper):**
   - In `popup.js` and `floating-widget.js`, render each entry from `getFourFormLegendEntries()` as:
     - `<div class="form-legend-row">`
     - `<code class="form-legend-code">${entry.code}</code>`
     - `<span class="form-legend-label">${entry.note ? `${entry.label} (${entry.note})` : entry.label}</span>`
2. **Popup (`popup.html`, `popup.css`, `popup.js`):**
   - Add `<details id="form-legend" class="form-legend">` at the end of `#panel-discharge` in `popup.html`.
   - Add `.form-legend*` styles in `popup.css`.
   - In `popup.js`, import `getFourFormLegendEntries`, `loadFormLegendOpen`, `saveFormLegendOpen`, `subscribeFormLegendOpen`; render legend rows once on init, sync `.open` from storage, persist on `toggle`, and set `badgeEl.title = subBadge.tooltip` in `syncReferralUI()`.
3. **Floating Widget (`floating-widget.js`):**
   - Add `.form-legend*` rules to `WIDGET_STYLES`.
   - Create `formLegend` (`<details class="form-legend">`) and append to `panelDischarge` after `referralSection`.
   - Sync `.open` via `loadFormLegendOpen()` + `subscribeFormLegendOpen()`, persist on `toggle`, and set `.title` on `referralP036Badge`, `referralP060Badge`, `referralP1324Badge`, `referralP025Badge`, `referralP054Badge` in `syncReferralUI()`.
4. **QA Checklist & Full-Suite Verification:**
   - Create `docs/CHECKLIST-v54-form-code-legend.md` covering live-HIS checks on `http://10.212.1.100:2320` and `https://his.vdug.org` (Popup + Floating Widget collapsed default, expand 5-code grid, persistence across reload & Popup↔Widget sync, hover tooltips in both modes, `720p` scroll).
   - Run `v54-phase-02-legend-ui-and-e2e.test.mjs` and full `npm --prefix extension test` to ensure 100% pass rate across all suites.

---

## 5. Files to Create / Modify

- **Modify:** `extension/src/popup/popup.html` — add `<details id="form-legend">` at bottom of `#panel-discharge`.
- **Modify:** `extension/src/popup/popup.css` — add compact 2-column `.form-legend*` styles.
- **Modify:** `extension/src/popup/popup.js` — render 5-code legend, persist/sync open state, bind sub-badge `title` tooltips.
- **Modify:** `extension/src/content/floating-widget.js` — add `WIDGET_STYLES` `.form-legend*` rules, render `<details class="form-legend">` at bottom of `panelDischarge`, persist/sync open state, bind sub-badge `title` tooltips.
- **Create:** `docs/CHECKLIST-v54-form-code-legend.md` — manual live-HIS QA checklist for `v5.4`.
- **Create:** `extension/test/v54-phase-02-legend-ui-and-e2e.test.mjs` — single comprehensive verification test for Phase 02.

---

## 6. Constraints

- Keep `P478`, `P116`, `P123`, `P205` out of the legend.
- Do not break existing `v5.3` tests or `chrome.storage` mocks that may omit `onChanged` (guard `chrome?.storage?.onChanged?.addListener`).
- Do not use `innerHTML` for legend rendering.

---

## 7. Acceptance Criteria

- [x] Both Popup and Floating Widget render the `<details>` legend collapsed by default at the bottom of Tab 1 with all 5 codes (`P036`, `P060`, `P1324`, `P025`, `P054`) and Vietnamese names.
- [x] Toggling `<details>` persists `formLegendOpen` in `chrome.storage.local` and synchronizes across Popup and Floating Widget.
- [x] Hovering any of the 5 sub-badges in either `Ra viện` or `Chuyển tuyến` mode exposes an accurate `title` tooltip (`<Code> — <Label>: <Status>`).
- [x] `v54-phase-02-legend-ui-and-e2e.test.mjs` and the full `npm --prefix extension test` suite pass with 0 failures and 0 skipped assertions.

---

## 8. Single Comprehensive Verification Test

**File:** `extension/test/v54-phase-02-legend-ui-and-e2e.test.mjs`  
**Commands:**
- `node --test --import ./extension/test/setup.mjs ./extension/test/v54-phase-02-legend-ui-and-e2e.test.mjs`
- `npm --prefix extension test` (final Phase 02 reconciliation)

Test cases to cover in this single file:
1. Popup integration: verifies `#form-legend` is collapsed by default, renders exact 5 entries from `getFourFormLegendEntries()`, persists `toggle` to `chrome.storage.local`, restores `open: true` on re-init, reacts to `chrome.storage.onChanged`, and updates `title` tooltips on `P036`/`P060`/`P1324`/`P025`/`P054` badges across `RA_VIEN` and `CHUYEN_TUYEN`.
2. Floating Widget Shadow DOM integration: verifies `.form-legend` is inside `panelDischarge` (Tab 1), collapsed by default, renders exact 5 entries, persists/syncs open state, updates badge `title` tooltips across mode switches, and triggers `0` HIS API calls on legend toggle or widget mount.
3. Static security & layout audit: verifies `0` `innerHTML` legend assignments, `0` new `manifest.json` permissions, and presence of `.form-legend` monospace/grid CSS in both `popup.css` and `floating-widget.js`.
