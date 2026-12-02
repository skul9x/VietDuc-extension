import {
  COVER_SHEET_API_PATH,
  COVER_SHEET_EDITOR_QUERY_DEFAULTS,
  COVER_SHEET_FORM_CODE,
  COVER_SHEET_REPORT_CODE,
  COVER_SHEET_REPORT_ID,
  COVER_SHEET_SIGN_LEVEL,
  COVER_SHEET_SIGN_POSITION,
  HIS_WEB_ORIGIN,
  MUC_A_API_PATH,
  MUC_A_EXCLUDED_FORM_CODES,
  MUC_A_FORM_CODE,
  MUC_A_REPORT_CODE,
  MUC_A_REPORT_ID,
  MUC_B_API_PATH,
  MUC_B_EXCLUDED_FORM_CODE,
  MUC_B_FORM_CODE,
  MUC_B_REPORT_CODE,
  MUC_B_REPORT_ID,
} from "./constants.js";

const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MUC_A_EXCLUDED_CODE_SET = new Set(MUC_A_EXCLUDED_FORM_CODES);
const MUC_A_EXCLUDED_REPORT_CODES = new Set([
  "EMR_BA002.1",
  "EMR_BA254",
  "EMR_BA369",
  "EMR_BA026",
  "EMR_BA027",
  "EMR_BA023",
]);
const MUC_A_EXCLUDED_REPORT_IDS = new Set([460, 331, 1202, 1214, 1201, 1902]);

/**
 * Checks whether a value is a non-null, non-array plain object.
 *
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Checks whether a field value is empty (`null`, `undefined`, or whitespace-only string).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isEmptyFieldValue(value) {
  return value === null || value === undefined || (typeof value === "string" && value.trim() === "");
}

/**
 * Safely deep-clones JSON-like values without mutating inputs.
 *
 * @template T
 * @param {T} value
 * @returns {T}
 */
