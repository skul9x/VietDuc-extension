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
  parseSurgeryJsonPayload,
  parseSurgeryXmlWithMeta,
  selectSurgeryReports,
} from "../shared/his-parser.js";
import { decodeJwtSigner } from "../shared/jwt-decoder.js";
import { isAllowedHisOrigin, resolveHisOriginContext } from "../shared/url-parser.js";
import { assignCoverSheetSigner, getCoverSheetStatus } from "./cover-sheet-service.js";
import { autoFillAndSignMucA } from "./muc-a-service.js";
import {
  addP205L2QueueItem,
  clearP205L2Queue,
  getConsultationContext,
  getConsultationExtractStatus,
  getP205L2QueueState,
  removeP205L2QueueItemFromStorage,
  resolveConsultationPatientId,
  runP205L2BatchSign,
  signConsultationExtract,
} from "./consultation-service.js";
import {
  addDirectorL2QueueItem,
  clearDirectorL2Queue,
  getDirectorL2QueueState,
  getPatientAddress,
  getReferralStatus,
  removeDirectorL2QueueItemFromStorage,
  runDirectorL2BatchSign,
  signDirectorTwoForms,
  signDischargeFourForms,
  signReferralFourForms,
} from "./referral-service.js";
import {
  collectOriginCatalogKeysForEviction,
  fetchWithTwoTierCache,
  getStorageScopedMap,
} from "./session-catalog-cache.js";
import {
  getPreopPipelineState,
  runPreopCareLevel2,
  runPreopCement,
  runPreopEnema,
  runPreopMeal,
  runPreopMedicine,
} from "./preop-service.js";

const DEFAULT_TIMEOUT_MS = 10_000;
const CATALOG_CACHE_PREFIXES = Object.freeze([
  STORAGE_KEYS.STAFF_CATALOG_ORIGIN_PREFIX,
  STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX,
  STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX,
]);
const storageMutexes = new WeakMap();
const tokenCacheByStorage = new WeakMap();
const clearTokenInFlightByStorage = new WeakMap();

