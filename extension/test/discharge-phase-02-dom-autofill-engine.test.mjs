import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  DISCHARGE_ADVICE_TEXT,
  DISCHARGE_FIELD_KEYS,
  DISCHARGE_STATUS_TEXT,
  FOLLOWUP_ROOM_TEXT,
  FOLLOWUP_TYPE_TEXT,
  PATIENT_CONDITION_TEXT,
  TREATMENT_RESULT_TEXT,
} from "../src/shared/discharge-domain.js";
import { TEMPLATE_CASES } from "../src/shared/constants.js";
import {
  findDischargeModal,
  inspectDischargeModalOccupancy,
  locateFieldControl,
} from "../src/content/discharge-modal-locator.js";
import {
  AUTOFILL_MODES,
  autofillDischargeModal,
} from "../src/content/discharge-autofill-engine.js";

/**
 * Lightweight, standards-compliant DOM & AntD v4 + styled-components + rc-virtual-list
 * test harness replicating the live HIS "Thông tin ra viện" modal topology.
 */
function createDomHarness() {
  const execCalls = [];
  let activeElement = null;

  class StubDataTransfer {
    constructor() {
      this._data = new Map();
    }
    setData(type, val) {
      this._data.set(type, String(val));
    }
    getData(type) {
      return this._data.get(type) ?? "";
    }
  }

  class StubEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.composed = Boolean(init.composed);
      this.defaultPrevented = false;
      this.target = null;
      this.currentTarget = null;
      Object.assign(this, init);
    }
    preventDefault() {
      if (this.cancelable) {
        this.defaultPrevented = true;
      }
    }
    stopPropagation() {
      this._propagationStopped = true;
    }
  }

  class StubClipboardEvent extends StubEvent {}
  class StubInputEvent extends StubEvent {}
  class StubKeyboardEvent extends StubEvent {}
  class StubMouseEvent extends StubEvent {}
  class StubFocusEvent extends StubEvent {}

  function matchesSimpleSelector(el, selector) {
    const trimmed = selector.trim();
    if (!trimmed) return false;
    if (trimmed === "*") return true;

    // Handle comma-separated selectors
    if (trimmed.includes(",")) {
      return trimmed.split(",").some((part) => matchesSimpleSelector(el, part));
    }

    // Handle descendant combinator (space-separated)
    const parts = trimmed.split(/\s+/);
    if (parts.length > 1) {
      const last = parts[parts.length - 1];
      if (!matchesCompound(el, last)) return false;
      let cur = el.parentElement;
      let idx = parts.length - 2;
      while (cur && idx >= 0) {
        if (matchesCompound(cur, parts[idx])) {
          idx -= 1;
        }
        cur = cur.parentElement;
      }
      return idx < 0;
    }

    return matchesCompound(el, trimmed);
  }

  function matchesCompound(el, compound) {
    let rest = compound;
    // Tag check
    const tagMatch = rest.match(/^[a-zA-Z0-9_-]+/);
    if (tagMatch) {
      if (el.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }

    // Class checks
    const classMatches = [...rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
    for (const m of classMatches) {
      if (!el.classList.contains(m[1])) return false;
    }
    rest = rest.replace(/\.[a-zA-Z0-9_-]+/g, "");

    // Attribute checks
    const attrMatches = [...rest.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)];
    for (const m of attrMatches) {
      const attrName = m[1];
      const expected = m[2];
      const actual = el.getAttribute(attrName);
      if (actual === null) return false;
      if (expected !== undefined && actual !== expected) return false;
    }
    rest = rest.replace(/\[[^\]]+\]/g, "");

    return rest === "";
  }

  function parseHtmlToNodes(html, ownerDocument) {
    // Minimal parser supporting <b>...</b> and <span style="...">...</span> for test verification
    const nodes = [];
    const regex = /<(b|span|p|div)([^>]*)>([\s\S]*?)<\/\1>|([^<]+)/gi;
    let match;
    while ((match = regex.exec(html)) !== null) {
      if (match[4] !== undefined) {
        const textNode = {
          nodeType: 3,
          textContent: decodeBasicEntities(match[4]),
          parentNode: null,
        };
        nodes.push(textNode);
      } else {
        const childEl = ownerDocument.createElement(match[1]);
        const attrText = match[2] || "";
        const styleMatch = attrText.match(/style="([^"]*)"/i);
        if (styleMatch) {
          childEl.setAttribute("style", styleMatch[1]);
        }
        for (const inner of parseHtmlToNodes(match[3], ownerDocument)) {
          childEl.appendChild(inner);
        }
        nodes.push(childEl);
      }
    }
    return nodes;
  }

  function decodeBasicEntities(str) {
    return str
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&");
  }

  function serializeNode(node) {
    if (node.nodeType === 3) {
      return node.textContent
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    }
    const tag = node.tagName.toLowerCase();
    const styleAttr = node.getAttribute("style");
    const attrs = styleAttr ? ` style="${styleAttr}"` : "";
    const inner = node._childNodes.map(serializeNode).join("");
    return `<${tag}${attrs}>${inner}</${tag}>`;
  }

  class StubElement {
    constructor(tagName, ownerDocument) {
      this.nodeType = 1;
      this.tagName = tagName.toUpperCase();
      this.ownerDocument = ownerDocument;
      this._childNodes = [];
      this._attributes = new Map();
      this._listeners = new Map();
      this._parent = null;
      this._classList = new Set();
      this._value = "";
      this.style = {};
      this.hidden = false;
      this.disabled = false;
      this.readOnly = false;
      this.type = "";
      this.classList = {
        add: (...names) => names.forEach((n) => this._classList.add(n)),
        remove: (...names) => names.forEach((n) => this._classList.delete(n)),
        contains: (name) => this._classList.has(name),
        toggle: (name, force) => {
          if (force === undefined) {
            if (this._classList.has(name)) this._classList.delete(name);
            else this._classList.add(name);
          } else if (force) {
            this._classList.add(name);
          } else {
            this._classList.delete(name);
          }
        },
      };
    }

    get id() {
      return this._attributes.get("id") ?? "";
    }
    set id(v) {
      this._attributes.set("id", String(v));
    }

    get className() {
      return Array.from(this._classList).join(" ");
    }
    set className(v) {
      this._classList = new Set(String(v).split(/\s+/).filter(Boolean));
    }

    get parentNode() {
      return this._parent;
    }
    get parentElement() {
      return this._parent?.nodeType === 1 ? this._parent : null;
    }

    get children() {
      return this._childNodes.filter((n) => n.nodeType === 1);
    }
    get firstChild() {
      return this._childNodes[0] ?? null;
    }
    get nextElementSibling() {
      if (!this._parent) return null;
      const siblings = this._parent.children;
      const idx = siblings.indexOf(this);
      return idx >= 0 && idx + 1 < siblings.length ? siblings[idx + 1] : null;
    }

    get value() {
      return this._value;
    }
    set value(v) {
      this._value = String(v ?? "");
    }

    get textContent() {
      return this._childNodes.map((n) => n.textContent).join("");
    }
    set textContent(v) {
      this._childNodes = [];
      const str = String(v ?? "");
      if (str.length > 0) {
        this._childNodes.push({ nodeType: 3, textContent: str, parentNode: this });
      }
    }

    get innerHTML() {
      return this._childNodes.map(serializeNode).join("");
    }
    set innerHTML(html) {
      this._childNodes = [];
      for (const node of parseHtmlToNodes(String(html ?? ""), this.ownerDocument)) {
        this.appendChild(node);
      }
    }

    setAttribute(name, val) {
      const strVal = String(val);
      this._attributes.set(name, strVal);
      if (name === "class") {
        this.className = strVal;
      }
    }
    getAttribute(name) {
      return this._attributes.get(name) ?? null;
    }

    appendChild(child) {
      if (child.parentNode && typeof child.parentNode.removeChild === "function") {
        child.parentNode.removeChild(child);
      }
      child._parent = this;
      this._childNodes.push(child);
      return child;
    }

    removeChild(child) {
      const idx = this._childNodes.indexOf(child);
      if (idx !== -1) {
        this._childNodes.splice(idx, 1);
        child._parent = null;
      }
      return child;
    }

    remove() {
      this._parent?.removeChild(this);
    }

    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }

    removeEventListener(type, fn) {
      this._listeners.get(type)?.delete(fn);
    }

    dispatchEvent(event) {
      if (!event.target) event.target = this;
      let cur = this;
      while (cur) {
        event.currentTarget = cur;
        for (const fn of cur._listeners?.get(event.type) ?? []) {
          fn(event);
        }
        if (!event.bubbles || event._propagationStopped) break;
        cur = cur.parentElement;
      }
      return !event.defaultPrevented;
    }

    click() {
      if (this.disabled) return;
      this.dispatchEvent(new StubMouseEvent("click", { bubbles: true, cancelable: true }));
    }

    focus() {
      activeElement = this;
      this.dispatchEvent(new StubFocusEvent("focus", { bubbles: false }));
    }

    blur() {
      if (activeElement === this) activeElement = null;
      this.dispatchEvent(new StubFocusEvent("blur", { bubbles: false }));
    }

    closest(selector) {
      let cur = this;
      while (cur) {
        if (matchesSimpleSelector(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }

    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (matchesSimpleSelector(child, selector)) {
            out.push(child);
          }
          walk(child);
        }
      };
      walk(this);
      return out;
    }

    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }
  }

  class StubHTMLTextAreaElement extends StubElement {
    constructor(ownerDocument) {
      super("textarea", ownerDocument);
      this._reactControlledTracker = "";
    }
    // Simulate React's overridden instance value setter that ignores direct el.value = ...
    // unless called via HTMLTextAreaElement.prototype native setter.
    get value() {
      return this._value;
    }
    set value(v) {
      this._value = String(v ?? "");
      this._reactControlledTracker = this._value;
    }
  }

  class StubHTMLInputElement extends StubElement {
    constructor(ownerDocument) {
      super("input", ownerDocument);
    }
    get value() {
      return this._value;
    }
    set value(v) {
      this._value = String(v ?? "");
    }
  }

  const selectionState = {
    range: null,
    removeAllRanges() {
      this.range = null;
    },
    addRange(r) {
      this.range = r;
    },
  };

  const doc = {
    get activeElement() {
      return activeElement;
    },
    createElement(tag) {
      const lower = tag.toLowerCase();
      if (lower === "textarea") return new StubHTMLTextAreaElement(doc);
      if (lower === "input") return new StubHTMLInputElement(doc);
      return new StubElement(tag, doc);
    },
    createRange() {
      return {
        targetNode: null,
        selectNodeContents(el) {
          this.targetNode = el;
        },
        deleteContents() {
          if (this.targetNode) this.targetNode.textContent = "";
        },
        createContextualFragment(html) {
          const frag = doc.createElement("fragment");
          frag.innerHTML = html;
          return {
            _nodes: [...frag._childNodes],
            get lastChild() {
              return this._nodes[this._nodes.length - 1] ?? null;
            },
          };
        },
        insertNode(fragment) {
          if (this.targetNode && fragment?._nodes) {
            for (const n of fragment._nodes) {
              this.targetNode.appendChild(n);
            }
          }
        },
        setStartAfter() {},
        collapse() {},
      };
    },
    execCommand(cmd, _ui, arg) {
      execCalls.push({ cmd, arg, activeTag: activeElement?.tagName });
      if (cmd === "insertText" && activeElement) {
        activeElement.textContent = String(arg ?? "");
        return true;
      }
      if (cmd === "insertHTML" && activeElement) {
        activeElement.innerHTML = String(arg ?? "");
        return true;
      }
      return false;
    },
    querySelectorAll(selector) {
      return doc.documentElement.querySelectorAll(selector);
    },
    querySelector(selector) {
      return doc.documentElement.querySelector(selector);
    },
  };

  doc.documentElement = new StubElement("html", doc);
  doc.body = new StubElement("body", doc);
  doc.documentElement.appendChild(doc.body);

  const win = {
    DataTransfer: StubDataTransfer,
    ClipboardEvent: StubClipboardEvent,
    InputEvent: StubInputEvent,
    KeyboardEvent: StubKeyboardEvent,
    MouseEvent: StubMouseEvent,
    FocusEvent: StubFocusEvent,
    Event: StubEvent,
    HTMLTextAreaElement: StubHTMLTextAreaElement,
    HTMLInputElement: StubHTMLInputElement,
    getSelection() {
      return selectionState;
    },
    getComputedStyle(el) {
      return {
        display: el.style?.display ?? "block",
        visibility: el.style?.visibility ?? "visible",
      };
    },
  };

  // Override native prototype value setters on StubHTMLTextAreaElement/InputElement
  // so Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set works
  // cleanly and bypasses instance react-override setters.
  Object.defineProperty(StubHTMLTextAreaElement.prototype, "value", {
    configurable: true,
    get() {
      return this._value;
    },
    set(v) {
      this._value = String(v ?? "");
    },
  });
  Object.defineProperty(StubHTMLInputElement.prototype, "value", {
    configurable: true,
    get() {
      return this._value;
    },
    set(v) {
      this._value = String(v ?? "");
    },
  });

  function el(tag, className, attrs = {}, children = []) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "text") node.textContent = v;
      else if (k === "value") node.value = v;
      else if (k === "style") Object.assign(node.style, v);
      else node.setAttribute(k, v);
    }
    for (const c of children) {
      node.appendChild(c);
    }
    return node;
  }

  return { doc, win, el, execCalls };
}

