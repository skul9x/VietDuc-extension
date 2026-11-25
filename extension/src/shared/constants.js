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

export const STORAGE_KEYS = Object.freeze({
  BEARER_TOKEN: "bearerToken",
  TOKEN_CAPTURED_AT: "tokenCapturedAt",
});
