# Phase 02: HIS Discharge Modal DOM Locator & Control Autofill Engine

> **Status:** Completed (2026-11-26) — Verified via `extension/test/discharge-phase-02-dom-autofill-engine.test.mjs` (5/5 tests passing).

## Objective
Provide a reliable, label-driven DOM inspection and autofill engine within the Content Script layer that locates the open `"Thông tin ra viện"` modal on the live HIS web application, checks existing field values on demand, expands `"Thông tin khác"`, and populates every React, `contenteditable`, and Ant Design `v4.24.14` control accurately without submitting the form.

## Scope
- Active modal resolution distinguishing the visible `"Thông tin ra viện"` modal from closed/background modals and other mounted modals (specifically `"Kết thúc điều trị"`).
- Resilient Vietnamese-label-based DOM locators for all 13 target fields inside the modal.
- Pre-fill occupancy inspection that runs strictly upon explicit autofill invocation and reports which target fields already contain non-empty data.
- Sequential, React-synchronized field writers covering `<textarea>`, custom React `contenteditable="true"` editors (plain text and bold-formatted HTML), single searchable AntD `Select` (`Tình trạng ra viện*`, `Kết quả điều trị*`, `Loại hẹn khám`, `Tên trưởng khoa*`, `Thủ trưởng đơn vị*`), multi-tag AntD `Select` (`Phòng hẹn khám`), and automatic expansion of the collapsible `"Thông tin khác"` section.
- Per-field execution result reporting (filled, skipped, missing control, or missing dropdown option).
- Out of scope: Toolbar Popup UI, Shadow DOM Floating Widget buttons, conflict confirmation modal UI, and browser-wide settings persistence UI.

## Requirements
### Functional
- **Accurate Modal Detection:**
  - Identify the `"Thông tin ra viện"` modal only when its `.ant-modal-wrap` is actively visible (`display !== "none"`) and its header title matches `"Thông tin ra viện"`.
  - Return a clear `"MODAL_NOT_OPEN"` status if no matching visible modal exists (including when only `"Kết thúc điều trị"` or closed modals are present in the DOM). Never auto-click buttons on the HIS page to open the modal.
- **Resilient Field Location (No Fragile Selectors):**
  - Locate every target field relative to its visible Vietnamese label text and stable Ant Design / HTML structure (`.ant-select`, `[contenteditable="true"]`, `textarea.ant-input`, `.ant-collapse-header`).
  - Handle the duplicate `id` quirk on `"Lời dặn bác sĩ"` so the inner `<textarea>` (`ant-select-selection-search-input`) is targeted rather than its outer wrapper `div`.
  - Automatically detect whether the `"Thông tin khác"` `.ant-collapse` section is collapsed (`aria-expanded="false"`) and expand it prior to interacting with `"Tên trưởng khoa*"` or `"Thủ trưởng đơn vị*"`.
- **On-Demand Non-Empty Field Detection:**
  - Provide an inspection step returning the list of target fields that currently hold non-empty values (checking `.value` for textareas, visible text content for `contenteditable` editors, selected item text for single Selects, and existing selected tags for multi-tag Selects).
  - Support two execution modes:
    - `"fill_empty_only"`: Populate only fields whose current value is empty, leaving all already-populated fields untouched.
    - `"overwrite_all"`: Replace existing values across all 13 target fields. For multi-tag `"Phòng hẹn khám"`, clear any non-matching existing tags via their AntD `.ant-select-selection-item-remove` controls and wait for DOM removal to settle before selecting `"B015.LS27.1 - PHÒNG KHÁM CỘT SỐNG"`, while keeping an already-present target tag untouched to avoid duplicates.
- **Framework-Compliant Value Synchronization:**
  - **React `<textarea>` (`Chẩn đoán ra viện (mô tả chi tiết)`, `Lời dặn bác sĩ`):** Update using native prototype value setters and dispatch bubbling/composed input/change events so React controlled state persists when the user clicks `"Lưu"`. Prevent unintended AutoComplete dropdown interference on `"Lời dặn bác sĩ"`.
  - **Custom React `contenteditable="true"` (5 fields: `Phương pháp điều trị*`, `Tình trạng người bệnh`, `Quá trình bệnh lý và diễn biến lâm sàng`, `Tóm tắt kết quả CLS`, `Hướng điều trị và các chế độ tiếp theo`):** Populate plain text or bold HTML (`<b>` / `font-weight: bolder`)—avoiding plain-text-only `insertText` for bold fields—using paste/Selection-Range/HTML insertion with proper focus, `InputEvent`/`ClipboardEvent`, and `blur` notifications so React captures and preserves the bold markup.
  - **Ant Design `v4.24.14` `Select` & `rc-virtual-list` Portals (6 fields):**
    - Open each dropdown reliably via AntD-compatible interaction (focus / `mousedown` on selector / `ArrowDown`), wait asynchronously for the visible `.ant-select-dropdown` portal in `document.body`, filter via the inner `.ant-select-selection-search-input` for virtualized long lists (`Phòng hẹn khám` searching `"PHÒNG KHÁM CỘT SỐNG"`, `Tên trưởng khoa*` and `Thủ trưởng đơn vị*` searching configured doctor code/name), ignore hidden accessibility nodes inside `[role="listbox"]`, and select the exact matching `.rc-virtual-list .ant-select-item-option`.
    - Enforce sequential (`await`) execution across Select fields so dropdown portals never collide.
    - Match doctor options primarily by exact employee code (e.g., `VD01207` before name fallback) so `"VD01207 - Vũ Văn Cường"` never resolves to `"VD01772 - Vũ Văn Cường (B)"`.
