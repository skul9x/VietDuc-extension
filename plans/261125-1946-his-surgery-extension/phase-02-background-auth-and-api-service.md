# Phase 02: Background Auth Capture & HIS API Service

> **Status:** Completed (2026-11-25) — Verified via `extension/test/phase-02-background-service.test.mjs` (8/8 tests passing).

**Status:** Completed (2026-11-25)

## Objective
Implement the Manifest V3 Background Service Worker (`service-worker.js`) and a dependency-injected API service module (`his-api-service.js`) that passively captures the HIS `Authorization: Bearer ...` header via `chrome.webRequest.onSendHeaders`, persists it in `chrome.storage.session`, fetches the patient's latest surgical report XML without CORS issues, and responds to Content Script requests.

## Scope
- `chrome.webRequest.onSendHeaders` listener for `http://10.212.1.100:2301/api/*` to extract and store the latest Bearer token in `chrome.storage.session`.
- Two-step authenticated fetch pipeline (`phieu-in/{nbDotDieuTriId}` -> `files/{xmlPath}`) using Phase 01 parsers.
- Message handler for `GET_LATEST_SURGERY` and `GET_AUTH_STATUS` actions with proper MV3 async `return true` response handling.
- Graceful error handling for missing token, `401 Unauthorized` (clearing stale token), missing surgery record, and network timeouts.
- Out of scope: Floating DOM UI, SPA route observation, and clipboard operations (covered in Phase 03).

## Requirements
### Functional
- Capture `Authorization` header (case-insensitive header name check) whenever the HIS SPA sends a request to `http://10.212.1.100:2301/api/*` starting with `Bearer `, and store `{ bearerToken, tokenCapturedAt }` in `chrome.storage.session`.
- On receiving `{ type: "GET_LATEST_SURGERY", nbDotDieuTriId }` from a content script:
  1. Read `bearerToken` from `chrome.storage.session`. If missing, return `{ ok: false, code: "NO_TOKEN", message: "Chưa lấy được phiên đăng nhập. Vui lòng bấm F5 tải lại trang HIS 1 lần." }`.
  2. Call `GET http://10.212.1.100:2301/api/his/v1/nb-dot-dieu-tri/phieu-in/{nbDotDieuTriId}` with `Authorization: Bearer {token}` and `Accept: application/json, text/plain, */*` (using an `AbortController` 10-second timeout).
  3. If HTTP `401` or `403`, clear `bearerToken` from `chrome.storage.session` and return `{ ok: false, code: "UNAUTHORIZED", message: "Phiên đăng nhập đã hết hạn. Vui lòng F5 tải lại trang HIS." }`.
  4. Use `selectLatestSurgeryReport(json)` from Phase 01. If `null`, return `{ ok: false, code: "NO_SURGERY_REPORT", message: "Bệnh nhân chưa có Phiếu phẫu thuật (P114)." }`.
  5. If `xmlPath` exists, fetch `GET http://10.212.1.100:2301/api/his/v1/files/{xmlPath}` (encoding path segments safely without encoding `/`), parse via `parseSurgeryXmlPayload(xmlText)`, and return `{ ok: true, data: { chanDoan, tenDichVu, tenDichVuRaw, thoiGianThucHien, soPhieu, source: "xml" } }`.
  6. If `xmlPath` is empty but `fallbackServiceName` (`ten2`) exists, return `{ ok: true, data: { chanDoan: null, tenDichVu: cleanServiceName(fallbackServiceName), tenDichVuRaw: fallbackServiceName, thoiGianThucHien, soPhieu, source: "phieu_in_fallback" } }`.

### Non-Functional
- **MV3 Ephemerality:** Store zero mutable auth state in module-level variables; always read/write `chrome.storage.session`.
- **Top-Level Listeners:** Register `chrome.webRequest.onSendHeaders.addListener` and `chrome.runtime.onMessage.addListener` synchronously at top level of `service-worker.js`.
- **Testability:** Keep all business logic in `his-api-service.js` with optional dependency injection (`{ fetchImpl, storage, timeoutMs }`) so Node tests run without real Chrome or HIS network access.

