# Plan: v5.1 — 4-Form Referral Signing (`P036`, `P060`, `P1324`, `P054`) & Extension-Wide UI/UX Optimization

**Created:** 2026-12-02  
**Source Brief:** [docs/BRIEF-four-form-referral-signing-ui-ux.md](../../docs/BRIEF-four-form-referral-signing-ui-ux.md)  
**Verified Capture Source:** `Ki-4-to/` (88 requests, patient `587722`)  
**Status:** ✅ Completed (All 4 Phases Implemented & Verified)  
**Target Directory:** `extension/` (Chrome Extension Manifest V3, zero external npm runtime dependencies, native ES Modules)  

---

## 1. Executive Summary & User Requirements Mapping

This plan upgrades `VietDuc-extension-main` from v5.0 to v5.1 across four self-contained English phases, replacing single-form `P054` creation-and-signing with a sequential 4-form referral signing workflow (`P036`, `P060`, `P1324`, `P054`), removing obsolete UI controls, and unifying UI/UX across Popup, Floating Widget, and Speed Dial:

| # | User Requirement | Target Phases | Key Concrete Decision |
|---|---|---|---|
| 1 | 1-click sequential signing of 4 referral forms (`P036` → `P060` → `P1324` → `P054`) | Phase 01, 02, 03, 04 | Replace `"Tạo & Ký Giấy chuyển tuyến"` with `"Gán kí 4 tờ chuyển tuyến"` across Popup, Floating Widget, and Speed Dial (`.fab-referral-btn`); execute sequentially via `SIGN_REFERRAL_FOUR_FORMS`. |
| 2 | Split signer attribution & Option A permission checks | Phase 01, 02, 04 | Group 1 (`P036`, `P060`, `P1324`) signs Cap 1 (`trinhKyVaiTroId: null`) with logged-in JWT `nhanVienId` and checks `dsQuyenKyId=3` before Group 1; Group 2 (`P054`) signs with `settings.hospitalDirectorCode` (*Thủ trưởng đơn vị\**) and checks `dsQuyenKyId=2202` (`KCV`) right before `P054`. |
| 3 | Sign `P054` only if already created on HIS (never auto-create) | Phase 02, 04 | Remove `POST /api/his/v1/nb-chuyen-vien` auto-creation; when `P054` is missing, Group 1 (`P036`, `P060`, `P1324`) still signs cleanly and execution halts at `P054` with an explicit error below the button. |
| 4 | Missing vs fail-fast error semantics | Phase 01, 02, 03, 04 | Empty `dsSoPhieu` for `P036`/`P060`/`P1324` displays grey `"Không có"` and skips silently; any real error (missing permission `3`/`2202`, network/timeout, HIS `code !== 0`, invalid `baoCaoDaInId`, or uncreated `P054`) stops immediately, runs best-effort `phieu-in` post-check, and displays structured error details below `"Gán kí 4 tờ chuyển tuyến"`. |
| 5 | Multi-surgery `P060` & strict 4/4 lock rule | Phase 01, 02, 03, 04 | Sign ALL unsigned entries in `P060.dsSoPhieu`; render partial count e.g. `"P060: 1/2 đã ký"`; disable/lock `"Gán kí 4 tờ chuyển tuyến"` (`"Đã gán ký"`) strictly ONLY when all 4/4 forms exist and are signed (`allFourSigned === true`). |
| 6 | 4 sub-badges UI matching `P478 + Mục B` & zero-mount-traffic | Phase 01, 03, 04 | Render `P036`, `P060`, `P1324`, `P054` sub-badges in a 2×2 grid; keep `"Kiểm tra"` on Floating Widget (zero API traffic on mount) and auto-check on Popup open. |
| 7 | Remove `"Lấy thông tin PT"`, `"Mở trang HIS"`, & surgery preview; polish extension-wide UI/UX | Phase 03, 04 | Remove `#fetch-btn`, `#open-his-btn`, `#result-section`, and Widget P114 preview; keep silent `GET_LATEST_SURGERY` inside `"Điền thông tin ra viện"`; mount Discharge Autofill immediately on Widget Tab 1; rename `.fab-btn` from `"PT mới nhất"` to `"Ra viện / Chuyển tuyến"`; unify CSS design tokens and add `"Đã copy!"` feedback on Popup. |

---

## 2. Target Architecture Overview

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Active HIS Browser Tabs (Dual-Origin):                                       │
│   • http://10.212.1.100:2320/*   (API → http://10.212.1.100:2301/api/...)   │
│   • https://his.vdug.org/*       (API → https://his.vdug.org/api/...)        │
└───────────────┬──────────────────────────────────────────┬───────────────────┘
                │ content-main.js + spa-router.js          │ chrome.webRequest
                │ (routeType, patientId, consultationId,   │ .onSendHeaders
                │  webOrigin, apiOrigin)                   ▼
                │                                  ┌───────────────────────────┐
                │                                  │ Background Service Worker │
                ▼                                  │ • his-api-service.js      │
