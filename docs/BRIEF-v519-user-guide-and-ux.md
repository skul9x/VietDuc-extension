# 💡 BRIEF: Hướng Dẫn Sử Dụng Chi Tiết, Trực Quan & Tối Ưu UX (v5.19)

**Ngày tạo:** 2026-12-26  
**Trạng thái:** Confirmed — Ready for `/plan`  
**Dự án:** HIS Surgery & Diagnosis Quick-View (`extension/`, Chrome Manifest V3, `v5.18` → `v5.19`)  
**Baseline đã kiểm chứng:** `npm --prefix extension test` đạt `501/501` pass (`109` suites, 0 fail, 0 skipped); `extension/dist/` (`SW 288.83 KB`, `Popup 125.12 KB`, `Popup CSS 28.18 KB`, `content-main 12.93 KB`); static closure của `popup.js` hiện là **`319,024 bytes` (`311.55 KB`)** với **`6` static ES modules** (ngân sách trần `< 500 KB`, `<= 6` modules); `manifest.json` giữ đúng 4 quyền `["activeTab", "storage", "webRequest", "clipboardWrite"]` và 4 host origins.  
**Nguồn đầu vào:** 4 quyết định brainstorm đã chốt (**D1–D4**) + kiểm chứng trực tiếp mã nguồn ([popup.html](file:///d:/skul9x/VietDuc-extension-main/extension/src/popup/popup.html), [popup.css](file:///d:/skul9x/VietDuc-extension-main/extension/src/popup/popup.css), [popup.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/popup/popup.js), [discharge-settings.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/shared/discharge-settings.js), [constants.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/shared/constants.js), [url-parser.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/shared/url-parser.js), [discharge-domain.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/shared/discharge-domain.js), [muc-a-domain.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/shared/muc-a-domain.js), [consultation-autofill-domain.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/shared/consultation-autofill-domain.js), [build.mjs](file:///d:/skul9x/VietDuc-extension-main/extension/scripts/build.mjs), [manifest.json](file:///d:/skul9x/VietDuc-extension-main/extension/manifest.json)).

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

Sau 18 bản nâng cấp (`v5.0` → `v5.18`), Extension đã tích lũy nhiều luồng nghiệp vụ lâm sàng chuyên sâu trên 2 Tab + Cài đặt + 2 hàng đợi ký số hàng loạt (`P036, P060` Thủ trưởng và `P205` Chủ tọa) + đồng bộ chéo giữa 2 môi trường (`LAN http://10.212.1.100:2320` ↔ `https://his.vduh.org`). Tuy nhiên, hiện **chưa có tài liệu hướng dẫn sử dụng tích hợp trực tiếp cho bác sĩ** (chỉ có 1 khối `<details id="form-legend">` giải thích 5 mã phiếu ở cuối Tab 1).

Các rào cản thực tế với bác sĩ mới hoặc đồng nghiệp trong khoa:

1. **Không rõ trang HIS nào hỗ trợ tính năng nào:** Khác biệt giữa trang bệnh nhân nội trú, trang tạo/xem Biên bản hội chẩn, và trang Hội chẩn phòng khám ngoại trú (`PTCS`).
2. **Dễ nhầm modal & lo ngại tự lưu:** Hay mở nhầm *"Kết thúc điều trị"* thay vì *"Thông tin ra viện"* (icon bút chì ở *Thông tin chung*), hoặc chưa biết Extension **không bao giờ tự bấm Lưu**.
3. **Nhầm lẫn giữa "Gán ký C1" và "Ký số hoàn tất C1":** `P036/P060` và `P205` sau khi gán mới ở `trangThai = 10`; phải cắm USB token ký số C1 (`trangThai = 50`) thì hàng đợi C2 (Thủ trưởng / Chủ tọa) mới không báo `Chờ C1`.
4. **Chưa nắm rõ thứ tự & ngoại lệ lâm sàng:** Chuẩn bị mổ cột sống bắt buộc theo thứ tự `1 → 2 → 3`, lối tắt **`CBM Bơm xi măng`** (không thụt tháo, không Agatop/Stiprol), tự thay `Agatop → Stiprol` khi hết kho, hay quy tắc **tự tạo `P054` trên HIS trước** khi ký 4 tờ Chuyển tuyến.
5. **Giới hạn vật lý của Popup (`396×580px`):** Nhét hướng dẫn chi tiết vào bên trong Popup vừa chật, vừa **tự đóng ngay khi click sang trang HIS** để làm theo từng bước.

---

## 2. CÁC QUYẾT ĐỊNH ĐÃ CHỐT (D1–D4) & KIẾN TRÚC UX CHI TIẾT

### D1 — Trang Hướng dẫn riêng mở toàn màn hình (`extension/src/guide/`)
- Tạo 3 file độc lập: `extension/src/guide/guide.html`, `extension/src/guide/guide.css`, `extension/src/guide/guide.js`.
- Mở từ Popup qua:
  ```js
  chrome.tabs.create({
    url: chrome.runtime.getURL("src/guide/guide.html") + (sectionHash ? `#${sectionHash}` : ""),
  });
  ```
  → **Không cần thêm quyền `"tabs"`** vào `manifest.json`.
- Bác sĩ có thể ghim tab hoặc chia đôi màn hình cạnh HIS để vừa đọc vừa thao tác, không bị mất hướng dẫn khi click ra ngoài Popup.
- **0 byte** nội dung hướng dẫn chui vào `popup.js` static closure (giữ nguyên `<= 6` static modules).
- `extension/scripts/build.mjs` build riêng `src/guide/guide.js` + `src/guide/guide.css` và copy `src/guide/guide.html` sang `dist/src/guide/`, đồng thời `validateDistBundle()` tự động quét CSP cho toàn bộ file trong `dist/src/guide/`.

### D2 — Điểm truy cập (Entry Points) & Deep-Link ngữ cảnh từ Popup
1. **Nút `?` gọn trên `.popup-header`** (đặt cạnh nút `⚙️ Cài đặt`, kèm `title="Hướng dẫn sử dụng"` và `aria-label="Mở hướng dẫn sử dụng"`), thiết kế vừa khít chiều rộng `396px` không chèn ép `origin-chip`.
2. **Link ngữ cảnh trong `#auth-error-banner`:** `"Xem cách khắc phục →"` mở thẳng `guide.html#troubleshoot-session`.
3. **Link ngữ cảnh cuối `#form-legend`:** `"Xem hướng dẫn đầy đủ & 11 mã phiếu →"` mở thẳng `guide.html#form-codes`.
4. **Hỗ trợ điều hướng `#hash` mượt:** Khi mở `guide.html#...`, tự động cuộn tới đúng mục, mở sẵn accordion lỗi tương ứng (nếu deep-link trỏ vào câu hỏi trong `#troubleshoot`) và highlight nhẹ tiêu đề đích.

