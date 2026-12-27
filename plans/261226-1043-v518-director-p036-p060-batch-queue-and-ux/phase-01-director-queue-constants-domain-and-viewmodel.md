# Phase 01: Shared Constants, Domain Snapshot & Queue View-Models

**Status:** ✅ Completed  
**Covers:** D3 per-form snapshot/status derivation, D4 shared cross-origin storage keys & queue/batch sanitizers, pure Popup view-models, `referral-domain.js` re-exports

---

## 1. Objective

Add pure, dependency-free constants, prototype-safe data structures, per-form snapshot builders, and Popup UI view-model functions in `constants.js` and `ui-helpers.js` (and re-export them with strict `===` identity from `referral-domain.js`) to power the persistent Director Level-2 (`P036, P060`) batch queue without introducing any new static module dependency in `popup.js` or breaking existing `computeDirectorTwoFormsDisplay()` consumers.

---

## 2. Scope

**In Scope:**
- `extension/src/shared/constants.js`: Add Director L2 queue limits, TTL, stagger delay, frozen item statuses, storage key prefixes, and 5 `MESSAGE_TYPES`.
- `extension/src/shared/ui-helpers.js`: Export shared key builders, patient URL builder, per-form snapshot builder/sanitizer, status derivation, prototype-safe queue/batch CRUD sanitizers, additive `computeDirectorTwoFormsDisplay()` fields, `computeDirectorL2QueueRowDisplay()`, and `computeDirectorL2QueueDisplay()`.
- `extension/src/shared/referral-domain.js`: Re-export the shared Director L2 queue/batch/snapshot helpers from `./ui-helpers.js` with strict `===` identity for Service Worker imports.
- `extension/test/v518-phase-01-director-queue-domain-and-viewmodel.test.mjs`: Single comprehensive unit, contract, and purity test suite for Phase 01.

**Out of Scope:**
- Background queue service, Web Locks mutex, batch orchestration, or SW message routing (Phase 02).
- `popup.html`, `popup.css`, or `popup.js` edits (Phase 03).
- Legacy test reconciliation or `extension/dist/` rebuild (Phase 04).

---

## 3. Requirements

### Functional
1. **Constants (`extension/src/shared/constants.js`):**
   - `DIRECTOR_L2_QUEUE_MAX_ENTRIES = 100`
   - `DIRECTOR_L2_QUEUE_TTL_MS = 14 * 24 * 60 * 60 * 1000`
   - `DIRECTOR_L2_BATCH_STAGGER_MS = 200`
   - `DIRECTOR_L2_ITEM_STATUSES = Object.freeze({ PENDING: "pending", RUNNING: "running", PARTIAL: "partial", WAITING_L1_DIGITAL: "waiting_l1_digital", ERROR: "error" })`
   - `STORAGE_KEYS.DIRECTOR_L2_QUEUE_ORIGIN_PREFIX = "hisDirectorL2Queue::"`
   - `STORAGE_KEYS.DIRECTOR_L2_BATCH_ORIGIN_PREFIX = "hisDirectorL2Batch::"`
   - `MESSAGE_TYPES`:
     - `GET_DIRECTOR_L2_QUEUE_STATE: "GET_DIRECTOR_L2_QUEUE_STATE"`
     - `ADD_DIRECTOR_L2_QUEUE_ITEM: "ADD_DIRECTOR_L2_QUEUE_ITEM"`
     - `REMOVE_DIRECTOR_L2_QUEUE_ITEM: "REMOVE_DIRECTOR_L2_QUEUE_ITEM"`
     - `CLEAR_DIRECTOR_L2_QUEUE: "CLEAR_DIRECTOR_L2_QUEUE"`
     - `RUN_DIRECTOR_L2_BATCH_SIGN: "RUN_DIRECTOR_L2_BATCH_SIGN"`