/**
 * Builds a realistic HIS "Thông tin ra viện" + decoy "Kết thúc điều trị" DOM fixture,
 * tracking React state updates, rc-virtual-list portal concurrency, and Save/Close clicks.
 */
function buildHisDischargeFixture(harness, options = {}) {
  const {
    dischargeModalVisible = true,
    decoyModalVisible = false,
    otherInfoExpandedInitially = false,
    initialValues = {},
    staffHeadOptions = [
      "VD01772 - Vũ Văn Cường (B)",
      "VD01207 - Vũ Văn Cường",
      "BM075 - Bùi Minh Hoàng",
    ],
    directorOptions = [
      "VD01207 - Vũ Văn Cường",
      "BM075 - Bùi Minh Hoàng",
    ],
    roomOptions = [
      "A001 - PHÒNG KHÁM NỘI",
      "A002 - PHÒNG KHÁM NGOẠI",
      "A003 - PHÒNG KHÁM TIM MẠCH",
      "A004 - PHÒNG KHÁM HÔ HẤP",
      "A005 - PHÒNG KHÁM TIÊU HÓA",
      "A006 - PHÒNG KHÁM THẦN KINH",
      "A007 - PHÒNG KHÁM DA LIỄU",
      "A008 - PHÒNG KHÁM MẮT",
      "A009 - PHÒNG KHÁM TAI MŨI HỌNG",
      "A010 - PHÒNG KHÁM RĂNG HÀM MẶT",
      "B015.LS27.1 - PHÒNG KHÁM CỘT SỐNG",
      "B016.LS28 - PHÒNG KHÁM CHẤN THƯƠNG",
    ],
  } = options;

  const { doc, el } = harness;
  const reactState = {
    textareas: {},
    contentEditables: {},
    selects: {},
    saveClicks: 0,
    closeClicks: 0,
    maxConcurrentDropdowns: 0,
    dropdownOpenCounts: 0,
    autocompleteEscaped: false,
    a11yHiddenOptionClicks: 0,
  };

  const openDropdowns = new Set();

  function trackDropdownOpen(dd) {
    openDropdowns.add(dd);
    reactState.dropdownOpenCounts += 1;
    if (openDropdowns.size > reactState.maxConcurrentDropdowns) {
      reactState.maxConcurrentDropdowns = openDropdowns.size;
    }
  }

  function trackDropdownClose(dd) {
    openDropdowns.delete(dd);
  }

  // 1. Decoy modal: "Kết thúc điều trị" (always mounted in HIS DOM)
  const decoyWrap = el(
    "div",
    "ant-modal-wrap sc-decoy-wrap",
    { style: { display: decoyModalVisible ? "block" : "none" } },
    [
      el("div", "ant-modal sc-decoy-modal", { style: { width: "800px" } }, [
        el("div", "ant-modal-content", {}, [
          el("div", "ant-modal-header", {}, [
            el("div", "ant-modal-title", { text: "Kết thúc điều trị" }),
          ]),
          el("div", "ant-modal-body", {}, [
            el("div", "sc-field", {}, [
              el("div", "sc-label", { text: "Tình trạng ra viện*" }),
              el("div", "ant-select ant-select-single", {}, [
                el("div", "ant-select-selector"),
              ]),
            ]),
          ]),
        ]),
      ]),
    ]
  );
  doc.body.appendChild(decoyWrap);

  // Helper to attach React-like controlled <textarea> behavior
  function createTextareaField(key, labelText, isAutocomplete = false) {
    const fieldWrap = el("div", "sc-1a2b3c-0 field-row");
    const labelEl = el("div", "sc-label-xyz", { text: labelText });
    fieldWrap.appendChild(labelEl);

    const ta = el("textarea", isAutocomplete ? "ant-input ant-select-selection-search-input input_custom" : "ant-input input_custom");
    const dynamicId = isAutocomplete ? "rc_select_77" : "uuid-1111-2222";
    ta.id = dynamicId;

    // Simulate React controlled override on instance: direct `ta.value = x` without
    // firing native setter + input event does NOT update reactState.
    let reactValue = initialValues[key] ?? "";
    ta.value = reactValue;
    Object.defineProperty(ta, "value", {
      configurable: true,
      get() {
        return ta._value;
      },
      set(v) {
        // React's internal setter overwrites _value only when invoked directly,
        // NOT triggering onChange unless native prototype setter + input event runs.
        ta._value = String(v ?? "");
      },
    });
    reactState.textareas[key] = { value: reactValue, inputEvents: 0, changeEvents: 0 };

    ta.addEventListener("input", () => {
      reactValue = ta.value;
      reactState.textareas[key].value = reactValue;
      reactState.textareas[key].inputEvents += 1;
    });
    ta.addEventListener("change", () => {
      reactState.textareas[key].changeEvents += 1;
    });

    if (isAutocomplete) {
      // Duplicate id quirk on outer AutoComplete wrapper div!
      const autoCompleteWrap = el("div", "ant-select ant-select-auto-complete sc-ac-wrap", {
        id: dynamicId,
      }, [
        el("div", "ant-select-selector", {}, [
          el("span", "ant-select-selection-search", {}, [ta]),
        ]),
      ]);
      ta.addEventListener("blur", () => {
        reactState.autocompleteBlurred = true;
      });
      fieldWrap.appendChild(autoCompleteWrap);
    } else {
      fieldWrap.appendChild(ta);
    }

    return fieldWrap;
  }

  // Helper to attach React-like custom contenteditable="true" behavior
  function createContentEditableField(key, labelText) {
    const fieldWrap = el("div", "sc-9x8y7z-1 field-row");
    const labelEl = el("div", "sc-label-ce", { text: labelText });
    const editor = el("div", "sc-editor-box input_custom", {
      contenteditable: "true",
      id: `uuid-ce-${key}`,
    });

    if (initialValues[key]) {
      editor.innerHTML = initialValues[key];
    }

    reactState.contentEditables[key] = {
      html: editor.innerHTML,
      text: editor.textContent,
      inputEvents: 0,
      pasteEvents: 0,
      blurEvents: 0,
      usedPlainInsertTextOnly: false,
    };

    editor.addEventListener("paste", (e) => {
      reactState.contentEditables[key].pasteEvents += 1;
      const html = e.clipboardData?.getData("text/html");
      const plain = e.clipboardData?.getData("text/plain");
      if (html) {
        e.preventDefault();
        editor.innerHTML = html;
        reactState.contentEditables[key].html = editor.innerHTML;
        reactState.contentEditables[key].text = editor.textContent;
      } else if (plain) {
        e.preventDefault();
        editor.textContent = plain;
      }
    });

    editor.addEventListener("input", (e) => {
      reactState.contentEditables[key].inputEvents += 1;
      reactState.contentEditables[key].html = editor.innerHTML;
      reactState.contentEditables[key].text = editor.textContent;
      if (e.inputType === "insertText" && !editor.innerHTML.includes("<b>")) {
        reactState.contentEditables[key].usedPlainInsertTextOnly = true;
      }
    });

    editor.addEventListener("blur", () => {
      reactState.contentEditables[key].blurEvents += 1;
    });

    fieldWrap.appendChild(labelEl);
    fieldWrap.appendChild(editor);
    return fieldWrap;
  }

  // Helper to create AntD v4 Select + portal dropdown with rc-virtual-list + hidden a11y listbox
  function createSelectField(key, labelParts, { multiple = false, allOptions = [] } = {}) {
    const fieldWrap = el("div", "sc-select-field-row");
    // Support split label + asterisk spans (e.g., <span>Tên trưởng khoa</span><span>*</span>)
    const labelContainer = el("div", "sc-label-wrap");
    for (const part of labelParts) {
      labelContainer.appendChild(el("span", "sc-label-part", { text: part }));
    }
    fieldWrap.appendChild(labelContainer);

    const selectId = `rc_select_${Math.floor(Math.random() * 1000)}`;
    const listboxId = `${selectId}_list`;
    const selectRoot = el(
      "div",
      `ant-select ${multiple ? "ant-select-multiple" : "ant-select-single"} ant-select-show-search sc-select`
    );
    const selector = el("div", "ant-select-selector");
    const searchInput = el("input", "ant-select-selection-search-input", {
      id: selectId,
      "aria-controls": listboxId,
    });

    let selectedValues = Array.isArray(initialValues[key])
      ? [...initialValues[key]]
      : initialValues[key]
        ? [initialValues[key]]
        : [];
    let isOpen = false;

    reactState.selects[key] = {
      selected: [...selectedValues],
      searchQueries: [],
      removedTags: [],
    };

    // Mount portal dropdown in document.body
    const dropdown = el("div", "ant-select-dropdown ant-select-dropdown-hidden", {
      style: { display: "none" },
    });
    const a11yHiddenBox = el("div", "ant-select-a11y", {
      role: "listbox",
      id: listboxId,
      style: { height: "0px", width: "0px", overflow: "hidden" },
    });
    const virtualHolder = el("div", "rc-virtual-list", {}, [
      el("div", "rc-virtual-list-holder"),
    ]);
    const listContainer = virtualHolder.querySelector(".rc-virtual-list-holder");
    dropdown.appendChild(a11yHiddenBox);
    dropdown.appendChild(virtualHolder);
    doc.body.appendChild(dropdown);

    function renderSelectorItems() {
      // Clear selector children and re-render current selection + search input
      while (selector.firstChild) {
        selector.removeChild(selector.firstChild);
      }
      if (multiple) {
        const overflow = el("div", "ant-select-selection-overflow");
        for (const val of selectedValues) {
          const removeBtn = el("span", "ant-select-selection-item-remove", { text: "×" });
          const tagItem = el("span", "ant-select-selection-item", { title: val }, [
            el("span", "ant-select-selection-item-content", { text: val }),
            removeBtn,
          ]);
          removeBtn.addEventListener("mousedown", (e) => {
            e.stopPropagation();
          });
          removeBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            // Async DOM removal on next microtask/tick to verify wait-for-removal
            setTimeout(() => {
              selectedValues = selectedValues.filter((item) => item !== val);
              reactState.selects[key].selected = [...selectedValues];
              reactState.selects[key].removedTags.push(val);
              renderSelectorItems();
            }, 10);
          });
          overflow.appendChild(el("div", "ant-select-selection-overflow-item", {}, [tagItem]));
        }
        overflow.appendChild(
          el("div", "ant-select-selection-overflow-item ant-select-selection-overflow-item-suffix", {}, [
            el("div", "ant-select-selection-search", {}, [searchInput]),
          ])
        );
        selector.appendChild(overflow);
      } else {
        selector.appendChild(el("span", "ant-select-selection-search", {}, [searchInput]));
        if (selectedValues.length > 0) {
          selector.appendChild(
            el("span", "ant-select-selection-item", {
              title: selectedValues[0],
              text: selectedValues[0],
            })
          );
        } else {
          selector.appendChild(
            el("span", "ant-select-selection-placeholder", { text: "Chọn..." })
          );
        }
      }
    }

    function renderDropdownOptions(filterText = "") {
      while (a11yHiddenBox.firstChild) a11yHiddenBox.removeChild(a11yHiddenBox.firstChild);
      while (listContainer.firstChild) listContainer.removeChild(listContainer.firstChild);

      const q = filterText.trim().toLowerCase();
      const filtered = q
        ? allOptions.filter((opt) => opt.toLowerCase().includes(q))
        : allOptions;

      // Render hidden a11y decoy option nodes first inside [role="listbox"]
      for (const optText of filtered.slice(0, 3)) {
        const hiddenOpt = el("div", "ant-select-item ant-select-item-option", {
          role: "option",
          text: optText,
        });
        hiddenOpt.addEventListener("click", () => {
          reactState.a11yHiddenOptionClicks += 1;
        });
        a11yHiddenBox.appendChild(hiddenOpt);
      }

      // Simulate rc-virtual-list mounting at most 10 options when unfiltered!
      const virtualSlice = filtered.slice(0, 10);
      for (const optText of virtualSlice) {
        const optionEl = el(
          "div",
          "ant-select-item ant-select-item-option",
          { title: optText },
          [el("div", "ant-select-item-option-content", { text: optText })]
        );
        optionEl.addEventListener("click", () => {
          if (multiple) {
            if (!selectedValues.includes(optText)) {
              selectedValues.push(optText);
              reactState.selects[key].selected = [...selectedValues];
              renderSelectorItems();
            }
          } else {
            selectedValues = [optText];
            reactState.selects[key].selected = [...selectedValues];
            renderSelectorItems();
            closePortal();
          }
        });
        listContainer.appendChild(optionEl);
      }
    }

    function openPortal() {
      if (isOpen) return;
      isOpen = true;
      dropdown.classList.remove("ant-select-dropdown-hidden");
      dropdown.style.display = "block";
      trackDropdownOpen(dropdown);
      renderDropdownOptions(searchInput.value);
    }

    function closePortal() {
      if (!isOpen) return;
      isOpen = false;
      dropdown.classList.add("ant-select-dropdown-hidden");
      dropdown.style.display = "none";
      trackDropdownClose(dropdown);
    }

    selector.addEventListener("mousedown", () => {
      openPortal();
    });

    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        openPortal();
      } else if (e.key === "Escape") {
        closePortal();
      }
    });

    searchInput.addEventListener("input", () => {
      reactState.selects[key].searchQueries.push(searchInput.value);
      if (isOpen) {
        renderDropdownOptions(searchInput.value);
      }
    });

    searchInput.addEventListener("blur", () => {
      closePortal();
    });

    renderSelectorItems();
    selectRoot.appendChild(selector);
    fieldWrap.appendChild(selectRoot);
    return fieldWrap;
  }

  // 2. Build the real "Thông tin ra viện" modal body
  const mainBody = el("div", "ant-modal-body sc-modal-body");
  mainBody.appendChild(
    createTextareaField(
      DISCHARGE_FIELD_KEYS.CHANDOAN_RA_VIEN_MO_TA,
      "Chẩn đoán ra viện (mô tả chi tiết)"
    )
  );
  mainBody.appendChild(
    createContentEditableField(
      DISCHARGE_FIELD_KEYS.PHUONG_PHAP_DIEU_TRI,
      "Phương pháp điều trị*"
    )
  );
  mainBody.appendChild(
    createContentEditableField(
      DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY,
      "Quá trình bệnh lý và diễn biến lâm sàng"
    )
  );
  mainBody.appendChild(
    createContentEditableField(
      DISCHARGE_FIELD_KEYS.TOM_TAT_KET_QUA_CLS,
      "Tóm tắt kết quả CLS"
    )
  );
  mainBody.appendChild(
    createTextareaField(
      DISCHARGE_FIELD_KEYS.LOI_DAN_BAC_SI,
      "Lời dặn bác sĩ",
      true
    )
  );
  mainBody.appendChild(
    createContentEditableField(
      DISCHARGE_FIELD_KEYS.TINH_TRANG_NGUOI_BENH,
      "Tình trạng người bệnh"
    )
  );
  mainBody.appendChild(
    createContentEditableField(
      DISCHARGE_FIELD_KEYS.HUONG_DIEU_TRI,
      "Hướng điều trị và các chế độ tiếp theo"
    )
  );
  mainBody.appendChild(
    createSelectField(DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN, ["Tình trạng ra viện", "*"], {
      allOptions: ["Chuyển viện", "Ra viện", "Xin về", "Tử vong"],
    })
  );
  mainBody.appendChild(
    createSelectField(DISCHARGE_FIELD_KEYS.KET_QUA_DIEU_TRI, ["Kết quả điều trị", "*"], {
      allOptions: ["Khỏi", "Đỡ", "Không thay đổi", "Nặng hơn"],
    })
  );
  mainBody.appendChild(
    createSelectField(DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM, ["Phòng hẹn khám"], {
      multiple: true,
      allOptions: roomOptions,
    })
  );
  mainBody.appendChild(
    createSelectField(DISCHARGE_FIELD_KEYS.LOAI_HEN_KHAM, ["Loại hẹn khám"], {
      allOptions: ["Khám thường", "Hẹn tái khám", "Khám chuyên khoa"],
    })
  );

  // 3. Collapsible "Thông tin khác" section (fields 12 & 13 mount on expand if initially collapsed)
  const collapseHeader = el("div", "ant-collapse-header", {
    role: "button",
    "aria-expanded": otherInfoExpandedInitially ? "true" : "false",
    text: "Thông tin khác",
  });
  const collapseContentBox = el("div", "ant-collapse-content-box");
  const collapseContent = el(
    "div",
    `ant-collapse-content ${otherInfoExpandedInitially ? "ant-collapse-content-active" : "ant-collapse-content-inactive"}`,
    { style: { display: otherInfoExpandedInitially ? "block" : "none" } },
    [collapseContentBox]
  );
  const collapseItem = el(
    "div",
    `ant-collapse-item ${otherInfoExpandedInitially ? "ant-collapse-item-active" : ""}`,
    {},
    [collapseHeader, collapseContent]
  );
  const collapseRoot = el("div", "ant-collapse sc-collapse", {}, [collapseItem]);

  function mountOtherInfoFields() {
    if (collapseContentBox.children.length > 0) return;
    collapseContentBox.appendChild(
      createSelectField(DISCHARGE_FIELD_KEYS.TEN_TRUONG_KHOA, ["Tên trưởng khoa", "*"], {
        allOptions: staffHeadOptions,
      })
    );
    collapseContentBox.appendChild(
      createSelectField(DISCHARGE_FIELD_KEYS.THU_TRUONG_DON_VI, ["Thủ trưởng đơn vị", "*"], {
        allOptions: directorOptions,
      })
    );
  }

  if (otherInfoExpandedInitially) {
    mountOtherInfoFields();
  }

  collapseHeader.addEventListener("click", () => {
    const currentlyExpanded = collapseHeader.getAttribute("aria-expanded") === "true";
    const nextExpanded = !currentlyExpanded;
    // Simulate slight async React mount when expanding
    setTimeout(() => {
      collapseHeader.setAttribute("aria-expanded", nextExpanded ? "true" : "false");
      collapseItem.classList.toggle("ant-collapse-item-active", nextExpanded);
      collapseContent.classList.toggle("ant-collapse-content-active", nextExpanded);
      collapseContent.classList.toggle("ant-collapse-content-inactive", !nextExpanded);
      collapseContent.style.display = nextExpanded ? "block" : "none";
      if (nextExpanded) {
        mountOtherInfoFields();
      }
    }, 10);
  });

  mainBody.appendChild(collapseRoot);

  // 4. Footer with "Lưu" and Close buttons (must NEVER be clicked by extension)
  const saveBtn = el("button", "ant-btn ant-btn-primary", { type: "button", text: "Lưu" });
  saveBtn.addEventListener("click", () => {
    reactState.saveClicks += 1;
  });
  const closeBtn = el("button", "ant-modal-close", { type: "button", text: "×" });
  closeBtn.addEventListener("click", () => {
    reactState.closeClicks += 1;
  });

  const dischargeWrap = el(
    "div",
    "ant-modal-wrap sc-discharge-wrap",
    { style: { display: dischargeModalVisible ? "block" : "none" } },
    [
      el("div", "ant-modal sc-discharge-modal", { style: { width: "85%" } }, [
        el("div", "ant-modal-content", {}, [
          closeBtn,
          el("div", "ant-modal-header", {}, [
            el("div", "ant-modal-title", { text: "Thông tin ra viện" }),
          ]),
          mainBody,
          el("div", "ant-modal-footer", {}, [saveBtn]),
        ]),
      ]),
    ]
  );
  doc.body.appendChild(dischargeWrap);

  return {
    dischargeWrap,
    decoyWrap,
    collapseHeader,
    reactState,
    saveBtn,
    closeBtn,
  };
}

