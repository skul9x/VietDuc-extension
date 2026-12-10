# Plan: v5.13 — Auto Fill & Sign Mục A [HC] (`P123` / `EMR_BA012`)

**Created:** 2026-12-10  
**Base Version:** `v5.12` (`plans/261209-0925-v512-p478-two-level-signing/`)  
**Approved Brief:** `docs/BRIEF-v513-muc-a-auto-fill-and-sign.md`  
**Status:** ✅ Completed  
**Target Directory:** `extension/` (Chrome Extension MV3, pure ESM source + `esbuild` production bundle at `extension/dist/`)

---

## 1. Executive Summary & Confirmed Decisions

Live HIS captures in `Muc-A-HC/` (inpatient `603797`) and `dm-bao-cao/tong-hop/463` (`EMR_BA012`) confirm that Mục A - Bệnh án Ngoại khoa [HC] (`P123`, `baoCaoId: 463`, `soCapKy: 1`) can be 100% automated via direct API calls (`GET` → `PUT` → `POST /trinh-ky` → post-check `GET phieu-in`) without opening the HIS web Editor tab or manipulating DOM elements:

### Confirmed Functional & Architectural Decisions (D1–D9)

- **D1 (Single Primary Action `"Làm mục A"` + Server-Truth Verification):**
  - Clicking **`Làm mục A`** runs a sequential MV3 background pipeline:
    1. Pre-check `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{id}` (with `chiDinhTuLoaiDichVu=201` fallback) to resolve `P123` (`baoCaoId: 463`).
    2. `GET /api/his/v1/nb-benh-an-muc-a/{id}?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P123&nbDotDieuTriId={id}&baoCaoId=463&khongIn=false`.
    3. `PUT /api/his/v1/nb-benh-an-muc-a/{id}` (full overwrite of dynamic clinical fields, `chiSoSong` vitals, and all 14 default clinical fields with no confirmation prompt).
    4. `POST /api/his/v1/nv-lich-su-ky/trinh-ky` (Level 1, `baoCaoId: 463`, `chuKySo: 1`, `viTri: 1`, `nguoiKyId: jwt.nhanVienId`; note HIS returns `200 OK` with an empty body).
    5. Post-check `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{id}` to verify `trangThai: 10`, `lichSuKyId != null`, and signer name on server truth.
- **D2 (Signed Lock & Unsigned Overwrite):**
  - When `P123` is already signed (`signed === true` at layer-1 `phieu-in` or layer-2 `nb-benh-an-muc-a`), hard-block with `ALREADY_SIGNED` (`0` `PUT`/`POST` calls), collapse/hide the input form, and keep only **`Mở Mục A [HC]`**.
  - When unsigned, overwrite all target dynamic fields, `chiSoSong` vitals, and 14 default clinical fields silently with zero confirmation modal.
- **D3 (Auto Patient Demographics & Exact `tomtatBA.txt` Template):**
  - Resolve `{XXX1}` from `GET nb-benh-an-muc-a/{id}` `gioiTinh` (`1` → `"nam"`, `2` → `"nữ"`) and `{XXX2}` from `tuoi` (falling back to calculating age in years from `ngaySinh` if `tuoi` is `null`). Fail fast (`MISSING_PATIENT_DEMOGRAPHICS`) before `PUT` if gender or age cannot be resolved.
  - Render `5. Tóm tắt bệnh án:` (`tomTatBenhAn`, `size: 1500`) strictly using the exact 6-line `tomtatBA.txt` wording (preserving `"lí do"`):
    ```text
    Bệnh nhân {XXX1} {XXX2} tuổi, vào viện với lí do {XXX3}. Khám thấy:
    Bệnh nhân tỉnh, da niêm mạc hồng
    Không sốt
    {XXX4}
    Tim đều, T1, T2 rõ
    Phổi không ran, thông khí tốt
    ```
