# Live Chrome QA Checklist — v5.9 CBM Bơm xi măng & Popup-Only Architecture

**Origins under test:**
- LAN HIS Web + API: `http://10.212.1.100:2320` -> `http://10.212.1.100:2301`
- External HIS: `https://his.vduh.org`

> Run the checks below in Chrome with DevTools Network + Elements open after loading the unpacked extension from `extension/`.

---

## 1. Headless Content Script (Zero Floating Widget & Zero Idle Traffic)
- [ ] **Check 1.1 (`/danh-sach` & Patient Detail routes on both `http://10.212.1.100:2320` and `https://his.vduh.org`):**
  - Open DevTools -> Elements: verify `#his-surgery-helper-root`, `#his-discharge-floating-root`, and `.his-widget-launcher` do **not** exist in the DOM on any HIS page.
  - Open DevTools -> Network: verify **0** idle extension RPC/API requests fire upon page load or SPA navigation until the Toolbar Popup is opened or an action is clicked.
- [ ] **Check 1.2 (Reload & Bearer Token Capture):**
  - Press `F5` on both `http://10.212.1.100:2320` and `https://his.vduh.org`.
  - Open the Toolbar Popup -> verify the origin chip (`10.212.1.100` or `his.vduh.org`) and clinician signer display load cleanly with `#auth-error-banner` hidden.

---

## 2. Tab 2 — CBM Bơm xi măng (4th Button & Single-Click Pipeline)
- [ ] **Check 2.1 (Fresh `IDLE` -> `CBM Bơm xi măng` on `http://10.212.1.100:2320` & `https://his.vduh.org`):**
  - Open Toolbar Popup -> Tab 2 **Làm Hội chẩn** -> **Chuẩn bị trước mổ (CBM)**.
  - Verify all 4 CBM buttons are visible: `Chăm sóc cấp 2`, `Thụt tháo`, `Thuốc cbm cs`, and **`CBM Bơm xi măng`**.
  - On an `IDLE` patient with stocked Order Set `21605` non-enema items (`Seduxen`, etc.), click **`CBM Bơm xi măng`**.
  - Verify in DevTools Network:
    - Creates Level-2 Care sheet (`POST /api/his/v1/nb-to-dieu-tri`) matching selected template (`Mổ lưng` / `Mổ cổ`) and selected Care date.
    - Fetches/orders Order Set `21605` items **excluding** `Agatop` (`46161` / `26.13124.4`) and `Stiprol` (`46119` / `26.13062.4`).
    - Fires **0** `Enema` (`09090090`) order requests and **0** `Stiprol` (`46119`) stock/order requests.
    - Signs `"Đồng ý"` (`PATCH /api/his/v1/nb-to-dieu-tri/{id}`), calls `PUT /api/his/v1/nb-dich-vu/stt-hien-thi`, and signs `P088` (`POST /api/his/v1/nv-lich-su-ky/trinh-ky`).
  - Verify UI: stage badge updates to `Đã xong 3 bước CBM`, **all 4 CBM buttons** lock (`disabled = true`), and page does not reload.
- [ ] **Check 2.2 (Mid-flow Diversion from `CARE_CREATED`):**
  - Click `Chăm sóc cấp 2` first (stops at `CARE_CREATED` with `toDieuTriId` recorded).
  - Then click **`CBM Bơm xi măng`** instead of `Thụt tháo`.
  - Verify Network issues **0 duplicate** `POST /api/his/v1/nb-to-dieu-tri` calls (reuses the existing `toDieuTriId`), completes non-enema `21605` drug ordering + `"Đồng ý"` + `PUT /stt-hien-thi` + `P088` signing, and locks all 4 CBM buttons.
- [ ] **Check 2.3 (Pre-existing `Agatop` / `Stiprol` Non-Destructive Warning):**
  - On a `CARE_CREATED` sheet where `Agatop` or `Stiprol` was already manually prescribed on HIS, run **`CBM Bơm xi măng`**.
  - Verify **yellow warning banner** (`status-warning`) alerts clinician that pre-existing `Agatop`/`Stiprol` was detected while still completing valid non-enema drugs + `P088` — and verifies **0** `DELETE` or removal mutations on those existing drugs.
- [ ] **Check 2.4 (`OUT_OF_STOCK_ALL` Fail-Closed & Retryability):**
  - When all eligible non-enema `21605` drugs have stock `0`, run **`CBM Bơm xi măng`**.
  - Verify red error banner (`OUT_OF_STOCK_ALL`), **0** `POST /api/his/v1/nv-lich-su-ky/trinh-ky` (`P088`) signing calls, stage remains recoverable (`CARE_CREATED`), and **`CBM Bơm xi măng`** stays enabled for retry once pharmacy stock is replenished.
- [ ] **Check 2.5 (v5.8 Diagnosis Fallback During Cement Care Creation):**
  - On a patient whose active sheet/summary has empty `cdSoBo` (admission diagnosis only `dsCdVaoVien` or prior-ward sheet), click **`CBM Bơm xi măng`** from `IDLE`.
  - Verify Care sheet creation resolves diagnosis via v5.8 lazy fallback (and displays yellow provenance warning in final Cement summary without duplicate `PATCH` writes unless needed on legacy empty sheet).
- [ ] **Check 2.6 (Independent `Suất ăn` Section):**
  - Both before and after `CBM Bơm xi măng` completes, verify **`Đặt suất ăn (PT00.Trưa)`** remains completely independent (enabled until ordered for the chosen date, separate date picker & order action).

---

## 3. Popup-Only Autofill, Conflict Modal & Clipboard Checks
- [ ] **Check 3.1 (`Điền thông tin ra viện` & `#his-discharge-conflict-root`):**
  - Open HIS Discharge modal ("Thông tin ra viện") with pre-filled values, open Popup -> Tab 1 -> click `Điền thông tin ra viện`.
  - Verify `#his-discharge-conflict-root` conflict prompt renders cleanly on page with `Ghi đè tất cả`, `Chỉ điền ô trống`, and `Hủy bỏ`, and leaves 0 leaked DOM/keydown listeners on confirm/cancel/Escape or navigation (`pagehide`).
- [ ] **Check 3.2 (`Điền thông tin Hội chẩn`):**
  - On a Consultation create/edit page (`/bien-ban-hoi-chan/...`), open Popup -> Tab 2 -> click `Điền thông tin Hội chẩn`.
  - Verify headless content fills consultation fields accurately without Save/Escape or page reload.
- [ ] **Check 3.3 (`clipboard.js` & Popup Copy Action):**
  - Verify Popup top patient-address `Copy` button copies the address cleanly via `clipboard.js` / clipboard write (`Đã copy!` for 1500 ms, reverts to `Copy` cleanly).

---

## 4. Sign-Off
| Check Group | `http://10.212.1.100:2320` | `https://his.vduh.org` | Reviewer | Date |
| --- | --- | --- | --- | --- |
| 1. Headless Content (0 Widget DOM / 0 Idle RPC) | [ ] | [ ] | | |
| 2. CBM Bơm xi măng (IDLE / CARE_CREATED / Warnings / OOS / Suất ăn) | [ ] | [ ] | | |
| 3. Popup Autofill, Conflict Modal & Clipboard | [ ] | [ ] | | |
