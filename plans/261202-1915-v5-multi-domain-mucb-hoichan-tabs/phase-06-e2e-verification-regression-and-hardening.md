# Phase 06: E2E Replay Verification, Legacy Regression Alignment, Security Hardening & Live QA Checklist

**Target Plan:** `261202-1915-v5-multi-domain-mucb-hoichan-tabs`  
**Phase File:** `phase-06-e2e-verification-regression-and-hardening.md`  
**Status:** Completed

---

## Objective

Execute full-stack end-to-end replay verification covering every v5.0 journey built from actual HIS HTTP captures (`gan-ki-muc-B/`, `Hoi chan/`, `Ki-Trich-Bien-Ban-HC/`) alongside concurrent LAN + `https://his.vdug.org` multi-domain execution, align superseded v1–v4 test expectations so the entire repository test suite (`npm test`) passes cleanly, audit MV3 manifest/WAR/XSS/module-graph invariants, and publish an actionable Live-HIS Manual QA Checklist (`docs/CHECKLIST-v5-manual-verification.md`).

---

## Scope

- Reconcile and update any v1–v4 test assertions intentionally superseded by v5.0 contract changes so all legacy tests (`phase-01`..`phase-04`, `discharge-phase-01`..`04`, `cover-sheet-phase-01`..`04`, `referral-phase-01`..`04`, `speed-dial-phase-01`..`02`) stay 100% green:
  - `extension/test/phase-01-parsers.test.mjs`: expect dual origins (`HIS_WEB_ORIGIN/*`, `HIS_API_ORIGIN/*`, `${HIS_VDUG_ORIGIN}/*`) in `manifest.host_permissions`, and accept `https://his.vdug.org` patient URLs in `extractPatientIdFromUrl`.
  - `extension/test/discharge-phase-01-domain-and-settings.test.mjs` / `discharge-phase-02` / `discharge-phase-03`: align `DISCHARGE_FIELD_SPECS` length (`14` with `thoiGianRaVien` using `controlType: "dateTime"`), split `departmentHead*`/`hospitalDirector*` settings + legacy migration compatibility, and dual staff controls in Popup.
  - `extension/test/cover-sheet-phase-03` / `04` and `referral-phase-03` / `04` and `speed-dial-phase-01` / `02`: align DOM queries with the new 2-Tab `role="tabpanel"` Widget/Popup layout, `.widget-shell` / `.fab-*` controls, `showDischargeConflictModal`, and `Gán ký Tờ bìa BA + Mục B` label while verifying zero functional regressions in Discharge, Cover Sheet `P478`, Referral `P054`, and Speed Dial behaviors.
  - **Fix Baseline Missing `../Flows/` Dependency:** Replace legacy test disk reads pointing at the gitignored external `../Flows/` directory with self-contained sanitized fixtures under `extension/test/fixtures/` (derived from captured schemas) so `cd extension && npm test` passes 100% offline in clean git clones without requiring untracked local folders (resolving all 16 pre-existing `ENOENT` baseline failures).
- Audit all files in `extension/src/`:
  - Verify `manifest.json` `web_accessible_resources` globs cleanly cover every new `src/content/*.js` and `src/shared/*.js` file (`antd-dom-helpers.js`, `consultation-modal-locator.js`, `consultation-autofill-engine.js`, `consultation-domain.js`).
  - Static check confirming zero `.innerHTML` / `eval` / `new Function` / wildcard permissions / top-level circular TDZ faults.
  - Note **intentional real-device test**: offline tests simulate AntD DOM & HTTP captures faithfully, so we also produce `docs/CHECKLIST-v5-manual-verification.md` specifically verifying AntD React state bindings on live `Thời gian ra viện:` DatePicker and live Hội chẩn form controls across `10.212.1.100:2320` and `https://his.vdug.org`.
- Create full captured-fixture E2E replay test `extension/test/v5-phase-06-e2e-verification.test.mjs`.

---

## Requirements

