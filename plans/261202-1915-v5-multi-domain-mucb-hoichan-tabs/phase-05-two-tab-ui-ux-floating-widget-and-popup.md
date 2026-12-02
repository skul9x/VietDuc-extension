# Phase 05: 2-Tab WAI-ARIA UI/UX Redesign (Floating Widget & Popup Settings)

**Target Plan:** `261202-1915-v5-multi-domain-mucb-hoichan-tabs`  
**Phase File:** `phase-05-two-tab-ui-ux-floating-widget-and-popup.md`  
**Status:** Completed

---

## Objective

Redesign both the Shadow DOM Floating Speed Dial Widget and the Extension Toolbar Popup around an accessible **WAI-ARIA 2-Tab Interface** (**Tab 1: `Ra viện + Chuyển tuyến`** \| **Tab 2: `Làm Hội chẩn`**), enforce strict conditional visibility of `"Gán ký Trích biên bản hội chẩn"` (`P205`), update Cover Sheet status controls for combined `P478 + P116`, enable multi-domain (`10.212.1.100` + `his.vdug.org`) active-tab detection in `popup.js`, and upgrade Popup Settings with independent **`Tên trưởng khoa*`** and **`Thủ trưởng đơn vị*`** controls plus **`Hội chẩn`** staff pickers via one shared parameterized picker component.

---

## Scope

- Redesign `extension/src/content/floating-widget.js` internal panel markup, CSS tokens, WAI-ARIA tab strip, and public controller API while preserving bottom-left vertical Speed Dial ergonomics, compact footprint, `.textContent` XSS safety, and 2-step `Escape` isolation.
- Redesign `extension/src/popup/popup.html`, `extension/src/popup/popup.css`, and `extension/src/popup/popup.js` with:
  - Origin-aware active tab detection (`10.212.1.100:2320` and `https://his.vdug.org`) and origin status pill.
  - Main View 2-Tab switcher matching Floating Widget structure and copy semantics.
  - Settings Subview splitting `Tên trưởng khoa*` and `Thủ trưởng đơn vị*` into two independent HIS Staff Directory pickers/inputs, plus configurable `Chủ trì`, `Phẫu thuật viên chính` (`PTV chính`), and `Thư ký` (with *"Theo tài khoản đăng nhập"* unset/auto mode).
  - One shared reusable `createStaffPickerController` helper inside `popup.js` driving all staff pickers cleanly without duplicate DOM listener code.
- **Out of scope:** New background endpoints (completed in Phases 01–03) and E2E captured-log regression suite / legacy test alignment (Phase 06).

---

## Requirements

### Functional
1. **Shared WAI-ARIA Tabs Pattern (Widget Shadow Root & Popup DOM):**
   - Tablist and panels MUST live within the same root (`shadowRoot` for Floating Widget; `document` for Popup) so ARIA ID references (`aria-controls`, `aria-labelledby`) remain valid across Shadow DOM boundaries:
     - Container `<div role="tablist" aria-label="Chức năng hỗ trợ HIS">`
     - `<button type="button" role="tab" id="tab-discharge" aria-controls="panel-discharge" aria-selected="true" tabindex="0">Ra viện + Chuyển tuyến</button>`
     - `<button type="button" role="tab" id="tab-consultation" aria-controls="panel-consultation" aria-selected="false" tabindex="-1">Làm Hội chẩn</button>`
     - `<section role="tabpanel" id="panel-discharge" aria-labelledby="tab-discharge">`
     - `<section role="tabpanel" id="panel-consultation" aria-labelledby="tab-consultation" hidden>`
   - Keyboard navigation on `[role="tab"]`:
     - `ArrowRight` / `ArrowLeft`: switches to sibling tab (wrapping around) and calls `.focus()` on the newly active tab button.
     - `Home` / `End`: focuses and activates first / last tab.
   - Public widget methods preserved (`setPatientId`, `hide`, `setResult`, `setError`, `setAutofillBusy`, `setAutofillStatus`, `setDefaultTemplateCase`, `setTemplateCase`, `getTemplateCase`, `setDischargeMode`, `getDischargeMode`, `setCoverSheetBusy`, `setCoverSheetState`, `setReferralBusy`, `setReferralState`, `setPatientAddress`, `getPatientAddress`, `isSpeedDialOpen`, `destroy`) PLUS new methods:
     - `setActiveTab(tabName, { focus = false } = {})` / `getActiveTab()` (`"discharge"` | `"consultation"`).
     - `setRouteContext({ routeType, webOrigin })` (auto-selects `"consultation"` on `consultation_create`/`consultation_detail` ONLY if the user has not manually clicked a tab during the current patient/route session; otherwise respects user selection).
     - `setConsultationBusy(busy)`, `setConsultationAutofillStatus(status)`.
     - `setConsultationExtractBusy(busy)`, `setConsultationExtractState(state)`.
