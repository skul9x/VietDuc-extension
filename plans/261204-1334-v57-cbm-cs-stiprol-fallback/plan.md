# Plan: v5.7 — Stiprol Fallback Substitution in `Thuốc cbm cs`

**Created:** 2026-12-04  
**Base Version:** `v5.6` (`plans/261203-2200-v56-preop-prep-flows/`)  
**Verified Capture Trace:** `stiprol-flow/` (patient `594809`, sheet `1286926`, `boChiDinhId: 21605`, warehouse `KL` [`khoId: 402`], `Seduxen - 5mg` [`46074`] + `Stiprol - 6.75g/9g` [`46119`])  
**Status:** ✅ Completed  
**Target Directory:** `extension/` (Chrome Extension MV3, native ES Modules, zero external npm runtime dependencies)

---

## 1. Executive Summary & Requirement Mapping

In live HIS prescribing (`stiprol-flow/`), `Agatop - 133ml` (`dichVuId: 46161`, `ma: "26.13124.4"`) inside Spine Pre-Op order set `boChiDinhId: 21605` (`cbm cs`) frequently hits zero available stock (`soLuongKhaDung: 0`). Clinicians manually clear the order-set filter, search `"stip"` in `Kho lẻ thuốc nội trú` (`KL` / `402`), and add `Stiprol - 6.75g/9g` (`dichVuId: 46119`, `ma: "26.13062.4"`, `Glycerol` rectal gel) alongside `Seduxen - 5mg` (`46074`) in the same treatment sheet prescription batch (`loaiDonThuoc: 20`).

This plan extends `Thuốc cbm cs` with **automatic therapeutic fallback substitution (Option 1)** while preserving v5.6 sequential state gating, MV3 security, zero page reloads, and Popup/Floating Widget parity:

| # | Approved Decision / Requirement | Target Phases | Concrete Implementation Decision |
|---|---|---|---|
| R1 | **Option 1 — Smart Fallback:** Only lookup and prescribe `Stiprol - 6.75g/9g` (`1 tuýp`, `1 lần/ngày`, `1 ngày`) when `Agatop - 133ml` (`46161` / `"26.13124.4"`) is out of stock (`soLuongKhaDung < soLuongChiDinh`) and neither `Agatop` nor `Stiprol` is already ordered on the treatment sheet | Phase 01, 02 | Define frozen table-driven `PREOP_DRUG_SUBSTITUTIONS` in `constants.js`. Add pure `getNeededPreopSubstitutions()` and `selectReplacementDrugStockItem()` in `preop-domain.js`. Trigger lazy `PUT /api/his/v1/kho-ton-kho/tong-hop` lookup (without `boChiDinhId` and without `theoSoLuongTonKho`) in `preop-service.js` only when needed. Prevent duplicate rectal laxatives when `Agatop` is stocked, when `Stiprol` is already on the sheet (idempotent retry), or if HIS later adds `Stiprol` into `21605`. |
| R2 | **Exact HIS Trace Payload for Stiprol:** Keep `nbDichVu.chiDinhDichVuKemTheo: true`, `duongDungId: 29` (`4.03` — `Thụt hậu môn - trực tràng`), `cachDung: "Thụt hậu môn - trực tràng ngày 1 lần, mỗi lần 1 tuýp"`, `soLuong: 1`, `loaiDonThuoc: 20` | Phase 01, 02 | Parameterize `buildMedicineOrderEntry()` in `preop-domain.js` (no duplicate Stiprol builder): conditionally include `duongDungId` when positive integer (`29` for Stiprol, omitted for Seduxen/Agatop) and propagate `typeof item.chiDinhDichVuKemTheo === "boolean" ? item.chiDinhDichVuKemTheo : null` (`true` for Stiprol, `null` for Seduxen/Agatop). Resolve `duongDungId` dynamically from `kho-ton-kho` `dsDuongDungId[0]`, falling back to `GET /api/his/v1/dm-dv-kho/{id}` if omitted, then `29`. |
| R3 | **Yellow Warning Status on Substitution:** Render yellow (`status-warning`) in both Popup and Floating Widget whenever `Agatop` is out of stock and substituted by `Stiprol` | Phase 01, 02, 03 | Return `{ ok: true, message, warnings, substitutedItems, ... }` from `runPreopMedicine()`. Extract duplicated `formatPreopActionOutcome()` from `popup.js` and `content-main.js` into `shared/ui-helpers.js` so both UIs render the yellow warning banner and details identically. |
| R4 | **Skip Age & Duplicate-Group Pre-Check APIs:** Do not call `kiem-tra-tuoi-thuoc` or `kiem-tra-trung-nhom-thuoc` | Phase 02, 03 | Keep exact 3-step batch order (`POST /api/his/v1/nb-dv-thuoc/tinh-tien` → `POST /api/his/v1/nb-dv-thuoc/tuong-tac-thuoc` → `POST /api/his/v1/nb-dv-thuoc`) before `"Đồng ý"` + `signTreatmentSheetP088()`, and explicitly assert `0` calls to `kiem-tra-tuoi-thuoc` and `kiem-tra-trung-nhom-thuoc` in tests. |
| R5 | **Scrubbed Fixtures, Legacy Test Reconciliation & Static Audit** | Phase 03 | Add anonymized `extension/test/fixtures/stiprol-594809/*.json` (zero PII/JWT/trace), reconcile `v56` mock `PUT kho-ton-kho` routers (`v56-phase-02`, `v56-phase-04`), verify full end-to-end replay + static audits, and publish `docs/CHECKLIST-v57-cbm-cs-stiprol-fallback.md`. |

