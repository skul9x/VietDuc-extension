# 💡 BRIEF: Bỏ Dịch Vụ Thụt Tháo (`09090090`) Ở Chuẩn Bị Mổ Cột Sống & Cập Nhật CBM Bơm Xi Măng (v5.20)

**Ngày tạo:** 2026-12-29  
**Trạng thái:** Confirmed — Ready for `/plan`  
**Dự án:** HIS Surgery & Diagnosis Quick-View (`extension/`, Chrome Manifest V3, `v5.19` → `v5.20`)  
**Baseline đã kiểm chứng:** `519/519` tests pass (`113` suites / `94` file `*.test.mjs`, 0 fail, 0 skipped ở `v5.19`); `extension/manifest.json` giữ đúng 4 quyền `["activeTab", "storage", "webRequest", "clipboardWrite"]` và 4 host origins; bộ thuốc `21605` trên HIS (theo fixture `kho-ton-kho-21605.json`) gồm `Seduxen - 5mg` (`46074` / `26.11021.1`) và `Agatop - 133ml` (`46161` / `26.13124.4`, fallback `Stiprol - 6.75g/9g` `46119` / `26.13062.4`).  
**Nguồn đầu vào:** 3 quyết định brainstorm đã chốt (**D1–D3**) + rà soát trực tiếp mã nguồn ([constants.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/shared/constants.js), [preop-domain.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/shared/preop-domain.js), [ui-helpers.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/shared/ui-helpers.js), [preop-service.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/background/preop-service.js), [his-api-service.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/background/his-api-service.js), [popup.html](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/popup/popup.html), [popup.css](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/popup/popup.css), [popup.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/popup/popup.js), [guide.html](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/guide/guide.html), [README.md](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/README.md), 31 test files liên quan) + nghiên cứu best practices gỡ bỏ bước FSM & quản lý `chrome.storage` trong Chrome Extension MV3.

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

1. **Thay đổi quy trình lâm sàng:** Khoa không còn chỉ định **dịch vụ kỹ thuật `Thụt tháo` (`09090090` / ID `17891`)** khi chuẩn bị mổ cột sống ở Tab 2 (`Làm Hội chẩn`).
2. **Nút & trạng thái `ENEMA_ORDERED` đang chặn cứng bước kê thuốc:** Nút `2. Thụt tháo` (`#preop-enema-btn`) và trạng thái `ENEMA_ORDERED` hiện là điều kiện bắt buộc của bước `3. Thuốc cbm cs` (`PREOP_TRANSITION_RULES.medicine` đòi `stage === "ENEMA_ORDERED"`), buộc bác sĩ phải thao tác thừa và phát sinh y lệnh dịch vụ không còn sử dụng.
3. **Thông tin thừa ở luồng `CBM Bơm xi măng`:** Dù từ `v5.9` `runPreopCement` vốn đã không gọi dịch vụ `09090090`, giao diện (`#preop-cement-note`, `title`), thông báo kết quả (`buildCementOutcomeSummary`, `formatPreopActionOutcome`), tài liệu (`guide.html`, `README.md`) và rule chuyển trạng thái (`ENEMA_ORDERED`) vẫn nhắc *"Không thụt tháo"* gây nhiễu khi dịch vụ này không còn tồn tại trên toàn khối *Chuẩn bị mổ cột sống*.
4. **Dead code & cache riêng cho Thụt tháo:** Nếu chỉ ẩn nút mà không dọn sạch, sẽ tồn đọng code/message/helper/cache chỉ phục vụ `09090090` (`runPreopEnema`, `MESSAGE_TYPES.RUN_PREOP_ENEMA`, `STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX` / `hisReceptionCounter::`, `projectReceptionCounters`, `selectEnemaServiceItem`, `hasExistingEnemaOrder`, `buildEnemaTinhTienPayload`, `buildEnemaCreatePayload`, `selectWardExecutionRoom`, `selectPreferredPaymentType`, `resolvePreferredPaymentTypeId`) cùng fixture chết `dm-dv-ky-thuat-thut-thao.json`.

---

## 2. CÁC QUYẾT ĐỊNH ĐÃ CHỐT (D1–D3) & THIẾT KẾ CHI TIẾT

