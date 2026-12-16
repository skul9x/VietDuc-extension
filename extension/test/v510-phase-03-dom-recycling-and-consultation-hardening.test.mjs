import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  STORAGE_KEYS,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import { buildConsultationAutofillPayload } from "../src/shared/consultation-domain.js";
import {
  DEFAULT_MAX_UNFILTERED_OPTIONS,
  areSettingsEqual,
  createStaffPickerController,
  initPopupApp,
  prepareStaffCatalog,
} from "../src/popup/popup.js";
import {
  DEFAULT_MAX_LABEL_TEXT_LENGTH,
  buildLabelIndex,
  normalizeConsultationLabel,
} from "../src/content/antd-dom-helpers.js";
import { locateFieldControlFromIndex } from "../src/content/discharge-modal-locator.js";
import {
  findConsultationContainer,
  hasAnyConsultationMarker,
  locateConsultationFieldControlFromIndex,
  readConsultationControlValue,
} from "../src/content/consultation-modal-locator.js";
import {
  autofillConsultationForm,
  readConsultationDemographicsFromDom,
} from "../src/content/consultation-autofill-engine.js";
import { showDischargeConflictModal } from "../src/content/discharge-conflict-modal.js";
import { initContentApp } from "../src/content/content-main.js";

const POPUP_EL_IDS = [
  "origin-chip",
  "auth-error-banner",
  "auth-error-text",
  "main-view",
  "settings-toggle-btn",
  "settings-section",
  "settings-back-btn",
  "tab-discharge",
  "tab-consultation",
  "panel-discharge",
  "panel-consultation",
  "case-lung-btn",
  "case-co-btn",
  "mode-ravien-btn",
  "mode-chuyentuyen-btn",
  "autofill-btn",
  "autofill-status",
  "patient-address-value",
  "copy-address-btn",
  "cover-sheet-badge",
  "cover-sheet-p478-badge",
  "cover-sheet-mucb-badge",
  "cover-sheet-signer",
  "cover-sheet-sign-btn",
  "cover-sheet-status",
  "referral-section",
  "referral-title",
  "referral-badge",
  "referral-p036-badge",
  "referral-p060-badge",
  "referral-p1324-badge",
  "referral-p025-badge",
  "referral-p054-badge",
  "referral-info",
  "discharge-sign-btn",
  "referral-sign-btn",
  "referral-status",
  "form-legend",
  "form-legend-list",
  "muc-a-badge",
  "muc-a-check-btn",
  "muc-a-subbadge",
  "muc-a-info",
  "muc-a-open-btn",
  "preop-stage-badge",
  "preop-care-date-select",
  "preop-case-lung-btn",
  "preop-case-co-btn",
  "preop-care-btn",
  "preop-enema-btn",
  "preop-medicine-btn",
  "preop-cement-btn",
  "preop-meal-date-select",
  "preop-meal-btn",
  "preop-status",
  "consult-autofill-btn",
  "consult-autofill-status",
  "consult-extract-badge",
  "consult-extract-check-btn",
  "consult-extract-info",
  "consult-extract-sign-btn",
  "consult-extract-status",
  "setting-case-lung",
  "setting-case-co",
  "setting-mode-ravien",
  "setting-mode-chuyentuyen",
  "reload-staff-btn",
  "staff-status",
  "copy-dept-head-btn",
  "clear-secretary-btn",
  "settings-save-btn",
  "settings-reset-btn",
  "settings-save-status",
  // 5 Settings Staff Picker element groups:
  "setting-dept-head-current",
  "dept-head-search-input",
  "dept-head-select",
  "dept-head-code-input",
  "dept-head-name-input",
  "setting-director-current",
  "director-search-input",
  "director-select",
  "director-code-input",
  "director-name-input",
  "setting-chair-current",
  "chair-search-input",
  "chair-select",
  "chair-code-input",
  "chair-name-input",
  "setting-surgeon-current",
  "surgeon-search-input",
  "surgeon-select",
  "surgeon-code-input",
  "surgeon-name-input",
  "setting-secretary-current",
  "secretary-search-input",
  "secretary-select",
  "secretary-code-input",
  "secretary-name-input",
];

const flushMicrotasks = async (cycles = 12) => {
  for (let i = 0; i < cycles; i += 1) {
    await Promise.resolve();
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
};

function makeStaffCatalog(count = 1500) {
  return Array.from({ length: count }, (_, idx) => {
    const num = String(idx + 1).padStart(4, "0");
    const ma = idx === 0 ? "VD01207" : idx === 1 ? "VD01244" : `NV${num}`;
    const ten =
      idx === 0
        ? "Vũ Văn Cường"
        : idx === 1
          ? "Đỗ Mạnh Hùng"
          : idx === 1498
            ? "Nguyễn Thị Hoàng Mai"
            : `Bác sĩ Số ${num}`;
    return {
      id: idx + 1,
      ma,
      ten,
      tenChucVu: "Bác sĩ",
      label: `${ma} - ${ten}`,
    };
  });
}

function createTrackedStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  const listeners = new Set();

  return {
    store,
    storageOnChanged: {
      addListener(fn) {
        listeners.add(fn);
      },
      removeListener(fn) {
        listeners.delete(fn);
      },
      emit(changes, areaName = "local") {
        for (const fn of [...listeners]) {
          fn(changes, areaName);
        }
      },
    },
    storage: {
      async get(keys) {
        if (keys == null) {
          return Object.fromEntries(store.entries());
        }
        const list = Array.isArray(keys)
          ? keys
          : typeof keys === "string"
            ? [keys]
            : Object.keys(keys);
        const out = {};
        for (const k of list) {
          if (store.has(k)) {
            out[k] = store.get(k);
          }
        }
        return out;
      },
      async set(items) {
        const changes = {};
        for (const [k, v] of Object.entries(items ?? {})) {
          const oldValue = store.has(k) ? store.get(k) : undefined;
          store.set(k, v);
          changes[k] = { oldValue, newValue: v };
        }
        if (Object.keys(changes).length > 0) {
          for (const fn of [...listeners]) {
            fn(changes, "local");
          }
        }
      },
      async remove(keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        for (const k of list) {
          store.delete(k);
        }
      },
    },
  };
}

