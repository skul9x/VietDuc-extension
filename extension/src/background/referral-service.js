import {
  APPOINTMENT_FORM_CODE,
  DISCHARGE_CERT_FORM_CODE,
  FOUR_FORM_PHIEU_IN_QUERY,
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  LOGIN_SIGN_PERMISSION_ID,
  REFERRAL_FORM_CODE,
  REFERRAL_FOUR_FORM_SPECS,
  REFERRAL_SIGN_PERMISSION_ID,
  SURGERY_CERT_FORM_CODE,
} from "../shared/constants.js";
import { resolveHisOriginContext } from "../shared/url-parser.js";
import { isPlainObject } from "../shared/cover-sheet-domain.js";
import { loadDischargeSettings, sanitizeDischargeSettings } from "../shared/discharge-settings.js";
import {
  buildReferralTrinhKyPayload,
  extractFourFormStatuses,
  extractPatientAddress,
  extractPrintReportId,
  resolveLoggedInSignerFromPermissionCatalog,
  resolveReferralSignerFromCatalog,
} from "../shared/referral-domain.js";
import { readValidatedSigner, requestHisApi } from "./cover-sheet-service.js";

const DEFAULT_TIMEOUT_MS = 10_000;
const defaultInFlightMap = new Map();
const AUTH_ERROR_CODES = new Set(["UNAUTHORIZED", "NO_TOKEN", "INVALID_TOKEN"]);

function normalizeOptionalText(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed !== "" ? trimmed : null;
}

function normalizePatientId(nbDotDieuTriId) {
  const patientId = String(nbDotDieuTriId ?? "").trim();
  return /^\d+$/.test(patientId) ? patientId : null;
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

function buildLoginPermissionCatalogUrl(apiOrigin = HIS_API_ORIGIN) {
  return `${apiOrigin}/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=${encodeURIComponent(LOGIN_SIGN_PERMISSION_ID)}`;
}

function buildKcvCatalogUrl(apiOrigin = HIS_API_ORIGIN) {
  return `${apiOrigin}/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=${encodeURIComponent(REFERRAL_SIGN_PERMISSION_ID)}`;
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
    default:
      throw new Error(`Unsupported referral form code: ${spec.formCode}`);
  }
}

function pickFirstError(responses) {
  const authError = responses.find((res) => !res.ok && AUTH_ERROR_CODES.has(res.code));
  if (authError) {
    return authError;
  }
  return responses.find((res) => !res.ok) ?? null;
}

async function fetchReferralContext({
  fetchImpl,
  storage,
  bearerToken,
  patientId,
  apiOrigin,
  timeoutMs,
}) {
  const [noiTruRes, chuyenVienRes, phieuInRes] = await Promise.all([
    requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: buildNoiTruUrl(patientId, apiOrigin),
      method: "GET",
      timeoutMs,
      errorLabel: "Lỗi tải thông tin bệnh nhân nội trú",
    }),
    requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: buildChuyenVienListUrl(patientId, apiOrigin),
      method: "GET",
      timeoutMs,
      errorLabel: "Lỗi kiểm tra danh sách giấy chuyển tuyến",
    }),
    requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: buildPhieuInUrl(patientId, apiOrigin),
      method: "GET",
      timeoutMs,
      errorLabel: "Lỗi tải danh sách phiếu in",
    }),
  ]);

  const errorRes = pickFirstError([noiTruRes, chuyenVienRes, phieuInRes]);
  if (errorRes) {
    return { ok: false, error: errorRes };
  }

  const patientAddress = extractPatientAddress(noiTruRes.data);
  const status = extractFourFormStatuses({
    phieuInPayload: phieuInRes.json,
    referralList: chuyenVienRes.data,
  });

  return {
    ok: true,
    patientAddress,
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
    if (entry.formCode === SURGERY_CERT_FORM_CODE && entry.soPhieu) {
      if (formState.signed) {
        return true;
      }
      return Array.isArray(formState.signedItems)
        ? formState.signedItems.some((item) => String(item?.soPhieu ?? "").trim() === String(entry.soPhieu))
        : false;
    }
    return Boolean(formState.signed);
  });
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
}) {
  try {
    const [phieuInRes, chuyenVienRes] = await Promise.all([
      requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: buildPhieuInUrl(patientId, apiOrigin),
        method: "GET",
        timeoutMs,
        errorLabel: "Lỗi kiểm tra lại trạng thái ký 4 tờ chuyển tuyến",
      }),
      requestHisApi({
        fetchImpl,
        storage,
        bearerToken,
        apiOrigin,
        url: buildChuyenVienListUrl(patientId, apiOrigin),
        method: "GET",
        timeoutMs,
        errorLabel: "Lỗi kiểm tra lại danh sách giấy chuyển tuyến",
      }),
    ]);

    if (!phieuInRes.ok) {
      return {
        verified: false,
        status: fallbackStatus,
      };
    }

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

    const referralList = chuyenVienRes.ok ? chuyenVienRes.data : fallbackReferralList;
    const refreshedStatus = extractFourFormStatuses({
      phieuInPayload: phieuInRes.json,
      referralList,
    });

    return {
      verified: areCompletedFormsVerified(refreshedStatus, completedForms),
      status: refreshedStatus,
    };
  } catch {
    return {
      verified: false,
      status: fallbackStatus,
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
    patientId,
    patientAddress,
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
  status,
  verified,
  completedForms,
  skippedMissingForms,
}) {
  if (status === "already_signed") {
    return "Cả 4 tờ chuyển tuyến (P036, P060, P1324, P054) đã được gán ký.";
  }

  const skippedSuffix =
    skippedMissingForms.length > 0
      ? ` (Bỏ qua tờ chưa phát sinh: ${skippedMissingForms.join(", ")})`
      : "";

  if (status === "already_signed_available") {
    return `Các tờ chuyển tuyến hiện có đã được gán ký trước đó.${skippedSuffix}`;
  }

  const completedText = formatCompletedSummary(completedForms);
  return verified
    ? `Đã gán ký thành công: ${completedText}.${skippedSuffix}`
    : `Đã gửi yêu cầu gán ký: ${completedText}.${skippedSuffix}`;
}

