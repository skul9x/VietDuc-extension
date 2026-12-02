# 💡 BRIEF: Gán ký 4 tờ Chuyển tuyến (`P036`, `P060`, `P1324`, `P054`) & Tối ưu UI/UX toàn Extension

**Ngày tạo:** 2026-12-02  
**Phiên bản:** v5.1 (mở rộng từ [docs/BRIEF-referral-flow.md](./BRIEF-referral-flow.md) & [docs/BRIEF-v5-multi-domain-muc-b-hoi-chan-tabs.md](./BRIEF-v5-multi-domain-muc-b-hoi-chan-tabs.md))  
**Nguồn xác minh API:** Network capture thực tế [Ki-4-to/](../Ki-4-to/) (88 requests, BN `587722`)  
**Trạng thái:** Brainstorm hoàn tất — Đã chốt toàn bộ yêu cầu, luồng xử lý lỗi, giao diện & Coding Best Practices; sẵn sàng sang `/plan`

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

Sau v5.0, extension đã hỗ trợ điền Thông tin ra viện/chuyển tuyến, ký Tờ bìa BA (`P478`) + Mục B (`P116`), Hội chẩn (`P205`), và tạo & ký riêng lẻ `P054`. Tuy nhiên trong quy trình thực tế khi làm hồ sơ **Chuyển tuyến**, bác sĩ vẫn gặp 4 bất cập:

1. **Phải gán ký thủ công 4 tờ rời rạc:** Sau khi tự tạo Giấy chuyển tuyến trên HIS, bác sĩ vẫn phải vào *Hồ sơ bệnh án → Danh sách phiếu* bấm ký từng tờ một trong 4 tờ:
   - `P036` — Giấy ra viện (TT25_2)[HC]
   - `P060` — Giấy chứng nhận Phẫu thuật [HC] (có thể gồm nhiều phiếu nếu bệnh nhân mổ nhiều lần)
   - `P1324` — Giấy Hẹn khám nội trú [HC]
   - `P054` — Giấy chuyển tuyến nội trú [HC]
2. **Nút chuyển tuyến cũ chưa đúng nhu cầu thực tế:** Nút `"Tạo & Ký Giấy chuyển tuyến"` đang tự gọi `POST /api/his/v1/nb-chuyen-vien` (trong khi bác sĩ luôn tự tạo Giấy chuyển tuyến trực tiếp trên giao diện HIS trước khi gán ký) và mới chỉ ký được duy nhất `P054`.
3. **Thao tác trên Floating Widget còn bị ẩn sau bước trung gian:** Khối `"Điền thông tin ra viện"` chỉ hiện ra sau khi bấm `"PT mới nhất"`, làm tăng số lần click không cần thiết.
4. **Còn các thành phần UI dư thừa:** Nút `"Lấy thông tin PT"`, nút `"Mở trang HIS"`, và khung hiển thị thông tin phẫu thuật (`Chẩn đoán sau phẫu thuật`, `Tên phẫu thuật`, `Copy cả 2`) không còn cần thiết, gây chật giao diện và tốn cuộn dọc.

---

## 2. GIẢI PHÁP ĐỀ XUẤT & LUỒNG NGƯỜI DÙNG (USER FLOW)

### 2.1. Nâng cấp thành 1 nút duy nhất: `"Gán kí 4 tờ chuyển tuyến"`
- **Thay thế & gộp nút:** Thay thế nút `"Tạo & Ký Giấy chuyển tuyến"` hiện tại trên **Floating Widget** và **Toolbar Popup** thành **`"Gán kí 4 tờ chuyển tuyến"`**.
- **Speed Dial góc dưới-trái:** Đổi nút `.fab-referral-btn` (`"Tạo & Ký Chuyển tuyến"`) thành **`"Gán kí 4 tờ chuyển tuyến"`**, gọi thẳng luồng ký 4 tờ; đổi nút `.fab-btn` (`"PT mới nhất"`) thành **`"Ra viện / Chuyển tuyến"`** (chỉ mở card Tab 1 để thao tác ngay, không gọi API thừa).
- **Không tự tạo mới `P054`:** Chỉ gán ký `P054` nếu Giấy chuyển tuyến (`nb-chuyen-vien`) đã được tạo sẵn trên HIS. Loại bỏ hành vi tự `POST /api/his/v1/nb-chuyen-vien`.