- **D4 (Derived Clinical Text & Unicode-Safe Vietnamese Lowercasing):**
  - `2. Bệnh ngoại khoa:` (`ngoaiKhoa`, `size: 2000`) and `+ Thần kinh:` (`thanKinh`, `size: 1000`) receive identical HTML-escaped text (`\r?\n` → `<br>`).
  - `I. Lý do vào viện:` (`lyDoDenKham`, `size: 100` — **not** `lyDoVaoVien`) automatically extracts the leading clause before the first delimiter in `[ , ; . \n ]` (trimmed), with an editable inline preview field in the popup. Validate `lyDoDenKham` length `<= MUC_A_REASON_MAX_LENGTH` (`100` chars) in both UI (`canSubmit` gated on `!reasonOverLimit`) and `buildMucAPutPayload` (`INVALID_INPUT`).
  - Lowercase the first grapheme via `str.normalize("NFC")` + `new Intl.Segmenter("vi", { granularity: "grapheme" })` + `.toLocaleLowerCase("vi")` — **always lowercasing the first grapheme including uppercase abbreviations** (e.g., `"CSTL..."` → `"cSTL..."`, `"Đau..."` → `"đau..."`), stripping trailing period(s) (`trim().replace(/\.+$/, "").trim()`) before lowercasing for both `quaTrinhBenhLy` and `{XXX3}` (handling manual overrides ending in `.` and avoiding double periods before `. Khám thấy:`).
  - `1. Quá trình bệnh lý:` (`quaTrinhBenhLy`, `size: 1000`): `"Theo bệnh nhân kể lại, bệnh nhân bị " + lowerFirstGraphemeVi(strippedReason) + " từ lâu. Chưa điều trị gì đợt này vào Bệnh viện Việt Đức khám và điều trị. "`.
- **D5 (Inclusive Random Physiological Vitals in `chiSoSong` Only):**
  - Update only the 5 nested `chiSoSong` keys (preserving `canNang`, `chieuCao`, `bmi`, `hoTro`, `thoiGian` and never mutating top-level `mach`, `nhietDo`, `huyetApTamThu`, `huyetApTamTruong`, `nhipTho`):
    - `chiSoSong.mach`: inclusive random integer `[70, 100]`
    - `chiSoSong.nhietDo`: inclusive random 0.1-step JSON `Number` `[36.5, 37.0]` (`36.5, 36.6, 36.7, 36.8, 36.9, 37.0`)
    - `chiSoSong.huyetApTamThu`: inclusive random integer `[105, 130]`
    - `chiSoSong.huyetApTamTruong`: inclusive random integer `[60, 70]`
    - `chiSoSong.nhipTho`: inclusive random integer `[18, 21]`
  - Inject `rng = Math.random` for deterministic unit testing.
- **D6 (14 Default Clinical Fields Overwritten from `Muc-A-HC/` Capture `603797`):**
  - All 14 default clinical fields are written **verbatim as plain text** (preserving literal `\n` in `toanThan: "BN Tỉnh\nda niêm mạc bình thường"`, matching the live `Muc-A-HC/` BN `603797` `PUT` payload):
    - `tienSuBanThan: "khỏe mạnh"`, `tienSuGiaDinh: "KHOẺ"`, `toanThan: "BN Tỉnh\nda niêm mạc bình thường"`, `tuanHoan: "Tim đều T1 T2 rõ"`, `hoHap: "Phổi thông khí được"`, `tieuHoa: "Bụng mềm không chướng"`, `thanTietNieu: "Hố thận hai bên không căng gồ"`, `coXuongKhop: "Chưa phát hiện bất thường"`, `taiMuiHong: "Chưa phát hiện bất thường"`, `rangHamMat: "Chưa phát hiện bất thường"`, `mat: "Chưa phát hiện bất thường"`, `noiTiet: "Chưa phát hiện bất thường"`, `tienLuong: "DÈ DẶT"`, `huongDieuTriMoTa: "CHUYÊN KHOA"`.
  - Preserve all ~570 administrative, BHYT, `readOnly` diagnosis (`cdChinh`, `cdKemTheo`), `benhAn`, `keHoachDieuTri`, `thoiGianTao`, `tenNguoiIn`, `vaoVienNgayThu`, `dacDiemLienQuanBenh`, `xetNghiemCanLam`, and `phanBiet` fields.
