import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  FOUR_FORM_PHIEU_IN_QUERY,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PHIEU_IN_QUERY,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import {
  DISCHARGE_ADVICE_TEXT,
  FOLLOWUP_ROOM_TEXT,
  FOLLOWUP_TYPE_TEXT,
  PATIENT_CONDITION_TEXT,
  TREATMENT_RESULT_TEXT,
  buildClinicalCourseText,
  buildTodayDischargeDateTimeText,
} from "../src/shared/discharge-domain.js";
import { buildPatientAddressLookupPrompt } from "../src/shared/ui-helpers.js";
import {
  captureBearerFromHeaders,
  createMessageHandler,
} from "../src/background/his-api-service.js";
import { initContentApp } from "../src/content/content-main.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");
const FIXTURES_DIR = resolve(__dirname, "fixtures");
const KI4TO_DIR = resolve(FIXTURES_DIR, "ki-4-to-587722");
const V5_FIXTURES_DIR = resolve(FIXTURES_DIR, "v5-587722");

const flushMicrotasks = async (cycles = 10) => {
  for (let i = 0; i < cycles; i += 1) {
    await Promise.resolve();
  }
  await new Promise((r) => setTimeout(r, 15));
};

function readJsonFixture(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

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
  return `${header}.${payload}.synthetic-v51-e2e-sig`;
}

const VALID_NOW_MS = Date.UTC(2026, 11, 2, 15, 50, 10); // 2026-12-02 22:50:10+07:00
const VALID_EXP_SEC = Math.floor(VALID_NOW_MS / 1000) + 3600;

const LAN_USER_JWT = createSyntheticJwt({
  id: 5281,
  nhanVienId: 4586,
  user_name: "VD01263",
  full_name: "Bùi Hải Nam",
  exp: VALID_EXP_SEC,
});

const VDUH_USER_JWT = createSyntheticJwt({
  id: 5281,
  nhanVienId: 4586,
  user_name: "VD01263",
  full_name: "Bùi Hải Nam",
  exp: VALID_EXP_SEC,
});

