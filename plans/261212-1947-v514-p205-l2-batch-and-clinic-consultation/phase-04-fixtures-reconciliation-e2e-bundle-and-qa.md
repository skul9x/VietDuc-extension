# Phase 04: Anonymized Fixtures, `.gitignore` Hygiene, Legacy Reconciliation, `esbuild` Bundle & QA

**Status:** ✅ Completed  
**Dependencies:** Phases 01–03 completed and passing  
**Single Verification Test:** `extension/test/v514-phase-04-e2e-dist-and-static-audit.test.mjs`

---

## 1. Objective

Harden and finalize `v5.14` for production Chrome installation by:
1. Creating scrubbed, anonymized JSON replay fixtures from `gan-ki-to-HC-bm055/` and `hoichanphongkham4/` (zero JWTs, zero sensitive patient PII).
2. Securing repository hygiene by excluding live capture folders (`HIS-VDUH/`, `gan-ki-to-HC-bm055/`, `hoichanphongkham*/`, `*.zip`) in `.gitignore`.
3. Reconciling any legacy tests impacted by additive `parseHisRoute`, `extractExtractMinutesSignStatus`, or Popup changes.
4. Rebuilding `extension/dist/` via `npm --prefix extension run build` + `validateDistBundle()`, publishing the dual-origin manual QA checklist, and passing a full E2E + bundle + static audit suite.

---

## 2. Scope

**In Scope:**
- Create scrubbed JSON fixtures under `extension/test/fixtures/p205-level2-604362/` and `extension/test/fixtures/clinic-consultation-609248/`.
- Update root `.gitignore` to ignore live capture directories and `.zip` archives.
- Audit and reconcile legacy test suites in `extension/test/` (checking `v5-phase-01`, `v5-phase-03`, `v5-phase-05`, `v55-phase-01`, `v55-phase-02`, `v510-phase-02`, `v511-phase-03`, `v512-phase-04`, `v513-phase-04`).
- Build `extension/dist/` (`npm --prefix extension run build`) and verify `validateDistBundle()`.
- Create `docs/CHECKLIST-v514-p205-l2-batch-and-clinic-consultation.md`.
- Create `extension/test/v514-phase-04-e2e-dist-and-static-audit.test.mjs`.

**Out of Scope:**
- Adding new product features beyond Phases 01–03.
- Modifying runtime logic unless required to resolve a real regression uncovered during reconciliation or E2E verification.

---

## 3. Requirements

### Functional
1. **Anonymized Replay Fixtures:**
   - `extension/test/fixtures/p205-level2-604362/`:
     - `phieu-in-604362-l1-signed-l2-pending.json` (L1 `trangThai: 50`, `fileSauKy`, L2 `quyenKyId: 2202, nguoiKyId: null, trangThai: 10`)
     - `phieu-in-604362-l2-assigned.json` (L2 `nguoiKyId: 4564, tenNguoiKy: "Đinh Ngọc Sơn", trangThai: 10`)
     - `trinh-ky-p205-l2-response.json` (`POST /nv-lich-su-ky/trinh-ky` `200 OK` response)
     - `quyen-ky-2202-sample.json` (sanitized subset containing `4564 / BM055`, `4584 / VD01207`, `4585 / VD01244`)
   - `extension/test/fixtures/clinic-consultation-609248/`:
     - `dot-dieu-tri-609248-outpatient.json` (sanitized outpatient `noiTru: false`, `khoaId: 187`, demographics, placeholder patient name)
     - `bien-ban-hoi-chan-609248-list.json` (sanitized `chuTriId: 4564`, `chuTri: { id: 4564, ma: "BM055", ten: "Đinh Ngọc Sơn" }`, `dsKhoaHoiChanId: [180]`, `tenKhoaHoiChan: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG"`)
   - **Zero secrets/PII:** Every fixture must be completely scrubbed of `Bearer` tokens, JWT strings (`eyJ...`), `trace` IDs (`VD-HIS-APP-...`), `anhKy` / `anh-ky` signature image paths (`.png`/`.jpg`), `soCanCuoc` (citizen IDs), `soBaoHiemXaHoi`, `soDienThoai` (phone numbers), `ngaySinh` (birthdates), `diaChi` (real home addresses), and BHYT codes (specifically noting `chuTri` in `hoichanphongkham4/` contains real clinician `soCanCuoc`, `soBaoHiemXaHoi`, `anhKy`, and `ngaySinh` that must be scrubbed/omitted).

