# Manual Live-HIS Verification Checklist: v5.0 Multi-Domain, Mục B (`P116`), Hội chẩn & 2-Tab UI

**Target Environments:**
- LAN HIS: `http://10.212.1.100:2320` (API `http://10.212.1.100:2301`)
- External HIS: `https://his.vdug.org` (same-origin API `https://his.vdug.org`)
- Chrome `Load unpacked` pointing to `extension/`

---

## 1. Multi-Domain Login & Origin Isolation (`:2320` + `his.vdug.org`)
- [ ] Open Chrome with both `http://10.212.1.100:2320` and `https://his.vdug.org` logged in (same or distinct clinician accounts) and F5 both tabs.
- [ ] Open the extension Toolbar Popup on the `his.vdug.org` tab — confirm the origin chip shows `his.vdug.org` and `Phiên HIS` shows `Đã kết nối HIS`.
- [ ] Switch to the `10.212.1.100:2320` tab and open Popup — confirm the origin chip shows `10.212.1.100` and requests route to `:2301` without cross-domain token leakage.
- [ ] Confirm on page load (with Floating Widget collapsed) that DevTools Network tab shows **0** extension-initiated API calls until a user action is clicked.

## 2. Popup Settings: Split Signers & Hội chẩn Personnel
- [ ] Open Popup → click `⚙️ Cài đặt`.
- [ ] Confirm `Tên trưởng khoa*` and `Thủ trưởng đơn vị*` load independently from HIS staff catalog (`dm-nhan-vien/tong-hop?active=true`) with accent-insensitive Vietnamese search.
- [ ] Set `Tên trưởng khoa*` to one doctor (e.g., `VD01772 - Vũ Văn Cường (B)`) and `Thủ trưởng đơn vị*` to a **different** doctor (e.g., `VD01207 - Vũ Văn Cường`).
- [ ] Configure `Nhân sự Hội chẩn` (`Chủ trì`, `Phẫu thuật viên chính`, and leave `Thư ký` blank for `"Theo tài khoản đăng nhập"` or choose an explicit secretary).
- [ ] Click `Lưu cài đặt`, reopen Popup, and confirm all 5 personnel settings persist accurately.

