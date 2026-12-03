import {
  EXTRACT_PHIEU_IN_QUERY,
  EXTRACT_REPORT_CODE,
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
} from "../shared/constants.js";
import { isPlainObject } from "../shared/cover-sheet-domain.js";
import { loadDischargeSettings, sanitizeDischargeSettings } from "../shared/discharge-settings.js";
import {
  buildConsultationAutofillPayload,
  buildExtractTrinhKyPayload,
  extractBaoCaoDaInIdFromTrichBienBan,
  extractExtractMinutesSignStatus,
  extractPatientDemographics,
  extractPatientDepartment,
  resolveConsultationStaff,
  selectExtractMinutesForm,
  sortConsultationsLatestFirst,
} from "../shared/consultation-domain.js";
import { resolveHisOriginContext } from "../shared/url-parser.js";
import { readValidatedSigner, requestHisApi } from "./cover-sheet-service.js";
import { fetchStaffDirectory } from "./his-api-service.js";

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_CONSULTATIONS_TO_SCAN = 5;
const AUTH_ERROR_CODES = new Set(["UNAUTHORIZED", "NO_TOKEN", "INVALID_TOKEN"]);
const defaultInFlightMap = new Map();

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

  const [noiTruRes, settings] = await Promise.all([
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
    isPlainObject(normalizedInput.settings)
      ? Promise.resolve(sanitizeDischargeSettings(normalizedInput.settings))
      : loadDischargeSettings({ storage: settingsStorage, runtime }),
  ]);

  if (!noiTruRes.ok) {
    return noiTruRes;
  }

  const noiTruData = noiTruRes.data;
  let dotDieuTriData = null;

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
  const department = extractPatientDepartment(patientSource);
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