## How to Implement
1. **Create `extension/src/background/his-api-service.js`:**
   - Export `captureBearerFromHeaders(requestHeaders, storage = chrome.storage.session)` to inspect `details.requestHeaders`, extract the Bearer token string, avoid redundant storage writes if identical, and persist `{ bearerToken, tokenCapturedAt }`.
   - Export `fetchLatestSurgery(nbDotDieuTriId, deps)` implementing the two-step fetch pipeline, `AbortController` timeout, `401` token cleanup, XML parsing, and `ten2` fallback.
   - Export `createMessageHandler(deps)` returning `(message, sender, sendResponse) => { ... }` that validates `sender` origin (`HIS_WEB_ORIGIN` or extension own origin), dispatches `GET_LATEST_SURGERY` / `GET_AUTH_STATUS`, catches rejections, and returns `true` for async responses.
2. **Create `extension/src/background/service-worker.js`:**
   - Import `captureBearerFromHeaders` and `createMessageHandler` from `./his-api-service.js`.
   - Register `chrome.webRequest.onSendHeaders.addListener` synchronously with `{ urls: ["http://10.212.1.100:2301/api/*"] }` and `["requestHeaders", "extraHeaders"]` (wrapping `extraHeaders` cleanly or passing standard `["requestHeaders", "extraHeaders"]` supported by Chrome MV3).
   - Register `chrome.runtime.onMessage.addListener(createMessageHandler())` synchronously at top level.

## Files to Create/Modify
- `extension/src/background/his-api-service.js` - Testable auth token storage, 2-step HIS API client, and message dispatcher
- `extension/src/background/service-worker.js` - Thin MV3 entry point wiring top-level `webRequest` and `runtime.onMessage` listeners
- `extension/test/setup.mjs` - Extend if needed with `webRequest` mock stubs

## Dependencies
- Phase 01 (`extension/manifest.json`, `src/shared/constants.js`, `src/shared/his-parser.js`, `test/setup.mjs`).

## Constraints
- Content scripts must NOT call `http://10.212.1.100:2301` directly; all API requests must flow through the Service Worker to satisfy CORS via `host_permissions`.
- Do not log or persist the `Bearer token` to `chrome.storage.local` or disk; keep it strictly in `chrome.storage.session`.
- Encode `xmlPath` per path segment (`xmlPath.split('/').map(encodeURIComponent).join('/')`) so forward slashes remain intact.

## Acceptance Criteria
- `captureBearerFromHeaders` stores the Bearer token in `storage.session` regardless of header casing (`Authorization` vs `authorization`) and ignores non-Bearer headers.
- `fetchLatestSurgery` resolves both `chanDoan` and cleaned `tenDichVu` across the two-step API flow when given a valid token.
- `401` responses clear `bearerToken` from `storage.session` and return `UNAUTHORIZED`.
- Missing `xmlPath` gracefully degrades to `ten2` (`phieu_in_fallback`) instead of failing.
- Message handler returns `true` for async actions and resolves `sendResponse` on both success and thrown errors.

## Comprehensive File-Based Test
- **Test File:** `extension/test/phase-02-background-service.test.mjs`
- **Coverage:** Runs via `node --test` using an in-memory `storage.session` stub and mocked `fetchImpl` to test:
  1. `captureBearerFromHeaders` extracting and updating tokens (ignoring non-Bearer headers and avoiding duplicate writes).
  2. `GET_LATEST_SURGERY` happy path (`phieu-in` -> `files/*.xml` -> parsed `chanDoan` + `tenDichVu`).
  3. `NO_TOKEN` response when `storage.session` is empty.
  4. `401 Unauthorized` response clearing the stored token and returning `UNAUTHORIZED`.
  5. `NO_SURGERY_REPORT` when `phieu_phau_thuat` is absent or `dsSoPhieu` is empty, and `phieu_in_fallback` when XML path is missing.
  6. `createMessageHandler` verifying `return true` and async `sendResponse` payload delivery.
