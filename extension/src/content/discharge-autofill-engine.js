import { buildDischargePayload } from "../shared/discharge-domain.js";
import {
  ensureSectionExpanded,
  findDischargeModal,
  inspectDischargeModalOccupancy,
  isElementVisible,
  locateFieldControl,
  normalizeDomText,
  readControlOccupancy,
} from "./discharge-modal-locator.js";

export const AUTOFILL_MODES = Object.freeze({
  FILL_EMPTY_ONLY: "fill_empty_only",
  OVERWRITE_ALL: "overwrite_all",
});

const DEFAULT_WAIT_TIMEOUT_MS = 1800;
const DEFAULT_POLL_INTERVAL_MS = 25;

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasClass(el, className) {
  if (!el) {
    return false;
  }
  if (el.classList && typeof el.classList.contains === "function") {
    return el.classList.contains(className);
  }
  const raw = typeof el.className === "string" ? el.className : "";
  return raw.split(/\s+/).includes(className);
}

function queryAllSafe(root, selector) {
  if (!root || typeof root.querySelectorAll !== "function") {
    return [];
  }
  return Array.from(root.querySelectorAll(selector));
}

function createDomEvent(win, EventCtorName, type, init) {
  const Ctor = win?.[EventCtorName] ?? globalThis[EventCtorName];
  if (typeof Ctor === "function") {
    try {
      return new Ctor(type, init);
    } catch {
      // Fallback to base Event below.
    }
  }
  const BaseEvent = win?.Event ?? globalThis.Event;
  if (typeof BaseEvent === "function") {
    return new BaseEvent(type, init);
  }
  return { type, ...init };
}

function dispatchSafe(el, event) {
  if (!el || typeof el.dispatchEvent !== "function") {
    return true;
  }
  return el.dispatchEvent(event);
}

function setNativeInputOrTextareaValue(el, value, win, prototypeName) {
  const Proto = win?.[prototypeName]?.prototype ?? globalThis[prototypeName]?.prototype;
  const setter =
    Object.getOwnPropertyDescriptor(el, "value")?.set ??
    (Proto ? Object.getOwnPropertyDescriptor(Proto, "value")?.set : null);

  if (typeof setter === "function") {
    setter.call(el, value);
  } else {
    el.value = value;
  }

  dispatchSafe(
    el,
    createDomEvent(win, "InputEvent", "input", {
      bubbles: true,
      composed: true,
      cancelable: true,
      inputType: "insertText",
      data: value,
    })
  );
  dispatchSafe(
    el,
    createDomEvent(win, "Event", "change", {
      bubbles: true,
      composed: true,
    })
  );
}

function blurElement(el, win) {
  if (!el) {
    return;
  }
  if (typeof el.blur === "function") {
    el.blur();
  } else {
    dispatchSafe(
      el,
      createDomEvent(win, "FocusEvent", "blur", {
        bubbles: false,
      })
    );
  }
  dispatchSafe(
    el,
    createDomEvent(win, "FocusEvent", "focusout", {
      bubbles: true,
    })
  );
}

