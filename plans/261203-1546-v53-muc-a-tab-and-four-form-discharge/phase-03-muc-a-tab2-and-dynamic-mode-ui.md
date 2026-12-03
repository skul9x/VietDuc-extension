# Phase 03: Move Mục A [HC] to Tab 2 & Dynamic Mode-Driven UI (Popup, Floating Widget, Content Main)

**Target Plan:** `261203-1546-v53-muc-a-tab-and-four-form-discharge`  
**Phase File:** `phase-03-muc-a-tab2-and-dynamic-mode-ui.md`  
**Status:** ✅ Completed  

---

## Objective

Implement the complete `v5.3` UI/UX changes consistently across Toolbar Popup (`popup.html`, `popup.css`, `popup.js`), Shadow DOM Floating Widget (`floating-widget.js`), and Content Orchestrator (`content-main.js`): (1) relocate the entire `Mục A [HC]` (`P123`) status card, warning badge, and `"Mở Mục A [HC]"` button out of Tab 1 into Tab 2 (`Làm Hội chẩn`) directly above `Trích biên bản hội chẩn (P205)` with zero-duplicate-RPC cache sharing, and (2) make the Tab 1 4-form card and Speed Dial dynamically switch between `"4 tờ Ra viện"` (`"Gán kí 4 tờ ra viện"`, `P036 | P060 | P1324 | P025`) and `"4 tờ Chuyển tuyến"` (`"Gán kí 4 tờ chuyển tuyến"`, `P036 | P060 | P1324 | P054`) on `Chế độ` toggle with zero network calls.

---

## Scope

- Update `extension/src/popup/popup.html`, `extension/src/popup/popup.css`, and `extension/src/popup/popup.js`.
- Update `extension/src/content/floating-widget.js` and `extension/src/content/content-main.js`.
- Fix `activeDischargeMode` initialization/reset in `floating-widget.js` to honor `defaultDischargeMode` from Settings.
- **Out of scope:** Domain/Service worker edits (Phases 01–02) and legacy test suite alignment / fixtures / checklists (Phase 04).

---

## Requirements

### Functional

