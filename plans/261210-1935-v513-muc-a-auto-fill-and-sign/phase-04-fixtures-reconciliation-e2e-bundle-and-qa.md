# Phase 04: Anonymized `Muc-A-HC` Fixtures, Legacy Test Reconciliation, `esbuild` Bundle, Dual-Origin QA Checklist & Static Audit

**Status:** ✅ Completed  
**Dependencies:** Phase 01, Phase 02, Phase 03  
**Single Verification Test:** `extension/test/v513-phase-04-e2e-dist-and-static-audit.test.mjs`

---

## 1. Objective

Create anonymized, schema-faithful HTTP replay fixtures derived from `Muc-A-HC/` (BN `603797`), reconcile the 8 impacted legacy test suites to v5.13 contracts without weakening security or clinical invariants, publish the dual-origin live Chrome QA checklist, rebuild `extension/dist/` via `esbuild`, and verify 100% pass across the entire `npm --prefix extension test` suite.

---

## 2. Scope

**In Scope:**
- 5 scrubbed JSON fixtures under `extension/test/fixtures/muc-a-hc-603797/`
- Legacy test suite reconciliation across the 8 impacted `extension/test/*.test.mjs` files
- `docs/CHECKLIST-v513-muc-a-auto-fill-and-sign.md` (manual QA checklist for `http://10.212.1.100:2320` and `https://his.vduh.org`)
- Production bundle rebuild (`npm --prefix extension run build` → `extension/dist/`)
- `extension/test/v513-phase-04-e2e-dist-and-static-audit.test.mjs`
- Full `npm --prefix extension test` regression verification

**Out of Scope:**
- Modifying raw capture files in `Muc-A-HC/` or `tomtatBA.txt`
- Modifying historical `docs/BRIEF-*` or `docs/CHECKLIST-*` files
- Adding new permissions or origins to `extension/manifest.json`

---

## 3. Requirements

### Functional
1. **Anonymized `extension/test/fixtures/muc-a-hc-603797/` Fixture Set (5 JSON Files):**
   - `phieu-in-603797-unsigned.json`: Sanitized `phieu-in` payload containing `P123` (`EMR_BA012`, `baoCaoId: 463`, `trangThai: 0`, `soCapKy: 1`) plus decoys (`P117`, `P661`, `P647`, `P627`, `P704`).
   - `phieu-in-603797-signed.json`: Sanitized `phieu-in` payload after signing (`P123` `trangThai: 10`, synthetic `lichSuKyId: 9006493`, synthetic `nguoiKyId: 9001`, synthetic `tenNguoiKy: "BS Nguyễn Văn A"`).
   - `muc-a-603797-get.json`: Sanitized `GET /api/his/v1/nb-benh-an-muc-a/603797` response preserving exact schema shape (`gioiTinh: 1`, `tuoi: 37`, `ngaySinh`, `chiSoSong.canNang: 60`, nested `benhAn`/`keHoachDieuTri`, readOnly `cdChinh`, etc.) with all PII replaced by synthetic values.
   - `muc-a-603797-put-response.json`: Sanitized `PUT` response matching `EMR_BA012` serialization.
   - `dm-bao-cao-463-fields.json`: Sanitized `EMR_BA012` field-binding metadata snapshot confirming `lyDoDenKham` (`size: 100`), `quaTrinhBenhLy` (`size: 1000`), `ngoaiKhoa` (`size: 2000`), `thanKinh` (`size: 1000`), `tomTatBenhAn` (`size: 1500`), `chiSoSong_*`, and the 14 default fields.
   - Scrub **100%** of real patient/relative/clinician names, CCCD/BHXH/BHYT numbers, phone numbers, street addresses, QR strings, signature image paths, JWT Bearer tokens, and `VD-HIS-APP-*` trace IDs.

