# Plan: v5.5 — Minimalist Header (Top Address, Exception-Only Auth Banner) & Inline P205 Sign Action

**Created:** 2026-12-03  
**Source Brief:** [docs/BRIEF-v55-top-address-auth-banner-and-inline-p205-sign.md](../../docs/BRIEF-v55-top-address-auth-banner-and-inline-p205-sign.md)  
**Verified Capture Trace:** `gan-ki-trich-bien-ban-HC/` (19 requests, patient `597314`, consultation `135169`, `P205` / `trich_bien_ban` / `baoCaoId: 41`)  
**Status:** ✅ Completed  
**Target Directory:** `extension/` (Chrome Extension Manifest V3, native ES Modules, zero external npm runtime dependencies)

---

## 1. Executive Summary & Requirement Mapping

This plan delivers the `v5.5` UX streamlining and Consultation Extract (`P205`) signing improvements across three tightly scoped phases:

| # | User Requirement | Target Phases | Concrete Implementation Decision |
|---|---|---|---|
| R1 | Remove "Phiên HIS" and "Mã đợt điều trị:" from the Popup UI | Phase 02, 03 | Remove `<section class="status-section">` (`#auth-status`, `#patient-id`) from `popup.html`, prune `.status-section`/`.status-row`/`.patient-id` from `popup.css`, and delete dead `authStatusEl`/`patientIdEl` DOM updates from `popup.js` while retaining internal `hasAuthToken` / `activePatientId` / `activeConsultationId` state. |
| R2 | Show a compact top warning banner ONLY when auth is missing or disconnected (hidden by default) | Phase 02, 03 | Add `<div id="auth-error-banner" class="auth-error-banner" role="alert" hidden>` in `popup.html` and matching `div.auth-error-banner` (`role="alert"`, `hidden = true`) in `floating-widget.js` with explicit `.auth-error-banner[hidden] { display: none; }` rules. Surface `NO_TOKEN` / `UNAUTHORIZED` errors from `popup.js` and `content-main.js`; hide automatically whenever auth is valid. |
| R3 | Move "Địa chỉ bệnh nhân" + Copy button above the 2-tab bar in both Popup and Floating Widget | Phase 02, 03 | Reparent `#patient-address-section` / `.patient-address-section` out of `#panel-discharge` / `panelDischarge` to directly above `role="tablist"` (`authErrorBanner` -> `patientAddressSection` -> `tabList` -> tab panels) in both `popup.html` and `floating-widget.js` so patient address remains visible across both Tab 1 and Tab 2. |
| R4 | Place an always-visible inline `Gán ký` button on the same header row as "Trích biên bản hội chẩn (P205)" in Tab 2, allowing 1-click signing without waiting for `Kiểm tra` | Phase 01, 02, 03 | Refactor `computeConsultationExtractDisplay()` in `ui-helpers.js` so `canSign` is `true` when unchecked, unsigned, or in a recoverable error state (and `false` when `loading`, `busy`, confirmed `hasConsultations === false`, or `allSigned`), with compact `buttonText` (`"Gán ký"` / `"Đang ký..."`) and descriptive `buttonTitle`. Move `#consult-extract-sign-btn` / `.consult-extract-sign-btn` into the P205 header row alongside `[Badge]` and `[Kiểm tra]` in both Popup and Floating Widget; remove `hidden = !display.canSign` and lift the pre-check click gate. |
| R5 | Match the captured `gan-ki-trich-bien-ban-HC/` P205 signing flow reliably on `/bien-ban-hoi-chan/chi-tiet/{id}` routes | Phase 01, 03 | Enhance `getConsultationExtractStatus()` in `consultation-service.js` to check `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{patientId}?maManHinh=023&maViTri=02301&chiDinhTuDichVuId={consultationId}` directly first whenever an explicit `consultationId` is supplied (1 RTT, immune to `dsTrangThaiHoiChan=0,150` list filtering), falling back to the hybrid list scan only when no explicit `consultationId` is provided or when P205 is absent on that record. Keep idempotent pre-check + `defaultInFlightMap` lock in `signConsultationExtract()`. |

---

## 2. Target Architecture

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Shared View-Model & Background Consultation Service                          │
│  • extension/src/shared/ui-helpers.js (100% pure):                           │
│      - computeConsultationExtractDisplay(state) -> {                         │
│          showSignButton: true, canSign, busy,                                │
│          badgeText, badgeTone, infoText, buttonText, buttonTitle             │
│        }                                                                     │
│  • extension/src/background/consultation-service.js:                         │
│      - getConsultationExtractStatus({ nbDotDieuTriId, consultationId }):     │
│          if explicit consultationId -> direct GET phieu-in (1 RTT)           │
│          else -> existing hybrid 1-first + parallel tail scan                │
│      - signConsultationExtract(): idempotent pre-check ->                    │
│          GET trich-bien-ban -> POST trinh-ky -> post-check phieu-in          │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │
        ┌───────────────────────┴───────────────────────┐
        ▼                                               ▼
