import {
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  PHIEU_IN_QUERY,
  REFERRAL_SIGN_PERMISSION_ID,
} from "../shared/constants.js";
import {
  attachPatientName,
  extractPatientName,
  isPlainObject,
} from "../shared/cover-sheet-domain.js";
import { loadDischargeSettings, sanitizeDischargeSettings } from "../shared/discharge-settings.js";
import {
  buildCreateReferralPayload,
  buildReferralTrinhKyPayload,
  extractPatientAddress,
  extractReferralSignStatus,
  resolveReferralSignerFromCatalog,
  selectReferralForm,
} from "../shared/referral-domain.js";
import { readValidatedSigner, requestHisApi } from "./cover-sheet-service.js";
import { fetchLatestSurgery } from "./his-api-service.js";

const DEFAULT_TIMEOUT_MS = 10_000;
const defaultInFlightMap = new Map();
const AUTH_ERROR_CODES = new Set(["UNAUTHORIZED", "NO_TOKEN", "INVALID_TOKEN"]);

function normalizeOptionalText(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed !== "" ? trimmed : null;
}

function normalizePatientId(nbDotDieuTriId) {
  const patientId = String(nbDotDieuTriId ?? "").trim();
  return /^\d+$/.test(patientId) ? patientId : null;
}

function invalidPatientIdResult() {
  return {
    ok: false,
    code: "INVALID_PATIENT_ID",
    message: "Mã đợt điều trị không hợp lệ.",
  };
}

function parsePositiveIntegerId(rawValue) {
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

function buildPatientDetailUrl(patientId) {
  return `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/${encodeURIComponent(patientId)}`;
}

function buildNoiTruUrl(patientId) {
  return `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/noi-tru/${encodeURIComponent(patientId)}`;
}

function buildChuyenVienListUrl(patientId) {
  return `${HIS_API_ORIGIN}/api/his/v1/nb-chuyen-vien?nbDotDieuTriId=${encodeURIComponent(patientId)}`;
}

function buildPhieuInUrl(patientId) {
  return `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/${encodeURIComponent(patientId)}?${PHIEU_IN_QUERY}`;
}

function buildKcvCatalogUrl() {
  return `${HIS_API_ORIGIN}/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=${encodeURIComponent(REFERRAL_SIGN_PERMISSION_ID)}`;
}

function buildTongKetRaVienUrl(patientId) {
  return `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/tong-ket-ra-vien/${encodeURIComponent(patientId)}`;
}

function buildCreateReferralUrl() {
  return `${HIS_API_ORIGIN}/api/his/v1/nb-chuyen-vien`;
}

function buildPrintReferralUrl(chuyenVienId) {
  return `${HIS_API_ORIGIN}/api/his/v1/nb-chuyen-vien/phieu-chuyen-vien/${encodeURIComponent(chuyenVienId)}`;
}

function buildTrinhKyUrl() {
  return `${HIS_API_ORIGIN}/api/his/v1/nv-lich-su-ky/trinh-ky`;
}

function pickFirstError(responses) {
  const authError = responses.find((res) => !res.ok && AUTH_ERROR_CODES.has(res.code));
  if (authError) {
    return authError;
  }
  return responses.find((res) => !res.ok) ?? null;
}

async function fetchReferralContext({ fetchImpl, storage, bearerToken, patientId, timeoutMs }) {
  const [noiTruRes, chuyenVienRes, phieuInRes] = await Promise.all([
    requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      url: buildNoiTruUrl(patientId),
      method: "GET",
      timeoutMs,
      errorLabel: "Lỗi tải thông tin bệnh nhân nội trú",
    }),
    requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      url: buildChuyenVienListUrl(patientId),
      method: "GET",
      timeoutMs,
      errorLabel: "Lỗi kiểm tra danh sách giấy chuyển tuyến",
    }),
    requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      url: buildPhieuInUrl(patientId),
      method: "GET",
      timeoutMs,
      errorLabel: "Lỗi tải danh sách phiếu in",
    }),
  ]);

  const errorRes = pickFirstError([noiTruRes, chuyenVienRes, phieuInRes]);
  if (errorRes) {
    return { ok: false, error: errorRes };
  }

  const patientAddress = extractPatientAddress(noiTruRes.data);
  const formMeta = selectReferralForm(phieuInRes.json);
  const status = extractReferralSignStatus({
    formMeta,
    referralList: chuyenVienRes.data,
  });

  return {
    ok: true,
    noiTruData: noiTruRes.data,
    patientAddress,
    patientName: extractPatientName(noiTruRes.data),
    formMeta,
    phieuInJson: phieuInRes.json,
    status,
  };
}

