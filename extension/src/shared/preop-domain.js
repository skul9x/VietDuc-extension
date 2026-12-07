/**
 * Pure domain logic for v5.6 Tab 2 Pre-Operative Spine Preparation flows:
 *  - Timezone-safe local calendar date/time composition (zero `.toISOString()`)
 *  - Session state sanitization and 3-step sequential FSM transition guards
 *  - HIS payload builders and selectors for Level-2 Care, Enema, Order-Set 21605
 *    Medicine + Dept Head Agree, Meal (PT00.Trưa), and Level-1 P088 Signing.
 *
 * Kept 100% pure (no `chrome.*`, `window`, or `document`) for Service Worker and Node tests.
 */

import {
  PREOP_CARE_DEFAULT_DATE_OFFSET,
  PREOP_CARE_LEVEL_ID,
  PREOP_CARE_PROGRESS_BY_CASE,
  PREOP_CEMENT_EXCLUDED_DRUGS,
  PREOP_DATE_MAX_OFFSET,
  PREOP_DIAGNOSIS_SOURCES,
  PREOP_DRUG_ORDER_TYPE,
  PREOP_DRUG_SUBSTITUTIONS,
  PREOP_ENEMA_FALLBACK_ID,
  PREOP_ENEMA_SERVICE_CODE,
  PREOP_FALLBACK_PHARMACY_ID,
  PREOP_MEAL_DEFAULT_DATE_OFFSET,
  PREOP_MEAL_FALLBACK_ID,
  PREOP_MEAL_SERVICE_CODE,
  PREOP_MEAL_TYPE_ID,
  PREOP_PHARMACY_CODE,
  PREOP_STAGES,
  PREOP_TREATMENT_SHEET_TYPE,
  STORAGE_KEYS,
  TEMPLATE_CASES,
  TREATMENT_SHEET_FORM_CODE,
  TREATMENT_SHEET_REPORT_CODE,
  TREATMENT_SHEET_REPORT_ID,
} from "./constants.js";
import { cloneJsonSafe, isPlainObject } from "./cover-sheet-domain.js";

const VALID_STAGE_SET = new Set(Object.values(PREOP_STAGES));
const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ISO_DATE_PREFIX_REGEX = /^(\d{4})-(\d{2})-(\d{2})/;
const STRICT_DATE_KEY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const INTEGER_STRING_REGEX = /^-?\d+$/;
const ICD_CODE_NAME_REGEX = /^([A-Za-z][0-9A-Za-z.]{1,9})\s*[-–—:]\s*(.+)$/;
const ICD_CODE_ONLY_REGEX = /^([A-Za-z][0-9A-Za-z.]{1,9})$/;
const DIAGNOSIS_MOTA_SPLIT_REGEX = /\s*\/\s*(?=[A-Za-z]\d{2})/;
const DIAGNOSIS_TEXT_PRESERVE_FIELDS = Object.freeze([
  "cdChinh",
  "cdChinhMoTa",
  "maCdChinh",
  "tenCdChinh",
  "cdKemTheo",
  "cdKemTheoMoTa",
  "maCdKemTheo",
  "tenCdKemTheo",
  "moTa",
  "moTaToDieuTri",
]);

function pad2(num) {
  return String(num).padStart(2, "0");
}

function pad4(num) {
  return String(num).padStart(4, "0");
}

function normalizeValidDate(nowDate) {
  if (nowDate instanceof Date && !Number.isNaN(nowDate.getTime())) {
    return nowDate;
  }
  return new Date();
}

function parsePositiveInt(value) {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function isValidCalendarYmd(year, month, day) {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

function isValidDateKey(raw) {
  if (typeof raw !== "string") {
    return false;
  }
  const match = STRICT_DATE_KEY_REGEX.exec(raw.trim());
  if (!match) {
    return false;
  }
  return isValidCalendarYmd(Number(match[1]), Number(match[2]), Number(match[3]));
}

function formatLocalDateParts(dateObj) {
  const year = pad4(dateObj.getFullYear());
  const month = pad2(dateObj.getMonth() + 1);
  const day = pad2(dateObj.getDate());
  return {
    dateKey: `${year}-${month}-${day}`,
    displayDate: `${day}/${month}/${year}`,
  };
}

function normalizeOptionalText(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed !== "" ? trimmed : null;
}

function parseSortableTimeMs(raw) {
  if (typeof raw !== "string" || raw.trim() === "") {
    return Number.NEGATIVE_INFINITY;
  }
  const parsed = Date.parse(raw.trim());
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

function pickLatestByTimeAndId(items, timeField) {
  if (!Array.isArray(items) || items.length === 0) {
    return null;
  }
  let best = null;
  let bestTimeMs = Number.NEGATIVE_INFINITY;
  let bestRawTime = "";
  let bestId = Number.NEGATIVE_INFINITY;

  for (const item of items) {
    if (!isPlainObject(item)) {
      continue;
    }
    const rawTime = typeof item[timeField] === "string" ? item[timeField].trim() : "";
    const timeMs = parseSortableTimeMs(rawTime);
    const idNum = Number.isFinite(Number(item.id)) ? Number(item.id) : 0;

    const isNewerTime =
      timeMs !== bestTimeMs
        ? timeMs > bestTimeMs
        : rawTime !== bestRawTime
          ? rawTime > bestRawTime
          : idNum > bestId;

    if (!best || isNewerTime) {
      best = item;
      bestTimeMs = timeMs;
      bestRawTime = rawTime;
      bestId = idNum;
    }
  }
  return best;
}

function sanitizeSafeValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeSafeValue(item));
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const key of Object.keys(value)) {
      if (UNSAFE_OBJECT_KEYS.has(key)) {
        continue;
      }
      out[key] = sanitizeSafeValue(value[key]);
    }
    return out;
  }
  return value;
}

function sanitizeSafePlainObject(value) {
  return isPlainObject(value) ? sanitizeSafeValue(value) : {};
}

function isSameEpisodeObject(obj, expectedPatientId, idFields = ["nbDotDieuTriId", "id"]) {
  if (!isPlainObject(obj)) {
    return false;
  }
  if (!expectedPatientId) {
    return true;
  }
  for (const field of idFields) {
    const parsed = parsePositiveInt(obj[field]);
    if (parsed !== null) {
      return parsed === expectedPatientId;
    }
  }
  return true;
}

function isSameCoverSheetEpisode(coverSheetData, expectedPatientId) {
  if (!isPlainObject(coverSheetData)) {
    return false;
  }
  if (!expectedPatientId) {
    return true;
  }
  const directId =
    parsePositiveInt(coverSheetData.nbDotDieuTriId) ?? parsePositiveInt(coverSheetData.id);
  if (directId !== null) {
    return directId === expectedPatientId;
  }
  const benhAnId = parsePositiveInt(coverSheetData.benhAn?.id);
  if (benhAnId !== null) {
    return benhAnId === expectedPatientId;
  }
  return true;
}

function parseIcdCodeAndNameFromCombined(rawText) {
  const trimmed = normalizeOptionalText(rawText);
  if (!trimmed) {
    return { ma: "", ten: "" };
  }
  const combinedMatch = ICD_CODE_NAME_REGEX.exec(trimmed);
  if (combinedMatch) {
    return {
      ma: combinedMatch[1].trim(),
      ten: combinedMatch[2].trim(),
    };
  }
  const codeOnlyMatch = ICD_CODE_ONLY_REGEX.exec(trimmed);
  if (codeOnlyMatch) {
    return {
      ma: codeOnlyMatch[1].trim(),
      ten: "",
    };
  }
  return { ma: "", ten: trimmed };
}

function splitMoTaIntoPrimaryAndSecondary(moTaText) {
  const trimmed = normalizeOptionalText(moTaText);
  if (!trimmed) {
    return { mainText: null, secondaryText: null };
  }
  const parts = trimmed.split(DIAGNOSIS_MOTA_SPLIT_REGEX).map((part) => part.trim()).filter(Boolean);
  if (parts.length <= 1) {
    return { mainText: trimmed, secondaryText: null };
  }
  return {
    mainText: parts[0],
    secondaryText: parts.slice(1).join("/ "),
  };
}

function hasCompleteIcdMetadata(item) {
  return Boolean(
    isPlainObject(item) &&
      normalizeOptionalText(item.ma ?? item.maChanDoan) &&
      normalizeOptionalText(item.ten ?? item.tenChanDoan)
  );
}

function registerIcdCatalogEntries(catalog, rawInput) {
  const list = Array.isArray(rawInput)
    ? rawInput
    : isPlainObject(rawInput)
      ? [rawInput]
      : [];
  for (const item of list) {
    if (!isPlainObject(item)) {
      continue;
    }
    const id = parsePositiveInt(item.id);
    if (!id) {
      continue;
    }
    const ma = normalizeOptionalText(item.ma ?? item.maChanDoan) ?? "";
    const ten = normalizeOptionalText(item.ten ?? item.tenChanDoan) ?? "";
    if (!ma && !ten) {
      continue;
    }
    const existing = catalog.get(id);
    const existingScore = existing ? (existing.ma ? 1 : 0) + (existing.ten ? 1 : 0) : -1;
    const nextScore = (ma ? 1 : 0) + (ten ? 1 : 0);
    if (!existing || nextScore > existingScore) {
      catalog.set(id, {
        ...sanitizeSafePlainObject(item),
        id,
        ma: ma || existing?.ma || "",
        ten: ten || existing?.ten || "",
      });
    }
  }
}

function buildIcdMetadataCatalog({
  sameWardSheets = null,
  latestSheet = null,
  otherWardSheets = null,
  noiTruDetail = null,
  coverSheetData = null,
  expectedPatientId = null,
} = {}) {
  const catalog = new Map();

  if (isSameCoverSheetEpisode(coverSheetData, expectedPatientId)) {
    registerIcdCatalogEntries(catalog, [
      coverSheetData.cdVaoDieuTri,
      coverSheetData.cdKhoaKhamBenh,
      coverSheetData.cdTruocPhauThuat,
      coverSheetData.cdSauPhauThuat,
    ]);
    registerIcdCatalogEntries(catalog, coverSheetData.dsCdVaoVien);
    registerIcdCatalogEntries(catalog, coverSheetData.dsCdVaoVienKemTheo);
    registerIcdCatalogEntries(catalog, coverSheetData.dsCdChinh);
    registerIcdCatalogEntries(catalog, coverSheetData.dsCdKemTheo);
    registerIcdCatalogEntries(catalog, coverSheetData.benhAn?.dsCdChinh);
    registerIcdCatalogEntries(catalog, coverSheetData.benhAn?.dsCdKemTheo);
  }

  if (isSameEpisodeObject(noiTruDetail, expectedPatientId, ["nbDotDieuTriId", "id"])) {
    registerIcdCatalogEntries(catalog, noiTruDetail.dsCdChinh);
    registerIcdCatalogEntries(catalog, noiTruDetail.dsCdKemTheo);
    registerIcdCatalogEntries(catalog, noiTruDetail.dsCdVaoVien);
    registerIcdCatalogEntries(catalog, noiTruDetail.dsCdVaoVienKemTheo);
    registerIcdCatalogEntries(catalog, noiTruDetail.dsCdRaVien);
  }

  const sheetLists = [
    ...(Array.isArray(sameWardSheets) ? sameWardSheets : []),
    ...(isPlainObject(latestSheet) ? [latestSheet] : []),
    ...(Array.isArray(otherWardSheets) ? otherWardSheets : []),
  ];
  for (const sheet of sheetLists) {
    if (!isSameEpisodeObject(sheet, expectedPatientId, ["nbDotDieuTriId"])) {
      continue;
    }
    registerIcdCatalogEntries(catalog, sheet.dsCdChinh);
    registerIcdCatalogEntries(catalog, sheet.dsCdKemTheo);
  }

  return catalog;
}