┌────────────────────────────────────┐             │   - per-origin JWT store  │
│ Floating Widget (Shadow DOM)       │◄─messages──►│   - origin router/auth    │
│ • Speed Dial:                      │             │ • referral-service.js     │
│   - "Ra viện / Chuyển tuyến"       │             │   - getReferralStatus (4) │
│   - "Gán kí 4 tờ chuyển tuyến"     │             │   - signReferralFourForms │
│   - "Gán ký Tờ bìa"                │             │     (fail-fast sequential)│
│   - "Làm Hội chẩn"                 │             │ • cover-sheet-service.js  │
│ • Tab 1 (4 streamlined cards):     │             │ • consultation-service.js │
│   1. Địa chỉ BN (1-click Copy)     │             └─────────────┬─────────────┘
│   2. Điền thông tin ra viện        │                           │ imports
│      (immediate mount; silent P114)│                           ▼
│   3. Tờ bìa BA (P478) & Mục B      │             ┌───────────────────────────┐
│   4. 4 tờ Chuyển tuyến (2×2 badges)│             │ Pure Domain Layer         │
│ • Tab 2: Làm Hội chẩn              │             │ (extension/src/shared/)   │
└────────────────────────────────────┘             │ • constants.js            │
                ▲                                  │   - REFERRAL_FOUR_FORM_   │
                │ shared pure view-model           │     SPECS (table-driven)  │
                ▼                                  │ • referral-domain.js      │
┌────────────────────────────────────┐             │   - selectFourReferral    │
│ Popup (popup.html/css/js)          │◄───────────►│     Forms / Statuses      │
│ • Header + Origin Chip + Settings  │             │   - computeReferralFour   │
│ • Tab 1: same 4 cards (no fetch/   │             │     FormsDisplay          │
│   open-HIS/PT preview; auto-check) │             │ • cover-sheet-domain.js   │
│ • Tab 2: Làm Hội chẩn              │             │ • discharge-domain.js     │
└────────────────────────────────────┘             │ • consultation-domain.js  │
                                                   └───────────────────────────┘
