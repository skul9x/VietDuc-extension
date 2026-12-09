# Plan: v5.12 — Two-Level Cover Sheet Signing (`P478` L1 → L2) & Director Two-Form Signing (`Gán kí thủ trưởng` `P036`, `P060`)

**Created:** 2026-12-09  
**Base Version:** `v5.11` (`plans/261208-1930-v511-his-vduh-domain-migration/`)  
**Approved Brief:** `docs/BRIEF-v512-p478-two-level-signing.md`  
**Status:** ✅ Completed  
**Target Directory:** `extension/` (Chrome Extension MV3, pure ESM source + `esbuild` production bundle at `extension/dist/`)

---

## 1. Executive Summary & Confirmed Decisions

Live HIS captures in `ki-to-bia/` and `Gan-ki-thu-truong/` (inpatient `594441`) establish two complementary Level-2 (`chuKySo: 2`, `quyenKyId: 2202` `KCV`) signing workflows sharing **`Thủ trưởng đơn vị*`** (`hospitalDirectorCode`) and the 15-minute 2-tier `dsQuyenKyId=2202` cache:

### A. Surgical Cover Sheet (`P478` / `EMR_BA001.1` / `baoCaoId: 1002`, `soCapKy: 2`)
- **D1 (Level-2 Signer Source — 1A):** Reuse `hospitalDirectorCode` ("Thủ trưởng đơn vị*") from `chrome.storage.local` (shared with `P054` `KCV / 2202`, zero new Settings fields). Validate and resolve `nguoiKyId` via `GET /api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=2202` through `session-catalog-cache.js`.
- **D2 (Level-1 First + Non-Blocking Continuation — 2B & 3):** Always execute `P478 Level 1` → `P478 Level 2` → `Mục B (P116)`. If `P478 Level 2` fails with a non-auth error (missing `KCV / 2202` permission, unknown director code, missing `lichSuKyId`, HIS/network error), record `partial: true` leaving `P478` resumable at `1/2` **and still continue to execute `Mục B (P116)`**. Only auth errors (`NO_TOKEN`, `UNAUTHORIZED`, `INVALID_TOKEN`) short-circuit the entire pipeline. `Mục B (P116)` remains Level-1 only. `P478` 2-level signing applies identically in both `ra_vien` and `chuyen_tuyen` modes.
- **D3 (HIS Parity, Resumability & `soCapKy === 1` Adaptation — 5):**
  - Distinguish `level1Signed` (`chuKySo === 1`) and `level2Signed` (`chuKySo === 2` with an actually assigned signer, never a null placeholder!) from `phieu-in` and `nb-benh-an-to-bia.lichSuKy`.
  - If Level 1 was already signed (including by a different clinician), skip Level 1 and resume directly into Level 2 using the existing `lichSuKyId`.
  - If HIS explicitly configures `soCapKy === 1`, automatically skip Level 2 and treat `1/1` as complete.
  - Match HIS Editor's Level-2 sequence (`ki-to-bia/`): `GET /nb-benh-an-to-bia/{id}?...` (mandatory after Level 1 because Level-1 `POST /trinh-ky` returns an empty `200 OK` body) → `PUT /nb-benh-an-to-bia/{id}` → `POST /nv-lich-su-ky/trinh-ky` with `{ baoCaoId, soPhieu, nbDotDieuTriId, khoaChiDinhId: null, khoaThucHienId: null, duLieu, chuKySo: 2, id: lichSuKyId, viTri: 1, nguoiKyId }` (`duLieu` flattens 1-level plain objects including `lichSuKy_*`, preserves `cdTuVong: null`, omits `uniqKey`).
- **D4 (Compact Single-Badge `P478` Popup UI — 4A):** Keep 1 compact sub-badge for `P478` (`P478: Chưa kiểm tra` → `P478: Chưa ký` → `P478: 1/2 cấp` → `P478: Đã ký (2/2)`, or `P478: Đã ký` when `soCapKy === 1`), display both signing levels on `Người ký:`, and lock `"Gán ký Tờ bìa BA + Mục B"` strictly when `P478` has all required levels AND `Mục B (P116)` (if present) is signed.

