# HIS Surgery & Diagnosis Quick-View

Chrome Extension (**Manifest V3**, baseline `v5.12` — lộ trình `v5.13` đã lên kế hoạch trong `plans/261210-1935-v513-muc-a-auto-fill-and-sign/`) hỗ trợ bác sĩ tại **Bệnh viện Hữu nghị Việt Đức** thao tác nhanh hồ sơ điều trị nội trú, ra viện, chuyển tuyến và hội chẩn trên hệ thống HIS.

Extension hoạt động song song và cô lập hoàn toàn giữa **2 môi trường HIS**:
- **Mạng nội bộ (LAN):** Web `http://10.212.1.100:2320` ↔ API `http://10.212.1.100:2301`
- **Ngoài viện (External HTTPS):** Web `https://his.vduh.org` ↔ API `https://api-his.vduh.org`

---

## ✨ Tính năng chính

### 1. Tiện ích chung & Quản lý phiên
- **Bắt Bearer JWT thụ động theo origin:** Tự động ghi nhận token đăng nhập từ request HIS thông qua `chrome.webRequest` và tách riêng token/cache cho từng origin.
- **Hiển thị & Copy địa chỉ bệnh nhân 1 click:** Đọc từ hồ sơ nội trú, hỗ trợ fallback clipboard cho môi trường HTTP LAN.
- **Cảnh báo phiên & Cài đặt chức danh:** Hiển thị banner khi mất/hết hạn token; cấu hình sẵn **Thủ trưởng đơn vị\*** (`hospitalDirectorCode`), **Trưởng khoa**, và ekip hội chẩn (**Chủ tọa**, **Phẫu thuật viên**, **Thư ký**) đồng bộ với danh mục nhân viên HIS.

### 2. Tab 1 — `Ra viện + Chuyển tuyến`
- **Tự động điền modal `Thông tin ra viện`:**
  - Trích xuất chẩn đoán & phương pháp phẫu thuật từ XML `<duLieuKy>` của phiếu phẫu thuật (`P114`).
  - Hỗ trợ 2 mẫu bệnh án cột sống (**Lưng** / **Cổ**) và 2 chế độ (**Ra viện** / **Chuyển tuyến**).
  - Phát hiện xung đột dữ liệu đã nhập trước và hiển thị hộp thoại xác nhận qua **Shadow DOM** (`Ghi đè tất cả` / `Chỉ điền ô trống` / `Hủy`).
- **Gán ký Tờ bìa BA (`P478`, 2 cấp `L1 → L2`) + Mục B (`P116`, Cấp 1):**
  - Pipeline resumable trên server truth: tự bỏ qua cấp đã ký, hỗ trợ `soCapKy === 1`, tiếp tục chạy `P116` ngay cả khi `P478` Cấp 2 lỗi nghiệp vụ (trả trạng thái `partial`).
- **Gán ký 4 tờ & `Gán kí thủ trưởng`:**
  - Ký Cấp 1 đồng loạt bộ 4 tờ (`P036`, `P060` nhiều lần mổ, `P1324`/`P054`, `P025`).
  - Nút **`Gán kí thủ trưởng`** gán Cấp 2 (`KCV / 2202`) cho `P036` và các phiếu `P060`, có gate kiểm tra bắt buộc đã ký số Cấp 1 hoàn chỉnh.

### 3. Tab 2 — `Làm Hội chẩn`
- **Chuẩn bị mổ cột sống (`Mổ lưng` / `Mổ cổ`):**
  - Chuỗi y lệnh 2 bước theo ngày chọn: **Chăm sóc cấp 2** → **Thuốc chuẩn bị mổ** (gói `21605`, tự động thay thế `Agatop` → `Stiprol` khi cần + ký `P088`); nút **Suất ăn** (`PT00.Trưa`) hoạt động độc lập theo ngày.
  - Luồng riêng **CBM Bơm xi măng** (1-click, tự loại `Agatop`/`Stiprol`).
  - Tự động giải quyết chẩn đoán theo chuỗi fallback nhiều tầng (`P088` cùng khoa → hồ sơ nội trú → `P088` khoa khác → nhập viện → tờ bìa → tổng kết).
- **Tự động điền Biên bản hội chẩn:** Điền thông tin hội chẩn trên DOM trang tạo mới/chi tiết (không tự bấm Lưu).
- **Mục A [HC] (`P123` / `EMR_BA012`) & Trích biên bản hội chẩn (`P205`):**
  - Kiểm tra trạng thái ký và mở nhanh Editor `P123`; kiểm tra & gán ký inline `P205`. *(Tính năng `v5.13` Auto điền & gán ký trực tiếp `P123` qua API đã được thiết kế chi tiết trong `plans/261210-1935-v513-muc-a-auto-fill-and-sign/`.)*

---

