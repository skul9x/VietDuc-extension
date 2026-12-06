# Plan: v5.8 — Pre-Op Treatment Sheet Multi-Source Diagnosis Fallback, Pre-Flight Guard & P088 Self-Healing

**Created:** 2026-12-06  
**Base Version:** `v5.7` (`plans/261204-1334-v57-cbm-cs-stiprol-fallback/`)  
**Approved Brief:** `docs/BRIEF-v58-preop-diagnosis-fallback.md`  
**Status:** ✅ Completed  
**Target Directory:** `extension/` (Chrome Extension MV3, native ES Modules, zero external npm runtime dependencies)

---

## 1. Executive Summary & Requirement Mapping

In live HIS pre-operative workflows on newly admitted or inter-departmentally transferred patients, HIS already holds valid admission, outpatient clinic, or emergency diagnoses (`dsCdVaoVien` / `dsCdVaoVienKemTheo`, `nb-benh-an-to-bia`, or prior-ward treatment sheets). However, when the extension creates the patient's first treatment sheet in the current ward (`Chăm sóc cấp 2` or `Suất ăn`), `buildTreatmentSheetCreatePayload()` currently reads only `latestSheet.dsCdChinh` (filtered strictly to the current ward) and `noiTruDetail.dsCdChinh`. Consequently, `POST /api/his/v1/nb-to-dieu-tri` creates a sheet with empty diagnosis fields, `Thụt tháo` does not sign, and the failure surfaces later at **`Thuốc cbm cs`** and **`Suất ăn`** when `signTreatmentSheetP088()` attempts `P088` signing (`PATCH /api/his/v1/nb-to-dieu-tri` → `POST /api/his/v1/nv-lich-su-ky/trinh-ky`).

This plan implements **Option A** from `docs/BRIEF-v58-preop-diagnosis-fallback.md` while preserving MV3 security (`TRUSTED_CONTEXTS`), zero HIS page reloads, and Popup / Floating Widget parity:

| # | Approved Decision / Requirement | Target Phases | Functional Scope Summary |
|---|---|---|---|
| R1 | **4-Tier Cascade Diagnosis Resolution (Lazy & Zero Extra Happy-Path Traffic):** Resolve primary and secondary diagnoses within the same treatment episode across: (1) latest same-ward sheet with non-empty diagnosis, (2) `noiTruDetail.dsCdChinh` / `dsCdKemTheo` (including bare-ID + code/name synthesis), (3) lazy cross-ward treatment sheet (`dsLoai=10` without `dsKhoaChiDinhId`), and (4) admission/clinic/emergency diagnosis (`noiTruDetail.dsCdVaoVien` / `dsCdVaoVienKemTheo`, lazy `nb-benh-an-to-bia/{id}`, and `patientDetail.nbTongKetRaVien`) | Phase 01, 02 | Pure multi-tier resolver and ICD metadata synthesis in `preop-domain.js`; lazy network fallback in `preop-service.js` issuing `0` extra HTTP requests on the happy path. |
| R2 | **Pre-Flight Fail-Fast Guard (`MISSING_DIAGNOSIS`):** Validate that at least one primary ICD ID is resolved before creating any treatment sheet (`Chăm sóc cấp 2` or `Suất ăn`) | Phase 01, 02 | Abort before `ton-tai-to-dieu-tri` / `POST /nb-to-dieu-tri` when all 4 tiers are empty; never fabricate or hardcode default ICD codes; preserve `IDLE` and `pendingMealsByDate` cleanly. |
| R3 | **Idempotent P088 Self-Healing:** Automatically backfill missing diagnosis on an already-created sheet before `P088` signing (`Thuốc cbm cs` and `Suất ăn` retries) | Phase 01, 02 | Detect empty diagnosis on `editorData.dsToDieuTri[0]`, resolve via lazy cascade fallback, persist via `PATCH /api/his/v1/nb-to-dieu-tri/{id}`, ensure diagnosis survives bare-entity `PATCH /nb-to-dieu-tri` responses into `trinh-ky`, and fail closed with `MISSING_DIAGNOSIS` if truly blank. |
| R4 | **Transparent Clinical Provenance Warning:** Surface yellow warning status in both Popup and Floating Widget whenever fallback diagnosis or P088 self-healing is used | Phase 01, 02 | Emit concise provenance `warnings` (source + primary ICD code) from pre-op flows; generalize `formatPreopActionOutcome()` in `ui-helpers.js` so `care`, `meal`, and `medicine` each render appropriate warning headlines without layout bloat. |
| R5 | **Anonymized Fixtures, Legacy Reconciliation, E2E Audit & QA Checklist** | Phase 03 | Add scrubbed JSON fixtures under `extension/test/fixtures/preop-diagnosis-fallback/`, reconcile impacted `v56`/`v57` tests if needed, verify end-to-end replay + static security/purity audits, run full regression (`0` failures, `0` skipped), and publish `docs/CHECKLIST-v58-preop-diagnosis-fallback.md`. |

---

## 2. Target Architecture

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Functional Core (100% Pure ESM — Zero chrome.*, DOM, or .toISOString())      │
│  • extension/src/shared/constants.js                                         │
│      - Pre-op diagnosis source tags & error code constants                   │
│  • extension/src/shared/preop-domain.js                                      │
│      - 4-tier cascade diagnosis resolver + provenance & metadata flags       │
│      - Sheet diagnosis completeness check & backfill/P088 payload builders   │
│      - Non-destructive merge preserving backfilled diagnosis across PATCH    │
│  • extension/src/shared/ui-helpers.js                                        │
│      - Action-aware yellow warning outcome formatting (care/medicine/meal)   │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │
                                ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ Imperative Shell — MV3 Service Worker (TRUSTED_CONTEXTS)                     │
