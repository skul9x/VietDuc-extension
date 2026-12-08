# Live Chrome DevTools & HIS Profiling Checklist — v5.10 Performance Hardening

**Origins under test:**
- LAN HIS Web + API: `http://10.212.1.100:2320` -> `http://10.212.1.100:2301`
- External HIS: `https://his.vduh.org`

> Build the production MV3 bundle first with `npm --prefix extension run build`, then load `extension/dist/` via `chrome://extensions` (**Developer mode** -> **Load unpacked**). Also verify `extension/` (unpacked pure-ESM dev mode) continues to work with zero build step.

---

## 1. Production `esbuild` Bundle & Service Worker Cold-Start Verification (`AUD-003`)
- [ ] **Check 1.1 (Build & CSP Validation):**
  - Run `npm --prefix extension run build`.
  - Verify `extension/dist/src/background/service-worker.js` is a single self-contained JS file (`~185 KB`, `>55%` smaller than raw source graph), `extension/dist/src/popup/popup.js` is `~79 KB`, `extension/dist/src/content/content.js` is classic IIFE, and `extension/dist/src/content/content-main.js` + `[name]-[hash].js` chunks reside flat in `dist/src/content/`.
- [ ] **Check 1.2 (Service Worker Single-File Cold Start):**
  - In `chrome://extensions`, click **Inspect views: service worker** on the loaded `extension/dist/` build.
  - Open **Sources** / **Network**: verify only **1** `service-worker.js` module is loaded (no multi-file ESM waterfall on 30-second idle wakeups) and **0** CSP or dynamic `import()` errors appear in the Console.

---

## 2. Popup Startup Waterfall & Lazy Hydration (`AUD-002` + `AUD-003`)
- [ ] **Check 2.1 (Consultation Route Startup — Tab 2 First, Zero Tab 1 Blocking):**
  - Navigate to `/bien-ban-hoi-chan/...` on `http://10.212.1.100:2320` or `https://his.vduh.org`.
  - Right-click the extension icon -> **Inspect Popup** -> **Performance** + **Network**.
  - Record Popup open: verify Tab 2 (`Làm Hội chẩn`) hydrates immediately, `GET_COVER_SHEET_STATUS` / `GET_REFERRAL_STATUS` do **not** block startup, and `GET_PATIENT_ADDRESS` populates `#patient-address-value` non-blockingly.
  - Click Tab 1 (`Ra viện + Chuyển tuyến`) -> verify Tab 1 hydrates lazily on first switch and does not fire duplicate `GET_COVER_SHEET_STATUS` calls on subsequent tab switches.
- [ ] **Check 2.2 (Discharge Route Startup & Lazy `Chuyển tuyến`):**
  - Navigate to `/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`.
  - Open Popup in `Ra viện` mode: verify **0** `/nb-chuyen-vien` requests fire on startup.
  - Click `Chuyển tuyến` once -> verify `/nb-chuyen-vien` loads lazily (`1` hydration pass) and populates `soPhieu` / `hospitalName` / `signerName`; toggle `Ra viện` <-> `Chuyển tuyến` again -> verify **0** additional RPCs.

---

## 3. Settings 2,000-Staff Interaction INP & DOM Recycling (`AUD-004`)
- [ ] **Check 3.1 (Capped Unfiltered `<select>` & Search Filtering):**
  - Open Popup -> **⚙️ Cài đặt**.
  - Inspect each staff `<select>` in Elements: verify unfiltered lists render at most **250** `<option>` items (+ 1 search-hint option = `251` nodes) instead of 2,000+ DOM nodes.
  - Type a staff name (e.g., `nguyen` or `cuong`) in the search box: verify the full catalog is searched and matching options appear after the 120 ms debounce.
- [ ] **Check 3.2 (O(1) Value Sync & Self-Echo Suppression):**
  - Record **Performance** while toggling `Lưng` / `Cổ` or changing a single staff dropdown: verify **0** full `<option>` list rebuilds occur on unchanged pickers and `chrome.storage.onChanged` self-echoes are suppressed via `areSettingsEqual()`.

---

## 4. Consultation Autofill DOM & Reflow Hardening (`AUD-005`)
- [ ] **Check 4.1 (Single-Pass Container & LabelIndex Reuse):**
  - On `/bien-ban-hoi-chan/...`, open **Performance** in page DevTools and click **Điền thông tin Hội chẩn** in the Popup.
  - Verify **0** forced-reflow warnings from `getComputedStyle` inside banner/demographics scans, `LabelIndex` skips wrapper text > 200 chars, and the entire 2-phase autofill completes in `<= 3` DOM scans without clicking Save/Escape.

---

## 5. WAN `his.vduh.org` `runPreopCement` RTT Waterfall & 2-Tier Cache (`AUD-001` + `AUD-006`)
- [ ] **Check 5.1 (Parallelized `runPreopCement` Waterfall):**
  - On `https://his.vduh.org`, open Popup -> Tab 2 -> **Chuẩn bị trước mổ (CBM)** -> click **CBM Bơm xi măng** on an `IDLE` patient.
  - Inspect Service Worker **Network** waterfall:
    - `tinh-tien` + `tuong-tac-thuoc` execute concurrently before `POST /nb-dv-thuoc`.
    - `PUT /nb-dich-vu/stt-hien-thi` + post-check `phieu-in` execute concurrently after `PATCH /nb-to-dieu-tri`.
    - Total sequential HTTP waves `<= 14`.
- [ ] **Check 5.2 (15-Min 2-Tier Catalog Cache & 401 Eviction):**
  - Repeat on a second patient within 15 minutes: verify `dm-nhan-vien/tong-hop`, `dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=3|2202`, and `dm-quay-tiep-don/theo-tai-khoan` are served from cache (`0` extra catalog RTTs).
  - Verify `401`/`403` token expiry immediately evicts origin-scoped catalog caches.

---

## 6. Sign-Off
| Check Group | `http://10.212.1.100:2320` (`dist/`) | `https://his.vduh.org` (`dist/`) | Reviewer | Date |
| --- | --- | --- | --- | --- |
| 1. `esbuild` Bundle & SW Single-File Cold Start | [ ] | [ ] | | |
| 2. Popup Lazy Hydration & Non-Blocking Address | [ ] | [ ] | | |
| 3. Settings 250-Cap, DOM Recycling & INP | [ ] | [ ] | | |
| 4. Consultation Autofill (`<= 3` Scans, `0` GCS) | [ ] | [ ] | | |
| 5. `runPreopCement` Waterfall (`<= 14` Waves) & Cache | [ ] | [ ] | | |
