import {
  COVER_SHEET_API_PATH,
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PREOP_CARE_DEFAULT_DATE_OFFSET,
  PREOP_CARE_LEVEL_ID,
  PREOP_CARE_PROGRESS_BY_CASE,
  PREOP_DIAGNOSIS_SOURCES,
  PREOP_DRUG_ACTIVE_REFUND_STATES,
  PREOP_DRUG_SUBSTITUTIONS,
  PREOP_FALLBACK_PHARMACY_ID,
  PREOP_MEAL_DEFAULT_DATE_OFFSET,
  PREOP_MEAL_PROGRESS_TEXT,
  PREOP_MISSING_DIAGNOSIS_CODE,
  PREOP_MISSING_DIAGNOSIS_MESSAGE,
  PREOP_ORDER_SET_ID,
  PREOP_SERVICE_ACTIVE_REFUND_STATES,
  PREOP_SESSION_MAX_ENTRIES,
  PREOP_SESSION_TTL_MS,
  PREOP_STAGES,
  STORAGE_KEYS,
  TEMPLATE_CASES,
  TREATMENT_SHEET_FORM_CODE,
  TREATMENT_SHEET_PHIEU_IN_QUERY,
  TREATMENT_SHEET_REPORT_CODE,
  TREATMENT_SHEET_REPORT_ID,
} from "../shared/constants.js";
import { isPlainObject } from "../shared/cover-sheet-domain.js";
import {
  buildDeptHeadAgreePatchPayload,
  buildDrugSttHienThiPayload,
  buildEnemaCreatePayload,
  buildEnemaTinhTienPayload,
  buildMealCreatePayload,
  buildMealTinhTienPayload,
  buildMedicineCreatePayload,
  buildMedicineInteractionPayload,
  buildMedicineTinhTienPayload,
  buildP088PreSignPatchPayload,
  buildP088TrinhKyPayload,
  buildPreopSessionKey,
  buildTreatmentSheetCreatePayload,
  buildTreatmentSheetDiagnosisPatchPayload,
  composePreopLiveTimestamp,
  composePreopMealTimestamps,
  createDefaultPreopSessionState,
  detectPreExistingCementEnemaDrugs,
  extractHisBatchItemError,
  extractIsoDatePrefix,
  extractP088SignStatus,
  findDrugSubstitutionRule,
  formatPreopDiagnosisFallbackWarning,
  getNeededPreopSubstitutions,
  hasExistingEnemaOrder,
  hasExistingMealOrder,
  hasTreatmentSheetDiagnosis,
  isDeptHeadAgreed,
  isPreopSessionEntryExpired,
  isTreatmentSheetDiagnosisEmpty,
  mergeP088PatchedSheet,
  partitionOrderSet21605Items,
  partitionOrderSet21605ItemsForCement,
  resolvePreopDiagnosis,
  sanitizePreopSessionState,
  selectEnemaServiceItem,
  selectInpatientPharmacy,
  selectLatestTreatmentSheet,
  selectLatestTreatmentSheetWithDiagnosis,
  selectLatestVitalSigns,
  selectPreferredPaymentType,
  resolvePreferredPaymentTypeId,
  selectPreopMealServiceItem,
  selectPreopSessionKeysToPrune,
  selectReplacementDrugStockItem,
  selectWardExecutionRoom,
  validatePreopStageTransition,
} from "../shared/preop-domain.js";
import {
  resolveHisOriginContext,
  resolveHisSharedWorkflowScope,
} from "../shared/url-parser.js";
import { readValidatedSigner, requestHisApi } from "./cover-sheet-service.js";
import { fetchWithTwoTierCache, listStorageKeys } from "./session-catalog-cache.js";

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_PREOP_LOCK_KEY = "__default__";
const defaultInFlightMap = new Map();
const preopStorageLocksByStorage = new WeakMap();
const AUTH_ERROR_CODES = new Set(["UNAUTHORIZED", "NO_TOKEN", "INVALID_TOKEN"]);
const P088_PERMISSION_MESSAGE =
  "Tài khoản hiện tại không có quyền ký (QK003) Tờ điều trị (P088).";

function invalidPatientIdResult() {
  return {
    ok: false,
    code: "INVALID_PATIENT_ID",
    message: "Mã đợt điều trị không hợp lệ.",
  };
}

function operationInProgressResult() {
  return {
    ok: false,
    code: "OPERATION_IN_PROGRESS",
    message: "Đang xử lý thao tác chuẩn bị mổ cho bệnh nhân này...",
  };
}

function normalizeInputObject(rawInput) {
  if (isPlainObject(rawInput)) {
    return rawInput;
  }
  if (typeof rawInput === "string" || typeof rawInput === "number") {
    return { nbDotDieuTriId: rawInput };
  }
  return {};
}

function normalizePatientId(rawValue) {
  const patientId = String(rawValue ?? "").trim();
  if (!/^\d+$/.test(patientId)) {
    return null;
  }
  const num = Number(patientId);
  return Number.isSafeInteger(num) && num > 0 ? patientId : null;
}

function normalizeTemplateCase(rawCase) {
  return rawCase === TEMPLATE_CASES.CO ? TEMPLATE_CASES.CO : TEMPLATE_CASES.LUNG;
}

function resolvePreopOrigins({ apiOrigin, webOrigin } = {}) {
  const apiCtx = apiOrigin ? resolveHisOriginContext(apiOrigin) : null;
  const webCtx = webOrigin ? resolveHisOriginContext(webOrigin) : null;
  return {
    apiOrigin:
      apiCtx?.apiOrigin ??
      (typeof apiOrigin === "string" && apiOrigin.trim()
        ? apiOrigin.trim().replace(/\/+$/, "")
        : null) ??
      webCtx?.apiOrigin ??
      HIS_API_ORIGIN,
    webOrigin:
      webCtx?.webOrigin ??
      (typeof webOrigin === "string" && webOrigin.trim()
        ? webOrigin.trim().replace(/\/+$/, "")
        : null) ??
      apiCtx?.webOrigin ??
      HIS_WEB_ORIGIN,
  };
}

function resolveNowDate(nowDate, nowMs) {
  if (nowDate instanceof Date && !Number.isNaN(nowDate.getTime())) {
    return nowDate;
  }
  if (typeof nowMs === "number" && Number.isFinite(nowMs)) {
    return new Date(nowMs);
  }
  return new Date();
}

function resolveNowMs(nowMs, nowDate) {
  if (typeof nowMs === "number" && Number.isFinite(nowMs)) {
    return nowMs;
  }
  if (nowDate instanceof Date && !Number.isNaN(nowDate.getTime())) {
    return nowDate.getTime();
  }
  return Date.now();
}

function pickFirstAuthError(results) {
  return results.find((res) => res && !res.ok && AUTH_ERROR_CODES.has(res.code)) ?? null;
}

function isLazyFallbackAuthError(res) {
  if (!res || res.ok) {
    return false;
  }
  return Boolean(
    AUTH_ERROR_CODES.has(res.code) ||
    res.code === "FORBIDDEN" ||
    res.code === "SIGNING_PERMISSION_DENIED" ||
    res.status === 401 ||
    res.status === 403 ||
    res.hisCode === 401 ||
    res.hisCode === 403
  );
}

