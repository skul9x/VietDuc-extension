# Phase 03: Content Dropdown Polling, Modal Liveness & `bfcache` Resilience

**Status:** ✅ Completed  
**Wave:** Wave 1B Part 2 (Content Script)  
**Covers:** `PERF-003`, `PERF-020`, `PERF-021`

---

## 1. Objective

Eliminate forced style recalculations and redundant DOM/Unicode computations inside the 25 ms Ant Design dropdown polling loop, protect Consultation surgical-swap observation and Phase B autofill against closed-modal hangs and leaked observers, and make the Content Script bridge resilient to Chrome Back/Forward Cache (`bfcache`) navigation restores.

---

## 2. Scope

**In Scope:**
- `extension/src/content/antd-dom-helpers.js`: Non-computed-style virtual option visibility checks in `getVisibleVirtualOptions()`, per-poll option label/folding memoization in `matchSelectOption()`, and early exit after the first query on non-searchable/read-only selects in `resolveOptionAcrossQueries()`.
- `extension/src/content/consultation-autofill-engine.js`: Phase B modal connectivity/visibility liveness check after conflict confirmation, separation of `swapPollIntervalMs` from dropdown `pollIntervalMs`, exception-safe `MutationObserver` cleanup in `waitForConsultationSurgicalSwap()`, and container re-anchoring if React detaches/replaces the root container during swap.
- `extension/src/content/content-main.js`: `bfcache`-aware `pagehide` (`event.persisted`) and `pageshow` lifecycle handling preserving message responsiveness after Back/Forward restore while keeping permanent teardown for non-persisted page unloads.
- `extension/test/v515-phase-03-content-polling-liveness-and-bfcache.test.mjs`.

**Out of Scope:**
- Popup changes (Phase 01) and Service Worker changes (Phase 02).
- Legacy test reconciliation and `extension/dist/` bundle verification (Phase 04).
- Bottom-up $O(N)$ `buildLabelIndex()` / `hasAnyConsultationMarker()` refactor (`PERF-004`), consultation lazy graph split (`PERF-017`), idle content script import/settings trimming (`PERF-018`), and Discharge `isModalStillOpen()` / missing-control gating (`PERF-019`) (Group 2).
- `PERF-030` header selector narrowing and `PERF-031` synthetic event deduplication (Group 3).

---

## 3. Requirements

### Functional
1. **Fast AntD Dropdown Polling & Read-Only Short-Circuit (`PERF-003`):**
   - Inside `getVisibleVirtualOptions()`, exclude disabled options, hidden listbox ancestors, and fast-hidden options without invoking `win.getComputedStyle()` per option during 25 ms polling.
   - Inside `matchSelectOption()`, read each option's label/metadata and compute folded text at most once per option per poll invocation rather than re-querying `.ant-select-item-option-content` and repeating Unicode NFD normalization across matching passes.
   - Preserve exact AntD option matching precedence (code-bound exact disambiguation, exact value match, normalized aliases, fallback values).
   - Inside `resolveOptionAcrossQueries()`, exit after the first query attempt (`idx === 0`) when the select has no editable search input (`!opened.searchInput || opened.searchInput.readOnly || opened.searchInput.disabled`) instead of re-polling across fallback search queries.

2. **Consultation Phase B Modal Liveness & Safe Swap Observation (`PERF-020`):**
   - Immediately after conflict confirmation (`resolveConflictMode`) and at each Phase B field step, verify the active consultation container remains connected to the document and visible; if disconnected or hidden, abort autofill promptly with a closed-modal failure result instead of polling detached controls to timeout.
   - Decouple surgical-swap polling cadence (`swapPollIntervalMs`) from dropdown `pollIntervalMs` so passing a fast dropdown poll interval does not accelerate surgical-swap DOM scanning.
   - Ensure `waitForConsultationSurgicalSwap()` disconnects its `MutationObserver` and clears its timer/abort listeners cleanly even if `checkMounted()` throws, and recovers observation if React replaces/detaches `initialContainer` mid-swap.

