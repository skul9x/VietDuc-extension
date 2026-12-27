# Phase 03: Dedicated Tab 1 Popup Card, Progressbar & Light-Mode UX

**Status:** ✅ Completed  
**Covers:** D1 inline `+ Lưu DS` / `✓ Đã lưu` & `Gán ngay`, D2 dedicated `#director-queue-section` card + 1-click open patient tab + active row highlight, D4 real-time `storage.onChanged` sync, Light-Mode-only CSS, WAI-ARIA progressbar, event delegation, `scrollTop` + focus preservation

---

## 1. Objective

Extract Director Level-2 (`P036, P060`) controls out of `#referral-section` into a dedicated, compact, Light-Mode clinical card (`#director-queue-section`) placed directly below `#referral-section` on Tab 1 (`#panel-discharge`), keeping legacy `#director-sign-*` IDs intact, adding real-time `chrome.storage.onChanged` synchronization, determinate `role="progressbar"`, 1-click patient tab opening, and full keyboard/focus/scroll preservation without adding any static ES module imports to `popup.js`.

---

## 2. Scope

**In Scope:**
- `extension/src/popup/popup.html`: Move `#director-sign-group` into the new `#director-queue-section` card directly below `#referral-section` and above `#form-legend`; add header badge, clear button, director signer line, inline `+ Lưu DS` button, determinate `role="progressbar"`, `role="list"` queue container, batch button, and `aria-live="polite"` status slot.
- `extension/src/popup/popup.css`: Add Light-Mode-only styles using `--his-*` tokens, `.badge-info` (`--his-status-info-bg` / `--his-status-info-text` with two-declaration `::before` marker `"› "`), scrollable `.director-queue-list` (with webkit scrollbar rules), `.is-current-patient` highlight, clickable patient open button, glyph-deduplicated per-form micro-pills, `4px` progress bar, `:disabled` readability, `:focus-visible`, standalone `[hidden]` rules, and `prefers-reduced-motion: reduce`.
- `extension/src/popup/popup.js`: Hydrate Director queue on Tab 1 (even unauthenticated), wire `storage.onChanged` with hidden-tab deferral & `pagehide` cleanup, wire `+ Lưu DS`, `Gán ngay`, `Xóa DS`, batch run, delegated remove & open-patient click handlers with `scrollTop` + focus restoration, Settings director preview live sync, and minimal-DOM parity guard for legacy tests.
- `extension/test/v518-phase-03-popup-director-queue-ui.test.mjs`: Single comprehensive UI/UX/accessibility test suite for Phase 03.

**Out of Scope:**
- Service Worker or shared domain edits (Phases 01–02).
- Legacy test updates, `extension/dist/` rebuild, or QA checklist (Phase 04).

---

## 3. Requirements

### Functional
1. **Card Structure & Compatibility (`popup.html`):**
   - Remove `#director-sign-group` from inside `#referral-section`.
   - Insert `<section id="director-queue-section" class="director-queue-section">` immediately after `</section>` of `#referral-section` and before `<details id="form-legend"`.
   - 4-tier layout inside `#director-queue-section`:
     1. **Header:** `Thủ trưởng (P036, P060)` + `<span id="director-queue-badge" class="badge badge-muted">0 BN</span>` + `<button id="director-queue-clear-btn" type="button" class="btn-link" hidden>Xóa DS</button>`.
     2. **Signer preview:** `<div id="director-queue-signer" class="director-queue-signer">Người ký: VD01207 - Vũ Văn Cường</div>` (live-synced from `savedSettings.hospitalDirectorCode` / `hospitalDirectorName`).
     3. **Current-patient strip** (preserving legacy IDs `#director-sign-group`, `#director-sign-info`, `#director-sign-btn`, `#director-sign-status` with `hidden aria-live="polite"`):
        - Shows current patient `P036/P060` status text.
        - Inline `<button id="director-queue-enqueue-btn" type="button" class="btn-link director-queue-enqueue-btn" hidden>+ Lưu DS</button>` (shows `✓ Đã lưu` and disabled when already queued; hidden when `activePatientId` is absent, clinic route, or `allAssigned`).
        - Inline compact `<button id="director-sign-btn" type="button" class="btn btn-director director-inline-sign-btn" title="Gán kí thủ trưởng (P036, P060)" aria-label="Gán kí thủ trưởng (P036, P060)" disabled>Gán ngay</button>`.
     4. **Queue list, progress bar & batch action:**
        - `<div id="director-queue-progress" class="director-queue-progress" role="progressbar" aria-label="Tiến độ gán kí Thủ trưởng" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-valuetext="0/0 bệnh nhân (0%)" hidden><div id="director-queue-progress-fill" class="director-queue-progress-fill"></div></div>`
        - `<div id="director-queue-list" class="director-queue-list" role="list" tabindex="-1"></div>`
        - `<button id="director-queue-batch-btn" type="button" class="btn btn-director director-queue-batch-btn" disabled>Gán kí Thủ trưởng tất cả (0)</button>`
        - `<div id="director-queue-batch-status" class="status-slot" role="status" aria-live="polite" aria-atomic="true" hidden></div>`
