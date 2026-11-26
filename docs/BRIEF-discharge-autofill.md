# 💡 BRIEF: Tự động điền Thông tin ra viện (Discharge Auto-Fill & UX Upgrade)

**Ngày tạo:** 2026-11-26  
**Phiên bản:** v2.0 (mở rộng từ [docs/BRIEF.md](./BRIEF.md))  
**Trạng thái:** Đã kiểm chứng DOM thực tế trên HIS (`582732`) — Sẵn sàng sang `/plan`

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

Sau khi đã lấy được **Chẩn đoán sau phẫu thuật** (`chanDoan`) và **Tên phẫu thuật** (`tenDichVu`) từ Phiếu phẫu thuật (P114), bác sĩ vẫn phải mở cửa sổ **Thông tin ra viện** trên HIS và copy/gõ thủ công rất nhiều trường lặp đi lặp lại (chẩn đoán mô tả chi tiết, phương pháp điều trị, diễn biến lâm sàng theo mẫu, lời dặn, chế độ tiếp theo, tình trạng ra viện, kết quả điều trị, phòng/loại hẹn khám, trưởng khoa/thủ trưởng trong mục *Thông tin khác*), rất tốn thời gian và dễ sai sót hoặc chọn nhầm bác sĩ trùng tên (`VD01207 - Vũ Văn Cường` vs `VD01772 - Vũ Văn Cường (B)`).

---

## 2. GIẢI PHÁP ĐỀ XUẤT & LUỒNG NGƯỜI DÙNG (USER FLOW)

