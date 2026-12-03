# Phase 02: Background Pre-Op Orchestrator, Session FSM & Shared P088 Signing

**Status:** ✅ Completed  
**Dependencies:** Phase 01 (`extension/src/shared/constants.js`, `extension/src/shared/preop-domain.js`)  
**Single Verification Test:** `extension/test/v56-phase-02-preop-background-service.test.mjs`

---

## 1. Objective

Implement the MV3 Service Worker orchestrator in `extension/src/background/preop-service.js` and route all 5 v5.6 message types in `extension/src/background/his-api-service.js`, delivering durable `chrome.storage.session` (`TRUSTED_CONTEXTS`) stepper persistence, per-patient mutex locking, check-before-act duplicate guards, partial-stock handling for order set `21605`, and shared level-1 `P088` signing for `Thuốc cbm cs` and `Suất ăn`.

---

## 2. Scope

**In Scope:**
- `extension/src/background/preop-service.js` (new background service module)
- `extension/src/background/his-api-service.js` (route new `MESSAGE_TYPES` with `preopInFlightMap`)
- `extension/test/v56-phase-02-preop-background-service.test.mjs`

**Out of Scope:**
- Popup HTML/CSS/JS and Shadow DOM Floating Widget UI (Phase 03)
- Anonymized capture fixtures and legacy test reconciliation (Phase 04)

---

## 3. Dependencies

- Phase 01 exports (`constants.js`, `preop-domain.js`)
- `extension/src/background/cover-sheet-service.js` (`readValidatedSigner`, `requestHisApi`)
- `extension/src/shared/url-parser.js` (`resolveHisOriginContext`)

---

## 4. Requirements

### Functional
1. **Session Storage, Write Mutex, Live Sync & `TRUSTED_CONTEXTS` Security:**
   - Persist pipeline state in `chrome.storage.session` using `buildPreopSessionKey(apiOrigin, patientId, signer.nhanVienId)`.
   - Wrap all `chrome.storage.session` read-modify-write operations in a per-storage async write mutex `runWithPreopStorageLock(storage, fn)` (WeakMap promise chain matching `his-api-service.js`) to prevent lost updates under concurrent MV3 events.
   - Never call `chrome.storage.session.setAccessLevel` (preserving `TRUSTED_CONTEXTS` so HIS Bearer JWTs remain isolated from content scripts).
   - Every handler (`getPreopPipelineState`, `runPreopCareLevel2`, `runPreopEnema`, `runPreopMedicine`, `runPreopMeal`) returns `pipelineState` inside `{ ok, ... , pipelineState }` so Popup and Floating Widget stay synchronized in zero extra RTTs.
   - After state writes, invoke best-effort `broadcastPreopPipelineUpdate({ apiOrigin, patientId, signerNhanVienId, pipelineState }, deps)` sending `{ type: MESSAGE_TYPES.PREOP_PIPELINE_UPDATED, apiOrigin, patientId, signerNhanVienId, pipelineState }` (metadata-only, zero JWTs) to matching HIS tabs and runtime listeners, strictly wrapped in `try/catch` and guarded by `typeof tabs?.query === "function"` / `typeof runtime?.sendMessage === "function"`.

2. **Per-Patient In-Flight Mutex:**
   - Guard all mutations with `preopInFlightMap` keyed by `${apiOrigin}::${patientId}`. If an operation for that patient is already running, reject overlapping mutations immediately with `{ ok: false, code: "OPERATION_IN_PROGRESS", message: "Đang xử lý thao tác chuẩn bị mổ cho bệnh nhân này..." }`.

