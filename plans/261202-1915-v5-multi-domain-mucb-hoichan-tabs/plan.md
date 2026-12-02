# Plan: v5.0 — Multi-Domain (`his.vdug.org`), Discharge Time (`11:00:00`), Split Signer Settings, Combined Cover Sheet + Mục B (`P116`), Consultation (`Hội chẩn`) & Extract (`P205`), and 2-Tab UI/UX

**Created:** 2026-12-02  
**Status:** Ready for Review (Plan Only — No Code Implemented)  
**Target Directory:** `extension/` (Chrome Extension Manifest V3, zero external npm dependencies, native ES Modules)  
**Test Command (after implementation):** `cd extension && npm test` (`node --test --import ./test/setup.mjs test/*.test.mjs`)

---

## 1. Executive Summary & User Requirements Mapping

This plan upgrades `VietDuc-extension-main` from v4.1 (Single-Domain Speed Dial + 13-Field Discharge + Cover Sheet `P478` + Referral `P054`) to v5.0 cleanly across six self-contained phases:

| # | User Requirement | Target Phases | Key Concrete Decision |
|---|---|---|---|
| 1 | Support `https://his.vdug.org` in addition to `http://10.212.1.100:2320` / `:2301` | Phase 01, 04, 05, 06 | Origin-pair registry (`HIS_ORIGIN_PAIRS`), explicit MV3 `host_permissions` / `matches`, race-free per-`apiOrigin` session keys (`hisBearerToken::<apiOrigin>`), origin-aware router & sender checks |
| 2 | Autofill `"Thời gian ra viện:"` as `11:00:00` of today | Phase 02, 06 | 14th `DISCHARGE_FIELD_SPECS` entry (`controlType: "dateTime"`) formatting `DD/MM/YYYY 11:00:00` in `Asia/Bangkok` (`+07:00`); AntD v4 `DatePicker` native-setter + `Enter` (`keydown`/`keypress`/`keyup`) + `.ant-picker-ok > button` + `blur` (never bubbling `Escape`) |
| 3 | Split `"Tên trưởng khoa*"` and `"Thủ trưởng đơn vị*"` settings | Phase 01, 02, 05, 06 | Separate `departmentHead*` & `hospitalDirector*` fields defaulting to `VD01207 - Vũ Văn Cường`, auto-migrated from legacy `doctorCode`/`doctorName`; dual independent HIS staff pickers in Popup Settings |
| 4 | `"Gán ký Tờ bìa BA"` also signs **Mục B (`P116`)** (`gan-ki-muc-B/`) | Phase 02, 04, 05, 06 | Sequential idempotent pipeline (`P478` + `P116 / EMR_BA002.2 / baoCaoId: 493`) checking `chiDinhTuLoaiDichVu=200` + `201` fallback, `PUT /nb-benh-an-muc-b/{id}`, and `POST /nv-lich-su-ky/trinh-ky` keeping original 7 nested objects + 74 flattened keys |
| 5 | Autofill **Hội chẩn thông qua mổ** window/page (`Hoi chan/` + live HIS DOM) | Phase 03, 04, 05, 06 | Two-phase autofill (zero clicks on `Lưu [F4]`): ordered triggers `Cấp hội chẩn` (`"Hội chẩn khoa"`) → `Tiên lượng` (`"Nặng"`) → `Loại hội chẩn` (`"Hội chẩn thông qua mổ"`), await DOM swap, auto-select patient department in `Mời khoa hội chẩn *`, `12. Loại PT *` (`"Theo yêu cầu"`), dynamic `Nam`/`Nữ` + `Tuổi` in `2. Tóm tắt tình trạng trước mổ *`, `4. Hình ảnh X-quang, CT-Scanner *`, typo fixes (`"Tim đều"`, `"trong giới hạn bình thường"`), `Chủ trì *` / `13. Phẫu thuật viên chính *` / logged-in JWT (`userName`/`fullName`) `Thư ký *` |
| 6 | Conditional button `"Gán ký Trích biên bản hội chẩn"` (`Ki-Trich-Bien-Ban-HC/`) | Phase 03, 04, 05, 06 | Auto-pick latest `nb-bien-ban-hoi-chan` whose `P205` (`trich_bien_ban`, `baoCaoId: 41`) has `trangThai === 0`; show/enable button **only** when an unsigned consultation exists; Cap 1 `THƯ KÝ` sign via logged-in JWT `nguoiKyId` |
| 7 | Optimize UI/UX with 2 Tabs (`Ra viện + Chuyển tuyến` \| `Làm Hội chẩn`) | Phase 05, 06 | WAI-ARIA Tabs pattern inside single Shadow Root (Floating Widget) and Popup (`popup.html`), preserving compact Speed Dial &Popup Settings separation |

