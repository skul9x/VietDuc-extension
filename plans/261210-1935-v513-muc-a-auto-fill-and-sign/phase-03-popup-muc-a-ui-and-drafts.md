# Phase 03: Compact Popup Mục A UI/UX, Auto-Grow Form, Smart Derived Reason & Debounced LRU Draft Persistence

**Status:** ✅ Completed  
**Dependencies:** Phase 01 (`extension/src/shared/constants.js`, `extension/src/shared/ui-helpers.js`), Phase 02 (`MESSAGE_TYPES.AUTO_FILL_AND_SIGN_MUC_A`, `MESSAGE_TYPES.MUC_A_PROGRESS_UPDATED`)  
**Single Verification Test:** `extension/test/v513-phase-03-popup-muc-a-ui-and-drafts.test.mjs`

---

## 1. Objective

Redesign `#muc-a-section` in `extension/src/popup/popup.html`, `extension/src/popup/popup.css`, and `extension/src/popup/popup.js` with the finalized compact progressive-disclosure UI/UX: remove the duplicate sub-badge, auto-collapse the form when `P123` is signed, render an auto-growing `2. Bệnh ngoại khoa:` textarea (`field-sizing: content`) with `Ctrl+Enter`, a smart derived `I. Lý do vào viện:` field (hidden when empty, `↺ Tự tách`/`Esc` override revert, `>80`/`>100` char counter), a single-row indigo `Làm mục A` (`--his-cover`) + `Mở ↗` action bar, live multi-step phase updates, inline vitals summary feedback, and debounced LRU-50 `chrome.storage.local` draft persistence with unload flush.

---

## 2. Scope

**In Scope:**
- `extension/src/popup/popup.html` (`#muc-a-section` compact markup)
- `extension/src/popup/popup.css` (auto-grow textarea, smart derived input states, indigo action row, progressive-disclosure hiding)
- `extension/src/popup/popup.js` (DOM bindings, draft debounce/flush/LRU manager, input/override/shortcut handlers, `AUTO_FILL_AND_SIGN_MUC_A` action, `MUC_A_PROGRESS_UPDATED` listener, resource cleanup)
- `extension/test/v513-phase-03-popup-muc-a-ui-and-drafts.test.mjs`

**Out of Scope:**
- Presets/quick-phrase buttons and `<details>` preview sections (explicitly excluded by Brief)
- Modifying Phase 01 domain or Phase 02 background service
- Anonymized `Muc-A-HC/` fixtures, legacy test suite updates, and `esbuild` bundle (Phase 04)

---

## 3. Requirements

### Functional
1. **`extension/src/popup/popup.html` (`#muc-a-section`):**
   - Remove `<div class="muc-a-subbadges"><span id="muc-a-subbadge">...</span></div>`.
   - Keep header (`Mục A [HC]`, `#muc-a-badge`, `#muc-a-check-btn`) and compact `#muc-a-info`.
   - Add `<div id="muc-a-form-body" class="muc-a-form-body" hidden>`:
     - Label row with `2. Bệnh ngoại khoa:`, `<span id="muc-a-draft-status" class="muc-a-micro-status" hidden>Đã lưu nháp</span>`, and `<button id="muc-a-clear-btn" type="button" class="btn-link muc-a-inline-btn" hidden>Xóa</button>`.
     - `<textarea id="muc-a-ngoai-khoa-input" class="muc-a-textarea" rows="3" placeholder="Nhập khám bệnh ngoại khoa (vd: Đau vùng cổ gáy, đau tăng khi vận động...)"></textarea>`.
     - `<div id="muc-a-reason-group" class="muc-a-reason-group" hidden>`:
       - Label row with `I. Lý do vào viện:`, `<span id="muc-a-reason-mode" class="muc-a-micro-status">(Tự tách)</span>`, `<button id="muc-a-reason-reset-btn" type="button" class="btn-link muc-a-inline-btn" hidden>↺ Tự tách</button>`, and `<span id="muc-a-reason-counter" class="muc-a-reason-counter" hidden>0/100</span>`.
       - `<input id="muc-a-reason-input" type="text" class="text-input muc-a-reason-input" />`.
     - `<div class="helper-label">Sẽ tự điền sinh hiệu &amp; mặc định rồi gán ký P123</div>`.
   - Replace standalone open button with `<div id="muc-a-actions" class="muc-a-actions">`:
     - `<button id="muc-a-run-btn" type="button" class="btn btn-cover muc-a-run-btn" hidden disabled>Làm mục A</button>`
     - `<button id="muc-a-open-btn" type="button" class="btn btn-secondary muc-a-open-btn" disabled>Mở Mục A [HC]</button>`
   - Add `<div id="muc-a-action-status" class="status-slot" role="status" aria-live="polite" hidden></div>`.

