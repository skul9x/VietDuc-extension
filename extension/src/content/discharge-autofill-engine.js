import { buildDischargePayload } from "../shared/discharge-domain.js";
import {
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_WAIT_TIMEOUT_MS,
  blurElement,
  createDomEvent,
  defaultSleep,
  dispatchSafe,
  hasClass,
  isElementVisible,
  isFastElementHidden,
  normalizeDomText,
  queryAllSafe,
  setNativeControlValue,
  triggerOptionClick,
  writeMultiSelectField,
  writeSingleSelectField,
  writeTextControl,
} from "./antd-dom-helpers.js";
import {
  ensureSectionExpanded,
  inspectDischargeModalOccupancy,
  locateFieldControl,
  readControlOccupancy,
} from "./discharge-modal-locator.js";

export const AUTOFILL_MODES = Object.freeze({
  FILL_EMPTY_ONLY: "fill_empty_only",
  OVERWRITE_ALL: "overwrite_all",
});

/**
 * O(1) liveness & visibility check for an already-located discharge modal wrapper,
 * avoiding repeated `.ant-modal-wrap` DOM scans on every field iteration.
 *
 * @param {{ modalWrap?: Element, modalContent?: Element } | null | undefined} activeModal
 * @param {Window} [win]
 * @returns {boolean}
 */
export function isModalStillOpen(activeModal, _win = globalThis.window) {
  const modalWrap = activeModal?.modalWrap ?? activeModal?.modalContent;
  if (!modalWrap) {
    return false;
  }
  if (modalWrap.isConnected === false || !modalWrap.parentNode) {
    return false;
  }
  if (isFastElementHidden(modalWrap) || hasClass(modalWrap, "ant-modal-wrap-hidden")) {
    return false;
  }
  return true;
}

function writeTextareaField(control, field, deps) {
  return writeTextControl(control, field, deps);
}

function selectAllContentEditable(el, doc, win) {
  const selection = win?.getSelection?.();
  if (!selection || typeof doc?.createRange !== "function") {
    return null;
  }
  try {
    const range = doc.createRange();
    range.selectNodeContents(el);
    selection.removeAllRanges?.();
    selection.addRange?.(range);
    return { selection, range };
  } catch {
    return null;
  }
}

