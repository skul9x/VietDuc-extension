# Phase 03: Popup P205 Level-2 Queue Panel, Batch Controls & Clinic Consultation UX

**Status:** ✅ Completed  
**Dependencies:** Phase 01 (`ui-helpers.js`, `url-parser.js`, `constants.js`) & Phase 02 (`his-api-service.js`, `consultation-service.js`)  
**Single Verification Test:** `extension/test/v514-phase-03-popup-p205-l2-queue-and-clinic-ui.test.mjs`

---

## 1. Objective

Integrate the `v5.14` user experience into `extension/src/popup/` while strictly preserving `v5.10`'s bundle-splitting, startup-RPC, and minimal-DOM invariants:
1. **P205 Level-2 Queue Panel & Batch Controls:** Add a compact queue panel (`#p205-l2-queue-panel`) inside `#consultation-extract-section` showing pending Level-2 patients, target `CHỦ TỌA`, live item statuses (`Chờ`, `Chờ ký số C1`, `Lỗi`), per-row delete (`×`), clear-all (`Xóa DS`), inline `+ Lưu DS chờ C2` for existing Level-1 records, and a **`Gán ký Chủ tọa tất cả (N)`** button runnable from **any HIS page** (including patient list pages).
2. **Clinic Consultation UX (`/kham-benh/...`):** Auto-activate the `Hội chẩn` tab on `routeType === "clinic_consultation"`, enable Consultation Autofill & P205 signing, keep inpatient-only Discharge Autofill disabled, and skip inpatient-only background RPCs.

---

## 2. Scope

**In Scope:**
- `extension/src/popup/popup.html`: add `#consult-extract-enqueue-btn` and `#p205-l2-queue-panel` (`#p205-l2-queue-badge`, `#p205-l2-queue-clear-btn`, `#p205-l2-batch-btn`, `#p205-l2-batch-status`, `#p205-l2-queue-list`).
- `extension/src/popup/popup.css`: compact styling for `.p205-l2-queue-panel`, `.p205-l2-queue-list`, `.p205-l2-row`, `.p205-l2-row-meta`, `.p205-l2-remove-btn`, `.p205-l2-batch-btn`.
- `extension/src/popup/popup.js`: wire clinic route UX, queue hydration & `chrome.storage.onChanged` live progress sync, `+ Lưu DS chờ C2`, per-row remove, clear-all, and batch execution.
- `extension/test/v514-phase-03-popup-p205-l2-queue-and-clinic-ui.test.mjs`.

**Out of Scope:**
- Shared domain or background service changes (Phases 01–02).
- Fixtures, `.gitignore`, legacy test reconciliation, `esbuild` bundle, and QA checklist (Phase 04).

---

## 3. Requirements

### Functional
1. **Popup HTML Structure (`extension/src/popup/popup.html`):**
   - Inside `#consultation-extract-section .header-badge-group`: add compact `<button id="consult-extract-enqueue-btn" type="button" class="btn-link" hidden>+ Lưu DS</button>`.
   - At the bottom of `#consultation-extract-section`: add `<div id="p205-l2-queue-panel" class="p205-l2-queue-panel">` containing:
     - Header row: title `DS chờ ký Chủ tọa (P205 C2)`, `<span id="p205-l2-queue-badge" class="badge badge-muted">0 BN</span>`, `<button id="p205-l2-queue-clear-btn" type="button" class="btn-link" hidden>Xóa DS</button>`.
     - Scrollable list container: `<div id="p205-l2-queue-list" class="p205-l2-queue-list" role="list"></div>`.
     - Action button: `<button id="p205-l2-batch-btn" type="button" class="btn btn-cover p205-l2-batch-btn" disabled>Gán ký Chủ tọa tất cả (0)</button>`.
     - Live status slot: `<div id="p205-l2-batch-status" class="status-slot" role="status" aria-live="polite" hidden></div>`.

