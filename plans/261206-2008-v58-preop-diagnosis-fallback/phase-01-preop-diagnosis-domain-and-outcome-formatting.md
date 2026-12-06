# Phase 01: Pre-Op Diagnosis Domain & Outcome Formatting

**Status:** ✅ Completed  
**Dependencies:** `v5.7` baseline (`extension/src/shared/constants.js`, `extension/src/shared/preop-domain.js`, `extension/src/shared/ui-helpers.js`, `extension/src/shared/cover-sheet-domain.js`)  
**Single Verification Test:** `extension/test/v58-phase-01-diagnosis-domain-and-formatter.test.mjs`

---

## 1. Objective

Provide pure, deterministic domain logic for 4-tier cascade diagnosis resolution within the same treatment episode, treatment-sheet diagnosis completeness checking, create/backfill/P088 payload synthesis and preservation, and action-aware yellow provenance outcome formatting across `extension/src/shared/constants.js`, `extension/src/shared/preop-domain.js`, and `extension/src/shared/ui-helpers.js` without any `chrome.*`, DOM, or `.toISOString()` dependencies.

---

## 2. Scope

**In Scope:**
- `extension/src/shared/constants.js` (shared diagnosis source / error-code constants if needed by domain and service layers)
- `extension/src/shared/preop-domain.js` (multi-tier diagnosis resolver, sheet diagnosis completeness check, create/backfill/P088 payload updates, and bare-entity merge preservation)
- `extension/src/shared/ui-helpers.js` (action-aware warning headline handling in `formatPreopActionOutcome()`)
- `extension/test/v58-phase-01-diagnosis-domain-and-formatter.test.mjs`

**Out of Scope:**
- MV3 Service Worker HTTP orchestration, lazy network calls, and `chrome.storage.session` handling (`extension/src/background/*` — Phase 02)
- Popup and Content Script wiring (`extension/src/popup/*`, `extension/src/content/*` — Phase 02)
- Anonymized JSON fixtures and legacy `v56`/`v57` test reconciliation (Phase 03)

---

## 3. Dependencies

- `extension/src/shared/constants.js` (`PREOP_CARE_LEVEL_ID`, `PREOP_TREATMENT_SHEET_TYPE`, `TREATMENT_SHEET_REPORT_ID`)
- `extension/src/shared/cover-sheet-domain.js` (`cloneJsonSafe`, `isPlainObject`)

---

## 4. Requirements

### Functional

