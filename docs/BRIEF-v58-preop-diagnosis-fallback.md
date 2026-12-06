# 💡 BRIEF: Tự động bổ sung Chẩn đoán (Multi-Source Fallback) & Tự vá khi ký P088 (v5.8)

**Ngày tạo:** 2026-12-06
**Trạng thái:** Draft — Ready for Review / `/plan`

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT
Trong quy trình chuẩn bị mổ cột sống trên Tab 2 (`Làm Hội chẩn` — Popup & Floating Widget), ở các bệnh nhân **mới nhập viện hoặc mới chuyển khoa** (chưa có tờ điều trị nào trước đó tại khoa hiện tại), dù HIS **đã có sẵn chẩn đoán vào viện / phòng khám / cấp cứu**, tờ điều trị đầu tiên do extension tạo vẫn bị **trống chẩn đoán** (`dsCdChinh: []`, `dsCdChinhId: []`, `dsMoTaChinh: []`, `moTa: ""`).

- **Biểu hiện thực tế:**
  - Bước 1 (`Chăm sóc cấp 2`) vẫn tạo được tờ điều trị (`POST /api/his/v1/nb-to-dieu-tri` không chặn chẩn đoán rỗng) và Bước 2 (`Thụt tháo`) không ký số.
  - Khi sang **Bước 3 (`Thuốc cbm cs`)** hoặc **Bước 4 (`Suất ăn`)**, hàm `signTreatmentSheetP088()` thực hiện `PATCH /api/his/v1/nb-to-dieu-tri` → `POST /api/his/v1/nv-lich-su-ky/trinh-ky` (`P088`) thì HIS báo lỗi thiếu chẩn đoán và **gán ký thất bại**.
