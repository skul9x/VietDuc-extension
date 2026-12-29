# Phase 01: Pre-Op Domain, 2-Step FSM & View-Model Migration

**Status:** ✅ Completed  
**Covers:** D1 technical-service vs. enema-drug separation, D2 2-step FSM (`IDLE -> CARE_CREATED -> COMPLETED`), D3 dead-symbol removal, legacy `ENEMA_ORDERED -> CARE_CREATED` upgrade migration, and updated view-model badges/outcome copy

---

## 1. Objective

Migrate the pure shared layer (`constants.js`, `preop-domain.js`, `ui-helpers.js`) from the legacy 3-step pre-op workflow (`IDLE -> CARE_CREATED -> ENEMA_ORDERED -> COMPLETED`) to the 2-step workflow (`IDLE -> CARE_CREATED -> COMPLETED`), remove all `09090090` (`Thụt tháo`) technical-service constants and helpers, preserve 100% of `Agatop`/`Stiprol` drug logic, and add a deterministic upgrade migration guard for legacy `ENEMA_ORDERED` session entries.

---

## 2. Scope

**In Scope:**
- `extension/src/shared/constants.js`: Remove `STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX`, `MESSAGE_TYPES.RUN_PREOP_ENEMA`, `PREOP_STAGES.ENEMA_ORDERED`, `PREOP_ENEMA_SERVICE_CODE`, and `PREOP_ENEMA_FALLBACK_ID`. Explicitly preserve `PREOP_SERVICE_ACTIVE_REFUND_STATES` (still used by `runPreopMeal`) and all `Agatop`/`Stiprol`/`CEMENT_EXCLUDED` constants.
- `extension/src/shared/preop-domain.js`: Remove technical-service Enema imports and 7 Enema-only exports; update `PREOP_TRANSITION_RULES` (`enema` removed, `medicine` gated by `CARE_CREATED`, `cement` free of `ENEMA_ORDERED` rejection branch).
- `extension/src/shared/ui-helpers.js`: Add module-private `LEGACY_ENEMA_ORDERED_STAGE = "ENEMA_ORDERED"` migration guard in `sanitizePreopSessionState()` and `computePreopPanelDisplay()`; collapse `PREOP_STAGE_DESCRIPTORS` to 3 stages (`1/2`, `2/2`, `Đã xong 2 bước CBM`); remove `enemaEnabled`/`enemaButtonText`/`DUPLICATE_ENEMA`/`PREOP_FALLBACK_ERROR_MESSAGES.enema`; update `care` and `cement` outcome strings.
- `extension/test/v520-phase-01-preop-domain-fsm-and-viewmodel.test.mjs`: Single comprehensive unit, matrix, migration, and purity test suite for Phase 01.

**Out of Scope:**
- Background services and MV3 message routing (`preop-service.js`, `his-api-service.js` — Phase 02).
- Popup HTML/CSS/JS, `guide.html`, and `README.md` edits (Phase 03).
- Fixture deletion, legacy test reconciliation, `extension/dist/` rebuild, and QA checklist (Phase 04).

---

## 3. Requirements

### Functional
1. **Constants Contract (`extension/src/shared/constants.js`):**
   - Delete `STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX`.
   - Delete `MESSAGE_TYPES.RUN_PREOP_ENEMA`.
   - Update `PREOP_STAGES` to strictly:
     ```js
     export const PREOP_STAGES = Object.freeze({
       IDLE: "IDLE",
       CARE_CREATED: "CARE_CREATED",
       COMPLETED: "COMPLETED",
     });
     ```
   - Delete `PREOP_ENEMA_SERVICE_CODE` and `PREOP_ENEMA_FALLBACK_ID`.
   - **Keep intact:** `PREOP_SERVICE_ACTIVE_REFUND_STATES` (used by `runPreopMeal` in `preop-service.js`), `PREOP_ORDER_SET_ID`, `PREOP_DRUG_ORDER_TYPE`, `PREOP_DRUG_ACTIVE_REFUND_STATES`, `PREOP_AGATOP_DRUG_ID`, `PREOP_AGATOP_DRUG_CODE`, `PREOP_STIPROL_DRUG_ID`, `PREOP_STIPROL_DRUG_CODE`, `PREOP_STIPROL_ROUTE_ID`, `PREOP_DRUG_SUBSTITUTIONS`, and `PREOP_CEMENT_EXCLUDED_DRUGS`.
