import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  STORAGE_KEYS,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import {
  DISCHARGE_ADVICE_TEXT,
  DISCHARGE_FIELD_SPECS,
  DISCHARGE_STATUS_TEXT,
  FOLLOWUP_ROOM_TEXT,
  FOLLOWUP_TYPE_TEXT,
  PATIENT_CONDITION_TEXT,
  TREATMENT_RESULT_TEXT,
} from "../src/shared/discharge-domain.js";
import { initContentApp } from "../src/content/content-main.js";
import { showDischargeConflictModal, CONFLICT_CHOICES } from "../src/content/discharge-conflict-modal.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");

const flushMicrotasks = () => new Promise((r) => setTimeout(r, 0));

function createTrackedLocalStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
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

  const storage = {
    async get(keys) {
      if (keys == null) return Object.fromEntries(store.entries());
      const list = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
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
        storageOnChanged.emit(changes, "local");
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
        storageOnChanged.emit(changes, "local");
      }
    },
  };

  return { storage, storageOnChanged, store };
}

/**
 * Unified DOM + ShadowRoot + AntD v4 modal + Window/Clipboard stub harness.
 */
function createUiDomHarness(initialHref = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`) {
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

  function createElement(tagName, ownerDocument) {
    const listeners = new Map();
    const captureListeners = new Map();
    const attributes = new Map();
    const children = [];
    let text = "";
    let htmlMarkup = "";
    let parentNode = null;
    let shadowRoot = null;
    let id = "";
    let className = "";
    let value = "";

    const classList = {
      contains(cls) {
        return className.split(/\s+/).filter(Boolean).includes(cls);
      },
      add(...tokens) {
        const set = new Set(className.split(/\s+/).filter(Boolean));
        for (const t of tokens) set.add(t);
        className = [...set].join(" ");
      },
      remove(...tokens) {
        const drop = new Set(tokens);
        className = className
          .split(/\s+/)
          .filter((c) => c && !drop.has(c))
          .join(" ");
      },
    };

    const el = {
      tagName: String(tagName).toUpperCase(),
      ownerDocument,
      style: {},
      hidden: false,
      disabled: false,
      readOnly: false,
      type: "",
      title: "",
      tabIndex: 0,
      selected: false,
      classList,
      get id() {
        return id;
      },
      set id(v) {
        id = String(v);
        attributes.set("id", id);
      },
      get className() {
        return className;
      },
      set className(v) {
        className = String(v ?? "");
      },
      get value() {
        if (el.tagName === "SELECT" && !value && children.length > 0) {
          const selectedOpt = children.find((c) => c.selected) ?? children[0];
          return selectedOpt?.value ?? "";
        }
        return value;
      },
      set value(v) {
        value = String(v ?? "");
        if (el.tagName === "SELECT") {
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
      get parentNode() {
        return parentNode;
      },
      get parentElement() {
        return parentNode && parentNode.tagName !== "#SHADOW-ROOT" ? parentNode : null;
      },
      get nextElementSibling() {
        if (!parentNode) return null;
        const idx = parentNode.children.indexOf(el);
        return idx >= 0 ? parentNode.children[idx + 1] ?? null : null;
      },
      get shadowRoot() {
        return shadowRoot;
      },
      get textContent() {
        if (children.length === 0) return text;
        return text + children.map((c) => c.textContent).join("");
      },
      set textContent(v) {
        children.length = 0;
        htmlMarkup = "";
        text = String(v ?? "");
      },
      get innerHTML() {
        return htmlMarkup || el.textContent;
      },
      set innerHTML(v) {
        children.length = 0;
        htmlMarkup = String(v ?? "");
        text = htmlMarkup.replace(/<[^>]+>/g, "");
      },
      setAttribute(name, val) {
        attributes.set(name, String(val));
        if (name === "id") id = String(val);
        if (name === "class") className = String(val);
      },
      getAttribute(name) {
        if (name === "title" && el.title && !attributes.has("title")) return el.title;
        return attributes.get(name) ?? null;
      },
      appendChild(child) {
        if (child.parentNode && child.parentNode !== el) {
          child.parentNode.removeChild(child);
        }
        child._setParent(el);
        children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = children.indexOf(child);
        if (idx !== -1) {
          children.splice(idx, 1);
          child._setParent(null);
        }
        return child;
      },
      remove() {
        if (parentNode) parentNode.removeChild(el);
      },
      _setParent(p) {
        parentNode = p;
      },
      attachShadow(opts) {
        assert.equal(opts?.mode, "open");
        shadowRoot = createElement("#shadow-root", ownerDocument);
        shadowRoot.mode = opts.mode;
        return shadowRoot;
      },
      addEventListener(type, fn, capture = false) {
        const map = capture ? captureListeners : listeners;
        if (!map.has(type)) map.set(type, new Set());
        map.get(type).add(fn);
      },
      removeEventListener(type, fn, capture = false) {
        const map = capture ? captureListeners : listeners;
        map.get(type)?.delete(fn);
      },
      dispatchEvent(event) {
        if (!event.target) event.target = el;
        const chain = [];
        let cur = el;
        while (cur) {
          chain.unshift(cur);
          cur = cur.parentNode;
        }
        for (const node of chain) {
          for (const fn of node._getListeners(event.type, true)) {
            fn(event);
          }
        }
        for (const fn of el._getListeners(event.type, false)) {
          fn(event);
        }
        if (event.bubbles) {
          let up = el.parentNode;
          while (up && !event._propagationStopped) {
            for (const fn of up._getListeners(event.type, false)) {
              fn(event);
            }
            up = up.parentNode;
          }
        }
        return !event.defaultPrevented;
      },
      _getListeners(type, capture) {
        return capture ? captureListeners.get(type) ?? [] : listeners.get(type) ?? [];
      },
      click() {
        if (el.disabled) return;
        el.dispatchEvent(new StubMouseEvent("click", { bubbles: true, cancelable: true }));
      },
      focus() {
        activeElement = el;
      },
      blur() {
        if (activeElement === el) activeElement = null;
        el.dispatchEvent(new StubFocusEvent("blur", { bubbles: false }));
      },
      select() {
        el._selected = true;
      },
      setSelectionRange(start, end) {
        el._selectionRange = [start, end];
      },
      closest(selector) {
        let cur = el;
        while (cur) {
          if (matchesSimpleSelector(cur, selector)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(selector) {
        return el.querySelectorAll(selector)[0] ?? null;
      },
      querySelectorAll(selector) {
        const out = [];
        const walk = (node) => {
          for (const child of node.children ?? []) {
            if (matchesSimpleSelector(child, selector)) out.push(child);
            walk(child);
          }
        };
        walk(el);
        return out;
      },
      queryAll(predicate) {
        const out = [];
        const walk = (node) => {
          if (predicate(node)) out.push(node);
          for (const child of node.children ?? []) walk(child);
        };
        walk(el);
        return out;
      },
    };
    return el;
  }

  const docListeners = new Map();
  const docCaptureListeners = new Map();

  const doc = {
    get activeElement() {
      return activeElement;
    },
    set activeElement(v) {
      activeElement = v;
    },
    body: null,
    documentElement: null,
    createElement(tag) {
      return createElement(tag, doc);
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
    querySelector(selector) {
      return doc.documentElement.querySelector(selector);
    },
    querySelectorAll(selector) {
      return doc.documentElement.querySelectorAll(selector);
    },
    addEventListener(type, fn, capture = false) {
      const map = capture ? docCaptureListeners : docListeners;
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
    },
    removeEventListener(type, fn, capture = false) {
      const map = capture ? docCaptureListeners : docListeners;
      map.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const fn of docCaptureListeners.get(event.type) ?? []) fn(event);
      for (const fn of docListeners.get(event.type) ?? []) fn(event);
      return !event.defaultPrevented;
    },
    createRange() {
      return {
        selectNodeContents() {},
        deleteContents() {},
        createContextualFragment(html) {
          const frag = createElement("#fragment", doc);
          frag.innerHTML = html;
          return frag;
        },
        insertNode() {},
      };
    },
    execCommand(command, _ui, arg) {
      execCalls.push({ command, arg, activeTag: activeElement?.tagName, value: activeElement?.value });
      if (command === "insertHTML" && activeElement) {
        activeElement.innerHTML = arg;
        return true;
      }
      if (command === "insertText" && activeElement) {
        activeElement.textContent = arg;
        return true;
      }
      return true;
    },
    _execCalls: execCalls,
  };

  doc.documentElement = createElement("html", doc);
  doc.body = createElement("body", doc);
  doc.documentElement.appendChild(doc.body);

  const navListeners = new Map();
  const winListeners = new Map();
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
    getSelection() {
      return { removeAllRanges() {}, addRange() {} };
    },
    getComputedStyle(el) {
      return el.style ?? {};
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
    addEventListener(type, fn, capture = false) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn, capture = false) {
      winListeners.get(type)?.delete(fn);
    },
    dispatch(type, eventObj = { type }) {
      for (const fn of winListeners.get(type) ?? []) fn(eventObj);
    },
  };

  return { doc, win, StubKeyboardEvent };
}

/**
 * Mounts an AntD v4 "Thông tin ra viện" modal with all 13 target controls into `doc.body`.
 */
function mountDischargeModal(doc, { prefilled = {}, otherSectionExpanded = false } = {}) {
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

  const controls = {};
  const selectCatalogs = {
    tinhTrangRaVien: [DISCHARGE_STATUS_TEXT, "Chuyển viện", "Xin về"],
    ketQuaDieuTri: ["Khỏi", TREATMENT_RESULT_TEXT, "Không thay đổi"],
    phongHenKham: [FOLLOWUP_ROOM_TEXT, "B012.LS10 - PHÒNG KHÁM NỘI"],
    loaiHenKham: [FOLLOWUP_TYPE_TEXT, "Khám mới"],
    tenTruongKhoa: ["VD01207 - Vũ Văn Cường", "VD01772 - Vũ Văn Cường (B)", "VD01500 - Nguyễn Văn A"],
    thuTruongDonVi: ["VD01207 - Vũ Văn Cường", "VD01500 - Nguyễn Văn A"],
  };

  let activeDropdown = null;

  function makeSelect(spec) {
    const isMulti = spec.controlType === "select-multiple";
    const select = doc.createElement("div");
    select.className = isMulti
      ? "ant-select ant-select-multiple ant-select-show-search"
      : "ant-select ant-select-single ant-select-show-search";
    const selector = doc.createElement("div");
    selector.className = "ant-select-selector";
    const searchWrap = doc.createElement("span");
    searchWrap.className = "ant-select-selection-search";
    const input = doc.createElement("input");
    input.className = "ant-select-selection-search-input";
    const listboxId = `rc_select_${spec.key}`;
    input.setAttribute("aria-controls", listboxId);
    searchWrap.appendChild(input);
    selector.appendChild(searchWrap);
    select.appendChild(selector);

    const setSingleSelection = (labelText) => {
      for (const existing of selector.querySelectorAll(".ant-select-selection-item")) {
        existing.remove();
      }
      if (labelText) {
        const item = doc.createElement("span");
        item.className = "ant-select-selection-item";
        item.title = labelText;
        item.textContent = labelText;
        selector.appendChild(item);
      }
    };

    const addMultiTag = (labelText) => {
      const existing = selector
        .querySelectorAll(".ant-select-selection-item")
        .some((i) => i.textContent === labelText);
      if (existing) return;
      const item = doc.createElement("span");
      item.className = "ant-select-selection-item";
      const content = doc.createElement("span");
      content.className = "ant-select-selection-item-content";
      content.textContent = labelText;
      const removeBtn = doc.createElement("span");
      removeBtn.className = "ant-select-selection-item-remove";
      removeBtn.textContent = "×";
      removeBtn.addEventListener("click", () => item.remove());
      item.appendChild(content);
      item.appendChild(removeBtn);
      selector.appendChild(item);
    };

    if (prefilled[spec.key]) {
      if (isMulti) addMultiTag(prefilled[spec.key]);
      else setSingleSelection(prefilled[spec.key]);
    }

    const renderDropdown = (filterText = "") => {
      if (activeDropdown && activeDropdown !== dropdown) {
        activeDropdown.classList.add("ant-select-dropdown-hidden");
      }
      dropdown.classList.remove("ant-select-dropdown-hidden");
      activeDropdown = dropdown;
      const listHolder = dropdown.querySelector(".rc-virtual-list-holder-inner");
      while (listHolder.firstChild) listHolder.removeChild(listHolder.firstChild);

      const q = filterText.trim().toLowerCase();
      const options = (selectCatalogs[spec.key] ?? []).filter(
        (opt) => !q || opt.toLowerCase().includes(q)
      );
      for (const optLabel of options) {
        const opt = doc.createElement("div");
        opt.className = "ant-select-item ant-select-item-option";
        opt.title = optLabel;
        const optContent = doc.createElement("div");
        optContent.className = "ant-select-item-option-content";
        optContent.textContent = optLabel;
        opt.appendChild(optContent);
        opt.addEventListener("click", () => {
          if (isMulti) {
            addMultiTag(optLabel);
          } else {
            setSingleSelection(optLabel);
            dropdown.classList.add("ant-select-dropdown-hidden");
          }
        });
        listHolder.appendChild(opt);
      }
    };

    const dropdown = doc.createElement("div");
    dropdown.className = "ant-select-dropdown ant-select-dropdown-hidden";
    const listbox = doc.createElement("div");
    listbox.id = listboxId;
    listbox.setAttribute("role", "listbox");
    const virtualList = doc.createElement("div");
    virtualList.className = "rc-virtual-list";
    const holderInner = doc.createElement("div");
    holderInner.className = "rc-virtual-list-holder-inner";
    virtualList.appendChild(holderInner);
    dropdown.appendChild(listbox);
    dropdown.appendChild(virtualList);
    doc.body.appendChild(dropdown);

    selector.addEventListener("mousedown", () => renderDropdown(input.value));
    input.addEventListener("input", () => renderDropdown(input.value));
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowDown") renderDropdown(input.value);
      if (ev.key === "Escape") dropdown.classList.add("ant-select-dropdown-hidden");
    });

    return select;
  }

  let otherContent = null;
  const collapseItem = doc.createElement("div");
  collapseItem.className = otherSectionExpanded
    ? "ant-collapse-item ant-collapse-item-active"
    : "ant-collapse-item";
  const collapseHeader = doc.createElement("div");
  collapseHeader.className = "ant-collapse-header";
  collapseHeader.setAttribute("aria-expanded", otherSectionExpanded ? "true" : "false");
  collapseHeader.textContent = "Thông tin khác";
  otherContent = doc.createElement("div");
  otherContent.className = otherSectionExpanded
    ? "ant-collapse-content ant-collapse-content-active"
    : "ant-collapse-content ant-collapse-content-inactive";
  collapseHeader.addEventListener("click", () => {
    collapseHeader.setAttribute("aria-expanded", "true");
    collapseItem.classList.add("ant-collapse-item-active");
    otherContent.classList.remove("ant-collapse-content-inactive");
  });
  collapseItem.appendChild(collapseHeader);
  collapseItem.appendChild(otherContent);

  for (const spec of DISCHARGE_FIELD_SPECS) {
    const row = doc.createElement("div");
    row.className = "field-row";
    const label = doc.createElement("div");
    label.className = "field-label-node";
    label.textContent = spec.label;
    row.appendChild(label);

    let ctrl;
    if (spec.controlType === "textarea") {
      ctrl = doc.createElement("textarea");
      ctrl.className = "ant-input input_custom";
      ctrl.value = prefilled[spec.key] ?? "";
    } else if (spec.controlType === "autocomplete-textarea") {
      const wrap = doc.createElement("div");
      wrap.className = "ant-select ant-select-auto-complete";
      wrap.id = "rc_select_dup";
      ctrl = doc.createElement("textarea");
      ctrl.id = "rc_select_dup";
      ctrl.className = "ant-input ant-select-selection-search-input input_custom";
      ctrl.value = prefilled[spec.key] ?? "";
      wrap.appendChild(ctrl);
      row.appendChild(wrap);
      controls[spec.key] = ctrl;
      body.appendChild(row);
      continue;
    } else if (spec.controlType === "contenteditable") {
      ctrl = doc.createElement("div");
      ctrl.className = "input_custom";
      ctrl.setAttribute("contenteditable", "true");
      if (prefilled[spec.key]) {
        ctrl.textContent = prefilled[spec.key];
      }
    } else if (spec.controlType === "dateTime") {
      const picker = doc.createElement("div");
      picker.className = "ant-picker";
      const pickerInputWrap = doc.createElement("div");
      pickerInputWrap.className = "ant-picker-input";
      ctrl = doc.createElement("input");
      ctrl.value = prefilled[spec.key] ?? "";
      pickerInputWrap.appendChild(ctrl);
      picker.appendChild(pickerInputWrap);
      row.appendChild(picker);
      controls[spec.key] = ctrl;
      body.appendChild(row);
      continue;
    } else {
      ctrl = makeSelect(spec);
    }

    row.appendChild(ctrl);
    controls[spec.key] = ctrl;
    if (spec.section === "Thông tin khác") {
      otherContent.appendChild(row);
    } else {
      body.appendChild(row);
    }
  }
  body.appendChild(collapseItem);

  return { modalWrap, controls };
}

function createPopupDomFromHtml() {
  const html = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
  const { doc, win } = createUiDomHarness();
  const idMatches = [...html.matchAll(/<([a-zA-Z0-9-]+)\b([^>]*\bid="([^"]+)"[^>]*)>/g)];

  for (const match of idMatches) {
    const tag = match[1].toLowerCase();
    const attrs = match[2];
    const id = match[3];
    const el = doc.createElement(tag);
    el.id = id;
    if (/\bhidden\b/.test(attrs)) el.hidden = true;
    if (/\bdisabled\b/.test(attrs)) el.disabled = true;
    const ariaPressed = attrs.match(/\baria-pressed="(true|false)"/);
    if (ariaPressed) el.setAttribute("aria-pressed", ariaPressed[1]);
    doc.body.appendChild(el);
  }

  return { doc, win, html };
}

describe("Phase 03: Unified Floating Widget, Popup UX, Settings & Conflict Modal", () => {
  it("1. Floating Widget + Content App: two-step preview without DOM mutation, [Lưng | Cổ] reset on patient switch, missing-modal & missing-chanDoan guards", async () => {
    const { doc, win } = createUiDomHarness(
      `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`
    );
    const { storage, storageOnChanged } = createTrackedLocalStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        templateCase: TEMPLATE_CASES.LUNG,
        doctorCode: "VD01207",
        doctorName: "Vũ Văn Cường",
      },
    });
    const { controls } = mountDischargeModal(doc);

    const runtime = {
      id: "ext-phase03-id",
      onMessage: { addListener() {}, removeListener() {} },
      async sendMessage(msg) {
        if (msg.type === MESSAGE_TYPES.GET_LATEST_SURGERY) {
          if (msg.nbDotDieuTriId === "582732") {
            return {
              ok: true,
              data: {
                chanDoan: "Thoát vị đĩa đệm L4L5",
                tenDichVu: "Lấy nhân đệm qua đường sau",
                source: "xml",
              },
            };
          }
          return {
            ok: true,
            data: {
              chanDoan: null,
              tenDichVu: "Phẫu thuật chưa ký XML",
              source: "phieu_in_fallback",
            },
          };
        }
        return { ok: false };
      },
    };

    const cleanup = initContentApp({
      doc,
      win,
      nav: {},
      runtime,
      storage,
      storageOnChanged,
      autofillDeps: { sleep: async () => {}, timeoutMs: 200, pollIntervalMs: 1 },
    });
    await flushMicrotasks();

    const host = doc.getElementById("his-surgery-helper-root");
    const fabBtn = host.shadowRoot.queryAll((el) => el.className === "fab-btn")[0];

    // Step 1: Preview ("PT mới nhất") must NOT mutate any HIS modal fields
    fabBtn.click();
    await flushMicrotasks();
    assert.equal(controls.chanDoanRaVienMoTa.value, "");
    assert.equal(controls.quaTrinhBenhLy.textContent, "");

    // Switch quick toggle to "Cổ" for current patient (without modifying saved settings)
    const coBtn = host.shadowRoot.queryAll((el) => el.getAttribute?.("data-case") === "co")[0];
    const lungBtn = host.shadowRoot.queryAll((el) => el.getAttribute?.("data-case") === "lung")[0];
    coBtn.click();
    assert.equal(coBtn.getAttribute("aria-pressed"), "true");
    assert.equal(lungBtn.getAttribute("aria-pressed"), "false");

    const storedAfterToggle = await storage.get(STORAGE_KEYS.DISCHARGE_SETTINGS);
    assert.equal(storedAfterToggle[STORAGE_KEYS.DISCHARGE_SETTINGS].templateCase, "lung");

    // Step 2: Click "Điền thông tin ra viện" when modal is empty -> fills all 13 fields with "Cổ" template
    const autofillBtn = host.shadowRoot.queryAll((el) => el.className === "autofill-btn")[0];
    assert.equal(autofillBtn.disabled, false);
    autofillBtn.click();
    await flushMicrotasks();
    await flushMicrotasks();

    assert.equal(controls.chanDoanRaVienMoTa.value, "Thoát vị đĩa đệm L4L5");
    assert.equal(controls.phuongPhapDieuTri.textContent, "Lấy nhân đệm qua đường sau");
    assert.ok(controls.quaTrinhBenhLy.innerHTML.startsWith("<b>"));
    assert.ok(controls.quaTrinhBenhLy.textContent.includes("đau cột sống cổ nhiều"));
    assert.ok(controls.quaTrinhBenhLy.textContent.includes("đỡ đau cổ"));
    assert.equal(controls.loiDanBacSi.value, DISCHARGE_ADVICE_TEXT);
    assert.equal(controls.tinhTrangNguoiBenh.textContent, PATIENT_CONDITION_TEXT);
    assert.ok(controls.huongDieuTri.innerHTML.startsWith("<b>"));
    assert.equal(
      controls.tenTruongKhoa.querySelector(".ant-select-selection-item").textContent,
      "VD01207 - Vũ Văn Cường"
    );

    const statusSlot = host.shadowRoot.queryAll((el) => el.className === "autofill-status-slot")[0];
    assert.ok(statusSlot.textContent.includes("Đã điền thành công 14 trường"));

    // Patient switch resets [Lưng | Cổ] back to saved Settings default ("lung"), and fallback disables autofill
    win.location.href = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582799`;
    win.navigation.dispatch("navigatesuccess");
    fabBtn.click();
    await flushMicrotasks();

    const lungBtnP2 = host.shadowRoot.queryAll((el) => el.getAttribute?.("data-case") === "lung")[0];
    const autofillBtnP2 = host.shadowRoot.queryAll((el) => el.className === "autofill-btn")[0];
    assert.equal(lungBtnP2.getAttribute("aria-pressed"), "true");
    assert.equal(autofillBtnP2.disabled, true);
    assert.ok(host.shadowRoot.textContent.includes("Thiếu Chẩn đoán sau phẫu thuật"));

    // Missing modal reminder when modal is hidden/closed
    controls.chanDoanRaVienMoTa.value = "";
    win.location.href = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`;
    win.navigation.dispatch("navigatesuccess");
    doc.querySelector(".ant-modal-wrap").style.display = "none";
    fabBtn.click();
    await flushMicrotasks();
    host.shadowRoot.queryAll((el) => el.className === "autofill-btn")[0].click();
    await flushMicrotasks();
    assert.ok(host.shadowRoot.textContent.includes("Vui lòng mở cửa sổ Thông tin ra viện trước khi điền"));

    cleanup();
  });

  it("2. Conflict confirmation modal in Shadow DOM: high z-index, Escape cancel, FILL_EMPTY_ONLY, and OVERWRITE_ALL", async () => {
    const { doc, win, StubKeyboardEvent } = createUiDomHarness();
    const { storage, storageOnChanged } = createTrackedLocalStorage();
    const { controls } = mountDischargeModal(doc, {
      prefilled: {
        chanDoanRaVienMoTa: "Chẩn đoán đã nhập tay <script>alert(1)</script>",
        phongHenKham: "B012.LS10 - PHÒNG KHÁM NỘI",
      },
    });

    const runtime = {
      id: "ext-phase03-id",
      onMessage: { addListener() {}, removeListener() {} },
      async sendMessage() {
        return {
          ok: true,
          data: {
            chanDoan: "Trượt đốt sống L5S1",
            tenDichVu: "Cố định cột sống TLIF",
            source: "xml",
          },
        };
      },
    };

    const cleanup = initContentApp({
      doc,
      win,
      nav: {},
      runtime,
      storage,
      storageOnChanged,
      autofillDeps: { sleep: async () => {}, timeoutMs: 200, pollIntervalMs: 1 },
    });
    await flushMicrotasks();

    const host = doc.getElementById("his-surgery-helper-root");
    host.shadowRoot.queryAll((el) => el.className === "fab-btn")[0].click();
    await flushMicrotasks();

    const autofillBtn = host.shadowRoot.queryAll((el) => el.className === "autofill-btn")[0];

    // Branch A: Cancel via Escape key -> no fields modified
    autofillBtn.click();
    await flushMicrotasks();

    let conflictHost = doc.getElementById("his-discharge-conflict-root");
    assert.ok(conflictHost, "Conflict modal Shadow DOM host must mount");
    const conflictStyle = conflictHost.shadowRoot.queryAll((el) => el.tagName === "STYLE")[0];
    assert.ok(conflictStyle.textContent.includes("2147483647"), "Must stack at max safe z-index 2147483647");
    const dialogEl = conflictHost.shadowRoot.querySelector('[role="dialog"]');
    assert.equal(dialogEl.getAttribute("aria-modal"), "true");
    // XSS safety: angle brackets rendered strictly via textContent
    assert.ok(conflictHost.shadowRoot.textContent.includes("<script>alert(1)</script>"));
    assert.equal(conflictHost.shadowRoot.querySelectorAll("script").length, 0);

    doc.dispatchEvent(new StubKeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    await flushMicrotasks();
    assert.equal(doc.getElementById("his-discharge-conflict-root"), null);
    assert.equal(controls.chanDoanRaVienMoTa.value, "Chẩn đoán đã nhập tay <script>alert(1)</script>");
    assert.equal(controls.phuongPhapDieuTri.textContent, "");

    // Branch B: "Chỉ điền vào ô đang trống" -> preserves 2 occupied fields, fills remaining 11
    autofillBtn.click();
    await flushMicrotasks();
    conflictHost = doc.getElementById("his-discharge-conflict-root");
    const fillEmptyBtn = conflictHost.shadowRoot.querySelector(
      `[data-choice="${CONFLICT_CHOICES.FILL_EMPTY_ONLY}"]`
    );
    fillEmptyBtn.click();
    await flushMicrotasks();
    await flushMicrotasks();

    assert.equal(controls.chanDoanRaVienMoTa.value, "Chẩn đoán đã nhập tay <script>alert(1)</script>");
    assert.equal(
      controls.phongHenKham.querySelector(".ant-select-selection-item-content").textContent,
      "B012.LS10 - PHÒNG KHÁM NỘI"
    );
    assert.equal(controls.phuongPhapDieuTri.textContent, "Cố định cột sống TLIF");
    assert.ok(host.shadowRoot.textContent.includes("giữ nguyên 2 ô đã có"));

    // Branch C: "Ghi đè tất cả" -> replaces occupied fields cleanly
    autofillBtn.click();
    await flushMicrotasks();
    conflictHost = doc.getElementById("his-discharge-conflict-root");
    const overwriteBtn = conflictHost.shadowRoot.querySelector(
      `[data-choice="${CONFLICT_CHOICES.OVERWRITE_ALL}"]`
    );
    overwriteBtn.click();
    await flushMicrotasks();
    await flushMicrotasks();

    assert.equal(controls.chanDoanRaVienMoTa.value, "Trượt đốt sống L5S1");
    assert.equal(
      controls.phongHenKham.querySelector(".ant-select-selection-item-content").textContent,
      FOLLOWUP_ROOM_TEXT
    );
    assert.equal(
      controls.loaiHenKham.querySelector(".ant-select-selection-item").textContent,
      FOLLOWUP_TYPE_TEXT
    );

    cleanup();
  });

  it("3. Invalidated extension context shows F5 reload guidance cleanly", async () => {
    const { doc, win } = createUiDomHarness();
    const { storage, storageOnChanged } = createTrackedLocalStorage();
    mountDischargeModal(doc);

    // Simulate orphaned content script where chrome.runtime.id became undefined after extension reload
    const invalidatedRuntime = {
      id: undefined,
      sendMessage() {
        throw new Error("Extension context invalidated.");
      },
    };

    const cleanup = initContentApp({
      doc,
      win,
      nav: {},
      runtime: invalidatedRuntime,
      storage,
      storageOnChanged,
    });
    await flushMicrotasks();

    const host = doc.getElementById("his-surgery-helper-root");
    host.shadowRoot.queryAll((el) => el.className === "fab-btn")[0].click();
    await flushMicrotasks();

    assert.ok(host.shadowRoot.textContent.includes("Extension vừa được cập nhật. Vui lòng F5 tải lại trang HIS"));
    cleanup();
  });

  it("4. Toolbar Popup + Settings lifecycle, staff filtering, chrome.storage.onChanged live sync, and tab error handling", async () => {
    const { storage, storageOnChanged } = createTrackedLocalStorage();
    const { doc: hisDoc, win: hisWin } = createUiDomHarness();
    const { controls } = mountDischargeModal(hisDoc);

    // Boot Content App with real storage + onMessage bridge
    let contentOnMessageListener = null;
    const contentRuntime = {
      id: "ext-phase03-id",
      onMessage: {
        addListener(fn) {
          contentOnMessageListener = fn;
        },
        removeListener() {
          contentOnMessageListener = null;
        },
      },
      async sendMessage(msg) {
        if (msg.type === MESSAGE_TYPES.GET_LATEST_SURGERY) {
          return {
            ok: true,
            data: { chanDoan: "Xẹp đốt sống D12", tenDichVu: "Bơm xi măng thân đốt", source: "xml" },
          };
        }
        return { ok: false };
      },
    };

    const cleanupContent = initContentApp({
      doc: hisDoc,
      win: hisWin,
      nav: {},
      runtime: contentRuntime,
      storage,
      storageOnChanged,
      autofillDeps: { sleep: async () => {}, timeoutMs: 200, pollIntervalMs: 1 },
    });
    await flushMicrotasks();

    // Boot Popup
    const { doc: popupDoc, win: popupWin, html: popupHtml } = createPopupDomFromHtml();
    // Strict MV3 CSP check on popup.html
    assert.match(popupHtml, /<script\s+type="module"\s+src="popup\.js"><\/script>/);
    assert.doesNotMatch(popupHtml, /<script(?![^>]*src=)[^>]*>/i);
    assert.doesNotMatch(popupHtml, /\son[a-z]+\s*=/i);

    let nextSurgeryResponse = {
      ok: true,
      data: { chanDoan: "Xẹp đốt sống D12", tenDichVu: "Bơm xi măng thân đốt", source: "xml" },
    };
    const popupRuntime = {
      id: "ext-phase03-id",
      lastError: null,
      async sendMessage(msg) {
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return { ok: true, hasToken: true, tokenCapturedAt: Date.now() };
        }
        if (msg.type === MESSAGE_TYPES.GET_STAFF_DIRECTORY) {
          return {
            ok: true,
            data: [
              { id: 1, ma: "VD01207", ten: "Vũ Văn Cường", tenChucVu: "Trưởng khoa", label: "VD01207 - Vũ Văn Cường" },
              { id: 2, ma: "VD01772", ten: "Vũ Văn Cường (B)", tenChucVu: "Bác sĩ", label: "VD01772 - Vũ Văn Cường (B)" },
              { id: 3, ma: "VD01500", ten: "Nguyễn Văn A", tenChucVu: "Phó khoa", label: "VD01500 - Nguyễn Văn A" },
            ],
          };
        }
        if (msg.type === MESSAGE_TYPES.GET_LATEST_SURGERY) {
          return nextSurgeryResponse;
        }
        return { ok: false };
      },
    };

    let tabSendShouldFail = false;
    const tabs = {
      async query() {
        return [{ id: 42, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
      },
      async sendMessage(tabId, message) {
        assert.equal(tabId, 42);
        if (tabSendShouldFail) {
          popupRuntime.lastError = { message: "Could not establish connection. Receiving end does not exist." };
          throw new Error("Could not establish connection. Receiving end does not exist.");
        }
        return new Promise((resolve) => {
          contentOnMessageListener(message, { id: "ext-phase03-id" }, resolve);
        });
      },
    };

    await initPopupApp({
      doc: popupDoc,
      win: popupWin,
      nav: {},
      runtime: popupRuntime,
      tabs,
      storage,
      storageOnChanged,
    });

    // Verify default settings hydrated
    assert.equal(popupDoc.getElementById("case-lung-btn").getAttribute("aria-pressed"), "true");
    assert.equal(popupDoc.getElementById("setting-dept-head-current").textContent, "VD01207 - Vũ Văn Cường");
    assert.equal(popupDoc.getElementById("setting-director-current").textContent, "VD01207 - Vũ Văn Cường");

    // Open Settings, filter staff directory, verify VD01207 vs VD01772 disambiguation, and update defaults
    popupDoc.getElementById("settings-toggle-btn").click();
    await flushMicrotasks();
    assert.equal(popupDoc.getElementById("settings-section").hidden, false);

    const searchInput = popupDoc.getElementById("dept-head-search-input");
    const doctorSelect = popupDoc.getElementById("dept-head-select");
    searchInput.value = "Vũ Văn Cường";
    searchInput.dispatchEvent(new hisWin.Event("input"));
    assert.deepEqual(
      doctorSelect.children.map((o) => o.textContent),
      ["VD01207 - Vũ Văn Cường", "VD01772 - Vũ Văn Cường (B)"]
    );

    // Switch default case to "co" and select VD01500 for Trưởng khoa + Lưu cài đặt
    popupDoc.getElementById("setting-case-co").click();
    await flushMicrotasks();

    searchInput.value = "";
    searchInput.dispatchEvent(new hisWin.Event("input"));
    doctorSelect.value = "VD01500";
    doctorSelect.dispatchEvent(new hisWin.Event("change"));
    popupDoc.getElementById("settings-save-btn").click();
    await flushMicrotasks();

    const stored = await storage.get(STORAGE_KEYS.DISCHARGE_SETTINGS);
    assert.equal(stored[STORAGE_KEYS.DISCHARGE_SETTINGS].templateCase, TEMPLATE_CASES.CO);
    assert.equal(stored[STORAGE_KEYS.DISCHARGE_SETTINGS].departmentHeadCode, "VD01500");
    assert.equal(stored[STORAGE_KEYS.DISCHARGE_SETTINGS].departmentHeadName, "Nguyễn Văn A");

    // Live propagation to Content App without page reload
    const contentHost = hisDoc.getElementById("his-surgery-helper-root");
    contentHost.shadowRoot.queryAll((el) => el.className === "fab-btn")[0].click();
    await flushMicrotasks();
    const contentCoBtn = contentHost.shadowRoot.queryAll((el) => el.getAttribute?.("data-case") === "co")[0];
    assert.equal(contentCoBtn.getAttribute("aria-pressed"), "true");

    // Back to Main View, preview surgery info (preserving Copy buttons)
    popupDoc.getElementById("settings-back-btn").click();
    popupDoc.getElementById("fetch-btn").click();
    await flushMicrotasks();

    const resultSection = popupDoc.getElementById("result-section");
    assert.ok(resultSection.textContent.includes("Xẹp đốt sống D12"));
    assert.equal(resultSection.queryAll((el) => el.className === "copy-btn").length, 2);

    // Click "Điền thông tin ra viện" from Popup -> writes directly to HIS modal using new Settings ("co" + VD01500)
    popupDoc.getElementById("autofill-btn").click();
    await flushMicrotasks();
    await flushMicrotasks();

    assert.equal(controls.chanDoanRaVienMoTa.value, "Xẹp đốt sống D12");
    assert.ok(controls.quaTrinhBenhLy.textContent.includes("đỡ đau cổ"));
    assert.equal(
      controls.tenTruongKhoa.querySelector(".ant-select-selection-item").textContent,
      "VD01500 - Nguyễn Văn A"
    );
    assert.equal(popupDoc.getElementById("autofill-status").hidden, false);
    assert.ok(popupDoc.getElementById("autofill-status").textContent.includes("Đã điền thành công"));

    // Gracefully catch disconnected tab / runtime.lastError
    tabSendShouldFail = true;
    popupDoc.getElementById("autofill-btn").click();
    await flushMicrotasks();
    assert.ok(popupDoc.getElementById("autofill-status").textContent.includes("F5 tải lại trang bệnh nhân"));
    tabSendShouldFail = false;

    // Missing chanDoan in Popup blocks autofill cleanly without messaging tab
    nextSurgeryResponse = {
      ok: true,
      data: { chanDoan: null, tenDichVu: "Phẫu thuật chưa ký", source: "phieu_in_fallback" },
    };
    popupDoc.getElementById("fetch-btn").click();
    await flushMicrotasks();
    popupDoc.getElementById("autofill-btn").click();
    await flushMicrotasks();
    assert.ok(
      popupDoc.getElementById("autofill-status").textContent.includes("Thiếu Chẩn đoán sau phẫu thuật")
    );

    cleanupContent();
  });

  it("5. Popup offline/no-token manual doctor entry, Copy buttons, and Popup [Lưng | Cổ] session switch", async () => {
    const { storage, storageOnChanged } = createTrackedLocalStorage();
    const { doc: popupDoc, win: popupWin } = createPopupDomFromHtml();
    const sentMessages = [];

    const offlineRuntime = {
      id: "ext-phase03-id",
      lastError: null,
      async sendMessage(msg) {
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return { ok: true, hasToken: false, tokenCapturedAt: null };
        }
        if (msg.type === MESSAGE_TYPES.GET_LATEST_SURGERY) {
          return {
            ok: true,
            data: {
              chanDoan: "Thoát vị đĩa đệm <script>xss</script>",
              tenDichVu: "Phẫu thuật cột sống",
              source: "xml",
            },
          };
        }
        return { ok: false, code: "NO_TOKEN" };
      },
    };

    const tabs = {
      async query() {
        return [{ id: 7, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
      },
      async sendMessage(_tabId, msg) {
        sentMessages.push(msg);
        return { ok: true, filledCount: 13, skippedCount: 0, warningCount: 0, warnings: [], message: "Đã điền thành công 13 trường." };
      },
    };

    await initPopupApp({
      doc: popupDoc,
      win: popupWin,
      nav: {},
      runtime: offlineRuntime,
      tabs,
      storage,
      storageOnChanged,
    });

    assert.equal(popupDoc.getElementById("auth-status").textContent, "Chưa có token — hãy F5 trang HIS");
    assert.ok(popupDoc.getElementById("staff-status").textContent.includes("nhập mã nhân viên thủ công"));

    // Manual doctor entry in Settings persists without crashing when offline
    popupDoc.getElementById("settings-toggle-btn").click();
    popupDoc.getElementById("dept-head-code-input").value = "VD01888";
    popupDoc.getElementById("dept-head-name-input").value = "BS. Nguyễn Thủ Công";
    popupDoc.getElementById("settings-save-btn").click();
    await flushMicrotasks();

    const stored = await storage.get(STORAGE_KEYS.DISCHARGE_SETTINGS);
    assert.equal(stored[STORAGE_KEYS.DISCHARGE_SETTINGS].templateCase, TEMPLATE_CASES.LUNG);
    assert.equal(stored[STORAGE_KEYS.DISCHARGE_SETTINGS].departmentHeadCode, "VD01888");
    assert.equal(stored[STORAGE_KEYS.DISCHARGE_SETTINGS].departmentHeadName, "BS. Nguyễn Thủ Công");
    assert.equal(
      popupDoc.getElementById("setting-dept-head-current").textContent,
      "VD01888 - BS. Nguyễn Thủ Công"
    );

    // Back to Main View, fetch surgery preview, verify Copy buttons & XSS safety
    popupDoc.getElementById("settings-back-btn").click();
    popupDoc.getElementById("fetch-btn").click();
    await flushMicrotasks();

    const resultSection = popupDoc.getElementById("result-section");
    assert.equal(resultSection.querySelectorAll("script").length, 0);
    assert.ok(resultSection.textContent.includes("Thoát vị đĩa đệm <script>xss</script>"));

    const copyBtns = resultSection.queryAll((el) => el.className === "copy-btn");
    copyBtns[0].click();
    assert.equal(popupDoc._execCalls.length, 1);
    assert.equal(popupDoc._execCalls[0].value, "Thoát vị đĩa đệm <script>xss</script>");

    // Switch quick toggle to "Cổ" in Popup without altering saved default ("lung")
    popupDoc.getElementById("case-co-btn").click();
    popupDoc.getElementById("autofill-btn").click();
    await flushMicrotasks();

    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].templateCase, TEMPLATE_CASES.CO);
    const storedAfterPopupToggle = await storage.get(STORAGE_KEYS.DISCHARGE_SETTINGS);
    assert.equal(storedAfterPopupToggle[STORAGE_KEYS.DISCHARGE_SETTINGS].templateCase, TEMPLATE_CASES.LUNG);
  });
});
