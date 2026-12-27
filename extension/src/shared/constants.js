/**
 * Shared constants for HIS Surgery & Diagnosis Quick-View extension.
 * Kept pure (no chrome.* or DOM dependencies) for Service Worker, Content Script, and Node tests.
 */

export const HIS_WEB_ORIGIN = "http://10.212.1.100:2320";
export const HIS_API_ORIGIN = "http://10.212.1.100:2301";
export const HIS_VDUH_ORIGIN = "https://his.vduh.org";
export const HIS_VDUH_API_ORIGIN = "https://api-his.vduh.org";

export const HIS_ORIGIN_PAIRS = Object.freeze([
  Object.freeze({
    id: "lan",
    webOrigin: HIS_WEB_ORIGIN,
    apiOrigin: HIS_API_ORIGIN,
  }),
  Object.freeze({
    id: "vduh",
    webOrigin: HIS_VDUH_ORIGIN,
    apiOrigin: HIS_VDUH_API_ORIGIN,
  }),
]);

export const HIS_ALLOWED_WEB_ORIGINS = new Set(
  HIS_ORIGIN_PAIRS.map((pair) => pair.webOrigin)
);
export const HIS_ALLOWED_API_ORIGINS = new Set(
  HIS_ORIGIN_PAIRS.map((pair) => pair.apiOrigin)
);
export const HIS_SHARED_WORKFLOW_SCOPE = "vduh-his";

export const PATIENT_ROUTE_REGEX = /^\/quan-ly-noi-tru\/chi-tiet-nguoi-benh-noi-tru\/(\d+)(?:\/|$)/;
export const CONSULTATION_CREATE_ROUTE_REGEX =
  /^\/quan-ly-noi-tru\/chi-tiet-nguoi-benh-noi-tru\/bien-ban-hoi-chan\/them-moi(?:\/(\d+)(?:\/\d+)?)?$/;
export const CONSULTATION_DETAIL_ROUTE_REGEX =
  /^\/quan-ly-noi-tru\/chi-tiet-nguoi-benh-noi-tru\/bien-ban-hoi-chan\/chi-tiet\/(?:(\d+)\/\d+\/)?(\d+)$/;
export const CLINIC_CONSULTATION_ROUTE_REGEX =
  /^\/kham-benh\/(\d+)\/(\d+)\/(\d+)(?:\/([^/]+))?$/;

export const SURGERY_REPORT_CODE = "phieu_phau_thuat";
export const SURGERY_FORM_CODE = "P114";
export const PHIEU_IN_QUERY = "maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=200";
export const MUC_B_PHIEU_IN_QUERY = "maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201";
export const STAFF_DIRECTORY_QUERY = "active=true";
export const STAFF_CATALOG_TTL_MS = 15 * 60 * 1000;
export const CATALOG_CACHE_TTL_MS = STAFF_CATALOG_TTL_MS;

export const COVER_SHEET_FORM_CODE = "P478";
export const COVER_SHEET_REPORT_CODE = "EMR_BA001.1";
export const COVER_SHEET_REPORT_ID = 1002;
export const COVER_SHEET_API_PATH = "api/his/v1/nb-benh-an-to-bia";
export const COVER_SHEET_SIGN_LEVEL = 1;
export const COVER_SHEET_SIGN_POSITION = 1;
export const COVER_SHEET_LEVEL2_SIGN_LEVEL = 2;
export const COVER_SHEET_LEVEL2_SIGN_POSITION = 1;
export const COVER_SHEET_DEFAULT_SIGN_LEVELS = 2;

export const MUC_B_FORM_CODE = "P116";
export const MUC_B_REPORT_CODE = "EMR_BA002.2";
export const MUC_B_REPORT_ID = 493;
export const MUC_B_EXCLUDED_FORM_CODE = "P126";
export const MUC_B_API_PATH = "api/his/v1/nb-benh-an-muc-b";

