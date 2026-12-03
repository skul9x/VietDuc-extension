# Phase 02: Minimalist Header (Top Address, Auth Error Banner) & Inline P205 UI

**Status:** ✅ Completed  
**Dependencies:** Phase 01 (`computeConsultationExtractDisplay` always-visible inline view-model, direct `consultationId` fast-path in `getConsultationExtractStatus`)  
**Single Verification Test:** `extension/test/v55-phase-02-header-address-and-inline-p205-ui.test.mjs`

---

## 1. Objective

Implement the unified `v5.5` UI and controller updates across **Extension Popup** and **Floating Widget (Shadow DOM)**:
1. Remove the `Phiên HIS` (`#auth-status`) and `Mã đợt điều trị:` (`#patient-id`) status card from the Popup.
2. Add an exception-only top auth error banner (`role="alert"`, hidden by default, visible only on missing/expired token or auth failure) in both Popup and Floating Widget, wired to `popup.js` and `content-main.js`.
3. Move `Địa chỉ bệnh nhân` + `Copy` above `role="tablist"` in both Popup and Floating Widget so it remains visible across both Tab 1 (`Ra viện + Chuyển tuyến`) and Tab 2 (`Làm Hội chẩn`).
4. Move the `P205` `Gán ký` button inline onto the header row of `Trích biên bản hội chẩn (P205)` alongside `[Badge]` and `[Kiểm tra]` in both Popup and Floating Widget, always visible and supporting 1-click direct signing before `Kiểm tra`.

---

## 2. Scope

**In Scope:**
- `extension/src/popup/popup.html`
- `extension/src/popup/popup.css`
- `extension/src/popup/popup.js`
- `extension/src/content/floating-widget.js`
- `extension/src/content/content-main.js`
- `extension/test/v55-phase-02-header-address-and-inline-p205-ui.test.mjs`

**Out of Scope:**
- Updating legacy test files from v2–v5.4 (deferred to Phase 03).
- Creating anonymized fixtures or QA checklist (deferred to Phase 03).
- Modifying `manifest.json` or background services.

---

## 3. Requirements

### Functional
- **Popup Layout (`popup.html`, `popup.css`, `popup.js`):**
  - Delete `<section class="status-section">` containing `Phiên HIS:`, `#auth-status`, `Mã đợt điều trị:`, and `#patient-id`.
  - Top of `#main-view` renders in exact DOM order:
    1. `<div id="auth-error-banner" class="auth-error-banner" role="alert" hidden><span class="auth-error-icon" aria-hidden="true">⚠️</span><span id="auth-error-text" class="auth-error-text"></span></div>`
    2. `<section id="patient-address-section" class="patient-address-section">...</section>` (with `#copy-address-btn` and `#patient-address-value`)
    3. `<div class="tab-list" role="tablist" ...>`
    4. `#panel-discharge` (starting directly with `#discharge-section`)
    5. `#panel-consultation`
  - Auth error banner behavior in `popup.js`:
    - Hidden (`authErrorBannerEl.hidden = true`, `#auth-error-text` empty) when `GET_AUTH_STATUS` reports valid token (`auth?.ok && auth.hasToken && !auth.signer?.isExpired`).
    - Shown (`hidden = false`) with `"Chưa có token — hãy F5 trang HIS"` when unauthenticated or when `markAuthDisconnected()` fires (`NO_TOKEN` / `UNAUTHORIZED`), and `"Không thể kiểm tra trạng thái"` when `GET_AUTH_STATUS` throws.
    - Automatically cleared/hidden if a subsequent HIS RPC succeeds and restores valid session state.
  - Inline P205 header row in `#consultation-extract-section`:
    - Header row contains `<span class="status-label">Trích biên bản hội chẩn (P205)</span>` on the left and `<div class="header-badge-group">` on the right with:
      1. `<span id="consult-extract-badge" class="badge badge-muted">Chưa kiểm tra</span>`
      2. `<button id="consult-extract-check-btn" type="button" class="btn-link" disabled>Kiểm tra</button>`
      3. `<button id="consult-extract-sign-btn" type="button" class="btn-inline-sign" aria-label="Gán ký Trích biên bản hội chẩn (P205)" title="Gán ký Trích biên bản hội chẩn (P205)" disabled>Gán ký</button>`
    - Remove the old full-width bottom `#consult-extract-sign-btn`.
    - In `syncConsultationExtractUI()`: keep `consultExtractSignBtn.hidden = false` (always visible), set `disabled = !hasContext || !display.canSign || display.busy`, `textContent = display.buttonText`, `title = display.buttonTitle`.
    - In `consultExtractSignBtn` click handler: allow clicking whenever `hasContext && !consultationExtractState.busy && computeConsultationExtractDisplay(consultationExtractState).canSign` (remove old `consultationExtractState.hasUnsignedExtract !== true` guard). On `response?.code === "NO_CONSULTATION_FOUND"`, update state to `{ checked: true, busy: false, hasConsultations: false, hasUnsignedExtract: false, allSigned: false, targetConsultation: null, error: null }` and render warning status so the button disables accurately.
