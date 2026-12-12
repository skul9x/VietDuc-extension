# Live Chrome QA Checklist — v5.14 P205 Level-2 Chair Batch Signing Queue & Outpatient Clinic Consultation

**Origins under test:**
- LAN HIS Web + API: `http://10.212.1.100:2320` -> `http://10.212.1.100:2301`
- External HIS Web + API: `https://his.vduh.org` -> `https://api-his.vduh.org`

> Build the production MV3 bundle first with `npm --prefix extension run build` and confirm `validateDistBundle()` passes, then load or reload `extension/dist/` in `chrome://extensions` (**Developer mode** -> **Load unpacked** or **Reload**).

---

## 1. Production `extension/dist/` Build, Load & Least-Privilege Manifest Audit
- [ ] **Check 1.1 (Build & `validateDistBundle()`):**
  - Run `npm --prefix extension run build` and confirm `validateDistBundle()` succeeds with zero CSP, dynamic `import()`, or manifest errors.
- [ ] **Check 1.2 (`extension/dist/` Load & Least-Privilege Permissions):**
  - Open `chrome://extensions`, enable **Developer mode**, and load or reload `extension/dist/`.
  - Confirm `manifest.json` retains exact 4 permissions: `["activeTab", "storage", "webRequest", "clipboardWrite"]` (no `alarms`, no `tabs`).
  - Open **Details** -> **Site access** and confirm only `http://10.212.1.100:2320/*`, `http://10.212.1.100:2301/*`, `https://his.vduh.org/*`, and `https://api-his.vduh.org/*` are listed.
- [ ] **Check 1.3 (Auth Token Capture on Both Origins):**
  - Press `F5` on a HIS page on both `http://10.212.1.100:2320` and `https://his.vduh.org`, open the Toolbar Popup, and verify `#auth-error-banner` is hidden.

---

## 2. Outpatient Clinic Consultation (`/kham-benh/...?tab=0` & `?tab=4`)
- [ ] **Check 2.1 (Auto-Tab, Hidden Inpatient Sections & Zero Inpatient RPCs):**
  - Navigate to an outpatient clinic consultation page: `/kham-benh/{phongId}/{dvKhamId}/{nbDotDieuTriId}/{maHoSo}?tab=0` and also test `?tab=4`.
  - Open Toolbar Popup and DevTools Network (for the Service Worker/extension):
    - Confirm Tab 2 (**Làm Hội chẩn**) auto-activates immediately.
    - Confirm `#preop-prep-section` and `#muc-a-section` are hidden, and inpatient controls (`#autofill-btn`, Tab 1 Cover Sheet / 4-form / Director signing buttons) remain disabled.
    - Manually switch between Tab 1 (`Ra viện / Chuyển tuyến`) and Tab 2 (`Làm Hội chẩn`) and confirm **zero** inpatient-only RPCs (`nb-dot-dieu-tri/noi-tru/`, `nb-benh-an-to-bia/`, `nb-chuyen-vien/`, Pre-Op endpoints) are fired on startup or tab switches.
- [ ] **Check 2.2 (Clinic Consultation Autofill & Mandatory Spine Center Department):**
  - Open the Consultation modal/workspace on `/kham-benh/...?tab=0` (and `?tab=4`) and click **`Điền thông tin Hội chẩn`**.
  - Verify demographics load from `GET /api/his/v1/nb-dot-dieu-tri/{id}` (skipping `noi-tru/{id}`), **`Loại hội chẩn`** swaps to `Hội chẩn thông qua mổ`, and **`Mời khoa hội chẩn *`** is populated with **`TRUNG TÂM PHẪU THUẬT CỘT SỐNG`** (`id: 180`, `B015`, `PTCS`).
  - Confirm `Lưu [F4]` is never auto-clicked.

---

