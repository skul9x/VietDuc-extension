# 💡 BRIEF: Chú thích mã phiếu (P036, P060, P1324, P025, P054) & Tooltip (v5.4)

**Ngày tạo:** 2026-12-03
**Trạng thái:** Ready for `/plan`

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT
Trên giao diện **Floating Widget** và **Extension Popup** (Tab 1 — mục "4 tờ Ra viện / Chuyển tuyến"), các badge trạng thái hiện chỉ hiển thị mã rút gọn (`P036`, `P060`, `P1324`, `P025`, `P054`) để tối ưu không gian panel hẹp. Người dùng mới hoặc nhân viên y tế nhìn vào khó nhớ ngay từng mã tương ứng với tờ phiếu nào, dẫn đến ngại bấm ký hoặc phải đoán.

## 2. GIẢI PHÁP ĐỀ XUẤT
Áp dụng pattern **Progressive Disclosure** kết hợp **Inline Tooltip** theo chuẩn UI/UX cho panel hẹp & hệ thống EHR:

1. **Collapsible Legend (`<details>/<summary>`) ở dưới cùng:**
   - Đặt ở phần đáy của cả **Floating Widget** (`extension/src/content/floating-widget.js`) và **Extension Popup** (`extension/src/popup/popup.html`, `popup.css`, `popup.js`).
   - **Thu gọn mặc định** thành 1 dòng gọn (ví dụ: `ℹ️ Chú thích mã phiếu (P036, P060...)`), không chiếm diện tích và không đẩy nút thao tác chính xuống dưới trên màn hình `720p/768p`.
   - Khi bấm mở ra, hiển thị bảng/danh sách **2 cột**:
     - Cột trái: Mã phiếu kiểu **monospace** (`11px–12px`, đậm/badge nhẹ).
     - Cột phải: Tên đầy đủ tiếng Việt lấy trực tiếp từ `extension/src/shared/constants.js` (single source of truth).
   - **Nhớ trạng thái mở/đóng** của người dùng trong `chrome.storage.local` (thêm key vào `STORAGE_KEYS` trong `constants.js`).

2. **Hover Tooltip (`title`) trên từng badge:**
   - Gắn thuộc tính `title` động cho từng badge (`P036`, `P060`, `P1324`, `P025`, `P054`) từ view-model (`referral-domain.js`), hiển thị rõ: `<Mã> — <Tên phiếu>: <Trạng thái>` (ví dụ: `P036 — Giấy ra viện: Đã ký`).
   - Cho phép người dùng rê chuột xem nhanh ngay tại chỗ mà không cần mở bảng chú thích.

## 3. PHẠM VI MÃ CHÚ THÍCH (5 MÃ TAB 1)
- `P036` — Giấy ra viện
- `P060` — Giấy chứng nhận PT (phẫu thuật)
- `P1324` — Giấy hẹn khám
- `P025` — Đơn thuốc *(chế độ Ra viện)*
- `P054` — Giấy chuyển tuyến *(chế độ Chuyển tuyến)*

*(Không bao gồm `P478`, `P116`, `P123`, `P205` trong phạm vi phiên bản này.)*

## 4. ĐỐI TƯỢNG SỬ DỤNG
- **Primary:** Bác sĩ, điều dưỡng sử dụng extension hàng ngày trên HIS (`10.212.1.100:2320` & `his.vdug.org`).

## 5. TÍNH NĂNG

### 🚀 MVP (Bắt buộc có):
- [ ] Component/markup `<details>` chú thích 5 mã ở dưới cùng **Floating Widget** (Shadow DOM) và **Extension Popup**.
- [ ] Render dữ liệu chú thích từ `constants.js` (không hardcode trùng lặp giữa Popup và Widget).
- [ ] Lưu & khôi phục trạng thái mở/đóng qua `chrome.storage.local` (`STORAGE_KEYS`).
- [ ] Tooltip (`title`) đầy đủ tên phiếu + trạng thái trên từng badge `P036`, `P060`, `P1324`, `P025`, `P054`.
- [ ] CSS compact (monospace code + muted text `11px–12px`), tương thích `[hidden]` và layout `720p/768p`.

### 🎁 Phase sau (Nice-to-have / Backlog):
- [ ] Mở rộng thêm nhóm mã Bìa BA & Hội chẩn (`P478`, `P116`, `P123`, `P205`) nếu người dùng có nhu cầu.

## 6. ƯỚC TÍNH SƠ BỘ & RÀNG BUỘC KỸ THUẬT
- **Độ phức tạp:** 🟢 Đơn giản (UI-only + local storage state, **0 API calls** mới, **0 external dependencies**).
- **Lưu ý kỹ thuật:**
  - Floating Widget chạy trong Shadow DOM (`open`), cần bổ sung style trực tiếp vào `WIDGET_STYLES` trong `floating-widget.js` và giữ `720p/768p` scroll hoạt động mượt.
  - Popup và Widget dùng chung domain/view-model từ `extension/src/shared/` để đồng bộ text & tooltip.

## 7. BƯỚC TIẾP THEO
→ Chạy `/plan` để lên kế hoạch triển khai chi tiết và test verification.
