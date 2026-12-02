# Phase 04: Consultation DOM Autofill Engine & Content Controller Wiring

**Target Plan:** `261202-1915-v5-multi-domain-mucb-hoichan-tabs`  
**Phase File:** `phase-04-consultation-autofill-and-content-wiring.md`  
**Status:** Completed

---

## Objective

Build the resilient DOM Locator and Autofill Engine for HIS Consultation (`Biên bản hội chẩn thông qua mổ`) screens and modals—first executing the required trigger sequence (`Cấp hội chẩn`="Hội chẩn khoa" → `Tiên lượng`="Nặng" → `Loại hội chẩn`="Hội chẩn thông qua mổ") and awaiting the HIS form DOM swap before locating and filling the 2-column surgical controls (`Mời khoa hội chẩn *`, `Chủ trì *`, `Thư ký *`, `2. Tóm tắt tình trạng trước mổ *`, `3. Xét nghiệm *`, `4. Hình ảnh X-quang, CT-Scanner *`, `2. Chẩn đoán trước Phẫu thuật *`, `4. Dự kiến phương pháp phẫu thuật`, `11. Ý kiến thông qua duyệt mổ`, `12. Loại PT *`="Theo yêu cầu", `13. Phẫu thuật viên chính *`) without ever clicking `Lưu [F4]`—and wire Consultation Autofill, Conditional Trích BBHC (`P205`) signing, Combined Cover Sheet + Mục B (`P478 + P116`) feedback, and multi-origin route state into `content-main.js`.

---

## Scope

- Create `extension/src/content/consultation-modal-locator.js` to locate active Consultation forms cleanly whether rendered as a standalone route page (`/bien-ban-hoi-chan/them-moi` or `/chi-tiet/{id}`) OR inside an Ant Design modal (`.ant-modal-content`), map each `CONSULTATION_FIELD_SPEC` (normalizing numbered prefixes like `2. `, `12. `, `*`, `:`) to its `.ant-select` / `.ant-select-multiple` / `<textarea>` DOM control, and inspect surgical body field occupancy safely.
- Create `extension/src/content/consultation-autofill-engine.js` to run the two-phase sequence (`Phase A`: ordered triggers + async DOM swap wait → `Phase B`: department multi-select, staff/type selects, `<textarea>` editors), extract optional DOM patient demographics as fallback when API fields are absent, coordinate the Conflict Dialog for populated body fields after swap, and verify written values while strictly never clicking `Lưu [F4]`.
- Refactor `extension/src/content/discharge-autofill-engine.js` / `discharge-modal-locator.js` shared DOM helpers (or import small reusable AntD helpers from shared content utilities—keeping files flat under `extension/src/content/`—without duplicating AntD option selection or Shadow DOM exclusion logic).
- Generalize `extension/src/content/discharge-conflict-modal.js` with optional configurable `title`, `subtitle`, and `emptyOnlyLabel` parameters so both `Thông tin ra viện` and `Biên bản hội chẩn` reuse the exact same Shadow DOM accessible conflict dialog.
- Upgrade `extension/src/content/content-main.js` to handle enriched SPA route events (`routeType`, `patientId`, `consultationId`, `webOrigin`), resolve `patientId` automatically on `/bien-ban-hoi-chan/chi-tiet/{id}`, forward `hisOrigin` on all background messages, coordinate Consultation Status / Autofill / `P205` Signing, and surface combined `P478 + P116` statuses cleanly.
- **Out of scope:** Shadow DOM Floating Widget 2-Tab markup/CSS redesign and Popup Settings UI (Phase 05 — note: Phase 04 wires the controller methods against a clean widget contract that Phase 05 exposes visually).

---

## Requirements

