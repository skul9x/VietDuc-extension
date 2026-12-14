import {
  CLINIC_DEFAULT_CONSULTATION_DEPARTMENT,
  CONSULTATION_LEVEL_DEPARTMENT_CODE,
  CONSULTATION_PROGNOSIS_SEVERE_CODE,
  CONSULTATION_TYPE_SURGICAL_CODE,
  DEFAULT_CONSULTATION_STAFF,
  EXTRACT_FORM_CODE,
  EXTRACT_LEVEL1_DIGITAL_SIGNED_STATE,
  EXTRACT_LEVEL2_SIGN_LEVEL,
  EXTRACT_REPORT_CODE,
  EXTRACT_REPORT_ID,
} from "./constants.js";
import { cloneJsonSafe, isPlainObject } from "./cover-sheet-domain.js";
import { formatDoctorDisplay } from "./discharge-domain.js";

export {
  computeP205L2QueueDisplay,
  getP205L2BatchStateStorageKey,
  getP205L2QueueStorageKey,
  removeP205L2QueueItem,
  sanitizeP205L2BatchState,
  sanitizeP205L2Queue,
  sanitizeP205L2QueueItem,
  upsertP205L2Queue,
} from "./ui-helpers.js";

const VIETNAM_TIMEZONE = "Asia/Bangkok";
const VIETNAM_DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: VIETNAM_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const HIS_CALENDAR_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/;
const HIS_DMY_DATE_REGEX = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const MAX_VALID_AGE_YEARS = 130;

export const CONSULTATION_SELECT_DEFAULTS = Object.freeze({
  capHoiChan: Object.freeze({
    codeValue: CONSULTATION_LEVEL_DEPARTMENT_CODE,
    text: "Hội chẩn khoa",
    matchAliases: Object.freeze(["Hội chẩn khoa"]),
  }),
  tienLuong: Object.freeze({
    codeValue: CONSULTATION_PROGNOSIS_SEVERE_CODE,
    text: "Nặng",
    matchAliases: Object.freeze(["Nặng"]),
  }),
  loaiHoiChan: Object.freeze({
    codeValue: CONSULTATION_TYPE_SURGICAL_CODE,
    text: "Hội chẩn thông qua mổ",
    matchAliases: Object.freeze(["Hội chẩn thông qua mổ"]),
  }),
  loaiPt: Object.freeze({
    text: "Theo yêu cầu",
    matchAliases: Object.freeze(["Theo yêu cầu"]),
  }),
});

export const CONSULTATION_TEXT_TEMPLATES = Object.freeze({
  xetNghiem: "Các xét nghiệm trong giới hạn bình thường",
  ketQuaXqClvtNguc: ".................",
  chanDoanTruocPt: ".................",
  phuongPhapPt: "Phẫu thuật .................",
  yKienThongQuaMo: ".................",
  ketQuaLamSang: "xét nghiệm cơ bản",
});

