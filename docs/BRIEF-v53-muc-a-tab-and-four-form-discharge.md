# 💡 BRIEF: Dời Mục A [HC] sang Tab Hội chẩn & Nâng cấp Ký 4 tờ theo Chế độ (Ra viện / Chuyển tuyến)

**Ngày tạo:** 2026-12-03  
**Dự án:** HIS Surgery & Diagnosis Quick-View (Chrome Extension Manifest V3 — đề xuất `v5.3`, tiếp nối `v5.2`)  
**Nguồn xác minh API:** Network capture thực tế [ganki-donthuoc/](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/ganki-donthuoc/) (55 requests, BN `566701`) và [Ki-4-to/](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/Ki-4-to/) (BN `587722`)  
**Trạng thái:** Brainstorm hoàn tất — Đã chốt toàn bộ nghiệp vụ, UI/UX & edge cases cùng User; sẵn sàng sang `/plan`

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

Sau khi hoàn thành `v5.2`, extension đang có 3 điểm chưa tối ưu trong quy trình thao tác hàng ngày của bác sĩ trên HIS:

1. **Vị trí `Mục A [HC]` (`P123`) chưa đúng ngữ cảnh sử dụng:**
   Hiện trạng thái `Mục A [HC]: Đã ký / Chưa ký / Không có`, cảnh báo `"Thiếu Mục A [HC]"`, và nút `"Mở Mục A [HC]"` đang nằm chung trong thẻ `Bìa BA & Mục B [HC]` ở Tab 1 (**Ra viện + Chuyển tuyến**), trong khi thao tác kiểm tra và mở Mục A gắn liền với quy trình **Làm Hội chẩn** (Tab 2).
2. **Nút `"Gán kí 4 tờ chuyển tuyến"` luôn hiển thị ở cả chế độ Ra viện:**
   Khi bác sĩ đang ở chế độ **Ra viện**, thẻ `"4 tờ Chuyển tuyến"` và nút `"Gán kí 4 tờ chuyển tuyến"` vẫn hiện ra dù không cần ký `P054` (Giấy chuyển tuyến), dễ gây bấm nhầm hoặc rối giao diện.
3. **Thiếu luồng gán ký 1-click `"Gán kí 4 tờ ra viện"` (kèm Đơn thuốc `P025`):**
   Khi làm hồ sơ **Ra viện**, bác sĩ vẫn phải vào HIS gán ký thủ công **Đơn thuốc [HC - RV] (`P025`)** thay vì được gán ký trọn bộ 4 tờ ra viện (`P036`, `P060`, `P1324`, `P025`) chỉ bằng 1 nút như chế độ Chuyển tuyến.

---

## 2. DỮ LIỆU KỸ THUẬT XÁC MINH TỪ `ganki-donthuoc/` (BN `566701`)

1. **Nhận diện `P025` trong `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{nbDotDieuTriId}?maManHinh=001&maViTri=00101`:**
   - `ma`: `"P025"` (`maPhieu`: `"P025"`)
   - `ten`: `"Đơn thuốc [HC - RV]"`
   - `baoCaoId`: `124`
   - `maBaoCao`: `"don_thuoc"`
   - `soCapKy`: `1`, `dsTenChanKy1`: `["BÁC SĨ ĐIỀU TRỊ"]`, `quyenKyTiepTheoId`: `3`
   - `dsSoPhieu[]`: mỗi đơn thuốc có `soPhieu` (vd `"2889428"`), `ten1` (tên bác sĩ kê), `ten2` (loại đơn, vd `"Đơn thuốc nhà thuốc"`), `trangThai` (`0` khi chưa ký → `10` sau `trinh-ky`), `lichSuKyId`, `dsChuKy`.
   - **Quan sát thực tế trên BN `566701`:** payload `phieu-in` có `P036`, `P060`, `P025` nhưng **không có `P1324`** (Giấy hẹn khám có thể không phát sinh với bệnh nhân ra viện).