## 🛠️ Tech Stack chi tiết

### 1. Nền tảng, Runtime & Ngôn ngữ
| Thành phần | Chi tiết kỹ thuật |
|---|---|
| **Chuẩn Extension** | Chrome Extension **Manifest V3** (`manifest_version: 3`), target trình duyệt `chrome112+` |
| **Ngôn ngữ** | **Vanilla JavaScript (ES Modules, `"type": "module"`)** — không sử dụng TypeScript, React, Vue hay jQuery |
| **Runtime Dependencies** | **0 dependency bên ngoài** (`zero external runtime dependencies`) |
| **Build & Test Runtime** | **Node.js `>= 20.0.0`** (`node:test`, `node:assert/strict`), **`esbuild ^0.25.12`** (devDependency duy nhất) |

### 2. Kiến trúc Extension & Chrome MV3 APIs
- **Quyền tối giản (Least-Privilege `extension/manifest.json`):**
  - `permissions`: `activeTab`, `storage`, `webRequest`, `clipboardWrite`
  - `host_permissions` khóa chặt đúng 4 origin của 2 môi trường HIS:
    - LAN: `http://10.212.1.100:2320/*` (Web) ↔ `http://10.212.1.100:2301/*` (API)
    - External HTTPS: `https://his.vduh.org/*` (Web) ↔ `https://api-his.vduh.org/*` (API)
- **Background Service Worker (`extension/src/background/service-worker.js`, `type: "module"`):**
  - **Passive Auth Capture:** Đăng ký `chrome.webRequest.onSendHeaders` để thu thập `Authorization: Bearer ...` JWT (tương thích cả HTTP/2 lowercase headers) và ánh xạ `webOrigin` ↔ `apiOrigin`.
  - **Modular Service Gateway:** Định tuyến message qua `his-api-service.js` tới 5 service chuyên trách: `cover-sheet-service.js`, `referral-service.js`, `consultation-service.js`, `preop-service.js`, và `muc-a-service.js`.
  - **Concurrency & Crash Recovery:** Dùng `inFlightMap` riêng theo `patientId` để chống double-click/race condition; kết hợp **Web Locks API (`navigator.locks`)** + Promise mutex (`enqueueP205QueueMutation`, `runWithPreopStorageLock`) để tuần tự hóa read-modify-write và khôi phục trạng thái nếu Service Worker bị ngủ đông/khởi động lại.
  - **Resilient HTTP Client:** Giao tiếp backend qua `fetch` với `AbortController` timeout, tự động dọn cache và short-circuit khi gặp `401`.
- **Content Scripts (`extension/src/content/content.js` → `content-main.js`):**
  - **Dynamic ESM Loader:** `content.js` là thin IIFE bootstrapper nạp động ESM `content-main.js` qua `chrome.runtime.getURL()` và `web_accessible_resources`.
  - **Ant Design v4.24.14 + `styled-components` DOM Automation Engine** (`antd-dom-helpers.js`, `discharge-autofill-engine.js`, `discharge-modal-locator.js`, `consultation-autofill-engine.js`, `consultation-modal-locator.js`):
    - Xác định đúng modal đang hiển thị khi nhiều `.ant-modal-wrap` cùng tồn tại trong DOM.
    - Nhập liệu tương thích React vào custom `contenteditable="true"` divs, `<textarea>`, và AntD `AutoComplete`.
    - Điều khiển virtualized dropdowns (`rc-virtual-list`) bằng lọc input và chọn tuần tự `.ant-select-item-option`.
    - Theo dõi điều hướng SPA trên HIS để cập nhật ngữ cảnh trang (`inpatient`, `consultation`, `clinic_consultation`).
  - **Shadow DOM (`mode: "open"`, `all: initial`):** `discharge-conflict-modal.js` dựng hộp thoại xác nhận xung đột dữ liệu hoàn toàn cô lập khỏi CSS của HIS.
  - **Clipboard Fallback (`clipboard.js`):** Dùng `navigator.clipboard.writeText()` kèm fallback `textarea` + `document.execCommand("copy")` cho môi trường HTTP LAN không có Secure Context.
- **Popup UI (`extension/src/popup/`):**
  - Giao diện kích thước cố định `392px × 580px`, viết thuần bằng **HTML5 + CSS3 Custom Properties** (`--his-*` design tokens).
  - **Security & Performance Constraints:** Zero `innerHTML` / `eval` (render qua `textContent` và `className`), thông báo truy cập qua `role="status" aria-live="polite"`, lazy hydration theo tab, đồng bộ tiến độ thời gian thực qua `chrome.storage.onChanged` (dọn listener ở `pagehide`), và giữ **<= 8 static ESM imports** trong `popup.js` (không import trực tiếp các `*-domain.js` nặng).

