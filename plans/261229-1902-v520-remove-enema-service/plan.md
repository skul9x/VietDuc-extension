# Plan: v5.20 — Remove Technical Service "Thụt tháo" (`09090090`) & Update Cement Pre-Op

**Created:** 2026-12-29  
**Base Version:** `v5.19` (`519/519` tests passing across `113` suites / `94` test files, `0` failures, `0` skipped)  
**Status:** ✅ Completed  
**Target Directory:** `extension/` (Chrome Extension MV3, pure ESM source + `esbuild` production bundle at `extension/dist/`)  
**Source Inputs:** [docs/BRIEF-v520-remove-enema-service.md](../../docs/BRIEF-v520-remove-enema-service.md)

---

## 1. Executive Summary & Confirmed Decisions (D1–D3)

Hospital clinical protocol no longer orders the technical service **`Thụt tháo` (`09090090` / fallback ID `17891`)** during Tab 2 Pre-Operative Spine Preparation (*Chuẩn bị mổ cột sống*). Previously, `#preop-enema-btn` and the `ENEMA_ORDERED` state acted as a mandatory gate before Step 3 (`Thuốc cbm cs`), forcing redundant clicks and generating obsolete technical service orders. Meanwhile, `CBM Bơm xi măng` (`runPreopCement`) still carried redundant `"Không thụt tháo"` UI labels, tooltips, status messages, and documentation.

`v5.20` performs a **clean removal** of the `Thụt tháo` (`09090090`) technical service across the domain layer, background service worker, MV3 message router, Popup UI, standalone User Guide (`v5.20`), `README.md`, and obsolete fixtures/tests — while **preserving 100% of enema-drug prescribing/substitution (`Agatop -> Stiprol`) for standard spine surgery**, **preserving `Agatop`/`Stiprol` exclusion for Cement Pre-Op**, and adding a **safe MV3 upgrade migration + legacy storage pruning guard**.

### Confirmed Decisions (D1–D3)

- **D1 — Clinical Scope (Technical Service vs. Enema Drugs):**
  - Remove the **technical service `Thụt tháo` (`09090090` / fallback ID `17891`)** across the entire Tab 2 Pre-Op Spine Preparation workflow (both standard spine surgery and Cement Pre-Op).
  - **Standard spine surgery (`Thuốc cbm cs` — order set `21605`):** Preserve prescribing `Seduxen - 5mg` (`46074` / `26.11021.1`) + `Agatop - 133ml` (`46161` / `26.13124.4`) and preserve the entire out-of-stock substitution pipeline **`Agatop -> Stiprol - 6.75g/9g`** (`46119` / `26.13062.4`), Department Head `"Đồng ý"` approval, and `P088` signing.
  - **Cement Pre-Op (`CBM Bơm xi măng` — `runPreopCement`):** Keep 1-click exclusion of `Agatop`/`Stiprol` (`PREOP_CEMENT_EXCLUDED_DRUGS`, `filterOrderSet21605ItemsForCement`, `partitionOrderSet21605ItemsForCement`, `detectPreExistingCementEnemaDrugs`), fail-closed `OUT_OF_STOCK_ALL`, and `P088` signing. Update all copy, tooltips, outcome messages, and docs to remove the redundant `"Không thụt tháo"` wording, keeping explicit **`"Không Agatop/Stiprol"`** / **`"(đã bỏ qua Agatop/Stiprol)"`**.
  - **Preserved unchanged:** `Mổ lưng` / `Mổ cổ` toggle, `Ngày y lệnh` dropdown, independent `Suất ăn` (`PT00.Trưa`) flow, and `v5.8` multi-source diagnosis fallback + pre-flight `MISSING_DIAGNOSIS` + self-healing `P088`.
- **D2 — 2-Step UX & State Machine:**
  - Collapse the Pre-Op FSM from 4 states (`IDLE -> CARE_CREATED -> ENEMA_ORDERED -> COMPLETED`) to **3 states (`IDLE -> CARE_CREATED -> COMPLETED`)**.
  - Standard spine pre-op becomes **2 sequential steps**:
    1. `data-step="1"` **`Chăm sóc cấp 2`** (`IDLE -> CARE_CREATED`)
    2. `data-step="2"` **`Thuốc cbm cs`** (`CARE_CREATED -> COMPLETED`)
  - Remove `#preop-enema-btn` and the 2-column `.preop-pair-actions` grid; render `#preop-medicine-btn` (`data-step="2"`) cleanly full-width.
  - Keep `#preop-cement-btn` separated inside `.preop-cement-group`, enabled in `IDLE | CARE_CREATED`, and cross-locked with all 3 CBM buttons when `stage === COMPLETED`.