2. **Tab 1 (`Ra viện + Chuyển tuyến`) Layout & Behavior:**
   - **Patient Address + Surgery (`P114`) Header Cards:** Patient `Địa chỉ` chip + Copy button, Surgery `Chẩn đoán` & `Tên PTTT` + individual Copy buttons.
   - **Discharge Autofill Block:** Mode toggle (`Ra viện` | `Chuyển tuyến`), Template Case toggle (`Lưng` | `Cổ`), primary button `Điền thông tin ra viện` (sub-hint noting 14 fields including `11:00:00`), and concise autofill feedback banner.
   - **Combined Cover Sheet + Mục B Block:**
     - Button text: `Gán ký Tờ bìa BA + Mục B` (disabled with busy spinner text `"Đang gán ký P478 & P116..."` while running).
     - Status badges/text displaying both individual form states when available (`P478: Đã ký / Chưa ký` + `Mục B (P116): Đã ký / Chưa ký`), handling partial completion distinctly so user sees if `P478` passed while `P116` needs attention.
   - **Referral Block (`Chuyển tuyến`):**
     - Emphasized when `dischargeMode === "chuyen_tuyen"` (collapsed/subtle or hidden when `ra_vien`, keeping existing v3–v4 compact behavior while keeping referral status readable). Button `Tạo & Ký Giấy chuyển tuyến` + signed status pill (`P054`).
3. **Tab 2 (`Làm Hội chẩn`) Layout & Conditional Signing Visibility:**
   - **Consultation Autofill Card:**
     - Explains clearly *"Điền thông tin Hội chẩn (không tự bấm Lưu)"*.
     - Primary button `Điền thông tin Hội chẩn` (`type="button"`), triggering `onRunConsultationAutofill()` in Widget or sending `MESSAGE_TYPES.RUN_CONSULTATION_AUTOFILL_FROM_POPUP` in Popup.
     - Status banner summarizing filled fields & manual review reminder.
   - **Conditional Trích Biên bản Hội chẩn (`P205`) Card:**
     - Displays current status and renders primary button **`Gán ký Trích biên bản hội chẩn`** (`hidden = !canSign`, disabled = `!canSign || busy`) **strictly ONLY when `state.hasUnsignedExtract === true`**!
     - State matrix:
       - Loading: muted `"Đang kiểm tra Biên bản hội chẩn..."`, sign button `hidden = true`.
       - `hasConsultations === false`: muted `"Chưa có Biên bản hội chẩn"`, sign button `hidden = true`.
       - `hasConsultations === true && hasUnsignedExtract === true`: amber/ready state `"Biên bản #${id} chưa gán ký Trích BBHC (P205)"`, sign button **visible & enabled** (`hidden = false, disabled = false`).
       - `hasConsultations === true && hasUnsignedExtract === false`: green signed badge `"Đã gán ký Trích BBHC (P205)"` (+ `signerName`), sign button **hidden** (`hidden = true`).
       - Error (e.g., `UNAUTHORIZED` or `403`): clear actionable message without losing unsigned button visibility if signing failed mid-attempt.