1. Người dùng mở trang chi tiết bệnh nhân trên HIS (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`) và tự mở modal **Thông tin ra viện** trên giao diện web.
2. Tại **Toolbar Popup** (`Lấy thông tin PT`) hoặc **Floating Widget** (`PT mới nhất`) ngay trên trang web:
   - Bấm **`Lấy thông tin PT`** / **`PT mới nhất`** để tải và kiểm tra trước `Chẩn đoán sau phẫu thuật` + `Tên phẫu thuật`.
   - Chọn nhanh chế độ triệu chứng **`[Lưng | Cổ]`** ngay bên cạnh nút điền (mặc định theo Setting là **Lưng**).
   - Bấm **`Điền thông tin ra viện`**.
3. Extension thực hiện **DOM Auto-fill** trực tiếp lên modal **Thông tin ra viện** đang mở (bác sĩ kiểm tra trực quan rồi tự bấm **Lưu** trên HIS):
   - Nếu modal chưa mở → báo nhắc *"Vui lòng mở cửa sổ Thông tin ra viện trước khi điền"*.
   - Nếu thiếu `Chẩn đoán sau phẫu thuật` (`chanDoan = null`, chưa ký XML) → **dừng hoàn toàn và báo lỗi rõ ràng, không điền bất kỳ ô nào** (tránh hồ sơ bị điền dở).
   - **Chỉ khi bấm nút điền**, nếu phát hiện bất kỳ ô mục tiêu nào đã có dữ liệu sẵn → hiển thị hộp thoại xác nhận ngay trên màn hình HIS (Shadow DOM) với 2 lựa chọn:
     - **Chỉ điền vào ô đang trống**
     - **Ghi đè tất cả**
     - *(kèm nút Hủy)*

---

## 3. BẢNG MAPPING 13 TRƯỜNG CẦN TỰ ĐIỀN (ĐỐI CHIẾU `Flows/Thong-tin-ra-vien` & DOM THỰC TẾ TRÊN HIS)

*(Lưu ý nhận diện modal: HIS giữ đồng thời nhiều `.ant-modal-wrap` trong DOM, kể cả modal **"Kết thúc điều trị"** mở từ nút ở thanh đáy. Modal cần điền là modal mở từ biểu tượng bút chì ở mục **"Thông tin ra viện"** trên tab "Thông tin chung": tìm `.ant-modal-wrap` đang hiển thị (`getComputedStyle(el).display !== 'none'`) có `.ant-modal-title` khớp `"Thông tin ra viện"`.)*

### 3.1. Trường động từ Phiếu Phẫu Thuật (P114 mới nhất theo `thoiGianThucHien`)
*(Chuẩn hóa `chanDoan` về 1 dòng sạch, bỏ khoảng trắng/xuống dòng thừa trước khi điền)*

| # | Trường trên UI HIS | Loại control thực tế (DOM) | Giá trị điền | Định dạng |
|---|---|---|---|---|
| 1 | **Chẩn đoán ra viện (mô tả chi tiết)** | AntD `<textarea class="ant-input input_custom">` | `{chanDoan}` | Text thường |
| 2 | **Phương pháp điều trị\*** | `<div contenteditable="true" class="... input_custom">` | `{tenDichVu}` (đã bỏ `[code]`) | Text thường |
| 3 | **Quá trình bệnh lý và diễn biến lâm sàng** | `<div contenteditable="true" class="... input_custom">` | Xem 2 mẫu **Lưng / Cổ** bên dưới | **In đậm toàn bộ** (`<b>` / `font-weight: bolder`) |
| 4 | **Tóm tắt kết quả CLS** | `<div contenteditable="true" class="... input_custom">` | `{chanDoan}` | Text thường |

**2 mẫu câu `Quá trình bệnh lý và diễn biến lâm sàng`:**
- **Trường hợp `Lưng` (mặc định):**  
  `bệnh nhân vào viện vì đau cột sống thắt lưng nhiều được chẩn đoán: {chanDoan}, đã phẫu thuật. sau mổ bệnh nhân tỉnh, huyết động ổn, tim đều, phổi rõ, bụng mềm, vết mổ khô, đỡ đau lưng`
- **Trường hợp `Cổ`:**  
  `bệnh nhân vào viện vì đau cột sống cổ nhiều được chẩn đoán: {chanDoan}, đã phẫu thuật. sau mổ bệnh nhân tỉnh, huyết động ổn, tim đều, phổi rõ, bụng mềm, vết mổ khô, đỡ đau cổ`

### 3.2. Trường cố định
| # | Trường trên UI HIS | Loại control thực tế (DOM) | Giá trị điền | Định dạng / Thao tác |
|---|---|---|---|---|
| 5 | **Lời dặn bác sĩ** | AntD AutoComplete bọc `<textarea class="ant-input ant-select-selection-search-input input_custom">` *(trùng `id` với wrapper ngoài)* | `ra viện, khám lại trong 4 tuần kể từ ngày ra viện theo lịch khám của phẫu thuật viên hoặc ngay khi có bất thường, nghỉ theo chế độ bhxh 30 ngày tính từ ngày ra viện` | Text thường |
| 6 | **Tình trạng người bệnh** | `<div contenteditable="true" class="... input_custom">` | `Ổn định` | Text thường |
| 7 | **Hướng điều trị và các chế độ tiếp theo** | `<div contenteditable="true" class="... input_custom">` | `ra viện, khám lại trong 4 tuần kể từ ngày ra viện theo lịch khám của phẫu thuật viên hoặc ngay khi có bất thường, nghỉ theo chế độ bhxh 30 ngày tính từ ngày ra viện` | **In đậm toàn bộ** (`font-weight: bolder`) |
| 8 | **Tình trạng ra viện\*** | AntD `Select` (`ant-select-single`, `ant-select-show-search`) | `Ra viện` | Mở dropdown portal & chọn khớp `Ra viện` |
| 9 | **Kết quả điều trị\*** | AntD `Select` (`ant-select-single`, `ant-select-show-search`) | `Đỡ` | Mở dropdown portal & chọn khớp `Đỡ` |
| 10 | **Phòng hẹn khám** | AntD `Select` multi-tag (`ant-select-multiple`, `rc-virtual-list`) | `B015.LS27.1 - PHÒNG KHÁM CỘT SỐNG` | Lọc theo tên `PHÒNG KHÁM CỘT SỐNG` & chọn option khớp |
| 11 | **Loại hẹn khám** | AntD `Select` chuẩn (`ant-select-single`, `ant-select-show-search` — **không** phải AutoComplete) | `Hẹn tái khám` | Mở dropdown / lọc `"hẹn"` hoặc `"tái"` → chọn `Hẹn tái khám` |

### 3.3. Trường cấu hình trong Setting (nằm trong mục `.ant-collapse` `Thông tin khác`)
*(Kiểm tra `aria-expanded` của `.ant-collapse-header` mang chữ `Thông tin khác`; nếu đang `false` thì click mở rộng trước khi tương tác. Dùng **1 cấu hình bác sĩ chung** trong Setting để điền cho cả 2 ô dưới đây)*

| # | Trường trên UI HIS | Loại control thực tế (DOM) | Giá trị mặc định | Ghi chú |
|---|---|---|---|---|
| 12 | **Tên trưởng khoa\*** | AntD `Select` (`ant-select-single`, `rc-virtual-list`) | `VD01207 - Vũ Văn Cường` | Có cả `VD01207` và `VD01772 - Vũ Văn Cường (B)` → phải khớp chính xác mã `VD01207` |
| 13 | **Thủ trưởng đơn vị\*** | AntD `Select` (`ant-select-single`, `rc-virtual-list`) | `VD01207 - Vũ Văn Cường` | Dùng chung cấu hình bác sĩ với `Tên trưởng khoa*` (lưu ý danh sách này có thể ít người hơn `Tên trưởng khoa*`) |

---

## 4. CÀI ĐẶT (SETTINGS) & TỐI ƯU UI/UX TOÀN EXTENSION

1. **Panel Cài đặt (Settings) trong Popup & lưu qua `chrome.storage`:**
   - **Mẫu diễn biến mặc định:** `Đỡ đau lưng` (mặc định) / `Đỡ đau cổ`.
   - **Bác sĩ Trưởng khoa & Thủ trưởng đơn vị (1 cấu hình chung):** Mặc định `VD01207` (`Vũ Văn Cường`), khi đổi sẽ áp dụng cho cả 2 ô `Tên trưởng khoa*` và `Thủ trưởng đơn vị*` (lấy danh sách từ API `dm-nhan-vien` hoặc nhập mã chính xác).
2. **Tối ưu UI/UX đồng bộ giữa Floating Widget và Toolbar Popup:**
   - Cả **Floating Widget** và **Popup** đều có nút chuyển nhanh **`[Lưng | Cổ]`**, nút **`Điền thông tin ra viện`**, thông báo trạng thái rõ ràng (đang điền, đã điền bao nhiêu trường, lỗi chưa mở modal, lỗi thiếu XML...).
   - Giữ nguyên nút Copy từng dòng & Copy cả 2 cho bác sĩ khi chỉ muốn copy lẻ.
   - Modal hỏi **Chỉ điền vào ô đang trống** vs **Ghi đè tất cả** đặt trong Shadow DOM trên trang HIS để hiển thị đồng nhất bất kể bấm từ Popup hay Floating Widget.

---

## 5. BEST PRACTICES & ĐẶC THÙ DOM ĐÃ KIỂM CHỨNG TRỰC TIẾP TRÊN HIS

1. **Định vị bền vững không phụ thuộc class/ID động:**
   - Giao diện HIS dùng **Ant Design `v4.24.14`** + **`styled-components v5.3.11`** (`sc-*`), **không dùng** `<form>`, `.ant-form-item` hay `<label>`, và nhiều control gắn UUID ngẫu nhiên hoặc `rc_select_*` động.
   - Do đó selector **phải bám theo text nhãn tiếng Việt chuẩn** + các class ổn định của Ant Design (`.ant-modal-wrap`, `.ant-select`, `.ant-select-selection-search-input`, `[contenteditable="true"]`, `textarea.ant-input`), tuyệt đối tránh hardcode `sc-*` hay `#rc_select_*`.
   - *Lưu ý duplicate ID ở `Lời dặn bác sĩ`:* cả wrapper `div` lẫn `textarea` bên trong đều mang cùng `id="rc_select_..."`, nên phải truy vấn trực tiếp `textarea.ant-select-selection-search-input` trong container của nhãn `"Lời dặn bác sĩ"`.
2. **React Controlled `<textarea>` (`Chẩn đoán ra viện (mô tả chi tiết)` & `Lời dặn bác sĩ`):**
   - Dùng native value setter (`Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set`) kết hợp dispatch `Event('input', { bubbles: true, composed: true })` và `Event('change', { bubbles: true, composed: true })` (và với `Lời dặn bác sĩ`, tránh kích hoạt dropdown chọn nhầm bằng cách gán xong blur/đóng nếu cần).
3. **Custom React `contenteditable="true"` (5 ô: `Phương pháp điều trị*`, `Tình trạng người bệnh`, `Quá trình bệnh lý`, `Tóm tắt kết quả CLS`, `Hướng điều trị`):**
   - HIS **không** dùng Quill/SunEditor/TinyMCE mà dùng `<div contenteditable="true" class="... input_custom">` thuần React (`onInput`, `onPaste`, `onFocus`, `onBlur`).
   - Đặt focus + chọn toàn bộ nội dung cũ (khi ghi đè) hoặc kiểm tra rỗng trước; chèn text thường hoặc HTML in đậm (`<b>...</b>` / `<span style="font-weight: bolder;">...</span>`) qua `ClipboardEvent('paste', { clipboardData })` / `Selection` + `Range` rồi dispatch `InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' })` + `blur` để React đồng bộ hoàn toàn.
4. **Ant Design `v4.24.14` `Select` (`ant-select-prevent-hotkey` + Portal + `rc-virtual-list`):**
   - 6 ô Select (`Tình trạng ra viện*`, `Kết quả điều trị*`, `Phòng hẹn khám`, `Loại hẹn khám`, `Tên trưởng khoa*`, `Thủ trưởng đơn vị*`) đều render dropdown portal ngoài modal trong `document.body` (`.ant-select-dropdown`) và dùng **`rc-virtual-list`** (chỉ render ~10 item tại một thời điểm).
   - Ngoài ra AntD v4 có các node ẩn phục vụ accessibility trong `[role="listbox"]` — chỉ tương tác với `.rc-virtual-list .ant-select-item-option` nằm trong dropdown đang hiển thị (`!ant-select-dropdown-hidden`).
   - Cách thao tác ổn định: focus `input.ant-select-selection-search-input` → nhấn phím `ArrowDown` (hoặc click) để mở portal (`aria-expanded="true"`) → gõ từ khóa lọc (nhất là với `Phòng hẹn khám`, `Tên trưởng khoa*`, `Thủ trưởng đơn vị*` để list ảo thu gọn về item cần chọn) → chờ option khớp chính xác xuất hiện rồi click.
5. **Centralized Settings Storage (MV3):**
   - Dùng `chrome.storage.local` làm nguồn dữ liệu duy nhất cho Settings (vì máy bệnh viện có thể không bật Chrome Sync), đồng bộ trực tiếp giữa Popup, Content Script và Service Worker qua `chrome.storage.onChanged`.
   - Khi Popup gửi lệnh điền sang Content Script qua `chrome.tabs.sendMessage`, luôn kiểm tra/bắt `chrome.runtime.lastError` an toàn.

---

## 6. RỦI RO & ĐIỂM CẦN LƯU Ý KHI SANG `/plan`

- **Phân biệt 2 modal khác nhau trên HIS:** Nút `"Kết thúc điều trị"` ở thanh đáy mở modal `"Kết thúc điều trị"` (`width: 800px`, thiếu hầu hết các ô cần điền). Modal đúng là `"Thông tin ra viện"` (`width: 85%`) mở từ icon bút chì ở mục `"Thông tin ra viện"` trên tab `"Thông tin chung"`.
- **Thứ tự thao tác các Select mở tuần tự:** Vì AntD chỉ mở 1 `.ant-select-dropdown` active tại 1 thời điểm (hoặc các portal đóng khi mất focus), quá trình điền các ô Select phải thực hiện **tuần tự (`await`)** từng ô một, chờ dropdown đóng/giá trị gắn vào `.ant-select-selection-item` trước khi sang ô tiếp theo.
- **Khác biệt danh sách bác sĩ giữa `Tên trưởng khoa*` và `Thủ trưởng đơn vị*`:** Vì `Thủ trưởng đơn vị*` có thể không chứa tất cả bác sĩ có trong `Tên trưởng khoa*` (ví dụ `VD01772` không có ở `Thủ trưởng đơn vị*`), nếu người dùng đổi sang mã bác sĩ khác trong Setting và 1 trong 2 ô không tìm thấy option khớp, extension cần thông báo rõ ô nào chưa chọn được thay vì treo hoặc chọn nhầm người khác.
- **Chế độ "Chỉ điền ô trống" vs "Ghi đè tất cả" với Select nhiều tag (`Phòng hẹn khám`):** Khi ghi đè có sẵn tag khác, cần xóa tag cũ hoặc tránh thêm trùng nếu `B015.LS27.1 - PHÒNG KHÁM CỘT SỐNG` đã nằm sẵn trong `.ant-select-selection-item`.

---

## 7. BƯỚC TIẾP THEO

→ Chạy `/plan` để thiết kế kiến trúc module chi tiết, thiết kế UI/UX nâng cấp cho Popup + Floating Widget + Modal xác nhận, và danh sách task/test cho từng phase.