- **Floating Widget Layout (`floating-widget.js`) & Controller (`content-main.js`):**
  - Inside `.card`, mount children in exact DOM order:
    1. `header` (sticky `.card-header`)
    2. `authErrorBanner` (`div.auth-error-banner`, `role="alert"`, `hidden = true`, containing icon span `aria-hidden="true"` and `.auth-error-text` span)
    3. `patientAddressSection` (moved out of `panelDischarge` to directly above `tabList`)
    4. `tabList`
    5. `panelDischarge` (starting directly with `cardBody`)
    6. `panelConsultation`
  - Expose `setAuthError(message)` on the Floating Widget API: shows banner when `message` is non-empty string, hides and clears text when falsy; also cleared in `resetPatientScopedState()`.
  - Wire `content-main.js` so any `NO_TOKEN` / `UNAUTHORIZED` response across cover-sheet, referral, discharge, patient-context, or consultation flows calls `widget?.setAuthError?.("Chưa có token — hãy F5 trang HIS")`, and any successful authenticated HIS response calls `widget?.setAuthError?.(null)`.
  - Inside `consultExtractSection` in `floating-widget.js`:
    - Append `consultExtractSignBtn` into `consultExtractHeaderRight` right after `consultExtractCheckBtn` (and do NOT append it as a bottom full-width row).
    - Remove `consultExtractSignBtn.hidden = true`; configure `aria-label` and `title`.
    - Update `syncConsultationExtractUI()` and `consultExtractSignBtn` click handler identically to `popup.js` (always visible, 1-click direct signing allowed when `hasContext && display.canSign && !display.busy`).
  - In `content-main.js` `handleSignConsultationExtract`: if `response?.code === "NO_CONSULTATION_FOUND"`, update widget consultation extract state with `{ checked: true, loading: false, busy: false, hasConsultations: false, hasUnsignedExtract: false, allSigned: false, targetConsultation: null, statusType: "warning", statusMessage: response.message }`.

### Non-Functional
- **Explicit `[hidden]` CSS Guards:** Both `popup.css` and `WIDGET_STYLES` must define `.auth-error-banner[hidden] { display: none; }` because `.auth-error-banner` uses `display: flex`.
- **Responsive Narrow-Panel Fit (`340–380px`, `720p/768p`):**
  - `.consultation-header` / `.consult-extract-header` use `display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px;`.
  - `.header-badge-group` / `.consult-extract-header-right` use `display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px;`.
  - Compact inline `.btn-inline-sign` / `.consult-extract-sign-btn` (`padding: 3px 8px; font-size: 11px; font-weight: 600; white-space: nowrap; flex-shrink: 0; background: var(--his-cover); color: #ffffff; border: none; border-radius: var(--his-radius-sm);`) with `:hover:not(:disabled)`, `:disabled`, and `:focus-visible` outline ring.
- **Security & Zero-Mount-Traffic:** Use `.textContent` only (zero `innerHTML`); Floating Widget mount remains 0 HIS API calls.

---

## 4. How to Implement

1. **`extension/src/popup/popup.html`:**
   - Replace `<section class="status-section">...</section>` with `#auth-error-banner` and the relocated `#patient-address-section` above `<div class="tab-list">`.
   - Move `#consult-extract-sign-btn` into `#consultation-extract-section .header-badge-group` with class `btn-inline-sign`, text `Gán ký`, `aria-label`, `title`, and no `hidden` attribute.
2. **`extension/src/popup/popup.css`:**
   - Remove `.status-section`, `.status-row`, and `.patient-id` selectors (keep all other shared selectors intact).
   - Add `.auth-error-banner`, `.auth-error-banner[hidden]`, `.auth-error-icon`, `.auth-error-text`.
   - Add `flex-wrap: wrap` to `.consultation-header` and `.header-badge-group`, and add `.btn-inline-sign` + hover/disabled/focus-visible rules.
3. **`extension/src/popup/popup.js`:**
   - Replace `authStatusEl` / `patientIdEl` refs with `authErrorBannerEl` and `authErrorTextEl`, and add `setAuthErrorBanner(message)`.
   - Update `initPopupApp`, `markAuthDisconnected`, and `checkMucAStatus` (removing dead `patientIdEl` writes at lines 1423–1425, 2184–2213).
   - Update `syncConsultationExtractUI` and `consultExtractSignBtn` click handler for always-visible 1-click signing and `NO_CONSULTATION_FOUND` handling.
4. **`extension/src/content/floating-widget.js`:**
   - Update `WIDGET_STYLES` with `.auth-error-banner*` rules, `.consult-extract-header` wrap rules, and compact inline `.consult-extract-sign-btn` styles (replacing `width: 100%; padding: 8px 12px;`).
   - Build `authErrorBanner`, reparent `patientAddressSection` above `tabList` inside `card`, move `consultExtractSignBtn` into `consultExtractHeaderRight`, expose `setAuthError(message)`, and update `syncConsultationExtractUI` + `consultExtractSignBtn` click handler.