2. **Popup Behavior & State Sync (`popup.js`):**
   - **Zero new static imports:** import new constants/helpers solely from `../shared/constants.js` and `../shared/ui-helpers.js`.
   - Add `GET_DIRECTOR_L2_QUEUE_STATE`, `ADD_DIRECTOR_L2_QUEUE_ITEM`, `REMOVE_DIRECTOR_L2_QUEUE_ITEM`, and `CLEAR_DIRECTOR_L2_QUEUE` to `NON_AUTH_RPC_TYPES`.
   - **Minimal-DOM parity guard:** `hasDirectorL2QueueUiElements()` checks `Boolean(directorQueueSectionEl || directorQueueBatchBtn)`. Guard `hydrateDirectorL2QueueState()`, `syncDirectorL2QueueUI()`, and Director `storage.onChanged` handling with `hasDirectorL2QueueUiElements()` so legacy tests (`v512-phase-03`, `v515-phase-01`) emit **0** unexpected RPCs. When `false`, `#director-sign-btn` keeps `display.buttonText` (`"Gán kí thủ trưởng"`) and `#director-sign-group` stays visible; when `true`, `#director-sign-btn` displays `display.inlineButtonText` (`"Gán ngay"` / `"Đã gán"` / `"Đang gán..."`).
   - **Route visibility (Brief §3):** Keep `#director-queue-section` visible on Tab 1 across all routes (including `clinic_consultation` and non-patient routes) so clinicians can inspect and drain their persisted queue from any HIS page. Hide **only** `#director-sign-group` when `hasDirectorL2QueueUiElements() && !isInpatientPatientContext()`.
   - **Hydration:**
     - On Tab 1 startup, run `hydrateDirectorL2QueueState()` concurrently alongside `hydrateCoverSheetStatus()` and `hydrateReferralStatus()` — **even when `hasAuthToken === false` or `!activePatientId`** (outside the `hasAuthToken && activePatientId` gate used by cover-sheet/referral hydration).
     - When switching from Tab 2 to Tab 1, lazily hydrate Director queue if `!directorQueueLazyLoaded` (also regardless of `hasAuthToken` / `activePatientId`), and flush dirty queue/header/status flags accumulated while hidden.
     - Cache `patientName` and `maHoSo` from `GET_REFERRAL_STATUS` onto `referralState` and forward them in `triggerFourFormSign` and `#director-queue-enqueue-btn`.
   - **Real-Time `chrome.storage.onChanged` Sync:**
     - Include `hasDirectorL2QueueUiElements()` in the outer `storageOnChanged.addListener` registration guard AND keep Director queue `changes` handling independent of `if (!hasP205L2QueueUiElements()) return;`.
     - Watch `getDirectorL2QueueStorageKey(apiOrigin)` and `getDirectorL2BatchStateStorageKey(apiOrigin)`.
     - Defer DOM rebuilds while Tab 1 is hidden using dirty flags (`directorQueueListDirty`, `directorQueueHeaderDirty`, `directorBatchStatusDirty`).
     - When only `batchChanged` fires (no row membership/status change), update badge, progressbar (`aria-valuenow`, `aria-valuetext`, `style.width`), button text/disabled, throttled status box (skipping identical redundant writes), and row button `disabled` attributes **without** reconstructing `#director-queue-list`, preserving `scrollTop` and active keyboard focus.
     - Call `syncDirectorL2QueueUI({ renderList: false })` inside `markAuthDisconnected()`, and remove `directorQueueListClickListener` inside `cleanupPopupResources()` on `pagehide`.
   - **Event Delegation on `#director-queue-list`:**
     - Single delegated `click` listener (0 per-row closures):
       - `.director-queue-open-btn`: reads `data-patient-id`, builds URL with `buildPatientDetailWebUrl(patientId, activeWebOrigin || capturedWebOrigin || HIS_WEB_ORIGIN)`, and invokes `tabs?.create?.({ url })` only when URL is non-null.
       - `.director-queue-remove-btn`: reads `data-patient-id`, remembers removed row index, sends `REMOVE_DIRECTOR_L2_QUEUE_ITEM`, re-renders, and calls `focusAfterDirectorRowRemoval(removedIndex)` with exact non-disabled fallback order:
         1. Remaining remove button at `Math.min(removedIndex, remainingButtons.length - 1)`.
         2. Else `#director-queue-enqueue-btn` if visible and enabled.
         3. Else `#director-sign-btn` if visible and enabled.
         4. Else `#director-queue-list` (`tabindex="-1"`). (Never target `#director-queue-batch-btn` when empty because it is `disabled`.)
   - **Action Wiring:**
     - `#director-queue-enqueue-btn`: disabled while `directorBatchBusy || directorL2BatchState.running`; sends `ADD_DIRECTOR_L2_QUEUE_ITEM` with `{ nbDotDieuTriId: activePatientId, formsSnapshot: buildDirectorFormsSnapshot(referralState.directorTwoForms), patientName: referralState.patientName ?? null, maHoSo: referralState.maHoSo ?? null }`, displays concise status, and updates button to `✓ Đã lưu`.
     - `#director-sign-btn`: disabled while `directorBatchBusy || directorL2BatchState.running` in addition to existing `directorDisplay.disabled` / context checks.
     - `#director-queue-clear-btn`: sends `CLEAR_DIRECTOR_L2_QUEUE` (disabled while running).
     - `#director-queue-batch-btn`: sends `RUN_DIRECTOR_L2_BATCH_SIGN` with `{ settings: { ...savedSettings } }`, handles `401` via `markAuthDisconnected()`, updates queue/batch state & status slot, and refreshes `hydrateReferralStatus()` if `activePatientId` was part of the batch snapshot.
   - **Live Director Signer Preview:** Update `#director-queue-signer` inside `syncDirectorUI()` (which also runs from `syncSettingsUI()` when Settings change).
   - **Active Patient Row Sync:** Re-render `.is-current-patient` styling cleanly when `activePatientId` resolves.