export const CONSULTATION_FIELD_SPECS = Object.freeze([
  // Phase A — Ordered trigger selects before async surgical DOM swap
  Object.freeze({
    key: "capHoiChan",
    phase: "trigger",
    order: 1,
    controlType: "single_select",
    codeValue: CONSULTATION_SELECT_DEFAULTS.capHoiChan.codeValue,
    text: CONSULTATION_SELECT_DEFAULTS.capHoiChan.text,
    matchAliases: CONSULTATION_SELECT_DEFAULTS.capHoiChan.matchAliases,
    labelAliases: Object.freeze(["Cấp hội chẩn"]),
    exactMatch: true,
  }),
  Object.freeze({
    key: "tienLuong",
    phase: "trigger",
    order: 2,
    controlType: "single_select",
    codeValue: CONSULTATION_SELECT_DEFAULTS.tienLuong.codeValue,
    text: CONSULTATION_SELECT_DEFAULTS.tienLuong.text,
    matchAliases: CONSULTATION_SELECT_DEFAULTS.tienLuong.matchAliases,
    labelAliases: Object.freeze(["Tiên lượng"]),
    exactMatch: true,
  }),
  Object.freeze({
    key: "loaiHoiChan",
    phase: "trigger",
    order: 3,
    controlType: "single_select",
    codeValue: CONSULTATION_SELECT_DEFAULTS.loaiHoiChan.codeValue,
    text: CONSULTATION_SELECT_DEFAULTS.loaiHoiChan.text,
    matchAliases: CONSULTATION_SELECT_DEFAULTS.loaiHoiChan.matchAliases,
    labelAliases: Object.freeze(["Loại hội chẩn"]),
    triggersFormSwap: true,
    exactMatch: true,
  }),

  // Phase B — Header & 2-column surgical controls (located AFTER DOM swap)
  Object.freeze({
    key: "moiKhoaHoiChan",
    phase: "body",
    order: 4,
    controlType: "multi_select",
    labelAliases: Object.freeze(["Mời khoa hội chẩn"]),
  }),
  Object.freeze({
    key: "chuTri",
    phase: "body",
    order: 5,
    controlType: "single_select",
    labelAliases: Object.freeze(["Chủ trì"]),
  }),
  Object.freeze({
    key: "thuKy",
    phase: "body",
    order: 6,
    controlType: "single_select",
    labelAliases: Object.freeze(["Thư ký"]),
  }),
  Object.freeze({
    key: "ptvChinh",
    phase: "body",
    order: 7,
    controlType: "single_select",
    labelAliases: Object.freeze([
      "13. Phẫu thuật viên chính",
      "Phẫu thuật viên chính",
      "PTV chính",
    ]),
  }),
  Object.freeze({
    key: "loaiPt",
    phase: "body",
    order: 8,
    controlType: "single_select",
    text: CONSULTATION_SELECT_DEFAULTS.loaiPt.text,
    matchAliases: CONSULTATION_SELECT_DEFAULTS.loaiPt.matchAliases,
    labelAliases: Object.freeze(["12. Loại PT", "Loại PT"]),
    exactMatch: true,
  }),
  Object.freeze({
    key: "truocPt",
    phase: "body",
    order: 9,
    controlType: "textarea",
    labelAliases: Object.freeze([
      "2. Tóm tắt tình trạng trước mổ",
      "Tóm tắt tình trạng trước mổ",
      "Tóm tắt trước phẫu thuật",
    ]),
  }),
  Object.freeze({
    key: "xetNghiem",
    phase: "body",
    order: 10,
    controlType: "textarea",
    labelAliases: Object.freeze(["3. Xét nghiệm", "Xét nghiệm"]),
  }),
  Object.freeze({
    key: "ketQuaXqClvtNguc",
    phase: "body",
    order: 11,
    controlType: "textarea",
    labelAliases: Object.freeze([
      "4. Hình ảnh X-quang, CT-Scanner",
      "Hình ảnh X-quang, CT-Scanner",
      "Kết quả XQ, CLVT ngực",
      "XQ/CLVT ngực",
    ]),
  }),
  Object.freeze({
    key: "chanDoanTruocPt",
    phase: "body",
    order: 12,
    controlType: "textarea",
    labelAliases: Object.freeze([
      "2. Chẩn đoán trước Phẫu thuật",
      "Chẩn đoán trước phẫu thuật",
    ]),
  }),
  Object.freeze({
    key: "phuongPhapPt",
    phase: "body",
    order: 13,
    controlType: "textarea",
    labelAliases: Object.freeze([
      "4. Dự kiến phương pháp phẫu thuật",
      "Dự kiến phương pháp phẫu thuật",
      "Phương pháp phẫu thuật",
    ]),
  }),
  Object.freeze({
    key: "yKienThongQuaMo",
    phase: "body",
    order: 14,
    controlType: "textarea",
    labelAliases: Object.freeze([
      "11. Ý kiến thông qua duyệt mổ",
      "Ý kiến thông qua duyệt mổ",
      "Ý kiến thông qua mổ",
    ]),
  }),

  // Optional "Hội chẩn thường"-only controls (silently skipped when absent after surgical swap)
  Object.freeze({
    key: "ketQuaLamSang",
    phase: "body",
    order: 15,
    controlType: "textarea",
    optional: true,
    fillMode: "if_empty_only",
    labelAliases: Object.freeze(["Kết quả lâm sàng"]),
  }),
  Object.freeze({
    key: "tienSuBanThan",
    phase: "body",
    order: 16,
    controlType: "textarea",
    optional: true,
    fillMode: "if_empty_only",
    labelAliases: Object.freeze(["Tiền sử bản thân"]),
  }),
  Object.freeze({
    key: "tienSuGiaDinh",
    phase: "body",
    order: 17,
    controlType: "textarea",
    optional: true,
    fillMode: "if_empty_only",
    labelAliases: Object.freeze(["Tiền sử gia đình"]),
  }),
  Object.freeze({
    key: "toanThan",
    phase: "body",
    order: 18,
    controlType: "textarea",
    optional: true,
    fillMode: "if_empty_only",
    labelAliases: Object.freeze(["Toàn thân"]),
  }),
  Object.freeze({
    key: "cacBoPhan",
    phase: "body",
    order: 19,
    controlType: "textarea",
    optional: true,
    fillMode: "if_empty_only",
    labelAliases: Object.freeze(["Các bộ phận"]),
  }),
]);

export const EXTRACT_MINUTES_SPEC = Object.freeze({
  maPhieu: EXTRACT_FORM_CODE,
  maBaoCao: EXTRACT_REPORT_CODE,
  baoCaoId: EXTRACT_REPORT_ID,
  loaiBieuMau: 10,
  signLevel: 1,
  signRoleLabel: "THƯ KÝ",
  permissionCode: "QK003",
  quyenKyId: 3,
});

function normalizeOptionalText(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed !== "" ? trimmed : null;
}

