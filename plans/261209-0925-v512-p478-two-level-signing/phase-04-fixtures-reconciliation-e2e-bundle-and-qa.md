# Phase 04: Anonymized `ki-to-bia` & `Gan-ki-thu-truong` Fixtures, Legacy Reconciliation, `esbuild` Bundle & E2E/Static Audit

**Status:** ✅ Completed  
**Dependencies:** Phase 01, Phase 02, Phase 03  
**Single Verification Test:** `extension/test/v512-phase-04-e2e-dist-and-static-audit.test.mjs`

---

## 1. Objective

Create anonymized, schema-faithful HTTP replay fixtures from both `ki-to-bia/` and `Gan-ki-thu-truong/`, reconcile all impacted legacy test suites to v5.12 contracts without weakening security/clinical invariants, publish the dual-origin manual QA checklist, rebuild `extension/dist/` via `esbuild`, and verify 100% pass across all unit, E2E, bundle, PII hygiene, and static security audits.

---

## 2. Scope

**In Scope:**
- `extension/test/fixtures/ki-to-bia-594441/` (6 scrubbed JSON replay fixtures derived from `ki-to-bia/`)
- `extension/test/fixtures/gan-ki-thu-truong-594441/` (4 scrubbed JSON replay fixtures derived from `Gan-ki-thu-truong/`)
- Legacy test suite reconciliation across impacted `extension/test/*.test.mjs` files
- `docs/CHECKLIST-v512-p478-two-level-signing.md` (live Chrome verification checklist for LAN `:2320` and `https://his.vduh.org`)
- Production bundle rebuild (`npm --prefix extension run build` → `extension/dist/`)
- Creation of `extension/test/v512-phase-04-e2e-dist-and-static-audit.test.mjs`
- Full `npm --prefix extension test` regression verification

**Out of Scope:**
- Modifying `ki-to-bia/` or `Gan-ki-thu-truong/` raw capture files
- Modifying historical `docs/reports/*` or previous `docs/BRIEF-*` / `docs/CHECKLIST-*` files

---

## 3. Requirements

### Functional
1. **Anonymized `ki-to-bia-594441/` & `gan-ki-thu-truong-594441/` Fixture Sets:**
   - Under `extension/test/fixtures/ki-to-bia-594441/` (6 JSON files):
     - `dm-bao-cao-chan-ky-1002.json` (`soCapKy: 2`, `quyenKy1Id: 3`, `quyenKy2Id: 2202`)
     - `phieu-in-594441-level1-only.json` (`P478` `chuKySo: 1`, `lichSuKyId: 3553299`, synthetic `BS_LEVEL1` id `4576`)
     - `phieu-in-594441-level2-signed.json` (`P478` `chuKySo: 2`, 2 `dsChuKy` entries, synthetic `BS_LEVEL1` + `BS_DIRECTOR` id `4584` code `VD01207`)
     - `to-bia-594441-level1-only.json` (`nb-benh-an-to-bia/594441` after Level 1 with `lichSuKy.id: 3553299`)
     - `to-bia-594441-level2-signed.json` (`nb-benh-an-to-bia/594441` after Level 2)
     - `kcv-catalog-2202.json` (anonymized `dsQuyenKyId=2202` catalog containing `VD01207` / `BS_DIRECTOR` id `4584` and `BM055` / `BS_DIRECTOR_B` id `4564`)
   - Under `extension/test/fixtures/gan-ki-thu-truong-594441/` (4 JSON files):
     - `phieu-in-001-l1-signed-l2-placeholder.json` (`P036` id `3553301` + `P060` id `3553320` with L1 `trangThai: 50` and empty HIS L2 placeholder `{ chuKySo: 2, nguoiKyId: null, trangThai: 10 }`)
     - `phieu-in-001-p036-l2-assigned.json` (intermediate state after `P036` L2 assigned, `P060` still at placeholder)
     - `phieu-in-001-both-l2-assigned.json` (final state with `P036` & `P060` both `chuKySo: 2`, `nguoiKyId` assigned)
     - `trinh-ky-l2-responses.json` (sanitized `POST /trinh-ky` `200 OK` responses for `3553301` & `3553320`)
   - Scrub **all** real patient/clinician names, CCCD/BHXH/BHYT numbers, phone numbers, bank accounts, QR payloads, signature image paths, JWT Bearer tokens, and `VD-HIS-APP-*` trace IDs.
