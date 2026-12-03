# Phase 01: Shared Legend Model, Sub-Badge Tooltips & Storage Persistence

**Status:** ✅ Completed  
**Dependencies:** None (`v5.3` baseline on `main`)  
**Single Verification Test:** `extension/test/v54-phase-01-legend-domain-and-storage.test.mjs`

---

## 1. Objective

Establish the shared data, view-model, and persistence foundation for `v5.4`:
1. Add `FORM_LEGEND_OPEN` to `STORAGE_KEYS` in `constants.js`.
2. Export a pure `getFourFormLegendEntries()` selector in `referral-domain.js` returning the exact 5 Tab-1 form codes (`P036`, `P060`, `P1324`, `P025`, `P054`) derived from `ALL_FOUR_FORM_SPECS`.
3. Enrich `computeFourFormsDisplay()` in `referral-domain.js` so every `subBadges[key]` includes a deterministic `tooltip` string (`"<Code> — <Label>: <Status>"`).
4. Add `loadFormLegendOpen()`, `saveFormLegendOpen(open)`, and `subscribeFormLegendOpen(onChange)` in `discharge-settings.js` using `chrome.storage.local` and `chrome.storage.onChanged`.

---

## 2. Scope

**In Scope:**
- `extension/src/shared/constants.js`
- `extension/src/shared/referral-domain.js`
- `extension/src/shared/discharge-settings.js`
- `extension/test/v54-phase-01-legend-domain-and-storage.test.mjs`

**Out of Scope:**
- Popup HTML/CSS/JS and Floating Widget UI changes (deferred to Phase 02).
- `P478`, `P116`, `P123`, `P205` (explicitly excluded by Brief).
- Any background service worker or `manifest.json` modifications.

---

## 3. Requirements

### Functional
- `STORAGE_KEYS.FORM_LEGEND_OPEN` equals `"formLegendOpen"`.
- `getFourFormLegendEntries()` returns a frozen array of 5 frozen objects in display order (`P036`, `P060`, `P1324`, `P025`, `P054`), each with `{ code, label, note }`:
  - `P036`: `label: "Giấy ra viện"`, `note: ""`
  - `P060`: `label: "Giấy chứng nhận PT"`, `note: ""`
  - `P1324`: `label: "Giấy hẹn khám"`, `note: ""`
  - `P025`: `label: "Đơn thuốc"`, `note: "Chế độ Ra viện"`
  - `P054`: `label: "Giấy chuyển tuyến"`, `note: "Chế độ Chuyển tuyến"`
- `computeFourFormsDisplay(state)` populates `subBadges[spec.key].tooltip` for every active badge across all states (`!checked`, `failedForm`, `!form.exists`, `multiItem` counts, `signed`, `unsigned`) with format `"<Code> — <Label>: <Status>"` (e.g. `"P036 — Giấy ra viện: Đã ký"`, `"P025 — Đơn thuốc: Chưa có đơn"`).
- `loadFormLegendOpen()` resolves `false` when unset or when `chrome.storage.local` is unavailable, and `Boolean(stored)` when set.
- `saveFormLegendOpen(open)` persists `{ [STORAGE_KEYS.FORM_LEGEND_OPEN]: Boolean(open) }` to `chrome.storage.local` and returns the normalized boolean.
- `subscribeFormLegendOpen(onChange)` listens to `chrome.storage.onChanged` for `areaName === "local"` and `STORAGE_KEYS.FORM_LEGEND_OPEN`, invoking `onChange(Boolean(change.newValue))` and returning an unsubscribe function.

### Non-Functional
- Keep `constants.js` and `referral-domain.js` 100% pure (`0` references to `window`, `document`, or `chrome.*`).
- Zero external runtime dependencies.

---

## 4. How to Implement

1. **`extension/src/shared/constants.js`:**
   - Add `FORM_LEGEND_OPEN: "formLegendOpen"` to `STORAGE_KEYS`.