- **D7 (Optimized Compact Popup UI/UX — `#muc-a-section`):**
  - Remove redundant `#muc-a-subbadge` / `.muc-a-subbadges`; retain 1 header badge (`"Chưa ký"` with `badge-warn` when unsigned; `"Đã ký"` with `badge-ok` when signed, removing redundant `"Mục A [HC]"` repetition) + compact info line (`"P123 · Chưa gán ký"` / `"P123 · Đã ký — <Người ký>"`).
  - Progressive disclosure: auto-collapse `#muc-a-form-body` when `signed === true` (leaving only header, info, and full-width `Mở Mục A [HC]`).
  - Minimal 2-input form when unsigned (no presets, no `<details>` preview):
    1. Auto-growing `<textarea>` (`field-sizing: content`, `min-block-size: 3lh`, `max-block-size: 8lh`, `resize: none`) for `2. Bệnh ngoại khoa:` with `Đã lưu nháp · Xóa` micro-controls and `Ctrl+Enter` submit shortcut.
    2. Smart derived `<input>` for `I. Lý do vào viện:` (hidden when textarea empty; muted `(Tự tách)` auto-sync state; manual override state with `↺ Tự tách` / `Escape` revert; `xx/100` counter when `> 80` chars; `canSubmit` gated on `trimmedReason.length <= 100` / `!reasonOverLimit`).
  - Single-row unsigned action bar: primary indigo button **`Làm mục A`** (`--his-cover` / `--his-cover-hover`, `flex: 1`) + compact **`Mở ↗`** button.
  - Live multi-step button text (`Đang lưu...` → `Đang gán ký...` → `Đang xác nhận...`) via `MUC_A_PROGRESS_UPDATED`, plus inline vitals summary in `#muc-a-action-status` on completion.
