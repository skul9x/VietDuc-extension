# Phase 01: Multi-Domain Architecture, Consultation Route Parsing, Per-Origin Auth & Split Settings

**Target Plan:** `261202-1915-v5-multi-domain-mucb-hoichan-tabs`  
**Phase File:** `phase-01-multi-domain-routes-and-split-settings.md`  
**Status:** Completed

---

## Objective

Establish the origin-aware multi-domain foundation supporting both LAN (`http://10.212.1.100:2320` web / `http://10.212.1.100:2301` API) and external HTTPS (`https://his.vdug.org` same-origin reverse proxy), extend URL/SPA route parsing to recognize consultation creation and detail routes, isolate intercepted JWT Bearer tokens per API origin in background storage, enforce least-privilege sender validation, and split clinician settings into independent **Tên trưởng khoa\*** and **Thủ trưởng đơn vị\*** records plus configurable **Hội chẩn** staff (`Chủ trì`, `PTV chính`, `Thư ký`) with lossless migration from v4 settings.

---

## Scope

- Update MV3 manifest permissions, content script matches, and `web_accessible_resources` matches to include `https://his.vdug.org/*` alongside existing LAN origins.
- Upgrade `extension/src/shared/constants.js` with `HIS_ORIGIN_PAIRS`, allowed web/API origin sets, v5 storage keys, message types, Mục B (`P116`) constants, Hội chẩn (`loaiHoiChan: 30`, etc.) constants, and Trích BBHC (`P205`) constants.
- Upgrade `extension/src/shared/url-parser.js` with `resolveHisOriginContext`, `isAllowedHisOrigin`, `parseHisRoute`, and multi-domain `extractPatientIdFromUrl`.
- Upgrade `extension/src/content/spa-router.js` to emit enriched route state `{ url, patientId, consultationId, routeType, webOrigin, apiOrigin }`.
- Upgrade `extension/src/shared/discharge-settings.js` to split `doctorCode`/`doctorName` into `departmentHeadCode`/`departmentHeadName` and `hospitalDirectorCode`/`hospitalDirectorName` (defaulting both to `VD01207 - Vũ Văn Cường`), add `consultationChair*`, `consultationSurgeon*`, `consultationSecretary*`, and migrate legacy stored settings cleanly.
- Upgrade `extension/src/background/service-worker.js` and `extension/src/background/his-api-service.js` to capture Bearer tokens per `apiOrigin`, validate senders across all allowed web origins, and route background API calls (`fetchLatestSurgery`, `fetchStaffDirectory`, message handlers) to the matching `apiOrigin` + `webOrigin`.
- **Out of scope:** `Thời gian ra viện:` domain/DatePicker changes and Mục B signing logic (Phase 02), Consultation template/service implementation (Phase 03), DOM autofill engine (Phase 04), and Widget/Popup 2-Tab UI redesign (Phase 05).

---

## Requirements

### Functional
1. **Least-Privilege Multi-Domain Manifest (`extension/manifest.json`):**
   - `host_permissions` MUST explicitly list:
     - `"http://10.212.1.100:2320/*"`
     - `"http://10.212.1.100:2301/*"`
     - `"https://his.vdug.org/*"`
   - `content_scripts[0].matches` and `web_accessible_resources[0].matches` MUST explicitly list:
     - `"http://10.212.1.100:2320/*"`
     - `"https://his.vdug.org/*"`
   - MUST NOT add `"<all_urls>"`, `"http://*/*"`, `"https://*/*"`, or `"tabs"` permission.
