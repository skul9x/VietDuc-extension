# Phase 02: Background Lazy Fallback Lookup, Batched Prescribing & UI Wiring

**Status:** ✅ Completed  
**Dependencies:** Phase 01 (`extension/src/shared/constants.js`, `extension/src/shared/preop-domain.js`, `extension/src/shared/ui-helpers.js`)  
**Single Verification Test:** `extension/test/v57-phase-02-stiprol-fallback-service-and-ui.test.mjs`

---

## 1. Objective

Integrate lazy `Stiprol - 6.75g/9g` warehouse lookup, dynamic route fallback, single-batch prescribing (`tinh-tien` → `tuong-tac-thuoc` → `POST nb-dv-thuoc` without `kiem-tra-tuoi-thuoc` or `kiem-tra-trung-nhom-thuoc`), fail-closed recovery, and yellow warning status payloads into `runPreopMedicine()` in `extension/src/background/preop-service.js`, and wire `popup.js` and `content-main.js` to import the shared `formatPreopActionOutcome()` from `extension/src/shared/ui-helpers.js`.

---

## 2. Scope

**In Scope:**
- `extension/src/background/preop-service.js` (`runPreopMedicine()` lazy substitution lookup, batched execution, fail-closed guards, and yellow warning payload)
- `extension/src/popup/popup.js` (replace local `formatPreopActionOutcome` with import from `../shared/ui-helpers.js`)
- `extension/src/content/content-main.js` (replace local `formatPreopActionOutcome` with import from `../shared/ui-helpers.js`)
- `extension/test/v57-phase-02-stiprol-fallback-service-and-ui.test.mjs`

**Out of Scope:**
- Changing Tab 2 HTML/Shadow DOM layout or button gating rules (existing `Thuốc cbm cs` UI and yellow `.preop-status-slot` / `#preop-status` styling already support `response.message` + `response.warnings`)
- Anonymized `stiprol-flow` fixtures and legacy `v56` test reconciliation (Phase 03)

---

## 3. Dependencies

- Phase 01 exports (`PREOP_DRUG_SUBSTITUTIONS`, `findDrugSubstitutionRule`, `getNeededPreopSubstitutions`, `selectReplacementDrugStockItem`, updated `buildMedicineInteractionPayload` / `buildMedicineCreatePayload`, shared `formatPreopActionOutcome`)
- Existing `requestHisApi`, `signTreatmentSheetP088`, `PREOP_PIPELINE_UPDATED`, and per-patient `runWithPatientPreopLock` in `extension/src/background/preop-service.js`

---

## 4. Requirements

### Functional
1. **Lazy Substitution Lookup in `runPreopMedicine()` (`extension/src/background/preop-service.js`):**
   - After `partitionOrderSet21605Items(stockItems, existingDrugs)` runs:
     - Call `getNeededPreopSubstitutions({ alreadyOrdered, toOrder, outOfStock }, existingDrugs)`.
     - **Zero extra traffic when unneeded:** If the returned array is empty (e.g., `Agatop` is in stock, or `Agatop`/`Stiprol` is already ordered on the sheet), issue **zero** additional `kho-ton-kho` or `dm-dv-kho` requests.
     - When a substitution is needed (e.g., `Agatop` OOS and neither `Agatop` nor `Stiprol` is ordered):
       - Query `PUT /api/his/v1/kho-ton-kho/tong-hop?page=0&size=50` with `headers: { "Content-Type": "application/json", uri: medUri }` and body:
         ```js
         {
           dsCoSoKcbId: [1],
           timKiem: rule.replacement.searchKeyword, // "stip"
           khoId: Number(khoId),
           nbDotDieuTriId: Number(patientId),
           doiTuongKcb,
           donViTinhId: null,
           active: true,
           khoaChiDinhId: khoaId,
           phongChiDinhId: phongId,
           dsLoaiDichVu: [90, 95],
         }
         ```
         *(Crucially omit BOTH `boChiDinhId` so HIS searches outside order set `21605` AND `theoSoLuongTonKho` so an out-of-stock item is still returned with `soLuongKhaDung: 0` rather than hidden as `[]`.)*
       - **Fail-Closed Guard:** If the lookup HTTP call fails (`!lookupRes.ok`), return `{ ...lookupRes, pipelineState: state }` immediately, keeping `stage === "ENEMA_ORDERED"` and performing **zero** `nb-dv-thuoc` writes or `P088` signing.
       - Run `selectReplacementDrugStockItem(extractArrayData(lookupRes), rule)`.
       - **Optional Dynamic Route Fallback:** Only if `status === "available"` and `!hasCatalogRoute` (meaning `dsDuongDungId` was omitted on the `kho-ton-kho` row), call `GET /api/his/v1/dm-dv-kho/${encodeURIComponent(rule.replacement.dichVuId)}` (`headers: { uri: medUri }`) as a best-effort lookup (`AUTH_ERROR_CODES` still fail immediately) to extract `dsDuongDungId[0]`, then re-run `selectReplacementDrugStockItem(..., { overrideDuongDungId })` falling back to `rule.replacement.defaultDuongDungId` (`29`).

