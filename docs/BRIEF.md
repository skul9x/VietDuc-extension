# 💡 BRIEF: HIS Surgery & Diagnosis Quick-View Chrome Extension

**Ngày tạo:** 2026-11-25
**Trạng thái:** Brainstorm hoàn tất — Đã chốt UX & Scope, sẵn sàng sang `/plan`

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

Khi xem hồ sơ bệnh nhân nội trú trên hệ thống HIS (`http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`), để xem nhanh **Chẩn đoán phẫu thuật** và **Tên phẫu thuật** chi tiết, người dùng phải:
1. Mở tab/mục Phiếu in → tìm đúng **PT12 - Phiếu Phẫu thuật (`P114`)**.
2. Chờ tải file PDF (`phieu_phau_thuat09.04.pdf`) để đọc hoặc copy thủ công từng dòng từ trình xem PDF.

Thao tác này mất nhiều bước, chậm khi xử lý nhiều bệnh nhân liên tục, và khó copy nhanh văn bản chuẩn xác.

---

## 2. GIẢI PHÁP ĐỀ XUẤT

Xây dựng một **Chrome Extension (Manifest V3)** tích hợp trực tiếp **nút nổi (Floating Button)** ngay trên giao diện trang chi tiết bệnh nhân HIS. Khi người dùng truy cập vào một bệnh nhân và bấm vào nút nổi:
- Extension tự động nhận diện `nbDotDieuTriId` từ URL hiện tại (ví dụ: `571534`).
- Gọi API HIS để lấy **phiếu phẫu thuật mới nhất** (`phieu_phau_thuat` / `P114`).
- Tải file XML của phiếu đó, parse JSON từ thẻ `<duLieuKy>`, và bật card kết quả nổi ngay tại chỗ hiển thị 2 thông tin chính:
  1. **Chẩn đoán (`chanDoan`):** ví dụ `Trượt đốt sống L5S1`
  2. **Tên phẫu thuật (`tenDichVu` đã bỏ tiền tố `[...]`):** ví dụ `Cố định cột sống và hàn khớp liên thân đốt cột sống thắt lưng - cùng đường sau qua lỗ liên hợp (TLIF)`
- Kèm nút **Copy nhanh** từng dòng hoặc copy cả hai chỉ với 1 click.

---

## 3. ĐỐI TƯỢNG SỬ DỤNG

- **Primary:** Bác sĩ, điều dưỡng, nhân viên hành chính sử dụng hệ thống HIS nội bộ (`10.212.1.100:2320`) cần tra cứu và copy nhanh chẩn đoán + tên phẫu thuật mới nhất của bệnh nhân ngay trong lúc xem hồ sơ.

---

## 4. CƠ SỞ KỸ THUẬT & BEST PRACTICES (ĐÃ XÁC MINH)

### 4.1. Luồng dữ liệu API HIS (đã kiểm chứng thực tế)
1. **Nhận diện bệnh nhân từ URL SPA:**
   - Pattern: `http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{nbDotDieuTriId}`
2. **Bước 1 — Lấy danh sách phiếu in & chọn phiếu phẫu thuật mới nhất:**
   - `GET http://10.212.1.100:2301/api/his/v1/nb-dot-dieu-tri/phieu-in/{nbDotDieuTriId}`
   - Lọc item có `maBaoCao === "phieu_phau_thuat"` (hoặc `maPhieu === "P114"`).
   - Trong `dsSoPhieu[]`, sắp xếp theo `thoiGianThucHien` giảm dần để lấy **phiếu mới nhất**.
   - Lấy đường dẫn XML từ `dsDuongDan[0]` (fallback: `dsChuKy[0].fileSauKy` hoặc `dsChuKy[0].fileTruocKy`).
   - *Fallback phụ:* Nếu chưa có file XML, lấy tên phẫu thuật từ trường `ten2` trong `dsSoPhieu`.
3. **Bước 2 — Tải XML và parse JSON trong `<duLieuKy>`:**
   - `GET http://10.212.1.100:2301/api/his/v1/files/{xmlPath}`
   - Parse XML lấy nội dung thẻ `<duLieuKy>`, sau đó `JSON.parse(...)`:
     - `chanDoan` → `"Trượt đốt sống L5S1"`
     - `tenDichVu` → `"[VD2.T]Cố định cột sống và hàn khớp liên thân đốt cột sống thắt lưng - cùng đường sau qua lỗ liên hợp (TLIF)"`
     - Làm sạch mã tiền tố `[...]` bằng regex `/^\[[^\]]+\]\s*/` để hiển thị `"Cố định cột sống và hàn khớp liên thân đốt cột sống thắt lưng - cùng đường sau qua lỗ liên hợp (TLIF)"`.

### 4.2. Best Practices cho Chrome Extension Manifest V3
1. **Kiến trúc Service Worker + Content Script (MV3):**
   - **Service Worker (`background.js`):** Event-driven, không lưu state bằng biến toàn cục JS (tránh mất state khi worker idle ~30s). Đăng ký toàn bộ listener (`chrome.webRequest`, `chrome.runtime.onMessage`, `chrome.tabs.onUpdated`) đồng bộ ở top-level.
   - **Lưu trữ phiên (`chrome.storage.session`):** Lưu `Bearer token` trong RAM phiên làm việc.
2. **Bắt `Authorization: Bearer ...` tự động:**
   - Dùng `chrome.webRequest.onSendHeaders` trong Service Worker lắng nghe request tới `http://10.212.1.100:2301/api/*` để thụ động bắt token mới nhất mà HIS SPA gửi đi. Không phụ thuộc vào cách SPA lưu token và tự cập nhật khi token refresh.