function parsePositiveInteger(rawValue) {
  if (typeof rawValue === "number") {
    return Number.isSafeInteger(rawValue) && rawValue > 0 ? rawValue : null;
  }
  if (typeof rawValue === "string") {
    const trimmed = rawValue.trim();
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function toCandidateRecords(source) {
  if (Array.isArray(source)) {
    return source.filter((item) => isPlainObject(item));
  }
  if (!isPlainObject(source)) {
    return [];
  }
  const candidates = [];
  if (isPlainObject(source.noiTru)) {
    candidates.push(source.noiTru);
  }
  if (isPlainObject(source.dotDieuTri)) {
    candidates.push(source.dotDieuTri);
  }
  if (isPlainObject(source.macDinh)) {
    candidates.push(source.macDinh);
  }
  if (candidates.length === 0) {
    candidates.push(source);
  } else {
    candidates.push(source);
  }
  return candidates;
}

function parseGenderText(rawGender) {
  if (rawGender === 1 || rawGender === "1") {
    return "Nam";
  }
  if (rawGender === 2 || rawGender === "2") {
    return "Nữ";
  }
  if (typeof rawGender !== "string") {
    return null;
  }

  const trimmed = rawGender.trim();
  if (!trimmed) {
    return null;
  }

  // Check female markers before male markers because "female" contains "male".
  if (/(?:nữ|nu|female)/i.test(trimmed) || /^f$/i.test(trimmed)) {
    return "Nữ";
  }
  if (/(?:nam|male)/i.test(trimmed) || /^m$/i.test(trimmed)) {
    return "Nam";
  }
  return null;
}

function getVietnamCalendarDate(nowMs = Date.now()) {
  const epochMs =
    nowMs instanceof Date
      ? nowMs.getTime()
      : typeof nowMs === "number" && Number.isFinite(nowMs)
        ? nowMs
        : Date.now();
  const partMap = Object.create(null);
  for (const part of VIETNAM_DATE_FORMATTER.formatToParts(new Date(epochMs))) {
    if (part.type !== "literal") {
      partMap[part.type] = Number(part.value);
    }
  }
  return {
    year: partMap.year,
    month: partMap.month,
    day: partMap.day,
  };
}

function isValidYmd(year, month, day) {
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

function parseBirthDateYmd(rawBirthDate) {
  if (typeof rawBirthDate !== "string") {
    return null;
  }
  const trimmed = rawBirthDate.trim();
  if (!trimmed) {
    return null;
  }

  // Convert non-+07:00 ISO instants with explicit Z or non-+07 offset into Asia/Bangkok calendar date.
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed) && !/\+07:?00$/i.test(trimmed)) {
    const parsedMs = Date.parse(trimmed);
    if (Number.isFinite(parsedMs)) {
      return getVietnamCalendarDate(parsedMs);
    }
  }

  const ymdMatch = trimmed.match(HIS_CALENDAR_DATE_REGEX);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    const day = Number(ymdMatch[3]);
    return isValidYmd(year, month, day) ? { year, month, day } : null;
  }

  const dmyMatch = trimmed.match(HIS_DMY_DATE_REGEX);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    return isValidYmd(year, month, day) ? { year, month, day } : null;
  }

  return null;
}

function parseExplicitAgeYears(rawAge) {
  if (rawAge === null || rawAge === undefined || rawAge === "") {
    return null;
  }
  const num =
    typeof rawAge === "number"
      ? rawAge
      : typeof rawAge === "string" && /^\d+$/.test(rawAge.trim())
        ? Number(rawAge.trim())
        : Number.NaN;
  if (!Number.isInteger(num) || num < 0 || num > MAX_VALID_AGE_YEARS) {
    return null;
  }
  return num;
}

function computeAgeFromBirthDate(rawBirthDate, nowMs) {
  const birth = parseBirthDateYmd(rawBirthDate);
  if (!birth) {
    return null;
  }
  const today = getVietnamCalendarDate(nowMs);
  let age = today.year - birth.year;
  if (today.month < birth.month || (today.month === birth.month && today.day < birth.day)) {
    age -= 1;
  }
  if (!Number.isInteger(age) || age < 0 || age > MAX_VALID_AGE_YEARS) {
    return null;
  }
  return age;
}

/**
 * Formats patient biological gender and age into the clinical consultation header phrase.
 *
 * @param {"Nam" | "Nữ" | null} genderText
 * @param {number | null} ageYears
 * @returns {string}
 */
export function formatDemographicPhrase(genderText, ageYears) {
  const hasGender = genderText === "Nam" || genderText === "Nữ";
  const hasAge =
    typeof ageYears === "number" &&
    Number.isInteger(ageYears) &&
    ageYears >= 0 &&
    ageYears <= MAX_VALID_AGE_YEARS;

  if (hasGender && hasAge) {
    return `${genderText} ${ageYears} tuổi`;
  }
  if (hasGender) {
    return genderText;
  }
  if (hasAge) {
    return `${ageYears} tuổi`;
  }
  return "...... tuổi";
}

/**
 * Extracts patient gender (`"Nam"` / `"Nữ"` / `null`), age in years (`0..130`), and
 * formatted clinical phrase from HIS `noi-tru/{id}`, `nb-dot-dieu-tri/{id}`, or `mac-dinh` payloads.
 *
 * @param {object | Array<object> | null | undefined} patientSource
 * @param {{ nowMs?: number | Date }} [options]
 * @returns {{ genderText: "Nam" | "Nữ" | null, ageYears: number | null, phrase: string }}
 */
export function extractPatientDemographics(patientSource, options = {}) {
  const records = toCandidateRecords(patientSource);
  let genderText = null;
  let ageYears = null;
  let zeroAgeCandidate = null;
  let birthDateCandidate = null;

  for (const record of records) {
    if (!genderText) {
      genderText = parseGenderText(record.gioiTinh ?? record.tenGioiTinh ?? record.phai);
    }
    if (ageYears === null) {
      const explicit = parseExplicitAgeYears(record.tuoi);
      if (explicit !== null) {
        if (explicit > 0) {
          ageYears = explicit;
        } else if (zeroAgeCandidate === null) {
          zeroAgeCandidate = 0;
        }
      }
    }
    if (!birthDateCandidate) {
      birthDateCandidate =
        normalizeOptionalText(record.ngaySinh) ?? normalizeOptionalText(record.ngaySinh2);
    }
  }

  if (ageYears === null && birthDateCandidate) {
    ageYears = computeAgeFromBirthDate(birthDateCandidate, options?.nowMs);
  }
  if (ageYears === null && zeroAgeCandidate === 0) {
    ageYears = 0;
  }

  return {
    genderText,
    ageYears,
    phrase: formatDemographicPhrase(genderText, ageYears),
  };
}

/**
 * Extracts the patient's current inpatient department for `Mời khoa hội chẩn *`
 * from `noi-tru/{id}` (`khoaNbId`, `maKhoaNb`, `tenKhoaNb`, `khoaNbVietTat`)
 * with `nb-dot-dieu-tri/{id}` (`khoa`) fallback.
 *
 * @param {object | Array<object> | null | undefined} patientSource
 * @returns {{ id: number | null, code: string | null, name: string | null, shortName: string | null } | null}
 */
