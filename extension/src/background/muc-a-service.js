import {
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  MUC_A_API_PATH,
  MUC_A_PHASES,
} from "../shared/constants.js";
import { resolveHisOriginContext } from "../shared/url-parser.js";
import { extractMucASignStatus, isPlainObject } from "../shared/cover-sheet-domain.js";
import { buildMucAEditorUrl, formatMucAVitalsSummary } from "../shared/ui-helpers.js";
import {
  buildMucAEditorGetUrl,
  buildMucAPutPayload,
  buildMucATrinhKyPayload,
  flattenMucADuLieu,
} from "../shared/muc-a-domain.js";
import {
  buildMucAState,
  fetchPhieuInWithMucBFallback,
  readValidatedSigner,
  requestHisApi,
} from "./cover-sheet-service.js";

const DEFAULT_TIMEOUT_MS = 10_000;
const defaultInFlightMap = new Map();
const AUTH_ERROR_CODES = new Set(["UNAUTHORIZED", "NO_TOKEN", "INVALID_TOKEN"]);
const MUC_A_PERMISSION_MESSAGE = "Tài khoản hiện tại không có quyền ký Mục A [HC] (P123).";

function normalizePatientId(nbDotDieuTriId) {
  const patientId = String(nbDotDieuTriId ?? "").trim();
  if (!/^\d+$/.test(patientId)) {
    return null;
  }
  const num = Number(patientId);
  return Number.isSafeInteger(num) && num > 0 ? patientId : null;
}

function resolveMucAOrigins({ apiOrigin, webOrigin } = {}) {
  const apiCtx = apiOrigin ? resolveHisOriginContext(apiOrigin) : null;
  const webCtx = webOrigin ? resolveHisOriginContext(webOrigin) : null;
  const resolvedApiOrigin =
    apiCtx?.apiOrigin ??
    (typeof apiOrigin === "string" && apiOrigin.trim()
      ? apiOrigin.trim().replace(/\/+$/, "")
      : null) ??
    webCtx?.apiOrigin ??
    HIS_API_ORIGIN;
  const resolvedWebOrigin =
    webCtx?.webOrigin ??
    (typeof webOrigin === "string" && webOrigin.trim()
      ? webOrigin.trim().replace(/\/+$/, "")
      : null) ??
    apiCtx?.webOrigin ??
    HIS_WEB_ORIGIN;
  return {
    apiOrigin: resolvedApiOrigin,
    webOrigin: resolvedWebOrigin,
  };
}

function buildFallbackSignedMucAState({ patientId, mucAMeta, mucAEditorUrl, signer }) {
  return {
    exists: true,
    status: "signed",
    signed: true,
    trangThai: 10,
    lichSuKyId: mucAMeta?.lichSuKyId ?? null,
    signerName: signer?.fullName || signer?.userName || null,
    signerId: signer?.nhanVienId ?? null,
    fileTruocKy: null,
    fileSauKy: null,
    quyenKyTiepTheoId: mucAMeta?.quyenKyTiepTheoId ?? null,
    editorUrl: mucAEditorUrl || buildMucAEditorUrl(patientId, mucAMeta),
  };
}

/**
 * Broadcasts live Mục A auto-fill & signing phase updates to extension runtime listeners (Popup).
 * Never throws when no Popup/listener is connected.
 *
 * @param {{ apiOrigin?: string, webOrigin?: string, patientId: string | number, phase: string }} payload
 * @param {{ runtime?: typeof chrome.runtime }} [deps]
 * @returns {Promise<void>}
 */
export async function broadcastMucAProgress(payload, deps = {}) {
  const { apiOrigin, webOrigin, patientId, phase } = payload ?? {};
  const runtimeApi = deps.runtime ?? globalThis.chrome?.runtime;
  const resolvedOrigins = resolveMucAOrigins({ apiOrigin, webOrigin });

  const message = {
    type: MESSAGE_TYPES.MUC_A_PROGRESS_UPDATED,
    apiOrigin: resolvedOrigins.apiOrigin,
    patientId: String(patientId),
    phase,
  };

  if (typeof runtimeApi?.sendMessage === "function") {
    try {
      void Promise.resolve(runtimeApi.sendMessage(message)).catch(() => undefined);
    } catch {
      // Disconnected popup is expected when closed mid-operation.
    }
  }
}

