import {
  EXTRACT_LEVEL2_PERMISSION_ID,
  EXTRACT_PHIEU_IN_QUERY,
  EXTRACT_REPORT_CODE,
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  P205_L2_BATCH_STAGGER_MS,
  P205_L2_ITEM_STATUSES,
} from "../shared/constants.js";
import { isPlainObject } from "../shared/cover-sheet-domain.js";
import { loadDischargeSettings, sanitizeDischargeSettings } from "../shared/discharge-settings.js";
import {
  buildConsultationAutofillPayload,
  buildExtractLevel2TrinhKyPayload,
  buildExtractTrinhKyPayload,
  extractBaoCaoDaInIdFromTrichBienBan,
  extractConsultationChair,
  extractExtractMinutesSignStatus,
  extractPatientDemographics,
  extractPatientDepartment,
  getP205L2BatchStateStorageKey,
  getP205L2QueueStorageKey,
  removeP205L2QueueItem,
  resolveConsultationDepartment,
  resolveConsultationStaff,
  resolveP205Level2Signer,
  sanitizeP205L2BatchState,
  sanitizeP205L2Queue,
  selectExtractMinutesForm,
  sortConsultationsLatestFirst,
  upsertP205L2Queue,
} from "../shared/consultation-domain.js";
import { resolveHisOriginContext } from "../shared/url-parser.js";
import {
  fetchPermissionCatalogWithCache,
  readValidatedSigner,
  requestHisApi,
} from "./cover-sheet-service.js";
import { fetchStaffDirectory } from "./his-api-service.js";

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_CONSULTATIONS_TO_SCAN = 5;
const AUTH_ERROR_CODES = new Set(["UNAUTHORIZED", "NO_TOKEN", "INVALID_TOKEN"]);
const defaultInFlightMap = new Map();
const defaultBatchInFlightMap = new Map();
const queueMutexMap = new Map();

function normalizePositiveId(rawValue) {
  const trimmed = String(rawValue ?? "").trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? trimmed : null;
}

function invalidConsultationIdResult() {
  return {
    ok: false,
    code: "INVALID_CONSULTATION_ID",
    message: "Mã biên bản hội chẩn không hợp lệ.",
  };
}

function invalidPatientIdResult() {
  return {
    ok: false,
    code: "INVALID_PATIENT_ID",
    message: "Mã đợt điều trị không hợp lệ.",
  };
}

function normalizeOptionalText(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed !== "" ? trimmed : null;
}

function resolveNowMs(nowMs) {
  return typeof nowMs === "number" && Number.isFinite(nowMs) && nowMs >= 0 ? nowMs : Date.now();
}

function defaultDelay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveLocalStorage(deps = {}) {
  return deps.localStorage ?? chrome?.storage?.local ?? null;
}