export function extractPatientDepartment(patientSource) {
  const records = toCandidateRecords(patientSource);
  let id = null;
  let code = null;
  let name = null;
  let shortName = null;

  for (const record of records) {
    const khoaObj = isPlainObject(record.khoa) ? record.khoa : null;
    if (id === null) {
      id =
        parsePositiveInteger(record.khoaNbId) ??
        parsePositiveInteger(khoaObj?.id) ??
        parsePositiveInteger(record.khoaId) ??
        parsePositiveInteger(record.khoaHoiChanId);
    }
    if (code === null) {
      code = normalizeOptionalText(record.maKhoaNb) ?? normalizeOptionalText(khoaObj?.ma);
    }
    if (name === null) {
      name = normalizeOptionalText(record.tenKhoaNb) ?? normalizeOptionalText(khoaObj?.ten);
    }
    if (shortName === null) {
      shortName =
        normalizeOptionalText(record.khoaNbVietTat) ?? normalizeOptionalText(khoaObj?.vietTat);
    }
  }

  if (id === null && code === null && name === null && shortName === null) {
    return null;
  }

  return { id, code, name, shortName };
}

/**
 * Resolves the consultation department for `Mời khoa hội chẩn *`, forcing
 * `TRUNG TÂM PHẪU THUẬT CỘT SỐNG` (`id: 180`) on `clinic_consultation` routes
 * or outpatient records (`noiTru === false`).
 *
 * @param {{ patientSource?: object | Array<object> | null, routeType?: string | null }} [input]
 * @returns {{ id: number | null, code: string | null, name: string | null, shortName: string | null } | null}
 */
export function resolveConsultationDepartment({ patientSource = null, routeType = null } = {}) {
  const isOutpatient =
    routeType === "clinic_consultation" ||
    toCandidateRecords(patientSource).some((record) => record.noiTru === false);
  if (isOutpatient) {
    return { ...CLINIC_DEFAULT_CONSULTATION_DEPARTMENT };
  }
  return extractPatientDepartment(patientSource);
}

function extractStaffCatalogRows(staffCatalog) {
  if (Array.isArray(staffCatalog?.data)) {
    return staffCatalog.data.filter((item) => isPlainObject(item));
  }
  if (Array.isArray(staffCatalog)) {
    return staffCatalog.filter((item) => isPlainObject(item));
  }
  return [];
}

function findCatalogByCode(rows, code) {
  const target = normalizeOptionalText(code)?.toLowerCase();
  if (!target) {
    return null;
  }
  return (
    rows.find((row) => normalizeOptionalText(row.ma)?.toLowerCase() === target) ?? null
  );
}

function findCatalogById(rows, nhanVienId) {
  const targetId = parsePositiveInteger(nhanVienId);
  if (targetId === null) {
    return null;
  }
  return rows.find((row) => parsePositiveInteger(row.id) === targetId) ?? null;
}

function buildUniqueSearchQueries(candidates) {
  const seen = new Set();
  const queries = [];
  for (const raw of candidates) {
    const text = normalizeOptionalText(raw);
    if (!text) {
      continue;
    }
    const key = text.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    queries.push(text);
  }
  return queries;
}

function buildConfiguredRole({ rawCode, rawName, defaultCode, defaultName, catalogRows }) {
  const explicitCode = normalizeOptionalText(rawCode);
  const code = explicitCode ?? defaultCode;
  const catalogMatch = findCatalogByCode(catalogRows, code);
  const explicitName = normalizeOptionalText(rawName);
  const name =
    explicitName ??
    normalizeOptionalText(catalogMatch?.ten) ??
    (code === defaultCode ? defaultName : "");
  const nhanVienId = parsePositiveInteger(catalogMatch?.id);
  const display = formatDoctorDisplay(code, name);

  return {
    code,
    name,
    nhanVienId,
    display,
    searchQueries: buildUniqueSearchQueries([display, code, name]),
  };
}

/**
 * Resolves `chuTri` ("Chủ trì *"), `ptvChinh` ("13. Phẫu thuật viên chính *"), and
 * `thuKy` ("Thư ký *") from settings, logged-in JWT signer claims, and optional HIS staff catalog.
 *
 * @param {{
 *   settings?: object | null,
 *   jwtSigner?: { nhanVienId?: number | null, userName?: string | null, fullName?: string | null, displayLabel?: string | null } | null,
 *   staffCatalog?: object | Array<object> | null
 * }} [input]
 * @returns {{
 *   chuTri: { code: string, name: string, nhanVienId: number | null, display: string, searchQueries: string[] },
 *   ptvChinh: { code: string, name: string, nhanVienId: number | null, display: string, searchQueries: string[] },
 *   thuKy: { code: string, name: string, nhanVienId: number | null, display: string, searchQueries: string[], source: "settings" | "catalog" | "jwt" | "none" }
 * }}
 */
