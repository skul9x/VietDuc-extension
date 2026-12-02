import { DISCHARGE_FIELD_SPECS } from "../shared/discharge-domain.js";
import {
  buildLabelIndex,
  defaultSleep,
  hasClass,
  isElementVisible,
  normalizeDomText,
  normalizeLabelText,
  pickFollowingControl,
  queryAllSafe,
  stripTrailingAsterisk,
} from "./antd-dom-helpers.js";

export { isElementVisible, normalizeDomText };

const DEFAULT_EXPAND_TIMEOUT_MS = 1500;
const DEFAULT_POLL_INTERVAL_MS = 25;

function isWithinScope(el, scope) {
  let cur = el;
  while (cur) {
    if (cur === scope) {
      return true;
    }
    cur = cur.parentElement ?? cur.parentNode ?? null;
  }
  return false;
}

function extractDischargeModalTitle(modalWrap) {
  const titleEl = modalWrap.querySelector?.(".ant-modal-title");
  if (titleEl) {
    const text = normalizeDomText(titleEl.textContent);
    if (text.toLowerCase().startsWith("thông tin ra viện")) {
      return "Thông tin ra viện";
    }
  }

  const headerEl = modalWrap.querySelector?.(".ant-modal-header");
  if (!headerEl) {
    return null;
  }

  const headerText = normalizeDomText(headerEl.textContent);
  if (headerText.toLowerCase().startsWith("thông tin ra viện")) {
    return "Thông tin ra viện";
  }

  const childNodes = queryAllSafe(headerEl, "b, strong, .title, span, div, h1, h2, h3, h4");
  for (const node of childNodes) {
    if (normalizeDomText(node.textContent).toLowerCase() === "thông tin ra viện") {
      return "Thông tin ra viện";
    }
  }

  return null;
}

/**
 * Finds the active, visible `"Thông tin ra viện"` Ant Design modal wrap.
 * Distinguishes it from closed `.ant-modal-wrap` nodes and decoy modals such as `"Kết thúc điều trị"`.
 *
 * @param {{ doc?: Document, win?: Window }} [deps]
 * @returns {{ modalWrap: Element, modalContent: Element, titleText: string } | null}
 */
export function findDischargeModal({
  doc = globalThis.document,
  win = globalThis.window,
} = {}) {
  if (!doc) {
    return null;
  }

  const wraps = queryAllSafe(doc, ".ant-modal-wrap");
  for (const modalWrap of wraps) {
    if (!isElementVisible(modalWrap, win)) {
      continue;
    }

    const modalNode = modalWrap.querySelector?.(".ant-modal") ?? modalWrap;
    if (modalNode !== modalWrap && !isElementVisible(modalNode, win)) {
      continue;
    }

    const titleText = extractDischargeModalTitle(modalWrap);
    if (!titleText) {
      continue;
    }

    const modalContent =
      modalWrap.querySelector?.(".ant-modal-body") ??
      modalWrap.querySelector?.(".ant-modal-content") ??
      modalWrap;

    return {
      modalWrap,
      modalContent,
      titleText,
    };
  }

  return null;
}

function findLabelInIndex(labelIndex, targetLabel) {
  if (!labelIndex || !targetLabel) {
    return null;
  }
  const normalizedTarget = normalizeLabelText(targetLabel);
  if (!normalizedTarget) {
    return null;
  }

  const exactHit = labelIndex.exactMap?.get(normalizedTarget);
  if (exactHit?.el) {
    return exactHit.el;
  }

  const lowerHit = labelIndex.foldedMap?.get(normalizedTarget.toLowerCase());
  if (lowerHit?.el) {
    return lowerHit.el;
  }

  const strippedLower = stripTrailingAsterisk(normalizedTarget).toLowerCase();
  const foldedHit = labelIndex.foldedMap?.get(strippedLower);
  return foldedHit?.el ?? null;
}

/**
 * Resolves a single field control in O(1) using a pre-built `LabelIndex`.
 *
 * @param {{ exactMap: Map, foldedMap: Map }} labelIndex
 * @param {Element} searchRoot
 * @param {{ key: string, label: string, controlType: string }} spec
 * @returns {Element | null}
 */
export function locateFieldControlFromIndex(labelIndex, searchRoot, spec) {
  if (!labelIndex || !searchRoot || !spec) {
    return null;
  }
  const labelEl = findLabelInIndex(labelIndex, spec.label);
  if (!labelEl || !isWithinScope(labelEl, searchRoot)) {
    return null;
  }
  return resolveControlFromLabel(labelEl, searchRoot, spec.controlType);
}

