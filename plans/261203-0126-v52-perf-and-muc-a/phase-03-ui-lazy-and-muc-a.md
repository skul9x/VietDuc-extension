# Phase 03: Code Splitting, Lazy Content/Popup UX & Mục A [HC] Card UI

**Target Plan:** `261203-0126-v52-perf-and-muc-a`  
**Phase File:** `phase-03-ui-lazy-and-muc-a.md`  
**Status:** ✅ Completed  

---

## Objective

Complete all UI, startup-footprint, and orchestration upgrades in a single unified pass: extract pure helpers (including the updated `Mục A [HC]` view-model) to `extension/src/shared/ui-helpers.js`, rename the card to `"Bìa BA & Mục B [HC]"` with the `"Mục A [HC]: ..."` sub-badge and `"Mở Mục A [HC]"` button across Popup and Floating Widget, defer Floating Widget mounting to patient/consultation routes, dynamically `import()` autofill modules on action, parallelize Popup initialization & Tab 1 hydration with lazy Tab 2 loading, and optimize the 5 Settings staff pickers.

---

## Scope

- Create `extension/src/shared/ui-helpers.js` containing `formatOriginHostLabel`, `normalizeWidgetTab`, `setupAriaTabs`, updated `computeCoverSheetDisplay` (with `mucABadge`, `"Thiếu Mục A [HC]"`, and P478+Mục B `allSigned` lock), and `computeConsultationExtractDisplay`.
- Update `extension/src/content/floating-widget.js` to import/re-export the 5 helpers from `../shared/ui-helpers.js`, rename card title to `"Bìa BA & Mục B [HC]"`, add `.cover-sheet-muca-badge`, track `mucA`, and rename `.cover-sheet-open-btn` to `"Mở Mục A [HC]"` opening `buildMucAEditorUrl`.
- Upgrade `extension/src/content/content-main.js` with `mucA` forwarding in `formatCoverSheetOutcome`, lazy `ensureWidget()` mount on patient/consultation routes (`0` DOM nodes on `/danh-sach`), cached dynamic `import()` loaders (with DI overrides) for autofill/locator/conflict modules, `domAddressAttemptedRouteKey` route guard, and smart single-consultation P205 post-sign rescan skip.
- Upgrade `extension/src/popup/popup.html`, `popup.css`, and `popup.js` with `"Bìa BA & Mục B [HC]"`, `#cover-sheet-muca-badge`, `"Mở Mục A [HC]"` (`buildMucAEditorUrl`), direct import from `../shared/ui-helpers.js` (dropping `floating-widget.js`), `Promise.all` startup, `Promise.allSettled` Tab 1 hydration, lazy Tab 2 `checkConsultationStatus()`, pre-computed `_searchText` + `DocumentFragment` + `120ms` debounced staff pickers, `forceRefresh: true` on reload, and removal of deprecated `"unload"` listener.
- **Out of scope:** Anonymized `vo-benh-an-587722` fixture creation, legacy test file updates, and full E2E/audit suite (Phase 04).

---

## Requirements

### Functional
1. **Shared Pure UI Helpers & Updated `computeCoverSheetDisplay` (`extension/src/shared/ui-helpers.js`):**
   - Move `formatOriginHostLabel`, `normalizeWidgetTab`, `setupAriaTabs`, `computeCoverSheetDisplay`, and `computeConsultationExtractDisplay` out of `floating-widget.js` into `extension/src/shared/ui-helpers.js` (~5 KB, zero `window`, `document`, or `chrome.*`).
   - Enhance `computeCoverSheetDisplay(state = {})` cleanly:
     - Accept optional `state.mucA` (`{ exists, signed } | null`) while preserving `allSigned` strictly from `P478` + `Mục B`.
     - Return `mucABadge`:
       - `!checked` → `{ text: "Mục A [HC]: Chưa kiểm tra", tone: "badge-muted" }`
       - `checked && !hasMucA` → `{ text: "Mục A [HC]: Không có", tone: "badge-muted" }`
       - `checked && hasMucA && mucASigned` → `{ text: "Mục A [HC]: Đã ký", tone: "badge-ok" }`
       - `checked && hasMucA && !mucASigned` → `{ text: "Mục A [HC]: Chưa ký", tone: "badge-warn" }`
     - Header summary badge (`badgeText`, `badgeTone`) priority:
       1. `partial || (checked && hasMucB && p478Signed !== mucBSigned)` → `"Thiếu Mục B (P116)"` / `"Thiếu P478"` (`badge-warn`).
       2. `allSigned` (`P478` + `Mục B` both signed):
          - If `checked && hasMucA && !mucASigned` → **`{ badgeText: "Thiếu Mục A [HC]", badgeTone: "badge-warn" }`**.
          - Else → `{ badgeText: "Đã gán ký", badgeTone: "badge-ok" }`.
       3. `checked` → `"Chưa gán ký"` (`badge-warn`).
       4. Default (`!checked`) → `"Chưa kiểm tra"` (`badge-muted`).
     - Keep `buttonText` = `"Đang gán ký P478 & P116..."` / `"Đã gán ký"` / `"Gán ký Tờ bìa BA + Mục B"`.

