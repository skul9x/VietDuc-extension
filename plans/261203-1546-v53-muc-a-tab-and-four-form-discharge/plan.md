# Plan: v5.3 — Move Mục A [HC] to Consultation Tab & Dynamic Mode-Driven 4-Form Discharge/Referral Signing

**Created:** 2026-12-03  
**Source Brief:** [docs/BRIEF-v53-muc-a-tab-and-four-form-discharge.md](../../docs/BRIEF-v53-muc-a-tab-and-four-form-discharge.md) (verified against `ganki-donthuoc/` patient `566701` and `Ki-4-to/` patient `587722`)  
**Status:** ✅ Completed  
**Target Directory:** `extension/` (Chrome Extension Manifest V3, native ES Modules, zero external npm runtime dependencies)

---

## 1. Executive Summary & Requirement Mapping

This plan delivers three tightly coupled `v5.3` UX and clinical workflow upgrades across four sequential phases:

| # | User Requirement | Target Phases | Concrete Implementation Decision |
|---|---|---|---|
| R1 | Move full `Mục A [HC]` (`P123` / `EMR_BA012`) from Tab 1 (`Bìa BA & Mục B [HC]`) to Tab 2 (`Làm Hội chẩn`), placed **above** `Trích biên bản hội chẩn (P205)` | Phase 01, 03, 04 | Strip `Mục A [HC]` sub-badge, `"Thiếu Mục A [HC]"` warning logic, and `"Mở Mục A [HC]"` button from `#cover-sheet-section` / `.cover-sheet-section` and `computeCoverSheetDisplay`. Add pure `computeMucADisplay` in `ui-helpers.js` and render `.muc-a-section` / `#muc-a-section` in Tab 2 directly above `P205`, sharing cached `mucA` state between Tab 1 and Tab 2 while preserving zero-mount-traffic on the Floating Widget. |
| R2 | Show `"Gán kí 4 tờ chuyển tuyến"` (`P036`, `P060`, `P1324`, `P054`) **only** when `Chế độ` is `"Chuyển tuyến"` | Phase 01, 03, 04 | Drive Tab 1 card title, 4th sub-badge (`P054` vs `P025`), info panel, card CTA button, and Speed Dial menu item declaratively from `activeDischargeMode`, hiding referral-only elements (`P054` badge, `"Gán kí 4 tờ chuyển tuyến"`) via explicit `.badge[hidden]` / `.btn[hidden]` CSS rules when `"Ra viện"` is selected. Fix Floating Widget `setPatientId()`/`hide()` to restore `defaultDischargeMode` from Settings. |
| R3 | Add `"Gán kí 4 tờ ra viện"` when `Chế độ` is `"Ra viện"`, signing `P036 → P060 → P1324 → P025` (`Đơn thuốc [HC - RV]`) per `ganki-donthuoc/` | Phase 01, 02, 03, 04 | Add `DISCHARGE_FOUR_FORM_SPECS` (`P036`, `P060`, `P1324`, `P025` / `don_thuoc` / `baoCaoId: 124`, `multiItem: true`, `responseShape: "array"`), refactor `referral-service.js` onto a shared table-driven pipeline (`signDischargeFourForms` + `SIGN_DISCHARGE_FOUR_FORMS`), check `dsQuyenKyId=3` once for logged-in JWT user (`0` `2202` KCV calls), sign all unsigned `P025` prescriptions via `GET /api/his/v1/nb-dv-thuoc/don-thuoc?nbDotDieuTriId={id}&dsDonThuocId={soPhieu}&maPhieuIn=P025&maViTri=00101` → `POST /nv-lich-su-ky/trinh-ky`, show `"Thiếu P025"` yellow badge when `P025` is missing while skipping missing forms gracefully on sign, and keep strict 4/4 `"Đã gán ký"` button lock. |

---

## 2. Target Architecture