---

## 2. Target Architecture Overview

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Active HIS Browser Tabs:                                                     │
│   • http://10.212.1.100:2320/*   (API → http://10.212.1.100:2301/api/...)   │
│   • https://his.vdug.org/*       (API → https://his.vdug.org/api/...)        │
└───────────────┬──────────────────────────────────────────┬───────────────────┘
                │ content-main.js + spa-router.js          │ chrome.webRequest
                │ (routeType, patientId, consultationId,   │ .onSendHeaders
                │  webOrigin, apiOrigin)                   ▼
                │                                  ┌───────────────────────────┐
                │                                  │ Background Service Worker │
                ▼                                  │ • his-api-service.js      │
┌────────────────────────────────────┐             │   - per-origin JWT store  │
│ Floating Widget (Shadow DOM)       │◄─messages──►│   - origin router/auth    │
│ • Tab 1: Ra viện + Chuyển tuyến    │             │ • cover-sheet-service.js  │
│   - Địa chỉ + P114 Copy            │             │   - P478 + P116 Mục B     │
│   - 14-field Discharge (11:00:00)  │             │ • referral-service.js     │
│   - Gán ký Tờ bìa BA + Mục B       │             │   - P054 (KCV 2202)       │
│   - Tạo & Ký Giấy chuyển tuyến     │             │ • consultation-service.js │
│ • Tab 2: Làm Hội chẩn              │             │   - Hội chẩn context      │
│   - Điền thông tin Hội chẩn (noLưu)│             │   - P205 Trích BBHC sign  │
│   - [If unsigned] Gán ký Trích BBHC│             └─────────────┬─────────────┘
└────────────────────────────────────┘                           │ imports
                                                                 ▼