2. **Origin-Pair Registry & Constants (`extension/src/shared/constants.js`):**
   - Preserve `HIS_WEB_ORIGIN = "http://10.212.1.100:2320"` and `HIS_API_ORIGIN = "http://10.212.1.100:2301"` as default fallback exports so single-origin callers/tests remain intact.
   - Export `HIS_VDUG_ORIGIN = "https://his.vdug.org"`.
   - Export `HIS_ORIGIN_PAIRS`:
     - `{ id: "lan", webOrigin: "http://10.212.1.100:2320", apiOrigin: "http://10.212.1.100:2301" }`
     - `{ id: "vdug", webOrigin: "https://his.vdug.org", apiOrigin: "https://his.vdug.org" }`
   - Export `HIS_ALLOWED_WEB_ORIGINS` (`Set`/frozen array) and `HIS_ALLOWED_API_ORIGINS` (`Set`/frozen array).
   - Add storage key prefix helpers / constants: `BEARER_TOKEN_ORIGIN_PREFIX: "hisBearerToken::"`, `TOKEN_CAPTURED_AT_ORIGIN_PREFIX: "hisTokenCapturedAt::"` alongside legacy `BEARER_TOKEN: "bearerToken"` and `TOKEN_CAPTURED_AT: "tokenCapturedAt"` (note: keep exact existing values `"bearerToken"` / `"tokenCapturedAt"` unchanged!).
   - Add `MUC_B_PHIEU_IN_QUERY: "maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201"` while preserving `PHIEU_IN_QUERY = "maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=200"` untouched.
   - Add `DEFAULT_CONSULTATION_STAFF`:
     - `chairCode: "VD01244"`, `chairName: "Đỗ Mạnh Hùng"`
     - `surgeonCode: "VD01244"`, `surgeonName: "Đỗ Mạnh Hùng"`
     - `secretaryCode: ""`, `secretaryName: ""` (empty indicates dynamic fallback to logged-in JWT user).
   - Expand `MESSAGE_TYPES` with:
     - `GET_CONSULTATION_CONTEXT: "GET_CONSULTATION_CONTEXT"`
     - `GET_CONSULTATION_STATUS: "GET_CONSULTATION_STATUS"`
     - `SIGN_CONSULTATION_EXTRACT: "SIGN_CONSULTATION_EXTRACT"`
     - `RESOLVE_CONSULTATION_PATIENT: "RESOLVE_CONSULTATION_PATIENT"`
     - `RUN_CONSULTATION_AUTOFILL_FROM_POPUP: "RUN_CONSULTATION_AUTOFILL_FROM_POPUP"`
   - Export shared domain constants used by later phases (`MUC_B_FORM_CODE = "P116"`, `MUC_B_REPORT_CODE = "EMR_BA002.2"`, `MUC_B_REPORT_ID = 493`, `MUC_B_EXCLUDED_FORM_CODE = "P126"`, `EXTRACT_FORM_CODE = "P205"`, `EXTRACT_REPORT_CODE = "trich_bien_ban"`, `EXTRACT_REPORT_ID = 41`, `EXTRACT_PHIEU_IN_QUERY = "maManHinh=023&maViTri=02301"`).