3. **Chrome `bfcache` Survival on `pagehide` / `pageshow` (`PERF-021`):**
   - On `pagehide`, always abort any in-flight autofill operations and close active conflict modals cleanly.
   - Only mark the content bridge permanently torn down (`cleanedUp = true`) and remove `chrome.runtime.onMessage` / settings observers when the navigation is non-persisted (`!event?.persisted`).
   - Handle `pageshow` (`event.persisted === true`) so a page restored from `bfcache` immediately accepts subsequent Popup autofill commands without requiring a manual page reload, while preserving full teardown and listener removal on non-persisted unloads and preserving zero idle DOM footprint.

### Non-Functional
- **Idle Tab Discipline:** Idle HIS pages must continue to create zero floating DOM nodes, zero persistent `MutationObserver`s, and zero background polling timers.
- **No `bfcache` Blockers:** Never register `unload` or `beforeunload` listeners.
- **Stub-DOM Compatibility:** All DOM helper and engine updates must work reliably with both real browser DOMs and lightweight Node stub DOMs used in unit tests.

---

## 4. Constraints

- **CSP & Security:** Zero `eval`, zero `new Function`, zero inline scripts; preserve existing `discharge-conflict-modal.js` Shadow DOM encapsulation.
- **Compatibility:** Chrome 112+ MV3 isolated world content scripts; zero external runtime dependencies.
- **Behavioral Parity:** Preserve all existing Discharge and Consultation field matching semantics, conflict modal prompts, and `AbortController` / `operationSeq` cancellation contracts.

---

## 5. Dependencies

- `v5.14` baseline (`extension/src/content/antd-dom-helpers.js`, `extension/src/content/consultation-autofill-engine.js`, `extension/src/content/content-main.js`).
- Independent of Phases 01 and 02 runtime code.

---

## 6. Acceptance Criteria

1. `getVisibleVirtualOptions()` executes **0** `getComputedStyle()` calls across option elements while still filtering disabled, `display: none`, `hidden`, `aria-hidden="true"`, and hidden-listbox options.
2. `matchSelectOption()` queries each option's content element at most once per poll on misses while passing all existing code-bound, exact, alias, and fallback matching rules.
3. `resolveOptionAcrossQueries()` stops after `idx === 0` on `readOnly`, `disabled`, or missing `searchInput` selects instead of waiting through remaining search queries.
4. Closing or hiding the consultation modal while the conflict resolution prompt is open causes Phase B to abort immediately without waiting for per-select timeouts.
5. `waitForConsultationSurgicalSwap()` honors `swapPollIntervalMs` independently of dropdown `pollIntervalMs`, disconnects its `MutationObserver` if `checkMounted()` throws, and re-observes when `initialContainer` is replaced.
6. After `pagehide` with `{ persisted: true }` followed by `pageshow` with `{ persisted: true }`, `content-main.js` continues handling runtime messages; after `pagehide` with `{ persisted: false }`, listeners and observers are permanently removed.

---

## 7. Comprehensive File-Based Test

- **Test File:** `extension/test/v515-phase-03-content-polling-liveness-and-bfcache.test.mjs`
- **Required Verification Coverage (Node.js `node:test` & `node:assert/strict`):**
  - `getVisibleVirtualOptions()` test with an instrumented `win.getComputedStyle` spy asserting 0 calls per option alongside filtering of disabled, hidden, and hidden-listbox options.
  - `matchSelectOption()` test counting `.querySelector` invocations per option on multi-pass misses (<= 1 per option per poll) and verifying code-bound (`VD01207` vs `VD01772`), exact, alias, and fallback precedence.
  - `resolveOptionAcrossQueries()` / `writeSingleSelectField()` test confirming a `readOnly` select with 3 `searchQueries` executes only 1 query timeout window.
  - Consultation Phase B test disconnecting/hiding `activeContainer` during `resolveConflictMode` and asserting immediate closed-modal termination with zero select polling timeouts.
  - `waitForConsultationSurgicalSwap()` tests covering: `pollIntervalMs: 25` not overriding swap poll interval; `checkMounted()` throwing an error still disconnecting `MutationObserver`; and `initialContainer` detachment triggering re-anchored observation when the swapped form mounts.
  - `content-main.js` lifecycle tests covering `pagehide({ persisted: true })` (aborts active operation, preserves message listener across `pageshow({ persisted: true })`) versus `pagehide({ persisted: false })` (permanent cleanup removing `runtime.onMessage` and `pagehide`/`pageshow` listeners).