export const MUC_A_FORM_CODE = "P123";
export const MUC_A_REPORT_CODE = "EMR_BA012";
export const MUC_A_REPORT_ID = 463;
export const MUC_A_API_PATH = "api/his/v1/nb-benh-an-muc-a";
export const MUC_A_EXCLUDED_FORM_CODES = Object.freeze([
  "P117",
  "P035",
  "P661",
  "P647",
  "P627",
  "P704",
]);

export const MUC_A_SIGN_LEVEL = 1;
export const MUC_A_SIGN_POSITION = 1;
export const MUC_A_REASON_MAX_LENGTH = 100;
export const MUC_A_REASON_WARN_THRESHOLD = 80;
export const MUC_A_DRAFT_MAX_ENTRIES = 50;
export const MUC_A_DRAFT_DEBOUNCE_MS = 400;

export const MUC_A_PHASES = Object.freeze({
  IDLE: "IDLE",
  CHECKING: "CHECKING",
  SAVING: "SAVING",
  SIGNING: "SIGNING",
  VERIFYING: "VERIFYING",
  DONE: "DONE",
});

export const MUC_A_VITAL_RANGES = Object.freeze({
  mach: Object.freeze({ min: 70, max: 100 }),
  nhietDo: Object.freeze({ min: 36.5, max: 37.0, step: 0.1 }),
  huyetApTamThu: Object.freeze({ min: 105, max: 130 }),
  huyetApTamTruong: Object.freeze({ min: 60, max: 70 }),
  nhipTho: Object.freeze({ min: 18, max: 21 }),
});

export const MUC_A_DEFAULT_FIELDS = Object.freeze({
  tienSuBanThan: "khỏe mạnh",
  tienSuGiaDinh: "KHOẺ",
  toanThan: "BN Tỉnh\nda niêm mạc bình thường",
  tuanHoan: "Tim đều T1 T2 rõ",
  hoHap: "Phổi thông khí được",
  tieuHoa: "Bụng mềm không chướng",
  thanTietNieu: "Hố thận hai bên không căng gồ",
  coXuongKhop: "Chưa phát hiện bất thường",
  taiMuiHong: "Chưa phát hiện bất thường",
  rangHamMat: "Chưa phát hiện bất thường",
  mat: "Chưa phát hiện bất thường",
  noiTiet: "Chưa phát hiện bất thường",
  tienLuong: "DÈ DẶT",
  huongDieuTriMoTa: "CHUYÊN KHOA",
});

export const PATIENT_ADDRESS_LOOKUP_PROMPT_PREFIX =
  "Tra cứu online địa chỉ dưới đây trước sáp nhập năm 2025 thuộc tỉnh/thành phố nào trong hệ thống 63 tỉnh thành cũ. Chỉ trả lời tên tỉnh/thành phố cũ, đối chiếu nguồn chính thức, không suy đoán. Địa chỉ: ";
export const ADDRESS_COPY_BUTTON_LABEL = "Copy prompt";
export const ADDRESS_COPY_FEEDBACK_LABEL = "Đã copy!";
export const MUC_A_MOUNT_SLOTS = Object.freeze({
  DISCHARGE: "discharge",
  CONSULTATION: "consultation",
});

export const GUIDE_PAGE_PATH = "src/guide/guide.html";
export const GUIDE_SECTION_IDS = Object.freeze({
  QUICKSTART: "quickstart",
  OVERVIEW: "overview",
  TAB_DISCHARGE: "tab-discharge",
  TAB_CONSULTATION: "tab-consultation",
  SETTINGS: "settings",
  FORM_CODES: "form-codes",
  TROUBLESHOOT: "troubleshoot",
  TROUBLESHOOT_SESSION: "troubleshoot-session",
});

export const CONFLICT_CHOICES = Object.freeze({
  FILL_EMPTY_ONLY: "fill_empty_only",
  OVERWRITE_ALL: "overwrite_all",
  CANCEL: "cancel",
});

