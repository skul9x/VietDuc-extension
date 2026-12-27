# Phase 02: Standalone Guide Page UI & Interactions

**Status:** ✅ Completed  
**Covers:** D1 standalone full-tab guide page, D4 complete `v5.18` clinician documentation, pure-CSS UI mockups, instant Vietnamese search, sticky TOC scroll-spy, deep-link `#hash` auto-reveal, and A4 print/PDF support

---

## 1. Objective

Build the self-contained, Light-Mode-only, full-tab Vietnamese User Guide (`extension/src/guide/guide.html`, `guide.css`, `guide.js`) so clinicians can read clear step-by-step instructions side-by-side with HIS, search instantly without Vietnamese diacritics, jump straight to any scenario or troubleshooting anchor, and print/save a clean A4 PDF for the department.

---

## 2. Scope

**In Scope:**
- `extension/src/guide/guide.html`: Complete declarative Vietnamese guide covering all `v5.18` features across 7 sections, pure HTML/CSS Popup & Conflict Modal mockups, 4-route HIS table, side-by-side 4-form table, 11-form reference table, and 8-item `<details>` troubleshooting accordion (including `#troubleshoot-session`).
- `extension/src/guide/guide.css`: Light-Mode-only design tokens synced with `popup.css`, sticky topbar & TOC sidebar, `scroll-margin-top`, responsive `< 900px` layout, pure-CSS mockups, callouts, `:focus-visible`, `@media (prefers-reduced-motion: reduce)`, standalone `[hidden]` rules, and A4 `@media print` styling.
- `extension/src/guide/guide.js`: Testable `initGuidePage(options)` controller (auto-booting in browser) implementing instant search (`/` & `Esc`), `IntersectionObserver` scroll-spy (`aria-current="location"`), mobile TOC sync, `#hash` auto-reveal + highlight, `beforeprint`/`afterprint` `<details>` expand/restore, and `pagehide` cleanup.
- `extension/test/v519-phase-02-standalone-guide-page-and-interactions.test.mjs`: Single comprehensive static-content + CSS + DOM-stub runtime test suite for Phase 02.

**Out of Scope:**
- `popup.html`, `popup.css`, or `popup.js` edits (Phase 03).
- `extension/scripts/build.mjs` updates, legacy reconciliation, or `extension/dist/` rebuild (Phase 04).
- External images, fonts, CDNs, or Dark Mode styling.

---

## 3. Requirements

### Functional
1. **Strict MV3 CSP Declarative HTML (`extension/src/guide/guide.html`):**
   - Zero inline `<script>` tags and zero inline `on*=` attributes.
   - External `<link rel="stylesheet" href="guide.css" />` and `<script type="module" src="guide.js"></script>`.
   - Semantic landmarks: `<header class="guide-topbar">`, `<aside class="guide-sidebar">` containing `<nav aria-label="Mục lục hướng dẫn">` + mobile `<select id="guide-mobile-toc">`, and `<main id="guide-main">`.
   - Topbar controls: title + `v5.19` badge, `#guide-search-input` (`type="search"`), `#guide-search-clear-btn` (`hidden` initially), `#guide-search-status` (`role="status" aria-live="polite"`), and `#guide-print-btn` (`In / Lưu PDF`).
   - Strict heading hierarchy (`<h1>` -> `<h2>` -> `<h3>`) with no skipped levels.
   - Empty search state container `#guide-search-empty` (`hidden` initially) with `#guide-search-reset-btn` (`Xóa bộ lọc`).