## 3. 2-Tab WAI-ARIA UI/UX & Speed Dial Ergonomics
- [ ] On an inpatient detail page (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`), expand `.fab-launcher-btn` and open the card — confirm Tab 1 (`Ra viện + Chuyển tuyến`) is active by default.
- [ ] Navigate to `/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId={id}` or `/chi-tiet/{id}` — confirm Tab 2 (`Làm Hội chẩn`) auto-activates on open unless manually pinned by the user.
- [ ] Test keyboard navigation (`ArrowLeft`, `ArrowRight`, `Home`, `End`) on the `role="tablist"` inside both Floating Widget and Popup.
- [ ] Test 2-step `Escape` isolation inside Floating Widget: 1st `Escape` collapses Speed Dial and focuses `.fab-launcher-btn`; 2nd `Escape` closes `.card` without closing an underlying HIS AntD modal.

## 4. Tab 1: Discharge 14-Field Autofill & AntD `DatePicker` (`11:00:00`)
- [ ] Open `Thông tin ra viện` modal on a patient with a signed `P114` surgery report.
- [ ] Click `Điền thông tin ra viện` (from Widget or Popup).
- [ ] Confirm all **14 fields** fill cleanly:
  - `Thời gian ra viện:` displays today's date in `DD/MM/YYYY 11:00:00` (`+07:00`).
  - `Tên trưởng khoa*` and `Thủ trưởng đơn vị*` match the two **independent** configured doctors.
  - Bold HTML fields (`Quá trình bệnh lý...`, `Hướng điều trị...`) remain formatted and extension **never** clicks `Lưu`.
- [ ] Click HIS `Lưu` manually — confirm AntD Form validation accepts `Thời gian ra viện:` (`11:00:00`) cleanly and `PUT /tong-ket-ra-vien/{id}` persists `thoiGianRaVien` and both signers without validation error.

## 5. Tab 1: Combined Cover Sheet (`P478`) + Mục B (`P116`) Signing
- [ ] On a patient with unsigned `P478` and unsigned `P116` (`Mục B`), click `Gán ký Tờ bìa BA + Mục B` (or `.fab-cover-btn`).
- [ ] Confirm DevTools Network shows:
  - `phieu-in/{id}` queried with `chiDinhTuLoaiDichVu=200` and `201` fallback.
  - `PUT /nb-benh-an-to-bia/{id}` + `POST /nv-lich-su-ky/trinh-ky` for `P478`.
  - `GET` + `PUT /nb-benh-an-muc-b/{id}` + `POST /nv-lich-su-ky/trinh-ky` for `P116` (with `uri` matching active `webOrigin`).
- [ ] Confirm both `P478` and `Mục B (P116)` sub-badges show `Đã gán ký`, and open HIS Print / `Mở Tờ bìa BA` dialog to verify both forms are signed (`trangThai: 10`).
- [ ] Click `Gán ký Tờ bìa BA + Mục B` again — confirm idempotent no-op (`0` `PUT`/`POST` mutations).
- [ ] Switch to `Chuyển tuyến` mode and click `Tạo & Ký Giấy chuyển tuyến` — confirm `P054` uses `Thủ trưởng đơn vị*` (`hospitalDirectorCode`, KCV `2202`).

## 6. Tab 2: Consultation (`Hội chẩn thông qua mổ`) Autofill
- [ ] Navigate to `/bien-ban-hoi-chan/them-moi?nbDotDieuTriId={id}` (form initially shows `"Hội chẩn thường"`).
- [ ] Click `Điền thông tin Hội chẩn` in Tab 2 (or `.fab-consult-btn`).
- [ ] Confirm ordered Phase A triggers execute:
  - `Cấp hội chẩn` → `"Hội chẩn khoa"`
  - `Tiên lượng` → `"Nặng"`
  - `Loại hội chẩn` → `"Hội chẩn thông qua mổ"` (DOM swaps to 2-column surgical layout).
- [ ] Confirm Phase B fills:
  - `Mời khoa hội chẩn *` auto-selected with patient's current department (e.g. `TRUNG TÂM PHẪU THUẬT CỘT SỐNG`).
  - `Chủ trì *`, `13. Phẫu thuật viên chính *`, and `Thư ký *` (defaults to logged-in JWT user if setting blank).
  - `12. Loại PT *` → `"Theo yêu cầu"`.
  - `2. Tóm tắt tình trạng trước mổ *` starts with `<Nam/Nữ> <Tuổi> tuổi` and includes `"Tim đều, T1, T2 rõ"`.
  - `3. Xét nghiệm *` = `"Các xét nghiệm trong giới hạn bình thường"`.
  - `4. Hình ảnh X-quang, CT-Scanner *`, `2. Chẩn đoán trước Phẫu thuật *`, `4. Dự kiến phương pháp phẫu thuật`, `11. Ý kiến thông qua duyệt mổ` filled cleanly.
- [ ] Confirm pre-filled `1. Chẩn đoán`, `3. Bệnh kèm theo`, disabled `5. Nhóm máu`, and `Ngày hội chẩn *` are preserved untouched, and `Lưu [F4]` is **never** clicked automatically.
- [ ] Click `Lưu [F4]` manually — confirm HIS saves the surgical consultation without validation errors.

## 7. Tab 2: Conditional `Gán ký Trích biên bản hội chẩn` (`P205`)
- [ ] Open the newly saved consultation detail page (`/bien-ban-hoi-chan/chi-tiet/{bienBanHoiChanId}`) where `nbDotDieuTriId` is absent from the URL.
- [ ] Open Widget / Popup Tab 2 — confirm `Mã đợt điều trị` resolves lazily to `{patientId}` and `Gán ký Trích biên bản hội chẩn` button is **visible and enabled** while `P205` (`trich_bien_ban`) is unsigned.
- [ ] Click `Gán ký Trích biên bản hội chẩn` — confirm `POST /nv-lich-su-ky/trinh-ky` succeeds (`baoCaoDaInId`, `nguoiKyId` from JWT), status updates to `Đã gán ký`, and the sign button **automatically hides**.
- [ ] Reopen Widget / Popup or test on a patient with no unsigned consultations — confirm `Gán ký Trích biên bản hội chẩn` remains hidden.
