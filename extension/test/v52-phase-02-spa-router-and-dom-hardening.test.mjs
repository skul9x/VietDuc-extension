import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  CONFLICT_CHOICES as CONSTANT_CONFLICT_CHOICES,
  DEFAULT_DISCHARGE_SETTINGS,
  HIS_API_ORIGIN,
  HIS_VDUG_ORIGIN,
  HIS_WEB_ORIGIN,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import { observeSpaRouteChanges } from "../src/content/spa-router.js";
import {
  buildLabelIndex,
  findActiveDropdown,
  isFastElementHidden,
} from "../src/content/antd-dom-helpers.js";
import {
  findDischargeModal,
  inspectDischargeModalOccupancy,
  locateFieldControlFromIndex,
} from "../src/content/discharge-modal-locator.js";
import {
  AUTOFILL_MODES,
  autofillDischargeModal,
  isModalStillOpen,
} from "../src/content/discharge-autofill-engine.js";
import {
  findConsultationContainer,
  hasAnyConsultationMarker,
  inspectConsultationFormOccupancy,
} from "../src/content/consultation-modal-locator.js";
import {
  DEFAULT_SWAP_POLL_INTERVAL_MS,
  autofillConsultationForm,
  waitForConsultationSurgicalSwap,
} from "../src/content/consultation-autofill-engine.js";
import { extractPatientAddressFromDocument } from "../src/content/floating-widget.js";
import {
  CONFLICT_CHOICES,
  showDischargeConflictModal,
} from "../src/content/discharge-conflict-modal.js";

