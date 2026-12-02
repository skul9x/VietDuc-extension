import {
  HIS_API_ORIGIN,
  HIS_ORIGIN_PAIRS,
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
import { isAllowedHisOrigin, resolveHisOriginContext } from "../shared/url-parser.js";
import { assignCoverSheetSigner, getCoverSheetStatus } from "./cover-sheet-service.js";
import {
  getConsultationContext,
  getConsultationExtractStatus,
  resolveConsultationPatientId,
  signConsultationExtract,
} from "./consultation-service.js";
import { createAndSignReferral, getReferralStatus } from "./referral-service.js";

const DEFAULT_TIMEOUT_MS = 10_000;
const storageMutexes = new WeakMap();

function runWithStorageLock(storage, task) {
  if (!storage || typeof storage !== "object") {
    return task();
  }
  const previous = storageMutexes.get(storage) ?? Promise.resolve();
  const current = previous.catch(() => {}).then(() => task());
  storageMutexes.set(storage, current);
  return current;
}

function normalizeApiOrigin(apiOrigin = HIS_API_ORIGIN) {
  if (apiOrigin === undefined || apiOrigin === null || apiOrigin === "") {
    return HIS_API_ORIGIN;
  }
  const ctx = resolveHisOriginContext(apiOrigin);
  return ctx ? ctx.apiOrigin : null;
}

/**
 * Returns the scoped `chrome.storage.session` key for the Bearer token of a given `apiOrigin`.
 *
 * @param {string} [apiOrigin]
 * @returns {string}
 */
export function getBearerTokenStorageKey(apiOrigin = HIS_API_ORIGIN) {
  const normalized = normalizeApiOrigin(apiOrigin) ?? HIS_API_ORIGIN;
  return `${STORAGE_KEYS.BEARER_TOKEN_ORIGIN_PREFIX}${normalized}`;
}

/**
 * Returns the scoped `chrome.storage.session` key for the capture timestamp of a given `apiOrigin`.
 *
 * @param {string} [apiOrigin]
 * @returns {string}
 */
export function getTokenCapturedAtStorageKey(apiOrigin = HIS_API_ORIGIN) {
  const normalized = normalizeApiOrigin(apiOrigin) ?? HIS_API_ORIGIN;
  return `${STORAGE_KEYS.TOKEN_CAPTURED_AT_ORIGIN_PREFIX}${normalized}`;
}

/**
 * Reads the Bearer token for a specific `apiOrigin` from `chrome.storage.session`.
 * Falls back to legacy `STORAGE_KEYS.BEARER_TOKEN` only when `apiOrigin === HIS_API_ORIGIN`.
 *
 * @param {chrome.storage.StorageArea} [storage]
 * @param {string} [apiOrigin]
 * @returns {Promise<string | null>}
 */
export async function readBearerToken(
  storage = chrome?.storage?.session,
  apiOrigin = HIS_API_ORIGIN
) {
  const resolvedOrigin = normalizeApiOrigin(apiOrigin);
  if (!resolvedOrigin || !storage || typeof storage.get !== "function") {
    return null;
  }

  const scopedKey = getBearerTokenStorageKey(resolvedOrigin);
  const keysToRead =
    resolvedOrigin === HIS_API_ORIGIN ? [scopedKey, STORAGE_KEYS.BEARER_TOKEN] : [scopedKey];
  const stored = await storage.get(keysToRead);

  const scopedToken = stored?.[scopedKey];
  if (typeof scopedToken === "string" && scopedToken.trim() !== "") {
    return scopedToken;
  }

  if (resolvedOrigin === HIS_API_ORIGIN) {
    const legacyToken = stored?.[STORAGE_KEYS.BEARER_TOKEN];
    if (typeof legacyToken === "string" && legacyToken.trim() !== "") {
      return legacyToken;
    }
  }

  return null;
}

/**
 * Writes the Bearer token for a specific `apiOrigin` under dedicated per-origin keys,
 * serialized by a per-storage async mutex. Syncs legacy keys only for `HIS_API_ORIGIN`.
 *
 * @param {chrome.storage.StorageArea} storage
 * @param {string} token
 * @param {string} [apiOrigin]
 * @returns {Promise<boolean>}
 */
export async function writeBearerToken(storage, token, apiOrigin = HIS_API_ORIGIN) {
  const resolvedOrigin = normalizeApiOrigin(apiOrigin);
  const cleanToken = typeof token === "string" ? token.trim() : "";
  if (
    !resolvedOrigin ||
    !cleanToken ||
    !storage ||
    typeof storage.get !== "function" ||
    typeof storage.set !== "function"
  ) {
    return false;
  }

  return runWithStorageLock(storage, async () => {
    const scopedTokenKey = getBearerTokenStorageKey(resolvedOrigin);
    const scopedCapturedAtKey = getTokenCapturedAtStorageKey(resolvedOrigin);
    const existing = await storage.get(scopedTokenKey);

    if (existing?.[scopedTokenKey] === cleanToken) {
      return false;
    }

    const now = Date.now();
    const payload = {
      [scopedTokenKey]: cleanToken,
      [scopedCapturedAtKey]: now,
    };

    if (resolvedOrigin === HIS_API_ORIGIN) {
      payload[STORAGE_KEYS.BEARER_TOKEN] = cleanToken;
      payload[STORAGE_KEYS.TOKEN_CAPTURED_AT] = now;
    }

    await storage.set(payload);
    return true;
  });
}

/**
 * Clears the Bearer token and timestamp for a specific `apiOrigin` without affecting other origins.
 * Also removes legacy keys when `apiOrigin === HIS_API_ORIGIN`.
 *
 * @param {chrome.storage.StorageArea} [storage]
 * @param {string} [apiOrigin]
 * @returns {Promise<void>}
 */
export async function clearBearerToken(
  storage = chrome?.storage?.session,
  apiOrigin = HIS_API_ORIGIN
) {
  const resolvedOrigin = normalizeApiOrigin(apiOrigin);
  if (!resolvedOrigin || !storage || typeof storage.remove !== "function") {
    return;
  }

  await runWithStorageLock(storage, async () => {
    const keysToRemove = [
      getBearerTokenStorageKey(resolvedOrigin),
      getTokenCapturedAtStorageKey(resolvedOrigin),
    ];
    if (resolvedOrigin === HIS_API_ORIGIN) {
      keysToRemove.push(STORAGE_KEYS.BEARER_TOKEN, STORAGE_KEYS.TOKEN_CAPTURED_AT);
    }
    await storage.remove(keysToRemove);
  });
}

/**
 * Extracts a Bearer token from `webRequest` headers (case-insensitive header name)
 * and persists it under the `apiOrigin` matching `options.requestUrl` (or `options.apiOrigin`).
 *
 * @param {Array<{ name?: string, value?: string }>} requestHeaders
 * @param {chrome.storage.StorageArea} [storage]
 * @param {{ requestUrl?: string, apiOrigin?: string }} [options]
 * @returns {Promise<boolean>} `true` if a new token was written, `false` otherwise.
 */
export async function captureBearerFromHeaders(
  requestHeaders,
  storage = chrome?.storage?.session,
  options = {}
) {
  if (!Array.isArray(requestHeaders) || !storage) {
    return false;
  }

  const originInput = options?.apiOrigin ?? options?.requestUrl;
  let apiOrigin = HIS_API_ORIGIN;
  if (originInput !== undefined && originInput !== null && String(originInput).trim() !== "") {
    const ctx = resolveHisOriginContext(String(originInput));
    if (!ctx) {
      return false;
    }
    apiOrigin = ctx.apiOrigin;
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

  return writeBearerToken(storage, token, apiOrigin);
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
 * Fetches the latest surgical report (P114) for a patient treatment ID using the stored Bearer token
 * scoped to `deps.apiOrigin` (or `HIS_API_ORIGIN` by default).
 *
 * @param {string | number} nbDotDieuTriId
 * @param {{ fetchImpl?: typeof fetch, storage?: chrome.storage.StorageArea, timeoutMs?: number, apiOrigin?: string, webOrigin?: string }} [deps]
 * @returns {Promise<object>}
 */
export async function fetchLatestSurgery(nbDotDieuTriId, deps = {}) {
  const {
    fetchImpl = globalThis.fetch,
    storage = chrome?.storage?.session,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = deps;

  const apiOrigin = normalizeApiOrigin(deps.apiOrigin ?? deps.webOrigin);
  if (!apiOrigin) {
    return {
      ok: false,
      code: "INVALID_ORIGIN",
      message: "Origin máy chủ HIS không hợp lệ.",
    };
  }

  const patientId = String(nbDotDieuTriId ?? "").trim();
  if (!/^\d+$/.test(patientId)) {
    return {
      ok: false,
      code: "INVALID_PATIENT_ID",
      message: "Mã đợt điều trị không hợp lệ.",
    };
  }

  const bearerToken = await readBearerToken(storage, apiOrigin);
  if (!bearerToken) {
    return noTokenResult();
  }

  try {
    const phieuInUrl = `${apiOrigin}/api/his/v1/nb-dot-dieu-tri/phieu-in/${encodeURIComponent(patientId)}?${PHIEU_IN_QUERY}`;
    const phieuInRes = await fetchWithTimeout(
      fetchImpl,
      phieuInUrl,
      bearerToken,
      "application/json, text/plain, */*",
      timeoutMs
    );

    if (phieuInRes.status === 401 || phieuInRes.status === 403) {
      await clearBearerToken(storage, apiOrigin);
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
      const xmlUrl = `${apiOrigin}/api/his/v1/files/${encodedXmlPath}`;
      const xmlRes = await fetchWithTimeout(
        fetchImpl,
        xmlUrl,
        bearerToken,
        "application/xml, text/xml, text/plain, */*",
        timeoutMs
      );

      if (xmlRes.status === 401 || xmlRes.status === 403) {
        await clearBearerToken(storage, apiOrigin);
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
 * using the stored Bearer token scoped to `deps.apiOrigin` and normalizes records for Settings.
 *
 * @param {{ fetchImpl?: typeof fetch, storage?: chrome.storage.StorageArea, timeoutMs?: number, query?: string, apiOrigin?: string, webOrigin?: string }} [deps]
 * @returns {Promise<object>}
 */
export async function fetchStaffDirectory(deps = {}) {
  const {
    fetchImpl = globalThis.fetch,
    storage = chrome?.storage?.session,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    query = STAFF_DIRECTORY_QUERY,
  } = deps;

  const apiOrigin = normalizeApiOrigin(deps.apiOrigin ?? deps.webOrigin);
  if (!apiOrigin) {
    return {
      ok: false,
      code: "INVALID_ORIGIN",
      message: "Origin máy chủ HIS không hợp lệ.",
    };
  }

  const bearerToken = await readBearerToken(storage, apiOrigin);
  if (!bearerToken) {
    return noTokenResult();
  }

  try {
    const querySuffix = typeof query === "string" && query.trim() !== "" ? `?${query.trim()}` : "";
    const staffUrl = `${apiOrigin}/api/his/v1/dm-nhan-vien/tong-hop${querySuffix}`;
    const res = await fetchWithTimeout(
      fetchImpl,
      staffUrl,
      bearerToken,
      "application/json, text/plain, */*",
      timeoutMs
    );

    if (res.status === 401 || res.status === 403) {
      await clearBearerToken(storage, apiOrigin);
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

/**
 * Validates that a `chrome.runtime.onMessage` sender belongs to the extension popup
 * or an allowed HIS web origin (`10.212.1.100:2320` or `https://his.vdug.org`).
 *
 * @param {chrome.runtime.MessageSender} sender
 * @param {string} [runtimeId]
 * @returns {boolean}
 */
export function isAuthorizedSender(sender, runtimeId) {
  if (!sender || typeof sender !== "object") {
    return false;
  }

  if (runtimeId && typeof sender.id === "string" && sender.id !== runtimeId) {
    return false;
  }

  const extOrigin = runtimeId ? `chrome-extension://${runtimeId}` : null;

  if (sender.tab && typeof sender.tab === "object") {
    if (typeof sender.origin === "string" && sender.origin.trim() !== "") {
      return isAllowedHisOrigin(sender.origin);
    }
    if (typeof sender.url === "string" && sender.url.trim() !== "") {
      return isAllowedHisOrigin(sender.url);
    }
    return isAllowedHisOrigin(sender.tab.url);
  }

  if (typeof sender.origin === "string" && sender.origin.trim() !== "") {
    if (extOrigin && sender.origin === extOrigin) {
      return true;
    }
    return isAllowedHisOrigin(sender.origin);
  }

  if (typeof sender.url === "string" && sender.url.trim() !== "") {
    if (extOrigin && sender.url.startsWith(`${extOrigin}/`)) {
      return true;
    }
    return isAllowedHisOrigin(sender.url);
  }

  return Boolean(runtimeId && sender.id === runtimeId);
}

/**
 * Resolves `{ webOrigin, apiOrigin, hasExplicitOrigin }` from message hints or sender metadata.
 * Ignores `chrome-extension://` origins so Popup requests without `hisOrigin` report `hasExplicitOrigin: false`.
 *
 * @param {object} [message]
 * @param {chrome.runtime.MessageSender} [sender]
 * @returns {{ webOrigin: string, apiOrigin: string, hasExplicitOrigin: boolean }}
 */
export function resolveRequestOrigins(message, sender) {
  const candidates = [
    message?.hisOrigin,
    message?.tabUrl,
    sender?.origin,
    sender?.tab?.url,
    sender?.url,
  ];

  for (const candidate of candidates) {
    if (typeof candidate !== "string") {
      continue;
    }
    const trimmed = candidate.trim();
    if (!trimmed || trimmed.startsWith("chrome-extension://")) {
      continue;
    }
    const ctx = resolveHisOriginContext(trimmed);
    if (ctx) {
      return {
        webOrigin: ctx.webOrigin,
        apiOrigin: ctx.apiOrigin,
        hasExplicitOrigin: true,
      };
    }
  }

  return {
    webOrigin: HIS_WEB_ORIGIN,
    apiOrigin: HIS_API_ORIGIN,
    hasExplicitOrigin: false,
  };
}

function projectDecodedSigner(rawToken, nowMs) {
  if (!rawToken) {
    return null;
  }
  const decoded = decodeJwtSigner(rawToken, { nowMs });
  if (!decoded.ok) {
    return null;
  }
  return {
    nhanVienId: decoded.signer.nhanVienId,
    userName: decoded.signer.userName,
    fullName: decoded.signer.fullName,
    displayLabel: decoded.signer.displayLabel,
    isExpired: decoded.signer.isExpired,
  };
}

async function readOriginAuthSnapshot(storage, pair, nowMs) {
  const tokenKey = getBearerTokenStorageKey(pair.apiOrigin);
  const capturedAtKey = getTokenCapturedAtStorageKey(pair.apiOrigin);
  const keys =
    pair.apiOrigin === HIS_API_ORIGIN
      ? [tokenKey, capturedAtKey, STORAGE_KEYS.BEARER_TOKEN, STORAGE_KEYS.TOKEN_CAPTURED_AT]
      : [tokenKey, capturedAtKey];

  const stored = await storage.get(keys);
  const scopedToken = stored?.[tokenKey];
  const hasScopedToken = typeof scopedToken === "string" && scopedToken.trim() !== "";
  const legacyToken =
    pair.apiOrigin === HIS_API_ORIGIN ? stored?.[STORAGE_KEYS.BEARER_TOKEN] : null;
  const hasLegacyToken = typeof legacyToken === "string" && legacyToken.trim() !== "";

  const rawToken = hasScopedToken ? scopedToken : hasLegacyToken ? legacyToken : null;
  const hasToken = Boolean(rawToken);
  const tokenCapturedAt = hasScopedToken
    ? (stored?.[capturedAtKey] ?? null)
    : hasLegacyToken
      ? (stored?.[STORAGE_KEYS.TOKEN_CAPTURED_AT] ?? null)
      : null;

  return {
    id: pair.id,
    webOrigin: pair.webOrigin,
    apiOrigin: pair.apiOrigin,
    hasToken,
    tokenCapturedAt,
    signer: projectDecodedSigner(rawToken, nowMs),
  };
}

async function resolveAuthStatus(storage, originResolution, nowMs) {
  const { apiOrigin, hasExplicitOrigin } = originResolution;

  if (hasExplicitOrigin) {
    const pair =
      HIS_ORIGIN_PAIRS.find((entry) => entry.apiOrigin === apiOrigin) ?? HIS_ORIGIN_PAIRS[0];
    const snapshot = await readOriginAuthSnapshot(storage, pair, nowMs);
    return {
      ok: true,
      hasToken: snapshot.hasToken,
      apiOrigin: snapshot.apiOrigin,
      webOrigin: snapshot.webOrigin,
      tokenCapturedAt: snapshot.tokenCapturedAt,
      signer: snapshot.signer,
    };
  }

  const snapshots = await Promise.all(
    HIS_ORIGIN_PAIRS.map((pair) => readOriginAuthSnapshot(storage, pair, nowMs))
  );

  const byCapturedDesc = (a, b) => (b.tokenCapturedAt ?? 0) - (a.tokenCapturedAt ?? 0);
  const activeSessions = snapshots
    .filter((entry) => entry.hasToken && !entry.signer?.isExpired)
    .sort(byCapturedDesc);
  const tokenSessions = snapshots.filter((entry) => entry.hasToken).sort(byCapturedDesc);
  const fallbackDefault =
    snapshots.find((entry) => entry.apiOrigin === HIS_API_ORIGIN) ?? snapshots[0];

  const chosen = activeSessions[0] ?? tokenSessions[0] ?? fallbackDefault;

  return {
    ok: true,
    hasToken: chosen.hasToken,
    apiOrigin: chosen.apiOrigin,
    webOrigin: chosen.webOrigin,
    tokenCapturedAt: chosen.tokenCapturedAt,
    signer: chosen.signer,
    origins: snapshots,
  };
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
 * @param {{ fetchImpl?: typeof fetch, storage?: chrome.storage.StorageArea, timeoutMs?: number, runtimeId?: string, nowMs?: number }} [deps]
 * @returns {(message: any, sender: chrome.runtime.MessageSender, sendResponse: (response?: any) => void) => boolean}
 */
export function createMessageHandler(deps = {}) {
  const { storage = chrome?.storage?.session, runtimeId = chrome?.runtime?.id } = deps;
  const coverSheetInFlightMap = deps.coverSheetInFlightMap ?? deps.inFlightMap ?? new Map();
  const referralInFlightMap = deps.referralInFlightMap ?? new Map();
  const consultationInFlightMap = deps.consultationInFlightMap ?? new Map();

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

    const originResolution = resolveRequestOrigins(message, sender);
    const { apiOrigin, webOrigin } = originResolution;

    if (message.type === MESSAGE_TYPES.GET_LATEST_SURGERY) {
      return respondWithPromise(
        fetchLatestSurgery(message.nbDotDieuTriId, {
          ...deps,
          storage,
          apiOrigin,
          webOrigin,
        }),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.GET_STAFF_DIRECTORY) {
      return respondWithPromise(
        fetchStaffDirectory({
          ...deps,
          storage,
          query: message.query,
          apiOrigin,
          webOrigin,
        }),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
      return respondWithPromise(
        getCoverSheetStatus(message.nbDotDieuTriId, {
          ...deps,
          storage,
          apiOrigin,
          webOrigin,
        }),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER) {
      return respondWithPromise(
        assignCoverSheetSigner(message.nbDotDieuTriId, {
          ...deps,
          storage,
          apiOrigin,
          webOrigin,
          ...(typeof message.includeMucB === "boolean"
            ? { includeMucB: message.includeMucB }
            : {}),
          inFlightMap: coverSheetInFlightMap,
        }),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
      return respondWithPromise(
        getReferralStatus(message.nbDotDieuTriId, {
          ...deps,
          storage,
          apiOrigin,
          webOrigin,
        }),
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
            apiOrigin,
            webOrigin,
            inFlightMap: referralInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT) {
      return respondWithPromise(
        resolveConsultationPatientId(message.consultationId, {
          ...deps,
          storage,
          apiOrigin,
          webOrigin,
        }),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.GET_CONSULTATION_CONTEXT) {
      return respondWithPromise(
        getConsultationContext(
          {
            nbDotDieuTriId: message.nbDotDieuTriId,
            patientId: message.patientId,
            consultationId: message.consultationId,
            settings: message.settings,
          },
          {
            ...deps,
            storage,
            apiOrigin,
            webOrigin,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS) {
      return respondWithPromise(
        getConsultationExtractStatus(
          {
            nbDotDieuTriId: message.nbDotDieuTriId,
            patientId: message.patientId,
            consultationId: message.consultationId,
          },
          {
            ...deps,
            storage,
            apiOrigin,
            webOrigin,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT) {
      return respondWithPromise(
        signConsultationExtract(
          {
            nbDotDieuTriId: message.nbDotDieuTriId,
            patientId: message.patientId,
            consultationId: message.consultationId,
          },
          {
            ...deps,
            storage,
            apiOrigin,
            webOrigin,
            inFlightMap: consultationInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
      return respondWithPromise(
        resolveAuthStatus(storage, originResolution, deps.nowMs),
        sendResponse,
        "Failed to read auth status."
      );
    }

    return false;
  };
}
