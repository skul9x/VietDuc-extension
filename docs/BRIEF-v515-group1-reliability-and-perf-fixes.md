# 💡 BRIEF: Sửa Lỗi Độ Tin Cậy & Tối Ưu Nhóm 1 (v5.15 — Wave 1A & 1B)

**Ngày tạo:** 2026-12-14  
**Trạng thái:** Confirmed — Ready for `/plan`  
**Dự án:** HIS Surgery & Diagnosis Quick-View (`extension/`, Chrome Manifest V3, `v5.14` → `v5.15`)  
**Nguồn đầu vào:** [fix.md](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/fix.md) (Nhóm 1 — 11 mục), [docs/performance-audit/](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/docs/performance-audit/EXECUTIVE_SUMMARY.md), và nghiên cứu trực tuyến Chrome Developers (MV3 / `chrome.storage` / `bfcache`), web.dev, MDN (`AbortController`, `navigator.locks`), cùng Node.js `node:test`.

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

Tổng hợp 11 hạng mục thuộc **Nhóm 1 (Sửa ngay)** trong `fix.md` đang gây 4 nhóm rủi ro trực tiếp cho trải nghiệm bác sĩ và độ ổn định extension:

1. **Popup startup, mất hydration & mất nháp (`PERF-005`, `PERF-006`, `PERF-009`, `PERF-028`):**
   - Tab 1 (`discharge`) gọi thừa RPC `GET_P205_L2_QUEUE_STATE` và đọc `MUC_A_DRAFTS` của Tab 2 đang ẩn; đặt `startupComplete = true` **sau** `await Promise.allSettled(tab1Tasks)` làm rơi sự kiện hydration khi người dùng bấm nhanh sang Tab 2.
   - `GET_PATIENT_ADDRESS` bị xếp hàng chờ sau 4 RPC khác trên Tab 2, làm thẻ địa chỉ trên cùng hiển thị trễ thêm 1 RTT wave.
   - `renderP205L2QueueList()` phá hủy và tạo lại toàn bộ ≤100 dòng (~800 DOM nodes + 100 click closure) mỗi nhịp `storage.onChanged` của batch P205 — gây giật UI, mất scroll và mất focus nút, kể cả khi Tab 2 đang ẩn.
   - `flushMucADraftSave()` `await storage.get([MUC_A_DRAFTS])` trước khi `storage.set`, khiến thao tác đóng popup trong vòng `<400 ms` sau khi gõ Mục A dễ bị Chrome hủy context trước khi kịp ghi; `initPopupApp()` còn thiếu guard `if (cleanedUp)` ngay sau `GET_AUTH_STATUS`.
2. **Độ bền Service Worker, 401 eviction, quota & treo mạng (`PERF-007`, `PERF-008`, `PERF-025`):**
   - `session-catalog-cache.js` không bọc `try/catch` quanh `storage.set` (nguy cơ `QUOTA_BYTES` làm sập thao tác ký), lưu nguyên payload quyền ký/quầy tiếp đón chưa lọc trường, và `evictOriginCatalogCaches()` chỉ dựa vào RAM `originKeysByStorage` nên 401/403 sau SW restart bỏ sót cache `hisPermCatalog::*` & `hisReceptionCounter::*`.
   - `hisPreopPipeline::*` ghi vào `chrome.storage.session` không có TTL/giới hạn số lượng, và `preopStorageMutexes` lock toàn cục theo singleton `storage` gây nghẽn `5.4×` khi thao tác nhiều bệnh nhân song song.
   - `fetchWithTimeout()` trong `his-api-service.js` tắt timer ngay khi nhận response header trước khi đọc body `res.json()` / `res.text()`, có nguy cơ treo vĩnh viễn `inFlightByStorage` trên mạng bệnh viện chập chờn; các hàm broadcast tiến độ vẫn đang `await` đồng bộ trên critical path.
