# Plan: v5.14 — P205 Level-2 Chair Batch Signing Queue & Outpatient Clinic Consultation Support

**Created:** 2026-12-12  
**Base Version:** `v5.13` (`plans/261210-1935-v513-muc-a-auto-fill-and-sign/`)  
**Status:** ✅ Completed  
**Target Directory:** `extension/` (Chrome Extension MV3, pure ESM source + `esbuild` production bundle at `extension/dist/`)

---

## 1. Executive Summary & Confirmed Decisions

Live HIS captures in `gan-ki-to-HC-bm055/`, `hoichanphongkham/`, `hoichanphongkham2/`, `hoichanphongkham3/`, and `hoichanphongkham4/` confirm two high-value clinical workflow extensions that build directly onto the `v5`–`v5.13` architecture:

1. **P205 (`trich_bien_ban`, `baoCaoId: 41`) Level-2 Chair Batch Signing Queue:** After Level-1 (`THƯ KÝ`, `chuKySo: 1`, `quyenKyId: 3`) is assigned on `P205`, enqueue the consultation into a crash-resilient, origin-scoped `chrome.storage.local` queue and provide a batch action (**Gán ký Chủ tọa tất cả**) callable from any HIS page to assign Level-2 (`CHỦ TỌA`, `chuKySo: 2`, `quyenKyId: 2202`) using each consultation record's actual `chuTriId` (or Settings fallback).
2. **Outpatient Clinic Consultation Support (`/kham-benh/...`):** Recognize outpatient clinic SPA URLs on any `?tab=*` query parameter, fall back to `GET /api/his/v1/nb-dot-dieu-tri/{id}` for patient demographics, force `Mời khoa hội chẩn` to `TRUNG TÂM PHẪU THUẬT CỘT SỐNG` (`id: 180, ma: "B015", vietTat: "PTCS"`), reuse `consultation-autofill-engine.js` and `P205` Level-1 signing seamlessly, and avoid wasted inpatient-only RPCs on clinic pages.

### Confirmed Functional & Architectural Decisions (D1–D9)

- **D1 (Persistent Origin-Scoped P205 Level-2 Queue in `chrome.storage.local`):**
  - Queue and batch progress survive MV3 Service Worker termination (~30s idle / 5m cap), popup close/reopen, browser restart, and Chrome crashes.
  - Storage keys are strictly isolated by `apiOrigin`:
    - Queue array: `hisP205L2Queue::${apiOrigin}` (via `getP205L2QueueStorageKey(apiOrigin)`)
    - Batch snapshot: `hisP205L2Batch::${apiOrigin}` (via `getP205L2BatchStateStorageKey(apiOrigin)`)
  - Items are deduplicated by `String(consultationId)`, capped at `P205_L2_QUEUE_MAX_ENTRIES = 100` (newest-updated retained), and automatically pruned when older than `14` days (`P205_L2_QUEUE_TTL_MS = 14 * 24 * 60 * 60 * 1000`).
  - All read-modify-write mutations inside the Service Worker are serialized per `apiOrigin` via the Web Locks API (`navigator.locks.request`) when available with an in-memory Promise mutex chain (`enqueueP205QueueMutation`) fallback for Node tests. Locks are never nested and are held strictly for the short `storage.get` -> transform -> `storage.set` critical section (never across network `fetch()` calls) to eliminate concurrent read-modify-write race conditions.

- **D2 (Automatic Enqueue After P205 Level-1 Sign + Manual Enqueue for Existing Level-1 Records):**
  - Whenever `signConsultationExtract()` returns `status: "assigned"`, automatically enqueue `{ patientId, consultationId, maHoSo, patientName, lichSuKyId, chairId, chairCode, chairName, addedAt, updatedAt, status: "pending", lastMessage: null }` into the active `apiOrigin` queue (best-effort; queue write failures must never turn a successful Level-1 sign into an error).
  - When inspecting an existing patient whose `P205` already has Level-1 assigned/signed (`signed === true`) and Level-2 unsigned (`level2Signed === false`), surface an inline **`+ Lưu DS chờ C2`** button (`#consult-extract-enqueue-btn`) in `#consultation-extract-section`.

- **D3 (Per-Consultation Chair Resolution with `dsQuyenKyId=2202` Validation & Settings Fallback):**
  - Read `chuTriId` and `chuTri.{id, ma, ten}` from the consultation record (verified in `hoichanphongkham4/`: `chuTriId: 4564`, `chuTri: { id: 4564, ma: "BM055", ten: "Đinh Ngọc Sơn", taiKhoan: "BM055" }`).
  - Validate the resolved `chairId` / `chairCode` against the cached `dsQuyenKyId=2202` permission catalog (`fetchPermissionCatalogWithCache` imported from `cover-sheet-service.js`, zero duplicate network calls).
  - If `chuTriId` is missing on the consultation record or lacks `dsQuyenKyId=2202` permission, fall back to `settings.consultationChairCode` (`Chủ trì hội chẩn` in Settings) validated against `dsQuyenKyId=2202`. If neither resolves to an authorized `2202` signer, fail that item explicitly with `SIGNER_NOT_FOUND` / `NO_SIGN_PERMISSION` without blocking other items.

