# Phase 01: Extension Bootstrap & Pure Data Parsers

> **Status:** Completed (2026-11-25) — Verified via `extension/test/phase-01-parsers.test.mjs` (11/11 tests passing).

**Status:** Completed (2026-11-25)

**Status:** Completed (2026-11-25)

## Objective
Bootstrap the Chrome Extension Manifest V3 workspace (`extension/`) with zero external runtime dependencies, and implement pure, browser-independent modules for extracting patient IDs from HIS SPA URLs, selecting the latest surgical report from `/api/his/v1/nb-dot-dieu-tri/phieu-in/{id}`, and parsing `<duLieuKy>` JSON from `phieu_phau_thuat09.04.xml`.

## Scope
- Extension root directory setup (`extension/`), `manifest.json` (MV3), and Node test configuration (`package.json`, `test/setup.mjs`).
- Shared configuration constants (`HIS_ORIGIN`, `API_ORIGIN`, target report codes `phieu_phau_thuat` / `P114`).
- Pure URL parser for HIS patient detail routes.
- Pure report selector for picking the newest surgical record in `dsSoPhieu` by `thoiGianThucHien`.
- Pure XML `<duLieuKy>` extractor and surgery field formatter (`chanDoan`, cleaned `tenDichVu` without `[VD2.T]` prefix, and raw `tenDichVu`).
- Out of scope: Chrome `webRequest` listeners, `fetch` networking, and DOM/Shadow DOM rendering (covered in Phases 02 and 03).

## Requirements
### Functional
- Extract numeric `nbDotDieuTriId` from URLs matching `http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}` (ignoring trailing slashes, query strings, or hash fragments).
- From `phieu-in` JSON response (`data[]`), locate the entry where `maBaoCao === "phieu_phau_thuat"` (or fallback `maPhieu === "P114"`).
- When `dsSoPhieu` contains multiple surgical entries, sort by `thoiGianThucHien` descending (latest timestamp first) and select the latest entry.
- Resolve the XML path in priority order: `dsDuongDan[0]` -> `dsChuKy[0].fileSauKy` -> `dsChuKy[0].fileTruocKy`, while preserving `ten2` as a fallback service name if no XML exists.
- Extract `<duLieuKy>...</duLieuKy>` from raw XML string without using `DOMParser` (since MV3 Service Workers have no `DOMParser`), strip optional `<![CDATA[...]]>`, unescape XML entities if present, parse JSON, and return:
  - `chanDoan` (trimmed string, e.g. `"Trượt đốt sống L5S1"`)
  - `tenDichVu` (trimmed string with leading `[...]` bracket tag stripped via `/^\[[^\]]+\]\s*/`)
  - `tenDichVuRaw` (original `tenDichVu`)
  - `thoiGianThucHien`, `soPhieu`

### Non-Functional
- Zero third-party npm runtime dependencies; strict ES Modules (`"type": "module"`).
- `manifest.json` must declare `manifest_version: 3`, least-privilege `permissions` (`"storage"`, `"webRequest"`, `"clipboardWrite"`), and scoped `host_permissions` (`http://10.212.1.100:2320/*`, `http://10.212.1.100:2301/*`).

## How to Implement
1. **Create `extension/package.json`:**
   - Set `"type": "module"` and `"scripts": { "test": "node --test --import ./test/setup.mjs test/*.test.mjs" }`.
2. **Create `extension/manifest.json`:**
   - Configure MV3 metadata, `"background": { "service_worker": "src/background/service-worker.js", "type": "module" }`, `"content_scripts"` matching `["http://10.212.1.100:2320/*"]` at `run_at: "document_idle"`, and `"action"` popup placeholder.
3. **Create `extension/src/shared/constants.js`:**
   - Export `HIS_WEB_ORIGIN = "http://10.212.1.100:2320"`, `HIS_API_ORIGIN = "http://10.212.1.100:2301"`, `PATIENT_ROUTE_REGEX`, `SURGERY_REPORT_CODE = "phieu_phau_thuat"`, `SURGERY_FORM_CODE = "P114"`, and `STORAGE_KEYS`.
4. **Create `extension/src/shared/url-parser.js`:**
   - Implement `extractPatientIdFromUrl(urlString)` using `new URL(urlString)` + pathname regex `/^\/quan-ly-noi-tru\/chi-tiet-nguoi-benh-noi-tru\/(\d+)(?:\/|$)/` returning the string ID or `null`.
