# Checklist Kiểm Tra Thủ Công Chức Năng Chuyển Tuyến & Địa Chỉ Bệnh Nhân (v4.0 Live-HIS)

Mục đích: Xác nhận trên trình duyệt Chrome (tải unpacked từ `extension/`) rằng toàn bộ luồng **Chuyển tuyến (v4.0)** hoạt động chính xác trên HIS thực tế (`http://10.212.1.100:2320`), gồm: hiển thị/copy **Địa chỉ bệnh nhân**, tự động điền **Thông tin ra viện** ở chế độ **Chuyển tuyến**, tạo & gán ký **Giấy chuyển tuyến (`P054` / `EMR_BA072`)** cho bác sĩ có quyền **`KCV` (`2202`)**, và giữ đúng cơ chế chống trùng lặp (idempotency).

> **Lưu ý an toàn:** Không chạy tạo/gán ký Giấy chuyển tuyến lên bệnh nhân không thuộc quyền quản lý hoặc chưa có chỉ định chuyển tuyến thực tế. Luôn dùng bệnh nhân test hoặc bệnh nhân chuyển tuyến hợp lệ, và tự kiểm tra lại toàn bộ thông tin trước khi bấm **Lưu** trên HIS.

---

## 1. Chuẩn bị & Tải Extension (`Load unpacked`)
- [ ] Mở `chrome://extensions` → bật **Developer mode** → chọn **Load unpacked** thư mục `extension/` (hoặc bấm **Reload**; đảm bảo không có lỗi manifest/CSP).
- [ ] Đăng nhập HIS (`http://10.212.1.100:2320`) bằng tài khoản bác sĩ, mở trang chi tiết một bệnh nhân nội trú đã có **Phiếu phẫu thuật (`P114`)** đã ký XML (dạng `/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`), sau đó bấm **F5** để Service Worker bắt Bearer token mới nhất.
- [ ] Mở **Toolbar Popup**:
  - **Phiên HIS** hiển thị `Đã kết nối HIS`.
  - **Mã đợt điều trị** hiển thị đúng ID bệnh nhân.
  - Kiểm tra **⚙️ Cài đặt** → bác sĩ được chọn (mặc định `VD01207 - Vũ Văn Cường`) là bác sĩ có quyền ký **KCV (`2202`)**.

---

## 2. Kiểm Tra Địa Chỉ Bệnh Nhân & Tìm Kiếm Chuột Phải
- [ ] Trên **Floating Widget** (nút nổi hoặc thẻ mở rộng) và **Toolbar Popup** tại mục **Địa chỉ bệnh nhân**:
  - Hiển thị đầy đủ địa chỉ bệnh nhân (lấy từ giao diện HIS ngay khi mở hoặc từ `noi-tru/{id}`).
  - Bôi đen chọn trực tiếp được dòng địa chỉ (`user-select: text`), bấm **chuột phải** → chọn **Search Google for "..."** (hoặc công cụ tìm kiếm của Chrome) hoạt động bình thường để tra cứu thông tin chuyển tuyến/địa chỉ.
  - Bấm nút **Copy** cạnh địa chỉ → nút chuyển **`Đã copy`** và dán thử ra ô tìm kiếm/Ghi chú để xác nhận đúng chuỗi địa chỉ (hoạt động cả trên kết nối HTTP của HIS).

---

## 3. Kiểm Tra Điền Tự Động "Thông tin ra viện" Chế Độ `[Chuyển tuyến]`
- [ ] Bấm icon bút chì tại mục **Thông tin ra viện** trên tab **Thông tin chung** để mở modal **"Thông tin ra viện"**.
- [ ] Trên **Floating Widget** (sau khi bấm `PT mới nhất`) hoặc **Toolbar Popup**:
  - Chuyển nút chế độ từ `Ra viện` sang **`Chuyển tuyến`**.
  - Chọn mẫu diễn biến **`Lưng`** hoặc **`Cổ`** phù hợp.
  - Bấm **`Điền thông tin ra viện`** (nếu có ô đã có dữ liệu → thử hộp thoại xác nhận Shadow DOM).
- [ ] Kiểm tra 13 trường trong modal **"Thông tin ra viện"**:
  - **Tình trạng ra viện\***: tự động chọn **`Chuyển tuyến/Chuyển cơ sở KBCB theo yêu cầu chuyên môn`** (hoặc `Chuyển tuyến`).
  - **Lời dặn bác sĩ** & **Hướng điều trị và các chế độ tiếp theo** (in đậm): điền đúng `"Kính chuyển bệnh viện theo dõi điều trị tiếp. Khám lại sau 4 tuần hoặc khi có bất thường."`.
  - **Phòng hẹn khám**: vẫn điền `B015.LS27.1 - PHÒNG KHÁM CỘT SỐNG`; **Loại hẹn khám**: `Hẹn tái khám`.
  - **Tên trưởng khoa\*** & **Thủ trưởng đơn vị\***: đúng mã bác sĩ đã cài đặt (vd `VD01207 - Vũ Văn Cường`, không nhầm `VD01772`).
  - **Viện chuyển đến**: **KHÔNG bị extension chạm vào** — bác sĩ tự tìm và chọn thủ công đúng bệnh viện chuyển đến.
