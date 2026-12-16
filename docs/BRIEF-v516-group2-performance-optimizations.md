# 💡 BRIEF: Tối Ưu Hiệu Năng Nhóm 2 & Đồng Bộ Trạng Thái Chéo 2 Origin HIS (v5.16 — Wave 2A, 2B, 2C & 2D)

**Ngày tạo:** 2026-12-16  
**Trạng thái:** Confirmed — Ready for `/plan`  
**Dự án:** HIS Surgery & Diagnosis Quick-View (`extension/`, Chrome Manifest V3, `v5.15` → `v5.16`)  
**Baseline đã kiểm chứng:** `v5.15` hoàn tất toàn bộ Nhóm 1 (`11/11` mục), `npm --prefix extension test` đạt `418/418` pass (90 suites, 0 fail, 0 skipped), `npm --prefix extension run build` (`validateDistBundle`) pass 100%.  
**Nguồn đầu vào:** [fix.md](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/fix.md) (Nhóm 2 — 11 mục), [docs/performance-audit/](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/docs/performance-audit/EXECUTIVE_SUMMARY.md), yêu cầu đồng bộ chéo 2 origin HIS Việt Đức (`http://10.212.1.100:2320` ↔ `https://his.vduh.org`), kiểm chứng mã nguồn sau `v5.15`, và nghiên cứu trực tuyến best practices (Chrome MV3 lazy loading & `web_accessible_resources`, `Promise.all` / `Promise.allSettled` concurrency, bottom-up DOM traversal & chống layout thrashing, `chrome.storage` write optimization & 401 eviction coalescing, targeted cloning vs `structuredClone`, ESM tree-shaking / tránh barrel re-export với `esbuild`, cross-mirror state sharing & idempotent schema migration, và `chrome.storage.session` vs `chrome.storage.local` state machine).

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

Tổng hợp **11 hạng mục tối ưu hiệu năng Nhóm 2 (Sửa trong tương lai gần)** trong `fix.md` cùng **3 hạng mục đồng bộ trạng thái lâm sàng giữa 2 địa chỉ HIS Việt Đức (`http://10.212.1.100:2320` và `https://his.vduh.org`)** đang tạo ra 5 nhóm nút thắt hiệu năng & trải nghiệm người dùng chính trên mạng bệnh viện (`10.212.1.100:2320` / `his.vduh.org`), Content Script, Popup và Shared Domain:

1. **Network RTT Waterfalls, HTTP thừa & IPC Auth/Cache ở Service Worker (`PERF-001`, `PERF-013`, `PERF-026`):**
   - **`PERF-001`:** Các luồng lâm sàng (`ASSIGN_COVER_SHEET_SIGNER`, `SIGN_REFERRAL_FOUR_FORMS`, `SIGN_DISCHARGE_FOUR_FORMS`, `SIGN_DIRECTOR_TWO_FORMS`, `AUTO_FILL_AND_SIGN_MUC_A`, `GET_CONSULTATION_CONTEXT`, `SIGN_CONSULTATION_EXTRACT`, `RUN_PREOP_*`) còn nhiều lệnh đọc độc lập chạy tuần tự (5–14 RTT waves):
     - `createNewTreatmentSheet()` gọi `GET /nb-to-dieu-tri/ton-tai-to-dieu-tri` nhưng không dùng `existsRes.data` trước `POST /nb-to-dieu-tri`.
     - `fetchPhieuInWithMucBFallback()` luôn gọi `200` trước `201` (gây 4 RTT tuần tự cho Mục A khi P123 nằm ở `201`).
     - `loadDischargeSettings()` → `fetchPermissionCatalogWithCache(2202)` → `GET to-bia` / `phieu-in` đang chạy nối tiếp; `fetchFourFormContext()` luôn fetch `GET /noi-tru/{id}` kể cả lúc ký không cần `patientAddress`; `fetchStaffDirectory()` chờ sau `noiTruRes` trong `consultation-service.js`.
     - `preop-service.js` fetch trùng `GET /noi-tru/{id}` 3–4× giữa các bước, tuần tự hóa `GET /nb-dv-thuoc/tong-hop` sau `kho-thiet-lap-chon-kho`, `GET /nb-dv-suat-an/tong-hop` trước `GET /dm-dv-ky-thuat/tong-hop`, và `GET /phieu-in` trước `GET /to-dieu-tri/{id}`.
     - `consultation-service.js` fetch trùng `GET /nb-bien-ban-hoi-chan/{cid}` khi resolve và khi auto-enqueue P205 L2 (lại còn block phản hồi ký L1).
   - **`PERF-013`:** `consultation-service.js` gọi `readValidatedSigner()` 2–3× trong cùng 1 RPC (lặp IPC `storage.session.get` và giải mã JWT); `readBearerToken()` luôn đọc `storage.get()` mà chưa tận dụng cache RAM.
   - **`PERF-026`:** Khi Tier-2 cache hết TTL 15 phút, `session-catalog-cache.js` gọi `storage.remove(cacheKey)` rồi mới `storage.set()` (2 IPC ghi thay vì 1 ghi đè); nhiều request song song trả `401` gọi trùng `clearBearerToken()`; HTTP `403` hiện xóa toàn bộ bearer token & catalog cache y hệt `401`.