2. **Render lấy `baoCaoDaInId` cho từng đơn `P025`:**
   - **Endpoint:** `GET {apiOrigin}/api/his/v1/nb-dv-thuoc/don-thuoc?nbDotDieuTriId={nbDotDieuTriId}&dsDonThuocId={soPhieu}&maPhieuIn=P025&maViTri=00101`
   - **Header:** `uri: {webOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{nbDotDieuTriId}`
   - **Kiểu `data` trả về:** **Array** (vd `[{ id: 29960860, baoCaoId: 124, maBaoCao: "don_thuoc", soPhieu: "2889428", ... }]`) → lấy `data[0].id`.
3. **Kiểm tra quyền & Trình ký `P025`:**
   - Mọi kiểm tra quyền trong capture đều dùng **`dsQuyenKyId=3`** (tài khoản HIS đang đăng nhập qua JWT `nhanVienId`). Không sử dụng quyền KCV `2202` hay bác sĩ khác trong Settings.
   - **Gán ký:** `POST {apiOrigin}/api/his/v1/nv-lich-su-ky/trinh-ky` với body `{ "baoCaoDaInId": ..., "trinhKyVaiTroId": null, "nguoiKyId": jwt.nhanVienId }`.

---

## 3. YÊU CẦU & HÀNH VI ĐÃ CHỐT CÙNG USER

### 3.1. Dời trọn bộ `Mục A [HC]` (`P123`) sang Tab 2 (`Làm Hội chẩn`)

- **Tab 1 (`Ra viện + Chuyển tuyến`) — Thu gọn thẻ `Bìa BA & Mục B [HC]`:**
  - Gỡ bỏ hoàn toàn sub-badge `Mục A [HC]: ...` và nút `"Mở Mục A [HC]"` khỏi thẻ này.
  - Gỡ bỏ logic cảnh báo vàng `"Thiếu Mục A [HC]"` khỏi header badge của thẻ `Bìa BA & Mục B [HC]` (badge tổng của thẻ chỉ tính theo `P478` + `Mục B (P116)`).
  - Thẻ giữ lại 2 sub-badges (`P478`, `Mục B (P116)`) và duy nhất nút `"Gán ký Tờ bìa BA + Mục B"`.
- **Tab 2 (`Làm Hội chẩn`) — Đặt card `Mục A [HC]` NẰM TRÊN card `Trích biên bản hội chẩn (P205)`:**
  - Thứ tự các section trong Tab 2:
    1. `Biên bản Hội chẩn` (`Điền thông tin Hội chẩn`)
    2. **`Mục A [HC]` (`P123` / `EMR_BA012`)** ← *mới dời sang*
    3. `Trích biên bản hội chẩn (P205)`
  - Hiển thị của block `Mục A [HC]`:
    - Header badge: `Chưa kiểm tra` (`badge-muted`) | `Thiếu Mục A [HC]` (`badge-warn` khi `exists && !signed`) | `Đã ký` (`badge-ok`) | `Không có` (`badge-muted`).
    - Sub-badge: `Mục A [HC]: Chưa kiểm tra / Không có / Chưa ký / Đã ký`.
    - Nút **`"Mở Mục A [HC]"`**: luôn bấm được khi có `activePatientId`, mở Editor `EMR_BA012` (`P123`, `baoCaoId=463`).
- **Tải dữ liệu & Cache (không gọi trùng API):**
  - **Popup:** Tự động kiểm tra `Mục A [HC]` khi user chuyển sang Tab 2 (hoặc mở trực tiếp Tab 2 trên route Hội chẩn). Nếu Tab 1 đã check `GET_COVER_SHEET_STATUS` / `ASSIGN_COVER_SHEET_SIGNER` cho cùng bệnh nhân trước đó rồi → **tái sử dụng state `mucA` đã cache**, không gọi thừa API; ngược lại mới fetch `GET_COVER_SHEET_STATUS` khi vào Tab 2.
  - **Floating Widget:** Giữ nguyên bất biến **zero-mount-traffic**. Chỉ cập nhật `Mục A [HC]` khi user bấm nút `"Kiểm tra"` ở Tab 2 (hoặc đồng bộ tự động từ kết quả nếu trước đó đã check `Bìa BA & Mục B` ở Tab 1).

---

### 3.2. Hiển thị động Card & Nút theo `Chế độ` (`Ra viện` ↔ `Chuyển tuyến`)