┌────────────────────────────────────┐             ┌───────────────────────────┐
│ Popup (popup.html + popup.js)      │◄───────────►│ Pure Domain Layer         │
│ • Main View: same 2-Tab WAI-ARIA   │             │ (extension/src/shared/)   │
│ • Settings View:                   │             │ • constants.js            │
│   - Tên trưởng khoa* (independent) │             │ • url-parser.js           │
│   - Thủ trưởng đơn vị* (independent│             │ • discharge-settings.js   │
│   - Hội chẩn: Chủ trì/PTV/Thư ký   │             │ • discharge-domain.js     │
└────────────────────────────────────┘             │ • cover-sheet-domain.js   │
                                                   │ • referral-domain.js      │
                                                   │ • consultation-domain.js  │
                                                   └───────────────────────────┘
```

---

## 3. Verified HTTP Flows & Contracts (From Workspace Logs)

1. **Mục B (`gan-ki-muc-B/`):**
   - Form selector: `P116` / `EMR_BA002.2` / `baoCaoId: 493` in `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{id}?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201` (with `200` + `201` fallback compatibility; explicitly distinct from `P126` / `349`).
   - Load editor state: `GET /api/his/v1/nb-benh-an-muc-b/{id}?baoCaoId=493&maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P116&nbDotDieuTriId={id}&khongIn=false`.
   - Save report binding: `PUT /api/his/v1/nb-benh-an-muc-b/{id}` stripping any existing `id`, adding string editor params + `duLieu1: { thanhTien: null }`.
   - Sign Cap 1 (`BÁC SĨ ĐIỀU TRỊ`): `POST /api/his/v1/nv-lich-su-ky/trinh-ky` with `{ baoCaoId: 493, soPhieu: String(id), nbDotDieuTriId: String(id), khoaChiDinhId: null, khoaThucHienId: null, duLieu, chuKySo: 1, viTri: 1, nguoiKyId }` where `duLieu` retains the 7 original nested category objects (`cdhaTdcn`, `congThucMau`, `giaiPhauBenh`, `sanKhoa`, `sinhHoaMau`, `viSinh`, `xetNghiemKhac`) **AND** adds their 74 flattened 1-level keys (`${parentKey}_${childKey}`) + `duLieu1: { thanhTien: null }`.
2. **Hội chẩn thông qua mổ (`Hoi chan/` + live-verified HIS Chrome DOM):**
   - Consultation create URL: `/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId={patientId}` (initial load defaults to `"Hội chẩn thường"`).
   - **Mandatory Phase A trigger sequence:** `Cấp hội chẩn :` (`"Hội chẩn khoa"`, code `10` — causes HIS to filter staff directory by `khoaId` & `dsKhoaId`) → `Tiên lượng` (`"Nặng"`, code `10` in both `POST` capture and `/utils/enums`) → `Loại hội chẩn :` (`"Hội chẩn thông qua mổ"`, code `30`), wait for `/mac-dinh?...loaiHoiChan=30` to swap DOM into the 2-column layout (`TÓM TẮT BỆNH ÁN VÀ TÌNH TRẠNG TRƯỚC MỔ` `1..5` + `THÔNG TIN DỰ KIẾN PHẪU THUẬT` `1..16`).
   - **Phase B header + 2-column surgical autofill (all text editors are `<textarea>`; never click `Lưu [F4]`):**
     - Header: `Mời khoa hội chẩn *` (multi-select auto-picking patient's current department `tenKhoaNb`/`khoaNbVietTat` from `noi-tru/{id}`, e.g., `"TRUNG TÂM PHẪU THUẬT CỘT SỐNG"`), `Chủ trì *`, `Thư ký *` (empty on swap → fill logged-in user unless overridden).
     - Body fields: `2. Tóm tắt tình trạng trước mổ *` (dynamic Gender `Nam`/`Nữ` + `Tuổi` + `"Tim đều, T1, T2 rõ"`), `3. Xét nghiệm *` (`"Các xét nghiệm trong giới hạn bình thường"`), `4. Hình ảnh X-quang, CT-Scanner *` (`"................."`), `2. Chẩn đoán trước Phẫu thuật *` (`"................."`), `4. Dự kiến phương pháp phẫu thuật` (`"Phẫu thuật ................."`), `11. Ý kiến thông qua duyệt mổ` (`"................."`), `12. Loại PT *` (`"Theo yêu cầu"`), `13. Phẫu thuật viên chính *`; pre-filled `1. Chẩn đoán`, `3. Bệnh kèm theo`, disabled `5. Nhóm máu`, and `Ngày hội chẩn *` are preserved untouched.
3. **Trích biên bản hội chẩn (`Ki-Trich-Bien-Ban-HC/`):**
   - Consultation detail URL: `/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/{bienBanHoiChanId}` (ID in path is `bienBanHoiChanId`, resolved to `nbDotDieuTriId` via `GET /api/his/v1/nb-bien-ban-hoi-chan/{bienBanHoiChanId}`).
   - List consultations: `GET /api/his/v1/nb-bien-ban-hoi-chan?page=0&size=10&dsTrangThaiHoiChan=0%2C150&nbDotDieuTriId={patientId}`.
   - Check form `P205` (`trich_bien_ban`, `baoCaoId: 41`, `loaiBieuMau: 10`): `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{patientId}?maManHinh=023&maViTri=02301&chiDinhTuDichVuId={bienBanHoiChanId}`.
   - Fetch print record: `GET /api/his/v1/nb-bien-ban-hoi-chan/trich-bien-ban?id={bienBanHoiChanId}&maBaoCao=trich_bien_ban` → `data[0].id` = `baoCaoDaInId`.
   - Sign Cap 1 (`THƯ KÝ`, `QK003` / `quyenKyTiepTheoId: 3`): `POST /api/his/v1/nv-lich-su-ky/trinh-ky` with `{ baoCaoDaInId, trinhKyVaiTroId: null, nguoiKyId }`.

---

## 4. Phased Delivery Roadmap

1. **[Phase 01: Multi-Domain Architecture, Consultation Route Parsing, Per-Origin Auth & Split Settings](./phase-01-multi-domain-routes-and-split-settings.md)**
   - Foundations: MV3 manifest origins, origin pairs, `parseHisRoute`, per-origin bearer store, authorized sender checks, split `departmentHead*`/`hospitalDirector*` + consultation doctor settings & legacy migration.
2. **[Phase 02: Discharge Time (`11:00:00` Today) & Combined Cover Sheet (`P478`) + Mục B (`P116`) Signing](./phase-02-discharge-time-and-cover-sheet-muc-b-signing.md)**
   - 14th discharge field + AntD v4 DatePicker automation, split Truong Khoa / Thu Truong / KCV signer wiring, and `P478` + `P116` idempotent sequential signing.
3. **[Phase 03: Consultation (`Hội chẩn`) Domain Templates & Trích Biên bản (`P205`) Signing Service](./phase-03-consultation-domain-and-extract-signing-service.md)**
   - Pure consultation templates (Gender+Age interpolation, clean clinical texts, staff defaults) + background `consultation-service.js` (`GET_CONSULTATION_CONTEXT`, `GET_CONSULTATION_STATUS`, `SIGN_CONSULTATION_EXTRACT`, `RESOLVE_CONSULTATION_PATIENT`).
4. **[Phase 04: Consultation DOM Autofill Engine & Content Controller Wiring](./phase-04-consultation-autofill-and-content-wiring.md)**
   - `consultation-modal-locator.js` + `consultation-autofill-engine.js` (page & modal modes, conflict resolution, zero auto-save) + `content-main.js` integration.
5. **[Phase 05: 2-Tab WAI-ARIA UI/UX Redesign (Floating Widget & Popup Settings)](./phase-05-two-tab-ui-ux-floating-widget-and-popup.md)**
   - Accessible 2-Tab UI across Shadow DOM Widget & Popup (`Ra viện + Chuyển tuyến` \| `Làm Hội chẩn`), conditional `Gán ký Trích biên bản hội chẩn` button, dual doctor pickers + Hội chẩn settings.
6. **[Phase 06: E2E Replay Verification, Legacy Regression Alignment, Security Hardening & Live QA Checklist](./phase-06-e2e-verification-regression-and-hardening.md)**
   - Full-stack captured-fixture replay, multi-domain session isolation verification, legacy test alignment, MV3/XSS/ES-module audit, and live-HIS manual checklist.

---

## 5. Global Cross-Phase Constraints

- **Zero External Runtime Dependencies:** Plain ES Modules (`"type": "module"`) only; no bundler, no npm runtime packages.
- **Flat Directory Modules for WAR:** New shared modules remain directly under `extension/src/shared/*.js` and new content modules remain directly under `extension/src/content/*.js` matching MV3 `web_accessible_resources`.
- **Purity of Domain Layer:** Files in `extension/src/shared/` (except `discharge-settings.js` Chrome storage wrapper) must not reference `window`, `document`, or `chrome.*`.
- **DOM Safety & Isolation:** Use `.textContent` / `document.createElement` exclusively (never unescaped `.innerHTML`); Shadow DOM interactions must never dispatch bubbling `Escape` events that could close HIS overlays.
- **No Silent Data Destruction & No Auto-Save:** Consultation autofill populates DOM controls and reuses the user conflict dialog when fields already hold data; it never clicks `"Lưu"`.
- **Single-Test Rule per Phase:** Each phase specification defines **exactly one** comprehensive file-based `.test.mjs` verification suite executable via `node --test --import ./extension/test/setup.mjs <testfile>` once implemented.
