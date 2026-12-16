import {
  CLINIC_CONSULTATION_ROUTE_REGEX,
  CONSULTATION_CREATE_ROUTE_REGEX,
  CONSULTATION_DETAIL_ROUTE_REGEX,
  HIS_ORIGIN_PAIRS,
  HIS_SHARED_WORKFLOW_SCOPE,
} from "./constants.js";

const STRICT_PATIENT_DETAIL_REGEX =
  /^\/quan-ly-noi-tru\/chi-tiet-nguoi-benh-noi-tru\/(\d+)(?:\/\d+)?$/;

const EMPTY_ROUTE = Object.freeze({
  webOrigin: null,
  apiOrigin: null,
  routeType: null,
  patientId: null,
  consultationId: null,
});

function parseHttpUrl(urlOrOrigin) {
  if (typeof urlOrOrigin !== "string" || urlOrOrigin.trim() === "") {
    return null;
  }

  let parsed;
  try {
    parsed = new URL(urlOrOrigin.trim());
  } catch {
    return null;
  }

  if (parsed.username || parsed.password) {
    return null;
  }

  return parsed;
}

function parsePositiveIntegerString(rawValue) {
  if (typeof rawValue !== "string") {
    return null;
  }
  const trimmed = rawValue.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const num = Number(trimmed);
  return Number.isSafeInteger(num) && num > 0 ? trimmed : null;
}