export const EXTRACT_FORM_CODE = "P205";
export const EXTRACT_REPORT_CODE = "trich_bien_ban";
export const EXTRACT_REPORT_ID = 41;
export const EXTRACT_PHIEU_IN_QUERY = "maManHinh=023&maViTri=02301";
export const CONSULTATION_TYPE_SURGICAL_CODE = 30;
export const CONSULTATION_LEVEL_DEPARTMENT_CODE = 10;
export const CONSULTATION_PROGNOSIS_SEVERE_CODE = 10;

export const CLINIC_DEFAULT_CONSULTATION_DEPARTMENT = Object.freeze({
  id: 180,
  code: "B015",
  name: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG",
  shortName: "PTCS",
});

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

export const FOUR_FORM_PHIEU_IN_QUERY = "maManHinh=001&maViTri=00101";
export const LOGIN_SIGN_PERMISSION_ID = 3;

export const DISCHARGE_CERT_FORM_CODE = "P036";
export const DISCHARGE_CERT_REPORT_CODE = "EMR_BA070";
export const DISCHARGE_CERT_REPORT_ID = 128;

export const SURGERY_CERT_FORM_CODE = "P060";
export const SURGERY_CERT_REPORT_CODE = "giay_chung_nhan_phau_thuat";
export const SURGERY_CERT_REPORT_ID = 130;

export const APPOINTMENT_FORM_CODE = "P1324";
export const APPOINTMENT_REPORT_CODE = "EMR_BA125";
export const APPOINTMENT_REPORT_ID = 53;

export const PRESCRIPTION_FORM_CODE = "P025";
export const PRESCRIPTION_REPORT_CODE = "don_thuoc";
export const PRESCRIPTION_REPORT_ID = 124;

const DISCHARGE_CERT_FORM_SPEC = Object.freeze({
  key: DISCHARGE_CERT_FORM_CODE,
  formCode: DISCHARGE_CERT_FORM_CODE,
  reportCode: DISCHARGE_CERT_REPORT_CODE,
  reportId: DISCHARGE_CERT_REPORT_ID,
  label: "Giấy ra viện",
  shortLabel: DISCHARGE_CERT_FORM_CODE,
  signerGroup: "jwt",
  permissionId: LOGIN_SIGN_PERMISSION_ID,
  multiItem: false,
  responseShape: "object",
  required: false,
});

const SURGERY_CERT_FORM_SPEC = Object.freeze({
  key: SURGERY_CERT_FORM_CODE,
  formCode: SURGERY_CERT_FORM_CODE,
  reportCode: SURGERY_CERT_REPORT_CODE,
  reportId: SURGERY_CERT_REPORT_ID,
  label: "Giấy chứng nhận PT",
  shortLabel: SURGERY_CERT_FORM_CODE,
  signerGroup: "jwt",
  permissionId: LOGIN_SIGN_PERMISSION_ID,
  multiItem: true,
  responseShape: "array",
  required: false,
});

const APPOINTMENT_FORM_SPEC = Object.freeze({
  key: APPOINTMENT_FORM_CODE,
  formCode: APPOINTMENT_FORM_CODE,
  reportCode: APPOINTMENT_REPORT_CODE,
  reportId: APPOINTMENT_REPORT_ID,
  label: "Giấy hẹn khám",
  shortLabel: APPOINTMENT_FORM_CODE,
  signerGroup: "jwt",
  permissionId: LOGIN_SIGN_PERMISSION_ID,
  multiItem: false,
  responseShape: "object",
  required: false,
});

const REFERRAL_FORM_SPEC = Object.freeze({
  key: REFERRAL_FORM_CODE,
  formCode: REFERRAL_FORM_CODE,
  reportCode: REFERRAL_REPORT_CODE,
  reportId: REFERRAL_REPORT_ID,
  label: "Giấy chuyển tuyến",
  shortLabel: REFERRAL_FORM_CODE,
  signerGroup: "director_kcv",
  permissionId: REFERRAL_SIGN_PERMISSION_ID,
  multiItem: false,
  responseShape: "object",
  required: true,
});