### B. Director Two-Form Signing (`Gán kí thủ trưởng` — `P036` & `P060` Level 2, `Gan-ki-thu-truong/`)
- **D5 (Captured Wire Protocol & Placeholder `dsChuKy` Guard):**
  - Targets `P036` (`EMR_BA070`, `baoCaoId: 128`, `soCapKy: 2`) and `P060` (`giay_chung_nhan_phau_thuat`, `baoCaoId: 130`, `soCapKy: 2`) directly via `POST /api/his/v1/nv-lich-su-ky/trinh-ky` with minimal body `{ id: lichSuKyId, chuKySo: 2, nguoiKyId }` (no `PUT` or print-render RPC needed).
  - **Critical HIS Quirk:** After Level 1 is digitally signed (`trangThai: 50`), HIS pre-creates an empty placeholder Level-2 entry inside `dsChuKy`: `{ chuKySo: 2, nguoiKyId: null, tenNguoiKy: null, quyenKyId: 2202, trangThai: 10 }` while `dsSoPhieu[i].chuKySo === 1`. Both `P478` and `P036`/`P060` MUST evaluate `isSignatureEntryAssigned(l2Entry)` (`nguoiKyId != null || tenNguoiKy != null || trangThai >= 50 || fileSauKy != null`) so empty placeholders are never misread as assigned.
- **D6 (UI Placement — 1A & Shared Signer — 2):** Place button **`Gán kí thủ trưởng`** inside the existing Tab 1 `4 tờ` card (`#referral-section`) directly beneath the 4-form sign button, with `#director-sign-info` and `#director-sign-status`, hydrated with **0 extra RPCs** from existing `GET_REFERRAL_STATUS`. Uses shared `hospitalDirectorCode` (`Thủ trưởng đơn vị*`).
- **D7 (Strict Level-1 Digital Signature Gate — 3B):** Block Level-2 dispatch upfront per item unless Level 1 is **digitally signed** (`lichSuKyId != null` AND `L1.trangThai >= 50 || L1.fileSauKy != null || L1.thoiGianKy != null`). Items missing Level 1 or only assigned (`trangThai: 10`) are rejected before calling `POST /trinh-ky` with `LEVEL1_NOT_DIGITALLY_SIGNED`.
- **D8 (Multi-Item, Missing Form, Continuation & Lock — 4A/4B/4C/5):**
  - Process **all** existing unsigned Level-2 `P060` items (multiple surgeries).
  - Silently skip missing `P060` (non-surgical patients; not an error).
  - Continue across remaining items if one item is blocked (`3B`) or fails a non-auth HIS call, returning `partial: true` with item-level status breakdown. Short-circuit immediately on auth errors (`NO_TOKEN`, `UNAUTHORIZED`, `INVALID_TOKEN`).
  - Active in **both** `Ra viện` and `Chuyển tuyến` modes; locks to `"Đã gán kí thủ trưởng"` when `existingCount > 0 && assignedCount === existingCount`.

---

## 2. Architectural Impact & Resumable Pipeline Diagram

To avoid circular ESM imports while sharing the 15-minute 2-tier `dsQuyenKyId=2202` cache across `P054`, `P478` Level 2, and `P036`/`P060` Level 2, `fetchPermissionCatalogWithCache` lives in `extension/src/background/cover-sheet-service.js` and is imported by `extension/src/background/referral-service.js` (sharing key `${STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX}${apiOrigin}::2202`).

```
popup.js (Tab 1)
  ├──► "Gán ký Tờ bìa BA + Mục B" ──► ASSIGN_COVER_SHEET_SIGNER (+ settings)
  │      └──► his-api-service.js (coverSheetInFlightMap)
  │             └──► cover-sheet-service.js
  │                    ├── P478 L1 (chuKySo: 1, jwt.nhanVienId) [skip if signed]
  │                    ├── P478 L2 (chuKySo: 2, hospitalDirectorCode, KCV 2202)
  │                    │     [skip if soCapKy===1 or assigned; non-auth fail -> partial, CONTINUE]
  │                    ├── Mục B P116 (Level 1 only) [always runs unless auth error]
  │                    └── Post-Check GET phieu-in reconciliation
  │
  └──► "Gán kí thủ trưởng" (inside #referral-section, both modes) ──► SIGN_DIRECTOR_TWO_FORMS (+ settings)
         └──► his-api-service.js (referralInFlightMap)
                └──► referral-service.js (imports fetchPermissionCatalogWithCache(2202))
                       ├── GET phieu-in (maManHinh=001&maViTri=00101) -> P036 + all P060
                       ├── Resolve hospitalDirectorCode in KCV 2202 catalog
                       ├── For each item in [P036, ...P060]:
                       │     ├─ skip if L2 already assigned (nguoiKyId != null)
                       │     ├─ gate 3B: block if L1 not digitally signed (continue next item)
                       │     └─ POST /trinh-ky { id: lichSuKyId, chuKySo: 2, nguoiKyId }
                       │          [auth error -> abort; non-auth fail -> partial, CONTINUE]
                       └── Post-Check GET phieu-in reconciliation
```

