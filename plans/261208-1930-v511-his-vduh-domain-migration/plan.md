# Plan: v5.11 — External HIS Domain Migration (`https://his.vdug.org` → `https://his.vduh.org`)

**Created:** 2026-12-08  
**Base Version:** `v5.10` (`plans/261207-1935-v510-performance-hardening/`)  
**Approved Brief:** `docs/BRIEF-v511-his-vduh-domain-migration.md`  
**Status:** ✅ Completed  
**Target Directory:** `extension/` (Chrome Extension MV3, pure ESM source + `esbuild` production bundle at `extension/dist/`)

---

## 1. Executive Summary & Confirmed Decisions

The production external HIS portal runs at **`https://his.vduh.org`**, whereas the extension codebase since `v5.0` mistakenly configured `https://his.vdug.org` across the MV3 manifest, shared origin constants, JSDoc comments, 34 test suites, and 12 manual verification checklists. Because `https://his.vduh.org` is missing from `manifest.json` and `HIS_ORIGIN_PAIRS`, Chrome does not inject the headless content bridge, `chrome.webRequest` does not capture Bearer tokens on external HIS traffic, and the Toolbar Popup rejects the origin.

Confirmed decisions from `/brainstorm` (`docs/BRIEF-v511-his-vduh-domain-migration.md`):
- **D1 (Full Replacement, Least Privilege):** Completely replace `https://his.vdug.org` with `https://his.vduh.org`. Do **not** retain `https://his.vdug.org` in `manifest.json` or `HIS_ORIGIN_PAIRS` so `host_permissions` remains minimal and typoed identifiers are eliminated.
- **D2 (Same-Origin External API):** Configure `https://his.vduh.org` with `webOrigin: "https://his.vduh.org"` and `apiOrigin: "https://his.vduh.org"` (`https://his.vduh.org/api/*`). Keep the hospital LAN pair untouched (`http://10.212.1.100:2320` → `http://10.212.1.100:2301`).
- **D3 (Clean Symbol & Suite Migration):** Rename `HIS_VDUG_ORIGIN` → `HIS_VDUH_ORIGIN` and origin pair `id: "vdug"` → `id: "vduh"`, reconcile all 34 existing test files and 12 active checklists under `docs/CHECKLIST-*.md` (leaving historical `docs/BRIEF-*.md` and `docs/reports/*.md` unchanged), rebuild `extension/dist/`, and verify the full test suite (`317` existing + `3` new v5.11 phase test files).

---

## 2. Architectural Impact

Runtime impact is compact and clean because origin routing, `webRequest` URL filters, token/catalog/pre-op session storage scoping, sender authorization, URL parsing, and `formatOriginHostLabel()` (which reads `new URL(webOrigin).hostname`) all derive dynamically from `HIS_ORIGIN_PAIRS` in `extension/src/shared/constants.js` and `extension/manifest.json`.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ HIS Origin Pairs (extension/src/shared/constants.js & extension/manifest.json│
├──────────────────────────────────────────────────────────────────────────────┤
│  1) id: "lan"  -> webOrigin: "http://10.212.1.100:2320"                     │
│                   apiOrigin: "http://10.212.1.100:2301"                     │
│  2) id: "vduh" -> webOrigin: "https://his.vduh.org"                          │
│                   apiOrigin: "https://his.vduh.org"                          │
└──────────────┬────────────────────────┬────────────────────────┬─────────────┘
               │                        │                        │
               ▼                        ▼                        ▼
   ┌───────────────────┐   ┌─────────────────────────┐   ┌────────────────────┐
   │ service-worker.js │   │   url-parser.js /       │   │   popup.js /       │
   │ & his-api-service │   │   content-main.js /     │   │   ui-helpers.js    │
   │ • webRequest XHR  │   │   clipboard.js          │   │ • Origin chip:     │
   │   */api/* filters │   │ • parseHisRoute()       │   │   "his.vduh.org"   │
   │ • Isolated tokens │   │ • HTTPS clipboard API   │   │ • Shared local     │
   │   & 2-tier caches │   │   on isSecureContext    │   │   clinician prefs  │
   └─────────┬─────────┘   └────────────┬────────────┘   └─────────┬──────────┘
             └──────────────────────────┼──────────────────────────┘
                                        ▼
                       npm --prefix extension run build
                                        ▼
                 extension/dist/ (MV3 esbuild Production Bundle)
```

---

## 3. Phased Delivery Roadmap

| Phase | Name | Status | Phase File | Single Verification Test |
|---|---|---|---|---|
| 01 | Runtime Manifest, Constants & Origin Core Migration | ✅ Completed | [phase-01-manifest-constants-and-origin-core.md](./phase-01-manifest-constants-and-origin-core.md) | `extension/test/v511-phase-01-vduh-origin-core.test.mjs` |
| 02 | Legacy Test Suite & Manual Checklist Reconciliation | ✅ Completed | [phase-02-legacy-test-and-checklist-reconciliation.md](./phase-02-legacy-test-and-checklist-reconciliation.md) | `extension/test/v511-phase-02-reconciliation-verification.test.mjs` |
| 03 | Production `esbuild` Bundle, Dual-Origin E2E Replay & Static Audit | ✅ Completed | [phase-03-dist-bundle-e2e-and-static-audit.md](./phase-03-dist-bundle-e2e-and-static-audit.md) | `extension/test/v511-phase-03-dist-e2e-and-static-audit.test.mjs` |

---

## 4. Cross-Cutting Constraints & Risks

1. **Zero Runtime Dependencies & Strict MV3 CSP:** Keep zero external runtime dependencies, no `eval(`, no `new Function(`, no inline `<script>`, and no dynamic `import()` anywhere in `extension/src/background/`.
2. **Strict Origin Isolation & Shared Settings:** Preserve complete origin scoping across `chrome.storage.session` keys (Bearer tokens, 2-tier catalog caches, pre-op pipeline states, concurrency locks) between `http://10.212.1.100:2301` and `https://his.vduh.org`, while preserving shared clinician/workflow preferences in `chrome.storage.local`.
3. **Fail-Closed Origin Validation:** Explicitly reject legacy `https://his.vdug.org`, insecure downgrade `http://his.vduh.org`, and spoofing domains (`https://his.vduh.org.evil.com`, `https://evil-his.vduh.org`).
4. **Live Chrome Verification Risk:** Because external API endpoints were confirmed same-origin by design (`https://his.vduh.org/api/*`), manual QA on live `https://his.vduh.org` must confirm after reloading `extension/dist/` in `chrome://extensions` that DevTools Network calls target `https://his.vduh.org/api/his/v1/*` and the Popup displays `his.vduh.org` + `Đã kết nối HIS`.