2. **`extension/src/popup/popup.css`:**
   - Remove `.muc-a-subbadges`.
   - Ensure `[hidden]` display-none selectors cover `.muc-a-form-body[hidden]`, `.muc-a-reason-group[hidden]`, `.muc-a-micro-status[hidden]`, `.muc-a-inline-btn[hidden]`, `.muc-a-reason-counter[hidden]` (alongside existing `.btn[hidden]` and `.status-slot[hidden]`).
   - Include `.muc-a-textarea:focus-visible` in the shared focus-visible outline selector (`2px solid var(--his-primary)`).
   - Style `.muc-a-textarea`: `width: 100%; field-sizing: content; min-block-size: 3lh; max-block-size: 8lh; resize: none; font: inherit; font-size: 12px; line-height: 1.4; padding: 6px 8px; border: 1px solid var(--his-border-strong); border-radius: var(--his-radius-sm); background: var(--his-bg); color: var(--his-text);`.
   - Style `.muc-a-reason-input`: muted auto-sync background `var(--his-surface-muted)`, switching to white `var(--his-bg)` + `border-color: var(--his-primary)` when `.is-overridden`, and error border/text when `.is-over-limit` (`> 100` chars).
   - Style `.muc-a-actions` (`display: flex; gap: var(--his-gap-sm);`), `.muc-a-run-btn` (`flex: 1; background: var(--his-cover); color: #ffffff;` + `:hover:not(:disabled)` `var(--his-cover-hover)`), `.muc-a-open-btn.is-compact` (`flex: 0 0 auto; width: auto; padding-inline: 10px; white-space: nowrap;`), and full-width `.muc-a-open-btn` when not compact.