2. **Storage Key & URL Helpers (`extension/src/shared/ui-helpers.js`):**
   - `getDirectorL2QueueStorageKey(apiOriginOrScope)` and `getDirectorL2BatchStateStorageKey(apiOriginOrScope)`: mirror `getP205L2QueueStorageKey` / `getP205L2BatchStateStorageKey` semantics — resolve both LAN (`http://10.212.1.100:2320` / `:2301`) and `https://his.vduh.org` / `https://api-his.vduh.org` to `HIS_SHARED_WORKFLOW_SCOPE` (`"vduh-his"`), yielding `"hisDirectorL2Queue::vduh-his"` and `"hisDirectorL2Batch::vduh-his"`, while preserving isolated normalized strings for unknown custom origins.
   - `buildPatientDetailWebUrl(patientId, webOrigin = HIS_WEB_ORIGIN)`: normalize positive integer `patientId` (return `null` if invalid), validate `webOrigin` as an `http:` or `https:` origin (rejecting non-HTTP(S) schemes such as `javascript:` or malformed strings by returning `null` when explicitly supplied and invalid, and stripping trailing slashes), and return `${normalizedWebOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/${encodeURIComponent(id)}`.
3. **Per-Form Snapshot & Status Derivation (`extension/src/shared/ui-helpers.js`):**
   - `buildDirectorFormsSnapshot(directorTwoForms, failedItems = [])`:
     - Produces a plain JSON-safe object keyed only by `"P036"` and `"P060"` (when `exists === true` or `totalCount > 0`), each holding non-negative integer counts: `{ total, assigned, ready, waitingL1, error }`.
     - Counts `failedItems` whose `attempted === true` (API/permission failures, not Gate 3B pre-blocks) into `error` for their matching `formCode`, clamped so `assigned + ready + waitingL1 + error <= total` where unattempted blocked items populate `waitingL1`.
   - `sanitizeDirectorFormsSnapshot(rawSnapshot)`:
     - Strictly accepts only own keys `"P036"` and `"P060"` (ignoring `__proto__`, `constructor`, `prototype`, or unknown keys), sanitizes each count via `toNonNegativeInt`, skips forms with `total === 0`, and returns a clean plain object (or `null` when empty/invalid).
   - `deriveDirectorQueueItemStatus(formsSnapshot, { failedCount = 0 } = {})`:
     - Returns `ERROR` if `failedCount > 0` or any form has `error > 0`.
     - Returns `PARTIAL` if total `assigned > 0` and total `assigned < total`.
     - Returns `WAITING_L1_DIGITAL` if total `assigned === 0`, total `ready === 0`, and total `waitingL1 > 0`.
     - Returns `PENDING` otherwise.
4. **Prototype-Safe Queue & Batch Sanitizers (`extension/src/shared/ui-helpers.js`):**
   - `sanitizeDirectorL2QueueItem(rawItem, nowMs = Date.now())`:
     - Requires positive integer string `patientId`.
     - Validates `updatedAt` against `DIRECTOR_L2_QUEUE_TTL_MS` (prunes expired entries).
     - Validates `status` against `VALID_DIRECTOR_L2_STATUS_SET` (default `"pending"`).
     - Sanitizes: `{ patientId, maHoSo, patientName, formsSnapshot, status, lastMessage, addedAt, updatedAt }`.
   - `sanitizeDirectorL2Queue(rawQueue, nowMs = Date.now())`:
     - Deduplicates by `patientId` (keeping newest `updatedAt`), sorts newest-first (`updatedAt desc`, tie-break `Number(patientId) desc`), prunes TTL-expired/invalid items, and caps at `DIRECTOR_L2_QUEUE_MAX_ENTRIES` (`100`).
   - `upsertDirectorL2Queue(queue, rawItem, nowMs = Date.now())`:
     - Immutably inserts or merges metadata (`maHoSo`, `patientName`, `formsSnapshot`, `status`, `lastMessage`) while preserving original `addedAt` when already present and updating `updatedAt = now`.
     - Resets stale status to `PENDING` when `rawItem.status` is omitted; preserves `existing.lastMessage` only when an explicit `status` is supplied without overriding `lastMessage`.
   - `removeDirectorL2QueueItem(queue, patientId, nowMs = Date.now())`:
     - Immutably removes the matching entry and re-sanitizes.
   - `sanitizeDirectorL2BatchState(rawState)`:
     - Returns `{ running, total, completed, assignedCount, alreadySignedCount, partialCount, waitingL1Count, failedCount, authStopped, currentPatientId, currentPatientName, lastMessage, startedAt, finishedAt }`.