---

## 2. Target Architecture

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Functional Core (100% Pure ESM — Zero chrome.*, DOM, or Date.now())          │
│  • extension/src/shared/constants.js                                         │
│      - PREOP_AGATOP_DRUG_ID / CODE, PREOP_STIPROL_DRUG_ID / CODE,            │
│        PREOP_DRUG_SUBSTITUTIONS (frozen table-driven fallback config)        │
│  • extension/src/shared/preop-domain.js                                      │
│      - findDrugSubstitutionRule(), getNeededPreopSubstitutions()             │
│      - selectReplacementDrugStockItem(), buildMedicineOrderEntry()           │
│        (uniform optional duongDungId + boolean chiDinhDichVuKemTheo)         │
│  • extension/src/shared/ui-helpers.js                                        │
│      - formatPreopActionOutcome() shared by Popup & Floating Widget          │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │
                                ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ Imperative Shell — MV3 Service Worker (TRUSTED_CONTEXTS)                     │
│  • extension/src/background/preop-service.js -> runPreopMedicine()           │
│      1. Load boChiDinhId: 21605 + existing sheet drugs in parallel           │
│      2. Partition via Core; if Agatop OOS & neither Agatop/Stiprol on sheet: │
│         -> Lazy lookup PUT /kho-ton-kho/tong-hop (timKiem:"stip",            │
│            NO boChiDinhId, NO theoSoLuongTonKho)                             │
│         -> Optional GET /dm-dv-kho/46119 only if dsDuongDungId missing       │
│         -> Fail-closed on lookup network/auth error (preserve ENEMA_ORDERED) │
│      3. Single batched array [Seduxen, Stiprol] -> tinh-tien ->              │
│         tuong-tac-thuoc -> POST nb-dv-thuoc -> "Đồng ý" -> sign P088         │
│      4. Return ok:true + message + yellow warnings + substitutedItems         │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │ Runtime Response + PREOP_PIPELINE_UPDATED
        ┌───────────────────────┴───────────────────────┐
        ▼                                               ▼