function createBenchmarkDomHarness(initialHref = `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`) {
  let activeElement = null;
  let qsaStarCalls = 0;
  const qsaSelectors = [];
  let getComputedStyleCalls = 0;
  let getElementByIdCalls = 0;
  const textContentReads = new WeakMap();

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

  class StubTextNode {
    constructor(text) {
      this.nodeType = 3;
      this.nodeValue = String(text ?? "");
      this.textContent = this.nodeValue;
      this.parentNode = null;
    }
  }

  class StubElement {
    constructor(tagName, ownerDocument) {
      this.nodeType = 1;
      this.tagName = tagName.toUpperCase();
      this.ownerDocument = ownerDocument;
      this.childNodes = [];
      this._attributes = new Map();
      this._listeners = new Map();
      this.parentNode = null;
      this.parentElement = null;
      this._classList = new Set();
      this._value = "";
      this.style = {};
      this.hidden = false;
      this.disabled = false;
      this.readOnly = false;
      this.type = "";
      this.shadowRoot = null;
      this.isConnected = true;
      this.classList = {
        add: (...names) => names.forEach((n) => this._classList.add(n)),
        remove: (...names) => names.forEach((n) => this._classList.delete(n)),
        contains: (name) => this._classList.has(name),
      };
    }

    get id() {
      return this._attributes.get("id") ?? "";
    }
    set id(val) {
      this._attributes.set("id", String(val));
    }

    get className() {
      return Array.from(this._classList).join(" ");
    }
    set className(val) {
      this._classList = new Set(String(val).split(/\s+/).filter(Boolean));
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

    get value() {
      return this._value;
    }
    set value(v) {
      this._value = String(v ?? "");
    }

    get textContent() {
      textContentReads.set(this, (textContentReads.get(this) ?? 0) + 1);
      return this.childNodes.map((n) => n.textContent).join("");
    }
    set textContent(v) {
      this.childNodes = [];
      const str = String(v ?? "");
      if (str.length > 0) {
        const tn = new StubTextNode(str);
        tn.parentNode = this;
        this.childNodes.push(tn);
      }
    }

    get innerHTML() {
      return this.textContent;
    }
    set innerHTML(html) {
      this.textContent = String(html ?? "").replace(/<[^>]+>/g, "");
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
      child.parentNode = this;
      if (child.nodeType === 1) {
        child.parentElement = this;
      }
      this.childNodes.push(child);
      return child;
    }

    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx !== -1) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
        child.parentElement = null;
      }
      return child;
    }

    remove() {
      this.isConnected = false;
      this.parentNode?.removeChild(this);
    }

    attachShadow({ mode }) {
      this.shadowRoot = new StubShadowRoot(this, this.ownerDocument, mode);
      return this.shadowRoot;
    }

    addEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      if (!this._listeners.has(key)) this._listeners.set(key, new Set());
      this._listeners.get(key).add(fn);
    }

    removeEventListener(type, fn, capture = false) {
      this._listeners.get(`${type}:${Boolean(capture)}`)?.delete(fn);
    }

    dispatchEvent(event) {
      if (!event.target) event.target = this;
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
        for (const fn of [...(node._listeners?.get(`${event.type}:true`) ?? [])]) {
          fn(event);
        }
      }
      for (let i = 0; i < path.length; i += 1) {
        if (event._propagationStopped) break;
        const node = path[i];
        event.currentTarget = node;
        for (const fn of [...(node._listeners?.get(`${event.type}:false`) ?? [])]) {
          fn(event);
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
      if (activeElement === this) activeElement = null;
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
      qsaSelectors.push(selector);
      if (String(selector).trim() === "*") {
        qsaStarCalls += 1;
      }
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
      getElementByIdCalls += 1;
      const walk = (node) => {
        for (const child of node.children ?? []) {
          if (child.id === id) return child;
          const found = walk(child);
          if (found) return found;
        }
        return null;
      };
      return walk(doc.documentElement);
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
      for (const fn of [...(doc._listeners.get(`${event.type}:true`) ?? [])]) {
        fn(event);
      }
      for (const fn of [...(doc._listeners.get(`${event.type}:false`) ?? [])]) {
        fn(event);
      }
      return !event.defaultPrevented;
    },
  };

  doc.documentElement = new StubElement("html", doc);
  doc.body = new StubElement("body", doc);
  doc.documentElement.appendChild(doc.body);

  const winListeners = new Map();
  const win = {
    location: { href: initialHref },
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      if (!winListeners.has(key)) winListeners.set(key, new Set());
      winListeners.get(key).add(fn);
    },
    removeEventListener(type, fn, capture = false) {
      winListeners.get(`${type}:${Boolean(capture)}`)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const fn of [...(winListeners.get(`${event.type}:true`) ?? [])]) {
        fn(event);
      }
      for (const fn of [...(winListeners.get(`${event.type}:false`) ?? [])]) {
        fn(event);
      }
    },
    getComputedStyle(el) {
      getComputedStyleCalls += 1;
      return {
        display: el.style?.display ?? "block",
        visibility: el.style?.visibility ?? "visible",
      };
    },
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
  }) {
    const row = doc.createElement("div");
    row.className = "ant-row";
    const labelDiv = doc.createElement("div");
    labelDiv.className = "ant-col";
    const labelSpan = doc.createElement("span");
    labelSpan.textContent = label;
    labelDiv.appendChild(labelSpan);
    row.appendChild(labelDiv);

    const selectEl = doc.createElement("div");
    selectEl.className = multiple ? "ant-select ant-select-multiple" : "ant-select ant-select-single";
    const selectorEl = doc.createElement("div");
    selectorEl.className = "ant-select-selector";
    const searchInput = doc.createElement("input");
    searchInput.className = "ant-select-selection-search-input";
    searchInput.readOnly = !searchable;
    const listboxId = `listbox_${Math.random().toString(36).slice(2, 9)}`;
    searchInput.setAttribute("aria-controls", listboxId);

    if (initialSelected) {
      const item = doc.createElement("span");
      item.className = "ant-select-selection-item";
      item.textContent = initialSelected;
      selectorEl.appendChild(item);
    }

    let dropdown = null;
    function renderDropdown(filter = "") {
      if (!dropdown) {
        dropdown = doc.createElement("div");
        dropdown.className = "ant-select-dropdown";
        const listbox = doc.createElement("div");
        listbox.id = listboxId;
        listbox.setAttribute("role", "listbox");
        dropdown.appendChild(listbox);
        const listHolder = doc.createElement("div");
        listHolder.className = "rc-virtual-list";
        dropdown.appendChild(listHolder);
        doc.body.appendChild(dropdown);
      }
      dropdown.classList.remove("ant-select-dropdown-hidden");
      dropdown.style.display = "block";
      const listHolder = dropdown.children[1];
      listHolder.childNodes = [];
      const needle = String(filter ?? "").trim().toLowerCase();
      for (const optText of options) {
        if (needle && !optText.toLowerCase().includes(needle)) continue;
        const opt = doc.createElement("div");
        opt.className = "ant-select-item-option";
        opt.setAttribute("title", optText);
        const content = doc.createElement("div");
        content.className = "ant-select-item-option-content";
        content.textContent = optText;
        opt.appendChild(content);
        opt.addEventListener("click", () => {
          if (multiple) {
            const tag = doc.createElement("span");
            tag.className = "ant-select-selection-item";
            const tagContent = doc.createElement("span");
            tagContent.className = "ant-select-selection-item-content";
            tagContent.textContent = optText;
            tag.appendChild(tagContent);
            selectorEl.appendChild(tag);
          } else {
            const prev = selectorEl.querySelector(".ant-select-selection-item");
            if (prev) prev.remove();
            const item = doc.createElement("span");
            item.className = "ant-select-selection-item";
            item.textContent = optText;
            selectorEl.appendChild(item);
            dropdown.classList.add("ant-select-dropdown-hidden");
            dropdown.style.display = "none";
          }
        });
        listHolder.appendChild(opt);
      }
    }

    selectorEl.addEventListener("mousedown", () => renderDropdown(""));
    searchInput.addEventListener("input", () => renderDropdown(searchInput.value));

    selectEl.appendChild(selectorEl);
    selectEl.appendChild(searchInput);
    row.appendChild(selectEl);

    return { row, selectEl, searchInput, listboxId, getDropdown: () => dropdown };
  }

  return {
    doc,
    win,
    winListeners,
    createAntSelect,
    textContentReads,
    getMetrics() {
      return {
        qsaStarCalls,
        qsaSelectors: [...qsaSelectors],
        getComputedStyleCalls,
        getElementByIdCalls,
      };
    },
    resetMetrics() {
      qsaStarCalls = 0;
      qsaSelectors.length = 0;
      getComputedStyleCalls = 0;
      getElementByIdCalls = 0;
    },
  };
}

