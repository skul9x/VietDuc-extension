# Phase 01: Shared Address Prompt & Mục A View-Model Helpers

**Status:** ✅ Completed  
**Covers:** D1 mount-slot resolution, D2 verbatim 63-province address lookup prompt, signed Mục A compact-card descriptor

---

## 1. Objective

Add pure, dependency-free constants and helper functions in `constants.js` and `ui-helpers.js` for:
1. Constructing the exact verbatim 2025 pre-merger 63-province address lookup prompt.
2. Normalizing raw patient address text in a single shared location (removing the local duplicate from `popup.js` in Phase 02).
3. Resolving the active mount slot for the single-instance `#muc-a-section` card across Tab 1, Tab 2, and `clinic_consultation` routes.
4. Exposing an additive `compactCard` boolean on `computeMucADisplay()` to drive compact signed-card rendering.

---

## 2. Scope

**In Scope:**
- `extension/src/shared/constants.js`: Add `PATIENT_ADDRESS_LOOKUP_PROMPT_PREFIX`, `ADDRESS_COPY_BUTTON_LABEL`, `ADDRESS_COPY_FEEDBACK_LABEL`, and frozen `MUC_A_MOUNT_SLOTS`.
- `extension/src/shared/ui-helpers.js`: Import the new constants from `./constants.js`; export `normalizeAddressText`, `buildPatientAddressLookupPrompt`, and `resolveMucAMountTarget`; add `compactCard: Boolean(signed)` to `computeMucADisplay()`.
- `extension/test/v517-phase-01-address-prompt-and-muc-a-helpers.test.mjs`: Single comprehensive unit & purity test suite for Phase 01.

**Out of Scope:**
- HTML/CSS/DOM changes in `popup.html`, `popup.css`, or `discharge-conflict-modal.js` (Phases 02–03).
- Wiring reparenting or copy handler in `popup.js` (Phase 02).
- Service Worker or Content Script runtime behavior changes (none required in `v5.17`).

---

## 3. Requirements

### Functional
1. **Prompt Constants (`constants.js`):**
   - `PATIENT_ADDRESS_LOOKUP_PROMPT_PREFIX` MUST equal verbatim:
     `"Tra cứu online địa chỉ dưới đây trước sáp nhập năm 2025 thuộc tỉnh/thành phố nào trong hệ thống 63 tỉnh thành cũ. Chỉ trả lời tên tỉnh/thành phố cũ, đối chiếu nguồn chính thức, không suy đoán. Địa chỉ: "`
   - `ADDRESS_COPY_BUTTON_LABEL` MUST equal `"Copy prompt"`.
   - `ADDRESS_COPY_FEEDBACK_LABEL` MUST equal `"Đã copy!"` as the `.textContent` constant (preserving backward compatibility with legacy tests `referral-phase-03/04`, `v51-phase-03/04`). The visual `"✓ "` prefix specified in the Brief (`"✓ Đã copy!"`) is rendered via alt-text-suppressed CSS `.address-copy-btn.is-copied::before { content: "✓ "; content: "✓ " / ""; }` in Phase 03 so screen readers and `.textContent` assertions stay clean.
   - `MUC_A_MOUNT_SLOTS` MUST be `Object.freeze({ DISCHARGE: "discharge", CONSULTATION: "consultation" })`.
2. **Pure Address Helpers (`ui-helpers.js`):**
   - `normalizeAddressText(raw)`: returns `""` for non-strings or whitespace-only strings; otherwise collapses runs of whitespace and NBSP (`[\s\u00a0]+`) to a single ASCII space and trims leading/trailing whitespace.
   - `buildPatientAddressLookupPrompt(rawAddress)`: normalizes via `normalizeAddressText(rawAddress)`; returns `""` when empty; otherwise returns `${PATIENT_ADDRESS_LOOKUP_PROMPT_PREFIX}${normalized}` verbatim without HTML-escaping or stripping characters (plain-text clipboard payload).
3. **Pure Mục A Mount Resolver (`ui-helpers.js`):**
   - `resolveMucAMountTarget({ activeTab, isClinicRoute = false } = {})`:
     - Returns `null` when `isClinicRoute === true`.
     - Returns `MUC_A_MOUNT_SLOTS.CONSULTATION` when `normalizeWidgetTab(activeTab) === "consultation"`.
     - Returns `MUC_A_MOUNT_SLOTS.DISCHARGE` otherwise (including `"discharge"`, `null`, `undefined`, or unknown strings).
4. **Additive `compactCard` View-Model Flag (`ui-helpers.js`):**
   - `computeMucADisplay(state)` preserves 100% of existing returned properties and behavior identically, adding `compactCard: Boolean(signed)` (matching `collapsed`).

### Non-Functional
- **Purity:** `constants.js` and `ui-helpers.js` contain zero `window`, `document`, `chrome.*`, or `.toISOString()` references.
- **Module Graph:** `ui-helpers.js` static imports remain strictly limited to `./constants.js` and `./url-parser.js`.
- **Immutability:** `MUC_A_MOUNT_SLOTS` is deeply frozen (flat string values wrapped in `Object.freeze`).

---

## 4. How to Implement

