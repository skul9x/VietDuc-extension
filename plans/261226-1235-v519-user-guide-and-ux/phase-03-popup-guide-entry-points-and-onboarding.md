# Phase 03: Popup Guide Entry Points & Onboarding

**Status:** ✅ Completed  
**Covers:** D2 Popup entry points (`?` header button + auth-banner & form-legend deep-links), D3 dismissible 1-line first-run onboarding banner synced via `chrome.storage.local`

---

## 1. Objective

Add compact, zero-permission entry points in the Popup (`396×580px` Sticky Chrome) to launch the standalone User Guide (`src/guide/guide.html`) straight to the relevant section, plus a slim, permanently dismissible 1-line onboarding strip for first-time clinicians — preserving zero `classList`, zero `innerHTML`, minimal-DOM legacy test parity, and `<= 6` static ES modules / `< 500 KB`.

---

## 2. Scope

**In Scope:**
- `extension/src/popup/popup.html`: Add `#guide-open-btn` (`?`) next to `#settings-toggle-btn` inside `.header-actions`, add `#guide-onboarding-banner` (`hidden` by default) in `.popup-chrome`, add `#auth-error-guide-btn` in `#auth-error-banner`, and add `#form-legend-guide-btn` inside `#form-legend`.
- `extension/src/popup/popup.css`: Add Light-Mode-only styles for `.header-actions`, `.header-guide-btn`, `.guide-onboarding-banner`, `.auth-error-guide-btn`, and `.form-legend-footer` / `.form-legend-guide-btn` with standalone `[hidden]` rules.
- `extension/src/popup/popup.js`: Wire optional-safe lookups, `openGuidePage()`, `applyGuideHintDismissed()`, `dismissGuideOnboardingHint()`, `initialGuideHintDismissed` from batched `loadPopupLocalPreferences()`, `subscribeGuideHintDismissed()` synced via `storage.onChanged`, and teardown in `cleanupPopupResources()`.
- `extension/test/v519-phase-03-popup-guide-entry-and-onboarding.test.mjs`: Single comprehensive Popup integration & invariant test suite for Phase 03.

**Out of Scope:**
- Editing `extension/src/guide/*` (Phase 02).
- Editing `extension/scripts/build.mjs`, `extension/dist/`, or legacy tests (Phase 04).
- Adding `"tabs"` or any permission to `extension/manifest.json`.

---

## 3. Requirements

### Functional
1. **Popup Header Entry Point (`popup.html`, `popup.css`):**
   - Wrap `#guide-open-btn` and `#settings-toggle-btn` inside `<div class="header-actions">` in `.popup-header`.
   - `#guide-open-btn`: `type="button"`, `class="header-guide-btn"`, text `"?"`, `title="Hướng dẫn sử dụng"`, `aria-label="Mở hướng dẫn sử dụng"`.
   - Compact sizing (`height: 26px`, `min-width: 26px`, `flex-shrink: 0`) so `.popup-title` and `.origin-chip` remain unclipped inside the `396px` Popup width.
2. **First-Run Onboarding Banner (`popup.html`, `popup.css`):**
   - Place `#guide-onboarding-banner` (`class="guide-onboarding-banner"`, `hidden` by default to prevent flash before hydration) inside `.popup-chrome` directly above `#auth-error-banner`.
   - Single-line soft info strip containing:
     - `<span class="guide-onboarding-text">Mới dùng? Xem hướng dẫn nhanh 2 phút</span>`
     - `<button id="guide-onboarding-open-btn" type="button" class="btn-link guide-onboarding-open-btn">Xem</button>`
     - `<button id="guide-onboarding-dismiss-btn" type="button" class="guide-onboarding-dismiss-btn" aria-label="Ẩn gợi ý hướng dẫn" title="Ẩn gợi ý">×</button>`
3. **Contextual Deep-Link Buttons (`popup.html`, `popup.css`):**
   - Inside `#auth-error-banner`: add `<button id="auth-error-guide-btn" type="button" class="btn-link auth-error-guide-btn">Xem cách khắc phục →</button>`.
   - Inside `#form-legend` directly below `#form-legend-list`: add `<div class="form-legend-footer"><button id="form-legend-guide-btn" type="button" class="btn-link form-legend-guide-btn">Xem hướng dẫn đầy đủ &amp; 11 mã phiếu →</button></div>`.
