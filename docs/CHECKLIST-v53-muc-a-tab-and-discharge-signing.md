# Manual Live-HIS Verification Checklist: v5.3 — Mục A [HC] Tab 2 Placement & Mode-Driven 4-Form Discharge Signing

**Target Environments (Chrome `Load unpacked` → `extension/`):**
- LAN HIS: `http://10.212.1.100:2320` (API `http://10.212.1.100:2301`)
- External HIS: `https://his.vduh.org` (same-origin API `https://his.vduh.org`)

---

## 1. Tab 1 Cover Sheet Cleanup vs Tab 2 `Mục A [HC]` (`P123`) Placement
- [ ] Open an inpatient detail page (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`) on both `http://10.212.1.100:2320` and `https://his.vduh.org`.
- [ ] Inspect **Tab 1 (`Ra viện + Chuyển tuyến`)** in both Toolbar Popup and Floating Widget:
  - Confirm `Bìa BA & Mục B [HC]` shows **only** `P478` and `Mục B (P116)` sub-badges plus `"Gán ký Tờ bìa BA + Mục B"`.
  - Confirm **no** `Mục A [HC]` sub-badge, **no** `"Thiếu Mục A [HC]"` header warning, and **no** `"Mở Mục A [HC]"` button remain in Tab 1.
  - When `P478` + `P116` are signed while `P123` is still unsigned, confirm Tab 1 Cover Sheet header badge shows green **`"Đã gán ký"`** (`badge-ok`).
- [ ] Switch to **Tab 2 (`Làm Hội chẩn`)** in both Toolbar Popup and Floating Widget:
  - Confirm the card order is: `Biên bản Hội chẩn` → **`Mục A [HC]` (`P123`)** → **`Trích biên bản hội chẩn (P205)`**.
  - On **Toolbar Popup**:
    - Open Popup on Tab 1 (which runs `GET_COVER_SHEET_STATUS`), then switch to Tab 2 — inspect DevTools Network and confirm **0 duplicate** `phieu-in?maManHinh=006` calls while `Mục A [HC]` renders immediately from cache.
    - Open Popup directly on a Consultation route (`/bien-ban-hoi-chan/them-moi` or `/chi-tiet/{id}`) — confirm Popup opens on Tab 2 and automatically hydrates `Mục A [HC]` (`"Thiếu Mục A [HC]"` / `"Đã ký"` / `"Không có"`).
  - On **Floating Widget**:
    - Confirm **0** network requests on page mount or tab switch while `.card` is collapsed.
    - Open Tab 2 and click **`"Kiểm tra"`** on `Mục A [HC]` (or header **`"↻"`**) — confirm `Mục A [HC]` updates independently without altering Tab 1 signing state.
- [ ] Click **`"Mở Mục A [HC]"`** in Tab 2 (Popup and Widget):
  - Confirm a new tab opens to `{activeWebOrigin}/editor/bao-cao/EMR_BA012/{nbDotDieuTriId}?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P123&nbDotDieuTriId={nbDotDieuTriId}&baoCaoId=463&khongIn=false`.
  - Confirm **0** `GET/PUT /nb-benh-an-muc-a` or `POST /trinh-ky` requests for `P123`.

---

## 2. Dynamic `Ra viện ↔ Chuyển tuyến` Card & Speed Dial Mode Switching
- [ ] Verify default initialization matches `⚙️ Cài đặt → Chế độ ra viện mặc định` (`Ra viện` by default) on both Popup and Floating Widget.
- [ ] In **`Ra viện`** mode (with DevTools Network open):
  - Confirm Tab 1 card title is **`"4 tờ Ra viện"`**, sub-badges are **`P036 | P060 | P1324 | P025`** (`P054` is hidden), card button is **`"Gán kí 4 tờ ra viện"`** (`"Gán kí 4 tờ chuyển tuyến"` is hidden), and Speed Dial shows **`"Gán kí 4 tờ ra viện"`** (`.fab-discharge-btn`).
- [ ] Click the **`Chế độ: Ra viện ↔ Chuyển tuyến`** toggle back and forth:
  - Confirm **0** Network requests are sent when toggling modes.
  - In **`Chuyển tuyến`** mode, confirm card title switches to **`"4 tờ Chuyển tuyến"`**, sub-badges switch to **`P036 | P060 | P1324 | P054`** (`P025` is hidden), card button & Speed Dial switch to **`"Gán kí 4 tờ chuyển tuyến"`** (`.fab-referral-btn`), and previously cached `P054` metadata (`Số phiếu`, `Viện chuyển đến`) stays intact.
- [ ] Verify Speed Dial keyboard roving `tabindex`: when Speed Dial is expanded, only the active mode button has `tabindex="0"` while the hidden mode button has `tabindex="-1"`.

---

## 3. `"Gán kí 4 tờ ra viện"` (`P036`, `P060`, `P1324`, `P025`) Execution & Edge Cases
- [ ] **Missing `P025` warning (`Thiếu P025`):**
  - Check status in `Ra viện` mode on a patient who has not yet been prescribed discharge medication (`P025` absent in `phieu-in?maManHinh=001&maViTri=00101`).
  - Confirm `P025` sub-badge displays yellow **`"P025: Chưa có đơn"`**, header badge displays yellow **`"Thiếu P025"`**, and **`"Gán kí 4 tờ ra viện"`** remains **enabled**.
- [ ] **Missing optional form (e.g., `P1324` absent as on BN `566701`):**
  - Click **`"Gán kí 4 tờ ra viện"`** (from Popup or Speed Dial `.fab-discharge-btn`).
  - In DevTools Network, verify:
    1. `GET /api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=3` (no `dsQuyenKyId=2202`, no `nb-chuyen-vien` requests).
    2. Sequential `P036` → `P060` → skip missing `P1324` → `GET /api/his/v1/nb-dv-thuoc/don-thuoc?nbDotDieuTriId={id}&dsDonThuocId={soPhieu}&maPhieuIn=P025&maViTri=00101` → `POST /api/his/v1/nv-lich-su-ky/trinh-ky` with logged-in JWT `nguoiKyId`.
  - Confirm status message reports **`"Bỏ qua tờ chưa phát sinh: P1324"`**, `P1324` badge shows grey `"P1324: Không có"`, and `"Gán kí 4 tờ ra viện"` remains **unlocked** (`allFourSigned === false`).
- [ ] **Multi-prescription `P025` & Strict 4/4 Lock:**
  - On a patient with `P036`, `P060`, `P1324`, and **2+** `P025` prescriptions:
    - Confirm all unsigned prescriptions sign sequentially, `P025` sub-badge reaches green **`"P025: 2/2 đã ký"`**, header badge shows **`"Đủ 4/4"`**, and `"Gán kí 4 tờ ra viện"` locks to **`"Đã gán ký"`** (`disabled`).
    - Re-click / re-open Popup — confirm **0** duplicate `POST /nv-lich-su-ky/trinh-ky` writes.
- [ ] **Dual-origin isolation:** Verify all Tab 1 & Tab 2 flows on both `http://10.212.1.100:2320` and `https://his.vduh.org`.