### Functional
1. **Dual-Mode Consultation Container Locator (`consultation-modal-locator.js`):**
   - `findConsultationContainer(doc = document)`:
     - Exclude our own extension Shadow hosts (`#his-surgery-helper-root`, `#his-discharge-conflict-root`).
     - **Priority 1 (Modal Window):** Inspect open `.ant-modal-content` elements whose `.ant-modal-title` or visible form labels contain >= 2 normalized consultation markers (`"loai hoi chan"`, `"cap hoi chan"`, `"tien luong"`, `"tom tat tinh trang truoc mo"`, `"hinh anh x-quang"`, `"du kien phuong phap phau thuat"`, `"y kien thong qua duyet mo"`, `"bien ban hoi chan"`).
     - **Priority 2 (Full Route Page):** Search visible main form workspace (`main`, `.ant-form`, `form`, or `doc.body` excluding overlays/extension hosts) containing >= 3 consultation form labels (`"loai hoi chan"`, `"cap hoi chan"`, `"tien luong"`, `"moi khoa hoi chan"`, `"tom tat tinh trang truoc mo"`, `"du kien phuong phap phau thuat"`, `"chu tri"`, `"thu ky"`).
     - Returns `{ container, mode: "modal" | "page" } | null`.
   - `locateConsultationFieldControl(container, spec)`:
     - Match HIS AntD `.ant-form-item`, `.ant-row`, or label-wrapper containers by normalized accent-stripped `labelAliases` (explicitly stripping leading `"N. "` numbering `/^\d+\.\s*/`, trailing `*`, and `:`) matching both live surgical labels and shorthand fallback aliases (e.g., `"Cấp hội chẩn"`, `"Tiên lượng"`, `"Loại hội chẩn"`, `"Mời khoa hội chẩn"`, `"Chủ trì"`, `"13. Phẫu thuật viên chính"` / `"PTV chính"`, `"Thư ký"`, `"12. Loại PT"`, `"2. Tóm tắt tình trạng trước mổ"`, `"3. Xét nghiệm"`, `"4. Hình ảnh X-quang, CT-Scanner"`, `"2. Chẩn đoán trước Phẫu thuật"`, `"4. Dự kiến phương pháp phẫu thuật"`, `"11. Ý kiến thông qua duyệt mổ"`).
     - Identify underlying `controlType` consistently (`"single_select"` via `.ant-select:not(.ant-select-multiple)` + search `<input>` + `.ant-select-selection-item`, `"multi_select"` via `.ant-select-multiple` + `.ant-select-selection-item` tags + `.ant-select-selection-search-input`, `"text_input"` via `input:not([type="checkbox"]):not([type="radio"])`, `"textarea"`, or `[contenteditable="true"]`).
   - `inspectConsultationFormOccupancy(container, specs)`:
     - Classify writable body controls (`phase === "body"`, ignoring read-only/HIS pre-filled `1. Chẩn đoán`, `3. Bệnh kèm theo`, disabled `5. Nhóm máu`, `Ngày hội chẩn`) into:
       - `occupiedFields`: non-optional body template fields (`fillMode !== "if_empty_only"`) that already hold non-placeholder user text (note: placeholder `"................."` counts as empty/placeholder so re-running or filling templates doesn't falsely block!).
       - `emptyFields`: writable body controls currently empty or holding only placeholders.
       - `preservedIfEmptyFields`: optional `if_empty_only` fields if rendered in current HIS mode and already non-empty.
       - `missingSpecs`: required `phase: "body"` controls missing from DOM; `optionalMissingSpecs`: `optional: true` `"Hội chẩn thường"`-only controls absent in `"Hội chẩn thông qua mổ"` mode (ignored silently).
2. **Two-Phase Consultation Autofill Engine (`consultation-autofill-engine.js`):**
   - Extract shared AntD control writers cleanly (exporting small reusable helpers like `setNativeControlValue`, `writeSingleSelectByQueries`, `writeMultiSelectByQueries`, `writeTextControl` cleanly without breaking `discharge-autofill-engine.js` public API).
   - **Mandatory Execution Sequence:**
     1. **Phase A — Trigger Header Selects (`capHoiChan` → `tienLuong` → `loaiHoiChan`) & Await Swap:**
        - Step 1: Select `Cấp hội chẩn` = `"Hội chẩn khoa"` (loads patient-department staff filter on HIS).
        - Step 2: Select `Tiên lượng` = `"Nặng"` (exact option text match `"Nặng"`, NOT `"Rất nặng"`!).
        - Step 3: If `Loại hội chẩn` is not already `"Hội chẩn thông qua mổ"`, select `"Hội chẩn thông qua mổ"` and **await the async HIS form DOM swap** (`waitForConsultationSurgicalSwap` via `MutationObserver`/short poll until surgical markers such as `"2. Tóm tắt tình trạng trước mổ"` or `"12. Loại PT"` render, up to `4000ms`), because HIS unmounts `"Hội chẩn thường"` and remounts the 2-column surgical layout!
     2. **Post-Swap Occupancy Check Callback (or caller-invoked conflict resolution):**
        - Run `inspectConsultationFormOccupancy` **after** `"Hội chẩn thông qua mổ"` mounts so initial `/them-moi` `"Hội chẩn thường"` text never triggers false conflict prompts, while existing `/chi-tiet/{id}` surgical data cleanly triggers `showDischargeConflictModal`.
     3. **Phase B — Body Selects & `<textarea>` Templates:**
        - `Mời khoa hội chẩn *` (`multi_select`): inspect `.ant-select-selection-item` tags first; if patient's department isn't already tagged, search `[department.name, department.shortName, department.code]` inside `.ant-select-dropdown:not(.ant-picker-dropdown-hidden)` and click the matching department option (closing dropdown afterward).
        - Staff selects (`Chủ trì *`, `Thư ký *`, `13. Phẫu thuật viên chính *`): query by `[role.display, role.code, role.name]` inside `.ant-select-dropdown:not(.ant-picker-dropdown-hidden)` (scoped ONLY to the opened dropdown, falling back to `aria-owns` / active portal). Match `.ant-select-item-option` containing `role.code` (case-insensitive) or normalized `role.name`. Note `Thư ký *` defaults empty after swap, so always select logged-in user unless pre-selected identically.
        - `12. Loại PT *`: select option matching `"Theo yêu cầu"`.
        - Surgical `<textarea>` templates (`2. Tóm tắt tình trạng trước mổ *`, `3. Xét nghiệm *`, `4. Hình ảnh X-quang, CT-Scanner *`, `2. Chẩn đoán trước Phẫu thuật *`, `4. Dự kiến phương pháp phẫu thuật`, `11. Ý kiến thông qua duyệt mổ`).
   - **Patient DOM Demographics Fallback (`readConsultationDemographicsFromDom`):**
     - When background API demographics omit gender or age, scan visible patient banner text (`/\b(Nam|Nữ)\b/` and `/\b(\d{1,3})\s*tuổi\b/i` handling adjacent inline spans like `"PHẠM VĂN CHÚC (Nam - 74 tuổi - 08/06/1952)"`) safely before building final fallback templates.
   - **Conflict Mode & Zero Auto-Save Guarantee:**
     - Support `mode: "only_empty" | "overwrite_all"` on writable body template controls; never touch HIS pre-filled `1. Chẩn đoán`, `3. Bệnh kèm theo`, disabled `5. Nhóm máu`, or `Ngày hội chẩn *`, and NEVER query or click `"Lưu"` / `"Lưu [F4]"` / `"Quay lại [ESC]"`.
3. **Reusable Conflict Dialog (`discharge-conflict-modal.js`):**
   - Preserve `showDischargeConflictModal(options)` export signature and default Ra viện copy when `title` / `subtitle` are omitted.
   - Accept optional `{ title, subtitle, confirmOverwriteLabel, confirmEmptyOnlyLabel }` so Consultation invokes the exact same Shadow DOM accessible dialog with title `"Biên bản hội chẩn đã có dữ liệu"`.
4. **Content Script Orchestration (`content-main.js`):**
   - Accept enriched route updates from `observeSpaRouteChanges`:
     `{ url, patientId, consultationId, routeType, webOrigin, apiOrigin }`.
   - Add small helper `sendRuntimeMessage(type, extra = {})` that automatically attaches `hisOrigin: currentRoute.webOrigin` on every outgoing background request.
   - **Zero-Mount-Traffic Invariant:** Preserve the v3/v4 rule that `initContentApp` does **zero background API calls** while the Floating Widget stays collapsed on initial mount (`P114`, `P478 + P116`, `P054`, and `P205` fetch lazily only when the user expands the widget, switches into Tab 1 / Tab 2, or opens the Popup / invokes an action).
   - When `routeType === "consultation_detail"` and `!patientId` while `consultationId` is valid:
     - Invoke `RESOLVE_CONSULTATION_PATIENT` (`{ consultationId, hisOrigin }`) lazily on first widget expand / Consultation tab open / autofill trigger / extract sign with a stale-request navigation generation token guard (ignoring outdated responses if user navigated quickly).
     - Once `nbDotDieuTriId` resolves, cache `patientId` on current route state and hydrate the active tab lazily (`P114` / `P478 + P116` / `P054` for Tab 1; `GET_CONSULTATION_STATUS` for Tab 2) without burst-polling inactive tabs!
   - Wire action handlers exposed to Widget & Popup triggers:
      - `handleRunConsultationAutofill()`: fetches `GET_CONSULTATION_CONTEXT`, locates consultation container (`findConsultationContainer`), displays non-intrusive guidance if user hasn't opened Biên bản hội chẩn (`"Vui lòng mở màn hình Thêm mới / Chi tiết Biên bản hội chẩn trên HIS"`), executes two-phase engine (`Cấp hội chẩn` → `Tiên lượng` → `Loại hội chẩn`="Hội chẩn thông qua mổ" + await DOM swap → inspect occupancy → invoke `showDischargeConflictModal` only if surgical body fields are occupied → fill Phase B body controls), and updates UI status (`"Đã điền X trường Hội chẩn (Chưa lưu — vui lòng kiểm tra trước khi Lưu)"`).
     - `handleSignConsultationExtract()`: invokes `SIGN_CONSULTATION_EXTRACT` (`{ patientId, consultationId, hisOrigin }`), handles loading state & error states, and triggers immediate `GET_CONSULTATION_STATUS` refresh so the conditional `Gán ký Trích biên bản hội chẩn` button hides smoothly once Cap 1 is signed.
     - Update `handleAssignCoverSheet()` status formatting to summarize both `P478` and `P116` outcomes clearly (`created`/`already_signed`/`partial`).
   - Accept `MESSAGE_TYPES.RUN_CONSULTATION_AUTOFILL_FROM_POPUP` inside `chrome.runtime.onMessage` alongside existing `RUN_DISCHARGE_AUTOFILL_FROM_POPUP`.

### Non-Functional
- **Content Module Flat Structure:** All new JS files placed directly inside `extension/src/content/` matching `manifest.json` `"src/content/*.js"`.
- **Safe Concurrency:** Navigation generation counters prevent race conditions if user navigates rapidly between LAN / `his.vdug.org` tabs or switches patient IDs mid-fetch.
- **UI/Browser Independence during Tests:** All DOM locators, writers, and `content-main.js` handlers accept injectable `doc`, `win`, `runtime`, `sendMessage`, and timers.

---

## How to Implement

### Step 1: Extract Shared AntD DOM Helpers & Refactor Conflict Modal
- Either extract reusable AntD dropdown/input helpers (`normalizeLabelText`, `writeSingleSelectOption`, `writeTextControl`, `isControlVisible`) into a tiny shared content helper `extension/src/content/antd-dom-helpers.js` (directly under `extension/src/content/*.js`, matched automatically by `web_accessible_resources`) OR export clean reusable helpers from `discharge-autofill-engine.js` and `discharge-modal-locator.js`. Creating `extension/src/content/antd-dom-helpers.js` prevents code duplication between Discharge and Consultation autofill engines while keeping both clean and small.
- Parameterize `title`, `subtitle` inside `extension/src/content/discharge-conflict-modal.js`.

### Step 2: Create `extension/src/content/consultation-modal-locator.js`
- Define label matcher specs derived from `CONSULTATION_FIELD_SPECS`.
- Implement `findConsultationContainer`, `locateConsultationFieldControl` (normalizing `N. ` prefixes + supporting `.ant-select-multiple`), `readConsultationControlValue`, and `inspectConsultationFormOccupancy` cleanly handling `.ant-modal-content` vs page-route `.ant-form` / form layouts and ignoring `#his-surgery-helper-root` and `#his-discharge-conflict-root`.

### Step 3: Create `extension/src/content/consultation-autofill-engine.js`
- Implement `readConsultationDemographicsFromDom(doc)`, `waitForConsultationSurgicalSwap(...)`, and two-phase `autofillConsultationForm({ container, payload, resolveConflictMode, deps })`.
- Execute `Cấp hội chẩn` ("Hội chẩn khoa") → `Tiên lượng` ("Nặng") → `Loại hội chẩn` ("Hội chẩn thông qua mổ") + await DOM swap BEFORE occupancy inspection & Phase B body filling (`Mời khoa hội chẩn *`, `12. Loại PT *`="Theo yêu cầu", `<textarea>` surgical fields).
- Enforce zero auto-save (`Lưu` / `Lưu [F4]` / `Quay lại [ESC]` are never targeted or clicked) and skip missing `"Hội chẩn thường"`-only `if_empty_only` fields silently.

### Step 4: Wire Everything into `extension/src/content/content-main.js`
- Update state tracking for `currentRoute` (`webOrigin`, `patientId`, `consultationId`, `routeType`) and `consultationStatus` (`hasConsultations`, `hasUnsignedExtract`, `targetConsultation`, etc.).
- Add `RESOLVE_CONSULTATION_PATIENT` async lookup on `consultation_detail` routes without `?nbDotDieuTriId=`.
- Wire `handleRunConsultationAutofill`, `handleSignConsultationExtract`, `RUN_CONSULTATION_AUTOFILL_FROM_POPUP`, and updated `P478 + P116` Cover Sheet feedback messages.
- Forward `hisOrigin: currentRoute.webOrigin` cleanly in all `chrome.runtime.sendMessage` payloads.

---

## Files to Create / Modify

- **Create:** `extension/src/content/antd-dom-helpers.js` — Shared AntD label normalization, portal dropdown query, single-select writer, and textarea/contenteditable writers reused by Discharge & Consultation engines (zero duplication).
- **Modify:** `extension/src/content/discharge-modal-locator.js` & `extension/src/content/discharge-autofill-engine.js` — Consume shared helpers from `antd-dom-helpers.js` without changing existing exports.
- **Modify:** `extension/src/content/discharge-conflict-modal.js` — Parameterize optional dialog title/subtitle props while preserving default Discharge behavior.
- **Create:** `extension/src/content/consultation-modal-locator.js` — Page & modal consultation form detection, control location, and occupancy inspection.
- **Create:** `extension/src/content/consultation-autofill-engine.js` — Consultation DOM autofill orchestrator with strict `if_empty_only` protection and zero auto-save guarantee.
- **Modify:** `extension/src/content/content-main.js` — Route patient resolution for `chi-tiet/{id}`, `hisOrigin` forwarding, Consultation status/autofill/extract signing flows, and `P478 + P116` cover sheet status handling.
- **Create (Test Only):** `extension/test/v5-phase-04-consultation-autofill-and-content-wiring.test.mjs` — Phase 04 test suite.

---

## Dependencies

- Phase 01 (`parseHisRoute`, `observeSpaRouteChanges`, `MESSAGE_TYPES`).
- Phase 02 (`discharge-autofill-engine.js` DatePicker baseline & combined `P478 + P116` response shape).
- Phase 03 (`CONSULTATION_FIELD_SPECS`, `buildConsultationAutofillPayload`, background handlers).

---

## Constraints

- **Strictly NO Auto-Save:** The `"Lưu"` / `"Lưu [F4]"` button MUST have 0 clicks across all code paths in `consultation-autofill-engine.js` and `content-main.js`.
- **Safe Clinical Data Preservation:** Never overwrite HIS pre-filled surgical controls (`1. Chẩn đoán`, `3. Bệnh kèm theo`, disabled `5. Nhóm máu`, `Ngày hội chẩn *`) or any non-empty `if_empty_only` values.
- **Shadow DOM & Modal Isolation:** Locators must ignore `#his-surgery-helper-root` and `#his-discharge-conflict-root`, and must never close HIS overlays via `Escape`.

---

## Acceptance Criteria

1. `findConsultationContainer` accurately detects HIS Consultation forms in both standalone page mode (`/them-moi`, `/chi-tiet/{id}`) and AntD modal overlay mode while ignoring extension Shadow roots.
2. `autofillConsultationForm` executes ordered Phase A triggers (`Cấp hội chẩn`="Hội chẩn khoa" → `Tiên lượng`="Nặng" → `Loại hội chẩn`="Hội chẩn thông qua mổ"), waits cleanly for surgical form DOM swap, then fills `Mời khoa hội chẩn *` (patient department), `Chủ trì *`, `13. Phẫu thuật viên chính *`, `Thư ký *`, `12. Loại PT *`="Theo yêu cầu", and `<textarea>` fields (`2. Tóm tắt tình trạng trước mổ *` with Gender+Age, typo-free `3. Xét nghiệm *`, `4. Hình ảnh X-quang, CT-Scanner *`, `2. Chẩn đoán trước Phẫu thuật *`, `4. Dự kiến phương pháp phẫu thuật`, `11. Ý kiến thông qua duyệt mổ`) accurately in both `"only_empty"` and `"overwrite_all"` modes.
3. HIS pre-filled fields (`1. Chẩn đoán`, `3. Bệnh kèm theo`, disabled `5. Nhóm máu`) remain untouched even during `"overwrite_all"`, and optional `"Hội chẩn thường"`-only fields missing after swap cause zero errors.
4. Conflict dialog launches cleanly when template fields already hold data, allowing the clinician to cancel, fill empty only, or overwrite template fields.
5. Navigating to `/bien-ban-hoi-chan/chi-tiet/134593` on `https://his.vdug.org` triggers zero API calls while collapsed on mount; when the user expands the widget (or opens Popup / invokes autofill or extract signing), `RESOLVE_CONSULTATION_PATIENT` → discovers `patientId: "587722"` → lazily hydrates statuses with `hisOrigin: "https://his.vdug.org"`, executes `SIGN_CONSULTATION_EXTRACT`, and refreshes unsigned state immediately — with 0 clicks on `"Lưu"`.

---

## Comprehensive File-Based Test

- **Test File:** `extension/test/v5-phase-04-consultation-autofill-and-content-wiring.test.mjs`
- **Execution Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v5-phase-04-consultation-autofill-and-content-wiring.test.mjs`
- **Required Test Cases Covered Inside This Single File:**
  1. **Dual-Mode Consultation Locator:** Tests `findConsultationContainer` across `(a)` page route `/bien-ban-hoi-chan/them-moi` DOM, `(b)` AntD modal overlay DOM, and `(c)` non-consultation page (returns `null`), confirming `#his-surgery-helper-root` is ignored.
  2. **Two-Phase Consultation DOM Swap & Autofill Guard:** Simulates switching from initial `"Hội chẩn thường"` form to `"Hội chẩn thông qua mổ"` (unmounting `"Hội chẩn thường"` fields and mounting `1..5` + `1..16` surgical layout), verifies trigger order `Cấp hội chẩn` ("Hội chẩn khoa") → `Tiên lượng` ("Nặng", exact match not matching `"Rất nặng"`) → `Loại hội chẩn` ("Hội chẩn thông qua mổ") before occupancy check, verifies `Mời khoa hội chẩn *` `.ant-select-multiple` department tag selection (`TRUNG TÂM PHẪU THUẬT CỘT SỐNG`), `Chủ trì *`/`13. Phẫu thuật viên chính *`/`Thư ký *`, `12. Loại PT *` ("Theo yêu cầu"), Gender+Age banner extraction (`PHẠM VĂN CHÚC (Nam - 74 tuổi - ...)`), pre-filled `1. Chẩn đoán`/`3. Bệnh kèm theo` preservation, and strict assertion `saveButtonClickCount === 0`.
  3. **Conflict Modal Reuse Verification:** Verifies `showDischargeConflictModal` renders custom Consultation title when invoked with `{ title: "Biên bản hội chẩn đã có dữ liệu" }` and preserves default Discharge title when omitted.
  4. **Content Main Orchestration on `https://his.vdug.org/bien-ban-hoi-chan/chi-tiet/134593`:** Simulates `initContentApp` with mocked Chrome runtime/route, asserts 0 mount-time network/runtime fetches while widget is collapsed, then expands widget/triggers Tab 2 verifying `RESOLVE_CONSULTATION_PATIENT` -> `"587722"`, verifies `hisOrigin: "https://his.vdug.org"` on all runtime calls, runs `RUN_CONSULTATION_AUTOFILL_FROM_POPUP`, executes `SIGN_CONSULTATION_EXTRACT`, verifies post-sign `GET_CONSULTATION_STATUS` refresh, and verifies `P478 + P116` combined status formatting.
