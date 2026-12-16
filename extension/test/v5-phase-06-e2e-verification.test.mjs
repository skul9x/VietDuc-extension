import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  DISCHARGE_MODES,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PHIEU_IN_QUERY,
  REFERRAL_SIGN_PERMISSION_ID,
  STORAGE_KEYS,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import { buildTodayDischargeDateTimeText } from "../src/shared/discharge-domain.js";
import {
  captureBearerFromHeaders,
  clearBearerToken,
  createMessageHandler,
  getBearerTokenStorageKey,
} from "../src/background/his-api-service.js";
import { initContentApp } from "../src/content/content-main.js";
import { CONFLICT_CHOICES } from "../src/content/discharge-conflict-modal.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");
const FIXTURES_DIR = resolve(__dirname, "fixtures");
const V5_FIXTURES_DIR = resolve(FIXTURES_DIR, "v5-587722");
const COVER_FIXTURES_DIR = resolve(FIXTURES_DIR, "cover-sheet-582732");
const REFERRAL_FIXTURES_DIR = resolve(FIXTURES_DIR, "referral-582732");
const DISCHARGE_FIXTURES_DIR = resolve(FIXTURES_DIR, "discharge-582732");

const flushMicrotasks = () => new Promise((r) => setTimeout(r, 15));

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
  return `${header}.${payload}.synthetic-v5-e2e-sig`;
}

const VALID_NOW_MS = Date.UTC(2026, 11, 2, 11, 45, 0);
const VALID_EXP_SEC = Math.floor(VALID_NOW_MS / 1000) + 3600;