### D1 — Phạm vi lâm sàng (Phân định rạch ròi Dịch vụ kỹ thuật vs Thuốc thụt)
- **Bỏ hoàn toàn dịch vụ kỹ thuật `Thụt tháo` (`09090090` / ID `17891`)** ở toàn bộ khối *Chuẩn bị mổ cột sống* (cả mổ cột sống thường lẫn Bơm xi măng).
- **Mổ cột sống thường (`Thuốc cbm cs` — bộ `21605`):**
  - **GIỮ NGUYÊN** kê `Seduxen - 5mg` (`46074`) + `Agatop - 133ml` (`46161`).
  - **GIỮ NGUYÊN** toàn bộ cơ chế tự động thay thế **`Agatop → Stiprol - 6.75g/9g`** (`46119`) khi hết kho (`PREOP_DRUG_SUBSTITUTIONS`, `getNeededPreopSubstitutions`, `resolveSubstitutionsForOutOfStock`) + duyệt Trưởng khoa `"Đồng ý"` + ký `P088`.
- **CBM Bơm xi măng (`runPreopCement`):**
  - Giữ nguyên cơ chế 1-click không gọi dịch vụ Thụt tháo.
  - **Vẫn loại trừ thuốc thụt `Agatop` / `Stiprol`** (`PREOP_CEMENT_EXCLUDED_DRUGS`, `filterOrderSet21605ItemsForCement`, `partitionOrderSet21605ItemsForCement`, `detectPreExistingCementEnemaDrugs`), chỉ kê `Seduxen - 5mg` (và thuốc ngoài thuốc thụt nếu khoa bổ sung sau này) + duyệt `"Đồng ý"` + ký `P088`.
  - Cập nhật toàn bộ nhãn/tooltip/thông báo của Bơm xi măng bỏ cụm *"Không thụt tháo"*, rút gọn tường minh thành **`Không Agatop/Stiprol`** và **`(đã bỏ qua Agatop/Stiprol)`**.
- **Bảo toàn 100% các phần còn lại:** toggle `Mổ lưng` / `Mổ cổ`, dropdown `Ngày y lệnh`, `Suất ăn` (`PT00.Trưa`), cơ chế v5.8 multi-source diagnosis fallback + pre-flight `MISSING_DIAGNOSIS` + self-healing `P088`.

### D2 — Thiết kế UX & State Machine 2 bước trên Tab 2 (`Chuẩn bị mổ cột sống`)
- Rút FSM từ 4 trạng thái (`IDLE → CARE_CREATED → ENEMA_ORDERED → COMPLETED`) xuống **3 trạng thái (`IDLE → CARE_CREATED → COMPLETED`)**.
- Luồng mổ thường rút từ 3 bước → **2 bước tuần tự**:
  1. `data-step="1"` **`Chăm sóc cấp 2`** (`IDLE → CARE_CREATED`)
  2. `data-step="2"` **`Thuốc cbm cs`** (`CARE_CREATED → COMPLETED`)
- Nút **`CBM Bơm xi măng`** giữ tách biệt bên dưới trong `.preop-cement-group`, hợp lệ từ cả `IDLE` lẫn `CARE_CREATED` (`IDLE | CARE_CREATED → COMPLETED`), và khóa chéo cả 3 nút CBM (`Chăm sóc cấp 2`, `Thuốc cbm cs`, `CBM Bơm xi măng`) khi `stage === COMPLETED`.
- **Cập nhật UI Popup (`popup.html` / `popup.css`):**
  - Xóa `#preop-enema-btn`.
  - Đổi `data-step="2"` cho `#preop-medicine-btn` và bỏ lưới 2 cột `.preop-pair-actions` để nút `2. Thuốc cbm cs` hiển thị gọn gàng full-width 1 hàng.
  - Cập nhật `#preop-cement-note` → `Không Agatop/Stiprol`.
  - Cập nhật `title` của `#preop-cement-btn` → `Chăm sóc cấp 2 + Thuốc 21605 + Ký P088 (Không Agatop/Stiprol)`.
- **Bảng ánh xạ trạng thái `PREOP_STAGE_DESCRIPTORS` & `formatPreopActionOutcome`:**

