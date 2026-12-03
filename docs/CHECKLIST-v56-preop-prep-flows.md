# Live-HIS Manual QA Checklist — v5.6 Tab 2 Pre-Operative Preparation Flows

**Environments:**
- `http://10.212.1.100:2320` (Hospital LAN HIS)
- `https://his.vdug.org` (Public HIS domain)

**Scope:** Popup (`popup.html` / `popup.js`) and Shadow DOM Floating Widget (`floating-widget.js` / `content-main.js`) across inpatient detail (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`) and consultation detail (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/{id}`) routes.

---

## 1. Tab 2 Layout, Defaults & Zero-Mount-Traffic Invariant

- [ ] **Section Ordering:** Open **Tab 2 (`Làm Hội chẩn`)** in both Extension Popup and Floating Widget. Confirm **`Chuẩn bị mổ cột sống`** appears at the **top** of `#panel-consultation`, directly above `Tự động điền Hội chẩn`, `Mục A [HC]`, and `Trích biên bản hội chẩn (P205)`.
- [ ] **Initial Defaults:**
  - `Ngày y lệnh` dropdown contains 6 local calendar options (`Hôm nay`, `Ngày mai`, `+2..+5 ngày`) and defaults to **`Hôm nay` (`offset = 0`)**.
  - Segmented toggle defaults to **`Mổ lưng`** (or syncs with saved `templateCase` setting until manually changed) and supports **`ArrowLeft` / `ArrowRight`** keyboard navigation.
  - `Ngày ăn` dropdown contains 6 local calendar options and defaults to **`Ngày mai` (`offset = 1`)**.
  - Initially (`IDLE`): **`Chăm sóc cấp 2`** and **`Suất ăn`** are **enabled**; **`Thụt tháo`** and **`Thuốc cbm cs`** are **disabled**.
- [ ] **Zero Mount Traffic & Zero Page Reload:** Reload an HIS patient list page (`/quan-ly-noi-tru/danh-sach-nguoi-benh`) and confirm DevTools Network shows **0 HIS API requests** from the extension. Across all 4 pre-op actions below, confirm the HIS page **never reloads or navigates**.

---

## 2. Step 1 — `Chăm sóc cấp 2` (`Mổ lưng` | `Mổ cổ`)

- [ ] **Neck (`Mổ cổ`) & Lumbar (`Mổ lưng`) Text:**
  - Select `Mổ cổ` and click `Chăm sóc cấp 2` → verify `POST /api/his/v1/nb-to-dieu-tri` creates a `loai: 10, cheDoChamSocId: 2` sheet with `dienBienBenh`: `"BỆNH NHÂN CÓ LỊCH MỔ, NHỊN ĂN, VỆ SINH THÂN THỂ. 01 COLIER CỔ"`.
  - On another patient (or fresh session), select `Mổ lưng` and click `Chăm sóc cấp 2` → verify `dienBienBenh`: `"BỆNH NHÂN CÓ LỊCH MỔ, NHỊN ĂN, VỆ SINH THÂN THỂ. 01 ÁO NẸP CỘT SỐNG THẮT LƯNG CỨNG."`.
- [ ] **Local Timestamp Composition:** Confirm `thoiGianYLenh` uses the selected local calendar `YYYY-MM-DD` combined with current local `HH:mm:ss` (verify especially between `00:00` and `06:59` GMT+7 that the date does **not** shift back 1 day).
- [ ] **Stage Gate Transition (`IDLE -> CARE_CREATED`):** Confirm `Chăm sóc cấp 2` (plus its date dropdown & `Mổ lưng | Mổ cổ` toggle) locks (`disabled = true`), **`Thụt tháo`** becomes **enabled**, and `Thuốc cbm cs` stays **disabled**.

---

## 3. Step 2 — `Thụt tháo` (Zero Signing)

- [ ] **Order Creation (`09090090`):** Click **`Thụt tháo`** → verify `POST /api/his/v1/nb-dv-cdha-tdcn-pt-tt/tinh-tien` and `POST /api/his/v1/nb-dv-cdha-tdcn-pt-tt` attach `dichVuId: 17891` (`09090090`), matched `phongThucHienId` (e.g. `2706` for `B015.TTPT`), `quayTiepDonId`, and computed prices to the newly created `toDieuTriId`.
- [ ] **Zero Signing Calls:** Confirm **0** `phieu-in`, `to-dieu-tri/{id}`, or `POST /nv-lich-su-ky/trinh-ky` calls occur during `Thụt tháo`.
- [ ] **Duplicate Prevention:** If `09090090` already exists on that `toDieuTriId`, confirm the extension skips `POST`, shows a **yellow warning**, and unlocks **`Thuốc cbm cs`**.
- [ ] **Stage Gate Transition (`CARE_CREATED -> ENEMA_ORDERED`):** Confirm `Thụt tháo` disables and **`Thuốc cbm cs`** enables.