function buildAlreadySignedResult({ patientId, patientAddress, existingStatus, kcvSigner }) {
  const soPhieuSuffix = existingStatus.soPhieu ? ` (${existingStatus.soPhieu})` : "";
  const signerLabel = existingStatus.signerName || kcvSigner.ten || kcvSigner.ma;
  const signerSuffix = signerLabel ? ` (${signerLabel})` : "";

  return {
    ok: true,
    status: "already_signed",
    data: {
      patientId,
      patientAddress,
      ...existingStatus,
      assignedSigner: kcvSigner,
    },
    message: `Bệnh nhân đã có Giấy chuyển tuyến${soPhieuSuffix} và đã được gán ký${signerSuffix}.`,
  };
}

function buildReferralSuccessMessage({ createdNew, verified, soPhieu, kcvSigner }) {
  const slipLabel = soPhieu ? ` (${soPhieu})` : "";
  const signerLabel = kcvSigner.ten || kcvSigner.ma;

  if (createdNew) {
    return verified
      ? `Đã tạo Giấy chuyển tuyến${slipLabel} và gán ký (${signerLabel}) thành công.`
      : `Đã tạo Giấy chuyển tuyến${slipLabel} và gửi yêu cầu gán ký.`;
  }

  return verified
    ? `Đã gán ký Giấy chuyển tuyến có sẵn${slipLabel} (${signerLabel}) thành công.`
    : `Đã gửi yêu cầu gán ký Giấy chuyển tuyến có sẵn${slipLabel}.`;
}

async function createReferralSlip({
  patientId,
  patientAddress,
  noiTruData,
  phieuInJson,
  safeOptions,
  baseSettings,
  fetchImpl,
  storage,
  bearerToken,
  timeoutMs,
  nowMs,
  fetchLatestSurgeryImpl,
}) {
  const hasProvidedSurgery =
    isPlainObject(safeOptions.surgeryData) &&
    typeof safeOptions.surgeryData.chanDoan === "string" &&
    safeOptions.surgeryData.chanDoan.trim() !== "";

  // Surgery report and discharge summary are independent reads: fetch them concurrently.
  // The `phieu-in` payload already loaded by `fetchReferralContext` is reused for the surgery lookup.
  const [surgeryRes, tongKetRes] = await Promise.all([
    hasProvidedSurgery
      ? Promise.resolve({ ok: true, data: safeOptions.surgeryData })
      : fetchLatestSurgeryImpl(patientId, {
          fetchImpl,
          storage,
          timeoutMs,
          ...(phieuInJson && typeof phieuInJson === "object" ? { phieuInJson } : {}),
        }),
    requestHisApi({
      fetchImpl,
      storage,
      bearerToken,
      url: buildTongKetRaVienUrl(patientId),
      method: "GET",
      timeoutMs,
      errorLabel: "Lỗi tải thông tin tổng kết ra viện",
    }),
  ]);
  const readError = pickFirstError([surgeryRes, tongKetRes]);
  if (readError) {
    return readError;
  }
  const surgeryData = surgeryRes.data;

  const built = buildCreateReferralPayload({
    patientId,
    surgeryData,
    tongKetRaVien: tongKetRes.data,
    noiTru: noiTruData,
    settings: baseSettings,
    templateCase: safeOptions.templateCase,
    nowMs,
  });
  if (!built.ok) {
    return {
      ok: false,
      code: built.code,
      message: built.message,
      patientAddress,
    };
  }

  const patientDetailUrl = buildPatientDetailUrl(patientId);
  const postRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    url: buildCreateReferralUrl(),
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      uri: patientDetailUrl,
    },
    body: JSON.stringify(built.payload),
    timeoutMs,
    errorLabel: "Lỗi tạo Giấy chuyển tuyến",
  });
  if (!postRes.ok) {
    return postRes;
  }

  const chuyenVienId = postRes.data?.id ?? null;
  if (chuyenVienId == null) {
    return {
      ok: false,
      code: "API_ERROR",
      message: "Máy chủ HIS không trả về mã Giấy chuyển tuyến sau khi tạo.",
    };
  }

  return {
    ok: true,
    chuyenVienId,
    soPhieu: normalizeOptionalText(postRes.data?.soPhieu),
    hospitalName:
      normalizeOptionalText(postRes.data?.vienChuyenDen?.ten) ?? built.hospitalName ?? null,
  };
}

