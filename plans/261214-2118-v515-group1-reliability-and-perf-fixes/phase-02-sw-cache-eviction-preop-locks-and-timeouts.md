# Phase 02: Service Worker Cache Eviction, Pre-op Locks & Stream Timeouts

**Status:** ✅ Completed  
**Wave:** Wave 1B Part 1 (Service Worker)  
**Covers:** `PERF-007`, `PERF-008`, `PERF-025`

---

## 1. Objective

Harden MV3 Service Worker `chrome.storage.session` caching and Pre-op pipeline persistence against Service Worker cold restarts, 10 MB session storage quota failures, and cross-patient lock serialization, while ensuring HTTP timeouts cover complete response body reads and progress broadcasts never block critical clinical workflows.

---

## 2. Scope

**In Scope:**
- `extension/src/background/session-catalog-cache.js`: Fault-tolerant Tier-2 `storage.set` persistence and restart-resilient origin-scoped key discovery/eviction.
- `extension/src/background/his-api-service.js`: Full-origin 401/403 catalog eviction across SW restarts and full-body timeout enforcement in `fetchWithTimeout()`.
- `extension/src/background/cover-sheet-service.js`: Minimal field projection for cached permission catalogs (`dsQuyenKyId=3`, `dsQuyenKyId=2202`) preserving all fields required by downstream domain and service consumers.
- `extension/src/background/preop-service.js` (and `extension/src/shared/preop-domain.js` / `extension/src/shared/constants.js` if shared TTL/cap constants or projection helpers belong in `shared/`): Minimal field projection for cached reception counters (`dm-quay-tiep-don`), per-key self-cleaning Pre-op storage locking, non-blocking read fast-path when no write is pending for a key, bounded TTL/LRU lifecycle for `hisPreopPipeline::*` session keys, and non-blocking `broadcastPreopPipelineUpdate()`.
- `extension/src/background/muc-a-service.js`: Non-blocking `broadcastMucAProgress()`.
- `extension/test/v515-phase-02-sw-cache-eviction-preop-locks-and-timeouts.test.mjs`.

