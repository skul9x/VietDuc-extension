# 💡 BRIEF: Nâng cấp v5.0 — Multi-Domain (`his.vdug.org`), Thời gian ra viện, Tách bác sĩ ký, Ký Mục B (`P116`), Hội chẩn & Trích BBHC (`P205`), và UI 2 Tab

**Ngày tạo:** 2026-12-02  
**Phiên bản:** v5.0  
**Trạng thái:** Brainstorm hoàn tất — Đã chốt yêu cầu & Best Practices với người dùng, sẵn sàng sang `/plan`

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

Sau các phiên bản v1–v4.1, extension đã hỗ trợ xem nhanh P114, điền Thông tin ra viện (13 trường), gán ký Tờ bìa BA (`P478`), tạo & gán ký Giấy chuyển tuyến (`P054`), và Speed Dial góc dưới-trái. Tuy nhiên trong vận hành thực tế tại Bệnh viện Hữu nghị Việt Đức, còn 7 điểm vướng mắc cần hoàn thiện:

1. **Giới hạn tên miền:** Extension mới chỉ chạy trên `http://10.212.1.100:2320` / `:2301`, chưa hoạt động khi bác sĩ truy cập qua tên miền `https://his.vdug.org`.
2. **Thiếu tự động điền "Thời gian ra viện:":** Bác sĩ vẫn phải nhập tay `11:00:00` của ngày hôm nay vào ô `Thời gian ra viện:` trong modal `Thông tin ra viện`.
3. **Gộp chung setting bác sĩ lãnh đạo:** Thực tế `Tên trưởng khoa*` và `Thủ trưởng đơn vị*` thường không trùng người, nhưng phần Cài đặt hiện chỉ cho chọn 1 bác sĩ dùng chung cho cả 2 ô.
4. **Ký Tờ bìa BA chưa kèm Mục B:** Khi bấm `Gán ký Tờ bìa BA`, mới chỉ gán ký `P478` (`EMR_BA001.1`, `baoCaoId: 1002`), bác sĩ vẫn phải mở riêng `Mục B - Tổng kết Bệnh án` (`P116` / `EMR_BA002.2`, `baoCaoId: 493`) để ký thêm một lượt.
5. **Chưa tự động điền cửa sổ Hội chẩn:** Khi lập Biên bản hội chẩn (`/bien-ban-hoi-chan/them-moi`), bác sĩ phải nhập lặp lại nhiều nội dung mẫu (Tóm tắt trước PT, Xét nghiệm, Chủ trì/Thư ký/PTV, các trường `.................`).
6. **Chưa có nút gán ký nhanh `Trích biên bản hội chẩn` (`P205`):** Sau khi tạo Biên bản hội chẩn, bác sĩ phải vào màn hình chi tiết in để trình ký thủ công `trich_bien_ban`.
7. **UI/UX cần phân tách rõ luồng nghiệp vụ:** Số lượng nút/section tăng lên dễ gây rối nếu đặt chung một danh sách phẳng; cần tách 2 Tab rõ ràng: **Tab 1 (`Ra viện + Chuyển tuyến`)** và **Tab 2 (`Làm Hội chẩn`)**.

---

## 2. GIẢI PHÁP ĐỀ XUẤT & PHÂN TÍCH TỪ LOG THỰC TẾ

### 2.1. Hỗ trợ đa tên miền (`10.212.1.100` + `https://his.vdug.org`)
- **Cơ chế gốc (Origin-Aware Architecture):**
  - Chuyển từ cặp hằng số đơn lẻ `HIS_WEB_ORIGIN` / `HIS_API_ORIGIN` sang bảng ánh xạ `HIS_ORIGIN_PAIRS`:
    - `http://10.212.1.100:2320` ↔ `http://10.212.1.100:2301`
    - `https://his.vdug.org` ↔ `https://his.vdug.org` (reverse proxy cùng domain cho `/api/his/v1/...`)
  - Cập nhật `manifest.json`: bổ sung `https://his.vdug.org/*` vào `host_permissions`, `content_scripts.matches`, và `web_accessible_resources.matches` (giữ nguyên nguyên tắc least-privilege, tuyệt đối không dùng `<all_urls>`).
  - Cập nhật `chrome.webRequest.onSendHeaders` trong `service-worker.js` lắng nghe cả `http://10.212.1.100:2301/api/*` và `https://his.vdug.org/api/*`.
  - Lưu Bearer token **tách biệt theo origin** (hoặc key theo `apiOrigin`) để tránh xung đột session khi bác sĩ mở song song cả IP nội bộ và `his.vdug.org`.
  - Cập nhật `url-parser.js` nhận diện mọi origin hợp lệ trong `HIS_ORIGIN_PAIRS`, đồng thời hỗ trợ trích xuất `nbDotDieuTriId` trên cả route bệnh nhân (`/chi-tiet-nguoi-benh-noi-tru/{id}`) lẫn route hội chẩn (`/bien-ban-hoi-chan/them-moi?nbDotDieuTriId={id}` và `/bien-ban-hoi-chan/chi-tiet/{id}`).