2. **2-Step Pure FSM & Helper Cleanup (`extension/src/shared/preop-domain.js`):**
   - Remove `PREOP_ENEMA_FALLBACK_ID` and `PREOP_ENEMA_SERVICE_CODE` imports.
   - Update header JSDoc to describe the 2-step sequential FSM (`Chăm sóc cấp 2 -> Thuốc cbm cs`, plus 1-click `CBM Bơm xi măng` and independent `Suất ăn`).
   - Update `PREOP_TRANSITION_RULES`:
     - Remove `enema` key completely (`validatePreopStageTransition(state, "enema")` returns `{ valid: false, code: "INVALID_ACTION", message: "Thao tác chuẩn bị mổ không hợp lệ." }`).
     - `care`: unchanged (`state.stage !== PREOP_STAGES.IDLE` -> `STAGE_VIOLATION`).
     - `medicine`: require `state.stage === PREOP_STAGES.CARE_CREATED && Boolean(state.toDieuTriId)`; on violation return `{ valid: false, code: "STAGE_VIOLATION", message: "Vui lòng thực hiện bước Chăm sóc cấp 2 trước khi kê Thuốc cbm cs." }`.
     - `meal`: unchanged (`valid: true`).
     - `cement`: remove the `rawState.stage === PREOP_STAGES.ENEMA_ORDERED` rejection branch. `preop-domain.js` must contain **zero** `"ENEMA_ORDERED"` literals (keeping the migration literal strictly in `ui-helpers.js`). Retain only the current-schema corrupt-missing-ID guard `isPlainObject(rawState) && rawState.stage === PREOP_STAGES.CARE_CREATED && !parsePositiveInt(rawState.toDieuTriId)` -> `STAGE_VIOLATION`. Because `validatePreopStageTransition` calls `sanitizePreopSessionState(state)` upfront, a legacy `{ stage: "ENEMA_ORDERED", toDieuTriId: <valid> }` migrates to `CARE_CREATED` (`cement` & `medicine` valid), while a legacy `{ stage: "ENEMA_ORDERED", toDieuTriId: null|0 }` self-heals to `IDLE` (`care` & `cement` valid, `medicine` rejected with `STAGE_VIOLATION`). Permit `state.stage === PREOP_STAGES.IDLE` and `state.stage === PREOP_STAGES.CARE_CREATED && Boolean(state.toDieuTriId)`. Reject `COMPLETED` with existing `STAGE_VIOLATION` message.
   - Update `validatePreopStageTransition` JSDoc parameter description to `"care" | "medicine" | "meal" | "cement"` (removing `"enema"`).
   - Delete these 7 technical-service Enema-only exports:
     - `selectEnemaServiceItem`
     - `selectWardExecutionRoom`
     - `selectPreferredPaymentType`
     - `resolvePreferredPaymentTypeId`
     - `hasExistingEnemaOrder`
     - `buildEnemaTinhTienPayload`
     - `buildEnemaCreatePayload`
   - **Keep intact (zero modification):** `isCementExcludedDrug`, `filterOrderSet21605ItemsForCement`, `partitionOrderSet21605ItemsForCement`, `detectPreExistingCementEnemaDrugs`, `partitionOrderSet21605Items`, `findDrugSubstitutionRule`, `getNeededPreopSubstitutions`, `selectReplacementDrugStockItem`, `buildStiprolFallbackItem`, and all Care/Meal/Diagnosis/P088/Session-pruning exports.