export function resolveConsultationStaff({ settings, jwtSigner, staffCatalog } = {}) {
  const catalogRows = extractStaffCatalogRows(staffCatalog);

  const chuTri = buildConfiguredRole({
    rawCode: settings?.consultationChairCode,
    rawName: settings?.consultationChairName,
    defaultCode: DEFAULT_CONSULTATION_STAFF.chairCode,
    defaultName: DEFAULT_CONSULTATION_STAFF.chairName,
    catalogRows,
  });

  const ptvChinh = buildConfiguredRole({
    rawCode: settings?.consultationSurgeonCode,
    rawName: settings?.consultationSurgeonName,
    defaultCode: DEFAULT_CONSULTATION_STAFF.surgeonCode,
    defaultName: DEFAULT_CONSULTATION_STAFF.surgeonName,
    catalogRows,
  });

  const configuredSecretaryCode = normalizeOptionalText(settings?.consultationSecretaryCode);
  const configuredSecretaryName = normalizeOptionalText(settings?.consultationSecretaryName);

  let thuKy;
  if (configuredSecretaryCode) {
    const matched = findCatalogByCode(catalogRows, configuredSecretaryCode);
    const name = configuredSecretaryName ?? normalizeOptionalText(matched?.ten) ?? "";
    const display = formatDoctorDisplay(configuredSecretaryCode, name);
    thuKy = {
      code: configuredSecretaryCode,
      name,
      nhanVienId: parsePositiveInteger(matched?.id),
      display,
      searchQueries: buildUniqueSearchQueries([display, configuredSecretaryCode, name]),
      source: "settings",
    };
  } else {
    const jwtId = parsePositiveInteger(jwtSigner?.nhanVienId);
    const catalogByJwtId = jwtId !== null ? findCatalogById(catalogRows, jwtId) : null;

    if (catalogByJwtId) {
      const code = normalizeOptionalText(catalogByJwtId.ma) ?? "";
      const name = normalizeOptionalText(catalogByJwtId.ten) ?? "";
      const display = formatDoctorDisplay(code, name);
      thuKy = {
        code,
        name,
        nhanVienId: jwtId,
        display,
        searchQueries: buildUniqueSearchQueries([display, code, name]),
        source: "catalog",
      };
    } else if (jwtSigner && (jwtId !== null || jwtSigner.userName || jwtSigner.fullName)) {
      const code = normalizeOptionalText(jwtSigner.userName) ?? "";
      const name = normalizeOptionalText(jwtSigner.fullName) ?? code;
      const display =
        code && name && code.toLowerCase() !== name.toLowerCase()
          ? `${code} - ${name}`
          : name || code;
      thuKy = {
        code,
        name,
        nhanVienId: jwtId,
        display,
        searchQueries: buildUniqueSearchQueries([display, name, code]),
        source: "jwt",
      };
    } else {
      const name = configuredSecretaryName ?? "";
      thuKy = {
        code: "",
        name,
        nhanVienId: null,
        display: name,
        searchQueries: buildUniqueSearchQueries([name]),
        source: name ? "settings" : "none",
      };
    }
  }

  return { chuTri, ptvChinh, thuKy };
}

/**
 * Generates the clinical summary text for `2. Tóm tắt tình trạng trước mổ *`
 * using clean Vietnamese medical phrasing (`"Tim đều, T1, T2 rõ"`).
 *
 * @param {string} demographicPhrase
 * @returns {string}
 */
export function buildConsultationPreOpSummaryText(demographicPhrase = "...... tuổi") {
  const phrase = normalizeOptionalText(demographicPhrase) ?? "...... tuổi";
  return [
    `Bệnh nhân ${phrase}, vào viện với lí do. Hiện tại khám thấy:`,
    "Bệnh nhân tỉnh, da niêm mạc hồng",
    "Không phù, không sốt",
    "",
    "Tim đều, T1, T2 rõ",
    "Phổi không ran thông khí tốt",
    "Bụng mềm, gan lách không to",
  ].join("\n");
}

/**
 * Builds the complete two-phase Consultation (`Hội chẩn thông qua mổ`) autofill payload
 * containing ordered Phase A trigger specs, Phase B surgical body specs, resolved demographics,
 * department, and clinician roles.
 *
 * @param {{
 *   demographics?: { genderText: "Nam" | "Nữ" | null, ageYears: number | null, phrase: string } | null,
 *   department?: { id: number | null, code: string | null, name: string | null, shortName: string | null } | null,
 *   staff?: ReturnType<typeof resolveConsultationStaff> | null,
 *   patientRecord?: object | Array<object> | null,
 *   settings?: object | null,
 *   jwtSigner?: object | null,
 *   staffCatalog?: object | Array<object> | null,
 *   nowMs?: number | Date
 * }} [input]
 * @returns {object}
 */
