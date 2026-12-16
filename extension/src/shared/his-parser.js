import { SURGERY_FORM_CODE, SURGERY_REPORT_CODE } from "./constants.js";

const XML_ENTITY_MAP = Object.freeze({
  quot: '"',
  apos: "'",
  lt: "<",
  gt: ">",
  amp: "&",
});

/**
 * Removes the leading bracketed service code prefix (e.g. `[VD2.T]`) from a procedure name,
 * while preserving any internal brackets or parentheses later in the string.
 *
 * @param {string} rawName
 * @returns {string}
 */
export function cleanServiceName(rawName) {
  if (typeof rawName !== "string") {
    return "";
  }
  return rawName.trim().replace(/^\[[^\]]+\]\s*/, "").trim();
}

function firstNonEmptyString(candidates) {
  for (const value of candidates) {
    if (typeof value === "string" && value.trim() !== "") {
      return value.trim();
    }
  }
  return null;
}

function parseTimestampMs(isoString) {
  if (typeof isoString !== "string" || isoString.trim() === "") {
    return Number.NEGATIVE_INFINITY;
  }
  const ms = Date.parse(isoString);
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}

/**
 * Extracts and sorts all surgical reports (`phieu_phau_thuat` / `P114`) from a `phieu-in/{id}` payload
 * by `thoiGianThucHien` descending, resolving `xmlPath` in priority order:
 * `dsDuongDan[0]` -> `dsChuKy[0].fileSauKy` -> `dsChuKy[0].fileTruocKy`.
 *
 * @param {object} phieuInPayload
 * @returns {Array<{ xmlPath: string | null, fallbackServiceName: string | null, thoiGianThucHien: string | null, soPhieu: string | null }>}
 */
export function selectSurgeryReports(phieuInPayload) {
  if (!phieuInPayload || !Array.isArray(phieuInPayload.data)) {
    return [];
  }

  const matchingGroups = phieuInPayload.data.filter(
    (item) =>
      item?.maBaoCao === SURGERY_REPORT_CODE ||
      item?.maPhieu === SURGERY_FORM_CODE ||
      item?.ma === SURGERY_FORM_CODE
  );

  const forms = matchingGroups.flatMap((group) =>
    Array.isArray(group?.dsSoPhieu) ? group.dsSoPhieu : []
  );

  if (forms.length === 0) {
    return [];
  }

  const sorted = [...forms].sort(
    (a, b) => parseTimestampMs(b?.thoiGianThucHien) - parseTimestampMs(a?.thoiGianThucHien)
  );

  return sorted.map((entry) => {
    const firstSignature = Array.isArray(entry?.dsChuKy) ? entry.dsChuKy[0] : null;
    const xmlPath = firstNonEmptyString([
      Array.isArray(entry?.dsDuongDan) ? entry.dsDuongDan[0] : null,
      firstSignature?.fileSauKy,
      firstSignature?.fileTruocKy,
    ]);

    const fallbackServiceName =
      typeof entry?.ten2 === "string" && entry.ten2.trim() !== ""
        ? entry.ten2.trim()
        : null;

    return {
      xmlPath,
      fallbackServiceName,
      thoiGianThucHien: entry?.thoiGianThucHien ?? null,
      soPhieu: entry?.soPhieu ?? null,
    };
  });
}

/**
 * Selects the latest surgical report (`phieu_phau_thuat` / `P114`) from a `phieu-in/{id}` payload.
 * Sorts `dsSoPhieu` by `thoiGianThucHien` descending and resolves `xmlPath` in priority order:
 * `dsDuongDan[0]` -> `dsChuKy[0].fileSauKy` -> `dsChuKy[0].fileTruocKy`.
 *
 * @param {object} phieuInPayload
 * @returns {{ xmlPath: string | null, fallbackServiceName: string | null, thoiGianThucHien: string | null, soPhieu: string | null } | null}
 */
export function selectLatestSurgeryReport(phieuInPayload) {
  return selectSurgeryReports(phieuInPayload)[0] ?? null;
}

function normalizeParentServiceId(rawValue) {
  if (typeof rawValue === "number") {
    return Number.isFinite(rawValue) ? String(rawValue) : null;
  }
  if (typeof rawValue === "string") {
    const trimmed = rawValue.trim();
    return trimmed !== "" ? trimmed : null;
  }
  return null;
}