1. **Move `Mục A [HC]` (`P123`) to Tab 2 (`Làm Hội chẩn`):**
   - **Tab 1 (`#cover-sheet-section` / `.cover-sheet-section` — `"Bìa BA & Mục B [HC]"`):**
     - Remove `#cover-sheet-muca-badge` / `.cover-sheet-muca-badge` and `#cover-sheet-open-btn` / `.cover-sheet-open-btn` from Tab 1.
     - Tab 1 Cover Sheet card keeps strictly 2 sub-badges (`P478`, `Mục B (P116)`) and 1 primary button (`"Gán ký Tờ bìa BA + Mục B"`).
   - **Tab 2 (`#panel-consultation` / `#panel-consultation` in `floating-widget.js`) — New `#muc-a-section` / `.muc-a-section` placed directly ABOVE `#consultation-extract-section` / `.consultation-extract-section`:**
     - Order of sections inside Tab 2:
       1. `Biên bản Hội chẩn` (`#consultation-autofill-section` / `.consultation-autofill-section`)
       2. **`Mục A [HC]` (`#muc-a-section` / `.muc-a-section`)**
       3. `Trích biên bản hội chẩn (P205)` (`#consultation-extract-section` / `.consultation-extract-section`)
     - Elements inside `Mục A [HC]` card:
       - Header: title `"Mục A [HC]"` + right group containing status badge (`#muc-a-badge` / `.muc-a-badge`: `"Chưa kiểm tra"` / `"Đang kiểm tra..."` / `"Lỗi kiểm tra"` / `"Thiếu Mục A [HC]"` / `"Đã ký"` / `"Không có"`) and check button (`#muc-a-check-btn` / `.muc-a-check-btn`, text `"Kiểm tra"`, enabled whenever `hasContext = Boolean(activePatientId || activeConsultationId)` and not currently loading, mirroring `#consult-extract-check-btn` / `.consult-extract-check-btn`).
       - Sub-badge: `#muc-a-subbadge` / `.muc-a-subbadge` (`"Mục A [HC]: Chưa kiểm tra"` / `"Đang kiểm tra..."` / `"Lỗi kiểm tra"` / `"Không có"` / `"Chưa ký"` / `"Đã ký"`).
       - Info text: `#muc-a-info` / `.muc-a-info` driven by `computeMucADisplay().infoText`.
       - Button: `#muc-a-open-btn` / `.muc-a-open-btn`, text `"Mở Mục A [HC]"`, enabled whenever `Boolean(activePatientId)`, opening `coverSheetMucAData?.editorUrl || buildMucAEditorUrl(activePatientId, null, webOrigin)` (`tabs.create` in Popup; `win.open(..., "_blank", "noopener,noreferrer")` in Widget).
     - **Decoupled `Mục A [HC]` Check Lifecycle (`loading` / `checked` / `error`):**
       - Keep `mucALoading`, `mucAChecked`, and `mucAError` separate from `isCoverSheetBusy` / `coverSheetState.busy` so signing `P478 + P116` in Tab 1 never flips Tab 2 `Mục A [HC]` to `"Đang kiểm tra..."`.
       - When `GET_COVER_SHEET_STATUS` fails (`formatCoverSheetOutcome` error branch or `ensureActivePatientResolved()` failure), set `mucALoading: false, mucAChecked: true, mucAError: errorMessage` so `computeMucADisplay` transitions cleanly to `"Lỗi kiểm tra"` (`badge-warn`) and displays the error in `infoText`.
   - **Zero-Duplicate Cache & Zero-Mount-Traffic Rules:**
     - **Popup:**
       - Tab 1 `hydrateCoverSheetStatus()` (guarded by `!coverSheetSignBtn && !coverSheetBadgeEl && !mucABadgeEl && !mucAOpenBtn`) fetches `GET_COVER_SHEET_STATUS`, populating `coverSheetMucAData` and calling `syncMucAUI()` via `applyCoverSheetPayload()` so Tab 2 already has `Mục A [HC]` hydrated in RAM.
       - When user selects Tab 2 (or Popup opens directly on Tab 2 for a consultation route), Popup runs `checkConsultationStatus()` (lazy Tab 2 `P205`) **AND** checks `Mục A [HC]` via `GET_COVER_SHEET_STATUS` **only if** `(activePatientId || activeConsultationId) && hasAuthToken && !coverSheetChecked && !mucAChecked` (skipping redundant network call if Tab 1 already fetched `mucA`, unless user explicitly clicks `#muc-a-check-btn` `"Kiểm tra"`).
       - Clicking `#muc-a-check-btn` resolves `activePatientId` via `RESOLVE_CONSULTATION_PATIENT` if still `null` on `consultation_detail`, calls `GET_COVER_SHEET_STATUS`, and routes `ok: true` responses through `applyCoverSheetPayload(...)` so Tab 1 and Tab 2 remain bidirectionally synchronized with zero extra RPCs.
     - **Floating Widget (`floating-widget.js` + `content-main.js`):**
       - Preserve zero-mount-traffic and keep `onOpenWidget("consultation")` / `onTabChange("consultation")` checking **only** `P205` (`GET_CONSULTATION_STATUS`) automatically when opening Tab 2 (preserving `v5-phase-04` invariants).
       - Whenever Tab 1 checks/signs Cover Sheet (`setCoverSheetState(...)`), automatically sync `mucA` into Tab 2 `syncMucAUI()`.
       - Clicking `.muc-a-check-btn` (`"Kiểm tra"`) or clicking card header `.refresh-btn` while Tab 2 is active runs `onCheckMucAStatus()` (which calls `ensureActivePatientResolved()` first on `/bien-ban-hoi-chan/chi-tiet/{id}`, then `GET_COVER_SHEET_STATUS` — updating both Tab 2 `Mục A [HC]` and Tab 1 `Bìa BA & Mục B [HC]`). On Tab 2 `.refresh-btn`, run both `onCheckMucAStatus()` and `onCheckConsultationStatus()`.