function dedupeWarnings(...lists) {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    if (!Array.isArray(list)) {
      continue;
    }
    for (const raw of list) {
      if (typeof raw !== "string") {
        continue;
      }
      const trimmed = raw.trim();
      if (!trimmed || seen.has(trimmed)) {
        continue;
      }
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function buildDiagnosisFallbackMetadata(resolved, { selfHealed = false } = {}) {
  if (!resolved?.valid || (!resolved.usedFallback && !selfHealed)) {
    return null;
  }
  return {
    source: resolved.source,
    tier: resolved.tier,
    usedFallback: Boolean(resolved.usedFallback),
    selfHealed: Boolean(selfHealed),
    summaryLabel: resolved.summaryLabel || "",
    dsCdChinhId: Array.isArray(resolved.dsCdChinhId) ? [...resolved.dsCdChinhId] : [],
    warning: formatPreopDiagnosisFallbackWarning(resolved, { selfHealed }),
  };
}

function missingDiagnosisResult() {
  return {
    ok: false,
    code: PREOP_MISSING_DIAGNOSIS_CODE,
    message: PREOP_MISSING_DIAGNOSIS_MESSAGE,
  };
}

function applyHealedDiagnosisToEditorData(editorData, healedDiagnosis) {
  if (!isPlainObject(editorData) || !isPlainObject(healedDiagnosis)) {
    return editorData;
  }
  const cloned = { ...editorData };
  const fieldMappings = [
    ["cdChinh", healedDiagnosis.cdChinh],
    ["cdChinhMoTa", healedDiagnosis.cdChinhMoTa],
    ["cdToDieuTri", healedDiagnosis.cdChinh],
    ["maCdChinh", healedDiagnosis.maCdChinh],
    ["tenCdChinh", healedDiagnosis.tenCdChinh],
    ["cdKemTheo", healedDiagnosis.cdKemTheo],
    ["cdKemTheoMoTa", healedDiagnosis.cdKemTheoMoTa],
    ["cdToDieuTriKemTheo", healedDiagnosis.cdKemTheo],
    ["maCdKemTheo", healedDiagnosis.maCdKemTheo],
    ["tenCdKemTheo", healedDiagnosis.tenCdKemTheo],
    ["moTa", healedDiagnosis.moTa],
    ["moTa2", healedDiagnosis.moTa],
  ];
  for (const [targetKey, value] of fieldMappings) {
    const existing = typeof cloned[targetKey] === "string" ? cloned[targetKey].trim() : "";
    if (!existing && typeof value === "string" && value.trim() !== "") {
      cloned[targetKey] = value.trim();
    }
  }
  return cloned;
}

function extractArrayData(res) {
  if (Array.isArray(res?.data)) {
    return res.data;
  }
  if (Array.isArray(res?.json?.data)) {
    return res.json.data;
  }
  return [];
}

function projectReceptionCounters(rawData) {
  const rows = Array.isArray(rawData)
    ? rawData
    : Array.isArray(rawData?.data)
      ? rawData.data
      : null;
  if (!rows) {
    return rawData;
  }
  return rows
    .filter((item) => isPlainObject(item) && item.id != null)
    .map((item) => ({
      id: item.id,
      active: item.active !== false,
    }));
}

function buildP088EditorUri(patientId, toDieuTriId, webOrigin = HIS_WEB_ORIGIN) {
  const pid = encodeURIComponent(patientId);
  const sheetId = encodeURIComponent(toDieuTriId);
  return (
    `${webOrigin}/editor/bao-cao/${TREATMENT_SHEET_REPORT_CODE}/${sheetId}` +
    `?nbDotDieuTriId=${pid}&maManHinh=007&maViTri=00701` +
    `&chiDinhTuDichVuId=${sheetId}&dsChiDinhTuLoaiDichVu=210` +
    `&kySo=true&maPhieuKy=${TREATMENT_SHEET_FORM_CODE}` +
    `&baoCaoId=${TREATMENT_SHEET_REPORT_ID}&khongIn=false&soPhieu=${sheetId}`
  );
}

function buildP088PhieuInUrl(patientId, toDieuTriId, apiOrigin = HIS_API_ORIGIN) {
  return (
    `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/phieu-in/${encodeURIComponent(patientId)}` +
    `?${TREATMENT_SHEET_PHIEU_IN_QUERY}&chiDinhTuDichVuId=${encodeURIComponent(toDieuTriId)}`
  );
}

function buildTreatmentSheetTabUri(patientId, toDieuTriId, tabIndex, webOrigin = HIS_WEB_ORIGIN) {
  void patientId;
  return `${webOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/to-dieu-tri/${encodeURIComponent(toDieuTriId)}?tab=${tabIndex}`;
}

function buildTreatmentSheetCreateUri(patientId, webOrigin = HIS_WEB_ORIGIN) {
  return `${webOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/${encodeURIComponent(patientId)}/to-dieu-tri/them-moi`;
}

/**
 * Serializes `chrome.storage.session` read-modify-write operations per `(storage, key)`
 * using Web Locks (`navigator.locks.request`) when available alongside a self-cleaning
 * per-key Promise fallback that deletes settled tail entries once idle.
 * Preserves the legacy 2-argument `runWithPreopStorageLock(storage, fn)` signature.
 *
 * @template T
 * @param {chrome.storage.StorageArea | null | undefined} storage
 * @param {string | (() => Promise<T> | T)} keyOrFn
 * @param {(() => Promise<T> | T) | { locks?: LockManager | null }} [maybeFn]
 * @param {{ locks?: LockManager | null }} [maybeOptions]
 * @returns {Promise<T>}
 */
export function runWithPreopStorageLock(storage, keyOrFn, maybeFn, maybeOptions = {}) {
  let lockKey = DEFAULT_PREOP_LOCK_KEY;
  let fn = maybeFn;
  let options = maybeOptions;

  if (typeof keyOrFn === "function") {
    fn = keyOrFn;
    options = isPlainObject(maybeFn) ? maybeFn : {};
  } else if (typeof keyOrFn === "string" && keyOrFn.trim() !== "") {
    lockKey = keyOrFn.trim();
  }

  if (typeof fn !== "function") {
    return Promise.resolve(undefined);
  }

  if (!storage || typeof storage !== "object") {
    return Promise.resolve().then(() => fn());
  }

  let keyMap = preopStorageLocksByStorage.get(storage);
  if (!keyMap) {
    keyMap = new Map();
    preopStorageLocksByStorage.set(storage, keyMap);
  }

  const previous = keyMap.get(lockKey) ?? Promise.resolve();
  const webLocks = options?.locks !== undefined ? options.locks : globalThis.navigator?.locks;

  const execution = previous
    .catch(() => { })
    .then(async () => {
      if (typeof webLocks?.request === "function") {
        try {
          return await webLocks.request(
            `his-preop-storage::${lockKey}`,
            { mode: "exclusive" },
            async () => fn()
          );
        } catch (error) {
          if (error?.name === "SecurityError" || error?.name === "NotSupportedError") {
            return await fn();
          }
          throw error;
        }
      }
      return await fn();
    });

  const tail = execution.then(
    () => undefined,
    () => undefined
  );
  keyMap.set(lockKey, tail);
  tail.finally(() => {
    if (keyMap.get(lockKey) === tail) {
      keyMap.delete(lockKey);
    }
  });

  return execution;
}

async function prunePreopSessionStates({
  storage,
  apiOrigin,
  currentKey,
  nowMs,
  ttlMs = PREOP_SESSION_TTL_MS,
  maxEntries = PREOP_SESSION_MAX_ENTRIES,
}) {
  if (!storage || typeof storage.remove !== "function") {
    return;
  }

  const rawOrigin = String(apiOrigin ?? "").trim().replace(/\/+$/, "");
  const normalizedOrigin = rawOrigin
    ? (resolveHisSharedWorkflowScope(rawOrigin) || rawOrigin)
    : "";
  const originPrefix = normalizedOrigin
    ? `${STORAGE_KEYS.PREOP_PIPELINE_PREFIX}${normalizedOrigin}::`
    : STORAGE_KEYS.PREOP_PIPELINE_PREFIX;

  try {
    let entries = null;
    if (typeof storage.getKeys === "function") {
      const allKeys = await listStorageKeys(storage);
      const originKeys = allKeys.filter((key) => key.startsWith(originPrefix));
      if (originKeys.length <= 1) {
        return;
      }
      entries = typeof storage.get === "function" ? await storage.get(originKeys) : {};
    } else if (typeof storage.get === "function") {
      entries = await storage.get(null);
    } else {
      return;
    }

    const candidates = selectPreopSessionKeysToPrune(entries, {
      apiOrigin: normalizedOrigin || null,
      currentKey,
      nowMs,
      ttlMs,
      maxEntries,
    });
    if (candidates.length === 0) {
      return;
    }

    const activeLocks = preopStorageLocksByStorage.get(storage);
    const keysToRemove = activeLocks
      ? candidates.filter((key) => !activeLocks.has(key))
      : candidates;

    if (keysToRemove.length > 0) {
      await storage.remove(keysToRemove);
    }
  } catch {
    // Best-effort lazy pruning must never fail a clinical pipeline state write.
  }
}

/**
 * Reads and sanitizes the patient's pre-op pipeline state from `chrome.storage.session`.
 * Avoids acquiring a write lock when no write is pending for that `(storage, key)`
 * and expires stale entries older than `ttlMs`.
 *
 * @param {{
 *   apiOrigin: string,
 *   patientId: string | number,
 *   signerNhanVienId: string | number,
 *   nowMs?: number,
 *   ttlMs?: number
 * }} scope
 * @param {chrome.storage.StorageArea} [storage]
 * @returns {Promise<ReturnType<typeof createDefaultPreopSessionState>>}
 */
export async function readPreopSessionState(
  { apiOrigin, patientId, signerNhanVienId, nowMs, ttlMs = PREOP_SESSION_TTL_MS },
  storage = chrome?.storage?.session
) {
  if (!storage || typeof storage.get !== "function") {
    return createDefaultPreopSessionState();
  }
  const key = buildPreopSessionKey(apiOrigin, patientId, signerNhanVienId);
  const pendingWrite = preopStorageLocksByStorage.get(storage)?.get(key);
  if (pendingWrite) {
    await pendingWrite;
  }
  const stored = await storage.get(key);
  const raw = stored?.[key];
  const effectiveNowMs =
    typeof nowMs === "number" && Number.isFinite(nowMs) ? nowMs : Date.now();
  if (isPreopSessionEntryExpired(raw, effectiveNowMs, ttlMs)) {
    return createDefaultPreopSessionState();
  }
  return sanitizePreopSessionState(raw);
}

/**
 * Persists a sanitized pre-op pipeline state to `chrome.storage.session` under per-key
 * `runWithPreopStorageLock` and lazily prunes expired/excess entries for the same origin.
 *
 * @param {{
 *   apiOrigin: string,
 *   patientId: string | number,
 *   signerNhanVienId: string | number,
 *   state: unknown,
 *   nowMs?: number,
 *   ttlMs?: number,
 *   maxEntries?: number,
 *   locks?: LockManager | null
 * }} params
 * @param {chrome.storage.StorageArea} [storage]
 * @returns {Promise<ReturnType<typeof createDefaultPreopSessionState>>}
 */
export function writePreopSessionState(
  {
    apiOrigin,
    patientId,
    signerNhanVienId,
    state,
    nowMs,
    ttlMs = PREOP_SESSION_TTL_MS,
    maxEntries = PREOP_SESSION_MAX_ENTRIES,
    locks,
  },
  storage = chrome?.storage?.session
) {
  const key = buildPreopSessionKey(apiOrigin, patientId, signerNhanVienId);
  const timestamp =
    typeof nowMs === "number" && Number.isFinite(nowMs) ? nowMs : Date.now();
  const nextState = sanitizePreopSessionState({
    ...(isPlainObject(state) ? state : {}),
    updatedAt: timestamp,
  });

  return runWithPreopStorageLock(
    storage,
    key,
    async () => {
      if (storage && typeof storage.set === "function") {
        await storage.set({ [key]: nextState });
      }
      await prunePreopSessionStates({
        storage,
        apiOrigin,
        currentKey: key,
        nowMs: timestamp,
        ttlMs,
        maxEntries,
      });
      return nextState;
    },
    { locks }
  );
}

async function updatePreopSessionState(
  {
    apiOrigin,
    patientId,
    signerNhanVienId,
    nowMs,
    ttlMs = PREOP_SESSION_TTL_MS,
    maxEntries = PREOP_SESSION_MAX_ENTRIES,
    locks,
  },
  updater,
  storage = chrome?.storage?.session
) {
  const key = buildPreopSessionKey(apiOrigin, patientId, signerNhanVienId);
  const timestamp =
    typeof nowMs === "number" && Number.isFinite(nowMs) ? nowMs : Date.now();

  return runWithPreopStorageLock(
    storage,
    key,
    async () => {
      let current = createDefaultPreopSessionState();
      if (storage && typeof storage.get === "function") {
        const stored = await storage.get(key);
        const raw = stored?.[key];
        current = isPreopSessionEntryExpired(raw, timestamp, ttlMs)
          ? createDefaultPreopSessionState()
          : sanitizePreopSessionState(raw);
      }
      const updatedDraft = await updater(current);
      const nextState = sanitizePreopSessionState({
        ...(isPlainObject(updatedDraft) ? updatedDraft : current),
        updatedAt: timestamp,
      });
      if (storage && typeof storage.set === "function") {
        await storage.set({ [key]: nextState });
      }
      await prunePreopSessionStates({
        storage,
        apiOrigin,
        currentKey: key,
        nowMs: timestamp,
        ttlMs,
        maxEntries,
      });
      return nextState;
    },
    { locks }
  );
}

/**
 * Best-effort metadata-only live sync broadcast to extension runtime listeners (Popup).
 * Never includes JWTs or sensitive credentials, and never throws when no Popup is open.
 *
 * @param {{
 *   apiOrigin: string,
 *   webOrigin?: string,
 *   patientId: string | number,
 *   signerNhanVienId: string | number,
 *   pipelineState: ReturnType<typeof createDefaultPreopSessionState>
 * }} payload
 * @param {{ runtime?: typeof chrome.runtime }} [deps]
 * @returns {Promise<void>}
 */
export async function broadcastPreopPipelineUpdate(
  { apiOrigin, webOrigin, patientId, signerNhanVienId, pipelineState },
  deps = {}
) {
  const runtimeApi = deps.runtime ?? globalThis.chrome?.runtime;
  const resolvedOrigins = resolvePreopOrigins({ apiOrigin, webOrigin });
  const sharedScope =
    resolveHisSharedWorkflowScope(resolvedOrigins.apiOrigin) || resolvedOrigins.apiOrigin;

  const message = {
    type: MESSAGE_TYPES.PREOP_PIPELINE_UPDATED,
    apiOrigin: resolvedOrigins.apiOrigin,
    sharedScope,
    patientId: String(patientId),
    signerNhanVienId,
    pipelineState,
  };

  if (typeof runtimeApi?.sendMessage === "function") {
    try {
      void Promise.resolve(runtimeApi.sendMessage(message)).catch(() => undefined);
    } catch {
      // No open popup/listener is expected in normal background runs.
    }
  }
}

/**
 * Resolves and validates `patientId`, HIS origins, and the active JWT signer.
 *
 * @param {unknown} rawInput
 * @param {object} [deps]
 * @returns {Promise<
 *   | { ok: true, patientId: string, apiOrigin: string, webOrigin: string, bearerToken: string, signer: object, input: object }
 *   | { ok: false, code: string, message: string }
 * >}
 */
export async function resolvePreopContext(rawInput, deps = {}) {
  const input = normalizeInputObject(rawInput);
  const patientId = normalizePatientId(input.nbDotDieuTriId ?? input.patientId);
  if (!patientId) {
    return invalidPatientIdResult();
  }

  const {
    storage = globalThis.chrome?.storage?.session,
    nowMs,
    clockSkewMs,
  } = deps;
  const { apiOrigin, webOrigin } = resolvePreopOrigins({
    apiOrigin: deps.apiOrigin ?? input.hisOrigin,
    webOrigin: deps.webOrigin ?? input.hisOrigin,
  });

  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin });
  if (!auth.ok) {
    return auth;
  }

  return {
    ok: true,
    input,
    patientId,
    apiOrigin,
    webOrigin,
    bearerToken: auth.bearerToken,
    signer: auth.signer,
  };
}

/**
 * Loads patient detail, inpatient detail (`noi-tru`), latest vital signs, and latest treatment sheet.
 *
 * @param {{
 *   patientId: string,
 *   apiOrigin: string,
 *   bearerToken: string,
 *   fetchImpl?: typeof fetch,
 *   storage?: chrome.storage.StorageArea,
 *   timeoutMs?: number
 * }} params
 * @returns {Promise<object>}
 */
export async function loadPatientClinicalContext({
  patientId,
  apiOrigin,
  bearerToken,
  fetchImpl = globalThis.fetch,
  storage = globalThis.chrome?.storage?.session,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  preCheckCreateSheet = null,
}) {
  const encodedPid = encodeURIComponent(patientId);
  const [patientRes, noiTruRes, vitalsRes] = await Promise.all([
    requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/${encodedPid}`,
      method: "GET",
      timeoutMs,
      errorLabel: "Lỗi tải thông tin đợt điều trị",
    }),
    requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/noi-tru/${encodedPid}`,
      method: "GET",
      timeoutMs,
      errorLabel: "Lỗi tải thông tin nội trú",
    }),
    requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: `${apiOrigin}/api/his/v1/nb-chi-so-song?nbDotDieuTriId=${encodedPid}`,
      method: "GET",
      timeoutMs,
      errorLabel: "Lỗi tải chỉ số sống",
    }),
  ]);

  const authError = pickFirstAuthError([patientRes, noiTruRes, vitalsRes]);
  if (authError) {
    return authError;
  }
  if (!patientRes.ok) {
    return patientRes;
  }
  if (!noiTruRes.ok) {
    return noiTruRes;
  }
  if (!vitalsRes.ok) {
    return vitalsRes;
  }

  const patientDetail = isPlainObject(patientRes.data) ? patientRes.data : {};
  const noiTruDetail = isPlainObject(noiTruRes.data) ? noiTruRes.data : {};
  const khoaId = noiTruDetail.khoaNbId ?? patientDetail.khoaId ?? null;

  const sheetsQuery = new URLSearchParams({
    nbDotDieuTriId: String(patientId),
    ...(khoaId != null ? { dsKhoaChiDinhId: String(khoaId) } : {}),
    dsLoai: "10",
  });
  const sheetsPromise = requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: `${apiOrigin}/api/his/v1/nb-to-dieu-tri/tong-hop?${sheetsQuery.toString()}`,
    method: "GET",
    timeoutMs,
    errorLabel: "Lỗi tải danh sách tờ điều trị",
  });

  const shouldPreCheckExists =
    isPlainObject(preCheckCreateSheet) &&
    typeof preCheckCreateSheet.thoiGianYLenh === "string" &&
    preCheckCreateSheet.thoiGianYLenh.trim() !== "";

  let sheetsRes;
  let preCheckedExistsRes = null;

  if (shouldPreCheckExists) {
    const checkUrl =
      `${apiOrigin}/api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri` +
      `?nbDotDieuTriId=${encodeURIComponent(patientId)}` +
      `&khoaChiDinhId=${encodeURIComponent(khoaId ?? "")}` +
      `&tuThoiGian=${encodeURIComponent(preCheckCreateSheet.thoiGianYLenh)}`;
    const existsPromise = requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: checkUrl,
      method: "GET",
      headers: preCheckCreateSheet.createUri ? { uri: preCheckCreateSheet.createUri } : {},
      timeoutMs,
      errorLabel: "Lỗi kiểm tra tồn tại tờ điều trị",
    });

    [sheetsRes, preCheckedExistsRes] = await Promise.all([sheetsPromise, existsPromise]);
    const wave2AuthErr = pickFirstAuthError([sheetsRes, preCheckedExistsRes]);
    if (wave2AuthErr) {
      return wave2AuthErr;
    }
  } else {
    sheetsRes = await sheetsPromise;
  }

  if (!sheetsRes.ok) {
    return sheetsRes;
  }

  const sameWardSheets = extractArrayData(sheetsRes);
  return {
    ok: true,
    khoaId,
    patientDetail,
    noiTruDetail,
    latestVitalSigns: selectLatestVitalSigns(extractArrayData(vitalsRes)),
    latestSheet: selectLatestTreatmentSheet(sameWardSheets),
    sameWardSheets,
    sheetsFilteredByKhoa: khoaId != null,
    preCheckedExistsRes,
  };
}

/**
 * Lazily resolves a patient's diagnosis across the 4-tier same-episode cascade while issuing
 * zero extra HTTP requests on the happy path (when Tiers 1–2 already have `{ ma, ten }` metadata).
 * Fails closed immediately on auth/permission errors (`401`/`403`/`UNAUTHORIZED`/`NO_TOKEN`/`INVALID_TOKEN`).
 *
 * @param {object} params
 * @returns {Promise<object>}
 */