function normalizePathname(pathname) {
  if (typeof pathname !== "string" || pathname === "") {
    return "/";
  }
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

/**
 * Resolves a HIS URL or origin (matching either web or API origin in `HIS_ORIGIN_PAIRS`)
 * to its `{ id, webOrigin, apiOrigin }` pair, or returns `null` for disallowed/malformed inputs.
 *
 * @param {string} urlOrOrigin
 * @returns {{ id: string, webOrigin: string, apiOrigin: string } | null}
 */
export function resolveHisOriginContext(urlOrOrigin) {
  const parsed = parseHttpUrl(urlOrOrigin);
  if (!parsed) {
    return null;
  }

  const pair = HIS_ORIGIN_PAIRS.find(
    (entry) => entry.webOrigin === parsed.origin || entry.apiOrigin === parsed.origin
  );

  return pair ? { id: pair.id, webOrigin: pair.webOrigin, apiOrigin: pair.apiOrigin } : null;
}

/**
 * Resolves any authorized Viet Duc HIS mirror origin/URL (or canonical `"vduh-his"`)
 * to `HIS_SHARED_WORKFLOW_SCOPE` (`"vduh-his"`), returns `parsed.origin` for other HTTP(S) origins,
 * and returns `""` for empty/invalid inputs.
 *
 * @param {string} urlOrOrigin
 * @returns {string}
 */
export function resolveHisSharedWorkflowScope(urlOrOrigin) {
  if (typeof urlOrOrigin !== "string") {
    return "";
  }
  const trimmed = urlOrOrigin.trim();
  if (!trimmed) {
    return "";
  }
  if (trimmed === HIS_SHARED_WORKFLOW_SCOPE) {
    return HIS_SHARED_WORKFLOW_SCOPE;
  }
  if (resolveHisOriginContext(trimmed)) {
    return HIS_SHARED_WORKFLOW_SCOPE;
  }
  const parsed = parseHttpUrl(trimmed);
  if (parsed && (parsed.protocol === "http:" || parsed.protocol === "https:")) {
    return parsed.origin;
  }
  return "";
}

/**
 * Checks whether a URL or origin belongs to an allowed HIS web (or optionally API) origin.
 *
 * @param {string} urlOrOrigin
 * @param {{ allowApiOrigins?: boolean }} [options]
 * @returns {boolean}
 */
export function isAllowedHisOrigin(urlOrOrigin, { allowApiOrigins = false } = {}) {
  const parsed = parseHttpUrl(urlOrOrigin);
  if (!parsed) {
    return false;
  }

  return HIS_ORIGIN_PAIRS.some(
    (pair) =>
      pair.webOrigin === parsed.origin || (allowApiOrigins && pair.apiOrigin === parsed.origin)
  );
}

/**
 * Parses a HIS SPA URL into its origin pair, route type, `nbDotDieuTriId` (`patientId`),
 * and `bienBanHoiChanId` (`consultationId`).
 *
 * @param {string} urlString
 * @returns {{
 *   webOrigin: string | null,
 *   apiOrigin: string | null,
 *   routeType: "patient_detail" | "consultation_create" | "consultation_detail" | "clinic_consultation" | "other" | null,
 *   patientId: string | null,
 *   consultationId: string | null
 * }}
 */
export function parseHisRoute(urlString) {
  const parsed = parseHttpUrl(urlString);
  if (!parsed) {
    return { ...EMPTY_ROUTE };
  }

  const originContext = HIS_ORIGIN_PAIRS.find((pair) => pair.webOrigin === parsed.origin);
  if (!originContext) {
    return { ...EMPTY_ROUTE };
  }

  const pathname = normalizePathname(parsed.pathname);

  const patientMatch = pathname.match(STRICT_PATIENT_DETAIL_REGEX);
  if (patientMatch) {
    const patientId = parsePositiveIntegerString(patientMatch[1]);
    if (patientId) {
      return {
        webOrigin: originContext.webOrigin,
        apiOrigin: originContext.apiOrigin,
        routeType: "patient_detail",
        patientId,
        consultationId: null,
      };
    }
  }

  const consultCreateMatch = pathname.match(CONSULTATION_CREATE_ROUTE_REGEX);
  if (consultCreateMatch) {
    const hasPathPatient = consultCreateMatch[1] !== undefined;
    const pathPatientId = hasPathPatient ? parsePositiveIntegerString(consultCreateMatch[1]) : null;
    if (!hasPathPatient || pathPatientId) {
      return {
        webOrigin: originContext.webOrigin,
        apiOrigin: originContext.apiOrigin,
        routeType: "consultation_create",
        patientId: pathPatientId ?? parsePositiveIntegerString(parsed.searchParams.get("nbDotDieuTriId")),
        consultationId: null,
      };
    }
  }

  const consultDetailMatch = pathname.match(CONSULTATION_DETAIL_ROUTE_REGEX);
  if (consultDetailMatch) {
    const hasPathPatient = consultDetailMatch[1] !== undefined;
    const pathPatientId = hasPathPatient ? parsePositiveIntegerString(consultDetailMatch[1]) : null;
    const consultationId = parsePositiveIntegerString(consultDetailMatch[2]);
    if ((!hasPathPatient || pathPatientId) && consultationId) {
      return {
        webOrigin: originContext.webOrigin,
        apiOrigin: originContext.apiOrigin,
        routeType: "consultation_detail",
        patientId: pathPatientId ?? parsePositiveIntegerString(parsed.searchParams.get("nbDotDieuTriId")),
        consultationId,
      };
    }
  }

  const clinicMatch = pathname.match(CLINIC_CONSULTATION_ROUTE_REGEX);
  if (clinicMatch) {
    const phongId = parsePositiveIntegerString(clinicMatch[1]);
    const dvKhamId = parsePositiveIntegerString(clinicMatch[2]);
    const nbDotDieuTriId = parsePositiveIntegerString(clinicMatch[3]);
    if (phongId && dvKhamId && nbDotDieuTriId) {
      return {
        webOrigin: originContext.webOrigin,
        apiOrigin: originContext.apiOrigin,
        routeType: "clinic_consultation",
        patientId: nbDotDieuTriId,
        consultationId: null,
      };
    }
  }

  return {
    webOrigin: originContext.webOrigin,
    apiOrigin: originContext.apiOrigin,
    routeType: "other",
    patientId: null,
    consultationId: null,
  };
}

/**
 * Extracts the numeric inpatient treatment ID (`nbDotDieuTriId`) from a HIS SPA URL.
 * Supports all allowed HIS web origins, patient detail routes, and consultation routes (path-based or `?nbDotDieuTriId=`).
 *
 * @param {string} urlString
 * @returns {string | null}
 */
export function extractPatientIdFromUrl(urlString) {
  return parseHisRoute(urlString)?.patientId ?? null;
}