3. **Vượt qua CORS từ Background Service Worker:**
   - Content script không gọi trực tiếp `:2301` để tránh CORS với `:2320`; thay vào đó gửi message tới Service Worker thực hiện `fetch()` với `host_permissions` khai báo tối thiểu (`http://10.212.1.100:2320/*`, `http://10.212.1.100:2301/*`), không dùng `<all_urls>`.
4. **Nút nổi trên trang HIS với Shadow DOM & theo dõi SPA Navigation:**
   - Mount nút nổi và card kết quả vào **Shadow DOM** (`attachShadow({ mode: 'open' })`) với CSS reset (`all: initial`) để cô lập hoàn toàn giao diện widget khỏi CSS của trang HIS.
   - Theo dõi thay đổi route của SPA (qua `chrome.tabs.onUpdated` / `popstate` / URL observer) để:
     - Chỉ hiện nút nổi khi URL khớp trang chi tiết bệnh nhân (`/chi-tiet-nguoi-benh-noi-tru/{id}`).
     - Tự động reset/xóa kết quả cũ khi chuyển sang bệnh nhân khác.
5. **Xử lý Copy Clipboard trên môi trường HTTP nội bộ (`http://10.212.1.100:2320`):**
   - Vì HIS chạy trên `http://` (không phải `https://`), `navigator.clipboard.writeText()` có thể bị trình duyệt chặn trong ngữ cảnh trang web thường (`isSecureContext === false`).
   - Best practice: Trong sự kiện `click` của người dùng, ưu tiên thử `navigator.clipboard.writeText()` nếu khả dụng, và **fallback an toàn** sang `textarea` ẩn + `document.execCommand('copy')` (hoạt động ổn định trên cả `http://` nội bộ trong user gesture), hoặc copy qua Offscreen Document (`chrome.offscreen` với reason `CLIPBOARD`).
6. **Không dùng Remote Code (MV3 Compliance):**
   - Toàn bộ JS/CSS đóng gói local trong extension (dùng Vanilla JS chuẩn để cài đặt nhanh qua `Load unpacked`, không cần server/build phức tạp).

---

## 5. PHẠM VI TÍNH NĂNG

### 🚀 MVP (Bắt buộc có):
- [ ] **Nút nổi (Floating Button)** gắn cố định ở góc màn hình (có Shadow DOM cô lập CSS), chỉ hiển thị khi đang ở trang chi tiết bệnh nhân HIS.
- [ ] **Tự động bắt `Bearer token`** qua `chrome.webRequest.onSendHeaders` và lưu vào `chrome.storage.session`.
- [ ] **Bấm nút → Lấy phiếu phẫu thuật mới nhất:**
  - Lấy `nbDotDieuTriId` từ URL hiện tại.
  - Gọi API `phieu-in` → chọn phiếu `phieu_phau_thuat` (`P114`) có `thoiGianThucHien` mới nhất → tải XML → parse `<duLieuKy>`.
- [ ] **Card kết quả nổi** ngay cạnh nút bấm hiển thị 2 dòng chính:
  - `chanDoan`: `Trượt đốt sống L5S1`
  - `tenDichVu` (đã bỏ `[VD2.T]`): `Cố định cột sống và hàn khớp liên thân đốt cột sống thắt lưng - cùng đường sau qua lỗ liên hợp (TLIF)`
- [ ] **Nút Copy nhanh** bên cạnh từng dòng (hỗ trợ chạy mượt trên HTTP nội bộ) kèm phản hồi trực quan (`Đã copy`).
- [ ] **Tự reset trạng thái** khi chuyển sang bệnh nhân khác trong SPA và xử lý lỗi rõ ràng (chưa có phiếu PT, chưa bắt được token → nhắc F5 trang, token hết hạn `401`).

### 🎁 Phase 2 (Làm sau):
- [ ] Cho phép kéo thả (drag) vị trí nút nổi và nhớ vị trí bằng `chrome.storage.local`.
- [ ] Thêm tùy chọn Copy cả 2 dòng theo mẫu tuỳ chỉnh hoặc mở rộng xem thêm thông tin phụ (`thoiGianThucHien`, `tenPtv1`, `cdSauPt`).
- [ ] Nút mở nhanh danh sách nếu muốn xem lại các phiếu phẫu thuật cũ hơn (ngoài phiếu mới nhất).

### 💭 Backlog (Cân nhắc):
- [ ] Fallback đọc text trực tiếp từ PDF (`phieu_phau_thuat09.04.pdf`) nếu phiếu chưa có XML.
- [ ] Đóng gói ZIP/CRX phân phối nội bộ cho nhiều máy tại khoa.

---

## 6. ƯỚC TÍNH SƠ BỘ & RỦI RO

- **Độ phức tạp:** 🟢 **Đơn giản** (MVP khoảng 4–5 file JS/CSS/JSON thuần, không cần backend riêng).
- **Rủi ro cần lưu ý:**
  - *Cài extension khi đã mở sẵn tab HIS:* Nếu chưa có request API nào phát sinh sau khi cài, token chưa có trong `chrome.storage.session` → hiển thị thông báo rõ: *"Vui lòng tải lại (F5) trang HIS 1 lần để kích hoạt"*.
  - *HIS SPA đổi đường dẫn bệnh nhân khác (ngoài `/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`):* Cần dễ dàng mở rộng danh sách regex URL trong file config.
  - *Bệnh nhân chưa có phiếu phẫu thuật hoặc phiếu chưa ký:* Cần fallback hợp lý (`fileTruocKy` hoặc `ten2`) và báo trạng thái rõ ràng thay vì im lặng.

---

## 7. BƯỚC TIẾP THEO

→ Chạy `/plan` để thiết kế chi tiết cấu trúc thư mục extension, `manifest.json`, luồng message giữa Content Script ↔ Service Worker, và task list implement.
