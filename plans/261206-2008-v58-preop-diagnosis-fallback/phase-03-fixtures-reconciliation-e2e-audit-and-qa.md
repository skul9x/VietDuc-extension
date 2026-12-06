# Phase 03: Anonymized Fixtures, Legacy Reconciliation, E2E Audit & QA Checklist

**Status:** ✅ Completed  
**Dependencies:** Phase 01, Phase 02  
**Single Verification Test:** `extension/test/v58-phase-03-diagnosis-fallback-e2e-and-audit.test.mjs`

---

## 1. Objective

Deliver anonymized regression fixtures covering real-world missing-diagnosis scenarios, reconcile any legacy `v56`/`v57` test mock routers impacted by lazy diagnosis fallback or action-aware warning formatting, verify complete end-to-end replay and static security/purity audits in a single test file, confirm a clean full test suite run (`0` failures, `0` skipped), and publish the Vietnamese manual QA checklist.

---

## 2. Scope

**In Scope:**
- Anonymized JSON fixtures under `extension/test/fixtures/preop-diagnosis-fallback/`
- Reconciliation of any impacted legacy `v56` / `v57` test files under `extension/test/` (strictly preserving all existing clinical, auth, and security assertions)
- `extension/test/v58-phase-03-diagnosis-fallback-e2e-and-audit.test.mjs`
- `docs/CHECKLIST-v58-preop-diagnosis-fallback.md`
- Full regression run (`npm --prefix extension test`)

**Out of Scope:**
- Adding new production features or UI controls (such as an in-extension ICD search picker)
- Modifying `extension/manifest.json` or `extension/package.json` runtime dependencies

---

## 3. Dependencies

- Completed Phase 01 (`constants.js`, `preop-domain.js`, `ui-helpers.js`) and Phase 02 (`preop-service.js`, `popup.js`, `content-main.js`)
- Existing `extension/test/fixtures/preop-597314/` and `extension/test/fixtures/stiprol-594809/` baselines

---

## 4. Requirements

### Functional

1. **Anonymized Diagnosis-Fallback Fixtures (`extension/test/fixtures/preop-diagnosis-fallback/`):**
   - Provide clean, deterministic, PII/JWT-scrubbed JSON fixtures modeling:
     - Newly admitted inpatient with empty current-ward `tong-hop` sheets and empty `noiTruDetail.dsCdChinh`, carrying populated `dsCdVaoVien` / `dsCdVaoVienKemTheo`.
     - Inter-departmentally transferred patient with empty current-ward sheets and populated prior-ward sheet in `nb-to-dieu-tri/tong-hop`.
     - Bare-ID `noi-tru` fixture (`dsCdChinhId` without `dsCdChinh` objects) paired with a `nb-benh-an-to-bia` fixture providing ICD `{ id, ma, ten }`.
     - Empty-diagnosis `nb-to-dieu-tri/to-dieu-tri/{id}` editor fixture for `P088` self-healing replay.
     - Completely blank diagnosis patient fixture (`dsCdChinh`, `dsCdVaoVien`, `nb-benh-an-to-bia`, `nbTongKetRaVien` all empty) for fail-fast verification.

2. **Legacy Test Reconciliation (Strict Non-Weakening Policy):**
   - Run the full test suite and update only mock HTTP routers or warning assertions in existing `v56` / `v57` suites if they legitimately fail due to new lazy fallback routes (`nb-to-dieu-tri/tong-hop` without `dsKhoaChiDinhId`, `nb-benh-an-to-bia/{id}`, `PATCH /nb-to-dieu-tri/{id}`) or action-aware warning headlines.
   - Never relax or delete existing assertions covering `TRUSTED_CONTEXTS`, auth fail-closed behavior, stage-machine locks, Stiprol substitution, or `P088` payload integrity.