```

---

## 3. Verified `Ki-4-to/` HTTP Contracts

1. **4-Form Discovery & Post-Check (`phieu-in`):**
   - `GET {apiOrigin}/api/his/v1/nb-dot-dieu-tri/phieu-in/{nbDotDieuTriId}?maManHinh=001&maViTri=00101`
   - Returns all inpatient medical record print groups (`66` groups in capture), including `P036`, `P060`, `P1324`, and `P054`.
2. **Existing Referral Lookup (`P054` existence & `chuyenVienId`):**
   - `GET {apiOrigin}/api/his/v1/nb-chuyen-vien?nbDotDieuTriId={nbDotDieuTriId}` (never `POST` to create).
3. **Permission Catalogs (Option A Split Check):**
   - Group 1 (`P036`, `P060`, `P1324`) checked before Group 1 writes: `GET {apiOrigin}/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=3` → match `jwt.nhanVienId`.
   - Group 2 (`P054`) checked immediately before `P054` writes: `GET {apiOrigin}/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=2202` → match `settings.hospitalDirectorCode`.
4. **Per-Form Print Render Endpoints (`baoCaoDaInId`):**
   - **`P036`** (`EMR_BA070`, `baoCaoId: 128`): `GET {apiOrigin}/api/his/v1/nb-dot-dieu-tri/phieu-ra-vien/{nbDotDieuTriId}` → **Object** `data.id`.
   - **`P060`** (`giay_chung_nhan_phau_thuat`, `baoCaoId: 130`): `GET {apiOrigin}/api/his/v1/nb-dv-cdha-tdcn-pt-tt/pt-tt/giay-chung-nhan-pt-tt?nbDotDieuTriId={nbDotDieuTriId}&soPhieu={soPhieu}` → **Array** `data[0].id` (executed for every unsigned `soPhieu` in `P060.dsSoPhieu`).
   - **`P1324`** (`EMR_BA125`, `baoCaoId: 53`): `GET {apiOrigin}/api/his/v1/nb-dot-dieu-tri/phieu-hen-kham/{nbDotDieuTriId}` → **Object** `data.id`.
   - **`P054`** (`EMR_BA072`, `baoCaoId: 7`): `GET {apiOrigin}/api/his/v1/nb-chuyen-vien/phieu-chuyen-vien/{chuyenVienId}` → **Object** `data.id`.
5. **Unified Level-1 Sign Endpoint (All 4 Forms):**
   - `POST {apiOrigin}/api/his/v1/nv-lich-su-ky/trinh-ky`
   - Headers: `Content-Type: application/json`, `uri: {webOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{nbDotDieuTriId}`
   - Body: `{ "baoCaoDaInId": <number>, "trinhKyVaiTroId": null, "nguoiKyId": <number> }` (Cap 1 only, even when `soCapKy === 2`).

---

## 4. Coding Best Practices Applied

1. **Table-Driven Descriptor Registry (`REFERRAL_FOUR_FORM_SPECS`):** Define all 4 forms in a single frozen specification array (`formCode`, `reportCode`, `reportId`, `signerGroup`, `permissionId`, `multiItem`, `responseShape`, `required`) instead of duplicating 4 conditional handlers.
2. **Sequential Fail-Fast Pipeline with Per-Form Aggregation:** Execute sequentially (`for ... of`) to avoid backend HIS patient-lock races; normalize every step through `requestHisApi` (text-before-JSON parsing, empty `200 OK` support, `code !== 0` handling), halt immediately on any real error, run best-effort `phieu-in` refresh, and return `{ failedForm, failedSoPhieu, completedForms, skippedMissingForms }`.
3. **Shared Pure View-Model / State Reducer (`computeReferralFourFormsDisplay`):** Drive both Shadow DOM Floating Widget and Popup UI from one deterministic pure function in `extension/src/shared/referral-domain.js` so 4 sub-badges, 4/4 lock state, and error banners cannot drift apart.
4. **Stateless MV3 Service Worker & Single-Flight Lock:** Store zero workflow state in global service worker variables; deduplicate concurrent clicks per `${apiOrigin}::${patientId}` via `inFlightMap` cleaned in `finally`.
5. **CSS Design Tokens, Shadow DOM Isolation & Safe Dead-Code Pruning:** Unify semantic tokens (`--his-*`) across `popup.css` and `floating-widget.js` Shadow DOM (`mode: "open"`, `all: initial`, `.textContent` only); prune `#fetch-btn`, `#open-his-btn`, `#result-section`, and `POST /nb-chuyen-vien` cleanly while preserving silent `GET_LATEST_SURGERY` inside `"Điền thông tin ra viện"`.
6. **Dependency Injection & Offline HTTP Replay Tests:** Keep `shared/` pure and inject `{ fetchImpl, storage, settingsStorage, inFlightMap }` into background services for deterministic `node:test` replay using self-contained fixtures derived from `Ki-4-to/`.

---

## 5. Phased Delivery Roadmap

| Phase | Name | Status | Single Verification Test |
|---|---|---|---|
| 01 | [4-Form Constants, Pure Domain Selectors & Shared UI View-Model](./phase-01-four-form-domain-and-view-model.md) | ✅ Completed | `extension/test/v51-phase-01-four-form-domain.test.mjs` |
| 02 | [Sequential Fail-Fast 4-Form Background Signing Service](./phase-02-four-form-background-signing-service.md) | ✅ Completed | `extension/test/v51-phase-02-four-form-background-service.test.mjs` |
| 03 | [Extension-Wide UI/UX Optimization, Obsolete Button Removal & 4-Badge Signing UI](./phase-03-ui-ux-cleanup-and-four-form-ui.md) | ✅ Completed | `extension/test/v51-phase-03-ui-ux-and-four-form-ui.test.mjs` |
| 04 | [Captured-Fixture E2E Replay, Legacy Regression Alignment, Security Audit & Live QA Checklist](./phase-04-e2e-replay-regression-alignment-and-qa.md) | ✅ Completed | `extension/test/v51-phase-04-e2e-verification.test.mjs` |

---

## 6. Global Cross-Phase Constraints & Verification Protocol

- **Zero External Runtime Dependencies:** Native ES Modules (`"type": "module"`) only; no bundler or runtime npm packages.
- **Flat Directory Modules for WAR:** All shared/content runtime files remain directly under `extension/src/shared/*.js` and `extension/src/content/*.js` matching `manifest.json` `web_accessible_resources`.
- **Purity of Domain Layer:** Modules in `extension/src/shared/` (except `discharge-settings.js`) must never access `window`, `document`, or `chrome.*`.
- **DOM Safety & Zero-Mount-Traffic:** Render all dynamic HIS text strictly via `.textContent` (never unescaped `.innerHTML`); Floating Widget mount, `.fab-launcher-btn` expand, and `.fab-btn` (`"Ra viện / Chuyển tuyến"`) clicks must emit zero background API requests.
- **Strict 1-Test-Per-Phase Rule:** Each phase defines **exactly one** comprehensive file-based `.test.mjs` test file. Do **not** create or run more than one test file per phase. After completing each phase, execute **only that single test file** via `node --test --import ./extension/test/setup.mjs <testfile>` and stop for user review.
