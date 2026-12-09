import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_DOCTOR,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PHIEU_IN_QUERY,
  STAFF_DIRECTORY_QUERY,
  STORAGE_KEYS,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import {
  DISCHARGE_ADVICE_TEXT,
  DISCHARGE_FIELD_KEYS,
  DISCHARGE_STATUS_TEXT,
  FOLLOWUP_ROOM_TEXT,
  FOLLOWUP_TYPE_TEXT,
  PATIENT_CONDITION_TEXT,
  TREATMENT_RESULT_TEXT,
  buildClinicalCourseText,
} from "../src/shared/discharge-domain.js";
import {
  captureBearerFromHeaders,
  createMessageHandler,
} from "../src/background/his-api-service.js";
import { initContentApp } from "../src/content/content-main.js";
import { CONFLICT_CHOICES } from "../src/content/discharge-conflict-modal.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");

const CAPTURE_DIR = resolve(__dirname, "fixtures/discharge-582732");
const PHIEU_IN_582732_PATH = resolve(CAPTURE_DIR, "phieu-in-582732.json");
const STAFF_CATALOG_PATH = resolve(CAPTURE_DIR, "dm-nhan-vien-tong-hop.json");
const PUT_TONG_KET_582732_PATH = resolve(CAPTURE_DIR, "put-tong-ket-ra-vien-582732.json");

const flushMicrotasks = () => new Promise((r) => setTimeout(r, 15));

function toBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function extractCaptureMetadataAndJson(filePath) {
  const raw = readFileSync(filePath, "utf8").trim();
  const header = toBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = toBase64Url(
    JSON.stringify({
      nhanVienId: 11152,
      user_name: "BM090",
      full_name: "Lê Văn Bình",
      exp: Math.floor(1795689000_000 / 1000) + 3600,
    })
  );
  return {
    bearerToken: `${header}.${payload}.synthetic-discharge-sig`,
    responseJsonText: raw,
    raw,
  };
}

function extractPutDataRawJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function createTrackedStoragePair(initialLocal = {}, initialSession = {}) {
  const localStore = new Map(Object.entries(initialLocal));
  const sessionStore = new Map(Object.entries(initialSession));
  const listeners = new Set();

  const storageOnChanged = {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
    hasListener(fn) {
      return listeners.has(fn);
    },
    emit(changes, areaName) {
      for (const fn of listeners) {
        fn(changes, areaName);
      }
    },
  };

  function makeArea(store, areaName) {
    return {
      async get(keys) {
        if (keys == null) return Object.fromEntries(store.entries());
        const list = Array.isArray(keys)
          ? keys
          : typeof keys === "string"
            ? [keys]
            : Object.keys(keys);
        const out = {};
        for (const k of list) {
          if (store.has(k)) out[k] = store.get(k);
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
          storageOnChanged.emit(changes, areaName);
        }
      },
      async remove(keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        const changes = {};
        for (const k of list) {
          if (store.has(k)) {
            changes[k] = { oldValue: store.get(k), newValue: undefined };
            store.delete(k);
          }
        }
        if (Object.keys(changes).length > 0) {
          storageOnChanged.emit(changes, areaName);
        }
      },
    };
  }

  return {
    local: makeArea(localStore, "local"),
    session: makeArea(sessionStore, "session"),
    storageOnChanged,
    localStore,
    sessionStore,
  };
}

/**
 * Full-fidelity AntD v4.24.14 + styled-components v5.3.11 + rc-virtual-list + Shadow DOM
 * simulator matching the live HIS "Thông tin ra viện" modal and SPA navigation.
 */