export async function resolvePatientDiagnosisWithLazyFallback({
  patientId,
  clinicalContext = {},
  excludeSheetId = null,
  allowLazyPatientDetailFetch = false,
  uri = null,
  apiOrigin,
  bearerToken,
  fetchImpl = globalThis.fetch,
  storage = globalThis.chrome?.storage?.session,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  const sameWardSheets = Array.isArray(clinicalContext?.sameWardSheets)
    ? clinicalContext.sameWardSheets
    : null;
  const latestSheet = clinicalContext?.latestSheet ?? null;
  const noiTruDetail = isPlainObject(clinicalContext?.noiTruDetail)
    ? clinicalContext.noiTruDetail
    : null;
  let patientDetail = isPlainObject(clinicalContext?.patientDetail)
    ? clinicalContext.patientDetail
    : null;
  let otherWardSheets = Array.isArray(clinicalContext?.otherWardSheets)
    ? clinicalContext.otherWardSheets
    : null;
  let coverSheetData = isPlainObject(clinicalContext?.coverSheetData)
    ? clinicalContext.coverSheetData
    : null;
  const reqHeaders = uri ? { uri } : {};

  // Stage 1: Check Tiers 1–2 with zero extra HTTP requests
  const stage1 = resolvePreopDiagnosis({
    patientId,
    sameWardSheets,
    latestSheet,
    noiTruDetail,
    otherWardSheets,
    coverSheetData,
    excludeSheetId,
  });
  const hasTier1Or2 = stage1.valid && (stage1.tier === 1 || stage1.tier === 2);
  if (hasTier1Or2 && !stage1.needsMetadataLookup) {
    return { ok: true, resolved: stage1 };
  }

  // Stage 2: Lazily fetch cross-ward treatment sheets ONLY when Tiers 1–2 yielded no primary diagnosis
  if (!hasTier1Or2) {
    if (otherWardSheets === null && clinicalContext?.sheetsFilteredByKhoa !== false) {
      const crossWardQuery = new URLSearchParams({
        nbDotDieuTriId: String(patientId),
        dsLoai: "10",
      });
      const otherWardRes = await requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: `${apiOrigin}/api/his/v1/nb-to-dieu-tri/tong-hop?${crossWardQuery.toString()}`,
        method: "GET",
        headers: reqHeaders,
        timeoutMs,
        errorLabel: "Lỗi tải tờ điều trị liên khoa",
      });
      if (isLazyFallbackAuthError(otherWardRes)) {
        return otherWardRes;
      }
      otherWardSheets = otherWardRes.ok ? extractArrayData(otherWardRes) : [];
      if (isPlainObject(clinicalContext)) {
        clinicalContext.otherWardSheets = otherWardSheets;
      }
    }

    // Intentionally omit patientDetail here so Tier 4.2 cover_sheet runs before Tier 4.3 tong_ket
    const stage2 = resolvePreopDiagnosis({
      patientId,
      sameWardSheets,
      latestSheet,
      noiTruDetail,
      otherWardSheets,
      coverSheetData,
      excludeSheetId,
    });
    if (stage2.valid && !stage2.needsMetadataLookup) {
      return { ok: true, resolved: stage2 };
    }
  }

  // Stage 3: Lazily fetch nb-benh-an-to-bia/{id} for missing diagnosis or bare-ID metadata hydration
  if (coverSheetData === null) {
    const coverRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: `${apiOrigin}/${COVER_SHEET_API_PATH}/${encodeURIComponent(patientId)}`,
      method: "GET",
      headers: reqHeaders,
      timeoutMs,
      errorLabel: "Lỗi tải tờ bìa bệnh án để lấy chẩn đoán",
    });
    if (isLazyFallbackAuthError(coverRes)) {
      return coverRes;
    }
    if (coverRes.ok) {
      const data = isPlainObject(coverRes.data)
        ? coverRes.data
        : isPlainObject(coverRes.json?.data)
          ? coverRes.json.data
          : null;
      coverSheetData = data;
      if (isPlainObject(clinicalContext) && data) {
        clinicalContext.coverSheetData = data;
      }
    }
  }

  // Stage 4: Evaluate full cascade including patientDetail.nbTongKetRaVien (fetch lazily if allowed)
  let finalResolved = resolvePreopDiagnosis({
    patientId,
    sameWardSheets,
    latestSheet,
    noiTruDetail,
    otherWardSheets,
    coverSheetData,
    patientDetail,
    excludeSheetId,
  });

  if (!finalResolved.valid && allowLazyPatientDetailFetch && !patientDetail) {
    const patientRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/${encodeURIComponent(patientId)}`,
      method: "GET",
      headers: reqHeaders,
      timeoutMs,
      errorLabel: "Lỗi tải thông tin đợt điều trị",
    });
    if (isLazyFallbackAuthError(patientRes)) {
      return patientRes;
    }
    if (patientRes.ok && isPlainObject(patientRes.data)) {
      patientDetail = patientRes.data;
      if (isPlainObject(clinicalContext)) {
        clinicalContext.patientDetail = patientDetail;
      }
      finalResolved = resolvePreopDiagnosis({
        patientId,
        sameWardSheets,
        latestSheet,
        noiTruDetail,
        otherWardSheets,
        coverSheetData,
        patientDetail,
        excludeSheetId,
      });
    }
  }

  return { ok: true, resolved: finalResolved };
}

async function ensureDiagnosisContextForSelfHeal({
  patientId,
  clinicalContext,
  apiOrigin,
  bearerToken,
  fetchImpl,
  storage,
  timeoutMs,
  uri,
}) {
  const ctx = isPlainObject(clinicalContext) ? clinicalContext : {};
  const reqHeaders = uri ? { uri } : {};

  if (!isPlainObject(ctx.noiTruDetail)) {
    const noiTruRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/noi-tru/${encodeURIComponent(patientId)}`,
      method: "GET",
      headers: reqHeaders,
      timeoutMs,
      errorLabel: "Lỗi tải thông tin nội trú",
    });
    if (isLazyFallbackAuthError(noiTruRes)) {
      return noiTruRes;
    }
    if (noiTruRes.ok && isPlainObject(noiTruRes.data)) {
      ctx.noiTruDetail = noiTruRes.data;
    }
  }

  const khoaId =
    ctx.khoaId ?? ctx.noiTruDetail?.khoaNbId ?? ctx.patientDetail?.khoaId ?? null;
  ctx.khoaId = khoaId;

  if (!Array.isArray(ctx.sameWardSheets)) {
    const sheetsQuery = new URLSearchParams({
      nbDotDieuTriId: String(patientId),
      ...(khoaId != null ? { dsKhoaChiDinhId: String(khoaId) } : {}),
      dsLoai: "10",
    });
    const sameWardRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: `${apiOrigin}/api/his/v1/nb-to-dieu-tri/tong-hop?${sheetsQuery.toString()}`,
      method: "GET",
      headers: reqHeaders,
      timeoutMs,
      errorLabel: "Lỗi tải danh sách tờ điều trị",
    });
    if (isLazyFallbackAuthError(sameWardRes)) {
      return sameWardRes;
    }
    ctx.sameWardSheets = sameWardRes.ok ? extractArrayData(sameWardRes) : [];
    ctx.latestSheet = selectLatestTreatmentSheet(ctx.sameWardSheets);
    ctx.sheetsFilteredByKhoa = khoaId != null;
  }

  return { ok: true, clinicalContext: ctx };
}

/**
 * Checks sheet existence parity endpoint (non-blocking unless auth fails) and creates a new
 * `loai: 10, cheDoChamSocId: 2` treatment sheet via `POST /api/his/v1/nb-to-dieu-tri`.
 *
 * @param {object} params
 * @returns {Promise<object>}
 */
export async function createNewTreatmentSheet({
  patientId,
  signerNhanVienId,
  thoiGianYLenh,
  dienBienBenh,
  cheDoChamSocId = PREOP_CARE_LEVEL_ID,
  clinicalContext,
  resolvedDiagnosis = null,
  preCheckedExistsRes = null,
  apiOrigin,
  webOrigin,
  bearerToken,
  fetchImpl = globalThis.fetch,
  storage = globalThis.chrome?.storage?.session,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  const effectiveDiagnosis =
    resolvedDiagnosis?.valid && Array.isArray(resolvedDiagnosis.dsCdChinhId)
      ? resolvedDiagnosis
      : resolvePreopDiagnosis({
        patientId,
        sameWardSheets: clinicalContext?.sameWardSheets ?? null,
        latestSheet: clinicalContext?.latestSheet ?? null,
        noiTruDetail: clinicalContext?.noiTruDetail ?? null,
        otherWardSheets: clinicalContext?.otherWardSheets ?? null,
        coverSheetData: clinicalContext?.coverSheetData ?? null,
        patientDetail: clinicalContext?.patientDetail ?? null,
      });

  if (
    !effectiveDiagnosis?.valid ||
    !Array.isArray(effectiveDiagnosis.dsCdChinhId) ||
    effectiveDiagnosis.dsCdChinhId.length === 0
  ) {
    return missingDiagnosisResult();
  }

  const createUri = buildTreatmentSheetCreateUri(patientId, webOrigin);
  const effectiveExistsRes = preCheckedExistsRes ?? clinicalContext?.preCheckedExistsRes ?? null;

  if (effectiveExistsRes) {
    if (!effectiveExistsRes.ok && AUTH_ERROR_CODES.has(effectiveExistsRes.code)) {
      return effectiveExistsRes;
    }
  } else {
    const khoaChiDinhId =
      clinicalContext?.khoaId ??
      clinicalContext?.noiTruDetail?.khoaNbId ??
      clinicalContext?.patientDetail?.khoaId ??
      clinicalContext?.latestSheet?.khoaChiDinhId ??
      null;

    const checkUrl =
      `${apiOrigin}/api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri` +
      `?nbDotDieuTriId=${encodeURIComponent(patientId)}` +
      `&khoaChiDinhId=${encodeURIComponent(khoaChiDinhId ?? "")}` +
      `&tuThoiGian=${encodeURIComponent(thoiGianYLenh)}`;

    const existsRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: checkUrl,
      method: "GET",
      headers: { uri: createUri },
      timeoutMs,
      errorLabel: "Lỗi kiểm tra tồn tại tờ điều trị",
    });
    if (!existsRes.ok && AUTH_ERROR_CODES.has(existsRes.code)) {
      return existsRes;
    }
  }

  const payload = buildTreatmentSheetCreatePayload({
    patientId,
    signerNhanVienId,
    thoiGianYLenh,
    dienBienBenh,
    cheDoChamSocId,
    patientDetail: clinicalContext?.patientDetail ?? null,
    noiTruDetail: clinicalContext?.noiTruDetail ?? null,
    latestVitalSigns: clinicalContext?.latestVitalSigns ?? null,
    latestSheet: clinicalContext?.latestSheet ?? null,
    sameWardSheets: clinicalContext?.sameWardSheets ?? null,
    otherWardSheets: clinicalContext?.otherWardSheets ?? null,
    coverSheetData: clinicalContext?.coverSheetData ?? null,
    resolvedDiagnosis: effectiveDiagnosis,
  });

  const createRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: `${apiOrigin}/api/his/v1/nb-to-dieu-tri`,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      uri: createUri,
    },
    body: JSON.stringify(payload),
    timeoutMs,
    errorLabel: "Lỗi tạo tờ điều trị mới",
  });
  if (!createRes.ok) {
    return createRes;
  }

  const batchErr = extractHisBatchItemError(createRes.json);
  if (batchErr) {
    return {
      ok: false,
      code: "HIS_BATCH_ERROR",
      hisCode: batchErr.code,
      message: batchErr.message,
    };
  }

  const createdId = createRes.data?.id ?? createRes.json?.data?.id ?? null;
  const parsedId = Number(createdId);
  if (!Number.isSafeInteger(parsedId) || parsedId <= 0) {
    return {
      ok: false,
      code: "INVALID_RESPONSE",
      message: "HIS không trả về mã tờ điều trị sau khi tạo mới.",
    };
  }

  return {
    ok: true,
    toDieuTriId: parsedId,
    sheet: createRes.data ?? createRes.json?.data ?? null,
  };
}