function normalizeIcdGroup({
  objects = null,
  ids = null,
  maText = null,
  tenText = null,
  combinedText = null,
  metadataCatalog = null,
} = {}) {
  const objectsList = Array.isArray(objects)
    ? objects
    : isPlainObject(objects)
      ? [objects]
      : [];
  const idsList = Array.isArray(ids)
    ? ids
    : parsePositiveInt(ids) !== null
      ? [ids]
      : [];

  const byId = new Map();
  const orderedIds = [];
  const seenIds = new Set();

  for (const rawItem of objectsList) {
    if (!isPlainObject(rawItem)) {
      continue;
    }
    const id = parsePositiveInt(rawItem.id);
    if (!id) {
      continue;
    }
    const sanitized = sanitizeSafePlainObject(rawItem);
    const ma = normalizeOptionalText(sanitized.ma ?? sanitized.maChanDoan) ?? "";
    const ten = normalizeOptionalText(sanitized.ten ?? sanitized.tenChanDoan) ?? "";
    const prev = byId.get(id);
    byId.set(id, {
      ...(prev || {}),
      ...sanitized,
      id,
      ma: ma || prev?.ma || "",
      ten: ten || prev?.ten || "",
    });
    if (!seenIds.has(id)) {
      seenIds.add(id);
      orderedIds.push(id);
    }
  }

  for (const rawId of idsList) {
    const id = parsePositiveInt(rawId);
    if (!id || seenIds.has(id)) {
      continue;
    }
    seenIds.add(id);
    orderedIds.push(id);
  }

  if (orderedIds.length === 0) {
    return {
      items: [],
      ids: [],
      hasMissingMetadata: false,
    };
  }

  const singleItem = orderedIds.length === 1;
  const maParts =
    !singleItem && typeof maText === "string"
      ? maText
          .split(/[,;]/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  const tenParts =
    !singleItem && typeof tenText === "string"
      ? tenText
          .split(";")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  const combinedParts =
    !singleItem && typeof combinedText === "string"
      ? combinedText
          .split(";")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

  const items = orderedIds.map((id, index) => {
    const existing = byId.get(id);
    const catalogEntry = metadataCatalog instanceof Map ? metadataCatalog.get(id) : null;

    let synthMa = "";
    let synthTen = "";
    if (singleItem) {
      synthMa = normalizeOptionalText(maText) ?? "";
      synthTen = normalizeOptionalText(tenText) ?? "";
      if (!synthMa || !synthTen) {
        const parsed = parseIcdCodeAndNameFromCombined(combinedText);
        if (!synthMa) {
          synthMa = parsed.ma;
        }
        if (!synthTen) {
          synthTen = parsed.ten;
        }
      }
    } else {
      synthMa = maParts.length === orderedIds.length ? maParts[index] : "";
      synthTen = tenParts.length === orderedIds.length ? tenParts[index] : "";
      if ((!synthMa || !synthTen) && combinedParts.length === orderedIds.length) {
        const parsed = parseIcdCodeAndNameFromCombined(combinedParts[index]);
        if (!synthMa) {
          synthMa = parsed.ma;
        }
        if (!synthTen) {
          synthTen = parsed.ten;
        }
      }
    }

    const ma = existing?.ma || synthMa || catalogEntry?.ma || "";
    const ten = existing?.ten || synthTen || catalogEntry?.ten || "";

    return {
      ...(catalogEntry || {}),
      ...(existing || {}),
      id,
      ma,
      ten,
    };
  });

  return {
    items,
    ids: orderedIds,
    hasMissingMetadata: items.some((item) => !hasCompleteIcdMetadata(item)),
  };
}

function mapDiagnosisToDescriptionItem(item) {
  const maChanDoan = item?.maChanDoan ?? item?.ma ?? "";
  const tenChanDoan = item?.tenChanDoan ?? item?.ten ?? "";
  const defaultTenChanDoan = item?.defaultTenChanDoan ?? tenChanDoan;
  return {
    id: item?.id ?? null,
    maChanDoan,
    tenChanDoan,
    defaultTenChanDoan,
  };
}

function formatDiagnosisMoTa(dsCdChinh, dsCdKemTheo) {
  const formatGroup = (list) =>
    (Array.isArray(list) ? list : [])
      .filter((item) => isPlainObject(item) && (item.ma || item.ten || item.maChanDoan || item.tenChanDoan))
      .map((item) => {
        const ma = item.ma ?? item.maChanDoan ?? "";
        const ten = item.ten ?? item.tenChanDoan ?? "";
        return ma && ten ? `${ma} - ${ten}` : ma || ten;
      })
      .filter(Boolean)
      .join(", ");

  const mainText = formatGroup(dsCdChinh);
  const secondaryText = formatGroup(dsCdKemTheo);
  if (mainText && secondaryText) {
    return `${mainText}/ ${secondaryText}`;
  }
  return mainText || secondaryText || "";
}

function formatFlatDiagnosisStrings(items) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) {
    return { combined: null, maText: null, tenText: null };
  }
  const combinedList = [];
  const maList = [];
  const tenList = [];

  for (const item of list) {
    if (!isPlainObject(item)) {
      continue;
    }
    const ma = normalizeOptionalText(item.ma ?? item.maChanDoan);
    const ten = normalizeOptionalText(item.ten ?? item.tenChanDoan);
    if (ma && !maList.includes(ma)) {
      maList.push(ma);
    }
    if (ten) {
      tenList.push(ten);
    }
    if (ma && ten) {
      combinedList.push(`${ma}-${ten}`);
    } else if (ma || ten) {
      combinedList.push(ma || ten);
    }
  }

  return {
    combined: combinedList.length > 0 ? combinedList.join(", ") : null,
    maText: maList.length > 0 ? maList.join(", ") : null,
    tenText: tenList.length > 0 ? tenList.join("; ") : null,
  };
}

function buildSummaryLabel(dsCdChinh, dsCdChinhId) {
  const codes = [];
  for (const item of dsCdChinh) {
    const code = normalizeOptionalText(item?.ma ?? item?.maChanDoan);
    if (code && !codes.includes(code)) {
      codes.push(code);
    }
  }
  if (codes.length > 0) {
    return codes.join(", ");
  }
  const firstTen = normalizeOptionalText(dsCdChinh[0]?.ten ?? dsCdChinh[0]?.tenChanDoan);
  if (firstTen) {
    return firstTen;
  }
  return dsCdChinhId.length > 0 ? `ICD #${dsCdChinhId[0]}` : "";
}

function projectDiagnosisFields({ dsCdChinh = [], dsCdKemTheo = [], explicitMoTa = null } = {}) {
  const primaryItems = Array.isArray(dsCdChinh) ? dsCdChinh : [];
  const secondaryItems = Array.isArray(dsCdKemTheo) ? dsCdKemTheo : [];
  const dsCdChinhId = primaryItems
    .map((item) => parsePositiveInt(item?.id))
    .filter((id) => id !== null);
  const dsCdKemTheoId = secondaryItems
    .map((item) => parsePositiveInt(item?.id))
    .filter((id) => id !== null);

  const dsMoTaChinh = primaryItems.map(mapDiagnosisToDescriptionItem);
  const dsMoTaKemTheo = secondaryItems.map(mapDiagnosisToDescriptionItem);

  const primaryFlat = formatFlatDiagnosisStrings(primaryItems);
  const secondaryFlat = formatFlatDiagnosisStrings(secondaryItems);

  const moTa =
    normalizeOptionalText(explicitMoTa) ??
    formatDiagnosisMoTa(primaryItems, secondaryItems);

  const needsMetadataLookup =
    dsCdChinhId.length > 0 &&
    [...primaryItems, ...secondaryItems].some((item) => !hasCompleteIcdMetadata(item));

  return {
    dsCdChinh: primaryItems,
    dsCdChinhId,
    dsCdKemTheo: secondaryItems,
    dsCdKemTheoId,
    dsMoTaChinh,
    dsMoTaKemTheo,
    moTaChanDoan: {
      dsCdChinh: dsMoTaChinh.map((item) => ({ ...item })),
      dsCdKemTheo: dsMoTaKemTheo.map((item) => ({ ...item })),
    },
    moTa,
    cdChinh: primaryFlat.combined,
    cdChinhMoTa: primaryFlat.combined,
    maCdChinh: primaryFlat.maText,
    tenCdChinh: primaryFlat.tenText,
    cdKemTheo: secondaryFlat.combined,
    cdKemTheoMoTa: secondaryFlat.combined,
    maCdKemTheo: secondaryFlat.maText,
    tenCdKemTheo: secondaryFlat.tenText,
    summaryLabel: buildSummaryLabel(primaryItems, dsCdChinhId),
    needsMetadataLookup,
  };
}

function isEmptyMoTaChanDoan(value) {
  if (!isPlainObject(value)) {
    return true;
  }
  const keys = Object.keys(value).filter((key) => !UNSAFE_OBJECT_KEYS.has(key));
  if (keys.length === 0) {
    return true;
  }
  return keys.every((key) => {
    const entry = value[key];
    if (entry === null || entry === undefined) {
      return true;
    }
    if (Array.isArray(entry)) {
      return entry.length === 0;
    }
    if (isPlainObject(entry)) {
      return Object.keys(entry).length === 0;
    }
    return typeof entry === "string" && entry.trim() === "";
  });
}

/**
 * Extracts `"YYYY-MM-DD"` from an ISO/HIS datetime string without UTC shifting.
 *
 * @param {unknown} raw
 * @returns {string | null}
 */
export function extractIsoDatePrefix(raw) {
  if (typeof raw !== "string") {
    return null;
  }
  const match = ISO_DATE_PREFIX_REGEX.exec(raw.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarYmd(year, month, day)) {
    return null;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

/**
 * Normalizes a day offset to an integer in `0..PREOP_DATE_MAX_OFFSET`.
 *
 * @param {unknown} rawOffset
 * @param {number} [fallback=0]
 * @returns {number}
 */
export function normalizeDateOffset(rawOffset, fallback = 0) {
  const safeFallback =
    Number.isInteger(fallback) && fallback >= 0 && fallback <= PREOP_DATE_MAX_OFFSET
      ? fallback
      : 0;

  let candidate = null;
  if (typeof rawOffset === "number") {
    if (Number.isInteger(rawOffset)) {
      candidate = rawOffset;
    }
  } else if (typeof rawOffset === "string") {
    const trimmed = rawOffset.trim();
    if (INTEGER_STRING_REGEX.test(trimmed)) {
      candidate = Number(trimmed);
    }
  }

  if (candidate === null || candidate < 0 || candidate > PREOP_DATE_MAX_OFFSET) {
    return safeFallback;
  }
  return candidate;
}

/**
 * Builds 6 local calendar date options (`offset = 0..5`) without UTC shifting.
 *
 * @param {Date} [nowDate]
 * @param {number} [maxOffset]
 * @returns {Array<{ offset: number, dateKey: string, displayDate: string, label: string }>}
 */
export function buildPreopDateOptions(
  nowDate = new Date(),
  maxOffset = PREOP_DATE_MAX_OFFSET
) {
  const baseDate = normalizeValidDate(nowDate);
  const count =
    Number.isInteger(maxOffset) && maxOffset >= 0 ? maxOffset : PREOP_DATE_MAX_OFFSET;
  const options = [];

  for (let offset = 0; offset <= count; offset += 1) {
    const localDate = new Date(
      baseDate.getFullYear(),
      baseDate.getMonth(),
      baseDate.getDate() + offset
    );
    const { dateKey, displayDate } = formatLocalDateParts(localDate);
    const label =
      offset === 0
        ? `Hôm nay (${displayDate})`
        : offset === 1
          ? `Ngày mai (${displayDate})`
          : `+${offset} ngày (${displayDate})`;
    options.push({
      offset,
      dateKey,
      displayDate,
      label,
    });
  }
  return options;
}

/**
 * Resolves a `"YYYY-MM-DD"` dateKey or numeric offset `0..5` to local `"YYYY-MM-DD"`.
 *
 * @param {unknown} dateKeyOrOffset
 * @param {Date} [nowDate]
 * @param {number} [fallbackOffset=0]
 * @returns {string}
 */
export function resolveSelectedDateKey(
  dateKeyOrOffset,
  nowDate = new Date(),
  fallbackOffset = 0
) {
  const baseDate = normalizeValidDate(nowDate);
  if (typeof dateKeyOrOffset === "string") {
    const trimmed = dateKeyOrOffset.trim();
    if (isValidDateKey(trimmed)) {
      return trimmed;
    }
  }
  const offset = normalizeDateOffset(dateKeyOrOffset, fallbackOffset);
  const localDate = new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate() + offset
  );
  return formatLocalDateParts(localDate).dateKey;
}

/**
 * Composes `"YYYY-MM-DD HH:mm:ss"` using the selected local calendar date and live local clock.
 *
 * @param {unknown} dateKeyOrOffset
 * @param {Date} [nowDate]
 * @returns {string}
 */
export function composePreopLiveTimestamp(dateKeyOrOffset, nowDate = new Date()) {
  const baseDate = normalizeValidDate(nowDate);
  const dateKey = resolveSelectedDateKey(
    dateKeyOrOffset,
    baseDate,
    PREOP_CARE_DEFAULT_DATE_OFFSET
  );
  const hours = pad2(baseDate.getHours());
  const minutes = pad2(baseDate.getMinutes());
  const seconds = pad2(baseDate.getSeconds());
  return `${dateKey} ${hours}:${minutes}:${seconds}`;
}

/**
 * Composes fixed `06:00:00` meal timestamps in local calendar date (`+07:00`).
 *
 * @param {unknown} dateKeyOrOffset
 * @param {Date} [nowDate]
 * @returns {{ dateKey: string, sheetTimestamp: string, executionIsoTimestamp: string }}
 */
export function composePreopMealTimestamps(dateKeyOrOffset, nowDate = new Date()) {
  const baseDate = normalizeValidDate(nowDate);
  const dateKey = resolveSelectedDateKey(
    dateKeyOrOffset,
    baseDate,
    PREOP_MEAL_DEFAULT_DATE_OFFSET
  );
  return {
    dateKey,
    sheetTimestamp: `${dateKey} 06:00:00`,
    executionIsoTimestamp: `${dateKey}T06:00:00+07:00`,
  };
}

/**
 * Builds the `chrome.storage.session` key scoped to `(apiOrigin, patientId, signerNhanVienId)`.
 *
 * @param {string} apiOrigin
 * @param {string | number} patientId
 * @param {string | number} signerNhanVienId
 * @returns {string}
 */
export function buildPreopSessionKey(apiOrigin, patientId, signerNhanVienId) {
  const origin = String(apiOrigin ?? "").trim().replace(/\/+$/, "");
  const pid = String(patientId ?? "").trim();
  const uid = String(signerNhanVienId ?? "").trim();
  return `${STORAGE_KEYS.PREOP_PIPELINE_PREFIX}${origin}::${pid}::${uid}`;
}

/**
 * Creates a clean default pre-op pipeline session state (`IDLE`).
 *
 * @returns {{
 *   stage: string,
 *   toDieuTriId: number | null,
 *   thoiGianYLenh: string | null,
 *   templateCase: string,
 *   mealOrderedDates: string[],
 *   pendingMealsByDate: Record<string, { toDieuTriId: number, thoiGianYLenh: string | null, mealOrdered: boolean }>,
 *   updatedAt: string | number | null
 * }}
 */
export function createDefaultPreopSessionState() {
  return {
    stage: PREOP_STAGES.IDLE,
    toDieuTriId: null,
    thoiGianYLenh: null,
    templateCase: TEMPLATE_CASES.LUNG,
    mealOrderedDates: [],
    pendingMealsByDate: {},
    updatedAt: null,
  };
}

/**
 * Sanitizes a raw session state object read from `chrome.storage.session`.
 * Self-heals missing/corrupt `toDieuTriId` on `CARE_CREATED` / `ENEMA_ORDERED` back to `IDLE`
 * and cleans/prunes `pendingMealsByDate`.
 *
 * @param {unknown} raw
 * @returns {ReturnType<typeof createDefaultPreopSessionState>}
 */
export function sanitizePreopSessionState(raw) {
  const defaults = createDefaultPreopSessionState();
  if (!isPlainObject(raw)) {
    return defaults;
  }

  let stage = typeof raw.stage === "string" && VALID_STAGE_SET.has(raw.stage)
    ? raw.stage
    : PREOP_STAGES.IDLE;
  let toDieuTriId = parsePositiveInt(raw.toDieuTriId);
  let thoiGianYLenh = normalizeOptionalText(raw.thoiGianYLenh);

  if (
    (stage === PREOP_STAGES.CARE_CREATED || stage === PREOP_STAGES.ENEMA_ORDERED) &&
    !toDieuTriId
  ) {
    stage = PREOP_STAGES.IDLE;
    toDieuTriId = null;
    thoiGianYLenh = null;
  } else if (stage === PREOP_STAGES.IDLE) {
    toDieuTriId = null;
    thoiGianYLenh = null;
  }

  const templateCase =
    raw.templateCase === TEMPLATE_CASES.CO ? TEMPLATE_CASES.CO : TEMPLATE_CASES.LUNG;

  const mealDateSet = new Set();
  if (Array.isArray(raw.mealOrderedDates)) {
    for (const rawDate of raw.mealOrderedDates) {
      if (typeof rawDate === "string") {
        const trimmed = rawDate.trim();
        if (isValidDateKey(trimmed)) {
          mealDateSet.add(trimmed);
        }
      }
    }
  }
  const mealOrderedDates = Array.from(mealDateSet);

  const pendingMealsByDate = {};
  if (isPlainObject(raw.pendingMealsByDate)) {
    for (const dateKey of Object.keys(raw.pendingMealsByDate)) {
      if (UNSAFE_OBJECT_KEYS.has(dateKey) || !isValidDateKey(dateKey) || mealDateSet.has(dateKey)) {
        continue;
      }
      const entry = raw.pendingMealsByDate[dateKey];
      if (!isPlainObject(entry)) {
        continue;
      }
      const entrySheetId = parsePositiveInt(entry.toDieuTriId);
      if (!entrySheetId) {
        continue;
      }
      pendingMealsByDate[dateKey] = {
        toDieuTriId: entrySheetId,
        thoiGianYLenh: normalizeOptionalText(entry.thoiGianYLenh),
        mealOrdered: Boolean(entry.mealOrdered),
      };
    }
  }

  const updatedAt =
    typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt)
      ? raw.updatedAt
      : normalizeOptionalText(raw.updatedAt);

  return {
    stage,
    toDieuTriId,
    thoiGianYLenh,
    templateCase,
    mealOrderedDates,
    pendingMealsByDate,
    updatedAt,
  };
}