- [ ] Bác sĩ rà soát toàn bộ thông tin và tự bấm **"Lưu"** trên HIS (extension không bao giờ tự bấm `Lưu`), xác nhận `PUT /tong-ket-ra-vien/{id}` trả `200 OK` và lưu được `vienChuyenDenId`.

---

## 4. Kiểm Tra 1-Click `Tạo & Ký Giấy chuyển tuyến` (`P054` / `EMR_BA072` / `KCV 2202`)
- [ ] **Kiểm tra chặn an toàn trước khi tạo:**
  - Nếu chưa chọn và **Lưu** `Viện chuyển đến` → bấm `Tạo & Ký Giấy chuyển tuyến` phải dừng trước khi gửi `POST`, hiện cảnh báo thiếu Bệnh viện chuyển đến.
  - Nếu bác sĩ trong Cài đặt không nằm trong danh sách quyền **`KCV` (`2202`)** → dừng ngay từ bước pre-flight với thông báo rõ ràng.
- [ ] **Thực hiện tạo & gán ký hợp lệ:**
  - Bấm nút nổi **`Tạo & ký GCT`** (hoặc nút **`Tạo & Ký Giấy chuyển tuyến`** trong Popup).
  - Quan sát **DevTools → Network** của Service Worker:
    1. `GET /api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=2202` (`200 OK`, xác nhận mã bác sĩ cài đặt thuộc danh sách `KCV`).
    2. `GET /api/his/v1/nb-dot-dieu-tri/noi-tru/{id}`, `GET /api/his/v1/nb-chuyen-vien?nbDotDieuTriId={id}`, `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{id}`.
    3. `GET /api/his/v1/nb-dot-dieu-tri/tong-ket-ra-vien/{id}` + `GET /api/his/v1/files/...xml` (lấy `chanDoan` P114).
    4. `POST /api/his/v1/nb-chuyen-vien` (`200 OK`, payload có `tinhTrangChuyenVien: "Ổn định"`, `dauHieuLamSang` & `huongDieuTri` bọc `<b>...</b>`, đúng `vienChuyenDenId`, `thoiGianChuyenTuyen` định dạng `+07:00`, trả về `id` và `soPhieu` dạng `25xxx/2026/GCT`).
    5. `GET /api/his/v1/nb-chuyen-vien/phieu-chuyen-vien/{chuyenVienId}` (`200 OK`, lấy `baoCaoDaInId`).
    6. `POST /api/his/v1/nv-lich-su-ky/trinh-ky` (`200 OK`, body `{"baoCaoDaInId": ..., "trinhKyVaiTroId": null, "nguoiKyId": 4584}`).
    7. `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{id}` (xác nhận `P054` chuyển `trangThai: 10`).
- [ ] **Kiểm tra trực quan trên giao diện HIS:**
  - Trên Widget/Popup: badge chuyển **`Đã gán ký`**, hiển thị đúng `Số phiếu: 25xxx/2026/GCT`, `Viện chuyển đến`, và `Người ký KCV: Vũ Văn Cường`.
  - Mở tab **Giấy chuyển cấp** trên HIS → thấy bản ghi `25xxx/2026/GCT` mới tạo với đầy đủ nội dung.
  - Mở mục **In - Bác sĩ** trên HIS → phiếu **`P054` / `EMR_BA072`** hiển thị trạng thái **`Trình ký`** cho **`VD01207 - Vũ Văn Cường`**.

---

## 5. Kiểm Tra Idempotency & Chuyển Bệnh Nhân (SPA)
- [ ] **Trường hợp đã có Giấy chuyển tuyến nhưng chưa gán ký (`P054` `trangThai: 0`):**
  - Bấm **`Tạo & Ký Giấy chuyển tuyến`** → kiểm tra Network xác nhận **KHÔNG gửi** `POST /api/his/v1/nb-chuyen-vien` (không tạo trùng phiếu), chỉ gọi `GET phieu-chuyen-vien/{id}` và `POST trinh-ky` để gán ký cho phiếu có sẵn.
- [ ] **Trường hợp đã có Giấy chuyển tuyến và đã gán ký (`P054` `trangThai: 10`):**
  - F5 trang bệnh nhân → mở Popup hoặc bấm `Kiểm tra` trên Widget → badge hiển thị **`Đã gán ký`** cùng số phiếu `25xxx/2026/GCT` và tên người ký; thử bấm lại (nếu kích hoạt trực tiếp) không phát sinh bất kỳ request `POST` nào.
- [ ] **Chuyển bệnh nhân SPA & hết phiên:**
  - Chuyển sang bệnh nhân khác trên HIS → địa chỉ và trạng thái Giấy chuyển tuyến reset sạch, không rò dữ liệu bệnh nhân cũ.
  - Khi token hết hạn (`401`/`403` hoặc quá hạn `exp`) → extension xóa token session cũ và nhắc F5 tải lại trang HIS rõ ràng.
