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

export const TEMPLATE_CASES = Object.freeze({
  LUNG: "lung",
  CO: "co",
});

export const DEFAULT_DOCTOR = Object.freeze({
  code: "VD01207",
  name: "Vũ Văn Cường",
});

export const STORAGE_KEYS = Object.freeze({
  BEARER_TOKEN: "bearerToken",
  TOKEN_CAPTURED_AT: "tokenCapturedAt",
  DISCHARGE_SETTINGS: "dischargeSettings",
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
});
