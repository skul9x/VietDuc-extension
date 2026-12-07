# 💡 BRIEF: Tối Ưu Hiệu Năng Toàn Diện v5.10 — Giảm RTT Mạng, Popup Instant-Load, MV3 Code Splitting & DOM Hardening

**Ngày tạo:** 2026-12-07  
**Trạng thái:** Confirmed — Ready for `/plan`  
**Dự án:** HIS Surgery & Diagnosis Quick-View (Chrome Extension Manifest V3 — `v5.9` → `v5.10`)  
**Nguồn đầu vào:** [audit_20261207_1917.md](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/docs/reports/audit_20261207_1917.md) + nghiên cứu trực tuyến Chrome MV3, V8 Code Caching, `esbuild` Chrome Extension MV3 Bundling Best Practices, MDN `Promise.all`/`Promise.allSettled`, và web.dev DOM/Reflow Best Practices.  
**Phạm vi:** Xử lý trọn bộ **3 High (`AUD-001`, `AUD-002`, `AUD-003`)** + **3 Medium (`AUD-004`, `AUD-005`, `AUD-006`)** findings.

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

Kết quả kiểm toán hiệu năng (`v5.9`) tại [audit_20261207_1917.md](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/docs/reports/audit_20261207_1917.md) ghi nhận 6 điểm nghẽn chính cần xử lý:

1. **[AUD-001] (High) Chuỗi gọi API tuần tự kéo dài tới 18 RTTs trong Pre-Op Pipeline (`preop-service.js`):**
   - `runPreopCement` từ `IDLE` tốn tới **18 RTTs nối tiếp** (~2.7–7.2s+ trên mạng WAN `https://his.vdug.org` ở mức 150–400ms/RTT).
   - `approveDeptHeadAndSignP088` gọi tuần tự `GET sheetDetail` + `GET phieu-in`, rồi `signTreatmentSheetP088` lại gọi trùng `GET phieu-in` lần 2.
   - `prescribeMedicineBatch` `await` tuần tự `POST tinh-tien` và `POST tuong-tac-thuoc` dù cả hai độc lập nhau và `buildMedicineCreatePayload` không dùng response của chúng.
   - `signTreatmentSheetP088` `await` tuần tự `PUT stt-hien-thi` trước post-check `GET phieu-in`.
   - `runPreopEnema` `await` tuần tự `existingRes` → `noiTruRes` → `Promise.all([catalogRes, quayRes])`.
   - `runPreopMeal` gọi 4-request `loadPatientClinicalContext` ngay cả khi retry với `pendingMealsByDate[dateKey]?.toDieuTriId` đã tồn tại.

2. **[AUD-002] (High) Popup Waterfall & Request Thừa (`popup.js`, `referral-service.js`, `cover-sheet-service.js`):**
   - Khi mở Popup ở trang Hội chẩn (`consultation_create` / `consultation_detail`), Tab 2 được kích hoạt nhưng Popup vẫn `await Promise.allSettled([hydrateCoverSheetStatus(), hydrateReferralStatus()])` (4–5 API của Tab 1 đang ẩn) **trước khi** khởi chạy Tab 2 → tạo waterfall 4 tầng.
   - `getReferralStatus()` hardcode `includeChuyenVien: true` ngay cả ở chế độ mặc định `Ra viện` (`mode === "ra_vien"`), bắn thừa `GET /nb-chuyen-vien`.
   - `loadFormLegendOpen()` tách riêng 1 IPC `chrome.storage.local.get` thay vì gộp chung với `loadDischargeSettings()`.
   - `fetchPhieuInWithMucBFallback()` fallback tuần tự `chiDinhTuLoaiDichVu=200 → 201`.

