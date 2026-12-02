import { CONSULTATION_FIELD_SPECS } from "../shared/consultation-domain.js";
import {
  getMultiTagItems,
  hasClass,
  isElementVisible,
  normalizeConsultationLabel,
  normalizeDomText,
  pickFollowingControl,
  queryAllSafe,
  readSingleSelectText,
} from "./antd-dom-helpers.js";

const EXTENSION_ROOT_IDS = new Set([
  "his-surgery-helper-root",
  "his-discharge-conflict-root",
]);

const MODAL_CONSULTATION_MARKERS = [
  "loai hoi chan",
  "cap hoi chan",
  "tien luong",
  "tom tat tinh trang truoc mo",
  "hinh anh x-quang",
  "du kien phuong phap phau thuat",
  "y kien thong qua duyet mo",
  "bien ban hoi chan",
  "moi khoa hoi chan",
  "phau thuat vien chinh",
  "loai pt",
];

const PAGE_CONSULTATION_MARKERS = [
  "loai hoi chan",
  "cap hoi chan",
  "tien luong",
  "moi khoa hoi chan",
  "tom tat tinh trang truoc mo",
  "du kien phuong phap phau thuat",
  "chu tri",
  "thu ky",
  "hinh anh x-quang",
  "loai pt",
  "phau thuat vien chinh",
  "chan doan truoc phau thuat",
  "xet nghiem",
];

function isExtensionHost(el) {
  return Boolean(el && EXTENSION_ROOT_IDS.has(el.id));
}

function isInsideExtensionHost(el) {
  let cur = el;
  while (cur) {
    if (isExtensionHost(cur)) {
      return true;
    }
    cur = cur.parentElement ?? cur.parentNode ?? null;
  }
  return false;
}

function isInsideModalWrap(el, stopAt) {
  let cur = el;
  while (cur && cur !== stopAt) {
    if (hasClass(cur, "ant-modal-wrap")) {
      return true;
    }
    cur = cur.parentElement ?? cur.parentNode ?? null;
  }
  return false;
}

function isInsideControlOrIgnored(el, root) {
  let cur = el;
  while (cur && cur !== root) {
    if (isExtensionHost(cur)) {
      return true;
    }
    const tag = String(cur.tagName || "").toUpperCase();
    if (
      tag === "TEXTAREA" ||
      tag === "INPUT" ||
      tag === "BUTTON" ||
      tag === "SVG" ||
      tag === "SCRIPT" ||
      tag === "STYLE" ||
      cur.getAttribute?.("contenteditable") === "true" ||
      cur.getAttribute?.("contenteditable") === "" ||
      hasClass(cur, "ant-select") ||
      hasClass(cur, "ant-select-dropdown") ||
      hasClass(cur, "ant-picker") ||
      hasClass(cur, "ant-picker-dropdown") ||
      hasClass(cur, "ant-modal-footer")
    ) {
      return true;
    }
    cur = cur.parentElement ?? cur.parentNode ?? null;
  }
  return false;
}

function collectNormalizedLabels(root, { excludeModals = false, win = globalThis.window } = {}) {
  const results = [];
  const all = queryAllSafe(root, "*");
  for (const el of all) {
    if (isInsideExtensionHost(el) || isInsideControlOrIgnored(el, root)) {
      continue;
    }
    if (excludeModals && isInsideModalWrap(el, root)) {
      continue;
    }
    if (!isElementVisible(el, win)) {
      continue;
    }
    const normalized = normalizeConsultationLabel(el.textContent);
    if (normalized) {
      results.push(normalized);
    }
  }
  return results;
}

function countMatchedMarkers(normalizedTexts, markers) {
  if (!Array.isArray(normalizedTexts) || normalizedTexts.length === 0) {
    return 0;
  }
  const matched = new Set();
  for (const marker of markers) {
    for (const text of normalizedTexts) {
      if (text === marker || text.includes(marker)) {
        matched.add(marker);
        break;
      }
    }
  }
  return matched.size;
}

/**
 * Locates the active HIS Consultation (`Biên bản hội chẩn`) form container,
 * prioritizing open Ant Design modal overlays before standalone route page forms,
 * while ignoring extension Shadow DOM hosts (`#his-surgery-helper-root`, `#his-discharge-conflict-root`).
 *
 * Accepts either `(doc)` or `({ doc, win })`.
 *
 * @param {Document | { doc?: Document, win?: Window }} [docOrOptions]
 * @returns {{ container: Element, mode: "modal" | "page" } | null}
 */