function createPopupDomEnv() {
  const elements = new Map();
  const winListeners = new Map();
  const createCountsByTag = new Map();

  function createEl(tagName, id = "") {
    const tag = String(tagName).toUpperCase();
    const listeners = new Map();
    const attributes = new Map();
    const children = [];
    let text = "";
    let className = "";
    let value = "";
    let hidden = false;
    let disabled = false;
    let selected = false;
    let open = false;
    let appendCalls = 0;

    const el = {
      tagName: tag,
      nodeType: 1,
      style: {},
      title: "",
      id,
      _listeners: listeners,
      get _appendCalls() {
        return appendCalls;
      },
      resetAppendCalls() {
        appendCalls = 0;
      },
      get className() {
        return className;
      },
      set className(v) {
        className = String(v ?? "");
      },
      get hidden() {
        return hidden;
      },
      set hidden(v) {
        hidden = Boolean(v);
      },
      get disabled() {
        return disabled;
      },
      set disabled(v) {
        disabled = Boolean(v);
      },
      get selected() {
        return selected;
      },
      set selected(v) {
        selected = Boolean(v);
      },
      get open() {
        return open;
      },
      set open(v) {
        open = Boolean(v);
      },
      get value() {
        if (tag === "SELECT" && !value && children.length > 0) {
          const sel = children.find((c) => c.selected) ?? children[0];
          return sel?.value ?? "";
        }
        return value;
      },
      set value(v) {
        value = String(v ?? "");
        if (tag === "SELECT") {
          for (const opt of children) {
            opt.selected = opt.value === value;
          }
        }
      },
      get children() {
        return children;
      },
      get firstChild() {
        return children[0] ?? null;
      },
      get textContent() {
        if (children.length === 0) {
          return text;
        }
        return text + children.map((c) => c.textContent).join("");
      },
      set textContent(v) {
        text = String(v ?? "");
        children.length = 0;
      },
      appendChild(child) {
        appendCalls += 1;
        if (child?.isFragment) {
          for (const sub of child.children) {
            children.push(sub);
          }
          return child;
        }
        children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = children.indexOf(child);
        if (idx >= 0) {
          children.splice(idx, 1);
        }
        return child;
      },
      setAttribute(name, val) {
        attributes.set(name, String(val));
      },
      getAttribute(name) {
        return attributes.has(name) ? attributes.get(name) : null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) {
          listeners.set(type, new Set());
        }
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(event) {
        const evt = typeof event === "string" ? { type: event } : event;
        evt.target ??= el;
        evt.preventDefault ??= () => {};
        evt.stopPropagation ??= () => {};
        for (const fn of listeners.get(evt.type) ?? []) {
          fn(evt);
        }
      },
      click() {
        el.dispatchEvent({ type: "click" });
      },
      focus() {},
    };
    return el;
  }

  for (const id of POPUP_EL_IDS) {
    const tag = id.endsWith("-select")
      ? "select"
      : id.endsWith("-input")
        ? "input"
        : id === "form-legend"
          ? "details"
          : id.endsWith("-btn") ||
              id.startsWith("tab-") ||
              id.startsWith("setting-case-") ||
              id.startsWith("setting-mode-")
            ? "button"
            : "div";
    elements.set(id, createEl(tag, id));
  }
  elements.get("panel-consultation").hidden = true;
  elements.get("settings-section").hidden = true;
  elements.get("auth-error-banner").hidden = true;

  const tabListEl = createEl("div", "tablist");

  const doc = {
    getElementById(id) {
      return elements.get(id) ?? null;
    },
    querySelector(selector) {
      if (selector === '[role="tablist"]') {
        return tabListEl;
      }
      return null;
    },
    createElement(tag) {
      const normalizedTag = String(tag).toLowerCase();
      createCountsByTag.set(normalizedTag, (createCountsByTag.get(normalizedTag) ?? 0) + 1);
      return createEl(normalizedTag);
    },
    createDocumentFragment() {
      const children = [];
      return {
        isFragment: true,
        children,
        appendChild(child) {
          children.push(child);
          return child;
        },
      };
    },
  };

  const win = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) {
        winListeners.set(type, new Set());
      }
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const evt = typeof event === "string" ? { type: event } : event;
      for (const fn of winListeners.get(evt.type) ?? []) {
        fn(evt);
      }
    },
  };

  return {
    doc,
    win,
    elements,
    getOptionCreateCount: () => createCountsByTag.get("option") ?? 0,
    resetOptionCreateCount: () => createCountsByTag.set("option", 0),
  };
}

