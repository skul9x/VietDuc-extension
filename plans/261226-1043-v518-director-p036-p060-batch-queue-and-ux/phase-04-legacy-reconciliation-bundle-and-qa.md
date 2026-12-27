# Phase 04: Legacy Reconciliation, `esbuild` Bundle & Dual-Origin QA

**Status:** ✅ Completed  
**Covers:** Impacted legacy test reconciliation, production `extension/dist/` rebuild & validation, dual-origin manual QA checklist, end-to-end replay + dist + static security/purity/budget audit

---

## 1. Objective

Reconcile any legacy test suites impacted by moving `#director-sign-group` into `#director-queue-section` or adding Tab 1 `GET_DIRECTOR_L2_QUEUE_STATE` / auto-enqueue calls (without weakening any security, CSP, token-isolation, or budget check), rebuild and validate the production MV3 bundle in `extension/dist/` via `esbuild`, publish the dual-origin manual QA checklist, and execute a unified E2E/dist/static audit suite covering the full `v5.18` feature.

---

## 2. Scope

**In Scope:**
- Update impacted legacy test suites (specifically `extension/test/v512-phase-03-popup-two-level-ui.test.mjs` Test 3 HTML placement check for `#director-sign-group` inside `#director-queue-section` below `#referral-section`).
- Rebuild `extension/dist/` via `npm --prefix extension run build` and verify `validateDistBundle()` passes cleanly.
- Create `docs/CHECKLIST-v518-director-p036-p060-batch-queue-and-ux.md` covering both `http://10.212.1.100:2320` (LAN) and `https://his.vduh.org`.
- Create `extension/test/v518-phase-04-e2e-dist-and-static-audit.test.mjs`: single comprehensive E2E + dist + static audit suite for Phase 04.
- Run full `npm --prefix extension test` confirming 0 failures and 0 skipped tests.

**Out of Scope:**
- New feature development or unrequested refactors outside `v5.18`.
- Adding `"tabs"` or any extra permission/origin to `extension/manifest.json`.
- Implementing backlog items from the Brief (JSON export/import, search/filter box, per-row selection checkboxes).

---

## 3. Requirements

### Functional
1. **Legacy Test Reconciliation:**
   - Update `extension/test/v512-phase-03-popup-two-level-ui.test.mjs` Test 3 so it asserts `#director-sign-group` lives inside `#director-queue-section` placed after `#referral-section` (while continuing to verify all `#director-sign-*` IDs, `hidden`, `aria-live="polite"`, 0 extra HTTP RPCs, dual-mode availability, and `allAssigned` locking). Its RPC assertion stays green automatically thanks to the `hasDirectorL2QueueUiElements()` guard.
   - `extension/test/v512-phase-04-e2e-dist-and-static-audit.test.mjs` stays green without weakening because `#director-sign-btn` retains `"Gán kí thủ trưởng"` in `title`/`aria-label` and uses minimal-DOM parity on its stub.
   - `extension/test/v515-phase-01-popup-hydration-drafts-p205-list-and-sort.test.mjs` stays green via `hasDirectorL2QueueUiElements()`, and `extension/test/v517-phase-04-e2e-dist-and-static-audit.test.mjs` stays green because `sanitizeDirectorL2Queue(undefined)` safely yields `[]` on default mock `{ ok: true, data: {} }`.
   - Zero weakened assertions on security, CSP, `innerHTML`, `classList`, per-origin token isolation, or `popup.js` budget (`<= 6` static ES modules, `< 500 KB` raw closure).
2. **Production Bundle (`extension/dist/`):**
   - Run `npm --prefix extension run build` (using existing locked `esbuild`; run `npm --prefix extension ci` first only if `node_modules` is missing).
   - Confirm `validateDistBundle()` passes and `extension/dist/manifest.json` retains exact 4 permissions (`["activeTab", "storage", "webRequest", "clipboardWrite"]`) and exact 4 host origins.
3. **Dual-Origin Manual QA Checklist:**
   - Author `docs/CHECKLIST-v518-director-p036-p060-batch-queue-and-ux.md` covering:
     - Auto-enqueue after `Gán kí 4 tờ ra viện` and `Gán kí 4 tờ chuyển tuyến`.
     - Manual `+ Lưu DS` / `✓ Đã lưu`, `Gán ngay`, and `Xóa DS`.
     - Persistence across closing/reopening Chrome and MV3 Service Worker termination (with DevTools keep-alive caveat).
     - Partial multi-form retention (`P036 ✓` + `P060 chờ C1`) across two batch passes.
     - 1-click patient name tab open on both LAN (`10.212.1.100:2320`) and `https://his.vduh.org`.
     - Cross-origin queue sync between LAN and `his.vduh.org` with isolated login tokens.
     - Unauthenticated persisted queue display (queue visible on Tab 1 before login with batch button disabled and clear Vietnamese guidance).
     - Accessing and running the persisted queue from non-patient pages (patient list / `clinic_consultation` route) with `#director-queue-section` visible and `#director-sign-group` hidden.
     - Progressbar animation (`aria-valuenow` + `aria-valuetext`) & `prefers-reduced-motion: reduce`, keyboard navigation (`Tab`, `Shift+Tab`, focus restoration on row removal including empty-list fallback to `#director-queue-list`), and `401` graceful stop.
