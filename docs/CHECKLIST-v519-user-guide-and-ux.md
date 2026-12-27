# Checklist QA Thủ Công — v5.19 (Detailed User Guide & UX Optimization)

**Phạm vi kiểm tra:** Hai origin HIS Việt Đức:
- LAN: `http://10.212.1.100:2320` (API: `http://10.212.1.100:2301`)
- Domain: `https://his.vduh.org` (API: `https://api-his.vduh.org`)

**Bản build kiểm tra:** `extension/dist/` (đã build qua `npm --prefix extension run build`).

---

## 1. Bố Cục Header `396px` & Điểm Vào Từ Popup (D1, D2)

Kiểm tra trên **cả** `http://10.212.1.100:2320` và `https://his.vduh.org`:

- [ ] **Header `396px` không cắt chữ / không tràn dòng:**
  - Mở Popup -> kiểm tra hàng `.popup-header` chứa đầy đủ tiêu đề `HIS Phẫu thuật & Chẩn đoán`, `origin-chip` (`LAN` / `VDUH`), nút **`?`** (`#guide-open-btn`), và nút **`⚙️ Cài đặt`** (`#settings-toggle-btn`).
  - Xác nhận không bị cắt chữ, chồng lấn, hoặc xuất hiện thanh cuộn ngang trên Popup `396px`.
- [ ] **Nút `?` trên Header:**
  - Bấm **`?`** -> mở tab mới `chrome-extension://<id>/src/guide/guide.html` (không yêu cầu quyền `"tabs"` mới, không lỗi Console).
  - Xác nhận tab hướng dẫn có thể ghim (Pin Tab) hoặc kéo song song cạnh cửa sổ HIS mà không tự đóng khi click ra ngoài.

---

## 2. Dải Onboarding Lần Đầu (`guideHintDismissed`) (D3)

- [ ] **Luồng bấm `Xem` (từ trạng thái cài mới / xóa key `guideHintDismissed`):**
  - Trong DevTools Popup, xóa key `guideHintDismissed` (hoặc cài mới unpacked `extension/dist/`).
  - Mở lại Popup -> thấy dải 1 dòng **`Mới dùng? Xem hướng dẫn nhanh 2 phút`** kèm nút **`Xem`** và **`×`**, không nháy khi load.
  - Bấm **`Xem`** -> mở tab `src/guide/guide.html#quickstart` và ẩn vĩnh viễn dải thông báo.
  - Đóng & mở lại Popup -> dải thông báo **vẫn ẩn**.
- [ ] **Luồng bấm `×`:**
  - Đặt lại `guideHintDismissed = false` (hoặc xóa key), mở lại Popup -> thấy dải onboarding.
  - Bấm **`×`** -> dải thông báo ẩn ngay và không hiện lại khi mở lại Popup.
  - Xác nhận đồng bộ live qua `chrome.storage.onChanged` nếu có hai Popup cùng mở.

---

## 3. Liên Kết Sâu Theo Ngữ Cảnh (Deep-Link `#hash`) (D2)

- [ ] **Từ `#auth-error-banner`:**
  - Gây trạng thái chưa đăng nhập / hết hạn token để hiện banner lỗi đăng nhập (`#auth-error-banner`).
  - Bấm **`Xem cách khắc phục →`** (`#auth-error-guide-btn`) -> mở tab `src/guide/guide.html#troubleshoot-session`.
  - Xác nhận mục `<details id="troubleshoot-session">` **tự động mở sẵn**, cuộn đến đúng vị trí, có viền highlight ngắn, và TOC tô sáng mục `7. Xử lý lỗi & FAQ`.
- [ ] **Từ `#form-legend`:**
  - Ở đáy Tab 1, mở phần chú giải mã phiếu (`#form-legend`).
  - Bấm **`Xem hướng dẫn đầy đủ & 11 mã phiếu →`** (`#form-legend-guide-btn`) -> mở tab `src/guide/guide.html#form-codes`, cuộn đúng bảng 11 mã phiếu.

---

## 4. Tìm Kiếm Tiếng Việt Không Dấu & Phím Tắt (D4)

