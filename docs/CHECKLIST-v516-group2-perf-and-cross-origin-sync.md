# Live Chrome QA Checklist — v5.16 Group 2 Performance Optimizations & Cross-Origin Sync (Waves 2A–2D)

**Origins under test:**
- LAN HIS Web + API: `http://10.212.1.100:2320` -> `http://10.212.1.100:2301`
- External HIS Web + API: `https://his.vduh.org` -> `https://api-his.vduh.org`

> Build the production MV3 bundle first with `npm --prefix extension run build` and confirm `validateDistBundle()` passes, then load or reload `extension/dist/` in `chrome://extensions` (**Developer mode** -> **Load unpacked** or **Reload**).

---

## 1. Production `extension/dist/` Build, Load & Least-Privilege Manifest Audit
- [ ] **Check 1.1 (Build, Chunk Splitting & `validateDistBundle()`):**
  - Run `npm --prefix extension run build` and confirm `validateDistBundle()` succeeds with zero CSP violations (`eval`, `new Function`, inline `<script>` / event handlers), zero dynamic `import()` or external relative imports inside `dist/src/background/service-worker.js`, and every split chunk under `dist/src/content/` matched by `web_accessible_resources` (`src/content/*.js`).
- [ ] **Check 1.2 (`extension/dist/` Load & Least-Privilege Permissions):**
  - Open `chrome://extensions`, enable **Developer mode**, and load or reload `extension/dist/`.
  - Confirm `manifest.json` retains exact 4 permissions: `["activeTab", "storage", "webRequest", "clipboardWrite"]` (no `alarms`, no `tabs`).
  - Open **Details** -> **Site access** and confirm only `http://10.212.1.100:2320/*`, `http://10.212.1.100:2301/*`, `https://his.vduh.org/*`, and `https://api-his.vduh.org/*` are listed.

---

## 2. Wave 2A — Service Worker Network, Auth & Cache Hardening (`PERF-001`, `PERF-013`, `PERF-026`, D1–D3)
- [ ] **Check 2.1 (Parallel DevTools Network Waterfalls — `PERF-001`, D1):**
  - Open the extension Service Worker DevTools -> **Network** tab on an inpatient chart (e.g. `597314` / `587722`).
  - Trigger **Pre-op CS cấp 2**, **Thụt tháo**, **Thuốc**, **Suất ăn**, **Gán ký 4 tờ**, **Gán ký Thủ trưởng**, and **Hội chẩn** checks:
    - Confirm Pre-op Wave 2 overlaps `GET /nb-to-dieu-tri/ton-tai-to-dieu-tri` concurrently with `GET /nb-to-dieu-tri/tong-hop` (while standalone sheet creation still checks `ton-tai-to-dieu-tri`).
    - Confirm drug/warehouse, meal/tech-service, P088 `phieu-in` + editor reads, Cover Sheet Step B (`L2`) preconditions, and 4-form / Director preconditions fire concurrently in parallel waves rather than serial waterfalls (and 4-form signing skips redundant `GET /noi-tru/{id}`).
    - Confirm all mutations (`POST`, `PUT`, `PATCH`, `/trinh-ky`) remain strictly sequential.
- [ ] **Check 2.2 (Mục A `201`-First & Consultation Single-Auth / Non-Blocking Queue — `PERF-001`, `PERF-013`, D3):**
  - On Tab 2 (**Làm Hội chẩn**), trigger **Mục A [HC] (P123)** auto-fill & sign (`603797`): verify `GET /phieu-in/{id}?chiDinhTuLoaiDichVu=201` fires first (without a redundant preceding `200` call when P123 exists on `201`).
  - Trigger **Gán ký** on Trích BBHC (**P205**): verify L1 sign responds promptly without blocking on `/nb-dot-dieu-tri/{id}` enrichment, while still auto-enqueuing to **DS chờ ký Chủ tọa**.
- [ ] **Check 2.3 (`403 Forbidden` Non-Eviction vs `401 Unauthorized` Origin-Scoped Eviction — `PERF-026`, D2, D5):**
  > **MV3 DevTools Keep-Alive Trap:** Always test Service Worker termination with ALL Service Worker DevTools windows **CLOSED** via `chrome://serviceworker-internals` (**Stop** / **Terminate**), then reopen logs after triggering the request.
  - Trigger an HTTP `403` permission denial on an endpoint (e.g. restricted form/action): confirm a clear permission-denied (`FORBIDDEN`) message is shown, `#auth-error-banner` does **not** falsely demand re-login, and the valid `hisBearerToken::*` + catalog caches remain intact.
  - Trigger an HTTP `401 Unauthorized` on one origin (e.g. expired session on `http://10.212.1.100:2320` after cold SW stop): confirm ONLY that origin's `hisBearerToken::*` and catalog caches are evicted while the sibling origin (`https://his.vduh.org`) stays logged in and unaffected.
  - Confirm expired Tier-2 catalog cache refresh overwrites cleanly on success without clearing valid catalogs on transient failures.

---

## 3. Wave 2B — Content Script DOM, Lazy Boot & Bundle Split (`PERF-004`, `PERF-017`, `PERF-018`, `PERF-019`)
- [ ] **Check 3.1 (Zero Idle Overhead on HIS Tabs — `PERF-018`):**
  - Load any HIS page (`http://10.212.1.100:2320` and `https://his.vduh.org`) without opening/clicking autofill in the Popup.
  - Confirm idle content script mounts zero floating DOM, makes zero `chrome.storage.local.get` calls, registers zero `chrome.storage.onChanged` listeners, and emits zero `chrome.runtime.sendMessage` calls.