const LAN_USER_JWT = createSyntheticJwt({
  id: 1001,
  nhanVienId: 1001,
  user_name: "VD01001",
  full_name: "Bác sĩ LAN A",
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
      const list = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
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
    id: "ext-v5-phase06",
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

function createUnifiedHisDomHarness(initialHref) {
  let activeElement = null;
  const docListeners = new Map();
  const navListeners = new Map();
  const winListeners = new Map();
  const mutationObservers = new Set();
  const execCalls = [];
  const openedWindows = [];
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

  function notifyMutations(target) {
    for (const obs of mutationObservers) {
      if (obs._active) obs._callback([{ type: "childList", target }], obs);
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
      notifyMutations(this);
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
      return this._value;
    }
    set value(v) {
      this._value = String(v ?? "");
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
      notifyMutations(this);
      return child;
    }
    removeChild(child) {
      const idx = this._children.indexOf(child);
      if (idx !== -1) {
        this._children.splice(idx, 1);
        child._parent = null;
        notifyMutations(this);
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
          // Shadow boundary only crossed when composed=true; stopPropagation stops before host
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
    isSecureContext: true,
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
    MutationObserver: StubMutationObserver,
    getSelection() {
      return { removeAllRanges() {}, addRange() {} };
    },
    getComputedStyle(el) {
      return {
        display: el.style?.display || "block",
        visibility: el.style?.visibility || "visible",
      };
    },
    open(url, target, features) {
      openedWindows.push({ url, target, features });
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
          removeBtn.addEventListener("click", () => {
            state.selected = state.selected.filter((x) => x !== val);
            renderSelection();
          });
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

    return { row, selectEl, state, setSelected: (v) => { state.selected = v; renderSelection(); } };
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

    // DatePicker ("Thời gian ra viện:") with rc-picker portal + OK button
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
    addSelectRow(
      "phongHenKham",
      "Phòng hẹn khám",
      ["B015.LS27.1 - PHÒNG KHÁM CỘT SỐNG", "A001 - PHÒNG KHÁM NỘI"],
      true
    );
    addSelectRow("loaiHenKham", "Loại hẹn khám", ["Hẹn tái khám", "Không hẹn"]);

    // Collapsed "Thông tin khác"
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
      ["VD01207 - Vũ Văn Cường"],
      false,
      collapseContent
    );

    const saveBtn = doc.createElement("button");
    saveBtn.textContent = "Lưu";
    saveBtn.addEventListener("click", () => {
      reactState.saveClicks += 1;
    });
    modal.appendChild(saveBtn);

    return { modalWrap, reactState, pickerInput };
  }

  function mountConsultationWorkspace({ prePopulated = false } = {}) {
    const form = doc.createElement("form");
    form.className = "ant-form";
    const headerSection = doc.createElement("div");
    const bodySection = doc.createElement("div");
    form.appendChild(headerSection);
    form.appendChild(bodySection);
    doc.body.appendChild(form);

    const state = {
      phaseAOrder: [],
      swapped: false,
      saveButtonClicks: 0,
      selects: {},
      textareas: {},
    };

    const saveBtn = doc.createElement("button");
    saveBtn.textContent = "Lưu [F4]";
    saveBtn.addEventListener("click", () => {
      state.saveButtonClicks += 1;
    });
    form.appendChild(saveBtn);

    const addTa = (key, label, initial = "", disabled = false) => {
      const row = doc.createElement("div");
      row.className = "ant-form-item";
      const l = doc.createElement("label");
      l.textContent = label;
      const ta = doc.createElement("textarea");
      ta.className = disabled ? "ant-input ant-input-disabled" : "ant-input";
      ta.value = initial;
      ta.disabled = disabled;
      state.textareas[key] = initial;
      ta.addEventListener("input", () => {
        state.textareas[key] = ta.value;
      });
      row.appendChild(l);
      row.appendChild(ta);
      bodySection.appendChild(row);
      return ta;
    };

    function mountSurgicalLayout() {
      bodySection.childNodes = [];
      addTa("cd1", "1. Chẩn đoán", "M48.30 - Bệnh lý đốt sống do chấn thương");
      addTa("benhKem3", "3. Bệnh kèm theo", "Tăng huyết áp");
      addTa("nhomMau5", "5. Nhóm máu", "O+", true);
      addTa("truocPt", "2. Tóm tắt tình trạng trước mổ *", prePopulated ? "Đã nhập trước mổ" : "");
      addTa("xetNghiem", "3. Xét nghiệm *", prePopulated ? "XN cũ" : "");
      addTa("ketQuaXqClvtNguc", "4. Hình ảnh X-quang, CT-Scanner *", prePopulated ? "XQ cũ" : "");
      addTa("chanDoanTruocPt", "2. Chẩn đoán trước Phẫu thuật *");
      addTa("phuongPhapPt", "4. Dự kiến phương pháp phẫu thuật");
      addTa("yKienThongQuaMo", "11. Ý kiến thông qua duyệt mổ");

      const loaiPtSel = createAntSelect({
        label: "12. Loại PT *",
        options: ["Thường", "Cấp cứu", "Theo yêu cầu"],
        searchable: false,
        onSelect: (v) => {
          state.selects.loaiPt = v;
        },
      });
      bodySection.appendChild(loaiPtSel.row);

      const ptvSel = createAntSelect({
        label: "13. Phẫu thuật viên chính *",
        options: ["VD01244 - Đỗ Mạnh Hùng", "VD01207 - Vũ Văn Cường"],
        onSelect: (v) => {
          state.selects.ptvChinh = v;
        },
      });
      bodySection.appendChild(ptvSel.row);
      state.swapped = true;
    }

    const capSel = createAntSelect({
      label: "Cấp hội chẩn :",
      options: ["Hội chẩn khoa", "Hội chẩn liên khoa"],
      searchable: false,
      onSelect: (v) => {
        state.phaseAOrder.push(`capHoiChan:${v}`);
        state.selects.capHoiChan = v;
      },
    });
    const tienLuongSel = createAntSelect({
      label: "Tiên lượng",
      options: ["Tốt", "Trung bình", "Nặng"],
      searchable: false,
      onSelect: (v) => {
        state.phaseAOrder.push(`tienLuong:${v}`);
        state.selects.tienLuong = v;
      },
    });
    const loaiHcSel = createAntSelect({
      label: "Loại hội chẩn :",
      options: ["Hội chẩn thường", "Hội chẩn thông qua mổ"],
      initial: prePopulated ? "Hội chẩn thông qua mổ" : "Hội chẩn thường",
      searchable: false,
      onSelect: (v) => {
        state.phaseAOrder.push(`loaiHoiChan:${v}`);
        state.selects.loaiHoiChan = v;
        if (v === "Hội chẩn thông qua mổ") {
          setTimeout(() => mountSurgicalLayout(), 10);
        }
      },
    });
    const moiKhoaSel = createAntSelect({
      label: "Mời khoa hội chẩn *",
      options: ["TRUNG TÂM PHẪU THUẬT CỘT SỐNG", "KHOA GÂY MÊ HỒI SỨC"],
      multiple: true,
      onSelect: () => {
        state.selects.moiKhoa = [...moiKhoaSel.state.selected];
      },
    });
    const chuTriSel = createAntSelect({
      label: "Chủ trì *",
      options: ["VD01244 - Đỗ Mạnh Hùng", "VD01207 - Vũ Văn Cường"],
      onSelect: (v) => {
        state.selects.chuTri = v;
      },
    });
    const thuKySel = createAntSelect({
      label: "Thư ký *",
      options: ["VD01263 - Bùi Hải Nam", "VD01207 - Vũ Văn Cường"],
      onSelect: (v) => {
        state.selects.thuKy = v;
      },
    });

    headerSection.appendChild(capSel.row);
    headerSection.appendChild(tienLuongSel.row);
    headerSection.appendChild(loaiHcSel.row);
    headerSection.appendChild(moiKhoaSel.row);
    headerSection.appendChild(chuTriSel.row);
    headerSection.appendChild(thuKySel.row);

    if (prePopulated) {
      mountSurgicalLayout();
    } else {
      addTa("ketQuaLamSang", "Kết quả lâm sàng", "");
    }

    return { form, state };
  }

  return {
    doc,
    win,
    nav,
    execCalls,
    openedWindows,
    clipboardWrites,
    escapeKeyEventsOnDoc,
    mountDischargeModal,
    mountConsultationWorkspace,
  };
}

describe("v5.0 Phase 06: Full-Stack E2E Replay, Multi-Domain Isolation & Security Audit", () => {
  it("1. Dual-Origin Concurrent Session Isolation Replay (10.212.1.100:2301 & https://his.vduh.org)", async () => {
    const storages = createTrackedStoragePair();

    await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${LAN_USER_JWT}` }],
      storages.session,
      { requestUrl: `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/100` }
    );
    await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${VDUH_USER_JWT}` }],
      storages.session,
      { requestUrl: `${HIS_VDUH_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/200` }
    );

    const requestLog = [];
    const fetchImpl = async (url, options = {}) => {
      const parsed = new URL(url);
      const auth = options.headers?.Authorization ?? "";
      requestLog.push({ origin: parsed.origin, path: parsed.pathname, auth, uri: options.headers?.uri });

      if (parsed.origin === HIS_API_ORIGIN && auth !== `Bearer ${LAN_USER_JWT}`) {
        return new Response("Wrong LAN token", { status: 401 });
      }
      if (parsed.origin === HIS_VDUH_API_ORIGIN && auth !== `Bearer ${VDUH_USER_JWT}`) {
        return new Response("Wrong VDUH token", { status: 401 });
      }
      if (parsed.pathname.includes("/phieu-in/")) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: [
              {
                maBaoCao: "phieu_phau_thuat",
                maPhieu: "P114",
                dsSoPhieu: [
                  {
                    soPhieu: parsed.origin === HIS_API_ORIGIN ? "111" : "222",
                    thoiGianThucHien: "2026-12-02T09:00:00+07:00",
                    ten2: parsed.origin === HIS_API_ORIGIN ? "[VD1]PT LAN" : "[VD2]PT VDUH",
                    dsDuongDan: [],
                    dsChuKy: [],
                  },
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    const handler = createMessageHandler({
      fetchImpl,
      storage: storages.session,
      settingsStorage: storages.local,
      runtimeId: "ext-v5-phase06",
      nowMs: VALID_NOW_MS,
    });

    const lanRuntime = createRuntimeBridge(handler, { origin: HIS_WEB_ORIGIN });
    const vduhRuntime = createRuntimeBridge(handler, { origin: HIS_VDUH_ORIGIN });

    const [lanAuth, vduhAuth, lanSurgery, vduhSurgery] = await Promise.all([
      lanRuntime.sendMessage({ type: MESSAGE_TYPES.GET_AUTH_STATUS }),
      vduhRuntime.sendMessage({ type: MESSAGE_TYPES.GET_AUTH_STATUS }),
      lanRuntime.sendMessage({ type: MESSAGE_TYPES.GET_LATEST_SURGERY, nbDotDieuTriId: "587722" }),
      vduhRuntime.sendMessage({ type: MESSAGE_TYPES.GET_LATEST_SURGERY, nbDotDieuTriId: "587722" }),
    ]);

    assert.equal(lanAuth.signer.nhanVienId, 1001);
    assert.equal(vduhAuth.signer.nhanVienId, 4586);
    assert.equal(lanSurgery.data.tenDichVu, "PT LAN");
    assert.equal(vduhSurgery.data.tenDichVu, "PT VDUH");

    assert.deepEqual(
      requestLog.filter((r) => r.origin === HIS_API_ORIGIN).map((r) => r.auth),
      [`Bearer ${LAN_USER_JWT}`, `Bearer ${LAN_USER_JWT}`]
    );
    assert.deepEqual(
      requestLog.filter((r) => r.origin === HIS_VDUH_API_ORIGIN).map((r) => r.auth),
      [`Bearer ${VDUH_USER_JWT}`, `Bearer ${VDUH_USER_JWT}`]
    );

    // Clearing LAN token leaves his.vduh.org session intact & functional
    await clearBearerToken(storages.session, HIS_API_ORIGIN);
    assert.equal(storages.sessionStore.has(getBearerTokenStorageKey(HIS_API_ORIGIN)), false);
    assert.equal(storages.sessionStore.get(getBearerTokenStorageKey(HIS_VDUH_API_ORIGIN)), VDUH_USER_JWT);

    const lanAfterClear = await lanRuntime.sendMessage({ type: MESSAGE_TYPES.GET_AUTH_STATUS });
    const vduhAfterClear = await vduhRuntime.sendMessage({
      type: MESSAGE_TYPES.GET_LATEST_SURGERY,
      nbDotDieuTriId: "587722",
    });
    assert.equal(lanAfterClear.hasToken, false);
    assert.equal(vduhAfterClear.ok, true);
    assert.equal(vduhAfterClear.data.tenDichVu, "PT VDUH");
  });

  it("2. Tab 1 Full Clinical Journey (https://his.vduh.org): P114 -> 14-Field Discharge (11:00:00 + Split Signers) -> P478 + P116 Mục B -> P054 Referral (hospitalDirectorCode)", async () => {
    const phieuIn200Pre = readJsonFixture(resolve(V5_FIXTURES_DIR, "phieu-in-587722-200.json"));
    const phieuIn201Pre = readJsonFixture(resolve(V5_FIXTURES_DIR, "phieu-in-587722-201.json"));
    const mucBRecord = readJsonFixture(resolve(V5_FIXTURES_DIR, "muc-b-587722.json"));
    const noiTru587722 = readJsonFixture(resolve(V5_FIXTURES_DIR, "noi-tru-587722.json"));
    const coverGet = readJsonFixture(resolve(COVER_FIXTURES_DIR, "pre-sign-to-bia-get.json"));
    const kcvCatalog = readJsonFixture(resolve(REFERRAL_FIXTURES_DIR, "kcv-catalog.json"));
    const ki4ToFixturesDir = resolve(FIXTURES_DIR, "ki-4-to-587722");
    const fourFormPhieuInPre = readJsonFixture(resolve(ki4ToFixturesDir, "phieu-in-001-pre-sign.json"));
    const quyenKy3 = readJsonFixture(resolve(ki4ToFixturesDir, "quyen-ky-3.json"));
    const phieuRaVien587722 = readJsonFixture(resolve(ki4ToFixturesDir, "phieu-ra-vien-587722.json"));
    const gcnPt20119758 = readJsonFixture(resolve(ki4ToFixturesDir, "giay-chung-nhan-pt-tt-20119758.json"));
    const phieuHenKham587722 = readJsonFixture(resolve(ki4ToFixturesDir, "phieu-hen-kham-587722.json"));
    const phieuChuyenVien47780 = readJsonFixture(resolve(ki4ToFixturesDir, "phieu-chuyen-vien-47780.json"));
    const nbChuyenVien587722 = readJsonFixture(resolve(ki4ToFixturesDir, "nb-chuyen-vien-587722.json"));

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

    const serverState = {
      p478Level: 0,
      mucBSigned: false,
      p036Signed: false,
      p060Signed: false,
      p1324Signed: false,
      referralSigned: false,
      mucBPutBodies: [],
      trinhKyPosts: [],
      referralPostBodies: [],
    };
    const networkLog = [];

    const fetchImpl = async (url, options = {}) => {
      const method = options.method || "GET";
      const parsed = new URL(url);
      assert.equal(parsed.origin, HIS_VDUH_API_ORIGIN, "All Tab 1 requests must route to api-his.vduh.org");
      assert.equal(options.headers?.Authorization, `Bearer ${VDUH_USER_JWT}`);

      const body = options.body ? JSON.parse(options.body) : null;
      networkLog.push({ method, url, pathname: parsed.pathname, headers: options.headers ?? {}, body });

      if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-in/587722") {
        if (parsed.searchParams.get("maManHinh") === "001") {
          const cloned = structuredClone(fourFormPhieuInPre);
          if (serverState.p036Signed) {
            const p036 = cloned.data.find((x) => x.ma === "P036");
            p036.dsSoPhieu[0].trangThai = 10;
            p036.dsSoPhieu[0].lichSuKyId = 3391468;
          }
          if (serverState.p060Signed) {
            const p060 = cloned.data.find((x) => x.ma === "P060");
            p060.dsSoPhieu[0].trangThai = 10;
            p060.dsSoPhieu[0].lichSuKyId = 3391469;
          }
          if (serverState.p1324Signed) {
            const p1324 = cloned.data.find((x) => x.ma === "P1324");
            p1324.dsSoPhieu[0].trangThai = 10;
            p1324.dsSoPhieu[0].lichSuKyId = 3391441;
          }
          if (serverState.referralSigned) {
            const p054 = cloned.data.find((x) => x.ma === "P054");
            p054.dsSoPhieu[0].trangThai = 10;
            p054.dsSoPhieu[0].lichSuKyId = 3391394;
            p054.dsSoPhieu[0].dsChuKy = [{ chuKySo: 1, viTri: 1, lichSuKyId: 3391394, nguoiKyId: 4584, tenNguoiKy: "Vũ Văn Cường" }];
          }
          return new Response(JSON.stringify(cloned), { status: 200 });
        }
        const loai = parsed.searchParams.get("chiDinhTuLoaiDichVu");
        if (loai === "201") {
          const cloned = structuredClone(phieuIn201Pre);
          if (serverState.mucBSigned) {
            const p116 = cloned.data.find((x) => x.ma === "P116");
            p116.dsSoPhieu[0].trangThai = 10;
            p116.dsSoPhieu[0].lichSuKyId = 3389224;
            p116.dsSoPhieu[0].dsChuKy = [{ chuKySo: 1, viTri: 1, lichSuKyId: 3389224, nguoiKyId: 4586, tenNguoiKy: "Bùi Hải Nam" }];
          }
          return new Response(JSON.stringify(cloned), { status: 200 });
        }
        const cloned = structuredClone(phieuIn200Pre);
        const p478 = cloned.data.find((x) => x.ma === "P478");
        p478.dsSoPhieu[0].soCapKy = 2;
        if (serverState.p478Level >= 1) {
          p478.dsSoPhieu[0].trangThai = 10;
          p478.dsSoPhieu[0].chuKySo = serverState.p478Level;
          p478.dsSoPhieu[0].lichSuKyId = 3235452;
          p478.dsSoPhieu[0].dsChuKy = [
            { chuKySo: 1, viTri: 1, id: 3235452, nguoiKyId: 4586, tenNguoiKy: "Bùi Hải Nam", trangThai: 10 },
          ];
          if (serverState.p478Level >= 2) {
            p478.dsSoPhieu[0].dsChuKy.push({
              chuKySo: 2,
              viTri: 1,
              id: 3235452,
              nguoiKyId: 4584,
              tenNguoiKy: "Vũ Văn Cường",
              trangThai: 10,
            });
          }
        }
        return new Response(JSON.stringify(cloned), { status: 200 });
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
      if (method === "GET" && parsed.pathname === "/api/his/v1/nb-benh-an-to-bia/587722") {
        const cloned = structuredClone(coverGet);
        cloned.data.id = 587722;
        if (serverState.p478Level >= 1) {
          cloned.data.lichSuKy = {
            id: 3235452,
            baoCaoId: 1002,
            soCapKy: 2,
            chuKySo: serverState.p478Level,
            trangThai: 10,
            dsChuKy: [
              { chuKySo: 1, viTri: 1, id: 3235452, nguoiKyId: 4586, tenNguoiKy: "Bùi Hải Nam", trangThai: 10 },
            ],
          };
        }
        return new Response(JSON.stringify(cloned), { status: 200 });
      }
      if (method === "PUT" && parsed.pathname === "/api/his/v1/nb-benh-an-to-bia/587722") {
        const putResp = { ...body, id: 587722 };
        if (serverState.p478Level >= 1) {
          putResp.lichSuKy = {
            id: 3235452,
            baoCaoId: 1002,
            soCapKy: 2,
            chuKySo: serverState.p478Level,
            trangThai: 10,
            dsChuKy: [
              { chuKySo: 1, viTri: 1, id: 3235452, nguoiKyId: 4586, tenNguoiKy: "Bùi Hải Nam", trangThai: 10 },
            ],
          };
        }
        return new Response(JSON.stringify({ code: 0, data: putResp }), { status: 200 });
      }
      if (method === "GET" && parsed.pathname === "/api/his/v1/nb-benh-an-muc-b/587722") {
        return new Response(JSON.stringify(mucBRecord), { status: 200 });
      }
      if (method === "PUT" && parsed.pathname === "/api/his/v1/nb-benh-an-muc-b/587722") {
        serverState.mucBPutBodies.push(body);
        return new Response(JSON.stringify({ code: 0, data: { ...body, id: 587722 } }), { status: 200 });
      }
      if (method === "POST" && parsed.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
        serverState.trinhKyPosts.push({ headers: options.headers ?? {}, body });
        if (body.baoCaoId === 1002 && body.chuKySo === 2) serverState.p478Level = 2;
        else if (body.baoCaoId === 1002) serverState.p478Level = 1;
        else if (body.baoCaoId === 493) serverState.mucBSigned = true;
        else if (body.baoCaoDaInId === 29871410) serverState.p036Signed = true;
        else if (body.baoCaoDaInId === 29871413) serverState.p060Signed = true;
        else if (body.baoCaoDaInId === 29871334) serverState.p1324Signed = true;
        else if (body.baoCaoDaInId === 29871415) serverState.referralSigned = true;
        return new Response("", { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien") {
        if (parsed.searchParams.get("dsQuyenKyId") === "3") {
          return new Response(JSON.stringify(quyenKy3), { status: 200 });
        }
        return new Response(JSON.stringify(kcvCatalog), { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/noi-tru/587722") {
        return new Response(JSON.stringify(noiTru587722), { status: 200 });
      }
      if (method === "GET" && parsed.pathname === "/api/his/v1/nb-chuyen-vien") {
        return new Response(JSON.stringify(nbChuyenVien587722), { status: 200 });
      }
      if (method === "POST" && parsed.pathname === "/api/his/v1/nb-chuyen-vien") {
        serverState.referralPostBodies.push(body);
        return new Response("Unexpected POST /nb-chuyen-vien", { status: 500 });
      }
      if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-ra-vien/587722") {
        return new Response(JSON.stringify(phieuRaVien587722), { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt/pt-tt/giay-chung-nhan-pt-tt") {
        return new Response(JSON.stringify(gcnPt20119758), { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-hen-kham/587722") {
        return new Response(JSON.stringify(phieuHenKham587722), { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/nb-chuyen-vien/phieu-chuyen-vien/47780") {
        return new Response(JSON.stringify(phieuChuyenVien47780), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const handler = createMessageHandler({
      fetchImpl,
      storage: storages.session,
      settingsStorage: storages.local,
      runtimeId: "ext-v5-phase06",
      nowMs: VALID_NOW_MS,
    });

    const dom = createUnifiedHisDomHarness(
      `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`
    );
    const { reactState } = dom.mountDischargeModal();

    let contentOnMessageListener = null;
    const baseContentRuntime = createRuntimeBridge(handler, { origin: HIS_VDUH_ORIGIN });
    const contentRuntime = {
      id: "ext-v5-phase06",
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

    const cleanup = initContentApp({
      doc: dom.doc,
      win: dom.win,
      runtime: contentRuntime,
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
      autofillDeps: { sleep: async () => {}, timeoutMs: 200, pollIntervalMs: 1 },
    });
    await flushMicrotasks();

    // Zero mount network traffic and zero floating DOM
    assert.equal(networkLog.length, 0);
    assert.equal(dom.doc.getElementById("his-surgery-helper-root"), null);

    // Mount Popup for Tab 1 Clinical Journey
    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    const popupDom = createUnifiedHisDomHarness(`${HIS_VDUH_ORIGIN}/popup.html`);
    const voidTags = new Set(["meta", "link", "input", "br", "hr", "img"]);
    const stack = [popupDom.doc.body];
    const tokenRegex = /<!--[\s\S]*?-->|<\/?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
    let m;
    while ((m = tokenRegex.exec(popupHtml)) !== null) {
      const [full, tagRaw, attrsRaw, textChunk] = m;
      if (full.startsWith("<!--")) continue;
      if (textChunk !== undefined) {
        const p = stack[stack.length - 1];
        if (p && p.children.length === 0 && textChunk.trim()) p.textContent = textChunk.trim();
        continue;
      }
      const tag = tagRaw.toLowerCase();
      if (["html", "head", "body", "script", "title"].includes(tag) || full.startsWith("<!")) continue;
      if (full.startsWith("</")) {
        while (stack.length > 1 && stack[stack.length - 1].tagName !== tag.toUpperCase()) stack.pop();
        if (stack.length > 1) stack.pop();
        continue;
      }
      const el = popupDom.doc.createElement(tag);
      const attrRegex = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
      let am;
      while ((am = attrRegex.exec(attrsRaw)) !== null) {
        const [, k, v] = am;
        if (k === "hidden") el.hidden = true;
        else if (k === "disabled") el.disabled = true;
        else if (k === "selected") el.selected = true;
        else if (k === "value" && v !== undefined) el.value = v;
        else if (k === "type" && v !== undefined) el.type = v;
        else el.setAttribute(k, v ?? "");
      }
      stack[stack.length - 1].appendChild(el);
      if (!voidTags.has(tag) && !full.endsWith("/>")) stack.push(el);
    }

    await initPopupApp({
      doc: popupDom.doc,
      win: popupDom.win,
      runtime: createRuntimeBridge(handler, { id: "ext-v5-phase06" }),
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 101, url: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
        },
        async sendMessage(_tabId, msg) {
          return new Promise((resolvePromise) => {
            contentOnMessageListener(msg, { id: "ext-v5-phase06" }, resolvePromise);
          });
        },
        async create() {},
      },
    });
    await flushMicrotasks();

    // Step B: 14-Field Discharge autofill (silently fetches P114 + DatePicker 11:00:00 + Split Signers)
    popupDom.doc.getElementById("autofill-btn").click();
    await flushMicrotasks();
    await flushMicrotasks();

    assert.equal(reactState.dateTime, buildTodayDischargeDateTimeText());
    assert.match(reactState.dateTime, /^\d{2}\/\d{2}\/\d{4} 11:00:00$/);
    assert.equal(reactState.datePickerOkClicks, 1);
    assert.equal(reactState.selects.tenTruongKhoa, "VD01772 - Vũ Văn Cường (B)");
    assert.equal(reactState.selects.thuTruongDonVi, "VD01207 - Vũ Văn Cường");
    assert.equal(reactState.saveClicks, 0);
    assert.equal(dom.escapeKeyEventsOnDoc.length, 0);

    // Step C: Combined Cover Sheet (P478) + Mục B (P116) signing
    popupDom.doc.getElementById("cover-sheet-sign-btn").click();
    for (let i = 0; i < 8; i += 1) {
      await flushMicrotasks();
    }

    assert.equal(serverState.mucBPutBodies.length, 1);
    assert.equal("id" in serverState.mucBPutBodies[0], false);
    assert.equal(serverState.trinhKyPosts.length, 3);
    assert.equal(serverState.trinhKyPosts[0].body.baoCaoId, 1002);
    assert.equal(serverState.trinhKyPosts[0].body.chuKySo, 1);
    assert.equal(serverState.trinhKyPosts[0].body.nguoiKyId, 4586);
    assert.equal(serverState.trinhKyPosts[1].body.baoCaoId, 1002);
    assert.equal(serverState.trinhKyPosts[1].body.chuKySo, 2);
    assert.equal(serverState.trinhKyPosts[1].body.id, 3235452);
    assert.equal(serverState.trinhKyPosts[1].body.nguoiKyId, 4584);

    const mucBPost = serverState.trinhKyPosts[2];
    assert.equal(mucBPost.body.baoCaoId, 493);
    assert.equal(mucBPost.body.nguoiKyId, 4586);
    assert.ok(
      mucBPost.headers.uri.startsWith(`${HIS_VDUH_ORIGIN}/editor/bao-cao/EMR_BA002.2/587722`),
      "Mục B Editor URI must use active his.vduh.org webOrigin"
    );
    for (const nestedKey of [
      "cdhaTdcn",
      "congThucMau",
      "giaiPhauBenh",
      "sanKhoa",
      "sinhHoaMau",
      "viSinh",
      "xetNghiemKhac",
    ]) {
      assert.equal(typeof mucBPost.body.duLieu[nestedKey], "object");
      for (const childKey of Object.keys(mucBRecord.data[nestedKey])) {
        assert.equal(
          `${nestedKey}_${childKey}` in mucBPost.body.duLieu,
          true,
          `Missing flattened Mục B key ${nestedKey}_${childKey}`
        );
      }
    }

    // Repeat click is idempotent (0 new PUT/POST calls)
    const txBeforeRepeat = serverState.trinhKyPosts.length + serverState.mucBPutBodies.length;
    popupDom.doc.getElementById("cover-sheet-sign-btn").click();
    await flushMicrotasks();
    assert.equal(serverState.trinhKyPosts.length + serverState.mucBPutBodies.length, txBeforeRepeat);

    // Step D: Switch to Chuyển tuyến mode (0 RPCs) -> 4-Form Referral signing honoring JWT (4586) for Group 1 & split hospitalDirectorCode (VD01207 -> 4584) for P054
    popupDom.doc.getElementById("mode-chuyentuyen-btn").click();
    assert.equal(popupDom.doc.getElementById("referral-sign-btn").hidden, false);
    popupDom.doc.getElementById("referral-sign-btn").click();
    for (let i = 0; i < 10; i += 1) {
      await flushMicrotasks();
    }

    assert.equal(serverState.referralPostBodies.length, 0);
    assert.equal(serverState.trinhKyPosts.length, 7);
    assert.deepEqual(
      serverState.trinhKyPosts.slice(3).map((p) => p.body),
      [
        { baoCaoDaInId: 29871410, trinhKyVaiTroId: null, nguoiKyId: 4586 },
        { baoCaoDaInId: 29871413, trinhKyVaiTroId: null, nguoiKyId: 4586 },
        { baoCaoDaInId: 29871334, trinhKyVaiTroId: null, nguoiKyId: 4586 },
        { baoCaoDaInId: 29871415, trinhKyVaiTroId: null, nguoiKyId: 4584 },
      ]
    );

    cleanup();
  });

  it("3. Tab 2 Full Clinical Journey (Hoi chan/ + Ki-Trich-Bien-Ban-HC/): Two-Phase DOM Swap, Conflict Modal, Lazy chi-tiet Resolution & Conditional P205 Hide-on-Sign", async () => {
    const noiTru587722 = readJsonFixture(resolve(V5_FIXTURES_DIR, "noi-tru-587722.json"));
    const consultationsList = readJsonFixture(resolve(V5_FIXTURES_DIR, "consultations-587722.json"));
    const trichBb134593 = readJsonFixture(resolve(V5_FIXTURES_DIR, "trich-bien-ban-134593.json"));

    const storages = createTrackedStoragePair();
    await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${VDUH_USER_JWT}` }],
      storages.session,
      { requestUrl: `${HIS_VDUH_API_ORIGIN}/api/his/v1/nb-bien-ban-hoi-chan` }
    );

    let p205Signed = false;
    const trinhKyRequests = [];
    const networkUrls = [];

    const fetchImpl = async (url, options = {}) => {
      const method = options.method || "GET";
      const parsed = new URL(url);
      networkUrls.push(`${method} ${parsed.pathname}${parsed.search}`);

      if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/noi-tru/587722") {
        return new Response(JSON.stringify(noiTru587722), { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/dm-nhan-vien/tong-hop") {
        return new Response(
          JSON.stringify({
            code: 0,
            data: [{ id: 4586, ma: "VD01263", ten: "Bùi Hải Nam", label: "VD01263 - Bùi Hải Nam" }],
          }),
          { status: 200 }
        );
      }
      if (parsed.pathname === "/api/his/v1/nb-bien-ban-hoi-chan/134593") {
        return new Response(
          JSON.stringify({ code: 0, data: { id: 134593, nbDotDieuTriId: 587722 } }),
          { status: 200 }
        );
      }
      if (parsed.pathname === "/api/his/v1/nb-bien-ban-hoi-chan") {
        return new Response(JSON.stringify(consultationsList), { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-in/587722") {
        const chiDinhId = parsed.searchParams.get("chiDinhTuDichVuId");
        const isNewest = chiDinhId === "134593";
        return new Response(
          JSON.stringify({
            code: 0,
            data: [
              {
                id: 41,
                ma: "P205",
                maBaoCao: "trich_bien_ban",
                baoCaoId: 41,
                dsSoPhieu: [
                  {
                    baoCaoId: 41,
                    maBaoCao: "trich_bien_ban",
                    maPhieu: "P205",
                    soPhieu: chiDinhId || "134593",
                    trangThai: isNewest && !p205Signed ? 0 : 10,
                    lichSuKyId: isNewest && !p205Signed ? null : 3389276,
                    dsChuKy:
                      isNewest && !p205Signed
                        ? []
                        : [{ chuKySo: 1, viTri: 1, lichSuKyId: 3389276, nguoiKyId: 4586, tenNguoiKy: "Bùi Hải Nam" }],
                  },
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (parsed.pathname === "/api/his/v1/nb-bien-ban-hoi-chan/trich-bien-ban") {
        return new Response(JSON.stringify(trichBb134593), { status: 200 });
      }
      if (method === "POST" && parsed.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
        p205Signed = true;
        trinhKyRequests.push({
          headers: options.headers ?? {},
          body: JSON.parse(options.body),
        });
        return new Response("", { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const handler = createMessageHandler({
      fetchImpl,
      storage: storages.session,
      settingsStorage: storages.local,
      runtimeId: "ext-v5-phase06",
      nowMs: VALID_NOW_MS,
    });

    const dom = createUnifiedHisDomHarness(
      `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=587722`
    );
    const { form: createForm, state: createState } = dom.mountConsultationWorkspace({ prePopulated: false });

    let contentOnMessageListener = null;
    const baseContentRuntime = createRuntimeBridge(handler, { origin: HIS_VDUH_ORIGIN });
    const contentRuntime = {
      id: "ext-v5-phase06",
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

    const cleanup = initContentApp({
      doc: dom.doc,
      win: dom.win,
      runtime: contentRuntime,
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
      autofillDeps: { sleep: async () => {}, swapTimeoutMs: 500, timeoutMs: 300, pollIntervalMs: 5 },
    });
    await flushMicrotasks();

    // Zero network requests and zero floating DOM on mount
    assert.equal(networkUrls.length, 0);
    assert.equal(dom.doc.getElementById("his-surgery-helper-root"), null);

    // Trigger Consultation autofill from Popup -> Content (starts in Hội chẩn thường -> swaps to Hội chẩn thông qua mổ)
    const createAutofillPromise = new Promise((resolvePromise) => {
      contentOnMessageListener(
        { type: MESSAGE_TYPES.RUN_CONSULTATION_AUTOFILL_FROM_POPUP },
        { id: "ext-v5-phase06" },
        resolvePromise
      );
    });
    await new Promise((r) => setTimeout(r, 40));
    await createAutofillPromise;

    assert.deepEqual(createState.phaseAOrder, [
      "capHoiChan:Hội chẩn khoa",
      "tienLuong:Nặng",
      "loaiHoiChan:Hội chẩn thông qua mổ",
    ]);
    assert.equal(createState.swapped, true);
    assert.deepEqual(createState.selects.moiKhoa, ["TRUNG TÂM PHẪU THUẬT CỘT SỐNG"]);
    assert.equal(createState.selects.loaiPt, "Theo yêu cầu");
    assert.equal(createState.selects.chuTri, "VD01244 - Đỗ Mạnh Hùng");
    assert.equal(createState.selects.ptvChinh, "VD01244 - Đỗ Mạnh Hùng");
    assert.equal(createState.selects.thuKy, "VD01263 - Bùi Hải Nam");
    assert.ok(createState.textareas.truocPt.startsWith("Bệnh nhân nam 58 tuổi"));
    assert.ok(createState.textareas.truocPt.includes("Tim đều, T1, T2 rõ"));
    assert.equal(createState.textareas.xetNghiem, "Các xét nghiệm trong giới hạn bình thường");
    assert.equal(createState.textareas.cd1, "M48.30 - Bệnh lý đốt sống do chấn thương");
    assert.equal(createState.textareas.benhKem3, "Tăng huyết áp");
    assert.equal(createState.textareas.nhomMau5, "O+");
    assert.equal(createState.saveButtonClicks, 0);

    // Navigate to /chi-tiet/134593 with pre-populated surgical form to test lazy resolution, conflict modal & P205 sign via Popup
    createForm.remove();
    const { state: detailState } = dom.mountConsultationWorkspace({ prePopulated: true });
    networkUrls.length = 0;

    dom.win.location.href = `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/134593`;
    await flushMicrotasks();
    assert.equal(networkUrls.length, 0);

    // Build Popup DOM on /chi-tiet/134593 -> resolves patientId 587722 lazily and finds unsigned P205 on 134593
    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    const popupDom = createUnifiedHisDomHarness(`${HIS_VDUH_ORIGIN}/popup.html`);
    const voidTags = new Set(["meta", "link", "input", "br", "hr", "img"]);
    const stack = [popupDom.doc.body];
    const tokenRegex = /<!--[\s\S]*?-->|<\/?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
    let m;
    while ((m = tokenRegex.exec(popupHtml)) !== null) {
      const [full, tagRaw, attrsRaw, textChunk] = m;
      if (full.startsWith("<!--")) continue;
      if (textChunk !== undefined) {
        const p = stack[stack.length - 1];
        if (p && p.children.length === 0 && textChunk.trim()) p.textContent = textChunk.trim();
        continue;
      }
      const tag = tagRaw.toLowerCase();
      if (["html", "head", "body", "script", "title"].includes(tag) || full.startsWith("<!")) continue;
      if (full.startsWith("</")) {
        while (stack.length > 1 && stack[stack.length - 1].tagName !== tag.toUpperCase()) stack.pop();
        if (stack.length > 1) stack.pop();
        continue;
      }
      const el = popupDom.doc.createElement(tag);
      const attrRegex = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
      let am;
      while ((am = attrRegex.exec(attrsRaw)) !== null) {
        const [, k, v] = am;
        if (k === "hidden") el.hidden = true;
        else if (k === "disabled") el.disabled = true;
        else if (k === "selected") el.selected = true;
        else if (k === "value" && v !== undefined) el.value = v;
        else if (k === "type" && v !== undefined) el.type = v;
        else el.setAttribute(k, v ?? "");
      }
      stack[stack.length - 1].appendChild(el);
      if (!voidTags.has(tag) && !full.endsWith("/>")) stack.push(el);
    }

    await initPopupApp({
      doc: popupDom.doc,
      win: popupDom.win,
      runtime: createRuntimeBridge(handler, { id: "ext-v5-phase06" }),
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 102, url: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/134593` }];
        },
        async sendMessage(_tabId, msg) {
          return new Promise((resolvePromise) => {
            contentOnMessageListener(msg, { id: "ext-v5-phase06" }, resolvePromise);
          });
        },
        async create() {},
      },
    });
    for (let i = 0; i < 6; i += 1) {
      await flushMicrotasks();
    }

    assert.ok(networkUrls.some((u) => u.includes("/api/his/v1/nb-bien-ban-hoi-chan/134593")));
    const signExtractBtn = popupDom.doc.getElementById("consult-extract-sign-btn");
    assert.equal(signExtractBtn.hidden, false);
    assert.equal(signExtractBtn.disabled, false);

    // Pre-populated fields on /chi-tiet/134593 trigger Conflict Modal -> choose FILL_EMPTY_ONLY
    const detailAutofillPromise = new Promise((resolvePromise) => {
      contentOnMessageListener(
        { type: MESSAGE_TYPES.RUN_CONSULTATION_AUTOFILL_FROM_POPUP },
        { id: "ext-v5-phase06" },
        resolvePromise
      );
    });
    await flushMicrotasks();
    const conflictHost = dom.doc.getElementById("his-discharge-conflict-root");
    assert.ok(conflictHost);
    conflictHost.shadowRoot.querySelector(`[data-choice="${CONFLICT_CHOICES.FILL_EMPTY_ONLY}"]`).click();
    await detailAutofillPromise;
    assert.equal(detailState.textareas.truocPt, "Đã nhập trước mổ");
    assert.equal(detailState.saveButtonClicks, 0);

    // Click Sign P205 -> verifies POST /trinh-ky + disables inline button once signed
    signExtractBtn.click();
    await flushMicrotasks();
    await flushMicrotasks();

    assert.equal(trinhKyRequests.length, 1);
    assert.deepEqual(trinhKyRequests[0].body, {
      baoCaoDaInId: 29863046,
      trinhKyVaiTroId: null,
      nguoiKyId: 4586,
    });
    assert.equal(
      trinhKyRequests[0].headers.uri,
      `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/134593`
    );
    assert.equal(signExtractBtn.hidden, false, "P205 sign button must remain inline visible once signed");
    assert.equal(signExtractBtn.disabled, true, "P205 sign button must disable once signed");

    cleanup();
  });

  it("4. Static MV3 Manifest, WAR Coverage, Pure Domain & XSS Security Audit", async () => {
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

    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    assert.match(popupHtml, /<script\s+type="module"\s+src="popup\.js"><\/script>/);
    assert.doesNotMatch(popupHtml, /<script(?![^>]*src=)[^>]*>/i);
    assert.doesNotMatch(popupHtml, /\son[a-z]+\s*=/i);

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
        if (f.endsWith(".js")) {
          allSrcFiles.push(`src/${dir}/${f}`);
        }
      }
    }

    const contentAndShared = allSrcFiles.filter(
      (f) => f.startsWith("src/content/") || f.startsWith("src/shared/")
    );
    for (const modPath of new Set([...contentGraph, ...contentAndShared])) {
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
      assert.equal(/eyJhbGci/.test(code), false, `Hardcoded JWT found in ${relPath}`);

      if (code.includes("innerHTML") && relPath !== "src/content/discharge-autofill-engine.js") {
        assert.fail(`Unexpected innerHTML in ${relPath}`);
      }

      if (relPath.startsWith("src/shared/")) {
        const codeWithoutComments = code
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/\/\/.*$/gm, "");
        assert.equal(
          /\b(window|document)\./.test(codeWithoutComments),
          false,
          `DOM global leaked in ${relPath}`
        );
        if (relPath !== "src/shared/discharge-settings.js") {
          assert.equal(
            /\bchrome\./.test(codeWithoutComments),
            false,
            `chrome.* leaked in pure shared module ${relPath}`
          );
        }
      }
    }

    // Verify every source ES module imports cleanly in Node without circular TDZ faults
    for (const relPath of allSrcFiles) {
      if (relPath === "src/content/content.js") continue; // Auto-runs content-main dynamic import on load
      await import(pathToFileURL(resolve(EXTENSION_ROOT, relPath)).href);
    }
  });
});
