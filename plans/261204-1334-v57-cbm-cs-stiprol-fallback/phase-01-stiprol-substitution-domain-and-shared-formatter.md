# Phase 01: Stiprol Substitution Domain, Uniform Builder & Shared Formatter

**Status:** ✅ Completed  
**Dependencies:** `v5.6` baseline (`extension/src/shared/constants.js`, `extension/src/shared/preop-domain.js`, `extension/src/shared/ui-helpers.js`, `extension/src/shared/cover-sheet-domain.js`)  
**Single Verification Test:** `extension/test/v57-phase-01-stiprol-substitution-domain.test.mjs`

---

## 1. Objective

Define the frozen table-driven `Agatop -> Stiprol` fallback configuration in `extension/src/shared/constants.js`, implement 100% pure substitution eligibility, exact catalog matching, and uniform batch payload building (`duongDungId` + `chiDinhDichVuKemTheo`) in `extension/src/shared/preop-domain.js`, and centralize `formatPreopActionOutcome()` in `extension/src/shared/ui-helpers.js` without introducing any `chrome.*`, DOM, or `.toISOString()` dependencies.

---

## 2. Scope

**In Scope:**
- `extension/src/shared/constants.js` (pre-op drug IDs/codes and frozen `PREOP_DRUG_SUBSTITUTIONS` table)
- `extension/src/shared/preop-domain.js` (`findDrugSubstitutionRule()`, `getNeededPreopSubstitutions()`, `selectReplacementDrugStockItem()`, updated `buildMedicineOrderEntry()`)
- `extension/src/shared/ui-helpers.js` (shared `formatPreopActionOutcome()` pure helper)
- `extension/test/v57-phase-01-stiprol-substitution-domain.test.mjs`

**Out of Scope:**
- MV3 Service Worker HTTP orchestration and lazy `kho-ton-kho` / `dm-dv-kho` network calls (Phase 02)
- Updating `popup.js` and `content-main.js` imports to consume the shared formatter (Phase 02)
- Anonymized `stiprol-flow` fixtures and legacy `v56` test reconciliation (Phase 03)

---

## 3. Dependencies

- `extension/src/shared/constants.js` (`PREOP_DRUG_ORDER_TYPE`, `PREOP_FALLBACK_PHARMACY_ID`)
- `extension/src/shared/cover-sheet-domain.js` (`isPlainObject`)

---

## 4. Requirements

### Functional
1. **Table-Driven Substitution Constants (`extension/src/shared/constants.js`):**
   - Export explicit drug identifier constants:
     - `PREOP_AGATOP_DRUG_ID = 46161`
     - `PREOP_AGATOP_DRUG_CODE = "26.13124.4"`
     - `PREOP_STIPROL_DRUG_ID = 46119`
     - `PREOP_STIPROL_DRUG_CODE = "26.13062.4"`
     - `PREOP_STIPROL_ROUTE_ID = 29` (`"4.03"` — `"Thụt hậu môn - trực tràng"`)
   - Export deeply frozen `PREOP_DRUG_SUBSTITUTIONS`:
     ```js
     export const PREOP_DRUG_SUBSTITUTIONS = Object.freeze([
       Object.freeze({
         id: "agatop_to_stiprol",
         original: Object.freeze({
           dichVuId: PREOP_AGATOP_DRUG_ID,
           ma: PREOP_AGATOP_DRUG_CODE,
           ten: "Agatop - 133ml",
         }),
         replacement: Object.freeze({
           dichVuId: PREOP_STIPROL_DRUG_ID,
           ma: PREOP_STIPROL_DRUG_CODE,
           ten: "Stiprol - 6.75g/9g",
           searchKeyword: "stip",
           soLuongChiDinh: 1,
           soLuong1Lan: 1,
           soLan1Ngay: 1,
           soNgay: 1,
           defaultDuongDungId: PREOP_STIPROL_ROUTE_ID,
           cachDung: "Thụt hậu môn - trực tràng ngày 1 lần, mỗi lần 1 tuýp",
           chiDinhDichVuKemTheo: true,
         }),
       }),
     ]);
     ```

