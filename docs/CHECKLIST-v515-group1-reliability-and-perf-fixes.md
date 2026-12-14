# Live Chrome QA Checklist — v5.15 Group 1 Reliability & Performance Hardening

**Origins under test:**
- LAN HIS Web + API: `http://10.212.1.100:2320` -> `http://10.212.1.100:2301`
- External HIS Web + API: `https://his.vduh.org` -> `https://api-his.vduh.org`

> Build the production MV3 bundle first with `npm --prefix extension run build` and confirm `validateDistBundle()` passes, then load or reload `extension/dist/` in `chrome://extensions` (**Developer mode** -> **Load unpacked** or **Reload**).

---

## 1. Production `extension/dist/` Build, Load & Least-Privilege Manifest Audit
- [ ] **Check 1.1 (Build & `validateDistBundle()`):**
  - Run `npm --prefix extension run build` and confirm `validateDistBundle()` succeeds with zero CSP violations (`eval`, `new Function`, inline scripts), zero dynamic `import()` inside `dist/src/background/service-worker.js`, and valid `web_accessible_resources`.
- [ ] **Check 1.2 (`extension/dist/` Load & Least-Privilege Permissions):**
  - Open `chrome://extensions`, enable **Developer mode**, and load or reload `extension/dist/`.
  - Confirm `manifest.json` retains exact 4 permissions: `["activeTab", "storage", "webRequest", "clipboardWrite"]` (no `alarms`, no `tabs`).
  - Open **Details** -> **Site access** and confirm only `http://10.212.1.100:2320/*`, `http://10.212.1.100:2301/*`, `https://his.vduh.org/*`, and `https://api-his.vduh.org/*` are listed.
- [ ] **Check 1.3 (Auth Token Capture on Both Origins):**
  - Press `F5` on a HIS page on both `http://10.212.1.100:2320` and `https://his.vduh.org`, open the Toolbar Popup, and verify `#auth-error-banner` is hidden.

---

