# 💡 BRIEF: Mục A [HC] trên cả 2 Tab, Copy Prompt Địa Chỉ 63 Tỉnh/TP Cũ & Nâng Cấp Toàn Diện UI/UX Extension (v5.17)

**Ngày tạo:** 2026-12-26  
**Trạng thái:** Confirmed — Ready for `/plan`  
**Dự án:** HIS Surgery & Diagnosis Quick-View (`extension/`, Chrome Manifest V3, `v5.16.1` → `v5.17`)  
**Baseline đã kiểm chứng:** `npm --prefix extension test` đạt `461/461` pass (`102` suites, 0 fail, 0 skipped); `extension/dist/` (`SW 266.35 KB`, `Popup 105.42 KB`, `content-main 12.93 KB`); static closure của `popup.js` hiện là **265,574 bytes (259.35 KB)** với `6` modules (đã chốt **D4**: nới trần raw source lên **`500 KB`** trong khi giữ nguyên `<= 6` static modules).  
**Nguồn đầu vào:** Yêu cầu người dùng + ảnh chụp thẻ `Mục A [HC]` hiện tại + kiểm chứng mã nguồn ([popup.html](file:///d:/skul9x/VietDuc-extension-main/extension/src/popup/popup.html), [popup.css](file:///d:/skul9x/VietDuc-extension-main/extension/src/popup/popup.css), [popup.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/popup/popup.js), [discharge-conflict-modal.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/content/discharge-conflict-modal.js), [ui-helpers.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/shared/ui-helpers.js), [constants.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/shared/constants.js)) + nghiên cứu trực tuyến best practices (Chrome Extension MV3 compact popup UI/UX & keyboard accessibility, healthcare/clinical dense-workflow UI design & color semantics, zero-dependency vanilla JS/CSS design tokens & atomic `moveBefore()` DOM reparenting).

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

Ba điểm nghẽn trải nghiệm đang ảnh hưởng trực tiếp tới tốc độ thao tác của bác sĩ trên giao diện popup nhỏ gọn (`392px`):

### 1.1. Thiếu Mục A [HC] (P123) ở Tab 1 ("Ra viện + Chuyển tuyến")
- Hiện thẻ `#muc-a-section` chỉ nằm trong `#panel-consultation` (Tab 2).
- Khi hoàn tất hồ sơ ra viện/chuyển tuyến ở Tab 1, bác sĩ phải nhảy qua lại giữa 2 tab ("pogo-sticking") để kiểm tra, nhập `2. Bệnh ngoại khoa`, chạy `Làm mục A` hoặc mở `EMR_BA012`, dù dữ liệu `mucA` **đã có sẵn** trong phản hồi `GET_COVER_SHEET_STATUS` của Tab 1.

### 1.2. Nút Copy ở "Địa chỉ bệnh nhân" chỉ copy chuỗi địa chỉ thô
- Sau đợt sáp nhập tỉnh/thành năm 2025, bác sĩ thường xuyên cần tra cứu online xem địa chỉ bệnh nhân thuộc tỉnh/thành phố nào trong hệ thống **63 tỉnh thành cũ** để hoàn thiện hồ sơ/chuyển tuyến.
- Hiện tại mỗi ca phải copy địa chỉ thô rồi tự dán thủ công vào câu prompt mẫu. Cần đổi hành vi nút Copy (`#copy-address-btn`) thành copy nguyên văn prompt chuẩn đã tự điền `{địa chỉ bệnh nhân}`:

```text
Tra cứu online địa chỉ dưới đây trước sáp nhập năm 2025 thuộc tỉnh/thành phố nào trong hệ thống 63 tỉnh thành cũ. Chỉ trả lời tên tỉnh/thành phố cũ, đối chiếu nguồn chính thức, không suy đoán. Địa chỉ: {địa chỉ bệnh nhân}
```

### 1.3. Nợ UI/UX tích lũy trên toàn bộ Extension (Popup + Settings + Shadow DOM Conflict Modal)
- **Quá tải màu nút ("Rainbow Buttons") & phân cấp hành động mờ nhạt:** 5 màu nút solid cạnh nhau (`#0284c7`, `#059669`, `#4f46e5`, `#0f766e` + amber/red) tranh giành sự chú ý; nút `Làm mục A` khi disabled (`opacity: 0.5` trên `#4f46e5`) bị mờ nhạt màu tím nhòe khó đọc; thiếu phân tách rõ giữa nút chính và nút phụ.
- **Mất thanh điều hướng khi cuộn:** Toàn bộ `<body>` cuộn chung (`max-height: 580px`), nên khi kéo xuống cuối Tab 1 (đặc biệt khi thêm Mục A thành 5 card) hoặc Tab 2, Header + `origin-chip` + `auth-error-banner` + `patient-address-section` + `tab-list` bị cuộn khuất khỏi tầm mắt.
- **Phân tách nền/thẻ (figure-ground) yếu & thiếu hỗ trợ giảm chuyển động:** Card `#f8fafc` đặt trên nền `#ffffff` với viền mảnh tạo cảm giác phẳng, khó quét nhanh trên giao diện nền sáng; chưa có `@media (prefers-reduced-motion: reduce)`.
- **Chưa trực quan hóa luồng bước & trạng thái:** Pre-op Prep (`IDLE → CARE_CREATED → ENEMA_ORDERED → COMPLETED`) có thứ tự bắt buộc nhưng 3 nút chưa đánh dấu tiến trình `1 → 2 → 3`; 4 sub-badge (`P036`, `P060`, `P1324`, `P025`/`P054`) phụ thuộc nhiều vào màu sắc, thiếu ký hiệu ngữ nghĩa (`✓`/`•`/`!`) và tooltip tên phiếu tiếng Việt đầy đủ trực tiếp khi hover.
- **Shadow DOM Conflict Modal ([discharge-conflict-modal.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/content/discharge-conflict-modal.js)):** Chưa đồng bộ token thiết kế với Popup, thiếu nút đóng `×` ở header, thiếu `:focus-visible` rõ nét, và nút phá hủy (`Ghi đè tất cả`) nằm sát nút mặc định an toàn (`Chỉ điền vào ô đang trống`).

---

## 2. GIẢI PHÁP ĐỀ XUẤT & KIẾN TRÚC CHI TIẾT

### 2.1. Mục A [HC] trên cả 2 Tab bằng Single-Instance Atomic DOM Reparenting
- **Giữ 1 thẻ DOM duy nhất `#muc-a-section`** (không nhân đôi 15 ID trùng lặp):
  - Bảo toàn tính hợp lệ HTML/WAI-ARIA cho `<label for="muc-a-ngoai-khoa-input">` và `<label for="muc-a-reason-input">`.
  - Đồng bộ tức thì **100%** trạng thái giữa Tab 1 và Tab 2: nội dung nháp đang gõ, vị trí con trỏ, trạng thái focus, override `I. Lý do vào viện`, tiến độ `Làm mục A` đang chạy và thông báo kết quả.
  - Chi phí JS tối thiểu (chỉ vài trăm bytes thay vì 3–5 KB khi nhân đôi DOM/binding).
- **2 slot neo trong [popup.html](file:///d:/skul9x/VietDuc-extension-main/extension/src/popup/popup.html):**
  - `#muc-a-slot-discharge` trong `#panel-discharge` *(đã chốt **D1**: đặt ngay dưới `#cover-sheet-section` để gom trọn bộ bệnh án: `Bìa BA & Mục B [HC]` → `Mục A [HC]` → `4 tờ Ra viện / Chuyển tuyến`)*.
  - `#muc-a-slot-consultation` trong `#panel-consultation` *(giữ đúng vị trí hiện tại phía trên P205)*.
- **Helper `mountMucASectionForTab(tabName)`:**
  - Ưu tiên **`slot.moveBefore(mucASectionEl, null)`** (Chrome 133+ atomic reparenting — di chuyển node không ngắt kết nối DOM, giữ nguyên focus/selection/input state).
  - Fallback an toàn sang `slot.appendChild(mucASectionEl)` cho Chrome cũ hơn và các Node stub DOM trong `node:test`.
- **Zero thêm HTTP request ở Tab 1:**
  - Tái sử dụng trực tiếp `payload.mucA` đã trả về từ `hydrateCoverSheetStatus()`.
  - Bổ sung hydrate nháp Mục A (`hydrateMucADraft(activePatientId)`) cho Tab 1 trên tuyến nội trú (vẫn ẩn hoàn toàn `#muc-a-section` trên tuyến `clinic_consultation`).
- **Progressive Disclosure:**
  - Khi Mục A đã ký (`Đã ký`), card tự thu gọn thành khối 1 hàng siêu gọn (tiêu đề + badge trạng thái + nút `Mở ↗`) để tiết kiệm diện tích hiển thị ở cả Tab 1 và Tab 2.

### 2.2. Nút Copy Prompt Tra cứu 63 Tỉnh/TP Cũ (Địa chỉ bệnh nhân)
- Thêm hằng số đóng băng trong [constants.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/shared/constants.js) và hàm thuần `buildPatientAddressLookupPrompt(address)` trong [ui-helpers.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/shared/ui-helpers.js):
  - Chuẩn hóa khoảng trắng bằng `normalizeAddressText(address)`. Nếu địa chỉ rỗng, trả về `""`.
  - Kết quả đầu ra **chính xác từng ký tự**:
    ```text
    Tra cứu online địa chỉ dưới đây trước sáp nhập năm 2025 thuộc tỉnh/thành phố nào trong hệ thống 63 tỉnh thành cũ. Chỉ trả lời tên tỉnh/thành phố cũ, đối chiếu nguồn chính thức, không suy đoán. Địa chỉ: ${normalizedAddress}
    ```
- Cập nhật `#copy-address-btn`:
  - Nhãn rõ ngữ cảnh (`Copy prompt`), kèm `title` / `aria-label` giải thích tra cứu 63 tỉnh/TP cũ trước sáp nhập 2025.
  - Phản hồi `"✓ Đã copy!"` trong `1500ms` kèm trạng thái nhấn xanh ngọc dịu (`aria-live="polite"` thông báo cho trình đọc màn hình).
  - Giữ `#patient-address-value` có `user-select: text` để bác sĩ vẫn bôi đen copy địa chỉ thô bất cứ lúc nào.

### 2.3. Nâng cấp Toàn diện UI/UX Extension (CSS-First Clinical Design System)

#### A. Bảng màu & Hệ thống Token Lâm sàng (Zero-Dependency CSS Variables)
- **Figure-ground rõ nét:** Canvas nền trung tính `#f1f5f9`, card trắng nổi `#ffffff` (`border: 1px solid #e2e8f0`, `box-shadow: 0 1px 2px rgba(15, 23, 42, 0.05)`, `border-radius: 10px`).
- **Quy hoạch từ 5 màu nút cạnh tranh xuống 3 vai trò ngữ nghĩa nhất quán:**
  1. **Primary Action:** Clinical Blue (`#0284c7`) cho thao tác điền dữ liệu và Signing Indigo (`#4f46e5`) cho thao tác gán ký — **tối đa 1 nút solid chính mỗi card**.
  2. **Secondary / Utility:** Nút outline hoặc soft-tinted trung tính (`Mở ↗`, `Kiểm tra`, `Thụt tháo`, `Thuốc cbm cs`, `Suất ăn`, `Copy prompt`).
  3. **Semantic Status / Warning / Destructive:** Emerald cho trạng thái hoàn tất, Amber cho `Chưa ký`/cảnh báo, Red **chỉ** dành cho lỗi hệ thống và hành động phá hủy (`Ghi đè tất cả`, xóa).
- **Khắc phục nút disabled mờ nhạt:** Đổi sang nền xám nhạt `#e2e8f0` + chữ `#64748b` (viền `#cbd5e1` tùy loại) thay vì `opacity: 0.5` trên nền tím đậm, giúp chữ như `Làm mục A` vẫn đọc rõ trong mọi trạng thái.
- **Light-Mode-Only Clinical Palette (đã chốt D3):** Tối ưu hoàn toàn cho nền sáng đồng bộ 100% với cổng HIS Việt Đức (canvas `#f1f5f9`, card `#ffffff`, giữ tương phản chữ/nền WCAG AA `>= 4.5:1`; không triển khai Dark Mode).

#### B. Bố cục Sticky Chrome + Independent Scroll Viewport (`392–400px × 580–600px`)
- Khóa cố định vùng đỉnh (`.popup-chrome`): Header + `origin-chip` + `auth-error-banner` + Thanh `Địa chỉ bệnh nhân` gọn + `tab-list`.
- Chỉ vùng `.tab-panel` (và `.settings-body`) cuộn độc lập với scrollbar mảnh và `overscroll-behavior: contain` — giữ ngữ cảnh bệnh nhân và thanh chuyển tab luôn hiển thị dù cuộn tới cuối trang.

#### C. Nâng cấp UX từng khu vực
- **Thanh Địa chỉ bệnh nhân:** Thiết kế dạng compact bar (icon vị trí + text tối đa 2 dòng có khả năng bôi đen + nút `Copy prompt`), giảm chiều cao chiếm dụng trên vùng sticky.
- **Tab 1 ("Ra viện + Chuyển tuyến"):**
  - Trình tự lâm sàng rõ ràng: `Thông tin ra viện` → `Bìa BA & Mục B [HC]` → `Mục A [HC]` → `4 tờ Ra viện / Chuyển tuyến` → `Chú thích mã phiếu`.
  - Segmented toggle `Chế độ` & `Mẫu diễn biến` dạng pill mượt.
  - 4 sub-badge (`P036`, `P060`, `P1324`, `P025`/`P054`) bổ sung ký hiệu ngữ nghĩa (`✓`/`•`/`!`) kèm tooltip `title` tên phiếu tiếng Việt đầy đủ khi hover.
  - Tách nhẹ thị giác cho khu vực `Gán kí thủ trưởng`.
- **Tab 2 ("Làm Hội chẩn"):**
  - Thêm chỉ báo thứ tự bước `1 → 2 → 3` trên Pre-op Prep (`Chăm sóc cấp 2` → `Thụt tháo` → `Thuốc cbm cs`).
  - Làm nổi bật tinh tế lối đi nhanh `CBM Bơm xi măng` (viền trái nhấn + badge thông tin) và nhóm hàng `Suất ăn`.
  - Tinh chỉnh danh sách `DS chờ ký Chủ tọa (P205 C2)` gọn, dễ quét tên bệnh nhân/trạng thái, nút xóa dễ bấm không nhầm.
- **Màn hình Cài đặt (`#settings-section`):**
  - Header và Footer sticky kèm bóng đổ nhẹ khi cuộn.
  - Làm sạch khung `<fieldset>`, bổ sung dấu hiệu nhận biết có thay đổi chưa lưu ở nút `Lưu cài đặt`.
- **Shadow DOM Conflict Modal ([discharge-conflict-modal.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/content/discharge-conflict-modal.js)):**
  - Đồng bộ design tokens Light Mode với Popup.
  - Thêm nút đóng `×` ở header (song song phím `Esc` và click backdrop).
  - Bổ sung `:focus-visible` rõ nét cho mọi nút.
  - Tách biệt nút phá hủy (`Ghi đè tất cả`, căn trái) khỏi nhóm nút an toàn (`Hủy` + `Chỉ điền vào ô đang trống`, căn phải).
- **Accessibility (a11y) & Micro-interactions:**
  - Tuân thủ đầy đủ `Tab`, `Shift+Tab`, `ArrowLeft/ArrowRight`, `Home/End`, `Esc`.
  - Đặt `aria-busy="true"` trên các nút/vùng đang chạy RPC.
  - Focus ring `2px` độ tương phản cao, hiệu ứng chuyển mượt `120ms` kèm `@media (prefers-reduced-motion: reduce)`.

---

## 3. CODING BEST PRACTICES (Tổng hợp nghiên cứu trực tuyến 2025–2026 & Chuẩn MV3)

### 3.1. Chrome Extension Popup Compact UI & Accessibility
- **Viewport chuẩn `360–400px` (0 cuộn ngang), chiều cao `<= 600px`:** Giữ hành động chính nằm above the fold; dùng progressive disclosure và sticky chrome để tránh tràn màn hình laptop nhỏ.
- **Thứ tự điều hướng bàn phím tự nhiên:** DOM order top-to-bottom / left-to-right, tuyệt đối không dùng positive `tabindex`, giữ `:focus-visible` rõ nét, dùng `aria-live="polite"` cho thông báo copy/trạng thái.
- **Đồng bộ hệ điều hành & cổng HIS:** Giữ giao diện Light Mode đồng bộ hoàn toàn với trang HIS (theo **D3**) và tôn trọng `prefers-reduced-motion: reduce`.

### 3.2. Clinical / Healthcare Dense-Workflow UI/UX
- **Giảm "pogo-sticking":** Đưa Mục A [HC] ra cả 2 Tab và giữ nguyên trạng thái đang làm giúp bác sĩ hoàn thành luồng Ra viện mà không phải nhảy tab.
- **Quy tắc 1 nút chính mỗi card & tách biệt nút phá hủy:** Giảm tải nhận thức và ngăn bấm nhầm khi thao tác dưới áp lực ca trực.
- **Không chỉ dựa vào màu sắc:** Mọi badge/trạng thái luôn ghép màu ngữ nghĩa với ký hiệu (`✓`/`•`/`!`) và chữ rõ nghĩa, đảm bảo tương phản WCAG AA `>= 4.5:1`.
- **Nền sáng dịu mắt:** Dùng bề mặt Light Mode độ bão hòa thấp (`#f1f5f9` / `#ffffff`) giúp rõ ràng, giảm mỏi mắt khi làm việc kéo dài trên nền HIS sáng.

### 3.3. Zero-Dependency Vanilla JS & CSS Architecture (MV3)
- **CSS Custom Properties Design Tokens:** Đặt toàn bộ bảng màu, radius, shadow, spacing, typography trên `:root` (Popup) và `:host` (Shadow DOM Modal) — dễ bảo trì, không tốn runtime JS.
- **Atomic DOM Reparenting (`moveBefore()` + `appendChild()` fallback):** Tránh duplicate ID, không phá focus/input state khi di chuyển `#muc-a-section` giữa 2 tab.
- **CSS-First & Security/Compatibility Invariants:** Mọi cải tiến thị giác đẩy tối đa sang HTML/CSS (0 byte vào JS closure); render dữ liệu động 100% qua `.textContent` (0 `innerHTML`); tránh `classList` trong `popup.js` để giữ tương thích hoàn toàn với các Node DOM stubs trong `node:test`.

### 3.4. Quản trị Trần Budget `popup.js` (Phát hiện kỹ thuật quan trọng)
- Tổng kích thước static closure của `popup.js` hiện tại đã đo thực tế:

| File | Kích thước (bytes) |
|---|---|
| `extension/src/popup/popup.js` | `150,298` |
| `extension/src/shared/ui-helpers.js` | `74,501` |
| `extension/src/shared/constants.js` | `17,018` |
| `extension/src/shared/discharge-settings.js` | `15,198` |
| `extension/src/shared/url-parser.js` | `6,896` |
| `extension/src/content/clipboard.js` | `1,663` |
| **Tổng (6 static modules)** | **265,574 bytes (259.35 KB)** |

- **Đã chốt D4 — Nới trần raw source lên `500 KB` (`500 * 1024` bytes):** Cập nhật ngưỡng kiểm thử static audit trong `v510-phase-02`, `v516-phase-05` và suite `v517` lên `< 500 KB` (trong khi vẫn giữ nghiêm **`<= 6` static modules** và ưu tiên CSS-first + Single-Instance Reparenting để code sạch, bản bundle `extension/dist/` sau `esbuild` gọn nhẹ ~`106 KB`).

---

## 4. PHÂN LOẠI TÍNH NĂNG (MVP vs Phase 2 / Backlog)

### 🚀 MVP (`v5.17`)
- [ ] Mục A [HC] (P123) xuất hiện và hoạt động đồng bộ trên **cả Tab 1 (ngay dưới `Bìa BA & Mục B [HC]` — D1) & Tab 2** bằng Single-Instance Atomic DOM Reparenting (`moveBefore()` + `appendChild()` fallback), không phát sinh HTTP thừa ở Tab 1, tự thu gọn khi đã ký.
- [ ] **1 nút duy nhất `Copy prompt`** ở `Địa chỉ bệnh nhân` (D2) copy **nguyên văn prompt tra cứu 63 tỉnh/TP cũ trước sáp nhập 2025** kèm tự điền `{địa chỉ bệnh nhân}`, giữ khả năng bôi đen copy địa chỉ thô.
- [ ] Nâng cấp toàn diện UI/UX (chỉ Light Mode — D3):
  - [ ] Hệ thống Design Tokens lâm sàng Light Mode (canvas `#f1f5f9` / card trắng nổi, 3 vai trò nút rõ ràng, sửa nút `:disabled` dễ đọc).
  - [ ] Sticky Chrome + Independent Scroll cho Popup (`392–400px × 580–600px`).
  - [ ] Hỗ trợ `prefers-reduced-motion: reduce` (không triển khai Dark Mode theo D3).
  - [ ] Ký hiệu ngữ nghĩa + tooltip tên tiếng Việt cho 4 sub-badge; chỉ báo bước `1 → 2 → 3` cho Pre-op Prep; tinh chỉnh card P205 C2 và Settings sticky footer + chỉ báo chưa lưu.
  - [ ] Đồng bộ Shadow DOM Conflict Modal (tokens Light Mode, nút đóng `×`, `:focus-visible`, tách nút phá hủy).
  - [ ] Accessibility (`aria-busy`, `aria-live`, focus ring `2px`, phím tắt tab/arrow/esc chuẩn).
- [ ] Nới trần raw source static closure `popup.js` lên **`500 KB`** (giữ `<= 6` static modules — D4) và cập nhật các bài test kiểm tra ngân sách tương ứng.

### 🎁 Phase 2 / Backlog (Out of Scope trong `v5.17`)
- [ ] Phím tắt bàn phím nhanh cho các hành động chính (vd: copy prompt địa chỉ, chuyển tab, chạy autofill).
- [ ] Trạng thái thu gọn/mở rộng thủ công cho từng card lưu vào `chrome.storage.local`.
- [ ] Dark Mode *(Out of Scope theo D3 — chỉ bổ sung nếu sau này có nhu cầu).*

---

## 5. CÁC QUYẾT ĐỊNH THIẾT KẾ ĐÃ CHỐT (D1–D4)

1. **D1 — Vị trí Mục A [HC] trong Tab 1 ("Ra viện + Chuyển tuyến"):**
   - *(Đã chốt)* Đặt `#muc-a-slot-discharge` **ngay dưới `Bìa BA & Mục B [HC]`** trong Tab 1 (gom trọn bộ hồ sơ bệnh án: `Bìa BA & Mục B [HC]` → `Mục A [HC]` → `4 tờ Ra viện / Chuyển tuyến`).
2. **D2 — Thiết kế nút Copy ở "Địa chỉ bệnh nhân":**
   - *(Đã chốt)* **1 nút duy nhất `Copy prompt`** copy nguyên văn prompt tra cứu 63 tỉnh/TP cũ kèm `{địa chỉ bệnh nhân}` (dòng địa chỉ giữ `user-select: text` để vẫn bôi đen copy địa chỉ thô).
3. **D3 — Chế độ màu Sáng / Tối (Dark Mode):**
   - *(Đã chốt)* **Chỉ Light Mode** — không triển khai Dark Mode ở Popup hay Shadow DOM Conflict Modal; tối ưu bảng màu sáng dịu mắt đồng bộ 100% với trang HIS.
4. **D4 — Quản lý ngân sách static closure `popup.js`:**
   - *(Đã chốt)* **Nới trần raw source static closure của `popup.js` lên `500 KB`** (`500 * 1024` bytes) trong các test static audit (`v510-phase-02`, `v516-phase-05`, và suite `v517`), vẫn giữ nghiêm **`<= 6` static modules**.

---

## 6. ƯỚC TÍNH ĐỘ PHỨC TẠP, RỦI RO & TÁC ĐỘNG BỘ TEST

- **Độ phức tạp:** **Trung bình** — phần lớn là tái cấu trúc CSS/HTML layout và nâng cấp UX; logic JS gói gọn ở hàm thuần tạo prompt, reparenting `#muc-a-section`, trạng thái `aria-busy`/unsaved, và đồng bộ modal.
- **Danh sách file dự kiến chạm:**
  - [extension/src/shared/constants.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/shared/constants.js)
  - [extension/src/shared/ui-helpers.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/shared/ui-helpers.js)
  - [extension/src/popup/popup.html](file:///d:/skul9x/VietDuc-extension-main/extension/src/popup/popup.html)
  - [extension/src/popup/popup.css](file:///d:/skul9x/VietDuc-extension-main/extension/src/popup/popup.css)
  - [extension/src/popup/popup.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/popup/popup.js)
  - [extension/src/content/discharge-conflict-modal.js](file:///d:/skul9x/VietDuc-extension-main/extension/src/content/discharge-conflict-modal.js)
  - `extension/dist/` (rebuild qua `esbuild`)
- **Rủi ro & các bộ test cũ chịu tác động cần đối soát (baseline `461` tests / `102` suites):**
  - *Nhóm Địa chỉ & Copy:* `referral-phase-03-ui-and-popup.test.mjs`, `referral-phase-04-e2e-verification.test.mjs`, `v55-phase-02-header-address-and-inline-p205-ui.test.mjs`, `v55-phase-03-e2e-and-static-audit.test.mjs`, `v51-phase-03-ui-ux-and-four-form-ui.test.mjs`, `v51-phase-04-e2e-verification.test.mjs`, `v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs`.
  - *Nhóm vị trí Mục A & lazy hydration:* `v53-phase-03-muc-a-tab2-and-dynamic-mode-ui.test.mjs`, `v53-phase-04-e2e-verification.test.mjs`, `v513-phase-03-popup-muc-a-ui-and-drafts.test.mjs`, `v515-phase-01-popup-hydration-drafts-p205-list-and-sort.test.mjs`.
  - *Nhóm budget/static audit & conflict modal:* `v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs`, `v516-phase-05-e2e-dist-and-static-audit.test.mjs`, `discharge-phase-03*`, `discharge-phase-04*`.
- **Hard invariants bắt buộc bảo toàn:**
  - `popup.js`: `<= 6` static modules, `< 500 KB` raw source (theo **D4**), không dùng `innerHTML`, không dùng `classList`.
  - `extension/src/shared/*.js`: thuần 100% (0 `window`, `document`, `chrome.*`).
  - `extension/manifest.json`: giữ nguyên 4 permissions (`activeTab`, `storage`, `webRequest`, `clipboardWrite`) và đúng 4 host origins.
  - Sau khi hoàn tất: `npm --prefix extension run build` (`validateDistBundle()`) và `npm --prefix extension test` đạt **100% pass, 0 fail, 0 skipped**.

---

## 7. BƯỚC TIẾP THEO

→ Đã chốt đủ **D1–D4**, sẵn sàng chạy `/plan` để lập kế hoạch triển khai chi tiết theo từng phase cho `v5.17`.