### Non-Functional
- **Light-Mode-Only (`v5.17` D3):** Zero `@media (prefers-color-scheme: dark)` in `popup.css`.
- **Accessibility:** Determinate `role="progressbar"` updates `aria-valuenow` + `aria-valuetext` and never steals focus; `#director-queue-batch-status` carries `role="status" aria-live="polite" aria-atomic="true"` and skips identical redundant writes; `aria-busy="true"` on `#director-sign-btn` and `#director-queue-batch-btn` during RPCs; `:focus-visible` `2px` ring on `.director-queue-open-btn`, `.director-queue-remove-btn`, and `.director-queue-list`; `@media (prefers-reduced-motion: reduce)` disables progress width animation; non-color-only two-declaration CSS `::before` markers on `.badge-ok`, `.badge-warn`, `.badge-error`, and `.badge-info` (`✓`, `•`, `!`, `›`) without duplicating glyphs in pill text.
- **Safety & Bundle Invariants:** Zero `innerHTML` and zero `classList` in `popup.js`; static closure stays `<= 6` ES modules and `< 500 KB`.
- **Legacy CSS Preservation:** Do not alter existing standalone `[hidden]` rules, `.preop-cement-group` dashed border, or selectors checked by `v51`–`v517` suites.

---

## 4. How to Implement

