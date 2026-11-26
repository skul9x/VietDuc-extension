# 💡 BRIEF: Gán ký Tờ bìa bệnh án (Cover Sheet Signing Automation)

**Ngày tạo:** 2026-11-26  
**Phiên bản:** v3.0 (mở rộng từ [docs/BRIEF.md](./BRIEF.md) & [docs/BRIEF-discharge-autofill.md](./BRIEF-discharge-autofill.md))  
**Trạng thái:** Đã phân tích capture thực tế & thống nhất luồng — Sẵn sàng sang `/plan`

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

Sau khi xử lý bệnh án / thông tin ra viện, bác sĩ vẫn phải thực hiện chuỗi thao tác thủ công nhiều bước trên HIS để gán ký **Tờ bìa bệnh án Ngoại khoa [HC]**:
1. Bấm **In - Bác sĩ** tại trang chi tiết bệnh nhân và tìm chọn đúng phiếu **Tờ bìa bệnh án Ngoại khoa [HC]**.
2. Chờ mở tab Editor mới nặng tải hàng chục request phụ trợ (danh mục báo cáo, dữ liệu mẫu, ICD, nhân viên quyền ký...).
3. Kiểm tra/điền 2 ô chẩn đoán trước phẫu thuật (`cdTruocPhauThuatId`) và chẩn đoán sau phẫu thuật (`cdSauPhauThuatId`) nếu đang bị trống.
4. Mở danh sách người ký cấp 1 (`Bác sĩ điều trị` - `QK003`), tìm và chọn tên mình để gán ký/trình ký rồi chờ trang tải lại.

---

## 2. GIẢI PHÁP ĐỀ XUẤT & LUỒNG NGƯỜI DÙNG (USER FLOW)

