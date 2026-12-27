# Phase 01: Guide Constants, Preferences & Pure Search Helpers

**Status:** ✅ Completed  
**Covers:** D1/D2 shared guide constants & URL builder, D3 batched `guideHintDismissed` persistence, D4 pure Vietnamese diacritic-insensitive search & filter engine

---

## 1. Objective

Add the minimal, pure, dependency-free shared foundation needed for the `v5.19` standalone User Guide: canonical page/anchor constants and a validated URL builder (`constants.js`, `ui-helpers.js`), batched `guideHintDismissed` local preference storage with **0 extra `storage.local.get` IPCs** (`discharge-settings.js`), and a standalone Vietnamese diacritic-insensitive search/hash engine (`extension/src/guide/guide-search.js`) kept completely outside the `popup.js` static closure.

---

## 2. Scope

**In Scope:**
- `extension/src/shared/constants.js`: Add `GUIDE_PAGE_PATH`, frozen `GUIDE_SECTION_IDS`, and `STORAGE_KEYS.GUIDE_HINT_DISMISSED`.
- `extension/src/shared/ui-helpers.js`: Add pure `buildGuidePageUrl(baseUrl, sectionHash = null)` preserving strict import boundary (`./constants.js` and `./url-parser.js` only).
- `extension/src/shared/discharge-settings.js`: Extend `loadPopupLocalPreferences()` to batch 3 keys in 1 `storage.get()` call and add `loadGuideHintDismissed()`, `saveGuideHintDismissed()`, and `subscribeGuideHintDismissed()`.
- `extension/src/guide/guide-search.js`: Create pure ES module for Vietnamese diacritic-insensitive search normalization, multi-token AND matching, entry filtering, and hash sanitization.
- `extension/test/v519-phase-01-guide-constants-prefs-and-search.test.mjs`: Single comprehensive unit and purity test suite for Phase 01.

**Out of Scope:**
- `guide.html`, `guide.css`, and `guide.js` DOM wiring (Phase 02).
- `popup.html`, `popup.css`, and `popup.js` edits (Phase 03).
- `extension/scripts/build.mjs` changes, legacy test reconciliation, or `extension/dist/` rebuild (Phase 04).

---

## 3. Requirements

### Functional
1. **Shared Constants (`extension/src/shared/constants.js`):**
   - `GUIDE_PAGE_PATH = "src/guide/guide.html"`
   - `GUIDE_SECTION_IDS = Object.freeze({ QUICKSTART: "quickstart", OVERVIEW: "overview", TAB_DISCHARGE: "tab-discharge", TAB_CONSULTATION: "tab-consultation", SETTINGS: "settings", FORM_CODES: "form-codes", TROUBLESHOOT: "troubleshoot", TROUBLESHOOT_SESSION: "troubleshoot-session" })`
   - `STORAGE_KEYS.GUIDE_HINT_DISMISSED = "guideHintDismissed"`
2. **Pure URL Builder (`extension/src/shared/ui-helpers.js`):**
   - `buildGuidePageUrl(baseUrl, sectionHash = null)`:
     - Validates `baseUrl` is a non-empty string whose parsed protocol is `chrome-extension:`, `http:`, or `https:` (returns `null` for `javascript:`, `data:`, malformed URLs, or empty/non-string input).
     - Strips any pre-existing `#fragment` from `baseUrl`.
     - If `sectionHash` is provided, trims leading `#` and validates against `/^[a-z0-9-]+$/i` (rejects unsafe/malformed fragments such as `foo" onclick=` or spaces by omitting the invalid fragment and returning the clean base URL, or returning `cleanBase` when `sectionHash` is null/empty).
     - Returns `${cleanBase}#${cleanHash}` when valid, otherwise `cleanBase`.
3. **Batched Onboarding Preference (`extension/src/shared/discharge-settings.js`):**
   - Extend `loadPopupLocalPreferences(deps = {})` to call `storage.get([STORAGE_KEYS.DISCHARGE_SETTINGS, STORAGE_KEYS.FORM_LEGEND_OPEN, STORAGE_KEYS.GUIDE_HINT_DISMISSED])` in **exactly 1 IPC call** and return `{ settings, formLegendOpen, guideHintDismissed }`, defaulting `guideHintDismissed: false` when unset, when runtime is invalidated, or when `storage.get` throws.
   - Export `loadGuideHintDismissed(deps = {})`: returns `Promise<boolean>` (`false` on unset/invalidated/error).
   - Export `saveGuideHintDismissed(dismissed, deps = {})`: persists `Boolean(dismissed)` under `STORAGE_KEYS.GUIDE_HINT_DISMISSED`, returns normalized boolean, swallows invalidated/write errors safely.
   - Export `subscribeGuideHintDismissed(onChange, deps = {})`: listens to `storage.onChanged` for `areaName === "local"` and `STORAGE_KEYS.GUIDE_HINT_DISMISSED in changes`, invokes `onChange(Boolean(change?.newValue))`, and returns a safe unsubscribe function.
   - Mirror the exact structure and error handling of `loadFormLegendOpen`, `saveFormLegendOpen`, and `subscribeFormLegendOpen`.