function runWithStorageLock(storage, task) {
  if (!storage || typeof storage !== "object") {
    return task();
  }
  const previous = storageMutexes.get(storage) ?? Promise.resolve();
  const current = previous.catch(() => { }).then(() => task());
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
 * Returns the scoped `chrome.storage.session` key for the Staff Directory cache of a given `apiOrigin` and `query`.
 *
 * @param {string} [apiOrigin]
 * @param {string} [query]
 * @returns {string}
 */
export function getStaffCatalogStorageKey(
  apiOrigin = HIS_API_ORIGIN,
  query = STAFF_DIRECTORY_QUERY
) {
  const normalizedOrigin = normalizeApiOrigin(apiOrigin) ?? HIS_API_ORIGIN;
  const normalizedQuery = typeof query === "string" ? query.trim() : STAFF_DIRECTORY_QUERY;
  if (normalizedQuery === STAFF_DIRECTORY_QUERY) {
    return `${STORAGE_KEYS.STAFF_CATALOG_ORIGIN_PREFIX}${normalizedOrigin}`;
  }
  return `${STORAGE_KEYS.STAFF_CATALOG_ORIGIN_PREFIX}${normalizedOrigin}::${normalizedQuery}`;
}

function extractBearerFromStoredMap(stored, resolvedOrigin) {
  const scopedKey = getBearerTokenStorageKey(resolvedOrigin);
  const scopedToken = stored?.[scopedKey];
  if (typeof scopedToken === "string" && scopedToken.trim() !== "") {
    return scopedToken.trim();
  }

  if (resolvedOrigin === HIS_API_ORIGIN) {
    const legacyToken = stored?.[STORAGE_KEYS.BEARER_TOKEN];
    if (typeof legacyToken === "string" && legacyToken.trim() !== "") {
      return legacyToken.trim();
    }
  }

  return null;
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
  const token = extractBearerFromStoredMap(stored, resolvedOrigin);

  const tokenCache = getStorageScopedMap(tokenCacheByStorage, storage);
  if (token) {
    tokenCache?.set(resolvedOrigin, token);
    return token;
  }

  tokenCache?.delete(resolvedOrigin);
  return null;
}

/**
 * Writes the Bearer token for a specific `apiOrigin` under dedicated per-origin keys,
 * serialized by a per-storage async mutex with an O(1) in-memory fast-path cache.
 * Syncs legacy keys only for `HIS_API_ORIGIN`.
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

  const tokenCache = getStorageScopedMap(tokenCacheByStorage, storage);
  if (tokenCache?.get(resolvedOrigin) === cleanToken) {
    return false;
  }

  return runWithStorageLock(storage, async () => {
    if (tokenCache?.get(resolvedOrigin) === cleanToken) {
      return false;
    }

    const scopedTokenKey = getBearerTokenStorageKey(resolvedOrigin);
    const scopedCapturedAtKey = getTokenCapturedAtStorageKey(resolvedOrigin);
    const existing = await storage.get(scopedTokenKey);

    if (existing?.[scopedTokenKey] === cleanToken) {
      tokenCache?.set(resolvedOrigin, cleanToken);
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
    tokenCache?.set(resolvedOrigin, cleanToken);
    return true;
  });
}

/**
 * Clears the Bearer token, timestamp, and cached Staff Directory entries for a specific `apiOrigin`
 * in a single batched `storage.remove` call without affecting other origins.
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

  const originMap = getStorageScopedMap(clearTokenInFlightByStorage, storage);
  const existing = originMap?.get(resolvedOrigin);
  if (existing) {
    return existing;
  }

  const executionPromise = runWithStorageLock(storage, async () => {
    getStorageScopedMap(tokenCacheByStorage, storage)?.delete(resolvedOrigin);

    const defaultStaffKey = getStaffCatalogStorageKey(resolvedOrigin);
    const evictedCatalogKeys = await collectOriginCatalogKeysForEviction(
      storage,
      resolvedOrigin,
      CATALOG_CACHE_PREFIXES
    );

    const keysToRemoveSet = new Set([
      getBearerTokenStorageKey(resolvedOrigin),
      getTokenCapturedAtStorageKey(resolvedOrigin),
      defaultStaffKey,
      ...evictedCatalogKeys,
    ]);
    if (resolvedOrigin === HIS_API_ORIGIN) {
      keysToRemoveSet.add(STORAGE_KEYS.BEARER_TOKEN);
      keysToRemoveSet.add(STORAGE_KEYS.TOKEN_CAPTURED_AT);
    }
    await storage.remove([...keysToRemoveSet]);
  }).finally(() => {
    if (originMap?.get(resolvedOrigin) === executionPromise) {
      originMap.delete(resolvedOrigin);
    }
  });

  originMap?.set(resolvedOrigin, executionPromise);
  return executionPromise;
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

function createAbortError() {
  const err = new Error("The operation was aborted.");
  err.name = "AbortError";
  return err;
}

function readResponseBodyWithSignal(res, responseType, signal) {
  const bodyPromise = Promise.resolve(
    responseType === "text"
      ? res.text()
      : responseType === "arrayBuffer"
        ? res.arrayBuffer()
        : res.json()
  );
  if (signal?.aborted) {
    void bodyPromise.catch(() => { });
    return Promise.reject(createAbortError());
  }
  if (!signal || typeof signal.addEventListener !== "function") {
    return bodyPromise;
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) {
        return;
      }
      settled = true;
      void bodyPromise.catch(() => { });
      reject(createAbortError());
    };
    const cleanup = () => {
      if (typeof signal.removeEventListener === "function") {
        signal.removeEventListener("abort", onAbort);
      }
    };

    signal.addEventListener("abort", onAbort, { once: true });
    bodyPromise.then(
      (value) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve(value);
      },
      (error) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(error);
      }
    );
  });
}

async function fetchWithTimeout(
  fetchImpl,
  url,
  bearerToken,
  acceptHeader,
  timeoutMs,
  responseType = "json"
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${bearerToken}`,
        Accept: acceptHeader,
      },
      signal: controller.signal,
    });
    if (res.status === 401 || res.status === 403 || !res.ok) {
      return { res, body: null };
    }
    const body = await readResponseBodyWithSignal(res, responseType, controller.signal);
    return { res, body };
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

function forbiddenResult(
  message = "Tài khoản không có quyền truy cập chức năng này (HTTP 403)."
) {
  return {
    ok: false,
    code: "FORBIDDEN",
    status: 403,
    message,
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

const MAX_SURGERY_REPORT_LOADS = 5;

async function decompressGzipBytesToText(arrayBuffer) {
  if (!arrayBuffer) {
    throw new Error("Empty fileDuLieu payload.");
  }
  const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  if (bytes.length === 0) {
    throw new Error("Empty fileDuLieu payload.");
  }
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream !== "function") {
      throw new Error("DecompressionStream is unavailable for gzip payload.");
    }
    return new Response(
      new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))
    ).text();
  }
  return new TextDecoder("utf-8").decode(bytes);
}

function buildPhieuInSurgeryFallback(report) {
  if (!report?.fallbackServiceName) {
    return { data: null, parentServiceId: null };
  }
  return {
    data: {
      chanDoan: null,
      tenDichVu: cleanServiceName(report.fallbackServiceName),
      tenDichVuRaw: report.fallbackServiceName,
      thoiGianThucHien: report.thoiGianThucHien,
      soPhieu: report.soPhieu,
      source: "phieu_in_fallback",
    },
    parentServiceId: null,
  };
}

async function loadSingleSurgeryReport(report, ctx) {
  const { fetchImpl, storage, bearerToken, timeoutMs, apiOrigin } = ctx;

  if (report.xmlPath) {
    const encodedXmlPath = encodeRelativePath(report.xmlPath);
    const xmlUrl = `${apiOrigin}/api/his/v1/files/${encodedXmlPath}`;
    const { res: xmlRes, body: xmlText } = await fetchWithTimeout(
      fetchImpl,
      xmlUrl,
      bearerToken,
      "application/xml, text/xml, text/plain, */*",
      timeoutMs,
      "text"
    );

    if (xmlRes.status === 401) {
      await clearBearerToken(storage, apiOrigin);
      return { terminal: unauthorizedResult() };
    }

    if (xmlRes.status === 403) {
      return {
        terminal: forbiddenResult("Tài khoản không có quyền tải file XML phẫu thuật (HTTP 403)."),
      };
    }

    if (!xmlRes.ok) {
      return {
        terminal: {
          ok: false,
          code: "API_ERROR",
          message: `Lỗi tải file XML phẫu thuật (HTTP ${xmlRes.status}).`,
        },
      };
    }

    const parsed = parseSurgeryXmlWithMeta(xmlText);
    return {
      data: {
        chanDoan: parsed.chanDoan || null,
        tenDichVu: parsed.tenDichVu,
        tenDichVuRaw: parsed.tenDichVuRaw,
        thoiGianThucHien: report.thoiGianThucHien,
        soPhieu: report.soPhieu,
        source: "xml",
      },
      parentServiceId: parsed.chiDinhTuDichVuId,
    };
  }

  const soPhieu =
    typeof report.soPhieu === "number" && Number.isFinite(report.soPhieu)
      ? String(report.soPhieu)
      : typeof report.soPhieu === "string"
        ? report.soPhieu.trim()
        : "";

  if (soPhieu) {
    try {
      const ptTtUrl = `${apiOrigin}/api/his/v1/nb-dv-cdha-tdcn-pt-tt/pt-tt/phieu-pt-tt/${encodeURIComponent(soPhieu)}`;
      const { res: ptTtRes, body: ptTtJson } = await fetchWithTimeout(
        fetchImpl,
        ptTtUrl,
        bearerToken,
        "application/json, text/plain, */*",
        timeoutMs,
        "json"
      );

      if (ptTtRes.status === 401) {
        await clearBearerToken(storage, apiOrigin);
        return { terminal: unauthorizedResult() };
      }

      if (ptTtRes.ok) {
        const fileDuLieu =
          typeof ptTtJson?.data?.fileDuLieu === "string" ? ptTtJson.data.fileDuLieu.trim() : "";
        if (fileDuLieu) {
          const encodedGzPath = encodeRelativePath(fileDuLieu);
          const gzUrl = `${apiOrigin}/api/his/v1/files/${encodedGzPath}`;
          const { res: gzRes, body: gzBytes } = await fetchWithTimeout(
            fetchImpl,
            gzUrl,
            bearerToken,
            "application/octet-stream, application/json, text/plain, */*",
            timeoutMs,
            "arrayBuffer"
          );

          if (gzRes.status === 401) {
            await clearBearerToken(storage, apiOrigin);
            return { terminal: unauthorizedResult() };
          }

          if (gzRes.ok && gzBytes) {
            const jsonText = await decompressGzipBytesToText(gzBytes);
            const parsed = parseSurgeryJsonPayload(jsonText);
            return {
              data: {
                chanDoan: parsed.chanDoan || null,
                tenDichVu:
                  parsed.tenDichVu || cleanServiceName(report.fallbackServiceName || ""),
                tenDichVuRaw: parsed.tenDichVuRaw || report.fallbackServiceName || "",
                thoiGianThucHien: report.thoiGianThucHien,
                soPhieu: report.soPhieu,
                source: "phieu_pt_tt_gz",
              },
              parentServiceId: parsed.chiDinhTuDichVuId,
            };
          }
        }
      }
    } catch (error) {
      if (error?.name === "AbortError") {
        throw error;
      }
    }
  }

  return buildPhieuInSurgeryFallback(report);
}

