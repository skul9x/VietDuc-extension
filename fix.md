# Kế Hoạch Phân Loại & Xử Lý Hiệu Năng (`fix.md`)

**Dự án:** HIS Surgery & Diagnosis Quick-View (`extension/`, Chrome Manifest V3, mốc `v5.14`)  
**Nguồn tổng hợp:** [docs/performance-audit/](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/docs/performance-audit/EXECUTIVE_SUMMARY.md) (35 hạng mục: `PERF-001` → `PERF-035`)  
**Ngày lập:** 2026-12-14  

---

## 1. Nguyên tắc phân loại lại so với báo cáo Audit gốc

Báo cáo gốc trong `docs/performance-audit/` phân tích đúng mã nguồn thực tế, nhưng một số nhãn mức độ ưu tiên cần điều chỉnh lại theo **tác động thực tế tới bác sĩ/người dùng và độ an toàn hệ thống**:

1. **Ưu tiên Nhóm 1 (Sửa ngay):** Đưa các lỗi gây **treo giao diện, mất dữ liệu nháp, lỗi logic, đứt kết nối khi Back/Forward, tràn quota/rò cache sau restart, hoặc giật/lag UX thấy rõ** lên xử lý trước.
2. **Hạ các micro-optimization xuống Nhóm 3:** `PERF-010` (~1.65 ms cho cả batch 100 bệnh nhân), `PERF-011` (~8.7 µs/lần decode JWT) và `PERF-012` (~0.5 µs/lần parse URL) tuy có tỷ lệ tăng tốc microbenchmark cao nhưng thời gian gốc cực nhỏ, người dùng không cảm nhận được.
3. **Đính chính kỹ thuật ở `PERF-002`:** Báo cáo gốc gợi ý bỏ `import ... from "../shared/ui-helpers.js"` riêng trong `extension/src/background/muc-a-service.js` (`L10`) để tránh kéo `ui-helpers.js` (60.87 KB) vào Service Worker. Thực tế cả 5 file `*-domain.js` (`cover-sheet-domain.js`, `consultation-domain.js`, `muc-a-domain.js`, `preop-domain.js`, `referral-domain.js`) đều đang import `ui-helpers.js`, nên bỏ riêng ở `muc-a-service.js` **không** làm giảm kích thước bundle SW.

### Tóm tắt nhanh theo nhóm

| Nhóm | Mức độ | Số lượng | Danh sách mã |
|---|---|---:|---|
| 🔴 **Nhóm 1: Nên sửa ngay** | Khẩn cấp / Ảnh hưởng trực tiếp | **11 mục** *(10 mục + phần bug của `PERF-016`)* | `PERF-003`, `PERF-005`, `PERF-006`, `PERF-007`, `PERF-008`, `PERF-009`, `PERF-016` *(bug NaN)*, `PERF-020`, `PERF-021`, `PERF-025`, `PERF-028` |
| 🟡 **Nhóm 2: Sửa trong tương lai gần** | Hiệu quả rõ rệt / Cần test kỹ | **11 mục** | `PERF-001`, `PERF-004`, `PERF-013`, `PERF-014`, `PERF-015`, `PERF-017`, `PERF-018`, `PERF-019`, `PERF-022`, `PERF-023`, `PERF-026` |
| 🟢 **Nhóm 3: Sửa khi dự án ổn ổn** | Micro-optimization & Refactor dài hạn | **13 mục** *(12 mục + phần sort của `PERF-016`)* | `PERF-002`, `PERF-010`, `PERF-011`, `PERF-012`, `PERF-016` *(sort O(N))*, `PERF-024`, `PERF-027`, `PERF-029`, `PERF-030`, `PERF-031`, `PERF-032`, `PERF-033`, `PERF-034` |
| ⚪ **Không cần sửa / Giữ nguyên** | Kiến trúc đúng hoặc chi phí không đáng kể | **1 mục** | `PERF-035` |

---

## 🔴 Nhóm 1: Nên sửa ngay
*(Các lỗi thật, chống mất dữ liệu, chống treo/tràn quota và sửa lỗi UX thấy rõ khi sử dụng)*

