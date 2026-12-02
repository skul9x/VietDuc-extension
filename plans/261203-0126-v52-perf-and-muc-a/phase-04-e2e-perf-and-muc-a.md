# Phase 04: Capture Fixtures, Legacy Alignment, E2E + Perf Audit & Dual Checklists

**Target Plan:** `261203-0126-v52-perf-and-muc-a`  
**Phase File:** `phase-04-e2e-perf-and-muc-a.md`  
**Status:** ✅ Completed  

---

## Objective

Create anonymized `Check_vo_benh-an/` HTTP fixtures (`extension/test/fixtures/vo-benh-an-587722/`), reconcile all intentionally updated performance and Mục A [HC] assertions across legacy tests (`v1`–`v5.1`) in one clean pass without relaxing any clinical or security invariants, publish the two separate live-Chrome verification checklists (`docs/CHECKLIST-v52-performance-profiling.md` and `docs/CHECKLIST-muc-a-manual-verification.md`), and verify the entire end-to-end flow + performance counters + static MV3 audit in one comprehensive E2E test file.

---

## Scope

- Create anonymized fixtures under `extension/test/fixtures/vo-benh-an-587722/`:
  - `phieu-in-201-muc-a-signed.json` (contains `P478`, `P116`, `P123` signed `trangThai: 60` / `lichSuKyId: 3204424`, plus decoys `P117` and `P035`, zero live JWTs).
  - `phieu-in-201-muc-a-unsigned.json` (`P123` reset to `trangThai: 0` / `lichSuKyId: null`).
- Reconcile deliberately updated assertions across affected legacy tests once cleanly:
  - `extension/test/phase-03-content-ui.test.mjs` (split Navigation API primary vs absent-`navigation` `MutationObserver` fallback).
  - `extension/test/v5-phase-01-multi-domain-routes-and-settings.test.mjs` (`webRequest` filter `types: ["xmlhttprequest"]` + split Navigation API vs `MutationObserver` fallback).
  - `extension/test/cover-sheet-phase-03-ui-and-popup.test.mjs` & `extension/test/cover-sheet-phase-04-e2e-verification.test.mjs` (open button `"Mở Mục A [HC]"` targeting `buildMucAEditorUrl` while retaining `data.editorUrl` `P478` contract).
  - `extension/test/v5-phase-05-two-tab-ui-and-popup.test.mjs` (lazy Tab 2 click-load in Case B + `searchDebounceMs: 0` or debounce wait in Case 5 + Mục A [HC] card text if asserted).
  - `extension/test/v5-phase-06-e2e-verification.test.mjs`, `v51-phase-03-ui-ux-and-four-form-ui.test.mjs`, and `v51-phase-04-e2e-verification.test.mjs` (any superseded title/button/perf expectations).
- Create **2 separate** live Chrome QA checklists:
  - `docs/CHECKLIST-v52-performance-profiling.md`
  - `docs/CHECKLIST-muc-a-manual-verification.md`
- Create `extension/test/v52-phase-04-e2e-perf-and-muc-a.test.mjs`.
- **Out of scope:** Additional product features beyond v5.2 Performance Optimization & Mục A [HC] briefs.

---

## Requirements

### Functional
1. **Self-Contained `Check_vo_benh-an/` Replay Fixtures (`extension/test/fixtures/vo-benh-an-587722/`):**
   - Store sanitized JSON snapshots preserving `P478`, `P123`, `P116`, `P117`, and `P035` structures with zero live Bearer tokens (`eyJhbGci`) and zero external `../Check_vo_benh-an/` references in test files.

2. **One-Pass Legacy Test Reconciliation (Zero Weakened Invariants):**
   - Reconcile `phase-03-content-ui.test.mjs` and `v5-phase-01-multi-domain-routes-and-settings.test.mjs` for `types: ["xmlhttprequest"]` and Navigation API vs conditional `MutationObserver` fallback.
   - Reconcile `cover-sheet-phase-03-ui-and-popup.test.mjs` and `cover-sheet-phase-04-e2e-verification.test.mjs` for `"Mở Mục A [HC]"` opening `buildMucAEditorUrl` (`EMR_BA012`).
   - Reconcile `v5-phase-05-two-tab-ui-and-popup.test.mjs` (and any affected checks in `v5-phase-06`, `v51-phase-03`, `v51-phase-04`) for lazy Tab 2 load, `searchDebounceMs: 0`, and `"Bìa BA & Mục B [HC]"` / `"Mở Mục A [HC]"` copy.
   - Preserve 100% of security, XSS, origin-isolation, 4-form signing, Discharge 14-field autofill, Consultation 0-Lưu, and idempotency invariants.