### 3. Tầng Lưu trữ & Caching (`chrome.storage`)
| Storage Area | Cơ chế & Mục đích sử dụng |
|---|---|
| **`chrome.storage.session`** | • Lưu Bearer JWT & capture timestamp cô lập theo `apiOrigin`.<br>• **2-tier TTL Cache 15 phút** (`session-catalog-cache.js`: Tier-1 `WeakMap` trên RAM + Tier-2 `chrome.storage.session` với lazy TTL eviction) cho danh mục nhân viên & quyền ký `KCV / 2202`.<br>• Trạng thái pipeline chuẩn bị mổ (`hisPreopPipeline::`). Tự động xóa cache theo origin (kể cả khóa legacy `hisReceptionCounter::`) khi gặp `401`. |
| **`chrome.storage.local`** | • Lưu cài đặt chức danh (`dischargeSettings`) và trạng thái UI (`formLegendOpen`).<br>• Hàng đợi ký số P205 Level-2 (`p205L2Queue`) có `BATCH_IN_PROGRESS` guard.<br>• Bản nháp Mục A [HC] theo cơ chế **LRU-50**, ghi tuần tự qua `mucADraftWriteQueue` (debounce `400ms`, flush khi `visibilitychange` / `pagehide`). |

### 4. Tầng Pure Domain & Parsing (`extension/src/shared/` — 12 Pure ES Modules)
Toàn bộ logic nghiệp vụ tách biệt 100% khỏi DOM và `chrome.*` APIs để chạy độc lập trên cả trình duyệt và Node.js:
- **Pure JS XML `<duLieuKy>` Parser (`his-parser.js`):** Tách JSON chữ ký bằng xử lý chuỗi/regex thuần vì MV3 Service Worker không có `DOMParser`.
- **Pure JS JWT Decoder (`jwt-decoder.js`):** Giải mã base64url payload để lấy `nhanVienId`, kiểm tra `exp`, đối chiếu chữ ký người dùng hiện tại.
- **Route & URL Parser (`url-parser.js`):** Trích xuất `nbDotDieuTriId` và `bienBanHoiChanId` trên cả LAN và `his.vduh.org` (hỗ trợ nội trú, hội chẩn thường và hội chẩn phòng khám `clinic_consultation`).
- **Domain Modules & View-Models:** `constants.js`, `cover-sheet-domain.js`, `referral-domain.js`, `discharge-domain.js`, `consultation-domain.js`, `preop-domain.js`, `muc-a-domain.js`, `discharge-settings.js`, `ui-helpers.js` (kèm guard `UNSAFE_OBJECT_KEYS` chống prototype pollution khi clone/flatten payload).

### 5. Build Pipeline & Bundler (`esbuild`)
- **Công cụ build:** `esbuild ^0.25.12` điều phối bởi [`extension/scripts/build.mjs`](extension/scripts/build.mjs).
- **Chiến lược bundle song song** (`platform: "browser"`, `target: ["chrome112"]`, `minify: true`, `treeShaking: true`, `sourcemap: false`, `legalComments: "none"`):
  - `src/background/service-worker.js` → `esm`, `splitting: false` (single-file bundle, không sinh dynamic `import()`).
  - `src/popup/popup.js` → `esm`, `splitting: false`.
  - `src/popup/popup.css` → minified CSS.
  - `src/content/content.js` → `iife`, `splitting: false`.
  - `src/content/content-main.js` → `esm`, `splitting: true`, `chunkNames: "[name]-[hash]"`.
- **Cổng kiểm duyệt hậu build (`validateDistBundle()`):** Tự động xác minh đủ file khai báo trong `manifest.json`, độ phủ `web_accessible_resources` cho mọi content chunk, cấm dynamic `import()` hoặc relative import trong Service Worker, và rà soát MV3 CSP nghiêm ngặt (cấm `eval()`, `new Function()`, inline `<script>`, inline `on*=` attributes).

### 6. Testing & Kiểm định chất lượng
- **Test Runner:** **Node.js built-in test runner (`node:test` + `node:assert/strict`)** — không cần Jest, Vitest hay JSDOM.
- **Test Harness ([`extension/test/setup.mjs`](extension/test/setup.mjs)):** Giả lập `chrome.storage.session`, `chrome.storage.local`, `chrome.storage.onChanged`, `chrome.runtime.onMessage`, `chrome.runtime.sendMessage` in-memory.
- **Độ phủ hiện tại (`72` file test `extension/test/*.test.mjs` & `17` bộ fixtures trong `extension/test/fixtures/`):**
  - Unit tests cho toàn bộ pure domain, parsers & view-models (`src/shared/`).
  - Integration tests với mock `fetch` & mock `chrome.*` cho Service Worker (bao gồm mutex, crash recovery, dual-origin isolation).
  - Mock DOM tests cho Popup UI và AntD Content Scripts.
  - Replay tests với JSON fixtures đã ẩn danh (loại bỏ hoàn toàn PII, BHYT/CCCD, SĐT và JWT thực tế).
  - Bundle integrity, bundle size budget & static security audit (zero `innerHTML`/`eval`, zero circular ESM imports).