3. **`extension/src/popup/popup.js`:**
   - **Pure Bundle-Splitting Imports:** Import `MUC_A_*` constants from `../shared/constants.js`, `isExtensionContextValid` from `../shared/discharge-settings.js`, and lightweight Mục A helpers (`extractReasonFromNgoaiKhoa`, `getMucADraftFromMap`, `upsertMucADraftMap`, `removeMucADraftFromMap`) from `../shared/ui-helpers.js` (**never** importing `../shared/muc-a-domain.js`), keeping `popup.js` at `7` static modules (`<= 8` invariant in `v510-phase-02`).
   - Remove `mucASubBadgeEl` reference; bind new elements (`mucAFormBodyEl`, `mucANgoaiKhoaInput`, `mucADraftStatusEl`, `mucAClearBtn`, `mucAReasonGroupEl`, `mucAReasonModeEl`, `mucAReasonResetBtn`, `mucAReasonCounterEl`, `mucAReasonInput`, `mucARunBtn`, `mucAActionStatusEl`).
   - **DOM Mock Compatibility:** Always toggle element state classes via `el.className = ...` (e.g., `"text-input muc-a-reason-input is-overridden"`, `"btn btn-secondary muc-a-open-btn is-compact"`) — **never** call `el.classList.*` — so legacy minimal DOM mocks in `v510-phase-02`, `v52-phase-03`, and `v53-phase-03` work without crashing.
   - **Draft Persistence (using existing `initPopupApp` `storage` parameter, guarded by `isExtensionContextValid(runtime)`):**
     - Do **not** change `loadPopupLocalPreferences()` startup keys (`[STORAGE_KEYS.DISCHARGE_SETTINGS, STORAGE_KEYS.FORM_LEGEND_OPEN]`).
     - Lazily call `hydrateMucADraft(patientId)` only when `activePatientId` is resolved (including after async `ensureActivePatientId()` on consultation detail routes) AND `mucANgoaiKhoaInput` exists in DOM, tracking `hydratedMucADraftPatientId` so active typing is never clobbered and non-patient startup stays at 1 `storage.local.get` call.
     - Debounce edits (`MUC_A_DRAFT_DEBOUNCE_MS = 400ms`) via `upsertMucADraftMap(..., MUC_A_DRAFT_MAX_ENTRIES = 50)` under `STORAGE_KEYS.MUC_A_DRAFTS`.
     - Do **not** register a second `pagehide` listener on `win` (preserving `win.getListenerCount("pagehide") === 1`): call `flushMucADraftSave()` inside the existing `cleanupPopupResources()` (already bound to `win` `pagehide`) and register/unregister `visibilitychange` via optional chaining (`doc?.addEventListener?.("visibilitychange", ...)` / `doc?.removeEventListener?.("visibilitychange", ...)`).
   - **Input & Shortcut Handlers:**
     - `mucANgoaiKhoaInput` `input`: updates `mucADraftNgoaiKhoa`; if `val.trim() === ""`, also resets `mucADraftReasonOverride = null` and `mucAReasonInput.value = ""` so `#muc-a-reason-group` hides and the draft is cleanly removed from `chrome.storage.local`; otherwise if `mucADraftReasonOverride === null`, sets `mucAReasonInput.value = extractReasonFromNgoaiKhoa(val)`; marks `mucADraftDirty = true`; schedules debounced draft save; updates UI via `syncMucAUI()`.
     - `mucANgoaiKhoaInput` & `mucAReasonInput` `keydown`: `Ctrl+Enter` / `Cmd+Enter` triggers `runAutoFillAndSignMucA()` if `canSubmit`.
     - `mucAReasonInput` `input`: sets `mucADraftReasonOverride = mucAReasonInput.value` (updates `className` with `is-overridden`); marks `mucADraftDirty = true`; schedules debounced draft save; updates counter & `syncMucAUI()`.
     - `mucAReasonInput` `keydown` (`Escape`) and `mucAReasonResetBtn` `click`: clears `mucADraftReasonOverride = null`, restores derived `extractReasonFromNgoaiKhoa(mucADraftNgoaiKhoa)`, schedules/saves draft, updates UI.
     - `mucAClearBtn` `click`: clears both inputs, sets `mucADraftReasonOverride = null`, removes patient draft from `storage`, updates UI.
   - **Primary Action `runAutoFillAndSignMucA()`:**
     - Guards on `activePatientId`, `!mucABusy`, `display.canSubmit` (including non-empty `ngoaiKhoa`, `resolvedReason.length <= MUC_A_REASON_MAX_LENGTH`, and `!coverSheetMucAData?.signed`).
     - Sets `mucABusy = true`, `mucAPhase = MUC_A_PHASES.SAVING`, renders info status via `renderMucAActionStatus("info", ...)` (backed by `renderStatusBox(mucAActionStatusEl, type, message)`), and sends `MESSAGE_TYPES.AUTO_FILL_AND_SIGN_MUC_A` with `{ nbDotDieuTriId: activePatientId, ngoaiKhoa, reasonOverride }`.
     - Handles `res?.ok`: updates `coverSheetMucAData = res.data.mucA`, removes patient draft from `storage`, collapses form via `syncMucAUI()`, and renders success status including `res.data.vitalsSummary` (`✓ Đã lưu & gán ký P123 (...)`).
     - Handles `res?.partial`: updates `coverSheetMucAData`, keeps user text and form open so clinician can retry, renders warning status.
     - Handles `NO_TOKEN` / `UNAUTHORIZED` / `INVALID_TOKEN`: calls `markAuthDisconnected()` and displays reconnect guidance.
     - Handles `ALREADY_SIGNED`: updates `coverSheetMucAData` (signed), collapses form, displays info/warning status.
   - **Live Progress Listener & Cleanup:**
     - Subscribe `mucAProgressMessageListener` on `runtime.onMessage`: filters by `message.type === MESSAGE_TYPES.MUC_A_PROGRESS_UPDATED`, matching `apiOrigin` + `activePatientId`, updates `mucAPhase` and calls `syncMucAUI()`, and **returns `false` synchronously**.
     - Unregister `doc?.removeEventListener?.("visibilitychange", ...)`, `mucAProgressMessageListener`, and flush/clear `mucADraftTimer` inside `cleanupPopupResources()`.

