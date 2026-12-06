# Phase 02: Background Lazy Fallback, Pre-Flight Guard & P088 Self-Healing

**Status:** ✅ Completed  
**Dependencies:** Phase 01 (`extension/src/shared/constants.js`, `extension/src/shared/preop-domain.js`, `extension/src/shared/ui-helpers.js`)  
**Single Verification Test:** `extension/test/v58-phase-02-diagnosis-fallback-service-and-self-heal.test.mjs`

---

## 1. Objective

Wire the Phase 01 multi-tier diagnosis resolver into `extension/src/background/preop-service.js` with lazy zero-happy-path-overhead fetching, pre-flight `MISSING_DIAGNOSIS` fail-fast validation prior to treatment sheet creation, idempotent diagnosis self-healing inside `signTreatmentSheetP088()`, and transparent yellow provenance warnings surfaced identically in both the Toolbar Popup and Floating Widget.

---

## 2. Scope

**In Scope:**
- `extension/src/background/preop-service.js` (lazy cross-ward and `nb-benh-an-to-bia/{id}` fallback orchestration, pre-flight guard in `runPreopCareLevel2()` and `runPreopMeal()`, diagnosis self-healing inside `signTreatmentSheetP088()`, and provenance warning emission across flows)
- `extension/src/popup/popup.js` and `extension/src/content/content-main.js` (only if adjustments are needed so non-medicine warning outcomes and provenance details render consistently via `formatPreopActionOutcome()`)
- `extension/test/v58-phase-02-diagnosis-fallback-service-and-self-heal.test.mjs`

**Out of Scope:**
- Adding new UI inputs, ICD search pickers, or layout elements in `popup.html`, `popup.css`, or `floating-widget.js`
- Creating anonymized fixture suites, reconciling legacy `v56`/`v57` tests, or writing manual QA checklists (Phase 03)

---

## 3. Dependencies

- Phase 01 pure helpers in `extension/src/shared/preop-domain.js` and `extension/src/shared/ui-helpers.js`
- Existing `requestHisApi()` and `readValidatedSigner()` in `extension/src/background/cover-sheet-service.js`

---

## 4. Requirements

### Functional

1. **Lazy Multi-Source Context Resolution (`extension/src/background/preop-service.js`):**
   - Preserve zero extra HTTP requests on the happy path: when Tier 1 (same-ward `nb-to-dieu-tri/tong-hop` sheet) or Tier 2 (`noiTruDetail.dsCdChinh`) already yields a valid primary diagnosis with `{ ma, ten }` metadata, make **0** calls to cross-ward `tong-hop` or `nb-benh-an-to-bia/{id}`.
   - When Tiers 1–2 yield no valid primary diagnosis, lazily fetch cross-ward sheets (`GET /api/his/v1/nb-to-dieu-tri/tong-hop?nbDotDieuTriId={id}&dsLoai=10`, omitting `dsKhoaChiDinhId`).
   - When primary diagnosis is still missing, or when an existing resolved diagnosis has `needsMetadataLookup === true` (bare ID without `{ ma, ten }`), lazily fetch `GET /api/his/v1/nb-benh-an-to-bia/{id}` to hydrate admission/clinic ICD metadata before falling back to `patientDetail.nbTongKetRaVien`.
   - Fail closed immediately on any authentication/permission error (`401`/`403`/`UNAUTHORIZED`/`NO_TOKEN`/`INVALID_TOKEN`) during lazy lookups; tolerate non-auth errors on optional fallback endpoints by continuing to remaining already-loaded sources (such as `noiTruDetail.dsCdVaoVien` or `patientDetail.nbTongKetRaVien`).

2. **Pre-Flight Fail-Fast Guard Before Sheet Creation (`runPreopCareLevel2` & `runPreopMeal`):**
   - After resolving clinical context and diagnosis (and before calling `ton-tai-to-dieu-tri` or `POST /api/his/v1/nb-to-dieu-tri`), verify that the resolved diagnosis is valid (`dsCdChinhId.length > 0`).
   - If all tiers are empty: abort immediately with `{ ok: false, code: "MISSING_DIAGNOSIS", message: "Bệnh nhân chưa có chẩn đoán nào trên HIS (kể cả CĐ vào viện) — vui lòng nhập chẩn đoán trước khi tạo tờ điều trị.", pipelineState }`, leaving `chrome.storage.session` untouched (`IDLE` / no `pendingMealsByDate` entry) and issuing zero `POST /api/his/v1/nb-to-dieu-tri` calls.

