# 💡 BRIEF: Cụm 4 Thao tác Chuẩn bị mổ trên Tab "Làm Hội chẩn" (v5.6)

**Ngày tạo:** 2026-12-03
**Trạng thái:** Approved — Ready for `/plan`

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT
Trong quy trình chuẩn bị người bệnh trước phẫu thuật cột sống trên HIS (`10.212.1.100:2320` & `his.vdug.org`), bác sĩ phải thao tác thủ công lặp lại qua nhiều màn hình:
- Chuỗi 3 bước tuần tự trên **cùng 1 Tờ điều trị chuẩn bị mổ** (`Chăm sóc cấp 2 → Thụt tháo → Thuốc cbm cs + gán ký P088`):
  1. Tạo Tờ điều trị **Chăm sóc cấp 2** (chọn **Mổ lưng** hoặc **Mổ cổ** và **Ngày y lệnh**).
  2. Kê thủ thuật **Thụt tháo** (`09090090`) vào đúng Tờ điều trị vừa tạo (không gán ký).
  3. Kê bộ thuốc **`boChiDinhId: 21605`** tại Kho lẻ thuốc nội trú, điền **`Ý kiến trưởng khoa: "Đồng ý"`**, và gán ký cấp 1 (**Bác sĩ điều trị**) tờ **`P088`**.
- Bước thứ 4 độc lập: tạo 1 Tờ điều trị **Suất ăn** riêng (`06:00:00`, diễn biến `"suất ăn"`), kê bữa **`PT00.Trưa`**, rồi gán ký cấp 1 **`P088`**.

**Mục tiêu v5.6:** Đưa cụm **4 thao tác chuẩn bị mổ** lên **đầu Tab 2 (`Làm Hội chẩn`)** ở cả **Popup** lẫn **Floating Widget** (hiển thị trên 2 nhóm màn hình hiện có là `/chi-tiet-nguoi-benh-noi-tru/{id}` và `/bien-ban-hoi-chan/...`), chạy hoàn toàn qua background API và **không tự reload trang HIS** để bác sĩ bấm liên hoàn `Chăm sóc cấp 2 → Thụt tháo → Thuốc cbm cs → Suất ăn` nhanh chóng, đúng trình tự bắt buộc và chống bấm đúp.

---

## 2. GIẢI PHÁP ĐỀ XUẤT & STATE MACHINE CHI TIẾT

### 2.1. Bố cục UI & Giá trị mặc định ở đầu Tab 2 (`Làm Hội chẩn` — Popup & Floating Widget)
- Đặt section mới (`#preop-prep-section` / `.preop-prep-section`) ở **trên cùng của `#panel-consultation`**, ngay phía trên khu `Tự động điền Hội chẩn`.
- **Giá trị chọn sẵn mặc định khi mở:**
  - Dropdown **`Ngày y lệnh`** (của `Chăm sóc cấp 2`, gồm 6 lựa chọn `0..5`): mặc định **`Hôm nay` (`offset = 0`)**.
  - Segmented toggle **`Chăm sóc cấp 2`** (`Mổ lưng` | `Mổ cổ`): mặc định **`Mổ lưng`** (đồng bộ với cài đặt mặc định `Lưng / Cổ` của extension).
  - Dropdown ngày của **`Suất ăn`** (cùng cấu trúc 6 lựa chọn `0..5`): mặc định **`+1 ngày / Ngày mai` (`offset = 1`)**.
- **Không reload hoặc điều hướng trang HIS** sau bất kỳ bước nào; phản hồi trực tiếp tại chỗ qua `status-slot` (`aria-live="polite"`) với 3 mức màu:
  - **Xanh (Thành công):** hoàn tất bước hiện tại.
  - **Vàng (Cảnh báo):** ví dụ `Agatop - 133ml` hết tồn kho trong khi vẫn kê `Seduxen - 5mg`, hoặc chặn trùng `Thụt tháo`.
  - **Đỏ (Lỗi):** mất token/quyền ký, sai trạng thái quy trình, hết toàn bộ thuốc trong bộ, hoặc lỗi kết nối HIS.

---

