# Plan: v5.15 — Group 1 Reliability & Performance Hardening (Wave 1A & 1B)

**Created:** 2026-12-14  
**Base Version:** `v5.14` (`plans/261212-1947-v514-p205-l2-batch-and-clinic-consultation/`)  
**Status:** ✅ Completed  
**Target Directory:** `extension/` (Chrome Extension MV3, pure ESM source + `esbuild` production bundle at `extension/dist/`)  
**Source Inputs:** `docs/BRIEF-v515-group1-reliability-and-perf-fixes.md`, `fix.md` (Group 1 — 11 items), `docs/performance-audit/`

---

## 1. Executive Summary & Confirmed Decisions

`v5.15` resolves all **11 Group 1 reliability, correctness, and user-perceived performance issues** identified in `fix.md` and `docs/BRIEF-v515-group1-reliability-and-perf-fixes.md`, organized into two focused implementation waves followed by a release verification gate:

- **Wave 1A — Popup & Shared Domain (Phase 01):** `PERF-005`, `PERF-006`, `PERF-009`, `PERF-016` (`NaN` comparator tie-breaker bug only), `PERF-028`.
- **Wave 1B — Service Worker & Content Script (Phases 02 & 03):**
  - *Phase 02 (Service Worker):* `PERF-007`, `PERF-008`, `PERF-025`.
  - *Phase 03 (Content Script):* `PERF-003`, `PERF-020`, `PERF-021`.
- **Release Gate (Phase 04):** Tooling prerequisite (`esbuild`), legacy test reconciliation, full regression suite, `extension/dist/` bundle validation, static security/architecture audit, and dual-origin manual QA checklist.

### Confirmed Functional & Architectural Decisions (D1–D3)

- **D1 (Strictly Lazy Tab 2 Hydration — `PERF-005`):**
  - When Popup opens with Tab 1 (`discharge`) active, `GET_P205_L2_QUEUE_STATE` and `MUC_A_DRAFTS` storage reads are deferred entirely until Tab 2 (`consultation`) becomes active (either at startup on Tab 2 routes or when the user switches to Tab 2).
  - Switching to Tab 2 while Tab 1 startup RPCs are still in flight must never silently drop Tab 2 hydration.
- **D2 (Lightweight Mục A Teardown Persistence — `PERF-028`):**
  - Maintain an in-memory draft map synchronized on hydration and external `chrome.storage.onChanged` events so `visibilitychange` (`hidden`) and `pagehide` can dispatch `chrome.storage.local.set` synchronously in the teardown turn with zero preceding `await storage.get`, without adding Service Worker message relays.
- **D3 (Compatibility, Invariants & Scope Boundaries):**
  - Preserve Chrome 112+ compatibility, zero external runtime dependencies, and MV3 least-privilege manifest permissions (`["activeTab", "storage", "webRequest", "clipboardWrite"]`) across the exact 4 authorized origins.
  - Group 2, Group 3, and `PERF-035` items remain explicitly out of scope for `v5.15`.

---

## 2. Phased Delivery Roadmap

| Phase | Wave | Name | Covers | Status | Phase File | Single Verification Test |
|---|---|---|---|---|---|---|
| 01 | Wave 1A | Popup Hydration, Drafts, P205 Queue List & Consultation Sort Fix | `PERF-005`, `PERF-006`, `PERF-009`, `PERF-016` (bug), `PERF-028` | ✅ Completed | [phase-01-popup-hydration-drafts-p205-list-and-sort.md](./phase-01-popup-hydration-drafts-p205-list-and-sort.md) | `extension/test/v515-phase-01-popup-hydration-drafts-p205-list-and-sort.test.mjs` |
| 02 | Wave 1B | Service Worker Cache Eviction, Pre-op Locks & Stream Timeouts | `PERF-007`, `PERF-008`, `PERF-025` | ✅ Completed | [phase-02-sw-cache-eviction-preop-locks-and-timeouts.md](./phase-02-sw-cache-eviction-preop-locks-and-timeouts.md) | `extension/test/v515-phase-02-sw-cache-eviction-preop-locks-and-timeouts.test.mjs` |
| 03 | Wave 1B | Content Dropdown Polling, Modal Liveness & `bfcache` Resilience | `PERF-003`, `PERF-020`, `PERF-021` | ✅ Completed | [phase-03-content-polling-liveness-and-bfcache.md](./phase-03-content-polling-liveness-and-bfcache.md) | `extension/test/v515-phase-03-content-polling-liveness-and-bfcache.test.mjs` |
| 04 | Release | Legacy Reconciliation, `esbuild` Bundle, Static Audit & Dual-Origin QA | Tooling, E2E, Build, QA | ✅ Completed | [phase-04-reconciliation-bundle-and-qa.md](./phase-04-reconciliation-bundle-and-qa.md) | `extension/test/v515-phase-04-e2e-dist-and-static-audit.test.mjs` |

---

## 3. Cross-Cutting Architecture & Best-Practice Guardrails

- **MV3 Ephemeral Service Worker State:** Never rely on module-scope RAM structures as the sole source of truth for persisted `chrome.storage` eviction (`PERF-007`); use `storage.getKeys?.()` (Chrome 130+) with `Object.keys(await storage.get(null))` fallback (Chrome 112–129).
- **Fault-Tolerant & Bounded Storage:** Wrap optional cache `storage.set` writes in non-fatal error handling (`QUOTA_BYTES` tolerance); enforce per-key concurrency control (`navigator.locks` + self-cleaning Promise fallback) without holding locks across `fetch()`; bound dynamic `hisPreopPipeline::*` keys with TTL and LRU cardinality limits (`PERF-008`).
- **Full-Lifecycle Network Timeouts:** Keep `AbortController` timers active until response body reads (`res.json()` / `res.text()`) complete or fail, and keep runtime progress broadcasts non-blocking (`PERF-025`).
- **DOM & Lifecycle Discipline:** Avoid `getComputedStyle()` inside 25 ms dropdown polling loops (`PERF-003`); use container-level event delegation and targeted/deferred rendering (`PERF-006`); clean up `MutationObserver` instances on all error paths and verify container connectivity after async confirmation prompts (`PERF-020`); preserve `bfcache` bridges across `pagehide`/`pageshow` (`PERF-021`).
- **Hard Architectural Invariants:** `popup.js <= 8` static ES modules and `< 260 KB` raw source; zero `classList`; zero `innerHTML` outside `discharge-autofill-engine.js`; zero `window`/`document`/`chrome.*` in `extension/src/shared/*`; zero dynamic `import()` in `background/`; zero floating DOM/timers/observers on idle HIS pages; deterministic `node:test` suites with zero skipped assertions.