### 2.2. Tự động điền "Thời gian ra viện:" = `11:00:00` ngày hôm nay
- Bổ sung trường `thoiGianRaVien` vào `DISCHARGE_FIELD_SPECS` (tổng 14 trường trong modal `Thông tin ra viện`, áp dụng cho cả 2 chế độ `Ra viện` và `Chuyển tuyến`).
- Tự động tính ngày hiện tại theo múi giờ `Asia/Bangkok` (`+07:00`) với định dạng **`DD/MM/YYYY 11:00:00`** (ví dụ `02/12/2026 11:00:00`).
- **Xử lý AntD v4 DatePicker an toàn:** Dùng native `HTMLInputElement.prototype.value` setter + sự kiện `input`/`change` + nhấn `Enter` hoặc click `.ant-picker-ok > button` trong portal `.ant-picker-dropdown` (và luôn tránh dispatch `Escape` nổi bọt làm đóng modal). Vẫn tham gia kiểm tra dữ liệu đã có (`occupiedFields`) để người dùng chọn *Chỉ điền ô trống* hoặc *Ghi đè tất cả*.

### 2.3. Tách riêng Setting "Tên trưởng khoa*" và "Thủ trưởng đơn vị*"
- Tách cấu trúc `dischargeSettings` thành:
  - `departmentHeadCode` / `departmentHeadName` (mặc định `VD01207 - Vũ Văn Cường`)
  - `hospitalDirectorCode` / `hospitalDirectorName` (mặc định `VD01207 - Vũ Văn Cường`)
- Tự động migrate dữ liệu cũ (`doctorCode` / `doctorName`) sang cả 2 khóa mới để người dùng nâng cấp không bị mất cài đặt.
- Cập nhật giao diện Settings trong Popup có 2 cụm tìm kiếm/chọn từ danh mục nhân viên HIS (`GET_STAFF_DIRECTORY`) và nhập thủ công độc lập nhau.

### 2.4. Gán ký Tờ bìa BA (`P478`) kết hợp Mục B (`P116` - từ `gan-ki-muc-B/`)
- **Endpoint & Tham số đã xác minh từ log thực tế:**
  - Chọn phiếu từ `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{id}`:
    1. `P478` (`EMR_BA001.1`, `baoCaoId: 1002`, `api/his/v1/nb-benh-an-to-bia`)
    2. `P116` (`EMR_BA002.2`, `baoCaoId: 493`, `api/his/v1/nb-benh-an-muc-b`, 3 cấp ký, cấp 1 `BÁC SĨ ĐIỀU TRỊ` - `QK003`)
  - Với Mục B (`P116`):
    1. Layer 1 & Layer 2 idempotency (`phieu-in` + `GET /api/his/v1/nb-benh-an-muc-b/{id}?baoCaoId=493&maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P116&nbDotDieuTriId={id}&khongIn=false`).
    2. `PUT /api/his/v1/nb-benh-an-muc-b/{id}` (kèm `duLieu1: { thanhTien: null }` và các query params Editor).
    3. `POST /api/his/v1/nv-lich-su-ky/trinh-ky` với `baoCaoId: 493`, `soPhieu: String(id)`, `nbDotDieuTriId: String(id)`, `duLieu` (flatten 1 cấp object như `cdhaTdcn_*`, `congThucMau_*`, `giaiPhauBenh_*`, `sanKhoa_*`, `sinhHoaMau_*`, `viSinh_*`, `xetNghiemKhac_*`), `chuKySo: 1, viTri: 1, nguoiKyId` (từ JWT đang đăng nhập).