3. **End-to-End Replay & Static Security/Purity Audits (`extension/test/v58-phase-03-diagnosis-fallback-e2e-and-audit.test.mjs`):**
   - Replay the full 4-step clinical sequence (`Chăm sóc cấp 2 → Thụt tháo → Thuốc cbm cs → Suất ăn`) for an admission-diagnosis-only patient end-to-end against the anonymized fixtures, asserting every created sheet and signed `P088` `trinh-ky` payload carries complete ICD diagnosis arrays/descriptions and yellow provenance warnings propagate to UI formatting.
   - Replay recovery of a pre-existing empty-diagnosis treatment sheet stuck at `ENEMA_ORDERED` and a `pendingMealsByDate` meal sheet, verifying self-healing `PATCH` + `P088` signature completion.
   - Replay a 100%-blank patient across `Chăm sóc cấp 2` and `Suất ăn`, verifying `MISSING_DIAGNOSIS` fail-fast with zero orphan sheets created.
   - Perform static audits across `extension/src/` and `extension/test/fixtures/preop-diagnosis-fallback/`:
     - Zero `setAccessLevel` or `TRUSTED_AND_UNTRUSTED_CONTEXTS` usage.
     - Zero `.toISOString()` in `preop-domain.js` and `preop-service.js`.
     - Zero `chrome.*`, `window`, or `document` references in `shared/` (`constants.js`, `preop-domain.js`, `ui-helpers.js`).
     - Zero real JWTs (`eyJ...`) or unmasked patient/clinician PII in new fixtures.

4. **Manual QA Checklist (`docs/CHECKLIST-v58-preop-diagnosis-fallback.md`):**
   - Author a concise Vietnamese manual verification checklist covering: (a) happy path with zero extra network calls, (b) newly admitted patient with only admission/clinic/ER diagnosis completing all 4 pre-op buttons + yellow provenance notice, (c) transferred patient inheriting prior-ward diagnosis, (d) self-healing an existing empty-diagnosis sheet on `Thuốc cbm cs` / `Suất ăn` retry, and (e) clean `MISSING_DIAGNOSIS` block on a 100%-blank chart.

### Non-Functional
- Full regression suite (`npm --prefix extension test`) must pass 100% with `0` failures and `0` skipped tests.

---

## 5. Constraints

- Keep all fixtures strictly synthetic and PII/JWT-free.
- Do not modify `extension/manifest.json` or introduce external test/runtime npm dependencies.

---

## 6. Acceptance Criteria

- [x] Anonymized JSON fixtures exist under `extension/test/fixtures/preop-diagnosis-fallback/` and pass all static PII/JWT checks.
- [x] `extension/test/v58-phase-03-diagnosis-fallback-e2e-and-audit.test.mjs` passes all E2E replay and static audit assertions.
- [x] Any impacted legacy `v56`/`v57` tests are cleanly reconciled without weakening security or clinical invariants.
- [x] Full suite `npm --prefix extension test` passes with `0` failures and `0` skipped tests.
- [x] `docs/CHECKLIST-v58-preop-diagnosis-fallback.md` is published and covers all 5 clinical verification scenarios.

---

## 7. Single Comprehensive File-Based Test

**File:** `extension/test/v58-phase-03-diagnosis-fallback-e2e-and-audit.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v58-phase-03-diagnosis-fallback-e2e-and-audit.test.mjs` (followed by full regression `npm --prefix extension test`)

Required test coverage:
1. Full 4-step E2E replay (`care → enema → medicine → meal`) using admission-diagnosis-only anonymized fixtures, asserting complete diagnosis in `POST /nb-to-dieu-tri` and `POST /nv-lich-su-ky/trinh-ky` (`P088`) payloads and yellow provenance warning output.
2. Self-healing E2E replay for an existing empty-diagnosis sheet (`ENEMA_ORDERED` + `pendingMealsByDate`) and fail-fast `MISSING_DIAGNOSIS` replay on a 100%-blank patient fixture.
3. Static security, MV3 purity, `.toISOString()`, and PII/JWT fixture hygiene audits.