3. **Content Script DOM polling, treo modal & `bfcache` (`PERF-003`, `PERF-020`, `PERF-021`):**
   - `getVisibleVirtualOptions()` gọi `win.getComputedStyle(opt)` cho từng option mỗi 25 ms, `matchSelectOption()` lặp `querySelector` + `.normalize("NFD")`, và `resolveOptionAcrossQueries()` tiếp tục chờ 1800 ms qua nhiều query ngay cả khi `searchInput.readOnly` / `disabled`.
   - Consultation Phase B không kiểm tra `activeContainer.isConnected` / visibility sau hộp thoại xung đột (nguy cơ treo ~10.5 giây nếu đóng modal giữa chừng), để `pollIntervalMs: 25` ghi đè nhầm chu kỳ swap polling 150 ms, và dễ rò `MutationObserver` nếu `checkMounted()` ném lỗi.
   - `content-main.js` xử lý `pagehide` bằng cách gỡ listener vĩnh viễn không kiểm tra `event.persisted`, làm đứt cầu nối `runtime.onMessage` khi người dùng bấm Back/Forward (`bfcache`) quay lại trang HIS.
4. **Bug logic sắp xếp biên bản (`PERF-016` — phần bug `NaN`):**
   - `sortConsultationsLatestFirst()` trong `consultation-domain.js` dùng `parseSortTimestampMs(b) - parseSortTimestampMs(a)`: khi 2 biên bản cùng thiếu `thoiGianThucHien`, phép tính `(-Infinity) - (-Infinity)` ra `NaN` (`NaN !== 0` là `true`), bỏ qua nhánh tie-breaker `Number(b.id) - Number(a.id)`.

---

## 2. QUYẾT ĐỊNH THIẾT KẾ ĐÃ CHỐT

1. **Chia làm 2 đợt triển khai (Phương án A — Recommended):**
   - **Đợt 1A (Popup + Shared Domain):** `PERF-005`, `PERF-006`, `PERF-009`, `PERF-016` *(bug `NaN`)*, `PERF-028`.
   - **Đợt 1B (Service Worker + Content Script):** `PERF-003`, `PERF-007`, `PERF-008`, `PERF-020`, `PERF-021`, `PERF-025`.
2. **Lazy Tab 2 hoàn toàn (`PERF-005`):**
   - Khi Popup mở mặc định ở Tab 1 (`discharge`), **không** gọi `GET_P205_L2_QUEUE_STATE` và **không** đọc `MUC_A_DRAFTS`.
   - Chỉ hydrate hàng đợi P205 L2 và nháp Mục A khi Tab 2 (`consultation`) được kích hoạt (khi khởi tạo ở route Hội chẩn hoặc khi user bấm chuyển sang Tab 2).
3. **Lưu nháp Mục A bản nhẹ (`PERF-028`):**
   - Giữ bản cache `mucADraftsMap` trên RAM trong Popup (đồng bộ lúc hydrate và khi nhận `chrome.storage.onChanged`).
   - Khi `visibilitychange` (`hidden`) hoặc `pagehide` kích hoạt, dispatch `chrome.storage.local.set(...)` **đồng bộ ngay trong cùng tick** (`0` `await` trước lệnh `set`), không thêm message relay sang Service Worker.

---

## 3. PHẠM VI TỪNG ĐỢT (MVP & DELIVERABLES)

### Đợt 1A — Popup & Shared Domain
| Mã | Việc cần làm | File chính | Kết quả đạt được |
|---|---|---|---|
| **`PERF-005`** | Chuyển `startupComplete = true` lên trước `await Promise.allSettled(tab1Tasks)`; thêm cờ lazy `p205QueueLazyLoaded` / `mucADraftLazyLoaded` để chỉ hydrate khi Tab 2 active | `extension/src/popup/popup.js` | Bấm nhanh sang Tab 2 luôn hydrate đủ; Tab 1 không gọi thừa RPC/storage Tab 2 |
| **`PERF-009`** | Đưa `hydrateBackgroundPatientAddress()` vào `tab2Tasks` (`Promise.allSettled`) thay vì chờ sau `tab2Tasks` | `extension/src/popup/popup.js` | Thẻ địa chỉ trên cùng Tab 2 tải nhanh hơn 1 RTT wave |
| **`PERF-028`** | Cache `mucADraftsMap` trên RAM để `flushMucADraftSave()` gọi `storage.set` ngay (0 `await` trước `set`); thêm `if (cleanedUp) return ...` ngay sau `GET_AUTH_STATUS` | `extension/src/popup/popup.js` | Không mất nháp Mục A khi đóng popup nhanh <400 ms; không bắn RPC mồ côi |
| **`PERF-006`** | Thay 100 click closure bằng 1 delegated `click` listener trên `p205L2QueueListEl`; tách cập nhật header batch khỏi render danh sách; bỏ qua DOM render khi Tab 2 đang ẩn; dùng `replaceChildren(fragment)` | `extension/src/popup/popup.js`, `extension/src/shared/ui-helpers.js` | Không còn teardown 100 dòng mỗi tick batch; giữ nguyên scroll & focus |
| **`PERF-016`** *(bug)* | Thay phép trừ `bMs - aMs` trong `sortConsultationsLatestFirst()` bằng so sánh tường minh `if (bMs !== aMs) return bMs > aMs ? 1 : -1;` | `extension/src/shared/consultation-domain.js` | Sửa dứt điểm lỗi `NaN` bỏ qua tie-breaker `Number(b.id) - Number(a.id)` |