3. **Two Separate Live Chrome QA Checklists:**
   - **`docs/CHECKLIST-v52-performance-profiling.md`:** Chrome DevTools **Performance** (0 `MutationObserver` callbacks on HIS hover/scroll, 0 DOM mounts on `/danh-sach`, single-pass autofill without Long Tasks), **Service Worker** console (`<= 1` `chrome.storage.session.get` across 60+ patient-load requests, 2-tier Staff Cache + `"↻ Tải lại"`), **Popup** load & lazy Tab 2 Network check + 2,000-staff search smoothness, and **Memory > Heap Snapshot** (`0` Detached nodes after 5× Popup & Conflict Modal cycles).
   - **`docs/CHECKLIST-muc-a-manual-verification.md`:** Live `Load unpacked` check across `http://10.212.1.100:2320` and `https://his.vdug.org` verifying `"Bìa BA & Mục B [HC]"`, `Mục A [HC]: Đã ký` (`587722`) / `Chưa ký` / `Không có`, `"Thiếu Mục A [HC]"` yellow header badge + locked `"Đã gán ký"` sign button when `P478` + `P116` are signed and `P123` is unsigned, `"Mở Mục A [HC]"` opening `EMR_BA012` / `P123` / `463` Editor, and `0` `GET /nb-benh-an-muc-a` requests.

4. **Combined E2E Performance Replay, Mục A Replay & Static Audit (`extension/test/v52-phase-04-e2e-perf-and-muc-a.test.mjs`):**
   - Drive all real extension modules end-to-end across dual origins (`10.212.1.100` & `https://his.vdug.org`) against `ki-4-to-587722`, `v5-587722`, and `vo-benh-an-587722` fixtures with instrumented counters verifying:
     - **Network & SW counters:** 60-request bearer burst (`<= 1` `storage.get`/`set`), 1-call `GET_AUTH_STATUS` batch, 2-tier 15m Staff Cache + `forceRefresh`, hybrid 1+parallel `P205` scan + single-record rescan skip, and `0` `/nb-benh-an-muc-a` calls during Mục A checks.
     - **DOM & Lazy Content counters:** `0` DOM mounts and `0` `MutationObserver`s on `/danh-sach` with `win.navigation`, lazy mount on patient route, `0` `querySelectorAll("*")` inside `LabelIndex`, scoped `initialContainer` swap observer (`attributes !== true`), and `0` leaked `keydown` listeners on re-entrant Conflict Modal.
     - **Mục A [HC] End-to-End Journey:** Sign `P478` + `P116` while `P123` is unsigned -> `"Thiếu Mục A [HC]"` (`badge-warn`) + `"Mục A [HC]: Chưa ký"` + locked `"Đã gán ký"` button -> click `"Mở Mục A [HC]"` opening `EMR_BA012` / `P123` / `463` -> mark `P123` signed on simulator + refresh -> `"Đã gán ký"` (`badge-ok`) + `"Mục A [HC]: Đã ký"`; decoy-only `P117`/`P035` -> `"Mục A [HC]: Không có"` with `"Mở Mục A [HC]"` enabled.
     - **Popup Code-Split & Staff UX:** `popup.js` skips `floating-widget.js`, runs startup + Tab 1 checks concurrently with lazy Tab 2, renders 2,000 staff in 1 `DocumentFragment` insert with `120ms` debounce, and removes `"unload"`.
     - **Static MV3 Security, WAR, Purity & Fixture Audit:** Verifies `manifest.json` (`no alarms`, `no tabs`, `no <all_urls>`), full `web_accessible_resources` coverage (`src/shared/ui-helpers.js` + dynamically imported `src/content/*.js`), pure `src/shared/*`, zero `.innerHTML` / `eval` / live JWTs, and zero external `Check_vo_benh-an/` / `Flows/` / `Ki-4-to/` path dependencies.

### Non-Functional
- **Strict 1-Test Verification Discipline:** Do **not** create more than one test file in Phase 04. After completing Phase 04 implementation, run **only** `extension/test/v52-phase-04-e2e-perf-and-muc-a.test.mjs` and stop for user review.

---

## How to Implement

### Step 1: Create `extension/test/fixtures/vo-benh-an-587722/*`
- Sanitize and save `phieu-in-201-muc-a-signed.json` and `phieu-in-201-muc-a-unsigned.json` from `Check_vo_benh-an/`.

### Step 2: Reconcile Superseded Legacy Tests in One Clean Pass
- Update affected legacy tests strictly for intentionally evolved v5.2 performance and Mục A [HC] contracts while preserving all invariants.

### Step 3: Publish Dual Manual Checklists
- Author `docs/CHECKLIST-v52-performance-profiling.md` and `docs/CHECKLIST-muc-a-manual-verification.md`.

### Step 4: Implement & Verify `extension/test/v52-phase-04-e2e-perf-and-muc-a.test.mjs`
- Write the unified E2E replay, performance benchmark, Mục A verification, and static audit test file, then run **only** this single test file and stop for user review.

---

## Files to Create / Modify

