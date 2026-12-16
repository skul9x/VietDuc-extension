/**
 * Pure domain logic for Mục A - Bệnh án Ngoại khoa [HC] (P123 / EMR_BA012 / baoCaoId 463).
 * Imports ONLY `./constants.js` and `./ui-helpers.js` (zero `window`, `document`, `chrome.*`,
 * and zero `cover-sheet-domain.js` imports) to preserve MV3 Service Worker & Popup bundle invariants.
 */

import {
  COVER_SHEET_EDITOR_QUERY_DEFAULTS,
  HIS_API_ORIGIN,
  MUC_A_API_PATH,
  MUC_A_DEFAULT_FIELDS,
  MUC_A_FORM_CODE,
  MUC_A_REASON_MAX_LENGTH,
  MUC_A_REPORT_ID,
  MUC_A_SIGN_LEVEL,
  MUC_A_SIGN_POSITION,
  MUC_A_VITAL_RANGES,
} from "./constants.js";
import {
  extractReasonFromNgoaiKhoa,
  formatMucAVitalsSummary,
  getMucADraftFromMap,
  removeMucADraftFromMap,
  sanitizeMucADraftMap,
  upsertMucADraftMap,
} from "./ui-helpers.js";

export {
  extractReasonFromNgoaiKhoa,
  formatMucAVitalsSummary,
  getMucADraftFromMap,
  removeMucADraftFromMap,
  sanitizeMucADraftMap,
  upsertMucADraftMap,
};

const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const VI_GRAPHEME_SEGMENTER = new Intl.Segmenter("vi", { granularity: "grapheme" });
const HTML_ESCAPE_MAP = Object.freeze({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
});
const ISO_DATE_PREFIX_REGEX = /^(\d{4})-(\d{2})-(\d{2})/;
const NON_NEGATIVE_INT_STRING_REGEX = /^\d+$/;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cloneJsonSafe(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => cloneJsonSafe(item));
  }
  if (value instanceof Date) {
    return new Date(value.getTime());
  }
  const cloned = {};
  for (const key of Object.keys(value)) {
    if (UNSAFE_OBJECT_KEYS.has(key)) {
      continue;
    }
    cloned[key] = cloneJsonSafe(value[key]);
  }
  return cloned;
}

function createCodedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function normalizeOptionalText(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed !== "" ? trimmed : null;
}

function normalizeRequiredIdString(value, fieldName) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    return String(value);
  }
  if (typeof value === "string" && value.trim() !== "") {
    return value.trim();
  }
  throw createCodedError("INVALID_INPUT", `${fieldName} is required.`);
}