### D3 — Onboarding nhẹ nhàng cho bác sĩ mới (`guideHintDismissed`)
- Hiển thị **1 thanh gợi ý mảnh 1 dòng** (~30–34px) ở vùng `.popup-chrome` (hoặc đầu panel chính):
  - Nội dung: `"Mới dùng? Xem hướng dẫn nhanh 2 phút"` + nút **`Xem`** (mở `guide.html#quickstart` và đánh dấu đã xem) + nút **`×`** (ẩn vĩnh viễn).
- Lưu cờ `guideHintDismissed: true` vào `chrome.storage.local` dưới khóa mới `STORAGE_KEYS.GUIDE_HINT_DISMISSED`.
- Đọc gộp trực tiếp trong `loadPopupLocalPreferences()` ở [discharge-settings.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/shared/discharge-settings.js) → **0 IPC đọc storage bổ sung** khi mở Popup; đồng bộ tức thì qua `chrome.storage.onChanged`.
- Tự động ẩn vĩnh viễn khi người dùng bấm `×`, bấm `Xem`, hoặc chủ động mở trang Hướng dẫn từ nút `?` trên Header.

### D4 — Nội dung đầy đủ v5.18 + UX Tối ưu đọc nhanh + In / Xuất PDF

#### A. Bố cục 2 cột hiện đại (Light-Mode-only đồng bộ `--his-*` tokens)
- **Sticky Topbar:** Tên Extension + phiên bản (`v5.19`) + **Ô Tìm kiếm tức thì** (lọc tiếng Việt có dấu & không dấu, vd: `"p036"`, `"bom xi mang"`, `"cho c1"`, `"mat phien"`, `"f5"`, hiển thị số kết quả, phím `/` để focus nhanh, `Esc` để xóa từ khóa) + nút **`In / Lưu PDF`** (`window.print()`).
- **Sidebar trái (Sticky TOC + Scroll-spy):** Mục lục phân nhóm rõ ràng, tự đánh dấu mục đang đọc khi cuộn; tự thu thành thanh chọn gọn khi màn hình `< 900px`.
- **Cột nội dung chính (`max-width: ~820px`):** Phân cấp tiêu đề, thẻ quy trình, bảng so sánh song song, hộp cảnh báo an toàn dễ quét bằng mắt.
- **Chế độ In / Xuất PDF (`@media print`):** Ẩn topbar/search/sidebar, ép mở các `<details>` hướng dẫn/FAQ khi in, căn lề & ngắt trang A4 sạch đẹp để khoa in hoặc lưu PDF gửi nhóm bác sĩ.

