/**
 * Pure UI helper functions shared across Toolbar Popup and domain modules.
 * Kept free of `window`, `document`, `chrome.*`, and heavy `*-domain.js` imports
 * for lightweight bundle splitting and Node.js testability.
 */

import {
  ALL_FOUR_FORM_SPECS,
  APPOINTMENT_FORM_CODE,
  COVER_SHEET_EDITOR_QUERY_DEFAULTS,
  DEFAULT_DISCHARGE_SETTINGS,
  DIRECTOR_L2_ITEM_STATUSES,
  DIRECTOR_L2_QUEUE_MAX_ENTRIES,
  DIRECTOR_L2_QUEUE_TTL_MS,
  DISCHARGE_CERT_FORM_CODE,
  DISCHARGE_FOUR_FORM_SPECS,
  DISCHARGE_MODES,
  FOUR_FORM_SPECS_BY_MODE,
  HIS_ORIGIN_PAIRS,
  HIS_SHARED_WORKFLOW_SCOPE,
  HIS_WEB_ORIGIN,
  MUC_A_DRAFT_MAX_ENTRIES,
  MUC_A_FORM_CODE,
  MUC_A_MOUNT_SLOTS,
  MUC_A_PHASES,
  MUC_A_REASON_MAX_LENGTH,
  MUC_A_REASON_WARN_THRESHOLD,
  MUC_A_REPORT_CODE,
  MUC_A_REPORT_ID,
  P205_L2_ITEM_STATUSES,
  P205_L2_QUEUE_MAX_ENTRIES,
  P205_L2_QUEUE_TTL_MS,
  P205_SIGNED_CACHE_MAX_ENTRIES,
  P205_SIGNED_CACHE_TTL_MS,
  PATIENT_ADDRESS_LOOKUP_PROMPT_PREFIX,
  PREOP_DATE_MAX_OFFSET,
  PREOP_STAGES,
  PRESCRIPTION_FORM_CODE,
  REFERRAL_FORM_CODE,
  STORAGE_KEYS,
  SURGERY_CERT_FORM_CODE,
  TEMPLATE_CASES,
} from "./constants.js";
import { resolveHisSharedWorkflowScope } from "./url-parser.js";

const VALID_STAGE_SET = new Set(Object.values(PREOP_STAGES));
const VALID_P205_L2_STATUS_SET = new Set(Object.values(P205_L2_ITEM_STATUSES));
const VALID_DIRECTOR_L2_STATUS_SET = new Set(Object.values(DIRECTOR_L2_ITEM_STATUSES));
const DIRECTOR_FORM_ORDER = Object.freeze([
  DISCHARGE_CERT_FORM_CODE,
  SURGERY_CERT_FORM_CODE,
]);
const DIRECTOR_FORM_LABELS = Object.freeze({
  [DISCHARGE_CERT_FORM_CODE]: "Giấy ra viện",
  [SURGERY_CERT_FORM_CODE]: "Giấy chứng nhận PT",
});
const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const STRICT_DATE_KEY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const INTEGER_STRING_REGEX = /^-?\d+$/;
const REFERRAL_MODE_ALIASES = new Set([
  DISCHARGE_MODES.CHUYEN_TUYEN,
  "chuyển tuyến",
  "chuyen-tuyen",
  "referral",
]);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeOptionalText(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed !== "" ? trimmed : null;
}

function normalizeRequiredIdString(value, fieldName) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === "string" && value.trim() !== "") {
    return value.trim();
  }
  throw new Error(`${fieldName} is required.`);
}