- **D4 (Server-Truth Pre-Check & Strict Level-1 Digital Signature Gate for Batch Level-2 Signing):**
  - Verified live Level-2 request (`gan-ki-to-HC-bm055/`): `POST /api/his/v1/nv-lich-su-ky/trinh-ky` with `{ "id": lichSuKyId, "chuKySo": 2, "nguoiKyId": chairNhanVienId }`.
  - Before posting Level-2 for each queued item, run server-truth pre-check `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/{patientId}?maManHinh=023&maViTri=02301&chiDinhTuDichVuId={consultationId}`:
    - If `level2Signed === true` → classify as `already_signed` and auto-remove from queue.
    - If `!level1DigitallySigned` (`level1.trangThai !== 50 && !level1.fileSauKy`) → classify as `waiting_l1_digital` (`"Chờ ký số cấp 1 (Thư ký)"`), **keep in queue** for later retry, and proceed to the next item.
    - If `level1DigitallySigned === true && !level2Signed` → resolve chair (`GET /nb-bien-ban-hoi-chan/{id}` if chair not cached on item) → `POST /nv-lich-su-ky/trinh-ky` `{ id: lichSuKyId, chuKySo: 2, nguoiKyId }` → on success (or network timeout reconciled as `level2Signed === true` via post-check `phieu-in`), auto-remove from queue.