#### B. 7 Nhóm nội dung chính trên `guide.html`

1. **Bắt đầu nhanh trong 2 phút (`#quickstart`):**
   - 3 bước thiết lập lần đầu: *(1) Đăng nhập HIS (LAN `http://10.212.1.100:2320` hoặc Ngoài viện `https://his.vduh.org`)* → *(2) Kiểm tra 5 chức danh trong `⚙️ Cài đặt`* → *(3) Mở đúng hồ sơ bệnh nhân & bấm icon Extension*.
   - **5 Thẻ chọn nhanh theo tình huống ("Bạn đang cần làm gì?"):**
     - *Làm hồ sơ Ra viện*
     - *Làm hồ sơ Chuyển tuyến*
     - *Chuẩn bị mổ cột sống / Bơm xi măng*
     - *Làm Hội chẩn & Trích BBHC*
     - *Ký hàng loạt cuối buổi (Thủ trưởng & Chủ tọa)*
   - **Hộp Quy tắc vàng (An toàn lâm sàng):**
     - Extension **KHÔNG BAO GIỜ tự bấm Lưu** ở form Thông tin ra viện & Biên bản hội chẩn.
     - Bearer Token cách ly riêng từng môi trường, nhưng **Hàng đợi ký số (`P036/P060`, `P205`) & trạng thái Chuẩn bị mổ tự đồng bộ** giữa LAN và `his.vduh.org`.

2. **Bản đồ giao diện & Môi trường hỗ trợ (`#overview`):**
   - **Mockup UI trực quan bằng HTML/CSS thuần** (nhẹ, sắc nét, không dùng ảnh chụp dễ lỗi thời) chú thích từng vùng của Popup: Header (`origin-chip`, `?`, `⚙️`), Banner lỗi phiên, Thanh `Địa chỉ bệnh nhân` + nút **`Copy prompt`** (copy nguyên văn prompt tra cứu **63 tỉnh/TP cũ trước sáp nhập 2025**, vẫn bôi đen copy địa chỉ thô được), và 2 Tab.
   - Bảng **4 loại trang HIS được hỗ trợ**: *Chi tiết người bệnh nội trú*, *Tạo Hội chẩn*, *Chi tiết Hội chẩn*, *Hội chẩn phòng khám ngoại trú (`PTCS`)* và chức năng khả dụng ở từng trang.

3. **Luồng Tab 1 — Ra viện + Chuyển tuyến (`#tab-discharge`):**
   - **Bước 1 — Điền 14 trường Thông tin ra viện:** Phân biệt rõ icon bút chì *"Thông tin ra viện"* vs *"Kết thúc điều trị"*; chọn chế độ *Ra viện / Chuyển tuyến* & mẫu *Lưng / Cổ*; hỗ trợ cả `P114` đã ký XML lẫn chưa ký (`.gz`); hướng dẫn **Conflict Modal** (3 nút: *Chỉ điền vào ô đang trống* / *Ghi đè tất cả* / *Hủy*) kèm **mockup CSS thuần**.
   - **Bước 2 — Bìa BA (`P478` 2 cấp) & Mục B (`P116`):** Giải thích C1 bác sĩ đăng nhập, C2 Thủ trưởng (`KCV / 2202`), tự điền chẩn đoán nếu còn trống.
   - **Bước 3 — Mục A [HC] (`P123`):** Xuất hiện đồng bộ trên cả Tab 1 & Tab 2, tự lưu nháp tối đa 50 BN, tự tách *I. Lý do vào viện* (`<= 100` ký tự), tự sinh sinh hiệu chuẩn + 14 trường mặc định, nút `Mở Mục A [HC]`, tự thu gọn 1 hàng khi đã ký.
   - **Bước 4 — Gán ký 4 tờ:** Bảng so sánh song song **4 tờ Ra viện** (`P036, P060, P1324, P025`) vs **4 tờ Chuyển tuyến** (`P036, P060, P1324, P054`), nhấn mạnh quy tắc **bác sĩ tự tạo `P054` trên HIS trước**.
   - **Bước 5 — Hàng đợi ký Thủ trưởng (`P036, P060` C2):** Sơ đồ 2 pha rõ ràng (*Gán 4 tờ → tự thêm vào DS* → *Cắm USB ký số C1* → *Bấm `Gán kí Thủ trưởng tất cả` cuối buổi*); giải thích các pill (`P036 ✓`, `P060 chờ C1`, `Lỗi`), cơ chế giữ lại BN hoàn tất một phần, nút `+ Lưu DS` / `Gán ngay`, bấm tên BN mở nhanh hồ sơ, lưu bền **14 ngày / 100 BN**.

