import {
  EXTRACT_FORM_CODE,
  EXTRACT_LEVEL1_DIGITAL_SIGNED_STATE,
  EXTRACT_LEVEL2_SIGN_LEVEL,
  EXTRACT_REPORT_CODE,
  EXTRACT_REPORT_ID,
} from "./constants.js";
import { cloneJsonSafe, isPlainObject } from "./cover-sheet-domain.js";
import { formatDoctorDisplay } from "./discharge-domain.js";

export {
  CONSULTATION_FIELD_SPECS,
  CONSULTATION_SELECT_DEFAULTS,
  CONSULTATION_TEXT_TEMPLATES,
  buildConsultationAutofillPayload,
  buildConsultationPreOpSummaryText,
  extractPatientDemographics,
  extractPatientDepartment,
  formatDemographicPhrase,
  resolveConsultationDepartment,
  resolveConsultationStaff,
} from "./consultation-autofill-domain.js";

export {
  computeP205L2QueueDisplay,
  findLatestP205SignedRecord,
  getLegacyP205L2OriginStorageKeys,
  getP205L2BatchStateStorageKey,
  getP205L2QueueStorageKey,
  getP205SignedCacheStorageKey,
  removeP205L2QueueItem,
  sanitizeP205L2BatchState,
  sanitizeP205L2Queue,
  sanitizeP205L2QueueItem,
  sanitizeP205SignedCache,
  upsertP205L2Queue,
  upsertP205SignedCache,
} from "./ui-helpers.js";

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

function extractStaffCatalogRows(staffCatalog) {
  if (Array.isArray(staffCatalog?.data)) {
    return staffCatalog.data.filter((item) => isPlainObject(item));
  }
  if (Array.isArray(staffCatalog)) {
    return staffCatalog.filter((item) => isPlainObject(item));
  }
  return [];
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
