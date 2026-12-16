/**
 * Shared Ant Design v4 & React DOM automation helpers for Content Scripts.
 * Kept flat directly inside `extension/src/content/` to match MV3 `web_accessible_resources`.
 */

export const DEFAULT_WAIT_TIMEOUT_MS = 1800;
export const DEFAULT_POLL_INTERVAL_MS = 25;
export const DEFAULT_MAX_LABEL_TEXT_LENGTH = 200;

export const EXTENSION_ROOT_IDS = new Set([
  "his-surgery-helper-root",
  "his-discharge-conflict-root",
]);

const PRUNED_LABEL_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "TEXTAREA",
  "INPUT",
  "BUTTON",
  "SVG",
]);

export function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function escapeRegExp(text) {
  return String(text ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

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

export function normalizeLabelText(value) {
  return normalizeDomText(value).replace(/\s*[:：]\s*$/, "").trim();
}

export function stripTrailingAsterisk(label) {
  return normalizeLabelText(label).replace(/\s*\*+\s*$/, "").trim();
}

/**
 * Strips Vietnamese accents/diacritics (converting `đ`/`Đ` to `d`/`D`) and lowercases text.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function stripVietnameseDiacritics(value) {
  if (typeof value !== "string") {
    return "";
  }
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

/**
 * Normalizes HIS form labels for consultation matching:
 * collapses whitespace, strips trailing `:`, `*`, leading `"N. "` numbering,
 * and strips Vietnamese diacritics to lowercase.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeConsultationLabel(value) {
  let text = stripTrailingAsterisk(value);
  text = text.replace(/^\d+\.\s*/, "").trim();
  text = stripTrailingAsterisk(text);
  return stripVietnameseDiacritics(text);
}

export function hasClass(el, className) {
  if (!el) {
    return false;
  }
  if (el.classList && typeof el.classList.contains === "function") {
    return el.classList.contains(className);
  }
  const raw = typeof el.className === "string" ? el.className : "";
  return raw.split(/\s+/).includes(className);
}

export function queryAllSafe(root, selector) {
  if (!root || typeof root.querySelectorAll !== "function") {
    return [];
  }
  return Array.from(root.querySelectorAll(selector));
}

/**
 * Fast-path visibility check using DOM attributes, AntD hidden classes, and inline styles
 * without triggering forced style recalculation via `getComputedStyle()`.
 *
 * @param {Element | null | undefined} el
 * @returns {boolean}
 */
export function isFastElementHidden(el) {
  if (!el) {
    return true;
  }
  const hiddenAttr = el.getAttribute?.("hidden");
  if (
    el.hidden === true ||
    hiddenAttr === "" ||
    hiddenAttr === "hidden" ||
    el.getAttribute?.("aria-hidden") === "true"
  ) {
    return true;
  }
  if (
    hasClass(el, "ant-modal-wrap-hidden") ||
    hasClass(el, "ant-select-dropdown-hidden") ||
    hasClass(el, "ant-picker-dropdown-hidden") ||
    hasClass(el, "ant-collapse-content-inactive")
  ) {
    return true;
  }
  if (el.style?.display === "none" || el.style?.visibility === "hidden") {
    return true;
  }
  return false;
}

export function getElementChildren(el) {
  if (!el) {
    return [];
  }
  if (el.children && typeof el.children.length === "number") {
    return el.children;
  }
  if (el.childNodes && typeof el.childNodes.length === "number") {
    const out = [];
    for (let i = 0; i < el.childNodes.length; i += 1) {
      const child = el.childNodes[i];
      if (child && (child.nodeType === undefined || child.nodeType === 1)) {
        out.push(child);
      }
    }
    return out;
  }
  return [];
}

