import {
  CONFLICT_CHOICES,
  DEFAULT_DISCHARGE_SETTINGS,
  MESSAGE_TYPES,
} from "../shared/constants.js";
import { parseHisRoute, resolveHisOriginContext } from "../shared/url-parser.js";

const CONTEXT_INVALIDATED_MESSAGE =
  "Extension vừa được cập nhật. Vui lòng F5 tải lại trang HIS để tiếp tục.";

function isExtensionContextValid(runtime = globalThis.chrome?.runtime) {
  try {
    return Boolean(runtime && typeof runtime.id === "string" && runtime.id.length > 0);
  } catch {
    return false;
  }
}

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

/**
 * Initializes the zero-DOM-on-idle Headless Autofill Bridge for Popup-triggered
 * Discharge (`AUTOFILL_DISCHARGE`) and Consultation (`RUN_CONSULTATION_AUTOFILL_FROM_POPUP`) workflows.
 *
 * @param {{
 *   doc?: Document,
 *   win?: Window,
 *   runtime?: typeof chrome.runtime,
 *   storage?: chrome.storage.StorageArea,
 *   storageOnChanged?: chrome.storage.StorageChangedEvent,
 *   loadDischargeModules?: () => Promise<object>,
 *   loadConsultationModules?: () => Promise<object>,
 *   autofillDeps?: { sleep?: (ms: number) => Promise<void>, timeoutMs?: number, swapTimeoutMs?: number, pollIntervalMs?: number }
 * }} [deps]
 * @returns {() => void} Cleanup function
 */