2. **Floating Widget Card & Lazy `content-main.js` (`floating-widget.js`, `content-main.js`):**
   - In `extension/src/content/floating-widget.js`:
     - Import and re-export all 5 pure helpers from `../shared/ui-helpers.js`.
     - Import `buildMucAEditorUrl` from `../shared/cover-sheet-domain.js`.
     - Rename `.cover-sheet-title` text → **`"Bìa BA & Mục B [HC]"`**.
     - Add `<span class="cover-sheet-muca-badge badge-muted">Mục A [HC]: Chưa kiểm tra</span>` inside `.cover-sheet-subbadges` (styled alongside `.cover-sheet-p478-badge` and `.cover-sheet-mucb-badge`).
     - Rename `.cover-sheet-open-btn` text → **`"Mở Mục A [HC]"`**.
     - Store `mucA: null` in `coverSheetState`, render `coverSheetMucABadge` in `syncCoverSheetUI()`, lock sign button strictly on `display.allSigned` (`P478` + `Mục B`), keep `coverSheetOpenBtn.disabled = !hasPatient`, and open `coverSheetState.mucA?.editorUrl || buildMucAEditorUrl(currentPatientId, null, currentWebOrigin || undefined)`.
   - In `extension/src/content/content-main.js`:
     - Forward `mucA: data.mucA ?? null` inside `formatCoverSheetOutcome()`.
     - Remove static imports of `discharge-autofill-engine.js`, `discharge-modal-locator.js`, `consultation-autofill-engine.js`, `consultation-modal-locator.js`, and `discharge-conflict-modal.js` (import `CONFLICT_CHOICES` from `../shared/constants.js`); load them via cached dynamic `import(...)` helpers on demand (supporting optional `deps.loadDischargeModules` / `deps.loadConsultationModules` overrides).
     - Lazy-mount `createWidget(...)` inside `ensureWidget()` ONLY when SPA enters a route with `activePatientId` or `activeConsultationId` (`0` Shadow DOM nodes mounted on `/danh-sach` or login pages), syncing `savedSettings` on mount and null-guarding `widget` before mount.
     - Guard `hydrateDomPatientAddress()` with `domAddressAttemptedRouteKey` (`${currentRoute.url}::${activePatientId ?? ""}`) so missing-address pages are scanned once per route.
     - In `handleSignConsultationExtract()`: skip `handleCheckConsultationStatus()` when `SIGN_CONSULTATION_EXTRACT` already returned post-checked signed status and `consultationStatus` proves single consultation (`totalConsultationsCount === 1`) or no unchecked records remain; otherwise rescan normally.