export function shouldPruneLabelSubtree(
  el,
  { skipHidden = false, excludeModals = false } = {}
) {
  if (!el || (el.nodeType !== undefined && el.nodeType !== 1)) {
    return true;
  }
  if (el.id && EXTENSION_ROOT_IDS.has(el.id)) {
    return true;
  }
  if (excludeModals && hasClass(el, "ant-modal-wrap")) {
    return true;
  }
  if (skipHidden && isFastElementHidden(el)) {
    return true;
  }
  const tag = String(el.tagName || "").toUpperCase();
  if (PRUNED_LABEL_TAGS.has(tag)) {
    return true;
  }
  const contentEditable = el.getAttribute?.("contenteditable");
  if (contentEditable === "true" || contentEditable === "") {
    return true;
  }
  if (
    hasClass(el, "ant-select") ||
    hasClass(el, "ant-select-dropdown") ||
    hasClass(el, "ant-picker") ||
    hasClass(el, "ant-picker-dropdown") ||
    hasClass(el, "ant-modal-footer")
  ) {
    return true;
  }
  return false;
}

const TEXT_TOO_LONG = Symbol("TEXT_TOO_LONG");

function resolveEffectiveMaxLabelLength(maxLabelLength = DEFAULT_MAX_LABEL_TEXT_LENGTH) {
  if (maxLabelLength === Infinity) {
    return Infinity;
  }
  const parsed = Number(maxLabelLength);
  return Number.isFinite(parsed) && parsed > 0
    ? Math.floor(parsed)
    : DEFAULT_MAX_LABEL_TEXT_LENGTH;
}

/**
 * Two-pass linear $O(N)$ bottom-up bounded text collector.
 * Pass 1 walks non-pruned elements iteratively in pre-order (document order).
 * Pass 2 accumulates bounded child strings bottom-up without calling `.textContent`
 * on multi-descendant ancestor containers, supporting both real browser `childNodes`
 * and minimal `node:test` stub DOM elements (`.children`-only or `.textContent`-only leaves).
 *
 * @param {Element | null | undefined} root
 * @param {{
 *   maxLength?: number,
 *   skipHidden?: boolean,
 *   excludeModals?: boolean,
 *   onNodeText?: ((rawText: string, el: Element, depth: number) => boolean | void) | null
 * }} [options]
 * @returns {{
 *   nodes: Array<{ el: Element, depth: number }>,
 *   textByEl: Map<Element, string | symbol>,
 *   matched: boolean,
 *   TEXT_TOO_LONG: symbol
 * }}
 */