function writeTextareaField(control, field, deps) {
  const { win = globalThis.window } = deps;
  control.focus?.();
  setNativeInputOrTextareaValue(control, field.value, win, "HTMLTextAreaElement");

  if (field.controlType === "autocomplete-textarea") {
    // Blur closes any AntD AutoComplete popup without bubbling Escape to the parent Modal.
    blurElement(control, win);
  }

  return {
    key: field.key,
    label: field.label,
    status: "filled",
    value: field.value,
  };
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

function isHiddenListboxAncestor(el, dropdownRoot) {
  let cur = el.parentElement ?? el.parentNode ?? null;
  while (cur && cur !== dropdownRoot) {
    if (
      cur.style?.display === "none" ||
      cur.style?.height === "0px" ||
      cur.style?.height === "0" ||
      cur.getAttribute?.("aria-hidden") === "true"
    ) {
      return true;
    }
    cur = cur.parentElement ?? cur.parentNode ?? null;
  }
  return false;
}

function findActiveDropdown(doc, win, searchInput) {
  const listboxId = searchInput?.getAttribute?.("aria-controls") || searchInput?.getAttribute?.("aria-owns");

  // Fast path: resolve the listbox by id instead of scanning every dropdown portal in the page
  // (AntD keeps closed dropdown portals mounted, so the page accumulates many of them).
  if (listboxId && typeof doc?.getElementById === "function") {
    const listbox = doc.getElementById(listboxId);
    const owner = listbox?.closest?.(".ant-select-dropdown") ?? null;
    if (owner && isElementVisible(owner, win)) {
      return owner;
    }
  }

  const dropdowns = queryAllSafe(doc.body ?? doc.documentElement, ".ant-select-dropdown");
  const visible = dropdowns.filter((dd) => isElementVisible(dd, win));
  if (visible.length === 0) {
    return null;
  }

  if (listboxId) {
    const matched = visible.find((dd) =>
      queryAllSafe(dd, "[id]").some((node) => node.id === listboxId)
    );
    if (matched) {
      return matched;
    }
  }

  return visible[visible.length - 1];
}

function getVisibleVirtualOptions(dropdown, win) {
  if (!dropdown) {
    return [];
  }
  const virtualOptions = queryAllSafe(dropdown, ".rc-virtual-list .ant-select-item-option");
  const candidates =
    virtualOptions.length > 0
      ? virtualOptions
      : queryAllSafe(dropdown, ".ant-select-item-option");

  // The dropdown itself already passed a computed-style visibility check. Per-option checks use
  // only attributes/inline styles (`win = null`), avoiding a forced style recalculation for every
  // option on every poll tick while React is rendering the list.
  return candidates.filter(
    (opt) =>
      !hasClass(opt, "ant-select-item-option-disabled") &&
      isElementVisible(opt, null) &&
      !isHiddenListboxAncestor(opt, dropdown)
  );
}

function getOptionLabel(opt) {
  const contentEl = opt.querySelector?.(".ant-select-item-option-content");
  return normalizeDomText(
    contentEl?.textContent || opt.getAttribute?.("title") || opt.textContent || ""
  );
}

function matchSelectOption(options, field) {
  const targetValue = normalizeDomText(field.value);
  if (!targetValue || options.length === 0) {
    return null;
  }

  // Read each option's label/title once per call instead of once per matching strategy.
  const entries = options.map((opt) => {
    const label = getOptionLabel(opt);
    return {
      opt,
      label,
      lowerLabel: label.toLowerCase(),
      title: normalizeDomText(opt.getAttribute?.("title") || ""),
    };
  });

  // 1. Doctor / code-bound exact disambiguation (e.g. VD01207 vs VD01772).
  if (field.matchCode) {
    const code = normalizeDomText(field.matchCode);
    const exactLabelMatch = entries.find((entry) => entry.label === targetValue);
    if (exactLabelMatch) {
      return exactLabelMatch.opt;
    }

    const codePrefixRegex = new RegExp(`^${escapeRegExp(code)}(?:\\s*-\\s*|\\s|$)`, "i");
    const codeMatch = entries.find((entry) => codePrefixRegex.test(entry.label));
    if (codeMatch) {
      return codeMatch.opt;
    }

    // Do NOT fall back to partial name match when code-based options exist,
    // preventing "VD01207 - Vũ Văn Cường" from resolving to "VD01772 - Vũ Văn Cường (B)".
    const anyCodedOption = entries.some((entry) => /^[A-Z0-9]+\s*-/i.test(entry.label));
    if (anyCodedOption) {
      return null;
    }
  }

  // 2. Exact match on normalized option text or title attribute.
  const exact = entries.find(
    (entry) => entry.label === targetValue || (entry.title && entry.title === targetValue)
  );
  if (exact) {
    return exact.opt;
  }

  // 3. Case-insensitive exact match.
  const targetLower = targetValue.toLowerCase();
  const ciExact = entries.find((entry) => entry.lowerLabel === targetLower);
  if (ciExact) {
    return ciExact.opt;
  }

  // 4. Optional fallback labels (e.g. shortened referral status option if HIS truncates label).
  if (Array.isArray(field.fallbackValues)) {
    for (const rawFallback of field.fallbackValues) {
      const fallback = normalizeDomText(rawFallback);
      if (!fallback) {
        continue;
      }
      const fallbackLower = fallback.toLowerCase();
      const matchedFallback =
        entries.find((entry) => entry.label === fallback) ??
        entries.find((entry) => entry.lowerLabel === fallbackLower);
      if (matchedFallback) {
        return matchedFallback.opt;
      }
    }
  }

  return null;
}

async function waitUntil(predicate, { sleep, timeoutMs, pollIntervalMs, signal }) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    if (signal?.aborted) {
      return { ok: false, aborted: true };
    }
    const result = predicate();
    if (result) {
      return { ok: true, value: result };
    }
    await sleep(pollIntervalMs);
  }
  return { ok: false, aborted: false };
}