describe("Discharge Phase 02: HIS Modal Locator, Occupancy Inspector & Autofill Engine", () => {
  it("discriminates active 'Thông tin ra viện' modal from closed wraps and 'Kết thúc điều trị' decoy", async () => {
    // Case A: Both closed -> MODAL_NOT_OPEN
    const h1 = createDomHarness();
    buildHisDischargeFixture(h1, { dischargeModalVisible: false, decoyModalVisible: false });
    assert.equal(findDischargeModal({ doc: h1.doc, win: h1.win }), null);
    const closedInspect = await inspectDischargeModalOccupancy({
      doc: h1.doc,
      win: h1.win,
      pollIntervalMs: 1,
    });
    assert.equal(closedInspect.ok, false);
    assert.equal(closedInspect.code, "MODAL_NOT_OPEN");

    // Case B: Only decoy "Kết thúc điều trị" visible -> MODAL_NOT_OPEN
    const h2 = createDomHarness();
    buildHisDischargeFixture(h2, { dischargeModalVisible: false, decoyModalVisible: true });
    assert.equal(findDischargeModal({ doc: h2.doc, win: h2.win }), null);
    const decoyAutofill = await autofillDischargeModal({
      surgeryData: { chanDoan: "Trượt đốt sống L5S1", tenDichVu: "TLIF" },
      doc: h2.doc,
      win: h2.win,
      pollIntervalMs: 1,
    });
    assert.equal(decoyAutofill.ok, false);
    assert.equal(decoyAutofill.code, "MODAL_NOT_OPEN");

    // Case C: Real "Thông tin ra viện" visible alongside hidden decoy -> locates exact modal
    const h3 = createDomHarness();
    const fixture = buildHisDischargeFixture(h3, {
      dischargeModalVisible: true,
      decoyModalVisible: false,
    });
    const found = findDischargeModal({ doc: h3.doc, win: h3.win });
    assert.ok(found);
    assert.equal(found.modalWrap, fixture.dischargeWrap);
    assert.equal(found.titleText, "Thông tin ra viện");
  });

  it("resolves duplicate-id 'Lời dặn bác sĩ' inner textarea, expands collapsed 'Thông tin khác', and executes full overwrite_all autofill", async () => {
    const harness = createDomHarness();
    const fixture = buildHisDischargeFixture(harness, {
      dischargeModalVisible: true,
      otherInfoExpandedInitially: false,
      initialValues: {
        [DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM]: [
          "A001 - PHÒNG KHÁM NỘI",
          "B015.LS27.1 - PHÒNG KHÁM CỘT SỐNG",
        ],
      },
    });

    const modal = findDischargeModal({ doc: harness.doc, win: harness.win });
    assert.ok(modal);

    // Before expansion, duplicate-id "Lời dặn bác sĩ" must resolve to the inner TEXTAREA, not wrapper div
    const adviceTextarea = locateFieldControl(modal.modalContent, {
      key: DISCHARGE_FIELD_KEYS.LOI_DAN_BAC_SI,
      label: "Lời dặn bác sĩ",
      controlType: "autocomplete-textarea",
    });
    assert.ok(adviceTextarea);
    assert.equal(adviceTextarea.tagName, "TEXTAREA");
    assert.equal(adviceTextarea.id, "rc_select_77");

    // Execute full overwrite_all autofill
    const result = await autofillDischargeModal({
      surgeryData: {
        chanDoan: "Xẹp đốt sống\nT11, T7 <nặng> & loãng xương",
        tenDichVu: "[VD2.T] Cố định cột sống (TLIF)",
      },
      settings: {
        templateCase: TEMPLATE_CASES.LUNG,
        doctorCode: "VD01207",
        doctorName: "Vũ Văn Cường",
      },
      mode: AUTOFILL_MODES.OVERWRITE_ALL,
      doc: harness.doc,
      win: harness.win,
      pollIntervalMs: 2,
      timeoutMs: 400,
    });

    assert.equal(result.ok, true);
    assert.equal(result.filledCount, 13);
    assert.equal(result.skippedCount, 0);
    assert.equal(result.warningCount, 1);
    assert.equal(result.warnings[0].key, DISCHARGE_FIELD_KEYS.THOI_GIAN_RA_VIEN);

    // 1. Collapsed "Thông tin khác" was expanded
    assert.equal(fixture.collapseHeader.getAttribute("aria-expanded"), "true");

    // 2. Textareas updated via native setter + React input/change events, AutoComplete escaped
    assert.equal(
      fixture.reactState.textareas[DISCHARGE_FIELD_KEYS.CHANDOAN_RA_VIEN_MO_TA].value,
      "Xẹp đốt sống T11, T7 <nặng> & loãng xương"
    );
    assert.equal(
      fixture.reactState.textareas[DISCHARGE_FIELD_KEYS.CHANDOAN_RA_VIEN_MO_TA].inputEvents,
      1
    );
    assert.equal(
      fixture.reactState.textareas[DISCHARGE_FIELD_KEYS.LOI_DAN_BAC_SI].value,
      DISCHARGE_ADVICE_TEXT
    );
    assert.equal(fixture.reactState.autocompleteBlurred, true);

    // 3. ContentEditable fields: plain text vs bold HTML (paste + input + blur, escaped XSS)
    const courseState = fixture.reactState.contentEditables[DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY];
    assert.ok(courseState.pasteEvents >= 1);
    assert.equal(courseState.inputEvents, 1);
    assert.equal(courseState.blurEvents, 1);
    assert.equal(courseState.usedPlainInsertTextOnly, false);
    assert.ok(courseState.html.startsWith("<b>"));
    assert.ok(courseState.html.includes("&lt;nặng&gt; &amp; loãng xương"));
    assert.ok(courseState.html.includes("đỡ đau lưng"));

    const adviceCeState = fixture.reactState.contentEditables[DISCHARGE_FIELD_KEYS.HUONG_DIEU_TRI];
    assert.equal(adviceCeState.html, `<b>${DISCHARGE_ADVICE_TEXT}</b>`);
    assert.equal(adviceCeState.usedPlainInsertTextOnly, false);

    assert.equal(
      fixture.reactState.contentEditables[DISCHARGE_FIELD_KEYS.PHUONG_PHAP_DIEU_TRI].text,
      "Cố định cột sống (TLIF)"
    );
    assert.equal(
      fixture.reactState.contentEditables[DISCHARGE_FIELD_KEYS.TINH_TRANG_NGUOI_BENH].text,
      PATIENT_CONDITION_TEXT
    );

    // 4. All 6 AntD v4 Selects executed sequentially (never 2 portals open at once)
    assert.equal(fixture.reactState.maxConcurrentDropdowns, 1);
    assert.equal(fixture.reactState.a11yHiddenOptionClicks, 0);

    assert.deepEqual(fixture.reactState.selects[DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN].selected, [
      DISCHARGE_STATUS_TEXT,
    ]);
    assert.deepEqual(fixture.reactState.selects[DISCHARGE_FIELD_KEYS.KET_QUA_DIEU_TRI].selected, [
      TREATMENT_RESULT_TEXT,
    ]);
    assert.deepEqual(fixture.reactState.selects[DISCHARGE_FIELD_KEYS.LOAI_HEN_KHAM].selected, [
      FOLLOWUP_TYPE_TEXT,
    ]);

    // Multi-tag Phòng hẹn khám cleared stale A001 tag and kept target without duplicates
    assert.deepEqual(fixture.reactState.selects[DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM].removedTags, [
      "A001 - PHÒNG KHÁM NỘI",
    ]);
    assert.deepEqual(fixture.reactState.selects[DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM].selected, [
      FOLLOWUP_ROOM_TEXT,
    ]);

    // 5. Exact VD01207 vs VD01772 disambiguation even when VD01772 appears first in list
    assert.deepEqual(fixture.reactState.selects[DISCHARGE_FIELD_KEYS.TEN_TRUONG_KHOA].selected, [
      "VD01207 - Vũ Văn Cường",
    ]);
    assert.deepEqual(fixture.reactState.selects[DISCHARGE_FIELD_KEYS.THU_TRUONG_DON_VI].selected, [
      "VD01207 - Vũ Văn Cường",
    ]);

    // 6. Never clicks Lưu or Close
    assert.equal(fixture.reactState.saveClicks, 0);
    assert.equal(fixture.reactState.closeClicks, 0);
  });

  it("inspects occupancy accurately and preserves pre-filled fields in 'fill_empty_only' mode while clearing/filtering virtualized room in 'overwrite_all'", async () => {
    const harness = createDomHarness();
    const fixture = buildHisDischargeFixture(harness, {
      dischargeModalVisible: true,
      otherInfoExpandedInitially: true,
      initialValues: {
        [DISCHARGE_FIELD_KEYS.CHANDOAN_RA_VIEN_MO_TA]: "Chẩn đoán cũ đã nhập tay",
        [DISCHARGE_FIELD_KEYS.TINH_TRANG_NGUOI_BENH]: "Tạm ổn",
        [DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM]: ["A002 - PHÒNG KHÁM NGOẠI"],
        [DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN]: "Xin về",
      },
    });

    const inspection = await inspectDischargeModalOccupancy({
      doc: harness.doc,
      win: harness.win,
      pollIntervalMs: 2,
    });
    assert.equal(inspection.ok, true);
    assert.equal(inspection.hasOccupiedFields, true);
    assert.deepEqual(
      inspection.occupiedFields.map((f) => f.key),
      [
        DISCHARGE_FIELD_KEYS.CHANDOAN_RA_VIEN_MO_TA,
        DISCHARGE_FIELD_KEYS.TINH_TRANG_NGUOI_BENH,
        DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN,
        DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM,
      ]
    );
    assert.equal(inspection.emptyFields.length, 9);

    // Run fill_empty_only -> 4 occupied fields untouched, 9 empty fields populated
    const fillEmptyRes = await autofillDischargeModal({
      surgeryData: {
        chanDoan: "Trượt đốt sống C5C6",
        tenDichVu: "[VD2.T] Giải ép cổ trước",
      },
      templateCase: TEMPLATE_CASES.CO,
      mode: AUTOFILL_MODES.FILL_EMPTY_ONLY,
      inspection,
      doc: harness.doc,
      win: harness.win,
      pollIntervalMs: 2,
      timeoutMs: 400,
    });

    assert.equal(fillEmptyRes.ok, true);
    assert.equal(fillEmptyRes.skippedCount, 4);
    assert.equal(fillEmptyRes.filledCount, 9);

    // Pre-filled values must remain intact
    assert.equal(
      fixture.reactState.textareas[DISCHARGE_FIELD_KEYS.CHANDOAN_RA_VIEN_MO_TA].value,
      "Chẩn đoán cũ đã nhập tay"
    );
    assert.equal(
      fixture.reactState.contentEditables[DISCHARGE_FIELD_KEYS.TINH_TRANG_NGUOI_BENH].text,
      "Tạm ổn"
    );
    assert.deepEqual(fixture.reactState.selects[DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN].selected, [
      "Xin về",
    ]);
    assert.deepEqual(fixture.reactState.selects[DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM].selected, [
      "A002 - PHÒNG KHÁM NGOẠI",
    ]);

    // Empty "Cổ" template was populated with bold HTML
    assert.ok(
      fixture.reactState.contentEditables[DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY].html.includes(
        "đỡ đau cổ"
      )
    );

    // Now run overwrite_all -> virtualized "PHÒNG KHÁM CỘT SỐNG" (index > 10) must be found via search filter
    // after removing A002 tag
    const overwriteRes = await autofillDischargeModal({
      surgeryData: {
        chanDoan: "Trượt đốt sống C5C6",
        tenDichVu: "[VD2.T] Giải ép cổ trước",
      },
      templateCase: TEMPLATE_CASES.CO,
      mode: AUTOFILL_MODES.OVERWRITE_ALL,
      doc: harness.doc,
      win: harness.win,
      pollIntervalMs: 2,
      timeoutMs: 400,
    });

    assert.equal(overwriteRes.ok, true);
    assert.equal(overwriteRes.filledCount, 13);
    assert.deepEqual(fixture.reactState.selects[DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM].removedTags, [
      "A002 - PHÒNG KHÁM NGOẠI",
    ]);
    assert.deepEqual(fixture.reactState.selects[DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM].selected, [
      FOLLOWUP_ROOM_TEXT,
    ]);
    assert.equal(
      fixture.reactState.selects[DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM].searchQueries.includes(
        "PHÒNG KHÁM CỘT SỐNG"
      ),
      true
    );
    assert.equal(fixture.reactState.saveClicks, 0);
  });

  it("reports non-fatal field warning when custom doctor exists in 'Tên trưởng khoa*' but is absent from 'Thủ trưởng đơn vị*'", async () => {
    const harness = createDomHarness();
    const fixture = buildHisDischargeFixture(harness, {
      dischargeModalVisible: true,
      otherInfoExpandedInitially: true,
      staffHeadOptions: ["VD01207 - Vũ Văn Cường", "VD01772 - Vũ Văn Cường (B)"],
      directorOptions: ["VD01207 - Vũ Văn Cường"], // VD01772 absent!
    });

    const res = await autofillDischargeModal({
      surgeryData: {
        chanDoan: "Thoát vị đĩa đệm L4L5",
        tenDichVu: "Lấy nhân đệm",
      },
      settings: {
        templateCase: TEMPLATE_CASES.LUNG,
        doctorCode: "VD01772",
        doctorName: "Vũ Văn Cường (B)",
      },
      mode: AUTOFILL_MODES.OVERWRITE_ALL,
      doc: harness.doc,
      win: harness.win,
      pollIntervalMs: 2,
      timeoutMs: 40,
    });

    assert.equal(res.ok, true);
    assert.equal(res.filledCount, 12);
    assert.equal(res.warningCount, 2);
    const directorWarning = res.warnings.find(
      (w) => w.key === DISCHARGE_FIELD_KEYS.THU_TRUONG_DON_VI
    );
    assert.ok(directorWarning);
    assert.equal(directorWarning.code, "MISSING_OPTION");

    // Tên trưởng khoa* selected VD01772 accurately
    assert.deepEqual(fixture.reactState.selects[DISCHARGE_FIELD_KEYS.TEN_TRUONG_KHOA].selected, [
      "VD01772 - Vũ Văn Cường (B)",
    ]);
    // Thủ trưởng đơn vị* MUST NOT accidentally select VD01207!
    assert.deepEqual(fixture.reactState.selects[DISCHARGE_FIELD_KEYS.THU_TRUONG_DON_VI].selected, []);
    assert.equal(fixture.reactState.saveClicks, 0);
  });

  it("aborts all writes on missing chanDoan and stops cleanly when AbortSignal triggers", async () => {
    const harness = createDomHarness();
    const fixture = buildHisDischargeFixture(harness, {
      dischargeModalVisible: true,
      otherInfoExpandedInitially: true,
    });

    const missingDiag = await autofillDischargeModal({
      surgeryData: { chanDoan: null, tenDichVu: "[VD2.T] Phẫu thuật cột sống" },
      doc: harness.doc,
      win: harness.win,
      pollIntervalMs: 1,
    });
    assert.equal(missingDiag.ok, false);
    assert.equal(missingDiag.code, "MISSING_DIAGNOSIS");
    assert.equal(
      fixture.reactState.contentEditables[DISCHARGE_FIELD_KEYS.PHUONG_PHAP_DIEU_TRI].text,
      ""
    );

    // AbortSignal pre-aborted stops immediately without touching DOM
    const controller = new AbortController();
    controller.abort();
    const aborted = await autofillDischargeModal({
      surgeryData: { chanDoan: "Trượt L4L5", tenDichVu: "TLIF" },
      doc: harness.doc,
      win: harness.win,
      signal: controller.signal,
      pollIntervalMs: 1,
    });
    assert.equal(aborted.ok, false);
    assert.equal(aborted.code, "ABORTED");
    assert.equal(aborted.filledCount, 0);
    assert.equal(fixture.reactState.saveClicks, 0);
  });

  it("detects live HIS modal when .ant-modal-title is absent and .ant-modal-header appends patient info", () => {
    const harness = createDomHarness();
    const { doc, win, el } = harness;

    const modalWrap = el(
      "div",
      "ant-modal-wrap modal-template-wrapper default ant-modal-centered",
      { style: { display: "block" } },
      [
        el("div", "ant-modal sc-kAyceB", { style: { display: "inline-block" } }, [
          el("div", "ant-modal-content", {}, [
            el("div", "ant-modal-header", {}, [
              el("div", "title", {}, [
                el("span", "", {}, [el("b", "", { text: "Thông tin ra viện" })]),
                el("span", "", { text: "Đỗ Thị Hiền  - Nữ - 74 tuổi" }),
              ]),
            ]),
            el("div", "ant-modal-body"),
          ]),
        ]),
      ]
    );
    doc.body.appendChild(modalWrap);

    const found = findDischargeModal({ doc, win });
    assert.ok(found, "Expected live HIS custom .ant-modal-header to be detected");
    assert.equal(found.modalWrap, modalWrap);
    assert.equal(found.titleText, "Thông tin ra viện");
  });
});
