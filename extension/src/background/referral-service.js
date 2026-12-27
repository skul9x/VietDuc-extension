import {
  APPOINTMENT_FORM_CODE,
  DIRECTOR_L2_BATCH_STAGGER_MS,
  DIRECTOR_L2_ITEM_STATUSES,
  DIRECTOR_SIGN_PERMISSION_ID,
  DISCHARGE_CERT_FORM_CODE,
  DISCHARGE_FOUR_FORM_SPECS,
  DISCHARGE_MODES,
  FOUR_FORM_PHIEU_IN_QUERY,
  HIS_API_ORIGIN,
  HIS_SHARED_WORKFLOW_SCOPE,
  HIS_WEB_ORIGIN,
  LOGIN_SIGN_PERMISSION_ID,
  PRESCRIPTION_FORM_CODE,
  REFERRAL_FORM_CODE,
  REFERRAL_FOUR_FORM_SPECS,
  REFERRAL_SIGN_PERMISSION_ID,
  SURGERY_CERT_FORM_CODE,
} from "../shared/constants.js";
import {
  resolveHisOriginContext,
  resolveHisSharedWorkflowScope,
} from "../shared/url-parser.js";
import { isPlainObject } from "../shared/cover-sheet-domain.js";
import { normalizeDischargeMode } from "../shared/discharge-domain.js";
import { loadDischargeSettings, sanitizeDischargeSettings } from "../shared/discharge-settings.js";
import {
  buildDirectorFormsSnapshot,
  buildDirectorLevel2TrinhKyPayload,
  buildReferralTrinhKyPayload,
  deriveDirectorQueueItemStatus,
  extractFourFormStatuses,
  extractPatientAddress,
  extractPrintReportId,
  getDirectorL2BatchStateStorageKey,
  getDirectorL2QueueStorageKey,
  removeDirectorL2QueueItem,
  resolveLoggedInSignerFromPermissionCatalog,
  resolveReferralSignerFromCatalog,
  sanitizeDirectorFormsSnapshot,
  sanitizeDirectorL2BatchState,
  sanitizeDirectorL2Queue,
  upsertDirectorL2Queue,
} from "../shared/referral-domain.js";
import {
  fetchPermissionCatalogWithCache,
  readValidatedSigner,
  requestHisApi,
} from "./cover-sheet-service.js";

const DEFAULT_TIMEOUT_MS = 10_000;
const defaultInFlightMap = new Map();
const defaultDirectorBatchInFlightMap = new Map();
const directorQueueMutexByScope = new Map();
const AUTH_ERROR_CODES = new Set(["UNAUTHORIZED", "NO_TOKEN", "INVALID_TOKEN"]);
const DIRECTOR_BATCH_ACTIVE_MESSAGE =
  "Đang chạy gán kí Thủ trưởng hàng loạt — vui lòng chờ hoàn tất.";
const DIRECTOR_FORM_ORDER = Object.freeze([DISCHARGE_CERT_FORM_CODE, SURGERY_CERT_FORM_CODE]);

const MODE_PIPELINE_CONFIG = Object.freeze({
  [DISCHARGE_MODES.RA_VIEN]: Object.freeze({
    mode: DISCHARGE_MODES.RA_VIEN,
    specs: DISCHARGE_FOUR_FORM_SPECS,
    includeChuyenVienContext: false,
    requiresSettings: false,
    allSignedMessage: "Cả 4 tờ ra viện (P036, P060, P1324, P025) đã được gán ký.",
    alreadySignedAvailablePrefix: "Các tờ ra viện hiện có đã được gán ký trước đó.",
    noAvailableFormsMessage:
      "Chưa có tờ nào trong nhóm 4 tờ ra viện (P036, P060, P1324, P025) phát sinh trên HIS.",
    defaultSuccessFallback: "Đã gán kí 4 tờ ra viện thành công.",
    refreshErrorLabel: "Lỗi kiểm tra lại trạng thái ký 4 tờ ra viện",
  }),
  [DISCHARGE_MODES.CHUYEN_TUYEN]: Object.freeze({
    mode: DISCHARGE_MODES.CHUYEN_TUYEN,
    specs: REFERRAL_FOUR_FORM_SPECS,
    includeChuyenVienContext: true,
    requiresSettings: true,
    allSignedMessage: "Cả 4 tờ chuyển tuyến (P036, P060, P1324, P054) đã được gán ký.",
    alreadySignedAvailablePrefix: "Các tờ chuyển tuyến hiện có đã được gán ký trước đó.",
    noAvailableFormsMessage:
      "Chưa có tờ nào trong nhóm 4 tờ chuyển tuyến (P036, P060, P1324, P054) phát sinh trên HIS.",
    defaultSuccessFallback: "Đã gán kí 4 tờ chuyển tuyến thành công.",
    refreshErrorLabel: "Lỗi kiểm tra lại trạng thái ký 4 tờ chuyển tuyến",
  }),
});

function normalizeOptionalText(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed !== "" ? trimmed : null;
}

function normalizePatientId(nbDotDieuTriId) {
  const patientId = String(nbDotDieuTriId ?? "").trim();
  if (!/^\d+$/.test(patientId)) {
    return null;
  }
  const parsed = Number(patientId);
  return Number.isSafeInteger(parsed) && parsed > 0 ? patientId : null;
}

function resolveNowMs(nowMs) {
  return typeof nowMs === "number" && Number.isFinite(nowMs) && nowMs >= 0 ? nowMs : Date.now();
}

function defaultDelay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveLocalStorage(deps = {}) {
  return deps.localStorage !== undefined
    ? deps.localStorage
    : (globalThis.chrome?.storage?.local ?? null);
}

function resolveWorkflowScope(apiOriginOrScope) {
  return resolveHisSharedWorkflowScope(apiOriginOrScope) || HIS_SHARED_WORKFLOW_SCOPE;
}

async function safeLocalStorageSet(localStorage, patch) {
  if (!localStorage || typeof localStorage.set !== "function") {
    return {
      ok: false,
      code: "STORAGE_UNAVAILABLE",
      message: "Không truy cập được chrome.storage.local.",
    };
  }
  try {
    await localStorage.set(patch);
    return { ok: true };
  } catch (error) {
    const rawMessage = error?.message || "Không thể lưu dữ liệu vào bộ nhớ cục bộ.";
    return {
      ok: false,
      code: /QUOTA_BYTES/i.test(rawMessage) ? "STORAGE_QUOTA_EXCEEDED" : "STORAGE_ERROR",
      message: rawMessage,
    };
  }
}

function runInScopePromiseMutex(mutexMap, scopeKey, task) {
  const previous = mutexMap.get(scopeKey) ?? Promise.resolve();
  const execution = previous.catch(() => {}).then(() => task());
  const tail = execution.catch(() => {});
  mutexMap.set(scopeKey, tail);
  tail.finally(() => {
    if (mutexMap.get(scopeKey) === tail) {
      mutexMap.delete(scopeKey);
    }
  });
  return execution;
}

/**
 * Serializes short `chrome.storage.local` read-modify-write mutations per `workflowScope`
 * using `navigator.locks.request(..., { mode: "exclusive" })` when available with a
 * per-scope Promise mutex fallback. Never hold across network `fetch()` calls.
 */
function enqueueDirectorQueueMutation(apiOriginOrScope, task, deps = {}) {
  const workflowScope = resolveWorkflowScope(apiOriginOrScope);
  const lockName = `his-director-l2-queue::${workflowScope}`;
  const webLocks = deps.locks !== undefined ? deps.locks : globalThis.navigator?.locks;

  return runInScopePromiseMutex(directorQueueMutexByScope, workflowScope, async () => {
    if (typeof webLocks?.request === "function") {
      try {
        return await webLocks.request(lockName, { mode: "exclusive" }, async () => task());
      } catch (error) {
        if (error?.name === "SecurityError" || error?.name === "NotSupportedError") {
          return await task();
        }
        throw error;
      }
    }
    return await task();
  });
}

function normalizeInputObject(input) {
  if (isPlainObject(input)) {
    return input;
  }
  if (typeof input === "string" || typeof input === "number") {
    return { patientId: input };
  }
  return {};
}

function directorBatchInProgressResult() {
  return {
    ok: false,
    code: "BATCH_IN_PROGRESS",
    message: DIRECTOR_BATCH_ACTIVE_MESSAGE,
  };
}

function extractPatientMetadata(record) {
  if (!isPlainObject(record)) {
    return { patientName: null, maHoSo: null };
  }
  return {
    patientName: normalizeOptionalText(record.tenNb),
    maHoSo: normalizeOptionalText(record.maHoSo),
  };
}

function areDirectorFormsSnapshotsEqual(a, b) {
  const left = sanitizeDirectorFormsSnapshot(a);
  const right = sanitizeDirectorFormsSnapshot(b);
  if (!left && !right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  for (const code of DIRECTOR_FORM_ORDER) {
    const lf = left[code] ?? null;
    const rf = right[code] ?? null;
    if (!lf && !rf) {
      continue;
    }
    if (!lf || !rf) {
      return false;
    }
    if (
      lf.total !== rf.total ||
      lf.assigned !== rf.assigned ||
      lf.ready !== rf.ready ||
      lf.waitingL1 !== rf.waitingL1 ||
      lf.error !== rf.error
    ) {
      return false;
    }
  }
  return true;
}

function buildDotDieuTriUrl(patientId, apiOrigin = HIS_API_ORIGIN) {
  return `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/${encodeURIComponent(patientId)}`;
}

async function fetchPatientMetadataOutsideLock({
  patientId,
  fetchImpl,
  storage,
  bearerToken,
  apiOrigin,
  timeoutMs,
}) {
  try {
    const noiTruRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: buildNoiTruUrl(patientId, apiOrigin),
      method: "GET",
      timeoutMs,
      errorLabel: "Lỗi tải thông tin bệnh nhân nội trú",
    });
    if (noiTruRes.ok) {
      const meta = extractPatientMetadata(noiTruRes.data);
      if (meta.patientName && meta.maHoSo) {
        return meta;
      }
      const fallbackRes = await requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: buildDotDieuTriUrl(patientId, apiOrigin),
        method: "GET",
        timeoutMs,
        errorLabel: "Lỗi tải thông tin đợt điều trị",
      });
      if (fallbackRes.ok) {
        const fbMeta = extractPatientMetadata(fallbackRes.data);
        return {
          patientName: meta.patientName ?? fbMeta.patientName,
          maHoSo: meta.maHoSo ?? fbMeta.maHoSo,
        };
      }
      return meta;
    }

    if (AUTH_ERROR_CODES.has(noiTruRes.code)) {
      return { patientName: null, maHoSo: null };
    }

    const fallbackRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: buildDotDieuTriUrl(patientId, apiOrigin),
      method: "GET",
      timeoutMs,
      errorLabel: "Lỗi tải thông tin đợt điều trị",
    });
    return fallbackRes.ok ? extractPatientMetadata(fallbackRes.data) : { patientName: null, maHoSo: null };
  } catch {
    return { patientName: null, maHoSo: null };
  }
}