2. **Legacy Test Reconciliation:**
   - Audit and update impacted legacy tests (preserving all security, XSS, MV3, idempotency, and clinical safety assertions):
     - `extension/test/cover-sheet-phase-01-domain.test.mjs`
     - `extension/test/cover-sheet-phase-02-background-service.test.mjs`
     - `extension/test/cover-sheet-phase-03-ui-and-popup.test.mjs`
     - `extension/test/cover-sheet-phase-04-e2e-verification.test.mjs`
     - `extension/test/referral-phase-03-ui-and-popup.test.mjs`
     - `extension/test/v5-phase-02-discharge-time-and-muc-b-signing.test.mjs`
     - `extension/test/v5-phase-05-two-tab-ui-and-popup.test.mjs`
     - `extension/test/v51-phase-03-ui-ux-and-four-form-ui.test.mjs`
     - `extension/test/v52-phase-01-backend-perf-and-muc-a.test.mjs`
     - `extension/test/v52-phase-03-ui-lazy-and-muc-a.test.mjs`
     - `extension/test/v52-phase-04-e2e-perf-and-muc-a.test.mjs`
     - `extension/test/v53-phase-01-mode-domain-and-view-models.test.mjs`
     - `extension/test/v53-phase-03-muc-a-tab2-and-dynamic-mode-ui.test.mjs`
   - Reconciliation rule: tests validating legacy 1-level cover-sheet flows explicitly set `soCapKy: 1` where single-level completion is intended, while tests validating full cover-sheet or referral flows supply mocked `dsQuyenKyId=2202` + Level-2 handlers and assert v5.12 contracts cleanly.
3. **Production Bundle & Live Chrome QA Checklist:**
   - Publish `docs/CHECKLIST-v512-p478-two-level-signing.md` covering both `http://10.212.1.100:2320` (LAN) and `https://his.vduh.org` (External), including both `P478` 2-level signing and `"Gán kí thủ trưởng"` (`P036` + `P060`).
   - Run `npm --prefix extension run build` (`extension/scripts/build.mjs`) and verify `validateDistBundle()` succeeds with updated `extension/dist/` artifacts.
   - Run full `npm --prefix extension test` and confirm 100% pass (0 failures, 0 skipped).

### Non-Functional
- Zero PII/JWT/trace leakage in `extension/test/fixtures/ki-to-bia-594441/` and `extension/test/fixtures/gan-ki-thu-truong-594441/`.
- Zero circular ESM imports across `extension/src/`.
- Least-privilege `extension/manifest.json` (`activeTab`, `storage`, `webRequest`, exact 3 `host_permissions` origins).

---

## 4. How to Implement

1. **Create anonymized fixtures** under `extension/test/fixtures/ki-to-bia-594441/` (6 files) and `extension/test/fixtures/gan-ki-thu-truong-594441/` (4 files).
2. **Reconcile impacted legacy tests** cleanly after running `npm --prefix extension test` to pinpoint exact impacted assertions.
3. **Publish `docs/CHECKLIST-v512-p478-two-level-signing.md`:** Cover `extension/dist/` load, `P478` `0→2` + `1→2` resume + `soCapKy === 1` + partial continuation to `P116`, AND `"Gán kí thủ trưởng"` (`P036` + multi-`P060`, missing `P060`, `3B` unsigned L1 block + `4C` partial continuation, and `Ra viện` vs `Chuyển tuyến` parity) on both LAN `:2320` and `https://his.vduh.org`.
4. **Create `extension/test/v512-phase-04-e2e-dist-and-static-audit.test.mjs`** covering all test cases in Section 9.
5. **Run build & full test verification:** `npm --prefix extension run build` and `npm --prefix extension test`.

