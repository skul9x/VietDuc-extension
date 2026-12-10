# 💡 BRIEF: Auto làm & gán ký Mục A [HC] (P123 / EMR_BA012) (v5.13)

**Ngày tạo:** 2026-12-10  
**Trạng thái:** Draft — Ready for Review / `/plan`  
**Nguồn đối chiếu:** Capture thực tế `Muc-A-HC/` (BN `603797`), `tomtatBA.txt`, `extension/src/popup/popup.html`, `extension/src/background/cover-sheet-service.js`

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

1. **Thao tác thủ công tốn thời gian ở khu vực `Mục A [HC]`:**
   - Hiện tại card `Mục A [HC]` trong Tab `Làm Hội chẩn` chỉ kiểm tra trạng thái ký (`P123`) và cung cấp nút `Mở Mục A [HC]`.
   - Bác sĩ vẫn phải mở tab Editor HIS (`EMR_BA012`), tự nhập hoặc copy-paste từng mục lâm sàng (`I. Lý do vào viện`, `1. Quá trình bệnh lý`, `2. Bệnh ngoại khoa`, `+ Thần kinh`, `5. Tóm tắt bệnh án`), tự điền 4 chỉ số sinh tồn (`Mạch`, `Nhiệt độ`, `Huyết áp`, `Nhịp thở`), điền các mục khám toàn thân/cơ quan mặc định, rồi mới bấm Lưu và Gán ký.
2. **Toàn bộ luồng có thể tự động hóa 100% qua HIS API:**
   - Qua phân tích capture thực tế trong `Muc-A-HC/` (BN `603797`) và cấu hình biểu mẫu `GET /api/his/v1/dm-bao-cao/tong-hop/463` (`EMR_BA012`):
     - Luồng HIS thực hiện chuẩn `GET` → `PUT` → `POST /trinh-ky` → post-check `phieu-in` (không cần mở tab Editor hay thao tác DOM).
     - `GET /api/his/v1/nb-benh-an-muc-a/{nbDotDieuTriId}` trả sẵn `gioiTinh` (`1 = nam`, `2 = nữ`) và `tuoi` (có `ngaySinh` làm fallback) để tự điền vào mẫu `tomtatBA.txt`.

---

## 2. GIẢI PHÁP ĐỀ XUẤT (ĐÃ CHỐT)

### 2.1. Luồng 1 nút `"Làm mục A"` (Chốt #1 & #2)
- Nút chính **`Làm mục A`** thực hiện chuỗi 3 bước nối tiếp trên Service Worker:
  1. **Auto điền & Lưu Mục A (`PUT /api/his/v1/nb-benh-an-muc-a/{id}`)** với đầy đủ các trường động và mặc định.
  2. **Gán ký Cấp 1 (`POST /api/his/v1/nv-lich-su-ky/trinh-ky`)** cho phiếu `P123` (`baoCaoId: 463`, `chuKySo: 1`, `viTri: 1`, `nguoiKyId: jwt.nhanVienId`).
  3. **Post-check (`GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{id}`)** để xác nhận trạng thái đã gán ký thành công trên server.
- **Bảo vệ phiếu đã ký:** Nếu `P123` đã ký (`signed === true`), **khóa nút `"Làm mục A"`** (không cho `PUT` ghi đè phiếu đã ký), chỉ giữ nút phụ **`Mở Mục A [HC]`** để bác sĩ mở xem.
- **Ghi đè không hỏi khi chưa ký:** Nếu `P123` chưa ký (dù hồ sơ đã có dữ liệu cũ hay sinh hiệu cũ từ điều dưỡng), **ghi đè toàn bộ** các mục động + mục default theo flow mẫu mà không bật hộp thoại hỏi xác nhận.

### 2.2. Quy tắc điền & biến đổi nội dung (Chốt #4 & #5)
- **Input từ bác sĩ — `2. Bệnh ngoại khoa:` (`ngoaiKhoa`, `size: 2000`):**
  - Nhập qua `<textarea>` gọn ngay trong card `Mục A [HC]` (ví dụ: `"Đau vùng cổ gáy, đau tăng khi vận động cột sống cổ, có thể lan xuống vai và hai tay. Hạn chế vận động cột sống cổ, ấn đau vùng cạnh sống cổ ngang mức C4-C5."`).