3. **[AUD-003] (High) Phình to Static Import Graph khi Cold-Start (`popup.js`, `service-worker.js`, `his-api-service.js`):**
   - `popup.js` parse **335.9 KB (11 modules, 10,795 dòng)** mỗi lần bấm icon, trong đó ~155 KB (~46%) là backend payload/domain dead code kéo từ `preop-domain.js` (93.5 KB), `cover-sheet-domain.js` (31.5 KB), `referral-domain.js` (40.8 KB).
   - `service-worker.js` nạp tĩnh toàn bộ **470.8 KB (16 modules, 16,023 dòng)** mỗi lần Service Worker thức dậy sau 30s idle (kể cả wake-up chỉ để bắt token trong `webRequest.onSendHeaders`).

4. **[AUD-004] (Medium) Rebuild 10,000–20,000 DOM `<option>` Nodes Thừa trong Settings (`popup.js`):**
   - `setValues()` luôn gọi `renderOptions()` phá/tạo lại toàn bộ `<option>` dù danh sách catalog & query không đổi (kể cả khi user vừa chọn option trên `<select>`).
   - Đổi bất kỳ toggle nào trong Settings gọi `syncSettingsUI()` rebuild 5 dropdowns (`5 × N` nodes), rồi `storage.local.set()` dội ngược sự kiện `storage.onChanged` kích hoạt `syncSettingsUI()` lần 2 (**20,000 DOM nodes** cho 1 cú click khi danh mục có 2,000 nhân viên).

5. **[AUD-005] (Medium) Khuếch đại chuỗi $O(\text{Text} \times D)$ trong `buildLabelIndex`, quét lặp 10 lần khi điền Hội chẩn & `getComputedStyle` toàn `document.body`:**
   - `buildLabelIndex()` và `hasAnyConsultationMarker()` chạy `normalize("NFD")` + regex trên `el.textContent` của mọi wrapper `div` bọc ngoài (chứa hàng chục KB text con cháu) qua 12–18 tầng sâu.
   - 1 lần điền Hội chẩn gọi `findConsultationContainer()` 6 lần + 3 lần `locateConsultationFieldControl()` + 1 lần `inspectConsultationFormOccupancy()` = **10 lượt quét DOM**.
   - Fallback `collectVisibleBannerSegments()` gọi `isElementVisible()` (`getComputedStyle`) trên **từng element trong toàn bộ `document.body`**.

6. **[AUD-006] (Medium) Danh mục Quyền ký & Quầy tiếp đón không được Cache (`referral-service.js`, `preop-service.js`):**
   - `dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=3`, `dsQuyenKyId=2202`, và `dm-quay-tiep-don/theo-tai-khoan` bị tải lại toàn bộ từ HIS ở mỗi bệnh nhân thay vì dùng chung 2-tier TTL cache 15 phút như `dm-nhan-vien/tong-hop`.

---

## 2. KẾT QUẢ NGHIÊN CỨU BEST PRACTICES TRỰC TUYẾN (ONLINE RESEARCH)

Qua đối chiếu tài liệu chính thức của Chrome Developers (`developer.chrome.com`), V8 Blog (`v8.dev`), `esbuild`, MDN Web Docs và `web.dev`, các nguyên tắc kỹ thuật then chốt được xác nhận như sau:

1. **Chrome MV3 Service Worker & `ServiceWorkerGlobalScope` (Ràng buộc sống còn):**
   - Theo đặc tả Web Service Worker và Chrome MV3, **dynamic `import()` bị CẤM hoàn toàn trong Service Worker** (`TypeError: import() is disallowed on ServiceWorkerGlobalScope`).
   - *Điều chỉnh quan trọng so với đề xuất ban đầu trong báo cáo audit:* **Tuyệt đối không dùng `await import(...)` trong `service-worker.js` hay `his-api-service.js`**, vì code sẽ chạy qua trên Node test nhưng crash ngay khi nạp vào Chrome thật.
   - **Chuẩn V8 Code Caching & MV3 Startup:** Khi dùng `"type": "module"` thuần nhiều file (16 modules), V8 tạo 16 bytecode cache entry rời và nhiều lượt đọc file lúc cold-start. Đóng gói **single-file bundle** (`splitting: false`) giúp gộp 16 V8 code cache entry thành **1 bytecode cache duy nhất** + tree-shaking dead code, đồng thời vẫn giữ top-level init tối giản (chỉ đăng ký listener đồng bộ).