### Đợt 1B — Service Worker & Content Script
| Mã | Việc cần làm | File chính | Kết quả đạt được |
|---|---|---|---|
| **`PERF-007`** | Bọc `try/catch` quanh `storage.set` trong `session-catalog-cache.js`; lọc trường tối giản cho `dsQuyenKyId=3`/`2202` và `RECEPTION_COUNTER`; ở `clearBearerToken()` dùng `storage.getKeys?.()` fallback `Object.keys(await storage.get(null))` để xóa sạch key theo `apiOrigin` sau SW restart | `session-catalog-cache.js`, `cover-sheet-service.js`, `preop-service.js`, `his-api-service.js` | Chịu lỗi `QUOTA_BYTES` an toàn, giảm 50–70% dung lượng catalog cache, 100% xóa cache 401 sau SW restart |
| **`PERF-008`** | Đổi `preopStorageMutexes` sang khóa per `(storage, key)` có `tail.finally()` tự dọn + hỗ trợ `navigator.locks` khi khả dụng (giữ tương thích chữ ký `(storage, fn)` trong test cũ); cho phép pure read bỏ qua lock nếu không có write pending cho key đó; thêm TTL/LRU cap cho `hisPreopPipeline::*` và dọn lười khi ghi | `extension/src/background/preop-service.js`, `extension/src/shared/preop-domain.js` | Hết nghẽn `5.4×` giữa các bệnh nhân; `storage.session` không phình vô hạn |
| **`PERF-025`** | Giữ `AbortController` timer trong `fetchWithTimeout()` chạy xuyên suốt qua `res.json()` / `res.text()` đến `finally`; đổi `broadcastMucAProgress` & `broadcastPreopPipelineUpdate` sang fire-and-forget | `his-api-service.js`, `muc-a-service.js`, `preop-service.js` | Chống treo kẹt `inFlightByStorage` khi rớt mạng giữa stream; bỏ 5 `await` broadcast trên Mục A |
| **`PERF-003`** | Dùng `isFastElementHidden(opt)` trong `getVisibleVirtualOptions()`; cache `{ opt, label, lower, title: null, folded: null }` 1 lần/poll trong `matchSelectOption()`; thoát vòng query sau `idx === 0` nếu `!opened.searchInput \|\| readOnly \|\| disabled` | `extension/src/content/antd-dom-helpers.js` | Giảm >80% CPU polling khi miss; bỏ ~1,440 `getComputedStyle()` và chờ vô ích trên `readOnly` |
| **`PERF-020`** | Kiểm tra `activeContainer.isConnected && !isFastElementHidden(activeContainer)` ở đầu vòng Phase B sau conflict dialog; tách `swapPollIntervalMs` khỏi `pollIntervalMs`; bọc `try/catch` quanh `checkMounted()` và gắn lại observer khi container swap tách khỏi DOM | `extension/src/content/consultation-autofill-engine.js` | Chống treo ~10.5 s khi đóng modal lúc đang hỏi xung đột; không bị polling 25 ms sai chu kỳ hay rò observer |
| **`PERF-021`** | Chỉ đánh dấu `cleanedUp = true` và gỡ listener trên `pagehide` khi `!event?.persisted`; khi `event.persisted === true` chỉ abort tác vụ đang chạy / đóng modal xung đột và phục hồi sạch trên `pageshow` | `extension/src/content/content-main.js` | Giữ nguyên cầu nối Popup ↔ Content Script qua Back/Forward (`bfcache`) |