3. **Flow 1 — `runPreopCareLevel2(input, deps)` (`IDLE -> CARE_CREATED`):**
   - Validate token (`readValidatedSigner`) and `validatePreopStageTransition(state, "care")` -> on violation return `{ ok: false, code: "STAGE_VIOLATION", pipelineState }`.
   - Compute `thoiGianYLenh = composePreopLiveTimestamp(input.dateOffset ?? input.dateKey, nowDate)`.
   - Resolve `dienBienBenh = PREOP_CARE_PROGRESS_BY_CASE[normalizeTemplateCase(input.templateCase)]`.
   - Fetch `GET /api/his/v1/nb-dot-dieu-tri/{patientId}`, `GET /api/his/v1/nb-dot-dieu-tri/noi-tru/{patientId}`, `GET /api/his/v1/nb-chi-so-song?nbDotDieuTriId={patientId}`, and `GET /api/his/v1/nb-to-dieu-tri/tong-hop?nbDotDieuTriId={patientId}&dsKhoaChiDinhId={khoaId}&dsLoai=10`. Use `selectLatestVitalSigns()` and `selectLatestTreatmentSheet()` on the fetched lists.
   - Call `GET /api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri?nbDotDieuTriId={patientId}&khoaChiDinhId={khoaId}&tuThoiGian={encodeURIComponent(thoiGianYLenh)}` for HIS parity (non-blocking: live HIS capture returned `data: true` and still proceeded to `POST nb-to-dieu-tri`).
   - Call `POST /api/his/v1/nb-to-dieu-tri` with `buildTreatmentSheetCreatePayload(...)` and `uri: ${webOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/${patientId}/to-dieu-tri/them-moi`.
   - Extract `toDieuTriId = createdJson.data.id`, save `{ ...state, stage: PREOP_STAGES.CARE_CREATED, toDieuTriId, thoiGianYLenh, templateCase }` under `runWithPreopStorageLock`, broadcast `PREOP_PIPELINE_UPDATED`, and return `{ ok: true, data: { toDieuTriId, thoiGianYLenh, templateCase }, pipelineState }`.

4. **Flow 2 — `runPreopEnema(input, deps)` (`CARE_CREATED -> ENEMA_ORDERED`, No Signing):**
   - Validate `validatePreopStageTransition(state, "enema")` -> if not `CARE_CREATED`, reject immediately with `{ ok: false, code: "STAGE_VIOLATION", message: "Vui lòng thực hiện bước Chăm sóc cấp 2 trước khi kê Thụt tháo.", pipelineState }` (never create a standalone treatment sheet).
   - **Check-Before-Act Duplicate Guard:** Call `GET /api/his/v1/nb-dv-cdha-tdcn-pt-tt/tong-hop?nbDotDieuTriId={patientId}&dsTrangThaiHoan=0%2C10%2C20%2C40%2C42&dsChiDinhTuDichVuId={toDieuTriId}&chiDinhTuLoaiDichVu=210`. If `hasExistingEnemaOrder(res.json.data)` is `true`: transition `stage` to `ENEMA_ORDERED`, persist under `runWithPreopStorageLock`, broadcast, and return `{ ok: true, status: "already_ordered", warning: true, code: "DUPLICATE_ENEMA", message: "Đã có Thụt tháo trên tờ điều trị này — chuyển sang bước Thuốc cbm cs.", pipelineState }`.
   - Otherwise fetch `GET /api/his/v1/nb-dot-dieu-tri/noi-tru/{patientId}` (for `khoaNbId`, `maKhoaNb`, `doiTuongKcb`, `loaiDoiTuongId`, `ngaySinh`, `thoiGianVaoVien`), `GET /api/his/v1/dm-dv-ky-thuat/tong-hop?page=0&size=100&active=true&timKiem=09090090&khoaChiDinhId={khoaId}&dsLoaiDichVu=10%2C20%2C30%2C40&doiTuongKcb={doiTuongKcb}&nbDotDieuTriId={patientId}&loaiDoiTuongId={loaiDoiTuongId}&thoiGianVaoVien={extractIsoDatePrefix(thoiGianVaoVien)}&ngaySinh={extractIsoDatePrefix(ngaySinh)}&thoiGianThucHien={encodeURIComponent(thoiGianYLenh)}&khoaChiDinh=false&dsDoiTuongSuDung=30&dsCoSoKcbId=1`, and `GET /api/his/v1/dm-quay-tiep-don/theo-tai-khoan?active=true&dsCoSoKcbId=1`.
   - Select `phongThucHienId` via `selectWardExecutionRoom()` and `loaiHinhThanhToanId` via `selectPreferredPaymentType()`.
   - Call `POST /api/his/v1/nb-dv-cdha-tdcn-pt-tt/tinh-tien` -> propagate `giaBaoHiem`/`giaKhongBaoHiem` + `quayTiepDonId` via `buildEnemaCreatePayload()` -> `POST /api/his/v1/nb-dv-cdha-tdcn-pt-tt` (with `uri: ${webOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/to-dieu-tri/${toDieuTriId}?tab=0`), checking `extractHisBatchItemError()` on each response.
   - Do **not** sign any `P057` or `P088` report here. Transition `stage` to `ENEMA_ORDERED`, persist under `runWithPreopStorageLock`, broadcast, and return `{ ok: true, status: "ordered", pipelineState }`.