2. **Pure Substitution Rules & Exact Selector (`extension/src/shared/preop-domain.js`):**
   - `findDrugSubstitutionRule(drugItem, rules = PREOP_DRUG_SUBSTITUTIONS)`:
     - Matches `original.dichVuId` (`parsePositiveInt(drugItem?.dichVuId ?? drugItem?.id)`) or `original.ma` (`normalizeOptionalText(drugItem?.ma ?? drugItem?.maDichVu)`). Returns the matching rule or `null`.
   - `getNeededPreopSubstitutions({ alreadyOrdered = [], toOrder = [], outOfStock = [] }, existingDrugItems = [], rules = PREOP_DRUG_SUBSTITUTIONS)`:
     - Builds sets of all `dichVuId` and `ma` present across `alreadyOrdered`, `toOrder`, and raw `existingDrugItems`.
     - Iterates `outOfStock`: for each item matching a rule via `findDrugSubstitutionRule`, skips if **either** `rule.original` **or** `rule.replacement` already exists in `alreadyOrdered`, `toOrder`, or `existingDrugItems` (preventing therapeutic duplication if `Stiprol` is already ordered on retry or later added into HIS order set `21605`).
     - Deduplicates rules by `rule.id` and returns `Array<{ rule, originalItem }>`.
   - `selectReplacementDrugStockItem(stockItems, rule, { overrideDuongDungId = null } = {})`:
     - Strictly finds the entry in `stockItems` where `parsePositiveInt(item.dichVuId ?? item.id) === rule.replacement.dichVuId || normalizeOptionalText(item.ma) === rule.replacement.ma` (never blindly picking `[0]`).
     - Returns `{ status: "missing", item: null, reason: "NOT_FOUND" }` if absent.
     - Computes:
       - `soLuongChiDinh = rule.replacement.soLuongChiDinh` (`1`)
       - `soLuong1Lan = rule.replacement.soLuong1Lan` (`1`)
       - `soLan1Ngay = rule.replacement.soLan1Ngay` (`1`)
       - `soNgay = rule.replacement.soNgay` (`1`)
       - `cachDung = rule.replacement.cachDung`
       - `duongDungId = parsePositiveInt(overrideDuongDungId) ?? parsePositiveInt(match.duongDungId) ?? parsePositiveInt(match.dsDuongDungId?.[0]) ?? rule.replacement.defaultDuongDungId`
       - `hasCatalogRoute = Boolean(parsePositiveInt(overrideDuongDungId) ?? parsePositiveInt(match.duongDungId) ?? parsePositiveInt(match.dsDuongDungId?.[0]))`
       - `chiDinhDichVuKemTheo = rule.replacement.chiDinhDichVuKemTheo` (`true`)
       - `soLuongKhaDung = Number.isFinite(Number(match.soLuongKhaDung)) ? Number(match.soLuongKhaDung) : 0`
     - Returns `{ status: soLuongKhaDung >= soLuongChiDinh ? "available" : "out_of_stock", item: normalized, hasCatalogRoute }`.

3. **Uniform Medicine Payload Entry (`extension/src/shared/preop-domain.js`):**
   - Refactor `buildMedicineOrderEntry(item, ctx, includeInteractionFields)` (called by both `buildMedicineInteractionPayload()` and `buildMedicineCreatePayload()`):
     - Resolve `duongDungId = parsePositiveInt(item.duongDungId)` and include `...(duongDungId ? { duongDungId } : {})` on the entry object (emits `duongDungId: 29` for `Stiprol` while leaving `Seduxen` / `Agatop` untouched without an extra `duongDungId` key when unset).
     - Set `nbDichVu.chiDinhDichVuKemTheo = typeof item.chiDinhDichVuKemTheo === "boolean" ? item.chiDinhDichVuKemTheo : null` (emits `true` for `Stiprol`, preserves `null` for `Seduxen` and `Agatop`).
     - Always keep `loaiDonThuoc: PREOP_DRUG_ORDER_TYPE` (`20`) regardless of `item.loaiDonThuoc` (`10` on `Stiprol`, `30` on `Seduxen`).

4. **Shared Pre-Op Outcome Formatter (`extension/src/shared/ui-helpers.js`):**
   - Export `formatPreopActionOutcome(actionKey, response, appendReconnectGuidance = (msg) => msg)` consolidating the identical logic currently duplicated in `popup.js` (lines 145–214) and `content-main.js` (lines 212–281).
   - Ensure `warnings.length > 0` returns `{ type: "warning", message: response.message || "Đã kê thuốc còn tồn kho & ký P088 (có thuốc hết tồn kho):", details: warnings }`, preserving yellow warning styling across both Popup and Floating Widget.

### Non-Functional
- Zero `chrome.*`, `window`, `document`, or `.toISOString()` calls in `constants.js`, `preop-domain.js`, and `ui-helpers.js`.
- Zero duplicate payload-building code paths between `Seduxen`/`Agatop` and `Stiprol`.

---

## 5. How to Implement

1. Update `extension/src/shared/constants.js` directly below `PREOP_SERVICE_ACTIVE_REFUND_STATES` to add `PREOP_AGATOP_*`, `PREOP_STIPROL_*`, and the deeply frozen `PREOP_DRUG_SUBSTITUTIONS` array.
2. Update `extension/src/shared/preop-domain.js`:
   - Import `PREOP_DRUG_SUBSTITUTIONS` from `./constants.js`.
   - Extract a small helper `collectExistingDrugKeys(items)` reused by `partitionOrderSet21605Items` and `getNeededPreopSubstitutions` so drug `dichVuId`/`ma` matching logic is never duplicated.
   - Implement `findDrugSubstitutionRule`, `getNeededPreopSubstitutions`, and `selectReplacementDrugStockItem`.
   - Update `buildMedicineOrderEntry` to conditionally attach `duongDungId` and propagate boolean `chiDinhDichVuKemTheo`.