4. **Full Regression Gate:**
   - `npm --prefix extension test` passes 100% with 0 failures and 0 skipped tests.

### Non-Functional
- Zero `@media (prefers-color-scheme: dark)` in both source and compiled `extension/dist/src/popup/popup.css`.
- Zero real PII, CCCD, BHXH, or live JWT tokens in source files, fixtures, checklists, or tests.

---

## 4. How to Implement

1. Run `npm --prefix extension test` after Phase 03 completes to identify every impacted legacy suite accurately.
2. Update `extension/test/v512-phase-03-popup-two-level-ui.test.mjs` and any other failing legacy suite with the minimal accurate contract change (never deleting or weakening security/isolation/budget checks).
3. Run `npm --prefix extension run build` to compile `extension/dist/`.
4. Write `docs/CHECKLIST-v518-director-p036-p060-batch-queue-and-ux.md` structured like `docs/CHECKLIST-v517-muc-a-both-tabs-address-prompt-and-ui-ux.md`.
5. Write `extension/test/v518-phase-04-e2e-dist-and-static-audit.test.mjs` covering the multi-patient E2E replay, `extension/dist/` validation, and static security/purity/budget audit.
6. Run `npm --prefix extension test` and confirm 100% pass (0 failures, 0 skipped).
7. Update `plans/261226-1043-v518-director-p036-p060-batch-queue-and-ux/plan.md` and phase statuses to completed after verification passes.

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Modify | `extension/test/v512-phase-03-popup-two-level-ui.test.mjs` (+ any other impacted legacy tests) | Align HTML placement check and Tab 1 queue mock compatibility without weakening invariants |
| Modify | `extension/dist/` (generated by `esbuild`) | Rebuilt production MV3 bundle |
| Create | `docs/CHECKLIST-v518-director-p036-p060-batch-queue-and-ux.md` | Dual-origin manual Chrome QA checklist |
| Create | `extension/test/v518-phase-04-e2e-dist-and-static-audit.test.mjs` | Single comprehensive E2E + dist + static audit suite for Phase 04 |

---

## 6. Dependencies

- Phases 01, 02, and 03 completed.
- `esbuild ^0.25.12` (already listed in `extension/package.json`).

---

## 7. Constraints

- Keep `extension/manifest.json` unchanged (exact 4 permissions and 4 host origins).
- Never weaken legacy test assertions on `innerHTML`, `classList`, CSP, token isolation, or `popup.js` budget (`<= 6` static ES modules, `< 500 KB` raw closure).
- Do not add any external runtime dependency to `extension/package.json`.

---

## 8. Acceptance Criteria

1. All legacy tests pass alongside the 4 new `v5.18` phase test suites (0 failures, 0 skipped).
2. `npm --prefix extension run build` succeeds and `validateDistBundle()` passes cleanly.
3. `extension/dist/` contains the compiled Director L2 queue symbols, zero dark-mode media queries, and exact 4 manifest permissions/origins.
4. `docs/CHECKLIST-v518-director-p036-p060-batch-queue-and-ux.md` is complete and covers both HIS mirror origins.
5. Static audit confirms zero `innerHTML`/`classList` in `popup.js`, `<= 6` static ES modules / `< 500 KB` raw closure, pure `src/shared/*`, strict `ui-helpers.js` import boundary, and zero real PII/JWT leakage.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v518-phase-04-e2e-dist-and-static-audit.test.mjs`
- **Required Verification Coverage (`node:test` + `node:assert/strict`):**
  1. **Multi-patient E2E lifecycle replay:** 4-form signing auto-enqueues Patient A (`P036` + `P060`) and Patient B (`P036`) -> simulated SW restart / browser reopen preserves queue in `chrome.storage.local` -> batch pass 1 completes Patient B (auto-removed) and partially assigns Patient A's `P036` while keeping Patient A in queue (`P036 ✓`, `P060` waiting C1) -> after C1 digital signature on Patient A's `P060`, batch pass 2 finishes Patient A (auto-removed, queue empty) -> cross-origin sync check across `10.212.1.100:2301` and `https://api-his.vduh.org` verifying shared queue with isolated Bearer tokens.
  2. **Production `extension/dist/` bundle integrity:** verifies all manifest targets exist, exact 4 permissions & 4 host origins, compiled `service-worker.js`, `popup.js`, and `popup.css` contain v5.18 Director queue symbols (`hisDirectorL2Queue::`, `director-queue-section`, `RUN_DIRECTOR_L2_BATCH_SIGN`), and zero `prefers-color-scheme: dark`.
  3. **Static security, purity & budget audit:** `popup.js` static closure `<= 6` ES modules and `< 500 KB` raw bytes, zero `innerHTML` / `classList` in `popup.js`, zero `window`/`document`/`chrome.*`/`.toISOString()` in `src/shared/*`, `ui-helpers.js` imports strictly limited to `./constants.js` and `./url-parser.js`, and zero real JWT / PII patterns in `v518` source/test/doc files.