/**
 * Executes shared level-1 `P088` (`EMR_BA077` / `baoCaoId: 369`) signing for a treatment sheet:
 *  1. Idempotent `phieu-in` pre-check (`maManHinh=007&maViTri=00701`)
 *  2. `GET /api/his/v1/nb-to-dieu-tri/to-dieu-tri/{toDieuTriId}`
 *  3. `PATCH /api/his/v1/nb-to-dieu-tri` (`[patchedSheet]`)
 *  4. `POST /api/his/v1/nv-lich-su-ky/trinh-ky` (level-1 `chuKySo: 1, viTri: 1`)
 *  5. Conditional `PUT /api/his/v1/nb-dich-vu/stt-hien-thi` (when `dsThuoc.length > 0`)
 *  6. Best-effort `phieu-in` post-check verification
 *
 * @param {object} params
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function signTreatmentSheetP088(
  {
    patientId,
    toDieuTriId,
    bearerToken,
    signer,
    apiOrigin = HIS_API_ORIGIN,
    webOrigin = HIS_WEB_ORIGIN,
    forceDeptHeadAgree = false,
    clinicalContext = null,
    sheetDetail = null,
    preCheckPhieuIn = null,
  },
  deps = {}
) {
  const {
    fetchImpl = globalThis.fetch,
    storage = globalThis.chrome?.storage?.session,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = deps;

  const editorUri = buildP088EditorUri(patientId, toDieuTriId, webOrigin);
  const phieuInUrl = buildP088PhieuInUrl(patientId, toDieuTriId, apiOrigin);
  const editorUrl =
    `${apiOrigin}/api/his/v1/nb-to-dieu-tri/to-dieu-tri/${encodeURIComponent(toDieuTriId)}` +
    `?nbDotDieuTriId=${encodeURIComponent(patientId)}` +
    `&maManHinh=007&maViTri=00701` +
    `&chiDinhTuDichVuId=${encodeURIComponent(toDieuTriId)}` +
    `&dsChiDinhTuLoaiDichVu=210&kySo=true` +
    `&maPhieuKy=${TREATMENT_SHEET_FORM_CODE}` +
    `&baoCaoId=${TREATMENT_SHEET_REPORT_ID}&khongIn=false` +
    `&soPhieu=${encodeURIComponent(toDieuTriId)}`;

  let preCheckRes;
  let editorRes;

  if (preCheckPhieuIn?.ok) {
    preCheckRes = preCheckPhieuIn;
    const preStatus = extractP088SignStatus(preCheckRes.json, toDieuTriId);
    if (preStatus.signed) {
      return {
        ok: true,
        status: "already_signed",
        verified: true,
        signStatus: preStatus,
        warnings: [],
        diagnosisFallback: null,
      };
    }
    editorRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: editorUrl,
      method: "GET",
      headers: { uri: editorUri },
      timeoutMs,
      errorLabel: "Lỗi tải dữ liệu in Tờ điều trị (P088)",
      defaultPermissionMessage: P088_PERMISSION_MESSAGE,
    });
    if (!editorRes.ok) {
      return editorRes;
    }
  } else {
    [preCheckRes, editorRes] = await Promise.all([
      requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: phieuInUrl,
        method: "GET",
        headers: { uri: editorUri },
        timeoutMs,
        errorLabel: "Lỗi kiểm tra trạng thái ký Tờ điều trị (P088)",
        defaultPermissionMessage: P088_PERMISSION_MESSAGE,
      }),
      requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: editorUrl,
        method: "GET",
        headers: { uri: editorUri },
        timeoutMs,
        errorLabel: "Lỗi tải dữ liệu in Tờ điều trị (P088)",
        defaultPermissionMessage: P088_PERMISSION_MESSAGE,
      }),
    ]);

    const preAuthErr = pickFirstAuthError([preCheckRes, editorRes]);
    if (preAuthErr) {
      return preAuthErr;
    }
    if (!preCheckRes.ok) {
      return preCheckRes;
    }

    const preStatus = extractP088SignStatus(preCheckRes.json, toDieuTriId);
    if (preStatus.signed) {
      return {
        ok: true,
        status: "already_signed",
        verified: true,
        signStatus: preStatus,
        warnings: [],
        diagnosisFallback: null,
      };
    }

    if (!editorRes.ok) {
      return editorRes;
    }
  }

  const editorData = editorRes.data ?? editorRes.json?.data ?? {};
  const editorSheet = Array.isArray(editorData?.dsToDieuTri) ? editorData.dsToDieuTri[0] : null;
  let healedDiagnosis = null;
  let effectiveEditorData = editorData;
  let diagnosisFallback = null;
  let signWarnings = [];

  if (isTreatmentSheetDiagnosisEmpty(editorSheet)) {
    const ctxRes = await ensureDiagnosisContextForSelfHeal({
      patientId,
      clinicalContext,
      apiOrigin,
      bearerToken,
      fetchImpl,
      storage,
      timeoutMs,
      uri: editorUri,
    });
    if (!ctxRes.ok) {
      return ctxRes;
    }

    const diagRes = await resolvePatientDiagnosisWithLazyFallback({
      patientId,
      clinicalContext: ctxRes.clinicalContext,
      excludeSheetId: toDieuTriId,
      allowLazyPatientDetailFetch: true,
      uri: editorUri,
      apiOrigin,
      bearerToken,
      fetchImpl,
      storage,
      timeoutMs,
    });
    if (!diagRes.ok) {
      return diagRes;
    }

    if (
      !diagRes.resolved?.valid ||
      !Array.isArray(diagRes.resolved.dsCdChinhId) ||
      diagRes.resolved.dsCdChinhId.length === 0
    ) {
      return missingDiagnosisResult();
    }

    healedDiagnosis = diagRes.resolved;
    const baseBackfillSheet = {
      ...(isPlainObject(sheetDetail) ? sheetDetail : {}),
      ...(isPlainObject(editorSheet) ? editorSheet : {}),
      id: editorSheet?.id ?? sheetDetail?.id ?? Number(toDieuTriId),
      nbDotDieuTriId:
        editorSheet?.nbDotDieuTriId ?? sheetDetail?.nbDotDieuTriId ?? Number(patientId),
      ...(forceDeptHeadAgree
        ? { yKienTruongKhoa: "Đồng ý", YKienTruongKhoa: "Đồng ý" }
        : {}),
    };
    const backfillPayload = buildTreatmentSheetDiagnosisPatchPayload(
      baseBackfillSheet,
      healedDiagnosis,
      { listPhieu: extractArrayData(preCheckRes) }
    );

    const backfillPatchRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: `${apiOrigin}/api/his/v1/nb-to-dieu-tri/${encodeURIComponent(toDieuTriId)}`,
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        uri: editorUri,
      },
      body: JSON.stringify(backfillPayload),
      timeoutMs,
      errorLabel: "Lỗi bổ sung chẩn đoán cho Tờ điều trị trước khi ký P088",
      defaultPermissionMessage: P088_PERMISSION_MESSAGE,
    });
    if (!backfillPatchRes.ok) {
      return backfillPatchRes;
    }
    const backfillBatchErr = extractHisBatchItemError(backfillPatchRes.json);
    if (backfillBatchErr) {
      return {
        ok: false,
        code: "HIS_BATCH_ERROR",
        hisCode: backfillBatchErr.code,
        message: backfillBatchErr.message,
      };
    }

    effectiveEditorData = applyHealedDiagnosisToEditorData(editorData, healedDiagnosis);
    diagnosisFallback = buildDiagnosisFallbackMetadata(healedDiagnosis, { selfHealed: true });
    signWarnings = dedupeWarnings(diagnosisFallback?.warning ? [diagnosisFallback.warning] : []);
  }

  const patchItem = buildP088PreSignPatchPayload(effectiveEditorData, {
    forceDeptHeadAgree,
    resolvedDiagnosis: healedDiagnosis,
  });

  const patchRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: `${apiOrigin}/api/his/v1/nb-to-dieu-tri`,
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      uri: editorUri,
    },
    body: JSON.stringify([patchItem]),
    timeoutMs,
    errorLabel: "Lỗi chuẩn bị dữ liệu ký Tờ điều trị (P088)",
    defaultPermissionMessage: P088_PERMISSION_MESSAGE,
  });
  if (!patchRes.ok) {
    return patchRes;
  }

  const patchBatchErr = extractHisBatchItemError(patchRes.json);
  if (patchBatchErr) {
    return {
      ok: false,
      code: "HIS_BATCH_ERROR",
      hisCode: patchBatchErr.code,
      message: patchBatchErr.message,
    };
  }

  const rawPatchedSheet = Array.isArray(patchRes.data)
    ? patchRes.data[0]
    : isPlainObject(patchRes.data)
      ? patchRes.data
      : null;
  const patchedSheet = mergeP088PatchedSheet(patchItem, rawPatchedSheet, { cloneInput: false });

  const trinhKyPayload = buildP088TrinhKyPayload({
    patientId,
    toDieuTriId,
    signerNhanVienId: signer.nhanVienId,
    editorData: effectiveEditorData,
    patchedSheet,
    cloneInput: false,
  });

  const trinhKyRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: `${apiOrigin}/api/his/v1/nv-lich-su-ky/trinh-ky`,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      uri: editorUri,
    },
    body: JSON.stringify(trinhKyPayload),
    timeoutMs,
    errorLabel: "Lỗi gán ký Tờ điều trị (P088)",
    defaultPermissionMessage: P088_PERMISSION_MESSAGE,
  });
  if (!trinhKyRes.ok) {
    return trinhKyRes;
  }

  const dsThuoc = Array.isArray(patchedSheet?.dsThuoc) ? patchedSheet.dsThuoc : [];
  const sttPayload = dsThuoc.length > 0 ? buildDrugSttHienThiPayload(dsThuoc) : [];
  const sttPromise =
    sttPayload.length > 0
      ? requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: `${apiOrigin}/api/his/v1/nb-dich-vu/stt-hien-thi`,
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          uri: editorUri,
        },
        body: JSON.stringify(sttPayload),
        timeoutMs,
        errorLabel: "Lỗi cập nhật thứ tự hiển thị thuốc",
        defaultPermissionMessage: P088_PERMISSION_MESSAGE,
      })
      : Promise.resolve(null);

  const postCheckPromise = requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: phieuInUrl,
    method: "GET",
    headers: { uri: editorUri },
    timeoutMs,
    errorLabel: "Lỗi xác nhận trạng thái ký Tờ điều trị (P088)",
    defaultPermissionMessage: P088_PERMISSION_MESSAGE,
  });

  const [sttRes, postCheckRes] = await Promise.all([sttPromise, postCheckPromise]);
  const postAuthErr = pickFirstAuthError([sttRes, postCheckRes]);
  if (postAuthErr) {
    return postAuthErr;
  }

  let verified = false;
  let postStatus = null;
  if (postCheckRes?.ok) {
    postStatus = extractP088SignStatus(postCheckRes.json, toDieuTriId);
    verified = Boolean(postStatus.signed);
  }

  return {
    ok: true,
    status: "signed",
    verified,
    signStatus: postStatus,
    warnings: signWarnings,
    diagnosisFallback,
  };
}

async function runWithPatientPreopLock(rawInput, deps, runner) {
  const input = normalizeInputObject(rawInput);
  const patientId = normalizePatientId(input.nbDotDieuTriId ?? input.patientId);
  if (!patientId) {
    return {
      ...invalidPatientIdResult(),
      pipelineState: createDefaultPreopSessionState(),
    };
  }

  const { apiOrigin, webOrigin } = resolvePreopOrigins({
    apiOrigin: deps.apiOrigin ?? input.hisOrigin,
    webOrigin: deps.webOrigin ?? input.hisOrigin,
  });
  const inFlightMap = deps.inFlightMap ?? defaultInFlightMap;
  const sharedScope = resolveHisSharedWorkflowScope(apiOrigin) || apiOrigin;
  const lockKey = `${sharedScope}::${patientId}`;

  if (inFlightMap.has(lockKey)) {
    return operationInProgressResult();
  }

  const promise = (async () => {
    const auth = await readValidatedSigner(deps.storage ?? globalThis.chrome?.storage?.session, {
      nowMs: deps.nowMs,
      clockSkewMs: deps.clockSkewMs,
      apiOrigin,
    });
    if (!auth.ok) {
      return {
        ...auth,
        pipelineState: createDefaultPreopSessionState(),
      };
    }

    return runner({
      input,
      patientId,
      apiOrigin,
      webOrigin,
      bearerToken: auth.bearerToken,
      signer: auth.signer,
    });
  })();

  inFlightMap.set(lockKey, promise);
  try {
    return await promise;
  } finally {
    if (inFlightMap.get(lockKey) === promise) {
      inFlightMap.delete(lockKey);
    }
  }
}

/**
 * Reads the persisted pre-op pipeline state for the active patient and signed-in HIS user.
 *
 * @param {unknown} rawInput
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function getPreopPipelineState(rawInput, deps = {}) {
  const storage = deps.storage ?? globalThis.chrome?.storage?.session;
  const ctx = await resolvePreopContext(rawInput, { ...deps, storage });
  if (!ctx.ok) {
    return {
      ...ctx,
      pipelineState: createDefaultPreopSessionState(),
    };
  }

  const pipelineState = await readPreopSessionState(
    {
      apiOrigin: ctx.apiOrigin,
      patientId: ctx.patientId,
      signerNhanVienId: ctx.signer.nhanVienId,
      nowMs: resolveNowMs(deps.nowMs, deps.nowDate),
    },
    storage
  );

  return {
    ok: true,
    pipelineState,
  };
}

async function createAndCheckpointCareLevel2Sheet({
  input,
  patientId,
  apiOrigin,
  webOrigin,
  bearerToken,
  signer,
  nowDate,
  nowMs,
  storage,
  fetchImpl,
  timeoutMs,
  deps,
}) {
  const thoiGianYLenh = composePreopLiveTimestamp(
    input.dateOffset ?? input.dateKey ?? input.selectedDateKey ?? PREOP_CARE_DEFAULT_DATE_OFFSET,
    nowDate
  );
  const templateCase = normalizeTemplateCase(input.templateCase);
  const dienBienBenh = PREOP_CARE_PROGRESS_BY_CASE[templateCase];

  const createUri = buildTreatmentSheetCreateUri(patientId, webOrigin);
  const clinicalContext = await loadPatientClinicalContext({
    patientId,
    apiOrigin,
    bearerToken,
    fetchImpl,
    storage,
    timeoutMs,
    preCheckCreateSheet: { thoiGianYLenh, createUri },
  });
  if (!clinicalContext.ok) {
    return clinicalContext;
  }

  const diagRes = await resolvePatientDiagnosisWithLazyFallback({
    patientId,
    clinicalContext,
    uri: createUri,
    apiOrigin,
    bearerToken,
    fetchImpl,
    storage,
    timeoutMs,
  });
  if (!diagRes.ok) {
    return diagRes;
  }
  if (
    !diagRes.resolved?.valid ||
    !Array.isArray(diagRes.resolved.dsCdChinhId) ||
    diagRes.resolved.dsCdChinhId.length === 0
  ) {
    return missingDiagnosisResult();
  }

  const created = await createNewTreatmentSheet({
    patientId,
    signerNhanVienId: signer.nhanVienId,
    thoiGianYLenh,
    dienBienBenh,
    cheDoChamSocId: PREOP_CARE_LEVEL_ID,
    clinicalContext,
    resolvedDiagnosis: diagRes.resolved,
    preCheckedExistsRes: clinicalContext.preCheckedExistsRes,
    apiOrigin,
    webOrigin,
    bearerToken,
    fetchImpl,
    storage,
    timeoutMs,
  });
  if (!created.ok) {
    return created;
  }

  const nextState = await updatePreopSessionState(
    {
      apiOrigin,
      patientId,
      signerNhanVienId: signer.nhanVienId,
      nowMs,
    },
    (current) => ({
      ...current,
      stage: PREOP_STAGES.CARE_CREATED,
      toDieuTriId: created.toDieuTriId,
      thoiGianYLenh,
      templateCase,
    }),
    storage
  );

  void broadcastPreopPipelineUpdate(
    {
      apiOrigin,
      webOrigin,
      patientId,
      signerNhanVienId: signer.nhanVienId,
      pipelineState: nextState,
    },
    deps
  );

  const diagnosisFallback = buildDiagnosisFallbackMetadata(diagRes.resolved, {
    selfHealed: false,
  });

  return {
    ok: true,
    toDieuTriId: created.toDieuTriId,
    thoiGianYLenh,
    templateCase,
    clinicalContext,
    diagnosisFallback,
    pipelineState: nextState,
  };
}

/**
 * Flow 1 (`IDLE -> CARE_CREATED`): Creates a Level-2 Care treatment sheet (`Mổ lưng` or `Mổ cổ`)
 * using local calendar date + live local `HH:mm:ss` timestamp.
 *
 * @param {unknown} rawInput
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function runPreopCareLevel2(rawInput, deps = {}) {
  const storage = deps.storage ?? globalThis.chrome?.storage?.session;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return runWithPatientPreopLock(rawInput, { ...deps, storage }, async (ctx) => {
    const { input, patientId, apiOrigin, webOrigin, bearerToken, signer } = ctx;
    const nowDate = resolveNowDate(deps.nowDate, deps.nowMs);
    const nowMs = resolveNowMs(deps.nowMs, nowDate);
    const state = await readPreopSessionState(
      { apiOrigin, patientId, signerNhanVienId: signer.nhanVienId, nowMs },
      storage
    );

    const transition = validatePreopStageTransition(state, "care");
    if (!transition.valid) {
      return {
        ok: false,
        code: transition.code || "STAGE_VIOLATION",
        message: transition.message,
        pipelineState: state,
      };
    }

    const careRes = await createAndCheckpointCareLevel2Sheet({
      input,
      patientId,
      apiOrigin,
      webOrigin,
      bearerToken,
      signer,
      nowDate,
      nowMs,
      storage,
      fetchImpl,
      timeoutMs,
      deps,
    });
    if (!careRes.ok) {
      return {
        ...careRes,
        pipelineState: state,
      };
    }

    const { diagnosisFallback } = careRes;
    const warnings = dedupeWarnings(
      diagnosisFallback?.warning ? [diagnosisFallback.warning] : []
    );

    return {
      ok: true,
      warnings,
      ...(diagnosisFallback ? { diagnosisFallback } : {}),
      data: {
        toDieuTriId: careRes.toDieuTriId,
        thoiGianYLenh: careRes.thoiGianYLenh,
        templateCase: careRes.templateCase,
      },
      pipelineState: careRes.pipelineState,
    };
  });
}

/**
 * Flow 2 (`CARE_CREATED -> ENEMA_ORDERED`): Orders Enema (`09090090`) on the active treatment
 * sheet with check-before-act duplicate guarding and zero form signing.
 *
 * @param {unknown} rawInput
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function runPreopEnema(rawInput, deps = {}) {
  const storage = deps.storage ?? globalThis.chrome?.storage?.session;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return runWithPatientPreopLock(rawInput, { ...deps, storage }, async (ctx) => {
    const { patientId, apiOrigin, webOrigin, bearerToken, signer } = ctx;
    const nowDate = resolveNowDate(deps.nowDate, deps.nowMs);
    const nowMs = resolveNowMs(deps.nowMs, nowDate);
    const state = await readPreopSessionState(
      { apiOrigin, patientId, signerNhanVienId: signer.nhanVienId, nowMs },
      storage
    );

    const transition = validatePreopStageTransition(state, "enema");
    if (!transition.valid) {
      return {
        ok: false,
        code: transition.code || "STAGE_VIOLATION",
        message: transition.message,
        pipelineState: state,
      };
    }

    const toDieuTriId = state.toDieuTriId;
    const sheetUri = buildTreatmentSheetTabUri(patientId, toDieuTriId, 0, webOrigin);

    const existingUrl =
      `${apiOrigin}/api/his/v1/nb-dv-cdha-tdcn-pt-tt/tong-hop` +
      `?nbDotDieuTriId=${encodeURIComponent(patientId)}` +
      `&dsTrangThaiHoan=${encodeURIComponent(PREOP_SERVICE_ACTIVE_REFUND_STATES)}` +
      `&dsChiDinhTuDichVuId=${encodeURIComponent(toDieuTriId)}` +
      `&chiDinhTuLoaiDichVu=210`;

    const existingPromise = requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: existingUrl,
      method: "GET",
      headers: { uri: sheetUri },
      timeoutMs,
      errorLabel: "Lỗi kiểm tra dịch vụ Thụt tháo trên tờ điều trị",
    });

    const noiTruPromise = requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/noi-tru/${encodeURIComponent(patientId)}`,
      method: "GET",
      headers: { uri: sheetUri },
      timeoutMs,
      errorLabel: "Lỗi tải thông tin nội trú",
    });

    const [existingRes, noiTruRes] = await Promise.all([existingPromise, noiTruPromise]);
    const preAuthError = pickFirstAuthError([existingRes, noiTruRes]);
    if (preAuthError) {
      return {
        ...preAuthError,
        pipelineState: state,
      };
    }

    if (!existingRes.ok) {
      return {
        ...existingRes,
        pipelineState: state,
      };
    }

    if (hasExistingEnemaOrder(extractArrayData(existingRes))) {
      const nextState = await updatePreopSessionState(
        { apiOrigin, patientId, signerNhanVienId: signer.nhanVienId, nowMs },
        (current) => ({
          ...current,
          stage: PREOP_STAGES.ENEMA_ORDERED,
        }),
        storage
      );
      void broadcastPreopPipelineUpdate(
        {
          apiOrigin,
          webOrigin,
          patientId,
          signerNhanVienId: signer.nhanVienId,
          pipelineState: nextState,
        },
        deps
      );
      return {
        ok: true,
        status: "already_ordered",
        warning: true,
        code: "DUPLICATE_ENEMA",
        message: "Đã có Thụt tháo trên tờ điều trị này — chuyển sang bước Thuốc cbm cs.",
        pipelineState: nextState,
      };
    }

    if (!noiTruRes.ok) {
      return {
        ...noiTruRes,
        pipelineState: state,
      };
    }

    const noiTru = isPlainObject(noiTruRes.data) ? noiTruRes.data : {};
    const khoaId = noiTru.khoaNbId ?? "";
    const maKhoaNb = noiTru.maKhoaNb ?? null;
    const doiTuongKcb = noiTru.doiTuongKcb ?? 3;
    const loaiDoiTuongId = noiTru.loaiDoiTuongId ?? "";
    const ngaySinhDate = extractIsoDatePrefix(noiTru.ngaySinh) ?? "";
    const vaoVienDate = extractIsoDatePrefix(noiTru.thoiGianVaoVien) ?? "";
    const thoiGianYLenh =
      state.thoiGianYLenh ||
      composePreopLiveTimestamp(PREOP_CARE_DEFAULT_DATE_OFFSET, nowDate);

    const catalogUrl =
      `${apiOrigin}/api/his/v1/dm-dv-ky-thuat/tong-hop` +
      `?page=0&size=100&active=true&timKiem=09090090` +
      `&khoaChiDinhId=${encodeURIComponent(khoaId)}` +
      `&dsLoaiDichVu=${encodeURIComponent("10,20,30,40")}` +
      `&doiTuongKcb=${encodeURIComponent(doiTuongKcb)}` +
      `&nbDotDieuTriId=${encodeURIComponent(patientId)}` +
      `&loaiDoiTuongId=${encodeURIComponent(loaiDoiTuongId)}` +
      `&thoiGianVaoVien=${encodeURIComponent(vaoVienDate)}` +
      `&ngaySinh=${encodeURIComponent(ngaySinhDate)}` +
      `&thoiGianThucHien=${encodeURIComponent(thoiGianYLenh)}` +
      `&khoaChiDinh=false&dsDoiTuongSuDung=30&dsCoSoKcbId=1`;

    const [catalogRes, quayRes] = await Promise.all([
      requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: catalogUrl,
        method: "GET",
        headers: { uri: sheetUri },
        timeoutMs,
        errorLabel: "Lỗi tra cứu dịch vụ Thụt tháo (09090090)",
      }),
      fetchWithTwoTierCache({
        storage,
        cacheKey: `${STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX}${apiOrigin}::${signer.nhanVienId}`,
        apiOrigin,
        bearerToken,
        nowMs,
        fetcher: async (token) => {
          const res = await requestHisApi({
            fetchImpl,
            storage,
            bearerToken: token,
            apiOrigin,
            url: `${apiOrigin}/api/his/v1/dm-quay-tiep-don/theo-tai-khoan?active=true&dsCoSoKcbId=1`,
            method: "GET",
            headers: { uri: sheetUri },
            timeoutMs,
            errorLabel: "Lỗi tải quầy tiếp đón theo tài khoản",
          });
          if (!res.ok) {
            return res;
          }
          return {
            ...res,
            data: projectReceptionCounters(res.data),
          };
        },
      }),
    ]);

    const authError = pickFirstAuthError([catalogRes, quayRes]);
    if (authError) {
      return { ...authError, pipelineState: state };
    }
    if (!catalogRes.ok) {
      return { ...catalogRes, pipelineState: state };
    }
    if (!quayRes.ok) {
      return { ...quayRes, pipelineState: state };
    }

    const serviceItem = selectEnemaServiceItem(extractArrayData(catalogRes));
    if (!serviceItem) {
      return {
        ok: false,
        code: "SERVICE_NOT_FOUND",
        message: "Không tìm thấy dịch vụ Thụt tháo (09090090) trên HIS.",
        pipelineState: state,
      };
    }

    const room = selectWardExecutionRoom(serviceItem.dsPhongThucHien, maKhoaNb);
    const paymentType = selectPreferredPaymentType(
      serviceItem.dsLoaiHinhThanhToan,
      noiTru.loaiDoiTuongId
    );
    const quayList = extractArrayData(quayRes);
    const activeQuay =
      quayList.find((item) => isPlainObject(item) && item.active !== false && item.id != null) ??
      quayList.find((item) => isPlainObject(item) && item.id != null) ??
      null;

    const phongThucHienId = room?.phongId ?? null;
    const loaiHinhThanhToanId = resolvePreferredPaymentTypeId(paymentType);
    const quayTiepDonId = activeQuay?.id ?? null;

    const tinhTienPayload = buildEnemaTinhTienPayload({
      patientId,
      toDieuTriId,
      khoaChiDinhId: khoaId,
      thoiGianThucHien: thoiGianYLenh,
      serviceItem,
      phongThucHienId,
      loaiHinhThanhToanId,
    });

    const tinhTienRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: `${apiOrigin}/api/his/v1/nb-dv-cdha-tdcn-pt-tt/tinh-tien`,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        uri: sheetUri,
      },
      body: JSON.stringify(tinhTienPayload),
      timeoutMs,
      errorLabel: "Lỗi tính tiền dịch vụ Thụt tháo",
    });
    if (!tinhTienRes.ok) {
      return { ...tinhTienRes, pipelineState: state };
    }
    const tinhTienBatchErr = extractHisBatchItemError(tinhTienRes.json);
    if (tinhTienBatchErr) {
      return {
        ok: false,
        code: "HIS_BATCH_ERROR",
        hisCode: tinhTienBatchErr.code,
        message: tinhTienBatchErr.message,
        pipelineState: state,
      };
    }

    const tinhTienItem = extractArrayData(tinhTienRes)[0] ?? null;
    const createPayload = buildEnemaCreatePayload({
      patientId,
      toDieuTriId,
      khoaChiDinhId: khoaId,
      thoiGianThucHien: thoiGianYLenh,
      serviceItem,
      tinhTienItem,
      phongThucHienId,
      loaiHinhThanhToanId,
      quayTiepDonId,
    });

    const createRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: `${apiOrigin}/api/his/v1/nb-dv-cdha-tdcn-pt-tt`,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        uri: sheetUri,
      },
      body: JSON.stringify(createPayload),
      timeoutMs,
      errorLabel: "Lỗi kê dịch vụ Thụt tháo",
    });
    if (!createRes.ok) {
      return { ...createRes, pipelineState: state };
    }
    const createBatchErr = extractHisBatchItemError(createRes.json);
    if (createBatchErr) {
      return {
        ok: false,
        code: "HIS_BATCH_ERROR",
        hisCode: createBatchErr.code,
        message: createBatchErr.message,
        pipelineState: state,
      };
    }

    const nextState = await updatePreopSessionState(
      { apiOrigin, patientId, signerNhanVienId: signer.nhanVienId, nowMs },
      (current) => ({
        ...current,
        stage: PREOP_STAGES.ENEMA_ORDERED,
      }),
      storage
    );

    void broadcastPreopPipelineUpdate(
      {
        apiOrigin,
        webOrigin,
        patientId,
        signerNhanVienId: signer.nhanVienId,
        pipelineState: nextState,
      },
      deps
    );

    return {
      ok: true,
      status: "ordered",
      pipelineState: nextState,
    };
  });
}

/**
 * Lazily queries warehouse stock for needed fallback drug substitutions (outside order set 21605),
 * optionally resolves `duongDungId` via `GET /api/his/v1/dm-dv-kho/{dichVuId}` when omitted, and
 * fails closed on HTTP/auth errors.
 *
 * @param {object} params
 * @returns {Promise<object>}
 */
