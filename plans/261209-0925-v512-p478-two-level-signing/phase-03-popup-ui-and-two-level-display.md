# Phase 03: Popup 2-Level `P478` Display & `"Gán kí thủ trưởng"` UI + Partial-Recovery UX

**Status:** ✅ Completed  
**Dependencies:** Phase 01 (`ui-helpers.js`), Phase 02 (`cover-sheet-service.js`, `referral-service.js`, `his-api-service.js`)  
**Single Verification Test:** `extension/test/v512-phase-03-popup-two-level-ui.test.mjs`

---

## 1. Objective

Wire the Toolbar Popup (`popup.html`, `popup.css`, `popup.js`) to:
1. Render Option 4A `P478` 2-level badges (`P478: 1/2 cấp`, `P478: Đã ký (2/2)`), dual-level `Người ký:` preview live-synced with `Thủ trưởng đơn vị*`, `settings` forwarding, and partial-recovery UX.
2. Add button **`Gán kí thủ trưởng`** (`#director-sign-btn`) + status line (`#director-sign-info`) + status slot (`#director-sign-status`) inside the Tab 1 `4 tờ` card (`#referral-section`) — visible in both `Ra viện` and `Chuyển tuyến`, hydrated with 0 extra RPCs, locked on `allAssigned`, and cleanly handling `3B` / `4C` partial results.

---

## 2. Scope

**In Scope:**
- `extension/src/popup/popup.html` (`.director-sign-group` inside `#referral-section` with `#director-sign-info`, `#director-sign-btn`, `#director-sign-status`)
- `extension/src/popup/popup.css` (`.cover-sheet-signer` wrapping + `.director-sign-group`, `.director-sign-info`, `.btn-director` styling)
- `extension/src/popup/popup.js` (`syncCoverSheetUI`, `applyCoverSheetPayload`, `hydrateCoverSheetStatus`, `coverSheetSignBtn`, `syncReferralUI`, `applyReferralPayload`, `hydrateReferralStatus`, `directorSignBtn` click handler, `applySettingsToState`)
- Creation of `extension/test/v512-phase-03-popup-two-level-ui.test.mjs`

**Out of Scope:**
- Adding new Settings inputs or altering `Mục A [HC]` / Tab 2 controls
- `esbuild` dist bundle and E2E fixture replay (Phase 04)

---

## 3. Requirements

### Functional
1. **`P478` 2-Level Cover Sheet UI (`popup.js` & `popup.css`):**
   - Inside `syncCoverSheetUI()`, pass `directorCode: currentSettings.hospitalDirectorCode`, `directorName: currentSettings.hospitalDirectorName`, and `currentSigner` to `computeCoverSheetDisplay()`, rendering `coverSheetSignerEl.textContent = \`Người ký: ${display.signerSummaryText}\``.
   - Call `syncCoverSheetUI()` and `syncReferralUI()` inside `applySettingsToState()` so changing `Thủ trưởng đơn vị*` updates both `P478` Level-2 preview and `Gán kí thủ trưởng` state immediately.
   - Preserve 2-level fields in `applyCoverSheetPayload()` and keep `#cover-sheet-sign-btn` enabled while `!display.allSigned`.
   - Forward `settings: currentSettings` in `ASSIGN_COVER_SHEET_SIGNER` and display clear `warning` guidance on `response.partial === true` (e.g., L1 + `Mục B` done, L2 pending).
   - Add `overflow-wrap: anywhere; line-height: 1.35;` to `.cover-sheet-signer` in `popup.css`.
2. **`Gán kí thủ trưởng` UI inside `#referral-section` (`popup.html`, `popup.css`, `popup.js` — Decisions `1A`, `5`):**
   - In `popup.html` inside `#referral-section` (immediately after `#referral-sign-btn` and before `#referral-status`):
     ```html
     <div id="director-sign-group" class="director-sign-group">
       <div id="director-sign-info" class="director-sign-info">
         Thủ trưởng (P036, P060): Chưa kiểm tra
       </div>
       <button id="director-sign-btn" type="button" class="btn btn-director" disabled>
         Gán kí thủ trưởng
       </button>
       <div id="director-sign-status" class="status-slot" hidden aria-live="polite"></div>
     </div>
     ```
   - Style `.director-sign-group` (subtle top border divider matching `.preop-cement-group`), `.director-sign-info`, and `.btn-director` cleanly in `popup.css` for the 360px Popup.
   - In `popup.js`:
     - Null-guard `directorSignInfoEl`, `directorSignBtn`, `directorSignStatusEl` so minimal test stubs never throw.
     - Hydrate `directorTwoForms` inside `applyReferralPayload()` directly from `GET_REFERRAL_STATUS` (**0 extra RPCs**).
     - In `syncReferralUI()`, compute `computeDirectorTwoFormsDisplay({ checked: referralState.checked, busy: directorBusy, directorTwoForms: referralState.directorTwoForms, directorCode: currentSettings.hospitalDirectorCode, directorName: currentSettings.hospitalDirectorName })`:
       - Visible in **both** `Ra viện` and `Chuyển tuyến` modes.
       - `#director-sign-btn.disabled = !activePatientId || directorDisplay.disabled`
       - `#director-sign-btn.textContent = directorDisplay.buttonText` (`"Gán kí thủ trưởng"` / `"Đang gán kí thủ trưởng..."` / `"Đã gán kí thủ trưởng"`).
     - Wire `#director-sign-btn` click handler (guarded by `directorBusy` + monotonic `directorActionSeq`):
       - Calls `sendRuntimeRpc(MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS, { nbDotDieuTriId: activePatientId, settings: currentSettings })`.
       - On `response?.ok`: update `referralState.directorTwoForms`, clear/show `success` or `info` status (`response.message`).
       - On `response?.partial` or `LEVEL1_NOT_DIGITALLY_SIGNED`: update `referralState.directorTwoForms`, render `warning` status with `response.message` so clinician immediately sees which form needs digital Level-1 signing while completed forms show as assigned.
       - On `NO_TOKEN` / `UNAUTHORIZED`: call `markAuthDisconnected()`.