2. **`.gitignore` Capture Exclusion:**
   - Verify `*.zip` and `HIS-VDUH/` remain in `.gitignore` (already present) and add `gan-ki-to-HC-bm055/`, `hoichanphongkham/`, `hoichanphongkham2/`, `hoichanphongkham3/`, `hoichanphongkham4/` (or `hoichanphongkham*/`) so live captures containing JWTs and patient data are never staged into Git.

3. **Legacy Test Reconciliation & Full Regression Pass:**
   - Run the full existing suite (`npm --prefix extension test`) after Phases 01–03 and update any brittle exact-match assertions in legacy tests (e.g., `v510-phase-02` `POPUP_EL_IDS` if referenced, or `v5-phase-01` negative route assertions) while preserving all architectural invariants.

4. **Production `esbuild` Bundle & Validation:**
   - Run `npm --prefix extension run build` (`extension/scripts/build.mjs`) and confirm `validateDistBundle()` passes on `extension/dist/` (manifest targets, content WAR coverage, zero dynamic `import()` in SW, zero `eval`/`new Function`/inline script CSP violations).

5. **QA Checklist Document:**
   - Create `docs/CHECKLIST-v514-p205-l2-batch-and-clinic-consultation.md` covering live verification on both `http://10.212.1.100:2320` and `https://his.vduh.org`:
     - Clinic consultation autofill on `/kham-benh/...?tab=0` and `?tab=4` verifying `Loại hội chẩn` swap + `Mời khoa hội chẩn = TRUNG TÂM PHẪU THUẬT CỘT SỐNG`, plus inpatient-section hiding/zero-inpatient-RPC verification.
     - P205 Level-1 sign -> auto-enqueue -> Chrome restart / SW termination persistence -> Level-2 batch sign from patient list page -> pre-check `waiting_l1_digital` retention + L2 assignment removal.
     - **MV3 DevTools Keep-Alive Trap note:** Explicitly instruct QA to test Service Worker crash/termination recovery with Service Worker DevTools **CLOSED** (or via **Terminate** in `chrome://serviceworker-internals`), because leaving DevTools open artificially keeps the Service Worker alive indefinitely.
     - Confirm `manifest.json` retains exact 4 permissions: `["activeTab", "storage", "webRequest", "clipboardWrite"]`.

### Non-Functional
- **Static Security & Bundle Audit:** Verify zero circular ESM imports, `popup.js <= 8` static imports, zero `innerHTML`/`eval`/`new Function`, zero DOM/chrome references in `extension/src/shared/*`, and zero JWT strings inside `extension/test/fixtures/`.

---

## 4. How to Implement

1. Extract and scrub the 6 fixture JSON files from `gan-ki-to-HC-bm055/` and `hoichanphongkham4/` (replacing real patient names/addresses/IDs with anonymized placeholders while preserving exact schema and clinician IDs).
2. Update root `.gitignore`.
3. Run the full test suite, reconcile any impacted legacy tests cleanly, and verify 100% pass.
4. Run `npm --prefix extension run build` and verify `extension/dist/` integrity.
5. Write `docs/CHECKLIST-v514-p205-l2-batch-and-clinic-consultation.md`.
6. Create and pass `extension/test/v514-phase-04-e2e-dist-and-static-audit.test.mjs`.

---

## 5. Files to Create / Modify

