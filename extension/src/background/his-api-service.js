import {
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PHIEU_IN_QUERY,
  STAFF_DIRECTORY_QUERY,
  STORAGE_KEYS,
} from "../shared/constants.js";
import {
  cleanServiceName,
  normalizeStaffDirectory,
  parseSurgeryXmlPayload,
  selectLatestSurgeryReport,
} from "../shared/his-parser.js";
import { decodeJwtSigner } from "../shared/jwt-decoder.js";
import { assignCoverSheetSigner, getCoverSheetStatus } from "./cover-sheet-service.js";
import { createAndSignReferral, getReferralStatus } from "./referral-service.js";

const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Extracts a Bearer token from `webRequest` headers (case-insensitive header name)
 * and persists it to `chrome.storage.session` only when it differs from the stored token.
 *
 * @param {Array<{ name?: string, value?: string }>} requestHeaders
 * @param {chrome.storage.StorageArea} [storage]
 * @returns {Promise<boolean>} `true` if a new token was written, `false` otherwise.
 */
export async function captureBearerFromHeaders(
  requestHeaders,
  storage = chrome?.storage?.session
) {
  if (!Array.isArray(requestHeaders) || !storage) {
    return false;
  }

  const authHeader = requestHeaders.find(
    (header) =>
      typeof header?.name === "string" &&
      header.name.toLowerCase() === "authorization" &&
      typeof header?.value === "string"
  );

  if (!authHeader) {
    return false;
  }

  const bearerMatch = authHeader.value.trim().match(/^Bearer\s+(.+)$/i);
  const token = bearerMatch ? bearerMatch[1].trim() : "";
  if (!token) {
    return false;
  }

  const existing = await storage.get(STORAGE_KEYS.BEARER_TOKEN);
  if (existing?.[STORAGE_KEYS.BEARER_TOKEN] === token) {
    return false;
  }

  await storage.set({
    [STORAGE_KEYS.BEARER_TOKEN]: token,
    [STORAGE_KEYS.TOKEN_CAPTURED_AT]: Date.now(),
  });
  return true;
}