function createConsultationDomHarness(
  initialHref = `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=587722`
) {
  let activeElement = null;
  let getComputedStyleCalls = 0;
  const mutationObservers = new Set();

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
  class StubInputEvent extends StubEvent {}
  class StubKeyboardEvent extends StubEvent {}
  class StubMouseEvent extends StubEvent {}
  class StubFocusEvent extends StubEvent {}

  function notifyMutations(target) {
    for (const obs of mutationObservers) {
      if (obs._active) {
        obs._callback([{ type: "childList", target }], obs);
      }
    }
  }

  class StubMutationObserver {
    constructor(callback) {
      this._callback = callback;
      this._active = false;
      mutationObservers.add(this);
    }
    observe() {
      this._active = true;
    }
    disconnect() {
      this._active = false;
    }
  }

  function matchesCompound(el, compound) {
    let rest = compound.trim();
    if (!rest) return false;
    if (rest === "*") return true;

    const notMatches = [...rest.matchAll(/:not\(([^)]+)\)/g)];
    rest = rest.replace(/:not\([^)]+\)/g, "");
    for (const nm of notMatches) {
      if (matchesCompound(el, nm[1])) {
        return false;
      }
    }

    const tagMatch = rest.match(/^[a-zA-Z0-9_-]+/);
    if (tagMatch) {
      if (el.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }

    const idMatches = [...rest.matchAll(/#([a-zA-Z0-9_-]+)/g)];
    for (const m of idMatches) {
      if (el.id !== m[1]) return false;
    }
    rest = rest.replace(/#[a-zA-Z0-9_-]+/g, "");

    const classMatches = [...rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
    for (const m of classMatches) {
      if (!el.classList.contains(m[1])) return false;
    }
    rest = rest.replace(/\.[a-zA-Z0-9_-]+/g, "");

    const substrAttrMatches = [...rest.matchAll(/\[([^\]*=]+)\*=['"]?([^'"\]]+)['"]?\]/g)];
    for (const m of substrAttrMatches) {
      const actual = m[1] === "class" ? el.className : el.getAttribute(m[1]);
      if (typeof actual !== "string" || !actual.includes(m[2])) {
        return false;
      }
    }
    rest = rest.replace(/\[[^\]*=]+\*=[^\]]+\]/g, "");

    const attrMatches = [...rest.matchAll(/\[([^\]=]+)(?:=['"]?([^'"\]]*)['"]?)?\]/g)];
    for (const m of attrMatches) {
      const attrVal = el.getAttribute(m[1]);
      if (m[2] !== undefined) {
        if (attrVal !== m[2]) return false;
      } else if (attrVal === null) {
        return false;
      }
    }

    return true;
  }

  function matchesSimpleSelector(el, selector) {
    const trimmed = selector.trim();
    if (!trimmed) return false;
    if (trimmed === "*") return true;
    if (trimmed.includes(",")) {
      return trimmed.split(",").some((part) => matchesSimpleSelector(el, part));
    }

    const directParts = trimmed.split(/\s*>\s*/);
    if (directParts.length > 1) {
      if (!matchesCompound(el, directParts[directParts.length - 1])) return false;
      let cur = el.parentElement;
      for (let i = directParts.length - 2; i >= 0; i -= 1) {
        if (!cur || !matchesCompound(cur, directParts[i])) return false;
        cur = cur.parentElement;
      }
      return true;
    }

    const parts = trimmed.split(/\s+/);
    if (parts.length > 1) {
      if (!matchesCompound(el, parts[parts.length - 1])) return false;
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

  class StubClassList {
    constructor(el) {
      this._el = el;
    }
    _tokens() {
      return String(this._el._className || "")
        .split(/\s+/)
        .filter(Boolean);
    }
    add(...names) {
      const set = new Set(this._tokens());
      for (const n of names) {
        if (n) set.add(n);
      }
      this._el._className = [...set].join(" ");
    }
    remove(...names) {
      const set = new Set(this._tokens());
      for (const n of names) {
        set.delete(n);
      }
      this._el._className = [...set].join(" ");
    }
    contains(name) {
      return this._tokens().includes(name);
    }
  }

  class StubTextNode {
    constructor(text) {
      this.nodeType = 3;
      this.nodeValue = String(text ?? "");
      this.parentNode = null;
      this.parentElement = null;
    }
    get textContent() {
      return this.nodeValue;
    }
    set textContent(val) {
      this.nodeValue = String(val ?? "");
    }
  }

  class StubElement {
    constructor(tagName, ownerDocument) {
      this.nodeType = 1;
      this.tagName = tagName.toUpperCase();
      this.ownerDocument = ownerDocument;
      this.parentNode = null;
      this.parentElement = null;
      this.childNodes = [];
      this._attrs = new Map();
      this._className = "";
      this.classList = new StubClassList(this);
      this.style = {};
      this.hidden = false;
      this.disabled = false;
      this.readOnly = false;
      this.type = "";
      this.tabIndex = 0;
      this._value = "";
      this._textContent = "";
      this._listeners = new Map();
      this.shadowRoot = null;
      this.isConnected = true;
    }

    get children() {
      return this.childNodes.filter((n) => n.nodeType === 1);
    }

    get nextElementSibling() {
      if (!this.parentNode) return null;
      const siblings = this.parentNode.children;
      const idx = siblings.indexOf(this);
      return idx >= 0 && idx + 1 < siblings.length ? siblings[idx + 1] : null;
    }

    get className() {
      return this._className;
    }
    set className(val) {
      this._className = String(val ?? "");
    }

    get id() {
      return this._attrs.get("id") ?? "";
    }
    set id(val) {
      this.setAttribute("id", val);
    }

    get value() {
      return this._value;
    }
    set value(val) {
      this._value = String(val ?? "");
    }

    get textContent() {
      if (this.childNodes.length === 0) {
        return this._textContent;
      }
      return this.childNodes.map((c) => c.textContent).join("");
    }
    set textContent(val) {
      this.childNodes = [];
      this._textContent = String(val ?? "");
    }

    setAttribute(name, val) {
      this._attrs.set(name, String(val));
      if (name === "hidden") this.hidden = true;
      if (name === "disabled") this.disabled = true;
      if (name === "readonly") this.readOnly = true;
    }
    getAttribute(name) {
      return this._attrs.has(name) ? this._attrs.get(name) : null;
    }
    removeAttribute(name) {
      this._attrs.delete(name);
      if (name === "hidden") this.hidden = false;
      if (name === "disabled") this.disabled = false;
    }

    appendChild(node) {
      if (!node) return node;
      if (node.parentNode) {
        node.parentNode.removeChild(node);
      }
      node.parentNode = this;
      node.parentElement = this;
      this.childNodes.push(node);
      notifyMutations(this);
      return node;
    }

    removeChild(node) {
      const idx = this.childNodes.indexOf(node);
      if (idx !== -1) {
        this.childNodes.splice(idx, 1);
        node.parentNode = null;
        node.parentElement = null;
        notifyMutations(this);
      }
      return node;
    }

    remove() {
      this.isConnected = false;
      if (this.parentNode) {
        this.parentNode.removeChild(this);
      }
    }

    attachShadow({ mode }) {
      this.shadowRoot = new StubShadowRoot(this, this.ownerDocument, mode);
      return this.shadowRoot;
    }

    addEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      if (!this._listeners.has(key)) {
        this._listeners.set(key, new Set());
      }
      this._listeners.get(key).add(fn);
    }

    removeEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      this._listeners.get(key)?.delete(fn);
    }

    dispatchEvent(event) {
      if (!event.target) {
        event.target = this;
      }
      const path = [];
      let cur = this;
      while (cur) {
        path.push(cur);
        cur = cur.parentNode ?? null;
      }

      for (let i = path.length - 1; i >= 0; i -= 1) {
        if (event._propagationStopped) break;
        const node = path[i];
        event.currentTarget = node;
        const capListeners = node._listeners?.get(`${event.type}:true`);
        if (capListeners) {
          for (const fn of [...capListeners]) fn(event);
        }
      }

      for (let i = 0; i < path.length; i += 1) {
        if (event._propagationStopped) break;
        const node = path[i];
        event.currentTarget = node;
        const bubbleListeners = node._listeners?.get(`${event.type}:false`);
        if (bubbleListeners) {
          for (const fn of [...bubbleListeners]) fn(event);
        }
        if (!event.bubbles) break;
      }
      return !event.defaultPrevented;
    }

    click() {
      if (this.disabled) return;
      this.dispatchEvent(new StubMouseEvent("click", { bubbles: true, cancelable: true }));
    }

    focus() {
      activeElement = this;
    }

    blur() {
      if (activeElement === this) {
        activeElement = null;
      }
      this.dispatchEvent(new StubFocusEvent("blur", { bubbles: false }));
    }

    closest(selector) {
      let cur = this;
      while (cur) {
        if (cur.nodeType === 1 && matchesSimpleSelector(cur, selector)) {
          return cur;
        }
        cur = cur.parentElement;
      }
      return null;
    }

    querySelectorAll(selector) {
      const matches = [];
      const walk = (node) => {
        for (const child of node.children ?? []) {
          if (matchesSimpleSelector(child, selector)) {
            matches.push(child);
          }
          walk(child);
        }
      };
      walk(this);
      return matches;
    }

    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }
  }

  class StubShadowRoot extends StubElement {
    constructor(host, ownerDocument, mode) {
      super("SHADOW-ROOT", ownerDocument);
      this.host = host;
      this.mode = mode;
    }
    getElementById(id) {
      return this.querySelector(`#${id}`);
    }
  }

  const doc = {
    body: null,
    documentElement: null,
    _listeners: new Map(),
    get activeElement() {
      return activeElement;
    },
    createElement(tag) {
      return new StubElement(tag, doc);
    },
    createTextNode(text) {
      return new StubTextNode(text);
    },
    getElementById(id) {
      return doc.documentElement.querySelector(`#${id}`);
    },
    querySelectorAll(selector) {
      return doc.documentElement.querySelectorAll(selector);
    },
    querySelector(selector) {
      return doc.documentElement.querySelector(selector);
    },
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      if (!doc._listeners.has(key)) doc._listeners.set(key, new Set());
      doc._listeners.get(key).add(fn);
    },
    removeEventListener(type, fn, capture = false) {
      doc._listeners.get(`${type}:${Boolean(capture)}`)?.delete(fn);
    },
    dispatchEvent(event) {
      const listeners = doc._listeners.get(`${event.type}:true`);
      if (listeners) {
        for (const fn of [...listeners]) fn(event);
      }
      return !event.defaultPrevented;
    },
  };

  doc.documentElement = new StubElement("html", doc);
  doc.body = new StubElement("body", doc);
  doc.documentElement.appendChild(doc.body);

  const win = {
    location: { href: initialHref },
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle(el) {
      getComputedStyleCalls += 1;
      return {
        display: el.style?.display ?? "block",
        visibility: el.style?.visibility ?? "visible",
      };
    },
    MutationObserver: StubMutationObserver,
    Event: StubEvent,
    InputEvent: StubInputEvent,
    KeyboardEvent: StubKeyboardEvent,
    MouseEvent: StubMouseEvent,
    FocusEvent: StubFocusEvent,
  };

  function createAntSelect({
    label,
    multiple = false,
    options = [],
    initialSelected = null,
    searchable = true,
    onSelect,
  }) {
    const row = doc.createElement("div");
    row.className = "ant-form-item";

    const labelDiv = doc.createElement("div");
    labelDiv.className = "ant-form-item-label";
    const labelEl = doc.createElement("label");
    labelEl.textContent = label;
    labelDiv.appendChild(labelEl);
    row.appendChild(labelDiv);

    const controlWrap = doc.createElement("div");
    controlWrap.className = "ant-form-item-control";

    const selectEl = doc.createElement("div");
    selectEl.className = multiple ? "ant-select ant-select-multiple" : "ant-select ant-select-single";
    const selectorEl = doc.createElement("div");
    selectorEl.className = "ant-select-selector";

    const searchInput = doc.createElement("input");
    searchInput.className = "ant-select-selection-search-input";
    searchInput.readOnly = !searchable;
    const listboxId = `listbox_${Math.random().toString(36).slice(2, 8)}`;
    searchInput.setAttribute("aria-controls", listboxId);

    let dropdown = null;

    function addTag(text) {
      const tagEl = doc.createElement("span");
      tagEl.className = "ant-select-selection-item";
      tagEl.setAttribute("title", text);
      const content = doc.createElement("span");
      content.className = "ant-select-selection-item-content";
      content.textContent = text;
      tagEl.appendChild(content);
      selectorEl.appendChild(tagEl);
    }

    function setSingleSelected(text) {
      const existing = selectorEl.querySelector(".ant-select-selection-item");
      if (existing) existing.remove();
      if (text) {
        const item = doc.createElement("span");
        item.className = "ant-select-selection-item";
        item.setAttribute("title", text);
        item.textContent = text;
        selectorEl.appendChild(item);
      }
    }

    if (!multiple && initialSelected) {
      setSingleSelected(initialSelected);
    }

    selectorEl.appendChild(searchInput);
    selectEl.appendChild(selectorEl);
    controlWrap.appendChild(selectEl);
    row.appendChild(controlWrap);

    function renderDropdownOptions(query = "") {
      if (!dropdown) return;
      dropdown.childNodes = [];
      const listHolder = doc.createElement("div");
      listHolder.className = "rc-virtual-list";
      listHolder.id = listboxId;

      const normalizedQuery = String(query || "").trim().toLowerCase();
      const filtered = normalizedQuery
        ? options.filter((opt) => opt.toLowerCase().includes(normalizedQuery))
        : options;

      for (const optText of filtered) {
        const optEl = doc.createElement("div");
        optEl.className = "ant-select-item-option";
        optEl.setAttribute("title", optText);
        const content = doc.createElement("div");
        content.className = "ant-select-item-option-content";
        content.textContent = optText;
        optEl.appendChild(content);
        optEl.addEventListener("click", () => {
          if (multiple) {
            const existing = [...selectorEl.querySelectorAll(".ant-select-selection-item")].some(
              (el) => el.getAttribute("title") === optText
            );
            if (!existing) addTag(optText);
          } else {
            setSingleSelected(optText);
            closeDropdown();
          }
          onSelect?.(optText);
        });
        listHolder.appendChild(optEl);
      }
      dropdown.appendChild(listHolder);
    }

    function openDropdown() {
      if (!dropdown) {
        dropdown = doc.createElement("div");
        dropdown.className = "ant-select-dropdown";
        doc.body.appendChild(dropdown);
      }
      dropdown.classList.remove("ant-select-dropdown-hidden");
      renderDropdownOptions(searchable ? searchInput.value : "");
    }

    function closeDropdown() {
      if (dropdown) {
        dropdown.classList.add("ant-select-dropdown-hidden");
      }
    }

    selectorEl.addEventListener("mousedown", () => openDropdown());
    searchInput.addEventListener("input", () => {
      if (searchable) renderDropdownOptions(searchInput.value);
    });
    searchInput.addEventListener("blur", () => {
      closeDropdown();
    });

    return { row, selectEl };
  }

  function createTextareaField({ label, initialValue = "", disabled = false }) {
    const row = doc.createElement("div");
    row.className = "ant-form-item";

    const labelDiv = doc.createElement("div");
    labelDiv.className = "ant-form-item-label";
    const labelEl = doc.createElement("label");
    labelEl.textContent = label;
    labelDiv.appendChild(labelEl);
    row.appendChild(labelDiv);

    const textarea = doc.createElement("textarea");
    textarea.className = disabled ? "ant-input ant-input-disabled" : "ant-input";
    textarea.value = initialValue;
    textarea.disabled = disabled;
    row.appendChild(textarea);

    return { row, textarea };
  }

  return {
    doc,
    win,
    StubTextNode,
    createAntSelect,
    createTextareaField,
    getComputedStyleCalls: () => getComputedStyleCalls,
    resetComputedStyleCalls: () => {
      getComputedStyleCalls = 0;
    },
  };
}