export function buildConsultationAutofillPayload(input = {}) {
  const demographics =
    input.demographics && typeof input.demographics.phrase === "string"
      ? input.demographics
      : extractPatientDemographics(input.patientRecord, { nowMs: input.nowMs });

  const department =
    input.department !== undefined
      ? input.department
      : resolveConsultationDepartment({
          patientSource: input.patientRecord,
          routeType: input.routeType,
        });

  const staff =
    input.staff ??
    resolveConsultationStaff({
      settings: input.settings,
      jwtSigner: input.jwtSigner,
      staffCatalog: input.staffCatalog,
    });

  const departmentQueries = department
    ? buildUniqueSearchQueries([department.name, department.shortName, department.code])
    : [];

  const textValueByKey = {
    truocPt: buildConsultationPreOpSummaryText(demographics.phrase),
    xetNghiem: CONSULTATION_TEXT_TEMPLATES.xetNghiem,
    ketQuaXqClvtNguc: CONSULTATION_TEXT_TEMPLATES.ketQuaXqClvtNguc,
    chanDoanTruocPt: CONSULTATION_TEXT_TEMPLATES.chanDoanTruocPt,
    phuongPhapPt: CONSULTATION_TEXT_TEMPLATES.phuongPhapPt,
    yKienThongQuaMo: CONSULTATION_TEXT_TEMPLATES.yKienThongQuaMo,
    ketQuaLamSang: CONSULTATION_TEXT_TEMPLATES.ketQuaLamSang,
    tienSuBanThan: null,
    tienSuGiaDinh: null,
    toanThan: null,
    cacBoPhan: null,
  };

  const triggers = [];
  const bodyFields = [];
  const fields = Object.create(null);
  const fieldPayloads = Object.create(null);

  const orderedSpecs = [...CONSULTATION_FIELD_SPECS].sort((a, b) => a.order - b.order);

  for (const spec of orderedSpecs) {
    let enriched;
    if (spec.phase === "trigger") {
      enriched = {
        ...spec,
        value: spec.text,
        searchQueries: [...spec.matchAliases],
      };
      triggers.push(enriched);
      fieldPayloads[spec.key] = spec.text;
    } else if (spec.key === "moiKhoaHoiChan") {
      enriched = {
        ...spec,
        value: department?.name ?? department?.shortName ?? department?.code ?? "",
        department,
        searchQueries: departmentQueries,
      };
      bodyFields.push(enriched);
      fieldPayloads[spec.key] = departmentQueries;
    } else if (spec.key === "chuTri" || spec.key === "thuKy" || spec.key === "ptvChinh") {
      const role = staff[spec.key];
      enriched = {
        ...spec,
        value: role.display,
        staff: role,
        searchQueries: [...role.searchQueries],
      };
      bodyFields.push(enriched);
      fieldPayloads[spec.key] = role;
    } else if (spec.key === "loaiPt") {
      enriched = {
        ...spec,
        value: spec.text,
        searchQueries: [...spec.matchAliases],
      };
      bodyFields.push(enriched);
      fieldPayloads[spec.key] = spec.text;
    } else {
      const textVal = textValueByKey[spec.key] ?? null;
      enriched = {
        ...spec,
        value: textVal,
      };
      bodyFields.push(enriched);
      fieldPayloads[spec.key] = textVal;
    }

    fields[spec.key] = enriched;
  }

  return {
    demographics,
    department,
    staff,
    triggers,
    bodyFields,
    fields,
    fieldPayloads,
  };
}

function parseSortTimestampMs(rawValue) {
  if (typeof rawValue !== "string" || rawValue.trim() === "") {
    return Number.NEGATIVE_INFINITY;
  }
  const ms = Date.parse(rawValue.trim());
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
}

/**
 * Sorts consultation records from `GET /api/his/v1/nb-bien-ban-hoi-chan` newest-first
 * by `thoiGianThucHien` descending, breaking ties by numeric `id` descending.
 *
 * @param {object | Array<object> | null | undefined} listResponse
 * @returns {Array<object>}
 */
export function sortConsultationsLatestFirst(listResponse) {
  const rawList = Array.isArray(listResponse?.data)
    ? listResponse.data
    : Array.isArray(listResponse)
      ? listResponse
      : [];

  const valid = rawList.filter(
    (item) => isPlainObject(item) && parsePositiveInteger(item.id) !== null
  );

  return valid
    .map((item) => ({
      item,
      timeMs: parseSortTimestampMs(item.thoiGianThucHien),
      numericId: Number(item.id),
    }))
    .sort((a, b) => {
      if (b.timeMs !== a.timeMs) {
        return b.timeMs > a.timeMs ? 1 : -1;
      }
      if (b.numericId !== a.numericId) {
        return b.numericId > a.numericId ? 1 : -1;
      }
      return 0;
    })
    .map((entry) => entry.item);
}

/**
 * Strictly selects `P205` (`trich_bien_ban` / `baoCaoId: 41`) from a consultation
 * `phieu-in/{patientId}?maManHinh=023&maViTri=02301&chiDinhTuDichVuId={id}` payload.
 *
 * @param {unknown} phieuInPayload
 * @returns {{
 *   baoCaoId: number,
 *   maBaoCao: string,
 *   maPhieu: string,
 *   soPhieu: string | null,
 *   soCapKy: number | null,
 *   trangThai: number | null,
 *   lichSuKyId: number | string | null,
 *   dsChuKy: Array<object>,
 *   quyenKyTiepTheoId: number | null
 * } | null}
 */
export function selectExtractMinutesForm(phieuInPayload) {
  if (!isPlainObject(phieuInPayload) || !Array.isArray(phieuInPayload.data)) {
    return null;
  }

  const group = phieuInPayload.data.find(
    (item) =>
      isPlainObject(item) &&
      (item.ma === EXTRACT_FORM_CODE ||
        item.maPhieu === EXTRACT_FORM_CODE ||
        item.maBaoCao === EXTRACT_REPORT_CODE ||
        Number(item.baoCaoId) === EXTRACT_REPORT_ID)
  );

  if (!group) {
    return null;
  }

  const firstForm =
    Array.isArray(group.dsSoPhieu) && isPlainObject(group.dsSoPhieu[0])
      ? group.dsSoPhieu[0]
      : null;

  return {
    baoCaoId: firstForm?.baoCaoId ?? group.baoCaoId ?? EXTRACT_REPORT_ID,
    maBaoCao: firstForm?.maBaoCao ?? group.maBaoCao ?? EXTRACT_REPORT_CODE,
    maPhieu: firstForm?.maPhieu ?? group.ma ?? group.maPhieu ?? EXTRACT_FORM_CODE,
    soPhieu: firstForm?.soPhieu != null ? String(firstForm.soPhieu) : null,
    soCapKy: firstForm?.soCapKy ?? null,
    trangThai: firstForm?.trangThai ?? null,
    lichSuKyId: firstForm?.lichSuKyId ?? null,
    dsChuKy: Array.isArray(firstForm?.dsChuKy) ? cloneJsonSafe(firstForm.dsChuKy) : [],
    quyenKyTiepTheoId: firstForm?.quyenKyTiepTheoId ?? null,
  };
}

/**
 * Extracts `P205` Trích Biên bản Hội chẩn Level-1 & Level-2 signing state from `selectExtractMinutesForm` output.
 *
 * @param {ReturnType<typeof selectExtractMinutesForm>} formMeta
 */