2. **Popup Queue Hydration & Live `chrome.storage.onChanged` Sync (`extension/src/popup/popup.js`):**
   - Import only lightweight helpers (`computeP205L2QueueDisplay`, `getP205L2BatchStateStorageKey`, `getP205L2QueueStorageKey`, `sanitizeP205L2BatchState`, `sanitizeP205L2Queue`) from `../shared/ui-helpers.js`.
   - **Minimal-DOM & Startup-RPC Parity (Including Non-Patient HIS Pages):**
     - Keep `loadPopupLocalPreferences()` untouched (`[DISCHARGE_SETTINGS, FORM_LEGEND_OPEN]`, 1 call).
     - Helper `hasP205L2QueueUiElements()` checks `Boolean(p205L2QueuePanelEl || p205L2BatchBtn)`.
     - Register the P205 L2 `storageOnChanged` observer and call `hydrateP205L2QueueState()` on startup **whenever `hasP205L2QueueUiElements()` is true and `runtime?.sendMessage` exists — independent of `activePatientId`/`activeConsultationId` and independent of which tab is active** (so non-patient HIS pages like `/quan-ly-noi-tru/danh-sach-nguoi-benh` hydrate the queue immediately, while legacy minimal-DOM mocks omitting `#p205-l2-queue-panel`/`#p205-l2-batch-btn` see 0 extra RPCs and 0 extra `storageOnChanged` listeners).
     - Unregister the P205 L2 `storageOnChanged` listener inside the existing single `cleanupPopupResources()` `pagehide` handler.
   - `hydrateP205L2QueueState()` resolves the active `apiOrigin` (`resolveHisOriginContext(activeWebOrigin || capturedWebOrigin)?.apiOrigin || HIS_API_ORIGIN`), calls `GET_P205_L2_QUEUE_STATE` (to ensure SW crash recovery runs before display), updates local `p205L2Queue` / `p205L2BatchState`, and syncs UI.
   - Listen to `storageOnChanged` (`areaName === "local" || areaName === undefined`) for `getP205L2QueueStorageKey(origin)` and `getP205L2BatchStateStorageKey(origin)` so live progress (`x/N`), item removals, and auto-enqueued items update immediately even across popup close/reopen.

3. **Queue Row Rendering & Actions (`extension/src/popup/popup.js`):**
   - Render `#p205-l2-queue-list` using `doc.createElement`, `textContent`, `className` (never `innerHTML`, never `classList`):
     - Empty state: muted helper `"Chưa có bệnh nhân chờ ký Chủ tọa (tự lưu sau khi gán ký C1)"`.
     - Per item: display `patientName || "BN #" + patientId`, `maHoSo` (if present) + `BB #consultationId`, target chair (`chairCode + chairName` or fallback `"Theo Cài đặt Chủ trì"`), status pill (`Chờ` / `Chờ ký số C1` / `Lỗi: ...`), and remove button (`×`, disabled while `batchState.running`).
   - `#consult-extract-enqueue-btn` click → sends `ADD_P205_L2_QUEUE_ITEM` for the current patient's `latestConsultation` / `targetConsultation` and updates queue UI.
   - `#p205-l2-queue-clear-btn` click → sends `CLEAR_P205_L2_QUEUE` and resets status.
   - `#p205-l2-batch-btn` click → enabled on **any HIS page** (even when `activePatientId === null`, e.g., patient list view) whenever `hasAuthToken && p205L2Queue.length > 0 && !p205L2BatchState.running`; sends `RUN_P205_L2_BATCH_SIGN`, displays completion summary (`Đã gán C2: X · Đã ký sẵn: Y · Chờ ký số C1: Z · Lỗi: W`), and marks auth disconnected if `authStopped` / `NO_TOKEN` / `UNAUTHORIZED`.
   - When `#consult-extract-sign-btn` succeeds (`response.ok`), update `latestConsultation` preserving `id: response.data?.consultationId ?? consultationExtractState.latestConsultation?.id ?? null` and updating `level1DigitallySigned`, `level2Signed`, and `chair` so `+ Lưu DS` reflects post-sign state accurately, and refresh/merge queue state immediately (from `storage.onChanged` or `response.data.enqueuedL2`).
   - Inside `markAuthDisconnected()`, also call `syncP205L2QueueUI()` so `#p205-l2-batch-btn` disables immediately on auth loss.

