# 💡 BRIEF: Tối giản Header (Địa chỉ lên đầu, Banner lỗi Auth) & Nút Gán ký P205 cùng hàng (v5.5)

**Ngày tạo:** 2026-12-03
**Trạng thái:** Ready for `/plan`

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT
Trong quá trình sử dụng hàng ngày trên HIS (`10.212.1.100:2320` & `his.vdug.org`), giao diện Popup và Floating Widget vẫn còn 3 điểm bất tiện:
1. **Thông tin thừa ở phần đầu Popup:** Card `Phiên HIS: Đã kết nối HIS` và `Mã đợt điều trị: ...` chiếm diện tích trên cùng của Popup dù không cần thiết khi phiên đang hoạt động bình thường.
2. **Vị trí `Địa chỉ bệnh nhân` chưa tối ưu:** Hiện thẻ `Địa chỉ bệnh nhân` + nút `Copy` nằm bên trong Tab 1 (`Ra viện + Chuyển tuyến`), nên khi chuyển sang Tab 2 (`Làm Hội chẩn`) bác sĩ không thấy địa chỉ để copy nhanh.
3. **Nút gán ký `Trích biên bản hội chẩn (P205)` bị ẩn và thiếu trực quan:**
   - Trong Tab 2 (`Làm Hội chẩn`), nút `Gán ký Trích biên bản hội chẩn` hiện bị ẩn (`hidden = !display.canSign`) mỗi khi chưa kiểm tra, đã ký, lỗi, hoặc chưa tìm thấy BBHC — đồng thời nằm tách xuống dòng dưới thay vì hiện rõ cùng hàng ở khu `Trích biên bản hội chẩn (P205)`.
   - Khi đang mở trực tiếp màn hình chi tiết Biên bản hội chẩn (`/bien-ban-hoi-chan/chi-tiet/{id}`), hàm kiểm tra `getConsultationExtractStatus` hiện bỏ qua `consultationId` từ URL mà đi lọc danh sách `nb-bien-ban-hoi-chan?dsTrangThaiHoiChan=0,150`, có nguy cơ không bắt đúng biên bản đang mở nếu `trangThaiHoiChan` khác `0/150` hoặc nằm ngoài top 5.

---

## 2. GIẢI PHÁP ĐỀ XUẤT
Áp dụng best practices cho Chrome Extension MV3 UI (**Signal-to-Noise**, **Exception-Based Error Banner**, **Always-Visible Inline Action**, **Idempotent Direct-ID API Lookup**):

### 2.1. Bỏ `Phiên HIS` + `Mã đợt điều trị`, thêm Banner lỗi Auth & đưa `Địa chỉ bệnh nhân` lên đầu
- **Bỏ hoàn toàn card `Phiên HIS` + `Mã đợt điều trị`** khỏi [popup.html](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/popup/popup.html) và dọn sạch DOM refs / CSS thừa (`#auth-status`, `#patient-id`, `.status-section`, `.patient-id`).
- **Exception-Only Auth Banner (`role="alert"`):**
  - Thêm 1 banner cảnh báo gọn ngay phía trên cùng (trên `Địa chỉ bệnh nhân`), **ẩn hoàn toàn (`hidden`) khi phiên HIS bình thường**.
  - **Chỉ hiển thị khi thật sự mất token hoặc lỗi xác thực** (ví dụ: `"Chưa có token — hãy F5 trang HIS"`, `"Không thể kiểm tra trạng thái"`), đồng bộ giữa Popup (và hỗ trợ cảnh báo khi mất token trên Floating Widget nếu có lỗi auth).
  - Giữ nguyên logic kiểm tra auth nội bộ (`resolveAuthStatus` / `hasAuthToken`) để bảo vệ các thao tác cần đăng nhập.
- **Đưa `Địa chỉ bệnh nhân` + nút `Copy` lên trên thanh 2 tab ở cả Popup lẫn Floating Widget:**
  - Di chuyển `#patient-address-section` / `.patient-address-section` ra khỏi `#panel-discharge` lên vị trí đầu tiên ngay phía trên `<div class="tab-list">`.
  - Kết quả: `Địa chỉ bệnh nhân` luôn hiển thị ổn định ở cả Tab 1 (`Ra viện + Chuyển tuyến`) và Tab 2 (`Làm Hội chẩn`) trên cả **Popup** lẫn **Floating Widget**.

