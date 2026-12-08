# Phase 01: Runtime Manifest, Constants & Origin Core Migration

**Status:** ✅ Completed  
**Dependencies:** `v5.10` baseline (`extension/manifest.json`, `extension/src/shared/constants.js`, `extension/src/shared/url-parser.js`, `extension/src/shared/ui-helpers.js`, `extension/src/background/his-api-service.js`, `extension/src/background/service-worker.js`)  
**Single Verification Test:** `extension/test/v511-phase-01-vduh-origin-core.test.mjs`

---

## 1. Objective

Replace `https://his.vdug.org` with `https://his.vduh.org` across all Chrome MV3 manifest declarations and core runtime constants/comments so the extension registers, injects, captures Bearer tokens, parses routes, and isolates sessions for `https://his.vduh.org` (same-origin API) while keeping `http://10.212.1.100:2320` → `http://10.212.1.100:2301` intact and explicitly rejecting `https://his.vdug.org`.

---

## 2. Scope

**In Scope:**
- `extension/manifest.json` (`host_permissions`, `content_scripts[0].matches`, `web_accessible_resources[0].matches`)
- `extension/src/shared/constants.js` (`HIS_VDUH_ORIGIN`, `HIS_ORIGIN_PAIRS`, derived `HIS_ALLOWED_WEB_ORIGINS` / `HIS_ALLOWED_API_ORIGINS`)
- JSDoc comments in `extension/src/background/his-api-service.js` and `extension/src/shared/ui-helpers.js`
- Creation of `extension/test/v511-phase-01-vduh-origin-core.test.mjs`

**Out of Scope:**
- Reconciling the 34 legacy test files and 12 active checklists (Phase 02)
- Rebuilding `extension/dist/` and publishing the v5.11 QA checklist (Phase 03)
- Any UI redesign, API payload changes, or new clinical workflows

---

## 3. Requirements

### Functional
1. **`extension/manifest.json` Least-Privilege Origin Replacement:**
   - `host_permissions` MUST equal `["http://10.212.1.100:2320/*", "http://10.212.1.100:2301/*", "https://his.vduh.org/*"]`.
   - `content_scripts[0].matches` MUST equal `["http://10.212.1.100:2320/*", "https://his.vduh.org/*"]`.
   - `web_accessible_resources[0].matches` MUST equal `["http://10.212.1.100:2320/*", "https://his.vduh.org/*"]`.
   - Zero occurrences of `his.vdug.org` may remain anywhere in `manifest.json`.
2. **`extension/src/shared/constants.js` Clean Constant & Pair Migration:**
   - Replace `export const HIS_VDUG_ORIGIN = "https://his.vdug.org";` with `export const HIS_VDUH_ORIGIN = "https://his.vduh.org";` (remove `HIS_VDUG_ORIGIN` completely with no alias).
   - Update the second entry of `HIS_ORIGIN_PAIRS` to `Object.freeze({ id: "vduh", webOrigin: HIS_VDUH_ORIGIN, apiOrigin: HIS_VDUH_ORIGIN })`.
   - Derived `HIS_ALLOWED_WEB_ORIGINS` and `HIS_ALLOWED_API_ORIGINS` must automatically include `https://his.vduh.org` and exclude `https://his.vdug.org`.
3. **Downstream Origin Core Compatibility:**
   - `resolveHisOriginContext`, `isAllowedHisOrigin`, and `parseHisRoute` in `url-parser.js`, `formatOriginHostLabel` in `ui-helpers.js`, `isAuthorizedSender`, `captureBearerFromHeaders`, `readBearerToken`/`writeBearerToken`/`clearBearerToken` in `his-api-service.js`, `WEB_REQUEST_URL_FILTERS` in `service-worker.js`, and `buildPreopSessionKey` in `preop-domain.js` must operate on `https://his.vduh.org` seamlessly while keeping LAN `:2320`/`:2301` isolated.