### 2.2. Strict 3-Step Sequential State Machine (`Chăm sóc cấp 2 → Thụt tháo → Thuốc cbm cs`)
- Bắt buộc tuân thủ thứ tự cứng **`Chăm sóc cấp 2 → Thụt tháo → Thuốc cbm cs`**:
  - **Tuyệt đối không tự tạo tờ điều trị lẻ** ở bước 2 (`Thụt tháo`) hoặc bước 3 (`Thuốc cbm cs`).
  - **Không dùng lại** các tờ điều trị cũ sẵn có trên HIS.
  - **Không bỏ qua `Thụt tháo`**, và **100% ca chốt ký `P088` ở bước `Thuốc cbm cs`** (không cần nút ký `P088` phụ).
- **Bảng chuyển trạng thái** (lưu trong `chrome.storage.session` theo `(apiOrigin, patientId, signerNhanVienId)` và kiểm tra ở **cả 2 lớp: UI disabled state + Service Worker stage guard**):

| `stage` | Ý nghĩa | `Chăm sóc cấp 2` | `Thụt tháo` | `Thuốc cbm cs` |
|---|---|---|---|---|
| `IDLE` | Chưa tạo tờ CS cấp 2 cho BN trong phiên | **Enabled** | Disabled | Disabled |
| `CARE_CREATED` | Đã tạo tờ `toDieuTriId` từ Bước 1 (chưa kê thụt tháo) | Disabled *(chống tạo đúp tờ)* | **Enabled** | Disabled |
| `ENEMA_ORDERED` | Đã kê `Thụt tháo` vào `toDieuTriId` (chờ thuốc + ký `P088`) | Disabled | Disabled | **Enabled** |
| `COMPLETED` | Đã kê thuốc + điền `"Đồng ý"` + ký `P088` xong | Disabled | Disabled | Disabled |

*(Ghi chú phục hồi: nếu ở bước `Thuốc cbm cs` cả bộ thuốc `21605` đều hết tồn kho nên chưa ký khóa `P088`, giữ nguyên `stage = "ENEMA_ORDERED"` kèm cảnh báo để bác sĩ thử lại sau khi kho có thuốc).*

---

### 2.3. Chi tiết luồng API Bước 1 — `Chăm sóc cấp 2` (`Mổ lưng` | `Mổ cổ`)
Đối chiếu từ [cham-soc-cap-2-mo-co](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/cham-soc-cap-2-mo-co/_session_info.txt) & [cham-soc-cap-2-mo-LUNG](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/cham-soc-cap-2-mo-LUNG/_session_info.txt):
1. Kiểm tra `stage === "IDLE"` (từ chối nếu đang có tờ chưa hoàn tất hoặc đã hoàn tất).
2. Tính `thoiGianYLenh` = `thoiGianThucHienYLenh` = `<YYYY-MM-DD từ dropdown> <HH:mm:ss thực tế hiện tại lúc bấm>` (local time Việt Nam, không dùng `.toISOString()`).
3. Đọc `signer.nhanVienId` từ JWT; tải ngữ cảnh BN:
   - `GET /api/his/v1/nb-dot-dieu-tri/{patientId}`
   - `GET /api/his/v1/nb-dot-dieu-tri/noi-tru/{patientId}`
   - `GET /api/his/v1/nb-chi-so-song?nbDotDieuTriId={patientId}` (chỉ số sống mới nhất)
   - `GET /api/his/v1/nb-to-dieu-tri/tong-hop?nbDotDieuTriId={patientId}&dsKhoaChiDinhId={khoaId}&dsLoai=10` (cấu trúc chẩn đoán ICD)
4. Kiểm tra `GET /api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri?nbDotDieuTriId={patientId}&khoaChiDinhId={khoaId}&tuThoiGian={thoiGianYLenh}`.
5. Gọi `POST /api/his/v1/nb-to-dieu-tri` (`loai: 10`, `cheDoChamSocId: 2`, `theoDoiDacBiet: false`, `bacSiDieuTriId: signer.nhanVienId`, `bacSiTrucId: signer.nhanVienId`, `khoaChiDinhId: khoaId`):
   - **Mổ lưng:** `dienBienBenh = "BỆNH NHÂN CÓ LỊCH MỔ, NHỊN ĂN, VỆ SINH THÂN THỂ. 01 ÁO NẸP CỘT SỐNG THẮT LƯNG CỨNG."`
   - **Mổ cổ:** `dienBienBenh = "BỆNH NHÂN CÓ LỊCH MỔ, NHỊN ĂN, VỆ SINH THÂN THỂ. 01 COLIER CỔ"`