export function extractExtractMinutesSignStatus(formMeta) {
  if (!isPlainObject(formMeta)) {
    return {
      exists: false,
      signed: false,
      trangThai: null,
      lichSuKyId: null,
      signerName: null,
      signerId: null,
      quyenKyTiepTheoId: null,
      dsChuKy: [],
      soCapKy: null,
      level1TrangThai: null,
      level1DigitallySigned: false,
      level2TrangThai: null,
      level2Signed: false,
      level2SignerId: null,
      level2SignerName: null,
      level2PermissionId: null,
    };
  }

  const dsChuKy = Array.isArray(formMeta.dsChuKy) ? cloneJsonSafe(formMeta.dsChuKy) : [];
  const level1 =
    dsChuKy.find(
      (entry) =>
        isPlainObject(entry) &&
        (Number(entry.chuKySo) === EXTRACT_MINUTES_SPEC.signLevel ||
          Number(entry?.id?.chuKySo) === EXTRACT_MINUTES_SPEC.signLevel)
    ) ??
    (isPlainObject(dsChuKy[0]) ? dsChuKy[0] : null);
  const level2 =
    dsChuKy.find(
      (entry) =>
        isPlainObject(entry) &&
        (Number(entry.chuKySo) === EXTRACT_LEVEL2_SIGN_LEVEL ||
          Number(entry?.id?.chuKySo) === EXTRACT_LEVEL2_SIGN_LEVEL)
    ) ?? null;

  const lichSuKyId = formMeta.lichSuKyId ?? level1?.id ?? null;
  const trangThaiRaw = formMeta.trangThai ?? level1?.trangThai ?? null;
  const hasSignedTrangThai =
    trangThaiRaw !== null &&
    trangThaiRaw !== undefined &&
    Number.isFinite(Number(trangThaiRaw)) &&
    Number(trangThaiRaw) >= 10;

  const signed = Boolean(lichSuKyId != null || hasSignedTrangThai || dsChuKy.length > 0);
  const soCapKy =
    formMeta.soCapKy != null &&
    typeof formMeta.soCapKy !== "boolean" &&
    Number.isFinite(Number(formMeta.soCapKy))
      ? Number(formMeta.soCapKy)
      : null;
  const level1TrangThai = level1?.trangThai ?? null;
  const level1DigitallySigned = Boolean(
    level1 &&
      ((level1.trangThai != null &&
        typeof level1.trangThai !== "boolean" &&
        Number(level1.trangThai) === EXTRACT_LEVEL1_DIGITAL_SIGNED_STATE) ||
        normalizeOptionalText(level1.fileSauKy) !== null)
  );
  const level2TrangThai = level2?.trangThai ?? null;
  const level2SignerId = parsePositiveInteger(level2?.nguoiKyId);
  const level2SignerName = normalizeOptionalText(level2?.tenNguoiKy);
  const level2Signed = Boolean(
    level2 &&
      (level2SignerId !== null ||
        level2SignerName !== null ||
        normalizeOptionalText(level2.fileSauKy) !== null)
  );
  const level2PermissionId = level2?.quyenKyId ?? formMeta.quyenKyTiepTheoId ?? null;

  return {
    exists: true,
    signed,
    trangThai: trangThaiRaw ?? null,
    lichSuKyId,
    signerName: normalizeOptionalText(level1?.tenNguoiKy),
    signerId: level1?.nguoiKyId ?? null,
    quyenKyTiepTheoId: formMeta.quyenKyTiepTheoId ?? null,
    dsChuKy,
    soCapKy,
    level1TrangThai,
    level1DigitallySigned,
    level2TrangThai,
    level2Signed,
    level2SignerId,
    level2SignerName,
    level2PermissionId,
  };
}

/**
 * Extracts consultation chair (`Chủ trì`) metadata from a `nb-bien-ban-hoi-chan` item or detail payload.
 *
 * @param {unknown} consultationRecord
 * @returns {{ id: number | null, code: string | null, name: string | null } | null}
 */
export function extractConsultationChair(consultationRecord) {
  const record = isPlainObject(consultationRecord?.data)
    ? consultationRecord.data
    : consultationRecord;
  if (!isPlainObject(record)) {
    return null;
  }

  const chuTriObj = isPlainObject(record.chuTri) ? record.chuTri : null;
  const id = parsePositiveInteger(record.chuTriId) ?? parsePositiveInteger(chuTriObj?.id);
  const code =
    normalizeOptionalText(chuTriObj?.ma) ??
    normalizeOptionalText(chuTriObj?.taiKhoan) ??
    normalizeOptionalText(record.maChuTri);
  const name =
    normalizeOptionalText(chuTriObj?.ten) ?? normalizeOptionalText(record.tenChuTri);

  if (id === null && code === null && name === null) {
    return null;
  }

  return { id, code, name };
}

function findPermissionCatalogMatch(rows, { id = null, code = null } = {}) {
  const targetId = parsePositiveInteger(id);
  if (targetId !== null) {
    const byId = rows.find((row) => parsePositiveInteger(row.id) === targetId);
    if (byId) {
      return byId;
    }
  }
  const targetCode = normalizeOptionalText(code)?.toLowerCase();
  if (targetCode) {
    return (
      rows.find(
        (row) =>
          parsePositiveInteger(row.id) !== null &&
          (normalizeOptionalText(row.ma)?.toLowerCase() === targetCode ||
            normalizeOptionalText(row.taiKhoan)?.toLowerCase() === targetCode)
      ) ?? null
    );
  }
  return null;
}