- **`I. Lý do vào viện:` (`lyDoDenKham`, `size: 100` — lưu ý: KHÔNG phải `lyDoVaoVien`):**
  - Tự động tách đoạn đầu của `2. Bệnh ngoại khoa:` trước dấu ngăn cách đầu tiên trong bộ `[ , ; . \n ]`, rồi `trim()`.
  - Hiển thị 1 ô preview nhỏ (cho phép bác sĩ chỉnh sửa nhanh) ngay trong card trước khi bấm `Làm mục A`.
- **`1. Quá trình bệnh lý:` (`quaTrinhBenhLy`, `size: 1000`):**
  - Định dạng cố định:
    ```text
    Theo bệnh nhân kể lại, bệnh nhân bị {lyDoLower} từ lâu. Chưa điều trị gì đợt này vào Bệnh viện Việt Đức khám và điều trị. 
    ```
  - Trong đó `{lyDoLower}` là nội dung `I. Lý do vào viện:` đã **hạ chữ cái đầu tiên xuống viết thường** (áp dụng cho cả trường hợp chữ đầu là từ viết tắt in hoa như `"CSTL"`, `"TVĐĐ"`).
- **`+ Thần kinh:` trong `3. Các cơ quan:` (`thanKinh`, `size: 1000`):**
  - Nội dung giống hệt `2. Bệnh ngoại khoa:` (`ngoaiKhoa`).
- **`5. Tóm tắt bệnh án:` (`tomTatBenhAn`, `size: 1500`):**
  - Dùng đúng nguyên văn 6 dòng trong `tomtatBA.txt` (giữ nguyên chính tả `"lí do"`):
    ```text
    Bệnh nhân {XXX1} {XXX2} tuổi, vào viện với lí do {XXX3}. Khám thấy:
    Bệnh nhân tỉnh, da niêm mạc hồng
    Không sốt
    {XXX4}
    Tim đều, T1, T2 rõ
    Phổi không ran, thông khí tốt
    ```
  - Mapping placeholder:
    - `{XXX1}`: giới tính chữ thường tự động từ `GET nb-benh-an-muc-a/{id}` (`gioiTinh === 1` → `"nam"`, `gioiTinh === 2` → `"nữ"`).
    - `{XXX2}`: tuổi tự động từ `data.tuoi` (fallback tính từ `data.ngaySinh` nếu `tuoi` bị `null`).
    - `{XXX3}`: `lyDoLower` (nội dung `I. Lý do vào viện:` hạ chữ cái đầu, bỏ dấu `.` thừa ở cuối nếu có).
    - `{XXX4}`: nội dung `2. Bệnh ngoại khoa:`.
- **Chỉ số sinh tồn (`chiSoSong.*` — KHÔNG sửa top-level `mach`/`nhietDo`/... và bảo toàn `chiSoSong.canNang`/`chieuCao`/`bmi`/`hoTro`/`thoiGian`):**
  - `chiSoSong.mach`: số nguyên ngẫu nhiên trong đoạn `[70, 100]` (cả 2 đầu mút).
  - `chiSoSong.nhietDo`: số thập phân ngẫu nhiên bước nhảy `0.1` trong đoạn `[36.5, 37.0]` (`36.5, 36.6, 36.7, 36.8, 36.9, 37.0`), gửi kiểu JSON `Number` dấu chấm.
  - `chiSoSong.huyetApTamThu`: số nguyên ngẫu nhiên trong đoạn `[105, 130]` (cả 2 đầu mút).
  - `chiSoSong.huyetApTamTruong`: số nguyên ngẫu nhiên trong đoạn `[60, 70]` (cả 2 đầu mút).
  - `chiSoSong.nhipTho`: số nguyên ngẫu nhiên trong đoạn `[18, 21]` (cả 2 đầu mút).

### 2.3. Bảng giá trị Default ghi đè cho các mục còn lại (Chốt #3)
Đối chiếu nguyên văn payload thực tế trong `Muc-A-HC/20261210_184425_PUT_api_his_v1_nb-benh-an-muc-a_603797.txt`:

| Trường API (`EMR_BA012`) | Mục trên phiếu | Giá trị ghi đè mặc định |
|---|---|---|
| `tienSuBanThan` | Tiền sử bản thân | `"khỏe mạnh"` |
| `tienSuGiaDinh` | Tiền sử gia đình | `"KHOẺ"` |
| `toanThan` | 1. Toàn thân | `"BN Tỉnh\nda niêm mạc bình thường"` |
| `tuanHoan` | + Tuần hoàn | `"Tim đều T1 T2 rõ"` |
| `hoHap` | + Hô hấp | `"Phổi thông khí được"` |
| `tieuHoa` | + Tiêu hoá | `"Bụng mềm không chướng"` |
| `thanTietNieu` | + Thận - Tiết niệu - Sinh dục | `"Hố thận hai bên không căng gồ"` |
| `coXuongKhop` | + Cơ - Xương - Khớp | `"Chưa phát hiện bất thường"` |
| `taiMuiHong` | + Tai - Mũi - Họng | `"Chưa phát hiện bất thường"` |
| `rangHamMat` | + Răng - Hàm - Mặt | `"Chưa phát hiện bất thường"` |
| `mat` | + Mắt | `"Chưa phát hiện bất thường"` |
| `noiTiet` | + Nội tiết, dinh dưỡng... | `"Chưa phát hiện bất thường"` |
| `tienLuong` | V. Tiên lượng | `"DÈ DẶT"` |
| `huongDieuTriMoTa` | VI. Hướng điều trị | `"CHUYÊN KHOA"` |

**Các trường bảo toàn (không ghi đè):** Toàn bộ thông tin hành chính, BHYT, chẩn đoán readOnly (`cdChinh`, `cdKemTheo`), `benhAn`, `keHoachDieuTri`, `chiSoSong.canNang`/`chieuCao`/`bmi`/`hoTro`/`thoiGian`, `thoiGianTao`, `tenNguoiIn`, `vaoVienNgayThu`, `dacDiemLienQuanBenh`, `xetNghiemCanLam`, `phanBiet`.

### 2.4. Hợp đồng API HIS (`Muc-A-HC/`)
1. **Pre-check trạng thái ký:** `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{id}` (kèm fallback `chiDinhTuLoaiDichVu=201` khi cần) → lọc phiếu `P123` (`baoCaoId: 463`). Chặn ngay nếu đã ký (`signed === true`).
2. **Lấy bản ghi Mục A hiện tại:**
   `GET /api/his/v1/nb-benh-an-muc-a/{id}?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P123&nbDotDieuTriId={id}&baoCaoId=463&khongIn=false`
   → Lấy toàn bộ object hiện có + `gioiTinh`, `tuoi` (`ngaySinh` fallback).
3. **Lưu Mục A:**
   `PUT /api/his/v1/nb-benh-an-muc-a/{id}`
   → Merge các trường đã điền/mặc định vào bản ghi từ `GET`, xóa key top-level `id`, bổ sung metadata theo capture: `baoCaoId: "463"`, `chiDinhTuLoaiDichVu: "201"`, `khongIn: "false"`, `kySo: "true"`, `maManHinh: "006"`, `maPhieuKy: "P123"`, `maViTri: "00601"`, `nbDotDieuTriId: String(id)`, `duLieu1: { thanhTien: null }`.
4. **Gán ký Cấp 1:**
   `POST /api/his/v1/nv-lich-su-ky/trinh-ky`
   → Body:
   `{ baoCaoId: 463, soPhieu: String(id), nbDotDieuTriId: String(id), khoaChiDinhId: null, khoaThucHienId: null, chuKySo: 1, viTri: 1, nguoiKyId: <jwt.nhanVienId>, duLieu: <flattened 1-level từ response PUT với baoCaoId: 463> }`
   *(Lưu ý: HIS trả `200 OK` với body rỗng.)*
5. **Post-check xác nhận ký:**
   `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{id}` → xác nhận `trangThai: 10`, `lichSuKyId != null`, và `dsChuKy[0].tenNguoiKy`.