5. **Shared Helper — `signTreatmentSheetP088({ patientId, toDieuTriId, bearerToken, signer, apiOrigin, webOrigin, forceDeptHeadAgree }, deps)`:**
   - Pass explicit `defaultPermissionMessage: "Tài khoản hiện tại không có quyền ký (QK003) Tờ điều trị (P088)."` to `requestHisApi`.
   - Pre-check `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{patientId}?maManHinh=007&maViTri=00701&chiDinhTuDichVuId={toDieuTriId}&dsChiDinhTuLoaiDichVu=210` using `extractP088SignStatus()`. If already signed (`signed === true`), return `{ ok: true, status: "already_signed", verified: true }` idempotently.
   - Fetch `GET /api/his/v1/nb-to-dieu-tri/to-dieu-tri/{toDieuTriId}?nbDotDieuTriId={patientId}&maManHinh=007&maViTri=00701&chiDinhTuDichVuId={toDieuTriId}&dsChiDinhTuLoaiDichVu=210&kySo=true&maPhieuKy=P088&baoCaoId=369&khongIn=false&soPhieu={toDieuTriId}`.
   - Call `PATCH /api/his/v1/nb-to-dieu-tri` with `[buildP088PreSignPatchPayload(editorJson.data, { forceDeptHeadAgree })]` (`uri: ${webOrigin}/editor/bao-cao/EMR_BA077/${toDieuTriId}?...`).
   - Call `POST /api/his/v1/nv-lich-su-ky/trinh-ky` with `buildP088TrinhKyPayload(...)`.
   - Call `PUT /api/his/v1/nb-dich-vu/stt-hien-thi` with `buildDrugSttHienThiPayload(patchedSheet.dsThuoc)` only when `patchedSheet.dsThuoc?.length > 0`.
   - Perform best-effort post-check `GET phieu-in` to set `verified: Boolean(postStatus.signed)`.