const PRESCRIPTION_FORM_SPEC = Object.freeze({
  key: PRESCRIPTION_FORM_CODE,
  formCode: PRESCRIPTION_FORM_CODE,
  reportCode: PRESCRIPTION_REPORT_CODE,
  reportId: PRESCRIPTION_REPORT_ID,
  label: "Đơn thuốc",
  shortLabel: PRESCRIPTION_FORM_CODE,
  signerGroup: "jwt",
  permissionId: LOGIN_SIGN_PERMISSION_ID,
  multiItem: true,
  responseShape: "array",
  required: false,
});

export const REFERRAL_FOUR_FORM_SPECS = Object.freeze([
  DISCHARGE_CERT_FORM_SPEC,
  SURGERY_CERT_FORM_SPEC,
  APPOINTMENT_FORM_SPEC,
  REFERRAL_FORM_SPEC,
]);

export const DISCHARGE_FOUR_FORM_SPECS = Object.freeze([
  DISCHARGE_CERT_FORM_SPEC,
  SURGERY_CERT_FORM_SPEC,
  APPOINTMENT_FORM_SPEC,
  PRESCRIPTION_FORM_SPEC,
]);

export const FOUR_FORM_SPECS_BY_MODE = Object.freeze({
  [DISCHARGE_MODES.RA_VIEN]: DISCHARGE_FOUR_FORM_SPECS,
  [DISCHARGE_MODES.CHUYEN_TUYEN]: REFERRAL_FOUR_FORM_SPECS,
});

export const ALL_FOUR_FORM_SPECS = Object.freeze([
  DISCHARGE_CERT_FORM_SPEC,
  SURGERY_CERT_FORM_SPEC,
  APPOINTMENT_FORM_SPEC,
  REFERRAL_FORM_SPEC,
  PRESCRIPTION_FORM_SPEC,
]);

export const COVER_SHEET_LEVEL2_PERMISSION_ID = REFERRAL_SIGN_PERMISSION_ID;
export const DIRECTOR_SIGN_LEVEL = 2;
export const DIRECTOR_SIGN_PERMISSION_ID = REFERRAL_SIGN_PERMISSION_ID;
export const DIRECTOR_SIGN_FORM_SPECS = Object.freeze([
  DISCHARGE_CERT_FORM_SPEC,
  SURGERY_CERT_FORM_SPEC,
]);

export const DIRECTOR_L2_QUEUE_MAX_ENTRIES = 100;
export const DIRECTOR_L2_QUEUE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const DIRECTOR_L2_BATCH_STAGGER_MS = 200;

export const DIRECTOR_L2_ITEM_STATUSES = Object.freeze({
  PENDING: "pending",
  RUNNING: "running",
  PARTIAL: "partial",
  WAITING_L1_DIGITAL: "waiting_l1_digital",
  ERROR: "error",
});

export const EXTRACT_LEVEL2_SIGN_LEVEL = 2;
export const EXTRACT_LEVEL2_PERMISSION_ID = REFERRAL_SIGN_PERMISSION_ID;
export const EXTRACT_LEVEL1_DIGITAL_SIGNED_STATE = 50;
export const P205_L2_QUEUE_MAX_ENTRIES = 100;
export const P205_L2_QUEUE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const P205_L2_QUEUE_SCHEMA_VERSION = 2;
export const P205_SIGNED_CACHE_MAX_ENTRIES = 200;
export const P205_SIGNED_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const P205_L2_BATCH_STAGGER_MS = 200;

export const P205_L2_ITEM_STATUSES = Object.freeze({
  PENDING: "pending",
  RUNNING: "running",
  WAITING_L1_DIGITAL: "waiting_l1_digital",
  ERROR: "error",
});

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

export const DEFAULT_CONSULTATION_STAFF = Object.freeze({
  chairCode: "VD01244",
  chairName: "Đỗ Mạnh Hùng",
  surgeonCode: "VD01244",
  surgeonName: "Đỗ Mạnh Hùng",
  secretaryCode: "",
  secretaryName: "",
});

