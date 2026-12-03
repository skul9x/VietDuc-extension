# Phase 01: Shared Mode-Driven Domain (`P025`), Mục A View-Model & Dual-Mode Form Spec

**Target Plan:** `261203-1546-v53-muc-a-tab-and-four-form-discharge`  
**Phase File:** `phase-01-mode-domain-and-view-models.md`  
**Status:** ✅ Completed  

---

## Objective

Establish the pure, zero-DOM, zero-`chrome.*` domain constants, `phieu-in` extractors, and declarative UI view-models required for both `v5.3` capabilities: (1) moving `Mục A [HC]` (`P123`) status and warnings cleanly out of `computeCoverSheetDisplay` into a dedicated `computeMucADisplay` view-model for Tab 2, and (2) adding `P025` (`Đơn thuốc [HC - RV]`, `don_thuoc`, `baoCaoId: 124`) to a table-driven dual-mode 4-form spec (`RA_VIEN` vs `CHUYEN_TUYEN`) with pure status aggregation and display reduction.

---

## Scope

- Extend `extension/src/shared/constants.js` with `P025` prescription constants, `DISCHARGE_FOUR_FORM_SPECS`, `FOUR_FORM_SPECS_BY_MODE`, `ALL_FOUR_FORM_SPECS`, and `MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS`.
- Upgrade `extension/src/shared/referral-domain.js` with table-driven mode form selection (`selectFormsForSpecs` / `selectFourReferralForms`), unified 5-form `phieu-in` status extraction (`extractFourFormStatuses` supporting `{ mode }`), and dual-mode view-model reducer (`computeFourFormsDisplay` + backwards-compatible `computeReferralFourFormsDisplay`).
- Refactor `extension/src/shared/ui-helpers.js` to decouple `Mục A [HC]` from `computeCoverSheetDisplay` and export a standalone pure `computeMucADisplay` view-model.
- **Out of scope:** Background HTTP service calls (Phase 02), HTML/CSS/Popup/Floating Widget/Content DOM changes (Phase 03), and legacy test updates/E2E fixtures (Phase 04).

---

## Requirements

### Functional

1. **Shared Constants & Table-Driven Mode Registry (`extension/src/shared/constants.js`):**
   - Add `P025` constants verified from `ganki-donthuoc/`:
     - `PRESCRIPTION_FORM_CODE = "P025"`
     - `PRESCRIPTION_REPORT_CODE = "don_thuoc"`
     - `PRESCRIPTION_REPORT_ID = 124`
   - Keep `REFERRAL_FOUR_FORM_SPECS` intact (`[P036, P060, P1324, P054]`) for backwards compatibility, factor the shared first-three specs (`P036`, `P060`, `P1324`) without duplication, and export:
     - `DISCHARGE_FOUR_FORM_SPECS`: frozen array `[P036, P060, P1324, P025]` where the `P025` spec is:
       ```js
       Object.freeze({
         key: PRESCRIPTION_FORM_CODE,
         formCode: PRESCRIPTION_FORM_CODE,
         reportCode: PRESCRIPTION_REPORT_CODE,
         reportId: PRESCRIPTION_REPORT_ID,
         label: "Đơn thuốc",
         shortLabel: PRESCRIPTION_FORM_CODE,
         signerGroup: "jwt",
         permissionId: LOGIN_SIGN_PERMISSION_ID, // 3
         multiItem: true,
         responseShape: "array",
         required: false,
       })
       ```
     - `FOUR_FORM_SPECS_BY_MODE`: frozen map `{ [DISCHARGE_MODES.RA_VIEN]: DISCHARGE_FOUR_FORM_SPECS, [DISCHARGE_MODES.CHUYEN_TUYEN]: REFERRAL_FOUR_FORM_SPECS }`.
     - `ALL_FOUR_FORM_SPECS`: frozen 5-element array `[P036, P060, P1324, P054, P025]`.
   - Export `MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS = "SIGN_DISCHARGE_FOUR_FORMS"`.