function parsePositiveInteger(rawValue) {
  if (typeof rawValue === "number") {
    return Number.isSafeInteger(rawValue) && rawValue > 0 ? rawValue : null;
  }
  if (typeof rawValue === "string") {
    const trimmed = rawValue.trim();
    if (!NON_NEGATIVE_INT_STRING_REGEX.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function normalizeApiOrigin(apiOrigin) {
  if (typeof apiOrigin !== "string") {
    return HIS_API_ORIGIN;
  }
  const trimmed = apiOrigin.trim().replace(/\/+$/, "");
  return trimmed || HIS_API_ORIGIN;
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
  probe.setUTCFullYear(year);
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

function stripTrailingPeriods(text) {
  return String(text ?? "")
    .trim()
    .replace(/\.+$/, "")
    .trim();
}

/**
 * Normalizes Vietnamese text to NFC and lowercases the first grapheme cluster using Vietnamese locale,
 * always lowercasing even uppercase abbreviations (e.g., `"CSTL..."` -> `"cSTL..."`).
 *
 * @param {unknown} text
 * @returns {string}
 */
export function lowerFirstGraphemeVi(text) {
  const normalized = String(text ?? "")
    .trim()
    .normalize("NFC");
  if (!normalized) {
    return "";
  }
  const firstStep = VI_GRAPHEME_SEGMENTER.segment(normalized)[Symbol.iterator]().next();
  const first = firstStep?.value?.segment ?? "";
  if (!first) {
    return normalized;
  }
  return first.toLocaleLowerCase("vi") + normalized.slice(first.length);
}

/**
 * Escapes HTML metacharacters (`&`, `<`, `>`, `"`, `'`) in a single regex pass for HIS EMR fields.
 *
 * @param {unknown} text
 * @returns {string}
 */
export function escapeHtmlForEmr(text) {
  if (text == null) {
    return "";
  }
  return String(text).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

/**
 * Escapes HTML metacharacters and converts newlines (`\r?\n`) to `<br>` for HIS EMR rich-text fields.
 *
 * @param {unknown} text
 * @returns {string}
 */
export function formatPlainTextToEmrHtml(text) {
  return escapeHtmlForEmr(text).replace(/\r?\n/g, "<br>");
}

/**
 * Resolves Vietnamese gender text (`"nam"` / `"nữ"`) from an HIS Mục A editor record.
 *
 * @param {unknown} editorRecord
 * @returns {"nam" | "nữ" | null}
 */
export function resolvePatientGenderText(editorRecord) {
  if (!isPlainObject(editorRecord)) {
    return null;
  }
  const raw = editorRecord.gioiTinh;
  if (raw === null || raw === undefined || raw === "" || typeof raw === "boolean") {
    return null;
  }
  const code = Number(raw);
  if (code === 1) {
    return "nam";
  }
  if (code === 2) {
    return "nữ";
  }
  return null;
}

/**
 * Resolves patient age in completed years from `editorRecord.tuoi` or local-calendar `ngaySinh` fallback.
 *
 * @param {unknown} editorRecord
 * @param {Date} [nowDate]
 * @returns {number | null}
 */
export function resolvePatientAge(editorRecord, nowDate = new Date()) {
  if (!isPlainObject(editorRecord)) {
    return null;
  }

  const rawTuoi = editorRecord.tuoi;
  if (typeof rawTuoi === "number") {
    if (Number.isSafeInteger(rawTuoi) && rawTuoi >= 0) {
      return rawTuoi;
    }
  } else if (typeof rawTuoi === "string") {
    const trimmedTuoi = rawTuoi.trim();
    if (NON_NEGATIVE_INT_STRING_REGEX.test(trimmedTuoi)) {
      const parsed = Number(trimmedTuoi);
      if (Number.isSafeInteger(parsed) && parsed >= 0) {
        return parsed;
      }
    }
  }

  if (typeof editorRecord.ngaySinh !== "string") {
    return null;
  }
  const match = ISO_DATE_PREFIX_REGEX.exec(editorRecord.ngaySinh.trim());
  if (!match) {
    return null;
  }

  const birthYear = Number(match[1]);
  const birthMonth = Number(match[2]);
  const birthDay = Number(match[3]);
  if (!isValidCalendarYmd(birthYear, birthMonth, birthDay)) {
    return null;
  }

  const refDate =
    nowDate instanceof Date && !Number.isNaN(nowDate.getTime()) ? nowDate : new Date();
  const currentYear = refDate.getFullYear();
  const currentMonth = refDate.getMonth() + 1;
  const currentDay = refDate.getDate();

  if (
    birthYear > currentYear ||
    (birthYear === currentYear &&
      (birthMonth > currentMonth || (birthMonth === currentMonth && birthDay > currentDay)))
  ) {
    return null;
  }

  let age = currentYear - birthYear;
  if (currentMonth < birthMonth || (currentMonth === birthMonth && currentDay < birthDay)) {
    age -= 1;
  }
  return age >= 0 ? age : null;
}

function randomIntInclusive(u, min, max) {
  return min + Math.floor(u * (max - min + 1));
}

/**
 * Generates inclusive random physiological vitals for `chiSoSong` using an injectable RNG.
 *
 * @param {() => number} [rng]
 * @returns {{ mach: number, nhietDo: number, huyetApTamThu: number, huyetApTamTruong: number, nhipTho: number }}
 */
export function generateRandomMucAVitals(rng = Math.random) {
  const resolveRandom = typeof rng === "function" ? rng : Math.random;
  const raw = Number(resolveRandom());
  const u = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 0.999999999999) : 0;

  return {
    mach: randomIntInclusive(u, MUC_A_VITAL_RANGES.mach.min, MUC_A_VITAL_RANGES.mach.max),
    nhietDo: Number(
      (
        MUC_A_VITAL_RANGES.nhietDo.min +
        Math.floor(u * 6) * MUC_A_VITAL_RANGES.nhietDo.step
      ).toFixed(1)
    ),
    huyetApTamThu: randomIntInclusive(
      u,
      MUC_A_VITAL_RANGES.huyetApTamThu.min,
      MUC_A_VITAL_RANGES.huyetApTamThu.max
    ),
    huyetApTamTruong: randomIntInclusive(
      u,
      MUC_A_VITAL_RANGES.huyetApTamTruong.min,
      MUC_A_VITAL_RANGES.huyetApTamTruong.max
    ),
    nhipTho: randomIntInclusive(
      u,
      MUC_A_VITAL_RANGES.nhipTho.min,
      MUC_A_VITAL_RANGES.nhipTho.max
    ),
  };
}

/**
 * Builds the escaped `1. Quá trình bệnh lý:` (`quaTrinhBenhLy`) EMR string.
 *
 * @param {unknown} reasonText
 * @returns {string}
 */
export function buildQuaTrinhBenhLy(reasonText) {
  const lowerReason = lowerFirstGraphemeVi(stripTrailingPeriods(reasonText));
  return escapeHtmlForEmr(
    `Theo bệnh nhân kể lại, bệnh nhân bị ${lowerReason} từ lâu. Chưa điều trị gì đợt này vào Bệnh viện Việt Đức khám và điều trị. `
  );
}

/**
 * Renders the exact 6-line `tomtatBA.txt` template for `5. Tóm tắt bệnh án:` (`tomTatBenhAn`).
 *
 * @param {{ genderText?: unknown, age?: unknown, reasonText?: unknown, ngoaiKhoaText?: unknown }} [input]
 * @returns {string}
 */
export function buildTomTatBenhAn({
  genderText,
  age,
  reasonText,
  ngoaiKhoaText,
} = {}) {
  const lowerReason = lowerFirstGraphemeVi(stripTrailingPeriods(reasonText));
  const safeGender = escapeHtmlForEmr(String(genderText ?? "").trim());
  const safeAge = escapeHtmlForEmr(String(age ?? "").trim());
  const safeReason = escapeHtmlForEmr(lowerReason);
  const safeNgoaiKhoa = formatPlainTextToEmrHtml(String(ngoaiKhoaText ?? "").trim());

  return [
    `Bệnh nhân ${safeGender} ${safeAge} tuổi, vào viện với lí do ${safeReason}. Khám thấy:`,
    "Bệnh nhân tỉnh, da niêm mạc hồng",
    "Không sốt",
    safeNgoaiKhoa,
    "Tim đều, T1, T2 rõ",
    "Phổi không ran, thông khí tốt",
  ].join("<br>");
}

/**
 * Builds the `GET /api/his/v1/nb-benh-an-muc-a/{id}?...` URL matching live HIS Editor requests.
 *
 * @param {string | number} patientId
 * @param {object | null} [formMeta]
 * @param {string} [apiOrigin]
 * @returns {string}
 */
export function buildMucAEditorGetUrl(
  patientId,
  formMeta = null,
  apiOrigin = HIS_API_ORIGIN
) {
  const normalizedPatientId = normalizeRequiredIdString(patientId, "patientId");
  const resolvedOrigin = normalizeApiOrigin(apiOrigin);
  const maPhieu = normalizeOptionalText(formMeta?.maPhieu) ?? MUC_A_FORM_CODE;
  const baoCaoId = String(formMeta?.baoCaoId ?? MUC_A_REPORT_ID);
  const kySo = String(formMeta?.kySo ?? COVER_SHEET_EDITOR_QUERY_DEFAULTS.kySo);
  const khongIn = String(formMeta?.khongIn ?? COVER_SHEET_EDITOR_QUERY_DEFAULTS.khongIn);

  const query = new URLSearchParams({
    maManHinh: COVER_SHEET_EDITOR_QUERY_DEFAULTS.maManHinh,
    maViTri: COVER_SHEET_EDITOR_QUERY_DEFAULTS.maViTri,
    chiDinhTuLoaiDichVu: COVER_SHEET_EDITOR_QUERY_DEFAULTS.chiDinhTuLoaiDichVu,
    kySo,
    maPhieuKy: maPhieu,
    nbDotDieuTriId: normalizedPatientId,
    baoCaoId,
    khongIn,
  });

  return `${resolvedOrigin}/${MUC_A_API_PATH}/${encodeURIComponent(normalizedPatientId)}?${query.toString()}`;
}

/**
 * Builds the `PUT /api/his/v1/nb-benh-an-muc-a/{id}` payload with clinical defaults,
 * derived narratives, nested `chiSoSong` vitals, and HIS submission metadata.
 *
 * @param {{
 *   editorRecord: Record<string, unknown>,
 *   patientId: string | number,
 *   formMeta?: object | null,
 *   ngoaiKhoaText: string,
 *   reasonText?: string | null,
 *   vitals?: object | null,
 *   nowDate?: Date,
 *   rng?: () => number
 * }} input
 */
export function buildMucAPutPayload({
  editorRecord,
  patientId,
  formMeta = null,
  ngoaiKhoaText,
  reasonText = null,
  vitals = null,
  nowDate = new Date(),
  rng = Math.random,
} = {}) {
  if (!isPlainObject(editorRecord)) {
    throw createCodedError("INVALID_INPUT", "editorRecord must be a plain object.");
  }

  const normalizedPatientId = normalizeRequiredIdString(patientId, "patientId");
  const trimmedNgoaiKhoa = typeof ngoaiKhoaText === "string" ? ngoaiKhoaText.trim() : "";
  if (!trimmedNgoaiKhoa) {
    throw createCodedError("INVALID_INPUT", "Vui lòng nhập nội dung 2. Bệnh ngoại khoa.");
  }

  const resolvedReason =
    normalizeOptionalText(reasonText) ?? extractReasonFromNgoaiKhoa(trimmedNgoaiKhoa);
  if (!resolvedReason) {
    throw createCodedError("INVALID_INPUT", "Không xác định được I. Lý do vào viện.");
  }
  if (resolvedReason.length > MUC_A_REASON_MAX_LENGTH) {
    throw createCodedError(
      "INVALID_INPUT",
      `Lý do vào viện không được vượt quá ${MUC_A_REASON_MAX_LENGTH} ký tự.`
    );
  }

  const genderText = resolvePatientGenderText(editorRecord);
  const age = resolvePatientAge(editorRecord, nowDate);
  if (genderText === null || age === null) {
    throw createCodedError(
      "MISSING_PATIENT_DEMOGRAPHICS",
      "Thiếu thông tin giới tính hoặc tuổi/ngày sinh của bệnh nhân trên HIS."
    );
  }

  const resolvedVitals = isPlainObject(vitals)
    ? cloneJsonSafe(vitals)
    : generateRandomMucAVitals(rng);

  const payload = cloneJsonSafe(editorRecord);
  delete payload.id;

  Object.assign(payload, MUC_A_DEFAULT_FIELDS);

  const formattedNgoaiKhoa = formatPlainTextToEmrHtml(trimmedNgoaiKhoa);
  payload.lyDoDenKham = escapeHtmlForEmr(resolvedReason);
  payload.quaTrinhBenhLy = buildQuaTrinhBenhLy(resolvedReason);
  payload.ngoaiKhoa = formattedNgoaiKhoa;
  payload.thanKinh = formattedNgoaiKhoa;
  payload.tomTatBenhAn = buildTomTatBenhAn({
    genderText,
    age,
    reasonText: resolvedReason,
    ngoaiKhoaText: trimmedNgoaiKhoa,
  });

  const existingChiSoSong = isPlainObject(editorRecord.chiSoSong)
    ? cloneJsonSafe(editorRecord.chiSoSong)
    : {};
  payload.chiSoSong = {
    canNang: existingChiSoSong.canNang ?? null,
    chieuCao: existingChiSoSong.chieuCao ?? null,
    bmi: existingChiSoSong.bmi ?? null,
    hoTro: existingChiSoSong.hoTro ?? null,
    thoiGian: existingChiSoSong.thoiGian ?? null,
    ...existingChiSoSong,
    mach: resolvedVitals.mach,
    nhietDo: resolvedVitals.nhietDo,
    huyetApTamThu: resolvedVitals.huyetApTamThu,
    huyetApTamTruong: resolvedVitals.huyetApTamTruong,
    nhipTho: resolvedVitals.nhipTho,
  };

  payload.baoCaoId = String(formMeta?.baoCaoId ?? MUC_A_REPORT_ID);
  payload.chiDinhTuLoaiDichVu = COVER_SHEET_EDITOR_QUERY_DEFAULTS.chiDinhTuLoaiDichVu;
  payload.khongIn = String(formMeta?.khongIn ?? COVER_SHEET_EDITOR_QUERY_DEFAULTS.khongIn);
  payload.kySo = String(formMeta?.kySo ?? COVER_SHEET_EDITOR_QUERY_DEFAULTS.kySo);
  payload.maManHinh = COVER_SHEET_EDITOR_QUERY_DEFAULTS.maManHinh;
  payload.maPhieuKy = normalizeOptionalText(formMeta?.maPhieu) ?? MUC_A_FORM_CODE;
  payload.maViTri = COVER_SHEET_EDITOR_QUERY_DEFAULTS.maViTri;
  payload.nbDotDieuTriId = normalizedPatientId;
  payload.duLieu1 = isPlainObject(editorRecord.duLieu1)
    ? cloneJsonSafe(editorRecord.duLieu1)
    : { thanhTien: null };

  return {
    payload,
    vitals: resolvedVitals,
    resolvedReason,
    genderText,
    age,
  };
}

/**
 * Flattens 1-level plain-object properties (`${parentKey}_${childKey}`) into `duLieu`
 * for Mục A (`P123`) `POST /api/his/v1/nv-lich-su-ky/trinh-ky`, omitting `uniqKey`,
 * filtering prototype-pollution keys at both top-level and child-level, enforcing numeric
 * `baoCaoId`, and ensuring `duLieu1: { thanhTien: null }`.
 *
 * @param {Record<string, unknown>} savedMucAData
 * @param {{ cloneInput?: boolean }} [options]
 * @returns {Record<string, unknown>}
 */
export function flattenMucADuLieu(savedMucAData, { cloneInput = true } = {}) {
  if (!isPlainObject(savedMucAData)) {
    throw new Error("savedMucAData must be a plain object.");
  }

  const duLieu = {};
  const plainObjectKeys = [];
  for (const [key, value] of Object.entries(savedMucAData)) {
    if (UNSAFE_OBJECT_KEYS.has(key) || key === "uniqKey") {
      continue;
    }
    const resolved = cloneInput ? cloneJsonSafe(value) : value;
    duLieu[key] = resolved;
    if (key !== "duLieu1" && isPlainObject(resolved)) {
      plainObjectKeys.push(key);
    }
  }

  for (const key of plainObjectKeys) {
    for (const [childKey, childVal] of Object.entries(duLieu[key])) {
      if (UNSAFE_OBJECT_KEYS.has(childKey)) {
        continue;
      }
      duLieu[`${key}_${childKey}`] = childVal;
    }
  }

  const rawBaoCaoId = Number(savedMucAData.baoCaoId ?? MUC_A_REPORT_ID);
  duLieu.baoCaoId =
    Number.isFinite(rawBaoCaoId) && rawBaoCaoId > 0 ? rawBaoCaoId : MUC_A_REPORT_ID;
  if (!(isPlainObject(duLieu.duLieu1) && Object.hasOwn(duLieu.duLieu1, "thanhTien"))) {
    duLieu.duLieu1 = { thanhTien: null };
  }

  return duLieu;
}

/**
 * Builds the `POST /api/his/v1/nv-lich-su-ky/trinh-ky` Level-1 signing payload for Mục A (`P123`).
 *
 * @param {{
 *   duLieu?: Record<string, unknown>,
 *   savedMucAData?: Record<string, unknown>,
 *   patientId: string | number,
 *   formMeta?: object | null,
 *   nguoiKyId: number | string,
 *   cloneInput?: boolean
 * }} [input]
 */
export function buildMucATrinhKyPayload({
  duLieu,
  savedMucAData,
  patientId,
  formMeta = null,
  nguoiKyId,
  cloneInput = true,
} = {}) {
  const normalizedPatientId = normalizeRequiredIdString(patientId, "patientId");
  const validatedSignerId = parsePositiveInteger(nguoiKyId);
  if (validatedSignerId === null) {
    throw new Error("Invalid nguoiKyId: expected a positive finite integer.");
  }

  const rawBaoCaoId = Number(formMeta?.baoCaoId ?? MUC_A_REPORT_ID);
  const baoCaoId =
    Number.isFinite(rawBaoCaoId) && rawBaoCaoId > 0 ? rawBaoCaoId : MUC_A_REPORT_ID;
  const soPhieu = normalizeOptionalText(formMeta?.soPhieu) ?? normalizedPatientId;

  const resolvedDuLieu = isPlainObject(duLieu)
    ? cloneInput
      ? cloneJsonSafe(duLieu)
      : duLieu
    : flattenMucADuLieu(savedMucAData, { cloneInput });

  return {
    baoCaoId,
    soPhieu,
    nbDotDieuTriId: normalizedPatientId,
    khoaChiDinhId: null,
    khoaThucHienId: null,
    chuKySo: MUC_A_SIGN_LEVEL,
    viTri: MUC_A_SIGN_POSITION,
    nguoiKyId: validatedSignerId,
    duLieu: resolvedDuLieu,
  };
}