2. **Complete 7-Section Vietnamese Clinical Content (grounded in `v5.18`):**
   - **`#quickstart` — Bắt đầu nhanh trong 2 phút:**
     - 3-step setup: (1) Login to HIS LAN (`http://10.212.1.100:2320`) or external (`https://his.vduh.org`), (2) Check 5 roles in `⚙️ Cài đặt`, (3) Open target patient page & click Extension icon.
     - 5 clickable scenario quick-start cards jumping directly to their section (`#tab-discharge`, `#tab-discharge` referral block, `#tab-consultation` pre-op block, `#tab-consultation` consultation block, `#tab-discharge` Director L2 queue).
     - Clinical Safety Golden Rules callout: Extension **never auto-clicks Save** on Discharge or Consultation forms; Bearer tokens are strictly isolated per origin, while signing queues (`P036/P060`, `P205`) and Pre-op states **sync automatically** across LAN and `his.vduh.org`.
   - **`#overview` — Bản đồ giao diện & Môi trường hỗ trợ:**
     - Annotated **pure HTML/CSS Popup mockup** labeling Header (`origin-chip`, `?`, `⚙️`), Auth Error Banner, `Địa chỉ bệnh nhân` + `Copy prompt` (verbatim note: looks up pre-2025 63 old provinces/cities; text remains selectable for raw address copy), and the 2 Tabs.
     - **4-row HIS Supported Routes table:** Inpatient Detail (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`), Consultation Create (`.../bien-ban-hoi-chan/them-moi`), Consultation Detail (`.../bien-ban-hoi-chan/chi-tiet/...`), Outpatient Clinic Consultation (`/kham-benh/...` defaulting department to `PTCS`).
   - **`#tab-discharge` — Tab 1: Ra viện + Chuyển tuyến:**
     - Step 1: 14-field Discharge Autofill — clearly distinguish the pencil icon *"Thông tin ra viện"* vs *"Kết thúc điều trị"*, *Ra viện / Chuyển tuyến* mode, *Lưng / Cổ* template, signed XML & unsigned `.gz` `P114` support, and a **pure HTML/CSS Conflict Modal mockup** explaining the 3 choices (*Chỉ điền vào ô đang trống* / *Ghi đè tất cả* / *Hủy*).
     - Step 2: Cover Sheet `P478` (2-level: C1 logged-in doctor, C2 Director `KCV / 2202`) & Mục B `P116` (auto-fills empty diagnoses).
     - Step 3: Mục A [HC] `P123` (single synced card across both tabs, LRU-50 auto-saved drafts, auto-extracted *I. Lý do vào viện* `<= 100` chars, standard vitals + 14 default fields, `Mở Mục A [HC]`, auto-compacts to 1 row when signed).
     - Step 4: Side-by-side 4-Form comparison table — **4 tờ Ra viện** (`P036, P060, P1324, P025`) vs **4 tờ Chuyển tuyến** (`P036, P060, P1324, P054`, explicitly warning clinicians must create `P054` on HIS first — never auto-created).
     - Step 5: 2-phase Director L2 Queue (`P036, P060` C2): `Gán kí 4 tờ` auto-enqueues -> USB token digital sign C1 -> `Gán kí Thủ trưởng tất cả` at end of shift; explain pills (`P036 ✓`, `P060 chờ C1`, `Lỗi`), partial per-form retention, `+ Lưu DS` / `Gán ngay`, 1-click patient name tab open, durable 14-day / 100-patient storage.
   - **`#tab-consultation` — Tab 2: Làm Hội chẩn & Chuẩn bị mổ:**
     - Pre-op 3-step sequence: `1. Chăm sóc cấp 2` (*Mổ lưng* rigid lumbar brace / *Mổ cổ* cervical collar + multi-tier diagnosis lookup) -> `2. Thụt tháo` -> `3. Thuốc cbm cs` (order set `21605`, automatic `Agatop → Stiprol` fallback + `P088` signing).
     - Shortcut **`CBM Bơm xi măng`**: Care Level 2 + Order Set `21605` + `P088` (*Không thụt tháo · Không Agatop/Stiprol*).
     - **`Suất ăn`**: service `PT00.Trưa`, defaults to tomorrow.
     - **Consultation Autofill**: inpatient & outpatient clinic (`PTCS`), auto-selects `Hội chẩn khoa → Nặng → Hội chẩn thông qua mổ`, waits for 2-column form swap, fills fields, **never auto-clicks Lưu `[F4]`**.
     - **Trích BBHC (`P205`) & Chair L2 Batch Queue (`P205 C2`)**: C1 Secretary assign -> auto-enqueue -> C1 digital sign -> batch assign Chair (from consultation record, fallback to Settings), durable 14-day / 100-patient storage.
   - **`#settings` — Cài đặt nhân sự ký:**
     - 5-role table: *Tên trưởng khoa\**, *Thủ trưởng đơn vị\** (requires `KCV / 2202`), *Chủ trì*, *Phẫu thuật viên chính (PTV chính)*, *Thư ký* (blank = logged-in account).
     - Search HIS catalog vs manual code + name input, *Dùng giống Trưởng khoa*, *Tải lại DS*, unsaved-changes highlight.
   - **`#form-codes` — Tra cứu đầy đủ 11 mã phiếu HIS:**
     - Full reference table for **`P114`**, **`P478`**, **`P116`**, **`P123`**, **`P036`**, **`P060`**, **`P1324`**, **`P025`**, **`P054`**, **`P205`**, **`P088`** with columns: Mã phiếu, Tên phiếu, Tab / Luồng, Cấp ký & Người ký, Lưu ý đặc biệt.
   - **`#troubleshoot` — Xử lý lỗi & Câu hỏi thường gặp:**
     - 8 native `<details class="faq-item">` accordions, each tagged with `data-guide-searchable` and `data-search-keywords`:
       1. `id="troubleshoot-session"`: Mất phiên / `401` / chưa bắt được token → **F5 tải lại trang HIS**.
       2. Báo `Chờ C1` khi chạy Thủ trưởng (`P036/P060`) hoặc Chủ tọa (`P205`) → ký số C1 (USB token) xong rồi bấm chạy lại.
       3. Không thấy modal *"Thông tin ra viện"* → bấm đúng icon bút chì ở *Thông tin chung* (không phải *Kết thúc điều trị*).
       4. Báo thiếu quyền `KCV (2202)` hoặc không thấy tên Thủ trưởng → kiểm tra Mã NV trong `⚙️ Cài đặt` & *Tải lại DS*.
       5. `P054` không tự tạo khi ký 4 tờ Chuyển tuyến → tự tạo phiếu `P054` trên HIS trước.
       6. Báo *"Chưa có chẩn đoán nào trên HIS"* khi chạy Chuẩn bị mổ → nhập chẩn đoán vào viện / tờ điều trị trước.
       7. Báo *"Extension vừa được cập nhật"* → F5 tải lại trang HIS.
       8. Đóng trình duyệt hoặc đổi LAN ↔ `his.vduh.org` có mất DS chờ ký không? → Không, lưu bền 14 ngày & đồng bộ chéo.
3. **Interactive Controller (`extension/src/guide/guide.js`):**
   - Export `initGuidePage(options = {})` accepting injectable `{ doc, win, IntersectionObserverImpl }` for fast Node testing; auto-invoke when `typeof document !== "undefined" && typeof window !== "undefined"` and `#guide-main` exists.
   - Import pure helpers strictly from `./guide-search.js`.
   - **Instant Search:** index `[data-guide-searchable]` nodes once (combining `textContent` + `data-search-keywords`). On `input` event: filter items via `filterGuideEntries()`, toggle `hidden` on non-matching items (and hide parent sections with 0 visible matches), temporarily expand matching `<details>` (restoring pre-search open state when cleared), update `#guide-search-status` via `.textContent` (e.g., `"Tìm thấy N mục phù hợp"` / `"Không tìm thấy kết quả"` / `""`), toggle `#guide-search-clear-btn` and `#guide-search-empty`.
   - **Keyboard Shortcuts:** `/` focuses `#guide-search-input` when active element is not `INPUT`, `TEXTAREA`, or `SELECT`; `Esc` clears active search (or blurs `#guide-search-input` when already empty).
   - **Sticky TOC Scroll-Spy:** use `IntersectionObserver` (`rootMargin: "-15% 0px -65% 0px"`, `threshold: 0`) to mark the active section link with `aria-current="location"` and sync `#guide-mobile-toc.value`. When `IntersectionObserver` is absent, skip gracefully without throwing.
   - **Mobile TOC Change:** navigating `#guide-mobile-toc` updates hash / calls `applyHashTarget()`.
   - **Deep-Link `#hash` Auto-Reveal:** on boot and `hashchange`, sanitize hash via `normalizeGuideHash()`, find target element by ID; if target is hidden by an active search, clear search first; if target is a `<details>` or nested inside one, set `details.open = true`; scroll into view (`behavior: "auto"` when reduced motion is preferred, else `"smooth"`); apply `.is-hash-target` for ~1800ms (clearing prior timer); update TOC `aria-current="location"`.
   - **Print / Save-to-PDF Lifecycle:** clicking `#guide-print-btn` calls `win.print()`. On `beforeprint`, record all currently closed `<details>` in a `Set` and set `el.open = true` on all `<details>`; on `afterprint`, restore every recorded `<details>` to `el.open = false` and clear the `Set`.
   - **Cleanup (`pagehide`):** disconnect `IntersectionObserver`, clear highlight timer, and remove window/document listeners.

### Non-Functional
- **Light-Mode-only:** Zero `@media (prefers-color-scheme: dark)` in `guide.css`; reuse `--his-*` token palette from `popup.css`, WCAG 2.2 AA contrast `>= 4.5:1`.
- **Zero `innerHTML`:** `guide.js` never uses `innerHTML`, `outerHTML`, `eval()`, or `new Function()`.
- **Accessibility:** `scroll-margin-top` on `h2`, `section[id]`, and `details[id]`; `:focus-visible` outline rings; `@media (prefers-reduced-motion: reduce)`; semantic `aria-current="location"` styled via attribute selector; standalone `[hidden] { display: none; }` rules.
- **Print A4:** `@page { size: A4; margin: 14mm; }`, hide topbar/sidebar/search/mobile-toc/print-button/quick-jump affordances, `break-inside: avoid` on `.guide-card`, `.guide-callout`, `.faq-item`, `tr`; `break-after: avoid` on `h2`, `h3`.

---

## 4. How to Implement

1. Create `extension/src/guide/guide.html` with complete, concise, clinician-friendly Vietnamese documentation across all 7 sections, CSS-only mockups, `data-guide-searchable` + `data-search-keywords` attributes, and strict CSP compliance.
2. Create `extension/src/guide/guide.css` mirroring `popup.css` Light-Mode tokens, responsive 2-column grid, sticky chrome/TOC, mockups, callouts, badges, reduced-motion overrides, and `@media print` A4 stylesheet.
3. Create `extension/src/guide/guide.js` importing only `./guide-search.js` and implementing `initGuidePage()` with search, shortcuts, scroll-spy, hash auto-reveal, print accordion lifecycle, and `pagehide` teardown.
4. Create `extension/test/v519-phase-02-standalone-guide-page-and-interactions.test.mjs` validating static HTML/CSS/JS invariants and every interactive flow through a lightweight Node DOM stub.

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Create | `extension/src/guide/guide.html` | Declarative, CSP-compliant Vietnamese User Guide covering all `v5.18` workflows & 11 form codes |
| Create | `extension/src/guide/guide.css` | Light-Mode-only responsive 2-column design system, pure-CSS mockups & `@media print` A4 styles |
| Create | `extension/src/guide/guide.js` | Zero-`innerHTML` interactive controller (search, shortcuts, scroll-spy, hash reveal, print lifecycle) |
| Create | `extension/test/v519-phase-02-standalone-guide-page-and-interactions.test.mjs` | Single comprehensive static & interactive test suite for Phase 02 |

---

## 6. Dependencies

- Phase 01 completed (`extension/src/guide/guide-search.js`).
- Zero external libraries, fonts, or image assets.

---

## 7. Constraints

- Do not touch `extension/manifest.json`, `extension/src/popup/*`, or `extension/src/background/*` in this phase.
- Do not include real patient PII, CCCD, BHXH, or live JWT tokens anywhere in `guide.html` (use synthetic placeholders only).
- Ensure zero `@media (prefers-color-scheme: dark)` in `guide.css`.
- Ensure zero inline `<script>` / `on*=` in `guide.html` and zero `innerHTML` in `guide.js`.

---

## 8. Acceptance Criteria

1. `guide.html` documents all 7 sections, 4 HIS routes, 5 Settings roles, all 11 form codes (`P114, P478, P116, P123, P036, P060, P1324, P025, P054, P205, P088`), both CSS mockups (Popup & Conflict Modal), and all 8 FAQ items (with `#troubleshoot-session`).
2. `guide.css` is Light-Mode-only, includes sticky layout + `scroll-margin-top`, `< 900px` responsive collapse, `prefers-reduced-motion: reduce`, `:focus-visible`, standalone `[hidden]`, and `@media print` A4 rules.
3. `guide.js` handles accent-insensitive search, `/` & `Esc` shortcuts, empty state + reset, `IntersectionObserver` scroll-spy with `aria-current="location"`, `#hash` auto-opening `<details>`, `beforeprint`/`afterprint` `<details>` expand/restore, and clean `pagehide` teardown without `innerHTML`.
4. Phase 02 test suite passes 100% (0 failures, 0 skipped) once implemented.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v519-phase-02-standalone-guide-page-and-interactions.test.mjs`
- **Required Verification Coverage (`node:test` + `node:assert/strict`):**
  1. **Static HTML & CSP contract:** asserts all 7 section IDs, `#troubleshoot-session`, all 11 form codes, both mirror origins (`http://10.212.1.100:2320` and `https://his.vduh.org`), key clinical terms (`Copy prompt`, `63 tỉnh`, `CBM Bơm xi măng`, `Agatop`, `Stiprol`, `KCV`, `PTCS`, `không tự bấm Lưu`), semantic landmarks, and zero inline `<script>` / `on*=` / real JWT/PII patterns.
  2. **Static CSS & JS contract:** asserts zero `prefers-color-scheme: dark`, presence of `@media print`, `@page`, `break-inside`, `scroll-margin-top`, `prefers-reduced-motion`, `:focus-visible`, `[hidden]`, and `[aria-current="location"]` in `guide.css`; asserts zero `innerHTML` / `eval` / `new Function` in `guide.js`.
  3. **Interactive runtime behavior (`initGuidePage` with Node DOM stub):**
     - Diacritic-insensitive search (`"bom xi mang"`, `"p036"`, `"mat phien"`) hides non-matching items, updates `#guide-search-status`, expands matching `<details>`, and restores pre-search state on clear / reset.
     - Unmatched query (`"zzzzkhongco"`) shows `#guide-search-empty` and clicking `#guide-search-reset-btn` restores all sections.
     - `/` focuses `#guide-search-input` outside form controls (ignored when typing inside input); `Esc` clears active search.
     - Deep-link `#troubleshoot-session` opens the matching `<details>`, clears conflicting active search, marks TOC link `aria-current="location"`, and applies `.is-hash-target`.
     - Print button invokes `win.print()`; `beforeprint` opens all closed `<details>` and `afterprint` restores only the previously closed ones.
     - `IntersectionObserver` callback updates `aria-current="location"` and `#guide-mobile-toc.value`; `pagehide` disconnects observer and cleans up timers/listeners.