- **D3 — Clean Removal, Safe MV3 State Migration & Legacy Storage Pruning:**
  - Delete all dead `09090090` constants, technical-service helpers, `runPreopEnema()`, `projectReceptionCounters()`, `MESSAGE_TYPES.RUN_PREOP_ENEMA` routing, `preopEnemaBtn` DOM bindings, redundant `skippedEnema` response flag, and both enema-only fixtures (`dm-dv-ky-thuat-thut-thao.json`, `dm-quay-tiep-don.json`).
  - Keep a deterministic upgrade migration guard in `sanitizePreopSessionState()` mapping legacy `stage === "ENEMA_ORDERED"` with valid `toDieuTriId` -> `PREOP_STAGES.CARE_CREATED` (preserving `toDieuTriId`, `thoiGianYLenh`, `templateCase`, `mealOrderedDates`, `pendingMealsByDate`, `updatedAt`) or self-healing to `PREOP_STAGES.IDLE` when `toDieuTriId` is missing/invalid.
  - Keep explicit legacy prefix pruning `LEGACY_CATALOG_CACHE_PREFIXES = Object.freeze(["hisReceptionCounter::"])` inside `his-api-service.js` `CATALOG_CACHE_PREFIXES` while removing `STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX` from `constants.js`.

---

## 2. Phased Delivery Roadmap

| Phase | Name | Covers | Status | Phase File | Single Verification Test |
|---|---|---|---|---|---|
| 01 | Pre-Op Domain, 2-Step FSM & View-Model Migration | D1–D3 `constants.js`, `preop-domain.js`, `ui-helpers.js` (2-step FSM, upgrade migration, dead helper removal, copy/badge updates) | ✅ Completed | [phase-01-preop-domain-fsm-and-viewmodel-migration.md](./phase-01-preop-domain-fsm-and-viewmodel-migration.md) | `extension/test/v520-phase-01-preop-domain-fsm-and-viewmodel.test.mjs` |
| 02 | Background Pre-Op Service Cleanup & Legacy Cache Pruning | D1/D3 `preop-service.js` (`runPreopEnema` & `projectReceptionCounters` removal, `runPreopMedicine`/`runPreopCement` updates), `his-api-service.js` (route removal + legacy `hisReceptionCounter::` pruning) | ✅ Completed | [phase-02-background-preop-service-and-legacy-cache-pruning.md](./phase-02-background-preop-service-and-legacy-cache-pruning.md) | `extension/test/v520-phase-02-background-preop-service-and-cache-pruning.test.mjs` |
| 03 | Popup 2-Step UI & User Guide Synchronization | D1/D2 `popup.html`, `popup.css`, `popup.js`, `guide.html` (`v5.20`), `README.md` | ✅ Completed | [phase-03-popup-ui-and-guide-documentation-updates.md](./phase-03-popup-ui-and-guide-documentation-updates.md) | `extension/test/v520-phase-03-popup-ui-and-guide-docs.test.mjs` |
| 04 | Legacy Test Reconciliation, Dist Build & QA | Delete 2 dead fixtures, reconcile 32 impacted legacy test files, rebuild `extension/dist/`, create `docs/CHECKLIST-v520-remove-enema-service.md`, full E2E/dist/static audit | ✅ Completed | [phase-04-legacy-test-reconciliation-dist-build-and-qa.md](./phase-04-legacy-test-reconciliation-dist-build-and-qa.md) | `extension/test/v520-phase-04-e2e-dist-and-static-audit.test.mjs` |

---

## 3. Cross-Cutting Architecture & 2025–2026 Best-Practice Guardrails