2. **Đa lượt Deep-Clone & Quét Mảng Thừa trong Shared Domain (`PERF-014`, `PERF-015`):**
   - **`PERF-014`:** Các pipeline ký P478, Mục B (P116), Mục A (P123), P088 deep-clone (`structuredClone` / `cloneJsonSafe`) 2–4× ngay trước `JSON.stringify()`, gồm cả giá trị nguyên thủy (primitive) khi flatten và `editorData.dsToDieuTri` trong `buildP088TrinhKyPayload()` (clone xong bị ghi đè ngay).
   - **`PERF-015`:** `referral-domain.js` quét `phieuInPayload.data` 5 lượt riêng trong `selectModeForms()`, clone kép `dsSoPhieu` trong `extractFourFormStatuses()`, kiểm tra `isFormEntrySigned()` 2×/item cho `multiItem`, dùng `.map().sort()[0]` trong `pickNewestEntry()`, và quét `dsChuKy` 4× + 3 lượt `.filter().length` trong `extractDirectorTwoFormStatus()`.

3. **DOM Traversal $O(N \times D)$, Forced Style Recalc & Content Script Payload (`PERF-004`, `PERF-017`, `PERF-018`, `PERF-019`):**
   - **`PERF-004`:** `buildLabelIndex()` (`antd-dom-helpers.js`) và `hasAnyConsultationMarker()` (`consultation-modal-locator.js`) đọc `el.textContent` top-down trên container cha (`main`, `.ant-form`, `doc.body`), gây khuếch đại `5.51×` đọc chuỗi ($O(N \times D)$); `collectNormalizedLabels()` dựng thừa `exactMap`; `countMatchedMarkers()` không short-circuit khi đạt ngưỡng.
   - **`PERF-019`:** `discharge-autofill-engine.js` gọi `isModalStillOpen()` → `getComputedStyle()` 14 lần xen kẽ giữa các thao tác ghi field (layout thrashing) và không kiểm tra `inspection.fieldStates` nên quét lại toàn modal tới 6 lần khi có field thiếu.
   - **`PERF-018`:** `content-main.js` tải sẵn 6 modules (~82 KB) trên mọi tab HIS rảnh (gồm `discharge-domain.js` khởi tạo `Intl.DateTimeFormat` ở top-level), gọi ngay `loadDischargeSettings()` và gắn `observeDischargeSettings()` (`storage.onChanged`) đánh thức đồng loạt tab HIS mỗi khi `storage.local` đổi.
   - **`PERF-017`:** Khi bấm autofill hội chẩn, `consultation-autofill-engine.js` import `consultation-domain.js`, kéo theo ~97.64 KB JS không dùng (`cover-sheet-domain.js` 36.77 KB + `ui-helpers.js` 60.87 KB = 43.1% net lazy load).

4. **Popup Bundle sát trần 260 KB, Settings Picker Jank & Write Amplification (`PERF-022`, `PERF-023`):**
   - **`PERF-022`:** `popup.js` + `discharge-settings.js` chỉ dùng 4 hàm thuần (`normalizeDiagnosis`, `normalizeTemplateCase`, `normalizeDischargeMode`, `formatDoctorDisplay`) từ `discharge-domain.js` nhưng kéo theo `discharge-domain.js` + `his-parser.js` (21.82 KB), đẩy closure tĩnh lên sát trần (`8/8` modules, ~259 KB / 260 KB). Đồng thời `syncSettingsUI()` dựng sẵn 5 `<select>` ẩn lúc mở Popup; `renderAllStaffPickerOptions()` tạo 1,250 `<option>` đồng bộ và không áp dụng `maxOptions` khi tìm từ khóa ngắn 1–2 ký tự.
   - **`PERF-023`:** Toàn bộ ≤50 nháp Mục A nằm chung 1 key `hisMucADrafts` (~20.3 KB), vẫn bị ghi lại khi nội dung không đổi hoặc khi clear bệnh nhân chưa có nháp; `revertMucAReasonOverride()` đánh dấu dirty dù đang `null`; lúc mở Popup `syncCoverSheetUI()` chạy lặp tới 4 lần.