async function safeLocalStorageSet(localStorage, items) {
  if (!localStorage || typeof localStorage.set !== "function") {
    return {
      ok: false,
      code: "STORAGE_UNAVAILABLE",
      message: "Không truy cập được chrome.storage.local.",
    };
  }
  try {
    await localStorage.set(items);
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

function runInOriginPromiseMutex(originKey, task) {
  const previous = queueMutexMap.get(originKey) ?? Promise.resolve();
  const execution = previous.catch(() => {}).then(() => task());
  const tail = execution.catch(() => {});
  queueMutexMap.set(originKey, tail);
  tail.finally(() => {
    if (queueMutexMap.get(originKey) === tail) {
      queueMutexMap.delete(originKey);
    }
  });
  return execution;
}

/**
 * Serializes short `localStorage.get -> transform -> localStorage.set` mutations per `apiOrigin`
 * using Web Locks (`navigator.locks.request`) when available with an in-module Promise mutex chain.
 * Never hold across network `fetch()` calls and never nest for the same `apiOrigin`.
 */
function enqueueP205QueueMutation(apiOrigin, fn, deps = {}) {
  const originKey = apiOrigin || HIS_API_ORIGIN;
  const lockName = `his-p205-l2-queue::${originKey}`;
  const webLocks = deps.locks !== undefined ? deps.locks : globalThis.navigator?.locks;

  return runInOriginPromiseMutex(originKey, async () => {
    if (typeof webLocks?.request === "function") {
      try {
        return await webLocks.request(lockName, { mode: "exclusive" }, async () => fn());
      } catch (error) {
        if (error?.name === "SecurityError" || error?.name === "NotSupportedError") {
          return await fn();
        }
        throw error;
      }
    }
    return await fn();
  });
}

function resolveConsultationOrigins({ apiOrigin, webOrigin } = {}) {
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

function normalizeInputObject(input) {
  if (isPlainObject(input)) {
    return input;
  }
  if (typeof input === "string" || typeof input === "number") {
    return { nbDotDieuTriId: input };
  }
  return {};
}

function buildConsultationDetailUrl(consultationId, webOrigin = HIS_WEB_ORIGIN) {
  return `${webOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/${encodeURIComponent(consultationId)}`;
}

function buildExtractPhieuInUrl(patientId, consultationId, apiOrigin = HIS_API_ORIGIN) {
  return `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/phieu-in/${encodeURIComponent(patientId)}?${EXTRACT_PHIEU_IN_QUERY}&chiDinhTuDichVuId=${encodeURIComponent(consultationId)}`;
}

async function resolvePatientAndConsultationIds(rawInput, deps) {
  const input = normalizeInputObject(rawInput);
  const directPatientId = normalizePositiveId(input.nbDotDieuTriId ?? input.patientId);
  const consultationId = normalizePositiveId(input.consultationId);

  if (directPatientId) {
    return {
      ok: true,
      patientId: directPatientId,
      consultationId,
    };
  }

  if (!consultationId) {
    return {
      ok: false,
      error: invalidPatientIdResult(),
    };
  }

  const resolved = await resolveConsultationPatientId(consultationId, deps);
  if (!resolved.ok) {
    return {
      ok: false,
      error: resolved,
    };
  }

  return {
    ok: true,
    patientId: resolved.data.patientId,
    consultationId,
  };
}

function hasCompleteDemographicsAndDept(demographics, department) {
  return Boolean(
    demographics?.genderText &&
      demographics?.ageYears !== null &&
      department &&
      (department.name || department.shortName || department.code)
  );
}

/**
 * Maps a consultation record ID (`/bien-ban-hoi-chan/chi-tiet/{id}`) to its patient treatment ID (`nbDotDieuTriId`).
 *
 * @param {string | number} consultationId
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function resolveConsultationPatientId(consultationId, deps = {}) {
  const normalizedId = normalizePositiveId(consultationId);
  if (!normalizedId) {
    return invalidConsultationIdResult();
  }

  const {
    fetchImpl = globalThis.fetch,
    storage = chrome?.storage?.session,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    nowMs,
    clockSkewMs,
  } = deps;
  const { apiOrigin } = resolveConsultationOrigins(deps);

  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin });
  if (!auth.ok) {
    return auth;
  }

  const detailRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken: auth.bearerToken,
    apiOrigin,
    url: `${apiOrigin}/api/his/v1/nb-bien-ban-hoi-chan/${encodeURIComponent(normalizedId)}`,
    method: "GET",
    timeoutMs,
    errorLabel: "Lỗi tải thông tin biên bản hội chẩn",
  });
  if (!detailRes.ok) {
    return detailRes;
  }

  const patientId = normalizePositiveId(detailRes.data?.nbDotDieuTriId);
  if (!patientId) {
    return {
      ok: false,
      code: "NOT_FOUND",
      message: "Không tìm thấy mã đợt điều trị (nbDotDieuTriId) từ Biên bản hội chẩn.",
    };
  }

  return {
    ok: true,
    data: {
      consultationId: normalizedId,
      patientId,
    },
  };
}

/**
 * Fetches patient demographics, inpatient department, settings, and logged-in signer metadata,
 * returning the validated two-phase Consultation (`Hội chẩn thông qua mổ`) autofill payload.
 *
 * @param {object | string | number} input
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function getConsultationContext(input, deps = {}) {
  const {
    fetchImpl = globalThis.fetch,
    storage = chrome?.storage?.session,
    settingsStorage = chrome?.storage?.local,
    runtime = chrome?.runtime,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    nowMs,
    clockSkewMs,
  } = deps;
  const { apiOrigin, webOrigin } = resolveConsultationOrigins(deps);

  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin });
  if (!auth.ok) {
    return auth;
  }
  const { bearerToken, signer } = auth;

  const normalizedInput = normalizeInputObject(input);
  const routeType = normalizeOptionalText(normalizedInput.routeType);
  const resolvedIds = await resolvePatientAndConsultationIds(normalizedInput, {
    fetchImpl,
    storage,
    timeoutMs,
    nowMs,
    clockSkewMs,
    apiOrigin,
    webOrigin,
  });
  if (!resolvedIds.ok) {
    return resolvedIds.error;
  }
  const { patientId, consultationId } = resolvedIds;

  const settingsPromise = isPlainObject(normalizedInput.settings)
    ? Promise.resolve(sanitizeDischargeSettings(normalizedInput.settings))
    : loadDischargeSettings({ storage: settingsStorage, runtime });

  let noiTruData = null;
  let dotDieuTriData = null;
  let settings;

  if (routeType === "clinic_consultation") {
    const [dotDieuTriRes, loadedSettings] = await Promise.all([
      requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/${encodeURIComponent(patientId)}`,
        method: "GET",
        timeoutMs,
        errorLabel: "Lỗi tải thông tin đợt điều trị",
      }),
      settingsPromise,
    ]);
    if (!dotDieuTriRes.ok) {
      return dotDieuTriRes;
    }
    settings = loadedSettings;
    dotDieuTriData = isPlainObject(dotDieuTriRes.data) ? dotDieuTriRes.data : null;
  } else {
    const [noiTruRes, loadedSettings] = await Promise.all([
      requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/noi-tru/${encodeURIComponent(patientId)}`,
        method: "GET",
        timeoutMs,
        errorLabel: "Lỗi tải thông tin bệnh nhân nội trú",
      }),
      settingsPromise,
    ]);
    settings = loadedSettings;

    if (!noiTruRes.ok) {
      if (AUTH_ERROR_CODES.has(noiTruRes.code)) {
        return noiTruRes;
      }
      const fallbackRes = await requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/${encodeURIComponent(patientId)}`,
        method: "GET",
        timeoutMs,
        errorLabel: "Lỗi tải thông tin đợt điều trị",
      });
      if (!fallbackRes.ok) {
        return AUTH_ERROR_CODES.has(fallbackRes.code) ? fallbackRes : noiTruRes;
      }
      dotDieuTriData = isPlainObject(fallbackRes.data) ? fallbackRes.data : null;
    } else {
      noiTruData = noiTruRes.data;
      const initialDemographics = extractPatientDemographics(noiTruData, { nowMs });
      const initialDepartment = extractPatientDepartment(noiTruData);

      if (!hasCompleteDemographicsAndDept(initialDemographics, initialDepartment)) {
        const dotDieuTriRes = await requestHisApi({
          fetchImpl,
          storage,
          bearerToken,
          apiOrigin,
          url: `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/${encodeURIComponent(patientId)}`,
          method: "GET",
          timeoutMs,
          errorLabel: "Lỗi tải thông tin đợt điều trị",
        });
        if (!dotDieuTriRes.ok && AUTH_ERROR_CODES.has(dotDieuTriRes.code)) {
          return dotDieuTriRes;
        }
        if (dotDieuTriRes.ok && isPlainObject(dotDieuTriRes.data)) {
          dotDieuTriData = dotDieuTriRes.data;
        }
      }
    }
  }

  let staffCatalog = deps.staffCatalog ?? null;
  if (!staffCatalog && !String(settings.consultationSecretaryCode ?? "").trim()) {
    const staffRes = await fetchStaffDirectory({
      fetchImpl,
      storage,
      timeoutMs,
      apiOrigin,
      webOrigin,
      nowMs,
    });
    if (!staffRes.ok && AUTH_ERROR_CODES.has(staffRes.code)) {
      return staffRes;
    }
    if (staffRes.ok) {
      staffCatalog = staffRes.data;
    }
  }

  const patientSource = {
    noiTru: isPlainObject(noiTruData) ? noiTruData : null,
    dotDieuTri: isPlainObject(dotDieuTriData) ? dotDieuTriData : null,
  };
  const demographics = extractPatientDemographics(patientSource, { nowMs });
  const department = resolveConsultationDepartment({ patientSource, routeType });
  const staff = resolveConsultationStaff({
    settings,
    jwtSigner: signer,
    staffCatalog,
  });

  const payload = buildConsultationAutofillPayload({
    demographics,
    department,
    staff,
    settings,
    jwtSigner: signer,
    staffCatalog,
    routeType,
    nowMs,
  });

  return {
    ok: true,
    data: {
      patientId,
      consultationId,
      demographics: payload.demographics,
      department: payload.department,
      staff: payload.staff,
      triggers: payload.triggers,
      bodyFields: payload.bodyFields,
      fields: payload.fields,
      fieldPayloads: payload.fieldPayloads,
      currentSigner: signer,
    },
  };
}

/**
 * Lists patient consultation records (`nb-bien-ban-hoi-chan`), sorts newest-first,
 * checks `P205` (`trich_bien_ban`) status sequentially up to 5 records, and identifies the latest unsigned target.
 *
 * @param {object | string | number} input
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function getConsultationExtractStatus(input, deps = {}) {
  const {
    fetchImpl = globalThis.fetch,
    storage = chrome?.storage?.session,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    nowMs,
    clockSkewMs,
  } = deps;
  const { apiOrigin, webOrigin } = resolveConsultationOrigins(deps);

  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin });
  if (!auth.ok) {
    return auth;
  }
  const { bearerToken, signer } = auth;

  const resolvedIds = await resolvePatientAndConsultationIds(input, {
    fetchImpl,
    storage,
    timeoutMs,
    nowMs,
    clockSkewMs,
    apiOrigin,
    webOrigin,
  });
  if (!resolvedIds.ok) {
    return resolvedIds.error;
  }
  const { patientId, consultationId: explicitConsultationId } = resolvedIds;

  const fetchRecordSummary = async (record) => {
    const recordId = String(record.id);
    const phieuInRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: buildExtractPhieuInUrl(patientId, recordId, apiOrigin),
      method: "GET",
      timeoutMs,
      errorLabel: "Lỗi kiểm tra trạng thái ký Trích biên bản hội chẩn",
    });
    if (!phieuInRes.ok) {
      return { ok: false, error: phieuInRes };
    }

    const formMeta = selectExtractMinutesForm(phieuInRes.json);
    const signStatus = extractExtractMinutesSignStatus(formMeta);

    return {
      ok: true,
      summary: {
        id: recordId,
        thoiGianThucHien: record.thoiGianThucHien ?? null,
        loaiHoiChan: record.loaiHoiChan ?? null,
        capHoiChan: record.capHoiChan ?? null,
        exists: signStatus.exists,
        signed: signStatus.signed,
        trangThai: signStatus.trangThai,
        lichSuKyId: signStatus.lichSuKyId,
        signerName: signStatus.signerName,
        signerId: signStatus.signerId,
        quyenKyTiepTheoId: signStatus.quyenKyTiepTheoId,
        soCapKy: signStatus.soCapKy,
        level1TrangThai: signStatus.level1TrangThai,
        level1DigitallySigned: signStatus.level1DigitallySigned,
        level2TrangThai: signStatus.level2TrangThai,
        level2Signed: signStatus.level2Signed,
        level2SignerId: signStatus.level2SignerId,
        level2SignerName: signStatus.level2SignerName,
        chair: extractConsultationChair(record),
        formMeta,
      },
    };
  };

  if (explicitConsultationId) {
    const directRes = await fetchRecordSummary({ id: explicitConsultationId });
    if (!directRes.ok) {
      return directRes.error;
    }
    if (directRes.summary.exists) {
      const summary = directRes.summary;
      return {
        ok: true,
        data: {
          patientId,
          hasConsultations: true,
          hasUnsignedExtract: !summary.signed,
          allSigned: Boolean(summary.signed),
          targetConsultation: !summary.signed ? summary : null,
          latestConsultation: summary,
          consultations: [summary],
          totalConsultationsCount: 1,
          currentSigner: signer,
        },
      };
    }
  }

  const listUrl =
    `${apiOrigin}/api/his/v1/nb-bien-ban-hoi-chan` +
    `?page=0&size=10&dsTrangThaiHoiChan=0%2C150&nbDotDieuTriId=${encodeURIComponent(patientId)}`;
  const listRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: listUrl,
    method: "GET",
    timeoutMs,
    errorLabel: "Lỗi tải danh sách biên bản hội chẩn",
  });
  if (!listRes.ok) {
    return listRes;
  }

  const sorted = sortConsultationsLatestFirst(listRes.json ?? listRes.data);
  if (sorted.length === 0) {
    return {
      ok: true,
      data: {
        patientId,
        hasConsultations: false,
        hasUnsignedExtract: false,
        allSigned: false,
        targetConsultation: null,
        latestConsultation: null,
        consultations: [],
        totalConsultationsCount: 0,
        currentSigner: signer,
      },
    };
  }

  const toScan = sorted.slice(0, MAX_CONSULTATIONS_TO_SCAN);
  const firstRes = await fetchRecordSummary(toScan[0]);
  if (!firstRes.ok) {
    return firstRes.error;
  }

  const latestConsultation = firstRes.summary;
  const consultations = [latestConsultation];
  let targetConsultation =
    latestConsultation.exists && !latestConsultation.signed ? latestConsultation : null;

  if (!targetConsultation && toScan.length > 1) {
    const tailResults = await Promise.all(
      toScan.slice(1).map((record) => fetchRecordSummary(record))
    );
    const failedResult =
      tailResults.find((item) => !item.ok && AUTH_ERROR_CODES.has(item.error?.code)) ??
      tailResults.find((item) => !item.ok);
    if (failedResult) {
      return failedResult.error;
    }

    for (const item of tailResults) {
      consultations.push(item.summary);
      if (!targetConsultation && item.summary.exists && !item.summary.signed) {
        targetConsultation = item.summary;
      }
    }
  }

  const hasConsultations = true;
  const hasUnsignedExtract = Boolean(targetConsultation);
  const allSigned =
    !hasUnsignedExtract &&
    consultations.some((item) => item.exists) &&
    consultations.every((item) => !item.exists || item.signed);

  return {
    ok: true,
    data: {
      patientId,
      hasConsultations,
      hasUnsignedExtract,
      allSigned,
      targetConsultation,
      latestConsultation,
      consultations,
      totalConsultationsCount: sorted.length,
      currentSigner: signer,
    },
  };
}

async function executeSignConsultationExtract(rawInput, deps) {
  const {
    fetchImpl = globalThis.fetch,
    storage = chrome?.storage?.session,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    nowMs,
    clockSkewMs,
  } = deps;
  const { apiOrigin, webOrigin } = resolveConsultationOrigins(deps);

  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin });
  if (!auth.ok) {
    return auth;
  }
  const { bearerToken, signer } = auth;

  const input = normalizeInputObject(rawInput);
  const explicitConsultationId = normalizePositiveId(input.consultationId);

  const resolvedIds = await resolvePatientAndConsultationIds(input, {
    fetchImpl,
    storage,
    timeoutMs,
    nowMs,
    clockSkewMs,
    apiOrigin,
    webOrigin,
  });
  if (!resolvedIds.ok) {
    return resolvedIds.error;
  }
  const { patientId } = resolvedIds;

  let targetConsultation = null;
  let statusSnapshot = null;

  if (explicitConsultationId) {
    const directPhieuInRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: buildExtractPhieuInUrl(patientId, explicitConsultationId, apiOrigin),
      method: "GET",
      timeoutMs,
      errorLabel: "Lỗi kiểm tra trạng thái ký Trích biên bản hội chẩn",
    });
    if (!directPhieuInRes.ok) {
      return directPhieuInRes;
    }

    const directFormMeta = selectExtractMinutesForm(directPhieuInRes.json);
    const directStatus = extractExtractMinutesSignStatus(directFormMeta);
    if (directStatus.exists && !directStatus.signed) {
      targetConsultation = {
        id: explicitConsultationId,
        ...directStatus,
        formMeta: directFormMeta,
      };
    } else {
      statusSnapshot = await getConsultationExtractStatus(
        { nbDotDieuTriId: patientId },
        { fetchImpl, storage, timeoutMs, nowMs, clockSkewMs, apiOrigin, webOrigin }
      );
      if (!statusSnapshot.ok) {
        return statusSnapshot;
      }
      targetConsultation = statusSnapshot.data.targetConsultation;
      if (!targetConsultation && directStatus.exists && directStatus.signed) {
        return {
          ok: true,
          status: "already_signed",
          data: {
            patientId,
            consultationId: explicitConsultationId,
            signed: true,
            trangThai: directStatus.trangThai ?? 10,
            lichSuKyId: directStatus.lichSuKyId,
            signerName: directStatus.signerName,
            signerId: directStatus.signerId,
            level1DigitallySigned: directStatus.level1DigitallySigned,
            level2Signed: directStatus.level2Signed,
            chair: null,
            currentSigner: signer,
          },
          message: "Tất cả Trích biên bản hội chẩn (P205) đã được gán ký.",
        };
      }
    }
  } else {
    statusSnapshot = await getConsultationExtractStatus(
      { nbDotDieuTriId: patientId },
      { fetchImpl, storage, timeoutMs, nowMs, clockSkewMs, apiOrigin, webOrigin }
    );
    if (!statusSnapshot.ok) {
      return statusSnapshot;
    }
    targetConsultation = statusSnapshot.data.targetConsultation;
  }

  if (!targetConsultation) {
    if (statusSnapshot && !statusSnapshot.data.hasConsultations) {
      return {
        ok: false,
        code: "NO_CONSULTATION_FOUND",
        message: "Bệnh nhân chưa có Biên bản hội chẩn nào.",
      };
    }
    if (statusSnapshot?.data?.allSigned) {
      const latest = statusSnapshot.data.latestConsultation;
      return {
        ok: true,
        status: "already_signed",
        data: {
          patientId,
          consultationId: latest?.id ?? null,
          signed: true,
          trangThai: latest?.trangThai ?? 10,
          lichSuKyId: latest?.lichSuKyId ?? null,
          signerName: latest?.signerName ?? null,
          signerId: latest?.signerId ?? null,
          level1DigitallySigned: latest?.level1DigitallySigned ?? false,
          level2Signed: latest?.level2Signed ?? false,
          chair: latest?.chair ?? null,
          currentSigner: signer,
        },
        message: "Tất cả Trích biên bản hội chẩn (P205) đã được gán ký.",
      };
    }
    return {
      ok: false,
      code: "NO_CONSULTATION_FOUND",
      message: "Bệnh nhân chưa có Trích biên bản hội chẩn (P205) nào.",
    };
  }

  const targetId = String(targetConsultation.id);
  const consultationDetailUrl = buildConsultationDetailUrl(targetId, webOrigin);

  // Step 1: GET /nb-bien-ban-hoi-chan/trich-bien-ban -> baoCaoDaInId
  const trichRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: `${apiOrigin}/api/his/v1/nb-bien-ban-hoi-chan/trich-bien-ban?id=${encodeURIComponent(targetId)}&maBaoCao=${encodeURIComponent(EXTRACT_REPORT_CODE)}`,
    method: "GET",
    headers: { uri: consultationDetailUrl },
    timeoutMs,
    errorLabel: "Lỗi xuất phiếu in Trích biên bản hội chẩn",
  });
  if (!trichRes.ok) {
    return trichRes;
  }

  const baoCaoDaInId = extractBaoCaoDaInIdFromTrichBienBan(trichRes.json ?? trichRes.data);
  if (baoCaoDaInId === null) {
    return {
      ok: false,
      code: "API_ERROR",
      message: "Máy chủ HIS không trả về mã bản in Trích biên bản hội chẩn (baoCaoDaInId).",
    };
  }

  // Step 2: POST /nv-lich-su-ky/trinh-ky (Cap 1 THƯ KÝ)
  const trinhKyPayload = buildExtractTrinhKyPayload({
    baoCaoDaInId,
    nguoiKyId: signer.nhanVienId,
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
      uri: consultationDetailUrl,
    },
    body: JSON.stringify(trinhKyPayload),
    timeoutMs,
    errorLabel: "Lỗi gán ký Trích biên bản hội chẩn",
    defaultPermissionMessage:
      "Tài khoản hiện tại không có quyền ký (QK003 - THƯ KÝ) Trích biên bản hội chẩn.",
  });
  if (!trinhKyRes.ok) {
    return trinhKyRes;
  }

  const fallbackSignerName = signer.fullName || signer.userName || null;
  const trinhKyId = trinhKyRes.data?.id ?? null;

  // Step 3: Best-effort post-check GET phieu-in
  let postStatus = null;
  let verified = false;
  const postCheckRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: buildExtractPhieuInUrl(patientId, targetId, apiOrigin),
    method: "GET",
    timeoutMs,
    errorLabel: "Lỗi kiểm tra lại trạng thái ký Trích biên bản hội chẩn",
  });
  if (postCheckRes.ok) {
    const postFormMeta = selectExtractMinutesForm(postCheckRes.json);
    if (postFormMeta) {
      postStatus = extractExtractMinutesSignStatus(postFormMeta);
      verified = Boolean(
        postStatus.signed && Number(postStatus.trangThai ?? 0) >= 10
      );
    }
  }

  const trichRow = Array.isArray(trichRes.json?.data)
    ? trichRes.json.data[0]
    : Array.isArray(trichRes.data)
      ? trichRes.data[0]
      : isPlainObject(trichRes.data)
        ? trichRes.data
        : null;
  const initialChair =
    targetConsultation?.chair ?? extractConsultationChair(targetConsultation) ?? null;
  const initialMaHoSo =
    normalizeOptionalText(input.maHoSo) ?? normalizeOptionalText(trichRow?.maHoSo);
  const initialPatientName =
    normalizeOptionalText(input.patientName) ?? normalizeOptionalText(trichRow?.tenNb);

  let enqueueRes = null;
  try {
    enqueueRes = await addP205L2QueueItem(
      {
        patientId,
        consultationId: targetId,
        maHoSo: initialMaHoSo,
        patientName: initialPatientName,
        lichSuKyId: postStatus?.lichSuKyId ?? trinhKyId,
        chairId: initialChair?.id ?? null,
        chairCode: initialChair?.code ?? null,
        chairName: initialChair?.name ?? null,
        status: P205_L2_ITEM_STATUSES.PENDING,
        lastMessage: null,
      },
      {
        ...deps,
        bearerToken,
        apiOrigin,
        webOrigin,
        localStorage: resolveLocalStorage(deps),
      }
    );
  } catch {
    enqueueRes = null;
  }

  const addedItem = enqueueRes?.ok ? enqueueRes.data?.addedItem : null;
  const resolvedChair =
    addedItem &&
    (addedItem.chairId !== null || addedItem.chairCode !== null || addedItem.chairName !== null)
      ? {
          id: addedItem.chairId,
          code: addedItem.chairCode,
          name: addedItem.chairName,
        }
      : initialChair;

  return {
    ok: true,
    status: "assigned",
    verified,
    data: {
      patientId,
      consultationId: targetId,
      baoCaoDaInId,
      signed: true,
      trangThai: postStatus?.trangThai ?? 10,
      lichSuKyId: postStatus?.lichSuKyId ?? trinhKyId,
      signerName: postStatus?.signerName || fallbackSignerName,
      signerId: postStatus?.signerId ?? signer.nhanVienId,
      level1DigitallySigned: postStatus?.level1DigitallySigned ?? false,
      level2Signed: postStatus?.level2Signed ?? false,
      chair: resolvedChair,
      enqueuedL2: Boolean(enqueueRes?.ok),
      queueLength:
        enqueueRes?.ok && Array.isArray(enqueueRes.data?.queue)
          ? enqueueRes.data.queue.length
          : null,
      currentSigner: signer,
    },
    message: verified
      ? "Đã gán ký Trích biên bản hội chẩn (P205) thành công."
      : "Đã gửi yêu cầu gán ký Trích biên bản hội chẩn (P205).",
  };
}

/**
 * Signs the latest unsigned `P205` Trích biên bản hội chẩn (Cap 1 `THƯ KÝ`)
 * with per-(origin, patient/consultation) in-flight promise deduplication.
 *
 * @param {object | string | number} input
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export function signConsultationExtract(input, deps = {}) {
  const normalizedInput = normalizeInputObject(input);
  const patientId = normalizePositiveId(
    normalizedInput.nbDotDieuTriId ?? normalizedInput.patientId
  );
  const consultationId = normalizePositiveId(normalizedInput.consultationId);

  if (!patientId && !consultationId) {
    return Promise.resolve(invalidPatientIdResult());
  }

  const { apiOrigin } = resolveConsultationOrigins(deps);
  const entityKey = patientId ? `patient:${patientId}` : `consultation:${consultationId}`;
  const lockKey = apiOrigin === HIS_API_ORIGIN ? entityKey : `${apiOrigin}:${entityKey}`;
  const lockMap = deps.inFlightMap instanceof Map ? deps.inFlightMap : defaultInFlightMap;

  if (lockMap.has(lockKey)) {
    return lockMap.get(lockKey);
  }

  const executionPromise = (async () => {
    await Promise.resolve();
    try {
      return await executeSignConsultationExtract(normalizedInput, deps);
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
 * Reads the origin-scoped P205 Level-2 queue & batch snapshot from `chrome.storage.local`,
 * pruning invalid/expired entries and recovering orphaned `"running"` state after SW crash/restart.
 *
 * @param {object} [input]
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function getP205L2QueueState(input = {}, deps = {}) {
  const normalizedInput = normalizeInputObject(input);
  const { apiOrigin } = resolveConsultationOrigins({
    apiOrigin: normalizedInput.apiOrigin ?? deps.apiOrigin,
    webOrigin: normalizedInput.webOrigin ?? deps.webOrigin,
  });
  const localStorage = resolveLocalStorage(deps);
  const now = resolveNowMs(deps.nowMs);
  const inFlightMap =
    deps.inFlightMap instanceof Map ? deps.inFlightMap : defaultBatchInFlightMap;

  const queueKey = getP205L2QueueStorageKey(apiOrigin);
  const batchKey = getP205L2BatchStateStorageKey(apiOrigin);

  if (!localStorage || typeof localStorage.get !== "function") {
    return {
      ok: true,
      data: {
        apiOrigin,
        queue: [],
        batchState: sanitizeP205L2BatchState(null),
        recovered: false,
      },
    };
  }

  const stored = await localStorage.get([queueKey, batchKey]);
  const hasRawQueue = Boolean(stored && Object.hasOwn(stored, queueKey));
  const rawQueue = stored?.[queueKey];
  const rawBatch = stored?.[batchKey];

  let queue = sanitizeP205L2Queue(rawQueue, now);
  let batchState = sanitizeP205L2BatchState(rawBatch);

  const needsPrune =
    hasRawQueue && (!Array.isArray(rawQueue) || rawQueue.length !== queue.length);
  const hasRunningItem = queue.some(
    (item) => item.status === P205_L2_ITEM_STATUSES.RUNNING
  );
  const needsRecovery =
    !inFlightMap.has(apiOrigin) && (batchState.running === true || hasRunningItem);
  let recovered = false;

  if (needsPrune || needsRecovery) {
    const mutated = await enqueueP205QueueMutation(
      apiOrigin,
      async () => {
        const latestStored = await localStorage.get([queueKey, batchKey]);
        const latestHasRawQueue = Boolean(latestStored && Object.hasOwn(latestStored, queueKey));
        const latestRawQueue = latestStored?.[queueKey];
        const latestRawBatch = latestStored?.[batchKey];

        let latestQueue = sanitizeP205L2Queue(latestRawQueue, now);
        let latestBatch = sanitizeP205L2BatchState(latestRawBatch);
        const latestNeedsPrune =
          latestHasRawQueue &&
          (!Array.isArray(latestRawQueue) || latestRawQueue.length !== latestQueue.length);
        const latestHasRunningItem = latestQueue.some(
          (item) => item.status === P205_L2_ITEM_STATUSES.RUNNING
        );
        const latestNeedsRecovery =
          !inFlightMap.has(apiOrigin) &&
          (latestBatch.running === true || latestHasRunningItem);

        let didRecover = false;
        const patch = {};
        if (latestNeedsRecovery) {
          didRecover = true;
          latestQueue = sanitizeP205L2Queue(
            latestQueue.map((item) =>
              item.status === P205_L2_ITEM_STATUSES.RUNNING
                ? { ...item, status: P205_L2_ITEM_STATUSES.PENDING }
                : item
            ),
            now
          );
          latestBatch = {
            ...latestBatch,
            running: false,
            currentPatientId: null,
            currentConsultationId: null,
            currentPatientName: null,
          };
          patch[queueKey] = latestQueue;
          patch[batchKey] = latestBatch;
        } else if (latestNeedsPrune) {
          patch[queueKey] = latestQueue;
        }

        if (Object.keys(patch).length > 0) {
          await safeLocalStorageSet(localStorage, patch);
        }

        return {
          queue: latestQueue,
          batchState: latestBatch,
          recovered: didRecover,
        };
      },
      deps
    );

    queue = mutated.queue;
    batchState = mutated.batchState;
    recovered = mutated.recovered;
  }

  return {
    ok: true,
    data: {
      apiOrigin,
      queue,
      batchState,
      recovered,
    },
  };
}

/**
 * Adds or updates a consultation item in the origin-scoped P205 Level-2 queue.
 * Performs best-effort HTTP metadata enrichment outside the storage lock, then acquires the lock
 * strictly for `localStorage.get -> upsertP205L2Queue -> localStorage.set`.
 *
 * @param {object} [input]
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function addP205L2QueueItem(input = {}, deps = {}) {
  const itemInput = normalizeInputObject(input);
  const patientId = normalizePositiveId(itemInput.nbDotDieuTriId ?? itemInput.patientId);
  if (!patientId) {
    return invalidPatientIdResult();
  }
  const consultationId = normalizePositiveId(itemInput.consultationId);
  if (!consultationId) {
    return invalidConsultationIdResult();
  }

  const { apiOrigin } = resolveConsultationOrigins({
    apiOrigin: itemInput.apiOrigin ?? deps.apiOrigin,
    webOrigin: itemInput.webOrigin ?? deps.webOrigin,
  });
  const {
    fetchImpl = globalThis.fetch,
    storage = chrome?.storage?.session,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    nowMs,
    clockSkewMs,
  } = deps;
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

  const now = resolveNowMs(nowMs);
  const inputChair = isPlainObject(itemInput.chair) ? itemInput.chair : null;
  let maHoSo = normalizeOptionalText(itemInput.maHoSo);
  let patientName = normalizeOptionalText(itemInput.patientName ?? itemInput.tenNb);
  let chairId = itemInput.chairId ?? inputChair?.id ?? null;
  let chairCode = normalizeOptionalText(
    itemInput.chairCode ?? inputChair?.code ?? inputChair?.ma ?? inputChair?.taiKhoan
  );
  let chairName = normalizeOptionalText(
    itemInput.chairName ?? inputChair?.name ?? inputChair?.ten
  );

  const needsPatientMeta = !patientName || !maHoSo;
  const needsChairMeta = !chairId && !chairCode;

  if (
    deps.skipEnrichment !== true &&
    (needsPatientMeta || needsChairMeta) &&
    typeof fetchImpl === "function"
  ) {
    try {
      let bearerToken = normalizeOptionalText(deps.bearerToken);
      if (!bearerToken && storage) {
        const auth = await readValidatedSigner(storage, { nowMs: now, clockSkewMs, apiOrigin });
        if (auth.ok) {
          bearerToken = auth.bearerToken;
        }
      }
      if (bearerToken) {
        const tasks = [];
        if (needsPatientMeta) {
          tasks.push(
            requestHisApi({
              fetchImpl,
              storage,
              bearerToken,
              apiOrigin,
              url: `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/${encodeURIComponent(patientId)}`,
              method: "GET",
              timeoutMs,
              errorLabel: "Lỗi tải thông tin bệnh nhân cho DS chờ P205 C2",
            }).then((res) => ({ kind: "patient", res }))
          );
        }
        if (needsChairMeta) {
          tasks.push(
            requestHisApi({
              fetchImpl,
              storage,
              bearerToken,
              apiOrigin,
              url: `${apiOrigin}/api/his/v1/nb-bien-ban-hoi-chan/${encodeURIComponent(consultationId)}`,
              method: "GET",
              timeoutMs,
              errorLabel: "Lỗi tải thông tin Chủ trì biên bản hội chẩn",
            }).then((res) => ({ kind: "consultation", res }))
          );
        }

        const results = await Promise.all(tasks);
        for (const entry of results) {
          if (!entry.res?.ok || !isPlainObject(entry.res.data)) {
            continue;
          }
          const data = entry.res.data;
          if (entry.kind === "patient") {
            patientName = patientName ?? normalizeOptionalText(data.tenNb);
            maHoSo = maHoSo ?? normalizeOptionalText(data.maHoSo);
          } else if (entry.kind === "consultation") {
            const chair = extractConsultationChair(data);
            if (chair) {
              chairId = chairId ?? chair.id;
              chairCode = chairCode ?? chair.code;
              chairName = chairName ?? chair.name;
            }
            maHoSo = maHoSo ?? normalizeOptionalText(data.maHoSo);
            patientName = patientName ?? normalizeOptionalText(data.tenNb);
          }
        }
      }
    } catch {
      // Best-effort enrichment must never fail queue addition.
    }
  }

  const queueKey = getP205L2QueueStorageKey(apiOrigin);
  const candidateItem = {
    patientId,
    consultationId,
    maHoSo,
    patientName,
    lichSuKyId: itemInput.lichSuKyId ?? null,
    chairId,
    chairCode,
    chairName,
    ...(itemInput.status !== undefined ? { status: itemInput.status } : {}),
    ...(Object.hasOwn(itemInput, "lastMessage") ? { lastMessage: itemInput.lastMessage } : {}),
  };

  return enqueueP205QueueMutation(
    apiOrigin,
    async () => {
      const stored = await localStorage.get(queueKey);
      const nextQueue = upsertP205L2Queue(stored?.[queueKey], candidateItem, now);
      const writeRes = await safeLocalStorageSet(localStorage, { [queueKey]: nextQueue });
      if (!writeRes.ok) {
        return writeRes;
      }
      const addedItem =
        nextQueue.find((item) => item.consultationId === consultationId) ?? null;
      return {
        ok: true,
        data: {
          apiOrigin,
          queue: nextQueue,
          addedItem,
        },
      };
    },
    deps
  );
}

/**
 * Removes a single consultation item from the origin-scoped P205 Level-2 queue.
 * Blocked with `BATCH_IN_PROGRESS` while a batch run is active for `apiOrigin`.
 *
 * @param {object | string | number} [input]
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function removeP205L2QueueItemFromStorage(input = {}, deps = {}) {
  const normalizedInput = isPlainObject(input)
    ? input
    : typeof input === "string" || typeof input === "number"
      ? { consultationId: input }
      : {};
  const consultationId = normalizePositiveId(normalizedInput.consultationId);
  if (!consultationId) {
    return invalidConsultationIdResult();
  }

  const { apiOrigin } = resolveConsultationOrigins({
    apiOrigin: normalizedInput.apiOrigin ?? deps.apiOrigin,
    webOrigin: normalizedInput.webOrigin ?? deps.webOrigin,
  });
  const inFlightMap =
    deps.inFlightMap instanceof Map ? deps.inFlightMap : defaultBatchInFlightMap;
  if (inFlightMap.has(apiOrigin)) {
    return {
      ok: false,
      code: "BATCH_IN_PROGRESS",
      message: "Đang chạy gán ký Chủ tọa hàng loạt — không thể xóa mục trong lúc đang xử lý.",
    };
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
  const queueKey = getP205L2QueueStorageKey(apiOrigin);

  return enqueueP205QueueMutation(
    apiOrigin,
    async () => {
      if (inFlightMap.has(apiOrigin)) {
        return {
          ok: false,
          code: "BATCH_IN_PROGRESS",
          message: "Đang chạy gán ký Chủ tọa hàng loạt — không thể xóa mục trong lúc đang xử lý.",
        };
      }
      const stored = await localStorage.get(queueKey);
      const nextQueue = removeP205L2QueueItem(stored?.[queueKey], consultationId, now);
      const writeRes = await safeLocalStorageSet(localStorage, { [queueKey]: nextQueue });
      if (!writeRes.ok) {
        return writeRes;
      }
      return {
        ok: true,
        data: {
          apiOrigin,
          consultationId,
          queue: nextQueue,
        },
      };
    },
    deps
  );
}

/**
 * Clears all queued items for the given `apiOrigin`.
 * Blocked with `BATCH_IN_PROGRESS` while a batch run is active for `apiOrigin`.
 *
 * @param {object} [input]
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export async function clearP205L2Queue(input = {}, deps = {}) {
  const normalizedInput = normalizeInputObject(input);
  const { apiOrigin } = resolveConsultationOrigins({
    apiOrigin: normalizedInput.apiOrigin ?? deps.apiOrigin,
    webOrigin: normalizedInput.webOrigin ?? deps.webOrigin,
  });
  const inFlightMap =
    deps.inFlightMap instanceof Map ? deps.inFlightMap : defaultBatchInFlightMap;
  if (inFlightMap.has(apiOrigin)) {
    return {
      ok: false,
      code: "BATCH_IN_PROGRESS",
      message:
        "Đang chạy gán ký Chủ tọa hàng loạt — không thể xóa danh sách trong lúc đang xử lý.",
    };
  }

  const localStorage = resolveLocalStorage(deps);
  if (!localStorage || typeof localStorage.set !== "function") {
    return {
      ok: false,
      code: "STORAGE_UNAVAILABLE",
      message: "Không truy cập được chrome.storage.local.",
    };
  }

  const queueKey = getP205L2QueueStorageKey(apiOrigin);

  return enqueueP205QueueMutation(
    apiOrigin,
    async () => {
      if (inFlightMap.has(apiOrigin)) {
        return {
          ok: false,
          code: "BATCH_IN_PROGRESS",
          message:
            "Đang chạy gán ký Chủ tọa hàng loạt — không thể xóa danh sách trong lúc đang xử lý.",
        };
      }
      const writeRes = await safeLocalStorageSet(localStorage, { [queueKey]: [] });
      if (!writeRes.ok) {
        return writeRes;
      }
      return {
        ok: true,
        data: {
          apiOrigin,
          queue: [],
        },
      };
    },
    deps
  );
}

async function executeRunP205L2BatchSign(normalizedInput, deps) {
  const {
    fetchImpl = globalThis.fetch,
    storage = chrome?.storage?.session,
    runtime = chrome?.runtime,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    nowMs,
    clockSkewMs,
    staggerMs = P205_L2_BATCH_STAGGER_MS,
    delayImpl = defaultDelay,
  } = deps;
  const localStorage = resolveLocalStorage(deps);
  const settingsStorage = deps.settingsStorage ?? localStorage;
  const { apiOrigin, webOrigin } = resolveConsultationOrigins({
    apiOrigin: normalizedInput.apiOrigin ?? deps.apiOrigin,
    webOrigin: normalizedInput.webOrigin ?? deps.webOrigin,
  });

  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin });
  if (!auth.ok) {
    return auth;
  }

  const queueKey = getP205L2QueueStorageKey(apiOrigin);
  const batchKey = getP205L2BatchStateStorageKey(apiOrigin);
  const startNow = resolveNowMs(nowMs);
  const initialStored =
    localStorage && typeof localStorage.get === "function"
      ? await localStorage.get(queueKey)
      : {};
  const snapshot = sanitizeP205L2Queue(initialStored?.[queueKey], startNow);

  if (snapshot.length === 0) {
    const emptyBatchState = sanitizeP205L2BatchState({
      running: false,
      total: 0,
      completed: 0,
      assignedCount: 0,
      alreadySignedCount: 0,
      waitingL1Count: 0,
      failedCount: 0,
      authStopped: false,
      currentPatientId: null,
      currentConsultationId: null,
      currentPatientName: null,
      lastMessage: "Danh sách chờ ký Chủ tọa đang trống.",
      startedAt: startNow,
      finishedAt: startNow,
    });
    if (localStorage && typeof localStorage.set === "function") {
      await enqueueP205QueueMutation(
        apiOrigin,
        () => safeLocalStorageSet(localStorage, { [batchKey]: emptyBatchState }),
        deps
      );
    }
    return {
      ok: true,
      status: "empty",
      data: {
        apiOrigin,
        processed: 0,
        total: 0,
        assignedCount: 0,
        alreadySignedCount: 0,
        waitingL1Count: 0,
        failedCount: 0,
        authStopped: false,
        queue: [],
        batchState: emptyBatchState,
        results: [],
      },
      message: "Danh sách chờ ký Chủ tọa đang trống.",
    };
  }

  const [permRes, settings] = await Promise.all([
    fetchPermissionCatalogWithCache({
      permissionId: EXTRACT_LEVEL2_PERMISSION_ID,
      errorLabel: "Lỗi tải danh sách Chủ tọa có quyền ký (2202)",
      fetchImpl,
      storage,
      bearerToken: auth.bearerToken,
      apiOrigin,
      timeoutMs,
      nowMs: startNow,
    }),
    isPlainObject(normalizedInput.settings)
      ? Promise.resolve(sanitizeDischargeSettings(normalizedInput.settings))
      : loadDischargeSettings({ storage: settingsStorage, runtime }),
  ]);

  if (!permRes.ok) {
    return {
      ...permRes,
      ...(AUTH_ERROR_CODES.has(permRes.code) ? { authStopped: true } : {}),
    };
  }
  const permissionCatalog = permRes.data;

  let assignedCount = 0;
  let alreadySignedCount = 0;
  let waitingL1Count = 0;
  let failedCount = 0;
  let completed = 0;
  let authStopped = false;
  let authError = null;
  const results = [];

  let batchState = sanitizeP205L2BatchState({
    running: true,
    total: snapshot.length,
    completed: 0,
    assignedCount: 0,
    alreadySignedCount: 0,
    waitingL1Count: 0,
    failedCount: 0,
    authStopped: false,
    currentPatientId: snapshot[0].patientId,
    currentConsultationId: snapshot[0].consultationId,
    currentPatientName: snapshot[0].patientName ?? null,
    lastMessage: null,
    startedAt: startNow,
    finishedAt: null,
  });

  if (localStorage && typeof localStorage.set === "function") {
    await enqueueP205QueueMutation(
      apiOrigin,
      () => safeLocalStorageSet(localStorage, { [batchKey]: batchState }),
      deps
    );
  }

  for (let i = 0; i < snapshot.length; i += 1) {
    const item = snapshot[i];
    if (i > 0 && staggerMs > 0) {
      await delayImpl(staggerMs);
    }

    let removeItem = false;
    let nextStatus = item.status;
    let nextMessage = null;
    let itemOutcome = "error";
    let updatedLichSuKyId = item.lichSuKyId;
    let updatedChair =
      item.chairId !== null || item.chairCode !== null || item.chairName !== null
        ? { id: item.chairId, code: item.chairCode, name: item.chairName }
        : null;
    let updatedMaHoSo = item.maHoSo;
    let updatedPatientName = item.patientName;
    let signerUsed = null;
    let reconciled = false;

    const preRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken: auth.bearerToken,
      apiOrigin,
      url: buildExtractPhieuInUrl(item.patientId, item.consultationId, apiOrigin),
      method: "GET",
      timeoutMs,
      errorLabel: "Lỗi kiểm tra trạng thái ký Trích biên bản hội chẩn (P205)",
    });

    if (!preRes.ok) {
      if (AUTH_ERROR_CODES.has(preRes.code)) {
        authStopped = true;
        authError = preRes;
        break;
      }
      failedCount += 1;
      nextStatus = P205_L2_ITEM_STATUSES.ERROR;
      nextMessage = preRes.message || "Lỗi kiểm tra phiếu P205 trên HIS.";
      itemOutcome = "error";
    } else {
      const preFormMeta = selectExtractMinutesForm(preRes.json);
      const preStatus = extractExtractMinutesSignStatus(preFormMeta);

      if (!preStatus.exists) {
        failedCount += 1;
        nextStatus = P205_L2_ITEM_STATUSES.ERROR;
        nextMessage = "Chưa tìm thấy phiếu P205 trên HIS";
        itemOutcome = "error";
      } else if (preStatus.level2Signed === true) {
        alreadySignedCount += 1;
        removeItem = true;
        itemOutcome = "already_signed";
        nextMessage = "Đã gán ký Chủ tọa trước đó.";
      } else if (!preStatus.level1DigitallySigned) {
        waitingL1Count += 1;
        nextStatus = P205_L2_ITEM_STATUSES.WAITING_L1_DIGITAL;
        nextMessage = "Chờ ký số cấp 1 (Thư ký)";
        itemOutcome = "waiting_l1_digital";
      } else {
        const lichSuKyId = preStatus.lichSuKyId ?? item.lichSuKyId;
        updatedLichSuKyId = lichSuKyId ?? updatedLichSuKyId;

        if (!lichSuKyId) {
          failedCount += 1;
          nextStatus = P205_L2_ITEM_STATUSES.ERROR;
          nextMessage = "Thiếu mã lịch sử ký cấp 1 (lichSuKyId) của phiếu P205.";
          itemOutcome = "error";
        } else {
          if (!item.chairId && !item.chairCode) {
            const detailRes = await requestHisApi({
              fetchImpl,
              storage,
              bearerToken: auth.bearerToken,
              apiOrigin,
              url: `${apiOrigin}/api/his/v1/nb-bien-ban-hoi-chan/${encodeURIComponent(item.consultationId)}`,
              method: "GET",
              timeoutMs,
              errorLabel: "Lỗi tải thông tin Chủ trì biên bản hội chẩn",
            });
            if (!detailRes.ok) {
              if (AUTH_ERROR_CODES.has(detailRes.code)) {
                authStopped = true;
                authError = detailRes;
                break;
              }
            } else if (isPlainObject(detailRes.data)) {
              const extracted = extractConsultationChair(detailRes.data);
              if (extracted) {
                updatedChair = extracted;
              }
              updatedMaHoSo = updatedMaHoSo ?? normalizeOptionalText(detailRes.data.maHoSo);
              updatedPatientName =
                updatedPatientName ?? normalizeOptionalText(detailRes.data.tenNb);
            }
          }

          const signerRes = resolveP205Level2Signer({
            recordChair: updatedChair,
            settings,
            permissionCatalog,
          });

          if (!signerRes.ok) {
            failedCount += 1;
            nextStatus = P205_L2_ITEM_STATUSES.ERROR;
            nextMessage = signerRes.message;
            itemOutcome = "error";
          } else {
            signerUsed = signerRes;
            const trinhKyPayload = buildExtractLevel2TrinhKyPayload({
              lichSuKyId,
              nguoiKyId: signerRes.nhanVienId,
            });
            const consultationDetailUrl = buildConsultationDetailUrl(
              item.consultationId,
              webOrigin
            );

            const postRes = await requestHisApi({
              fetchImpl,
              storage,
              bearerToken: auth.bearerToken,
              apiOrigin,
              url: `${apiOrigin}/api/his/v1/nv-lich-su-ky/trinh-ky`,
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                uri: consultationDetailUrl,
              },
              body: JSON.stringify(trinhKyPayload),
              timeoutMs,
              errorLabel: "Lỗi gán ký Chủ tọa (P205 Cấp 2)",
              defaultPermissionMessage: `Chủ tọa ${signerRes.display || signerRes.ma} không có quyền ký cấp 2 (quyenKyId=2202).`,
            });

            if (postRes.ok) {
              assignedCount += 1;
              removeItem = true;
              itemOutcome = "assigned";
              nextMessage = `Đã gán ký Chủ tọa: ${signerRes.display || signerRes.ma}`;
            } else if (AUTH_ERROR_CODES.has(postRes.code)) {
              authStopped = true;
              authError = postRes;
              break;
            } else {
              const postCheckRes = await requestHisApi({
                fetchImpl,
                storage,
                bearerToken: auth.bearerToken,
                apiOrigin,
                url: buildExtractPhieuInUrl(item.patientId, item.consultationId, apiOrigin),
                method: "GET",
                timeoutMs,
                errorLabel: "Lỗi đối soát trạng thái gán ký Chủ tọa (P205 Cấp 2)",
              });

              if (!postCheckRes.ok && AUTH_ERROR_CODES.has(postCheckRes.code)) {
                authStopped = true;
                authError = postCheckRes;
                break;
              }

              const postCheckStatus = postCheckRes.ok
                ? extractExtractMinutesSignStatus(selectExtractMinutesForm(postCheckRes.json))
                : null;

              if (postCheckStatus?.level2Signed === true) {
                assignedCount += 1;
                removeItem = true;
                reconciled = true;
                itemOutcome = "assigned";
                nextMessage = `Đã gán ký Chủ tọa (đối soát): ${signerRes.display || signerRes.ma}`;
              } else {
                failedCount += 1;
                nextStatus = P205_L2_ITEM_STATUSES.ERROR;
                nextMessage = postRes.message || "Lỗi gán ký Chủ tọa (P205 Cấp 2).";
                itemOutcome = "error";
              }
            }
          }
        }
      }
    }

    completed += 1;
    results.push({
      consultationId: item.consultationId,
      patientId: item.patientId,
      outcome: itemOutcome,
      reconciled,
      signer: signerUsed
        ? {
            nhanVienId: signerUsed.nhanVienId,
            ma: signerUsed.ma,
            ten: signerUsed.ten,
            display: signerUsed.display,
            source: signerUsed.source,
          }
        : null,
      message: nextMessage,
    });

    const nextItem = snapshot[i + 1] ?? null;
    const itemNow = resolveNowMs(nowMs);
    batchState = sanitizeP205L2BatchState({
      ...batchState,
      running: true,
      total: snapshot.length,
      completed,
      assignedCount,
      alreadySignedCount,
      waitingL1Count,
      failedCount,
      authStopped: false,
      currentPatientId: nextItem ? nextItem.patientId : null,
      currentConsultationId: nextItem ? nextItem.consultationId : null,
      currentPatientName: nextItem ? nextItem.patientName ?? null : null,
    });

    if (
      localStorage &&
      typeof localStorage.get === "function" &&
      typeof localStorage.set === "function"
    ) {
      await enqueueP205QueueMutation(
        apiOrigin,
        async () => {
          const latestStored = await localStorage.get(queueKey);
          const latestQueue = sanitizeP205L2Queue(latestStored?.[queueKey], itemNow);
          const updatedQueue = removeItem
            ? removeP205L2QueueItem(latestQueue, item.consultationId, itemNow)
            : upsertP205L2Queue(
                latestQueue,
                {
                  patientId: item.patientId,
                  consultationId: item.consultationId,
                  maHoSo: updatedMaHoSo,
                  patientName: updatedPatientName,
                  lichSuKyId: updatedLichSuKyId,
                  chairId: updatedChair?.id ?? item.chairId,
                  chairCode: updatedChair?.code ?? item.chairCode,
                  chairName: updatedChair?.name ?? item.chairName,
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

  const finishNow = resolveNowMs(nowMs);
  const summaryText = authStopped
    ? `Đã dừng do hết phiên đăng nhập HIS (${completed}/${snapshot.length}) — các ca còn lại vẫn được giữ trong DS.`
    : `Đã gán C2: ${assignedCount} · Đã ký sẵn: ${alreadySignedCount} · Chờ ký số C1: ${waitingL1Count} · Lỗi: ${failedCount}`;

  const finalBatchState = sanitizeP205L2BatchState({
    ...batchState,
    running: false,
    completed,
    assignedCount,
    alreadySignedCount,
    waitingL1Count,
    failedCount,
    authStopped,
    currentPatientId: null,
    currentConsultationId: null,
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
    finalQueue = await enqueueP205QueueMutation(
      apiOrigin,
      async () => {
        const latestStored = await localStorage.get(queueKey);
        let latestQueue = sanitizeP205L2Queue(latestStored?.[queueKey], finishNow);
        if (authStopped) {
          latestQueue = sanitizeP205L2Queue(
            latestQueue.map((entry) =>
              entry.status === P205_L2_ITEM_STATUSES.RUNNING
                ? { ...entry, status: P205_L2_ITEM_STATUSES.PENDING }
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

  if (authStopped) {
    return {
      ok: false,
      code: authError?.code || "UNAUTHORIZED",
      authStopped: true,
      message: authError?.message || summaryText,
      data: {
        apiOrigin,
        processed: completed,
        total: snapshot.length,
        assignedCount,
        alreadySignedCount,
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
    status: failedCount > 0 || waitingL1Count > 0 ? "partial" : "completed",
    message: summaryText,
    data: {
      apiOrigin,
      processed: completed,
      total: snapshot.length,
      assignedCount,
      alreadySignedCount,
      waitingL1Count,
      failedCount,
      authStopped: false,
      queue: finalQueue,
      batchState: finalBatchState,
      results,
    },
  };
}

/**
 * Runs sequential P205 Level-2 (`CHỦ TỌA`) batch signing across all queued items for `apiOrigin`
 * with server-truth `phieu-in` pre-check, L1 digital signature gate (`trangThai === 50`),
 * per-record `chuTriId` -> Settings fallback, timeout reconciliation, and `<= 1` storage write per item.
 *
 * @param {object} [input]
 * @param {object} [deps]
 * @returns {Promise<object>}
 */
export function runP205L2BatchSign(input = {}, deps = {}) {
  const normalizedInput = normalizeInputObject(input);
  const { apiOrigin } = resolveConsultationOrigins({
    apiOrigin: normalizedInput.apiOrigin ?? deps.apiOrigin,
    webOrigin: normalizedInput.webOrigin ?? deps.webOrigin,
  });
  const lockMap =
    deps.inFlightMap instanceof Map ? deps.inFlightMap : defaultBatchInFlightMap;

  if (lockMap.has(apiOrigin)) {
    return lockMap.get(apiOrigin);
  }

  const executionPromise = (async () => {
    await Promise.resolve();
    try {
      return await executeRunP205L2BatchSign(normalizedInput, deps);
    } finally {
      if (lockMap.get(apiOrigin) === executionPromise) {
        lockMap.delete(apiOrigin);
      }
    }
  })();

  lockMap.set(apiOrigin, executionPromise);
  return executionPromise;
}