function closeSelectDropdown(selectEl, searchInput, win) {
  const target = searchInput ?? selectEl;
  // Blur/focusout closes AntD Select portals without bubbling Escape to close the parent Modal.
  blurElement(target, win);
  const modalBody = selectEl?.closest?.(".ant-modal-body") ?? selectEl?.ownerDocument?.body;
  if (modalBody) {
    dispatchSafe(
      modalBody,
      createDomEvent(win, "MouseEvent", "mousedown", {
        bubbles: true,
        cancelable: true,
      })
    );
  }
}

async function openSelectAndFilter(selectEl, searchQuery, deps) {
  const {
    doc = globalThis.document,
    win = globalThis.window,
    sleep = defaultSleep,
    timeoutMs = DEFAULT_WAIT_TIMEOUT_MS,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    signal,
  } = deps;

  const selectorEl = selectEl.querySelector?.(".ant-select-selector") ?? selectEl;
  const searchInput = selectEl.querySelector?.(".ant-select-selection-search-input") ?? null;

  searchInput?.focus?.();
  dispatchSafe(
    selectorEl,
    createDomEvent(win, "MouseEvent", "mousedown", {
      bubbles: true,
      cancelable: true,
    })
  );

  let dropdownRes = await waitUntil(() => findActiveDropdown(doc, win, searchInput), {
    sleep,
    timeoutMs: Math.min(300, timeoutMs),
    pollIntervalMs,
    signal,
  });

  if (dropdownRes.aborted) {
    return { aborted: true };
  }

  if (!dropdownRes.ok) {
    dispatchSafe(
      searchInput ?? selectorEl,
      createDomEvent(win, "KeyboardEvent", "keydown", {
        key: "ArrowDown",
        code: "ArrowDown",
        keyCode: 40,
        bubbles: true,
        cancelable: true,
      })
    );
    dropdownRes = await waitUntil(() => findActiveDropdown(doc, win, searchInput), {
      sleep,
      timeoutMs,
      pollIntervalMs,
      signal,
    });
  }

  if (dropdownRes.aborted) {
    return { aborted: true };
  }
  if (!dropdownRes.ok) {
    return { dropdown: null, searchInput };
  }

  const dropdown = dropdownRes.value;
  if (searchInput && !searchInput.readOnly && !searchInput.disabled && searchQuery) {
    setNativeInputOrTextareaValue(searchInput, searchQuery, win, "HTMLInputElement");
    // Allow React / rc-virtual-list microtask or render tick to filter items.
    await sleep(pollIntervalMs);
  }

  return { dropdown, searchInput, aborted: Boolean(signal?.aborted) };
}