### Functional
1. **Captured-Fixture Stateful HIS Simulator (`v5-phase-06-e2e-verification.test.mjs`):**
   - Model independent mock servers for `http://10.212.1.100:2301` (LAN User A, `nhanVienId: 1001`) and `https://his.vdug.org` (External User B, `nhanVienId: 4586`), rejecting requests if wrong-origin Bearer token or missing `Authorization` header is sent.
   - Drive realistic HTTP fixtures matching `gan-ki-muc-B/`, `Hoi chan/`, and `Ki-Trich-Bien-Ban-HC/`:
     - Patient `587722` (`gioiTinh: 1`, `tuoi: 58`), Surgery `P114` report, Discharge 14 fields (`thoiGianRaVien === "DD/MM/YYYY 11:00:00"` via `rc-picker` Enter + `.ant-picker-ok > button` + blur + distinct `Tên trưởng khoa` & `Thủ trưởng đơn vị`).
     - Cover Sheet `P478` (`baoCaoId: 1002`) + Mục B `P116` (`baoCaoId: 493`) including decoy `P126` (`349`), `phieu-in` `200` -> `201` fallback, full `PUT /nb-benh-an-muc-b/587722` (`delete payload.id`) & `POST /nv-lich-su-ky/trinh-ky` (retaining 7 nested objects + 74 flattened keys in `duLieu` and `webOrigin` Editor URI), and idempotent repeat click verification.
     - Referral `P054` (`KCV 2202`) verifying signer lookup honors split `hospitalDirectorCode`.
     - Consultation autofill on `/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=587722` starting in `"Hội chẩn thường"` mode: ordered triggers `Cấp hội chẩn` (`"Hội chẩn khoa"`) → `Tiên lượng` (`"Nặng"`) → `Loại hội chẩn` (`"Hội chẩn thông qua mổ"`) swapping DOM to the surgical form, auto-selecting `Mời khoa hội chẩn *` (`"TRUNG TÂM PHẪU THUẬT CỘT SỐNG"`), `12. Loại PT *` (`"Theo yêu cầu"`), `Chủ trì *` / `13. Phẫu thuật viên chính *` / JWT `Thư ký *` (`nhanVienId: 4586`), `2. Tóm tắt tình trạng trước mổ *` (`"Nam 58 tuổi"`, `"Tim đều, T1, T2 rõ"`), `3. Xét nghiệm *` (`"Các xét nghiệm trong giới hạn bình thường"`), `4. Hình ảnh X-quang, CT-Scanner *`, preserved pre-filled `1. Chẩn đoán` / `3. Bệnh kèm theo`, `showDischargeConflictModal` integration on `/chi-tiet/{id}`, and zero clicks on `Lưu [F4]`.
     - Consultation extract `P205` (`trich_bien_ban`, `baoCaoId: 41`) check with 2 records (`134593` and `132074`): confirms newest unsigned `134593` shows `"Gán ký Trích biên bản hội chẩn"`, executes `POST /trinh-ky` `{ baoCaoDaInId, trinhKyVaiTroId: null, nguoiKyId: 4586 }`, refreshes state, and asserts button hides automatically!
2. **Legacy Test Alignment:**
   - Update only explicitly superseded assertions in v1–v4 tests (`phase-01`, `discharge-phase-01..03`, `cover-sheet-phase-03/04`, `referral-phase-03`, `speed-dial-phase-01/02`) while retaining 100% behavioral regression protection for P114, Discharge 13 original fields, Cover Sheet `P478`, Referral `P054`, Address Copy, and Speed Dial UX.
3. **Manifest / Static / Security Audit:**
   - Programmatically verify every `src/content/*.js` and `src/shared/*.js` imported at runtime is matched by `manifest.json` `web_accessible_resources` globs and has clean import resolution in Node.
   - Programmatically scan `extension/src/` files verifying zero `<all_urls>`, zero `tabs` permission, zero `innerHTML` / `outerHTML` / `insertAdjacentHTML` sinks on dynamic data, zero hardcoded personal tokens/passwords, and zero DOM/browser globals inside `extension/src/shared/` (except guarded `chrome.storage` parameter defaults in `discharge-settings.js`).
