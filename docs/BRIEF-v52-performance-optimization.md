# 💡 BRIEF: v5.2 Extension Performance Optimization (MV3 & DOM Hardening)

**Ngày tạo:** 2026-12-03  
**Dự án:** HIS Surgery & Diagnosis Quick-View (Chrome Extension Manifest V3 — `v5.1` → `v5.2`)  
**Nguồn đầu vào:** [audit_2026-12-03.md](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/docs/reports/audit_2026-12-03.md) + nghiên cứu Chrome MV3 / DOM / Caching Best Practices  
**Phạm vi:** Xử lý toàn bộ **3 Critical Issues** + **5 Warnings** (giữ nguyên 100% nghiệp vụ v5.1, zero external runtime dependencies, least-privilege `manifest.json`).

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

Sau khi hoàn thành v5.1 (28 features, ~570 KB ES modules), kiểm toán hiệu năng phát hiện 8 điểm nghẽn chính ảnh hưởng đến độ mượt của trang HIS, tốc độ mở Popup và tài nguyên trình duyệt:
1. **Main-thread CPU trên HIS bị tiêu hao liên tục:** `spa-router.js` gắn `MutationObserver(document.body)` không điều kiện song song với Navigation API và chạy `new URL()` + regex ở mọi DOM mutation của React/AntD.
2. **Nghẽn IPC Service Worker khi mở bệnh nhân:** `webRequest.onSendHeaders` bắt cả file tĩnh dưới `/api/*` và xếp hàng `storage.get()` qua async mutex cho cả 60–88 requests song song dù JWT không đổi.
3. **Layout Thrashing & Long Task khi điền form (đặc biệt Hội chẩn):** Quét DOM `querySelectorAll("*")` + `getComputedStyle()` lặp lại $O(F \times N)$ và `waitForConsultationSurgicalSwap` observe `document.body` (`attributes: true`) + polling `25ms`.
4. **Popup mở chậm (1.5–4s):** Chuỗi `await` tuần tự 5–6 bước, tự gọi API Tab 2 ngay khi bác sĩ đang đứng ở Tab 1, và import nhầm 82 KB `floating-widget.js` chỉ để dùng 5 hàm thuần.
5. **Tải nặng trên mọi tab HIS & Settings lag:** Content script tải eager toàn bộ 16 modules (~270 KB) + dựng Shadow DOM trên mọi URL HIS; 5 dropdown nhân viên render hàng nghìn `<option>` không dùng `DocumentFragment`, không debounce và không cache danh mục nhân viên.
6. **Gọi API/Storage dư thừa & rò rỉ listener tiềm ẩn:** Quét tuần tự 5 biên bản hội chẩn (5 RTT), gọi lại kiểm tra trạng thái ngay sau khi ký đã post-check, đọc `storage.get()` nhiều lần trong `resolveAuthStatus`, lặp lại DOM walk tìm địa chỉ và rò rỉ `keydown` listener nếu Conflict Modal bị mở đè.

---

## 2. GIẢI PHÁP & CHUẨN KỸ THUẬT ĐÃ CHỐT (BEST PRACTICES)

### Nhóm A — Runtime & Service Worker Hot Path (Critical #1, #2 + Warning #6a, #7)

1. **SPA Route Detection (`extension/src/content/spa-router.js`) — Đã chốt Option 1:**
   - **Fast-path O(1):** Kiểm tra `if (currentUrl === lastUrl) return;` ngay đầu `evaluateRoute()` trước khi gọi `parseHisRoute()`.
   - **Navigation API ưu tiên:** Lắng nghe cả `currententrychange` (bắt trọn `pushState`/`replaceState`/traversal) lẫn `navigatesuccess`, kèm `popstate`.
   - **Conditional Fallback:** Chỉ gắn `MutationObserver(targetNode, { childList: true, subtree: true })` khi `window.navigation` **không tồn tại** (`else if`). Khi fallback chạy, vẫn giữ O(1) URL check để tránh allocation rác.
   - Đảm bảo tương thích ngược với test stub (nơi `win.navigation` không được mock → fallback `MutationObserver` tự kích hoạt).