```
┌───────────────────────────────────────────────────────────────────────────────────┐
│ Popup (popup.html / popup.js) & Shadow DOM Floating Widget (floating-widget.js)   │
│                                                                                   │
│  Tab 1: Ra viện + Chuyển tuyến                                                    │
│   ├─ Địa chỉ bệnh nhân + Copy                                                     │
│   ├─ Điền thông tin ra viện (Chế độ: [Ra viện] | [Chuyển tuyến])                  │
│   ├─ Bìa BA & Mục B [HC] -> ONLY P478 + Mục B (P116) + "Gán ký Tờ bìa BA + Mục B" │
│   └─ 4-Form Card (UI = f(activeDischargeMode), 0 API calls on toggle):            │
│       ├─ mode = "ra_vien":      4 tờ Ra viện (P036|P060|P1324|P025)               │
│       │                         + "Gán kí 4 tờ ra viện" (Speed Dial synced)       │
│       └─ mode = "chuyen_tuyen": 4 tờ Chuyển tuyến (P036|P060|P1324|P054)          │
│                                 + "Gán kí 4 tờ chuyển tuyến" (Speed Dial synced)  │
│                                                                                   │
│  Tab 2: Làm Hội chẩn                                                              │
│   ├─ 1. Biên bản Hội chẩn ("Điền thông tin Hội chẩn")                             │
│   ├─ 2. Mục A [HC] (P123) -> badge ("Thiếu Mục A [HC]"/"Đã ký") + "Mở Mục A [HC]" │
│   │      • Popup: uses cached mucA from Tab 1, or auto-checks on Tab 2 switch      │
│   │      • Widget: zero-mount-traffic; updates on Tab 2 "Kiểm tra" or Tab 1 sync  │
│   └─ 3. Trích biên bản hội chẩn (P205)                                            │
└───────────────────────────────┬───────────────────────────────────────────────────┘
                                │ chrome.runtime.sendMessage (hisOrigin scoped)
                                ▼
┌───────────────────────────────────────────────────────────────────────────────────┐
│ MV3 Service Worker (his-api-service.js + referral-service.js + cover-sheet-svc)  │
│  • GET_REFERRAL_STATUS -> 1 parallel RTT returns forms{P036,P060,P1324,P054,P025} │
│  • SIGN_DISCHARGE_FOUR_FORMS -> signDischargeFourForms (shared table-driven engine)│
│     - Pre-flight dsQuyenKyId=3 (JWT nhanVienId)                                   │
│     - Sequential: P036 -> all unsigned P060 -> P1324 -> all unsigned P025         │
│     - Missing P036/P060/P1324/P025 -> skippedMissingForms (non-blocking)          │
│     - Post-check phieu-in?maManHinh=001&maViTri=00101                             │
│  • SIGN_REFERRAL_FOUR_FORMS -> signReferralFourForms (existing KCV 2202 P054 flow)│
│  • GET_COVER_SHEET_STATUS -> returns read-only mucA (P123) for Tab 2 caching      │
└───────────────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Coding Best Practices Applied

1. **Table-Driven Strategy Registry (`constants.js` + `referral-domain.js` + `referral-service.js`):** Define `DISCHARGE_FOUR_FORM_SPECS`, `REFERRAL_FOUR_FORM_SPECS`, and `FOUR_FORM_SPECS_BY_MODE` plus URL/permission/settings strategy lookups instead of duplicating the 4-step sequential signing, error formatting, `areCompletedFormsVerified` (`spec.multiItem`), and post-check pipeline across `RA_VIEN` and `CHUYEN_TUYEN`.
2. **Pure Declarative View-Models (`UI = f(state)`):** Keep `computeCoverSheetDisplay`, `computeMucADisplay` (with `loading`/`error` decoupled from Tab 1 signing `busy`), and `computeFourFormsDisplay` (with backwards-compatible `computeReferralFourFormsDisplay`) 100% pure in `src/shared/` (`0` DOM/`chrome.*` references, including in regex-scanned strings), guaranteeing exact UI parity between Shadow DOM and Popup.
3. **Stateless MV3 Service Worker + Single-Flight Mutex:** Persist zero workflow state in global memory; deduplicate concurrent signing requests via `referralInFlightMap` keyed by `${apiOrigin}::${patientId}`.
4. **Explicit `[hidden]` CSS Precedence & Multi-Mode State Guard:** In both `popup.css` and `WIDGET_STYLES`, enforce `display: none` for `.badge[hidden]`, `.referral-p054-badge[hidden]`, `.referral-p025-badge[hidden]`, `.referral-action-btn[hidden]`, `.discharge-action-btn[hidden]`, `.fab-referral-btn[hidden]`, and `.fab-discharge-btn[hidden]`, keep Speed Dial roving `tabindex` synced to visible items, and preserve cached `P054` pre-print/referral metadata when `SIGN_DISCHARGE_FOUR_FORMS` updates state.
5. **Offline Capture-Replay Verification:** Anonymize `ganki-donthuoc/` (`566701`) into repository-local JSON fixtures under `extension/test/fixtures/don-thuoc-566701/` for deterministic `node:test` execution with zero external dependencies.

---

## 4. Phased Delivery Roadmap

| Phase | Name | Status | Single Verification Test |
|---|---|---|---|
| 01 | [Shared Mode-Driven Domain (`P025`), Mục A View-Model & Dual-Mode Form Spec](./phase-01-mode-domain-and-view-models.md) | ✅ Completed | `extension/test/v53-phase-01-mode-domain-and-view-models.test.mjs` |
| 02 | [Background `P025` Prescription Signing & Mode-Parameterized 4-Form Pipeline](./phase-02-discharge-four-form-background-service.md) | ✅ Completed | `extension/test/v53-phase-02-discharge-four-form-background-service.test.mjs` |
| 03 | [Move Mục A [HC] to Tab 2 & Dynamic Mode-Driven UI (Popup, Floating Widget, Content Main)](./phase-03-muc-a-tab2-and-dynamic-mode-ui.md) | ✅ Completed | `extension/test/v53-phase-03-muc-a-tab2-and-dynamic-mode-ui.test.mjs` |
| 04 | [Anonymized `ganki-donthuoc` Fixtures, Legacy Alignment, E2E Verification & QA Checklist](./phase-04-fixtures-legacy-alignment-and-e2e.md) | ✅ Completed | `extension/test/v53-phase-04-e2e-verification.test.mjs` |

---

## 5. Global Cross-Phase Constraints & Verification Protocol

- **Zero Behavioral Regression on Core Flows:** Preserve 14-field Discharge/Referral autofill (`11:00:00`), `P478` + `P116` signing, `P054` KCV `2202` referral signing, 2-phase Hội chẩn autofill (`0` `Lưu [F4]` clicks), `P205` signing, and read-only `P123` (`0` `/nb-benh-an-muc-a` or `P123` `POST /trinh-ky` calls).
- **Least-Privilege `manifest.json` & Shared Purity:** Do not add permissions to `manifest.json`; keep `src/shared/*` (except `discharge-settings.js`) free of `window`, `document`, and `chrome.*`.
- **DOM Security & Zero-Mount-Traffic:** Render all dynamic HIS text strictly via `.textContent`; perform `0` HIS API calls on page mount, widget mount, Speed Dial toggle, or `Ra viện ↔ Chuyển tuyến` mode toggle.
- **Strict 1-Test-Per-Phase Rule:** Each phase creates **exactly one** comprehensive file-based `.test.mjs` test file. Do **not** run full-suite `npm test` during Phases 01–03; run **only** that phase's single test file via `node --test --import ./extension/test/setup.mjs <testfile>` and stop for review. Full suite reconciliation happens in Phase 04.

---

## Quick Commands
- Start Phase 01: `/code phase-01`
- Check progress: `/next`
- Save context: `/save-brain`