2. **Pure Dual-Mode 4-Form Domain & View-Model (`extension/src/shared/referral-domain.js`):**
   - **Mode Specs Helper:** Export `getFourFormSpecsForMode(dischargeMode)` normalizing via `normalizeDischargeMode(dischargeMode)` (returning `DISCHARGE_FOUR_FORM_SPECS` for `ra_vien`, `REFERRAL_FOUR_FORM_SPECS` for `chuyen_tuyen`).
   - **Selector (`selectModeForms(phieuInPayload, specs = REFERRAL_FOUR_FORM_SPECS)`):**
     - Generalized table-driven replacement for the inner loop of `selectFourReferralForms`; preserve `selectFourReferralForms(phieuInPayload)` as a clean wrapper calling `selectModeForms(phieuInPayload, REFERRAL_FOUR_FORM_SPECS)` so existing referral callers stay compatible.
     - Matches `P025` strictly by `item.ma === "P025" || item.maPhieu === "P025" || item.maBaoCao === "don_thuoc" || Number(item.baoCaoId) === 124`, preserving **all** `dsSoPhieu` entries (multi-prescription support).
   - **Unified Status Extractor (`extractFourFormStatuses({ phieuInPayload = null, referralList = null, mode = DISCHARGE_MODES.CHUYEN_TUYEN } = {})`):**
     - Always extracts form status objects for **all** entries in `ALL_FOUR_FORM_SPECS` (`forms.P036`, `forms.P060`, `forms.P1324`, `forms.P054`, `forms.P025`) from the single `phieuInPayload` so switching `Ra viện ↔ Chuyển tuyến` in UI requires `0` extra requests.
     - Computes `signedFormsCount`, `existingFormsCount`, and `allFourSigned` over the requested `mode`'s 4 specs (`getFourFormSpecsForMode(mode)`, defaulting to `CHUYEN_TUYEN` when `mode` is omitted so existing callers/tests expecting referral counts remain unchanged).
     - Also exposes `modeSummaries: { [DISCHARGE_MODES.RA_VIEN]: { signedFormsCount, existingFormsCount, allFourSigned }, [DISCHARGE_MODES.CHUYEN_TUYEN]: { signedFormsCount, existingFormsCount, allFourSigned } }` so UI & services can inspect either mode cleanly without re-parsing `phieu-in`.
     - For `P025` (`multiItem: true`): aggregates `totalCount`, `signedCount`, `signed = totalCount > 0 && signedCount === totalCount`, `unsignedItems`, `signedItems`, and newest `rep` metadata (`signerName`, `lichSuKyId`, `trangThai`).
   - **Dual-Mode Display Reducer (`computeFourFormsDisplay(state = {})` & `computeReferralFourFormsDisplay(state = {})`):**
     - Normalize `dischargeMode = normalizeDischargeMode(state.dischargeMode ?? DISCHARGE_MODES.CHUYEN_TUYEN)` (keeping `CHUYEN_TUYEN` as default when `dischargeMode` is omitted so legacy `computeReferralFourFormsDisplay` calls continue to emit referral descriptors).
     - Export `computeFourFormsDisplay(state = {})` (and alias/delegate `computeReferralFourFormsDisplay` through it).
     - Select `activeSpecs = getFourFormSpecsForMode(dischargeMode)` (always recomputing `allFourSigned` and `signedFormsCount` strictly from `forms` + `activeSpecs`, never trusting a cached `state.allFourSigned` from the opposite mode):
       - **Strict 4/4 Lock (Option B):** `allFourSigned` is `true` **only** when `isChecked === true` and **every** spec in `activeSpecs` has `form?.exists === true && form?.signed === true`.
       - **Title & Button Text:**
         - `RA_VIEN`: `titleText = "4 tờ Ra viện"`, `buttonText = isBusy ? "Đang gán kí 4 tờ..." : allFourSigned ? "Đã gán ký" : "Gán kí 4 tờ ra viện"`.
         - `CHUYEN_TUYEN`: `titleText = "4 tờ Chuyển tuyến"`, `buttonText = isBusy ? "Đang gán kí 4 tờ..." : allFourSigned ? "Đã gán ký" : "Gán kí 4 tờ chuyển tuyến"`.
       - **Header Badge Precedence:**
         - `!isChecked` → `"Chưa kiểm tra"` (`badge-muted`).
         - `allFourSigned` → `"Đủ 4/4"` (`badge-ok`).
         - `normalizedFailedForm` → `` `Lỗi ở ${normalizedFailedForm}` `` (`badge-error`).
         - When `CHUYEN_TUYEN` and `!forms?.P054?.exists` → `"Thiếu P054"` (`badge-warn`).
         - When `RA_VIEN` and `!forms?.P025?.exists` → **`"Thiếu P025"` (`badge-warn`)** — highlights missing discharge prescription identically to missing `P054` so clinicians notice if they forgot to prescribe before discharging.
         - Otherwise → `` `${signedFormsCount}/4 đã ký` `` (`badge-warn`).
       - **Sub-Badges (returned in `subBadges` keyed by `spec.key` for the 4 active specs):**
         - Unchecked: `` `${code}: Chưa kiểm tra` `` (`badge-muted`).
         - `failedForm === code`: `` `${code}: Lỗi` `` (`badge-error`).
         - `!form?.exists`:
           - `P054`: `"P054: Chưa tạo"` (`badge-warn`).
           - `P025`: **`"P025: Chưa có đơn"` (`badge-warn`)**.
           - `P036`, `P060`, `P1324`: `` `${code}: Không có` `` (`badge-muted`).
         - Multi-item (`P060` or `P025`) with `totalCount > 1`: `` `${code}: ${signedCount}/${totalCount} đã ký` `` (`badge-ok` if equal, else `badge-warn`).
         - Single/1-item existing: `` `${code}: Đã ký` `` (`badge-ok`) or `` `${code}: Chưa ký` `` (`badge-warn`).
       - Return `{ mode: dischargeMode, titleText, fourthFormCode, allFourSigned, signedFormsCount, headerBadgeText, headerBadgeTone, subBadges, buttonText, buttonDisabledReason }`.

