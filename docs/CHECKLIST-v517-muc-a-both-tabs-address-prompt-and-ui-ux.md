# Checklist QA Thủ Công — v5.17 (Dual-Tab Mục A [HC], 63-Province Address Prompt & Light-Mode UI/UX)

**Phạm vi kiểm tra:** Hai origin HIS Việt Đức:
- LAN: `http://10.212.1.100:2320` (API: `http://10.212.1.100:2301`)
- Domain: `https://his.vduh.org` (API: `https://api-his.vduh.org`)

**Bản build kiểm tra:** `extension/dist/` (đã build qua `npm --prefix extension run build`).

---

## 1. Dual-Tab Mục A [HC] (P123) — Single-Instance Reparenting (D1)

Kiểm tra trên **cả** `http://10.212.1.100:2320` và `https://his.vduh.org`:

- [ ] **Vị trí trên Tab 1 (`Ra viện + Chuyển tuyến`):**
  - Mở hồ sơ nội trú (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`).
  - Xác nhận card **Mục A [HC]** hiển thị ngay bên dưới card **Bìa BA & Mục B [HC]** (`#cover-sheet-section`), **không** nằm bên trong `#cover-sheet-section`.
  - Mở DevTools Network của Popup/SW: xác nhận mở Tab 1 **không** gọi thêm HTTP request trùng lặp cho Mục A (tái sử dụng `payload.mucA` từ `GET_COVER_SHEET_STATUS`).
- [ ] **Chỉnh sửa nháp & giữ trạng thái khi chuyển tab:**
  - Nhập/sửa nội dung trong ô **Ngoại khoa** hoặc **Lý do vào viện** ở Tab 1.
  - Chuyển sang Tab 2 (`Làm Hội chẩn`): xác nhận cùng một card Mục A được chuyển sang giữa **Hội chẩn thông qua mổ** và **Trích biên bản (P205)**, giữ nguyên **text nháp**, **focus/con trỏ**, và **override** không bị mất hay nhấp nháy.
  - Chuyển ngược lại Tab 1: trạng thái vẫn giữ nguyên 100%.
- [ ] **Chạy `Làm mục A`:**
  - Bấm `Làm mục A` trên Tab 1 hoặc Tab 2 -> nút hiển thị `aria-busy` / disabled rõ ràng.
  - Khi hoàn tất (hoặc mở hồ sơ có Mục A đã ký): xác nhận card tự thu gọn theo style `.is-signed-compact` gọn gàng, badge chuyển sang `✓ Đã ký`, và cập nhật đồng bộ trên cả 2 tab.
- [ ] **Route phòng khám (`clinic_consultation` — `/kham-benh/...`):**
  - Mở một trang khám bệnh `/kham-benh/{phongId}/{dvKhamId}/{nbDotDieuTriId}`.
  - Xác nhận popup tự mở Tab 2, **ẩn** card Mục A [HC] hoàn toàn, và phát sinh **0** inpatient RPCs.

---

## 2. Prompt Tra Cứu Địa Chỉ 63 Tỉnh Thành Cũ Trước 2025 (D2)

Kiểm tra trên **cả** `http://10.212.1.100:2320` và `https://his.vduh.org`:

- [ ] Nút copy địa chỉ hiển thị đúng nhãn **`Copy prompt`** ở trạng thái chờ.
- [ ] Khi không có địa chỉ bệnh nhân: nút bị `disabled` và hiển thị rõ ràng, không nhấn được.
- [ ] Khi có địa chỉ bệnh nhân:
  - Bấm **`Copy prompt`** -> nút chuyển sang trạng thái đã copy (`✓ Đã copy!`) trong ~1500ms rồi tự quay về **`Copy prompt`**.
  - Paste vào Notepad/Chat -> nội dung khớp nguyên văn:
    ```text
    Tra cứu online địa chỉ dưới đây trước sáp nhập năm 2025 thuộc tỉnh/thành phố nào trong hệ thống 63 tỉnh thành cũ. Chỉ trả lời tên tỉnh/thành phố cũ, đối chiếu nguồn chính thức, không suy đoán. Địa chỉ: {địa chỉ đã chuẩn hóa khoảng trắng}
    ```
- [ ] Bôi đen trực tiếp dòng địa chỉ `#patient-address-value` và nhấn `Ctrl+C` -> vẫn copy **địa chỉ thô** bình thường (`user-select: text`).

---

## 3. Light-Mode Clinical UI/UX Overhaul (D3)

Kiểm tra trên **cả** `http://10.212.1.100:2320` và `https://his.vduh.org`:

- [ ] **Light-Mode-only:** Dù hệ điều hành bật Dark Mode, Popup và Conflict Modal vẫn giữ giao diện **Light-Mode** sáng, độ tương phản chữ cao (`>= 4.5:1`), không có vùng nền tối hoặc chữ mờ khó đọc.
- [ ] **Sticky Chrome & Cuộn độc lập (`396×580px`):**
  - Cuộn xuống cuối Tab 1, Tab 2, và màn **Cài đặt**: phần đầu (Header, `origin-chip`, cảnh báo auth nếu có, Địa chỉ bệnh nhân, thanh Tabs) **đứng yên** (pinned), chỉ vùng nội dung bên dưới cuộn.
  - Khi focus bằng `Tab` vào các nút/input gần mép trên/dưới, control không bị che khuất bởi Sticky Chrome.
- [ ] **Nút & Badge trực quan:**
  - Nút **`Làm mục A`** (và các nút chính khác) khi bị `disabled` vẫn đọc rõ chữ, không bị mờ đến mức khó phân biệt.
  - Các badge hiển thị đúng ký hiệu non-color-only (`✓` đã ký / xanh, `•` chờ / vàng, `!` lỗi hoặc thiếu / đỏ) và hiện **tooltip tiếng Việt** khi rê chuột vào.
- [ ] **Pre-op Stepper (`1 → 2 → 3`):**
  - Trên Tab 2, 3 bước Pre-op hiển thị rõ badge số `1`, `2`, `3` trước nhãn nút, không bị cắt chữ hoặc tràn khung.
  - Khối **CBM Bơm xi măng** vẫn tách biệt trực quan rõ ràng với ghi chú bên dưới.
- [ ] **Settings Dirty Indicator:**
  - Mở **Cài đặt** -> thay đổi một bác sĩ trong picker -> nút lưu đổi sang trạng thái **`Lưu cài đặt •`** (highlight dirty).
  - Bấm lưu -> trạng thái dirty (`•`) biến mất sạch sẽ.
  - Nếu đổi lại về giá trị ban đầu trước khi lưu -> trạng thái dirty cũng tự tắt.

---

## 4. Điều Hướng Bàn Phím & Conflict Modal

- [ ] **Keyboard-only navigation trong Popup:**
  - Di chuyển bằng `Tab` / `Shift+Tab` qua toàn bộ control: vòng `:focus-visible` rõ nét.
  - Khi focus ở thanh tab: `ArrowLeft` / `ArrowRight` / `Home` / `End` chuyển tab đúng chuẩn WAI-ARIA.
  - Trong màn Cài đặt, nhấn `Esc` đóng panel cài đặt.
- [ ] **Conflict Modal (`discharge-conflict-modal.js` trên trang HIS):**
  - Khi mở modal xác nhận ghi đè trên form ra viện:
    - Nút **`×`** nằm ở góc trên bên phải, đóng modal sạch sẽ (tương đương Hủy).
    - Nút phá hủy **`Ghi đè tất cả`** được tách rõ sang **bên trái**, tách biệt trực quan khỏi nhóm nút `Hủy` / `Chỉ điền ô trống`.
    - Nhấn `Tab` / `Shift+Tab` liên tục: focus bị giữ (focus trap) vòng quanh trong modal `[×, Ghi đè tất cả, Hủy, Chỉ điền ô trống]`, không thoát ra nền HIS phía sau.
    - Nhấn `Esc` đóng modal.

---

## 5. Ký Xác Nhận QA

| Origin | Người kiểm tra | Ngày | Kết quả | Ghi chú |
|---|---|---|---|---|
| `http://10.212.1.100:2320` | | | ⬜ Pass / ⬜ Fail | |
| `https://his.vduh.org` | | | ⬜ Pass / ⬜ Fail | |
