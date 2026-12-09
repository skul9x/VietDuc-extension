# 💡 BRIEF: Gán ký 2 cấp Tờ bìa bệnh án P478 & Gán kí thủ trưởng 2 tờ P036, P060 (v5.12)

**Ngày tạo:** 2026-12-09  
**Trạng thái:** Draft — Ready for Review / `/plan`  
**Nguồn đối chiếu:** Capture thực tế `ki-to-bia/` & `Gan-ki-thu-truong/` (BN `594441`)

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

1. **Tờ bìa bệnh án Ngoại khoa [HC] (`P478` / `EMR_BA001.1` / `baoCaoId: 1002`):**
   - Theo cấu hình chân ký của HIS (`GET /api/his/v1/dm-bao-cao-chan-ky/1002`), `P478` có `soCapKy: 2`:
     - **Cấp 1 (`chuKySo: 1`, `viTri: 1` — "TRƯỞNG KHOA (1)"):** `quyenKy1Id: 3` (`QK003` — Bác sĩ điều trị).
     - **Cấp 2 (`chuKySo: 2`, `viTri: 1` — "TL. GIÁM ĐỐC BV (2)"):** `quyenKy2Id: 2202` (`KCV` — Ký Chuyển viện).
   - Hiện tại extension mới chỉ thực hiện gán ký **Cấp 1** (`jwt.nhanVienId`). Đồng thời, `extractCoverSheetSignStatus()` đang coi hồ sơ đã ký xong ngay khi thấy `trangThai >= 10` hoặc `lichSuKyId != null`, làm nút **"Gán ký Tờ bìa BA + Mục B"** bị khóa sớm sau Cấp 1 — bác sĩ vẫn phải mở Editor HIS để gán ký Cấp 2 thủ công.
2. **Nút "Gán kí thủ trưởng" cho 2 tờ `P036` & `P060` (`Gan-ki-thu-truong/`):**
   - Sau khi bác sĩ đã **ký số Cấp 1** trên `P036` (Giấy ra viện, `EMR_BA070`, `baoCaoId: 128`, `soCapKy: 2`) và `P060` (Giấy chứng nhận phẫu thuật [HC], `giay_chung_nhan_phau_thuat`, `baoCaoId: 130`, `soCapKy: 2`), bác sĩ cần giao tiếp **Cấp 2** (`chuKySo: 2`, quyền `KCV / 2202`) cho Thủ trưởng đơn vị trực tiếp từ Popup mà không cần mở từng phiếu trên HIS.
   - ⚠️ **Đặc thù quan trọng của HIS phát hiện từ `Gan-ki-thu-truong/`:** Ngay sau khi Cấp 1 ký số xong (`trangThai: 50`), HIS tự tạo sẵn 1 phần tử placeholder cho Cấp 2 trong `dsChuKy` (`{ chuKySo: 2, nguoiKyId: null, tenNguoiKy: null, quyenKyId: 2202, trangThai: 10 }`). Do đó cả `P478` và `P036`/`P060` bắt buộc phải kiểm tra `nguoiKyId != null` (hoặc `tenNguoiKy != null` / `trangThai >= 50` / `fileSauKy != null`), tuyệt đối không chỉ kiểm tra sự tồn tại của `chuKySo === 2`.

---

## 2. GIẢI PHÁP ĐỀ XUẤT (ĐÃ CHỐT)

### 2.1. Nguồn người ký Cấp 2 cho P478 (Chốt: 1A)
- Lấy từ mục **`Thủ trưởng đơn vị*`** (`hospitalDirectorCode`) trong Cài đặt (`chrome.storage.local`) — dùng chung với `P054` (cùng quyền `KCV / 2202`), **không thêm ô cài đặt mới**.
- Xác thực quyền ký và tra cứu `nguoiKyId` từ `GET /api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=2202` thông qua 2-tier cache 15 phút (`session-catalog-cache.js`).

### 2.2. Xử lý lỗi & tiếp tục độc lập cho P478 + P116 (Chốt: 2B + 3)
- **Thứ tự thực thi:** `P478 Cấp 1` → `P478 Cấp 2` → `Mục B (P116)`.
- **Cứ ký Cấp 1 trước:** Gán Cấp 1 bằng `jwt.nhanVienId`.
- **Nếu Cấp 2 lỗi** (thiếu quyền `KCV / 2202`, không tìm thấy nhân viên trong danh mục, thiếu `lichSuKyId`, hoặc lỗi mạng/HIS ở bước Cấp 2):
  - Ghi nhận lỗi Cấp 2 (`partial: true`) và cho phép hồ sơ ở trạng thái **ký dở dang** (đã xong Cấp 1, chưa xong Cấp 2) để có thể bấm gán tiếp lần sau.
  - **Vẫn tiếp tục chạy Mục B (`P116`)** (chỉ dừng toàn bộ và evict token nếu gặp lỗi xác thực phiên: `NO_TOKEN` / `UNAUTHORIZED` / `INVALID_TOKEN`).
