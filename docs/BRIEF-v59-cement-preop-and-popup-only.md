# 💡 BRIEF: Quy trình CBM Bơm Xi Măng (1-Click) & Gỡ bỏ Floating Widget (Popup-Only) (v5.9)

**Ngày tạo:** 2026-12-07  
**Trạng thái:** Draft — Ready for Review / `/plan`

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

1. **Khoảng trống lâm sàng với bệnh nhân mổ bơm xi măng:**
   - Quy trình chuẩn bị mổ cột sống hiện tại trên Tab 2 (`Làm Hội chẩn`) được thiết kế theo 3 bước tuần tự cứng: `IDLE → CARE_CREATED (Chăm sóc cấp 2) → ENEMA_ORDERED (Thụt tháo 09090090) → COMPLETED (Kê trọn bộ thuốc 21605 + Duyệt Trưởng khoa + Ký P088)`.
   - Đối với **bệnh nhân mổ bơm xi măng**, bác sĩ **không chỉ định dịch vụ Thụt tháo (`09090090`)** và **không kê thuốc thụt Agatop (`46161` / `26.13124.4`) hay thuốc thay thế Stiprol (`46119` / `26.13062.4`)**, nhưng vẫn giữ tờ Chăm sóc cấp 2 (`cheDoChamSocId = 2`), giữ các thuốc khác trong bộ `21605` (hiện là **Seduxen 5mg**), duyệt Trưởng khoa `"Đồng ý"` và ký `P088`.
2. **Nợ bảo trì & tài nguyên từ Floating Widget:**
   - Người dùng không còn sử dụng **Floating Widget & Speed Dial** (`floating-widget.js`) mà thao tác hoàn toàn qua **Toolbar Popup**.
   - Việc tiếp tục duy trì Floating Widget buộc mọi tính năng mới phải nhân đôi UI/CSS/state sync trên Shadow DOM và chạy ngầm SPA route observer trên mọi tab HIS.

---

## 2. GIẢI PHÁP ĐỀ XUẤT

### 2.1. Nút 1-Click `CBM Bơm xi măng` (Tab 2 → Chuẩn bị mổ cột sống trên Popup)

- **Phạm vi UI:**
  - Chỉ nằm trong khối **Chuẩn bị mổ cột sống** trên Toolbar Popup (giữ nguyên toggle `Mổ lưng` / `Mổ cổ` mặc định `Mổ lưng` với `01 ÁO NẸP CỘT SỐNG THẮT LƯNG CỨNG`, giữ nguyên dropdown `Ngày y lệnh`, giữ chế độ `Chăm sóc cấp 2` `cheDoChamSocId = 2`, giữ nút `Suất ăn` `PT00.Trưa` độc lập theo ngày, và giữ nguyên phần *Tự động điền Hội chẩn*).
  - Bố trí **nút hành động tách biệt rõ ràng** (`CBM Bơm xi măng`) kèm dòng phụ/tooltip tường minh (*"Không thụt tháo · Không Agatop/Stiprol"*), **không** nhồi thêm lựa chọn vào segmented toggle `Mổ lưng | Mổ cổ` để tránh bấm nhầm.