function triggerOptionClick(optionEl, win) {
  dispatchSafe(
    optionEl,
    createDomEvent(win, "MouseEvent", "mousedown", {
      bubbles: true,
      cancelable: true,
    })
  );
  dispatchSafe(
    optionEl,
    createDomEvent(win, "MouseEvent", "mouseup", {
      bubbles: true,
      cancelable: true,
    })
  );
  if (typeof optionEl.click === "function") {
    optionEl.click();
  } else {
    dispatchSafe(
      optionEl,
      createDomEvent(win, "MouseEvent", "click", {
        bubbles: true,
        cancelable: true,
      })
    );
  }
}

async function writeSingleSelectField(selectEl, field, deps) {
  const {
    doc = globalThis.document,
    win = globalThis.window,
    sleep = defaultSleep,
    timeoutMs = DEFAULT_WAIT_TIMEOUT_MS,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    signal,
  } = deps;

  const query = field.searchQuery || field.value;
  const opened = await openSelectAndFilter(selectEl, query, deps);
  if (opened.aborted) {
    return { key: field.key, label: field.label, status: "aborted" };
  }
  if (!opened.dropdown) {
    return {
      key: field.key,
      label: field.label,
      status: "warning",
      code: "DROPDOWN_NOT_OPENED",
      message: `Không mở được danh sách chọn cho "${field.label}".`,
    };
  }

  const matchedRes = await waitUntil(
    () => {
      const dd = findActiveDropdown(doc, win, opened.searchInput) ?? opened.dropdown;
      const options = getVisibleVirtualOptions(dd, win);
      return matchSelectOption(options, field);
    },
    { sleep, timeoutMs, pollIntervalMs, signal }
  );

  if (matchedRes.aborted) {
    closeSelectDropdown(selectEl, opened.searchInput, win);
    return { key: field.key, label: field.label, status: "aborted" };
  }

  if (!matchedRes.ok) {
    closeSelectDropdown(selectEl, opened.searchInput, win);
    return {
      key: field.key,
      label: field.label,
      status: "warning",
      code: "MISSING_OPTION",
      message: `Không tìm thấy lựa chọn "${field.value}" trong mục "${field.label}".`,
    };
  }

  const matchedOption = matchedRes.value;
  const selectedText = getOptionLabel(matchedOption);
  triggerOptionClick(matchedOption, win);

  await waitUntil(
    () => {
      const dd = findActiveDropdown(doc, win, opened.searchInput);
      const current = readControlOccupancy(selectEl, "select-single");
      return !dd || current.text === selectedText;
    },
    { sleep, timeoutMs: Math.min(500, timeoutMs), pollIntervalMs, signal }
  );

  if (findActiveDropdown(doc, win, opened.searchInput)) {
    closeSelectDropdown(selectEl, opened.searchInput, win);
  }

  return {
    key: field.key,
    label: field.label,
    status: "filled",
    value: selectedText,
  };
}

function getMultiTagItems(selectEl) {
  const selectorEl = selectEl.querySelector?.(".ant-select-selector") ?? selectEl;
  return queryAllSafe(selectorEl, ".ant-select-selection-item").map((itemEl) => {
    const contentEl = itemEl.querySelector?.(".ant-select-selection-item-content");
    const text = normalizeDomText(
      contentEl?.textContent || itemEl.getAttribute?.("title") || itemEl.textContent || ""
    );
    const removeBtn = itemEl.querySelector?.(".ant-select-selection-item-remove") ?? null;
    return { itemEl, text, removeBtn };
  });
}