| Mã | Vấn đề | File chính | Lý do cần sửa ngay | Mức rủi ro |
|---|---|---|---|---|
| **`PERF-005`** | Tab 1 chạy thừa RPC/storage của Tab 2 + **lỗi bấm nhanh sang Tab 2 bị mất hydration** | `extension/src/popup/popup.js` (`L871-895`, `L4009-4011`, `L4207-4247`) | `startupComplete = true` đang đặt *sau* `await Promise.allSettled(tab1Tasks)` (`L4246`), khiến bấm sớm sang Tab 2 bị `if (!startupComplete) return` bỏ qua; ngoài ra Tab 1 còn gọi thừa `GET_P205_L2_QUEUE_STATE` và `MUC_A_DRAFTS`. | **Thấp** |
| **`PERF-009`** | `GET_PATIENT_ADDRESS` bị xếp hàng sau 4 RPC ở Tab 2 | `extension/src/popup/popup.js` (`L4170-4237`) | Thẻ địa chỉ nằm trên cùng nhưng phải chờ cả 4 RPC không liên quan xong mới chạy (`L4233-4236`), trễ hẳn 1 RTT wave. Đưa vào `tab2Tasks` chạy song song là xong. | **Thấp** |
| **`PERF-028`** | `flushMucADraftSave()` gọi `storage.get` trước `storage.set` + thiếu guard `cleanedUp` sau `GET_AUTH_STATUS` | `extension/src/popup/popup.js` (`L1816-1883`, `L3959-3994`) | Đóng popup nhanh (<400 ms sau khi gõ Mục A) dễ bị Chrome hủy context trước khi callback `storage.get` chạy → **mất nháp**; thiếu `if (cleanedUp)` sau `GET_AUTH_STATUS` (`L3977`) gây bắn RPC mồ côi. | **Thấp** |
| **`PERF-007`** | `storage.set` không có `try/catch` + **401/403 sau SW restart không xóa được cache** + cache raw quá nặng | `extension/src/background/session-catalog-cache.js` (`L174`, `L206-236`), `cover-sheet-service.js`, `preop-service.js`, `his-api-service.js` | Tràn quota 10 MB `storage.session` sẽ làm văng lỗi cả luồng ký; `originKeysByStorage` chỉ ở RAM nên sau khi SW ngủ dậy, đăng xuất/401 không xóa được `hisPermCatalog::*` và `hisReceptionCounter::*`. Cần lọc tối giản trường trước khi lưu. | **Thấp** |
| **`PERF-008`** | `hisPreopPipeline::*` phình vô hạn trong `storage.session` + `preopStorageMutexes` lock toàn cục | `extension/src/background/preop-service.js` (`L81`, `L304-393`) | Chạy nhiều bệnh nhân liên tục trong ca trực sẽ làm phình `storage.session` mãi mãi (không TTL/cap); lock theo singleton `storage` thay vì `(storage, key)` làm chậm 5.4× khi thao tác nhiều bệnh nhân song song. | **Thấp** |
| **`PERF-003`** | Vòng polling 25 ms dropdown AntD gọi `getComputedStyle()` từng option + lặp NFD/DOM + vẫn poll 1800 ms trên select `readOnly` | `extension/src/content/antd-dom-helpers.js` (`L574-597`, `L619-720`, `L863-898`) | Mỗi lần không khớp option có thể gọi tới ~1,440 lần `getComputedStyle()`, lặp `querySelector` + `.normalize("NFD")`, và tiếp tục chờ nhiều query dù `readOnly` → làm đơ/chậm autofill nhiều giây. | **Thấp** |
| **`PERF-006`** | `renderP205L2QueueList()` xóa & dựng lại toàn bộ ≤100 dòng + 100 listener mỗi nhịp batch | `extension/src/popup/popup.js` (`L1474-1564`, `L3881-3906`), `ui-helpers.js` (`L1685`) | Gây giật UI, **mất vị trí scroll và mất focus nút** khi đang xem tiến độ ký hàng loạt P205, kể cả khi Tab 2 đang ẩn. Cần chuyển sang event delegation + chỉ cập nhật phần thay đổi. | **Thấp** |
| **`PERF-020`** | Consultation Phase B thiếu kiểm tra modal còn mở sau hộp thoại xung đột + lỗi ghi đè `pollIntervalMs` + rò observer | `extension/src/content/consultation-autofill-engine.js` (`L360-570`, `L882-891`, `L916-1099`) | Nếu người dùng đóng modal lúc đang hiện hộp thoại xung đột, Phase B vẫn chạy qua 5 select và **treo tới ~10.5 giây**; `pollIntervalMs: 25` ghi đè nhầm chu kỳ swap 150 ms; `checkMounted()` ném lỗi sẽ rò observer. | **Thấp** |
| **`PERF-021`** | `pagehide` gỡ listener vĩnh viễn không kiểm tra `event.persisted` (bfcache) | `extension/src/content/content-main.js` (`L750-775`) | Khi bấm Back/Forward trên Chrome (bfcache khôi phục trang HIS), content script đã tự hủy listener → bấm nút autofill trên Popup bị lỗi `"Receiving end does not exist"` cho tới khi F5. | **Thấp** |
| **`PERF-016`** *(bug logic)* | Lỗi `(-Infinity) - (-Infinity) === NaN` bỏ qua tie-breaker theo `id` | `extension/src/shared/consultation-domain.js` (`L900-934`) | Trong `sortConsultationsLatestFirst()`, khi 2 biên bản cùng thiếu `thoiGianThucHien`, phép trừ ra `NaN` (`NaN !== 0` là `true`) khiến bỏ qua nhánh `Number(b.id) - Number(a.id)`, chọn sai biên bản mới nhất. | **Thấp** |
| **`PERF-025`** | `fetchWithTimeout()` tắt timer trước khi đọc body `res.json()`/`res.text()` + progress broadcast `await` đồng bộ | `extension/src/background/his-api-service.js` (`L323-338`), `muc-a-service.js`, `preop-service.js` | Mạng bệnh viện chập chờn làm đứt giữa chừng khi đọc body (như danh mục nhân viên ~240 KB) có thể **treo kẹt vĩnh viễn** `inFlightByStorage`. Đồng thời chuyển 5 lần `broadcastMucAProgress` / `broadcastPreopPipelineUpdate` sang fire-and-forget. | **Thấp** |