---

## 4. Step 3 — `Thuốc cbm cs` (Order Set `21605` + `"Đồng ý"` + `P088`)

- [ ] **Partial Stock (e.g. `Agatop - 133ml: 0`, `Seduxen - 5mg > 0`):** Click **`Thuốc cbm cs`** → confirm `Seduxen - 5mg` (`loaiDonThuoc: 20`) is prescribed, `PATCH /api/his/v1/nb-to-dieu-tri/{id}` sets `yKienTruongKhoa: "Đồng ý"`, level-1 **`P088`** (`EMR_BA077`, `baoCaoId: 369`) is signed (**never `P058`**), a **yellow warning** (`Agatop - 133ml hết tồn kho`) is displayed, and stage transitions to **`COMPLETED`**.
- [ ] **Full Stock:** When both `Agatop - 133ml` and `Seduxen - 5mg` are in stock, confirm both items are batched in `tinh-tien -> tuong-tac-thuoc -> nb-dv-thuoc` (`loaiDonThuoc: 20`), `"Đồng ý"` is applied, `P088` is signed, and status shows **green success**.
- [ ] **All Out of Stock (`OUT_OF_STOCK_ALL`):** When both items have `soLuongKhaDung: 0`, confirm the extension halts **before** `P088` signing, displays a **red error**, and keeps stage at **`ENEMA_ORDERED`** for retry.

---

## 5. Step 4 — Independent `Suất ăn` (`PT00.Trưa` + `P088`)

- [ ] **Independent Execution:** Confirm **`Suất ăn`** works at any stage (`IDLE`, `CARE_CREATED`, `ENEMA_ORDERED`, or `COMPLETED`) without altering the 3-step pipeline stage.
- [ ] **Fixed `06:00:00` + `"suất ăn"` + `PT00.Trưa` + `P088`:** Click **`Suất ăn`** (default `+1` Tomorrow) → confirm a dedicated treatment sheet is created with `thoiGianYLenh: "<YYYY-MM-DD> 06:00:00"` and `dienBienBenh: "suất ăn"`, `PT00.Trưa` (`dichVuId: 25236`, `loaiBuaAnId: 2`) is ordered with `thoiGianThucHien: "<YYYY-MM-DD>T06:00:00+07:00"`, and level-1 **`P088`** is signed.
- [ ] **Same-Date Duplicate Lock:** Confirm **`Suất ăn`** becomes disabled (`"Đã đặt Suất ăn"`) for the ordered date, and re-enables when switching `Ngày ăn` to another date.

---

## 6. Cross-Surface Sync, Auth Banner & Multi-Domain Verification

- [ ] **Popup <-> Floating Widget Live Sync:**
  - Open the Floating Widget on Tab 2 and open the Extension Popup alongside it (or run Step 1 in Popup, check Widget; run Step 2 in Widget, reopen Popup; run Step 3 in Popup).
  - Confirm `Chăm sóc cấp 2` -> `Thụt tháo` -> `Thuốc cbm cs` button states and stage badge stay synchronized across both surfaces and persist across Popup close/reopen.
- [ ] **Dual-Domain Verification (`10.212.1.100:2320` & `his.vdug.org`):** Verify pipeline state on LAN does not leak onto `https://his.vdug.org` and vice versa.
- [ ] **Auth Error Recovery & Narrow Viewport (`1280×720` / `1366×768`):** With an expired/missing token, confirm `auth-error-banner` surfaces (`Chưa có token — hãy F5 trang HIS`) and clears on the next successful HIS RPC after pressing `F5`. Confirm no horizontal clipping on `720p` / `768p` viewports and zero regression across Tab 1 (`Ra viện ↔ Chuyển tuyến`, `P478 + P116`, `4 tờ`, legend) and Tab 2 (`Tự động điền Hội chẩn`, `Mục A [HC]`, inline `P205`).
