import {
  COVER_SHEET_API_PATH,
  COVER_SHEET_EDITOR_QUERY_DEFAULTS,
  COVER_SHEET_FORM_CODE,
  COVER_SHEET_REPORT_ID,
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  MUC_B_API_PATH,
  MUC_B_FORM_CODE,
  MUC_B_PHIEU_IN_QUERY,
  MUC_B_REPORT_ID,
  PHIEU_IN_QUERY,
} from "../shared/constants.js";
import { decodeJwtSigner } from "../shared/jwt-decoder.js";
import { resolveHisOriginContext } from "../shared/url-parser.js";
import {
  buildCoverSheetEditorUrl,
  buildCoverSheetPutPayload,
  buildMucAEditorUrl,
  buildMucBEditorUrl,
  buildMucBPutPayload,
  buildMucBTrinhKyPayload,
  buildTrinhKyPayload,
  extractCoverSheetSignStatus,
  extractMucASignStatus,
  extractMucBSignStatus,
  flattenMucBDuLieu,
  isPlainObject,
  selectCoverSheetForm,
  selectMucAForm,
  selectMucBForm,
} from "../shared/cover-sheet-domain.js";
import { clearBearerToken, readBearerToken } from "./his-api-service.js";

const DEFAULT_TIMEOUT_MS = 10_000;
const defaultInFlightMap = new Map();
const PERMISSION_ERROR_REGEX = /quyền ký|chức vụ|không có quyền|không được phép|qk003/i;
const AUTH_ERROR_CODES = new Set(["UNAUTHORIZED", "NO_TOKEN", "INVALID_TOKEN"]);

function invalidPatientIdResult() {
  return {
    ok: false,
    code: "INVALID_PATIENT_ID",
    message: "Mã đợt điều trị không hợp lệ.",
  };
}

function noTokenResult() {
  return {
    ok: false,
    code: "NO_TOKEN",
    message:
      "Chưa lấy được phiên đăng nhập. Vui lòng F5 tải lại trang HIS để lấy phiên đăng nhập mới.",
  };
}

function unauthorizedResult() {
  return {
    ok: false,
    code: "UNAUTHORIZED",
    message:
      "Phiên đăng nhập đã hết hạn. Vui lòng F5 tải lại trang HIS để lấy phiên đăng nhập mới.",
  };
}

function invalidTokenResult() {
  return {
    ok: false,
    code: "INVALID_TOKEN",
    message: "Phiên đăng nhập không hợp lệ. Vui lòng F5 tải lại trang HIS để lấy phiên mới.",
  };
}

function noCoverSheetFormResult() {
  return {
    ok: false,
    code: "NO_COVER_SHEET_FORM",
    message: "Bệnh nhân chưa có Tờ bìa bệnh án Ngoại khoa [HC] (P478).",
  };
}

function normalizePatientId(nbDotDieuTriId) {
  const patientId = String(nbDotDieuTriId ?? "").trim();
  return /^\d+$/.test(patientId) ? patientId : null;
}

function resolveServiceOrigins({ apiOrigin, webOrigin } = {}) {
  const apiCtx = apiOrigin ? resolveHisOriginContext(apiOrigin) : null;
  const webCtx = webOrigin ? resolveHisOriginContext(webOrigin) : null;
  const resolvedApiOrigin =
    apiCtx?.apiOrigin ??
    (typeof apiOrigin === "string" && apiOrigin.trim()
      ? apiOrigin.trim().replace(/\/+$/, "")
      : null) ??
    webCtx?.apiOrigin ??
    HIS_API_ORIGIN;
  const resolvedWebOrigin =
    webCtx?.webOrigin ??
    (typeof webOrigin === "string" && webOrigin.trim()
      ? webOrigin.trim().replace(/\/+$/, "")
      : null) ??
    apiCtx?.webOrigin ??
    HIS_WEB_ORIGIN;
  return {
    apiOrigin: resolvedApiOrigin,
    webOrigin: resolvedWebOrigin,
  };
}

function mapHisBusinessErrorCode(json) {
  const message = typeof json?.message === "string" ? json.message : "";
  if (json?.code === 403 || PERMISSION_ERROR_REGEX.test(message)) {
    return "SIGNING_PERMISSION_DENIED";
  }
  return "HIS_BUSINESS_ERROR";
}

function mapFetchException(error) {
  if (error?.name === "AbortError" || error?.name === "TimeoutError") {
    return {
      ok: false,
      code: "TIMEOUT",
      message: "Quá thời gian chờ phản hồi từ máy chủ HIS.",
    };
  }
  return {
    ok: false,
    code: "FETCH_ERROR",
    message: error?.message || "Không thể kết nối tới máy chủ HIS.",
  };
}