- **Cơ chế thực thi:** Gọi API trực tiếp từ **MV3 Background Service Worker** ngay tại trang chi tiết bệnh nhân (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`), hoàn tất trong ~1–2 giây, không cần mở tab Editor.
- **Người được gán ký cấp 1 (`chuKySo: 1`, `viTri: 1`):** Luôn là **tài khoản bác sĩ đang đăng nhập trên HIS**, tự động trích xuất `nhanVienId`, `user_name`, `full_name` từ JWT Bearer token đã bắt được trong `chrome.storage.session`.
- **Trải nghiệm 1-click gán ký ngay (không hộp thoại xác nhận):**
  - Giao diện **Floating Widget** và **Toolbar Popup** hiển thị sẵn tên bác sĩ đang đăng nhập (trích từ JWT) cùng trạng thái gán ký của tờ bìa để nhận diện trực quan trước khi bấm.
  - Bác sĩ bấm nút **`Gán ký Tờ bìa BA`** để thực thi ngay.
- **Chống trùng (Idempotent Guard):** Luôn kiểm tra trạng thái ký trước khi gửi yêu cầu ghi; nếu đã gán ký cấp 1 (`trangThai >= 10` / có `lichSuKyId` / có `dsChuKy` cấp 1) thì chặn gửi lại và thông báo rõ tên bác sĩ đã được gán ký.
- **Hậu kiểm trực quan:** Sau khi gán ký thành công (hoặc khi phát hiện đã gán ký sẵn), hiển thị nút/link **`Mở Tờ bìa BA`** để mở đúng URL Editor (`/editor/bao-cao/EMR_BA001.1/{id}?...`) trong tab mới nếu bác sĩ muốn xem hoặc đối chiếu lại.

---

## 3. ĐẶC TẢ LUỒNG API & QUY TẮC XỬ LÝ DỮ LIỆU

*(Đối chiếu từ 2 bộ capture `Flows/Click to bia benh an` và `Flows/Gan-ki-to-bia-BA`)*

### 3.1. Định danh phiếu mục tiêu
- Khớp chính xác phiếu: `ma === "P478"` / `maBaoCao === "EMR_BA001.1"` / `baoCaoId === 1002` (*Tờ bìa bệnh án Ngoại khoa [HC]*, `apiBaoCao: "api/his/v1/nb-benh-an-to-bia"`).
- **Phân biệt chặt:** Không nhầm với `P035` (`EMR_BA254`, `baoCaoId: 331` — *Bìa quyển Hồ sơ bệnh án*).

### 3.2. Chuỗi API tuần tự
1. **Giải mã JWT Bearer token (`base64url`):** Lấy `nhanVienId`, `user_name`, `full_name` và kiểm tra hạn `exp` (nếu thiếu hoặc hết hạn thì dừng và báo người dùng thao tác trên HIS để làm mới phiên).
2. **`GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{id}?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=200`**
   - Tìm đúng entry `P478` / `EMR_BA001.1` / `baoCaoId: 1002`.
   - Kiểm tra idempotent lớp 1 qua `dsSoPhieu[0]` (`trangThai`, `lichSuKyId`, `dsChuKy`).
   - Dựng URL hậu kiểm Editor:  
     `/editor/bao-cao/EMR_BA001.1/{id}?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P478&nbDotDieuTriId={id}&baoCaoId=1002&khongIn=false`
3. **`GET /api/his/v1/nb-benh-an-to-bia/{id}?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P478&nbDotDieuTriId={id}&baoCaoId=1002&khongIn=false`**
   - Kiểm tra idempotent lớp 2: xác nhận `data.lichSuKy == null` (nếu đã có `lichSuKy` thì dừng và báo đã gán ký).
4. **Xử lý 2 ô Chẩn đoán trước/sau phẫu thuật:**
   - Chỉ tự động điền `cdTruocPhauThuatId` và/hoặc `cdSauPhauThuatId` khi giá trị hiện tại đang trống (`null` / `undefined` / `""`).
   - Lấy mã ID ICD từ chuỗi fallback:  
     `cdVaoDieuTriId ?? cdKhoaKhamBenhId ?? dsCdVaoVienId?.[0] ?? benhAn?.dsCdChinhId?.[0] ?? dsCdChinh?.[0]?.id`
   - Nếu ô nào đã có giá trị sẵn thì **giữ nguyên**.
5. **`PUT /api/his/v1/nb-benh-an-to-bia/{id}`**
   - Gửi dữ liệu đã cập nhật: bỏ top-level `id`, truyền `baoCaoId: String(baoCaoId)`, `nbDotDieuTriId: String(id)`, `duLieu1: { thanhTien: null }`, cùng metadata `maManHinh`, `maViTri`, `chiDinhTuLoaiDichVu`, `kySo`, `maPhieuKy`, `khongIn`.
   - Nhận về `savedData` đã được server hydrate đầy đủ object `cdTruocPhauThuat` và `cdSauPhauThuat`.
6. **`POST /api/his/v1/nv-lich-su-ky/trinh-ky`**
   - Body gồm:
     - Top-level: `baoCaoId: 1002`, `soPhieu: String(id)`, `nbDotDieuTriId: String(id)`, `khoaChiDinhId: null`, `khoaThucHienId: null`, `chuKySo: 1`, `viTri: 1`, `nguoiKyId: jwt.nhanVienId`
     - `duLieu`: dựng từ `savedData` — giữ nguyên các object con và **flatten 1 cấp** dạng `<parent>_<child>` cho mọi plain object không rỗng (như `benhAn`, `cdKhoaKhamBenh`, `cdTruocPhauThuat`, `cdSauPhauThuat`, `cdVaoDieuTri`, `khoaNhapVien`); đặt `cdTuVong: savedData.cdTuVong ?? {}`, `duLieu1: { thanhTien: null }`, `uniqKey: crypto.randomUUID()`.
7. **Xác nhận trạng thái sau trình ký:**
   - Gọi lại `GET phieu-in` để lấy `lichSuKyId` mới tạo và xác nhận `trangThai === 10`.

---

## 4. PHẠM VI TÍNH NĂNG (MVP v3.0 vs BACKLOG)

### 🚀 MVP (v3.0)
- [ ] Nút **`Gán ký Tờ bìa BA`** đồng bộ trên cả **Floating Widget** và **Toolbar Popup**, hiển thị sẵn người ký đang đăng nhập (`{user_name} - {full_name}`) và trạng thái ký.
- [ ] Orchestration API trực tiếp trong **Service Worker** với in-flight lock chống bấm đúp và kiểm tra idempotent 2 lớp (`phieu-in` + `nb-benh-an-to-bia`).
- [ ] Tự điền `cdTruocPhauThuatId` / `cdSauPhauThuatId` chỉ khi đang trống (giữ nguyên nếu đã có).
- [ ] Nút/link **`Mở Tờ bìa BA`** mở tab Editor để kiểm tra lại khi cần.
- [ ] Xử lý lỗi rõ ràng: chưa bắt được token, JWT hết hạn, tài khoản không có quyền ký `QK003`, bệnh nhân không có phiếu `P478`, lỗi mạng/timeout.
- [ ] Unit + integration tests (`node:test`) bám sát fixture thực tế trong `Flows/`.

### 💭 Backlog (làm sau nếu cần)
- [ ] Cho phép chọn gán ký hộ bác sĩ khác qua Settings.
- [ ] Hỗ trợ ký cấp 2 (`Ký Chuyển viện` - `quyenKy2Id: 2202`) hoặc các mẫu tờ bìa chuyên khoa khác.
- [ ] Tự động kiểm tra và hiển thị badge trạng thái tờ bìa ngay khi vào trang bệnh nhân.

---

## 5. BEST PRACTICES (MV3 + CLINICAL/EMR) & RỦI RO CẦN LƯU Ý KHI SANG `/plan`

1. **CRITICAL — Empty `200 OK` response ở `POST /api/his/v1/nv-lich-su-ky/trinh-ky`:**
   - Endpoint này trả về `200 OK` với body rỗng (`0 bytes`). Helper `fetch` bắt buộc phải đọc `await res.text()` trước rồi mới parse JSON khi có nội dung; tuyệt đối không gọi thẳng `res.json()` để tránh báo lỗi parse giả sau khi server đã trình ký thành công.
2. **Tương thích XML `EMR_BA001.1.xml`:**
   - Cần đối chiếu ít nhất 1 ca thực tế trên HIS giữa file XML `fileTruocKy` sinh từ extension và file XML sinh từ HIS Editor (kiểm tra đủ các key phẳng `<parent>_<child>`, `uniqKey`, `duLieu1`) để bảo đảm bản in / ký số không bị thiếu trường.
3. **Idempotency & Stateless MV3 Service Worker:**
   - Dùng in-flight lock chống double-click và luôn kiểm tra trạng thái nguồn từ HIS API thay vì cache dài hạn trong biến RAM của Service Worker (MV3 SW có thể sleep bất cứ lúc nào).
   - Không cần thêm permission mới trong `extension/manifest.json` (`host_permissions` đã bao phủ cả `:2320` và `:2301`).
4. **Phân biệt đúng phiếu Tờ bìa:**
   - Bắt buộc lọc theo `P478` / `EMR_BA001.1` / `baoCaoId: 1002`, tránh nhầm lẫn với `P035` (`EMR_BA254`).
5. **Quyền ký & Edge case thiếu ICD:**
   - Nếu tài khoản đang đăng nhập không có quyền `QK003` (*Bác sĩ điều trị*) hoặc bệnh nhân chưa có mã ICD chính, cần trả thông điệp tiếng Việt dễ hiểu (và giữ `null` chứ không gửi giá trị rác nếu không tìm thấy ICD nguồn).

---

## 6. ƯỚC TÍNH SƠ BỘ

- **Độ phức tạp:** Trung bình — gọn (tái sử dụng hoàn toàn kiến trúc Service Worker, Shadow DOM Floating Widget, Popup và bộ test `node:test` sẵn có).

---

## 7. BƯỚC TIẾP THEO

→ Chạy `/plan` để thiết kế kiến trúc module, message contract, giao diện UI và danh sách task/test chi tiết cho từng phase.