6. Lưu `{ stage: "CARE_CREATED", toDieuTriId, thoiGianYLenh, templateCase }` vào `chrome.storage.session`.

---

### 2.4. Chi tiết luồng API Bước 2 — `Thụt tháo` (Không gán ký)
Đối chiếu từ [flow-thut-thao](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/flow-thut-thao/_session_info.txt):
1. **Stage Guard:** Yêu cầu `stage === "CARE_CREATED"` và `toDieuTriId` hợp lệ (từ chối ngay nếu chưa qua Bước 1).
2. **Chặn kê đúp (`Check-Before-Act`):**
   - Gọi `GET /api/his/v1/nb-dv-cdha-tdcn-pt-tt/tong-hop?nbDotDieuTriId={patientId}&dsTrangThaiHoan=0,10,20,40,42&dsChiDinhTuDichVuId={toDieuTriId}&chiDinhTuLoaiDichVu=210`.
   - Nếu trên `toDieuTriId` đã có dịch vụ `09090090` (`Thụt tháo`, `dichVuId: 17891`): không gọi `POST` tạo trùng, chuyển `stage = "ENEMA_ORDERED"`, và trả cảnh báo vàng `"Đã có Thụt tháo trên tờ điều trị này"`.
3. **Tạo chỉ định Thụt tháo:**
   - Tra cứu dịch vụ: `GET /api/his/v1/dm-dv-ky-thuat/tong-hop?...&timKiem=09090090` (lấy `dichVuId: 17891`, `ma: "09090090"`, `loaiDichVu: 40`, `maNhomDichVuCap1: "TT"`, `phanLoaiPtTt: 30`, `dsPhongThucHien`, `dsLoaiHinhThanhToan`).
   - Lấy quầy tiếp đón: `GET /api/his/v1/dm-quay-tiep-don/theo-tai-khoan?active=true&dsCoSoKcbId=1` (lấy `quayTiepDonId`, ví dụ `193`).
   - Chọn động `phongThucHienId` khớp mã khoa BN (ví dụ khoa `B015` → mã phòng `B015.TTPT`, `phongId: 2706`) và `loaiHinhThanhToanId` có `uuTien` cao nhất phù hợp `loaiDoiTuongId` của BN (ví dụ `BHDV`, `id: 2`).
   - Gọi `POST /api/his/v1/nb-dv-cdha-tdcn-pt-tt/tinh-tien` → `POST /api/his/v1/nb-dv-cdha-tdcn-pt-tt` (`soLuong: 1`, `chiDinhTuDichVuId: toDieuTriId`, `chiDinhTuLoaiDichVu: 210`, `thoiGianThucHien: thoiGianYLenh`).
4. Cập nhật `stage = "ENEMA_ORDERED"`.

---

### 2.5. Chi tiết luồng API Bước 3 — `Thuốc cbm cs` (Bộ `21605` + `"Đồng ý"` + Ký `P088`)
Đối chiếu từ [flow-cho-thuoc](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/flow-cho-thuoc/_session_info.txt) & [flow-ganki-to-dieutri-cho-cbmcs](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/flow-ganki-to-dieutri-cho-cbmcs/_session_info.txt):
1. **Stage Guard:** Yêu cầu `stage === "ENEMA_ORDERED"` và `toDieuTriId` hợp lệ.
2. **Xác định kho & tải Bộ chỉ định `boChiDinhId: 21605`:**
   - Gọi `GET /api/his/v1/kho-thiet-lap-chon-kho/theo-tai-khoan?...&loaiDichVu=90` để chọn `Kho lẻ thuốc nội trú` (ưu tiên `ma === "KL"` / `id === 402`).
   - Gọi `PUT /api/his/v1/kho-ton-kho/tong-hop?page=0&size=50` với `{"boChiDinhId": 21605, "khoId": khoId, "nbDotDieuTriId": patientId, ...}`:
     - **`Agatop - 133ml`** (`dichVuId: 46161`, `ma: "26.13124.4"`): `soLan1Ngay: 1`, `soLuong1Lan: 1`, `soLuongChiDinh: 1`, `soNgay: 1`, `cachDung: "Ngày 1 lần"`.
     - **`Seduxen - 5mg`** (`dichVuId: 46074`, `ma: "26.11021.1"`): `soLan1Ngay: 1`, `soLuong1Lan: 2`, `soLuongChiDinh: 2`, `soNgay: 1`, `cachDung: "Ngày 1 lần"`.
