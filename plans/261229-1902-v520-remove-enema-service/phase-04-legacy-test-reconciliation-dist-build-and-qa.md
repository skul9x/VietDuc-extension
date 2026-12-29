# Phase 04: Legacy Test Reconciliation, Dist Build & QA

**Status:** ✅ Completed  
**Covers:** Deletion of 2 obsolete Enema fixtures, reconciliation of all 32 impacted legacy test files, `extension/dist/` rebuild & CSP validation, dual-origin manual QA checklist (`docs/CHECKLIST-v520-remove-enema-service.md`), and unified `v5.20` E2E + dist + dead-code + security/purity/budget audit

---

## 1. Objective

Delete the two orphaned Enema-only JSON fixtures, reconcile every one of the 32 impacted legacy test suites to the `v5.20` 2-step contract without weakening any security, CSP, caching, Stiprol, diagnosis-fallback, cement, or bundle-budget assertion, rebuild and validate `extension/dist/`, publish the dual-origin manual Chrome QA checklist, and verify 100% green `npm --prefix extension test` alongside a unified `v5.20` E2E/dist/static audit.

---

## 2. Scope

**In Scope:**
- Delete 2 dead fixtures:
  - `extension/test/fixtures/preop-597314/dm-dv-ky-thuat-thut-thao.json`
  - `extension/test/fixtures/preop-597314/dm-quay-tiep-don.json`
- Reconcile all 32 impacted legacy test suites (14 Core Pre-Op + 18 Perf/Cache/Cross-Origin/UI/Guide).
- Rebuild `extension/dist/` via `npm --prefix extension run build` and validate with `validateDistBundle()`.
- Create `docs/CHECKLIST-v520-remove-enema-service.md`.
- Create `extension/test/v520-phase-04-e2e-dist-and-static-audit.test.mjs`.
- Run full `npm --prefix extension test` confirming `0` failures and `0` skipped tests.

**Out of Scope:**
- Any new feature work or unrequested refactoring outside `v5.20`.
- Removing the `ENEMA_ORDERED -> CARE_CREATED` upgrade migration or `hisReceptionCounter::` legacy cache pruning (explicitly kept for `v5.20` upgrade safety; scheduled for backlog removal after 2–3 releases).
- Editing `extension/manifest.json`.

---

## 3. Requirements

### Functional
1. **Dead Fixture Removal:**
   - Delete `extension/test/fixtures/preop-597314/dm-dv-ky-thuat-thut-thao.json`.
   - Delete `extension/test/fixtures/preop-597314/dm-quay-tiep-don.json`.
