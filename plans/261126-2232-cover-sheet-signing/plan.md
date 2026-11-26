# Implementation Plan: Cover Sheet Signing Automation (v3.0)

**Created:** 2026-11-26  
**Source Brief:** [docs/BRIEF-cover-sheet-signing.md](../../docs/BRIEF-cover-sheet-signing.md)  
**Target Environment:** Chrome Extension Manifest V3 (`http://10.212.1.100:2320/*` SPA & `http://10.212.1.100:2301/api/*`)  
**Captured Reference Flows:** `Flows/Click to bia benh an/` and `Flows/Gan-ki-to-bia-BA/`

## Architectural Principles

1. **Zero-Build ES Module & Pure Domain Separation:** Keep JWT decoding (`src/shared/jwt-decoder.js`) and cover-sheet payload transformations (`src/shared/cover-sheet-domain.js`) pure and flat under `extension/src/shared/` (matching `manifest.json` `web_accessible_resources` glob `src/shared/*.js` without adding any new permissions).
2. **Direct MV3 Service Worker API Orchestration with Strict Idempotency:** Perform cover-sheet signing directly from the Background Service Worker (`GET phieu-in` → `GET nb-benh-an-to-bia` → conditional ICD fill → `PUT nb-benh-an-to-bia` → `POST nv-lich-su-ky/trinh-ky` → post-check `GET phieu-in`), protected by 2-layer server-state idempotency (`phieu-in` + `nb-benh-an-to-bia.lichSuKy`), per-patient in-flight promise deduplication, `AbortController` timeouts, safe empty-`200 OK` text-before-JSON response parsing, and HIS business-code (`code !== 0`) checking.
3. **Token Isolation & Logged-In Signer Identity:** Keep raw Bearer tokens exclusively in `chrome.storage.session` inside the Service Worker. Decode non-sensitive signer metadata (`nhanVienId`, `userName`, `fullName`, `displayLabel`, `exp`) using standard Base64URL + `Uint8Array` + `TextDecoder` (never deprecated `escape()`). Never expose raw tokens to content scripts.
4. **1-Click Unified UX with Zero Regressions:** Expose 1-click **"Gán ký Tờ bìa BA"** and **"Mở Tờ bìa BA"** controls consistently in both the Shadow DOM Floating Widget and Toolbar Popup without altering existing `phase-01..04` or `discharge-phase-01..04` DOM selectors, message counts (`sendCount`), or storage contracts.

## Phases

| Phase | File | Focus | Comprehensive Test File |
| :--- | :--- | :--- | :--- |
| 01 | [phase-01-jwt-and-cover-sheet-domain.md](./phase-01-jwt-and-cover-sheet-domain.md) | Shared constants, UTF-8 Base64URL JWT signer decoder, `P478`/`EMR_BA001.1` form selection, idempotent status parsing, conditional pre/post-op ICD fill, `PUT` & flattened `trinh-ky` payload builders | `extension/test/cover-sheet-phase-01-domain.test.mjs` |
| 02 | [phase-02-background-cover-sheet-signing-service.md](./phase-02-background-cover-sheet-signing-service.md) | Background Service Worker direct API orchestration (`cover-sheet-service.js`), empty `200 OK` safe fetch helper, 2-layer idempotency, per-patient in-flight lock, `GET_COVER_SHEET_STATUS` / `ASSIGN_COVER_SHEET_SIGNER` / enriched `GET_AUTH_STATUS` messaging | `extension/test/cover-sheet-phase-02-background-service.test.mjs` |
| 03 | [phase-03-floating-widget-and-popup-cover-sheet-ui.md](./phase-03-floating-widget-and-popup-cover-sheet-ui.md) | Unified 1-click Floating Widget (`.fab-cover-btn` + persistent `.cover-sheet-section`) & Toolbar Popup (`#cover-sheet-section`) UI, signer & status display, `"Mở Tờ bìa BA"` editor tab link, SPA reset & invalidated-context handling | `extension/test/cover-sheet-phase-03-ui-and-popup.test.mjs` |
| 04 | [phase-04-e2e-cover-sheet-verification-and-hardening.md](./phase-04-e2e-cover-sheet-verification-and-hardening.md) | Full real-fixture E2E replay (`Flows/Click to bia benh an` + `Flows/Gan-ki-to-bia-BA`), edge-case hardening, manifest/resource audit, manual live-HIS XML parity checklist | `extension/test/cover-sheet-phase-04-e2e-verification.test.mjs` |
