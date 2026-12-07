# Phase 01: Cement Pre-Op Domain & View-Model

**Status:** ✅ Completed  
**Dependencies:** `v5.8` baseline (`extension/src/shared/constants.js`, `extension/src/shared/preop-domain.js`, `extension/src/shared/ui-helpers.js`)  
**Single Verification Test:** `extension/test/v59-phase-01-cement-preop-domain-and-viewmodel.test.mjs`

---

## 1. Objective

Provide pure, deterministic domain rules, view-model state computation, and clinical outcome formatting in `extension/src/shared/` to support the 1-click `CBM Bơm xi măng` pre-operative workflow (excluding Enema `09090090`, excluding `Agatop`, disabling `Stiprol` fallback, warning on pre-existing enema drugs, enforcing cross-flow button locks, and presenting explicit exclusion feedback) without any `chrome.*`, DOM, or `.toISOString()` dependencies.

---

## 2. Scope

**In Scope:**
- `extension/src/shared/constants.js` (cement pre-op message type and immutable excluded enema drug metadata)
- `extension/src/shared/preop-domain.js` (cement stage transition validation, order-set `21605` enema-drug exclusion, and pre-existing sheet enema-drug warning detection)
- `extension/src/shared/ui-helpers.js` (`computePreopPanelDisplay()` and `formatPreopActionOutcome()` updates for cement pre-op)
- `extension/test/v59-phase-01-cement-preop-domain-and-viewmodel.test.mjs`

**Out of Scope:**
- MV3 Service Worker orchestration, HTTP calls, and `chrome.storage.session` handling (`extension/src/background/*` — Phase 02)
- Toolbar Popup HTML/CSS/JS changes (`extension/src/popup/*` — Phase 03)
- Content script refactoring and file deletions (`extension/src/content/*` — Phase 03)
- Legacy test suite reconciliation and E2E fixtures (Phase 04)

---

## 3. Dependencies

- `extension/src/shared/constants.js` (`PREOP_STAGES`, `PREOP_AGATOP_DRUG_ID`, `PREOP_AGATOP_DRUG_CODE`, `PREOP_STIPROL_DRUG_ID`, `PREOP_STIPROL_DRUG_CODE`, `MESSAGE_TYPES`)
- `extension/src/shared/preop-domain.js` (`partitionOrderSet21605Items`, `validatePreopStageTransition`, `sanitizePreopSessionState`)
- `extension/src/shared/ui-helpers.js` (`computePreopPanelDisplay`, `formatPreopActionOutcome`)

---

## 4. Requirements

### Functional

1. **Cement Pre-Op Constants (`extension/src/shared/constants.js`):**
   - Define a dedicated runtime message constant for executing the 1-click cement pre-op flow inside `MESSAGE_TYPES`.
   - Define deeply frozen metadata identifying enema drugs excluded from cement pre-op (`Agatop`: `46161` / `26.13124.4` and `Stiprol`: `46119` / `26.13062.4`) so both domain filtering and warning detection share one canonical source of truth.

2. **Cement Pre-Op Pure Domain Rules (`extension/src/shared/preop-domain.js`):**
   - **Stage Transition Validation:** Extend `validatePreopStageTransition()` so the cement action is permitted when `stage === "IDLE"` or when `stage === "CARE_CREATED"` with a valid positive `toDieuTriId` (enabling both direct 1-click execution and mid-flow diversion/retry after `Chăm sóc cấp 2`), and rejected with `STAGE_VIOLATION` when `stage === "ENEMA_ORDERED"` or `stage === "COMPLETED"`.
   - **Order-Set `21605` Filtering:** Provide pure logic to filter `21605` stock items for cement pre-op by excluding `Agatop` (and any excluded enema drug matched by `dichVuId`/`id` or `ma`/`maDichVu`) while retaining all other drugs (such as `Seduxen 5mg` and any future non-enema additions) for normal `alreadyOrdered` / `toOrder` / `outOfStock` partitioning, without invoking `Stiprol` substitution.
   - **Pre-Existing Enema Drug Warning Detection:** Provide a pure helper that inspects existing drugs on a treatment sheet (`dsThuoc`) and detects if `Agatop` or `Stiprol` was already prescribed prior to running cement pre-op, returning structured detection metadata and a clear Vietnamese clinical warning reminding the clinician to review/adjust manually (without suggesting automatic deletion).
   - **Backward Compatibility:** Preserve all existing standard 3-step (`care`, `enema`, `medicine`, `meal`), diagnosis-fallback, Stiprol-substitution, and `P088` domain behaviors unchanged.

