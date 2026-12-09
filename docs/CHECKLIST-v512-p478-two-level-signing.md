# Live Chrome QA Checklist — v5.12 Two-Level `P478` Signing & Director Two-Form Signing (`Gán kí thủ trưởng`)

**Origins under test:**
- LAN HIS Web + API: `http://10.212.1.100:2320` -> `http://10.212.1.100:2301`
- External HIS (same-origin API): `https://his.vduh.org` -> `https://his.vduh.org/api/his/v1/*`

> Build the production MV3 bundle first with `npm --prefix extension run build` and confirm `validateDistBundle()` passes, then load or reload `extension/dist/` in `chrome://extensions` (**Developer mode** -> **Load unpacked** or **Reload**).

---

## 1. Production `extension/dist/` Build, Load & Site Access Audit
- [ ] **Check 1.1 (Build & `validateDistBundle()`):**
  - Run `npm --prefix extension run build` and confirm `validateDistBundle()` succeeds with zero CSP or manifest errors.
- [ ] **Check 1.2 (`extension/dist/` Load & Least-Privilege Site Access):**
  - Open `chrome://extensions`, enable **Developer mode**, and load or reload `extension/dist/`.
  - Open **Details** -> **Site access** and confirm only `http://10.212.1.100:2320/*`, `http://10.212.1.100:2301/*`, and `https://his.vduh.org/*` are listed.
- [ ] **Check 1.3 (Auth Token Capture on Both Origins):**
  - Press `F5` on a patient detail page on both `http://10.212.1.100:2320` and `https://his.vduh.org`, open the Toolbar Popup, and verify **`Đã kết nối HIS`** with `#auth-error-banner` hidden.
  - Configure **`Thủ trưởng đơn vị*`** (`hospitalDirectorCode`, e.g., `VD01207`) in Popup **⚙️ Cài đặt**.

---

## 2. Surgical Cover Sheet `P478` Two-Level Signing (`L1 -> L2 -> Mục B P116`)
- [ ] **Check 2.1 (Fresh `0 -> 2` Flow on `P478` + `Mục B P116`):**
  - Open a patient with unsigned `P478` (`soCapKy: 2`) and unsigned `P116`.
  - Verify initial Popup display: `#cover-sheet-p478-badge` shows `P478: Chưa ký`, `Người ký:` previews `Cấp 1: <user> · Cấp 2: <Thủ trưởng đơn vị*>`.
  - Click **Gán ký Tờ bìa BA + Mục B**. Verify network calls execute in order: `P478` Level 1 (`chuKySo: 1`), `GET /nb-benh-an-to-bia/{id}`, `PUT /nb-benh-an-to-bia/{id}`, `P478` Level 2 (`chuKySo: 2`, `quyenKyId: 2202`), then `Mục B (P116)` Level 1.
  - Verify Popup locks button to `Đã gán ký`, `#cover-sheet-p478-badge` shows `P478: Đã ký (2/2)`, `#cover-sheet-mucb-badge` shows `Mục B (P116): Đã ký`, and `Người ký:` displays both `Cấp 1: ... · Cấp 2: ...`.
- [ ] **Check 2.2 (`1 -> 2` Resume Flow — Existing Level 1 by Same or Another Clinician):**
  - Open a patient where `P478` Level 1 is already signed (including by a different clinician) and Level 2 is unassigned.
  - Verify `#cover-sheet-p478-badge` shows `P478: 1/2 cấp` and the sign button remains enabled.
  - Click **Gán ký Tờ bìa BA + Mục B**: verify Level 1 is skipped, Level 2 resumes using existing `lichSuKyId`, and `#cover-sheet-p478-badge` updates to `P478: Đã ký (2/2)`.
- [ ] **Check 2.3 (`soCapKy === 1` Adaptation):**
  - Open a patient/report configuration where `P478` has `soCapKy === 1`.
  - Verify Level 2 and `dsQuyenKyId=2202` lookup are skipped, `#cover-sheet-p478-badge` shows `P478: Đã ký`, and signing locks cleanly at `1/1`.
