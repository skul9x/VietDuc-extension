# Plan: v5.9 — 1-Click Cement Pre-Op Flow & Floating Widget Removal (Popup-Only)

**Created:** 2026-12-07  
**Base Version:** `v5.8` (`plans/261206-2008-v58-preop-diagnosis-fallback/`)  
**Approved Brief:** `docs/BRIEF-v59-cement-preop-and-popup-only.md`  
**Status:** ✅ Completed  
**Target Directory:** `extension/` (Chrome Extension MV3, native ES Modules, zero external npm runtime dependencies)

---

## 1. Executive Summary & Requirement Mapping

In live HIS pre-operative workflows on Tab 2 (`Làm Hội chẩn`), patients scheduled for percutaneous cement augmentation (bơm xi măng) do not receive the *Thụt tháo* (`09090090`) service and do not use enema drugs (*Agatop* `46161` / `26.13124.4` or *Stiprol* `46119` / `26.13062.4`), while still requiring a Level-2 Care treatment sheet (`cheDoChamSocId = 2`), remaining non-enema medications from order set `21605` (currently `Seduxen 5mg`), Department Head `"Đồng ý"` approval, and `P088` signing. Simultaneously, the Floating Widget & Speed Dial (`floating-widget.js`) is no longer used and introduces unnecessary Shadow DOM maintenance and background SPA route observation overhead.

This plan implements the approved `docs/BRIEF-v59-cement-preop-and-popup-only.md` across 4 phases while preserving MV3 security (`TRUSTED_CONTEXTS`), minimal manifest permissions, zero HIS page reloads, and Popup-triggered DOM autofill:

| # | Approved Decision / Requirement | Target Phases | Functional Scope Summary |
|---|---|---|---|
| R1 | **1-Click Cement Pre-Op Flow (`CBM Bơm xi măng`):** Execute Level-2 Care creation + filtered `21605` prescribing (excluding `Agatop` `46161`/`26.13124.4` and disabling `Stiprol` `46119`/`26.13062.4` fallback while keeping `Seduxen 5mg` and any other non-enema drugs) + `"Đồng ý"` + `P088` signing, completely skipping `Thụt tháo` (`09090090`) | Phase 01, 02, 03 | Pure domain filtering/constants, 1-click Service Worker orchestrator with `0` enema and `0` Stiprol requests, and Popup Tab 2 action button. |
| R2 | **Checkpointing, Mid-Flow Diversion, Fail-Closed Stock & Cross-Flow Locks:** Support starting from `IDLE` (persisting `CARE_CREATED` checkpoint immediately) or reusing `CARE_CREATED` (`toDieuTriId` reuse without duplicate sheet creation); fail closed without signing `P088` on `OUT_OF_STOCK_ALL`; warn non-destructively if `Agatop`/`Stiprol` already exists on the sheet; lock all 4 CBM buttons on `COMPLETED` | Phase 01, 02, 03 | Pure transition validation, pre-existing enema drug warning, `OUT_OF_STOCK_ALL` guard, v5.8 diagnosis fallback/self-healing reuse, and synchronized 4-button lock in view-model & Popup. |
| R3 | **Separated Popup Tab 2 Cement UI:** Add a visually separated `CBM Bơm xi măng` button with explicit exclusion helper/tooltip (`Không thụt tháo · Không Agatop/Stiprol`) inside *Chuẩn bị mổ cột sống*, preserving `Mổ lưng`/`Mổ cổ`, `Ngày y lệnh`, `Chăm sóc cấp 2`, independent `Suất ăn`, and unchanged Consultation Autofill | Phase 01, 03 | View-model extension, explicit exclusion outcome formatting, and Popup HTML/CSS/JS wiring with null-safe minimal-stub support. |
| R4 | **Floating Widget & SPA Router Removal (Headless Autofill Bridge):** Delete `floating-widget.js` and `spa-router.js`, refactor `content-main.js` into a zero-DOM-on-idle listener for Popup-triggered `AUTOFILL_DISCHARGE` and `RUN_CONSULTATION_AUTOFILL_FROM_POPUP`, and retain `clipboard.js` and `#his-discharge-conflict-root` | Phase 03, 04 | Zero floating widget DOM, zero background SPA observers or mount network traffic, full preservation of Discharge/Consultation autofill and conflict modal. |
| R5 | **Popup-Only Background Broadcast Cleanup:** Simplify `broadcastPreopPipelineUpdate` to notify Popup via `runtime.sendMessage` only without `tabs.sendMessage` fan-out | Phase 02 | Remove obsolete tab broadcast loop in `preop-service.js`. |
| R6 | **Legacy Test Reconciliation, E2E Verification, Static Audit & Live QA Checklist:** Audit/decommission widget-only suites, reconcile hybrid tests without weakening Popup/Autofill/Security invariants, run dual-origin E2E replay & static audits, pass `npm --prefix extension test`, and publish `docs/CHECKLIST-v59-cement-preop-and-popup-only.md` | Phase 04 | Clean test decommissioning, anonymized fixture replay (`:2320` & `his.vdug.org`), static security/hygiene audit, and manual QA checklist. |