async function reconcileDirectorQueueFromStatus({
  localStorage,
  workflowScope,
  patientId,
  directorTwoForms,
  patientName = null,
  maHoSo = null,
  nowMs,
  deps = {},
}) {
  if (
    !localStorage ||
    typeof localStorage.get !== "function" ||
    typeof localStorage.set !== "function" ||
    !patientId ||
    !isPlainObject(directorTwoForms)
  ) {
    return;
  }

  const batchInFlightMap =
    deps.batchInFlightMap instanceof Map
      ? deps.batchInFlightMap
      : deps.inFlightMap instanceof Map
        ? deps.inFlightMap
        : defaultDirectorBatchInFlightMap;

  if (batchInFlightMap.has(workflowScope)) {
    return;
  }

  const queueKey = getDirectorL2QueueStorageKey(workflowScope);
  const now = resolveNowMs(nowMs);
  const incomingName = normalizeOptionalText(patientName);
  const incomingMaHoSo = normalizeOptionalText(maHoSo);

  try {
    const fastStored = await localStorage.get(queueKey);
    const fastQueue = sanitizeDirectorL2Queue(fastStored?.[queueKey], now);
    if (!fastQueue.some((entry) => entry.patientId === patientId)) {
      return;
    }

    await enqueueDirectorQueueMutation(
      workflowScope,
      async () => {
        if (batchInFlightMap.has(workflowScope)) {
          return;
        }
        const latestStored = await localStorage.get(queueKey);
        const latestQueue = sanitizeDirectorL2Queue(latestStored?.[queueKey], now);
        const existing = latestQueue.find((entry) => entry.patientId === patientId);
        if (!existing) {
          return;
        }

        if (directorTwoForms.allAssigned === true) {
          const nextQueue = removeDirectorL2QueueItem(latestQueue, patientId, now);
          await safeLocalStorageSet(localStorage, { [queueKey]: nextQueue });
          return;
        }

        const nextSnapshot = buildDirectorFormsSnapshot(directorTwoForms);
        const nextStatus = deriveDirectorQueueItemStatus(nextSnapshot);
        const mergedName = existing.patientName ?? incomingName;
        const mergedMaHoSo = existing.maHoSo ?? incomingMaHoSo;
        const snapshotChanged = !areDirectorFormsSnapshotsEqual(existing.formsSnapshot, nextSnapshot);
        const statusChanged = existing.status !== nextStatus;
        const metadataChanged =
          mergedName !== existing.patientName || mergedMaHoSo !== existing.maHoSo;

        if (!snapshotChanged && !statusChanged && !metadataChanged) {
          return;
        }

        const nextQueue = upsertDirectorL2Queue(
          latestQueue,
          {
            patientId,
            patientName: mergedName,
            maHoSo: mergedMaHoSo,
            formsSnapshot: nextSnapshot,
            status: nextStatus,
            lastMessage: existing.lastMessage,
          },
          now
        );
        await safeLocalStorageSet(localStorage, { [queueKey]: nextQueue });
      },
      deps
    );
  } catch {
    // Best-effort passive reconciliation must never fail status or sign responses.
  }
}

async function tryAutoEnqueueDirectorL2({
  patientId,
  directorTwoForms,
  patientName = null,
  maHoSo = null,
  localStorage,
  apiOrigin,
  webOrigin,
  deps = {},
}) {
  if (
    !localStorage ||
    typeof localStorage.get !== "function" ||
    typeof localStorage.set !== "function" ||
    !patientId ||
    !isPlainObject(directorTwoForms) ||
    !(directorTwoForms.existingCount > 0) ||
    directorTwoForms.allAssigned === true
  ) {
    return false;
  }

  try {
    const formsSnapshot = buildDirectorFormsSnapshot(directorTwoForms);
    const status = deriveDirectorQueueItemStatus(formsSnapshot);
    const enqueueRes = await addDirectorL2QueueItem(
      {
        patientId,
        patientName: normalizeOptionalText(patientName),
        maHoSo: normalizeOptionalText(maHoSo),
        formsSnapshot,
        status,
      },
      {
        ...deps,
        localStorage,
        apiOrigin,
        webOrigin,
        skipEnrichment: true,
      }
    );
    return Boolean(enqueueRes?.ok);
  } catch {
    return false;
  }
}

function invalidPatientIdResult() {
  return {
    ok: false,
    code: "INVALID_PATIENT_ID",
    message: "Mã đợt điều trị không hợp lệ.",
  };
}

function resolveReferralOrigins({ apiOrigin, webOrigin } = {}) {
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

function buildPatientDetailUrl(patientId, webOrigin = HIS_WEB_ORIGIN) {
  return `${webOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/${encodeURIComponent(patientId)}`;
}

function buildNoiTruUrl(patientId, apiOrigin = HIS_API_ORIGIN) {
  return `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/noi-tru/${encodeURIComponent(patientId)}`;
}

function buildChuyenVienListUrl(patientId, apiOrigin = HIS_API_ORIGIN) {
  return `${apiOrigin}/api/his/v1/nb-chuyen-vien?nbDotDieuTriId=${encodeURIComponent(patientId)}`;
}

function buildPhieuInUrl(patientId, apiOrigin = HIS_API_ORIGIN) {
  return `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/phieu-in/${encodeURIComponent(patientId)}?${FOUR_FORM_PHIEU_IN_QUERY}`;
}

function buildPrintDischargeCertUrl(patientId, apiOrigin = HIS_API_ORIGIN) {
  return `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/phieu-ra-vien/${encodeURIComponent(patientId)}`;
}

function buildPrintSurgeryCertUrl(patientId, soPhieu, apiOrigin = HIS_API_ORIGIN) {
  return `${apiOrigin}/api/his/v1/nb-dv-cdha-tdcn-pt-tt/pt-tt/giay-chung-nhan-pt-tt?nbDotDieuTriId=${encodeURIComponent(patientId)}&soPhieu=${encodeURIComponent(soPhieu)}`;
}

function buildPrintAppointmentUrl(patientId, apiOrigin = HIS_API_ORIGIN) {
  return `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/phieu-hen-kham/${encodeURIComponent(patientId)}`;
}

function buildPrintReferralUrl(chuyenVienId, apiOrigin = HIS_API_ORIGIN) {
  return `${apiOrigin}/api/his/v1/nb-chuyen-vien/phieu-chuyen-vien/${encodeURIComponent(chuyenVienId)}`;
}

function buildPrintPrescriptionUrl(patientId, soPhieu, apiOrigin = HIS_API_ORIGIN) {
  return `${apiOrigin}/api/his/v1/nb-dv-thuoc/don-thuoc?nbDotDieuTriId=${encodeURIComponent(patientId)}&dsDonThuocId=${encodeURIComponent(soPhieu)}&maPhieuIn=${encodeURIComponent(PRESCRIPTION_FORM_CODE)}&maViTri=00101`;
}

function buildTrinhKyUrl(apiOrigin = HIS_API_ORIGIN) {
  return `${apiOrigin}/api/his/v1/nv-lich-su-ky/trinh-ky`;
}

function buildFormRenderUrl(spec, { patientId, soPhieu, chuyenVienId, apiOrigin }) {
  switch (spec.formCode) {
    case DISCHARGE_CERT_FORM_CODE:
      return buildPrintDischargeCertUrl(patientId, apiOrigin);
    case SURGERY_CERT_FORM_CODE:
      return buildPrintSurgeryCertUrl(patientId, soPhieu, apiOrigin);
    case APPOINTMENT_FORM_CODE:
      return buildPrintAppointmentUrl(patientId, apiOrigin);
    case REFERRAL_FORM_CODE:
      return buildPrintReferralUrl(chuyenVienId, apiOrigin);
    case PRESCRIPTION_FORM_CODE:
      return buildPrintPrescriptionUrl(patientId, soPhieu, apiOrigin);
    default:
      throw new Error(`Unsupported 4-form code: ${spec.formCode}`);
  }
}

function pickFirstError(responses) {
  const authError = responses.find((res) => !res.ok && AUTH_ERROR_CODES.has(res.code));
  if (authError) {
    return authError;
  }
  return responses.find((res) => !res.ok) ?? null;
}

async function fetchFourFormContext({
  fetchImpl,
  storage,
  bearerToken,
  patientId,
  apiOrigin,
  timeoutMs,
  mode = DISCHARGE_MODES.CHUYEN_TUYEN,
  includeChuyenVien = true,
  includeNoiTru = true,
}) {
  const noiTruPromise = includeNoiTru
    ? requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: buildNoiTruUrl(patientId, apiOrigin),
        method: "GET",
        timeoutMs,
        errorLabel: "Lỗi tải thông tin bệnh nhân nội trú",
      })
    : Promise.resolve(null);
  const phieuInPromise = requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: buildPhieuInUrl(patientId, apiOrigin),
    method: "GET",
    timeoutMs,
    errorLabel: "Lỗi tải danh sách phiếu in",
  });
  const chuyenVienPromise = includeChuyenVien
    ? requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: buildChuyenVienListUrl(patientId, apiOrigin),
        method: "GET",
        timeoutMs,
        errorLabel: "Lỗi kiểm tra danh sách giấy chuyển tuyến",
      })
    : Promise.resolve(null);

  const [noiTruRes, chuyenVienRes, phieuInRes] = await Promise.all([
    noiTruPromise,
    chuyenVienPromise,
    phieuInPromise,
  ]);

  const errorRes = pickFirstError([noiTruRes, chuyenVienRes, phieuInRes].filter(Boolean));
  if (errorRes) {
    return { ok: false, error: errorRes };
  }

  const patientAddress = noiTruRes ? extractPatientAddress(noiTruRes.data) : null;
  const { patientName, maHoSo } = noiTruRes
    ? extractPatientMetadata(noiTruRes.data)
    : { patientName: null, maHoSo: null };
  const status = extractFourFormStatuses({
    phieuInPayload: phieuInRes.json,
    referralList: chuyenVienRes ? chuyenVienRes.data : null,
    mode,
  });

  return {
    ok: true,
    patientAddress,
    patientName,
    maHoSo,
    status,
  };
}

function areCompletedFormsVerified(refreshedStatus, completedForms) {
  if (!Array.isArray(completedForms) || completedForms.length === 0) {
    return true;
  }
  const forms = refreshedStatus?.forms;
  if (!isPlainObject(forms)) {
    return false;
  }

  return completedForms.every((entry) => {
    const formState = forms[entry.formCode];
    if (!formState?.exists) {
      return false;
    }
    if (entry.multiItem && entry.soPhieu) {
      if (formState.signed) {
        return true;
      }
      return Array.isArray(formState.signedItems)
        ? formState.signedItems.some(
            (item) => String(item?.soPhieu ?? "").trim() === String(entry.soPhieu)
          )
        : false;
    }
    return Boolean(formState.signed);
  });
}

function applyOptimisticCompletedFallback(fallbackStatus, completedForms, { kcvSigner = null } = {}) {
  if (!fallbackStatus || !Array.isArray(completedForms) || completedForms.length === 0) {
    return fallbackStatus;
  }
  const completedSet = new Set(completedForms.map((item) => item?.formCode).filter(Boolean));
  const nextForms = isPlainObject(fallbackStatus.forms)
    ? Object.fromEntries(
        Object.entries(fallbackStatus.forms).map(([code, state]) => {
          if (!completedSet.has(code) || !isPlainObject(state)) {
            return [code, state];
          }
          return [
            code,
            {
              ...state,
              signed: true,
              ...(code === REFERRAL_FORM_CODE && kcvSigner?.ten
                ? { signerName: kcvSigner.ten }
                : {}),
            },
          ];
        })
      )
    : fallbackStatus.forms;
  const referralCompleted = completedSet.has(REFERRAL_FORM_CODE);
  return {
    ...fallbackStatus,
    forms: nextForms,
    ...(referralCompleted
      ? {
          signed: true,
          signerName: kcvSigner?.ten ?? fallbackStatus.signerName ?? null,
        }
      : {}),
  };
}

async function refreshFourFormStatus({
  fetchImpl,
  storage,
  bearerToken,
  patientId,
  apiOrigin,
  timeoutMs,
  fallbackStatus,
  completedForms,
  kcvSigner = null,
  mode = DISCHARGE_MODES.CHUYEN_TUYEN,
  includeChuyenVien = true,
}) {
  const modeConfig = MODE_PIPELINE_CONFIG[mode] ?? MODE_PIPELINE_CONFIG[DISCHARGE_MODES.CHUYEN_TUYEN];
  try {
    const phieuInPromise = requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: buildPhieuInUrl(patientId, apiOrigin),
      method: "GET",
      timeoutMs,
      errorLabel: modeConfig.refreshErrorLabel,
    });
    const chuyenVienPromise = includeChuyenVien
      ? requestHisApi({
          fetchImpl,
          storage,
          bearerToken,
          apiOrigin,
          url: buildChuyenVienListUrl(patientId, apiOrigin),
          method: "GET",
          timeoutMs,
          errorLabel: "Lỗi kiểm tra lại danh sách giấy chuyển tuyến",
        })
      : null;

    const [phieuInRes, chuyenVienRes] = chuyenVienPromise
      ? await Promise.all([phieuInPromise, chuyenVienPromise])
      : [await phieuInPromise, null];

    if (!phieuInRes.ok) {
      return {
        verified: false,
        status: applyOptimisticCompletedFallback(fallbackStatus, completedForms, { kcvSigner }),
      };
    }

    let referralList = null;
    if (includeChuyenVien) {
      const fallbackReferralList =
        fallbackStatus?.hasExistingReferral && fallbackStatus.chuyenVienId != null
          ? [
              {
                id: fallbackStatus.chuyenVienId,
                soPhieu: fallbackStatus.soPhieu,
                vienChuyenDen: fallbackStatus.hospitalName
                  ? { ten: fallbackStatus.hospitalName }
                  : null,
              },
            ]
          : [];
      referralList = chuyenVienRes?.ok ? chuyenVienRes.data : fallbackReferralList;
    }

    const refreshedStatus = extractFourFormStatuses({
      phieuInPayload: phieuInRes.json,
      referralList,
      mode,
    });

    return {
      verified: areCompletedFormsVerified(refreshedStatus, completedForms),
      status: refreshedStatus,
    };
  } catch {
    return {
      verified: false,
      status: applyOptimisticCompletedFallback(fallbackStatus, completedForms, { kcvSigner }),
    };
  }
}