2. **Legacy Test Suite Reconciliation:**
   - Update only assertions referencing v5.13 UI contract changes across the 8 impacted legacy test files — removed `#muc-a-subbadge`, unsigned header `badgeText` (`"Chưa ký"` instead of `"Thiếu Mục A [HC]"`), compact `infoText` (`"P123 · Chưa gán ký"` / `"P123 · Đã ký..."`), and unsigned `openButtonText` (`"Mở ↗"`) — while keeping all security, decoy-rejection, lazy-hydration, DOM-recycling, `v510-phase-02` static import graph (`<= 8` modules, zero `cover-sheet-domain.js`), 1 startup `storage.local.get` call, 1 `pagehide` listener, and `assignCoverSheetSigner` non-mutation assertions intact:
     - `extension/test/v52-phase-03-ui-lazy-and-muc-a.test.mjs`
     - `extension/test/v52-phase-04-e2e-perf-and-muc-a.test.mjs`
     - `extension/test/v53-phase-01-mode-domain-and-view-models.test.mjs`
     - `extension/test/v53-phase-03-muc-a-tab2-and-dynamic-mode-ui.test.mjs`
     - `extension/test/v53-phase-04-e2e-verification.test.mjs`
     - `extension/test/v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs`
     - `extension/test/v510-phase-03-dom-recycling-and-consultation-hardening.test.mjs`
     - `extension/test/v510-phase-04-esbuild-e2e-and-perf-audit.test.mjs`

3. **Production Bundle, Dual-Origin QA Checklist & Full Regression:**
   - Publish `docs/CHECKLIST-v513-muc-a-auto-fill-and-sign.md` covering `extension/dist/` reload, LAN (`http://10.212.1.100:2320`) and External (`https://his.vduh.org`), unsigned auto-fill + `Ctrl+Enter` + draft persistence, `I. Lý do vào viện:` derivation/override/`Esc`, signed collapse/lock, and partial-failure retry.
   - Run `npm --prefix extension run build` (`extension/scripts/build.mjs`) and verify `validateDistBundle()` passes cleanly.
   - Run full `npm --prefix extension test` and confirm 100% pass (0 failures, 0 skipped).

### Non-Functional
- Zero PII/JWT/trace leakage in `extension/test/fixtures/muc-a-hc-603797/`.
- Zero circular ESM imports across `extension/src/`.
- Least-privilege `extension/manifest.json` unchanged (4 permissions: `activeTab`, `storage`, `webRequest`, `clipboardWrite`; exact 4 `host_permissions` origins: `http://10.212.1.100:2320/*`, `http://10.212.1.100:2301/*`, `https://his.vduh.org/*`, `https://api-his.vduh.org/*`).
- Zero `innerHTML`, `eval`, or `new Function` in `extension/src/` or `extension/dist/`.

---

## 4. How to Implement

1. **Create the 5 anonymized JSON fixtures** under `extension/test/fixtures/muc-a-hc-603797/` from `Muc-A-HC/` captures with thorough PII scrubbing.
2. **Reconcile the 8 impacted legacy test files** (`v52-phase-03`, `v52-phase-04`, `v53-phase-01`, `v53-phase-03`, `v53-phase-04`, `v510-phase-02`, `v510-phase-03`, `v510-phase-04`), updating removed `#muc-a-subbadge`, `"Chưa ký"`, compact `infoText`, and `"Mở ↗"` assertions while preserving `v510-phase-02`'s `<= 8` static modules, 1 startup `storage.local.get`, and 1 `pagehide` listener invariants.
3. **Publish `docs/CHECKLIST-v513-muc-a-auto-fill-and-sign.md`** for live Chrome QA across both origins.
4. **Create `extension/test/v513-phase-04-e2e-dist-and-static-audit.test.mjs`** covering all test cases in Section 9.
5. **Run `npm --prefix extension run build` and `npm --prefix extension test`** to verify bundle integrity and full regression pass.

---

## 5. Files to Create/Modify