2. **Chrome MV3 Popup Startup & Code Splitting:**
   - Popup chạy trong renderer `Window` context bình thường nên **hỗ trợ đầy đủ** tách module nhẹ và dynamic `import()` (với đường dẫn tương đối `./`, tuân thủ CSP cục bộ MV3).
   - Áp dụng nguyên tắc **"Render First, Fetch Active-Tab Only"**: không chặn hiển thị bằng API của tab đang ẩn; gộp toàn bộ reads từ `chrome.storage` vào 1 batch IPC duy nhất.

3. **`chrome.storage.session` 2-Tier TTL Cache & Chống `storage.onChanged` Self-Echo:**
   - `chrome.storage.session` (~10 MB RAM, không tốn disk I/O, sống sót qua 30s SW idle) không tự hết hạn key → mọi cache entry phải bọc `{ data, expiresAt }` với lazy TTL eviction và xóa sạch khi `401`/`403` (`clearBearerToken`).
   - `chrome.storage.onChanged` luôn phát sự kiện ngược về chính context vừa ghi (**self-echo**) → cần guard so sánh trạng thái nông (shallow equality) hoặc đánh dấu write-origin để bỏ qua echo thừa, tránh double DOM render.

4. **Parallel HTTP (`Promise.all` vs `Promise.allSettled`) & Fail-Closed Error Handling (MDN):**
   - Dùng `Promise.all()` cho các pre-check bắt buộc cùng thành công, kiểm tra auth errors (`401`/`403`) trước khi kiểm tra lỗi nghiệp vụ/batch.
   - Dùng `Promise.allSettled()` cho các tác vụ UI độc lập trên Popup để lỗi cục bộ không làm trắng toàn bộ giao diện.

5. **DOM Performance, Forced Reflow & Large `<select>` Rendering (web.dev / MDN):**
   - Không gọi `window.getComputedStyle()` lặp lại bên trong vòng duyệt DOM lớn vì gây Forced Style Recalculation / Layout Thrashing (tăng INP). Trong vòng duyệt đệ quy, dùng kiểm tra attribute/class nhanh (`isFastElementHidden`).
   - Tránh chuẩn hóa `el.textContent` trên các wrapper container bọc ngoài có text dài; chỉ lập chỉ mục ở các node label ngắn (`<= 200` ký tự).
   - Trình duyệt dựng layout & accessibility tree cho **toàn bộ `<option>`** kể cả khi `<select>` đang đóng: kết hợp `DocumentFragment`, tái sử dụng DOM khi catalog/query chưa đổi (chỉ set `selectEl.value` ở O(1)), và giới hạn số `<option>` render mặc định khi ô tìm kiếm trống (capping + search prompt).

6. **Chuẩn đóng gói `esbuild` cho Chrome Extension Manifest V3 (CSP & Context-Specific Formats):**
   - **Tách cấu hình build theo từng ngữ cảnh MV3:**
     - **Service Worker (`dist/src/background/service-worker.js`):** `bundle: true`, `format: "esm"` (khớp `"type": "module"` trong `manifest.json`), **`splitting: false`** để xuất **1 file duy nhất** (gộp 16 V8 bytecode cache entry thành 1, tránh hoàn toàn lỗi phân giải chunk khi SW thức dậy từ idle).
     - **Popup (`dist/src/popup/popup.js` + `popup.css`):** `bundle: true`, `format: "esm"`, `splitting: false`, `minify: true` (1 file JS gọn duy nhất không còn module waterfall).
     - **Content Loader (`dist/src/content/content.js`):** Classic script **`format: "iife"`**, `splitting: false` (bắt buộc theo đặc tả Chrome Content Scripts vì `content_scripts` tĩnh không hỗ trợ ESM top-level), giữ nguyên `await import(chrome.runtime.getURL("src/content/content-main.js"))`.
     - **Headless Content Bridge + Lazy Autofill (`dist/src/content/content-main.js`):** `bundle: true`, `format: "esm"`, **`splitting: true`**, `chunkNames: "[name]-[hash]"` đặt phẳng ngay trong `dist/src/content/` → tự động khớp `web_accessible_resources: ["src/content/*.js"]` trong `manifest.json` mà **không cần sửa manifest hay thêm quyền**, đồng thời giữ nguyên cơ chế lazy-load các engine autofill khi bác sĩ bấm Điền!
   - **Tuân thủ tuyệt đối CSP MV3 (`no eval`):** Đặt `target: ["chrome112"]` (tránh polyfill sinh `eval` / `new Function`) và `sourcemap: false` cho bản production (tuyệt đối không dùng `sourcemap: "eval"`).
   - **Giữ song song Dev Zero-Build & Prod Bundled:** `extension/src/` giữ 100% pure ESM để `node --test` chạy trực tiếp và nạp unpacked dev tức thì; `npm run build` xuất gói hoàn chỉnh tại `extension/dist/` sẵn sàng nạp vào Chrome hoặc nén `.zip` triển khai bệnh viện.