| Stage / Action | Badge / Thông báo mới | Tone |
|---|---|---|
| `IDLE` | `"Bước 1/2: Chờ CS cấp 2"` | `badge-muted` |
| `CARE_CREATED` | `"Bước 2/2: Chờ Thuốc & ký"` | `badge-warn` |
| `COMPLETED` | `"Đã xong 2 bước CBM"` | `badge-ok` |
| Sau `care` (success / warning) | `"Đã tạo Chăm sóc cấp 2 (Tờ #...) — tiếp theo: Thuốc cbm cs."` (kèm `(lưu ý):` khi có warning) | `success` / `warning` |
| Sau `cement` (success / warning) | `"Đã hoàn tất CBM Bơm xi măng (Tờ #...) — ... & ký Tờ điều trị (P088) (đã bỏ qua Agatop/Stiprol)."` (kèm `(có lưu ý):` khi có warning) | `success` / `warning` |

### D3 — Clean Removal, Safe State Migration & Best Practices (từ Online Research)
1. **Safe Rehydration & Upgrade State Migration (Chrome MV3 Resilience):**
   - Vì MV3 Service Worker không giữ state trong bộ nhớ và `chrome.storage.session` có thể đang chứa phiên cũ khi extension cập nhật, `sanitizePreopSessionState(raw)` trong [ui-helpers.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/shared/ui-helpers.js) giữ migration guard cho giá trị di sản `raw.stage === "ENEMA_ORDERED"`:
     - Có `toDieuTriId` hợp lệ → chuẩn hóa sang `PREOP_STAGES.CARE_CREATED` (bảo toàn nguyên vẹn `toDieuTriId`, `thoiGianYLenh`, `templateCase`, `mealOrderedDates`, `pendingMealsByDate`) để bác sĩ tiếp tục bấm `2. Thuốc cbm cs` mà không mất tờ điều trị đã tạo trước khi update.
     - Thiếu `toDieuTriId` → self-heal về `PREOP_STAGES.IDLE` (`toDieuTriId = null`, `thoiGianYLenh = null`).
2. **Explicit Legacy Storage Pruning:**
   - Xóa `STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX` khỏi constants công khai trong [constants.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/shared/constants.js).
   - Trong cơ chế clear/reset session cache ở [his-api-service.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/background/his-api-service.js), vẫn giữ prune cho các khóa legacy mang tiền tố `"hisReceptionCounter::"` (hằng số nội bộ dọn dẹp) để tránh sót rác trong `chrome.storage.session` sau nâng cấp.
3. **Zero Dead Branches & Strict Message Contracts:**
   - Xóa hẳn:
     - `MESSAGE_TYPES.RUN_PREOP_ENEMA`, `PREOP_STAGES.ENEMA_ORDERED`, `PREOP_ENEMA_SERVICE_CODE`, `PREOP_ENEMA_FALLBACK_ID`, `STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX` ([constants.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/shared/constants.js)).
     - `selectEnemaServiceItem`, `hasExistingEnemaOrder`, `buildEnemaTinhTienPayload`, `buildEnemaCreatePayload`, `selectWardExecutionRoom`, `selectPreferredPaymentType`, `resolvePreferredPaymentTypeId` và các nhánh `enema` / `ENEMA_ORDERED` trong `PREOP_TRANSITION_RULES` ([preop-domain.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/shared/preop-domain.js)).
     - Nhánh `DUPLICATE_ENEMA`, `enemaEnabled`, `enemaButtonText`, `PREOP_FALLBACK_ERROR_MESSAGES.enema`, descriptor `ENEMA_ORDERED` ([ui-helpers.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/shared/ui-helpers.js)).
     - `runPreopEnema()`, `projectReceptionCounters()` và các import liên quan ([preop-service.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/background/preop-service.js)).
     - Route/import `RUN_PREOP_ENEMA` / `runPreopEnema` ([his-api-service.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/background/his-api-service.js)).
     - Biến `preopEnemaBtn`, check trong `hasPreopUiElements()`, sync trong `syncPreopUI()`, và click listener ([popup.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/popup/popup.js)).
     - Fixture chết `extension/test/fixtures/preop-597314/dm-dv-ky-thuat-thut-thao.json`.
4. **Derived UI State & Idempotent Locking:**
   - Giữ toàn bộ logic khóa nút trong hàm thuần `computePreopPanelDisplay()`.
   - Giữ `runWithPatientPreopLock` và `aria-busy` trên nút đang chạy để chống double-click và race condition.
