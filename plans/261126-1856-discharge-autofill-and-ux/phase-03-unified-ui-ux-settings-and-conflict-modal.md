# Phase 03: Unified Floating Widget & Popup UX, Settings Panel & Conflict Confirmation Modal

> **Status:** Completed (2026-11-26) — Verified via `extension/test/discharge-phase-03-ui-ux-and-settings.test.mjs` (5/5 tests passing).

## Objective
Deliver an intuitive, visually cohesive, and synchronized user experience across both the in-page Shadow DOM Floating Widget and the Chrome Toolbar Popup—supporting two-step surgery preview and discharge autofill, one-click `[Lưng | Cổ]` switching, unified doctor & default case Settings, and an in-page Shadow DOM confirmation dialog whenever target fields already contain text.

## Scope
- **In-Page Floating Widget & Content App (`floating-widget.js`, `content-main.js`, plus supporting UI modules as needed):**
  - Preserve `"PT mới nhất"` fetch flow and per-field/combined Copy buttons.
  - Add `[Lưng | Cổ]` quick toggle (initialized from persistent settings default) and `"Điền thông tin ra viện"` button enabled when valid surgery data (`chanDoan` present) is available.
  - Render an isolated Shadow DOM conflict confirmation modal when `"Điền thông tin ra viện"` detects existing non-empty fields, letting the user choose `"Chỉ điền vào ô đang trống"`, `"Ghi đè tất cả"`, or `"Hủy"`.
  - Display clear in-card feedback states (filling progress, filled/skipped counts, missing-modal reminder, missing-`chanDoan` error, partial dropdown warnings).
  - Accept fill/status requests from the Toolbar Popup for the active HIS tab.
- **Chrome Toolbar Popup (`popup.html`, `popup.css`, `popup.js`):**
  - Keep existing auth status, patient ID, `"Lấy thông tin PT"`, `"Mở trang HIS"`, and copy actions, upgraded with `[Lưng | Cổ]` quick toggle and `"Điền thông tin ra viện"` button.
  - Add a clean Settings panel/tab allowing the user to configure:
    1. Default clinical course template (`"Đỡ đau lưng"` default vs `"Đỡ đau cổ"`).
    2. Unified `"Trưởng khoa & Thủ trưởng đơn vị"` doctor (defaulting to `"VD01207 - Vũ Văn Cường"`), populated via HIS staff directory lookup with search/select and manual employee-code fallback if offline/no token.
  - Live synchronization between Popup Settings and Content Script via `chrome.storage.local` + `chrome.storage.onChanged`.
- Out of scope: Full real-fixture replay testing using `Flows/Thong-tin-ra-vien` (Phase 04).

## Requirements
### Functional
- **Two-Step Preview-Then-Fill Workflow:**
  - Clicking `"Lấy thông tin PT"` (Popup) or `"PT mới nhất"` (Floating Widget) strictly fetches and previews `Chẩn đoán sau phẫu thuật` and `Tên phẫu thuật`; it must never modify the HIS page DOM or trigger non-empty field warnings.
  - Only clicking `"Điền thông tin ra viện"` checks whether `"Thông tin ra viện"` is open, validates `chanDoan`, inspects target fields for existing content, and performs DOM autofill.
- **Consistent Dual-Entry Behavior (Popup & Floating Widget):**
  - Whether `"Điền thông tin ra viện"` is clicked in the Floating Widget or Toolbar Popup, autofill runs through the Content Script on the active HIS tab, and any conflict confirmation prompt appears inside the HIS page Shadow DOM so it never vanishes if the Toolbar Popup loses focus or closes.
  - If `"Điền thông tin ra viện"` is clicked in the Popup while `chanDoan` is missing (`source === "phieu_in_fallback"` or `chanDoan === null`), display the blocking error clearly and do not alter any HIS modal fields.
  - If the active tab is not on a HIS patient page or the Content Script cannot be reached, catch `chrome.runtime.lastError` / rejection gracefully and show an actionable message (e.g., prompt to open/F5 the HIS patient page).
- **Quick Symptom Toggle `[Lưng | Cổ]`:**
  - Available in both the Floating Widget card and Toolbar Popup alongside `"Điền thông tin ra viện"`.
  - Initializes to the stored Setting default (`"Lưng"` unless changed), allows instant 1-click switching for the current patient without modifying saved defaults, and resets to the saved default when navigating to a different patient or updating the default in Settings.
- **Settings UI (`Cài đặt`):**
  - Accessible directly within the Toolbar Popup via a clean toggle/tab (`⚙️` / `"Cài đặt"`).
  - Lets the user pick the default symptom case (`Đỡ đau lưng` / `Đỡ đau cổ`) and the unified doctor (`Tên trưởng khoa*` & `Thủ trưởng đơn vị*`, defaulted to `VD01207 - Vũ Văn Cường`), automatically fetching staff choices via Service Worker when connected to HIS and supporting exact code/name filtering or manual entry if not yet logged in.
  - Persists changes immediately to `chrome.storage.local` with debouncing/safe writes and visual saved feedback.