async function signAndVerifyReferral({
  patientId,
  patientAddress,
  chuyenVienId,
  soPhieu,
  hospitalName,
  createdNew,
  kcvSigner,
  fetchImpl,
  storage,
  bearerToken,
  timeoutMs,
}) {
  const printRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    url: buildPrintReferralUrl(chuyenVienId),
    method: "GET",
    timeoutMs,
    errorLabel: "Lỗi xuất phiếu in Giấy chuyển tuyến",
  });
  if (!printRes.ok) {
    return printRes;
  }

  const baoCaoDaInId = parsePositiveIntegerId(printRes.data?.id);
  if (baoCaoDaInId === null) {
    return {
      ok: false,
      code: "API_ERROR",
      message: "Máy chủ HIS không trả về mã bản in Giấy chuyển tuyến (baoCaoDaInId).",
    };
  }
  const pdfPath = normalizeOptionalText(printRes.data?.file?.pdf);

  const patientDetailUrl = buildPatientDetailUrl(patientId);
  const trinhKyPayload = buildReferralTrinhKyPayload({
    baoCaoDaInId,
    nguoiKyId: kcvSigner.id,
  });

  const trinhKyRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    url: buildTrinhKyUrl(),
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      uri: patientDetailUrl,
    },
    body: JSON.stringify(trinhKyPayload),
    timeoutMs,
    errorLabel: "Lỗi gán ký Giấy chuyển tuyến",
    defaultPermissionMessage: `Bác sĩ ${kcvSigner.display || kcvSigner.ma} chưa có quyền Ký Chuyển viện (KCV).`,
  });
  if (!trinhKyRes.ok) {
    return trinhKyRes;
  }

  const status = createdNew ? "created_and_signed" : "signed_existing";
  const trinhKyId = trinhKyRes.data?.id ?? null;

  const postCheckRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    url: buildPhieuInUrl(patientId),
    method: "GET",
    timeoutMs,
    errorLabel: "Lỗi kiểm tra lại trạng thái ký Giấy chuyển tuyến",
  });

  if (postCheckRes.ok) {
    const postFormMeta = selectReferralForm(postCheckRes.json);
    if (postFormMeta) {
      const postStatus = extractReferralSignStatus({
        formMeta: postFormMeta,
        referralList: [
          {
            id: chuyenVienId,
            soPhieu,
            vienChuyenDen: hospitalName ? { ten: hospitalName } : null,
          },
        ],
      });
      const verified = Boolean(postStatus.signed);

      return {
        ok: true,
        status,
        verified,
        data: {
          patientId,
          patientAddress,
          hasExistingReferral: true,
          chuyenVienId,
          soPhieu,
          hospitalName,
          pdfPath,
          signed: true,
          trangThai: postStatus.trangThai ?? 10,
          lichSuKyId: postStatus.lichSuKyId ?? trinhKyId,
          signerName: postStatus.signerName || kcvSigner.ten,
          signerId: postStatus.signerId ?? kcvSigner.id,
          assignedSigner: kcvSigner,
        },
        message: buildReferralSuccessMessage({
          createdNew,
          verified,
          soPhieu,
          kcvSigner,
        }),
      };
    }
  }

  return {
    ok: true,
    status,
    verified: false,
    data: {
      patientId,
      patientAddress,
      hasExistingReferral: true,
      chuyenVienId,
      soPhieu,
      hospitalName,
      pdfPath,
      signed: true,
      trangThai: 10,
      lichSuKyId: trinhKyId,
      signerName: kcvSigner.ten,
      signerId: kcvSigner.id,
      assignedSigner: kcvSigner,
    },
    message: buildReferralSuccessMessage({
      createdNew,
      verified: false,
      soPhieu,
      kcvSigner,
    }),
  };
}

/**
 * Fetches read-only patient address (`diaChi`), existing `nb-chuyen-vien` slip metadata,
 * and `P054` / `EMR_BA072` signing status without performing any server mutations.
 *
 * @param {string | number} nbDotDieuTriId
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   storage?: chrome.storage.StorageArea,
 *   timeoutMs?: number,
 *   nowMs?: number,
 *   clockSkewMs?: number
 * }} [deps]
 * @returns {Promise<object>}
 */
export async function getReferralStatus(nbDotDieuTriId, deps = {}) {
  const patientId = normalizePatientId(nbDotDieuTriId);
  if (!patientId) {
    return invalidPatientIdResult();
  }

  const {
    fetchImpl = globalThis.fetch,
    storage = chrome?.storage?.session,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    nowMs,
    clockSkewMs,
  } = deps;

  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs });
  if (!auth.ok) {
    return auth;
  }

  const context = await fetchReferralContext({
    fetchImpl,
    storage,
    bearerToken: auth.bearerToken,
    patientId,
    timeoutMs,
  });
  if (!context.ok) {
    return context.error;
  }

  return attachPatientName(
    {
      ok: true,
      data: {
        patientId,
        patientAddress: context.patientAddress,
        ...context.status,
      },
    },
    context.patientName
  );
}