3. **Self-Healing Diagnosis Backfill in `signTreatmentSheetP088()`:**
   - Preserve the existing `phieu-in` pre-check idempotency: if `P088` is already signed (`already_signed`), return immediately without reading or patching diagnosis.
   - When `P088` is unsigned, inspect `editorData.dsToDieuTri[0]` returned by `GET /api/his/v1/nb-to-dieu-tri/to-dieu-tri/{toDieuTriId}`.
   - If the treatment sheet has a missing primary diagnosis:
     - Lazily resolve the patient's diagnosis via the same 4-tier cascade (reusing caller-provided clinical context when available in `runPreopMeal()` to avoid duplicate `patientDetail`/`noiTruDetail` fetches, and loading context when called from `runPreopMedicine()` or directly).
     - If all tiers remain empty, fail closed with `{ ok: false, code: "MISSING_DIAGNOSIS", message: "..." }` prior to `PATCH /nb-to-dieu-tri` and `POST /nv-lich-su-ky/trinh-ky`, preserving `ENEMA_ORDERED` / `pendingMealsByDate` so the clinician can retry cleanly after entering a diagnosis on HIS.
     - If a valid diagnosis is resolved, persist it onto the treatment sheet via `PATCH /api/his/v1/nb-to-dieu-tri/{toDieuTriId}`, reflect the healed diagnosis in `editorData` / `patchItem` so `PATCH /api/his/v1/nb-to-dieu-tri` and `POST /api/his/v1/nv-lich-su-ky/trinh-ky` always carry full diagnosis arrays and text (even if HIS returns a bare entity on `PATCH`), and return provenance metadata (`diagnosisFallback` / `warnings`) in the sign result.

4. **Provenance Warning Emission & Popup / Floating Widget Parity:**
   - Emit deduplicated yellow provenance warnings in `warnings` from `runPreopCareLevel2()`, `runPreopMedicine()`, and `runPreopMeal()` whenever a fallback diagnosis tier or `P088` self-healing backfill was applied.
   - In `runPreopMedicine()`, append diagnosis provenance warnings alongside any existing stock/Stiprol warnings without overwriting Stiprol `message` or `substitutedItems`.
   - Ensure both `popup.js` and `content-main.js` render these yellow warnings and details cleanly via `formatPreopActionOutcome()` with zero HIS page reloads and identical visual semantics.

### Non-Functional
- Preserve `chrome.storage.session` `TRUSTED_CONTEXTS` isolation, per-patient `preopInFlightMap` locking, `runWithPreopStorageLock`, and timezone-safe local timestamps.
- Ensure no sensitive credentials (JWTs, raw tokens) are stored in `pipelineState` or returned in warning metadata.

---

## 5. Constraints

- Do not modify `extension/manifest.json` or add UI form controls/ICD search inputs in `popup.html` or `floating-widget.js`.
- Do not fabricate default ICD codes anywhere in `preop-service.js`.
- Do not run legacy test suites during Phase 02 verification; run only `extension/test/v58-phase-02-diagnosis-fallback-service-and-self-heal.test.mjs`.

---

## 6. Acceptance Criteria

- [x] Happy path (`latestSheet` or `noiTruDetail.dsCdChinh` populated with `{ ma, ten }`) performs **0** extra requests to cross-ward `tong-hop` or `nb-benh-an-to-bia/{id}`.
- [x] First-sheet creation in `runPreopCareLevel2()` and `runPreopMeal()` succeeds using admission diagnosis (`dsCdVaoVien`), cross-ward sheet, `nb-benh-an-to-bia/{id}`, or `nbTongKetRaVien` when current-ward sheets and `dsCdChinh` are empty, and returns yellow provenance warnings.
- [x] Completely blank patient triggers pre-flight `MISSING_DIAGNOSIS` in both `runPreopCareLevel2()` and `runPreopMeal()` with `0` `POST /api/his/v1/nb-to-dieu-tri` calls and unchanged session state.
- [x] `signTreatmentSheetP088()` detects an empty-diagnosis sheet (in both `runPreopMedicine()` from `ENEMA_ORDERED` and `runPreopMeal()` retry from `pendingMealsByDate`), backfills diagnosis via `PATCH /nb-to-dieu-tri/{id}`, preserves diagnosis across bare-entity `PATCH /nb-to-dieu-tri` into `POST /nv-lich-su-ky/trinh-ky`, and returns provenance warnings (coexisting cleanly with Stiprol substitution warnings).
- [x] Truly blank chart during `signTreatmentSheetP088()` fails closed with `MISSING_DIAGNOSIS` without calling `trinh-ky` and without corrupting `ENEMA_ORDERED` or `pendingMealsByDate`.
- [x] Auth failures during lazy fallback (`401`/`403`/`UNAUTHORIZED`) fail closed immediately; Popup and Floating Widget render yellow warning outcomes identically via `formatPreopActionOutcome()`.

---

## 7. Single Comprehensive File-Based Test

**File:** `extension/test/v58-phase-02-diagnosis-fallback-service-and-self-heal.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v58-phase-02-diagnosis-fallback-service-and-self-heal.test.mjs`

Required test coverage:
1. Happy-path zero-extra-traffic check (asserting `0` calls to unfiltered `tong-hop` and `nb-benh-an-to-bia`).
2. `runPreopCareLevel2()` and `runPreopMeal()` succeeding via admission diagnosis (`dsCdVaoVien`), cross-ward sheet, and bare-ID `nb-benh-an-to-bia` hydration with expected `warnings`.
3. Pre-flight `MISSING_DIAGNOSIS` fail-fast on blank patient (`0` `POST /nb-to-dieu-tri`, `IDLE` / empty `pendingMealsByDate` preserved).
4. `signTreatmentSheetP088()` self-healing via `runPreopMedicine()` (including combined Stiprol substitution + diagnosis backfill warnings and bare-entity `PATCH` preservation) and via `runPreopMeal()` retry (`pendingMealsByDate` recovery), plus fail-closed `MISSING_DIAGNOSIS` when blank and `already_signed` skip.
5. Auth error fail-closed during lazy fallback and Popup + Floating Widget outcome rendering parity.