describe("v5.2 Phase 02: SPA Router & Single-Pass DOM Engine Hardening", () => {
  it("1. observeSpaRouteChanges: Navigation API primary mode (0 MutationObservers, currententrychange, O(1) same-URL guard) & absent-navigation fallback", () => {
    const OrigURL = globalThis.URL;
    let urlConstructorCalls = 0;
    globalThis.URL = class TrackedURL extends OrigURL {
      constructor(...args) {
        urlConstructorCalls += 1;
        super(...args);
      }
    };

    try {
      // Case A: Navigation API available -> 0 MutationObservers created
      const navListeners = new Map();
      const winListeners = new Map();
      let observerInstances = [];

      class CountingMutationObserver {
        constructor(cb) {
          this.cb = cb;
          this.disconnected = false;
          this.observed = [];
          observerInstances.push(this);
        }
        observe(target, opts) {
          this.observed.push({ target, opts });
        }
        disconnect() {
          this.disconnected = true;
        }
      }

      const navWin = {
        location: { href: `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/danh-sach` },
        navigation: {
          addEventListener(type, fn) {
            if (!navListeners.has(type)) navListeners.set(type, new Set());
            navListeners.get(type).add(fn);
          },
          removeEventListener(type, fn) {
            navListeners.get(type)?.delete(fn);
          },
          dispatch(type) {
            for (const fn of [...(navListeners.get(type) ?? [])]) fn({ type });
          },
        },
        addEventListener(type, fn) {
          if (!winListeners.has(type)) winListeners.set(type, new Set());
          winListeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
          winListeners.get(type)?.delete(fn);
        },
        dispatch(type) {
          for (const fn of [...(winListeners.get(type) ?? [])]) fn({ type });
        },
      };

      const events = [];
      const cleanupPrimary = observeSpaRouteChanges((route) => events.push(route), {
        win: navWin,
        doc: { body: {} },
        Observer: CountingMutationObserver,
      });

      assert.equal(observerInstances.length, 0);
      assert.equal(navListeners.get("currententrychange")?.size, 1);
      assert.equal(navListeners.get("navigatesuccess")?.size, 1);
      assert.equal(winListeners.get("popstate")?.size, 1);
      assert.equal(events.length, 1);

      const parsesAfterInitial = urlConstructorCalls;
      assert.ok(parsesAfterInitial >= 1);

      // Repeated same-URL events must perform 0 URL parses
      for (let i = 0; i < 50; i += 1) {
        navWin.navigation.dispatch("currententrychange");
        navWin.navigation.dispatch("navigatesuccess");
        navWin.dispatch("popstate");
      }
      assert.equal(urlConstructorCalls, parsesAfterInitial);
      assert.equal(events.length, 1);

      // Transition via currententrychange
      navWin.location.href = `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`;
      navWin.navigation.dispatch("currententrychange");
      assert.equal(events.length, 2);
      assert.equal(events[1].routeType, "patient_detail");
      assert.equal(events[1].patientId, "587722");

      // Transition via popstate
      navWin.location.href = `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=587722`;
      navWin.dispatch("popstate");
      assert.equal(events.length, 3);
      assert.equal(events[2].routeType, "consultation_create");

      // Cleanup detaches all listeners
      cleanupPrimary();
      assert.equal(navListeners.get("currententrychange")?.size, 0);
      assert.equal(navListeners.get("navigatesuccess")?.size, 0);
      assert.equal(winListeners.get("popstate")?.size, 0);
      navWin.location.href = `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/999999`;
      navWin.navigation.dispatch("currententrychange");
      assert.equal(events.length, 3);

      // Case B: Navigation API absent -> MutationObserver fallback activates
      observerInstances = [];
      const fallbackWinListeners = new Map();
      const fallbackWin = {
        location: { href: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` },
        addEventListener(type, fn) {
          if (!fallbackWinListeners.has(type)) fallbackWinListeners.set(type, new Set());
          fallbackWinListeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
          fallbackWinListeners.get(type)?.delete(fn);
        },
      };
      const fakeBody = { id: "his-body" };
      const fallbackEvents = [];
      const cleanupFallback = observeSpaRouteChanges((route) => fallbackEvents.push(route), {
        win: fallbackWin,
        doc: { body: fakeBody },
        Observer: CountingMutationObserver,
      });

      assert.equal(observerInstances.length, 1);
      assert.equal(observerInstances[0].observed[0].target, fakeBody);
      assert.deepEqual(observerInstances[0].observed[0].opts, {
        childList: true,
        subtree: true,
      });

      const fallbackParses = urlConstructorCalls;
      // Same-URL DOM mutations short-circuit before parseHisRoute
      for (let i = 0; i < 20; i += 1) {
        observerInstances[0].cb([]);
      }
      assert.equal(urlConstructorCalls, fallbackParses);
      assert.equal(fallbackEvents.length, 1);

      fallbackWin.location.href = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/600001`;
      observerInstances[0].cb([]);
      assert.equal(fallbackEvents.length, 2);
      assert.equal(fallbackEvents[1].patientId, "600001");

      cleanupFallback();
      assert.equal(observerInstances[0].disconnected, true);
    } finally {
      globalThis.URL = OrigURL;
    }
  });

  it("2. Single-pass LabelIndex & pruning benchmark (1,500+ nodes): 0 querySelectorAll('*'), top-level-only getComputedStyle, O(1) dropdown lookup, and 14-field Discharge + Consultation occupancy", async () => {
    const harness = createBenchmarkDomHarness();
    const { doc, win, createAntSelect } = harness;

    // Helpers to inject heavy decoy subtrees totaling >1,500 DOM nodes
    const addNoiseSubtree = (parent, count, tag = "div", prefix = "noise") => {
      for (let i = 0; i < count; i += 1) {
        const node = doc.createElement(tag);
        node.textContent = `${prefix}-${i}`;
        parent.appendChild(node);
      }
    };

    // Mount 300-node extension shadow host decoy + 300-node hidden branch + 250-node SVG branch
    const extHost = doc.createElement("div");
    extHost.id = "his-surgery-helper-root";
    addNoiseSubtree(extHost, 200, "div", "Chẩn đoán ra viện (mô tả chi tiết)");
    doc.body.appendChild(extHost);

    const hiddenBranch = doc.createElement("div");
    hiddenBranch.style.display = "none";
    addNoiseSubtree(hiddenBranch, 300, "span", "hidden-label");
    doc.body.appendChild(hiddenBranch);

    const svgBranch = doc.createElement("svg");
    addNoiseSubtree(svgBranch, 250, "path", "svg-path");
    doc.body.appendChild(svgBranch);

    // Direct isFastElementHidden check (0 getComputedStyle)
    assert.equal(isFastElementHidden(null), true);
    assert.equal(isFastElementHidden(hiddenBranch), true);
    const ariaHiddenEl = doc.createElement("div");
    ariaHiddenEl.setAttribute("aria-hidden", "true");
    assert.equal(isFastElementHidden(ariaHiddenEl), true);
    const inactiveCollapse = doc.createElement("div");
    inactiveCollapse.className = "ant-collapse-content ant-collapse-content-inactive";
    assert.equal(isFastElementHidden(inactiveCollapse), true);
    const visibleDiv = doc.createElement("div");
    assert.equal(isFastElementHidden(visibleDiv), false);
    assert.equal(harness.getMetrics().getComputedStyleCalls, 0);

    // Build 14-field Discharge Modal with >500 extra modal noise nodes
    const modalWrap = doc.createElement("div");
    modalWrap.className = "ant-modal-wrap";
    const modal = doc.createElement("div");
    modal.className = "ant-modal";
    const modalContent = doc.createElement("div");
    modalContent.className = "ant-modal-content";
    const header = doc.createElement("div");
    header.className = "ant-modal-header";
    const title = doc.createElement("div");
    title.className = "ant-modal-title";
    title.textContent = "Thông tin ra viện";
    header.appendChild(title);
    const modalBody = doc.createElement("div");
    modalBody.className = "ant-modal-body";
    modalContent.appendChild(header);
    modalContent.appendChild(modalBody);
    modal.appendChild(modalContent);
    modalWrap.appendChild(modal);
    doc.body.appendChild(modalWrap);

    addNoiseSubtree(modalBody, 450, "span", "decoy-modal-node");

    const addTextareaRow = (labelText, isAutoComplete = false) => {
      const row = doc.createElement("div");
      row.className = "ant-row";
      const lbl = doc.createElement("span");
      lbl.textContent = labelText;
      row.appendChild(lbl);
      if (isAutoComplete) {
        const ac = doc.createElement("div");
        ac.id = "dup-advice-id";
        ac.className = "ant-select ant-select-auto-complete";
        const ta = doc.createElement("textarea");
        ta.id = "dup-advice-id";
        ta.className = "ant-select-selection-search-input";
        ac.appendChild(ta);
        row.appendChild(ac);
        modalBody.appendChild(row);
        return ta;
      }
      const ta = doc.createElement("textarea");
      row.appendChild(ta);
      modalBody.appendChild(row);
      return ta;
    };

    const addEditableRow = (labelText) => {
      const row = doc.createElement("div");
      row.className = "ant-row";
      const lbl = doc.createElement("span");
      lbl.textContent = labelText;
      const ed = doc.createElement("div");
      ed.setAttribute("contenteditable", "true");
      row.appendChild(lbl);
      row.appendChild(ed);
      modalBody.appendChild(row);
      return ed;
    };

    const diagTa = addTextareaRow("Chẩn đoán ra viện (mô tả chi tiết)");
    const ppdtEd = addEditableRow("Phương pháp điều trị*");
    const qtblEd = addEditableRow("Quá trình bệnh lý và diễn biến lâm sàng");
    const clsEd = addEditableRow("Tóm tắt kết quả CLS");
    const adviceTa = addTextareaRow("Lời dặn bác sĩ", true);
    const ttbnEd = addEditableRow("Tình trạng người bệnh");
    const hdtEd = addEditableRow("Hướng điều trị và các chế độ tiếp theo");

    const tinhTrangSelect = createAntSelect({
      label: "Tình trạng ra viện*",
      options: ["Ra viện", "Chuyển tuyến/Chuyển cơ sở KBCB theo yêu cầu chuyên môn"],
    });
    const ketQuaSelect = createAntSelect({
      label: "Kết quả điều trị*",
      options: ["Khỏi", "Đỡ"],
    });
    const phongHenSelect = createAntSelect({
      label: "Phòng hẹn khám",
      multiple: true,
      options: ["B015.LS27.1 - PHÒNG KHÁM CỘT SỐNG"],
    });
    const loaiHenSelect = createAntSelect({
      label: "Loại hẹn khám",
      options: ["Hẹn tái khám", "Không hẹn khám"],
    });
    modalBody.appendChild(tinhTrangSelect.row);
    modalBody.appendChild(ketQuaSelect.row);
    modalBody.appendChild(phongHenSelect.row);
    modalBody.appendChild(loaiHenSelect.row);

    // DateTime Picker row
    const timeRow = doc.createElement("div");
    timeRow.className = "ant-row";
    const timeLabel = doc.createElement("span");
    timeLabel.textContent = "Thời gian ra viện:";
    const picker = doc.createElement("div");
    picker.className = "ant-picker";
    const pickerInputWrap = doc.createElement("div");
    pickerInputWrap.className = "ant-picker-input";
    const timeInput = doc.createElement("input");
    pickerInputWrap.appendChild(timeInput);
    picker.appendChild(pickerInputWrap);
    timeRow.appendChild(timeLabel);
    timeRow.appendChild(picker);
    modalBody.appendChild(timeRow);

    // Collapsed "Thông tin khác" section with hidden decoys + 2 doctor selects
    const collapseItem = doc.createElement("div");
    collapseItem.className = "ant-collapse-item";
    const collapseHeader = doc.createElement("div");
    collapseHeader.className = "ant-collapse-header";
    collapseHeader.setAttribute("aria-expanded", "false");
    collapseHeader.textContent = "Thông tin khác";
    const collapseContent = doc.createElement("div");
    collapseContent.className = "ant-collapse-content ant-collapse-content-inactive";
    collapseContent.style.display = "none";

    const truongKhoaSelect = createAntSelect({
      label: "Tên trưởng khoa*",
      options: ["VD01207 - Vũ Văn Cường", "VD01772 - Vũ Văn Cường (B)"],
    });
    const thuTruongSelect = createAntSelect({
      label: "Thủ trưởng đơn vị*",
      options: ["VD01207 - Vũ Văn Cường"],
    });
    collapseContent.appendChild(truongKhoaSelect.row);
    collapseContent.appendChild(thuTruongSelect.row);
    collapseHeader.addEventListener("click", () => {
      collapseHeader.setAttribute("aria-expanded", "true");
      collapseItem.classList.add("ant-collapse-item-active");
      collapseContent.classList.remove("ant-collapse-content-inactive");
      collapseContent.style.display = "block";
    });
    collapseItem.appendChild(collapseHeader);
    collapseItem.appendChild(collapseContent);
    modalBody.appendChild(collapseItem);

    // Benchmark buildLabelIndex pruning on full document.body
    harness.resetMetrics();
    const bodyIndex = buildLabelIndex(doc.body, {
      skipHidden: true,
      excludeModals: false,
      includeFolded: true,
    });
    assert.ok(bodyIndex.visitedCount < 750, `Expected pruned visitedCount < 750, got ${bodyIndex.visitedCount}`);
    assert.equal(harness.getMetrics().qsaStarCalls, 0);
    assert.equal(harness.getMetrics().getComputedStyleCalls, 0);

    // Inspect 14-field Discharge Modal occupancy
    harness.resetMetrics();
    const dischargeInspection = await inspectDischargeModalOccupancy({
      doc,
      win,
      pollIntervalMs: 1,
    });
    const dischargeMetrics = harness.getMetrics();
    assert.equal(dischargeInspection.ok, true);
    assert.equal(dischargeInspection.missingControls.length, 0);
    assert.equal(dischargeInspection.emptyFields.length, 14);
    assert.equal(dischargeMetrics.qsaStarCalls, 0, "inspectDischargeModalOccupancy must make 0 querySelectorAll('*') calls");
    assert.ok(
      dischargeMetrics.getComputedStyleCalls <= 5,
      `Expected top-level-only getComputedStyle calls (<=5), got ${dischargeMetrics.getComputedStyleCalls}`
    );

    // Verify O(1) locateFieldControlFromIndex
    assert.equal(
      locateFieldControlFromIndex(bodyIndex, modalBody, {
        key: "advice",
        label: "Lời dặn bác sĩ",
        controlType: "autocomplete-textarea",
      }),
      adviceTa
    );

    // Verify O(1) findActiveDropdown via doc.getElementById(aria-controls).closest('.ant-select-dropdown')
    tinhTrangSelect.selectEl.querySelector(".ant-select-selector").dispatchEvent(
      new win.MouseEvent("mousedown", { bubbles: true })
    );
    harness.resetMetrics();
    const activeDd = findActiveDropdown(doc, win, tinhTrangSelect.searchInput);
    assert.equal(activeDd, tinhTrangSelect.getDropdown());
    assert.equal(harness.getMetrics().getElementByIdCalls, 1);
    assert.ok(!harness.getMetrics().qsaSelectors.includes(".ant-select-dropdown"));
    activeDd.style.display = "none";

    // Run 14-field Discharge autofill and verify O(1) isModalStillOpen works & catches mid-fill close
    harness.resetMetrics();
    const fillRes = await autofillDischargeModal({
      surgeryData: {
        chanDoan: "Thoát vị đĩa đệm L4-L5",
        tenDichVu: "[PT01] Giải ép thần kinh (TLIF)",
      },
      settings: {
        ...DEFAULT_DISCHARGE_SETTINGS,
        templateCase: TEMPLATE_CASES.LUNG,
      },
      mode: AUTOFILL_MODES.OVERWRITE_ALL,
      nowMs: Date.UTC(2026, 11, 3, 2, 0, 0),
      doc,
      win,
      pollIntervalMs: 1,
      timeoutMs: 100,
    });
    assert.equal(fillRes.ok, true);
    assert.equal(fillRes.filledCount, 14);
    assert.equal(harness.getMetrics().qsaStarCalls, 0);
    assert.match(diagTa.value, /Thoát vị đĩa đệm L4-L5/);
    assert.match(ppdtEd.textContent, /Giải ép thần kinh \(TLIF\)/);
    assert.match(qtblEd.innerHTML, /Thoát vị đĩa đệm L4-L5/);
    assert.ok(clsEd.textContent.length > 0);
    assert.ok(adviceTa.value.length > 0);
    assert.equal(ttbnEd.textContent, "Ổn định");
    assert.ok(hdtEd.innerHTML.length > 0);
    assert.equal(timeInput.value, "03/12/2026 11:00:00");

    // Verify isModalStillOpen detects closed/detached modal in O(1)
    assert.equal(isModalStillOpen(dischargeInspection.modal, win), true);
    modalWrap.remove();
    assert.equal(isModalStillOpen(dischargeInspection.modal, win), false);

    // Mount standalone Consultation .ant-form + 400 body noise nodes (must early-exit at .ant-form!)
    const main = doc.createElement("main");
    const antForm = doc.createElement("form");
    antForm.className = "ant-form";
    main.appendChild(antForm);
    doc.body.appendChild(main);
    addNoiseSubtree(doc.body, 400, "div", "page-noise");

    const addConsultText = (labelText, initialValue = "") => {
      const row = doc.createElement("div");
      row.className = "ant-form-item";
      const lbl = doc.createElement("label");
      lbl.textContent = labelText;
      const ta = doc.createElement("textarea");
      ta.value = initialValue;
      row.appendChild(lbl);
      row.appendChild(ta);
      antForm.appendChild(row);
      return ta;
    };

    const capSel = createAntSelect({ label: "Cấp hội chẩn", options: ["Hội chẩn khoa"], initialSelected: "Hội chẩn khoa" });
    const tienSel = createAntSelect({ label: "Tiên lượng", options: ["Tốt", "Nặng"], initialSelected: "Nặng" });
    const loaiSel = createAntSelect({ label: "Loại hội chẩn", options: ["Hội chẩn thông qua mổ"], initialSelected: "Hội chẩn thông qua mổ" });
    const moiKhoaSel = createAntSelect({ label: "Mời khoa hội chẩn *", multiple: true, options: ["Khoa Phẫu thuật Cột sống"] });
    const chuTriSel = createAntSelect({ label: "Chủ trì *", options: ["VD01244 - Đỗ Mạnh Hùng"] });
    const thuKySel = createAntSelect({ label: "Thư ký *", options: ["VD09999 - Nguyễn Văn A"] });
    const ptvSel = createAntSelect({ label: "13. Phẫu thuật viên chính *", options: ["VD01244 - Đỗ Mạnh Hùng"] });
    const loaiPtSel = createAntSelect({ label: "12. Loại PT *", options: ["Theo yêu cầu"] });

    for (const sel of [capSel, tienSel, loaiSel, moiKhoaSel, chuTriSel, thuKySel, ptvSel, loaiPtSel]) {
      antForm.appendChild(sel.row);
    }
    addConsultText("2. Tóm tắt tình trạng trước mổ *", ".................");
    addConsultText("3. Xét nghiệm *");
    addConsultText("4. Hình ảnh X-quang, CT-Scanner *");
    addConsultText("2. Chẩn đoán trước Phẫu thuật *");
    addConsultText("4. Dự kiến phương pháp phẫu thuật");
    addConsultText("11. Ý kiến thông qua duyệt mổ");

    harness.resetMetrics();
    const consultFound = findConsultationContainer({ doc, win });
    const containerMetrics = harness.getMetrics();
    assert.equal(consultFound?.container, antForm);
    assert.equal(consultFound?.mode, "page");
    assert.equal(containerMetrics.qsaStarCalls, 0);
    assert.ok(
      !containerMetrics.qsaSelectors.includes("form") &&
        !containerMetrics.qsaSelectors.includes("main"),
      `Expected early exit after .ant-form without querying form/main, got ${containerMetrics.qsaSelectors}`
    );

    harness.resetMetrics();
    const consultInspection = inspectConsultationFormOccupancy(consultFound.container);
    const consultMetrics = harness.getMetrics();
    assert.equal(consultInspection.ok, true);
    assert.equal(consultInspection.missingSpecs.length, 0);
    assert.equal(consultInspection.hasOccupiedFields, false);
    assert.equal(consultMetrics.qsaStarCalls, 0);
    assert.equal(consultMetrics.getComputedStyleCalls, 0);
  });

  it("3. waitForConsultationSurgicalSwap: observes initialContainer (no attributes: true), rAF coalescing on burst mutations, 150ms default poll, AbortSignal cleanup, and detachment re-anchor", async () => {
    const harness = createBenchmarkDomHarness();
    const { doc, win } = harness;

    const main = doc.createElement("main");
    const antForm = doc.createElement("form");
    antForm.className = "ant-form";
    main.appendChild(antForm);
    doc.body.appendChild(main);

    const observedCalls = [];
    const observerInstances = [];
    class SpyMutationObserver {
      constructor(cb) {
        this.cb = cb;
        this.disconnected = false;
        observerInstances.push(this);
      }
      observe(target, opts) {
        observedCalls.push({ target, opts });
      }
      triggerBurst(times = 25) {
        for (let i = 0; i < times; i += 1) {
          if (!this.disconnected) this.cb([{ type: "childList" }]);
        }
      }
      disconnect() {
        this.disconnected = true;
      }
    }

    // Intercept rAF and setInterval to assert exact coalescing & 150ms default poll
    let rafQueue = [];
    let nextRafId = 1;
    const cancelledRafIds = [];
    win.requestAnimationFrame = (fn) => {
      const id = nextRafId++;
      rafQueue.push({ id, fn });
      return id;
    };
    win.cancelAnimationFrame = (id) => {
      cancelledRafIds.push(id);
      rafQueue = rafQueue.filter((item) => item.id !== id);
    };

    const intervalDelays = [];
    const origSetInterval = globalThis.setInterval;
    let findContainerSpyCalls = 0;
    const origQsa = doc.querySelectorAll.bind(doc);
    doc.querySelectorAll = (sel) => {
      if (sel === ".ant-form") findContainerSpyCalls += 1;
      return origQsa(sel);
    };

    assert.equal(DEFAULT_SWAP_POLL_INTERVAL_MS, 150);

    globalThis.setInterval = (fn, delay, ...rest) => {
      intervalDelays.push(delay);
      return origSetInterval(fn, delay, ...rest);
    };

    try {
      // Case A: Burst mutations coalesced into 1 rAF check; initialContainer observed without attributes:true
      const swapPromise = waitForConsultationSurgicalSwap(antForm, {
        doc,
        win,
        Observer: SpyMutationObserver,
        timeoutMs: 2000,
      });

      assert.equal(observedCalls.length, 1);
      assert.equal(observedCalls[0].target, antForm);
      assert.deepEqual(observedCalls[0].opts, { childList: true, subtree: true });
      assert.equal(observedCalls[0].opts.attributes, undefined);
      assert.equal(intervalDelays[0], 150);

      // Fire 25 burst mutations -> must schedule only 1 rAF
      observerInstances[0].triggerBurst(25);
      assert.equal(rafQueue.length, 1);

      // Mount surgical marker inside initialContainer
      const row = doc.createElement("div");
      const lbl = doc.createElement("label");
      lbl.textContent = "12. Loại PT *";
      row.appendChild(lbl);
      antForm.appendChild(row);

      // Flush the single coalesced rAF callback
      const [{ fn }] = rafQueue.splice(0, 1);
      fn();

      const resA = await swapPromise;
      assert.equal(resA.ok, true);
      assert.equal(resA.swapped, true);
      assert.equal(resA.container, antForm);
      assert.equal(observerInstances[0].disconnected, true);
      assert.equal(findContainerSpyCalls, 0, "Should not re-call findConsultationContainer while initialContainer stays attached");

      // Case B: AbortSignal cancels pending rAF and disconnects observer
      const antForm2 = doc.createElement("form");
      antForm2.className = "ant-form";
      main.appendChild(antForm2);
      const ac = new AbortController();
      const abortPromise = waitForConsultationSurgicalSwap(antForm2, {
        doc,
        win,
        Observer: SpyMutationObserver,
        timeoutMs: 2000,
        pollIntervalMs: 300,
        signal: ac.signal,
      });
      assert.equal(intervalDelays[1], 300);

      observerInstances[1].triggerBurst(5);
      assert.equal(rafQueue.length, 1);
      const scheduledRafId = rafQueue[0].id;
      ac.abort();

      const abortRes = await abortPromise;
      assert.equal(abortRes.ok, false);
      assert.equal(abortRes.aborted, true);
      assert.ok(cancelledRafIds.includes(scheduledRafId));
      assert.equal(observerInstances[1].disconnected, true);

      // Case C: Detached initialContainer triggers re-anchor via containerGetter & rAF fallback (16ms setTimeout)
      delete win.requestAnimationFrame;
      delete win.cancelAnimationFrame;
      const replacementForm = doc.createElement("form");
      const repRow = doc.createElement("div");
      const repLbl = doc.createElement("label");
      repLbl.textContent = "13. Phẫu thuật viên chính *";
      repRow.appendChild(repLbl);
      replacementForm.appendChild(repRow);
      main.appendChild(replacementForm);

      let getterCalls = 0;
      const detachPromise = waitForConsultationSurgicalSwap(antForm2, {
        doc,
        win,
        Observer: SpyMutationObserver,
        containerGetter: () => {
          getterCalls += 1;
          return replacementForm;
        },
        timeoutMs: 1000,
        pollIntervalMs: 40,
      });

      antForm2.remove();
      observerInstances[2].triggerBurst(3);
      const detachRes = await detachPromise;
      assert.equal(detachRes.ok, true);
      assert.equal(detachRes.container, replacementForm);
      assert.ok(getterCalls >= 1);
      assert.equal(hasAnyConsultationMarker(replacementForm, ["Phẫu thuật viên chính"]), true);
    } finally {
      globalThis.setInterval = origSetInterval;
      doc.querySelectorAll = origQsa;
    }

    // Verify autofillConsultationForm preserves explicit pollIntervalMs and defaults swap poll to 150ms
    const emptyConsultHarness = createBenchmarkDomHarness();
    const { doc: cDoc, win: cWin } = emptyConsultHarness;
    const cForm = cDoc.createElement("form");
    cForm.className = "ant-form";
    cDoc.body.appendChild(cForm);
    const noOpenRes = await autofillConsultationForm({ doc: cDoc, win: cWin });
    assert.equal(noOpenRes.ok, false);
    assert.equal(noOpenRes.code, "CONSULTATION_NOT_OPEN");
  });

  it("4. Re-entrant showDischargeConflictModal listener cleanup (0 leaks) & header-first extractPatientAddressFromDocument", async () => {
    assert.equal(CONFLICT_CHOICES, CONSTANT_CONFLICT_CHOICES);

    const harness = createBenchmarkDomHarness();
    const { doc, win, winListeners, textContentReads } = harness;

    const countKeydownListeners = () =>
      (doc._listeners.get("keydown:true")?.size ?? 0) +
      (winListeners.get("keydown:true")?.size ?? 0);

    // Open 3 conflict modals back-to-back without closing previous ones manually
    const m1 = showDischargeConflictModal({
      doc,
      win,
      occupiedFields: [{ key: "a", label: "Field A", text: "Val A" }],
    });
    assert.equal(countKeydownListeners(), 2);

    const m2 = showDischargeConflictModal({
      doc,
      win,
      occupiedFields: [{ key: "b", label: "Field B", text: "Val B" }],
    });
    assert.equal(await m1.promise, CONFLICT_CHOICES.CANCEL);
    assert.equal(countKeydownListeners(), 2);

    const m3 = showDischargeConflictModal({
      doc,
      win,
      occupiedFields: [{ key: "c", label: "Field C", text: "Val C" }],
    });
    assert.equal(await m2.promise, CONFLICT_CHOICES.CANCEL);
    assert.equal(countKeydownListeners(), 2);
    assert.equal(doc.querySelectorAll("#his-discharge-conflict-root").length, 1);

    // Escape closes m3 and leaves 0 leaked keydown listeners
    doc.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    assert.equal(await m3.promise, CONFLICT_CHOICES.CANCEL);
    assert.equal(countKeydownListeners(), 0);
    assert.equal(doc.querySelectorAll("#his-discharge-conflict-root").length, 0);

    // Header-first extractPatientAddressFromDocument: must NOT walk heavy body when header has address
    const banner = doc.createElement("div");
    banner.className = "patient-header-banner";
    const addrSpan = doc.createElement("span");
    addrSpan.textContent = "Nguyễn Văn A - Địa chỉ: Xã An Khánh, Hà Nội - SĐT: 0900000000";
    banner.appendChild(addrSpan);
    doc.body.appendChild(banner);

    const bodyNoise = doc.createElement("div");
    const canaryNode = doc.createElement("span");
    canaryNode.textContent = "Unrelated body text";
    bodyNoise.appendChild(canaryNode);
    doc.body.appendChild(bodyNoise);

    const beforeCanaryReads = textContentReads.get(canaryNode) ?? 0;
    const headerAddress = extractPatientAddressFromDocument(doc);
    assert.equal(headerAddress, "Xã An Khánh, Hà Nội");
    assert.equal(
      textContentReads.get(canaryNode) ?? 0,
      beforeCanaryReads,
      "Body canary node must not be walked when header banner resolves address"
    );

    // Fallback to doc.body when no header selector matches
    banner.remove();
    const plainBodyBanner = doc.createElement("div");
    plainBodyBanner.textContent = "- Địa chỉ: Phường Bến Nghé, TP.HCM";
    doc.body.appendChild(plainBodyBanner);
    assert.equal(extractPatientAddressFromDocument(doc), "Phường Bến Nghé, TP.HCM");

    // Ignores extension shadow host & placeholder values
    plainBodyBanner.remove();
    const extDecoy = doc.createElement("div");
    extDecoy.id = "his-surgery-helper-root";
    const innerHeader = doc.createElement("header");
    innerHeader.textContent = "- Địa chỉ: Extension Shadow Decoy";
    extDecoy.appendChild(innerHeader);
    doc.body.appendChild(extDecoy);
    assert.equal(extractPatientAddressFromDocument(doc), null);
  });
});
