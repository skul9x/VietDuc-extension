# Plan: v5.6 — Tab 2 Pre-Operative Preparation Flows (Level-2 Care, Enema, Spine Pre-Op Medicine Set & Meal Order)

**Created:** 2026-12-03  
**Source Brief:** [docs/BRIEF-v56-preop-prep-flows.md](../../docs/BRIEF-v56-preop-prep-flows.md)  
**Verified Capture Traces:** `cham-soc-cap-2-mo-co/`, `cham-soc-cap-2-mo-LUNG/`, `flow-thut-thao/`, `flow-cho-thuoc/`, `flow-ganki-to-dieutri-cho-cbmcs/`, `suat-an-1/`, `suat-an-2/` (patient `597314`, sheets `1281796` / `1281905` / `1281923`)  
**Status:** ✅ Completed  
**Target Directory:** `extension/` (Chrome Extension Manifest V3, native ES Modules, zero external npm runtime dependencies)

---

## 1. Executive Summary & Requirement Mapping

This plan implements the `v5.6` Pre-Operative Spine Preparation suite at the top of Tab 2 (`Làm Hội chẩn`) across both the Extension Popup and Shadow DOM Floating Widget, automating four sequential/independent HIS clinical order flows with strict stage gating and zero HIS page reload:

| # | User Requirement | Target Phases | Concrete Implementation Decision |
|---|---|---|---|
| R1 | Place the 4 pre-op preparation controls at the top of Tab 2 (`Làm Hội chẩn`, above `Tự động điền Hội chẩn`) in both Popup and Floating Widget (active on patient detail & consultation routes), with zero HIS page reload after actions | Phase 03, 04 | Mount `#preop-prep-section` / `.preop-prep-section` as the first child of `#panel-consultation` in `popup.html` and `floating-widget.js`. Keep all actions purely API-driven in the MV3 Service Worker, returning updated `pipelineState` and inline status (`status-slot` / `.preop-status-slot`) without reloading or navigating `window.location` or `chrome.tabs`. |
| R2 | `Chăm sóc cấp 2` with `Mổ lưng | Mổ cổ` options (default `Mổ lưng`) and a 6-day `Ngày y lệnh` dropdown (`Hôm nay` default + `1..5` days ahead, combined with live local `HH:mm:ss` at click time) | Phase 01, 02, 03 | Add `buildPreopDateOptions()` and `composePreopLiveTimestamp()` in `preop-domain.js` using local calendar math (no `.toISOString()`). Sync the `Mổ lưng | Mổ cổ` toggle default with `savedSettings.templateCase` (`"lung"` default). Create a `loai: 10, cheDoChamSocId: 2` treatment sheet via `POST /api/his/v1/nb-to-dieu-tri` with exact neck/lumbar progress text. |
| R3 | Strict 3-step sequential state machine (`Chăm sóc cấp 2 -> Thụt tháo -> Thuốc cbm cs`) on one newly created treatment sheet (`IDLE -> CARE_CREATED -> ENEMA_ORDERED -> COMPLETED`) | Phase 01, 02, 03 | Enforce transitions in both UI button disabled states (`computePreopPanelDisplay`) and Service Worker stage guards (`validatePreopStageTransition` backed by `chrome.storage.session`). Never create standalone sheets in Steps 2/3, never reuse pre-existing HIS sheets, never skip `Thụt tháo`, lock `Chăm sóc cấp 2` once `CARE_CREATED` to prevent duplicate sheets, and always close with `Thuốc cbm cs` signing `P088`. |
| R4 | `Thụt tháo` (`flow-thut-thao/`) on the `CARE_CREATED` sheet with duplicate prevention and NO form signing | Phase 01, 02, 04 | Check `GET /api/his/v1/nb-dv-cdha-tdcn-pt-tt/tong-hop` (`dsTrangThaiHoan=0,10,20,40,42`) for existing `09090090` (`dichVuId: 17891`) before `POST`; format `ngaySinh` & `thoiGianVaoVien` as `YYYY-MM-DD` for `dm-dv-ky-thuat/tong-hop`, lookup `dm-quay-tiep-don/theo-tai-khoan`, match ward `phongThucHienId` (e.g., `B015.TTPT` -> `2706`) and highest-priority `loaiHinhThanhToanId`, call `POST .../tinh-tien`, propagate `giaBaoHiem`/`giaKhongBaoHiem` + `quayTiepDonId` into `POST /api/his/v1/nb-dv-cdha-tdcn-pt-tt`, and validate per-item `code === 0` in `data[]`. Do not perform any report/form signing in this step. |
| R5 | `Thuốc cbm cs` (`flow-cho-thuoc/` + `flow-ganki-to-dieutri-cho-cbmcs/`) on the `ENEMA_ORDERED` sheet: order-set `21605`, `"Đồng ý"`, and level-1 `P088` sign only | Phase 01, 02, 04 | Call `GET /api/his/v1/kho-thiet-lap-chon-kho/theo-tai-khoan` with full required params (`khoaChiDinhId`, `thoiGianChiDinh`, `phongThucHienId`, etc.) to select `Kho lẻ thuốc nội trú` (`ma: "KL"`, fallback `402`), load `boChiDinhId: 21605` via `PUT /api/his/v1/kho-ton-kho/tong-hop` (`Agatop - 133ml` `x1` + `Seduxen - 5mg` `x2`), check `nb-dv-thuoc/tong-hop` (`dsTrangThaiHoan=0,10,20`), batch stocked `toOrder` items into a single array call per endpoint in exact HIS order (`POST tinh-tien` -> `POST tuong-tac-thuoc` -> `POST nb-dv-thuoc` with `loaiDonThuoc: 20`) with per-item `code === 0` validation and partial-stock warning or `OUT_OF_STOCK_ALL` halt (retaining `ENEMA_ORDERED`), `PATCH /api/his/v1/nb-to-dieu-tri/{id}` (`yKienTruongKhoa: "Đồng ý"`), and sign level-1 `P088` (`EMR_BA077`, `baoCaoId: 369` only—never `P058`). |
| R6 | Independent `Suất ăn` (`suat-an-1/` + `suat-an-2/`) with 6-day dropdown (default `+1` day = Tomorrow), fixed `06:00:00`, `"suất ăn"`, `PT00.Trưa`, and `P088` sign | Phase 01, 02, 03, 04 | Guard against duplicate meal orders for the same `dateKey` per patient session; checkpoint `pendingMealsByDate[dateKey]` right after `POST nb-to-dieu-tri` (`loai: 10, cheDoChamSocId: 2`, `dienBienBenh: "suất ăn"`, `thoiGianYLenh: "<YYYY-MM-DD> 06:00:00"`) and run check-before-act (`GET nb-dv-suat-an/tong-hop`) on retry so mid-flow failures never create orphan duplicate meal sheets; lookup `PT00.Trưa` (`dichVuId: 25236`, `loaiBuaAnId: 2`), call `POST /api/his/v1/nb-dv-suat-an/tinh-tien` -> `POST /api/his/v1/nb-dv-suat-an` with per-item `code === 0` validation, and sign level-1 `P088` using the shared `signTreatmentSheetP088()` helper. |
| R7 | Anonymized replay fixtures, zero PII/JWT leakage, zero mount traffic, and 100% test suite pass | Phase 04 | Build scrubbed fixtures under `extension/test/fixtures/preop-597314/`, verify end-to-end Popup + Widget + Service Worker flows, enforce static security/purity audits, and reconcile the full `npm --prefix extension test` suite. |