2. **`extension/src/shared/referral-domain.js`:**
   - Define `FOUR_FORM_LEGEND_ORDER = [DISCHARGE_CERT_FORM_CODE, SURGERY_CERT_FORM_CODE, APPOINTMENT_FORM_CODE, PRESCRIPTION_FORM_CODE, REFERRAL_FORM_CODE]` and `FOUR_FORM_LEGEND_NOTES` map (`P025 -> "Chế độ Ra viện"`, `P054 -> "Chế độ Chuyển tuyến"`).
   - Build and freeze `FOUR_FORM_LEGEND_ENTRIES` by mapping `FOUR_FORM_LEGEND_ORDER` against `ALL_FOUR_FORM_SPECS`, and export `getFourFormLegendEntries()`.
   - Add a small pure helper `formatFormSubBadgeTooltip(spec, badgeText)` that extracts the status suffix after `${spec.formCode}: ` and returns `${spec.formCode} — ${spec.label}: ${statusText}`.
   - Attach `tooltip: formatFormSubBadgeTooltip(spec, badge.text)` when assigning each entry of `subBadges` in `computeFourFormsDisplay()`.
3. **`extension/src/shared/discharge-settings.js`:**
   - Read existing `chrome.storage.local` helper patterns in `discharge-settings.js` and reuse its storage availability / promisification pattern (do not duplicate storage boilerplate).
   - Export `loadFormLegendOpen()`, `saveFormLegendOpen(open)`, and `subscribeFormLegendOpen(onChange)`.

---

## 5. Files to Create / Modify

- **Modify:** `extension/src/shared/constants.js` — add `STORAGE_KEYS.FORM_LEGEND_OPEN`.
- **Modify:** `extension/src/shared/referral-domain.js` — export `getFourFormLegendEntries()` and add `subBadges[key].tooltip` in `computeFourFormsDisplay()`.
- **Modify:** `extension/src/shared/discharge-settings.js` — export `loadFormLegendOpen`, `saveFormLegendOpen`, `subscribeFormLegendOpen`.
- **Create:** `extension/test/v54-phase-01-legend-domain-and-storage.test.mjs` — single comprehensive verification test for Phase 01.

---

## 6. Constraints

- Do not modify `manifest.json` or any background/UI files in Phase 01.
- Preserve existing `computeFourFormsDisplay` and `computeReferralFourFormsDisplay` return keys (`text`, `tone`, etc.) for full backwards compatibility.
- Do not run full-suite `npm test` in Phase 01; run only `v54-phase-01-legend-domain-and-storage.test.mjs`.

---

## 7. Acceptance Criteria

- [x] `getFourFormLegendEntries()` returns the exact 5 entries (`P036`, `P060`, `P1324`, `P025`, `P054`) matching `ALL_FOUR_FORM_SPECS` labels.
- [x] `computeFourFormsDisplay()` returns non-empty `tooltip` strings on all active `subBadges` in both `RA_VIEN` and `CHUYEN_TUYEN` modes across all badge states.
- [x] `loadFormLegendOpen`, `saveFormLegendOpen`, and `subscribeFormLegendOpen` handle default `false`, round-trip `true`/`false`, missing `chrome.storage`, and `onChanged` filtering (`local` vs `sync`, unrelated keys).
- [x] Static purity check confirms zero `window`/`document`/`chrome.*` in `constants.js` and `referral-domain.js`.

---

## 8. Single Comprehensive Verification Test

**File:** `extension/test/v54-phase-01-legend-domain-and-storage.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v54-phase-01-legend-domain-and-storage.test.mjs`

Test cases to cover in this single file:
1. `getFourFormLegendEntries()` order, immutability, exact 5 codes, Vietnamese labels, and mode notes for `P025`/`P054`.
2. `computeFourFormsDisplay()` `subBadges[k].tooltip` formatting across `RA_VIEN` (`P036`, `P060`, `P1324`, `P025`) and `CHUYEN_TUYEN` (`P036`, `P060`, `P1324`, `P054`) for unchecked, missing, multi-item (`1/2`), failed, unsigned, and signed states.
3. `loadFormLegendOpen` / `saveFormLegendOpen` / `subscribeFormLegendOpen` with mock `chrome.storage.local` + `chrome.storage.onChanged`, plus graceful fallback when `chrome.storage` is undefined.
4. Static purity assertion verifying `constants.js` and `referral-domain.js` contain no DOM or `chrome.*` references.
