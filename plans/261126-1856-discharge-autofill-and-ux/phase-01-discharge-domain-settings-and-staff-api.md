# Phase 01: Discharge Domain Templates, Settings Schema & Staff Lookup API

> **Status:** Completed (2026-11-26) — Verified via `extension/test/discharge-phase-01-domain-and-settings.test.mjs` (9/9 tests passing).

## Objective
Establish the pure-JavaScript discharge data transformation rules, persistent extension settings contract, and Background Service Worker staff lookup capability so all UI and DOM-automation layers operate on a single validated, consistent data model.

## Scope
- Pure shared domain definitions for the 13 discharge target fields, diagnosis normalization, completeness checks, and `"Lưng"` vs `"Cổ"` clinical course templates (including bold-formatted HTML payloads for rich-text fields).
- Shared extension constants and storage schema covering persistent user preferences: default symptom template (`"lung"` vs `"co"`, defaulting to `"lung"`) and unified department-head / unit-director doctor setting (defaulting to code `"VD01207"`, name `"Vũ Văn Cường"`).
- Background Service Worker support for querying the HIS staff directory (`GET /api/his/v1/dm-nhan-vien/tong-hop`) using the existing captured Bearer token and auth-error lifecycle.
- Out of scope: HIS modal DOM inspection/mutation, popup/widget UI rendering, conflict prompt modal, and end-to-end browser workflow integration.

## Requirements
### Functional
- **Diagnosis Normalization & Strict Completeness Guard:**
  - Normalize `chanDoan` into a clean single-line string by collapsing internal line breaks and redundant whitespace before substitution or field mapping.
  - Enforce a strict all-or-nothing guard when building the discharge payload: if `chanDoan` is missing, empty, or `null` (such as an unsigned P114 report falling back to `ten2`), return a clear actionable error state and refuse to produce a partial fill payload.
- **13-Field Target Specification:**
  - Produce the exact target values and formatting flags for all 13 fields defined in [BRIEF-discharge-autofill.md](../../docs/BRIEF-discharge-autofill.md):
    1. `Chẩn đoán ra viện (mô tả chi tiết)`: normalized `chanDoan` (plain text).
    2. `Phương pháp điều trị*`: cleaned `tenDichVu` (plain text).
    3. `Quá trình bệnh lý và diễn biến lâm sàng`: **full bold** HTML matching the selected template:
       - `Lưng`: `bệnh nhân vào viện vì đau cột sống thắt lưng nhiều được chẩn đoán: {chanDoan}, đã phẫu thuật. sau mổ bệnh nhân tỉnh, huyết động ổn, tim đều, phổi rõ, bụng mềm, vết mổ khô, đỡ đau lưng`
       - `Cổ`: `bệnh nhân vào viện vì đau cột sống cổ nhiều được chẩn đoán: {chanDoan}, đã phẫu thuật. sau mổ bệnh nhân tỉnh, huyết động ổn, tim đều, phổi rõ, bụng mềm, vết mổ khô, đỡ đau cổ`
    4. `Tóm tắt kết quả CLS`: normalized `chanDoan` (plain text).
    5. `Lời dặn bác sĩ`: fixed discharge instruction text (plain text).
    6. `Tình trạng người bệnh`: fixed `"Ổn định"` (plain text).
    7. `Hướng điều trị và các chế độ tiếp theo`: **full bold** HTML matching the fixed discharge instruction text.
    8. `Tình trạng ra viện*`: `"Ra viện"`.
    9. `Kết quả điều trị*`: `"Đỡ"`.
    10. `Phòng hẹn khám`: `"B015.LS27.1 - PHÒNG KHÁM CỘT SỐNG"` (searchable by `"PHÒNG KHÁM CỘT SỐNG"`).
    11. `Loại hẹn khám`: `"Hẹn tái khám"`.
    12. `Tên trưởng khoa*`: unified configured approver display/code (default `"VD01207 - Vũ Văn Cường"`).
    13. `Thủ trưởng đơn vị*`: identical unified configured approver display/code (default `"VD01207 - Vũ Văn Cường"`).
- **Persistent Settings Contract:**
  - Store settings in `chrome.storage.local` (rather than `sync` or volatile Service Worker globals) so hospital workstations without Chrome Sync persist preferences reliably and avoid `sync` rate/quota limits.
  - Validate and sanitize all settings on read and write so missing, unexpected, or corrupted storage values fall back cleanly to valid defaults (`Lưng`, `VD01207`).
  - Expose an observation mechanism compatible with `chrome.storage.onChanged` for cross-context synchronization.
