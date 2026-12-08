# Manual Live-HIS Performance Profiling Checklist: v5.2 MV3 & DOM Hardening

**Target Environments (Chrome `Load unpacked` → `extension/`):**
- LAN HIS: `http://10.212.1.100:2320` (API `http://10.212.1.100:2301`)
- External HIS: `https://his.vduh.org` (same-origin API `https://his.vduh.org`)

---

## 1. Content Script Lazy Mount, Navigation API & Zero-Observer Idle Check
- [ ] Open DevTools → **Elements** on a non-patient HIS page (`/quan-ly-noi-tru/danh-sach` or `/login`) and search for `#his-surgery-helper-root` — confirm **0 Shadow DOM nodes** are mounted.
- [ ] Open DevTools → **Sources / Network** on `/danh-sach` — confirm autofill/locator/conflict modules (`discharge-autofill-engine.js`, `discharge-modal-locator.js`, `consultation-autofill-engine.js`, `consultation-modal-locator.js`, `discharge-conflict-modal.js`) are **not** downloaded/evaluated before clicking an autofill action.
- [ ] Navigate SPA-style from `/danh-sach` into a patient detail page (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`) — confirm `#his-surgery-helper-root` mounts lazily with **0** extension API calls while collapsed.
- [ ] Record 10 seconds in DevTools **Performance** while hovering, scrolling, and opening React/AntD menus on HIS (`window.navigation` present) — confirm **0** `MutationObserver` callbacks from `spa-router.js` and **0** Long Tasks (>50ms) attributable to the extension.

---

## 2. Single-Pass Autofill & Scoped Surgical Swap Profiling
- [ ] Open HIS `"Thông tin ra viện"` modal and record a DevTools **Performance** trace while clicking `"Điền thông tin ra viện"` — confirm the 14-field fill completes smoothly without layout-thrashing forced reflow spikes (`buildLabelIndex` single-pass traversal, O(1) `isModalStillOpen` and `findActiveDropdown`).
- [ ] On `/bien-ban-hoi-chan/them-moi?nbDotDieuTriId={id}`, record a **Performance** trace while clicking `"Điền thông tin Hội chẩn"` — confirm `waitForConsultationSurgicalSwap` observes only the form container (`childList` + `subtree`, no attribute churn) and completes cleanly without Long Tasks or clicking `Lưu [F4]`.

---

## 3. Service Worker IPC, `webRequest` Filter & 2-Tier Staff Cache
- [ ] Open `chrome://extensions` → click **Inspect views: service worker** (or check Network/Console instrumentation) and reload an inpatient detail page firing 60+ parallel HIS API requests plus static images/PDFs under `/api/his/v1/files/*`:
  - Confirm `webRequest.onSendHeaders` filter (`types: ["xmlhttprequest"]`) ignores static assets while capturing `fetch`/`XHR` Bearer tokens.
  - Confirm `chrome.storage.session.get` / `set` runs **`<= 1`** time for the burst (unchanged JWTs short-circuit via `tokenCacheByStorage` `WeakMap`).
- [ ] Open the Toolbar Popup → confirm `GET_AUTH_STATUS` reads both origin pairs in **1** batched `chrome.storage.session.get` call.
- [ ] Open Popup `⚙️ Cài đặt` once to load the Staff Directory (`GET /dm-nhan-vien/tong-hop?active=true`), close and reopen Popup (and even wait >30s for the Service Worker to go idle and wake back up):
  - Confirm reopening `⚙️ Cài đặt` within 15 minutes serves staff from `chrome.storage.session` cache with **0** duplicate `/dm-nhan-vien/tong-hop` network requests.
  - Click **`"↻ Tải lại"`** (`#reload-staff-btn`) — confirm it sends `forceRefresh: true`, fetches fresh staff from HIS, and refreshes the 15m cache.
- [ ] Switch to Tab 2 (`Làm Hội chẩn`) on a patient with multiple consultations (`P205`) — confirm hybrid 1-first + parallel tail scan completes in at most **2 RTT** (or **1 RTT** when the newest consultation is unsigned), and signing the sole consultation updates UI without a redundant rescan request.

---

## 4. Popup Startup, Lazy Tab 2, Staff Picker Smoothness & Memory Leak Check
- [ ] Open Popup DevTools (**Inspect popup** → **Network** & **Sources**) on a normal patient detail page (Tab 1 active):
  - Confirm `popup.js` loads lightweight `src/shared/ui-helpers.js` (and **does not** load `floating-widget.js`).
  - Confirm `GET_COVER_SHEET_STATUS` and `GET_REFERRAL_STATUS` start concurrently (`Promise.allSettled`) and **0** `GET_CONSULTATION_STATUS` requests fire while staying on Tab 1.
  - Click Tab 2 (`Làm Hội chẩn`) — confirm `GET_CONSULTATION_STATUS` lazy-loads once on first activation (and does not re-fetch on subsequent tab switches).
- [ ] In Popup `⚙️ Cài đặt`, rapidly type Vietnamese queries (both accented and unaccented, e.g. `"vu van cuong"`) into any staff search box across ~2,000 staff rows — confirm `120ms` debounced filtering + `DocumentFragment` rendering stays responsive with zero typing stutter.
- [ ] **DevTools Memory > Heap Snapshot (0 Detached Nodes):**
  1. On a patient page, open DevTools → **Memory** → take **Snapshot 1 (Baseline)**.
  2. Perform **5×** Popup open/close cycles (`pagehide` cleanup, zero `unload` listeners) and **5×** Conflict Modal open/escape/re-entrant cycles.
  3. Click **Collect garbage** (trash icon) and take **Snapshot 2**.
  4. Switch Snapshot 2 to **Comparison** or filter by **`detached`** — confirm **0** Detached DOM trees or leaked `keydown` listeners from `#his-discharge-conflict-root` or Popup controls.