---

## 2. Target Architecture

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Functional Core (100% Pure ESM — Zero chrome.*, DOM, or .toISOString())      │
│  • extension/src/shared/constants.js                                         │
│      - Cement pre-op message type & excluded enema drug specs                │
│  • extension/src/shared/preop-domain.js                                      │
│      - IDLE / CARE_CREATED transition guard for cement pre-op                │
│      - Order-set 21605 enema-drug filter & pre-existing enema warning check  │
│  • extension/src/shared/ui-helpers.js                                        │
│      - 4-button CBM lock & cement button state in computePreopPanelDisplay() │
│      - Explicit exclusion & warning formatting in formatPreopActionOutcome() │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │
                                ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ Imperative Shell — MV3 Service Worker (TRUSTED_CONTEXTS)                     │
│  • extension/src/background/his-api-service.js                               │
│      - Route cement pre-op message through validated createMessageHandler    │
│  • extension/src/background/preop-service.js                                 │
│      1. Synchronous per-(apiOrigin, patientId) lock & session mutex            │
│      2. IDLE -> Create Care Level 2 (v5.8 fallback/guard) -> CARE_CREATED    │
│      3. CARE_CREATED -> Reuse toDieuTriId (0 duplicate sheets, 0 Enema)      │
│      4. Filtered 21605 KL stock -> 0 Stiprol lookup -> Pre-existing check    │
│      5. Fail-closed OUT_OF_STOCK_ALL / errors (preserve CARE_CREATED)        │
│      6. "Đồng ý" + stt-hien-thi + v5.8 self-heal + P088 sign -> COMPLETED    │
│      7. runtime.sendMessage-only PREOP_PIPELINE_UPDATED broadcast            │
└───────────────┬──────────────────────────────────────────┬───────────────────┘
                │                                          │
                ▼                                          │ (Popup -> Active Tab)
┌──────────────────────────────────────┐                   │
│ Extension Toolbar Popup (Sole UI)    │───────────────────┘
│  • popup.html / popup.css / popup.js │
│  • Separated "CBM Bơm xi măng" btn   │
│  • Preserves Mổ lưng/cổ, Ngày,       │
│    Suất ăn, Consultation Autofill    │
│  • Imports shared/ & content/clipboard│
└───────────────┬──────────────────────┘
                │ AUTOFILL_DISCHARGE / RUN_CONSULTATION_AUTOFILL_FROM_POPUP
                ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ Headless Content Autofill Bridge (Zero Floating UI / Zero SPA Observer)      │