async function signSingleFormStep({
  spec,
  patientId,
  soPhieu = null,
  chuyenVienId = null,
  nguoiKyId,
  signerDisplay = "",
  fetchImpl,
  storage,
  bearerToken,
  apiOrigin,
  webOrigin,
  timeoutMs,
}) {
  const patientDetailUrl = buildPatientDetailUrl(patientId, webOrigin);
  const renderUrl = buildFormRenderUrl(spec, {
    patientId,
    soPhieu,
    chuyenVienId,
    apiOrigin,
  });

  const targetSuffix = spec.multiItem && soPhieu ? ` (số phiếu ${soPhieu})` : "";
  const printRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: renderUrl,
    method: "GET",
    headers: { uri: patientDetailUrl },
    timeoutMs,
    errorLabel: `Lỗi xuất phiếu in ${spec.formCode}${targetSuffix} (${spec.label})`,
  });
  if (!printRes.ok) {
    return printRes;
  }

  const baoCaoDaInId = extractPrintReportId(printRes.data, spec.responseShape);
  if (baoCaoDaInId === null) {
    return {
      ok: false,
      code: "API_ERROR",
      message:
        spec.multiItem && soPhieu
          ? `Máy chủ HIS không trả về mã bản in (baoCaoDaInId) cho ${spec.formCode} (số phiếu ${soPhieu}).`
          : `Máy chủ HIS không trả về mã bản in (baoCaoDaInId) cho ${spec.formCode} (${spec.label}).`,
    };
  }

  const trinhKyPayload = buildReferralTrinhKyPayload({
    baoCaoDaInId,
    nguoiKyId,
  });

  const defaultPermissionMessage =
    spec.signerGroup === "director_kcv"
      ? `Bác sĩ ${signerDisplay || nguoiKyId} chưa có quyền Ký Chuyển viện (KCV).`
      : `Tài khoản đăng nhập chưa có quyền ký cấp 1 (dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}) cho ${spec.formCode}.`;

  const trinhKyRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: buildTrinhKyUrl(apiOrigin),
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      uri: patientDetailUrl,
    },
    body: JSON.stringify(trinhKyPayload),
    timeoutMs,
    errorLabel: `Lỗi gán ký ${spec.formCode}${targetSuffix} (${spec.label})`,
    defaultPermissionMessage,
  });
  if (!trinhKyRes.ok) {
    return trinhKyRes;
  }

  return {
    ok: true,
    baoCaoDaInId,
    trinhKyId: trinhKyRes.data?.id ?? null,
  };
}

function buildResultData({
  mode,
  patientId,
  patientAddress,
  status,
  completedForms,
  alreadySignedForms,
  skippedMissingForms,
  assignedDirectorSigner,
  loggedInSigner,
}) {
  return {
    mode,
    patientId,
    patientAddress,
    chuyenVienLoaded: mode === DISCHARGE_MODES.CHUYEN_TUYEN,
    ...status,
    completedForms,
    alreadySignedForms,
    skippedMissingForms,
    assignedDirectorSigner,
    loggedInSigner,
  };
}

function formatCompletedSummary(completedForms) {
  return completedForms
    .map((item) => (item.soPhieu ? `${item.formCode} (${item.soPhieu})` : item.formCode))
    .join(", ");
}

function formatFailureMessage({ formCode, soPhieu, reason, completedForms }) {
  const formTarget = soPhieu ? `${formCode} (số phiếu ${soPhieu})` : formCode;
  if (completedForms.length > 0) {
    return `Đã gán ký ${formatCompletedSummary(completedForms)}. Dừng tại ${formTarget}: ${reason}`;
  }
  return `Lỗi tại ${formTarget}: ${reason}`;
}

function buildFourFormSuccessMessage({
  modeConfig,
  status,
  verified,
  completedForms,
  skippedMissingForms,
}) {
  const resolvedConfig =
    modeConfig ?? MODE_PIPELINE_CONFIG[DISCHARGE_MODES.CHUYEN_TUYEN];

  if (status === "already_signed") {
    return resolvedConfig.allSignedMessage;
  }

  if (status === "no_available_forms") {
    return resolvedConfig.noAvailableFormsMessage;
  }

  const skippedSuffix =
    skippedMissingForms.length > 0
      ? ` (Bỏ qua tờ chưa phát sinh: ${skippedMissingForms.join(", ")})`
      : "";

  if (status === "already_signed_available") {
    return `${resolvedConfig.alreadySignedAvailablePrefix}${skippedSuffix}`;
  }

  const completedText = formatCompletedSummary(completedForms);
  if (!completedText) {
    return resolvedConfig.defaultSuccessFallback;
  }
  return verified
    ? `Đã gán ký thành công: ${completedText}.${skippedSuffix}`
    : `Đã gửi yêu cầu gán ký: ${completedText}.${skippedSuffix}`;
}

function buildFailureResponse({
  mode,
  code,
  hisCode,
  failedForm,
  failedSoPhieu = null,
  reason,
  completedForms,
  alreadySignedForms,
  skippedMissingForms,
  patientId,
  patientAddress,
  status,
  assignedDirectorSigner,
  loggedInSigner,
}) {
  return {
    ok: false,
    partial: completedForms.length > 0,
    code: code || "API_ERROR",
    ...(hisCode !== undefined ? { hisCode } : {}),
    failedForm,
    failedSoPhieu,
    completedForms,
    alreadySignedForms,
    skippedMissingForms,
    message: formatFailureMessage({
      formCode: failedForm,
      soPhieu: failedSoPhieu,
      reason,
      completedForms,
    }),
    data: buildResultData({
      mode,
      patientId,
      patientAddress,
      status,
      completedForms,
      alreadySignedForms,
      skippedMissingForms,
      assignedDirectorSigner,
      loggedInSigner,
    }),
  };
}

/**
 * Fetches lightweight patient address from `GET /api/his/v1/nb-dot-dieu-tri/noi-tru/{id}`.
 *
 * @param {string | number} nbDotDieuTriId
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function getPatientAddress(nbDotDieuTriId, deps = {}) {
  const patientId = normalizePatientId(nbDotDieuTriId);
  if (!patientId) {
    return invalidPatientIdResult();
  }

  const {
    fetchImpl = globalThis.fetch,
    storage = chrome?.storage?.session,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    nowMs,
    clockSkewMs,
  } = deps;
  const { apiOrigin } = resolveReferralOrigins(deps);

  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin });
  if (!auth.ok) {
    return auth;
  }

  const noiTruRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken: auth.bearerToken,
    apiOrigin,
    url: buildNoiTruUrl(patientId, apiOrigin),
    method: "GET",
    timeoutMs,
    errorLabel: "Lỗi tải thông tin bệnh nhân nội trú",
  });
  if (!noiTruRes.ok) {
    return noiTruRes;
  }

  return {
    ok: true,
    data: {
      patientId,
      patientAddress: extractPatientAddress(noiTruRes.data),
    },
  };
}

/**
 * Fetches discharge/referral 4-form signing status.
 * Skips `GET /nb-chuyen-vien` in `ra_vien` mode unless `deps.includeChuyenVien === true`.
 *
 * @param {string | number} nbDotDieuTriId
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   storage?: chrome.storage.StorageArea,
 *   timeoutMs?: number,
 *   nowMs?: number,
 *   clockSkewMs?: number,
 *   apiOrigin?: string,
 *   webOrigin?: string,
 *   mode?: string,
 *   includeChuyenVien?: boolean
 * }} [deps]
 * @returns {Promise<object>}
 */
export async function getReferralStatus(nbDotDieuTriId, deps = {}) {
  const patientId = normalizePatientId(nbDotDieuTriId);
  if (!patientId) {
    return invalidPatientIdResult();
  }

  const {
    fetchImpl = globalThis.fetch,
    storage = chrome?.storage?.session,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    nowMs,
    clockSkewMs,
  } = deps;
  const { apiOrigin } = resolveReferralOrigins(deps);
  const mode = normalizeDischargeMode(deps.mode ?? DISCHARGE_MODES.CHUYEN_TUYEN);
  const includeChuyenVien =
    typeof deps.includeChuyenVien === "boolean"
      ? deps.includeChuyenVien
      : mode === DISCHARGE_MODES.CHUYEN_TUYEN;

  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin });
  if (!auth.ok) {
    return auth;
  }

  const context = await fetchFourFormContext({
    fetchImpl,
    storage,
    bearerToken: auth.bearerToken,
    patientId,
    apiOrigin,
    timeoutMs,
    mode,
    includeChuyenVien,
  });
  if (!context.ok) {
    return context.error;
  }

  const localStorage = resolveLocalStorage(deps);
  await reconcileDirectorQueueFromStatus({
    localStorage,
    workflowScope: resolveWorkflowScope(apiOrigin),
    patientId,
    directorTwoForms: context.status?.directorTwoForms,
    patientName: context.patientName,
    maHoSo: context.maHoSo,
    nowMs,
    deps,
  });

  return {
    ok: true,
    data: {
      mode,
      patientId,
      patientAddress: context.patientAddress,
      chuyenVienLoaded: includeChuyenVien,
      ...context.status,
    },
  };
}