- **Partial Failure & Safety Guarantees:**
  - Never click `"Lưu"` or any submission/close button in the HIS modal.
  - If a configured doctor option exists in `"Tên trưởng khoa*"` but is absent from `"Thủ trưởng đơn vị*"` (or vice versa), report that specific field warning clearly without stalling or selecting an unintended person.

### Non-Functional
- Avoid mutating or executing autofill when cancellation/abort signal triggers (e.g., patient route change mid-execution).
- Keep all DOM queries, delays, and event dispatch helpers injectable/configurable for deterministic headless unit testing in Node.js.
- Guard all dynamic strings against script injection when updating `contenteditable` HTML (using structured/escaped HTML builders from Phase 01).

## Constraints
- Zero reliance on `styled-components` generated classes (`sc-*`), random UUID `id` attributes, dynamic `rc_select_*` IDs, or React internal Fiber private properties (`__reactFiber$*`).
- Must not depend on `<form>`, `.ant-form-item`, or `<label>` HTML tags (confirmed absent in `"Thông tin ra viện"`).
- Must keep zero external npm runtime dependencies, place any new content modules flat under `extension/src/content/` (matching `src/content/*.js` in `manifest.json`, or update `web_accessible_resources` if nested), and remain compatible with MV3 `web_accessible_resources` ES module loading.

## Dependencies
- Phase 01 (discharge target specification, bold HTML builders, unified doctor setting contract).
- Verified live DOM topology from `http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` (recorded in [BRIEF-discharge-autofill.md](../../docs/BRIEF-discharge-autofill.md)).

## Acceptance Criteria
- Correctly identifies `"Thông tin ra viện"` when open and returns `"MODAL_NOT_OPEN"` when closed or when only `"Kết thúc điều trị"` is open.
- Accurately detects occupied vs empty states across `<textarea>`, `contenteditable`, single `Select`, and multi-tag `Select` fields.
- `"fill_empty_only"` leaves pre-filled fields intact while populating empty fields; `"overwrite_all"` updates all fields including clearing/replacing conflicting tags and preserving bold HTML in `Quá trình bệnh lý` and `Hướng điều trị`.
- Automatically expands collapsed `"Thông tin khác"` (`aria-expanded="false"` -> expanded) and selects `"VD01207 - Vũ Văn Cường"` without picking `"VD01772 - Vũ Văn Cường (B)"`, while reporting a non-fatal field warning if a custom doctor is absent from one dropdown.
- Never triggers `"Lưu"`.

## Comprehensive File-Based Test
- **Test File:** `extension/test/discharge-phase-02-dom-autofill-engine.test.mjs`
- **Coverage:** Executed via `node --test` against realistic AntD v4 + `styled-components` + `rc-virtual-list` + `contenteditable` DOM stubs replicating the live HIS modal structure, verifying:
  1. Modal visibility discrimination (`"Thông tin ra viện"` open vs hidden vs `"Kết thúc điều trị"` decoy).
  2. Label-based locator precision including duplicate-`id` `"Lời dặn bác sĩ"` textarea resolution and auto-expansion of collapsed `"Thông tin khác"`.
  3. Occupancy inspection accuracy and branching behavior between `"fill_empty_only"` and `"overwrite_all"` (including `.ant-select-selection-item-remove` tag clearing and duplicate prevention on `"Phòng hẹn khám"`).
  4. Sequential AntD portal dropdown search/selection across virtualized lists, exact `"VD01207"` vs `"VD01772"` disambiguation, graceful missing-option warning when a doctor is unavailable in `"Thủ trưởng đơn vị*"`, bold HTML insertion with React events, and verification that `"Lưu"` is never clicked.
