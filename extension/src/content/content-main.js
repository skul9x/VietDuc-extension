import { DEFAULT_DISCHARGE_SETTINGS, MESSAGE_TYPES } from "../shared/constants.js";
import { buildDischargePayload, normalizeTemplateCase } from "../shared/discharge-domain.js";
import {
  isExtensionContextValid,
  loadDischargeSettings,
  observeDischargeSettings,
} from "../shared/discharge-settings.js";
import { copyTextToClipboard } from "./clipboard.js";
import { AUTOFILL_MODES, autofillDischargeModal } from "./discharge-autofill-engine.js";
import { CONFLICT_CHOICES, showDischargeConflictModal } from "./discharge-conflict-modal.js";
import { inspectDischargeModalOccupancy } from "./discharge-modal-locator.js";
import { createFloatingWidget } from "./floating-widget.js";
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

/**
 * Initializes the HIS Surgery Quick-View content UI, discharge autofill workflow,
 * live settings observer, and SPA route watcher.
 *
 * @param {{
 *   doc?: Document,
 *   win?: Window,
 *   nav?: Navigator,
 *   runtime?: typeof chrome.runtime,
 *   storage?: chrome.storage.StorageArea,
 *   storageOnChanged?: chrome.storage.StorageChangedEvent,
 *   autofillDeps?: { sleep?: (ms: number) => Promise<void>, timeoutMs?: number, pollIntervalMs?: number }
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
  autofillDeps = {},
} = {}) {
  let activePatientId = null;
  let fetchSequence = 0;
  let fillSequence = 0;
  let activeSurgeryData = null;
  let savedSettings = { ...DEFAULT_DISCHARGE_SETTINGS };
  let activeAbortController = null;
  let activeConflictModal = null;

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

  async function sendRuntimeMessage(message) {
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

    try {
      return await Promise.resolve(runtime.sendMessage(message));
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

  const widget = createFloatingWidget({
    doc,
    initialTemplateCase: savedSettings.templateCase,
    onCopy: (text) => copyTextToClipboard(text, { doc, nav, win }),
    onFetch: (patientId) => {
      const requestSeq = ++fetchSequence;
      sendRuntimeMessage({
        type: MESSAGE_TYPES.GET_LATEST_SURGERY,
        nbDotDieuTriId: patientId,
      }).then((response) => {
        if (requestSeq !== fetchSequence || activePatientId !== patientId) {
          return;
        }
        if (response?.ok && response.data) {
          activeSurgeryData = response.data;
          widget.setResult(response.data);
        } else {
          activeSurgeryData = null;
          widget.setError(
            response?.message || "Không thể tải phiếu phẫu thuật.",
            response?.code
          );
        }
      });
    },
    onAutofill: ({ patientId, surgeryData, templateCase }) => {
      runAutofillFlow({
        patientId,
        surgeryData,
        templateCase,
        fromPopup: false,
      });
    },
  });

  async function executeAutofillWithMode({
    patientId,
    surgeryData,
    templateCase,
    mode,
    inspection,
    requestFillSeq,
    abortController,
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

    widget.setAutofillBusy(true);
    widget.setAutofillStatus({
      type: "info",
      message: "Đang điền thông tin ra viện...",
    });

    try {
      const result = await autofillDischargeModal({
        surgeryData,
        settings: savedSettings,
        templateCase,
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
      widget.setAutofillStatus(summary);
      return {
        ...result,
        status: result.ok ? "completed" : "error",
        message: summary.message,
      };
    } catch (error) {
      const errorMessage = error?.message || "Lỗi khi tự động điền thông tin ra viện.";
      if (requestFillSeq === fillSequence && activePatientId === patientId) {
        widget.setAutofillStatus({ type: "error", message: errorMessage });
      }
      return {
        ok: false,
        code: "AUTOFILL_ERROR",
        message: errorMessage,
      };
    } finally {
      if (requestFillSeq === fillSequence) {
        widget.setAutofillBusy(false);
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
    fromPopup = false,
  } = {}) {
    if (isRuntimeInvalidated(runtime)) {
      widget.setError(CONTEXT_INVALIDATED_MESSAGE, "CONTEXT_INVALIDATED");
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

    abortInFlightOperations();
    const requestFillSeq = ++fillSequence;
    const abortController = new AbortController();
    activeAbortController = abortController;

    const resolvedCase = normalizeTemplateCase(templateCase ?? widget.getTemplateCase());
    if (templateCase) {
      widget.setTemplateCase(resolvedCase);
    }

    let effectiveSurgeryData = surgeryData ?? activeSurgeryData;
    if (!effectiveSurgeryData) {
      const fetchRes = await sendRuntimeMessage({
        type: MESSAGE_TYPES.GET_LATEST_SURGERY,
        nbDotDieuTriId: targetPatientId,
      });
      if (
        requestFillSeq !== fillSequence ||
        activePatientId !== targetPatientId ||
        abortController.signal.aborted
      ) {
        return { ok: false, code: "ABORTED", message: "Đã hủy thao tác." };
      }
      if (!fetchRes?.ok || !fetchRes.data) {
        const msg = fetchRes?.message || "Không thể tải phiếu phẫu thuật.";
        widget.setError(msg, fetchRes?.code);
        return {
          ok: false,
          code: fetchRes?.code || "FETCH_ERROR",
          message: msg,
        };
      }
      effectiveSurgeryData = fetchRes.data;
      activeSurgeryData = effectiveSurgeryData;
      widget.setResult(effectiveSurgeryData);
      widget.setTemplateCase(resolvedCase);
    }

    const payloadCheck = buildDischargePayload(effectiveSurgeryData, {
      settings: savedSettings,
      templateCase: resolvedCase,
    });
    if (!payloadCheck.ok) {
      widget.setAutofillStatus({
        type: "error",
        message: payloadCheck.message,
      });
      return {
        ok: false,
        code: payloadCheck.code,
        message: payloadCheck.message,
      };
    }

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
      widget.setAutofillStatus({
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
            widget.setAutofillStatus({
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
          mode,
          inspection,
          requestFillSeq,
          abortController,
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
      mode: AUTOFILL_MODES.OVERWRITE_ALL,
      inspection,
      requestFillSeq,
      abortController,
    });
  }

  // Hydrate settings and subscribe to live updates from Popup Settings via chrome.storage.local.
  if (!isRuntimeInvalidated(runtime)) {
    loadDischargeSettings({ storage, runtime })
      .then((loaded) => {
        savedSettings = loaded;
        widget.setDefaultTemplateCase(loaded.templateCase);
      })
      .catch(() => {});
  }

  const stopObservingSettings = observeDischargeSettings(
    (nextSettings) => {
      savedSettings = nextSettings;
      widget.setDefaultTemplateCase(nextSettings.templateCase);
    },
    { storageOnChanged, runtime }
  );

  // Listen for commands from Toolbar Popup for the active HIS tab.
  let messageListener = null;
  if (runtime?.onMessage && typeof runtime.onMessage.addListener === "function") {
    messageListener = (message, _sender, sendResponse) => {
      if (!message || message.type !== MESSAGE_TYPES.AUTOFILL_DISCHARGE) {
        return false;
      }
      runAutofillFlow({
        patientId: message.nbDotDieuTriId ?? activePatientId,
        surgeryData: message.surgeryData ?? null,
        templateCase: message.templateCase,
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
    };
    try {
      runtime.onMessage.addListener(messageListener);
    } catch {
      messageListener = null;
    }
  }

  const stopObserving = observeSpaRouteChanges(
    ({ patientId }) => {
      if (patientId !== activePatientId) {
        fetchSequence += 1;
        fillSequence += 1;
        activeSurgeryData = null;
        abortInFlightOperations();
      }
      activePatientId = patientId;
      if (patientId) {
        widget.setPatientId(patientId);
      } else {
        widget.hide();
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
    widget.destroy();
  };
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  initContentApp();
}
