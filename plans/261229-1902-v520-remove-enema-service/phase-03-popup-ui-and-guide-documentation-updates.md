# Phase 03: Popup 2-Step UI & User Guide Synchronization

**Status:** ✅ Completed  
**Covers:** D1/D2 Popup markup/CSS/controller updates (`#preop-enema-btn` removal, full-width Step 2 `Thuốc cbm cs`, `"Không Agatop/Stiprol"` Cement copy), standalone `guide.html` (`v5.20`), and `README.md`

---

## 1. Objective

Update all user-facing Popup UI and documentation surfaces to match the 2-step Pre-Op Spine Preparation workflow (`1. Chăm sóc cấp 2` -> `2. Thuốc cbm cs`) and retired `Thụt tháo` (`09090090`) service, ensuring clean single-row Step 2 layout, accurate `CBM Bơm xi măng` exclusion labeling (`Không Agatop/Stiprol`), synchronized `v5.20` User Guide search/content, and updated `README.md`.

---

## 2. Scope

**In Scope:**
- `extension/src/popup/popup.html`: Remove `.preop-pair-actions` and `#preop-enema-btn`, re-index `#preop-medicine-btn` to `data-step="2"` directly below `.preop-care-action-row`, update `#preop-cement-btn` `title` and `#preop-cement-note` to `Không Agatop/Stiprol`.
- `extension/src/popup/popup.css`: Remove unused `.preop-pair-actions` grid rule and add `.preop-medicine-btn { width: 100%; }`.
- `extension/src/popup/popup.js`: Remove `preopEnemaBtn` DOM lookup, `hasPreopUiElements()` branch, `syncPreopUI()` block, and click listener.
- `extension/src/guide/guide.html`: Bump version `v5.19` -> `v5.20`, update quick-start card, update `#preop-block` (`data-search-keywords`, `(1 -> 2)` heading, 2-step `<ol>`, `CBM Bơm xi măng` callout).
- `README.md`: Update lines 31–32 to describe the 2-step workflow and `CBM Bơm xi măng` without `Thụt tháo`, and update line 77 to remove stale `reception counter` cache wording (noting legacy `hisReceptionCounter::` pruning on `401`).
- `extension/test/v520-phase-03-popup-ui-and-guide-docs.test.mjs`: Single comprehensive Popup UI, controller replay, and Guide/README verification suite for Phase 03.

**Out of Scope:**
- Shared constants/domain/view-model edits (Phase 01).
- Background service / message router edits (Phase 02).
- Dead fixture deletion, legacy test reconciliation, `extension/dist/` rebuild, and QA checklist (Phase 04).

---

## 3. Requirements

### Functional
1. **`extension/src/popup/popup.html`:**
   - Replace the `<div class="preop-pair-actions"> ... </div>` block (containing `#preop-enema-btn` and `#preop-medicine-btn[data-step="3"]`) with a single full-width Step 2 button:
     ```html
     <button id="preop-medicine-btn" type="button" class="btn btn-secondary preop-btn preop-medicine-btn" data-step="2" disabled>
       Thuốc cbm cs
     </button>
     ```
   - Update `#preop-cement-btn` `title`:
     `"Chăm sóc cấp 2 + Thuốc 21605 + Ký P088 (Không Agatop/Stiprol)"`
   - Update `#preop-cement-note` inner text:
     `Không Agatop/Stiprol`
   - Preserve `#preop-care-btn[data-step="1"]`, `#preop-case-lung-btn`, `#preop-case-co-btn`, `#preop-care-date-select`, `#preop-meal-date-select`, `#preop-meal-btn`, and `#preop-status` verbatim.
2. **`extension/src/popup/popup.css`:**
   - Remove the `.preop-pair-actions { ... }` 2-column grid rule.
   - Add:
     ```css
     .preop-medicine-btn {
       width: 100%;
     }
     ```
   - Preserve `.preop-btn[data-step]`, `.preop-btn[data-step]::before` (two-declaration alt-suppressed badge), `.preop-btn.btn-secondary[data-step]::before`, `.preop-btn[data-step]:disabled::before`, `.preop-cement-group` dashed border, `.btn-cement`, `.preop-cement-note`, and all Light-Mode-only rules intact.
3. **`extension/src/popup/popup.js`:**
   - Remove `const preopEnemaBtn = $("preop-enema-btn");`.
   - Remove `preopEnemaBtn ||` from `hasPreopUiElements()`.
   - Remove the `if (preopEnemaBtn) { ... }` block from `syncPreopUI()`.
   - Remove the `preopEnemaBtn?.addEventListener("click", ...)` handler.
   - Confirm `preopCareBtn`, `preopMedicineBtn`, `preopCementBtn`, and `preopMealBtn` retain optional-safe guards, `disabled` sync, and `setBusyAttr(..., ...)`.