1. **4-Tier Cascade Diagnosis Resolution (`extension/src/shared/preop-domain.js`):**
   - Resolve primary and secondary ICD diagnoses from available same-episode clinical inputs in strict priority order, selecting the highest-priority tier that provides at least one valid positive-integer primary ICD ID:
     - **Tier 1 (Same-Ward Sheet):** Latest treatment sheet in the current ward (`latestSheet` or sheet list) that actually contains a non-empty primary diagnosis (skipping newer sheets whose diagnosis is empty).
     - **Tier 2 (Inpatient Current Diagnosis):** `noiTruDetail` primary/secondary diagnoses (`dsCdChinh` / `dsCdChinhId`, `dsCdKemTheo` / `dsCdKemTheoId`), synthesizing structured ICD objects from `maCdChinh` / `tenCdChinh` / `cdChinh` (and `maCdKemTheo` / `tenCdKemTheo` / `cdKemTheo`) when object arrays are omitted.
     - **Tier 3 (Cross-Ward Sheet in Same Episode):** Latest sheet across other wards (`otherWardSheets` / unfiltered sheet list) containing a non-empty primary diagnosis.
     - **Tier 4 (Admission / Clinic / Emergency Diagnosis):**
       1. `noiTruDetail` admission diagnoses (`dsCdVaoVien` / `dsCdVaoVienId`, `dsCdVaoVienKemTheo` / `dsCdVaoVienKemTheoId`, synthesizing objects from `maCdVaoVien` / `tenCdVaoVien` / `cdVaoVien` and `maCdVaoVienKemTheo` / `tenCdVaoVienKemTheo` / `cdVaoVienKemTheo` when needed).
       2. Cover-sheet context (`coverSheetData`: `cdVaoDieuTri`, `cdKhoaKhamBenh`, `dsCdVaoVienId`, `benhAn.dsCdChinhId`) when `noiTruDetail` lacks admission diagnosis or lacks `{ ma, ten }` display metadata for a bare ICD ID.
       3. `patientDetail.nbTongKetRaVien` (`dsCdChinhId`, `dsCdVaoVienId`, `dsCdVaoVienKemTheoId`, `moTaVaoVien`, `moTa`, `cdSoBo`) as the final same-episode fallback.
   - Normalized resolution output must include:
     - Structured `dsCdChinh`, `dsCdChinhId`, `dsCdKemTheo`, `dsCdKemTheoId`, `dsMoTaChinh`, `dsMoTaKemTheo`, `moTaChanDoan`, and `moTa` text.
     - `valid` (`boolean`, true only when `dsCdChinhId.length > 0`).
     - `needsMetadataLookup` (`boolean`, indicating whether primary/secondary IDs exist without `{ ma, ten }` metadata so the background layer knows whether a lazy `nb-benh-an-to-bia` lookup is needed for display strings).
     - Provenance metadata: `source` (`"latest_sheet" | "noi_tru_main" | "other_ward_sheet" | "admission" | "cover_sheet" | "tong_ket" | "none"`), `usedFallback` (`boolean`, `true` for Tier 3 and Tier 4 sources), `summaryLabel` (concise primary diagnosis code/label such as `"S12.90"`), and a human-readable Vietnamese provenance warning message when `usedFallback === true`.
   - When all 4 tiers are empty, return `valid: false`, `source: "none"`, empty arrays, and zero fabricated/hardcoded ICD entries.

2. **Treatment-Sheet Diagnosis Completeness Check & Backfill/Create Payloads (`extension/src/shared/preop-domain.js`):**
   - Provide a pure helper to detect whether a treatment sheet (e.g., `editorData.dsToDieuTri[0]` or a fetched sheet detail) lacks a valid primary diagnosis (`dsCdChinhId` empty and `dsCdChinh` empty).
   - Update `buildTreatmentSheetCreatePayload()` to incorporate multi-tier diagnosis resolution (accepting resolved diagnosis or additional fallback context while preserving full backward compatibility with existing caller signatures).
   - Provide a pure helper to build the diagnosis backfill patch payload for `PATCH /api/his/v1/nb-to-dieu-tri/{id}` (populating `dsCdChinh`, `dsCdChinhId`, `dsCdKemTheo`, `dsCdKemTheoId`, `dsMoTaChinh`, `dsMoTaKemTheo`, `moTaChanDoan`, `moTa`, `cdChinh`, `maCdChinh`, `tenCdChinh`, `cdKemTheo`, `maCdKemTheo`, `tenCdKemTheo`, and preserving existing sheet fields and numeric `nbDotDieuTriId`).
   - Ensure `buildP088PreSignPatchPayload()` and `mergeP088PatchedSheet()` preserve backfilled diagnosis fields (`dsCdChinh`, `dsCdChinhId`, `dsCdKemTheo`, `dsCdKemTheoId`, `cdChinh`, `cdChinhMoTa`, `maCdChinh`, `tenCdChinh`, `moTa`, `moTaToDieuTri`, `moTaChanDoan`) even if `PATCH /api/his/v1/nb-to-dieu-tri` returns a bare entity with empty arrays or omitted display strings.

3. **Action-Aware Outcome Formatting (`extension/src/shared/ui-helpers.js`):**
   - Update `formatPreopActionOutcome(actionKey, response, appendReconnectGuidance)` so that when `response.ok` is true and `response.warnings` is non-empty without an explicit `response.message`, the yellow warning headline reflects the actual `actionKey` (`"care"`, `"enema"`, `"meal"`, or `"medicine"`) instead of unconditionally defaulting to the medicine out-of-stock message (`"Đã kê thuốc còn tồn kho & ký P088 (có thuốc hết tồn kho):"`).
   - Preserve existing `"medicine"` out-of-stock fallback headline, explicit `response.message` precedence, `"DUPLICATE_ENEMA"` warning handling, success formatting, and error guidance formatting.