- **D8 (Debounced `chrome.storage.local` Draft Persistence with Unload Flush & LRU-50):**
  - Single map key `STORAGE_KEYS.MUC_A_DRAFTS` (`"hisMucADrafts"`) in the existing `initPopupApp` `storage` (`chrome.storage.local`) parameter, keyed by `patientId`, storing `{ ngoaiKhoa, lyDoOverride, updatedAt }`, `400ms` debounce, lazily hydrated on patient activation (without altering `loadPopupLocalPreferences()`'s 1-call startup keys `[DISCHARGE_SETTINGS, FORM_LEGEND_OPEN]`), flushed inside the existing single `cleanupPopupResources()` `pagehide` handler + optional-chained `doc?.addEventListener?.("visibilitychange", ...)`, LRU cap `50` entries, and cleared on successful `Làm mục A` or `Xóa`.
- **D9 (Zero Circular Imports, v5.10 Popup Bundle-Splitting Parity & Partial-Failure/Timeout Reconciliation):**
  - Preserve v5.10 Popup bundle-splitting architecture: lightweight Popup-used pure helpers (`extractReasonFromNgoaiKhoa`, `formatMucAVitalsSummary`, `sanitizeMucADraftMap`, `getMucADraftFromMap`, `upsertMucADraftMap`, `removeMucADraftFromMap`) live in `extension/src/shared/ui-helpers.js` (zero heavy domain deps) and are re-exported with strict `===` identity by `extension/src/shared/muc-a-domain.js`. `popup.js` imports them only from `ui-helpers.js`, keeping `popup.js` at `7` static modules (`<= 8` invariant in `v510-phase-02`, zero `cover-sheet-domain.js` or `muc-a-domain.js` transitive import).
  - Host the background orchestrator in `extension/src/background/muc-a-service.js`, importing exported `readValidatedSigner`, `requestHisApi`, `fetchPhieuInWithMucBFallback`, and `buildMucAState` (upgraded with an optional 4th parameter `editorRecord = null` for backward-compatible Layer-2 signed status construction) from `cover-sheet-service.js`, lightweight URL/summary helpers from `ui-helpers.js`, and payload/vitals builders from `muc-a-domain.js`. Route `MESSAGE_TYPES.AUTO_FILL_AND_SIGN_MUC_A` in `his-api-service.js` with dedicated `mucAInFlightMap`.

---

## 2. Architectural Impact & Pipeline Diagram

```
popup.js (Tab 2: Làm Hội chẩn — #muc-a-section)
  ├── Draft persistence ──► chrome.storage.local["hisMucADrafts"] (debounce 400ms + flush + LRU 50)
  ├── Runtime listener  ◄── MUC_A_PROGRESS_UPDATED (CHECKING -> SAVING -> SIGNING -> VERIFYING -> DONE)
  └──► "Làm mục A" (click / Ctrl+Enter) ──► AUTO_FILL_AND_SIGN_MUC_A { nbDotDieuTriId, ngoaiKhoa, reasonOverride }
         └──► his-api-service.js (mucAInFlightMap)
                └──► muc-a-service.js
                       ├── 1. Pre-check GET phieu-in/{id} (201 fallback) -> P123 (baoCaoId 463)
                       │      [block ALREADY_SIGNED if signed === true]
                       ├── 2. GET nb-benh-an-muc-a/{id} -> layer-2 signed guard + gioiTinh/tuoi/ngaySinh
                       │      [fail-fast MISSING_PATIENT_DEMOGRAPHICS if unresolved]
                       ├── 3. PUT nb-benh-an-muc-a/{id} -> merged dynamic + 5 chiSoSong vitals + 14 defaults
                       ├── 4. POST nv-lich-su-ky/trinh-ky (L1, baoCaoId 463, viTri 1, flattened duLieu)
                       │      [200 OK empty body; auth error -> abort + evict token]
                       └── 5. Post-check GET phieu-in/{id}
                              [reconcile timeout if signed === true; else partial: true if PUT succeeded]
```

---

## 3. Phased Delivery Roadmap

| Phase | Name | Status | Phase File | Single Verification Test |
|---|---|---|---|---|
| 01 | Shared Constants, Pure Mục A Domain (`muc-a-domain.js`) & Upgraded `computeMucADisplay` View-Model | ✅ Completed | [phase-01-muc-a-domain-and-viewmodel.md](./phase-01-muc-a-domain-and-viewmodel.md) | `extension/test/v513-phase-01-muc-a-domain-and-viewmodel.test.mjs` |
| 02 | Background Mục A Auto-Fill & Sign Orchestrator (`muc-a-service.js`), Progress Broadcast & Message Routing | ✅ Completed | [phase-02-muc-a-background-orchestrator.md](./phase-02-muc-a-background-orchestrator.md) | `extension/test/v513-phase-02-muc-a-background-service.test.mjs` |
| 03 | Compact Popup Mục A UI/UX, Auto-Grow Form, Smart Derived Reason & Debounced LRU Draft Persistence | ✅ Completed | [phase-03-popup-muc-a-ui-and-drafts.md](./phase-03-popup-muc-a-ui-and-drafts.md) | `extension/test/v513-phase-03-popup-muc-a-ui-and-drafts.test.mjs` |
| 04 | Anonymized `Muc-A-HC` Fixtures, Legacy Test Reconciliation, `esbuild` Bundle, Dual-Origin QA Checklist & Static Audit | ✅ Completed | [phase-04-fixtures-reconciliation-e2e-bundle-and-qa.md](./phase-04-fixtures-reconciliation-e2e-bundle-and-qa.md) | `extension/test/v513-phase-04-e2e-dist-and-static-audit.test.mjs` |

---

## 4. Cross-Cutting Constraints & Best-Practice Principles

1. **MV3 Server-Truth & Safe Concurrency:** Never store signing completion state in Service Worker RAM (`mucAInFlightMap` only deduplicates active concurrent promises per `${apiOrigin}::${patientId}`). Always evaluate `phieu-in` and `nb-benh-an-muc-a` server state before mutating.
2. **Existing `assignCoverSheetSigner` Invariant:** `assignCoverSheetSigner` (`P478` + `P116`) must never mutate or sign `P123`.
3. **Zero Circular ESM Imports & Bundle-Splitting Invariant:** `cover-sheet-service.js` exports shared helpers; `muc-a-service.js` imports them; `cover-sheet-service.js` and `referral-service.js` never import `muc-a-service.js`. `muc-a-domain.js` only imports `constants.js` and `ui-helpers.js` (never `cover-sheet-domain.js`), and `popup.js` imports lightweight Mục A helpers solely from `ui-helpers.js`, preserving `v510-phase-02`'s `<= 8` static modules and forbidden-domain-import invariants.
4. **Unicode-Safe Text & HTML Escaping:** Always normalize (`NFC`), segment graphemes via `Intl.Segmenter("vi", { granularity: "grapheme" })`, and escape HTML entities (`&`, `<`, `>`, `"`, `'`) before converting `\r?\n` → `<br>`.
5. **MV3 Listener Hygiene & Minimal DOM Mock Compatibility:** `runtime.onMessage` broadcast listeners in `popup.js` must return `false` synchronously and unsubscribe inside `cleanupPopupResources()`. Keep a single `pagehide` listener on `win` (`cleanupPopupResources` handles draft flush without adding a second `pagehide` listener), register/unregister `visibilitychange` via optional chaining (`doc?.addEventListener?.("visibilitychange", ...)`), and update classes via `el.className` (zero `el.classList`) for compatibility with minimal DOM mocks in legacy tests.
6. **Purity, Security & Dual-Origin Isolation:** Zero `window`/`document`/`chrome.*` in `extension/src/shared/*`, zero external runtime deps, zero dynamic `import()` in `background/`, zero `innerHTML`/`eval`/`new Function`, prototype-pollution safe cloning/flattening (`UNSAFE_OBJECT_KEYS`), zero PII/JWTs in `extension/test/fixtures/`, and strict isolation between `http://10.212.1.100:2301` and `https://api-his.vduh.org`.
