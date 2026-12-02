# Plan: v5.2 — Extension Performance Optimization & Mục A [HC] (`P123`) Status Display

**Created:** 2026-12-03  
**Source Briefs:**
- [docs/BRIEF-v52-performance-optimization.md](../../docs/BRIEF-v52-performance-optimization.md) ([audit_2026-12-03.md](../../docs/reports/audit_2026-12-03.md))
- [docs/BRIEF-muc-a-status-and-open-button.md](../../docs/BRIEF-muc-a-status-and-open-button.md) (`Check_vo_benh-an/` patient `587722`)  
**Status:** ✅ Completed (Phases 01–04 Completed)  
**Target Directory:** `extension/` (Chrome Extension Manifest V3, zero external npm runtime dependencies, native ES Modules)

---

## 1. Executive Summary & Unified Scope Mapping

This unified plan delivers both **v5.2 MV3 & DOM Performance Hardening** (resolving all 3 Critical Issues, 5 Warnings, and micro-hotspots) and **Mục A [HC] (`P123` / `EMR_BA012` / `baoCaoId: 463`) Read-Only Status + `"Mở Mục A [HC]"` Action** across four coordinated phases, avoiding duplicate refactors across shared UI/content/popup/test files:

| # | Requirement / Audit Item | Target Phases | Concrete Technical Implementation |
|---|---|---|---|
| P-C1 | `MutationObserver(document.body)` firing continuously alongside Navigation API | Phase 02 | Add O(1) `currentUrl === lastUrl` check before `parseHisRoute()`, listen to `currententrychange` + `navigatesuccess` + `popstate`, and attach `MutationObserver` **only** when `window.navigation` is absent. |
| P-C2 | `webRequest.onSendHeaders` static-asset wakeups & 60–88 `storage.get()` IPC mutex queue | Phase 01 | Restrict filter with `types: ["xmlhttprequest"]`; add `WeakMap<StorageArea, Map<apiOrigin, string>>` fast-path cache bypassing mutex/IPC when JWT is unchanged, cleared on `clearBearerToken()`. |
| P-C3 | $O(F \times N)$ `querySelectorAll("*")` + `getComputedStyle()` & `document.body` swap observer | Phase 02 | Pruned single-pass `buildLabelIndex` ($O(N)$), zero inner-loop `getComputedStyle()`, staged early-exit `findConsultationContainer`, `initialContainer`-scoped rAF-coalesced `waitForConsultationSurgicalSwap` (`childList`-only, `150ms` poll). |
| P-W4 | Popup sequential startup waterfall & eager Tab 2 RPCs while on Tab 1 | Phase 03 | Parallelize `Promise.all([loadDischargeSettings, queryActiveTabInfo])` and `Promise.allSettled([hydrateCoverSheet, hydrateReferral])`; lazy-load `checkConsultationStatus()` only when Tab 2 is active/clicked. |
| P-W5 | Eager 16-module content load on all HIS URLs & Popup importing 82 KB `floating-widget.js` | Phase 03 | Extract 5 pure helpers to `src/shared/ui-helpers.js` (~5 KB); lazy-mount Shadow DOM widget on patient/consultation routes only (`0` DOM nodes on `/danh-sach`); dynamically `import()` autofill/locator/conflict modules on user action. |
| P-W6 | Uncached Staff Directory & unbatched 5×`<select>` DOM insertion / un-debounced NFD search | Phase 01, 03 | 2-tier 15m Staff Cache (`WeakMap` RAM + `chrome.storage.session`, lazy eviction, `forceRefresh`), shared with `consultation-service.js`; pre-computed `_searchText`, `DocumentFragment`, `120ms` debounce. |
| P-W7 | Sequential 5-consultation `P205` scan, redundant post-sign rescan & multi-call `resolveAuthStatus` | Phase 01, 03 | Batch `storage.get(allKeys)` in `resolveAuthStatus()`; hybrid 1-first + `Promise.all` consultation scan (5→2 RTT); skip redundant post-sign `GET_CONSULTATION_STATUS` when all consultations are accounted for. |
| P-W8 | Repeated full-body address walks, Conflict Modal listener leaks & deprecated `unload` | Phase 02, 03 | Scope `extractPatientAddressFromDocument` to header/banner first + `domAddressAttemptedRouteKey` route guard; `WeakMap` cleanup on re-entrant `showDischargeConflictModal`; remove `"unload"`, keep `"pagehide"`. |
| MA-1 | Strict `P123` (`EMR_BA012`, `463`) read-only detection from `phieu-in` only (no heavy `/nb-benh-an-muc-a` fetch) | Phase 01, 04 | Add `MUC_A_*` constants, `selectMucAForm` (excluding `P117`, `P035`, eye Mục A decoys), `extractMucASignStatus`, `buildMucAEditorUrl`; extend `phieu-in` `201` fallback when `P116` or `P123` is missing; return `data.mucA`. |
| MA-2 | Card title `"Bìa BA & Mục B [HC]"`, 3rd sub-badge `"Mục A [HC]: ..."`, `"Thiếu Mục A [HC]"` badge, `"Mở Mục A [HC]"` button | Phase 03, 04 | Update `computeCoverSheetDisplay` in `ui-helpers.js`, `popup.html/css/js`, `floating-widget.js`, and `content-main.js` in one pass; keep `"Gán ký ..."` lock strictly tied to `P478` + `P116`, and `"Mở Mục A [HC]"` always clickable on active patient. |