4. **Popup Multi-Domain Active Tab & Upgraded Settings (`popup.html`, `popup.css`, `popup.js`):**
   - **Multi-Origin Support & Non-HIS Tab Fallback:**
     - Replace `extractPatientIdFromUrl(tab?.url)` single-origin assumptions with `const route = parseHisRoute(tab?.url)`: accept tabs whose `route?.webOrigin` is valid (`http://10.212.1.100:2320` or `https://his.vdug.org`), display compact origin chip in Popup header (`his.vdug.org` or `10.212.1.100`), pass `hisOrigin: route.webOrigin` on ALL background RPCs (`GET_AUTH_STATUS`, `GET_LATEST_SURGERY`, `GET_STAFF_DIRECTORY`, `GET_COVER_SHEET_STATUS`, `ASSIGN_COVER_SHEET_SIGNER`, `GET_REFERRAL_STATUS`, `CREATE_AND_SIGN_REFERRAL`, `GET_CONSULTATION_STATUS`, `RESOLVE_CONSULTATION_PATIENT`).
     - Preserve non-HIS active tab fallback (`route === null`): query `GET_AUTH_STATUS` (inspecting captured tokens across `HIS_ORIGIN_PAIRS`), render session capture status without errors, and bind `"Mở trang HIS"` to the captured origin or default `HIS_WEB_ORIGIN`.
     - If active tab URL is `/bien-ban-hoi-chan/chi-tiet/{id}` (`patientId == null`), call `RESOLVE_CONSULTATION_PATIENT` seamlessly to hydrate Popup Tab 1 & Tab 2 for that patient!
   - **Settings Subview Layout (Clean & Bounded Width ~390px):**
     - **Section A — Mặc định Ra viện:** Template Case (`Đỡ đau lưng` | `Đỡ đau cổ`), Discharge Mode (`Ra viện` | `Chuyển tuyến`).
     - **Section B — Bác sĩ ký & lãnh đạo (Tách biệt):**
       - Fieldset 1: **`Tên trưởng khoa*`** → `departmentHeadCode` + `departmentHeadName` inputs + HIS Staff Search Picker (`Tìm từ danh mục HIS`).
       - Fieldset 2: **`Thủ trưởng đơn vị*`** → `hospitalDirectorCode` + `hospitalDirectorName` inputs + independent HIS Staff Search Picker + quick `"Dùng giống Trưởng khoa"` one-click copy action.
     - **Section C — Nhân sự Hội chẩn:**
       - **`Chủ trì`** (`consultationChairCode` / `consultationChairName` + HIS Staff Search Picker, default `VD01244 - Đỗ Mạnh Hùng`).
       - **`Phẫu thuật viên chính`** (`consultationSurgeonCode` / `consultationSurgeonName` + HIS Staff Search Picker, default `VD01244 - Đỗ Mạnh Hùng`).
       - **`Thư ký`** (`consultationSecretaryCode` / `consultationSecretaryName` + HIS Staff Search Picker + quick `"Theo tài khoản đăng nhập"` clear button setting `""`).
     - Lazy-load HIS Staff Directory (`GET_STAFF_DIRECTORY`) once per Settings open (using active tab's `hisOrigin`), shared across all 5 Staff Pickers!
     - Sticky Save + Reset-to-Defaults footer in Settings subview ensuring controls never clip outside Popup `600px` max height.

### Non-Functional
- **Strict XSS Safety:** Every dynamic Vietnamese name, hospital name, error string, and consultation date MUST be rendered via `.textContent` or `document.createElement` text nodes (zero `.innerHTML` / `insertAdjacentHTML`).
- **Component Modularity:** Implement one parameterized `createStaffPickerController(...)` helper in `popup.js` for all 5 doctor/staff selectors (`departmentHead`, `hospitalDirector`, `chair`, `surgeon`, `secretary`) instead of duplicating search/filter DOM blocks.
- **2-Step `Escape` Isolation (Shadow DOM Aware):** Pressing `Escape` while focus/event originates inside `.card` (detected reliably across Shadow DOM via `e.composedPath()`) stops propagation and closes ONLY the Speed Dial panel cleanly, returning focus to `.fab-launcher-btn` without reaching HIS AntD modals.
- **Responsive Viewport Safety:** Preserve `.card { max-height: calc(100vh - 220px); overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; }` with sticky `.card-header` so expanded widget cards stay cleanly scrollable inside the bottom-left viewport without clipping.

---

## How to Implement

### Step 1: Upgrade `extension/src/content/floating-widget.js`
- Build Shadow DOM structure cleanly with `document.createElement`:
  - `.widget-shell` → `.card` (`hidden` when closed) + Speed Dial controls preserving `.fab-referral-btn`, `.fab-cover-btn` (plus optional `.fab-consult-btn` opening Tab 2), `.fab-btn`, and `.fab-launcher-btn`.
  - Keep zero-mount-traffic invariant: opening/expanding `.widget-shell` or switching tabs invokes lazy load callbacks (`onOpenWidget`, `onTabChange`), never pre-fetching on collapsed mount.
  - Inside `.card`: header bar + `[role="tablist"]` (`tab-discharge`, `tab-consultation`) + `tabpanel#panel-discharge` + `tabpanel#panel-consultation`.
- Wire `activateTab(tabName, { moveFocus, userInitiated })` managing `aria-selected`, `tabindex` (`0`/`-1`), `.hidden`, and `ArrowLeft`/`ArrowRight`/`Home`/`End` keydown handlers inside `[role="tablist"]`.
- Build Consultation UI blocks inside `#panel-consultation` including strict `.hidden = !Boolean(state.hasUnsignedExtract)` toggling on `signExtractBtn`.
- Update Cover Sheet button label (`Gán ký Tờ bìa BA + Mục B`) and sub-badges (`P478` & `Mục B`).

### Step 2: Update `extension/src/content/content-main.js` Tab Context Binding
- Pass `routeType` and `webOrigin` to `widget.setRouteContext(...)` on route transitions.
- Wire `widget` callbacks:
  - `onRunConsultationAutofill` → `handleRunConsultationAutofill`
  - `onSignConsultationExtract` → `handleSignConsultationExtract`
- Push `consultationStatus` updates returned by `GET_CONSULTATION_STATUS` directly into `widget.setConsultationExtractState(data)`.

### Step 3: Upgrade `extension/src/popup/popup.html` and `extension/src/popup/popup.css`
- Update Main View with identical 2-Tab WAI-ARIA tablist & panels (`Ra viện + Chuyển tuyến` | `Làm Hội chẩn`), origin pill, `Gán ký Tờ bìa BA + Mục B`, `Điền thông tin Hội chẩn`, and conditional `Gán ký Trích biên bản hội chẩn`.
- Update Settings View with 2 distinct fieldsets (`Tên trưởng khoa*` and `Thủ trưởng đơn vị*`) and 3 Hội chẩn personnel pickers + sticky bottom Save/Reset footer.
- Add crisp, compact Tab & Fieldset CSS styles inside `popup.css` tuned for `392px` width and smooth vertical scrolling (`max-height: 580px`).

### Step 4: Upgrade `extension/src/popup/popup.js`
- Implement `setupAriaTabs(root, onTabSwitch)` cleanly managing keyboard/mouse tab state.
- Implement `createStaffPickerController(config, { getStaffCatalog })` supporting live search by `ma` / `ten` (accent-insensitive), manual inputs, and clear/copy quick buttons across all 5 staff fields (`departmentHead`, `hospitalDirector`, `chair`, `surgeon`, `secretary`).
- Update Popup startup initialization using `parseHisRoute(activeTab.url)` + optional `RESOLVE_CONSULTATION_PATIENT`, forwarding `hisOrigin` cleanly across all RPCs and `chrome.tabs.sendMessage(activeTab.id, ...)`.

---

## Files to Create / Modify

- **Modify:** `extension/src/content/floating-widget.js` — Redesign Shadow DOM card with WAI-ARIA 2-Tab switcher, updated `P478 + P116` badge area, Consultation autofill trigger, and strict conditional `Gán ký Trích biên bản hội chẩn` button.
- **Modify:** `extension/src/content/content-main.js` — Connect `setRouteContext`, `setConsultationBusy`, `setConsultationAutofillStatus`, `setConsultationExtractBusy`, `setConsultationExtractState` widget callbacks/setters cleanly.
- **Modify:** `extension/src/popup/popup.html` — 2-Tab Main View + split Trưởng khoa / Thủ trưởng đơn vị + Hội chẩn personnel Settings markup.
- **Modify:** `extension/src/popup/popup.css` — Compact 2-Tab design, accessible focus rings, scrollable settings layout with sticky save footer.
- **Modify:** `extension/src/popup/popup.js` — Multi-origin active-tab resolution, WAI-ARIA tab controller, parameterized 5-picker staff search component, split settings load/save, and Tab 2 Popup actions.
- **Create (Test Only):** `extension/test/v5-phase-05-two-tab-ui-and-popup.test.mjs` — Phase 05 test suite.

---

## Dependencies

- Phases 01–04 (`parseHisRoute`, `MESSAGE_TYPES`, `sanitizeDischargeSettings`, `content-main.js` handlers, `consultation-service` response shapes).

---

## Constraints

- ARIA IDs (`aria-controls`, `aria-labelledby`) MUST never cross Shadow DOM boundaries; `tablist`, `tab`s, and `tabpanel`s live inside the same Shadow Root in `floating-widget.js`.
- All DOM rendering uses `.textContent` (zero `.innerHTML` interpolation of API data).
- Popup width/height must remain ergonomic inside standard Chrome extension popups (`<= 420px` wide, scrollable body within `<= 600px` height).
- Sign button for `Trích biên bản hội chẩn` MUST be hidden (`hidden = true`) whenever `hasUnsignedExtract !== true`.

---

## Acceptance Criteria

1. Floating Widget renders WAI-ARIA tabs (`Ra viện + Chuyển tuyến` and `Làm Hội chẩn`) inside its Shadow Root with working `ArrowRight`/`ArrowLeft`/`Home`/`End` keyboard switching, `aria-selected`, and roving `tabindex`.
2. In Tab 2 (`Làm Hội chẩn`), `"Gán ký Trích biên bản hội chẩn"` button is hidden when patient has 0 consultations or all signed (`hasUnsignedExtract: false`), and visible & clickable when `hasUnsignedExtract: true`.
3. Pressing `Escape` inside an open Widget card closes ONLY the Speed Dial card and calls `stopPropagation()` so host HIS dialogs do not receive `Escape`.
4. Opening Popup on either `https://his.vdug.org/...` or `http://10.212.1.100:2320/...` recognizes the active patient (including `/bien-ban-hoi-chan/chi-tiet/{id}` via `RESOLVE_CONSULTATION_PATIENT`), scopes requests to that tab's `hisOrigin`, and auto-switches or lets user toggle cleanly between Tab 1 & Tab 2.
5. Popup Settings loads, picks independently from HIS staff catalog, edits, and saves distinct `Tên trưởng khoa*`, `Thủ trưởng đơn vị*`, `Chủ trì`, `Phẫu thuật viên chính`, and `Thư ký` (including unset `"Theo tài khoản đăng nhập"` mode) cleanly to `chrome.storage.local`.

---

## Comprehensive File-Based Test

- **Test File:** `extension/test/v5-phase-05-two-tab-ui-and-popup.test.mjs`
- **Execution Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v5-phase-05-two-tab-ui-and-popup.test.mjs`
- **Required Test Cases Covered Inside This Single File:**
  1. **Floating Widget WAI-ARIA 2-Tab & Keyboard Navigation:** Mounts `createFloatingWidget` in jsdom Shadow DOM; verifies `role="tablist"`, `role="tab"`, `role="tabpanel"`, `aria-selected`, roving `tabindex`, `ArrowRight`/`ArrowLeft`/`Home`/`End` switching + focus movement, and auto-switch vs manual pin on `setRouteContext`.
  2. **Conditional `Trích BBHC (P205)` Button Visibility & Combined `P478 + P116` Status:** Drives `setConsultationExtractState` through `(no BBHC -> hidden)`, `(unsigned BBHC -> visible & clickable)`, `(signed -> hidden + signed pill)`, and verifies `setCoverSheetState` renders both `P478` and `P116` status indicators safely with XSS payloads escaped via `.textContent`.
  3. **Speed Dial 2-Step `Escape` Isolation:** Confirms `Escape` closes the Widget card while preventing event propagation to `document`.
  4. **Popup Multi-Domain Initialization & 2-Tab Actions:** Loads `popup.html` + `popup.js` with mocked `chrome.tabs.query` (testing both `https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/134593` and `http://10.212.1.100:2320/...`), verifies `RESOLVE_CONSULTATION_PATIENT`, `hisOrigin` forwarding, Popup Tab 2 actions (`RUN_CONSULTATION_AUTOFILL_FROM_POPUP`, `SIGN_CONSULTATION_EXTRACT`), and conditional Popup button visibility.
  5. **Popup Split Settings & Staff Picker Persistence:** Opens Settings subview, sets `Tên trưởng khoa*` (`VD01111`) independently from `Thủ trưởng đơn vị*` (`VD02222`), sets `Chủ trì`/`PTV`, sets `Thư ký` via both Staff Picker and `"Theo tài khoản đăng nhập"` clear button, clicks Save, and verifies `chrome.storage.local` persists all independent keys cleanly.