## 3. P205 Level-1 Sign -> Auto-Enqueue -> Crash/SW Termination Persistence -> Level-2 Batch Sign
- [ ] **Check 3.1 (P205 Level-1 Sign -> Automatic Enqueue & Inline `+ Lưu DS`):**
  - Click **`Gán ký`** on an unsigned `P205` (`Trích biên bản hội chẩn`, Level-1 `THƯ KÝ`).
  - Confirm the patient is automatically added to `#p205-l2-queue-panel` (`DS chờ ký Chủ tọa (P205 C2)`) with their consultation `chuTriId` (`CHỦ TỌA`, e.g. `BM055 - Đinh Ngọc Sơn`).
  - On another patient whose `P205` already has Level-1 signed (`signed === true`) and Level-2 unsigned (`level2Signed === false`), confirm the inline **`+ Lưu DS`** button (`#consult-extract-enqueue-btn`) appears and adds the item on click.
  - Verify row delete (`×`) and `Xóa DS` remove items cleanly (and are disabled while a batch is running).
- [ ] **Check 3.2 (MV3 Service Worker Termination / Restart Persistence — CRITICAL):**
  > **MV3 DevTools Keep-Alive Trap:** Always test Service Worker termination/crash recovery with the Service Worker DevTools window **CLOSED**. Leaving DevTools open inspecting the Service Worker artificially keeps it alive indefinitely and masks state-loss bugs!
  - Enqueue 1–2 patients in `#p205-l2-queue-panel`, then **close** all Service Worker DevTools windows.
  - Open `chrome://serviceworker-internals`, locate the extension's Service Worker, and click **Stop** / **Terminate** (or restart Chrome completely).
  - Navigate to a non-patient HIS list page (e.g., `/quan-ly-noi-tru/danh-sach-nguoi-benh` where `activePatientId === null`), open the Toolbar Popup, and confirm the queued patients persist and **`Gán ký Chủ tọa tất cả (N)`** (`#p205-l2-batch-btn`) is enabled.
- [ ] **Check 3.3 (Level-2 Batch Execution, `waiting_l1_digital` Retention & Chair Fallback):**
  - Include at least:
    1. A consultation whose Level-1 is digitally signed (`trangThai: 50` or non-empty `fileSauKy`) and Level-2 is unsigned -> confirm `POST /api/his/v1/nv-lich-su-ky/trinh-ky` `{ id, chuKySo: 2, nguoiKyId }` succeeds and removes the item from the queue.
    2. A consultation whose Level-1 is only assigned (`trangThai: 10`, no `fileSauKy`) -> confirm it is classified `waiting_l1_digital` (`Chờ ký số C1`), **kept in the queue** for later retry, and does not block subsequent items.
    3. A consultation whose `chuTriId` is absent or lacks `dsQuyenKyId=2202` -> confirm it falls back to Settings `consultationChairCode` (`Chủ trì hội chẩn`).
    4. An already Level-2 signed consultation -> confirm it is classified `already_signed` and auto-removed without `POST /trinh-ky`.

---

## 4. Dual-Origin Isolation & Sign-Off
- [ ] **Check 4.1 (LAN vs External Queue & Token Isolation):**
  - Enqueue patients on `http://10.212.1.100:2320` (`:2301`) and separately on `https://his.vduh.org` (`https://api-his.vduh.org`).
  - Confirm queues (`hisP205L2Queue::<apiOrigin>`), batch states (`hisP205L2Batch::<apiOrigin>`), and Bearer tokens remain strictly isolated per origin.

| Check Group | `http://10.212.1.100:2320` (`dist/`) | `https://his.vduh.org` (`dist/`) | Reviewer | Date |
| --- | --- | --- | --- | --- |
| 1. `extension/dist/` Build, Load & Permissions | [ ] | [ ] | | |
| 2. Clinic Consultation Auto-Tab, Zero Inpatient RPCs & `PTCS` | [ ] | [ ] | | |
| 3. P205 L1 -> Auto-Enqueue & SW Termination Persistence (DevTools CLOSED) | [ ] | [ ] | | |
| 4. Level-2 Batch Sign, `waiting_l1_digital` Retention & Dual-Origin Isolation | [ ] | [ ] | | |