- **Mục B (`P116`) giữ nguyên chỉ ký 1 cấp** (không bổ sung Cấp 2 cho `P116`).
- **Áp dụng P478 2 cấp cho cả 2 chế độ** `Ra viện` và `Chuyển tuyến`.

### 2.3. Hành vi đồng bộ với HIS cho P478 (Chốt: 5)
- **Tự nhận diện & Resume:** Tách riêng trạng thái `level1Signed` (`chuKySo === 1`) và `level2Signed` (`chuKySo === 2` với `nguoiKyId != null` / đã gán người ký thực) từ `phieu-in` và `nb-benh-an-to-bia.lichSuKy`. Nếu hồ sơ đã có chữ ký Cấp 1 từ trước (kể cả do **người khác** gán ký), tự động bỏ qua Cấp 1 và gán tiếp Cấp 2 bằng `lichSuKyId` hiện có.
- **Tự thích ứng `soCapKy === 1`:** Nếu HIS cấu hình `soCapKy === 1`, tự động bỏ qua bước Cấp 2 và coi `1/1` là hoàn thành.
- **Luồng API P478 Cấp 2 khớp 100% capture `ki-to-bia/`:**
  1. `GET /api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=2202` (từ 2-tier cache theo `apiOrigin`) để resolve `nguoiKyId` từ `hospitalDirectorCode`.
  2. `GET /api/his/v1/nb-benh-an-to-bia/{patientId}?...` để lấy bản ghi mới nhất kèm `lichSuKy` và `lichSuKy.id` (bắt buộc sau Cấp 1 vì `POST /trinh-ky` trả body rỗng).
  3. `PUT /api/his/v1/nb-benh-an-to-bia/{patientId}` (gọi lại giống HIS Editor, giữ logic điền chẩn đoán PT nếu trống, bỏ `id`, kèm query metadata & `duLieu1`).
  4. `POST /api/his/v1/nv-lich-su-ky/trinh-ky` với payload: `baoCaoId: 1002`, `soPhieu`, `nbDotDieuTriId`, `khoaChiDinhId: null`, `khoaThucHienId: null`, `chuKySo: 2`, `viTri: 1`, `id: <lichSuKyId>`, `nguoiKyId: <KCV signer ID>`, `duLieu` (flatten 1-level từ response `PUT` bao gồm `lichSuKy_*`, giữ `cdTuVong: null` nếu null, không chèn `uniqKey`).
  5. Post-check `GET phieu-in` để xác nhận trạng thái thực tế sau khi chạy.

### 2.4. Hiển thị Popup UI cho P478 (Chốt: 4A)
- Giữ **1 sub-badge gọn** cho `P478`:
  - `P478: Chưa kiểm tra` (muted)
  - `P478: Chưa ký` (0/2, warn)
  - `P478: 1/2 cấp` (warn — đã có Cấp 1, thiếu Cấp 2)
  - `P478: Đã ký (2/2)` (ok — hoặc `P478: Đã ký` khi `soCapKy === 1`)
- Dòng `Người ký:` hiển thị rõ người ký cả 2 cấp (ví dụ: `Cấp 1: <Tên> · Cấp 2: <Tên>`).
- Nút **"Gán ký Tờ bìa BA + Mục B"** chỉ khóa thành **"Đã gán ký"** khi P478 đủ cấp (`2/2` hoặc `1/1` nếu `soCapKy === 1`) **VÀ** Mục B (`P116`) đã ký (nếu có).