5. **3-Track Verification Strategy (Fresh / Upgrade / Regression & Static Audit):**
   - **Fresh flow:** Kiểm thử trọn vẹn luồng mới 2 bước (`IDLE → CARE_CREATED → COMPLETED`).
   - **Upgrade migration:** Kiểm thử di trú session cũ (`ENEMA_ORDERED` có `toDieuTriId` → `CARE_CREATED`, thiếu `toDieuTriId` → `IDLE`) và dọn key legacy `hisReceptionCounter::`.
   - **Regression & Static audit:** Bảo toàn `Agatop → Stiprol` + `CBM Bơm xi măng` + diagnosis fallback; quét tĩnh khẳng định 0 tham chiếu thừa tới `09090090`, `RUN_PREOP_ENEMA`, `preop-enema-btn`, `ENEMA_ORDERED` (ngoại trừ migration literal trong `sanitizePreopSessionState`).

---

## 3. RÀNG BUỘC KỸ THUẬT, BẢO MẬT & BẢO TOÀN INVARIANTS

- **Zero new permissions:** [manifest.json](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/manifest.json) giữ nguyên `["activeTab", "storage", "webRequest", "clipboardWrite"]` và đúng 4 host origins.
- **Zero `innerHTML`** trên toàn bộ `extension/src/**/*.js` (ngoại lệ duy nhất giữ nguyên là `discharge-autofill-engine.js`).
- **Zero `classList`** trong `popup.js`; giữ `popup.js` `<= 6` static ES modules và `< 500 KB` raw source closure (dự kiến còn giảm nhẹ kích thước bundle).
- **Pure `shared/`:** `constants.js`, `preop-domain.js`, `ui-helpers.js` giữ thuần 100% (0 `window` / `document` / `.toISOString()`).
- **Light-Mode-only & WCAG 2.2 AA:** giữ `:focus-visible`, `[hidden]`, `aria-busy`, `prefers-reduced-motion` (không thêm `@media (prefers-color-scheme: dark)`).
- **Bảo toàn 100% logic thuốc `Agatop`/`Stiprol`:** TUYỆT ĐỐI KHÔNG xóa nhầm `PREOP_AGATOP_*`, `PREOP_STIPROL_*`, `PREOP_DRUG_SUBSTITUTIONS`, `PREOP_CEMENT_EXCLUDED_DRUGS`, `isCementExcludedDrug`, `filterOrderSet21605ItemsForCement`, `partitionOrderSet21605ItemsForCement`, `detectPreExistingCementEnemaDrugs`.

---

## 4. PHÂN LOẠI TÍNH NĂNG (MVP v5.20 vs BACKLOG)

### 🚀 MVP (`v5.20`)
- [ ] **Domain & View-Model (`constants.js`, `preop-domain.js`, `ui-helpers.js`):** rút FSM còn 2 bước (`IDLE → CARE_CREATED → COMPLETED`), migration `ENEMA_ORDERED → CARE_CREATED`, xóa hằng số/helper dịch vụ Thụt tháo, cập nhật badge & outcome copy.
- [ ] **Background (`preop-service.js`, `his-api-service.js`):** xóa `runPreopEnema`, `projectReceptionCounters` & route `RUN_PREOP_ENEMA`; cập nhật `runPreopMedicine` (mở khóa từ `CARE_CREATED`) và `buildCementOutcomeSummary`; giữ prune key legacy `hisReceptionCounter::`.
- [ ] **Popup UI (`popup.html`, `popup.css`, `popup.js`):** xóa `#preop-enema-btn`, đổi `#preop-medicine-btn` sang `data-step="2"` full-width, bỏ `.preop-pair-actions`, cập nhật nhãn/tooltip `CBM Bơm xi măng` (`Không Agatop/Stiprol`).
- [ ] **Tài liệu tích hợp & repo:** cập nhật [guide.html](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/guide/guide.html) (quick-card, bước 1 → 2, callout Bơm xi măng, `data-search-keywords`), [README.md](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/README.md), và tạo `docs/CHECKLIST-v520-remove-enema-service.md`.
- [ ] **Tests & Build:** đồng bộ 31 legacy test suites bị ảnh hưởng, xóa fixture chết `dm-dv-ky-thuat-thut-thao.json`, bổ sung `extension/test/v520-*.test.mjs`, rebuild & validate `extension/dist/`.

