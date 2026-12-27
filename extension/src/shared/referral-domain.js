import {
  ALL_FOUR_FORM_SPECS,
  DEFAULT_DISCHARGE_SETTINGS,
  DIRECTOR_SIGN_FORM_SPECS,
  DIRECTOR_SIGN_LEVEL,
  DISCHARGE_FOUR_FORM_SPECS,
  DISCHARGE_MODES,
  FOUR_FORM_SPECS_BY_MODE,
  REFERRAL_DEFAULTS,
  REFERRAL_FORM_CODE,
  REFERRAL_FOUR_FORM_SPECS,
  REFERRAL_REPORT_CODE,
  REFERRAL_REPORT_ID,
} from "./constants.js";
import {
  cloneJsonSafe,
  findSignatureByLevel,
  isPlainObject,
  isSignatureEntryAssigned,
} from "./cover-sheet-domain.js";
import {
  buildClinicalCourseText,
  formatDoctorDisplay,
  normalizeDiagnosis,
  normalizeDischargeMode,
  normalizeTemplateCase,
  REFERRAL_ADVICE_TEXT,
  wrapBoldHtml,
} from "./discharge-domain.js";
import {
  buildDirectorFormsSnapshot,
  buildPatientDetailWebUrl,
  computeDirectorL2QueueDisplay,
  computeDirectorL2QueueRowDisplay,
  computeFourFormsDisplay,
  deriveDirectorQueueItemStatus,
  getDirectorL2BatchStateStorageKey,
  getDirectorL2QueueStorageKey,
  getFourFormLegendEntries,
  removeDirectorL2QueueItem,
  sanitizeDirectorFormsSnapshot,
  sanitizeDirectorL2BatchState,
  sanitizeDirectorL2Queue,
  sanitizeDirectorL2QueueItem,
  upsertDirectorL2Queue,
} from "./ui-helpers.js";

export {
  buildDirectorFormsSnapshot,
  buildPatientDetailWebUrl,
  computeDirectorL2QueueDisplay,
  computeDirectorL2QueueRowDisplay,
  computeFourFormsDisplay,
  deriveDirectorQueueItemStatus,
  getDirectorL2BatchStateStorageKey,
  getDirectorL2QueueStorageKey,
  getFourFormLegendEntries,
  removeDirectorL2QueueItem,
  sanitizeDirectorFormsSnapshot,
  sanitizeDirectorL2BatchState,
  sanitizeDirectorL2Queue,
  sanitizeDirectorL2QueueItem,
  upsertDirectorL2Queue,
};

const VIETNAM_TIMEZONE = "Asia/Bangkok";
const VIETNAM_DATE_TIME_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: VIETNAM_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

const HIS_LOCAL_DATETIME_REGEX = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?$/;
const HIS_PLUS07_DATETIME_REGEX = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?\+07:00$/;
const HIS_DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_PREFIX_REGEX = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/;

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