- **Staff Directory Service Worker Endpoint:**
  - Add a Service Worker message contract and HIS API client function to retrieve active staff members from HIS (`/api/his/v1/dm-nhan-vien/tong-hop`) for the Settings doctor picker, normalizing staff records (`id`, `ma`, `ten`, `tenChucVu`, display label `"{ma} - {ten}"`) so `"VD01207 - Vũ Văn Cường"` is unambiguously distinguishable from `"VD01772 - Vũ Văn Cường (B)"`.
  - Reuse existing Bearer token retrieval, request timeout, `401`/`403` session token clearing, and sender authorization checks.

### Non-Functional
- Keep pure domain/template/normalization modules free of `chrome.*` and DOM dependencies so they run identically across Service Worker, Content Script, Popup, and Node.js.
- Safeguard dynamic values embedded inside bold HTML templates against raw HTML injection (properly escaping HTML-special characters in `chanDoan` if present).
- Handle missing/corrupted storage errors and invalidated extension contexts (`chrome.runtime?.id` missing after extension reload) defensively without throwing unhandled promise rejections.

## Constraints
- Maintain zero external npm runtime dependencies and strict ES Module syntax (`"type": "module"`).
- Preserve all existing Phase 01–04 exports and `GET_LATEST_SURGERY` / `GET_AUTH_STATUS` message contracts without breaking existing tests.
- Keep newly created shared modules flat under `extension/src/shared/` so they match `manifest.json`'s single-level `web_accessible_resources` glob (`src/shared/*.js`), or update `manifest.json` explicitly if subdirectories are introduced.
- Keep host permissions restricted to `http://10.212.1.100:2320/*` and `http://10.212.1.100:2301/*`.

## Dependencies
- Existing foundation modules: `extension/src/shared/constants.js`, `extension/src/shared/his-parser.js`, `extension/src/background/his-api-service.js`, `extension/src/background/service-worker.js`.
- Verified repository API captures in `Flows/Thong-tin-ra-vien/20261126_172815_GET_api_his_v1_dm-nhan-vien_tong-hop.txt` and `Flows/Thong-tin-ra-vien/20261126_173315_PUT_api_his_v1_nb-dot-dieu-tri_tong-ket-ra-vien_582732.txt`.

## Acceptance Criteria
- Normalized diagnosis replaces newlines and repeated spaces cleanly across both `"Lưng"` and `"Cổ"` templates, changing both the symptom opening (`đau cột sống thắt lưng nhiều` vs `đau cột sống cổ nhiều`) and ending (`đỡ đau lưng` vs `đỡ đau cổ`).
- Attempting to construct a discharge autofill payload when `chanDoan` is empty or `null` returns a structured validation error and generates no partial field list.
- Settings storage always resolves to sanitized defaults (`"lung"`, `"VD01207"`, `"Vũ Văn Cường"`) even under empty or corrupted storage, persists updates cleanly, and notifies listeners on change.
- Staff directory lookup accurately parses HIS `dm-nhan-vien` responses, preserves exact codes (`VD01207` vs `VD01772`), and handles `NO_TOKEN`, `UNAUTHORIZED` (`401`/`403`), timeout, and unauthorized message senders consistently with existing API services.

## Comprehensive File-Based Test
- **Test File:** `extension/test/discharge-phase-01-domain-and-settings.test.mjs`
- **Coverage:** Executed via `node --test`, covering:
  1. Diagnosis whitespace/newline normalization, HTML-character escaping inside bold HTML output, and exact `"Lưng"` vs `"Cổ"` clinical course generation plus all 13 target field definitions.
  2. Strict failure guard when `chanDoan` is `null` or whitespace-only (even when `tenDichVu` is present).
  3. Settings storage initialization, schema sanitization against invalid/corrupted stored objects, persistence updates (switching default case and unified doctor code), change-listener notification, and safe handling when `chrome.runtime?.id` is invalidated.
  4. Service Worker staff directory lookup parsing real-shaped `dm-nhan-vien` payloads (verifying distinction between `VD01207 - Vũ Văn Cường` and `VD01772 - Vũ Văn Cường (B)`), sender validation, `401` token cleanup, and timeout/error propagation.