6. **Flow 3 — `runPreopMedicine(input, deps)` (`ENEMA_ORDERED -> COMPLETED`):**
   - Validate `validatePreopStageTransition(state, "medicine")` -> reject with `STAGE_VIOLATION` if not `ENEMA_ORDERED` (never create standalone sheet).
   - Resolve `noiTruDetail` (for `khoaNbId`, `phongId`, `doiTuong`, `loaiDoiTuongId`, `capCuu`, `doiTuongKcb`) and select pharmacy via `GET /api/his/v1/kho-thiet-lap-chon-kho/theo-tai-khoan?sort=createdAt,asc&active=true&khoaNbId={khoaId}&khoaChiDinhId={khoaId}&doiTuong={doiTuong}&loaiDoiTuongId={loaiDoiTuongId}&capCuu={capCuu}&phongThucHienId={phongId}&noiTru=true&canLamSang=false&loaiDichVu=90&thoiGianChiDinh={encodeURIComponent(thoiGianYLenh)}` (`selectInpatientPharmacy`; omitting `khoaChiDinhId`/`thoiGianChiDinh` returns `data: []` in live HIS).
   - Load order set `21605` via `PUT /api/his/v1/kho-ton-kho/tong-hop?page=0&size=50` with `{"boChiDinhId": 21605, "khoId": pharmacyId, "nbDotDieuTriId": Number(patientId), "dsCoSoKcbId": [1], "timKiem": "", "doiTuongKcb": ..., "active": true, "khoaChiDinhId": ..., "phongChiDinhId": ..., "dsLoaiDichVu": [90, 95]}`.
   - Check existing drugs on sheet via `GET /api/his/v1/nb-dv-thuoc/tong-hop?nbDotDieuTriId={patientId}&chiDinhTuDichVuId={toDieuTriId}&dsChiDinhTuLoaiDichVu=210&dsTrangThaiHoan=0%2C10%2C20`.
   - Call `partitionOrderSet21605Items(stockItems, existingDrugs)`:
     - If `toOrder.length === 0 && alreadyOrdered.length === 0`: keep `stage === ENEMA_ORDERED`, do **not** sign `P088`, return `{ ok: false, code: "OUT_OF_STOCK_ALL", message: "Cả bộ thuốc CBM CS (Seduxen, Agatop) đều hết tồn kho.", outOfStockItems, pipelineState }`.
     - If `toOrder.length > 0`: send all `toOrder` items as a **single batched array call per endpoint** in exact HIS trace order: `POST /api/his/v1/nb-dv-thuoc/tinh-tien` -> `POST /api/his/v1/nb-dv-thuoc/tuong-tac-thuoc` -> `POST /api/his/v1/nb-dv-thuoc` (`loaiDonThuoc: 20`), checking `extractHisBatchItemError()` on each response.
   - Fetch sheet detail `GET /api/his/v1/nb-to-dieu-tri/tong-hop/{toDieuTriId}` and check `isDeptHeadAgreed(sheetDetail)`. If not yet `"Đồng ý"`, fetch `phieuInJson` and call `PATCH /api/his/v1/nb-to-dieu-tri/{toDieuTriId}` with `yKienTruongKhoa: "Đồng ý"` (skipping idempotently on retry if already `"Đồng ý"`).
   - Call `signTreatmentSheetP088({ patientId, toDieuTriId, ..., forceDeptHeadAgree: true })` (level-1 `P088` only — never `P058`).
   - Persist `stage: PREOP_STAGES.COMPLETED` under `runWithPreopStorageLock`, broadcast `PREOP_PIPELINE_UPDATED`, and return `{ ok: true, warnings, orderedItems, outOfStockItems, pipelineState }` (preserving any partial-stock warning like `Agatop - 133ml hết tồn kho`).

7. **Flow 4 — `runPreopMeal(input, deps)` (Independent `Suất ăn` with Durable Checkpoint + Check-Before-Act):**
   - Resolve `mealTimes = composePreopMealTimestamps(input.dateOffset ?? input.dateKey ?? PREOP_MEAL_DEFAULT_DATE_OFFSET, nowDate)`.
   - If `state.mealOrderedDates.includes(mealTimes.dateKey)`: return `{ ok: false, code: "DUPLICATE_MEAL_DATE", message: "Đã đặt Suất ăn ngày này trong phiên.", pipelineState }`.
   - Fetch patient/noiTru/vitals/recent-sheet context (`selectLatestVitalSigns`, `selectLatestTreatmentSheet`).
   - **Durable Checkpoint Recovery:** Inspect `state.pendingMealsByDate?.[mealTimes.dateKey]`:
     - If an existing `toDieuTriId` is present from an interrupted prior attempt, reuse `mealSheetId = pending.toDieuTriId` instead of creating a duplicate sheet.
     - Otherwise call `GET /api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri` (non-blocking parity) + `POST /api/his/v1/nb-to-dieu-tri` (`dienBienBenh: "suất ăn"`, `thoiGianYLenh: mealTimes.sheetTimestamp`) and **immediately checkpoint** `pendingMealsByDate[mealTimes.dateKey] = { toDieuTriId: mealSheetId, thoiGianYLenh: mealTimes.sheetTimestamp, mealOrdered: false }` in `chrome.storage.session` under `runWithPreopStorageLock` before ordering the meal service.
   - **Check-Before-Act Meal Order:** Query `GET /api/his/v1/nb-dv-suat-an/tong-hop?nbDotDieuTriId={patientId}&page=0&chiDinhTuLoaiDichVu=210&chiDinhTuDichVuId={mealSheetId}&dsTrangThaiHoan=0%2C10%2C20%2C40%2C42&sort=thoiGianThucHien,asc`. If `hasExistingMealOrder(mealListJson.data)` is `false`:
     - Lookup `PT00.Trưa` via `GET /api/his/v1/dm-dv-ky-thuat/tong-hop?page=0&size=10&active=true&nbDotDieuTriId={patientId}&khoaChiDinhId={khoaId}&doiTuong={doiTuong}&doiTuongKcb={doiTuongKcb}&loaiDoiTuongId={loaiDoiTuongId}&ngaySinh={extractIsoDatePrefix(ngaySinh)}&thoiGianVaoVien={extractIsoDatePrefix(thoiGianVaoVien)}&khoaChiDinh=false&dsLoaiDichVu=50&timKiem=pt00&thoiGianThucHien={encodeURIComponent(mealTimes.sheetTimestamp)}&dsCoSoKcbId=1`.
     - Call `POST /api/his/v1/nb-dv-suat-an/tinh-tien` -> `POST /api/his/v1/nb-dv-suat-an` (`loaiBuaAnId: 2`, `loaiChiDinh: 0`, `soLuong: 1`, `thoiGianThucHien: mealTimes.executionIsoTimestamp`), checking `extractHisBatchItemError()` on each response.
     - Update checkpoint `pendingMealsByDate[mealTimes.dateKey].mealOrdered = true` under `runWithPreopStorageLock`.
   - Call `signTreatmentSheetP088({ patientId, toDieuTriId: mealSheetId, ..., forceDeptHeadAgree: false })`.
   - Atomically add `mealTimes.dateKey` to `state.mealOrderedDates`, remove `mealTimes.dateKey` from `state.pendingMealsByDate`, persist under `runWithPreopStorageLock`, broadcast `PREOP_PIPELINE_UPDATED`, and return `{ ok: true, data: { toDieuTriId: mealSheetId, dateKey: mealTimes.dateKey }, pipelineState }`.