5. **Phân mảnh trạng thái lâm sàng giữa 2 địa chỉ cùng cơ sở dữ liệu HIS (`SYNC-001`, `SYNC-002`, `SYNC-003`):**
   - Hai địa chỉ `http://10.212.1.100:2320` (LAN, API `:2301`) và `https://his.vduh.org` (HTTPS/từ xa, API `https://api-his.vduh.org`) dùng chung 1 cơ sở dữ liệu HIS bệnh viện, nhưng hiện tại:
     - **`SYNC-001`:** `hisP205L2Queue::*` và `hisP205L2Batch::*` bị tách đôi theo `apiOrigin` → lưu **DS chờ ký Chủ tọa (P205 C2)** ở địa chỉ này sẽ mất/trống khi mở ở địa chỉ kia, nút `+ Lưu DS` không nhận `"Đã lưu DS"`, và có nguy cơ chạy đè 2 batch song song trên 2 tab LAN/HTTPS.
     - **`SYNC-002`:** Chưa có bộ nhớ cục bộ dùng chung 2 origin cho trạng thái đã ký Hội chẩn (P205 C1 & C2) → khi đổi giữa LAN và `his.vduh.org`, trước khi `GET_CONSULTATION_STATUS` trả về hoặc khi tạm mất token, Popup không nhớ ngay ca bệnh này đã ký C1 / đang chờ C2 / đã ký C2 hay chưa.
     - **`SYNC-003`:** `hisPreopPipeline::*` (trong `chrome.storage.session`) và listener `PREOP_PIPELINE_UPDATED` trong `popup.js` đang khóa chặt theo từng `apiOrigin` → làm Bước 1 (`Chăm sóc cấp 2`) hoặc `Thụt tháo` / `Suất ăn` ở `10.212.1.100:2320` rồi chuyển sang `his.vduh.org` sẽ bị hiển thị quay về `IDLE` (mất tiến độ chuẩn bị mổ của bệnh nhân).

---

## 2. QUYẾT ĐỊNH THIẾT KẾ ĐÃ CHỐT

Để cô lập rủi ro giữa mạng HIS (Service Worker), DOM trực tiếp trên trang bệnh án (Content Script), Popup/Domain và đồng bộ chéo 2 origin HIS, chia `v5.16` thành **4 đợt triển khai**:

- **Đợt 2A — Service Worker Network, Auth & Cache:** `PERF-001`, `PERF-013`, `PERF-026`.
- **Đợt 2B — Content Script DOM, Lazy Boot & Bundle Split:** `PERF-004`, `PERF-017`, `PERF-018`, `PERF-019`.
- **Đợt 2C — Popup Slimming, Draft Dirty-Check & Domain Clone/Scan:** `PERF-022`, `PERF-023`, `PERF-014`, `PERF-015`.
- **Đợt 2D — Đồng bộ Trạng thái Lâm sàng Chéo 2 Origin HIS:** `SYNC-001`, `SYNC-002`, `SYNC-003`.

### 5 Quyết định thiết kế đã xác nhận (D1–D5)

1. **D1 (`PERF-001` — `GET /api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri`):**
   - *(Đã chốt — Recommended)* **Chạy song song (overlap) trong `Promise.all`** cùng các lệnh đọc pre-check khác của `createNewTreatmentSheet()` thay vì xóa hẳn (do chưa xác minh chắc chắn với backend HIS rằng endpoint này không có side effect tạo/khởi tạo phiên bên server) — vừa giảm 1 RTT wave vừa giữ 0 rủi ro tương thích.
2. **D2 (`PERF-026` — Phân tách HTTP `403` vs `401`):**
   - *(Đã chốt — Recommended)* Giữ eviction toàn bộ bearer token + catalog cache khi gặp **`401 Unauthorized`**; với **`403 Forbidden`** chỉ trả lỗi không đủ quyền mà **không** xóa bearer token đang hợp lệ của bác sĩ.
3. **D3 (`PERF-013` — Chiến lược giảm IPC trong `readBearerToken()`):**
   - *(Đã chốt — Recommended)* Truyền `{ bearerToken, signer }` đã xác thực xuống các helper nội bộ trong `consultation-service.js` (an toàn 100%, bỏ 1–2 IPC/RPC); **không** bật cache đọc mù trong `readBearerToken()` để tránh làm sai lệch các unit test ghi trực tiếp vào mock `storage`.
4. **D4 (`SYNC-001`, `SYNC-002`, `SYNC-003` — Dùng chung Trạng thái Lâm sàng giữa 2 Mirror Origin Việt Đức):**
   - *(Đã chốt)* Ánh xạ cả 2 origin hợp lệ của HIS Việt Đức (`http://10.212.1.100:2301` và `https://api-his.vduh.org`) về cùng 1 namespace chuẩn (`HIS_SHARED_WORKFLOW_SCOPE = "vduh-his"`) cho **3 nhóm trạng thái lâm sàng**:
     1. **DS chờ ký Chủ tọa (P205 C2) & Batch state** (`chrome.storage.local`, TTL 14 ngày, tối đa 100 ca, tự động migration gộp + khử trùng từ 2 key cũ).
     2. **Bộ nhớ trạng thái ký Hội chẩn (P205 C1 & C2)** (`chrome.storage.local`, keyed dictionary theo `consultationId` / `patientId`, TTL 14 ngày, giới hạn kích thước, hiển thị nhớ nhanh và luôn đối soát theo **Server Truth** khi `GET_CONSULTATION_STATUS` hoặc luồng ký chạy thành công).
     3. **Trạng thái Chuẩn bị mổ (Pre-op pipeline)** (`chrome.storage.session`, key theo `(sharedScope, patientId, signerNhanVienId)`, giữ nguyên TTL 24h + LRU cap 100 + per-key lock từ `v5.15`, đồng bộ `PREOP_PIPELINE_UPDATED` và `preopInFlight` theo `sharedScope`). *(Nháp Mục A `hisMucADrafts` hiện đã dùng chung sẵn, giữ nguyên).*