│  • extension/src/background/preop-service.js                                 │
│      1. Happy path (Tiers 1–2 populated): 0 extra HTTP calls                 │
│      2. Lazy fallback: cross-ward tong-hop -> nb-benh-an-to-bia/{id}         │
│      3. Pre-flight guard before POST /nb-to-dieu-tri (MISSING_DIAGNOSIS)     │
│      4. signTreatmentSheetP088(): detect empty sheet diagnosis -> self-heal  │
│         PATCH /nb-to-dieu-tri/{id} -> PATCH + POST trinh-ky -> post-check    │
│      5. Return provenance warnings alongside action/Stiprol warnings         │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │ Runtime Response + PREOP_PIPELINE_UPDATED
        ┌───────────────────────┴───────────────────────┐
        ▼                                               ▼
┌─────────────────────────────────────┐ ┌──────────────────────────────────────┐
│ Extension Popup (popup.js)          │ │ Content / Floating Widget            │
│  formatPreopActionOutcome()         │ │ (content-main.js + floating-widget)  │
│  -> Yellow status-warning + details │ │ -> Yellow .preop-status-slot         │
└─────────────────────────────────────┘ └──────────────────────────────────────┘
```

---

## 3. Clinical Safety & Engineering Best Practices

1. **Clinical Safety & EMR Legal Compliance (SAFER Guides / NIH / AHRQ):** Never fabricate or hardcode a default ICD code when a chart is completely blank; restrict fallback strictly to diagnoses recorded within the same treatment episode; surface transparent visual provenance (yellow warning naming the fallback source and ICD code) so clinicians notice inherited admission/prior-ward diagnoses; and persist complete diagnosis data onto the sheet before XML/PDF freeze during `P088` signing.
2. **Functional Core, Imperative Shell (FCIS):** Keep all tier-priority rules, ICD normalization, completeness checks, provenance labels, and payload projections in pure ESM (`shared/preop-domain.js` and `shared/ui-helpers.js`), leaving network orchestration and `chrome.storage.session` state management in `background/preop-service.js`.
3. **Pre-Flight Fail-Fast Validation:** Validate diagnosis availability before issuing `ton-tai-to-dieu-tri` or `POST /api/his/v1/nb-to-dieu-tri` so blank charts never create orphan treatment sheets or advance session state.
4. **Lazy Multi-Source Fallback (Zero Happy-Path Latency Penalty):** Trigger cross-ward sheet and cover-sheet (`nb-benh-an-to-bia/{id}`) lookups only when primary sources lack a valid diagnosis or lack `{ ma, ten }` metadata.
5. **Idempotent Self-Healing & Fail-Closed Auth:** Allow stuck `ENEMA_ORDERED` and `pendingMealsByDate` sheets created without diagnosis to self-heal cleanly on retry before `trinh-ky`, while preserving `already_signed` idempotency and failing closed immediately on auth errors (`401`/`403`/`UNAUTHORIZED`/`NO_TOKEN`/`INVALID_TOKEN`).
6. **MV3 Security Hygiene:** Keep `chrome.storage.session` scoped to `TRUSTED_CONTEXTS` and scrub 100% of PII/JWTs from all test fixtures.

---

## 4. Phased Delivery Roadmap

| Phase | Name | Status | Single Verification Test |
|---|---|---|---|
| 01 | [Pre-Op Diagnosis Domain & Outcome Formatting](./phase-01-preop-diagnosis-domain-and-outcome-formatting.md) | ✅ Completed | `extension/test/v58-phase-01-diagnosis-domain-and-formatter.test.mjs` |
| 02 | [Background Lazy Fallback, Pre-Flight Guard & P088 Self-Healing](./phase-02-background-lazy-fallback-preflight-and-p088-self-heal.md) | ✅ Completed | `extension/test/v58-phase-02-diagnosis-fallback-service-and-self-heal.test.mjs` |
| 03 | [Anonymized Fixtures, Legacy Reconciliation, E2E Audit & QA Checklist](./phase-03-fixtures-reconciliation-e2e-audit-and-qa.md) | ✅ Completed | `extension/test/v58-phase-03-diagnosis-fallback-e2e-and-audit.test.mjs` |

---

## 5. Global Cross-Phase Constraints

- **Zero New Manifest Permissions & Zero External Dependencies:** `extension/manifest.json` and `extension/package.json` runtime dependencies remain unchanged.
- **Zero `setAccessLevel` & Zero `.toISOString()`:** Preserve `chrome.storage.session` `TRUSTED_CONTEXTS` isolation and timezone-safe local timestamps.
- **Zero Fabricated ICDs & Zero Layout Bloat:** Never hardcode default clinical diagnoses, and keep Tab 2 UI layout unchanged (reusing existing status warning slots).
- **Zero HIS Page Reload & Zero Mount Traffic:** Keep all Tab 2 actions reload-free and lazy-hydrated.
- **Strict 1-Test-Per-Phase Rule:** Phases 01 and 02 verify only their single dedicated phase test file; Phase 03 runs its dedicated E2E/audit test file and reconciles the full `npm --prefix extension test` suite (`0` failures, `0` skipped tests).
