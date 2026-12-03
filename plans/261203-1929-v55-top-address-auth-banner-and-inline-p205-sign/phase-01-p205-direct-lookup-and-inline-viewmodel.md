# Phase 01: Direct P205 Consultation Lookup & Always-Visible Inline View-Model

**Status:** ✅ Completed  
**Dependencies:** None (`v5.4` baseline)  
**Single Verification Test:** `extension/test/v55-phase-01-p205-direct-lookup-and-viewmodel.test.mjs`

---

## 1. Objective

Deliver the backend and pure view-model foundation for `v5.5` Consultation Extract (`P205`) signing:
1. Enhance `getConsultationExtractStatus()` in `extension/src/background/consultation-service.js` so that when an explicit `consultationId` is supplied (such as from `/bien-ban-hoi-chan/chi-tiet/{id}` in the `gan-ki-trich-bien-ban-HC/` capture), it checks `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{patientId}?maManHinh=023&maViTri=02301&chiDinhTuDichVuId={consultationId}` directly first (1 RTT, independent of `dsTrangThaiHoiChan=0,150`), falling back to the list scan only when needed.
2. Refactor `computeConsultationExtractDisplay()` in `extension/src/shared/ui-helpers.js` for the always-visible inline `Gán ký` header button, enabling 1-click direct signing before `Kiểm tra` while cleanly disabling when busy, loading, confirmed empty (`hasConsultations === false`), or already signed (`allSigned`).

---

## 2. Scope

**In Scope:**
- `extension/src/background/consultation-service.js`
- `extension/src/shared/ui-helpers.js`
- `extension/test/v55-phase-01-p205-direct-lookup-and-viewmodel.test.mjs`

**Out of Scope:**
- Popup HTML/CSS/JS and Floating Widget Shadow DOM layout changes (deferred to Phase 02).
- `P208` ("Biên bản Hội chẩn") signing (out of scope per Brief).
- Legacy test reconciliation and fixture creation (deferred to Phase 03).

---

## 3. Requirements