3. **Popup Code-Split, Parallel Hydration, Lazy Tab 2, Staff Pickers & Mục A UI (`popup.html`, `popup.css`, `popup.js`):**
   - In `extension/src/popup/popup.html` & `popup.css`:
     - Rename card title → **`Bìa BA &amp; Mục B [HC]`**.
     - Add `<span id="cover-sheet-muca-badge" class="badge badge-muted">Mục A [HC]: Chưa kiểm tra</span>` inside `.cover-sheet-subbadges` (confirm flex-wrap fits 3 pills cleanly).
     - Rename `#cover-sheet-open-btn` text → **`Mở Mục A [HC]`**.
   - In `extension/src/popup/popup.js`:
     - Import the 5 helpers from `../shared/ui-helpers.js` (zero import from `floating-widget.js`) and `buildMucAEditorUrl` from `../shared/cover-sheet-domain.js`.
     - Wire `coverSheetMucABadgeEl`, `coverSheetMucAData` (reset on missing patient, hydrated via `applyCoverSheetPayload`, passed to `computeCoverSheetDisplay`), and `#cover-sheet-open-btn` opening `coverSheetMucAData?.editorUrl || buildMucAEditorUrl(...)` (enabled whenever `activePatientId` is present, even when `"Mục A [HC]: Không có"`).
     - Parallelize startup: `await Promise.all([loadDischargeSettings({ storage, runtime }), queryActiveTabInfo()])`.
     - Parallelize Tab 1 hydration: `await Promise.allSettled([hydrateCoverSheetStatus(), hydrateReferralStatus()])`.
     - Lazy-load Tab 2 (`checkConsultationStatus()`) ONLY when active tab is `"consultation"` at startup OR on first user switch to Tab 2 via `ariaTabs` `onSelect`.
     - Optimize Staff Pickers: pre-compute `_searchText` once via `prepareStaffCatalog(rawCatalog)` (keeping `filterStaffOptions` backward-compatible), batch `<option>` insertion via `doc.createDocumentFragment()`, debounce `searchInput` `"input"` at `120ms` (`searchDebounceMs = 120` default, configurable via `deps.searchDebounceMs` / `config.searchDebounceMs`, cleaned up in `cleanupPopupResources()`), wire `reloadStaffBtn` to send `forceRefresh: true`, and remove deprecated `"unload"` listener (keep `"pagehide"` only).

### Non-Functional
- **MV3 WAR Compliance:** Every dynamically imported `src/content/*.js` file and `src/shared/ui-helpers.js` matches existing `manifest.json` `web_accessible_resources` globs.
- **Zero-Mount-Traffic & XSS Invariants:** Preserved across both Widget and Popup.

---

## How to Implement

### Step 1: Extract `extension/src/shared/ui-helpers.js` with Updated `computeCoverSheetDisplay`
- Create `extension/src/shared/ui-helpers.js` including `mucABadge` and `"Thiếu Mục A [HC]"` logic, and re-export all 5 helpers in `floating-widget.js`.

### Step 2: Update Floating Widget & `content-main.js`
- Apply card rename, `.cover-sheet-muca-badge`, `"Mở Mục A [HC]"` (`buildMucAEditorUrl`), lazy widget mount, dynamic `import()`, `domAddressAttemptedRouteKey`, and smart P205 rescan skip.

### Step 3: Update Popup HTML/CSS/JS
- Apply card rename, `#cover-sheet-muca-badge`, `"Mở Mục A [HC]"`, `ui-helpers.js` import, parallel startup/Tab 1, lazy Tab 2, prepared `_searchText` + `DocumentFragment` + `120ms` debounced staff pickers, `forceRefresh: true`, and remove `"unload"`.

### Step 4: Write the Phase 03 Single Verification Test
- Create `extension/test/v52-phase-03-ui-lazy-and-muc-a.test.mjs`.

---

## Files to Create / Modify

- **Create:** `extension/src/shared/ui-helpers.js` — Pure tab/badge/origin UI helpers (~5 KB) with `Mục A [HC]` view-model support.
- **Modify:** `extension/src/content/floating-widget.js` — Re-export `ui-helpers.js`, rename title & open button, add `.cover-sheet-muca-badge`, wire `buildMucAEditorUrl`.
- **Modify:** `extension/src/content/content-main.js` — Forward `mucA`, lazy widget mount, dynamic autofill `import()`, address route guard, smart P205 rescan skip.
- **Modify:** `extension/src/popup/popup.html` — Rename title `"Bìa BA & Mục B [HC]"`, add `#cover-sheet-muca-badge`, rename `"Mở Mục A [HC]"`.
- **Modify (if needed):** `extension/src/popup/popup.css` — Verify 3-pill `.cover-sheet-subbadges` layout.
- **Modify:** `extension/src/popup/popup.js` — Import `ui-helpers.js`, wire `mucA` UI + `buildMucAEditorUrl`, parallelize startup/Tab 1, lazy Tab 2, Staff Picker optimizations (`_searchText`, `DocumentFragment`, `120ms` debounce), `forceRefresh`, remove `"unload"`.
- **Create (Test Only):** `extension/test/v52-phase-03-ui-lazy-and-muc-a.test.mjs` — Single comprehensive file-based test for Phase 03.

