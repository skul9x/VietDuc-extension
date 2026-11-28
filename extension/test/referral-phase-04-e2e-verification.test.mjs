import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_DOCTOR,
  DISCHARGE_MODES,
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PHIEU_IN_QUERY,
  REFERRAL_DEFAULT_HOSPITAL_ID,
  REFERRAL_DEFAULTS,
  REFERRAL_SIGN_PERMISSION_ID,
  STAFF_DIRECTORY_QUERY,
  STORAGE_KEYS,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import {
  DISCHARGE_FIELD_KEYS,
  FOLLOWUP_ROOM_TEXT,
  FOLLOWUP_TYPE_TEXT,
  PATIENT_CONDITION_TEXT,
  REFERRAL_ADVICE_TEXT,
  REFERRAL_DISCHARGE_STATUS_TEXT,
  TREATMENT_RESULT_TEXT,
  buildClinicalCourseText,
  wrapBoldHtml,
} from "../src/shared/discharge-domain.js";
import {
  captureBearerFromHeaders,
  createMessageHandler,
} from "../src/background/his-api-service.js";
import { initContentApp } from "../src/content/content-main.js";
import { CONFLICT_CHOICES } from "../src/content/discharge-conflict-modal.js";
import { initPopupApp } from "../src/popup/popup.js";

import { confirmSign } from "./helpers/confirm-sign.mjs";
const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(EXTENSION_ROOT, "..");

const CHUYEN_TUYEN_DIR = resolve(REPO_ROOT, "Flows/Chuyen-tuyen");
const GAN_KY_CHUYEN_TUYEN_DIR = resolve(REPO_ROOT, "Flows/Gan-ky-Chuyen-tuyen-2");

const NOI_TRU_582732_PATH = resolve(
  CHUYEN_TUYEN_DIR,
  "20261127_001211_GET_api_his_v1_nb-dot-dieu-tri_noi-tru_582732.txt"
);
const TONG_KET_582732_PATH = resolve(
  CHUYEN_TUYEN_DIR,
  "20261127_001211_GET_api_his_v1_nb-dot-dieu-tri_tong-ket-ra-vien_582732.txt"
);
const PRE_CHUYEN_VIEN_LIST_PATH = resolve(
  CHUYEN_TUYEN_DIR,
  "20261127_001213_GET_api_his_v1_nb-chuyen-vien.txt"
);
const POST_CHUYEN_VIEN_PATH = resolve(
  CHUYEN_TUYEN_DIR,
  "20261127_001228_POST_api_his_v1_nb-chuyen-vien.txt"
);
const PRE_SIGN_PHIEU_IN_PATH = resolve(
  CHUYEN_TUYEN_DIR,
  "20261127_001229_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_582732.txt"
);
const KCV_CATALOG_PATH = resolve(
  GAN_KY_CHUYEN_TUYEN_DIR,
  "20261127_001415_GET_api_his_v1_dm-nhan-vien-quyen-ky_nhan-vien.txt"
);
const PRINT_CHUYEN_VIEN_47055_PATH = resolve(
  GAN_KY_CHUYEN_TUYEN_DIR,
  "20261127_001415_GET_api_his_v1_nb-chuyen-vien_phieu-chuyen-vien_47055.txt"
);
const POST_TRINH_KY_PATH = resolve(
  GAN_KY_CHUYEN_TUYEN_DIR,
  "20261127_001441_POST_api_his_v1_nv-lich-su-ky_trinh-ky.txt"
);
const POST_SIGN_PHIEU_IN_PATH = resolve(
  GAN_KY_CHUYEN_TUYEN_DIR,
  "20261127_001442_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_582732.txt"
);

// Matches the 2026-11-27 00:12 +07:00 capture window deterministically regardless of wall clock.
const CAPTURE_NOW_MS = 1795713000_000;
const VALID_EXP_SEC = Math.floor(CAPTURE_NOW_MS / 1000) + 3600;