function extractXmlDuLieuKyJsonText(xmlText) {
  if (typeof xmlText !== "string" || xmlText.trim() === "") {
    throw new Error("Surgery XML payload must be a non-empty string.");
  }

  const tagMatch = xmlText.match(/<duLieuKy>([\s\S]*?)<\/duLieuKy>/);
  if (!tagMatch) {
    throw new Error("Missing <duLieuKy> tag in surgery XML payload.");
  }

  let jsonText = tagMatch[1].trim();
  const cdataMatch = jsonText.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  if (cdataMatch) {
    // Content inside CDATA is literal; do not unescape XML entities.
    return cdataMatch[1].trim();
  }
  // Single-pass replacement prevents double-unescaping (e.g. &amp;lt; -> <).
  return jsonText.replace(
    /&(quot|apos|lt|gt|amp);/g,
    (_, entity) => XML_ENTITY_MAP[entity]
  );
}

/**
 * Parses a JSON string representing a surgical report payload (from `<duLieuKy>` or decompressed `fileDuLieu`).
 *
 * @param {string} jsonText
 * @returns {{ chanDoan: string, tenDichVu: string, tenDichVuRaw: string, cdSauPt: string | null, chiDinhTuDichVuId: string | null }}
 */
export function parseSurgeryJsonPayload(jsonText) {
  if (typeof jsonText !== "string" || jsonText.trim() === "") {
    throw new Error("Surgery JSON payload must be a non-empty string.");
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (error) {
    throw new Error(`Malformed JSON inside <duLieuKy>: ${error.message}`);
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Expected <duLieuKy> JSON to be an object.");
  }

  const tenDichVuRaw = typeof parsed.tenDichVu === "string" ? parsed.tenDichVu.trim() : "";
  const chanDoan = typeof parsed.chanDoan === "string" ? parsed.chanDoan.trim() : "";
  const cdSauPt =
    typeof parsed.cdSauPt === "string"
      ? parsed.cdSauPt.trim()
      : (parsed.cdSauPt ?? null);
  const chiDinhTuDichVuId = normalizeParentServiceId(parsed.chiDinhTuDichVuId);

  return {
    chanDoan,
    tenDichVu: cleanServiceName(tenDichVuRaw),
    tenDichVuRaw,
    cdSauPt,
    chiDinhTuDichVuId,
  };
}

/**
 * Extracts and parses `<duLieuKy>` JSON from raw HIS XML, including `chiDinhTuDichVuId` metadata.
 *
 * @param {string} xmlText
 * @returns {{ chanDoan: string, tenDichVu: string, tenDichVuRaw: string, cdSauPt: string | null, chiDinhTuDichVuId: string | null }}
 */
export function parseSurgeryXmlWithMeta(xmlText) {
  const jsonText = extractXmlDuLieuKyJsonText(xmlText);
  return parseSurgeryJsonPayload(jsonText);
}

/**
 * Extracts and parses the JSON payload inside `<duLieuKy>...</duLieuKy>` from raw HIS XML.
 * Does not rely on `DOMParser` so it works identically in MV3 Service Workers and Node.js.
 *
 * @param {string} xmlText
 * @returns {{ chanDoan: string, tenDichVu: string, tenDichVuRaw: string, cdSauPt: string | null }}
 */
export function parseSurgeryXmlPayload(xmlText) {
  const { chanDoan, tenDichVu, tenDichVuRaw, cdSauPt } = parseSurgeryXmlWithMeta(xmlText);
  return {
    chanDoan,
    tenDichVu,
    tenDichVuRaw,
    cdSauPt,
  };
}

/**
 * Normalizes HIS staff directory payload (`GET /api/his/v1/dm-nhan-vien/tong-hop`)
 * into deduplicated records with exact employee codes and display labels (`"{ma} - {ten}"`).
 *
 * @param {object | Array<object>} staffPayload
 * @returns {Array<{ id: number | string | null, ma: string, ten: string, tenChucVu: string | null, label: string }>}
 */
export function normalizeStaffDirectory(staffPayload) {
  const rows = Array.isArray(staffPayload?.data)
    ? staffPayload.data
    : Array.isArray(staffPayload)
      ? staffPayload
      : [];

  const seenCodes = new Set();
  const normalized = [];

  for (const row of rows) {
    if (!row || typeof row !== "object") {
      continue;
    }
    const ma = typeof row.ma === "string" ? row.ma.trim() : "";
    const ten = typeof row.ten === "string" ? row.ten.trim() : "";
    if (!ma || !ten || seenCodes.has(ma)) {
      continue;
    }
    seenCodes.add(ma);

    const tenChucVu =
      typeof row.tenChucVu === "string" && row.tenChucVu.trim() !== ""
        ? row.tenChucVu.trim()
        : null;

    normalized.push({
      id: row.id ?? null,
      ma,
      ten,
      tenChucVu,
      label: `${ma} - ${ten}`,
    });
  }

  return normalized;
}