async function resolveSubstitutionsForOutOfStock({
  neededSubstitutions,
  patientId,
  khoId,
  doiTuongKcb,
  khoaId,
  phongId,
  medUri,
  apiOrigin,
  bearerToken,
  fetchImpl,
  storage,
  timeoutMs,
}) {
  const resolvedItems = [];
  const substitutedItems = [];
  const outOfStockReplacements = [];

  for (const { rule, originalItem } of neededSubstitutions) {
    const replacement = rule.replacement;
    const lookupBody = {
      dsCoSoKcbId: [1],
      timKiem: replacement.searchKeyword,
      khoId: Number(khoId),
      nbDotDieuTriId: Number(patientId),
      doiTuongKcb,
      donViTinhId: null,
      active: true,
      khoaChiDinhId: khoaId,
      phongChiDinhId: phongId,
      dsLoaiDichVu: [90, 95],
    };

    const lookupRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: `${apiOrigin}/api/his/v1/kho-ton-kho/tong-hop?page=0&size=50`,
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        uri: medUri,
      },
      body: JSON.stringify(lookupBody),
      timeoutMs,
      errorLabel: `Lỗi tải tồn kho thuốc thay thế (${replacement.ten ?? replacement.ma})`,
    });
    if (!lookupRes.ok) {
      return lookupRes;
    }

    const stockRows = extractArrayData(lookupRes);
    let selection = selectReplacementDrugStockItem(stockRows, rule);

    if (selection.status === "available" && !selection.hasCatalogRoute) {
      const detailRes = await requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: `${apiOrigin}/api/his/v1/dm-dv-kho/${encodeURIComponent(replacement.dichVuId)}`,
        method: "GET",
        headers: { uri: medUri },
        timeoutMs,
        errorLabel: `Lỗi tải đường dùng thuốc thay thế (${replacement.ten ?? replacement.ma})`,
      });
      if (!detailRes.ok && AUTH_ERROR_CODES.has(detailRes.code)) {
        return detailRes;
      }
      if (detailRes.ok) {
        const detailData = isPlainObject(detailRes.data)
          ? detailRes.data
          : isPlainObject(detailRes.json?.data)
            ? detailRes.json.data
            : null;
        const overrideDuongDungId =
          (Array.isArray(detailData?.dsDuongDungId) ? detailData.dsDuongDungId[0] : null) ??
          detailData?.duongDungId ??
          (Array.isArray(detailData?.dsDuongDung) ? detailData.dsDuongDung[0]?.id : null) ??
          null;
        if (overrideDuongDungId != null) {
          selection = selectReplacementDrugStockItem(stockRows, rule, {
            overrideDuongDungId,
          });
        }
      }
    }

    if (selection.status === "available" && selection.item) {
      resolvedItems.push(selection.item);
      substitutedItems.push({
        original: rule.original,
        replacement: selection.item,
      });
    } else {
      outOfStockReplacements.push({
        rule,
        originalItem,
        status: selection.status,
        item: selection.item,
      });
    }
  }

  return {
    ok: true,
    resolvedItems,
    substitutedItems,
    outOfStockReplacements,
  };
}