const PREOP_TRANSITION_RULES = Object.freeze({
  care: (state) => {
    if (state.stage !== PREOP_STAGES.IDLE) {
      return {
        valid: false,
        code: "STAGE_VIOLATION",
        message: "Đã có tờ điều trị chuẩn bị mổ trong phiên; không thể tạo trùng.",
      };
    }
    return { valid: true, code: null, message: null };
  },
  enema: (state) => {
    if (state.stage !== PREOP_STAGES.CARE_CREATED || !state.toDieuTriId) {
      return {
        valid: false,
        code: "STAGE_VIOLATION",
        message: "Vui lòng thực hiện bước Chăm sóc cấp 2 trước khi kê Thụt tháo.",
      };
    }
    return { valid: true, code: null, message: null };
  },
  medicine: (state) => {
    if (state.stage !== PREOP_STAGES.ENEMA_ORDERED || !state.toDieuTriId) {
      return {
        valid: false,
        code: "STAGE_VIOLATION",
        message: "Vui lòng thực hiện bước Thụt tháo trước khi kê Thuốc cbm cs.",
      };
    }
    return { valid: true, code: null, message: null };
  },
  meal: () => ({ valid: true, code: null, message: null }),
  cement: (state, rawState) => {
    if (isPlainObject(rawState) && rawState.stage === PREOP_STAGES.ENEMA_ORDERED) {
      return {
        valid: false,
        code: "STAGE_VIOLATION",
        message:
          "Đã chỉ định Thụt tháo trong phiên — không thể chạy CBM Bơm xi măng. Vui lòng tiếp tục bước Thuốc cbm cs.",
      };
    }
    if (
      isPlainObject(rawState) &&
      rawState.stage === PREOP_STAGES.CARE_CREATED &&
      !parsePositiveInt(rawState.toDieuTriId)
    ) {
      return {
        valid: false,
        code: "STAGE_VIOLATION",
        message: "Thiếu mã tờ điều trị hợp lệ cho trạng thái Chăm sóc cấp 2.",
      };
    }
    if (state.stage === PREOP_STAGES.IDLE) {
      return { valid: true, code: null, message: null };
    }
    if (state.stage === PREOP_STAGES.CARE_CREATED && state.toDieuTriId) {
      return { valid: true, code: null, message: null };
    }
    return {
      valid: false,
      code: "STAGE_VIOLATION",
      message: "Quy trình chuẩn bị mổ cho bệnh nhân này đã hoàn tất trong phiên.",
    };
  },
});

/**
 * Validates whether a pre-op action (`"care" | "enema" | "medicine" | "meal" | "cement"`) is
 * permitted from the current pipeline state.
 *
 * @param {unknown} state
 * @param {string} action
 * @returns {{ valid: boolean, code: string | null, message: string | null }}
 */
export function validatePreopStageTransition(state, action) {
  const sanitized = sanitizePreopSessionState(state);
  if (typeof action !== "string" || !Object.hasOwn(PREOP_TRANSITION_RULES, action)) {
    return {
      valid: false,
      code: "INVALID_ACTION",
      message: "Thao tác chuẩn bị mổ không hợp lệ.",
    };
  }
  return PREOP_TRANSITION_RULES[action](sanitized, state);
}

/**
 * Selects the vital-signs record with the highest `thoiGianThucHien` (never blindly `[0]`).
 *
 * @param {unknown} vitalsList
 * @returns {Record<string, unknown> | null}
 */
export function selectLatestVitalSigns(vitalsList) {
  return pickLatestByTimeAndId(vitalsList, "thoiGianThucHien");
}

/**
 * Selects the treatment sheet with the highest `thoiGianYLenh` (tie-broken by `id`).
 *
 * @param {unknown} sheets
 * @returns {Record<string, unknown> | null}
 */
export function selectLatestTreatmentSheet(sheets) {
  return pickLatestByTimeAndId(sheets, "thoiGianYLenh");
}

/**
 * Checks whether a treatment sheet already carries at least one valid positive-integer
 * primary ICD diagnosis ID (`dsCdChinhId` or `dsCdChinh[].id`).
 *
 * @param {unknown} sheet
 * @returns {boolean}
 */
export function hasTreatmentSheetDiagnosis(sheet) {
  if (!isPlainObject(sheet)) {
    return false;
  }
  if (
    Array.isArray(sheet.dsCdChinhId) &&
    sheet.dsCdChinhId.some((id) => parsePositiveInt(id) !== null)
  ) {
    return true;
  }
  if (
    Array.isArray(sheet.dsCdChinh) &&
    sheet.dsCdChinh.some((item) => isPlainObject(item) && parsePositiveInt(item.id) !== null)
  ) {
    return true;
  }
  return false;
}

/**
 * Checks whether a treatment sheet lacks a valid primary ICD diagnosis.
 *
 * @param {unknown} sheet
 * @returns {boolean}
 */
export function isTreatmentSheetDiagnosisEmpty(sheet) {
  return !hasTreatmentSheetDiagnosis(sheet);
}

/**
 * Selects the latest treatment sheet in `sheets` that belongs to the same episode (if
 * `patientId` is provided) and actually contains a non-empty primary diagnosis.
 *
 * @param {unknown} sheets
 * @param {{ patientId?: string | number | null, excludeSheetId?: string | number | null }} [options]
 * @returns {Record<string, unknown> | null}
 */
export function selectLatestTreatmentSheetWithDiagnosis(
  sheets,
  { patientId = null, excludeSheetId = null } = {}
) {
  const list = Array.isArray(sheets)
    ? sheets
    : isPlainObject(sheets)
      ? [sheets]
      : [];
  const expectedPatientId = parsePositiveInt(patientId);
  const excludedId = parsePositiveInt(excludeSheetId);

  const validSheets = list.filter((sheet) => {
    if (!isPlainObject(sheet)) {
      return false;
    }
    if (excludedId !== null && parsePositiveInt(sheet.id) === excludedId) {
      return false;
    }
    if (!isSameEpisodeObject(sheet, expectedPatientId, ["nbDotDieuTriId"])) {
      return false;
    }
    return hasTreatmentSheetDiagnosis(sheet);
  });

  return pickLatestByTimeAndId(validSheets, "thoiGianYLenh");
}

/**
 * Formats a concise Vietnamese provenance warning message when fallback diagnosis
 * resolution or `P088` self-healing backfill is applied.
 *
 * @param {unknown} resolved
 * @param {{ selfHealed?: boolean }} [options]
 * @returns {string | null}
 */
export function formatPreopDiagnosisFallbackWarning(resolved, { selfHealed = false } = {}) {
  if (!isPlainObject(resolved) || !resolved.valid) {
    return null;
  }
  const summaryLabel = normalizeOptionalText(resolved.summaryLabel);
  const labelSuffix = summaryLabel ? ` (${summaryLabel})` : "";

  if (selfHealed) {
    switch (resolved.source) {
      case PREOP_DIAGNOSIS_SOURCES.LATEST_SHEET:
        return `Đã tự bổ sung chẩn đoán từ tờ điều trị cùng khoa${labelSuffix} trước khi ký P088.`;
      case PREOP_DIAGNOSIS_SOURCES.NOI_TRU_MAIN:
        return `Đã tự bổ sung chẩn đoán nội trú${labelSuffix} trước khi ký P088.`;
      case PREOP_DIAGNOSIS_SOURCES.OTHER_WARD_SHEET:
        return `Đã tự bổ sung chẩn đoán từ tờ điều trị khoa khác${labelSuffix} trước khi ký P088.`;
      case PREOP_DIAGNOSIS_SOURCES.ADMISSION:
        return `Đã tự bổ sung CĐ vào viện${labelSuffix} trước khi ký P088.`;
      case PREOP_DIAGNOSIS_SOURCES.COVER_SHEET:
        return `Đã tự bổ sung CĐ từ Tờ bìa bệnh án${labelSuffix} trước khi ký P088.`;
      case PREOP_DIAGNOSIS_SOURCES.TONG_KET:
        return `Đã tự bổ sung CĐ từ tổng kết bệnh án${labelSuffix} trước khi ký P088.`;
      default:
        return null;
    }
  }

  if (!resolved.usedFallback) {
    return null;
  }

  switch (resolved.source) {
    case PREOP_DIAGNOSIS_SOURCES.OTHER_WARD_SHEET:
      return `Đã tự lấy CĐ từ tờ điều trị khoa khác${labelSuffix} vì chưa có tờ điều trị tại khoa hiện tại.`;
    case PREOP_DIAGNOSIS_SOURCES.ADMISSION:
      return `Đã tự lấy CĐ vào viện${labelSuffix} vì chưa có tờ điều trị trước đó.`;
    case PREOP_DIAGNOSIS_SOURCES.COVER_SHEET:
      return `Đã tự lấy CĐ từ Tờ bìa bệnh án${labelSuffix} vì chưa có tờ điều trị trước đó.`;
    case PREOP_DIAGNOSIS_SOURCES.TONG_KET:
      return `Đã tự lấy CĐ từ tổng kết bệnh án${labelSuffix} vì chưa có tờ điều trị trước đó.`;
    default:
      return null;
  }
}

function buildFinalResolvedDiagnosis({
  valid,
  source,
  tier,
  usedFallback,
  primaryItems = [],
  secondaryItems = [],
  explicitMoTa = null,
}) {
  if (!valid) {
    return {
      valid: false,
      source: PREOP_DIAGNOSIS_SOURCES.NONE,
      tier: null,
      usedFallback: false,
      needsMetadataLookup: false,
      summaryLabel: "",
      warningMessage: null,
      ...projectDiagnosisFields({ dsCdChinh: [], dsCdKemTheo: [], explicitMoTa: null }),
    };
  }

  const projected = projectDiagnosisFields({
    dsCdChinh: primaryItems,
    dsCdKemTheo: secondaryItems,
    explicitMoTa,
  });
  const baseResult = {
    valid: true,
    source,
    tier,
    usedFallback: Boolean(usedFallback),
    ...projected,
  };
  return {
    ...baseResult,
    warningMessage: formatPreopDiagnosisFallbackWarning(baseResult, { selfHealed: false }),
  };
}

function resolveSheetDiagnosisGroup(sheet, metadataCatalog) {
  const primary = normalizeIcdGroup({
    objects: sheet.dsCdChinh,
    ids: sheet.dsCdChinhId,
    maText: sheet.maCdChinh,
    tenText: sheet.tenCdChinh,
    combinedText: sheet.cdChinh ?? sheet.cdChinhMoTa,
    metadataCatalog,
  });
  if (primary.ids.length === 0) {
    return null;
  }
  const secondary = normalizeIcdGroup({
    objects: sheet.dsCdKemTheo,
    ids: sheet.dsCdKemTheoId,
    maText: sheet.maCdKemTheo,
    tenText: sheet.tenCdKemTheo,
    combinedText: sheet.cdKemTheo ?? sheet.cdKemTheoMoTa,
    metadataCatalog,
  });
  return {
    primaryItems: primary.items,
    secondaryItems: secondary.items,
    explicitMoTa: sheet.moTa,
  };
}

/**
 * Resolves primary and secondary ICD diagnoses across a strict 4-tier cascade within
 * the same treatment episode:
 *  1. Same-ward treatment sheet (`latest_sheet`)
 *  2. Inpatient main diagnosis (`noi_tru_main`)
 *  3. Cross-ward treatment sheet (`other_ward_sheet`)
 *  4. Admission (`admission`) -> Cover Sheet (`cover_sheet`) -> Discharge Summary (`tong_ket`)
 *
 * @param {object} [params]
 * @returns {{
 *   valid: boolean,
 *   source: string,
 *   tier: number | null,
 *   usedFallback: boolean,
 *   needsMetadataLookup: boolean,
 *   summaryLabel: string,
 *   warningMessage: string | null,
 *   dsCdChinh: Array<Record<string, unknown>>,
 *   dsCdChinhId: number[],
 *   dsCdKemTheo: Array<Record<string, unknown>>,
 *   dsCdKemTheoId: number[],
 *   dsMoTaChinh: Array<Record<string, unknown>>,
 *   dsMoTaKemTheo: Array<Record<string, unknown>>,
 *   moTaChanDoan: { dsCdChinh: Array<Record<string, unknown>>, dsCdKemTheo: Array<Record<string, unknown>> },
 *   moTa: string,
 *   cdChinh: string | null,
 *   cdChinhMoTa: string | null,
 *   maCdChinh: string | null,
 *   tenCdChinh: string | null,
 *   cdKemTheo: string | null,
 *   cdKemTheoMoTa: string | null,
 *   maCdKemTheo: string | null,
 *   tenCdKemTheo: string | null
 * }}
 */