---

## 3. GIẢI PHÁP ĐỀ XUẤT CHI TIẾT (6 HẠNG MỤC — 3 NHÓM)

### Nhóm A — Tối Ưu Tốc Độ Mạng & Caching (`AUD-001`, `AUD-006`)

1. **Song song hóa & bỏ gọi trùng trong `preop-service.js` (`AUD-001`):**
   - `approveDeptHeadAndSignP088`: chạy song song `Promise.all([GET sheetDetail, GET phieu-in])` và truyền `preCheckPhieuIn: phieuInRes` vào `signTreatmentSheetP088` để **xóa bỏ hoàn toàn lượt `GET phieu-in` thứ 2**.
   - `prescribeMedicineBatch`: chạy song song `Promise.all([POST tinh-tien, POST tuong-tac-thuoc])` — vẫn kiểm tra `pickFirstAuthError` trước rồi mới kiểm tra `extractHisBatchItemError`, và chỉ gọi `POST nb-dv-thuoc` khi cả 2 bước tiền kiểm đều pass.
   - `signTreatmentSheetP088`: sau `POST trinh-ky`, chạy song song `PUT stt-hien-thi` (nếu `dsThuoc.length > 0`) và post-check `GET phieu-in`.
   - `runPreopEnema`: chạy song song `Promise.all([GET existingEnema, GET noi-tru])` (nếu đã có thụt tháo thì vẫn trả về `DUPLICATE_ENEMA` ngay, bỏ qua catalog/tính tiền/tạo mới).
   - `runPreopMeal`: đọc checkpoint `pendingMealsByDate[dateKey]` trước; nếu đã có `toDieuTriId` thì **bỏ qua `loadPatientClinicalContext()`** (tiết kiệm 4 API / 2 RTTs), kiểm tra `existingMealRes` trước và chỉ lazy-fetch `noi-tru` khi thực sự cần kê mới suất ăn.
   - *Ước tính cải thiện:* Giảm `runPreopCement` từ **18 RTTs → 13–14 RTTs** (~25–35% nhanh hơn trên WAN), `runPreopMeal` retry giảm **2 RTTs + 4 API calls**.

2. **Dùng chung 2-Tier TTL Cache 15 phút cho Danh mục Quyền ký & Quầy tiếp đón (`AUD-006`):**
   - Trích xuất helper cache 2 tầng dùng chung (`WeakMap<StorageArea, Map>` Tier 1 + `chrome.storage.session` Tier 2, TTL 15 phút, in-flight deduplication, xóa sạch theo `apiOrigin` trong `clearBearerToken()`).
   - Áp dụng thống nhất cho:
     - `dm-nhan-vien/tong-hop` (`his-api-service.js` — đã có, tái sử dụng helper chung)
     - `dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=3` & `dsQuyenKyId=2202` (`referral-service.js`)
     - `dm-quay-tiep-don/theo-tai-khoan` (`preop-service.js`, cache key gắn thêm `signer.nhanVienId` để cô lập theo tài khoản đăng nhập).
   - *Ước tính cải thiện:* Tiết kiệm 1–2 RTTs + băng thông JSON lớn ở mọi bệnh nhân từ ca thứ 2 trở đi trong ca trực.