export function collectBoundedElementTexts(root, options = {}) {
  const {
    maxLength = DEFAULT_MAX_LABEL_TEXT_LENGTH,
    skipHidden = false,
    excludeModals = false,
    onNodeText = null,
  } = options;

  const textByEl = new Map();
  const nodes = [];
  if (!root) {
    return { nodes, textByEl, matched: false, TEXT_TOO_LONG };
  }

  const effectiveMaxLength = resolveEffectiveMaxLabelLength(maxLength);

  // Pass 1: Iterative pre-order walk in document order, pruning excluded subtrees early.
  const stack = [];
  const rootChildren = getElementChildren(root);
  for (let i = rootChildren.length - 1; i >= 0; i -= 1) {
    stack.push({ el: rootChildren[i], depth: 1 });
  }

  while (stack.length > 0) {
    const entry = stack.pop();
    const { el, depth } = entry;
    if (shouldPruneLabelSubtree(el, { skipHidden, excludeModals })) {
      continue;
    }
    nodes.push(entry);
    const children = getElementChildren(el);
    for (let i = children.length - 1; i >= 0; i -= 1) {
      stack.push({ el: children[i], depth: depth + 1 });
    }
  }

  // Pass 2: Reverse bottom-up bounded text accumulation (strictly O(N), 0 ancestor .textContent reads).
  const hasCallback = typeof onNodeText === "function";
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const { el, depth } = nodes[i];
    let value = "";

    const childNodes = el.childNodes;
    if (childNodes && typeof childNodes.length === "number" && childNodes.length > 0) {
      let totalLen = 0;
      let tooLong = false;
      const parts = [];
      for (let j = 0; j < childNodes.length; j += 1) {
        const child = childNodes[j];
        if (!child) {
          continue;
        }
        if (child.nodeType === 3) {
          const text =
            typeof child.nodeValue === "string"
              ? child.nodeValue
              : typeof child.textContent === "string"
                ? child.textContent
                : "";
          if (text.length > 0) {
            totalLen += text.length;
            if (totalLen > effectiveMaxLength) {
              tooLong = true;
              break;
            }
            parts.push(text);
          }
        } else if (child.nodeType === undefined || child.nodeType === 1) {
          if (!textByEl.has(child)) {
            continue;
          }
          const childVal = textByEl.get(child);
          if (childVal === TEXT_TOO_LONG) {
            tooLong = true;
            break;
          }
          if (typeof childVal === "string" && childVal.length > 0) {
            totalLen += childVal.length;
            if (totalLen > effectiveMaxLength) {
              tooLong = true;
              break;
            }
            parts.push(childVal);
          }
        }
      }
      value = tooLong
        ? TEXT_TOO_LONG
        : parts.length === 0
          ? ""
          : parts.length === 1
            ? parts[0]
            : parts.join("");
    } else if (el.children && typeof el.children.length === "number" && el.children.length > 0) {
      let totalLen = 0;
      let tooLong = false;
      const parts = [];
      for (let j = 0; j < el.children.length; j += 1) {
        const child = el.children[j];
        if (!child || !textByEl.has(child)) {
          continue;
        }
        const childVal = textByEl.get(child);
        if (childVal === TEXT_TOO_LONG) {
          tooLong = true;
          break;
        }
        if (typeof childVal === "string" && childVal.length > 0) {
          totalLen += childVal.length;
          if (totalLen > effectiveMaxLength) {
            tooLong = true;
            break;
          }
          parts.push(childVal);
        }
      }
      value = tooLong
        ? TEXT_TOO_LONG
        : parts.length === 0
          ? ""
          : parts.length === 1
            ? parts[0]
            : parts.join("");
    } else if (typeof el.textContent === "string") {
      const rawText = el.textContent;
      value = rawText.length > effectiveMaxLength ? TEXT_TOO_LONG : rawText;
    }

    textByEl.set(el, value);
    if (
      hasCallback &&
      value !== TEXT_TOO_LONG &&
      value.length > 0 &&
      onNodeText(value, el, depth) === true
    ) {
      return { nodes, textByEl, matched: true, TEXT_TOO_LONG };
    }
  }

  return { nodes, textByEl, matched: false, TEXT_TOO_LONG };
}

/**
 * Two-pass linear $O(N)$ bottom-up DOM indexer that prunes extension hosts,
 * hidden branches (optional), modal wraps (optional), non-label tags, `contenteditable`,
 * and AntD control subtrees without `querySelectorAll("*")`, `getComputedStyle()`,
 * or ancestor `.textContent` serialization.
 *
 * Keeps the deepest matching element (`depth >= existing.depth`) for each normalized label
 * and preserves exact document order in `texts`.
 *
 * @param {Element | null | undefined} root
 * @param {{
 *   skipHidden?: boolean,
 *   excludeModals?: boolean,
 *   normalizer?: (text: string) => string,
 *   foldedNormalizer?: ((exactText: string) => string) | null,
 *   includeFolded?: boolean,
 *   includeMaps?: boolean,
 *   collectTexts?: boolean,
 *   maxLabelLength?: number
 * }} [options]
 * @returns {{
 *   exactMap: Map<string, { el: Element, depth: number }>,
 *   foldedMap: Map<string, { el: Element, depth: number }>,
 *   texts: string[],
 *   visitedCount: number
 * }}
 */