4. **Luồng Tab 2 — Làm Hội chẩn & Chuẩn bị mổ (`#tab-consultation`):**
   - **Chuẩn bị mổ cột sống:** Sơ đồ 3 bước tuần tự **`1. Chăm sóc cấp 2`** (*Mổ lưng* áo nẹp / *Mổ cổ* colier, tự tìm CĐ đa tầng) → **`2. Thụt tháo`** → **`3. Thuốc cbm cs`** (gói `21605`, tự thay `Agatop → Stiprol` khi hết kho + ký `P088`).
   - **Lối tắt `CBM Bơm xi măng`:** Tạo Chăm sóc cấp 2 + Thuốc `21605` + Ký `P088` (*Không thụt tháo · Không Agatop/Stiprol*).
   - **Đặt `Suất ăn`:** Mã `PT00.Trưa`, mặc định ngày mai.
   - **Tự động điền Hội chẩn:** Hỗ trợ cả nội trú & phòng khám ngoại trú (tự chọn khoa `PTCS`), tự chuyển `Hội chẩn khoa → Nặng → Hội chẩn thông qua mổ`, chờ form đổi 2 cột rồi điền, **không tự bấm Lưu `[F4]`**.
   - **Trích BBHC (`P205`) & Hàng đợi ký Chủ tọa (`P205 C2`):** Gán C1 Thư ký → tự vào DS → sau khi Thư ký ký số C1 → chạy hàng loạt gán Chủ tọa (lấy từ biên bản hội chẩn, fallback về Cài đặt), lưu bền **14 ngày / 100 BN**.

5. **Cài đặt nhân sự ký (`#settings`):**
   - Bảng giải thích 5 chức danh: *Tên trưởng khoa\**, *Thủ trưởng đơn vị\** (yêu cầu quyền `KCV / 2202`), *Chủ trì*, *Phẫu thuật viên chính (PTV chính)*, *Thư ký* (để trống = tài khoản đăng nhập).
   - Cách tìm trong danh mục HIS hoặc nhập tay Mã NV + Họ tên, nút *Dùng giống Trưởng khoa*, *Tải lại DS*, và cảnh báo thay đổi chưa lưu.

6. **Tra cứu đầy đủ 11 mã phiếu HIS (`#form-codes`):**
   - Bảng tra cứu chuẩn: **`P114`**, **`P478`**, **`P116`**, **`P123`**, **`P036`**, **`P060`**, **`P1324`**, **`P025`**, **`P054`**, **`P205`**, **`P088`** (Mã phiếu, Tên phiếu, Dùng ở Tab/Luồng nào, Cấp ký & Người ký, Lưu ý đặc biệt).

7. **Xử lý lỗi & Câu hỏi thường gặp (`#troubleshoot` + `#troubleshoot-session`):**
   - Accordion `<details>` mở/đóng từng tình huống thực tế:
     - Mất phiên / `401` / chưa bắt được token → **F5 tải lại trang HIS** (`#troubleshoot-session`).
     - Báo `Chờ C1` khi chạy Thủ trưởng (`P036/P060`) hoặc Chủ tọa (`P205`) → cần **ký số C1 (USB token)** trước rồi bấm chạy lại.
     - Bấm *Điền thông tin ra viện* báo không thấy modal → mở đúng icon **bút chì** ở *Thông tin chung* (không phải *Kết thúc điều trị*).
     - Báo thiếu quyền `KCV (2202)` hoặc không thấy tên Thủ trưởng → kiểm tra lại Mã NV trong `⚙️ Cài đặt` & bấm *Tải lại DS*.
     - `P054` không tự tạo khi ký 4 tờ Chuyển tuyến → bác sĩ tự tạo phiếu `P054` trên HIS trước rồi bấm gán ký.
     - Báo *"Chưa có chẩn đoán nào trên HIS"* khi chạy Chuẩn bị mổ → nhập chẩn đoán vào viện / tờ điều trị trước.
     - Báo *"Extension vừa được cập nhật"* → **F5** lại trang HIS.
     - Đóng trình duyệt hoặc đổi giữa LAN / `his.vduh.org` có mất DS chờ ký không? → Không, lưu bền 14 ngày & đồng bộ chéo giữa 2 môi trường.

