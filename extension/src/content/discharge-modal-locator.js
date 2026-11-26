import { DISCHARGE_FIELD_SPECS } from "../shared/discharge-domain.js";

const DEFAULT_EXPAND_TIMEOUT_MS = 1500;
const DEFAULT_POLL_INTERVAL_MS = 25;

/**
 * Normalizes whitespace (including non-breaking and zero-width spaces) to single spaces.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeDomText(value) {
  if (typeof value !== "string") {
    return "";
  }
  return value.replace(/[\s\u00a0\u200b]+/g, " ").trim();
}

function normalizeLabelText(value) {
  return normalizeDomText(value).replace(/\s*[:：]\s*$/, "").trim();
}

function stripTrailingAsterisk(label) {
  return normalizeLabelText(label).replace(/\s*\*+\s*$/, "").trim();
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

/**
 * Checks whether a DOM element is actively visible (not hidden via inline styles,
 * computed styles, `hidden` attribute, or AntD hidden helper classes).
 *
 * @param {Element | null | undefined} el
 * @param {Window} [win]
 * @returns {boolean}
 */
export function isElementVisible(el, win = globalThis.window) {
  if (!el) {
    return false;
  }
  if (el.hidden === true || el.getAttribute?.("aria-hidden") === "true") {
    return false;
  }
  if (
    hasClass(el, "ant-modal-wrap-hidden") ||
    hasClass(el, "ant-select-dropdown-hidden") ||
    hasClass(el, "ant-collapse-content-inactive")
  ) {
    return false;
  }
  if (el.style?.display === "none" || el.style?.visibility === "hidden") {
    return false;
  }
  if (typeof win?.getComputedStyle === "function") {
    try {
      const computed = win.getComputedStyle(el);
      if (computed?.display === "none" || computed?.visibility === "hidden") {
        return false;
      }
    } catch {
      // Ignore getComputedStyle errors on detached/stub nodes.
    }
  }
  return true;
}

function queryAllSafe(root, selector) {
  if (!root || typeof root.querySelectorAll !== "function") {
    return [];
  }
  return Array.from(root.querySelectorAll(selector));
}

function isInsideControlOrIgnored(el, root) {
  let cur = el;
  while (cur && cur !== root) {
    const tag = String(cur.tagName || "").toUpperCase();
    if (
      tag === "TEXTAREA" ||
      tag === "INPUT" ||
      tag === "BUTTON" ||
      tag === "SVG" ||
      cur.getAttribute?.("contenteditable") === "true" ||
      cur.getAttribute?.("contenteditable") === "" ||
      hasClass(cur, "ant-select") ||
      hasClass(cur, "ant-select-dropdown") ||
      hasClass(cur, "ant-modal-footer")
    ) {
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

function findDeepestLabelElement(searchRoot, targetLabel) {
  const normalizedTarget = normalizeLabelText(targetLabel);
  const strippedTarget = stripTrailingAsterisk(targetLabel);
  const candidates = queryAllSafe(searchRoot, "*");

  let bestExact = null;
  let bestExactDepth = -1;
  let bestLoose = null;
  let bestLooseDepth = -1;

  const getDepth = (el) => {
    let depth = 0;
    let cur = el;
    while (cur && cur !== searchRoot) {
      depth += 1;
      cur = cur.parentElement ?? cur.parentNode ?? null;
    }
    return depth;
  };

  for (const el of candidates) {
    if (isInsideControlOrIgnored(el, searchRoot)) {
      continue;
    }
    const text = normalizeLabelText(el.textContent);
    if (!text) {
      continue;
    }
    const depth = getDepth(el);
    if (text === normalizedTarget) {
      if (depth >= bestExactDepth) {
        bestExact = el;
        bestExactDepth = depth;
      }
      continue;
    }
    if (
      text.toLowerCase() === normalizedTarget.toLowerCase() ||
      stripTrailingAsterisk(text).toLowerCase() === strippedTarget.toLowerCase()
    ) {
      if (depth >= bestLooseDepth) {
        bestLoose = el;
        bestLooseDepth = depth;
      }
    }
  }

  return bestExact ?? bestLoose;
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
    default:
      return [];
  }
}

function pickFollowingControl(labelEl, candidates, scope) {
  if (candidates.length === 0) {
    return null;
  }
  if (candidates.length === 1) {
    return candidates[0];
  }

  // Prefer the first control that follows labelEl in document order.
  if (typeof labelEl.compareDocumentPosition === "function") {
    const following = candidates.find(
      (ctrl) => (labelEl.compareDocumentPosition(ctrl) & 4) !== 0
    );
    if (following) {
      return following;
    }
  }

  const allNodes = queryAllSafe(scope, "*");
  const labelIndex = allNodes.indexOf(labelEl);
  if (labelIndex !== -1) {
    const following = candidates.find((ctrl) => allNodes.indexOf(ctrl) > labelIndex);
    if (following) {
      return following;
    }
  }

  return candidates[0];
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
    if (queryAllSafe(sibling, ".ant-select, textarea, [contenteditable='true']").length > 0) {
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

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

  const labelEl = findDeepestLabelElement(searchRoot, spec.label);
  if (labelEl) {
    return resolveControlFromLabel(labelEl, searchRoot, spec.controlType);
  }

  // Fallback to full modalContent if section wrapper didn't contain the label text.
  if (searchRoot !== modalContent) {
    const fallbackLabel = findDeepestLabelElement(modalContent, spec.label);
    if (fallbackLabel) {
      return resolveControlFromLabel(fallbackLabel, modalContent, spec.controlType);
    }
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
    case "autocomplete-textarea": {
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

  const controlsByKey = {};
  const fieldStates = {};
  const occupiedFields = [];
  const emptyFields = [];
  const missingControls = [];

  for (const spec of DISCHARGE_FIELD_SPECS) {
    const control = locateFieldControl(modal.modalContent, spec);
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