export function resolvePreopDiagnosis(params = {}) {
  const input = isPlainObject(params) ? params : {};
  const {
    patientId = null,
    latestSheet = null,
    sameWardSheets = null,
    noiTruDetail = null,
    otherWardSheets = null,
    coverSheetData = null,
    patientDetail = null,
    excludeSheetId = null,
  } = input;

  const expectedPatientId = parsePositiveInt(patientId);
  const metadataCatalog = buildIcdMetadataCatalog({
    sameWardSheets,
    latestSheet,
    otherWardSheets,
    noiTruDetail,
    coverSheetData,
    expectedPatientId,
  });

  // Tier 1: Same-ward treatment sheet (skip newer sheets with empty diagnosis)
  const sameWardCandidates = [
    ...(Array.isArray(sameWardSheets) ? sameWardSheets : []),
    ...(isPlainObject(latestSheet) ? [latestSheet] : []),
  ];
  const tier1Sheet = selectLatestTreatmentSheetWithDiagnosis(sameWardCandidates, {
    patientId: expectedPatientId,
    excludeSheetId,
  });
  if (tier1Sheet) {
    const resolved = resolveSheetDiagnosisGroup(tier1Sheet, metadataCatalog);
    if (resolved) {
      return buildFinalResolvedDiagnosis({
        valid: true,
        source: PREOP_DIAGNOSIS_SOURCES.LATEST_SHEET,
        tier: 1,
        usedFallback: false,
        ...resolved,
      });
    }
  }

  // Tier 2: Inpatient current diagnosis (`noiTruDetail.dsCdChinh` / `dsCdChinhId`)
  const sameNoiTruEpisode = isSameEpisodeObject(noiTruDetail, expectedPatientId, [
    "nbDotDieuTriId",
    "id",
  ]);
  if (sameNoiTruEpisode) {
    const tier2Primary = normalizeIcdGroup({
      objects: noiTruDetail.dsCdChinh,
      ids: noiTruDetail.dsCdChinhId,
      maText: noiTruDetail.maCdChinh,
      tenText: noiTruDetail.tenCdChinh,
      combinedText: noiTruDetail.cdChinh ?? noiTruDetail.cdChinhMoTa,
      metadataCatalog,
    });
    if (tier2Primary.ids.length > 0) {
      const tier2Secondary = normalizeIcdGroup({
        objects: noiTruDetail.dsCdKemTheo,
        ids: noiTruDetail.dsCdKemTheoId,
        maText: noiTruDetail.maCdKemTheo,
        tenText: noiTruDetail.tenCdKemTheo,
        combinedText: noiTruDetail.cdKemTheo ?? noiTruDetail.cdKemTheoMoTa,
        metadataCatalog,
      });
      return buildFinalResolvedDiagnosis({
        valid: true,
        source: PREOP_DIAGNOSIS_SOURCES.NOI_TRU_MAIN,
        tier: 2,
        usedFallback: false,
        primaryItems: tier2Primary.items,
        secondaryItems: tier2Secondary.items,
        explicitMoTa: noiTruDetail.moTa,
      });
    }
  }

  // Tier 3: Cross-ward treatment sheet in the same episode
  const tier3Sheet = selectLatestTreatmentSheetWithDiagnosis(otherWardSheets, {
    patientId: expectedPatientId,
    excludeSheetId,
  });
  if (tier3Sheet) {
    const resolved = resolveSheetDiagnosisGroup(tier3Sheet, metadataCatalog);
    if (resolved) {
      return buildFinalResolvedDiagnosis({
        valid: true,
        source: PREOP_DIAGNOSIS_SOURCES.OTHER_WARD_SHEET,
        tier: 3,
        usedFallback: true,
        ...resolved,
      });
    }
  }

  // Tier 4.1: Admission diagnosis from `noiTruDetail`
  if (sameNoiTruEpisode) {
    const admissionPrimary = normalizeIcdGroup({
      objects: noiTruDetail.dsCdVaoVien,
      ids: noiTruDetail.dsCdVaoVienId,
      maText: noiTruDetail.maCdVaoVien,
      tenText: noiTruDetail.tenCdVaoVien,
      combinedText: noiTruDetail.cdVaoVien ?? noiTruDetail.cdChinhVaoVienMoTa,
      metadataCatalog,
    });
    if (admissionPrimary.ids.length > 0) {
      const admissionSecondary = normalizeIcdGroup({
        objects: noiTruDetail.dsCdVaoVienKemTheo,
        ids: noiTruDetail.dsCdVaoVienKemTheoId,
        maText: noiTruDetail.maCdVaoVienKemTheo,
        tenText: noiTruDetail.tenCdVaoVienKemTheo,
        combinedText: noiTruDetail.cdVaoVienKemTheo ?? noiTruDetail.cdKemTheoMoTaVaoVien,
        metadataCatalog,
      });
      const admissionMoTa =
        normalizeOptionalText(noiTruDetail.moTaVaoVien) ??
        (formatDiagnosisMoTa(admissionPrimary.items, admissionSecondary.items) ||
          normalizeOptionalText(noiTruDetail.cdVaoVien));
      return buildFinalResolvedDiagnosis({
        valid: true,
        source: PREOP_DIAGNOSIS_SOURCES.ADMISSION,
        tier: 4,
        usedFallback: true,
        primaryItems: admissionPrimary.items,
        secondaryItems: admissionSecondary.items,
        explicitMoTa: admissionMoTa,
      });
    }
  }

  // Tier 4.2: Cover sheet (`nb-benh-an-to-bia`)
  if (isSameCoverSheetEpisode(coverSheetData, expectedPatientId)) {
    const coverPrimarySources = [
      { objects: coverSheetData.cdVaoDieuTri, ids: coverSheetData.cdVaoDieuTriId },
      { objects: coverSheetData.cdKhoaKhamBenh, ids: coverSheetData.cdKhoaKhamBenhId },
      { objects: coverSheetData.dsCdVaoVien, ids: coverSheetData.dsCdVaoVienId },
      { objects: coverSheetData.benhAn?.dsCdChinh, ids: coverSheetData.benhAn?.dsCdChinhId },
      { objects: coverSheetData.dsCdChinh, ids: coverSheetData.dsCdChinhId },
    ];
    let coverPrimary = null;
    for (const candidate of coverPrimarySources) {
      const normalized = normalizeIcdGroup({
        objects: candidate.objects,
        ids: candidate.ids,
        metadataCatalog,
      });
      if (normalized.ids.length > 0) {
        coverPrimary = normalized;
        break;
      }
    }

    if (coverPrimary) {
      const coverSecondarySources = [
        { objects: coverSheetData.dsCdVaoVienKemTheo, ids: coverSheetData.dsCdVaoVienKemTheoId },
        { objects: coverSheetData.dsCdKemTheo, ids: coverSheetData.dsCdKemTheoId },
        { objects: coverSheetData.benhAn?.dsCdKemTheo, ids: coverSheetData.benhAn?.dsCdKemTheoId },
      ];
      let coverSecondaryItems = [];
      for (const candidate of coverSecondarySources) {
        const normalized = normalizeIcdGroup({
          objects: candidate.objects,
          ids: candidate.ids,
          metadataCatalog,
        });
        if (normalized.ids.length > 0) {
          coverSecondaryItems = normalized.items;
          break;
        }
      }

      return buildFinalResolvedDiagnosis({
        valid: true,
        source: PREOP_DIAGNOSIS_SOURCES.COVER_SHEET,
        tier: 4,
        usedFallback: true,
        primaryItems: coverPrimary.items,
        secondaryItems: coverSecondaryItems,
        explicitMoTa: coverSheetData.moTa,
      });
    }
  }

  // Tier 4.3: Discharge summary / admission text inside `patientDetail.nbTongKetRaVien`
  if (
    isSameEpisodeObject(patientDetail, expectedPatientId, ["id", "nbDotDieuTriId"]) &&
    isPlainObject(patientDetail.nbTongKetRaVien)
  ) {
    const tk = patientDetail.nbTongKetRaVien;
    const tkPrimaryIds =
      Array.isArray(tk.dsCdChinhId) && tk.dsCdChinhId.some((id) => parsePositiveInt(id) !== null)
        ? tk.dsCdChinhId
        : tk.dsCdVaoVienId;
    const tkSecondaryIds =
      Array.isArray(tk.dsCdKemTheoId) && tk.dsCdKemTheoId.some((id) => parsePositiveInt(id) !== null)
        ? tk.dsCdKemTheoId
        : Array.isArray(tk.dsCdVaoVienKemTheoId) &&
            tk.dsCdVaoVienKemTheoId.some((id) => parsePositiveInt(id) !== null)
          ? tk.dsCdVaoVienKemTheoId
          : tk.dsCdKemTheoTongHopId;

    const rawTkMoTa = normalizeOptionalText(tk.moTa) ?? normalizeOptionalText(tk.moTaVaoVien);
    const { mainText, secondaryText } = splitMoTaIntoPrimaryAndSecondary(rawTkMoTa);

    const tkPrimary = normalizeIcdGroup({
      objects: tk.dsCdChinh,
      ids: tkPrimaryIds,
      maText: tk.maCdChinh,
      tenText: tk.tenCdChinh,
      combinedText: normalizeOptionalText(tk.cdChinh) ?? mainText ?? tk.cdSoBo,
      metadataCatalog,
    });
    if (tkPrimary.ids.length > 0) {
      const tkSecondary = normalizeIcdGroup({
        objects: tk.dsCdKemTheo,
        ids: tkSecondaryIds,
        maText: tk.maCdKemTheo,
        tenText: tk.tenCdKemTheo,
        combinedText:
          normalizeOptionalText(tk.cdKemTheo) ??
          normalizeOptionalText(tk.cdVaoVienKemTheo) ??
          secondaryText,
        metadataCatalog,
      });
      return buildFinalResolvedDiagnosis({
        valid: true,
        source: PREOP_DIAGNOSIS_SOURCES.TONG_KET,
        tier: 4,
        usedFallback: true,
        primaryItems: tkPrimary.items,
        secondaryItems: tkSecondary.items,
        explicitMoTa: rawTkMoTa ?? tk.cdSoBo,
      });
    }
  }

  return buildFinalResolvedDiagnosis({
    valid: false,
    source: PREOP_DIAGNOSIS_SOURCES.NONE,
    tier: null,
    usedFallback: false,
  });
}

/**
 * Inspects a HIS batch array response (`resJson.data`) for per-item business errors
 * (e.g. HTTP 200 `{ code: 0, data: [{ code: 7902, message: "..." }] }`).
 *
 * @param {unknown} resJson
 * @returns {{ code: number, message: string } | null}
 */
export function extractHisBatchItemError(resJson) {
  if (!isPlainObject(resJson) || !Array.isArray(resJson.data)) {
    return null;
  }
  for (const item of resJson.data) {
    if (isPlainObject(item) && typeof item.code === "number" && item.code !== 0) {
      const msg = normalizeOptionalText(item.message);
      return {
        code: item.code,
        message: msg || `HIS trả về lỗi mã ${item.code}.`,
      };
    }
  }
  return null;
}

function normalizeResolvedDiagnosisInput(resolvedDiagnosis) {
  if (!isPlainObject(resolvedDiagnosis)) {
    return null;
  }
  const primary = normalizeIcdGroup({
    objects: resolvedDiagnosis.dsCdChinh,
    ids: resolvedDiagnosis.dsCdChinhId,
    maText: resolvedDiagnosis.maCdChinh,
    tenText: resolvedDiagnosis.tenCdChinh,
    combinedText: resolvedDiagnosis.cdChinh ?? resolvedDiagnosis.cdChinhMoTa,
  });
  const secondary = normalizeIcdGroup({
    objects: resolvedDiagnosis.dsCdKemTheo,
    ids: resolvedDiagnosis.dsCdKemTheoId,
    maText: resolvedDiagnosis.maCdKemTheo,
    tenText: resolvedDiagnosis.tenCdKemTheo,
    combinedText: resolvedDiagnosis.cdKemTheo ?? resolvedDiagnosis.cdKemTheoMoTa,
  });
  if (primary.ids.length === 0) {
    return null;
  }
  return projectDiagnosisFields({
    dsCdChinh: primary.items,
    dsCdKemTheo: secondary.items,
    explicitMoTa: resolvedDiagnosis.moTa,
  });
}

/**
 * Builds the `POST /api/his/v1/nb-to-dieu-tri` payload for creating a Level-2 Care or Meal sheet.
 * Resolves primary and secondary diagnoses from `resolvedDiagnosis` or the 4-tier cascade across
 * `latestSheet`, `sameWardSheets`, `noiTruDetail`, `otherWardSheets`, `coverSheetData`, and `patientDetail`.
 *
 * @param {object} params
 * @returns {Record<string, unknown>}
 */
export function buildTreatmentSheetCreatePayload({
  patientId,
  signerNhanVienId,
  thoiGianYLenh,
  dienBienBenh,
  cheDoChamSocId = PREOP_CARE_LEVEL_ID,
  patientDetail = null,
  noiTruDetail = null,
  latestVitalSigns = null,
  latestSheet = null,
  sameWardSheets = null,
  otherWardSheets = null,
  coverSheetData = null,
  resolvedDiagnosis = null,
}) {
  const khoaChiDinhId =
    noiTruDetail?.khoaNbId ??
    patientDetail?.khoaId ??
    latestSheet?.khoaChiDinhId ??
    null;

  const projected =
    normalizeResolvedDiagnosisInput(resolvedDiagnosis) ??
    resolvePreopDiagnosis({
      patientId,
      latestSheet,
      sameWardSheets,
      noiTruDetail,
      otherWardSheets,
      coverSheetData,
      patientDetail,
    });

  const resolvedVitals = Array.isArray(latestVitalSigns)
    ? selectLatestVitalSigns(latestVitalSigns)
    : isPlainObject(latestVitalSigns)
      ? sanitizeSafePlainObject(latestVitalSigns)
      : null;

  return {
    thoiGianYLenh,
    thoiGianThucHienYLenh: thoiGianYLenh,
    bacSiDieuTriId: signerNhanVienId,
    bacSiTrucId: signerNhanVienId,
    theoDoiDacBiet: false,
    dsMoTaChinh: projected.dsMoTaChinh,
    dsMoTaKemTheo: projected.dsMoTaKemTheo,
    dsCdPhanBiet: [],
    thongTinChiSoSong: resolvedVitals,
    dienBienChuyenKhoa: {
      saLechIol: null,
      rachMongMat: null,
      rotIol: null,
      rachBaoSau: null,
    },
    cheDoAn: null,
    dsCheDoAnId: null,
    dsCdKemTheoId: projected.dsCdKemTheoId,
    dsCdChinhId: projected.dsCdChinhId,
    dsCdChinh: projected.dsCdChinh,
    dsMoTaPhanBiet: [],
    moTa: projected.moTa,
    dienBienBenh,
    khoaChiDinhId,
    cheDoChamSocId,
    nbDotDieuTriId: String(patientId),
    moTaChanDoan: projected.moTaChanDoan,
    loai: PREOP_TREATMENT_SHEET_TYPE,
  };
}

