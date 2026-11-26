import { DEFAULT_DISCHARGE_SETTINGS, DISCHARGE_MODES, TEMPLATE_CASES } from "./constants.js";
import { cleanServiceName } from "./his-parser.js";

export const DISCHARGE_ADVICE_TEXT =
  "ra viện, khám lại trong 4 tuần kể từ ngày ra viện theo lịch khám của phẫu thuật viên hoặc ngay khi có bất thường, nghỉ theo chế độ bhxh 30 ngày tính từ ngày ra viện";
export const REFERRAL_ADVICE_TEXT =
  "Kính chuyển bệnh viện theo dõi điều trị tiếp. Khám lại sau 4 tuần hoặc khi có bất thường.";
export const PATIENT_CONDITION_TEXT = "Ổn định";
export const DISCHARGE_STATUS_TEXT = "Ra viện";
export const REFERRAL_DISCHARGE_STATUS_TEXT =
  "Chuyển tuyến/Chuyển cơ sở KBCB theo yêu cầu chuyên môn";
export const REFERRAL_DISCHARGE_STATUS_SEARCH_TEXT = "Chuyển tuyến";
export const REFERRAL_DISCHARGE_STATUS_FALLBACKS = Object.freeze(["Chuyển tuyến"]);
export const TREATMENT_RESULT_TEXT = "Đỡ";
export const FOLLOWUP_ROOM_TEXT = "B015.LS27.1 - PHÒNG KHÁM CỘT SỐNG";
export const FOLLOWUP_ROOM_SEARCH_TEXT = "PHÒNG KHÁM CỘT SỐNG";
export const FOLLOWUP_TYPE_TEXT = "Hẹn tái khám";

const HTML_ESCAPE_MAP = Object.freeze({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
});

export const DISCHARGE_FIELD_KEYS = Object.freeze({
  CHANDOAN_RA_VIEN_MO_TA: "chanDoanRaVienMoTa",
  PHUONG_PHAP_DIEU_TRI: "phuongPhapDieuTri",
  QUA_TRINH_BENH_LY: "quaTrinhBenhLy",
  TOM_TAT_KET_QUA_CLS: "tomTatKetQuaCls",
  LOI_DAN_BAC_SI: "loiDanBacSi",
  TINH_TRANG_NGUOI_BENH: "tinhTrangNguoiBenh",
  HUONG_DIEU_TRI: "huongDieuTri",
  TINH_TRANG_RA_VIEN: "tinhTrangRaVien",
  KET_QUA_DIEU_TRI: "ketQuaDieuTri",
  PHONG_HEN_KHAM: "phongHenKham",
  LOAI_HEN_KHAM: "loaiHenKham",
  TEN_TRUONG_KHOA: "tenTruongKhoa",
  THU_TRUONG_DON_VI: "thuTruongDonVi",
});

export const DISCHARGE_FIELD_SPECS = Object.freeze([
  Object.freeze({
    index: 1,
    key: DISCHARGE_FIELD_KEYS.CHANDOAN_RA_VIEN_MO_TA,
    label: "Chẩn đoán ra viện (mô tả chi tiết)",
    controlType: "textarea",
    section: null,
    isBold: false,
  }),
  Object.freeze({
    index: 2,
    key: DISCHARGE_FIELD_KEYS.PHUONG_PHAP_DIEU_TRI,
    label: "Phương pháp điều trị*",
    controlType: "contenteditable",
    section: null,
    isBold: false,
  }),
  Object.freeze({
    index: 3,
    key: DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY,
    label: "Quá trình bệnh lý và diễn biến lâm sàng",
    controlType: "contenteditable",
    section: null,
    isBold: true,
  }),
  Object.freeze({
    index: 4,
    key: DISCHARGE_FIELD_KEYS.TOM_TAT_KET_QUA_CLS,
    label: "Tóm tắt kết quả CLS",
    controlType: "contenteditable",
    section: null,
    isBold: false,
  }),
  Object.freeze({
    index: 5,
    key: DISCHARGE_FIELD_KEYS.LOI_DAN_BAC_SI,
    label: "Lời dặn bác sĩ",
    controlType: "autocomplete-textarea",
    section: null,
    isBold: false,
  }),
  Object.freeze({
    index: 6,
    key: DISCHARGE_FIELD_KEYS.TINH_TRANG_NGUOI_BENH,
    label: "Tình trạng người bệnh",
    controlType: "contenteditable",
    section: null,
    isBold: false,
  }),
  Object.freeze({
    index: 7,
    key: DISCHARGE_FIELD_KEYS.HUONG_DIEU_TRI,
    label: "Hướng điều trị và các chế độ tiếp theo",
    controlType: "contenteditable",
    section: null,
    isBold: true,
  }),
  Object.freeze({
    index: 8,
    key: DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN,
    label: "Tình trạng ra viện*",
    controlType: "select-single",
    section: null,
    isBold: false,
  }),
  Object.freeze({
    index: 9,
    key: DISCHARGE_FIELD_KEYS.KET_QUA_DIEU_TRI,
    label: "Kết quả điều trị*",
    controlType: "select-single",
    section: null,
    isBold: false,
  }),
  Object.freeze({
    index: 10,
    key: DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM,
    label: "Phòng hẹn khám",
    controlType: "select-multiple",
    section: null,
    isBold: false,
  }),
  Object.freeze({
    index: 11,
    key: DISCHARGE_FIELD_KEYS.LOAI_HEN_KHAM,
    label: "Loại hẹn khám",
    controlType: "select-single",
    section: null,
    isBold: false,
  }),
  Object.freeze({
    index: 12,
    key: DISCHARGE_FIELD_KEYS.TEN_TRUONG_KHOA,
    label: "Tên trưởng khoa*",
    controlType: "select-single",
    section: "Thông tin khác",
    isBold: false,
  }),
  Object.freeze({
    index: 13,
    key: DISCHARGE_FIELD_KEYS.THU_TRUONG_DON_VI,
    label: "Thủ trưởng đơn vị*",
    controlType: "select-single",
    section: "Thông tin khác",
    isBold: false,
  }),
]);