- **Hành vi gộp 1 nút `Gán ký Tờ bìa BA + Mục B`:**
  - Thực hiện tuần tự, **tự động bỏ qua phiếu nào đã ký sẵn**, chỉ ký phiếu còn thiếu, và trả về trạng thái rõ ràng cho từng phiếu (`P478` và `P116`).

### 2.5. Tự động điền Hội chẩn (`Hoi chan/`)
- **Cơ chế:** DOM Auto-fill trên màn hình tạo/sửa Hội chẩn (`/bien-ban-hoi-chan/them-moi?nbDotDieuTriId={id}` hoặc cửa sổ tương ứng trên HIS) — **tuyệt đối không tự bấm Lưu**. Hỗ trợ kiểm tra ô đã có dữ liệu và modal xác nhận ghi đè tương tự luồng Ra viện.
- **Dữ liệu điền (đã xác minh từ `POST /api/his/v1/nb-bien-ban-hoi-chan` và làm sạch theo xác nhận):**
  - **Thông tin chọn (Select/Dropdown):**
    - `Loại hội chẩn`: Hội chẩn phẫu thuật (`30`)
    - `Cấp hội chẩn`: (`10`)
    - `Tiên lượng`: (`10`)
    - `Loại PTTT`: (`20`)
    - `Chủ trì`, `Phẫu thuật viên chính (PTV)`, `Thư ký`: Lấy từ cài đặt Hội chẩn (mặc định `Thư ký` theo người đang đăng nhập nếu không chỉ định riêng; `Chủ trì` / `PTV` có thể cấu hình độc lập như `VD01244 - Đỗ Mạnh Hùng`).
  - **Trường văn bản / lâm sàng:**
    - `Kết quả lâm sàng` (nếu trống): `"xét nghiệm cơ bản"`
    - `Kết quả XQ, CLVT ngực` / trường placeholder: `"................."`
    - `Tóm tắt trước phẫu thuật`: Tự động ghép **Giới tính** (`Nam`/`Nữ`) và **Tuổi** thật của bệnh nhân (lấy từ DOM/API `nb-dot-dieu-tri`), sửa lỗi chính tả chuẩn y khoa:
      > `Bệnh nhân {Nam/Nữ} {tuổi} tuổi, vào viện với lí do. Hiện tại khám thấy:`  
      > `Bệnh nhân tỉnh, da niêm mạc hồng`  
      > `Không phù, không sốt`  
      >  
      > `Tim đều, T1, T2 rõ`  
      > `Phổi không ran thông khí tốt`  
      > `Bụng mềm, gan lách không to`
    - `Xét nghiệm`: `"Các xét nghiệm trong giới hạn bình thường"`
    - `Chẩn đoán trước phẫu thuật`: `"................."`
    - `Phương pháp phẫu thuật`: `"Phẫu thuật ................."`
    - `Ý kiến thông qua mổ`: `"................."`
    - Hỗ trợ fallback điền `Tiền sử bản thân` / `Tiền sử gia đình` / `Toàn thân` / `Các bộ phận` nếu HIS chưa tự nạp từ Mục A.

### 2.6. Button "Gán ký Trích biên bản hội chẩn" (`P205` - từ `Ki-Trich-Bien-Ban-HC/`)
- **Luồng API đã xác minh từ log thực tế:**
  1. Gọi `GET /api/his/v1/nb-bien-ban-hoi-chan?page=0&size=10&dsTrangThaiHoiChan=0%2C150&nbDotDieuTriId={patientId}` để lấy danh sách Biên bản hội chẩn của bệnh nhân (sắp xếp mới nhất trước).
  2. Kiểm tra từng biên bản (ưu tiên biên bản mới nhất) qua `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{patientId}?maManHinh=023&maViTri=02301&chiDinhTuDichVuId={bienBanHoiChanId}` → tìm phiếu `ma: "P205"` (`maBaoCao: "trich_bien_ban"`, `baoCaoId: 41`, `loaiBieuMau: 10`, cấp 1 `THƯ KÝ` - `quyenKyTiepTheoId: 3`).
  3. **Hiển thị có điều kiện:** Nút `Gán ký Trích biên bản hội chẩn` **chỉ hiển thị / kích hoạt khi tồn tại Biên bản hội chẩn chưa được gán ký P205** (`trangThai === 0`). Nếu chưa có BBHC hoặc tất cả đã ký, hiển thị trạng thái tương ứng và ẩn/disable nút ký.
  4. Khi bấm gán ký trên biên bản mới nhất chưa ký:
     - Gọi `GET /api/his/v1/nb-bien-ban-hoi-chan/trich-bien-ban?id={bienBanHoiChanId}&maBaoCao=trich_bien_ban` để lấy `baoCaoDaInId` (`data[0].id`).
     - Gọi `POST /api/his/v1/nv-lich-su-ky/trinh-ky` với `{ baoCaoDaInId, trinhKyVaiTroId: null, nguoiKyId }` (`nguoiKyId` từ JWT đang đăng nhập).
     - Gọi lại `phieu-in` với `chiDinhTuDichVuId={bienBanHoiChanId}` để xác nhận `trangThai >= 10`.