- **4 nguyên nhân gốc trong code hiện tại** ([preop-domain.js](file:///c:/Users/Admin/Desktop/Code/VietDuc-extension-main/extension/src/shared/preop-domain.js) & [preop-service.js](file:///c:/Users/Admin/Desktop/Code/VietDuc-extension-main/extension/src/background/preop-service.js)):
  1. `buildTreatmentSheetCreatePayload()` hiện **chỉ** đọc `latestSheet.dsCdChinh` → `noiTruDetail.dsCdChinh`, bỏ qua hoàn toàn **Chẩn đoán vào viện** (`dsCdVaoVien` / `dsCdVaoVienKemTheo`), tờ điều trị ở khoa khác trong cùng đợt, `nb-benh-an-to-bia`, và `patientDetail.nbTongKetRaVien`.
  2. Một số payload `GET /api/his/v1/nb-dot-dieu-tri/noi-tru/{id}` chỉ trả mảng ID thô `dsCdChinhId` mà không kèm mảng object `dsCdChinh` (ghi nhận thực tế ở fixture `noi-tru-582732.json` & `noi-tru-587722.json`), khiến `dsMoTaChinh` và `moTa` bị dựng rỗng.
  3. `loadPatientClinicalContext()` lọc `GET /api/his/v1/nb-to-dieu-tri/tong-hop` cứng theo `dsKhoaChiDinhId = khoaId`, nên bệnh nhân chuyển từ khoa khác (ví dụ Khoa Cấp Cứu `B082` → Trung tâm PTCS `B015`) bị trả `latestSheet = null`.
  4. `signTreatmentSheetP088()` chưa kiểm tra và tự bổ sung chẩn đoán khi tờ điều trị đã tạo bị rỗng chẩn đoán, khiến các ca kẹt ở `ENEMA_ORDERED` hoặc `pendingMealsByDate` khi bấm thử lại (retry) vẫn tiếp tục lỗi ký `P088`.

---

## 2. GIẢI PHÁP ĐỀ XUẤT (PHƯƠNG ÁN A: MULTI-SOURCE FALLBACK + SELF-HEALING + FAIL-FAST)

### 2.1. Chuỗi ưu tiên lấy Chẩn đoán đa tầng (Cascade Fallback — Lazy & 0 Extra Traffic ở Happy Path)
Mở rộng logic trích xuất chẩn đoán theo thứ tự ưu tiên từ nguồn gần nhất đến nguồn nhập viện/tổng kết trong **cùng đợt điều trị**:

1. **Tier 1 (Primary — Cùng khoa):** `latestSheet` từ `GET /api/his/v1/nb-to-dieu-tri/tong-hop?nbDotDieuTriId={id}&dsKhoaChiDinhId={khoaId}&dsLoai=10` (chọn tờ gần nhất có chẩn đoán hợp lệ).
2. **Tier 2 (Primary — Chẩn đoán hiện tại nội trú):** `noiTruDetail.dsCdChinh` / `dsCdKemTheo` (từ `GET /api/his/v1/nb-dot-dieu-tri/noi-tru/{id}`), hỗ trợ tự tổng hợp object ICD nếu payload chỉ có `dsCdChinhId` + `maCdChinh`/`tenCdChinh`.
3. **Tier 3 (Fallback — Tờ điều trị khoa khác cùng đợt, gọi Lazy):** `GET /api/his/v1/nb-to-dieu-tri/tong-hop?nbDotDieuTriId={id}&dsLoai=10` (bỏ filter `dsKhoaChiDinhId`) — **chỉ gọi khi Tier 1–2 chưa có chẩn đoán chính**.
4. **Tier 4 (Fallback — Chẩn đoán vào viện / phòng khám / cấp cứu):**
   - `noiTruDetail.dsCdVaoVien` / `dsCdVaoVienId` + `dsCdVaoVienKemTheo` / `dsCdVaoVienKemTheoId` (đã có sẵn trong `noiTruDetail`; tự tổng hợp object khi chỉ có `maCdVaoVien`/`tenCdVaoVien`).
   - Lazy `GET /api/his/v1/nb-benh-an-to-bia/{id}` (**chỉ gọi** khi vẫn thiếu chẩn đoán hoặc thiếu metadata `{ ma, ten }` cho ICD): đọc `cdVaoDieuTri` (`{ id, ma, ten }`), `cdKhoaKhamBenh` (`{ id, ma, ten }`), `dsCdVaoVienId`, `benhAn.dsCdChinhId`.
   - `patientDetail.nbTongKetRaVien` (`dsCdChinhId` / `dsCdVaoVienId` / `dsCdVaoVienKemTheoId`, `moTaVaoVien` / `moTa` / `cdSoBo`) làm tầng dự phòng cuối từ response `nb-dot-dieu-tri/{id}` đã tải sẵn.

Mỗi kết quả chẩn đoán trả về đều mang **metadata nguồn gốc (provenance)**:
- `source`: `"latest_sheet" | "noi_tru_main" | "other_ward_sheet" | "admission" | "cover_sheet" | "tong_ket"`
- `usedFallback`: `boolean` (`true` từ Tier 3–4 trở đi)
- `summaryLabel`: chuỗi tóm tắt ngắn để hiển thị trên UI (ví dụ: `"S12.90"`).

### 2.2. Pre-flight Fail-Fast Guard (Chặn sớm khi hồ sơ trắng 100%)
- Trước khi gọi `POST /api/his/v1/nb-to-dieu-tri` trong `runPreopCareLevel2()` và `runPreopMeal()`, kiểm tra `dsCdChinhId.length > 0`.
- Nếu **tất cả các tầng (Tier 1–4) đều rỗng**: dừng ngay **trước khi tạo tờ điều trị rác**, giữ nguyên state (`IDLE` / không ghi `pendingMealsByDate`), và trả lỗi rõ ràng:
  - `code: "MISSING_DIAGNOSIS"`
  - `message: "Bệnh nhân chưa có chẩn đoán nào trên HIS (kể cả CĐ vào viện) — vui lòng nhập chẩn đoán trước khi tạo tờ điều trị."`
- **Tuyệt đối không bịa hoặc hardcode mã ICD mặc định** nhằm đảm bảo an toàn lâm sàng và tính pháp lý của hồ sơ ký số.

### 2.3. Self-Healing trước khi gán ký `P088` (`signTreatmentSheetP088`)
- Sau khi tải `GET /api/his/v1/nb-to-dieu-tri/to-dieu-tri/{toDieuTriId}`, kiểm tra `editorData.dsToDieuTri[0]`.
- Nếu tờ điều trị hiện tại đang **trống chẩn đoán** (`dsCdChinhId` rỗng và `dsCdChinh` rỗng):
  1. Tự động chạy chuỗi Cascade Fallback (Tier 1–4) để tìm chẩn đoán hợp lệ.
  2. Nếu tìm thấy: ghi nhận chẩn đoán lên tờ điều trị bằng `PATCH /api/his/v1/nb-to-dieu-tri/{toDieuTriId}` (đầy đủ `dsCdChinh`, `dsCdChinhId`, `dsCdKemTheo`, `dsCdKemTheoId`, `dsMoTaChinh`, `dsMoTaKemTheo`, `moTaChanDoan`, `moTa`), sau đó cập nhật/merge vào `editorData` và `patchItem` trước khi chạy `PATCH /api/his/v1/nb-to-dieu-tri` + `POST /api/his/v1/nv-lich-su-ky/trinh-ky` (`P088`) để PDF/XML ký số có đầy đủ chẩn đoán.
  3. Nếu vẫn trống 100%: trả lỗi `{ ok: false, code: "MISSING_DIAGNOSIS", ... }` sạch sẽ, không làm sai lệch `stage` hay `pendingMealsByDate`.

### 2.4. Minh bạch nguồn gốc trên UI (Provenance Warning)
- Tái sử dụng cơ chế `warnings` + `status-slot` màu vàng sẵn có (`formatPreopActionOutcome()` trong [ui-helpers.js](file:///c:/Users/Admin/Desktop/Code/VietDuc-extension-main/extension/src/shared/ui-helpers.js)) ở cả Popup và Floating Widget — **không làm phình layout UI**.
- Khi sử dụng nguồn fallback (như *CĐ vào viện / khoa khác*), hiển thị thêm cảnh báo vàng ngắn gọn đi kèm kết quả thành công (ví dụ: `"Đã tự lấy CĐ vào viện (S12.90) vì chưa có tờ điều trị trước đó"`) để bác sĩ nhận biết ngay và kiểm tra lại nếu cần.

---

## 3. BEST PRACTICES ÁP DỤNG (CLINICAL SAFETY & ENGINEERING)

1. **Clinical Safety & Legal Compliance (SAFER Guides / NIH / AHRQ & Chuẩn ký số EMR):**
   - Không bao giờ tự bịa mã ICD mặc định khi bệnh nhân trắng chẩn đoán.
   - Chỉ kế thừa chẩn đoán trong **cùng đợt điều trị** với thứ tự ưu tiên rõ ràng.
   - Hiển thị nguồn gốc chẩn đoán fallback bằng cảnh báo vàng minh bạch trước/ngay khi hoàn tất ký.
   - Bơm đủ chẩn đoán trước bước đóng băng dữ liệu XML/PDF của `trinh-ky` `P088`.
2. **Engineering & MV3 Architecture:**
   - Giữ toàn bộ logic resolve chẩn đoán và tổng hợp payload ở pure domain module ([preop-domain.js](file:///c:/Users/Admin/Desktop/Code/VietDuc-extension-main/extension/src/shared/preop-domain.js) — 0 DOM, 0 `chrome.*`).
   - **Lazy Network Calls:** 0 extra HTTP request khi bệnh nhân đã có chẩn đoán ở Tier 1–2 (Happy Path giữ nguyên tốc độ).
   - **Idempotent Self-Healing:** Giải cứu trực tiếp các tờ điều trị đã lỡ tạo trước đó ở trạng thái `ENEMA_ORDERED` hoặc `pendingMealsByDate` ngay khi bấm lại `Thuốc cbm cs` / `Suất ăn`.
   - Test fixtures ẩn danh hóa 100% PII/JWT.

---

## 4. TÍNH NĂNG

### 🚀 MVP (Bắt buộc có):
- [ ] **Pure Diagnosis Resolver & Payload Synthesis (`extension/src/shared/preop-domain.js`):**
  - Hàm phân giải chẩn đoán đa tầng (Tier 1–4) kèm metadata `source`, `usedFallback`, `summaryLabel` và helper phát hiện tờ điều trị trống chẩn đoán.
  - Chuẩn hóa payload `POST /nb-to-dieu-tri` và `PATCH /nb-to-dieu-tri/{id}` khi bổ sung chẩn đoán (giữ nguyên cấu trúc `dsMoTaChinh`, `dsMoTaKemTheo`, `moTaChanDoan`, `moTa`).
- [ ] **Lazy Fallback & Self-Healing Orchestrator (`extension/src/background/preop-service.js`):**
  - Truy vấn lazy tờ điều trị liên khoa và `nb-benh-an-to-bia/{id}` khi Tier 1–2 thiếu chẩn đoán hoặc thiếu `{ ma, ten }`.
  - Pre-flight guard chặn sớm với `MISSING_DIAGNOSIS` trước khi tạo tờ ở `runPreopCareLevel2` & `runPreopMeal`.
  - Self-healing `PATCH` chẩn đoán trong `signTreatmentSheetP088()` khi tờ chuẩn bị ký bị rỗng chẩn đoán, đồng thời bảo toàn trường chẩn đoán qua `mergeP088PatchedSheet()`.
- [ ] **UI Provenance Warning (`extension/src/shared/ui-helpers.js` + `popup.js` / `content-main.js`):**
  - Nối `warnings` provenance vào `formatPreopActionOutcome()` để hiển thị cảnh báo vàng khi dùng CĐ fallback ở cả Popup và Floating Widget.
- [ ] **Unit, Integration & E2E Tests + QA Checklist:**
  - Fixture ẩn danh mô phỏng BN mới nhập viện chỉ có CĐ vào viện / chuyển khoa / bare ID, kèm test đầy đủ cho Tier 1–4, `MISSING_DIAGNOSIS` fail-fast, và self-healing khi ký `P088`.

### 🎁 Phase sau (Backlog):
- [ ] Ô tìm kiếm nhanh mã ICD trực tiếp trên Tab 2 trong trường hợp hiếm gặp hồ sơ HIS trắng 100% ở cả phần vào viện.

---

## 5. ƯỚC TÍNH SƠ BỘ & RỦI RO
- **Độ phức tạp:** 🟢 Nhỏ – Trung bình (chủ yếu bổ sung pure helper trong `preop-domain.js`, wiring lazy fallback + self-heal trong `preop-service.js`, và cảnh báo vàng qua `ui-helpers.js` — không thay đổi bố cục UI).
- **Rủi ro kỹ thuật cần lưu ý khi làm `/plan`:**
  - Xác nhận đúng payload shape của `PATCH /api/his/v1/nb-to-dieu-tri/{id}` khi cập nhật chẩn đoán (tái sử dụng pattern full sheet payload như `buildDeptHeadAgreePatchPayload()`).
  - Đảm bảo `mergeP088PatchedSheet()` giữ nguyên các trường chẩn đoán đã được self-heal nếu backend HIS trả về bare entity sau `PATCH`.

---

## 6. BƯỚC TIẾP THEO
→ Chạy `/plan` để lên kế hoạch chi tiết theo từng phase.