/**
 * Escapes HTML special characters so dynamic clinical text cannot inject markup
 * when embedded inside bold HTML templates.
 *
 * @param {string} value
 * @returns {string}
 */
export function escapeHtml(value) {
  if (typeof value !== "string") {
    return "";
  }
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

/**
 * Wraps plain text in bold HTML with escaped text content.
 *
 * @param {string} plainText
 * @returns {string}
 */
export function wrapBoldHtml(plainText) {
  return `<b>${escapeHtml(typeof plainText === "string" ? plainText : "")}</b>`;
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

const REFERRAL_MODE_ALIASES = new Set([
  DISCHARGE_MODES.CHUYEN_TUYEN,
  "chuyển tuyến",
  "chuyen-tuyen",
  "referral",
]);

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
 * Builds the clinical course sentence (`Quá trình bệnh lý và diễn biến lâm sàng`)
 * for `"lung"` (default) or `"co"` after normalizing `chanDoan`.
 *
 * @param {string} rawDiagnosis
 * @param {"lung" | "co"} [templateCase]
 * @returns {string}
 */
export function buildClinicalCourseText(rawDiagnosis, templateCase = TEMPLATE_CASES.LUNG) {
  const chanDoan = normalizeDiagnosis(rawDiagnosis);
  if (!chanDoan) {
    throw new Error("Cannot build clinical course text without a non-empty diagnosis.");
  }
  const resolvedCase = normalizeTemplateCase(templateCase);
  if (resolvedCase === TEMPLATE_CASES.CO) {
    return `bệnh nhân vào viện vì đau cột sống cổ nhiều được chẩn đoán: ${chanDoan}, đã phẫu thuật. sau mổ bệnh nhân tỉnh, huyết động ổn, tim đều, phổi rõ, bụng mềm, vết mổ khô, đỡ đau cổ`;
  }
  return `bệnh nhân vào viện vì đau cột sống thắt lưng nhiều được chẩn đoán: ${chanDoan}, đã phẫu thuật. sau mổ bệnh nhân tỉnh, huyết động ổn, tim đều, phổi rõ, bụng mềm, vết mổ khô, đỡ đau lưng`;
}

function resolveDoctorConfig(options) {
  const source = options?.settings ?? options ?? {};
  const rawCode = typeof source.doctorCode === "string" ? source.doctorCode.trim() : "";
  const rawName = typeof source.doctorName === "string" ? source.doctorName.trim() : "";

  if (!rawCode) {
    return {
      code: DEFAULT_DISCHARGE_SETTINGS.doctorCode,
      name: DEFAULT_DISCHARGE_SETTINGS.doctorName,
      display: formatDoctorDisplay(
        DEFAULT_DISCHARGE_SETTINGS.doctorCode,
        DEFAULT_DISCHARGE_SETTINGS.doctorName
      ),
    };
  }

  const name =
    rawName ||
    (rawCode === DEFAULT_DISCHARGE_SETTINGS.doctorCode ? DEFAULT_DISCHARGE_SETTINGS.doctorName : "");

  return {
    code: rawCode,
    name,
    display: formatDoctorDisplay(rawCode, name),
  };
}

/**
 * Builds the validated 13-field discharge autofill payload from surgery data and settings.
 * Enforces an all-or-nothing guard: if `chanDoan` is missing, null, or whitespace-only,
 * returns a structured validation error with an empty `fields` array.
 *
 * @param {{ chanDoan?: string | null, tenDichVu?: string | null } | null | undefined} surgeryData
 * @param {{ dischargeMode?: string, templateCase?: string, doctorCode?: string, doctorName?: string, settings?: object }} [options]
 * @returns {{
 *   ok: boolean,
 *   code?: string,
 *   message?: string,
 *   dischargeMode?: "ra_vien" | "chuyen_tuyen",
 *   templateCase?: "lung" | "co",
 *   normalizedDiagnosis?: string,
 *   doctor?: { code: string, name: string, display: string },
 *   fields: Array<object>
 * }}
 */
export function buildDischargePayload(surgeryData, options = {}) {
  const normalizedDiagnosis = normalizeDiagnosis(surgeryData?.chanDoan);
  if (!normalizedDiagnosis) {
    return {
      ok: false,
      code: "MISSING_DIAGNOSIS",
      message:
        "Thiếu Chẩn đoán sau phẫu thuật (phiếu phẫu thuật chưa có XML chữ ký). Không thể điền thông tin ra viện.",
      fields: [],
    };
  }

  const dischargeMode = normalizeDischargeMode(options?.dischargeMode);
  const isReferralMode = dischargeMode === DISCHARGE_MODES.CHUYEN_TUYEN;
  const templateCase = normalizeTemplateCase(
    options?.templateCase ?? options?.settings?.templateCase
  );
  const doctor = resolveDoctorConfig(options);
  const cleanedProcedure = cleanServiceName(
    typeof surgeryData?.tenDichVu === "string" ? surgeryData.tenDichVu : ""
  );
  const clinicalCourseText = buildClinicalCourseText(normalizedDiagnosis, templateCase);
  const adviceText = isReferralMode ? REFERRAL_ADVICE_TEXT : DISCHARGE_ADVICE_TEXT;
  const dischargeStatusEntry = isReferralMode
    ? {
        value: REFERRAL_DISCHARGE_STATUS_TEXT,
        searchQuery: REFERRAL_DISCHARGE_STATUS_SEARCH_TEXT,
        fallbackValues: REFERRAL_DISCHARGE_STATUS_FALLBACKS,
      }
    : {
        value: DISCHARGE_STATUS_TEXT,
        searchQuery: DISCHARGE_STATUS_TEXT,
      };

  const valueByKey = {
    [DISCHARGE_FIELD_KEYS.CHANDOAN_RA_VIEN_MO_TA]: {
      value: normalizedDiagnosis,
    },
    [DISCHARGE_FIELD_KEYS.PHUONG_PHAP_DIEU_TRI]: {
      value: cleanedProcedure,
    },
    [DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY]: {
      value: clinicalCourseText,
      html: wrapBoldHtml(clinicalCourseText),
    },
    [DISCHARGE_FIELD_KEYS.TOM_TAT_KET_QUA_CLS]: {
      value: normalizedDiagnosis,
    },
    [DISCHARGE_FIELD_KEYS.LOI_DAN_BAC_SI]: {
      value: adviceText,
    },
    [DISCHARGE_FIELD_KEYS.TINH_TRANG_NGUOI_BENH]: {
      value: PATIENT_CONDITION_TEXT,
    },
    [DISCHARGE_FIELD_KEYS.HUONG_DIEU_TRI]: {
      value: adviceText,
      html: wrapBoldHtml(adviceText),
    },
    [DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN]: dischargeStatusEntry,
    [DISCHARGE_FIELD_KEYS.KET_QUA_DIEU_TRI]: {
      value: TREATMENT_RESULT_TEXT,
      searchQuery: TREATMENT_RESULT_TEXT,
    },
    [DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM]: {
      value: FOLLOWUP_ROOM_TEXT,
      searchQuery: FOLLOWUP_ROOM_SEARCH_TEXT,
    },
    [DISCHARGE_FIELD_KEYS.LOAI_HEN_KHAM]: {
      value: FOLLOWUP_TYPE_TEXT,
      searchQuery: FOLLOWUP_TYPE_TEXT,
    },
    [DISCHARGE_FIELD_KEYS.TEN_TRUONG_KHOA]: {
      value: doctor.display,
      searchQuery: doctor.code,
      matchCode: doctor.code,
    },
    [DISCHARGE_FIELD_KEYS.THU_TRUONG_DON_VI]: {
      value: doctor.display,
      searchQuery: doctor.code,
      matchCode: doctor.code,
    },
  };

  const fields = DISCHARGE_FIELD_SPECS.map((spec) => {
    const entry = valueByKey[spec.key];
    return {
      ...spec,
      value: entry.value,
      html: spec.isBold ? entry.html : null,
      searchQuery: entry.searchQuery ?? null,
      matchCode: entry.matchCode ?? null,
      ...(entry.fallbackValues ? { fallbackValues: entry.fallbackValues } : {}),
    };
  });

  return {
    ok: true,
    dischargeMode,
    templateCase,
    normalizedDiagnosis,
    doctor,
    fields,
  };
}