### Functional
- **Direct Consultation Status Fast-Path (`getConsultationExtractStatus`):**
  - Extract `explicitConsultationId = resolvedIds.consultationId` after `resolvePatientAndConsultationIds(input, ...)`.
  - When `explicitConsultationId` is non-null:
    - Immediately call `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{patientId}?maManHinh=023&maViTri=02301&chiDinhTuDichVuId={explicitConsultationId}` (matching request #1 of `gan-ki-trich-bien-ban-HC/`).
    - If the request fails, return that error directly (preserving `NO_TOKEN` / `UNAUTHORIZED` / `API_ERROR` propagation).
    - Parse `formMeta = selectExtractMinutesForm(phieuInRes.json)` and `signStatus = extractExtractMinutesSignStatus(formMeta)`.
    - If `signStatus.exists` is `true`, return immediately (`1` RTT, zero `/nb-bien-ban-hoi-chan?dsTrangThaiHoiChan=...` list query!) with:
      - `patientId`
      - `hasConsultations: true`
      - `hasUnsignedExtract: !signStatus.signed`
      - `allSigned: Boolean(signStatus.signed)`
      - `targetConsultation: !signStatus.signed ? summary : null`
      - `latestConsultation: summary`
      - `consultations: [summary]`
      - `totalConsultationsCount: 1`
      - `currentSigner: signer`
    - If `signStatus.exists` is `false` (no P205 entry on that consultation), fall back to the existing `GET /api/his/v1/nb-bien-ban-hoi-chan?page=0&size=10&dsTrangThaiHoiChan=0%2C150&nbDotDieuTriId={patientId}` hybrid 1-first + parallel tail scan.
  - When `explicitConsultationId` is null (standard patient detail route), preserve the exact existing hybrid 1-first + parallel tail scan behavior without adding requests.
- **1-Click Idempotent Signing (`signConsultationExtract`):**
  - Verify `signConsultationExtract({ nbDotDieuTriId, consultationId })` continues to execute:
    1. Direct `GET phieu-in/{patientId}?maManHinh=023&maViTri=02301&chiDinhTuDichVuId={consultationId}` pre-check (returning `status: "already_signed"` if already signed).
    2. `GET /api/his/v1/nb-bien-ban-hoi-chan/trich-bien-ban?id={targetId}&maBaoCao=trich_bien_ban` with `uri` header -> `baoCaoDaInId`.
    3. `POST /api/his/v1/nv-lich-su-ky/trinh-ky` with `{ baoCaoDaInId, trinhKyVaiTroId: null, nguoiKyId: signer.nhanVienId }` and `uri` header.
    4. Best-effort post-check `GET phieu-in/...` -> `verified: true` when `trangThai >= 10`.
    5. Per-`(apiOrigin, entity)` in-flight promise deduplication via `defaultInFlightMap`.
- **Always-Visible Inline View-Model (`computeConsultationExtractDisplay`):**
  - Return `{ showSignButton: true, canSign, busy, badgeText, badgeTone, infoText, buttonText, buttonTitle }` across all 6 states:
    1. `loading`: `canSign: false`, `badgeText: "Đang kiểm tra..."`, `badgeTone: "badge-muted"`, `buttonText: "Gán ký"`, `buttonTitle: "Đang kiểm tra trạng thái Trích biên bản hội chẩn (P205)..."`.
    2. `checked && hasConsultations === false`: `canSign: false`, `badgeText: "Chưa có BBHC"`, `badgeTone: "badge-muted"`, `buttonText: "Gán ký"`, `buttonTitle: "Bệnh nhân chưa có Biên bản hội chẩn để gán ký (P205)"`.
    3. `hasConsultations === true && hasUnsignedExtract === true`: `canSign: !busy`, `badgeText: "Chưa gán ký"`, `badgeTone: "badge-warn"`, `buttonText: busy ? "Đang ký..." : "Gán ký"`, `buttonTitle: "Gán ký Trích biên bản hội chẩn (P205)"`.
    4. `hasConsultations === true && hasUnsignedExtract === false`: `canSign: false`, `badgeText: "Đã gán ký"`, `badgeTone: "badge-ok"`, `buttonText: "Gán ký"`, `buttonTitle: "Trích biên bản hội chẩn (P205) đã được gán ký"`.
    5. `checked && error`: `canSign: !busy`, `badgeText: "Lỗi kiểm tra"`, `badgeTone: "badge-warn"`, `buttonText: busy ? "Đang ký..." : "Gán ký"`, `buttonTitle: "Thử gán ký trực tiếp Trích biên bản hội chẩn (P205)"`.
    6. Unchecked default (`!checked`): `canSign: !busy`, `badgeText: "Chưa kiểm tra"`, `badgeTone: "badge-muted"`, `buttonText: busy ? "Đang ký..." : "Gán ký"`, `buttonTitle: "Gán ký trực tiếp Trích biên bản hội chẩn (P205) không cần kiểm tra trước"`.

### Non-Functional
- Keep `extension/src/shared/ui-helpers.js` 100% pure (zero `window`, `document`, or `chrome.*` references).
- Preserve all existing exported function names and signatures (`computeConsultationExtractDisplay`, `getConsultationExtractStatus`, `signConsultationExtract`).

---

## 4. How to Implement

1. **`extension/src/background/consultation-service.js`:**
   - Inside `getConsultationExtractStatus(input, deps)`:
     - Destructure `const { patientId, consultationId } = resolvedIds;` (currently only `patientId` is destructured).
     - Extract a local `buildRecordSummaryFromPhieuIn(recordMeta, phieuInJson)` helper (or reuse `fetchRecordSummary({ id: consultationId })`) so both the direct fast-path and list-scan path produce the exact same summary object shape (`{ id, thoiGianThucHien, loaiHoiChan, capHoiChan, exists, signed, trangThai, lichSuKyId, signerName, signerId, quyenKyTiepTheoId, formMeta }`).
     - Before calling `listUrl`, if `consultationId` is present:
       - Call `fetchRecordSummary({ id: consultationId })`.
       - If `!directRes.ok`, return `directRes.error`.
       - If `directRes.summary.exists`, immediately return `{ ok: true, data: { patientId, hasConsultations: true, hasUnsignedExtract: !directRes.summary.signed, allSigned: Boolean(directRes.summary.signed), targetConsultation: directRes.summary.signed ? null : directRes.summary, latestConsultation: directRes.summary, consultations: [directRes.summary], totalConsultationsCount: 1, currentSigner: signer } }`.
       - Otherwise fall through to the existing `listUrl` scan.
2. **`extension/src/shared/ui-helpers.js`:**
   - Update `computeConsultationExtractDisplay(state = {})`:
     - Compute `const busy = Boolean(state.busy);` and `const compactBtnText = busy ? "Đang ký..." : "Gán ký";`.
     - Return `showSignButton: true` and context-specific `canSign`, `buttonText`, `buttonTitle` in every branch per Section 3.
     - Note: When `state.busy === true` while `state.loading` is falsy, ensure `buttonText` is `"Đang ký..."` and `canSign` is `false` even in the unchecked/unsigned/error states so double clicks are blocked cleanly.

---

## 5. Files to Create / Modify

- **Modify:** `extension/src/background/consultation-service.js` — add direct `consultationId` fast-path in `getConsultationExtractStatus()`.
- **Modify:** `extension/src/shared/ui-helpers.js` — refactor `computeConsultationExtractDisplay()` for always-visible inline `Gán ký` button + 1-click direct signing states.
- **Create:** `extension/test/v55-phase-01-p205-direct-lookup-and-viewmodel.test.mjs` — single comprehensive verification test for Phase 01.

---

## 6. Constraints

- Do not touch any UI files (`popup.*`, `floating-widget.js`, `content-main.js`) or `manifest.json` in Phase 01.
- Do not break existing callers of `getConsultationExtractStatus(patientId)` (without `consultationId`).
- Do not run full-suite `npm test` in Phase 01; run only `v55-phase-01-p205-direct-lookup-and-viewmodel.test.mjs`.

---

## 7. Acceptance Criteria

- [x] `getConsultationExtractStatus({ nbDotDieuTriId: "597314", consultationId: "135169" })` performs exactly 1 `phieu-in` GET request (0 `/nb-bien-ban-hoi-chan` list requests) and detects unsigned/signed `P205` even if the consultation would not be returned by `dsTrangThaiHoiChan=0,150`.
- [x] `getConsultationExtractStatus({ nbDotDieuTriId: "597314", consultationId: "135169" })` gracefully falls back to the list scan when `P205` is absent on the direct `phieu-in` response.
- [x] `getConsultationExtractStatus({ nbDotDieuTriId: "587722" })` (no `consultationId`) retains its exact hybrid 1-first + parallel tail behavior.
- [x] `signConsultationExtract()` executes the exact `gan-ki-trich-bien-ban-HC/` 3-call sequence (`phieu-in` pre-check -> `trich-bien-ban` -> `trinh-ky` -> `phieu-in` post-check), returns `already_signed` idempotently when already signed, and deduplicates concurrent in-flight calls.
- [x] `computeConsultationExtractDisplay()` returns `showSignButton: true`, accurate `canSign`, compact `buttonText`, and descriptive `buttonTitle` across all 6 states, with zero DOM/`chrome.*` references in `ui-helpers.js`.

---

## 8. Single Comprehensive Verification Test

**File:** `extension/test/v55-phase-01-p205-direct-lookup-and-viewmodel.test.mjs`  
**Command:** `node --test --import ./extension/test/setup.mjs ./extension/test/v55-phase-01-p205-direct-lookup-and-viewmodel.test.mjs`

Test cases to cover in this single file:
1. Direct `consultationId` fast-path in `getConsultationExtractStatus()` for unsigned P205 (`trangThai: 0`), signed P205 (`trangThai: 10`), auth error propagation (`401`/`UNAUTHORIZED`), and fallback to list scan when direct `phieu-in` lacks P205.
2. Standard patient-only `getConsultationExtractStatus(patientId)` hybrid scan regression check (no `consultationId` passed).
3. `signConsultationExtract()` 1-click flow matching `gan-ki-trich-bien-ban-HC/` (`baoCaoDaInId`, `trinhKyVaiTroId: null`, `nguoiKyId`, `uri` header, post-check verification, `already_signed` idempotency, and concurrent in-flight lock deduplication).
4. `computeConsultationExtractDisplay()` state matrix across all 6 states (`unchecked`, `loading`, `noConsultations`, `unsigned`, `allSigned`, `error`, plus `busy: true` transitions) and static purity check on `extension/src/shared/ui-helpers.js`.