/**
 * Builds the `GET /api/his/v1/nb-benh-an-to-bia/{id}?...` URL matching HIS Editor parameters.
 *
 * @param {string | number} patientId
 * @param {object | null} [formMeta]
 * @param {string} [apiOrigin]
 * @returns {string}
 */
export function buildEditorGetUrl(patientId, formMeta = null, apiOrigin = HIS_API_ORIGIN) {
  const { apiOrigin: resolvedApiOrigin } = resolveServiceOrigins({ apiOrigin });
  const normalizedPatientId = String(patientId ?? "").trim();
  const query = new URLSearchParams({
    maManHinh: COVER_SHEET_EDITOR_QUERY_DEFAULTS.maManHinh,
    maViTri: COVER_SHEET_EDITOR_QUERY_DEFAULTS.maViTri,
    chiDinhTuLoaiDichVu: COVER_SHEET_EDITOR_QUERY_DEFAULTS.chiDinhTuLoaiDichVu,
    kySo: String(formMeta?.kySo ?? COVER_SHEET_EDITOR_QUERY_DEFAULTS.kySo),
    maPhieuKy:
      typeof formMeta?.maPhieu === "string" && formMeta.maPhieu.trim() !== ""
        ? formMeta.maPhieu.trim()
        : COVER_SHEET_FORM_CODE,
    nbDotDieuTriId: normalizedPatientId,
    baoCaoId: String(formMeta?.baoCaoId ?? COVER_SHEET_REPORT_ID),
    khongIn: String(formMeta?.khongIn ?? COVER_SHEET_EDITOR_QUERY_DEFAULTS.khongIn),
  });

  return `${resolvedApiOrigin}/${COVER_SHEET_API_PATH}/${encodeURIComponent(normalizedPatientId)}?${query.toString()}`;
}

/**
 * Builds the `GET /api/his/v1/nb-benh-an-muc-b/{id}?...` URL matching HIS Editor parameters.
 *
 * @param {string | number} patientId
 * @param {object | null} [formMeta]
 * @param {string} [apiOrigin]
 * @returns {string}
 */
export function buildMucBEditorGetUrl(patientId, formMeta = null, apiOrigin = HIS_API_ORIGIN) {
  const { apiOrigin: resolvedApiOrigin } = resolveServiceOrigins({ apiOrigin });
  const normalizedPatientId = String(patientId ?? "").trim();
  const query = new URLSearchParams({
    baoCaoId: String(formMeta?.baoCaoId ?? MUC_B_REPORT_ID),
    maManHinh: COVER_SHEET_EDITOR_QUERY_DEFAULTS.maManHinh,
    maViTri: COVER_SHEET_EDITOR_QUERY_DEFAULTS.maViTri,
    chiDinhTuLoaiDichVu: COVER_SHEET_EDITOR_QUERY_DEFAULTS.chiDinhTuLoaiDichVu,
    kySo: String(formMeta?.kySo ?? COVER_SHEET_EDITOR_QUERY_DEFAULTS.kySo),
    maPhieuKy:
      typeof formMeta?.maPhieu === "string" && formMeta.maPhieu.trim() !== ""
        ? formMeta.maPhieu.trim()
        : MUC_B_FORM_CODE,
    nbDotDieuTriId: normalizedPatientId,
    khongIn: String(formMeta?.khongIn ?? COVER_SHEET_EDITOR_QUERY_DEFAULTS.khongIn),
  });

  return `${resolvedApiOrigin}/${MUC_B_API_PATH}/${encodeURIComponent(normalizedPatientId)}?${query.toString()}`;
}

/**
 * Reads the stored Bearer token for `apiOrigin` and validates its JWT signer claims and expiry.
 *
 * @param {chrome.storage.StorageArea} [storage]
 * @param {{ nowMs?: number, clockSkewMs?: number, apiOrigin?: string }} [options]
 * @returns {Promise<
 *   | { ok: true, bearerToken: string, signer: object }
 *   | { ok: false, code: string, message: string }
 * >}
 */
