import { HIS_WEB_ORIGIN, PATIENT_ROUTE_REGEX } from "./constants.js";

/**
 * Extracts the numeric inpatient treatment ID (`nbDotDieuTriId`) from a HIS SPA URL.
 * Returns the ID string if the URL belongs to HIS_WEB_ORIGIN and matches the patient detail route,
 * or `null` otherwise.
 *
 * @param {string} urlString
 * @returns {string | null}
 */
export function extractPatientIdFromUrl(urlString) {
  if (typeof urlString !== "string" || urlString.trim() === "") {
    return null;
  }

  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    return null;
  }

  if (parsed.origin !== HIS_WEB_ORIGIN) {
    return null;
  }

  const match = parsed.pathname.match(PATIENT_ROUTE_REGEX);
  return match ? match[1] : null;
}
