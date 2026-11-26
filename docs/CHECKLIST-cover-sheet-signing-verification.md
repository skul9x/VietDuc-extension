# Checklist Kiểm Tra Thủ Công Tờ Bìa Bệnh Án (v3.0 Live-HIS & XML Parity)

Mục đích: Xác nhận trên trình duyệt Chrome (tải unpacked từ `extension/`) rằng chức năng **Gán ký Tờ bìa BA (P478 / `EMR_BA001.1`)** hoạt động chính xác 1-click trên HIS thực tế, sinh file XML `EMR_BA001.1.xml` (`fileTruocKy`) đầy đủ thông tin tương đương 100% khi thao tác qua HIS Editor, giữ nguyên idempotency và sẵn sàng để bác sĩ ký số thật.

> **Lưu ý an toàn:** Không chạy gán ký lên bệnh nhân không thuộc quyền quản lý của tài khoản đang đăng nhập. Luôn kiểm tra trên bệnh nhân test hoặc bệnh nhân hợp lệ của bác sĩ.

---

## 1. Chuẩn bị & Xác nhận Phiên Đăng nhập (`GET_AUTH_STATUS`)
- [ ] Mở `chrome://extensions` → bật **Developer mode** → **Load unpacked** chọn thư mục `extension/` (hoặc bấm **Reload** nếu đã tải trước đó; không có lỗi manifest/CSP).
- [ ] Đăng nhập HIS (`http://10.212.1.100:2320`) bằng tài khoản bác sĩ có quyền ký (`QK003`), mở chi tiết một bệnh nhân nội trú có **Tờ bìa bệnh án Ngoại khoa [HC] (`P478`)** chưa gán ký (ví dụ `/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582xxx`), sau đó **F5** để Service Worker bắt Bearer token mới nhất.
- [ ] Mở **Toolbar Popup**:
  - **Phiên HIS** hiển thị `Đã kết nối HIS`.
  - **Mã đợt điều trị** hiển thị đúng ID bệnh nhân.
  - Mục **Tờ bìa bệnh án (P478)** hiển thị `Người ký: <mã NV> - <Họ tên>` khớp đúng bác sĩ đang đăng nhập và badge `Chưa gán ký`.

---

## 2. Kiểm Tra 1-Click Gán Ký Trên Floating Widget & Popup
- [ ] Trên trang bệnh nhân chưa gán ký Tờ bìa BA:
  - Bấm nút nổi **`Gán ký Tờ bìa`** (góc dưới phải) → thẻ mở ra, hiện trạng thái bận `Đang gán ký...` và khóa bấm trùng.
  - (Hoặc mở Toolbar Popup và bấm **`Gán ký Tờ bìa BA`** trên một bệnh nhân chưa ký khác để kiểm tra cả 2 giao diện).
- [ ] Mở **DevTools → Network** (trên Service Worker `Inspect views: service worker` tại `chrome://extensions`):
  1. `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{id}` (`200 OK`, chọn đúng `P478` / `EMR_BA001.1` / `baoCaoId: 1002`, không nhầm sang `P035`).
  2. `GET /api/his/v1/nb-benh-an-to-bia/{id}?...` (`200 OK`, `lichSuKy: null`).
  3. `PUT /api/his/v1/nb-benh-an-to-bia/{id}` (`200 OK`, tự động điền `cdTruocPhauThuatId` / `cdSauPhauThuatId` nếu đang trống, giữ nguyên nếu đã có sẵn).
  4. `POST /api/his/v1/nv-lich-su-ky/trinh-ky` (`200 OK`, body rỗng `0-byte`, payload `chuKySo: 1`, `viTri: 1`, `nguoiKyId` khớp `nhanVienId` trong JWT, `duLieu` đã flatten 1 cấp).
  5. `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{id}` (`200 OK`, `P478` chuyển `trangThai: 10`, có `lichSuKyId`).
- [ ] Sau khi hoàn tất:
  - Badge chuyển **`Đã gán ký`**, dòng người ký hiển thị đúng tên bác sĩ vừa gán, các nút gán ký chuyển disabled.

---

## 3. Kiểm Tra Đối Chiếu XML `fileTruocKy` (`EMR_BA001.1.xml`) & Hiển Thị Editor
- [ ] Trong response `phieu-in/{id}` sau khi gán ký, lấy đường dẫn `dsSoPhieu[0].dsChuKy[0].fileTruocKy` (dạng `ky/.../truoc-ky/.../EMR_BA001.1.xml`).
- [ ] Tải/mở nội dung `GET /api/his/v1/files/{fileTruocKy}` (trong tab Network hoặc DevTools) và đối chiếu với một bệnh án đã gán ký thủ công qua HIS Editor:
  - [ ] Thẻ `<duLieuKy>` chứa đầy đủ JSON dữ liệu bệnh án, **không bị trống** các trường hành chính, chẩn đoán vào viện/khoa/phẫu thuật, `benhAn_*`, `cdKhoaKhamBenh_*`, `cdTruocPhauThuat_*`, `cdSauPhauThuat_*`, `cdVaoDieuTri_*`, `khoaNhapVien_*`.
  - [ ] Các trường `cdTruocPhauThuatId` và `cdSauPhauThuatId` có giá trị hợp lệ (không bị null mất nếu bệnh nhân đã có chẩn đoán chính).
- [ ] Bấm nút **`Mở Tờ bìa BA`** trên Floating Widget hoặc Toolbar Popup:
  - [ ] Mở đúng tab `/editor/bao-cao/EMR_BA001.1/{id}?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P478&nbDotDieuTriId={id}&baoCaoId=1002&khongIn=false`.
  - [ ] Bản xem trước Tờ bìa bệnh án hiển thị đầy đủ thông tin, đúng mẫu Ngoại khoa, sẵn sàng để bác sĩ thực hiện **Ký số** thật (nếu cần).

---

## 4. Kiểm Tra Idempotency, Hết Hạn Phiên & Phân Quyền
- [ ] **Idempotency:** F5 trang bệnh nhân đã gán ký → mở card / mở Popup → bấm kiểm tra hoặc mở lại Popup → hệ thống nhận diện `Đã gán ký`, không phát sinh bất kỳ request `PUT` hoặc `POST` nào thêm.
- [ ] **Chuyển bệnh nhân SPA:** Chuyển từ bệnh nhân A sang bệnh nhân B trên thanh điều hướng HIS → badge và trạng thái Tờ bìa BA reset sạch về `Chưa kiểm tra`, không rò trạng thái của bệnh nhân A.
- [ ] **Thiếu quyền ký (`QK003`) / Hết phiên:** Thử với tài khoản không có quyền ký hoặc khi token hết hạn → hiển thị thông báo lỗi tiếng Việt rõ ràng (nhắc F5 khi hết phiên hoặc thông báo quyền ký từ HIS), không báo thành công giả.