function normalizeWebOrigin(webOrigin) {
  if (typeof webOrigin !== "string") {
    return HIS_WEB_ORIGIN;
  }
  const trimmed = webOrigin.trim().replace(/\/+$/, "");
  return trimmed || HIS_WEB_ORIGIN;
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

/**
 * Normalizes a diagnosis string to a single clean line by collapsing internal
 * newlines and redundant whitespace.
 *
 * @param {unknown} rawDiagnosis
 * @returns {string}
 */
export function normalizeDiagnosis(rawDiagnosis) {
  if (typeof rawDiagnosis !== "string") {
    return "";
  }
  return rawDiagnosis.replace(/[\s\u00a0]+/g, " ").trim();
}

/**
 * Normalizes a raw patient address string by collapsing whitespace and NBSP runs
 * into single ASCII spaces and trimming leading/trailing whitespace.
 *
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeAddressText(raw) {
  if (typeof raw !== "string") {
    return "";
  }
  return raw.replace(/[\s\u00a0]+/g, " ").trim();
}

/**
 * Builds the verbatim plain-text 2025 pre-merger 63-province address lookup prompt
 * without HTML escaping or character stripping. Returns `""` when normalized address is empty.
 *
 * @param {unknown} rawAddress
 * @returns {string}
 */
export function buildPatientAddressLookupPrompt(rawAddress) {
  const normalized = normalizeAddressText(rawAddress);
  if (!normalized) {
    return "";
  }
  return `${PATIENT_ADDRESS_LOOKUP_PROMPT_PREFIX}${normalized}`;
}

/**
 * Resolves the mount slot for the single-instance `#muc-a-section` card.
 * Returns `null` on clinic consultation routes.
 *
 * @param {{ activeTab?: unknown, isClinicRoute?: boolean }} [params]
 * @returns {"discharge" | "consultation" | null}
 */
export function resolveMucAMountTarget({ activeTab, isClinicRoute = false } = {}) {
  if (isClinicRoute === true) {
    return null;
  }
  return normalizeWidgetTab(activeTab) === "consultation"
    ? MUC_A_MOUNT_SLOTS.CONSULTATION
    : MUC_A_MOUNT_SLOTS.DISCHARGE;
}

/**
 * Normalizes template case selection to `"lung"` or `"co"`, defaulting to `"lung"`.
 *
 * @param {unknown} rawTemplateCase
 * @returns {"lung" | "co"}
 */
export function normalizeTemplateCase(rawTemplateCase) {
  if (typeof rawTemplateCase !== "string") {
    return DEFAULT_DISCHARGE_SETTINGS.templateCase;
  }
  const normalized = rawTemplateCase.trim().toLowerCase();
  if (normalized === TEMPLATE_CASES.CO || normalized === "cổ" || normalized === "đỡ đau cổ") {
    return TEMPLATE_CASES.CO;
  }
  if (normalized === TEMPLATE_CASES.LUNG || normalized === "lưng" || normalized === "đỡ đau lưng") {
    return TEMPLATE_CASES.LUNG;
  }
  return DEFAULT_DISCHARGE_SETTINGS.templateCase;
}

/**
 * Normalizes discharge mode selection to `"ra_vien"` (default) or `"chuyen_tuyen"`.
 *
 * @param {unknown} rawMode
 * @returns {"ra_vien" | "chuyen_tuyen"}
 */
export function normalizeDischargeMode(rawMode) {
  if (typeof rawMode !== "string") {
    return DISCHARGE_MODES.RA_VIEN;
  }
  const normalized = rawMode.trim().toLowerCase();
  return REFERRAL_MODE_ALIASES.has(normalized)
    ? DISCHARGE_MODES.CHUYEN_TUYEN
    : DISCHARGE_MODES.RA_VIEN;
}

/**
 * Formats the doctor display label (`"{code} - {name}"` when both exist).
 *
 * @param {unknown} doctorCode
 * @param {unknown} doctorName
 * @returns {string}
 */
export function formatDoctorDisplay(doctorCode, doctorName) {
  const code = typeof doctorCode === "string" ? doctorCode.trim() : "";
  const name = typeof doctorName === "string" ? doctorName.trim() : "";
  if (code && name) {
    return `${code} - ${name}`;
  }
  return code || name;
}

/**
 * Builds an HIS web Editor URL (`/editor/bao-cao/{maBaoCao}/{patientId}?...`) for a form spec.
 *
 * @param {{
 *   patientId: string | number,
 *   formMeta?: object | null,
 *   webOrigin?: string,
 *   defaultReportCode: string,
 *   defaultFormCode: string,
 *   defaultReportId: number,
 *   baoCaoIdFirst?: boolean
 * }} params
 * @returns {string}
 */
export function buildBaoCaoEditorUrl({
  patientId,
  formMeta = null,
  webOrigin = HIS_WEB_ORIGIN,
  defaultReportCode,
  defaultFormCode,
  defaultReportId,
  baoCaoIdFirst = false,
}) {
  const normalizedPatientId = normalizeRequiredIdString(patientId, "patientId");
  const resolvedOrigin = normalizeWebOrigin(webOrigin);
  const maBaoCao = normalizeOptionalText(formMeta?.maBaoCao) ?? defaultReportCode;
  const maPhieu = normalizeOptionalText(formMeta?.maPhieu) ?? defaultFormCode;
  const baoCaoId = String(formMeta?.baoCaoId ?? defaultReportId);
  const kySo = String(formMeta?.kySo ?? COVER_SHEET_EDITOR_QUERY_DEFAULTS.kySo);
  const khongIn = String(formMeta?.khongIn ?? COVER_SHEET_EDITOR_QUERY_DEFAULTS.khongIn);

  const entries = baoCaoIdFirst
    ? {
      baoCaoId,
      maManHinh: COVER_SHEET_EDITOR_QUERY_DEFAULTS.maManHinh,
      maViTri: COVER_SHEET_EDITOR_QUERY_DEFAULTS.maViTri,
      chiDinhTuLoaiDichVu: COVER_SHEET_EDITOR_QUERY_DEFAULTS.chiDinhTuLoaiDichVu,
      kySo,
      maPhieuKy: maPhieu,
      nbDotDieuTriId: normalizedPatientId,
      khongIn,
    }
    : {
      maManHinh: COVER_SHEET_EDITOR_QUERY_DEFAULTS.maManHinh,
      maViTri: COVER_SHEET_EDITOR_QUERY_DEFAULTS.maViTri,
      chiDinhTuLoaiDichVu: COVER_SHEET_EDITOR_QUERY_DEFAULTS.chiDinhTuLoaiDichVu,
      kySo,
      maPhieuKy: maPhieu,
      nbDotDieuTriId: normalizedPatientId,
      baoCaoId,
      khongIn,
    };

  const query = new URLSearchParams(entries);
  return `${resolvedOrigin}/editor/bao-cao/${encodeURIComponent(maBaoCao)}/${encodeURIComponent(normalizedPatientId)}?${query.toString()}`;
}

/**
 * Builds the exact HIS web Editor URL for Mục A (`P123` / `EMR_BA012` / `baoCaoId: 463`).
 *
 * @param {string | number} patientId
 * @param {object | null} [formMeta]
 * @param {string} [webOrigin]
 * @returns {string}
 */
export function buildMucAEditorUrl(patientId, formMeta = null, webOrigin = HIS_WEB_ORIGIN) {
  return buildBaoCaoEditorUrl({
    patientId,
    formMeta,
    webOrigin,
    defaultReportCode: MUC_A_REPORT_CODE,
    defaultFormCode: MUC_A_FORM_CODE,
    defaultReportId: MUC_A_REPORT_ID,
    baoCaoIdFirst: false,
  });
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

const FOUR_FORM_LEGEND_ORDER = Object.freeze([
  DISCHARGE_CERT_FORM_CODE,
  SURGERY_CERT_FORM_CODE,
  APPOINTMENT_FORM_CODE,
  PRESCRIPTION_FORM_CODE,
  REFERRAL_FORM_CODE,
]);

const FOUR_FORM_LEGEND_NOTES = Object.freeze({
  [PRESCRIPTION_FORM_CODE]: "Chế độ Ra viện",
  [REFERRAL_FORM_CODE]: "Chế độ Chuyển tuyến",
});

const FOUR_FORM_SPECS_BY_CODE = new Map(
  ALL_FOUR_FORM_SPECS.map((spec) => [spec.formCode, spec])
);

const FOUR_FORM_LEGEND_ENTRIES = Object.freeze(
  FOUR_FORM_LEGEND_ORDER.map((code) => {
    const spec = FOUR_FORM_SPECS_BY_CODE.get(code);
    return Object.freeze({
      code,
      label: spec?.label ?? code,
      note: FOUR_FORM_LEGEND_NOTES[code] ?? "",
    });
  })
);

/**
 * Returns the frozen 5-item Tab-1 form legend entries in display order
 * (`P036`, `P060`, `P1324`, `P025`, `P054`), derived from `ALL_FOUR_FORM_SPECS`.
 *
 * @returns {readonly { code: string, label: string, note: string }[]}
 */
export function getFourFormLegendEntries() {
  return FOUR_FORM_LEGEND_ENTRIES;
}

function formatFormSubBadgeTooltip(spec, badgeText) {
  const prefix = `${spec.formCode}: `;
  const statusText =
    typeof badgeText === "string" && badgeText.startsWith(prefix)
      ? badgeText.slice(prefix.length)
      : String(badgeText ?? "");
  return `${spec.formCode} — ${spec.label}: ${statusText}`;
}

function resolveFormSubBadge(spec, { isChecked, normalizedFailedForm, form }) {
  const code = spec.formCode;

  if (!isChecked) {
    return { text: `${code}: Chưa kiểm tra`, tone: "badge-muted" };
  }
  if (normalizedFailedForm === code) {
    return { text: `${code}: Lỗi`, tone: "badge-error" };
  }
  if (!form?.exists) {
    if (spec.key === REFERRAL_FORM_CODE) {
      return { text: "P054: Chưa tạo", tone: "badge-warn" };
    }
    if (spec.key === PRESCRIPTION_FORM_CODE) {
      return { text: "P025: Chưa có đơn", tone: "badge-warn" };
    }
    return { text: `${code}: Không có`, tone: "badge-muted" };
  }
  if (spec.multiItem && Number(form.totalCount) > 1) {
    const totalCount = Number(form.totalCount);
    const signedCount = Number(form.signedCount) || 0;
    return {
      text: `${code}: ${signedCount}/${totalCount} đã ký`,
      tone: signedCount === totalCount ? "badge-ok" : "badge-warn",
    };
  }
  return form.signed
    ? { text: `${code}: Đã ký`, tone: "badge-ok" }
    : { text: `${code}: Chưa ký`, tone: "badge-warn" };
}

/**
 * Computes pure display state for the Tab 1 4-form section (Popup),
 * dynamically adapting title, sub-badges (with hover tooltips), header badge, and action button
 * to `"ra_vien"` (`P036, P060, P1324, P025`) or `"chuyen_tuyen"` (`P036, P060, P1324, P054`).
 *
 * @param {{
 *   dischargeMode?: unknown,
 *   checked?: boolean,
 *   busy?: boolean,
 *   allFourSigned?: boolean,
 *   forms?: Record<string, { exists?: boolean, signed?: boolean, totalCount?: number, signedCount?: number }> | null,
 *   failedForm?: string | null,
 *   statusType?: string | null,
 *   hasExistingReferral?: boolean | null
 * }} [state]
 */
export function computeFourFormsDisplay(state = {}) {
  const {
    checked = false,
    busy = false,
    forms = null,
    failedForm = null,
  } = state ?? {};

  const dischargeMode = normalizeDischargeMode(
    state?.dischargeMode ?? DISCHARGE_MODES.CHUYEN_TUYEN
  );
  const activeSpecs = FOUR_FORM_SPECS_BY_MODE[dischargeMode] ?? DISCHARGE_FOUR_FORM_SPECS;
  const isRaVien = dischargeMode === DISCHARGE_MODES.RA_VIEN;
  const fourthFormCode = isRaVien ? PRESCRIPTION_FORM_CODE : REFERRAL_FORM_CODE;
  const titleText = isRaVien ? "4 tờ Ra viện" : "4 tờ Chuyển tuyến";

  const isChecked = Boolean(checked);
  const isBusy = Boolean(busy);
  const normalizedFailedForm = normalizeOptionalText(failedForm);

  let signedFormsCount = 0;
  let allFourSigned = isChecked;
  for (const spec of activeSpecs) {
    const form = forms?.[spec.key];
    const isFormSigned = Boolean(form?.exists === true && form?.signed === true);
    if (isFormSigned) {
      signedFormsCount += 1;
    } else {
      allFourSigned = false;
    }
  }

  let headerBadgeText = "Chưa kiểm tra";
  let headerBadgeTone = "badge-muted";
  if (isChecked) {
    if (allFourSigned) {
      headerBadgeText = "Đủ 4/4";
      headerBadgeTone = "badge-ok";
    } else if (normalizedFailedForm) {
      headerBadgeText = `Lỗi ở ${normalizedFailedForm}`;
      headerBadgeTone = "badge-error";
    } else if (!isRaVien && !forms?.[REFERRAL_FORM_CODE]?.exists) {
      headerBadgeText = "Thiếu P054";
      headerBadgeTone = "badge-warn";
    } else if (isRaVien && !forms?.[PRESCRIPTION_FORM_CODE]?.exists) {
      headerBadgeText = "Thiếu P025";
      headerBadgeTone = "badge-warn";
    } else {
      headerBadgeText = `${signedFormsCount}/4 đã ký`;
      headerBadgeTone = "badge-warn";
    }
  }

  const subBadges = {};
  for (const spec of activeSpecs) {
    const form = forms?.[spec.key] ?? null;
    const badge = resolveFormSubBadge(spec, { isChecked, normalizedFailedForm, form });
    subBadges[spec.key] = {
      ...badge,
      tooltip: formatFormSubBadgeTooltip(spec, badge.text),
    };
  }

  const idleButtonText = isRaVien ? "Gán kí 4 tờ ra viện" : "Gán kí 4 tờ chuyển tuyến";
  const buttonText = isBusy
    ? "Đang gán kí 4 tờ..."
    : allFourSigned
      ? "Đã gán ký"
      : idleButtonText;

  const buttonDisabledReason = isBusy ? "busy" : allFourSigned ? "all_signed" : null;

  return {
    mode: dischargeMode,
    titleText,
    fourthFormCode,
    allFourSigned,
    signedFormsCount,
    headerBadgeText,
    headerBadgeTone,
    subBadges,
    buttonText,
    buttonDisabledReason,
  };
}

/**
 * Formats an allowed HIS web origin into a compact host label (`his.vduh.org` or `10.212.1.100`).
 *
 * @param {string | null | undefined} webOrigin
 * @returns {string}
 */
export function formatOriginHostLabel(webOrigin) {
  if (typeof webOrigin !== "string" || webOrigin.trim() === "") {
    return "";
  }
  try {
    return new URL(webOrigin.trim()).hostname || "";
  } catch {
    return "";
  }
}

/**
 * Normalizes tab names to `"discharge"` or `"consultation"`.
 *
 * @param {unknown} tabName
 * @returns {"discharge" | "consultation"}
 */
export function normalizeWidgetTab(tabName) {
  return tabName === "consultation" ? "consultation" : "discharge";
}

/**
 * Wires WAI-ARIA Tabs Pattern (`role="tablist"`, `role="tab"`, `role="tabpanel"`)
 * with roving `tabindex`, `aria-selected`, and `ArrowLeft`/`ArrowRight`/`Home`/`End` navigation.
 *
 * @param {{
 *   tabList?: Element | null,
 *   tabs: Array<{ name: string, tabEl: Element | null, panelEl: Element | null }>,
 *   initialTab?: string,
 *   onSelect?: (tabName: string, meta: { userInitiated: boolean, changed: boolean }) => void
 * }} config
 */
export function setupAriaTabs({
  tabList = null,
  tabs = [],
  initialTab = "discharge",
  onSelect = () => { },
} = {}) {
  const validTabs = tabs.filter((entry) => entry && entry.tabEl && entry.panelEl);
  if (validTabs.length === 0) {
    return {
      activate: () => { },
      getActiveTab: () => initialTab,
    };
  }

  let currentName = validTabs[0].name;
  const handledKeyEvents = new WeakSet();

  function applyState(targetName, { moveFocus = false, userInitiated = false } = {}) {
    const target = validTabs.find((entry) => entry.name === targetName) ?? validTabs[0];
    const changed = target.name !== currentName;
    currentName = target.name;

    for (const entry of validTabs) {
      const isActive = entry.name === target.name;
      entry.tabEl.setAttribute?.("aria-selected", isActive ? "true" : "false");
      entry.tabEl.setAttribute?.("tabindex", isActive ? "0" : "-1");
      entry.tabEl.className = isActive ? "tab-btn tab-btn-active" : "tab-btn";
      entry.panelEl.hidden = !isActive;
    }

    if (moveFocus) {
      target.tabEl.focus?.();
    }

    onSelect(target.name, { userInitiated, changed });
  }

  function handleTabKeydown(idx, event) {
    if (!event || typeof event.key !== "string") {
      return;
    }
    if (typeof event === "object" && handledKeyEvents.has(event)) {
      return;
    }

    let nextIdx = -1;
    if (event.key === "ArrowRight") {
      nextIdx = (idx + 1) % validTabs.length;
    } else if (event.key === "ArrowLeft") {
      nextIdx = (idx - 1 + validTabs.length) % validTabs.length;
    } else if (event.key === "Home") {
      nextIdx = 0;
    } else if (event.key === "End") {
      nextIdx = validTabs.length - 1;
    } else {
      return;
    }

    if (typeof event === "object") {
      handledKeyEvents.add(event);
    }
    event.preventDefault?.();
    applyState(validTabs[nextIdx].name, { moveFocus: true, userInitiated: true });
  }

  validTabs.forEach((entry, idx) => {
    entry.tabEl.addEventListener?.("click", () => {
      applyState(entry.name, { moveFocus: false, userInitiated: true });
    });
    entry.tabEl.addEventListener?.("keydown", (event) => {
      handleTabKeydown(idx, event);
    });
  });

  if (tabList) {
    tabList.addEventListener?.("keydown", (event) => {
      const targetIdx = validTabs.findIndex((entry) => entry.tabEl === event?.target);
      if (targetIdx >= 0) {
        handleTabKeydown(targetIdx, event);
      }
    });
  }

  applyState(initialTab, { moveFocus: false, userInitiated: false });

  return {
    activate: (tabName, options = {}) => applyState(tabName, options),
    getActiveTab: () => currentName,
  };
}

function formatDirectorDisplayLabel(directorCode, directorName) {
  const code = normalizeOptionalText(directorCode);
  const name = normalizeOptionalText(directorName);
  if (code && name) {
    return `${code} - ${name}`;
  }
  return name ?? code ?? null;
}

function toNonNegativeInt(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.trunc(num) : 0;
}

/**
 * Computes Option 4A badge/button UI descriptors for combined 2-level Cover Sheet (`P478`) + Mục B (`P116`).
 *
 * @param {object} [state]
 */
export function computeCoverSheetDisplay(state = {}) {
  const source = isPlainObject(state) ? state : {};
  const checked = Boolean(source.checked);
  const busy = Boolean(source.busy);
  const partial = Boolean(source.partial);
  const hasMucB = Boolean(source.mucB?.exists);
  const mucBSigned = Boolean(source.mucB?.signed);

  const coverSheet = isPlainObject(source.coverSheet) ? source.coverSheet : null;
  const hasExplicitTwoLevel =
    coverSheet?.requiredLevels !== undefined ||
    coverSheet?.level1Signed !== undefined ||
    coverSheet?.level2Signed !== undefined ||
    coverSheet?.level2Skipped !== undefined ||
    source.requiredLevels !== undefined ||
    source.level1Signed !== undefined ||
    source.level2Signed !== undefined;

  const rawRequiredLevels = coverSheet?.requiredLevels ?? source.requiredLevels;
  const isSingleLevel = rawRequiredLevels === 1 || coverSheet?.level2Skipped === true;
  const requiredLevels = isSingleLevel ? 1 : hasExplicitTwoLevel ? 2 : 1;

  const level1Signed = Boolean(
    coverSheet?.level1Signed ?? source.level1Signed ?? (coverSheet?.signed ?? source.signed)
  );
  const level2Signed = Boolean(coverSheet?.level2Signed ?? source.level2Signed);

  const explicitSigned =
    typeof coverSheet?.signed === "boolean"
      ? coverSheet.signed
      : typeof source.signed === "boolean" && !hasExplicitTwoLevel
        ? source.signed
        : undefined;
  const p478Signed =
    explicitSigned !== undefined
      ? explicitSigned
      : hasExplicitTwoLevel
        ? Boolean(level1Signed && (requiredLevels < 2 || level2Signed))
        : false;
  const p478NeedsLevel2 = Boolean(
    hasExplicitTwoLevel && requiredLevels >= 2 && level1Signed && !level2Signed && !p478Signed
  );

  const allSigned =
    partial || p478NeedsLevel2
      ? false
      : source.allSigned !== undefined
        ? Boolean(source.allSigned)
        : hasMucB
          ? Boolean(p478Signed && mucBSigned)
          : p478Signed;

  let badgeText = "Chưa kiểm tra";
  let badgeTone = "badge-muted";
  if (p478NeedsLevel2) {
    badgeText = hasMucB && !mucBSigned ? "Thiếu P478 cấp 2 & Mục B" : "Thiếu P478 cấp 2";
    badgeTone = "badge-warn";
  } else if (partial || (checked && hasMucB && p478Signed !== mucBSigned)) {
    badgeText = p478Signed && !mucBSigned ? "Thiếu Mục B (P116)" : "Thiếu P478";
    badgeTone = "badge-warn";
  } else if (allSigned) {
    badgeText = "Đã gán ký";
    badgeTone = "badge-ok";
  } else if (checked) {
    badgeText = "Chưa gán ký";
    badgeTone = "badge-warn";
  }

  let p478Badge;
  if (p478Signed) {
    p478Badge = {
      text: hasExplicitTwoLevel && requiredLevels >= 2 ? "P478: Đã ký (2/2)" : "P478: Đã ký",
      tone: "badge-ok",
    };
  } else if (p478NeedsLevel2) {
    p478Badge = { text: "P478: 1/2 cấp", tone: "badge-warn" };
  } else if (checked) {
    p478Badge = { text: "P478: Chưa ký", tone: "badge-warn" };
  } else {
    p478Badge = { text: "P478: Chưa kiểm tra", tone: "badge-muted" };
  }

  let mucBBadge;
  if (mucBSigned) {
    mucBBadge = { text: "Mục B (P116): Đã ký", tone: "badge-ok" };
  } else if (checked && !hasMucB) {
    mucBBadge = { text: "Mục B (P116): Không có", tone: "badge-muted" };
  } else if (checked) {
    mucBBadge = { text: "Mục B (P116): Chưa ký", tone: "badge-warn" };
  } else {
    mucBBadge = { text: "Mục B (P116): Chưa kiểm tra", tone: "badge-muted" };
  }

  const buttonText = busy
    ? "Đang gán ký P478 & P116..."
    : allSigned
      ? "Đã gán ký"
      : "Gán ký Tờ bìa BA + Mục B";

  const level1Name =
    normalizeOptionalText(coverSheet?.level1SignerName) ??
    (level1Signed ? normalizeOptionalText(coverSheet?.signerName ?? source.signerName) : null) ??
    normalizeOptionalText(source.currentSigner?.displayLabel) ??
    normalizeOptionalText(source.currentSigner?.fullName) ??
    normalizeOptionalText(source.currentSigner?.userName) ??
    "Chưa xác định";
  const directorPreview = formatDirectorDisplayLabel(source.directorCode, source.directorName);
  const level2Name =
    normalizeOptionalText(coverSheet?.level2SignerName) ?? directorPreview ?? "Chưa cấu hình";
  const showTwoLevelSigner = !isSingleLevel && (hasExplicitTwoLevel || directorPreview !== null);
  const signerSummaryText = showTwoLevelSigner
    ? `Cấp 1: ${level1Name} · Cấp 2: ${level2Name}`
    : level1Name;

  return {
    allSigned,
    badgeText,
    badgeTone,
    p478Badge,
    mucBBadge,
    buttonText,
    level1Signed,
    level2Signed,
    requiredLevels,
    signerSummaryText,
  };
}

/**
 * Computes pure display state for the `Gán kí thủ trưởng` (`P036`, `P060` Level 2) controls
 * inside the Tab 1 `4 tờ` section.
 *
 * @param {{
 *   checked?: boolean,
 *   busy?: boolean,
 *   directorTwoForms?: {
 *     existingCount?: number,
 *     assignedCount?: number,
 *     readyCount?: number,
 *     blockedCount?: number,
 *     allAssigned?: boolean
 *   } | null,
 *   directorCode?: string | null,
 *   directorName?: string | null
 * }} [state]
 * @returns {{
 *   statusText: string,
 *   statusTone: string,
 *   buttonText: string,
 *   allAssigned: boolean,
 *   disabled: boolean,
 *   existingCount: number,
 *   assignedCount: number,
 *   readyCount: number,
 *   blockedCount: number
 * }}
 */
export function computeDirectorTwoFormsDisplay(state = {}) {
  const source = isPlainObject(state) ? state : {};
  const isChecked = Boolean(source.checked);
  const isBusy = Boolean(source.busy);
  const directorTwoForms = isPlainObject(source.directorTwoForms)
    ? source.directorTwoForms
    : null;

  const existingCount = toNonNegativeInt(directorTwoForms?.existingCount);
  const assignedCount = toNonNegativeInt(directorTwoForms?.assignedCount);
  const readyCount = toNonNegativeInt(directorTwoForms?.readyCount);
  const blockedCount = toNonNegativeInt(directorTwoForms?.blockedCount);

  const allAssigned = Boolean(
    isChecked &&
    (directorTwoForms?.allAssigned === true ||
      (existingCount > 0 && assignedCount >= existingCount))
  );

  const buttonText = isBusy
    ? "Đang gán kí thủ trưởng..."
    : allAssigned
      ? "Đã gán kí thủ trưởng"
      : "Gán kí thủ trưởng";

  let statusText;
  let statusTone;
  let disabled;

  if (!isChecked) {
    statusText = "Thủ trưởng (P036, P060): Chưa kiểm tra";
    statusTone = "badge-muted";
    disabled = true;
  } else if (existingCount === 0) {
    statusText = "Thủ trưởng (P036, P060): Chưa có phiếu";
    statusTone = "badge-muted";
    disabled = true;
  } else if (allAssigned) {
    statusText = `Thủ trưởng (P036, P060): Đã gán (${assignedCount}/${existingCount})`;
    statusTone = "badge-ok";
    disabled = true;
  } else {
    statusText =
      blockedCount > 0
        ? `Thủ trưởng (P036, P060): ${assignedCount}/${existingCount} đã gán (${blockedCount} chờ ký số C1)`
        : `Thủ trưởng (P036, P060): ${assignedCount}/${existingCount} đã gán`;
    statusTone = "badge-warn";
    disabled = isBusy || (readyCount === 0 && blockedCount === 0);
  }

  const inlineButtonText = isBusy
    ? "Đang gán..."
    : allAssigned
      ? "Đã gán"
      : "Gán ngay";
  const canEnqueue = Boolean(isChecked && existingCount > 0 && !allAssigned);
  const directorSignerLabel =
    formatDirectorDisplayLabel(source.directorCode, source.directorName) ?? "Chưa cấu hình";

  return {
    statusText,
    statusTone,
    buttonText,
    allAssigned,
    disabled,
    existingCount,
    assignedCount,
    readyCount,
    blockedCount,
    inlineButtonText,
    canEnqueue,
    directorSignerLabel,
  };
}

/**
 * Extracts the leading reason clause before the first `,`, `;`, `.`, `\r`, or `\n` delimiter.
 *
 * @param {unknown} ngoaiKhoaText
 * @returns {string}
 */
export function extractReasonFromNgoaiKhoa(ngoaiKhoaText) {
  if (typeof ngoaiKhoaText !== "string") {
    return "";
  }
  const trimmed = ngoaiKhoaText.trim();
  if (!trimmed) {
    return "";
  }
  const match = /[,;.\r\n]/.exec(trimmed);
  return (match ? trimmed.slice(0, match.index) : trimmed).trim();
}

/**
 * Formats generated physiological vitals into a compact inline summary string.
 *
 * @param {unknown} vitals
 * @returns {string}
 */
export function formatMucAVitalsSummary(vitals) {
  if (!isPlainObject(vitals)) {
    return "";
  }
  return `M ${vitals.mach} · ${vitals.nhietDo}°C · HA ${vitals.huyetApTamThu}/${vitals.huyetApTamTruong} · NT ${vitals.nhipTho}`;
}

function normalizeDraftPatientKey(patientId) {
  if (typeof patientId === "number") {
    return Number.isSafeInteger(patientId) && patientId > 0 ? String(patientId) : null;
  }
  if (typeof patientId === "string") {
    const trimmed = patientId.trim();
    if (!trimmed || UNSAFE_OBJECT_KEYS.has(trimmed)) {
      return null;
    }
    return trimmed;
  }
  return null;
}

function sanitizeMucADraftEntry(entry) {
  if (!isPlainObject(entry)) {
    return null;
  }
  const ngoaiKhoa = typeof entry.ngoaiKhoa === "string" ? entry.ngoaiKhoa : "";
  const lyDoOverride =
    typeof entry.lyDoOverride === "string" && entry.lyDoOverride.trim() !== ""
      ? entry.lyDoOverride
      : null;
  if (ngoaiKhoa.trim() === "" && lyDoOverride === null) {
    return null;
  }
  const updatedAt =
    typeof entry.updatedAt === "number" &&
      Number.isFinite(entry.updatedAt) &&
      entry.updatedAt >= 0
      ? entry.updatedAt
      : 0;
  return {
    ngoaiKhoa,
    lyDoOverride,
    updatedAt,
  };
}

/**
 * Sanitizes a raw Mục A draft map read from storage, filtering unsafe keys and invalid entries.
 *
 * @param {unknown} rawMap
 * @returns {Record<string, { ngoaiKhoa: string, lyDoOverride: string | null, updatedAt: number }>}
 */
export function sanitizeMucADraftMap(rawMap) {
  if (!isPlainObject(rawMap)) {
    return {};
  }
  const out = {};
  for (const rawKey of Object.keys(rawMap)) {
    if (UNSAFE_OBJECT_KEYS.has(rawKey)) {
      continue;
    }
    const key = normalizeDraftPatientKey(rawKey);
    if (!key) {
      continue;
    }
    const sanitized = sanitizeMucADraftEntry(rawMap[rawKey]);
    if (sanitized) {
      out[key] = sanitized;
    }
  }
  return out;
}

/**
 * Retrieves a sanitized Mục A draft entry for `patientId` from a draft map, or `null`.
 *
 * @param {unknown} rawMap
 * @param {string | number} patientId
 * @returns {{ ngoaiKhoa: string, lyDoOverride: string | null, updatedAt: number } | null}
 */
export function getMucADraftFromMap(rawMap, patientId) {
  const key = normalizeDraftPatientKey(patientId);
  if (!key || !isPlainObject(rawMap) || !Object.hasOwn(rawMap, key)) {
    return null;
  }
  return sanitizeMucADraftEntry(rawMap[key]);
}

/**
 * Immutably upserts a Mục A draft for `patientId` (removing blank entries) and enforces LRU eviction.
 *
 * @param {unknown} rawMap
 * @param {string | number} patientId
 * @param {{ ngoaiKhoa?: unknown, lyDoOverride?: unknown }} [draft]
 * @param {number} [nowMs]
 * @param {number} [maxEntries]
 * @returns {Record<string, { ngoaiKhoa: string, lyDoOverride: string | null, updatedAt: number }>}
 */
export function upsertMucADraftMap(
  rawMap,
  patientId,
  draft = {},
  nowMs = Date.now(),
  maxEntries = MUC_A_DRAFT_MAX_ENTRIES
) {
  const next = sanitizeMucADraftMap(rawMap);
  const key = normalizeDraftPatientKey(patientId);
  if (!key) {
    return next;
  }

  const resolvedNow =
    typeof nowMs === "number" && Number.isFinite(nowMs) && nowMs >= 0 ? nowMs : Date.now();
  const candidate = sanitizeMucADraftEntry({
    ngoaiKhoa: draft?.ngoaiKhoa,
    lyDoOverride: draft?.lyDoOverride,
    updatedAt: resolvedNow,
  });

  if (!candidate) {
    delete next[key];
    return next;
  }

  next[key] = candidate;

  const limit =
    Number.isInteger(maxEntries) && maxEntries > 0 ? maxEntries : MUC_A_DRAFT_MAX_ENTRIES;
  const keys = Object.keys(next);
  if (keys.length > limit) {
    keys.sort((a, b) => {
      if (next[a].updatedAt !== next[b].updatedAt) {
        return next[a].updatedAt - next[b].updatedAt;
      }
      if (a === key) {
        return 1;
      }
      if (b === key) {
        return -1;
      }
      return 0;
    });
    const removeCount = keys.length - limit;
    for (let i = 0; i < removeCount; i += 1) {
      delete next[keys[i]];
    }
  }

  return next;
}

/**
 * Immutably removes a Mục A draft for `patientId` from a draft map.
 *
 * @param {unknown} rawMap
 * @param {string | number} patientId
 * @returns {Record<string, { ngoaiKhoa: string, lyDoOverride: string | null, updatedAt: number }>}
 */
export function removeMucADraftFromMap(rawMap, patientId) {
  const next = sanitizeMucADraftMap(rawMap);
  const key = normalizeDraftPatientKey(patientId);
  if (key) {
    delete next[key];
  }
  return next;
}

const MUC_A_SUBMIT_TEXT_BY_PHASE = Object.freeze({
  [MUC_A_PHASES.CHECKING]: "Đang kiểm tra...",
  [MUC_A_PHASES.SAVING]: "Đang lưu...",
  [MUC_A_PHASES.SIGNING]: "Đang gán ký...",
  [MUC_A_PHASES.VERIFYING]: "Đang xác nhận...",
});

/**
 * Computes UI descriptors for the Tab 2 `Mục A [HC]` (`P123`) card and compact auto-fill form.
 *
 * @param {object} [state]
 * @returns {{
 *   exists: boolean,
 *   signed: boolean,
 *   badgeText: string,
 *   badgeTone: string,
 *   subBadge: { text: string, tone: string },
 *   infoText: string,
 *   openButtonText: string,
 *   openButtonCompact: boolean,
 *   collapsed: boolean,
 *   compactCard: boolean,
 *   showForm: boolean,
 *   submitButtonText: string,
 *   reasonVisible: boolean,
 *   reasonOverridden: boolean,
 *   reasonCharCount: number,
 *   showReasonCounter: boolean,
 *   reasonOverLimit: boolean,
 *   canSubmit: boolean,
 *   showDraftIndicator: boolean,
 *   showClearButton: boolean
 * }}
 */
export function computeMucADisplay(state = {}) {
  const source = state && typeof state === "object" ? state : {};
  const mucA = source.mucA && typeof source.mucA === "object" ? source.mucA : source;
  const checked = Boolean(source.checked);
  const loading = Boolean(source.loading);
  const busy = Boolean(source.busy);
  const rawError = source.error ?? mucA.error ?? null;
  const errorText =
    rawError == null
      ? null
      : typeof rawError === "string"
        ? rawError.trim() || null
        : String(rawError).trim() || null;
  const exists = Boolean(mucA.exists);
  const signed = Boolean(mucA.signed);
  const rawSigner = mucA.signerName ?? source.signerName ?? null;
  const signerName =
    typeof rawSigner === "string" && rawSigner.trim() !== "" ? rawSigner.trim() : null;

  let badgeText;
  let badgeTone;
  let subBadge;
  let infoText;

  if (loading) {
    badgeText = "Đang kiểm tra...";
    badgeTone = "badge-muted";
    subBadge = { text: "Mục A [HC]: Đang kiểm tra...", tone: "badge-muted" };
    infoText = "Đang kiểm tra trạng thái Mục A [HC] (P123)...";
  } else if (!checked) {
    badgeText = "Chưa kiểm tra";
    badgeTone = "badge-muted";
    subBadge = { text: "Mục A [HC]: Chưa kiểm tra", tone: "badge-muted" };
    infoText = "Chưa kiểm tra Mục A [HC] (P123)";
  } else if (errorText && !exists) {
    badgeText = "Lỗi kiểm tra";
    badgeTone = "badge-warn";
    subBadge = { text: "Mục A [HC]: Lỗi kiểm tra", tone: "badge-warn" };
    infoText = errorText;
  } else if (!exists) {
    badgeText = "Không có";
    badgeTone = "badge-muted";
    subBadge = { text: "Mục A [HC]: Không có", tone: "badge-muted" };
    infoText = "Bệnh án không có Mục A Ngoại khoa (P123)";
  } else if (!signed) {
    badgeText = "Chưa ký";
    badgeTone = "badge-warn";
    subBadge = { text: "Mục A [HC]: Chưa ký", tone: "badge-warn" };
    infoText = "P123 · Chưa gán ký";
  } else {
    badgeText = "Đã ký";
    badgeTone = "badge-ok";
    subBadge = { text: "Mục A [HC]: Đã ký", tone: "badge-ok" };
    infoText = signerName ? `P123 · Đã ký — ${signerName}` : "P123 · Đã ký";
  }

  const trimmedNgoaiKhoa =
    typeof source.ngoaiKhoaText === "string" ? source.ngoaiKhoaText.trim() : "";
  const trimmedReason =
    source.reasonText !== undefined && source.reasonText !== null
      ? typeof source.reasonText === "string"
        ? source.reasonText.trim()
        : ""
      : extractReasonFromNgoaiKhoa(trimmedNgoaiKhoa);

  const openButtonCompact = Boolean(checked && exists && !signed);
  const reasonOverridden = Boolean(source.reasonOverridden);
  const reasonCharCount = trimmedReason.length;
  const reasonOverLimit = reasonCharCount > MUC_A_REASON_MAX_LENGTH;
  const submitButtonText =
    typeof source.phase === "string" && Object.hasOwn(MUC_A_SUBMIT_TEXT_BY_PHASE, source.phase)
      ? MUC_A_SUBMIT_TEXT_BY_PHASE[source.phase]
      : "Làm mục A";

  return {
    exists,
    signed,
    badgeText,
    badgeTone,
    subBadge,
    infoText,
    openButtonText: openButtonCompact ? "Mở ↗" : "Mở Mục A [HC]",
    openButtonCompact,
    collapsed: Boolean(signed),
    compactCard: Boolean(signed),
    showForm: Boolean(checked && exists && !signed),
    submitButtonText,
    reasonVisible: trimmedNgoaiKhoa.length > 0,
    reasonOverridden,
    reasonCharCount,
    showReasonCounter: reasonCharCount > MUC_A_REASON_WARN_THRESHOLD,
    reasonOverLimit,
    canSubmit: Boolean(
      checked &&
      exists &&
      !signed &&
      !busy &&
      !loading &&
      trimmedNgoaiKhoa.length > 0 &&
      reasonCharCount > 0 &&
      !reasonOverLimit
    ),
    showDraftIndicator: Boolean(source.hasDraft),
    showClearButton: trimmedNgoaiKhoa.length > 0 || reasonOverridden,
  };
}

/**
 * Computes UI descriptors for the always-visible inline `Trích biên bản hội chẩn (P205)` header & action.
 *
 * @param {object} [state]
 */
export function computeConsultationExtractDisplay(state = {}) {
  const source = isPlainObject(state) ? state : {};
  const busy = Boolean(source.busy);
  const loading = Boolean(source.loading);
  const compactBtnText = busy ? "Đang ký..." : "Gán ký";

  const activeConsult = isPlainObject(source.latestConsultation)
    ? source.latestConsultation
    : isPlainObject(source.targetConsultation)
      ? source.targetConsultation
      : null;
  const targetOrLatestId = parsePositiveIdString(
    source.latestConsultation?.id ?? source.targetConsultation?.id ?? source.consultationId
  );
  const level1DigitallySigned = Boolean(
    activeConsult?.level1DigitallySigned ?? source.level1DigitallySigned
  );
  const level2Signed = Boolean(activeConsult?.level2Signed ?? source.level2Signed);
  const rawChair = isPlainObject(activeConsult?.chair)
    ? activeConsult.chair
    : isPlainObject(source.chair)
      ? source.chair
      : null;
  const chairDisplay = rawChair
    ? formatDirectorDisplayLabel(rawChair.code ?? rawChair.ma, rawChair.name ?? rawChair.ten)
    : normalizeOptionalText(source.chairDisplay);
  const inQueue =
    typeof source.inQueue === "boolean"
      ? source.inQueue
      : Boolean(
        targetOrLatestId &&
        Array.isArray(source.queue) &&
        source.queue.some((item) => parsePositiveIdString(item?.consultationId) === targetOrLatestId)
      );
  const canEnqueueL2 = Boolean(
    !busy &&
    !loading &&
    source.hasConsultations === true &&
    source.hasUnsignedExtract === false &&
    !level2Signed &&
    targetOrLatestId
  );
  const l2Fields = {
    level1DigitallySigned,
    level2Signed,
    canEnqueueL2,
    inQueue,
    chairDisplay,
  };

  if (source.remembered === true) {
    const idPrefix = targetOrLatestId ? `Biên bản #${targetOrLatestId} · ` : "";
    const syncSuffix = loading ? " (đang kiểm tra lại trên HIS...)" : "";
    if (level2Signed) {
      const c2 = normalizeOptionalText(activeConsult?.level2SignerName ?? source.level2SignerName);
      return {
        showSignButton: true, canSign: false, busy,
        badgeText: "Đã ký C2 (đã nhớ)", badgeTone: "badge-ok",
        infoText: `${idPrefix}Đã ký Chủ tọa (C2)${c2 ? ` — ${c2}` : ""}${syncSuffix || " (đã nhớ từ phiên trước)"}`,
        buttonText: "Gán ký", buttonTitle: "Trích biên bản hội chẩn (P205) đã ký Chủ tọa (đã nhớ)",
        ...l2Fields,
      };
    }
    if (source.hasConsultations === true && source.hasUnsignedExtract === false) {
      const c1 = normalizeOptionalText(activeConsult?.signerName ?? source.signerName);
      return {
        showSignButton: true, canSign: false, busy,
        badgeText: level1DigitallySigned ? "Đã ký số C1 (đã nhớ)" : "Đã ký C1 (đã nhớ)",
        badgeTone: "badge-ok",
        infoText: `${idPrefix}${level1DigitallySigned ? "Đã ký số C1" : "Đã gán ký C1"} Trích BBHC (P205)${c1 ? ` — ${c1}` : ""}${syncSuffix || " (chờ ký C2)"}`,
        buttonText: "Gán ký", buttonTitle: "Trích biên bản hội chẩn (P205) đã gán ký C1 (đã nhớ)",
        ...l2Fields,
      };
    }
    if (!loading) {
      return {
        showSignButton: true, canSign: !busy, busy,
        badgeText: "Chưa gán ký (đã nhớ)", badgeTone: "badge-warn",
        infoText: targetOrLatestId
          ? `Biên bản #${targetOrLatestId} chưa gán ký Trích BBHC (P205) (đã nhớ)`
          : "Chưa gán ký Trích BBHC (P205) (đã nhớ)",
        buttonText: compactBtnText, buttonTitle: "Gán ký Trích biên bản hội chẩn (P205)",
        ...l2Fields,
      };
    }
  }

  if (loading) {
    return {
      showSignButton: true,
      canSign: false,
      busy,
      badgeText: "Đang kiểm tra...",
      badgeTone: "badge-muted",
      infoText: "Đang kiểm tra Biên bản hội chẩn...",
      buttonText: "Gán ký",
      buttonTitle: "Đang kiểm tra trạng thái Trích biên bản hội chẩn (P205)...",
      ...l2Fields,
    };
  }

  if (source.checked && source.hasConsultations === false) {
    return {
      showSignButton: true,
      canSign: false,
      busy,
      badgeText: "Chưa có BBHC",
      badgeTone: "badge-muted",
      infoText: "Chưa có Biên bản hội chẩn",
      buttonText: "Gán ký",
      buttonTitle: "Bệnh nhân chưa có Biên bản hội chẩn để gán ký (P205)",
      ...l2Fields,
    };
  }

  if (source.hasConsultations === true && source.hasUnsignedExtract === true) {
    const targetId = source.targetConsultation?.id;
    return {
      showSignButton: true,
      canSign: !busy,
      busy,
      badgeText: "Chưa gán ký",
      badgeTone: "badge-warn",
      infoText: targetId
        ? `Biên bản #${targetId} chưa gán ký Trích BBHC (P205)`
        : "Có Biên bản chưa gán ký Trích BBHC (P205)",
      buttonText: compactBtnText,
      buttonTitle: "Gán ký Trích biên bản hội chẩn (P205)",
      ...l2Fields,
    };
  }

  if (source.hasConsultations === true && source.hasUnsignedExtract === false) {
    const signer = source.latestConsultation?.signerName || source.signerName || null;
    return {
      showSignButton: true,
      canSign: false,
      busy,
      badgeText: "Đã gán ký",
      badgeTone: "badge-ok",
      infoText: signer
        ? `Đã gán ký Trích BBHC (P205) — ${signer}`
        : "Đã gán ký Trích BBHC (P205)",
      buttonText: "Gán ký",
      buttonTitle: "Trích biên bản hội chẩn (P205) đã được gán ký",
      ...l2Fields,
    };
  }

  if (source.checked && source.error) {
    return {
      showSignButton: true,
      canSign: !busy,
      busy,
      badgeText: "Lỗi kiểm tra",
      badgeTone: "badge-warn",
      infoText: "Không thể kiểm tra trạng thái Biên bản hội chẩn (P205).",
      buttonText: compactBtnText,
      buttonTitle: "Thử gán ký trực tiếp Trích biên bản hội chẩn (P205)",
      ...l2Fields,
    };
  }

  return {
    showSignButton: true,
    canSign: !busy,
    busy,
    badgeText: "Chưa kiểm tra",
    badgeTone: "badge-muted",
    infoText: "Chưa kiểm tra Biên bản hội chẩn (P205)",
    buttonText: compactBtnText,
    buttonTitle: "Gán ký trực tiếp Trích biên bản hội chẩn (P205) không cần kiểm tra trước",
    ...l2Fields,
  };
}

function normalizeWorkflowScopeForStorage(apiOrigin) {
  return resolveHisSharedWorkflowScope(apiOrigin) || HIS_SHARED_WORKFLOW_SCOPE;
}

function parsePositiveIdString(value) {
  const parsed = parsePositiveInt(value);
  return parsed !== null ? String(parsed) : null;
}

function resolveNowMs(nowMs) {
  return typeof nowMs === "number" && Number.isFinite(nowMs) && nowMs >= 0 ? nowMs : Date.now();
}

function parseFiniteTimestamp(value, fallback = null) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function parseOptionalFiniteNumber(value) {
  if (value === null || value === undefined || typeof value === "boolean" || value === "") {
    return null;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function readOwn(obj, key) {
  return Object.hasOwn(obj, key) ? obj[key] : undefined;
}

/**
 * Returns the workflow-scoped `chrome.storage.local` key for the P205 Level-2 queue.
 *
 * @param {string} [apiOrigin]
 * @returns {string}
 */
export function getP205L2QueueStorageKey(apiOrigin) {
  return `${STORAGE_KEYS.P205_L2_QUEUE_ORIGIN_PREFIX}${normalizeWorkflowScopeForStorage(apiOrigin)}`;
}

/**
 * Returns the workflow-scoped `chrome.storage.local` key for the P205 Level-2 batch snapshot.
 *
 * @param {string} [apiOrigin]
 * @returns {string}
 */
export function getP205L2BatchStateStorageKey(apiOrigin) {
  return `${STORAGE_KEYS.P205_L2_BATCH_ORIGIN_PREFIX}${normalizeWorkflowScopeForStorage(apiOrigin)}`;
}

/**
 * Returns the workflow-scoped `chrome.storage.local` key for the remembered P205 signed-status cache.
 *
 * @param {string} [apiOrigin]
 * @returns {string}
 */
export function getP205SignedCacheStorageKey(apiOrigin) {
  return `${STORAGE_KEYS.P205_SIGNED_CACHE}::${normalizeWorkflowScopeForStorage(apiOrigin)}`;
}

/**
 * Returns the 4 legacy per-origin `chrome.storage.local` keys for v1→v2 P205 queue/batch migration.
 *
 * @returns {string[]}
 */
export function getLegacyP205L2OriginStorageKeys() {
  const keys = [];
  for (const pair of HIS_ORIGIN_PAIRS) {
    keys.push(`${STORAGE_KEYS.P205_L2_QUEUE_ORIGIN_PREFIX}${pair.apiOrigin}`);
    keys.push(`${STORAGE_KEYS.P205_L2_BATCH_ORIGIN_PREFIX}${pair.apiOrigin}`);
  }
  return keys;
}

function sanitizeP205SignedCacheEntry(rawEntry, fallbackKeyId = null, now = Date.now()) {
  if (!isPlainObject(rawEntry)) {
    return null;
  }
  const consultationId =
    parsePositiveIdString(readOwn(rawEntry, "consultationId")) ??
    parsePositiveIdString(fallbackKeyId);
  if (!consultationId) {
    return null;
  }
  const updatedAt = parseFiniteTimestamp(readOwn(rawEntry, "updatedAt"), now);
  if (now - updatedAt > P205_SIGNED_CACHE_TTL_MS) {
    return null;
  }
  const level2Signed = Boolean(readOwn(rawEntry, "level2Signed"));
  const level1DigitallySigned = Boolean(readOwn(rawEntry, "level1DigitallySigned"));
  const level1Signed = Boolean(
    readOwn(rawEntry, "level1Signed") || level1DigitallySigned || level2Signed
  );

  return {
    consultationId,
    patientId: parsePositiveIdString(readOwn(rawEntry, "patientId")),
    level1Signed,
    level1DigitallySigned,
    level2Signed,
    level1TrangThai: parseOptionalFiniteNumber(readOwn(rawEntry, "level1TrangThai")),
    level2TrangThai: parseOptionalFiniteNumber(readOwn(rawEntry, "level2TrangThai")),
    signerName: level1Signed ? normalizeOptionalText(readOwn(rawEntry, "signerName")) : null,
    level2SignerName: level2Signed
      ? normalizeOptionalText(readOwn(rawEntry, "level2SignerName"))
      : null,
    chairCode: normalizeOptionalText(readOwn(rawEntry, "chairCode")),
    chairName: normalizeOptionalText(readOwn(rawEntry, "chairName")),
    updatedAt,
  };
}

function trimP205SignedCacheEntries(entries, maxEntries = P205_SIGNED_CACHE_MAX_ENTRIES) {
  const limit =
    Number.isInteger(maxEntries) && maxEntries > 0 ? maxEntries : P205_SIGNED_CACHE_MAX_ENTRIES;
  const sorted =
    entries.length > limit
      ? [...entries]
        .sort((a, b) => {
          if (b.updatedAt !== a.updatedAt) {
            return b.updatedAt - a.updatedAt;
          }
          return Number(b.consultationId) - Number(a.consultationId);
        })
        .slice(0, limit)
      : entries;

  const out = {};
  for (const entry of sorted) {
    if (!UNSAFE_OBJECT_KEYS.has(entry.consultationId)) {
      out[entry.consultationId] = entry;
    }
  }
  return out;
}

/**
 * Sanitizes a raw `hisP205SignedCache` dictionary, enforcing prototype-safety, 14-day TTL, and 200-entry cap.
 *
 * @param {unknown} rawCache
 * @param {number} [nowMs]
 * @param {number} [maxEntries]
 * @returns {Record<string, object>}
 */
export function sanitizeP205SignedCache(
  rawCache,
  nowMs = Date.now(),
  maxEntries = P205_SIGNED_CACHE_MAX_ENTRIES
) {
  if (!isPlainObject(rawCache)) {
    return {};
  }
  const now = resolveNowMs(nowMs);
  const byId = new Map();
  for (const rawKey of Object.keys(rawCache)) {
    if (UNSAFE_OBJECT_KEYS.has(rawKey)) {
      continue;
    }
    const sanitized = sanitizeP205SignedCacheEntry(rawCache[rawKey], rawKey, now);
    if (!sanitized) {
      continue;
    }
    const existing = byId.get(sanitized.consultationId);
    if (!existing || sanitized.updatedAt >= existing.updatedAt) {
      byId.set(sanitized.consultationId, sanitized);
    }
  }
  return trimP205SignedCacheEntries(Array.from(byId.values()), maxEntries);
}

/**
 * Immutably upserts one or many P205 signed-status records into `hisP205SignedCache`,
 * merging optional metadata, pruning expired entries, and keeping at most `maxEntries` newest records.
 *
 * @param {unknown} rawCache
 * @param {object | Array<object>} recordOrRecords
 * @param {number} [nowMs]
 * @param {number} [maxEntries]
 * @returns {Record<string, object>}
 */
function hasDefinedOwn(obj, key) {
  return Object.hasOwn(obj, key) && obj[key] !== undefined;
}

export function upsertP205SignedCache(
  rawCache,
  recordOrRecords,
  nowMs = Date.now(),
  maxEntries = P205_SIGNED_CACHE_MAX_ENTRIES
) {
  const now = resolveNowMs(nowMs);
  const next = sanitizeP205SignedCache(rawCache, now, maxEntries);
  const list = Array.isArray(recordOrRecords) ? recordOrRecords : [recordOrRecords];

  for (const rec of list) {
    if (!isPlainObject(rec)) {
      continue;
    }
    const consultationId = parsePositiveIdString(readOwn(rec, "consultationId"));
    if (!consultationId || UNSAFE_OBJECT_KEYS.has(consultationId)) {
      continue;
    }
    const existing = Object.hasOwn(next, consultationId) ? next[consultationId] : null;
    const level2Signed = hasDefinedOwn(rec, "level2Signed")
      ? Boolean(rec.level2Signed)
      : Boolean(existing?.level2Signed);
    const level1DigitallySigned = hasDefinedOwn(rec, "level1DigitallySigned")
      ? Boolean(rec.level1DigitallySigned)
      : Boolean(existing?.level1DigitallySigned);
    const level1Signed = Boolean(
      (hasDefinedOwn(rec, "level1Signed") ? rec.level1Signed : existing?.level1Signed) ||
      level1DigitallySigned ||
      level2Signed
    );

    next[consultationId] = {
      consultationId,
      patientId: parsePositiveIdString(readOwn(rec, "patientId")) ?? existing?.patientId ?? null,
      level1Signed,
      level1DigitallySigned,
      level2Signed,
      level1TrangThai: hasDefinedOwn(rec, "level1TrangThai")
        ? parseOptionalFiniteNumber(rec.level1TrangThai)
        : (existing?.level1TrangThai ?? null),
      level2TrangThai: hasDefinedOwn(rec, "level2TrangThai")
        ? parseOptionalFiniteNumber(rec.level2TrangThai)
        : (existing?.level2TrangThai ?? null),
      signerName: level1Signed
        ? (normalizeOptionalText(readOwn(rec, "signerName")) ?? existing?.signerName ?? null)
        : null,
      level2SignerName: level2Signed
        ? (normalizeOptionalText(readOwn(rec, "level2SignerName")) ?? existing?.level2SignerName ?? null)
        : null,
      chairCode: normalizeOptionalText(readOwn(rec, "chairCode")) ?? existing?.chairCode ?? null,
      chairName: normalizeOptionalText(readOwn(rec, "chairName")) ?? existing?.chairName ?? null,
      updatedAt: parseFiniteTimestamp(readOwn(rec, "updatedAt"), now),
    };
  }

  return trimP205SignedCacheEntries(Object.values(next), maxEntries);
}

/**
 * Finds the matching remembered P205 signed-status record by exact `consultationId`,
 * or falls back to the newest non-expired record matching `patientId`.
 *
 * @param {unknown} cache
 * @param {{ consultationId?: string | number | null, patientId?: string | number | null }} [query]
 * @param {number} [nowMs]
 * @returns {object | null}
 */
export function findLatestP205SignedRecord(
  cache,
  { consultationId = null, patientId = null } = {},
  nowMs = Date.now()
) {
  if (!isPlainObject(cache)) {
    return null;
  }
  const now = resolveNowMs(nowMs);
  const cid = parsePositiveIdString(consultationId);
  if (cid) {
    if (UNSAFE_OBJECT_KEYS.has(cid) || !Object.hasOwn(cache, cid)) {
      return null;
    }
    return sanitizeP205SignedCacheEntry(cache[cid], cid, now);
  }

  const pid = parsePositiveIdString(patientId);
  if (!pid) {
    return null;
  }

  let best = null;
  for (const rawKey of Object.keys(cache)) {
    if (UNSAFE_OBJECT_KEYS.has(rawKey)) {
      continue;
    }
    const entry = sanitizeP205SignedCacheEntry(cache[rawKey], rawKey, now);
    if (!entry || entry.patientId !== pid) {
      continue;
    }
    if (
      !best ||
      entry.updatedAt > best.updatedAt ||
      (entry.updatedAt === best.updatedAt &&
        Number(entry.consultationId) > Number(best.consultationId))
    ) {
      best = entry;
    }
  }
  return best;
}

/**
 * Sanitizes a single P205 Level-2 queue item, returning `null` when invalid or expired.
 *
 * @param {unknown} rawItem
 * @param {number} [nowMs]
 */
export function sanitizeP205L2QueueItem(rawItem, nowMs = Date.now()) {
  if (!isPlainObject(rawItem)) {
    return null;
  }

  const consultationId = parsePositiveIdString(readOwn(rawItem, "consultationId"));
  const patientId = parsePositiveIdString(readOwn(rawItem, "patientId"));
  if (!consultationId || !patientId) {
    return null;
  }

  const now = resolveNowMs(nowMs);
  const addedAt = parseFiniteTimestamp(readOwn(rawItem, "addedAt"), now);
  const updatedAt = parseFiniteTimestamp(readOwn(rawItem, "updatedAt"), addedAt);
  if (now - updatedAt > P205_L2_QUEUE_TTL_MS) {
    return null;
  }

  const rawStatus = readOwn(rawItem, "status");
  const status =
    typeof rawStatus === "string" && VALID_P205_L2_STATUS_SET.has(rawStatus)
      ? rawStatus
      : P205_L2_ITEM_STATUSES.PENDING;

  return {
    consultationId,
    patientId,
    maHoSo: normalizeOptionalText(readOwn(rawItem, "maHoSo")),
    patientName: normalizeOptionalText(readOwn(rawItem, "patientName")),
    lichSuKyId: parsePositiveInt(readOwn(rawItem, "lichSuKyId")),
    chairId: parsePositiveInt(readOwn(rawItem, "chairId")),
    chairCode: normalizeOptionalText(readOwn(rawItem, "chairCode")),
    chairName: normalizeOptionalText(readOwn(rawItem, "chairName")),
    status,
    lastMessage: normalizeOptionalText(readOwn(rawItem, "lastMessage")),
    addedAt,
    updatedAt,
  };
}

/**
 * Sanitizes, deduplicates, sorts newest-first, prunes TTL-expired entries, and caps the P205 Level-2 queue.
 *
 * @param {unknown} rawQueue
 * @param {number} [nowMs]
 */
export function sanitizeP205L2Queue(rawQueue, nowMs = Date.now()) {
  if (!Array.isArray(rawQueue)) {
    return [];
  }

  const now = resolveNowMs(nowMs);
  const byId = new Map();
  for (const rawItem of rawQueue) {
    const item = sanitizeP205L2QueueItem(rawItem, now);
    if (!item) {
      continue;
    }
    const existing = byId.get(item.consultationId);
    if (!existing || item.updatedAt >= existing.updatedAt) {
      byId.set(item.consultationId, item);
    }
  }

  return Array.from(byId.values())
    .sort((a, b) => {
      if (b.updatedAt !== a.updatedAt) {
        return b.updatedAt - a.updatedAt;
      }
      return Number(b.consultationId) - Number(a.consultationId);
    })
    .slice(0, P205_L2_QUEUE_MAX_ENTRIES);
}

/**
 * Immutably upserts a P205 Level-2 queue item, merging optional metadata and resetting stale status unless overridden.
 *
 * @param {unknown} queue
 * @param {unknown} rawItem
 * @param {number} [nowMs]
 */
export function upsertP205L2Queue(queue, rawItem, nowMs = Date.now()) {
  const now = resolveNowMs(nowMs);
  const baseQueue = sanitizeP205L2Queue(queue, now);
  if (!isPlainObject(rawItem)) {
    return baseQueue;
  }

  const consultationId = parsePositiveIdString(readOwn(rawItem, "consultationId"));
  if (!consultationId) {
    return baseQueue;
  }

  const existing = baseQueue.find((entry) => entry.consultationId === consultationId) ?? null;
  const patientId = parsePositiveIdString(readOwn(rawItem, "patientId")) ?? existing?.patientId ?? null;
  if (!patientId) {
    return baseQueue;
  }

  const rawStatus = readOwn(rawItem, "status");
  const hasExplicitStatus = typeof rawStatus === "string" && VALID_P205_L2_STATUS_SET.has(rawStatus);
  const rawLastMessage = readOwn(rawItem, "lastMessage");
  const hasExplicitLastMessage =
    Object.hasOwn(rawItem, "lastMessage") && rawLastMessage !== undefined;

  const status = hasExplicitStatus ? rawStatus : P205_L2_ITEM_STATUSES.PENDING;
  const lastMessage = hasExplicitStatus
    ? hasExplicitLastMessage
      ? normalizeOptionalText(rawLastMessage)
      : (existing?.lastMessage ?? null)
    : hasExplicitLastMessage
      ? normalizeOptionalText(rawLastMessage)
      : null;

  const merged = {
    consultationId,
    patientId,
    maHoSo: normalizeOptionalText(readOwn(rawItem, "maHoSo")) ?? existing?.maHoSo ?? null,
    patientName: normalizeOptionalText(readOwn(rawItem, "patientName")) ?? existing?.patientName ?? null,
    lichSuKyId: parsePositiveInt(readOwn(rawItem, "lichSuKyId")) ?? existing?.lichSuKyId ?? null,
    chairId: parsePositiveInt(readOwn(rawItem, "chairId")) ?? existing?.chairId ?? null,
    chairCode: normalizeOptionalText(readOwn(rawItem, "chairCode")) ?? existing?.chairCode ?? null,
    chairName: normalizeOptionalText(readOwn(rawItem, "chairName")) ?? existing?.chairName ?? null,
    status,
    lastMessage,
    addedAt: existing?.addedAt ?? parseFiniteTimestamp(readOwn(rawItem, "addedAt"), now),
    updatedAt: now,
  };

  return sanitizeP205L2Queue(
    [...baseQueue.filter((entry) => entry.consultationId !== consultationId), merged],
    now
  );
}

/**
 * Immutably removes an entry matching `consultationId` from the P205 Level-2 queue.
 *
 * @param {unknown} queue
 * @param {string | number} consultationId
 * @param {number} [nowMs]
 */
export function removeP205L2QueueItem(queue, consultationId, nowMs = Date.now()) {
  const now = resolveNowMs(nowMs);
  const baseQueue = sanitizeP205L2Queue(queue, now);
  const target = consultationId == null ? "" : String(consultationId).trim();
  if (!target) {
    return baseQueue;
  }
  const normalizedTarget = parsePositiveIdString(target) ?? target;
  return sanitizeP205L2Queue(
    baseQueue.filter(
      (entry) => entry.consultationId !== target && entry.consultationId !== normalizedTarget
    ),
    now
  );
}

/**
 * Sanitizes a raw P205 Level-2 batch execution state object.
 *
 * @param {unknown} rawState
 */
export function sanitizeP205L2BatchState(rawState) {
  const source = isPlainObject(rawState) ? rawState : {};
  return {
    running: Boolean(readOwn(source, "running")),
    total: toNonNegativeInt(readOwn(source, "total")),
    completed: toNonNegativeInt(readOwn(source, "completed")),
    assignedCount: toNonNegativeInt(readOwn(source, "assignedCount")),
    alreadySignedCount: toNonNegativeInt(readOwn(source, "alreadySignedCount")),
    waitingL1Count: toNonNegativeInt(readOwn(source, "waitingL1Count")),
    failedCount: toNonNegativeInt(readOwn(source, "failedCount")),
    authStopped: Boolean(readOwn(source, "authStopped")),
    currentPatientId: parsePositiveIdString(readOwn(source, "currentPatientId")),
    currentConsultationId: parsePositiveIdString(readOwn(source, "currentConsultationId")),
    currentPatientName: normalizeOptionalText(readOwn(source, "currentPatientName")),
    lastMessage: normalizeOptionalText(readOwn(source, "lastMessage")),
    startedAt: parseFiniteTimestamp(readOwn(source, "startedAt"), null),
    finishedAt: parseFiniteTimestamp(readOwn(source, "finishedAt"), null),
  };
}

/**
 * Computes pure Popup UI descriptors for the P205 Level-2 queue panel & batch button.
 *
 * @param {{ queue?: Array<object>, batchState?: object | null, hasAuthToken?: boolean, loading?: boolean }} [input]
 */
export function computeP205L2QueueDisplay({
  queue = [],
  batchState = null,
  hasAuthToken = false,
  loading = false,
  batchStateSanitized = false,
} = {}) {
  const count = Array.isArray(queue) ? queue.length : 0;
  const batch =
    batchStateSanitized && isPlainObject(batchState)
      ? batchState
      : sanitizeP205L2BatchState(batchState);
  const running = batch.running;
  const progressTotal = batch.total || count;
  const hasAuth = Boolean(hasAuthToken);
  const isLoading = Boolean(loading);

  let badgeText;
  let badgeTone;
  if (running) {
    badgeText = `Đang chạy ${batch.completed}/${progressTotal}`;
    badgeTone = "badge-warn";
  } else if (count === 0) {
    badgeText = "Chưa có BN";
    badgeTone = "badge-muted";
  } else {
    badgeText = `Chờ gán C2: ${count}`;
    badgeTone = "badge-warn";
  }

  const canRunBatch = Boolean(!running && !isLoading && hasAuth && count > 0);
  const canClear = Boolean(!running && count > 0);
  const buttonText = running
    ? `Đang gán C2 (${batch.completed}/${progressTotal})...`
    : `Gán ký Chủ tọa tất cả (${count})`;

  let summaryText;
  if (running) {
    const currentLabel =
      batch.currentPatientName || (batch.currentPatientId ? `BN #${batch.currentPatientId}` : null);
    summaryText = currentLabel
      ? `Đang xử lý ${currentLabel} (${batch.completed}/${progressTotal})...`
      : `Đang gán ký Chủ tọa (${batch.completed}/${progressTotal})...`;
  } else if (batch.lastMessage) {
    summaryText = batch.lastMessage;
  } else if (batch.authStopped) {
    summaryText = "Đã dừng do hết phiên đăng nhập HIS — các ca còn lại vẫn được giữ trong DS.";
  } else if (batch.finishedAt !== null && batch.total > 0) {
    summaryText = `Đã gán C2: ${batch.assignedCount} · Đã ký sẵn: ${batch.alreadySignedCount} · Chờ ký số C1: ${batch.waitingL1Count} · Lỗi: ${batch.failedCount}`;
  } else if (count === 0) {
    summaryText = "Chưa có bệnh nhân chờ ký Chủ tọa";
  } else if (!hasAuth) {
    summaryText = "Chưa kết nối phiên đăng nhập HIS để gán ký Chủ tọa.";
  } else {
    summaryText = `Sẵn sàng gán ký Chủ tọa cho ${count} biên bản`;
  }

  return {
    count,
    running,
    badgeText,
    badgeTone,
    canRunBatch,
    canClear,
    buttonText,
    summaryText,
  };
}

/**
 * Returns the workflow-scoped `chrome.storage.local` key for the Director Level-2 queue.
 *
 * @param {string} [apiOriginOrScope]
 * @returns {string}
 */
export function getDirectorL2QueueStorageKey(apiOriginOrScope) {
  return `${STORAGE_KEYS.DIRECTOR_L2_QUEUE_ORIGIN_PREFIX}${normalizeWorkflowScopeForStorage(apiOriginOrScope)}`;
}

/**
 * Returns the workflow-scoped `chrome.storage.local` key for the Director Level-2 batch snapshot.
 *
 * @param {string} [apiOriginOrScope]
 * @returns {string}
 */
export function getDirectorL2BatchStateStorageKey(apiOriginOrScope) {
  return `${STORAGE_KEYS.DIRECTOR_L2_BATCH_ORIGIN_PREFIX}${normalizeWorkflowScopeForStorage(apiOriginOrScope)}`;
}

/**
 * Builds a validated HIS inpatient detail URL for a positive integer `patientId`.
 * Rejects non-HTTP(S) schemes (e.g. `javascript:`), credentials, and malformed origins by returning `null`.
 *
 * @param {string | number} patientId
 * @param {string} [webOrigin]
 * @returns {string | null}
 */
export function buildPatientDetailWebUrl(patientId, webOrigin = HIS_WEB_ORIGIN) {
  const id = parsePositiveIdString(patientId);
  if (!id || typeof webOrigin !== "string") {
    return null;
  }
  const trimmed = webOrigin.trim();
  if (!trimmed) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    parsed.username ||
    parsed.password
  ) {
    return null;
  }
  const normalizedOrigin = parsed.origin.replace(/\/+$/, "");
  return `${normalizedOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/${encodeURIComponent(id)}`;
}

const GUIDE_ALLOWED_PROTOCOLS = new Set(["chrome-extension:", "http:", "https:"]);
const GUIDE_SAFE_HASH_REGEX = /^[a-z0-9-]+$/i;

/**
 * Builds a validated standalone User Guide URL with an optional sanitized `#section` fragment.
 * Only `chrome-extension:`, `http:`, and `https:` base URLs are accepted; any existing fragment
 * is stripped and invalid/unsafe `sectionHash` values are omitted.
 *
 * @param {unknown} baseUrl
 * @param {unknown} [sectionHash=null]
 * @returns {string | null}
 */
export function buildGuidePageUrl(baseUrl, sectionHash = null) {
  if (typeof baseUrl !== "string") {
    return null;
  }
  const trimmedBase = baseUrl.trim();
  if (!trimmedBase) {
    return null;
  }

  let parsed;
  try {
    parsed = new URL(trimmedBase);
  } catch {
    return null;
  }

  if (!GUIDE_ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return null;
  }

  parsed.hash = "";
  const cleanBase = parsed.href;

  if (typeof sectionHash !== "string") {
    return cleanBase;
  }
  const cleanHash = sectionHash.trim().replace(/^#+/, "").trim();
  if (!cleanHash || !GUIDE_SAFE_HASH_REGEX.test(cleanHash)) {
    return cleanBase;
  }
  return `${cleanBase}#${cleanHash}`;
}

/**
 * Builds a prototype-safe per-form snapshot keyed strictly by `"P036"` and `"P060"`
 * from `extractDirectorTwoFormStatus()` output and optional attempted API failure records.
 *
 * @param {unknown} directorTwoForms
 * @param {Array<{ formCode?: string, attempted?: boolean }>} [failedItems]
 * @returns {Record<string, { total: number, assigned: number, ready: number, waitingL1: number, error: number }> | null}
 */
export function buildDirectorFormsSnapshot(directorTwoForms, failedItems = []) {
  if (!isPlainObject(directorTwoForms)) {
    return null;
  }
  const forms = isPlainObject(readOwn(directorTwoForms, "forms"))
    ? readOwn(directorTwoForms, "forms")
    : null;
  if (!forms) {
    return null;
  }

  const errorCounts = new Map();
  if (Array.isArray(failedItems)) {
    for (const item of failedItems) {
      if (!isPlainObject(item) || readOwn(item, "attempted") !== true) {
        continue;
      }
      const code = readOwn(item, "formCode");
      if (DIRECTOR_FORM_ORDER.includes(code)) {
        errorCounts.set(code, (errorCounts.get(code) ?? 0) + 1);
      }
    }
  }

  const snapshot = {};
  for (const code of DIRECTOR_FORM_ORDER) {
    const form = readOwn(forms, code);
    if (!isPlainObject(form)) {
      continue;
    }
    const rawItems = readOwn(form, "items");
    const total = toNonNegativeInt(
      readOwn(form, "totalCount") ?? (Array.isArray(rawItems) ? rawItems.length : 0)
    );
    if (total === 0) {
      continue;
    }
    const assigned = Math.min(total, toNonNegativeInt(readOwn(form, "assignedCount")));
    const remaining = total - assigned;
    const error = Math.min(remaining, errorCounts.get(code) ?? 0);
    const waitingL1 = Math.min(remaining - error, toNonNegativeInt(readOwn(form, "blockedCount")));
    const ready = Math.min(
      remaining - error - waitingL1,
      toNonNegativeInt(readOwn(form, "readyCount"))
    );
    snapshot[code] = { total, assigned, ready, waitingL1, error };
  }

  return Object.keys(snapshot).length > 0 ? snapshot : null;
}

/**
 * Strictly sanitizes a Director `formsSnapshot` accepting only own keys `"P036"` and `"P060"`
 * and non-negative integer counts with `total > 0`.
 *
 * @param {unknown} rawSnapshot
 * @returns {Record<string, { total: number, assigned: number, ready: number, waitingL1: number, error: number }> | null}
 */
export function sanitizeDirectorFormsSnapshot(rawSnapshot) {
  if (!isPlainObject(rawSnapshot)) {
    return null;
  }
  const out = {};
  for (const code of DIRECTOR_FORM_ORDER) {
    const entry = readOwn(rawSnapshot, code);
    if (!isPlainObject(entry)) {
      continue;
    }
    const total = toNonNegativeInt(readOwn(entry, "total"));
    if (total === 0) {
      continue;
    }
    const assigned = Math.min(total, toNonNegativeInt(readOwn(entry, "assigned")));
    const error = Math.min(total - assigned, toNonNegativeInt(readOwn(entry, "error")));
    const waitingL1 = Math.min(
      total - assigned - error,
      toNonNegativeInt(readOwn(entry, "waitingL1"))
    );
    const ready = Math.min(
      total - assigned - error - waitingL1,
      toNonNegativeInt(readOwn(entry, "ready"))
    );
    out[code] = { total, assigned, ready, waitingL1, error };
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Derives queue item status from a sanitized per-form snapshot and optional `failedCount`.
 *
 * @param {unknown} formsSnapshot
 * @param {{ failedCount?: number }} [options]
 * @returns {"pending" | "partial" | "waiting_l1_digital" | "error"}
 */
export function deriveDirectorQueueItemStatus(formsSnapshot, { failedCount = 0 } = {}) {
  const snapshot = sanitizeDirectorFormsSnapshot(formsSnapshot);
  let total = 0;
  let assigned = 0;
  let ready = 0;
  let waitingL1 = 0;
  let error = 0;

  if (snapshot) {
    for (const code of DIRECTOR_FORM_ORDER) {
      const form = readOwn(snapshot, code);
      if (!form) {
        continue;
      }
      total += form.total;
      assigned += form.assigned;
      ready += form.ready;
      waitingL1 += form.waitingL1;
      error += form.error;
    }
  }

  if (toNonNegativeInt(failedCount) > 0 || error > 0) {
    return DIRECTOR_L2_ITEM_STATUSES.ERROR;
  }
  if (assigned > 0 && assigned < total) {
    return DIRECTOR_L2_ITEM_STATUSES.PARTIAL;
  }
  if (assigned === 0 && ready === 0 && waitingL1 > 0) {
    return DIRECTOR_L2_ITEM_STATUSES.WAITING_L1_DIGITAL;
  }
  return DIRECTOR_L2_ITEM_STATUSES.PENDING;
}

/**
 * Sanitizes a single Director Level-2 queue item, returning `null` when invalid or TTL-expired.
 *
 * @param {unknown} rawItem
 * @param {number} [nowMs]
 */
export function sanitizeDirectorL2QueueItem(rawItem, nowMs = Date.now()) {
  if (!isPlainObject(rawItem)) {
    return null;
  }
  const patientId = parsePositiveIdString(readOwn(rawItem, "patientId"));
  if (!patientId) {
    return null;
  }

  const now = resolveNowMs(nowMs);
  const addedAt = parseFiniteTimestamp(readOwn(rawItem, "addedAt"), now);
  const updatedAt = parseFiniteTimestamp(readOwn(rawItem, "updatedAt"), addedAt);
  if (now - updatedAt > DIRECTOR_L2_QUEUE_TTL_MS) {
    return null;
  }

  const rawStatus = readOwn(rawItem, "status");
  const status =
    typeof rawStatus === "string" && VALID_DIRECTOR_L2_STATUS_SET.has(rawStatus)
      ? rawStatus
      : DIRECTOR_L2_ITEM_STATUSES.PENDING;

  return {
    patientId,
    maHoSo: normalizeOptionalText(readOwn(rawItem, "maHoSo")),
    patientName: normalizeOptionalText(readOwn(rawItem, "patientName")),
    formsSnapshot: sanitizeDirectorFormsSnapshot(readOwn(rawItem, "formsSnapshot")),
    status,
    lastMessage: normalizeOptionalText(readOwn(rawItem, "lastMessage")),
    addedAt,
    updatedAt,
  };
}

/**
 * Sanitizes, deduplicates by `patientId`, sorts newest-first, prunes TTL-expired entries,
 * and caps the Director Level-2 queue at `DIRECTOR_L2_QUEUE_MAX_ENTRIES`.
 *
 * @param {unknown} rawQueue
 * @param {number} [nowMs]
 */
export function sanitizeDirectorL2Queue(rawQueue, nowMs = Date.now()) {
  if (!Array.isArray(rawQueue)) {
    return [];
  }
  const now = resolveNowMs(nowMs);
  const byId = new Map();
  for (const rawItem of rawQueue) {
    const item = sanitizeDirectorL2QueueItem(rawItem, now);
    if (!item) {
      continue;
    }
    const existing = byId.get(item.patientId);
    if (!existing || item.updatedAt >= existing.updatedAt) {
      byId.set(item.patientId, item);
    }
  }

  return Array.from(byId.values())
    .sort((a, b) => {
      if (b.updatedAt !== a.updatedAt) {
        return b.updatedAt - a.updatedAt;
      }
      return Number(b.patientId) - Number(a.patientId);
    })
    .slice(0, DIRECTOR_L2_QUEUE_MAX_ENTRIES);
}

/**
 * Immutably upserts a Director Level-2 queue item, merging optional metadata,
 * preserving original `addedAt`, and resetting stale status unless explicitly supplied.
 *
 * @param {unknown} queue
 * @param {unknown} rawItem
 * @param {number} [nowMs]
 */
export function upsertDirectorL2Queue(queue, rawItem, nowMs = Date.now()) {
  const now = resolveNowMs(nowMs);
  const baseQueue = sanitizeDirectorL2Queue(queue, now);
  if (!isPlainObject(rawItem)) {
    return baseQueue;
  }

  const patientId = parsePositiveIdString(readOwn(rawItem, "patientId"));
  if (!patientId) {
    return baseQueue;
  }

  const existing = baseQueue.find((entry) => entry.patientId === patientId) ?? null;
  const rawStatus = readOwn(rawItem, "status");
  const hasExplicitStatus =
    typeof rawStatus === "string" && VALID_DIRECTOR_L2_STATUS_SET.has(rawStatus);
  const rawLastMessage = readOwn(rawItem, "lastMessage");
  const hasExplicitLastMessage =
    Object.hasOwn(rawItem, "lastMessage") && rawLastMessage !== undefined;

  const status = hasExplicitStatus ? rawStatus : DIRECTOR_L2_ITEM_STATUSES.PENDING;
  const lastMessage = hasExplicitStatus
    ? hasExplicitLastMessage
      ? normalizeOptionalText(rawLastMessage)
      : (existing?.lastMessage ?? null)
    : hasExplicitLastMessage
      ? normalizeOptionalText(rawLastMessage)
      : null;

  const nextSnapshot = hasDefinedOwn(rawItem, "formsSnapshot")
    ? sanitizeDirectorFormsSnapshot(rawItem.formsSnapshot) ?? existing?.formsSnapshot ?? null
    : (existing?.formsSnapshot ?? null);

  const merged = {
    patientId,
    maHoSo: normalizeOptionalText(readOwn(rawItem, "maHoSo")) ?? existing?.maHoSo ?? null,
    patientName: normalizeOptionalText(readOwn(rawItem, "patientName")) ?? existing?.patientName ?? null,
    formsSnapshot: nextSnapshot,
    status,
    lastMessage,
    addedAt: existing?.addedAt ?? parseFiniteTimestamp(readOwn(rawItem, "addedAt"), now),
    updatedAt: now,
  };

  return sanitizeDirectorL2Queue(
    [...baseQueue.filter((entry) => entry.patientId !== patientId), merged],
    now
  );
}

/**
 * Immutably removes an entry matching `patientId` from the Director Level-2 queue.
 *
 * @param {unknown} queue
 * @param {string | number} patientId
 * @param {number} [nowMs]
 */
export function removeDirectorL2QueueItem(queue, patientId, nowMs = Date.now()) {
  const now = resolveNowMs(nowMs);
  const baseQueue = sanitizeDirectorL2Queue(queue, now);
  const target = patientId == null ? "" : String(patientId).trim();
  if (!target) {
    return baseQueue;
  }
  const normalizedTarget = parsePositiveIdString(target) ?? target;
  return sanitizeDirectorL2Queue(
    baseQueue.filter(
      (entry) => entry.patientId !== target && entry.patientId !== normalizedTarget
    ),
    now
  );
}

/**
 * Sanitizes a raw Director Level-2 batch execution state object.
 *
 * @param {unknown} rawState
 */
export function sanitizeDirectorL2BatchState(rawState) {
  const source = isPlainObject(rawState) ? rawState : {};
  return {
    running: Boolean(readOwn(source, "running")),
    total: toNonNegativeInt(readOwn(source, "total")),
    completed: toNonNegativeInt(readOwn(source, "completed")),
    assignedCount: toNonNegativeInt(readOwn(source, "assignedCount")),
    alreadySignedCount: toNonNegativeInt(readOwn(source, "alreadySignedCount")),
    partialCount: toNonNegativeInt(readOwn(source, "partialCount")),
    waitingL1Count: toNonNegativeInt(readOwn(source, "waitingL1Count")),
    failedCount: toNonNegativeInt(readOwn(source, "failedCount")),
    authStopped: Boolean(readOwn(source, "authStopped")),
    currentPatientId: parsePositiveIdString(readOwn(source, "currentPatientId")),
    currentPatientName: normalizeOptionalText(readOwn(source, "currentPatientName")),
    lastMessage: normalizeOptionalText(readOwn(source, "lastMessage")),
    startedAt: parseFiniteTimestamp(readOwn(source, "startedAt"), null),
    finishedAt: parseFiniteTimestamp(readOwn(source, "finishedAt"), null),
  };
}

const DIRECTOR_ROW_STATUS_META = Object.freeze({
  [DIRECTOR_L2_ITEM_STATUSES.PENDING]: Object.freeze({ label: "Chờ gán C2", tone: "badge-muted" }),
  [DIRECTOR_L2_ITEM_STATUSES.RUNNING]: Object.freeze({ label: "Đang xử lý", tone: "badge-info" }),
  [DIRECTOR_L2_ITEM_STATUSES.PARTIAL]: Object.freeze({ label: "Chờ 1 phần", tone: "badge-warn" }),
  [DIRECTOR_L2_ITEM_STATUSES.WAITING_L1_DIGITAL]: Object.freeze({
    label: "Chờ ký số C1",
    tone: "badge-warn",
  }),
  [DIRECTOR_L2_ITEM_STATUSES.ERROR]: Object.freeze({ label: "Lỗi gán ký", tone: "badge-error" }),
});

function buildDirectorFormPills(formsSnapshot) {
  const snapshot = sanitizeDirectorFormsSnapshot(formsSnapshot);
  if (!snapshot) {
    return [];
  }
  const pills = [];
  for (const code of DIRECTOR_FORM_ORDER) {
    const form = readOwn(snapshot, code);
    if (!form) {
      continue;
    }
    const label = DIRECTOR_FORM_LABELS[code] ?? code;
    if (form.assigned === form.total) {
      pills.push({
        code,
        text: code,
        tone: "badge-ok",
        tooltip: `${code} — ${label}: Đã gán Thủ trưởng`,
      });
    } else if (form.error > 0) {
      pills.push({
        code,
        text: `${code} lỗi`,
        tone: "badge-error",
        tooltip: `${code} — ${label}: Lỗi gán Thủ trưởng (${form.error}/${form.total})`,
      });
    } else if (form.assigned > 0 && form.assigned < form.total) {
      pills.push({
        code,
        text: `${code} ${form.assigned}/${form.total}`,
        tone: "badge-warn",
        tooltip: `${code} — ${label}: Đã gán ${form.assigned}/${form.total} phiếu`,
      });
    } else if (form.ready === 0 && form.waitingL1 > 0) {
      pills.push({
        code,
        text: `${code} chờ C1`,
        tone: "badge-warn",
        tooltip: `${code} — ${label}: Chờ ký số Cấp 1`,
      });
    } else if (form.ready > 0) {
      pills.push({
        code,
        text: `${code} sẵn sàng`,
        tone: "badge-info",
        tooltip: `${code} — ${label}: Sẵn sàng gán Thủ trưởng`,
      });
    } else {
      pills.push({
        code,
        text: code,
        tone: "badge-muted",
        tooltip: `${code} — ${label}: Chờ xử lý`,
      });
    }
  }
  return pills;
}

/**
 * Computes pure row display descriptors for one entry in `#director-queue-list`.
 * Renders `"Đang xử lý"` dynamically when `running` matches `currentBatchPatientId`.
 *
 * @param {object} item
 * @param {{ activePatientId?: string | number | null, running?: boolean, currentBatchPatientId?: string | number | null }} [options]
 */
export function computeDirectorL2QueueRowDisplay(
  item,
  { activePatientId = null, running = false, currentBatchPatientId = null } = {}
) {
  const source = isPlainObject(item) ? item : {};
  const patientId = parsePositiveIdString(readOwn(source, "patientId")) ?? "";
  const patientName = normalizeOptionalText(readOwn(source, "patientName"));
  const maHoSo = normalizeOptionalText(readOwn(source, "maHoSo"));
  const displayName = patientName || (patientId ? `BN #${patientId}` : "Bệnh nhân");
  const metaText = [maHoSo, patientId ? `ID ${patientId}` : null].filter(Boolean).join(" · ");

  const activeId = parsePositiveIdString(activePatientId);
  const batchId = parsePositiveIdString(currentBatchPatientId);
  const isCurrent = Boolean(patientId && activeId && patientId === activeId);
  const isBatchCurrent = Boolean(running && patientId && batchId && patientId === batchId);

  const rawStatus = readOwn(source, "status");
  const status = isBatchCurrent
    ? DIRECTOR_L2_ITEM_STATUSES.RUNNING
    : typeof rawStatus === "string" && VALID_DIRECTOR_L2_STATUS_SET.has(rawStatus)
      ? rawStatus
      : DIRECTOR_L2_ITEM_STATUSES.PENDING;
  const statusMeta =
    DIRECTOR_ROW_STATUS_META[status] ??
    DIRECTOR_ROW_STATUS_META[DIRECTOR_L2_ITEM_STATUSES.PENDING];

  return {
    patientId,
    displayName,
    metaText,
    isCurrent,
    status,
    statusLabel: statusMeta.label,
    statusTone: statusMeta.tone,
    formPills: buildDirectorFormPills(readOwn(source, "formsSnapshot")),
    lastMessage: normalizeOptionalText(readOwn(source, "lastMessage")),
    openAriaLabel: `Mở bệnh nhân ${displayName}${patientId ? ` (${patientId})` : ""}`,
    removeAriaLabel: `Xóa bệnh nhân ${displayName} khỏi danh sách`,
    removeDisabled: Boolean(running),
  };
}

/**
 * Computes pure Popup UI descriptors for the Director Level-2 (`P036, P060`) queue card & batch button.
 *
 * @param {{
 *   queue?: Array<object>,
 *   batchState?: object | null,
 *   hasAuthToken?: boolean,
 *   loading?: boolean,
 *   batchStateSanitized?: boolean,
 *   directorCode?: string | null,
 *   directorName?: string | null
 * }} [input]
 */
export function computeDirectorL2QueueDisplay({
  queue = [],
  batchState = null,
  hasAuthToken = false,
  loading = false,
  batchStateSanitized = false,
  directorCode = null,
  directorName = null,
} = {}) {
  const count = Array.isArray(queue) ? queue.length : 0;
  const batch =
    batchStateSanitized && isPlainObject(batchState)
      ? batchState
      : sanitizeDirectorL2BatchState(batchState);
  const running = Boolean(batch.running);
  const progressTotal = batch.total || count;
  const progressPercent =
    progressTotal > 0 ? Math.min(100, Math.round((batch.completed / progressTotal) * 100)) : 0;
  const progressValueText =
    progressTotal > 0
      ? `${batch.completed}/${progressTotal} bệnh nhân (${progressPercent}%)`
      : "0/0 bệnh nhân (0%)";
  const hasAuth = Boolean(hasAuthToken);
  const isLoading = Boolean(loading);

  let badgeText;
  let badgeTone;
  if (running) {
    badgeText = `Đang chạy ${batch.completed}/${progressTotal}`;
    badgeTone = "badge-warn";
  } else if (count === 0) {
    badgeText = "0 BN";
    badgeTone = "badge-muted";
  } else {
    badgeText = `Chờ gán: ${count}`;
    badgeTone = "badge-warn";
  }

  const canRunBatch = Boolean(!running && !isLoading && hasAuth && count > 0);
  const canClear = Boolean(!running && count > 0);
  const buttonText = running
    ? `Đang gán Thủ trưởng (${batch.completed}/${progressTotal})...`
    : `Gán kí Thủ trưởng tất cả (${count})`;

  let summaryText;
  if (running) {
    const currentLabel =
      batch.currentPatientName || (batch.currentPatientId ? `BN #${batch.currentPatientId}` : null);
    summaryText = currentLabel
      ? `Đang xử lý ${currentLabel} (${batch.completed}/${progressTotal})...`
      : `Đang gán kí Thủ trưởng (${batch.completed}/${progressTotal})...`;
  } else if (batch.lastMessage) {
    summaryText = batch.lastMessage;
  } else if (batch.authStopped) {
    summaryText = "Đã dừng do hết phiên đăng nhập HIS — các ca còn lại vẫn được giữ trong DS.";
  } else if (batch.finishedAt !== null && batch.total > 0) {
    summaryText = `Đã gán: ${batch.assignedCount} · Đã ký sẵn: ${batch.alreadySignedCount} · 1 phần: ${batch.partialCount} · Chờ C1: ${batch.waitingL1Count} · Lỗi: ${batch.failedCount}`;
  } else if (count === 0) {
    summaryText = "Chưa có bệnh nhân chờ gán kí Thủ trưởng (P036, P060)";
  } else if (!hasAuth) {
    summaryText = "Chưa kết nối phiên đăng nhập HIS để gán kí Thủ trưởng.";
  } else {
    summaryText = `Sẵn sàng gán kí Thủ trưởng cho ${count} bệnh nhân`;
  }

  return {
    count,
    running,
    badgeText,
    badgeTone,
    canRunBatch,
    canClear,
    buttonText,
    summaryText,
    progressPercent,
    progressValueText,
    progressVisible: running,
    progressLabel: "Tiến độ gán kí Thủ trưởng hàng loạt",
    directorSignerLabel: formatDirectorDisplayLabel(directorCode, directorName) ?? "Chưa cấu hình",
  };
}

const PREOP_STAGE_DESCRIPTORS = Object.freeze({
  IDLE: Object.freeze({
    stageBadgeText: "Bước 1/3: Chờ CS cấp 2",
    stageBadgeTone: "badge-muted",
  }),
  CARE_CREATED: Object.freeze({
    stageBadgeText: "Bước 2/3: Chờ Thụt tháo",
    stageBadgeTone: "badge-warn",
  }),
  ENEMA_ORDERED: Object.freeze({
    stageBadgeText: "Bước 3/3: Chờ Thuốc & ký",
    stageBadgeTone: "badge-warn",
  }),
  COMPLETED: Object.freeze({
    stageBadgeText: "Đã xong 3 bước CBM",
    stageBadgeTone: "badge-ok",
  }),
});

/**
 * Computes pure stepper button locks, badge text/tone, and busy labels for the
 * v5.6 Tab 2 Pre-Operative Preparation panel.
 *
 * @param {object} [state]
 */
export function computePreopPanelDisplay(state = {}) {
  const source = state && typeof state === "object" ? state : {};
  const hasPatient = Boolean(source.hasPatient);
  const rawStage = typeof source.stage === "string" ? source.stage : "IDLE";
  const stage = Object.hasOwn(PREOP_STAGE_DESCRIPTORS, rawStage) ? rawStage : "IDLE";
  const busy = Boolean(source.busy);
  const busyAction = typeof source.busyAction === "string" ? source.busyAction : null;
  const mealOrderedDates = Array.isArray(source.mealOrderedDates) ? source.mealOrderedDates : [];
  const selectedMealDateKey =
    typeof source.selectedMealDateKey === "string" ? source.selectedMealDateKey : null;
  const mealAlreadyOrderedForSelectedDate = Boolean(
    source.mealAlreadyOrderedForSelectedDate ||
    (selectedMealDateKey && mealOrderedDates.includes(selectedMealDateKey))
  );

  const careButtonText =
    busyAction === "care" ? "Đang tạo CS cấp 2..." : "Chăm sóc cấp 2";
  const enemaButtonText =
    busyAction === "enema" ? "Đang đặt Thụt tháo..." : "Thụt tháo";
  const medicineButtonText =
    busyAction === "medicine" ? "Đang kê Thuốc & ký..." : "Thuốc cbm cs";
  const cementButtonText =
    busyAction === "cement" ? "Đang chạy CBM Bơm xi măng..." : "CBM Bơm xi măng";
  const mealButtonText =
    busyAction === "meal"
      ? "Đang đặt Suất ăn..."
      : mealAlreadyOrderedForSelectedDate
        ? "Đã đặt Suất ăn"
        : "Suất ăn";

  if (!hasPatient) {
    return {
      hasPatient: false,
      stage,
      busy,
      busyAction,
      stageBadgeText: "Chưa chọn BN",
      stageBadgeTone: "badge-muted",
      careToggleDisabled: true,
      careDateDisabled: true,
      careEnabled: false,
      enemaEnabled: false,
      medicineEnabled: false,
      cementEnabled: false,
      mealEnabled: false,
      mealDateDisabled: true,
      careButtonText,
      enemaButtonText,
      medicineButtonText,
      cementButtonText,
      mealButtonText,
    };
  }

  const descriptor = PREOP_STAGE_DESCRIPTORS[stage];
  const isIdle = stage === "IDLE";
  const canRunCement = stage === "IDLE" || stage === "CARE_CREATED";

  return {
    hasPatient: true,
    stage,
    busy,
    busyAction,
    stageBadgeText: descriptor.stageBadgeText,
    stageBadgeTone: descriptor.stageBadgeTone,
    careToggleDisabled: !isIdle || busy,
    careDateDisabled: !isIdle || busy,
    careEnabled: isIdle && !busy,
    enemaEnabled: stage === "CARE_CREATED" && !busy,
    medicineEnabled: stage === "ENEMA_ORDERED" && !busy,
    cementEnabled: canRunCement && !busy,
    mealEnabled: !busy && !mealAlreadyOrderedForSelectedDate,
    mealDateDisabled: busy,
    careButtonText,
    enemaButtonText,
    medicineButtonText,
    cementButtonText,
    mealButtonText,
  };
}

const PREOP_FALLBACK_ERROR_MESSAGES = Object.freeze({
  care: "Không thể tạo Chăm sóc cấp 2.",
  enema: "Không thể đặt Thụt tháo.",
  medicine: "Không thể kê thuốc CBM CS.",
  cement: "Không thể thực hiện CBM Bơm xi măng.",
  meal: "Không thể đặt Suất ăn.",
});

function buildPreopWarningFallbackHeadline(actionKey, response) {
  if (actionKey === "care") {
    const idSuffix = response?.data?.toDieuTriId ? ` (Tờ #${response.data.toDieuTriId})` : "";
    return `Đã tạo Chăm sóc cấp 2${idSuffix} — tiếp theo: Thụt tháo (lưu ý):`;
  }
  if (actionKey === "enema") {
    return "Đã chỉ định Thụt tháo — tiếp theo: Thuốc cbm cs (lưu ý):";
  }
  if (actionKey === "meal") {
    const dateSuffix = response?.data?.dateKey ? ` (${response.data.dateKey})` : "";
    return `Đã đặt Suất ăn${dateSuffix} & ký P088 thành công (lưu ý):`;
  }
  if (actionKey === "medicine") {
    return "Đã kê thuốc còn tồn kho & ký P088 (có thuốc hết tồn kho):";
  }
  if (actionKey === "cement") {
    const idSuffix = response?.data?.toDieuTriId ? ` (Tờ #${response.data.toDieuTriId})` : "";
    return `Đã hoàn tất CBM Bơm xi măng${idSuffix} & ký P088 (đã bỏ qua Thụt tháo & Agatop/Stiprol — lưu ý):`;
  }
  return "Thao tác chuẩn bị mổ hoàn tất (có lưu ý):";
}

/**
 * Formats the UI outcome (`type`, `message`, `details`) for a pre-op action response
 * across both the Toolbar Popup and Floating Widget.
 *
 * @param {string} actionKey
 * @param {Record<string, unknown> | null | undefined} response
 * @param {(message: string, code?: unknown) => string} [appendReconnectGuidance]
 * @returns {{ type: "success" | "warning" | "error", message: string, details: string[] }}
 */
export function formatPreopActionOutcome(
  actionKey,
  response,
  appendReconnectGuidance = (msg) => msg
) {
  const formatGuidance =
    typeof appendReconnectGuidance === "function"
      ? appendReconnectGuidance
      : (msg) => msg;

  const explicitMessage =
    typeof response?.message === "string" && response.message.trim() !== ""
      ? response.message.trim()
      : null;

  if (!response?.ok) {
    const fallbackError =
      typeof actionKey === "string" && Object.hasOwn(PREOP_FALLBACK_ERROR_MESSAGES, actionKey)
        ? PREOP_FALLBACK_ERROR_MESSAGES[actionKey]
        : null;
    const rawMessage =
      explicitMessage || fallbackError || "Thao tác chuẩn bị mổ thất bại.";
    return {
      type: "error",
      message: formatGuidance(rawMessage, response?.code),
      details: [],
    };
  }

  const warnings = Array.isArray(response.warnings)
    ? response.warnings
      .filter((item) => typeof item === "string" && item.trim() !== "")
      .map((item) => item.trim())
    : [];

  if (response.code === "DUPLICATE_ENEMA" || response.warning === true) {
    return {
      type: "warning",
      message:
        explicitMessage ||
        "Đã có Thụt tháo trên tờ điều trị này — chuyển sang bước Thuốc cbm cs.",
      details: warnings,
    };
  }

  if (warnings.length > 0) {
    return {
      type: "warning",
      message: explicitMessage || buildPreopWarningFallbackHeadline(actionKey, response),
      details: warnings,
    };
  }

  if (actionKey === "care") {
    const idSuffix = response.data?.toDieuTriId ? ` (Tờ #${response.data.toDieuTriId})` : "";
    return {
      type: "success",
      message:
        explicitMessage || `Đã tạo Chăm sóc cấp 2${idSuffix} — tiếp theo: Thụt tháo.`,
      details: [],
    };
  }
  if (actionKey === "enema") {
    return {
      type: "success",
      message:
        explicitMessage || "Đã chỉ định Thụt tháo — tiếp theo: Thuốc cbm cs.",
      details: [],
    };
  }
  if (actionKey === "medicine") {
    return {
      type: "success",
      message:
        explicitMessage || "Đã kê bộ thuốc CBM CS & ký Tờ điều trị (P088) thành công.",
      details: [],
    };
  }
  if (actionKey === "cement") {
    const idSuffix = response.data?.toDieuTriId ? ` (Tờ #${response.data.toDieuTriId})` : "";
    return {
      type: "success",
      message:
        explicitMessage ||
        `Đã hoàn tất CBM Bơm xi măng${idSuffix} & ký Tờ điều trị (P088) thành công (đã bỏ qua Thụt tháo & Agatop/Stiprol).`,
      details: [],
    };
  }

  const dateSuffix = response.data?.dateKey ? ` (${response.data.dateKey})` : "";
  return {
    type: "success",
    message: explicitMessage || `Đã đặt Suất ăn${dateSuffix} & ký P088 thành công.`,
    details: [],
  };
}