4. **Live-HIS Manual QA Checklist (`docs/CHECKLIST-v5-manual-verification.md`):**
   - Concise step-by-step live verification runbook covering: LAN (`:2320`) + `https://his.vdug.org` dual login, Popup Settings split `Tên trưởng khoa*` != `Thủ trưởng đơn vị*` & Hội chẩn personnel, `Thời gian ra viện:` (`DD/MM/YYYY 11:00:00`) saving cleanly in HIS modal without AntD form validation error, `Gán ký Tờ bìa BA + Mục B` (`phieu-in` `200`/`201`) confirmation inside HIS print dialog, Consultation surgical mode swap (`Cấp hội chẩn`="Hội chẩn khoa" → `Tiên lượng`="Nặng" → `Loại hội chẩn`="Hội chẩn thông qua mổ", `Mời khoa hội chẩn *` auto-selected, `12. Loại PT *`="Theo yêu cầu", manual `Lưu [F4]`), and conditional `Gán ký Trích biên bản hội chẩn` appearing before signing & disappearing afterward.

### Non-Functional
- **Full-Suite Determinism:** Running `cd extension && npm test` completes deterministically offline with zero network calls, zero flakiness, and exit code `0`.
- **Clean Diff Footprint:** Only documented test updates and hardening fixes belong in Phase 06—no feature scope creep.

---

## How to Implement

### Step 1: Audit & Align Superseded v1–v4 Test Assertions & Self-Contained Fixtures
- Create self-contained anonymized test fixture JSON files in `extension/test/fixtures/` replacing external gitignored `../Flows/` filesystem paths so legacy parser/domain tests never fail with `ENOENT`.
- Run `cd extension && npm test` (once implementation Phases 01–05 finish) and inspect any v1–v4 failures caused solely by deliberate v5.0 contract updates (e.g., `manifest.host_permissions`, 14 vs 13 field count, `controlType: "dateTime"`, split `departmentHead*`/`hospitalDirector*`, combined button label, `.widget-shell` / 2-Tab panel queries).
- Update those test assertions cleanly while keeping all underlying scenario coverage intact.

### Step 2: Write `extension/test/v5-phase-06-e2e-verification.test.mjs`
- Construct stateful dual-origin HIS fetch harness + mocked Chrome extension runtime/tabs/storage/DOM harness.
- Replay complete user workflows sequentially across Tab 1 (`Ra viện + Chuyển tuyến`) and Tab 2 (`Làm Hội chẩn`) on both `http://10.212.1.100:2320` and `https://his.vdug.org`.
- Add static manifest/WAR/XSS/module-graph self-audit test block inside the same test file.

### Step 3: Create `docs/CHECKLIST-v5-manual-verification.md`
- Author clear live-environment QA checklist covering all 7 v5.0 features on `10.212.1.100:2320` and `https://his.vdug.org`, explicitly confirming `Thời gian ra viện:` (`11:00:00`), `Gán ký Tờ bìa BA + Mục B` (`200`/`201`), Consultation two-phase swap (`Cấp hội chẩn`="Hội chẩn khoa" → `Tiên lượng`="Nặng" → `Loại hội chẩn`="Hội chẩn thông qua mổ" → `Mời khoa hội chẩn *` → `12. Loại PT *`="Theo yêu cầu"), manual `Lưu [F4]`, and `P205` signing.

### Step 4: Final Full-Suite Gate Verification
- During implementation Phase 06 execution: run `cd extension && npm test` and verify every legacy and v5 test file passes 100% with zero skipped tests.

---

## Files to Create / Modify

- **Create (Test Fixtures):** `extension/test/fixtures/*` — Self-contained anonymized HTTP/DOM fixtures replacing gitignored `../Flows/` dependencies in legacy tests.
- **Modify (As Needed During Phase 06 Regression Run):** Superseded assertions in `extension/test/phase-01-parsers.test.mjs`, `extension/test/discharge-phase-01-domain-and-settings.test.mjs`, `extension/test/discharge-phase-02-dom-autofill-engine.test.mjs`, `extension/test/discharge-phase-03-ui-ux-and-settings.test.mjs`, `extension/test/cover-sheet-phase-03-ui-and-popup.test.mjs`, `extension/test/cover-sheet-phase-04-e2e-verification.test.mjs`, `extension/test/referral-phase-03-ui-and-popup.test.mjs`, `extension/test/speed-dial-phase-01-widget.test.mjs`, `extension/test/speed-dial-phase-02-e2e-verification.test.mjs` (and any `../Flows/` fixture-path tests).
- **Create:** `docs/CHECKLIST-v5-manual-verification.md` — Concise live-HIS QA runbook for both origins, AntD DatePicker React validation check, Mục B & Trích BBHC signing verification.
- **Create (Test Only):** `extension/test/v5-phase-06-e2e-verification.test.mjs` — Phase 06 full E2E + security/manifest audit test suite.