2. **`webRequest` Filtering & Token Fast-Path (`extension/src/background/service-worker.js`, `his-api-service.js`):**
   - Thu hẹp filter `chrome.webRequest.onSendHeaders` thêm `types: ["xmlhttprequest"]` (trong Chrome MV3 bao phủ cả `fetch` và `XHR`, bỏ qua ảnh/PDF/font tĩnh dưới `/api/his/v1/files/*`).
   - Thêm **per-storage in-memory fast-path cache** `WeakMap<StorageArea, Map<apiOrigin, string>>`:
     - Trong `captureBearerFromHeaders` / `writeBearerToken`: nếu `cleanToken === cachedToken`, trả `false` ngay ở O(1) (**0 `storage.get()` IPC, 0 mutex queueing**).
     - Cập nhật cache khi ghi mới và xóa cache đúng `apiOrigin` trong `clearBearerToken()`.
     - Dùng `WeakMap` theo `storage` instance để cô lập hoàn toàn giữa các unit test và tránh rò rỉ bộ nhớ.

3. **2-Tier Staff Directory Cache (`his-api-service.js`, `consultation-service.js`) — Đã chốt Option 1:**
   - **Tier 1 (RAM):** `WeakMap<StorageArea, Map<cacheKey, { data, expiresAt }>>` (phản hồi tức thì trong vòng đời SW active).
   - **Tier 2 (`chrome.storage.session`):** Key `hisStaffCatalog::${apiOrigin}` (sống sót qua chu kỳ ngủ 30s của MV3 SW, TTL **15 phút**).
   - **Không thêm quyền `alarms`:** Dọn key hết hạn lười (lazy eviction) khi đọc thấy `expiresAt <= now` và xóa cache khi `clearBearerToken()` chạy (401/403).
   - Hỗ trợ cờ `forceRefresh: true` khi bác sĩ bấm nút "Tải lại danh sách nhân viên" trong Popup Settings.

4. **Tối ưu API & Storage Batching (`consultation-service.js`, `content-main.js`, `his-api-service.js`):**
   - **Hybrid Consultation Scan:** Trong `getConsultationExtractStatus`, kiểm tra bản ghi mới nhất (`toScan[0]`) trước (giữ **1 RTT** cho >80% trường hợp bản ghi mới nhất chưa ký); nếu đã ký và còn bản ghi khác, gọi song song `Promise.all(toScan.slice(1))` (giảm worst-case từ **5 RTT → 2 RTT**).
   - **Bỏ rescan thừa sau ký P205:** Trong `content-main.js`, tận dụng trạng thái trả về từ `SIGN_CONSULTATION_EXTRACT` (đã có post-check) khi chỉ có 1 biên bản hội chẩn hoặc cập nhật trực tiếp state thay vì luôn bắn thêm 1–6 request mới.
   - **Batch `storage.get()`:** Trong `resolveAuthStatus()`, gộp toàn bộ keys của mọi `HIS_ORIGIN_PAIRS` vào **1 lần `storage.get(allKeys)`** duy nhất thay vì gọi song song nhiều IPC.

---

### Nhóm B — DOM Traversal & Autofill Engine Performance (Critical #3 + Warning #8)

5. **Single-Pass Pruned DOM Indexing (`discharge-modal-locator.js`, `consultation-modal-locator.js`, `antd-dom-helpers.js`):**
   - Thay thế mẫu `querySelectorAll("*")` lặp lại 14–16 lần bằng **1 lần duyệt top-down có cắt tỉa** (bỏ qua ngay cả nhánh con nếu gặp node ẩn, `#his-surgery-helper-root`, `#his-discharge-conflict-root`, hoặc bên trong control `TEXTAREA`/`INPUT`/`SVG`/`.ant-select`/`.ant-picker`).
   - Xây dựng `LabelIndex` (`Map<normalizedLabel, Element>`) 1 lần trong `inspectDischargeModalOccupancy()` và `inspectConsultationFormOccupancy()` → giảm độ phức tạp từ $O(F \times N)$ xuống $O(N)$.
   - Tránh gọi `getComputedStyle(el)` trên hàng nghìn phần tử con (chỉ kiểm tra nhanh `hidden`, `aria-hidden`, inline `style.display`, AntD hidden classes trong vòng duyệt; chỉ dùng `getComputedStyle` trên các container cấp cao như modal/wrapper).
   - Trong `findConsultationContainer()`: dừng sớm khi `.ant-form` / `form` đạt ngưỡng thay vì luôn quét tiếp cả `main` và `doc.body`.