export function initContentApp({
  doc = globalThis.document,
  win = globalThis.window,
  runtime = globalThis.chrome?.runtime,
  storage = globalThis.chrome?.storage?.local,
  storageOnChanged: _storageOnChanged = globalThis.chrome?.storage?.onChanged,
  loadDischargeModules = null,
  loadConsultationModules = null,
  autofillDeps = {},
} = {}) {
  let operationSeq = 0;
  let activeAbortController = null;
  let activeConflictModal = null;
  let dischargeModulesPromise = null;
  let consultationModulesPromise = null;
  let dischargeDomainModulePromise = null;
  let settingsModulePromise = null;
  let cleanedUp = false;

  function getCurrentRouteContext() {
    const url = typeof win?.location?.href === "string" ? win.location.href : "";
    const parsed = parseHisRoute(url);
    const originCtx = resolveHisOriginContext(url);
    return {
      url,
      patientId: parsed?.patientId ?? null,
      consultationId: parsed?.consultationId ?? null,
      routeType: parsed?.routeType ?? null,
      webOrigin: parsed?.webOrigin ?? originCtx?.webOrigin ?? null,
      apiOrigin: parsed?.apiOrigin ?? originCtx?.apiOrigin ?? null,
    };
  }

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

  function getLazyDischargeDomainModule() {
    if (!dischargeDomainModulePromise) {
      dischargeDomainModulePromise = import("../shared/discharge-domain.js").catch((error) => {
        dischargeDomainModulePromise = null;
        throw error;
      });
    }
    return dischargeDomainModulePromise;
  }

  function getLazySettingsModule() {
    if (!settingsModulePromise) {
      settingsModulePromise = import("../shared/discharge-settings.js").catch((error) => {
        settingsModulePromise = null;
        throw error;
      });
    }
    return settingsModulePromise;
  }

  async function resolveTriggerSettings(message) {
    const hasExplicitSettings =
      message?.settings &&
      typeof message.settings === "object" &&
      !Array.isArray(message.settings);
    if (hasExplicitSettings) {
      try {
        const settingsMod = await getLazySettingsModule();
        return settingsMod.sanitizeDischargeSettings(message.settings);
      } catch {
        return { ...DEFAULT_DISCHARGE_SETTINGS, ...message.settings };
      }
    }
    try {
      const settingsMod = await getLazySettingsModule();
      return await settingsMod.loadDischargeSettings({ storage, runtime });
    } catch {
      return { ...DEFAULT_DISCHARGE_SETTINGS };
    }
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

  async function sendRuntimeMessage(typeOrMessage, extra = {}, hisOriginOverride = null) {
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
    const resolvedOrigin = hisOriginOverride || getCurrentRouteContext().webOrigin;
    if (resolvedOrigin && !("hisOrigin" in baseMessage)) {
      baseMessage.hisOrigin = resolvedOrigin;
    }

    try {
      return await Promise.resolve(runtime.sendMessage(baseMessage));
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

  async function executeDischargeWithMode({
    targetPatientId,
    surgeryData,
    settings = { ...DEFAULT_DISCHARGE_SETTINGS },
    templateCase,
    dischargeMode,
    mode,
    inspection,
    requestSeq,
    abortController,
    autofillDischargeModal,
  }) {
    const latestRoute = getCurrentRouteContext();
    if (
      cleanedUp ||
      requestSeq !== operationSeq ||
      abortController.signal.aborted ||
      (latestRoute.patientId && targetPatientId && latestRoute.patientId !== targetPatientId)
    ) {
      return {
        ok: false,
        code: "ABORTED",
        message: "Đã hủy tự động điền do chuyển trang.",
      };
    }

    try {
      const result = await autofillDischargeModal({
        surgeryData,
        settings,
        templateCase,
        dischargeMode,
        mode,
        inspection,
        doc,
        win,
        signal: abortController.signal,
        ...autofillDeps,
      });

      const postRoute = getCurrentRouteContext();
      if (
        cleanedUp ||
        requestSeq !== operationSeq ||
        (postRoute.patientId && targetPatientId && postRoute.patientId !== targetPatientId)
      ) {
        return {
          ok: false,
          code: "ABORTED",
          message: "Đã hủy tự động điền do chuyển trang.",
        };
      }

      const summary = formatAutofillResultSummary(result);
      return {
        ...result,
        status: result.ok ? "completed" : "error",
        message: summary.message,
      };
    } catch (error) {
      return {
        ok: false,
        code: "AUTOFILL_ERROR",
        message: error?.message || "Lỗi khi tự động điền thông tin ra viện.",
      };
    } finally {
      if (activeAbortController === abortController) {
        activeAbortController = null;
      }
    }
  }

  async function handleDischargeAutofillMessage(message) {
    if (isRuntimeInvalidated(runtime)) {
      return {
        ok: false,
        code: "CONTEXT_INVALIDATED",
        message: CONTEXT_INVALIDATED_MESSAGE,
      };
    }

    if (cleanedUp) {
      return { ok: false, code: "ABORTED", message: "Đã hủy thao tác." };
    }

    const route = getCurrentRouteContext();
    const msgPatientId =
      message?.nbDotDieuTriId != null && String(message.nbDotDieuTriId).trim() !== ""
        ? String(message.nbDotDieuTriId).trim()
        : null;

    if (route.patientId && msgPatientId && route.patientId !== msgPatientId) {
      return {
        ok: false,
        code: "NO_ACTIVE_PATIENT",
        message: "Không tìm thấy mã bệnh nhân đang mở trên HIS.",
      };
    }

    const targetPatientId = route.patientId || msgPatientId;
    if (!targetPatientId) {
      return {
        ok: false,
        code: "NO_ACTIVE_PATIENT",
        message: "Không tìm thấy mã bệnh nhân đang mở trên HIS.",
      };
    }

    abortInFlightOperations();
    const requestSeq = ++operationSeq;
    const abortController = new AbortController();
    activeAbortController = abortController;

    let effectiveSettings;
    let dischargeDomainMod;
    try {
      [effectiveSettings, dischargeDomainMod] = await Promise.all([
        resolveTriggerSettings(message),
        getLazyDischargeDomainModule(),
      ]);
    } catch (error) {
      const rawMessage = error?.message || "Không thể tải module điền thông tin ra viện.";
      if (isRuntimeInvalidated(runtime) || /Extension context invalidated/i.test(rawMessage)) {
        return {
          ok: false,
          code: "CONTEXT_INVALIDATED",
          message: CONTEXT_INVALIDATED_MESSAGE,
        };
      }
      return {
        ok: false,
        code: "MODULE_LOAD_ERROR",
        message: rawMessage,
      };
    }

    if (cleanedUp || requestSeq !== operationSeq || abortController.signal.aborted) {
      return { ok: false, code: "ABORTED", message: "Đã hủy thao tác." };
    }

    const resolvedCase = dischargeDomainMod.normalizeTemplateCase(
      message?.templateCase ?? effectiveSettings.templateCase
    );
    const resolvedDischargeMode = dischargeDomainMod.normalizeDischargeMode(
      message?.dischargeMode ?? effectiveSettings.dischargeMode
    );

    let effectiveSurgeryData = message?.surgeryData ?? null;
    if (!effectiveSurgeryData) {
      const fetchRes = await sendRuntimeMessage(
        MESSAGE_TYPES.GET_LATEST_SURGERY,
        { nbDotDieuTriId: targetPatientId },
        route.webOrigin
      );

      if (cleanedUp || requestSeq !== operationSeq || abortController.signal.aborted) {
        return { ok: false, code: "ABORTED", message: "Đã hủy thao tác." };
      }
      if (!fetchRes?.ok || !fetchRes.data) {
        return {
          ok: false,
          code: fetchRes?.code || "FETCH_ERROR",
          message: appendReconnectGuidance(
            fetchRes?.message || "Không thể tải phiếu phẫu thuật.",
            fetchRes?.code
          ),
        };
      }
      effectiveSurgeryData = fetchRes.data;
    }

    const payloadCheck = dischargeDomainMod.buildDischargePayload(effectiveSurgeryData, {
      settings: effectiveSettings,
      templateCase: resolvedCase,
      dischargeMode: resolvedDischargeMode,
    });
    if (!payloadCheck.ok) {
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
      return {
        ok: false,
        code: "MODULE_LOAD_ERROR",
        message: error?.message || "Không thể tải module điền thông tin ra viện.",
      };
    }

    if (cleanedUp || requestSeq !== operationSeq || abortController.signal.aborted) {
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

    if (cleanedUp || requestSeq !== operationSeq || abortController.signal.aborted) {
      return { ok: false, code: "ABORTED", message: "Đã hủy thao tác." };
    }

    if (!inspection.ok) {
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
        const latestRoute = getCurrentRouteContext();
        if (
          cleanedUp ||
          choice === CONFLICT_CHOICES.CANCEL ||
          requestSeq !== operationSeq ||
          abortController.signal.aborted ||
          (latestRoute.patientId && targetPatientId && latestRoute.patientId !== targetPatientId)
        ) {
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

        return executeDischargeWithMode({
          targetPatientId,
          surgeryData: effectiveSurgeryData,
          settings: effectiveSettings,
          templateCase: resolvedCase,
          dischargeMode: resolvedDischargeMode,
          mode,
          inspection,
          requestSeq,
          abortController,
          autofillDischargeModal,
        });
      };

      modalHandle.promise.then(handleChoice).catch(() => {});
      return {
        ok: true,
        status: "awaiting_confirmation",
        occupiedCount: inspection.occupiedFields.length,
        message: `Phát hiện ${inspection.occupiedFields.length} ô đã có dữ liệu. Vui lòng chọn trên hộp thoại tại trang HIS.`,
      };
    }

    return executeDischargeWithMode({
      targetPatientId,
      surgeryData: effectiveSurgeryData,
      settings: effectiveSettings,
      templateCase: resolvedCase,
      dischargeMode: resolvedDischargeMode,
      mode: AUTOFILL_MODES.OVERWRITE_ALL,
      inspection,
      requestSeq,
      abortController,
      autofillDischargeModal,
    });
  }

  async function handleConsultationAutofillMessage(message) {
    if (isRuntimeInvalidated(runtime)) {
      return {
        ok: false,
        code: "CONTEXT_INVALIDATED",
        message: CONTEXT_INVALIDATED_MESSAGE,
      };
    }

    if (cleanedUp) {
      return { ok: false, code: "ABORTED", message: "Đã hủy tự động điền Hội chẩn." };
    }

    const route = getCurrentRouteContext();
    const msgConsultationId =
      message?.consultationId != null && String(message.consultationId).trim() !== ""
        ? String(message.consultationId).trim()
        : null;
    const msgPatientId =
      message?.nbDotDieuTriId != null && String(message.nbDotDieuTriId).trim() !== ""
        ? String(message.nbDotDieuTriId).trim()
        : null;

    const targetConsultationId = route.consultationId || msgConsultationId;
    let targetPatientId = route.patientId || msgPatientId;

    if (!targetPatientId && targetConsultationId) {
      const resolvedRes = await sendRuntimeMessage(
        MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT,
        { consultationId: targetConsultationId },
        route.webOrigin
      );
      if (cleanedUp) {
        return { ok: false, code: "ABORTED", message: "Đã hủy tự động điền Hội chẩn." };
      }
      if (!resolvedRes?.ok || !resolvedRes.data?.patientId) {
        return {
          ok: false,
          code: resolvedRes?.code || "RESOLVE_ERROR",
          message: appendReconnectGuidance(
            resolvedRes?.message || "Không thể xác định mã bệnh nhân từ Biên bản hội chẩn.",
            resolvedRes?.code
          ),
        };
      }
      targetPatientId = String(resolvedRes.data.patientId);
    }

    if (!targetPatientId) {
      return {
        ok: false,
        code: "NO_ACTIVE_PATIENT",
        message: "Không tìm thấy mã bệnh nhân đang mở trên HIS.",
      };
    }

    let consultationModules;
    try {
      consultationModules = await getConsultationModules();
    } catch (error) {
      return {
        ok: false,
        code: "MODULE_LOAD_ERROR",
        message: error?.message || "Không thể tải module điền Biên bản hội chẩn.",
      };
    }

    if (cleanedUp) {
      return { ok: false, code: "ABORTED", message: "Đã hủy tự động điền Hội chẩn." };
    }

    const {
      autofillConsultationForm,
      findConsultationContainer,
      showDischargeConflictModal,
    } = consultationModules;

    const containerFound = findConsultationContainer({ doc, win });
    if (!containerFound?.container) {
      return {
        ok: false,
        code: "CONSULTATION_NOT_OPEN",
        message: "Vui lòng mở màn hình Thêm mới / Chi tiết Biên bản hội chẩn trên HIS",
      };
    }

    abortInFlightOperations();
    const requestSeq = ++operationSeq;
    const abortController = new AbortController();
    activeAbortController = abortController;

    try {
      const effectiveSettings = await resolveTriggerSettings(message);
      if (cleanedUp || requestSeq !== operationSeq || abortController.signal.aborted) {
        return { ok: false, code: "ABORTED", message: "Đã hủy tự động điền Hội chẩn." };
      }

      const contextRes = await sendRuntimeMessage(
        MESSAGE_TYPES.GET_CONSULTATION_CONTEXT,
        {
          nbDotDieuTriId: targetPatientId,
          ...(targetConsultationId ? { consultationId: targetConsultationId } : {}),
          routeType: route.routeType,
          settings: effectiveSettings,
        },
        route.webOrigin
      );

      if (cleanedUp || requestSeq !== operationSeq || abortController.signal.aborted) {
        return { ok: false, code: "ABORTED", message: "Đã hủy tự động điền Hội chẩn." };
      }

      if (!contextRes?.ok || !contextRes.data) {
        return {
          ok: false,
          code: contextRes?.code || "CONTEXT_ERROR",
          message: appendReconnectGuidance(
            contextRes?.message || "Không thể tải dữ liệu Hội chẩn từ HIS.",
            contextRes?.code
          ),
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
        container: containerFound.container,
        payload: contextRes.data,
        settings: effectiveSettings,
        resolveConflictMode,
        doc,
        win,
        signal: abortController.signal,
        ...autofillDeps,
      });

      if (cleanedUp || requestSeq !== operationSeq || abortController.signal.aborted) {
        return { ok: false, code: "ABORTED", message: "Đã hủy tự động điền Hội chẩn." };
      }

      const summary = formatConsultationAutofillSummary(result);
      return {
        ...result,
        fromPopup: true,
        message: summary.message,
      };
    } catch (error) {
      return {
        ok: false,
        code: "CONSULTATION_AUTOFILL_ERROR",
        message: error?.message || "Lỗi khi tự động điền Biên bản hội chẩn.",
      };
    } finally {
      if (activeAbortController === abortController) {
        activeAbortController = null;
      }
    }
  }

  let messageListener = null;
  if (runtime?.onMessage && typeof runtime.onMessage.addListener === "function") {
    messageListener = (message, _sender, sendResponse) => {
      if (!message) {
        return false;
      }
      if (message.type === MESSAGE_TYPES.AUTOFILL_DISCHARGE) {
        handleDischargeAutofillMessage(message)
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
        handleConsultationAutofillMessage(message)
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

      return false;
    };

    try {
      runtime.onMessage.addListener(messageListener);
    } catch {
      messageListener = null;
    }
  }

  function handlePageHide(event) {
    if (cleanedUp) {
      return;
    }
    operationSeq += 1;
    abortInFlightOperations();
    if (!event?.persisted) {
      cleanup();
    }
  }

  function handlePageShow(event) {
    if (cleanedUp || !event?.persisted) {
      return;
    }
  }

  function cleanup() {
    if (cleanedUp) {
      return;
    }
    cleanedUp = true;
    operationSeq += 1;
    abortInFlightOperations();
    if (messageListener && runtime?.onMessage?.removeListener) {
      try {
        runtime.onMessage.removeListener(messageListener);
      } catch {
        // Ignore cleanup errors on invalidated runtime.
      }
      messageListener = null;
    }
    win?.removeEventListener?.("pagehide", handlePageHide);
    win?.removeEventListener?.("pageshow", handlePageShow);
  }

  win?.addEventListener?.("pagehide", handlePageHide);
  win?.addEventListener?.("pageshow", handlePageShow);

  return cleanup;
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  initContentApp();
}