4. **`extension/src/guide/guide.html`:**
   - Update `<title>` from `(v5.19)` to `(v5.20)`.
   - Update `<span class="guide-version-badge">v5.19</span>` to `<span class="guide-version-badge">v5.20</span>`.
   - Update quick-start card line ~131 to:
     `<span>Chăm sóc cấp 2 → Thuốc 21605 (2 bước) hoặc 1-click Bơm xi măng.</span>`
   - Update `#preop-block`:
     - `data-search-keywords="chuan bi mo cot song cham soc cap 2 mo lung mo co thuoc cbm cs 21605 agatop stiprol p088 bom xi mang suat an pt00 trua"` (remove `thut thao`).
     - Heading: `<h3 class="guide-card-title">Chuẩn bị mổ cột sống (1 → 2), Bơm xi măng &amp; Suất ăn</h3>`.
     - Replace 3-item `<ol>` with 2-item `<ol>`:
       1. `<li><strong>1. Chăm sóc cấp 2:</strong> chọn <em>Mổ lưng</em> (áo nẹp cột sống thắt lưng cứng) hoặc <em>Mổ cổ</em> (collier cổ). Extension tự tra cứu chẩn đoán đa tầng trước khi tạo tờ điều trị.</li>`
       2. `<li><strong>2. Thuốc cbm cs:</strong> kê bộ chỉ định <code>21605</code>; tự động thay thế <strong><code>Agatop → Stiprol</code></strong> nếu hết tồn kho, rồi gán ký tờ điều trị <strong><code>P088</code></strong>.</li>`
     - Update `CBM Bơm xi măng` callout:
       `<p>Thực hiện gộp: <strong>Chăm sóc cấp 2 + Thuốc bộ <code>21605</code> + Ký <code>P088</code></strong> với quy tắc riêng: <strong>Không Agatop/Stiprol</strong>.</p>`
5. **`README.md`:**
   - Update lines 31–32 to:
     - `  - Chuỗi y lệnh 2 bước theo ngày chọn: **Chăm sóc cấp 2** → **Thuốc chuẩn bị mổ** (gói \`21605\`, tự động thay thế \`Agatop\` → \`Stiprol\` khi cần + ký \`P088\`); nút **Suất ăn** (\`PT00.Trưa\`) hoạt động độc lập theo ngày.`
     - `  - Luồng riêng **CBM Bơm xi măng** (1-click, tự loại \`Agatop\`/\`Stiprol\`).`
   - Update line 77 from:
     - `Trạng thái pipeline chuẩn bị mổ (\`hisPreopPipeline::\`) và reception counter. Tự động xóa cache khi gặp \`401\`.`
     to:
     - `Trạng thái pipeline chuẩn bị mổ (\`hisPreopPipeline::\`). Tự động xóa cache theo origin (kể cả khóa legacy \`hisReceptionCounter::\`) khi gặp \`401\`.`

### Non-Functional
- **Popup Invariants:** Zero `classList`, zero `innerHTML`, `<= 6` static ES modules, `< 500 KB` raw closure.
- **Guide CSP & Purity:** Zero inline `<script>`, zero inline `on*=` attributes in `guide.html`; zero changes needed to `guide.js` or `guide-search.js`.
- **Light-Mode-Only & WCAG 2.2 AA:** Zero `@media (prefers-color-scheme: dark)` in `popup.css`; Step 1/2 badges keep alt-suppressed `content: attr(data-step) / ""`.

---

## 4. How to Implement

1. Edit `extension/src/popup/popup.html` to remove `.preop-pair-actions` / `#preop-enema-btn`, re-index `#preop-medicine-btn` to `data-step="2"`, and update `#preop-cement-btn` `title` and `#preop-cement-note`.
2. Edit `extension/src/popup/popup.css` to remove `.preop-pair-actions` and add `.preop-medicine-btn { width: 100%; }`.
3. Edit `extension/src/popup/popup.js` to remove the 4 `preopEnemaBtn` references.
4. Edit `extension/src/guide/guide.html` to bump version to `v5.20` and synchronize quick-start card + `#preop-block`.
5. Edit `README.md` lines 31–32 and line 77.
6. Create `extension/test/v520-phase-03-popup-ui-and-guide-docs.test.mjs` covering all markup, controller, and guide-search checks.

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Modify | `extension/src/popup/popup.html` | Remove `#preop-enema-btn`/`.preop-pair-actions`, set `#preop-medicine-btn[data-step="2"]`, update Cement note/title |
| Modify | `extension/src/popup/popup.css` | Remove `.preop-pair-actions` rule and make `.preop-medicine-btn` full-width |
| Modify | `extension/src/popup/popup.js` | Remove `preopEnemaBtn` lookup, check, UI sync, and click listener |
| Modify | `extension/src/guide/guide.html` | Bump to `v5.20`, update quick-start card and `#preop-block` to 2-step flow & `Không Agatop/Stiprol` |
| Modify | `README.md` | Sync Pre-Op & Cement feature bullets (lines 31–32) and storage cache note (line 77) to 2-step flow with zero `Thụt tháo` and legacy `hisReceptionCounter::` pruning note |
| Create | `extension/test/v520-phase-03-popup-ui-and-guide-docs.test.mjs` | Single comprehensive Popup UI, controller replay, and Guide/README test suite for Phase 03 |