### Out of Scope trong v5.15
- Toàn bộ **Nhóm 2** (`PERF-001`, `PERF-004`, `PERF-013`–`PERF-015`, `PERF-017`–`PERF-019`, `PERF-022`, `PERF-023`, `PERF-026`), **Nhóm 3** (`PERF-002`, `PERF-010`–`PERF-012`, `PERF-016` phần sort $O(N)$, `PERF-024`, `PERF-027`, `PERF-029`–`PERF-034`), và **Nhóm giữ nguyên** (`PERF-035`).

---

## 4. CODING BEST PRACTICES (Áp dụng cho Wave 1A & 1B)

### 4.1. MV3 Service Worker & `chrome.storage`
- **Module-scope chỉ là cache phụ, không phải nguồn sự thật:** Service Worker bị Chrome tắt sau ~30 giây idle; mọi trạng thái quan trọng (`bearerToken`, cache key index, queue) phải khôi phục hoặc tự khám phá được từ `chrome.storage`.
- **Khám phá key tiết kiệm bộ nhớ (`PERF-007`):** Khi cần dọn sạch cache theo `apiOrigin` (như lúc 401), ưu tiên `await storage.getKeys?.()` (Chrome 130+, chỉ trả về mảng tên key, không kéo payload vào RAM) và fallback `Object.keys(await storage.get(null))` cho Chrome 112–129.
- **Chịu lỗi Quota & Rate Limit:** Mọi lệnh `storage.set()` mang tính chất cache write-through bắt buộc phải nằm trong `try/catch` để lỗi `QUOTA_BYTES` không làm sập luồng ký lâm sàng. Lưu ý `chrome.storage.local` có ngưỡng ~120 writes/phút — tránh ghi lặp vô ích.
- **Per-Key Mutex an toàn (`PERF-008`):** Kết hợp `navigator.locks.request(\`preop:${key}\`, ...)` (nếu môi trường hỗ trợ) cùng fallback Promise queue theo từng `(storage, key)` có `.finally()` tự xóa entry khi queue rỗng để không rò bộ nhớ và chạy được trong `node:test`. Tuyệt đối **không** giữ lock qua `fetch()`.
- **Kiểm soát vòng đời key động:** Các key sinh theo từng bệnh nhân trong `storage.session` (`hisPreopPipeline::*`) phải có TTL + giới hạn số lượng (LRU cap) và dọn lười ngay trong nhịp ghi.

### 4.2. Fetch Timeout & Async Message Channels
- **Timeout bao trọn Body Stream (`PERF-025`):** `AbortController` timer phải được giữ sống cho tới khi `res.json()` hoặc `res.text()` đọc xong body rồi mới `clearTimeout(timer)` trong `finally` (giữ mô hình `AbortController` + `setTimeout` đồng nhất với `requestHisApi` để tương thích hoàn toàn với mock `fetchImpl` và `t.mock.timers`).
- **Channel & Fire-and-Forget:** Mọi `chrome.runtime.onMessage` handler async luôn bọc `try/catch` trả object có cấu trúc và `return true` đồng bộ; các broadcast 1 chiều (`sendMessage` tiến độ) dùng `void Promise.resolve(...).catch(() => undefined)` để tránh `UnhandledPromiseRejection` khi Popup đang đóng.

### 4.3. DOM Performance, Event Delegation & Lifecycle Cleanup
- **Tránh Forced Reflow trong Polling (`PERF-003`):** Tuyệt đối không gọi `getComputedStyle()` trên từng option bên trong timer 25 ms khi container dropdown cha đã được xác minh hiển thị; đọc trước metadata option 1 lần mỗi lượt poll.
- **Event Delegation & `replaceChildren()` (`PERF-006`):** Gắn 1 listener duy nhất trên container cha (`event.target.closest("[data-consultation-id]")`); dùng `DocumentFragment` + `replaceChildren(fragment)` khi cần dựng lại DOM, và tách cập nhật status/badge khỏi render danh sách để bảo toàn scroll & focus.
- **Dọn `MutationObserver` & Kiểm tra `isConnected` (`PERF-020`):** Bọc `checkMounted()` trong `try/catch` để luôn `observer.disconnect()` trong `finally`/cleanup; sau mọi bước `await` dài (như conflict modal), kiểm tra `activeContainer.isConnected && !isFastElementHidden(activeContainer)` trước khi tiếp tục thao tác DOM.
- **Chuẩn `bfcache` (`PERF-021`):** Không dùng `unload`/`beforeunload`; trên `pagehide`, chỉ hủy cầu nối `runtime.onMessage` vĩnh viễn khi `!event?.persisted`, còn khi `event.persisted === true` chỉ dừng thao tác dở dang và đồng bộ lại trạng thái khi `pageshow` (`event.persisted === true`).

