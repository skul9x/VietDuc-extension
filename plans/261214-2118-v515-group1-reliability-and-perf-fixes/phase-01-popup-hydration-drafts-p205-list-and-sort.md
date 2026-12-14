# Phase 01: Popup Hydration, Draft Persistence, P205 Queue List & Consultation Sort Fix

**Status:** ✅ Completed  
**Wave:** Wave 1A (Popup + Shared Domain)  
**Covers:** `PERF-005`, `PERF-006`, `PERF-009`, `PERF-016` (`NaN` tie-breaker bug), `PERF-028`

---

## 1. Objective

Eliminate hidden-tab startup over-fetching and silent early tab-switch hydration drops in the Popup, remove the extra network wave delaying patient address display on Tab 2, prevent Mục A draft loss during abrupt popup teardown and orphan RPCs after early popup close, eliminate 100-row P205 queue DOM teardown and closure churn while preserving scroll and focus, and fix the `NaN` comparator bug in `sortConsultationsLatestFirst()`.

---

## 2. Scope

**In Scope:**
- `extension/src/popup/popup.js`: Startup hydration ordering, lazy Tab 2 queue and Mục A draft loading, parallelized Tab 2 `GET_PATIENT_ADDRESS` execution, synchronous zero-await Mục A teardown persistence via an in-memory draft map, post-`GET_AUTH_STATUS` `cleanedUp` early exit, delegated P205 queue click handling, decoupled batch header updates vs. queue row rendering, and hidden-tab DOM render deferral.
- `extension/src/shared/ui-helpers.js`: Optional support for avoiding redundant `sanitizeP205L2BatchState` passes if needed by Popup view-model synchronization without breaking existing callers.
- `extension/src/shared/consultation-domain.js`: Deterministic comparator fix in `sortConsultationsLatestFirst()`.
- `extension/test/v515-phase-01-popup-hydration-drafts-p205-list-and-sort.test.mjs`.

**Out of Scope:**
- Service Worker cache eviction, Pre-op locks, and fetch/broadcast handling (Phase 02).
- Content Script dropdown polling, modal liveness, and `bfcache` handling (Phase 03).
- Legacy test reconciliation and `extension/dist/` bundle verification (Phase 04).
- `PERF-016` non-bug sort-to-max-scan refactors across `his-parser.js`, `cover-sheet-domain.js`, and `referral-domain.js` (Group 3).
- Popup static module trimming (`PERF-022`) and Mục A storage key splitting / startup `sync*UI()` consolidation (`PERF-023`) (Group 2).

---

## 3. Requirements

### Functional
1. **Lazy Tab 2 Hydration & Early-Switch Reliability (`PERF-005`):**
   - When Popup initializes with Tab 1 (`discharge`) active, do not issue `GET_P205_L2_QUEUE_STATE` RPCs or `MUC_A_DRAFTS` storage reads during Tab 1 startup (including unauthenticated or non-HIS tabs).
   - Hydrate the P205 Level-2 queue and Mục A draft state only when Tab 2 (`consultation`) becomes active (either at startup on Tab 2 routes or upon the first switch to Tab 2), avoiding duplicate redundant hydration on subsequent switches.
   - Ensure switching from Tab 1 to Tab 2 while Tab 1 startup RPCs are still in flight reliably triggers Tab 2 hydration instead of being silently dropped by an unsettled `startupComplete` gate.
   - Preserve existing `clinic_consultation` behavior (skipping inpatient-only RPCs and Mục A draft hydration on clinic routes).

2. **Parallel Tab 2 Patient Address Hydration (`PERF-009`):**
   - On inpatient Tab 2 routes, launch `GET_PATIENT_ADDRESS` concurrently alongside the other Tab 2 startup RPCs rather than awaiting their completion first.
   - Preserve existing `addressFetchSeq` stale-response ordering, `!patientAddress` non-overwrite guard, auth-disconnect handling, and `clinic_consultation` skip.

3. **Lightweight Synchronous Mục A Teardown Flush & Early-Close Guard (`PERF-028`):**
   - Maintain an in-memory Mục A drafts cache in Popup populated during draft hydration and kept synchronized with external `chrome.storage.onChanged` updates (preserving prototype-safe LRU-50 sanitization).
   - When pending Mục A edits are flushed on `visibilitychange` (`hidden`) or `pagehide`, dispatch `chrome.storage.local.set` synchronously within the teardown turn with zero preceding `await storage.get`, without introducing Service Worker relay messages.
   - After `GET_AUTH_STATUS` settles during initialization, exit early before `syncCoverSheetUI()` or `RESOLVE_CONSULTATION_PATIENT` if the popup has already been cleaned up (`cleanedUp === true`).

4. **Delegated & Churn-Free P205 Level-2 Queue Rendering (`PERF-006`):**
   - Replace per-row remove-button click closures in the P205 queue list with a single delegated click handler on the queue list container (`#p205-l2-queue-list`).
   - Separate batch progress header/control updates from full list row reconstruction so `batchKey`-only storage progress ticks update status indicators and disabled states without destroying and recreating existing row elements, preserving list scroll position and keyboard focus.
   - Skip DOM updates for the P205 queue list while Tab 2 is hidden and flush pending updates when Tab 2 becomes active.
   - Eliminate redundant repeated `sanitizeP205L2BatchState` calls per storage tick while maintaining exact UI display parity, `aria-label` accessibility attributes, and empty-state rendering.