async function executeAutoFillAndSignMucA({
  patientId,
  trimmedNgoaiKhoa,
  reasonOverride,
  apiOrigin,
  webOrigin,
  deps,
}) {
  const storage = deps.storage ?? globalThis.chrome?.storage?.session;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  // Step 0b: Validate active token & signer before emitting any phase broadcasts.
  const auth = await readValidatedSigner(storage, {
    nowMs: deps.nowMs,
    clockSkewMs: deps.clockSkewMs,
    apiOrigin,
  });
  if (!auth.ok) {
    return auth;
  }
  const { bearerToken, signer } = auth;

  try {
    // Step 2: Pre-check GET phieu-in/{id} (with 201 fallback)
    void broadcastMucAProgress(
      { apiOrigin, webOrigin, patientId, phase: MUC_A_PHASES.CHECKING },
      deps
    );
    const phieuInRes = await fetchPhieuInWithMucBFallback({
      patientId,
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      timeoutMs,
      includeMucB: false,
      includeMucA: true,
      preferQuery: "201",
      errorLabel: "Lỗi kiểm tra Mục A [HC]",
    });
    if (!phieuInRes.ok) {
      return phieuInRes.error;
    }

    const { mucAMeta } = phieuInRes;
    if (!mucAMeta) {
      return {
        ok: false,
        code: "NO_MUC_A_FORM",
        message: "Bệnh án không có Mục A Ngoại khoa (P123).",
      };
    }

    const mucAState = buildMucAState(patientId, mucAMeta, webOrigin);
    const mucAEditorUrl = buildMucAEditorUrl(patientId, mucAMeta, webOrigin);
    if (mucAState.signed === true) {
      return {
        ok: false,
        code: "ALREADY_SIGNED",
        message: "Mục A [HC] (P123) đã được ký — không cho phép ghi đè.",
        data: { mucA: mucAState },
      };
    }

    // Step 3: Fetch current Mục A record & validate demographics / reason length
    void broadcastMucAProgress(
      { apiOrigin, webOrigin, patientId, phase: MUC_A_PHASES.SAVING },
      deps
    );
    const mucAGetRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: buildMucAEditorGetUrl(patientId, mucAMeta, apiOrigin),
      method: "GET",
      headers: { uri: mucAEditorUrl },
      timeoutMs,
      errorLabel: "Lỗi tải dữ liệu Mục A [HC]",
    });
    if (!mucAGetRes.ok) {
      return mucAGetRes;
    }

    const mucAData = mucAGetRes.data;
    if (!isPlainObject(mucAData)) {
      return {
        ok: false,
        code: "API_ERROR",
        message: "Dữ liệu Mục A [HC] từ máy chủ HIS không hợp lệ.",
      };
    }

    const layer2Status = extractMucASignStatus(mucAMeta, mucAData);
    if (layer2Status.signed) {
      const layer2MucAState = buildMucAState(patientId, mucAMeta, webOrigin, mucAData);
      return {
        ok: false,
        code: "ALREADY_SIGNED",
        message: "Mục A [HC] (P123) đã được ký — không cho phép ghi đè.",
        data: { mucA: layer2MucAState },
      };
    }

    let built;
    try {
      built = buildMucAPutPayload({
        editorRecord: mucAData,
        patientId,
        formMeta: mucAMeta,
        ngoaiKhoaText: trimmedNgoaiKhoa,
        reasonText: reasonOverride ?? null,
        rng: deps.rng,
        nowDate: deps.nowDate,
      });
    } catch (err) {
      return {
        ok: false,
        code:
          err?.code === "MISSING_PATIENT_DEMOGRAPHICS" || err?.code === "INVALID_INPUT"
            ? err.code
            : "INVALID_INPUT",
        message: err?.message || "Dữ liệu Mục A [HC] không hợp lệ.",
      };
    }

    const { payload, vitals, resolvedReason, genderText, age } = built;
    const vitalsSummary = formatMucAVitalsSummary(vitals);

    // Step 4: Save record via PUT /api/his/v1/nb-benh-an-muc-a/{id}
    const putRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: `${apiOrigin}/${MUC_A_API_PATH}/${encodeURIComponent(patientId)}`,
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        uri: mucAEditorUrl,
      },
      body: JSON.stringify(payload),
      timeoutMs,
      errorLabel: "Lỗi lưu dữ liệu Mục A [HC]",
    });
    if (!putRes.ok) {
      return putRes;
    }
    if (!isPlainObject(putRes.data)) {
      return {
        ok: false,
        code: "API_ERROR",
        message: "Dữ liệu Mục A [HC] trả về sau khi lưu không hợp lệ.",
      };
    }

    // Step 5: Assign Level-1 signer via POST /api/his/v1/nv-lich-su-ky/trinh-ky
    void broadcastMucAProgress(
      { apiOrigin, webOrigin, patientId, phase: MUC_A_PHASES.SIGNING },
      deps
    );
    const duLieu = flattenMucADuLieu(putRes.data, { cloneInput: false });
    const trinhKyPayload = buildMucATrinhKyPayload({
      duLieu,
      patientId,
      formMeta: mucAMeta,
      nguoiKyId: signer.nhanVienId,
      cloneInput: false,
    });
    const trinhKyRes = await requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      apiOrigin,
      url: `${apiOrigin}/api/his/v1/nv-lich-su-ky/trinh-ky`,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        uri: mucAEditorUrl,
      },
      body: JSON.stringify(trinhKyPayload),
      timeoutMs,
      errorLabel: "Lỗi gán ký Mục A [HC]",
      defaultPermissionMessage: MUC_A_PERMISSION_MESSAGE,
    });
    if (!trinhKyRes.ok && AUTH_ERROR_CODES.has(trinhKyRes.code)) {
      return trinhKyRes;
    }

    // Step 6: Post-check verification & timeout reconciliation via GET phieu-in/{id}
    void broadcastMucAProgress(
      { apiOrigin, webOrigin, patientId, phase: MUC_A_PHASES.VERIFYING },
      deps
    );
    const postCheckRes = await fetchPhieuInWithMucBFallback({
      fetchImpl,
      storage,
      bearerToken,
      patientId,
      apiOrigin,
      timeoutMs,
      includeMucB: false,
      includeMucA: true,
      preferQuery: "201",
      errorLabel: "Lỗi xác nhận trạng thái ký Mục A [HC]",
    });

    if (!postCheckRes.ok && AUTH_ERROR_CODES.has(postCheckRes.error?.code) && !trinhKyRes.ok) {
      return postCheckRes.error;
    }

    const postMucAState =
      postCheckRes.ok && postCheckRes.mucAMeta
        ? buildMucAState(patientId, postCheckRes.mucAMeta, webOrigin)
        : null;

    if (!trinhKyRes.ok) {
      if (postCheckRes.ok && postMucAState?.signed === true) {
        return {
          ok: true,
          partial: false,
          reconciled: true,
          data: {
            putSucceeded: true,
            signed: true,
            verified: true,
            vitals,
            vitalsSummary,
            resolvedReason,
            genderText,
            age,
            mucA: postMucAState,
          },
          message: `Đã lưu & xác nhận gán ký Mục A [HC] (P123) thành công (${vitalsSummary}).`,
        };
      }

      return {
        ok: false,
        partial: true,
        code: trinhKyRes.code || "SIGN_FAILED",
        ...(trinhKyRes.hisCode !== undefined ? { hisCode: trinhKyRes.hisCode } : {}),
        message: `Đã lưu nội dung Mục A [HC], nhưng gán ký thất bại: ${trinhKyRes.message || "Lỗi không xác định."}`,
        data: {
          putSucceeded: true,
          signed: false,
          verified: Boolean(postCheckRes.ok),
          vitals,
          vitalsSummary,
          resolvedReason,
          genderText,
          age,
          mucA: postMucAState ?? mucAState,
        },
      };
    }

    const hasPostMucA = Boolean(postCheckRes.ok && postMucAState);
    const verified = Boolean(hasPostMucA && postMucAState.signed);
    const signed = hasPostMucA ? Boolean(postMucAState.signed) : !postCheckRes.ok;
    const finalMucAState = hasPostMucA
      ? postMucAState
      : postCheckRes.ok
        ? mucAState
        : buildFallbackSignedMucAState({ patientId, mucAMeta, mucAEditorUrl, signer });

    return {
      ok: true,
      partial: false,
      reconciled: false,
      data: {
        putSucceeded: true,
        signed,
        verified,
        vitals,
        vitalsSummary,
        resolvedReason,
        genderText,
        age,
        mucA: finalMucAState,
      },
      message: verified
        ? `Đã lưu & gán ký Mục A [HC] (P123) thành công (${vitalsSummary}).`
        : `Đã lưu & gửi yêu cầu gán ký Mục A [HC] (P123) (${vitalsSummary}).`,
    };
  } finally {
    void broadcastMucAProgress(
      { apiOrigin, webOrigin, patientId, phase: MUC_A_PHASES.DONE },
      deps
    );
  }
}