5. **View-Model Functions (`extension/src/shared/ui-helpers.js`):**
   - Extend `computeDirectorTwoFormsDisplay(state)` **additively** (preserving all 9 existing properties and exact return strings):
     - `inlineButtonText`: `"Đang gán..."` when `busy`, `"Đã gán"` when `allAssigned`, else `"Gán ngay"`.
     - `canEnqueue`: `Boolean(isChecked && existingCount > 0 && !allAssigned)`.
     - `directorSignerLabel`: `formatDirectorDisplayLabel(source.directorCode, source.directorName) ?? "Chưa cấu hình"`.
   - `computeDirectorL2QueueRowDisplay(item, { activePatientId = null, running = false, currentBatchPatientId = null } = {})`:
     - Computes `{ patientId, displayName, metaText, isCurrent, status, statusLabel, statusTone, formPills, lastMessage, openAriaLabel, removeAriaLabel, removeDisabled }`.
     - Dynamically renders status `"Đang xử lý"` when `item.status === "running"` or `(running && currentBatchPatientId && item.patientId === String(currentBatchPatientId))` so batch execution does not need to rewrite every queued row to `"running"` upfront.
     - `formPills`: array of `{ code, text, tone, tooltip }` for each form present in `item.formsSnapshot`, keeping `text` free of duplicate glyphs because CSS `::before` renders alt-suppressed markers (`✓ `, `• `, `! `, `› `):
       - Assigned (`assigned === total`): `text: code` (e.g., `"P036"`), `tone: "badge-ok"` (`::before` renders `"✓ "`).
       - Error (`error > 0`): `text: "${code} lỗi"`, `tone: "badge-error"` (`::before` renders `"! "`).
       - Partial multi-item (`assigned > 0 && assigned < total`): `text: "${code} ${assigned}/${total}"`, `tone: "badge-warn"` (`::before` renders `"• "`).
       - Waiting L1 (`ready === 0 && waitingL1 > 0`): `text: "${code} chờ C1"`, `tone: "badge-warn"` (`::before` renders `"• "`).
       - Ready (`ready > 0`): `text: "${code} sẵn sàng"`, `tone: "badge-info"` (`::before` renders `"› "`).
       - Each pill carries full descriptive Vietnamese `tooltip` (e.g., `"P036 — Giấy ra viện: Đã gán Thủ trưởng"`).
   - `computeDirectorL2QueueDisplay({ queue = [], batchState = null, hasAuthToken = false, loading = false, batchStateSanitized = false, directorCode = null, directorName = null } = {})`:
     - Computes `{ count, running, badgeText, badgeTone, canRunBatch, canClear, buttonText, summaryText, progressPercent, progressValueText, progressVisible, progressLabel, directorSignerLabel }`.
     - `progressPercent`: integer `0..100` (`Math.min(100, Math.round((completed / progressTotal) * 100))` when `progressTotal > 0`, else `0`).
     - `progressValueText`: `"${completed}/${progressTotal} bệnh nhân (${progressPercent}%)"` when `progressTotal > 0`, else `"0/0 bệnh nhân (0%)"` (bound to `aria-valuetext`).
     - `progressVisible`: `Boolean(running)`.
     - `badgeText`: `"Đang chạy k/N"` when running, `"0 BN"` when empty, `"Chờ gán: N"` otherwise.
     - `buttonText`: `"Đang gán Thủ trưởng (k/N)..."` when running, else `"Gán kí Thủ trưởng tất cả (N)"`.
6. **Re-exports (`extension/src/shared/referral-domain.js`):**
   - Re-export `getDirectorL2QueueStorageKey`, `getDirectorL2BatchStateStorageKey`, `buildPatientDetailWebUrl`, `buildDirectorFormsSnapshot`, `sanitizeDirectorFormsSnapshot`, `deriveDirectorQueueItemStatus`, `sanitizeDirectorL2QueueItem`, `sanitizeDirectorL2Queue`, `upsertDirectorL2Queue`, `removeDirectorL2QueueItem`, `sanitizeDirectorL2BatchState`, `computeDirectorL2QueueRowDisplay`, and `computeDirectorL2QueueDisplay` from `./ui-helpers.js` with strict `===` reference equality.