### 2.7. Tối ưu UI/UX phân 2 Tab trên Floating Widget & Toolbar Popup
- Áp dụng **WAI-ARIA Tabs Pattern** bên trong cùng một Shadow Root (cho Widget) và `popup.html` (cho Popup):
  - `role="tablist"` với 2 `<button type="button" role="tab">` hỗ trợ `aria-selected`, roving `tabindex` (`0` / `-1`), phím `ArrowLeft` / `ArrowRight` / `Home` / `End` và cô lập `Escape` trong Shadow DOM.
  - **Tab 1 — `Ra viện + Chuyển tuyến`:**
    - Địa chỉ bệnh nhân + nút Copy nhanh
    - Thông tin Phẫu thuật mới nhất (`P114`: Chẩn đoán, Tên PT, nút Copy)
    - Chế độ (`Ra viện` | `Chuyển tuyến`), Mẫu diễn biến (`Lưng` | `Cổ`), nút `Điền thông tin ra viện` (bao gồm `Thời gian ra viện = 11:00:00 hôm nay`)
    - `Tờ bìa BA + Mục B` (`P478` + `P116`): badge trạng thái từng phiếu + nút `Gán ký Tờ bìa BA + Mục B` + nút `Mở Tờ bìa BA`
    - `Giấy chuyển tuyến` (`P054`): badge trạng thái + nút `Tạo & Ký Giấy chuyển tuyến`
  - **Tab 2 — `Làm Hội chẩn`:**
    - Trạng thái Biên bản hội chẩn hiện có của bệnh nhân (số biên bản mới nhất, trạng thái ký P205)
    - Nút `Điền thông tin Hội chẩn` (DOM Auto-fill trên màn hình Hội chẩn)
    - Nút `Gán ký Trích biên bản hội chẩn` (`P205` — chỉ hiển thị/bật khi có BBHC chưa gán ký)
  - **Settings View (Popup):**
    - Mẫu diễn biến mặc định (`Lưng` | `Cổ`)
    - Tách riêng `Tên trưởng khoa*` và `Thủ trưởng đơn vị*`
    - Cấu hình bác sĩ Hội chẩn (`Chủ trì`, `Phẫu thuật viên chính`, `Thư ký`)
  - **Speed Dial góc dưới-trái:** Giữ launcher thu gọn mặc định; khi mở bung các nút trigger chính dẫn thẳng tới card đúng Tab tương ứng để giảm thao tác bấm.

---

## 3. ĐỐI TƯỢNG SỬ DỤNG
- **Primary:** Bác sĩ, điều dưỡng thao tác hồ sơ bệnh án nội trú trên cả `http://10.212.1.100:2320` và `https://his.vdug.org`.

---

## 4. BEST PRACTICES ÁP DỤNG (TỪ RESEARCH)

| Hạng mục | Best Practice áp dụng |
|---|---|
| **MV3 Multi-Domain Security** | Khai báo tường minh từng origin hợp lệ trong `host_permissions`, `content_scripts.matches` và `web_accessible_resources.matches` (không dùng `<all_urls>`); tách Bearer token theo origin để tránh lẫn phiên giữa IP nội bộ và `his.vdug.org`. |
| **WAI-ARIA Tabs trong Shadow DOM** | Đặt `role="tablist"`, `role="tab"` (`<button type="button">`) và `role="tabpanel"` trong cùng một Shadow Root để `aria-controls` / `aria-labelledby` hoạt động đúng; áp dụng roving `tabindex` và điều hướng bàn phím `ArrowLeft/Right`, `Home/End`. |
| **AntD v4 DatePicker & Modal Automation** | Dùng native prototype value setter + bubbling `input`/`change` cho `<input>` bên trong `.ant-picker`; tìm `.ant-picker-dropdown` ở cấp `document.body` (portal); không bao giờ dispatch `Escape` nổi bọt bên trong `.ant-modal-wrap`. |
| **Idempotency & Pure Shared Domain** | Tách logic thuần (origin resolver, Mục B payload builder, Hội chẩn template builder, Trích BBHC selector) vào `extension/src/shared/` (không DOM/window) để chạy đồng nhất trên Service Worker, Content Script và Node.js `node:test`. |

