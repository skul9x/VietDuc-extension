# Implementation Plan: Discharge Auto-Fill, Settings & UX Upgrade (v2.0)

**Created:** 2026-11-26  
**Source Brief:** [docs/BRIEF-discharge-autofill.md](../../docs/BRIEF-discharge-autofill.md)  
**Target Environment:** Chrome Extension Manifest V3 (`http://10.212.1.100:2320/*` SPA & `http://10.212.1.100:2301/api/*`)  
**UI Target Verified:** HIS `"Thông tin ra viện"` modal (`antd v4.24.14` + `styled-components v5.3.11`)

## Architectural Principles

1. **Maintain Zero-Build ES Module & Layered Separation:** Preserve the existing `src/shared/` (pure environment-agnostic logic), `src/background/` (Service Worker auth & HIS API client), `src/content/` (SPA tracking, Shadow DOM UI, and page DOM adapters), and `src/popup/` structure so every module remains runnable via `Load unpacked` and testable under `node --test`.
2. **Storage-Driven Settings & Best-Practice MV3 Messaging:** Use `chrome.storage.local` as the single source of truth for user settings with schema validation and `chrome.storage.onChanged` propagation, and handle popup-to-tab messaging defensively (`chrome.runtime.lastError` and non-HIS tab handling).
3. **Resilient Label-Driven DOM Automation (Live-Verified):** Locate controls inside the active `"Thông tin ra viện"` modal strictly by stable Vietnamese field labels and Ant Design v4 structural markers rather than volatile `styled-components` (`sc-*`) classes, UUIDs, or dynamic `rc_select_*` IDs; synchronize React controlled `<textarea>`, custom `contenteditable` bold HTML, and `rc-virtual-list` Select portals properly without ever triggering form submission (`"Lưu"`).
4. **Safety-First Two-Step User Flow:** Fetching surgical info (`"Lấy thông tin PT"` / `"PT mới nhất"`) remains strictly read-only. Auto-fill validation, non-empty conflict detection, and in-page Shadow DOM confirmation (`Chỉ điền vào ô đang trống` vs `Ghi đè tất cả`) run only when the user explicitly clicks `"Điền thông tin ra viện"`.

## Phases

| Phase | File | Focus | Comprehensive Test File |
| :--- | :--- | :--- | :--- |
| 01 | [phase-01-discharge-domain-settings-and-staff-api.md](./phase-01-discharge-domain-settings-and-staff-api.md) | Discharge templates (`Lưng`/`Cổ`), strict `chanDoan` validation, `chrome.storage.local` settings contract, staff directory Service Worker API | `extension/test/discharge-phase-01-domain-and-settings.test.mjs` |
| 02 | [phase-02-his-discharge-modal-dom-autofill-engine.md](./phase-02-his-discharge-modal-dom-autofill-engine.md) | Label-based modal & 13-field DOM locator, occupancy inspection, React/contenteditable/AntD v4 `rc-virtual-list` writers, `"Thông tin khác"` expansion | `extension/test/discharge-phase-02-dom-autofill-engine.test.mjs` |
| 03 | [phase-03-unified-ui-ux-settings-and-conflict-modal.md](./phase-03-unified-ui-ux-settings-and-conflict-modal.md) | Unified Popup & Shadow DOM Floating Widget UX (`[Lưng \| Cổ]` quick toggle, Settings panel, `"Điền thông tin ra viện"`), in-page Shadow DOM conflict modal | `extension/test/discharge-phase-03-ui-ux-and-settings.test.mjs` |
| 04 | [phase-04-e2e-discharge-verification-and-hardening.md](./phase-04-e2e-discharge-verification-and-hardening.md) | Full E2E verification replaying `Flows/Thong-tin-ra-vien` & `all-flow` fixtures, edge-case hardening, manifest/packaging audit | `extension/test/discharge-phase-04-e2e-verification.test.mjs` |