1. Edit `extension/src/popup/popup.html`:
   - Remove `<div id="director-sign-group">...</div>` from `#referral-section`.
   - Insert `<section id="director-queue-section" class="director-queue-section">` directly between `#referral-section` and `#form-legend` with the exact IDs, classes, `role`, `aria-*`, and `hidden` attributes specified in Section 3.
2. Edit `extension/src/popup/popup.css`:
   - Define `.badge-info` (`background: var(--his-status-info-bg); color: var(--his-status-info-text);`) with two-declaration `::before` (`content: "› "; content: "› " / "";`) for WCAG AA contrast (`>= 4.5:1`) on `"sẵn sàng"` pills.
   - Preserve existing `.director-sign-group`, `.director-sign-info`, and `.btn-director` rules (asserted by `v512-phase-03` Test 5), scoping compact inline sizing to `.btn-director.director-inline-sign-btn`.
   - Add `.director-queue-section` card styling matching `.referral-section` (white elevated card, `--his-border`, `--his-radius-card`, `--his-shadow-card`, `gap: var(--his-gap-sm)`).
   - Style `.director-queue-header`, `.director-queue-signer`, compact `.director-sign-group` current-patient row, `.director-queue-inline-actions`, `.btn-director.director-inline-sign-btn`, `.director-queue-enqueue-btn` (with `.is-queued` emerald state).
   - Style `.director-queue-list` (`max-height: 168px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--his-border-strong) transparent;`) and add `.director-queue-list::-webkit-scrollbar`, `::-webkit-scrollbar-track`, and `::-webkit-scrollbar-thumb` alongside `.p205-l2-queue-list`.
   - Style `.director-queue-row`, `.director-queue-row.is-current-patient` (`border-left: 3px solid var(--his-cover); background: #f8fafc;`), `.director-queue-open-btn` (text-like clickable button with hover underline and trailing `↗` cue), `.director-queue-pills`, `.director-form-pill` (without duplicating CSS `::before` markers), and `.director-queue-remove-btn`.
   - Add `.director-queue-open-btn:focus-visible`, `.director-queue-remove-btn:focus-visible`, and `.director-queue-list:focus-visible` to the `:focus-visible` outline group.
   - Style `.director-queue-progress` (`height: 4px; background: var(--his-surface-muted); border-radius: var(--his-radius-pill); overflow: hidden;`) + `.director-queue-progress-fill` (`transition: width 160ms ease;`), with `transition: none;` inside `@media (prefers-reduced-motion: reduce)`.
   - Add standalone `[hidden]` rules for `.director-queue-section[hidden]`, `.director-sign-group[hidden]`, `.director-queue-progress[hidden]`, `.director-queue-enqueue-btn[hidden]`, and `.director-queue-clear-btn[hidden]`.
