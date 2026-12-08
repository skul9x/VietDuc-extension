# Live-HIS Manual QA Checklist — v5.8 Tự động bổ sung Chẩn đoán & Tự vá khi ký P088

**Môi trường kiểm thử:**
- `http://10.212.1.100:2320` (LAN Bệnh viện)
- `https://his.vduh.org` (Tên miền HIS công khai)

**Phạm vi:** Popup (`popup.html` / `popup.js`) và Floating Widget Shadow DOM (`floating-widget.js` / `content-main.js`) tại Tab 2 (`Làm Hội chẩn` -> `Chuẩn bị mổ cột sống`) trên route chi tiết người bệnh nội trú (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`) và chi tiết biên bản hội chẩn.

---

## 1. Happy Path — 0 Request bổ sung (`Tier 1–2` đã đủ `{ ma, ten }`)

Thực hiện trên cả `http://10.212.1.100:2320` và `https://his.vduh.org`:

- [ ] **Điều kiện:** Bệnh nhân đã có tờ điều trị trước đó tại **khoa hiện tại** hoặc `noi-tru` đã có `dsCdChinh` đầy đủ `{ id, ma, ten }`.
- [ ] **Zero Extra Traffic:** Mở Chrome DevTools -> **Network** (lọc `his/v1`) và bấm **`Chăm sóc cấp 2`** hoặc **`Suất ăn`**.
  - Xác nhận có **0 request** `GET /api/his/v1/nb-to-dieu-tri/tong-hop` không kèm `dsKhoaChiDinhId`.
  - Xác nhận có **0 request** `GET /api/his/v1/nb-benh-an-to-bia/{id}`.
- [ ] **Hiển thị xanh (`status-success`):** Popup (`#preop-status`) và Floating Widget (`.preop-status-slot`) hiển thị trạng thái thành công màu xanh, không hiện cảnh báo nguồn fallback, trang HIS **không reload**.

---

## 2. Bệnh nhân mới nhập viện chỉ có Chẩn đoán vào viện / phòng khám / cấp cứu

- [ ] **Điều kiện:** Bệnh nhân mới nhập khoa, chưa có tờ điều trị ở khoa hiện tại (`tong-hop` theo khoa trả `[]`), `noi-tru.dsCdChinh` rỗng nhưng `dsCdVaoVien` / `dsCdVaoVienKemTheo` (hoặc `nb-benh-an-to-bia`) đã có chẩn đoán.
- [ ] **Chạy đủ 4 nút (`Chăm sóc cấp 2 → Thụt tháo → Thuốc cbm cs → Suất ăn`):**
  1. Bấm **`Chăm sóc cấp 2`**: xác nhận `POST /api/his/v1/nb-to-dieu-tri` gửi đầy đủ `dsCdChinh`, `dsCdChinhId`, `dsCdKemTheo`, `dsCdKemTheoId`, `dsMoTaChinh`, `dsMoTaKemTheo`, `moTaChanDoan`, `moTa`.
  2. Bấm **`Thụt tháo`** (`09090090`): chỉ định bình thường, không ký số.
  3. Bấm **`Thuốc cbm cs`**: `POST /api/his/v1/nv-lich-su-ky/trinh-ky` (`P088`) giữ đủ chẩn đoán + thuốc (`dsThuoc`) và `YKienTruongKhoa: "Đồng ý"`.
  4. Bấm **`Suất ăn`**: `POST /api/his/v1/nb-to-dieu-tri` (`"suất ăn"`, `06:00:00`) và `trinh-ky` (`P088`) mang đủ chẩn đoán vào viện.
- [ ] **Cảnh báo nguồn gốc màu vàng (`status-warning`):** Cả **Popup** và **Floating Widget** đều hiển thị cảnh báo vàng ghi rõ nguồn fallback + mã ICD chính (ví dụ: `Đã tự lấy CĐ vào viện (S12.90)...`) và đồng bộ trạng thái qua `PREOP_PIPELINE_UPDATED`, **không reload trang HIS**.

---

## 3. Bệnh nhân chuyển khoa kế thừa chẩn đoán từ khoa cũ

- [ ] **Điều kiện:** Bệnh nhân chuyển từ khoa khác (ví dụ Khoa Cấp cứu `B082` -> PTCS `B015`), khoa hiện tại chưa có tờ điều trị có chẩn đoán, nhưng khoa trước đã có tờ điều trị mang chẩn đoán.
- [ ] **Lazy Cross-Ward Fallback:** Bấm **`Chăm sóc cấp 2`**:
  - Xác nhận DevTools Network gọi `GET /api/his/v1/nb-to-dieu-tri/tong-hop?nbDotDieuTriId={id}&dsLoai=10` (bỏ `dsKhoaChiDinhId`).
  - Xác nhận tờ điều trị tạo mới kế thừa đúng `dsCdChinh` / `dsCdKemTheo` từ tờ điều trị khoa cũ trong cùng đợt.
  - Xác nhận trạng thái màu vàng (`status-warning`) ghi rõ nguồn từ tờ điều trị khoa khác kèm mã ICD.

---

## 4. Tự vá (Self-Healing) tờ điều trị trống chẩn đoán khi retry `Thuốc cbm cs` / `Suất ăn`

- [ ] **Kẹt ở `ENEMA_ORDERED` (`Thuốc cbm cs`):**
  1. Trên bệnh nhân có tờ điều trị `toDieuTriId` đã tạo trước đó bị rỗng chẩn đoán (`dsCdChinh: []`, `dsCdChinhId: []`), bấm **`Thuốc cbm cs`**.
  2. Xác nhận trước khi ký `P088`, extension tự gọi `PATCH /api/his/v1/nb-to-dieu-tri/{toDieuTriId}` để bổ sung đầy đủ chẩn đoán từ chuỗi fallback.
  3. Xác nhận `POST /nv-lich-su-ky/trinh-ky` (`P088`) chứa đủ chẩn đoán + thuốc, không kê trùng thuốc nếu thuốc đã có trên tờ, hoàn tất `COMPLETED` và hiện cảnh báo vàng tự bổ sung chẩn đoán.
- [ ] **Kẹt ở `pendingMealsByDate` (`Suất ăn`):**
  1. Trên ca có `pendingMealsByDate` trỏ tới tờ suất ăn đã tạo bị trống chẩn đoán, bấm lại **`Suất ăn`**.
  2. Xác nhận **không tạo tờ mới** (`0` `POST /nb-to-dieu-tri`) và **không kê trùng suất ăn** nếu `PT00.Trưa` đã có; extension tự `PATCH` bổ sung chẩn đoán rồi ký `P088` thành công với cảnh báo vàng.

---

## 5. Chặn sớm `MISSING_DIAGNOSIS` trên hồ sơ trắng 100% & Kiểm tra hồi quy

- [ ] **Hồ sơ trắng chẩn đoán ở cả 4 tầng:**
  1. Bấm **`Chăm sóc cấp 2`** -> xác nhận **0 request** `ton-tai-to-dieu-tri` và **0 request** `POST /nb-to-dieu-tri`, hiện thông báo lỗi màu đỏ (`status-error`) mã `MISSING_DIAGNOSIS`, giữ nguyên trạng thái `IDLE`.
  2. Bấm **`Suất ăn`** -> xác nhận **0 request** `POST /nb-to-dieu-tri` / `POST /nb-dv-suat-an`, giữ nguyên `pendingMealsByDate` và `mealOrderedDates` sạch sẽ.
- [ ] **Cô lập đa tên miền & Không hồi quy:**
  - Xác nhận state và token cô lập hoàn toàn giữa `http://10.212.1.100:2320` và `https://his.vduh.org`.
  - Xác nhận `0` HIS API request khi mở trang `/quan-ly-noi-tru/danh-sach-nguoi-benh`, và các nút Tab 1 / Tab 2 khác (`Điền thông tin ra viện`, `P478 + P116`, `4 tờ`, `Hội chẩn`, `Mục A [HC]`, inline `P205`) hoạt động bình thường.
