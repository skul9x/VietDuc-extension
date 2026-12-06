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
  PREOP_DATE_MAX_OFFSET,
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
});

/**
 * Validates whether a pre-op action (`"care" | "enema" | "medicine" | "meal"`) is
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
  return PREOP_TRANSITION_RULES[action](sanitized);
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

/**
 * Builds the `POST /api/his/v1/nb-to-dieu-tri` payload for creating a Level-2 Care or Meal sheet.
 * Synthesizes `dsMoTaChinh`, `dsMoTaKemTheo`, and `moTaChanDoan` from `latestSheet` or `noiTruDetail`.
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
}) {
  const khoaChiDinhId =
    noiTruDetail?.khoaNbId ??
    patientDetail?.khoaId ??
    latestSheet?.khoaChiDinhId ??
    null;

  const dsCdChinh =
    Array.isArray(latestSheet?.dsCdChinh) && latestSheet.dsCdChinh.length > 0
      ? cloneJsonSafe(latestSheet.dsCdChinh)
      : Array.isArray(noiTruDetail?.dsCdChinh)
        ? cloneJsonSafe(noiTruDetail.dsCdChinh)
        : [];

  const dsCdKemTheo =
    Array.isArray(latestSheet?.dsCdKemTheo) && latestSheet.dsCdKemTheo.length > 0
      ? cloneJsonSafe(latestSheet.dsCdKemTheo)
      : Array.isArray(noiTruDetail?.dsCdKemTheo)
        ? cloneJsonSafe(noiTruDetail.dsCdKemTheo)
        : [];

  const dsMoTaChinh = dsCdChinh.map(mapDiagnosisToDescriptionItem);
  const dsMoTaKemTheo = dsCdKemTheo.map(mapDiagnosisToDescriptionItem);

  const dsCdChinhId =
    dsCdChinh.length > 0
      ? dsCdChinh.map((item) => item.id).filter((id) => id !== null && id !== undefined)
      : Array.isArray(latestSheet?.dsCdChinhId)
        ? [...latestSheet.dsCdChinhId]
        : Array.isArray(noiTruDetail?.dsCdChinhId)
          ? [...noiTruDetail.dsCdChinhId]
          : [];

  const dsCdKemTheoId =
    dsCdKemTheo.length > 0
      ? dsCdKemTheo.map((item) => item.id).filter((id) => id !== null && id !== undefined)
      : Array.isArray(latestSheet?.dsCdKemTheoId)
        ? [...latestSheet.dsCdKemTheoId]
        : Array.isArray(noiTruDetail?.dsCdKemTheoId)
          ? [...noiTruDetail.dsCdKemTheoId]
          : [];

  const moTa =
    normalizeOptionalText(latestSheet?.moTa) ??
    normalizeOptionalText(noiTruDetail?.moTa) ??
    formatDiagnosisMoTa(dsCdChinh, dsCdKemTheo);

  const resolvedVitals = Array.isArray(latestVitalSigns)
    ? selectLatestVitalSigns(latestVitalSigns)
    : isPlainObject(latestVitalSigns)
      ? cloneJsonSafe(latestVitalSigns)
      : null;

  return {
    thoiGianYLenh,
    thoiGianThucHienYLenh: thoiGianYLenh,
    bacSiDieuTriId: signerNhanVienId,
    bacSiTrucId: signerNhanVienId,
    theoDoiDacBiet: false,
    dsMoTaChinh,
    dsMoTaKemTheo,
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
    dsCdKemTheoId,
    dsCdChinhId,
    dsCdChinh,
    dsMoTaPhanBiet: [],
    moTa,
    dienBienBenh,
    khoaChiDinhId,
    cheDoChamSocId,
    nbDotDieuTriId: String(patientId),
    moTaChanDoan: {
      dsCdChinh: dsMoTaChinh.map((item) => ({ ...item })),
      dsCdKemTheo: dsMoTaKemTheo.map((item) => ({ ...item })),
    },
    loai: PREOP_TREATMENT_SHEET_TYPE,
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

function collectExistingDrugKeys(items, { includeItemId = false, target = null } = {}) {
  const ids = target?.ids instanceof Set ? target.ids : new Set();
  const codes = target?.codes instanceof Set ? target.codes : new Set();
  if (!Array.isArray(items)) {
    return { ids, codes };
  }

  for (const drug of items) {
    if (!isPlainObject(drug)) {
      continue;
    }
    const dvId = parsePositiveInt(
      drug.dichVuId ?? drug.nbDichVu?.dichVuId ?? (includeItemId ? drug.id : null)
    );
    if (dvId) {
      ids.add(dvId);
    }
    const code = normalizeOptionalText(
      drug.maDichVu ?? drug.ma ?? drug.nbDichVu?.dichVu?.ma
    );
    if (code) {
      codes.add(code);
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
 *
 * @param {Record<string, unknown>} editorData
 * @param {{ forceDeptHeadAgree?: boolean }} [options]
 * @returns {Record<string, unknown>}
 */
export function buildP088PreSignPatchPayload(editorData, { forceDeptHeadAgree = false } = {}) {
  const rawSheet = Array.isArray(editorData?.dsToDieuTri) ? editorData.dsToDieuTri[0] : null;
  const sheet = isPlainObject(rawSheet) ? cloneJsonSafe(rawSheet) : {};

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

  return {
    ...sheet,
    YKienTruongKhoa: opinion,
    yKienTruongKhoa: opinion,
    moTaToDieuTri: sheet.moTaToDieuTri ?? sheet.moTa ?? null,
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
 * report-only arrays (`dsThuoc`, `dsPtTt`, `dsSuatAn`), display labels, or `"Đồng ý"` fields.
 *
 * @param {unknown} patchItem
 * @param {unknown} patchResponseSheet
 * @returns {Record<string, unknown>}
 */
export function mergeP088PatchedSheet(patchItem, patchResponseSheet) {
  const base = isPlainObject(patchItem) ? cloneJsonSafe(patchItem) : {};
  if (!isPlainObject(patchResponseSheet)) {
    return base;
  }

  const returned = cloneJsonSafe(patchResponseSheet);
  const merged = { ...base };

  for (const [key, value] of Object.entries(returned)) {
    if (UNSAFE_OBJECT_KEYS.has(key) || value === null || value === undefined) {
      continue;
    }
    if (Array.isArray(value) && value.length === 0 && Array.isArray(base[key]) && base[key].length > 0) {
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