---

## 2. Target Architecture

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Pure Domain & View-Model Layer (Zero chrome.* / Zero DOM)                    │
│  • extension/src/shared/constants.js                                         │
│      - PREOP_STAGES, PREOP_CARE_PROGRESS_BY_CASE, PREOP_ORDER_SET_ID,        │
│        TREATMENT_SHEET_* (P088/EMR_BA077/369), MESSAGE_TYPES, STORAGE_KEYS   │
│  • extension/src/shared/preop-domain.js                                      │
│      - Local date/time builders (6-day options, live HH:mm:ss, 06:00:00)     │
│      - FSM transition guard + session state sanitizer                        │
│      - HIS payload builders & selectors for Care, Enema, Meds, Meal, P088    │
│  • extension/src/shared/ui-helpers.js                                        │
│      - computePreopPanelDisplay(state) -> button states, labels, badge       │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │
                                ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ MV3 Background Orchestrator (Service Worker, TRUSTED_CONTEXTS)               │
│  • extension/src/background/preop-service.js                                 │
│      - State in chrome.storage.session (`hisPreopPipeline::origin::pid::uid`)│
│      - runWithPreopStorageLock per-storage async write mutex                 │
│      - Per-(apiOrigin, patientId) mutex + stage validation + check-before-act│
│      - Shared signTreatmentSheetP088() for Thuốc cbm cs & Suất ăn            │
│      - Broadcasts metadata-only PREOP_PIPELINE_UPDATED (zero JWT) on change  │
│  • extension/src/background/his-api-service.js                               │
│      - Routes GET_PREOP_PIPELINE_STATE & RUN_PREOP_* messages                │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │ Runtime Messages + PREOP_PIPELINE_UPDATED
        ┌───────────────────────┴───────────────────────┐
        ▼                                               ▼