4. **Pure Guide Search Engine (`extension/src/guide/guide-search.js`):**
   - `normalizeGuideSearchText(text)`:
     - Returns `""` for non-string or blank input.
     - Applies `.normalize("NFD")`, strips combining diacritical marks (`/[\u0300-\u036f]/g`), folds `đ`/`Đ` to `d`, lowercases, and collapses consecutive whitespace to single spaces before `.trim()`.
   - `tokenizeGuideQuery(query)`:
     - Splits normalized query on whitespace and returns deduplicated non-empty tokens (`string[]`).
   - `matchesGuideQuery(searchableText, queryOrTokens)`:
     - Accepts either raw query string or pre-tokenized `string[]`.
     - Empty token list returns `true`.
     - Uses **AND semantics**: every token must appear inside normalized `searchableText` (so `"p036 cho c1"` matches entries containing all three tokens regardless of order or Vietnamese tone marks).
   - `filterGuideEntries(entries, query)`:
     - Accepts an array of `{ id: string, text: string }` entries and a raw query string.
     - Returns `{ active: boolean, query: string, tokens: string[], matchedIds: Set<string>, totalCount: number, matchedCount: number }`.
     - When `tokens.length === 0`, `active` is `false` and all valid entry IDs are included in `matchedIds`.
   - `normalizeGuideHash(rawHash)`:
     - Strips leading `#`, trims, lowercases, validates against `/^[a-z0-9-]+$/`, returns `""` if invalid/empty.

### Non-Functional
- **Purity:** Zero `window`, `document`, `chrome.*`, `.toISOString()`, or `innerHTML` in `extension/src/guide/guide-search.js`, `extension/src/shared/constants.js`, `extension/src/shared/ui-helpers.js`, and `extension/src/shared/discharge-settings.js`. *(Note: `discharge-settings.js` only reads `globalThis.chrome?.storage` / `globalThis.chrome?.runtime` as default dependency arguments matching its existing pattern.)*
- **Import Boundary:** `extension/src/shared/ui-helpers.js` continues to import strictly from `./constants.js` and `./url-parser.js`.
- **Popup Closure Impact:** `extension/src/guide/guide-search.js` is never imported by `popup.js` (0 bytes added to `popup.js` closure for search logic).

---

## 4. How to Implement

1. Edit `extension/src/shared/constants.js`:
   - Add `GUIDE_PAGE_PATH` and frozen `GUIDE_SECTION_IDS` near the UI constants block (below `MUC_A_MOUNT_SLOTS`).
   - Add `GUIDE_HINT_DISMISSED: "guideHintDismissed"` to `STORAGE_KEYS` directly below `FORM_LEGEND_OPEN`.
2. Edit `extension/src/shared/ui-helpers.js`:
   - Implement and export `buildGuidePageUrl(baseUrl, sectionHash = null)` using `new URL(...)` inside `try/catch` with explicit protocol allowlist (`"chrome-extension:"`, `"http:"`, `"https:"`) and safe hash regex `/^[a-z0-9-]+$/i`.
3. Edit `extension/src/shared/discharge-settings.js`:
   - Update `loadPopupLocalPreferences()` to request `[STORAGE_KEYS.DISCHARGE_SETTINGS, STORAGE_KEYS.FORM_LEGEND_OPEN, STORAGE_KEYS.GUIDE_HINT_DISMISSED]` in a single call and include `guideHintDismissed` in all return paths.
   - Add `loadGuideHintDismissed`, `saveGuideHintDismissed`, and `subscribeGuideHintDismissed` modeled directly on the existing `FormLegendOpen` helpers.
4. Create `extension/src/guide/guide-search.js`:
   - Implement `normalizeGuideSearchText`, `tokenizeGuideQuery`, `matchesGuideQuery`, `filterGuideEntries`, and `normalizeGuideHash` as pure named exports with JSDoc comments.