function hasOrderedReplacementDrug(existingDrugs) {
  if (!Array.isArray(existingDrugs) || existingDrugs.length === 0) {
    return false;
  }
  return existingDrugs.some((drug) => {
    if (!isPlainObject(drug)) {
      return false;
    }
    const drugDvId = Number(drug.dichVuId ?? drug.nbDichVu?.dichVuId);
    const drugCode = drug.maDichVu ?? drug.ma ?? drug.nbDichVu?.dichVu?.ma;
    return PREOP_DRUG_SUBSTITUTIONS.some((rule) => {
      const replId = Number(rule.replacement?.dichVuId);
      const replCode = rule.replacement?.ma;
      return (replId && drugDvId === replId) || (replCode && drugCode === replCode);
    });
  });
}

function buildMedicineOutcomeSummary(outOfStock, substitutedItems, outOfStockReplacements) {
  const substitutedByRuleId = new Map();
  for (const sub of substitutedItems) {
    const rule = findDrugSubstitutionRule(sub.original);
    if (rule) {
      substitutedByRuleId.set(rule.id, sub);
    }
  }

  const warnings = [];
  for (const item of outOfStock) {
    const rule = findDrugSubstitutionRule(item);
    const sub = rule ? substitutedByRuleId.get(rule.id) : null;
    const origLabel = item.ten ?? item.ma ?? "Thuốc";
    if (sub) {
      const replLabel = sub.replacement?.ten ?? sub.replacement?.ma ?? "Thuốc thay thế";
      warnings.push(`${origLabel} hết tồn kho — đã thay thế bằng ${replLabel}`);
    } else {
      warnings.push(`${origLabel} hết tồn kho`);
    }
  }

  for (const failed of outOfStockReplacements) {
    const replLabel =
      failed.rule?.replacement?.ten ?? failed.rule?.replacement?.ma ?? "Thuốc thay thế";
    if (failed.status === "missing") {
      warnings.push(`Không tìm thấy ${replLabel} trong kho`);
    } else {
      warnings.push(`${replLabel} hết tồn kho`);
    }
  }

  const resultMessage =
    substitutedItems.length > 0
      ? "Đã kê thuốc thay thế (Agatop hết kho → Stiprol) & ký P088:"
      : null;

  return { warnings, resultMessage };
}

async function loadOrderSet21605StockAndExistingDrugs({
  patientId,
  toDieuTriId,
  thoiGianYLenh,
  noiTru,
  medUri,
  apiOrigin,
  bearerToken,
  fetchImpl,
  storage,
  timeoutMs,
}) {
  const safeNoiTru = isPlainObject(noiTru) ? noiTru : {};
  const khoaId = safeNoiTru.khoaNbId ?? null;
  const phongId = safeNoiTru.phongId ?? null;
  const doiTuong = safeNoiTru.doiTuong ?? 2;
  const loaiDoiTuongId = safeNoiTru.loaiDoiTuongId ?? "";
  const capCuu = Boolean(safeNoiTru.capCuu);
  const doiTuongKcb = safeNoiTru.doiTuongKcb ?? 3;

  const pharmacyUrl =
    `${apiOrigin}/api/his/v1/kho-thiet-lap-chon-kho/theo-tai-khoan` +
    `?sort=createdAt,asc&active=true` +
    `&khoaNbId=${encodeURIComponent(khoaId ?? "")}` +
    `&khoaChiDinhId=${encodeURIComponent(khoaId ?? "")}` +
    `&doiTuong=${encodeURIComponent(doiTuong)}` +
    `&loaiDoiTuongId=${encodeURIComponent(loaiDoiTuongId)}` +
    `&capCuu=${encodeURIComponent(String(capCuu))}` +
    `&phongThucHienId=${encodeURIComponent(phongId ?? "")}` +
    `&noiTru=true&canLamSang=false&loaiDichVu=90` +
    `&thoiGianChiDinh=${encodeURIComponent(thoiGianYLenh)}`;

  const existingDrugsUrl =
    `${apiOrigin}/api/his/v1/nb-dv-thuoc/tong-hop` +
    `?nbDotDieuTriId=${encodeURIComponent(patientId)}` +
    `&chiDinhTuDichVuId=${encodeURIComponent(toDieuTriId)}` +
    `&dsChiDinhTuLoaiDichVu=210` +
    `&dsTrangThaiHoan=${encodeURIComponent(PREOP_DRUG_ACTIVE_REFUND_STATES)}`;

  const [pharmacyRes, existingDrugsRes] = await Promise.all([
    requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: pharmacyUrl,
      method: "GET",
      headers: { uri: medUri },
      timeoutMs,
      errorLabel: "Lỗi tải danh sách kho thuốc nội trú",
    }),
    requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: existingDrugsUrl,
      method: "GET",
      headers: { uri: medUri },
      timeoutMs,
      errorLabel: "Lỗi kiểm tra thuốc đã kê trên tờ điều trị",
    }),
  ]);
  const initialAuthErr = pickFirstAuthError([pharmacyRes, existingDrugsRes]);
  if (initialAuthErr) {
    return initialAuthErr;
  }
  if (!pharmacyRes.ok) {
    return pharmacyRes;
  }
  if (!existingDrugsRes.ok) {
    return existingDrugsRes;
  }

  const pharmacy = selectInpatientPharmacy(extractArrayData(pharmacyRes));
  const khoId = pharmacy?.id ?? PREOP_FALLBACK_PHARMACY_ID;

  const stockBody = {
    boChiDinhId: PREOP_ORDER_SET_ID,
    khoId: Number(khoId),
    nbDotDieuTriId: Number(patientId),
    dsCoSoKcbId: [1],
    timKiem: "",
    doiTuongKcb,
    active: true,
    khoaChiDinhId: khoaId,
    phongChiDinhId: phongId,
    dsLoaiDichVu: [90, 95],
  };

  const stockRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: `${apiOrigin}/api/his/v1/kho-ton-kho/tong-hop?page=0&size=50`,
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      uri: medUri,
    },
    body: JSON.stringify(stockBody),
    timeoutMs,
    errorLabel: "Lỗi tải tồn kho bộ thuốc CBM CS (21605)",
  });
  if (!stockRes.ok) {
    return stockRes;
  }

  return {
    ok: true,
    khoaId,
    phongId,
    doiTuongKcb,
    khoId,
    stockItems: extractArrayData(stockRes),
    existingDrugs: extractArrayData(existingDrugsRes),
  };
}

async function prescribeMedicineBatch({
  items,
  orderCtx,
  medUri,
  apiOrigin,
  bearerToken,
  fetchImpl,
  storage,
  timeoutMs,
  errorContextLabel = "bộ thuốc CBM CS",
}) {
  const tinhTienPromise = requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: `${apiOrigin}/api/his/v1/nb-dv-thuoc/tinh-tien`,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      uri: medUri,
    },
    body: JSON.stringify(buildMedicineTinhTienPayload(items, orderCtx)),
    timeoutMs,
    errorLabel: `Lỗi tính tiền ${errorContextLabel}`,
  });

  const interactionPromise = requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: `${apiOrigin}/api/his/v1/nb-dv-thuoc/tuong-tac-thuoc`,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      uri: medUri,
    },
    body: JSON.stringify(buildMedicineInteractionPayload(items, orderCtx)),
    timeoutMs,
    errorLabel: `Lỗi kiểm tra tương tác thuốc ${errorContextLabel}`,
  });

  const [tinhTienRes, interactionRes] = await Promise.all([
    tinhTienPromise,
    interactionPromise,
  ]);
  const preAuthError = pickFirstAuthError([tinhTienRes, interactionRes]);
  if (preAuthError) {
    return preAuthError;
  }

  if (!tinhTienRes.ok) {
    return tinhTienRes;
  }
  const tinhTienBatchErr = extractHisBatchItemError(tinhTienRes.json);
  if (tinhTienBatchErr) {
    return {
      ok: false,
      code: "HIS_BATCH_ERROR",
      hisCode: tinhTienBatchErr.code,
      message: tinhTienBatchErr.message,
    };
  }

  if (!interactionRes.ok) {
    return interactionRes;
  }
  const interactionBatchErr = extractHisBatchItemError(interactionRes.json);
  if (interactionBatchErr) {
    return {
      ok: false,
      code: "HIS_BATCH_ERROR",
      hisCode: interactionBatchErr.code,
      message: interactionBatchErr.message,
    };
  }

  const createDrugRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: `${apiOrigin}/api/his/v1/nb-dv-thuoc`,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      uri: medUri,
    },
    body: JSON.stringify(buildMedicineCreatePayload(items, orderCtx)),
    timeoutMs,
    errorLabel: `Lỗi kê đơn thuốc ${errorContextLabel}`,
  });
  if (!createDrugRes.ok) {
    return createDrugRes;
  }
  const createDrugBatchErr = extractHisBatchItemError(createDrugRes.json);
  if (createDrugBatchErr) {
    return {
      ok: false,
      code: "HIS_BATCH_ERROR",
      hisCode: createDrugBatchErr.code,
      message: createDrugBatchErr.message,
    };
  }

  return { ok: true };
}

async function approveDeptHeadAndSignP088({
  patientId,
  toDieuTriId,
  medUri,
  clinicalContext,
  apiOrigin,
  webOrigin,
  bearerToken,
  signer,
  fetchImpl,
  storage,
  timeoutMs,
}) {
  const sheetDetailPromise = requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: `${apiOrigin}/api/his/v1/nb-to-dieu-tri/tong-hop/${encodeURIComponent(toDieuTriId)}`,
    method: "GET",
    headers: { uri: medUri },
    timeoutMs,
    errorLabel: "Lỗi tải chi tiết tờ điều trị",
  });

  const phieuInPromise = requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: buildP088PhieuInUrl(patientId, toDieuTriId, apiOrigin),
    method: "GET",
    headers: { uri: medUri },
    timeoutMs,
    errorLabel: "Lỗi tải danh sách phiếu in tờ điều trị",
  });

  const [sheetDetailRes, phieuInRes] = await Promise.all([
    sheetDetailPromise,
    phieuInPromise,
  ]);
  const authErr = pickFirstAuthError([sheetDetailRes, phieuInRes]);
  if (authErr) {
    return authErr;
  }
  if (!sheetDetailRes.ok) {
    return sheetDetailRes;
  }

  const sheetDetail = sheetDetailRes.data ?? sheetDetailRes.json?.data ?? {};
  if (!isDeptHeadAgreed(sheetDetail)) {
    if (!phieuInRes.ok) {
      return phieuInRes;
    }

    const agreePayload = buildDeptHeadAgreePatchPayload(
      sheetDetail,
      extractArrayData(phieuInRes)
    );
    const agreePatchRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: `${apiOrigin}/api/his/v1/nb-to-dieu-tri/${encodeURIComponent(toDieuTriId)}`,
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        uri: medUri,
      },
      body: JSON.stringify(agreePayload),
      timeoutMs,
      errorLabel: 'Lỗi cập nhật Ý kiến trưởng khoa ("Đồng ý")',
    });
    if (!agreePatchRes.ok) {
      return agreePatchRes;
    }
  }

  const signResult = await signTreatmentSheetP088(
    {
      patientId,
      toDieuTriId,
      bearerToken,
      signer,
      apiOrigin,
      webOrigin,
      forceDeptHeadAgree: true,
      clinicalContext,
      sheetDetail,
      preCheckPhieuIn: phieuInRes.ok ? phieuInRes : null,
    },
    { fetchImpl, storage, timeoutMs }
  );
  if (!signResult.ok) {
    return signResult;
  }

  return {
    ok: true,
    sheetDetail,
    signResult,
  };
}

