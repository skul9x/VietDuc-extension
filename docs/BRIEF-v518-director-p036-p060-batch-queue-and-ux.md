# 💡 BRIEF: Danh Sách Gán Kí Thủ Trưởng Hàng Loạt (P036, P060 C2) Bền Vững & Tối Ưu UI/UX (v5.18)

**Ngày tạo:** 2026-12-26  
**Trạng thái:** Confirmed — Ready for `/plan`  
**Dự án:** HIS Surgery & Diagnosis Quick-View (`extension/`, Chrome Manifest V3, `v5.17` → `v5.18`)  
**Baseline đã kiểm chứng:** `npm --prefix extension test` đạt `479/479` pass (`106` suites, 0 fail, 0 skipped); `extension/dist/` (`SW 266.42 KB`, `Popup 107.55 KB`, `Popup CSS 23.95 KB`, `content-main 12.93 KB`); ngân sách raw source static closure của `popup.js` hiện là `< 500 KB` với `<= 6` static ES modules.  
**Nguồn đầu vào:** Trao đổi brainstorm + 4 quyết định đã chốt (**D1–D4**) + kiểm chứng mã nguồn ([popup.html](file:///d:/skul9x/VietDuc-extension-main/extension/src/popup/popup.html), [popup.css](file:///d:/skul9x/VietDuc-extension-main/extension/src/popup/popup.css), [popup.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/popup/popup.js), [referral-service.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/background/referral-service.js), [consultation-service.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/background/consultation-service.js), [ui-helpers.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/shared/ui-helpers.js)).

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

Hiện tại trên Tab 1 (`Ra viện + Chuyển tuyến`), khối `#director-sign-group` nằm bên trong `#referral-section` chỉ hiển thị một dòng tĩnh dạng `"Thủ trưởng (P036, P060): 0/2 đã gán (2 chờ ký số C1)"` và chỉ hỗ trợ gán ký lẻ cho **1 bệnh nhân đang mở**:

- **Đứt gãy quy trình chờ ký số C1:** Khi bấm `"Gán kí 4 tờ"`, `P036` / `P060` mới ở bước trình ký Cấp 1 (`trangThai = 10`). Bác sĩ phải cắm USB token ký số Cấp 1 xong thì Gate 3B mới cho phép gán Cấp 2 Thủ trưởng (`KCV / 2202`). Do không có hàng đợi lưu lại, cuối buổi bác sĩ phải tự nhớ và mở lại từng hồ sơ để bấm `"Gán kí thủ trưởng"` thủ công.
- **Đặc thù nhiều phiếu trên 1 bệnh nhân:** Khác với `P205 C2` (1 biên bản = 1 phiếu), mỗi bệnh nhân ở Tab 1 có **`P036` + `0..N` phiếu `P060`** có thể hoàn tất ký số C1 ở những thời điểm khác nhau.
- **Áp lực không gian trên Tab 1 (`396×580px`):** Sau `v5.17`, Tab 1 đã có 4 card (`Ra viện`, `Bìa BA & Mục B [HC]`, `Mục A [HC]`, `4 tờ`). Nếu nhét danh sách hàng đợi vào bên trong `#referral-section`, card sẽ phình dài và trộn lẫn thao tác Cấp 1 với hàng đợi Cấp 2.

---

## 2. CÁC QUYẾT ĐỊNH ĐÃ CHỐT (D1–D4) & KIẾN TRÚC CHI TIẾT

### D1 — Gom bệnh nhân tự động + thủ công + giữ ký lẻ nhanh
- **Auto-enqueue:** Khi `"Gán kí 4 tờ ra viện"` hoặc `"Gán kí 4 tờ chuyển tuyến"` chạy xong (thành công toàn phần hoặc một phần) mà bệnh nhân có `directorTwoForms.existingCount > 0 && !directorTwoForms.allAssigned` → tự động thêm/cập nhật bệnh nhân vào DS chờ kí Thủ trưởng.
  - Thực hiện **best-effort**: lỗi ghi queue hoặc thiếu metadata không bao giờ làm hỏng kết quả `"Gán kí 4 tờ"`.
  - Enrich `tenNb` / `maHoSo` từ `noi-tru/{id}` hoặc `nb-dot-dieu-tri/{id}` (tương tự cơ chế P205 C2), chạy ngoài storage lock.
- **Thêm thủ công & Ký lẻ ngay:** Ở vùng bệnh nhân hiện tại, giữ dải điều khiển gọn gồm:
  - Dòng trạng thái `P036/P060` hiện tại.
  - Nút inline **`+ Lưu DS`** (chuyển sang trạng thái `✓ Đã lưu` khi bệnh nhân đã nằm trong DS).
  - Nút inline nhỏ **`Gán ngay`** (giữ khả năng ký lẻ ngay lập tức cho bệnh nhân hiện tại khi đã ký số C1).

### D2 — Tách thành Card riêng trên Tab 1 + Bấm dòng mở nhanh hồ sơ BN
- Tách toàn bộ phần Thủ trưởng ra thành card độc lập **`#director-queue-section`** (tiêu đề `Thủ trưởng (P036, P060)`), đặt ngay **dưới `#referral-section`** (và phía trên `#form-legend`) trong `#panel-discharge`. Nhờ đó `#referral-section` tập trung hoàn toàn vào Cấp 1 (`4 tờ`), không trùng lặp thông tin.
- **Bảo toàn ID tương thích:** Giữ nguyên các ID `#director-sign-group`, `#director-sign-info`, `#director-sign-btn`, `#director-sign-status` bên trong vùng "Bệnh nhân hiện tại" của card mới để giữ tương thích tối đa với các bài test legacy.
- **Mở nhanh hồ sơ BN 1 click:** Tên bệnh nhân trên mỗi dòng là một nút mở tab HIS `{activeWebOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{patientId}` qua `chrome.tabs.create({ url })` — không cần thêm quyền `"tabs"` vào `manifest.json` (giữ đúng 4 quyền hiện có).
- **Highlight BN hiện tại:** Dòng trùng `activePatientId` được nhấn viền trái nhẹ (`is-current-patient`) để bác sĩ nhận ra ngay ca đang mở đã có trong DS hay chưa.

### D3 — Giữ nguyên BN khi hoàn tất từng phần (Partial Per-Form Retention) & Tự đối soát
- **Đơn vị hàng đợi:** **1 dòng = 1 Bệnh nhân (`patientId`)**, lưu kèm snapshot chi tiết từng nhóm phiếu (`P036`, `P060` gồm `total / assigned / ready / waitingL1 / error`).
- **Luồng chạy hàng loạt `runDirectorL2BatchSign`:**
  1. Tải danh mục quyền `dsQuyenKyId=2202` (`KCV`) **1 lần duy nhất** cho cả đợt (qua `fetchPermissionCatalogWithCache`) và đối chiếu `hospitalDirectorCode` trong Settings trước khi bắt đầu vòng lặp.
  2. Duyệt tuần tự từng bệnh nhân (tối đa **`<= 1` lần `chrome.storage.local.set()` mỗi BN**; gặp `401 UNAUTHORIZED` dừng ngay và giữ nguyên các BN còn lại trong DS):
     - Kiểm tra **server-truth** qua `GET /phieu-in/{patientId}?maManHinh=001&maViTri=00101`.
     - Nếu `allAssigned === true` → tính vào `alreadySigned`, **tự xóa khỏi DS**.
     - Gán không chặn từng phiếu trong `[...P036, ...P060]` theo **Gate 3B** (chỉ gán khi `level1DigitallySigned && lichSuKyId != null`) kèm đối soát timeout post-check.
     - Nếu **hoàn tất 100%** mọi phiếu hiện có → tính vào `assigned`, **tự xóa khỏi DS**.
     - Nếu **hoàn tất một phần** (ví dụ: `P036 ✓`, `P060` còn chờ ký số C1) hoặc **chưa ký số C1 hết** → **giữ nguyên BN trong DS** cùng badge chi tiết từng phiếu (`P036 ✓ · P060 chờ C1`) để lần bấm sau gán nốt.
     - Nếu gặp lỗi API hoặc thiếu quyền → giữ nguyên BN trong DS kèm badge `Lỗi` và lý do cụ thể.
- **Passive Server-Truth Reconciliation:** Khi mở lại bất kỳ bệnh nhân nào trên Tab 1 mà `GET_REFERRAL_STATUS` hoặc `SIGN_DIRECTOR_TWO_FORMS` thấy `allAssigned === true`, tự động xóa BN đó khỏi DS (hoặc cập nhật tiến độ phiếu nếu vẫn còn phiếu chưa gán).

### D4 — Lưu trữ bền vững trong `chrome.storage.local` (Đồng bộ 2 domain + Tự phục hồi Crash)
- Lưu trực tiếp xuống ổ cứng profile Chrome (tắt trình duyệt hoặc tắt máy không mất) dưới shared workflow scope `HIS_SHARED_WORKFLOW_SCOPE = "vduh-his"` (đồng bộ giữa LAN `10.212.1.100:2320` và `https://his.vduh.org`, trong khi Bearer token & KCV cache vẫn cách ly tuyệt đối theo `apiOrigin`):
  - `hisDirectorL2Queue::vduh-his`: danh sách BN chờ, **TTL 14 ngày**, **tối đa 100 BN** (LRU / newest-first, prototype-safe).
  - `hisDirectorL2Batch::vduh-his`: snapshot tiến độ chạy batch realtime.
- **Mutex & Crash Recovery:** Dùng Web Locks (`navigator.locks`) + Promise queue chống ghi đè đồng thời. Khi mở lại Chrome hoặc Popup sau khi Service Worker bị terminate giữa chừng (`!inFlightMap.has(workflowScope)` mà `batchState.running === true` hoặc còn dòng ở trạng thái `running`), tự động reset các dòng `running` về `pending` và `batchState.running = false`.

---

## 3. TỐI ƯU UI/UX CHO CARD MỚI (CHUẨN LIGHT-MODE v5.17)

Bố cục 4 tầng gọn gàng trong `#director-queue-section` (khớp viewport `396×580px` và Sticky Chrome của `v5.17`):

1. **Header:** Tiêu đề `Thủ trưởng (P036, P060)` + badge đếm (`0 BN` / `Chờ gán: N` / `Đang chạy k/N`) + nút `Xóa DS` (ẩn khi DS rỗng hoặc đang chạy batch).
2. **Dòng Thủ trưởng ký:** `Người ký: {hospitalDirectorCode} - {hospitalDirectorName}` đồng bộ trực tiếp từ Settings để tránh gán nhầm người ký.
3. **Khối Bệnh nhân hiện tại** *(ẩn khi ở tuyến phòng khám hoặc chưa chọn BN)*:
   - Dòng status gọn (`0/2 đã gán · 2 chờ C1`).
   - Nút inline **`+ Lưu DS`** (hoặc `✓ Đã lưu`) + nút nhỏ **`Gán ngay`**.
   - Vùng trạng thái `#director-sign-status`.
4. **Danh sách chờ & Nút Batch:**
   - **Khi rỗng (`0 BN`):** 1 dòng gợi ý mảnh (không chiếm chiều cao thừa).
   - **Khi có BN:** danh sách cuộn độc lập (`max-height: 168px`, `overscroll-behavior: contain`, event delegation không tạo closure theo từng dòng, giữ nguyên `scrollTop` và focus khi cập nhật realtime). Mỗi dòng gồm 2 hàng gọn:
     - *Hàng 1:* nút tên BN `↗` (mở tab hồ sơ HIS) + `Mã HS` + nút xóa `×`.
     - *Hàng 2:* các pill trạng thái từng phiếu (`P036 ✓` / `P060 ⏳C1` / `Lỗi`) + mô tả ngắn.
   - **Thanh tiến độ:** `4px` (`role="progressbar"`) hiển thị trực quan khi đang chạy batch.
   - **Nút chính:** `"Gán kí Thủ trưởng tất cả (N)"` (`aria-busy="true"` khi đang chạy) + `#director-queue-batch-status` (`role="status" aria-live="polite"`).

### Chuẩn thị giác & Accessibility
- Tuân thủ nghiêm hệ thống **Light-Mode-only** tokens của `popup.css` (không thêm `@media (prefers-color-scheme: dark)`).
- Tương phản chữ/nền WCAG 2.2 AA `>= 4.5:1`; nút `:disabled` dễ đọc (`#e2e8f0` / `#64748b`).
- Non-color-only markers (`✓` / `•` / `!`) trên các pill và badge trạng thái; `:focus-visible` rõ nét; tôn trọng `prefers-reduced-motion: reduce`.
- Render DOM động 100% qua `.textContent`, **0 `innerHTML`**, **0 `classList`** trong `popup.js`.

---

## 4. RÀNG BUỘC KỸ THUẬT & KHẢ NĂNG TƯƠNG THÍCH

- `extension/manifest.json`: giữ nguyên đúng 4 quyền (`["activeTab", "storage", "webRequest", "clipboardWrite"]`) và 4 host origins — không thêm `"tabs"`.
- `extension/src/shared/*`: thuần 100%, 0 `window` / `document` / `chrome.*` / `.toISOString()`. `ui-helpers.js` chỉ import `./constants.js` và `./url-parser.js`.
- `extension/src/popup/popup.js`: giữ `<= 6` static ES modules, raw source static closure `< 500 KB`, 0 `innerHTML`, 0 `classList`.
- Đồng bộ realtime qua `chrome.storage.onChanged` (dọn sạch listener trong `cleanupPopupResources()` ở sự kiện `pagehide`) để Popup luôn phản ánh đúng tiến độ dù đóng rồi mở lại giữa lúc Service Worker đang chạy batch.

---

## 5. PHÂN LOẠI TÍNH NĂNG (MVP v5.18 vs BACKLOG)

### 🚀 MVP (`v5.18`)
- [ ] **Domain & View-Model (`constants.js`, `ui-helpers.js`, `referral-domain.js`):** Hằng số storage key/TTL/cap/message types, các hàm sanitize/upsert/remove/reconcile prototype-safe, tính snapshot từng phiếu (`P036`, `P060`) và view-model hiển thị cho card/dòng/batch.
- [ ] **Background Service (`referral-service.js`, `his-api-service.js`):** Web Locks + Promise mutex, crash recovery, auto-enqueue sau `"Gán kí 4 tờ"`, passive server-truth reconciliation trên `GET_REFERRAL_STATUS` / `SIGN_DIRECTOR_TWO_FORMS`, CRUD queue (`GET` / `ADD` / `REMOVE` / `CLEAR`), và `runDirectorL2BatchSign` (tải KCV 2202 1 lần, partial retention, `<= 1` storage write/BN, dừng ngay khi `401`, timeout post-check).
- [ ] **Popup UI & UX (`popup.html`, `popup.css`, `popup.js`):** Card riêng `#director-queue-section` dưới `#referral-section` (giữ ID tương thích `#director-sign-*`), dòng Thủ trưởng đồng bộ Settings, nút `+ Lưu DS` / `✓ Đã lưu` + `Gán ngay`, danh sách cuộn độc lập với highlight BN hiện tại + bấm tên BN mở tab mới, thanh tiến độ `4px`, event delegation + `scrollTop`/focus preservation, và `chrome.storage.onChanged` sync.
- [ ] **Tests, Bundle & QA:** Reconciliation các legacy test bị ảnh hưởng bởi vị trí card mới, test unit/E2E cho từng phase, rebuild `extension/dist/` bằng `esbuild`, và checklist kiểm thử thực tế trên cả 2 origin (LAN + `his.vduh.org`).

### 🎁 Backlog (Out of Scope trong `v5.18`)
- [ ] Xuất/nhập file JSON dự phòng (phòng khi đổi máy hoặc cài lại Chrome).
- [ ] Ô tìm kiếm / bộ lọc trạng thái trong danh sách khi vượt 30 BN.
- [ ] Checkbox chọn từng BN để gán chọn lọc thay vì chạy toàn bộ DS.

---

## 6. ƯỚC TÍNH SƠ BỘ & BƯỚC TIẾP THEO

- **Độ phức tạp:** **Trung bình** — tái sử dụng trực tiếp mẫu kiến trúc bền vững, mutex, crash recovery, shared cross-origin scope và event delegation đã kiểm chứng qua **DS chờ ký Chủ tọa (P205 C2)** ở `v5.14` + `v5.16`.
- **Rủi ro chính cần kiểm soát khi lập plan:**
  - Cập nhật lại các bài test legacy vốn giả định `#director-sign-group` nằm bên trong `#referral-section`.
  - Đảm bảo partial retention không làm kẹt vòng lặp hoặc mất trạng thái `P036 ✓` khi `P060` chưa ký số C1.
  - Giữ hiệu năng render danh sách tốt và không làm vượt trần `popup.js` (`< 500 KB`, `<= 6` modules).
- **Bước tiếp theo:** Chạy `/plan` để chia phase chi tiết dựa trên Brief này.