/**
 * Builds the `PATCH /api/his/v1/nb-to-dieu-tri/{id}` payload to backfill missing primary
 * and secondary diagnosis fields onto an existing treatment sheet while preserving all
 * existing sheet attributes and numeric `nbDotDieuTriId`.
 *
 * @param {unknown} sheetDetail
 * @param {unknown} resolvedDiagnosis
 * @param {{ listPhieu?: unknown[] }} [options]
 * @returns {Record<string, unknown>}
 */
export function buildTreatmentSheetDiagnosisPatchPayload(
  sheetDetail,
  resolvedDiagnosis,
  { listPhieu = [] } = {}
) {
  const source = sanitizeSafePlainObject(sheetDetail);
  const projected =
    normalizeResolvedDiagnosisInput(resolvedDiagnosis) ??
    projectDiagnosisFields({ dsCdChinh: [], dsCdKemTheo: [], explicitMoTa: null });

  const existingPhanBietInMoTa = Array.isArray(source.moTaChanDoan?.dsCdPhanBiet)
    ? sanitizeSafeValue(source.moTaChanDoan.dsCdPhanBiet)
    : [];
  const rawPatientId = source.nbDotDieuTriId;
  const numericPatientId =
    parsePositiveInt(rawPatientId) ??
    (rawPatientId !== null &&
    rawPatientId !== undefined &&
    rawPatientId !== "" &&
    Number.isFinite(Number(rawPatientId))
      ? Number(rawPatientId)
      : null);

  return {
    ...source,
    listPhieu: Array.isArray(listPhieu) ? sanitizeSafeValue(listPhieu) : [],
    dsCdChinh: projected.dsCdChinh,
    dsCdChinhId: projected.dsCdChinhId,
    dsCdKemTheo: projected.dsCdKemTheo,
    dsCdKemTheoId: projected.dsCdKemTheoId,
    dsMoTaChinh: projected.dsMoTaChinh,
    dsMoTaKemTheo: projected.dsMoTaKemTheo,
    dsMoTaPhanBiet: Array.isArray(source.dsMoTaPhanBiet) ? source.dsMoTaPhanBiet : [],
    dsCdPhanBiet: Array.isArray(source.dsCdPhanBiet) ? source.dsCdPhanBiet : [],
    moTaChanDoan: {
      dsCdChinh: projected.dsMoTaChinh.map((item) => ({ ...item })),
      dsCdKemTheo: projected.dsMoTaKemTheo.map((item) => ({ ...item })),
      dsCdPhanBiet: existingPhanBietInMoTa,
    },
    moTa: projected.moTa,
    cdChinh: projected.cdChinh,
    cdChinhMoTa: projected.cdChinhMoTa,
    maCdChinh: projected.maCdChinh,
    tenCdChinh: projected.tenCdChinh,
    cdKemTheo: projected.cdKemTheo,
    cdKemTheoMoTa: projected.cdKemTheoMoTa,
    maCdKemTheo: projected.maCdKemTheo,
    tenCdKemTheo: projected.tenCdKemTheo,
    dienBienThuong: source.dienBienThuong ?? true,
    nbDotDieuTriId: numericPatientId,
  };
}

/**
 * Selects the `09090090` (Thụt tháo) catalog item from `dm-dv-ky-thuat/tong-hop`.
 *
 * @param {unknown} items
 * @returns {Record<string, unknown> | null}
 */
export function selectEnemaServiceItem(items) {
  const list = Array.isArray(items)
    ? items
    : isPlainObject(items) && Array.isArray(items.data)
      ? items.data
      : [];
  return (
    list.find(
      (item) =>
        isPlainObject(item) &&
        (item.ma === PREOP_ENEMA_SERVICE_CODE ||
          Number(item.dichVuId ?? item.id) === PREOP_ENEMA_FALLBACK_ID)
    ) ?? null
  );
}

/**
 * Selects the execution room matching the patient's department code prefix (e.g. `B015.TTPT`),
 * falling back to the first room with a positive `phongId`.
 *
 * @param {unknown} dsPhongThucHien
 * @param {string | null | undefined} maKhoaNb
 * @returns {Record<string, unknown> | null}
 */
export function selectWardExecutionRoom(dsPhongThucHien, maKhoaNb) {
  if (!Array.isArray(dsPhongThucHien) || dsPhongThucHien.length === 0) {
    return null;
  }
  const deptPrefix = normalizeOptionalText(maKhoaNb);
  if (deptPrefix) {
    const prefix = `${deptPrefix}.`;
    const deptRoom = dsPhongThucHien.find(
      (room) =>
        isPlainObject(room) &&
        parsePositiveInt(room.phongId) &&
        typeof room.ma === "string" &&
        room.ma.startsWith(prefix)
    );
    if (deptRoom) {
      return deptRoom;
    }
  }
  return (
    dsPhongThucHien.find(
      (room) => isPlainObject(room) && parsePositiveInt(room.phongId)
    ) ?? null
  );
}

/**
 * Selects the highest-priority payment type matching `loaiDoiTuongId` when present.
 *
 * @param {unknown} dsLoaiHinhThanhToan
 * @param {number | string | null | undefined} loaiDoiTuongId
 * @returns {Record<string, unknown> | null}
 */
export function selectPreferredPaymentType(dsLoaiHinhThanhToan, loaiDoiTuongId) {
  if (!Array.isArray(dsLoaiHinhThanhToan) || dsLoaiHinhThanhToan.length === 0) {
    return null;
  }
  const validItems = dsLoaiHinhThanhToan.filter((item) => isPlainObject(item));
  if (validItems.length === 0) {
    return null;
  }

  const targetObjId = parsePositiveInt(loaiDoiTuongId);
  const matching = targetObjId
    ? validItems.filter((item) => Number(item.loaiDoiTuongId) === targetObjId)
    : [];
  const candidates = matching.length > 0 ? matching : validItems;

  return [...candidates].sort(
    (a, b) => Number(b.uuTien ?? 0) - Number(a.uuTien ?? 0)
  )[0];
}

/**
 * Extracts the numeric `loaiHinhThanhToanId` from a `dsLoaiHinhThanhToan` catalog entry,
 * ignoring composite string row keys such as `"2407-93852"` in `entry.id`.
 *
 * @param {unknown} paymentType
 * @returns {number | null}
 */
export function resolvePreferredPaymentTypeId(paymentType) {
  if (!isPlainObject(paymentType)) {
    return null;
  }
  return (
    parsePositiveInt(paymentType.loaiHinhThanhToanId) ??
    parsePositiveInt(paymentType.id)
  );
}

/**
 * Checks if `09090090` (Thụt tháo) already exists on the treatment sheet's technical services.
 *
 * @param {unknown} serviceItems
 * @returns {boolean}
 */
export function hasExistingEnemaOrder(serviceItems) {
  const list = Array.isArray(serviceItems)
    ? serviceItems
    : isPlainObject(serviceItems) && Array.isArray(serviceItems.data)
      ? serviceItems.data
      : [];
  return list.some(
    (item) =>
      isPlainObject(item) &&
      (item.ma === PREOP_ENEMA_SERVICE_CODE ||
        item.maDichVu === PREOP_ENEMA_SERVICE_CODE ||
        Number(item.dichVuId) === PREOP_ENEMA_FALLBACK_ID ||
        Number(item.nbDichVu?.dichVuId) === PREOP_ENEMA_FALLBACK_ID ||
        item.nbDichVu?.dichVu?.ma === PREOP_ENEMA_SERVICE_CODE)
  );
}

/**
 * Builds the `POST /api/his/v1/nb-dv-cdha-tdcn-pt-tt/tinh-tien` array payload for Enema.
 *
 * @param {object} params
 * @returns {Array<Record<string, unknown>>}
 */
export function buildEnemaTinhTienPayload({
  patientId,
  toDieuTriId,
  khoaChiDinhId,
  thoiGianThucHien,
  serviceItem = null,
  phongThucHienId = null,
  loaiHinhThanhToanId = null,
}) {
  const dichVuId = Number(serviceItem?.dichVuId ?? serviceItem?.id ?? PREOP_ENEMA_FALLBACK_ID);
  const ma = serviceItem?.ma ?? PREOP_ENEMA_SERVICE_CODE;
  const ten = serviceItem?.ten ?? "Thụt tháo";
  const dsPhongThucHien = Array.isArray(serviceItem?.dsPhongThucHien)
    ? cloneJsonSafe(serviceItem.dsPhongThucHien)
    : [];
  const dsLoaiHinhThanhToan = Array.isArray(serviceItem?.dsLoaiHinhThanhToan)
    ? cloneJsonSafe(serviceItem.dsLoaiHinhThanhToan)
    : [];
  const resolvedPaymentId = parsePositiveInt(loaiHinhThanhToanId);

  return [
    {
      nbDotDieuTriId: Number(patientId),
      dsPhongThucHien,
      dsLoaiHinhThanhToan,
      maNhomDichVuCap1: serviceItem?.maNhomDichVuCap1 ?? "TT",
      nbDichVu: {
        chiDinhTuDichVuId: Number(toDieuTriId),
        chiDinhTuLoaiDichVu: 210,
        dichVu: {
          ten,
          ma,
        },
        dichVuId,
        soLuong: 1,
        loaiDichVu: serviceItem?.loaiDichVu ?? 40,
        khoaChiDinhId: Number(khoaChiDinhId),
        loaiHinhThanhToanId: resolvedPaymentId,
        nguonKhacId: null,
        thoiGianThucHien,
      },
      nbDvKyThuat: {
        phongThucHienId: phongThucHienId ?? null,
        tuVanVienId: null,
        bacSiHoiChanId: null,
        uuTien: false,
        thanhToanSau: false,
      },
      benhPhamId: null,
      ptTtNguoiThucHien: {},
      phanLoaiPtTt: serviceItem?.phanLoaiPtTt ?? 30,
      phuongPhapVoCamId: null,
      dsThongTinBatBuocKhiChiDinh: null,
    },
  ];
}

/**
 * Builds the `POST /api/his/v1/nb-dv-cdha-tdcn-pt-tt` array payload for Enema,
 * propagating `giaBaoHiem`/`giaKhongBaoHiem` from `tinhTienItem.nbDichVu` and `quayTiepDonId`.
 *
 * @param {object} params
 * @returns {Array<Record<string, unknown>>}
 */
export function buildEnemaCreatePayload({
  patientId,
  toDieuTriId,
  khoaChiDinhId,
  thoiGianThucHien,
  serviceItem = null,
  tinhTienItem = null,
  phongThucHienId = null,
  loaiHinhThanhToanId = null,
  quayTiepDonId = null,
}) {
  const dichVuId = Number(serviceItem?.dichVuId ?? serviceItem?.id ?? PREOP_ENEMA_FALLBACK_ID);
  const ma = serviceItem?.ma ?? PREOP_ENEMA_SERVICE_CODE;
  const ten = serviceItem?.ten ?? "Thụt tháo";
  const pricedDv = isPlainObject(tinhTienItem?.nbDichVu) ? tinhTienItem.nbDichVu : {};
  const giaBaoHiem = pricedDv.giaBaoHiem ?? serviceItem?.giaBaoHiem ?? 0;
  const giaKhongBaoHiem = pricedDv.giaKhongBaoHiem ?? serviceItem?.giaKhongBaoHiem ?? 0;
  const resolvedPaymentId =
    parsePositiveInt(loaiHinhThanhToanId) ??
    parsePositiveInt(pricedDv.loaiHinhThanhToanId);
  const dsPhongThucHien = Array.isArray(serviceItem?.dsPhongThucHien)
    ? cloneJsonSafe(serviceItem.dsPhongThucHien)
    : [];
  const dsLoaiHinhThanhToan = Array.isArray(serviceItem?.dsLoaiHinhThanhToan)
    ? cloneJsonSafe(serviceItem.dsLoaiHinhThanhToan)
    : [];

  return [
    {
      code: 0,
      nbDotDieuTriId: Number(patientId),
      viTriThucHien: null,
      maNhomDichVuCap1: serviceItem?.maNhomDichVuCap1 ?? "TT",
      nbDichVu: {
        dichVu: {
          ma,
          ten,
        },
        dichVuId,
        soLuong: 1,
        chiDinhTuDichVuId: Number(toDieuTriId),
        chiDinhTuLoaiDichVu: 210,
        khoaChiDinhId: Number(khoaChiDinhId),
        loaiDichVu: serviceItem?.loaiDichVu ?? 40,
        thanhTien: 0,
        loaiHinhThanhToanId: resolvedPaymentId,
        tuTra: null,
        khongTinhTien: null,
        giaBaoHiem,
        giaKhongBaoHiem,
        ghiChu: null,
        nguonKhacId: null,
        thoiGianThucHien,
      },
      nbDvKyThuat: {
        phongThucHienId: phongThucHienId ?? null,
        tuVanVienId: null,
        bacSiHoiChanId: null,
        uuTien: false,
        lyDoChiDinhId: null,
        thoiGianBatDau: null,
        thoiGianKetThuc: null,
        quayTiepDonId: quayTiepDonId ?? null,
        thanhToanSau: false,
      },
      nbChanDoan: {
        cdSoBo: "",
      },
      dsPhongThucHien,
      dsLoaiHinhThanhToan,
      thoiGianThucHien,
      benhPhamId: null,
      nguoiThucHienId: null,
      ptTtNguoiThucHien: {},
      phanLoaiPtTt: serviceItem?.phanLoaiPtTt ?? 30,
      phuongPhapVoCamId: null,
    },
  ];
}

/**
 * Selects the inpatient pharmacy (`Kho lẻ thuốc nội trú`: `ma === "KL"` or `id === 402`).
 *
 * @param {unknown} pharmacies
 * @returns {Record<string, unknown> | null}
 */
