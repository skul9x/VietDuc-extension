# 💡 BRIEF: Quy trình Chuyển tuyến & Gán ký Giấy chuyển tuyến (Referral Flow & Signing)

**Ngày tạo:** 2026-11-27  
**Phiên bản:** v4.0 (mở rộng từ [docs/BRIEF-discharge-autofill.md](./BRIEF-discharge-autofill.md) & [docs/BRIEF-cover-sheet-signing.md](./BRIEF-cover-sheet-signing.md))  
**Trạng thái:** Đã đối chiếu capture `Flows/Chuyen-tuyen` + `Flows/Gan-ky-Chuyen-tuyen-2` và kiểm chứng trực tiếp trên HIS (`BM090` / BN `582732`) — Chờ xác nhận sang `/plan`

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

Với bệnh nhân **Chuyển tuyến**, ngoài thao tác điền **Thông tin ra viện**, bác sĩ phải làm thêm nhiều bước thủ công lặp lại:
1. Tự sửa lời dặn & hướng điều trị từ *"ra viện..."* sang *"Kính chuyển bệnh viện..."* và đổi `Tình trạng ra viện*` sang `"Chuyển tuyến/Chuyển cơ sở KBCB theo yêu cầu chuyên môn"`.
2. Phải nhìn/tìm địa chỉ bệnh nhân để tự tra bệnh viện tuyến phù hợp khi chọn `Viện chuyển đến`.
3. Mở modal **Giấy chuyển cấp** → tạo **Phiếu chuyển cơ sở khám bệnh, chữa bệnh BHYT** (`POST /api/his/v1/nb-chuyen-vien`), nhập lại dấu hiệu lâm sàng, hướng điều trị, tình trạng lúc chuyển, phương tiện vận chuyển, lý do/điều kiện chuyển tuyến.
4. Vào **In - Bác sĩ** / **Hồ sơ bệnh án** tìm **Giấy chuyển tuyến nội trú** (`P054` / `EMR_BA072` / `baoCaoId: 7`) để **Gán ký** cho bác sĩ có quyền `KCV` (`2202`).

---

## 2. GIẢI PHÁP ĐỀ XUẤT & LUỒNG NGƯỜI DÙNG (USER FLOW)

Thiết kế **2 nút độc lập** đồng bộ trên cả **Floating Widget** và **Toolbar Popup**, kèm **Hiển thị Địa chỉ bệnh nhân** cho phép bôi đen/chuột phải tìm kiếm:

### 2.1. Hiển thị Địa chỉ bệnh nhân (Copy & Bôi đen chuột phải tìm kiếm)
- Khi tải thông tin bệnh nhân (`GET /api/his/v1/nb-dot-dieu-tri/tong-hop/{id}` hoặc `noi-tru/{id}`), extension trích xuất trường `diaChi` (ví dụ: `"Xã Nguyễn Văn Linh, Tỉnh Hưng Yên, Việt Nam"`).
- Hiển thị ngay trên thẻ **Floating Widget** và **Toolbar Popup** với CSS `user-select: text` (bôi đen trực tiếp để chuột phải *Search Google...* tìm bệnh viện tuyến phù hợp) kèm nút Copy nhanh.

### 2.2. Nút 1 — Điền `Thông tin ra viện` với Toggle `[Ra viện | Chuyển tuyến]`
- Thêm bộ chuyển chế độ **`[Ra viện | Chuyển tuyến]`** bên cạnh toggle **`[Lưng | Cổ]`** (mặc định giữ **`Ra viện`** để không phá luồng v2.0 hiện tại).
- Khi chọn **`Chuyển tuyến`** và bấm **`Điền thông tin ra viện`**:
  - Điền cùng cấu trúc 13 trường trên modal `Thông tin ra viện` (có giữ nguyên 2 ô hẹn khám `B015.LS27.1 - PHÒNG KHÁM CỘT SỐNG` và `Hẹn tái khám`), **nhưng thay đổi**:
    - `Tình trạng ra viện*`: chọn đúng option **`Chuyển tuyến/Chuyển cơ sở KBCB theo yêu cầu chuyên môn`** (`huongDieuTri: 40`).
    - `Lời dặn bác sĩ` & `Hướng điều trị và các chế độ tiếp theo` (in đậm):  
      `"Kính chuyển bệnh viện theo dõi điều trị tiếp. Khám lại sau 4 tuần hoặc khi có bất thường."`
  - **Không tự điền `Viện chuyển đến`**: bác sĩ tự chọn bệnh viện trong danh mục trên modal HIS rồi tự bấm **Lưu**.

