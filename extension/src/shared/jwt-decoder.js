/**
 * Pure Base64URL + UTF-8 JWT payload decoder and HIS clinician identity extractor.
 * Intentionally does NOT perform client-side cryptographic signature verification;
 * used only to read logged-in user identity claims and check token expiration pre-flight.
 */

const BASE64URL_SEGMENT_REGEX = /^[A-Za-z0-9_-]+={0,2}$/;

function malformedJwtResult(message = "JWT token không đúng định dạng.") {
  return {
    ok: false,
    code: "MALFORMED_JWT",
    message,
  };
}

function stripBearerPrefix(rawToken) {
  if (typeof rawToken !== "string") {
    return "";
  }
  return rawToken.trim().replace(/^Bearer\s+/i, "").trim();
}

function normalizeBase64UrlSegment(segment) {
  if (typeof segment !== "string" || segment.length === 0 || !BASE64URL_SEGMENT_REGEX.test(segment)) {
    return null;
  }

  let base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  if (base64.includes("=")) {
    return base64.length % 4 === 0 ? base64 : null;
  }

  const remainder = base64.length % 4;
  if (remainder === 1) {
    return null;
  }
  if (remainder === 2) {
    base64 += "==";
  } else if (remainder === 3) {
    base64 += "=";
  }
  return base64;
}

function decodeBase64UrlJson(segment, label) {
  const base64 = normalizeBase64UrlSegment(segment);
  if (!base64) {
    return malformedJwtResult(`JWT ${label} không phải chuỗi Base64URL hợp lệ.`);
  }

  let binary;
  try {
    binary = atob(base64);
  } catch {
    return malformedJwtResult(`Không thể giải mã Base64 cho JWT ${label}.`);
  }

  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  let jsonText;
  try {
    jsonText = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return malformedJwtResult(`JWT ${label} chứa chuỗi UTF-8 không hợp lệ.`);
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return malformedJwtResult(`JWT ${label} không phải JSON hợp lệ.`);
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return malformedJwtResult(`JWT ${label} phải là một JSON object.`);
  }

  return { ok: true, value: parsed };
}

function parsePositiveStaffId(rawId) {
  if (typeof rawId === "number") {
    return Number.isSafeInteger(rawId) && rawId > 0 ? rawId : null;
  }
  if (typeof rawId === "string") {
    const trimmed = rawId.trim();
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function normalizeOptionalString(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed !== "" ? trimmed : null;
}

/**
 * Decodes the JSON payload object of a JWT (accepting raw JWT or `"Bearer <jwt>"`).
 *
 * @param {unknown} token
 * @returns {{ ok: true, payload: Record<string, unknown> } | { ok: false, code: "MALFORMED_JWT", message: string }}
 */
export function decodeJwtPayload(token) {
  const stripped = stripBearerPrefix(token);
  if (!stripped) {
    return malformedJwtResult("Thiếu JWT token.");
  }

  const segments = stripped.split(".");
  if (segments.length !== 3 || !segments[0] || !segments[1]) {
    return malformedJwtResult("JWT token phải gồm đủ 3 phần phân tách bởi dấu chấm.");
  }

  const payloadResult = decodeBase64UrlJson(segments[1], "payload");
  if (!payloadResult.ok) {
    return payloadResult;
  }

  return {
    ok: true,
    payload: payloadResult.value,
  };
}

/**
 * Extracts logged-in HIS clinician identity and expiration status from a JWT Bearer token.
 *
 * @param {unknown} token
 * @param {{ nowMs?: number, clockSkewMs?: number }} [options]
 * @returns {{
 *   ok: true,
 *   signer: {
 *     nhanVienId: number,
 *     userName: string | null,
 *     fullName: string | null,
 *     exp: number | null,
 *     isExpired: boolean,
 *     displayLabel: string | null
 *   }
 * } | { ok: false, code: "MALFORMED_JWT" | "MISSING_STAFF_ID", message: string }}
 */
export function decodeJwtSigner(token, options = {}) {
  const decoded = decodeJwtPayload(token);
  if (!decoded.ok) {
    return decoded;
  }

  const { payload } = decoded;
  const nhanVienId = parsePositiveStaffId(payload.nhanVienId);
  if (nhanVienId === null) {
    return {
      ok: false,
      code: "MISSING_STAFF_ID",
      message: "Token đăng nhập không chứa mã nhân viên (nhanVienId) hợp lệ.",
    };
  }

  const userName = normalizeOptionalString(payload.user_name);
  const fullName = normalizeOptionalString(payload.full_name);
  const exp = typeof payload.exp === "number" && Number.isFinite(payload.exp) ? payload.exp : null;

  const nowMs =
    typeof options?.nowMs === "number" && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();
  const clockSkewMs =
    typeof options?.clockSkewMs === "number" && Number.isFinite(options.clockSkewMs)
      ? options.clockSkewMs
      : 0;
  const isExpired = exp !== null && exp * 1000 <= nowMs + clockSkewMs;

  const displayLabel =
    userName && fullName ? `${userName} - ${fullName}` : (fullName || userName || null);

  return {
    ok: true,
    signer: {
      nhanVienId,
      userName,
      fullName,
      exp,
      isExpired,
      displayLabel,
    },
  };
}