### Nhóm B — Popup Instant-Load & Module Splitting (`AUD-002`, `AUD-003`)

3. **Bidirectional Lazy Tab Hydration & Lấy Địa chỉ Nền — Đã chốt Option A (`AUD-002`):**
   - `popup.js`: Chỉ hydrate **tab đang active** lúc khởi động:
     - Nếu mở ở Tab 1 (`discharge`): giữ hành vi hiện tại (chạy song song `hydrateCoverSheetStatus()` + `hydrateReferralStatus()`, lazy-load Tab 2 khi chuyển tab).
     - Nếu mở ở Tab 2 (`consultation`): chạy ngay `tab2Tasks` (`hydratePreopState`, `checkConsultationStatus`, `checkMucAStatus`) với **0 API Tab 1 chặn phía trước**.
     - **Option A (Đã chốt) — Hydrate Địa chỉ Bệnh nhân ở nền:** Sau khi `tab2Tasks` hoàn tất (non-blocking), nếu `!patientAddress`, `!dischargeLazyLoaded` và `!cleanedUp`, gọi 1 RPC nhẹ **`GET_PATIENT_ADDRESS`** (`GET /api/his/v1/nb-dot-dieu-tri/noi-tru/{id}` → `extractPatientAddress`, chỉ 1 request duy nhất — không bắn `phieu-in` hay `nb-chuyen-vien`), bảo vệ bằng `addressFetchSeq` + `cleanedUp`.
     - Lazy-load Tab 1 (`hydrateCoverSheetStatus`, `hydrateReferralStatus`) trong `onSelect` lần đầu user bấm chuyển về Tab 1 (có cờ `dischargeLazyLoaded`).
   - `referral-service.js`: Trong `getReferralStatus()`, đặt `includeChuyenVien: mode === DISCHARGE_MODES.CHUYEN_TUYEN` (bỏ `GET /nb-chuyen-vien` thừa khi đang ở chế độ mặc định `Ra viện`); khi user gạt toggle từ `Ra viện → Chuyển tuyến` trên Popup mà chưa có `hasExistingReferral`, lazy-fetch bổ sung.
   - `discharge-settings.js` + `popup.js`: Gộp `STORAGE_KEYS.DISCHARGE_SETTINGS` và `STORAGE_KEYS.FORM_LEGEND_OPEN` vào **1 lần `storage.local.get([...])` duy nhất** lúc khởi động Popup.
   - `cover-sheet-service.js`: Giữ an toàn fallback `200 → 201` tương thích test hiện tại; đánh dấu kiểm chứng trên HIS thực tế xem `201` có trả đủ P478 + P116 + P123 hay không trước khi tối ưu thêm.

4. **Tách Shared Pure UI Helpers & Đóng gói Production với `esbuild` — Đã chốt Dual-Mode (`AUD-003`):**
   - **Lớp 1 (Source Pure ESM):** Di chuyển 7 hàm thuần nhẹ dùng ở Popup sang `extension/src/shared/ui-helpers.js` và **re-export** lại ở các file gốc để giữ 100% tương thích 297 tests:
     - Từ `cover-sheet-domain.js` (31.5 KB): `buildMucAEditorUrl`
     - Từ `preop-domain.js` (93.5 KB): `buildPreopDateOptions`, `createDefaultPreopSessionState`, `normalizeDateOffset`, `sanitizePreopSessionState`
     - Từ `referral-domain.js` (40.8 KB): `computeFourFormsDisplay`, `getFourFormLegendEntries`
     → Giảm lượng JS Popup phải parse ngay cả ở chế độ dev unpacked từ **335.9 KB (11 files) → ~175 KB (8 files)** (**giảm ~48%**).
   - **Lớp 2 (Production Build — `npm run build` qua `extension/scripts/build.mjs` + `esbuild` chỉ ở `devDependencies`):**
     - Bundle & minify toàn bộ vào `extension/dist/` theo chuẩn MV3 3-target ở Mục 2:
       1. `dist/src/background/service-worker.js` (`format: "esm"`, `splitting: false`, `minify: true` → 1 file duy nhất, 1 V8 bytecode cache entry).
       2. `dist/src/popup/popup.js` + `dist/src/popup/popup.css` (`format: "esm"`, `splitting: false`, `minify: true`).
       3. `dist/src/content/content.js` (`format: "iife"`, `splitting: false`) + `dist/src/content/content-main.js` (`format: "esm"`, `splitting: true`, `chunkNames: "[name]-[hash]"` đặt phẳng trong `dist/src/content/` để khớp `web_accessible_resources: ["src/content/*.js"]` và bảo toàn lazy-load autofill).
       4. Copy tĩnh `manifest.json`, `src/popup/popup.html`, `public/icons/*`.
     - Tự động kiểm chứng hậu build: `0 eval(`, `0 new Function(`, toàn bộ path trong `dist/manifest.json` đều tồn tại hợp lệ.
     - Cập nhật `.gitignore` bỏ qua `extension/dist/` và `extension/node_modules/`.