function buildSurgicalWorkspace(
  harness,
  { detachOnSwap = false, swapDelayMs = 15, onLoaiHoiChanSelected = null } = {}
) {
  const { doc, createAntSelect, createTextareaField } = harness;
  const triggerHistory = [];
  let saveButtonClickCount = 0;

  const main = doc.createElement("main");
  const initialForm = doc.createElement("form");
  initialForm.className = "ant-form";
  main.appendChild(initialForm);
  doc.body.appendChild(main);

  const controls = {};
  let activeForm = initialForm;

  function buildBodyFieldsInto(targetBodySection) {
    targetBodySection.childNodes = [];

    const diag1 = createTextareaField({
      label: "1. Chẩn đoán",
      initialValue: "M48.30 - Bệnh lý đốt sống",
    });
    const diag3 = createTextareaField({
      label: "3. Bệnh kèm theo",
      initialValue: "Tăng huyết áp",
    });
    const blood5 = createTextareaField({
      label: "5. Nhóm máu",
      initialValue: "O+",
      disabled: true,
    });
    const truocPt = createTextareaField({ label: "2. Tóm tắt tình trạng trước mổ *" });
    const xetNghiem = createTextareaField({ label: "3. Xét nghiệm *" });
    const xq = createTextareaField({ label: "4. Hình ảnh X-quang, CT-Scanner *" });
    const chanDoanTruocPt = createTextareaField({ label: "2. Chẩn đoán trước Phẫu thuật *" });
    const phuongPhapPt = createTextareaField({ label: "4. Dự kiến phương pháp phẫu thuật" });
    const yKien = createTextareaField({ label: "11. Ý kiến thông qua duyệt mổ" });
    const loaiPt = createAntSelect({
      label: "12. Loại PT *",
      searchable: false,
      options: ["Cấp cứu", "Phiên", "Theo yêu cầu"],
    });
    const ptvChinh = createAntSelect({
      label: "13. Phẫu thuật viên chính *",
      options: ["VD01244 - Đỗ Mạnh Hùng", "VD01263 - Bùi Hải Nam"],
    });

    for (const item of [
      diag1,
      truocPt,
      xetNghiem,
      xq,
      chanDoanTruocPt,
      diag3,
      phuongPhapPt,
      blood5,
      yKien,
      loaiPt,
      ptvChinh,
    ]) {
      targetBodySection.appendChild(item.row);
    }

    Object.assign(controls, {
      diag1: diag1.textarea,
      diag3: diag3.textarea,
      blood5: blood5.textarea,
      truocPt: truocPt.textarea,
      xetNghiem: xetNghiem.textarea,
      xq: xq.textarea,
      chanDoanTruocPt: chanDoanTruocPt.textarea,
      phuongPhapPt: phuongPhapPt.textarea,
      yKien: yKien.textarea,
      loaiPt: loaiPt.selectEl,
      ptvChinh: ptvChinh.selectEl,
    });
  }

  function buildSharedHeaderInto(targetHeaderSection, onSurgicalSwap) {
    const capHoiChan = createAntSelect({
      label: "Cấp hội chẩn :",
      searchable: false,
      options: ["Hội chẩn liên khoa", "Hội chẩn khoa"],
      onSelect: (val) => triggerHistory.push({ key: "capHoiChan", value: val }),
    });
    const tienLuong = createAntSelect({
      label: "Tiên lượng",
      searchable: false,
      options: ["Tốt", "Rất nặng", "Nặng"],
      onSelect: (val) => triggerHistory.push({ key: "tienLuong", value: val }),
    });
    const loaiHoiChan = createAntSelect({
      label: "Loại hội chẩn :",
      searchable: false,
      options: ["Hội chẩn thường", "Hội chẩn thông qua mổ"],
      initialSelected: "Hội chẩn thường",
      onSelect: (val) => {
        triggerHistory.push({ key: "loaiHoiChan", value: val });
        if (val === "Hội chẩn thông qua mổ") {
          onLoaiHoiChanSelected?.();
          setTimeout(onSurgicalSwap, swapDelayMs);
        }
      },
    });
    const moiKhoa = createAntSelect({
      label: "Mời khoa hội chẩn *",
      multiple: true,
      options: ["KHOA GÂY MÊ HỒI SỨC", "TRUNG TÂM PHẪU THUẬT CỘT SỐNG"],
    });
    const chuTri = createAntSelect({
      label: "Chủ trì *",
      options: ["VD01244 - Đỗ Mạnh Hùng", "VD01207 - Vũ Văn Cường"],
    });
    const thuKy = createAntSelect({
      label: "Thư ký *",
      options: ["VD01263 - Bùi Hải Nam", "VD01244 - Đỗ Mạnh Hùng"],
    });

    for (const item of [capHoiChan, tienLuong, loaiHoiChan, moiKhoa, chuTri, thuKy]) {
      targetHeaderSection.appendChild(item.row);
    }

    Object.assign(controls, {
      moiKhoa: moiKhoa.selectEl,
      chuTri: chuTri.selectEl,
      thuKy: thuKy.selectEl,
    });
  }

  const headerSection = doc.createElement("div");
  const bodySection = doc.createElement("div");
  initialForm.appendChild(headerSection);
  initialForm.appendChild(bodySection);

  // Regular mode initially
  const regularField = createTextareaField({ label: "Kết quả lâm sàng", initialValue: "Bình thường" });
  bodySection.appendChild(regularField.row);

  const saveBtn = doc.createElement("button");
  saveBtn.textContent = "Lưu [F4]";
  saveBtn.addEventListener("click", () => {
    saveButtonClickCount += 1;
  });
  main.appendChild(saveBtn);

  const performSwap = () => {
    if (!detachOnSwap) {
      buildBodyFieldsInto(bodySection);
      return;
    }
    const replacementForm = doc.createElement("form");
    replacementForm.className = "ant-form";
    const repHeader = doc.createElement("div");
    const repBody = doc.createElement("div");
    replacementForm.appendChild(repHeader);
    replacementForm.appendChild(repBody);
    buildSharedHeaderInto(repHeader, () => {});
    buildBodyFieldsInto(repBody);
    initialForm.remove();
    main.appendChild(replacementForm);
    activeForm = replacementForm;
  };

  buildSharedHeaderInto(headerSection, performSwap);

  return {
    initialForm,
    headerSection,
    getActiveForm: () => activeForm,
    controls,
    triggerHistory,
    getSaveButtonClickCount: () => saveButtonClickCount,
  };
}