5. **Deterministic Consultation Tie-Breaking (`PERF-016` Bug Fix):**
   - Fix `sortConsultationsLatestFirst()` in `extension/src/shared/consultation-domain.js` so two records that both lack valid `thoiGianThucHien` timestamps never produce `NaN` in the timestamp comparison and instead deterministically fall through to descending numeric `id` tie-breaking, while preserving newest-timestamp-first ordering for valid timestamps.

### Non-Functional
- Maintain zero unhandled promise rejections when storage or runtime APIs reject during popup close.
- Preserve existing `NON_AUTH_RPC_TYPES` handling so non-auth queue/draft failures never mark HIS auth as disconnected.
- Maintain minimal-DOM test harness compatibility (where optional DOM elements may be absent).

---

## 4. Constraints

- **Popup Bundle Budget:** `extension/src/popup/popup.js` must remain `<= 8` static ES module imports and `< 260 KB` total raw closure size, with zero imports of `consultation-domain.js` or other heavy `*-domain.js` modules.
- **DOM & Security Discipline:** Zero `el.classList` usage (use `el.className` or attributes only); zero `innerHTML`; zero `eval` / `new Function`.
- **Shared Layer Purity:** `extension/src/shared/*.js` must contain zero references to `window`, `document`, or `chrome.*`.
- **Lifecycle Hygiene:** Retain the single `pagehide` teardown entry point (`cleanupPopupResources`) and ensure all storage/runtime listeners added by Popup are unsubscribed cleanly.
- **Compatibility:** Chrome 112+ MV3 APIs only; zero external runtime dependencies.

---

## 5. Dependencies

- `v5.14` codebase baseline (`extension/src/popup/popup.js`, `extension/src/popup/popup.html`, `extension/src/shared/ui-helpers.js`, `extension/src/shared/consultation-domain.js`, `extension/src/shared/constants.js`).
- Independent of Phases 02 and 03; legacy test updates resulting from confirmed D1 (`PERF-005`) are reconciled in Phase 04.

---

## 6. Acceptance Criteria

1. Opening Popup on a Tab 1 inpatient route (or non-HIS/unauthenticated tab) triggers **0** `GET_P205_L2_QUEUE_STATE` RPCs and **0** `MUC_A_DRAFTS` `storage.local.get` calls until Tab 2 is activated.
2. Switching to Tab 2 while Tab 1 startup RPCs are still unresolved immediately triggers Tab 2 hydration (P205 queue, Mục A draft, Consultation status, and Pre-op state as applicable).
3. Opening Popup on an inpatient Tab 2 route dispatches `GET_PATIENT_ADDRESS` concurrently in the initial Tab 2 `Promise.allSettled` wave rather than sequentially afterward.
4. Closing or hiding Popup within the debounce window after editing Mục A dispatches `chrome.storage.local.set` synchronously without awaiting `storage.get`, and external `storage.onChanged` updates reconcile the in-memory draft cache cleanly.
5. Popup teardown during an in-flight `GET_AUTH_STATUS` call aborts startup cleanly before firing `RESOLVE_CONSULTATION_PATIENT`.
6. Batch progress ticks on `hisP205L2Batch::*` update batch status without tearing down existing `#p205-l2-queue-list` row DOM nodes, use container-level click delegation for row removal, and defer hidden-tab DOM updates until Tab 2 activation.
7. `sortConsultationsLatestFirst()` deterministically orders timestamp-less consultation records by descending numeric `id`.

---

## 7. Comprehensive File-Based Test

- **Test File:** `extension/test/v515-phase-01-popup-hydration-drafts-p205-list-and-sort.test.mjs`
- **Required Verification Coverage (Node.js `node:test` & `node:assert/strict`):**
  - Tab 1 startup on inpatient and unauthenticated tabs verifying zero `GET_P205_L2_QUEUE_STATE` and zero `MUC_A_DRAFTS` reads until Tab 2 activation, followed by successful hydration upon switching to Tab 2.
  - Rapid Tab 1-to-Tab 2 switch test using deferred Tab 1 RPC promises to prove Tab 2 hydration is not dropped before Tab 1 settles.
  - Tab 2 inpatient startup test verifying `GET_PATIENT_ADDRESS` is invoked before slower Tab 2 RPCs resolve.
  - Synchronous zero-await Mục A draft flush test on `visibilitychange` (`hidden`) and `pagehide` (verifying `storage.get` call count does not increment on teardown and latest edits persist), plus external `storage.onChanged` cache sync and early `cleanedUp` abort after `GET_AUTH_STATUS`.
  - P205 queue list test verifying container click delegation removes the targeted consultation item, `batchKey`-only storage updates preserve exact existing row element references (and scroll state) without re-creating 100 rows, and hidden-tab updates defer DOM reconstruction until Tab 2 selection.
  - `sortConsultationsLatestFirst()` unit tests covering multiple records missing `thoiGianThucHien` or having invalid date strings, confirming deterministic descending `id` order alongside mixed valid-timestamp records.