/**
 * Resolves the P205 Level-2 (`CHỦ TỌA`) signer against the `dsQuyenKyId=2202` permission catalog,
 * preferring the consultation record's `chuTriId` / `chuTri` and falling back to `settings.consultationChairCode`.
 *
 * @param {{ recordChair?: object | null, settings?: object | null, permissionCatalog?: object | Array<object> | null }} [input]
 */
export function resolveP205Level2Signer({
  recordChair = null,
  settings = null,
  permissionCatalog = null,
} = {}) {
  const rows = extractStaffCatalogRows(permissionCatalog);
  const chairId = parsePositiveInteger(recordChair?.id);
  const chairCode = normalizeOptionalText(recordChair?.code ?? recordChair?.ma ?? recordChair?.taiKhoan);
  const chairName = normalizeOptionalText(recordChair?.name ?? recordChair?.ten);
  const hasRecordChair = chairId !== null || chairCode !== null;

  if (hasRecordChair) {
    const matched = findPermissionCatalogMatch(rows, { id: chairId, code: chairCode });
    if (matched) {
      const nhanVienId = parsePositiveInteger(matched.id);
      const ma = normalizeOptionalText(matched.ma) ?? normalizeOptionalText(matched.taiKhoan) ?? chairCode ?? "";
      const ten = normalizeOptionalText(matched.ten) ?? chairName ?? "";
      return {
        ok: true,
        source: "record_chair",
        fallbackReason: null,
        nhanVienId,
        ma,
        ten,
        display: formatDoctorDisplay(ma, ten),
      };
    }
  }

  const settingsChairCode = normalizeOptionalText(settings?.consultationChairCode);
  const settingsChairName = normalizeOptionalText(settings?.consultationChairName);
  if (settingsChairCode) {
    const matched = findPermissionCatalogMatch(rows, { code: settingsChairCode });
    if (matched) {
      const nhanVienId = parsePositiveInteger(matched.id);
      const ma = normalizeOptionalText(matched.ma) ?? normalizeOptionalText(matched.taiKhoan) ?? settingsChairCode;
      const ten = normalizeOptionalText(matched.ten) ?? settingsChairName ?? "";
      return {
        ok: true,
        source: "settings_fallback",
        fallbackReason: hasRecordChair ? "record_chair_no_permission" : "record_chair_missing",
        nhanVienId,
        ma,
        ten,
        display: formatDoctorDisplay(ma, ten),
      };
    }
  }

  if (!hasRecordChair && !settingsChairCode) {
    return {
      ok: false,
      code: "SIGNER_NOT_FOUND",
      message: "Chưa xác định được Chủ tọa (biên bản thiếu Chủ trì và Cài đặt chưa cấu hình Chủ trì hội chẩn).",
    };
  }

  return {
    ok: false,
    code: "NO_SIGN_PERMISSION",
    message: "Chủ tọa được chọn không có quyền ký cấp 2 (quyenKyId=2202) trên HIS.",
  };
}

/**
 * Builds the `POST /api/his/v1/nv-lich-su-ky/trinh-ky` request body for `P205` Level-2 (`CHỦ TỌA`).
 *
 * @param {{ lichSuKyId: number | string, nguoiKyId: number | string }} [input]
 * @returns {{ id: number, chuKySo: number, nguoiKyId: number }}
 */
export function buildExtractLevel2TrinhKyPayload({ lichSuKyId, nguoiKyId } = {}) {
  const validatedLichSuKyId = parsePositiveInteger(lichSuKyId);
  if (validatedLichSuKyId === null) {
    throw new Error("Invalid lichSuKyId: expected a positive finite integer.");
  }

  const validatedNguoiKyId = parsePositiveInteger(nguoiKyId);
  if (validatedNguoiKyId === null) {
    throw new Error("Invalid nguoiKyId: expected a positive finite integer.");
  }

  return {
    id: validatedLichSuKyId,
    chuKySo: EXTRACT_LEVEL2_SIGN_LEVEL,
    nguoiKyId: validatedNguoiKyId,
  };
}

/**
 * Parses `baoCaoDaInId` (`data[0].id`) from `GET /api/his/v1/nb-bien-ban-hoi-chan/trich-bien-ban`.
 *
 * @param {unknown} payload
 * @returns {number | null}
 */
export function extractBaoCaoDaInIdFromTrichBienBan(payload) {
  const rows = Array.isArray(payload?.data)
    ? payload.data
    : Array.isArray(payload)
      ? payload
      : [];
  if (rows.length === 0 || !isPlainObject(rows[0])) {
    return null;
  }
  return parsePositiveInteger(rows[0].id);
}

/**
 * Builds the `POST /api/his/v1/nv-lich-su-ky/trinh-ky` request body for `P205` (`trich_bien_ban`).
 *
 * @param {{ baoCaoDaInId: number | string, nguoiKyId: number | string }} [input]
 * @returns {{ baoCaoDaInId: number, trinhKyVaiTroId: null, nguoiKyId: number }}
 */
export function buildExtractTrinhKyPayload({ baoCaoDaInId, nguoiKyId } = {}) {
  const validatedBaoCaoDaInId = parsePositiveInteger(baoCaoDaInId);
  if (validatedBaoCaoDaInId === null) {
    throw new Error("Invalid baoCaoDaInId: expected a positive finite integer.");
  }

  const validatedNguoiKyId = parsePositiveInteger(nguoiKyId);
  if (validatedNguoiKyId === null) {
    throw new Error("Invalid nguoiKyId: expected a positive finite integer.");
  }

  return {
    baoCaoDaInId: validatedBaoCaoDaInId,
    trinhKyVaiTroId: null,
    nguoiKyId: validatedNguoiKyId,
  };
}