3. **Decouple `Mục A [HC]` from `computeCoverSheetDisplay` & Add `computeMucADisplay` (`extension/src/shared/ui-helpers.js`):**
   - **`computeCoverSheetDisplay(state = {})`:**
     - Evaluate **strictly** `P478` (`coverSheet`) and `Mục B (P116)` (`mucB`).
     - When both `P478` and `P116` (if `hasMucB`) are signed (`allSigned === true`), `badgeText` MUST be `"Đã gán ký"` (`badgeTone: "badge-ok"`) — **never** `"Thiếu Mục A [HC]"`.
     - Remove `mucABadge` from `computeCoverSheetDisplay` return payload (Tab 1 no longer renders `Mục A [HC]`).
   - **`computeMucADisplay(state = {})`:**
     - Accepts `{ checked = false, loading = false, error = null, exists = false, signed = false, signerName = null, mucA = null }` (normalizing fields from `state.mucA ?? state`; `loading` and `error` represent the `Mục A [HC]` check lifecycle and remain decoupled from Tab 1 `P478 + P116` signing `busy` state).
     - Returns `{ exists, signed, badgeText, badgeTone, subBadge: { text, tone }, infoText, openButtonText: "Mở Mục A [HC]" }`:
       - `loading === true`: `badgeText: "Đang kiểm tra..."`, `badgeTone: "badge-muted"`, `subBadge: { text: "Mục A [HC]: Đang kiểm tra...", tone: "badge-muted" }`, `infoText: "Đang kiểm tra trạng thái Mục A [HC] (P123)..."`.
       - `!checked`: `badgeText: "Chưa kiểm tra"`, `badgeTone: "badge-muted"`, `subBadge: { text: "Mục A [HC]: Chưa kiểm tra", tone: "badge-muted" }`, `infoText: "Chưa kiểm tra Mục A [HC] (P123)"`.
       - `checked && error && !exists`: `badgeText: "Lỗi kiểm tra"`, `badgeTone: "badge-warn"`, `subBadge: { text: "Mục A [HC]: Lỗi kiểm tra", tone: "badge-warn" }`, `infoText: String(error)`.
       - `checked && !exists`: `badgeText: "Không có"`, `badgeTone: "badge-muted"`, `subBadge: { text: "Mục A [HC]: Không có", tone: "badge-muted" }`, `infoText: "Bệnh án không có Mục A Ngoại khoa (P123)"`.
       - `checked && exists && !signed`: **`badgeText: "Thiếu Mục A [HC]"`**, `badgeTone: "badge-warn"`, `subBadge: { text: "Mục A [HC]: Chưa ký", tone: "badge-warn" }`, `infoText: "Mục A [HC] (P123) chưa được ký — bấm Mở Mục A [HC] để xử lý"`.
       - `checked && exists && signed`: **`badgeText: "Đã ký"`**, `badgeTone: "badge-ok"`, `subBadge: { text: "Mục A [HC]: Đã ký", tone: "badge-ok" }`, `infoText: signerName ? \`Mục A [HC] (P123) đã ký — \${signerName}\` : "Mục A [HC] (P123) đã được ký"`.