5. **Create `extension/src/shared/his-parser.js`:**
   - Implement `cleanServiceName(rawName)` stripping `/^\[[^\]]+\]\s*/`.
   - Implement `selectLatestSurgeryReport(phieuInPayload)` filtering `data` for `maBaoCao === "phieu_phau_thuat"` (or `maPhieu === "P114"`), sorting `dsSoPhieu` by `Date.parse(thoiGianThucHien)` descending, and returning `{ xmlPath, fallbackServiceName, thoiGianThucHien, soPhieu }` or `null`.
   - Implement `parseSurgeryXmlPayload(xmlText)` matching `/<duLieuKy>([\s\S]*?)<\/duLieuKy>/`, handling optional CDATA and basic XML entities (`&quot;`, `&apos;`, `&lt;`, `&gt;`, `&amp;`), calling `JSON.parse`, and returning normalized `{ chanDoan, tenDichVu, tenDichVuRaw, cdSauPt }`.
6. **Create `extension/test/setup.mjs`:**
   - Stub global `chrome` namespaces (`storage.session`, `storage.local`, `runtime`, `webRequest`) for pure Node execution.

## Files to Create/Modify
- `extension/package.json` - Project metadata and `node --test` script
- `extension/manifest.json` - Chrome Extension Manifest V3 declaration
- `extension/src/shared/constants.js` - Origins, route regex, report codes, storage keys
- `extension/src/shared/url-parser.js` - Patient ID extractor for HIS SPA URLs
- `extension/src/shared/his-parser.js` - Latest `phieu-in` report selector and `<duLieuKy>` XML/JSON parser
- `extension/test/setup.mjs` - Shared `chrome.*` global test stub for Node runner

## Dependencies
- Node.js >= 20 (native `node:test` and `node:assert/strict`).
- Existing captured API contracts verified from `all-flow/20261125_194013_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_571534.txt` and `phieu_phau_thuat09.04.xml`.

## Constraints
- No `DOMParser` or `window` references inside `src/shared/*` so all shared modules execute identically in MV3 Service Workers, Content Scripts, and Node.js.
- No remote scripts, `eval`, or external npm packages.
- Do not strip internal brackets inside `tenDichVu` (e.g., `(TLIF)` must remain intact; only strip the leading `[...]` code prefix).

## Acceptance Criteria
- `manifest.json` is valid JSON conforming to MV3 with scoped `host_permissions` (no `<all_urls>`).
- `extractPatientIdFromUrl` returns `"571534"` for patient detail URLs (with or without query/hash) and `null` for list/login/non-HIS URLs.
- `selectLatestSurgeryReport` picks the record with the newest `thoiGianThucHien` when multiple surgeries exist and resolves `xmlPath` across `dsDuongDan`, `fileSauKy`, and `fileTruocKy`.
- `parseSurgeryXmlPayload` extracts `"Trượt đốt sống L5S1"` and `"Cố định cột sống và hàn khớp liên thân đốt cột sống thắt lưng - cùng đường sau qua lỗ liên hợp (TLIF)"` accurately and throws descriptive errors on invalid XML/JSON.

## Comprehensive File-Based Test
- **Test File:** `extension/test/phase-01-parsers.test.mjs`
- **Coverage:** Runs via `node --test` to validate:
  1. `extractPatientIdFromUrl` against valid patient URLs, trailing slashes, query strings, non-patient HIS routes, and invalid URLs.
  2. `selectLatestSurgeryReport` against multi-surgery `dsSoPhieu` arrays (verifying descending `thoiGianThucHien` sort), `P114` fallback matching, `fileTruocKy` fallback when `dsDuongDan` is missing, `ten2` fallback when no XML path exists, and empty `dsSoPhieu` returning `null`.
  3. `parseSurgeryXmlPayload` against a realistic `<data><duLieuKy>{...}</duLieuKy><Signature>...</Signature></data>` payload (verifying exact `chanDoan`, stripped `tenDichVu`, preserved `tenDichVuRaw`, CDATA/XML-entity encoded `<duLieuKy>`, missing `<duLieuKy>` tag error, and malformed JSON error).