### 2.5. Gán kí thủ trưởng — `P036` & `P060` Cấp 2 (Đã chốt)
- **Vị trí UI (Chốt: 1A):** Đặt nút **`Gán kí thủ trưởng`** ngay trong card `4 tờ` (`#referral-section`) bên dưới nút `Gán kí 4 tờ ra viện / chuyển tuyến`, kèm dòng trạng thái `#director-sign-info` (`Thủ trưởng (P036, P060): ...`) và ô thông báo `#director-sign-status`. Hydrate trạng thái từ chính dữ liệu `phieu-in` của `GET_REFERRAL_STATUS` (**0 RPC phát sinh thêm** khi mở Popup).
- **Người ký (Chốt: 2):** Dùng chung mục **`Thủ trưởng đơn vị*`** (`hospitalDirectorCode`) trong Cài đặt và dùng chung 2-tier cache `dsQuyenKyId=2202` với `P054` và `P478` Cấp 2 (không thêm ô cài đặt).
- **Chặn sớm Cấp 1 chưa ký số thật (Chốt: 3B):** Bắt buộc từng phiếu (`P036`, từng phiếu `P060`) phải đã **ký số Cấp 1 hoàn chỉnh** (`lichSuKyId != null` VÀ `L1.trangThai >= 50 || L1.fileSauKy != null || L1.thoiGianKy != null`). Nếu chưa ký số Cấp 1 (chưa gán ký hoặc mới gán `trangThai: 10`), **chặn ngay từ đầu** cho phiếu đó (`LEVEL1_NOT_DIGITALLY_SIGNED`), không gửi `POST /trinh-ky` Cấp 2.
- **Multi-item, phiếu thiếu & tiếp tục độc lập (Chốt: 4A / 4B / 4C):**
  - **Nhiều lần mổ (`P060` nhiều phiếu):** Gán Cấp 2 cho **tất cả các phiếu `P060`** hiện có chưa gán Cấp 2.
  - **Không phẫu thuật (thiếu `P060`):** Bỏ qua `P060` âm thầm (không báo lỗi) và vẫn gán `P036`.
  - **Một phiếu lỗi, phiếu kia vẫn chạy:** Nếu 1 phiếu bị chặn (ví dụ `P036` chưa ký số Cấp 1 hoặc HIS báo lỗi không phải lỗi auth), **vẫn tiếp tục gán các phiếu còn lại** rồi trả `partial: true` kèm chi tiết từng phiếu. Chỉ dừng toàn bộ khi gặp lỗi xác thực phiên (`NO_TOKEN` / `UNAUTHORIZED` / `INVALID_TOKEN`).
- **Luồng API `POST /trinh-ky` khớp 100% `Gan-ki-thu-truong/`:**
  - Không cần `PUT` hay render lại phiếu in; gọi trực tiếp `POST /api/his/v1/nv-lich-su-ky/trinh-ky` với body tối giản:
    `{ "id": <lichSuKyId>, "chuKySo": 2, "nguoiKyId": <directorId> }`.
  - Sau đó post-check `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{id}?maManHinh=001&maViTri=00101` để xác nhận trạng thái thực tế.
- **Phạm vi chế độ & khóa nút (Chốt: 5):** Hoạt động ở **cả 2 chế độ** `Ra viện` và `Chuyển tuyến`; khóa nút thành `"Đã gán kí thủ trưởng"` khi tất cả phiếu hiện có trong `{P036, P060}` (tối thiểu 1 phiếu tồn tại) đều đã gán Cấp 2 (`nguoiKyId != null`).

---

## 3. BEST PRACTICES KIẾN TRÚC & LẬP TRÌNH (MV3 + HIS)

- **Server-Truth Resumable State Machine (Forward Recovery):** Luôn đọc trạng thái thực tế từ `phieu-in` và `nb-benh-an-to-bia.lichSuKy` thay vì giữ trạng thái phiên trong RAM (vì MV3 Service Worker có thể bị Chrome tắt sau ~30s idle), đảm bảo lần bấm sau luôn resume đúng cấp/phiếu còn thiếu và không gán trùng.
- **Guarded Level-2 Presence Detection:** Tách riêng hàm thuần `isSignatureEntryAssigned(entry)` (`nguoiKyId != null || tenNguoiKy != null || trangThai >= 50 || fileSauKy != null`) dùng chung cho cả `P478` và `P036`/`P060` để miễn nhiễm với slot `chuKySo: 2` rỗng do HIS tạo sẵn.
- **Step-Level Partial Failure & Continuation:** Cô lập lỗi nghiệp vụ từng bước (`P478` Cấp 2 vs `Mục B P116`; từng item `P036`/`P060`), trả `partial: true` kèm trạng thái từng bước/phiếu và thông báo cụ thể.
- **Auth/Fatal Error Short-Circuit vs Non-Fatal Continuation:** Lỗi phiên (`NO_TOKEN`, `UNAUTHORIZED`, `INVALID_TOKEN`) phải dừng ngay toàn bộ pipeline và xóa token + catalog cache theo `apiOrigin`; lỗi nghiệp vụ/mạng riêng của từng bước chỉ ghi nhận `partial` và tiếp tục các phần độc lập còn lại.
- **Ambiguous Network Outcome Reconciliation:** Khi `POST /trinh-ky` gặp timeout/lỗi mạng hoặc trả body rỗng (`200 OK`), luôn thực hiện post-check `phieu-in` để đối chiếu trạng thái thật trên server thay vì suy đoán.
- **2-Tier Cache & Concurrency Lock Reuse:** Tái sử dụng `fetchWithTwoTierCache` (`dsQuyenKyId=2202`, TTL 15 phút, cô lập theo `apiOrigin`, tự evict khi 401) cho cả `P054`, `P478` Cấp 2, và `P036`/`P060` Cấp 2; giữ `coverSheetInFlightMap` và `referralInFlightMap` chống double-click.
- **Pure Domain & View-Model Separation:** Giữ parser 2 cấp, gate 3B, payload builders, `computeCoverSheetDisplay`, và `computeDirectorTwoFormsDisplay` 100% pure trong `extension/src/shared/` để test độc lập bằng `node:test`.