### Non-Functional
- Maintain zero dynamic `import()` under `extension/src/background/`.
- Keep `extension/src/shared/` 100% pure ESM (no `chrome.*` or DOM references).
- Maintain zero external runtime dependencies.
- Fail closed on legacy `https://his.vdug.org`, insecure downgrade `http://his.vduh.org`, and spoofing hosts (`https://his.vduh.org.evil.com`, `https://evil.vduh.org`).

---

## 4. How to Implement

1. **Edit `extension/manifest.json`:**
   - Line 15 (`host_permissions`): replace `"https://his.vdug.org/*"` with `"https://his.vduh.org/*"`.
   - Line 25 (`content_scripts[0].matches`): replace `"https://his.vdug.org/*"` with `"https://his.vduh.org/*"`.
   - Line 41 (`web_accessible_resources[0].matches`): replace `"https://his.vdug.org/*"` with `"https://his.vduh.org/*"`.
2. **Edit `extension/src/shared/constants.js`:**
   - Line 8: replace `export const HIS_VDUG_ORIGIN = "https://his.vdug.org";` with `export const HIS_VDUH_ORIGIN = "https://his.vduh.org";`.
   - Lines 17–19 (`HIS_ORIGIN_PAIRS`): replace `id: "vdug"` and `HIS_VDUG_ORIGIN` references with `id: "vduh"` and `HIS_VDUH_ORIGIN`.
3. **Update JSDoc comments:**
   - `extension/src/background/his-api-service.js` line 600: replace `https://his.vdug.org` with `https://his.vduh.org`.
   - `extension/src/shared/ui-helpers.js` line 588: replace `his.vdug.org` with `his.vduh.org`.