describe("v5.10 Phase 03: Settings DOM Recycling & Consultation DOM Hardening", () => {
  it("1. Picker DOM Recycling & Echo Suppression (0 <option> creates on select change, echoed storage.onChanged, and unchanged pickers)", async () => {
    assert.equal(areSettingsEqual(DEFAULT_DISCHARGE_SETTINGS, { ...DEFAULT_DISCHARGE_SETTINGS }), true);
    assert.equal(
      areSettingsEqual(DEFAULT_DISCHARGE_SETTINGS, {
        ...DEFAULT_DISCHARGE_SETTINGS,
        consultationChairCode: "NV0999",
      }),
      false
    );
    assert.equal(areSettingsEqual(null, DEFAULT_DISCHARGE_SETTINGS), false);

    const catalog = makeStaffCatalog(1500);
    const { doc, win, elements, getOptionCreateCount, resetOptionCreateCount } = createPopupDomEnv();
    const { storage, storageOnChanged } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });

    await initPopupApp({
      doc,
      win,
      runtime: {
        id: "test-extension-id",
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return {
              ok: true,
              hasToken: true,
              webOrigin: HIS_WEB_ORIGIN,
              signer: { nhanVienId: 10, displayLabel: "VD01207 - Vũ Văn Cường", isExpired: false },
            };
          }
          if (msg.type === MESSAGE_TYPES.GET_STAFF_DIRECTORY) {
            return { ok: true, data: catalog };
          }
          return { ok: true, data: {} };
        },
      },
      tabs: {
        async query() {
          return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh` }];
        },
      },
      storage,
      storageOnChanged,
      searchDebounceMs: 0,
    });

    // Open Settings -> triggers GET_STAFF_DIRECTORY and renders all 5 pickers (capped <= 252 options each)
    elements.get("settings-toggle-btn").click();
    await flushMicrotasks();

    const pickerSelectIds = [
      "dept-head-select",
      "director-select",
      "chair-select",
      "surgeon-select",
      "secretary-select",
    ];
    for (const selectId of pickerSelectIds) {
      const sel = elements.get(selectId);
      assert.ok(
        sel.children.length <= DEFAULT_MAX_UNFILTERED_OPTIONS + 2,
        `${selectId} exceeded cap: ${sel.children.length}`
      );
    }

    // Reset spy counter after initial Settings catalog load
    resetOptionCreateCount();

    // (a) Select <option> change on dept-head-select -> 0 <option> nodes created
    const deptSelect = elements.get("dept-head-select");
    deptSelect.value = "NV0005";
    deptSelect.dispatchEvent({ type: "change" });
    assert.equal(getOptionCreateCount(), 0, "Selecting an already-rendered option must create 0 <option> nodes");
    assert.equal(elements.get("dept-head-code-input").value, "NV0005");
    assert.equal(elements.get("dept-head-name-input").value, "Bác sĩ Số 0005");

    // (b) Click setting-case-co + echoed storage.onChanged -> 0 <option> nodes created across all 5 pickers
    elements.get("setting-case-co").click();
    await flushMicrotasks();
    assert.equal(getOptionCreateCount(), 0, "Clicking setting-case-co must create 0 <option> nodes");
    assert.equal(elements.get("setting-case-co").getAttribute("aria-pressed"), "true");

    const currentSaved = storage.store ? null : null; // storage tracked in Map below
    const storedAfterCo = (await storage.get(STORAGE_KEYS.DISCHARGE_SETTINGS))[STORAGE_KEYS.DISCHARGE_SETTINGS];
    assert.equal(storedAfterCo.templateCase, TEMPLATE_CASES.CO);

    // Explicitly emit an identical echoed storage.onChanged event
    storageOnChanged.emit(
      {
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
          oldValue: { ...storedAfterCo },
          newValue: { ...storedAfterCo },
        },
      },
      "local"
    );
    await flushMicrotasks();
    assert.equal(getOptionCreateCount(), 0, "Echoed storage.onChanged must create 0 <option> nodes");

    // (c) External storage.onChanged modifying ONLY consultationChairCode (to an out-of-window code NV1499)
    //     must rebuild ONLY chair-select (<= 252 options) and leave the other 4 pickers untouched.
    for (const selectId of pickerSelectIds) {
      elements.get(selectId).resetAppendCalls();
    }
    const updatedExternal = {
      ...storedAfterCo,
      consultationChairCode: "NV1499",
      consultationChairName: "Nguyễn Thị Hoàng Mai",
    };
    storageOnChanged.emit(
      {
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
          oldValue: { ...storedAfterCo },
          newValue: updatedExternal,
        },
      },
      "local"
    );
    await flushMicrotasks();

    assert.equal(elements.get("chair-select")._appendCalls, 1);
    assert.equal(elements.get("chair-select").value, "NV1499");
    assert.equal(elements.get("chair-code-input").value, "NV1499");
    for (const untouchedId of [
      "dept-head-select",
      "director-select",
      "surgeon-select",
      "secretary-select",
    ]) {
      assert.equal(
        elements.get(untouchedId)._appendCalls,
        0,
        `Unchanged picker ${untouchedId} must not rebuild`
      );
    }

    // (d) External storage.onChanged changing chair to an already-rendered in-window code (NV0010) -> 0 <option> creations!
    resetOptionCreateCount();
    for (const selectId of pickerSelectIds) {
      elements.get(selectId).resetAppendCalls();
    }
    storageOnChanged.emit(
      {
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
          oldValue: updatedExternal,
          newValue: {
            ...updatedExternal,
            consultationChairCode: "NV0010",
            consultationChairName: "Bác sĩ Số 0010",
          },
        },
      },
      "local"
    );
    await flushMicrotasks();
    assert.equal(getOptionCreateCount(), 0, "Updating chair to already-rendered option creates 0 <option> nodes");
    assert.equal(elements.get("chair-select").value, "NV0010");

    win.dispatchEvent({ type: "pagehide" });
  });

  it("2. Unfiltered <option> Cap (<=252), Out-of-Window Selection Preservation & Full-Catalog Search (#1499)", async () => {
    assert.equal(DEFAULT_MAX_UNFILTERED_OPTIONS, 250);

    const prepared = prepareStaffCatalog(makeStaffCatalog(1500));
    const { doc, getOptionCreateCount, resetOptionCreateCount } = createPopupDomEnv();
    const searchInput = doc.createElement("input");
    const selectEl = doc.createElement("select");
    const currentEl = doc.createElement("div");

    const picker = createStaffPickerController(
      {
        codeKey: "consultationSecretaryCode",
        nameKey: "consultationSecretaryName",
        defaultCode: "",
        defaultName: "",
        emptyLabel: "Theo tài khoản đăng nhập",
        currentEl,
        searchInput,
        selectEl,
      },
      {
        doc,
        getStaffCatalog: () => prepared,
        searchDebounceMs: 0,
      }
    );

    // Initial unfiltered render with emptyLabel: 1 emptyLabel + 250 items + 1 disabled hint = 252
    picker.renderOptions();
    assert.equal(selectEl.children.length, 252);
    assert.equal(selectEl.children[0].value, "");
    const lastOpt = selectEl.children[selectEl.children.length - 1];
    assert.equal(lastOpt.value, "");
    assert.equal(lastOpt.disabled, true);
    assert.match(lastOpt.textContent, /250\/1500/);

    // Repeat renderOptions with unchanged catalog/query/code -> 0 creations
    resetOptionCreateCount();
    picker.renderOptions();
    assert.equal(getOptionCreateCount(), 0);

    // Search across full 1,500-item catalog matches item #1499 ("Nguyễn Thị Hoàng Mai")
    searchInput.value = "hoang mai";
    searchInput.dispatchEvent({ type: "input" });
    assert.equal(selectEl.children.length, 2); // emptyLabel + NV1499
    assert.equal(selectEl.children[1].value, "NV1499");

    // Select NV1499 via <select> change -> 0 <option> creations while search is active
    resetOptionCreateCount();
    selectEl.value = "NV1499";
    selectEl.dispatchEvent({ type: "change" });
    assert.equal(getOptionCreateCount(), 0);
    assert.equal(picker.getCode(), "NV1499");
    assert.equal(picker.getName(), "Nguyễn Thị Hoàng Mai");

    // Clear search -> re-caps to <= 252 while pinning selected NV1499
    searchInput.value = "";
    searchInput.dispatchEvent({ type: "input" });
    assert.equal(selectEl.children.length, 252);
    assert.equal(selectEl.value, "NV1499");
    assert.ok(selectEl.children.some((opt) => opt.value === "NV1499"));

    // Empty search result caches disabled placeholder and avoids rebuild on repeat call
    const plainSelect = doc.createElement("select");
    const plainSearch = doc.createElement("input");
    const plainPicker = createStaffPickerController(
      {
        codeKey: "departmentHeadCode",
        nameKey: "departmentHeadName",
        searchInput: plainSearch,
        selectEl: plainSelect,
      },
      {
        doc,
        getStaffCatalog: () => prepared,
        searchDebounceMs: 0,
        maxUnfilteredOptions: 10,
      }
    );
    plainPicker.renderOptions();
    assert.equal(plainSelect.children.length, 11); // 10 items + 1 hint

    plainSearch.value = "khong-ton-tai-xyz";
    plainSearch.dispatchEvent({ type: "input" });
    assert.equal(plainSelect.children.length, 1);
    assert.equal(plainSelect.children[0].disabled, true);
    resetOptionCreateCount();
    plainPicker.renderOptions();
    assert.equal(getOptionCreateCount(), 0);

    picker.cleanup();
    plainPicker.cleanup();
  });

  it("3. buildLabelIndex & hasAnyConsultationMarker maxLabelLength (<=200) Pruning on Deep Wrappers", () => {
    assert.equal(DEFAULT_MAX_LABEL_TEXT_LENGTH, 200);

    const harness = createConsultationDomHarness();
    const { doc } = harness;

    const container = doc.createElement("div");
    const megaWrapper = doc.createElement("div");
    const nestedWrapper = doc.createElement("div");
    container.appendChild(megaWrapper);
    megaWrapper.appendChild(nestedWrapper);

    // Add a giant >1,200 char history block inside nestedWrapper so outer wrappers exceed 200 chars
    const bigTable = doc.createElement("div");
    for (let i = 0; i < 20; i += 1) {
      const row = doc.createElement("div");
      const cell = doc.createElement("span");
      cell.textContent = `Y lệnh ngày ${i + 1}: Truyền dịch Natri Clorid 0.9% 500ml tĩnh mạch chậm theo dõi mạch nhiệt độ huyết áp. `;
      row.appendChild(cell);
      bigTable.appendChild(row);
    }
    nestedWrapper.appendChild(bigTable);

    // Deep leaf consultation label & control
    const leafRow = doc.createElement("div");
    leafRow.className = "ant-form-item";
    const leafLabel = doc.createElement("label");
    leafLabel.textContent = "13. Phẫu thuật viên chính *";
    const leafSelect = doc.createElement("div");
    leafSelect.className = "ant-select ant-select-single";
    leafRow.appendChild(leafLabel);
    leafRow.appendChild(leafSelect);
    nestedWrapper.appendChild(leafRow);

    // Deep leaf discharge label & textarea
    const disRow = doc.createElement("div");
    const disLabel = doc.createElement("span");
    disLabel.textContent = "Chẩn đoán ra viện (mô tả chi tiết)";
    const disTextarea = doc.createElement("textarea");
    disRow.appendChild(disLabel);
    disRow.appendChild(disTextarea);
    nestedWrapper.appendChild(disRow);

    assert.ok(container.textContent.length > 1000);
    assert.ok(megaWrapper.textContent.length > 1000);
    assert.ok(nestedWrapper.textContent.length > 1000);
    assert.ok(bigTable.textContent.length > 1000);

    const normalizedInputs = [];
    const index = buildLabelIndex(container, {
      normalizer: (text) => {
        normalizedInputs.push(text);
        return String(text ?? "").trim();
      },
      includeFolded: true,
    });

    assert.equal(
      normalizedInputs.some((t) => t.length > DEFAULT_MAX_LABEL_TEXT_LENGTH),
      false,
      "buildLabelIndex must skip normalizing wrappers > 200 chars"
    );

    // Deep leaf labels still resolve cleanly for both Consultation & Discharge locators
    const foundConsultCtrl = locateConsultationFieldControlFromIndex(
      buildLabelIndex(container, {
        normalizer: normalizeConsultationLabel,
        includeFolded: false,
        collectTexts: false,
      }),
      container,
      {
        key: "ptvChinh",
        controlType: "single_select",
        labelAliases: ["13. Phẫu thuật viên chính *"],
      }
    );
    assert.ok(foundConsultCtrl === leafSelect, "Expected consultation control to resolve to leafSelect");

    const foundDischargeCtrl = locateFieldControlFromIndex(index, container, {
      key: "chanDoan",
      label: "Chẩn đoán ra viện (mô tả chi tiết)",
      controlType: "textarea",
    });
    assert.ok(foundDischargeCtrl === disTextarea, "Expected discharge control to resolve to disTextarea");

    // Spy normalizer on hasAnyConsultationMarker
    const markerInputs = [];
    const markerFound = hasAnyConsultationMarker(container, ["13. Phẫu thuật viên chính *"], {
      normalizer: (text) => {
        markerInputs.push(text);
        return String(text ?? "")
          .replace(/^\d+\.\s*/, "")
          .replace(/\s*\*\s*$/, "")
          .trim()
          .toLowerCase();
      },
    });
    assert.equal(markerFound, true);
    assert.equal(
      markerInputs.some((t) => t.length > DEFAULT_MAX_LABEL_TEXT_LENGTH),
      false,
      "hasAnyConsultationMarker must skip normalizing wrappers > 200 chars"
    );
    assert.equal(hasAnyConsultationMarker(container, ["Nhãn Không Tồn Tại"]), false);
  });

  it("4. Consultation Container & Phase A LabelIndex Reuse (<=3 scans) + Detached Surgical Swap Re-Anchor", async () => {
    // (a) RUN_CONSULTATION_AUTOFILL_FROM_POPUP via content-main.js with in-place surgical swap
    {
      const harness = createConsultationDomHarness();
      let headerReadsAtPhaseAEnd = null;
      let headerSectionTextReads = 0;
      const workspace = buildSurgicalWorkspace(harness, {
        detachOnSwap: false,
        swapDelayMs: 5,
        onLoaiHoiChanSelected: () => {
          headerReadsAtPhaseAEnd = headerSectionTextReads;
        },
      });

      const headerProtoDesc = Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(workspace.headerSection),
        "textContent"
      );
      Object.defineProperty(workspace.headerSection, "textContent", {
        configurable: true,
        get() {
          headerSectionTextReads += 1;
          return headerProtoDesc.get.call(this);
        },
        set(val) {
          headerProtoDesc.set.call(this, val);
        },
      });

      const payload = buildConsultationAutofillPayload({
        demographics: { genderText: "Nam", ageYears: 74, phrase: "Nam 74 tuổi" },
        department: {
          id: 180,
          code: "TTPTCS",
          name: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG",
          shortName: "TTPTCS",
        },
        settings: {
          ...DEFAULT_DISCHARGE_SETTINGS,
          consultationChairCode: "VD01244",
          consultationChairName: "Đỗ Mạnh Hùng",
          consultationSurgeonCode: "VD01244",
          consultationSurgeonName: "Đỗ Mạnh Hùng",
        },
        jwtSigner: {
          nhanVienId: 4586,
          userName: "VD01263",
          fullName: "Bùi Hải Nam",
        },
      });

      let messageListener = null;
      const runtime = {
        id: "test-extension-id",
        onMessage: {
          addListener(fn) {
            messageListener = fn;
          },
          removeListener() {
            messageListener = null;
          },
        },
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_CONTEXT) {
            return { ok: true, data: payload };
          }
          return { ok: true };
        },
      };

      let findContainerCount = 0;
      let passedContainerRef = null;
      const cleanup = initContentApp({
        doc: harness.doc,
        win: harness.win,
        runtime,
        autofillDeps: { swapTimeoutMs: 1000, pollIntervalMs: 5, swapPollIntervalMs: 150 },
        loadConsultationModules: async () => ({
          findConsultationContainer: (...args) => {
            findContainerCount += 1;
            return findConsultationContainer(...args);
          },
          autofillConsultationForm: (opts) => {
            passedContainerRef = opts.container ?? null;
            return autofillConsultationForm(opts);
          },
          showDischargeConflictModal,
        }),
      });

      const response = await new Promise((resolve) => {
        const isAsync = messageListener(
          { type: MESSAGE_TYPES.RUN_CONSULTATION_AUTOFILL_FROM_POPUP, nbDotDieuTriId: "587722" },
          {},
          resolve
        );
        assert.equal(isAsync, true);
      });

      assert.equal(response.ok, true);
      assert.equal(response.warningCount, 0);
      assert.ok(
        passedContainerRef === workspace.initialForm,
        "content-main.js must pass containerFound.container into autofillConsultationForm"
      );
      assert.equal(
        findContainerCount,
        1,
        `Expected 1 findConsultationContainer scan (passed from content-main), got ${findContainerCount}`
      );
      assert.equal(
        headerReadsAtPhaseAEnd,
        0,
        `Expected 0 ancestor headerSection .textContent reads with two-pass bottom-up buildLabelIndex (PERF-004), got ${headerReadsAtPhaseAEnd}`
      );
      assert.ok(
        headerSectionTextReads <= 6,
        `Expected <= 6 total headerSection scans across full autofill (reused container & index), got ${headerSectionTextReads}`
      );
      assert.deepEqual(
        workspace.triggerHistory.map((item) => [item.key, item.value]),
        [
          ["capHoiChan", "Hội chẩn khoa"],
          ["tienLuong", "Nặng"],
          ["loaiHoiChan", "Hội chẩn thông qua mổ"],
        ]
      );
      assert.deepEqual(readConsultationControlValue(workspace.controls.moiKhoa, "multi_select").tags, [
        "TRUNG TÂM PHẪU THUẬT CỘT SỐNG",
      ]);
      assert.equal(
        readConsultationControlValue(workspace.controls.ptvChinh, "single_select").text,
        "VD01244 - Đỗ Mạnh Hùng"
      );
      assert.equal(
        readConsultationControlValue(workspace.controls.loaiPt, "single_select").text,
        "Theo yêu cầu"
      );
      assert.equal(workspace.getSaveButtonClickCount(), 0);
      cleanup();
    }

    // (b) Detached container during surgical swap re-anchors cleanly via refreshContainer({ force: true })
    {
      const harness = createConsultationDomHarness();
      const workspace = buildSurgicalWorkspace(harness, { detachOnSwap: true, swapDelayMs: 10 });
      const found = findConsultationContainer({ doc: harness.doc, win: harness.win });
      assert.ok(found?.container === workspace.initialForm, "Expected initial consultation container");

      const payload = buildConsultationAutofillPayload({
        demographics: { genderText: "Nữ", ageYears: 61, phrase: "Nữ 61 tuổi" },
        department: {
          id: 180,
          code: "TTPTCS",
          name: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG",
          shortName: "TTPTCS",
        },
        settings: DEFAULT_DISCHARGE_SETTINGS,
        jwtSigner: { nhanVienId: 4586, userName: "VD01263", fullName: "Bùi Hải Nam" },
      });

      const res = await autofillConsultationForm({
        container: found.container,
        payload,
        doc: harness.doc,
        win: harness.win,
        swapTimeoutMs: 1000,
        pollIntervalMs: 5,
      });

      assert.equal(res.ok, true);
      assert.equal(res.warningCount, 0);
      assert.ok(workspace.getActiveForm() !== workspace.initialForm, "Expected re-anchored form");
      assert.equal(workspace.initialForm.isConnected, false);
      assert.equal(
        readConsultationControlValue(workspace.controls.loaiPt, "single_select").text,
        "Theo yêu cầu"
      );
      assert.equal(
        readConsultationControlValue(workspace.controls.ptvChinh, "single_select").text,
        "VD01244 - Đỗ Mạnh Hùng"
      );
      assert.equal(workspace.getSaveButtonClickCount(), 0);
    }
  });

  it("5. Zero-getComputedStyle Header-First readConsultationDemographicsFromDom (skips body tables & hidden decoys)", () => {
    // (a) Header-first resolution ignores large body table, hidden modal header, and extension shadow host
    {
      const harness = createConsultationDomHarness();
      const { doc, win } = harness;

      // Hidden modal header decoy (matches [class*="header"] inside hidden .ant-modal-wrap)
      const hiddenModalWrap = doc.createElement("div");
      hiddenModalWrap.className = "ant-modal-wrap ant-modal-wrap-hidden";
      const hiddenModalHeader = doc.createElement("div");
      hiddenModalHeader.className = "ant-modal-header";
      hiddenModalHeader.textContent = "BỆNH NHÂN ẨN (Nữ - 20 tuổi)";
      hiddenModalWrap.appendChild(hiddenModalHeader);
      doc.body.appendChild(hiddenModalWrap);

      // Extension host decoy
      const extHost = doc.createElement("div");
      extHost.id = "his-surgery-helper-root";
      const extHeader = doc.createElement("header");
      extHeader.textContent = "Nữ - 99 tuổi";
      extHost.appendChild(extHeader);
      doc.body.appendChild(extHost);

      // Actual visible patient page header
      const pageHeader = doc.createElement("div");
      pageHeader.className = "ant-page-header";
      const s1 = doc.createElement("span");
      s1.textContent = "PHẠM VĂN CHÚC (";
      const s2 = doc.createElement("span");
      s2.textContent = "Nam";
      const s3 = doc.createElement("span");
      s3.textContent = " - 74 tuổi - 08/06/1952)";
      pageHeader.appendChild(s1);
      pageHeader.appendChild(s2);
      pageHeader.appendChild(s3);
      doc.body.appendChild(pageHeader);

      // Large body table whose textContent should NEVER be read when header already resolved both gender & age
      const bodyTable = doc.createElement("table");
      let bodyTableReads = 0;
      const bodyRow = doc.createElement("tr");
      Object.defineProperty(bodyRow, "textContent", {
        get() {
          bodyTableReads += 1;
          return "Nữ - 35 tuổi";
        },
      });
      bodyTable.appendChild(bodyRow);
      doc.body.appendChild(bodyTable);

      harness.resetComputedStyleCalls();
      const demo = readConsultationDemographicsFromDom(doc, win);
      assert.equal(demo.genderText, "Nam");
      assert.equal(demo.ageYears, 74);
      assert.equal(demo.phrase, "Nam 74 tuổi");
      assert.equal(harness.getComputedStyleCalls(), 0, "Must call win.getComputedStyle 0 times");
      assert.equal(bodyTableReads, 0, "Header-first match must not scan body table rows");
    }

    // (b) Fallback to doc.body when no header selector matches, still respecting isFastElementHidden & 0 getComputedStyle
    {
      const harness = createConsultationDomHarness();
      const { doc, win } = harness;

      const hiddenDiv = doc.createElement("div");
      hiddenDiv.style.display = "none";
      hiddenDiv.textContent = "Nam - 18 tuổi";
      doc.body.appendChild(hiddenDiv);

      const ariaHiddenDiv = doc.createElement("div");
      ariaHiddenDiv.setAttribute("aria-hidden", "true");
      ariaHiddenDiv.textContent = "Nam - 19 tuổi";
      doc.body.appendChild(ariaHiddenDiv);

      const visibleDiv = doc.createElement("div");
      visibleDiv.textContent = "TRẦN THỊ B (Nữ - 58 tuổi)";
      doc.body.appendChild(visibleDiv);

      harness.resetComputedStyleCalls();
      const demo = readConsultationDemographicsFromDom(doc, win);
      assert.equal(demo.genderText, "Nữ");
      assert.equal(demo.ageYears, 58);
      assert.equal(demo.phrase, "Nữ 58 tuổi");
      assert.equal(harness.getComputedStyleCalls(), 0);
    }

    // (c) Partial header (gender only) falls back cleanly to body to complete age
    {
      const harness = createConsultationDomHarness();
      const { doc, win } = harness;

      const header = doc.createElement("header");
      header.textContent = "Giới tính: Nữ";
      doc.body.appendChild(header);

      const bodyBlock = doc.createElement("div");
      bodyBlock.textContent = "Tuổi: 62 tuổi";
      doc.body.appendChild(bodyBlock);

      harness.resetComputedStyleCalls();
      const demo = readConsultationDemographicsFromDom(doc, win);
      assert.equal(demo.genderText, "Nữ");
      assert.equal(demo.ageYears, 62);
      assert.equal(demo.phrase, "Nữ 62 tuổi");
      assert.equal(harness.getComputedStyleCalls(), 0);
    }
  });
});