### Non-Functional
- Maintain 100% pure ESM in `constants.js`, `preop-domain.js`, and `ui-helpers.js` (zero `chrome.*`, `window`, `document`, or `.toISOString()`).
- Guard against prototype pollution (`__proto__`, `constructor`, `prototype`) and malformed/non-object inputs across all new pure helpers.
- Do not duplicate ICD formatting or diagnosis mapping logic across create, backfill, and P088 helpers.

---

## 5. Constraints

- Do not modify `extension/src/background/*`, `extension/src/popup/*`, `extension/src/content/*`, or `extension/manifest.json` in Phase 01.
- Do not hardcode or invent fallback ICD-10 codes when all clinical inputs are empty.
- Preserve existing behavior and return structures of all pre-existing `preop-domain.js` and `ui-helpers.js` exports for existing happy-path callers.
- Verify Phase 01 using only `extension/test/v58-phase-01-diagnosis-domain-and-formatter.test.mjs`.

---

## 6. Acceptance Criteria

- [x] Multi-tier diagnosis resolver prioritizes `latest_sheet` → `noi_tru_main` → `other_ward_sheet` → `admission` / `cover_sheet` / `tong_ket` strictly within the same episode, skips newer sheets with empty diagnosis, and sets `usedFallback: false` for Tiers 1–2 and `usedFallback: true` for Tiers 3–4.
- [x] Bare-ID payloads (`dsCdChinhId: [id]` without `dsCdChinh` objects) synthesize complete ICD entries when code/name strings or cover-sheet ICD objects are present, and set `needsMetadataLookup: true` when display metadata is still absent.
- [x] Completely blank patient inputs return `valid: false`, `source: "none"`, empty diagnosis arrays, and zero fabricated ICD codes.
- [x] Sheet diagnosis completeness check accurately distinguishes empty-diagnosis sheets from populated sheets; create, backfill patch, and P088 pre-sign/merge payloads preserve complete diagnosis fields across bare-entity `PATCH` responses.
- [x] `formatPreopActionOutcome()` outputs action-appropriate yellow warning headlines for `"care"`, `"meal"`, and `"medicine"` while preserving explicit `response.message`, `"DUPLICATE_ENEMA"`, success, and error cases.
- [x] Static purity audit confirms zero `chrome.`, `window`, `document`, and `.toISOString()` in `constants.js`, `preop-domain.js`, and `ui-helpers.js`.

---

## 7. Single Comprehensive File-Based Test

**File:** `extension/test/v58-phase-01-diagnosis-domain-and-formatter.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v58-phase-01-diagnosis-domain-and-formatter.test.mjs`

Required test coverage:
1. All 4 resolution tiers in priority order (same-ward sheet, skipping empty newer sheet, `noiTruDetail` main diagnosis, cross-ward sheet, admission diagnosis, cover-sheet hydration of bare IDs, and `nbTongKetRaVien` fallback) plus provenance fields (`source`, `usedFallback`, `summaryLabel`, Vietnamese warning text).
2. Bare-ID `needsMetadataLookup` flagging and empty-chart (`valid: false`, zero fabricated ICDs) behavior.
3. Sheet completeness detection, `buildTreatmentSheetCreatePayload()` backward compatibility and fallback population, diagnosis backfill patch payload generation, and `mergeP088PatchedSheet()` preservation of diagnosis fields against bare-entity PATCH responses.
4. `formatPreopActionOutcome()` warning, success, and error matrices across `"care"`, `"enema"`, `"medicine"`, and `"meal"`.
5. Static purity check verifying zero `chrome.`, `window`, `document`, and `.toISOString()` across the Phase 01 shared modules.