3. **View-Model & Outcome Formatting (`extension/src/shared/ui-helpers.js`):**
   - **Panel Display State (`computePreopPanelDisplay`):**
     - Expose cement button state descriptors (enabled flag and default/busy button text) alongside existing controls.
     - Enable the cement action when `hasPatient === true`, `!busy`, and `stage` is `"IDLE"` or `"CARE_CREATED"`; disable it when `!hasPatient`, `busy`, `stage === "ENEMA_ORDERED"`, or `stage === "COMPLETED"`.
     - Ensure `stage === "COMPLETED"` locks all 4 CBM buttons (`Chăm sóc cấp 2`, `Thụt tháo`, `Thuốc cbm cs`, and `CBM Bơm xi măng`) while keeping `Suất ăn` independent.
   - **Outcome Formatting (`formatPreopActionOutcome`):**
     - Support the cement action key across `success`, `warning`, and `error` outcomes.
     - On success without extra warnings, produce a clear Vietnamese confirmation summarizing completion (including `P088` signing) and explicitly stating that *Thụt tháo* and *Agatop/Stiprol* were skipped.
     - On `ok: true` with `warnings` (such as pre-existing `Agatop`/`Stiprol` on the sheet and/or v5.8 fallback diagnosis provenance), render a yellow `"warning"` outcome with an action-appropriate headline and full `details` list.
     - On `!response?.ok` (such as `OUT_OF_STOCK_ALL` or `MISSING_DIAGNOSIS`), render a `"error"` outcome with explicit message and reconnect guidance when applicable.

### Non-Functional
- Maintain 100% pure ESM across `constants.js`, `preop-domain.js`, and `ui-helpers.js` (zero `chrome.*`, `window`, `document`, or `.toISOString()`).
- Guard against prototype pollution (`__proto__`, `constructor`, `prototype`) and malformed/missing inputs across all new exports.
- Avoid duplicating drug key extraction or warning formatting logic across standard and cement helpers.

---

## 5. Constraints

- Do not modify `extension/src/background/*`, `extension/src/popup/*`, `extension/src/content/*`, or `extension/manifest.json` in Phase 01.
- Preserve existing behavior and return contracts of all pre-existing `constants.js`, `preop-domain.js`, and `ui-helpers.js` exports for standard 3-step callers.
- Verify Phase 01 using only `extension/test/v59-phase-01-cement-preop-domain-and-viewmodel.test.mjs`.

---

## 6. Acceptance Criteria

- [x] `MESSAGE_TYPES` and frozen excluded-enema-drug constants are exported from `extension/src/shared/constants.js` without altering existing constants.
- [x] Cement transition rules allow `IDLE` and `CARE_CREATED` (with valid `toDieuTriId`) and reject `ENEMA_ORDERED` and `COMPLETED` with `STAGE_VIOLATION`.
- [x] Cement `21605` filtering excludes `Agatop` (and `Stiprol` if present in a catalog), keeps `Seduxen 5mg` and other non-enema drugs intact, and triggers zero `Stiprol` substitution rules.
- [x] Pre-existing `Agatop`/`Stiprol` detection accurately identifies either drug by ID or code across real sheet drug shapes and emits a non-destructive Vietnamese warning.
- [x] `computePreopPanelDisplay()` enables the cement action strictly on `IDLE`/`CARE_CREATED` (when active and idle), disables it on `ENEMA_ORDERED`/`COMPLETED`/no-patient/busy, locks all 4 CBM buttons on `COMPLETED`, and keeps `Suất ăn` independent.
- [x] `formatPreopActionOutcome()` formats cement success (explicitly confirming skipped Thụt tháo & Agatop/Stiprol), yellow warnings, and fail-closed errors accurately.
- [x] Static purity check confirms zero `chrome.`, `window`, `document`, and `.toISOString()` in `constants.js`, `preop-domain.js`, and `ui-helpers.js`.

---

## 7. Single Comprehensive File-Based Test

**File:** `extension/test/v59-phase-01-cement-preop-domain-and-viewmodel.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v59-phase-01-cement-preop-domain-and-viewmodel.test.mjs`

Required test coverage:
1. Frozen cement constants and message type verification.
2. `validatePreopStageTransition()` matrix for the cement action across `IDLE`, `CARE_CREATED` (valid and missing/corrupt `toDieuTriId`), `ENEMA_ORDERED`, `COMPLETED`, and malformed inputs.
3. Order-set `21605` cement filtering excluding `Agatop`/`Stiprol` while retaining `Seduxen 5mg` and hypothetical additional non-enema drugs, plus zero Stiprol substitution fallback.
4. Pre-existing `Agatop` and `Stiprol` detection across `dsThuoc` shapes (`dichVuId`, `ma`, `nbDichVu.dichVuId`, `nbDichVu.dichVu.ma`) and clean empty-list handling.
5. `computePreopPanelDisplay()` across no-patient, `IDLE`, `CARE_CREATED`, `ENEMA_ORDERED`, `COMPLETED`, and busy states, confirming all 4 CBM buttons lock on `COMPLETED` while `Suất ăn` remains unaffected.
6. `formatPreopActionOutcome()` across cement success (explicit exclusion visibility), yellow warnings (pre-existing enema drug + diagnosis fallback), and error cases (`OUT_OF_STOCK_ALL`, `MISSING_DIAGNOSIS`, auth disconnect).
7. Static purity check verifying zero `chrome.`, `window`, `document`, and `.toISOString()` across `constants.js`, `preop-domain.js`, and `ui-helpers.js`.