Chế độ hiện tại (`activeDischargeMode`) được điều khiển bởi toggle **`Chế độ: Ra viện | Chuyển tuyến`** ở Tab 1 (và khởi tạo đúng theo `Cài đặt → Chế độ ra viện mặc định` trên cả Popup lẫn Floating Widget):

| Thành phần UI | Khi chọn **`Ra viện`** | Khi chọn **`Chuyển tuyến`** |
|---|---|---|
| **Tiêu đề card** | `4 tờ Ra viện` | `4 tờ Chuyển tuyến` |
| **4 Sub-badges** | `P036` \| `P060` \| `P1324` \| **`P025`** *(ẩn `P054`)* | `P036` \| `P060` \| `P1324` \| **`P054`** *(ẩn `P025`)* |
| **Nút chính trong card** | **`Gán kí 4 tờ ra viện`** *(ẩn nút chuyển tuyến)* | **`Gán kí 4 tờ chuyển tuyến`** *(ẩn nút ra viện)* |
| **Nút Speed Dial (`.fab-referral-btn`)** | **`Gán kí 4 tờ ra viện`** | **`Gán kí 4 tờ chuyển tuyến`** |
| **Khung info phụ** | Số lượng đơn thuốc `P025` / bác sĩ ký (tài khoản đăng nhập) hoặc nhắc nếu thiếu `P025` | `Số phiếu`, `Viện chuyển đến`, `Người ký KCV` (hoặc nhắc tạo `P054`) |

- **Zero extra traffic khi chuyển toggle:** Vì `GET phieu-in/{id}?maManHinh=001&maViTri=00101` trả về đồng thời cả `P036, P060, P1324, P054, P025`, trạng thái kiểm tra một lần có thể lưu đủ cả 5 phiếu (`forms.P036`, `P060`, `P1324`, `P054`, `P025`) → khi user click qua lại `Ra viện ↔ Chuyển tuyến`, toàn bộ UI chuyển đổi **tức thì, 0 API call**.

---

### 3.3. Quy trình & Quy tắc nghiệp vụ của `"Gán kí 4 tờ ra viện"`

1. **Thứ tự thực thi tuần tự (Fail-Fast):**
   **`P036` → `P060` (tất cả phiếu chưa ký) → `P1324` → `P025` (tất cả đơn thuốc chưa ký)**.
2. **Người ký & Kiểm tra quyền:**
   - Cả 4 tờ (`P036`, `P060`, `P1324`, `P025`) đều là **tài khoản HIS đang đăng nhập (JWT `nhanVienId`)**, ký Cấp 1 (`trinhKyVaiTroId: null`) với quyền **`dsQuyenKyId=3`**.
   - Pre-flight `GET /api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=3` chạy **1 lần** trước khi ký nếu có ít nhất 1 tờ tồn tại và chưa ký. Nếu tài khoản thiếu quyền `3` → dừng ngay và báo lỗi.
3. **Hỗ trợ nhiều đơn thuốc `P025` (giống `P060`):**
   - `P025` có `multiItem: true`, `responseShape: "array"`.
   - Duyệt toàn bộ item chưa ký trong `P025.dsSoPhieu` (mỗi `soPhieu` gọi `GET /nb-dv-thuoc/don-thuoc?...&dsDonThuocId={soPhieu}` → `POST /nv-lich-su-ky/trinh-ky`).
   - Nếu có từ 2 đơn trở lên → sub-badge hiển thị tiến độ `1/2 đã ký` (`badge-warn`) hoặc `2/2 đã ký` (`badge-ok`).
