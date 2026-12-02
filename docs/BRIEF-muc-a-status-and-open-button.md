# 💡 BRIEF: Hiển thị trạng thái Mục A [HC] (`P123`) & Nút "Mở Mục A [HC]"

**Ngày tạo:** 2026-12-03  
**Dự án:** HIS Surgery & Diagnosis Quick-View (Chrome Extension Manifest V3 — `v5.3` / tiếp nối `v5.2`)  
**Nguồn kiểm chứng capture:** [Check_vo_benh-an/](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/Check_vo_benh-an/) (bệnh nhân `587722`)  
**Phạm vi:** Bổ sung kiểm tra chỉ đọc (read-only) trạng thái ký **Mục A - Bệnh án Ngoại khoa [HC] (`P123` / `EMR_BA012` / `baoCaoId: 463`)** vào thẻ Tờ bìa & Mục B, đổi tiêu đề thẻ sang `"Bìa BA & Mục B [HC]"`, và thay nút `"Mở Tờ bìa BA"` bằng `"Mở Mục A [HC]"`.

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

Hiện tại thẻ Tờ bìa bệnh án trên Popup và Floating Widget chỉ hiển thị trạng thái ký của `P478` (Tờ bìa BA) và `P116` (Mục B [HC]), còn nút mở nhanh trỏ vào Editor của `P478`. Trong quy trình làm bệnh án Ngoại khoa trên HIS, bác sĩ cần kiểm tra nhanh xem **Mục A [HC] (`P123` — phần vỏ/mục A bệnh án)** đã được ký chưa để nếu chưa thì bấm mở thẳng Editor của Mục A xử lý ngay trong 1 click, tránh phải vào HIS tìm lại phiếu.

---

## 2. DỮ LIỆU KỸ THUẬT XÁC NHẬN TỪ `Check_vo_benh-an/`

1. **Định danh phiếu mục tiêu (`P123`) & Loại trừ Decoy:**
   - **Phiếu mục tiêu:** `ma: "P123"` (`maPhieu: "P123"`), `maBaoCao: "EMR_BA012"`, `baoCaoId: 463`, `ten: "Mục A - Bệnh án Ngoại khoa [HC]"`, `apiBaoCao: "api/his/v1/nb-benh-an-muc-a"`, `soCapKy: 1`.
   - **Decoy cần loại bỏ:** `P117` (`EMR_BA002.1`, `baoCaoId: 460`, `"Mục A - Bệnh án chung"` / Nội khoa), `P035` (`EMR_BA254`, `baoCaoId: 331`), và các mẫu Mục A chuyên khoa Mắt (`P661`, `P647`, `P627`, `P704`).
2. **Nguồn kiểm tra trạng thái (`phieu-in` — Option A đã chốt):**
   - Endpoint: `GET {apiOrigin}/api/his/v1/nb-dot-dieu-tri/phieu-in/{nbDotDieuTriId}?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=200` (tự fallback sang `chiDinhTuLoaiDichVu=201` nếu thiếu `P116` **hoặc** `P123`).
   - Trong `Check_vo_benh-an/`, `chiDinhTuLoaiDichVu=201` trả về đồng thời `P478`, `P123`, và `P116` trong cùng 1 payload.
   - Khi `P123` đã ký: `dsSoPhieu[0]` có `trangThai: 60` (`>= 10`), `lichSuKyId: 3204424`, và `dsChuKy[0].tenNguoiKy`.
   - **Không gọi** `GET /api/his/v1/nb-benh-an-muc-a/{id}` (~35 KB) nhằm giữ tốc độ tối đa và tránh dư tải cho HIS.
3. **URL Editor cho nút `"Mở Mục A [HC]"`:**
   - `{webOrigin}/editor/bao-cao/EMR_BA012/{nbDotDieuTriId}?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P123&nbDotDieuTriId={nbDotDieuTriId}&baoCaoId=463&khongIn=false`

---

## 3. YÊU CẦU & HÀNH VI ĐÃ CHỐT CÙNG USER

### 🚀 Tính năng cốt lõi (MVP):
1. **Nhận diện & trạng thái chỉ đọc `Mục A [HC]` (`P123`):**
   - Pure domain helpers trong `extension/src/shared/cover-sheet-domain.js` + hằng số `MUC_A_*` trong `constants.js`: `selectMucAForm(phieuInPayload)`, `extractMucASignStatus(formMeta)`, `buildMucAEditorUrl(patientId, formMeta, webOrigin)`.
   - Service `cover-sheet-service.js`: trả thêm object `mucA: { exists, status, signed, trangThai, lichSuKyId, signerName, signerId, fileTruocKy, fileSauKy, editorUrl }` trong kết quả `GET_COVER_SHEET_STATUS` và `ASSIGN_COVER_SHEET_SIGNER` (đọc lại từ `phieu-in`, **tuyệt đối không** `PUT`/`POST` ký `P123`).
   - `fetchPhieuInWithMucBFallback` fallback sang `chiDinhTuLoaiDichVu=201` khi thiếu `P116` **hoặc** `P123`.