### Non-Functional
- `constants.js`, `referral-domain.js`, and `ui-helpers.js` MUST remain 100% pure ES modules with zero `window`, `document`, or `chrome.*` references (note: `v52-phase-03` tests scan `ui-helpers.js` non-comment source for `\b(window|document|chrome)\b`, so avoid those tokens even inside string literals).
- Preserve existing helper signatures (`selectFourReferralForms`, `computeReferralFourFormsDisplay`) so non-superseded domain unit tests remain valid.

---

## How to Implement

### Step 1: Update `extension/src/shared/constants.js`
- Define `PRESCRIPTION_FORM_CODE`, `PRESCRIPTION_REPORT_CODE`, `PRESCRIPTION_REPORT_ID`.
- Factor shared specs for `P036`, `P060`, `P1324` into local frozen constants so `REFERRAL_FOUR_FORM_SPECS`, `DISCHARGE_FOUR_FORM_SPECS`, `FOUR_FORM_SPECS_BY_MODE`, and `ALL_FOUR_FORM_SPECS` share identical object definitions without duplication.
- Add `SIGN_DISCHARGE_FOUR_FORMS: "SIGN_DISCHARGE_FOUR_FORMS"` to `MESSAGE_TYPES`.

### Step 2: Upgrade `extension/src/shared/referral-domain.js`
- Import `DISCHARGE_FOUR_FORM_SPECS`, `ALL_FOUR_FORM_SPECS`, `FOUR_FORM_SPECS_BY_MODE`, `DISCHARGE_MODES`, `PRESCRIPTION_FORM_CODE` from `./constants.js` and `normalizeDischargeMode` from `./discharge-domain.js`.
- Add `getFourFormSpecsForMode(dischargeMode)` and `selectModeForms(phieuInPayload, specs = REFERRAL_FOUR_FORM_SPECS)`.
- Refactor `extractFourFormStatuses` to parse all 5 forms in `ALL_FOUR_FORM_SPECS`, compute per-mode summary counts via a single parameterized helper `summarizeModeFormCounts(forms, specs)`, and populate `modeSummaries` alongside mode-scoped `signedFormsCount` / `existingFormsCount` / `allFourSigned`.
- Implement `computeFourFormsDisplay(state)` supporting both `RA_VIEN` and `CHUYEN_TUYEN`, and route `computeReferralFourFormsDisplay(state)` through it (defaulting omitted `dischargeMode` to `CHUYEN_TUYEN`).

### Step 3: Refactor `extension/src/shared/ui-helpers.js`
- Cleanly remove `mucA` / `"Thiếu Mục A [HC]"` / `mucABadge` from `computeCoverSheetDisplay`.
- Export `computeMucADisplay(state)` handling loading, unchecked, error, missing, unsigned (`"Thiếu Mục A [HC]"`), and signed states.