export function selectInpatientPharmacy(pharmacies) {
  const list = Array.isArray(pharmacies)
    ? pharmacies
    : isPlainObject(pharmacies) && Array.isArray(pharmacies.data)
      ? pharmacies.data
      : [];
  const byCode = list.find(
    (item) => isPlainObject(item) && item.ma === PREOP_PHARMACY_CODE
  );
  if (byCode) {
    return byCode;
  }
  return (
    list.find(
      (item) => isPlainObject(item) && Number(item.id) === PREOP_FALLBACK_PHARMACY_ID
    ) ?? null
  );
}

function extractDrugKey(drug, { includeItemId = false } = {}) {
  if (!isPlainObject(drug)) {
    return { dichVuId: null, ma: null };
  }
  const dichVuId = parsePositiveInt(
    drug.dichVuId ??
      drug.nbDichVu?.dichVuId ??
      drug.nbDichVu?.dichVu?.id ??
      (includeItemId ? drug.id : null)
  );
  const ma = normalizeOptionalText(
    drug.maDichVu ?? drug.ma ?? drug.nbDichVu?.dichVu?.ma
  );
  return { dichVuId, ma };
}

function collectExistingDrugKeys(items, { includeItemId = false, target = null } = {}) {
  const ids = target?.ids instanceof Set ? target.ids : new Set();
  const codes = target?.codes instanceof Set ? target.codes : new Set();
  if (!Array.isArray(items)) {
    return { ids, codes };
  }

  for (const drug of items) {
    const { dichVuId, ma } = extractDrugKey(drug, { includeItemId });
    if (dichVuId) {
      ids.add(dichVuId);
    }
    if (ma) {
      codes.add(ma);
    }
  }

  return { ids, codes };
}

function hasDrugKey(keySets, spec) {
  if (!isPlainObject(spec)) {
    return false;
  }
  const specId = parsePositiveInt(spec.dichVuId ?? spec.id);
  const specCode = normalizeOptionalText(spec.ma ?? spec.maDichVu);
  return Boolean(
    (specId && keySets.ids.has(specId)) || (specCode && keySets.codes.has(specCode))
  );
}

function findMatchingDrugSpec(drugItem, specs, { includeItemId = false } = {}) {
  if (!isPlainObject(drugItem) || !Array.isArray(specs)) {
    return null;
  }
  const { dichVuId, ma } = extractDrugKey(drugItem, { includeItemId });
  if (!dichVuId && !ma) {
    return null;
  }
  return (
    specs.find((spec) => {
      if (!isPlainObject(spec)) {
        return false;
      }
      const specId = parsePositiveInt(spec.dichVuId ?? spec.id);
      const specCode = normalizeOptionalText(spec.ma ?? spec.maDichVu);
      return Boolean(
        (dichVuId && specId && dichVuId === specId) ||
          (ma && specCode && ma === specCode)
      );
    }) ?? null
  );
}

/**
 * Checks whether a drug catalog or sheet item belongs to the cement-excluded enema drug list.
 *
 * @param {unknown} drugItem
 * @param {{ includeItemId?: boolean, excludedDrugs?: readonly Record<string, unknown>[] }} [options]
 * @returns {boolean}
 */
export function isCementExcludedDrug(
  drugItem,
  { includeItemId = true, excludedDrugs = PREOP_CEMENT_EXCLUDED_DRUGS } = {}
) {
  return Boolean(findMatchingDrugSpec(drugItem, excludedDrugs, { includeItemId }));
}

/**
 * Filters order-set `21605` stock items for cement pre-op by excluding enema drugs
 * (`Agatop` / `Stiprol`) while retaining all other non-enema items intact.
 *
 * @param {unknown} stockItems
 * @param {{ excludedDrugs?: readonly Record<string, unknown>[] }} [options]
 * @returns {{
 *   includedItems: Array<Record<string, unknown>>,
 *   excludedItems: Array<Record<string, unknown>>
 * }}
 */
export function filterOrderSet21605ItemsForCement(
  stockItems,
  { excludedDrugs = PREOP_CEMENT_EXCLUDED_DRUGS } = {}
) {
  const list = Array.isArray(stockItems)
    ? stockItems
    : isPlainObject(stockItems) && Array.isArray(stockItems.data)
      ? stockItems.data
      : [];
  const { ids, codes } = collectExistingDrugKeys(excludedDrugs, { includeItemId: true });

  const includedItems = [];
  const excludedItems = [];

  for (const rawItem of list) {
    if (!isPlainObject(rawItem)) {
      continue;
    }
    const { dichVuId, ma } = extractDrugKey(rawItem, { includeItemId: true });
    if ((dichVuId && ids.has(dichVuId)) || (ma && codes.has(ma))) {
      excludedItems.push(rawItem);
    } else {
      includedItems.push(rawItem);
    }
  }

  return { includedItems, excludedItems };
}

/**
 * Partitions order-set `21605` stock items for cement pre-op after excluding enema drugs,
 * guaranteeing zero `Stiprol` substitution rules are triggered.
 *
 * @param {unknown} stockItems
 * @param {unknown} [existingDrugItems=[]]
 * @param {{ excludedDrugs?: readonly Record<string, unknown>[] }} [options]
 * @returns {{
 *   alreadyOrdered: Array<Record<string, unknown>>,
 *   toOrder: Array<Record<string, unknown>>,
 *   outOfStock: Array<Record<string, unknown>>,
 *   excludedItems: Array<Record<string, unknown>>,
 *   neededSubstitutions: Array<never>
 * }}
 */
export function partitionOrderSet21605ItemsForCement(
  stockItems,
  existingDrugItems = [],
  { excludedDrugs = PREOP_CEMENT_EXCLUDED_DRUGS } = {}
) {
  const { includedItems, excludedItems } = filterOrderSet21605ItemsForCement(stockItems, {
    excludedDrugs,
  });
  const partitioned = partitionOrderSet21605Items(includedItems, existingDrugItems);
  return {
    ...partitioned,
    excludedItems,
    neededSubstitutions: [],
  };
}

/**
 * Inspects existing drugs on a treatment sheet (`dsThuoc`) and detects whether any
 * cement-excluded enema drug (`Agatop` / `Stiprol`) was already prescribed, emitting
 * a non-destructive clinical review warning without suggesting automatic deletion.
 *
 * @param {unknown} existingDrugItems
 * @param {{ excludedDrugs?: readonly Record<string, unknown>[] }} [options]
 * @returns {{
 *   hasPreExistingEnemaDrugs: boolean,
 *   detectedDrugs: Array<{ dichVuId: number | null, ma: string | null, ten: string }>,
 *   warningMessage: string | null
 * }}
 */
export function detectPreExistingCementEnemaDrugs(
  existingDrugItems,
  { excludedDrugs = PREOP_CEMENT_EXCLUDED_DRUGS } = {}
) {
  const list = Array.isArray(existingDrugItems)
    ? existingDrugItems
    : isPlainObject(existingDrugItems) && Array.isArray(existingDrugItems.data)
      ? existingDrugItems.data
      : isPlainObject(existingDrugItems) && Array.isArray(existingDrugItems.dsThuoc)
        ? existingDrugItems.dsThuoc
        : [];

  const seen = new Set();
  const detectedDrugs = [];

  for (const drug of list) {
    const spec = findMatchingDrugSpec(drug, excludedDrugs, { includeItemId: false });
    if (!spec) {
      continue;
    }
    const extracted = extractDrugKey(drug, { includeItemId: false });
    const dichVuId = parsePositiveInt(spec.dichVuId ?? spec.id) ?? extracted.dichVuId ?? null;
    const ma = normalizeOptionalText(spec.ma ?? spec.maDichVu) ?? extracted.ma ?? null;
    const canonicalKey = dichVuId != null ? `id:${dichVuId}` : ma ? `ma:${ma}` : null;
    if (!canonicalKey || seen.has(canonicalKey)) {
      continue;
    }
    seen.add(canonicalKey);

    const ten =
      normalizeOptionalText(drug.tenDichVu ?? drug.ten ?? drug.nbDichVu?.dichVu?.ten) ??
      normalizeOptionalText(spec.ten) ??
      ma ??
      "Thuốc thụt";

    detectedDrugs.push({
      dichVuId,
      ma,
      ten,
    });
  }

  if (detectedDrugs.length === 0) {
    return {
      hasPreExistingEnemaDrugs: false,
      detectedDrugs: [],
      warningMessage: null,
    };
  }

  const drugNames = detectedDrugs.map((item) => item.ten).join(", ");
  return {
    hasPreExistingEnemaDrugs: true,
    detectedDrugs,
    warningMessage: `Phát hiện thuốc thụt đã kê sẵn trên tờ điều trị (${drugNames}) — vui lòng kiểm tra và điều chỉnh thủ công trên HIS nếu không dùng.`,
  };
}

/**
 * Partitions order-set `21605` stock items against existing sheet drugs and available stock.
 *
 * @param {unknown} stockItems
 * @param {unknown} existingDrugItems
 * @returns {{
 *   alreadyOrdered: Array<Record<string, unknown>>,
 *   toOrder: Array<Record<string, unknown>>,
 *   outOfStock: Array<Record<string, unknown>>
 * }}
 */
export function partitionOrderSet21605Items(stockItems, existingDrugItems = []) {
  const stockList = Array.isArray(stockItems) ? stockItems : [];
  const existingList = Array.isArray(existingDrugItems) ? existingDrugItems : [];

  const { ids: existingIds, codes: existingCodes } = collectExistingDrugKeys(existingList);

  const alreadyOrdered = [];
  const toOrder = [];
  const outOfStock = [];

  for (const rawItem of stockList) {
    if (!isPlainObject(rawItem)) {
      continue;
    }
    const rawQty = rawItem.soLuongChiDinh ?? rawItem.soLuong1Lan ?? 1;
    const soLuongChiDinh = Number.isFinite(Number(rawQty)) && Number(rawQty) > 0 ? Number(rawQty) : 1;
    const rawFreq = rawItem.soLan1Ngay ?? 1;
    const soLan1Ngay = Number.isFinite(Number(rawFreq)) && Number(rawFreq) > 0 ? Number(rawFreq) : 1;
    const rawDose = rawItem.soLuong1Lan ?? soLuongChiDinh;
    const soLuong1Lan = Number.isFinite(Number(rawDose)) && Number(rawDose) > 0 ? Number(rawDose) : soLuongChiDinh;
    const rawDays = rawItem.soNgay ?? 1;
    const soNgay = Number.isFinite(Number(rawDays)) && Number(rawDays) > 0 ? Number(rawDays) : 1;
    const cachDung = normalizeOptionalText(rawItem.cachDung) || `Ngày ${soLan1Ngay} lần`;
    const soLuongKhaDung = Number.isFinite(Number(rawItem.soLuongKhaDung))
      ? Number(rawItem.soLuongKhaDung)
      : 0;

    const normalized = {
      ...rawItem,
      soLuongChiDinh,
      soLan1Ngay,
      soLuong1Lan,
      soNgay,
      cachDung,
      soLuongKhaDung,
    };

    const dichVuId = parsePositiveInt(rawItem.dichVuId ?? rawItem.id);
    const ma = normalizeOptionalText(rawItem.ma);
    if ((dichVuId && existingIds.has(dichVuId)) || (ma && existingCodes.has(ma))) {
      alreadyOrdered.push(normalized);
    } else if (soLuongKhaDung >= soLuongChiDinh) {
      toOrder.push(normalized);
    } else {
      outOfStock.push(normalized);
    }
  }

  return { alreadyOrdered, toOrder, outOfStock };
}

/**
 * Finds the matching substitution rule for an out-of-stock drug item by `dichVuId` or `ma`.
 *
 * @param {unknown} drugItem
 * @param {readonly Record<string, any>[]} [rules]
 * @returns {Record<string, any> | null}
 */
export function findDrugSubstitutionRule(drugItem, rules = PREOP_DRUG_SUBSTITUTIONS) {
  if (!isPlainObject(drugItem) || !Array.isArray(rules)) {
    return null;
  }
  const itemId = parsePositiveInt(drugItem.dichVuId ?? drugItem.id);
  const itemCode = normalizeOptionalText(drugItem.ma ?? drugItem.maDichVu);
  if (!itemId && !itemCode) {
    return null;
  }

  return (
    rules.find((rule) => {
      if (!isPlainObject(rule) || !isPlainObject(rule.original)) {
        return false;
      }
      const origId = parsePositiveInt(rule.original.dichVuId);
      const origCode = normalizeOptionalText(rule.original.ma);
      return Boolean(
        (itemId && origId && itemId === origId) ||
          (itemCode && origCode && itemCode === origCode)
      );
    }) ?? null
  );
}

/**
 * Determines which fallback drug substitutions are needed for `outOfStock` items,
 * skipping any rule whose original or replacement drug is already ordered or queued.
 *
 * @param {{
 *   alreadyOrdered?: unknown[],
 *   toOrder?: unknown[],
 *   outOfStock?: unknown[]
 * }} [partitionResult]
 * @param {unknown[]} [existingDrugItems]
 * @param {readonly Record<string, any>[]} [rules]
 * @returns {Array<{ rule: Record<string, any>, originalItem: Record<string, unknown> }>}
 */
export function getNeededPreopSubstitutions(
  partitionResult = {},
  existingDrugItems = [],
  rules = PREOP_DRUG_SUBSTITUTIONS
) {
  const source = isPlainObject(partitionResult) ? partitionResult : {};
  const alreadyOrdered = Array.isArray(source.alreadyOrdered) ? source.alreadyOrdered : [];
  const toOrder = Array.isArray(source.toOrder) ? source.toOrder : [];
  const outOfStock = Array.isArray(source.outOfStock) ? source.outOfStock : [];

  const keySets = collectExistingDrugKeys(existingDrugItems);
  collectExistingDrugKeys(alreadyOrdered, { includeItemId: true, target: keySets });
  collectExistingDrugKeys(toOrder, { includeItemId: true, target: keySets });

  const seenRuleIds = new Set();
  const needed = [];

  for (const item of outOfStock) {
    const rule = findDrugSubstitutionRule(item, rules);
    if (!rule || seenRuleIds.has(rule.id)) {
      continue;
    }
    if (hasDrugKey(keySets, rule.original) || hasDrugKey(keySets, rule.replacement)) {
      continue;
    }
    seenRuleIds.add(rule.id);
    needed.push({ rule, originalItem: item });
  }

  return needed;
}