2. **Legacy Test Reconciliation — Group A: Core Pre-Op Suites (14 files):**
   - `v56-phase-01-preop-domain-and-viewmodel.test.mjs`: drop `PREOP_ENEMA_*` / `RUN_PREOP_ENEMA` / `ENEMA_ORDERED` and 7 deleted Enema helper tests; update FSM matrix & badge tests to `IDLE -> CARE_CREATED -> COMPLETED` (`Bước 1/2`, `Bước 2/2`, `Đã xong 2 bước CBM`, no `enemaEnabled`).
   - `v56-phase-02-preop-background-service.test.mjs`: remove `runPreopEnema` / `DUPLICATE_ENEMA` / `dm-quay-tiep-don` tests; seed `CARE_CREATED` for `runPreopMedicine()`; keep Care, Medicine 21605, Meal, P088, and locking tests intact.
   - `v56-phase-03-tab2-preop-ui.test.mjs`: remove `#preop-enema-btn` / `.preop-pair-actions` / `RUN_PREOP_ENEMA` / `DUPLICATE_ENEMA` assertions; update to 2-step UI (`data-step="1|2"`, `Đã xong 2 bước CBM`, `tiếp theo: Thuốc cbm cs`).
   - `v56-phase-04-e2e-and-static-audit.test.mjs`: remove `dm-dv-ky-thuat-thut-thao.json` and `dm-quay-tiep-don.json` fixture entries & Enema route mocks; replay 2-step E2E flow (`IDLE -> CARE_CREATED -> COMPLETED`) + independent `Suất ăn`.
   - `v57-phase-01-stiprol-substitution-domain.test.mjs`: remove `DUPLICATE_ENEMA` assertion; update `care` next-step text to `tiếp theo: Thuốc cbm cs`; keep 100% of `Agatop -> Stiprol` domain tests.
   - `v57-phase-02-stiprol-fallback-service-and-ui.test.mjs`: seed `CARE_CREATED` instead of `ENEMA_ORDERED`; remove `preop-enema-btn` stub; keep 100% of Stiprol service & UI tests.
   - `v57-phase-03-stiprol-e2e-and-audit.test.mjs`: remove Enema fixture/route mocks, `#preop-enema-btn`, and `.preop-pair-actions` assertions; replay 2-step Stiprol E2E flow (`Đã xong 2 bước CBM`).
   - `v58-phase-01-diagnosis-domain-and-formatter.test.mjs`: remove `DUPLICATE_ENEMA` test; update `care` warning headline to `tiếp theo: Thuốc cbm cs`; keep 100% of diagnosis cascade & formatter tests.
   - `v58-phase-02-diagnosis-fallback-service-and-self-heal.test.mjs`: seed `CARE_CREATED` instead of `ENEMA_ORDERED`; remove `preop-enema-btn` stub; update `care` next-step text; keep 100% of diagnosis fallback & P088 self-heal tests.
   - `v58-phase-03-diagnosis-fallback-e2e-and-audit.test.mjs`: remove Enema fixture/route mocks, `#preop-enema-btn`, and `.preop-pair-actions` assertions; replay 2-step diagnosis-fallback E2E (`Đã xong 2 bước CBM`).
   - `v59-phase-01-cement-preop-domain-and-viewmodel.test.mjs`: remove `RUN_PREOP_ENEMA` / `ENEMA_ORDERED` rejection tests (keep `IDLE`, `CARE_CREATED` valid/missing-ID, `COMPLETED` cross-lock); remove `enemaEnabled` assertions; update copy assertions to `đã bỏ qua Agatop/Stiprol` and `tiếp theo: Thuốc cbm cs`.
   - `v59-phase-02-cement-background-orchestrator.test.mjs`: remove `runPreopEnema` / `dm-quay-tiep-don` / `ENEMA_ORDERED` tests; remove `assert.equal(res.data.skippedEnema, true)` (assert `skippedDrugs` instead); keep 100% of Cement exclusion, pre-existing warning, and `OUT_OF_STOCK_ALL` tests.
   - `v59-phase-03-popup-cement-and-headless-content.test.mjs`: remove `preop-enema-btn` / `.preop-pair-actions` / `ENEMA_ORDERED` / `skippedEnema: true` fixtures; update Cement label/note/message expectations to `Không Agatop/Stiprol` / `đã bỏ qua Agatop/Stiprol` and `Đã xong 2 bước CBM`; keep 100% of headless content bridge tests.
   - `v59-phase-04-e2e-and-static-audit.test.mjs`: remove `dm-quay-tiep-don.json` / `preop-enema-btn` / `.preop-pair-actions` assertions; update Cement wording (`Không Agatop/Stiprol`, `đã bỏ qua Agatop/Stiprol`) and `Đã xong 2 bước CBM`.
