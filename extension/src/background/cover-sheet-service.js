import {
  COVER_SHEET_API_PATH,
  COVER_SHEET_EDITOR_QUERY_DEFAULTS,
  COVER_SHEET_FORM_CODE,
  COVER_SHEET_REPORT_ID,
  HIS_API_ORIGIN,
  PHIEU_IN_QUERY,
  STORAGE_KEYS,
} from "../shared/constants.js";
import { decodeJwtSigner } from "../shared/jwt-decoder.js";
import {
  buildCoverSheetEditorUrl,
  buildCoverSheetPutPayload,
  buildTrinhKyPayload,
  attachPatientName,
  extractCoverSheetSignStatus,
  extractPatientName,
  isPlainObject,
  selectCoverSheetForm,
} from "../shared/cover-sheet-domain.js";

const DEFAULT_TIMEOUT_MS = 10_000;
const defaultInFlightMap = new Map();
const PERMISSION_ERROR_REGEX = /quyền ký|chức vụ|không có quyền|không được phép|qk003/i;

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

async function clearSessionToken(storage) {
  if (storage && typeof storage.remove === "function") {
    await storage.remove([STORAGE_KEYS.BEARER_TOKEN, STORAGE_KEYS.TOKEN_CAPTURED_AT]);
  }
}