export const STORAGE_KEYS = Object.freeze({
  BEARER_TOKEN: "bearerToken",
  TOKEN_CAPTURED_AT: "tokenCapturedAt",
  BEARER_TOKEN_ORIGIN_PREFIX: "hisBearerToken::",
  TOKEN_CAPTURED_AT_ORIGIN_PREFIX: "hisTokenCapturedAt::",
  STAFF_CATALOG_ORIGIN_PREFIX: "hisStaffCatalog::",
  PERMISSION_CATALOG_ORIGIN_PREFIX: "hisPermCatalog::",
  RECEPTION_COUNTER_ORIGIN_PREFIX: "hisReceptionCounter::",
  PREOP_PIPELINE_PREFIX: "hisPreopPipeline::",
  P205_L2_QUEUE_ORIGIN_PREFIX: "hisP205L2Queue::",
  P205_L2_BATCH_ORIGIN_PREFIX: "hisP205L2Batch::",
  DIRECTOR_L2_QUEUE_ORIGIN_PREFIX: "hisDirectorL2Queue::",
  DIRECTOR_L2_BATCH_ORIGIN_PREFIX: "hisDirectorL2Batch::",
  P205_L2_QUEUE_SCHEMA_VERSION: "hisP205L2SchemaVersion",
  P205_SIGNED_CACHE: "hisP205SignedCache",
  DISCHARGE_SETTINGS: "dischargeSettings",
  FORM_LEGEND_OPEN: "formLegendOpen",
  GUIDE_HINT_DISMISSED: "guideHintDismissed",
  MUC_A_DRAFTS: "hisMucADrafts",
});

export const DEFAULT_DISCHARGE_SETTINGS = Object.freeze({
  templateCase: TEMPLATE_CASES.LUNG,
  dischargeMode: DISCHARGE_MODES.RA_VIEN,
  departmentHeadCode: DEFAULT_DOCTOR.code,
  departmentHeadName: DEFAULT_DOCTOR.name,
  hospitalDirectorCode: DEFAULT_DOCTOR.code,
  hospitalDirectorName: DEFAULT_DOCTOR.name,
  consultationChairCode: DEFAULT_CONSULTATION_STAFF.chairCode,
  consultationChairName: DEFAULT_CONSULTATION_STAFF.chairName,
  consultationSurgeonCode: DEFAULT_CONSULTATION_STAFF.surgeonCode,
  consultationSurgeonName: DEFAULT_CONSULTATION_STAFF.surgeonName,
  consultationSecretaryCode: DEFAULT_CONSULTATION_STAFF.secretaryCode,
  consultationSecretaryName: DEFAULT_CONSULTATION_STAFF.secretaryName,
});

