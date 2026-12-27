# Plan: v5.18 — Persistent Director Level-2 (P036, P060) Batch Queue & Light-Mode UX Optimization

**Created:** 2026-12-26  
**Base Version:** `v5.17` (`479/479` tests passing across `106` suites; `extension/dist/`: SW `266.42 KB`, Popup `107.55 KB`, Popup CSS `23.95 KB`, `content-main` `12.93 KB`; `popup.js` static closure `< 500 KB`, `<= 6` static ES modules)  
**Status:** ✅ Completed  
**Target Directory:** `extension/` (Chrome Extension MV3, pure ESM source + `esbuild` production bundle at `extension/dist/`)  
**Source Inputs:** [docs/BRIEF-v518-director-p036-p060-batch-queue-and-ux.md](../../docs/BRIEF-v518-director-p036-p060-batch-queue-and-ux.md)

---

## 1. Executive Summary & Confirmed Decisions (D1–D4)

`v5.18` upgrades Tab 1 (`Ra viện + Chuyển tuyến`) Level-2 Director signing (`Thủ trưởng (P036, P060)` — `KCV / 2202`) from a single-patient inline control inside `#referral-section` into a **durable, cross-origin persistent batch signing queue** modeled on the proven `P205 C2` queue architecture (`v5.14` + `v5.16`), paired with a dedicated Light-Mode clinical card optimized for the `396×580px` Sticky Chrome popup viewport.

Because `Gán kí 4 tờ` submits Level-1 signatures (`trangThai = 10`) that require USB-token digital signing before Level-2 Director assignment passes Gate 3B, clinicians currently must remember and reopen every discharged/referred patient later. `v5.18` captures those patients automatically in `chrome.storage.local` (surviving browser restarts, Service Worker termination, and machine reboots), tracks per-form progress (`P036` + `0..N` `P060`), and drains every ready form in one sequential batch click.

### Confirmed Decisions (D1–D4)

- **D1 — Auto-Enqueue + Manual Add + Inline Quick Sign:**
  - Automatically enqueue (best-effort) after `Gán kí 4 tờ ra viện` or `Gán kí 4 tờ chuyển tuyến` finishes (fully or partially with `completedForms.length > 0`) whenever `directorTwoForms.existingCount > 0 && !directorTwoForms.allAssigned`. Forward cached `patientName` / `maHoSo` from Popup with `skipEnrichment: true` inside the 4-form pipeline (0 extra HTTP calls during 4-form signing), keep outside-lock enrichment active on manual adds when metadata is missing, and backfill missing metadata passively on `getReferralStatus`; storage or metadata errors never fail the 4-form response.
  - Retain a compact current-patient strip with inline **`+ Lưu DS`** (switching to **`✓ Đã lưu`** once queued) and inline **`Gán ngay`** for immediate single-patient Level-2 signing when C1 is already digitally signed.
- **D2 — Dedicated Card on Tab 1 + 1-Click Patient Open:**
  - Extract Director signing out of `#referral-section` into a dedicated card **`#director-queue-section`** (`Thủ trưởng (P036, P060)`) placed directly below `#referral-section` and above `#form-legend` in `#panel-discharge`.
  - Keep `#director-queue-section` visible on Tab 1 even on non-patient or clinic routes (so clinicians can inspect and drain their persisted queue from any HIS page), while hiding **only** the current-patient strip `#director-sign-group` when `!isInpatientPatientContext()` (matching Brief §3 item 3; minimal-DOM legacy stubs without `#director-queue-section` preserve `#director-sign-group` visibility).
  - Preserve legacy IDs (`#director-sign-group`, `#director-sign-info`, `#director-sign-btn`, `#director-sign-status`) inside the current-patient strip to minimize legacy test churn. Keep `title="Gán kí thủ trưởng (P036, P060)"` and `aria-label="Gán kí thủ trưởng (P036, P060)"` on `#director-sign-btn` while displaying `"Gán ngay"` (accessibility + `v512-phase-04` dist HTML compatibility).
  - Make each queued row's patient name a clickable button that opens `{activeWebOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{patientId}` via `chrome.tabs.create({ url })` (zero new manifest permissions). Highlight the active patient's row with `.is-current-patient`.