4. **Clinic Consultation Route UX (`activeRouteType === "clinic_consultation"`):**
   - Define `const isClinicConsultationRoute = () => activeRouteType === "clinic_consultation";` and `const isInpatientPatientContext = () => Boolean(activePatientId && !isClinicConsultationRoute());`.
   - Auto-activate `"consultation"` tab (`if (!userPinnedTab && (activeRouteType === "consultation_create" || activeRouteType === "consultation_detail" || activeRouteType === "clinic_consultation"))`).
   - Enable `consultAutofillBtn` and `consultExtractCheckBtn` / `consultExtractSignBtn` on `clinic_consultation`.
   - Use `isInpatientPatientContext()` to keep all inpatient-only controls disabled across **both** tabs (`autofillBtn`, `syncPreopUI()`, `syncMucAUI()`, `syncCoverSheetUI()`, `syncReferralUI()`, `syncDirectorUI()`), and hide `#preop-prep-section` and `#muc-a-section` when `isClinicConsultationRoute()` is true.
   - Guard **both** startup hydration and `ariaTabs.onSelect` (both `"consultation"` and `"discharge"` branches) when `isClinicConsultationRoute()` is true:
     - Run `checkConsultationStatus()` (if P205 controls exist) and `hydrateP205L2QueueState()` (if queue panel exists).
     - **Skip** `hydratePreopState()`, `checkMucAStatus()`, `hydrateCoverSheetStatus()`, `hydrateReferralStatus()`, `hydrateBackgroundPatientAddress()`, and `hydrateMucADraft()` on startup AND when user switches tabs between Tab 1 and Tab 2.

### Non-Functional
- **v5.10 Bundle-Splitting Invariant:** `popup.js` static import count remains `<= 8` modules; zero imports of `consultation-domain.js`.
- **DOM Safety & Compatibility:** Zero `innerHTML`, zero `el.classList`, single `pagehide` listener, and zero regressions on `v510-phase-02` minimal-DOM assertions.

---

## 4. How to Implement

1. Edit `extension/src/popup/popup.html` to insert `#consult-extract-enqueue-btn` and `#p205-l2-queue-panel` inside `#consultation-extract-section`.
2. Edit `extension/src/popup/popup.css` to add compact styles for `.p205-l2-queue-panel`, `.p205-l2-queue-list` (max-height ~140px with `overflow-y: auto`), `.p205-l2-row`, `.p205-l2-row-meta`, `.p205-l2-status-tag`, `.p205-l2-remove-btn`, and `.p205-l2-batch-btn`.
3. Edit `extension/src/popup/popup.js`:
   - Add imports from `../shared/ui-helpers.js`.
   - Query the new DOM elements and manage `p205L2Queue`, `p205L2BatchState`, `p205BatchBusy`, and `p205QueueActionSeq`.
   - Implement `syncP205L2QueueUI()`, `renderP205L2QueueList()`, `hydrateP205L2QueueState()`, and `storageOnChanged` subscription (guarded by panel/button presence and cleaned up inside `cleanupPopupResources()`).
   - Wire `consultExtractEnqueueBtn`, `p205L2QueueClearBtn`, `p205L2BatchBtn`, and per-row remove buttons.
   - Apply `isClinicConsultationRoute` checks in initial tab selection, `autofillBtn` enabling, and Tab 2 / Tab 1 hydration guards.

---

## 5. Files to Create / Modify

| File | Action | Purpose |
|---|---|---|
| `extension/src/popup/popup.html` | Modify | Add `#consult-extract-enqueue-btn` and `#p205-l2-queue-panel` markup |
| `extension/src/popup/popup.css` | Modify | Compact styling for queue list, row metadata, status tags, and batch button |
| `extension/src/popup/popup.js` | Modify | Queue/batch UI, `storage.onChanged` live progress, clinic route auto-tab & inpatient RPC skip |
| `extension/test/v514-phase-03-popup-p205-l2-queue-and-clinic-ui.test.mjs` | Create | Comprehensive Phase 03 Popup & clinic UX test suite |

---

## 6. Dependencies