function createMemoryStorageArea(areaName, listeners) {
  const store = new Map();
  return {
    _store: store,
    async get(keys) {
      if (keys == null) return Object.fromEntries(store.entries());
      const list = Array.isArray(keys)
        ? keys
        : typeof keys === "string"
          ? [keys]
          : Object.keys(keys);
      const out = {};
      for (const key of list) {
        if (store.has(key)) out[key] = store.get(key);
      }
      return out;
    },
    async set(items) {
      const changes = {};
      for (const [key, value] of Object.entries(items ?? {})) {
        const oldValue = store.has(key) ? store.get(key) : undefined;
        store.set(key, value);
        changes[key] = { oldValue, newValue: value };
      }
      if (Object.keys(changes).length > 0) {
        for (const fn of listeners) fn(changes, areaName);
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      const changes = {};
      for (const key of list) {
        if (store.has(key)) {
          changes[key] = { oldValue: store.get(key), newValue: undefined };
          store.delete(key);
        }
      }
      if (Object.keys(changes).length > 0) {
        for (const fn of listeners) fn(changes, areaName);
      }
    },
    async clear() {
      const changes = {};
      for (const [key, oldValue] of store.entries()) {
        changes[key] = { oldValue, newValue: undefined };
      }
      store.clear();
      if (Object.keys(changes).length > 0) {
        for (const fn of listeners) fn(changes, areaName);
      }
    },
  };
}

function createTrackedStoragePair(initialLocal = {}, initialSession = {}) {
  const listeners = new Set();
  const local = createMemoryStorageArea("local", listeners);
  const session = createMemoryStorageArea("session", listeners);
  for (const [k, v] of Object.entries(initialLocal)) local._store.set(k, v);
  for (const [k, v] of Object.entries(initialSession)) session._store.set(k, v);
  return {
    local,
    session,
    localStore: local._store,
    sessionStore: session._store,
    storageOnChanged: {
      addListener(fn) {
        listeners.add(fn);
      },
      removeListener(fn) {
        listeners.delete(fn);
      },
    },
  };
}

function createRuntimeBridge(messageHandler, sender) {
  return {
    id: "ext-v51-phase04",
    lastError: null,
    onMessage: { addListener() {}, removeListener() {} },
    sendMessage(message) {
      return new Promise((resolvePromise) => {
        let settled = false;
        const respond = (response) => {
          if (!settled) {
            settled = true;
            resolvePromise(response);
          }
        };
        const keepOpen = messageHandler(message, sender, respond);
        if (!keepOpen && !settled) {
          settled = true;
          resolvePromise(undefined);
        }
      });
    },
  };
}

function createUnifiedHisDomHarness(initialHref, { secureContext = true } = {}) {
  let activeElement = null;
  const docListeners = new Map();
  const navListeners = new Map();
  const winListeners = new Map();
  const execCalls = [];
  const clipboardWrites = [];
  const escapeKeyEventsOnDoc = [];

  class StubEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.composed = Boolean(init.composed);
      this.defaultPrevented = false;
      this._stopped = false;
      this.target = null;
      this.currentTarget = null;
      Object.assign(this, init);
    }
    preventDefault() {
      if (this.cancelable) this.defaultPrevented = true;
    }
    stopPropagation() {
      this._stopped = true;
    }
    composedPath() {
      const path = [];
      let cur = this.target;
      while (cur) {
        path.push(cur);
        if (cur._host) path.push(cur._host);
        cur = cur.parentNode ?? cur._host ?? null;
      }
      path.push(doc, win);
      return path;
    }
  }
  class StubInputEvent extends StubEvent {}
  class StubKeyboardEvent extends StubEvent {}
  class StubMouseEvent extends StubEvent {}
  class StubFocusEvent extends StubEvent {}
  class StubClipboardEvent extends StubEvent {
    constructor(type, init = {}) {
      super(type, init);
      this.clipboardData = init.clipboardData ?? null;
    }
  }
  class StubDataTransfer {
    constructor() {
      this._map = new Map();
    }
    setData(type, val) {
      this._map.set(type, String(val));
    }
    getData(type) {
      return this._map.get(type) ?? "";
    }
  }

  function matchesCompound(el, compound) {
    let rest = compound.trim();
    if (!rest) return false;
    if (rest === "*") return true;

    const notMatches = [...rest.matchAll(/:not\(([^)]+)\)/g)];
    rest = rest.replace(/:not\([^)]+\)/g, "");
    for (const nm of notMatches) {
      if (matchesCompound(el, nm[1])) return false;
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

    const attrMatches = [...rest.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)];
    for (const m of attrMatches) {
      const val = el.getAttribute?.(m[1]);
      if (m[2] !== undefined) {
        if (val !== m[2]) return false;
      } else if (val === null || val === undefined) {
        return false;
      }
    }
    return true;
  }

  function matchesSelector(el, selector) {
    for (const branch of selector.split(",")) {
      const parts = branch.trim().split(/\s+/).filter(Boolean);
      if (parts.length === 0) continue;
      if (parts.length === 1 && matchesCompound(el, parts[0])) return true;
      if (parts.length > 1) {
        let cur = el;
        let idx = parts.length - 1;
        if (!matchesCompound(cur, parts[idx])) continue;
        idx -= 1;
        while (idx >= 0 && cur) {
          if (parts[idx] === ">") {
            idx -= 1;
            cur = cur.parentNode;
            if (!cur || !matchesCompound(cur, parts[idx])) {
              cur = null;
              break;
            }
            idx -= 1;
          } else {
            cur = cur.parentNode;
            while (cur && !matchesCompound(cur, parts[idx])) {
              cur = cur.parentNode;
            }
            if (!cur) break;
            idx -= 1;
          }
        }
        if (idx < 0 && cur) return true;
      }
    }
    return false;
  }

  class StubElement {
    constructor(tagName, ownerDocument) {
      this.tagName = String(tagName || "DIV").toUpperCase();
      this.ownerDocument = ownerDocument;
      this.nodeType = this.tagName === "#SHADOW-ROOT" ? 11 : 1;
      this.style = {};
      this.hidden = false;
      this.disabled = false;
      this.readOnly = false;
      this.type = "";
      this.title = "";
      this.placeholder = "";
      this.selected = false;
      this._id = "";
      this._className = "";
      this._attrs = new Map();
      this._listeners = new Map();
      this._children = [];
      this._text = "";
      this._html = "";
      this._value = "";
      this._parent = null;
      this._shadowRoot = null;
      this._host = null;
      this.classList = {
        add: (...names) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const n of names) set.add(n);
          this._className = [...set].join(" ");
        },
        remove: (...names) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const n of names) set.delete(n);
          this._className = [...set].join(" ");
        },
        contains: (name) => this._className.split(/\s+/).includes(name),
        toggle: (name, force) => {
          const has = this.classList.contains(name);
          const next = force === undefined ? !has : Boolean(force);
          if (next) this.classList.add(name);
          else this.classList.remove(name);
          return next;
        },
      };
    }
    get id() {
      return this._id;
    }
    set id(v) {
      this._id = String(v ?? "");
      if (this._id) this._attrs.set("id", this._id);
    }
    get className() {
      return this._className;
    }
    set className(v) {
      this._className = String(v ?? "");
      this._attrs.set("class", this._className);
    }
    get children() {
      return this._children;
    }
    get childNodes() {
      return this._children;
    }
    set childNodes(next) {
      this._children = Array.isArray(next) ? next : [];
    }
    get firstChild() {
      return this._children[0] ?? null;
    }
    get parentNode() {
      return this._parent;
    }
    get parentElement() {
      return this._parent && this._parent.nodeType === 1 ? this._parent : null;
    }
    get nextElementSibling() {
      if (!this._parent) return null;
      const idx = this._parent._children.indexOf(this);
      return idx >= 0 && idx + 1 < this._parent._children.length ? this._parent._children[idx + 1] : null;
    }
    get shadowRoot() {
      return this._shadowRoot;
    }
    get value() {
      if (this.tagName === "SELECT" && !this._value && this._children.length > 0) {
        const sel = this._children.find((c) => c.selected) ?? this._children[0];
        return sel?.value ?? "";
      }
      return this._value;
    }
    set value(v) {
      this._value = String(v ?? "");
      if (this.tagName === "SELECT") {
        for (const opt of this._children) {
          opt.selected = opt.value === this._value;
        }
      }
    }
    get textContent() {
      if (this._children.length === 0) return this._text;
      return this._text + this._children.map((c) => c.textContent).join("");
    }
    set textContent(v) {
      this._children.length = 0;
      this._text = String(v ?? "");
      this._html = this._text;
    }
    get innerHTML() {
      if (this._children.length === 0) return this._html || this._text;
      return this._children.map((c) => c.innerHTML).join("");
    }
    set innerHTML(v) {
      this._children.length = 0;
      this._html = String(v ?? "");
      this._text = this._html.replace(/<[^>]+>/g, "");
    }
    setAttribute(name, val) {
      const s = String(val);
      this._attrs.set(name, s);
      if (name === "id") this._id = s;
      if (name === "class") this._className = s;
      if (name === "placeholder") this.placeholder = s;
    }
    getAttribute(name) {
      if (name === "id") return this._id || this._attrs.get("id") || null;
      if (name === "class") return this._className || this._attrs.get("class") || null;
      return this._attrs.get(name) ?? null;
    }
    appendChild(child) {
      if (child._parent && child._parent !== this) {
        child._parent.removeChild(child);
      }
      child._parent = this;
      this._children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this._children.indexOf(child);
      if (idx !== -1) {
        this._children.splice(idx, 1);
        child._parent = null;
      }
      return child;
    }
    remove() {
      if (this._parent) this._parent.removeChild(this);
    }
    attachShadow(opts) {
      assert.equal(opts?.mode, "open");
      const root = new StubElement("#shadow-root", this.ownerDocument);
      root.mode = "open";
      root._host = this;
      root.getElementById = (targetId) => root.queryAll((el) => el.id === targetId)[0] ?? null;
      this._shadowRoot = root;
      return root;
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this._listeners.get(type)?.delete(fn);
    }
    dispatchEvent(event) {
      event.target = event.target ?? this;
      let cur = this;
      while (cur) {
        event.currentTarget = cur;
        for (const fn of cur._listeners.get(event.type) ?? []) {
          fn.call(cur, event);
        }
        if (!event.bubbles || event._stopped) break;
        if (cur._host) {
          if (!event.composed) break;
          cur = cur._host;
        } else {
          cur = cur._parent;
        }
      }
      if (event.bubbles && !event._stopped && event.composed !== false) {
        for (const fn of docListeners.get(event.type) ?? []) {
          event.currentTarget = doc;
          fn.call(doc, event);
        }
      }
      return !event.defaultPrevented;
    }
    focus() {
      activeElement = this;
    }
    select() {
      this._selected = true;
    }
    setSelectionRange(start, end) {
      this._selectionRange = [start, end];
    }
    blur() {
      if (activeElement === this) activeElement = null;
      this.dispatchEvent(new StubFocusEvent("blur", { bubbles: false }));
    }
    click() {
      if (this.disabled) return;
      this.dispatchEvent(new StubMouseEvent("click", { bubbles: true, cancelable: true }));
    }
    scrollIntoView() {}
    queryAll(predicate) {
      const out = [];
      const walk = (node) => {
        for (const c of node._children) {
          if (predicate(c)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelectorAll(selector) {
      return this.queryAll((el) => matchesSelector(el, selector));
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (matchesSelector(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    compareDocumentPosition(other) {
      const order = [];
      const walk = (n) => {
        order.push(n);
        for (const c of n._children) walk(c);
      };
      walk(doc.body);
      const a = order.indexOf(this);
      const b = order.indexOf(other);
      if (a === -1 || b === -1) return 0;
      return a < b ? 4 : a > b ? 2 : 0;
    }
  }

  class StubHTMLInputElement extends StubElement {
    constructor(ownerDocument) {
      super("input", ownerDocument);
      this._nativeValue = "";
      this._reactTracked = "";
      const self = this;
      this._valueTracker = {
        getValue: () => self._reactTracked,
        setValue: (v) => {
          self._reactTracked = String(v ?? "");
        },
      };
      Object.defineProperty(this, "value", {
        configurable: true,
        get() {
          return self._nativeValue;
        },
        set(v) {
          self._nativeValue = String(v ?? "");
          self._reactTracked = self._nativeValue;
        },
      });
    }
  }

  class StubHTMLTextAreaElement extends StubElement {
    constructor(ownerDocument) {
      super("textarea", ownerDocument);
      this._nativeValue = "";
      this._reactTracked = "";
      const self = this;
      this._valueTracker = {
        getValue: () => self._reactTracked,
        setValue: (v) => {
          self._reactTracked = String(v ?? "");
        },
      };
      Object.defineProperty(this, "value", {
        configurable: true,
        get() {
          return self._nativeValue;
        },
        set(v) {
          self._nativeValue = String(v ?? "");
          self._reactTracked = self._nativeValue;
        },
      });
    }
  }

  Object.defineProperty(StubHTMLInputElement.prototype, "value", {
    configurable: true,
    get() {
      return this._nativeValue;
    },
    set(v) {
      this._nativeValue = String(v ?? "");
    },
  });
  Object.defineProperty(StubHTMLTextAreaElement.prototype, "value", {
    configurable: true,
    get() {
      return this._nativeValue;
    },
    set(v) {
      this._nativeValue = String(v ?? "");
    },
  });

  const doc = {
    get activeElement() {
      return activeElement;
    },
    createElement(tag) {
      const upper = String(tag).toUpperCase();
      if (upper === "INPUT") return new StubHTMLInputElement(doc);
      if (upper === "TEXTAREA") return new StubHTMLTextAreaElement(doc);
      return new StubElement(tag, doc);
    },
    getElementById(id) {
      return doc.body.queryAll((el) => el.id === id)[0] ?? null;
    },
    querySelectorAll(sel) {
      return doc.body.querySelectorAll(sel);
    },
    querySelector(sel) {
      return doc.body.querySelector(sel);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      event.target = event.target ?? doc;
      if (event.type === "keydown" && event.key === "Escape") {
        escapeKeyEventsOnDoc.push(event);
      }
      for (const fn of docListeners.get(event.type) ?? []) {
        event.currentTarget = doc;
        fn.call(doc, event);
      }
    },
    createRange() {
      let target = null;
      return {
        selectNodeContents(el) {
          target = el;
        },
        deleteContents() {
          if (target) target.textContent = "";
        },
        createContextualFragment(html) {
          const frag = new StubElement("#fragment", doc);
          frag._html = html;
          frag._text = html.replace(/<[^>]+>/g, "");
          return frag;
        },
        insertNode(frag) {
          if (target) target.innerHTML = frag._html;
        },
        setStartAfter() {},
        collapse() {},
      };
    },
    execCommand(cmd, _ui, arg) {
      execCalls.push({
        cmd,
        value: activeElement?.value ?? arg ?? "",
      });
      if (cmd === "insertHTML" && activeElement) {
        activeElement.innerHTML = String(arg ?? "");
      }
      return true;
    },
  };
  doc.documentElement = new StubElement("html", doc);
  doc.body = new StubElement("body", doc);
  doc.documentElement.appendChild(doc.body);
  doc.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") escapeKeyEventsOnDoc.push(ev);
  });

  const win = {
    isSecureContext: secureContext,
    location: { href: initialHref },
    HTMLInputElement: StubHTMLInputElement,
    HTMLTextAreaElement: StubHTMLTextAreaElement,
    Event: StubEvent,
    InputEvent: StubInputEvent,
    KeyboardEvent: StubKeyboardEvent,
    MouseEvent: StubMouseEvent,
    FocusEvent: StubFocusEvent,
    ClipboardEvent: StubClipboardEvent,
    DataTransfer: StubDataTransfer,
    getSelection() {
      return { removeAllRanges() {}, addRange() {} };
    },
    getComputedStyle(el) {
      return {
        display: el.style?.display || "block",
        visibility: el.style?.visibility || "visible",
      };
    },
    open() {
      return {};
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
    dispatchEvent(event) {
      for (const fn of winListeners.get(event.type) ?? []) {
        fn.call(win, event);
      }
    },
  };

  const nav = {
    clipboard: {
      async writeText(text) {
        clipboardWrites.push(text);
      },
    },
  };

  function createAntSelect({ label, options = [], multiple = false, searchable = true, initial = null, onSelect }) {
    const row = doc.createElement("div");
    row.className = "ant-form-item field-row";
    const labelEl = doc.createElement("label");
    labelEl.textContent = label;
    row.appendChild(labelEl);

    const selectEl = doc.createElement("div");
    selectEl.className = multiple
      ? "ant-select ant-select-multiple ant-select-show-search"
      : "ant-select ant-select-single ant-select-show-search";
    const selectorEl = doc.createElement("div");
    selectorEl.className = "ant-select-selector";
    const searchWrap = doc.createElement("span");
    searchWrap.className = "ant-select-selection-search";
    const searchInput = doc.createElement("input");
    searchInput.className = "ant-select-selection-search-input";
    searchWrap.appendChild(searchInput);
    selectorEl.appendChild(searchWrap);
    selectEl.appendChild(selectorEl);
    row.appendChild(selectEl);

    const state = { selected: multiple ? (Array.isArray(initial) ? [...initial] : []) : initial };

    function renderSelection() {
      for (const old of selectorEl.querySelectorAll(".ant-select-selection-item")) {
        old.remove();
      }
      if (multiple) {
        for (const val of state.selected) {
          const item = doc.createElement("span");
          item.className = "ant-select-selection-item";
          const content = doc.createElement("span");
          content.className = "ant-select-selection-item-content";
          content.textContent = val;
          const removeBtn = doc.createElement("span");
          removeBtn.className = "ant-select-selection-item-remove";
          item.appendChild(content);
          item.appendChild(removeBtn);
          selectorEl.appendChild(item);
        }
      } else if (state.selected) {
        const item = doc.createElement("span");
        item.className = "ant-select-selection-item";
        item.textContent = state.selected;
        selectorEl.appendChild(item);
      }
    }
    renderSelection();

    let dropdown = null;
    function renderOptions(query) {
      dropdown.childNodes = [];
      const list = doc.createElement("div");
      list.className = "rc-virtual-list";
      const holder = doc.createElement("div");
      holder.className = "rc-virtual-list-holder-inner";
      const q = String(query || "").trim().toLowerCase();
      for (const optLabel of options.filter((o) => !q || o.toLowerCase().includes(q))) {
        const opt = doc.createElement("div");
        opt.className = "ant-select-item ant-select-item-option";
        opt.title = optLabel;
        const c = doc.createElement("div");
        c.className = "ant-select-item-option-content";
        c.textContent = optLabel;
        opt.appendChild(c);
        opt.addEventListener("click", () => {
          if (multiple) {
            if (!state.selected.includes(optLabel)) state.selected.push(optLabel);
          } else {
            state.selected = optLabel;
            dropdown.classList.add("ant-select-dropdown-hidden");
          }
          renderSelection();
          onSelect?.(optLabel);
        });
        holder.appendChild(opt);
      }
      list.appendChild(holder);
      dropdown.appendChild(list);
    }

    selectorEl.addEventListener("mousedown", () => {
      if (!dropdown) {
        dropdown = doc.createElement("div");
        dropdown.className = "ant-select-dropdown";
        doc.body.appendChild(dropdown);
      }
      dropdown.classList.remove("ant-select-dropdown-hidden");
      renderOptions(searchable ? searchInput.value : "");
    });
    searchInput.addEventListener("input", () => {
      if (dropdown && searchable) renderOptions(searchInput.value);
    });
    searchInput.addEventListener("blur", () => {
      dropdown?.classList.add("ant-select-dropdown-hidden");
    });

    return { row, selectEl, state };
  }

  function mountDischargeModal() {
    const modalWrap = doc.createElement("div");
    modalWrap.className = "ant-modal-wrap";
    const modal = doc.createElement("div");
    modal.className = "ant-modal";
    const header = doc.createElement("div");
    header.className = "ant-modal-header";
    const title = doc.createElement("div");
    title.className = "ant-modal-title";
    title.textContent = "Thông tin ra viện";
    header.appendChild(title);
    const body = doc.createElement("div");
    body.className = "ant-modal-body";
    modal.appendChild(header);
    modal.appendChild(body);
    modalWrap.appendChild(modal);
    doc.body.appendChild(modalWrap);

    const reactState = {
      textareas: {},
      contentEditables: {},
      selects: {},
      dateTime: "",
      datePickerOkClicks: 0,
      saveClicks: 0,
    };

    const addTextArea = (key, label, isAuto = false) => {
      const row = doc.createElement("div");
      row.className = "field-row";
      const lbl = doc.createElement("div");
      lbl.textContent = label;
      row.appendChild(lbl);
      const ta = doc.createElement("textarea");
      ta.className = isAuto ? "ant-input ant-select-selection-search-input" : "ant-input";
      ta.addEventListener("input", () => {
        reactState.textareas[key] = ta.value;
      });
      if (isAuto) {
        const wrap = doc.createElement("div");
        wrap.className = "ant-select ant-select-auto-complete";
        wrap.appendChild(ta);
        row.appendChild(wrap);
      } else {
        row.appendChild(ta);
      }
      body.appendChild(row);
      return ta;
    };

    const addCe = (key, label) => {
      const row = doc.createElement("div");
      row.className = "field-row";
      const lbl = doc.createElement("div");
      lbl.textContent = label;
      const ce = doc.createElement("div");
      ce.setAttribute("contenteditable", "true");
      ce.addEventListener("input", () => {
        reactState.contentEditables[key] = { text: ce.textContent, html: ce.innerHTML };
      });
      row.appendChild(lbl);
      row.appendChild(ce);
      body.appendChild(row);
      return ce;
    };

    addTextArea("chanDoanRaVienMoTa", "Chẩn đoán ra viện (mô tả chi tiết)");
    addCe("phuongPhapDieuTri", "Phương pháp điều trị*");
    addCe("quaTrinhBenhLy", "Quá trình bệnh lý và diễn biến lâm sàng");
    addCe("tomTatKetQuaCls", "Tóm tắt kết quả CLS");
    addTextArea("loiDanBacSi", "Lời dặn bác sĩ", true);
    addCe("tinhTrangNguoiBenh", "Tình trạng người bệnh");
    addCe("huongDieuTri", "Hướng điều trị và các chế độ tiếp theo");

    const pickerRow = doc.createElement("div");
    pickerRow.className = "field-row";
    const pickerLbl = doc.createElement("div");
    pickerLbl.textContent = "Thời gian ra viện:";
    const pickerWrap = doc.createElement("div");
    pickerWrap.className = "ant-picker";
    const pickerInputWrap = doc.createElement("div");
    pickerInputWrap.className = "ant-picker-input";
    const pickerInput = doc.createElement("input");
    pickerInputWrap.appendChild(pickerInput);
    pickerWrap.appendChild(pickerInputWrap);
    pickerRow.appendChild(pickerLbl);
    pickerRow.appendChild(pickerWrap);
    body.appendChild(pickerRow);

    const pickerDropdown = doc.createElement("div");
    pickerDropdown.className = "ant-picker-dropdown ant-picker-dropdown-hidden";
    const okLi = doc.createElement("li");
    okLi.className = "ant-picker-ok";
    const okBtn = doc.createElement("button");
    okBtn.textContent = "OK";
    okLi.appendChild(okBtn);
    pickerDropdown.appendChild(okLi);
    doc.body.appendChild(pickerDropdown);

    let pendingPickerVal = "";
    pickerWrap.addEventListener("mousedown", () => {
      pickerDropdown.classList.remove("ant-picker-dropdown-hidden");
    });
    pickerInput.addEventListener("input", () => {
      pendingPickerVal = pickerInput.value;
    });
    okBtn.addEventListener("click", () => {
      reactState.datePickerOkClicks += 1;
      reactState.dateTime = pendingPickerVal || pickerInput.value;
      pickerDropdown.classList.add("ant-picker-dropdown-hidden");
    });

    const addSelectRow = (key, label, options, multiple = false, parent = body) => {
      const sel = createAntSelect({
        label,
        options,
        multiple,
        onSelect: () => {
          reactState.selects[key] = sel.state.selected;
        },
      });
      parent.appendChild(sel.row);
      return sel;
    };

    addSelectRow("tinhTrangRaVien", "Tình trạng ra viện*", [
      "Ra viện",
      "Chuyển tuyến/Chuyển cơ sở KBCB theo yêu cầu chuyên môn",
    ]);
    addSelectRow("ketQuaDieuTri", "Kết quả điều trị*", ["Khỏi", "Đỡ"]);
    addSelectRow("phongHenKham", "Phòng hẹn khám", [FOLLOWUP_ROOM_TEXT, "A001 - PHÒNG KHÁM NỘI"], true);
    addSelectRow("loaiHenKham", "Loại hẹn khám", [FOLLOWUP_TYPE_TEXT, "Không hẹn"]);

    const collapseItem = doc.createElement("div");
    collapseItem.className = "ant-collapse-item";
    const collapseHeader = doc.createElement("div");
    collapseHeader.className = "ant-collapse-header";
    collapseHeader.setAttribute("aria-expanded", "false");
    collapseHeader.textContent = "Thông tin khác";
    const collapseContent = doc.createElement("div");
    collapseContent.className = "ant-collapse-content ant-collapse-content-inactive";
    collapseContent.style.display = "none";
    collapseHeader.addEventListener("click", () => {
      collapseHeader.setAttribute("aria-expanded", "true");
      collapseItem.classList.add("ant-collapse-item-active");
      collapseContent.classList.remove("ant-collapse-content-inactive");
      collapseContent.style.display = "block";
    });
    collapseItem.appendChild(collapseHeader);
    collapseItem.appendChild(collapseContent);
    body.appendChild(collapseItem);

    addSelectRow(
      "tenTruongKhoa",
      "Tên trưởng khoa*",
      ["VD01207 - Vũ Văn Cường", "VD01772 - Vũ Văn Cường (B)"],
      false,
      collapseContent
    );
    addSelectRow(
      "thuTruongDonVi",
      "Thủ trưởng đơn vị*",
      ["VD01207 - Vũ Văn Cường", "VD01244 - Đỗ Mạnh Hùng"],
      false,
      collapseContent
    );

    const saveBtn = doc.createElement("button");
    saveBtn.textContent = "Lưu";
    saveBtn.addEventListener("click", () => {
      reactState.saveClicks += 1;
    });
    modal.appendChild(saveBtn);

    return { modalWrap, reactState };
  }

  return {
    doc,
    win,
    nav,
    execCalls,
    clipboardWrites,
    escapeKeyEventsOnDoc,
    mountDischargeModal,
  };
}

function createPopupDomFromHtml() {
  const html = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
  const sim = createUnifiedHisDomHarness("chrome-extension://test-ext/popup.html", {
    secureContext: false,
  });
  const { doc } = sim;
  const voidTags = new Set(["meta", "link", "input", "br", "hr", "img"]);
  const stack = [doc.body];

  const tokenRegex = /<!--[\s\S]*?-->|<\/?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
  let match;
  while ((match = tokenRegex.exec(html)) !== null) {
    const [full, tagRaw, attrsRaw, textChunk] = match;
    if (full.startsWith("<!--")) continue;
    if (textChunk !== undefined) {
      const parent = stack[stack.length - 1];
      if (parent && parent.children.length === 0 && textChunk.trim()) {
        parent.textContent = textChunk.trim();
      }
      continue;
    }

    const tag = tagRaw.toLowerCase();
    if (
      tag === "html" ||
      tag === "head" ||
      tag === "body" ||
      tag === "script" ||
      tag === "title" ||
      full.startsWith("<!")
    ) {
      continue;
    }

    if (full.startsWith("</")) {
      while (stack.length > 1 && stack[stack.length - 1].tagName !== tag.toUpperCase()) {
        stack.pop();
      }
      if (stack.length > 1) stack.pop();
      continue;
    }

    const el = doc.createElement(tag);
    const attrRegex = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
    let attrMatch;
    while ((attrMatch = attrRegex.exec(attrsRaw)) !== null) {
      const [, name, val] = attrMatch;
      if (name === "hidden") el.hidden = true;
      else if (name === "disabled") el.disabled = true;
      else if (name === "selected") el.selected = true;
      else if (name === "value" && val !== undefined) el.value = val;
      else if (name === "type" && val !== undefined) el.type = val;
      else if (val !== undefined) el.setAttribute(name, val);
      else el.setAttribute(name, "");
    }

    stack[stack.length - 1].appendChild(el);
    if (!voidTags.has(tag) && !full.endsWith("/>")) {
      stack.push(el);
    }
  }

  return { ...sim, html };
}

function createStatefulKi4ToSimulator({
  expectedOrigin,
  expectedJwt,
  p060MultiSurgery = false,
  p054Created = true,
  failP060TrinhKy = false,
} = {}) {
  const phieuInTemplate = readJsonFixture(resolve(KI4TO_DIR, "phieu-in-001-pre-sign.json"));
  const phieuRaVien = readJsonFixture(resolve(KI4TO_DIR, "phieu-ra-vien-587722.json"));
  const gcnPt1 = readJsonFixture(resolve(KI4TO_DIR, "giay-chung-nhan-pt-tt-20119758.json"));
  const phieuHenKham = readJsonFixture(resolve(KI4TO_DIR, "phieu-hen-kham-587722.json"));
  const phieuChuyenVien = readJsonFixture(resolve(KI4TO_DIR, "phieu-chuyen-vien-47780.json"));
  const nbChuyenVien = readJsonFixture(resolve(KI4TO_DIR, "nb-chuyen-vien-587722.json"));
  const quyenKy3 = readJsonFixture(resolve(KI4TO_DIR, "quyen-ky-3.json"));
  const quyenKy2202 = readJsonFixture(resolve(KI4TO_DIR, "quyen-ky-2202.json"));
  const noiTru587722 = readJsonFixture(resolve(V5_FIXTURES_DIR, "noi-tru-587722.json"));

  const state = {
    p054Created,
    p036Signed: false,
    p060Signed: new Set(),
    p1324Signed: false,
    p054Signed: false,
    failP060TrinhKy,
  };

  const requestLog = [];

  function buildPhieuInResponse() {
    const cloned = structuredClone(phieuInTemplate);
    if (!state.p054Created) {
      cloned.data = cloned.data.filter((item) => item.ma !== "P054");
    }

    const p036 = cloned.data.find((x) => x.ma === "P036");
    if (p036 && state.p036Signed) {
      p036.dsSoPhieu[0].trangThai = 10;
      p036.dsSoPhieu[0].lichSuKyId = 3391468;
      p036.dsSoPhieu[0].dsChuKy = [
        { id: 3391468, chuKySo: 1, viTri: 1, nguoiKyId: 4586, tenNguoiKy: "Bùi Hải Nam", trangThai: 10 },
      ];
    }

    const p060 = cloned.data.find((x) => x.ma === "P060");
    if (p060) {
      if (p060MultiSurgery) {
        const second = structuredClone(p060.dsSoPhieu[0]);
        second.soPhieu = "20119759";
        second.ten2 = "[VD2]Giải ép thần kinh cột sống";
        p060.dsSoPhieu.push(second);
      }
      for (const entry of p060.dsSoPhieu) {
        if (state.p060Signed.has(entry.soPhieu)) {
          entry.trangThai = 10;
          entry.lichSuKyId = entry.soPhieu === "20119759" ? 3391470 : 3391469;
          entry.dsChuKy = [
            { id: entry.lichSuKyId, chuKySo: 1, viTri: 1, nguoiKyId: 4586, tenNguoiKy: "Bùi Hải Nam", trangThai: 10 },
          ];
        }
      }
    }

    const p1324 = cloned.data.find((x) => x.ma === "P1324");
    if (p1324 && state.p1324Signed) {
      p1324.dsSoPhieu[0].trangThai = 10;
      p1324.dsSoPhieu[0].lichSuKyId = 3391441;
      p1324.dsSoPhieu[0].dsChuKy = [
        { id: 3391441, chuKySo: 1, viTri: 1, nguoiKyId: 4586, tenNguoiKy: "Bùi Hải Nam", trangThai: 10 },
      ];
    }

    const p054 = cloned.data.find((x) => x.ma === "P054");
    if (p054 && state.p054Signed) {
      p054.dsSoPhieu[0].trangThai = 10;
      p054.dsSoPhieu[0].lichSuKyId = 3391394;
      p054.dsSoPhieu[0].dsChuKy = [
        { id: 3391394, chuKySo: 1, viTri: 1, nguoiKyId: 4585, tenNguoiKy: "Đỗ Mạnh Hùng", trangThai: 10 },
      ];
    }

    return cloned;
  }

  const fetchImpl = async (url, options = {}) => {
    const method = options.method || "GET";
    const parsed = new URL(url);
    if (expectedOrigin) {
      assert.equal(parsed.origin, expectedOrigin, `Unexpected origin ${parsed.origin}`);
    }
    if (expectedJwt) {
      assert.equal(options.headers?.Authorization, `Bearer ${expectedJwt}`);
    }
    const body = options.body ? JSON.parse(options.body) : null;
    requestLog.push({
      method,
      origin: parsed.origin,
      pathname: parsed.pathname,
      search: parsed.search,
      headers: options.headers ?? {},
      body,
    });

    if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/noi-tru/587722") {
      return new Response(JSON.stringify(noiTru587722), { status: 200 });
    }
    if (parsed.pathname === "/api/his/v1/nb-chuyen-vien") {
      if (method === "POST") {
        throw new Error("POST /nb-chuyen-vien is forbidden in v5.1");
      }
      return new Response(
        JSON.stringify(state.p054Created ? nbChuyenVien : { code: 0, data: [], message: null }),
        { status: 200 }
      );
    }
    if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-in/587722") {
      if (parsed.search === `?${FOUR_FORM_PHIEU_IN_QUERY}`) {
        return new Response(JSON.stringify(buildPhieuInResponse()), { status: 200 });
      }
      if (parsed.search === `?${PHIEU_IN_QUERY}`) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: [
              {
                ma: "P114",
                maBaoCao: "phieu_phau_thuat",
                dsSoPhieu: [
                  {
                    soPhieu: "20119758",
                    thoiGianThucHien: "2026-11-27T07:11:34+07:00",
                    ten2: "[VD2]Kết hợp xương nẹp vít cột sống cổ lối sau",
                    dsDuongDan: ["ky/2026-12-02/da-ky/p114-587722.xml"],
                    dsChuKy: [],
                  },
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }
    }
    if (parsed.pathname.endsWith("/p114-587722.xml")) {
      return new Response(
        `<root><duLieuKy>${JSON.stringify({
          chanDoan: "Xẹp đốt sống T11, T7, T8/ loãng xương",
          tenDichVu: "[VD2.T]Cố định cột sống (TLIF)",
        })}</duLieuKy></root>`,
        { status: 200 }
      );
    }
    if (parsed.pathname === "/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien") {
      const permId = parsed.searchParams.get("dsQuyenKyId");
      if (permId === "3") return new Response(JSON.stringify(quyenKy3), { status: 200 });
      if (permId === "2202") return new Response(JSON.stringify(quyenKy2202), { status: 200 });
    }
    if (parsed.pathname === "/api/his/v1/dm-nhan-vien/tong-hop") {
      return new Response(JSON.stringify({ code: 0, data: quyenKy3.data }), { status: 200 });
    }
    if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-ra-vien/587722") {
      return new Response(JSON.stringify(phieuRaVien), { status: 200 });
    }
    if (parsed.pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt/pt-tt/giay-chung-nhan-pt-tt") {
      const soPhieu = parsed.searchParams.get("soPhieu");
      const cloned = structuredClone(gcnPt1);
      if (soPhieu === "20119759") {
        cloned.data[0].id = 29871414;
        cloned.data[0].soPhieu = "20119759";
      }
      return new Response(JSON.stringify(cloned), { status: 200 });
    }
    if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-hen-kham/587722") {
      return new Response(JSON.stringify(phieuHenKham), { status: 200 });
    }
    if (parsed.pathname === "/api/his/v1/nb-chuyen-vien/phieu-chuyen-vien/47780") {
      return new Response(JSON.stringify(phieuChuyenVien), { status: 200 });
    }
    if (method === "POST" && parsed.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
      const id = body?.baoCaoDaInId;
      if ((id === 29871413 || id === 29871414) && state.failP060TrinhKy) {
        return new Response(JSON.stringify({ code: 500, message: "Lỗi máy chủ khi ký P060" }), {
          status: 200,
        });
      }
      if (id === 29871410) state.p036Signed = true;
      else if (id === 29871413) state.p060Signed.add("20119758");
      else if (id === 29871414) state.p060Signed.add("20119759");
      else if (id === 29871334) state.p1324Signed = true;
      else if (id === 29871415) state.p054Signed = true;
      return new Response("", { status: 200 });
    }

    return new Response("Not Found", { status: 404 });
  };

  return { state, requestLog, fetchImpl };
}

describe("v5.1 Phase 04: Captured-Fixture Ki-4-to E2E Replay, Failure/Recovery & Security Audit", () => {
  it("1. Full Ki-4-to 4-Form Stateful E2E Replay across LAN (:2320/:2301) Popup & https://his.vduh.org Popup", async () => {
    // Part A: LAN origin (10.212.1.100:2320 -> :2301) via Popup + headless content with multi-surgery P060 (2 items) & VD01244 (4585)
    {
      const storages = createTrackedStoragePair({
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
          ...DEFAULT_DISCHARGE_SETTINGS,
          hospitalDirectorCode: "VD01244",
          hospitalDirectorName: "Đỗ Mạnh Hùng",
        },
      });
      await captureBearerFromHeaders(
        [{ name: "Authorization", value: `Bearer ${LAN_USER_JWT}` }],
        storages.session,
        { requestUrl: `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/587722` }
      );

      const simServer = createStatefulKi4ToSimulator({
        expectedOrigin: HIS_API_ORIGIN,
        expectedJwt: LAN_USER_JWT,
        p060MultiSurgery: true,
        p054Created: true,
      });

      const handler = createMessageHandler({
        fetchImpl: simServer.fetchImpl,
        storage: storages.session,
        settingsStorage: storages.local,
        runtimeId: "ext-v51-phase04",
        nowMs: VALID_NOW_MS,
      });

      const dom = createUnifiedHisDomHarness(
        `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`
      );
      const cleanup = initContentApp({
        doc: dom.doc,
        win: dom.win,
        nav: dom.nav,
        runtime: createRuntimeBridge(handler, { origin: HIS_WEB_ORIGIN }),
        storage: storages.local,
        storageOnChanged: storages.storageOnChanged,
      });
      await flushMicrotasks();

      assert.equal(dom.doc.getElementById("his-surgery-helper-root"), null, "Headless content mounts 0 floating DOM");
      assert.equal(simServer.requestLog.length, 0, "Zero mount network traffic");

      const popupSim = createPopupDomFromHtml();
      await initPopupApp({
        doc: popupSim.doc,
        win: popupSim.win,
        nav: popupSim.nav,
        runtime: createRuntimeBridge(handler, { id: "ext-v51-phase04" }),
        storage: storages.local,
        storageOnChanged: storages.storageOnChanged,
        tabs: {
          async query() {
            return [{ id: 10, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
          },
        },
      });
      await flushMicrotasks();

      const { doc: pDoc } = popupSim;
      assert.equal(pDoc.getElementById("origin-chip").textContent, "10.212.1.100");
      pDoc.getElementById("mode-chuyentuyen-btn").click();
      assert.equal(pDoc.getElementById("referral-badge").textContent, "0/4 đã ký");
      assert.equal(pDoc.getElementById("referral-p036-badge").textContent, "P036: Chưa ký");
      assert.equal(pDoc.getElementById("referral-p060-badge").textContent, "P060: 0/2 đã ký");
      assert.equal(pDoc.getElementById("referral-p1324-badge").textContent, "P1324: Chưa ký");
      assert.equal(pDoc.getElementById("referral-p054-badge").textContent, "P054: Chưa ký");
      assert.equal(pDoc.getElementById("referral-sign-btn").disabled, false);

      // 1-click "Gán kí 4 tờ chuyển tuyến" via Popup
      pDoc.getElementById("referral-sign-btn").click();
      await flushMicrotasks(20);

      assert.equal(pDoc.getElementById("referral-badge").textContent, "Đủ 4/4");
      assert.equal(pDoc.getElementById("referral-badge").className, "badge badge-ok");
      assert.equal(pDoc.getElementById("referral-p036-badge").textContent, "P036: Đã ký");
      assert.equal(pDoc.getElementById("referral-p060-badge").textContent, "P060: 2/2 đã ký");
      assert.equal(pDoc.getElementById("referral-p1324-badge").textContent, "P1324: Đã ký");
      assert.equal(pDoc.getElementById("referral-p054-badge").textContent, "P054: Đã ký");
      assert.equal(pDoc.getElementById("referral-sign-btn").textContent, "Đã gán ký");
      assert.equal(pDoc.getElementById("referral-sign-btn").disabled, true);

      // Verify exact sequence, split signers (4586 for Group 1, 4585 for P054), uri header, and 0 POST /nb-chuyen-vien
      assert.equal(
        simServer.requestLog.some((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-chuyen-vien"),
        false
      );
      const trinhKyPosts = simServer.requestLog.filter(
        (r) => r.method === "POST" && r.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"
      );
      assert.deepEqual(
        trinhKyPosts.map((p) => p.body),
        [
          { baoCaoDaInId: 29871410, trinhKyVaiTroId: null, nguoiKyId: 4586 },
          { baoCaoDaInId: 29871413, trinhKyVaiTroId: null, nguoiKyId: 4586 },
          { baoCaoDaInId: 29871414, trinhKyVaiTroId: null, nguoiKyId: 4586 },
          { baoCaoDaInId: 29871334, trinhKyVaiTroId: null, nguoiKyId: 4586 },
          { baoCaoDaInId: 29871415, trinhKyVaiTroId: null, nguoiKyId: 4585 },
        ]
      );
      for (const post of trinhKyPosts) {
        assert.equal(
          post.headers.uri,
          `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`
        );
      }

      // Repeat call executes 0 writes
      const txBeforeRepeat = simServer.requestLog.filter((r) => r.method === "POST").length;
      const repeatRes = await createRuntimeBridge(handler, { origin: HIS_WEB_ORIGIN }).sendMessage({
        type: MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS,
        nbDotDieuTriId: "587722",
      });
      assert.equal(repeatRes.ok, true);
      assert.equal(repeatRes.status, "already_signed");
      assert.equal(
        simServer.requestLog.filter((r) => r.method === "POST").length,
        txBeforeRepeat
      );

      cleanup();
    }

    // Part B: External origin (https://his.vduh.org) via Toolbar Popup with VD01207 (4584)
    {
      const storages = createTrackedStoragePair({
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
          ...DEFAULT_DISCHARGE_SETTINGS,
          hospitalDirectorCode: "VD01207",
          hospitalDirectorName: "Vũ Văn Cường",
        },
      });
      await captureBearerFromHeaders(
        [{ name: "Authorization", value: `Bearer ${VDUH_USER_JWT}` }],
        storages.session,
        { requestUrl: `${HIS_VDUH_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/587722` }
      );

      const simServer = createStatefulKi4ToSimulator({
        expectedOrigin: HIS_VDUH_API_ORIGIN,
        expectedJwt: VDUH_USER_JWT,
        p060MultiSurgery: false,
        p054Created: true,
      });

      const handler = createMessageHandler({
        fetchImpl: simServer.fetchImpl,
        storage: storages.session,
        settingsStorage: storages.local,
        runtimeId: "ext-v51-phase04",
        nowMs: VALID_NOW_MS,
      });

      const popupSim = createPopupDomFromHtml();
      await initPopupApp({
        doc: popupSim.doc,
        win: popupSim.win,
        nav: popupSim.nav,
        runtime: createRuntimeBridge(handler, { id: "ext-v51-phase04" }),
        storage: storages.local,
        storageOnChanged: storages.storageOnChanged,
        tabs: {
          async query() {
            return [
              {
                id: 55,
                url: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`,
              },
            ];
          },
        },
      });
      await flushMicrotasks();

      const { doc: pDoc } = popupSim;
      assert.equal(pDoc.getElementById("origin-chip").textContent, "his.vduh.org");
      pDoc.getElementById("mode-chuyentuyen-btn").click();
      assert.equal(pDoc.getElementById("referral-badge").textContent, "0/4 đã ký");
      assert.equal(pDoc.getElementById("referral-p036-badge").textContent, "P036: Chưa ký");
      assert.equal(pDoc.getElementById("referral-p060-badge").textContent, "P060: Chưa ký");
      assert.equal(pDoc.getElementById("referral-p1324-badge").textContent, "P1324: Chưa ký");
      assert.equal(pDoc.getElementById("referral-p054-badge").textContent, "P054: Chưa ký");

      pDoc.getElementById("referral-sign-btn").click();
      await flushMicrotasks(20);

      assert.equal(pDoc.getElementById("referral-badge").textContent, "Đủ 4/4");
      assert.equal(pDoc.getElementById("referral-sign-btn").disabled, true);
      assert.equal(pDoc.getElementById("referral-sign-btn").textContent, "Đã gán ký");

      const trinhKyPosts = simServer.requestLog.filter(
        (r) => r.method === "POST" && r.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"
      );
      assert.deepEqual(
        trinhKyPosts.map((p) => p.body),
        [
          { baoCaoDaInId: 29871410, trinhKyVaiTroId: null, nguoiKyId: 4586 },
          { baoCaoDaInId: 29871413, trinhKyVaiTroId: null, nguoiKyId: 4586 },
          { baoCaoDaInId: 29871334, trinhKyVaiTroId: null, nguoiKyId: 4586 },
          { baoCaoDaInId: 29871415, trinhKyVaiTroId: null, nguoiKyId: 4584 },
        ]
      );
      assert.ok(
        trinhKyPosts.every(
          (p) =>
            p.headers.uri ===
            `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`
        )
      );
    }
  });

  it("2. E2E Failure & Recovery Journeys: (a) missing P054 + recovery, (b) missing KCV 2202 Option A, (c) mid-chain P060 halt", async () => {
    // 2a. Missing P054 signs Group 1 (P036, P060, P1324), surfaces error below button, then recovers to 4/4
    {
      const storages = createTrackedStoragePair({
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
          ...DEFAULT_DISCHARGE_SETTINGS,
          hospitalDirectorCode: "VD01207",
          hospitalDirectorName: "Vũ Văn Cường",
        },
      });
      await captureBearerFromHeaders(
        [{ name: "Authorization", value: `Bearer ${LAN_USER_JWT}` }],
        storages.session,
        { requestUrl: `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/587722` }
      );

      const simServer = createStatefulKi4ToSimulator({
        expectedOrigin: HIS_API_ORIGIN,
        expectedJwt: LAN_USER_JWT,
        p054Created: false,
      });
      const handler = createMessageHandler({
        fetchImpl: simServer.fetchImpl,
        storage: storages.session,
        settingsStorage: storages.local,
        runtimeId: "ext-v51-phase04",
        nowMs: VALID_NOW_MS,
      });

      const popupSim = createPopupDomFromHtml();
      await initPopupApp({
        doc: popupSim.doc,
        win: popupSim.win,
        nav: popupSim.nav,
        runtime: createRuntimeBridge(handler, { id: "ext-v51-phase04" }),
        storage: storages.local,
        storageOnChanged: storages.storageOnChanged,
        tabs: {
          async query() {
            return [{ id: 12, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
          },
        },
      });
      await flushMicrotasks();

      const { doc: pDoc } = popupSim;
      pDoc.getElementById("mode-chuyentuyen-btn").click();
      pDoc.getElementById("referral-sign-btn").click();
      await flushMicrotasks(20);

      assert.equal(pDoc.getElementById("referral-badge").textContent, "Lỗi ở P054");
      assert.equal(pDoc.getElementById("referral-badge").className, "badge badge-error");
      assert.equal(pDoc.getElementById("referral-p036-badge").textContent, "P036: Đã ký");
      assert.equal(pDoc.getElementById("referral-p060-badge").textContent, "P060: Đã ký");
      assert.equal(pDoc.getElementById("referral-p1324-badge").textContent, "P1324: Đã ký");
      assert.equal(pDoc.getElementById("referral-p054-badge").textContent, "P054: Lỗi");
      assert.equal(pDoc.getElementById("referral-sign-btn").disabled, false);
      assert.ok(pDoc.getElementById("referral-status").textContent.includes("P054"));
      assert.ok(
        pDoc.getElementById("referral-status").textContent.includes("P036, P060 (20119758), P1324")
      );
      assert.equal(
        simServer.requestLog.filter((r) => r.method === "POST").length,
        3
      );

      // Clinician creates P054 on HIS -> retry signs ONLY P054 without re-signing Group 1
      simServer.state.p054Created = true;
      pDoc.getElementById("referral-sign-btn").click();
      await flushMicrotasks(20);

      assert.equal(pDoc.getElementById("referral-badge").textContent, "Đủ 4/4");
      assert.equal(pDoc.getElementById("referral-p054-badge").textContent, "P054: Đã ký");
      assert.equal(pDoc.getElementById("referral-sign-btn").disabled, true);
      const totalPosts = simServer.requestLog.filter(
        (r) => r.method === "POST" && r.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"
      );
      assert.equal(totalPosts.length, 4);
      assert.deepEqual(totalPosts[3].body, {
        baoCaoDaInId: 29871415,
        trinhKyVaiTroId: null,
        nguoiKyId: 4584,
      });
    }

    // 2b. hospitalDirectorCode lacking KCV (2202) signs Group 1 then halts at P054 (Option A)
    {
      const storages = createTrackedStoragePair({
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
          ...DEFAULT_DISCHARGE_SETTINGS,
          hospitalDirectorCode: "VD01263", // in quyen-ky-3, NOT in quyen-ky-2202
          hospitalDirectorName: "Bùi Hải Nam",
        },
      });
      await captureBearerFromHeaders(
        [{ name: "Authorization", value: `Bearer ${VDUH_USER_JWT}` }],
        storages.session,
        { requestUrl: `${HIS_VDUH_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/587722` }
      );

      const simServer = createStatefulKi4ToSimulator({
        expectedOrigin: HIS_VDUH_API_ORIGIN,
        expectedJwt: VDUH_USER_JWT,
        p054Created: true,
      });
      const handler = createMessageHandler({
        fetchImpl: simServer.fetchImpl,
        storage: storages.session,
        settingsStorage: storages.local,
        runtimeId: "ext-v51-phase04",
        nowMs: VALID_NOW_MS,
      });

      const res = await createRuntimeBridge(handler, { origin: HIS_VDUH_ORIGIN }).sendMessage({
        type: MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS,
        nbDotDieuTriId: "587722",
      });
      assert.equal(res.ok, false);
      assert.equal(res.code, "SIGNER_MISSING_KCV_PERMISSION");
      assert.equal(res.failedForm, "P054");
      assert.deepEqual(
        res.completedForms.map((f) => f.formCode),
        ["P036", "P060", "P1324"]
      );
      assert.equal(simServer.state.p054Signed, false);
      assert.equal(
        simServer.requestLog.some((r) => r.pathname.includes("/phieu-chuyen-vien/")),
        false
      );
    }

    // 2c. Mid-chain P060 error halts immediately BEFORE P1324 & P054
    {
      const storages = createTrackedStoragePair({
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
          ...DEFAULT_DISCHARGE_SETTINGS,
          hospitalDirectorCode: "VD01207",
          hospitalDirectorName: "Vũ Văn Cường",
        },
      });
      await captureBearerFromHeaders(
        [{ name: "Authorization", value: `Bearer ${LAN_USER_JWT}` }],
        storages.session,
        { requestUrl: `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/587722` }
      );

      const simServer = createStatefulKi4ToSimulator({
        expectedOrigin: HIS_API_ORIGIN,
        expectedJwt: LAN_USER_JWT,
        p054Created: true,
        failP060TrinhKy: true,
      });
      const handler = createMessageHandler({
        fetchImpl: simServer.fetchImpl,
        storage: storages.session,
        settingsStorage: storages.local,
        runtimeId: "ext-v51-phase04",
        nowMs: VALID_NOW_MS,
      });

      const popupSim = createPopupDomFromHtml();
      await initPopupApp({
        doc: popupSim.doc,
        win: popupSim.win,
        nav: popupSim.nav,
        runtime: createRuntimeBridge(handler, { id: "ext-v51-phase04" }),
        storage: storages.local,
        storageOnChanged: storages.storageOnChanged,
        tabs: {
          async query() {
            return [
              {
                id: 77,
                url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`,
              },
            ];
          },
        },
      });
      await flushMicrotasks();

      popupSim.doc.getElementById("mode-chuyentuyen-btn").click();
      popupSim.doc.getElementById("referral-sign-btn").click();
      await flushMicrotasks(20);

      const { doc: pDoc } = popupSim;
      assert.equal(pDoc.getElementById("referral-badge").textContent, "Lỗi ở P060");
      assert.equal(pDoc.getElementById("referral-badge").className, "badge badge-error");
      assert.equal(pDoc.getElementById("referral-p036-badge").textContent, "P036: Đã ký");
      assert.equal(pDoc.getElementById("referral-p060-badge").textContent, "P060: Lỗi");
      assert.equal(pDoc.getElementById("referral-p1324-badge").textContent, "P1324: Chưa ký");
      assert.equal(pDoc.getElementById("referral-p054-badge").textContent, "P054: Chưa ký");
      assert.equal(pDoc.getElementById("referral-sign-btn").disabled, false);
      assert.ok(pDoc.getElementById("referral-status").textContent.includes("P060"));
      assert.equal(
        simServer.requestLog.some((r) => r.pathname.includes("/phieu-hen-kham/")),
        false
      );
      assert.equal(
        simServer.requestLog.some((r) => r.search.includes("dsQuyenKyId=2202")),
        false
      );
      assert.equal(
        simServer.requestLog.some((r) => r.pathname.includes("/phieu-chuyen-vien/")),
        false
      );
    }
  });

  it("3. Streamlined Tab 1 UX E2E: headless zero-DOM content, silent P114 14-field Popup-triggered autofill, and Popup address 'Đã copy!'", async () => {
    const storages = createTrackedStoragePair({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        ...DEFAULT_DISCHARGE_SETTINGS,
        departmentHeadCode: "VD01772",
        departmentHeadName: "Vũ Văn Cường (B)",
        hospitalDirectorCode: "VD01207",
        hospitalDirectorName: "Vũ Văn Cường",
      },
    });
    await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${VDUH_USER_JWT}` }],
      storages.session,
      { requestUrl: `${HIS_VDUH_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/587722` }
    );

    const simServer = createStatefulKi4ToSimulator({
      expectedOrigin: HIS_VDUH_API_ORIGIN,
      expectedJwt: VDUH_USER_JWT,
    });
    const handler = createMessageHandler({
      fetchImpl: simServer.fetchImpl,
      storage: storages.session,
      settingsStorage: storages.local,
      runtimeId: "ext-v51-phase04",
      nowMs: VALID_NOW_MS,
    });

    const dom = createUnifiedHisDomHarness(
      `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`
    );
    const { reactState } = dom.mountDischargeModal();

    const contentListeners = [];
    const contentRuntime = {
      ...createRuntimeBridge(handler, { origin: HIS_VDUH_ORIGIN }),
      onMessage: {
        addListener(fn) {
          contentListeners.push(fn);
        },
        removeListener(fn) {
          const idx = contentListeners.indexOf(fn);
          if (idx !== -1) contentListeners.splice(idx, 1);
        },
      },
    };
    const cleanup = initContentApp({
      doc: dom.doc,
      win: dom.win,
      nav: dom.nav,
      runtime: contentRuntime,
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
      autofillDeps: { sleep: async () => {}, timeoutMs: 200, pollIntervalMs: 1 },
    });
    await flushMicrotasks();

    // Headless content mounts 0 floating DOM & 0 mount network traffic
    assert.equal(dom.doc.getElementById("his-surgery-helper-root"), null);
    assert.equal(simServer.requestLog.length, 0);

    // Popup streamlined Tab 1 + silent P114 14-field autofill + address copy "Đã copy!"
    const popupSim = createPopupDomFromHtml();
    await initPopupApp({
      doc: popupSim.doc,
      win: popupSim.win,
      nav: popupSim.nav,
      runtime: createRuntimeBridge(handler, { id: "ext-v51-phase04" }),
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
      tabs: {
        async query() {
          return [
            {
              id: 91,
              url: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`,
            },
          ];
        },
        async sendMessage(_tabId, msg) {
          return await new Promise((resolveResponse) => {
            const listener = contentListeners[contentListeners.length - 1];
            const ret = listener(msg, { id: "ext-v51-phase04" }, resolveResponse);
            if (ret !== true) {
              resolveResponse({ ok: false });
            }
          });
        },
      },
    });
    await flushMicrotasks();

    const { doc: pDoc } = popupSim;
    assert.equal(pDoc.getElementById("fetch-btn"), null);
    assert.equal(pDoc.getElementById("open-his-btn"), null);
    assert.equal(pDoc.getElementById("result-section"), null);

    const requestCountBeforeAutofill = simServer.requestLog.length;
    pDoc.getElementById("autofill-btn").click();
    await flushMicrotasks(20);
    assert.ok(simServer.requestLog.length > requestCountBeforeAutofill);

    assert.equal(reactState.textareas.chanDoanRaVienMoTa, "Xẹp đốt sống T11, T7, T8/ loãng xương");
    assert.equal(reactState.contentEditables.phuongPhapDieuTri.text, "Cố định cột sống (TLIF)");
    assert.equal(
      reactState.contentEditables.quaTrinhBenhLy.html,
      `<b>${buildClinicalCourseText("Xẹp đốt sống T11, T7, T8/ loãng xương", "lung")}</b>`
    );
    assert.equal(reactState.textareas.loiDanBacSi, DISCHARGE_ADVICE_TEXT);
    assert.equal(reactState.contentEditables.tinhTrangNguoiBenh.text, PATIENT_CONDITION_TEXT);
    assert.equal(reactState.contentEditables.huongDieuTri.html, `<b>${DISCHARGE_ADVICE_TEXT}</b>`);
    assert.equal(reactState.dateTime, buildTodayDischargeDateTimeText());
    assert.equal(reactState.datePickerOkClicks, 1);
    assert.equal(reactState.selects.tinhTrangRaVien, "Ra viện");
    assert.equal(reactState.selects.ketQuaDieuTri, TREATMENT_RESULT_TEXT);
    assert.deepEqual(reactState.selects.phongHenKham, [FOLLOWUP_ROOM_TEXT]);
    assert.equal(reactState.selects.loaiHenKham, FOLLOWUP_TYPE_TEXT);
    assert.equal(reactState.selects.tenTruongKhoa, "VD01772 - Vũ Văn Cường (B)");
    assert.equal(reactState.selects.thuTruongDonVi, "VD01207 - Vũ Văn Cường");
    assert.equal(reactState.saveClicks, 0);
    assert.equal(dom.escapeKeyEventsOnDoc.length, 0);

    const copyAddrBtn = pDoc.getElementById("copy-address-btn");
    assert.equal(copyAddrBtn.disabled, false);
    copyAddrBtn.click();
    await flushMicrotasks();

    assert.equal(popupSim.execCalls.length, 1);
    assert.equal(
      popupSim.execCalls[0].value,
      buildPatientAddressLookupPrompt(pDoc.getElementById("patient-address-value").textContent)
    );
    assert.equal(copyAddrBtn.textContent, "Đã copy!");

    cleanup();
  });

  it("4. Static MV3 Manifest, WAR Coverage, Dead-Code, Fixture Integrity & XSS Security Audit", async () => {
    const manifest = JSON.parse(readFileSync(resolve(EXTENSION_ROOT, "manifest.json"), "utf8"));
    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, ["activeTab", "storage", "webRequest", "clipboardWrite"]);
    assert.equal(manifest.permissions.includes("tabs"), false);
    assert.deepEqual(manifest.host_permissions, [
      `${HIS_WEB_ORIGIN}/*`,
      `${HIS_API_ORIGIN}/*`,
      `${HIS_VDUH_ORIGIN}/*`,
      `${HIS_VDUH_API_ORIGIN}/*`,
    ]);
    assert.equal(manifest.host_permissions.includes("<all_urls>"), false);

    // popup.html CSP + zero obsolete controls
    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    assert.match(popupHtml, /<script\s+type="module"\s+src="popup\.js"><\/script>/);
    assert.doesNotMatch(popupHtml, /<script(?![^>]*src=)[^>]*>/i);
    assert.doesNotMatch(popupHtml, /\son[a-z]+\s*=/i);
    for (const deadUi of ["fetch-btn", "open-his-btn", "result-section", "Lấy thông tin PT", "Mở trang HIS"]) {
      assert.equal(popupHtml.includes(deadUi), false, `popup.html must exclude ${deadUi}`);
    }

    // Background dead-code audit: zero POST /nb-chuyen-vien creation logic
    const bgFiles = readdirSync(resolve(EXTENSION_ROOT, "src/background")).filter((f) =>
      f.endsWith(".js")
    );
    for (const f of bgFiles) {
      const code = readFileSync(resolve(EXTENSION_ROOT, "src/background", f), "utf8");
      assert.equal(code.includes("createReferralSlip"), false, `Dead createReferralSlip in ${f}`);
      assert.equal(code.includes("buildCreateReferralUrl"), false, `Dead buildCreateReferralUrl in ${f}`);
      assert.equal(code.includes("buildCreateReferralPayload"), false, `Dead buildCreateReferralPayload in ${f}`);
    }

    // WAR coverage + ES graph
    function globToRegex(glob) {
      const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]+");
      return new RegExp(`^${escaped}$`);
    }
    function collectEsGraph(entryRel, visited = new Set()) {
      if (visited.has(entryRel)) return visited;
      visited.add(entryRel);
      const source = readFileSync(resolve(EXTENSION_ROOT, entryRel), "utf8");
      const importMatches = source.matchAll(/import\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g);
      for (const m of importMatches) {
        if (!m[1].startsWith(".")) continue;
        const resolvedRel = posix.normalize(posix.join(posix.dirname(entryRel), m[1]));
        assert.equal(existsSync(resolve(EXTENSION_ROOT, resolvedRel)), true, `Missing import ${resolvedRel}`);
        collectEsGraph(resolvedRel, visited);
      }
      return visited;
    }

    const contentGraph = collectEsGraph("src/content/content-main.js");
    collectEsGraph("src/background/service-worker.js");
    collectEsGraph("src/popup/popup.js");

    const warEntry = manifest.web_accessible_resources?.[0];
    assert.ok(warEntry);
    assert.deepEqual(warEntry.matches, [`${HIS_WEB_ORIGIN}/*`, `${HIS_VDUH_ORIGIN}/*`]);
    const warMatchers = (warEntry.resources ?? []).map(globToRegex);

    const allSrcFiles = [];
    for (const dir of ["shared", "content", "background", "popup"]) {
      for (const f of readdirSync(resolve(EXTENSION_ROOT, "src", dir))) {
        if (f.endsWith(".js")) allSrcFiles.push(`src/${dir}/${f}`);
      }
    }

    for (const modPath of new Set([
      ...contentGraph,
      ...allSrcFiles.filter((f) => f.startsWith("src/content/") || f.startsWith("src/shared/")),
    ])) {
      assert.equal(
        warMatchers.some((re) => re.test(modPath)),
        true,
        `${modPath} must match manifest.web_accessible_resources`
      );
    }

    // Security & purity scan across all extension/src/**/*.js
    for (const relPath of allSrcFiles) {
      const code = readFileSync(resolve(EXTENSION_ROOT, relPath), "utf8");
      assert.equal(/\beval\s*\(/.test(code), false, `Forbidden eval() in ${relPath}`);
      assert.equal(/\bnew\s+Function\b/.test(code), false, `Forbidden new Function in ${relPath}`);
      assert.equal(/\bdocument\.write\b/.test(code), false, `Forbidden document.write in ${relPath}`);
      assert.equal(/insertAdjacentHTML|outerHTML/.test(code), false, `Forbidden HTML sink in ${relPath}`);
      assert.equal(/eyJhbGci/.test(code), false, `Hardcoded JWT in ${relPath}`);

      if (code.includes("innerHTML") && relPath !== "src/content/discharge-autofill-engine.js") {
        assert.fail(`Unexpected innerHTML in ${relPath}`);
      }

      if (relPath.startsWith("src/shared/")) {
        const stripped = code
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/\/\/.*$/gm, "");
        assert.equal(/\b(window|document)\./.test(stripped), false, `DOM global leaked in ${relPath}`);
        if (relPath !== "src/shared/discharge-settings.js") {
          assert.equal(/\bchrome\./.test(stripped), false, `chrome.* leaked in ${relPath}`);
        }
      }
    }

    // Clean ES module import check
    for (const relPath of allSrcFiles) {
      if (relPath === "src/content/content.js") continue;
      await import(pathToFileURL(resolve(EXTENSION_ROOT, relPath)).href);
    }

    // Fixture integrity & zero external folder dependencies
    const fixtureFiles = readdirSync(KI4TO_DIR).filter((f) => f.endsWith(".json"));
    assert.equal(fixtureFiles.length, 9);
    for (const ff of fixtureFiles) {
      const raw = readFileSync(resolve(KI4TO_DIR, ff), "utf8");
      assert.equal(raw.includes("eyJhbGci"), false, `Real JWT leaked into fixture ${ff}`);
      JSON.parse(raw);
    }
    const thisTestSrc = readFileSync(fileURLToPath(import.meta.url), "utf8");
    assert.equal(/\.\.\/(?:Ki-4-to|Flows|all-flow)\b/.test(thisTestSrc), false);
  });
});