- **D3 — Patient-Level Queue with Partial Per-Form Retention & Passive Reconciliation:**
  - Queue unit is **1 row = 1 patient (`patientId`)**, storing a compact per-form snapshot (`P036` and `P060`: `total`, `assigned`, `ready`, `waitingL1`, `error`).
  - During `runDirectorL2BatchSign`, fetch the `KCV (2202)` permission catalog **once** upfront; remove a patient **only** when `allAssigned === true` (already signed or completed in this run); retain partial patients (e.g., `P036 ✓` and `P060` waiting for C1 digital sign) with updated per-form pills so the next batch run finishes remaining forms.
  - Perform passive server-truth reconciliation inside `getReferralStatus` and `signDirectorTwoForms`: remove the patient if `allAssigned === true`, or refresh its snapshot if still queued and changed.
- **D4 — Durable `chrome.storage.local` Storage, Cross-Origin Sync & Crash Recovery:**
  - Persist under shared Viet Duc workflow scope `HIS_SHARED_WORKFLOW_SCOPE = "vduh-his"`:
    - `hisDirectorL2Queue::vduh-his`: **14-day TTL**, **max 100 entries** (prototype-safe, newest-first / LRU eviction).
    - `hisDirectorL2Batch::vduh-his`: real-time batch progress snapshot.
  - Sync seamlessly across LAN (`10.212.1.100:2320` / `:2301`) and `https://his.vduh.org` (`https://api-his.vduh.org`) while keeping Bearer tokens and KCV permission catalogs strictly isolated per `apiOrigin`.
  - Protect read-modify-write mutations with `navigator.locks` (exclusive) + per-scope Promise mutex fallback; enforce `<= 1` `chrome.storage.local.set()` per processed patient during batch runs; short-circuit immediately on `401 UNAUTHORIZED` preserving remaining rows; recover orphaned `"running"` states back to `"pending"` when Service Worker restarts or crashes.

---

## 2. Phased Delivery Roadmap

| Phase | Name | Covers | Status | Phase File | Single Verification Test |
|---|---|---|---|---|---|
| 01 | Shared Constants, Domain Snapshot & Queue View-Models | D3/D4 constants, shared keys, snapshot derivation, queue sanitizers, view-models, `referral-domain.js` re-exports | ✅ Completed | [phase-01-director-queue-constants-domain-and-viewmodel.md](./phase-01-director-queue-constants-domain-and-viewmodel.md) | `extension/test/v518-phase-01-director-queue-domain-and-viewmodel.test.mjs` |
| 02 | Background Queue Service, Mutex, Crash Recovery & Batch Orchestrator | D1 auto-enqueue, D3 shared signing core + passive reconciliation + `runDirectorL2BatchSign`, D4 locks/recovery, SW routing | ✅ Completed | [phase-02-director-queue-background-service-and-batch-orchestrator.md](./phase-02-director-queue-background-service-and-batch-orchestrator.md) | `extension/test/v518-phase-02-director-queue-background-service.test.mjs` |
| 03 | Dedicated Tab 1 Popup Card, Progressbar & Light-Mode UX | D1/D2 `#director-queue-section` card, `+ Lưu DS` / `Gán ngay`, 1-click open patient, `role="progressbar"`, `storage.onChanged` sync, focus/scroll preservation | ✅ Completed | [phase-03-popup-director-queue-card-and-ux-overhaul.md](./phase-03-popup-director-queue-card-and-ux-overhaul.md) | `extension/test/v518-phase-03-popup-director-queue-ui.test.mjs` |
| 04 | Legacy Reconciliation, `esbuild` Bundle & Dual-Origin QA | Impacted legacy tests, `extension/dist/` rebuild & validation, dual-origin QA checklist, E2E/static audit | ✅ Completed | [phase-04-legacy-reconciliation-bundle-and-qa.md](./phase-04-legacy-reconciliation-bundle-and-qa.md) | `extension/test/v518-phase-04-e2e-dist-and-static-audit.test.mjs` |

---

## 3. Cross-Cutting Architecture & 2025–2026 Best-Practice Guardrails

