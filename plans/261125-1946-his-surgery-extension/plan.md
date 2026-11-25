# Implementation Plan: HIS Surgery & Diagnosis Quick-View Chrome Extension

**Created:** 2026-11-25
**Source Brief:** [docs/BRIEF.md](../../docs/BRIEF.md)
**Target Environment:** Chrome Extension Manifest V3 (`http://10.212.1.100:2320/*` SPA & `http://10.212.1.100:2301/api/*`)

## Architecture & Concrete Technical Decisions

1. **Zero-Build Vanilla ES Modules (MV3):**
   - Use standard JavaScript ES modules (`"type": "module"` for Service Worker and Node test runner) with no bundler or remote code, enabling instant `Load unpacked` installation on hospital workstations.
   - Keep pure business logic decoupled from `chrome.*` and DOM globals so every phase is unit/integration-testable via Node's built-in `node --test` and `node:assert/strict`.
2. **Background-Driven Auth & CORS-Free Fetching:**
   - Capture `Authorization: Bearer ...` passively via `chrome.webRequest.onSendHeaders` on `http://10.212.1.100:2301/api/*` and store it in `chrome.storage.session` (resilient to MV3 30-second service worker suspension).
   - Execute all API calls (`phieu-in/{id}` and `files/{xmlPath}`) from the Background Service Worker using scoped `host_permissions` instead of `<all_urls>`.
3. **Pure-JS XML `<duLieuKy>` Extraction (No `DOMParser` in Service Worker):**
   - MV3 Service Workers lack `DOMParser`. Extract `<duLieuKy>...</duLieuKy>` directly using a dedicated pure-JS extractor (handling optional CDATA and XML entities) before `JSON.parse(...)`.
4. **Shadow DOM Floating UI & HTTP Clipboard Fallback:**
   - Inject the floating button and result card inside an `open` Shadow DOM with `all: initial` reset to isolate styles from the HIS SPA.
   - Track SPA route transitions (`window.navigation` + `MutationObserver` URL fallback) to show the button only on `/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}` and reset state when switching patients.
   - Support non-HTTPS (`http://10.212.1.100:2320`) clipboard writes via synchronous `textarea` + `document.execCommand('copy')` fallback inside the user click handler.

## Phases

| Phase | File | Focus | Test File |
| :--- | :--- | :--- | :--- |
| 01 | [phase-01-extension-bootstrap-and-parsers.md](./phase-01-extension-bootstrap-and-parsers.md) | Manifest V3 skeleton, URL parser, `phieu-in` selector, `<duLieuKy>` XML/JSON parser | `test/phase-01-parsers.test.mjs` |
| 02 | [phase-02-background-auth-and-api-service.md](./phase-02-background-auth-and-api-service.md) | Service Worker, `webRequest` token capture, `storage.session`, HIS API client | `test/phase-02-background-service.test.mjs` |
| 03 | [phase-03-floating-ui-and-spa-navigation.md](./phase-03-floating-ui-and-spa-navigation.md) | Shadow DOM floating button/card, SPA router watcher, HTTP-safe clipboard copy | `test/phase-03-content-ui.test.mjs` |
| 04 | [phase-04-error-handling-packaging-and-e2e-verification.md](./phase-04-error-handling-packaging-and-e2e-verification.md) | UX edge states, minimal status popup, icons, E2E test against captured HIS fixtures | `test/phase-04-e2e-integration.test.mjs` |