2. **Cập nhật UI đồng bộ trên cả Toolbar Popup & Floating Widget (`ui-helpers.js` / `floating-widget.js` / `popup.html` / `popup.js`):**
   - **Đổi tiêu đề thẻ:** `"Tờ bìa BA (P478) & Mục B (P116)"` → **`"Bìa BA & Mục B [HC]"`**.
   - **Thêm sub-badge thứ 3 (`Mục A [HC]`):** đặt cạnh `P478` và `Mục B (P116)`:
     - Chưa kiểm tra: `"Mục A [HC]: Chưa kiểm tra"` (`badge-muted`)
     - Không có `P123` (bệnh án chuyên khoa khác): `"Mục A [HC]: Không có"` (`badge-muted`)
     - Có `P123`, chưa ký: `"Mục A [HC]: Chưa ký"` (`badge-warn`)
     - Có `P123`, đã ký: `"Mục A [HC]: Đã ký"` (`badge-ok`) — chỉ hiển thị text ngắn gọn, không cần chèn tên người ký vào sub-badge.
   - **Logic badge tổng ở góc phải thẻ (`computeCoverSheetDisplay`):**
     - Giữ nguyên ưu tiên khi chưa kiểm tra (`"Chưa kiểm tra"`), lỗi một phần (`"Thiếu Mục B (P116)"` / `"Thiếu P478"`), hoặc cả hai chưa ký (`"Chưa gán ký"`).
     - Khi `P478` và `Mục B (P116)` đều đã ký (`allSigned === true`):
       - Nếu `mucA.exists === true && !mucA.signed`: hiển thị **`"Thiếu Mục A [HC]"`** (`badge-warn` — màu vàng nhắc nhẹ).
       - Nếu `mucA.signed === true` hoặc `!mucA.exists`: hiển thị **`"Đã gán ký"`** (`badge-ok`).
   - **Khóa nút gán ký độc lập với Mục A:** Nút `"Gán ký Tờ bìa BA + Mục B"` vẫn **khóa (`disabled`, `"Đã gán ký"`)** ngay khi `P478` và `Mục B (P116)` đã ký đủ (kể cả khi header badge đang báo vàng `"Thiếu Mục A [HC]"`).
   - **Thay nút mở Editor:** Đổi `"Mở Tờ bìa BA"` → **`"Mở Mục A [HC]"`** (bỏ hoàn toàn việc mở Editor `P478`), luôn cho phép bấm khi có `activePatientId` (kể cả khi `Mục A [HC]: Không có`, lúc đó mở URL mặc định `EMR_BA012` / `P123` / `463`), đồng bộ trên cả Popup và Floating Widget.

### 🚫 Ngoài phạm vi (Non-Goals):
- Không tự động sửa dữ liệu hoặc gọi `POST /nv-lich-su-ky/trinh-ky` cho `P123` (`Mục A [HC]`).
- Không hiển thị thêm nút mở riêng cho `P478` (`Tờ bìa BA`).
- Không giữ hỗ trợ hay check decoy `P117` (`Mục A - Bệnh án chung`) hay `P035`.

---

## 4. RỦI RO & ĐIỂM CẦN LƯU Ý KHI LÊN PLAN

| Điểm lưu ý | Cách xử lý |
|---|---|
| Fixture `extension/test/fixtures/v5-587722/phieu-in-587722-201.json` hiện chỉ mock `P116`, chưa có `P123` | Bổ sung entry `P123` (lấy schema từ `Check_vo_benh-an/`) vào fixture `v5` / `v53` mới; test cũ của `v5` kiểm tra thiếu form hoặc cập nhật sạch trong phase kiểm thử |
| Các test cũ assert `"Mở Tờ bìa BA"` hoặc `"Tờ bìa BA (P478) & Mục B (P116)"` (`cover-sheet-phase-03`, `v5-phase-05`, `v51-phase-03`) | Rà soát và align các assertion UI có chủ đích sang `"Bìa BA & Mục B [HC]"` và `"Mở Mục A [HC]"` khi lên kế hoạch |
| Thứ tự ghép branch với plan `v5.2` (đang ở trạng thái `planning_ready`) | Phối hợp sạch trên `ui-helpers.js` / `cover-sheet-domain.js` / `cover-sheet-service.js` để không xung đột |

---

## 5. ƯỚC TÍNH ĐỘ PHỨC TẠP
- **Độ phức tạp:** 🟢 Nhỏ–Trung bình (chủ yếu mở rộng domain + service có sẵn từ v5.0 và cập nhật UI Popup/Floating Widget, ~2–3 phases gọn).
- **Kế hoạch triển khai đề xuất:**
  - **Phase 01:** Pure Domain & Background Service (`P123` constants, selectors, `mucA` status & Editor URL trong `cover-sheet-domain.js` và `cover-sheet-service.js`).
  - **Phase 02:** Unified UI/UX (`ui-helpers.js`, `popup.html/css/js`, `floating-widget.js`, `content-main.js`) + Regression alignment & E2E verification với capture `Check_vo_benh-an/`.

---

## 6. BƯỚC TIẾP THEO
→ Review Brief và chạy `/plan` để lập kế hoạch triển khai chi tiết.