function encodeRelativePath(rawPath) {
  return rawPath
    .replace(/^\/+/, "")
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

async function fetchWithTimeout(fetchImpl, url, bearerToken, acceptHeader, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${bearerToken}`,
        Accept: acceptHeader,
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function clearSessionToken(storage) {
  await storage.remove([STORAGE_KEYS.BEARER_TOKEN, STORAGE_KEYS.TOKEN_CAPTURED_AT]);
}

function unauthorizedResult() {
  return {
    ok: false,
    code: "UNAUTHORIZED",
    message: "Phiên đăng nhập đã hết hạn. Vui lòng F5 tải lại trang HIS để lấy phiên đăng nhập mới.",
  };
}

function noTokenResult() {
  return {
    ok: false,
    code: "NO_TOKEN",
    message: "Chưa lấy được phiên đăng nhập. Vui lòng F5 tải lại trang HIS để lấy phiên đăng nhập mới.",
  };
}

async function readBearerToken(storage) {
  if (!storage || typeof storage.get !== "function") {
    return null;
  }
  const stored = await storage.get(STORAGE_KEYS.BEARER_TOKEN);
  const bearerToken = stored?.[STORAGE_KEYS.BEARER_TOKEN];
  return typeof bearerToken === "string" && bearerToken.trim() !== "" ? bearerToken : null;
}

function mapFetchException(error) {
  if (error?.name === "AbortError") {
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
 * Fetches the latest surgical report (P114) for a patient treatment ID using the stored Bearer token.
 *
 * @param {string | number} nbDotDieuTriId
 * @param {{ fetchImpl?: typeof fetch, storage?: chrome.storage.StorageArea, timeoutMs?: number }} [deps]
 * @returns {Promise<object>}
 */
export async function fetchLatestSurgery(nbDotDieuTriId, deps = {}) {
  const {
    fetchImpl = globalThis.fetch,
    storage = chrome?.storage?.session,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = deps;

  const patientId = String(nbDotDieuTriId ?? "").trim();
  if (!/^\d+$/.test(patientId)) {
    return {
      ok: false,
      code: "INVALID_PATIENT_ID",
      message: "Mã đợt điều trị không hợp lệ.",
    };
  }

  const bearerToken = await readBearerToken(storage);
  if (!bearerToken) {
    return noTokenResult();
  }

  try {
    const phieuInUrl = `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/${encodeURIComponent(patientId)}?${PHIEU_IN_QUERY}`;
    const phieuInRes = await fetchWithTimeout(
      fetchImpl,
      phieuInUrl,
      bearerToken,
      "application/json, text/plain, */*",
      timeoutMs
    );

    if (phieuInRes.status === 401 || phieuInRes.status === 403) {
      await clearSessionToken(storage);
      return unauthorizedResult();
    }

    if (!phieuInRes.ok) {
      return {
        ok: false,
        code: "API_ERROR",
        message: `Lỗi tải danh sách phiếu in (HTTP ${phieuInRes.status}).`,
      };
    }

    const phieuInJson = await phieuInRes.json();
    const report = selectLatestSurgeryReport(phieuInJson);
    if (!report) {
      return {
        ok: false,
        code: "NO_SURGERY_REPORT",
        message: "Bệnh nhân chưa có Phiếu phẫu thuật (P114).",
      };
    }

    if (report.xmlPath) {
      const encodedXmlPath = encodeRelativePath(report.xmlPath);
      const xmlUrl = `${HIS_API_ORIGIN}/api/his/v1/files/${encodedXmlPath}`;
      const xmlRes = await fetchWithTimeout(
        fetchImpl,
        xmlUrl,
        bearerToken,
        "application/xml, text/xml, text/plain, */*",
        timeoutMs
      );

      if (xmlRes.status === 401 || xmlRes.status === 403) {
        await clearSessionToken(storage);
        return unauthorizedResult();
      }

      if (!xmlRes.ok) {
        return {
          ok: false,
          code: "API_ERROR",
          message: `Lỗi tải file XML phẫu thuật (HTTP ${xmlRes.status}).`,
        };
      }

      const xmlText = await xmlRes.text();
      const parsed = parseSurgeryXmlPayload(xmlText);
      return {
        ok: true,
        data: {
          chanDoan: parsed.chanDoan || null,
          tenDichVu: parsed.tenDichVu,
          tenDichVuRaw: parsed.tenDichVuRaw,
          thoiGianThucHien: report.thoiGianThucHien,
          soPhieu: report.soPhieu,
          source: "xml",
        },
      };
    }

    if (report.fallbackServiceName) {
      return {
        ok: true,
        data: {
          chanDoan: null,
          tenDichVu: cleanServiceName(report.fallbackServiceName),
          tenDichVuRaw: report.fallbackServiceName,
          thoiGianThucHien: report.thoiGianThucHien,
          soPhieu: report.soPhieu,
          source: "phieu_in_fallback",
        },
      };
    }

    return {
      ok: false,
      code: "NO_SURGERY_REPORT",
      message: "Bệnh nhân chưa có Phiếu phẫu thuật (P114).",
    };
  } catch (error) {
    return mapFetchException(error);
  }
}

/**
 * Fetches the active HIS staff directory (`GET /api/his/v1/dm-nhan-vien/tong-hop`)
 * using the stored Bearer token and normalizes records for the Settings doctor picker.
 *
 * @param {{ fetchImpl?: typeof fetch, storage?: chrome.storage.StorageArea, timeoutMs?: number, query?: string }} [deps]
 * @returns {Promise<object>}
 */
export async function fetchStaffDirectory(deps = {}) {
  const {
    fetchImpl = globalThis.fetch,
    storage = chrome?.storage?.session,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    query = STAFF_DIRECTORY_QUERY,
  } = deps;

  const bearerToken = await readBearerToken(storage);
  if (!bearerToken) {
    return noTokenResult();
  }

  try {
    const querySuffix = typeof query === "string" && query.trim() !== "" ? `?${query.trim()}` : "";
    const staffUrl = `${HIS_API_ORIGIN}/api/his/v1/dm-nhan-vien/tong-hop${querySuffix}`;
    const res = await fetchWithTimeout(
      fetchImpl,
      staffUrl,
      bearerToken,
      "application/json, text/plain, */*",
      timeoutMs
    );

    if (res.status === 401 || res.status === 403) {
      await clearSessionToken(storage);
      return unauthorizedResult();
    }

    if (!res.ok) {
      return {
        ok: false,
        code: "API_ERROR",
        message: `Lỗi tải danh sách nhân viên (HTTP ${res.status}).`,
      };
    }

    const staffJson = await res.json();
    if (!staffJson || !Array.isArray(staffJson.data)) {
      return {
        ok: false,
        code: "API_ERROR",
        message: "Dữ liệu danh sách nhân viên không hợp lệ.",
      };
    }

    return {
      ok: true,
      data: normalizeStaffDirectory(staffJson),
    };
  } catch (error) {
    return mapFetchException(error);
  }
}

function isAuthorizedSender(sender, runtimeId) {
  if (!sender || typeof sender !== "object") {
    return false;
  }
  if (sender.origin === HIS_WEB_ORIGIN) {
    return true;
  }
  if (typeof sender.url === "string" && sender.url.startsWith(`${HIS_WEB_ORIGIN}/`)) {
    return true;
  }
  if (runtimeId) {
    if (sender.id === runtimeId || sender.origin === `chrome-extension://${runtimeId}`) {
      return true;
    }
  }
  return false;
}

