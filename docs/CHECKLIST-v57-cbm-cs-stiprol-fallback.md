# Live-HIS Manual QA Checklist — v5.7 Stiprol Fallback Substitution in `Thuốc cbm cs`

**Environments:**
- `http://10.212.1.100:2320` (Hospital LAN HIS)
- `https://his.vdug.org` (Public HIS domain)

**Scope:** Popup (`popup.html` / `popup.js`) and Shadow DOM Floating Widget (`floating-widget.js` / `content-main.js`) Tab 2 (`Làm Hội chẩn` -> `Chuẩn bị mổ cột sống`) across inpatient detail (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`) and consultation detail (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/{id}`) routes.

---

## 1. Fallback Substitution (`Agatop - 133ml` Out of Stock -> `Stiprol - 6.75g/9g`)

Run on both `http://10.212.1.100:2320` and `https://his.vdug.org`:

- [ ] **Preconditions (`IDLE -> CARE_CREATED -> ENEMA_ORDERED`):**
  1. Open Tab 2 (`Làm Hội chẩn`) in Popup or Floating Widget on an inpatient chart where `Agatop - 133ml` (`46161`) has `soLuongKhaDung: 0` in `Kho lẻ thuốc nội trú` (`KL`) and `Stiprol - 6.75g/9g` (`46119`) is in stock (`>= 1`).
  2. Click **`Chăm sóc cấp 2`**, then click **`Thụt tháo`** (`09090090`) to reach `Bước 3/3: Chờ Thuốc & ký`.
- [ ] **Single-Batch Prescribing & Payload Verification:**
  1. Open Chrome DevTools -> **Network** (filter `his/v1`) and click **`Thuốc cbm cs`**.
  2. Confirm `PUT /api/his/v1/kho-ton-kho/tong-hop?page=0&size=50` for `timKiem: "stip"` omits **both** `boChiDinhId` and `theoSoLuongTonKho`.
  3. Confirm `POST /api/his/v1/nb-dv-thuoc/tinh-tien`, `POST /api/his/v1/nb-dv-thuoc/tuong-tac-thuoc`, and `POST /api/his/v1/nb-dv-thuoc` each send **one batched array** containing `Seduxen - 5mg` (`46074`) + `Stiprol - 6.75g/9g` (`46119`) with `loaiDonThuoc: 20`.
  4. Confirm the `Stiprol` item sends `duongDungId: 29`, `nbDichVu.chiDinhDichVuKemTheo: true`, `soLuong: 1`, `soLuong1Lan: 1`, `soLan1Ngay: 1`, `soNgay: 1`, and `cachDung: "Thụt hậu môn - trực tràng ngày 1 lần, mỗi lần 1 tuýp"`.
  5. Confirm **0 requests** are issued to `kiem-tra-tuoi-thuoc` or `kiem-tra-trung-nhom-thuoc`.
- [ ] **Clinical Result, Signing & Yellow Status (Zero Reload):**
  1. On the HIS treatment sheet (`Tab 2 - Thuốc`), confirm `Seduxen - 5mg` (`KLHT`) and `Stiprol - 6.75g/9g` (`KLO2`, `Thụt hậu môn - trực tràng ngày 1 lần, mỗi lần 1 tuýp`) are present without reloading the page.
  2. Confirm `Ý kiến trưởng khoa` is set to **`"Đồng ý"`** and level-1 **`P088`** (`EMR_BA077` / `baoCaoId: 369`) is signed (never `P058`).
  3. Confirm both **Popup (`#preop-status`)** and **Floating Widget (`.preop-status-slot`)** show **yellow warning styling (`status-warning`)**:
     - Headline: `Đã kê thuốc thay thế (Agatop hết kho → Stiprol) & ký P088:`
     - Detail: `Agatop - 133ml hết tồn kho — đã thay thế bằng Stiprol - 6.75g/9g`
  4. Confirm stage transitions to `Đã xong 3 bước CBM` across both Popup and Floating Widget via `PREOP_PIPELINE_UPDATED`, and the HIS page **never reloads**.

---

## 2. Anti-Duplication Guard (`Agatop - 133ml` Back in Stock)

- [ ] **In-Stock Order Set (`Agatop >= 1`):**
  1. Test on a patient/warehouse where `Agatop - 133ml` (`46161`) has `soLuongKhaDung >= 1`.
  2. Run `Chăm sóc cấp 2` -> `Thụt tháo` -> **`Thuốc cbm cs`**.
  3. Confirm DevTools Network shows **0** `PUT kho-ton-kho` calls with `timKiem: "stip"` and **0** `GET /dm-dv-kho/46119` calls.
  4. Confirm **only** `Agatop - 133ml` and `Seduxen - 5mg` are prescribed (**no** `Stiprol`), `P088` is signed, and status renders **green success** (`status-ok`).

---

## 3. Interruption Recovery, Dual-OOS & Fail-Closed Guards

- [ ] **Retry After Network Interruption Never Duplicates `Stiprol`:**
  1. Simulate offline / 502 error right after `POST /nb-dv-thuoc` succeeds (before `P088` `trinh-ky` completes) — stage remains `ENEMA_ORDERED`.
  2. Restore network and click **`Thuốc cbm cs`** again.
  3. Confirm **0** additional `PUT kho-ton-kho` (`timKiem: "stip"`) or `POST /nb-dv-thuoc` calls occur, `Stiprol` is **not duplicated** on the sheet, `P088` signing finishes cleanly, and stage becomes `COMPLETED`.
- [ ] **Fail-Closed Lookup Error:**
  1. Simulate network/500 failure during `PUT /api/his/v1/kho-ton-kho/tong-hop` (`timKiem: "stip"`).
  2. Confirm **0** `POST /nb-dv-thuoc` or `P088` `trinh-ky` calls run, a **red error** renders, and stage stays `ENEMA_ORDERED` for safe retry.
- [ ] **Dual Out-of-Stock & All-Out-of-Stock (`OUT_OF_STOCK_ALL`):**
  1. When `Agatop: 0`, `Stiprol: 0`, `Seduxen > 0`: confirm `Seduxen` is prescribed, `P088` is signed, and **yellow warning** lists both `Agatop - 133ml hết tồn kho` and `Stiprol - 6.75g/9g hết tồn kho`.
  2. When all 3 (`Seduxen`, `Agatop`, `Stiprol`) have `0` stock: confirm `OUT_OF_STOCK_ALL` halts before `P088` signing with **red error** and keeps `ENEMA_ORDERED`.
- [ ] **Cross-Origin Isolation (`10.212.1.100:2320` <-> `https://his.vdug.org`):**
  - Confirm pre-op pipeline state and tokens remain strictly isolated per HIS origin, and zero HIS API calls occur on `/quan-ly-noi-tru/danh-sach-nguoi-benh`.