┌─────────────────────────────────────┐ ┌──────────────────────────────────────┐
│ Extension Popup (popup.js)          │ │ Content / Floating Widget            │
│  Imports formatPreopActionOutcome() │ │ (content-main.js + floating-widget)  │
│  from shared/ui-helpers.js          │ │ Imports formatPreopActionOutcome()   │
│  -> Yellow status-warning slot      │ │ -> Yellow .preop-status-slot         │
└─────────────────────────────────────┘ └──────────────────────────────────────┘
```

---

## 3. Coding Best Practices Applied

1. **Functional Core, Imperative Shell (FCIS):** All substitution eligibility rules, exact drug matching, dosage normalization, and batch payload construction live as pure, deterministic functions in `preop-domain.js` and `ui-helpers.js`; `preop-service.js` only performs I/O and orchestrates state/API calls.
2. **Table-Driven Configuration (Open-Closed Principle):** `PREOP_DRUG_SUBSTITUTIONS` in `constants.js` maps original order-set drug IDs/codes to fallback drug specs, avoiding scattered `if (dichVuId === 46161)` special cases.
3. **Uniform Parameterized Builder (Zero Duplicated Payload Logic):** `buildMedicineOrderEntry()` handles both order-set drugs (`Seduxen`, `Agatop`) and fallback drugs (`Stiprol`) via a single shared code path using optional `duongDungId` and `chiDinhDichVuKemTheo`.
4. **Resilient Warehouse Lookup (Omit `theoSoLuongTonKho: 15`):** Unlike the HIS web UI (`130150`), omit `theoSoLuongTonKho` when querying `PUT /api/his/v1/kho-ton-kho/tong-hop` for `Stiprol` so out-of-stock (`soLuongKhaDung: 0`) remains distinguishable from missing catalog entries (`[]`).
5. **Idempotent Therapeutic Equivalence & Fail-Closed Guard:** Treat `Agatop` and `Stiprol` as mutually exclusive rectal laxatives on the same sheet during retry/dedupe checks, and abort before `POST nb-dv-thuoc` / `P088` signing if the `Stiprol` warehouse lookup itself fails on network/auth errors (retaining `ENEMA_ORDERED`).
6. **MV3 Ephemeral State Hygiene & Zero Live Stock Caching:** Never cache warehouse stock in service worker memory; hydrate session FSM from `chrome.storage.session` (`TRUSTED_CONTEXTS`) and check live HIS stock on every `runPreopMedicine()` invocation.
7. **Shared UI Outcome Formatting:** Deduplicate `formatPreopActionOutcome()` across `popup.js` and `content-main.js` inside `shared/ui-helpers.js`.

---

## 4. Phased Delivery Roadmap

| Phase | Name | Status | Single Verification Test |
|---|---|---|---|
| 01 | [Stiprol Substitution Domain, Uniform Builder & Shared Formatter](./phase-01-stiprol-substitution-domain-and-shared-formatter.md) | ✅ Completed | `extension/test/v57-phase-01-stiprol-substitution-domain.test.mjs` |
| 02 | [Background Lazy Fallback Lookup, Batched Prescribing & UI Wiring](./phase-02-background-stiprol-fallback-and-ui-wiring.md) | ✅ Completed | `extension/test/v57-phase-02-stiprol-fallback-service-and-ui.test.mjs` |
| 03 | [Anonymized Stiprol Fixtures, Legacy Reconciliation, E2E Audit & QA Checklist](./phase-03-anonymized-stiprol-fixtures-reconciliation-e2e-and-qa.md) | ✅ Completed | `extension/test/v57-phase-03-stiprol-e2e-and-audit.test.mjs` |

---

## 5. Global Cross-Phase Constraints

- **Zero New Manifest Permissions & Zero External Dependencies:** `extension/manifest.json` and `extension/package.json` runtime dependencies remain unchanged.
- **Zero `setAccessLevel` & Zero `.toISOString()`:** Preserve `chrome.storage.session` `TRUSTED_CONTEXTS` isolation and timezone-safe local timestamps.
- **No Unrequested HIS Checks:** Do not call `kiem-tra-tuoi-thuoc` or `kiem-tra-trung-nhom-thuoc`.
- **Zero HIS Page Reload & Zero Mount Traffic:** Keep all Tab 2 UI interactions strictly reload-free and lazy-hydrated.
- **Strict 1-Test-Per-Phase Rule:** Phases 01 and 02 verify only their single dedicated phase test file; Phase 03 runs its dedicated E2E/audit test file and reconciles the full `npm --prefix extension test` suite (`0` failures, `0` skipped tests).