async function writeMultiSelectField(selectEl, field, mode, deps) {
  const {
    doc = globalThis.document,
    win = globalThis.window,
    sleep = defaultSleep,
    timeoutMs = DEFAULT_WAIT_TIMEOUT_MS,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    signal,
  } = deps;

  const targetValue = normalizeDomText(field.value);
  let tags = getMultiTagItems(selectEl);

  if (mode === AUTOFILL_MODES.FILL_EMPTY_ONLY && tags.length > 0) {
    return {
      key: field.key,
      label: field.label,
      status: "skipped",
      reason: "occupied",
    };
  }

  if (mode === AUTOFILL_MODES.OVERWRITE_ALL) {
    let keptTargetTag = false;
    const staleTags = tags.filter((tag) => {
      if (tag.text === targetValue && !keptTargetTag) {
        keptTargetTag = true;
        return false;
      }
      return true;
    });
    for (const stale of staleTags) {
      if (signal?.aborted) {
        return { key: field.key, label: field.label, status: "aborted" };
      }
      if (!stale.removeBtn) {
        continue;
      }
      dispatchSafe(
        stale.removeBtn,
        createDomEvent(win, "MouseEvent", "mousedown", {
          bubbles: true,
          cancelable: true,
        })
      );
      if (typeof stale.removeBtn.click === "function") {
        stale.removeBtn.click();
      } else {
        dispatchSafe(
          stale.removeBtn,
          createDomEvent(win, "MouseEvent", "click", {
            bubbles: true,
            cancelable: true,
          })
        );
      }

      const removedRes = await waitUntil(
        () => !getMultiTagItems(selectEl).some((cur) => cur.itemEl === stale.itemEl),
        { sleep, timeoutMs: Math.min(800, timeoutMs), pollIntervalMs, signal }
      );
      if (removedRes.aborted) {
        return { key: field.key, label: field.label, status: "aborted" };
      }
    }

    tags = getMultiTagItems(selectEl);
    if (tags.some((tag) => tag.text === targetValue)) {
      return {
        key: field.key,
        label: field.label,
        status: "filled",
        value: targetValue,
        keptExisting: true,
      };
    }
  }

  const query = field.searchQuery || field.value;
  const opened = await openSelectAndFilter(selectEl, query, deps);
  if (opened.aborted) {
    return { key: field.key, label: field.label, status: "aborted" };
  }
  if (!opened.dropdown) {
    return {
      key: field.key,
      label: field.label,
      status: "warning",
      code: "DROPDOWN_NOT_OPENED",
      message: `Không mở được danh sách chọn cho "${field.label}".`,
    };
  }

  const matchedRes = await waitUntil(
    () => {
      const dd = findActiveDropdown(doc, win, opened.searchInput) ?? opened.dropdown;
      const options = getVisibleVirtualOptions(dd, win);
      return matchSelectOption(options, field);
    },
    { sleep, timeoutMs, pollIntervalMs, signal }
  );

  if (matchedRes.aborted) {
    closeSelectDropdown(selectEl, opened.searchInput, win);
    return { key: field.key, label: field.label, status: "aborted" };
  }

  if (!matchedRes.ok) {
    closeSelectDropdown(selectEl, opened.searchInput, win);
    return {
      key: field.key,
      label: field.label,
      status: "warning",
      code: "MISSING_OPTION",
      message: `Không tìm thấy lựa chọn "${field.value}" trong mục "${field.label}".`,
    };
  }

  const matchedOption = matchedRes.value;
  const selectedText = getOptionLabel(matchedOption);
  triggerOptionClick(matchedOption, win);

  await waitUntil(
    () => getMultiTagItems(selectEl).some((tag) => tag.text === selectedText),
    { sleep, timeoutMs: Math.min(600, timeoutMs), pollIntervalMs, signal }
  );

  // AntD multi-select keeps dropdown open after picking an item; close it before moving on.
  closeSelectDropdown(selectEl, opened.searchInput, win);

  return {
    key: field.key,
    label: field.label,
    status: "filled",
    value: selectedText,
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

  const deps = { doc, win, sleep, timeoutMs, pollIntervalMs, signal };
  const results = [];
  const warnings = [];
  let filledCount = 0;
  let skippedCount = 0;
  let expandedOtherInfo = false;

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

    // Re-verify modal remains open during sequential async steps.
    const activeModal = findDischargeModal({ doc, win });
    if (!activeModal) {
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
      await ensureSectionExpanded(activeModal.modalContent, field.section, deps);
      expandedOtherInfo = true;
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

    const control =
      inspection.controlsByKey?.[field.key] ??
      locateFieldControl(activeModal.modalContent, field);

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