### 2.3. Nút 2 — 1-Click `Tạo & Ký Giấy chuyển tuyến` (Độc lập)
Chạy trực tiếp qua **MV3 Background Service Worker** (không cần mở modal *Giấy chuyển cấp* hay *Ký và in*):
1. **Kiểm tra điều kiện tiên quyết (All-or-nothing):**
   - Bắt buộc có `chanDoan` từ P114 (đã có XML chữ ký). Nếu thiếu → chặn hoàn toàn và báo lỗi rõ ràng.
   - Kiểm tra JWT Bearer token hợp lệ.
   - Kiểm tra bác sĩ cấu hình trong Settings (`doctorCode`, mặc định `VD01207 - Vũ Văn Cường`) có trong danh sách quyền ký **`KCV` (`dsQuyenKyId=2202`)** từ `GET /api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=2202`. Nếu không có quyền → **chặn và báo lỗi rõ ràng**.
2. **Kiểm tra Idempotency lớp 1 (`GET /api/his/v1/nb-chuyen-vien?nbDotDieuTriId={id}`):**
   - **Nếu đã có phiếu chuyển viện sẵn (`data.length > 0`):** **CHẶN tạo phiếu mới** (lấy phiếu hiện có, ghi nhận `soPhieu` dạng `25733/2026/GCT`), kiểm tra trạng thái ký của `P054 / EMR_BA072` trong `phieu-in/{id}`:
     - Nếu đã trình ký/ký (`trangThai >= 10` hoặc có `lichSuKyId` / `dsChuKy`): dừng lại và báo rõ số phiếu `GCT` đã tồn tại & bác sĩ đã gán ký.
     - Nếu chưa ký (`trangThai === 0`): thông báo phiếu `GCT` đã có sẵn và chạy tiếp bước gán ký (bước 4) cho phiếu đó.
3. **Nếu chưa có phiếu (`data.length === 0`) → Tạo phiếu chuyển viện (`POST /api/his/v1/nb-chuyen-vien`):**
   - Lấy dữ liệu từ `GET /api/his/v1/nb-dot-dieu-tri/tong-ket-ra-vien/{id}` + `GET /api/his/v1/nb-dot-dieu-tri/noi-tru/{id}`.
   - Kiểm tra `vienChuyenDenId` (trường **`Kính gửi *`** bắt buộc trên phiếu chuyển tuyến):
     - Lấy `tongKetRaVien.vienChuyenDenId`. Nếu đang `null` → chặn và báo rõ cần chọn & Lưu `Viện chuyển đến` trên `Thông tin ra viện` trước.
   - **Thời gian:** nếu `tongKetRaVien.thoiGianRaVien` đã có thì dùng theo `tongKetRaVien`; nếu chưa lưu thì **tự lấy thời gian hiện tại (`+07:00`)** để tạo phiếu độc lập.
   - Gửi `POST /api/his/v1/nb-chuyen-vien` với mapping chuẩn (mục 3 bên dưới), nhận về `chuyenVienId` (`id`) và `soPhieu` (`.../GCT`).
4. **Sinh báo cáo & Gán ký Giấy chuyển tuyến (`P054` / `EMR_BA072` / `baoCaoId: 7`):**
   - Kiểm tra idempotency trên `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{id}` mục `ma === "P054"` / `maBaoCao === "EMR_BA072"` / `baoCaoId === 7`.
   - Gọi `GET /api/his/v1/nb-chuyen-vien/phieu-chuyen-vien/{chuyenVienId}` → lấy `baoCaoDaInId = data.id` (chú ý mỗi lần gọi API này server sinh `baoCaoDaInId` mới, nên chỉ gọi khi chưa ký).
   - Gọi `POST /api/his/v1/nv-lich-su-ky/trinh-ky` với payload:
     ```json
     {
       "baoCaoDaInId": 29365502,
       "trinhKyVaiTroId": null,
       "nguoiKyId": 4584
     }
     ```
   - Gọi lại `GET phieu-in/{id}` xác nhận `P054` chuyển `trangThai === 10` và có `lichSuKyId`.