---

## 5. Files to Create/Modify

- **Create:** 6 anonymized fixtures in `extension/test/fixtures/ki-to-bia-594441/`
- **Create:** 4 anonymized fixtures in `extension/test/fixtures/gan-ki-thu-truong-594441/`
- **Modify:** Impacted legacy tests among the suites listed in Section 3
- **Create:** `docs/CHECKLIST-v512-p478-two-level-signing.md`
- **Create:** `extension/test/v512-phase-04-e2e-dist-and-static-audit.test.mjs`
- **Modify (Build Output):** `extension/dist/` (via `npm --prefix extension run build`)

---

## 6. Dependencies

- Phase 01, Phase 02, and Phase 03 completed.

---

## 7. Constraints

- Never include real patient names, clinician names, CCCD/BHYT/phone/bank numbers, QR strings, or real JWTs inside either new fixture folder.
- Never relax XSS, manifest least-privilege, origin-isolation, or idempotency assertions while reconciling legacy tests.
- Never depend on raw `ki-to-bia/` or `Gan-ki-thu-truong/` capture folders at test runtime in Phase 04; replay strictly from `extension/test/fixtures/`.

---

## 8. Acceptance Criteria

- [x] All 10 anonymized fixtures exist under `extension/test/fixtures/ki-to-bia-594441/` and `extension/test/fixtures/gan-ki-thu-truong-594441/` and pass automated PII/JWT hygiene checks.
- [x] All legacy tests and all 4 v5.12 phase tests pass via `npm --prefix extension test` (0 failures, 0 skipped).
- [x] `npm --prefix extension run build` completes cleanly and `validateDistBundle()` passes on `extension/dist/`.
- [x] `docs/CHECKLIST-v512-p478-two-level-signing.md` covers both `http://10.212.1.100:2320` and `https://his.vduh.org`.
- [x] `node --import ./extension/test/setup.mjs --test extension/test/v512-phase-04-e2e-dist-and-static-audit.test.mjs` passes 100% (0 failures, 0 skipped).

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v512-phase-04-e2e-dist-and-static-audit.test.mjs`

Concrete test cases:
1. **Dual-Origin Stateful `ki-to-bia-594441` Replay (`:2320/:2301` & `https://his.vduh.org`):** Replays `0→2` fresh flow, `1→2` resume flow (other clinician's L1), and partial-failure recovery (`L2` KCV fail → `P116` succeeds → retry completes `L2` with 0 duplicate `L1`/`P116` writes).
2. **Dual-Origin Stateful `gan-ki-thu-truong-594441` Replay (`:2320/:2301` & `https://his.vduh.org`):** Replays `P036` + `P060` with HIS L2 placeholder (`nguoiKyId: null, trangThai: 10`), multi-item `P060`, missing `P060` non-error skip, `3B` L1-not-digitally-signed gate + `4C` continuation, and exact `{ id, chuKySo: 2, nguoiKyId }` wire payloads.
3. **Production `extension/dist/` Bundle Integrity:** Runs `validateDistBundle()` and verifies `dist/src/background/service-worker.js`, `dist/src/popup/popup.html`, and `dist/src/popup/popup.js` contain the v5.12 `P478` 2-level and `Gán kí thủ trưởng` markers.
4. **Static Fixture PII & JWT Hygiene Audit:** Scans all 10 JSON files across both new fixture folders asserting zero `eyJ`, `Bearer `, `VD-HIS-APP-`, or real names/CCCD/BHYT/phone/bank strings.
5. **Static Security, Purity & Dependency Audit:** Verifies `manifest.json` minimal permissions, zero `innerHTML`/`eval`/`new Function`, zero dynamic `import()` in `src/background/`, pure `src/shared/`, and zero circular imports between `cover-sheet-service.js` and `referral-service.js`.