1. Edit `extension/src/shared/constants.js` (near the existing Mục A / patient address constants) to export:
   ```js
   export const PATIENT_ADDRESS_LOOKUP_PROMPT_PREFIX =
     "Tra cứu online địa chỉ dưới đây trước sáp nhập năm 2025 thuộc tỉnh/thành phố nào trong hệ thống 63 tỉnh thành cũ. Chỉ trả lời tên tỉnh/thành phố cũ, đối chiếu nguồn chính thức, không suy đoán. Địa chỉ: ";
   export const ADDRESS_COPY_BUTTON_LABEL = "Copy prompt";
   export const ADDRESS_COPY_FEEDBACK_LABEL = "Đã copy!";
   export const MUC_A_MOUNT_SLOTS = Object.freeze({
     DISCHARGE: "discharge",
     CONSULTATION: "consultation",
   });
   ```
2. Edit `extension/src/shared/ui-helpers.js`:
   - Import only the constants used by `ui-helpers.js` (`MUC_A_MOUNT_SLOTS` and `PATIENT_ADDRESS_LOOKUP_PROMPT_PREFIX`) from `./constants.js`.
   - Add exported pure functions `normalizeAddressText`, `buildPatientAddressLookupPrompt`, and `resolveMucAMountTarget` with concise JSDoc comments matching file conventions.
   - Inside `computeMucADisplay(state)`, add `compactCard: Boolean(signed),` right beside `collapsed: Boolean(signed),`.
3. Do **not** touch `popup.js`, `popup.html`, or any test outside Phase 01's dedicated test file.

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Modify | `extension/src/shared/constants.js` | Export prompt prefix, copy button labels, and frozen `MUC_A_MOUNT_SLOTS` |
| Modify | `extension/src/shared/ui-helpers.js` | Export `normalizeAddressText`, `buildPatientAddressLookupPrompt`, `resolveMucAMountTarget`; add `compactCard` on `computeMucADisplay` |
| Create | `extension/test/v517-phase-01-address-prompt-and-muc-a-helpers.test.mjs` | Single comprehensive verification suite for Phase 01 |

---

## 6. Dependencies

- Existing `v5.16.1` `extension/src/shared/constants.js` and `extension/src/shared/ui-helpers.js` (`normalizeWidgetTab`, `computeMucADisplay`).
- Blocks Phase 02 (`popup.js` imports these helpers directly).

---

## 7. Constraints

- `ui-helpers.js` MUST import ONLY from `./constants.js` and `./url-parser.js`.
- Zero DOM, browser, Node, or `chrome.*` APIs in `src/shared/`.
- Zero `.toISOString()` calls in `ui-helpers.js`.
- Zero changes to existing `computeMucADisplay()` property names, types, or values.
- `buildPatientAddressLookupPrompt()` MUST NOT escape `<`, `>`, `&`, `"`, or `'` (output is destined for plain-text clipboard, never `innerHTML`).

---

## 8. Acceptance Criteria

1. `PATIENT_ADDRESS_LOOKUP_PROMPT_PREFIX` matches the user's requested Vietnamese string character-for-character including diacritics, punctuation, and trailing space after `Địa chỉ:`.
2. `buildPatientAddressLookupPrompt()` returns `""` for `""`, `"   "`, `"\u00a0\n"`, `null`, `undefined`, and numbers; returns the exact prompt with single-space-normalized address for valid inputs (preserving HTML-like characters verbatim).
3. `resolveMucAMountTarget()` returns `null` on `isClinicRoute: true`, `"consultation"` on Tab 2, and `"discharge"` on Tab 1 or unknown/omitted values.
4. `computeMucADisplay()` returns `compactCard === true` strictly when `signed === true` and `false` across all other 5 states (`loading`, `unchecked`, `error`, `not_exists`, `unsigned`), keeping all existing fields untouched.
5. Static purity checks confirm `ui-helpers.js` imports only `constants.js` and `url-parser.js` with zero disallowed globals or `.toISOString()`.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v517-phase-01-address-prompt-and-muc-a-helpers.test.mjs`
- **Required Verification Coverage (Node.js `node:test` & `node:assert/strict`):**
  - Verbatim prefix/label constants & `Object.isFrozen(MUC_A_MOUNT_SLOTS)`.
  - `normalizeAddressText`: trims, collapses spaces/tabs/newlines/NBSP, handles `null`/`undefined`/non-strings.
  - `buildPatientAddressLookupPrompt`: exact Vietnamese output match, empty/blank guards, preservation of punctuation and `<script>alert(1)</script>` verbatim for plain-text clipboard.
  - `resolveMucAMountTarget`: all combinations of `activeTab` (`"discharge"`, `"consultation"`, `""`, `"invalid"`, `undefined`) × `isClinicRoute` (`false`, `true`).
  - `computeMucADisplay`: `compactCard` parity with `collapsed` across all 6 lifecycle states (`loading`, unchecked, error-without-exists, `!exists`, `exists && !signed`, `exists && signed`).
  - Static purity audit of `constants.js` and `ui-helpers.js` (import allowlist, zero `window`/`document`/`chrome.`/`.toISOString()`).