- [ ] **Check 2.4 (Non-Blocking Level 2 Partial Continuation into `Mục B P116`):**
  - Temporarily configure an invalid or non-KCV `Thủ trưởng đơn vị*` code on a fresh `0/2` patient and click **Gán ký Tờ bìa BA + Mục B**.
  - Verify `P478` Level 1 succeeds, Level 2 fails with a clear warning (`partial: true`), **`Mục B (P116)` STILL executes and signs**, and `#cover-sheet-p478-badge` stays resumable at `P478: 1/2 cấp`.
  - Restore a valid `KCV / 2202` director code and click again: verify ONLY `P478` Level 2 runs with **0 duplicate** Level 1 or `P116` writes, reaching `P478: Đã ký (2/2)` and `Đã gán ký`.

---

## 3. Director Two-Form Signing (`Gán kí thủ trưởng` — `P036` & `P060` Level 2)
- [ ] **Check 3.1 (0 Extra RPC Hydration & Shared Placeholder Guard):**
  - Open Popup on a patient where `P036` and `P060` are digitally signed at Level 1 (`trangThai: 50`) and HIS pre-created an empty Level-2 placeholder (`{ chuKySo: 2, nguoiKyId: null, trangThai: 10 }`).
  - Confirm `#director-sign-group` renders inside `#referral-section` beneath the 4-form button with **0 extra RPCs** beyond `GET_REFERRAL_STATUS`, and `#director-sign-btn` is enabled (placeholder is NOT misread as signed).
- [ ] **Check 3.2 (Normal `P036` + Multi-Item `P060` Execution & Lock):**
  - Click **Gán kí thủ trưởng** on a patient with `P036` + 1 or multiple `P060` surgical items.
  - Verify `POST /api/his/v1/nv-lich-su-ky/trinh-ky` sends minimal payload `{ id: lichSuKyId, chuKySo: 2, nguoiKyId }` for `P036` and every unsigned `P060` item.
  - Confirm button locks to `Đã gán kí thủ trưởng` when all existing `{P036, P060}` items have Level 2 assigned.
- [ ] **Check 3.3 (Missing `P060` Non-Surgical Patient):**
  - Open a non-surgical patient having `P036` and no `P060` items.
  - Click **Gán kí thủ trưởng**: verify missing `P060` is silently skipped without error, `P036` Level 2 succeeds, and button locks cleanly.
- [ ] **Check 3.4 (Decision `3B` Unsigned/Non-Digital L1 Gate & `4C` Partial Continuation):**
  - On a patient where `P036` has Level 1 only assigned (`trangThai: 10`, not digitally signed) while `P060` is digitally signed (`trangThai: 50`), click **Gán kí thủ trưởng**.
  - Verify `P036` is blocked upfront (`LEVEL1_NOT_DIGITALLY_SIGNED`, zero `POST /trinh-ky` for `P036`), while `P060` Level 2 **still completes** (`4C` continuation) and `#director-sign-status` displays the item-level warning cleanly.
- [ ] **Check 3.5 (`Ra viện` vs `Chuyển tuyến` Mode Parity):**
  - Toggle between `Ra viện` and `Chuyển tuyến` in Tab 1: confirm `#director-sign-group` remains visible, synchronized, and functional in both modes.

---

## 4. Dual-Origin Isolation Verification
- [ ] **Check 4.1 (Parallel Tab Isolation):**
  - Open `http://10.212.1.100:2320` in Tab A and `https://his.vduh.org` in Tab B simultaneously.
  - Verify `P478` Level 2 and `Gán kí thủ trưởng` calls on Tab A target `http://10.212.1.100:2301/api/his/v1/*` and on Tab B target `https://his.vduh.org/api/his/v1/*`, with independent `dsQuyenKyId=2202` caches and Bearer tokens.

---

## 5. Sign-Off
| Check Group | `http://10.212.1.100:2320` (`dist/`) | `https://his.vduh.org` (`dist/`) | Reviewer | Date |
| --- | --- | --- | --- | --- |
| 1. `extension/dist/` Build, Load & Site Access | [ ] | [ ] | | |
| 2. `P478` Two-Level (`0→2`, `1→2`, `soCapKy===1`, Partial L2→P116) | [ ] | [ ] | | |
| 3. `Gán kí thủ trưởng` (`P036`+Multi `P060`, Missing `P060`, `3B`/`4C`, Modes) | [ ] | [ ] | | |
| 4. Dual-Origin Isolation (`:2320/:2301` vs `https://his.vduh.org`) | [ ] | [ ] | | |