- **Luồng thực thi 1-click & Checkpointing:**
  1. **Từ `IDLE`:** Tạo tờ Chăm sóc cấp 2 (theo `Ngày y lệnh` & mẫu `Mổ lưng`/`Mổ cổ` đang chọn, tái sử dụng multi-source diagnosis fallback + pre-flight `MISSING_DIAGNOSIS` của v5.8), lập tức lưu checkpoint `stage = CARE_CREATED` + `toDieuTriId` vào `chrome.storage.session`.
  2. **Từ `CARE_CREATED` (chuyển hướng giữa chừng hoặc retry sau lỗi):** Nếu bác sĩ đã lỡ bấm `Chăm sóc cấp 2` trước đó hoặc bấm lại để phục hồi lỗi giữa chừng, **tái sử dụng đúng `toDieuTriId` đã lưu**, bỏ qua hoàn toàn bước *Thụt tháo* (`09090090`), không tạo tờ điều trị trùng.
  3. **Kê thuốc bộ `21605` đã lọc:** Lọc bỏ `Agatop` (`46161` / `26.13124.4`), **tắt hoàn toàn fallback `Stiprol`** (`46119` / `26.13062.4`), chỉ kê các thuốc còn lại trong bộ `21605` (hiện là `Seduxen 5mg` và bất kỳ thuốc không phải thuốc thụt nào được khoa bổ sung sau này).
  4. **Kiểm tra an toàn thuốc & tồn kho:**
     - Nếu thuốc còn lại (ví dụ `Seduxen 5mg`) **hết tồn kho** (`OUT_OF_STOCK_ALL`) → dừng fail-closed, báo lỗi đỏ và **chưa ký `P088`**, giữ nguyên checkpoint `CARE_CREATED` + `toDieuTriId` để bác sĩ xử lý trên HIS hoặc thử lại.
     - Nếu trên tờ điều trị đã có sẵn `Agatop` hoặc `Stiprol` (do kê tay trước đó) → **không tự xóa đơn cũ**, gắn cảnh báo vàng nhắc bác sĩ kiểm tra lại.
  5. **Duyệt & Ký `P088`:** Thực hiện duyệt Trưởng khoa (`YKienTruongKhoa: "Đồng ý"`) + `PUT /nb-dich-vu/stt-hien-thi` + self-healing chẩn đoán (v5.8) + ký `P088` → chuyển `stage = COMPLETED`.
  6. **Khóa chéo sau hoàn tất:** Khi `stage === COMPLETED`, khóa đồng bộ cả 4 nút CBM (`Chăm sóc cấp 2`, `Thụt tháo`, `Thuốc cbm cs`, `CBM Bơm xi măng`) trong phiên hiện tại để chống bấm nhầm tạo trùng; giữ nút `Suất ăn` hoạt động độc lập theo ngày.
  7. **Thông báo kết quả tường minh (`preop-status`):** Hiển thị rõ tờ điều trị đã tạo/dùng, thuốc đã kê & trạng thái ký `P088`, và nêu rõ **đã bỏ qua Thụt tháo & Agatop/Stiprol** (kèm cảnh báo vàng nếu có chẩn đoán fallback hoặc phát hiện Agatop/Stiprol đã kê sẵn).

### 2.2. Gỡ bỏ Floating Widget — Chuyển sang Popup-Only + Headless Autofill Bridge

- **Xóa UI nổi & SPA observer nền:**
  - Xóa hoàn toàn `extension/src/content/floating-widget.js` (Shadow DOM widget `#his-surgery-helper-root`, Speed Dial) và `extension/src/content/spa-router.js` (loại bỏ `Navigation` API / `MutationObserver` theo dõi SPA route chạy nền trên các trang HIS).
- **Rút gọn `extension/src/content/content-main.js` thành Headless Autofill Bridge:**
  - Chỉ giữ listener `chrome.runtime.onMessage` phục vụ 2 tác vụ DOM do Toolbar Popup kích hoạt: `AUTOFILL_DISCHARGE` và `RUN_CONSULTATION_AUTOFILL_FROM_POPUP`.
  - Giữ lazy `import()` cho các module autofill (`discharge-autofill-engine.js`, `discharge-modal-locator.js`, `consultation-autofill-engine.js`, `consultation-modal-locator.js`) và modal xác nhận xung đột Shadow DOM (`discharge-conflict-modal.js` / `#his-discharge-conflict-root`).
- **Giữ nguyên tiện ích & quyền tối thiểu:**
  - Giữ nguyên `extension/src/content/clipboard.js` (đang được `popup.js` dùng để copy địa chỉ bệnh nhân).
  - Giữ nguyên tập quyền tối thiểu trong `extension/manifest.json` (`activeTab`, `storage`, `webRequest`, `clipboardWrite` — không cần thêm quyền `scripting`, giữ thin loader `content.js` với 0 DOM injection khi idle).
- **Thu gọn broadcast background:**
  - Trong `preop-service.js`, rút gọn `broadcastPreopPipelineUpdate` chỉ gửi qua `runtime.sendMessage` cho Popup, không còn bắn `tabs.sendMessage` cho Floating Widget đã gỡ.

---

## 3. BEST PRACTICES ÁP DỤNG (CLINICAL UX & MV3 ARCHITECTURE)

1. **EHR / Clinical Order Set UX (ONC SAFER Guides):**
   - Tách riêng nút hành động `CBM Bơm xi măng` kèm mô tả rõ phạm vi loại trừ thay vì nhồi vào segmented control sát nhau, giúp giảm mis-click và automation bias.
   - Áp dụng **Explicit Exclusion Visibility**: thông báo kết quả luôn ghi nhận tường minh những hạng mục đã chủ động bỏ qua (*Thụt tháo, Agatop/Stiprol*) để bác sĩ phân biệt rạch ròi với lỗi thiếu thuốc.
2. **Durable 1-Click Workflow & Forward Recovery:**
   - Checkpointing bền vững ngay sau bước tạo tờ (`CARE_CREATED` + `toDieuTriId`) và cơ chế idempotency giúp chuyển hướng từ `Chăm sóc cấp 2` hoặc retry sau lỗi mà không tạo trùng tờ điều trị.
   - Fail-closed khi hết thuốc thay vì ký khống, và phục hồi tiến tới (forward recovery) thay vì rollback các chỉ định đã ghi nhận.