- **Create (Fixtures):** `extension/test/fixtures/vo-benh-an-587722/*.json` — Anonymized `Check_vo_benh-an` HTTP fixtures.
- **Modify (Legacy Test Alignment):** `extension/test/phase-03-content-ui.test.mjs`, `cover-sheet-phase-03-ui-and-popup.test.mjs`, `cover-sheet-phase-04-e2e-verification.test.mjs`, `v5-phase-01-multi-domain-routes-and-settings.test.mjs`, `v5-phase-05-two-tab-ui-and-popup.test.mjs`, `v5-phase-06-e2e-verification.test.mjs`, `v51-phase-03-ui-ux-and-four-form-ui.test.mjs`, `v51-phase-04-e2e-verification.test.mjs`.
- **Create:** `docs/CHECKLIST-v52-performance-profiling.md` — Chrome DevTools performance profiling checklist.
- **Create:** `docs/CHECKLIST-muc-a-manual-verification.md` — Live-HIS Mục A [HC] & `"Mở Mục A [HC]"` QA checklist.
- **Create (Test Only):** `extension/test/v52-phase-04-e2e-perf-and-muc-a.test.mjs` — Single comprehensive E2E + performance + Mục A + static audit test for Phase 04.

---

## Dependencies

- Phases 01, 02, and 03 completed cleanly.

---

## Constraints

- Never weaken XSS, `<all_urls>`, `tabs` permission, `alarms` exclusion, sender-origin validation, `401` eviction, or `Lưu [F4]` non-auto-click checks in any test.
- Never reference `../Check_vo_benh-an/` directly from test files.
- **Single-Test Rule:** Do **not** create more than one test file in Phase 04, and after completing Phase 04, run **only** `extension/test/v52-phase-04-e2e-perf-and-muc-a.test.mjs` and stop for user review.

---

## Acceptance Criteria

1. All legacy test alignments are clean, minimal, and preserve every clinical, security, and idempotency invariant.
2. Dual-origin E2E replay passes with verified performance counters (`<= 1` storage read/write across 60 bursts, `1` batch `GET_AUTH_STATUS`, 2-tier Staff Cache, hybrid `P205` scan, `0` DOM mounts on `/danh-sach`, `0` `querySelectorAll("*")` inside `LabelIndex`, scoped swap observer, lazy Popup Tab 2, `DocumentFragment` + debounced pickers) AND verified Mục A [HC] lifecycle (`"Bìa BA & Mục B [HC]"`, `"Thiếu Mục A [HC]"` -> `"Đã gán ký"`, `"Mở Mục A [HC]"` opening `EMR_BA012`, `0` `/nb-benh-an-muc-a` calls).
3. Static audit passes: unchanged least-privilege `manifest.json`, complete WAR coverage (`src/shared/ui-helpers.js` + dynamic content imports), zero `"unload"` / `.innerHTML` / `eval`, pure `src/shared/*`, and clean offline fixtures.
4. Both `docs/CHECKLIST-v52-performance-profiling.md` and `docs/CHECKLIST-muc-a-manual-verification.md` are complete and accurate.

---

## Comprehensive File-Based Test

- **Test File:** `extension/test/v52-phase-04-e2e-perf-and-muc-a.test.mjs`
- **Execution Command (run ONLY this test after completing Phase 04, then stop for user review):**  
  `node --test --import ./extension/test/setup.mjs ./extension/test/v52-phase-04-e2e-perf-and-muc-a.test.mjs`
- **Required Test Cases Covered Inside This Single File:**
  1. **Dual-Origin Network & Performance Replay (`10.212.1.100` & `https://his.vdug.org`):** Verifies 60-request bearer burst optimization, 1-IPC batch `GET_AUTH_STATUS`, 2-tier 15m Staff Cache + `forceRefresh`, hybrid Consultation scan + single-record P205 rescan skip, and full Discharge/4-Form Referral parity.
  2. **Mục A [HC] (`P123`) Dual-Origin E2E Lifecycle:** Replays `vo-benh-an-587722` across unsigned -> signed `P478`+`P116` (`"Thiếu Mục A [HC]"` + locked `"Đã gán ký"`) -> `"Mở Mục A [HC]"` (`EMR_BA012` / `P123` / `463`) -> refresh to `"Mục A [HC]: Đã ký"` (`"Đã gán ký"`), decoy-only `"Không có"` + enabled open button, and `0` `/nb-benh-an-muc-a` requests.
  3. **Content Lazy Lifecycle, Single-Pass DOM & Popup Benchmarks:** Verifies `0` DOM mounts & `0` `MutationObserver`s on `/danh-sach`, `0` `querySelectorAll("*")` inside `LabelIndex`, scoped `initialContainer` swap observer, re-entrant Conflict Modal listener cleanup, `popup.js` code-split (`ui-helpers.js`) + lazy Tab 2, 2,000-staff `DocumentFragment` + `120ms` debounce, and `0` `"unload"` listeners.
  4. **Static MV3 Security, WAR, Purity & Fixture Audit:** Audits `manifest.json`, `web_accessible_resources`, pure `src/shared/*`, forbidden sinks, anonymized fixtures (`0` `eyJhbGci`), and zero external capture folder dependencies.
