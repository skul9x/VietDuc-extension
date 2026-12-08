# Live-HIS Manual QA Checklist — v5.5 Minimalist Header, Top Address, Auth Banner & Inline P205 Sign

**Environments:**
- `http://10.212.1.100:2320` (Hospital LAN HIS)
- `https://his.vduh.org` (Public HIS domain)

**Scope:** Popup (`popup.html` / `popup.js`) and Floating Widget Shadow DOM (`floating-widget.js` / `content-main.js`) across inpatient detail (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{id}`) and consultation detail (`/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/{id}`) routes.

---

## 1. Minimalist Popup Header & Exception-Only Auth Error Banner

- [ ] **Removed Status Card:** Open the Extension Popup on an inpatient page. Confirm the legacy `"Phiên HIS"` and `"Mã đợt điều trị:"` rows are completely absent from the header/main view.
- [ ] **Hidden Banner When Connected:** With a valid HIS Bearer token, confirm `#auth-error-banner` (Popup) and `.auth-error-banner` (Floating Widget) remain **hidden** (`display: none`, taking `0px` vertical space).
- [ ] **Visible Banner on Missing/Expired Token:** Clear session token (or wait for `401 Unauthorized` / open a fresh tab before F5) and trigger an action (e.g., `Điền thông tin ra viện` or `Kiểm tra` in Tab 2):
  - Confirm `#auth-error-banner` / `.auth-error-banner` (`role="alert"`) becomes visible at the top of the panel with `"Chưa có token — hãy F5 trang HIS"`.
- [ ] **Auto-Clear on Recovery:** Press `F5` on the HIS page to refresh the Bearer token, then click `Kiểm tra` or reopen the Popup → confirm the auth error banner automatically hides again.

---

## 2. Top-Pinned Patient Address Across Both Tabs

- [ ] **Popup Layout Order:** Confirm `Địa chỉ bệnh nhân` + `Copy` button is pinned directly **above** the 2-tab bar (`Ra viện + Chuyển tuyến` | `Làm Hội chẩn`).
- [ ] **Floating Widget Layout Order:** Open the Floating Widget card and confirm `.patient-address-section` + `Copy` is pinned directly **above** `.tab-list` (right below `.card-header` and dormant `.auth-error-banner`).
- [ ] **Cross-Tab Persistence:** Switch between **Tab 1** (`Ra viện + Chuyển tuyến`) and **Tab 2** (`Làm Hội chẩn`) in both Popup and Floating Widget → confirm `Địa chỉ bệnh nhân` remains visible and `Copy` copies the address cleanly in both tabs without extra clicks.

---

## 3. Inline P205 `Gán ký` on Header Row & 1-Click Direct Signing

- [ ] **Header Row Placement:** Switch to **Tab 2 (`Làm Hội chẩn`)** in both Popup and Floating Widget. Confirm `Trích biên bản hội chẩn (P205)` has `[Badge]`, `[Kiểm tra]`, and `[Gán ký]` inline in the **same header row** (wraps cleanly on narrow panels without clipping).
- [ ] **Always Visible Before `Kiểm tra`:** On a fresh inpatient/consultation page before clicking `Kiểm tra`, confirm `Gán ký` is **already visible** and **enabled** (not hidden behind `hidden`).
- [ ] **1-Click Sign on `/bien-ban-hoi-chan/chi-tiet/{id}`:** Open a consultation detail page (e.g. `.../bien-ban-hoi-chan/chi-tiet/{consultationId}`) with an unsigned `P205`:
  - Click `Gán ký` directly (without clicking `Kiểm tra` first).
  - Confirm `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{patientId}?maManHinh=023&maViTri=02301&chiDinhTuDichVuId={consultationId}` runs first (1-RTT direct lookup), followed by `GET /api/his/v1/nb-bien-ban-hoi-chan/trich-bien-ban` and `POST /api/his/v1/nv-lich-su-ky/trinh-ky`.
  - Confirm the badge updates to `Đã gán ký`, `Gán ký` stays **visible** in the header row with `disabled = true`, and a second click is prevented.
- [ ] **Already-Signed Idempotency:** On a consultation where `P205` is already signed (`trangThai: 10`), click `Kiểm tra` (or `Gán ký` before `Kiểm tra`) → confirm badge shows `Đã gán ký` and `Gán ký` becomes disabled without calling `POST /trinh-ky`.
- [ ] **No-Consultation Warning:** On a patient with 0 consultations, click `Gán ký` directly → confirm warning message `"Chưa có Biên bản hội chẩn để gán ký."` appears and `Gán ký` disables.
- [ ] **Zero Mount Traffic:** Reload an HIS list page (`/quan-ly-noi-tru/danh-sach-nguoi-benh`) and confirm DevTools Network shows **0 HIS API requests** from the extension on mount.

---

## 4. `720p` / `768p` Narrow Viewport & Regression Check

- [ ] **Narrow Viewport (`1280×720` / `1366×768`):** Open Popup and Floating Widget on both `http://10.212.1.100:2320` and `https://his.vduh.org`. Confirm no horizontal overflow, P205 header buttons wrap cleanly, and Tab 1 (`Ra viện ↔ Chuyển tuyến`, `P478 + P116`, `v5.4` legend) + Tab 2 (`Mục A [HC]`, `P205`, `Hội chẩn` 2-phase autofill without auto-save) all remain ergonomic and unobstructed.