- **D5 (MV3-Resilient Sequential Batch Execution, Live Progress & Auth Short-Circuit):**
  - Batch execution (`runP205L2BatchSign`) runs exclusively in the background Service Worker guarded by per-origin `p205BatchInFlightMap`.
  - Items execute sequentially with a `200ms` stagger (`P205_L2_BATCH_STAGGER_MS = 200`, injectable `delayImpl`), enforcing **strictly `<= 1` `chrome.storage.local.set` checkpoint per settled item** (+1 batch start, +1 batch finish) by advancing the next item's `current*` pointer inside the previous item's single batched `{ [queueKey], [batchKey] }` checkpoint (staying well under Chrome's ~120 writes/min storage throttle).
  - `manifest.json` permissions remain strictly `["activeTab", "storage", "webRequest", "clipboardWrite"]` (no `alarms` permission added; `fetch()` calls and checkpoint writes reset Chrome's 30s idle timer, and SW crash/restart recovery handles >5m or browser-restart resumption).
  - Popup subscribes to `chrome.storage.onChanged` for `hisP205L2Queue::${apiOrigin}` and `hisP205L2Batch::${apiOrigin}` so closing and reopening the popup renders exact live progress.
  - On Service Worker restart/crash recovery (`getP205L2QueueState`), any orphaned `batchState.running === true` without an active `p205BatchInFlightMap` promise resets `running: false` and converts stuck `"running"` items back to `"pending"`.
  - On `401`/`403`/`NO_TOKEN`/`INVALID_TOKEN`, short-circuit the batch loop immediately (`authStopped: true`), evict the invalid token, and leave remaining queue items intact.
  - Batch signing can be triggered from **any HIS page** (including patient list pages where `activePatientId` is `null`) whenever `hasAuthToken && queueItems.length > 0`.

- **D6 (Outpatient Clinic Route Recognition — Any `?tab=*`):**
  - Support `/kham-benh/{phongId}/{dvKhamId}/{nbDotDieuTriId}` and `/kham-benh/{phongId}/{dvKhamId}/{nbDotDieuTriId}/{maHoSo}` across any query parameters (`?tab=0`, `?tab=4`, or none; verified in `hoichanphongkham2/3/4/`) inside `parseHisRoute()`.
  - Return `{ webOrigin, apiOrigin, routeType: "clinic_consultation", patientId: nbDotDieuTriId, consultationId: null }`.

- **D7 (Clinic Consultation Context Fallback & Mandatory Spine Center Department):**
  - Extend `getConsultationContext(input, deps)` to inspect `input.routeType`.
  - On `routeType === "clinic_consultation"`, skip `GET /api/his/v1/nb-dot-dieu-tri/noi-tru/{id}` and directly fetch `GET /api/his/v1/nb-dot-dieu-tri/{id}` (plus fall back cleanly on non-clinic routes if `noi-tru/{id}` fails with a non-auth error).
  - Whenever `routeType === "clinic_consultation"` or `noiTru === false`, ALWAYS populate `Mời khoa hội chẩn` with **`TRUNG TÂM PHẪU THUẬT CỘT SỐNG`** (`CLINIC_DEFAULT_CONSULTATION_DEPARTMENT = { id: 180, code: "B015", name: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG", shortName: "PTCS" }`, verified in `hoichanphongkham4/` `dsKhoaHoiChanId: [180]`).
  - Reuse the exact existing `consultation-autofill-engine.js`, `consultation-modal-locator.js`, and `P205` Level-1 signing pipeline.

- **D8 (Clinic Popup UX & Zero Wasted Inpatient RPCs):**
  - When Popup opens on `routeType === "clinic_consultation"`, use `isInpatientPatientContext()` (`Boolean(activePatientId && activeRouteType !== "clinic_consultation")`) to keep all inpatient-only controls disabled across both tabs (`autofillBtn`, Pre-op, Mục A, Cover Sheet, Referral/Director) and hide `#preop-prep-section` and `#muc-a-section`:
    - Automatically activate the `Hội chẩn` tab (`ariaTabs.activate("consultation", ...)`).
    - Enable `consultAutofillBtn` and `P205` check/sign controls.
    - Guard **both** startup hydration and `ariaTabs.onSelect` (Tab 1 & Tab 2 switches) so inpatient-only RPCs (`GET_PREOP_PIPELINE_STATE`, `GET_COVER_SHEET_STATUS`, `GET_REFERRAL_STATUS`, `GET_PATIENT_ADDRESS`, and Mục A draft hydration) are never fired on `clinic_consultation`.

- **D9 (Strict Architectural & Performance Invariant Preservation):**
  - Preserve `v510-phase-02` Popup bundle-splitting invariant (`popup.js <= 8` static ES modules, `< 260 KB` total static source across the `popup.js` import graph — currently `226.3 KB` leaving `~33.7 KB` headroom — and zero imports of `consultation-domain.js` or other heavy `*-domain.js`): place lightweight queue/display helpers in `extension/src/shared/ui-helpers.js` and re-export them with strict `===` identity from `extension/src/shared/consultation-domain.js`.
  - Preserve `loadPopupLocalPreferences()` 1-call startup (`[DISCHARGE_SETTINGS, FORM_LEGEND_OPEN]`) and minimal-DOM test compatibility: guard P205 L2 queue storage hydration and `storageOnChanged` observer on presence of `#p205-l2-queue-panel` / `#p205-l2-batch-btn`, and unsubscribe inside the single existing `cleanupPopupResources()` `pagehide` handler.
  - Zero circular ESM imports across `shared/`, `popup/`, `content/`, and sibling `background/` services (excluding the legacy `his-api-service.js` hub, matching `v5.12`/`v5.13`; `cover-sheet-service.js` never imports `consultation-service.js`), zero `innerHTML`/`eval`/`new Function`, and `el.className`-only DOM mutations (zero `el.classList`).

---

## 2. Architectural Impact & Pipeline Diagram

```
[Clinic Route /kham-benh/{phongId}/{dvKhamId}/{nbDotDieuTriId}(/{maHoSo})?tab=*]
   │
   ├──► url-parser.js: parseHisRoute() -> { routeType: "clinic_consultation", patientId }
   ├──► popup.js: auto-tab "consultation", skip inpatient RPCs, enable Consult Autofill + P205
   └──► content-main.js -> GET_CONSULTATION_CONTEXT { nbDotDieuTriId, routeType }
          └──► consultation-service.js: skip noi-tru/{id}, fetch nb-dot-dieu-tri/{id},
               force department = TRUNG TÂM PHẪU THUẬT CỘT SỐNG (id: 180, B015)

[P205 Level-1 -> Level-2 Batch Queue Pipeline]
   popup.js (#consult-extract-sign-btn / #consult-extract-enqueue-btn)
     └──► SIGN_CONSULTATION_EXTRACT / ADD_P205_L2_QUEUE_ITEM
            └──► consultation-service.js (enqueueP205QueueMutation Promise mutex)
                   └──► chrome.storage.local["hisP205L2Queue::<apiOrigin>"]
                          ▲
   popup.js (#p205-l2-batch-btn on ANY HIS page)
     └──► RUN_P205_L2_BATCH_SIGN ──► his-api-service.js (createMessageHandler + p205BatchInFlightMap)
            └──► consultation-service.js: runP205L2BatchSign()
                   ├── 1. Pre-check GET phieu-in/{patientId}?maManHinh=023&maViTri=02301&chiDinhTuDichVuId={id}
                   │      ├── L2 signed?         -> remove from queue (already_signed)
                   │      └── L1 trangThai != 50? -> keep in queue (waiting_l1_digital)
                   ├── 2. Resolve chair: item/record chuTriId -> fallback settings.consultationChairCode
                   │      └── validate against cached dsQuyenKyId=2202 (cover-sheet-service.js)
                   ├── 3. POST nv-lich-su-ky/trinh-ky { id: lichSuKyId, chuKySo: 2, nguoiKyId }
                   │      └── reconcile timeouts via post-check phieu-in; abort loop on 401/403
                   └── 4. Single batched checkpoint to chrome.storage.local (queue + batchState)
                          └──► chrome.storage.onChanged ──► live popup.js progress & row status
```

---

## 3. Phased Delivery Roadmap

| Phase | Name | Status | Phase File | Single Verification Test |
|---|---|---|---|---|
| 01 | Shared Clinic Routes, Pure P205 Level-2 Domain & Queue View-Models | ✅ Completed | [phase-01-shared-routes-p205-l2-domain-and-viewmodel.md](./phase-01-shared-routes-p205-l2-domain-and-viewmodel.md) | `extension/test/v514-phase-01-routes-p205-l2-domain-and-viewmodel.test.mjs` |
| 02 | Background P205 Level-2 Batch Queue Service, Mutex, Crash Recovery & Clinic Context | ✅ Completed | [phase-02-p205-l2-batch-and-clinic-service.md](./phase-02-p205-l2-batch-and-clinic-service.md) | `extension/test/v514-phase-02-p205-l2-batch-and-clinic-service.test.mjs` |
| 03 | Popup P205 Level-2 Queue Panel, Batch Controls & Clinic Consultation UX | ✅ Completed | [phase-03-popup-p205-l2-queue-and-clinic-ui.md](./phase-03-popup-p205-l2-queue-and-clinic-ui.md) | `extension/test/v514-phase-03-popup-p205-l2-queue-and-clinic-ui.test.mjs` |
| 04 | Anonymized Fixtures, `.gitignore` Hygiene, Legacy Reconciliation, `esbuild` Bundle & QA | ✅ Completed | [phase-04-fixtures-reconciliation-e2e-bundle-and-qa.md](./phase-04-fixtures-reconciliation-e2e-bundle-and-qa.md) | `extension/test/v514-phase-04-e2e-dist-and-static-audit.test.mjs` |

---

## 4. Cross-Cutting Constraints & Best-Practice Principles

1. **MV3 Ephemeral Worker Resilience:** Never rely on Service Worker RAM as the source of truth for the Level-2 signing queue; persist all queue items and batch checkpoints in `chrome.storage.local` keyed by `apiOrigin`, serialize all mutations via Web Locks API (`navigator.locks`) with Promise mutex fallback (`enqueueP205QueueMutation`) held strictly for storage RMW (never across `fetch()`), and recover orphaned `"running"` states on restart.
2. **Storage Write-Throttle & Quota Discipline:** Enforce strictly `<= 1` `chrome.storage.local.set` per settled queue item during batch execution (+1 start, +1 finish, combining queue + batch state writes and advancing `current*` pointers in the same checkpoint) and wrap storage writes defensively against `QUOTA_BYTES` errors.
3. **Zero Circular Imports & Bundle-Splitting Parity:** `consultation-service.js` imports `fetchPermissionCatalogWithCache` from `cover-sheet-service.js` (one-way; zero circular imports across `shared/`, `popup/`, `content/`, and sibling `background/` services excluding the legacy `his-api-service.js` hub); `popup.js` remains at `<= 8` static ES modules and `< 260 KB` total static graph source with zero heavy `*-domain.js` imports.
4. **Minimal-DOM Test Compatibility & Listener Hygiene:** Update classes exclusively via `el.className`, construct dynamic queue DOM rows strictly via `createElement` + `textContent` (zero `innerHTML`), keep `loadPopupLocalPreferences()` at 1 startup call with `[DISCHARGE_SETTINGS, FORM_LEGEND_OPEN]`, and unregister `storageOnChanged` inside the single `cleanupPopupResources()` `pagehide` listener.
5. **Security & Privacy Hygiene:** Never commit live JWTs, patient names, or capture archives (`HIS-VDUH/`, `gan-ki-to-HC-bm055/`, `hoichanphongkham*/`, `*.zip`); scrub all test fixtures (zero `eyJ`, `Bearer `, `VD-HIS-APP-`, `anhKy`/`anh-ky`, `soCanCuoc`, `soBaoHiemXaHoi`, `soDienThoai`, `ngaySinh`, `diaChi`, BHYT, `.png`/`.jpg`); enforce prototype-pollution guards (`__proto__`, `constructor`, `prototype`) on storage deserialization; and isolate LAN vs `api-his.vduh.org` origins strictly.