/**
 * Strictly selects the replacement drug from `kho-ton-kho` results by `dichVuId` or `ma`
 * (never blindly picking index `[0]`) and normalizes dosage, route (`duongDungId`), and stock state.
 *
 * @param {unknown} stockItems
 * @param {Record<string, any>} rule
 * @param {{ overrideDuongDungId?: number | string | null }} [options]
 * @returns {{
 *   status: "available" | "out_of_stock" | "missing",
 *   item: Record<string, unknown> | null,
 *   hasCatalogRoute?: boolean,
 *   reason?: string
 * }}
 */
export function selectReplacementDrugStockItem(
  stockItems,
  rule,
  { overrideDuongDungId = null } = {}
) {
  if (!isPlainObject(rule) || !isPlainObject(rule.replacement)) {
    return { status: "missing", item: null, reason: "NOT_FOUND" };
  }

  const list = Array.isArray(stockItems)
    ? stockItems
    : isPlainObject(stockItems) && Array.isArray(stockItems.data)
      ? stockItems.data
      : [];

  const replacement = rule.replacement;
  const targetId = parsePositiveInt(replacement.dichVuId);
  const targetCode = normalizeOptionalText(replacement.ma);

  const match =
    list.find((item) => {
      if (!isPlainObject(item)) {
        return false;
      }
      const itemId = parsePositiveInt(item.dichVuId ?? item.id);
      const itemCode = normalizeOptionalText(item.ma);
      return Boolean(
        (targetId && itemId && itemId === targetId) ||
          (targetCode && itemCode && itemCode === targetCode)
      );
    }) ?? null;

  if (!match) {
    return { status: "missing", item: null, reason: "NOT_FOUND" };
  }

  const soLuongChiDinh = parsePositiveInt(replacement.soLuongChiDinh) ?? 1;
  const soLuong1Lan = parsePositiveInt(replacement.soLuong1Lan) ?? 1;
  const soLan1Ngay = parsePositiveInt(replacement.soLan1Ngay) ?? 1;
  const soNgay = parsePositiveInt(replacement.soNgay) ?? 1;
  const cachDung =
    normalizeOptionalText(replacement.cachDung) || `Ngày ${soLan1Ngay} lần`;

  const catalogRouteId =
    parsePositiveInt(overrideDuongDungId) ??
    parsePositiveInt(match.duongDungId) ??
    parsePositiveInt(Array.isArray(match.dsDuongDungId) ? match.dsDuongDungId[0] : null);
  const hasCatalogRoute = Boolean(catalogRouteId);
  const duongDungId =
    catalogRouteId ?? parsePositiveInt(replacement.defaultDuongDungId) ?? null;
  const chiDinhDichVuKemTheo =
    typeof replacement.chiDinhDichVuKemTheo === "boolean"
      ? replacement.chiDinhDichVuKemTheo
      : null;
  const soLuongKhaDung = Number.isFinite(Number(match.soLuongKhaDung))
    ? Number(match.soLuongKhaDung)
    : 0;

  const normalized = {
    ...match,
    soLuongChiDinh,
    soLuong1Lan,
    soLan1Ngay,
    soNgay,
    cachDung,
    duongDungId,
    chiDinhDichVuKemTheo,
    soLuongKhaDung,
  };

  return {
    status: soLuongKhaDung >= soLuongChiDinh ? "available" : "out_of_stock",
    item: normalized,
    hasCatalogRoute,
  };
}

/**
 * Builds the batched array payload for `POST /api/his/v1/nb-dv-thuoc/tinh-tien`.
 *
 * @param {Array<Record<string, unknown>>} items
 * @param {object} ctx
 * @returns {Array<Record<string, unknown>>}
 */
export function buildMedicineTinhTienPayload(items = [], ctx = {}) {
  const list = Array.isArray(items) ? items : [];
  return list.map((item) => ({
    nbDotDieuTriId: Number(ctx.patientId),
    nbDichVu: {
      dichVuId: Number(item.dichVuId ?? item.id),
      soLuong: item.soLuongChiDinh ?? item.soLuong1Lan ?? 1,
      khoaChiDinhId: Number(ctx.khoaChiDinhId),
      chiDinhTuDichVuId: Number(ctx.toDieuTriId),
      chiDinhTuLoaiDichVu: 210,
      tuTra: null,
      khongTinhTien: false,
      nguonKhacId: null,
      loaiDichVu: item.loaiDichVu ?? 90,
    },
    nbDvKho: {
      khoId: Number(ctx.khoId ?? item.khoId ?? PREOP_FALLBACK_PHARMACY_ID),
    },
    lyDoChiDinh: null,
  }));
}

function buildMedicineOrderEntry(item, ctx, includeInteractionFields) {
  const soLuongChiDinh = item.soLuongChiDinh ?? item.soLuong1Lan ?? 1;
  const soLan1Ngay = item.soLan1Ngay ?? 1;
  const soLuong1Lan = item.soLuong1Lan ?? soLuongChiDinh;
  const soNgay = item.soNgay ?? 1;
  const cachDung = normalizeOptionalText(item.cachDung) || `Ngày ${soLan1Ngay} lần`;
  const dichVuId = Number(item.dichVuId ?? item.id);
  const khoId = Number(ctx.khoId ?? item.khoId ?? PREOP_FALLBACK_PHARMACY_ID);
  const duongDungId = parsePositiveInt(item.duongDungId);
  const chiDinhDichVuKemTheo =
    typeof item.chiDinhDichVuKemTheo === "boolean" ? item.chiDinhDichVuKemTheo : null;

  const entry = {
    ...(includeInteractionFields ? { _dichVuId: dichVuId } : {}),
    nbDotDieuTriId: Number(ctx.patientId),
    chiDinhTuDichVuId: Number(ctx.toDieuTriId),
    chiDinhTuLoaiDichVu: 210,
    soNgay,
    soLan1Ngay,
    soLuong1Lan,
    soLuong1Thang: 0,
    lieuDungId: item.lieuDungId ?? null,
    ...(duongDungId ? { duongDungId } : {}),
    nguonKhacId: null,
    ...(includeInteractionFields ? { lyDoChiDinh: null } : {}),
    cachDung,
    thoiDiem: item.thoiDiem ?? null,
    slSang: item.slSang ?? 0,
    slChieu: item.slChieu ?? 0,
    slToi: item.slToi ?? 0,
    slDem: item.slDem ?? 0,
    slSangMai: null,
    tocDoTruyen: null,
    donViTocDoTruyen: null,
    soGiot: null,
    cachGio: null,
    chiDinhTheoTuan: false,
    dsSoLuong: null,
    phaTiem: false,
    nbDichVu: {
      dichVuId,
      soLuong: soLuongChiDinh,
      chiDinhTuDichVuId: Number(ctx.toDieuTriId),
      chiDinhTuLoaiDichVu: 210,
      khoaChiDinhId: Number(ctx.khoaChiDinhId),
      loaiDichVu: item.loaiDichVu ?? 90,
      tuTra: null,
      khongTinhTien: false,
      ghiChu: null,
      nguonKhacId: null,
      chiDinhDichVuKemTheo,
    },
    nbDvKho: {
      khoId,
      soLuongHuy: 0,
      soLuongHaoHut: 0,
      loaiChiDinh: 0,
      dsDungKem: [],
    },
    dsMucDich: null,
    tachDon: false,
    loaiDonThuoc: PREOP_DRUG_ORDER_TYPE,
    thoiGianBatDau: null,
  };
  return entry;
}

/**
 * Builds the batched array payload for `POST /api/his/v1/nb-dv-thuoc/tuong-tac-thuoc`.
 * Always sets `loaiDonThuoc: 20` and `_dichVuId`.
 *
 * @param {Array<Record<string, unknown>>} items
 * @param {object} ctx
 * @returns {Array<Record<string, unknown>>}
 */
export function buildMedicineInteractionPayload(items = [], ctx = {}) {
  const list = Array.isArray(items) ? items : [];
  return list.map((item) => buildMedicineOrderEntry(item, ctx, true));
}

/**
 * Builds the batched array payload for `POST /api/his/v1/nb-dv-thuoc`.
 * Always sets `loaiDonThuoc: 20` (never copying `10` or `30` from `kho-ton-kho`).
 *
 * @param {Array<Record<string, unknown>>} items
 * @param {object} ctx
 * @returns {Array<Record<string, unknown>>}
 */
export function buildMedicineCreatePayload(items = [], ctx = {}) {
  const list = Array.isArray(items) ? items : [];
  return list.map((item) => buildMedicineOrderEntry(item, ctx, false));
}

/**
 * Checks whether `Ý kiến trưởng khoa` is already set to `"Đồng ý"`.
 *
 * @param {unknown} sheetDetail
 * @returns {boolean}
 */
export function isDeptHeadAgreed(sheetDetail) {
  if (!isPlainObject(sheetDetail)) {
    return false;
  }
  return (
    sheetDetail.yKienTruongKhoa === "Đồng ý" ||
    sheetDetail.YKienTruongKhoa === "Đồng ý"
  );
}

/**
 * Builds the `PATCH /api/his/v1/nb-to-dieu-tri/{id}` payload setting `yKienTruongKhoa: "Đồng ý"`.
 *
 * @param {Record<string, unknown>} sheetDetail
 * @param {Array<Record<string, unknown>>} [listPhieu=[]]
 * @returns {Record<string, unknown>}
 */
export function buildDeptHeadAgreePatchPayload(sheetDetail, listPhieu = []) {
  const source = isPlainObject(sheetDetail) ? cloneJsonSafe(sheetDetail) : {};
  const dsCdChinh = Array.isArray(source.dsCdChinh) ? source.dsCdChinh : [];
  const dsCdKemTheo = Array.isArray(source.dsCdKemTheo) ? source.dsCdKemTheo : [];
  const dsMoTaChinh =
    Array.isArray(source.dsMoTaChinh) && source.dsMoTaChinh.length > 0
      ? source.dsMoTaChinh
      : dsCdChinh.map(mapDiagnosisToDescriptionItem);
  const dsMoTaKemTheo =
    Array.isArray(source.dsMoTaKemTheo) && source.dsMoTaKemTheo.length > 0
      ? source.dsMoTaKemTheo
      : dsCdKemTheo.map(mapDiagnosisToDescriptionItem);

  return {
    ...source,
    listPhieu: Array.isArray(listPhieu) ? cloneJsonSafe(listPhieu) : [],
    dsMoTaChinh,
    dsMoTaKemTheo,
    dsMoTaPhanBiet: Array.isArray(source.dsMoTaPhanBiet) ? source.dsMoTaPhanBiet : [],
    dsCdPhanBiet: Array.isArray(source.dsCdPhanBiet) ? source.dsCdPhanBiet : [],
    moTaChanDoan: isPlainObject(source.moTaChanDoan)
      ? source.moTaChanDoan
      : {
          dsCdChinh: dsMoTaChinh.map((item) => ({ ...item })),
          dsCdKemTheo: dsMoTaKemTheo.map((item) => ({ ...item })),
          dsCdPhanBiet: [],
        },
    dienBienThuong: source.dienBienThuong ?? true,
    yKienTruongKhoa: "Đồng ý",
    nbDotDieuTriId: Number(source.nbDotDieuTriId),
  };
}

/**
 * Selects the `PT00.Trưa` meal item from `dm-dv-ky-thuat/tong-hop`.
 *
 * @param {unknown} items
 * @returns {Record<string, unknown> | null}
 */
export function selectPreopMealServiceItem(items) {
  const list = Array.isArray(items)
    ? items
    : isPlainObject(items) && Array.isArray(items.data)
      ? items.data
      : [];
  const match =
    list.find(
      (item) =>
        isPlainObject(item) &&
        (item.ma === PREOP_MEAL_SERVICE_CODE ||
          Number(item.dichVuId ?? item.id) === PREOP_MEAL_FALLBACK_ID)
    ) ?? null;

  if (!match) {
    return null;
  }
  const loaiBuaAnId =
    match.dsLoaiBuaAnId?.[0] ??
    match.dsDvThoiGian?.[0]?.dsLoaiBuaAnId?.[0] ??
    PREOP_MEAL_TYPE_ID;

  return {
    ...match,
    loaiBuaAnId,
  };
}

/**
 * Checks whether a matching pre-op lunch meal order already exists on the sheet.
 *
 * @param {unknown} mealItems
 * @param {string | number} [serviceCodeOrId]
 * @returns {boolean}
 */
export function hasExistingMealOrder(mealItems, serviceCodeOrId) {
  const list = Array.isArray(mealItems)
    ? mealItems
    : isPlainObject(mealItems) && Array.isArray(mealItems.data)
      ? mealItems.data
      : [];

  const targetId =
    typeof serviceCodeOrId === "number"
      ? serviceCodeOrId
      : parsePositiveInt(serviceCodeOrId) ?? PREOP_MEAL_FALLBACK_ID;
  const targetCode =
    typeof serviceCodeOrId === "string" && !/^\d+$/.test(serviceCodeOrId.trim())
      ? serviceCodeOrId.trim()
      : PREOP_MEAL_SERVICE_CODE;

  return list.some(
    (item) =>
      isPlainObject(item) &&
      (Number(item.dichVuId ?? item.nbDichVu?.dichVuId) === targetId ||
        item.ma === targetCode ||
        item.maDichVu === targetCode ||
        item.nbDichVu?.dichVu?.ma === targetCode ||
        Number(item.loaiBuaAnId) === PREOP_MEAL_TYPE_ID)
  );
}

/**
 * Builds the `POST /api/his/v1/nb-dv-suat-an/tinh-tien` array payload.
 *
 * @param {object} params
 * @returns {Array<Record<string, unknown>>}
 */
export function buildMealTinhTienPayload({
  patientId,
  toDieuTriId,
  khoaChiDinhId,
  serviceItem = null,
}) {
  const dichVuId = Number(serviceItem?.dichVuId ?? serviceItem?.id ?? PREOP_MEAL_FALLBACK_ID);
  const ma = serviceItem?.ma ?? PREOP_MEAL_SERVICE_CODE;
  const ten =
    serviceItem?.ten ?? "PT00.Trưa:Chế độ tiền phẫu thuật và chế độ khởi động ruột";
  const loaiBuaAnId = serviceItem?.loaiBuaAnId ?? PREOP_MEAL_TYPE_ID;

  return [
    {
      loaiBuaAnId,
      nbDotDieuTriId: Number(patientId),
      nbDichVu: {
        dichVuId,
        soLuong: 1,
        dichVu: {
          id: dichVuId,
          ma,
          ten,
        },
        nguonKhacId: null,
        khoaChiDinhId: Number(khoaChiDinhId),
        chiDinhTuDichVuId: Number(toDieuTriId),
        chiDinhTuLoaiDichVu: 210,
      },
    },
  ];
}