function insertHtmlIntoContentEditable(el, html, plainText, doc, win) {
  // 1. Try synthetic ClipboardEvent paste with DataTransfer (text/html + text/plain)
  // so custom React onPaste handlers can intercept and update state natively.
  const DataTransferCtor = win?.DataTransfer ?? globalThis.DataTransfer;
  const ClipboardEventCtor = win?.ClipboardEvent ?? globalThis.ClipboardEvent;
  if (typeof DataTransferCtor === "function" && typeof ClipboardEventCtor === "function") {
    try {
      const dt = new DataTransferCtor();
      dt.setData("text/html", html);
      dt.setData("text/plain", plainText);
      const pasteEvent = new ClipboardEventCtor("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      const notCanceled = dispatchSafe(el, pasteEvent);
      if (
        (!notCanceled || pasteEvent.defaultPrevented) &&
        normalizeDomText(el.textContent) === normalizeDomText(plainText)
      ) {
        return;
      }
    } catch {
      // Fallback to execCommand / Range / innerHTML insertion below.
    }
  }

  // 2. Try execCommand('insertHTML') if supported in the environment.
  // Clear any existing bold/span wrappers first so repeated fills stay single-layer.
  const preClearSelection = selectAllContentEditable(el, doc, win);
  if (preClearSelection?.range && typeof preClearSelection.range.deleteContents === "function") {
    try {
      preClearSelection.range.deleteContents();
    } catch {
      // Ignore range deletion errors on minimal DOM stubs.
    }
  }
  if (el.children?.length > 0 || (typeof el.innerHTML === "string" && /<[^>]+>/.test(el.innerHTML))) {
    el.innerHTML = "";
  }

  if (typeof doc?.execCommand === "function") {
    try {
      selectAllContentEditable(el, doc, win);
      const ok = doc.execCommand("insertHTML", false, html);
      if (ok && normalizeDomText(el.textContent) === normalizeDomText(plainText)) {
        return;
      }
    } catch {
      // Fallback to Range / innerHTML below.
    }
  }

  // 3. Fallback to Range fragment insertion or pre-escaped innerHTML assignment.
  const selInfo = selectAllContentEditable(el, doc, win);
  if (selInfo?.range && typeof selInfo.range.createContextualFragment === "function") {
    try {
      selInfo.range.deleteContents();
      const fragment = selInfo.range.createContextualFragment(html);
      const lastNode = fragment.lastChild;
      selInfo.range.insertNode(fragment);
      if (lastNode && typeof selInfo.range.setStartAfter === "function") {
        selInfo.range.setStartAfter(lastNode);
        selInfo.range.collapse(true);
        selInfo.selection.removeAllRanges?.();
        selInfo.selection.addRange?.(selInfo.range);
      }
      if (normalizeDomText(el.textContent) === normalizeDomText(plainText)) {
        return;
      }
    } catch {
      // Fall through to safe innerHTML assignment.
    }
  }

  // `html` is produced strictly by Phase 01 `wrapBoldHtml` (`escapeHtml`-sanitized).
  el.innerHTML = html;
}

function writeContentEditableField(control, field, deps) {
  const { doc = globalThis.document, win = globalThis.window } = deps;

  control.focus?.();
  selectAllContentEditable(control, doc, win);

  if (field.isBold && field.html) {
    insertHtmlIntoContentEditable(control, field.html, field.value, doc, win);
    dispatchSafe(
      control,
      createDomEvent(win, "InputEvent", "input", {
        bubbles: true,
        composed: true,
        cancelable: true,
        inputType: "insertFromPaste",
        data: field.value,
      })
    );
  } else {
    const plainSelection = selectAllContentEditable(control, doc, win);
    if (plainSelection?.range && typeof plainSelection.range.deleteContents === "function") {
      try {
        plainSelection.range.deleteContents();
      } catch {
        // Ignore range deletion errors on minimal DOM stubs.
      }
    }
    if (control.children?.length > 0) {
      control.textContent = "";
    }

    let inserted = false;
    if (typeof doc?.execCommand === "function") {
      try {
        inserted = Boolean(doc.execCommand("insertText", false, field.value));
      } catch {
        inserted = false;
      }
    }
    if (!inserted || normalizeDomText(control.textContent) !== normalizeDomText(field.value)) {
      control.textContent = field.value;
    }
    dispatchSafe(
      control,
      createDomEvent(win, "InputEvent", "input", {
        bubbles: true,
        composed: true,
        cancelable: true,
        inputType: "insertText",
        data: field.value,
      })
    );
  }

  blurElement(control, win);

  return {
    key: field.key,
    label: field.label,
    status: "filled",
    value: field.value,
    isBold: Boolean(field.isBold),
  };
}

function findActivePickerDropdown(doc, win) {
  const container = doc?.body ?? doc?.documentElement;
  if (!container) {
    return null;
  }
  const dropdowns = queryAllSafe(container, ".ant-picker-dropdown");
  const visible = dropdowns.filter(
    (dd) => !hasClass(dd, "ant-picker-dropdown-hidden") && isElementVisible(dd, win)
  );
  return visible.length > 0 ? visible[visible.length - 1] : null;
}

function findEnabledPickerOkButton(dropdown) {
  if (!dropdown) {
    return null;
  }
  const okButtons = queryAllSafe(dropdown, ".ant-picker-ok > button");
  return (
    okButtons.find(
      (btn) => !btn.disabled && btn.getAttribute?.("disabled") === null
    ) ?? null
  );
}

/**
 * Programmatically fills and commits an Ant Design v4 `DatePicker` (`rc-picker`) input
 * without ever dispatching a bubbling `Escape` event that could close the parent Modal.
 *
 * @param {HTMLInputElement} control
 * @param {{ key: string, label: string, value: string }} field
 * @param {{ doc?: Document, win?: Window, sleep?: (ms: number) => Promise<void>, pollIntervalMs?: number }} [deps]
 */
export async function writeDateTimePickerField(control, field, deps = {}) {
  const {
    doc = globalThis.document,
    win = globalThis.window,
    sleep = defaultSleep,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  } = deps;

  control.scrollIntoView?.({ block: "nearest" });
  control.focus?.();
  dispatchSafe(
    control,
    createDomEvent(win, "MouseEvent", "mousedown", {
      bubbles: true,
      cancelable: true,
    })
  );
  if (typeof control.click === "function") {
    control.click();
  } else {
    dispatchSafe(
      control,
      createDomEvent(win, "MouseEvent", "click", {
        bubbles: true,
        cancelable: true,
      })
    );
  }

  setNativeControlValue(control, field.value, win, "HTMLInputElement");

  const enterInit = {
    key: "Enter",
    code: "Enter",
    keyCode: 13,
    which: 13,
    bubbles: true,
    cancelable: true,
  };
  for (const eventType of ["keydown", "keypress", "keyup"]) {
    dispatchSafe(control, createDomEvent(win, "KeyboardEvent", eventType, enterInit));
  }

  await sleep(pollIntervalMs);

  const dropdown = findActivePickerDropdown(doc, win);
  const okBtn = findEnabledPickerOkButton(dropdown);
  if (okBtn) {
    triggerOptionClick(okBtn, win);
    await sleep(pollIntervalMs);
  }

  // Blur commits rc-picker input value cleanly without ever dispatching Escape to the modal.
  blurElement(control, win);

  const currentValue = normalizeDomText(String(control.value ?? ""));
  const expectedValue = normalizeDomText(field.value);
  const verification =
    currentValue === expectedValue ? "verified" : "unverified_dom_value";

  return {
    key: field.key,
    label: field.label,
    status: "filled",
    value: field.value,
    verification,
  };
}

/**
 * Executes sequential, framework-synchronized DOM autofill across all 13 target fields
 * in the active `"Thông tin ra viện"` modal. Never auto-clicks `"Lưu"` or any modal action button.
 *
 * @param {{
 *   surgeryData: { chanDoan?: string | null, tenDichVu?: string | null } | null | undefined,
 *   settings?: { templateCase?: string, doctorCode?: string, doctorName?: string },
 *   templateCase?: "lung" | "co",
 *   dischargeMode?: "ra_vien" | "chuyen_tuyen",
 *   mode?: "fill_empty_only" | "overwrite_all",
 *   inspection?: object,
 *   doc?: Document,
 *   win?: Window,
 *   sleep?: (ms: number) => Promise<void>,
 *   timeoutMs?: number,
 *   pollIntervalMs?: number,
 *   signal?: AbortSignal
 * }} options
 */
export async function autofillDischargeModal(options = {}) {
  const {
    surgeryData,
    settings,
    templateCase,
    dischargeMode,
    nowMs,
    mode = AUTOFILL_MODES.OVERWRITE_ALL,
    inspection: precomputedInspection,
    doc = globalThis.document,
    win = globalThis.window,
    sleep = defaultSleep,
    timeoutMs = DEFAULT_WAIT_TIMEOUT_MS,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    signal,
  } = options;

  const payload = buildDischargePayload(surgeryData, {
    settings,
    templateCase: templateCase ?? settings?.templateCase,
    dischargeMode,
    nowMs,
  });
  if (!payload.ok) {
    return {
      ok: false,
      code: payload.code,
      message: payload.message,
      filledCount: 0,
      skippedCount: 0,
      warningCount: 0,
      warnings: [],
      results: [],
    };
  }

  if (signal?.aborted) {
    return {
      ok: false,
      code: "ABORTED",
      message: "Đã hủy tự động điền.",
      filledCount: 0,
      skippedCount: 0,
      warningCount: 0,
      warnings: [],
      results: [],
    };
  }

  const inspection =
    precomputedInspection?.ok && precomputedInspection.modal
      ? precomputedInspection
      : await inspectDischargeModalOccupancy({
          doc,
          win,
          expandCollapsedSections: true,
          sleep,
          timeoutMs,
          pollIntervalMs,
          signal,
        });

  if (!inspection.ok) {
    return {
      ok: false,
      code: inspection.code,
      message: inspection.message,
      filledCount: 0,
      skippedCount: 0,
      warningCount: 0,
      warnings: [],
      results: [],
    };
  }

  const activeModal = inspection.modal;
  const deps = { doc, win, sleep, timeoutMs, pollIntervalMs, signal };
  const results = [];
  const warnings = [];
  let filledCount = 0;
  let skippedCount = 0;
  let expandedOtherInfo = false;
  let expandedSectionNow = false;

  for (const field of payload.fields) {
    if (signal?.aborted) {
      return {
        ok: false,
        code: "ABORTED",
        message: "Đã hủy tự động điền do chuyển trang.",
        filledCount,
        skippedCount,
        warningCount: warnings.length,
        warnings,
        results,
      };
    }

    // Re-verify modal remains open in O(1) without rescanning document .ant-modal-wrap nodes.
    if (!isModalStillOpen(activeModal, win)) {
      return {
        ok: false,
        code: "MODAL_CLOSED",
        message: "Cửa sổ Thông tin ra viện đã bị đóng trong quá trình điền.",
        filledCount,
        skippedCount,
        warningCount: warnings.length,
        warnings,
        results,
      };
    }

    if (field.section && !expandedOtherInfo) {
      const expandRes = await ensureSectionExpanded(activeModal.modalContent, field.section, deps);
      expandedOtherInfo = true;
      if (expandRes?.expanded && !expandRes?.alreadyExpanded) {
        expandedSectionNow = true;
      }
      if (signal?.aborted) {
        return {
          ok: false,
          code: "ABORTED",
          message: "Đã hủy tự động điền do chuyển trang.",
          filledCount,
          skippedCount,
          warningCount: warnings.length,
          warnings,
          results,
        };
      }
    }

    const hasInspectedField = Boolean(
      inspection?.fieldStates && Object.hasOwn(inspection.fieldStates, field.key)
    );
    const canFallbackLocate = !hasInspectedField || (Boolean(field.section) && expandedSectionNow);
    const control =
      inspection.controlsByKey?.[field.key] ??
      (canFallbackLocate ? locateFieldControl(activeModal.modalContent, field) : null);

    if (!control) {
      const missingResult = {
        key: field.key,
        label: field.label,
        status: "warning",
        code: "MISSING_CONTROL",
        message: `Không tìm thấy ô nhập liệu cho "${field.label}".`,
      };
      results.push(missingResult);
      warnings.push(missingResult);
      continue;
    }

    const currentOccupancy = readControlOccupancy(control, field.controlType);
    if (mode === AUTOFILL_MODES.FILL_EMPTY_ONLY && !currentOccupancy.isEmpty) {
      results.push({
        key: field.key,
        label: field.label,
        status: "skipped",
        reason: "occupied",
      });
      skippedCount += 1;
      continue;
    }

    let fieldResult;
    if (field.controlType === "textarea" || field.controlType === "autocomplete-textarea") {
      fieldResult = writeTextareaField(control, field, deps);
    } else if (field.controlType === "contenteditable") {
      fieldResult = writeContentEditableField(control, field, deps);
    } else if (field.controlType === "select-single") {
      fieldResult = await writeSingleSelectField(control, field, deps);
    } else if (field.controlType === "select-multiple") {
      fieldResult = await writeMultiSelectField(control, field, mode, deps);
    } else if (field.controlType === "dateTime") {
      fieldResult = await writeDateTimePickerField(control, field, deps);
    } else {
      fieldResult = {
        key: field.key,
        label: field.label,
        status: "warning",
        code: "UNSUPPORTED_CONTROL",
        message: `Loại control không được hỗ trợ: ${field.controlType}`,
      };
    }

    if (fieldResult.status === "aborted") {
      return {
        ok: false,
        code: "ABORTED",
        message: "Đã hủy tự động điền do chuyển trang.",
        filledCount,
        skippedCount,
        warningCount: warnings.length,
        warnings,
        results,
      };
    }

    results.push(fieldResult);
    if (fieldResult.status === "filled") {
      filledCount += 1;
    } else if (fieldResult.status === "skipped") {
      skippedCount += 1;
    } else if (fieldResult.status === "warning") {
      warnings.push(fieldResult);
    }
  }

  return {
    ok: true,
    mode,
    dischargeMode: payload.dischargeMode,
    templateCase: payload.templateCase,
    filledCount,
    skippedCount,
    warningCount: warnings.length,
    warnings,
    results,
  };
}