---

## 3. Phased Delivery Roadmap

| Phase | Name | Status | Phase File | Single Verification Test |
|---|---|---|---|---|
| 01 | Shared Constants, Pure 2-Level `P478` + Director (`P036`/`P060`) Domain & UI View-Models | ✅ Completed | [phase-01-p478-two-level-domain-and-viewmodel.md](./phase-01-p478-two-level-domain-and-viewmodel.md) | `extension/test/v512-phase-01-p478-two-level-domain-and-viewmodel.test.mjs` |
| 02 | Resumable Background 2-Level `P478` & `signDirectorTwoForms` Orchestrators + Shared KCV Cache | ✅ Completed | [phase-02-p478-two-level-background-orchestrator.md](./phase-02-p478-two-level-background-orchestrator.md) | `extension/test/v512-phase-02-p478-two-level-background-service.test.mjs` |
| 03 | Popup 2-Level `P478` Display & `"Gán kí thủ trưởng"` UI + Partial-Recovery UX | ✅ Completed | [phase-03-popup-ui-and-two-level-display.md](./phase-03-popup-ui-and-two-level-display.md) | `extension/test/v512-phase-03-popup-two-level-ui.test.mjs` |
| 04 | Anonymized `ki-to-bia` & `Gan-ki-thu-truong` Fixtures, Legacy Reconciliation, `esbuild` Bundle & E2E/Static Audit | ✅ Completed | [phase-04-fixtures-reconciliation-e2e-bundle-and-qa.md](./phase-04-fixtures-reconciliation-e2e-bundle-and-qa.md) | `extension/test/v512-phase-04-e2e-dist-and-static-audit.test.mjs` |

---

## 4. Cross-Cutting Constraints & Best-Practice Principles

1. **MV3 Server-Truth Resumable State Machine:** Never store mutable signing state in Service Worker RAM (`coverSheetInFlightMap` and `referralInFlightMap` only deduplicate concurrent in-flight promises). Every run evaluates `phieu-in` / `nb-benh-an-to-bia.lichSuKy` directly.
2. **Placeholder Level-2 `dsChuKy` Safety:** Always verify assigned Level-2 entries via `isSignatureEntryAssigned(entry)` (`nguoiKyId != null || tenNguoiKy != null || trangThai >= 50 || fileSauKy != null`), never treating HIS's empty pre-populated `{ chuKySo: 2, nguoiKyId: null, trangThai: 10 }` object as signed.
3. **Strict Level-1 Digital Signature Gate (`3B`) for `Gán kí thủ trưởng`:** Never call `POST /trinh-ky` Level 2 for `P036` or `P060` unless Level 1 is digitally signed (`lichSuKyId != null` and `L1.trangThai >= 50 || L1.fileSauKy != null || L1.thoiGianKy != null`).
4. **Zero Circular ESM Imports:** `cover-sheet-service.js` hosts `fetchPermissionCatalogWithCache`; `referral-service.js` imports it (never vice versa).
5. **Auth Short-Circuit vs. Non-Auth Continuation:** `NO_TOKEN`, `UNAUTHORIZED`, and `INVALID_TOKEN` immediately abort and evict token + origin catalog caches; non-auth errors on `P478` Level 2 continue to `Mục B (P116)`, and non-auth/3B errors on `P036`/`P060` continue to remaining items.
6. **Ambiguous Timeout Reconciliation:** Whenever `POST /trinh-ky` encounters a network timeout after dispatch, post-check `GET phieu-in` reconciles against server truth before reporting failure.
7. **Purity, Security & Origin Isolation:** Keep `extension/src/shared/*` 100% pure (zero `window`, `document`, `chrome.*`), zero external runtime deps, zero dynamic `import()` in `extension/src/background/`, zero `innerHTML`/`eval`/`new Function`, zero PII/JWTs in `extension/test/fixtures/`, and full isolation between `http://10.212.1.100:2301` and `https://his.vduh.org`.
