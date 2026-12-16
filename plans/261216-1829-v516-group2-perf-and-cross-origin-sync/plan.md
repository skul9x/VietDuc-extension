# Plan: v5.16 — Group 2 Performance Optimizations & Cross-Origin Workflow State Sync (Waves 2A–2D)

**Created:** 2026-12-16  
**Base Version:** `v5.15` (`418/418` tests passing across 90 suites; `plans/261214-2118-v515-group1-reliability-and-perf-fixes/`)  
**Status:** ✅ Completed  
**Target Directory:** `extension/` (Chrome Extension MV3, pure ESM source + `esbuild` production bundle at `extension/dist/`)  
**Source Inputs:** `docs/BRIEF-v516-group2-performance-optimizations.md`, `fix.md` (Group 2 — 11 items), `docs/performance-audit/`

---

## 1. Executive Summary & Confirmed Decisions (D1–D5)

`v5.16` resolves all **11 Group 2 performance optimization items** (`fix.md`) plus **3 cross-origin clinical workflow state synchronization items** across the two Viet Duc Hospital HIS mirror origins (`http://10.212.1.100:2320` / `:2301` and `https://his.vduh.org` / `https://api-his.vduh.org`), organized into 4 implementation waves followed by a release verification gate:

- **Wave 2A — Service Worker Network, Auth & Cache (Phase 01):** `PERF-001`, `PERF-013`, `PERF-026`.
- **Wave 2B — Content Script DOM, Lazy Boot & Bundle Split (Phase 02):** `PERF-004`, `PERF-017`, `PERF-018`, `PERF-019`.
- **Wave 2C — Popup Slimming, Draft Dirty-Check & Domain Clone/Scan (Phase 03):** `PERF-022`, `PERF-023`, `PERF-014`, `PERF-015`.
- **Wave 2D — Cross-Origin Clinical Workflow State Sync (Phase 04):** `SYNC-001`, `SYNC-002`, `SYNC-003`.
- **Release Gate (Phase 05):** Legacy test reconciliation, `esbuild` production bundle verification, tightened static security/architecture audit, and dual-origin manual QA checklist.

### Confirmed Functional & Architectural Decisions (D1–D5)

- **D1 (`PERF-001` — `GET /api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri`):**
  - Overlap `GET /nb-to-dieu-tri/ton-tai-to-dieu-tri` concurrently in Wave 2 of `loadPatientClinicalContext()` alongside `GET /nb-to-dieu-tri/tong-hop` (passing `preCheckedExistsRes` into `createNewTreatmentSheet()`, while preserving the standalone `ton-tai-to-dieu-tri` check when `createNewTreatmentSheet()` is invoked directly), saving 1 RTT wave while avoiding any risk of skipping undocumented HIS backend side effects.
- **D2 (`PERF-026` — `403 Forbidden` vs `401 Unauthorized`):**
  - Evict bearer token and origin-scoped session catalog caches strictly on HTTP `401 Unauthorized`. On HTTP `403 Forbidden`, return a structured permission-denied error without clearing the clinician's valid session token.
- **D3 (`PERF-013` — Consultation Auth/Signer IPC Elimination):**
  - Thread already-validated `{ bearerToken, signer }` down internal helper call trees in `consultation-service.js` rather than adding blind RAM caching to `readBearerToken()` (preserving direct mock-storage test compatibility).
- **D4 (`SYNC-001`, `SYNC-002`, `SYNC-003` — Shared Viet Duc Workflow Scope):**
  - Map both authorized Viet Duc HIS mirror origins (`http://10.212.1.100:2320`/`:2301` and `https://his.vduh.org`/`https://api-his.vduh.org`) to a single canonical workflow namespace `HIS_SHARED_WORKFLOW_SCOPE = "vduh-his"` via `resolveHisSharedWorkflowScope()` in `url-parser.js` for:
    1. **P205 Level-2 Chair Queue & Batch State** (`chrome.storage.local`, schema v2, 14-day TTL, 100-item cap, single-owner idempotent Service Worker migration merging and deduplicating legacy LAN + VDUH keys).
    2. **Consultation Signed-Status Cache (`hisP205SignedCache::vduh-his`)** (`chrome.storage.local`, scoped via `getP205SignedCacheStorageKey(apiOrigin)` to preserve custom-origin isolation, keyed dictionary by `consultationId` with `patientId` fallback, 14-day TTL, 200-entry cap, always reconciled and overwritten by Server Truth when `GET_CONSULTATION_STATUS` or signing runs succeed—and removing stale matching entries from the shared P205 L2 queue when Server Truth reports `level2Signed === true`).
    3. **Pre-op Preparation Pipeline State** (`chrome.storage.session`, keyed by `(sharedScope, patientId, signerNhanVienId)`, preserving 24h TTL + LRU-100 cap + per-key locks from `v5.15`, plus `sharedScope` matching on `PREOP_PIPELINE_UPDATED` and `preopInFlight` locks).
  - Mục A drafts (`hisMucADrafts`) are already shared across origins and remain unchanged.
- **D5 (Strict Credential & Catalog Cache Isolation):**
  - `hisBearerToken::*`, `hisTokenCapturedAt::*`, `hisStaffCatalog::*`, `hisPermCatalog::*`, and `hisReceptionCounter::*` MUST remain strictly isolated per exact `apiOrigin`. Every HIS HTTP request uses the active tab's `apiOrigin` and its own origin-scoped bearer token.