export async function readValidatedSigner(
  storage = chrome?.storage?.session,
  { nowMs, clockSkewMs, apiOrigin = HIS_API_ORIGIN } = {}
) {
  const { apiOrigin: resolvedApiOrigin } = resolveServiceOrigins({ apiOrigin });
  const bearerToken = await readBearerToken(storage, resolvedApiOrigin);
  if (!bearerToken) {
    return noTokenResult();
  }

  const decoded = decodeJwtSigner(bearerToken, { nowMs, clockSkewMs });
  if (!decoded.ok) {
    return invalidTokenResult();
  }

  if (decoded.signer.isExpired) {
    await clearBearerToken(storage, resolvedApiOrigin);
    return unauthorizedResult();
  }

  return {
    ok: true,
    bearerToken,
    signer: decoded.signer,
  };
}

/**
 * Executes an authenticated HIS HTTP request with AbortController timeout,
 * per-origin 401/403 token eviction, safe text-before-JSON parsing (accepting empty `200 OK`),
 * and HIS `code !== 0` business error checking.
 *
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   storage?: chrome.storage.StorageArea,
 *   bearerToken?: string,
 *   apiOrigin?: string,
 *   url: string,
 *   method?: string,
 *   headers?: Record<string, string>,
 *   body?: string,
 *   timeoutMs?: number,
 *   errorLabel?: string,
 *   defaultPermissionMessage?: string
 * }} params
 * @returns {Promise<object>}
 */
export async function requestHisApi({
  fetchImpl = globalThis.fetch,
  storage = chrome?.storage?.session,
  bearerToken,
  apiOrigin,
  url,
  method = "GET",
  headers = {},
  body,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  errorLabel = "Lỗi gọi máy chủ HIS",
  defaultPermissionMessage = "Tài khoản hiện tại không có quyền ký (QK003) Tờ bìa bệnh án.",
}) {
  const resolvedApiOrigin = apiOrigin
    ? resolveServiceOrigins({ apiOrigin }).apiOrigin
    : resolveHisOriginContext(url)?.apiOrigin ?? HIS_API_ORIGIN;
  const token = bearerToken || (await readBearerToken(storage, resolvedApiOrigin));
  if (!token) {
    return noTokenResult();
  }

  const mergedHeaders = {
    Accept: "application/json, text/plain, */*",
    ...headers,
    Authorization: `Bearer ${token}`,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(url, {
      method,
      headers: mergedHeaders,
      body,
      signal: controller.signal,
    });

    if (res.status === 401 || res.status === 403) {
      await clearBearerToken(storage, resolvedApiOrigin);
      return unauthorizedResult();
    }

    const rawText = await res.text();
    const trimmedText = rawText.trim();

    if (!trimmedText) {
      if (!res.ok) {
        return {
          ok: false,
          code: "API_ERROR",
          status: res.status,
          message: `${errorLabel} (HTTP ${res.status}).`,
        };
      }
      return {
        ok: true,
        status: res.status,
        json: null,
        data: null,
        isEmpty: true,
      };
    }

    let parsedJson = null;
    try {
      parsedJson = JSON.parse(trimmedText);
    } catch {
      if (!res.ok) {
        return {
          ok: false,
          code: "API_ERROR",
          status: res.status,
          message: `${errorLabel} (HTTP ${res.status}).`,
        };
      }
      return {
        ok: false,
        code: "INVALID_RESPONSE",
        message: `${errorLabel}: Phản hồi JSON từ máy chủ HIS không hợp lệ.`,
      };
    }

    if (!res.ok) {
      const apiMessage =
        typeof parsedJson?.message === "string" && parsedJson.message.trim() !== ""
          ? parsedJson.message.trim()
          : `${errorLabel} (HTTP ${res.status}).`;
      return {
        ok: false,
        code: "API_ERROR",
        status: res.status,
        message: apiMessage,
      };
    }

    if (isPlainObject(parsedJson) && typeof parsedJson.code === "number" && parsedJson.code !== 0) {
      const code = mapHisBusinessErrorCode(parsedJson);
      const hisMessage =
        typeof parsedJson.message === "string" && parsedJson.message.trim() !== ""
          ? parsedJson.message.trim()
          : code === "SIGNING_PERMISSION_DENIED"
            ? defaultPermissionMessage
            : `${errorLabel} (mã lỗi HIS: ${parsedJson.code}).`;
      return {
        ok: false,
        code,
        hisCode: parsedJson.code,
        message: hisMessage,
      };
    }

    const data =
      isPlainObject(parsedJson) && "data" in parsedJson ? parsedJson.data : parsedJson;

    return {
      ok: true,
      status: res.status,
      json: parsedJson,
      data,
      isEmpty: false,
    };
  } catch (error) {
    return mapFetchException(error);
  } finally {
    clearTimeout(timer);
  }
}