4. **Popup Wiring (`extension/src/popup/popup.js`):**
   - Import strictly from already-imported modules (keeps static closure at exactly **6** ES modules):
     - `GUIDE_PAGE_PATH`, `GUIDE_SECTION_IDS` from `../shared/constants.js`
     - `saveGuideHintDismissed`, `subscribeGuideHintDismissed` from `../shared/discharge-settings.js`
     - `buildGuidePageUrl` from `../shared/ui-helpers.js`
   - Lookup all 6 new IDs via `$(...)` with full optional-chaining (`?.`) parity so minimal-DOM stubs without guide nodes boot cleanly.
   - Implement `openGuidePage(sectionHash = null, { dismissHint = false } = {})`:
     - Build URL via `buildGuidePageUrl(runtime?.getURL?.(GUIDE_PAGE_PATH), sectionHash)`.
     - If `url` is valid and `tabs?.create` is a function, call `Promise.resolve(tabs.create({ url })).catch(() => {})`.
     - If `dismissHint` is `true`, call `dismissGuideOnboardingHint()`.
   - Implement `applyGuideHintDismissed(dismissed)` and `dismissGuideOnboardingHint()`:
     - When `dismissed === true`, set `guideOnboardingBannerEl.hidden = true`; when `false` and `guideOnboardingBannerEl` exists, show it (`hidden = false`).
     - `dismissGuideOnboardingHint()` hides immediately (optimistic UI) and fires `void saveGuideHintDismissed(true, { storage, runtime })`.
   - Read `const initialGuideHintDismissed = Boolean(localPrefs?.guideHintDismissed);` from the existing batched `loadPopupLocalPreferences()` result (**0 extra storage reads**). Call `applyGuideHintDismissed(initialGuideHintDismissed)`.
   - Subscribe via `stopObservingGuideHint = subscribeGuideHintDismissed((nextDismissed) => applyGuideHintDismissed(nextDismissed), { storageOnChanged, runtime })` and invoke `stopObservingGuideHint()` inside `cleanupPopupResources()` on `pagehide`.
   - Bind click handlers:
     - `#guide-open-btn` -> `openGuidePage(null, { dismissHint: true })`
     - `#guide-onboarding-open-btn` -> `openGuidePage(GUIDE_SECTION_IDS.QUICKSTART, { dismissHint: true })`
     - `#guide-onboarding-dismiss-btn` -> `dismissGuideOnboardingHint()`
     - `#auth-error-guide-btn` -> `openGuidePage(GUIDE_SECTION_IDS.TROUBLESHOOT_SESSION)`
     - `#form-legend-guide-btn` -> `openGuidePage(GUIDE_SECTION_IDS.FORM_CODES)`

### Non-Functional
- **Static Closure & Security:** `popup.js` remains strictly `<= 6` static ES modules and `< 500 KB` raw source bytes (expected delta `~1–2 KB` from `311.55 KB` baseline); zero `classList`; zero `innerHTML`.
- **Light-Mode-Only & CSS Preservation:** Zero `@media (prefers-color-scheme: dark)` in `popup.css`; preserve standalone `[hidden]` rules (add `.guide-onboarding-banner[hidden] { display: none; }`) and all `v5.17`/`v5.18` CSS contracts (`.preop-cement-group` dashed border, `:focus-visible`, `prefers-reduced-motion`).
- **No Unnecessary Permissions:** Uses `runtime.getURL()` + `tabs.create({ url })` only (same pattern already used in `popup.js` for opening HIS patient detail tabs).

---

## 4. How to Implement

1. Edit `extension/src/popup/popup.html` to insert `.header-actions` with `#guide-open-btn`, `#guide-onboarding-banner` (`hidden`), `#auth-error-guide-btn`, and `.form-legend-footer` with `#form-legend-guide-btn`.
2. Edit `extension/src/popup/popup.css` to add Light-Mode-only rules for `.header-actions`, `.header-guide-btn`, `.guide-onboarding-banner` + `[hidden]`, `.auth-error-guide-btn`, and `.form-legend-footer` / `.form-legend-guide-btn`. Adjust `.popup-title` / `.origin-chip` `max-width` only if needed to prevent wrapping at `396px`.
3. Edit `extension/src/popup/popup.js`:
   - Add imports from already-imported shared modules.
   - Add optional-safe DOM lookups and `stopObservingGuideHint = () => {}` teardown hook.
   - Add `applyGuideHintDismissed`, `dismissGuideOnboardingHint`, and `openGuidePage`.
   - Bind click listeners and `subscribeGuideHintDismissed` after `loadPopupLocalPreferences()` resolves.
