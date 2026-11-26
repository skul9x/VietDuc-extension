# 💡 BRIEF: Floating Speed Dial dọc ở góc dưới-trái (Bottom-Left Collapsible Launcher)

**Ngày tạo:** 2026-11-27  
**Phiên bản:** v4.1 (cải tiến UI cho [floating-widget.js](../extension/src/content/floating-widget.js))  
**Trạng thái:** Brainstorm hoàn tất — Đã chốt UX & Best Practices, sẵn sàng sang `/plan`

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

Hiện tại trong [floating-widget.js](../extension/src/content/floating-widget.js), 3 nút nổi (`.fab-referral-btn` *Tạo & Ký Chuyển tuyến*, `.fab-cover-btn` *Gán ký Tờ bìa*, `.fab-btn` *PT mới nhất*) nằm trải ngang cố định ở góc dưới-phải (`bottom: 24px; right: 24px`), chiếm diện tích ngang lớn trên màn hình hồ sơ bệnh nhân HIS và dễ che các thao tác góc phải phía dưới.

Người dùng cần giao diện gọn tối đa khi chưa thao tác, nhưng vẫn truy cập nhanh đủ 3 nút khi cần.

---

## 2. GIẢI PHÁP ĐỀ XUẤT & USER FLOW (PHƯƠNG ÁN A — SPEED DIAL DỌC)

Chuyển cụm Floating Widget sang **góc dưới cùng bên tay trái** (`bottom-left`) theo mẫu **Vertical FAB Speed Dial**:

1. **Trạng thái mặc định (Collapsed):**
   - Mỗi lần vào trang chi tiết bệnh nhân (hoặc chuyển sang bệnh nhân mới qua SPA), widget **luôn thu gọn thành 1 icon tròn nhỏ** (`44px–48px`) ở góc dưới-trái (`bottom: 20px–24px; left: 20px–24px`).
   - Hover chỉ hiển thị tooltip (`title`, ví dụ `"Mở công cụ HIS"`), **tuyệt đối không tự bung khi hover** để tránh vướng chuột khi bác sĩ thao tác.

2. **Mở Speed Dial (Expanded):**
   - Khi người dùng **click** vào icon launcher → bung **xếp dọc lên trên** (thẳng hàng mép trái) 3 nút pill giữ nguyên nhãn & màu phân biệt như hiện tại:
     - `Tạo & Ký Chuyển tuyến` (`.fab-referral-btn`, `#0f766e`)
     - `Gán ký Tờ bìa` (`.fab-cover-btn`, `#4f46e5`)
     - `PT mới nhất` (`.fab-btn`, `#0284c7`)
   - Icon launcher chuyển sang trạng thái đang mở (biến đổi thành `✕` / xoay icon rõ ràng) để báo hiệu bấm lại là thu gọn.

3. **Hành vi sau khi bấm action & Thu gọn:**
   - Khi người dùng bấm 1 trong 3 nút action, **3 nút vẫn giữ mở** để có thể thao tác liên tiếp nhiều nghiệp vụ (ví dụ: bấm *Gán ký Tờ bìa* rồi bấm tiếp *Tạo & Ký Chuyển tuyến*), chỉ thu gọn khi người dùng tự bấm lại nút launcher (hoặc nhấn `Escape` bên trong widget).
   - **Quan trọng với HIS AntD Modal:** Nếu xử lý phím `Escape` để thu gọn Speed Dial/Card, phải gọi `event.stopPropagation()` trong Shadow DOM để phím `Escape` không nổi bọt lên làm đóng modal `Thông tin ra viện` của HIS.

4. **Vị trí thẻ chi tiết (`.card`):**
   - Khi bấm *PT mới nhất*, *Gán ký Tờ bìa*, hoặc *Tạo & Ký Chuyển tuyến*, thẻ chi tiết `.card` (`width: 376px`, `max-width: calc(100vw - 48px)`) mở ra ngay tại **góc dưới-trái**, mọc lên từ cụm nút (`align-items: flex-start`), vẫn giữ nút đóng `×` trên header để thu gọn riêng `.card`.

---

## 3. ĐỐI TƯỢNG SỬ DỤNG

- **Primary:** Bác sĩ, điều dưỡng thao tác trên trang chi tiết người bệnh nội trú HIS (`http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`).

---