async function executeSignFourFormsPipeline(patientId, options, deps) {
  const {
    fetchImpl = globalThis.fetch,
    storage = globalThis.chrome?.storage?.session,
    settingsStorage = globalThis.chrome?.storage?.local,
    runtime = globalThis.chrome?.runtime,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    nowMs,
    clockSkewMs,
  } = deps;
  const localStorage = resolveLocalStorage(deps);
  const { apiOrigin, webOrigin } = resolveReferralOrigins(deps);
  const safeOptions = isPlainObject(options) ? options : {};
  const forwardedPatientName = normalizeOptionalText(safeOptions.patientName);
  const forwardedMaHoSo = normalizeOptionalText(safeOptions.maHoSo);
  const mode = normalizeDischargeMode(safeOptions.mode ?? DISCHARGE_MODES.CHUYEN_TUYEN);
  const modeConfig = MODE_PIPELINE_CONFIG[mode] ?? MODE_PIPELINE_CONFIG[DISCHARGE_MODES.CHUYEN_TUYEN];

  // Step 1: Auth, Mode-Scoped Settings & 4-Form Context
  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin });
  if (!auth.ok) {
    return auth;
  }
  const { bearerToken, signer: jwtSigner } = auth;

  const settingsPromise = modeConfig.requiresSettings
    ? isPlainObject(safeOptions.settings)
      ? Promise.resolve(sanitizeDischargeSettings(safeOptions.settings))
      : loadDischargeSettings({ storage: settingsStorage, runtime })
    : Promise.resolve(null);

  const contextPromise = fetchFourFormContext({
    fetchImpl,
    storage,
    bearerToken,
    patientId,
    apiOrigin,
    timeoutMs,
    mode,
    includeChuyenVien: modeConfig.includeChuyenVienContext,
    includeNoiTru: false,
  });

  const [baseSettings, context] = await Promise.all([settingsPromise, contextPromise]);
  if (!context.ok) {
    return context.error;
  }

  const { patientAddress } = context;
  let currentStatus = context.status;

  if (currentStatus.allFourSigned === true) {
    const enqueuedDirectorL2 = await tryAutoEnqueueDirectorL2({
      patientId,
      directorTwoForms: currentStatus?.directorTwoForms,
      patientName: forwardedPatientName,
      maHoSo: forwardedMaHoSo,
      localStorage,
      apiOrigin,
      webOrigin,
      deps,
    });
    return {
      ok: true,
      status: "already_signed",
      verified: true,
      data: {
        ...buildResultData({
          mode,
          patientId,
          patientAddress,
          status: currentStatus,
          completedForms: [],
          alreadySignedForms: modeConfig.specs.map((spec) => spec.formCode),
          skippedMissingForms: [],
          assignedDirectorSigner: null,
          loggedInSigner: jwtSigner,
        }),
        enqueuedDirectorL2,
      },
      message: buildFourFormSuccessMessage({
        modeConfig,
        status: "already_signed",
        verified: true,
        completedForms: [],
        skippedMissingForms: [],
      }),
    };
  }

  // Step 2: Partition Group 1 (JWT signerGroup) & Pre-flight dsQuyenKyId=3
  const completedForms = [];
  const alreadySignedForms = [];
  const skippedMissingForms = [];
  const group1Tasks = [];

  const failWithRefresh = async ({
    code,
    hisCode,
    failedForm,
    failedSoPhieu = null,
    reason,
    assignedDirectorSigner = null,
    refreshMode = "if_completed",
  }) => {
    const shouldRefresh =
      !AUTH_ERROR_CODES.has(code) &&
      (refreshMode === "always" || (refreshMode === "if_completed" && completedForms.length > 0));
    const refreshed = shouldRefresh
      ? await refreshFourFormStatus({
          fetchImpl,
          storage,
          bearerToken,
          patientId,
          apiOrigin,
          timeoutMs,
          fallbackStatus: currentStatus,
          completedForms,
          mode,
          includeChuyenVien: modeConfig.includeChuyenVienContext,
        })
      : { status: currentStatus };

    const enqueuedDirectorL2 =
      completedForms.length > 0 && !AUTH_ERROR_CODES.has(code)
        ? await tryAutoEnqueueDirectorL2({
            patientId,
            directorTwoForms: refreshed.status?.directorTwoForms,
            patientName: forwardedPatientName,
            maHoSo: forwardedMaHoSo,
            localStorage,
            apiOrigin,
            webOrigin,
            deps,
          })
        : false;

    const failureRes = buildFailureResponse({
      mode,
      code,
      hisCode,
      failedForm,
      failedSoPhieu,
      reason,
      completedForms,
      alreadySignedForms,
      skippedMissingForms,
      patientId,
      patientAddress,
      status: refreshed.status,
      assignedDirectorSigner,
      loggedInSigner: jwtSigner,
    });
    return {
      ...failureRes,
      data: {
        ...failureRes.data,
        enqueuedDirectorL2,
      },
    };
  };

  for (const spec of modeConfig.specs) {
    if (spec.signerGroup !== "jwt") {
      continue;
    }
    const formState = currentStatus.forms?.[spec.formCode];
    if (!formState?.exists) {
      skippedMissingForms.push(spec.formCode);
      continue;
    }
    if (formState.signed) {
      alreadySignedForms.push(spec.formCode);
      continue;
    }

    if (spec.multiItem) {
      const unsignedItems = Array.isArray(formState.unsignedItems)
        ? formState.unsignedItems
        : [];
      for (const item of unsignedItems) {
        const soPhieu =
          item?.soPhieu != null ? normalizeOptionalText(String(item.soPhieu)) : null;
        group1Tasks.push({ spec, soPhieu });
      }
    } else {
      group1Tasks.push({ spec, soPhieu: null });
    }
  }

  let verifiedLoginSigner = null;
  if (group1Tasks.length > 0) {
    const firstUnsignedGroup1Code = group1Tasks[0].spec.formCode;
    const permRes = await fetchPermissionCatalogWithCache({
      permissionId: LOGIN_SIGN_PERMISSION_ID,
      errorLabel: `Lỗi kiểm tra danh sách bác sĩ có quyền ký cấp 1 (dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID})`,
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      timeoutMs,
      nowMs,
    });
    if (!permRes.ok) {
      return failWithRefresh({
        code: permRes.code,
        hisCode: permRes.hisCode,
        failedForm: firstUnsignedGroup1Code,
        reason: permRes.message,
        refreshMode: "never",
      });
    }

    const loginLookup = resolveLoggedInSignerFromPermissionCatalog(permRes.data, jwtSigner);
    if (!loginLookup.ok) {
      return failWithRefresh({
        code: loginLookup.code,
        failedForm: firstUnsignedGroup1Code,
        reason: loginLookup.message,
        refreshMode: "never",
      });
    }
    verifiedLoginSigner = loginLookup.signer;
  }

  // Sequential Group 1 execution
  for (const task of group1Tasks) {
    const { spec, soPhieu } = task;
    if (spec.multiItem && !soPhieu) {
      return failWithRefresh({
        code: "API_ERROR",
        failedForm: spec.formCode,
        reason: `Thiếu mã số phiếu (soPhieu) cho ${spec.formCode} (${spec.label}).`,
        refreshMode: "always",
      });
    }

    const stepRes = await signSingleFormStep({
      spec,
      patientId,
      soPhieu,
      nguoiKyId: verifiedLoginSigner.id,
      signerDisplay: verifiedLoginSigner.display || verifiedLoginSigner.ma,
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      webOrigin,
      timeoutMs,
    });

    if (!stepRes.ok) {
      return failWithRefresh({
        code: stepRes.code,
        hisCode: stepRes.hisCode,
        failedForm: spec.formCode,
        failedSoPhieu: spec.multiItem ? soPhieu : null,
        reason: stepRes.message,
        refreshMode: "always",
      });
    }

    completedForms.push({
      formCode: spec.formCode,
      label: spec.label,
      multiItem: Boolean(spec.multiItem),
      soPhieu: spec.multiItem ? soPhieu : null,
      baoCaoDaInId: stepRes.baoCaoDaInId,
      trinhKyId: stepRes.trinhKyId,
      nguoiKyId: verifiedLoginSigner.id,
    });
  }

  // Step 3: Group 2 — P054 (CHUYEN_TUYEN only; Option A: dsQuyenKyId=2202 checked ONLY immediately before P054)
  let kcvSigner = null;
  if (mode === DISCHARGE_MODES.CHUYEN_TUYEN) {
    const p054Spec = modeConfig.specs.find((spec) => spec.formCode === REFERRAL_FORM_CODE);
    const p054State = currentStatus.forms?.[REFERRAL_FORM_CODE];

    if (p054State?.exists && p054State?.signed) {
      alreadySignedForms.push(REFERRAL_FORM_CODE);
    } else if (!currentStatus.hasExistingReferral || currentStatus.chuyenVienId == null) {
      return failWithRefresh({
        code: "REFERRAL_NOT_CREATED",
        failedForm: REFERRAL_FORM_CODE,
        reason:
          "Chưa tạo Giấy chuyển tuyến (P054) trên HIS nên chưa gán ký được P054. Vui lòng tạo Giấy chuyển tuyến trên HIS rồi bấm lại.",
      });
    } else {
      const kcvRes = await fetchPermissionCatalogWithCache({
        permissionId: REFERRAL_SIGN_PERMISSION_ID,
        errorLabel: "Lỗi kiểm tra danh sách bác sĩ có quyền ký chuyển tuyến (KCV)",
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        timeoutMs,
        nowMs,
      });

      if (!kcvRes.ok) {
        return failWithRefresh({
          code: kcvRes.code,
          hisCode: kcvRes.hisCode,
          failedForm: REFERRAL_FORM_CODE,
          reason: kcvRes.message,
        });
      }

      const kcvLookup = resolveReferralSignerFromCatalog(kcvRes.data, baseSettings);
      if (!kcvLookup.ok) {
        return failWithRefresh({
          code: kcvLookup.code,
          failedForm: REFERRAL_FORM_CODE,
          reason: kcvLookup.message,
        });
      }

      kcvSigner = kcvLookup.signer;

      const p054StepRes = await signSingleFormStep({
        spec: p054Spec,
        patientId,
        chuyenVienId: currentStatus.chuyenVienId,
        nguoiKyId: kcvSigner.id,
        signerDisplay: kcvSigner.display || kcvSigner.ma,
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        webOrigin,
        timeoutMs,
      });

      if (!p054StepRes.ok) {
        return failWithRefresh({
          code: p054StepRes.code,
          hisCode: p054StepRes.hisCode,
          failedForm: REFERRAL_FORM_CODE,
          reason: p054StepRes.message,
          assignedDirectorSigner: kcvSigner,
          refreshMode: "always",
        });
      }

      completedForms.push({
        formCode: REFERRAL_FORM_CODE,
        label: p054Spec.label,
        multiItem: Boolean(p054Spec.multiItem),
        soPhieu: currentStatus.soPhieu ?? null,
        baoCaoDaInId: p054StepRes.baoCaoDaInId,
        trinhKyId: p054StepRes.trinhKyId,
        nguoiKyId: kcvSigner.id,
      });
    }
  }

  // Step 4: Final Post-Check & Return
  if (completedForms.length === 0 && alreadySignedForms.length === 0) {
    return {
      ok: true,
      status: "no_available_forms",
      verified: true,
      data: buildResultData({
        mode,
        patientId,
        patientAddress,
        status: currentStatus,
        completedForms,
        alreadySignedForms,
        skippedMissingForms,
        assignedDirectorSigner: null,
        loggedInSigner: jwtSigner,
      }),
      message: buildFourFormSuccessMessage({
        modeConfig,
        status: "no_available_forms",
        verified: true,
        completedForms,
        skippedMissingForms,
      }),
    };
  }

  if (completedForms.length === 0) {
    const enqueuedDirectorL2 = await tryAutoEnqueueDirectorL2({
      patientId,
      directorTwoForms: currentStatus?.directorTwoForms,
      patientName: forwardedPatientName,
      maHoSo: forwardedMaHoSo,
      localStorage,
      apiOrigin,
      webOrigin,
      deps,
    });
    return {
      ok: true,
      status: "already_signed_available",
      verified: true,
      data: {
        ...buildResultData({
          mode,
          patientId,
          patientAddress,
          status: currentStatus,
          completedForms,
          alreadySignedForms,
          skippedMissingForms,
          assignedDirectorSigner: null,
          loggedInSigner: jwtSigner,
        }),
        enqueuedDirectorL2,
      },
      message: buildFourFormSuccessMessage({
        modeConfig,
        status: "already_signed_available",
        verified: true,
        completedForms,
        skippedMissingForms,
      }),
    };
  }

  const refreshed = await refreshFourFormStatus({
    fetchImpl,
    storage,
    bearerToken,
    patientId,
    apiOrigin,
    timeoutMs,
    fallbackStatus: currentStatus,
    completedForms,
    kcvSigner,
    mode,
    includeChuyenVien: modeConfig.includeChuyenVienContext,
  });

  const finalStatus = skippedMissingForms.length > 0 ? "signed_available" : "signed_all";
  const enqueuedDirectorL2 = await tryAutoEnqueueDirectorL2({
    patientId,
    directorTwoForms: refreshed.status?.directorTwoForms,
    patientName: forwardedPatientName,
    maHoSo: forwardedMaHoSo,
    localStorage,
    apiOrigin,
    webOrigin,
    deps,
  });

  return {
    ok: true,
    status: finalStatus,
    verified: refreshed.verified,
    data: {
      ...buildResultData({
        mode,
        patientId,
        patientAddress,
        status: refreshed.status,
        completedForms,
        alreadySignedForms,
        skippedMissingForms,
        assignedDirectorSigner: kcvSigner,
        loggedInSigner: jwtSigner,
      }),
      enqueuedDirectorL2,
    },
    message: buildFourFormSuccessMessage({
      modeConfig,
      status: finalStatus,
      verified: refreshed.verified,
      completedForms,
      skippedMissingForms,
    }),
  };
}