/**
 * Executes the sequential Mục A (`P123`) auto-fill & Level-1 signing pipeline
 * (`GET phieu-in` → `GET nb-benh-an-muc-a` → `PUT` → `POST /trinh-ky` → post-check `GET phieu-in`)
 * with per-origin, per-patient singleflight concurrency deduplication.
 *
 * @param {string | number} nbDotDieuTriId
 * @param {{ ngoaiKhoa?: string, reasonOverride?: string | null }} [input]
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   storage?: chrome.storage.StorageArea,
 *   runtime?: typeof chrome.runtime,
 *   timeoutMs?: number,
 *   nowMs?: number,
 *   clockSkewMs?: number,
 *   nowDate?: Date,
 *   rng?: () => number,
 *   apiOrigin?: string,
 *   webOrigin?: string,
 *   inFlightMap?: Map<string, Promise<object>>
 * }} [deps]
 * @returns {Promise<object>}
 */
export function autoFillAndSignMucA(nbDotDieuTriId, input = {}, deps = {}) {
  const patientId = normalizePatientId(nbDotDieuTriId);
  if (!patientId) {
    return Promise.resolve({
      ok: false,
      code: "INVALID_PATIENT_ID",
      message: "Mã đợt điều trị không hợp lệ.",
    });
  }

  const trimmedNgoaiKhoa = typeof input?.ngoaiKhoa === "string" ? input.ngoaiKhoa.trim() : "";
  if (!trimmedNgoaiKhoa) {
    return Promise.resolve({
      ok: false,
      code: "INVALID_INPUT",
      message: "Vui lòng nhập nội dung 2. Bệnh ngoại khoa.",
    });
  }

  const { apiOrigin, webOrigin } = resolveMucAOrigins(deps);
  const lockKey = `${apiOrigin}::${patientId}`;
  const lockMap = deps.inFlightMap instanceof Map ? deps.inFlightMap : defaultInFlightMap;
  if (lockMap.has(lockKey)) {
    return lockMap.get(lockKey);
  }

  const executionPromise = (async () => {
    await Promise.resolve();
    try {
      return await executeAutoFillAndSignMucA({
        patientId,
        trimmedNgoaiKhoa,
        reasonOverride: input?.reasonOverride,
        apiOrigin,
        webOrigin,
        deps,
      });
    } finally {
      if (lockMap.get(lockKey) === executionPromise) {
        lockMap.delete(lockKey);
      }
    }
  })();

  lockMap.set(lockKey, executionPromise);
  return executionPromise;
}