---

## Dependencies

- Phases 01 and 02 completed cleanly.

---

## Constraints

- `extension/src/shared/ui-helpers.js` must contain zero `window`, `document`, or `chrome.*` references.
- Signing lock (`"Đã gán ký"`) MUST trigger when `P478` + `Mục B` are signed regardless of `Mục A [HC]`; `"Mở Mục A [HC]"` MUST stay clickable whenever `activePatientId` is present.
- **Single-Test Rule:** Do **not** create or run more than one test file for Phase 03. After completing implementation, run **only** `extension/test/v52-phase-03-ui-lazy-and-muc-a.test.mjs` and stop for user review.

---

## Acceptance Criteria

1. Static imports: `popup.js` imports `ui-helpers.js` (0 dependency on `floating-widget.js`), `content-main.js` has 0 static imports of autofill engines/locators/`discharge-conflict-modal.js`, and `ui-helpers.js` has 0 DOM/`chrome.*` references.
2. `initContentApp` mounts **0** DOM nodes on `/danh-sach`, lazily mounts on patient/consultation routes, runs dynamic `import()` autofill cleanly, skips duplicate address DOM walks per route, and skips redundant P205 rescan on single-consultation sign.
3. `computeCoverSheetDisplay`, Floating Widget, and Popup render `"Bìa BA & Mục B [HC]"`, all 3 sub-badges (`P478`, `Mục B (P116)`, `Mục A [HC]`), `"Thiếu Mục A [HC]"` yellow header badge + locked `"Đã gán ký"` sign button when `P123` is unsigned, and `"Mở Mục A [HC]"` opening `EMR_BA012` Editor even on `"Mục A [HC]: Không có"`.
4. Popup parallelizes settings + `tabs.query` and Tab 1 checks, defers `GET_CONSULTATION_STATUS` until Tab 2 click (unless on consultation route), renders 2,000 staff in 1 `DocumentFragment` write with `120ms` debounce + `forceRefresh: true`, and uses `"pagehide"` without `"unload"`.

---

## Comprehensive File-Based Test

- **Test File:** `extension/test/v52-phase-03-ui-lazy-and-muc-a.test.mjs`
- **Execution Command (run ONLY this test after completing Phase 03, then stop for user review):**  
  `node --test --import ./extension/test/setup.mjs ./extension/test/v52-phase-03-ui-lazy-and-muc-a.test.mjs`
- **Required Test Cases Covered Inside This Single File:**
  1. Module graph & `computeCoverSheetDisplay` matrix: verifies `ui-helpers.js` purity, `popup.js` -> `ui-helpers.js` decoupling, `content-main.js` dynamic-only imports, and every `Mục A [HC]` / `"Thiếu Mục A [HC]"` / `"Không có"` / lock state.
  2. Content lifecycle & Mục A Widget UX: `/danh-sach` mounts `0` DOM nodes -> `patient_detail` mounts `"Bìa BA & Mục B [HC]"` + `.cover-sheet-muca-badge` + `"Mở Mục A [HC]"` (`EMR_BA012` `noopener,noreferrer`) -> no-address route walks DOM once -> dynamic autofill succeeds -> single-consultation P205 sign skips `GET_CONSULTATION_STATUS` (`totalConsultationsCount: 2` still rescans).
  3. Popup parallel hydration, lazy Tab 2 & Mục A UI: verifies concurrent `loadDischargeSettings` + `tabs.query` and Tab 1 checks, `0` `GET_CONSULTATION_STATUS` calls until Tab 2 switch (auto-load on consultation route), `"Bìa BA & Mục B [HC]"` + `#cover-sheet-muca-badge` + `"Thiếu Mục A [HC]"` + locked sign button + `"Mở Mục A [HC]"` enabled on `"Không có"`, and `"pagehide"` without `"unload"`.
  4. Staff Picker 2,000-row benchmark: verifies single `DocumentFragment` insertion, pre-computed `_searchText` accent-insensitive filtering, `120ms` debounce collapsing 5 keystrokes into 1 render, timer cleanup on `pagehide`, and `reloadStaffBtn` sending `forceRefresh: true`.

---
Next Phase: [Phase 04: Capture Fixtures, Legacy Alignment, E2E + Perf Audit & Dual Checklists](./phase-04-e2e-perf-and-muc-a.md)