5. **`extension/src/content/content-main.js`:**
   - Add a small `syncWidgetAuthError(response)` helper invoked after HIS RPC responses (sets banner on `NO_TOKEN`/`UNAUTHORIZED`, clears on `response?.ok`).
   - Handle `NO_CONSULTATION_FOUND` cleanly in `handleSignConsultationExtract`.

---

## 5. Files to Create / Modify

- **Modify:** `extension/src/popup/popup.html` — remove status card, add `#auth-error-banner`, move `#patient-address-section` above tabs, move `#consult-extract-sign-btn` inline into P205 header.
- **Modify:** `extension/src/popup/popup.css` — remove dead status styles, add `.auth-error-banner` + `[hidden]` guard + compact `.btn-inline-sign` + flex-wrap header styling.
- **Modify:** `extension/src/popup/popup.js` — wire `#auth-error-banner`, remove dead `authStatusEl`/`patientIdEl` writes, enable always-visible 1-click P205 signing.
- **Modify:** `extension/src/content/floating-widget.js` — add `.auth-error-banner` + `setAuthError`, move `.patient-address-section` above `.tab-list`, move `.consult-extract-sign-btn` inline into `.consult-extract-header-right`, enable 1-click P205 signing.
- **Modify:** `extension/src/content/content-main.js` — propagate auth disconnect/recovery to `widget.setAuthError()` and handle `NO_CONSULTATION_FOUND` in `handleSignConsultationExtract`.
- **Create:** `extension/test/v55-phase-02-header-address-and-inline-p205-ui.test.mjs` — single comprehensive verification test for Phase 02.

---

## 6. Constraints

- Keep all existing `#patient-address-section`, `#copy-address-btn`, `#patient-address-value`, `#consult-extract-badge`, `#consult-extract-check-btn`, and `#consult-extract-sign-btn` IDs/classes intact so DOM contracts remain predictable.
- Do not modify legacy test files in Phase 02 (reconciliation belongs to Phase 03).
- Run only `v55-phase-02-header-address-and-inline-p205-ui.test.mjs` in Phase 02.

---

## 7. Acceptance Criteria

- [x] `popup.html` contains zero occurrences of `Phiên HIS`, `Mã đợt điều trị:`, `#auth-status`, or `#patient-id`.
- [x] In both Popup and Floating Widget, the auth error banner has `role="alert"`, is `hidden` when authenticated, and shows `"Chưa có token — hãy F5 trang HIS"` when disconnected.
- [x] In both Popup and Floating Widget, `Địa chỉ bệnh nhân` sits directly above `role="tablist"` and stays visible when switching between Tab 1 and Tab 2.
- [x] In both Popup and Floating Widget, the P205 `Gán ký` button sits inside the P205 header row alongside the badge and `Kiểm tra`, is never hidden (`hidden === false`), triggers `SIGN_CONSULTATION_EXTRACT` directly on 1-click before `Kiểm tra`, and disables cleanly when signed, empty, busy, or lacking patient/consultation context.
- [x] Floating Widget mount continues to issue `0` HIS API calls.

---

## 8. Single Comprehensive Verification Test

**File:** `extension/test/v55-phase-02-header-address-and-inline-p205-ui.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v55-phase-02-header-address-and-inline-p205-ui.test.mjs`

Test cases to cover in this single file:
1. Popup layout & auth banner integration: verifies `#auth-error-banner` is hidden when authenticated, shown on `NO_TOKEN`/`UNAUTHORIZED` and `GET_AUTH_STATUS` errors, `#patient-address-section` precedes `role="tablist"` and remains visible on Tab 2, and `Phiên HIS`/`Mã đợt điều trị:` are absent from `popup.html`.
2. Popup inline P205 1-click signing: verifies `#consult-extract-sign-btn` is inside `#consultation-extract-section .header-badge-group`, always visible (`hidden === false`), enabled before `Kiểm tra`, fires `SIGN_CONSULTATION_EXTRACT` on click, transitions to disabled on `assigned`/`already_signed`/`NO_CONSULTATION_FOUND`, and respects `busy` lock.
3. Floating Widget Shadow DOM layout & inline P205 1-click signing: verifies DOM order inside `.card` (`card-header` -> `auth-error-banner` -> `patient-address-section` -> `tab-list` -> panels), `setAuthError()` show/hide + clear on reset, `.consult-extract-sign-btn` inside `.consult-extract-header-right` always visible and clickable before `Kiểm tra`, and `0` HIS API calls on mount.
4. `content-main.js` integration: verifies `NO_TOKEN`/`UNAUTHORIZED` triggers `widget.setAuthError(...)`, subsequent `ok` response clears it, and `handleSignConsultationExtract` updates widget state on `assigned`, `already_signed`, and `NO_CONSULTATION_FOUND`.