2. **Substitution Outcomes, Out-of-Stock Handling & Prescribing Batch:**
   - **If `status === "available"`:**
     - Append the normalized `Stiprol` item to `toOrder`.
     - Record `{ original: rule.original, replacement: normalizedReplacement }` in `substitutedItems`.
     - Remove or annotate `Agatop` in the warning builder so the warning clearly states substitution:
       - `warnings` entry: `"Agatop - 133ml hết tồn kho — đã thay thế bằng Stiprol - 6.75g/9g"`
       - Set top-level `resultMessage = "Đã kê thuốc thay thế (Agatop hết kho → Stiprol) & ký P088:"` when `substitutedItems.length > 0`.
   - **If `status === "out_of_stock"` or `status === "missing"`:**
     - Keep `"Agatop - 133ml hết tồn kho"` in `outOfStock` warnings AND append `"Stiprol - 6.75g/9g hết tồn kho"` (for `"out_of_stock"`) or `"Không tìm thấy Stiprol - 6.75g/9g trong kho"` (for `"missing"`).
   - **All-Out-of-Stock Gate (`OUT_OF_STOCK_ALL`):**
     - Check `if (toOrder.length === 0 && alreadyOrdered.length === 0)` **after** the substitution pass: return `{ ok: false, code: "OUT_OF_STOCK_ALL", message: "Cả bộ thuốc CBM CS (Seduxen, Agatop, Stiprol) đều hết tồn kho.", outOfStockItems, pipelineState: state }` and keep `stage === "ENEMA_ORDERED"` without signing `P088`.
   - **Single Batched Order Execution:**
     - When `toOrder.length > 0`, execute the exact 3-step HIS sequence:
       1. `POST /api/his/v1/nb-dv-thuoc/tinh-tien`
       2. `POST /api/his/v1/nb-dv-thuoc/tuong-tac-thuoc`
       3. `POST /api/his/v1/nb-dv-thuoc`
     - Do **not** call `GET /api/his/v1/nb-dv-thuoc/kiem-tra-tuoi-thuoc` or `GET /api/his/v1/nb-dv-thuoc/kiem-tra-trung-nhom-thuoc`.
   - **Dept Head Agree & `P088` Signing:**
     - Keep `PATCH /api/his/v1/nb-to-dieu-tri/{toDieuTriId}` (`"Đồng ý"`) and `signTreatmentSheetP088({ ..., forceDeptHeadAgree: true })` unchanged (never signing `P058`).
   - **Response Contract:**
     - Return `{ ok: true, ...(resultMessage ? { message: resultMessage } : {}), warnings, orderedItems: toOrder, alreadyOrderedItems: alreadyOrdered, outOfStockItems: outOfStock, substitutedItems, signResult, pipelineState: nextState }`.

3. **Shared UI Outcome Wiring (`popup.js` & `content-main.js`):**
   - Delete the duplicated `formatPreopActionOutcome` function bodies in `extension/src/popup/popup.js` and `extension/src/content/content-main.js`.
   - Import `formatPreopActionOutcome` from `../shared/ui-helpers.js` in both files and pass `appendReconnectGuidance` cleanly.
   - Verify both Popup (`#preop-status`) and Floating Widget (`.preop-status-slot`) render yellow `status-warning` styling showing the `Stiprol` substitution message + warning line without any HIS page reload.

### Non-Functional
- Preserve MV3 `TRUSTED_CONTEXTS` (`chrome.storage.session`), `runWithPreopStorageLock`, `preopInFlightMap`, and zero in-memory warehouse stock caching.
- Preserve `0` `.toISOString()` calls in `preop-service.js`.

---

## 5. How to Implement

1. Extract a clean helper function `resolveSubstitutionsForOutOfStock({ neededSubstitutions, patientId, khoId, doiTuongKcb, khoaId, phongId, medUri, apiOrigin, bearerToken, fetchImpl, storage, timeoutMs })` inside `extension/src/background/preop-service.js` to keep `runPreopMedicine()` shallow and readable.
2. In `runPreopMedicine()`, call `getNeededPreopSubstitutions()` after `partitionOrderSet21605Items()`, invoke `resolveSubstitutionsForOutOfStock()` only when `neededSubstitutions.length > 0`, merge resolved items into `toOrder`, run `OUT_OF_STOCK_ALL` check, run the single batch `tinh-tien -> tuong-tac-thuoc -> nb-dv-thuoc`, update `"Đồng ý"` + `signTreatmentSheetP088()`, and assemble structured `warnings`, `message`, and `substitutedItems`.
3. Update `extension/src/popup/popup.js` and `extension/src/content/content-main.js` to import and call `formatPreopActionOutcome` from `../shared/ui-helpers.js`.

---

## 6. Files to Create / Modify