5. **D5 (Ranh giới Bảo mật — Cách ly Tuyệt đối Token & Catalog Cache):**
   - *(Đã chốt)* **Không bao giờ** dùng chung `hisBearerToken::*`, `hisTokenCapturedAt::*`, `hisStaffCatalog::*`, `hisPermCatalog::*`, hoặc `hisReceptionCounter::*` giữa `10.212.1.100:2301` và `https://api-his.vduh.org`. Mọi HTTP call thực thi ở tab nào luôn dùng đúng Bearer Token và `apiOrigin` của tab đó.

---

## 3. PHẠM VI TỪNG ĐỢT (DELIVERABLES & LỢI ÍCH KỲ VỌNG)

### Đợt 2A — Service Worker Network, Auth & Cache
| Mã | Việc cần làm | File chính | Kết quả đạt được |
|---|---|---|---|
| **`PERF-001`** | Song song hóa (`Promise.all`) các lệnh đọc độc lập (`loadDischargeSettings` + KCV `2202` + `to-bia`/`phieu-in`, `fetchStaffDirectory` với `noiTruRes`, `nb-dv-thuoc` với `kho-thiet-lap`, `nb-dv-suat-an` với `dm-dv-ky-thuat`, `phieu-in` với `to-dieu-tri/{id}`); ưu tiên query `201` trước khi `includeMucA && !includeMucB`; bỏ fetch `noi-tru` lúc ký 4 tờ (`includeNoiTru: false`) và tái sử dụng `noi-tru`/`nb-bien-ban-hoi-chan` giữa các bước; bỏ block trả kết quả L1 sign bởi auto-enqueue P205 | `cover-sheet-service.js`, `referral-service.js`, `muc-a-service.js`, `consultation-service.js`, `preop-service.js` | **Tiết kiệm 2–4 RTT waves (~20–35% thời gian chờ)** trên các luồng ký lâm sàng |
| **`PERF-013`** | Truyền `{ bearerToken, signer }` đã xác thực xuống `resolveConsultationPatientId()`, `getConsultationExtractStatus()` và các helper nội bộ trong luồng hội chẩn | `consultation-service.js`, `his-api-service.js` | Bỏ 1–2 IPC `storage.session.get` & JWT decode lặp trong luồng hội chẩn |
| **`PERF-026`** | Không gọi `storage.remove(cacheKey)` trước `storage.set()` khi refresh TTL thành công (chỉ xóa khi `!resolvedToken \|\| !result?.ok`); gộp các lệnh `clearBearerToken()` đồng thời khi nhiều API cùng trả 401; tách xử lý `403` khỏi eviction `401` (theo D2) | `session-catalog-cache.js`, `his-api-service.js`, `cover-sheet-service.js` | Giảm 50% IPC ghi khi hết TTL 15 phút; hết bão `storage.remove` khi hết phiên |

### Đợt 2B — Content Script DOM, Lazy Boot & Bundle Split
| Mã | Việc cần làm | File chính | Kết quả đạt được |
|---|---|---|---|
| **`PERF-004`** | Chuyển `buildLabelIndex()` và `hasAnyConsultationMarker()` sang duyệt **bottom-up $O(N)$** giới hạn `maxLabelLength + 1` (tương thích mock DOM chỉ có `.textContent`); thêm short-circuit `threshold` vào `countMatchedMarkers()`; bỏ dựng `exactMap`/`foldedMap` khi chỉ cần `texts` | `antd-dom-helpers.js`, `consultation-modal-locator.js` | Chấm dứt khuếch đại `5.51×` `.textContent` trên cây DOM AntD ($O(N \times D) \rightarrow O(N)$) |
| **`PERF-019`** | Dùng `isConnected && !isFastElementHidden(activeModal)` trong `isModalStillOpen()`; chặn `discharge-autofill-engine.js` quét lại modal cho field đã xác định `found === false` trong `inspection.fieldStates` | `discharge-autofill-engine.js`, `discharge-modal-locator.js` | Bỏ 14 `getComputedStyle()` xen kẽ khi ghi field và tới 6 lần quét thừa toàn modal |
| **`PERF-018`** | Đưa `loadDischargeSettings()`, `observeDischargeSettings()` và import `discharge-domain.js` (top-level `Intl.DateTimeFormat`) vào lazy trigger khi có yêu cầu autofill trong `content-main.js` | `content-main.js` | Giảm **~60–75% thời gian khởi tạo** tab HIS rảnh; hết `storage.onChanged` đánh thức hàng loạt tab |
| **`PERF-017`** | Tách pure spec/payload/text helper cho Content Script (ví dụ `consultation-autofill-domain.js`) khỏi `cover-sheet-domain.js` + re-export `ui-helpers.js` (giữ nguyên identity `===` trên `consultation-domain.js`) | `consultation-autofill-engine.js`, `consultation-modal-locator.js`, `consultation-domain.js` | Giảm **~97.64 KB (-43.1%)** dung lượng JS tải lười khi bấm autofill hội chẩn |