## 2. Popup Lazy Hydration, Early Switch & Parallel Patient Address (`PERF-005`, `PERF-009`)
- [ ] **Check 2.1 (Strictly Lazy Tab 2 on Tab 1 Startup):**
  - Open an inpatient detail page (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`) or non-patient list page (`/quan-ly-noi-tru/danh-sach-nguoi-benh`) where Tab 1 (**Ra viện / Chuyển tuyến**) opens by default.
  - Inspect Popup DevTools / Service Worker logs and confirm **0** `GET_P205_L2_QUEUE_STATE` RPCs and **0** `MUC_A_DRAFTS` `chrome.storage.local.get` reads occur while Tab 1 is active.
  - Switch to Tab 2 (**Làm Hội chẩn**) and verify P205 Level-2 queue, Mục A draft, Consultation status, and Pre-op state hydrate once cleanly (and subsequent Tab 1 <-> Tab 2 switches do not duplicate those calls).
- [ ] **Check 2.2 (Rapid Tab 1 -> Tab 2 Switch While Tab 1 Is In Flight):**
  - On an inpatient detail page (throttle network briefly in DevTools if needed so Tab 1 RPCs stay pending), open the Popup and immediately click Tab 2 (**Làm Hội chẩn**) before Tab 1 finishes loading.
  - Confirm Tab 2 hydration is **not** dropped and P205 queue, Mục A, Pre-op, and Consultation sections populate cleanly.
- [ ] **Check 2.3 (Parallel Non-Blocking Patient Address on Tab 2):**
  - Navigate to `/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi/{id}` so Tab 2 auto-activates.
  - Confirm `GET_PATIENT_ADDRESS` is dispatched concurrently in the initial Tab 2 wave (without waiting for slower Tab 2 RPCs to settle) and populates `#patient-address-value` + enables `#copy-address-btn` without delaying Popup responsiveness.
  - Confirm outpatient `/kham-benh/...` routes still skip `GET_PATIENT_ADDRESS` and inpatient-only RPCs.

---

## 3. Mục A Synchronous Teardown Persistence & P205 Queue Stability (`PERF-028`, `PERF-006`)
- [ ] **Check 3.1 (Immediate Close Draft Preservation):**
  - Open Tab 2 on an unsigned inpatient `Mục A [HC]`, type text into **`2. Bệnh ngoại khoa`** (`#muc-a-ngoai-khoa-input`), and immediately close the Popup (well within the 400 ms debounce window) by clicking outside or pressing `Esc`.
  - Reopen the Popup on the same patient and confirm the typed draft was preserved via synchronous `visibilitychange`/`pagehide` teardown persistence.
- [ ] **Check 3.2 (P205 Queue Scroll/Focus Preservation & Delegated Row Delete):**
  - With multiple items in `#p205-l2-queue-panel`, scroll `#p205-l2-queue-list`, focus a row control, and start **`Gán ký Chủ tọa tất cả (N)`** (`#p205-l2-batch-btn`).
  - Confirm progress ticks update `#p205-l2-batch-status` and button states without resetting list scroll position or tearing down existing row DOM nodes unnecessarily.
  - When idle, click a row remove button (`×`) and confirm delegated click handling removes only that item cleanly.

---

## 4. Service Worker Termination, Cross-Restart 401 Eviction, Pre-Op Concurrency & Timeouts (`PERF-007`, `PERF-008`, `PERF-025`)
- [ ] **Check 4.1 (Cross-Restart 401 Cache Eviction — CRITICAL):**
  > **MV3 DevTools Keep-Alive Trap:** Always test Service Worker termination with ALL Service Worker DevTools windows **CLOSED**. Leaving DevTools open inspecting the Service Worker keeps it alive indefinitely and masks cold-restart state bugs!
  - Warm up catalogs (staff directory, `dsQuyenKyId=3`, `dsQuyenKyId=2202`, reception counters) on both `http://10.212.1.100:2320` and `https://his.vduh.org`.
  - **Close** all Service Worker DevTools windows, open `chrome://serviceworker-internals`, locate this extension's Service Worker, and click **Stop** / **Terminate**.
  - Trigger a `401 Unauthorized` on one origin (e.g. expired session) and confirm cached catalogs for that origin are completely evicted from `chrome.storage.session` while the sibling origin's caches and tokens remain intact.
- [ ] **Check 4.2 (Multi-Patient Pre-Op Concurrency & Bounded Session Storage):**
  - Trigger Pre-op actions across 2+ distinct patients concurrently and verify they proceed without cross-patient stalls (`runWithPreopStorageLock` per-key locking) and keep `hisPreopPipeline::*` keys bounded.
- [ ] **Check 4.3 (Response-Body Stream Timeout & Non-Blocking Broadcasts):**
  - Under simulated/throttled stalled response body streaming, confirm requests abort cleanly within timeout (`fetchWithTimeout`) and runtime progress broadcasts (`PREOP_PIPELINE_UPDATED`, `MUC_A_PROGRESS_UPDATED`) never block workflows even when no Popup is open.

---

## 5. Content Dropdown Polling, Closed Modal Abort & `bfcache` (`PERF-003`, `PERF-020`, `PERF-021`)
- [ ] **Check 5.1 (Fast Read-Only Dropdown Short-Circuit & Zero Reflow Polling):**
  - Run Consultation autofill on a screen containing read-only/disabled AntD select controls or missing option entries.
  - Confirm misses complete quickly without multi-query stalls or sluggish UI (`getVisibleVirtualOptions` avoids `getComputedStyle()` per option).
- [ ] **Check 5.2 (Closed Consultation Modal Abort During Conflict Prompt):**
  - Open an existing Consultation that has occupied fields so **`Điền thông tin Hội chẩn`** shows the overwrite conflict modal.
  - Close or hide the HIS Consultation modal/workspace before confirming overwrite, then click overwrite -> confirm Phase B aborts immediately (`CONSULTATION_CLOSED`) instead of stalling for 10+ seconds.
- [ ] **Check 5.3 (`bfcache` Eligibility & Post-Restore Autofill):**
  - On an active HIS tab, open Chrome DevTools -> **Application** -> **Back/forward cache** and click **Test back/forward cache**.
  - Confirm the page passes bfcache checks (zero `unload` / `beforeunload` blockers from content scripts).
  - Navigate away and click Browser **Back** / **Forward** to return to the HIS page, then open the Popup and click **`Điền thông tin Ra viện`** or **`Điền thông tin Hội chẩn`** -> confirm the content script bridge still responds cleanly and refreshes updated Extension Settings.

---

## Dual-Origin Sign-Off Matrix

| Check Group | `http://10.212.1.100:2320` (`dist/`) | `https://his.vduh.org` (`dist/`) | Reviewer | Date |
| --- | --- | --- | --- | --- |
| 1. `extension/dist/` Build, Load & Permissions | [ ] | [ ] | | |
| 2. Popup Lazy Tab 2, Rapid Switch & Parallel Address | [ ] | [ ] | | |
| 3. Mục A Teardown Flush & P205 List Scroll/Focus Stability | [ ] | [ ] | | |
| 4. SW Termination 401 Eviction (DevTools CLOSED), Pre-Op & Timeouts | [ ] | [ ] | | |
| 5. Content Fast Polling, Closed-Modal Abort & `bfcache` Restore | [ ] | [ ] | | |