**Out of Scope:**
- Popup startup, draft fl
￼
￼
Chat Recap Request
￼
￼
￼Load older messages
Conversation Log
You said
[brainstorm](recipe;file:///home/skul9x/.gemini/config/global_workflows/brainstorm.md)
1h ago
￼
￼
Agent said
￼
Worked for 7s
💡 Chào anh! Mình bắt đầu phiên /brainstorm nhé.

Anh đang có ý tưởng gì? Kể cho em nghe đi:

Vấn đề cần giải quyết: Ý tưởng này giúp xử lý khó khăn nào?
Phạm vi: Anh muốn brainstorm tính năng mới cho HIS Surgery & Diagnosis Quick-View (sau mốc v5.14 / tối ưu trong ￼
￼
fix.md
), hay một sản phẩm/tool mới hoàn toàn?
Đối tượng sử dụng: Ai sẽ dùng chính? (bác sĩ, điều dưỡng, cá nhân anh, hay nhóm người dùng khác?)
(Lưu ý nhỏ: Dòng 1 của ￼
￼
brainstorm.md
 hiện bị dính một đoạn text lạ trước dấu --- của frontmatter — có thể anh lỡ gõ nhầm vào editor. Nếu anh cần dọn lại dòng đó cho sạch workflow thì báo em nhé.)

￼
￼
￼
￼
￼
1h ago
You said
[brainstorm](recipe;file:///home/skul9x/.gemini/config/global_workflows/brainstorm.md) t muốn sửa Nhóm 1. Search online to find the best practices
1h ago
￼
￼
Agent said
￼
Worked for 51s
💡 Brainstorm Nhóm 1 (11 mục trong ￼
￼
fix.md
) — Đối chiếu Best Practices Online (Chrome MV3 / web.dev / MDN)

Em đã tra cứu các chuẩn mới nhất từ Chrome Developers, web.dev và MDN cho 4 cụm kỹ thuật trong Nhóm 1. Dưới đây là hướng thiết kế chuẩn nhất, khớp với ràng buộc Chrome 112+, zero runtime dependencies, và khả năng chạy test bằng node:test của dự án:

1. Cụm Popup: Startup, Danh sách P205 & Chống mất nháp (PERF-005, PERF-006, PERF-009, PERF-028)
Chống mất nháp khi đóng Popup (PERF-028):
Best practice: Chrome hủy Popup rất đột ngột khi đóng; tuyệt đối không await storage.get() rồi mới storage.set() trong visibilitychange/pagehide.
Giải pháp: Giữ sẵn mucADraftsMap trên RAM (đồng bộ khi hydrate & qua storage.onChanged). Khi đóng popup (visibilitychange hidden / pagehide), bắn storage.local.set(...) ngay trong synchronous tick đầu tiên (0 await trước đó) — hoặc bền hơn nữa là gửi fire-and-forget sang Service Worker để SW ghi hộ. Đồng thời thêm if (cleanedUp) return ... ngay sau GET_AUTH_STATUS.
Khởi động Popup & Thẻ địa chỉ (PERF-005, PERF-009):
Đặt startupComplete = true trước await Promise.allSettled(tab1Tasks) để bấm nhanh sang Tab 2 không bị rơi sự kiện hydration.
Chạy hydrateBackgroundPatientAddress() song song trong tab2Tasks (giảm ngay 1 RTT wave ở Tab 2).
Hoãn hydrateP205L2QueueState() và hydrateMucADraft() sang lúc Tab 2 được kích hoạt.
Danh sách P205 ≤100 dòng (PERF-006):
Best practice (web.dev): Dùng 1 listener Event Delegation duy nhất trên #p205-l2-queue-list (event.target.closest('[data-consultation-id]')) thay vì tạo 100 closure mỗi lần render; tách riêng cập nhật header batch khỏi vẽ lại list để giữ nguyên vị trí scroll/focus; dùng replaceChildren(fragment) khi list đổi thật và bỏ qua DOM render khi Tab 2 đang ẩn.
2. Cụm Service Worker: storage.session, 401 Eviction, Lock & Timeout (PERF-007, PERF-008, PERF-025)
Xóa sạch cache sau 401 kể cả khi SW vừa restart (PERF-007):
Best practice MV3: Biến RAM (originKeysByStorage) sẽ mất sạch sau ~30s SW idle, chỉ dùng làm cache tăng tốc chứ không làm nguồn sự thật.
Giải pháp: Trong clearBearerToken(), dùng feature-detect storage.getKeys?.() (Chrome 130+, không kéo payload vào RAM) và fallback Object.keys(await storage.get(null)) (Chrome 112–129) để lọc & xóa sạch mọi key theo apiOrigin.
Bọc try/catch quanh storage.set trong session-catalog-cache.js (nếu vượt 10 MB quota thì không làm lỗi luồng ký) và lọc tối giản trường trước khi cache dsQuyenKyId=3/2202 và dm-quay-tiep-don (giảm ~50–70% dung lượng).
Chặn phình hisPreopPipeline::* & Khóa theo từng bệnh nhân (PERF-008):
Best practice MV3: Dùng per-key mutex (navigator.locks.request(\preop:${key}`, ...)kết hợp fallback per-key Promise map có.finally()tự dọn nhưconsultation-service.jsđể vẫn chạy mượt trongnode:test`).
Thêm TTL + giới hạn LRU (ví dụ tối đa 100 bệnh nhân / 12–24h) và dọn lười khi ghi để không bao giờ tràn 10 MB storage.session.
Timeout phủ trọn Response Body (PERF-025):
Best practice JS: Giữ AbortController timer chạy qua cả bước await res.json() / await res.text() rồi mới clearTimeout trong finally (giống requestHisApi trong cover-sheet-service.js đang làm, tránh treo vĩnh viễn inFlightByStorage khi mạng bệnh viện đứt giữa luồng). Đổi các progress broadcast sang fire-and-forget.
3. Cụm Content Script: Dropdown Polling, Modal Liveness & bfcache (PERF-003, PERF-020, PERF-021)
Tránh Forced Reflow trong AntD 25ms Polling (PERF-003):
Best practice (web.dev): Không gọi getComputedStyle() lặp lại cho từng option trong vòng polling khi dropdown cha đã kiểm tra visible. Dùng isFastElementHidden(opt), cache { opt, label, lower, title, folded } 1 lần đầu mỗi lượt matchSelectOption(), và dừng ngay sau query đầu tiên nếu searchInput bị readOnly/disabled.
Tránh treo 10.5s ở Consultation Phase B (PERF-020):
Kiểm tra activeContainer.isConnected && !isFastElementHidden(activeContainer) ở đầu mỗi bước Phase B sau hộp thoại xung đột; tách swapPollIntervalMs (150ms) khỏi pollIntervalMs (25ms); bọc try/catch quanh checkMounted() và gắn lại observer nếu React thay container.
Chuẩn bfcache (PERF-021 — Chrome Developers):
Không gỡ vĩnh viễn runtime.onMessage khi pagehide có event.persisted === true (trang chỉ đóng băng vào bfcache; khi Back/Forward quay lại, script sẽ không chạy lại từ đầu).
Trong pagehide(e): luôn abort thao tác đang chạy & đóng conflict modal, nhưng chỉ cleanup() vĩnh viễn khi !e?.persisted; bổ sung pageshow(e) để xử lý khi e?.persisted === true. Có thể test trực tiếp bằng Chrome DevTools → Application → Back/forward cache.
4. Cụm Logic Thuần (PERF-016 — Bug NaN tie-breaker)
Sửa sortConsultationsLatestFirst() trong ￼
￼
consultation-domain.js
: thay bMs - aMs (gây (-Infinity) - (-Infinity) === NaN) bằng so sánh tường minh if (bMs !== aMs) return bMs > aMs ? 1 : -1; rồi mới tie-break bằng Number(b.id) - Number(a.id).
🤔 3 câu hỏi nhanh để anh chốt hướng trước khi sang /plan
Cách chia đợt thực hiện:
A (Recommended): Chia Nhóm 1 thành 2 đợt nhỏ để review & test gọn:
Đợt 1A (Popup + Domain): PERF-005, PERF-006, PERF-009, PERF-016, PERF-028
Đợt 1B (SW + Content): PERF-003, PERF-007, PERF-008, PERF-020, PERF-021, PERF-025
B: Gom cả 11 mục vào 1 plan chạy liền.
Về PERF-005 (Lazy Tab 2): Khi mới mở Popup ở Tab 1, anh có cần hiện số lượng bệnh nhân chờ ký P205 ngay không, hay chỉ cần load khi bấm sang Tab 2?
Về PERF-028 (Lưu nháp Mục A khi đóng Popup): Anh muốn giữ bản nhẹ (cache RAM + gọi storage.local.set đồng bộ ngay) hay thêm relay sang Service Worker qua runtime.sendMessage để an toàn tuyệt đối khi đóng popup tức thì?
Bước tiếp theo anh muốn: 1️⃣ Trả lời 3 câu hỏi trên → em lưu Brief (nếu cần) và chuyển sang /plan chi tiết 2️⃣ Chốt luôn theo phương án gợi ý (Đợt 1A + 1B, lazy hoàn toàn Tab 2, cache RAM + sync storage.local.set) → sang /plan ngay 3️⃣ Thảo luận sâu thêm về 1 mục cụ thể nào đó trong Nhóm 1

￼
￼
￼
￼
￼
1h ago
You said
- A (Recommended): Chia Nhóm 1 thành 2 đợt nhỏ
- chỉ cần load khi bấm sang Tab 2
- muốn giữ bản nhẹ (cache RAM + gọi storage. Local. set đồng bộ ngay
Viết BRIEF. SEARCH ONLINE TO FIND THE BEST PRACTICES for coding
35m ago
￼
￼
Agent said
￼
Worked for 1m
📋 Em đã tổng hợp và lưu xong tài liệu Brief tại ￼
￼
BRIEF-v515-group1-reliability-and-perf-fixes.md
 (không ghi đè ￼
￼
BRIEF.md
).

Tóm tắt nội dung chính trong Brief (v5.15 — 11 mục Nhóm 1):

Phân đợt triển khai (A):
Đợt 1A (Popup + Domain): PERF-005 (lazy hoàn toàn Tab 2 + fix bấm nhanh rơi hydration), PERF-006 (event delegation + cập nhật từng phần danh sách P205), PERF-009 (song song hóa GET_PATIENT_ADDRESS), PERF-016 (vá bug NaN tie-breaker), PERF-028 (bản nhẹ cache RAM mucADraftsMap + gọi storage.local.set đồng bộ 0-await khi đóng popup + guard cleanedUp).
Đợt 1B (Service Worker + Content Script): PERF-007 (lọc trường cache, try/catch quota, xóa sạch 401 sau SW restart bằng storage.getKeys?.() / fallback get(null)), PERF-008 (per-key mutex + TTL/LRU cap cho hisPreopPipeline::*), PERF-025 (giữ timeout hết response body + broadcast fire-and-forget), PERF-003 (bỏ getComputedStyle trong polling 25ms + cache metadata + dừng readOnly), PERF-020 (kiểm tra modal còn sống sau conflict + tách swapPollIntervalMs), PERF-021 (hỗ trợ bfcache qua pagehide/pageshow).
Coding Best Practices & Kiểm thử: Chuẩn hóa quy tắc từ Chrome Developers (MV3 SW/storage/bfcache), web.dev (tránh forced reflow, delegation, replaceChildren), MDN (AbortController, navigator.locks), và node:test; ghi rõ các test cũ trong v514-phase-03 và v513-phase-03 cần đối soát lại theo hành vi lazy Tab 2.
Anh xem có cần chỉnh gì không? 1️⃣ OK — Lên plan chi tiết luôn (/plan) 2️⃣ Sửa — Em cần điều chỉnh [phần nào trong Brief] 3️⃣ Lưu lại — Dừng ở đây để xem kỹ hơn

1 file changed
+121
-0
￼
Review
￼
￼
￼
￼
￼
33m ago
You said
[plan](recipe;file:///home/skul9x/.gemini/config/global_workflows/plan.md) ok. Create a phased implementation plan from the project's requirements and current codebase. Write each phase as a separate English .md file. Each phase must define its objective, scope, requirements, constraints, dependencies, acceptance criteria, and exactly one comprehensive file-based test. Define what to accomplish, not how; let the coding agent determine implementation using the existing architecture and best practices. ush, and P205 queue UI (Phase 01).
- Content Script polling, modal liveness, and `bfcache` handling (Phase 03).
- Legacy test reconciliation and `extension/dist/` bundle verification (Phase 04).
- Network waterfall parallelization (`PERF-001`), TTL `storage.remove` + `storage.set` coalescing and HTTP 403 eviction policy review (`PERF-026`), and nested consultation `readValidatedSigner` IPC deduplication (`PERF-013`) (Group 2).
- Service Worker helper deduplication (`PERF-027`) and module splitting (`PERF-002`) (Group 3).

---

## 3. Requirements

### Functional
1. **Restart-Safe 401 Eviction, Projected Catalogs & Quota Resilience (`PERF-007`):**
   - Project cached permission catalog entries (`dsQuyenKyId=3`, `dsQuyenKyId=2202`) and reception counter entries (`dm-quay-tiep-don`) down to the minimal required fields before persisting, guaranteeing 100% behavioral parity with every downstream consumer (`cover-sheet-domain.js`, `referral-domain.js`, `consultation-domain.js`, and `preop-service.js`).
   - Guard Tier-2 `storage.set` writes in `session-catalog-cache.js` so quota (`QUOTA_BYTES`) or storage write errors do not abort or fail an otherwise successful HTTP response; Tier-1 in-memory cache and operation output remain valid.
   - Ensure `clearBearerToken()` discovers and removes **all** origin-scoped catalog keys (`hisStaffCatalog::*`, `hisPermCatalog::*`, `hisReceptionCounter::*`) belonging to the target `apiOrigin` even after a cold Service Worker restart when in-memory tracking maps (`originKeysByStorage`) are empty.
   - Support Chrome 130+ key enumeration (`storage.getKeys?.()`) to avoid loading large payloads into memory during 401 eviction, with a clean fallback (`Object.keys(await storage.get(null))`) for Chrome 112–129, while never deleting keys belonging to other `apiOrigin`s.

2. **Per-Key Pre-op Locking & Bounded `hisPreopPipeline::*` Lifecycle (`PERF-008`):**
   - Scope `runWithPreopStorageLock` per `(storage, key)` rather than globally across the entire `storage` singleton, using Web Locks API (`navigator.locks.request`) when available alongside a self-cleaning per-key Promise fallback that deletes settled tail entries once idle so settled states are not retained in memory.
   - Maintain backward compatibility for existing callers and tests invoking `runWithPreopStorageLock(storage, fn)` without an explicit key.
   - Allow concurrent Pre-op operations across distinct patients/keys to proceed in parallel without cross-patient serialization, while strictly serializing write mutations for the same `(storage, key)`. Allow pure Pre-op state reads to proceed without blocking behind unrelated keys (and without acquiring a write lock when no write is pending for that key).
   - Bound `hisPreopPipeline::*` session keys in `chrome.storage.session` by lifetime (TTL) and maximum entry count (LRU cap), lazily pruning expired or excess entries on state writes while preserving active patient states and strict origin isolation.

3. **Full-Body Fetch Timeout & Non-Blocking Progress Broadcasts (`PERF-025`):**
   - Ensure `fetchWithTimeout()` in `his-api-service.js` keeps its `AbortController` timer active until response body reading (`res.json()` / `res.text()`) finishes or rejects, clearing the timer cleanly in `finally` across all success and error paths so stalled body streams abort reliably and never wedge `inFlightByStorage`.
   - Convert `broadcastMucAProgress()` and `broadcastPreopPipelineUpdate()` to non-blocking fire-and-forget runtime message dispatches with safe rejection suppression so workflows never stall awaiting popup listeners while preserving synchronous dispatch initiation order.

### Non-Functional
- **MV3 Ephemeral Resilience:** Never depend on module-scope state as the sole source of truth for storage cleanup or persisted state boundaries.
- **No Lock Across Network:** Storage locks must wrap storage read-modify-write sections only and never span network `fetch()` calls.
- **Testability:** Avoid destructuring global `setTimeout` at module top-level so `node:test` `t.mock.timers` can intercept fetch timeouts deterministically.

---

## 4. Constraints

- **Chrome Version & Dependencies:** Chrome 112+ MV3 compatibility; zero external runtime dependencies.
- **Bundling & Invariants:** Zero dynamic `import()` in `extension/src/background/`; zero `window`/`document`/`chrome.*` inside `extension/src/shared/*`; zero new permissions or host origins in `extension/manifest.json`.
- **Origin Isolation:** Strict separation between `http://10.212.1.100:2301` and `https://api-his.vduh.org` across all bearer tokens, catalogs, and Pre-op session keys.

---

## 5. Dependencies

- `v5.14` baseline (`session-catalog-cache.js`, `his-api-service.js`, `cover-sheet-service.js`, `preop-service.js`, `muc-a-service.js`, `preop-domain.js`, `constants.js`).
- Independent of Phase 01 and Phase 03 runtime code.

---

## 6. Acceptance Criteria

1. After simulating a Service Worker restart (fresh RAM state over a pre-populated `chrome.storage.session` containing keys for multiple origins), triggering `clearBearerToken()` for one `apiOrigin` evicts 100% of its `hisStaffCatalog::*`, `hisPermCatalog::*`, and `hisReceptionCounter::*` keys via both `getKeys()` and `get(null)` paths without removing keys of other origins.
2. `storage.set` throwing a quota error inside `session-catalog-cache.js` is caught gracefully and does not fail `fetchPermissionCatalogWithCache`, `fetchStaffDirectory`, or `RECEPTION_COUNTER` calls.
3. Projected permission catalog and reception counter entries pass all downstream signer resolution and Pre-op counter extraction checks identically to unprojected payloads while reducing stored payload size.
4. Concurrent `hisPreopPipeline::*` updates for distinct patients execute in parallel (~1× duration) rather than serializing (`~5×`), while concurrent updates to the same `(storage, key)` remain strictly ordered and settled lock entries self-clean.
5. Writing `hisPreopPipeline::*` entries beyond the configured cap or past TTL prunes expired/oldest entries without dropping the newly written state.
6. A stalled HTTP body read in `fetchLatestSurgery` or `fetchStaffDirectory` aborts cleanly via `fetchWithTimeout()` and clears `inFlightByStorage` so subsequent calls succeed.
7. Hanging or rejecting `chrome.runtime.sendMessage` calls inside `broadcastMucAProgress` / `broadcastPreopPipelineUpdate` do not delay workflow completion or emit unhandled rejections.

---

## 7. Comprehensive File-Based Test

- **Test File:** `extension/test/v515-phase-02-sw-cache-eviction-preop-locks-and-timeouts.test.mjs`
- **Required Verification Coverage (Node.js `node:test` & `node:assert/strict`):**
  - Cold SW restart 401 eviction test (fresh cache module/storage instance on pre-populated mock `chrome.storage.session`) tested with both `storage.getKeys()` present and absent (`get(null)` fallback), verifying multi-origin isolation.
  - `QUOTA_BYTES` write-failure test confirming `fetchWithTwoTierCache` succeeds and returns fetched data cleanly without throwing.
  - Projected catalog verification test passing projected `dsQuyenKyId=3`, `dsQuyenKyId=2202`, and `dm-quay-tiep-don` payloads through domain/service consumers (`resolveP205Level2Signer`, cover-sheet/referral signer lookup, Pre-op counter lookup).
  - Pre-op concurrency test proving 5 distinct patient keys overlap concurrently in wall-clock/async ticks while same-key read-modify-write mutations serialize without lost updates, plus backward-compatible `(storage, fn)` invocation.
  - `hisPreopPipeline::*` TTL expiration and LRU cap pruning test across multiple patients and origins.
  - `fetchWithTimeout()` test (using mocked `fetchImpl` that resolves headers immediately but stalls `res.json()`/`res.text()` until aborted, coordinated with `t.mock.timers`) verifying timeout error return and `inFlightByStorage` cleanup on subsequent retry.
  - Broadcast non-blocking test confirming `broadcastMucAProgress` and `broadcastPreopPipelineUpdate` do not await hanging `sendMessage` promises and swallow rejections cleanly.