3. **Kiểm tra tồn kho từng phần & chống kê đúp:**
   - Gọi `GET /api/his/v1/nb-dv-thuoc/tong-hop?nbDotDieuTriId={patientId}&chiDinhTuDichVuId={toDieuTriId}&dsChiDinhTuLoaiDichVu=210` để bỏ qua thuốc đã có sẵn trên tờ điều trị.
   - Lọc thuốc có `soLuongKhaDung >= soLuongChiDinh`:
     - Nếu 1 thuốc hết kho (như `Agatop - 133ml` có `soLuongKhaDung: 0` trong trace): bỏ qua thuốc hết hàng, tiếp tục kê thuốc còn hàng và ghi nhận cảnh báo vàng.
     - Nếu toàn bộ thuốc trong bộ `21605` đều hết kho và tờ chưa có thuốc nào: dừng quy trình, giữ ở `ENEMA_ORDERED`, **không** ký khóa `P088`, và trả cảnh báo/lỗi hết tồn kho.
   - Với các thuốc cần kê: gọi `POST /api/his/v1/nb-dv-thuoc/tinh-tien` → `POST /api/his/v1/nb-dv-thuoc` (`loaiDonThuoc: 20`) → `POST /api/his/v1/nb-dv-thuoc/tuong-tac-thuoc`.
4. **Cập nhật `Ý kiến trưởng khoa: "Đồng ý"` & Gán ký cấp 1 tờ `P088` (chỉ ký `P088`, không ký `P058`):**
   - `PATCH /api/his/v1/nb-to-dieu-tri/{toDieuTriId}` cập nhật `"yKienTruongKhoa": "Đồng ý"`.
   - Pre-check `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{patientId}?maManHinh=007&maViTri=00701&chiDinhTuDichVuId={toDieuTriId}&dsChiDinhTuLoaiDichVu=210` kiểm tra `P088` (`baoCaoId: 369`, `maBaoCao: "EMR_BA077"`, `soPhieu: "{toDieuTriId}"`).
   - `GET /api/his/v1/nb-to-dieu-tri/to-dieu-tri/{toDieuTriId}?...` lấy `duLieu`.
   - `PATCH /api/his/v1/nb-to-dieu-tri` (`[sheetPayload]`) → `POST /api/his/v1/nv-lich-su-ky/trinh-ky` (`baoCaoId: 369`, `soPhieu: "{toDieuTriId}"`, `nbDotDieuTriId`, `duLieu`, `chuKySo: 1`, `viTri: 1`, `nguoiKyId: signer.nhanVienId`) → `PUT /api/his/v1/nb-dich-vu/stt-hien-thi`.
   - Post-check `phieu-in` xác nhận `P088` đã ký (`trangThai > 0`) và chuyển `stage = "COMPLETED"`.

---

