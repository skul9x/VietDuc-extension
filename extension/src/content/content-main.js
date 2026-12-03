import {
  CONFLICT_CHOICES,
  DEFAULT_DISCHARGE_SETTINGS,
  DISCHARGE_MODES,
  MESSAGE_TYPES,
} from "../shared/constants.js";
import {
  buildDischargePayload,
  normalizeDiagnosis,
  normalizeDischargeMode,
  normalizeTemplateCase,
} from "../shared/discharge-domain.js";
import { createDefaultPreopSessionState, sanitizePreopSessionState } from "../shared/preop-domain.js";
import { computeFourFormsDisplay } from "../shared/referral-domain.js";
import {
  isExtensionContextValid,
  loadDischargeSettings,
  observeDischargeSettings,
} from "../shared/discharge-settings.js";
import { resolveHisOriginContext } from "../shared/url-parser.js";
import { copyTextToClipboard } from "./clipboard.js";
import { createFloatingWidget, extractPatientAddressFromDocument } from "./floating-widget.js";
import { observeSpaRouteChanges } from "./spa-router.js";

const CONTEXT_INVALIDATED_MESSAGE =
  "Extension vừa được cập nhật. Vui lòng F5 tải lại trang HIS để tiếp tục.";

function isRuntimeInvalidated(runtime) {
  if (!runtime) {
    return false;
  }
  try {
    if (runtime === globalThis.chrome?.runtime || "id" in runtime) {
      return !isExtensionContextValid(runtime);
    }
    return false;
  } catch {
    return true;
  }
}

function formatAutofillResultSummary(result) {
  if (!result?.ok) {
    return {
      type: "error",
      message: result?.message || "Không thể tự động điền thông tin ra viện.",
      details: [],
    };
  }

  const skippedSuffix = result.skippedCount > 0 ? `, giữ nguyên ${result.skippedCount} ô đã có` : "";
  if (result.warningCount > 0) {
    return {
      type: "warning",
      message: `Đã điền ${result.filledCount} trường${skippedSuffix}. Có ${result.warningCount} lưu ý:`,
      details: (result.warnings ?? []).map((w) => w?.message || String(w?.label || "")),
    };
  }

  return {
    type: "success",
    message: `Đã điền thành công ${result.filledCount} trường${skippedSuffix}.`,
    details: [],
  };
}

function formatConsultationAutofillSummary(result) {
  if (!result?.ok) {
    return {
      type: result?.code === "CONSULTATION_NOT_OPEN" ? "warning" : "error",
      message: result?.message || "Không thể tự động điền Biên bản hội chẩn.",
      details: [],
    };
  }
  if (result.status === "cancelled") {
    return {
      type: "info",
      message: result.message || "Đã hủy tự động điền Biên bản hội chẩn.",
      details: [],
    };
  }

  const baseMessage = `Đã điền ${result.filledCount} trường Hội chẩn (Chưa lưu — vui lòng kiểm tra trước khi Lưu)`;
  if (result.warningCount > 0) {
    return {
      type: "warning",
      message: `${baseMessage}. Có ${result.warningCount} lưu ý:`,
      details: (result.warnings ?? []).map((w) => w?.message || String(w?.label || "")),
    };
  }

  return {
    type: "success",
    message: baseMessage,
    details: [],
  };
}

function formatCoverSheetOutcome(messageType, response, appendReconnectGuidance) {
  if (response?.ok) {
    const data = response.data ?? {};
    const mucB = data.mucB ?? null;
    const mucA = data.mucA ?? null;
    const hasMucB = Boolean(mucB?.exists);
    const p478Signed = Boolean(data.coverSheet?.signed ?? data.signed);
    const mucBSigned = Boolean(mucB?.signed);
    const allSigned = hasMucB
      ? Boolean(data.allSigned ?? (p478Signed && mucBSigned))
      : p478Signed;

    if (messageType === MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER) {
      const isAlreadySigned = response.status === "already_signed";
      const fallbackMsg = hasMucB
        ? isAlreadySigned
          ? "Tờ bìa bệnh án (P478) và Mục B (P116) đã được gán ký trước đó."
          : "Đã gán ký Tờ bìa bệnh án (P478) và Mục B (P116) thành công."
        : isAlreadySigned
          ? data.signerName
            ? `Tờ bìa bệnh án đã được gán ký trước đó (${data.signerName}).`
            : "Tờ bìa bệnh án đã được gán ký trước đó."
          : "Đã gán ký Tờ bìa bệnh án thành công.";

      return {
        checked: true,
        signed: allSigned,
        allSigned,
        partial: false,
        signerName: data.signerName ?? null,
        currentSigner: data.currentSigner ?? null,
        editorUrl: data.editorUrl ?? null,
        coverSheet: data.coverSheet ?? null,
        mucB,
        mucA,
        statusType: isAlreadySigned ? "info" : "success",
        statusMessage: response.message || fallbackMsg,
      };
    }

    let statusMessage;
    let statusType;
    if (hasMucB) {
      if (allSigned) {
        statusType = "success";
        statusMessage = data.signerName
          ? `Tờ bìa BA (P478) và Mục B (P116) đã được gán ký (${data.signerName}).`
          : "Tờ bìa BA (P478) và Mục B (P116) đã được gán ký.";
      } else if (p478Signed && !mucBSigned) {
        statusType = "warning";
        statusMessage = "Tờ bìa BA (P478) đã ký — Mục B (P116) chưa được gán ký.";
      } else if (!p478Signed && mucBSigned) {
        statusType = "warning";
        statusMessage = "Tờ bìa BA (P478) chưa gán ký — Mục B (P116) đã ký.";
      } else {
        statusType = "info";
        statusMessage = "Tờ bìa BA (P478) và Mục B (P116) chưa được gán ký.";
      }
    } else {
      statusType = p478Signed ? "success" : "info";
      statusMessage = p478Signed
        ? data.signerName
          ? `Tờ bìa bệnh án đã được gán ký (${data.signerName}).`
          : "Tờ bìa bệnh án đã được gán ký."
        : "Tờ bìa bệnh án (P478) chưa được gán ký.";
    }

    return {
      checked: true,
      signed: allSigned,
      allSigned,
      partial: false,
      signerName: data.signerName ?? null,
      currentSigner: data.currentSigner ?? null,
      editorUrl: data.editorUrl ?? null,
      coverSheet: data.coverSheet ?? null,
      mucB,
      mucA,
      statusType,
      statusMessage,
    };
  }

  if (response?.partial) {
    const data = response.data ?? {};
    return {
      checked: true,
      signed: false,
      allSigned: false,
      partial: true,
      signerName: data.coverSheet?.signerName ?? data.signerName ?? null,
      currentSigner: data.currentSigner ?? null,
      editorUrl: data.coverSheet?.editorUrl ?? data.editorUrl ?? null,
      coverSheet: data.coverSheet ?? null,
      mucB: data.mucB ?? null,
      mucA: data.mucA ?? null,
      statusType: "warning",
      statusMessage: appendReconnectGuidance(
        response?.message || "Tờ bìa BA (P478) đã xử lý, Mục B (P116) gặp lỗi.",
        response?.code
      ),
    };
  }

  return {
    statusType: "error",
    statusMessage: appendReconnectGuidance(
      response?.message || "Không thể xử lý Tờ bìa bệnh án.",
      response?.code
    ),
  };
}

function formatPreopActionOutcome(actionKey, response, appendReconnectGuidance) {
  const fallbackErrors = {
    care: "Không thể tạo Chăm sóc cấp 2.",
    enema: "Không thể đặt Thụt tháo.",
    medicine: "Không thể kê thuốc CBM CS.",
    meal: "Không thể đặt Suất ăn.",
  };
  if (!response?.ok) {
    return {
      type: "error",
      message: appendReconnectGuidance(
        response?.message || fallbackErrors[actionKey] || "Thao tác chuẩn bị mổ thất bại.",
        response?.code
      ),
      details: [],
    };
  }

  if (response.code === "DUPLICATE_ENEMA" || response.warning === true) {
    return {
      type: "warning",
      message:
        response.message ||
        "Đã có Thụt tháo trên tờ điều trị này — chuyển sang bước Thuốc cbm cs.",
      details: [],
    };
  }

  const warnings = Array.isArray(response.warnings) ? response.warnings.filter(Boolean) : [];
  if (warnings.length > 0) {
    return {
      type: "warning",
      message:
        response.message || "Đã kê thuốc còn tồn kho & ký P088 (có thuốc hết tồn kho):",
      details: warnings,
    };
  }

  if (actionKey === "care") {
    const idSuffix = response.data?.toDieuTriId ? ` (Tờ #${response.data.toDieuTriId})` : "";
    return {
      type: "success",
      message:
        response.message || `Đã tạo Chăm sóc cấp 2${idSuffix} — tiếp theo: Thụt tháo.`,
      details: [],
    };
  }
  if (actionKey === "enema") {
    return {
      type: "success",
      message:
        response.message || "Đã chỉ định Thụt tháo — tiếp theo: Thuốc cbm cs.",
      details: [],
    };
  }
  if (actionKey === "medicine") {
    return {
      type: "success",
      message:
        response.message || "Đã kê bộ thuốc CBM CS & ký Tờ điều trị (P088) thành công.",
      details: [],
    };
  }
  const dateSuffix = response.data?.dateKey ? ` (${response.data.dateKey})` : "";
  return {
    type: "success",
    message: response.message || `Đã đặt Suất ăn${dateSuffix} & ký P088 thành công.`,
    details: [],
  };
}