5. **Bỏ qua hoàn toàn:** `P597` (*Giấy cam kết chuyển cơ sở KBCB*) và trường `nguoiUyQuyenId` (`QK032`).

---

## 3. ĐẶC TẢ PAYLOAD & QUY TẮC MAPPING DỮ LIỆU

*(Đối chiếu từ `Flows/Chuyen-tuyen`, `Flows/Gan-ky-Chuyen-tuyen-2` và kiểm chứng trực tiếp trên HIS BN `582732`)*

### 3.1. Định danh phiếu ký mục tiêu
- Khớp chính xác: `ma === "P054"` / `maBaoCao === "EMR_BA072"` / `baoCaoId === 7` (*Giấy chuyển tuyến nội trú*).
- Quyền ký mục tiêu: **`KCV`** (`quyenKyId: 2202` — *Ký Chuyển viện*).
- Phân biệt rõ: **không** động vào `P597` (`EMR_BA310` — *Giấy cam kết chuyển cơ sở khám bệnh, chữa bệnh*) hay `P607` (`EMR_BA346` — *Phiếu bàn giao người bệnh chuyển khoa*).

### 3.2. Mapping `POST /api/his/v1/nb-chuyen-vien`
| Trường JSON | Nguồn / Giá trị | Ghi chú kiểm chứng |
|---|---|---|
| `nbDotDieuTriId` | `Number(patientId)` | ID đợt điều trị nội trú |
| `dsCdChinhId` | `tongKetRaVien.dsCdChinhId ?? noiTru.dsCdChinhId` | Mảng ID ICD chính |
| `dsCdKemTheoId` | `tongKetRaVien.dsCdKemTheoId ?? noiTru.dsCdKemTheoId ?? []` | Mảng ID ICD kèm theo |
| `moTa` | `chanDoan` (từ P114, chuẩn hóa 1 dòng) | Theo nguyên tắc all-or-nothing từ P114 |
| `vienChuyenDenId` | `tongKetRaVien.vienChuyenDenId` | Bắt buộc (`Kính gửi *` trên form HIS) |
| `dauHieuLamSang` | Render mới từ `P114.chanDoan` + mẫu `Lưng \| Cổ` (bold HTML) | Giống `quaTrinhBenhLy` |
| `huongDieuTri` | `<b>Kính chuyển bệnh viện theo dõi điều trị tiếp. Khám lại sau 4 tuần hoặc khi có bất thường.</b>` | Render mới theo mẫu Chuyển tuyến |
| `tinhTrangChuyenVien` | `"Ổn định"` | Khác capture tay (`"    "`), điền `"Ổn định"` theo yêu cầu |
| `dieuTriTai1Id` | `43` | Bệnh viện Hữu nghị Việt Đức |
| `dieuTriTuNgay1` | Ngày vào viện `YYYY-MM-DD` (từ `noiTru.thoiGianVaoVien`) | Ví dụ `"2026-11-21"` |
| `dieuTriDenNgay1` | Ngày ra viện `YYYY-MM-DD` (từ `tongKetRaVien.thoiGianRaVien` hoặc hiện tại) | Ví dụ `"2026-11-27"` |
| `thoiGianChuyenTuyen` | `"YYYY-MM-DD HH:mm:ss"` | Từ `thoiGianRaVien` hoặc thời gian hiện tại |
| `thoiGianRaVien` | `"YYYY-MM-DDTHH:mm:ss+07:00"` | Từ `thoiGianRaVien` hoặc thời gian hiện tại |
| `ngheNghiepId` | `noiTru.ngheNghiepId ?? null` | Ví dụ `4213` |
| `noiLamViec` | `noiTru.noiLamViec ?? null` | Giữ theo hồ sơ |
| `lyDoChuyenTuyen` | `1` | Đủ điều kiện chuyển cơ sở KBCB |
| `duDieuKienChuyenTuyen` | `1` | Phù hợp với quy định chuyển cấp chuyên môn kỹ thuật |
| `giaTri1Nam` | `false` | Theo capture (`Không`) |
| `phuongTienVanChuyen` | `"Tự túc"` | Theo capture |
| `loai` | `10` | Theo capture |
| `ketQuaXnCls`, `phuongPhapDaSuDung`, `kyThuatSuDung`, `phauThuat`, `nguoiUyQuyenId` | Không điền / `null` | Giữ giống thao tác tay của bác sĩ trong capture |