function createHisDomSimulator(
  initialHref = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`
) {
  let activeElement = null;
  const execCalls = [];
  const winListeners = new Map();
  const docListeners = new Map();
  const navListeners = new Map();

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
      if (this.cancelable) this.defaultPrevented = true;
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

  function decodeBasicEntities(str) {
    return str
      .replace(/&nbsp;/g, "\u00a0")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&");
  }

  function parseHtmlToNodes(html, ownerDocument) {
    const nodes = [];
    const regex = /<(b|span|p|div)([^>]*)>([\s\S]*?)<\/\1>|([^<]+)/gi;
    let match;
    while ((match = regex.exec(html)) !== null) {
      if (match[4] !== undefined) {
        nodes.push({
          nodeType: 3,
          textContent: decodeBasicEntities(match[4]),
          parentNode: null,
        });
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

  function matchesCompound(el, compound) {
    let rest = compound;
    const tagMatch = rest.match(/^[a-zA-Z0-9_-]+/);
    if (tagMatch) {
      if (el.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    for (const m of rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
      if (!el.classList.contains(m[1])) return false;
    }
    rest = rest.replace(/\.[a-zA-Z0-9_-]+/g, "");
    for (const m of rest.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)) {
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
    const parts = trimmed.split(/\s+/);
    if (parts.length > 1) {
      if (!matchesCompound(el, parts[parts.length - 1])) return false;
      let cur = el.parentElement;
      let idx = parts.length - 2;
      while (cur && idx >= 0) {
        if (matchesCompound(cur, parts[idx])) idx -= 1;
        cur = cur.parentElement;
      }
      return idx < 0;
    }
    return matchesCompound(el, trimmed);
  }

  class StubElement {
    constructor(tagName, ownerDocument) {
      this.nodeType = 1;
      this.tagName = String(tagName).toUpperCase();
      this.ownerDocument = ownerDocument;
      this._childNodes = [];
      this._attributes = new Map();
      this._listeners = new Map();
      this._parent = null;
      this._classList = new Set();
      this._value = "";
      this._shadowRoot = null;
      this.style = {};
      this.hidden = false;
      this.disabled = false;
      this.readOnly = false;
      this.type = "";
      this.title = "";
      this.tabIndex = 0;
      this.selected = false;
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
      this._classList = new Set(String(v ?? "").split(/\s+/).filter(Boolean));
    }

    get parentNode() {
      return this._parent;
    }
    get parentElement() {
      return this._parent?.nodeType === 1 && this._parent.tagName !== "#SHADOW-ROOT"
        ? this._parent
        : null;
    }
    get shadowRoot() {
      return this._shadowRoot;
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
      if (this.tagName === "SELECT" && !this._value && this.children.length > 0) {
        const selectedOpt = this.children.find((c) => c.selected) ?? this.children[0];
        return selectedOpt?.value ?? "";
      }
      return this._value;
    }
    set value(v) {
      this._value = String(v ?? "");
      if (this.tagName === "SELECT") {
        for (const opt of this.children) {
          opt.selected = opt.value === this._value;
        }
      }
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
      if (name === "class") this.className = strVal;
    }
    getAttribute(name) {
      if (name === "title" && this.title && !this._attributes.has("title")) {
        return this.title;
      }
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

    attachShadow(options) {
      assert.equal(options?.mode, "open");
      this._shadowRoot = new StubElement("#shadow-root", this.ownerDocument);
      this._shadowRoot.mode = "open";
      return this._shadowRoot;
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

    select() {
      this._selected = true;
    }

    setSelectionRange(start, end) {
      this._selectionRange = [start, end];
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

    queryAll(predicate) {
      const out = [];
      const walk = (node) => {
        if (predicate(node)) out.push(node);
        for (const child of node.children) walk(child);
      };
      walk(this);
      return out;
    }
  }

  class StubHTMLTextAreaElement extends StubElement {
    constructor(ownerDocument) {
      super("textarea", ownerDocument);
    }
    get value() {
      return this._value;
    }
    set value(v) {
      this._value = String(v ?? "");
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
      const lower = String(tag).toLowerCase();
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
          if (this.targetNode) this.targetNode._childNodes = [];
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
      execCalls.push({ cmd, arg, value: activeElement?.value });
      if (!activeElement) return false;
      if (cmd === "insertText") {
        // If activeElement previously had child elements (e.g. <b>) and wasn't cleared,
        // replicate Chrome keeping child wrapper unless cleared beforehand.
        if (activeElement.children.length > 0) {
          activeElement.children[0].textContent = String(arg ?? "");
        } else {
          activeElement.textContent = String(arg ?? "");
        }
        return true;
      }
      if (cmd === "insertHTML") {
        // Replicate browser quirk: if existing <b> or <span style="font-weight: bolder;"> remains,
        // insertHTML nests inside it instead of replacing cleanly.
        if (activeElement.children.length > 0) {
          const existingWrapper = activeElement.children[0];
          const frag = parseHtmlToNodes(String(arg ?? ""), doc);
          existingWrapper._childNodes = [];
          for (const n of frag) existingWrapper.appendChild(n);
        } else {
          activeElement.innerHTML = String(arg ?? "");
        }
        return true;
      }
      return true;
    },
    getElementById(targetId) {
      const search = (node) => {
        if (!node) return null;
        if (node.id === targetId) return node;
        for (const child of node.children ?? []) {
          const found = search(child);
          if (found) return found;
        }
        return null;
      };
      return search(doc.body) ?? search(doc.documentElement);
    },
    querySelectorAll(selector) {
      return doc.documentElement.querySelectorAll(selector);
    },
    querySelector(selector) {
      return doc.documentElement.querySelector(selector);
    },
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      if (!docListeners.has(key)) docListeners.set(key, new Set());
      docListeners.get(key).add(fn);
    },
    removeEventListener(type, fn, capture = false) {
      docListeners.get(`${type}:${Boolean(capture)}`)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const key of [`${event.type}:true`, `${event.type}:false`]) {
        for (const fn of docListeners.get(key) ?? []) {
          fn(event);
        }
      }
      return !event.defaultPrevented;
    },
    _execCalls: execCalls,
  };

  doc.documentElement = new StubElement("html", doc);
  doc.body = new StubElement("body", doc);
  doc.documentElement.appendChild(doc.body);

  const win = {
    isSecureContext: false,
    location: { href: initialHref },
    DataTransfer: StubDataTransfer,
    ClipboardEvent: StubClipboardEvent,
    InputEvent: StubInputEvent,
    KeyboardEvent: StubKeyboardEvent,
    MouseEvent: StubMouseEvent,
    FocusEvent: StubFocusEvent,
    Event: StubEvent,
    HTMLTextAreaElement: StubHTMLTextAreaElement,
    HTMLInputElement: StubHTMLInputElement,
    navigation: {
      addEventListener(type, fn) {
        if (!navListeners.has(type)) navListeners.set(type, new Set());
        navListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        navListeners.get(type)?.delete(fn);
      },
      dispatch(type) {
        for (const fn of navListeners.get(type) ?? []) fn({ type });
      },
    },
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      if (!winListeners.has(key)) winListeners.set(key, new Set());
      winListeners.get(key).add(fn);
    },
    removeEventListener(type, fn, capture = false) {
      winListeners.get(`${type}:${Boolean(capture)}`)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const key of [`${event.type}:true`, `${event.type}:false`]) {
        for (const fn of winListeners.get(key) ?? []) fn(event);
      }
    },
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

  function el(tag, className, attrs = {}, children = []) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "text") node.textContent = v;
      else if (k === "html") node.innerHTML = v;
      else if (k === "value") node.value = v;
      else if (k === "style") Object.assign(node.style, v);
      else node.setAttribute(k, v);
    }
    for (const c of children) {
      node.appendChild(c);
    }
    return node;
  }

  return { doc, win, el, execCalls, StubKeyboardEvent };
}

function buildHisDischargeModalDom(sim, options = {}) {
  const {
    dischargeModalVisible = true,
    decoyModalVisible = false,
    otherInfoExpandedInitially = false,
    initialValues = {},
    initialHtmlValues = {},
    staffHeadOptions = ["VD01772 - Vũ Văn Cường (B)", "VD01207 - Vũ Văn Cường", "BM075 - Bùi Minh Hoàng"],
    directorOptions = ["VD01207 - Vũ Văn Cường", "BM075 - Bùi Minh Hoàng"],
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

  const { doc, el } = sim;
  const reactState = {
    textareas: {},
    contentEditables: {},
    selects: {},
    saveClicks: 0,
    maxConcurrentDropdowns: 0,
    a11yHiddenOptionClicks: 0,
  };
  const openDropdowns = new Set();

  // Decoy modal ("Kết thúc điều trị")
  doc.body.appendChild(
    el(
      "div",
      "ant-modal-wrap sc-decoy-wrap",
      { style: { display: decoyModalVisible ? "block" : "none" } },
      [
        el("div", "ant-modal", { style: { width: "800px" } }, [
          el("div", "ant-modal-content", {}, [
            el("div", "ant-modal-header", {}, [
              el("div", "ant-modal-title", { text: "Kết thúc điều trị" }),
            ]),
            el("div", "ant-modal-body", {}, [
              el("div", "sc-field", {}, [
                el("div", "sc-label", { text: "Tình trạng ra viện*" }),
                el("div", "ant-select ant-select-single", {}, [el("div", "ant-select-selector")]),
              ]),
            ]),
          ]),
        ]),
      ]
    )
  );

  function createTextareaField(key, labelText, isAutocomplete = false) {
    const fieldWrap = el("div", "sc-field-row");
    fieldWrap.appendChild(el("div", "sc-field-label", { text: labelText }));

    const ta = el(
      "textarea",
      isAutocomplete
        ? "ant-input ant-select-selection-search-input input_custom"
        : "ant-input input_custom"
    );
    const dynamicId = isAutocomplete ? "rc_select_99" : "uuid-textarea-desc";
    ta.id = dynamicId;

    const initial = initialValues[key] ?? "";
    ta._value = initial;
    reactState.textareas[key] = initial;

    // Simulate React controlled override on instance: direct `ta.value = ...` bypasses React unless
    // native prototype setter + InputEvent('input') runs.
    Object.defineProperty(ta, "value", {
      configurable: true,
      get() {
        return ta._value;
      },
      set(v) {
        ta._value = String(v ?? "");
      },
    });
    ta.addEventListener("input", () => {
      reactState.textareas[key] = ta._value;
    });

    if (isAutocomplete) {
      const wrapper = el("div", "ant-select ant-select-auto-complete", { id: dynamicId }, [
        el("div", "ant-select-selector", {}, [
          el("span", "ant-select-selection-search", {}, [ta]),
        ]),
      ]);
      fieldWrap.appendChild(wrapper);
    } else {
      fieldWrap.appendChild(ta);
    }
    return { fieldWrap, control: ta };
  }

  function createContentEditableField(key, labelText) {
    const fieldWrap = el("div", "sc-field-row");
    fieldWrap.appendChild(el("div", "sc-field-label", { text: labelText }));

    const ce = el("div", "sc-ce input_custom", { contenteditable: "true" });
    if (initialHtmlValues[key]) {
      ce.innerHTML = initialHtmlValues[key];
    } else if (initialValues[key]) {
      ce.textContent = initialValues[key];
    }
    reactState.contentEditables[key] = {
      text: ce.textContent,
      html: ce.innerHTML,
    };

    ce.addEventListener("input", () => {
      reactState.contentEditables[key] = {
        text: ce.textContent,
        html: ce.innerHTML,
      };
    });
    ce.addEventListener("blur", () => {
      reactState.contentEditables[key] = {
        text: ce.textContent,
        html: ce.innerHTML,
      };
    });

    fieldWrap.appendChild(ce);
    return { fieldWrap, control: ce };
  }

  let selectSeq = 0;
  function createSelectField(key, labelText, allOptions, multiple = false) {
    selectSeq += 1;
    const listboxId = `rc_select_list_${selectSeq}`;
    const fieldWrap = el("div", "sc-field-row");
    fieldWrap.appendChild(el("div", "sc-field-label", { text: labelText }));

    const selectEl = el(
      "div",
      multiple
        ? "ant-select ant-select-multiple ant-select-show-search ant-select-prevent-hotkey"
        : "ant-select ant-select-single ant-select-show-search ant-select-prevent-hotkey"
    );
    const selectorEl = el("div", "ant-select-selector");
    const searchSpan = el("span", "ant-select-selection-search");
    const searchInput = el("input", "ant-select-selection-search-input", {
      "aria-controls": listboxId,
      "aria-expanded": "false",
    });
    searchSpan.appendChild(searchInput);

    // Hidden a11y listbox inside [role="listbox"] (mirrors AntD v4 DOM quirk)
    const hiddenA11yBox = el("div", "", {
      role: "listbox",
      id: `${listboxId}_a11y`,
      style: { display: "none", height: "0px" },
    });
    for (const label of allOptions) {
      const a11yOpt = el("div", "ant-select-item-option", { title: label, text: label });
      a11yOpt.addEventListener("click", () => {
        reactState.a11yHiddenOptionClicks += 1;
      });
      hiddenA11yBox.appendChild(a11yOpt);
    }
    selectEl.appendChild(hiddenA11yBox);

    function renderSelectedTags(selectedList) {
      for (const node of [...selectorEl.children]) {
        if (node.classList.contains("ant-select-selection-item")) {
          selectorEl.removeChild(node);
        }
      }
      if (multiple) {
        for (const val of selectedList) {
          const removeBtn = el("span", "ant-select-selection-item-remove", { text: "×" });
          const tagEl = el("span", "ant-select-selection-item", { title: val }, [
            el("span", "ant-select-selection-item-content", { text: val }),
            removeBtn,
          ]);
          removeBtn.addEventListener("click", () => {
            const next = reactState.selects[key].filter((x) => x !== val);
            reactState.selects[key] = next;
            renderSelectedTags(next);
          });
          selectorEl.appendChild(tagEl);
        }
        selectorEl.appendChild(searchSpan);
      } else {
        selectorEl.appendChild(searchSpan);
        if (selectedList[0]) {
          selectorEl.appendChild(
            el("span", "ant-select-selection-item", { title: selectedList[0], text: selectedList[0] })
          );
        }
      }
    }

    const initVal = initialValues[key];
    const initialList = Array.isArray(initVal) ? [...initVal] : initVal ? [initVal] : [];
    reactState.selects[key] = multiple ? initialList : initialList[0] ?? null;
    renderSelectedTags(initialList);

    const dropdown = el(
      "div",
      "ant-select-dropdown ant-select-dropdown-hidden",
      { style: { display: "none" } },
      [
        el("div", "", { role: "listbox", id: listboxId }, [
          el("div", "rc-virtual-list", {}, [
            el("div", "rc-virtual-list-holder-inner"),
          ]),
        ]),
      ]
    );
    doc.body.appendChild(dropdown);

    const holderInner = dropdown.querySelector(".rc-virtual-list-holder-inner");

    function renderVirtualOptions(query = "") {
      holderInner._childNodes = [];
      const q = query.trim().toLowerCase();
      const filtered = q
        ? allOptions.filter((opt) => opt.toLowerCase().includes(q))
        : allOptions.slice(0, 10);

      for (const label of filtered) {
        const opt = el("div", "ant-select-item ant-select-item-option", { title: label }, [
          el("div", "ant-select-item-option-content", { text: label }),
        ]);
        opt.addEventListener("click", () => {
          if (multiple) {
            const current = Array.isArray(reactState.selects[key]) ? reactState.selects[key] : [];
            const next = current.includes(label) ? current : [...current, label];
            reactState.selects[key] = next;
            renderSelectedTags(next);
          } else {
            reactState.selects[key] = label;
            renderSelectedTags([label]);
            closeDropdown();
          }
        });
        holderInner.appendChild(opt);
      }
    }

    function openDropdown() {
      for (const other of [...openDropdowns]) {
        if (other !== dropdown) other._close?.();
      }
      dropdown.classList.remove("ant-select-dropdown-hidden");
      dropdown.style.display = "block";
      searchInput.setAttribute("aria-expanded", "true");
      openDropdowns.add(dropdown);
      if (openDropdowns.size > reactState.maxConcurrentDropdowns) {
        reactState.maxConcurrentDropdowns = openDropdowns.size;
      }
      renderVirtualOptions(searchInput.value);
    }

    function closeDropdown() {
      dropdown.classList.add("ant-select-dropdown-hidden");
      dropdown.style.display = "none";
      searchInput.setAttribute("aria-expanded", "false");
      searchInput.value = "";
      openDropdowns.delete(dropdown);
    }
    dropdown._close = closeDropdown;

    selectorEl.addEventListener("mousedown", () => openDropdown());
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") openDropdown();
      if (e.key === "Escape") closeDropdown();
    });
    searchInput.addEventListener("input", () => {
      renderVirtualOptions(searchInput.value);
    });

    selectEl.appendChild(selectorEl);
    fieldWrap.appendChild(selectEl);
    return { fieldWrap, control: selectEl, dropdown };
  }

  // Build all 13 controls inside "Thông tin ra viện" modal
  const controls = {};
  const f1 = createTextareaField(DISCHARGE_FIELD_KEYS.CHANDOAN_RA_VIEN_MO_TA, "Chẩn đoán ra viện (mô tả chi tiết)");
  const f2 = createContentEditableField(DISCHARGE_FIELD_KEYS.PHUONG_PHAP_DIEU_TRI, "Phương pháp điều trị*");
  const f3 = createContentEditableField(DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY, "Quá trình bệnh lý và diễn biến lâm sàng");
  const f4 = createContentEditableField(DISCHARGE_FIELD_KEYS.TOM_TAT_KET_QUA_CLS, "Tóm tắt kết quả CLS");
  const f5 = createTextareaField(DISCHARGE_FIELD_KEYS.LOI_DAN_BAC_SI, "Lời dặn bác sĩ", true);
  const f6 = createContentEditableField(DISCHARGE_FIELD_KEYS.TINH_TRANG_NGUOI_BENH, "Tình trạng người bệnh");
  const f7 = createContentEditableField(DISCHARGE_FIELD_KEYS.HUONG_DIEU_TRI, "Hướng điều trị và các chế độ tiếp theo");
  const f8 = createSelectField(DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN, "Tình trạng ra viện*", ["Ra viện", "Xin về", "Chuyển viện"]);
  const f9 = createSelectField(DISCHARGE_FIELD_KEYS.KET_QUA_DIEU_TRI, "Kết quả điều trị*", ["Khỏi", "Đỡ", "Không thay đổi", "Nặng hơn"]);
  const f10 = createSelectField(DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM, "Phòng hẹn khám", roomOptions, true);
  const f11 = createSelectField(DISCHARGE_FIELD_KEYS.LOAI_HEN_KHAM, "Loại hẹn khám", ["Không hẹn", "Hẹn tái khám", "Hẹn mổ"]);
  const f12 = createSelectField(DISCHARGE_FIELD_KEYS.TEN_TRUONG_KHOA, "Tên trưởng khoa*", staffHeadOptions);
  const f13 = createSelectField(DISCHARGE_FIELD_KEYS.THU_TRUONG_DON_VI, "Thủ trưởng đơn vị*", directorOptions);

  controls[DISCHARGE_FIELD_KEYS.CHANDOAN_RA_VIEN_MO_TA] = f1.control;
  controls[DISCHARGE_FIELD_KEYS.PHUONG_PHAP_DIEU_TRI] = f2.control;
  controls[DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY] = f3.control;
  controls[DISCHARGE_FIELD_KEYS.TOM_TAT_KET_QUA_CLS] = f4.control;
  controls[DISCHARGE_FIELD_KEYS.LOI_DAN_BAC_SI] = f5.control;
  controls[DISCHARGE_FIELD_KEYS.TINH_TRANG_NGUOI_BENH] = f6.control;
  controls[DISCHARGE_FIELD_KEYS.HUONG_DIEU_TRI] = f7.control;
  controls[DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN] = f8.control;
  controls[DISCHARGE_FIELD_KEYS.KET_QUA_DIEU_TRI] = f9.control;
  controls[DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM] = f10.control;
  controls[DISCHARGE_FIELD_KEYS.LOAI_HEN_KHAM] = f11.control;
  controls[DISCHARGE_FIELD_KEYS.TEN_TRUONG_KHOA] = f12.control;
  controls[DISCHARGE_FIELD_KEYS.THU_TRUONG_DON_VI] = f13.control;

  // Collapsible "Thông tin khác"
  const collapseItem = el(
    "div",
    otherInfoExpandedInitially ? "ant-collapse-item ant-collapse-item-active" : "ant-collapse-item"
  );
  const collapseHeader = el("div", "ant-collapse-header", {
    "aria-expanded": otherInfoExpandedInitially ? "true" : "false",
    text: "Thông tin khác",
  });
  const collapseContent = el(
    "div",
    otherInfoExpandedInitially ? "ant-collapse-content" : "ant-collapse-content ant-collapse-content-inactive",
    { style: { display: otherInfoExpandedInitially ? "block" : "none" } },
    [
      el("div", "ant-collapse-content-box", {}, [f12.fieldWrap, f13.fieldWrap]),
    ]
  );
  collapseHeader.addEventListener("click", () => {
    const isNowExpanded = collapseHeader.getAttribute("aria-expanded") !== "true";
    collapseHeader.setAttribute("aria-expanded", isNowExpanded ? "true" : "false");
    collapseItem.classList.toggle("ant-collapse-item-active", isNowExpanded);
    collapseContent.classList.toggle("ant-collapse-content-inactive", !isNowExpanded);
    collapseContent.style.display = isNowExpanded ? "block" : "none";
  });
  collapseItem.appendChild(collapseHeader);
  collapseItem.appendChild(collapseContent);

  const saveBtn = el("button", "ant-btn ant-btn-primary", { text: "Lưu" });
  saveBtn.addEventListener("click", () => {
    reactState.saveClicks += 1;
  });

  const modalWrap = el(
    "div",
    "ant-modal-wrap sc-discharge-wrap",
    { style: { display: dischargeModalVisible ? "block" : "none" } },
    [
      el("div", "ant-modal", { style: { width: "85%" } }, [
        el("div", "ant-modal-content", {}, [
          el("div", "ant-modal-header", {}, [
            el("div", "ant-modal-title", { text: "Thông tin ra viện" }),
          ]),
          el("div", "ant-modal-body", {}, [
            f1.fieldWrap,
            f2.fieldWrap,
            f3.fieldWrap,
            f4.fieldWrap,
            f5.fieldWrap,
            f6.fieldWrap,
            f7.fieldWrap,
            f8.fieldWrap,
            f9.fieldWrap,
            f10.fieldWrap,
            f11.fieldWrap,
            el("div", "ant-collapse", {}, [collapseItem]),
          ]),
          el("div", "ant-modal-footer", {}, [saveBtn]),
        ]),
      ]),
    ]
  );
  doc.body.appendChild(modalWrap);

  return { modalWrap, controls, reactState };
}

function createPopupDomFromHtml() {
  const html = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
  const sim = createHisDomSimulator("chrome-extension://test-ext/popup.html");
  const { doc } = sim;

  const tagRegex = /<(button|span|div|section|input|select|option|h1|h2)\b([^>]*)>/gi;
  let match;
  while ((match = tagRegex.exec(html)) !== null) {
    const tag = match[1].toLowerCase();
    const attrs = match[2];
    const idMatch = attrs.match(/\bid="([^"]+)"/);
    if (!idMatch) continue;

    const el = doc.createElement(tag);
    el.id = idMatch[1];
    if (/\bdisabled\b/.test(attrs)) el.disabled = true;
    if (/\bhidden\b/.test(attrs)) el.hidden = true;
    const ariaPressed = attrs.match(/\baria-pressed="([^"]+)"/);
    if (ariaPressed) el.setAttribute("aria-pressed", ariaPressed[1]);
    doc.body.appendChild(el);
  }

  return { ...sim, html };
}

function createRuntimeBridge(messageHandler, sender) {
  return {
    id: "ext-phase04-id",
    lastError: null,
    sendMessage(message) {
      return new Promise((resolvePromise) => {
        const isAsync = messageHandler(message, sender, (response) => {
          resolvePromise(response);
        });
        if (!isAsync) {
          resolvePromise(undefined);
        }
      });
    },
  };
}

function globToRegex(glob) {
  const escaped = glob
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, "[^/]*");
  return new RegExp(`^${escaped}$`);
}

function collectStaticEsModuleGraph(entryRelPath, visited = new Set()) {
  const normalized = posix.normalize(entryRelPath.replace(/\\/g, "/"));
  if (visited.has(normalized)) return visited;
  visited.add(normalized);

  const absPath = resolve(EXTENSION_ROOT, normalized);
  assert.equal(existsSync(absPath), true, `Imported module missing on disk: ${normalized}`);
  const src = readFileSync(absPath, "utf8");

  const importRegex = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?["'](\.[^"']+)["']/g;
  const entryDir = posix.dirname(normalized);
  let match;
  while ((match = importRegex.exec(src)) !== null) {
    const depRel = posix.normalize(posix.join(entryDir, match[1]));
    collectStaticEsModuleGraph(depRel, visited);
  }
  return visited;
}

describe("Phase 04 E2E: Discharge Autofill Verification & Hardening", () => {
  it("1. Replays real Flows/Thong-tin-ra-vien (582732) captures end-to-end for Lưng & Cổ via Widget and Popup without triggering Lưu", async () => {
    const phieuCapture = extractCaptureMetadataAndJson(PHIEU_IN_582732_PATH);
    const staffCapture = extractCaptureMetadataAndJson(STAFF_CATALOG_PATH);
    const realPutPayload = extractPutDataRawJson(PUT_TONG_KET_582732_PATH);

    const expectedDiagnosis = realPutPayload.ketQuaCls; // "Xẹp đốt sống T11, T7, T8/ loãng xương"
    const expectedProcedure = realPutPayload.phuongPhapDieuTri; // "Tạo hình thân đốt sống bằng bơm cement sinh học qua cuống"
    const expectedDoctorCode = realPutPayload.truongKhoa.ma; // "VD01207"
    const expectedDoctorDisplay = `${realPutPayload.truongKhoa.ma} - ${realPutPayload.truongKhoa.ten}`;

    assert.equal(expectedDiagnosis, "Xẹp đốt sống T11, T7, T8/ loãng xương");
    assert.equal(expectedDoctorCode, DEFAULT_DOCTOR.code);

    const staffPayloadObj = JSON.parse(staffCapture.responseJsonText);
    const staffDropdownOptions = staffPayloadObj.data
      .filter((s) => s.ma && s.ten)
      .map((s) => `${s.ma} - ${s.ten}`);
    // Live HIS quirk: "Thủ trưởng đơn vị*" omits VD01772 while keeping VD01207
    const directorDropdownOptions = staffDropdownOptions.filter((label) => !label.startsWith("VD01772"));

    const storages = createTrackedStoragePair();
    assert.ok(phieuCapture.bearerToken, "Expected captured Bearer token in real fixture");

    // 1. Simulate webRequest.onSendHeaders capturing Bearer token
    const tokenCaptured = await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${phieuCapture.bearerToken}` }],
      storages.session
    );
    assert.equal(tokenCaptured, true);

    const realXml582732 = `<?xml version="1.0" encoding="UTF-8"?>
<root>
  <duLieuKy>${JSON.stringify({
    chanDoan: expectedDiagnosis,
    tenDichVu: `[VD2.T]${expectedProcedure}`,
  })}</duLieuKy>
</root>`;

    const fetchedRequests = [];
    const fetchImpl = async (url, init) => {
      fetchedRequests.push({ method: init?.method || "GET", url, auth: init?.headers?.Authorization });
      if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/582732?${PHIEU_IN_QUERY}`) {
        return new Response(phieuCapture.responseJsonText, { status: 200 });
      }
      if (
        url ===
        `${HIS_API_ORIGIN}/api/his/v1/files/ky/2026-11-26/da-ky/1a4e110c-e7fd-41a6-a49a-b4f70ceaa14a/phieu_phau_thuat09.04.xml`
      ) {
        return new Response(realXml582732, { status: 200 });
      }
      if (url === `${HIS_API_ORIGIN}/api/his/v1/dm-nhan-vien/tong-hop?${STAFF_DIRECTORY_QUERY}`) {
        return new Response(staffCapture.responseJsonText, { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const messageHandler = createMessageHandler({
      fetchImpl,
      storage: storages.session,
      runtimeId: "ext-phase04-id",
      nowMs: 1795689000_000,
    });

    // 2. Mount faithful HIS modal DOM (empty fields, collapsed "Thông tin khác", hidden decoy)
    const sim = createHisDomSimulator(`${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`);
    const { controls, reactState } = buildHisDischargeModalDom(sim, {
      dischargeModalVisible: true,
      decoyModalVisible: false,
      otherInfoExpandedInitially: false,
      staffHeadOptions: staffDropdownOptions,
      directorOptions: directorDropdownOptions,
    });

    let contentOnMessageListener = null;
    const baseContentRuntime = createRuntimeBridge(messageHandler, { origin: HIS_WEB_ORIGIN });
    const contentRuntime = {
      id: "ext-phase04-id",
      sendMessage: baseContentRuntime.sendMessage,
      onMessage: {
        addListener(fn) {
          contentOnMessageListener = fn;
        },
        removeListener() {
          contentOnMessageListener = null;
        },
      },
    };

    const cleanupContent = initContentApp({
      doc: sim.doc,
      win: sim.win,
      nav: {},
      runtime: contentRuntime,
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
      autofillDeps: { sleep: async () => {}, timeoutMs: 250, pollIntervalMs: 1 },
    });
    await flushMicrotasks();

    // 3. Flow A: Headless Content App (0 floating DOM) + Lưng (default) autofill via Popup -> Content bridge
    assert.equal(sim.doc.getElementById("his-surgery-helper-root"), null);
    assert.equal(fetchedRequests.length, 0);

    const flowARes = await new Promise((resolvePromise) => {
      contentOnMessageListener(
        {
          type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
          nbDotDieuTriId: "582732",
          templateCase: TEMPLATE_CASES.LUNG,
        },
        { id: "ext-phase04-id" },
        resolvePromise
      );
    });
    assert.equal(flowARes.ok, true);
    assert.equal(sim.doc.getElementById("his-surgery-helper-root"), null);

    // Verify all 13 fields match patient 582732 expectations + React state sync
    assert.equal(controls.chanDoanRaVienMoTa.value, expectedDiagnosis);
    assert.equal(reactState.textareas.chanDoanRaVienMoTa, expectedDiagnosis);

    assert.equal(controls.phuongPhapDieuTri.textContent, expectedProcedure);
    assert.equal(reactState.contentEditables.phuongPhapDieuTri.text, expectedProcedure);

    const expectedLungCourse = buildClinicalCourseText(expectedDiagnosis, TEMPLATE_CASES.LUNG);
    assert.equal(controls.quaTrinhBenhLy.textContent, expectedLungCourse);
    assert.equal(controls.quaTrinhBenhLy.innerHTML, `<b>${expectedLungCourse}</b>`);
    assert.equal(reactState.contentEditables.quaTrinhBenhLy.html, `<b>${expectedLungCourse}</b>`);

    assert.equal(controls.tomTatKetQuaCls.textContent, expectedDiagnosis);
    assert.equal(controls.loiDanBacSi.value, DISCHARGE_ADVICE_TEXT);
    assert.equal(reactState.textareas.loiDanBacSi, DISCHARGE_ADVICE_TEXT);

    assert.equal(controls.tinhTrangNguoiBenh.textContent, PATIENT_CONDITION_TEXT);
    assert.equal(controls.huongDieuTri.textContent, DISCHARGE_ADVICE_TEXT);
    assert.equal(controls.huongDieuTri.innerHTML, `<b>${DISCHARGE_ADVICE_TEXT}</b>`);

    assert.equal(reactState.selects.tinhTrangRaVien, DISCHARGE_STATUS_TEXT);
    assert.equal(reactState.selects.ketQuaDieuTri, TREATMENT_RESULT_TEXT);
    assert.deepEqual(reactState.selects.phongHenKham, [FOLLOWUP_ROOM_TEXT]);
    assert.equal(reactState.selects.loaiHenKham, FOLLOWUP_TYPE_TEXT);
    assert.equal(reactState.selects.tenTruongKhoa, expectedDoctorDisplay);
    assert.equal(reactState.selects.thuTruongDonVi, expectedDoctorDisplay);

    assert.equal(reactState.saveClicks, 0, "Extension must NEVER click Lưu");
    assert.equal(reactState.a11yHiddenOptionClicks, 0, "Must never click hidden a11y listbox nodes");
    assert.equal(reactState.maxConcurrentDropdowns, 1, "Select dropdowns must open strictly sequentially");
    assert.equal(
      fetchedRequests.some((r) => r.method !== "GET" || r.url.includes("tong-ket-ra-vien")),
      false,
      "Extension must never issue PUT /tong-ket-ra-vien"
    );

    // 4. Flow B: Toolbar Popup triggers "Cổ" template (with conflict prompt because modal is now populated)
    const { doc: popupDoc, win: popupWin } = createPopupDomFromHtml();
    const popupRuntime = createRuntimeBridge(messageHandler, { id: "ext-phase04-id" });
    const tabs = {
      async query() {
        return [{ id: 101, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
      },
      async sendMessage(tabId, msg) {
        assert.equal(tabId, 101);
        return new Promise((resolvePromise) => {
          contentOnMessageListener(msg, { id: "ext-phase04-id" }, resolvePromise);
        });
      },
    };

    await initPopupApp({
      doc: popupDoc,
      win: popupWin,
      nav: {},
      runtime: popupRuntime,
      tabs,
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
      searchDebounceMs: 0,
    });

    assert.equal(popupDoc.getElementById("auth-error-banner").hidden, true);
    assert.equal(popupDoc.getElementById("autofill-btn").disabled, false);

    // Lazy-load staff directory when opening Settings, then verify VD01207 vs VD01772 disambiguation
    popupDoc.getElementById("settings-toggle-btn").click();
    await flushMicrotasks();
    assert.ok(popupDoc.getElementById("staff-status").textContent.includes("nhân viên từ HIS"));

    const doctorSearch = popupDoc.getElementById("dept-head-search-input");
    doctorSearch.value = "Vũ Văn Cường";
    doctorSearch.dispatchEvent(new popupWin.Event("input"));
    assert.deepEqual(
      popupDoc.getElementById("dept-head-select").children.map((o) => o.textContent),
      ["VD01207 - Vũ Văn Cường", "VD01772 - Vũ Văn Cường (B)"]
    );
    popupDoc.getElementById("settings-back-btn").click();

    // Switch Popup quick toggle to "Cổ" and trigger autofill
    popupDoc.getElementById("case-co-btn").click();
    popupDoc.getElementById("autofill-btn").click();
    await flushMicrotasks();

    assert.ok(
      popupDoc.getElementById("autofill-status").textContent.includes("Phát hiện 13 ô đã có dữ liệu"),
      "Popup must report awaiting_confirmation when modal already has data"
    );

    const conflictHost = sim.doc.getElementById("his-discharge-conflict-root");
    assert.ok(conflictHost);
    conflictHost.shadowRoot.querySelector(`[data-choice="${CONFLICT_CHOICES.OVERWRITE_ALL}"]`).click();
    await flushMicrotasks();
    await flushMicrotasks();

    const expectedCoCourse = buildClinicalCourseText(expectedDiagnosis, TEMPLATE_CASES.CO);
    assert.equal(controls.quaTrinhBenhLy.textContent, expectedCoCourse);
    assert.equal(controls.quaTrinhBenhLy.innerHTML, `<b>${expectedCoCourse}</b>`);
    assert.equal(reactState.saveClicks, 0);

    cleanupContent();
  });

  it("2. Handles pre-populated conflict branches, idempotent repeat fills, and doctor mismatch warning", async () => {
    const storages = createTrackedStoragePair();
    const sim = createHisDomSimulator();
    const { controls, reactState } = buildHisDischargeModalDom(sim, {
      initialValues: {
        // Real pre-filled ICD detail observed in patient 582732 capture
        chanDoanRaVienMoTa:
          "S06.00 - Chấn động não, không có vết thương nội sọ hở/ V13.9 - Người đi xe đạp bị thương khi va chạm với ô tô",
        tinhTrangRaVien: "Chuyển viện",
        phongHenKham: ["A001 - PHÒNG KHÁM NỘI"],
      },
      initialHtmlValues: {
        quaTrinhBenhLy: `<span style="font-weight: bolder;">Nội dung cũ đã có sẵn</span>`,
      },
    });

    let contentOnMessageListener = null;
    const contentRuntime = {
      id: "ext-phase04-id",
      onMessage: {
        addListener(fn) { contentOnMessageListener = fn; },
        removeListener() { contentOnMessageListener = null; },
      },
      async sendMessage() {
        return {
          ok: true,
          data: {
            chanDoan: "Xẹp đốt sống T11, T7, T8/ loãng xương",
            tenDichVu: "Tạo hình thân đốt sống bằng bơm cement sinh học qua cuống",
            source: "xml",
          },
        };
      },
    };
    const triggerAutofill = () =>
      new Promise((resolvePromise) => {
        contentOnMessageListener(
          { type: MESSAGE_TYPES.AUTOFILL_DISCHARGE, nbDotDieuTriId: "582732" },
          { id: "ext-phase04-id" },
          resolvePromise
        );
      });

    const cleanup = initContentApp({
      doc: sim.doc,
      win: sim.win,
      runtime: contentRuntime,
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
      autofillDeps: { sleep: async () => {}, timeoutMs: 250, pollIntervalMs: 1 },
    });
    await flushMicrotasks();

    // Idle must mount 0 floating nodes, 0 conflict modal, and not alter any field
    assert.equal(sim.doc.getElementById("his-surgery-helper-root"), null);
    assert.equal(sim.doc.getElementById("his-discharge-conflict-root"), null);
    assert.equal(reactState.selects.tinhTrangRaVien, "Chuyển viện");

    // Branch A: Escape cancels cleanly
    const branchARes = await triggerAutofill();
    assert.equal(branchARes.status, "awaiting_confirmation");
    await flushMicrotasks();
    assert.ok(sim.doc.getElementById("his-discharge-conflict-root"));
    sim.doc.dispatchEvent(new sim.StubKeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    await flushMicrotasks();
    assert.equal(sim.doc.getElementById("his-discharge-conflict-root"), null);
    assert.equal(controls.phuongPhapDieuTri.textContent, "");

    // Branch B: "Chỉ điền vào ô đang trống" preserves 4 pre-filled fields and fills the remaining 9
    await triggerAutofill();
    await flushMicrotasks();
    sim.doc
      .getElementById("his-discharge-conflict-root")
      .shadowRoot.querySelector(`[data-choice="${CONFLICT_CHOICES.FILL_EMPTY_ONLY}"]`)
      .click();
    await flushMicrotasks();
    await flushMicrotasks();

    assert.ok(controls.chanDoanRaVienMoTa.value.startsWith("S06.00 - Chấn động não"));
    assert.equal(reactState.selects.tinhTrangRaVien, "Chuyển viện");
    assert.deepEqual(reactState.selects.phongHenKham, ["A001 - PHÒNG KHÁM NỘI"]);
    assert.equal(controls.quaTrinhBenhLy.textContent, "Nội dung cũ đã có sẵn");
    assert.equal(controls.phuongPhapDieuTri.textContent, "Tạo hình thân đốt sống bằng bơm cement sinh học qua cuống");
    assert.equal(reactState.selects.tenTruongKhoa, "VD01207 - Vũ Văn Cường");
    assert.equal(reactState.selects.thuTruongDonVi, "VD01207 - Vũ Văn Cường");

    // Branch C: Consecutive repeat "overwrite_all" (twice in a row) stays idempotent
    for (let run = 0; run < 2; run += 1) {
      await triggerAutofill();
      await flushMicrotasks();
      sim.doc
        .getElementById("his-discharge-conflict-root")
        .shadowRoot.querySelector(`[data-choice="${CONFLICT_CHOICES.OVERWRITE_ALL}"]`)
        .click();
      await flushMicrotasks();
      await flushMicrotasks();
    }

    const expectedLung = buildClinicalCourseText("Xẹp đốt sống T11, T7, T8/ loãng xương", TEMPLATE_CASES.LUNG);
    assert.equal(controls.quaTrinhBenhLy.innerHTML, `<b>${expectedLung}</b>`);
    assert.equal(controls.quaTrinhBenhLy.innerHTML.includes("<b><b>"), false);
    assert.equal(controls.quaTrinhBenhLy.innerHTML.includes("<span"), false);
    assert.equal(controls.huongDieuTri.innerHTML, `<b>${DISCHARGE_ADVICE_TEXT}</b>`);
    assert.equal(controls.huongDieuTri.innerHTML.includes("<b><b>"), false);
    assert.deepEqual(reactState.selects.phongHenKham, [FOLLOWUP_ROOM_TEXT]);
    assert.equal(
      controls.phongHenKham.querySelectorAll(".ant-select-selection-item").length,
      1,
      "Repeated overwrite_all must leave strictly 1 Phòng hẹn khám tag"
    );

    // Branch D: Doctor mismatch warning when VD01772 is selected (present in Trưởng khoa, absent in Thủ trưởng)
    await storages.local.set({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        templateCase: TEMPLATE_CASES.LUNG,
        doctorCode: "VD01772",
        doctorName: "Vũ Văn Cường (B)",
      },
    });
    await triggerAutofill();
    await flushMicrotasks();
    sim.doc
      .getElementById("his-discharge-conflict-root")
      .shadowRoot.querySelector(`[data-choice="${CONFLICT_CHOICES.OVERWRITE_ALL}"]`)
      .click();
    await flushMicrotasks();
    await flushMicrotasks();

    assert.equal(reactState.selects.tenTruongKhoa, "VD01772 - Vũ Văn Cường (B)");
    assert.equal(reactState.selects.thuTruongDonVi, "VD01207 - Vũ Văn Cường");
    // Direct non-conflict autofill also reports the doctor mismatch warning explicitly
    controls.chanDoanRaVienMoTa.value = "";
    controls.phuongPhapDieuTri.textContent = "";
    controls.quaTrinhBenhLy.innerHTML = "";
    controls.tomTatKetQuaCls.textContent = "";
    controls.loiDanBacSi.value = "";
    controls.tinhTrangNguoiBenh.textContent = "";
    controls.huongDieuTri.innerHTML = "";
    if (controls.ngayRaVien) controls.ngayRaVien.value = "";
    for (const item of sim.doc.querySelectorAll(".ant-modal-wrap .ant-select-selection-item")) {
      item.remove();
    }
    const directMismatchRes = await triggerAutofill();
    assert.equal(directMismatchRes.ok, true);
    assert.equal(
      (directMismatchRes.warnings ?? []).some((w) => String(w?.message || "").includes("Thủ trưởng đơn vị*")),
      true
    );

    cleanup();
  });

  it("3. Enforces unsigned-XML block, closed/decoy modal guard, SPA mid-fill abort, and token/context recovery", async () => {
    const validSyntheticJwt = `${toBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${toBase64Url(
      JSON.stringify({
        nhanVienId: 11152,
        user_name: "BM090",
        full_name: "Lê Văn Bình",
        exp: Math.floor(Date.now() / 1000) + 3600,
      })
    )}.synthetic-discharge-sig`;
    const storages = createTrackedStoragePair(
      {},
      { [STORAGE_KEYS.BEARER_TOKEN]: validSyntheticJwt }
    );
    const sim = createHisDomSimulator(`${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`);

    // Mount decoy "Kết thúc điều trị" VISIBLE and "Thông tin ra viện" HIDDEN
    const { modalWrap: dischargeModalWrap, controls } = buildHisDischargeModalDom(sim, {
      dischargeModalVisible: false,
      decoyModalVisible: true,
    });

    let sleepGateResolve = null;
    let shouldReturnUnsigned = true;
    let authStatusCode = 200;

    const messageHandler = createMessageHandler({
      storage: storages.session,
      runtimeId: "ext-phase04-id",
      fetchImpl: async (url) => {
        if (authStatusCode === 401) {
          return new Response("Unauthorized", { status: 401 });
        }
        if (url.includes("/phieu-in/582732")) {
          return new Response(
            JSON.stringify({
              code: 0,
              data: [
                {
                  maBaoCao: "phieu_phau_thuat",
                  maPhieu: "P114",
                  dsSoPhieu: [
                    {
                      soPhieu: "20077517",
                      thoiGianThucHien: "2026-11-26T12:20:26+07:00",
                      ten2: "[VD2.T]Phẫu thuật chưa ký",
                      dsDuongDan: shouldReturnUnsigned ? [] : ["ky/2026-11-26/da-ky/signed.xml"],
                      dsChuKy: [],
                    },
                  ],
                },
              ],
            }),
            { status: 200 }
          );
        }
        if (url.includes("signed.xml")) {
          return new Response(
            `<root><duLieuKy>{"chanDoan":"Thoát vị đĩa đệm L4L5","tenDichVu":"[VD2.T]Phẫu thuật cột sống"}</duLieuKy></root>`,
            { status: 200 }
          );
        }
        if (url.includes("/dm-nhan-vien/tong-hop")) {
          return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
        }
        return new Response("Not found", { status: 404 });
      },
    });

    let contentOnMessageListener = null;
    const baseRuntime = createRuntimeBridge(messageHandler, { origin: HIS_WEB_ORIGIN });
    const contentRuntime = {
      id: "ext-phase04-id",
      sendMessage: baseRuntime.sendMessage,
      onMessage: {
        addListener(fn) {
          contentOnMessageListener = fn;
        },
        removeListener() {
          contentOnMessageListener = null;
        },
      },
    };

    const cleanup = initContentApp({
      doc: sim.doc,
      win: sim.win,
      nav: {},
      runtime: contentRuntime,
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
      autofillDeps: {
        sleep: (ms) =>
          sleepGateResolve
            ? new Promise((resolve) => {
                sleepGateResolve = () => resolve();
              })
            : new Promise((resolve) => setTimeout(resolve, Math.min(ms, 2))),
        timeoutMs: 120,
        pollIntervalMs: 1,
      },
    });
    await flushMicrotasks();

    // 3A. Unsigned XML / missing chanDoan: headless autofill silently checks P114 and blocks fill cleanly
    assert.equal(sim.doc.getElementById("his-surgery-helper-root"), null);
    const unsignedRes = await new Promise((resolvePromise) => {
      contentOnMessageListener(
        { type: MESSAGE_TYPES.AUTOFILL_DISCHARGE, nbDotDieuTriId: "582732" },
        { id: "ext-phase04-id" },
        resolvePromise
      );
    });
    assert.equal(unsignedRes.ok, false);
    assert.ok(unsignedRes.message.includes("Thiếu Chẩn đoán sau phẫu thuật"));
    assert.equal(controls.chanDoanRaVienMoTa.value, "");

    // Direct AUTOFILL_DISCHARGE message with missing chanDoan is also blocked all-or-nothing
    const directMissingRes = await new Promise((resolvePromise) => {
      contentOnMessageListener(
        {
          type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
          nbDotDieuTriId: "582732",
          surgeryData: { chanDoan: null, tenDichVu: "Phẫu thuật chưa ký" },
        },
        { id: "ext-phase04-id" },
        resolvePromise
      );
    });
    assert.equal(directMissingRes.ok, false);
    assert.equal(directMissingRes.code, "MISSING_DIAGNOSIS");
    assert.equal(controls.chanDoanRaVienMoTa.value, "");

    // 3B. Closed "Thông tin ra viện" while "Kết thúc điều trị" decoy IS visible -> retries P114 fetch & shows clear reminder, 0 writes
    shouldReturnUnsigned = false;
    const closedModalRes = await new Promise((resolvePromise) => {
      contentOnMessageListener(
        { type: MESSAGE_TYPES.AUTOFILL_DISCHARGE, nbDotDieuTriId: "582732" },
        { id: "ext-phase04-id" },
        resolvePromise
      );
    });
    assert.equal(closedModalRes.ok, false);
    assert.ok(closedModalRes.message.includes("Vui lòng mở cửa sổ Thông tin ra viện"));
    assert.equal(controls.chanDoanRaVienMoTa.value, "");

    // 3C. SPA race cancellation: open conflict modal, trigger pagehide cleanup -> modal closes immediately
    dischargeModalWrap.style.display = "block";
    controls.chanDoanRaVienMoTa.value = "Existing text";
    await new Promise((resolvePromise) => {
      contentOnMessageListener(
        { type: MESSAGE_TYPES.AUTOFILL_DISCHARGE, nbDotDieuTriId: "582732" },
        { id: "ext-phase04-id" },
        resolvePromise
      );
    });
    await flushMicrotasks();
    assert.ok(sim.doc.getElementById("his-discharge-conflict-root"));

    cleanup();
    assert.equal(sim.doc.getElementById("his-discharge-conflict-root"), null);
    assert.equal(sim.doc.getElementById("his-surgery-helper-root"), null);

    // Re-init headless bridge on patient 582732, clear field, pause async dropdown via sleepGate, then switch to 582733 and trigger pagehide abort
    for (const item of dischargeModalWrap.querySelectorAll(".ant-select-selection-item")) {
      item.remove();
    }
    const cleanup2 = initContentApp({
      doc: sim.doc,
      win: sim.win,
      runtime: contentRuntime,
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
      autofillDeps: {
        sleep: (ms) =>
          sleepGateResolve
            ? new Promise((resolve) => {
                sleepGateResolve = () => resolve();
              })
            : new Promise((resolve) => setTimeout(resolve, Math.min(ms, 2))),
        timeoutMs: 120,
        pollIntervalMs: 1,
      },
    });
    controls.chanDoanRaVienMoTa.value = "";

    sleepGateResolve = () => {};
    const inFlightPromise = new Promise((resolvePromise) => {
      contentOnMessageListener(
        {
          type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
          nbDotDieuTriId: "582732",
          surgeryData: { chanDoan: "Thoát vị đĩa đệm L4L5", tenDichVu: "Phẫu thuật cột sống" },
        },
        { id: "ext-phase04-id" },
        resolvePromise
      );
    });
    await flushMicrotasks();

    sim.win.location.href = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582733`;
    cleanup2();
    sleepGateResolve?.();
    sleepGateResolve = null;

    const abortedRes = await inFlightPromise;
    assert.equal(abortedRes.ok, false);
    assert.equal(abortedRes.code, "ABORTED");
    assert.equal(controls.tinhTrangRaVien.querySelector(".ant-select-selection-item"), null);

    // 3D. Expired Bearer token (401) recovery in Popup (both staff directory and surgery fetch)
    const { doc: popupDoc, win: popupWin } = createPopupDomFromHtml();
    const popupRuntime = createRuntimeBridge(messageHandler, { id: "ext-phase04-id" });
    await initPopupApp({
      doc: popupDoc,
      win: popupWin,
      nav: {},
      runtime: popupRuntime,
      tabs: {
        async query() {
          return [{ id: 5, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
        },
      },
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
    });

    // Trigger staff lookup via Settings open after token expiry (401) to observe eviction
    authStatusCode = 401;
    popupDoc.getElementById("settings-toggle-btn").click();
    await flushMicrotasks();

    // Session token was cleared by 401 during staff lookup -> auth badge must reflect disconnected state
    assert.equal(storages.sessionStore.has(STORAGE_KEYS.BEARER_TOKEN), false);
    assert.equal(popupDoc.getElementById("auth-error-banner").hidden, false);
    assert.equal(popupDoc.getElementById("auth-error-text").textContent, "Chưa có token — hãy F5 trang HIS");
    assert.ok(popupDoc.getElementById("staff-status").textContent.includes("hết hạn"));
    popupDoc.getElementById("settings-back-btn").click();

    // Clicking autofill in Popup surfaces exact NO_TOKEN / F5 guidance rather than generic error
    popupDoc.getElementById("autofill-btn").click();
    await flushMicrotasks();
    assert.ok(popupDoc.getElementById("autofill-status").textContent.includes("F5"));

    // 3E. Invalidated extension context recovery in Content Script
    const orphanedSim = createHisDomSimulator();
    let orphanedListener = null;
    const cleanupOrphaned = initContentApp({
      doc: orphanedSim.doc,
      win: orphanedSim.win,
      runtime: {
        id: undefined,
        onMessage: {
          addListener(fn) { orphanedListener = fn; },
          removeListener() { orphanedListener = null; },
        },
        sendMessage() {
          throw new Error("Extension context invalidated.");
        },
      },
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
    });
    await flushMicrotasks();

    const orphanedRes = await new Promise((resolvePromise) => {
      orphanedListener({ type: MESSAGE_TYPES.AUTOFILL_DISCHARGE }, {}, resolvePromise);
    });
    assert.equal(orphanedRes.ok, false);
    assert.equal(orphanedRes.code, "CONTEXT_INVALIDATED");
    assert.ok(orphanedRes.message.includes("F5 tải lại trang HIS"));
    cleanupOrphaned();
  });

  it("4. Audits manifest.json, CSP, icons, and web_accessible_resources coverage for all ES module graphs", () => {
    const manifestPath = resolve(EXTENSION_ROOT, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, [
      "activeTab",
      "storage",
      "webRequest",
      "clipboardWrite",
    ]);
    assert.equal(manifest.permissions.includes("tabs"), false);
    assert.deepEqual(manifest.host_permissions, [
      `${HIS_WEB_ORIGIN}/*`,
      `${HIS_API_ORIGIN}/*`,
      `${HIS_VDUH_ORIGIN}/*`,
      `${HIS_VDUH_API_ORIGIN}/*`,
    ]);
    assert.equal(manifest.host_permissions.includes("<all_urls>"), false);

    // Background & Content entrypoints exist
    assert.equal(manifest.background?.type, "module");
    assert.equal(existsSync(resolve(EXTENSION_ROOT, manifest.background.service_worker)), true);
    assert.deepEqual(manifest.content_scripts?.[0]?.matches, [
      `${HIS_WEB_ORIGIN}/*`,
      `${HIS_VDUH_ORIGIN}/*`,
    ]);
    for (const jsFile of manifest.content_scripts?.[0]?.js ?? []) {
      assert.equal(existsSync(resolve(EXTENSION_ROOT, jsFile)), true);
    }

    // Icons & Popup CSP
    assert.equal(manifest.action?.default_popup, "src/popup/popup.html");
    for (const size of [16, 48, 128]) {
      const iconPath = manifest.icons?.[String(size)];
      assert.equal(iconPath, `public/icons/icon${size}.png`);
      assert.equal(manifest.action?.default_icon?.[String(size)], iconPath);
      assert.equal(existsSync(resolve(EXTENSION_ROOT, iconPath)), true);
    }

    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    assert.match(popupHtml, /<script\s+type="module"\s+src="popup\.js"><\/script>/);
    assert.match(popupHtml, /<link\s+rel="stylesheet"\s+href="popup\.css"\s*\/>/);
    assert.equal(existsSync(resolve(EXTENSION_ROOT, "src/popup/popup.css")), true);
    assert.doesNotMatch(popupHtml, /<script(?![^>]*src=)[^>]*>/i);
    assert.doesNotMatch(popupHtml, /\son[a-z]+\s*=/i);

    // Recursive static ES module graph audit across Content, Background, and Popup
    const contentGraph = collectStaticEsModuleGraph("src/content/content-main.js");
    collectStaticEsModuleGraph("src/background/service-worker.js");
    collectStaticEsModuleGraph("src/popup/popup.js");

    // Verify web_accessible_resources globs match every module imported by content-main.js
    const warEntry = manifest.web_accessible_resources?.[0];
    assert.ok(warEntry, "Expected web_accessible_resources entry");
    assert.deepEqual(warEntry.matches, [`${HIS_WEB_ORIGIN}/*`, `${HIS_VDUH_ORIGIN}/*`]);
    const warMatchers = (warEntry.resources ?? []).map(globToRegex);

    for (const modPath of contentGraph) {
      assert.equal(
        warMatchers.some((re) => re.test(modPath)),
        true,
        `Module ${modPath} imported by content script is not covered by web_accessible_resources`
      );
    }
  });
});