### Non-Functional
- Zero `innerHTML`, `eval`, or `new Function` anywhere in `popup.js`.
- All status updates rendered via `textContent` inside `role="status" aria-live="polite"`.
- Maintain smooth popup ergonomics within `392px × 580px` dimensions.

---

## 4. How to Implement

1. **Edit `extension/src/popup/popup.html`:** Update `#muc-a-section` markup removing `#muc-a-subbadge` and adding `#muc-a-form-body` (with helper note), `#muc-a-actions`, `#muc-a-run-btn`, and `#muc-a-action-status`.
2. **Edit `extension/src/popup/popup.css`:** Remove `.muc-a-subbadges` and add styles for `.muc-a-form-body`, `[hidden]` elements, `.muc-a-textarea` (`field-sizing: content` + `:focus-visible`), `.muc-a-reason-*`, `.muc-a-actions`, `.muc-a-run-btn` (`--his-cover`), and `.muc-a-open-btn.is-compact`.
3. **Edit `extension/src/popup/popup.js`:** Import `MUC_A_*` constants from `constants.js`, `isExtensionContextValid` from `discharge-settings.js`, and pure helpers (`extractReasonFromNgoaiKhoa`, `*MucADraft*`) from `ui-helpers.js` (NOT `muc-a-domain.js`); implement draft persistence using the existing `storage` param (`hydrateMucADraft`, `scheduleMucADraftSave`, `flushMucADraftSave`, `clearMucADraft`), `className`-only `syncMucAUI()` integration, `runAutoFillAndSignMucA()`, `MUC_A_PROGRESS_UPDATED` listener, and single-`pagehide` `cleanupPopupResources()` hooks.
4. **Create `extension/test/v513-phase-03-popup-muc-a-ui-and-drafts.test.mjs`** covering all test cases in Section 9.

---

## 5. Files to Create/Modify

- **Modify:** `extension/src/popup/popup.html`
- **Modify:** `extension/src/popup/popup.css`
- **Modify:** `extension/src/popup/popup.js`
- **Create:** `extension/test/v513-phase-03-popup-muc-a-ui-and-drafts.test.mjs`

---

## 6. Dependencies

- Phase 01 (`extension/src/shared/constants.js`, `extension/src/shared/ui-helpers.js`)
- Phase 02 (`MESSAGE_TYPES.AUTO_FILL_AND_SIGN_MUC_A`, `MESSAGE_TYPES.MUC_A_PROGRESS_UPDATED`)

---

## 7. Constraints

- Do **not** import `muc-a-domain.js` or any other `*-domain.js` payload builder into `popup.js` (keep `popup.js` at `<= 8` static modules per `v510-phase-02`).
- Do **not** alter `loadPopupLocalPreferences()` startup keys or register a second `pagehide` listener on `win` (keep 1 `storage.local.get` on non-patient startup and 1 `pagehide` listener).
- Do **not** use `el.classList.*` or non-optional `doc.addEventListener` calls in `popup.js` (preserve minimal DOM mock compatibility).
- Do **not** add preset buttons or `<details>` preview sections inside `#muc-a-section`.
- Do **not** trigger `window.alert()`, `window.confirm()`, or `innerHTML`.
- Ensure `runtime.onMessage` listener for `MUC_A_PROGRESS_UPDATED` returns `false` synchronously.
- Ensure `muc-a-draft` storage writes never fire synchronously on every keystroke (must debounce at `400ms` and flush on `visibilitychange` hidden / `cleanupPopupResources`).

---

## 8. Acceptance Criteria