### Non-Functional
- **Purity:** Zero `window`, `document`, `chrome.*`, or `.toISOString()` in `src/shared/*`.
- **Module Graph:** `ui-helpers.js` imports strictly from `./constants.js` and `./url-parser.js`.
- **Prototype Safety:** Guard all dynamic property reads with `readOwn()` / `Object.hasOwn()` and reject `UNSAFE_OBJECT_KEYS` (`__proto__`, `constructor`, `prototype`).

---

## 4. How to Implement

1. Edit `extension/src/shared/constants.js`:
   - Place `DIRECTOR_L2_QUEUE_MAX_ENTRIES`, `DIRECTOR_L2_QUEUE_TTL_MS`, `DIRECTOR_L2_BATCH_STAGGER_MS`, and frozen `DIRECTOR_L2_ITEM_STATUSES` right below `DIRECTOR_SIGN_FORM_SPECS`.
   - Add `DIRECTOR_L2_QUEUE_ORIGIN_PREFIX` and `DIRECTOR_L2_BATCH_ORIGIN_PREFIX` to `STORAGE_KEYS`.
   - Add the 5 `DIRECTOR_L2_*` message constants to `MESSAGE_TYPES` right below `SIGN_DIRECTOR_TWO_FORMS`.
2. Edit `extension/src/shared/ui-helpers.js`:
   - Import `DIRECTOR_L2_ITEM_STATUSES`, `DIRECTOR_L2_QUEUE_MAX_ENTRIES`, `DIRECTOR_L2_QUEUE_TTL_MS`, and `HIS_WEB_ORIGIN` from `./constants.js`.
   - Implement `VALID_DIRECTOR_L2_STATUS_SET`, `getDirectorL2QueueStorageKey`, and `getDirectorL2BatchStateStorageKey` reusing the existing `normalizeWorkflowScopeForStorage` helper used by `getP205L2QueueStorageKey`.
   - Implement `buildPatientDetailWebUrl`, `buildDirectorFormsSnapshot`, `sanitizeDirectorFormsSnapshot`, `deriveDirectorQueueItemStatus`, `sanitizeDirectorL2QueueItem`, `sanitizeDirectorL2Queue`, `upsertDirectorL2Queue`, `removeDirectorL2QueueItem`, and `sanitizeDirectorL2BatchState` following the exact style and helpers of the existing P205 L2 block.
   - Add the 3 additive fields (`inlineButtonText`, `canEnqueue`, `directorSignerLabel`) to `computeDirectorTwoFormsDisplay()`.
   - Implement `computeDirectorL2QueueRowDisplay()` and `computeDirectorL2QueueDisplay()`.
3. Edit `extension/src/shared/referral-domain.js`:
   - Import and re-export all 13 new pure helpers directly from `./ui-helpers.js` without wrapping them (preserving strict `===` identity).

---

## 5. Files to Create / Modify

| Action | File | Purpose |
|---|---|---|
| Modify | `extension/src/shared/constants.js` | Add Director L2 queue/batch constants, storage prefixes, and 5 `MESSAGE_TYPES` |
| Modify | `extension/src/shared/ui-helpers.js` | Add pure Director L2 queue/batch sanitizers, snapshot derivation, URL helper, and view-models; extend `computeDirectorTwoFormsDisplay()` additively |
| Modify | `extension/src/shared/referral-domain.js` | Re-export Director L2 helpers from `./ui-helpers.js` with `===` identity |
| Create | `extension/test/v518-phase-01-director-queue-domain-and-viewmodel.test.mjs` | Single comprehensive verification suite for Phase 01 |

---

## 6. Dependencies

- Existing `v5.17` `constants.js`, `url-parser.js` (`resolveHisSharedWorkflowScope`), `ui-helpers.js` (`computeDirectorTwoFormsDisplay`, `readOwn`, `toNonNegativeInt`, `normalizeWorkflowScopeForStorage`), and `referral-domain.js`.
- Blocks Phase 02 and Phase 03.

---

## 7. Constraints

