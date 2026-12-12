# 💡 BRIEF: Hàng đợi Gán ký Chủ tọa P205 Cấp 2 & Hỗ trợ Hội chẩn Phòng khám (v5.14)

**Ngày tạo:** 2026-12-12  
**Trạng thái:** Ready for `/code` (Đã có plan chi tiết tại `plans/261212-1947-v514-p205-l2-batch-and-clinic-consultation/plan.md`)

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

1. **Gán ký Cấp 2 (Chủ tọa) cho Trích biên bản hội chẩn (`P205`) còn thủ công từng ca:**
   - Sau khi gán ký Cấp 1 (`THƯ KÝ`, `quyenKyId: 3`) và ký số USB/HSM, bác sĩ phải mở lại từng bệnh nhân để gán ký Cấp 2 (`CHỦ TỌA`, `quyenKyId: 2202`, `chuKySo: 2`).
   - Khi thao tác nhiều bệnh nhân liên tục (hoặc khi Chrome/Service Worker bị tắt giữa chừng), cần có danh sách chờ bền vững và nút gán ký hàng loạt cho toàn bộ danh sách từ bất kỳ trang HIS nào.
2. **Hội chẩn tại Phòng khám (`/kham-benh/...`) chưa chạy được bằng flow cũ:**
   - Bệnh nhân đi từ phòng khám vào khoa sử dụng luôn phiếu hội chẩn tạo ở phòng khám (`/kham-benh/{phongId}/{dvKhamId}/{nbDotDieuTriId}/{maHoSo}` với `?tab=0` hoặc `?tab=4`).
   - Hiện tại [url-parser.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/shared/url-parser.js) chỉ nhận route `/quan-ly-noi-tru/...` nên không trích được `nbDotDieuTriId` trên `/kham-benh/...`, và [consultation-service.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/background/consultation-service.js) gọi bắt buộc `GET /nb-dot-dieu-tri/noi-tru/{id}` nên bị lỗi/thiếu khoa với bệnh nhân ngoại trú (`noiTru: false`).

---

## 2. GIẢI PHÁP ĐỀ XUẤT (Xác nhận từ live traces)

### 2.1. Hàng đợi & Gán ký hàng loạt Cấp 2 (`CHỦ TỌA`) cho `P205` (từ `gan-ki-to-HC-bm055/` & `hoichanphongkham4/`)
- **Hợp đồng API đã xác minh:**
  - `POST /api/his/v1/nv-lich-su-ky/trinh-ky` với body:
    ```json
    { "id": <lichSuKyId>, "chuKySo": 2, "nguoiKyId": <chairNhanVienId> }
    ```
  - Người ký Cấp 2 (**Chủ tọa**) đọc từ `chuTriId` / `chuTri.{id, ma, ten}` trên biên bản (`GET /api/his/v1/nb-bien-ban-hoi-chan/{id}`), đối chiếu quyền ký `dsQuyenKyId=2202` qua cache `fetchPermissionCatalogWithCache()` dùng chung từ [cover-sheet-service.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/background/cover-sheet-service.js); nếu biên bản thiếu `chuTriId` hoặc không có quyền `2202` thì fallback về `Chủ trì hội chẩn` trong Settings (`consultationChairCode`).
- **Lưu trữ bền vững trong `chrome.storage.local`:**
  - Key tách riêng theo `apiOrigin`: `hisP205L2Queue::<apiOrigin>` và `hisP205L2Batch::<apiOrigin>` (cô lập hoàn toàn LAN `10.212.1.100:2301` vs `api-his.vduh.org`).
  - Dedupe theo `consultationId`, giới hạn tối đa `100` mục, tự dọn mục quá `14` ngày; không mất dữ liệu khi đóng popup, restart Service Worker, hoặc crash Chrome.
  - Mọi thao tác đọc-sửa-ghi trong Service Worker đi qua Web Locks API (`navigator.locks`) kết hợp fallback Promise mutex (`enqueueP205QueueMutation`), chỉ giữ lock đúng lúc đọc-sửa-ghi storage (tuyệt đối không giữ lock khi gọi `fetch()`) để chống race condition.
- **Tự động thêm & Pre-check Server-Truth khi chạy batch:**
  - Tự động lưu vào DS chờ ngay khi gán ký Cấp 1 `P205` (`signConsultationExtract`) thành công; đồng thời hiện nút `+ Lưu DS` cho các ca cũ đã ký C1 nhưng chưa gán C2.
  - Khi bấm **`Gán ký Chủ tọa tất cả (N)`** (bấm được từ **mọi trang HIS** kể cả danh sách BN), Service Worker chạy tuần tự từng ca (nhịp 200ms) với pre-check `GET /phieu-in/{patientId}?maManHinh=023&maViTri=02301&chiDinhTuDichVuId={id}`:
    - Cấp 2 đã gán/ký → tự xóa khỏi DS (`already_signed`).
    - Cấp 1 **chưa ký số** (`trangThai !== 50` và không có `fileSauKy`) → giữ lại trong DS với trạng thái **`Chờ ký số C1`**.
    - Cấp 1 đã ký số (`trangThai === 50` / có `fileSauKy`) & Cấp 2 chưa gán → `POST /trinh-ky` cấp 2 (có post-check đối soát nếu timeout mạng) → xong tự xóa khỏi DS.
    - Lỗi `401`/`403` hết token → dừng batch ngay, giữ nguyên phần còn lại trong DS.
  - Đồng bộ tiến độ live về Popup qua `chrome.storage.onChanged` (đóng mở lại popup không đứt tiến độ).