- [x] `#muc-a-subbadge` and `.muc-a-subbadges` are removed; header badge (`"Chưa ký"` / `"Đã ký"`) and compact `#muc-a-info` display cleanly.
- [x] Form auto-collapses when `P123` is signed and expands when unsigned; `I. Lý do vào viện:` stays hidden while textarea is empty, and clearing textarea to blank resets any manual override and removes the draft.
- [x] Typing in `2. Bệnh ngoại khoa:` derives `I. Lý do vào viện:` automatically until manually edited; `↺ Tự tách` and `Escape` revert to auto-sync; `>80`/`>100` char counter renders accurately and disables `Làm mục A` above `100` chars.
- [x] Drafts for both `ngoaiKhoa` and `lyDoOverride` persist per `patientId` in `storage` (`chrome.storage.local`, 400ms debounce, immediate flush on `visibilitychange` hidden / single `pagehide` `cleanupPopupResources`, LRU-50 cap) and clear on success or `Xóa`.
- [x] Clicking `Làm mục A` or pressing `Ctrl+Enter` updates phase text from `MUC_A_PROGRESS_UPDATED`, displays inline vitals summary on success, preserves text on partial failure, and disconnects auth on `401` (`NO_TOKEN` / `UNAUTHORIZED` / `INVALID_TOKEN`).
- [x] `popup.js` imports lightweight Mục A helpers only from `ui-helpers.js` (`<= 8` static modules) and uses `className` only.
- [x] `node --import ./extension/test/setup.mjs --test extension/test/v513-phase-03-popup-muc-a-ui-and-drafts.test.mjs` passes 100% (0 failures, 0 skipped).

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v513-phase-03-popup-muc-a-ui-and-drafts.test.mjs`

Concrete test cases:
1. **HTML & CSS Contract Audit:** Verifies `#muc-a-subbadge` removal, presence of `#muc-a-form-body`, `#muc-a-ngoai-khoa-input`, `#muc-a-reason-input`, `#muc-a-run-btn` (`.btn-cover`), `#muc-a-open-btn`, `#muc-a-action-status`, helper label, `field-sizing: content` and `[hidden]` rules in `popup.css`, `--his-cover` styling on `.muc-a-run-btn`, absence of presets/`<details>`, and `popup.js` importing from `ui-helpers.js` (zero `muc-a-domain.js` import, zero `classList`).
2. **Progressive Disclosure & Signed Collapse:** Simulates signed vs unsigned `GET_COVER_SHEET_STATUS` hydration; verifies `#muc-a-form-body` and `#muc-a-run-btn` are hidden when signed (`#muc-a-open-btn` shows `"Mở Mục A [HC]"`), visible when unsigned (`#muc-a-open-btn` shows `"Mở ↗"`), and `#muc-a-reason-group` stays hidden until `ngoaiKhoa` is non-empty.
3. **Smart Derived Reason Lifecycle (`Auto-Sync` → `Override` → `Revert` → `Counter` → `Blank Reset`):** Tests typing triggers auto-extraction, editing reason marks `is-overridden` and stops overwriting on further textarea typing, clearing textarea to blank resets override and hides `#muc-a-reason-group`, clicking `#muc-a-reason-reset-btn` or pressing `Escape` reverts to derived text, and lengths `81` and `101` toggle `#muc-a-reason-counter`, `is-over-limit`, and `mucARunBtn.disabled`.
4. **Debounced Draft Persistence, Unload Flush & Patient Isolation:** Tests `400ms` debounce coalescing multiple keystrokes into one `storage.set`, `visibilitychange` (`hidden`) and `pagehide` (`cleanupPopupResources`) immediate flush (with `win.getListenerCount("pagehide") === 1`), restoring separate drafts when switching patients (including async `ensureActivePatientId()` resolution), and clearing only the current patient's draft on `Xóa` or submit success.
5. **Submit Action (`Click` & `Ctrl+Enter`), Live Progress, Vitals Summary & Partial/Auth Errors:** Tests `MUC_A_PROGRESS_UPDATED` button label transitions (`SAVING` → `SIGNING` → `VERIFYING`), success collapse + inline vitals summary, partial failure preserving form text, and `401` / `INVALID_TOKEN` auth disconnect banner.
6. **MV3 Listener Hygiene & Cleanup:** Verifies `MUC_A_PROGRESS_UPDATED` listener returns `false` synchronously, ignores mismatched `patientId`/`apiOrigin`, and `cleanupPopupResources()` removes listeners (`visibilitychange`, `onMessage`) and clears/flushes pending debounce timers.

---
Next Phase: [phase-04-fixtures-reconciliation-e2e-bundle-and-qa.md](./phase-04-fixtures-reconciliation-e2e-bundle-and-qa.md)
