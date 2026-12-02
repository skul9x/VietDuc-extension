# Manual Live-HIS Verification Checklist: v5.1 — 4-Form Referral Signing (`P036`, `P060`, `P1324`, `P054`) & UI/UX Cleanup

**Target Environments (Chrome `Load unpacked` → `extension/`):**
- LAN HIS: `http://10.212.1.100:2320` (API `http://10.212.1.100:2301`)
- External HIS: `https://his.vdug.org` (same-origin API `https://his.vdug.org`)

---

## 1. Streamlined Tab 1 Layout & Popup Cleanup (`:2320` & `https://his.vdug.org`)
- [ ] Open Chrome DevTools → Network tab on an inpatient detail page (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`) with the Floating Widget collapsed — confirm **0** extension-initiated API requests on initial page load.
- [ ] Open the Toolbar Popup and Floating Widget Tab 1 (`Ra viện + Chuyển tuyến`) — confirm removed obsolete controls are **absent**:
  - No `"Lấy thông tin PT"` button (`#fetch-btn`)
  - No `"Mở trang HIS"` button (`#open-his-btn`)
  - No surgery preview result box (`#result-section` / `.copy-all-btn`)
- [ ] Confirm `"Điền thông tin ra viện"` is enabled immediately upon opening Tab 1 (without needing a separate preview step).
- [ ] Open HIS `"Thông tin ra viện"` modal and click `"Điền thông tin ra viện"` on a patient with an **unsigned** `P114` surgery report — confirm it silently checks `P114`, blocks all writes with `"Thiếu Chẩn đoán sau phẫu thuật..."`, and keeps `"Điền thông tin ra viện"` enabled for immediate retry once `P114` is signed.
- [ ] After `P114` is signed, click `"Điền thông tin ra viện"` again — confirm it silently fetches `P114` and fills all **14 fields** (`Thời gian ra viện:` `DD/MM/YYYY 11:00:00`, split `Tên trưởng khoa*` vs `Thủ trưởng đơn vị*`, bold HTML templates) without clicking `Lưu`.
- [ ] Click `Copy` next to `Địa chỉ bệnh nhân` in **both** Toolbar Popup and Floating Widget — confirm clipboard receives the exact address and button text temporarily changes to `"Đã copy!"` (~1.5s) before reverting to `"Copy"`.

---

## 2. Speed Dial Labels, Zero-Traffic Toggle & 2-Step `Escape` Isolation
- [ ] Expand the bottom-left Speed Dial launcher (`.fab-launcher-btn`) — confirm **0** API requests in DevTools Network.
- [ ] Confirm exact Speed Dial button labels:
  - `"Ra viện / Chuyển tuyến"` (`.fab-btn`)
  - `"Gán kí 4 tờ chuyển tuyến"` (`.fab-referral-btn`)
  - `"Gán ký Tờ bìa"` (`.fab-cover-btn`)
  - `"Làm Hội chẩn"` (`.fab-consult-btn`)
- [ ] Click `"Ra viện / Chuyển tuyến"` twice — confirm it opens and closes Tab 1 with **0** Network requests.
- [ ] Verify 2-step `Escape` isolation while a HIS AntD modal is open behind the widget: 1st `Escape` collapses Speed Dial and focuses `.fab-launcher-btn`; 2nd `Escape` closes `.card` without closing the underlying HIS modal.

---

## 3. 4-Form Sub-Badges (`P036`, `P060`, `P1324`, `P054`), Split Signers & Strict 4/4 Lock
- [ ] On Floating Widget Tab 1, click `"Kiểm tra"` in the `4 tờ Chuyển tuyến` card (or open Toolbar Popup for auto-check) — confirm DevTools Network queries `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{id}?maManHinh=001&maViTri=00101` and `GET /api/his/v1/nb-chuyen-vien?nbDotDieuTriId={id}` (never `POST /nb-chuyen-vien`).
- [ ] Confirm the 2×2 sub-badge grid renders accurate statuses for all 4 forms (`P036`, `P060`, `P1324`, `P054`) and ignores unrelated decoys (`P065`, `P597`, `P607`).
- [ ] On a patient with 4 existing unsigned forms (including **2+ surgeries** on `P060` if available), click `"Gán kí 4 tờ chuyển tuyến"` (from Popup or Speed Dial):
  - Confirm `GET /dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=3` runs before Group 1 (`P036` → all unsigned `P060` → `P1324`), signing each with logged-in JWT `nhanVienId` (`trinhKyVaiTroId: null`).
  - Confirm `GET /dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=2202` runs right before `P054`, signing `P054` with configured `Thủ trưởng đơn vị*` (`hospitalDirectorCode`).
  - Confirm all 4 sub-badges turn green (`Đã ký`, or `P060: 2/2 đã ký`), header badge shows `"Đủ 4/4"`, and `"Gán kí 4 tờ chuyển tuyến"` locks to `"Đã gán ký"` (`disabled`).
- [ ] Re-open Popup or trigger `.fab-referral-btn` / `"Kiểm tra"` on a 4/4 signed patient — confirm **0** `POST /nv-lich-su-ky/trinh-ky` or `POST /nb-chuyen-vien` writes occur.
- [ ] On a patient missing an optional Group 1 form (e.g. `P060` with empty `dsSoPhieu`), confirm sub-badge shows grey `"P060: Không có"`, Group 1/2 still signs remaining available forms, and button stays unlocked (`allFourSigned === false`) rather than locking as `4/4`.

---

## 4. Failure, Recovery & Dual-Origin Isolation Verification
- [ ] **Missing `P054` recovery:** On a patient where `P054` has **not** yet been created on HIS (`P036`/`P060`/`P1324` unsigned):
  1. Click `"Gán kí 4 tờ chuyển tuyến"` — confirm Group 1 (`P036`, `P060`, `P1324`) signs cleanly, execution halts at `P054` (0 `POST /nb-chuyen-vien`), `P054` sub-badge turns red (`P054: Lỗi`), header shows `"Lỗi ở P054"`, and clear guidance appears below the button.
  2. Manually create `P054` (`Giấy chuyển tuyến`) on HIS, then click `"Gán kí 4 tờ chuyển tuyến"` again — confirm Group 1 is **not** re-signed, only `P054` signs, and all 4 badges reach `"Đủ 4/4"` (`"Đã gán ký"`).
- [ ] **Missing `KCV (2202)` privilege:** Set `Thủ trưởng đơn vị*` in Popup `⚙️ Cài đặt` to a doctor without `KCV (2202)` — confirm Group 1 signs first and execution halts cleanly at `P054` with a clear `KCV` permission error.
- [ ] **Dual-origin isolation:** Repeat check/sign on both `http://10.212.1.100:2320` and `https://his.vdug.org` tabs — confirm origin chip, Bearer tokens, and `uri` headers stay isolated per active origin.