---

## 2. Phased Delivery Roadmap

| Phase | Wave | Name | Covers | Status | Phase File | Single Verification Test |
|---|---|---|---|---|---|---|
| 01 | Wave 2A | Service Worker Network, Auth & Cache Hardening | `PERF-001`, `PERF-013`, `PERF-026` | ✅ Completed | [phase-01-sw-network-auth-and-cache-hardening.md](./phase-01-sw-network-auth-and-cache-hardening.md) | `extension/test/v516-phase-01-sw-network-auth-and-cache.test.mjs` |
| 02 | Wave 2B | Content Script DOM, Lazy Boot & Bundle Split | `PERF-004`, `PERF-017`, `PERF-018`, `PERF-019` | ✅ Completed | [phase-02-content-dom-lazy-boot-and-bundle-split.md](./phase-02-content-dom-lazy-boot-and-bundle-split.md) | `extension/test/v516-phase-02-content-dom-lazy-boot-and-split.test.mjs` |
| 03 | Wave 2C | Popup Slimming, Draft Dirty-Check & Domain Cloning | `PERF-022`, `PERF-023`, `PERF-014`, `PERF-015` | ✅ Completed | [phase-03-popup-slimming-drafts-and-domain-cloning.md](./phase-03-popup-slimming-drafts-and-domain-cloning.md) | `extension/test/v516-phase-03-popup-slimming-drafts-and-cloning.test.mjs` |
| 04 | Wave 2D | Cross-Origin Clinical Workflow State Sync | `SYNC-001`, `SYNC-002`, `SYNC-003` | ✅ Completed | [phase-04-cross-origin-workflow-state-sync.md](./phase-04-cross-origin-workflow-state-sync.md) | `extension/test/v516-phase-04-cross-origin-workflow-sync.test.mjs` |
| 05 | Release | Legacy Reconciliation, `esbuild` Bundle, Static Audit & QA | Tooling, E2E, Build, QA | ✅ Completed | [phase-05-reconciliation-bundle-and-qa.md](./phase-05-reconciliation-bundle-and-qa.md) | `extension/test/v516-phase-05-e2e-dist-and-static-audit.test.mjs` |

---

## 3. Cross-Cutting Architecture & Best-Practice Guardrails

- **Read Parallelization vs. Write Ordering:** Only parallelize independent `GET` / settings reads (`Promise.all` for required preconditions with `401` propagation; `Promise.allSettled` or guarded fallbacks for optional reads); preserve strict sequential ordering for all `POST`, `PUT`, `PATCH`, and `/trinh-ky` mutations.
- **Storage Write & Auth Eviction Discipline:** Overwrite expired Tier-2 caches in 1 `storage.set()` IPC when refresh succeeds (only call `storage.remove()` on failed/unauthenticated refresh); coalesce concurrent `401` `clearBearerToken()` calls per `(storage, apiOrigin)`; dirty-check `hisMucADrafts` against RAM cache before `storage.local.set()`.
- **Strict $O(N)$ DOM Traversal & Zero Reflow Polling:** Replace top-down ancestor `.textContent` serialization with two-pass linear $O(N)$ indexing (backward pass for iterative bottom-up length-bounded accumulation + forward pass for document-order `texts` and equal-depth tie-breaking, preserving stub-DOM leaf `.textContent` fallback for `node:test`); keep `isModalStillOpen()` free of `getComputedStyle()`.
- **MV3 Interaction-Driven Lazy Loading & Barrel Decoupling:** Keep idle HIS tabs at zero `storage.local.get`, zero `storage.onChanged`, and zero top-level `Intl.DateTimeFormat`; use static string-literal relative dynamic `import()` inside `content-main.js` (NOT `chrome.runtime.getURL(...)` for bundled chunks) so `esbuild` (`splitting: true, format: "esm", outdir: "dist/src/content"`) emits all split chunks under `dist/src/content/` covered by `web_accessible_resources`, and load fresh settings on each autofill trigger (memoizing only the module import promise, never stale settings after removing `storage.onChanged`); isolate content-script-facing consultation specs in `consultation-autofill-domain.js` while keeping strict `===` re-exports on `consultation-domain.js`.
- **Single-Owner Migration & Server-Truth Reconciliation:** Maintain strict non-reentrant lock hygiene (double-checked `schemaVersion < 2` inside `enqueueP205QueueMutation(workflowScope, ...)` without ever nesting `enqueueP205QueueMutation`) and migrate legacy P205 queue/batch keys idempotently in one batched `storage.set()` + one `storage.remove()`; batch `hisP205SignedCache` updates into the per-item `storage.local.set()` during P205 L2 batch runs (`<= 1` write/item); always treat authoritative HIS API responses as Server Truth over `hisP205SignedCache`.
- **Hard Architectural Invariants:** `popup.js <= 6` static ES modules (post-Phase 03, strictly `<= 8`) and `< 260 KB` raw source; `ui-helpers.js` imports strictly limited to `constants.js` and `url-parser.js`; zero `classList`; zero `innerHTML` outside `discharge-autofill-engine.js`; zero `window`/`document`/`chrome.*` in `extension/src/shared/*`; zero dynamic `import()` in `background/`; all content chunks covered by `web_accessible_resources`; exact 4 permissions (`["activeTab", "storage", "webRequest", "clipboardWrite"]`) and 4 host origins in `extension/manifest.json`.