### Đợt 2C — Popup Slimming, Draft Dirty-Check & Domain Clone/Scan
| Mã | Việc cần làm | File chính | Kết quả đạt được |
|---|---|---|---|
| **`PERF-022`** | Chuyển 4 hàm thuần (`normalizeDiagnosis`, `normalizeTemplateCase`, `normalizeDischargeMode`, `formatDoctorDisplay`) sang `ui-helpers.js` để gỡ `discharge-domain.js` + `his-parser.js` khỏi `popup.js`; lazy-render 5 `<select>` khi mở Settings; áp dụng `maxOptions` cho cả tìm kiếm ngắn; dùng `replaceChildren(fragment)` + `Map<ma, staff>` | `popup.js`, `discharge-settings.js`, `ui-helpers.js` | Giảm **-21.82 KB** closure Popup (`8 → 6` static modules); 0 `<option>` thừa lúc mở Popup; hết giật khi tìm nhân viên |
| **`PERF-023`** | Dirty-check trước khi ghi `hisMucADrafts` (~20.3 KB) và khi `clearMucADraftState({ persist: true })` không có nháp; guard `revertMucAReasonOverride()` khi `null`; gán `tabInfo` trước `syncSettingsUI()` và bỏ các lượt `syncCoverSheetUI()`/`syncReferralUI()` trùng lúc startup; tách cập nhật counter khi gõ phím | `popup.js`, `ui-helpers.js` | Giảm write amplification LevelDB và bỏ 2–3 lượt sync DOM thừa lúc mở Popup |
| **`PERF-014`** | Bỏ `structuredClone` cho giá trị nguyên thủy khi flatten; truyền trực tiếp `duLieu` đã sở hữu hoặc hỗ trợ `{ cloneInput = false }` nội bộ cho P478, Mục B, Mục A, P088 (giữ mặc định `true` cho public callers); bỏ clone thừa `editorData.dsToDieuTri` trong `buildP088TrinhKyPayload()` | `cover-sheet-domain.js`, `muc-a-domain.js`, `preop-domain.js`, `cover-sheet-service.js`, `muc-a-service.js`, `preop-service.js` | Giảm ~50–65% cấp phát object/clone thừa ngay trước `JSON.stringify()` |
| **`PERF-015`** | Index `phieuInPayload.data` trong 1 lượt quét ở `selectModeForms()`; đổi `pickNewestEntry()` sang max-scan $O(N)$; gộp phân loại `signedItems`/`unsignedItems` 1 vòng không clone kép; tái sử dụng `level1Entry`/`level2Raw` + bộ đếm 1 vòng trong `extractDirectorTwoFormStatus()` | `referral-domain.js` | Giảm 3–5× lượt duyệt mảng và ~50% `structuredClone` trên hồ sơ nhiều phiếu |