### 2.6. Chi tiết luồng API Bước 4 (Độc lập) — `Suất ăn` (`PT00.Trưa` + Ký `P088`)
Đối chiếu từ [suat-an-1](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/suat-an-1/_session_info.txt) & [suat-an-2](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/suat-an-2/_session_info.txt):
- **Thành phần UI:** Dropdown 6 ngày (`Hôm nay` + `1..5 ngày sau`, **mặc định chọn sẵn `+1 ngày / Ngày mai`**) + nút **`Suất ăn`**.
- **Quy tắc cố định:**
  - Giờ y lệnh & thực hiện luôn cố định **`06:00:00`** trên ngày được chọn (`<YYYY-MM-DD> 06:00:00` cho `nb-to-dieu-tri` và `<YYYY-MM-DD>T06:00:00+07:00` cho `nb-dv-suat-an`).
  - `dienBienBenh`: cố định đúng chuỗi **`"suất ăn"`** (không thay đổi).
  - Bữa ăn: cố định **`PT00.Trưa`** (`PT00.Trưa:Chế độ tiền phẫu thuật và chế độ khởi động ruột`, `dichVuId: 25236`, `loaiBuaAnId: 2`, `soLuong: 1`).
- **Luồng API trọn gói (độc lập với `stage` của chuỗi 1–3):**
  1. Chống đặt trùng suất ăn cùng ngày đã tạo thành công trên phiên của BN (`mealOrderedDates` trong session).
  2. Kiểm tra `ton-tai-to-dieu-tri` và tạo **1 Tờ điều trị mới riêng** qua `POST /api/his/v1/nb-to-dieu-tri` (`loai: 10`, `cheDoChamSocId: 2`, `dienBienBenh: "suất ăn"`, `thoiGianYLenh: "<YYYY-MM-DD> 06:00:00"`).
  3. Tra cứu `GET /api/his/v1/dm-dv-ky-thuat/tong-hop?...&dsLoaiDichVu=50&timKiem=pt00&thoiGianThucHien=<YYYY-MM-DD> 06:00:00` (khớp `ma === "PT00.Trưa"`, fallback `dichVuId: 25236`).
  4. Tính tiền & chỉ định: `POST /api/his/v1/nb-dv-suat-an/tinh-tien` → `POST /api/his/v1/nb-dv-suat-an` (`loaiBuaAnId: 2`, `loaiChiDinh: 0`, `soLuong: 1`, `thoiGianThucHien: "<YYYY-MM-DD>T06:00:00+07:00"`).
  5. Tự động gán ký cấp 1 (`Bác sĩ điều trị`) phiếu `P088` của tờ điều trị Suất ăn vừa tạo (dùng chung helper ký `P088` với Bước 3).

---

## 3. CODING BEST PRACTICES ÁP DỤNG
1. **Service-Worker-Owned `chrome.storage.session` State Machine (`TRUSTED_CONTEXTS` Preserved):** Giữ nguyên mức bảo mật mặc định `TRUSTED_CONTEXTS` cho `chrome.storage.session` (nơi đang lưu JWT Bearer token của HIS — tuyệt đối không mở `TRUSTED_AND_UNTRUSTED_CONTEXTS` cho content script); đồng bộ stepper state giữa Service Worker, Popup và Content Script thông qua RPC nhẹ (`GET_PREOP_PIPELINE_STATE` + trả `pipelineState` mới nhất trong mỗi response).
2. **Strict Sequential Guard & Per-Patient In-Flight Mutex:** Khóa cứng chuyển trạng thái `IDLE → CARE_CREATED → ENEMA_ORDERED → COMPLETED` ở cả UI và Service Worker kèm mutex theo `(apiOrigin, patientId)` chống bấm đúp hoặc race condition khi bấm liên hoàn.
3. **Idempotency & Check-Before-Act Recovery:** Kiểm tra dịch vụ/thuốc đã tạo và trạng thái chữ ký `P088` trước khi `POST`/`trinh-ky` để an toàn khi mạng chập chờn giữa chừng.
4. **Partial Stock Availability Policy:** Xử lý tách biệt từng thuốc trong bộ `21605`, hoàn tất thuốc còn tồn kho kèm cảnh báo vàng minh bạch.
5. **Timezone-Safe Local Timestamp Builder:** Dựng chuỗi ngày giờ local Việt Nam từ `(year, month, day)` + `(hours, minutes, seconds)` (hoặc `06:00:00`), cấm dùng `.toISOString()` gây lệch ngày lúc `00:00–06:59`.
6. **Dynamic Pricing, Ward/Stock Matching, Zero-Reload Parity & PII Scrubbing:** Luôn gọi `.../tinh-tien`, tự khớp `phongThucHienId` theo `khoa.ma` và `khoId` theo thiết lập tài khoản; giữ nguyên `[hidden] { display: none; }` ở Popup và Shadow DOM Widget; ẩn danh hóa 100% JWT/PII khi trích xuất test fixtures.