function isValidCalendarDateTime(yearStr, monthStr, dayStr, hourStr, minuteStr, secondStr) {
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const hour = Number(hourStr);
  const minute = Number(minuteStr);
  const second = Number(secondStr);

  if (
    !Number.isInteger(year) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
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

function buildDateTimeParts(year, month, day, hour, minute, second) {
  const dateOnly = `${year}-${month}-${day}`;
  return {
    dateOnly,
    spaceDateTime: `${dateOnly} ${hour}:${minute}:${second}`,
    isoPlus07: `${dateOnly}T${hour}:${minute}:${second}+07:00`,
  };
}

function resolveEpochMs(dateOrMs) {
  if (dateOrMs === undefined) {
    return Date.now();
  }
  if (dateOrMs instanceof Date) {
    return dateOrMs.getTime();
  }
  if (typeof dateOrMs === "number") {
    return dateOrMs;
  }
  if (typeof dateOrMs === "string" && dateOrMs.trim() !== "") {
    return Date.parse(dateOrMs.trim());
  }
  return Number.NaN;
}

function resolveFallbackEpochMs(fallbackNowMs) {
  if (fallbackNowMs instanceof Date && Number.isFinite(fallbackNowMs.getTime())) {
    return fallbackNowMs.getTime();
  }
  if (typeof fallbackNowMs === "number" && Number.isFinite(fallbackNowMs)) {
    return fallbackNowMs;
  }
  return Date.now();
}

/**
 * Formats an instant into fixed `Asia/Bangkok` (`+07:00`) date/datetime strings
 * using `Intl.DateTimeFormat` with `hourCycle: "h23"`, normalizing `"24"` hour edge output to `"00"`.
 *
 * @param {Date | number | string} [dateOrMs]
 * @returns {{ dateOnly: string, spaceDateTime: string, isoPlus07: string }}
 */
export function formatVietnamDateTimeParts(dateOrMs = Date.now()) {
  const epochMs = resolveEpochMs(dateOrMs);
  if (!Number.isFinite(epochMs)) {
    throw new RangeError("Invalid date or timestamp passed to formatVietnamDateTimeParts.");
  }

  const partMap = Object.create(null);
  for (const part of VIETNAM_DATE_TIME_FORMATTER.formatToParts(new Date(epochMs))) {
    if (part.type !== "literal") {
      partMap[part.type] = part.value;
    }
  }

  const hour = partMap.hour === "24" ? "00" : partMap.hour;
  return buildDateTimeParts(
    partMap.year,
    partMap.month,
    partMap.day,
    hour,
    partMap.minute,
    partMap.second
  );
}

/**
 * Normalizes HIS timestamps (`"YYYY-MM-DD HH:mm:ss"`, `+07:00` ISO-8601, `Z` / arbitrary-offset ISO-8601,
 * or date-only `"YYYY-MM-DD"`) into fixed `+07:00` components, falling back to `fallbackNowMs ?? Date.now()`.
 *
 * @param {unknown} rawTimestamp
 * @param {number | Date} [fallbackNowMs]
 * @returns {{ dateOnly: string, spaceDateTime: string, isoPlus07: string, usedFallbackNow: boolean }}
 */
export function resolveHisTimestampParts(rawTimestamp, fallbackNowMs) {
  if (typeof rawTimestamp === "string") {
    const trimmed = rawTimestamp.trim();
    if (trimmed !== "") {
      const localOrPlus07Match =
        trimmed.match(HIS_LOCAL_DATETIME_REGEX) ?? trimmed.match(HIS_PLUS07_DATETIME_REGEX);
      if (localOrPlus07Match) {
        const [, year, month, day, hour, minute, second] = localOrPlus07Match;
        if (isValidCalendarDateTime(year, month, day, hour, minute, second)) {
          return {
            ...buildDateTimeParts(year, month, day, hour, minute, second),
            usedFallbackNow: false,
          };
        }
      } else {
        const dateOnlyMatch = trimmed.match(HIS_DATE_ONLY_REGEX);
        if (dateOnlyMatch) {
          const [, year, month, day] = dateOnlyMatch;
          if (isValidCalendarDateTime(year, month, day, "00", "00", "00")) {
            return {
              ...buildDateTimeParts(year, month, day, "00", "00", "00"),
              usedFallbackNow: false,
            };
          }
        } else {
          const prefixMatch = trimmed.match(ISO_DATETIME_PREFIX_REGEX);
          const calendarValid = prefixMatch
            ? isValidCalendarDateTime(
              prefixMatch[1],
              prefixMatch[2],
              prefixMatch[3],
              prefixMatch[4],
              prefixMatch[5],
              prefixMatch[6]
            )
            : true;

          if (calendarValid) {
            const parsedMs = Date.parse(trimmed);
            if (Number.isFinite(parsedMs)) {
              return {
                ...formatVietnamDateTimeParts(parsedMs),
                usedFallbackNow: false,
              };
            }
          }
        }
      }
    }
  }

  return {
    ...formatVietnamDateTimeParts(resolveFallbackEpochMs(fallbackNowMs)),
    usedFallbackNow: true,
  };
}

/**
 * Extracts `"YYYY-MM-DD"` in `Asia/Bangkok` (`+07:00`) from a HIS timestamp or fallback clock.
 *
 * @param {unknown} rawTimestamp
 * @param {number | Date} [fallbackNowMs]
 * @returns {string}
 */
export function extractDateOnly(rawTimestamp, fallbackNowMs) {
  return resolveHisTimestampParts(rawTimestamp, fallbackNowMs).dateOnly;
}

function parseTimestampForSort(rawValue) {
  if (typeof rawValue !== "string" || rawValue.trim() === "") {
    return Number.NEGATIVE_INFINITY;
  }
  const ms = Date.parse(rawValue.trim());
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
}

/**
 * Strictly selects the Inpatient Referral Slip (`P054` / `EMR_BA072` / `baoCaoId: 7`)
 * from a `phieu-in/{id}` payload, excluding decoy forms such as `P597` (`EMR_BA310`) and `P607` (`EMR_BA346`).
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
 *   quyenKyTiepTheoId: number | null,
 *   ten1: string | null,
 *   thoiGianThucHien: string | null
 * } | null}
 */
export function selectReferralForm(phieuInPayload) {
  if (!isPlainObject(phieuInPayload) || !Array.isArray(phieuInPayload.data)) {
    return null;
  }

  const matchingGroups = phieuInPayload.data.filter(
    (item) =>
      isPlainObject(item) &&
      (item.ma === REFERRAL_FORM_CODE ||
        item.maPhieu === REFERRAL_FORM_CODE ||
        item.maBaoCao === REFERRAL_REPORT_CODE ||
        Number(item.baoCaoId) === REFERRAL_REPORT_ID)
  );

  if (matchingGroups.length === 0) {
    return null;
  }

  const primaryGroup = matchingGroups[0];
  const forms = matchingGroups
    .flatMap((group) => (Array.isArray(group.dsSoPhieu) ? group.dsSoPhieu : []))
    .filter((entry) => isPlainObject(entry));

  let latest = null;
  if (forms.length > 0) {
    const sorted = forms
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
    latest = sorted[0].entry;
  }

  return {
    baoCaoId: latest?.baoCaoId ?? primaryGroup.baoCaoId ?? REFERRAL_REPORT_ID,
    maBaoCao: latest?.maBaoCao ?? primaryGroup.maBaoCao ?? REFERRAL_REPORT_CODE,
    maPhieu: latest?.maPhieu ?? primaryGroup.ma ?? primaryGroup.maPhieu ?? REFERRAL_FORM_CODE,
    soPhieu: latest?.soPhieu ?? null,
    soCapKy: latest?.soCapKy ?? null,
    trangThai: latest?.trangThai ?? null,
    lichSuKyId: latest?.lichSuKyId ?? null,
    dsChuKy: Array.isArray(latest?.dsChuKy) ? cloneJsonSafe(latest.dsChuKy) : [],
    quyenKyTiepTheoId: latest?.quyenKyTiepTheoId ?? null,
    ten1: normalizeOptionalText(latest?.ten1),
    thoiGianThucHien: normalizeOptionalText(latest?.thoiGianThucHien),
  };
}

function selectLatestReferralRecord(records) {
  if (records.length === 0) {
    return null;
  }
  const sorted = records
    .map((rec, index) => ({
      rec,
      index,
      numericId: Number.isFinite(Number(rec.id)) ? Number(rec.id) : Number.NEGATIVE_INFINITY,
      createdMs: parseTimestampForSort(rec.createdAt),
    }))
    .sort((a, b) => {
      if (b.numericId !== a.numericId) {
        return b.numericId - a.numericId;
      }
      if (b.createdMs !== a.createdMs) {
        return b.createdMs - a.createdMs;
      }
      return a.index - b.index;
    });
  return sorted[0].rec;
}

/**
 * Extracts referral existence and `P054` signing status from `phieu-in` metadata and `GET /nb-chuyen-vien` list.
 *
 * @param {{ formMeta?: object | null, referralList?: object | Array<object> | null }} [input]
 * @returns {{
 *   hasExistingReferral: boolean,
 *   chuyenVienId: number | string | null,
 *   soPhieu: string | null,
 *   hospitalName: string | null,
 *   signed: boolean,
 *   trangThai: number | null,
 *   lichSuKyId: number | string | null,
 *   signerName: string | null,
 *   signerId: number | string | null
 * }}
 */
export function extractReferralSignStatus({ formMeta = null, referralList = null } = {}) {
  const rawRecords = Array.isArray(referralList?.data)
    ? referralList.data
    : Array.isArray(referralList)
      ? referralList
      : [];
  const records = rawRecords.filter((item) => isPlainObject(item));

  const targetSoPhieu =
    formMeta?.soPhieu != null && String(formMeta.soPhieu).trim() !== ""
      ? String(formMeta.soPhieu).trim()
      : null;

  const existing = targetSoPhieu
    ? records.find((rec) => rec.id != null && String(rec.id) === targetSoPhieu) ?? null
    : selectLatestReferralRecord(records);

  const dsChuKy = Array.isArray(formMeta?.dsChuKy) ? formMeta.dsChuKy : [];
  const firstSignature = isPlainObject(dsChuKy[0]) ? dsChuKy[0] : null;
  const trangThaiRaw = formMeta?.trangThai ?? null;
  const hasSignedTrangThai =
    trangThaiRaw !== null &&
    trangThaiRaw !== undefined &&
    Number.isFinite(Number(trangThaiRaw)) &&
    Number(trangThaiRaw) >= 10;

  const signed = Boolean(
    hasSignedTrangThai || formMeta?.lichSuKyId != null || dsChuKy.length > 0
  );

  return {
    hasExistingReferral: Boolean(existing?.id != null),
    chuyenVienId: existing?.id ?? null,
    soPhieu: normalizeOptionalText(existing?.soPhieu) ?? null,
    hospitalName:
      normalizeOptionalText(existing?.vienChuyenDen?.ten) ??
      normalizeOptionalText(formMeta?.ten1) ??
      null,
    signed,
    trangThai: trangThaiRaw,
    lichSuKyId: formMeta?.lichSuKyId ?? null,
    signerName: normalizeOptionalText(firstSignature?.tenNguoiKy),
    signerId: firstSignature?.nguoiKyId ?? null,
  };
}

/**
 * Verifies that the configured hospital director (`hospitalDirectorCode`, falling back to
 * `departmentHeadCode` / legacy `doctorCode`) holds `KCV` (`2202`) signing permission
 * by exact case-insensitive employee code match against the HIS `KCV` staff catalog.
 *
 * @param {unknown} catalogPayload
 * @param {{ hospitalDirectorCode?: string, hospitalDirectorName?: string, departmentHeadCode?: string, departmentHeadName?: string, doctorCode?: string, doctorName?: string } | null | undefined} [settings]
 * @returns {{
 *   ok: boolean,
 *   code?: string,
 *   message?: string,
 *   signer?: { id: number, ma: string, ten: string, display: string }
 * }}
 */
export function resolveReferralSignerFromCatalog(catalogPayload, settings = {}) {
  const rows = Array.isArray(catalogPayload?.data)
    ? catalogPayload.data
    : Array.isArray(catalogPayload)
      ? catalogPayload
      : [];

  const candidatePairs = [
    [settings?.hospitalDirectorCode, settings?.hospitalDirectorName],
    [settings?.departmentHeadCode, settings?.departmentHeadName],
    [settings?.doctorCode, settings?.doctorName],
  ];

  let doctorCode = "";
  let fallbackDoctorName = "";
  for (const [rawCode, rawName] of candidatePairs) {
    const trimmedCode = typeof rawCode === "string" ? rawCode.trim() : "";
    if (trimmedCode) {
      doctorCode = trimmedCode;
      fallbackDoctorName = typeof rawName === "string" ? rawName.trim() : "";
      break;
    }
  }

  if (!doctorCode) {
    doctorCode = DEFAULT_DISCHARGE_SETTINGS.hospitalDirectorCode;
    fallbackDoctorName = DEFAULT_DISCHARGE_SETTINGS.hospitalDirectorName;
  }

  const targetLower = doctorCode.toLowerCase();

  const match = rows.find((item) => {
    if (!isPlainObject(item)) {
      return false;
    }
    const itemCode = typeof item.ma === "string" ? item.ma.trim().toLowerCase() : "";
    return itemCode === targetLower && parsePositiveInteger(item.id) !== null;
  });

  if (!match) {
    return {
      ok: false,
      code: "SIGNER_MISSING_KCV_PERMISSION",
      message: `Bác sĩ ${doctorCode} chưa có quyền Ký Chuyển viện (KCV). Vui lòng kiểm tra lại cấu hình bác sĩ trong Cài đặt.`,
    };
  }

  const ma = match.ma.trim();
  const ten =
    normalizeOptionalText(match.ten) ?? normalizeOptionalText(fallbackDoctorName) ?? "";

  return {
    ok: true,
    signer: {
      id: Number(match.id),
      ma,
      ten,
      display: formatDoctorDisplay(ma, ten),
    },
  };
}

/**
 * Extracts and normalizes a patient's address (`diaChi`) from `tong-hop/{id}` or `noi-tru/{id}`.
 *
 * @param {unknown} patientRecord
 * @returns {string | null}
 */
export function extractPatientAddress(patientRecord) {
  if (!isPlainObject(patientRecord) || typeof patientRecord.diaChi !== "string") {
    return null;
  }
  const normalized = patientRecord.diaChi.replace(/[\s\u00a0]+/g, " ").trim();
  return normalized !== "" ? normalized : null;
}

/**
 * Builds the validated `POST /api/his/v1/nb-chuyen-vien` payload from P114 surgery XML,
 * `tong-ket-ra-vien/{id}`, `noi-tru/{id}`, and clinician settings.
 *
 * @param {{
 *   patientId: string | number,
 *   surgeryData?: { chanDoan?: string | null } | null,
 *   tongKetRaVien?: object | null,
 *   noiTru?: object | null,
 *   settings?: object | null,
 *   templateCase?: string,
 *   nowMs?: number | Date
 * }} [input]
 * @returns {{
 *   ok: boolean,
 *   code?: string,
 *   message?: string,
 *   payload?: Record<string, unknown>,
 *   usedFallbackNow?: boolean,
 *   templateCase?: "lung" | "co",
 *   hospitalName?: string | null
 * }}
 */
export function buildCreateReferralPayload({
  patientId,
  surgeryData,
  tongKetRaVien,
  noiTru,
  settings,
  templateCase,
  nowMs,
} = {}) {
  const normalizedPatientId =
    typeof patientId === "number"
      ? Number.isSafeInteger(patientId) && patientId > 0
        ? String(patientId)
        : ""
      : typeof patientId === "string"
        ? patientId.trim()
        : "";

  if (!/^\d+$/.test(normalizedPatientId) || Number(normalizedPatientId) <= 0) {
    return {
      ok: false,
      code: "INVALID_PATIENT_ID",
      message: "Mã đợt điều trị không hợp lệ.",
    };
  }

  const normalizedDiagnosis = normalizeDiagnosis(surgeryData?.chanDoan);
  if (!normalizedDiagnosis) {
    return {
      ok: false,
      code: "MISSING_DIAGNOSIS",
      message:
        "Thiếu Chẩn đoán sau phẫu thuật (phiếu phẫu thuật chưa có XML chữ ký). Không thể tạo Giấy chuyển tuyến.",
    };
  }

  const vienChuyenDenId = parsePositiveInteger(
    tongKetRaVien?.vienChuyenDenId ?? noiTru?.vienChuyenDenId ?? null
  );
  if (vienChuyenDenId === null) {
    return {
      ok: false,
      code: "MISSING_TARGET_HOSPITAL",
      message:
        "Chưa có Bệnh viện chuyển đến. Vui lòng chọn Viện chuyển đến và bấm Lưu Thông tin ra viện trước.",
    };
  }

  const resolvedCase = normalizeTemplateCase(templateCase ?? settings?.templateCase);
  const dauHieuLamSang = wrapBoldHtml(buildClinicalCourseText(normalizedDiagnosis, resolvedCase));
  const huongDieuTri = wrapBoldHtml(REFERRAL_ADVICE_TEXT);

  const rawPrimaryIcd = Array.isArray(tongKetRaVien?.dsCdChinhId)
    ? tongKetRaVien.dsCdChinhId
    : Array.isArray(noiTru?.dsCdChinhId)
      ? noiTru.dsCdChinhId
      : [];
  const rawSecondaryIcd = Array.isArray(tongKetRaVien?.dsCdKemTheoId)
    ? tongKetRaVien.dsCdKemTheoId
    : Array.isArray(noiTru?.dsCdKemTheoId)
      ? noiTru.dsCdKemTheoId
      : [];

  const dsCdChinhId = cloneJsonSafe(rawPrimaryIcd);
  const dsCdKemTheoId = cloneJsonSafe(rawSecondaryIcd);

  const dischargeTimeRaw = tongKetRaVien?.thoiGianRaVien || noiTru?.thoiGianRaVien;
  const dischargeParts = resolveHisTimestampParts(dischargeTimeRaw, nowMs);

  const admissionTimeRaw = noiTru?.thoiGianVaoVien ?? tongKetRaVien?.thoiGianVaoVien;
  const admissionParts = resolveHisTimestampParts(admissionTimeRaw, nowMs);
  const dieuTriTuNgay1 = admissionParts.usedFallbackNow
    ? dischargeParts.dateOnly
    : admissionParts.dateOnly;

  const payload = {
    dsCdChinhId,
    dsCdKemTheoId,
    moTa: normalizedDiagnosis,
    nbDotDieuTriId: Number(normalizedPatientId),
    vienChuyenDenId,
    dauHieuLamSang,
    dieuTriTai1Id: REFERRAL_DEFAULTS.dieuTriTai1Id,
    dieuTriTuNgay1,
    dieuTriDenNgay1: dischargeParts.dateOnly,
    ngheNghiepId: noiTru?.ngheNghiepId ?? null,
    noiLamViec: noiTru?.noiLamViec ?? null,
    tinhTrangChuyenVien: REFERRAL_DEFAULTS.tinhTrangChuyenVien,
    thoiGianChuyenTuyen: dischargeParts.spaceDateTime,
    lyDoChuyenTuyen: REFERRAL_DEFAULTS.lyDoChuyenTuyen,
    duDieuKienChuyenTuyen: REFERRAL_DEFAULTS.duDieuKienChuyenTuyen,
    giaTri1Nam: REFERRAL_DEFAULTS.giaTri1Nam,
    phuongTienVanChuyen: REFERRAL_DEFAULTS.phuongTienVanChuyen,
    huongDieuTri,
    thoiGianRaVien: dischargeParts.isoPlus07,
    loai: REFERRAL_DEFAULTS.loai,
  };

  return {
    ok: true,
    payload,
    usedFallbackNow: dischargeParts.usedFallbackNow,
    templateCase: resolvedCase,
    hospitalName:
      normalizeOptionalText(tongKetRaVien?.vienChuyenDen?.ten) ??
      normalizeOptionalText(noiTru?.vienChuyenDen?.ten) ??
      null,
  };
}

/**
 * Builds the `POST /api/his/v1/nv-lich-su-ky/trinh-ky` request body for `EMR_BA072` (`P054`).
 *
 * @param {{ baoCaoDaInId: number | string, nguoiKyId: number | string }} [input]
 * @returns {{ baoCaoDaInId: number, trinhKyVaiTroId: null, nguoiKyId: number }}
 */
export function buildReferralTrinhKyPayload({ baoCaoDaInId, nguoiKyId } = {}) {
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

function normalizeIdText(value) {
  return value == null ? null : normalizeOptionalText(String(value));
}

function pickNewestEntry(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return null;
  }
  let bestEntry = entries[0];
  let bestTimeMs = parseTimestampForSort(bestEntry?.thoiGianThucHien);
  for (let i = 1; i < entries.length; i += 1) {
    const entry = entries[i];
    const timeMs = parseTimestampForSort(entry?.thoiGianThucHien);
    if (timeMs > bestTimeMs) {
      bestEntry = entry;
      bestTimeMs = timeMs;
    }
  }
  return bestEntry ?? null;
}

function extractEntrySignMeta(entry) {
  const dsChuKy = Array.isArray(entry?.dsChuKy) ? entry.dsChuKy : [];
  const firstSignature = isPlainObject(dsChuKy[0]) ? dsChuKy[0] : null;
  return {
    trangThai: entry?.trangThai ?? null,
    lichSuKyId: entry?.lichSuKyId ?? null,
    signerName: normalizeOptionalText(firstSignature?.tenNguoiKy),
    signerId: firstSignature?.nguoiKyId ?? null,
  };
}

function resolveP054Correlation(entries, referralList) {
  const latest = pickNewestEntry(entries);
  const latestSigned = latest ? isFormEntrySigned(latest) : false;

  const fallback = {
    chuyenVienId: parsePositiveInteger(latest?.soPhieu),
    soPhieu: normalizeIdText(latest?.soPhieu),
    hospitalName: normalizeOptionalText(latest?.ten1),
    hasExistingReferral: Boolean(parsePositiveInteger(latest?.soPhieu) != null || latestSigned),
    active: latest,
  };

  if (referralList == null) {
    return fallback;
  }

  const rawRecords = Array.isArray(referralList?.data)
    ? referralList.data
    : Array.isArray(referralList)
      ? referralList
      : [];
  const records = rawRecords.filter((item) => isPlainObject(item));
  const targetSoPhieu = normalizeIdText(latest?.soPhieu);

  const matchedRecord = targetSoPhieu
    ? records.find(
      (rec) =>
        (rec.id != null && String(rec.id) === targetSoPhieu) ||
        rec.soPhieu === targetSoPhieu
    ) ?? null
    : null;
  const existing = matchedRecord ?? selectLatestReferralRecord(records);

  if (existing?.id != null) {
    const idText = String(existing.id);
    const matchedEntry = entries.find((entry) => String(entry.soPhieu) === idText) ?? latest;
    return {
      chuyenVienId: existing.id,
      soPhieu: normalizeOptionalText(existing.soPhieu) ?? null,
      hospitalName:
        normalizeOptionalText(existing.vienChuyenDen?.ten) ??
        normalizeOptionalText(latest?.ten1) ??
        null,
      hasExistingReferral: true,
      active: matchedEntry,
    };
  }

  if (records.length === 0 && !latestSigned) {
    return {
      chuyenVienId: null,
      soPhieu: null,
      hospitalName: normalizeOptionalText(latest?.ten1) ?? null,
      hasExistingReferral: false,
      active: null,
    };
  }

  return fallback;
}

/**
 * Evaluates whether a single `phieu-in` `dsSoPhieu` entry has reached Level-1 signed state.
 * Correctly marks `soCapKy: 2` forms (`P036`, `P060`) as signed once Level 1 is assigned.
 *
 * @param {unknown} entry
 * @returns {boolean}
 */
export function isFormEntrySigned(entry) {
  if (!isPlainObject(entry)) {
    return false;
  }
  const trangThaiRaw = entry.trangThai;
  const hasSignedTrangThai =
    trangThaiRaw !== null &&
    trangThaiRaw !== undefined &&
    trangThaiRaw !== "" &&
    typeof trangThaiRaw !== "boolean" &&
    Number.isFinite(Number(trangThaiRaw)) &&
    Number(trangThaiRaw) >= 10;

  return Boolean(
    hasSignedTrangThai ||
    entry.lichSuKyId != null ||
    (Array.isArray(entry.dsChuKy) && entry.dsChuKy.length > 0)
  );
}

function isDigitallySignedStatus(value) {
  return (
    value !== null &&
    value !== undefined &&
    value !== "" &&
    typeof value !== "boolean" &&
    Number.isFinite(Number(value)) &&
    Number(value) >= 50
  );
}

/**
 * Evaluates Decision `3B` strict Level-1 digital signature gate for `Gán kí thủ trưởng` (`P036`, `P060`):
 * requires a positive `lichSuKyId` AND a digitally signed Level-1 signature (`trangThai >= 50` or
 * `fileSauKy` or `thoiGianKy`), rejecting unsigned (`0`) or assigned-only (`trangThai: 10`) entries.
 *
 * @param {unknown} entry
 * @returns {boolean}
 */
export function isFormEntryLevel1DigitallySigned(entry) {
  if (!isPlainObject(entry)) {
    return false;
  }

  const dsChuKy = Array.isArray(entry.dsChuKy) ? entry.dsChuKy : [];
  const level1Entry =
    findSignatureByLevel(dsChuKy, 1) ??
    (isPlainObject(dsChuKy[0]) && dsChuKy[0].chuKySo == null ? dsChuKy[0] : null);

  const lichSuKyId =
    parsePositiveInteger(entry.lichSuKyId) ??
    parsePositiveInteger(isPlainObject(level1Entry?.id) ? level1Entry.id.id : level1Entry?.id);
  if (lichSuKyId === null) {
    return false;
  }

  if (level1Entry !== null) {
    return Boolean(
      isDigitallySignedStatus(level1Entry.trangThai) ||
      normalizeOptionalText(level1Entry.fileSauKy) !== null ||
      normalizeOptionalText(level1Entry.thoiGianKy) !== null ||
      (level1Entry.trangThai == null && isDigitallySignedStatus(entry.trangThai))
    );
  }

  return Boolean(dsChuKy.length === 0 && isDigitallySignedStatus(entry.trangThai));
}

/**
 * Checks whether Level 2 (`chuKySo: 2`) has already been assigned for a `P036`/`P060` form entry,
 * ignoring empty HIS placeholder entries (`nguoiKyId: null, trangThai: 10`).
 *
 * @param {unknown} entry
 * @returns {boolean}
 */
export function isFormEntryLevel2Assigned(entry) {
  if (!isPlainObject(entry)) {
    return false;
  }
  const hasLevel2ChuKySo =
    entry.chuKySo !== null &&
    entry.chuKySo !== undefined &&
    entry.chuKySo !== "" &&
    typeof entry.chuKySo !== "boolean" &&
    Number.isFinite(Number(entry.chuKySo)) &&
    Number(entry.chuKySo) >= DIRECTOR_SIGN_LEVEL;
  const level2Entry = findSignatureByLevel(entry.dsChuKy, DIRECTOR_SIGN_LEVEL);
  return Boolean(hasLevel2ChuKySo || isSignatureEntryAssigned(level2Entry));
}

/**
 * Builds the exact minimal `POST /api/his/v1/nv-lich-su-ky/trinh-ky` wire payload
 * for Level-2 Director signing (`Gan-ki-thu-truong/`): `{ id, chuKySo: 2, nguoiKyId }`.
 *
 * @param {{ lichSuKyId: number | string, nguoiKyId: number | string }} [input]
 * @returns {{ id: number, chuKySo: number, nguoiKyId: number }}
 */
export function buildDirectorLevel2TrinhKyPayload({ lichSuKyId, nguoiKyId } = {}) {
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
    chuKySo: DIRECTOR_SIGN_LEVEL,
    nguoiKyId: validatedNguoiKyId,
  };
}

function collectDirectorFormEntries(form, multiItem) {
  if (!isPlainObject(form)) {
    return [];
  }
  if (Array.isArray(form.entries)) {
    const validEntries = form.entries.filter((entry) => isPlainObject(entry));
    if (multiItem) {
      return validEntries;
    }
    const newest = pickNewestEntry(validEntries);
    return newest ? [newest] : [];
  }
  const signed = Array.isArray(form.signedItems) ? form.signedItems : [];
  const unsigned = Array.isArray(form.unsignedItems) ? form.unsignedItems : [];
  const combined = [...signed, ...unsigned].filter((entry) => isPlainObject(entry));
  if (multiItem) {
    return combined;
  }
  const newest = pickNewestEntry(combined);
  return newest ? [newest] : [];
}

/**
 * Extracts Level-2 Director signing status (`Gán kí thủ trưởng`) across `P036` and all `P060` items
 * from the aggregated `forms` map produced by `extractFourFormStatuses()`.
 *
 * @param {Record<string, object | null | undefined> | null | undefined} forms
 * @returns {{
 *   forms: Record<string, {
 *     formCode: string,
 *     label: string,
 *     exists: boolean,
 *     totalCount: number,
 *     assignedCount: number,
 *     readyCount: number,
 *     blockedCount: number,
 *     allAssigned: boolean,
 *     items: Array<object>
 *   }>,
 *   items: Array<{
 *     formCode: string,
 *     label: string,
 *     soPhieu: string | null,
 *     lichSuKyId: number | null,
 *     level1DigitallySigned: boolean,
 *     level2Assigned: boolean,
 *     level2SignerName: string | null,
 *     level2SignerId: number | string | null,
 *     blockedReason: "MISSING_LICH_SU_KY_ID" | "LEVEL1_NOT_DIGITALLY_SIGNED" | null
 *   }>,
 *   existingCount: number,
 *   assignedCount: number,
 *   readyCount: number,
 *   blockedCount: number,
 *   allAssigned: boolean,
 *   hasAnyForm: boolean
 * }}
 */
export function extractDirectorTwoFormStatus(forms) {
  const byForm = {};
  const allItems = [];
  let assignedCount = 0;
  let readyCount = 0;
  let blockedCount = 0;

  for (const spec of DIRECTOR_SIGN_FORM_SPECS) {
    const rawEntries = collectDirectorFormEntries(forms?.[spec.key], Boolean(spec.multiItem));
    const formItems = [];
    let formAssignedCount = 0;
    let formReadyCount = 0;
    let formBlockedCount = 0;

    for (const entry of rawEntries) {
      const dsChuKy = Array.isArray(entry.dsChuKy) ? entry.dsChuKy : [];
      let level1Entry = null;
      let level2Raw = null;
      for (let i = 0; i < dsChuKy.length; i += 1) {
        const sig = dsChuKy[i];
        if (!isPlainObject(sig)) {
          continue;
        }
        if (level1Entry === null && (Number(sig.chuKySo) === 1 || Number(sig?.id?.chuKySo) === 1)) {
          level1Entry = sig;
          if (level2Raw !== null) {
            break;
          }
        }
        if (
          level2Raw === null &&
          (Number(sig.chuKySo) === DIRECTOR_SIGN_LEVEL ||
            Number(sig?.id?.chuKySo) === DIRECTOR_SIGN_LEVEL)
        ) {
          level2Raw = sig;
          if (level1Entry !== null) {
            break;
          }
        }
      }

      const level2AssignedEntry = isSignatureEntryAssigned(level2Raw) ? level2Raw : null;
      const entryLichSuKyId = parsePositiveInteger(entry.lichSuKyId);
      const level1SigId = parsePositiveInteger(
        isPlainObject(level1Entry?.id) ? level1Entry.id.id : level1Entry?.id
      );
      const level2SigId = parsePositiveInteger(
        isPlainObject(level2AssignedEntry?.id)
          ? level2AssignedEntry.id.id
          : level2AssignedEntry?.id
      );
      const lichSuKyId = entryLichSuKyId ?? level1SigId ?? level2SigId ?? null;

      const level1FallbackEntry =
        level1Entry ??
        (isPlainObject(dsChuKy[0]) && dsChuKy[0].chuKySo == null ? dsChuKy[0] : null);
      const level1CheckLichSuKyId =
        entryLichSuKyId ??
        parsePositiveInteger(
          isPlainObject(level1FallbackEntry?.id)
            ? level1FallbackEntry.id.id
            : level1FallbackEntry?.id
        );
      const level1DigitallySigned =
        level1CheckLichSuKyId !== null &&
        (level1FallbackEntry !== null
          ? Boolean(
            isDigitallySignedStatus(level1FallbackEntry.trangThai) ||
            normalizeOptionalText(level1FallbackEntry.fileSauKy) !== null ||
            normalizeOptionalText(level1FallbackEntry.thoiGianKy) !== null ||
            (level1FallbackEntry.trangThai == null && isDigitallySignedStatus(entry.trangThai))
          )
          : Boolean(dsChuKy.length === 0 && isDigitallySignedStatus(entry.trangThai)));

      const hasLevel2ChuKySo =
        entry.chuKySo !== null &&
        entry.chuKySo !== undefined &&
        entry.chuKySo !== "" &&
        typeof entry.chuKySo !== "boolean" &&
        Number.isFinite(Number(entry.chuKySo)) &&
        Number(entry.chuKySo) >= DIRECTOR_SIGN_LEVEL;
      const level2Assigned = Boolean(hasLevel2ChuKySo || level2AssignedEntry !== null);

      const level2SignerName =
        normalizeOptionalText(level2AssignedEntry?.tenNguoiKy) ??
        normalizeOptionalText(level2AssignedEntry?.nguoiKy);
      const level2SignerId = level2AssignedEntry?.nguoiKyId ?? null;

      let blockedReason = null;
      if (!level2Assigned) {
        if (lichSuKyId === null) {
          blockedReason = "MISSING_LICH_SU_KY_ID";
        } else if (!level1DigitallySigned) {
          blockedReason = "LEVEL1_NOT_DIGITALLY_SIGNED";
        }
      }

      const item = {
        formCode: spec.formCode,
        label: spec.label,
        soPhieu: normalizeIdText(entry.soPhieu),
        lichSuKyId,
        level1DigitallySigned,
        level2Assigned,
        level2SignerName,
        level2SignerId,
        blockedReason,
      };

      if (level2Assigned) {
        formAssignedCount += 1;
      } else if (blockedReason === null) {
        formReadyCount += 1;
      } else {
        formBlockedCount += 1;
      }
      formItems.push(item);
      allItems.push(item);
    }

    assignedCount += formAssignedCount;
    readyCount += formReadyCount;
    blockedCount += formBlockedCount;

    byForm[spec.key] = {
      formCode: spec.formCode,
      label: spec.label,
      exists: formItems.length > 0,
      totalCount: formItems.length,
      assignedCount: formAssignedCount,
      readyCount: formReadyCount,
      blockedCount: formBlockedCount,
      allAssigned: formItems.length > 0 && formAssignedCount === formItems.length,
      items: formItems,
    };
  }

  const existingCount = allItems.length;

  return {
    forms: byForm,
    items: allItems,
    existingCount,
    assignedCount,
    readyCount,
    blockedCount,
    allAssigned: existingCount > 0 && assignedCount === existingCount,
    hasAnyForm: existingCount > 0,
  };
}

/**
 * Returns the frozen 4-form spec list for the normalized discharge mode
 * (`DISCHARGE_FOUR_FORM_SPECS` for `"ra_vien"`, `REFERRAL_FOUR_FORM_SPECS` for `"chuyen_tuyen"`).
 *
 * @param {unknown} dischargeMode
 * @returns {readonly object[]}
 */
export function getFourFormSpecsForMode(dischargeMode) {
  const mode = normalizeDischargeMode(dischargeMode);
  return FOUR_FORM_SPECS_BY_MODE[mode] ?? DISCHARGE_FOUR_FORM_SPECS;
}

/**
 * Strictly selects `phieu-in` form groups matching the provided declarative `specs`,
 * excluding decoy forms and preserving every `dsSoPhieu` entry per matched form.
 *
 * @param {unknown} phieuInPayload
 * @param {readonly object[]} [specs]
 * @param {{ cloneEntries?: boolean }} [options]
 * @returns {Record<string, {
 *   key: string,
 *   formCode: string,
 *   reportCode: string,
 *   reportId: number,
 *   baoCaoId: number | string,
 *   maBaoCao: string,
 *   entries: Array<object>
 * } | null>}
 */
export function selectModeForms(
  phieuInPayload,
  specs = REFERRAL_FOUR_FORM_SPECS,
  { cloneEntries = true } = {}
) {
  const result = {};
  const specList = Array.isArray(specs) ? specs : [];
  const validPayload = isPlainObject(phieuInPayload) && Array.isArray(phieuInPayload.data);

  if (!validPayload || specList.length === 0) {
    for (const spec of specList) {
      result[spec.key] = null;
    }
    return result;
  }

  const specsByFormCode = new Map();
  const specsByReportCode = new Map();
  const specsByReportId = new Map();
  const groupsBySpecKey = new Map();

  const addLookup = (map, lookupKey, spec) => {
    if (lookupKey == null || lookupKey === "") {
      return;
    }
    let list = map.get(lookupKey);
    if (!list) {
      list = [];
      map.set(lookupKey, list);
    }
    list.push(spec);
  };

  for (const spec of specList) {
    addLookup(specsByFormCode, spec.formCode, spec);
    addLookup(specsByReportCode, spec.reportCode, spec);
    if (typeof spec.reportId === "number" && Number.isFinite(spec.reportId)) {
      addLookup(specsByReportId, spec.reportId, spec);
    }
    groupsBySpecKey.set(spec.key, []);
  }

  const matchedSpecs = new Set();
  const data = phieuInPayload.data;
  for (let i = 0; i < data.length; i += 1) {
    const item = data[i];
    if (!isPlainObject(item)) {
      continue;
    }
    matchedSpecs.clear();

    const byMa = typeof item.ma === "string" ? specsByFormCode.get(item.ma) : undefined;
    if (byMa) {
      for (const spec of byMa) {
        matchedSpecs.add(spec);
      }
    }
    const byMaPhieu =
      typeof item.maPhieu === "string" ? specsByFormCode.get(item.maPhieu) : undefined;
    if (byMaPhieu) {
      for (const spec of byMaPhieu) {
        matchedSpecs.add(spec);
      }
    }
    const byMaBaoCao =
      typeof item.maBaoCao === "string" ? specsByReportCode.get(item.maBaoCao) : undefined;
    if (byMaBaoCao) {
      for (const spec of byMaBaoCao) {
        matchedSpecs.add(spec);
      }
    }
    if (item.baoCaoId != null && item.baoCaoId !== "") {
      const numericId = Number(item.baoCaoId);
      if (Number.isFinite(numericId)) {
        const byId = specsByReportId.get(numericId);
        if (byId) {
          for (const spec of byId) {
            matchedSpecs.add(spec);
          }
        }
      }
    }

    for (const spec of matchedSpecs) {
      groupsBySpecKey.get(spec.key).push(item);
    }
  }

  const shouldClone = cloneEntries !== false;
  for (const spec of specList) {
    const matchingGroups = groupsBySpecKey.get(spec.key);
    if (!matchingGroups || matchingGroups.length === 0) {
      result[spec.key] = null;
      continue;
    }

    const primaryGroup = matchingGroups[0];
    const entries = [];
    for (const group of matchingGroups) {
      if (!Array.isArray(group.dsSoPhieu)) {
        continue;
      }
      for (const entry of group.dsSoPhieu) {
        if (isPlainObject(entry)) {
          entries.push(shouldClone ? cloneJsonSafe(entry) : entry);
        }
      }
    }

    result[spec.key] = {
      key: spec.key,
      formCode: spec.formCode,
      reportCode: spec.reportCode,
      reportId: spec.reportId,
      baoCaoId: primaryGroup.baoCaoId ?? spec.reportId,
      maBaoCao: primaryGroup.maBaoCao ?? spec.reportCode,
      entries,
    };
  }

  return result;
}

/**
 * Strictly selects all 4 referral signing forms (`P036`, `P060`, `P1324`, `P054`) from a
 * `phieu-in` payload, excluding decoy forms (`P065`, `P597`, `P607`) and preserving every
 * `dsSoPhieu` entry per matched form.
 *
 * @param {unknown} phieuInPayload
 * @returns {Record<"P036" | "P060" | "P1324" | "P054", {
 *   key: string,
 *   formCode: string,
 *   reportCode: string,
 *   reportId: number,
 *   baoCaoId: number | string,
 *   maBaoCao: string,
 *   entries: Array<object>
 * } | null>}
 */
export function selectFourReferralForms(phieuInPayload) {
  return selectModeForms(phieuInPayload, REFERRAL_FOUR_FORM_SPECS);
}

function summarizeModeFormCounts(forms, specs) {
  const specList = Array.isArray(specs) ? specs : [];
  let signedFormsCount = 0;
  let existingFormsCount = 0;

  for (const spec of specList) {
    const form = forms?.[spec.key];
    if (form?.exists) {
      existingFormsCount += 1;
      if (form.signed) {
        signedFormsCount += 1;
      }
    }
  }

  const allFourSigned =
    specList.length > 0 &&
    existingFormsCount === specList.length &&
    signedFormsCount === specList.length;

  return {
    signedFormsCount,
    existingFormsCount,
    allFourSigned,
  };
}

/**
 * Aggregates signing status across all 5 dual-mode forms (`P036`, `P060`, `P1324`, `P054`, `P025`)
 * in one pass, returning mode-scoped counts alongside `modeSummaries` for zero-RPC mode switching
 * while keeping `forms.P054.exists` and `hasExistingReferral` strictly consistent.
 *
 * @param {{ phieuInPayload?: unknown, referralList?: unknown, mode?: unknown }} [input]
 * @returns {{
 *   forms: Record<string, object>,
 *   signedFormsCount: number,
 *   existingFormsCount: number,
 *   allFourSigned: boolean,
 *   modeSummaries: Record<"ra_vien" | "chuyen_tuyen", {
 *     signedFormsCount: number,
 *     existingFormsCount: number,
 *     allFourSigned: boolean
 *   }>,
 *   hasExistingReferral: boolean,
 *   chuyenVienId: number | string | null,
 *   soPhieu: string | null,
 *   hospitalName: string | null,
 *   signed: boolean,
 *   trangThai: number | string | null,
 *   lichSuKyId: number | string | null,
 *   signerName: string | null,
 *   signerId: number | string | null
 * }}
 */
export function extractFourFormStatuses({
  phieuInPayload = null,
  referralList = null,
  mode = DISCHARGE_MODES.CHUYEN_TUYEN,
} = {}) {
  const activeMode = normalizeDischargeMode(mode ?? DISCHARGE_MODES.CHUYEN_TUYEN);
  const selected = selectModeForms(phieuInPayload, ALL_FOUR_FORM_SPECS, { cloneEntries: false });
  const forms = {};

  const p054Entries = selected.P054?.entries ?? [];
  const p054State = resolveP054Correlation(p054Entries, referralList);

  for (const spec of ALL_FOUR_FORM_SPECS) {
    const entries = selected[spec.key]?.entries ?? [];
    let exists = false;
    let totalCount = 0;
    let signedCount = 0;
    let signed = false;
    let signedItems = [];
    let unsignedItems = [];
    let rep = null;

    if (spec.key === REFERRAL_FORM_CODE) {
      exists = p054State.hasExistingReferral;
      rep = exists ? p054State.active : null;
      signed = Boolean(exists && rep && isFormEntrySigned(rep));
      totalCount = exists ? 1 : 0;
      signedCount = signed ? 1 : 0;
      if (exists && rep) {
        const cloned = cloneJsonSafe(rep);
        if (signed) {
          signedItems = [cloned];
        } else {
          unsignedItems = [cloned];
        }
      }
    } else if (spec.multiItem) {
      totalCount = entries.length;
      exists = totalCount > 0;
      let bestTimeMs = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        const timeMs = parseTimestampForSort(entry?.thoiGianThucHien);
        if (rep === null || timeMs > bestTimeMs) {
          rep = entry;
          bestTimeMs = timeMs;
        }
        const cloned = cloneJsonSafe(entry);
        if (isFormEntrySigned(entry)) {
          signedItems.push(cloned);
        } else {
          unsignedItems.push(cloned);
        }
      }
      signedCount = signedItems.length;
      signed = totalCount > 0 && signedCount === totalCount;
    } else {
      rep = pickNewestEntry(entries);
      exists = rep != null;
      signed = Boolean(exists && isFormEntrySigned(rep));
      totalCount = exists ? 1 : 0;
      signedCount = signed ? 1 : 0;
      if (exists) {
        const cloned = cloneJsonSafe(rep);
        if (signed) {
          signedItems = [cloned];
        } else {
          unsignedItems = [cloned];
        }
      }
    }

    const meta = extractEntrySignMeta(rep);
    forms[spec.key] = {
      key: spec.key,
      formCode: spec.formCode,
      label: spec.label,
      shortLabel: spec.shortLabel,
      exists,
      totalCount,
      signedCount,
      signed,
      unsignedItems,
      signedItems,
      trangThai: meta.trangThai,
      lichSuKyId: meta.lichSuKyId,
      signerName: meta.signerName,
      signerId: meta.signerId,
    };
  }

  const modeSummaries = {
    [DISCHARGE_MODES.RA_VIEN]: summarizeModeFormCounts(forms, DISCHARGE_FOUR_FORM_SPECS),
    [DISCHARGE_MODES.CHUYEN_TUYEN]: summarizeModeFormCounts(forms, REFERRAL_FOUR_FORM_SPECS),
  };
  const activeSummary =
    modeSummaries[activeMode] ??
    summarizeModeFormCounts(forms, getFourFormSpecsForMode(activeMode));

  const p054Form = forms[REFERRAL_FORM_CODE];
  const directorTwoForms = extractDirectorTwoFormStatus(forms);

  return {
    forms,
    signedFormsCount: activeSummary.signedFormsCount,
    existingFormsCount: activeSummary.existingFormsCount,
    allFourSigned: activeSummary.allFourSigned,
    modeSummaries,
    directorTwoForms,
    hasExistingReferral: p054State.hasExistingReferral,
    chuyenVienId: p054State.chuyenVienId,
    soPhieu: p054State.soPhieu,
    hospitalName: p054State.hospitalName,
    signed: p054Form.signed,
    trangThai: p054Form.trangThai,
    lichSuKyId: p054Form.lichSuKyId,
    signerName: p054Form.signerName,
    signerId: p054Form.signerId,
  };
}