3. Edit `extension/src/popup/popup.js`:
   - Import the new Director L2 constants and pure helpers from `../shared/constants.js` and `../shared/ui-helpers.js`.
   - Grab the new `#director-queue-*` elements, add `directorL2Queue`, `directorL2BatchState`, `directorQueueLoading`, `directorQueueLazyLoaded`, `directorQueueHeaderDirty`, `directorQueueListDirty`, `directorBatchStatusDirty`, and `directorBatchBusy` state variables.
   - Add `renderDirectorL2BatchStatus` (skipping redundant identical writes), `renderDirectorL2QueueList` (using `DocumentFragment` + `replaceChildren` + `scrollTop` preservation + focused `data-patient-id` / button role restoration), `syncDirectorL2QueueRowControls`, `syncDirectorL2QueueUI` (guarded by `hasDirectorL2QueueUiElements()`, updating `aria-valuenow` + `aria-valuetext`), `hydrateDirectorL2QueueState` (guarded by `hasDirectorL2QueueUiElements()`), and `focusAfterDirectorRowRemoval` (adjacent row -> `#director-queue-enqueue-btn` -> `#director-sign-btn` -> `#director-queue-list[tabindex="-1"]`).
   - Attach single delegated `click` listener on `directorQueueListEl` handling `.director-queue-open-btn` and `.director-queue-remove-btn`, and remove it in `cleanupPopupResources()` on `pagehide`.
   - Attach click listeners on `directorQueueEnqueueBtn`, `directorQueueClearBtn`, and `directorQueueBatchBtn`.
   - Cache `patientName` and `maHoSo` from `GET_REFERRAL_STATUS` onto `referralState` and forward them in `triggerFourFormSign` and `#director-queue-enqueue-btn`.
   - Update `syncDirectorUI()` to hide only `#director-sign-group` when `hasDirectorL2QueueUiElements() && !isInpatientPatientContext()`, sync `#director-queue-signer`, `#director-queue-enqueue-btn` (including `✓ Đã lưu` state when `activePatientId` is in `directorL2Queue` and disabling while batch is running), and `#director-sign-btn` (disabling while batch is running and switching between `inlineButtonText` vs `buttonText` via `hasDirectorL2QueueUiElements()`).
   - Call `syncDirectorL2QueueUI({ renderList: false })` inside `markAuthDisconnected()`.
   - Update `onLocalStorageChanged` (including `hasDirectorL2QueueUiElements()` in outer registration guard and keeping Director branch independent of `if (!hasP205L2QueueUiElements()) return;`), `ariaTabs` `onSelect("discharge")` (hydrating Director queue even when unauthenticated / non-patient), and Tab 1 startup hydration.
   - Ensure `isDischargeTabActive()` gates hidden-tab queue rendering cleanly.

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Modify | `extension/src/popup/popup.html` | Extract `#director-sign-group` into `#director-queue-section` card below `#referral-section` |
| Modify | `extension/src/popup/popup.css` | Add Light-Mode styles, scrollable queue list, active highlight, pills, `4px` progressbar, `[hidden]` & reduced-motion rules |
| Modify | `extension/src/popup/popup.js` | Wire queue hydration, `storage.onChanged`, delegated open/remove, `+ Lưu DS`, `Gán ngay`, batch run, Settings signer preview, focus/scroll preservation |
| Create | `extension/test/v518-phase-03-popup-director-queue-ui.test.mjs` | Single comprehensive UI/UX/accessibility verification suite for Phase 03 |

---

## 6. Dependencies

- Phase 01 completed (constants, sanitizers, URL builder, view-models).
- Phase 02 completed (Service Worker handlers for all 5 `DIRECTOR_L2` RPCs and auto-enqueue).
- Blocks Phase 04 reconciliation and bundle build.

---

## 7. Constraints

- Zero new static ES imports in `popup.js` (`<= 6` static ES modules, `< 500 KB` raw closure).
- Zero `innerHTML` and zero `classList` anywhere in `popup.js` (safe with Node DOM stubs).
- Zero `@media (prefers-color-scheme: dark)` in `popup.css`.
- Keep all legacy IDs (`#director-sign-group`, `#director-sign-info`, `#director-sign-btn`, `#director-sign-status`) present and functioning in minimal-DOM stubs.
- Never add `"tabs"` permission to `manifest.json`.

---

## 8. Acceptance Criteria