5. Create `extension/test/v519-phase-01-guide-constants-prefs-and-search.test.mjs` covering all contracts and purity invariants.

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Modify | `extension/src/shared/constants.js` | Add `GUIDE_PAGE_PATH`, frozen `GUIDE_SECTION_IDS`, and `STORAGE_KEYS.GUIDE_HINT_DISMISSED` |
| Modify | `extension/src/shared/ui-helpers.js` | Add pure, protocol-validated `buildGuidePageUrl()` helper |
| Modify | `extension/src/shared/discharge-settings.js` | Batch `GUIDE_HINT_DISMISSED` into `loadPopupLocalPreferences()` + add load/save/subscribe helpers |
| Create | `extension/src/guide/guide-search.js` | Pure Vietnamese diacritic-insensitive search, filter, and hash normalization module |
| Create | `extension/test/v519-phase-01-guide-constants-prefs-and-search.test.mjs` | Single comprehensive unit & purity test suite for Phase 01 |

---

## 6. Dependencies

- Existing `v5.18` codebase (`extension/src/shared/constants.js`, `ui-helpers.js`, `discharge-settings.js`).
- Zero new runtime or dev dependencies.

---

## 7. Constraints

- Keep `extension/manifest.json` untouched.
- Never import `guide-search.js` from `popup.js` or any `src/shared/*` module.
- Preserve `ui-helpers.js` import boundary (`./constants.js` and `./url-parser.js` only).
- Do not add `window`, `document`, `chrome.*`, or `.toISOString()` calls to `guide-search.js` or `ui-helpers.js`.

---

## 8. Acceptance Criteria

1. `GUIDE_PAGE_PATH`, frozen `GUIDE_SECTION_IDS`, and `STORAGE_KEYS.GUIDE_HINT_DISMISSED` match exact contract values.
2. `buildGuidePageUrl()` safely constructs URLs for `chrome-extension://`, `http://`, and `https://` origins, strips old fragments, sanitizes valid hashes, and rejects non-HTTP(S)/extension schemes.
3. `loadPopupLocalPreferences()` performs exactly **1** `storage.get()` call with all 3 keys and defaults `guideHintDismissed` to `false` safely on missing keys, invalidated runtime, or thrown errors.
4. `loadGuideHintDismissed()`, `saveGuideHintDismissed()`, and `subscribeGuideHintDismissed()` round-trip booleans and unsubscribe cleanly.
5. `guide-search.js` matches accented and unaccented Vietnamese queries (`đ/Đ`, tone marks, multi-token AND, form codes like `P036`/`P088`) and sanitizes hashes accurately.
6. Phase 01 test suite passes 100% (0 failures, 0 skipped) once implemented.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v519-phase-01-guide-constants-prefs-and-search.test.mjs`
- **Required Verification Coverage (`node:test` + `node:assert/strict`):**
  1. **Constants contract:** verifies `GUIDE_PAGE_PATH === "src/guide/guide.html"`, `Object.isFrozen(GUIDE_SECTION_IDS)`, all 8 section IDs, and `STORAGE_KEYS.GUIDE_HINT_DISMISSED === "guideHintDismissed"`.
  2. **`buildGuidePageUrl()` safety & edge cases:** valid `chrome-extension://id/src/guide/guide.html` with/without hash, replacing an existing `#old` hash, trimming leading `#`, ignoring malformed/injection hashes (`"foo\" onclick=x"`), rejecting `javascript:alert(1)`, `data:text/html,...`, and non-string inputs.
  3. **Batched local preferences & onboarding helpers:** verifies `loadPopupLocalPreferences()` makes exactly `1` `storage.get()` call with `[DISCHARGE_SETTINGS, FORM_LEGEND_OPEN, GUIDE_HINT_DISMISSED]`, handles unset key (`false`), `true`, invalidated runtime (`runtime: null`), and rejected `storage.get()`; verifies `loadGuideHintDismissed()`, `saveGuideHintDismissed()`, and `subscribeGuideHintDismissed()` ignore `areaName !== "local"`, fire on matching change, and stop firing after unsubscribe.
  4. **Vietnamese diacritic-insensitive search & hash helpers:** tests `normalizeGuideSearchText("Bơm xi măng Đau lưng")` -> `"bom xi mang dau lung"`, `tokenizeGuideQuery()` deduplication, `matchesGuideQuery()` multi-token AND (`"p036 cho c1"` matches `"P036 đang chờ ký số C1"` and rejects partial matches), `filterGuideEntries()` active/inactive counts & `matchedIds`, and `normalizeGuideHash()` edge cases (`"#Troubleshoot-Session"`, `"#bad!"`, `""`).
  5. **Static purity & import-boundary checks:** asserts zero `window`, `document`, `chrome.*`, `.toISOString()`, or `innerHTML` in `guide-search.js`; asserts `ui-helpers.js` imports strictly from `./constants.js` and `./url-parser.js`; asserts `popup.js` does not reference `guide-search.js`.