6. **Tối ưu `waitForConsultationSurgicalSwap` (`consultation-autofill-engine.js`):**
   - Quan sát đúng `initialContainer` (hoặc container cha gần nhất của form thay vì `document.body`).
   - **Bỏ `attributes: true`**, chỉ giữ `{ childList: true, subtree: true }` (swap form là mount/unmount DOM nodes).
   - Gom nhịp callback mutation qua `requestAnimationFrame` (hoặc debounce `50ms`), nâng polling fallback mặc định lên `150ms` (vẫn cho phép test override `pollIntervalMs`).
   - Dùng kiểm tra nhẹ cho 5 marker keys trên container thay vì gọi lại `findConsultationContainer()` toàn trang mỗi tick.

7. **Address Scan Guard & Listener Cleanup (`floating-widget.js`, `content-main.js`, `discharge-conflict-modal.js`, `popup.js`):**
   - `hydrateDomPatientAddress()`: lưu `domAddressAttemptedRouteKey` để không lặp lại full-DOM walk khi trang đã quét mà không có dòng địa chỉ; ưu tiên quét vùng thông tin bệnh nhân (header/banner) trước khi fallback `doc.body`.
   - `showDischargeConflictModal()`: lưu tham chiếu `activeCloseHandler` theo `doc` (`WeakMap`) để tự động gọi `close(CANCEL)` (gỡ sạch `doc`/`win` `keydown` listener cũ) nếu modal bị gọi mở đè.
   - `popup.js`: gỡ listener `unload` đã deprecated, chỉ giữ `pagehide`.

---

### Nhóm C — Startup Footprint, Popup Parallelization & Settings UX (Warning #4, #5, #6b)

8. **Tách Shared Pure UI Helpers & Lazy-Loading (`src/shared/ui-helpers.js`, `floating-widget.js`, `content-main.js`, `popup.js`):**
   - Tách 5 hàm thuần (`setupAriaTabs`, `computeCoverSheetDisplay`, `computeConsultationExtractDisplay`, `formatOriginHostLabel`, `normalizeWidgetTab`) từ `floating-widget.js` sang `extension/src/shared/ui-helpers.js` (~5 KB).
   - `floating-widget.js` re-export 5 hàm này để giữ 100% tương thích ngược với mọi test hiện có; `popup.js` import trực tiếp từ `../shared/ui-helpers.js` → **giảm >50% lượng JS phải parse mỗi lần mở Popup**.
   - Trong `content-main.js`:
     - Lazy-mount `createFloatingWidget()` chỉ khi route khớp `patient_detail`, `consultation_create`, hoặc `consultation_detail` (trang danh sách bệnh nhân / đăng nhập có **0 Shadow DOM nodes** được chèn!).
     - Dynamic `import()` cho `discharge-autofill-engine.js`, `discharge-modal-locator.js`, `consultation-autofill-engine.js`, `consultation-modal-locator.js`, và `discharge-conflict-modal.js` chỉ khi bác sĩ thực sự kích hoạt thao tác Điền (hỗ trợ DI overrides cho test không cần thay đổi contract).

9. **Popup Parallel Hydration & Lazy Tab 2 (`popup.js`) — Đã chốt Option 1:**
   - Gộp `Promise.all([loadDischargeSettings(...), tabs.query(...)])` ngay đầu `initPopupApp()`.
   - Với Tab 1: chạy song song `Promise.allSettled([hydrateCoverSheet(), hydrateReferral()])` thay vì nối tiếp.
   - Với Tab 2 (Hội chẩn): **Lazy-load** `checkConsultationStatus()` chỉ khi active tab ban đầu là `"consultation"` (đang mở route Hội chẩn) hoặc lần đầu bác sĩ bấm chuyển sang Tab 2 (có cờ chống gọi lặp).

10. **Popup Settings Staff Picker Performance (`popup.js`):**
    - Pre-compute trường `_searchText` (đã qua `normalizeVietnameseSearch`) **1 lần duy nhất** khi nhận `staffCatalog` (giữ `filterStaffOptions` tương thích ngược nếu nhận item chưa pre-compute).
    - Dùng `DocumentFragment` để batch-append `<option>` vào `<select>` trong 1 reflow duy nhất.
    - Debounce `input` của ô tìm kiếm (`120ms`, cho phép cấu hình `searchDebounceMs = 0` trong unit tests để không làm gãy test đồng bộ).