/**
 * Flow 3 (`ENEMA_ORDERED -> COMPLETED`): Prescribes available items from order set `21605`
 * (`loaiDonThuoc: 20`) with lazy fallback drug substitution, fills `"Đồng ý"` on the sheet
 * when needed, and signs level-1 `P088` (never `P058`).
 *
 * @param {unknown} rawInput
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function runPreopMedicine(rawInput, deps = {}) {
  const storage = deps.storage ?? globalThis.chrome?.storage?.session;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return runWithPatientPreopLock(rawInput, { ...deps, storage }, async (ctx) => {
    const { patientId, apiOrigin, webOrigin, bearerToken, signer } = ctx;
    const nowDate = resolveNowDate(deps.nowDate, deps.nowMs);
    const nowMs = resolveNowMs(deps.nowMs, nowDate);
    const state = await readPreopSessionState(
      { apiOrigin, patientId, signerNhanVienId: signer.nhanVienId, nowMs },
      storage
    );

    const transition = validatePreopStageTransition(state, "medicine");
    if (!transition.valid) {
      return {
        ok: false,
        code: transition.code || "STAGE_VIOLATION",
        message: transition.message,
        pipelineState: state,
      };
    }

    const toDieuTriId = state.toDieuTriId;
    const medUri = buildTreatmentSheetTabUri(patientId, toDieuTriId, 2, webOrigin);
    const thoiGianYLenh =
      state.thoiGianYLenh ||
      composePreopLiveTimestamp(PREOP_CARE_DEFAULT_DATE_OFFSET, nowDate);

    const noiTruRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/noi-tru/${encodeURIComponent(patientId)}`,
      method: "GET",
      headers: { uri: medUri },
      timeoutMs,
      errorLabel: "Lỗi tải thông tin nội trú",
    });
    if (!noiTruRes.ok) {
      return { ...noiTruRes, pipelineState: state };
    }

    const noiTru = isPlainObject(noiTruRes.data) ? noiTruRes.data : {};
    const stockBundle = await loadOrderSet21605StockAndExistingDrugs({
      patientId,
      toDieuTriId,
      thoiGianYLenh,
      noiTru,
      medUri,
      apiOrigin,
      bearerToken,
      fetchImpl,
      storage,
      timeoutMs,
    });
    if (!stockBundle.ok) {
      return { ...stockBundle, pipelineState: state };
    }

    const { khoaId, phongId, doiTuongKcb, khoId, stockItems, existingDrugs } = stockBundle;
    const { alreadyOrdered, toOrder, outOfStock } = partitionOrderSet21605Items(
      stockItems,
      existingDrugs
    );

    const neededSubstitutions = getNeededPreopSubstitutions(
      { alreadyOrdered, toOrder, outOfStock },
      existingDrugs
    );

    let substitutedItems = [];
    let outOfStockReplacements = [];

    if (neededSubstitutions.length > 0) {
      const subRes = await resolveSubstitutionsForOutOfStock({
        neededSubstitutions,
        patientId,
        khoId,
        doiTuongKcb,
        khoaId,
        phongId,
        medUri,
        apiOrigin,
        bearerToken,
        fetchImpl,
        storage,
        timeoutMs,
      });
      if (!subRes.ok) {
        return { ...subRes, pipelineState: state };
      }
      if (subRes.resolvedItems.length > 0) {
        toOrder.push(...subRes.resolvedItems);
      }
      substitutedItems = subRes.substitutedItems;
      outOfStockReplacements = subRes.outOfStockReplacements;
    }

    if (
      toOrder.length === 0 &&
      alreadyOrdered.length === 0 &&
      !hasOrderedReplacementDrug(existingDrugs)
    ) {
      return {
        ok: false,
        code: "OUT_OF_STOCK_ALL",
        message: "Cả bộ thuốc CBM CS (Seduxen, Agatop, Stiprol) đều hết tồn kho.",
        outOfStockItems: outOfStock,
        pipelineState: state,
      };
    }

    if (toOrder.length > 0) {
      const batchRes = await prescribeMedicineBatch({
        items: toOrder,
        orderCtx: {
          patientId,
          toDieuTriId,
          khoaChiDinhId: khoaId,
          khoId,
        },
        medUri,
        apiOrigin,
        bearerToken,
        fetchImpl,
        storage,
        timeoutMs,
        errorContextLabel: "bộ thuốc CBM CS",
      });
      if (!batchRes.ok) {
        return { ...batchRes, pipelineState: state };
      }
    }

    const approveAndSignRes = await approveDeptHeadAndSignP088({
      patientId,
      toDieuTriId,
      medUri,
      clinicalContext: { khoaId, noiTruDetail: noiTru },
      apiOrigin,
      webOrigin,
      bearerToken,
      signer,
      fetchImpl,
      storage,
      timeoutMs,
    });
    if (!approveAndSignRes.ok) {
      return { ...approveAndSignRes, pipelineState: state };
    }
    const { signResult } = approveAndSignRes;

    const nextState = await updatePreopSessionState(
      { apiOrigin, patientId, signerNhanVienId: signer.nhanVienId, nowMs },
      (current) => ({
        ...current,
        stage: PREOP_STAGES.COMPLETED,
      }),
      storage
    );

    void broadcastPreopPipelineUpdate(
      {
        apiOrigin,
        webOrigin,
        patientId,
        signerNhanVienId: signer.nhanVienId,
        pipelineState: nextState,
      },
      deps
    );

    const { warnings: medWarnings, resultMessage: medMessage } = buildMedicineOutcomeSummary(
      outOfStock,
      substitutedItems,
      outOfStockReplacements
    );
    const combinedWarnings = dedupeWarnings(medWarnings, signResult.warnings);
    const finalMessage = medMessage
      ? medMessage
      : outOfStock.length === 0 &&
        outOfStockReplacements.length === 0 &&
        combinedWarnings.length > 0
        ? "Đã kê bộ thuốc CBM CS & ký Tờ điều trị (P088) thành công (lưu ý):"
        : null;

    return {
      ok: true,
      ...(finalMessage ? { message: finalMessage } : {}),
      warnings: combinedWarnings,
      ...(signResult.diagnosisFallback ? { diagnosisFallback: signResult.diagnosisFallback } : {}),
      orderedItems: toOrder,
      alreadyOrderedItems: alreadyOrdered,
      outOfStockItems: outOfStock,
      substitutedItems,
      signResult,
      pipelineState: nextState,
    };
  });
}

function formatCementDrugNames(items = []) {
  if (!Array.isArray(items) || items.length === 0) {
    return "";
  }
  return items
    .map((item) => item?.ten ?? item?.tenDichVu ?? item?.ma ?? item?.maDichVu ?? null)
    .filter((name) => typeof name === "string" && name.trim() !== "")
    .map((name) => name.trim())
    .join(", ");
}

function buildCementOutcomeSummary({
  toDieuTriId,
  toOrder,
  alreadyOrdered,
  outOfStock,
  warnings,
}) {
  const orderedLabel = formatCementDrugNames(toOrder);
  const existingLabel = formatCementDrugNames(alreadyOrdered);
  const drugSummary = orderedLabel
    ? `đã kê ${orderedLabel}`
    : existingLabel
      ? `đã có sẵn ${existingLabel}`
      : "không có thuốc cần kê thêm";
  const prefix = `Đã hoàn tất CBM Bơm xi măng (Tờ #${toDieuTriId}) — ${drugSummary} & ký Tờ điều trị (P088) (đã bỏ qua Thụt tháo & Agatop/Stiprol)`;

  if (outOfStock.length > 0 || warnings.length > 0) {
    return `${prefix} (có lưu ý):`;
  }
  return `${prefix}.`;
}

/**
 * 1-Click Cement Pre-Op Flow (`IDLE | CARE_CREATED -> COMPLETED`):
 *  - From `IDLE`: creates Level-2 Care sheet (with v5.8 diagnosis fallback & pre-flight guard)
 *    and immediately checkpoints `CARE_CREATED` + `toDieuTriId`.
 *  - From `CARE_CREATED`: reuses stored `toDieuTriId` with zero duplicate sheet creation.
 *  - Issues 0 Enema (`09090090`) calls and 0 `Stiprol` (`46119`) lookup/route calls.
 *  - Filters order-set `21605` to exclude `Agatop`/`Stiprol`, checks non-destructively for
 *    pre-existing enema drugs on `dsThuoc`, prescribes remaining stocked drugs (`Seduxen 5mg`),
 *    fails closed on `OUT_OF_STOCK_ALL` without signing `P088`, and executes `"Đồng ý"` +
 *    `stt-hien-thi` + v5.8 self-healing `P088` signing before transitioning to `COMPLETED`.
 *
 * @param {unknown} rawInput
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function runPreopCement(rawInput, deps = {}) {
  const storage = deps.storage ?? globalThis.chrome?.storage?.session;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return runWithPatientPreopLock(rawInput, { ...deps, storage }, async (ctx) => {
    const { input, patientId, apiOrigin, webOrigin, bearerToken, signer } = ctx;
    const nowDate = resolveNowDate(deps.nowDate, deps.nowMs);
    const nowMs = resolveNowMs(deps.nowMs, nowDate);
    let state = await readPreopSessionState(
      { apiOrigin, patientId, signerNhanVienId: signer.nhanVienId, nowMs },
      storage
    );

    const transition = validatePreopStageTransition(state, "cement");
    if (!transition.valid) {
      return {
        ok: false,
        code: transition.code || "STAGE_VIOLATION",
        message: transition.message,
        pipelineState: state,
      };
    }

    let toDieuTriId = state.toDieuTriId;
    let thoiGianYLenh = state.thoiGianYLenh;
    let templateCase = normalizeTemplateCase(state.templateCase);
    let reusedExistingSheet = false;
    let createDiagnosisFallback = null;
    let clinicalContext = null;
    let noiTru = {};

    if (state.stage === PREOP_STAGES.IDLE) {
      const careRes = await createAndCheckpointCareLevel2Sheet({
        input,
        patientId,
        apiOrigin,
        webOrigin,
        bearerToken,
        signer,
        nowDate,
        nowMs,
        storage,
        fetchImpl,
        timeoutMs,
        deps,
      });
      if (!careRes.ok) {
        return {
          ...careRes,
          pipelineState: state,
        };
      }
      state = careRes.pipelineState;
      toDieuTriId = careRes.toDieuTriId;
      thoiGianYLenh = careRes.thoiGianYLenh;
      templateCase = careRes.templateCase;
      clinicalContext = careRes.clinicalContext;
      noiTru = isPlainObject(clinicalContext?.noiTruDetail) ? clinicalContext.noiTruDetail : {};
      createDiagnosisFallback = careRes.diagnosisFallback ?? null;
    } else {
      reusedExistingSheet = true;
      thoiGianYLenh =
        state.thoiGianYLenh ||
        composePreopLiveTimestamp(PREOP_CARE_DEFAULT_DATE_OFFSET, nowDate);
      const medUriForNoiTru = buildTreatmentSheetTabUri(patientId, toDieuTriId, 2, webOrigin);
      const noiTruRes = await requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/noi-tru/${encodeURIComponent(patientId)}`,
        method: "GET",
        headers: { uri: medUriForNoiTru },
        timeoutMs,
        errorLabel: "Lỗi tải thông tin nội trú",
      });
      if (!noiTruRes.ok) {
        return { ...noiTruRes, pipelineState: state };
      }
      noiTru = isPlainObject(noiTruRes.data) ? noiTruRes.data : {};
      clinicalContext = {
        khoaId: noiTru.khoaNbId ?? null,
        noiTruDetail: noiTru,
      };
    }

    const medUri = buildTreatmentSheetTabUri(patientId, toDieuTriId, 2, webOrigin);
    const stockBundle = await loadOrderSet21605StockAndExistingDrugs({
      patientId,
      toDieuTriId,
      thoiGianYLenh,
      noiTru,
      medUri,
      apiOrigin,
      bearerToken,
      fetchImpl,
      storage,
      timeoutMs,
    });
    if (!stockBundle.ok) {
      return { ...stockBundle, pipelineState: state };
    }

    const { khoaId, khoId, stockItems, existingDrugs } = stockBundle;
    const { alreadyOrdered, toOrder, outOfStock, excludedItems } =
      partitionOrderSet21605ItemsForCement(stockItems, existingDrugs);

    let preExistingEnema = detectPreExistingCementEnemaDrugs(existingDrugs);

    if (toOrder.length === 0 && alreadyOrdered.length === 0) {
      const oosWarnings = dedupeWarnings(
        createDiagnosisFallback?.warning ? [createDiagnosisFallback.warning] : [],
        preExistingEnema.warningMessage ? [preExistingEnema.warningMessage] : []
      );
      return {
        ok: false,
        code: "OUT_OF_STOCK_ALL",
        message:
          "Thuốc chuẩn bị mổ bơm xi măng (Seduxen / thuốc ngoài thuốc thụt) đều hết tồn kho — chưa ký P088.",
        outOfStockItems: outOfStock,
        skippedDrugs: excludedItems,
        ...(oosWarnings.length > 0 ? { warnings: oosWarnings } : {}),
        pipelineState: state,
      };
    }

    if (toOrder.length > 0) {
      const batchRes = await prescribeMedicineBatch({
        items: toOrder,
        orderCtx: {
          patientId,
          toDieuTriId,
          khoaChiDinhId: khoaId,
          khoId,
        },
        medUri,
        apiOrigin,
        bearerToken,
        fetchImpl,
        storage,
        timeoutMs,
        errorContextLabel: "thuốc CBM Bơm xi măng",
      });
      if (!batchRes.ok) {
        return { ...batchRes, pipelineState: state };
      }
    }

    const approveAndSignRes = await approveDeptHeadAndSignP088({
      patientId,
      toDieuTriId,
      medUri,
      clinicalContext,
      apiOrigin,
      webOrigin,
      bearerToken,
      signer,
      fetchImpl,
      storage,
      timeoutMs,
    });
    if (!approveAndSignRes.ok) {
      return { ...approveAndSignRes, pipelineState: state };
    }
    const { sheetDetail, signResult } = approveAndSignRes;

    const sheetDsThuoc = Array.isArray(sheetDetail?.dsThuoc) ? sheetDetail.dsThuoc : [];
    if (sheetDsThuoc.length > 0) {
      preExistingEnema = detectPreExistingCementEnemaDrugs([
        ...existingDrugs,
        ...sheetDsThuoc,
      ]);
    }

    const nextState = await updatePreopSessionState(
      { apiOrigin, patientId, signerNhanVienId: signer.nhanVienId, nowMs },
      (current) => ({
        ...current,
        stage: PREOP_STAGES.COMPLETED,
        toDieuTriId,
        thoiGianYLenh,
        templateCase,
      }),
      storage
    );

    void broadcastPreopPipelineUpdate(
      {
        apiOrigin,
        webOrigin,
        patientId,
        signerNhanVienId: signer.nhanVienId,
        pipelineState: nextState,
      },
      deps
    );

    const partialOosWarnings = outOfStock.map(
      (item) => `${item.ten ?? item.ma ?? "Thuốc"} hết tồn kho`
    );
    const warnings = dedupeWarnings(
      createDiagnosisFallback?.warning ? [createDiagnosisFallback.warning] : [],
      signResult.warnings,
      preExistingEnema.warningMessage ? [preExistingEnema.warningMessage] : [],
      partialOosWarnings
    );
    const diagnosisFallback = signResult.diagnosisFallback ?? createDiagnosisFallback ?? null;
    const summaryMessage = buildCementOutcomeSummary({
      toDieuTriId,
      toOrder,
      alreadyOrdered,
      outOfStock,
      warnings,
    });

    return {
      ok: true,
      message: summaryMessage,
      warnings,
      ...(diagnosisFallback ? { diagnosisFallback } : {}),
      data: {
        toDieuTriId,
        thoiGianYLenh,
        templateCase,
        reusedExistingSheet,
        orderedDrugs: toOrder,
        alreadyOrderedDrugs: alreadyOrdered,
        outOfStockDrugs: outOfStock,
        skippedEnema: true,
        skippedDrugs: excludedItems,
        preExistingEnemaWarning: preExistingEnema.warningMessage,
        preExistingEnemaDrugs: preExistingEnema.detectedDrugs,
      },
      orderedItems: toOrder,
      alreadyOrderedItems: alreadyOrdered,
      outOfStockItems: outOfStock,
      signResult,
      pipelineState: nextState,
    };
  });
}

/**
 * Flow 4 (Independent): Creates a standalone `06:00:00` `"suất ăn"` treatment sheet with durable
 * `pendingMealsByDate[dateKey]` checkpointing, orders `PT00.Trưa`, and signs level-1 `P088`.
 *
 * @param {unknown} rawInput
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function runPreopMeal(rawInput, deps = {}) {
  const storage = deps.storage ?? globalThis.chrome?.storage?.session;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return runWithPatientPreopLock(rawInput, { ...deps, storage }, async (ctx) => {
    const { input, patientId, apiOrigin, webOrigin, bearerToken, signer } = ctx;
    const nowDate = resolveNowDate(deps.nowDate, deps.nowMs);
    const nowMs = resolveNowMs(deps.nowMs, nowDate);
    let state = await readPreopSessionState(
      { apiOrigin, patientId, signerNhanVienId: signer.nhanVienId, nowMs },
      storage
    );
    const mealTimes = composePreopMealTimestamps(
      input.dateOffset ?? input.dateKey ?? PREOP_MEAL_DEFAULT_DATE_OFFSET,
      nowDate
    );

    if (state.mealOrderedDates.includes(mealTimes.dateKey)) {
      return {
        ok: false,
        code: "DUPLICATE_MEAL_DATE",
        message: "Đã đặt Suất ăn ngày này trong phiên.",
        pipelineState: state,
      };
    }

    const pendingEntry = state.pendingMealsByDate?.[mealTimes.dateKey];
    let mealSheetId = pendingEntry?.toDieuTriId ?? null;
    let clinicalContext = null;
    let createDiagnosisFallback = null;

    if (!mealSheetId) {
      const createUri = buildTreatmentSheetCreateUri(patientId, webOrigin);
      clinicalContext = await loadPatientClinicalContext({
        patientId,
        apiOrigin,
        bearerToken,
        fetchImpl,
        storage,
        timeoutMs,
        preCheckCreateSheet: { thoiGianYLenh: mealTimes.sheetTimestamp, createUri },
      });
      if (!clinicalContext.ok) {
        return { ...clinicalContext, pipelineState: state };
      }

      const diagRes = await resolvePatientDiagnosisWithLazyFallback({
        patientId,
        clinicalContext,
        uri: createUri,
        apiOrigin,
        bearerToken,
        fetchImpl,
        storage,
        timeoutMs,
      });
      if (!diagRes.ok) {
        return { ...diagRes, pipelineState: state };
      }
      if (
        !diagRes.resolved?.valid ||
        !Array.isArray(diagRes.resolved.dsCdChinhId) ||
        diagRes.resolved.dsCdChinhId.length === 0
      ) {
        return {
          ...missingDiagnosisResult(),
          pipelineState: state,
        };
      }

      createDiagnosisFallback = buildDiagnosisFallbackMetadata(diagRes.resolved, {
        selfHealed: false,
      });

      const createdSheet = await createNewTreatmentSheet({
        patientId,
        signerNhanVienId: signer.nhanVienId,
        thoiGianYLenh: mealTimes.sheetTimestamp,
        dienBienBenh: PREOP_MEAL_PROGRESS_TEXT,
        cheDoChamSocId: PREOP_CARE_LEVEL_ID,
        clinicalContext,
        resolvedDiagnosis: diagRes.resolved,
        preCheckedExistsRes: clinicalContext.preCheckedExistsRes,
        apiOrigin,
        webOrigin,
        bearerToken,
        fetchImpl,
        storage,
        timeoutMs,
      });
      if (!createdSheet.ok) {
        return { ...createdSheet, pipelineState: state };
      }

      mealSheetId = createdSheet.toDieuTriId;
      state = await updatePreopSessionState(
        { apiOrigin, patientId, signerNhanVienId: signer.nhanVienId, nowMs },
        (current) => ({
          ...current,
          pendingMealsByDate: {
            ...(current.pendingMealsByDate ?? {}),
            [mealTimes.dateKey]: {
              toDieuTriId: mealSheetId,
              thoiGianYLenh: mealTimes.sheetTimestamp,
              mealOrdered: false,
            },
          },
        }),
        storage
      );
      void broadcastPreopPipelineUpdate(
        {
          apiOrigin,
          webOrigin,
          patientId,
          signerNhanVienId: signer.nhanVienId,
          pipelineState: state,
        },
        deps
      );
    }

    const mealUri = buildTreatmentSheetTabUri(patientId, mealSheetId, 4, webOrigin);
    const existingMealUrl =
      `${apiOrigin}/api/his/v1/nb-dv-suat-an/tong-hop` +
      `?nbDotDieuTriId=${encodeURIComponent(patientId)}` +
      `&page=0&chiDinhTuLoaiDichVu=210` +
      `&chiDinhTuDichVuId=${encodeURIComponent(mealSheetId)}` +
      `&dsTrangThaiHoan=${encodeURIComponent(PREOP_SERVICE_ACTIVE_REFUND_STATES)}` +
      `&sort=thoiGianThucHien,asc`;

    const buildMealCatalogUrl = (ctx) => {
      const noiTru = ctx?.noiTruDetail ?? {};
      const khoaId = ctx?.khoaId ?? noiTru.khoaNbId ?? "";
      const doiTuong = noiTru.doiTuong ?? 2;
      const doiTuongKcb = noiTru.doiTuongKcb ?? 3;
      const loaiDoiTuongId = noiTru.loaiDoiTuongId ?? "";
      const ngaySinhDate = extractIsoDatePrefix(noiTru.ngaySinh) ?? "";
      const vaoVienDate = extractIsoDatePrefix(noiTru.thoiGianVaoVien) ?? "";

      return (
        `${apiOrigin}/api/his/v1/dm-dv-ky-thuat/tong-hop` +
        `?page=0&size=10&active=true` +
        `&nbDotDieuTriId=${encodeURIComponent(patientId)}` +
        `&khoaChiDinhId=${encodeURIComponent(khoaId)}` +
        `&doiTuong=${encodeURIComponent(doiTuong)}` +
        `&doiTuongKcb=${encodeURIComponent(doiTuongKcb)}` +
        `&loaiDoiTuongId=${encodeURIComponent(loaiDoiTuongId)}` +
        `&ngaySinh=${encodeURIComponent(ngaySinhDate)}` +
        `&thoiGianVaoVien=${encodeURIComponent(vaoVienDate)}` +
        `&khoaChiDinh=false&dsLoaiDichVu=50&timKiem=pt00` +
        `&thoiGianThucHien=${encodeURIComponent(mealTimes.sheetTimestamp)}` +
        `&dsCoSoKcbId=1`
      );
    };

    const existingMealPromise = requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: existingMealUrl,
      method: "GET",
      headers: { uri: mealUri },
      timeoutMs,
      errorLabel: "Lỗi kiểm tra suất ăn đã kê trên tờ điều trị",
    });

    let existingMealRes;
    let prefetchedCatalogRes = null;
    let prefetchedNoiTruRes = null;

    if (clinicalContext) {
      [existingMealRes, prefetchedCatalogRes] = await Promise.all([
        existingMealPromise,
        requestHisApi({
          fetchImpl,
          storage,
          bearerToken,
          apiOrigin,
          url: buildMealCatalogUrl(clinicalContext),
          method: "GET",
          headers: { uri: mealUri },
          timeoutMs,
          errorLabel: "Lỗi tra cứu suất ăn PT00.Trưa",
        }),
      ]);
      const mealAuthErr = pickFirstAuthError([existingMealRes, prefetchedCatalogRes]);
      if (mealAuthErr) {
        return { ...mealAuthErr, pipelineState: state };
      }
    } else {
      [existingMealRes, prefetchedNoiTruRes] = await Promise.all([
        existingMealPromise,
        requestHisApi({
          fetchImpl,
          storage,
          bearerToken,
          apiOrigin,
          url: `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/noi-tru/${encodeURIComponent(patientId)}`,
          method: "GET",
          headers: { uri: mealUri },
          timeoutMs,
          errorLabel: "Lỗi tải thông tin nội trú",
        }),
      ]);
      const mealAuthErr = pickFirstAuthError([existingMealRes, prefetchedNoiTruRes]);
      if (mealAuthErr) {
        return { ...mealAuthErr, pipelineState: state };
      }
      if (prefetchedNoiTruRes.ok) {
        const noiTruDetail = isPlainObject(prefetchedNoiTruRes.data) ? prefetchedNoiTruRes.data : {};
        clinicalContext = {
          ok: true,
          khoaId: noiTruDetail.khoaNbId ?? null,
          noiTruDetail,
        };
      }
    }

    if (!existingMealRes.ok) {
      return { ...existingMealRes, pipelineState: state };
    }

    if (!hasExistingMealOrder(extractArrayData(existingMealRes))) {
      if (!clinicalContext) {
        return { ...prefetchedNoiTruRes, pipelineState: state };
      }

      const noiTru = clinicalContext.noiTruDetail ?? {};
      const khoaId = clinicalContext.khoaId ?? noiTru.khoaNbId ?? "";

      const mealCatalogRes =
        prefetchedCatalogRes ??
        (await requestHisApi({
          fetchImpl,
          storage,
          bearerToken,
          apiOrigin,
          url: buildMealCatalogUrl(clinicalContext),
          method: "GET",
          headers: { uri: mealUri },
          timeoutMs,
          errorLabel: "Lỗi tra cứu suất ăn PT00.Trưa",
        }));
      if (!mealCatalogRes.ok) {
        return { ...mealCatalogRes, pipelineState: state };
      }

      const mealServiceItem = selectPreopMealServiceItem(extractArrayData(mealCatalogRes));
      const tinhTienPayload = buildMealTinhTienPayload({
        patientId,
        toDieuTriId: mealSheetId,
        khoaChiDinhId: khoaId,
        serviceItem: mealServiceItem,
      });

      const tinhTienRes = await requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: `${apiOrigin}/api/his/v1/nb-dv-suat-an/tinh-tien`,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          uri: mealUri,
        },
        body: JSON.stringify(tinhTienPayload),
        timeoutMs,
        errorLabel: "Lỗi tính tiền Suất ăn PT00.Trưa",
      });
      if (!tinhTienRes.ok) {
        return { ...tinhTienRes, pipelineState: state };
      }
      const tinhTienBatchErr = extractHisBatchItemError(tinhTienRes.json);
      if (tinhTienBatchErr) {
        return {
          ok: false,
          code: "HIS_BATCH_ERROR",
          hisCode: tinhTienBatchErr.code,
          message: tinhTienBatchErr.message,
          pipelineState: state,
        };
      }

      const createMealPayload = buildMealCreatePayload({
        patientId,
        toDieuTriId: mealSheetId,
        khoaChiDinhId: khoaId,
        serviceItem: mealServiceItem,
        thoiGianThucHien: mealTimes.executionIsoTimestamp,
      });

      const createMealRes = await requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: `${apiOrigin}/api/his/v1/nb-dv-suat-an`,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          uri: mealUri,
        },
        body: JSON.stringify(createMealPayload),
        timeoutMs,
        errorLabel: "Lỗi chỉ định Suất ăn PT00.Trưa",
      });
      if (!createMealRes.ok) {
        return { ...createMealRes, pipelineState: state };
      }
      const createMealBatchErr = extractHisBatchItemError(createMealRes.json);
      if (createMealBatchErr) {
        return {
          ok: false,
          code: "HIS_BATCH_ERROR",
          hisCode: createMealBatchErr.code,
          message: createMealBatchErr.message,
          pipelineState: state,
        };
      }

      state = await updatePreopSessionState(
        { apiOrigin, patientId, signerNhanVienId: signer.nhanVienId, nowMs },
        (current) => ({
          ...current,
          pendingMealsByDate: {
            ...(current.pendingMealsByDate ?? {}),
            [mealTimes.dateKey]: {
              toDieuTriId: mealSheetId,
              thoiGianYLenh: mealTimes.sheetTimestamp,
              mealOrdered: true,
            },
          },
        }),
        storage
      );
    }

    const signResult = await signTreatmentSheetP088(
      {
        patientId,
        toDieuTriId: mealSheetId,
        bearerToken,
        signer,
        apiOrigin,
        webOrigin,
        forceDeptHeadAgree: false,
        clinicalContext,
      },
      { fetchImpl, storage, timeoutMs }
    );
    if (!signResult.ok) {
      return { ...signResult, pipelineState: state };
    }

    const nextState = await updatePreopSessionState(
      { apiOrigin, patientId, signerNhanVienId: signer.nhanVienId, nowMs },
      (current) => {
        const nextDates = current.mealOrderedDates.includes(mealTimes.dateKey)
          ? current.mealOrderedDates
          : [...current.mealOrderedDates, mealTimes.dateKey];
        const nextPending = { ...(current.pendingMealsByDate ?? {}) };
        delete nextPending[mealTimes.dateKey];
        return {
          ...current,
          mealOrderedDates: nextDates,
          pendingMealsByDate: nextPending,
        };
      },
      storage
    );

    void broadcastPreopPipelineUpdate(
      {
        apiOrigin,
        webOrigin,
        patientId,
        signerNhanVienId: signer.nhanVienId,
        pipelineState: nextState,
      },
      deps
    );

    const warnings = dedupeWarnings(
      createDiagnosisFallback?.warning ? [createDiagnosisFallback.warning] : [],
      signResult.warnings
    );
    const diagnosisFallback = signResult.diagnosisFallback ?? createDiagnosisFallback ?? null;

    return {
      ok: true,
      warnings,
      ...(diagnosisFallback ? { diagnosisFallback } : {}),
      data: {
        toDieuTriId: mealSheetId,
        dateKey: mealTimes.dateKey,
        thoiGianYLenh: mealTimes.sheetTimestamp,
      },
      signResult,
      pipelineState: nextState,
    };
  });
}