| File | Action | Purpose |
|---|---|---|
| `extension/test/fixtures/p205-level2-604362/*.json` (4 files) | Create | Anonymized P205 Level-2 & `2202` catalog fixtures |
| `extension/test/fixtures/clinic-consultation-609248/*.json` (2 files) | Create | Anonymized outpatient clinic & `chuTriId` consultation fixtures |
| `.gitignore` | Modify | Ignore live capture directories and `.zip` archives |
| `docs/CHECKLIST-v514-p205-l2-batch-and-clinic-consultation.md` | Create | Dual-origin live Chrome QA checklist |
| `extension/test/v514-phase-04-e2e-dist-and-static-audit.test.mjs` | Create | End-to-end replay, `dist/` bundle integrity, and static audit test |

---

## 6. Dependencies

- Phases 01, 02, and 03 implemented.
- `extension/scripts/build.mjs` (`buildExtension` and `validateDistBundle`).

---

## 7. Constraints

- **Zero live secrets in fixtures or `dist/`:** Static audit test must scan all `v5.14` fixtures and fail if any `eyJ` JWT or `Bearer ` token appears.
- **Zero circular imports & strict bundle parity:** Both `extension/src/` and built `extension/dist/` must pass every check with `0` failures and `0` skipped tests.

---

## 8. Acceptance Criteria

1. All 6 anonymized fixtures exist and contain zero JWT/PII strings.
2. `.gitignore` excludes all local capture folders (`HIS-VDUH/`, `gan-ki-to-HC-bm055/`, `hoichanphongkham*/`, `*.zip`).
3. `npm --prefix extension run build` succeeds and `validateDistBundle()` passes on `extension/dist/`.
4. `extension/test/v514-phase-04-e2e-dist-and-static-audit.test.mjs` passes 100%, and the entire `npm --prefix extension test` suite passes with `0` failures and `0` skipped tests.
5. `docs/CHECKLIST-v514-p205-l2-batch-and-clinic-consultation.md` is complete and accurate.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v514-phase-04-e2e-dist-and-static-audit.test.mjs`
- **Scenarios Covered:**
  1. **End-to-End Clinic Consultation + P205 L1 -> L2 Batch Replay (against built `extension/dist/` or source ESM wired end-to-end):**
     - Parses `/kham-benh/2084/21076858/609248/2612120030?tab=0` → runs `GET_CONSULTATION_CONTEXT` using `dot-dieu-tri-609248-outpatient.json` → verifies `TRUNG TÂM PHẪU THUẬT CỘT SỐNG` department.
     - Runs `SIGN_CONSULTATION_EXTRACT` (P205 L1) → verifies automatic enqueue into `chrome.storage.local` with `chuTriId: 4564` from `bien-ban-hoi-chan-609248-list.json`.
     - Simulates Service Worker restart (fresh `createMessageHandler` + `getP205L2QueueState`) → triggers `RUN_P205_L2_BATCH_SIGN` against `phieu-in-604362-l1-signed-l2-pending.json`, `quyen-ky-2202-sample.json`, and `trinh-ky-p205-l2-response.json` → verifies `POST /trinh-ky { id, chuKySo: 2, nguoiKyId: 4564 }` and clean queue depletion.
  2. **Production Bundle Integrity Check (`validateDistBundle`):**
     - Verifies `extension/dist/manifest.json` (retaining exact 4 permissions `["activeTab", "storage", "webRequest", "clipboardWrite"]`), bundled `service-worker.js`, bundled `popup.js`, all `content/*.js` WAR targets, zero dynamic `import()`, and zero CSP violations.
  3. **Static Architecture & Hygiene Audit:**
     - Asserts zero circular ESM imports across `shared/`, `popup/`, `content/`, and sibling `background/` services (excluding the legacy `his-api-service.js` token-store/router hub, matching `v5.12`/`v5.13`), plus explicit assertion that `cover-sheet-service.js` never imports `consultation-service.js`; `popup.js <= 8` static ES imports and `< 260 KB` total static graph source; zero `window`/`document`/`chrome.*` in `extension/src/shared/*`; zero `eyJ`/`Bearer `/`VD-HIS-APP-`/`anh-ky`/`.png`/`.jpg`/phone/CCCD/BHYT tokens in `extension/test/fixtures/`; and `.gitignore` coverage of capture folders.