export function buildLabelIndex(root, options = {}) {
  const {
    skipHidden = false,
    excludeModals = false,
    normalizer = normalizeLabelText,
    foldedNormalizer = null,
    includeFolded = Boolean(foldedNormalizer),
    includeMaps = true,
    collectTexts = true,
    maxLabelLength = DEFAULT_MAX_LABEL_TEXT_LENGTH,
  } = options;

  const effectiveMaxLabelLength = resolveEffectiveMaxLabelLength(maxLabelLength);

  const exactMap = new Map();
  const foldedMap = new Map();
  const texts = [];

  if (!root) {
    return { exactMap, foldedMap, texts, visitedCount: 0 };
  }

  const effectiveFold =
    includeMaps && typeof foldedNormalizer === "function"
      ? foldedNormalizer
      : includeMaps && includeFolded
        ? (exact) => stripTrailingAsterisk(exact).toLowerCase()
        : null;

  const setIfDeeper = (map, key, el, depth) => {
    if (!key) {
      return;
    }
    const existing = map.get(key);
    if (!existing || depth >= existing.depth) {
      map.set(key, { el, depth });
    }
  };

  const { nodes, textByEl } = collectBoundedElementTexts(root, {
    maxLength: effectiveMaxLabelLength,
    skipHidden,
    excludeModals,
  });

  if (collectTexts || includeMaps) {
    // Pass 3: Forward document-order emission for texts & depth >= existing.depth map tie-breaking.
    for (let i = 0; i < nodes.length; i += 1) {
      const { el, depth } = nodes[i];
      const rawText = textByEl.get(el);
      if (!rawText || rawText === TEXT_TOO_LONG) {
        continue;
      }

      const exact = normalizer(rawText);
      if (!exact) {
        continue;
      }

      if (collectTexts) {
        texts.push(exact);
      }
      if (includeMaps) {
        setIfDeeper(exactMap, exact, el, depth);
        if (effectiveFold) {
          const lowerExact = exact.toLowerCase();
          setIfDeeper(foldedMap, lowerExact, el, depth);
          const folded = effectiveFold(exact);
          if (folded && folded !== lowerExact) {
            setIfDeeper(foldedMap, folded, el, depth);
          }
        }
      }
    }
  }

  return {
    exactMap,
    foldedMap,
    texts,
    visitedCount: nodes.length,
  };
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
  if (isFastElementHidden(el)) {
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

export function createDomEvent(win, EventCtorName, type, init) {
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

export function dispatchSafe(el, event) {
  if (!el || typeof el.dispatchEvent !== "function") {
    return true;
  }
  return el.dispatchEvent(event);
}

/**
 * Updates an `<input>` or `<textarea>` using its native HTML prototype setter,
 * resets React's internal `_valueTracker`, and dispatches bubbling `input` and `change` events.
 *
 * @param {Element} el
 * @param {string} value
 * @param {Window} [win]
 * @param {"HTMLInputElement" | "HTMLTextAreaElement"} [prototypeName]
 */
export function setNativeControlValue(
  el,
  value,
  win = globalThis.window,
  prototypeName = "HTMLInputElement"
) {
  const Proto = win?.[prototypeName]?.prototype ?? globalThis[prototypeName]?.prototype;
  const protoSetter = Proto ? Object.getOwnPropertyDescriptor(Proto, "value")?.set : null;
  const ownSetter = Object.getOwnPropertyDescriptor(el, "value")?.set;
  const setter = protoSetter ?? ownSetter;

  const lastValue = el.value;
  if (typeof setter === "function") {
    setter.call(el, value);
  } else {
    el.value = value;
  }

  const tracker = el._valueTracker;
  if (tracker && typeof tracker.setValue === "function") {
    tracker.setValue(lastValue);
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

export function blurElement(el, win = globalThis.window) {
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

export function writeTextControl(control, field, deps = {}) {
  const { win = globalThis.window } = deps;
  const tag = String(control?.tagName || "").toUpperCase();
  const prototypeName = tag === "INPUT" ? "HTMLInputElement" : "HTMLTextAreaElement";

  control.focus?.();
  setNativeControlValue(control, field.value ?? "", win, prototypeName);

  if (
    field.controlType === "autocomplete-textarea" ||
    field.blurAfterWrite === true
  ) {
    // Blur closes any AntD AutoComplete popup without bubbling Escape to the parent Modal.
    blurElement(control, win);
  }

  return {
    key: field.key,
    label: field.label ?? field.labelAliases?.[0] ?? field.key,
    status: "filled",
    value: field.value,
  };
}

export async function waitUntil(
  predicate,
  {
    sleep = defaultSleep,
    timeoutMs = DEFAULT_WAIT_TIMEOUT_MS,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    signal,
  } = {}
) {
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

function findFirstFollowingByTreeWalk(scope, labelEl, candidates) {
  if (!scope || !labelEl || candidates.length === 0) {
    return null;
  }
  const candidateSet = new Set(candidates);
  let seenLabel = false;
  let found = null;

  const visit = (node) => {
    if (!node || found) {
      return;
    }
    if (node === labelEl) {
      seenLabel = true;
    } else if (seenLabel && candidateSet.has(node)) {
      found = node;
      return;
    }
    const children = getElementChildren(node);
    for (let i = 0; i < children.length; i += 1) {
      visit(children[i]);
      if (found) {
        return;
      }
    }
  };

  visit(scope);
  return found;
}

export function pickFollowingControl(labelEl, candidates, scope) {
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

  const followingByWalk = findFirstFollowingByTreeWalk(scope, labelEl, candidates);
  if (followingByWalk) {
    return followingByWalk;
  }

  return candidates[0];
}

export function isHiddenListboxAncestor(el, dropdownRoot) {
  let cur = el.parentElement ?? el.parentNode ?? null;
  while (cur && cur !== dropdownRoot) {
    if (
      cur.hidden === true ||
      cur.style?.display === "none" ||
      cur.style?.visibility === "hidden" ||
      cur.style?.height === "0px" ||
      cur.style?.height === "0" ||
      cur.getAttribute?.("aria-hidden") === "true" ||
      hasClass(cur, "ant-select-dropdown-hidden")
    ) {
      return true;
    }
    cur = cur.parentElement ?? cur.parentNode ?? null;
  }
  return false;
}

export function findActiveDropdown(doc, win, searchInput) {
  const listboxId =
    searchInput?.getAttribute?.("aria-controls") || searchInput?.getAttribute?.("aria-owns");
  if (listboxId && typeof doc?.getElementById === "function") {
    const listboxEl = doc.getElementById(listboxId);
    const directDropdown = listboxEl?.closest?.(".ant-select-dropdown") ?? null;
    if (directDropdown && isElementVisible(directDropdown, win)) {
      return directDropdown;
    }
  }

  const dropdowns = queryAllSafe(doc?.body ?? doc?.documentElement, ".ant-select-dropdown");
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

export function getVisibleVirtualOptions(dropdown, _win) {
  if (!dropdown) {
    return [];
  }
  const virtualOptions = queryAllSafe(dropdown, ".rc-virtual-list .ant-select-item-option");
  const candidates =
    virtualOptions.length > 0
      ? virtualOptions
      : queryAllSafe(dropdown, ".ant-select-item-option");

  return candidates.filter(
    (opt) =>
      !hasClass(opt, "ant-select-item-option-disabled") &&
      !isFastElementHidden(opt) &&
      !isHiddenListboxAncestor(opt, dropdown)
  );
}

export function getOptionLabel(opt) {
  const contentEl = opt.querySelector?.(".ant-select-item-option-content");
  return normalizeDomText(
    contentEl?.textContent || opt.getAttribute?.("title") || opt.textContent || ""
  );
}

function buildTargetCandidateSet(field) {
  const candidates = [];
  if (field.value) {
    candidates.push(field.value);
  }
  if (Array.isArray(field.matchAliases)) {
    candidates.push(...field.matchAliases);
  }
  return candidates.map((val) => normalizeDomText(val)).filter(Boolean);
}

/**
 * Matches an AntD `.ant-select-item-option` against a field specification.
 * Supports code-bound exact disambiguation (`matchCode`), exact match (`exactMatch`),
 * accent-insensitive aliases (`matchAliases`), and fallback values (`fallbackValues`).
 *
 * @param {Element[]} options
 * @param {object} field
 * @returns {Element | null}
 */
export function matchSelectOption(options, field) {
  const targetValue = normalizeDomText(field.value);
  const matchCode = normalizeDomText(
    field.matchCode || field.staff?.code || field.department?.code || ""
  );
  if ((!targetValue && !matchCode && !field.searchQueries?.length) || options.length === 0) {
    return null;
  }

  const entries = options.map((opt) => ({
    opt,
    label: null,
    lower: null,
    title: null,
    folded: null,
  }));
  const readLabel = (entry) => {
    if (entry.label === null) {
      entry.label = getOptionLabel(entry.opt);
    }
    return entry.label;
  };
  const readLower = (entry) => {
    if (entry.lower === null) {
      entry.lower = readLabel(entry).toLowerCase();
    }
    return entry.lower;
  };
  const readTitle = (entry) => {
    if (entry.title === null) {
      entry.title = normalizeDomText(entry.opt.getAttribute?.("title") || "");
    }
    return entry.title;
  };
  const readFolded = (entry) => {
    if (entry.folded === null) {
      entry.folded = stripVietnameseDiacritics(readLabel(entry));
    }
    return entry.folded;
  };

  // 1. Doctor / code-bound exact disambiguation (e.g. VD01207 vs VD01772).
  if (matchCode) {
    if (targetValue) {
      const exactLabelMatch = entries.find((entry) => readLabel(entry) === targetValue);
      if (exactLabelMatch) {
        return exactLabelMatch.opt;
      }
    }

    const codePrefixRegex = new RegExp(`^${escapeRegExp(matchCode)}(?:\\s*-\\s*|\\s|$)`, "i");
    const codeMatch = entries.find((entry) => codePrefixRegex.test(readLabel(entry)));
    if (codeMatch) {
      return codeMatch.opt;
    }

    // Do NOT fall back to partial name match when code-based options exist,
    // preventing "VD01207 - Vũ Văn Cường" from resolving to "VD01772 - Vũ Văn Cường (B)".
    const anyCodedOption = entries.some((entry) => /^[A-Z0-9]+\s*-/i.test(readLabel(entry)));
    if (anyCodedOption && !field.allowNameFallbackWhenCoded) {
      return null;
    }
  }

  const candidates = buildTargetCandidateSet(field);
  for (const candidate of candidates) {
    // 2. Exact match on normalized option text or title attribute.
    const exact = entries.find((entry) => {
      const label = readLabel(entry);
      if (label === candidate) {
        return true;
      }
      const title = readTitle(entry);
      return Boolean(title && title === candidate);
    });
    if (exact) {
      return exact.opt;
    }

    // 3. Case-insensitive exact match.
    const targetLower = candidate.toLowerCase();
    const ciExact = entries.find((entry) => readLower(entry) === targetLower);
    if (ciExact) {
      return ciExact.opt;
    }

    // 4. Accent-insensitive exact match (unless strict case/diacritic exactMatch requested).
    if (!field.exactMatch) {
      const targetFolded = stripVietnameseDiacritics(candidate);
      const foldedExact = entries.find((entry) => readFolded(entry) === targetFolded);
      if (foldedExact) {
        return foldedExact.opt;
      }
    }
  }

  // 5. Optional fallback matching for non-exact staff/department queries (e.g., when HIS omits code prefix).
  if (!field.exactMatch) {
    const fallbackTerms = [
      field.staff?.name,
      field.department?.name,
      field.department?.shortName,
    ]
      .map((item) => stripVietnameseDiacritics(normalizeDomText(item)))
      .filter(Boolean);

    for (const term of fallbackTerms) {
      const exactTermMatch = entries.find((entry) => readFolded(entry) === term);
      if (exactTermMatch) {
        return exactTermMatch.opt;
      }
    }
  }

  // 6. Optional fallback labels (e.g. shortened referral status option if HIS truncates label).
  if (Array.isArray(field.fallbackValues)) {
    for (const rawFallback of field.fallbackValues) {
      const fallback = normalizeDomText(rawFallback);
      if (!fallback) {
        continue;
      }
      const fallbackLower = fallback.toLowerCase();
      const matchedFallback =
        entries.find((entry) => readLabel(entry) === fallback) ??
        entries.find((entry) => readLower(entry) === fallbackLower);
      if (matchedFallback) {
        return matchedFallback.opt;
      }
    }
  }

  return null;
}

export function closeSelectDropdown(selectEl, searchInput, win = globalThis.window) {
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

export async function openSelectAndFilter(selectEl, searchQuery, deps = {}) {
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
    setNativeControlValue(searchInput, searchQuery, win, "HTMLInputElement");
    // Allow React / rc-virtual-list microtask or render tick to filter items.
    await sleep(pollIntervalMs);
  }

  return { dropdown, searchInput, aborted: Boolean(signal?.aborted) };
}

export function triggerOptionClick(optionEl, win = globalThis.window) {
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

export function readSingleSelectText(control) {
  const selectorEl = control?.querySelector?.(".ant-select-selector") ?? control;
  const itemEl = selectorEl?.querySelector?.(".ant-select-selection-item");
  return normalizeDomText(
    itemEl?.textContent || itemEl?.getAttribute?.("title") || ""
  );
}

export function getMultiTagItems(selectEl) {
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

function getEffectiveSearchQueries(field) {
  if (Array.isArray(field.searchQueries) && field.searchQueries.length > 0) {
    return field.searchQueries.filter((q) => typeof q === "string" && q.trim() !== "");
  }
  const single = field.searchQuery || field.value;
  return single ? [single] : [""];
}

export async function resolveOptionAcrossQueries(selectEl, field, opened, deps = {}) {
  const {
    doc = globalThis.document,
    win = globalThis.window,
    sleep = defaultSleep,
    timeoutMs = DEFAULT_WAIT_TIMEOUT_MS,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    signal,
  } = deps;

  const queries = getEffectiveSearchQueries(field);
  const perQueryTimeout =
    queries.length > 1 ? Math.max(pollIntervalMs * 2, Math.floor(timeoutMs / queries.length)) : timeoutMs;
  const isSearchable = Boolean(
    opened?.searchInput && !opened.searchInput.readOnly && !opened.searchInput.disabled
  );

  for (let idx = 0; idx < queries.length; idx += 1) {
    if (idx > 0) {
      if (!isSearchable) {
        break;
      }
      setNativeControlValue(opened.searchInput, queries[idx], win, "HTMLInputElement");
      await sleep(pollIntervalMs);
    }

    const matchedRes = await waitUntil(
      () => {
        const dd = findActiveDropdown(doc, win, opened.searchInput) ?? opened.dropdown;
        const options = getVisibleVirtualOptions(dd, win);
        return matchSelectOption(options, field);
      },
      { sleep, timeoutMs: perQueryTimeout, pollIntervalMs, signal }
    );

    if (matchedRes.aborted || matchedRes.ok) {
      return matchedRes;
    }

    if (!isSearchable) {
      break;
    }
  }

  return { ok: false, aborted: false };
}

export async function writeSingleSelectField(selectEl, field, deps = {}) {
  const {
    doc = globalThis.document,
    win = globalThis.window,
    sleep = defaultSleep,
    timeoutMs = DEFAULT_WAIT_TIMEOUT_MS,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    signal,
  } = deps;

  const fieldLabel = field.label ?? field.labelAliases?.[0] ?? field.key;
  const queries = getEffectiveSearchQueries(field);
  const opened = await openSelectAndFilter(selectEl, queries[0] ?? "", deps);
  if (opened.aborted) {
    return { key: field.key, label: fieldLabel, status: "aborted" };
  }
  if (!opened.dropdown) {
    return {
      key: field.key,
      label: fieldLabel,
      status: "warning",
      code: "DROPDOWN_NOT_OPENED",
      message: `Không mở được danh sách chọn cho "${fieldLabel}".`,
    };
  }

  const matchedRes = await resolveOptionAcrossQueries(selectEl, field, opened, deps);

  if (matchedRes.aborted) {
    closeSelectDropdown(selectEl, opened.searchInput, win);
    return { key: field.key, label: fieldLabel, status: "aborted" };
  }

  if (!matchedRes.ok) {
    closeSelectDropdown(selectEl, opened.searchInput, win);
    return {
      key: field.key,
      label: fieldLabel,
      status: "warning",
      code: "MISSING_OPTION",
      message: `Không tìm thấy lựa chọn "${field.value}" trong mục "${fieldLabel}".`,
    };
  }

  const matchedOption = matchedRes.value;
  const selectedText = getOptionLabel(matchedOption);
  triggerOptionClick(matchedOption, win);

  await waitUntil(
    () => {
      const dd = findActiveDropdown(doc, win, opened.searchInput);
      const currentText = readSingleSelectText(selectEl);
      return !dd || currentText === selectedText;
    },
    { sleep, timeoutMs: Math.min(500, timeoutMs), pollIntervalMs, signal }
  );

  if (findActiveDropdown(doc, win, opened.searchInput)) {
    closeSelectDropdown(selectEl, opened.searchInput, win);
  }

  return {
    key: field.key,
    label: fieldLabel,
    status: "filled",
    value: selectedText,
  };
}

export async function writeMultiSelectField(selectEl, field, mode, deps = {}) {
  const {
    win = globalThis.window,
    sleep = defaultSleep,
    timeoutMs = DEFAULT_WAIT_TIMEOUT_MS,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    signal,
  } = deps;

  const fieldLabel = field.label ?? field.labelAliases?.[0] ?? field.key;
  const targetValue = normalizeDomText(field.value);
  const foldedTargets = [
    field.value,
    ...(Array.isArray(field.searchQueries) ? field.searchQueries : []),
  ]
    .map((val) => stripVietnameseDiacritics(normalizeDomText(val)))
    .filter(Boolean);
  const isTargetTag = (tagText) => {
    if (tagText === targetValue) {
      return true;
    }
    const folded = stripVietnameseDiacritics(tagText);
    return Boolean(folded && foldedTargets.includes(folded));
  };

  let tags = getMultiTagItems(selectEl);

  if ((mode === "fill_empty_only" || mode === "only_empty") && tags.length > 0) {
    return {
      key: field.key,
      label: fieldLabel,
      status: "skipped",
      reason: "occupied",
    };
  }

  if (mode === "overwrite_all") {
    let keptTargetTag = false;
    const staleTags = tags.filter((tag) => {
      if (isTargetTag(tag.text) && !keptTargetTag) {
        keptTargetTag = true;
        return false;
      }
      return true;
    });
    for (const stale of staleTags) {
      if (signal?.aborted) {
        return { key: field.key, label: fieldLabel, status: "aborted" };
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
        return { key: field.key, label: fieldLabel, status: "aborted" };
      }
    }

    tags = getMultiTagItems(selectEl);
    const matchingExisting = tags.find((tag) => isTargetTag(tag.text));
    if (matchingExisting) {
      return {
        key: field.key,
        label: fieldLabel,
        status: "filled",
        value: matchingExisting.text,
        keptExisting: true,
      };
    }
  } else if (tags.some((tag) => isTargetTag(tag.text))) {
    const existing = tags.find((tag) => isTargetTag(tag.text));
    return {
      key: field.key,
      label: fieldLabel,
      status: "filled",
      value: existing.text,
      keptExisting: true,
    };
  }

  const queries = getEffectiveSearchQueries(field);
  const opened = await openSelectAndFilter(selectEl, queries[0] ?? "", deps);
  if (opened.aborted) {
    return { key: field.key, label: fieldLabel, status: "aborted" };
  }
  if (!opened.dropdown) {
    return {
      key: field.key,
      label: fieldLabel,
      status: "warning",
      code: "DROPDOWN_NOT_OPENED",
      message: `Không mở được danh sách chọn cho "${fieldLabel}".`,
    };
  }

  const matchedRes = await resolveOptionAcrossQueries(selectEl, field, opened, deps);

  if (matchedRes.aborted) {
    closeSelectDropdown(selectEl, opened.searchInput, win);
    return { key: field.key, label: fieldLabel, status: "aborted" };
  }

  if (!matchedRes.ok) {
    closeSelectDropdown(selectEl, opened.searchInput, win);
    return {
      key: field.key,
      label: fieldLabel,
      status: "warning",
      code: "MISSING_OPTION",
      message: `Không tìm thấy lựa chọn "${field.value}" trong mục "${fieldLabel}".`,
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
    label: fieldLabel,
    status: "filled",
    value: selectedText,
  };
}