function findMatchingControls(scope, controlType) {
  if (!scope) {
    return [];
  }

  switch (controlType) {
    case "textarea": {
      const candidates = queryAllSafe(scope, "textarea");
      return candidates.filter((el) => !hasClass(el, "ant-select-selection-search-input"));
    }
    case "autocomplete-textarea": {
      const searchTextareas = queryAllSafe(scope, "textarea.ant-select-selection-search-input");
      if (searchTextareas.length > 0) {
        return searchTextareas;
      }
      return queryAllSafe(scope, ".ant-select-auto-complete textarea, textarea").filter(
        (el) => String(el.tagName || "").toUpperCase() === "TEXTAREA"
      );
    }
    case "contenteditable": {
      return queryAllSafe(scope, '[contenteditable="true"], [contenteditable=""]');
    }
    case "select-single": {
      return queryAllSafe(scope, ".ant-select").filter(
        (el) => !hasClass(el, "ant-select-multiple") && !hasClass(el, "ant-select-auto-complete")
      );
    }
    case "select-multiple": {
      return queryAllSafe(scope, ".ant-select.ant-select-multiple");
    }
    case "dateTime": {
      const pickerInputs = queryAllSafe(scope, ".ant-picker-input > input, .ant-picker input");
      if (pickerInputs.length > 0) {
        return pickerInputs;
      }
      return queryAllSafe(scope, "input").filter(
        (el) => !hasClass(el, "ant-select-selection-search-input")
      );
    }
    default:
      return [];
  }
}

function resolveControlFromLabel(labelEl, searchRoot, controlType) {
  if (!labelEl) {
    return null;
  }

  // Check immediate following sibling elements first for flat sibling layouts.
  let sibling = labelEl.nextElementSibling ?? null;
  while (sibling) {
    if (isControlElement(sibling, controlType)) {
      return sibling;
    }
    const nested = findMatchingControls(sibling, controlType);
    if (nested.length > 0) {
      return nested[0];
    }
    if (sibling.children?.length === 0 && normalizeDomText(sibling.textContent)) {
      break;
    }
    if (queryAllSafe(sibling, ".ant-select, .ant-picker, textarea, [contenteditable='true']").length > 0) {
      break;
    }
    sibling = sibling.nextElementSibling ?? null;
  }

  // Walk upward through enclosing containers until the paired control is found.
  let scope = labelEl.parentElement ?? labelEl.parentNode ?? null;
  while (scope) {
    const matches = findMatchingControls(scope, controlType);
    if (matches.length === 1) {
      return matches[0];
    }
    if (matches.length > 1) {
      return pickFollowingControl(labelEl, matches, scope);
    }
    if (scope === searchRoot) {
      break;
    }
    scope = scope.parentElement ?? scope.parentNode ?? null;
  }

  return null;
}

function isControlElement(el, controlType) {
  if (!el) {
    return false;
  }
  const tag = String(el.tagName || "").toUpperCase();
  switch (controlType) {
    case "textarea":
      return tag === "TEXTAREA" && !hasClass(el, "ant-select-selection-search-input");
    case "autocomplete-textarea":
      return tag === "TEXTAREA" && hasClass(el, "ant-select-selection-search-input");
    case "contenteditable":
      return (
        el.getAttribute?.("contenteditable") === "true" ||
        el.getAttribute?.("contenteditable") === ""
      );
    case "select-single":
      return (
        hasClass(el, "ant-select") &&
        !hasClass(el, "ant-select-multiple") &&
        !hasClass(el, "ant-select-auto-complete")
      );
    case "select-multiple":
      return hasClass(el, "ant-select") && hasClass(el, "ant-select-multiple");
    case "dateTime":
      return tag === "INPUT" && !hasClass(el, "ant-select-selection-search-input");
    default:
      return false;
  }
}

/**
 * Locates the `"Thông tin khác"` `.ant-collapse` section inside the modal.
 *
 * @param {Element} modalContent
 * @param {string} [sectionTitle]
 * @returns {{ item: Element | null, header: Element, content: Element | null, isExpanded: boolean } | null}
 */
export function findCollapseSection(modalContent, sectionTitle = "Thông tin khác") {
  if (!modalContent) {
    return null;
  }
  const normalizedTarget = normalizeDomText(sectionTitle).toLowerCase();
  const headers = queryAllSafe(modalContent, ".ant-collapse-header");
  const header = headers.find((el) =>
    normalizeDomText(el.textContent).toLowerCase().includes(normalizedTarget)
  );
  if (!header) {
    return null;
  }

  const item =
    header.closest?.(".ant-collapse-item") ?? header.parentElement ?? header.parentNode ?? null;
  const content = item?.querySelector?.(".ant-collapse-content") ?? null;
  const ariaExpanded = header.getAttribute?.("aria-expanded");
  const isExpanded =
    ariaExpanded === "true"
      ? true
      : ariaExpanded === "false"
        ? false
        : hasClass(item, "ant-collapse-item-active");

  return {
    item,
    header,
    content,
    isExpanded,
  };
}