### 2.2. Trình tự thực thi tuần tự & Quy tắc xử lý lỗi (Đã chốt)
Chạy qua MV3 Background Service Worker theo đúng thứ tự capture trong [Ki-4-to/](../Ki-4-to/): **`P036` → `P060` → `P1324` → `P054`**.

1. **Nạp ngữ cảnh ban đầu:**
   - Kiểm tra JWT Bearer token hợp lệ (`readValidatedSigner` theo `apiOrigin`).
   - Gọi `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{id}?maManHinh=001&maViTri=00101` và `GET /api/his/v1/nb-chuyen-vien?nbDotDieuTriId={id}` (lấy kèm `GET /noi-tru/{id}` cho địa chỉ bệnh nhân nếu cần).
2. **Nhóm 1 — 3 tờ ký theo tài khoản đang đăng nhập (`P036`, `P060`, `P1324`):**
   - **Thiếu tờ (rỗng `dsSoPhieu`):** Với `P036`, `P060`, `P1324`, nếu chưa phát sinh phiếu cho bệnh nhân (`dsSoPhieu` rỗng/không có), đánh dấu **`Không có`** và **bỏ qua êm**, tiếp tục các tờ còn lại.
   - **Idempotency:** Tờ/phiếu nào đã ký (`trangThai >= 10` hoặc `lichSuKyId != null` hoặc `dsChuKy.length > 0`) → đánh dấu **`already_signed`** và bỏ qua.
   - **Pre-flight quyền `quyenKyId = 3`:** Nếu có ít nhất 1 trong 3 tờ `P036`, `P060`, `P1324` tồn tại và chưa ký, kiểm tra `jwt.nhanVienId` có trong `GET /api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=3`. Nếu không có quyền → **dừng toàn bộ chuỗi ngay lập tức** và báo lỗi.
   - **Ký Cấp 1 (`trinhKyVaiTroId: null`) với `nguoiKyId = jwt.nhanVienId`:**
     - **`P036`** (dù `soCapKy: 2`, chỉ gán ký Cấp 1): `GET /phieu-ra-vien/{id}` → `POST /nv-lich-su-ky/trinh-ky`.
     - **`P060`** (dù `soCapKy: 2`, chỉ gán ký Cấp 1): duyệt **tất cả** phiếu chưa ký trong `P060.dsSoPhieu` (nếu bệnh nhân mổ nhiều lần); từng phiếu gọi `GET /giay-chung-nhan-pt-tt?nbDotDieuTriId={id}&soPhieu={soPhieu}` → `POST /trinh-ky`.
     - **`P1324`**: `GET /phieu-hen-kham/{id}` → `POST /trinh-ky`.
   - **Dừng ngay khi lỗi (Fail-fast):** Nếu xảy ra lỗi mạng, timeout, hoặc HIS trả lỗi nghiệp vụ (`code !== 0` / thiếu `baoCaoDaInId`) ở bất kỳ tờ nào trong 3 tờ này → **dừng toàn bộ chuỗi ngay tại tờ lỗi**, không tiếp tục các tờ sau.