2. **Dynamic Mode-Driven 4-Form Card & Buttons (`Ra viện` ↔ `Chuyển tuyến`):**
   - **Tab 1 4-Form Card (`#referral-section` / `.referral-section`):**
     - Title (`#referral-title` / `.referral-title`):
       - `RA_VIEN` → `"4 tờ Ra viện"`
       - `CHUYEN_TUYEN` → `"4 tờ Chuyển tuyến"`
     - Sub-badges (2x2 grid preserved):
       - Shared first 3: `P036`, `P060`, `P1324`.
       - 4th badge:
         - Render `#referral-p025-badge` / `.referral-p025-badge` (`hidden = activeDischargeMode !== DISCHARGE_MODES.RA_VIEN`)
         - Render `#referral-p054-badge` / `.referral-p054-badge` (`hidden = activeDischargeMode !== DISCHARGE_MODES.CHUYEN_TUYEN`)
     - Info text (`#referral-info` / `.referral-info`):
       - When `activeDischargeMode === DISCHARGE_MODES.CHUYEN_TUYEN`: unchanged (`Số phiếu`, `Viện chuyển đến`, `Người ký KCV`, or `"P054 chưa tạo — tự tạo trên HIS trước khi gán ký"`).
       - When `activeDischargeMode === DISCHARGE_MODES.RA_VIEN`:
         - If checked & `forms.P025.exists`: show prescription count (e.g., `` `Đơn thuốc (P025): ${forms.P025.totalCount} đơn (${forms.P025.signedCount}/${forms.P025.totalCount} đã ký)` ``) + `"Người ký: Tài khoản HIS đang đăng nhập (quyền cấp 1)"`.
         - If checked & `!forms.P025?.exists`: show `"Chưa có Đơn thuốc (P025) — kiểm tra lại xem đã kê đơn chưa (vẫn bấm gán ký các tờ khác được)"`.
         - If unchecked: `"Chưa có thông tin 4 tờ ra viện"`.
     - **Separate Mode-Conditioned Action Buttons (`hidden` toggled strictly by `activeDischargeMode`):**
       - In Card Actions:
         - `#discharge-sign-btn` / `.discharge-action-btn` (`type="button"`, text `"Gán kí 4 tờ ra viện"` / `"Đang gán kí 4 tờ..."` / `"Đã gán ký"`, `hidden = activeDischargeMode !== DISCHARGE_MODES.RA_VIEN`)
         - `#referral-sign-btn` / `.referral-action-btn` (`type="button"`, text `"Gán kí 4 tờ chuyển tuyến"` / `"Đang gán kí 4 tờ..."` / `"Đã gán ký"`, `hidden = activeDischargeMode !== DISCHARGE_MODES.CHUYEN_TUYEN`)
       - In Floating Widget Speed Dial Menu (`.fab-bar`):
         - `.fab-discharge-btn` (`role="menuitem"`, `"Gán kí 4 tờ ra viện"`, `hidden = activeDischargeMode !== DISCHARGE_MODES.RA_VIEN`)
         - `.fab-referral-btn` (`role="menuitem"`, `"Gán kí 4 tờ chuyển tuyến"`, `hidden = activeDischargeMode !== DISCHARGE_MODES.CHUYEN_TUYEN`)
         - **Roving `tabindex`:** `syncSpeedDialUI()` sets `tabindex="0"` only when `speedDialOpen && !btn.hidden`, and `"-1"` otherwise; `setDischargeMode()` MUST also invoke `syncSpeedDialUI()`.
       - Add explicit `[hidden] { display: none; }` CSS rules:
         - In `popup.css`: `.badge[hidden] { display: none; }` (alongside `.btn[hidden]`).
         - In `floating-widget.js` `WIDGET_STYLES`: `.referral-p054-badge[hidden], .referral-p025-badge[hidden], .discharge-action-btn[hidden], .referral-action-btn[hidden], .fab-discharge-btn[hidden], .fab-referral-btn[hidden] { display: none; }` (critical because Shadow DOM sub-badges use `.referral-p054-badge` / `.referral-p025-badge` with `display: inline-block` rather than `.badge`!).
       - Keep `.referral-section` crisp in `RA_VIEN` mode (do not fade opacity with `referral-section-subtle` when `RA_VIEN` is active, while keeping `referral-section-emphasized` in `CHUYEN_TUYEN`).
     - **0-Traffic Mode Toggle & Safe Multi-Mode Merge:**
       - Clicking `Ra viện` / `Chuyển tuyến` updates `activeDischargeMode` (`userSelectedDischargeMode = true` in widget), calls `syncReferralUI()` + `syncSpeedDialUI()`, and clears any stale opposite-mode status banner in `#referral-status` / `.referral-status-slot` (or recomputes mode status cleanly) with **0 API calls**.
       - Guard all 4 action button click handlers (`!btn.hidden`) defensively; calling `#discharge-sign-btn` / `.discharge-action-btn` / `.fab-discharge-btn` dispatches `MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS`, while `#referral-sign-btn` / `.referral-action-btn` / `.fab-referral-btn` dispatches `MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS`.
       - **Critical `P054` State Preservation on `SIGN_DISCHARGE_FOUR_FORMS`:** Because `SIGN_DISCHARGE_FOUR_FORMS` runs with `includeChuyenVien: false`, its response includes `forms.P054 = { exists: false, ... }` and `hasExistingReferral: false, soPhieu: null, hospitalName: null, signerName: null`. Both `popup.js` `applyReferralPayload()` and `content-main.js` `runReferralAction()` MUST detect `mode === DISCHARGE_MODES.RA_VIEN` (`SIGN_DISCHARGE_FOUR_FORMS`) and:
         1. Preserve `prevForms.P054` inside `mergedForms` whenever `!nextForms?.P054?.exists && prevForms?.P054?.exists` (protecting pre-print `P054` referrals).
         2. Preserve existing `hasExistingReferral`, `signed`, `soPhieu`, `hospitalName`, and `signerName` from previous state instead of overwriting with `null`/`false`.
         3. Always compute `allFourSigned` via `computeFourFormsDisplay({ checked: true, forms: mergedForms, dischargeMode: activeDischargeMode })` rather than trusting a single-mode `payload.allFourSigned`.
       - **Mode-Aware `GET_REFERRAL_STATUS` & `no_available_forms` Formatting in BOTH `popup.js` AND `content-main.js`:**
         - Update `content-main.js` `runReferralAction` (`GET_REFERRAL_STATUS` branch) alongside `popup.js` `hydrateReferralStatus()` to pass `dischargeMode` into `computeFourFormsDisplay` and render mode-appropriate check messages (`RA_VIEN`: e.g. `"Đủ 4/4 tờ ra viện"`, `"Chưa có Đơn thuốc (P025)..."`, or `` `Đã kiểm tra 4 tờ ra viện (${display.headerBadgeText}).` ``; `CHUYEN_TUYEN`: existing `P054` messages).
         - Render `response.status === "no_available_forms"` with `"warning"` banner styling (instead of `"success"`/`"info"`).
     - **Default Discharge Mode Sync on Floating Widget:**
       - Track `defaultDischargeMode = normalizeDischargeMode(initialDischargeMode)` and `userSelectedDischargeMode = false` in `floating-widget.js`; add `setDefaultDischargeMode(nextDefaultMode, { preserveUserSelection = false } = {})` so initial `loadDischargeSettings` (`preserveUserSelection: true`) sets the default without overriding an explicit user click mid-session, while `observeDischargeSettings` (`preserveUserSelection: false`) applies newly saved Settings immediately. Both `setPatientId()` and `hide()` reset `userSelectedDischargeMode = false` and `activeDischargeMode = defaultDischargeMode`.
       - In `content-main.js`, call `(widget?.setDefaultDischargeMode ?? widget?.setDischargeMode)?.(loaded.dischargeMode, ...)` for compatibility with existing test widget stubs.