3. **Safe Upgrade Migration & View-Model (`extension/src/shared/ui-helpers.js`):**
   - Define module-private constant:
     ```js
     const LEGACY_ENEMA_ORDERED_STAGE = "ENEMA_ORDERED";
     ```
     (Used strictly for upgrade migration; never exported or exposed in `PREOP_STAGES`.)
   - Update `sanitizePreopSessionState(raw)` using strict upfront-migration + post-migration validation order:
     1. Normalize `const normalizedRawStage = raw.stage === LEGACY_ENEMA_ORDERED_STAGE ? PREOP_STAGES.CARE_CREATED : raw.stage;`.
     2. Validate `normalizedRawStage` against `VALID_STAGE_SET` (fallback to `PREOP_STAGES.IDLE`).
     3. Run the `toDieuTriId` self-heal (`stage === PREOP_STAGES.CARE_CREATED && !toDieuTriId` -> `PREOP_STAGES.IDLE`, `toDieuTriId = null`, `thoiGianYLenh = null`).
     - If `stage === PREOP_STAGES.CARE_CREATED && toDieuTriId`, preserve `toDieuTriId`, `thoiGianYLenh`, `templateCase`, `mealOrderedDates`, `pendingMealsByDate`, and `updatedAt` verbatim.
     - Update JSDoc to document the legacy `ENEMA_ORDERED -> CARE_CREATED` upgrade migration.
   - Update `PREOP_STAGE_DESCRIPTORS`:
     - `IDLE`: `{ stageBadgeText: "Bước 1/2: Chờ CS cấp 2", stageBadgeTone: "badge-muted" }`
     - `CARE_CREATED`: `{ stageBadgeText: "Bước 2/2: Chờ Thuốc & ký", stageBadgeTone: "badge-warn" }`
     - `COMPLETED`: `{ stageBadgeText: "Đã xong 2 bước CBM", stageBadgeTone: "badge-ok" }`
     - Delete `ENEMA_ORDERED`.
   - Update `computePreopPanelDisplay(state = {})`:
     - Map `rawStage === LEGACY_ENEMA_ORDERED_STAGE` -> `"CARE_CREATED"` before validating against `PREOP_STAGE_DESCRIPTORS`.
     - Remove `enemaButtonText` and `enemaEnabled` from both the `!hasPatient` and `hasPatient` return objects.
     - Change `medicineEnabled` from `stage === "ENEMA_ORDERED" && !busy` to `stage === "CARE_CREATED" && !busy`.
     - Keep `careToggleDisabled: !isIdle || busy`, `careDateDisabled: !isIdle || busy`, `careEnabled: isIdle && !busy`, `cementEnabled: (stage === "IDLE" || stage === "CARE_CREATED") && !busy`, `mealEnabled: !busy && !mealAlreadyOrderedForSelectedDate`, `mealDateDisabled: busy`.
   - Update `PREOP_FALLBACK_ERROR_MESSAGES`: remove `enema` entry.
   - Update `buildPreopWarningFallbackHeadline(actionKey, response)`:
     - `care`: ``Đã tạo Chăm sóc cấp 2${idSuffix} — tiếp theo: Thuốc cbm cs (lưu ý):``
     - Delete `enema` branch.
     - `cement`: ``Đã hoàn tất CBM Bơm xi măng${idSuffix} & ký P088 (đã bỏ qua Agatop/Stiprol — lưu ý):``
   - Update `formatPreopActionOutcome(actionKey, response, appendReconnectGuidance)`:
     - Remove the `response.code === "DUPLICATE_ENEMA"` special branch (keep generic `if (response.warning === true)` returning `{ type: "warning", message: explicitMessage || "Thao tác chuẩn bị mổ hoàn tất (có lưu ý):", details: warnings }`).
     - Update `care` success default: ``Đã tạo Chăm sóc cấp 2${idSuffix} — tiếp theo: Thuốc cbm cs.``
     - Delete `enema` success branch.
     - Update `cement` success default: ``Đã hoàn tất CBM Bơm xi măng${idSuffix} & ký Tờ điều trị (P088) thành công (đã bỏ qua Agatop/Stiprol).``
     - Update JSDoc to remove stale Floating Widget wording.

### Non-Functional
- **Purity:** Zero `window`, `document`, `chrome.*`, `.toISOString()`, or `innerHTML` in `constants.js`, `preop-domain.js`, and `ui-helpers.js`.
- **Import Boundary:** `ui-helpers.js` imports strictly from `./constants.js` and `./url-parser.js`.
- **No Unintended Removals:** Zero edits to `Agatop`, `Stiprol`, `PREOP_DRUG_SUBSTITUTIONS`, `PREOP_CEMENT_EXCLUDED_DRUGS`, or `PREOP_SERVICE_ACTIVE_REFUND_STATES`.

---

## 4. How to Implement

1. Edit `extension/src/shared/constants.js`:
   - Delete `STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX`.
   - Delete `MESSAGE_TYPES.RUN_PREOP_ENEMA`.
   - Delete `PREOP_STAGES.ENEMA_ORDERED`.
   - Delete `PREOP_ENEMA_SERVICE_CODE` and `PREOP_ENEMA_FALLBACK_ID`.
   - Confirm `PREOP_SERVICE_ACTIVE_REFUND_STATES` and all `Agatop`/`Stiprol`/Cement constants remain untouched.
2. Edit `extension/src/shared/preop-domain.js`:
   - Delete `PREOP_ENEMA_FALLBACK_ID` and `PREOP_ENEMA_SERVICE_CODE` from the import block.
   - Update header JSDoc and `PREOP_TRANSITION_RULES` (`care`, `medicine`, `meal`, `cement`; remove `enema`).
   - Delete `selectEnemaServiceItem`, `selectWardExecutionRoom`, `selectPreferredPaymentType`, `resolvePreferredPaymentTypeId`, `hasExistingEnemaOrder`, `buildEnemaTinhTienPayload`, and `buildEnemaCreatePayload` (lines ~1569–1842).
   - Confirm zero references to `PREOP_ENEMA_*` or `ENEMA_ORDERED` remain in `preop-domain.js`.