---

## 4. ĐỐI TƯỢNG SỬ DỤNG

- **Primary:** Bác sĩ điều trị / bác sĩ nội trú hoàn thiện hồ sơ bệnh án ra viện và chuyển tuyến trên HIS nội bộ (`http://10.212.1.100:2320`) và HIS ngoài viện (`https://his.vduh.org`).

---

## 5. PHẠM VI

### 🚀 In-Scope (MVP):
- [ ] Bổ sung hằng số ký 2 cấp `P478` và `Gán kí thủ trưởng` (`MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS`, `DIRECTOR_SIGN_FORM_SPECS`) trong `extension/src/shared/constants.js`.
- [ ] Nâng cấp domain pure trong `extension/src/shared/cover-sheet-domain.js` (`isSignatureEntryAssigned`, `level1Signed`/`level2Signed`, `soCapKy`, `buildCoverSheetLevel2TrinhKyPayload`) và `extension/src/shared/referral-domain.js` (`isFormEntryLevel1DigitallySigned`, `isFormEntryLevel2Assigned`, `buildDirectorLevel2TrinhKyPayload`, `extractDirectorTwoFormStatus`).
- [ ] Nâng cấp `extension/src/background/cover-sheet-service.js` (`P478` Cấp 1 → Cấp 2 → `Mục B P116`, share `fetchPermissionCatalogWithCache`), `extension/src/background/referral-service.js` (`signDirectorTwoForms` với gate 3B, multi-item `P060`, bỏ qua `P060` thiếu, continuation 4C), và `extension/src/background/his-api-service.js`.
- [ ] Cập nhật `computeCoverSheetDisplay()` + thêm `computeDirectorTwoFormsDisplay()` (`extension/src/shared/ui-helpers.js`), cập nhật `extension/src/popup/popup.html`, `popup.css`, `popup.js` cho cả `P478` 2 cấp và nút **`Gán kí thủ trưởng`**.
- [ ] Tạo bộ fixture ẩn danh từ `ki-to-bia/` và `Gan-ki-thu-truong/`, viết unit + E2E test mới, đồng bộ hóa các test cũ bị ảnh hưởng, viết QA checklist, và rebuild `extension/dist/`.

### 🚫 Out-of-Scope:
- Không thêm ô Cài đặt mới (dùng lại `Thủ trưởng đơn vị*` / `hospitalDirectorCode`).
- Không thêm Cấp 2 cho Mục B (`P116`), Mục A (`P123`), `P1324`, hay `P025`.
- Không tự động bấm ký số USB Token / CA.

---

## 6. ĐÁNH GIÁ ĐỘ PHỨC TẠP & RỦI RO KỸ THUẬT

- **Độ phức tạp:** 🟡 Trung bình — luồng API cho cả `ki-to-bia/` và `Gan-ki-thu-truong/` đã được xác thực đầy đủ, cần xử lý chặt chẽ slot placeholder Cấp 2 rỗng trong `dsChuKy`, gate ký số Cấp 1 (3B), partial continuation, và tương thích test cũ.
- **Rủi ro & lưu ý:**
  1. **Slot Cấp 2 rỗng trong `dsChuKy`:** Nếu chỉ check `entry.chuKySo === 2` sẽ nhận nhầm slot rỗng (`nguoiKyId: null, trangThai: 10`) là đã gán ký — bắt buộc dùng `isSignatureEntryAssigned()`.
  2. **Độ trễ tạo `lichSuKyId` sau `P478` Cấp 1:** Nếu `GET /nb-benh-an-to-bia/{id}` chưa trả về `lichSuKy.id`, fallback đọc lại từ `phieu-in`.
  3. **Tương thích ngược với mock/test cũ:** Mock `phieu-in` cũ cho `P478` có thể không khai báo `soCapKy`; test cũ của card `4 tờ` cần kiểm tra không bị ảnh hưởng bởi `directorTwoForms`.
  4. **Bảo mật & ẩn danh fixture:** Xóa sạch JWT Bearer token, thông tin bệnh nhân/bác sĩ thật, đường dẫn chữ ký, và trace server khi trích xuất fixture từ cả `ki-to-bia/` và `Gan-ki-thu-truong/`.
  5. **Cô lập cache theo origin:** Danh mục `dsQuyenKyId=2202` qua `session-catalog-cache.js` luôn cô lập theo `apiOrigin` (`http://10.212.1.100:2301` vs `https://his.vduh.org`) và evict khi 401/403.

---

## 7. BƯỚC TIẾP THEO

→ Chạy `/plan` để cập nhật kế hoạch triển khai chi tiết theo từng phase hoặc `/code phase-01` sau khi duyệt plan.