- [ ] Gõ lần lượt các từ khóa không dấu vào ô tìm kiếm (`#guide-search-input`):
  - `"bom xi mang"` -> lọc đúng nội dung CBM Bơm xi măng ở Tab 2.
  - `"cho c1"` -> lọc đúng các mục liên quan chờ ký số C1 (P036/P060/P205).
  - `"p036"` -> lọc đúng Giấy ra viện (`P036`) trong bảng 11 mã phiếu và hướng dẫn Tab 1.
  - `"mat phien"` -> tự mở `<details>` FAQ liên quan mất phiên đăng nhập.
  - `"f5"` -> lọc đúng hướng dẫn tải lại trang `F5` để bắt token mới.
- [ ] **Phím tắt bàn phím:**
  - Bấm **`/`** (khi đang ở ngoài ô nhập liệu) -> focus tự chuyển vào `#guide-search-input`.
  - Bấm **`Esc`** khi đang có từ khóa -> xóa từ khóa và hiện lại toàn bộ nội dung.
- [ ] **Trạng thái rỗng (Empty State):**
  - Gõ từ khóa không tồn tại (ví dụ `"zzzzkhongco"`) -> hiện thông báo `Không tìm thấy nội dung phù hợp` và nút **`Xóa bộ lọc`**.
  - Bấm **`Xóa bộ lọc`** -> khôi phục lại đầy đủ 7 mục và trạng thái đóng/mở `<details>` trước khi tìm.

---

## 5. Mục Lục Sticky (Scroll-Spy), Responsive, Mockup & Bảng 11 Mã Phiếu (D4)

- [ ] **Scroll-spy TOC (màn hình rộng `>= 900px`):**
  - Cuộn từ mục 1 đến mục 7 -> link tương ứng bên trái nhận `aria-current="location"` và đổi màu nổi bật chính xác.
- [ ] **Responsive `<select>` (màn hình hẹp `< 900px`):**
  - Thu nhỏ cửa sổ Chrome xuống `< 900px` -> sidebar TOC chuyển thành menu `<select>` (`#guide-mobile-toc`).
  - Chọn một mục từ `<select>` -> cuộn đúng đến mục đó.
- [ ] **Mockup thuần HTML/CSS & Bảng 11 mã phiếu:**
  - Kiểm tra mockup Popup và mockup Conflict Modal (3 lựa chọn) hiển thị sắc nét ở Light Mode, không vỡ bố cục, không phụ thuộc ảnh ngoài.
  - Đối chiếu bảng `#form-codes` hiển thị đầy đủ **11 mã phiếu**: `P114`, `P478`, `P116`, `P123`, `P036`, `P060`, `P1324`, `P025`, `P054`, `P205`, `P088`.
- [ ] **Light-Mode nhất quán:**
  - Bật Dark Mode trên OS/DevTools -> cả Popup lẫn `guide.html` giữ nguyên nền sáng Light Mode sạch sẽ, độ tương phản tốt.

---

## 6. In / Lưu PDF (`A4` & Tự Mở/Khôi Phục `<details>`) (D4)

- [ ] Bấm nút **`In / Lưu PDF`** (`#guide-print-btn`) trên thanh topbar (hoặc nhấn `Ctrl+P`).
- [ ] Trong cửa sổ Print Preview của Chrome:
  - Khổ giấy mặc định **`A4`**, lề gọn gàng.
  - Thanh topbar dính, ô tìm kiếm, nút in, sidebar TOC bị **ẩn**.
  - **Toàn bộ** các mục FAQ `<details>` (kể cả mục trước đó đang đóng) đều được **mở rộng đầy đủ nội dung** trong bản xem trước / PDF.
  - Các card, bảng và tiêu đề không bị cắt đôi xấu xí giữa hai trang.
- [ ] Đóng cửa sổ Print Preview (Cancel hoặc Save PDF) -> các mục `<details>` trước đó đang đóng được **khôi phục lại trạng thái đóng**.

---

## 7. Ký Xác Nhận QA

| Origin | Người kiểm tra | Ngày | Kết quả | Ghi chú |
|---|---|---|---|---|
| `http://10.212.1.100:2320` | | | ⬜ Pass / ⬜ Fail | |
| `https://his.vduh.org` | | | ⬜ Pass / ⬜ Fail | |