1. **Pure State Machine Rehydration & Upgrade Migration (MV3 Resilience):** Because MV3 Service Workers are ephemeral and `chrome.storage.session` persists across in-session extension reloads/updates, follow upfront migration + post-migration validation: `sanitizePreopSessionState(raw)` maps legacy `"ENEMA_ORDERED"` -> `PREOP_STAGES.CARE_CREATED` **before** validating against `VALID_STAGE_SET` and running the `toDieuTriId` self-heal (`!toDieuTriId` -> `IDLE`), guaranteeing zero zombie states. Keep the `"ENEMA_ORDERED"` migration literal strictly confined to `ui-helpers.js` (`preop-domain.js` contains zero `"ENEMA_ORDERED"` literals). `computePreopPanelDisplay()` also folds raw `"ENEMA_ORDERED"` -> `"CARE_CREATED"` so even un-sanitized payloads render Step 2 safely without creating duplicate treatment sheets.
2. **Explicit Legacy Storage Pruning:** Remove `STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX` from the public `STORAGE_KEYS` contract, while retaining module-private `LEGACY_CATALOG_CACHE_PREFIXES = Object.freeze(["hisReceptionCounter::"])` in `his-api-service.js` `CATALOG_CACHE_PREFIXES`. `clearBearerToken()` uses `collectOriginCatalogKeysForEviction(storage, resolvedOrigin, CATALOG_CACHE_PREFIXES)` (which already supports Chrome 130+ `storage.getKeys()` and Chrome 112–129 `storage.get(null)` fallback, coalesces concurrent `401` calls idempotently, and isolates by origin) so token resets and `401` evictions purge orphaned `hisReceptionCounter::*` keys from `v5.19` upgrades without affecting other origins. We intentionally do **not** add a `chrome.runtime.onInstalled` listener to `service-worker.js` because `chrome.storage.session` is ephemeral per browser session, `extension/test/setup.mjs` does not stub `chrome.runtime.onInstalled`, and lazy read-time migration + `clearBearerToken()` pruning already covers mid-session upgrades safely without altering the Service Worker listener surface.
3. **Strict MV3 Message Contracts & Zero Dead Branches:** Remove `MESSAGE_TYPES.RUN_PREOP_ENEMA` from `constants.js` and its dispatch branch from `his-api-service.js` so no unreachable handler or orphaned UI contract remains. Keep `PREOP_SERVICE_ACTIVE_REFUND_STATES` in `constants.js` because `runPreopMeal()` still uses it; remove `fetchWithTwoTierCache` from `preop-service.js` imports because only `runPreopEnema()` used it (it stays in `session-catalog-cache.js` for `his-api-service.js` and `cover-sheet-service.js`).
4. **Clinical Drug Boundary Preservation (Critical Guardrail):** Never confuse technical service `Thụt tháo` (`09090090`) with enema drugs (`Agatop`/`Stiprol`). Explicitly preserve:
   - Constants: `PREOP_AGATOP_DRUG_ID`, `PREOP_AGATOP_DRUG_CODE`, `PREOP_STIPROL_DRUG_ID`, `PREOP_STIPROL_DRUG_CODE`, `PREOP_STIPROL_ROUTE_ID`, `PREOP_DRUG_SUBSTITUTIONS`, `PREOP_CEMENT_EXCLUDED_DRUGS`, `PREOP_ORDER_SET_ID`, `PREOP_SERVICE_ACTIVE_REFUND_STATES`.
   - Domain functions: `isCementExcludedDrug`, `filterOrderSet21605ItemsForCement`, `partitionOrderSet21605ItemsForCement`, `detectPreExistingCementEnemaDrugs`, `partitionOrderSet21605Items`, `findDrugSubstitutionRule`, `getNeededPreopSubstitutions`, `selectReplacementDrugStockItem`, `buildStiprolFallbackItem`.
   - Background helpers: `resolveSubstitutionsForOutOfStock`, `hasOrderedReplacementDrug`, `buildMedicineOutcomeSummary`, `loadOrderSet21605StockAndExistingDrugs`, `prescribeMedicineBatch`, `approveDeptHeadAndSignP088`.
5. **Derived UI State & Idempotent Locking:** All button enablement and labels remain derived from `computePreopPanelDisplay()`. Preserve `runWithPatientPreopLock` in `preop-service.js` and `aria-busy` locking in `popup.js` to prevent double-click race conditions.
6. **Existing Security, Purity & Budget Invariants:**
   - `extension/manifest.json` unchanged (`["activeTab", "storage", "webRequest", "clipboardWrite"]` and the exact 4 host origins).
   - Zero `innerHTML` across all `extension/src/**/*.js` (sole existing exception: `discharge-autofill-engine.js`).
   - Zero `classList` in `popup.js`; `popup.js` static closure stays `<= 6` ES modules and `< 500 KB` raw source bytes (expected to shrink slightly).
   - Pure `src/shared/*` (`0` `window`, `document`, `.toISOString()`).
   - Strict `ui-helpers.js` import boundary (`./constants.js` and `./url-parser.js` only).
   - Light-Mode-only CSS (`0` `@media (prefers-color-scheme: dark)` across all `dist/**/*.css`), WCAG 2.2 AA (`:focus-visible`, `[hidden]`, `aria-busy`, `prefers-reduced-motion`).
7. **32-File Legacy Test Reconciliation Strategy:** Apply strangler/matrix refactoring across all 32 impacted `*.test.mjs` files: remove deprecated `09090090` / `RUN_PREOP_ENEMA` / `#preop-enema-btn` assertions, convert 3-step transitions to 2-step (`CARE_CREATED` -> `COMPLETED`), replace enema-based perf/lock/eviction fixtures with active `medicine`/`cement`/catalog equivalents, and preserve 100% of Stiprol, diagnosis-fallback, cement, cross-origin sync, CSP, token-isolation, and bundle-budget coverage.
8. **Planning Boundary:** Zero `extension/` source edits, fixture deletions, builds, or test runs occur during planning. All execution begins only after this plan is approved.