function respondWithPromise(promise, sendResponse, fallbackMessage = "Unexpected service worker error.") {
  promise
    .then((result) => sendResponse(result))
    .catch((error) =>
      sendResponse({
        ok: false,
        code: "INTERNAL_ERROR",
        message: error?.message || fallbackMessage,
      })
    );
  return true;
}

/**
 * Creates a `chrome.runtime.onMessage` listener with dependency injection support.
 *
 * @param {{ fetchImpl?: typeof fetch, storage?: chrome.storage.StorageArea, timeoutMs?: number, runtimeId?: string }} [deps]
 * @returns {(message: any, sender: chrome.runtime.MessageSender, sendResponse: (response?: any) => void) => boolean}
 */
export function createMessageHandler(deps = {}) {
  const { storage = chrome?.storage?.session, runtimeId = chrome?.runtime?.id } = deps;
  const coverSheetInFlightMap = deps.coverSheetInFlightMap ?? deps.inFlightMap ?? new Map();
  const referralInFlightMap = deps.referralInFlightMap ?? new Map();

  return (message, sender, sendResponse) => {
    if (!message || typeof message.type !== "string") {
      return false;
    }

    if (!isAuthorizedSender(sender, runtimeId)) {
      sendResponse({
        ok: false,
        code: "FORBIDDEN",
        message: "Unauthorized message sender.",
      });
      return false;
    }

    if (message.type === MESSAGE_TYPES.GET_LATEST_SURGERY) {
      fetchLatestSurgery(message.nbDotDieuTriId, { ...deps, storage })
        .then((result) => sendResponse(result))
        .catch((error) =>
          sendResponse({
            ok: false,
            code: "INTERNAL_ERROR",
            message: error?.message || "Unexpected service worker error.",
          })
        );
      return true;
    }

    if (message.type === MESSAGE_TYPES.GET_STAFF_DIRECTORY) {
      fetchStaffDirectory({ ...deps, storage, query: message.query })
        .then((result) => sendResponse(result))
        .catch((error) =>
          sendResponse({
            ok: false,
            code: "INTERNAL_ERROR",
            message: error?.message || "Unexpected service worker error.",
          })
        );
      return true;
    }

    if (message.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
      return respondWithPromise(
        getCoverSheetStatus(message.nbDotDieuTriId, { ...deps, storage }),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER) {
      return respondWithPromise(
        assignCoverSheetSigner(message.nbDotDieuTriId, {
          ...deps,
          storage,
          inFlightMap: coverSheetInFlightMap,
        }),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
      return respondWithPromise(
        getReferralStatus(message.nbDotDieuTriId, { ...deps, storage }),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL) {
      return respondWithPromise(
        createAndSignReferral(
          message.nbDotDieuTriId,
          {
            templateCase: message.templateCase,
            surgeryData: message.surgeryData,
            settings: message.settings,
          },
          {
            ...deps,
            storage,
            inFlightMap: referralInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
      storage
        .get([STORAGE_KEYS.BEARER_TOKEN, STORAGE_KEYS.TOKEN_CAPTURED_AT])
        .then((stored) => {
          const rawToken = stored?.[STORAGE_KEYS.BEARER_TOKEN];
          const hasToken = Boolean(rawToken);
          let signer = null;
          if (hasToken) {
            const decoded = decodeJwtSigner(rawToken, { nowMs: deps.nowMs });
            if (decoded.ok) {
              signer = {
                nhanVienId: decoded.signer.nhanVienId,
                userName: decoded.signer.userName,
                fullName: decoded.signer.fullName,
                displayLabel: decoded.signer.displayLabel,
                isExpired: decoded.signer.isExpired,
              };
            }
          }
          sendResponse({
            ok: true,
            hasToken,
            tokenCapturedAt: stored?.[STORAGE_KEYS.TOKEN_CAPTURED_AT] ?? null,
            signer,
          });
        })
        .catch((error) =>
          sendResponse({
            ok: false,
            code: "INTERNAL_ERROR",
            message: error?.message || "Failed to read auth status.",
          })
        );
      return true;
    }

    return false;
  };
}
