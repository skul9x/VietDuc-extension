import { CATALOG_CACHE_TTL_MS } from "../shared/constants.js";
import { isPlainObject } from "../shared/cover-sheet-domain.js";

const tier1ByStorage = new WeakMap();
const inFlightByStorage = new WeakMap();
const originKeysByStorage = new WeakMap();

/**
 * Returns a `Map` scoped to a specific `chrome.storage.StorageArea` instance.
 *
 * @param {WeakMap<object, Map<string, any>>} weakMap
 * @param {object} storage
 * @returns {Map<string, any> | null}
 */
export function getStorageScopedMap(weakMap, storage) {
  if (!storage || typeof storage !== "object") {
    return null;
  }
  let map = weakMap.get(storage);
  if (!map) {
    map = new Map();
    weakMap.set(storage, map);
  }
  return map;
}

/**
 * Validates that a cached catalog entry has a defined `data` payload and a finite `expiresAt` timestamp.
 *
 * @param {unknown} entry
 * @returns {boolean}
 */
export function isValidCatalogCacheEntry(entry) {
  return Boolean(
    isPlainObject(entry) &&
      entry.data !== undefined &&
      typeof entry.expiresAt === "number" &&
      Number.isFinite(entry.expiresAt)
  );
}

function trackOriginCacheKey(storage, apiOrigin, cacheKey) {
  if (!storage || typeof storage !== "object" || !apiOrigin || !cacheKey) {
    return;
  }
  const originMap = getStorageScopedMap(originKeysByStorage, storage);
  if (!originMap) {
    return;
  }
  let keySet = originMap.get(apiOrigin);
  if (!keySet) {
    keySet = new Set();
    originMap.set(apiOrigin, keySet);
  }
  keySet.add(cacheKey);
}

function noTokenResult() {
  return {
    ok: false,
    code: "NO_TOKEN",
    message:
      "Chưa đăng nhập HIS hoặc chưa bắt được Bearer token. Vui lòng mở/refresh trang HIS rồi thử lại.",
  };
}

/**
 * Fetches a catalog using a 2-tier cache:
 * - Tier 1: per-storage RAM `WeakMap<StorageArea, Map<string, { data, expiresAt }>>`
 * - Tier 2: `chrome.storage.session` with lazy TTL eviction
 * Includes per-`(storage, cacheKey)` in-flight Promise deduplication and `forceRefresh` bypass.
 *
 * @param {{
 *   storage?: chrome.storage.StorageArea,
 *   cacheKey: string,
 *   apiOrigin: string,
 *   bearerToken?: string | null,
 *   tokenReader?: (ctx: { storage: chrome.storage.StorageArea, cacheKey: string, apiOrigin: string, forceRefresh: boolean }) => Promise<{ bearerToken: string | null, tier2Entry?: unknown }>,
 *   forceRefresh?: boolean,
 *   ttlMs?: number,
 *   nowMs?: number,
 *   validateData?: (data: unknown) => boolean,
 *   fetcher: (bearerToken: string) => Promise<object>
 * }} params
 * @returns {Promise<object>}
 */