### Đợt 2D — Đồng bộ Trạng thái Lâm sàng Chéo 2 Origin HIS
| Mã | Việc cần làm | File chính | Kết quả đạt được |
|---|---|---|---|
| **`SYNC-001`** | Chuyển `getP205L2QueueStorageKey()` / `getP205L2BatchStateStorageKey()` sang key chuẩn dùng chung cho 2 mirror origin Việt Đức (kèm `schemaVersion`); viết migration idempotent trong Service Worker gộp + khử trùng theo `consultationId` (LWW theo `updatedAt`) từ 2 key cũ trong 1 lần `storage.set()` rồi dọn key cũ; thống nhất lock `enqueueP205QueueMutation` & `defaultBatchInFlightMap` theo `sharedScope`; cập nhật `popup.js` subscribe đúng key dùng chung | `constants.js`, `url-parser.js`, `ui-helpers.js`, `consultation-service.js`, `popup.js` | DS chờ ký Chủ tọa (P205 C2), nút `"Đã lưu DS"`, và tiến độ/khóa batch đồng bộ 100% giữa `10.212.1.100:2320` và `his.vduh.org`, không mất ca cũ khi nâng cấp |
| **`SYNC-002`** | Thêm bộ nhớ nhẹ dùng chung 2 origin (`hisP205SignedCache` trong `chrome.storage.local`, keyed dictionary theo `consultationId` + map nhanh theo `patientId`, TTL 14 ngày, giới hạn kích thước) ghi nhận trạng thái đã ký C1 / ký số C1 / ký C2 sau `GET_CONSULTATION_STATUS`, `SIGN_CONSULTATION_EXTRACT`, và `RUN_P205_L2_BATCH_SIGN`; Popup hiển thị trạng thái đã nhớ ngay khi mở ca ở địa chỉ kia (kể cả lúc đang tải/mất token) và luôn tự ghi đè theo **Server Truth** khi server phản hồi | `constants.js`, `ui-helpers.js`, `consultation-service.js`, `popup.js` | Mở ca ở `10.212.1.100:2320` hay `his.vduh.org` đều nhớ ngay đã ký hội chẩn (C1/C2) hay chưa, không bị bấm nhầm hay quên trạng thái |
| **`SYNC-003`** | Chuyển `buildPreopSessionKey()` và `prunePreopSessionStates()` sang chuẩn hóa 2 mirror origin Việt Đức về cùng `sharedScope` (`hisPreopPipeline::vduh-his::${patientId}::${signerNhanVienId}` trong `chrome.storage.session`); thống nhất `preopInFlight` lock theo `sharedScope`; cập nhật `PREOP_PIPELINE_UPDATED` listener trong `popup.js` đối chiếu theo `sharedScope` + `patientId` thay vì so sánh chặt `apiOrigin` | `constants.js`, `url-parser.js`, `preop-domain.js`, `preop-service.js`, `popup.js` | Tiến độ Chuẩn bị mổ (CS cấp 2 → Thụt tháo → Thuốc & ký / Bơm xi măng / Suất ăn) liền mạch xuyên suốt giữa `10.212.1.100:2320` và `his.vduh.org` |

### Out of Scope trong `v5.16`
- Toàn bộ **Nhóm 3** (`PERF-002`, `PERF-010`–`PERF-012`, `PERF-016` phần sort $O(N)$, `PERF-024`, `PERF-027`, `PERF-029`–`PERF-034`) và **Nhóm giữ nguyên** (`PERF-035`).

---

## 4. CODING BEST PRACTICES (Tổng hợp từ nghiên cứu trực tuyến & Chuẩn MV3)

### 4.1. Song song hóa Network & Xử lý Partial Failure (`PERF-001`)
- **Chỉ song song hóa các lệnh đọc độc lập:** Dùng `Promise.all()` cho các preconditions bắt buộc (fail-fast khi thiếu dữ liệu hoặc gặp 401), và dùng `Promise.allSettled()` hoặc inline `.catch()` fallback cho các lệnh đọc tùy chọn/best-effort (như `patientAddress` hoặc tra cứu phụ) để một nhánh phụ lỗi không làm sập toàn luồng.
- **Giữ nguyên 100% thứ tự ghi lên HIS:** Mọi chuỗi `POST` / `PUT` / `PATCH` / `POST /trinh-ky` (như tạo phiếu → cập nhật nội dung → ký số) tuyệt đối giữ tuần tự nghiêm ngặt; không bắn concurrent fan-out không giới hạn lên API bệnh viện.

### 4.2. Tối ưu Ghi `chrome.storage` & Gộp 401 Eviction (`PERF-013`, `PERF-023`, `PERF-026`)
- **Ghi đè 1-IPC cho Cache TTL:** Khi Tier-2 cache hết hạn, chỉ gọi `storage.remove(cacheKey)` nếu `!resolvedToken` hoặc refresh API thất bại; khi refresh thành công, để `storage.set()` ghi đè trực tiếp trong 1 IPC (-50% chi phí ghi).
- **In-flight Coalescing cho `clearBearerToken()`:** Khi 2–4 HTTP call chạy trong `Promise.all` cùng nhận `401`, dùng map theo `(storage, apiOrigin)` để gộp các lần `clearBearerToken()` đồng thời thành 1 lượt quét/xóa duy nhất, tránh bão `storage.remove`.
- **Proxy RAM & Dirty-Check (`hisMucADrafts`):** Đối chiếu nội dung mới với bản đã lưu trong RAM trước khi gọi `chrome.storage.local.set` để tránh ghi lại ~20.3 KB blob và kích hoạt `storage.onChanged` sang tất cả tab HIS đang mở.