/**
 * Verifies that the logged-in JWT clinician (`nhanVienId`) holds Level-1 signing permission
 * (`dsQuyenKyId=3`) in the HIS staff-permission catalog.
 *
 * @param {unknown} catalogPayload
 * @param {{ nhanVienId?: number | string | null, userName?: string | null, fullName?: string | null } | null | undefined} jwtSigner
 * @returns {{
 *   ok: boolean,
 *   code?: string,
 *   message?: string,
 *   signer?: { id: number, ma: string, ten: string, display: string }
 * }}
 */
export function resolveLoggedInSignerFromPermissionCatalog(catalogPayload, jwtSigner) {
  const nhanVienId = parsePositiveInteger(jwtSigner?.nhanVienId);
  if (nhanVienId === null) {
    return {
      ok: false,
      code: "SIGNER_MISSING_LOGIN_PERMISSION",
      message:
        "Không xác định được mã nhân viên đăng nhập (nhanVienId) để kiểm tra quyền ký cấp 1 (3).",
    };
  }

  const rows = Array.isArray(catalogPayload?.data)
    ? catalogPayload.data
    : Array.isArray(catalogPayload)
      ? catalogPayload
      : [];

  const match = rows.find(
    (row) => isPlainObject(row) && parsePositiveInteger(row.id) === nhanVienId
  );

  if (!match) {
    return {
      ok: false,
      code: "SIGNER_MISSING_LOGIN_PERMISSION",
      message: `Tài khoản đăng nhập (nhanVienId ${nhanVienId}) chưa có quyền ký cấp 1 (dsQuyenKyId=3). Không thể gán ký P036/P060/P1324.`,
    };
  }

  const ma = normalizeOptionalText(match.ma) ?? normalizeOptionalText(jwtSigner?.userName) ?? "";
  const ten =
    normalizeOptionalText(match.ten) ?? normalizeOptionalText(jwtSigner?.fullName) ?? "";

  return {
    ok: true,
    signer: {
      id: nhanVienId,
      ma,
      ten,
      display: formatDoctorDisplay(ma, ten),
    },
  };
}

/**
 * Extracts and validates the positive integer `baoCaoDaInId` (`id`) from a HIS print/render response
 * according to the form spec's `responseShape` (`"object"` or `"array"`).
 *
 * @param {unknown} renderData
 * @param {"object" | "array"} responseShape
 * @returns {number | null}
 */
export function extractPrintReportId(renderData, responseShape) {
  if (responseShape === "array") {
    return Array.isArray(renderData) ? parsePositiveInteger(renderData[0]?.id) : null;
  }
  if (responseShape === "object") {
    return isPlainObject(renderData) ? parsePositiveInteger(renderData.id) : null;
  }
  return null;
}

/**
 * Backwards-compatible wrapper around `computeFourFormsDisplay` defaulting omitted `dischargeMode`
 * to `"chuyen_tuyen"`.
 *
 * @param {object} [state]
 */
export function computeReferralFourFormsDisplay(state = {}) {
  return computeFourFormsDisplay({
    ...(state ?? {}),
    dischargeMode: state?.dischargeMode ?? DISCHARGE_MODES.CHUYEN_TUYEN,
  });
}