3. **Chrome Extension MV3 Popup-Driven Architecture:**
   - Gỡ bỏ persistent floating UI để triệt tiêu nguy cơ xung đột DOM/CSS trên trang HIS và giữ 0 DOM pollution khi idle; chỉ dựng Shadow DOM duy nhất khi có xung đột autofill (`#his-discharge-conflict-root`), giữ nguyên quyền tối thiểu trong `manifest.json`.

---

## 4. TÍNH NĂNG

### 🚀 MVP (Bắt buộc có):
- [ ] **Pure Domain (`constants.js`, `preop-domain.js`, `ui-helpers.js`):**
  - Hằng số/message mới cho luồng Bơm xi măng, filter loại trừ thuốc thụt (`Agatop`) khỏi bộ `21605` và tắt fallback `Stiprol`, phát hiện `Agatop`/`Stiprol` đã kê sẵn trên tờ, transition rules (`IDLE` hoặc `CARE_CREATED` → `COMPLETED`), view-model khóa chéo cả 4 nút CBM khi `COMPLETED`, và formatter kết quả ghi rõ phần đã bỏ qua.
- [ ] **Background Orchestrator (`preop-service.js`, `his-api-service.js`):**
  - Handler chạy trọn gói 1-click Bơm xi măng có checkpoint `CARE_CREATED`, tái sử dụng `toDieuTriId` nếu đã tạo trước đó, tái sử dụng v5.8 diagnosis fallback + pre-flight `MISSING_DIAGNOSIS` + self-healing `P088`, fail-closed khi thuốc còn lại hết tồn kho, và thu gọn `broadcastPreopPipelineUpdate`.
- [ ] **Popup UI (`popup.html`, `popup.css`, `popup.js`):**
  - Thêm nút tách biệt `CBM Bơm xi măng` + sub-label trong khối *Chuẩn bị mổ cột sống* trên Tab 2, đồng bộ khóa nút theo `computePreopPanelDisplay()`, và hiển thị outcome/cảnh báo vàng qua `preop-status`.
- [ ] **Headless Content Cleanup (`content-main.js`, xóa `floating-widget.js` & `spa-router.js`):**
  - Xóa `floating-widget.js` và `spa-router.js`; rút gọn `content-main.js` thành cầu nối thuần cho `AUTOFILL_DISCHARGE` và `RUN_CONSULTATION_AUTOFILL_FROM_POPUP` (giữ `clipboard.js` và `#his-discharge-conflict-root`).
- [ ] **Tests & QA Checklist:**
  - Bổ sung unit/service/E2E tests cho luồng Bơm xi măng (từ `IDLE`, từ `CARE_CREATED`, hết tồn kho Seduxen, đã lỡ kê Agatop/Stiprol, diagnosis fallback), phân loại và dọn/đồng bộ các legacy test suites của Floating Widget / Speed Dial / SPA Router, và xuất bản checklist QA thủ công.

### 🎁 Backlog (Làm sau):
- [ ] Tùy chọn cấu hình danh sách thuốc loại trừ bổ sung theo từng nhóm phẫu thuật ít xâm lấn khác.
- [ ] Cân nhắc chuyển sang `chrome.scripting.executeScript` on-demand để bỏ hẳn `content_scripts` tĩnh nếu sau này không cần nạp cầu nối sẵn trên tab HIS.

---

## 5. ƯỚC TÍNH SƠ BỘ & RỦI RO KỸ THUẬT

- **Độ phức tạp:** 🟡 Trung bình (logic nghiệp vụ Bơm xi măng gọn và tái sử dụng gần như toàn bộ hạ tầng v5.6–v5.8; phần tốn công nhất là rà soát, phân loại và đồng bộ hàng loạt legacy test suites trước đây gắn với `floating-widget.js`, Speed Dial và `spa-router.js`).
- **Rủi ro kỹ thuật cần lưu ý khi `/plan`:**
  - Bảo toàn 100% 2 luồng Popup → Content Autofill (`AUTOFILL_DISCHARGE`, `RUN_CONSULTATION_AUTOFILL_FROM_POPUP`) và modal xung đột `#his-discharge-conflict-root`.
  - Không làm hỏng import `extension/src/content/clipboard.js` đang được `popup.js` sử dụng.
  - Phân định rõ trong plan: test nào thuộc thuần Floating Widget/Speed Dial được xóa/gộp vs test nào giữ lại để bảo vệ Popup, Background, Autofill và E2E.

---

## 6. BƯỚC TIẾP THEO
→ Chạy `/plan` để lên thiết kế chi tiết theo từng phase.