---

## 🟡 Nhóm 2: Sửa trong tương lai gần
*(Tăng tốc độ đáng kể, tối ưu tải trang/bundle/bộ nhớ; cần test kỹ hơn trên HIS thật và 2 origin)*

| Mã | Vấn đề & Hướng xử lý | File chính | Lợi ích kỳ vọng | Lưu ý / Mức rủi ro |
|---|---|---|---|---|
| **`PERF-001`** *(Ưu tiên #1 nhóm 2)* | **Giảm Network RTT Waterfalls & HTTP thừa:** chạy `Promise.all` cho các lệnh đọc độc lập (`loadDischargeSettings`, `KCV 2202`, `to-bia`/`phieu-in`, `fetchStaffDirectory` với `noiTruRes`, `nb-dv-thuoc` với `kho-thiet-lap`, `nb-dv-suat-an` với `dm-dv-ky-thuat`), truy vấn `201` trước cho Mục A, bỏ fetch trùng `noi-tru` & `nb-bien-ban-hoi-chan`, kiểm tra backend HIS trước khi bỏ `GET /ton-tai-to-dieu-tri`. | `cover-sheet-service.js`, `referral-service.js`, `muc-a-service.js`, `consultation-service.js`, `preop-service.js` | **Tiết kiệm 2–4 RTT waves (~20–35% thời gian chờ)** trên các luồng ký lâm sàng. | **Trung bình** — Phải giữ nguyên thứ tự ghi lên HIS và kiểm chứng `GET /ton-tai-to-dieu-tri` không có side effect. |
| **`PERF-004`** | Chuyển `buildLabelIndex()` và `hasAnyConsultationMarker()` sang duyệt **bottom-up $O(N)$** giới hạn 200 ký tự thay vì đọc `.textContent` top-down; short-circuit `countMatchedMarkers` khi đủ ngưỡng. | `antd-dom-helpers.js` (`L214-302`), `consultation-modal-locator.js` (`L74-161`) | Tránh khuếch đại `5.51×` `.textContent` trên cây DOM lớn của AntD khi tìm modal/nhãn. | **Thấp** — Phải giữ tương thích mock DOM chỉ có `.textContent` trong unit test. |
| **`PERF-019`** | Dùng `isFastElementHidden()` trong `isModalStillOpen()` (bỏ 14 lần `getComputedStyle()` xen kẽ khi ghi field) và chặn quét lại modal cho field đã xác định không có (`inspection.fieldStates`). | `discharge-autofill-engine.js` (`L39-48`, `L462-464`), `discharge-modal-locator.js` | Bỏ 14 style recalc xen kẽ và tối đa 6 lần quét thừa toàn modal khi thiếu field. | **Thấp** |
| **`PERF-018`** | Đưa `loadDischargeSettings()`, `observeDischargeSettings()` và import `discharge-domain.js` (khởi tạo `Intl.DateTimeFormat` ở top-level) vào lazy trigger trong `content-main.js`. | `content-main.js` (`L1-16`, `L257-271`) | Giảm **~60–75% thời gian khởi tạo** mỗi tab HIS rảnh và loại bỏ `storage.onChanged` đánh thức hàng loạt tab HIS đang mở. | **Thấp** |
| **`PERF-022`** | Chuyển 4 hàm thuần sang `ui-helpers.js` để gỡ `discharge-domain.js` + `his-parser.js` khỏi `popup.js` (**-21.82 KB**, từ 8 → 6 static modules); chỉ render 5 `<select>` Settings khi mở Settings và giới hạn `maxOptions` cả khi tìm kiếm từ khóa ngắn. | `popup.js` (`L19-24`, `L377-498`, `L2094`, `L3858`), `discharge-settings.js` | Thoát sát trần 260 KB của Popup, bỏ 1,250 `<option>` DOM thừa khi chưa mở Settings và tránh giật khi gõ 1–2 ký tự tìm nhân viên. | **Thấp** |
| **`PERF-023`** | Chống ghi thừa toàn bộ blob ~20.3 KB `hisMucADrafts` khi nháp không đổi hoặc chưa có bản ghi lưu; sắp xếp lại thứ tự khởi tạo để bỏ 4 lần `syncCoverSheetUI()` trùng khi mở Popup. | `popup.js` (`L991-1075`, `L1816-1904`, `L2784`, `L3858-4007`) | Giảm ghi đĩa LevelDB thừa và giảm DOM writes lúc mở Popup. | **Thấp** |
| **`PERF-017`** | Tách pure helper autofill hội chẩn khỏi re-export P205 / `cover-sheet-domain.js` để Content Script không tải thừa **~97.64 KB** (`cover-sheet-domain.js` + `ui-helpers.js`). | `consultation-autofill-engine.js`, `consultation-domain.js` (`L13-25`) | Giảm **~43% dung lượng JS** tải lười khi bấm điền hội chẩn. | **Thấp–Trung bình** — Phải giữ nguyên invariant kiểm tra `===` trên `consultation-domain.js` của `v514-phase-04`. |
| **`PERF-026`** | Không gọi `storage.remove` trước `storage.set` khi cache hết TTL (-50% IPC ghi); gộp `clearBearerToken()` khi nhiều API cùng trả 401; rà soát xem HTTP 403 trên HIS có cần xóa token như 401 không. | `session-catalog-cache.js` (`L142-176`), `his-api-service.js` (`L233-264`) | Giảm một nửa IPC ghi khi làm mới cache 15 phút và tránh bão `storage.remove` lúc hết phiên. | **Thấp** |
| **`PERF-013`** | Truyền `{ bearerToken, signer }` đã xác thực xuống các helper nội bộ trong `consultation-service.js` (bỏ 1–2 IPC `storage.session.get` thừa/RPC); cân nhắc cache đọc trong `readBearerToken()` nếu không phá mock storage của test. | `his-api-service.js` (`L140-163`), `consultation-service.js` | Giảm IPC `storage.session.get` và giải mã JWT lặp lại trong luồng hội chẩn. | **Thấp** *(truyền param)* / **Trung bình** *(cache `readBearerToken`)* |
| **`PERF-014` & `PERF-015`** | Thêm tùy chọn `{ cloneInput = false }` / bỏ `structuredClone` cho giá trị nguyên thủy trong P478, Mục B, Mục A, P088; gộp 5 vòng quét `phieuInPayload.data` + bỏ clone kép trong `referral-domain.js`. | `cover-sheet-domain.js`, `muc-a-domain.js`, `preop-domain.js`, `referral-domain.js` | Giảm 40–65% cấp phát object/clone thừa trước `JSON.stringify()` với hồ sơ bệnh án lớn. | **Thấp** |

---

## 🟢 Nhóm 3: Sửa khi nào dự án ổn ổn / bảo trì dài hạn
*(Micro-optimization mức µs–ms, refactor vệ sinh module & dọn code thừa — ROI thấp, chưa gấp)*

- **`PERF-010`, `PERF-011`, `PERF-012` (Micro-optimizations CPU mức µs/ms):**
  - `PERF-010` (`consultation-domain.js`, `consultation-service.js`): Build `Map` (`byId`, `byCode`) 1 lần trước vòng lặp `runP205L2BatchSign` thay vì lọc tuyến tính trong `resolveP205Level2Signer()` (~1.65 ms cho cả batch 100 bệnh nhân).
  - `PERF-011` (`jwt-decoder.js`): Hoist `TextDecoder`, thay `Uint8Array.from` bằng vòng `for` `charCodeAt`, và cache tối đa 4 token đã decode (~8.7 µs/op → ~1.7 µs/op; chú ý vẫn tính `isExpired` động theo `nowMs`).
  - `PERF-012` (`url-parser.js`, `content-main.js`): Thêm `ORIGIN_PAIR_BY_ORIGIN` `Map` + kiểm tra prefix trước khi gọi `new URL()` (~0.5 µs/op; giữ nguyên kiểm tra userinfo `@` và boundary domain để không hở bảo mật).
- **`PERF-002` & `PERF-027` (Tách primitive dùng chung & phá vòng lặp import SW):**
  - Gom các hàm trùng lặp (`parsePositiveInteger` 8 bản, `normalizeOptionalText` 7 bản, `parseTimestampMs` 5 bản, `isValidCalendarYmd` 5 bản, `UNSAFE_OBJECT_KEYS` 4 bản, `isPlainObject`/`cloneJsonSafe` 3 bản...) vào `extension/src/shared/domain-primitives.js` (giữ `ui-helpers.js` độc lập theo rule `v510`).
  - Tách `token-store.js` khỏi `his-api-service.js` để bỏ 5 vòng lặp ESM import trong `background/`.
  - *Lưu ý:* Như đã đính chính ở Mục 1, bỏ riêng import `ui-helpers.js` trong `muc-a-service.js` không giảm bundle SW; chỉ cân nhắc tách dynamic `import()` cho SW (cần nới `validateDistBundle` ở `build.mjs`) nếu đo Chrome DevTools thật thấy SW cold-start > 50 ms.
- **`PERF-016` *(phần tối ưu sort)*:** Đổi `.map().sort()[0]` sang 1 vòng max-scan $O(N)$ trong `selectLatestSurgeryReport` (`his-parser.js`), `selectLatestSoPhieuEntry` (`cover-sheet-domain.js`), `selectReferralForm` / `selectLatestReferralRecord` (`referral-domain.js`).
- **`PERF-024`:** Gộp 3–4 vòng `.find()` trong `resolveConsultationStaff()` (`consultation-domain.js`, ~29.6 µs) thành 1 vòng `for` và build `metadataCatalog` kiểu lazy trong `resolvePreopDiagnosis()` (`preop-domain.js`).
- **`PERF-029`:** Bỏ lần gọi thừa `sanitizeP205L2Queue` trước khi pop/upsert trong `executeRunP205L2BatchSign` (`consultation-service.js:L1816`) và bỏ sort lại khi xóa item trong `removeP205L2QueueItem` (`ui-helpers.js`).
- **`PERF-030`:** Thu hẹp `DEMOGRAPHICS_HEADER_SELECTOR` (thay `[class*="header"]`) và thoát sớm `collectVisibleBannerSegments(doc.body)` khi đã đủ tuổi & giới tính (`consultation-autofill-engine.js`).
- **`PERF-031`:** Chỉ bắn synthetic `focusout` trong `blurElement()` khi chưa blur thật, bỏ `selectAllContentEditable` thừa (`discharge-autofill-engine.js:L153`), đổi `queryAllSafe().length > 0` sang `querySelector() !== null`.
- **`PERF-032`:** Dùng `indexOf` cắt `<duLieuKy>` không `.trim()` toàn chuỗi XML trong `parseSurgeryXmlPayload()` (`his-parser.js`, tiết kiệm ~8 µs trên XML 200 KB).
- **`PERF-033`:** Gộp 3 listener `storage.onChanged` & 2 listener `runtime.onMessage` trong `popup.js`; thêm hàng đợi ghi cho `updateDischargeSettings()` (`discharge-settings.js`); dọn code/CSS chết (`SAVE_DEBOUNCE_MS`, `coverSheetEditorUrl`, 17 selector `[hidden]`, `.referral-section-subtle`, `.status-loading`).
- **`PERF-034`:** Thêm `mode` vào key của `runWithFourFormLock` (`${apiOrigin}::${mode}::${patientId}` ở `referral-service.js:L1138`), bỏ prop thừa `preopInFlightMap` ở `getPreopPipelineState`.

---

## ⚪ Không cần sửa / Giữ nguyên (`PERF-035`)

Các cơ chế dưới đây là **chủ đích đúng kỹ thuật** hoặc có chi phí gần bằng 0 — **không đụng vào**:
1. **`extraHeaders` trong `webRequest.onSendHeaders`** (`service-worker.js:L15-16`): Bắt buộc trong MV3 để đọc header `Authorization`; bộ lọc URL đã gọn.
2. **`res.text()` + `JSON.parse()` trong `requestHisApi()`** (`cover-sheet-service.js:L295-319`): Bắt buộc vì API `POST /trinh-ky` của HIS trả `200 OK` body rỗng.
3. **Shadow DOM của `discharge-conflict-modal.js`** (`< 0.3 ms`, chỉ mount khi có xung đột và gỡ sạch 3 `keydown` listener khi đóng).
4. **Cơ chế khóa tuần tự `navigator.locks` + lưu checkpoint từng item của P205 L2 batch** (`consultation-service.js`): Đảm bảo chống mất trạng thái khi SW crash, quan trọng hơn chút overhead ghi storage.
5. **CSS của `popup.css`** (zero `@keyframes`, zero `transition`, không hiệu ứng nặng) và các hằng số chết nhỏ (`PATIENT_ROUTE_REGEX`, `INTEGER_STRING_REGEX`) / vị trí `clipboard.js` (chỉ dọn tiện tay khi bảo trì).

---

## Điều kiện tiên quyết & Cổng kiểm thử khi triển khai sửa

Trước và sau mỗi đợt sửa, cần đảm bảo:
1. **Cài `esbuild` để chạy đủ 100% test & build:** Hiện tại `npm --prefix extension test` đang đạt `376/381` (5 suite `dist` lỗi chỉ vì thiếu `extension/node_modules/esbuild`). Chạy `npm --prefix extension ci` (hoặc cài `esbuild`) rồi xác minh:
   - `npm --prefix extension run build` (`validateDistBundle()` pass 100%).
   - `npm --prefix extension test` đạt **381/381 pass, 0 fail, 0 skipped**.
2. **Giữ nguyên các ràng buộc kiến trúc (Hard Invariants):**
   - `popup.js`: tĩnh `<= 8` modules (mục tiêu `<= 6` sau Nhóm 2) và `< 260 KB` raw; **không** dùng `classList`, **không** dùng `innerHTML` ngoài `discharge-autofill-engine.js`.
   - `extension/src/shared/*.js`: tuyệt đối không dùng `window`, `document`, `chrome.*`.
   - Content script trên trang HIS rảnh: **0 DOM nổi**, **0 timer/observer** thừa.
   - `extension/manifest.json`: giữ nguyên 4 quyền tối thiểu (`activeTab`, `storage`, `webRequest`, `clipboardWrite`) và đúng 4 host origins.