- [ ] **Check 3.2 (Smooth Consultation & Discharge Autofill Without Reflow Jank — `PERF-004`, `PERF-017`, `PERF-019`):**
  - Open **Biên bản hội chẩn thông qua mổ** (`604362` / `609248`) and click **Điền thông tin Hội chẩn**: verify smooth Phase A -> surgical swap -> Phase B population via the smaller consultation lazy chunk (`consultation-autofill-domain.js`, excluding `cover-sheet-domain.js` and `ui-helpers.js`).
  - Open **Thông tin ra viện** modal and click **Điền thông tin Ra viện**: verify smooth autofill without layout/reflow jank or redundant missing-field rescans, and confirm `bfcache` eligibility + fresh Extension Settings pickup after **Back/Forward** navigation (`pageshow` persisted).

---

## 4. Wave 2C — Popup Slimming, Draft Dirty-Check & Domain Cloning (`PERF-022`, `PERF-023`, `PERF-014`, `PERF-015`)
- [ ] **Check 4.1 (Fast Popup Open & Deferred Settings Options — `PERF-022`):**
  - Open the Toolbar Popup with **Cài đặt** collapsed: verify immediate open and confirm Settings `<select>` elements stay unpopulated (`0` `<option>` rows) until clicking **Cài đặt** (`#settings-toggle-btn`).
  - Inside **Cài đặt**, type a 1-character search query in staff search: verify bounded, responsive option rendering (`<= 250` options) and accurate selection persistence.
- [ ] **Check 4.2 (Mục A Draft Dirty-Check & Exact Signing Payload Parity — `PERF-023`, `PERF-014`, `PERF-015`):**
  - Open Tab 2 (**Làm Hội chẩn**), inspect `chrome.storage.local` writes while typing/blurring/closing **Mục A [HC]**: confirm unchanged drafts perform zero redundant `storage.local.set` writes, while edited drafts flush synchronously on close.
  - Execute P478 + Mục B, Mục A (P123), P088, and 4-form / Director signing: confirm HIS accepts every payload with identical clinical fields and status verification as prior releases.

---

## 5. Wave 2D — Cross-Origin Clinical Workflow State Sync (`SYNC-001`, `SYNC-002`, `SYNC-003`, D4–D5)
- [ ] **Check 5.1 (Cross-Origin P205 Level-2 Queue & `"Đã lưu DS"` Continuity — `SYNC-001`, D4):**
  - On `http://10.212.1.100:2320` (patient `604362` / `597314`), sign Level-1 Trích BBHC (**P205**) or click **Lưu DS chờ C2**.
  - Switch to `https://his.vduh.org` (same patient or non-patient HIS list page) and open the Popup Tab 2:
    - Confirm the item appears immediately in **DS chờ ký Chủ tọa (P205 C2)** (`#p205-l2-queue-panel`) and the consultation button/badge reflects **`"Đã lưu DS"`**.
    - Execute **Gán ký Chủ tọa tất cả (N)** from `https://his.vduh.org`, then switch back to `http://10.212.1.100:2320` and confirm the signed item is cleared from the shared queue on both origins.
- [ ] **Check 5.2 (Remembered L1/C2 Signed Status & Server Truth Override — `SYNC-002`, D4):**
  - After signing P205 L1 on `http://10.212.1.100:2320`, open the same patient on `https://his.vduh.org` (even before the server check finishes or while unauthenticated on the second origin): confirm remembered C1/C2 signed status displays cleanly from `hisP205SignedCache::vduh-his`.
  - Once authenticated on `https://his.vduh.org`, confirm authoritative Server Truth immediately overwrites remembered status—and if the record is now `level2Signed === true` on HIS, any stale queued item for that `consultationId` is automatically reconciled/removed from **DS chờ ký Chủ tọa**.
- [ ] **Check 5.3 (Cross-Origin Pre-Op Pipeline Sync & Strict Credential Isolation — `SYNC-003`, D4, D5):**
  - On `http://10.212.1.100:2320` (patient `597314`), run **Bước 1: CS cấp 2** (`CARE_CREATED`).
  - Open the same patient as the same clinician on `https://his.vduh.org`: confirm Tab 2 Pre-op immediately displays `CARE_CREATED` and allows advancing directly to **Bước 2: Thụt tháo** (`ENEMA_ORDERED`) -> **Bước 3: Thuốc** (`COMPLETED`).
  - Confirm `chrome.storage.session` keeps `hisBearerToken::http://10.212.1.100:2301`, `hisBearerToken::https://api-his.vduh.org`, and all origin-scoped catalog caches (`hisStaffCatalog::*`, `hisPermCatalog::*`, `hisReceptionCounter::*`) strictly isolated—network requests on `his.vduh.org` always hit `https://api-his.vduh.org` with the VDUH token only.

---

## Dual-Origin Sign-Off Matrix

| Check Group | `http://10.212.1.100:2320` (`dist/`) | `https://his.vduh.org` (`dist/`) | Reviewer | Date |
| --- | --- | --- | --- | --- |
| 1. `extension/dist/` Build, Load & Least-Privilege Manifest | [ ] | [ ] | | |
| 2. Wave 2A: Parallel Waterfalls, Mục A `201`-First, `403` vs `401` (DevTools CLOSED) | [ ] | [ ] | | |
| 3. Wave 2B: Idle Zero-Traffic Boot, Smooth Autofill & `bfcache` | [ ] | [ ] | | |
| 4. Wave 2C: Deferred Settings, Bounded Search, Mục A Dirty-Check & Parity | [ ] | [ ] | | |
| 5. Wave 2D: Cross-Origin P205 Queue, Remembered C1/C2 + Server Truth & Pre-op Sync | [ ] | [ ] | | |