### Non-Functional
- Maintain zero `innerHTML` usage (`.textContent` only).
- Maintain null-safety on all new and existing DOM lookups for minimal 5-element test stubs.
- Maintain monotonic sequence guards (`coverSheetActionSeq`, `referralActionSeq`, `directorActionSeq`) against stale async RPCs.

---

## 4. How to Implement

1. **Edit `extension/src/popup/popup.html`:** Add `#director-sign-group` inside `#referral-section` between `#referral-sign-btn` and `#referral-status`.
2. **Edit `extension/src/popup/popup.css`:** Add `.cover-sheet-signer` wrapping and `.director-sign-group` / `.director-sign-info` / `.btn-director` styles.
3. **Edit `extension/src/popup/popup.js`:**
   - Import `computeDirectorTwoFormsDisplay` from `../shared/ui-helpers.js`.
   - Update `syncCoverSheetUI`, `applyCoverSheetPayload`, `hydrateCoverSheetStatus`, `coverSheetSignBtn`, and `applySettingsToState`.
   - Add `directorSignInfoEl`/`directorSignBtn`/`directorSignStatusEl` refs, `directorBusy`/`directorActionSeq` state, `renderDirectorSignStatus`, `syncDirectorUI` (called from `syncReferralUI` & `applySettingsToState`), `directorTwoForms` preservation in `applyReferralPayload`, and `#director-sign-btn` click handler.
4. **Create `extension/test/v512-phase-03-popup-two-level-ui.test.mjs`** covering all test cases in Section 9.

---

## 5. Files to Create/Modify

- **Modify:** `extension/src/popup/popup.html`
- **Modify:** `extension/src/popup/popup.css`
- **Modify:** `extension/src/popup/popup.js`
- **Create:** `extension/test/v512-phase-03-popup-two-level-ui.test.mjs`

---

## 6. Dependencies

- Phase 01 (`computeCoverSheetDisplay`, `computeDirectorTwoFormsDisplay` in `extension/src/shared/ui-helpers.js`).
- Phase 02 (`getCoverSheetStatus`, `assignCoverSheetSigner`, `getReferralStatus`, `signDirectorTwoForms`).

---

## 7. Constraints

- Do **not** trigger an extra background RPC on Popup open to hydrate `Gán kí thủ trưởng`; reuse `GET_REFERRAL_STATUS`.
- Do **not** add new Settings inputs in `popup.html`.
- Do **not** render dynamic strings via `innerHTML`.

---

## 8. Acceptance Criteria

- [x] `P478` renders `P478: Chưa ký`, `P478: 1/2 cấp` (button enabled), `P478: Đã ký (2/2)` (button locked with Mục B), `P478: Đã ký` (`soCapKy === 1`), and dual-level `Người ký:`.
- [x] `#director-sign-btn` (`Gán kí thủ trưởng`) renders inside `#referral-section`, stays active in both `Ra viện` and `Chuyển tuyến`, forwards `settings`, locks to `"Đã gán kí thủ trưởng"` when `allAssigned === true`, and renders clear `warning` feedback on `partial` / `3B` blocks.
- [x] Changing `Thủ trưởng đơn vị*` updates `Người ký:` immediately without reopening Popup.
- [x] Minimal DOM stubs initialize with zero errors.
- [x] `node --import ./extension/test/setup.mjs --test extension/test/v512-phase-03-popup-two-level-ui.test.mjs` passes 100% (0 failures, 0 skipped).

---

## 9. Single Comprehensive File-Based Test

**File:** `extension/test/v512-phase-03-popup-two-level-ui.test.mjs`

Concrete test cases:
1. **`P478` Hydration Display Matrix (`0/2`, `1/2`, `2/2`, `1/1`) & Dual-Level `Người ký:` Live Sync:** Verifies badges, button lock state, `settings` forwarding, and immediate UI update when `hospitalDirectorCode`/`Name` changes.
2. **`P478` Partial L2 Failure + 1-Click Resume:** Simulates L1+Mục B ok / L2 failed (`partial: true`), asserts button stays enabled (`P478: 1/2 cấp`), then second click locks button (`P478: Đã ký (2/2)`).
3. **`Gán kí thủ trưởng` Hydration (0 Extra RPCs), Mode Parity & Lock:** Verifies `#director-sign-info` and `#director-sign-btn` across `Ra viện` and `Chuyển tuyến`, 0 extra RPCs beyond `GET_COVER_SHEET_STATUS` + `GET_REFERRAL_STATUS`, and lock on `allAssigned: true` (`Đã gán kí thủ trưởng`).
4. **`Gán kí thủ trưởng` Click (`SIGN_DIRECTOR_TWO_FORMS`), `3B` / `4C` Partial Warning & Recovery:** Clicks `#director-sign-btn`, asserts `settings` forwarded, verifies `partial: true` warning when `P036` lacks digital L1 while `P060` succeeds, then verifies second click locks to `Đã gán kí thủ trưởng`.
5. **Minimal Stub Safety & Zero `innerHTML` Check.**