---

## 4. TÍNH NĂNG

### 🚀 MVP (Bắt buộc có):
- [ ] **Domain, Date/Time & Stepper Helpers (`extension/src/shared/`):**
  - Helper dựng danh sách 6 ngày (`Hôm nay` + 1..5 ngày sau) với default `offset = 0` (`Chăm sóc cấp 2`) và `offset = 1` (`Suất ăn`), ghép chuỗi local (`YYYY-MM-DD HH:mm:ss` & `YYYY-MM-DDT06:00:00+07:00`).
  - Domain builders/parsers & stage transition table cho Tờ điều trị (`nb-to-dieu-tri`), Thụt tháo (`09090090`), Bộ thuốc `21605` (`Seduxen 5mg` + `Agatop 133ml`), Suất ăn (`PT00.Trưa`), và gán ký `P088`.
- [ ] **Background Orchestrator (`extension/src/background/`):**
  - Xử lý 4 action chuẩn bị mổ + `GET_PREOP_PIPELINE_STATE` với `chrome.storage.session` state theo `(apiOrigin, patientId, signerNhanVienId)`, per-patient lock, strict stage guard, check-before-act chống kê đúp, và shared `P088` signing helper.
- [ ] **UI Tab 2 (`Làm Hội chẩn`) — Popup & Floating Widget:**
  - Đặt cụm 4 thao tác chuẩn bị mổ ở **đầu Tab 2** (trên `Tự động điền Hội chẩn`):
    1. Dropdown `Ngày y lệnh` (6 ngày, default `Hôm nay`) + Toggle `Mổ lưng | Mổ cổ` (default `Mổ lưng`) + nút `Chăm sóc cấp 2`.
    2. Nút `Thụt tháo` (khóa cho tới khi xong Bước 1).
    3. Nút `Thuốc cbm cs` (khóa cho tới khi xong Bước 2).
    4. Dropdown ngày (6 ngày, default `+1 ngày / Ngày mai`) + nút `Suất ăn`.
  - Đồng bộ state giữa Popup & Floating Widget, không reload trang HIS, hiển thị status xanh / vàng / đỏ tại chỗ.
- [ ] **Anonymized Fixtures, Unit Tests & E2E Audit:**
  - Trích xuất fixtures ẩn danh từ 7 thư mục capture + bộ test unit/integration/E2E cho state machine, chống nhảy cóc, chống bấm đúp, partial stock và timezones.

### 🎁 Phase sau (Nice-to-have / Backlog):
- [ ] Tùy biến bộ chỉ định thuốc hoặc chọn bữa Sáng/Tối trong Cài đặt nếu mở rộng sang khoa khác.

---

## 5. ƯỚC TÍNH SƠ BỘ & RỦI RO
- **Độ phức tạp:** 🟡 Trung bình – Khá (tái sử dụng nền tảng JWT/requestHisApi/Shadow DOM/Popup sẵn có; thêm state machine 3 bước + gán ký `P088` dùng chung cho `Thuốc cbm cs` & `Suất ăn`).
- **Rủi ro chính cần kiểm soát khi triển khai:**
  - Bảo mật `chrome.storage.session`: tuyệt đối giữ `TRUSTED_CONTEXTS`, chỉ đồng bộ `pipelineState` qua runtime messaging.
  - Chuẩn hóa payload `nb-to-dieu-tri` khi bệnh nhân mới nhập viện chưa có tờ điều trị cũ nào để tham chiếu chẩn đoán ICD (fallback dựng `dsMoTaChinh`/`dsMoTaKemTheo` trực tiếp từ `nb-dot-dieu-tri/noi-tru/{id}`).

---

## 6. BƯỚC TIẾP THEO
→ Chạy `/plan` để lập kế hoạch triển khai chi tiết theo từng phase.