┌─────────────────────────────────────┐ ┌──────────────────────────────────────┐
│ Extension Popup                     │ │ Shadow DOM Floating Widget           │
│ (popup.html / popup.css / popup.js) │ │ (floating-widget.js + content-main)  │
│  #panel-consultation:               │ │  #panel-consultation:                │
│   1. #preop-prep-section (NEW TOP)  │ │   1. .preop-prep-section (NEW TOP)   │
│      ├─ Stage Badge                 │ │      ├─ Stage Badge                  │
│      ├─ Ngày y lệnh (default 0)     │ │      ├─ Ngày y lệnh (default 0)      │
│      ├─ [Mổ lưng|Mổ cổ] + CS cấp 2  │ │      ├─ [Mổ lưng|Mổ cổ] + CS cấp 2   │
│      ├─ [Thụt tháo] | [Thuốc cbm cs]│ │      ├─ [Thụt tháo] | [Thuốc cbm cs] │
│      ├─ Ngày ăn (+1) + [Suất ăn]    │ │      ├─ Ngày ăn (+1) + [Suất ăn]     │
│      └─ #preop-status (role=status) │ │      └─ .preop-status-slot (status)  │
│   2. #consultation-autofill-section │ │   2. .consultation-autofill-section  │
│   3. #muc-a-section                 │ │   3. .muc-a-section                  │
│   4. #consultation-extract-section  │ │   4. .consultation-extract-section   │
└─────────────────────────────────────┘ └──────────────────────────────────────┘
```

---

## 3. Coding Best Practices Applied

1. **Service-Worker-Owned `chrome.storage.session` (`TRUSTED_CONTEXTS` Preserved), Write Mutex & Live Sync:** Keep `chrome.storage.session` at its default `TRUSTED_CONTEXTS` access level so HIS Bearer JWTs remain inaccessible to content scripts. Store pipeline state in `chrome.storage.session` keyed by `(apiOrigin, patientId, signerNhanVienId)`, serialize every read-modify-write via a per-storage async mutex (`runWithPreopStorageLock`), return the authoritative `pipelineState` inside every message response, and emit non-sensitive `PREOP_PIPELINE_UPDATED` notifications (zero JWTs) so simultaneous Popup + Floating Widget sessions stay live-synced.
2. **Explicit FSM + Dependency Injection (`node:test`):** Keep `preop-domain.js` and `computePreopPanelDisplay()` 100% pure with zero `chrome.*` or DOM imports; inject `fetchImpl`, `storage`, `nowDate`, and `nowMs` into `preop-service.js` for deterministic `node:test` verification.
3. **Per-Patient In-Flight Mutex & Durable Checkpoint + Check-Before-Act Saga Recovery:** Serialize/reject concurrent mutations per `(apiOrigin, patientId)` via `preopInFlightMap`, checkpoint `pendingMealsByDate[dateKey]` right after meal sheet creation, verify existing orders/signatures (`nb-dv-cdha-tdcn-pt-tt/tong-hop`, `nb-dv-thuoc/tong-hop`, `nb-dv-suat-an/tong-hop`, `phieu-in`) prior to `POST`/`trinh-ky` so mid-flow retries recover safely without duplicate sheets or orders, and inspect HIS HTTP 200 per-item `data[].code !== 0` errors via `extractHisBatchItemError()`.
4. **Partial Stock Fulfillment Policy:** Partition `boChiDinhId: 21605` items into `alreadyOrdered`, `toOrder`, and `outOfStock`; prescribe stocked drugs with an inline yellow warning when an item (e.g., `Agatop - 133ml`) is out of stock, while halting cleanly before `P088` signing if all items are out of stock (`OUT_OF_STOCK_ALL`).
5. **Timezone-Safe Local Calendar Composition:** Build timestamps strictly from `Date` local getters (`getFullYear()`, `getMonth()`, `getDate()`, `getHours()`, `getMinutes()`, `getSeconds()`), and extract `YYYY-MM-DD` prefixes via `extractIsoDatePrefix()` without `new Date()` shifting. Ban `.toISOString()` in pre-op code to avoid UTC date rollbacks between `00:00` and `06:59` GMT+7.
6. **WAI-ARIA, Shadow DOM Parity, Defensive Null-Guarding & PII Scrubbing:** Mirror exact semantics (`role="status"` + `aria-live="polite"` with clear-then-set text announcements, explicit `<label for>` scoped within the same document/shadow root, `ArrowLeft`/`ArrowRight` keyboard navigation on the segmented `Mổ lưng | Mổ cổ` toggle) and `.preop-status-slot[hidden] { display: none; }` rules across `popup.css` and `WIDGET_STYLES`. Null-guard all `#preop-*` DOM lookups in `popup.js` for legacy test DOM compatibility, and scrub all tokens and PII from test fixtures.