export async function fetchWithTwoTierCache({
  storage,
  cacheKey,
  apiOrigin,
  bearerToken = null,
  tokenReader,
  forceRefresh = false,
  ttlMs = CATALOG_CACHE_TTL_MS,
  nowMs,
  validateData,
  fetcher,
}) {
  const resolveNow = () =>
    typeof nowMs === "number" && Number.isFinite(nowMs) ? nowMs : Date.now();
  const isEntryUsable = (entry) =>
    isValidCatalogCacheEntry(entry) && (!validateData || validateData(entry.data));

  const tier1Map = getStorageScopedMap(tier1ByStorage, storage);

  if (!forceRefresh) {
    const tier1Entry = tier1Map?.get(cacheKey);
    if (isEntryUsable(tier1Entry)) {
      if (tier1Entry.expiresAt > resolveNow()) {
        return {
          ok: true,
          data: tier1Entry.data,
        };
      }
      tier1Map.delete(cacheKey);
    }

    const inFlightMap = getStorageScopedMap(inFlightByStorage, storage);
    if (inFlightMap?.has(cacheKey)) {
      return inFlightMap.get(cacheKey);
    }
  }

  const executeFetch = async () => {
    let resolvedToken = typeof bearerToken === "string" && bearerToken.trim() !== ""
      ? bearerToken.trim()
      : null;
    let tier2Entry = null;

    if (typeof tokenReader === "function") {
      const tokenCtx = await tokenReader({ storage, cacheKey, apiOrigin, forceRefresh });
      resolvedToken =
        typeof tokenCtx?.bearerToken === "string" && tokenCtx.bearerToken.trim() !== ""
          ? tokenCtx.bearerToken.trim()
          : null;
      tier2Entry = tokenCtx?.tier2Entry ?? null;
    } else if (!forceRefresh && storage && typeof storage.get === "function") {
      const stored = await storage.get(cacheKey);
      tier2Entry = stored?.[cacheKey] ?? null;
    }

    if (!forceRefresh && isEntryUsable(tier2Entry)) {
      if (tier2Entry.expiresAt > resolveNow()) {
        if (!resolvedToken) {
          return noTokenResult();
        }
        trackOriginCacheKey(storage, apiOrigin, cacheKey);
        tier1Map?.set(cacheKey, tier2Entry);
        return {
          ok: true,
          data: tier2Entry.data,
        };
      }

      tier1Map?.delete(cacheKey);
      if (storage && typeof storage.remove === "function") {
        await storage.remove(cacheKey);
      }
    }

    if (!resolvedToken) {
      return noTokenResult();
    }

    const result = await fetcher(resolvedToken);
    if (result?.ok) {
      const cacheEntry = {
        data: result.data,
        expiresAt: resolveNow() + ttlMs,
      };
      trackOriginCacheKey(storage, apiOrigin, cacheKey);
      tier1Map?.set(cacheKey, cacheEntry);
      if (storage && typeof storage.set === "function") {
        await storage.set({ [cacheKey]: cacheEntry });
      }
    }

    return result;
  };

  if (!forceRefresh) {
    const inFlightMap = getStorageScopedMap(inFlightByStorage, storage);
    if (inFlightMap) {
      const promise = executeFetch().finally(() => {
        if (inFlightMap.get(cacheKey) === promise) {
          inFlightMap.delete(cacheKey);
        }
      });
      inFlightMap.set(cacheKey, promise);
      return promise;
    }
  }

  return executeFetch();
}

/**
 * Evicts all Tier 1 RAM cache entries matching `prefixes` + `apiOrigin` and returns all
 * tracked Tier 2 `chrome.storage.session` keys for that `apiOrigin` so callers can batch-remove them.
 *
 * @param {chrome.storage.StorageArea} storage
 * @param {string} apiOrigin
 * @param {string[]} [prefixes]
 * @returns {string[]}
 */
export function evictOriginCatalogCaches(storage, apiOrigin, prefixes = []) {
  if (!storage || typeof storage !== "object" || !apiOrigin) {
    return [];
  }

  const tier1Map = tier1ByStorage.get(storage);
  if (tier1Map) {
    for (const key of tier1Map.keys()) {
      if (prefixes.some((prefix) => key.startsWith(`${prefix}${apiOrigin}`))) {
        tier1Map.delete(key);
      }
    }
  }

  const keysToRemove = new Set();
  const originMap = originKeysByStorage.get(storage);
  const trackedKeys = originMap?.get(apiOrigin);
  if (trackedKeys) {
    for (const key of trackedKeys) {
      if (prefixes.length === 0 || prefixes.some((prefix) => key.startsWith(`${prefix}${apiOrigin}`))) {
        keysToRemove.add(key);
        trackedKeys.delete(key);
      }
    }
    if (trackedKeys.size === 0) {
      originMap.delete(apiOrigin);
    }
  }

  return [...keysToRemove];
}