3. **Nhóm 2 — Tờ thứ 4 ký theo `"Thủ trưởng đơn vị*"` trong Settings (`P054`):**
   - **Nếu `P054` chưa được tạo trên HIS:** Không chặn 3 tờ đầu (3 tờ đầu đã được ký xong ở bước 2); dừng tại `P054` và hiển thị thông báo lỗi rõ ràng: *chưa tạo Giấy chuyển tuyến (`P054`) nên chưa gán ký được `P054`*. Nút vẫn bấm lại được sau khi bác sĩ tạo `P054` trên HIS.
   - **Nếu `P054` đã tạo và chưa ký:** **Check quyền `KCV` (`dsQuyenKyId = 2202`) ngay trước khi ký `P054`** (theo Phương án A đã chốt — giúp 3 tờ đầu vẫn ký xong nếu cấu hình Thủ trưởng đơn vị thiếu `KCV`). Nếu `hospitalDirectorCode` thiếu quyền `KCV (2202)` hoặc gọi API `P054` lỗi → **dừng ngay và báo lỗi** tại `P054`.
   - Nếu đủ quyền → `GET /nb-chuyen-vien/phieu-chuyen-vien/{chuyenVienId}` → `POST /trinh-ky` với `nguoiKyId` của Thủ trưởng đơn vị.
4. **Post-check & Hiển thị lỗi:**
   - Gọi lại `GET phieu-in/{id}?maManHinh=001&maViTri=00101` (best-effort) để đồng bộ trạng thái thật của cả 4 badge con kể cả khi chuỗi dừng giữa chừng do lỗi.
   - **Vị trí thông báo lỗi:** Hiển thị ngay trong status slot bên dưới nút `"Gán kí 4 tờ chuyển tuyến"` (Popup `#referral-status` và Floating Widget `.referral-status-slot`), ghi rõ: **dừng ở tờ nào + lý do lỗi + các tờ đã ký thành công trước đó (nếu có)**.

### 2.3. Hiển thị 4 Badge con & Quy tắc khóa nút (`4/4`)
Theo pattern của `Tờ bìa BA (P478) & Mục B (P116)`:
- Header card: Tiêu đề + Badge tổng (`Chưa kiểm tra` / `Đủ 4/4` / `x/4 đã ký` / `Thiếu P054`) + nút `"Kiểm tra"` (chỉ trên Floating Widget để giữ bất biến **zero-mount-traffic**; Popup tự động kiểm tra khi mở).
- **4 badge con** (`P036`, `P060`, `P1324`, `P054`):
  - `P036`: `Chưa kiểm tra` (xám) | `Không có` (xám) | `Chưa ký` (vàng) | `Đã ký` (xanh) | `Lỗi` (đỏ)
  - `P060`: `Chưa kiểm tra` (xám) | `Không có` (xám) | `Chưa ký` / `1/2 đã ký` (vàng) | `Đã ký` / `2/2 đã ký` (xanh) | `Lỗi` (đỏ)
  - `P1324`: `Chưa kiểm tra` (xám) | `Không có` (xám) | `Chưa ký` (vàng) | `Đã ký` (xanh) | `Lỗi` (đỏ)
  - `P054`: `Chưa kiểm tra` (xám) | `Chưa tạo` (vàng/cảnh báo) | `Chưa ký` (vàng) | `Đã ký` (xanh) | `Lỗi` (đỏ)
- **Điều kiện khóa nút (`disabled`):** Chỉ khóa nút `"Gán kí 4 tờ chuyển tuyến"` (và `.fab-referral-btn`) khi **đủ cả 4/4 tờ** đều tồn tại và đã được gán ký hoàn tất (`Đã gán ký`). Nếu còn tờ chưa ký, `P060` mới ký `1/2`, hoặc thiếu tờ (ví dụ chưa có `P054`/`P060`), nút vẫn giữ trạng thái bấm được để bác sĩ bổ sung rồi bấm lại 1 lần.

### 2.4. Lược bỏ UI thừa & Tối ưu UI/UX toàn Extension
- **Xóa bỏ hoàn toàn:**
  - Nút `"Lấy thông tin PT"` (`#fetch-btn`) và nút `"Mở trang HIS"` (`#open-his-btn`).
  - Khung xem thông tin phẫu thuật (`#result-section` trên Popup; `Chẩn đoán sau phẫu thuật`, `Tên phẫu thuật`, `Copy cả 2` trên Floating Widget).
  - *(Lưu ý kỹ thuật: giữ luồng API ngầm `GET_LATEST_SURGERY` để nút `"Điền thông tin ra viện"` tự lấy `chanDoan` khi cần, không hiển thị UI xem PT nữa).*
