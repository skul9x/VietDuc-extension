# Manual Live-HIS Verification Checklist: Mục A [HC] (`P123` / `EMR_BA012`) & `"Mở Mục A [HC]"`

**Target Environments (Chrome `Load unpacked` → `extension/`):**
- LAN HIS: `http://10.212.1.100:2320` (API `http://10.212.1.100:2301`)
- External HIS: `https://his.vduh.org` (same-origin API `https://his.vduh.org`)

---

## 1. Card Title, 3rd Sub-Badge & `"Mở Mục A [HC]"` Parity (Popup & Floating Widget)
- [ ] Open an inpatient detail page (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`) on both `http://10.212.1.100:2320` and `https://his.vduh.org`.
- [ ] Inspect **both** the Toolbar Popup and Floating Widget Tab 1 (`Ra viện + Chuyển tuyến`):
  - Confirm card title reads **`"Bìa BA & Mục B [HC]"`** (replacing `"Tờ bìa BA (P478) & Mục B (P116)"`).
  - Confirm the 3rd sub-badge **`Mục A [HC]`** renders beside `P478` and `Mục B (P116)`.
  - Confirm the secondary action button reads **`"Mở Mục A [HC]"`** (replacing `"Mở Tờ bìa BA"`).
- [ ] Before clicking `"Kiểm tra"` on Floating Widget Tab 1, confirm the 3rd sub-badge initially displays grey **`"Mục A [HC]: Chưa kiểm tra"`** (`badge-muted`) with **0** mount-time RPCs.

---

## 2. Mục A [HC] (`P123`) State Matrix & Decoy Exclusion
- [ ] **Signed `P123` (e.g., surgical inpatient `587722`):**
  - Trigger status check (open Popup or click `"Kiểm tra"` on Floating Widget).
  - Confirm sub-badge shows green **`"Mục A [HC]: Đã ký"`** (`badge-ok`, short label without signer name).
  - Confirm unrelated decoys (`P117` Mục A - Bệnh án chung, `P035` Bìa quyển HSBA, `P126` Mục B, eye Mục A `P661`/`P647`/`P627`/`P704`) are ignored.
- [ ] **Unsigned `P123` + Signed `P478` & `P116`:**
  - On a surgical inpatient where `P478` and `P116` are both signed (`allSigned === true`) while `P123` exists and is unsigned (`trangThai: 0`):
    - Confirm `Mục A [HC]` sub-badge shows yellow **`"Mục A [HC]: Chưa ký"`** (`badge-warn`).
    - Confirm the card header badge displays yellow **`"Thiếu Mục A [HC]"`** (`badge-warn`).
    - Confirm the `"Gán ký Tờ bìa BA + Mục B"` sign button is still **locked (`disabled`, `"Đã gán ký"`)** — signing lock remains strictly independent of `P123`.
- [ ] **Missing `P123` (non-surgical / other specialty record):**
  - On a patient without `P123` in `phieu-in` (`200` and `201`):
    - Confirm sub-badge shows grey **`"Mục A [HC]: Không có"`** (`badge-muted`).
    - Confirm header badge displays green **`"Đã gán ký"`** (`badge-ok`) when `P478` + `P116` are signed.
    - Confirm **`"Mở Mục A [HC]"`** remains **enabled** (`disabled === false`).

---

## 3. `"Mở Mục A [HC]"` Navigation & Read-Only Network Guarantee
- [ ] Click **`"Mở Mục A [HC]"`** from **both** Toolbar Popup and Floating Widget:
  - Confirm a new browser tab opens (`noopener,noreferrer` from Widget) to:
    `{activeWebOrigin}/editor/bao-cao/EMR_BA012/{nbDotDieuTriId}?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P123&nbDotDieuTriId={nbDotDieuTriId}&baoCaoId=463&khongIn=false`
  - Confirm active origin matches the current HIS tab (`http://10.212.1.100:2320` vs `https://his.vduh.org`).
- [ ] On a patient where `P123` was initially unsigned: sign `P123` manually on HIS, then click `"Kiểm tra"` / `"↻"` (or reopen Popup) — confirm `Mục A [HC]` sub-badge updates to **`"Mục A [HC]: Đã ký"`** and header badge updates from `"Thiếu Mục A [HC]"` to **`"Đã gán ký"`**.
- [ ] Inspect Chrome DevTools → **Network** during `GET_COVER_SHEET_STATUS` and `ASSIGN_COVER_SHEET_SIGNER`:
  - Confirm `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{id}?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=200` runs first and automatically falls back to `chiDinhTuLoaiDichVu=201` if `P116` or `P123` is missing.
  - Confirm **0** `GET /api/his/v1/nb-benh-an-muc-a/{id}`, **0** `PUT /api/his/v1/nb-benh-an-muc-a/{id}`, and **0** `POST /nv-lich-su-ky/trinh-ky` requests are ever issued for `P123`.