---

## Dependencies

- All implementation phases (Phases 01–05) completed cleanly.

---

## Constraints

- Never weaken security assertions (e.g., never relax `<all_urls>` ban, sender allowlist checks, idempotency assertions, or `.textContent` XSS checks) when updating legacy tests.
- All mocked E2E API requests must assert exact HTTP paths, query parameters, `uri` headers matching active `webOrigin`, and payload schemas captured in workspace HTTP logs.

---

## Acceptance Criteria

1. `v5-phase-06-e2e-verification.test.mjs` passes all E2E replay flows across dual origins (`10.212.1.100` & `his.vdug.org`), 14-field Discharge + split signers + Referral `KCV`, Combined `P478 + P116` idempotent signing, Consultation DOM autofill (zero `"Lưu"` clicks), conditional `P205` signing + hide-on-complete, and static security/manifest/XSS audit.
2. Full test suite (`cd extension && npm test`) passes across ALL existing v1–v4 test files and ALL 6 new v5 test files with 0 failures and 0 skipped tests.
3. Static scan confirms zero unescaped `.innerHTML`, zero circular ES module TDZ errors, and every content/shared runtime file covered by `manifest.json` `web_accessible_resources`.
4. `docs/CHECKLIST-v5-manual-verification.md` is ready for live HIS operator verification.

---

## Comprehensive File-Based Test

- **Test File:** `extension/test/v5-phase-06-e2e-verification.test.mjs`
- **Execution Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v5-phase-06-e2e-verification.test.mjs`
- **Required Test Cases Covered Inside This Single File:**
  1. **Dual-Origin Concurrent Session Isolation Replay:** Captures simultaneous LAN (`10.212.1.100:2301`, `nhanVienId: 1001`) and `https://his.vdug.org` (`nhanVienId: 4586`) sessions; verifies requests route to exact matching origin with matching JWT and clearing one leaves the other active.
  2. **Tab 1 Full Clinical Journey (`his.vdug.org`):** Runs P114 copy → 14-field Discharge autofill (`DD/MM/YYYY 11:00:00` + separate `Tên trưởng khoa` vs `Thủ trưởng đơn vị`) → combined `P478` + `P116` Mục B signing (verifying `PUT /nb-benh-an-muc-b/587722` & `POST /nv-lich-su-ky/trinh-ky` with 7 nested sub-objects + 74 flattened child keys in `duLieu` + `webOrigin` Editor URI, skipping already-signed `P478` or repeating cleanly) → `P054` Referral create-and-sign honoring split `hospitalDirectorCode`.
  3. **Tab 2 Full Clinical Journey (`Hoi chan/` + `Ki-Trich-Bien-Ban-HC/`):** Confirms zero background network requests while Widget starts collapsed on mount; navigates `/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=587722` → expands widget & runs Consultation autofill (`Cấp hội chẩn`="Hội chẩn khoa" → `Tiên lượng`="Nặng" → `Loại hội chẩn`="Hội chẩn thông qua mổ" swapping DOM → `Mời khoa hội chẩn *`=patient department, `12. Loại PT *`="Theo yêu cầu", `2. Tóm tắt tình trạng trước mổ *` with `Nam 58 tuổi` + `"Tim đều"`, `3. Xét nghiệm *` `"trong giới hạn bình thường"`, `4. Hình ảnh X-quang, CT-Scanner *`, JWT `Thư ký *`, configured `Chủ trì *`/`13. Phẫu thuật viên chính *`, preserves pre-filled `1. Chẩn đoán`/`3. Bệnh kèm theo`, `saveButtonClicks === 0`) → navigates `/chi-tiet/134593` → lazily resolves patient on widget open → sees `Gán ký Trích biên bản hội chẩn` visible → clicks sign (`P205`, `nguoiKyId: 4586`) → refreshes status and verifies button automatically hides.
  4. **Static MV3 Manifest, WAR Coverage, Pure Domain & XSS Security Audit:** Scans `manifest.json` and `extension/src/**/*.js` verifying zero `<all_urls>`, zero `tabs`, full `web_accessible_resources` file match, zero `.innerHTML` / `insertAdjacentHTML` HTML sinks, and clean ES module imports across every source file.