4. Create `extension/test/v519-phase-03-popup-guide-entry-and-onboarding.test.mjs` testing every button, deep-link, persistence path, live sync, cleanup, and static invariant.

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Modify | `extension/src/popup/popup.html` | Add `?` header button, hidden-by-default onboarding strip, auth-banner & form-legend guide links |
| Modify | `extension/src/popup/popup.css` | Light-Mode-only compact styles and standalone `[hidden]` rule for new guide UI |
| Modify | `extension/src/popup/popup.js` | Optional-safe guide launch, onboarding dismiss/persistence, live sync, and `pagehide` cleanup |
| Create | `extension/test/v519-phase-03-popup-guide-entry-and-onboarding.test.mjs` | Single comprehensive Popup integration & invariant test suite for Phase 03 |

---

## 6. Dependencies

- Phase 01 completed (`GUIDE_PAGE_PATH`, `GUIDE_SECTION_IDS`, `STORAGE_KEYS.GUIDE_HINT_DISMISSED`, `buildGuidePageUrl`, batched `loadPopupLocalPreferences`, `saveGuideHintDismissed`, `subscribeGuideHintDismissed`).
- Phase 02 completed (target anchor IDs in `extension/src/guide/guide.html`).

---

## 7. Constraints

- Keep `extension/manifest.json` untouched.
- Never import `extension/src/guide/*` into `extension/src/popup/popup.js`.
- Zero `classList` and zero `innerHTML` in `popup.js`.
- Do not add any extra `storage.local.get()` call during Popup startup.
- Keep `#guide-onboarding-banner` hidden by default in HTML so returning clinicians never see a layout-shifting flash.

---

## 8. Acceptance Criteria

1. Fresh Popup (no `guideHintDismissed` key) reveals `#guide-onboarding-banner` after the single batched `loadPopupLocalPreferences()` read; returning Popup (`guideHintDismissed: true`) keeps it hidden.
2. Header `?` button opens `src/guide/guide.html` and permanently dismisses the onboarding banner.
3. Onboarding `Xem` opens `src/guide/guide.html#quickstart` and dismisses permanently; `×` dismisses permanently without opening a tab.
4. `#auth-error-guide-btn` opens `src/guide/guide.html#troubleshoot-session`; `#form-legend-guide-btn` opens `src/guide/guide.html#form-codes`.
5. `chrome.storage.onChanged` updates onboarding visibility live across open Popups, and `pagehide` unsubscribes cleanly.
6. Minimal-DOM legacy stubs without any new guide IDs initialize without throwing.
7. `popup.js` remains strictly `<= 6` static ES modules, `< 500 KB` raw source closure, zero `classList`, and zero `innerHTML`.
8. Phase 03 test suite passes 100% (0 failures, 0 skipped) once implemented.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v519-phase-03-popup-guide-entry-and-onboarding.test.mjs`
- **Required Verification Coverage (`node:test` + `node:assert/strict`):**
  1. **HTML & CSS contracts:** verifies `#guide-open-btn` inside `.header-actions` beside `#settings-toggle-btn`, `#guide-onboarding-banner` starts `hidden`, `#auth-error-guide-btn` inside `#auth-error-banner`, `#form-legend-guide-btn` inside `#form-legend`, `.guide-onboarding-banner[hidden]` standalone rule, and zero `prefers-color-scheme: dark` in `popup.css`.
  2. **Fresh vs returning onboarding hydration:** verifies `1` batched `storage.local.get()` call reveals `#guide-onboarding-banner` when `guideHintDismissed` is unset and keeps it hidden when `true`.
  3. **All 5 click flows:**
     - `#guide-open-btn` calls `tabs.create` with `chrome-extension://ext-id/src/guide/guide.html`, hides banner, and persists `guideHintDismissed: true`.
     - `#guide-onboarding-open-btn` calls `tabs.create` with `...#quickstart`, hides banner, and persists `guideHintDismissed: true`.
     - `#guide-onboarding-dismiss-btn` hides banner and persists `guideHintDismissed: true` with `0` `tabs.create` calls.
     - `#auth-error-guide-btn` calls `tabs.create` with `...#troubleshoot-session` without throwing when banner was dismissed.
     - `#form-legend-guide-btn` calls `tabs.create` with `...#form-codes`.
  4. **Cross-popup live sync & `pagehide` teardown:** triggering `storage.onChanged` updates `#guide-onboarding-banner.hidden`; firing `pagehide` removes the listener so subsequent events no-op.
  5. **Minimal-DOM parity & static invariants:** booting `initPopupApp()` with zero guide DOM elements succeeds cleanly; asserts `popup.js` static closure `<= 6` ES modules, `< 500 KB`, zero `classList`, zero `innerHTML`, and zero references to `guide-search.js`.