4. **Xử lý khi thiếu `P025` (hoặc thiếu `P1324` / `P060` / `P036`):**
   - **Hiển thị cảnh báo vàng khi kiểm tra (giống `P054`):**
     - Khi `P025` chưa có (`exists === false`), sub-badge `P025` hiển thị màu vàng **`"P025: Chưa có đơn"`** (`badge-warn`) và header badge ưu tiên báo vàng **`"Thiếu P025"`** (`badge-warn`) để bác sĩ nhận ra ngay xem có quên kê đơn thuốc ra viện chưa (chỉ nhường ưu tiên nếu đang có `Lỗi ở ...`).
   - **Không chặn ký các tờ còn lại khi user chủ động bấm nút:**
     - Khác với `P054` (dừng lỗi `REFERRAL_NOT_CREATED`), khi user bấm **`"Gán kí 4 tờ ra viện"`**, nếu `P025` (hoặc `P1324` / `P060` / `P036`) chưa phát sinh → **bỏ qua êm** vào `skippedMissingForms` và vẫn ký toàn bộ các tờ đang có.
     - Kết quả trả về hiển thị rõ các tờ đã ký và danh sách tờ chưa phát sinh được bỏ qua (vd: `"Bỏ qua tờ chưa phát sinh: P1324, P025"` hoặc `"Các tờ ra viện hiện có đã được gán ký trước đó. (Bỏ qua tờ chưa phát sinh: ...)"`).
5. **Điều kiện khóa nút (`disabled` — Option B đã chốt):**
   - Giống hệt Chuyển tuyến: chỉ khóa nút `"Gán kí 4 tờ ra viện"` (đổi text thành **`"Đã gán ký"`**) khi **đủ cả 4/4 tờ** (`P036`, `P060`, `P1324`, `P025`) đều **`exists === true` và `signed === true`**.
   - Nếu thiếu bất kỳ tờ nào (ví dụ chưa có `P025` hoặc chưa có `P1324`) hoặc còn đơn chưa ký → nút **vẫn mở** để sau khi bác sĩ kê thêm đơn / tạo phiếu trên HIS có thể bấm lại 1 lần nữa.
6. **Xử lý lỗi & Post-check:**
   - Nếu gặp lỗi API/mạng/`code !== 0`/thiếu `baoCaoDaInId` ở bất kỳ tờ hoặc `soPhieu` nào → **dừng ngay tại tờ lỗi**, chạy best-effort post-check `phieu-in` để đồng bộ lại 4 badge con, và hiển thị rõ lỗi dưới nút (kèm danh sách tờ đã ký trước khi dừng nếu có).

---

## 4. BEST PRACTICES FOR CODING (ÁP DỤNG KHI THIẾT KẾ `/plan`)

1. **Table-Driven Mode & Form Registry (`constants.js` + `shared/`):**
   Tách metadata từng tờ (`P036`, `P060`, `P1324`, `P054`, `P025`) và cấu hình theo từng `DISCHARGE_MODE` (`RA_VIEN`, `CHUYEN_TUYEN`) thành bảng khai báo thuần (declarative spec), tránh lặp logic kiểm tra/ký/post-check giữa 2 chế độ.
2. **Pure State View-Model (`UI = f(state)`):**
   - Mở rộng reducer thuần `computeFourFormsDisplay(state, mode)` (giữ tương thích alias cũ nếu cần) để trả ra đầy đủ `{ headerBadgeText, headerBadgeTone, titleText, subBadges, actionButtonText, allFourSigned, infoModel }` theo đúng `dischargeMode`.
   - Tách logic `computeMucADisplay(mucAState, { checked, busy })` ra khỏi `computeCoverSheetDisplay` để `Bìa BA & Mục B [HC]` và block `Mục A [HC]` bên Tab 2 dùng chung state nguồn nhưng render độc lập, sạch sẽ.
3. **Stateless MV3 Service Worker & Single-Flight Lock:**
   Giữ `signFourFormsByMode` (hoặc `signDischargeFourForms` + `signReferralFourForms` dùng chung engine tuần tự) hoàn toàn stateless giữa các lần gọi, bảo vệ bằng `inFlightMap` theo `${apiOrigin}::${patientId}`.
4. **Zero-Waste Cache Sharing giữa 2 Tab & Dual-UI Parity:**
   - Tab 1 và Tab 2 trên Popup dùng chung state `coverSheetMucAData` để tránh gọi trùng `phieu-in` `200 -> 201`.
   - Đồng bộ tuyệt đối cấu trúc, CSS tokens và logic giữa `popup.html/popup.js` và Shadow DOM `floating-widget.js` + `content-main.js`.

---

## 5. PHẠM VI TÍNH NĂNG (`v5.3`)