export function cloneJsonSafe(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (typeof globalThis.structuredClone === "function") {
    try {
      return globalThis.structuredClone(value);
    } catch {
      // Fallback to JSON round-trip for objects with non-cloneable properties.
    }
  }
  return JSON.parse(JSON.stringify(value));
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

function isValidDiagnosisId(candidate) {
  if (isEmptyFieldValue(candidate)) {
    return false;
  }
  if (typeof candidate === "number") {
    return Number.isFinite(candidate) && candidate > 0;
  }
  if (typeof candidate === "string") {
    return candidate.trim() !== "";
  }
  return false;
}

function findLevel1Signature(dsChuKy) {
  if (!Array.isArray(dsChuKy)) {
    return null;
  }
  return (
    dsChuKy.find(
      (entry) =>
        isPlainObject(entry) &&
        (Number(entry.chuKySo) === COVER_SHEET_SIGN_LEVEL ||
          Number(entry?.id?.chuKySo) === COVER_SHEET_SIGN_LEVEL)
    ) ?? null
  );
}

/**
 * Strictly selects the Surgical Cover Sheet (`P478` / `EMR_BA001.1` / `baoCaoId: 1002`)
 * from a `phieu-in/{id}` response payload, excluding decoy forms such as `P035` (`EMR_BA254`).
 *
 * @param {unknown} phieuInPayload
 * @returns {{
 *   baoCaoId: number,
 *   maBaoCao: string,
 *   maPhieu: string,
 *   apiBaoCao: string,
 *   kySo: boolean,
 *   khongIn: boolean,
 *   soPhieu: string | null,
 *   soCapKy: number | null,
 *   trangThai: number | null,
 *   lichSuKyId: number | string | null,
 *   dsChuKy: Array<object>,
 *   quyenKyTiepTheoId: number | null
 * } | null}
 */
export function selectCoverSheetForm(phieuInPayload) {
  if (!isPlainObject(phieuInPayload) || !Array.isArray(phieuInPayload.data)) {
    return null;
  }

  const group = phieuInPayload.data.find(
    (item) =>
      isPlainObject(item) &&
      (item.ma === COVER_SHEET_FORM_CODE ||
        item.maPhieu === COVER_SHEET_FORM_CODE ||
        item.maBaoCao === COVER_SHEET_REPORT_CODE ||
        Number(item.baoCaoId) === COVER_SHEET_REPORT_ID)
  );

  if (!group) {
    return null;
  }

  const firstForm =
    Array.isArray(group.dsSoPhieu) && isPlainObject(group.dsSoPhieu[0])
      ? group.dsSoPhieu[0]
      : null;

  return {
    baoCaoId: firstForm?.baoCaoId ?? group.baoCaoId ?? COVER_SHEET_REPORT_ID,
    maBaoCao: firstForm?.maBaoCao ?? group.maBaoCao ?? COVER_SHEET_REPORT_CODE,
    maPhieu: firstForm?.maPhieu ?? group.ma ?? group.maPhieu ?? COVER_SHEET_FORM_CODE,
    apiBaoCao: group.apiBaoCao ?? COVER_SHEET_API_PATH,
    kySo:
      typeof group.kySo === "boolean"
        ? group.kySo
        : typeof firstForm?.kySo === "boolean"
          ? firstForm.kySo
          : true,
    khongIn:
      typeof group.khongIn === "boolean"
        ? group.khongIn
        : typeof firstForm?.khongIn === "boolean"
          ? firstForm.khongIn
          : false,
    soPhieu: firstForm?.soPhieu ?? null,
    soCapKy: firstForm?.soCapKy ?? null,
    trangThai: firstForm?.trangThai ?? null,
    lichSuKyId: firstForm?.lichSuKyId ?? null,
    dsChuKy: Array.isArray(firstForm?.dsChuKy) ? cloneJsonSafe(firstForm.dsChuKy) : [],
    quyenKyTiepTheoId: firstForm?.quyenKyTiepTheoId ?? null,
  };
}

/**
 * Extracts 2-layer idempotent signing state from `phieu-in` form metadata and/or
 * `GET /api/his/v1/nb-benh-an-to-bia/{id}` payload.
 *
 * @param {{ formMeta?: object | null, coverSheetData?: object | null }} [input]
 * @returns {{
 *   signed: boolean,
 *   trangThai: number | null,
 *   lichSuKyId: number | string | null,
 *   signerName: string | null,
 *   signerId: number | string | null,
 *   fileTruocKy: string | null,
 *   fileSauKy: string | null
 * }}
 */
export function extractCoverSheetSignStatus({ formMeta = null, coverSheetData = null } = {}) {
  const formLevel1 = findLevel1Signature(formMeta?.dsChuKy);
  const dataLichSuKy = isPlainObject(coverSheetData?.lichSuKy) ? coverSheetData.lichSuKy : null;
  const dataLevel1 = findLevel1Signature(dataLichSuKy?.dsChuKy);
  const level1Entry = formLevel1 ?? dataLevel1;

  const trangThaiRaw =
    formMeta?.trangThai ?? level1Entry?.trangThai ?? (dataLichSuKy ? 10 : null);
  const hasSignedTrangThai =
    trangThaiRaw !== null &&
    trangThaiRaw !== undefined &&
    Number.isFinite(Number(trangThaiRaw)) &&
    Number(trangThaiRaw) >= 10;

  const lichSuKyId =
    formMeta?.lichSuKyId ??
    dataLichSuKy?.id ??
    (isPlainObject(level1Entry?.id) ? level1Entry.id.id : level1Entry?.id) ??
    null;

  const signed = Boolean(
    hasSignedTrangThai ||
      formMeta?.lichSuKyId != null ||
      level1Entry !== null ||
      coverSheetData?.lichSuKy != null
  );

  const signerName = normalizeOptionalText(level1Entry?.tenNguoiKy);
  const signerId =
    level1Entry?.nguoiKyId ??
    (Array.isArray(dataLichSuKy?.dsNguoiTrinhKyId)
      ? dataLichSuKy.dsNguoiTrinhKyId[0] ?? null
      : null);
  const fileTruocKy =
    normalizeOptionalText(level1Entry?.fileTruocKy) ??
    normalizeOptionalText(dataLichSuKy?.fileTruocKy) ??
    normalizeOptionalText(dataLichSuKy?.duongDan);
  const fileSauKy =
    normalizeOptionalText(level1Entry?.fileSauKy) ??
    normalizeOptionalText(dataLichSuKy?.fileSauKy);

  return {
    signed,
    trangThai: trangThaiRaw ?? null,
    lichSuKyId,
    signerName,
    signerId,
    fileTruocKy,
    fileSauKy,
  };
}

function normalizeWebOrigin(webOrigin) {
  if (typeof webOrigin !== "string") {
    return HIS_WEB_ORIGIN;
  }
  const trimmed = webOrigin.trim().replace(/\/+$/, "");
  return trimmed || HIS_WEB_ORIGIN;
}

function parseTimestampForSort(rawValue) {
  if (typeof rawValue !== "string" || rawValue.trim() === "") {
    return Number.NEGATIVE_INFINITY;
  }
  const ms = Date.parse(rawValue.trim());
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
}

function selectLatestSoPhieuEntry(group) {
  const entries = Array.isArray(group?.dsSoPhieu)
    ? group.dsSoPhieu.filter((entry) => isPlainObject(entry))
    : [];
  if (entries.length === 0) {
    return null;
  }
  if (entries.length === 1) {
    return entries[0];
  }
  const sorted = entries
    .map((entry, index) => ({
      entry,
      index,
      timeMs: parseTimestampForSort(entry.thoiGianThucHien),
    }))
    .sort((a, b) => {
      if (b.timeMs !== a.timeMs) {
        return b.timeMs - a.timeMs;
      }
      return a.index - b.index;
    });
  return sorted[0].entry;
}

function flattenOneLevelPlainObjects(sourceObj, targetObj) {
  for (const [key, value] of Object.entries(sourceObj)) {
    if (UNSAFE_OBJECT_KEYS.has(key) || !isPlainObject(value)) {
      continue;
    }
    for (const [childKey, childVal] of Object.entries(value)) {
      if (UNSAFE_OBJECT_KEYS.has(childKey)) {
        continue;
      }
      targetObj[`${key}_${childKey}`] = cloneJsonSafe(childVal);
    }
  }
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
 * Builds the exact HIS web Editor URL for the Surgical Cover Sheet (`P478`).
 *
 * @param {string | number} patientId
 * @param {object | null} [formMeta]
 * @param {string} [webOrigin]
 * @returns {string}
 */
export function buildCoverSheetEditorUrl(
  patientId,
  formMeta = null,
  webOrigin = HIS_WEB_ORIGIN
) {
  return buildBaoCaoEditorUrl({
    patientId,
    formMeta,
    webOrigin,
    defaultReportCode: COVER_SHEET_REPORT_CODE,
    defaultFormCode: COVER_SHEET_FORM_CODE,
    defaultReportId: COVER_SHEET_REPORT_ID,
    baoCaoIdFirst: false,
  });
}

/**
 * Resolves the primary ICD diagnosis ID from a cover sheet object using strict fallback priority.
 *
 * @param {unknown} coverSheetData
 * @returns {number | string | null}
 */
export function resolvePrimaryDiagnosisId(coverSheetData) {
  if (!isPlainObject(coverSheetData)) {
    return null;
  }

  const candidates = [
    coverSheetData.cdVaoDieuTriId,
    coverSheetData.cdKhoaKhamBenhId,
    Array.isArray(coverSheetData.dsCdVaoVienId) ? coverSheetData.dsCdVaoVienId[0] : null,
    Array.isArray(coverSheetData.benhAn?.dsCdChinhId) ? coverSheetData.benhAn.dsCdChinhId[0] : null,
    Array.isArray(coverSheetData.dsCdChinh) ? coverSheetData.dsCdChinh[0]?.id : null,
  ];

  for (const candidate of candidates) {
    if (isValidDiagnosisId(candidate)) {
      return typeof candidate === "string" ? candidate.trim() : candidate;
    }
  }

  return null;
}

/**
 * Conditionally fills empty `cdTruocPhauThuatId` and `cdSauPhauThuatId` on a cloned copy
 * of `coverSheetData` while preserving any already populated values.
 *
 * @param {Record<string, unknown>} coverSheetData
 * @returns {{
 *   data: Record<string, unknown>,
 *   filledPreOp: boolean,
 *   filledPostOp: boolean,
 *   primaryDiagnosisId: number | string | null
 * }}
 */
export function applyConditionalSurgeryDiagnoses(coverSheetData) {
  if (!isPlainObject(coverSheetData)) {
    throw new Error("coverSheetData must be a plain object.");
  }

  const data = cloneJsonSafe(coverSheetData);
  const primaryDiagnosisId = resolvePrimaryDiagnosisId(data);
  const preOpEmpty = isEmptyFieldValue(data.cdTruocPhauThuatId);
  const postOpEmpty = isEmptyFieldValue(data.cdSauPhauThuatId);

  let filledPreOp = false;
  let filledPostOp = false;

  if (primaryDiagnosisId !== null) {
    if (preOpEmpty) {
      data.cdTruocPhauThuatId = primaryDiagnosisId;
      filledPreOp = true;
    }
    if (postOpEmpty) {
      data.cdSauPhauThuatId = primaryDiagnosisId;
      filledPostOp = true;
    }
  } else {
    if (preOpEmpty) {
      data.cdTruocPhauThuatId = null;
    }
    if (postOpEmpty) {
      data.cdSauPhauThuatId = null;
    }
  }

  return {
    data,
    filledPreOp,
    filledPostOp,
    primaryDiagnosisId,
  };
}

/**
 * Builds the `PUT /api/his/v1/nb-benh-an-to-bia/{id}` request body matching HIS Editor serialization.
 *
 * @param {{ coverSheetData: Record<string, unknown>, patientId: string | number, formMeta?: object | null }} input
 * @returns {{
 *   payload: Record<string, unknown>,
 *   filledPreOp: boolean,
 *   filledPostOp: boolean,
 *   primaryDiagnosisId: number | string | null
 * }}
 */
export function buildCoverSheetPutPayload({ coverSheetData, patientId, formMeta = null } = {}) {
  const normalizedPatientId = normalizeRequiredIdString(patientId, "patientId");
  const { data: payload, filledPreOp, filledPostOp, primaryDiagnosisId } =
    applyConditionalSurgeryDiagnoses(coverSheetData);

  if (filledPreOp) {
    payload.cdTruocPhauThuatId = String(primaryDiagnosisId);
  }
  if (filledPostOp) {
    payload.cdSauPhauThuatId = String(primaryDiagnosisId);
  }

  delete payload.id;

  payload.baoCaoId = String(formMeta?.baoCaoId ?? COVER_SHEET_REPORT_ID);
  payload.nbDotDieuTriId = normalizedPatientId;
  payload.duLieu1 = isPlainObject(coverSheetData?.duLieu1)
    ? cloneJsonSafe(coverSheetData.duLieu1)
    : { thanhTien: null };
  payload.maManHinh = COVER_SHEET_EDITOR_QUERY_DEFAULTS.maManHinh;
  payload.maViTri = COVER_SHEET_EDITOR_QUERY_DEFAULTS.maViTri;
  payload.chiDinhTuLoaiDichVu = COVER_SHEET_EDITOR_QUERY_DEFAULTS.chiDinhTuLoaiDichVu;
  payload.kySo = String(formMeta?.kySo ?? COVER_SHEET_EDITOR_QUERY_DEFAULTS.kySo);
  payload.maPhieuKy = normalizeOptionalText(formMeta?.maPhieu) ?? COVER_SHEET_FORM_CODE;
  payload.khongIn = String(formMeta?.khongIn ?? COVER_SHEET_EDITOR_QUERY_DEFAULTS.khongIn);

  return {
    payload,
    filledPreOp,
    filledPostOp,
    primaryDiagnosisId,
  };
}

/**
 * Flattens 1-level plain-object properties (`${parentKey}_${childKey}`) into `duLieu`
 * for `POST /api/his/v1/nv-lich-su-ky/trinh-ky`, keeping arrays intact and setting
 * `cdTuVong`, `duLieu1`, and `uniqKey`.
 *
 * @param {Record<string, unknown>} savedCoverSheetData
 * @param {{ uuidGenerator?: () => string }} [options]
 * @returns {Record<string, unknown>}
 */
export function flattenCoverSheetDuLieu(savedCoverSheetData, { uuidGenerator } = {}) {
  if (!isPlainObject(savedCoverSheetData)) {
    throw new Error("savedCoverSheetData must be a plain object.");
  }

  const duLieu = cloneJsonSafe(savedCoverSheetData);
  flattenOneLevelPlainObjects(savedCoverSheetData, duLieu);

  duLieu.cdTuVong = isPlainObject(savedCoverSheetData.cdTuVong)
    ? cloneJsonSafe(savedCoverSheetData.cdTuVong)
    : {};
  duLieu.duLieu1 = isPlainObject(savedCoverSheetData.duLieu1)
    ? cloneJsonSafe(savedCoverSheetData.duLieu1)
    : { thanhTien: null };

  const resolveUuid =
    typeof uuidGenerator === "function" ? uuidGenerator : () => globalThis.crypto.randomUUID();
  duLieu.uniqKey = resolveUuid();

  return duLieu;
}

/**
 * Builds the `POST /api/his/v1/nv-lich-su-ky/trinh-ky` request payload for Level-1 signing.
 *
 * @param {{
 *   savedCoverSheetData: Record<string, unknown>,
 *   patientId: string | number,
 *   formMeta?: object | null,
 *   nguoiKyId: number | string,
 *   uuidGenerator?: () => string
 * }} input
 * @returns {{
 *   baoCaoId: number,
 *   soPhieu: string,
 *   nbDotDieuTriId: string,
 *   khoaChiDinhId: null,
 *   khoaThucHienId: null,
 *   duLieu: Record<string, unknown>,
 *   chuKySo: number,
 *   viTri: number,
 *   nguoiKyId: number
 * }}
 */
export function buildTrinhKyPayload({
  savedCoverSheetData,
  patientId,
  formMeta = null,
  nguoiKyId,
  uuidGenerator,
} = {}) {
  const normalizedPatientId = normalizeRequiredIdString(patientId, "patientId");
  const validatedSignerId = parsePositiveInteger(nguoiKyId);
  if (validatedSignerId === null) {
    throw new Error("Invalid nguoiKyId: expected a positive finite integer.");
  }

  const rawBaoCaoId = Number(formMeta?.baoCaoId ?? COVER_SHEET_REPORT_ID);
  const baoCaoId = Number.isFinite(rawBaoCaoId) && rawBaoCaoId > 0 ? rawBaoCaoId : COVER_SHEET_REPORT_ID;
  const soPhieu = normalizeOptionalText(formMeta?.soPhieu) ?? normalizedPatientId;

  const duLieu = flattenCoverSheetDuLieu(savedCoverSheetData, { uuidGenerator });

  return {
    baoCaoId,
    soPhieu,
    nbDotDieuTriId: normalizedPatientId,
    khoaChiDinhId: null,
    khoaThucHienId: null,
    duLieu,
    chuKySo: COVER_SHEET_SIGN_LEVEL,
    viTri: COVER_SHEET_SIGN_POSITION,
    nguoiKyId: validatedSignerId,
  };
}

/**
 * Strictly selects Mục B (`P116` / `EMR_BA002.2` / `baoCaoId: 493`) from a `phieu-in/{id}`
 * response payload while explicitly rejecting decoy `P126` (`EMR_BA005.2` / `349`).
 *
 * @param {unknown} phieuInPayload
 * @returns {{
 *   baoCaoId: number,
 *   maBaoCao: string,
 *   maPhieu: string,
 *   apiBaoCao: string,
 *   kySo: boolean,
 *   khongIn: boolean,
 *   soPhieu: string | null,
 *   soCapKy: number | null,
 *   trangThai: number | null,
 *   lichSuKyId: number | string | null,
 *   dsChuKy: Array<object>,
 *   quyenKyTiepTheoId: number | null
 * } | null}
 */
export function selectMucBForm(phieuInPayload) {
  if (!isPlainObject(phieuInPayload) || !Array.isArray(phieuInPayload.data)) {
    return null;
  }

  const group = phieuInPayload.data.find((item) => {
    if (!isPlainObject(item)) {
      return false;
    }
    const isExcluded =
      item.ma === MUC_B_EXCLUDED_FORM_CODE ||
      item.maPhieu === MUC_B_EXCLUDED_FORM_CODE ||
      item.maBaoCao === "EMR_BA005.2" ||
      Number(item.baoCaoId) === 349;
    if (isExcluded) {
      return false;
    }
    return (
      item.ma === MUC_B_FORM_CODE ||
      item.maPhieu === MUC_B_FORM_CODE ||
      item.maBaoCao === MUC_B_REPORT_CODE ||
      Number(item.baoCaoId) === MUC_B_REPORT_ID
    );
  });

  if (!group) {
    return null;
  }

  const latest = selectLatestSoPhieuEntry(group);

  return {
    baoCaoId: latest?.baoCaoId ?? group.baoCaoId ?? MUC_B_REPORT_ID,
    maBaoCao: latest?.maBaoCao ?? group.maBaoCao ?? MUC_B_REPORT_CODE,
    maPhieu: latest?.maPhieu ?? group.ma ?? group.maPhieu ?? MUC_B_FORM_CODE,
    apiBaoCao: group.apiBaoCao ?? MUC_B_API_PATH,
    kySo:
      typeof group.kySo === "boolean"
        ? group.kySo
        : typeof latest?.kySo === "boolean"
          ? latest.kySo
          : true,
    khongIn:
      typeof group.khongIn === "boolean"
        ? group.khongIn
        : typeof latest?.khongIn === "boolean"
          ? latest.khongIn
          : false,
    soPhieu: latest?.soPhieu ?? null,
    soCapKy: latest?.soCapKy ?? null,
    trangThai: latest?.trangThai ?? null,
    lichSuKyId: latest?.lichSuKyId ?? null,
    dsChuKy: Array.isArray(latest?.dsChuKy) ? cloneJsonSafe(latest.dsChuKy) : [],
    quyenKyTiepTheoId: latest?.quyenKyTiepTheoId ?? null,
  };
}

/**
 * Extracts Level-1 signing status from `phieu-in` form metadata and/or editor record payload.
 *
 * @param {object | null} [formMeta]
 * @param {object | null} [editorRecord]
 * @returns {{
 *   signed: boolean,
 *   trangThai: number | null,
 *   lichSuKyId: number | string | null,
 *   signerName: string | null,
 *   signerId: number | string | null,
 *   fileTruocKy: string | null,
 *   fileSauKy: string | null,
 *   quyenKyTiepTheoId: number | null
 * }}
 */
export function extractLevel1FormSignStatus(formMeta = null, editorRecord = null) {
  let resolvedFormMeta = formMeta;
  let resolvedEditorRecord = editorRecord;
  if (
    editorRecord === null &&
    isPlainObject(formMeta) &&
    ("formMeta" in formMeta || "editorRecord" in formMeta)
  ) {
    resolvedFormMeta = formMeta.formMeta ?? null;
    resolvedEditorRecord = formMeta.editorRecord ?? null;
  }

  const formDsChuKy = Array.isArray(resolvedFormMeta?.dsChuKy) ? resolvedFormMeta.dsChuKy : [];
  const dataLichSuKy = isPlainObject(resolvedEditorRecord?.lichSuKy)
    ? resolvedEditorRecord.lichSuKy
    : null;
  const dataDsChuKy = Array.isArray(dataLichSuKy?.dsChuKy) ? dataLichSuKy.dsChuKy : [];

  const formLevel1 =
    findLevel1Signature(formDsChuKy) ?? (isPlainObject(formDsChuKy[0]) ? formDsChuKy[0] : null);
  const dataLevel1 =
    findLevel1Signature(dataDsChuKy) ?? (isPlainObject(dataDsChuKy[0]) ? dataDsChuKy[0] : null);
  const level1Entry = formLevel1 ?? dataLevel1 ?? null;

  const trangThaiRaw =
    resolvedFormMeta?.trangThai ?? level1Entry?.trangThai ?? dataLichSuKy?.trangThai ?? null;
  const hasSignedTrangThai =
    trangThaiRaw !== null &&
    trangThaiRaw !== undefined &&
    Number.isFinite(Number(trangThaiRaw)) &&
    Number(trangThaiRaw) >= 10;

  const lichSuKyId =
    resolvedFormMeta?.lichSuKyId ??
    dataLichSuKy?.id ??
    (isPlainObject(level1Entry?.id) ? level1Entry.id.id : level1Entry?.id) ??
    null;

  const hasAnyChuKy = formDsChuKy.length > 0 || dataDsChuKy.length > 0;
  const signed = Boolean(
    lichSuKyId != null ||
      hasSignedTrangThai ||
      hasAnyChuKy ||
      resolvedEditorRecord?.lichSuKy != null
  );

  const signerName = normalizeOptionalText(level1Entry?.tenNguoiKy);
  const signerId =
    level1Entry?.nguoiKyId ??
    (Array.isArray(dataLichSuKy?.dsNguoiTrinhKyId)
      ? dataLichSuKy.dsNguoiTrinhKyId[0] ?? null
      : null);
  const fileTruocKy =
    normalizeOptionalText(level1Entry?.fileTruocKy) ??
    normalizeOptionalText(dataLichSuKy?.fileTruocKy) ??
    normalizeOptionalText(dataLichSuKy?.duongDan);
  const fileSauKy =
    normalizeOptionalText(level1Entry?.fileSauKy) ??
    normalizeOptionalText(dataLichSuKy?.fileSauKy);

  return {
    signed,
    trangThai: trangThaiRaw ?? null,
    lichSuKyId,
    signerName,
    signerId,
    fileTruocKy,
    fileSauKy,
    quyenKyTiepTheoId:
      resolvedFormMeta?.quyenKyTiepTheoId ?? dataLichSuKy?.quyenKyTiepTheoId ?? null,
  };
}

/**
 * Extracts Level-1 signing status for Mục B (`P116`) from `phieu-in` metadata and/or
 * `GET /api/his/v1/nb-benh-an-muc-b/{id}` payload.
 *
 * @param {object | null} [formMeta]
 * @param {object | null} [editorRecord]
 * @returns {{
 *   signed: boolean,
 *   trangThai: number | null,
 *   lichSuKyId: number | string | null,
 *   signerName: string | null,
 *   signerId: number | string | null,
 *   fileTruocKy: string | null,
 *   fileSauKy: string | null,
 *   quyenKyTiepTheoId: number | null
 * }}
 */
export function extractMucBSignStatus(formMeta = null, editorRecord = null) {
  return extractLevel1FormSignStatus(formMeta, editorRecord);
}

/**
 * Strictly selects Mục A - Bệnh án Ngoại khoa [HC] (`P123` / `EMR_BA012` / `baoCaoId: 463`)
 * from a `phieu-in/{id}` response payload while excluding `P117`, `P035`, and eye Mục A decoys.
 *
 * @param {unknown} phieuInPayload
 * @returns {{
 *   baoCaoId: number,
 *   maBaoCao: string,
 *   maPhieu: string,
 *   apiBaoCao: string,
 *   kySo: boolean,
 *   khongIn: boolean,
 *   soPhieu: string | null,
 *   soCapKy: number | null,
 *   trangThai: number | null,
 *   lichSuKyId: number | string | null,
 *   dsChuKy: Array<object>,
 *   quyenKyTiepTheoId: number | null
 * } | null}
 */
export function selectMucAForm(phieuInPayload) {
  if (!isPlainObject(phieuInPayload) || !Array.isArray(phieuInPayload.data)) {
    return null;
  }

  const group = phieuInPayload.data.find((item) => {
    if (!isPlainObject(item)) {
      return false;
    }
    const isExcluded =
      MUC_A_EXCLUDED_CODE_SET.has(item.ma) ||
      MUC_A_EXCLUDED_CODE_SET.has(item.maPhieu) ||
      MUC_A_EXCLUDED_REPORT_CODES.has(item.maBaoCao) ||
      MUC_A_EXCLUDED_REPORT_IDS.has(Number(item.baoCaoId));
    if (isExcluded) {
      return false;
    }
    return (
      item.ma === MUC_A_FORM_CODE ||
      item.maPhieu === MUC_A_FORM_CODE ||
      item.maBaoCao === MUC_A_REPORT_CODE ||
      Number(item.baoCaoId) === MUC_A_REPORT_ID
    );
  });

  if (!group) {
    return null;
  }

  const latestRaw = selectLatestSoPhieuEntry(group);
  const latest =
    latestRaw && !MUC_A_EXCLUDED_CODE_SET.has(latestRaw.maPhieu) ? latestRaw : null;

  return {
    baoCaoId: latest?.baoCaoId ?? group.baoCaoId ?? MUC_A_REPORT_ID,
    maBaoCao: latest?.maBaoCao ?? group.maBaoCao ?? MUC_A_REPORT_CODE,
    maPhieu: latest?.maPhieu ?? group.ma ?? group.maPhieu ?? MUC_A_FORM_CODE,
    apiBaoCao: group.apiBaoCao ?? MUC_A_API_PATH,
    kySo:
      typeof group.kySo === "boolean"
        ? group.kySo
        : typeof latest?.kySo === "boolean"
          ? latest.kySo
          : true,
    khongIn:
      typeof group.khongIn === "boolean"
        ? group.khongIn
        : typeof latest?.khongIn === "boolean"
          ? latest.khongIn
          : false,
    soPhieu: latest?.soPhieu ?? null,
    soCapKy: latest?.soCapKy ?? null,
    trangThai: latest?.trangThai ?? null,
    lichSuKyId: latest?.lichSuKyId ?? null,
    dsChuKy: Array.isArray(latest?.dsChuKy) ? cloneJsonSafe(latest.dsChuKy) : [],
    quyenKyTiepTheoId: latest?.quyenKyTiepTheoId ?? null,
  };
}

/**
 * Extracts Level-1 signing status for Mục A (`P123`) from `phieu-in` metadata and/or editor record.
 *
 * @param {object | null} [formMeta]
 * @param {object | null} [editorRecord]
 * @returns {{
 *   signed: boolean,
 *   trangThai: number | null,
 *   lichSuKyId: number | string | null,
 *   signerName: string | null,
 *   signerId: number | string | null,
 *   fileTruocKy: string | null,
 *   fileSauKy: string | null,
 *   quyenKyTiepTheoId: number | null
 * }}
 */
export function extractMucASignStatus(formMeta = null, editorRecord = null) {
  return extractLevel1FormSignStatus(formMeta, editorRecord);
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
 * Builds the exact HIS web Editor URL for Mục B (`P116` / `EMR_BA002.2` / `baoCaoId: 493`).
 *
 * @param {string | number} patientId
 * @param {object | null} [formMeta]
 * @param {string} [webOrigin]
 * @returns {string}
 */
export function buildMucBEditorUrl(patientId, formMeta = null, webOrigin = HIS_WEB_ORIGIN) {
  return buildBaoCaoEditorUrl({
    patientId,
    formMeta,
    webOrigin,
    defaultReportCode: MUC_B_REPORT_CODE,
    defaultFormCode: MUC_B_FORM_CODE,
    defaultReportId: MUC_B_REPORT_ID,
    baoCaoIdFirst: true,
  });
}

/**
 * Builds the `PUT /api/his/v1/nb-benh-an-muc-b/{id}` request body matching HIS Editor serialization.
 *
 * @param {Record<string, unknown>} editorRecord
 * @param {string | number} patientId
 * @param {object | null} [formMeta]
 * @returns {Record<string, unknown>}
 */
export function buildMucBPutPayload(editorRecord, patientId, formMeta = null) {
  if (!isPlainObject(editorRecord)) {
    throw new Error("editorRecord must be a plain object.");
  }
  const normalizedPatientId = normalizeRequiredIdString(patientId, "patientId");
  const payload = cloneJsonSafe(editorRecord);
  delete payload.id;

  payload.baoCaoId = String(formMeta?.baoCaoId ?? MUC_B_REPORT_ID);
  payload.nbDotDieuTriId = normalizedPatientId;
  payload.duLieu1 = isPlainObject(editorRecord.duLieu1)
    ? cloneJsonSafe(editorRecord.duLieu1)
    : { thanhTien: null };
  payload.maManHinh = COVER_SHEET_EDITOR_QUERY_DEFAULTS.maManHinh;
  payload.maViTri = COVER_SHEET_EDITOR_QUERY_DEFAULTS.maViTri;
  payload.chiDinhTuLoaiDichVu = COVER_SHEET_EDITOR_QUERY_DEFAULTS.chiDinhTuLoaiDichVu;
  payload.kySo = String(formMeta?.kySo ?? COVER_SHEET_EDITOR_QUERY_DEFAULTS.kySo);
  payload.maPhieuKy = normalizeOptionalText(formMeta?.maPhieu) ?? MUC_B_FORM_CODE;
  payload.khongIn = String(formMeta?.khongIn ?? COVER_SHEET_EDITOR_QUERY_DEFAULTS.khongIn);

  return payload;
}

/**
 * Flattens 1-level plain-object properties (`${parentKey}_${childKey}`) into `duLieu`
 * for Mục B (`P116`) `POST /api/his/v1/nv-lich-su-ky/trinh-ky`, preserving all 7 nested
 * category objects and arrays while ensuring `duLieu1: { thanhTien: null }` and omitting `cdTuVong`.
 *
 * @param {Record<string, unknown>} savedMucBData
 * @returns {Record<string, unknown>}
 */
export function flattenMucBDuLieu(savedMucBData) {
  if (!isPlainObject(savedMucBData)) {
    throw new Error("savedMucBData must be a plain object.");
  }

  const duLieu = cloneJsonSafe(savedMucBData);
  flattenOneLevelPlainObjects(savedMucBData, duLieu);

  duLieu.duLieu1 = isPlainObject(savedMucBData.duLieu1)
    ? cloneJsonSafe(savedMucBData.duLieu1)
    : { thanhTien: null };

  return duLieu;
}

/**
 * Builds the `POST /api/his/v1/nv-lich-su-ky/trinh-ky` request payload for Mục B (`P116`).
 *
 * @param {{
 *   duLieu?: Record<string, unknown>,
 *   savedMucBData?: Record<string, unknown>,
 *   patientId: string | number,
 *   formMeta?: object | null,
 *   nguoiKyId: number | string
 * }} input
 * @returns {{
 *   baoCaoId: number,
 *   soPhieu: string,
 *   nbDotDieuTriId: string,
 *   khoaChiDinhId: null,
 *   khoaThucHienId: null,
 *   duLieu: Record<string, unknown>,
 *   chuKySo: number,
 *   viTri: number,
 *   nguoiKyId: number
 * }}
 */
export function buildMucBTrinhKyPayload({
  duLieu,
  savedMucBData,
  patientId,
  formMeta = null,
  nguoiKyId,
} = {}) {
  const normalizedPatientId = normalizeRequiredIdString(patientId, "patientId");
  const validatedSignerId = parsePositiveInteger(nguoiKyId);
  if (validatedSignerId === null) {
    throw new Error("Invalid nguoiKyId: expected a positive finite integer.");
  }

  const rawBaoCaoId = Number(formMeta?.baoCaoId ?? MUC_B_REPORT_ID);
  const baoCaoId = Number.isFinite(rawBaoCaoId) && rawBaoCaoId > 0 ? rawBaoCaoId : MUC_B_REPORT_ID;
  const soPhieu = normalizeOptionalText(formMeta?.soPhieu) ?? normalizedPatientId;

  const resolvedDuLieu = isPlainObject(duLieu)
    ? cloneJsonSafe(duLieu)
    : flattenMucBDuLieu(savedMucBData);

  return {
    baoCaoId,
    soPhieu,
    nbDotDieuTriId: normalizedPatientId,
    khoaChiDinhId: null,
    khoaThucHienId: null,
    duLieu: resolvedDuLieu,
    chuKySo: COVER_SHEET_SIGN_LEVEL,
    viTri: COVER_SHEET_SIGN_POSITION,
    nguoiKyId: validatedSignerId,
  };
}
