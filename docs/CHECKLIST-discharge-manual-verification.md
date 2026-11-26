# Checklist Kiểm Tra Thủ Công Trên HIS Thực Tế (Post-Test Live Browser Check)

Mục đích: Xác nhận trên trình duyệt Chrome (tải unpacked từ `extension/`) rằng React state của modal **"Thông tin ra viện"** trên HIS giữ nguyên định dạng in đậm, tag phòng hẹn khám và bác sĩ đã chọn khi bác sĩ bấm **"Lưu"** thật (kiểm tra payload `PUT /api/his/v1/nb-dot-dieu-tri/tong-ket-ra-vien/{id}` trong DevTools Network).

> **Lưu ý an toàn:** Extension **KHÔNG bao giờ** tự bấm nút **"Lưu"**. Chỉ thực hiện thao tác lưu trên bệnh nhân test/hợp lệ sau khi bác sĩ đã kiểm tra kỹ toàn bộ 13 trường.

---

## 1. Chuẩn bị & Tải Extension
- [ ] Mở `chrome://extensions` → bật **Developer mode** → **Load unpacked** chọn thư mục `extension/` (không có lỗi manifest/CSP).
- [ ] Mở HIS (`http://10.212.1.100:2320`) và F5 tải lại trang chi tiết bệnh nhân nội trú (ví dụ `/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`).
- [ ] Mở Toolbar Popup:
  - Trạng thái **Phiên HIS** hiển thị `Đã kết nối HIS`.
  - **Mã đợt điều trị** hiển thị đúng ID bệnh nhân (vd `582732`).
  - Mở **⚙️ Cài đặt**: kiểm tra danh sách bác sĩ tải từ `dm-nhan-vien`, tìm `"Vũ Văn Cường"` phân biệt rõ `VD01207 - Vũ Văn Cường` và `VD01772 - Vũ Văn Cường (B)`.

---

## 2. Kiểm Tra An Toàn Khi Modal Chưa Mở / Modal Nhầm
- [ ] Chưa mở modal **"Thông tin ra viện"** → bấm `Điền thông tin ra viện` → hiển thị nhắc *"Vui lòng mở cửa sổ Thông tin ra viện trước khi điền."* và không sửa DOM.
- [ ] Mở modal **"Kết thúc điều trị"** ở thanh đáy → bấm `Điền thông tin ra viện` → extension nhận diện đây không phải modal `"Thông tin ra viện"` và từ chối điền an toàn.

---

## 3. Kiểm Tra Điền Tự Động Trên Modal "Thông tin ra viện"
- [ ] Bấm icon bút chì tại mục **Thông tin ra viện** trên tab **Thông tin chung** để mở đúng modal **"Thông tin ra viện"**.
- [ ] Nếu modal có sẵn giá trị (vd: `Chẩn đoán ra viện (mô tả chi tiết)` tự điền ICD hoặc `Tình trạng ra viện*` mặc định):
  - Bấm `Điền thông tin ra viện` → hộp thoại xác nhận Shadow DOM hiện chính giữa màn hình trên cùng.
  - Thử bấm `Esc` → hộp thoại đóng, không trường nào bị thay đổi.
  - Thử chọn **Chỉ điền vào ô đang trống** → các ô đã có dữ liệu được giữ nguyên, các ô trống còn lại được điền đầy đủ.
  - Bấm `Điền thông tin ra viện` lần nữa → chọn **Ghi đè tất cả** → kiểm tra cả **Lưng** và **Cổ** đều cập nhật đúng; bấm **Ghi đè tất cả** thêm 1 lần nữa để xác nhận **không trùng tag** `Phòng hẹn khám` và **không lồng thẻ** `<b><b>...</b></b>`.
- [ ] Kiểm tra trực quan 13 trường trên màn hình:
  1. **Chẩn đoán ra viện (mô tả chi tiết)**: khớp `chanDoan` 1 dòng sạch.
  2. **Phương pháp điều trị\***: khớp `tenDichVu` đã bỏ `[code]` đầu.
  3. **Quá trình bệnh lý và diễn biến lâm sàng**: hiển thị **in đậm** toàn bộ, đúng câu mẫu `Lưng` / `Cổ`.
  4. **Tóm tắt kết quả CLS**: khớp `chanDoan`.
  5. **Lời dặn bác sĩ**: đúng mẫu lời dặn, dropdown AutoComplete đóng gọn.
  6. **Tình trạng người bệnh**: `Ổn định`.
  7. **Hướng điều trị và các chế độ tiếp theo**: hiển thị **in đậm** toàn bộ, khớp nội dung lời dặn.
  8. **Tình trạng ra viện\***: `Ra viện`.
  9. **Kết quả điều trị\***: `Đỡ`.
  10. **Phòng hẹn khám**: đúng 1 tag `B015.LS27.1 - PHÒNG KHÁM CỘT SỐNG`.
  11. **Loại hẹn khám**: `Hẹn tái khám`.
  12. **Tên trưởng khoa\*** (trong mục `Thông tin khác` tự động mở): `VD01207 - Vũ Văn Cường` (không nhầm sang `VD01772`).
  13. **Thủ trưởng đơn vị\*** (trong mục `Thông tin khác`): `VD01207 - Vũ Văn Cường`.

---

## 4. Kiểm Tra React State Qua Nút "Lưu" Thực Tế (DevTools Network)
- [ ] Mở **DevTools → Network** (lọc `tong-ket-ra-vien`).
- [ ] Bác sĩ tự rà soát lại dữ liệu trên modal và bấm **"Lưu"** trên giao diện HIS.
- [ ] Kiểm tra Request Payload của `PUT /api/his/v1/nb-dot-dieu-tri/tong-ket-ra-vien/{id}`:
  - `quaTrinhBenhLy` chứa thẻ in đậm (`<b>` hoặc `<span style="font-weight: bolder;">`) và đúng câu mẫu `Lưng` / `Cổ`.
  - `cheDoTiepTheo` chứa thẻ in đậm và đúng nội dung lời dặn.
  - `phuongPhapDieuTri`, `ketQuaCls`, `loiDanBacSi`, `tinhTrang` khớp chính xác.
  - `huongDieuTri` (`15`), `ketQuaDieuTri` (`2`), `dsPhongHenKhamId` (`[2111]`), `loaiLichHenKham` (`10`), `truongKhoaId` (`4584` cho `VD01207`), `thuTruongId` (`4584` cho `VD01207`).
  - Response trả về `200 OK` (`code: 0`).