/**
 * Initializes the HIS Surgery Quick-View content UI, discharge & consultation autofill workflows,
 * live settings observer, and multi-origin SPA route watcher.
 *
 * @param {{
 *   doc?: Document,
 *   win?: Window,
 *   nav?: Navigator,
 *   runtime?: typeof chrome.runtime,
 *   storage?: chrome.storage.StorageArea,
 *   storageOnChanged?: chrome.storage.StorageChangedEvent,
 *   createWidget?: typeof createFloatingWidget,
 *   loadDischargeModules?: () => Promise<object>,
 *   loadConsultationModules?: () => Promise<object>,
 *   autofillDeps?: { sleep?: (ms: number) => Promise<void>, timeoutMs?: number, swapTimeoutMs?: number, pollIntervalMs?: number }
 * }} [deps]
 * @returns {() => void} Cleanup function
 */
export function initContentApp({
  doc = globalThis.document,
  win = globalThis.window,
  nav = globalThis.navigator,
  runtime = globalThis.chrome?.runtime,
  storage = globalThis.chrome?.storage?.local,
  storageOnChanged = globalThis.chrome?.storage?.onChanged,
  createWidget = createFloatingWidget,
  loadDischargeModules = null,
  loadConsultationModules = null,
  autofillDeps = {},
  nowDate = new Date(),
} = {}) {
  let currentRoute = {
    url: "",
    patientId: null,
    consultationId: null,
    routeType: null,
    webOrigin: null,
    apiOrigin: null,
  };
  let activePatientId = null;
  let activeConsultationId = null;
  let routeGeneration = 0;
  let fillSequence = 0;
  let coverSheetSequence = 0;
  let mucASequence = 0;
  let referralSequence = 0;
  let consultationStatusSequence = 0;
  let consultationFillSequence = 0;
  let consultationSignSequence = 0;
  let preopSequence = 0;
  let activeSurgeryData = null;
  let consultationStatus = null;
  let preopPipelineState = createDefaultPreopSessionState();
  let preopStateLoaded = false;
  let preopHydratePromise = null;
  let referralStateCache = {
    forms: null,
    hasExistingReferral: false,
    signed: false,
    soPhieu: null,
    hospitalName: null,
    signerName: null,
  };
  let activeTab = "discharge";
  let patientResolvePromise = null;
  let savedSettings = { ...DEFAULT_DISCHARGE_SETTINGS };
  let activeAbortController = null;
  let activeConflictModal = null;
  let widget = null;
  let domAddressAttemptedRouteKey = null;
  let dischargeModulesPromise = null;
  let consultationModulesPromise = null;

  function getDischargeModules() {
    if (!dischargeModulesPromise) {
      const loader =
        typeof loadDischargeModules === "function"
          ? () => Promise.resolve(loadDischargeModules())
          : async () => {
              const [engineMod, locatorMod, conflictMod] = await Promise.all([
                import("./discharge-autofill-engine.js"),
                import("./discharge-modal-locator.js"),
                import("./discharge-conflict-modal.js"),
              ]);
              return {
                AUTOFILL_MODES: engineMod.AUTOFILL_MODES,
                autofillDischargeModal: engineMod.autofillDischargeModal,
                inspectDischargeModalOccupancy: locatorMod.inspectDischargeModalOccupancy,
                showDischargeConflictModal: conflictMod.showDischargeConflictModal,
              };
            };
      dischargeModulesPromise = loader().catch((error) => {
        dischargeModulesPromise = null;
        throw error;
      });
    }
    return dischargeModulesPromise;
  }

  function getConsultationModules() {
    if (!consultationModulesPromise) {
      const loader =
        typeof loadConsultationModules === "function"
          ? () => Promise.resolve(loadConsultationModules())
          : async () => {
              const [engineMod, locatorMod, conflictMod] = await Promise.all([
                import("./consultation-autofill-engine.js"),
                import("./consultation-modal-locator.js"),
                import("./discharge-conflict-modal.js"),
              ]);
              return {
                autofillConsultationForm: engineMod.autofillConsultationForm,
                findConsultationContainer: locatorMod.findConsultationContainer,
                showDischargeConflictModal: conflictMod.showDischargeConflictModal,
              };
            };
      consultationModulesPromise = loader().catch((error) => {
        consultationModulesPromise = null;
        throw error;
      });
    }
    return consultationModulesPromise;
  }

  function appendReconnectGuidance(message, code) {
    let errorMessage = message || "Đã xảy ra lỗi khi kết nối HIS.";
    if (
      (code === "NO_TOKEN" || code === "UNAUTHORIZED") &&
      !errorMessage.includes("Vui lòng F5 tải lại trang HIS")
    ) {
      errorMessage = `${errorMessage} Vui lòng F5 tải lại trang HIS để lấy phiên đăng nhập mới.`;
    }
    return errorMessage;
  }

  function abortInFlightOperations() {
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }
    if (activeConflictModal) {
      activeConflictModal.close(CONFLICT_CHOICES.CANCEL);
      activeConflictModal = null;
    }
  }

  function syncWidgetAuthError(response) {
    if (!response || typeof response !== "object") {
      return;
    }
    if (response.code === "NO_TOKEN" || response.code === "UNAUTHORIZED") {
      widget?.setAuthError?.("Chưa có token — hãy F5 trang HIS");
      return;
    }
    if (response.ok === true) {
      widget?.setAuthError?.(null);
    }
  }

  async function sendRuntimeMessage(typeOrMessage, extra = {}) {
    if (isRuntimeInvalidated(runtime)) {
      return {
        ok: false,
        code: "CONTEXT_INVALIDATED",
        message: CONTEXT_INVALIDATED_MESSAGE,
      };
    }
    if (!runtime || typeof runtime.sendMessage !== "function") {
      return {
        ok: false,
        code: "NO_RUNTIME",
        message: "Không thể kết nối tới extension background.",
      };
    }

    const baseMessage =
      typeof typeOrMessage === "string"
        ? { type: typeOrMessage, ...extra }
        : { ...(typeOrMessage ?? {}) };
    if (currentRoute.webOrigin && !("hisOrigin" in baseMessage)) {
      baseMessage.hisOrigin = currentRoute.webOrigin;
    }

    const gen = routeGeneration;
    try {
      const response = await Promise.resolve(runtime.sendMessage(baseMessage));
      if (gen === routeGeneration) {
        syncWidgetAuthError(response);
      }
      return response;
    } catch (error) {
      const rawMessage = error?.message || "Lỗi giao tiếp với Service Worker.";
      if (/Extension context invalidated/i.test(rawMessage)) {
        return {
          ok: false,
          code: "CONTEXT_INVALIDATED",
          message: CONTEXT_INVALIDATED_MESSAGE,
        };
      }
      return {
        ok: false,
        code: "RUNTIME_ERROR",
        message: rawMessage,
      };
    }
  }

  async function ensureActivePatientResolved() {
    if (activePatientId) {
      return { ok: true, patientId: activePatientId };
    }
    if (!activeConsultationId) {
      return {
        ok: false,
        code: "NO_ACTIVE_PATIENT",
        message: "Không tìm thấy mã bệnh nhân đang mở trên HIS.",
      };
    }
    if (patientResolvePromise) {
      return patientResolvePromise;
    }

    const gen = routeGeneration;
    const targetConsultationId = activeConsultationId;

    patientResolvePromise = (async () => {
      try {
        const res = await sendRuntimeMessage(MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT, {
          consultationId: targetConsultationId,
        });
        if (gen !== routeGeneration) {
          return {
            ok: false,
            code: "ABORTED",
            message: "Đã hủy do chuyển trang.",
          };
        }
        if (res?.ok && res.data?.patientId) {
          const resolvedId = String(res.data.patientId);
          activePatientId = resolvedId;
          currentRoute = {
            ...currentRoute,
            patientId: resolvedId,
          };
          widget?.setPatientId?.(resolvedId);
          widget?.setRouteContext?.({
            ...currentRoute,
            patientId: resolvedId,
          });
          hydrateDomPatientAddress();
          if (activeTab === "consultation" && !preopStateLoaded) {
            void hydratePreopState({ patientIdOverride: resolvedId });
          }
          return { ok: true, patientId: resolvedId };
        }
        return {
          ok: false,
          code: res?.code || "RESOLVE_ERROR",
          message: appendReconnectGuidance(
            res?.message || "Không thể xác định mã bệnh nhân từ Biên bản hội chẩn.",
            res?.code
          ),
        };
      } finally {
        if (gen === routeGeneration) {
          patientResolvePromise = null;
        }
      }
    })();

    return patientResolvePromise;
  }

  function ensureWidget() {
    if (widget) {
      return widget;
    }
    widget = createWidget({
      doc,
      nowDate,
      initialTemplateCase: savedSettings.templateCase,
      initialDischargeMode: savedSettings.dischargeMode,
      onCopy: (text) => copyTextToClipboard(text, { doc, nav, win }),
      onAutofill: ({ patientId, surgeryData, templateCase, dischargeMode }) => {
        runAutofillFlow({
          patientId,
          surgeryData,
          templateCase,
          dischargeMode,
          fromPopup: false,
        });
      },
      onSignCoverSheet: (patientId) => {
        hydrateDomPatientAddress();
        runCoverSheetAction(
          patientId,
          MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER,
          "Đang gán ký Tờ bìa BA + Mục B..."
        );
      },
      onCheckCoverSheetStatus: (patientId) => {
        hydrateDomPatientAddress();
        runCoverSheetAction(
          patientId,
          MESSAGE_TYPES.GET_COVER_SHEET_STATUS,
          "Đang kiểm tra trạng thái Tờ bìa BA + Mục B..."
        );
      },
      onOpenCoverSheet: (url) => {
        if (url) {
          win?.open?.(url, "_blank", "noopener,noreferrer");
        }
      },
      onCheckMucAStatus: (patientId) => handleCheckMucAStatus(patientId),
      onSignDischargeFourForms: (patientId) => {
        hydrateDomPatientAddress();
        runReferralAction(
          patientId,
          MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS,
          "Đang gán kí 4 tờ ra viện (P036, P060, P1324, P025)..."
        );
      },
      onSignReferralFourForms: (patientId) => {
        hydrateDomPatientAddress();
        runReferralAction(
          patientId,
          MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS,
          "Đang gán kí 4 tờ chuyển tuyến (P036, P060, P1324, P054)..."
        );
      },
      onCreateAndSignReferral: (patientId) => {
        hydrateDomPatientAddress();
        runReferralAction(
          patientId,
          MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS,
          "Đang gán kí 4 tờ chuyển tuyến (P036, P060, P1324, P054)..."
        );
      },
      onCheckReferralStatus: (patientId) => {
        hydrateDomPatientAddress();
        const mode = normalizeDischargeMode(
          widget?.getDischargeMode?.() ?? savedSettings.dischargeMode
        );
        const busyMessage =
          mode === DISCHARGE_MODES.RA_VIEN
            ? "Đang kiểm tra trạng thái 4 tờ ra viện..."
            : "Đang kiểm tra trạng thái 4 tờ chuyển tuyến...";
        runReferralAction(patientId, MESSAGE_TYPES.GET_REFERRAL_STATUS, busyMessage);
      },
      onOpenWidget: async (tabName) => {
        if (tabName) {
          activeTab = tabName;
        }
        if (!activePatientId && !activeConsultationId) {
          return;
        }
        if (activeTab !== "consultation" && activePatientId) {
          return;
        }
        const resolved = await ensureActivePatientResolved();
        if (!resolved.ok) {
          if (activeTab === "consultation") {
            widget?.setConsultationExtractState?.({
              checked: true,
              loading: false,
              error: resolved.message,
            });
          }
          return;
        }
        if (activeTab === "consultation") {
          const tasks = [];
          if (!consultationStatus) {
            tasks.push(handleCheckConsultationStatus(resolved.patientId));
          }
          if (!preopStateLoaded) {
            tasks.push(hydratePreopState({ patientIdOverride: resolved.patientId }));
          }
          if (tasks.length > 0) {
            await Promise.allSettled(tasks);
          }
        }
      },
      onTabChange: async (tabName) => {
        activeTab = tabName || "discharge";
        if (!activePatientId && !activeConsultationId) {
          return;
        }
        if (activeTab !== "consultation" && activePatientId) {
          return;
        }
        const resolved = await ensureActivePatientResolved();
        if (!resolved.ok) {
          if (activeTab === "consultation") {
            widget?.setConsultationExtractState?.({
              checked: true,
              loading: false,
              error: resolved.message,
            });
          }
          return;
        }
        if (activeTab === "consultation") {
          const tasks = [];
          if (!consultationStatus) {
            tasks.push(handleCheckConsultationStatus(resolved.patientId));
          }
          if (!preopStateLoaded) {
            tasks.push(hydratePreopState({ patientIdOverride: resolved.patientId }));
          }
          if (tasks.length > 0) {
            await Promise.allSettled(tasks);
          }
        }
      },
      onCheckConsultationStatus: (patientId) => handleCheckConsultationStatus(patientId),
      onRunConsultationAutofill: () => handleRunConsultationAutofill({ fromPopup: false }),
      onSignConsultationExtract: (consultationId) =>
        handleSignConsultationExtract(consultationId),
      onCheckPreopState: (patientId) =>
        hydratePreopState({ force: true, patientIdOverride: patientId }),
      onRunPreopCare: ({ dateOffset, dateKey, templateCase } = {}) =>
        runPreopAction(
          "care",
          MESSAGE_TYPES.RUN_PREOP_CARE_LEVEL2,
          "Đang tạo Chăm sóc cấp 2...",
          { dateOffset, dateKey, templateCase }
        ),
      onRunPreopEnema: () =>
        runPreopAction("enema", MESSAGE_TYPES.RUN_PREOP_ENEMA, "Đang đặt Thụt tháo..."),
      onRunPreopMedicine: () =>
        runPreopAction(
          "medicine",
          MESSAGE_TYPES.RUN_PREOP_MEDICINE,
          "Đang kê thuốc CBM CS & ký P088..."
        ),
      onRunPreopMeal: ({ dateOffset, dateKey } = {}) =>
        runPreopAction(
          "meal",
          MESSAGE_TYPES.RUN_PREOP_MEAL,
          "Đang đặt Suất ăn & ký P088...",
          { dateOffset, dateKey }
        ),
    });
    return widget;
  }

  function hydrateDomPatientAddress() {
    if (!widget || widget.getPatientAddress()) {
      return;
    }
    const routeKey = `${currentRoute.url}::${activePatientId ?? ""}`;
    if (domAddressAttemptedRouteKey === routeKey) {
      return;
    }
    domAddressAttemptedRouteKey = routeKey;
    const domAddress = extractPatientAddressFromDocument(doc);
    if (domAddress) {
      widget.setPatientAddress(domAddress);
    }
  }

  async function runCoverSheetAction(patientId, messageType, busyStatusMessage) {
    if (!patientId || patientId !== activePatientId) {
      return;
    }
    if (isRuntimeInvalidated(runtime)) {
      widget.setCoverSheetState({
        statusType: "error",
        statusMessage: CONTEXT_INVALIDATED_MESSAGE,
      });
      if (messageType === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
        widget.setMucAState?.({
          checked: true,
          loading: false,
          error: CONTEXT_INVALIDATED_MESSAGE,
        });
      }
      return;
    }

    const reqSeq = ++coverSheetSequence;
    widget.setCoverSheetBusy(true);
    widget.setCoverSheetState({
      statusType: "info",
      statusMessage: busyStatusMessage,
    });

    try {
      const response = await sendRuntimeMessage({
        type: messageType,
        nbDotDieuTriId: patientId,
      });

      if (reqSeq !== coverSheetSequence || activePatientId !== patientId) {
        return;
      }

      const nextState = formatCoverSheetOutcome(
        messageType,
        response,
        appendReconnectGuidance
      );
      widget.setCoverSheetState(nextState);
      if (messageType === MESSAGE_TYPES.GET_COVER_SHEET_STATUS && !response?.ok && !response?.partial) {
        widget.setMucAState?.({
          checked: true,
          loading: false,
          error: nextState.statusMessage,
        });
      }
    } finally {
      if (reqSeq === coverSheetSequence && activePatientId === patientId) {
        widget.setCoverSheetBusy(false);
      }
    }
  }

  async function handleCheckMucAStatus(patientIdOverride) {
    if (isRuntimeInvalidated(runtime)) {
      widget?.setMucAState?.({
        checked: true,
        loading: false,
        error: CONTEXT_INVALIDATED_MESSAGE,
      });
      return {
        ok: false,
        code: "CONTEXT_INVALIDATED",
        message: CONTEXT_INVALIDATED_MESSAGE,
      };
    }

    const reqSeq = ++mucASequence;
    const gen = routeGeneration;
    widget?.setMucAState?.({
      loading: true,
      error: null,
    });

    try {
      const resolved = patientIdOverride
        ? { ok: true, patientId: String(patientIdOverride) }
        : await ensureActivePatientResolved();

      if (reqSeq !== mucASequence || gen !== routeGeneration) {
        return { ok: false, code: "ABORTED", message: "Đã hủy do chuyển trang." };
      }

      if (!resolved.ok) {
        widget?.setMucAState?.({
          checked: true,
          loading: false,
          error: resolved.message,
        });
        return resolved;
      }

      const targetPatientId = resolved.patientId;
      widget?.setMucAState?.({
        loading: true,
        error: null,
      });

      const response = await sendRuntimeMessage({
        type: MESSAGE_TYPES.GET_COVER_SHEET_STATUS,
        nbDotDieuTriId: targetPatientId,
      });

      if (reqSeq !== mucASequence || gen !== routeGeneration) {
        return { ok: false, code: "ABORTED", message: "Đã hủy do chuyển trang." };
      }

      if (response?.ok && response.data) {
        const nextState = formatCoverSheetOutcome(
          MESSAGE_TYPES.GET_COVER_SHEET_STATUS,
          response,
          appendReconnectGuidance
        );
        widget?.setCoverSheetState?.(nextState);
        widget?.setMucAState?.({
          checked: true,
          loading: false,
          error: null,
          mucA: response.data.mucA ?? null,
        });
        return response;
      }

      const errorMessage = appendReconnectGuidance(
        response?.message || "Không thể kiểm tra trạng thái Mục A [HC].",
        response?.code
      );
      widget?.setMucAState?.({
        checked: true,
        loading: false,
        error: errorMessage,
      });
      return {
        ok: false,
        code: response?.code || "MUC_A_STATUS_ERROR",
        message: errorMessage,
      };
    } catch (error) {
      if (reqSeq !== mucASequence || gen !== routeGeneration) {
        return { ok: false, code: "ABORTED", message: "Đã hủy do chuyển trang." };
      }
      const errorMessage = error?.message || "Không thể kiểm tra trạng thái Mục A [HC].";
      widget?.setMucAState?.({
        checked: true,
        loading: false,
        error: errorMessage,
      });
      return {
        ok: false,
        code: "MUC_A_STATUS_ERROR",
        message: errorMessage,
      };
    }
  }

  async function runReferralAction(patientId, messageType, busyStatusMessage) {
    if (!patientId || patientId !== activePatientId) {
      return;
    }
    if (isRuntimeInvalidated(runtime)) {
      widget.setReferralState({
        statusType: "error",
        statusMessage: CONTEXT_INVALIDATED_MESSAGE,
        statusDetails: null,
      });
      return;
    }

    const reqSeq = ++referralSequence;
    const isDischargeSign = messageType === MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS;
    const isReferralSign =
      messageType === MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS ||
      messageType === MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL;
    const activeMode = normalizeDischargeMode(
      widget?.getDischargeMode?.() ?? savedSettings.dischargeMode
    );

    widget.setReferralBusy(true);
    widget.setReferralState({
      failedForm: null,
      statusType: "info",
      statusMessage: busyStatusMessage,
      statusDetails: null,
    });

    try {
      const response = await sendRuntimeMessage({
        type: messageType,
        nbDotDieuTriId: patientId,
        ...(messageType === MESSAGE_TYPES.GET_REFERRAL_STATUS ? { mode: activeMode } : {}),
      });

      if (reqSeq !== referralSequence || activePatientId !== patientId) {
        return;
      }

      const currentMode = normalizeDischargeMode(
        widget?.getDischargeMode?.() ?? savedSettings.dischargeMode
      );

      const mergeReferralState = (data, failedFormValue) => {
        const incomingForms = data.forms ?? referralStateCache.forms ?? null;
        const mergedForms =
          isDischargeSign &&
          incomingForms &&
          !incomingForms.P054?.exists &&
          referralStateCache.forms?.P054?.exists
            ? { ...incomingForms, P054: referralStateCache.forms.P054 }
            : incomingForms;

        const preserveP054Meta =
          isDischargeSign && !data.hasExistingReferral && !incomingForms?.P054?.exists;

        const hasExisting = preserveP054Meta
          ? referralStateCache.hasExistingReferral
          : Boolean(data.hasExistingReferral || mergedForms?.P054?.exists || data.signed);
        const isSigned = preserveP054Meta
          ? referralStateCache.signed
          : Boolean(data.signed ?? mergedForms?.P054?.signed);
        const soPhieu = preserveP054Meta ? referralStateCache.soPhieu : (data.soPhieu ?? null);
        const hospitalName = preserveP054Meta
          ? referralStateCache.hospitalName
          : (data.hospitalName ?? null);
        const resolvedSigner = preserveP054Meta
          ? referralStateCache.signerName
          : (data.signerName ??
            mergedForms?.P054?.signerName ??
            data.assignedDirectorSigner?.ten ??
            data.assignedDirectorSigner?.display ??
            data.assignedSigner?.ten ??
            data.assignedSigner?.display ??
            null);

        const display = computeFourFormsDisplay({
          dischargeMode: currentMode,
          checked: true,
          forms: mergedForms,
          failedForm: failedFormValue,
        });

        referralStateCache = {
          forms: mergedForms,
          hasExistingReferral: hasExisting,
          signed: isSigned,
          soPhieu,
          hospitalName,
          signerName: resolvedSigner,
        };

        return {
          display,
          mergedForms,
          allFourSigned: display.allFourSigned,
          hasExisting,
          isSigned,
          soPhieu,
          hospitalName,
          resolvedSigner,
        };
      };

      if (response?.ok) {
        const data = response.data ?? {};
        if (data.patientAddress) {
          widget.setPatientAddress(data.patientAddress);
        }

        const merged = mergeReferralState(data, null);

        if (isDischargeSign || isReferralSign) {
          const isNoForms = response.status === "no_available_forms";
          const isAlreadySigned =
            response.status === "already_signed" || response.status === "already_signed_available";
          const fallbackSuccessMsg = isDischargeSign
            ? "Đã gán kí 4 tờ ra viện thành công."
            : "Đã gán kí 4 tờ chuyển tuyến thành công.";

          widget.setReferralState({
            checked: true,
            forms: merged.mergedForms,
            allFourSigned: merged.allFourSigned,
            signedFormsCount: data.signedFormsCount ?? 0,
            existingFormsCount: data.existingFormsCount ?? 0,
            failedForm: null,
            hasExistingReferral: merged.hasExisting,
            signed: merged.isSigned,
            soPhieu: merged.soPhieu,
            hospitalName: merged.hospitalName,
            signerName: merged.resolvedSigner,
            statusType: isNoForms ? "warning" : isAlreadySigned ? "info" : "success",
            statusMessage: response.message || fallbackSuccessMsg,
            statusDetails: null,
          });
          return;
        }

        let statusType;
        let statusMessage;
        if (currentMode === DISCHARGE_MODES.RA_VIEN) {
          if (merged.allFourSigned) {
            statusType = "success";
            statusMessage = "Đã gán ký đủ 4 tờ ra viện.";
          } else if (!merged.mergedForms?.P025?.exists) {
            statusType = "warning";
            statusMessage =
              "Chưa có Đơn thuốc (P025) — kiểm tra lại xem đã kê đơn chưa (vẫn bấm gán ký các tờ khác được).";
          } else {
            statusType = "info";
            statusMessage = `Đã kiểm tra 4 tờ ra viện (${merged.display.headerBadgeText}).`;
          }
        } else {
          const slipSuffix = merged.soPhieu ? ` (${merged.soPhieu})` : "";
          statusType = merged.allFourSigned ? "success" : merged.hasExisting ? "info" : "warning";
          statusMessage = merged.allFourSigned
            ? `Đã gán ký đủ 4 tờ chuyển tuyến${slipSuffix}${merged.resolvedSigner ? ` (${merged.resolvedSigner})` : ""}.`
            : merged.hasExisting
              ? `Đã kiểm tra 4 tờ chuyển tuyến (${merged.display.headerBadgeText}).`
              : "Chưa tạo Giấy chuyển tuyến (P054) trên HIS. Vui lòng tạo P054 trên HIS trước khi gán ký.";
        }

        widget.setReferralState({
          checked: true,
          forms: merged.mergedForms,
          allFourSigned: merged.allFourSigned,
          signedFormsCount: data.signedFormsCount ?? 0,
          existingFormsCount: data.existingFormsCount ?? 0,
          failedForm: null,
          hasExistingReferral: merged.hasExisting,
          signed: merged.isSigned,
          soPhieu: merged.soPhieu,
          hospitalName: merged.hospitalName,
          signerName: merged.resolvedSigner,
          statusType,
          statusMessage,
          statusDetails: null,
        });
        return;
      }

      const data = response?.data && typeof response.data === "object" ? response.data : null;
      const fallbackAddress = data?.patientAddress ?? response?.patientAddress;
      if (fallbackAddress) {
        widget.setPatientAddress(fallbackAddress);
      }

      let errorMessage = appendReconnectGuidance(
        response?.message ||
          (isDischargeSign
            ? "Không thể xử lý 4 tờ ra viện."
            : "Không thể xử lý 4 tờ chuyển tuyến."),
        response?.code
      );
      const failedForm = response?.failedForm ? String(response.failedForm) : null;
      if (failedForm && !errorMessage.includes(failedForm)) {
        errorMessage = `Lỗi tại ${failedForm}: ${errorMessage}`;
      }

      const completedForms = Array.isArray(response?.completedForms) ? response.completedForms : [];
      const details = [];
      if (completedForms.length > 0) {
        const summary = completedForms
          .map((item) => (item?.soPhieu ? `${item.formCode} (${item.soPhieu})` : item?.formCode))
          .filter(Boolean)
          .join(", ");
        if (summary && !errorMessage.includes(summary)) {
          details.push(`Đã gán ký trước khi dừng: ${summary}`);
        }
      }

      if (data) {
        const merged = mergeReferralState(data, failedForm);
        widget.setReferralState({
          checked: true,
          forms: merged.mergedForms,
          allFourSigned: merged.allFourSigned,
          signedFormsCount: data.signedFormsCount ?? 0,
          existingFormsCount: data.existingFormsCount ?? 0,
          failedForm,
          hasExistingReferral: merged.hasExisting,
          signed: merged.isSigned,
          soPhieu: merged.soPhieu,
          hospitalName: merged.hospitalName,
          signerName: merged.resolvedSigner,
          statusType: "error",
          statusMessage: errorMessage,
          statusDetails: details.length > 0 ? details : null,
        });
      } else {
        widget.setReferralState({
          ...(failedForm ? { checked: true, failedForm } : { failedForm: null }),
          statusType: "error",
          statusMessage: errorMessage,
          statusDetails: details.length > 0 ? details : null,
        });
      }
    } finally {
      if (reqSeq === referralSequence && activePatientId === patientId) {
        widget.setReferralBusy(false);
      }
    }
  }

  async function executeAutofillWithMode({
    patientId,
    surgeryData,
    templateCase,
    dischargeMode,
    mode,
    inspection,
    requestFillSeq,
    abortController,
    autofillDischargeModal,
  }) {
    if (
      requestFillSeq !== fillSequence ||
      activePatientId !== patientId ||
      abortController.signal.aborted
    ) {
      return {
        ok: false,
        code: "ABORTED",
        message: "Đã hủy tự động điền do chuyển trang.",
      };
    }

    widget?.setAutofillBusy(true);
    widget?.setAutofillStatus({
      type: "info",
      message: "Đang điền thông tin ra viện...",
    });

    try {
      const result = await autofillDischargeModal({
        surgeryData,
        settings: savedSettings,
        templateCase,
        dischargeMode,
        mode,
        inspection,
        doc,
        win,
        signal: abortController.signal,
        ...autofillDeps,
      });

      if (requestFillSeq !== fillSequence || activePatientId !== patientId) {
        return {
          ok: false,
          code: "ABORTED",
          message: "Đã hủy tự động điền do chuyển trang.",
        };
      }

      const summary = formatAutofillResultSummary(result);
      widget?.setAutofillStatus(summary);
      return {
        ...result,
        status: result.ok ? "completed" : "error",
        message: summary.message,
      };
    } catch (error) {
      const errorMessage = error?.message || "Lỗi khi tự động điền thông tin ra viện.";
      if (requestFillSeq === fillSequence && activePatientId === patientId) {
        widget?.setAutofillStatus({ type: "error", message: errorMessage });
      }
      return {
        ok: false,
        code: "AUTOFILL_ERROR",
        message: errorMessage,
      };
    } finally {
      if (requestFillSeq === fillSequence) {
        widget?.setAutofillBusy(false);
        if (activeAbortController === abortController) {
          activeAbortController = null;
        }
      }
    }
  }

  async function runAutofillFlow({
    patientId,
    surgeryData,
    templateCase,
    dischargeMode,
    fromPopup = false,
  } = {}) {
    if (isRuntimeInvalidated(runtime)) {
      widget?.setAutofillStatus({
        type: "error",
        message: CONTEXT_INVALIDATED_MESSAGE,
      });
      return {
        ok: false,
        code: "CONTEXT_INVALIDATED",
        message: CONTEXT_INVALIDATED_MESSAGE,
      };
    }

    const targetPatientId = patientId ? String(patientId) : activePatientId;
    if (!targetPatientId || targetPatientId !== activePatientId) {
      return {
        ok: false,
        code: "NO_ACTIVE_PATIENT",
        message: "Không tìm thấy mã bệnh nhân đang mở trên HIS.",
      };
    }

    const activeWidget = ensureWidget();
    abortInFlightOperations();
    const requestFillSeq = ++fillSequence;
    const abortController = new AbortController();
    activeAbortController = abortController;

    const resolvedCase = normalizeTemplateCase(templateCase ?? activeWidget.getTemplateCase());
    const resolvedDischargeMode = normalizeDischargeMode(dischargeMode ?? activeWidget.getDischargeMode());
    if (templateCase) {
      activeWidget.setTemplateCase(resolvedCase);
    }
    if (dischargeMode) {
      activeWidget.setDischargeMode(resolvedDischargeMode);
    }

    let effectiveSurgeryData =
      surgeryData ?? (normalizeDiagnosis(activeSurgeryData?.chanDoan) ? activeSurgeryData : null);
    if (!effectiveSurgeryData) {
      activeWidget.setAutofillBusy(true);
      activeWidget.setAutofillStatus({
        type: "info",
        message: "Đang tải dữ liệu phẫu thuật để điền...",
      });

      let fetchRes;
      try {
        fetchRes = await sendRuntimeMessage({
          type: MESSAGE_TYPES.GET_LATEST_SURGERY,
          nbDotDieuTriId: targetPatientId,
        });
      } finally {
        if (requestFillSeq === fillSequence && activePatientId === targetPatientId) {
          activeWidget.setAutofillBusy(false);
        }
      }

      if (
        requestFillSeq !== fillSequence ||
        activePatientId !== targetPatientId ||
        abortController.signal.aborted
      ) {
        return { ok: false, code: "ABORTED", message: "Đã hủy thao tác." };
      }
      if (!fetchRes?.ok || !fetchRes.data) {
        activeSurgeryData = null;
        const msg = appendReconnectGuidance(
          fetchRes?.message || "Không thể tải phiếu phẫu thuật.",
          fetchRes?.code
        );
        activeWidget.setAutofillStatus({
          type: "error",
          message: msg,
        });
        return {
          ok: false,
          code: fetchRes?.code || "FETCH_ERROR",
          message: msg,
        };
      }
      effectiveSurgeryData = fetchRes.data;
      activeSurgeryData = normalizeDiagnosis(effectiveSurgeryData?.chanDoan)
        ? effectiveSurgeryData
        : null;
      activeWidget.setTemplateCase(resolvedCase);
      activeWidget.setDischargeMode(resolvedDischargeMode);
    }

    const payloadCheck = buildDischargePayload(effectiveSurgeryData, {
      settings: savedSettings,
      templateCase: resolvedCase,
      dischargeMode: resolvedDischargeMode,
    });
    if (!payloadCheck.ok) {
      activeWidget.setAutofillStatus({
        type: "error",
        message: payloadCheck.message,
      });
      return {
        ok: false,
        code: payloadCheck.code,
        message: payloadCheck.message,
      };
    }

    let dischargeModules;
    try {
      dischargeModules = await getDischargeModules();
    } catch (error) {
      const errorMessage = error?.message || "Không thể tải module điền thông tin ra viện.";
      if (requestFillSeq === fillSequence && activePatientId === targetPatientId) {
        activeWidget.setAutofillStatus({ type: "error", message: errorMessage });
      }
      return { ok: false, code: "MODULE_LOAD_ERROR", message: errorMessage };
    }

    if (
      requestFillSeq !== fillSequence ||
      activePatientId !== targetPatientId ||
      abortController.signal.aborted
    ) {
      return { ok: false, code: "ABORTED", message: "Đã hủy thao tác." };
    }

    const {
      AUTOFILL_MODES,
      autofillDischargeModal,
      inspectDischargeModalOccupancy,
      showDischargeConflictModal,
    } = dischargeModules;

    const inspection = await inspectDischargeModalOccupancy({
      doc,
      win,
      expandCollapsedSections: true,
      signal: abortController.signal,
      ...autofillDeps,
    });

    if (
      requestFillSeq !== fillSequence ||
      activePatientId !== targetPatientId ||
      abortController.signal.aborted
    ) {
      return { ok: false, code: "ABORTED", message: "Đã hủy thao tác." };
    }

    if (!inspection.ok) {
      activeWidget.setAutofillStatus({
        type: "warning",
        message: inspection.message,
      });
      return {
        ok: false,
        code: inspection.code,
        message: inspection.message,
      };
    }

    if (inspection.hasOccupiedFields) {
      const modalHandle = showDischargeConflictModal({
        doc,
        win,
        occupiedFields: inspection.occupiedFields,
      });
      activeConflictModal = modalHandle;

      const handleChoice = async (choice) => {
        if (activeConflictModal === modalHandle) {
          activeConflictModal = null;
        }
        if (
          choice === CONFLICT_CHOICES.CANCEL ||
          requestFillSeq !== fillSequence ||
          activePatientId !== targetPatientId ||
          abortController.signal.aborted
        ) {
          if (requestFillSeq === fillSequence && activePatientId === targetPatientId) {
            activeWidget.setAutofillStatus({
              type: "info",
              message: "Đã hủy tự động điền.",
            });
          }
          return {
            ok: true,
            status: "cancelled",
            message: "Đã hủy tự động điền.",
          };
        }

        const mode =
          choice === CONFLICT_CHOICES.FILL_EMPTY_ONLY
            ? AUTOFILL_MODES.FILL_EMPTY_ONLY
            : AUTOFILL_MODES.OVERWRITE_ALL;

        return executeAutofillWithMode({
          patientId: targetPatientId,
          surgeryData: effectiveSurgeryData,
          templateCase: resolvedCase,
          dischargeMode: resolvedDischargeMode,
          mode,
          inspection,
          requestFillSeq,
          abortController,
          autofillDischargeModal,
        });
      };

      if (fromPopup) {
        modalHandle.promise.then(handleChoice).catch(() => {});
        return {
          ok: true,
          status: "awaiting_confirmation",
          occupiedCount: inspection.occupiedFields.length,
          message: `Phát hiện ${inspection.occupiedFields.length} ô đã có dữ liệu. Vui lòng chọn trên hộp thoại tại trang HIS.`,
        };
      }

      const choice = await modalHandle.promise;
      return handleChoice(choice);
    }

    return executeAutofillWithMode({
      patientId: targetPatientId,
      surgeryData: effectiveSurgeryData,
      templateCase: resolvedCase,
      dischargeMode: resolvedDischargeMode,
      mode: AUTOFILL_MODES.OVERWRITE_ALL,
      inspection,
      requestFillSeq,
      abortController,
      autofillDischargeModal,
    });
  }

  async function handleCheckConsultationStatus(patientIdOverride) {
    if (isRuntimeInvalidated(runtime)) {
      widget.setConsultationExtractState?.({
        checked: true,
        loading: false,
        error: CONTEXT_INVALIDATED_MESSAGE,
      });
      return {
        ok: false,
        code: "CONTEXT_INVALIDATED",
        message: CONTEXT_INVALIDATED_MESSAGE,
      };
    }

    const resolved = patientIdOverride
      ? { ok: true, patientId: String(patientIdOverride) }
      : await ensureActivePatientResolved();

    if (!resolved.ok) {
      widget.setConsultationExtractState?.({
        checked: true,
        loading: false,
        error: resolved.message,
      });
      return resolved;
    }

    const targetPatientId = resolved.patientId;
    const reqSeq = ++consultationStatusSequence;
    const gen = routeGeneration;

    widget.setConsultationExtractBusy?.(true);
    widget.setConsultationExtractState?.({
      checked: false,
      loading: true,
      error: null,
    });

    try {
      const response = await sendRuntimeMessage(MESSAGE_TYPES.GET_CONSULTATION_STATUS, {
        nbDotDieuTriId: targetPatientId,
        ...(activeConsultationId ? { consultationId: activeConsultationId } : {}),
      });

      if (reqSeq !== consultationStatusSequence || gen !== routeGeneration) {
        return { ok: false, code: "ABORTED", message: "Đã hủy do chuyển trang." };
      }

      if (response?.ok && response.data) {
        consultationStatus = response.data;
        widget.setConsultationExtractState?.({
          checked: true,
          loading: false,
          error: null,
          ...response.data,
        });
        return response;
      }

      const errorMessage = appendReconnectGuidance(
        response?.message || "Không thể kiểm tra trạng thái Biên bản hội chẩn.",
        response?.code
      );
      widget.setConsultationExtractState?.({
        checked: true,
        loading: false,
        error: errorMessage,
      });
      return {
        ok: false,
        code: response?.code || "CONSULTATION_STATUS_ERROR",
        message: errorMessage,
      };
    } finally {
      if (reqSeq === consultationStatusSequence && gen === routeGeneration) {
        widget.setConsultationExtractBusy?.(false);
      }
    }
  }

  async function handleRunConsultationAutofill({ fromPopup = false } = {}) {
    if (isRuntimeInvalidated(runtime)) {
      widget?.setConsultationAutofillStatus?.({
        type: "error",
        message: CONTEXT_INVALIDATED_MESSAGE,
      });
      return {
        ok: false,
        code: "CONTEXT_INVALIDATED",
        message: CONTEXT_INVALIDATED_MESSAGE,
      };
    }

    const resolved = await ensureActivePatientResolved();
    if (!resolved.ok) {
      widget?.setConsultationAutofillStatus?.({
        type: "error",
        message: resolved.message,
      });
      return resolved;
    }

    const targetPatientId = resolved.patientId;
    const genBeforeImport = routeGeneration;
    let consultationModules;
    try {
      consultationModules = await getConsultationModules();
    } catch (error) {
      const errorMessage = error?.message || "Không thể tải module điền Biên bản hội chẩn.";
      widget?.setConsultationAutofillStatus?.({ type: "error", message: errorMessage });
      return { ok: false, code: "MODULE_LOAD_ERROR", message: errorMessage };
    }
    if (genBeforeImport !== routeGeneration) {
      return { ok: false, code: "ABORTED", message: "Đã hủy tự động điền Hội chẩn." };
    }

    const {
      autofillConsultationForm,
      findConsultationContainer,
      showDischargeConflictModal,
    } = consultationModules;

    const containerFound = findConsultationContainer({ doc, win });
    if (!containerFound?.container) {
      const guidance =
        "Vui lòng mở màn hình Thêm mới / Chi tiết Biên bản hội chẩn trên HIS";
      widget?.setConsultationAutofillStatus?.({
        type: "warning",
        message: guidance,
      });
      return {
        ok: false,
        code: "CONSULTATION_NOT_OPEN",
        message: guidance,
      };
    }

    abortInFlightOperations();
    const reqSeq = ++consultationFillSequence;
    const gen = routeGeneration;
    const abortController = new AbortController();
    activeAbortController = abortController;

    widget?.setConsultationBusy?.(true);
    widget?.setConsultationAutofillStatus?.({
      type: "info",
      message: "Đang tải ngữ cảnh và tự động điền Biên bản hội chẩn...",
    });

    try {
      const contextRes = await sendRuntimeMessage(MESSAGE_TYPES.GET_CONSULTATION_CONTEXT, {
        nbDotDieuTriId: targetPatientId,
        ...(activeConsultationId ? { consultationId: activeConsultationId } : {}),
        settings: savedSettings,
      });

      if (
        reqSeq !== consultationFillSequence ||
        gen !== routeGeneration ||
        abortController.signal.aborted
      ) {
        return { ok: false, code: "ABORTED", message: "Đã hủy tự động điền Hội chẩn." };
      }

      if (!contextRes?.ok || !contextRes.data) {
        const errorMessage = appendReconnectGuidance(
          contextRes?.message || "Không thể tải dữ liệu Hội chẩn từ HIS.",
          contextRes?.code
        );
        widget.setConsultationAutofillStatus?.({
          type: "error",
          message: errorMessage,
        });
        return {
          ok: false,
          code: contextRes?.code || "CONTEXT_ERROR",
          message: errorMessage,
        };
      }

      const resolveConflictMode = async (inspection) => {
        const modalHandle = showDischargeConflictModal({
          doc,
          win,
          occupiedFields: inspection.occupiedFields,
          title: "Biên bản hội chẩn đã có dữ liệu",
          subtitle: `Có ${inspection.occupiedFields.length} ô trong Biên bản hội chẩn đã có nội dung sẵn. Vui lòng chọn cách điền:`,
        });
        activeConflictModal = modalHandle;
        try {
          return await modalHandle.promise;
        } finally {
          if (activeConflictModal === modalHandle) {
            activeConflictModal = null;
          }
        }
      };

      const result = await autofillConsultationForm({
        payload: contextRes.data,
        settings: savedSettings,
        resolveConflictMode,
        doc,
        win,
        signal: abortController.signal,
        ...autofillDeps,
      });

      if (reqSeq !== consultationFillSequence || gen !== routeGeneration) {
        return { ok: false, code: "ABORTED", message: "Đã hủy tự động điền Hội chẩn." };
      }

      const summary = formatConsultationAutofillSummary(result);
      widget.setConsultationAutofillStatus?.(summary);
      return {
        ...result,
        fromPopup,
        message: summary.message,
      };
    } catch (error) {
      const errorMessage = error?.message || "Lỗi khi tự động điền Biên bản hội chẩn.";
      if (reqSeq === consultationFillSequence && gen === routeGeneration) {
        widget.setConsultationAutofillStatus?.({
          type: "error",
          message: errorMessage,
        });
      }
      return {
        ok: false,
        code: "CONSULTATION_AUTOFILL_ERROR",
        message: errorMessage,
      };
    } finally {
      if (reqSeq === consultationFillSequence && gen === routeGeneration) {
        widget.setConsultationBusy?.(false);
        if (activeAbortController === abortController) {
          activeAbortController = null;
        }
      }
    }
  }

  async function handleSignConsultationExtract(consultationIdOverride) {
    if (isRuntimeInvalidated(runtime)) {
      widget?.setConsultationExtractState?.({
        statusType: "error",
        statusMessage: CONTEXT_INVALIDATED_MESSAGE,
      });
      return {
        ok: false,
        code: "CONTEXT_INVALIDATED",
        message: CONTEXT_INVALIDATED_MESSAGE,
      };
    }

    const resolved = await ensureActivePatientResolved();
    if (!resolved.ok) {
      widget?.setConsultationExtractState?.({
        statusType: "error",
        statusMessage: resolved.message,
      });
      return resolved;
    }

    const targetPatientId = resolved.patientId;
    const targetConsultationId =
      consultationIdOverride ??
      consultationStatus?.targetConsultation?.id ??
      activeConsultationId ??
      null;

    const reqSeq = ++consultationSignSequence;
    const gen = routeGeneration;

    widget?.setConsultationExtractBusy?.(true);
    widget?.setConsultationExtractState?.({
      statusType: "info",
      statusMessage: "Đang gán ký Trích biên bản hội chẩn (P205)...",
    });

    try {
      const response = await sendRuntimeMessage(MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT, {
        nbDotDieuTriId: targetPatientId,
        ...(targetConsultationId ? { consultationId: String(targetConsultationId) } : {}),
      });

      if (reqSeq !== consultationSignSequence || gen !== routeGeneration) {
        return { ok: false, code: "ABORTED", message: "Đã hủy do chuyển trang." };
      }

      if (response?.ok) {
        const signedId = response.data?.consultationId ?? targetConsultationId ?? null;
        const isSingleConsultation = consultationStatus?.totalConsultationsCount === 1;
        const allConsultationsCheckedAndNowSigned =
          Boolean(consultationStatus) &&
          typeof consultationStatus.totalConsultationsCount === "number" &&
          Array.isArray(consultationStatus.consultations) &&
          consultationStatus.consultations.length >= consultationStatus.totalConsultationsCount &&
          consultationStatus.consultations.every(
            (item) =>
              (signedId != null && String(item?.id) === String(signedId)) ||
              !item?.exists ||
              item?.signed
          );
        const canSkipRescan =
          Boolean(response.data?.signed) &&
          (isSingleConsultation || allConsultationsCheckedAndNowSigned);

        if (canSkipRescan) {
          const nextLatest = {
            ...(consultationStatus?.latestConsultation ?? {}),
            ...(signedId != null &&
            String(consultationStatus?.latestConsultation?.id ?? signedId) === String(signedId)
              ? {
                  signed: true,
                  trangThai: response.data.trangThai ?? 10,
                  lichSuKyId: response.data.lichSuKyId ?? null,
                  signerName:
                    response.data.signerName ??
                    consultationStatus?.latestConsultation?.signerName ??
                    null,
                  signerId: response.data.signerId ?? null,
                }
              : {}),
          };
          consultationStatus = {
            ...(consultationStatus ?? {}),
            hasConsultations: true,
            hasUnsignedExtract: false,
            allSigned: true,
            targetConsultation: null,
            latestConsultation: nextLatest,
            currentSigner:
              response.data.currentSigner ?? consultationStatus?.currentSigner ?? null,
          };
          widget?.setConsultationExtractState?.({
            checked: true,
            loading: false,
            error: null,
            hasConsultations: true,
            hasUnsignedExtract: false,
            allSigned: true,
            targetConsultation: null,
            latestConsultation: nextLatest,
            signerName: nextLatest.signerName ?? response.data.signerName ?? null,
            statusType: response.status === "already_signed" ? "info" : "success",
            statusMessage:
              response.message || "Đã gán ký Trích biên bản hội chẩn (P205) thành công.",
          });
          return response;
        }

        await handleCheckConsultationStatus(targetPatientId);
        if (reqSeq !== consultationSignSequence || gen !== routeGeneration) {
          return response;
        }
        widget?.setConsultationExtractState?.({
          statusType: response.status === "already_signed" ? "info" : "success",
          statusMessage:
            response.message || "Đã gán ký Trích biên bản hội chẩn (P205) thành công.",
        });
        return response;
      }

      if (response?.code === "NO_CONSULTATION_FOUND") {
        const warnMessage =
          response?.message || "Bệnh nhân chưa có Biên bản hội chẩn để gán ký (P205).";
        consultationStatus = {
          ...(consultationStatus ?? {}),
          hasConsultations: false,
          hasUnsignedExtract: false,
          allSigned: false,
          targetConsultation: null,
        };
        widget?.setConsultationExtractState?.({
          checked: true,
          loading: false,
          busy: false,
          hasConsultations: false,
          hasUnsignedExtract: false,
          allSigned: false,
          targetConsultation: null,
          statusType: "warning",
          statusMessage: warnMessage,
        });
        return {
          ok: false,
          code: "NO_CONSULTATION_FOUND",
          message: warnMessage,
        };
      }

      const errorMessage = appendReconnectGuidance(
        response?.message || "Không thể gán ký Trích biên bản hội chẩn.",
        response?.code
      );
      widget?.setConsultationExtractState?.({
        statusType: "error",
        statusMessage: errorMessage,
      });
      return {
        ok: false,
        code: response?.code || "SIGN_EXTRACT_ERROR",
        message: errorMessage,
      };
    } finally {
      if (reqSeq === consultationSignSequence && gen === routeGeneration) {
        widget?.setConsultationExtractBusy?.(false);
      }
    }
  }

  async function hydratePreopState({ force = false, patientIdOverride = null } = {}) {
    if (isRuntimeInvalidated(runtime)) {
      if (force) {
        widget?.setPreopStatus?.({
          type: "error",
          message: CONTEXT_INVALIDATED_MESSAGE,
        });
      }
      return {
        ok: false,
        code: "CONTEXT_INVALIDATED",
        message: CONTEXT_INVALIDATED_MESSAGE,
      };
    }

    if (!force && preopStateLoaded && activePatientId) {
      return { ok: true, pipelineState: preopPipelineState };
    }
    if (!force && preopHydratePromise) {
      return preopHydratePromise;
    }

    const gen = routeGeneration;
    const task = (async () => {
      const resolved = patientIdOverride
        ? { ok: true, patientId: String(patientIdOverride) }
        : await ensureActivePatientResolved();

      if (gen !== routeGeneration) {
        return { ok: false, code: "ABORTED", message: "Đã hủy do chuyển trang." };
      }
      if (!resolved.ok) {
        if (force) {
          widget?.setPreopStatus?.({
            type: "error",
            message: resolved.message,
          });
        }
        return resolved;
      }

      const reqSeq = ++preopSequence;
      try {
        const response = await sendRuntimeMessage(MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE, {
          nbDotDieuTriId: resolved.patientId,
        });
        if (reqSeq !== preopSequence || gen !== routeGeneration) {
          return { ok: false, code: "ABORTED", message: "Đã hủy do chuyển trang." };
        }
        if (response?.pipelineState) {
          preopPipelineState = sanitizePreopSessionState(response.pipelineState);
          if (response?.ok) {
            preopStateLoaded = true;
          }
          widget?.setPreopState?.(preopPipelineState);
        }
        if (!response?.ok && force && response?.message) {
          widget?.setPreopStatus?.({
            type: "error",
            message: appendReconnectGuidance(response.message, response.code),
          });
        }
        return response;
      } finally {
        if (preopHydratePromise === task) {
          preopHydratePromise = null;
        }
      }
    })();

    if (!force) {
      preopHydratePromise = task;
    }
    return task;
  }

  async function runPreopAction(actionKey, messageType, busyLabel, payloadExtra = {}) {
    if (isRuntimeInvalidated(runtime)) {
      widget?.setPreopStatus?.({
        type: "error",
        message: CONTEXT_INVALIDATED_MESSAGE,
      });
      return {
        ok: false,
        code: "CONTEXT_INVALIDATED",
        message: CONTEXT_INVALIDATED_MESSAGE,
      };
    }

    const resolved = await ensureActivePatientResolved();
    if (!resolved.ok) {
      widget?.setPreopStatus?.({
        type: "error",
        message: resolved.message,
      });
      return resolved;
    }

    const reqSeq = ++preopSequence;
    const gen = routeGeneration;
    widget?.setPreopBusy?.(true, actionKey);
    widget?.setPreopStatus?.({
      type: "info",
      message: busyLabel,
    });

    try {
      const response = await sendRuntimeMessage(messageType, {
        nbDotDieuTriId: resolved.patientId,
        ...payloadExtra,
      });
      if (reqSeq !== preopSequence || gen !== routeGeneration) {
        return { ok: false, code: "ABORTED", message: "Đã hủy do chuyển trang." };
      }
      if (response?.pipelineState) {
        preopPipelineState = sanitizePreopSessionState(response.pipelineState);
        preopStateLoaded = true;
        widget?.setPreopState?.(preopPipelineState);
      }
      widget?.setPreopStatus?.(
        formatPreopActionOutcome(actionKey, response, appendReconnectGuidance)
      );
      return response;
    } finally {
      if (reqSeq === preopSequence && gen === routeGeneration) {
        widget?.setPreopBusy?.(false, null);
      }
    }
  }

  // Hydrate settings and subscribe to live updates from Popup Settings via chrome.storage.local.
  if (!isRuntimeInvalidated(runtime)) {
    loadDischargeSettings({ storage, runtime })
      .then((loaded) => {
        savedSettings = loaded;
        widget?.setDefaultTemplateCase?.(loaded.templateCase);
        widget?.setDefaultPreopTemplateCase?.(loaded.templateCase, {
          preserveUserSelection: true,
        });
        (widget?.setDefaultDischargeMode ?? widget?.setDischargeMode)?.(loaded.dischargeMode, {
          preserveUserSelection: true,
        });
      })
      .catch(() => {});
  }

  const stopObservingSettings = observeDischargeSettings(
    (nextSettings) => {
      savedSettings = nextSettings;
      widget?.setDefaultTemplateCase?.(nextSettings.templateCase);
      widget?.setDefaultPreopTemplateCase?.(nextSettings.templateCase, {
        preserveUserSelection: true,
      });
      (widget?.setDefaultDischargeMode ?? widget?.setDischargeMode)?.(
        nextSettings.dischargeMode,
        { preserveUserSelection: false }
      );
    },
    { storageOnChanged, runtime }
  );

  // Listen for commands from Toolbar Popup for the active HIS tab.
  let messageListener = null;
  if (runtime?.onMessage && typeof runtime.onMessage.addListener === "function") {
    messageListener = (message, _sender, sendResponse) => {
      if (!message) {
        return false;
      }
      if (message.type === MESSAGE_TYPES.AUTOFILL_DISCHARGE) {
        runAutofillFlow({
          patientId: message.nbDotDieuTriId ?? activePatientId,
          surgeryData: message.surgeryData ?? null,
          templateCase: message.templateCase,
          dischargeMode: message.dischargeMode,
          fromPopup: true,
        })
          .then((result) => sendResponse(result))
          .catch((error) =>
            sendResponse({
              ok: false,
              code: "INTERNAL_ERROR",
              message: error?.message || "Lỗi không xác định khi điền thông tin ra viện.",
            })
          );
        return true;
      }

      if (message.type === MESSAGE_TYPES.RUN_CONSULTATION_AUTOFILL_FROM_POPUP) {
        handleRunConsultationAutofill({ fromPopup: true })
          .then((result) => sendResponse(result))
          .catch((error) =>
            sendResponse({
              ok: false,
              code: "INTERNAL_ERROR",
              message: error?.message || "Lỗi không xác định khi điền Biên bản hội chẩn.",
            })
          );
        return true;
      }

      if (message.type === MESSAGE_TYPES.PREOP_PIPELINE_UPDATED) {
        const currentApiOrigin =
          currentRoute.apiOrigin ||
          resolveHisOriginContext(currentRoute.webOrigin)?.apiOrigin ||
          null;
        if (
          activePatientId &&
          currentApiOrigin &&
          message.apiOrigin === currentApiOrigin &&
          String(message.patientId ?? "") === String(activePatientId) &&
          message.pipelineState
        ) {
          preopPipelineState = sanitizePreopSessionState(message.pipelineState);
          preopStateLoaded = true;
          widget?.setPreopState?.(preopPipelineState);
        }
        return false;
      }

      return false;
    };
    try {
      runtime.onMessage.addListener(messageListener);
    } catch {
      messageListener = null;
    }
  }

  const stopObserving = observeSpaRouteChanges(
    (route) => {
      const nextPatientId = route?.patientId ?? null;
      const nextConsultationId = route?.consultationId ?? null;
      const nextRouteType = route?.routeType ?? null;
      const nextWebOrigin = route?.webOrigin ?? null;

      const routeChanged =
        nextPatientId !== currentRoute.patientId ||
        nextConsultationId !== currentRoute.consultationId ||
        nextRouteType !== currentRoute.routeType ||
        nextWebOrigin !== currentRoute.webOrigin;

      if (routeChanged) {
        routeGeneration += 1;
        fillSequence += 1;
        coverSheetSequence += 1;
        mucASequence += 1;
        referralSequence += 1;
        consultationStatusSequence += 1;
        consultationFillSequence += 1;
        consultationSignSequence += 1;
        preopSequence += 1;
        activeSurgeryData = null;
        consultationStatus = null;
        preopPipelineState = createDefaultPreopSessionState();
        preopStateLoaded = false;
        preopHydratePromise = null;
        referralStateCache = {
          forms: null,
          hasExistingReferral: false,
          signed: false,
          soPhieu: null,
          hospitalName: null,
          signerName: null,
        };
        patientResolvePromise = null;
        domAddressAttemptedRouteKey = null;
        abortInFlightOperations();
      }

      currentRoute = {
        url: route?.url ?? "",
        patientId: nextPatientId,
        consultationId: nextConsultationId,
        routeType: nextRouteType,
        webOrigin: nextWebOrigin,
        apiOrigin: route?.apiOrigin ?? null,
      };
      activePatientId = nextPatientId;
      activeConsultationId = nextConsultationId;

      if (activePatientId) {
        const activeWidget = ensureWidget();
        activeWidget.setPatientId(activePatientId);
        activeWidget.setRouteContext?.({ ...currentRoute });
        hydrateDomPatientAddress();
      } else if (activeConsultationId) {
        // Zero-mount-traffic invariant: keep widget launcher ready without fetching until expanded.
        const activeWidget = ensureWidget();
        if (typeof activeWidget.setRouteContext === "function") {
          activeWidget.setRouteContext({ ...currentRoute });
        } else if (activeWidget.host) {
          activeWidget.host.hidden = false;
        }
      } else {
        widget?.setRouteContext?.({ ...currentRoute });
        widget?.hide?.();
      }
    },
    { win, doc }
  );

  return () => {
    abortInFlightOperations();
    stopObserving();
    stopObservingSettings();
    if (messageListener && runtime?.onMessage?.removeListener) {
      try {
        runtime.onMessage.removeListener(messageListener);
      } catch {
        // Ignore cleanup errors on invalidated runtime.
      }
    }
    widget?.destroy?.();
    widget = null;
  };
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  initContentApp();
}