### 2.2. Hỗ trợ điền Hội chẩn tại Phòng khám (từ `hoichanphongkham/`, `hoichanphongkham2/`, `hoichanphongkham3/`, `hoichanphongkham4/`)
- **Route matching (`/kham-benh/...`):**
  - `parseHisRoute()` nhận diện `/kham-benh/{phongId}/{dvKhamId}/{nbDotDieuTriId}(/{maHoSo})?` trên **mọi `?tab=*`** (bao gồm `?tab=0` và `?tab=4`), trả `routeType: "clinic_consultation"` và `patientId: nbDotDieuTriId`.
- **Context & Khoa hội chẩn:**
  - `getConsultationContext()` bỏ qua `/noi-tru/{id}` khi ở `clinic_consultation` (và fallback sang `GET /api/his/v1/nb-dot-dieu-tri/{id}` khi ngoại trú).
  - Trường **`Mời khoa hội chẩn`** khi ở phòng khám (`clinic_consultation` hoặc `noiTru === false`) luôn điền **`TRUNG TÂM PHẪU THUẬT CỘT SỐNG`** (`id: 180`, `ma: "B015"`, `vietTat: "PTCS"`).
  - Tái dùng toàn bộ `consultation-autofill-engine.js`, `consultation-modal-locator.js`, và flow ký `P205` C1 + lưu queue C2.
- **UX Popup trên trang phòng khám:**
  - Tự động mở sẵn tab **Hội chẩn**, bật Điền hội chẩn + P205 + DS chờ C2, ẩn/vô hiệu hóa các phần & nút chỉ dành cho nội trú (`Chuẩn bị mổ cột sống`, `Mục A [HC]`, nút Ra viện và các nút ký Tab 1), đồng thời **không** gọi các API nội trú (`GET_PREOP_PIPELINE_STATE`, `GET_COVER_SHEET_STATUS`/Mục A, `GET_REFERRAL_STATUS`, `GET_PATIENT_ADDRESS`).

---

## 3. ĐỐI TƯỢNG SỬ DỤNG
- **Primary:** Bác sĩ, điều dưỡng thao tác hội chẩn ngoại trú (phòng khám) và nội trú trên HIS (`http://10.212.1.100:2320` & `https://his.vduh.org`).

---

## 4. TÍNH NĂNG

### 🚀 MVP (Bắt buộc có):
- [ ] **Phase 01:** Parse route `/kham-benh/...`, constants & domain Cấp 2 `P205` (`extractConsultationChair`, `resolveP205Level2Signer`, `buildExtractLevel2TrinhKyPayload`, `resolveConsultationDepartment`), queue/batch helpers & view-models trong `ui-helpers.js` (re-export `===` từ `consultation-domain.js`).
- [ ] **Phase 02:** Clinic context fallback trong `consultation-service.js`, auto-enqueue sau khi ký C1, Promise-mutex queue CRUD, SW crash recovery, và `runP205L2BatchSign` + routing trong `his-api-service.js` & `content-main.js`.
- [ ] **Phase 03:** Panel `#p205-l2-queue-panel`, nút `+ Lưu DS`, nút `Gán ký Chủ tọa tất cả (N)` hoạt động trên mọi trang HIS, đồng bộ `chrome.storage.onChanged`, và UX tối ưu cho trang phòng khám trong `popup.html`/`popup.css`/`popup.js`.
- [ ] **Phase 04:** Bộ fixture ẩn danh (`p205-level2-604362`, `clinic-consultation-609248`), loại trừ folder capture nhạy cảm trong `.gitignore`, đối soát legacy tests, build `extension/dist/`, checklist QA và static audit.

---

## 5. KẾ HOẠCH TRIỂN KHAI
- Master Plan: [plan.md](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/plans/261212-1947-v514-p205-l2-batch-and-clinic-consultation/plan.md)
- Phase 01: [phase-01-shared-routes-p205-l2-domain-and-viewmodel.md](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/plans/261212-1947-v514-p205-l2-batch-and-clinic-consultation/phase-01-shared-routes-p205-l2-domain-and-viewmodel.md)
- Phase 02: [phase-02-p205-l2-batch-and-clinic-service.md](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/plans/261212-1947-v514-p205-l2-batch-and-clinic-consultation/phase-02-p205-l2-batch-and-clinic-service.md)
- Phase 03: [phase-03-popup-p205-l2-queue-and-clinic-ui.md](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/plans/261212-1947-v514-p205-l2-batch-and-clinic-consultation/phase-03-popup-p205-l2-queue-and-clinic-ui.md)
- Phase 04: [phase-04-fixtures-reconciliation-e2e-bundle-and-qa.md](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/plans/261212-1947-v514-p205-l2-batch-and-clinic-consultation/phase-04-fixtures-reconciliation-e2e-bundle-and-qa.md)