export const MESSAGE_TYPES = Object.freeze({
  GET_LATEST_SURGERY: "GET_LATEST_SURGERY",
  GET_AUTH_STATUS: "GET_AUTH_STATUS",
  GET_STAFF_DIRECTORY: "GET_STAFF_DIRECTORY",
  AUTOFILL_DISCHARGE: "AUTOFILL_DISCHARGE",
  GET_COVER_SHEET_STATUS: "GET_COVER_SHEET_STATUS",
  ASSIGN_COVER_SHEET_SIGNER: "ASSIGN_COVER_SHEET_SIGNER",
  GET_REFERRAL_STATUS: "GET_REFERRAL_STATUS",
  GET_PATIENT_ADDRESS: "GET_PATIENT_ADDRESS",
  CREATE_AND_SIGN_REFERRAL: "CREATE_AND_SIGN_REFERRAL",
  SIGN_REFERRAL_FOUR_FORMS: "SIGN_REFERRAL_FOUR_FORMS",
  SIGN_DISCHARGE_FOUR_FORMS: "SIGN_DISCHARGE_FOUR_FORMS",
  SIGN_DIRECTOR_TWO_FORMS: "SIGN_DIRECTOR_TWO_FORMS",
  GET_DIRECTOR_L2_QUEUE_STATE: "GET_DIRECTOR_L2_QUEUE_STATE",
  ADD_DIRECTOR_L2_QUEUE_ITEM: "ADD_DIRECTOR_L2_QUEUE_ITEM",
  REMOVE_DIRECTOR_L2_QUEUE_ITEM: "REMOVE_DIRECTOR_L2_QUEUE_ITEM",
  CLEAR_DIRECTOR_L2_QUEUE: "CLEAR_DIRECTOR_L2_QUEUE",
  RUN_DIRECTOR_L2_BATCH_SIGN: "RUN_DIRECTOR_L2_BATCH_SIGN",
  GET_CONSULTATION_CONTEXT: "GET_CONSULTATION_CONTEXT",
  GET_CONSULTATION_STATUS: "GET_CONSULTATION_STATUS",
  SIGN_CONSULTATION_EXTRACT: "SIGN_CONSULTATION_EXTRACT",
  RESOLVE_CONSULTATION_PATIENT: "RESOLVE_CONSULTATION_PATIENT",
  RUN_CONSULTATION_AUTOFILL_FROM_POPUP: "RUN_CONSULTATION_AUTOFILL_FROM_POPUP",
  GET_P205_L2_QUEUE_STATE: "GET_P205_L2_QUEUE_STATE",
  ADD_P205_L2_QUEUE_ITEM: "ADD_P205_L2_QUEUE_ITEM",
  REMOVE_P205_L2_QUEUE_ITEM: "REMOVE_P205_L2_QUEUE_ITEM",
  CLEAR_P205_L2_QUEUE: "CLEAR_P205_L2_QUEUE",
  RUN_P205_L2_BATCH_SIGN: "RUN_P205_L2_BATCH_SIGN",
  GET_PREOP_PIPELINE_STATE: "GET_PREOP_PIPELINE_STATE",
  RUN_PREOP_CARE_LEVEL2: "RUN_PREOP_CARE_LEVEL2",
  RUN_PREOP_ENEMA: "RUN_PREOP_ENEMA",
  RUN_PREOP_MEDICINE: "RUN_PREOP_MEDICINE",
  RUN_PREOP_MEAL: "RUN_PREOP_MEAL",
  RUN_PREOP_CEMENT: "RUN_PREOP_CEMENT",
  PREOP_PIPELINE_UPDATED: "PREOP_PIPELINE_UPDATED",
  AUTO_FILL_AND_SIGN_MUC_A: "AUTO_FILL_AND_SIGN_MUC_A",
  MUC_A_PROGRESS_UPDATED: "MUC_A_PROGRESS_UPDATED",
});

export const PREOP_STAGES = Object.freeze({
  IDLE: "IDLE",
  CARE_CREATED: "CARE_CREATED",
  ENEMA_ORDERED: "ENEMA_ORDERED",
  COMPLETED: "COMPLETED",
});

export const PREOP_CARE_PROGRESS_BY_CASE = Object.freeze({
  [TEMPLATE_CASES.LUNG]:
    "BỆNH NHÂN CÓ LỊCH MỔ, NHỊN ĂN, VỆ SINH THÂN THỂ. 01 ÁO NẸP CỘT SỐNG THẮT LƯNG CỨNG.",
  [TEMPLATE_CASES.CO]:
    "BỆNH NHÂN CÓ LỊCH MỔ, NHỊN ĂN, VỆ SINH THÂN THỂ. 01 COLIER CỔ",
});

export const PREOP_MEAL_PROGRESS_TEXT = "suất ăn";
export const PREOP_CARE_LEVEL_ID = 2;
export const PREOP_TREATMENT_SHEET_TYPE = 10;

export const PREOP_ENEMA_SERVICE_CODE = "09090090";
export const PREOP_ENEMA_FALLBACK_ID = 17891;