- **Bố cục siêu gọn cho Tab 1 (`Ra viện + Chuyển tuyến`) ở cả Floating Widget & Popup:**
  1. **Địa chỉ bệnh nhân** (bôi đen được + nút `Copy` kèm hiệu ứng `"Đã copy!"` đồng bộ cho cả Popup và Widget).
  2. **Điền thông tin ra viện** (hiển thị **ngay khi mở card/popup** — toggle `Ra viện | Chuyển tuyến`, `Lưng | Cổ`, nút `Điền thông tin ra viện` tự gọi lấy dữ liệu P114 ngầm nếu chưa có).
  3. **Tờ bìa BA (`P478`) & Mục B (`P116`)** (2 badge con + nút `Gán ký Tờ bìa BA + Mục B` + `Mở Tờ bìa BA`).
  4. **4 tờ Chuyển tuyến** (4 badge con `P036`, `P060`, `P1324`, `P054` xếp lưới 2x2 gọn + thông tin `P054` nếu có + nút `Gán kí 4 tờ chuyển tuyến` + status slot).
- **Đồng bộ tinh chỉnh giao diện:**
  - Làm rõ phân cấp thị giác (primary CTA nổi bật, secondary action/badge gọn mắt), giảm padding/chiều cao tổng thể để hạn chế scroll trên màn hình nhỏ (`720p/768p`), nhấn mạnh card `4 tờ Chuyển tuyến` khi chọn chế độ `Chuyển tuyến`, giữ đồng bộ thiết kế giữa `popup.css`, `popup.html`, và `floating-widget.js`.

---

## 3. ĐẶC TẢ API ĐÃ XÁC MINH TỪ `Ki-4-to/`

### 3.1. Nguồn tra cứu danh sách & trạng thái 4 tờ
- **Endpoint:** `GET {apiOrigin}/api/his/v1/nb-dot-dieu-tri/phieu-in/{nbDotDieuTriId}?maManHinh=001&maViTri=00101`
  - *(Khác `maManHinh=006&maViTri=00601`: query `001 / 00101` trả toàn bộ danh sách phiếu hồ sơ bệnh án gồm đủ `P036`, `P060`, `P1324`, `P054`).*
- **Nhận diện từng tờ & Endpoint render lấy `baoCaoDaInId`:**

| Tờ | Nhận diện trong `phieu-in` | Endpoint lấy `baoCaoDaInId` | Kiểu `data` trả về | Người ký & Quyền ký |
|---|---|---|---|---|
| **`P036`** | `ma === "P036"` / `maBaoCao === "EMR_BA070"` / `baoCaoId === 128` | `GET /api/his/v1/nb-dot-dieu-tri/phieu-ra-vien/{nbDotDieuTriId}` | Object (`data.id`) | JWT `nhanVienId`, `dsQuyenKyId=3` |
| **`P060`** | `ma === "P060"` / `maBaoCao === "giay_chung_nhan_phau_thuat"` / `baoCaoId === 130` | `GET /api/his/v1/nb-dv-cdha-tdcn-pt-tt/pt-tt/giay-chung-nhan-pt-tt?nbDotDieuTriId={id}&soPhieu={soPhieu}` | **Array** (`data[0].id`) | JWT `nhanVienId`, `dsQuyenKyId=3` |
| **`P1324`** | `ma === "P1324"` / `maBaoCao === "EMR_BA125"` / `baoCaoId === 53` | `GET /api/his/v1/nb-dot-dieu-tri/phieu-hen-kham/{nbDotDieuTriId}` | Object (`data.id`) | JWT `nhanVienId`, `dsQuyenKyId=3` |
| **`P054`** | `ma === "P054"` / `maBaoCao === "EMR_BA072"` / `baoCaoId === 7` | `GET /api/his/v1/nb-chuyen-vien/phieu-chuyen-vien/{chuyenVienId}` | Object (`data.id`) | `hospitalDirectorCode`, `dsQuyenKyId=2202` (`KCV`) |