8. **Router Wiring (`extension/src/background/his-api-service.js`):**
   - Instantiate `const preopInFlightMap = deps.preopInFlightMap ?? new Map();` in `createMessageHandler(deps)`.
   - Route `GET_PREOP_PIPELINE_STATE`, `RUN_PREOP_CARE_LEVEL2`, `RUN_PREOP_ENEMA`, `RUN_PREOP_MEDICINE`, `RUN_PREOP_MEAL` passing `{ ...deps, storage, apiOrigin, webOrigin, inFlightMap: preopInFlightMap }`.

### Non-Functional
- All HTTP requests must pass through `requestHisApi` (inherits `AbortController` 10s timeout, 401/403 per-origin token eviction, and text-before-JSON empty-`200 OK` parsing for `trinh-ky`).
- Zero `.toISOString()` calls in `preop-service.js`.

---

## 5. How to Implement

1. Create `extension/src/background/preop-service.js`, organizing shared helpers (`resolvePreopContext`, `loadPatientClinicalContext`, `createNewTreatmentSheet`, `runWithPreopStorageLock`, `readPreopSessionState`, `writePreopSessionState`, `broadcastPreopPipelineUpdate`, `withPatientPreopLock`, `signTreatmentSheetP088`) cleanly above the 5 exported handlers (`getPreopPipelineState`, `runPreopCareLevel2`, `runPreopEnema`, `runPreopMedicine`, `runPreopMeal`).
2. Update `extension/src/background/his-api-service.js` to import the 5 handlers from `./preop-service.js` and add the corresponding `if (message.type === ...)` branches in `createMessageHandler()`.

---

## 6. Files to Create / Modify

- **Create:** `extension/src/background/preop-service.js` — MV3 orchestrator for all 4 pre-op workflows + session state + shared `P088` signing.
- **Modify:** `extension/src/background/his-api-service.js` — route the 5 new `MESSAGE_TYPES` and pass `preopInFlightMap`.
- **Create:** `extension/test/v56-phase-02-preop-background-service.test.mjs` — single comprehensive verification test for Phase 02.

---

## 7. Constraints

- Do not call `chrome.storage.session.setAccessLevel` anywhere in the codebase.
- Preserve `P058` untouched (do not sign `P058` in `runPreopMedicine`).
- Do not sign `P057` or any form in `runPreopEnema`.
- Do not modify UI files in Phase 02; run only `v56-phase-02-preop-background-service.test.mjs`.