### Step 4: Write the Phase 01 Single Verification Test
- Create `extension/test/v53-phase-01-mode-domain-and-view-models.test.mjs` covering:
  1. Module purity static check (zero `window`/`document`/`chrome` in `constants.js`, `referral-domain.js`, `ui-helpers.js`) + constant shapes (`P025`, `DISCHARGE_FOUR_FORM_SPECS`, `FOUR_FORM_SPECS_BY_MODE`, `MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS`).
  2. `selectModeForms` / `extractFourFormStatuses` on `P025` (single Rx, multi-Rx 1/2 & 2/2, missing `P1324` as in BN `566701`, missing `P025`, simultaneous `P054` + `P025` extraction with `modeSummaries`).
  3. `computeFourFormsDisplay` full state matrix for both `RA_VIEN` (`"4 tờ Ra viện"`, `"Gán kí 4 tờ ra viện"`, `"Thiếu P025"`, `"P025: Chưa có đơn"`, multi-Rx progress, strict 4/4 lock) and `CHUYEN_TUYEN` (`"4 tờ Chuyển tuyến"`, `"Gán kí 4 tờ chuyển tuyến"`, `"Thiếu P054"`).
  4. `computeCoverSheetDisplay` decoupling (signed `P478` + `P116` returns `"Đã gán ký"` `badge-ok` even when `mucA` is unsigned) and full `computeMucADisplay` state matrix (`loading`, `unchecked`, `error`, `missing`, `unsigned -> "Thiếu Mục A [HC]"`, `signed -> "Đã ký"`).

---

## Files to Create / Modify

- **Modify:** `extension/src/shared/constants.js` — Add `P025` constants, `DISCHARGE_FOUR_FORM_SPECS`, `FOUR_FORM_SPECS_BY_MODE`, `ALL_FOUR_FORM_SPECS`, and `MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS`.
- **Modify:** `extension/src/shared/referral-domain.js` — Add `getFourFormSpecsForMode`, `selectModeForms`, 5-form extraction + `modeSummaries` in `extractFourFormStatuses`, and `computeFourFormsDisplay`.
- **Modify:** `extension/src/shared/ui-helpers.js` — Decouple `Mục A [HC]` out of `computeCoverSheetDisplay` and export `computeMucADisplay`.
- **Create (Test Only):** `extension/test/v53-phase-01-mode-domain-and-view-models.test.mjs` — Single comprehensive file-based test for Phase 01.

---

## Dependencies

- Existing `v5.2` codebase at current workspace HEAD.

---

## Constraints

- Keep `computeReferralFourFormsDisplay` and `extractFourFormStatuses` backwards compatible when called without `dischargeMode` / `mode` (default `CHUYEN_TUYEN`).
- Never introduce `window`, `document`, or `chrome.*` dependencies into `constants.js`, `referral-domain.js`, or `ui-helpers.js`.
- **Single-Test Rule:** Do **not** create or run more than one test file for Phase 01. Run **only** `node --test --import ./extension/test/setup.mjs extension/test/v53-phase-01-mode-domain-and-view-models.test.mjs` and stop for review.

---

## Acceptance Criteria

1. `DISCHARGE_FOUR_FORM_SPECS` contains `[P036, P060, P1324, P025]` with `P025` (`don_thuoc`, `124`, `multiItem: true`, `responseShape: "array"`, `permissionId: 3`).
2. `extractFourFormStatuses` extracts all 5 form statuses (`P036`, `P060`, `P1324`, `P054`, `P025`) in one pass and computes exact per-mode `modeSummaries` (`allFourSigned` requires all 4 forms present & signed).
3. `computeFourFormsDisplay` returns exact `RA_VIEN` and `CHUYEN_TUYEN` titles, 4 sub-badges, `"Thiếu P025"` / `"P025: Chưa có đơn"` warnings, and strict 4/4 button locks.
4. `computeCoverSheetDisplay` no longer emits `"Thiếu Mục A [HC]"` or `mucABadge`; `computeMucADisplay` accurately handles all 6 states.
5. `extension/test/v53-phase-01-mode-domain-and-view-models.test.mjs` passes 100%.
