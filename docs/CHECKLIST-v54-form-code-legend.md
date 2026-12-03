# Live-HIS Manual QA Checklist — v5.4 Collapsible Form Code Legend & Badge Tooltips

**Environments:**
- `http://10.212.1.100:2320` (Hospital LAN HIS)
- `https://his.vdug.org` (Public HIS domain)

**Scope:** Tab 1 (`Ra viện / Chuyển tuyến`) in both **Extension Popup** and **Floating Widget (Shadow DOM)**.

---

## 1. Collapsed Default & 5-Code Legend Grid

- [ ] **Popup (Tab 1):** Open the toolbar popup on an inpatient page (`quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/...`). Confirm `<details id="form-legend">` appears at the bottom of Tab 1 (below the 4-form section), **collapsed by default** on a fresh profile, showing `Chú thích mã phiếu (P036, P060, P1324, P025, P054)`.
- [ ] **Floating Widget (Tab 1):** Click the bottom-left Speed Dial button to open the Floating Widget card. Confirm the same `<details class="form-legend">` appears at the bottom of Tab 1, **collapsed by default**.
- [ ] **Expanded Content:** Click the summary line in both Popup and Floating Widget. Confirm a 2-column grid opens with monospace code pills on the left and Vietnamese names on the right:
  - `P036` — `Giấy ra viện`
  - `P060` — `Giấy chứng nhận PT`
  - `P1324` — `Giấy hẹn khám`
  - `P025` — `Đơn thuốc (Ra viện)`
  - `P054` — `Giấy chuyển tuyến (Chuyển tuyến)`
- [ ] Confirm `P478`, `P116`, `P123`, and `P205` are **not** included in this legend.

## 2. Persistence Across Reload & Cross-Surface Sync

- [ ] Expand the legend in the **Popup**, close the popup, and reopen it → confirm the legend stays **expanded** (`formLegendOpen: true` in `chrome.storage.local`).
- [ ] With the **Floating Widget** open on the HIS page, open the **Popup** and toggle the legend → confirm the Floating Widget legend updates live (via `chrome.storage.onChanged`) without page reload.
- [ ] Toggle the legend in the **Floating Widget** and reload the HIS page (`F5`) → confirm the Floating Widget restores the persisted open/closed state.
- [ ] Confirm **0 HIS network requests** are triggered in DevTools Network tab when expanding/collapsing the legend or mounting the Floating Widget.

## 3. Hover `title` Tooltips on Sub-Badges (Both Modes)

- [ ] In **Ra viện** mode, hover each visible sub-badge (`P036`, `P060`, `P1324`, `P025`) in both Popup and Floating Widget → confirm native tooltip shows `<Code> — <Vietnamese Label>: <Status>` (e.g. `P025 — Đơn thuốc: Chưa có đơn` or `P025 — Đơn thuốc: 1/1 đã ký`).
- [ ] Switch to **Chuyển tuyến** mode (`Tạm thời` or Settings default) and hover each visible sub-badge (`P036`, `P060`, `P1324`, `P054`) in both Popup and Floating Widget → confirm `P054` tooltip updates accurately (e.g. `P054 — Giấy chuyển tuyến: Đã ký` / `Chưa tạo`).

## 4. `720p` / `768p` Viewport Scroll Ergonomics

- [ ] On a `1280×720` or `1366×768` viewport, open the Floating Widget card:
  - When collapsed, the legend adds only 1 compact line and does not crowd Tab 1 actions.
  - When expanded, `.card` scrolls smoothly inside the card container without clipping or overlapping the Speed Dial launcher.