### Nhóm C — DOM & Rendering Hardening (`AUD-004`, `AUD-005`)

5. **Chống Rebuild 10,000–20,000 `<option>` Nodes trong Popup Settings (`AUD-004`):**
   - Trong `createStaffPickerController` (`popup.js`): cache `(lastRenderedCatalog, lastRenderedQuery)` per picker. Trong `setValues()`, nếu `staffCatalog` và `query` không thay đổi (và `currentCode` đã nằm trong options hiện tại), chỉ gán `selectEl.value = currentCode` (O(1), **0 DOM nodes tạo mới**).
   - Trong `syncSettingsUI(settings)`: thêm shallow-equality guard so sánh từng cặp trường với `savedSettings` hiện tại để bỏ qua hoàn toàn self-echo từ `chrome.storage.onChanged` vừa ghi, và chỉ đồng bộ lại đúng picker nào có giá trị thay đổi.
   - Thêm ngưỡng giới hạn hiển thị mặc định khi ô tìm kiếm trống (`DEFAULT_MAX_UNFILTERED_OPTIONS = 250`, luôn giữ lựa chọn hiện tại ở đầu + dòng gợi ý `"Hiển thị 250/N nhân viên — nhập tên/mã để lọc thêm"`), cho phép override qua `deps` để giữ nguyên 100% hành vi test.

6. **Tối ưu `buildLabelIndex`, Tái sử dụng Container/Index Hội chẩn & Bỏ `getComputedStyle` toàn `document.body` (`AUD-005`):**
   - `antd-dom-helpers.js` (`buildLabelIndex`) & `consultation-modal-locator.js` (`hasAnyConsultationMarker`): bỏ qua bước gọi `normalizer(el.textContent)` và lưu key khi `rawText.length > 200` (vẫn đệ quy xuống con, vì label form thực tế luôn ngắn) → loại bỏ >90% chi phí Unicode NFD & string allocation trên các wrapper `div` bọc ngoài.
   - `content-main.js` & `consultation-autofill-engine.js`: truyền `containerFound.container` từ `content-main.js:615` thẳng vào `autofillConsultationForm({ container })` (hoặc tái sử dụng `activeContainer` khi `activeContainer.isConnected !== false`), và tái sử dụng chung 1 `LabelIndex` cho cả 3 trigger Phase A trước swap → giảm từ **10 lượt quét DOM → 2–3 lượt quét**.
   - `collectVisibleBannerSegments()` (`consultation-autofill-engine.js`): thay `isElementVisible(node, win)` (`getComputedStyle`) bằng `!isFastElementHidden(node)` trong vòng duyệt đệ quy, ưu tiên vùng header/banner bệnh nhân trước khi fallback `doc.body`, và dừng sớm ngay khi đã trích xuất đủ `genderText` + `ageYears`.

---

## 4. ĐỐI TƯỢNG & PHẠM VI BẢO TOÀN (NON-NEGOTIABLE INVARIANTS)