### 2.2. Nút `Gán ký` `Trích biên bản hội chẩn (P205)` cùng hàng + 1-click trực tiếp
- **Bố cục inline ngay hàng header của khu `Trích biên bản hội chẩn (P205)` (Tab 2 — cả Popup & Floating Widget):**
  - Bên trái: `Trích biên bản hội chẩn (P205)`.
  - Bên phải (cùng hàng, hỗ trợ `flex-wrap` gọn nếu không gian hẹp): `[Badge trạng thái]` + `[Kiểm tra]` + **`[Gán ký]`** (nhỏ gọn tương tự nút `Copy` ở `Địa chỉ bệnh nhân`, luôn hiển thị — **không dùng `hidden`** để giấu nút).
  - Bỏ nút full-width `Gán ký Trích biên bản hội chẩn` ở dòng dưới cũ (thay bằng nút inline cùng hàng giữ cùng semantic action / click handler).
- **Hành vi 1-click & trạng thái nút (`computeConsultationExtractDisplay`):**
  - **Cho phép bấm thẳng `Gán ký` ngay cả khi chưa bấm `Kiểm tra`**, miễn là có ngữ cảnh bệnh nhân/biên bản (`activePatientId` hoặc `activeConsultationId`) và chưa ở trạng thái `allSigned` / `busy` / `hasConsultations === false`.
  - Tự động `disabled` khi: không có ngữ cảnh bệnh nhân/biên bản, đã gán ký (`allSigned === true`), xác nhận chưa có BBHC (`checked && hasConsultations === false`), hoặc đang chạy (`busy === true`, đổi text thành `Đang gán ký...`).
  - Bảo đảm accessibility: native `<button>`, `aria-label` / `title` mô tả rõ ràng (ví dụ: `"Gán ký Trích biên bản hội chẩn (P205)"`), focus ring rõ, độ tương phản đạt WCAG AA.

### 2.3. Tối ưu & đối chiếu luồng API P205 từ trace `gan-ki-trich-bien-ban-HC/`
Đối chiếu 19 request trong [gan-ki-trich-bien-ban-HC](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/gan-ki-trich-bien-ban-HC/_session_info.txt) (BN `597314`, Biên bản `135169`, URL `/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/135169`):
1. `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{patientId}?maManHinh=023&maViTri=02301&chiDinhTuDichVuId={consultationId}` → kiểm tra phiếu `P205` (`baoCaoId: 41`, `maBaoCao: "trich_bien_ban"`, cấp 1 `THƯ KÝ`, `quyenKyTiepTheoId: 3`).
2. `GET /api/his/v1/nb-bien-ban-hoi-chan/trich-bien-ban?id={consultationId}&maBaoCao=trich_bien_ban` (header `uri: .../bien-ban-hoi-chan/chi-tiet/{consultationId}`) → lấy `baoCaoDaInId` (`data[0].id`).
3. `POST /api/his/v1/nv-lich-su-ky/trinh-ky` với body `{"baoCaoDaInId": <id>, "trinhKyVaiTroId": null, "nguoiKyId": <signer.nhanVienId>}` → trả về `lichSuKyId` (`trangThai: 10`).
4. `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{patientId}?maManHinh=023&maViTri=02301&chiDinhTuDichVuId={consultationId}` → post-check xác nhận `trangThai >= 10` và `dsChuKy[0].tenNguoiKy`.

**Cải tiến backend ([consultation-service.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/background/consultation-service.js)):**
- Trong `getConsultationExtractStatus(input, deps)`: khi đã có `consultationId` tường minh (ví dụ từ URL `/bien-ban-hoi-chan/chi-tiet/{id}`), **ưu tiên gọi thẳng `GET phieu-in/{patientId}?maManHinh=023&maViTri=02301&chiDinhTuDichVuId={consultationId}` trước** (1 RTT, không phụ thuộc bộ lọc `dsTrangThaiHoiChan=0,150`), và chỉ fallback sang quét danh sách `nb-bien-ban-hoi-chan` nếu không tìm thấy `P205` ở `consultationId` đó hoặc khi không có `consultationId` trên URL.
- Giữ nguyên cơ chế **in-flight promise lock (`defaultInFlightMap`)** và **pre-check `phieu-in` idempotent** trong `signConsultationExtract` để bấm nhanh hoặc bấm trực tiếp không bao giờ gây ký trùng (trả `status: "already_signed"` nếu đã ký trước đó).

---