export function findConsultationContainer(docOrOptions = globalThis.document) {
  let doc = globalThis.document;
  let win = globalThis.window;

  if (docOrOptions && typeof docOrOptions === "object") {
    if ("doc" in docOrOptions || "win" in docOrOptions) {
      doc = docOrOptions.doc ?? globalThis.document;
      win = docOrOptions.win ?? globalThis.window;
    } else {
      doc = docOrOptions;
    }
  }

  if (!doc) {
    return null;
  }

  // Priority 1: Active visible AntD modal overlay
  const modalWraps = queryAllSafe(doc, ".ant-modal-wrap");
  for (const modalWrap of modalWraps) {
    if (isInsideExtensionHost(modalWrap) || !isElementVisible(modalWrap, win)) {
      continue;
    }
    const modalNode = modalWrap.querySelector?.(".ant-modal") ?? modalWrap;
    if (modalNode !== modalWrap && !isElementVisible(modalNode, win)) {
      continue;
    }
    const modalContent = modalWrap.querySelector?.(".ant-modal-content") ?? modalWrap;
    if (!isElementVisible(modalContent, win)) {
      continue;
    }

    const modalTexts = [];
    const titleEl = modalWrap.querySelector?.(".ant-modal-title");
    if (titleEl) {
      const normalizedTitle = normalizeConsultationLabel(titleEl.textContent);
      if (normalizedTitle) {
        modalTexts.push(normalizedTitle);
      }
    }
    const headerEl = modalWrap.querySelector?.(".ant-modal-header");
    if (headerEl) {
      const normalizedHeader = normalizeConsultationLabel(headerEl.textContent);
      if (normalizedHeader) {
        modalTexts.push(normalizedHeader);
      }
    }
    modalTexts.push(...collectNormalizedLabels(modalContent, { win }));

    if (countMatchedMarkers(modalTexts, MODAL_CONSULTATION_MARKERS) >= 2) {
      return { container: modalContent, mode: "modal" };
    }
  }

  // Fallback for standalone .ant-modal-content rendered directly without .ant-modal-wrap in stubs
  const looseModals = queryAllSafe(doc, ".ant-modal-content");
  for (const modalContent of looseModals) {
    if (
      isInsideExtensionHost(modalContent) ||
      isInsideModalWrap(modalContent, doc.body ?? doc.documentElement) ||
      !isElementVisible(modalContent, win)
    ) {
      continue;
    }
    const modalTexts = collectNormalizedLabels(modalContent, { win });
    if (countMatchedMarkers(modalTexts, MODAL_CONSULTATION_MARKERS) >= 2) {
      return { container: modalContent, mode: "modal" };
    }
  }

  // Priority 2: Standalone consultation route workspace (.ant-form / form / main / doc.body)
  const candidates = [];
  const seen = new Set();
  const addCandidate = (el) => {
    if (!el || seen.has(el) || isInsideExtensionHost(el) || isInsideModalWrap(el, doc.body ?? doc.documentElement)) {
      return;
    }
    if (!isElementVisible(el, win)) {
      return;
    }
    seen.add(el);
    candidates.push(el);
  };

  for (const el of queryAllSafe(doc, ".ant-form")) addCandidate(el);
  for (const el of queryAllSafe(doc, "form")) addCandidate(el);
  for (const el of queryAllSafe(doc, "main")) addCandidate(el);
  addCandidate(doc.body ?? doc.documentElement);

  let bestContainer = null;
  let bestScore = 0;

  for (const candidate of candidates) {
    const texts = collectNormalizedLabels(candidate, { excludeModals: true, win });
    const score = countMatchedMarkers(texts, PAGE_CONSULTATION_MARKERS);
    if (score >= 3 && score > bestScore) {
      bestContainer = candidate;
      bestScore = score;
    }
  }

  if (bestContainer) {
    return { container: bestContainer, mode: "page" };
  }

  return null;
}

function getControlSelectorType(controlType) {
  switch (controlType) {
    case "single_select":
    case "select-single":
      return "single_select";
    case "multi_select":
    case "select-multiple":
      return "multi_select";
    case "text_input":
      return "text_input";
    case "contenteditable":
      return "contenteditable";
    case "textarea":
    default:
      return "textarea";
  }
}

function findMatchingControls(scope, controlType) {
  if (!scope) {
    return [];
  }
  const normalizedType = getControlSelectorType(controlType);

  switch (normalizedType) {
    case "textarea":
      return queryAllSafe(scope, "textarea").filter(
        (el) => !hasClass(el, "ant-select-selection-search-input")
      );
    case "text_input":
      return queryAllSafe(scope, "input").filter(
        (el) =>
          el.type !== "checkbox" &&
          el.type !== "radio" &&
          !hasClass(el, "ant-select-selection-search-input")
      );
    case "contenteditable":
      return queryAllSafe(scope, '[contenteditable="true"], [contenteditable=""]');
    case "single_select":
      return queryAllSafe(scope, ".ant-select").filter(
        (el) => !hasClass(el, "ant-select-multiple") && !hasClass(el, "ant-select-auto-complete")
      );
    case "multi_select":
      return queryAllSafe(scope, ".ant-select.ant-select-multiple");
    default:
      return [];
  }
}