### 3.2. Kiểm tra quyền ký & Trình ký
- **Kiểm tra quyền nhóm 1 (3 tờ đầu):** `GET {apiOrigin}/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=3` → đối chiếu `id === jwt.nhanVienId`.
- **Kiểm tra quyền nhóm 2 (`P054`):** `GET {apiOrigin}/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=2202` → đối chiếu `ma` khớp `settings.hospitalDirectorCode`.
- **Gán ký (dùng chung cho cả 4 tờ):**
  - `POST {apiOrigin}/api/his/v1/nv-lich-su-ky/trinh-ky`
  - Header: `Content-Type: application/json`, `uri: {webOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{nbDotDieuTriId}`
  - Body:
    ```json
    {
      "baoCaoDaInId": 29871410,
      "trinhKyVaiTroId": null,
      "nguoiKyId": 4586
    }
    ```

---

## 4. BEST PRACTICES FOR CODING (MV3 + CLEAN ARCHITECTURE)

1. **Table-Driven / Declarative Descriptor (`FORM_SIGN_SPECS`):**
   - Khai báo 4 tờ (`P036`, `P060`, `P1324`, `P054`) dưới dạng cấu hình dữ liệu thống nhất (`formCode`, `reportCode`, `reportId`, `signerStrategy`, `permissionId`, `multiItem`, `buildPrintUrl`, `extractPrintId`) thay vì lặp 4 khối `if/else` gần giống nhau (tuân thủ Open/Closed Principle và DRY).
2. **Sequential Fail-Fast Pipeline với Per-Form State Breakdown:**
   - Thực thi **tuần tự** (`for ... of`) qua từng descriptor và từng phiếu `P060` để tránh race condition trên backend HIS.
   - Bọc mỗi bước trong cấu trúc kết quả chuẩn hóa `{ ok, code, message }` (tái sử dụng `requestHisApi` đọc `res.text()` trước `JSON.parse` và bắt `code !== 0`). Khi gặp lỗi thực sự → dừng vòng lặp ngay, gắn ngữ cảnh `failedForm`, giữ nguyên trạng thái các tờ đã chạy xong ở phía trước, và chạy best-effort post-check `phieu-in` để đồng bộ UI.
3. **Shared Pure View-Model / State Reducer (`shared/`):**
   - Viết một hàm thuần dùng chung cho cả `floating-widget.js` và `popup.js` để tính toàn bộ UI descriptors: 4 badge con, badge tổng (`x/4` / `4/4`), trạng thái `allFourSigned` (điều kiện duy nhất để khóa nút), nhãn nút, và thông điệp chi tiết — đảm bảo hai bề mặt UI luôn đồng bộ tuyệt đối và dễ unit test.
4. **Stateless MV3 Service Worker + Single-Flight Lock:**
   - Không lưu trạng thái quy trình trong biến global của Service Worker; giữ `inFlightMap` theo `${apiOrigin}::${patientId}` (dọn trong `finally`) để chống bấm đúp từ cả Popup lẫn Speed Dial.
   - Tách kiểm tra quyền theo đúng thời điểm (`dsQuyenKyId=3` trước nhóm 1; `dsQuyenKyId=2202` ngay trước `P054`).
5. **Shadow DOM Encapsulation, CSS Design Tokens & Safe Dead-Code Pruning:**
   - Chuẩn hóa CSS Custom Properties (tokens cho màu semantic `ok/warn/error/muted`, spacing, radius, `:focus-visible`) trong `popup.css` và `WIDGET_STYLES` bên trong Shadow DOM (`mode: 'open'`, `:host { all: initial !important; }`), render toàn bộ text động từ HIS qua `.textContent`.
   - Khi xóa `#fetch-btn`, `#open-his-btn`, `#result-section`, và phần tạo `POST /nb-chuyen-vien`, rà soát toàn bộ reference ở `src/` và `test/` để giữ lại `GET_LATEST_SURGERY` cho autofill ra viện nhưng dọn sạch dead handlers/UI helpers cũ.