---

## 6. Dependencies

- Phases 01 and 02 completed (`constants.js`, `ui-helpers.js`, `preop-service.js`, `his-api-service.js`).
- Zero new runtime or dev dependencies.

---

## 7. Constraints

- Keep `extension/src/guide/guide.js`, `extension/src/guide/guide.css`, and `extension/src/guide/guide-search.js` untouched.
- Preserve `.preop-cement-group` dashed border styling regex checked by `v517-phase-03`.
- Preserve zero `classList` and zero `innerHTML` in `popup.js`.
- Keep all new/existing Popup DOM bindings optional-safe (`?.`) for minimal-DOM legacy tests.

---

## 8. Acceptance Criteria

1. `popup.html` has unique IDs, no `#preop-enema-btn` or `.preop-pair-actions`, `#preop-care-btn[data-step="1"]`, `#preop-medicine-btn[data-step="2"]`, and Cement `title`/note saying `"Không Agatop/Stiprol"` with zero `"thụt tháo"`.
2. `popup.css` has no `.preop-pair-actions`, defines `.preop-medicine-btn { width: 100%; }`, keeps Light-Mode-only tokens, `.preop-btn[data-step]::before` two-declaration rule, and `.preop-cement-group` dashed border.
3. `popup.js` contains zero references to `preopEnemaBtn`, `preop-enema-btn`, or `RUN_PREOP_ENEMA`, and preserves zero `classList` / zero `innerHTML`.
4. Live Popup controller transitions cleanly `IDLE -> CARE_CREATED -> COMPLETED` in 2 clicks (`Care` then `Medicine`), cross-locks all 3 CBM buttons at `COMPLETED` while keeping `Meal` enabled, and migrates legacy `ENEMA_ORDERED` SW state to Step 2 (`CARE_CREATED`).
5. `guide.html` shows `v5.20`, `(1 → 2)`, 2 ordered steps, `"Không Agatop/Stiprol"`, and zero `"thụt tháo"`/`"thut thao"`; `README.md` matches with zero `"Thụt tháo"` and replaces stale `"và reception counter"` with the legacy `hisReceptionCounter::` pruning note.
6. Phase 03 test suite passes 100% (0 failures, 0 skipped) once implemented.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v520-phase-03-popup-ui-and-guide-docs.test.mjs`
- **Required Verification Coverage (`node:test` + `node:assert/strict`):**
  1. **`popup.html` & `popup.css` structural contract:** verifies `#preop-enema-btn`, `data-step="3"`, and `.preop-pair-actions` are absent; verifies `#preop-care-btn[data-step="1"]`, `#preop-medicine-btn[data-step="2"]`, `.preop-medicine-btn` `width: 100%`, `#preop-cement-btn` `title` & `#preop-cement-note` equal `"Không Agatop/Stiprol"` (zero `"thụt tháo"` case-insensitive), `.preop-cement-group` dashed border preserved, and zero `prefers-color-scheme: dark`.
  2. **Live Popup controller 2-step & upgrade replay (`initPopupApp`):**
     - Fresh `IDLE`: badge `"Bước 1/2: Chờ CS cấp 2"`, Care & Cement enabled, Medicine disabled.
     - Click Care -> sends `RUN_PREOP_CARE_LEVEL2` -> returns `CARE_CREATED`: badge `"Bước 2/2: Chờ Thuốc & ký"`, Care disabled, Medicine & Cement enabled, status contains `"tiếp theo: Thuốc cbm cs"`.
     - Click Medicine -> sends `RUN_PREOP_MEDICINE` -> returns `COMPLETED`: badge `"Đã xong 2 bước CBM"`, Care/Medicine/Cement all disabled, Meal stays enabled.
     - Hydrating legacy `{ stage: "ENEMA_ORDERED", toDieuTriId: 1281905 }` -> badge `"Bước 2/2: Chờ Thuốc & ký"`, Medicine & Cement enabled.
     - Click Cement -> sends `RUN_PREOP_CEMENT` -> status displays `"(đã bỏ qua Agatop/Stiprol)"`.
  3. **`popup.js` static invariants:** zero `preopEnemaBtn`, `preop-enema-btn`, `RUN_PREOP_ENEMA`, `classList`, or `innerHTML`.
  4. **`guide.html` & `README.md` sync + live Guide search:** asserts `v5.20` in `<title>` and `.guide-version-badge`, `(1 → 2)` heading and exactly 2 `<li>` steps inside `#preop-block`, zero `"thụt tháo"` / `"thut thao"` in both `guide.html` and `README.md`, and runs `initGuidePage()` verifying queries `"bom xi mang"`, `"agatop"`, `"stiprol"`, `"21605"` match `#preop-block` while `"thut thao"` matches `0` cards.