- `ui-helpers.js` MUST import ONLY from `./constants.js` and `./url-parser.js`.
- Zero `window`, `document`, `chrome.*`, or `.toISOString()` in `src/shared/*`.
- All 9 pre-existing fields returned by `computeDirectorTwoFormsDisplay()` (`statusText`, `statusTone`, `buttonText`, `allAssigned`, `disabled`, `existingCount`, `assignedCount`, `readyCount`, `blockedCount`) MUST remain identical.
- Never allow `__proto__`, `constructor`, or `prototype` keys inside `formsSnapshot`.

---

## 8. Acceptance Criteria

1. LAN (`http://10.212.1.100:2320`, `http://10.212.1.100:2301`) and `https://his.vduh.org` / `https://api-his.vduh.org` both map to `hisDirectorL2Queue::vduh-his` and `hisDirectorL2Batch::vduh-his`; unknown custom origins remain isolated.
2. `buildDirectorFormsSnapshot()` + `deriveDirectorQueueItemStatus()` accurately classify `PENDING`, `PARTIAL` (e.g., `P036` assigned + `P060` waiting C1), `WAITING_L1_DIGITAL`, and `ERROR` (attempted API failures).
3. `sanitizeDirectorL2Queue()` deduplicates by `patientId`, strips invalid/prototype/expired (> 14d) entries, sorts newest-first, and caps at 100 entries.
4. `computeDirectorTwoFormsDisplay()` preserves all legacy properties identically while exposing `inlineButtonText`, `canEnqueue`, and `directorSignerLabel`.
5. `computeDirectorL2QueueRowDisplay()` and `computeDirectorL2QueueDisplay()` produce clean Vietnamese labels, dynamic `"Đang xử lý"` state via `currentBatchPatientId`, non-empty per-form pills without duplicate glyph text, exact `0..100` `progressPercent`, human-readable `progressValueText`, and proper `canRunBatch` / `canClear` locks.
6. Every re-exported function on `referral-domain.js` satisfies strict `===` identity with `ui-helpers.js`, and static purity audit passes.

---

## 9. Comprehensive File-Based Test

- **Test File:** `extension/test/v518-phase-01-director-queue-domain-and-viewmodel.test.mjs`
- **Required Verification Coverage (`node:test` + `node:assert/strict`):**
  1. Constants values, `Object.isFrozen(DIRECTOR_L2_ITEM_STATUSES)`, storage prefixes, and 5 `MESSAGE_TYPES`.
  2. Shared cross-origin storage keys for LAN, `his.vduh.org`, `vduh-his`, and isolated custom origin fallback; `buildPatientDetailWebUrl()` valid/invalid IDs, trailing-slash stripping, and rejection of non-HTTP(S) / malformed origins (e.g., `javascript:`).
  3. `buildDirectorFormsSnapshot()`, `sanitizeDirectorFormsSnapshot()` (including `__proto__`/`constructor` rejection and `total === 0` drop), and `deriveDirectorQueueItemStatus()` across full/partial/waiting/error/multi-P060 cases.
  4. `sanitizeDirectorL2QueueItem()`, `sanitizeDirectorL2Queue()` (dedup, newest-first sort, tie-break, 14-day TTL expiry, 100-item LRU cap), `upsertDirectorL2Queue()` (metadata merge, `addedAt` preservation, status reset), `removeDirectorL2QueueItem()`, and `sanitizeDirectorL2BatchState()`.
  5. `computeDirectorTwoFormsDisplay()` backward compatibility for all 9 existing properties + 3 new additive fields (`inlineButtonText`, `canEnqueue`, `directorSignerLabel`).
  6. `computeDirectorL2QueueRowDisplay()` (`isCurrent`, `currentBatchPatientId` dynamic `"Đang xử lý"`, clean glyph-free `formPills` text + full `tooltip` across assigned/waiting/partial `1/2`/error/ready states, ARIA labels) and `computeDirectorL2QueueDisplay()` (empty, unauthenticated, populated, running `progressPercent` + `progressValueText`, authStopped, finished summary).
  7. Strict `===` re-export identity checks between `referral-domain.js` and `ui-helpers.js`, plus static purity & import-boundary audit on `ui-helpers.js` and `constants.js`.