- **Zero regression trên toàn bộ nghiệp vụ v5.9:** Điền 14 trường Ra viện/Chuyển tuyến, ký P478 + P116, ký 4 tờ (`P036/P060/P1324/P025|P054`), điền Hội chẩn 2-phase (không auto Lưu), ký P205, Chuẩn bị mổ 3 bước + Stiprol fallback + Diagnosis fallback + 1-Click Bơm xi măng + Suất ăn.
- **Tuân thủ tuyệt đối Chrome MV3:** Không dùng dynamic `import()` trong Service Worker, giữ nguyên quyền tối thiểu trong `manifest.json` (`activeTab`, `storage`, `webRequest`, `clipboardWrite`), zero external runtime dependencies (`dependencies` trống; chỉ dùng `esbuild` ở `devDependencies` cho bước build production, còn `extension/src/` vẫn chạy thuần ESM trên Node `v22` và Chrome dev không cần build), 0 DOM nodes khi idle.
- **Fail-closed & Idempotency:** Mọi lỗi auth `401`/`403` vẫn dừng tức thì và xóa sạch token + mọi catalog cache của origin đó; tuyệt đối không tạo trùng tờ điều trị/đơn thuốc/chữ ký.
- **100% Test Compatibility:** Toàn bộ `297` tests hiện tại pass + bổ sung performance regression tests (đếm số RTT wave, số lần `createElement("option")`, số lần `getComputedStyle` / `findConsultationContainer`, kiểm tra static import graph size và kiểm tra bundle `extension/dist/`).

---

## 5. TÍNH NĂNG (MVP vs PHASE 2 / BACKLOG)

### 🚀 MVP (6 hạng mục trọng tâm — 3 High + 3 Medium):
- [ ] **AUD-001:** Song song hóa & tái sử dụng `phieu-in` trong `preop-service.js` + tối ưu retry `runPreopMeal`.
- [ ] **AUD-006:** Dùng chung 2-tier TTL cache 15 phút cho `dm-nhan-vien-quyen-ky` (`3`, `2202`) và `dm-quay-tiep-don/theo-tai-khoan`.
- [ ] **AUD-002 (Option A):** Bidirectional lazy Tab hydration trong `popup.js` + `GET_PATIENT_ADDRESS` non-blocking ở nền khi mở Tab 2, bỏ gọi thừa `nb-chuyen-vien` khi `mode === "ra_vien"`, batch `storage.local.get`.
- [ ] **AUD-003 (Dual-Mode):** Tách 7 pure UI helpers từ 3 file domain nặng sang `ui-helpers.js` (kèm re-export giữ tương thích) + thêm `npm run build` (`esbuild` chỉ ở `devDependencies`) xuất gói production tại `extension/dist/` (SW 1 file, Popup 1 file, Content giữ lazy-load chunks phẳng trong `dist/src/content/`).
- [ ] **AUD-004:** Chống rebuild `<option>` thừa trong `createStaffPickerController`, triệt tiêu self-echo `storage.onChanged` trong `syncSettingsUI()`, và cap unfiltered options (`DEFAULT_MAX_UNFILTERED_OPTIONS = 250`).
- [ ] **AUD-005:** Guard `rawText.length <= 200` trong `buildLabelIndex` / `hasAnyConsultationMarker`, tái sử dụng container & Phase A `LabelIndex`, bỏ `getComputedStyle` toàn `document.body` trong `collectVisibleBannerSegments`.

### 🎁 Phase 2 / Backlog (Làm sau):
- [ ] **AUD-007 (Low):** Lazy eviction / LRU cap cho `hisPreopPipeline::*` trong `chrome.storage.session`.
- [ ] **AUD-008 (Suggestion):** Tối ưu vi mô (`matchSelectOption` pre-extract, `adoptedStyleSheets` cho Conflict Modal, lazy settings ở `content-main.js`).
- [ ] **[OOS-001] (Repo Hygiene):** Bổ sung `Check_vo_benh-an/` và `Ki-4-to/` vào `.gitignore`.