---

## 8. Acceptance Criteria

- [x] Sequential happy-path `Care -> Enema -> Medicine (P088)` + independent `Meal (P088)` completes with exact HIS endpoints, headers (`uri`), required `kho-thiet-lap-chon-kho` query params, batched 2-drug `tinh-tien -> tuong-tac-thuoc -> nb-dv-thuoc` order (`loaiDonThuoc: 20`), `PREOP_PIPELINE_UPDATED` live sync broadcast, and `chrome.storage.session` state transitions (`IDLE -> CARE_CREATED -> ENEMA_ORDERED -> COMPLETED`).
- [x] Out-of-order calls (`Enema` at `IDLE`, `Medicine` at `CARE_CREATED`, duplicate `Care` at `CARE_CREATED`) fail immediately with `STAGE_VIOLATION` and emit zero HIS mutations.
- [x] Duplicate `09090090` on `toDieuTriId` returns `DUPLICATE_ENEMA` warning without `POST nb-dv-cdha-tdcn-pt-tt` and advances to `ENEMA_ORDERED`.
- [x] Partial stock (`Agatop` `0`, `Seduxen` `4257`) orders `Seduxen`, fills `"Đồng ý"`, signs `P088`, sets `COMPLETED`, and includes partial-stock warning; full stock batches both `Agatop + Seduxen` in one array call per endpoint; all-OOS halts before `P088` signing with `OUT_OF_STOCK_ALL` and keeps `ENEMA_ORDERED`.
- [x] `runPreopMedicine` retry after a transient `PATCH` / `trinh-ky` failure skips already-ordered `Seduxen` and already-agreed `"Đồng ý"` and completes `P088` idempotently; `runPreopMeal` retry after simulated `POST nb-dv-suat-an` or `trinh-ky` failure reuses `pendingMealsByDate[dateKey]` with zero duplicate treatment sheets and cleans up `pendingMealsByDate` upon completion.
- [x] HIS HTTP 200 per-item `data[0].code !== 0` errors are caught cleanly without advancing state; multi-origin (`his.vdug.org` & `10.212.1.100`) routing, `401`/`UNAUTHORIZED` token eviction, `runWithPreopStorageLock` serialization, and per-patient `OPERATION_IN_PROGRESS` mutex work properly.

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v56-phase-02-preop-background-service.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v56-phase-02-preop-background-service.test.mjs`

Test cases covered:
1. Full sequential pipeline (`runPreopCareLevel2` [both `Mổ cổ` & `Mổ lưng`], `runPreopEnema` [date-only `ngaySinh`/`thoiGianVaoVien`, `giaBaoHiem`/`quayTiepDonId`, zero signing], `runPreopMedicine` [verifying full `kho-thiet-lap-chon-kho` query params, both partial stock `Agatop=0, Seduxen=4257` and full stock batched 2-drug `tinh-tien -> tuong-tac-thuoc -> nb-dv-thuoc` with `loaiDonThuoc: 20` + `"Đồng ý"` + `P088` only]) and independent `runPreopMeal` (`PT00.Trưa` + `06:00:00` + `"suất ăn"` + `P088`).
2. Strict stage violation guards (`IDLE` rejecting enema/medicine, `CARE_CREATED` rejecting care/medicine, `COMPLETED` rejecting all 3) with zero mutation HTTP calls.
3. Duplicate `Thụt tháo` check-before-act recovery, all-OOS (`OUT_OF_STOCK_ALL`) abort before signing, HIS HTTP 200 per-item `data[0].code !== 0` rejection, `runPreopMedicine` mid-step retry idempotency, `runPreopMeal` mid-flow retry recovering from `pendingMealsByDate` (zero duplicate treatment sheets + cleanup), and duplicate `Suất ăn` same-date guard.
4. `his.vdug.org` multi-origin routing, `401` token eviction, `PREOP_PIPELINE_UPDATED` metadata-only broadcast, `runWithPreopStorageLock` concurrency, and per-patient `OPERATION_IN_PROGRESS` mutex via `createMessageHandler`.