- **Modify:** `extension/src/background/preop-service.js` — add `resolveSubstitutionsForOutOfStock()` and wire Option 1 Stiprol fallback into `runPreopMedicine()`.
- **Modify:** `extension/src/popup/popup.js` — remove duplicated `formatPreopActionOutcome` and import from `../shared/ui-helpers.js`.
- **Modify:** `extension/src/content/content-main.js` — remove duplicated `formatPreopActionOutcome` and import from `../shared/ui-helpers.js`.
- **Create:** `extension/test/v57-phase-02-stiprol-fallback-service-and-ui.test.mjs` — single comprehensive verification test for Phase 02.

---

## 7. Constraints

- Do not call `kiem-tra-tuoi-thuoc` or `kiem-tra-trung-nhom-thuoc`.
- Do not send `boChiDinhId` or `theoSoLuongTonKho` in the `Stiprol` `kho-ton-kho` lookup request.
- Do not modify `extension/manifest.json` or call `chrome.storage.session.setAccessLevel`.
- Do not modify `v56` test files yet in Phase 02 (legacy test reconciliation happens in Phase 03); run only `v57-phase-02-stiprol-fallback-service-and-ui.test.mjs` when verifying Phase 02.

---

## 8. Acceptance Criteria

- [x] When `Agatop` (`46161`) has `soLuongKhaDung: 0` and `Stiprol` (`46119`) is in stock (`2163`), `runPreopMedicine()` queries `kho-ton-kho` once for `"stip"` (no `boChiDinhId`, no `theoSoLuongTonKho`), batches `[Seduxen, Stiprol]` into single array calls (`tinh-tien -> tuong-tac-thuoc -> nb-dv-thuoc` with `loaiDonThuoc: 20`, `duongDungId: 29` and `chiDinhDichVuKemTheo: true` on Stiprol), sets `"Đồng ý"`, signs `P088`, sets `stage: "COMPLETED"`, and returns yellow `warnings` + `substitutedItems`.
- [x] `GET /api/his/v1/dm-dv-kho/46119` is skipped when `dsDuongDungId: [29]` is present on `kho-ton-kho`, and invoked as dynamic fallback when `dsDuongDungId` is absent.
- [x] When `Agatop` is in stock (`>= 1`) or already ordered, or `Stiprol` is already ordered on the sheet (idempotent retry), **zero** Stiprol lookup calls are issued.
- [x] When both `Agatop` and `Stiprol` are out of stock while `Seduxen` is stocked, `Seduxen` is ordered + `P088` signed with 2 warnings; when all 3 are out of stock, `OUT_OF_STOCK_ALL` halts before `P088` signing and retains `ENEMA_ORDERED`.
- [x] A network/500 error during `Stiprol` warehouse lookup fails closed at `ENEMA_ORDERED` without ordering partial drugs or signing `P088`.
- [x] Zero calls to `kiem-tra-tuoi-thuoc` or `kiem-tra-trung-nhom-thuoc` are emitted.
- [x] Both `initPopupApp()` and `initContentApp()` + `createFloatingWidget()` render yellow `status-warning` banner text for the Stiprol substitution response via shared `formatPreopActionOutcome()`.

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v57-phase-02-stiprol-fallback-service-and-ui.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v57-phase-02-stiprol-fallback-service-and-ui.test.mjs`

Test cases covered:
1. Happy-path fallback (`Agatop: 0`, `Seduxen: 4173`, `Stiprol: 2163` with `dsDuongDungId: [29]`): verifies lazy `PUT kho-ton-kho` request body (`timKiem: "stip"`, no `boChiDinhId`, no `theoSoLuongTonKho`), single batched `[46074, 46119]` payloads across `tinh-tien -> tuong-tac-thuoc -> nb-dv-thuoc`, `duongDungId: 29` + `chiDinhDichVuKemTheo: true` on Stiprol, `null` / omitted on Seduxen, zero calls to `kiem-tra-tuoi-thuoc` / `kiem-tra-trung-nhom-thuoc`, `"Đồng ý"`, `P088` signing, `COMPLETED` stage, and yellow warning payload.
2. Dynamic route fallback via `GET /api/his/v1/dm-dv-kho/46119` when `kho-ton-kho` omits `dsDuongDungId`.
3. No-fallback paths: `Agatop` in stock (zero Stiprol lookup), `Stiprol` already on sheet from prior partial run (idempotent retry, zero duplicate POST or lookup).
4. Dual-OOS (`Agatop: 0` + `Stiprol: 0` + `Seduxen: 4173`) and full-OOS (`OUT_OF_STOCK_ALL` halting at `ENEMA_ORDERED` before `P088`), plus fail-closed HTTP 500 during Stiprol lookup.
5. Popup (`initPopupApp`) and Floating Widget (`initContentApp` + `createFloatingWidget`) yellow `status-warning` UI rendering and message formatting via shared `formatPreopActionOutcome()`.