function buildPhieuInUrl(patientId, apiOrigin = HIS_API_ORIGIN, query = PHIEU_IN_QUERY) {
  return `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/phieu-in/${encodeURIComponent(patientId)}?${query}`;
}

async function fetchPhieuInWithMucBFallback({
  fetchImpl,
  storage,
  bearerToken,
  patientId,
  apiOrigin,
  timeoutMs,
  includeMucB = true,
  includeMucA = true,
  errorLabel = "Lỗi tải danh sách phiếu in",
}) {
  const phieuInRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: buildPhieuInUrl(patientId, apiOrigin, PHIEU_IN_QUERY),
    method: "GET",
    timeoutMs,
    errorLabel,
  });
  if (!phieuInRes.ok) {
    return { ok: false, error: phieuInRes };
  }

  let formMeta = selectCoverSheetForm(phieuInRes.json);
  let mucBMeta = includeMucB ? selectMucBForm(phieuInRes.json) : null;
  let mucAMeta = includeMucA ? selectMucAForm(phieuInRes.json) : null;

  if ((includeMucB && !mucBMeta) || (includeMucA && !mucAMeta)) {
    const fallbackRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: buildPhieuInUrl(patientId, apiOrigin, MUC_B_PHIEU_IN_QUERY),
      method: "GET",
      timeoutMs,
      errorLabel,
    });
    if (fallbackRes.ok) {
      if (includeMucB && !mucBMeta) {
        mucBMeta = selectMucBForm(fallbackRes.json);
      }
      if (includeMucA && !mucAMeta) {
        mucAMeta = selectMucAForm(fallbackRes.json);
      }
      if (!formMeta) {
        formMeta = selectCoverSheetForm(fallbackRes.json);
      }
    } else if (AUTH_ERROR_CODES.has(fallbackRes.code)) {
      return { ok: false, error: fallbackRes };
    }
  }

  return {
    ok: true,
    formMeta,
    mucBMeta,
    mucAMeta,
  };
}

function buildMucAState(patientId, mucAMeta, webOrigin) {
  if (!mucAMeta) {
    return {
      exists: false,
      status: "missing_form",
      signed: false,
      trangThai: null,
      lichSuKyId: null,
      signerName: null,
      signerId: null,
      fileTruocKy: null,
      fileSauKy: null,
      quyenKyTiepTheoId: null,
      editorUrl: buildMucAEditorUrl(patientId, null, webOrigin),
    };
  }

  const signStatus = extractMucASignStatus(mucAMeta);
  return {
    exists: true,
    status: signStatus.signed ? "signed" : "unsigned",
    ...signStatus,
    editorUrl: buildMucAEditorUrl(patientId, mucAMeta, webOrigin),
  };
}

function createMissingMucBState(patientId, webOrigin) {
  return {
    exists: false,
    status: "missing_form",
    signed: false,
    trangThai: null,
    lichSuKyId: null,
    signerName: null,
    signerId: null,
    fileTruocKy: null,
    fileSauKy: null,
    quyenKyTiepTheoId: null,
    editorUrl: buildMucBEditorUrl(patientId, null, webOrigin),
  };
}

function buildPartialMucBFailure({
  patientId,
  signer,
  coverSheetResult,
  mucBError,
  mucBEditorUrl,
  mucA,
}) {
  const coverSheetPhaseText =
    coverSheetResult.status === "already_signed" ? "đã ký trước đó" : "đã xử lý";
  const mucBMessage = mucBError?.message || "Lỗi xử lý Mục B (P116).";

  return {
    ok: false,
    partial: true,
    code: mucBError?.code || "API_ERROR",
    ...(mucBError?.hisCode !== undefined ? { hisCode: mucBError.hisCode } : {}),
    message: `Tờ bìa BA (P478): ${coverSheetPhaseText}. Mục B (P116): ${mucBMessage}`,
    data: {
      patientId,
      ...coverSheetResult,
      currentSigner: signer,
      coverSheet: coverSheetResult,
      mucB: {
        exists: true,
        ok: false,
        signed: false,
        code: mucBError?.code || "API_ERROR",
        message: mucBMessage,
        editorUrl: mucBEditorUrl,
      },
      mucA,
      allSigned: false,
    },
  };
}