- **MV3 Service Worker Queue Durability & Storage Health:**
  - Treat `chrome.storage.local` as the single source of truth; never rely on ephemeral SW memory for queued patients.
  - Guard every queue mutation with `navigator.locks.request("his-director-l2-queue::" + workflowScope, { mode: "exclusive" }, ...)` paired with a per-scope Promise queue fallback (matching `consultation-service.js`), and **never** hold the lock across network `fetch()` calls.
  - Perform TOCTOU double-checks of `inFlightMap.has(workflowScope)` **both before and inside** the lock for `remove` and `clear` mutations.
  - Wrap `runDirectorL2BatchSign` execution in `try/finally` so unexpected errors always reset `batchState.running = false` in storage and release `inFlightMap`.
  - Pass `skipEnrichment: true` on auto-enqueue inside 4-form signing (with zero-HTTP `patientName`/`maHoSo` forwarding from Popup + passive backfill on `getReferralStatus`) while keeping outside-lock enrichment for manual adds.
  - Batch state writes to `<= 1` `chrome.storage.local.set()` per processed patient during `runDirectorL2BatchSign` to avoid Chromium storage backend stalls.
  - Design queue operations to be idempotent and automatically recover orphaned `"running"` rows/batch state on read when `!batchInFlightMap.has(workflowScope)`.
- **WAI-ARIA Compact List, Determinate Progressbar & Focus Preservation:**
  - Use `role="list"` / `role="listitem"` for queued patients and a determinate `role="progressbar"` (`aria-valuemin="0"`, `aria-valuemax="100"`, `aria-valuenow`, `aria-valuetext`) paired with a separate throttled `role="status" aria-live="polite" aria-atomic="true"` summary element so announcements never steal focus. Never programmatically focus the progressbar.
  - Use container-level event delegation on `#director-queue-list` (0 per-row click closures).
  - Decouple header/progressbar/button updates from row list reconstruction during batch ticks so `scrollTop` stays intact; preserve active keyboard focus across live row re-renders; and after removing a row, restore focus to an adjacent row remove button or non-disabled fallback (`#director-queue-enqueue-btn` -> `#director-sign-btn` -> `#director-queue-list[tabindex="-1"]`, never a disabled `#director-queue-batch-btn`).
- **Light-Mode-Only Clinical UI/UX (`v5.17` Contract):**
  - Zero `@media (prefers-color-scheme: dark)` blocks anywhere in `popup.css`.
  - Reuse `--his-*` design tokens, WCAG 2.2 AA contrast `>= 4.5:1`, legible `:disabled` controls (`#e2e8f0` / `#64748b`), non-color-only two-declaration CSS `::before` markers (`✓`/`•`/`!`/`›`), `:focus-visible` outlines, and `@media (prefers-reduced-motion: reduce)`.
  - Define `.badge-info` (`--his-status-info-bg` / `--his-status-info-text`) with two-declaration CSS `::before` marker (`"› "`) and avoid duplicating glyph characters between pill text and CSS `::before`.
  - Preserve the `v5.17` Legacy CSS Regex Preservation Contract (standalone `[hidden]` blocks, `.preop-cement-group` dashed border, etc.).
- **Security, Purity & Compatibility Invariants:**
  - `extension/manifest.json`: keep the exact 4 permissions (`["activeTab", "storage", "webRequest", "clipboardWrite"]`) and 4 host origins — `chrome.tabs.create({ url })` requires no `"tabs"` permission.
  - `extension/src/shared/*`: zero `window`, `document`, `chrome.*`, or `.toISOString()`.
  - `extension/src/shared/ui-helpers.js`: static imports strictly limited to `./constants.js` and `./url-parser.js`.
  - `extension/src/popup/popup.js`: `<= 6` static ES modules, `< 500 KB` raw source static closure (current closure is ~260 KB, leaving ~240 KB headroom), zero `innerHTML`, zero `classList`.
  - `buildPatientDetailWebUrl()` must validate/reject non-HTTP(S) origins (e.g., `javascript:` URLs).
  - Zero real PII, CCCD, BHXH, or live JWT tokens in source files, fixtures, or tests.
- **Do Not Implement During Planning:** All code edits, test runs, and builds wait until this plan is reviewed and approved.