---

## 2. Target Unified Architecture

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│ Active HIS Tabs (http://10.212.1.100:2320 & https://his.vdug.org)               │
│  ├─ Non-patient routes (/danh-sach, /login):                                    │
│  │   content-main.js -> spa-router.js (Navigation API only, 0 MutationObserver) │
│  │   0 Shadow DOM nodes mounted, 0 autofill modules imported                    │
│  └─ Patient / Consultation routes:                                              │
│      ├─ Lazy Floating Widget (Shadow DOM, 0 mount RPCs):                        │
│      │   • Card "Bìa BA & Mục B [HC]" + P478 / Mục B / Mục A [HC] sub-badges    │
│      │   • "Mở Mục A [HC]" -> EMR_BA012 / P123 / 463 Editor                     │
│      ├─ Dynamic import() on Autofill click -> single-pass LabelIndex O(N)       │
│      └─ Scoped rAF Surgical Swap Observer (initialContainer, childList-only)    │
└───────────────┬──────────────────────────────────────────┬──────────────────────┘
                │ chrome.runtime.sendMessage               │ chrome.webRequest
                │                                          │ types: ["xmlhttprequest"]
                ▼                                          ▼
┌────────────────────────────────────────┐   ┌────────────────────────────────────┐
│ Popup (popup.html + popup.js)          │   │ Background Service Worker (MV3)    │
│ • Imports ui-helpers.js (~5 KB, NOT    │   │ • O(1) WeakMap token fast-path     │
│   82 KB floating-widget.js)            │   │ • 1-call batch storage.get auth    │
│ • Card "Bìa BA & Mục B [HC]" +         │   │ • 2-Tier 15m Staff Cache (RAM +    │
│   #cover-sheet-muca-badge +            │   │   storage.session, no alarms)      │
│   "Mở Mục A [HC]" -> EMR_BA012 Editor  │   │ • Hybrid 1+parallel P205 scan      │
│ • Promise.all startup & Tab 1 parallel │   │ • Read-only P123 status piggybacked│
│ • Lazy Tab 2 + DocumentFragment/120ms  │   │   on phieu-in (200 -> 201 fallback)│
└────────────────────────────────────────┘   └────────────────────────────────────┘
```

---

## 3. Coding Best Practices Applied

1. **MV3 Ephemeral Service Worker Caching (`chrome.storage.session` + `WeakMap`):** Keep `chrome.storage.session` (in-memory across 30s SW sleep cycles) as the cross-wake source of truth for Bearer tokens and the 15-minute Staff Directory cache, paired with `WeakMap<StorageArea, Map<...>>` RAM fast-path caches so unit tests stay isolated and hot-path events bypass IPC/mutex contention without needing the `alarms` permission.
2. **Granular `webRequest` Filtering (`types: ["xmlhttprequest"]`):** Exclude static binary/PDF/image requests under `/api/his/v1/files/*` from waking the Service Worker while capturing all `fetch` and `XHR` Authorization headers.
3. **Navigation API Primary SPA Routing (`currententrychange` + `navigatesuccess`):** Avoid running `MutationObserver` over React/AntD `document.body` when `window.navigation` is available, with an O(1) `currentUrl === lastUrl` guard before `URL`/regex parsing.
4. **Pruned Single-Pass DOM Indexing & Single-Reflow Batching:** Traverse visible subtrees top-down once ($O(N)$) into a `LabelIndex` map while pruning extension hosts, hidden nodes, and interactive controls without inner-loop `getComputedStyle()`; use `DocumentFragment` for 2,000-staff `<option>` insertion.
5. **DRY Parameterized Domain Helpers & Pure View-Model:** Share `buildBaoCaoEditorUrl`, `extractLevel1FormSignStatus`, and `computeCoverSheetDisplay` (`ui-helpers.js`, zero DOM/`chrome.*` dependencies) across `P478`, `P116`, `P123`, Popup, and Shadow DOM Widget.

---

## 4. Phased Delivery Roadmap

| Phase | Name | Status | Single Verification Test |
|---|---|---|---|
| 01 | [Background Performance Fast-Path + Mục A (`P123`) Domain & Service](./phase-01-backend-perf-and-muc-a.md) | ✅ Completed | `extension/test/v52-phase-01-backend-perf-and-muc-a.test.mjs` |
| 02 | [SPA Router & Single-Pass DOM Engine Hardening](./phase-02-spa-router-and-dom-hardening.md) | ✅ Completed | `extension/test/v52-phase-02-spa-router-and-dom-hardening.test.mjs` |
| 03 | [Code Splitting, Lazy Content/Popup UX & Mục A [HC] Card UI](./phase-03-ui-lazy-and-muc-a.md) | ✅ Completed | `extension/test/v52-phase-03-ui-lazy-and-muc-a.test.mjs` |
| 04 | [Capture Fixtures, Legacy Alignment, E2E + Perf Audit & Dual Checklists](./phase-04-e2e-perf-and-muc-a.md) | ✅ Completed | `extension/test/v52-phase-04-e2e-perf-and-muc-a.test.mjs` |

---

## 5. Global Cross-Phase Constraints & Verification Protocol

- **Zero Behavioral Regression:** Preserve 100% of `v5.1` clinical workflows (14-field Discharge/Referral autofill with `11:00:00`, P478 + P116 Mục B signing, 4-form sequential signing `P036 → P060 → P1324 → P054`, 2-phase Hội chẩn autofill with 0 `Lưu [F4]` clicks, and P205 signing).
- **Read-Only `P123` Guarantee:** Never invoke `GET /nb-benh-an-muc-a/{id}`, `PUT /nb-benh-an-muc-a/{id}`, or `POST /trinh-ky` for `P123`.
- **Least-Privilege `manifest.json` & Purity:** Keep permissions strictly `["activeTab", "storage", "webRequest", "clipboardWrite"]` (zero `alarms`, zero `tabs`, zero `<all_urls>`); keep `src/shared/*` (except `discharge-settings.js`) free of `window`, `document`, and `chrome.*`.
- **DOM Safety & Zero-Mount-Traffic:** Render dynamic text strictly via `.textContent`; zero API calls on page mount, widget mount, Speed Dial toggle, or `"Ra viện / Chuyển tuyến"` open.
- **Strict 1-Test-Per-Phase Rule:** Each phase creates **exactly one** comprehensive file-based `.test.mjs` test file. **Do not create or run more than one test per phase.** After completing each phase, run **only** that single test file via `node --test --import ./extension/test/setup.mjs <testfile>` and stop for user review.

---

## Quick Commands
- Start Phase 01: `/code phase-01`
- Check progress: `/next`
- Save context: `/save-brain`