---

## 📁 Cấu trúc thư mục

```text
VietDuc-extension-main/
├── extension/
│   ├── manifest.json              # Cấu hình MV3 (permissions, host_permissions, entrypoints)
│   ├── package.json               # Scripts: test (node --test), build (esbuild)
│   ├── scripts/
│   │   └── build.mjs              # esbuild pipeline + validateDistBundle()
│   ├── public/icons/              # Extension icons (16, 48, 128)
│   ├── src/
│   │   ├── shared/                # Pure ESM domain, constants, parsers, view-models (0 DOM/chrome.*)
│   │   ├── background/            # MV3 Service Worker, webRequest token capture, HIS API services
│   │   ├── content/               # Content loader, Shadow DOM modal, AntD v4 DOM automation
│   │   └── popup/                 # Popup UI (392x580 HTML/CSS/JS)
│   ├── test/
│   │   ├── setup.mjs              # Global chrome.* in-memory test stub
│   │   ├── fixtures/              # Sanitized HIS JSON replay fixtures
│   │   └── *.test.mjs             # 64 test suites (unit, integration, E2E, static/bundle audit)
│   └── dist/                      # Production MV3 bundle (load thư mục này vào Chrome)
├── docs/                          # BRIEF-* và CHECKLIST-* QA cho từng phiên bản
└── plans/                         # Kế hoạch triển khai theo từng phase (v5.0 → v5.13)
```

---

## 🚀 Cài đặt, Build & Kiểm thử

### Yêu cầu
- **Node.js `>= 20.0.0`** (với `npm`)
- **Google Chrome `>= 112`**

### 1. Cài đặt devDependencies & chạy toàn bộ test
```bash
npm --prefix extension install
npm --prefix extension test
```

### 2. Build bản production (`extension/dist/`)
```bash
npm --prefix extension run build
```
Lệnh này sẽ đóng gói mã nguồn vào `extension/dist/` và chạy `validateDistBundle()` để xác nhận hợp lệ với MV3 CSP.

### 3. Nạp Extension vào Chrome (Load Unpacked)
1. Mở `chrome://extensions/` và bật **Developer mode** (Chế độ dành cho nhà phát triển).
2. Chọn **Load unpacked** (Tải tiện ích đã giải nén) và trỏ trực tiếp vào thư mục **`extension/dist/`** (không trỏ nhầm vào bản sao ở thư mục khác).
3. Kiểm tra mục **Site access** của extension có đủ 4 origin:
   - `http://10.212.1.100:2320/*`
   - `http://10.212.1.100:2301/*`
   - `https://his.vduh.org/*`
   - `https://api-his.vduh.org/*`
4. Mở hoặc tải lại (`F5`) trang HIS để extension tự bắt Bearer token khi có API request.

---

## 🔒 Bảo mật & Nguyên tắc kỹ thuật

- **Zero `innerHTML` / `eval` / `new Function`:** Mọi cập nhật UI đều dùng `textContent` / DOM API an toàn, tuân thủ MV3 CSP.
- **Least-Privilege Permissions & Dual-Origin Isolation:** Chỉ cấp quyền vừa đủ và tách biệt hoàn toàn token + cache giữa LAN (`10.212.1.100:2301`) và External (`api-his.vduh.org`).
- **Zero Circular Imports & Pure Domain Separation:** Không có vòng lặp import trong `background/` hay `shared/`; mọi module trong `src/shared/` đều chạy độc lập không cần trình duyệt.
- **PII Hygiene:** Mọi fixture kiểm thử trong `extension/test/fixtures/` đều đã loại bỏ hoàn toàn thông tin cá nhân, mã BHYT/CCCD, số điện thoại và JWT thực tế.

---

## 📚 Tài liệu & Lộ trình

- Tài liệu thiết kế (Briefs) & Checklist kiểm thử thủ công: [`docs/`](./docs/)
- Kế hoạch triển khai theo từng giai đoạn: [`plans/`](./plans/)
  - `v5.12` (Completed): Gán ký 2 cấp `P478` & `Gán kí thủ trưởng` (`P036`, `P060`) — [`plans/261209-0925-v512-p478-two-level-signing/`](./plans/261209-0925-v512-p478-two-level-signing/)
  - `v5.13` (Pending Review): Auto điền & gán ký `Mục A [HC]` (`P123`) — [`plans/261210-1935-v513-muc-a-auto-fill-and-sign/`](./plans/261210-1935-v513-muc-a-auto-fill-and-sign/)