/**
 * Fetches the latest surgical report (P114) for a patient treatment ID using the stored Bearer token
 * scoped to `deps.apiOrigin` (or `HIS_API_ORIGIN` by default), falling back to unsigned
 * `phieu-pt-tt` `.gz` report data and parent surgery links (`chiDinhTuDichVuId`).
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
    const { res: phieuInRes, body: phieuInJson } = await fetchWithTimeout(
      fetchImpl,
      phieuInUrl,
      bearerToken,
      "application/json, text/plain, */*",
      timeoutMs,
      "json"
    );

    if (phieuInRes.status === 401) {
      await clearBearerToken(storage, apiOrigin);
      return unauthorizedResult();
    }

    if (phieuInRes.status === 403) {
      return forbiddenResult("Tài khoản không có quyền tải danh sách phiếu in (HTTP 403).");
    }

    if (!phieuInRes.ok) {
      return {
        ok: false,
        code: "API_ERROR",
        message: `Lỗi tải danh sách phiếu in (HTTP ${phieuInRes.status}).`,
      };
    }

    const reports = selectSurgeryReports(phieuInJson);
    if (reports.length === 0) {
      return {
        ok: false,
        code: "NO_SURGERY_REPORT",
        message: "Bệnh nhân chưa có Phiếu phẫu thuật (P114).",
      };
    }

    const reportBySoPhieu = new Map();
    for (const r of reports) {
      const key =
        typeof r.soPhieu === "number" && Number.isFinite(r.soPhieu)
          ? String(r.soPhieu)
          : typeof r.soPhieu === "string"
            ? r.soPhieu.trim()
            : "";
      if (key && !reportBySoPhieu.has(key)) {
        reportBySoPhieu.set(key, r);
      }
    }

    const ctx = { fetchImpl, storage, bearerToken, timeoutMs, apiOrigin };
    const visited = new Set();
    let loadsCount = 0;

    const resolveWithParent = async (startReport) => {
      if (visited.has(startReport) || loadsCount >= MAX_SURGERY_REPORT_LOADS) {
        return { result: null };
      }
      visited.add(startReport);
      loadsCount += 1;
      let current = await loadSingleSurgeryReport(startReport, ctx);
      if (current.terminal) {
        return { terminal: current.terminal };
      }

      while (loadsCount < MAX_SURGERY_REPORT_LOADS && current.parentServiceId) {
        const parentReport = reportBySoPhieu.get(current.parentServiceId);
        if (!parentReport || visited.has(parentReport)) {
          break;
        }
        visited.add(parentReport);
        loadsCount += 1;
        const parentRes = await loadSingleSurgeryReport(parentReport, ctx);
        if (parentRes.terminal) {
          return { terminal: parentRes.terminal };
        }
        if (parentRes.data?.chanDoan) {
          current = parentRes;
        } else {
          break;
        }
      }

      return { result: current };
    };

    const first = await resolveWithParent(reports[0]);
    if (first.terminal) {
      return first.terminal;
    }

    let best = first.result;
    if (!best?.data?.chanDoan && reports.length > 1) {
      for (let i = 1; i < reports.length && loadsCount < MAX_SURGERY_REPORT_LOADS; i += 1) {
        const candidateReport = reports[i];
        if (visited.has(candidateReport)) {
          continue;
        }
        const candidate = await resolveWithParent(candidateReport);
        if (candidate.terminal) {
          return candidate.terminal;
        }
        if (candidate.result?.data?.chanDoan) {
          best = candidate.result;
          break;
        }
        if (!best?.data && candidate.result?.data) {
          best = candidate.result;
        }
      }
    }

    if (best?.data) {
      return {
        ok: true,
        data: best.data,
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

export async function fetchStaffDirectory(deps = {}) {
  const {
    fetchImpl = globalThis.fetch,
    storage = chrome?.storage?.session,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    query = STAFF_DIRECTORY_QUERY,
    forceRefresh = false,
    nowMs,
  } = deps;

  const apiOrigin = normalizeApiOrigin(deps.apiOrigin ?? deps.webOrigin);
  if (!apiOrigin) {
    return {
      ok: false,
      code: "INVALID_ORIGIN",
      message: "Origin máy chủ HIS không hợp lệ.",
    };
  }

  const normalizedQuery = typeof query === "string" ? query.trim() : "";
  const cacheQuery = typeof query === "string" ? normalizedQuery : STAFF_DIRECTORY_QUERY;
  const cacheKey = getStaffCatalogStorageKey(apiOrigin, cacheQuery);
  const providedToken =
    typeof deps.bearerToken === "string" && deps.bearerToken.trim() !== ""
      ? deps.bearerToken.trim()
      : null;

  return fetchWithTwoTierCache({
    storage,
    cacheKey,
    apiOrigin,
    ...(providedToken ? { bearerToken: providedToken } : {}),
    forceRefresh,
    nowMs,
    validateData: (data) => Array.isArray(data),
    ...(providedToken
      ? {}
      : {
        tokenReader: async ({
          storage: targetStorage,
          cacheKey: key,
          apiOrigin: origin,
          forceRefresh: skipTier2,
        }) => {
          if (!skipTier2 && targetStorage && typeof targetStorage.get === "function") {
            const scopedTokenKey = getBearerTokenStorageKey(origin);
            const keysToRead =
              origin === HIS_API_ORIGIN
                ? [key, scopedTokenKey, STORAGE_KEYS.BEARER_TOKEN]
                : [key, scopedTokenKey];
            const stored = await targetStorage.get(keysToRead);
            const bearerToken = extractBearerFromStoredMap(stored, origin);
            const tokenCache = getStorageScopedMap(tokenCacheByStorage, targetStorage);
            if (bearerToken) {
              tokenCache?.set(origin, bearerToken);
            } else {
              tokenCache?.delete(origin);
            }
            return {
              bearerToken,
              tier2Entry: stored?.[key] ?? null,
            };
          }
          return {
            bearerToken: await readBearerToken(targetStorage, origin),
            tier2Entry: null,
          };
        },
      }),
    fetcher: async (bearerToken) => {
      try {
        const querySuffix = normalizedQuery !== "" ? `?${normalizedQuery}` : "";
        const staffUrl = `${apiOrigin}/api/his/v1/dm-nhan-vien/tong-hop${querySuffix}`;
        const { res, body: staffJson } = await fetchWithTimeout(
          fetchImpl,
          staffUrl,
          bearerToken,
          "application/json, text/plain, */*",
          timeoutMs,
          "json"
        );

        if (res.status === 401) {
          await clearBearerToken(storage, apiOrigin);
          return unauthorizedResult();
        }

        if (res.status === 403) {
          return forbiddenResult("Tài khoản không có quyền tải danh sách nhân viên (HTTP 403).");
        }

        if (!res.ok) {
          return {
            ok: false,
            code: "API_ERROR",
            message: `Lỗi tải danh sách nhân viên (HTTP ${res.status}).`,
          };
        }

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
    },
  });
}

/**
 * Validates that a `chrome.runtime.onMessage` sender belongs to the extension popup
 * or an allowed HIS web origin (`10.212.1.100:2320` or `https://his.vduh.org`).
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

function getOriginAuthKeys(pair) {
  const tokenKey = getBearerTokenStorageKey(pair.apiOrigin);
  const capturedAtKey = getTokenCapturedAtStorageKey(pair.apiOrigin);
  return pair.apiOrigin === HIS_API_ORIGIN
    ? [tokenKey, capturedAtKey, STORAGE_KEYS.BEARER_TOKEN, STORAGE_KEYS.TOKEN_CAPTURED_AT]
    : [tokenKey, capturedAtKey];
}

function buildOriginAuthSnapshot(stored, pair, nowMs) {
  const tokenKey = getBearerTokenStorageKey(pair.apiOrigin);
  const capturedAtKey = getTokenCapturedAtStorageKey(pair.apiOrigin);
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
  const canReadStorage = Boolean(storage && typeof storage.get === "function");

  if (hasExplicitOrigin) {
    const pair =
      HIS_ORIGIN_PAIRS.find((entry) => entry.apiOrigin === apiOrigin) ?? HIS_ORIGIN_PAIRS[0];
    const stored = canReadStorage ? await storage.get(getOriginAuthKeys(pair)) : {};
    const snapshot = buildOriginAuthSnapshot(stored, pair, nowMs);
    return {
      ok: true,
      hasToken: snapshot.hasToken,
      apiOrigin: snapshot.apiOrigin,
      webOrigin: snapshot.webOrigin,
      tokenCapturedAt: snapshot.tokenCapturedAt,
      signer: snapshot.signer,
    };
  }

  const allKeys = HIS_ORIGIN_PAIRS.flatMap((pair) => getOriginAuthKeys(pair));
  const stored = canReadStorage ? await storage.get(allKeys) : {};
  const snapshots = HIS_ORIGIN_PAIRS.map((pair) => buildOriginAuthSnapshot(stored, pair, nowMs));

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
  const localStorage = deps.localStorage ?? chrome?.storage?.local;
  const coverSheetInFlightMap = deps.coverSheetInFlightMap ?? deps.inFlightMap ?? new Map();
  const referralInFlightMap = deps.referralInFlightMap ?? new Map();
  const directorBatchInFlightMap = deps.directorBatchInFlightMap ?? new Map();
  const consultationInFlightMap = deps.consultationInFlightMap ?? new Map();
  const p205BatchInFlightMap = deps.p205BatchInFlightMap ?? new Map();
  const preopInFlightMap = deps.preopInFlightMap ?? new Map();
  const mucAInFlightMap = deps.mucAInFlightMap ?? new Map();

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
          forceRefresh: deps.forceRefresh === true || message.forceRefresh === true,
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
          ...(message.settings !== undefined ? { settings: message.settings } : {}),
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
          localStorage,
          apiOrigin,
          webOrigin,
          batchInFlightMap: directorBatchInFlightMap,
          ...(message.mode !== undefined ? { mode: message.mode } : {}),
        }),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.GET_PATIENT_ADDRESS) {
      return respondWithPromise(
        getPatientAddress(message.nbDotDieuTriId, {
          ...deps,
          storage,
          apiOrigin,
          webOrigin,
        }),
        sendResponse
      );
    }

    if (
      message.type === MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS ||
      message.type === MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL
    ) {
      return respondWithPromise(
        signReferralFourForms(
          message.nbDotDieuTriId,
          {
            settings: message.settings,
            ...(message.patientName !== undefined ? { patientName: message.patientName } : {}),
            ...(message.maHoSo !== undefined ? { maHoSo: message.maHoSo } : {}),
          },
          {
            ...deps,
            storage,
            localStorage,
            apiOrigin,
            webOrigin,
            inFlightMap: referralInFlightMap,
            batchInFlightMap: directorBatchInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS) {
      return respondWithPromise(
        signDischargeFourForms(
          message.nbDotDieuTriId,
          {
            settings: message.settings,
            ...(message.patientName !== undefined ? { patientName: message.patientName } : {}),
            ...(message.maHoSo !== undefined ? { maHoSo: message.maHoSo } : {}),
          },
          {
            ...deps,
            storage,
            localStorage,
            apiOrigin,
            webOrigin,
            inFlightMap: referralInFlightMap,
            batchInFlightMap: directorBatchInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS) {
      return respondWithPromise(
        signDirectorTwoForms(
          message.nbDotDieuTriId,
          {
            settings: message.settings,
          },
          {
            ...deps,
            storage,
            localStorage,
            apiOrigin,
            webOrigin,
            inFlightMap: referralInFlightMap,
            batchInFlightMap: directorBatchInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.GET_DIRECTOR_L2_QUEUE_STATE) {
      return respondWithPromise(
        getDirectorL2QueueState(
          { apiOrigin },
          {
            ...deps,
            storage,
            localStorage,
            apiOrigin,
            webOrigin,
            inFlightMap: directorBatchInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.ADD_DIRECTOR_L2_QUEUE_ITEM) {
      const itemPayload =
        message.item && typeof message.item === "object" && !Array.isArray(message.item)
          ? message.item
          : message;
      return respondWithPromise(
        addDirectorL2QueueItem(
          {
            nbDotDieuTriId: itemPayload.nbDotDieuTriId,
            patientId: itemPayload.patientId,
            maHoSo: itemPayload.maHoSo,
            patientName: itemPayload.patientName,
            formsSnapshot: itemPayload.formsSnapshot,
            status: itemPayload.status,
            lastMessage: itemPayload.lastMessage,
          },
          {
            ...deps,
            storage,
            localStorage,
            apiOrigin,
            webOrigin,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.REMOVE_DIRECTOR_L2_QUEUE_ITEM) {
      return respondWithPromise(
        removeDirectorL2QueueItemFromStorage(
          {
            nbDotDieuTriId: message.nbDotDieuTriId,
            patientId: message.patientId,
          },
          {
            ...deps,
            storage,
            localStorage,
            apiOrigin,
            webOrigin,
            inFlightMap: directorBatchInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.CLEAR_DIRECTOR_L2_QUEUE) {
      return respondWithPromise(
        clearDirectorL2Queue(
          { apiOrigin },
          {
            ...deps,
            storage,
            localStorage,
            apiOrigin,
            webOrigin,
            inFlightMap: directorBatchInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.RUN_DIRECTOR_L2_BATCH_SIGN) {
      return respondWithPromise(
        runDirectorL2BatchSign(
          {
            ...(message.settings !== undefined ? { settings: message.settings } : {}),
          },
          {
            ...deps,
            storage,
            localStorage,
            apiOrigin,
            webOrigin,
            inFlightMap: directorBatchInFlightMap,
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
            ...(message.routeType !== undefined ? { routeType: message.routeType } : {}),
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
            localStorage,
            apiOrigin,
            webOrigin,
            batchInFlightMap: p205BatchInFlightMap,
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
            ...(message.maHoSo !== undefined ? { maHoSo: message.maHoSo } : {}),
            ...(message.patientName !== undefined ? { patientName: message.patientName } : {}),
          },
          {
            ...deps,
            storage,
            localStorage,
            apiOrigin,
            webOrigin,
            inFlightMap: consultationInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE) {
      return respondWithPromise(
        getP205L2QueueState(
          { apiOrigin },
          {
            ...deps,
            storage,
            localStorage,
            apiOrigin,
            webOrigin,
            inFlightMap: p205BatchInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.ADD_P205_L2_QUEUE_ITEM) {
      const itemPayload =
        message.item && typeof message.item === "object" && !Array.isArray(message.item)
          ? message.item
          : message;
      return respondWithPromise(
        addP205L2QueueItem(
          {
            nbDotDieuTriId: itemPayload.nbDotDieuTriId,
            patientId: itemPayload.patientId,
            consultationId: itemPayload.consultationId,
            maHoSo: itemPayload.maHoSo,
            patientName: itemPayload.patientName,
            lichSuKyId: itemPayload.lichSuKyId,
            chair: itemPayload.chair,
            chairId: itemPayload.chairId,
            chairCode: itemPayload.chairCode,
            chairName: itemPayload.chairName,
            status: itemPayload.status,
            lastMessage: itemPayload.lastMessage,
          },
          {
            ...deps,
            storage,
            localStorage,
            apiOrigin,
            webOrigin,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.REMOVE_P205_L2_QUEUE_ITEM) {
      return respondWithPromise(
        removeP205L2QueueItemFromStorage(
          { consultationId: message.consultationId },
          {
            ...deps,
            storage,
            localStorage,
            apiOrigin,
            webOrigin,
            inFlightMap: p205BatchInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.CLEAR_P205_L2_QUEUE) {
      return respondWithPromise(
        clearP205L2Queue(
          { apiOrigin },
          {
            ...deps,
            storage,
            localStorage,
            apiOrigin,
            webOrigin,
            inFlightMap: p205BatchInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.RUN_P205_L2_BATCH_SIGN) {
      return respondWithPromise(
        runP205L2BatchSign(
          {
            ...(message.settings !== undefined ? { settings: message.settings } : {}),
          },
          {
            ...deps,
            storage,
            localStorage,
            apiOrigin,
            webOrigin,
            inFlightMap: p205BatchInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE) {
      return respondWithPromise(
        getPreopPipelineState(
          {
            nbDotDieuTriId: message.nbDotDieuTriId,
            patientId: message.patientId,
            hisOrigin: message.hisOrigin,
          },
          {
            ...deps,
            storage,
            apiOrigin,
            webOrigin,
            inFlightMap: preopInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.RUN_PREOP_CARE_LEVEL2) {
      return respondWithPromise(
        runPreopCareLevel2(
          {
            nbDotDieuTriId: message.nbDotDieuTriId,
            patientId: message.patientId,
            dateOffset: message.dateOffset,
            dateKey: message.dateKey,
            templateCase: message.templateCase,
            hisOrigin: message.hisOrigin,
          },
          {
            ...deps,
            storage,
            apiOrigin,
            webOrigin,
            inFlightMap: preopInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.RUN_PREOP_ENEMA) {
      return respondWithPromise(
        runPreopEnema(
          {
            nbDotDieuTriId: message.nbDotDieuTriId,
            patientId: message.patientId,
            hisOrigin: message.hisOrigin,
          },
          {
            ...deps,
            storage,
            apiOrigin,
            webOrigin,
            inFlightMap: preopInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.RUN_PREOP_MEDICINE) {
      return respondWithPromise(
        runPreopMedicine(
          {
            nbDotDieuTriId: message.nbDotDieuTriId,
            patientId: message.patientId,
            hisOrigin: message.hisOrigin,
          },
          {
            ...deps,
            storage,
            apiOrigin,
            webOrigin,
            inFlightMap: preopInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.RUN_PREOP_MEAL) {
      return respondWithPromise(
        runPreopMeal(
          {
            nbDotDieuTriId: message.nbDotDieuTriId,
            patientId: message.patientId,
            dateOffset: message.dateOffset,
            dateKey: message.dateKey,
            hisOrigin: message.hisOrigin,
          },
          {
            ...deps,
            storage,
            apiOrigin,
            webOrigin,
            inFlightMap: preopInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.RUN_PREOP_CEMENT) {
      return respondWithPromise(
        runPreopCement(
          {
            nbDotDieuTriId: message.nbDotDieuTriId,
            patientId: message.patientId,
            dateOffset: message.dateOffset,
            dateKey: message.dateKey ?? message.selectedDateKey,
            selectedDateKey: message.selectedDateKey,
            templateCase: message.templateCase,
            hisOrigin: message.hisOrigin,
          },
          {
            ...deps,
            storage,
            apiOrigin,
            webOrigin,
            inFlightMap: preopInFlightMap,
          }
        ),
        sendResponse
      );
    }

    if (message.type === MESSAGE_TYPES.AUTO_FILL_AND_SIGN_MUC_A) {
      return respondWithPromise(
        autoFillAndSignMucA(
          message.nbDotDieuTriId ?? message.patientId,
          {
            ngoaiKhoa: message.ngoaiKhoa,
            reasonOverride: message.reasonOverride,
          },
          {
            ...deps,
            storage,
            apiOrigin,
            webOrigin,
            inFlightMap: mucAInFlightMap,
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