function runWithFourFormLock(nbDotDieuTriId, options = {}, deps = {}) {
  const patientId = normalizePatientId(nbDotDieuTriId);
  if (!patientId) {
    return Promise.resolve(invalidPatientIdResult());
  }

  const { apiOrigin } = resolveReferralOrigins(deps);
  const lockKey = apiOrigin === HIS_API_ORIGIN ? patientId : `${apiOrigin}::${patientId}`;
  const lockMap = deps.inFlightMap instanceof Map ? deps.inFlightMap : defaultInFlightMap;
  if (lockMap.has(lockKey)) {
    return lockMap.get(lockKey);
  }

  const executionPromise = (async () => {
    await Promise.resolve();
    try {
      return await executeSignFourFormsPipeline(patientId, options, deps);
    } finally {
      if (lockMap.get(lockKey) === executionPromise) {
        lockMap.delete(lockKey);
      }
    }
  })();

  lockMap.set(lockKey, executionPromise);
  return executionPromise;
}

/**
 * Executes the sequential, fail-fast, dual-origin 4-form referral signing pipeline
 * (`P036` -> all unsigned `P060` -> `P1324` -> `P054`) with Option A permission checks
 * (`dsQuyenKyId=3` before Group 1; `dsQuyenKyId=2202` immediately before `P054`)
 * and per-(origin, patient) in-flight promise deduplication.
 *
 * @param {string | number} nbDotDieuTriId
 * @param {{ settings?: object }} [options]
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   storage?: chrome.storage.StorageArea,
 *   settingsStorage?: chrome.storage.StorageArea,
 *   runtime?: typeof chrome.runtime,
 *   timeoutMs?: number,
 *   nowMs?: number,
 *   clockSkewMs?: number,
 *   apiOrigin?: string,
 *   webOrigin?: string,
 *   inFlightMap?: Map<string, Promise<object>>
 * }} [deps]
 * @returns {Promise<object>}
 */
export function signReferralFourForms(nbDotDieuTriId, options = {}, deps = {}) {
  const safeOptions = isPlainObject(options) ? options : {};
  return runWithFourFormLock(
    nbDotDieuTriId,
    { ...safeOptions, mode: DISCHARGE_MODES.CHUYEN_TUYEN },
    deps
  );
}

/**
 * Executes the sequential, fail-fast, dual-origin 4-form discharge signing pipeline
 * (`P036` -> all unsigned `P060` -> `P1324` -> all unsigned `P025`) using `dsQuyenKyId=3`
 * and the logged-in JWT `nhanVienId`, skipping missing forms gracefully (`skippedMissingForms`),
 * and sharing per-(origin, patient) in-flight promise deduplication.
 *
 * @param {string | number} nbDotDieuTriId
 * @param {{ settings?: object }} [options]
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   storage?: chrome.storage.StorageArea,
 *   timeoutMs?: number,
 *   nowMs?: number,
 *   clockSkewMs?: number,
 *   apiOrigin?: string,
 *   webOrigin?: string,
 *   inFlightMap?: Map<string, Promise<object>>
 * }} [deps]
 * @returns {Promise<object>}
 */
export function signDischargeFourForms(nbDotDieuTriId, options = {}, deps = {}) {
  const safeOptions = isPlainObject(options) ? options : {};
  return runWithFourFormLock(
    nbDotDieuTriId,
    { ...safeOptions, mode: DISCHARGE_MODES.RA_VIEN },
    deps
  );
}

/**
 * Backwards-compatible alias delegating `CREATE_AND_SIGN_REFERRAL` to `signReferralFourForms`.
 *
 * @param {string | number} nbDotDieuTriId
 * @param {object} [options]
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export function createAndSignReferral(nbDotDieuTriId, options = {}, deps = {}) {
  return signReferralFourForms(nbDotDieuTriId, options, deps);
}

function formatDirectorItemTarget(item) {
  return item?.formCode === SURGERY_CERT_FORM_CODE && item?.soPhieu
    ? `${item.formCode} (${item.soPhieu})`
    : item?.formCode || "";
}

function findMatchingDirectorItem(items, target) {
  if (!Array.isArray(items) || !target) {
    return null;
  }
  return (
    items.find((candidate) => {
      if (!candidate || candidate.formCode !== target.formCode) {
        return false;
      }
      if (target.soPhieu && candidate.soPhieu) {
        return String(candidate.soPhieu) === String(target.soPhieu);
      }
      if (target.lichSuKyId != null && candidate.lichSuKyId != null) {
        return Number(candidate.lichSuKyId) === Number(target.lichSuKyId);
      }
      return true;
    }) ?? null
  );
}

function applyOptimisticDirectorTwoFormsFallback(directorTwoForms, completedItems, directorSigner) {
  if (!isPlainObject(directorTwoForms) || !Array.isArray(completedItems) || completedItems.length === 0) {
    return directorTwoForms;
  }

  const nextItems = Array.isArray(directorTwoForms.items)
    ? directorTwoForms.items.map((item) => {
        const matched = findMatchingDirectorItem(completedItems, item);
        if (!matched) {
          return item;
        }
        return {
          ...item,
          level2Assigned: true,
          level2SignerName: directorSigner?.ten ?? item.level2SignerName ?? null,
          level2SignerId: directorSigner?.id ?? item.level2SignerId ?? null,
          blockedReason: null,
        };
      })
    : [];

  const nextForms = isPlainObject(directorTwoForms.forms)
    ? Object.fromEntries(
        Object.entries(directorTwoForms.forms).map(([code, formState]) => {
          if (!isPlainObject(formState)) {
            return [code, formState];
          }
          const formItems = nextItems.filter((item) => item.formCode === code);
          const assignedCount = formItems.filter((item) => item.level2Assigned).length;
          const readyCount = formItems.filter(
            (item) => !item.level2Assigned && item.blockedReason === null
          ).length;
          const blockedCount = formItems.filter(
            (item) => !item.level2Assigned && item.blockedReason !== null
          ).length;
          return [
            code,
            {
              ...formState,
              assignedCount,
              readyCount,
              blockedCount,
              allAssigned: formItems.length > 0 && assignedCount === formItems.length,
              items: formItems,
            },
          ];
        })
      )
    : directorTwoForms.forms;

  const existingCount = nextItems.length;
  const assignedCount = nextItems.filter((item) => item.level2Assigned).length;
  const readyCount = nextItems.filter(
    (item) => !item.level2Assigned && item.blockedReason === null
  ).length;
  const blockedCount = nextItems.filter(
    (item) => !item.level2Assigned && item.blockedReason !== null
  ).length;

  return {
    ...directorTwoForms,
    forms: nextForms,
    items: nextItems,
    existingCount,
    assignedCount,
    readyCount,
    blockedCount,
    allAssigned: existingCount > 0 && assignedCount === existingCount,
  };
}

function buildDirectorSuccessMessage({
  completedItems,
  alreadyAssignedItems,
  directorTwoForms,
  verified,
}) {
  const completedText = completedItems.map(formatDirectorItemTarget).join(", ");
  const missingP060 = !directorTwoForms?.forms?.[SURGERY_CERT_FORM_CODE]?.exists;
  const skippedSuffix = missingP060 ? " (Bỏ qua P060: không có phiếu)" : "";

  if (completedItems.length === 0 && alreadyAssignedItems.length > 0) {
    return `Các phiếu P036, P060 hiện có đã được gán kí thủ trưởng trước đó.${skippedSuffix}`;
  }

  return verified
    ? `Đã gán kí thủ trưởng thành công: ${completedText}.${skippedSuffix}`
    : `Đã gửi yêu cầu gán kí thủ trưởng: ${completedText}.${skippedSuffix}`;
}

function buildDirectorFailureMessage({ completedItems, alreadyAssignedItems, failedItems }) {
  const parts = [];
  if (completedItems.length > 0) {
    parts.push(`Đã gán kí thủ trưởng: ${completedItems.map(formatDirectorItemTarget).join(", ")}`);
  } else if (alreadyAssignedItems.length > 0) {
    parts.push(`Đã gán trước đó: ${alreadyAssignedItems.map(formatDirectorItemTarget).join(", ")}`);
  }
  const failedSummary = failedItems
    .map((entry) => `${formatDirectorItemTarget(entry)}: ${entry.message}`)
    .join("; ");
  parts.push(`Chưa gán được: ${failedSummary}`);
  return parts.join(". ");
}

function buildDirectorBatchItemMessage(directorTwoForms, failedItems) {
  const attemptedFailures = Array.isArray(failedItems)
    ? failedItems.filter((entry) => entry?.attempted === true)
    : [];
  if (attemptedFailures.length > 0) {
    return attemptedFailures[0].message || "Lỗi gán kí thủ trưởng.";
  }

  const parts = [];
  for (const code of DIRECTOR_FORM_ORDER) {
    const form = directorTwoForms?.forms?.[code];
    if (!form || !form.exists) {
      continue;
    }
    const total = Number(form.totalCount ?? (Array.isArray(form.items) ? form.items.length : 0));
    if (total <= 0) {
      continue;
    }
    const assigned = Number(form.assignedCount ?? 0);
    const blocked = Number(form.blockedCount ?? 0);
    if (assigned >= total) {
      parts.push(`${code} ✓`);
    } else if (blocked > 0 && assigned === 0) {
      parts.push(`${code} chờ ký số C1`);
    } else if (blocked > 0) {
      parts.push(`${code} ${assigned}/${total} · chờ C1`);
    } else {
      parts.push(`${code} ${assigned}/${total}`);
    }
  }
  return parts.length > 0 ? parts.join(" · ") : "Chờ gán kí thủ trưởng.";
}

async function assignDirectorFormsForPatient({
  patientId,
  directorTwoForms: initialDirectorTwoForms,
  directorSigner,
  fetchImpl,
  storage,
  bearerToken,
  apiOrigin,
  webOrigin,
  timeoutMs,
}) {
  let directorTwoForms = initialDirectorTwoForms;
  const completedItems = [];
  const alreadyAssignedItems = [];
  const failedItems = [];
  const patientDetailUrl = buildPatientDetailUrl(patientId, webOrigin);

  for (const item of directorTwoForms.items) {
    if (item.level2Assigned === true) {
      alreadyAssignedItems.push({
        formCode: item.formCode,
        label: item.label,
        soPhieu: item.soPhieu,
        lichSuKyId: item.lichSuKyId,
        level2SignerName: item.level2SignerName,
        level2SignerId: item.level2SignerId,
      });
      continue;
    }

    const itemLabel = formatDirectorItemTarget(item);

    // Gate 3B: block upfront unless Level 1 is digitally signed with a positive lichSuKyId
    if (!item.level1DigitallySigned || item.lichSuKyId == null) {
      const blockedCode =
        item.blockedReason ||
        (item.lichSuKyId == null ? "MISSING_LICH_SU_KY_ID" : "LEVEL1_NOT_DIGITALLY_SIGNED");
      const blockedMessage =
        item.lichSuKyId == null
          ? `${itemLabel} chưa có lịch sử ký cấp 1 — cần gán và ký số cấp 1 trước khi gán kí thủ trưởng.`
          : `${itemLabel} chưa ký số cấp 1 — cần ký số cấp 1 trước khi gán kí thủ trưởng.`;

      failedItems.push({
        formCode: item.formCode,
        label: item.label,
        soPhieu: item.soPhieu,
        lichSuKyId: item.lichSuKyId,
        code: blockedCode,
        message: blockedMessage,
        attempted: false,
      });
      continue;
    }

    const trinhKyPayload = buildDirectorLevel2TrinhKyPayload({
      lichSuKyId: item.lichSuKyId,
      nguoiKyId: directorSigner.id,
    });

    const trinhKyRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: buildTrinhKyUrl(apiOrigin),
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        uri: patientDetailUrl,
      },
      body: JSON.stringify(trinhKyPayload),
      timeoutMs,
      errorLabel: `Lỗi gán kí thủ trưởng ${itemLabel} (${item.label})`,
      defaultPermissionMessage: `Bác sĩ ${directorSigner.display || directorSigner.ma} chưa có quyền Ký Chuyển viện (KCV).`,
    });

    if (!trinhKyRes.ok) {
      if (AUTH_ERROR_CODES.has(trinhKyRes.code)) {
        return {
          authStopped: true,
          authError: trinhKyRes,
          verified: false,
          directorTwoForms,
          completedItems,
          alreadyAssignedItems,
          failedItems,
        };
      }
      failedItems.push({
        formCode: item.formCode,
        label: item.label,
        soPhieu: item.soPhieu,
        lichSuKyId: item.lichSuKyId,
        code: trinhKyRes.code || "API_ERROR",
        ...(trinhKyRes.hisCode !== undefined ? { hisCode: trinhKyRes.hisCode } : {}),
        message: trinhKyRes.message,
        attempted: true,
      });
      continue;
    }

    completedItems.push({
      formCode: item.formCode,
      label: item.label,
      soPhieu: item.soPhieu,
      lichSuKyId: item.lichSuKyId,
      nguoiKyId: directorSigner.id,
      trinhKyId: trinhKyRes.data?.id ?? item.lichSuKyId,
    });
  }

  // Post-check phieu-in & timeout reconciliation
  const hasDispatched =
    completedItems.length > 0 || failedItems.some((entry) => entry.attempted === true);
  let verified = !hasDispatched;

  if (hasDispatched) {
    try {
      const postRes = await requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: buildPhieuInUrl(patientId, apiOrigin),
        method: "GET",
        timeoutMs,
        errorLabel: "Lỗi kiểm tra lại trạng thái gán kí thủ trưởng",
      });

      if (!postRes.ok && AUTH_ERROR_CODES.has(postRes.code)) {
        return {
          authStopped: true,
          authError: postRes,
          verified: false,
          directorTwoForms,
          completedItems,
          alreadyAssignedItems,
          failedItems,
        };
      }

      if (postRes.ok) {
        const postDirector = extractFourFormStatuses({
          phieuInPayload: postRes.json,
          mode: DISCHARGE_MODES.RA_VIEN,
        }).directorTwoForms;

        const remainingFailures = [];
        for (const failedEntry of failedItems) {
          if (failedEntry.attempted === true) {
            const matchedPost = findMatchingDirectorItem(postDirector.items, failedEntry);
            if (matchedPost?.level2Assigned) {
              completedItems.push({
                formCode: failedEntry.formCode,
                label: failedEntry.label,
                soPhieu: failedEntry.soPhieu,
                lichSuKyId: failedEntry.lichSuKyId,
                nguoiKyId: directorSigner.id,
                trinhKyId: failedEntry.lichSuKyId,
                reconciled: true,
              });
              continue;
            }
          }
          remainingFailures.push(failedEntry);
        }
        failedItems.length = 0;
        failedItems.push(...remainingFailures);

        verified =
          completedItems.length === 0 ||
          completedItems.every((done) =>
            Boolean(findMatchingDirectorItem(postDirector.items, done)?.level2Assigned)
          );
        directorTwoForms = postDirector;
      } else {
        verified = false;
        directorTwoForms = applyOptimisticDirectorTwoFormsFallback(
          directorTwoForms,
          completedItems,
          directorSigner
        );
      }
    } catch {
      verified = false;
      directorTwoForms = applyOptimisticDirectorTwoFormsFallback(
        directorTwoForms,
        completedItems,
        directorSigner
      );
    }
  }

  return {
    authStopped: false,
    authError: null,
    verified,
    directorTwoForms,
    completedItems,
    alreadyAssignedItems,
    failedItems,
  };
}

async function executeSignDirectorTwoForms(patientId, payload = {}, deps = {}) {
  const {
    fetchImpl = globalThis.fetch,
    storage = globalThis.chrome?.storage?.session,
    settingsStorage = globalThis.chrome?.storage?.local,
    runtime = globalThis.chrome?.runtime,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    nowMs,
    clockSkewMs,
  } = deps;
  const localStorage = resolveLocalStorage(deps);
  const { apiOrigin, webOrigin } = resolveReferralOrigins(deps);
  const workflowScope = resolveWorkflowScope(apiOrigin);
  const safePayload = isPlainObject(payload) ? payload : {};

  // Step 1: Validate auth & JWT signer
  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin });
  if (!auth.ok) {
    return auth;
  }
  const { bearerToken } = auth;

  // Step 2 & 3: Concurrently resolve settings, validate KCV (2202) catalog permission, and fetch phieu-in
  const rawSettings = isPlainObject(safePayload.settings)
    ? safePayload.settings
    : isPlainObject(deps.settings)
      ? deps.settings
      : null;
  const settingsPromise = rawSettings
    ? Promise.resolve(sanitizeDischargeSettings(rawSettings))
    : loadDischargeSettings({ storage: settingsStorage, runtime });

  const kcvPromise = fetchPermissionCatalogWithCache({
    permissionId: DIRECTOR_SIGN_PERMISSION_ID,
    errorLabel: "Lỗi kiểm tra danh sách bác sĩ có quyền gán kí thủ trưởng (KCV)",
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    timeoutMs,
    nowMs,
  });

  const phieuInPromise = requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: buildPhieuInUrl(patientId, apiOrigin),
    method: "GET",
    timeoutMs,
    errorLabel: "Lỗi tải danh sách phiếu in P036, P060",
  });

  const [resolvedSettings, kcvRes, phieuInRes] = await Promise.all([
    settingsPromise,
    kcvPromise,
    phieuInPromise,
  ]);

  const authError = [kcvRes, phieuInRes].find((res) => !res.ok && AUTH_ERROR_CODES.has(res.code));
  if (authError) {
    return authError;
  }

  if (!kcvRes.ok) {
    return kcvRes;
  }

  const directorLookup = resolveReferralSignerFromCatalog(kcvRes.data, resolvedSettings);
  if (!directorLookup.ok) {
    return {
      ok: false,
      code: directorLookup.code,
      message: directorLookup.message,
    };
  }
  const directorSigner = directorLookup.signer;

  if (!phieuInRes.ok) {
    return phieuInRes;
  }

  const fourStatus = extractFourFormStatuses({
    phieuInPayload: phieuInRes.json,
    mode: DISCHARGE_MODES.RA_VIEN,
  });
  let directorTwoForms = fourStatus.directorTwoForms;

  if (directorTwoForms.existingCount === 0) {
    return {
      ok: false,
      code: "NO_DIRECTOR_FORMS",
      message: "Bệnh nhân chưa có Giấy ra viện (P036) hoặc Giấy chứng nhận phẫu thuật (P060).",
    };
  }

  if (directorTwoForms.allAssigned) {
    await reconcileDirectorQueueFromStatus({
      localStorage,
      workflowScope,
      patientId,
      directorTwoForms,
      nowMs,
      deps,
    });
    return {
      ok: true,
      status: "already_signed",
      data: {
        patientId,
        directorTwoForms,
        assignedDirectorSigner: directorSigner,
      },
      message: "Các phiếu P036, P060 hiện có đã được gán kí thủ trưởng trước đó.",
    };
  }

  // Step 4 & 5: Shared per-item Gate 3B assignment + post-check reconciliation
  const assignRes = await assignDirectorFormsForPatient({
    patientId,
    directorTwoForms,
    directorSigner,
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    webOrigin,
    timeoutMs,
  });

  if (assignRes.authStopped) {
    return assignRes.authError;
  }

  directorTwoForms = assignRes.directorTwoForms;
  const { verified, completedItems, alreadyAssignedItems, failedItems } = assignRes;

  await reconcileDirectorQueueFromStatus({
    localStorage,
    workflowScope,
    patientId,
    directorTwoForms,
    nowMs,
    deps,
  });

  if (failedItems.length > 0) {
    const primaryFailure = failedItems[0];
    return {
      ok: false,
      partial: completedItems.length > 0 || alreadyAssignedItems.length > 0,
      code: primaryFailure.code || "API_ERROR",
      ...(primaryFailure.hisCode !== undefined ? { hisCode: primaryFailure.hisCode } : {}),
      message: buildDirectorFailureMessage({
        completedItems,
        alreadyAssignedItems,
        failedItems,
      }),
      data: {
        patientId,
        directorTwoForms,
        completedItems,
        alreadyAssignedItems,
        failedItems,
        assignedDirectorSigner: directorSigner,
      },
    };
  }

  return {
    ok: true,
    status: "assigned",
    verified,
    data: {
      patientId,
      directorTwoForms,
      completedItems,
      alreadyAssignedItems,
      failedItems: [],
      assignedDirectorSigner: directorSigner,
    },
    message: buildDirectorSuccessMessage({
      completedItems,
      alreadyAssignedItems,
      directorTwoForms,
      verified,
    }),
  };
}

/**
 * Executes Level-2 Director signing (`Gán kí thủ trưởng` — `P036` + all `P060` items)
 * using shared `hospitalDirectorCode` (`KCV / 2202`), strict `3B` Level-1 digital signature gating,
 * per-item non-blocking continuation (`4C`), timeout reconciliation, and per-(origin, patient) lock deduplication.
 *
 * @param {string | number} nbDotDieuTriId
 * @param {{ settings?: object }} [payload]
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   storage?: chrome.storage.StorageArea,
 *   settingsStorage?: chrome.storage.StorageArea,
 *   localStorage?: chrome.storage.StorageArea,
 *   runtime?: typeof chrome.runtime,
 *   timeoutMs?: number,
 *   nowMs?: number,
 *   clockSkewMs?: number,
 *   apiOrigin?: string,
 *   webOrigin?: string,
 *   inFlightMap?: Map<string, Promise<object>>,
 *   batchInFlightMap?: Map<string, Promise<object>>
 * }} [deps]
 * @returns {Promise<object>}
 */
