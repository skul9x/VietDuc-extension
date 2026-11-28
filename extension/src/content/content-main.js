import {
  DEFAULT_DISCHARGE_SETTINGS,
  DISCHARGE_MODES,
  MESSAGE_TYPES,
} from "../shared/constants.js";
import {
  buildDischargePayload,
  normalizeDischargeMode,
  normalizeTemplateCase,
} from "../shared/discharge-domain.js";
import {
  isExtensionContextValid,
  loadDischargeSettings,
  observeDischargeSettings,
} from "../shared/discharge-settings.js";
import { copyTextToClipboard } from "./clipboard.js";
import { AUTOFILL_MODES, autofillDischargeModal } from "./discharge-autofill-engine.js";
import { CONFLICT_CHOICES, showDischargeConflictModal } from "./discharge-conflict-modal.js";
import { inspectDischargeModalOccupancy } from "./discharge-modal-locator.js";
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
  let coverSheetSequence = 0;
  let referralSequence = 0;
  let activeSurgeryData = null;
  let savedSettings = { ...DEFAULT_DISCHARGE_SETTINGS };
  let activeAbortController = null;
  let activeConflictModal = null;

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
    initialDischargeMode: DISCHARGE_MODES.RA_VIEN,
    onCopy: (text) => copyTextToClipboard(text, { doc, nav, win }),
    onFetch: (patientId) => {
      hydrateDomPatientAddress();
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
        "Đang gán ký Tờ bìa bệnh án..."
      );
    },
    onCheckCoverSheetStatus: (patientId) => {
      hydrateDomPatientAddress();
      runCoverSheetAction(
        patientId,
        MESSAGE_TYPES.GET_COVER_SHEET_STATUS,
        "Đang kiểm tra trạng thái Tờ bìa bệnh án..."
      );
    },
    onOpenCoverSheet: (url) => {
      if (url) {
        win?.open?.(url, "_blank", "noopener,noreferrer");
      }
    },
    onCreateAndSignReferral: (patientId) => {
      hydrateDomPatientAddress();
      runReferralAction(
        patientId,
        MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL,
        "Đang tạo & gán ký Giấy chuyển tuyến..."
      );
    },
    onCheckReferralStatus: (patientId) => {
      hydrateDomPatientAddress();
      runReferralAction(
        patientId,
        MESSAGE_TYPES.GET_REFERRAL_STATUS,
        "Đang kiểm tra trạng thái Giấy chuyển tuyến..."
      );
    },
  });

  function hydrateDomPatientAddress() {
    if (widget.getPatientAddress()) {
      return;
    }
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

      if (response?.ok) {
        const data = response.data ?? {};
        if (data.patientName) {
          widget.setPatientName(data.patientName);
        }
        if (messageType === MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER) {
          const isAlreadySigned = response.status === "already_signed";
          const fallbackMsg = isAlreadySigned
            ? data.signerName
              ? `Tờ bìa bệnh án đã được gán ký trước đó (${data.signerName}).`
              : "Tờ bìa bệnh án đã được gán ký trước đó."
            : "Đã gán ký Tờ bìa bệnh án thành công.";
          widget.setCoverSheetState({
            checked: true,
            signed: true,
            signerName: data.signerName ?? null,
            currentSigner: data.currentSigner ?? null,
            editorUrl: data.editorUrl ?? null,
            statusType: isAlreadySigned ? "info" : "success",
            statusMessage: response.message || fallbackMsg,
          });
          return;
        }

        const isSigned = Boolean(data.signed);
        widget.setCoverSheetState({
          checked: true,
          signed: isSigned,
          signerName: data.signerName ?? null,
          currentSigner: data.currentSigner ?? null,
          editorUrl: data.editorUrl ?? null,
          statusType: isSigned ? "success" : "info",
          statusMessage: isSigned
            ? data.signerName
              ? `Tờ bìa bệnh án đã được gán ký (${data.signerName}).`
              : "Tờ bìa bệnh án đã được gán ký."
            : "Tờ bìa bệnh án (P478) chưa được gán ký.",
        });
        return;
      }

      const errorMessage = appendReconnectGuidance(
        response?.message || "Không thể xử lý Tờ bìa bệnh án.",
        response?.code
      );
      widget.setCoverSheetState({
        statusType: "error",
        statusMessage: errorMessage,
      });
    } finally {
      if (reqSeq === coverSheetSequence && activePatientId === patientId) {
        widget.setCoverSheetBusy(false);
      }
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
      });
      return;
    }

    const reqSeq = ++referralSequence;
    widget.setReferralBusy(true);
    widget.setReferralState({
      statusType: "info",
      statusMessage: busyStatusMessage,
    });

    try {
      const payload =
        messageType === MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL
          ? {
              type: messageType,
              nbDotDieuTriId: patientId,
              templateCase: widget.getTemplateCase(),
              ...(activeSurgeryData ? { surgeryData: activeSurgeryData } : {}),
            }
          : {
              type: messageType,
              nbDotDieuTriId: patientId,
            };

      const response = await sendRuntimeMessage(payload);

      if (reqSeq !== referralSequence || activePatientId !== patientId) {
        return;
      }

      if (response?.ok) {
        const data = response.data ?? {};
        if (data.patientAddress) {
          widget.setPatientAddress(data.patientAddress);
        }
        if (data.patientName) {
          widget.setPatientName(data.patientName);
        }

        const resolvedSigner =
          data.signerName ??
          data.assignedSigner?.ten ??
          data.assignedSigner?.display ??
          null;

        if (messageType === MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL) {
          const isAlreadySigned = response.status === "already_signed";
          const isSignedExisting = response.status === "signed_existing";
          const slipSuffix = data.soPhieu ? ` (${data.soPhieu})` : "";
          const fallbackMsg = isAlreadySigned
            ? `Giấy chuyển tuyến${slipSuffix} đã được gán ký trước đó.`
            : isSignedExisting
              ? `Đã gán ký Giấy chuyển tuyến có sẵn${slipSuffix} thành công.`
              : `Đã tạo & gán ký Giấy chuyển tuyến${slipSuffix} thành công.`;

          widget.setReferralState({
            checked: true,
            hasExistingReferral: true,
            signed: true,
            soPhieu: data.soPhieu ?? null,
            hospitalName: data.hospitalName ?? null,
            signerName: resolvedSigner,
            statusType: isAlreadySigned ? "info" : "success",
            statusMessage: response.message || fallbackMsg,
          });
          return;
        }

        const hasExisting = Boolean(data.hasExistingReferral);
        const isSigned = Boolean(data.signed);
        const slipSuffix = data.soPhieu ? ` (${data.soPhieu})` : "";
        const statusType = isSigned ? "success" : hasExisting ? "warning" : "info";
        const statusMessage = isSigned
          ? `Giấy chuyển tuyến${slipSuffix} đã được gán ký${resolvedSigner ? ` (${resolvedSigner})` : ""}.`
          : hasExisting
            ? `Đã có Giấy chuyển tuyến${slipSuffix} — chưa gán ký.`
            : "Chưa có Giấy chuyển tuyến (P054).";

        widget.setReferralState({
          checked: true,
          hasExistingReferral: hasExisting,
          signed: isSigned,
          soPhieu: data.soPhieu ?? null,
          hospitalName: data.hospitalName ?? null,
          signerName: resolvedSigner,
          statusType,
          statusMessage,
        });
        return;
      }

      if (response?.patientAddress) {
        widget.setPatientAddress(response.patientAddress);
      }
      const errorMessage = appendReconnectGuidance(
        response?.message || "Không thể xử lý Giấy chuyển tuyến.",
        response?.code
      );
      widget.setReferralState({
        statusType: "error",
        statusMessage: errorMessage,
      });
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
    dischargeMode,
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
    const resolvedDischargeMode = normalizeDischargeMode(dischargeMode ?? widget.getDischargeMode());
    if (templateCase) {
      widget.setTemplateCase(resolvedCase);
    }
    if (dischargeMode) {
      widget.setDischargeMode(resolvedDischargeMode);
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
      widget.setDischargeMode(resolvedDischargeMode);
    }

    const payloadCheck = buildDischargePayload(effectiveSurgeryData, {
      settings: savedSettings,
      templateCase: resolvedCase,
      dischargeMode: resolvedDischargeMode,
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
          dischargeMode: resolvedDischargeMode,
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
      dischargeMode: resolvedDischargeMode,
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
        coverSheetSequence += 1;
        referralSequence += 1;
        activeSurgeryData = null;
        abortInFlightOperations();
      }
      activePatientId = patientId;
      if (patientId) {
        widget.setPatientId(patientId);
        hydrateDomPatientAddress();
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