function toBase64Url(utf8Text) {
  const bytes = new TextEncoder().encode(utf8Text);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function createSyntheticJwt(claims) {
  const header = toBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = toBase64Url(JSON.stringify(claims));
  return `${header}.${payload}.synthetic-referral-e2e-signature`;
}

const SYNTHETIC_CLINICIAN_JWT = createSyntheticJwt({
  id: 10657,
  nhanVienId: 11152,
  user_name: "BM090",
  full_name: "Lê Văn Bình",
  exp: VALID_EXP_SEC,
});

const flushMicrotasks = () => new Promise((r) => setTimeout(r, 0));

function extractCurlResponseJson(filePath) {
  const raw = readFileSync(filePath, "utf8");
  const marker = "── RESPONSE BODY ─────────────────────────";
  const markerIndex = raw.indexOf(marker);
  assert.notEqual(markerIndex, -1, `Expected RESPONSE BODY marker in ${filePath}`);
  const bodySlice = raw.slice(markerIndex + marker.length).trim();
  if (bodySlice === "[Empty response]" || bodySlice === "") {
    return null;
  }
  const jsonStart = bodySlice.indexOf("{");
  assert.notEqual(jsonStart, -1, `Expected JSON object in ${filePath}`);
  return JSON.parse(bodySlice.slice(jsonStart));
}

function extractCurlRequestJson(filePath) {
  const raw = readFileSync(filePath, "utf8");
  const dataMarker = "--data-raw";
  const idx = raw.indexOf(dataMarker);
  assert.notEqual(idx, -1, `Expected --data-raw in ${filePath}`);
  const firstQuote = raw.indexOf("'", idx);
  const responseMarker = raw.indexOf("── RESPONSE BODY", firstQuote);
  const lastQuote = raw.lastIndexOf("'", responseMarker);
  assert.ok(firstQuote !== -1 && lastQuote > firstQuote, `Invalid --data-raw bounds in ${filePath}`);
  return JSON.parse(raw.slice(firstQuote + 1, lastQuote));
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
 * Full-fidelity AntD v4 + rc-virtual-list + Shadow DOM + HTTP clipboard simulator
 * matching the live HIS "Thông tin ra viện" modal, patient banner address, and SPA navigation.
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
    get childNodes() {
      return this._childNodes;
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
        cur = cur.parentNode;
      }
      if (event.bubbles && !event._propagationStopped) {
        for (const fn of this.ownerDocument._docListeners.get(event.type) ?? []) {
          fn(event);
        }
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
      while (cur && cur.tagName !== "#SHADOW-ROOT") {
        if (matchesSimpleSelector(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }

    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }

    querySelectorAll(selector) {
      const results = [];
      const walk = (node) => {
        for (const child of node.children ?? []) {
          if (matchesSimpleSelector(child, selector)) results.push(child);
          walk(child);
        }
      };
      walk(this);
      return results;
    }

    queryAll(predicate) {
      const results = [];
      const walk = (node) => {
        if (predicate(node)) results.push(node);
        for (const child of node.children ?? []) walk(child);
      };
      walk(this);
      return results;
    }

    querySelectorByClass(cls) {
      return this.queryAll((node) => node.classList.contains(cls))[0] ?? null;
    }
  }

  const doc = {
    body: null,
    documentElement: null,
    _docListeners: docListeners,
    get activeElement() {
      return activeElement;
    },
    set activeElement(v) {
      activeElement = v;
    },
    createElement(tag) {
      return new StubElement(tag, doc);
    },
    querySelector(selector) {
      return doc.documentElement.querySelector(selector);
    },
    querySelectorAll(selector) {
      return doc.documentElement.querySelectorAll(selector);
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
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    createRange() {
      let target = null;
      return {
        selectNodeContents(el) {
          target = el;
        },
        deleteContents() {
          if (!target) return;
          target.innerHTML = "";
        },
        createContextualFragment(html) {
          const frag = new StubElement("#fragment", doc);
          frag.innerHTML = html;
          return frag;
        },
        insertNode(frag) {
          if (!target) return;
          for (const child of [...frag._childNodes]) {
            target.appendChild(child);
          }
        },
        setStartAfter() {},
        collapse() {},
      };
    },
    execCommand(command, _ui, valueArg) {
      execCalls.push({
        command,
        activeTag: activeElement?.tagName,
        value: activeElement?.value ?? valueArg ?? "",
        selected: activeElement?._selected,
      });
      if (command === "insertHTML" && activeElement) {
        activeElement.innerHTML = String(valueArg ?? "");
        return true;
      }
      if (command === "insertText" && activeElement) {
        activeElement.textContent = String(valueArg ?? "");
        return true;
      }
      return true;
    },
  };

  doc.documentElement = new StubElement("html", doc);
  doc.body = new StubElement("body", doc);
  doc.documentElement.appendChild(doc.body);

  const win = {
    isSecureContext: false,
    location: { href: initialHref },
    HTMLTextAreaElement: function HTMLTextAreaElement() {},
    HTMLInputElement: function HTMLInputElement() {},
    DataTransfer: StubDataTransfer,
    ClipboardEvent: StubClipboardEvent,
    InputEvent: StubInputEvent,
    KeyboardEvent: StubKeyboardEvent,
    MouseEvent: StubMouseEvent,
    FocusEvent: StubFocusEvent,
    Event: StubEvent,
    getSelection() {
      return { removeAllRanges() {}, addRange() {} };
    },
    getComputedStyle(el) {
      return {
        display: el.style?.display || "block",
        visibility: el.style?.visibility || "visible",
      };
    },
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
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
  };

  function el(tag, className = "", attrs = {}, children = []) {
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

  return { doc, win, el, execCalls };
}

function buildHisDischargeModalDom(sim, options = {}) {
  const {
    otherInfoExpandedInitially = false,
    initialValues = {},
    initialHospitalValue = "",
    dischargeStatusOptions = [
      "Ra viện",
      REFERRAL_DISCHARGE_STATUS_TEXT,
      "Xin về",
      "Trốn viện",
    ],
  } = options;

  const { doc, el } = sim;
  const reactState = {
    textareas: {},
    contentEditables: {},
    selects: {},
    saveClicks: 0,
  };
  const openDropdowns = new Set();

  // Hidden decoy modal ("Kết thúc điều trị")
  doc.body.appendChild(
    el("div", "ant-modal-wrap sc-decoy-wrap", { style: { display: "none" } }, [
      el("div", "ant-modal", {}, [
        el("div", "ant-modal-content", {}, [
          el("div", "ant-modal-header", {}, [
            el("div", "ant-modal-title", { text: "Kết thúc điều trị" }),
          ]),
          el("div", "ant-modal-body", {}, []),
        ]),
      ]),
    ])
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
    const initial = initialValues[key] ?? "";
    ta._value = initial;
    reactState.textareas[key] = initial;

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
      const wrapper = el("div", "ant-select ant-select-auto-complete", { id: "rc_select_99" }, [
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
    if (initialValues[key]) {
      ce.textContent = initialValues[key];
    }
    reactState.contentEditables[key] = { text: ce.textContent, html: ce.innerHTML };

    ce.addEventListener("input", () => {
      reactState.contentEditables[key] = { text: ce.textContent, html: ce.innerHTML };
    });
    ce.addEventListener("blur", () => {
      reactState.contentEditables[key] = { text: ce.textContent, html: ce.innerHTML };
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
        ? "ant-select ant-select-multiple ant-select-show-search"
        : "ant-select ant-select-single ant-select-show-search"
    );
    const selectorEl = el("div", "ant-select-selector");
    const searchSpan = el("span", "ant-select-selection-search");
    const searchInput = el("input", "ant-select-selection-search-input", {
      "aria-controls": listboxId,
      "aria-expanded": "false",
    });
    searchSpan.appendChild(searchInput);

    // Hidden a11y listbox inside [role="listbox"] (mirrors AntD v4 DOM)
    const hiddenA11yBox = el("div", "", {
      role: "listbox",
      id: `${listboxId}_a11y`,
      style: { display: "none", height: "0px" },
    });
    for (const label of allOptions) {
      hiddenA11yBox.appendChild(el("div", "ant-select-item-option", { title: label, text: label }));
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
    return { fieldWrap, control: selectEl };
  }

  const controls = {};
  const mainBody = el("div", "ant-modal-body");

  const specs = [
    ["textarea", DISCHARGE_FIELD_KEYS.CHANDOAN_RA_VIEN_MO_TA, "Chẩn đoán ra viện (mô tả chi tiết)"],
    ["ce", DISCHARGE_FIELD_KEYS.PHUONG_PHAP_DIEU_TRI, "Phương pháp điều trị*"],
    ["ce", DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY, "Quá trình bệnh lý và diễn biến lâm sàng"],
    ["ce", DISCHARGE_FIELD_KEYS.TOM_TAT_KET_QUA_CLS, "Tóm tắt kết quả CLS"],
    ["ac", DISCHARGE_FIELD_KEYS.LOI_DAN_BAC_SI, "Lời dặn bác sĩ"],
    ["ce", DISCHARGE_FIELD_KEYS.TINH_TRANG_NGUOI_BENH, "Tình trạng người bệnh"],
    ["ce", DISCHARGE_FIELD_KEYS.HUONG_DIEU_TRI, "Hướng điều trị và các chế độ tiếp theo"],
  ];

  for (const [kind, key, label] of specs) {
    const built =
      kind === "textarea"
        ? createTextareaField(key, label, false)
        : kind === "ac"
          ? createTextareaField(key, label, true)
          : createContentEditableField(key, label);
    controls[key] = built.control;
    mainBody.appendChild(built.fieldWrap);
  }

  const roomOptions = [
    "A001 - PHÒNG KHÁM NỘI",
    "A002 - PHÒNG KHÁM NGOẠI",
    "B015.LS27.1 - PHÒNG KHÁM CỘT SỐNG",
    "B016.LS28 - PHÒNG KHÁM CHẤN THƯƠNG",
  ];
  const staffHeadOptions = [
    "VD01772 - Vũ Văn Cường (B)",
    "VD01207 - Vũ Văn Cường",
    "BM090 - Lê Văn Bình",
  ];
  const directorOptions = ["VD01207 - Vũ Văn Cường", "BM090 - Lê Văn Bình"];

  const s1 = createSelectField(
    DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN,
    "Tình trạng ra viện*",
    dischargeStatusOptions,
    false
  );
  const s2 = createSelectField(
    DISCHARGE_FIELD_KEYS.KET_QUA_DIEU_TRI,
    "Kết quả điều trị*",
    ["Khỏi", TREATMENT_RESULT_TEXT, "Nặng hơn"],
    false
  );
  const s3 = createSelectField(
    DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM,
    "Phòng hẹn khám",
    roomOptions,
    true
  );
  const s4 = createSelectField(
    DISCHARGE_FIELD_KEYS.LOAI_HEN_KHAM,
    "Loại hẹn khám",
    [FOLLOWUP_TYPE_TEXT, "Khám mới"],
    false
  );

  controls[DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN] = s1.control;
  controls[DISCHARGE_FIELD_KEYS.KET_QUA_DIEU_TRI] = s2.control;
  controls[DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM] = s3.control;
  controls[DISCHARGE_FIELD_KEYS.LOAI_HEN_KHAM] = s4.control;

  mainBody.appendChild(s1.fieldWrap);
  mainBody.appendChild(s2.fieldWrap);
  mainBody.appendChild(s3.fieldWrap);
  mainBody.appendChild(s4.fieldWrap);

  // Clinician-only field ("Viện chuyển đến") that extension must NEVER modify
  const hospitalInput = el("input", "ant-input", {
    id: "vien-chuyen-den-input",
    value: initialHospitalValue,
  });
  let hospitalInputEvents = 0;
  hospitalInput.addEventListener("input", () => {
    hospitalInputEvents += 1;
  });
  const hospitalRow = el("div", "sc-field-row", {}, [
    el("div", "sc-field-label", { text: "Viện chuyển đến" }),
    hospitalInput,
  ]);
  mainBody.appendChild(hospitalRow);

  // Collapsed "Thông tin khác" section
  const otherContent = el(
    "div",
    otherInfoExpandedInitially
      ? "ant-collapse-content ant-collapse-content-active"
      : "ant-collapse-content ant-collapse-content-inactive",
    { style: { display: otherInfoExpandedInitially ? "block" : "none" } }
  );
  const s5 = createSelectField(
    DISCHARGE_FIELD_KEYS.TEN_TRUONG_KHOA,
    "Tên trưởng khoa*",
    staffHeadOptions,
    false
  );
  const s6 = createSelectField(
    DISCHARGE_FIELD_KEYS.THU_TRUONG_DON_VI,
    "Thủ trưởng đơn vị*",
    directorOptions,
    false
  );
  controls[DISCHARGE_FIELD_KEYS.TEN_TRUONG_KHOA] = s5.control;
  controls[DISCHARGE_FIELD_KEYS.THU_TRUONG_DON_VI] = s6.control;
  otherContent.appendChild(s5.fieldWrap);
  otherContent.appendChild(s6.fieldWrap);

  const collapseHeader = el("div", "ant-collapse-header", {
    "aria-expanded": otherInfoExpandedInitially ? "true" : "false",
    text: "Thông tin khác",
  });
  const collapseItem = el(
    "div",
    otherInfoExpandedInitially ? "ant-collapse-item ant-collapse-item-active" : "ant-collapse-item",
    {},
    [collapseHeader, otherContent]
  );
  collapseHeader.addEventListener("click", () => {
    const expanded = collapseHeader.getAttribute("aria-expanded") === "true";
    const next = !expanded;
    collapseHeader.setAttribute("aria-expanded", next ? "true" : "false");
    otherContent.style.display = next ? "block" : "none";
    otherContent.className = next
      ? "ant-collapse-content ant-collapse-content-active"
      : "ant-collapse-content ant-collapse-content-inactive";
  });
  mainBody.appendChild(collapseItem);

  const saveBtn = el("button", "ant-btn ant-btn-primary", { text: "Lưu" });
  saveBtn.addEventListener("click", () => {
    reactState.saveClicks += 1;
  });

  const modalWrap = el("div", "ant-modal-wrap sc-discharge-wrap", { style: { display: "block" } }, [
    el("div", "ant-modal", { style: { width: "85%" } }, [
      el("div", "ant-modal-content", {}, [
        el("div", "ant-modal-header", {}, [
          el("div", "title", {}, [el("b", "", { text: "Thông tin ra viện" })]),
        ]),
        mainBody,
        el("div", "ant-modal-footer", {}, [saveBtn]),
      ]),
    ]),
  ]);

  modalWrap.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      modalWrap.style.display = "none";
    }
  });
  doc.body.appendChild(modalWrap);

  return {
    modalWrap,
    controls,
    reactState,
    hospitalInput,
    getHospitalInputEvents: () => hospitalInputEvents,
  };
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
    id: "ext-referral-e2e",
    lastError: null,
    sendMessage(message) {
      return new Promise((resolvePromise) => {
        const keepOpen = messageHandler(message, sender, (response) => {
          resolvePromise(response);
        });
        if (!keepOpen) {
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
  const code = readFileSync(absPath, "utf8");

  const importRegex = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?["'](\.[^"']+)["']/g;
  const entryDir = posix.dirname(normalized);
  let match;
  while ((match = importRegex.exec(code)) !== null) {
    const depRel = posix.normalize(posix.join(entryDir, match[1]));
    collectStaticEsModuleGraph(depRel, visited);
  }
  return visited;
}

describe("Referral Phase 04: Real-Fixture E2E Verification, Hardening & Manifest Audit", () => {
  it("1. End-to-end Discharge 'chuyen_tuyen' DOM autofill + selectable Patient Address copy in Floating Widget and Popup", async () => {
    const noiTruCapture = extractCurlResponseJson(NOI_TRU_582732_PATH);
    const preSignPhieuIn = extractCurlResponseJson(PRE_SIGN_PHIEU_IN_PATH);
    const preChuyenVienList = extractCurlResponseJson(PRE_CHUYEN_VIEN_LIST_PATH);
    const expectedAddress = noiTruCapture.data.diaChi;

    const storages = createTrackedStoragePair();
    await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${SYNTHETIC_CLINICIAN_JWT}` }],
      storages.session
    );

    const expectedDiagnosis = "Xẹp đốt sống T11, T7, T8/ loãng xương";
    const expectedProcedure = "Tạo hình thân đốt sống bằng bơm cement sinh học qua cuống";
    const realXml582732 = `<?xml version="1.0" encoding="UTF-8"?>
<root>
  <duLieuKy>${JSON.stringify({
    chanDoan: expectedDiagnosis,
    tenDichVu: `[VD2.T]${expectedProcedure}`,
  })}</duLieuKy>
</root>`;

    const handler = createMessageHandler({
      storage: storages.session,
      settingsStorage: storages.local,
      runtimeId: "ext-referral-e2e",
      nowMs: CAPTURE_NOW_MS,
      fetchImpl: async (url) => {
        if (url.includes("/nb-dot-dieu-tri/phieu-in/582732")) {
          return new Response(JSON.stringify(preSignPhieuIn), { status: 200 });
        }
        if (url.includes("/api/his/v1/files/")) {
          return new Response(realXml582732, { status: 200 });
        }
        if (url.includes("/nb-dot-dieu-tri/noi-tru/582732")) {
          return new Response(JSON.stringify(noiTruCapture), { status: 200 });
        }
        if (url.includes("/nb-chuyen-vien?nbDotDieuTriId=582732")) {
          return new Response(JSON.stringify(preChuyenVienList), { status: 200 });
        }
        if (url.includes(`/dm-nhan-vien/tong-hop?${STAFF_DIRECTORY_QUERY}`)) {
          return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    const sim = createHisDomSimulator(
      `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`
    );

    // Mount realistic HIS patient header banner with address + hidden/script decoys
    sim.doc.body.appendChild(
      sim.el("div", "decoy-hidden", {
        style: { display: "none" },
        text: "- Địa chỉ: Địa chỉ ẩn không được đọc",
      })
    );
    sim.doc.body.appendChild(
      sim.el("script", "", { text: "var a = '- Địa chỉ: Script không được đọc';" })
    );
    sim.doc.body.appendChild(
      sim.el("div", "his-patient-banner", {}, [
        sim.el("span", "", { text: "Bệnh nhân mẫu - Nữ - 64 tuổi" }),
        sim.el("span", "", { text: ` - Địa chỉ: ${expectedAddress}` }),
        sim.el("span", "", { text: " - Khoa: PTCS" }),
      ])
    );

    const { reactState, hospitalInput, getHospitalInputEvents } = buildHisDischargeModalDom(sim, {
      otherInfoExpandedInitially: false,
      initialHospitalValue: "",
    });

    let contentOnMessageListener = null;
    const baseContentRuntime = createRuntimeBridge(handler, { origin: HIS_WEB_ORIGIN });
    const contentRuntime = {
      id: "ext-referral-e2e",
      sendMessage: baseContentRuntime.sendMessage,
      onMessage: {
        addListener(fn) {
          contentOnMessageListener = fn;
        },
        removeListener() {},
      },
    };

    const cleanup = initContentApp({
      doc: sim.doc,
      win: sim.win,
      nav: {},
      runtime: contentRuntime,
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
      autofillDeps: { sleep: async () => {}, timeoutMs: 250, pollIntervalMs: 1 },
    });
    await flushMicrotasks();

    // 1A. Floating Widget: DOM address hydration, user-select: text, HTTP execCommand copy
    const host = sim.doc.getElementById("his-surgery-helper-root");
    const styleEl = host.shadowRoot.children.find((node) => node.tagName === "STYLE");
    assert.match(styleEl.textContent, /\.patient-address-value\s*\{[^}]*user-select:\s*text/);
    assert.match(styleEl.textContent, /\.patient-address-value\s*\{[^}]*-webkit-user-select:\s*text/);

    const widgetAddrValue = host.shadowRoot.querySelectorByClass("patient-address-value");
    const widgetAddrCopyBtn = host.shadowRoot.querySelectorByClass("address-copy-btn");
    assert.equal(widgetAddrValue.textContent, expectedAddress);
    assert.equal(widgetAddrCopyBtn.disabled, false);

    widgetAddrCopyBtn.click();
    await flushMicrotasks();
    assert.equal(sim.execCalls.length, 1);
    assert.equal(sim.execCalls[0].value, expectedAddress);
    assert.equal(widgetAddrCopyBtn.textContent, "Đã copy");

    // 1B. Floating Widget: fetch surgery -> switch [Chuyển tuyến] -> autofill 13 fields
    host.shadowRoot.querySelectorByClass("fab-btn").click();
    await flushMicrotasks();
    await flushMicrotasks();

    const chuyenTuyenBtn = host.shadowRoot.querySelector(
      'button[data-mode="chuyen_tuyen"]'
    );
    assert.ok(chuyenTuyenBtn);
    chuyenTuyenBtn.click();
    host.shadowRoot.querySelectorByClass("autofill-btn").click();
    await flushMicrotasks();
    await flushMicrotasks();

    assert.equal(
      reactState.selects[DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN],
      REFERRAL_DISCHARGE_STATUS_TEXT
    );
    assert.equal(reactState.textareas[DISCHARGE_FIELD_KEYS.LOI_DAN_BAC_SI], REFERRAL_ADVICE_TEXT);
    assert.equal(
      reactState.contentEditables[DISCHARGE_FIELD_KEYS.HUONG_DIEU_TRI].html,
      wrapBoldHtml(REFERRAL_ADVICE_TEXT)
    );
    assert.equal(
      reactState.contentEditables[DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY].html,
      wrapBoldHtml(buildClinicalCourseText(expectedDiagnosis, TEMPLATE_CASES.LUNG))
    );
    assert.deepEqual(reactState.selects[DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM], [FOLLOWUP_ROOM_TEXT]);
    assert.equal(reactState.selects[DISCHARGE_FIELD_KEYS.LOAI_HEN_KHAM], FOLLOWUP_TYPE_TEXT);
    assert.equal(reactState.selects[DISCHARGE_FIELD_KEYS.KET_QUA_DIEU_TRI], TREATMENT_RESULT_TEXT);
    assert.equal(reactState.selects[DISCHARGE_FIELD_KEYS.TEN_TRUONG_KHOA], `${DEFAULT_DOCTOR.code} - ${DEFAULT_DOCTOR.name}`);
    assert.equal(reactState.selects[DISCHARGE_FIELD_KEYS.THU_TRUONG_DON_VI], `${DEFAULT_DOCTOR.code} - ${DEFAULT_DOCTOR.name}`);
    assert.equal(hospitalInput.value, "");
    assert.equal(getHospitalInputEvents(), 0);
    assert.equal(reactState.saveClicks, 0);

    // 1C. Popup: hydrate address + copy, switch [Chuyển tuyến] + [Cổ], handle conflict modal
    // Simulate clinician already selecting Viện chuyển đến manually before re-filling
    hospitalInput.value = "Bệnh viện Đa khoa khu vực Phú Thọ";
    const popupSim = createPopupDomFromHtml();
    const popupRuntime = createRuntimeBridge(handler, { id: "ext-referral-e2e" });

    await initPopupApp({
      doc: popupSim.doc,
      win: popupSim.win,
      nav: {},
      runtime: popupRuntime,
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 101, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
        },
        sendMessage(tabId, msg) {
          assert.equal(tabId, 101);
          return new Promise((resolvePromise) => {
            contentOnMessageListener(msg, { id: "ext-referral-e2e" }, resolvePromise);
          });
        },
      },
    });

    assert.equal(popupSim.doc.getElementById("patient-address-value").textContent, expectedAddress);
    assert.equal(popupSim.doc.getElementById("copy-address-btn").disabled, false);
    popupSim.doc.getElementById("copy-address-btn").click();
    await flushMicrotasks();
    assert.equal(popupSim.execCalls[0].value, expectedAddress);

    popupSim.doc.getElementById("mode-chuyentuyen-btn").click();
    popupSim.doc.getElementById("case-co-btn").click();
    popupSim.doc.getElementById("autofill-btn").click();
    await flushMicrotasks();
    await flushMicrotasks();

    assert.ok(
      popupSim.doc.getElementById("autofill-status").textContent.includes("Phát hiện")
    );
    const conflictHost = sim.doc.getElementById("his-discharge-conflict-root");
    assert.ok(conflictHost);
    conflictHost.shadowRoot
      .querySelector(`button[data-choice="${CONFLICT_CHOICES.OVERWRITE_ALL}"]`)
      .click();
    await flushMicrotasks();
    await flushMicrotasks();

    assert.equal(
      reactState.contentEditables[DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY].html,
      wrapBoldHtml(buildClinicalCourseText(expectedDiagnosis, TEMPLATE_CASES.CO))
    );
    assert.equal(
      reactState.selects[DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN],
      REFERRAL_DISCHARGE_STATUS_TEXT
    );
    assert.equal(hospitalInput.value, "Bệnh viện Đa khoa khu vực Phú Thọ");
    assert.equal(getHospitalInputEvents(), 0);
    assert.equal(reactState.saveClicks, 0);

    cleanup();

    // 1D. Fallback shortened label "Chuyển tuyến" when HIS omits full long label
    const fallbackSim = createHisDomSimulator(
      `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`
    );
    const fallbackDom = buildHisDischargeModalDom(fallbackSim, {
      dischargeStatusOptions: ["Ra viện", "Chuyển tuyến", "Xin về"],
    });
    let fallbackListener = null;
    const fallbackCleanup = initContentApp({
      doc: fallbackSim.doc,
      win: fallbackSim.win,
      nav: {},
      runtime: {
        id: "ext-referral-e2e",
        sendMessage: baseContentRuntime.sendMessage,
        onMessage: {
          addListener(fn) {
            fallbackListener = fn;
          },
          removeListener() {},
        },
      },
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
      autofillDeps: { sleep: async () => {}, timeoutMs: 250, pollIntervalMs: 1 },
    });
    await flushMicrotasks();

    const fallbackRes = await new Promise((resolvePromise) => {
      fallbackListener(
        {
          type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
          nbDotDieuTriId: "582732",
          dischargeMode: DISCHARGE_MODES.CHUYEN_TUYEN,
          templateCase: TEMPLATE_CASES.LUNG,
          surgeryData: { chanDoan: expectedDiagnosis, tenDichVu: expectedProcedure },
        },
        { id: "ext-referral-e2e" },
        resolvePromise
      );
    });
    await flushMicrotasks();
    assert.equal(fallbackRes.ok, true);
    assert.equal(
      fallbackDom.reactState.selects[DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN],
      "Chuyển tuyến"
    );
    fallbackCleanup();
  });

  it("2. Real-fixture E2E (582732 Flows/Chuyen-tuyen/ + Flows/Gan-ky-Chuyen-tuyen-2/): Widget & Popup 1-click referral creation + KCV 2202 signing parity", async () => {
    const noiTruCapture = extractCurlResponseJson(NOI_TRU_582732_PATH);
    const tongKetCapture = extractCurlResponseJson(TONG_KET_582732_PATH);
    const preChuyenVienList = extractCurlResponseJson(PRE_CHUYEN_VIEN_LIST_PATH);
    const expectedPostReferralReq = extractCurlRequestJson(POST_CHUYEN_VIEN_PATH);
    const postReferralResp = extractCurlResponseJson(POST_CHUYEN_VIEN_PATH);
    const preSignPhieuIn = extractCurlResponseJson(PRE_SIGN_PHIEU_IN_PATH);
    const kcvCatalog = extractCurlResponseJson(KCV_CATALOG_PATH);
    const printChuyenVienResp = extractCurlResponseJson(PRINT_CHUYEN_VIEN_47055_PATH);
    const expectedTrinhKyReq = extractCurlRequestJson(POST_TRINH_KY_PATH);
    const postTrinhKyResp = extractCurlResponseJson(POST_TRINH_KY_PATH);
    const postSignPhieuIn = extractCurlResponseJson(POST_SIGN_PHIEU_IN_PATH);

    const realXml582732 = `<?xml version="1.0" encoding="UTF-8"?>
<root>
  <duLieuKy>${JSON.stringify({
    chanDoan: "Xẹp đốt sống T11, T7, T8/ loãng xương",
    tenDichVu: "[VD2.T]Tạo hình thân đốt sống bằng bơm cement sinh học qua cuống",
  })}</duLieuKy>
</root>`;

    // Strip pre-existing P054 entry for pre-create phieu-in state
    const preCreatePhieuIn = {
      ...preSignPhieuIn,
      data: preSignPhieuIn.data.filter((item) => item.ma !== "P054" && item.maBaoCao !== "EMR_BA072"),
    };

    // Part A: Floating Widget 1-click .fab-referral-btn E2E
    {
      const storages = createTrackedStoragePair();
      const captured = await captureBearerFromHeaders(
        [{ name: "Authorization", value: `Bearer ${SYNTHETIC_CLINICIAN_JWT}` }],
        storages.session
      );
      assert.equal(captured, true);

      const networkLog = [];
      let signedOnServer = false;

      const handler = createMessageHandler({
        storage: storages.session,
        settingsStorage: storages.local,
        runtimeId: "ext-referral-e2e",
        nowMs: CAPTURE_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          networkLog.push({
            method,
            url,
            headers: options.headers ?? {},
            body: options.body ? JSON.parse(options.body) : null,
          });

          if (url === `${HIS_API_ORIGIN}/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=${REFERRAL_SIGN_PERMISSION_ID}`) {
            return new Response(JSON.stringify(kcvCatalog), { status: 200 });
          }
          if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/noi-tru/582732`) {
            return new Response(JSON.stringify(noiTruCapture), { status: 200 });
          }
          if (method === "GET" && url === `${HIS_API_ORIGIN}/api/his/v1/nb-chuyen-vien?nbDotDieuTriId=582732`) {
            return new Response(JSON.stringify(preChuyenVienList), { status: 200 });
          }
          if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/582732?${PHIEU_IN_QUERY}`) {
            return new Response(
              JSON.stringify(signedOnServer ? postSignPhieuIn : preCreatePhieuIn),
              { status: 200 }
            );
          }
          if (url.includes("/api/his/v1/files/")) {
            return new Response(realXml582732, { status: 200 });
          }
          if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/tong-ket-ra-vien/582732`) {
            return new Response(JSON.stringify(tongKetCapture), { status: 200 });
          }
          if (method === "POST" && url === `${HIS_API_ORIGIN}/api/his/v1/nb-chuyen-vien`) {
            return new Response(JSON.stringify(postReferralResp), { status: 200 });
          }
          if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-chuyen-vien/phieu-chuyen-vien/47055`) {
            return new Response(JSON.stringify(printChuyenVienResp), { status: 200 });
          }
          if (method === "POST" && url === `${HIS_API_ORIGIN}/api/his/v1/nv-lich-su-ky/trinh-ky`) {
            signedOnServer = true;
            return new Response(JSON.stringify(postTrinhKyResp), { status: 200 });
          }
          return new Response("Not Found", { status: 404 });
        },
      });

      const sim = createHisDomSimulator(
        `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`
      );
      const cleanup = initContentApp({
        doc: sim.doc,
        win: sim.win,
        nav: {},
        runtime: createRuntimeBridge(handler, { origin: HIS_WEB_ORIGIN }),
        storage: storages.local,
        storageOnChanged: storages.storageOnChanged,
      });
      await flushMicrotasks();

      // Zero background network calls on mount
      assert.equal(networkLog.length, 0);

      const host = sim.doc.getElementById("his-surgery-helper-root");
      const fabReferralBtn = host.shadowRoot.querySelectorByClass("fab-referral-btn");
      const referralBadge = host.shadowRoot.querySelectorByClass("referral-badge");
      const referralInfo = host.shadowRoot.querySelectorByClass("referral-info");
      const referralActionBtn = host.shadowRoot.querySelectorByClass("referral-action-btn");
      const referralStatusSlot = host.shadowRoot.querySelectorByClass("referral-status-slot");
      const addrValueEl = host.shadowRoot.querySelectorByClass("patient-address-value");

      fabReferralBtn.click();
      confirmSign(fabReferralBtn);
      await flushMicrotasks();
      await flushMicrotasks();
      await flushMicrotasks();

      const postCreateReq = networkLog.find(
        (r) => r.method === "POST" && r.url.endsWith("/api/his/v1/nb-chuyen-vien")
      );
      const postTrinhKyReq = networkLog.find(
        (r) => r.method === "POST" && r.url.endsWith("/api/his/v1/nv-lich-su-ky/trinh-ky")
      );
      assert.ok(postCreateReq);
      assert.ok(postTrinhKyReq);

      // Structural parity against captured POST /nb-chuyen-vien (with intentional clean overrides)
      assert.equal(
        postCreateReq.headers.uri,
        `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`
      );
      assert.deepEqual(Object.keys(postCreateReq.body).sort(), Object.keys(expectedPostReferralReq).sort());
      for (const omittedKey of [
        "ketQuaXnCls",
        "phuongPhapDaSuDung",
        "kyThuatSuDung",
        "phauThuat",
        "nguoiUyQuyenId",
      ]) {
        assert.equal(omittedKey in postCreateReq.body, false, `Must omit ${omittedKey}`);
      }
      for (const [key, expectedVal] of Object.entries(expectedPostReferralReq)) {
        if (key === "tinhTrangChuyenVien") {
          assert.equal(postCreateReq.body[key], REFERRAL_DEFAULTS.tinhTrangChuyenVien);
        } else if (key === "dauHieuLamSang") {
          assert.equal(
            postCreateReq.body[key],
            wrapBoldHtml(
              buildClinicalCourseText("Xẹp đốt sống T11, T7, T8/ loãng xương", TEMPLATE_CASES.LUNG)
            )
          );
        } else if (key === "huongDieuTri") {
          assert.equal(postCreateReq.body[key], wrapBoldHtml(REFERRAL_ADVICE_TEXT));
        } else {
          assert.deepStrictEqual(postCreateReq.body[key], expectedVal, `Mismatch on key ${key}`);
        }
      }
      assert.equal(postCreateReq.body.dieuTriTai1Id, REFERRAL_DEFAULT_HOSPITAL_ID);

      // Exact 1:1 parity on POST /nv-lich-su-ky/trinh-ky
      assert.deepEqual(postTrinhKyReq.body, expectedTrinhKyReq);
      assert.deepEqual(postTrinhKyReq.body, {
        baoCaoDaInId: 29365502,
        trinhKyVaiTroId: null,
        nguoiKyId: 4584,
      });

      // Verify UI hydrated address, 47055 / 25733/2026/GCT, and Vũ Văn Cường
      assert.equal(addrValueEl.textContent, noiTruCapture.data.diaChi);
      assert.equal(referralBadge.textContent, "Đã gán ký");
      assert.equal(referralBadge.className, "referral-badge badge-ok");
      assert.ok(referralInfo.textContent.includes("25733/2026/GCT"));
      assert.ok(referralInfo.textContent.includes("Bệnh viện Đa khoa khu vực Phú Thọ"));
      assert.ok(referralInfo.textContent.includes("Vũ Văn Cường"));
      assert.equal(fabReferralBtn.disabled, true);
      assert.equal(referralActionBtn.disabled, true);
      assert.ok(referralStatusSlot.textContent.includes("25733/2026/GCT"));

      cleanup();
    }

    // Part B: Toolbar Popup 1-click #referral-sign-btn E2E
    {
      const storages = createTrackedStoragePair();
      await captureBearerFromHeaders(
        [{ name: "Authorization", value: `Bearer ${SYNTHETIC_CLINICIAN_JWT}` }],
        storages.session
      );

      let signedOnServer = false;
      const calls = [];
      const handler = createMessageHandler({
        storage: storages.session,
        settingsStorage: storages.local,
        runtimeId: "ext-referral-e2e",
        nowMs: CAPTURE_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          calls.push(`${method} ${new URL(url).pathname}`);

          if (url.includes("/dm-nhan-vien/tong-hop")) {
            return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
          }
          if (url.includes("/dm-nhan-vien-quyen-ky/nhan-vien")) {
            return new Response(JSON.stringify(kcvCatalog), { status: 200 });
          }
          if (url.includes("/nb-dot-dieu-tri/noi-tru/582732")) {
            return new Response(JSON.stringify(noiTruCapture), { status: 200 });
          }
          if (method === "GET" && url.includes("/nb-chuyen-vien?nbDotDieuTriId=582732")) {
            return new Response(JSON.stringify(preChuyenVienList), { status: 200 });
          }
          if (url.includes("/nb-dot-dieu-tri/phieu-in/582732")) {
            return new Response(
              JSON.stringify(signedOnServer ? postSignPhieuIn : preCreatePhieuIn),
              { status: 200 }
            );
          }
          if (url.includes("/api/his/v1/files/")) {
            return new Response(realXml582732, { status: 200 });
          }
          if (url.includes("/nb-dot-dieu-tri/tong-ket-ra-vien/582732")) {
            return new Response(JSON.stringify(tongKetCapture), { status: 200 });
          }
          if (method === "POST" && url.endsWith("/nb-chuyen-vien")) {
            return new Response(JSON.stringify(postReferralResp), { status: 200 });
          }
          if (url.includes("/nb-chuyen-vien/phieu-chuyen-vien/47055")) {
            return new Response(JSON.stringify(printChuyenVienResp), { status: 200 });
          }
          if (method === "POST" && url.endsWith("/nv-lich-su-ky/trinh-ky")) {
            signedOnServer = true;
            return new Response(JSON.stringify(postTrinhKyResp), { status: 200 });
          }
          return new Response("Not Found", { status: 404 });
        },
      });

      const popupSim = createPopupDomFromHtml();
      await initPopupApp({
        doc: popupSim.doc,
        win: popupSim.win,
        nav: {},
        runtime: createRuntimeBridge(handler, { id: "ext-referral-e2e" }),
        storage: storages.local,
        storageOnChanged: storages.storageOnChanged,
        tabs: {
          async query() {
            return [{ id: 102, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
          },
        },
      });

      assert.equal(popupSim.doc.getElementById("patient-address-value").textContent, noiTruCapture.data.diaChi);
      assert.equal(popupSim.doc.getElementById("referral-badge").textContent, "Chưa tạo");
      assert.equal(popupSim.doc.getElementById("referral-sign-btn").disabled, false);

      popupSim.doc.getElementById("referral-sign-btn").click();
      confirmSign(popupSim.doc.getElementById("referral-sign-btn"));
      await flushMicrotasks();
      await flushMicrotasks();
      await flushMicrotasks();

      assert.equal(popupSim.doc.getElementById("referral-badge").textContent, "Đã gán ký");
      assert.equal(popupSim.doc.getElementById("referral-sign-btn").disabled, true);
      assert.ok(popupSim.doc.getElementById("referral-info").textContent.includes("25733/2026/GCT"));
      assert.ok(popupSim.doc.getElementById("referral-info").textContent.includes("Vũ Văn Cường"));
      assert.equal(calls.filter((c) => c === "POST /api/his/v1/nb-chuyen-vien").length, 1);
      assert.equal(calls.filter((c) => c === "POST /api/his/v1/nv-lich-su-ky/trinh-ky").length, 1);
    }
  });

  it("3. Hardening scenarios: idempotency (unsigned vs signed), fallback +07:00 clock, missing hospital/diagnosis/KCV guards, concurrency lock, expired JWT, and SPA abort", async () => {
    const noiTruCapture = extractCurlResponseJson(NOI_TRU_582732_PATH);
    const tongKetCapture = extractCurlResponseJson(TONG_KET_582732_PATH);
    const postReferralResp = extractCurlResponseJson(POST_CHUYEN_VIEN_PATH);
    const preSignPhieuIn = extractCurlResponseJson(PRE_SIGN_PHIEU_IN_PATH);
    const kcvCatalog = extractCurlResponseJson(KCV_CATALOG_PATH);
    const printChuyenVienResp = extractCurlResponseJson(PRINT_CHUYEN_VIEN_47055_PATH);
    const postTrinhKyResp = extractCurlResponseJson(POST_TRINH_KY_PATH);
    const postSignPhieuIn = extractCurlResponseJson(POST_SIGN_PHIEU_IN_PATH);

    const existingSlipList = { code: 0, data: [postReferralResp.data] };

    // 3A. Existing Unsigned Slip (47055): skips POST /nb-chuyen-vien and signs 47055
    {
      const storages = createTrackedStoragePair(
        {},
        { [STORAGE_KEYS.BEARER_TOKEN]: SYNTHETIC_CLINICIAN_JWT }
      );
      const calls = [];
      let signed = false;
      const handler = createMessageHandler({
        storage: storages.session,
        settingsStorage: storages.local,
        runtimeId: "ext-referral-e2e",
        nowMs: CAPTURE_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          calls.push(`${method} ${new URL(url).pathname}`);
          if (url.includes("/dm-nhan-vien-quyen-ky/nhan-vien")) {
            return new Response(JSON.stringify(kcvCatalog), { status: 200 });
          }
          if (url.includes("/nb-dot-dieu-tri/noi-tru/582732")) {
            return new Response(JSON.stringify(noiTruCapture), { status: 200 });
          }
          if (method === "GET" && url.includes("/nb-chuyen-vien?nbDotDieuTriId=582732")) {
            return new Response(JSON.stringify(existingSlipList), { status: 200 });
          }
          if (url.includes("/nb-dot-dieu-tri/phieu-in/582732")) {
            return new Response(JSON.stringify(signed ? postSignPhieuIn : preSignPhieuIn), { status: 200 });
          }
          if (url.includes("/nb-chuyen-vien/phieu-chuyen-vien/47055")) {
            return new Response(JSON.stringify(printChuyenVienResp), { status: 200 });
          }
          if (method === "POST" && url.endsWith("/nv-lich-su-ky/trinh-ky")) {
            signed = true;
            return new Response(JSON.stringify(postTrinhKyResp), { status: 200 });
          }
          return new Response("Not Found", { status: 404 });
        },
      });

      const bridge = createRuntimeBridge(handler, { origin: HIS_WEB_ORIGIN });
      const res = await bridge.sendMessage({
        type: MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL,
        nbDotDieuTriId: "582732",
      });
      assert.equal(res.ok, true);
      assert.equal(res.status, "signed_existing");
      assert.equal(res.data.chuyenVienId, 47055);
      assert.equal(res.data.soPhieu, "25733/2026/GCT");
      assert.equal(res.data.lichSuKyId, 3236151);
      assert.equal(calls.some((c) => c === "POST /api/his/v1/nb-chuyen-vien"), false);
      assert.equal(calls.some((c) => c.includes("/tong-ket-ra-vien/")), false);
      assert.equal(calls.filter((c) => c === "POST /api/his/v1/nv-lich-su-ky/trinh-ky").length, 1);
    }

    // 3B. Existing Already-Signed Slip (001442 fixture): zero POST /nb-chuyen-vien, zero phieu-chuyen-vien, zero trinh-ky
    {
      const storages = createTrackedStoragePair(
        {},
        { [STORAGE_KEYS.BEARER_TOKEN]: SYNTHETIC_CLINICIAN_JWT }
      );
      const calls = [];
      const handler = createMessageHandler({
        storage: storages.session,
        settingsStorage: storages.local,
        runtimeId: "ext-referral-e2e",
        nowMs: CAPTURE_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          calls.push(`${method} ${new URL(url).pathname}`);
          if (url.includes("/dm-nhan-vien/tong-hop")) {
            return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
          }
          if (url.includes("/dm-nhan-vien-quyen-ky/nhan-vien")) {
            return new Response(JSON.stringify(kcvCatalog), { status: 200 });
          }
          if (url.includes("/nb-dot-dieu-tri/noi-tru/582732")) {
            return new Response(JSON.stringify(noiTruCapture), { status: 200 });
          }
          if (method === "GET" && url.includes("/nb-chuyen-vien?nbDotDieuTriId=582732")) {
            return new Response(JSON.stringify(existingSlipList), { status: 200 });
          }
          if (url.includes("/nb-dot-dieu-tri/phieu-in/582732")) {
            return new Response(JSON.stringify(postSignPhieuIn), { status: 200 });
          }
          return new Response("Not Found", { status: 404 });
        },
      });

      const popupSim = createPopupDomFromHtml();
      const runtime = createRuntimeBridge(handler, { id: "ext-referral-e2e" });
      await initPopupApp({
        doc: popupSim.doc,
        win: popupSim.win,
        nav: {},
        runtime,
        storage: storages.local,
        storageOnChanged: storages.storageOnChanged,
        tabs: {
          async query() {
            return [{ id: 103, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
          },
        },
      });

      assert.equal(popupSim.doc.getElementById("referral-badge").textContent, "Đã gán ký");
      assert.equal(popupSim.doc.getElementById("referral-sign-btn").disabled, true);
      assert.ok(popupSim.doc.getElementById("referral-info").textContent.includes("25733/2026/GCT"));
      assert.ok(popupSim.doc.getElementById("referral-info").textContent.includes("Vũ Văn Cường"));

      const repeatRes = await runtime.sendMessage({
        type: MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL,
        nbDotDieuTriId: "582732",
      });
      assert.equal(repeatRes.ok, true);
      assert.equal(repeatRes.status, "already_signed");
      assert.equal(repeatRes.data.soPhieu, "25733/2026/GCT");
      assert.equal(repeatRes.data.signerName, "Vũ Văn Cường");
      assert.equal(calls.some((c) => c.startsWith("POST ")), false);
      assert.equal(calls.some((c) => c.includes("/phieu-chuyen-vien/")), false);
    }

    // 3C. Fallback Current Time (+07:00) when tong-ket-ra-vien lacks thoiGianRaVien
    {
      const fallbackNowMs = Date.UTC(2026, 10, 26, 17, 15, 30); // 2026-11-27 00:15:30 +07:00
      const fallbackExpSec = Math.floor(fallbackNowMs / 1000) + 3600;
      const jwtForClockTest = createSyntheticJwt({
        nhanVienId: 11152,
        user_name: "BM090",
        full_name: "Lê Văn Bình",
        exp: fallbackExpSec,
      });
      const storages = createTrackedStoragePair(
        {},
        { [STORAGE_KEYS.BEARER_TOKEN]: jwtForClockTest }
      );
      const tongKetWithoutTime = {
        ...tongKetCapture,
        data: { ...tongKetCapture.data, thoiGianRaVien: null },
      };
      const noiTruWithoutDischarge = {
        ...noiTruCapture,
        data: { ...noiTruCapture.data, thoiGianRaVien: null },
      };
      let capturedCreateBody = null;

      const handler = createMessageHandler({
        storage: storages.session,
        settingsStorage: storages.local,
        runtimeId: "ext-referral-e2e",
        nowMs: fallbackNowMs,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          if (url.includes("/dm-nhan-vien-quyen-ky/nhan-vien")) {
            return new Response(JSON.stringify(kcvCatalog), { status: 200 });
          }
          if (url.includes("/nb-dot-dieu-tri/noi-tru/582732")) {
            return new Response(JSON.stringify(noiTruWithoutDischarge), { status: 200 });
          }
          if (method === "GET" && url.includes("/nb-chuyen-vien?nbDotDieuTriId=582732")) {
            return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
          }
          if (url.includes("/nb-dot-dieu-tri/phieu-in/582732")) {
            return new Response(JSON.stringify(preSignPhieuIn), { status: 200 });
          }
          if (url.includes("/api/his/v1/files/")) {
            return new Response(
              '<root><duLieuKy>{"chanDoan":"Xẹp đốt sống T11, T7, T8/ loãng xương","tenDichVu":"PT"}</duLieuKy></root>',
              { status: 200 }
            );
          }
          if (url.includes("/nb-dot-dieu-tri/tong-ket-ra-vien/582732")) {
            return new Response(JSON.stringify(tongKetWithoutTime), { status: 200 });
          }
          if (method === "POST" && url.endsWith("/nb-chuyen-vien")) {
            capturedCreateBody = JSON.parse(options.body);
            return new Response(JSON.stringify(postReferralResp), { status: 200 });
          }
          if (url.includes("/nb-chuyen-vien/phieu-chuyen-vien/47055")) {
            return new Response(JSON.stringify(printChuyenVienResp), { status: 200 });
          }
          if (method === "POST" && url.endsWith("/nv-lich-su-ky/trinh-ky")) {
            return new Response(JSON.stringify(postTrinhKyResp), { status: 200 });
          }
          return new Response("Not Found", { status: 404 });
        },
      });

      const bridge = createRuntimeBridge(handler, { origin: HIS_WEB_ORIGIN });
      const res = await bridge.sendMessage({
        type: MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL,
        nbDotDieuTriId: "582732",
      });
      assert.equal(res.ok, true);
      assert.equal(capturedCreateBody.dieuTriDenNgay1, "2026-11-27");
      assert.equal(capturedCreateBody.thoiGianChuyenTuyen, "2026-11-27 00:15:30");
      assert.equal(capturedCreateBody.thoiGianRaVien, "2026-11-27T00:15:30+07:00");
    }

    // 3D. Missing Target Hospital / Missing P114 Diagnosis / Missing KCV Permission block before any mutation
    for (const guardCase of ["missing_hospital", "missing_diagnosis", "missing_kcv"]) {
      const storages = createTrackedStoragePair(
        guardCase === "missing_kcv"
          ? { [STORAGE_KEYS.DISCHARGE_SETTINGS]: { doctorCode: "BM090", doctorName: "Lê Văn Bình" } }
          : {},
        { [STORAGE_KEYS.BEARER_TOKEN]: SYNTHETIC_CLINICIAN_JWT }
      );
      let mutationCount = 0;

      const handler = createMessageHandler({
        storage: storages.session,
        settingsStorage: storages.local,
        runtimeId: "ext-referral-e2e",
        nowMs: CAPTURE_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          if (method === "POST") {
            mutationCount += 1;
            return new Response("Unexpected POST", { status: 500 });
          }
          if (url.includes("/dm-nhan-vien-quyen-ky/nhan-vien")) {
            return new Response(JSON.stringify(kcvCatalog), { status: 200 });
          }
          if (url.includes("/nb-dot-dieu-tri/noi-tru/582732")) {
            return new Response(JSON.stringify(noiTruCapture), { status: 200 });
          }
          if (url.includes("/nb-chuyen-vien?nbDotDieuTriId=582732")) {
            return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
          }
          if (url.includes("/nb-dot-dieu-tri/phieu-in/582732")) {
            return new Response(JSON.stringify(preSignPhieuIn), { status: 200 });
          }
          if (url.includes("/api/his/v1/files/")) {
            const payload =
              guardCase === "missing_diagnosis"
                ? { chanDoan: null, tenDichVu: "PT" }
                : { chanDoan: "Xẹp đốt sống T11, T7, T8/ loãng xương", tenDichVu: "PT" };
            return new Response(`<root><duLieuKy>${JSON.stringify(payload)}</duLieuKy></root>`, {
              status: 200,
            });
          }
          if (url.includes("/nb-dot-dieu-tri/tong-ket-ra-vien/582732")) {
            const tk = structuredClone(tongKetCapture);
            if (guardCase === "missing_hospital") {
              tk.data.vienChuyenDenId = null;
              tk.data.vienChuyenDen = null;
            }
            return new Response(JSON.stringify(tk), { status: 200 });
          }
          return new Response("Not Found", { status: 404 });
        },
      });

      const bridge = createRuntimeBridge(handler, { origin: HIS_WEB_ORIGIN });
      const res = await bridge.sendMessage({
        type: MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL,
        nbDotDieuTriId: "582732",
      });
      assert.equal(res.ok, false);
      assert.equal(mutationCount, 0);
      if (guardCase === "missing_hospital") {
        assert.equal(res.code, "MISSING_TARGET_HOSPITAL");
        assert.equal(res.patientAddress, noiTruCapture.data.diaChi);
      } else if (guardCase === "missing_diagnosis") {
        assert.equal(res.code, "MISSING_DIAGNOSIS");
      } else {
        assert.equal(res.code, "SIGNER_MISSING_KCV_PERMISSION");
      }
    }

    // 3E. Concurrent Popup + Floating Widget collision shares Service Worker lock -> 1 POST create & 1 POST trinh-ky
    {
      const storages = createTrackedStoragePair(
        {},
        { [STORAGE_KEYS.BEARER_TOKEN]: SYNTHETIC_CLINICIAN_JWT }
      );
      let postCreateCount = 0;
      let postTrinhKyCount = 0;
      let releaseTongKet;
      const tongKetGate = new Promise((resolvePromise) => {
        releaseTongKet = resolvePromise;
      });

      const handler = createMessageHandler({
        storage: storages.session,
        settingsStorage: storages.local,
        runtimeId: "ext-referral-e2e",
        nowMs: CAPTURE_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          if (url.includes("/dm-nhan-vien/tong-hop")) {
            return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
          }
          if (url.includes("/dm-nhan-vien-quyen-ky/nhan-vien")) {
            return new Response(JSON.stringify(kcvCatalog), { status: 200 });
          }
          if (url.includes("/nb-dot-dieu-tri/noi-tru/582732")) {
            return new Response(JSON.stringify(noiTruCapture), { status: 200 });
          }
          if (method === "GET" && url.includes("/nb-chuyen-vien?nbDotDieuTriId=582732")) {
            return new Response(
              JSON.stringify(postCreateCount > 0 ? existingSlipList : { code: 0, data: [] }),
              { status: 200 }
            );
          }
          if (url.includes("/nb-dot-dieu-tri/phieu-in/582732")) {
            return new Response(
              JSON.stringify(postTrinhKyCount > 0 ? postSignPhieuIn : preSignPhieuIn),
              { status: 200 }
            );
          }
          if (url.includes("/api/his/v1/files/")) {
            return new Response(
              '<root><duLieuKy>{"chanDoan":"Xẹp đốt sống T11, T7, T8/ loãng xương","tenDichVu":"PT"}</duLieuKy></root>',
              { status: 200 }
            );
          }
          if (url.includes("/nb-dot-dieu-tri/tong-ket-ra-vien/582732")) {
            await tongKetGate;
            return new Response(JSON.stringify(tongKetCapture), { status: 200 });
          }
          if (method === "POST" && url.endsWith("/nb-chuyen-vien")) {
            postCreateCount += 1;
            return new Response(JSON.stringify(postReferralResp), { status: 200 });
          }
          if (url.includes("/nb-chuyen-vien/phieu-chuyen-vien/47055")) {
            return new Response(JSON.stringify(printChuyenVienResp), { status: 200 });
          }
          if (method === "POST" && url.endsWith("/nv-lich-su-ky/trinh-ky")) {
            postTrinhKyCount += 1;
            return new Response(JSON.stringify(postTrinhKyResp), { status: 200 });
          }
          return new Response("Not Found", { status: 404 });
        },
      });

      const contentSim = createHisDomSimulator(
        `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`
      );
      const cleanup = initContentApp({
        doc: contentSim.doc,
        win: contentSim.win,
        nav: {},
        runtime: createRuntimeBridge(handler, { origin: HIS_WEB_ORIGIN }),
        storage: storages.local,
        storageOnChanged: storages.storageOnChanged,
      });

      const popupSim = createPopupDomFromHtml();
      await initPopupApp({
        doc: popupSim.doc,
        win: popupSim.win,
        nav: {},
        runtime: createRuntimeBridge(handler, { id: "ext-referral-e2e" }),
        storage: storages.local,
        storageOnChanged: storages.storageOnChanged,
        tabs: {
          async query() {
            return [{ id: 104, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
          },
        },
      });

      contentSim.doc
        .getElementById("his-surgery-helper-root")
        .shadowRoot.querySelectorByClass("fab-referral-btn")
        .click();
      popupSim.doc.getElementById("referral-sign-btn").click();
      confirmSign(popupSim.doc.getElementById("referral-sign-btn"));
      await flushMicrotasks();

      releaseTongKet();
      await flushMicrotasks();
      await flushMicrotasks();
      await flushMicrotasks();

      assert.equal(postCreateCount, 1);
      assert.equal(postTrinhKyCount, 1);
      assert.equal(
        contentSim.doc
          .getElementById("his-surgery-helper-root")
          .shadowRoot.querySelectorByClass("referral-badge").textContent,
        "Đã gán ký"
      );
      assert.equal(popupSim.doc.getElementById("referral-badge").textContent, "Đã gán ký");
      cleanup();
    }

    // 3F. Expired JWT eviction & SPA navigation abort
    {
      const expiredJwt = createSyntheticJwt({
        nhanVienId: 11152,
        user_name: "BM090",
        full_name: "Lê Văn Bình",
        exp: Math.floor(CAPTURE_NOW_MS / 1000) - 30,
      });
      const storages = createTrackedStoragePair(
        {},
        {
          [STORAGE_KEYS.BEARER_TOKEN]: expiredJwt,
          [STORAGE_KEYS.TOKEN_CAPTURED_AT]: CAPTURE_NOW_MS - 60000,
        }
      );
      const handler = createMessageHandler({
        storage: storages.session,
        settingsStorage: storages.local,
        runtimeId: "ext-referral-e2e",
        nowMs: CAPTURE_NOW_MS,
        fetchImpl: async () => {
          throw new Error("Network must not be called for expired JWT");
        },
      });

      const expiredSim = createHisDomSimulator(
        `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`
      );
      const cleanupExpired = initContentApp({
        doc: expiredSim.doc,
        win: expiredSim.win,
        nav: {},
        runtime: createRuntimeBridge(handler, { origin: HIS_WEB_ORIGIN }),
        storage: storages.local,
        storageOnChanged: storages.storageOnChanged,
      });

      const host = expiredSim.doc.getElementById("his-surgery-helper-root");
      host.shadowRoot.querySelectorByClass("fab-referral-btn").click();
      confirmSign(host.shadowRoot.querySelectorByClass("fab-referral-btn"));
      await flushMicrotasks();

      assert.equal(storages.sessionStore.has(STORAGE_KEYS.BEARER_TOKEN), false);
      assert.ok(
        host.shadowRoot.querySelectorByClass("referral-status-slot").textContent.includes("F5")
      );
      cleanupExpired();

      // SPA navigation mid-referral aborts UI update cleanly without leaking patient A onto patient B
      const spaStorages = createTrackedStoragePair(
        {},
        { [STORAGE_KEYS.BEARER_TOKEN]: SYNTHETIC_CLINICIAN_JWT }
      );
      let releaseSlowReferral;
      const slowReferralGate = new Promise((resolvePromise) => {
        releaseSlowReferral = resolvePromise;
      });
      const spaHandler = createMessageHandler({
        storage: spaStorages.session,
        settingsStorage: spaStorages.local,
        runtimeId: "ext-referral-e2e",
        nowMs: CAPTURE_NOW_MS,
        fetchImpl: async (url) => {
          if (url.includes("/dm-nhan-vien-quyen-ky/nhan-vien")) {
            await slowReferralGate;
            return new Response(JSON.stringify(kcvCatalog), { status: 200 });
          }
          if (url.includes("/nb-dot-dieu-tri/noi-tru/")) {
            return new Response(JSON.stringify(noiTruCapture), { status: 200 });
          }
          if (url.includes("/nb-chuyen-vien?")) {
            return new Response(JSON.stringify(existingSlipList), { status: 200 });
          }
          if (url.includes("/nb-dot-dieu-tri/phieu-in/")) {
            return new Response(JSON.stringify(postSignPhieuIn), { status: 200 });
          }
          return new Response("Not Found", { status: 404 });
        },
      });

      const spaSim = createHisDomSimulator(
        `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`
      );
      const spaCleanup = initContentApp({
        doc: spaSim.doc,
        win: spaSim.win,
        nav: {},
        runtime: createRuntimeBridge(spaHandler, { origin: HIS_WEB_ORIGIN }),
        storage: spaStorages.local,
        storageOnChanged: spaStorages.storageOnChanged,
      });

      const spaHost = spaSim.doc.getElementById("his-surgery-helper-root");
      const fabReferralBtn = spaHost.shadowRoot.querySelectorByClass("fab-referral-btn");
      const referralBadge = spaHost.shadowRoot.querySelectorByClass("referral-badge");
      const referralStatusSlot = spaHost.shadowRoot.querySelectorByClass("referral-status-slot");

      fabReferralBtn.click();
      confirmSign(fabReferralBtn);
      assert.equal(fabReferralBtn.disabled, true);

      // Navigate to patient 582733 mid-referral
      spaSim.win.location.href = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582733`;
      spaSim.win.navigation.dispatch("navigatesuccess");

      assert.equal(referralBadge.textContent, "Chưa kiểm tra");
      assert.equal(fabReferralBtn.disabled, false);

      releaseSlowReferral();
      await flushMicrotasks();
      await flushMicrotasks();

      assert.equal(referralBadge.textContent, "Chưa kiểm tra");
      assert.equal(referralStatusSlot.textContent, "");
      spaCleanup();
    }
  });

  it("4. Manifest V3, web_accessible_resources, and popup.html CSP audit", () => {
    const manifest = JSON.parse(readFileSync(resolve(EXTENSION_ROOT, "manifest.json"), "utf8"));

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
    ]);
    assert.equal(manifest.host_permissions.includes("<all_urls>"), false);

    // Strict CSP on popup.html
    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    assert.match(popupHtml, /<script\s+type="module"\s+src="popup\.js"><\/script>/);
    assert.doesNotMatch(popupHtml, /<script(?![^>]*src=)[^>]*>/i);
    assert.doesNotMatch(popupHtml, /\son[a-z]+\s*=/i);

    // Static ES module import graphs for content, background, and popup
    const contentGraph = collectStaticEsModuleGraph("src/content/content-main.js");
    const backgroundGraph = collectStaticEsModuleGraph("src/background/service-worker.js");
    const popupGraph = collectStaticEsModuleGraph("src/popup/popup.js");

    assert.equal(backgroundGraph.has("src/shared/referral-domain.js"), true);
    assert.equal(backgroundGraph.has("src/background/referral-service.js"), true);
    assert.equal(popupGraph.has("src/shared/discharge-domain.js"), true);

    const warEntry = manifest.web_accessible_resources?.[0];
    assert.ok(warEntry);
    assert.deepEqual(warEntry.matches, [`${HIS_WEB_ORIGIN}/*`]);
    const warMatchers = (warEntry.resources ?? []).map(globToRegex);

    const allContentAndShared = [
      ...readdirSync(resolve(EXTENSION_ROOT, "src/content"))
        .filter((f) => f.endsWith(".js"))
        .map((f) => `src/content/${f}`),
      ...readdirSync(resolve(EXTENSION_ROOT, "src/shared"))
        .filter((f) => f.endsWith(".js"))
        .map((f) => `src/shared/${f}`),
    ];

    assert.equal(allContentAndShared.includes("src/shared/referral-domain.js"), true);

    for (const modPath of new Set([...contentGraph, ...allContentAndShared])) {
      assert.equal(
        warMatchers.some((re) => re.test(modPath)),
        true,
        `Module ${modPath} is not covered by web_accessible_resources`
      );
    }
  });
});
