# Phase 04: Edge-Case Hardening, Status Popup & E2E Fixture Verification

> **Status:** Completed (2026-11-25) — Verified via `extension/test/phase-04-e2e-integration.test.mjs` (4/4 tests passing).

## Objective
Complete the extension with a lightweight toolbar Popup for quick diagnostics/F5-reload status, static local PNG icons, edge-case hardening (token expiry, multi-surgery selection, fallback display), and a comprehensive end-to-end integration test wired against the real captured HIS response files in this repository.

## Scope
- `src/popup/popup.html`, `src/popup/popup.css`, `src/popup/popup.js`: Minimal status popup showing whether a HIS Bearer token is active in `chrome.storage.session`, current active tab patient ID, and a quick "Mở trang HIS" / "Thử lấy dữ liệu" diagnostic action.
- Local extension icons (`public/icons/icon16.png`, `icon48.png`, `icon128.png`) referenced in `manifest.json`.
- Edge-case UX refinements in `floating-widget.js` and `his-api-service.js` (token-missing prompt with clear F5 guidance, `chanDoan` missing notice when falling back to `ten2`, `Retry` action).
- End-to-end pipeline verification test replaying the real `all-flow/` `phieu-in` JSON capture and `phieu_phau_thuat09.04.xml` payload structure.
- Out of scope: Phase 2 backlog features (draggable button persistence, PDF binary fallback parsing, multi-surgery picker dropdown).

## Requirements
### Functional
- Clicking the Chrome toolbar extension icon opens `popup.html` displaying:
  - Auth session state (`Đã kết nối HIS` vs `Chưa có token — hãy F5 trang HIS`).
  - Active tab patient ID (if currently on a patient detail page) and a one-click `Lấy thông tin PT` button inside the popup as a secondary access path.
- In the floating card on the HIS page:
  - If `source === "phieu_in_fallback"`, clearly show `"Chưa có XML chữ ký (chỉ lấy được tên phẫu thuật)"` for `chanDoan` while still displaying and allowing Copy for `tenDichVu`.
  - If `code === "NO_TOKEN"` or `code === "UNAUTHORIZED"`, display actionable Vietnamese guidance (`"Vui lòng F5 tải lại trang HIS để lấy phiên đăng nhập mới"`) and a `Thử lại` button.
- Include valid 16x16, 48x48, and 128x128 PNG icons so Chrome loads the unpacked extension with zero manifest warnings.

### Non-Functional
- Popup script runs as a standard local ES module (`<script type="module" src="popup.js">`) with zero inline `<script>` (strict MV3 CSP compliance).
- Total extension footprint remains lightweight and self-contained inside `extension/`.

## How to Implement
1. **Create `extension/public/icons/` (`icon16.png`, `icon48.png`, `icon128.png`):**
   - Generate clean medical-blue PNG icons locally and register them under `"icons"` and `"action.default_icon"` in `extension/manifest.json`.
2. **Create `extension/src/popup/popup.html`, `popup.css`, `popup.js`:**
   - Implement a compact 320px popup UI that queries the active tab (`chrome.tabs.query({ active: true, currentWindow: true })`), reads `GET_AUTH_STATUS` from the Service Worker, and optionally triggers `GET_LATEST_SURGERY` for the active tab's `nbDotDieuTriId`.
3. **Harden `floating-widget.js` and `his-api-service.js`:**
   - Ensure `phieu_in_fallback` renders gracefully without `"null"` text.
   - Ensure `Retry` button re-triggers the fetch and disables duplicate clicks while `loading` is active.
4. **Update `extension/manifest.json`:**
   - Wire `"action": { "default_popup": "src/popup/popup.html", "default_title": "HIS Phẫu thuật & Chẩn đoán" }` and `"icons"`.
   - Ensure `"permissions"` includes `"tabs"` only if needed for popup `activeTab` URL inspection (`activeTab` suffices when popup is opened by user click; prefer `activeTab` over broad `"tabs"` permission).

## Files to Create/Modify
- `extension/public/icons/icon16.png` - 16x16 toolbar icon
- `extension/public/icons/icon48.png` - 48x48 extension management icon
- `extension/public/icons/icon128.png` - 128x128 extension store/detail icon
- `extension/src/popup/popup.html` - MV3 CSP-compliant popup markup (no inline JS)
- `extension/src/popup/popup.css` - Clean compact styling for status popup
- `extension/src/popup/popup.js` - Popup controller querying `GET_AUTH_STATUS` and `GET_LATEST_SURGERY`
- `extension/src/content/floating-widget.js` - Fallback display & loading click-guard refinements
- `extension/manifest.json` - Register `default_popup`, `default_icon`, `icons`, and `activeTab`

## Dependencies
- Phases 01, 02, and 03 completed.
- Real repository fixture file `all-flow/20261125_194013_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_571534.txt` (for the E2E fixture test).

## Constraints
- Strict MV3 CSP: zero inline scripts or event handlers (`onclick="..."`) in `popup.html`.
- Keep `"activeTab"` instead of `"tabs"` permission so Chrome does not warn users about reading browsing history across unrelated sites.
- All extension assets must remain runnable via `chrome://extensions` -> `Load unpacked` pointing to `extension/`.

## Acceptance Criteria
- Loading `extension/` via Chrome `Load unpacked` produces zero manifest or CSP errors.
- Toolbar popup accurately reports token status and can trigger surgical info lookup on an active HIS patient tab.
- Replaying the real captured `phieu-in` JSON from `all-flow/` and a faithful `<duLieuKy>` XML payload through the full Service Worker -> Message Handler -> Floating Widget pipeline produces exact output:
  - `Trượt đốt sống L5S1`
  - `Cố định cột sống và hàn khớp liên thân đốt cột sống thắt lưng - cùng đường sau qua lỗ liên hợp (TLIF)`
- Copy payload produces `"Sau phẫu thuật: Trượt đốt sống L5S1\nTên phẫu thuật: Cố định cột sống và hàn khớp liên thân đốt cột sống thắt lưng - cùng đường sau qua lỗ liên hợp (TLIF)"`.

## Comprehensive File-Based Test
- **Test File:** `extension/test/phase-04-e2e-integration.test.mjs`
- **Coverage:** Runs via `node --test` to execute an end-to-end integration pipeline reading the real captured `all-flow/20261125_194013_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_571534.txt` response JSON (stripped of the cURL log header) plus a matching `phieu_phau_thuat09.04.xml` fixture:
  1. Simulates `webRequest.onSendHeaders` capturing a Bearer token into `chrome.storage.session`.
  2. Simulates SPA navigation to `http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/571534`.
  3. Simulates user click on the Shadow DOM floating button -> `createMessageHandler` -> mocked `fetch` returning the real `phieu-in` JSON and XML -> verifies rendered `chanDoan`, cleaned `tenDichVu`, and copied multi-line text output.
  4. Simulates navigating to a second patient and verifies old widget data is cleared before new data loads.