---

## 4. PHẠM VI TÍNH NĂNG (MVP v4.0 vs BACKLOG)

### 🚀 MVP (v4.0)
- [ ] Hiển thị **Địa chỉ bệnh nhân** (`diaChi`) trên **Floating Widget** và **Toolbar Popup** với text cho phép bôi đen chuột phải tìm kiếm + nút Copy nhanh.
- [ ] Bổ sung toggle **`[Ra viện | Chuyển tuyến]`** cho nút **`Điền thông tin ra viện`** ở cả Floating Widget và Popup:
  - Chế độ `Chuyển tuyến` điền `Chuyển tuyến/Chuyển cơ sở KBCB theo yêu cầu chuyên môn` và lời dặn/hướng điều trị chuyển tuyến, giữ nguyên 2 ô hẹn khám, không tự điền `Viện chuyển đến`.
- [ ] Nút 1-click **`Tạo & Ký Giấy chuyển tuyến`** đồng bộ trên Floating Widget và Popup:
  - Chạy qua Service Worker với in-flight lock chống double-click và idempotency guard (`GET /nb-chuyen-vien` + `GET phieu-in`).
  - Xác minh quyền ký **`KCV` (`2202`)** cho bác sĩ cấu hình trong Settings (`doctorCode`).
  - Hỗ trợ tạo phiếu chuyển tuyến + sinh bản in `EMR_BA072` + `POST trinh-ky`, trả về số phiếu `GCT`, tên bệnh viện chuyển đến và trạng thái ký.
- [ ] Unit + integration tests (`node:test`) bám sát fixture thực tế trong `Flows/Chuyen-tuyen/` và `Flows/Gan-ky-Chuyen-tuyen-2/`.

### 💭 Backlog (làm sau nếu cần)
- [ ] Bộ chọn/tìm nhanh `Bệnh viện chuyển đến` trực tiếp trong Popup từ `dm-benh-vien/tong-hop` (khi `tong-ket-ra-vien.vienChuyenDenId` đang trống).
- [ ] Tùy chọn bật `giaTri1Nam` (phiếu 1 năm theo Thông tư 01/2025/TT-BYT) hoặc đổi `phuongTienVanChuyen` trên UI.

---

## 5. BEST PRACTICES FOR CODING (MV3 + CLEAN ARCHITECTURE + CLINICAL SAFETY)

1. **Clean Architecture & Pure ES Modules (Zero Dependencies + Dependency Injection):**
   - Tách rạch ròi tầng domain thuần (`src/shared/*`, không import `chrome.*`, `window`, `document`) khỏi tầng Service Worker orchestration (`src/background/*`) và tầng UI (`src/content/*`, `src/popup/*`).
   - Áp dụng **Factory / Parameter Dependency Injection** (truyền `{ fetchImpl, storage, timeoutMs, nowImpl, inFlightMap }`) để toàn bộ luồng logic và edge cases chạy được trên **`node:test` + `node:assert/strict`** mà không cần build step hay ESM mocking hacks.
2. **MV3 Stateless Service Worker, In-Flight Lock & `AbortController`:**
   - Không giữ trạng thái nghiệp vụ lâu dài trong biến RAM global của Service Worker (SW tự ngủ sau ~30s); luôn truy vấn trực tiếp HIS API làm nguồn sự thật và giữ token ở `chrome.storage.session`, Settings ở `chrome.storage.local`.
   - Khử trùng lặp thao tác đồng thời theo `patientId` qua `inFlightMap` (dọn trong `finally`), ngăn tạo 2 phiếu `GCT` khi bấm đúp.
   - Gắn `AbortController` + timeout cho mọi `fetch` và hủy ngang khi SPA chuyển sang bệnh nhân khác để tránh race condition.
   - Dùng chung helper đọc `await res.text()` trước khi `JSON.parse` (an toàn cho cả `200 OK` body rỗng lẫn JSON mang lỗi nghiệp vụ `code !== 0`, xử lý rõ `401/403` hết hạn token).