## 3. ĐỐI TƯỢNG SỬ DỤNG
- **Primary:** Bác sĩ, điều dưỡng thao tác hồ sơ nội trú & biên bản hội chẩn trên HIS (`10.212.1.100:2320` & `his.vdug.org`).

---

## 4. TÍNH NĂNG

### 🚀 MVP (Bắt buộc có):
- [ ] **Popup & Floating Widget Layout:**
  - Xóa phần hiển thị `Phiên HIS` và `Mã đợt điều trị:` khỏi Popup (`popup.html`, `popup.css`, `popup.js`).
  - Thêm banner cảnh báo lỗi auth (`#auth-error-banner` / `.auth-error-banner`, `role="alert"`, mặc định `hidden`, chỉ hiện khi mất token/lỗi xác thực).
  - Di chuyển `Địa chỉ bệnh nhân` + nút `Copy` lên phía trên thanh 2 tab (`role="tablist"`) ở cả **Popup** và **Floating Widget**.
- [ ] **Inline nút `Gán ký` `Trích biên bản hội chẩn (P205)` (Tab 2 — Popup & Floating Widget):**
  - Đặt nút `Gán ký` luôn hiển thị ngay hàng header khu `Trích biên bản hội chẩn (P205)` cùng `[Badge]` và `[Kiểm tra]`.
  - Cho phép bấm trực tiếp `Gán ký` mà không bắt buộc bấm `Kiểm tra` trước; disable rõ ràng khi không có ngữ cảnh, chưa có BBHC, đã gán ký, hoặc đang chạy.
- [ ] **Backend `consultation-service.js` Direct Consultation Lookup:**
  - Ưu tiên check trực tiếp `phieu-in?...&chiDinhTuDichVuId={consultationId}` trong `getConsultationExtractStatus` khi có `consultationId` tường minh, khớp trace `gan-ki-trich-bien-ban-HC/`.
- [ ] **Anonymized Fixtures, Test Reconciliation & QA Checklist:**
  - Tạo fixture ẩn danh từ trace `gan-ki-trich-bien-ban-HC/` (không lưu JWT/PII thật).
  - Cập nhật các bộ test cũ đang assert `#auth-status`, `#patient-id`, vị trí `Địa chỉ bệnh nhân` và `consultExtractSignBtn.hidden`.
  - Viết test kiểm chứng mới + checklist QA thủ công.

### 🎁 Phase sau (Nice-to-have / Backlog):
- [ ] Hỗ trợ gán ký `P208 - Biên bản Hội chẩn` (`EMR_BA075`) hoặc chọn từng biên bản khi 1 đợt điều trị có nhiều biên bản hội chẩn chưa ký.

---

## 5. ƯỚC TÍNH SƠ BỘ & RÀNG BUỘC KỸ THUẬT
- **Độ phức tạp:** 🟢 Đơn giản – Trung bình (tái sử dụng hầu hết hạ tầng P205 & UI helpers sẵn có; 0 external dependencies; 0 quyền manifest mới).
- **Ràng buộc & rủi ro cần lưu ý:**
  - **CSS `[hidden]` override:** Mọi phần tử có `display: flex/block/inline-flex` (đặc biệt `.auth-error-banner`) bắt buộc có rule `[hidden] { display: none; }` ở cả `popup.css` và `WIDGET_STYLES` trong `floating-widget.js`.
  - **Độ rộng hàng header P205 trên Popup (`~340-380px`) & Floating Widget:** Hàng header gồm tiêu đề `Trích biên bản hội chẩn (P205)` + `[Badge]` + `[Kiểm tra]` + `[Gán ký]` cần layout `flex` gọn gàng (cho phép wrap đẹp hoặc nhãn ngắn gọn) để không vỡ khung / tràn ngang trên màn hình `720p/768p`.
  - **Test cũ bị ảnh hưởng:** Có khoảng ~9 file test cũ đang assert `#auth-status` / `#patient-id` hoặc `consultExtractSignBtn.hidden`; cần rà soát và cập nhật đồng bộ trong quá trình triển khai mà không làm yếu các kiểm tra bảo mật/auth.
  - **Bảo mật dữ liệu:** Tuyệt đối không đưa JWT Bearer token hoặc họ tên thật từ `gan-ki-trich-bien-ban-HC/` vào fixtures/tests/code.

---

## 6. BƯỚC TIẾP THEO
→ Chạy `/plan` để lập kế hoạch triển khai chi tiết theo từng phase và bộ test kiểm chứng.