---

## 3. ĐỐI TƯỢNG & PHẠM VI BẢO TOÀN (NON-NEGOTIABLE INVARIANTS)

- **Zero regression trên nghiệp vụ v5.1:** Điền 14 trường Ra viện/Chuyển tuyến, ký P478 + P116, ký 4 tờ chuyển tuyến (`P036 → P060 → P1324 → P054`), điền Hội chẩn 2-phase (không auto `Lưu [F4]`), ký Trích BBHC `P205`.
- **Zero external runtime dependencies** và giữ nguyên `manifest.json` least-privilege permissions (`activeTab`, `storage`, `webRequest`, `clipboardWrite` — không thêm `alarms`, không thêm `<all_urls>`).
- **Zero-mount-traffic invariant** được bảo toàn tuyệt đối (và còn sạch hơn: zero-DOM-mount trên các trang HIS không phải trang bệnh nhân/hội chẩn).
- **Test Compatibility:** Toàn bộ 28 file test hiện có trong `extension/test/` tiếp tục pass + bổ sung test benchmark/regression riêng cho từng phase tối ưu.

---

## 4. PHÂN CHIA PHASE ĐỀ XUẤT (Đầu vào cho `/plan`)

- **Phase 01 — Service Worker & Network Fast-Path:** `webRequest` `types: ["xmlhttprequest"]`, per-storage in-memory token fast-path cache, 2-tier TTL Staff Directory cache (15 phút), batch `storage.get` trong `resolveAuthStatus`, và hybrid parallel Consultation scan.
- **Phase 02 — SPA Router & Single-Pass DOM Engine Hardening:** `spa-router.js` (`currententrychange` + `navigatesuccess` + O(1) guard + conditional `MutationObserver`), Single-Pass Pruned `LabelIndex` cho Discharge & Consultation locators, scoped/coalesced `waitForConsultationSurgicalSwap`, address scan guard, và re-entrant Conflict Modal listener cleanup.
- **Phase 03 — Code Splitting, Lazy Content Mount & Popup Parallel UX:** Tách `src/shared/ui-helpers.js`, lazy widget mount + dynamic `import()` autofill modules trong `content-main.js`, Popup `Promise.all`/`Promise.allSettled` + lazy Tab 2, pre-computed search index + `DocumentFragment` + debounced staff picker, bỏ `unload`.
- **Phase 04 — Performance Regression Suite, Full Test Alignment & Profiling Checklist:** Kiểm chứng toàn bộ test suite (28+ files), đo đếm số lượng IPC/DOM calls bằng mock counters trong E2E test, static audit, và cập nhật checklist Chrome DevTools profiling.

---

## 5. RỦI RO & CÁCH PHÒNG NGỪA

| Rủi ro | Biện pháp kiểm soát |
|--------|---------------------|
| Một số test cũ của Popup kỳ vọng `GET_CONSULTATION_STATUS` gọi ngay khi mở Popup ở trang bệnh nhân | Kiểm tra kỹ `v5-phase-05-two-tab-ui-and-popup.test.mjs` và cập nhật test kiểm chứng lazy Tab 2 theo hành vi mới đã chốt |
| `WeakMap` cache trong Service Worker hoặc Staff Cache giữ stale data khi test đổi mock token/catalog | Khóa cache theo `storage` instance (`WeakMap`) + xóa cache khi `clearBearerToken()` + hỗ trợ `forceRefresh` |
| Debounce ô tìm kiếm staff làm fail test đồng bộ dispatch `input` | Cho phép truyền `searchDebounceMs` (mặc định `120ms` trên browser, `0` khi test stub hoặc chờ timer rõ ràng) |
| Dynamic `import()` trong `content-main.js` cần nằm trong `web_accessible_resources` | Đã có sẵn `"src/content/*.js"` và `"src/shared/*.js"` trong `manifest.json` — kiểm tra kỹ đường dẫn tương đối ESM |

---

## 6. BƯỚC TIẾP THEO
→ Chạy `/plan` để lập kế hoạch triển khai chi tiết từng phase từ Brief này.