3. Edit `extension/src/shared/ui-helpers.js`:
   - Add `const LEGACY_ENEMA_ORDERED_STAGE = "ENEMA_ORDERED";` near `VALID_STAGE_SET`.
   - Apply upgrade migration in `sanitizePreopSessionState(raw)`.
   - Update `PREOP_STAGE_DESCRIPTORS`, `computePreopPanelDisplay()`, `PREOP_FALLBACK_ERROR_MESSAGES`, `buildPreopWarningFallbackHeadline()`, and `formatPreopActionOutcome()`.
4. Create `extension/test/v520-phase-01-preop-domain-fsm-and-viewmodel.test.mjs` covering all acceptance criteria below.

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Modify | `extension/src/shared/constants.js` | Remove `RECEPTION_COUNTER_ORIGIN_PREFIX`, `RUN_PREOP_ENEMA`, `ENEMA_ORDERED`, `PREOP_ENEMA_*`; preserve `PREOP_SERVICE_ACTIVE_REFUND_STATES` and all drug constants |
| Modify | `extension/src/shared/preop-domain.js` | Remove 7 Enema technical-service exports; update `PREOP_TRANSITION_RULES` to 2-step FSM (`IDLE -> CARE_CREATED -> COMPLETED`) |
| Modify | `extension/src/shared/ui-helpers.js` | Add `ENEMA_ORDERED -> CARE_CREATED` upgrade migration; update `PREOP_STAGE_DESCRIPTORS`, `computePreopPanelDisplay()`, and `formatPreopActionOutcome()` |
| Create | `extension/test/v520-phase-01-preop-domain-fsm-and-viewmodel.test.mjs` | Single comprehensive unit, matrix, migration, and purity test suite for Phase 01 |

---

## 6. Dependencies

- Existing `v5.19` codebase (`extension/src/shared/constants.js`, `preop-domain.js`, `ui-helpers.js`).
- Zero new runtime or dev dependencies.

---

## 7. Constraints

- Keep `extension/manifest.json` untouched.
- Keep `PREOP_SERVICE_ACTIVE_REFUND_STATES` in `constants.js` (consumed by `runPreopMeal`).
- Do not remove or alter any `Agatop`/`Stiprol` drug substitution or Cement drug-exclusion constant or helper.
- Keep `LEGACY_ENEMA_ORDERED_STAGE` module-private in `ui-helpers.js` (never exported).
- Preserve `ui-helpers.js` import boundary (`./constants.js` and `./url-parser.js` only).

---

## 8. Acceptance Criteria