1. `#director-queue-section` sits directly below `#referral-section` and above `#form-legend` in `#panel-discharge`, and `#referral-section` no longer contains `#director-sign-group`.
2. Persisted queue displays on Tab 1 even when `hasAuthToken === false` or on non-patient / `clinic_consultation` routes (while `#director-sign-group` hides when `!isInpatientPatientContext()`), with batch button disabled when unauthenticated and clear Vietnamese status.
3. `#director-queue-signer` live-updates immediately when `hospitalDirectorCode` / `hospitalDirectorName` changes in Settings.
4. `+ Lưu DS` queues the active patient and transitions to `✓ Đã lưu`; clicking a queued row's patient name opens `{activeWebOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{patientId}` via `tabs.create`; `Gán ngay` signs the active patient immediately (carrying `title`/`aria-label="Gán kí thủ trưởng (P036, P060)"`) while minimal-DOM stubs without `#director-queue-section` retain legacy `"Gán kí thủ trưởng"` text and emit 0 unexpected queue RPCs.
5. `storage.onChanged` updates the `4px` `role="progressbar"` (`aria-valuenow`, `aria-valuetext`, fill width), header badge, and button text **without** resetting `scrollTop` or losing focus when rows don't change (and preserves focused row button across row re-renders); hidden-tab updates defer until Tab 1 activates; `pagehide` removes listeners cleanly.
6. Removing a row via the delegated click handler restores keyboard focus to an adjacent row remove button, then `#director-queue-enqueue-btn`, then `#director-sign-btn`, or `#director-queue-list[tabindex="-1"]` when empty (never a disabled `#director-queue-batch-btn`).

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v518-phase-03-popup-director-queue-ui.test.mjs`
- **Required Verification Coverage (`node:test` + `node:assert/strict`):**
  1. `popup.html` placement check (`#director-queue-section` after `#referral-section`, before `#form-legend`; `#director-sign-*` inside `#director-queue-section`; `#director-sign-btn` `title`/`aria-label="Gán kí thủ trưởng (P036, P060)"`; exact `role="progressbar"` + `aria-valuetext`, `role="list"` + `tabindex="-1"`, `aria-live="polite"` + `aria-atomic="true"`, `hidden` defaults).
  2. `popup.css` checks (zero `prefers-color-scheme: dark`, `.badge-info` + two-declaration `::before` markers on `ok`/`warn`/`error`/`info`, preserved `.director-sign-group`/`.director-sign-info`/`.btn-director`, standalone `[hidden]` rules incl. `.director-sign-group[hidden]`, `.director-queue-list` `max-height: 168px` / `overscroll-behavior: contain` / webkit scrollbar rules, `prefers-reduced-motion: reduce` disabling progressbar transition, `.is-current-patient`, `:focus-visible` outlines on open/remove/list, legible `:disabled`).
  3. Tab 1 startup hydration (including unauthenticated persisted queue display & non-patient / `clinic_consultation` route keeping `#director-queue-section` visible while hiding `#director-sign-group`), Settings director signer live sync, and Tab 2 -> Tab 1 lazy hydration (even unauthenticated).
  4. `+ Lưu DS` -> `✓ Đã lưu` state transition (forwarding cached `patientName`/`maHoSo`), `Gán ngay` inline signing + `aria-busy`, batch-running disable lock on inline buttons, and minimal-DOM legacy compatibility (`hasDirectorL2QueueUiElements() === false`, 0 unexpected queue RPCs).
  5. Delegated click on `.director-queue-open-btn` (`tabs.create` URL for both LAN and `https://his.vduh.org`, rejecting invalid origins) and `.director-queue-remove-btn` (RPC payload + focus fallback chain: adjacent row -> `#director-queue-enqueue-btn` -> `#director-sign-btn` -> `#director-queue-list`).
  6. `storage.onChanged` live progressbar (`aria-valuenow` + `aria-valuetext`)/header update without wiping `scrollTop` or focus (including independent registration when P205 queue UI is absent), hidden-tab dirty deferral, `RUN_DIRECTOR_L2_BATCH_SIGN` settings forwarding & `401` disconnect handling, `Xóa DS`, and `pagehide` listener teardown (incl. `directorQueueListClickListener`).
  7. Static invariants on `popup.js`: `<= 6` static ES module imports, `< 500 KB` raw closure, zero `innerHTML`, zero `classList`.