3. **Legacy Test Reconciliation — Group B: Perf, Cache, Cross-Origin, UI & Guide Suites (18 files):**
   - `v510-phase-01-backend-perf-and-caching.test.mjs`: replace Test 2 (`runPreopEnema` reception counter 2-tier cache) with a `fetchWithTwoTierCache` 2-tier caching test (Tier 1 RAM hit + Tier 2 `storage.session` survival across fresh SW + signer scoping) so 2-tier cache coverage is preserved at 100%.
   - `v510-phase-04-esbuild-e2e-and-perf-audit.test.mjs`: remove `preop-enema-btn` stub & `dm-quay-tiep-don` route mock.
   - `v515-phase-01-popup-hydration-drafts-p205-list-and-sort.test.mjs`: remove `preop-enema-btn` stub and update `Bước 2/3` / `Thụt tháo` assertions to `Bước 2/2: Chờ Thuốc & ký`.
   - `v515-phase-02-sw-cache-eviction-preop-locks-and-timeouts.test.mjs`: reconcile all 3 affected tests without weakening coverage (note: Test 4 `PERF-008` pre-op locks uses `runWithPreopStorageLock` directly and does not call `runPreopEnema`):
     - Test 1 (`PERF-001` eviction): replace `STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX` with literal `"hisReceptionCounter::"` (preserving 401 eviction & origin isolation assertions).
     - Test 2 (`PERF-006` quota fallback): remove the `runPreopEnema` / `quay` portion and `CARE_CREATED` seed while keeping `fetchStaffDirectory`, `fetchPermissionCatalogWithCache`, and direct `fetchWithTwoTierCache` `QUOTA_BYTES` tolerance assertions intact.
     - Test 3 (`PERF-007` slim payload projection): remove the `runPreopEnema` / `dm-quay-tiep-don` sub-section while preserving 100% of permission catalog (`dsQuyenKyId=3, 2202`) slim projection and downstream parity checks.
   - `v515-phase-04-e2e-dist-and-static-audit.test.mjs`: replace `STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX` reference with `"hisReceptionCounter::"` check.
   - `v516-phase-01-sw-network-auth-and-cache.test.mjs`: use `CARE_CREATED` instead of `ENEMA_ORDERED`.
   - `v516-phase-04-cross-origin-workflow-sync.test.mjs`: Step 1 on LAN produces `CARE_CREATED`, Step 2 on VDUH runs `runPreopMedicine()` -> `COMPLETED`, and the VDUH Popup (initially hydrated with `CARE_CREATED` = `"Bước 2/2: Chờ Thuốc & ký"`) verifies the cross-origin `PREOP_PIPELINE_UPDATED` broadcast updates `#preop-stage-badge` to **`"Đã xong 2 bước CBM"`** (ignoring custom-origin broadcasts); also remove `preop-enema-btn` stub.
   - `v516-phase-05-e2e-dist-and-static-audit.test.mjs`: Wave 2D continues `CARE_CREATED -> COMPLETED` via `runPreopMedicine()` (instead of `runPreopEnema()` / `ENEMA_ORDERED` / `dm-quay-tiep-don` mocks) on VDUH origin.
   - `v517-phase-03-light-mode-ui-ux-and-conflict-modal.test.mjs`: update test title & assertions from `data-step=1|2|3` to `data-step=1|2` (`#preop-care-btn[data-step="1"]`, `#preop-medicine-btn[data-step="2"]`, assert `#preop-enema-btn` absent).
   - `v519-phase-01-guide-constants-prefs-and-search.test.mjs`: replace `"Bơm xi măng không thụt tháo P088"` sample entry text with `"Bơm xi măng Không Agatop/Stiprol P088"` (matching the updated domain copy while keeping diacritic-insensitive search assertions equally strict).
   - `v519-phase-02-standalone-guide-page-and-interactions.test.mjs`: update line 274's `cardPreop` DOM stub `textContent` from `"Chuẩn bị mổ CBM Bơm xi măng không thụt tháo Agatop Stiprol P088"` to `"Chuẩn bị mổ CBM Bơm xi măng Không Agatop/Stiprol P088"`.
   - Stub-only DOM cleanup (7 files): remove `preop-enema-btn` stub element from `v510-phase-02`, `v510-phase-03`, `v513-phase-03`, `v514-phase-03`, `v516-phase-03`, `v517-phase-02`, and `v519-phase-04`.
4. **Production Bundle (`extension/dist/`):**
   - Run `npm --prefix extension run build` and verify `validateDistBundle()` succeeds with 0 errors.
   - Verify `dist/manifest.json` stays byte-equivalent to `extension/manifest.json`.