### 4.3. Duyệt DOM Bottom-Up $O(N)$ & Chống Forced Reflow (`PERF-004`, `PERF-019`, `PERF-022`)
- **Bottom-Up Bounded Text Accumulation ($O(N)$):** Dùng `TreeWalker` thu thập node theo document order rồi xử lý ngược (`nodes.reverse()`) hoặc đệ quy post-order có ngưỡng dừng sớm `maxLabelLength + 1` để tính text ở node con trước và cắt bỏ chuỗi trên container cha — tránh đọc `.textContent` top-down từ ancestor ($O(N \times D)$). Luôn giữ nhánh fallback an toàn cho stub DOM trong `node:test` chỉ có `.textContent` mà không có `.childNodes`.
- **Không Interleave Đọc Layout/Style trong Vòng Ghi:** Tuyệt đối tránh `innerText` hoặc gọi `getComputedStyle()` xen kẽ giữa các thao tác ghi field (`isModalStillOpen()` dùng `isConnected && !isFastElementHidden()`).
- **Batch DOM Writes:** Dùng `DocumentFragment` + `selectEl.replaceChildren(fragment)` và giới hạn `maxOptions` cả khi gõ query ngắn trong Settings picker.

### 4.4. MV3 Content Script Lazy Loading & Tránh Barrel Re-exports (`PERF-017`, `PERF-018`, `PERF-022`)
- **Interaction-Driven Boot:** Tab HIS rảnh không đọc `storage.local`, không gắn `storage.onChanged`, không khởi tạo `Intl.DateTimeFormat` ở top-level; chỉ nạp khi có trigger autofill từ Popup.
- **Đường dẫn & Quyền Chunk Động:** Mọi chunk sinh ra từ dynamic `import()` của Content Script qua `chrome.runtime.getURL()` phải khớp `web_accessible_resources` (chỉ giới hạn trên đúng 2 origin web HIS trong `manifest.json`) và bọc `try/catch` để chịu lỗi stale chunk khi extension vừa cập nhật.
- **Phá Barrel Re-export Pull:** Tránh để Content Script import gián tiếp cả barrel/domain lớn (`consultation-domain.js` kéo `cover-sheet-domain.js` + `ui-helpers.js`); tách module thuần chuyên cho autofill Content Script import trực tiếp, trong khi giữ nguyên re-export `===` trên `consultation-domain.js` cho các caller/test cũ.

### 4.5. Targeted Cloning / Copy-on-Write & Single-Pass Scanning (`PERF-014`, `PERF-015`)
- **Targeted Cloning trước `JSON.stringify()`:** Tránh gọi `structuredClone()` nhiều lần lên toàn bộ payload EMR lớn; bỏ qua clone với giá trị nguyên thủy, chỉ clone đúng nhánh bị biến đổi, và hỗ trợ `{ cloneInput = false }` cho các service nội bộ (trong khi giữ mặc định `cloneInput = true` cho public domain functions để bảo toàn hợp đồng immutability).
- **Single-Pass Indexing:** Gộp các chuỗi `.filter()` / `.find()` / `.map().sort()[0]` lặp trên `phieuInPayload.data` thành 1 vòng lặp kết hợp `Map`/`Set` và max-scan $O(N)$.

### 4.6. Cross-Mirror Shared State, Schema Migration & Workflow State Machine (`SYNC-001`–`SYNC-003`)
- **Single-Owner Idempotent Migration & Batched Write:** Chỉ Service Worker (dưới lock tuần tự) thực hiện gộp 2 key cũ (`LAN` + `his.vduh.org`) sang key dùng chung kèm `schemaVersion`, khử trùng bằng `Map` theo `consultationId` (LWW theo `updatedAt`), ghi 1 lệnh `storage.set()` duy nhất (tránh chạm giới hạn ~120 writes/phút của `chrome.storage.local`) và chỉ xóa key cũ sau khi ghi thành công.
- **Keyed Dictionary + Server Truth Reconciliation:** Lưu `hisP205SignedCache` dạng object dictionary (`{ [id]: record }`) để tra cứu/merge $O(1)$ kèm TTL 14 ngày & cap số bản ghi; trạng thái từ HIS server (`GET_CONSULTATION_STATUS`, kết quả ký) luôn là nguồn sự thật (**Server Truth**) ghi đè cache cục bộ và tự đồng bộ gỡ ca khỏi DS chờ ký C2 nếu server xác nhận đã ký C2.
- **Chọn đúng Storage Area cho State Machine:** Giữ Pre-op pipeline trong `chrome.storage.session` (in-memory, không bị rate-limit đĩa khi chuyển bước nhanh trong ca trực, tự giải phóng khi đóng trình duyệt); dùng `chrome.storage.local` cho DS chờ ký Chủ tọa & lịch sử ký hội chẩn (bền vững 14 ngày qua lần khởi động lại trình duyệt).
- **Cross-Tab Synchronization & Shared Lock:** Đồng bộ UI đa tab qua `chrome.storage.onChanged` (P205 queue/batch/signed cache) và `PREOP_PIPELINE_UPDATED` đối chiếu theo `sharedScope` + `patientId`; dùng chung lock (`navigator.locks` + in-flight Map theo `sharedScope`) để chống chạy đè batch P205 hoặc tạo trùng tờ điều trị Pre-op giữa tab LAN và tab HTTPS.
- **Strict Credential Isolation:** Giữ nguyên cách ly theo `apiOrigin` cho `hisBearerToken::*`, `hisTokenCapturedAt::*`, và mọi catalog cache.