### 🎁 Backlog (Out of Scope trong `v5.20`)
- [ ] Gộp mổ cột sống thường thành 1-click (nếu sau này bác sĩ muốn giảm thêm 1 cú bấm).
- [ ] Gỡ hẳn nhánh migration `ENEMA_ORDERED → CARE_CREATED` và prune `hisReceptionCounter::` sau 2–3 chu kỳ phát hành khi toàn bộ session cũ đã hết TTL 24h.

---

## 5. DANH SÁCH FILE DỰ KIẾN CHẠM, XÓA & TÁC ĐỘNG BỘ TEST

### File chỉnh sửa (source, docs & build)
- [extension/src/shared/constants.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/shared/constants.js)
- [extension/src/shared/preop-domain.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/shared/preop-domain.js)
- [extension/src/shared/ui-helpers.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/shared/ui-helpers.js)
- [extension/src/background/preop-service.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/background/preop-service.js)
- [extension/src/background/his-api-service.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/background/his-api-service.js)
- [extension/src/popup/popup.html](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/popup/popup.html)
- [extension/src/popup/popup.css](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/popup/popup.css)
- [extension/src/popup/popup.js](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/popup/popup.js)
- [extension/src/guide/guide.html](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/src/guide/guide.html)
- [README.md](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/README.md)
- `extension/dist/` (rebuild qua `npm --prefix extension run build`)

### File thêm mới
- `extension/test/v520-*.test.mjs`
- `docs/CHECKLIST-v520-remove-enema-service.md`

### File xóa
- [extension/test/fixtures/preop-597314/dm-dv-ky-thuat-thut-thao.json](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/test/fixtures/preop-597314/dm-dv-ky-thuat-thut-thao.json)

### Nhóm 31 legacy test files cần rà soát & đồng bộ khi `/plan`
- **Nhóm Core Pre-op (14 files):** `v56-phase-01..04`, `v57-phase-01..03`, `v58-phase-01..03`, `v59-phase-01..04` — bỏ assertions `RUN_PREOP_ENEMA` / `ENEMA_ORDERED` / `preop-enema-btn`, chuyển test chuyển bước `medicine` từ `CARE_CREATED`, giữ nguyên toàn bộ coverage `Agatop → Stiprol`, diagnosis fallback, và `CBM Bơm xi măng`.
- **Nhóm Perf / Cross-Origin / UI / Guide (17 files):** `v510-phase-01..04`, `v513-phase-03`, `v514-phase-03`, `v515-phase-01..02`, `v516-phase-01,03,04,05`, `v517-phase-02..03`, `v519-phase-01,02,04` — cập nhật mock DOM, regex CSS/copy, từ khóa tìm kiếm `guide.html`, và assertions về tiền tố cache `hisReceptionCounter::`.

---

## 6. ƯỚC TÍNH ĐỘ PHỨC TẠP, RỦI RO & BƯỚC TIẾP THEO

- **Độ phức tạp:** 🟡 Trung bình — logic nguồn thay đổi gọn và rõ ràng; phần tốn công nhất là đồng bộ chính xác 31 legacy test suites mà không làm suy giảm độ phủ kiểm thử.
- **Rủi ro chính cần kiểm soát khi `/plan`:**
  1. Tuyệt đối không xóa nhầm logic **thuốc thụt `Agatop`/`Stiprol`** khi dọn từ khóa `enema` (giữ `PREOP_AGATOP_*`, `PREOP_STIPROL_*`, `PREOP_DRUG_SUBSTITUTIONS`, `PREOP_CEMENT_EXCLUDED_DRUGS`, `detectPreExistingCementEnemaDrugs`).
  2. Kiểm tra kỹ các legacy test stub DOM hoặc regex CSS/cache (`v517-phase-03`, `v519-phase-02`, `v510-phase-01` về `RECEPTION_COUNTER_ORIGIN_PREFIX`) để không gây vỡ ngầm.
  3. Bảo đảm migration `ENEMA_ORDERED → CARE_CREATED` không bao giờ làm rơi `toDieuTriId` hoặc cho phép tạo trùng tờ điều trị.
- **Bước tiếp theo:** Review Brief và chuyển sang `/plan` để chia phase triển khai chi tiết cho `v5.20`.