- **Create:** 5 anonymized fixtures in `extension/test/fixtures/muc-a-hc-603797/`
- **Modify:** `extension/test/v52-phase-03-ui-lazy-and-muc-a.test.mjs`
- **Modify:** `extension/test/v52-phase-04-e2e-perf-and-muc-a.test.mjs`
- **Modify:** `extension/test/v53-phase-01-mode-domain-and-view-models.test.mjs`
- **Modify:** `extension/test/v53-phase-03-muc-a-tab2-and-dynamic-mode-ui.test.mjs`
- **Modify:** `extension/test/v53-phase-04-e2e-verification.test.mjs`
- **Modify:** `extension/test/v510-phase-02-popup-lazy-hydration-and-splitting.test.mjs`
- **Modify:** `extension/test/v510-phase-03-dom-recycling-and-consultation-hardening.test.mjs`
- **Modify:** `extension/test/v510-phase-04-esbuild-e2e-and-perf-audit.test.mjs`
- **Create:** `docs/CHECKLIST-v513-muc-a-auto-fill-and-sign.md`
- **Create:** `extension/test/v513-phase-04-e2e-dist-and-static-audit.test.mjs`
- **Rebuild:** `extension/dist/` via `npm --prefix extension run build`

---

## 6. Dependencies

- Phase 01, Phase 02, and Phase 03 completed.

---

## 7. Constraints

- Do **not** modify raw capture files inside `Muc-A-HC/` or `tomtatBA.txt`.
- Do **not** relax any existing XSS, auth, decoy-rejection, or `assignCoverSheetSigner` isolation assertions while reconciling legacy tests.
- Do **not** commit real patient names, CCCD/BHYT IDs, phone numbers, or JWT strings into `extension/test/fixtures/`.

---

## 8. Acceptance Criteria

- [x] All 5 scrubbed fixtures exist in `extension/test/fixtures/muc-a-hc-603797/` with zero PII/JWT leakage.
- [x] All 8 impacted legacy test files pass cleanly under v5.13 contracts without weakened security/clinical assertions or relaxed `v510-phase-02` bundle/startup/listener invariants.
- [x] `docs/CHECKLIST-v513-muc-a-auto-fill-and-sign.md` documents end-to-end manual QA steps for both LAN `:2320` and `https://his.vduh.org`.
- [x] `npm --prefix extension run build` succeeds and `validateDistBundle()` passes on `extension/dist/`.
- [x] `extension/test/v513-phase-04-e2e-dist-and-static-audit.test.mjs` passes all 5 E2E, bundle, security, circular-import, and PII audits.
- [ ] Full `npm --prefix extension test` suite passes 100% (0 failures, 0 skipped).

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v513-phase-04-e2e-dist-and-static-audit.test.mjs`

Concrete test cases:
1. **Full Popup → Background → Fixture-Backed Mock HIS E2E Flow (LAN & External `his.vduh.org`):** Drives popup Tab 2 from hydration through typing `2. Bệnh ngoại khoa:`, verifying derived `I. Lý do vào viện:`, clicking `Làm mục A`, asserting exact `PUT` payload (`tomtatBA.txt`, all 14 defaults, `chiSoSong` vitals within ranges, `canNang` preserved), empty-body `POST trinh-ky`, post-check `GET phieu-in`, form auto-collapse, draft removal, and inline vitals summary on both `http://10.212.1.100:2301` and `https://api-his.vduh.org`.
2. **Signed Patient Reload & Lock E2E:** Loads `phieu-in-603797-signed.json`, verifies `#muc-a-form-body` and `#muc-a-run-btn` stay hidden, and verifies `assignCoverSheetSigner` still never touches `P123`.
3. **Partial-Failure & Retry Recovery E2E:** Simulates `PUT` success + `trinh-ky` `500` preserving popup draft text, then retries successfully to reach collapsed signed state and clear draft.
4. **Built `extension/dist/` Bundle & Manifest Audit:** Runs `validateDistBundle()`, verifies `popup.html`, `popup.css`, `popup.js`, `service-worker.js` inside `extension/dist/` include v5.13 UI/service symbols, lack `#muc-a-subbadge`, and keep `manifest.json` least-privilege.
5. **Static Security, Circular-Import, Bundle-Splitting & Fixture PII Hygiene Audit:** Verifies zero `innerHTML`/`eval`/`new Function` across `extension/src/`, zero dynamic `import()` in `background/`, zero DOM/`chrome.*` in `shared/`, zero circular ESM imports, `ui-helpers.js` ↔ `muc-a-domain.js` `===` helper re-export identity, `popup.js` staying at `<= 8` static modules with zero `cover-sheet-domain.js`/`muc-a-domain.js` import, and zero real PII/JWT patterns inside `extension/test/fixtures/muc-a-hc-603797/`.