---

## 5. RỦI RO, CỔNG KIỂM THỬ & TÁC ĐỘNG TEST CŨ

1. **Baseline hiện tại:** `esbuild` đã cài sẵn, `npm --prefix extension test` đang đạt **418/418 pass** (90 suites, 0 lỗi, 0 skip).
2. **Các bộ test cũ & ràng buộc chịu tác động cần rà soát khi triển khai:**
   - [v510-phase-01-backend-perf-and-caching.test.mjs](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/test/v510-phase-01-backend-perf-and-caching.test.mjs): kiểm tra mock order/RTT wave và `clearBearerToken` (`PERF-001`, `PERF-026`).
   - [v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/test/v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs): **cực kỳ quan trọng cho `PERF-022`** — ràng buộc `ui-helpers.js` chỉ được import `constants.js` & `url-parser.js`, cấm `chrome.*`/`window`/`document`/`.toISOString()`, và kiểm tra `popup.js <= 8` static modules (`< 260 KB`) — sau `PERF-022` mục tiêu đạt `<= 6` modules.
   - [v514-phase-04-e2e-dist-and-static-audit.test.mjs](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/test/v514-phase-04-e2e-dist-and-static-audit.test.mjs): kiểm tra strict `===` re-export identity giữa `ui-helpers.js` và `consultation-domain.js` (`PERF-017`), và `popup.js` không import `consultation-domain.js`.
   - [v59-phase-03-popup-cement-and-headless-content.test.mjs](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/test/v59-phase-03-popup-cement-and-headless-content.test.mjs) & `v52-phase-02`: kiểm tra xem test headless content có assert `storage.local.get` ngay lúc `initContentApp()` hay không (`PERF-018`).
   - `discharge-phase-02*`, `v5-phase-04*`, `v510-phase-03*`, `v513-phase-03*`: kiểm tra tương thích mock DOM chỉ có `.textContent` (`PERF-004`), Settings picker `renderOptions` (`PERF-022`), và Mục A draft persistence (`PERF-023`).
   - [build.mjs](file:///home/skul9x/Desktop/Code/VietDuc-extension-main/extension/scripts/build.mjs) (`validateDistBundle()`): mọi file chunk content mới phát sinh từ `PERF-017`/`PERF-018` phải được phủ bởi `web_accessible_resources` trong `manifest.json`, và Service Worker giữ nguyên 0 dynamic `import()`.
   - `v514-phase-02-p205-l2-batch-and-clinic-service.test.mjs`, `v514-phase-03-popup-p205-l2-queue-and-clinic-ui.test.mjs`, `v514-phase-04-e2e-dist-and-static-audit.test.mjs`, `v515-phase-01-popup-hydration-drafts-p205-list-and-sort.test.mjs`: cập nhật các case cũ từng kiểm tra P205 queue tách riêng 2 origin sang kiểm tra dùng chung giữa 2 mirror origin Việt Đức + migration gộp dữ liệu cũ không mất ca + giữ nguyên cách ly Bearer Token (`SYNC-001`, `SYNC-002`).
   - `v56-phase-01-preop-domain-and-viewmodel.test.mjs`, `v56-phase-04-e2e-and-static-audit.test.mjs`, `v511-phase-01-vduh-origin-core.test.mjs`, `v515-phase-02-sw-cache-eviction-preop-locks-and-timeouts.test.mjs`: cập nhật assertions về `buildPreopSessionKey()` cho 2 mirror origin Việt Đức dùng chung `sharedScope` (vẫn giữ nguyên TTL 24h, LRU cap 100 và per-key lock từ `v5.15`) (`SYNC-003`).
3. **Hard Invariants phải giữ nguyên 100%:**
   - `popup.js`: tĩnh `<= 6` modules (mục tiêu sau Nhóm 2, luôn `<= 8`) và `< 260 KB` raw; 0 `classList`; 0 `innerHTML` ngoài `discharge-autofill-engine.js`.
   - `extension/src/shared/*.js`: 0 `window`, `document`, `chrome.*`.
   - Content script trên trang HIS rảnh: 0 DOM nổi, 0 timer, 0 observer, 0 `storage.onChanged`.
   - `extension/manifest.json`: giữ nguyên 4 permissions (`activeTab`, `storage`, `webRequest`, `clipboardWrite`) và đúng 4 host origins.
   - Sau mỗi đợt: `npm --prefix extension run build` (`validateDistBundle()`) và `npm --prefix extension test` đạt **100% pass, 0 fail, 0 skipped**.

---

## 6. BƯỚC TIẾP THEO

→ Đã chốt đủ **D1–D5**, chạy `/plan` để lập kế hoạch triển khai chi tiết theo từng phase cho **Đợt 2A**, **Đợt 2B**, **Đợt 2C**, và **Đợt 2D**.
