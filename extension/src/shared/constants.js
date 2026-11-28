/**
 * Shared constants for HIS Surgery & Diagnosis Quick-View extension.
 * Kept pure (no chrome.* or DOM dependencies) for Service Worker, Content Script, and Node tests.
 */

export const HIS_WEB_ORIGIN = "http://10.212.1.100:2320";
export const HIS_API_ORIGIN = "http://10.212.1.100:2301";

export const PATIENT_ROUTE_REGEX = /^\/quan-ly-noi-tru\/chi-tiet-nguoi-benh-noi-tru\/(\d+)(?:\/|$)/;

export const SURGERY_REPORT_CODE = "phieu_phau_thuat";
export const SURGERY_FORM_CODE = "P114";
export const PHIEU_IN_QUERY = "maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=200";
export const STAFF_DIRECTORY_QUERY = "active=true";

export const COVER_SHEET_FORM_CODE = "P478";
export const COVER_SHEET_REPORT_CODE = "EMR_BA001.1";
export const COVER_SHEET_REPORT_ID = 1002;
export const COVER_SHEET_API_PATH = "api/his/v1/nb-benh-an-to-bia";
export const COVER_SHEET_SIGN_LEVEL = 1;
export const COVER_SHEET_SIGN_POSITION = 1;

export const COVER_SHEET_EDITOR_QUERY_DEFAULTS = Object.freeze({
  maManHinh: "006",
  maViTri: "00601",
  chiDinhTuLoaiDichVu: "201",
  kySo: "true",
  khongIn: "false",
});

export const TEMPLATE_CASES = Object.freeze({
  LUNG: "lung",
  CO: "co",
});

export const DISCHARGE_MODES = Object.freeze({
  RA_VIEN: "ra_vien",
  CHUYEN_TUYEN: "chuyen_tuyen",
});

export const REFERRAL_FORM_CODE = "P054";
export const REFERRAL_REPORT_CODE = "EMR_BA072";
export const REFERRAL_REPORT_ID = 7;
export const REFERRAL_SIGN_PERMISSION_CODE = "KCV";
export const REFERRAL_SIGN_PERMISSION_ID = 2202;
export const REFERRAL_DEFAULT_HOSPITAL_ID = 43;

export const REFERRAL_DEFAULTS = Object.freeze({
  loai: 10,
  lyDoChuyenTuyen: 1,
  duDieuKienChuyenTuyen: 1,
  giaTri1Nam: false,
  phuongTienVanChuyen: "Tự túc",
  tinhTrangChuyenVien: "Ổn định",
  dieuTriTai1Id: REFERRAL_DEFAULT_HOSPITAL_ID,
});

export const DEFAULT_DOCTOR = Object.freeze({
  code: "VD01207",
  name: "Vũ Văn Cường",
});

export const STORAGE_KEYS = Object.freeze({
  BEARER_TOKEN: "bearerToken",
  TOKEN_CAPTURED_AT: "tokenCapturedAt",
  DISCHARGE_SETTINGS: "dischargeSettings",
  STAFF_DIRECTORY_CACHE: "staffDirectoryCache",
});

export const DEFAULT_DISCHARGE_SETTINGS = Object.freeze({
  templateCase: TEMPLATE_CASES.LUNG,
  doctorCode: DEFAULT_DOCTOR.code,
  doctorName: DEFAULT_DOCTOR.name,
});

export const MESSAGE_TYPES = Object.freeze({
  GET_LATEST_SURGERY: "GET_LATEST_SURGERY",
  GET_AUTH_STATUS: "GET_AUTH_STATUS",
  GET_STAFF_DIRECTORY: "GET_STAFF_DIRECTORY",
  AUTOFILL_DISCHARGE: "AUTOFILL_DISCHARGE",
  GET_COVER_SHEET_STATUS: "GET_COVER_SHEET_STATUS",
  ASSIGN_COVER_SHEET_SIGNER: "ASSIGN_COVER_SHEET_SIGNER",
  GET_REFERRAL_STATUS: "GET_REFERRAL_STATUS",
  CREATE_AND_SIGN_REFERRAL: "CREATE_AND_SIGN_REFERRAL",
});