---

## 4. Phased Delivery Roadmap

| Phase | Name | Status | Single Verification Test |
|---|---|---|---|
| 01 | [Pre-Op Domain, Local Date/Time Helpers & Stepper View-Model](./phase-01-preop-domain-and-stepper-viewmodel.md) | ✅ Completed | `extension/test/v56-phase-01-preop-domain-and-viewmodel.test.mjs` |
| 02 | [Background Pre-Op Orchestrator, Session FSM & Shared P088 Signing](./phase-02-preop-background-orchestrator-and-p088-signing.md) | ✅ Completed | `extension/test/v56-phase-02-preop-background-service.test.mjs` |
| 03 | [Tab 2 Pre-Op UI in Popup & Shadow DOM Floating Widget](./phase-03-tab2-preop-ui-popup-and-floating-widget.md) | ✅ Completed | `extension/test/v56-phase-03-tab2-preop-ui.test.mjs` |
| 04 | [Anonymized Fixtures, Legacy Reconciliation, E2E Audit & QA Checklist](./phase-04-anonymized-fixtures-reconciliation-e2e-and-qa.md) | ✅ Completed | `extension/test/v56-phase-04-e2e-and-static-audit.test.mjs` |

---

## 5. Global Cross-Phase Constraints

- **Zero New Manifest Permissions & Zero External Dependencies:** `extension/manifest.json` remains unchanged; pure ES Modules only.
- **Zero Mount Traffic Invariant:** Mounting `createFloatingWidget()` must trigger `0` HIS API calls; Tab 2 pre-op state hydrates lazily when Tab 2 is opened or interacted with.
- **No Regression on v5.0–v5.5 Features:** Preserve all Tab 1 flows (`Ra viện ↔ Chuyển tuyến`, `P478 + P116`, `P036/P060/P1324/P025/P054`, legend), Tab 2 existing flows (`Tự động điền Hội chẩn`, `Mục A [HC]`, inline `P205`), v5.5 minimalist header + top patient address + exception-only auth banner, and Speed Dial.
- **Strict 1-Test-Per-Phase Rule:** Phases 01–03 run only their dedicated phase test file. Phase 04 runs its E2E/static audit test file and verifies the entire `npm --prefix extension test` suite passes (`0` failures, `0` skipped tests).