┌─────────────────────────────────────┐ ┌──────────────────────────────────────┐
│ Extension Popup                     │ │ Shadow DOM Floating Widget           │
│ (popup.html / popup.css / popup.js) │ │ (floating-widget.js + content-main)  │
│  #main-view:                        │ │  .card:                              │
│   1. #auth-error-banner [hidden]    │ │   1. .card-header (sticky)           │
│   2. #patient-address-section       │ │   2. .auth-error-banner [hidden]     │
│   3. .tab-list (2 tabs)             │ │   3. .patient-address-section        │
│   4. #panel-discharge               │ │   4. .tab-list (2 tabs)              │
│   5. #panel-consultation            │ │   5. #panel-discharge                │
│      └─ P205 header row:            │ │   6. #panel-consultation             │
│         Title | Badge | Kiểm tra |  │ │      └─ P205 header row:             │
│         [Gán ký] (always visible)   │ │         Title | Badge | Kiểm tra |   │
│                                     │ │         [Gán ký] (always visible)    │
└─────────────────────────────────────┘ └──────────────────────────────────────┘
```

---

## 3. Coding Best Practices Applied

1. **Exception-Only Alert Banner (`role="alert"` + HTML `hidden`):** Keep `#auth-error-banner` / `.auth-error-banner` permanently mounted with `role="alert"` and `hidden` (plus explicit `.auth-error-banner[hidden] { display: none; }` so Flexbox `display: flex` never overrides UA `[hidden]`). Never use `aria-hidden="true"` on the alert container; mark decorative icons `aria-hidden="true"` and update text strictly via `.textContent`.
2. **Signal-to-Noise & Stable Top Context:** Removing routine "Phiên HIS" / "Mã đợt điều trị:" metadata reduces visual noise in narrow `350-380px` extension panels, while placing `Địa chỉ bệnh nhân` + `Copy` above `role="tablist"` keeps high-frequency patient context accessible across both tabs without extra clicks.
3. **Always-Visible Inline Header Actions & Logical DOM Order:** Keep the P205 `Gán ký` control as a native `<button>` inside the header action group in logical reading/Tab order (`Title -> Badge -> Kiểm tra -> Gán ký`), with `flex-wrap: wrap`, WCAG AA contrast, `focus-visible` outline rings, and informative `title`/`aria-label` tooltips instead of disappearing via `hidden`.
4. **MV3 Ephemeral-Safe Idempotent Signing & Direct Lookup:** Prefer direct `chiDinhTuDichVuId={consultationId}` lookup in `getConsultationExtractStatus()` to eliminate `dsTrangThaiHoiChan` blind spots and save 1 RTT on consultation detail pages. Rely on `signConsultationExtract()`'s per-(origin, entity) in-flight lock and server-side `phieu-in` pre-check so 1-click signing before `Kiểm tra` is safe against double-submission and already-signed records.
5. **Pure View-Model Separation & Zero PII in Repo:** Keep `ui-helpers.js` 100% pure (zero DOM / `chrome.*` references). Scrub all JWT tokens, real clinician names, and internal hostnames when constructing anonymized replay fixtures from `gan-ki-trich-bien-ban-HC/`.

---

## 4. Phased Delivery Roadmap

| Phase | Name | Status | Single Verification Test |
|---|---|---|---|
| 01 | [Direct P205 Consultation Lookup & Always-Visible Inline View-Model](./phase-01-p205-direct-lookup-and-inline-viewmodel.md) | ✅ Completed | `extension/test/v55-phase-01-p205-direct-lookup-and-viewmodel.test.mjs` |
| 02 | [Minimalist Header (Top Address, Auth Error Banner) & Inline P205 UI](./phase-02-header-address-auth-banner-and-inline-p205-ui.md) | ✅ Completed | `extension/test/v55-phase-02-header-address-and-inline-p205-ui.test.mjs` |
| 03 | [Anonymized P205 Fixtures, Legacy Reconciliation, E2E Audit & QA Checklist](./phase-03-fixtures-reconciliation-e2e-and-qa.md) | ✅ Completed | `extension/test/v55-phase-03-e2e-and-static-audit.test.mjs` |

---

## 5. Global Cross-Phase Constraints

- **Zero New Manifest Permissions & Zero External Dependencies:** `extension/manifest.json` remains untouched; pure native ES Modules only.
- **Zero Mount Traffic Invariant:** Floating Widget mount and tab initialization must continue to trigger `0` HIS API calls until user interaction or explicit consultation route hydration.
- **No Regression on v5.0–v5.4 Features:** Preserve `Ra viện ↔ Chuyển tuyến` 4-form signing (`P036`, `P060`, `P1324`, `P025`, `P054`), `P478 + P116` cover sheet signing, `Mục A [HC]` (`P123`) in Tab 2, Consultation 2-phase autofill (never auto-saving), Speed Dial, and `v5.4` collapsible 5-code legend + tooltips.
- **Strict 1-Test-Per-Phase Rule:** Phases 01 and 02 run only their dedicated phase test file. Phase 03 runs its E2E/static audit test file and reconciles the entire `npm --prefix extension test` suite to 100% pass rate with 0 failures and 0 skipped tests.