---

## 3. RÀNG BUỘC KỸ THUẬT, BẢO MẬT & BẢO TOÀN INVARIANTS

- **Zero new permissions:** `extension/manifest.json` giữ nguyên đúng `["activeTab", "storage", "webRequest", "clipboardWrite"]` và đúng 4 host origins — không thêm `"tabs"`.
- **Strict MV3 CSP:** `guide.html` không có inline `<script>` hay inline `on*=` (nút In, Search, TOC, hash handler đều gắn bằng `addEventListener` trong `guide.js`); `validateDistBundle()` trong `build.mjs` tự quét `dist/src/guide/*`.
- **Zero `innerHTML` trên toàn bộ `extension/src/**/*.js`** (ngoại lệ duy nhất giữ nguyên là `discharge-autofill-engine.js`): nội dung hướng dẫn tĩnh viết declarative trong `guide.html`; mọi cập nhật động trong `guide.js` (ẩn/hiện kết quả tìm kiếm, đếm kết quả, active TOC, mở `<details>`, kích hoạt `window.print()`) dùng DOM APIs / `.textContent`.
- **Zero `classList` trong `popup.js`:** Giữ tương thích Node stub DOM tests; bảo toàn `popup.js` `<= 6` static ES modules và `< 500 KB` raw source closure (`311.55 KB` hiện tại → dự kiến chỉ tăng ~1–2 KB cho nút mở Guide và thanh gợi ý onboarding).
- **Minimal-DOM parity guard trong `popup.js`:** Các phần tử mới (`#guide-open-btn`, `#guide-onboarding-banner`, `#auth-error-guide-btn`, `#form-legend-guide-btn`) đều dùng kiểm tra optional-safe (`?.`) để không phá bất kỳ test stub DOM cũ nào.
- **Light-Mode-only & WCAG 2.2 AA:** `guide.css` đồng bộ hệ token Light-Mode `--his-*` (không dùng `@media (prefers-color-scheme: dark)`), tương phản chữ/nền `>= 4.5:1`, `:focus-visible` rõ nét, hỗ trợ `@media (prefers-reduced-motion: reduce)`, và `@media print` tối ưu A4.
- **Pure `shared/`:** `constants.js`, `discharge-settings.js`, `ui-helpers.js` giữ thuần 100% (0 `window` / `document` / `.toISOString()`).

---

## 4. PHÂN LOẠI TÍNH NĂNG (MVP v5.19 vs BACKLOG)

### 🚀 MVP (`v5.19`)
- [ ] Trang hướng dẫn toàn màn hình `extension/src/guide/guide.{html,css,js}`:
  - [ ] Nội dung đầy đủ tính năng đến `v5.18` (7 nhóm mục: Quickstart, Overview + CSS Mockup, Tab 1, Tab 2, Settings, 11 mã phiếu, Troubleshooting Accordion).
  - [ ] Tìm kiếm tức thì tiếng Việt không dấu/có dấu + phím tắt `/` và `Esc`.
  - [ ] Sticky TOC + scroll-spy + 5 thẻ chọn nhanh theo tình huống.
  - [ ] Deep-link `#hash` tự cuộn, mở accordion & highlight nhẹ mục đích.
  - [ ] Nút **In / Lưu PDF** kèm `@media print` chuẩn A4.
- [ ] Tích hợp tối giản trên Popup:
  - [ ] Nút `?` trên `.popup-header` cạnh `⚙️ Cài đặt`.
  - [ ] Link ngữ cảnh ở `#auth-error-banner` (`#troubleshoot-session`) và `#form-legend` (`#form-codes`).
  - [ ] Thanh gợi ý onboarding 1 dòng cho bác sĩ mới, lưu `STORAGE_KEYS.GUIDE_HINT_DISMISSED` trong `loadPopupLocalPreferences()` (0 IPC đọc thêm).
- [ ] Build & kiểm định:
  - [ ] Mở rộng `extension/scripts/build.mjs` build `src/guide/*` sang `dist/src/guide/` và kiểm tra CSP qua `validateDistBundle()`.
  - [ ] Bộ test unit/static/dist cho `v5.19` + checklist QA thực tế trên cả 2 origin (LAN & `his.vduh.org`).