/**
 * Ensures a collapsible `.ant-collapse` section (such as `"Thông tin khác"`) is expanded
 * and waits for its child controls to mount/become visible.
 *
 * @param {Element} modalContent
 * @param {string} [sectionTitle]
 * @param {{ sleep?: (ms: number) => Promise<void>, timeoutMs?: number, pollIntervalMs?: number, signal?: AbortSignal, win?: Window }} [deps]
 */
export async function ensureSectionExpanded(
  modalContent,
  sectionTitle = "Thông tin khác",
  deps = {}
) {
  const {
    sleep = defaultSleep,
    timeoutMs = DEFAULT_EXPAND_TIMEOUT_MS,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    signal,
    win = globalThis.window,
  } = deps;

  const section = findCollapseSection(modalContent, sectionTitle);
  if (!section) {
    return { found: false, expanded: false, alreadyExpanded: false };
  }

  if (section.isExpanded) {
    return { found: true, expanded: true, alreadyExpanded: true, section };
  }

  if (signal?.aborted) {
    return { found: true, expanded: false, aborted: true, section };
  }

  section.header.click?.();

  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    if (signal?.aborted) {
      return { found: true, expanded: false, aborted: true, section };
    }
    const updated = findCollapseSection(modalContent, sectionTitle);
    const contentVisible = !updated?.content || isElementVisible(updated.content, win);
    if (updated?.isExpanded && contentVisible) {
      return { found: true, expanded: true, alreadyExpanded: false, section: updated };
    }
    await sleep(pollIntervalMs);
  }

  const finalSection = findCollapseSection(modalContent, sectionTitle);
  return {
    found: true,
    expanded: Boolean(finalSection?.isExpanded),
    alreadyExpanded: false,
    section: finalSection,
  };
}

/**
 * Locates a single field control inside the active modal by its Vietnamese label spec.
 *
 * @param {Element} modalContent
 * @param {{ key: string, label: string, controlType: string, section?: string | null }} spec
 * @returns {Element | null}
 */
export function locateFieldControl(modalContent, spec) {
  if (!modalContent || !spec) {
    return null;
  }

  let searchRoot = modalContent;
  if (spec.section) {
    const section = findCollapseSection(modalContent, spec.section);
    if (section?.content) {
      searchRoot = section.content;
    } else if (section?.item) {
      searchRoot = section.item;
    }
  }

  const sectionIndex = buildLabelIndex(searchRoot, {
    includeFolded: true,
    collectTexts: false,
  });
  const direct = locateFieldControlFromIndex(sectionIndex, searchRoot, spec);
  if (direct) {
    return direct;
  }

  // Fallback to full modalContent if section wrapper didn't contain the label text.
  if (searchRoot !== modalContent) {
    const fullIndex = buildLabelIndex(modalContent, {
      includeFolded: true,
      collectTexts: false,
    });
    return locateFieldControlFromIndex(fullIndex, modalContent, spec);
  }

  return null;
}

/**
 * Reads the current value and occupancy status of a located HIS modal control.
 *
 * @param {Element | null} control
 * @param {string} controlType
 * @returns {{ isEmpty: boolean, text: string, tags?: string[] }}
 */
export function readControlOccupancy(control, controlType) {
  if (!control) {
    return { isEmpty: true, text: "" };
  }

  switch (controlType) {
    case "textarea":
    case "autocomplete-textarea":
    case "dateTime": {
      const text = normalizeDomText(String(control.value ?? ""));
      return { isEmpty: text.length === 0, text };
    }
    case "contenteditable": {
      const text = normalizeDomText(String(control.textContent ?? ""));
      return { isEmpty: text.length === 0, text };
    }
    case "select-single": {
      const selectorEl = control.querySelector?.(".ant-select-selector") ?? control;
      const itemEl = selectorEl.querySelector?.(".ant-select-selection-item");
      const text = normalizeDomText(
        itemEl?.textContent || itemEl?.getAttribute?.("title") || ""
      );
      return { isEmpty: text.length === 0, text };
    }
    case "select-multiple": {
      const selectorEl = control.querySelector?.(".ant-select-selector") ?? control;
      const itemEls = queryAllSafe(selectorEl, ".ant-select-selection-item");
      const tags = [];
      for (const itemEl of itemEls) {
        const contentEl = itemEl.querySelector?.(".ant-select-selection-item-content");
        const rawText = contentEl
          ? contentEl.textContent
          : itemEl.getAttribute?.("title") || itemEl.textContent;
        const cleaned = normalizeDomText(rawText);
        if (cleaned) {
          tags.push(cleaned);
        }
      }
      return {
        isEmpty: tags.length === 0,
        text: tags.join(", "),
        tags,
      };
    }
    default:
      return { isEmpty: true, text: "" };
  }
}