export const PREOP_ORDER_SET_ID = 21605;
export const PREOP_PHARMACY_CODE = "KL";
export const PREOP_FALLBACK_PHARMACY_ID = 402;
export const PREOP_DRUG_ORDER_TYPE = 20;
export const PREOP_DRUG_ACTIVE_REFUND_STATES = "0,10,20";
export const PREOP_SERVICE_ACTIVE_REFUND_STATES = "0,10,20,40,42";

export const PREOP_AGATOP_DRUG_ID = 46161;
export const PREOP_AGATOP_DRUG_CODE = "26.13124.4";
export const PREOP_STIPROL_DRUG_ID = 46119;
export const PREOP_STIPROL_DRUG_CODE = "26.13062.4";
export const PREOP_STIPROL_ROUTE_ID = 29;

export const PREOP_DRUG_SUBSTITUTIONS = Object.freeze([
  Object.freeze({
    id: "agatop_to_stiprol",
    original: Object.freeze({
      dichVuId: PREOP_AGATOP_DRUG_ID,
      ma: PREOP_AGATOP_DRUG_CODE,
      ten: "Agatop - 133ml",
    }),
    replacement: Object.freeze({
      dichVuId: PREOP_STIPROL_DRUG_ID,
      ma: PREOP_STIPROL_DRUG_CODE,
      ten: "Stiprol - 6.75g/9g",
      searchKeyword: "stip",
      soLuongChiDinh: 1,
      soLuong1Lan: 1,
      soLan1Ngay: 1,
      soNgay: 1,
      defaultDuongDungId: PREOP_STIPROL_ROUTE_ID,
      cachDung: "Thụt hậu môn - trực tràng ngày 1 lần, mỗi lần 1 tuýp",
      chiDinhDichVuKemTheo: true,
    }),
  }),
]);

export const PREOP_CEMENT_EXCLUDED_DRUGS = Object.freeze([
  Object.freeze({
    dichVuId: PREOP_AGATOP_DRUG_ID,
    ma: PREOP_AGATOP_DRUG_CODE,
    ten: "Agatop - 133ml",
  }),
  Object.freeze({
    dichVuId: PREOP_STIPROL_DRUG_ID,
    ma: PREOP_STIPROL_DRUG_CODE,
    ten: "Stiprol - 6.75g/9g",
  }),
]);

export const PREOP_MEAL_SERVICE_CODE = "PT00.Trưa";
export const PREOP_MEAL_FALLBACK_ID = 25236;
export const PREOP_MEAL_TYPE_ID = 2;

export const TREATMENT_SHEET_FORM_CODE = "P088";
export const TREATMENT_SHEET_REPORT_CODE = "EMR_BA077";
export const TREATMENT_SHEET_REPORT_ID = 369;
export const TREATMENT_SHEET_PHIEU_IN_QUERY =
  "maManHinh=007&maViTri=00701&dsChiDinhTuLoaiDichVu=210";

export const PREOP_DATE_MAX_OFFSET = 5;
export const PREOP_CARE_DEFAULT_DATE_OFFSET = 0;
export const PREOP_MEAL_DEFAULT_DATE_OFFSET = 1;
export const PREOP_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const PREOP_SESSION_MAX_ENTRIES = 100;

export const PREOP_DIAGNOSIS_SOURCES = Object.freeze({
  LATEST_SHEET: "latest_sheet",
  NOI_TRU_MAIN: "noi_tru_main",
  OTHER_WARD_SHEET: "other_ward_sheet",
  ADMISSION: "admission",
  COVER_SHEET: "cover_sheet",
  TONG_KET: "tong_ket",
  NONE: "none",
});

export const PREOP_MISSING_DIAGNOSIS_CODE = "MISSING_DIAGNOSIS";
export const PREOP_MISSING_DIAGNOSIS_MESSAGE =
  "Bệnh nhân chưa có chẩn đoán nào trên HIS (kể cả CĐ vào viện) — vui lòng nhập chẩn đoán trước khi tạo tờ điều trị.";