function buildCombinedSuccessMessage({ coverSheetResult, mucBOutcome, verified }) {
  const p478Already = coverSheetResult.status === "already_signed";
  const mucBExists = Boolean(mucBOutcome?.exists);
  const mucBAlready = mucBOutcome?.status === "already_signed";

  if (p478Already && (!mucBExists || mucBAlready)) {
    if (mucBExists) {
      return "Tờ bìa bệnh án (P478) và Mục B (P116) đều đã được gán ký trước đó.";
    }
    return coverSheetResult.signerName
      ? `Tờ bìa bệnh án đã được gán ký trước đó (${coverSheetResult.signerName}).`
      : "Tờ bìa bệnh án đã được gán ký trước đó.";
  }

  if (coverSheetResult.status === "assigned" && mucBOutcome?.status === "assigned") {
    return verified
      ? "Đã gán ký Tờ bìa bệnh án (P478) và Mục B (P116) thành công."
      : "Đã gửi yêu cầu gán ký Tờ bìa bệnh án (P478) và Mục B (P116).";
  }

  if (p478Already && mucBOutcome?.status === "assigned") {
    return verified
      ? "Tờ bìa BA (P478) đã ký trước đó. Đã gán ký Mục B (P116) thành công."
      : "Tờ bìa BA (P478) đã ký trước đó. Đã gửi yêu cầu gán ký Mục B (P116).";
  }

  if (coverSheetResult.status === "assigned" && mucBAlready) {
    return verified
      ? "Đã gán ký Tờ bìa BA (P478) thành công (Mục B P116 đã ký trước đó)."
      : "Đã gửi yêu cầu gán ký Tờ bìa BA (P478) (Mục B P116 đã ký trước đó).";
  }

  return verified
    ? "Đã gán ký Tờ bìa bệnh án thành công."
    : "Đã gửi yêu cầu gán ký Tờ bìa bệnh án.";
}