### Non-Functional
- **Popup Startup Budget Preserved:** Popup Tab 1 still hydrates Cover Sheet + Referral in parallel (`Promise.allSettled`), and Tab 2 (`P205` + `Mục A` fallback if Tab 1 wasn't checked) remains lazy until Tab 2 is active or clicked.
- **Zero-Mount-Traffic Preserved:** Floating Widget executes `0` HTTP/IPC calls on mount, Speed Dial open, or `Ra viện / Chuyển tuyến` open/toggle.
- **No XSS Surface:** All dynamic text assigned strictly via `.textContent`.

---

## How to Implement

### Step 1: Update `extension/src/popup/popup.html` & `extension/src/popup/popup.css`
- Remove `#cover-sheet-muca-badge` and `#cover-sheet-open-btn` from `#cover-sheet-section` in Tab 1.
- Add `#muc-a-section` inside `#panel-consultation` directly above `#consultation-extract-section` with `#muc-a-badge`, `#muc-a-check-btn`, `#muc-a-subbadge`, `#muc-a-info`, `#muc-a-open-btn`.
- Update `#referral-section` in Tab 1: add `id="referral-title"`, `id="referral-p025-badge"` next to `id="referral-p054-badge"`, and `id="discharge-sign-btn"` alongside `id="referral-sign-btn"`.
- Update `popup.css`: add `.badge[hidden] { display: none; }` and style `.muc-a-section`, `.muc-a-subbadges`, `.muc-a-info` consistently with `.consultation-section` tokens.

### Step 2: Update `extension/src/popup/popup.js`
- Import `computeMucADisplay`, `computeFourFormsDisplay` (via `referral-domain.js` + `ui-helpers.js`), and `DISCHARGE_MODES` / `MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS`.
- Remove `#cover-sheet-muca-badge` & `#cover-sheet-open-btn` from `syncCoverSheetUI()`; add `mucAChecked` / `mucALoading` / `mucAError` state + `syncMucAUI()` + `checkMucAStatus({ force })` reusing `coverSheetMucAData` when `coverSheetChecked` is true and routing `ok: true` results through `applyCoverSheetPayload()` to keep Tab 1 synced.
- Hook `ariaTabs` `onSelect("consultation")` and initial Tab 2 startup check to hydrate `Mục A [HC]` lazily only if not already fetched by Tab 1, plus wire `#muc-a-check-btn` (resolving `activePatientId` if missing on `consultation_detail`) and `#muc-a-open-btn`; guard `hydrateCoverSheetStatus()` on `!coverSheetSignBtn && !coverSheetBadgeEl && !mucABadgeEl && !mucAOpenBtn`.
- Update `syncReferralUI()` to pass `dischargeMode: activeDischargeMode` into `computeFourFormsDisplay`, toggle `.hidden` on `#referral-p054-badge` / `#referral-p025-badge` and `#referral-sign-btn` / `#discharge-sign-btn`, render mode-appropriate info lines, clear stale mode status banners on mode toggle, preserve `P054` state in `applyReferralPayload()` during `SIGN_DISCHARGE_FOUR_FORMS`, and extract a shared `triggerFourFormSign(mode)` handler for both buttons.
- Update `hydrateReferralStatus()` initial status message to respect `activeDischargeMode` (e.g., show `"Thiếu P025"` warning banner in `RA_VIEN` mode vs `"Chưa tạo Giấy chuyển tuyến (P054)..."` in `CHUYEN_TUYEN` mode).

### Step 3: Update `extension/src/content/floating-widget.js` & `extension/src/content/content-main.js`
- In `floating-widget.js`:
  - Re-export `computeMucADisplay` alongside `computeCoverSheetDisplay`; update `WIDGET_STYLES` with `.muc-a-section`, `.muc-a-*`, `.referral-p025-badge`, `.discharge-action-btn`, `.fab-discharge-btn`, and `[hidden] { display: none; }` rules for `.referral-p054-badge[hidden]`, `.referral-p025-badge[hidden]`, and mode buttons.
  - Move Mục A UI elements out of `coverSheetSection` into `mucASection` inside `panelConsultation` immediately above `consultExtractSection`, with `.muc-a-check-btn` enabled on `hasContext = Boolean(currentPatientId || currentConsultationId)` and `mucA` loading/error decoupled from `coverSheetState.busy`.
  - Add `referralP025Badge`, `dischargeActionBtn`, and `fabDischargeBtn`; share `triggerSignFourForms(mode)` across card buttons and Speed Dial buttons; call `syncSpeedDialUI()` and clear stale mode-specific status slot inside `setDischargeMode()`.
  - Add `defaultDischargeMode` + `userSelectedDischargeMode` tracking + `setDefaultDischargeMode()`, fix `setPatientId()`/`hide()`, update `syncSpeedDialUI()` roving `tabindex`, update `refreshBtn` Tab 2 click to call both `onCheckMucAStatus` and `onCheckConsultationStatus`, and sync `mucA` when `setCoverSheetState` updates.
- In `content-main.js`:
  - Wire `onSignDischargeFourForms` → `runReferralAction(patientId, MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS, ...)` and `onCheckMucAStatus` (resolving patient ID via `ensureActivePatientResolved()` on consultation-only routes before checking `GET_COVER_SHEET_STATUS`, and updating `mucAChecked: true, mucAError` on failure).
  - Update `formatCoverSheetOutcome` error branch and `runReferralAction` (`GET_REFERRAL_STATUS` mode-aware messages, `no_available_forms` warning style, and `P054` pre-print/metadata preservation on `SIGN_DISCHARGE_FOUR_FORMS`).
  - Wire `(widget?.setDefaultDischargeMode ?? widget?.setDischargeMode)?.(loaded.dischargeMode, { preserveUserSelection: true })` on initial load and `{ preserveUserSelection: false }` in `observeDischargeSettings` listener.

### Step 4: Write the Phase 03 Single Verification Test
- Create `extension/test/v53-phase-03-muc-a-tab2-and-dynamic-mode-ui.test.mjs` covering:
  1. Static DOM/CSS checks on `popup.html`, `popup.css`, and `floating-widget.js`: Tab 1 `Bìa BA & Mục B [HC]` has 0 `Mục A [HC]` badges/buttons; Tab 2 places `muc-a-section` above `consultation-extract-section`; explicit `[hidden] { display: none; }` rules present for `.badge[hidden]`, `.referral-p054-badge[hidden]`, `.referral-p025-badge[hidden]`, and all mode buttons.
  2. Floating Widget + `content-main.js` lifecycle: zero-mount-traffic invariant preserved; Tab 1 Cover Sheet check populates Tab 2 `Mục A [HC]` automatically (while Tab 1 signing `busy` never changes Tab 2 `Mục A` to loading); Tab 2 `.muc-a-check-btn` is enabled on `/bien-ban-hoi-chan/chi-tiet/{id}` (`hasContext`), resolves patientId first, and transitions to `"Lỗi kiểm tra"` on `GET_COVER_SHEET_STATUS` error; `.muc-a-open-btn` opens `EMR_BA012`; `setDefaultDischargeMode` honors `preserveUserSelection` and resets on `setPatientId()` / `hide()`.
  3. Dynamic Mode Toggle on Floating Widget & Speed Dial: switching `Ra viện ↔ Chuyển tuyến` executes `0` RPCs, hides `"Gán kí 4 tờ chuyển tuyến"` & `P054` while showing `"Gán kí 4 tờ ra viện"` & `P025` (both card & Speed Dial, roving `tabindex` synced even when Speed Dial is open), dispatches `SIGN_DISCHARGE_FOUR_FORMS` vs `SIGN_REFERRAL_FOUR_FORMS`, clears stale mode status banners on toggle, formats `GET_REFERRAL_STATUS` in `RA_VIEN` mode & `no_available_forms` warnings, and preserves pre-print `P054` / referral metadata when `SIGN_DISCHARGE_FOUR_FORMS` completes.
  4. Popup UI & Cache Sharing: Tab 1 startup hydrates Cover Sheet + 5-form status (`mucA` cached -> switching to Tab 2 issues **only** `GET_CONSULTATION_STATUS`, 0 duplicate `GET_COVER_SHEET_STATUS`; clicking `#muc-a-check-btn` updates both Tab 2 & Tab 1); opening Popup directly on Consultation route auto-checks `Mục A [HC]` + `P205`; Popup mode toggle updates `#referral-sign-btn` vs `#discharge-sign-btn`, badges, and stale status slot with `0` RPCs.

---

## Files to Create / Modify

- **Modify:** `extension/src/popup/popup.html` — Remove Mục A from Tab 1, add `#muc-a-section` above P205 in Tab 2, add mode-specific P025 badge & `#discharge-sign-btn` in Tab 1.
- **Modify:** `extension/src/popup/popup.css` — Style `.muc-a-section` and add `.badge[hidden]` display rule.
- **Modify:** `extension/src/popup/popup.js` — Wire Tab 2 Mục A [HC] cache-aware hydration, dynamic mode 4-form UI, and `SIGN_DISCHARGE_FOUR_FORMS`.
- **Modify:** `extension/src/content/floating-widget.js` — Move Mục A to Tab 2, add `.muc-a-check-btn`/`.muc-a-open-btn`, add mode-toggled `.discharge-action-btn` & `.fab-discharge-btn`, fix `defaultDischargeMode` reset.
- **Modify:** `extension/src/content/content-main.js` — Wire `onSignDischargeFourForms`, `onCheckMucAStatus`, `setDefaultDischargeMode`, and merged multi-mode state updates.
- **Create (Test Only):** `extension/test/v53-phase-03-muc-a-tab2-and-dynamic-mode-ui.test.mjs` — Single comprehensive file-based test for Phase 03.

---

## Dependencies

- Phase 01 (`computeMucADisplay`, `computeFourFormsDisplay`, `MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS`).
- Phase 02 (`signDischargeFourForms` handler in Service Worker).

---

## Constraints

- Never auto-trigger `GET_COVER_SHEET_STATUS` or `GET_REFERRAL_STATUS` when `floating-widget.js` mounts on patient routes (zero-mount-traffic invariant).
- Never duplicate `Mục A [HC]` HTTP requests when switching from Tab 1 to Tab 2 in Popup if Tab 1 already succeeded.
- **Single-Test Rule:** Do **not** create or run more than one test file for Phase 03. Run **only** `node --test --import ./extension/test/setup.mjs extension/test/v53-phase-03-muc-a-tab2-and-dynamic-mode-ui.test.mjs` and stop for review.

---

## Acceptance Criteria

1. In both Popup and Floating Widget, Tab 1 `Bìa BA & Mục B [HC]` displays only `P478` and `Mục B (P116)` + `"Gán ký Tờ bìa BA + Mục B"`, never showing `"Thiếu Mục A [HC]"` or `"Mở Mục A [HC]"`.
2. In both UIs, Tab 2 (`Làm Hội chẩn`) renders `Mục A [HC]` directly above `Trích biên bản hội chẩn (P205)` with accurate badges (`"Thiếu Mục A [HC]"` / `"Đã ký"` / `"Không có"`) and clickable `"Mở Mục A [HC]"`.
3. Selecting `Chế độ: Ra viện` hides `"Gán kí 4 tờ chuyển tuyến"` & `P054` and displays `"4 tờ Ra viện"` (`P036 | P060 | P1324 | P025`) + `"Gán kí 4 tờ ra viện"` (card & Speed Dial) with `0` API calls; selecting `Chuyển tuyến` reverses cleanly.
4. `extension/test/v53-phase-03-muc-a-tab2-and-dynamic-mode-ui.test.mjs` passes 100%.