### 🎁 Backlog (Out of Scope trong `v5.19`)
- [ ] Video/GIF minh họa ngắn cho từng thao tác trên HIS.
- [ ] Hướng dẫn tương tác từng bước (walkthrough tooltip) nổi trực tiếp trên trang HIS.
- [ ] Hỗ trợ đa ngôn ngữ (Tiếng Anh / Tiếng Việt).

---

## 5. DANH SÁCH FILE DỰ KIẾN CHẠM & TÁC ĐỘNG BỘ TEST

### File thêm mới
- `extension/src/guide/guide.html`
- `extension/src/guide/guide.css`
- `extension/src/guide/guide.js`
- `extension/test/v519-*.test.mjs`
- `docs/CHECKLIST-v519-user-guide-and-ux.md`

### File chỉnh sửa
- [extension/src/shared/constants.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/shared/constants.js) (thêm `STORAGE_KEYS.GUIDE_HINT_DISMISSED`, hằng số path/hash `GUIDE_PAGE_PATH` nếu cần)
- [extension/src/shared/discharge-settings.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/shared/discharge-settings.js) (gộp đọc/lưu `guideHintDismissed` vào `loadPopupLocalPreferences()` + helper subscribe/save)
- [extension/src/shared/ui-helpers.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/shared/ui-helpers.js) (tuỳ chọn: helper thuần chuẩn hóa tìm kiếm tiếng Việt không dấu hoặc tạo URL deep-link nếu dùng chung)
- [extension/src/popup/popup.html](file:///d:/skul9x/VietDuc-extension-main/extension/src/popup/popup.html) (nút `?` header, thanh gợi ý onboarding, 2 link ngữ cảnh)
- [extension/src/popup/popup.css](file:///d:/skul9x/VietDuc-extension-main/extension/src/popup/popup.css) (style Light-Mode-only cho nút `?`, thanh gợi ý, link ngữ cảnh + `[hidden]` rules)
- [extension/src/popup/popup.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/popup/popup.js) (binding optional-safe, `tabs.create` + `runtime.getURL`, lưu/đồng bộ `guideHintDismissed`)
- [extension/scripts/build.mjs](file:///d:/skul9x/VietDuc-extension-main/extension/scripts/build.mjs) (build `guide.js` / `guide.css`, copy `guide.html`, đảm bảo `validateDistBundle()` quét `dist/src/guide/`)
- `extension/dist/` (rebuild qua `npm --prefix extension run build`)

### Bộ test cũ cần kiểm tra / đối soát khi triển khai
- `v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs` (assertions `loadPopupLocalPreferences`, static closure, `form-legend`).
- `v510-phase-04-esbuild-e2e-and-perf-audit.test.mjs` (`totalFilesScanned`, `manifestTargetsChecked`, dist bundle).
- `v517-phase-04-e2e-dist-and-static-audit.test.mjs` (popup layout, Light-Mode-only, budget).
- `v518-phase-04-e2e-dist-and-static-audit.test.mjs` (zero `innerHTML`, zero `classList`, `<= 6` static modules, `< 500 KB`, shared purity).

---

## 6. ƯỚC TÍNH ĐỘ PHỨC TẠP & BƯỚC TIẾP THEO

- **Độ phức tạp:** **Thấp–Trung bình** — không thay đổi API HIS hay logic Service Worker nghiệp vụ; trọng tâm là **Information Architecture**, văn phong hướng dẫn cực dễ hiểu cho bác sĩ, CSS-only mockups, tìm kiếm tiếng Việt không dấu, chế độ in PDF `@media print`, và tích hợp Popup tối giản an toàn.
- **Rủi ro chính cần kiểm soát:**
  - Chiều rộng `.popup-header` `396px` khi đặt thêm nút `?` cạnh `⚙️ Cài đặt` và `origin-chip` dài (`max-width: 112px`).
  - Bảo đảm `guide.html` không dính inline `<script>` / `on*=`, và `guide.js` không dùng `innerHTML`.
  - Đảm bảo `loadPopupLocalPreferences()` tương thích ngược với mọi mock storage trong các test cũ khi chưa có khóa `guideHintDismissed`.
- **Bước tiếp theo:** Anh duyệt Brief này → chạy **`/plan`** để lên kế hoạch triển khai chi tiết theo từng phase cho `v5.19`.