/**
 * Fetches read-only `P478` cover sheet and `P116` Mục B status plus logged-in signer metadata.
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
export async function getCoverSheetStatus(nbDotDieuTriId, deps = {}) {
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
  const { apiOrigin, webOrigin } = resolveServiceOrigins(deps);

  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin });
  if (!auth.ok) {
    return auth;
  }

  const phieuInData = await fetchPhieuInWithMucBFallback({
    fetchImpl,
    storage,
    bearerToken: auth.bearerToken,
    patientId,
    apiOrigin,
    timeoutMs,
    includeMucB: true,
    includeMucA: true,
    errorLabel: "Lỗi tải danh sách phiếu in",
  });
  if (!phieuInData.ok) {
    return phieuInData.error;
  }

  const { formMeta, mucBMeta, mucAMeta } = phieuInData;
  if (!formMeta) {
    return noCoverSheetFormResult();
  }

  const editorUrl = buildCoverSheetEditorUrl(patientId, formMeta, webOrigin);
  const signStatus = extractCoverSheetSignStatus({ formMeta });
  const mucB = mucBMeta
    ? {
        exists: true,
        ...extractMucBSignStatus(mucBMeta),
        editorUrl: buildMucBEditorUrl(patientId, mucBMeta, webOrigin),
      }
    : createMissingMucBState(patientId, webOrigin);
  const mucA = buildMucAState(patientId, mucAMeta, webOrigin);

  const allSigned = Boolean(signStatus.signed && (!mucB.exists || mucB.signed));

  return {
    ok: true,
    data: {
      patientId,
      ...signStatus,
      editorUrl,
      currentSigner: auth.signer,
      mucB,
      mucA,
      allSigned,
    },
  };
}

async function runCoverSheetPhase({
  patientId,
  formMeta,
  signer,
  bearerToken,
  fetchImpl,
  storage,
  timeoutMs,
  apiOrigin,
  webOrigin,
  uuidGenerator,
}) {
  const editorUrl = buildCoverSheetEditorUrl(patientId, formMeta, webOrigin);
  const layer1Status = extractCoverSheetSignStatus({ formMeta });
  if (layer1Status.signed) {
    return {
      ok: true,
      result: {
        status: "already_signed",
        ...layer1Status,
        editorUrl,
      },
    };
  }

  const coverSheetGetRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: buildEditorGetUrl(patientId, formMeta, apiOrigin),
    method: "GET",
    headers: { uri: editorUrl },
    timeoutMs,
    errorLabel: "Lỗi tải dữ liệu Tờ bìa bệnh án",
  });
  if (!coverSheetGetRes.ok) {
    return { ok: false, error: coverSheetGetRes };
  }

  const coverSheetData = coverSheetGetRes.data;
  if (!isPlainObject(coverSheetData)) {
    return {
      ok: false,
      error: {
        ok: false,
        code: "API_ERROR",
        message: "Dữ liệu Tờ bìa bệnh án từ máy chủ HIS không hợp lệ.",
      },
    };
  }

  const layer2Status = extractCoverSheetSignStatus({ formMeta, coverSheetData });
  if (layer2Status.signed) {
    return {
      ok: true,
      result: {
        status: "already_signed",
        ...layer2Status,
        editorUrl,
      },
    };
  }

  const {
    payload: putPayload,
    filledPreOp,
    filledPostOp,
    primaryDiagnosisId,
  } = buildCoverSheetPutPayload({
    coverSheetData,
    patientId,
    formMeta,
  });
  const filledDiagnoses = { filledPreOp, filledPostOp, primaryDiagnosisId };

  const putRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: `${apiOrigin}/${COVER_SHEET_API_PATH}/${encodeURIComponent(patientId)}`,
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      uri: editorUrl,
    },
    body: JSON.stringify(putPayload),
    timeoutMs,
    errorLabel: "Lỗi cập nhật Tờ bìa bệnh án",
  });
  if (!putRes.ok) {
    return { ok: false, error: putRes };
  }
  if (!isPlainObject(putRes.data)) {
    return {
      ok: false,
      error: {
        ok: false,
        code: "API_ERROR",
        message: "Dữ liệu Tờ bìa bệnh án trả về sau khi lưu không hợp lệ.",
      },
    };
  }

  const trinhKyPayload = buildTrinhKyPayload({
    savedCoverSheetData: putRes.data,
    patientId,
    formMeta,
    nguoiKyId: signer.nhanVienId,
    uuidGenerator,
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
      uri: editorUrl,
    },
    body: JSON.stringify(trinhKyPayload),
    timeoutMs,
    errorLabel: "Lỗi gán ký Tờ bìa bệnh án",
  });
  if (!trinhKyRes.ok) {
    return { ok: false, error: trinhKyRes };
  }

  const fallbackSignerName = signer.fullName || signer.userName || null;
  return {
    ok: true,
    result: {
      status: "assigned",
      signed: true,
      trangThai: 10,
      lichSuKyId: null,
      signerName: fallbackSignerName,
      signerId: signer.nhanVienId,
      fileTruocKy: null,
      fileSauKy: null,
      editorUrl,
      filledDiagnoses,
    },
  };
}

async function runMucBPhase({
  patientId,
  mucBMeta,
  signer,
  bearerToken,
  fetchImpl,
  storage,
  timeoutMs,
  apiOrigin,
  webOrigin,
}) {
  const mucBEditorUrl = buildMucBEditorUrl(patientId, mucBMeta, webOrigin);
  const layer1Status = extractMucBSignStatus(mucBMeta);
  if (layer1Status.signed) {
    return {
      ok: true,
      result: {
        exists: true,
        status: "already_signed",
        ...layer1Status,
        editorUrl: mucBEditorUrl,
      },
    };
  }

  const mucBGetRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: buildMucBEditorGetUrl(patientId, mucBMeta, apiOrigin),
    method: "GET",
    headers: { uri: mucBEditorUrl },
    timeoutMs,
    errorLabel: "Lỗi tải dữ liệu Mục B - Tổng kết bệnh án",
  });
  if (!mucBGetRes.ok) {
    return { ok: false, error: mucBGetRes, editorUrl: mucBEditorUrl };
  }

  const mucBData = mucBGetRes.data;
  if (!isPlainObject(mucBData)) {
    return {
      ok: false,
      error: {
        ok: false,
        code: "API_ERROR",
        message: "Dữ liệu Mục B - Tổng kết bệnh án từ máy chủ HIS không hợp lệ.",
      },
      editorUrl: mucBEditorUrl,
    };
  }

  const layer2Status = extractMucBSignStatus(mucBMeta, mucBData);
  if (layer2Status.signed) {
    return {
      ok: true,
      result: {
        exists: true,
        status: "already_signed",
        ...layer2Status,
        editorUrl: mucBEditorUrl,
      },
    };
  }

  const mucBPutPayload = buildMucBPutPayload(mucBData, patientId, mucBMeta);
  const mucBPutRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: `${apiOrigin}/${MUC_B_API_PATH}/${encodeURIComponent(patientId)}`,
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      uri: mucBEditorUrl,
    },
    body: JSON.stringify(mucBPutPayload),
    timeoutMs,
    errorLabel: "Lỗi cập nhật Mục B - Tổng kết bệnh án",
  });
  if (!mucBPutRes.ok) {
    return { ok: false, error: mucBPutRes, editorUrl: mucBEditorUrl };
  }
  if (!isPlainObject(mucBPutRes.data)) {
    return {
      ok: false,
      error: {
        ok: false,
        code: "API_ERROR",
        message: "Dữ liệu Mục B trả về sau khi lưu không hợp lệ.",
      },
      editorUrl: mucBEditorUrl,
    };
  }

  const trinhKyPayload = buildMucBTrinhKyPayload({
    duLieu: flattenMucBDuLieu(mucBPutRes.data),
    patientId,
    formMeta: mucBMeta,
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
      uri: mucBEditorUrl,
    },
    body: JSON.stringify(trinhKyPayload),
    timeoutMs,
    errorLabel: "Lỗi gán ký Mục B - Tổng kết bệnh án",
    defaultPermissionMessage:
      "Tài khoản hiện tại không có quyền ký Mục B - Tổng kết bệnh án (P116).",
  });
  if (!trinhKyRes.ok) {
    return { ok: false, error: trinhKyRes, editorUrl: mucBEditorUrl };
  }

  const fallbackSignerName = signer.fullName || signer.userName || null;
  return {
    ok: true,
    result: {
      exists: true,
      status: "assigned",
      signed: true,
      trangThai: 10,
      lichSuKyId: null,
      signerName: fallbackSignerName,
      signerId: signer.nhanVienId,
      fileTruocKy: null,
      fileSauKy: null,
      quyenKyTiepTheoId: mucBMeta.quyenKyTiepTheoId ?? null,
      editorUrl: mucBEditorUrl,
    },
  };
}

async function executeAssignCoverSheetSigner(patientId, deps) {
  const {
    fetchImpl = globalThis.fetch,
    storage = chrome?.storage?.session,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    nowMs,
    clockSkewMs,
    uuidGenerator,
    includeMucB = true,
  } = deps;
  const { apiOrigin, webOrigin } = resolveServiceOrigins(deps);

  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs, apiOrigin });
  if (!auth.ok) {
    return auth;
  }
  const { bearerToken, signer } = auth;

  // Step 1: GET phieu-in (with 201 fallback for P116 Mục B / P123 Mục A when needed)
  const phieuInData = await fetchPhieuInWithMucBFallback({
    fetchImpl,
    storage,
    bearerToken,
    patientId,
    apiOrigin,
    timeoutMs,
    includeMucB,
    includeMucA: true,
    errorLabel: "Lỗi tải danh sách phiếu in",
  });
  if (!phieuInData.ok) {
    return phieuInData.error;
  }

  const { formMeta, mucBMeta, mucAMeta } = phieuInData;
  if (!formMeta) {
    return noCoverSheetFormResult();
  }

  const mucAState = buildMucAState(patientId, mucAMeta, webOrigin);

  // Phase A: P478 Cover Sheet
  const coverSheetPhase = await runCoverSheetPhase({
    patientId,
    formMeta,
    signer,
    bearerToken,
    fetchImpl,
    storage,
    timeoutMs,
    apiOrigin,
    webOrigin,
    uuidGenerator,
  });
  if (!coverSheetPhase.ok) {
    return coverSheetPhase.error;
  }

  let coverSheetResult = coverSheetPhase.result;
  let mucBOutcome = createMissingMucBState(patientId, webOrigin);

  // Phase B: P116 Mục B (unless disabled or absent)
  if (includeMucB && mucBMeta) {
    const mucBPhase = await runMucBPhase({
      patientId,
      mucBMeta,
      signer,
      bearerToken,
      fetchImpl,
      storage,
      timeoutMs,
      apiOrigin,
      webOrigin,
    });
    if (!mucBPhase.ok) {
      return buildPartialMucBFailure({
        patientId,
        signer,
        coverSheetResult,
        mucBError: mucBPhase.error,
        mucBEditorUrl: mucBPhase.editorUrl,
        mucA: mucAState,
      });
    }
    mucBOutcome = mucBPhase.result;
  }

  const p478Assigned = coverSheetResult.status === "assigned";
  const mucBAssigned = mucBOutcome.status === "assigned";
  let verified = false;

  if (p478Assigned || mucBAssigned) {
    const postCheckData = await fetchPhieuInWithMucBFallback({
      fetchImpl,
      storage,
      bearerToken,
      patientId,
      apiOrigin,
      timeoutMs,
      includeMucB: mucBAssigned,
      includeMucA: false,
      errorLabel: "Lỗi kiểm tra lại trạng thái ký Tờ bìa bệnh án",
    });

    if (postCheckData.ok) {
      let p478PostVerified = !p478Assigned;
      let mucBPostVerified = !mucBAssigned;

      if (p478Assigned && postCheckData.formMeta) {
        const postStatus = extractCoverSheetSignStatus({ formMeta: postCheckData.formMeta });
        p478PostVerified = Boolean(postStatus.signed);
        coverSheetResult = {
          ...coverSheetResult,
          ...postStatus,
          signed: true,
          trangThai: postStatus.trangThai ?? 10,
          signerName: postStatus.signerName || coverSheetResult.signerName,
          signerId: postStatus.signerId ?? coverSheetResult.signerId,
          editorUrl: buildCoverSheetEditorUrl(patientId, postCheckData.formMeta, webOrigin),
        };
      }

      if (mucBAssigned && postCheckData.mucBMeta) {
        const postMucBStatus = extractMucBSignStatus(postCheckData.mucBMeta);
        mucBPostVerified = Boolean(postMucBStatus.signed);
        mucBOutcome = {
          ...mucBOutcome,
          ...postMucBStatus,
          exists: true,
          signed: true,
          trangThai: postMucBStatus.trangThai ?? 10,
          signerName: postMucBStatus.signerName || mucBOutcome.signerName,
          signerId: postMucBStatus.signerId ?? mucBOutcome.signerId,
          editorUrl: buildMucBEditorUrl(patientId, postCheckData.mucBMeta, webOrigin),
        };
      }

      verified = p478PostVerified && mucBPostVerified;
    }
  }

  const allAlreadySigned =
    coverSheetResult.status === "already_signed" &&
    (!mucBOutcome.exists || mucBOutcome.status === "already_signed");

  const topStatus = allAlreadySigned ? "already_signed" : "assigned";
  const allSigned = Boolean(
    coverSheetResult.signed && (!mucBOutcome.exists || mucBOutcome.signed)
  );

  return {
    ok: true,
    status: topStatus,
    ...(topStatus === "assigned" ? { verified } : {}),
    data: {
      patientId,
      signed: coverSheetResult.signed,
      trangThai: coverSheetResult.trangThai,
      lichSuKyId: coverSheetResult.lichSuKyId,
      signerName: coverSheetResult.signerName,
      signerId: coverSheetResult.signerId,
      fileTruocKy: coverSheetResult.fileTruocKy,
      fileSauKy: coverSheetResult.fileSauKy,
      editorUrl: coverSheetResult.editorUrl,
      currentSigner: signer,
      ...(coverSheetResult.filledDiagnoses
        ? { filledDiagnoses: coverSheetResult.filledDiagnoses }
        : {}),
      coverSheet: coverSheetResult,
      mucB: mucBOutcome,
      mucA: mucAState,
      allSigned,
    },
    message: buildCombinedSuccessMessage({
      coverSheetResult,
      mucBOutcome,
      verified,
    }),
  };
}

/**
 * Executes the sequential Level-1 Cover Sheet (`P478`) + Mục B (`P116`) signing workflow
 * with per-patient (and per-origin) in-flight promise deduplication.
 *
 * @param {string | number} nbDotDieuTriId
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   storage?: chrome.storage.StorageArea,
 *   timeoutMs?: number,
 *   nowMs?: number,
 *   clockSkewMs?: number,
 *   uuidGenerator?: () => string,
 *   includeMucB?: boolean,
 *   apiOrigin?: string,
 *   webOrigin?: string,
 *   inFlightMap?: Map<string, Promise<object>>
 * }} [deps]
 * @returns {Promise<object>}
 */
export function assignCoverSheetSigner(nbDotDieuTriId, deps = {}) {
  const patientId = normalizePatientId(nbDotDieuTriId);
  if (!patientId) {
    return Promise.resolve(invalidPatientIdResult());
  }

  const { apiOrigin } = resolveServiceOrigins(deps);
  const lockKey = apiOrigin === HIS_API_ORIGIN ? patientId : `${apiOrigin}::${patientId}`;
  const lockMap = deps.inFlightMap instanceof Map ? deps.inFlightMap : defaultInFlightMap;
  if (lockMap.has(lockKey)) {
    return lockMap.get(lockKey);
  }

  const executionPromise = (async () => {
    await Promise.resolve();
    try {
      return await executeAssignCoverSheetSigner(patientId, deps);
    } finally {
      if (lockMap.get(lockKey) === executionPromise) {
        lockMap.delete(lockKey);
      }
    }
  })();

  lockMap.set(lockKey, executionPromise);
  return executionPromise;
}