function isControlElement(el, controlType) {
  if (!el) {
    return false;
  }
  const normalizedType = getControlSelectorType(controlType);
  const tag = String(el.tagName || "").toUpperCase();

  switch (normalizedType) {
    case "textarea":
      return tag === "TEXTAREA" && !hasClass(el, "ant-select-selection-search-input");
    case "text_input":
      return (
        tag === "INPUT" &&
        el.type !== "checkbox" &&
        el.type !== "radio" &&
        !hasClass(el, "ant-select-selection-search-input")
      );
    case "contenteditable":
      return (
        el.getAttribute?.("contenteditable") === "true" ||
        el.getAttribute?.("contenteditable") === ""
      );
    case "single_select":
      return (
        hasClass(el, "ant-select") &&
        !hasClass(el, "ant-select-multiple") &&
        !hasClass(el, "ant-select-auto-complete")
      );
    case "multi_select":
      return hasClass(el, "ant-select") && hasClass(el, "ant-select-multiple");
    default:
      return false;
  }
}

function findDeepestConsultationLabel(searchRoot, labelAliases) {
  const normalizedAliases = (Array.isArray(labelAliases) ? labelAliases : [labelAliases])
    .map((alias) => normalizeConsultationLabel(alias))
    .filter(Boolean);

  if (normalizedAliases.length === 0) {
    return null;
  }

  const aliasSet = new Set(normalizedAliases);
  const candidates = queryAllSafe(searchRoot, "*");

  const getDepth = (el) => {
    let depth = 0;
    let cur = el;
    while (cur && cur !== searchRoot) {
      depth += 1;
      cur = cur.parentElement ?? cur.parentNode ?? null;
    }
    return depth;
  };

  let bestExact = null;
  let bestDepth = -1;

  for (const el of candidates) {
    if (isInsideControlOrIgnored(el, searchRoot)) {
      continue;
    }
    const normalizedText = normalizeConsultationLabel(el.textContent);
    if (!normalizedText || !aliasSet.has(normalizedText)) {
      continue;
    }
    const depth = getDepth(el);
    if (depth >= bestDepth) {
      bestExact = el;
      bestDepth = depth;
    }
  }

  return bestExact;
}

function resolveControlFromConsultationLabel(labelEl, searchRoot, controlType) {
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
    if (
      queryAllSafe(sibling, ".ant-select, .ant-picker, textarea, [contenteditable='true']").length > 0
    ) {
      break;
    }
    sibling = sibling.nextElementSibling ?? null;
  }

  // Walk upward through enclosing .ant-form-item / .ant-row / wrapper containers.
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

/**
 * Locates a single Consultation field control inside `container` using normalized
 * `labelAliases` (stripping leading `"N. "` numbering, `*`, `:`, and Vietnamese diacritics).
 *
 * @param {Element | null | undefined} container
 * @param {{ key?: string, label?: string, labelAliases?: string[], controlType: string }} spec
 * @returns {Element | null}
 */
export function locateConsultationFieldControl(container, spec) {
  if (!container || !spec) {
    return null;
  }

  const aliases = Array.isArray(spec.labelAliases) && spec.labelAliases.length > 0
    ? spec.labelAliases
    : spec.label
      ? [spec.label]
      : [];

  const labelEl = findDeepestConsultationLabel(container, aliases);
  if (!labelEl) {
    return null;
  }

  return resolveControlFromConsultationLabel(labelEl, container, spec.controlType);
}

/**
 * Returns `true` when text is empty or consists solely of dot/ellipsis placeholders
 * (such as `"................."`), so re-filling template fields does not falsely trigger conflict prompts.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isConsultationPlaceholderText(value) {
  const cleaned = normalizeDomText(typeof value === "string" ? value : String(value ?? ""));
  if (!cleaned) {
    return true;
  }
  return /^[.\s…·_-]+$/.test(cleaned);
}

/**
 * Reads the current value and occupancy status of a Consultation form control.
 *
 * @param {Element | null | undefined} control
 * @param {string} controlType
 * @returns {{ isEmpty: boolean, isPlaceholder: boolean, text: string, tags: string[] }}
 */