function buildFailureResponse({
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
 * Fetches read-only patient address (`diaChi`), existing `nb-chuyen-vien` slip metadata,
 * and aggregated 4-form signing status (`P036`, `P060`, `P1324`, `P054`) without server writes.
 *
 * @param {string | number} nbDotDieuTriId
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   storage?: chrome.storage.StorageArea,
 *   timeoutMs?: number,
 *   nowMs?: number,
 *   clockSkewMs?: number,
 *   apiOrigin?: string,
 *   webOrigin?: string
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

  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin });
  if (!auth.ok) {
    return auth;
  }

  const context = await fetchReferralContext({
    fetchImpl,
    storage,
    bearerToken: auth.bearerToken,
    patientId,
    apiOrigin,
    timeoutMs,
  });
  if (!context.ok) {
    return context.error;
  }

  return {
    ok: true,
    data: {
      patientId,
      patientAddress: context.patientAddress,
      ...context.status,
    },
  };
}

async function executeSignReferralFourForms(patientId, options, deps) {
  const {
    fetchImpl = globalThis.fetch,
    storage = chrome?.storage?.session,
    settingsStorage = chrome?.storage?.local,
    runtime = chrome?.runtime,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    nowMs,
    clockSkewMs,
  } = deps;
  const { apiOrigin, webOrigin } = resolveReferralOrigins(deps);
  const safeOptions = isPlainObject(options) ? options : {};

  // Step 1: Auth, Settings & 4-Form Context
  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin });
  if (!auth.ok) {
    return auth;
  }
  const { bearerToken, signer: jwtSigner } = auth;

  const baseSettings = isPlainObject(safeOptions.settings)
    ? sanitizeDischargeSettings(safeOptions.settings)
    : await loadDischargeSettings({ storage: settingsStorage, runtime });

  const context = await fetchReferralContext({
    fetchImpl,
    storage,
    bearerToken,
    patientId,
    apiOrigin,
    timeoutMs,
  });
  if (!context.ok) {
    return context.error;
  }

  const { patientAddress } = context;
  let currentStatus = context.status;

  if (currentStatus.allFourSigned === true) {
    return {
      ok: true,
      status: "already_signed",
      verified: true,
      data: buildResultData({
        patientId,
        patientAddress,
        status: currentStatus,
        completedForms: [],
        alreadySignedForms: REFERRAL_FOUR_FORM_SPECS.map((spec) => spec.formCode),
        skippedMissingForms: [],
        assignedDirectorSigner: null,
        loggedInSigner: jwtSigner,
      }),
      message: buildFourFormSuccessMessage({
        status: "already_signed",
        verified: true,
        completedForms: [],
        skippedMissingForms: [],
      }),
    };
  }

  // Step 2: Partition Group 1 (P036, all unsigned P060, P1324) & Pre-flight dsQuyenKyId=3
  const completedForms = [];
  const alreadySignedForms = [];
  const skippedMissingForms = [];
  const group1Tasks = [];

  for (const spec of REFERRAL_FOUR_FORM_SPECS) {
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
    const permRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: buildLoginPermissionCatalogUrl(apiOrigin),
      method: "GET",
      timeoutMs,
      errorLabel: `Lỗi kiểm tra danh sách bác sĩ có quyền ký cấp 1 (dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID})`,
    });
    if (!permRes.ok) {
      return buildFailureResponse({
        code: permRes.code,
        hisCode: permRes.hisCode,
        failedForm: firstUnsignedGroup1Code,
        reason: permRes.message,
        completedForms,
        alreadySignedForms,
        skippedMissingForms,
        patientId,
        patientAddress,
        status: currentStatus,
        assignedDirectorSigner: null,
        loggedInSigner: jwtSigner,
      });
    }

    const loginLookup = resolveLoggedInSignerFromPermissionCatalog(permRes.data, jwtSigner);
    if (!loginLookup.ok) {
      return buildFailureResponse({
        code: loginLookup.code,
        failedForm: firstUnsignedGroup1Code,
        reason: loginLookup.message,
        completedForms,
        alreadySignedForms,
        skippedMissingForms,
        patientId,
        patientAddress,
        status: currentStatus,
        assignedDirectorSigner: null,
        loggedInSigner: jwtSigner,
      });
    }
    verifiedLoginSigner = loginLookup.signer;
  }

  // Sequential Group 1 execution
  for (const task of group1Tasks) {
    const { spec, soPhieu } = task;
    if (spec.multiItem && !soPhieu) {
      const refreshed = await refreshFourFormStatus({
        fetchImpl,
        storage,
        bearerToken,
        patientId,
        apiOrigin,
        timeoutMs,
        fallbackStatus: currentStatus,
        completedForms,
      });
      return buildFailureResponse({
        code: "API_ERROR",
        failedForm: spec.formCode,
        failedSoPhieu: null,
        reason: `Thiếu mã số phiếu (soPhieu) cho ${spec.formCode} (${spec.label}).`,
        completedForms,
        alreadySignedForms,
        skippedMissingForms,
        patientId,
        patientAddress,
        status: refreshed.status,
        assignedDirectorSigner: null,
        loggedInSigner: jwtSigner,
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
      const refreshed = AUTH_ERROR_CODES.has(stepRes.code)
        ? { status: currentStatus }
        : await refreshFourFormStatus({
            fetchImpl,
            storage,
            bearerToken,
            patientId,
            apiOrigin,
            timeoutMs,
            fallbackStatus: currentStatus,
            completedForms,
          });

      return buildFailureResponse({
        code: stepRes.code,
        hisCode: stepRes.hisCode,
        failedForm: spec.formCode,
        failedSoPhieu: spec.multiItem ? soPhieu : null,
        reason: stepRes.message,
        completedForms,
        alreadySignedForms,
        skippedMissingForms,
        patientId,
        patientAddress,
        status: refreshed.status,
        assignedDirectorSigner: null,
        loggedInSigner: jwtSigner,
      });
    }

    completedForms.push({
      formCode: spec.formCode,
      label: spec.label,
      soPhieu: spec.multiItem ? soPhieu : null,
      baoCaoDaInId: stepRes.baoCaoDaInId,
      trinhKyId: stepRes.trinhKyId,
      nguoiKyId: verifiedLoginSigner.id,
    });
  }

  // Step 3: Group 2 — P054 (Option A: dsQuyenKyId=2202 checked ONLY immediately before P054)
  const p054Spec = REFERRAL_FOUR_FORM_SPECS.find((spec) => spec.formCode === REFERRAL_FORM_CODE);
  const p054State = currentStatus.forms?.[REFERRAL_FORM_CODE];
  let kcvSigner = null;

  if (p054State?.exists && p054State?.signed) {
    alreadySignedForms.push(REFERRAL_FORM_CODE);
  } else if (!currentStatus.hasExistingReferral || currentStatus.chuyenVienId == null) {
    const refreshed =
      completedForms.length > 0
        ? await refreshFourFormStatus({
            fetchImpl,
            storage,
            bearerToken,
            patientId,
            apiOrigin,
            timeoutMs,
            fallbackStatus: currentStatus,
            completedForms,
          })
        : { status: currentStatus };

    return buildFailureResponse({
      code: "REFERRAL_NOT_CREATED",
      failedForm: REFERRAL_FORM_CODE,
      failedSoPhieu: null,
      reason:
        "Chưa tạo Giấy chuyển tuyến (P054) trên HIS nên chưa gán ký được P054. Vui lòng tạo Giấy chuyển tuyến trên HIS rồi bấm lại.",
      completedForms,
      alreadySignedForms,
      skippedMissingForms,
      patientId,
      patientAddress,
      status: refreshed.status,
      assignedDirectorSigner: null,
      loggedInSigner: jwtSigner,
    });
  } else {
    const kcvRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: buildKcvCatalogUrl(apiOrigin),
      method: "GET",
      timeoutMs,
      errorLabel: "Lỗi kiểm tra danh sách bác sĩ có quyền ký chuyển tuyến (KCV)",
    });

    if (!kcvRes.ok) {
      const refreshed =
        completedForms.length > 0 && !AUTH_ERROR_CODES.has(kcvRes.code)
          ? await refreshFourFormStatus({
              fetchImpl,
              storage,
              bearerToken,
              patientId,
              apiOrigin,
              timeoutMs,
              fallbackStatus: currentStatus,
              completedForms,
            })
          : { status: currentStatus };

      return buildFailureResponse({
        code: kcvRes.code,
        hisCode: kcvRes.hisCode,
        failedForm: REFERRAL_FORM_CODE,
        failedSoPhieu: null,
        reason: kcvRes.message,
        completedForms,
        alreadySignedForms,
        skippedMissingForms,
        patientId,
        patientAddress,
        status: refreshed.status,
        assignedDirectorSigner: null,
        loggedInSigner: jwtSigner,
      });
    }

    const kcvLookup = resolveReferralSignerFromCatalog(kcvRes.data, baseSettings);
    if (!kcvLookup.ok) {
      const refreshed =
        completedForms.length > 0
          ? await refreshFourFormStatus({
              fetchImpl,
              storage,
              bearerToken,
              patientId,
              apiOrigin,
              timeoutMs,
              fallbackStatus: currentStatus,
              completedForms,
            })
          : { status: currentStatus };

      return buildFailureResponse({
        code: kcvLookup.code,
        failedForm: REFERRAL_FORM_CODE,
        failedSoPhieu: null,
        reason: kcvLookup.message,
        completedForms,
        alreadySignedForms,
        skippedMissingForms,
        patientId,
        patientAddress,
        status: refreshed.status,
        assignedDirectorSigner: null,
        loggedInSigner: jwtSigner,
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
      const refreshed = AUTH_ERROR_CODES.has(p054StepRes.code)
        ? { status: currentStatus }
        : await refreshFourFormStatus({
            fetchImpl,
            storage,
            bearerToken,
            patientId,
            apiOrigin,
            timeoutMs,
            fallbackStatus: currentStatus,
            completedForms,
          });

      return buildFailureResponse({
        code: p054StepRes.code,
        hisCode: p054StepRes.hisCode,
        failedForm: REFERRAL_FORM_CODE,
        failedSoPhieu: null,
        reason: p054StepRes.message,
        completedForms,
        alreadySignedForms,
        skippedMissingForms,
        patientId,
        patientAddress,
        status: refreshed.status,
        assignedDirectorSigner: kcvSigner,
        loggedInSigner: jwtSigner,
      });
    }

    completedForms.push({
      formCode: REFERRAL_FORM_CODE,
      label: p054Spec.label,
      soPhieu: currentStatus.soPhieu ?? null,
      baoCaoDaInId: p054StepRes.baoCaoDaInId,
      trinhKyId: p054StepRes.trinhKyId,
      nguoiKyId: kcvSigner.id,
    });
  }

  // Step 4: Final Post-Check & Return
  if (completedForms.length === 0) {
    return {
      ok: true,
      status: "already_signed_available",
      verified: true,
      data: buildResultData({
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
  });

  const finalStatus = skippedMissingForms.length > 0 ? "signed_available" : "signed_all";

  return {
    ok: true,
    status: finalStatus,
    verified: refreshed.verified,
    data: buildResultData({
      patientId,
      patientAddress,
      status: refreshed.status,
      completedForms,
      alreadySignedForms,
      skippedMissingForms,
      assignedDirectorSigner: kcvSigner,
      loggedInSigner: jwtSigner,
    }),
    message: buildFourFormSuccessMessage({
      status: finalStatus,
      verified: refreshed.verified,
      completedForms,
      skippedMissingForms,
    }),
  };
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
      return await executeSignReferralFourForms(patientId, options, deps);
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