export function signDirectorTwoForms(nbDotDieuTriId, payload = {}, deps = {}) {
  const patientId = normalizePatientId(nbDotDieuTriId);
  if (!patientId) {
    return Promise.resolve(invalidPatientIdResult());
  }

  const { apiOrigin } = resolveReferralOrigins(deps);
  const lockKey =
    apiOrigin === HIS_API_ORIGIN
      ? `director::${patientId}`
      : `director::${apiOrigin}::${patientId}`;
  const lockMap = deps.inFlightMap instanceof Map ? deps.inFlightMap : defaultInFlightMap;
  if (lockMap.has(lockKey)) {
    return lockMap.get(lockKey);
  }

  const executionPromise = (async () => {
    await Promise.resolve();
    try {
      return await executeSignDirectorTwoForms(patientId, payload, deps);
    } finally {
      if (lockMap.get(lockKey) === executionPromise) {
        lockMap.delete(lockKey);
      }
    }
  })();

  lockMap.set(lockKey, executionPromise);
  return executionPromise;
}

/**
 * Reads the shared Director Level-2 queue & batch progress snapshot from `chrome.storage.local`,
 * recovering any orphaned `"running"` state left behind by Service Worker termination.
 *
 * @param {object} [input]
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function getDirectorL2QueueState(input = {}, deps = {}) {
  const normalizedInput = normalizeInputObject(input);
  const { apiOrigin } = resolveReferralOrigins({
    apiOrigin: normalizedInput.apiOrigin ?? deps.apiOrigin,
    webOrigin: normalizedInput.webOrigin ?? deps.webOrigin,
  });
  const workflowScope = resolveWorkflowScope(apiOrigin);
  const localStorage = resolveLocalStorage(deps);
  if (!localStorage || typeof localStorage.get !== "function") {
    return {
      ok: false,
      code: "STORAGE_UNAVAILABLE",
      message: "Không truy cập được chrome.storage.local.",
    };
  }

  const inFlightMap =
    deps.inFlightMap instanceof Map ? deps.inFlightMap : defaultDirectorBatchInFlightMap;
  const now = resolveNowMs(deps.nowMs);
  const queueKey = getDirectorL2QueueStorageKey(workflowScope);
  const batchKey = getDirectorL2BatchStateStorageKey(workflowScope);

  return enqueueDirectorQueueMutation(
    workflowScope,
    async () => {
      const stored = await localStorage.get([queueKey, batchKey]);
      let queue = sanitizeDirectorL2Queue(stored?.[queueKey], now);
      let batchState = sanitizeDirectorL2BatchState(stored?.[batchKey]);

      const hasOrphanedRunningRows = queue.some(
        (item) => item.status === DIRECTOR_L2_ITEM_STATUSES.RUNNING
      );
      const needsRecovery =
        !inFlightMap.has(workflowScope) && (batchState.running === true || hasOrphanedRunningRows);

      let recovered = false;
      if (needsRecovery) {
        recovered = true;
        queue = sanitizeDirectorL2Queue(
          queue.map((item) =>
            item.status === DIRECTOR_L2_ITEM_STATUSES.RUNNING
              ? { ...item, status: DIRECTOR_L2_ITEM_STATUSES.PENDING }
              : item
          ),
          now
        );
        batchState = sanitizeDirectorL2BatchState({
          ...batchState,
          running: false,
          currentPatientId: null,
          currentPatientName: null,
          finishedAt: batchState.finishedAt ?? now,
        });
        await safeLocalStorageSet(localStorage, {
          [queueKey]: queue,
          [batchKey]: batchState,
        });
      }

      return {
        ok: true,
        data: {
          apiOrigin,
          sharedScope: workflowScope,
          queue,
          batchState,
          recovered,
        },
      };
    },
    deps
  );
}

/**
 * Adds or updates a patient in the shared Director Level-2 queue.
 * When `deps.skipEnrichment !== true` and metadata (`patientName`/`maHoSo`) is missing,
 * enriches outside the queue mutex via `GET /noi-tru/{id}` with fallback to `GET /nb-dot-dieu-tri/{id}`.
 *
 * @param {object | string | number} [input]
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function addDirectorL2QueueItem(input = {}, deps = {}) {
  const itemInput = normalizeInputObject(input);
  const patientId = normalizePatientId(itemInput.patientId ?? itemInput.nbDotDieuTriId);
  if (!patientId) {
    return invalidPatientIdResult();
  }

  const { apiOrigin } = resolveReferralOrigins({
    apiOrigin: itemInput.apiOrigin ?? deps.apiOrigin,
    webOrigin: itemInput.webOrigin ?? deps.webOrigin,
  });
  const workflowScope = resolveWorkflowScope(apiOrigin);
  const localStorage = resolveLocalStorage(deps);
  if (
    !localStorage ||
    typeof localStorage.get !== "function" ||
    typeof localStorage.set !== "function"
  ) {
    return {
      ok: false,
      code: "STORAGE_UNAVAILABLE",
      message: "Không truy cập được chrome.storage.local.",
    };
  }

  let patientName = normalizeOptionalText(itemInput.patientName);
  let maHoSo = normalizeOptionalText(itemInput.maHoSo);

  if (deps.skipEnrichment !== true && (!patientName || !maHoSo)) {
    const {
      fetchImpl = globalThis.fetch,
      storage = chrome?.storage?.session,
      timeoutMs = DEFAULT_TIMEOUT_MS,
      nowMs,
      clockSkewMs,
    } = deps;
    let bearerToken =
      typeof deps.bearerToken === "string" && deps.bearerToken.trim() !== ""
        ? deps.bearerToken.trim()
        : null;
    if (!bearerToken && storage && typeof storage.get === "function") {
      try {
        const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin });
        if (auth.ok) {
          bearerToken = auth.bearerToken;
        }
      } catch {
        // Non-fatal metadata enrichment.
      }
    }
    if (bearerToken) {
      const enriched = await fetchPatientMetadataOutsideLock({
        patientId,
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        timeoutMs,
      });
      patientName = patientName ?? enriched.patientName;
      maHoSo = maHoSo ?? enriched.maHoSo;
    }
  }

  const now = resolveNowMs(deps.nowMs);
  const queueKey = getDirectorL2QueueStorageKey(workflowScope);
  const candidateItem = {
    patientId,
    maHoSo,
    patientName,
    ...(itemInput.formsSnapshot !== undefined ? { formsSnapshot: itemInput.formsSnapshot } : {}),
    ...(itemInput.status !== undefined ? { status: itemInput.status } : {}),
    ...(Object.hasOwn(itemInput, "lastMessage") ? { lastMessage: itemInput.lastMessage } : {}),
  };

  return enqueueDirectorQueueMutation(
    workflowScope,
    async () => {
      const stored = await localStorage.get(queueKey);
      const nextQueue = upsertDirectorL2Queue(stored?.[queueKey], candidateItem, now);
      const writeRes = await safeLocalStorageSet(localStorage, { [queueKey]: nextQueue });
      if (!writeRes.ok) {
        return writeRes;
      }
      const addedItem = nextQueue.find((entry) => entry.patientId === patientId) ?? null;
      return {
        ok: true,
        data: {
          apiOrigin,
          sharedScope: workflowScope,
          queue: nextQueue,
          addedItem,
        },
      };
    },
    deps
  );
}

/**
 * Removes a single patient from the shared Director Level-2 queue.
 * Blocked with `BATCH_IN_PROGRESS` (checked both before and inside the lock) while a batch is active.
 *
 * @param {object | string | number} [input]
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function removeDirectorL2QueueItemFromStorage(input = {}, deps = {}) {
  const normalizedInput = normalizeInputObject(input);
  const patientId = normalizePatientId(normalizedInput.patientId ?? normalizedInput.nbDotDieuTriId);
  if (!patientId) {
    return invalidPatientIdResult();
  }

  const { apiOrigin } = resolveReferralOrigins({
    apiOrigin: normalizedInput.apiOrigin ?? deps.apiOrigin,
    webOrigin: normalizedInput.webOrigin ?? deps.webOrigin,
  });
  const workflowScope = resolveWorkflowScope(apiOrigin);
  const inFlightMap =
    deps.inFlightMap instanceof Map ? deps.inFlightMap : defaultDirectorBatchInFlightMap;

  if (inFlightMap.has(workflowScope)) {
    return directorBatchInProgressResult();
  }

  const localStorage = resolveLocalStorage(deps);
  if (
    !localStorage ||
    typeof localStorage.get !== "function" ||
    typeof localStorage.set !== "function"
  ) {
    return {
      ok: false,
      code: "STORAGE_UNAVAILABLE",
      message: "Không truy cập được chrome.storage.local.",
    };
  }

  const now = resolveNowMs(deps.nowMs);
  const queueKey = getDirectorL2QueueStorageKey(workflowScope);

  return enqueueDirectorQueueMutation(
    workflowScope,
    async () => {
      if (inFlightMap.has(workflowScope)) {
        return directorBatchInProgressResult();
      }
      const stored = await localStorage.get(queueKey);
      const nextQueue = removeDirectorL2QueueItem(stored?.[queueKey], patientId, now);
      const writeRes = await safeLocalStorageSet(localStorage, { [queueKey]: nextQueue });
      if (!writeRes.ok) {
        return writeRes;
      }
      return {
        ok: true,
        data: {
          apiOrigin,
          sharedScope: workflowScope,
          patientId,
          queue: nextQueue,
        },
      };
    },
    deps
  );
}

/**
 * Clears all queued patients and resets batch state for the shared Director Level-2 queue.
 * Blocked with `BATCH_IN_PROGRESS` (checked both before and inside the lock) while a batch is active.
 *
 * @param {object} [input]
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function clearDirectorL2Queue(input = {}, deps = {}) {
  const normalizedInput = normalizeInputObject(input);
  const { apiOrigin } = resolveReferralOrigins({
    apiOrigin: normalizedInput.apiOrigin ?? deps.apiOrigin,
    webOrigin: normalizedInput.webOrigin ?? deps.webOrigin,
  });
  const workflowScope = resolveWorkflowScope(apiOrigin);
  const inFlightMap =
    deps.inFlightMap instanceof Map ? deps.inFlightMap : defaultDirectorBatchInFlightMap;

  if (inFlightMap.has(workflowScope)) {
    return directorBatchInProgressResult();
  }

  const localStorage = resolveLocalStorage(deps);
  if (!localStorage || typeof localStorage.set !== "function") {
    return {
      ok: false,
      code: "STORAGE_UNAVAILABLE",
      message: "Không truy cập được chrome.storage.local.",
    };
  }

  const queueKey = getDirectorL2QueueStorageKey(workflowScope);
  const batchKey = getDirectorL2BatchStateStorageKey(workflowScope);
  const resetBatchState = sanitizeDirectorL2BatchState(null);

  return enqueueDirectorQueueMutation(
    workflowScope,
    async () => {
      if (inFlightMap.has(workflowScope)) {
        return directorBatchInProgressResult();
      }
      const writeRes = await safeLocalStorageSet(localStorage, {
        [queueKey]: [],
        [batchKey]: resetBatchState,
      });
      if (!writeRes.ok) {
        return writeRes;
      }
      return {
        ok: true,
        data: {
          apiOrigin,
          sharedScope: workflowScope,
          queue: [],
          batchState: resetBatchState,
        },
      };
    },
    deps
  );
}

async function executeRunDirectorL2BatchSign(normalizedInput, deps) {
  const {
    fetchImpl = globalThis.fetch,
    storage = globalThis.chrome?.storage?.session,
    runtime = globalThis.chrome?.runtime,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    nowMs,
    clockSkewMs,
    staggerMs = DIRECTOR_L2_BATCH_STAGGER_MS,
    delayImpl = defaultDelay,
  } = deps;
  const localStorage = resolveLocalStorage(deps);
  const settingsStorage = deps.settingsStorage ?? localStorage;
  const { apiOrigin, webOrigin } = resolveReferralOrigins({
    apiOrigin: normalizedInput.apiOrigin ?? deps.apiOrigin,
    webOrigin: normalizedInput.webOrigin ?? deps.webOrigin,
  });
  const workflowScope = resolveWorkflowScope(apiOrigin);
  const queueKey = getDirectorL2QueueStorageKey(workflowScope);
  const batchKey = getDirectorL2BatchStateStorageKey(workflowScope);

  // Step 1: Validate auth & JWT signer
  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin });
  if (!auth.ok) {
    return auth;
  }
  const { bearerToken } = auth;

  // Step 2: Load settings & read queue inside lock (recovering orphaned "running" state if needed)
  const startNow = resolveNowMs(nowMs);
  const settingsPromise = isPlainObject(normalizedInput.settings)
    ? Promise.resolve(sanitizeDischargeSettings(normalizedInput.settings))
    : loadDischargeSettings({ storage: settingsStorage, runtime });

  const snapshotPromise =
    localStorage && typeof localStorage.get === "function"
      ? enqueueDirectorQueueMutation(
          workflowScope,
          async () => {
            const stored = await localStorage.get([queueKey, batchKey]);
            let queue = sanitizeDirectorL2Queue(stored?.[queueKey], startNow);
            const hasRunningRow = queue.some(
              (item) => item.status === DIRECTOR_L2_ITEM_STATUSES.RUNNING
            );
            if (hasRunningRow) {
              queue = sanitizeDirectorL2Queue(
                queue.map((item) =>
                  item.status === DIRECTOR_L2_ITEM_STATUSES.RUNNING
                    ? { ...item, status: DIRECTOR_L2_ITEM_STATUSES.PENDING }
                    : item
                ),
                startNow
              );
              await safeLocalStorageSet(localStorage, { [queueKey]: queue });
            }
            return queue;
          },
          deps
        )
      : Promise.resolve([]);

  const [settings, snapshot] = await Promise.all([settingsPromise, snapshotPromise]);

  if (snapshot.length === 0) {
    const emptyBatchState = sanitizeDirectorL2BatchState({
      running: false,
      total: 0,
      completed: 0,
      assignedCount: 0,
      alreadySignedCount: 0,
      partialCount: 0,
      waitingL1Count: 0,
      failedCount: 0,
      authStopped: false,
      currentPatientId: null,
      currentPatientName: null,
      lastMessage: "Danh sách chờ gán kí Thủ trưởng đang trống.",
      startedAt: startNow,
      finishedAt: startNow,
    });
    if (localStorage && typeof localStorage.set === "function") {
      await enqueueDirectorQueueMutation(
        workflowScope,
        () => safeLocalStorageSet(localStorage, { [batchKey]: emptyBatchState }),
        deps
      );
    }
    return {
      ok: true,
      status: "empty",
      data: {
        apiOrigin,
        sharedScope: workflowScope,
        processed: 0,
        total: 0,
        assignedCount: 0,
        alreadySignedCount: 0,
        partialCount: 0,
        waitingL1Count: 0,
        failedCount: 0,
        authStopped: false,
        queue: [],
        batchState: emptyBatchState,
        results: [],
      },
      message: "Danh sách chờ gán kí Thủ trưởng đang trống.",
    };
  }

  // Step 3: Fetch KCV (2202) catalog EXACTLY ONCE before the loop & verify hospitalDirectorCode
  const kcvRes = await fetchPermissionCatalogWithCache({
    permissionId: DIRECTOR_SIGN_PERMISSION_ID,
    errorLabel: "Lỗi kiểm tra danh sách bác sĩ có quyền gán kí thủ trưởng (KCV)",
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    timeoutMs,
    nowMs: startNow,
  });
  if (!kcvRes.ok) {
    return {
      ...kcvRes,
      ...(AUTH_ERROR_CODES.has(kcvRes.code) ? { authStopped: true } : {}),
    };
  }

  const directorLookup = resolveReferralSignerFromCatalog(kcvRes.data, settings);
  if (!directorLookup.ok) {
    return {
      ok: false,
      code: directorLookup.code,
      message: directorLookup.message,
    };
  }
  const directorSigner = directorLookup.signer;

  let assignedCount = 0;
  let alreadySignedCount = 0;
  let partialCount = 0;
  let waitingL1Count = 0;
  let failedCount = 0;
  let completed = 0;
  let authStopped = false;
  let authError = null;
  let finalized = false;
  const results = [];

  let batchState = sanitizeDirectorL2BatchState({
    running: true,
    total: snapshot.length,
    completed: 0,
    assignedCount: 0,
    alreadySignedCount: 0,
    partialCount: 0,
    waitingL1Count: 0,
    failedCount: 0,
    authStopped: false,
    currentPatientId: snapshot[0].patientId,
    currentPatientName: snapshot[0].patientName ?? null,
    lastMessage: null,
    startedAt: startNow,
    finishedAt: null,
  });

  try {
    // Step 4: Write ONLY batchState (no upfront row mutation to "running")
    if (localStorage && typeof localStorage.set === "function") {
      await enqueueDirectorQueueMutation(
        workflowScope,
        () => safeLocalStorageSet(localStorage, { [batchKey]: batchState }),
        deps
      );
    }

    // Step 5: Sequential loop over snapshot
    for (let i = 0; i < snapshot.length; i += 1) {
      const item = snapshot[i];
      if (i > 0 && staggerMs > 0) {
        await delayImpl(staggerMs);
      }

      let removeItem = false;
      let nextStatus = item.status;
      let nextMessage = null;
      let nextSnapshot = item.formsSnapshot;
      let itemOutcome = "error";

      const preRes = await requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: buildPhieuInUrl(item.patientId, apiOrigin),
        method: "GET",
        timeoutMs,
        errorLabel: "Lỗi tải danh sách phiếu in P036, P060",
      });

      if (!preRes.ok) {
        if (AUTH_ERROR_CODES.has(preRes.code)) {
          authStopped = true;
          authError = preRes;
          break;
        }
        failedCount += 1;
        nextStatus = DIRECTOR_L2_ITEM_STATUSES.ERROR;
        nextMessage = preRes.message || "Lỗi tải danh sách phiếu in P036, P060.";
        itemOutcome = "error";
      } else {
        const preStatus = extractFourFormStatuses({
          phieuInPayload: preRes.json,
          mode: DISCHARGE_MODES.RA_VIEN,
        });
        const preDirector = preStatus.directorTwoForms;

        if (!preDirector || preDirector.existingCount === 0) {
          failedCount += 1;
          nextStatus = DIRECTOR_L2_ITEM_STATUSES.ERROR;
          nextMessage = "Chưa có phiếu P036/P060 trên HIS";
          itemOutcome = "error";
        } else if (preDirector.allAssigned === true) {
          alreadySignedCount += 1;
          removeItem = true;
          itemOutcome = "already_signed";
          nextMessage = "Đã gán kí Thủ trưởng trước đó.";
        } else {
          const assignRes = await assignDirectorFormsForPatient({
            patientId: item.patientId,
            directorTwoForms: preDirector,
            directorSigner,
            fetchImpl,
            storage,
            bearerToken,
            apiOrigin,
            webOrigin,
            timeoutMs,
          });

          if (assignRes.authStopped) {
            authStopped = true;
            authError = assignRes.authError;
            break;
          }

          const postDirector = assignRes.directorTwoForms;
          if (postDirector?.allAssigned === true) {
            assignedCount += 1;
            removeItem = true;
            itemOutcome = "assigned";
            nextMessage = "Đã gán kí Thủ trưởng thành công.";
          } else {
            const attemptedFailures = assignRes.failedItems.filter(
              (entry) => entry?.attempted === true
            );
            nextSnapshot = buildDirectorFormsSnapshot(postDirector, assignRes.failedItems);
            nextStatus = deriveDirectorQueueItemStatus(nextSnapshot, {
              failedCount: attemptedFailures.length,
            });
            nextMessage = buildDirectorBatchItemMessage(postDirector, assignRes.failedItems);

            if (attemptedFailures.length > 0) {
              failedCount += 1;
              itemOutcome = "error";
            } else if ((postDirector?.assignedCount ?? 0) > 0) {
              partialCount += 1;
              itemOutcome = "partial";
            } else {
              waitingL1Count += 1;
              itemOutcome = "waiting_l1_digital";
            }
          }
        }
      }

      completed += 1;
      results.push({
        patientId: item.patientId,
        outcome: itemOutcome,
        message: nextMessage,
        formsSnapshot: removeItem ? null : nextSnapshot,
      });

      const nextItem = snapshot[i + 1] ?? null;
      const itemNow = resolveNowMs(nowMs);
      batchState = sanitizeDirectorL2BatchState({
        ...batchState,
        running: true,
        total: snapshot.length,
        completed,
        assignedCount,
        alreadySignedCount,
        partialCount,
        waitingL1Count,
        failedCount,
        authStopped: false,
        currentPatientId: nextItem ? nextItem.patientId : null,
        currentPatientName: nextItem ? (nextItem.patientName ?? null) : null,
      });

      if (
        localStorage &&
        typeof localStorage.get === "function" &&
        typeof localStorage.set === "function"
      ) {
        await enqueueDirectorQueueMutation(
          workflowScope,
          async () => {
            const latestStored = await localStorage.get(queueKey);
            const latestQueue = sanitizeDirectorL2Queue(latestStored?.[queueKey], itemNow);
            const updatedQueue = removeItem
              ? removeDirectorL2QueueItem(latestQueue, item.patientId, itemNow)
              : upsertDirectorL2Queue(
                  latestQueue,
                  {
                    patientId: item.patientId,
                    maHoSo: item.maHoSo,
                    patientName: item.patientName,
                    formsSnapshot: nextSnapshot,
                    status: nextStatus,
                    lastMessage: nextMessage,
                  },
                  itemNow
                );
            await safeLocalStorageSet(localStorage, {
              [queueKey]: updatedQueue,
              [batchKey]: batchState,
            });
          },
          deps
        );
      }
    }

    // Step 6: Finalize batch state
    const finishNow = resolveNowMs(nowMs);
    const summaryText = authStopped
      ? `Đã dừng do hết phiên đăng nhập HIS (${completed}/${snapshot.length}) — các bệnh nhân còn lại vẫn được giữ trong DS.`
      : `Hoàn tất: ${assignedCount} đã gán · ${alreadySignedCount} ký sẵn · ${partialCount} còn 1 phần · ${waitingL1Count} chờ C1 · ${failedCount} lỗi`;

    const finalBatchState = sanitizeDirectorL2BatchState({
      ...batchState,
      running: false,
      completed,
      assignedCount,
      alreadySignedCount,
      partialCount,
      waitingL1Count,
      failedCount,
      authStopped,
      currentPatientId: null,
      currentPatientName: null,
      lastMessage: summaryText,
      finishedAt: finishNow,
    });

    let finalQueue = snapshot;
    if (
      localStorage &&
      typeof localStorage.get === "function" &&
      typeof localStorage.set === "function"
    ) {
      finalQueue = await enqueueDirectorQueueMutation(
        workflowScope,
        async () => {
          const latestStored = await localStorage.get(queueKey);
          let latestQueue = sanitizeDirectorL2Queue(latestStored?.[queueKey], finishNow);
          if (authStopped) {
            latestQueue = sanitizeDirectorL2Queue(
              latestQueue.map((entry) =>
                entry.status === DIRECTOR_L2_ITEM_STATUSES.RUNNING
                  ? { ...entry, status: DIRECTOR_L2_ITEM_STATUSES.PENDING }
                  : entry
              ),
              finishNow
            );
            await safeLocalStorageSet(localStorage, {
              [queueKey]: latestQueue,
              [batchKey]: finalBatchState,
            });
          } else {
            await safeLocalStorageSet(localStorage, {
              [batchKey]: finalBatchState,
            });
          }
          return latestQueue;
        },
        deps
      );
    }
    finalized = true;

    if (authStopped) {
      return {
        ok: false,
        code: authError?.code || "UNAUTHORIZED",
        authStopped: true,
        message: authError?.message || summaryText,
        data: {
          apiOrigin,
          sharedScope: workflowScope,
          processed: completed,
          total: snapshot.length,
          assignedCount,
          alreadySignedCount,
          partialCount,
          waitingL1Count,
          failedCount,
          authStopped: true,
          queue: finalQueue,
          batchState: finalBatchState,
          results,
        },
      };
    }

    return {
      ok: true,
      status:
        failedCount > 0 || partialCount > 0 || waitingL1Count > 0 ? "partial" : "completed",
      message: summaryText,
      data: {
        apiOrigin,
        sharedScope: workflowScope,
        processed: completed,
        total: snapshot.length,
        assignedCount,
        alreadySignedCount,
        partialCount,
        waitingL1Count,
        failedCount,
        authStopped: false,
        queue: finalQueue,
        batchState: finalBatchState,
        results,
      },
    };
  } finally {
    if (
      !finalized &&
      localStorage &&
      typeof localStorage.get === "function" &&
      typeof localStorage.set === "function"
    ) {
      try {
        const abortNow = resolveNowMs(nowMs);
        await enqueueDirectorQueueMutation(
          workflowScope,
          async () => {
            const latestStored = await localStorage.get(queueKey);
            const recoveredQueue = sanitizeDirectorL2Queue(
              sanitizeDirectorL2Queue(latestStored?.[queueKey], abortNow).map((entry) =>
                entry.status === DIRECTOR_L2_ITEM_STATUSES.RUNNING
                  ? { ...entry, status: DIRECTOR_L2_ITEM_STATUSES.PENDING }
                  : entry
              ),
              abortNow
            );
            const abortedBatchState = sanitizeDirectorL2BatchState({
              ...batchState,
              running: false,
              currentPatientId: null,
              currentPatientName: null,
              lastMessage: "Quá trình gán kí Thủ trưởng bị gián đoạn ngoài dự kiến.",
              finishedAt: abortNow,
            });
            await safeLocalStorageSet(localStorage, {
              [queueKey]: recoveredQueue,
              [batchKey]: abortedBatchState,
            });
          },
          deps
        );
      } catch {
        // Best-effort cleanup so batchState.running never stays stuck.
      }
    }
  }
}

/**
 * Runs sequential Director Level-2 (`P036, P060`) batch signing across all queued patients
 * for `workflowScope` (using the active tab's `apiOrigin` & isolated `bearerToken`) with a
 * single upfront `KCV (2202)` catalog fetch, Gate 3B checks, partial per-form retention,
 * timeout reconciliation, `<= 1` storage write per patient, and `try/finally` recovery.
 *
 * @param {object} [input]
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export function runDirectorL2BatchSign(input = {}, deps = {}) {
  const normalizedInput = normalizeInputObject(input);
  const { apiOrigin } = resolveReferralOrigins({
    apiOrigin: normalizedInput.apiOrigin ?? deps.apiOrigin,
    webOrigin: normalizedInput.webOrigin ?? deps.webOrigin,
  });
  const workflowScope = resolveWorkflowScope(apiOrigin);
  const lockMap =
    deps.inFlightMap instanceof Map ? deps.inFlightMap : defaultDirectorBatchInFlightMap;

  if (lockMap.has(workflowScope)) {
    return lockMap.get(workflowScope);
  }

  const executionPromise = (async () => {
    await Promise.resolve();
    try {
      return await executeRunDirectorL2BatchSign(normalizedInput, deps);
    } finally {
      if (lockMap.get(workflowScope) === executionPromise) {
        lockMap.delete(workflowScope);
      }
    }
  })();

  lockMap.set(workflowScope, executionPromise);
  return executionPromise;
}