5. **Dual-Origin Manual QA Checklist (`docs/CHECKLIST-v520-remove-enema-service.md`):**
   - Cover both `http://10.212.1.100:2320` (LAN) and `https://his.vduh.org`:
     - Tab 2 UI layout: `1. Chăm sóc cấp 2`, full-width `2. Thuốc cbm cs`, no `Thụt tháo` button, `CBM Bơm xi măng` with `"Không Agatop/Stiprol"`.
     - Standard 2-step flow: `1. Chăm sóc cấp 2` -> `2. Thuốc cbm cs` (`Seduxen 5mg` + `Agatop` or auto-substituted `Stiprol` + `P088`), confirming zero `09090090` / `dm-quay-tiep-don` requests in Chrome DevTools Network tab.
     - 1-click `CBM Bơm xi măng` from `IDLE` and from `CARE_CREATED` (verifying `"(đã bỏ qua Agatop/Stiprol)"` and warning if `Agatop`/`Stiprol` was pre-prescribed manually).
     - Upgrade sanity: in-flight `ENEMA_ORDERED` session in `chrome.storage.session` rehydrates as `Bước 2/2: Chờ Thuốc & ký` and reuses existing `toDieuTriId`.
     - `Suất ăn` (`PT00.Trưa`) independence and `guide.html` (`v5.20`) search/print sanity.
6. **Full Regression Gate:**
   - `npm --prefix extension test` passes 100% (`0` failures, `0` skipped).

### Non-Functional
- Never weaken assertions on `innerHTML`, `classList`, CSP, token isolation, `401` eviction, 2-tier caching, single-IPC preference batching, Stiprol substitution, diagnosis fallback, or `popup.js` budget (`<= 6` static ES modules, `< 500 KB` raw closure).
- Zero real PII, CCCD, BHXH, or live JWT tokens in any `v5.20` file.

---

## 4. How to Implement

1. Delete both obsolete fixture files (`dm-dv-ky-thuat-thut-thao.json`, `dm-quay-tiep-don.json`).
2. Reconcile all 14 Group A legacy test files and 18 Group B legacy test files using minimal, targeted edits that preserve full test intent.
3. Run `npm --prefix extension run build` to regenerate `extension/dist/`.
4. Create `docs/CHECKLIST-v520-remove-enema-service.md`.
5. Create `extension/test/v520-phase-04-e2e-dist-and-static-audit.test.mjs`.
6. Run `npm --prefix extension test` and fix any remaining reconciliation edge case until `0` failures and `0` skipped.
7. Update `plans/261229-1902-v520-remove-enema-service/plan.md` and phase statuses to completed once verification passes.

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Delete | `extension/test/fixtures/preop-597314/dm-dv-ky-thuat-thut-thao.json` | Obsolete `09090090` catalog fixture |
| Delete | `extension/test/fixtures/preop-597314/dm-quay-tiep-don.json` | Obsolete reception-counter fixture (only used by `runPreopEnema`) |
| Modify | 14 Group A legacy test files (`v56-01..04`, `v57-01..03`, `v58-01..03`, `v59-01..04`) | Reconcile to 2-step FSM, updated copy, and dead-fixture removal while keeping 100% of Stiprol/diagnosis/cement coverage |
| Modify | 18 Group B legacy test files (`v510-01..04`, `v513-03`, `v514-03`, `v515-01,02,04`, `v516-01,03,04,05`, `v517-02,03`, `v519-01,02,04`) | Replace `runPreopEnema`/cache-prefix/step/guide/stub references without weakening coverage |
| Modify | `extension/dist/` (generated by `esbuild`) | Rebuilt production MV3 bundle |
| Create | `docs/CHECKLIST-v520-remove-enema-service.md` | Dual-origin manual Chrome QA checklist for `v5.20` |
| Create | `extension/test/v520-phase-04-e2e-dist-and-static-audit.test.mjs` | Single comprehensive E2E + dist + dead-code + security/purity/budget audit suite |

---

## 6. Dependencies

- Phases 01, 02, and 03 completed.
- Locked `esbuild ^0.25.12` already declared in `extension/package.json`.

---

## 7. Constraints

- Keep `extension/manifest.json` untouched (`4` permissions, `4` host origins).
- Do not add any external runtime dependency to `extension/package.json`.
- Do not skip tests (`.skip` / `todo` prohibited); `0` failures and `0` skipped required.
- Do not delete or weaken `Agatop -> Stiprol`, diagnosis fallback, `401` eviction, 2-tier cache, or CSP assertions.

---

## 8. Acceptance Criteria

