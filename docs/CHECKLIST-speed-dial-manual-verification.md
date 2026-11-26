# Manual Live-HIS Verification Checklist: Bottom-Left Vertical Speed Dial (v4.1)

**Target Environment:** Chrome `Load unpacked` (`extension/`) on live HIS (`http://10.212.1.100:2320`)

## 1. Bottom-Left Placement & Non-Overlap
- [ ] Navigate to an inpatient detail page (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`).
- [ ] Confirm `#his-surgery-helper-root` appears at the **bottom-left** (`left: 24px`, `bottom: 24px`) as a single `48px × 48px` circular launcher button (`.fab-launcher-btn`).
- [ ] Confirm the Speed Dial is **collapsed by default** (`.fab-bar` hidden, `.card` hidden) and no background API requests are fired on page load.
- [ ] Confirm the bottom-left launcher does not overlap critical HIS left sidebar navigation items or bottom action bar buttons.

## 2. Click-Only Expansion & Vertical Stack
- [ ] Hover over `.fab-launcher-btn` — confirm tooltip `"Mở công cụ HIS"` appears and the Speed Dial **does not** auto-open on hover.
- [ ] Click `.fab-launcher-btn` — confirm the 3 pill buttons animate smoothly upward (`flex-direction: column`, left-aligned):
  - Top: `Tạo & Ký Chuyển tuyến` (`.fab-referral-btn`)
  - Middle: `Gán ký Tờ bìa` (`.fab-cover-btn`)
  - Bottom: `PT mới nhất` (`.fab-btn`)
- [ ] Confirm launcher morphs to `✕` (`aria-expanded="true"`, tooltip `"Thu gọn công cụ HIS"`).

## 3. Sticky-Open Multi-Action Workflow
- [ ] With Speed Dial open, click `PT mới nhất` — confirm `.card` opens above the Speed Dial with P114 surgery info while the 3 Speed Dial buttons remain expanded.
- [ ] Click `Gán ký Tờ bìa` and `Tạo & Ký Chuyển tuyến` sequentially — confirm `.card` updates each section and the Speed Dial stays expanded until you explicitly click `✕`.
- [ ] Click `✕` on `.fab-launcher-btn` — confirm the 3 pill buttons collapse while `.card` remains open if you were viewing/copying data.

## 4. Compact Viewport Hardening (720p / 768p)
- [ ] Resize browser window to a compact laptop/hospital monitor height (e.g., `1280×720` or `1366×768`) with both the 3-button Speed Dial and `.card` expanded.
- [ ] Confirm `.card` never clips off the top edge of the viewport (`max-height: calc(100vh - 220px)`), scrolls internally (`overflow-y: auto`), keeps `.card-header` (`↻` / `×`) sticky at the top, and does not scroll the underlying HIS page (`overscroll-behavior: contain`).

## 5. `Escape` Key Isolation with HIS `Thông tin ra viện` Modal
- [ ] Open the HIS `Thông tin ra viện` modal, then expand both the Speed Dial and `.card`.
- [ ] Focus inside `#his-surgery-helper-root` and press `Escape` once — confirm only the Speed Dial collapses (`.card` and `Thông tin ra viện` remain open).
- [ ] Focus inside `.card` and press `Escape` a second time — confirm `.card` closes while `Thông tin ra viện` **remains open**.

## 6. SPA Navigation Reset
- [ ] With Speed Dial and `.card` open on patient A, navigate via HIS SPA to patient B (`/chi-tiet-nguoi-benh-noi-tru/{idB}`) — confirm Speed Dial and `.card` reset to collapsed.
- [ ] Navigate away from inpatient detail to a list/home route — confirm `#his-surgery-helper-root` hides completely.