async function readBearerToken(storage) {
  if (!storage || typeof storage.get !== "function") {
    return null;
  }
  const stored = await storage.get(STORAGE_KEYS.BEARER_TOKEN);
  const bearerToken = stored?.[STORAGE_KEYS.BEARER_TOKEN];
  return typeof bearerToken === "string" && bearerToken.trim() !== "" ? bearerToken : null;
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
 * @returns {string}
 */
export function buildEditorGetUrl(patientId, formMeta = null) {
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

  return `${HIS_API_ORIGIN}/${COVER_SHEET_API_PATH}/${encodeURIComponent(normalizedPatientId)}?${query.toString()}`;
}

/**
 * Reads the stored Bearer token and validates its JWT signer claims and expiry.
 *
 * @param {chrome.storage.StorageArea} [storage]
 * @param {{ nowMs?: number, clockSkewMs?: number }} [options]
 * @returns {Promise<
 *   | { ok: true, bearerToken: string, signer: object }
 *   | { ok: false, code: string, message: string }
 * >}
 */
export async function readValidatedSigner(
  storage = chrome?.storage?.session,
  { nowMs, clockSkewMs } = {}
) {
  const bearerToken = await readBearerToken(storage);
  if (!bearerToken) {
    return noTokenResult();
  }

  const decoded = decodeJwtSigner(bearerToken, { nowMs, clockSkewMs });
  if (!decoded.ok) {
    return invalidTokenResult();
  }

  if (decoded.signer.isExpired) {
    await clearSessionToken(storage);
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
 * 401/403 token eviction, safe text-before-JSON parsing (accepting empty `200 OK`),
 * and HIS `code !== 0` business error checking.
 *
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   storage?: chrome.storage.StorageArea,
 *   bearerToken?: string,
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
  url,
  method = "GET",
  headers = {},
  body,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  errorLabel = "Lỗi gọi máy chủ HIS",
  defaultPermissionMessage = "Tài khoản hiện tại không có quyền ký (QK003) Tờ bìa bệnh án.",
}) {
  const token = bearerToken || (await readBearerToken(storage));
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
      await clearSessionToken(storage);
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

function buildPhieuInUrl(patientId) {
  return `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/${encodeURIComponent(patientId)}?${PHIEU_IN_QUERY}`;
}

function buildAlreadySignedResult({ patientId, signStatus, editorUrl, signer }) {
  return {
    ok: true,
    status: "already_signed",
    data: {
      patientId,
      ...signStatus,
      editorUrl,
      currentSigner: signer,
    },
    message: signStatus.signerName
      ? `Tờ bìa bệnh án đã được gán ký trước đó (${signStatus.signerName}).`
      : "Tờ bìa bệnh án đã được gán ký trước đó.",
  };
}

/**
 * Fetches read-only P478 cover sheet status and current logged-in signer metadata.
 *
 * @param {string | number} nbDotDieuTriId
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   storage?: chrome.storage.StorageArea,
 *   timeoutMs?: number,
 *   nowMs?: number,
 *   clockSkewMs?: number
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

  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs });
  if (!auth.ok) {
    return auth;
  }

  const phieuInRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken: auth.bearerToken,
    url: buildPhieuInUrl(patientId),
    method: "GET",
    timeoutMs,
    errorLabel: "Lỗi tải danh sách phiếu in",
  });
  if (!phieuInRes.ok) {
    return phieuInRes;
  }

  const formMeta = selectCoverSheetForm(phieuInRes.json);
  if (!formMeta) {
    return noCoverSheetFormResult();
  }

  const editorUrl = buildCoverSheetEditorUrl(patientId, formMeta);
  const signStatus = extractCoverSheetSignStatus({ formMeta });

  return {
    ok: true,
    data: {
      patientId,
      ...signStatus,
      editorUrl,
      currentSigner: auth.signer,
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
  } = deps;

  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs });
  if (!auth.ok) {
    return auth;
  }
  const { bearerToken, signer } = auth;

  // Step 1: GET phieu-in (Layer-1 idempotency)
  const phieuInUrl = buildPhieuInUrl(patientId);
  const phieuInRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    url: phieuInUrl,
    method: "GET",
    timeoutMs,
    errorLabel: "Lỗi tải danh sách phiếu in",
  });
  if (!phieuInRes.ok) {
    return phieuInRes;
  }

  const formMeta = selectCoverSheetForm(phieuInRes.json);
  if (!formMeta) {
    return noCoverSheetFormResult();
  }

  const editorUrl = buildCoverSheetEditorUrl(patientId, formMeta);
  const layer1Status = extractCoverSheetSignStatus({ formMeta });
  if (layer1Status.signed) {
    return buildAlreadySignedResult({
      patientId,
      signStatus: layer1Status,
      editorUrl,
      signer,
    });
  }

  // Step 2: GET nb-benh-an-to-bia/{id} (Layer-2 idempotency)
  const coverSheetGetRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    url: buildEditorGetUrl(patientId, formMeta),
    method: "GET",
    headers: { uri: editorUrl },
    timeoutMs,
    errorLabel: "Lỗi tải dữ liệu Tờ bìa bệnh án",
  });
  if (!coverSheetGetRes.ok) {
    return coverSheetGetRes;
  }

  const coverSheetData = coverSheetGetRes.data;
  if (!isPlainObject(coverSheetData)) {
    return {
      ok: false,
      code: "API_ERROR",
      message: "Dữ liệu Tờ bìa bệnh án từ máy chủ HIS không hợp lệ.",
    };
  }

  const patientName = extractPatientName(coverSheetData);
  const layer2Status = extractCoverSheetSignStatus({ formMeta, coverSheetData });
  if (layer2Status.signed) {
    return attachPatientName(
      buildAlreadySignedResult({
        patientId,
        signStatus: layer2Status,
        editorUrl,
        signer,
      }),
      patientName
    );
  }

  // Step 3: PUT nb-benh-an-to-bia/{id} with conditional pre/post-op ICD fill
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
    url: `${HIS_API_ORIGIN}/${COVER_SHEET_API_PATH}/${encodeURIComponent(patientId)}`,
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
    return putRes;
  }
  if (!isPlainObject(putRes.data)) {
    return {
      ok: false,
      code: "API_ERROR",
      message: "Dữ liệu Tờ bìa bệnh án trả về sau khi lưu không hợp lệ.",
    };
  }

  // Step 4: POST nv-lich-su-ky/trinh-ky (accepts empty 200 OK body)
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
    url: `${HIS_API_ORIGIN}/api/his/v1/nv-lich-su-ky/trinh-ky`,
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
    return trinhKyRes;
  }

  // Step 5: Best-effort post-check GET phieu-in
  const postCheckRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    url: phieuInUrl,
    method: "GET",
    timeoutMs,
    errorLabel: "Lỗi kiểm tra lại trạng thái ký Tờ bìa bệnh án",
  });

  const fallbackSignerName = signer.fullName || signer.userName || null;

  if (postCheckRes.ok) {
    const postFormMeta = selectCoverSheetForm(postCheckRes.json);
    if (postFormMeta) {
      const postStatus = extractCoverSheetSignStatus({ formMeta: postFormMeta });
      const verified = Boolean(postStatus.signed);
      return attachPatientName({
        ok: true,
        status: "assigned",
        verified,
        data: {
          patientId,
          signed: true,
          trangThai: postStatus.trangThai ?? 10,
          lichSuKyId: postStatus.lichSuKyId ?? null,
          signerName: postStatus.signerName || fallbackSignerName,
          signerId: postStatus.signerId ?? signer.nhanVienId,
          fileTruocKy: postStatus.fileTruocKy ?? null,
          fileSauKy: postStatus.fileSauKy ?? null,
          editorUrl: buildCoverSheetEditorUrl(patientId, postFormMeta),
          currentSigner: signer,
          filledDiagnoses,
        },
        message: verified
          ? "Đã gán ký Tờ bìa bệnh án thành công."
          : "Đã gửi yêu cầu gán ký Tờ bìa bệnh án.",
      }, patientName);
    }
  }

  return attachPatientName({
    ok: true,
    status: "assigned",
    verified: false,
    data: {
      patientId,
      signed: true,
      trangThai: 10,
      lichSuKyId: null,
      signerName: fallbackSignerName,
      signerId: signer.nhanVienId,
      fileTruocKy: null,
      fileSauKy: null,
      editorUrl,
      currentSigner: signer,
      filledDiagnoses,
    },
    message: "Đã gán ký Tờ bìa bệnh án (chưa xác nhận lại trạng thái tức thời).",
  }, patientName);
}

/**
 * Executes the sequential 5-step Level-1 cover sheet signing workflow with
 * per-patient in-flight promise deduplication.
 *
 * @param {string | number} nbDotDieuTriId
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   storage?: chrome.storage.StorageArea,
 *   timeoutMs?: number,
 *   nowMs?: number,
 *   clockSkewMs?: number,
 *   uuidGenerator?: () => string,
 *   inFlightMap?: Map<string, Promise<object>>
 * }} [deps]
 * @returns {Promise<object>}
 */
export function assignCoverSheetSigner(nbDotDieuTriId, deps = {}) {
  const patientId = normalizePatientId(nbDotDieuTriId);
  if (!patientId) {
    return Promise.resolve(invalidPatientIdResult());
  }

  const lockMap = deps.inFlightMap instanceof Map ? deps.inFlightMap : defaultInFlightMap;
  if (lockMap.has(patientId)) {
    return lockMap.get(patientId);
  }

  const executionPromise = (async () => {
    await Promise.resolve();
    try {
      return await executeAssignCoverSheetSigner(patientId, deps);
    } finally {
      if (lockMap.get(patientId) === executionPromise) {
        lockMap.delete(patientId);
      }
    }
  })();

  lockMap.set(patientId, executionPromise);
  return executionPromise;
}