async function executeCreateAndSignReferral(patientId, options, deps) {
  const {
    fetchImpl = globalThis.fetch,
    storage = chrome?.storage?.session,
    settingsStorage = chrome?.storage?.local,
    runtime = chrome?.runtime,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    nowMs,
    clockSkewMs,
    fetchLatestSurgeryImpl = fetchLatestSurgery,
  } = deps;

  const safeOptions = isPlainObject(options) ? options : {};

  // Step 1: Pre-flight auth & settings
  const auth = await readValidatedSigner(storage, { nowMs, clockSkewMs });
  if (!auth.ok) {
    return auth;
  }
  const { bearerToken } = auth;

  const baseSettings = isPlainObject(safeOptions.settings)
    ? sanitizeDischargeSettings(safeOptions.settings)
    : await loadDischargeSettings({ storage: settingsStorage, runtime });

  // Step 2: Pre-flight KCV (2202) signer permission check before ANY write
  const kcvRes = await requestHisApi({
    fetchImpl,
    storage,
    bearerToken,
    url: buildKcvCatalogUrl(),
    method: "GET",
    timeoutMs,
    errorLabel: "Lỗi kiểm tra danh sách bác sĩ có quyền ký chuyển tuyến (KCV)",
  });
  if (!kcvRes.ok) {
    return kcvRes;
  }

  const kcvLookup = resolveReferralSignerFromCatalog(kcvRes.data, baseSettings);
  if (!kcvLookup.ok) {
    return kcvLookup;
  }
  const kcvSigner = kcvLookup.signer;

  // Step 3: Existing referral & signing idempotency check
  const context = await fetchReferralContext({
    fetchImpl,
    storage,
    bearerToken,
    patientId,
    timeoutMs,
  });
  if (!context.ok) {
    return context.error;
  }

  const { noiTruData, patientAddress, phieuInJson, status: existingStatus } = context;

  if (existingStatus.hasExistingReferral && existingStatus.signed) {
    return attachPatientName(
      buildAlreadySignedResult({
        patientId,
        patientAddress,
        existingStatus,
        kcvSigner,
      }),
      context.patientName
    );
  }

  let chuyenVienId = existingStatus.chuyenVienId;
  let soPhieu = existingStatus.soPhieu;
  let hospitalName = existingStatus.hospitalName;
  let createdNew = false;

  if (!existingStatus.hasExistingReferral) {
    const createRes = await createReferralSlip({
      patientId,
      patientAddress,
      noiTruData,
      phieuInJson,
      safeOptions,
      baseSettings,
      fetchImpl,
      storage,
      bearerToken,
      timeoutMs,
      nowMs,
      fetchLatestSurgeryImpl,
    });
    if (!createRes.ok) {
      return createRes;
    }

    chuyenVienId = createRes.chuyenVienId;
    soPhieu = createRes.soPhieu;
    hospitalName = createRes.hospitalName;
    createdNew = true;
  }

  // Step 5 & 6: Print slip, assign KCV signature, and best-effort post-check
  const signResult = await signAndVerifyReferral({
    patientId,
    patientAddress,
    chuyenVienId,
    soPhieu,
    hospitalName,
    createdNew,
    kcvSigner,
    fetchImpl,
    storage,
    bearerToken,
    timeoutMs,
  });
  return attachPatientName(signResult, context.patientName);
}

/**
 * Executes the guarded 1-click referral creation and `KCV (2202)` signing workflow
 * with per-patient in-flight promise deduplication.
 *
 * @param {string | number} nbDotDieuTriId
 * @param {{ templateCase?: string, surgeryData?: object, settings?: object }} [options]
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   storage?: chrome.storage.StorageArea,
 *   settingsStorage?: chrome.storage.StorageArea,
 *   runtime?: typeof chrome.runtime,
 *   timeoutMs?: number,
 *   nowMs?: number,
 *   clockSkewMs?: number,
 *   inFlightMap?: Map<string, Promise<object>>,
 *   fetchLatestSurgeryImpl?: typeof fetchLatestSurgery
 * }} [deps]
 * @returns {Promise<object>}
 */
export function createAndSignReferral(nbDotDieuTriId, options = {}, deps = {}) {
  const patientId = normalizePatientId(nbDotDieuTriId);
  if (!patientId) {
    return Promise.resolve(invalidPatientIdResult());
  }

  const lockMap = deps.inFlightMap instanceof Map ? deps.inFlightMap : defaultInFlightMap;
  if (lockMap.has(patientId)) {
    return lockMap.get(patientId);
  }

  const executionPromise = (async () => {
    await Promise.resolve();
    try {
      return await executeCreateAndSignReferral(patientId, options, deps);
    } finally {
      if (lockMap.get(patientId) === executionPromise) {
        lockMap.delete(patientId);
      }
    }
  })();

  lockMap.set(patientId, executionPromise);
  return executionPromise;
}