1. `PREOP_STAGES` is frozen with strictly 3 keys (`IDLE`, `CARE_CREATED`, `COMPLETED`); `MESSAGE_TYPES.RUN_PREOP_ENEMA`, `STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX`, `PREOP_ENEMA_SERVICE_CODE`, and `PREOP_ENEMA_FALLBACK_ID` are `undefined` / absent.
2. `PREOP_SERVICE_ACTIVE_REFUND_STATES`, `PREOP_AGATOP_*`, `PREOP_STIPROL_*`, `PREOP_DRUG_SUBSTITUTIONS`, and `PREOP_CEMENT_EXCLUDED_DRUGS` are preserved verbatim.
3. All 7 technical-service Enema exports are absent from `preop-domain.js`, while all `Agatop -> Stiprol` and Cement drug-exclusion exports work identically to `v5.19`.
4. `validatePreopStageTransition()` rejects `"enema"` with `INVALID_ACTION`, allows `"medicine"` strictly from `CARE_CREATED` with valid `toDieuTriId` (including migrated legacy `"ENEMA_ORDERED"`), and allows `"cement"` from `IDLE` or `CARE_CREATED` with valid `toDieuTriId`.
5. `sanitizePreopSessionState()` migrates legacy `"ENEMA_ORDERED"` + valid `toDieuTriId` -> `CARE_CREATED` without dropping metadata, and self-heals `"ENEMA_ORDERED"` without `toDieuTriId` -> `IDLE`.
6. `computePreopPanelDisplay()` omits `enemaEnabled`/`enemaButtonText`, renders 2-step badges (`Bước 1/2`, `Bước 2/2`, `Đã xong 2 bước CBM`), enables `medicine` at `CARE_CREATED`, and cross-locks all 3 CBM buttons at `COMPLETED`.
7. `formatPreopActionOutcome()` contains zero `"Thụt tháo"` / `"DUPLICATE_ENEMA"` strings and emits `"tiếp theo: Thuốc cbm cs"` (for `care`) and `"(đã bỏ qua Agatop/Stiprol)"` (for `cement`).
8. Phase 01 test suite passes 100% (0 failures, 0 skipped) once implemented.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v520-phase-01-preop-domain-fsm-and-viewmodel.test.mjs`
- **Required Verification Coverage (`node:test` + `node:assert/strict`):**
  1. **Constants contract:** verifies exact 3-key frozen `PREOP_STAGES`, absence of `RUN_PREOP_ENEMA` / `ENEMA_ORDERED` / `PREOP_ENEMA_SERVICE_CODE` / `PREOP_ENEMA_FALLBACK_ID` / `RECEPTION_COUNTER_ORIGIN_PREFIX`, and preservation of `PREOP_SERVICE_ACTIVE_REFUND_STATES`, `PREOP_AGATOP_*`, `PREOP_STIPROL_*`, `PREOP_DRUG_SUBSTITUTIONS`, and `PREOP_CEMENT_EXCLUDED_DRUGS`.
  2. **2-step transition matrix:** iterates every combination of `{ IDLE, CARE_CREATED (valid ID), CARE_CREATED (missing ID), COMPLETED, legacy "ENEMA_ORDERED" (valid ID), legacy "ENEMA_ORDERED" (missing ID) }` × `{ "care", "enema", "medicine", "cement", "meal" }`, asserting exact `valid` and `code` (`INVALID_ACTION` for `"enema"`, `STAGE_VIOLATION` for invalid transitions). Explicitly verify: legacy `"ENEMA_ORDERED"` (missing ID) yields `care` -> `valid: true`, `cement` -> `valid: true` (self-healed to `IDLE`), `medicine` -> `STAGE_VIOLATION`, `enema` -> `INVALID_ACTION`, `meal` -> `valid: true`; current `CARE_CREATED` (missing ID) rejects `cement` with `STAGE_VIOLATION`.
  3. **Upgrade migration (`sanitizePreopSessionState`):** verifies legacy `{ stage: "ENEMA_ORDERED", toDieuTriId: 1281905, thoiGianYLenh: "2026-12-29 08:00:00", templateCase: "co", mealOrderedDates: ["2026-12-30"], pendingMealsByDate: {...}, updatedAt: 123456 }` migrates cleanly to `stage: "CARE_CREATED"` preserving every field; verifies missing/zero/non-numeric `toDieuTriId` self-heals to `IDLE`.
  4. **Namespace & drug-logic preservation:** asserts all 7 deleted technical-service exports are `undefined` on `import * as preopDomain from "../src/shared/preop-domain.js"`; verifies `partitionOrderSet21605Items()`, `getNeededPreopSubstitutions()`, `filterOrderSet21605ItemsForCement()`, `partitionOrderSet21605ItemsForCement()`, and `detectPreExistingCementEnemaDrugs()` behave identically on `Seduxen 5mg` + `Agatop` + `Stiprol` inputs.
  5. **View-model matrix (`computePreopPanelDisplay`):** tests `!hasPatient`, `IDLE`, `CARE_CREATED`, `COMPLETED`, un-sanitized legacy `"ENEMA_ORDERED"`, and `busy` states; verifies `"enemaEnabled" in display === false`, `"enemaButtonText" in display === false`, exact 2-step badge texts/tones, `medicineEnabled` strictly at `CARE_CREATED && !busy`, `cementEnabled` at `(IDLE | CARE_CREATED) && !busy`, and `mealEnabled` independent.
  6. **Outcome formatting (`formatPreopActionOutcome`):** tests `care` success/warning (`tiếp theo: Thuốc cbm cs`), `medicine` success/warning/error, `cement` success/warning (`đã bỏ qua Agatop/Stiprol`, zero `"Thụt tháo"`), `meal` success/warning, and verifies `response.code === "DUPLICATE_ENEMA"` no longer triggers an Enema-specific message.
  7. **Static purity & import-boundary checks:** asserts zero `window`, `document`, `chrome.*`, `.toISOString()`, or `innerHTML` in `constants.js`, `preop-domain.js`, and `ui-helpers.js`; asserts `ui-helpers.js` imports strictly from `./constants.js` and `./url-parser.js`; asserts `"ENEMA_ORDERED"` appears only once as `LEGACY_ENEMA_ORDERED_STAGE` in `ui-helpers.js`.