---

## 5. PHẠM VI TÍNH NĂNG (MVP vs BACKLOG)

### 🚀 MVP (Bắt buộc có):
- [ ] Hỗ trợ đa domain `http://10.212.1.100:2320` (:2301) và `https://his.vdug.org` xuyên suốt `manifest.json`, `webRequest`, token storage theo origin, sender validation, API callers và `url-parser.js` (gồm cả route `/bien-ban-hoi-chan/...`).
- [ ] Tự động điền `Thời gian ra viện:` = `DD/MM/YYYY 11:00:00` ngày hôm nay (`Asia/Bangkok`) trong modal `Thông tin ra viện`.
- [ ] Tách riêng cài đặt `Tên trưởng khoa*` và `Thủ trưởng đơn vị*` (cùng mặc định `VD01207 - Vũ Văn Cường`, có migration cài đặt cũ).
- [ ] Nâng cấp nút `Gán ký Tờ bìa BA` thành gán ký kép `P478` (`1002`) + Mục B `P116` (`493` - `/nb-benh-an-muc-b`), tự động bỏ qua phiếu đã ký.
- [ ] Tự động điền DOM cho cửa sổ/trang Hội chẩn theo mẫu đã chuẩn hóa (lấy động Giới tính + Tuổi, sửa chính tả, không tự bấm Lưu) + cài đặt bác sĩ Hội chẩn.
- [ ] Bổ sung kiểm tra trạng thái & nút `Gán ký Trích biên bản hội chẩn` (`P205` / `trich_bien_ban` / `baoCaoId: 41`), chỉ hiển thị khi có Biên bản hội chẩn mới nhất chưa gán ký.
- [ ] Thiết kế lại UI/UX theo 2 Tab (`Ra viện + Chuyển tuyến` và `Làm Hội chẩn`) chuẩn WAI-ARIA trên cả Floating Widget và Toolbar Popup.
- [ ] Bộ test `node:test` đầy đủ (unit + replay log từ `gan-ki-muc-B/`, `Hoi chan/`, `Ki-Trich-Bien-Ban-HC/`) đảm bảo không hồi quy các tính năng v1–v4.1.

### 🎁 Backlog (Cân nhắc sau nếu cần):
- [ ] Cho phép người dùng chọn từ danh sách nếu một đợt điều trị có nhiều Biên bản hội chẩn chưa ký `P205` (hiện tại tự chọn bản mới nhất).
- [ ] Hỗ trợ mở rộng cho `P126` (`EMR_BA005.2`) nếu có chuyên khoa không dùng `P116` (`493`).

---

## 6. RỦI RO & LƯU Ý KỸ THUẬT
- **DOM thật của màn hình Hội chẩn & ô DatePicker `Thời gian ra viện:`:** Cần kiểm tra selector thực tế trên HIS (tương tự như lần debug modal `Thông tin ra viện` thiếu `.ant-modal-title`) trước/trong quá trình test trực tiếp trên Chrome.
- **Route Hội chẩn mới:** `/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId={id}` có thể truyền `nbDotDieuTriId` qua query string hoặc mở trong modal trên trang bệnh nhân — locator và URL parser cần hỗ trợ cả 2 trường hợp.
- **Độ dài & khả năng cuộn trên màn hình nhỏ (720p/768p):** Phân 2 Tab sẽ giúp `.card` và `popup.html` ngắn gọn hơn đáng kể so với hiện tại, nhưng vẫn cần giữ `max-height: calc(100vh - 220px)` và sticky header trên Widget.

---

## 7. BƯỚC TIẾP THEO
→ Chạy `/plan` để lập kế hoạch kiến trúc chi tiết từng Phase, chuẩn bị DOM capture (nếu cần cho ô `Thời gian ra viện` / form Hội chẩn) và triển khai.