1. Both dead fixtures (`dm-dv-ky-thuat-thut-thao.json`, `dm-quay-tiep-don.json`) are deleted.
2. All 32 impacted legacy test suites plus all 4 `v5.20` test suites pass 100% (`0` failures, `0` skipped).
3. `npm --prefix extension run build` succeeds and `validateDistBundle()` validates `extension/dist/` with 0 errors.
4. `dist/src/popup/popup.html` and `dist/src/guide/guide.html` contain zero `preop-enema-btn` / `Thụt tháo` / `thut thao` strings, and `dist/src/guide/guide.html` displays `v5.20`.
5. Static dead-code audit proves zero obsolete Enema symbols across `extension/src/`, with `"ENEMA_ORDERED"` confined solely to the migration literal in `ui-helpers.js` and `"hisReceptionCounter::"` confined solely to the pruning literal in `his-api-service.js`.
6. `docs/CHECKLIST-v520-remove-enema-service.md` covers both HIS mirror origins and Chrome DevTools network verification.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v520-phase-04-e2e-dist-and-static-audit.test.mjs`
- **Required Verification Coverage (`node:test` + `node:assert/strict`):**
  1. **End-to-end replay (Popup + SW Message Router + `chrome.storage.session`):**
     - Fresh 2-step flow (`IDLE -> CARE_CREATED -> COMPLETED`) with `Agatop -> Stiprol` fallback, `P088` signed, and `0` calls to `/dm-dv-ky-thuat/tong-hop`, `/dm-quay-tiep-don/theo-tai-khoan`, or `/nb-dv-cdha-tdcn-pt-tt`.
     - Upgrade replay from a persisted legacy `ENEMA_ORDERED` session -> rehydrates as `CARE_CREATED` -> `RUN_PREOP_MEDICINE` completes and reuses existing `toDieuTriId` with `0` duplicate sheet creations.
     - 1-click `CBM Bơm xi măng` outcome shows `"(đã bỏ qua Agatop/Stiprol)"` with zero `"Thụt tháo"` wording.
     - `401` eviction / `clearBearerToken` purges legacy `hisReceptionCounter::*` keys for the failing origin only.
  2. **Production `extension/dist/` integrity:** runs `validateDistBundle(DIST_DIR)`; asserts `dist/manifest.json` equals `extension/manifest.json` (`4` permissions, `4` host origins); verifies `dist/src/popup/popup.html` has `data-step="1"` and `data-step="2"` and no `preop-enema-btn`; verifies `dist/src/guide/guide.html` shows `v5.20` and zero `"thụt tháo"`/`"thut thao"`; asserts zero `prefers-color-scheme: dark` across all `dist/**/*.css`.
  3. **Static dead-code, fixture, security, purity, budget & PII audit:**
     - Zero occurrences across raw `extension/src/` files (including JSDoc, HTML, and `guide.html`) of `09090090`, `17891`, `Thụt tháo` / `thụt tháo` / `thut thao`, `RUN_PREOP_ENEMA`, `runPreopEnema`, `preop-enema-btn`, `preopEnemaBtn`, `DUPLICATE_ENEMA`, `selectEnemaServiceItem`, `hasExistingEnemaOrder`, `buildEnemaTinhTienPayload`, `buildEnemaCreatePayload`, `selectWardExecutionRoom`, `selectPreferredPaymentType`, `resolvePreferredPaymentTypeId`, `projectReceptionCounters`, `RECEPTION_COUNTER_ORIGIN_PREFIX`, `skippedEnema`. Keep clinical drug wording like `"thuốc thụt"` (in `preop-service.js` `OUT_OF_STOCK_ALL` message) intact.
     - `"ENEMA_ORDERED"` appears in `extension/src/` **only** inside `extension/src/shared/ui-helpers.js` (migration literal).
     - `"hisReceptionCounter::"` appears in `extension/src/` **only** inside `extension/src/background/his-api-service.js` (legacy pruning literal).
     - Both obsolete fixtures (`dm-dv-ky-thuat-thut-thao.json`, `dm-quay-tiep-don.json`) do not exist.
     - `popup.js` static closure `<= 6` ES modules, `< 500 KB` raw source bytes, zero `classList`; zero `innerHTML` across all `extension/src/**/*.js` outside `discharge-autofill-engine.js`; pure `src/shared/*`; `docs/CHECKLIST-v520-remove-enema-service.md` covers both origins; zero real JWT/PII patterns across `v5.20` files.