### 4.4. Defensive Coding & Testing với `node:test`
- **So sánh số an toàn (`PERF-016`):** Không dùng phép trừ `b - a` với giá trị có thể là `±Infinity` hoặc `NaN`; luôn viết so sánh tường minh `if (b !== a) return b > a ? 1 : -1;`.
- **Chuẩn viết test `node:test`:** Luôn `await` đầy đủ mọi promise (không để floating promise), cô lập trạng thái mock giữa các test case, dùng `t.mock.timers` (không destructure `setTimeout` ở top-level file nguồn để mock chặn được), và bổ sung test cho mọi nhánh lỗi thực tế:
  - Giả lập **SW restart** (xóa trạng thái RAM / tạo instance cache mới trên cùng mock `storage`) rồi kích hoạt 401 eviction (`PERF-007`).
  - Giả lập lỗi `QUOTA_BYTES` từ `storage.set` không làm hỏng kết quả nghiệp vụ (`PERF-007`).
  - Giả lập concurrent multi-patient Pre-op storage operations chứng minh không bị serialize chéo (`PERF-008`).
  - Giả lập `pagehide({ persisted: true })` → `pageshow({ persisted: true })` (`PERF-021`) và modal bị gỡ/ẩn sau conflict dialog (`PERF-020`).
  - Giả lập bấm Tab 2 trước khi Tab 1 RPCs xong (`PERF-005`) và flush nháp Mục A đồng bộ 0-`await` khi đóng popup (`PERF-028`).

---

## 5. RỦI RO, CỔNG KIỂM THỬ & TÁC ĐỘNG TEST CŨ

1. **Điều kiện tiên quyết:** Cài `esbuild` qua `npm --prefix extension ci` để khôi phục 5 suite `dist` đang fail (đạt `381/381` pass trước khi bắt đầu sửa code).
2. **Tác động tới bộ test hiện có (đã rà soát trước):**
   - [v514-phase-03-popup-p205-l2-queue-and-clinic-ui.test.mjs](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/test/v514-phase-03-popup-p205-l2-queue-and-clinic-ui.test.mjs) (`L550`, `L680`, `L752`, `L815`) hiện đang assert `GET_P205_L2_QUEUE_STATE` được gọi ngay lúc mở Popup (kể cả khi Tab 1 active hoặc chưa có auth) — cần cập nhật các test này theo thiết kế **lazy hoàn toàn khi sang Tab 2** (`PERF-005`).
   - [v513-phase-03-popup-muc-a-ui-and-drafts.test.mjs](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/test/v513-phase-03-popup-muc-a-ui-and-drafts.test.mjs) (`L792-960`) kiểm tra hydrate & flush `MUC_A_DRAFTS` — cần rà soát ngữ cảnh tab active khi mở popup và bổ sung test flush đồng bộ không `await storage.get`.
3. **Hard Invariants phải giữ nguyên 100%:**
   - `popup.js`: tĩnh `<= 8` modules, `< 260 KB` raw; 0 `classList`, 0 `innerHTML` ngoài `discharge-autofill-engine.js`.
   - `extension/src/shared/*.js`: 0 `window`, `document`, `chrome.*`.
   - Content script trên trang HIS rảnh: 0 DOM nổi, 0 timer/observer thừa.
   - `manifest.json`: giữ nguyên 4 permissions (`activeTab`, `storage`, `webRequest`, `clipboardWrite`) và đúng 4 host origins.
   - Sau mỗi đợt: `npm --prefix extension run build` (`validateDistBundle()`) và `npm --prefix extension test` đạt **100% pass, 0 fail, 0 skipped**.

---

## 6. BƯỚC TIẾP THEO

→ Chạy `/plan` để lập kế hoạch triển khai chi tiết cho **Đợt 1A (Popup + Shared Domain)** và **Đợt 1B (Service Worker + Content Script)**.