### 2.5. Tối ưu UI/UX Popup & Lưu nháp (Đã chốt UI #1, #2, #3)
- **Bỏ sub-badge lặp & tự thu gọn khi Đã ký (Chốt UI #1):**
  - Xóa sub-badge trùng lặp (`#muc-a-subbadge` / `.muc-a-subbadges`); chỉ giữ 1 badge trạng thái ở header + 1 dòng info gọn (`P123 · <Người ký>` / `P123 · Chưa gán ký`).
  - Khi `signed === true`, ẩn toàn bộ vùng form nhập liệu và nút `Làm mục A`: card tự thu gọn chỉ còn header + dòng info + nút `Mở Mục A [HC]` full-width.
  - Khi `Chưa ký`, bung vùng form nhập liệu.
- **Tối giản tuyệt đối (Chốt UI #3):**
  - Chỉ hiển thị đúng 2 ô nhập trong card (`2. Bệnh ngoại khoa:` và `I. Lý do vào viện:`), không thêm presets và không thêm `<details>` xem trước `1. Quá trình bệnh lý` / `5. Tóm tắt bệnh án`.
- **Ô `2. Bệnh ngoại khoa:` auto-grow mượt & thao tác nhanh:**
  - Dùng CSS native `field-sizing: content` (`min-block-size: 3lh`, `max-block-size: 8lh`, `resize: none`).
  - Góc phải label có micro-indicator `Đã lưu nháp` + link `Xóa` (chỉ hiện khi ô có chữ) để xóa trắng nhanh.
  - Hỗ trợ phím tắt `Ctrl + Enter` ngay trong ô để kích hoạt `Làm mục A`.
- **Ô `I. Lý do vào viện:` dạng Smart Derived Field:**
  - Ẩn hoàn toàn khi ô `2. Bệnh ngoại khoa:` đang trống (progressive disclosure).
  - Khi có nội dung, tự hiện 1 dòng gọn với nền nhạt + nhãn `(Tự tách)`; khi user bấm sửa tay, chuyển nền trắng và hiện link `↺ Tự tách` (hoặc bấm `Esc`) để khôi phục đồng bộ tự động.
  - Hiện bộ đếm `xx/100` khi độ dài vượt `80` ký tự (giới hạn `size: 100` của `lyDoDenKham` trên HIS).
- **Thanh hành động 1 hàng & màu sắc đồng bộ (Chốt UI #2):**
  - Khi chưa ký, xếp 1 hàng gồm nút chính **`Làm mục A`** (`flex: 1`, màu **tím indigo** `--his-cover` / `--his-cover-hover` đồng bộ với các nút gán ký như `P205` / Tờ bìa) + nút phụ gọn **`Mở ↗`** ở bên phải.
- **Phản hồi đa bước & tóm tắt sinh hiệu inline:**
  - Đổi text nút theo từng pha (`Đang lưu...` → `Đang gán ký...` → `Đang xác nhận...`).
  - Sau khi xong, hiển thị inline trong `.status-slot` (`role="status" aria-live="polite"`) kèm chỉ số sinh hiệu vừa sinh (ví dụ: `✓ Đã lưu & gán ký P123 (M 84 · 36.8°C · HA 118/66 · NT 19)`).
  - Nếu `PUT` thành công nhưng `trinh-ky` lỗi, hiển thị cảnh báo vàng rõ ràng và giữ form để bấm thử lại.
- **Lưu nháp cả 2 trường (`ngoaiKhoa` + `lyDoOverride`):**
  - Lưu theo `patientId` trong `chrome.storage.local`; tự xóa nháp của bệnh nhân đó sau khi `Làm mục A` thành công hoặc khi user bấm `Xóa` / xóa trắng.

```text
── TRẠNG THÁI: CHƯA KÝ (Bung gọn) ──────────────────────
┌──────────────────────────────────────────────────────┐
│ Mục A [HC]                   [Chưa ký]  Kiểm tra     │
│ 2. Bệnh ngoại khoa:                Đã lưu nháp · Xóa │
│ ┌──────────────────────────────────────────────────┐ │
│ │ Đau vùng cổ gáy, đau tăng khi vận động cột sống  │ │
│ │ cổ, có thể lan xuống vai và hai tay...           │ │
│ └──────────────────────────────────────────────────┘ │
│ I. Lý do vào viện:                   (Tự tách)       │
│ ┌──────────────────────────────────────────────────┐ │
│ │ Đau vùng cổ gáy                                  │ │
│ └──────────────────────────────────────────────────┘ │
│ [        Làm mục A (Ctrl+Enter)        ]  [ Mở ↗ ]   │
│ ℹ Sẽ tự điền sinh hiệu & mặc định rồi gán ký P123    │
└──────────────────────────────────────────────────────┘

── TRẠNG THÁI: ĐÃ KÝ (Tự thu gọn) ──────────────────────
┌──────────────────────────────────────────────────────┐
│ Mục A [HC]                     [Đã ký]  Kiểm tra     │
│ P123 · Đã ký — Trần Đình Toản                        │
│ [                 Mở Mục A [HC]                    ] │
│ ✓ Đã lưu & gán ký (M 84 · 36.8°C · HA 118/66 · NT 19)│
└──────────────────────────────────────────────────────┘
```

---

## 3. BEST PRACTICES KIẾN TRÚC & LẬP TRÌNH (MV3 + HIS)

- **API-First + Read-Modify-Write + Per-Patient Concurrency Lock:** Thực hiện toàn bộ `GET` → `PUT` → `POST /trinh-ky` → `GET phieu-in` trong Service Worker kèm per-patient in-flight lock (tránh double-click và lost update trên 570+ trường không liên quan).
- **Multi-Step `PUT` → `Sign` → Post-Check & Timeout Reconciliation:** Xem `PUT` và `trinh-ky` là 2 pha tách biệt trong cùng pipeline; vì `POST /trinh-ky` trả body rỗng, luôn post-check `phieu-in` (kể cả khi gặp timeout/network error) để đối chiếu trạng thái thực tế trên server. Nếu `PUT` thành công nhưng `trinh-ky` lỗi, trả kết quả `partial: true` (`putSucceeded: true, signed: false`) để user bấm thử lại an toàn; lỗi auth (`NO_TOKEN`, `UNAUTHORIZED`, `INVALID_TOKEN`) phải short-circuit và xóa token cache ngay.
- **Debounced Draft Persistence + Unload Flush + LRU Eviction (`chrome.storage.local`):** Gom toàn bộ nháp vào 1 storage key map theo `patientId` (tránh vượt ngưỡng ~120 writes/phút của `chrome.storage.local`), debounce `400ms` khi gõ, flush ngay tại `visibilitychange` (`hidden`) / `pagehide` khi popup đóng đột ngột, và giữ tối đa `50` bản nháp gần nhất (LRU theo `updatedAt`) để bảo vệ quota.
- **Pure Domain Separation (`muc-a-domain.js`) + Unicode-Safe Vietnamese Lowercasing:** Tách toàn bộ parse lý do vào viện, dựng text, sinh sinh hiệu và build payload sang module thuần (zero DOM, zero network). Dùng `str.normalize("NFC")` + `new Intl.Segmenter("vi", { granularity: "grapheme" })` + `.toLocaleLowerCase("vi")` để hạ đúng grapheme đầu tiên tiếng Việt mà không làm gãy dấu tổ hợp Unicode.
- **HTML Escaping & Clean Rich-Text Formatting:** Escape `&`, `<`, `>`, `"`, `'` trên chuỗi nhập từ người dùng trước khi đổi `\r?\n` thành `<br>` cho các trường rich-text EMR (`lyDoDenKham`, `quaTrinhBenhLy`, `ngoaiKhoa`, `thanKinh`, `tomTatBenhAn`) để tránh vỡ markup khi text có dấu `<`, `>` (như `"->"` hoặc `"< 5cm"`) và không tạo rác `<span>` lồng nhau.
- **Injectable RNG (`rng = Math.random`) cho Deterministic Unit Tests:** Truyền hàm `rng` vào bộ sinh chỉ số sinh tồn để `node:test` kiểm thử chính xác các đầu mút `[min, max]` và bước nhảy `0.1` mà không bị flaky.
- **Native CSS `field-sizing: content` + `lh` Units & Design Token Parity:** Tránh hack JS `scrollHeight` gây nhảy layout trong popup `392px × 580px`, kẹp `min-block-size: 3lh; max-block-size: 8lh`, dùng lại CSS custom properties của `popup.css` (`--his-cover`, `--his-primary` focus-visible ring, `--his-status-*`) và `role="status" aria-live="polite"` (zero `window.alert()`).
- **Pure UI View-Model (`computeMucADisplay`):** Tách logic tính trạng thái hiển thị (collapsed/expanded khi đã ký, nhãn nút theo từng pha, dirty-override của ô Lý do, cảnh báo vượt 100 ký tự) sang `extension/src/shared/ui-helpers.js` để unit test 100% không cần DOM thật.

---

## 4. ĐỐI TƯỢNG SỬ DỤNG

- **Primary:** Bác sĩ điều trị / bác sĩ nội trú hoàn thiện Mục A hồ sơ hội chẩn trên HIS nội bộ (`http://10.212.1.100:2320`) và HIS ngoài viện (`https://his.vduh.org`, API `https://api-his.vduh.org`).

---

## 5. PHẠM VI (MVP vs OUT OF SCOPE)

### 🚀 MVP (Phạm vi v5.13):
- Pure domain module cho Mục A (`muc-a-domain.js`): tách `I. Lý do vào viện`, hạ chữ đầu chuẩn Unicode tiếng Việt, dựng `1. Quá trình bệnh lý`, `5. Tóm tắt bệnh án` từ mẫu `tomtatBA.txt` + `gioiTinh`/`tuoi`, random sinh hiệu theo range, map default fields, build payload `PUT` và `POST /trinh-ky`.
- Service Worker orchestrator + message routing: `GET` → `PUT` → `POST /trinh-ky` → post-check `phieu-in` với per-patient lock và partial-failure reporting.
- Popup UI trong card `#muc-a-section`: bỏ sub-badge lặp, tự thu gọn khi đã ký, `<textarea>` auto-grow (`field-sizing: content`) cho `2. Bệnh ngoại khoa:` + `Ctrl+Enter`, `<input>` `I. Lý do vào viện:` ẩn khi trống + `↺ Tự tách` / `Esc` + cảnh báo >80/100 ký tự, thanh nút 1 hàng với nút chính **`Làm mục A`** màu tím indigo (`--his-cover`) + nút phụ **`Mở ↗`**, hiển thị tóm tắt sinh hiệu vừa random sau khi xong, và lưu nháp cả `ngoaiKhoa` + `lyDoOverride` theo `patientId` (debounce + flush + LRU 50).
- Unit tests (`node:test`), sanitized fixture replay từ BN `603797`, static audit, và rebuild `extension/dist/`.

### 🚫 Out of Scope (Không làm trong bản này):
- Nút mẫu câu nhanh (presets) cho `2. Bệnh ngoại khoa:`.
- Khối xem trước thu gọn (`<details>`) cho `1. Quá trình bệnh lý` và `5. Tóm tắt bệnh án` (giữ popup gọn tuyệt đối).
- Ký Cấp 2 cho `P123` (vì cấu hình HIS cho `P123` là `soCapKy: 1`).
- Các mẫu Mục A chuyên khoa khác ngoài `EMR_BA012` / `P123` (như `P117`, Mắt).

---

## 6. ƯỚC TÍNH SƠ BỘ & RỦI RO

- **Độ phức tạp:** Trung bình (có thể chia 4 phase gọn: Domain thuần → Background service & routing → Popup UI & draft storage → Tests, fixtures & `dist` build).
- **Rủi ro & Cách giảm thiểu:**
  1. **`gioiTinh` hoặc `tuoi` bị `null` ở hồ sơ đặc biệt:** Fallback tính tuổi từ `ngaySinh`; nếu vẫn thiếu `gioiTinh`/`tuoi`, báo lỗi rõ ràng trước khi `PUT` thay vì ghi `{XXX1}`/`{XXX2}` rỗng.
  2. **Sai lệch schema `PUT` giữa bệnh nhân mới tạo và bệnh nhân đã có dữ liệu:** Giữ nguyên chiến lược Read-Modify-Write từ object `GET nb-benh-an-muc-a/{id}` và đối chiếu cấu trúc `duLieu` flatten 1 cấp từ response `PUT` (giống `P478`).
  3. **`POST /trinh-ky` trả body rỗng hoặc timeout:** Luôn post-check `phieu-in` để xác nhận trạng thái thực tế thay vì đoán theo body trả về.
  4. **Đóng popup đột ngột khi đang gõ:** Flush nháp ngay trên `visibilitychange` / `pagehide` thay vì chỉ dựa vào timer debounce.

---

## 7. BƯỚC TIẾP THEO

→ Chạy `/plan` để thiết kế chi tiết từng phase và triển khai.