6. **Dependency Injection & Offline HTTP Replay Tests (`node:test`):**
   - Giữ tầng `shared/` 100% thuần (không `chrome.*`/`DOM`), inject `{ fetchImpl, storage, settingsStorage, inFlightMap }` vào background service để viết unit + E2E replay test trực tiếp từ capture `Ki-4-to/` trên `node:test`.

---

## 5. PHẠM VI TÍNH NĂNG (v5.1) & LƯU Ý KHI SANG `/plan`

### 🚀 Phạm vi v5.1
- [ ] **Domain thuần cho 4 tờ chuyển tuyến (`shared/`):** Bảng chọn/lọc `P036`, `P060` (hỗ trợ nhiều phiếu), `P1324`, `P054` từ `phieu-in?maManHinh=001&maViTri=00101`, kiểm tra trạng thái ký từng phiếu, tính view-model 4 badge con + `allFourSigned`.
- [ ] **Background Service (`background/`):** Nâng cấp luồng kiểm tra & gán ký tuần tự 4 tờ (`P036` → `P060` all unsigned → `P1324` → `P054`), check quyền `3` trước nhóm 1 và `KCV 2202` trước `P054`, bỏ tự tạo `POST /nb-chuyen-vien`, dừng ngay khi lỗi + post-check đồng bộ.
- [ ] **UI/UX Cleanup & Upgrade (`popup/*`, `content/*`):**
  - Xóa `"Lấy thông tin PT"`, `"Mở trang HIS"`, và box xem PT; hiện sẵn `"Điền thông tin ra viện"` ngay khi mở Floating Widget.
  - Cập nhật Speed Dial: `.fab-btn` → `"Ra viện / Chuyển tuyến"`, `.fab-referral-btn` → `"Gán kí 4 tờ chuyển tuyến"`.
  - Hiển thị 4 badge con (`P036`, `P060`, `P1324`, `P054`), nút `"Gán kí 4 tờ chuyển tuyến"`, thông báo lỗi chi tiết dưới nút, và đồng bộ polish UI/UX toàn extension (bao gồm hiệu ứng Copy trên Popup).
- [ ] **Tests & Fixtures:** Tạo fixture anonymized từ `Ki-4-to/`, test đầy đủ luồng 4 tờ (4/4 thành công, `P060` nhiều phiếu, thiếu `P036/P060/P1324`, thiếu `P054`, lỗi thiếu quyền `3`, lỗi thiếu quyền `KCV 2202`, fail-fast giữa chừng, khóa nút chỉ khi đủ 4/4), và cập nhật các test UI/referral cũ bị thay đổi theo thiết kế mới.

### ⚠️ Lưu ý khi sang `/plan`
- **Tác động tới test cũ:** Các test v1/v4/v4.1/v5.0 đang assert sự tồn tại của `#fetch-btn`, `#open-his-btn`, `#result-section`, nhãn `"PT mới nhất"`, `"Tạo & Ký Giấy chuyển tuyến"`, hoặc hành vi tự tạo `POST /nb-chuyen-vien` cần được liệt kê rõ để điều chỉnh theo spec v5.1 ngay trong plan.
- **Không làm hỏng `Điền thông tin ra viện`:** Dù xóa UI xem PT, nút `"Điền thông tin ra viện"` vẫn cần gọi `GET_LATEST_SURGERY` ngầm để lấy `chanDoan` và điền 14 trường bình thường.
- **Giữ nguyên bất biến zero-mount-traffic:** Floating Widget chỉ gọi API kiểm tra trạng thái 4 tờ khi user bấm `"Kiểm tra"` hoặc `"Gán kí 4 tờ chuyển tuyến"` (không gọi tự động khi mới load trang).

---

## 6. BƯỚC TIẾP THEO

→ Chạy `/plan` để thiết kế chi tiết kiến trúc module, message contract, UI/UX layout, danh sách file thay đổi và test plan theo từng phase.