/**
 * Builds the `POST /api/his/v1/nb-dv-suat-an` array payload (`loaiBuaAnId: 2, loaiChiDinh: 0, soLuong: 1`).
 *
 * @param {object} params
 * @returns {Array<Record<string, unknown>>}
 */
export function buildMealCreatePayload({
  patientId,
  toDieuTriId,
  khoaChiDinhId,
  serviceItem = null,
  thoiGianThucHien,
}) {
  const dichVuId = Number(serviceItem?.dichVuId ?? serviceItem?.id ?? PREOP_MEAL_FALLBACK_ID);
  const loaiBuaAnId = serviceItem?.loaiBuaAnId ?? PREOP_MEAL_TYPE_ID;

  return [
    {
      loaiBuaAnId,
      loaiChiDinh: 0,
      cheDoAnId: null,
      nbDotDieuTriId: Number(patientId),
      nbDichVu: {
        dichVuId,
        soLuong: 1,
        loaiHinhThanhToanId: null,
        ghiChu: null,
        chiDinhTuDichVuId: Number(toDieuTriId),
        chiDinhTuLoaiDichVu: 210,
        khoaChiDinhId: Number(khoaChiDinhId),
        thoiGianThucHien,
        nguonKhacId: null,
      },
    },
  ];
}

/**
 * Selects the `P088` (`EMR_BA077` / `baoCaoId: 369`) print entry matching `toDieuTriId`.
 *
 * @param {unknown} phieuInJson
 * @param {string | number} toDieuTriId
 * @returns {Record<string, unknown> | null}
 */
export function selectTreatmentSheetP088Entry(phieuInJson, toDieuTriId) {
  if (!isPlainObject(phieuInJson) || !Array.isArray(phieuInJson.data)) {
    return null;
  }
  const targetSoPhieu = String(toDieuTriId ?? "").trim();
  if (!targetSoPhieu) {
    return null;
  }

  const group = phieuInJson.data.find(
    (item) =>
      isPlainObject(item) &&
      (item.ma === TREATMENT_SHEET_FORM_CODE ||
        item.maBaoCao === TREATMENT_SHEET_REPORT_CODE ||
        Number(item.baoCaoId) === TREATMENT_SHEET_REPORT_ID)
  );
  if (!group || !Array.isArray(group.dsSoPhieu)) {
    return null;
  }

  return (
    group.dsSoPhieu.find(
      (entry) => isPlainObject(entry) && String(entry.soPhieu ?? "") === targetSoPhieu
    ) ?? null
  );
}

/**
 * Extracts level-1 `P088` signature status (`trangThai > 0 || dsChuKy.length > 0`,
 * covering both `trangThai: 10` assigned and `trangThai: 60` signed).
 *
 * @param {unknown} phieuInJson
 * @param {string | number} toDieuTriId
 * @returns {{
 *   exists: boolean,
 *   signed: boolean,
 *   trangThai: number | null,
 *   lichSuKyId: number | string | null,
 *   signerName: string | null,
 *   entry: Record<string, unknown> | null
 * }}
 */
export function extractP088SignStatus(phieuInJson, toDieuTriId) {
  const entry = selectTreatmentSheetP088Entry(phieuInJson, toDieuTriId);
  if (!entry) {
    return {
      exists: false,
      signed: false,
      trangThai: null,
      lichSuKyId: null,
      signerName: null,
      entry: null,
    };
  }
  const trangThai = Number.isFinite(Number(entry.trangThai)) ? Number(entry.trangThai) : 0;
  const dsChuKy = Array.isArray(entry.dsChuKy) ? entry.dsChuKy : [];
  const signed = trangThai > 0 || dsChuKy.length > 0;
  const firstSig = dsChuKy.find((sig) => isPlainObject(sig)) ?? null;
  const signerName = normalizeOptionalText(firstSig?.tenNguoiKy);

  return {
    exists: true,
    signed,
    trangThai,
    lichSuKyId: entry.lichSuKyId ?? firstSig?.id ?? null,
    signerName,
    entry,
  };
}

/**
 * Builds the `sttHienThi` payload array for `PUT /api/his/v1/nb-dich-vu/stt-hien-thi`.
 *
 * @param {unknown} dsThuoc
 * @returns {Array<{ id: number | string, sttHienThi: number | null }>}
 */
export function buildDrugSttHienThiPayload(dsThuoc) {
  if (!Array.isArray(dsThuoc)) {
    return [];
  }
  return dsThuoc
    .filter((item) => isPlainObject(item) && (item.id != null || item.chiDinhId != null))
    .map((item) => ({
      id: item.id ?? item.chiDinhId,
      sttHienThi: item.sttHienThi ?? null,
    }));
}

/**
 * Builds the single patched treatment-sheet object for `PATCH /api/his/v1/nb-to-dieu-tri`
 * prior to `POST /api/his/v1/nv-lich-su-ky/trinh-ky` for `P088`.
 * Preserves or applies backfilled diagnosis fields cleanly.
 *
 * @param {Record<string, unknown>} editorData
 * @param {{ forceDeptHeadAgree?: boolean, resolvedDiagnosis?: unknown }} [options]
 * @returns {Record<string, unknown>}
 */
export function buildP088PreSignPatchPayload(
  editorData,
  { forceDeptHeadAgree = false, resolvedDiagnosis = null } = {}
) {
  const rawSheet = Array.isArray(editorData?.dsToDieuTri) ? editorData.dsToDieuTri[0] : null;
  const sheet = sanitizeSafePlainObject(rawSheet);

  const explicitProjected = normalizeResolvedDiagnosisInput(resolvedDiagnosis);
  if (explicitProjected) {
    sheet.dsCdChinh = explicitProjected.dsCdChinh;
    sheet.dsCdChinhId = explicitProjected.dsCdChinhId;
    sheet.dsCdKemTheo = explicitProjected.dsCdKemTheo;
    sheet.dsCdKemTheoId = explicitProjected.dsCdKemTheoId;
    sheet.dsMoTaChinh = explicitProjected.dsMoTaChinh;
    sheet.dsMoTaKemTheo = explicitProjected.dsMoTaKemTheo;
    sheet.moTaChanDoan = explicitProjected.moTaChanDoan;
    sheet.moTa = explicitProjected.moTa;
    sheet.cdChinh = explicitProjected.cdChinh;
    sheet.cdChinhMoTa = explicitProjected.cdChinhMoTa;
    sheet.maCdChinh = explicitProjected.maCdChinh;
    sheet.tenCdChinh = explicitProjected.tenCdChinh;
    sheet.cdKemTheo = explicitProjected.cdKemTheo;
    sheet.cdKemTheoMoTa = explicitProjected.cdKemTheoMoTa;
    sheet.maCdKemTheo = explicitProjected.maCdKemTheo;
    sheet.tenCdKemTheo = explicitProjected.tenCdKemTheo;
  } else if (hasTreatmentSheetDiagnosis(sheet)) {
    const sheetProjected = normalizeResolvedDiagnosisInput(sheet);
    if (sheetProjected) {
      if (!Array.isArray(sheet.dsCdChinh) || sheet.dsCdChinh.length === 0) {
        sheet.dsCdChinh = sheetProjected.dsCdChinh;
      }
      if (!Array.isArray(sheet.dsCdChinhId) || sheet.dsCdChinhId.length === 0) {
        sheet.dsCdChinhId = sheetProjected.dsCdChinhId;
      }
      if (!Array.isArray(sheet.dsCdKemTheo) || sheet.dsCdKemTheo.length === 0) {
        sheet.dsCdKemTheo = sheetProjected.dsCdKemTheo;
      }
      if (!Array.isArray(sheet.dsCdKemTheoId) || sheet.dsCdKemTheoId.length === 0) {
        sheet.dsCdKemTheoId = sheetProjected.dsCdKemTheoId;
      }
      if (!Array.isArray(sheet.dsMoTaChinh) || sheet.dsMoTaChinh.length === 0) {
        sheet.dsMoTaChinh = sheetProjected.dsMoTaChinh;
      }
      if (!Array.isArray(sheet.dsMoTaKemTheo) || sheet.dsMoTaKemTheo.length === 0) {
        sheet.dsMoTaKemTheo = sheetProjected.dsMoTaKemTheo;
      }
      if (isEmptyMoTaChanDoan(sheet.moTaChanDoan)) {
        sheet.moTaChanDoan = sheetProjected.moTaChanDoan;
      }
      if (!normalizeOptionalText(sheet.moTa)) {
        sheet.moTa = sheetProjected.moTa;
      }
      for (const field of DIAGNOSIS_TEXT_PRESERVE_FIELDS) {
        if (field === "moTa" || field === "moTaToDieuTri") {
          continue;
        }
        if (!normalizeOptionalText(sheet[field]) && sheetProjected[field]) {
          sheet[field] = sheetProjected[field];
        }
      }
    }
  }

  const currentOpinion =
    normalizeOptionalText(sheet.yKienTruongKhoa) ??
    normalizeOptionalText(sheet.YKienTruongKhoa);
  const opinion = forceDeptHeadAgree ? "Đồng ý" : currentOpinion;

  const dsThuoc = Array.isArray(sheet.dsThuoc) ? sheet.dsThuoc : [];
  const sttHienThi = dsThuoc
    .filter((item) => isPlainObject(item) && (item.id != null || item.chiDinhId != null))
    .map((item) => ({
      id: item.id ?? item.chiDinhId,
      sttHienThi: item.sttHienThi ?? null,
      thuocChiDinhNgoai: Boolean(item.thuocChiDinhNgoai),
    }));

  const resolvedMoTaToDieuTri =
    normalizeOptionalText(sheet.moTaToDieuTri) ??
    normalizeOptionalText(sheet.moTa) ??
    null;

  return {
    ...sheet,
    YKienTruongKhoa: opinion,
    yKienTruongKhoa: opinion,
    moTaToDieuTri: resolvedMoTaToDieuTri,
    cdPhanBietToDieuTri: sheet.cdPhanBietToDieuTri ?? sheet.cdPhanBiet ?? null,
    thiLuc: sheet.thiLuc ?? sheet.thiLucToDieuTri ?? null,
    thoiGianDiBuongTruocKy: sheet.thoiGianDiBuong ?? null,
    trangThaiTruocKy: sheet.trangThai ?? 10,
    huongXuTriTruocKy: sheet.huongXuTri ?? null,
    phauThuatTruocKy: sheet.phauThuat ?? null,
    yKienTruongKhoaTruocKy: opinion,
    sttHienThi,
  };
}

/**
 * Non-destructively merges a `PATCH /api/his/v1/nb-to-dieu-tri` entity response back onto
 * the full `buildP088PreSignPatchPayload()` object so bare CRUD responses from HIS never wipe
 * report-only arrays (`dsThuoc`, `dsPtTt`, `dsSuatAn`), diagnosis fields, display labels,
 * or `"Đồng ý"` fields.
 *
 * @param {unknown} patchItem
 * @param {unknown} patchResponseSheet
 * @returns {Record<string, unknown>}
 */
export function mergeP088PatchedSheet(patchItem, patchResponseSheet) {
  const base = sanitizeSafePlainObject(patchItem);
  if (!isPlainObject(patchResponseSheet)) {
    return base;
  }

  const returned = sanitizeSafePlainObject(patchResponseSheet);
  const merged = { ...base };

  for (const [key, value] of Object.entries(returned)) {
    if (UNSAFE_OBJECT_KEYS.has(key) || value === null || value === undefined) {
      continue;
    }
    if (typeof value === "string" && value.trim() === "" && normalizeOptionalText(base[key]) !== null) {
      continue;
    }
    if (Array.isArray(value) && value.length === 0 && Array.isArray(base[key]) && base[key].length > 0) {
      continue;
    }
    if (key === "moTaChanDoan" && isEmptyMoTaChanDoan(value) && !isEmptyMoTaChanDoan(base.moTaChanDoan)) {
      continue;
    }
    if (
      isPlainObject(value) &&
      Object.keys(value).length === 0 &&
      isPlainObject(base[key]) &&
      Object.keys(base[key]).length > 0
    ) {
      continue;
    }
    merged[key] = value;
  }

  for (const field of DIAGNOSIS_TEXT_PRESERVE_FIELDS) {
    if (normalizeOptionalText(base[field]) && !normalizeOptionalText(merged[field])) {
      merged[field] = base[field];
    }
  }
  if (!normalizeOptionalText(merged.moTaToDieuTri) && normalizeOptionalText(merged.moTa)) {
    merged.moTaToDieuTri = merged.moTa;
  }

  if (normalizeOptionalText(base.yKienTruongKhoa) && !normalizeOptionalText(merged.yKienTruongKhoa)) {
    merged.yKienTruongKhoa = base.yKienTruongKhoa;
  }
  if (normalizeOptionalText(base.YKienTruongKhoa) && !normalizeOptionalText(merged.YKienTruongKhoa)) {
    merged.YKienTruongKhoa = base.YKienTruongKhoa;
  }

  return merged;
}

/**
 * Builds the `POST /api/his/v1/nv-lich-su-ky/trinh-ky` payload for level-1 `P088` signing.
 *
 * @param {object} params
 * @returns {Record<string, unknown>}
 */
export function buildP088TrinhKyPayload({
  patientId,
  toDieuTriId,
  signerNhanVienId,
  editorData = {},
  patchedSheet = {},
}) {
  const clonedEditor = isPlainObject(editorData) ? cloneJsonSafe(editorData) : {};
  const clonedSheet = isPlainObject(patchedSheet) ? cloneJsonSafe(patchedSheet) : {};
  const duLieu1 = isPlainObject(clonedEditor.duLieu1)
    ? clonedEditor.duLieu1
    : { thanhTien: null };

  return {
    baoCaoId: TREATMENT_SHEET_REPORT_ID,
    soPhieu: String(toDieuTriId),
    nbDotDieuTriId: String(patientId),
    khoaChiDinhId: null,
    khoaThucHienId: null,
    duLieu: {
      ...clonedEditor,
      dsToDieuTri: [clonedSheet],
      duLieu1,
    },
    chuKySo: 1,
    viTri: 1,
    nguoiKyId: signerNhanVienId,
  };
}