## 4. BEST PRACTICES ĐÃ ÁP DỤNG (TỪ RESEARCH)

| Hạng mục | Best Practice áp dụng |
|---|---|
| **Intent & Trigger** | Click/Tap để mở Speed Dial, không mở theo hover; hover chỉ hiện tooltip ngắn. |
| **Hướng bung an toàn** | Neo `bottom-left`, menu 3 nút xếp dọc lên trên và `.card` căn `flex-start` để không bao giờ tràn mép trái/dưới viewport. |
| **Target & Visual Affordance** | Launcher tròn `44px–48px`; icon morph/đổi sang `✕` khi mở; giữ nguyên nhãn chữ trên cả 3 nút con (không dùng icon trần gây nhầm 3 nghiệp vụ). |
| **Motion & `prefers-reduced-motion`** | Transition mượt `180ms–220ms` (`cubic-bezier(0.4, 0, 0.2, 1)`), stagger nhẹ ~30ms giữa 3 nút; tắt animation translate/scale khi `prefers-reduced-motion: reduce`. |
| **Accessibility (WAI-ARIA)** | Launcher gắn `aria-expanded`, `aria-controls`, `aria-label`; danh sách nút con gắn `role="menu"` / `role="menuitem"` hoặc container ngữ nghĩa rõ ràng; hỗ trợ `Escape` nội bộ không leak ra host page. |
| **Isolation & Regression Safety** | Giữ nguyên `#his-surgery-helper-root` Shadow DOM (`all: initial !important`), `.textContent` XSS safety, và giữ nguyên class/API các nút (`.fab-btn`, `.fab-cover-btn`, `.fab-referral-btn`, `.card`) để không vỡ logic `content-main.js` và test suite. |

---

## 5. PHẠM VI TÍNH NĂNG

### 🚀 MVP (Bắt buộc có):
- [ ] Chuyển neo `:host` sang góc dưới-trái (`bottom` + `left`) và căn `.widget-shell` theo `align-items: flex-start`.
- [ ] Thêm nút launcher nhỏ gọn (`.fab-launcher-btn`) ở đáy góc dưới-trái với trạng thái thu gọn/mở rõ ràng (`aria-expanded`, icon morph/close `✕`).
- [ ] Chuyển `.fab-bar` thành stack dọc (`flex-direction: column; align-items: flex-start`), ẩn mặc định khi thu gọn và bung lên trên khi bấm launcher.
- [ ] Luôn reset về trạng thái thu gọn mỗi khi mở trang bệnh nhân hoặc đổi `patientId` trong `setPatientId()` / `hide()`.
- [ ] Giữ nguyên trạng thái mở sau khi bấm các nút action cho đến khi người dùng chủ động bấm thu gọn.
- [ ] Hỗ trợ transition mượt + `@media (prefers-reduced-motion: reduce)` + phím `Escape` thu gọn an toàn (có `stopPropagation()`).
- [ ] Cập nhật/bổ sung unit & integration tests cho hành vi thu gọn/mở Speed Dial, reset theo bệnh nhân, và giữ nguyên các flow P114 / Tờ bìa / Chuyển tuyến.

### 🎁 Backlog (Cân nhắc sau nếu cần):
- [ ] Kiểm tra thực tế trên HIS xem `.card` khi mở ở `bottom-left` có đè menu trái hay thanh footer nào không; nếu cần có thể thêm nút chuyển góc trái/phải hoặc cho phép kéo vị trí.

---

## 6. ƯỚC TÍNH SƠ BỘ

- **Độ phức tạp:** Thấp – Trung bình (thay đổi tập trung ở UI/CSS/state trong [floating-widget.js](../extension/src/content/floating-widget.js) và test UI liên quan; không đụng tới API background hay domain logic).
- **Rủi ro:**
  - Cần kiểm tra kỹ trong môi trường test Node stub (nơi DOM mock có thể đơn giản hơn Chrome thật, ví dụ `classList`, `setAttribute`, `hidden`, `stopPropagation`).
  - Cần kiểm tra trực quan trên màn hình HIS thật (`10.212.1.100:2320`) để chắc chắn góc dưới-trái không che thanh điều hướng hoặc nút thao tác quan trọng của HIS.

---

## 7. BƯỚC TIẾP THEO

→ Chạy `/plan` để lập kế hoạch triển khai chi tiết và kiểm thử.