export function readConsultationControlValue(control, controlType) {
  if (!control) {
    return { isEmpty: true, isPlaceholder: false, text: "", tags: [] };
  }

  const normalizedType = getControlSelectorType(controlType);

  switch (normalizedType) {
    case "textarea":
    case "text_input": {
      const text = normalizeDomText(String(control.value ?? ""));
      const isPlaceholder = text.length > 0 && isConsultationPlaceholderText(text);
      return {
        isEmpty: text.length === 0 || isPlaceholder,
        isPlaceholder,
        text,
        tags: [],
      };
    }
    case "contenteditable": {
      const text = normalizeDomText(String(control.textContent ?? ""));
      const isPlaceholder = text.length > 0 && isConsultationPlaceholderText(text);
      return {
        isEmpty: text.length === 0 || isPlaceholder,
        isPlaceholder,
        text,
        tags: [],
      };
    }
    case "single_select": {
      const text = readSingleSelectText(control);
      const isPlaceholder = text.length > 0 && isConsultationPlaceholderText(text);
      return {
        isEmpty: text.length === 0 || isPlaceholder,
        isPlaceholder,
        text,
        tags: [],
      };
    }
    case "multi_select": {
      const tags = getMultiTagItems(control)
        .map((item) => item.text)
        .filter(Boolean);
      const text = tags.join(", ");
      return {
        isEmpty: tags.length === 0,
        isPlaceholder: false,
        text,
        tags,
      };
    }
    default:
      return { isEmpty: true, isPlaceholder: false, text: "", tags: [] };
  }
}

/**
 * Inspects writable Consultation body fields (`phase === "body"`) inside `container`.
 * Treats placeholder-only values (e.g. `"................."`) as empty, tracks optional
 * `"Hội chẩn thường"`-only controls missing after surgical swap in `optionalMissingSpecs`,
 * and preserves non-empty `if_empty_only` controls in `preservedIfEmptyFields`.
 *
 * @param {Element | null | undefined} container
 * @param {Array<object>} [specs]
 * @returns {{
 *   ok: boolean,
 *   container: Element | null,
 *   controlsByKey: Record<string, Element>,
 *   fieldStates: Record<string, object>,
 *   occupiedFields: Array<object>,
 *   emptyFields: Array<object>,
 *   preservedIfEmptyFields: Array<object>,
 *   missingSpecs: Array<object>,
 *   optionalMissingSpecs: Array<object>,
 *   hasOccupiedFields: boolean
 * }}
 */
export function inspectConsultationFormOccupancy(
  container,
  specs = CONSULTATION_FIELD_SPECS
) {
  if (!container) {
    return {
      ok: false,
      container: null,
      controlsByKey: {},
      fieldStates: {},
      occupiedFields: [],
      emptyFields: [],
      preservedIfEmptyFields: [],
      missingSpecs: [],
      optionalMissingSpecs: [],
      hasOccupiedFields: false,
    };
  }

  const bodySpecs = (Array.isArray(specs) ? specs : CONSULTATION_FIELD_SPECS).filter(
    (spec) => spec && spec.phase === "body"
  );

  const controlsByKey = {};
  const fieldStates = {};
  const occupiedFields = [];
  const emptyFields = [];
  const preservedIfEmptyFields = [];
  const missingSpecs = [];
  const optionalMissingSpecs = [];

  for (const spec of bodySpecs) {
    const control = locateConsultationFieldControl(container, spec);
    if (!control) {
      if (spec.optional === true) {
        optionalMissingSpecs.push(spec);
      } else {
        missingSpecs.push(spec);
      }
      fieldStates[spec.key] = {
        ...spec,
        label: spec.label ?? spec.labelAliases?.[0] ?? spec.key,
        found: false,
        isEmpty: true,
        isPlaceholder: false,
        text: "",
        tags: [],
      };
      continue;
    }

    controlsByKey[spec.key] = control;
    const occupancy = readConsultationControlValue(control, spec.controlType);
    const state = {
      ...spec,
      label: spec.label ?? spec.labelAliases?.[0] ?? spec.key,
      found: true,
      isEmpty: occupancy.isEmpty,
      isPlaceholder: occupancy.isPlaceholder,
      text: occupancy.text,
      tags: occupancy.tags,
    };
    fieldStates[spec.key] = state;

    if (occupancy.isEmpty) {
      emptyFields.push(state);
    } else if (spec.fillMode === "if_empty_only") {
      preservedIfEmptyFields.push(state);
    } else {
      occupiedFields.push(state);
    }
  }

  return {
    ok: true,
    container,
    controlsByKey,
    fieldStates,
    occupiedFields,
    emptyFields,
    preservedIfEmptyFields,
    missingSpecs,
    optionalMissingSpecs,
    hasOccupiedFields: occupiedFields.length > 0,
  };
}