- Phase 01 helpers in `extension/src/shared/ui-helpers.js`, `url-parser.js`, `constants.js`.
- Phase 02 background message handlers in `extension/src/background/his-api-service.js` and `consultation-service.js`.

---

## 7. Constraints

- **Module count & size invariant (`v510-phase-02`):** `popup.js` must stay at `<= 8` static ES module imports (already imports `ui-helpers.js`, `url-parser.js`, `constants.js`, `discharge-domain.js`, `discharge-settings.js`, `clipboard.js` = 6 modules; adding functions to `ui-helpers.js` adds `0` new module imports!) and keep the entire `popup.js` static import graph strictly `< 260 KB` (currently `226.3 KB`, leaving `~33.7 KB` headroom).
- **Zero `innerHTML` / `classList`:** Use `createEl()` + `textContent` + `el.className` everywhere.
- **Minimal-DOM guard:** Legacy tests omitting `#p205-l2-queue-panel` must see identical startup `storage.get` and `storageOnChanged.listenerCount()` counts.

---

## 8. Acceptance Criteria

1. Opening Popup on `/kham-benh/2084/21076858/609248/2612120030?tab=0` (or `?tab=4`) auto-activates Tab 2 (`Hội chẩn`), enables `consultAutofillBtn` and `P205` check/sign, hides/disables `#preop-prep-section`, `#muc-a-section`, `autofillBtn`, and Tab 1 signing buttons, and fires `0` inpatient-only RPCs (`GET_PREOP_PIPELINE_STATE`, `GET_COVER_SHEET_STATUS`, `GET_REFERRAL_STATUS`, `GET_PATIENT_ADDRESS`) both on startup and when switching tabs.
2. Opening Popup on any non-patient HIS page (e.g., `/quan-ly-noi-tru/danh-sach-nguoi-benh`) with queued patients enables `#p205-l2-batch-btn` (`Gán ký Chủ tọa tất cả (N)`), triggers `RUN_P205_L2_BATCH_SIGN`, and renders final summary.
3. Live `chrome.storage.onChanged` updates for `hisP205L2Queue::<origin>` and `hisP205L2Batch::<origin>` update the queue list, badge, and progress button live without reopening Popup, and unregister cleanly on `pagehide`.
4. Existing Level-1 signed / Level-2 unsigned consultation displays `+ Lưu DS` button (`#consult-extract-enqueue-btn`) and appends the consultation on click.
5. Clicking `×` on a row or `Xóa DS` removes items via RPC and updates the list cleanly (disabled during active batch).

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v514-phase-03-popup-p205-l2-queue-and-clinic-ui.test.mjs`
- **Scenarios Covered:**
  1. Clinic route startup (`?tab=0` and `?tab=4`) + tab switch: verifies auto-activation of `"consultation"` tab, `consultAutofillBtn.disabled === false`, `autofillBtn.disabled === true`, Pre-op & Mục A sections hidden/buttons disabled, and zero inpatient RPCs sent even after manually switching to Tab 1 and back to Tab 2.
  2. Non-patient HIS list page batch execution: seeds queue with 2 items, verifies `GET_P205_L2_QUEUE_STATE` hydrates on startup despite `activePatientId === null`, `#p205-l2-batch-btn` is enabled, triggers `RUN_P205_L2_BATCH_SIGN`, and verifies summary status rendering.
  3. Live `chrome.storage.onChanged` progress & crash-recovery sync: simulates `batchState.running` updates (`1/2`, `2/2`) and queue shrinking via storage events, verifies live UI updates, verifies `markAuthDisconnected()` disables `#p205-l2-batch-btn`, and verifies clean listener removal on `pagehide`.
  4. Manual enqueue (`#consult-extract-enqueue-btn`) when `P205` is Level-1 signed & Level-2 unsigned (including immediately after `#consult-extract-sign-btn` preserving `latestConsultation.id`), hidden when Level-2 is already signed.
  5. Row removal (`×`) and Clear All (`Xóa DS`) actions, plus disabled state during active batch and auth error disconnect (`authStopped: true`).
  6. Static audit assertion inside test verifying `popup.js` uses zero `innerHTML`, zero `classList`, `<= 8` static ES module imports, and `< 260 KB` total static graph source.