### 🚀 MVP (Bắt buộc có)
- [ ] **Dời `Mục A [HC]` (`P123`) sang Tab 2 (`Làm Hội chẩn`):** đặt card `Mục A [HC]` ngay trên `Trích biên bản hội chẩn (P205)`, dọn sạch badge + nút + cảnh báo `Thiếu Mục A [HC]` khỏi thẻ `Bìa BA & Mục B [HC]` ở Tab 1; giữ lazy/cache sync trên Popup và zero-mount-traffic trên Floating Widget.
- [ ] **UI động theo `Chế độ` (`Ra viện` vs `Chuyển tuyến`):** chuyển đổi card, 4 sub-badges, info text, nút chính và Speed Dial `.fab-referral-btn` theo chế độ đang chọn (không gọi API khi chuyển toggle); đồng bộ khởi tạo chế độ mặc định từ Settings trên Floating Widget.
- [ ] **Domain + Background Service cho `"Gán kí 4 tờ ra viện"` (`P036`, `P060`, `P1324`, `P025`):**
  - Thêm `P025` (`don_thuoc`, `baoCaoId=124`, `multiItem: true`, `responseShape: "array"`, endpoint `nb-dv-thuoc/don-thuoc`), tích hợp vào `phieu-in` status extractor (`P036, P060, P1324, P054, P025`).
  - Pipeline ký tuần tự fail-fast cho `RA_VIEN`: check `dsQuyenKyId=3`, ký `P036` → all unsigned `P060` → `P1324` → all unsigned `P025`, bỏ qua êm các tờ chưa phát sinh và giữ rule khóa nút chặt 4/4 (Option B), báo vàng `Thiếu P025` khi check mà chưa có đơn thuốc.
- [ ] **Fixtures, Regression Alignment & Tests (`node:test`):** tạo fixture anonymized từ [ganki-donthuoc/](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/ganki-donthuoc/), viết test đầy đủ luồng mới và cập nhật các assertion cũ về vị trí `Mục A [HC]` và toggle chế độ.

### 🚫 Ngoài phạm vi (Non-Goals)
- Không tự kê đơn thuốc hoặc tự tạo phiếu `P025` / `P054` thay bác sĩ.
- Không thêm nút gán ký `P123` (`Mục A [HC]`) — chỉ giữ xem trạng thái + nút `"Mở Mục A [HC]"`.
- Không thay đổi người ký `P025` sang danh sách Settings (chỉ ký bằng tài khoản HIS đang đăng nhập JWT với `dsQuyenKyId=3`).

---

## 6. RỦI RO & LƯU Ý KHI SANG `/plan`

| Điểm lưu ý | Cách xử lý |
|---|---|
| Nhiều test `v5.2` đang assert `Mục A [HC]` nằm trong `#cover-sheet-section` và `"Thiếu Mục A [HC]"` trong `computeCoverSheetDisplay` | Liệt kê rõ các file test cần cập nhật sang spec `v5.3` trong phase test alignment |
| Floating Widget `hide()` hiện reset `activeDischargeMode = DISCHARGE_MODES.RA_VIEN` cứng | Lưu `defaultDischargeMode` từ Settings và khôi phục theo `defaultDischargeMode` khi reset/chuyển bệnh nhân |
| Tab 2 `Làm Hội chẩn` khi bấm `"Kiểm tra"` trên Floating Widget cần cập nhật cả `Mục A [HC]` lẫn `P205` | Chạy song song hoặc tái sử dụng cache `mucA` (nếu đã check Tab 1) để chỉ tốn tối thiểu request |
| Tên `MESSAGE_TYPES` & hàm `referral-service.js` | Có thể thêm message mới `SIGN_DISCHARGE_FOUR_FORMS` (hoặc truyền `mode` vào action) nhưng giữ tương thích sạch với `GET_REFERRAL_STATUS` / `SIGN_REFERRAL_FOUR_FORMS` |

---

## 7. BƯỚC TIẾP THEO

→ Chạy `/plan` để thiết kế chi tiết kiến trúc module, message contract, layout UI trên Popup/Floating Widget, danh sách file thay đổi và kế hoạch kiểm thử theo từng phase.