4. **Verify derived runtime files require zero logic edits:**
   - `extension/src/background/service-worker.js` constructs `WEB_REQUEST_URL_FILTERS` from `[...HIS_ALLOWED_API_ORIGINS].map((origin) => `${origin}/api/*`)`.
   - `extension/src/shared/url-parser.js` derives all allowlist checks from `HIS_ORIGIN_PAIRS`.
   - `extension/src/content/clipboard.js` checks `win?.isSecureContext` automatically (`navigator.clipboard.writeText` on `https://his.vduh.org`).
5. **Create `extension/test/v511-phase-01-vduh-origin-core.test.mjs`** implementing all test cases specified in Section 9.

---

## 5. Files to Create/Modify

- **Modify:** `extension/manifest.json` — Update `host_permissions`, `content_scripts[0].matches`, and `web_accessible_resources[0].matches` to `https://his.vduh.org/*`.
- **Modify:** `extension/src/shared/constants.js` — Rename `HIS_VDUG_ORIGIN` → `HIS_VDUH_ORIGIN = "https://his.vduh.org"` and update `HIS_ORIGIN_PAIRS` entry `id: "vduh"`.
- **Modify:** `extension/src/background/his-api-service.js` — Update JSDoc comment at line 600 to `https://his.vduh.org`.
- **Modify:** `extension/src/shared/ui-helpers.js` — Update JSDoc comment at line 588 to `his.vduh.org`.
- **Create:** `extension/test/v511-phase-01-vduh-origin-core.test.mjs` — Comprehensive verification suite for Phase 01.

---

## 6. Dependencies

- `v5.10` baseline repository state.

---

## 7. Constraints

- Do **not** retain `HIS_VDUG_ORIGIN` as a deprecated alias; breaking imports in legacy tests must surface cleanly for Phase 02 reconciliation.
- Do **not** add wildcard permissions (`<all_urls>`, `https://*.vduh.org/*`, or `http://his.vduh.org/*`).
- Do **not** alter `HIS_WEB_ORIGIN` (`http://10.212.1.100:2320`) or `HIS_API_ORIGIN` (`http://10.212.1.100:2301`).
- Note: Full `npm --prefix extension test` will temporarily fail on legacy tests importing `HIS_VDUG_ORIGIN` until Phase 02 completes; verify Phase 01 directly using `node --import ./extension/test/setup.mjs --test extension/test/v511-phase-01-vduh-origin-core.test.mjs`.

---

## 8. Acceptance Criteria

- [x] `extension/manifest.json` declares `https://his.vduh.org/*` in `host_permissions`, `content_scripts[0].matches`, and `web_accessible_resources[0].matches`, with zero `vdug` strings.
- [x] `extension/src/shared/constants.js` exports `HIS_VDUH_ORIGIN === "https://his.vduh.org"`, does not export `HIS_VDUG_ORIGIN`, and defines `{ id: "vduh", webOrigin: "https://his.vduh.org", apiOrigin: "https://his.vduh.org" }`.
- [x] Zero case-insensitive `vdug` occurrences remain in `extension/manifest.json` or anywhere under `extension/src/`.
- [x] `resolveHisOriginContext`, `isAllowedHisOrigin`, `parseHisRoute`, `formatOriginHostLabel`, `isAuthorizedSender`, `captureBearerFromHeaders`, `writeBearerToken`, `clearBearerToken`, and `buildPreopSessionKey` work for `https://his.vduh.org` while rejecting `https://his.vdug.org`.
- [x] `node --import ./extension/test/setup.mjs --test extension/test/v511-phase-01-vduh-origin-core.test.mjs` passes 100% (0 failures, 0 skipped).

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v511-phase-01-vduh-origin-core.test.mjs`

Concrete test cases:
1. **Manifest Least-Privilege Verification:** Reads `extension/manifest.json` and asserts `permissions`, `host_permissions`, `content_scripts[0].matches`, and `web_accessible_resources[0].matches` contain `https://his.vduh.org/*`, preserve `http://10.212.1.100:2320/*` and `http://10.212.1.100:2301/*`, and exclude `https://his.vdug.org/*` and `<all_urls>`.
2. **Constants & Origin Pair Structure:** Imports `extension/src/shared/constants.js` and asserts `HIS_VDUH_ORIGIN === "https://his.vduh.org"`, `Object.hasOwn(constants, "HIS_VDUG_ORIGIN") === false`, `HIS_ORIGIN_PAIRS` is frozen with `{ id: "lan", ... }` and `{ id: "vduh", webOrigin: "https://his.vduh.org", apiOrigin: "https://his.vduh.org" }`, and `HIS_ALLOWED_WEB_ORIGINS` / `HIS_ALLOWED_API_ORIGINS` contain `HIS_VDUH_ORIGIN` and exclude `https://his.vdug.org`.
3. **Route Parsing & Host Formatting on `https://his.vduh.org`:** Verifies `parseHisRoute()` across patient detail (`/587722` and `/594441/2612011190/`), consultation create (`/them-moi`, `/them-moi/594441`, `/them-moi/594441/2612011190`), consultation detail (`/134593` and `/594441/2612011190/135169/`), non-patient HIS route (`/quan-ly-noi-tru/danh-sach`), and `formatOriginHostLabel("https://his.vduh.org") === "his.vduh.org"`.
4. **Fail-Closed Negative Origin Rejection:** Asserts `resolveHisOriginContext`, `isAllowedHisOrigin`, `parseHisRoute`, and `isAuthorizedSender` all reject `https://his.vdug.org`, `http://his.vduh.org`, `https://his.vduh.org.evil.com`, and `https://evil.vduh.org`.
5. **Token Capture, Storage Scoping & Clear Isolation:** Verifies `captureBearerFromHeaders` accepts `https://his.vduh.org/api/his/v1/ping` and ignores `https://his.vdug.org/api/his/v1/ping`; verifies `writeBearerToken` and `clearBearerToken(storage, HIS_VDUH_ORIGIN)` leave LAN `:2301` tokens intact; verifies `buildPreopSessionKey(HIS_VDUH_ORIGIN, "597314", "11152")` scopes cleanly to `https://his.vduh.org`.
6. **Static `src/` & `manifest.json` Cleanliness Scan:** Walks `extension/manifest.json` and all files under `extension/src/` and asserts zero case-insensitive `/vdug/i` matches remain.
