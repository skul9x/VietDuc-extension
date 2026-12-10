# Live Chrome QA Checklist — v5.13 Auto Fill & Sign `Mục A [HC]` (`P123` / `EMR_BA012`)

**Origins under test:**
- LAN HIS Web + API: `http://10.212.1.100:2320` -> `http://10.212.1.100:2301`
- External HIS Web + API: `https://his.vduh.org` -> `https://api-his.vduh.org`

> Build the production MV3 bundle first with `npm --prefix extension run build` and confirm `validateDistBundle()` passes, then load or reload `extension/dist/` in `chrome://extensions` (**Developer mode** -> **Load unpacked** or **Reload**).

---

## 1. Production `extension/dist/` Build, Load & Site Access Audit
- [ ] **Check 1.1 (Build & `validateDistBundle()`):**
  - Run `npm --prefix extension run build` and confirm `validateDistBundle()` succeeds with zero CSP or manifest errors.
- [ ] **Check 1.2 (`extension/dist/` Load & Least-Privilege Site Access):**
  - Open `chrome://extensions`, enable **Developer mode**, and load or reload `extension/dist/`.
  - Open **Details** -> **Site access** and confirm only `http://10.212.1.100:2320/*`, `http://10.212.1.100:2301/*`, `https://his.vduh.org/*`, and `https://api-his.vduh.org/*` are listed.
- [ ] **Check 1.3 (Auth Token Capture on Both Origins):**
  - Press `F5` on a patient detail page on both `http://10.212.1.100:2320` and `https://his.vduh.org`, open the Toolbar Popup, and verify `#auth-error-banner` is hidden.

---

## 2. Compact `#muc-a-section` UI, Auto-Grow Form & `I. Lý do vào viện:` Derivation
- [ ] **Check 2.1 (Unsigned Progressive Disclosure & Layout):**
  - Switch to Tab 2 (**Làm Hội chẩn**) on an unsigned inpatient (`P123` `trangThai: 0`).
  - Confirm `#muc-a-badge` shows `Chưa ký`, `#muc-a-info` shows `P123 · Chưa gán ký`, `#muc-a-form-body` is visible, and action bar has `Làm mục A` + compact `Mở ↗`.
- [ ] **Check 2.2 (Auto-Grow Textarea & Derived Reason):**
  - Type `Đau vùng cổ gáy, đau tăng khi vận động cột sống cổ.` into `2. Bệnh ngoại khoa:`.
  - Confirm `#muc-a-ngoai-khoa-input` grows smoothly without scrollbar clutter, `#muc-a-reason-row` appears automatically, and `#muc-a-reason-input` auto-derives `Đau vùng cổ gáy` with `(Tự tách)` state.
- [ ] **Check 2.3 (Manual Override, `↺ Tự tách` / `Esc` Revert & 100-Char Guard):**
  - Edit `#muc-a-reason-input` manually and confirm `↺ Tự tách` appears; press `Esc` (or click `↺ Tự tách`) and confirm it reverts to auto-sync.
  - Enter > 80 characters into `#muc-a-reason-input` to confirm the `xx/100` counter appears; exceed `100` characters and confirm `Làm mục A` disables (`canSubmit === false`).

---

## 3. Debounced Draft Persistence & `Xóa` Micro-Control
- [ ] **Check 3.1 (400ms Debounce + Unload Flush):**
  - Type clinical notes into `#muc-a-ngoai-khoa-input`, wait > 400ms (or close the popup immediately to trigger `visibilitychange`/`pagehide`), reopen the popup on the same patient, and confirm the draft restores with `Đã lưu nháp`.
- [ ] **Check 3.2 (`Xóa` Micro-Control):**
  - Click `Xóa` and confirm both `#muc-a-ngoai-khoa-input` and `#muc-a-reason-input` clear and the draft is removed from `chrome.storage.local["hisMucADrafts"]`.

---

## 4. End-to-End Auto-Fill & Sign (`Làm mục A` / `Ctrl+Enter`) & Signed Lock
- [ ] **Check 4.1 (Full Pipeline Execution & Progress Feedback):**
  - Enter valid `2. Bệnh ngoại khoa:` text and click **`Làm mục A`** (or press `Ctrl+Enter`).
  - Verify button progress updates (`Đang lưu...` -> `Đang gán ký...` -> `Đang xác nhận...`) and DevTools Network executes: `GET phieu-in` -> `GET /nb-benh-an-muc-a/{id}` -> `PUT /nb-benh-an-muc-a/{id}` -> `POST /nv-lich-su-ky/trinh-ky` (`baoCaoId: 463`, `chuKySo: 1`, `viTri: 1`) -> post-check `GET phieu-in`.
  - Verify `#muc-a-form-body` auto-collapses, `#muc-a-badge` shows `Đã ký`, `#muc-a-open-btn` expands to `Mở Mục A [HC]`, `#muc-a-action-status` displays the inline vitals summary (`Mạch ... · T° ... · HA .../... · Nhịp thở ...`), and the draft is cleared.
- [ ] **Check 4.2 (Server-Truth Reload & Signed Lock):**
  - Reopen Popup on the signed patient: confirm `#muc-a-form-body` and `#muc-a-run-btn` remain hidden and only `Mở Mục A [HC]` is shown.
  - Open `Mở Mục A [HC]` in HIS and confirm `I. Lý do vào viện:`, `1. Quá trình bệnh lý:`, `2. Bệnh ngoại khoa:`, `+ Thần kinh:`, `5. Tóm tắt bệnh án:` (6-line `tomtatBA.txt` wording), `chiSoSong` vitals (`canNang` preserved), and all 14 default fields match.
- [ ] **Check 4.3 (Partial-Failure Recovery):**
  - If `PUT` succeeds and `POST /trinh-ky` fails (e.g. offline/500), confirm the popup displays a partial-failure message while **preserving** the draft text, and clicking `Làm mục A` again completes signing and clears the draft.

---

## 5. Dual-Origin Isolation & Sign-Off
- [ ] **Check 5.1 (Parallel Tab Isolation):**
  - Test both `http://10.212.1.100:2320` (`:2301` API) and `https://his.vduh.org` (`https://api-his.vduh.org` API) in separate tabs and confirm zero cross-origin token or draft leakage.

| Check Group | `http://10.212.1.100:2320` (`dist/`) | `https://his.vduh.org` (`dist/`) | Reviewer | Date |
| --- | --- | --- | --- | --- |
| 1. `extension/dist/` Build, Load & Site Access | [ ] | [ ] | | |
| 2. Compact UI, Auto-Grow & Reason Derivation | [ ] | [ ] | | |
| 3. Debounced Draft Persistence & `Xóa` | [ ] | [ ] | | |
| 4. `Làm mục A` / `Ctrl+Enter` E2E & Signed Lock | [ ] | [ ] | | |
| 5. Dual-Origin Isolation & Partial-Failure Retry | [ ] | [ ] | | |