3. Update `extension/src/shared/ui-helpers.js` to export `formatPreopActionOutcome(actionKey, response, appendReconnectGuidance)` with complete JSDoc and defensive null checks.

---

## 6. Files to Create / Modify

- **Modify:** `extension/src/shared/constants.js` — export Agatop/Stiprol IDs, codes, route ID, and `PREOP_DRUG_SUBSTITUTIONS`.
- **Modify:** `extension/src/shared/preop-domain.js` — add substitution eligibility/selection helpers and parameterize `buildMedicineOrderEntry`.
- **Modify:** `extension/src/shared/ui-helpers.js` — export shared `formatPreopActionOutcome`.
- **Create:** `extension/test/v57-phase-01-stiprol-substitution-domain.test.mjs` — single comprehensive verification test for Phase 01.

---

## 7. Constraints

- Do not modify `extension/src/background/*`, `extension/src/popup/*`, or `extension/src/content/*` in Phase 01.
- Do not change existing `partitionOrderSet21605Items()` return keys or existing `Seduxen`/`Agatop` payload shapes when `duongDungId` / `chiDinhDichVuKemTheo` are omitted.
- Run only `v57-phase-01-stiprol-substitution-domain.test.mjs` when verifying Phase 01.

---

## 8. Acceptance Criteria

- [x] `PREOP_DRUG_SUBSTITUTIONS` maps `Agatop - 133ml` (`46161` / `26.13124.4`) to `Stiprol - 6.75g/9g` (`46119` / `26.13062.4`) with `defaultDuongDungId: 29`, `chiDinhDichVuKemTheo: true`, `1 tuýp`, and `cachDung: "Thụt hậu môn - trực tràng ngày 1 lần, mỗi lần 1 tuýp"`.
- [x] `getNeededPreopSubstitutions()` triggers substitution **only** when `Agatop` is out of stock and neither `Agatop` nor `Stiprol` is already ordered or queued (in `toOrder`, `alreadyOrdered`, or `existingDrugItems`).
- [x] `selectReplacementDrugStockItem()` strictly matches `46119` / `"26.13062.4"`, ignores unrelated items at index `[0]`, extracts dynamic `dsDuongDungId[0]` (with `29` fallback and `hasCatalogRoute` flag), and cleanly separates `"available"`, `"out_of_stock"`, and `"missing"`.
- [x] `buildMedicineInteractionPayload()` and `buildMedicineCreatePayload()` generate a `[Seduxen, Stiprol]` batch matching `stiprol-flow` (`Seduxen`: no `duongDungId`, `chiDinhDichVuKemTheo: null`, `loaiDonThuoc: 20`; `Stiprol`: `duongDungId: 29`, `chiDinhDichVuKemTheo: true`, `loaiDonThuoc: 20`, exact `cachDung`).
- [x] `formatPreopActionOutcome()` outputs `type: "warning"` when `warnings` is non-empty and preserves existing `care`/`enema`/`medicine`/`meal`/`error` outcomes.
- [x] Static purity audit confirms zero `chrome.`, `window`, `document`, and `.toISOString()` in `constants.js`, `preop-domain.js`, and `ui-helpers.js`.

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v57-phase-01-stiprol-substitution-domain.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v57-phase-01-stiprol-substitution-domain.test.mjs`

Test cases covered:
1. `PREOP_DRUG_SUBSTITUTIONS` immutability and field verification (`46161 -> 46119`, `29`, `chiDinhDichVuKemTheo: true`).
2. `getNeededPreopSubstitutions()` matrix: Agatop in stock (`[]`), Agatop OOS (`[agatop_to_stiprol]`), Agatop already on sheet (`[]`), Stiprol already on sheet via `dichVuId` or `maDichVu` (`[]`), Stiprol already inside order set `toOrder` (`[]`).
3. `selectReplacementDrugStockItem()` exact matching (non-matching item at index `0` ignored, matching Stiprol at index `1` selected, `dsDuongDungId: [29]` vs missing `dsDuongDungId` fallback to `29` with `hasCatalogRoute: false`, `soLuongKhaDung: 0` -> `"out_of_stock"`, empty list -> `"missing"`).
4. `buildMedicineTinhTienPayload()`, `buildMedicineInteractionPayload()`, and `buildMedicineCreatePayload()` for `[Seduxen, Stiprol]` parity against `stiprol-flow` (`loaiDonThuoc: 20`, `_dichVuId`, `duongDungId: 29` only on Stiprol, `chiDinhDichVuKemTheo: true` only on Stiprol and `null` on Seduxen).
5. `formatPreopActionOutcome()` across substitution warning, duplicate enema warning, success actions, and error + `appendReconnectGuidance`.
6. Static purity check confirming zero `chrome.`, `window`, `document`, and `.toISOString()` in `constants.js`, `preop-domain.js`, and `ui-helpers.js`.