3. **Origin & Consultation Route Parsing (`extension/src/shared/url-parser.js`):**
   - `resolveHisOriginContext(urlOrOrigin)`: given a full URL or origin matching either web or API origins in `HIS_ORIGIN_PAIRS`, return `{ id, webOrigin, apiOrigin }`; return `null` for non-matching origins or malformed inputs.
   - `isAllowedHisOrigin(urlOrOrigin, { allowApiOrigins = false } = {})`: boolean validation helper.
   - `parseHisRoute(urlString)`:
     - Reject any non-allowed web origin → `{ webOrigin: null, apiOrigin: null, routeType: null, patientId: null, consultationId: null }`.
     - Pattern 1 (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{numericId}`): `routeType = "patient_detail"`, `patientId = numericId`, `consultationId = null`.
     - Pattern 2 (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi` with query `?nbDotDieuTriId={numericId}`): `routeType = "consultation_create"`, `patientId = numericId`, `consultationId = null`.
     - Pattern 3 (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/{numericId}`): `routeType = "consultation_detail"`, `consultationId = numericId`, `patientId = query.get("nbDotDieuTriId")` (if valid positive integer, else `null` — never confuse `bienBanHoiChanId` with `nbDotDieuTriId`).
     - Any other path on an allowed web origin: `routeType = "other"`, `patientId = null`, `consultationId = null`.
   - `extractPatientIdFromUrl(urlString)`: delegates to `parseHisRoute(urlString)?.patientId ?? null`, thus supporting both LAN and `https://his.vdug.org` and consultation `?nbDotDieuTriId=` routes seamlessly.
4. **SPA Route Observer Enhancement (`extension/src/content/spa-router.js`):**
   - Call `parseHisRoute(currentUrl)` on each evaluation and emit `{ url, patientId, consultationId, routeType, webOrigin, apiOrigin }` whenever `url`, `patientId`, or `consultationId` changes.
5. **Split Doctor & Consultation Settings + Legacy Migration (`extension/src/shared/discharge-settings.js`):**
   - Replace single-signer schema with split independent defaults in `DEFAULT_DISCHARGE_SETTINGS`:
     - `templateCase: "lung"`
     - `dischargeMode: "ra_vien"`
     - `departmentHeadCode: DEFAULT_DOCTOR.code` (`"VD01207"`), `departmentHeadName: DEFAULT_DOCTOR.name` (`"Vũ Văn Cường"`)
     - `hospitalDirectorCode: DEFAULT_DOCTOR.code` (`"VD01207"`), `hospitalDirectorName: DEFAULT_DOCTOR.name` (`"Vũ Văn Cường"`)
     - `consultationChairCode: "VD01244"`, `consultationChairName: "Đỗ Mạnh Hùng"`
     - `consultationSurgeonCode: "VD01244"`, `consultationSurgeonName: "Đỗ Mạnh Hùng"`
     - `consultationSecretaryCode: ""`, `consultationSecretaryName: ""`
   - Migration logic in `sanitizeDischargeSettings(rawSettings)`:
     - Detect legacy payload `{ doctorCode, doctorName }` when explicit `departmentHeadCode` or `hospitalDirectorCode` keys are absent (`typeof raw.departmentHeadCode !== "string"` / `typeof raw.hospitalDirectorCode !== "string"`): migrate legacy `doctorCode`/`doctorName` into `departmentHead*` and `hospitalDirector*` respectively before applying defaults.
     - Persist clean canonical structure without retaining stale ambiguous `doctorCode`/`doctorName` keys in `chrome.storage.local` once saved via `saveDischargeSettings` / `updateDischargeSettings`.
6. **Per-Origin Bearer Capture, Storage & Request Routing (`service-worker.js`, `his-api-service.js`):**
   - Update `chrome.webRequest.onSendHeaders` URL filter in `service-worker.js` to:
     `{ urls: ["http://10.212.1.100:2301/api/*", "https://his.vdug.org/api/*"] }`
     and forward `{ requestUrl: details?.url }` into `captureBearerFromHeaders(details?.requestHeaders, storage, { requestUrl: details?.url })`.
   - Implement race-free per-origin token storage helpers in `his-api-service.js`:
     - Use **dedicated per-origin keys** (`getBearerTokenStorageKey(apiOrigin)` → `hisBearerToken::${normalizedApiOrigin}` and `getTokenCapturedAtStorageKey(apiOrigin)` → `hisTokenCapturedAt::${normalizedApiOrigin}`) instead of a shared Read-Modify-Write dictionary key, eliminating concurrent `onSendHeaders` / `401` eviction race conditions across simultaneous tabs and service-worker restarts.
     - `readBearerToken(storage, apiOrigin = HIS_API_ORIGIN)`: reads `getBearerTokenStorageKey(normalizedApiOrigin)` first; if `normalizedApiOrigin === HIS_API_ORIGIN` and the scoped key is absent, falls back to legacy `STORAGE_KEYS.BEARER_TOKEN` for backward compatibility.
     - `writeBearerToken(storage, token, apiOrigin = HIS_API_ORIGIN)`: checks the scoped key first and writes `hisBearerToken::${apiOrigin}` + `hisTokenCapturedAt::${apiOrigin}` (wrapped in a per-storage async mutex lock so duplicate header writes don't race); syncs legacy `STORAGE_KEYS.BEARER_TOKEN` / `TOKEN_CAPTURED_AT` **only** when `apiOrigin === HIS_API_ORIGIN`.
     - `clearBearerToken(storage, apiOrigin = HIS_API_ORIGIN)`: removes only the scoped keys for `apiOrigin` (plus legacy keys when `apiOrigin === HIS_API_ORIGIN`), never wiping a healthy `https://his.vdug.org` token when a `10.212.1.100:2301` request returns `401`.
   - Update `isAuthorizedSender(sender, runtimeId)`:
     - Verify `sender.id === runtimeId` (or matching `sender.origin` / `sender.url` when extension origin is present).
     - When `sender.tab` is present, verify `resolveHisOriginContext(sender.origin || sender.tab.url || sender.url) !== null`; when `sender.tab` is absent (extension popup), allow if `sender.id === runtimeId` or `sender.origin === \`chrome-extension://${runtimeId}\`` or `sender.url` starts with `chrome-extension://${runtimeId}/` (preserving existing popup & test authorization behavior).
   - Export `resolveRequestOrigins(message, sender)` returning `{ webOrigin, apiOrigin, hasExplicitOrigin }`:
     - Inspects in priority order: `message?.hisOrigin` → `message?.tabUrl` → `sender?.origin` → `sender?.tab?.url` → `sender?.url` (filtering out `chrome-extension://` so Popup requests without `hisOrigin` report `hasExplicitOrigin: false` and fall back to `{ webOrigin: HIS_WEB_ORIGIN, apiOrigin: HIS_API_ORIGIN }`).
   - Update `fetchLatestSurgery(patientId, deps)` and `fetchStaffDirectory(deps)` and `GET_AUTH_STATUS` to accept `apiOrigin` / `webOrigin`:
     - When `GET_AUTH_STATUS` receives an explicit HIS origin (`hasExplicitOrigin === true`), return `{ ok: true, hasToken, apiOrigin, webOrigin, tokenCapturedAt, signer }` strictly scoped to that origin.
     - When `GET_AUTH_STATUS` is called without an explicit HIS origin (e.g., Popup opened on a non-HIS tab), inspect all `HIS_ORIGIN_PAIRS` and select the most recently captured non-expired session (falling back to latest expired session, then `HIS_API_ORIGIN`), returning `{ ok: true, hasToken, apiOrigin, webOrigin, tokenCapturedAt, signer, origins }` so users logged into `https://his.vdug.org` still see `"Đã kết nối HIS"`.

### Non-Functional
- **Security / Token Isolation:** Tokens captured on `http://10.212.1.100:2301` must NEVER be transmitted in `Authorization` headers to `https://his.vdug.org` or vice versa.
- **Zero Breaking Signature Changes:** Existing exports (`extractPatientIdFromUrl`, `HIS_WEB_ORIGIN`, `HIS_API_ORIGIN`, `captureBearerFromHeaders`, `fetchLatestSurgery`, `fetchStaffDirectory`, `sanitizeDischargeSettings`) preserve their positional argument signatures and optional `deps` ergonomics.
- **Stateless Background:** Token maps live exclusively in `chrome.storage.session` (never cached globally in memory).

---

## How to Implement

### Step 1: Update `extension/manifest.json`
- Expand `host_permissions` to `["http://10.212.1.100:2320/*", "http://10.212.1.100:2301/*", "https://his.vdug.org/*"]`.
- Expand `content_scripts[0].matches` and `web_accessible_resources[0].matches` to `["http://10.212.1.100:2320/*", "https://his.vdug.org/*"]`.

### Step 2: Update `extension/src/shared/constants.js`
- Add `HIS_VDUG_ORIGIN`, `HIS_ORIGIN_PAIRS`, `HIS_ALLOWED_WEB_ORIGINS`, `HIS_ALLOWED_API_ORIGINS`, `DEFAULT_CONSULTATION_STAFF`, `MUC_B_*`, `MUC_B_PHIEU_IN_QUERY`, `EXTRACT_*`, and `BEARER_TOKEN_ORIGIN_PREFIX` / `TOKEN_CAPTURED_AT_ORIGIN_PREFIX` + consultation `MESSAGE_TYPES`.
- Update `DEFAULT_DISCHARGE_SETTINGS` with split `departmentHead*`, `hospitalDirector*`, and `consultation*` fields.

### Step 3: Update `extension/src/shared/url-parser.js` and `extension/src/content/spa-router.js`
- Implement `resolveHisOriginContext`, `isAllowedHisOrigin`, and `parseHisRoute` using the native `URL` constructor (catching errors cleanly, verifying exact `protocol + host + port` origin match via `HIS_ORIGIN_PAIRS`, and using strict regexes `/^\/quan-ly-noi-tru\/chi-tiet-nguoi-benh-noi-tru\/(\d+)$/`, `/^\/quan-ly-noi-tru\/chi-tiet-nguoi-benh-noi-tru\/bien-ban-hoi-chan\/them-moi$/`, `/^\/quan-ly-noi-tru\/chi-tiet-nguoi-benh-noi-tru\/bien-ban-hoi-chan\/chi-tiet\/(\d+)$/` after trailing slash normalization).
- Update `extractPatientIdFromUrl` to return `parseHisRoute(urlString)?.patientId ?? null`.
- Update `observeSpaRouteChanges` in `spa-router.js` to compute `const route = parseHisRoute(currentUrl)` and pass `{ url: currentUrl, patientId: route.patientId, consultationId: route.consultationId, routeType: route.routeType, webOrigin: route.webOrigin, apiOrigin: route.apiOrigin }` to `onRouteChange`.

### Step 4: Update `extension/src/shared/discharge-settings.js`
- Update `sanitizeDischargeSettings` to migrate legacy `{ doctorCode, doctorName }` keys when split keys are absent, sanitize each independent pair (`departmentHeadCode`/`Name`, `hospitalDirectorCode`/`Name`, `consultationChair*`, `consultationSurgeon*`, `consultationSecretary*`), and freeze/validate allowed `templateCase` & `dischargeMode` values.
- Ensure `normalizeStringField` strips leading/trailing whitespace safely with defaults (`"VD01207"` / `"Vũ Văn Cường"` for head & director; `"VD01244"` / `"Đỗ Mạnh Hùng"` for chair & surgeon; `""` for secretary).

### Step 5: Update `extension/src/background/service-worker.js` & `extension/src/background/his-api-service.js`
- In `service-worker.js`: subscribe `onSendHeaders` to both API origin filters and pass `{ requestUrl: details?.url }` into `captureBearerFromHeaders`.
- In `his-api-service.js`:
  - Add `readBearerToken`, `writeBearerToken`, `clearBearerToken` operating on per-origin keys `hisBearerToken::${apiOrigin}` / `hisTokenCapturedAt::${apiOrigin}` with per-storage async write mutex serialization and legacy fallback for `HIS_API_ORIGIN` (no RMW races across concurrent origins).
  - Add `resolveRequestOrigins(message, sender)` and thread `{ apiOrigin, webOrigin }` into `fetchLatestSurgery`, `fetchStaffDirectory`, and `GET_AUTH_STATUS` (scoping to the active origin when explicit, or picking the newest active session across `HIS_ORIGIN_PAIRS` when opened from a non-HIS tab).
  - Harden `isAuthorizedSender(sender, runtimeId)` to check both `10.212.1.100:2320` and `https://his.vdug.org`.

---

## Files to Create / Modify

- **Modify:** `extension/manifest.json` — Add `https://his.vdug.org/*` to `host_permissions`, `content_scripts.matches`, and `web_accessible_resources.matches`.
- **Modify:** `extension/src/shared/constants.js` — Add origin-pair constants, Mục B/Hội chẩn/Trích BBHC constants, `MUC_B_PHIEU_IN_QUERY`, split settings defaults, new message types, per-origin token key prefix constants.
- **Modify:** `extension/src/shared/url-parser.js` — Add `resolveHisOriginContext`, `isAllowedHisOrigin`, `parseHisRoute`; generalize `extractPatientIdFromUrl` to multi-origin & consultation create routes.
- **Modify:** `extension/src/content/spa-router.js` — Emit full parsed route metadata (`routeType`, `consultationId`, `webOrigin`, `apiOrigin`).
- **Modify:** `extension/src/shared/discharge-settings.js` — Split `departmentHead*` and `hospitalDirector*`, add `consultation*` defaults, implement lossless legacy migration.
- **Modify:** `extension/src/background/service-worker.js` — Capture headers from both `http://10.212.1.100:2301/api/*` and `https://his.vdug.org/api/*` passing `details.url`.
- **Modify:** `extension/src/background/his-api-service.js` — Per-origin token storage helpers, `resolveRequestOrigins`, multi-origin `isAuthorizedSender`, origin-aware `fetchLatestSurgery`, `fetchStaffDirectory`, and `GET_AUTH_STATUS`.
- **Create (Test Only):** `extension/test/v5-phase-01-multi-domain-routes-and-settings.test.mjs` — Phase 01 test suite.

---

## Dependencies

- Existing `extension/src/shared/jwt-decoder.js` and `extension/test/setup.mjs`.
- Note for Phase 06 regression alignment: `extension/test/phase-01-parsers.test.mjs` and `extension/test/discharge-phase-01-domain-and-settings.test.mjs` currently assert exact legacy 2-item `manifest.host_permissions` and legacy `doctorCode`/`doctorName` shapes in `DEFAULT_DISCHARGE_SETTINGS`; Phase 06 updates those legacy baseline test assertions cleanly (or aliases backward-compatibility where strictly intended).

---

## Constraints

- **No `<all_urls>` / wildcard domains** in `manifest.json` or `onSendHeaders`.
- **Zero mixing of LAN & `his.vdug.org` tokens:** An active session on `http://10.212.1.100:2301` must never authorize or leak `Authorization: Bearer ...` onto `https://his.vdug.org`.
- **Never misparse `bienBanHoiChanId` as `nbDotDieuTriId`:** On `/bien-ban-hoi-chan/chi-tiet/134593`, `consultationId` is `"134593"` and `patientId` is `null` (unless `?nbDotDieuTriId=` is present).
- Keep all shared logic free of `window`/`document` dependencies.

---

## Acceptance Criteria

1. `manifest.json` grants least-privilege access for both `10.212.1.100:2320/:2301` and `https://his.vdug.org`, passing JSON validation with zero wildcard origins.
2. `parseHisRoute` and `extractPatientIdFromUrl` correctly parse:
   - `http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`
   - `https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`
   - `https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=587722`
   - `https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/134593` (`consultationId === "134593"`, `patientId === null`)
3. `captureBearerFromHeaders` isolates JWT tokens by `apiOrigin`; expiring/clearing `http://10.212.1.100:2301` token preserves `https://his.vdug.org` token untouched.
4. `sanitizeDischargeSettings({ doctorCode: "VD09999", doctorName: "BS Test" })` migrates both `departmentHead*` and `hospitalDirector*` to `"VD09999"`/`"BS Test"`, while saving `{ departmentHeadCode: "VD01111", hospitalDirectorCode: "VD02222" }` preserves both independently.
5. `fetchLatestSurgery` and `fetchStaffDirectory` send HTTP requests to `https://his.vdug.org/api/...` when `apiOrigin === "https://his.vdug.org"`, using the `his.vdug.org` bearer token and `Origin`/`uri` corresponding to `https://his.vdug.org`.

---

## Comprehensive File-Based Test

- **Test File:** `extension/test/v5-phase-01-multi-domain-routes-and-settings.test.mjs`
- **Execution Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v5-phase-01-multi-domain-routes-and-settings.test.mjs`
- **Required Test Cases Covered Inside This Single File:**
  1. **Manifest Dual-Origin Least-Privilege Check:** Asserts `manifest.host_permissions`, `content_scripts[0].matches`, and `web_accessible_resources[0].matches` match explicit LAN + `https://his.vdug.org` origins and exclude `<all_urls>` / `tabs`.
  2. **Origin Resolver & Multi-Domain Route Parser:** Verifies `resolveHisOriginContext`, `parseHisRoute`, and `extractPatientIdFromUrl` across LAN patient detail, `his.vdug.org` patient detail, consultation `/them-moi?nbDotDieuTriId=587722`, consultation `/chi-tiet/134593`, trailing slashes, non-numeric IDs, and rejected third-party domains.
  3. **SPA Router Emission:** Verifies `observeSpaRouteChanges` fires updated `{ routeType, patientId, consultationId, webOrigin, apiOrigin }` transitions between patient detail → consultation create → consultation detail on `https://his.vdug.org`.
  4. **Per-Origin Bearer Token Isolation & Request Routing:** Simulates `captureBearerFromHeaders` on `http://10.212.1.100:2301/api/...` with Token A and `https://his.vdug.org/api/...` with Token B; asserts Token A is never sent to `his.vdug.org`, `401` on LAN clears only LAN token while preserving Token B, and `fetchLatestSurgery` + `fetchStaffDirectory` call `${apiOrigin}/api/...`.
  5. **Sender Authorization Allowlist:** Verifies `isAuthorizedSender` accepts tabs on `10.212.1.100:2320`, `https://his.vdug.org`, and the extension popup, and rejects tabs on `https://evil.example.com` or mismatched extension IDs.
  6. **Split Settings & Legacy Migration:** Verifies `sanitizeDischargeSettings` + `loadDischargeSettings`/`updateDischargeSettings` migrating legacy `{ doctorCode, doctorName }`, storing distinct `departmentHead*` vs `hospitalDirector*`, and keeping `consultationChair*`/`consultationSurgeon*`/`consultationSecretary*` defaults cleanly.