3. **Shadow DOM Encapsulation, Selectable Address UX & XSS Safety:**
   - Giữ toàn bộ UI trong Shadow DOM (`mode: 'open'`, `:host { all: initial !important; }`) và render mọi dữ liệu động từ HIS (`diaChi`, `soPhieu`, tên BV, tên bác sĩ) qua `.textContent` — tuyệt đối không dùng `innerHTML`.
   - Phần hiển thị `diaChi` bật rõ `user-select: text` để bác sĩ bôi đen chuột phải tìm kiếm nhanh, kèm fallback copy `textarea + document.execCommand('copy')` tương thích HTTP nội bộ (`http://10.212.1.100:2320`).
4. **Ant Design v4 DOM Automation & Human-in-the-Loop Gate:**
   - Tái sử dụng engine ở [discharge-autofill-engine.js](../extension/src/content/discharge-autofill-engine.js) (native value setter + synthetic `input`/`change`, pre-clear `contenteditable` bằng `Range`, tuần tự hóa `rc-virtual-list` Select portal, không dispatch `Escape` làm đóng modal).
   - Giữ nguyên nguyên tắc **Human-in-the-Loop**: không bao giờ tự click nút `Lưu` trên `Thông tin ra viện` (đặc biệt khi chọn `Chuyển tuyến` để bác sĩ tự chọn `Viện chuyển đến` và kiểm tra trước khi lưu).

---

## 6. RỦI RO & ĐIỂM CẦN LƯU Ý KHI SANG `/plan`

1. **Tên option `Tình trạng ra viện*` trên HIS dài hơn bình thường:**
   - Giá trị `huongDieuTri: 40` có nhãn chính xác là **`"Chuyển tuyến/Chuyển cơ sở KBCB theo yêu cầu chuyên môn"`** (không phải `"Chuyển viện"` hay chỉ `"Chuyển tuyến"`). Logic chọn AntD Select cần khớp chính xác chuỗi này.
2. **Phụ thuộc `vienChuyenDenId` khi chạy `Tạo & Ký Giấy chuyển tuyến` độc lập:**
   - Trên form HIS, `Kính gửi *` (`vienChuyenDenId`) là trường bắt buộc (`*`). Nếu bác sĩ chưa chọn `Viện chuyển đến` và bấm Lưu trên `Thông tin ra viện`, `tongKetRaVien.vienChuyenDenId` sẽ là `null`. Extension cần chặn và thông báo rõ ngay trước khi `POST /nb-chuyen-vien` để tránh lỗi API hoặc tạo phiếu thiếu nơi chuyển đến.
3. **Khác biệt JWT vs `nguoiKyId`:**
   - Tài khoản đăng nhập (`BM090` / `11152`) không có quyền `KCV (2202)`, trong khi `VD01207` (`4584`) có quyền. Cần lấy `nguoiKyId` từ Settings (`doctorCode`) và đối chiếu danh sách `dsQuyenKyId=2202` trước khi trình ký.
4. **Payload `POST /nv-lich-su-ky/trinh-ky` của `EMR_BA072` khác Tờ bìa BA:**
   - Giấy chuyển tuyến dùng `{"baoCaoDaInId": <id>, "trinhKyVaiTroId": null, "nguoiKyId": <id>}` (lấy `baoCaoDaInId` từ `GET /api/his/v1/nb-chuyen-vien/phieu-chuyen-vien/{chuyenVienId}`), không dùng payload flatten `duLieu` như `EMR_BA001.1`. *(Lưu ý: capture `Gan-ky-Chuyen-tuyen-2` cho thấy `trinh-ky` của `EMR_BA072` trả về JSON `{ code: 0, data: { id: 3236151, trangThai: 10 } }`, khác với `EMR_BA001.1` trả về body rỗng; helper `res.text()` xử lý tốt cả 2 trường hợp.)*
5. **Sinh thừa bản in `baoCaoDaInId`:**
   - Mỗi lần gọi `GET /nb-chuyen-vien/phieu-chuyen-vien/{id}` đều tạo `id` mới (`29365336` → `29365502`), nên bắt buộc kiểm tra `P054` trên `phieu-in` trước khi gọi.

---

## 7. BƯỚC TIẾP THEO

→ Chạy `/plan` để thiết kế kiến trúc module chi tiết, UI/UX Popup + Floating Widget, message contracts và test plan cho từng phase.
