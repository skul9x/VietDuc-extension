/**
 * Pure Vietnamese diacritic-insensitive search, entry filtering, and hash normalization
 * helpers for the standalone User Guide page.
 * Kept completely free of DOM, `chrome.*`, and `popup.js` imports.
 */

const COMBINING_DIACRITICS_REGEX = /[\u0300-\u036f]/g;
const VIETNAMESE_D_STROKE_REGEX = /[đĐ]/g;
const WHITESPACE_RUN_REGEX = /\s+/g;
const GUIDE_HASH_REGEX = /^[a-z0-9-]+$/;

/**
 * Normalizes text for diacritic-insensitive Vietnamese search:
 * NFD decomposition, combining mark removal, `đ`/`Đ` -> `d`, lowercasing,
 * and whitespace collapsing/trimming.
 *
 * @param {unknown} text
 * @returns {string}
 */
export function normalizeGuideSearchText(text) {
  if (typeof text !== "string") {
    return "";
  }
  const trimmed = text.trim();
  if (!trimmed) {
    return "";
  }
  return trimmed
    .normalize("NFD")
    .replace(COMBINING_DIACRITICS_REGEX, "")
    .replace(VIETNAMESE_D_STROKE_REGEX, "d")
    .toLowerCase()
    .replace(WHITESPACE_RUN_REGEX, " ")
    .trim();
}

/**
 * Splits a search query into deduplicated normalized tokens.
 *
 * @param {unknown} query
 * @returns {string[]}
 */
export function tokenizeGuideQuery(query) {
  const normalized = normalizeGuideSearchText(query);
  if (!normalized) {
    return [];
  }
  return Array.from(new Set(normalized.split(" ").filter(Boolean)));
}

/**
 * Checks whether normalized `searchableText` satisfies all query tokens (AND semantics).
 * Returns `true` when the query yields zero tokens.
 *
 * @param {unknown} searchableText
 * @param {unknown} queryOrTokens
 * @returns {boolean}
 */
export function matchesGuideQuery(searchableText, queryOrTokens) {
  const tokens = Array.isArray(queryOrTokens)
    ? queryOrTokens
        .map((token) => normalizeGuideSearchText(token))
        .filter(Boolean)
    : tokenizeGuideQuery(queryOrTokens);

  if (tokens.length === 0) {
    return true;
  }

  const haystack = normalizeGuideSearchText(searchableText);
  if (!haystack) {
    return false;
  }

  return tokens.every((token) => haystack.includes(token));
}

/**
 * Filters `{ id, text }` guide entries using Vietnamese diacritic-insensitive AND matching.
 * When no query tokens are active, `active` is `false` and all valid entry IDs are matched.
 *
 * @param {Array<{ id?: unknown, text?: unknown }>} entries
 * @param {unknown} query
 * @returns {{
 *   active: boolean,
 *   query: string,
 *   tokens: string[],
 *   matchedIds: Set<string>,
 *   totalCount: number,
 *   matchedCount: number
 * }}
 */
export function filterGuideEntries(entries, query) {
  const safeQuery = typeof query === "string" ? query : "";
  const tokens = tokenizeGuideQuery(safeQuery);
  const active = tokens.length > 0;
  const list = Array.isArray(entries) ? entries : [];
  const matchedIds = new Set();
  let totalCount = 0;

  for (const entry of list) {
    if (!entry || typeof entry.id !== "string" || !entry.id.trim()) {
      continue;
    }
    const id = entry.id.trim();
    totalCount += 1;
    if (!active || matchesGuideQuery(entry.text, tokens)) {
      matchedIds.add(id);
    }
  }

  return {
    active,
    query: safeQuery,
    tokens,
    matchedIds,
    totalCount,
    matchedCount: matchedIds.size,
  };
}

/**
 * Sanitizes a raw URL hash fragment into a lowercase slug matching `/^[a-z0-9-]+$/`,
 * or returns `""` when empty or invalid.
 *
 * @param {unknown} rawHash
 * @returns {string}
 */
export function normalizeGuideHash(rawHash) {
  if (typeof rawHash !== "string") {
    return "";
  }
  const cleaned = rawHash.trim().replace(/^#+/, "").trim().toLowerCase();
  if (!cleaned || !GUIDE_HASH_REGEX.test(cleaned)) {
    return "";
  }
  return cleaned;
}