/**
 * Inspects the active `"Thông tin ra viện"` modal and reports which of the 13 target fields
 * already hold non-empty values. Expands `"Thông tin khác"` automatically if collapsed so
 * doctor fields are also inspected accurately.
 *
 * @param {{
 *   doc?: Document,
 *   win?: Window,
 *   expandCollapsedSections?: boolean,
 *   sleep?: (ms: number) => Promise<void>,
 *   timeoutMs?: number,
 *   pollIntervalMs?: number,
 *   signal?: AbortSignal
 * }} [deps]
 */
export async function inspectDischargeModalOccupancy(deps = {}) {
  const {
    doc = globalThis.document,
    win = globalThis.window,
    expandCollapsedSections = true,
    signal,
  } = deps;

  if (signal?.aborted) {
    return {
      ok: false,
      code: "ABORTED",
      message: "Đã hủy kiểm tra modal.",
      occupiedFields: [],
      emptyFields: [],
      missingControls: [],
      hasOccupiedFields: false,
    };
  }

  const modal = findDischargeModal({ doc, win });
  if (!modal) {
    return {
      ok: false,
      code: "MODAL_NOT_OPEN",
      message: "Vui lòng mở cửa sổ Thông tin ra viện trước khi điền.",
      occupiedFields: [],
      emptyFields: [],
      missingControls: [],
      hasOccupiedFields: false,
    };
  }

  if (expandCollapsedSections) {
    await ensureSectionExpanded(modal.modalContent, "Thông tin khác", deps);
    if (signal?.aborted) {
      return {
        ok: false,
        code: "ABORTED",
        message: "Đã hủy kiểm tra modal.",
        occupiedFields: [],
        emptyFields: [],
        missingControls: [],
        hasOccupiedFields: false,
      };
    }
  }

  // Index modalContent once after expanding collapsible sections (O(N) vs 14x full scans).
  const modalLabelIndex = buildLabelIndex(modal.modalContent, {
    skipHidden: true,
    includeFolded: true,
    collectTexts: false,
  });
  const sectionRootCache = new Map();
  const getSectionRoot = (sectionName) => {
    if (!sectionName) {
      return modal.modalContent;
    }
    if (sectionRootCache.has(sectionName)) {
      return sectionRootCache.get(sectionName);
    }
    const section = findCollapseSection(modal.modalContent, sectionName);
    const resolved = section?.content ?? section?.item ?? modal.modalContent;
    sectionRootCache.set(sectionName, resolved);
    return resolved;
  };

  const controlsByKey = {};
  const fieldStates = {};
  const occupiedFields = [];
  const emptyFields = [];
  const missingControls = [];

  for (const spec of DISCHARGE_FIELD_SPECS) {
    const searchRoot = getSectionRoot(spec.section);
    let control = locateFieldControlFromIndex(modalLabelIndex, searchRoot, spec);
    if (!control && searchRoot !== modal.modalContent) {
      control = locateFieldControlFromIndex(modalLabelIndex, modal.modalContent, spec);
    }
    if (!control) {
      missingControls.push({
        key: spec.key,
        label: spec.label,
        index: spec.index,
        controlType: spec.controlType,
      });
      fieldStates[spec.key] = {
        ...spec,
        found: false,
        isEmpty: true,
        text: "",
        tags: [],
      };
      continue;
    }

    controlsByKey[spec.key] = control;
    const occupancy = readControlOccupancy(control, spec.controlType);
    const state = {
      ...spec,
      found: true,
      isEmpty: occupancy.isEmpty,
      text: occupancy.text,
      tags: occupancy.tags ?? [],
    };
    fieldStates[spec.key] = state;

    if (occupancy.isEmpty) {
      emptyFields.push(state);
    } else {
      occupiedFields.push(state);
    }
  }

  return {
    ok: true,
    modal,
    controlsByKey,
    fieldStates,
    occupiedFields,
    emptyFields,
    missingControls,
    hasOccupiedFields: occupiedFields.length > 0,
  };
}