│  • extension/src/content/content-main.js (0 DOM on idle / page load)         │
│  • Lazy import() -> discharge-* / consultation-* locators & engines          │
│  • Lazy Shadow DOM conflict modal (#his-discharge-conflict-root only)        │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Clinical Safety & Engineering Best Practices

1. **Clinical Order-Set Safety & Explicit Exclusion Visibility (ONC SAFER Guides):** Place `CBM Bơm xi măng` as a distinct, visually separated action button with explicit sub-text (`Không thụt tháo · Không Agatop/Stiprol`) rather than crowding the `Mổ lưng | Mổ cổ` segmented control, preventing mis-clicks and automation bias. Always report both completed orders and intentionally skipped items in `#preop-status`.
2. **Durable Checkpointing & Forward Recovery:** Persist `CARE_CREATED` with `toDieuTriId` immediately after Level-2 Care creation so both mid-flow diversion (after clicking `Chăm sóc cấp 2`) and retries after transient or stock failures resume safely without creating duplicate treatment sheets.
3. **Fail-Closed & Non-Destructive Guardrails:** Halt without signing `P088` if all remaining non-enema medications are out of stock (`OUT_OF_STOCK_ALL`) or if `MISSING_DIAGNOSIS` triggers; never auto-delete pre-existing `Agatop` or `Stiprol` orders on the sheet, surfacing a yellow clinical review warning instead.
4. **MV3 Popup-Driven Zero-Pollution Architecture:** Remove all persistent floating UI (`floating-widget.js`) and background SPA observers (`spa-router.js`) so HIS pages incur zero DOM/CSS pollution and zero mount network traffic, while keeping `clipboard.js` and on-demand autofill + `#his-discharge-conflict-root` functional with minimal permissions (`activeTab`, `storage`, `webRequest`, `clipboardWrite`).
5. **Clean Test Decommissioning Without Coverage Regression:** Retire floating-widget/speed-dial-only test files cleanly and reconcile hybrid suites while preserving every Popup, Background, Autofill, MV3 security, idempotency, and clinical safety assertion.

---

## 4. Phased Delivery Roadmap

| Phase | Name | Status | Single Verification Test |
|---|---|---|---|
| 01 | [Cement Pre-Op Domain & View-Model](./phase-01-cement-preop-domain-and-viewmodel.md) | ✅ Completed | `extension/test/v59-phase-01-cement-preop-domain-and-viewmodel.test.mjs` |
| 02 | [Cement Background Orchestrator & Broadcast Cleanup](./phase-02-cement-background-orchestrator-and-broadcast.md) | ✅ Completed | `extension/test/v59-phase-02-cement-background-orchestrator.test.mjs` |
| 03 | [Popup Cement UI & Floating Widget Removal](./phase-03-popup-cement-ui-and-widget-removal.md) | ✅ Completed | `extension/test/v59-phase-03-popup-cement-and-headless-content.test.mjs` |
| 04 | [Legacy Reconciliation, E2E Audit & QA Checklist](./phase-04-legacy-reconciliation-e2e-audit-and-qa.md) | ✅ Completed | `extension/test/v59-phase-04-e2e-and-static-audit.test.mjs` |

---

## 5. Global Cross-Phase Constraints

- **Zero New Manifest Permissions & Zero External Dependencies:** Keep `extension/manifest.json` minimal permissions (`activeTab`, `storage`, `webRequest`, `clipboardWrite` — do not add `"scripting"`) and keep zero external npm runtime dependencies.
- **Zero `setAccessLevel` & Zero `.toISOString()`:** Preserve `chrome.storage.session` `TRUSTED_CONTEXTS` isolation and timezone-safe local calendar timestamps in pre-op shared modules.
- **Zero Floating UI DOM & Zero HIS Page Reload:** Maintain zero floating widget nodes (`#his-surgery-helper-root`) and zero HIS page reloads across all flows.
- **Zero `innerHTML` XSS Sinks & Strict MV3 CSP:** Render all dynamic text via `.textContent` with zero inline scripts or event handlers.
- **Strict 1-Test-Per-Phase Rule:** Phases 01, 02, and 03 verify only their dedicated phase test file; Phase 04 runs its dedicated E2E/audit test file and reconciles the full `npm --prefix extension test` suite (`0` failures, `0` skipped tests).