---

## 6. PHÂN CHIA PHASE ĐỀ XUẤT & RỦI RO KỸ THUẬT

- **Độ phức tạp:** 🟡 Trung bình (chia thành 4 phase rõ ràng, dễ kiểm chứng và rollback):
  - **Phase 01 — Backend Network Parallelization, 2-Tier Catalog Caching & `GET_PATIENT_ADDRESS` (`AUD-001`, `AUD-006`, hỗ trợ `AUD-002`)**
  - **Phase 02 — Popup Bidirectional Lazy Hydration (Option A) & Pure ESM Module Splitting (`AUD-002`, `AUD-003` Lớp 1)**
  - **Phase 03 — Settings DOM Recycling & Consultation DOM Engine Hardening (`AUD-004`, `AUD-005`)**
  - **Phase 04 — Production `esbuild` Pipeline (`npm run build` → `extension/dist/`, `AUD-003` Lớp 2), Performance Regression Suite & Profiling Checklist**

| Rủi ro | Biện pháp kiểm soát |
|---|---|
| Dynamic `import()` trong MV3 Service Worker bị cấm (`ServiceWorkerGlobalScope`) | **Tuyệt đối không dùng** dynamic `import()` ở SW; dùng `esbuild` (`splitting: false`) gộp SW thành 1 file trong `extension/dist/` |
| Chunks của `content-main.js` khi `splitting: true` bị chặn bởi `web_accessible_resources` hoặc sai đường dẫn relative | Đặt `chunkNames: "[name]-[hash]"` phẳng ngay trong `dist/src/content/` để khớp `src/content/*.js` và giữ `content.js` dạng `iife` |
| Bundle sinh mã vi phạm MV3 CSP (`eval` / `new Function`) | Đặt `target: ["chrome112"]`, `sourcemap: false`, và chạy script audit hậu build chặn `eval(` / `new Function(` |
| Race condition giữa `GET_PATIENT_ADDRESS` chạy nền (Option A) và user bấm chuyển sang Tab 1 sớm | Guard bằng `addressFetchSeq`, `cleanedUp`, bỏ qua nếu `patientAddress` đã có hoặc `dischargeLazyLoaded === true` |
| Thay đổi thứ tự/số lượng mock `fetchImpl` làm fail unit test cũ của `preop-service` / `referral-service` | Cô lập cache theo `storage` instance (`WeakMap`) + rà soát đồng bộ assertion về số request / thứ tự wave trong các test liên quan |
| Backend HIS nhạy cảm khi gọi song song `tinh-tien` + `tuong-tac-thuoc` hoặc `stt-hien-thi` + `phieu-in` | Giữ chặt thứ tự `POST nb-dv-thuoc` sau khi cả 2 pre-check xong và `PUT stt-hien-thi` sau `POST trinh-ky`; kiểm chứng trực tiếp trên HIS thật |
| Capping `<option>` ảnh hưởng test kiểm tra toàn bộ danh sách nhân viên | Đặt ngưỡng cao hơn fixture test (`DEFAULT_MAX_UNFILTERED_OPTIONS = 250`) và hỗ trợ cấu hình qua `deps` |

---

## 7. QUYẾT ĐỊNH ĐÃ CHỐT & BƯỚC TIẾP THEO

- ✅ **Q1 (Địa chỉ bệnh nhân khi mở Popup ở Tab 2):** **Option A** — Chạy ngay Tab 2 không chờ Tab 1; sau khi Tab 2 settle mới gọi nhẹ `GET_PATIENT_ADDRESS` ở nền để điền khung Địa chỉ bệnh nhân.
- ✅ **Q2 (Đóng gói Production Bundle cho Service Worker & Popup — `AUD-003`):** **Thêm luôn `npm run build` (`esbuild` chỉ ở `devDependencies`)** xuất gói tối ưu tại `extension/dist/`, vẫn giữ `extension/src/` thuần ESM cho dev và `node --test`.

→ Sẵn sàng chạy `/plan` để lập kế hoạch triển khai chi tiết 4 phase từ Brief này.
