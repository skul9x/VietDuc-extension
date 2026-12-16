import {
  COVER_SHEET_API_PATH,
  COVER_SHEET_EDITOR_QUERY_DEFAULTS,
  COVER_SHEET_FORM_CODE,
  COVER_SHEET_LEVEL2_PERMISSION_ID,
  COVER_SHEET_REPORT_ID,
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  MUC_B_API_PATH,
  MUC_B_FORM_CODE,
  MUC_B_PHIEU_IN_QUERY,
  MUC_B_REPORT_ID,
  PHIEU_IN_QUERY,
  STORAGE_KEYS,
} from "../shared/constants.js";
import { decodeJwtSigner } from "../shared/jwt-decoder.js";
import { resolveHisOriginContext } from "../shared/url-parser.js";
import {
  buildCoverSheetEditorUrl,
  buildCoverSheetLevel2TrinhKyPayload,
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
import { loadDischargeSettings, sanitizeDischargeSettings } from "../shared/discharge-settings.js";
import { resolveReferralSignerFromCatalog } from "../shared/referral-domain.js";
import { clearBearerToken, readBearerToken } from "./his-api-service.js";
import { fetchWithTwoTierCache } from "./session-catalog-cache.js";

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
 * per-origin 401 token eviction, structured 403 FORBIDDEN handling without eviction,
 * safe text-before-JSON parsing (accepting empty `200 OK`),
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

    if (res.status === 401) {
      await clearBearerToken(storage, resolvedApiOrigin);
      return unauthorizedResult();
    }

    if (res.status === 403) {
      let apiMessage = "";
      try {
        if (typeof res.text === "function") {
          const text = (await res.text()).trim();
          if (text) {
            const parsed = JSON.parse(text);
            if (typeof parsed?.message === "string" && parsed.message.trim() !== "") {
              apiMessage = parsed.message.trim();
            }
          }
        } else if (typeof res.json === "function") {
          const parsed = await res.json();
          if (typeof parsed?.message === "string" && parsed.message.trim() !== "") {
            apiMessage = parsed.message.trim();
          }
        }
      } catch {
        // Ignore non-JSON/empty 403 body and fall back to permission message.
      }
      return {
        ok: false,
        code: "FORBIDDEN",
        status: 403,
        message: apiMessage || defaultPermissionMessage || `${errorLabel} (HTTP 403).`,
      };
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

/**
 * Fetches a HIS signing-permission staff catalog (e.g. `dsQuyenKyId=2202` KCV or `3`)
 * via the shared origin-scoped 2-tier cache (Tier-1 RAM + Tier-2 `chrome.storage.session`).
 * Hosted here so both `cover-sheet-service.js` and `referral-service.js` share one cache
 * without circular ESM imports.
 *
 * @param {{
 *   permissionId: number | string,
 *   errorLabel?: string,
 *   fetchImpl?: typeof fetch,
 *   storage?: chrome.storage.StorageArea,
 *   bearerToken?: string | null,
 *   apiOrigin?: string,
 *   timeoutMs?: number,
 *   nowMs?: number
 * }} params
 * @returns {Promise<object>}
 */
function projectPermissionCatalogRows(rawData) {
  const rows = Array.isArray(rawData)
    ? rawData
    : Array.isArray(rawData?.data)
      ? rawData.data
      : null;
  if (!rows) {
    return rawData;
  }
  return rows.map((item) => {
    if (!isPlainObject(item)) {
      return item;
    }
    const projected = {
      id: item.id ?? null,
      ma: typeof item.ma === "string" ? item.ma : "",
      ten: typeof item.ten === "string" ? item.ten : "",
    };
    if (typeof item.taiKhoan === "string" && item.taiKhoan.trim() !== "") {
      projected.taiKhoan = item.taiKhoan;
    }
    return projected;
  });
}

export function fetchPermissionCatalogWithCache({
  permissionId,
  errorLabel,
  fetchImpl,
  storage,
  bearerToken,
  apiOrigin = HIS_API_ORIGIN,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  nowMs,
}) {
  const cacheKey = `${STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX}${apiOrigin}::${permissionId}`;
  return fetchWithTwoTierCache({
    storage,
    cacheKey,
    apiOrigin,
    bearerToken,
    nowMs,
    fetcher: async (token) => {
      const res = await requestHisApi({
        fetchImpl,
        storage,
        bearerToken: token,
        apiOrigin,
        url: `${apiOrigin}/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=${encodeURIComponent(permissionId)}`,
        method: "GET",
        timeoutMs,
        errorLabel,
      });
      if (!res.ok) {
        return res;
      }
      return {
        ...res,
        data: projectPermissionCatalogRows(res.data),
      };
    },
  });
}

function buildPhieuInUrl(patientId, apiOrigin = HIS_API_ORIGIN, query = PHIEU_IN_QUERY) {
  return `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/phieu-in/${encodeURIComponent(patientId)}?${query}`;
}

export async function fetchPhieuInWithMucBFallback({
  fetchImpl,
  storage,
  bearerToken,
  patientId,
  apiOrigin,
  timeoutMs,
  includeMucB = true,
  includeMucA = true,
  preferQuery = includeMucA && !includeMucB ? "201" : "200",
  errorLabel = "Lỗi tải danh sách phiếu in",
}) {
  const normalizedPrefer = preferQuery === "201" ? "201" : "200";
  const primaryQuery = normalizedPrefer === "201" ? MUC_B_PHIEU_IN_QUERY : PHIEU_IN_QUERY;
  const fallbackQuery = normalizedPrefer === "201" ? PHIEU_IN_QUERY : MUC_B_PHIEU_IN_QUERY;

  const phieuInRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: buildPhieuInUrl(patientId, apiOrigin, primaryQuery),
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
      url: buildPhieuInUrl(patientId, apiOrigin, fallbackQuery),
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

export function buildMucAState(patientId, mucAMeta, webOrigin, editorRecord = null) {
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

  const signStatus = extractMucASignStatus(mucAMeta, editorRecord);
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

function buildPartialCoverSheetFailure({
  patientId,
  signer,
  coverSheetResult,
  level2Error = null,
  mucBOutcome,
  mucBError = null,
  mucA,
}) {
  const parts = [];
  if (level2Error) {
    const l1Text = coverSheetResult.level1Performed ? "đã gán ký" : "đã ký trước đó";
    const l2Msg = level2Error.message || "Lỗi gán ký Cấp 2.";
    parts.push(`Tờ bìa BA (P478) Cấp 1 ${l1Text}, Cấp 2 lỗi: ${l2Msg}`);
    if (mucBError) {
      parts.push(`Mục B (P116) lỗi: ${mucBError.message || "Lỗi xử lý Mục B (P116)."}`);
    } else if (mucBOutcome?.exists) {
      parts.push(
        mucBOutcome.status === "already_signed"
          ? "Mục B (P116): đã ký trước đó"
          : "Mục B (P116): đã gán ký"
      );
    }
  } else if (mucBError) {
    const coverSheetPhaseText =
      coverSheetResult.status === "already_signed" ? "đã ký trước đó" : "đã xử lý";
    const mucBMessage = mucBError.message || "Lỗi xử lý Mục B (P116).";
    parts.push(`Tờ bìa BA (P478): ${coverSheetPhaseText}. Mục B (P116): ${mucBMessage}`);
  }

  const primaryError = level2Error ?? mucBError;

  return {
    ok: false,
    partial: true,
    code: primaryError?.code || "API_ERROR",
    ...(primaryError?.hisCode !== undefined ? { hisCode: primaryError.hisCode } : {}),
    message: parts.join(". "),
    data: {
      patientId,
      ...coverSheetResult,
      currentSigner: signer,
      coverSheet: coverSheetResult,
      mucB: mucBOutcome,
      mucA,
      allSigned: false,
      ...(level2Error ? { level2Error } : {}),
    },
  };
}

function buildCombinedSuccessMessage({ coverSheetResult, mucBOutcome, verified }) {
  const p478Already =
    !coverSheetResult.level1Performed &&
    !coverSheetResult.level2Performed &&
    coverSheetResult.status === "already_signed";
  const mucBExists = Boolean(mucBOutcome?.exists);
  const mucBAlready = mucBOutcome?.status === "already_signed";

  if (p478Already && (!mucBExists || mucBAlready)) {
    if (mucBExists) {
      return "Tờ bìa bệnh án (P478) và Mục B (P116) đều đã được gán ký trước đó.";
    }
    const levelLabel =
      coverSheetResult.requiredLevels >= 2 && coverSheetResult.level2SignerName
        ? `${coverSheetResult.level1SignerName || coverSheetResult.signerName || "C1"} · ${coverSheetResult.level2SignerName}`
        : coverSheetResult.signerName;
    return levelLabel
      ? `Tờ bìa bệnh án đã được gán ký trước đó (${levelLabel}).`
      : "Tờ bìa bệnh án đã được gán ký trước đó.";
  }

  const p478LevelDesc =
    coverSheetResult.level2Performed && !coverSheetResult.level1Performed
      ? "Cấp 2 Tờ bìa BA (P478)"
      : coverSheetResult.requiredLevels >= 2 && !coverSheetResult.level2Skipped
        ? "Tờ bìa bệnh án (P478 — 2 cấp)"
        : "Tờ bìa bệnh án (P478)";

  if (!p478Already && mucBOutcome?.status === "assigned") {
    return verified
      ? `Đã gán ký ${p478LevelDesc} và Mục B (P116) thành công.`
      : `Đã gửi yêu cầu gán ký ${p478LevelDesc} và Mục B (P116).`;
  }

  if (p478Already && mucBOutcome?.status === "assigned") {
    return verified
      ? "Tờ bìa BA (P478) đã ký trước đó. Đã gán ký Mục B (P116) thành công."
      : "Tờ bìa BA (P478) đã ký trước đó. Đã gửi yêu cầu gán ký Mục B (P116).";
  }

  if (!p478Already && mucBAlready) {
    return verified
      ? `Đã gán ký ${p478LevelDesc} thành công (Mục B P116 đã ký trước đó).`
      : `Đã gửi yêu cầu gán ký ${p478LevelDesc} (Mục B P116 đã ký trước đó).`;
  }

  return verified
    ? `Đã gán ký ${p478LevelDesc} thành công.`
    : `Đã gửi yêu cầu gán ký ${p478LevelDesc}.`;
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

  const coverSheet = {
    ...signStatus,
    editorUrl,
  };

  return {
    ok: true,
    data: {
      patientId,
      ...signStatus,
      editorUrl,
      currentSigner: auth.signer,
      coverSheet,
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
  settingsStorage,
  runtime,
  settings,
  timeoutMs,
  nowMs,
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
        level1Performed: false,
        level2Performed: false,
        level2Attempted: false,
        level2Error: null,
      },
    };
  }

  let level1Performed = false;
  let filledDiagnoses = null;
  let currentStatus = layer1Status;

  // Step A: Level 1 (chuKySo: 1, jwt.nhanVienId). Skip completely if already L1 signed (even by another clinician).
  if (!layer1Status.level1Signed) {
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
          level1Performed: false,
          level2Performed: false,
          level2Attempted: false,
          level2Error: null,
        },
      };
    }

    if (layer2Status.level1Signed) {
      currentStatus = layer2Status;
    } else {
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
      filledDiagnoses = { filledPreOp, filledPostOp, primaryDiagnosisId };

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
          uri: editorUrl,
        },
        body: JSON.stringify(trinhKyPayload),
        timeoutMs,
        errorLabel: "Lỗi gán ký Tờ bìa bệnh án",
      });
      if (!trinhKyRes.ok) {
        return { ok: false, error: trinhKyRes };
      }

      level1Performed = true;
      const fallbackL1Name = signer.fullName || signer.userName || null;
      const requiredLevels = layer2Status.requiredLevels;
      const level2Skipped = requiredLevels === 1;
      currentStatus = {
        ...layer2Status,
        level1Signed: true,
        level2Signed: false,
        requiredLevels,
        signedLevelsCount: 1,
        level2Skipped,
        signed: level2Skipped,
        trangThai: 10,
        level1SignerName: fallbackL1Name,
        level1SignerId: signer.nhanVienId,
        signerName: fallbackL1Name,
        signerId: signer.nhanVienId,
      };
    }
  }

  // Skip Level 2 completely (0 KCV catalog calls, 0 L2 calls) if soCapKy === 1 or already L2 signed.
  if (currentStatus.requiredLevels === 1 || currentStatus.level2Signed) {
    return {
      ok: true,
      result: {
        status: level1Performed ? "assigned" : "already_signed",
        ...currentStatus,
        signed: true,
        editorUrl,
        ...(filledDiagnoses ? { filledDiagnoses } : {}),
        level1Performed,
        level2Performed: false,
        level2Attempted: false,
        level2Error: null,
      },
    };
  }

  const partialLevel2Outcome = (
    level2Error,
    { level2Attempted = false, status = currentStatus, assignedDirectorSigner = null } = {}
  ) => ({
    ok: true,
    result: {
      status: level1Performed ? "assigned" : "already_signed",
      ...status,
      level1Signed: true,
      level2Signed: false,
      signed: false,
      signedLevelsCount: 1,
      level1SignerName: status.level1SignerName || currentStatus.level1SignerName,
      level1SignerId: status.level1SignerId ?? currentStatus.level1SignerId,
      signerName: status.signerName || currentStatus.signerName,
      signerId: status.signerId ?? currentStatus.signerId,
      editorUrl,
      ...(filledDiagnoses ? { filledDiagnoses } : {}),
      ...(assignedDirectorSigner ? { assignedDirectorSigner } : {}),
      level1Performed,
      level2Performed: false,
      level2Attempted,
      level2Error,
    },
  });

  // Step B: Level 2 (chuKySo: 2, hospitalDirectorCode, KCV / 2202)
  const settingsPromise = isPlainObject(settings)
    ? Promise.resolve(sanitizeDischargeSettings(settings))
    : loadDischargeSettings({
      storage: settingsStorage ?? globalThis.chrome?.storage?.local,
      runtime,
    });

  const catalogPromise = fetchPermissionCatalogWithCache({
    permissionId: COVER_SHEET_LEVEL2_PERMISSION_ID,
    errorLabel: "Lỗi kiểm tra danh sách bác sĩ có quyền ký Cấp 2 (KCV)",
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    timeoutMs,
    nowMs,
  });

  // Mandatory fresh GET before Level 2 (L1 POST /trinh-ky returns empty 200 OK body; also handles 1/2 resume).
  const l2GetPromise = requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    apiOrigin,
    url: buildEditorGetUrl(patientId, formMeta, apiOrigin),
    method: "GET",
    headers: { uri: editorUrl },
    timeoutMs,
    errorLabel: "Lỗi tải lại dữ liệu Tờ bìa bệnh án (Cấp 2)",
  });

  const [resolvedSettings, catalogRes, l2GetRes] = await Promise.all([
    settingsPromise,
    catalogPromise,
    l2GetPromise,
  ]);

  const stepBAuthError =
    [catalogRes, l2GetRes].find((res) => !res.ok && AUTH_ERROR_CODES.has(res.code)) ?? null;
  if (stepBAuthError) {
    return { ok: false, fatalAuth: true, error: stepBAuthError };
  }

  if (!catalogRes.ok) {
    return partialLevel2Outcome(catalogRes);
  }

  const directorLookup = resolveReferralSignerFromCatalog(catalogRes.data, resolvedSettings);
  if (!directorLookup.ok) {
    return partialLevel2Outcome(directorLookup);
  }
  const directorSigner = directorLookup.signer;

  if (!l2GetRes.ok) {
    return partialLevel2Outcome(l2GetRes, { assignedDirectorSigner: directorSigner });
  }
  if (!isPlainObject(l2GetRes.data)) {
    return partialLevel2Outcome(
      {
        ok: false,
        code: "API_ERROR",
        message: "Dữ liệu Tờ bìa bệnh án (Cấp 2) từ máy chủ HIS không hợp lệ.",
      },
      { assignedDirectorSigner: directorSigner }
    );
  }

  const rawRefreshedStatus = extractCoverSheetSignStatus({
    formMeta,
    coverSheetData: l2GetRes.data,
  });
  const refreshedStatus = {
    ...rawRefreshedStatus,
    level1SignerName: rawRefreshedStatus.level1SignerName || currentStatus.level1SignerName,
    level1SignerId: rawRefreshedStatus.level1SignerId ?? currentStatus.level1SignerId,
    signerName: rawRefreshedStatus.signerName || currentStatus.signerName,
    signerId: rawRefreshedStatus.signerId ?? currentStatus.signerId,
  };

  if (refreshedStatus.requiredLevels === 1) {
    return {
      ok: true,
      result: {
        status: level1Performed ? "assigned" : "already_signed",
        ...refreshedStatus,
        level1Signed: true,
        level2Signed: false,
        signed: true,
        requiredLevels: 1,
        signedLevelsCount: 1,
        level2Skipped: true,
        editorUrl,
        ...(filledDiagnoses ? { filledDiagnoses } : {}),
        level1Performed,
        level2Performed: false,
        level2Attempted: false,
        level2Error: null,
      },
    };
  }

  if (refreshedStatus.level2Signed) {
    return {
      ok: true,
      result: {
        status: level1Performed ? "assigned" : "already_signed",
        ...refreshedStatus,
        signed: true,
        editorUrl,
        ...(filledDiagnoses ? { filledDiagnoses } : {}),
        level1Performed,
        level2Performed: false,
        level2Attempted: false,
        level2Error: null,
      },
    };
  }

  let lichSuKyId = refreshedStatus.lichSuKyId ?? formMeta.lichSuKyId ?? null;
  if (lichSuKyId == null) {
    const fallbackPhieuIn = await fetchPhieuInWithMucBFallback({
      fetchImpl,
      storage,
      bearerToken,
      patientId,
      apiOrigin,
      timeoutMs,
      includeMucB: false,
      includeMucA: false,
      errorLabel: "Lỗi tải lại mã lịch sử ký Tờ bìa bệnh án (P478)",
    });
    if (!fallbackPhieuIn.ok && AUTH_ERROR_CODES.has(fallbackPhieuIn.error?.code)) {
      return { ok: false, fatalAuth: true, error: fallbackPhieuIn.error };
    }
    if (fallbackPhieuIn.ok && fallbackPhieuIn.formMeta) {
      const fallbackStatus = extractCoverSheetSignStatus({ formMeta: fallbackPhieuIn.formMeta });
      lichSuKyId = fallbackStatus.lichSuKyId ?? fallbackPhieuIn.formMeta.lichSuKyId ?? null;
    }
  }

  if (lichSuKyId == null) {
    return partialLevel2Outcome(
      {
        ok: false,
        code: "MISSING_LICH_SU_KY_ID",
        message:
          "Không lấy được mã lịch sử ký (lichSuKyId) của Tờ bìa bệnh án (P478) để gán ký Cấp 2.",
      },
      { status: refreshedStatus, assignedDirectorSigner: directorSigner }
    );
  }

  const { payload: l2PutPayload } = buildCoverSheetPutPayload({
    coverSheetData: l2GetRes.data,
    patientId,
    formMeta,
  });
  const l2PutRes = await requestHisApi({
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
    body: JSON.stringify(l2PutPayload),
    timeoutMs,
    errorLabel: "Lỗi cập nhật Tờ bìa bệnh án (Cấp 2)",
  });
  if (!l2PutRes.ok) {
    if (AUTH_ERROR_CODES.has(l2PutRes.code)) {
      return { ok: false, fatalAuth: true, error: l2PutRes };
    }
    return partialLevel2Outcome(l2PutRes, {
      status: { ...refreshedStatus, lichSuKyId },
      assignedDirectorSigner: directorSigner,
    });
  }
  if (!isPlainObject(l2PutRes.data)) {
    return partialLevel2Outcome(
      {
        ok: false,
        code: "API_ERROR",
        message: "Dữ liệu Tờ bìa bệnh án (Cấp 2) trả về sau khi lưu không hợp lệ.",
      },
      {
        status: { ...refreshedStatus, lichSuKyId },
        assignedDirectorSigner: directorSigner,
      }
    );
  }

  const l2TrinhKyPayload = buildCoverSheetLevel2TrinhKyPayload({
    savedCoverSheetData: l2PutRes.data,
    patientId,
    formMeta,
    lichSuKyId,
    nguoiKyId: directorSigner.id,
    cloneInput: false,
  });
  const l2TrinhKyRes = await requestHisApi({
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
    body: JSON.stringify(l2TrinhKyPayload),
    timeoutMs,
    errorLabel: "Lỗi gán ký Cấp 2 Tờ bìa bệnh án (P478)",
    defaultPermissionMessage: `Bác sĩ ${directorSigner.display || directorSigner.ma} chưa có quyền Ký Chuyển viện (KCV) cho Cấp 2 Tờ bìa bệnh án (P478).`,
  });
  if (!l2TrinhKyRes.ok) {
    if (AUTH_ERROR_CODES.has(l2TrinhKyRes.code)) {
      return { ok: false, fatalAuth: true, error: l2TrinhKyRes };
    }
    return partialLevel2Outcome(l2TrinhKyRes, {
      level2Attempted: true,
      status: { ...refreshedStatus, lichSuKyId },
      assignedDirectorSigner: directorSigner,
    });
  }

  const l2SignerName = directorSigner.ten || directorSigner.display || null;
  return {
    ok: true,
    result: {
      status: "assigned",
      ...refreshedStatus,
      signed: true,
      level1Signed: true,
      level2Signed: true,
      requiredLevels: refreshedStatus.requiredLevels,
      signedLevelsCount: 2,
      level2Skipped: false,
      level2SignerName: l2SignerName,
      level2SignerId: directorSigner.id,
      lichSuKyId,
      trangThai: refreshedStatus.trangThai ?? 10,
      editorUrl,
      ...(filledDiagnoses ? { filledDiagnoses } : {}),
      assignedDirectorSigner: directorSigner,
      level1Performed,
      level2Performed: true,
      level2Attempted: true,
      level2Error: null,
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
    duLieu: flattenMucBDuLieu(mucBPutRes.data, { cloneInput: false }),
    patientId,
    formMeta: mucBMeta,
    nguoiKyId: signer.nhanVienId,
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
    settingsStorage = chrome?.storage?.local,
    runtime = chrome?.runtime,
    settings,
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
    preferQuery: "200",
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

  // Phase A: P478 Cover Sheet (Level 1 -> Level 2)
  const coverSheetPhase = await runCoverSheetPhase({
    patientId,
    formMeta,
    signer,
    bearerToken,
    fetchImpl,
    storage,
    settingsStorage,
    runtime,
    settings,
    timeoutMs,
    nowMs,
    apiOrigin,
    webOrigin,
    uuidGenerator,
  });
  if (!coverSheetPhase.ok) {
    return coverSheetPhase.error;
  }

  let coverSheetResult = coverSheetPhase.result;
  let level2Error = coverSheetResult.level2Error ?? null;
  let mucBOutcome = createMissingMucBState(patientId, webOrigin);
  let mucBError = null;

  // Phase B: P116 Mục B (Level 1 only; ALWAYS runs unless auth failed, even on non-auth L2 errors)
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
      if (AUTH_ERROR_CODES.has(mucBPhase.error?.code)) {
        return mucBPhase.error;
      }
      mucBError = mucBPhase.error;
      mucBOutcome = {
        exists: true,
        ok: false,
        signed: false,
        code: mucBError?.code || "API_ERROR",
        message: mucBError?.message || "Lỗi xử lý Mục B (P116).",
        editorUrl: mucBPhase.editorUrl,
      };
    } else {
      mucBOutcome = mucBPhase.result;
    }
  }

  const p478Assigned = Boolean(coverSheetResult.level1Performed || coverSheetResult.level2Performed);
  const p478Level2Attempted = Boolean(coverSheetResult.level2Attempted);
  const mucBAssigned = mucBOutcome.status === "assigned";
  let verified = false;

  if (p478Assigned || p478Level2Attempted || mucBAssigned) {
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
      let p478PostVerified = !p478Assigned && !level2Error;
      let mucBPostVerified = !mucBAssigned;

      if (postCheckData.formMeta) {
        const postStatus = extractCoverSheetSignStatus({ formMeta: postCheckData.formMeta });
        const reconciledL2Timeout = Boolean(
          p478Level2Attempted && level2Error && postStatus.level2Signed
        );

        if (reconciledL2Timeout) {
          level2Error = null;
          p478PostVerified = Boolean(postStatus.signed);
          coverSheetResult = {
            ...coverSheetResult,
            ...postStatus,
            status: "assigned",
            signed: postStatus.signed,
            level1Signed: true,
            level2Signed: true,
            level2Performed: true,
            level2Error: null,
            trangThai: postStatus.trangThai ?? 10,
            level1SignerName: postStatus.level1SignerName || coverSheetResult.level1SignerName,
            level1SignerId: postStatus.level1SignerId ?? coverSheetResult.level1SignerId,
            level2SignerName:
              postStatus.level2SignerName ||
              coverSheetResult.assignedDirectorSigner?.ten ||
              coverSheetResult.level2SignerName,
            level2SignerId:
              postStatus.level2SignerId ??
              coverSheetResult.assignedDirectorSigner?.id ??
              coverSheetResult.level2SignerId,
            signerName: postStatus.signerName || coverSheetResult.signerName,
            signerId: postStatus.signerId ?? coverSheetResult.signerId,
            editorUrl: buildCoverSheetEditorUrl(patientId, postCheckData.formMeta, webOrigin),
          };
        } else if (p478Assigned && !level2Error) {
          p478PostVerified = Boolean(postStatus.signed);
          const effectiveLevel2Signed = coverSheetResult.level2Skipped ? false : true;
          coverSheetResult = {
            ...coverSheetResult,
            ...postStatus,
            signed: true,
            level1Signed: true,
            level2Signed: effectiveLevel2Signed,
            signedLevelsCount: coverSheetResult.level2Skipped ? 1 : 2,
            trangThai: postStatus.trangThai ?? 10,
            level1SignerName: postStatus.level1SignerName || coverSheetResult.level1SignerName,
            level1SignerId: postStatus.level1SignerId ?? coverSheetResult.level1SignerId,
            level2SignerName: effectiveLevel2Signed
              ? postStatus.level2SignerName || coverSheetResult.level2SignerName
              : null,
            level2SignerId: effectiveLevel2Signed
              ? postStatus.level2SignerId ?? coverSheetResult.level2SignerId
              : null,
            signerName: postStatus.signerName || coverSheetResult.signerName,
            signerId: postStatus.signerId ?? coverSheetResult.signerId,
            editorUrl: buildCoverSheetEditorUrl(patientId, postCheckData.formMeta, webOrigin),
          };
        } else if (level2Error) {
          coverSheetResult = {
            ...coverSheetResult,
            ...postStatus,
            signed: false,
            level1Signed: true,
            level2Signed: false,
            signedLevelsCount: 1,
            level1SignerName: postStatus.level1SignerName || coverSheetResult.level1SignerName,
            level1SignerId: postStatus.level1SignerId ?? coverSheetResult.level1SignerId,
            signerName: postStatus.signerName || coverSheetResult.signerName,
            signerId: postStatus.signerId ?? coverSheetResult.signerId,
            editorUrl: buildCoverSheetEditorUrl(patientId, postCheckData.formMeta, webOrigin),
            level2Error,
          };
        }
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

  if (level2Error || mucBError) {
    return buildPartialCoverSheetFailure({
      patientId,
      signer,
      coverSheetResult,
      level2Error,
      mucBOutcome,
      mucBError,
      mucA: mucAState,
    });
  }

  const allAlreadySigned =
    !coverSheetResult.level1Performed &&
    !coverSheetResult.level2Performed &&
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
      ...coverSheetResult,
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