- **Refined UI/UX & Accessibility:**
  - Clean layout hierarchy, accessible `aria-pressed` / `role` attributes for `[Lưng | Cổ]` toggles and confirmation dialog, keyboard Escape/Cancel support on the conflict modal, non-overlapping action buttons, and clear color-coded status banners (success, warning, error).
  - Stack the Shadow DOM host and conflict confirmation dialog at maximum safe `z-index` (e.g., `2147483647`) so they always render cleanly above HIS `.ant-modal-wrap` (`1000`) and `.ant-select-dropdown` (`1050`) overlays.

### Non-Functional
- Maintain strict MV3 CSP in `popup.html` (zero inline scripts or inline event handlers).
- Render all dynamic data (patient IDs, diagnoses, doctor names, field names in conflict dialogs) exclusively via `.textContent` to prevent XSS.
- Keep all in-page UI (`floating-widget` card + conflict confirmation dialog) fully isolated inside Shadow DOM (`mode: "open"`, `:host { all: initial !important; }`).
- Guard Content Script `chrome.runtime` and `chrome.storage` calls against `Extension context invalidated` (checking `chrome.runtime?.id` and catching invalidated-context errors) so an unrefreshed HIS tab displays a clean prompt to reload (`F5`) instead of failing silently.
- Preserve stale-response sequence guarding when switching patients mid-fetch or mid-fill.

## Constraints
- Do not broaden `manifest.json` permissions from `"activeTab"` to `"tabs"`; inspect active tab URL and message active tab ID strictly via `"activeTab"` + existing `host_permissions`.
- Keep `"web_accessible_resources"` strictly scoped to `http://10.212.1.100:2320/*`, placing any new content/shared modules flat under `src/content/` or `src/shared/` to match the single-level `src/content/*.js` and `src/shared/*.js` globs (or updating `manifest.json` explicitly if subdirectories are added).
- Preserve all existing Copy button behaviors (`Copy` per field, `Copy cả 2`).

## Dependencies
- Phase 01 (discharge domain/templates, `chrome.storage.local` settings contract, staff directory Service Worker API).
- Phase 02 (discharge modal locator, occupancy inspector, and sequential DOM autofill engine).
- Existing `clipboard.js`, `spa-router.js`, `popup.html`, `popup.css`, `popup.js`, `floating-widget.js`, `content-main.js`.

## Acceptance Criteria
- Both Floating Widget and Toolbar Popup display surgery details cleanly, provide `[Lưng | Cổ]` toggle initialized from settings, disable/block autofill with clear error feedback when `chanDoan` is missing, and execute `"Điền thông tin ra viện"` when clicked.
- Clicking `"Điền thông tin ra viện"` when target fields already have content opens the Shadow DOM confirmation dialog listing the pre-filled fields; choosing `"Chỉ điền vào ô đang trống"`, `"Ghi đè tất cả"`, or `"Hủy"` executes the exact corresponding DOM behavior and updates UI status accordingly.
- Changing Settings in the Popup persists to `chrome.storage.local` and synchronizes defaults to the active Content Script via `storage.onChanged` without requiring a page reload.
- Popup Settings doctor selector displays `"VD01207 - Vũ Văn Cường"` cleanly as default, distinguishes `"VD01772 - Vũ Văn Cường (B)"`, and handles disconnected/no-token states without crashing.
- All UI surfaces obey MV3 CSP (zero inline scripts) and `.textContent`-only dynamic rendering.

## Comprehensive File-Based Test
- **Test File:** `extension/test/discharge-phase-03-ui-ux-and-settings.test.mjs`
- **Coverage:** Executed via `node --test` using DOM/ShadowRoot/Storage/Tabs stubs to verify:
  1. Floating Widget + Content App lifecycle: `"PT mới nhất"` preview without DOM mutation, `[Lưng | Cổ]` toggle resetting to Settings default on patient switch, missing-modal / missing-`chanDoan` error blocking, invalidated extension context (`chrome.runtime?.id` missing) recovery message, and Shadow DOM conflict dialog branching (`"Chỉ điền vào ô đang trống"`, `"Ghi đè tất cả"`, `"Hủy"`) with high `z-index` layering.
  2. Toolbar Popup lifecycle: `"Lấy thông tin PT"` preview, `[Lưng | Cổ]` toggle, `"Điền thông tin ra viện"` sending tab message to Content Script and gracefully catching disconnected-tab `lastError`, plus existing Copy buttons remaining functional.
  3. Settings panel: loading defaults (`"lung"`, `"VD01207"`), fetching/filtering staff directory options, persisting updated defaults (`"co"` and another doctor code) to `chrome.storage.local`, and live propagation to Content App via `storage.onChanged`.
  4. Strict MV3 CSP check on `popup.html` and `.textContent` XSS safety verification.
