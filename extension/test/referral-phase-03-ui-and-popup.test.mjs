import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  DISCHARGE_MODES,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  STORAGE_KEYS,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import {
  DISCHARGE_FIELD_SPECS,
  FOLLOWUP_ROOM_TEXT,
  FOLLOWUP_TYPE_TEXT,
  REFERRAL_ADVICE_TEXT,
  REFERRAL_DISCHARGE_STATUS_TEXT,
  TREATMENT_RESULT_TEXT,
} from "../src/shared/discharge-domain.js";
import { buildPatientAddressLookupPrompt } from "../src/shared/ui-helpers.js";
import { autofillDischargeModal } from "../src/content/discharge-autofill-engine.js";
import { initContentApp } from "../src/content/content-main.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");

const flushMicrotasks = () => new Promise((r) => setTimeout(r, 15));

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
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(ev) {
        if (!ev.target) ev.target = el;
        let cur = el;
        while (cur) {
          ev.currentTarget = cur;
          cur._invokeListeners(ev.type, ev);
          if (!ev.bubbles || ev._propagationStopped) break;
          cur = cur.parentNode;
        }
        return !ev.defaultPrevented;
      },
      _invokeListeners(type, ev) {
        for (const fn of listeners.get(type) ?? []) {
          fn(ev);
        }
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
        while (cur && cur.tagName !== "#SHADOW-ROOT") {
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
      querySelectorByClass(cls) {
        return el.queryAll((node) => node.classList.contains(cls))[0] ?? null;
      },
    };
    return el;
  }

  const doc = {
    body: null,
    documentElement: null,
    get activeElement() {
      return activeElement;
    },
    set activeElement(v) {
      activeElement = v;
    },
    createElement(tag) {
      return createElement(tag, doc);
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
          const frag = createElement("#fragment", doc);
          frag.innerHTML = html;
          return frag;
        },
        insertNode(frag) {
          if (target) target.innerHTML = frag.innerHTML;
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

  return { doc, win, execCalls };
}

function mountDischargeModal(doc) {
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
    tinhTrangRaVien: ["Ra viện", REFERRAL_DISCHARGE_STATUS_TEXT, "Xin về"],
    ketQuaDieuTri: ["Khỏi", TREATMENT_RESULT_TEXT, "Không thay đổi"],
    phongHenKham: [FOLLOWUP_ROOM_TEXT, "B012.LS10 - PHÒNG KHÁM NỘI"],
    loaiHenKham: [FOLLOWUP_TYPE_TEXT, "Khám mới"],
    tenTruongKhoa: ["VD01207 - Vũ Văn Cường", "VD01772 - Vũ Văn Cường (B)"],
    thuTruongDonVi: ["VD01207 - Vũ Văn Cường"],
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
      const exists = selector
        .querySelectorAll(".ant-select-selection-item")
        .some((i) => i.textContent === labelText);
      if (exists) return;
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
    });

    return select;
  }

  const collapseItem = doc.createElement("div");
  collapseItem.className = "ant-collapse-item ant-collapse-item-active";
  const collapseHeader = doc.createElement("div");
  collapseHeader.className = "ant-collapse-header";
  collapseHeader.setAttribute("aria-expanded", "true");
  collapseHeader.textContent = "Thông tin khác";
  const otherContent = doc.createElement("div");
  otherContent.className = "ant-collapse-content ant-collapse-content-active";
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
    } else if (spec.controlType === "autocomplete-textarea") {
      const wrap = doc.createElement("div");
      wrap.className = "ant-select ant-select-auto-complete";
      ctrl = doc.createElement("textarea");
      ctrl.className = "ant-input ant-select-selection-search-input input_custom";
      wrap.appendChild(ctrl);
      row.appendChild(wrap);
      controls[spec.key] = ctrl;
      body.appendChild(row);
      continue;
    } else if (spec.controlType === "contenteditable") {
      ctrl = doc.createElement("div");
      ctrl.className = "input_custom";
      ctrl.setAttribute("contenteditable", "true");
    } else if (spec.controlType === "dateTime") {
      const picker = doc.createElement("div");
      picker.className = "ant-picker";
      const pickerInputWrap = doc.createElement("div");
      pickerInputWrap.className = "ant-picker-input";
      ctrl = doc.createElement("input");
      ctrl.value = "";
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

  // Extra clinician-only field ("Viện chuyển đến") that extension must NEVER touch
  const hospitalRow = doc.createElement("div");
  hospitalRow.className = "field-row";
  const hospitalLabel = doc.createElement("div");
  hospitalLabel.textContent = "Viện chuyển đến";
  const hospitalInput = doc.createElement("input");
  hospitalInput.id = "vien-chuyen-den-input";
  hospitalInput.value = "";
  hospitalRow.appendChild(hospitalLabel);
  hospitalRow.appendChild(hospitalInput);
  body.appendChild(hospitalRow);

  body.appendChild(collapseItem);

  return { modalWrap, controls, hospitalInput };
}

function createPopupDomFromHtml() {
  const html = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
  const { doc, win, execCalls } = createUiDomHarness();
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

  return { doc, win, html, execCalls };
}

describe("Referral Phase 03: Unified Referral UI, Selectable Address & Discharge Mode Toggle", () => {
  it("1. Headless content-main.js autofills 'chuyen_tuyen' mode without modifying storage or Viện chuyển đến, and mounts 0 floating DOM", async () => {
    const { doc, win } = createUiDomHarness(
      `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`
    );
    const { storage, storageOnChanged, store } = createTrackedLocalStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const { controls, hospitalInput } = mountDischargeModal(doc);

    const sentMessages = [];
    const onMessageListeners = new Set();
    const runtime = {
      id: "ext-referral-phase03",
      onMessage: {
        addListener(fn) { onMessageListeners.add(fn); },
        removeListener(fn) { onMessageListeners.delete(fn); },
      },
      async sendMessage(msg) {
        sentMessages.push(msg);
        if (msg.type === MESSAGE_TYPES.GET_LATEST_SURGERY) {
          return {
            ok: true,
            data: {
              chanDoan: "Thoát vị đĩa đệm L4L5",
              tenDichVu: "[VD2.T] Lấy nhân đệm qua đường sau",
              source: "xml",
            },
          };
        }
        return { ok: false };
      },
    };

    const cleanup = initContentApp({
      doc,
      win,
      runtime,
      storage,
      storageOnChanged,
      autofillDeps: {
        sleep: async () => {},
        timeoutMs: 250,
        pollIntervalMs: 1,
      },
    });
    await flushMicrotasks();

    // Regression guard: zero messages and zero floating widget nodes on mount
    assert.equal(sentMessages.length, 0);
    assert.equal(doc.getElementById("his-surgery-helper-root"), null);

    // Execute AUTOFILL_DISCHARGE with chuyen_tuyen mode from Popup
    const res = await new Promise((resolve) => {
      for (const fn of onMessageListeners) {
        fn(
          {
            type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
            nbDotDieuTriId: "582732",
            dischargeMode: DISCHARGE_MODES.CHUYEN_TUYEN,
          },
          { id: "ext-referral-phase03" },
          resolve
        );
      }
    });
    assert.equal(res.ok, true);

    // Storage DISCHARGE_SETTINGS remains strictly { templateCase, doctorCode, doctorName }
    assert.deepEqual(store.get(STORAGE_KEYS.DISCHARGE_SETTINGS), DEFAULT_DISCHARGE_SETTINGS);

    assert.equal(controls.loiDanBacSi.value, REFERRAL_ADVICE_TEXT);
    assert.equal(controls.huongDieuTri.innerHTML, `<b>${REFERRAL_ADVICE_TEXT}</b>`);
    assert.equal(
      controls.tinhTrangRaVien.querySelector(".ant-select-selection-item")?.textContent,
      REFERRAL_DISCHARGE_STATUS_TEXT
    );
    assert.equal(
      controls.phongHenKham.querySelector(".ant-select-selection-item-content")?.textContent,
      FOLLOWUP_ROOM_TEXT
    );
    assert.equal(
      controls.loaiHenKham.querySelector(".ant-select-selection-item")?.textContent,
      FOLLOWUP_TYPE_TEXT
    );
    assert.equal(hospitalInput.value, "");

    // Direct engine check returns dischargeMode
    const engineRes = await autofillDischargeModal({
      surgeryData: { chanDoan: "Thoát vị đĩa đệm L4L5", tenDichVu: "TLIF" },
      dischargeMode: DISCHARGE_MODES.CHUYEN_TUYEN,
      doc,
      win,
      sleep: async () => {},
      timeoutMs: 250,
      pollIntervalMs: 1,
    });
    assert.equal(engineRes.ok, true);
    assert.equal(engineRes.dischargeMode, DISCHARGE_MODES.CHUYEN_TUYEN);
    assert.equal(doc.getElementById("his-surgery-helper-root"), null);

    cleanup();
  });

  it("2. Toolbar Popup (popup.html + CSP + popup.css + popup.js): hydrates address & referral, XSS safety, switches Chuyển tuyến mode, 1-click signs, and handles UNAUTHORIZED & non-patient tabs", async () => {
    const { storage, storageOnChanged } = createTrackedLocalStorage();
    const { doc: popupDoc, win: popupWin, html: popupHtml, execCalls } = createPopupDomFromHtml();
    const popupCss = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.css"), "utf8");

    // MV3 CSP & CSS checks
    assert.match(popupHtml, /<script\s+type="module"\s+src="popup\.js"><\/script>/);
    assert.doesNotMatch(popupHtml, /<script(?![^>]*src=)[^>]*>/i);
    assert.doesNotMatch(popupHtml, /\son[a-z]+\s*=/i);
    assert.match(popupCss, /\.patient-address-value\s*\{[^}]*user-select:\s*text/);
    assert.match(popupCss, /\.patient-address-value\s*\{[^}]*-webkit-user-select:\s*text/);
    assert.ok(popupCss.includes("#0f766e"));

    const tabMessages = [];
    const runtimeCalls = [];
    let resolveSign;

    const runtime = {
      id: "ext-referral-phase03",
      sendMessage(msg) {
        runtimeCalls.push(msg);
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return Promise.resolve({
            ok: true,
            hasToken: true,
            signer: {
              nhanVienId: 11152,
              displayLabel: "BM090 - Lê Văn Bình",
              isExpired: false,
            },
          });
        }
        if (msg.type === MESSAGE_TYPES.GET_STAFF_DIRECTORY) {
          return Promise.resolve({ ok: true, data: [] });
        }
        if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
          return Promise.resolve({ ok: false });
        }
        if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
          return Promise.resolve({
            ok: true,
            data: {
              patientId: "582732",
              patientAddress: "Xã Nguyễn Văn Linh, <script>alert(1)</script>Hưng Yên",
              hasExistingReferral: true,
              signed: false,
              allFourSigned: false,
              soPhieu: "25733/2026/GCT",
              hospitalName: "BV <img src=x onerror=alert(1)>",
              signerName: null,
              forms: {
                P036: { exists: true, signed: false },
                P060: { exists: true, signed: false },
                P1324: { exists: true, signed: false },
                P054: { exists: true, signed: false },
              },
            },
          });
        }
        if (msg.type === MESSAGE_TYPES.GET_LATEST_SURGERY) {
          return Promise.resolve({
            ok: true,
            data: { chanDoan: "Trượt đốt sống L5S1", tenDichVu: "TLIF", source: "xml" },
          });
        }
        if (msg.type === MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS) {
          return new Promise((resolve) => {
            resolveSign = resolve;
          });
        }
        return Promise.resolve({ ok: false });
      },
    };

    const tabs = {
      async query() {
        return [{ id: 12, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
      },
      async sendMessage(tabId, message) {
        tabMessages.push({ tabId, message });
        return { ok: true, filledCount: 13, warningCount: 0, message: "Đã điền thành công 13 trường." };
      },
    };

    await initPopupApp({
      doc: popupDoc,
      win: popupWin,
      nav: {},
      runtime,
      tabs,
      storage,
      storageOnChanged,
    });

    const addressEl = popupDoc.getElementById("patient-address-value");
    const copyAddressBtn = popupDoc.getElementById("copy-address-btn");
    const modeRaVienBtn = popupDoc.getElementById("mode-ravien-btn");
    const modeChuyenTuyenBtn = popupDoc.getElementById("mode-chuyentuyen-btn");
    const autofillBtn = popupDoc.getElementById("autofill-btn");
    const referralBadge = popupDoc.getElementById("referral-badge");
    const referralInfo = popupDoc.getElementById("referral-info");
    const referralSignBtn = popupDoc.getElementById("referral-sign-btn");
    const referralStatus = popupDoc.getElementById("referral-status");

    assert.equal(addressEl.textContent, "Xã Nguyễn Văn Linh, <script>alert(1)</script>Hưng Yên");
    assert.equal(addressEl.queryAll((el) => el.tagName === "SCRIPT").length, 0);
    assert.equal(referralInfo.queryAll((el) => el.tagName === "IMG").length, 0);
    assert.equal(copyAddressBtn.disabled, false);

    // Default RA_VIEN hides referralSignBtn and shows dischargeSignBtn; switching to Chuyển tuyến reveals 4-form referral state (0 RPCs)
    assert.equal(modeRaVienBtn.getAttribute("aria-pressed"), "true");
    assert.equal(referralSignBtn.hidden, true);
    modeChuyenTuyenBtn.click();
    assert.equal(modeRaVienBtn.getAttribute("aria-pressed"), "false");
    assert.equal(modeChuyenTuyenBtn.getAttribute("aria-pressed"), "true");
    assert.equal(referralSignBtn.hidden, false);
    assert.equal(referralBadge.textContent, "0/4 đã ký");
    assert.equal(referralBadge.className, "badge badge-warn");
    assert.equal(referralSignBtn.disabled, false);
    assert.ok(referralInfo.textContent.includes("25733/2026/GCT"));

    // Copy address prompt in popup (v5.17 D2)
    copyAddressBtn.click();
    await flushMicrotasks();
    assert.equal(
      execCalls[0].value,
      buildPatientAddressLookupPrompt("Xã Nguyễn Văn Linh, <script>alert(1)</script>Hưng Yên")
    );
    assert.equal(copyAddressBtn.textContent, "Đã copy!");

    // Trigger autofill in Chuyển tuyến mode (silently fetches P114)
    autofillBtn.click();
    await flushMicrotasks();
    assert.equal(tabMessages.length, 1);
    assert.equal(tabMessages[0].message.type, MESSAGE_TYPES.AUTOFILL_DISCHARGE);
    assert.equal(tabMessages[0].message.dischargeMode, DISCHARGE_MODES.CHUYEN_TUYEN);

    // 1-click sign + busy lock
    referralSignBtn.click();
    assert.equal(referralSignBtn.disabled, true);
    assert.equal(referralSignBtn.textContent, "Đang gán kí 4 tờ...");
    referralSignBtn.click();
    assert.equal(
      runtimeCalls.filter((m) => m.type === MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS).length,
      1
    );

    resolveSign({
      ok: true,
      status: "signed_all",
      data: {
        patientId: "582732",
        soPhieu: "25733/2026/GCT",
        hospitalName: "BV Đa khoa Phú Thọ",
        signerName: "Vũ Văn Cường",
        signed: true,
        allFourSigned: true,
        forms: {
          P036: { exists: true, signed: true },
          P060: { exists: true, signed: true },
          P1324: { exists: true, signed: true },
          P054: { exists: true, signed: true },
        },
      },
      message: "Đã gán ký Giấy chuyển tuyến có sẵn (25733/2026/GCT) (Vũ Văn Cường) thành công.",
    });
    await flushMicrotasks();

    assert.equal(referralBadge.textContent, "Đủ 4/4");
    assert.equal(referralBadge.className, "badge badge-ok");
    assert.equal(referralSignBtn.disabled, true);
    assert.equal(referralSignBtn.textContent, "Đã gán ký");
    assert.equal(referralStatus.hidden, false);
    assert.ok(referralStatus.textContent.includes("25733/2026/GCT"));

    // Case B: UNAUTHORIZED on #referral-sign-btn flips auth badge & shows F5 guidance
    const { doc: docUnauth, win: winUnauth } = createPopupDomFromHtml();
    await initPopupApp({
      doc: docUnauth,
      win: winUnauth,
      nav: {},
      storage,
      storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 13, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
        },
      },
      runtime: {
        id: "ext-referral-phase03",
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, signer: { displayLabel: "BM090 - Lê Văn Bình" } };
          }
          if (msg.type === MESSAGE_TYPES.GET_STAFF_DIRECTORY) return { ok: true, data: [] };
          if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) return { ok: false };
          if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) return { ok: false };
          if (msg.type === MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS) {
            return { ok: false, code: "UNAUTHORIZED", message: "Phiên đăng nhập đã hết hạn." };
          }
          return { ok: false };
        },
      },
    });
    assert.equal(docUnauth.getElementById("auth-error-banner").hidden, true);
    docUnauth.getElementById("mode-chuyentuyen-btn").click();
    docUnauth.getElementById("referral-sign-btn").click();
    await flushMicrotasks();
    assert.equal(docUnauth.getElementById("auth-error-banner").hidden, false);
    assert.equal(docUnauth.getElementById("auth-error-text").textContent, "Chưa có token — hãy F5 trang HIS");
    assert.ok(docUnauth.getElementById("referral-status").textContent.includes("Vui lòng F5 tải lại trang HIS"));

    // Case C: Non-patient tab disables #referral-sign-btn and #copy-address-btn
    const { doc: docNonPatient, win: winNonPatient } = createPopupDomFromHtml();
    await initPopupApp({
      doc: docNonPatient,
      win: winNonPatient,
      nav: {},
      storage,
      storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 14, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh` }];
        },
      },
      runtime: {
        id: "ext-referral-phase03",
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, signer: { displayLabel: "BM090 - Lê Văn Bình" } };
          }
          if (msg.type === MESSAGE_TYPES.GET_STAFF_DIRECTORY) return { ok: true, data: [] };
          return { ok: false };
        },
      },
    });
    assert.equal(docNonPatient.getElementById("referral-sign-btn").disabled, true);
    assert.equal(docNonPatient.getElementById("copy-address-btn").disabled, true);

    // Case D: Minimal popup stub tolerance
    const { doc: minDoc, win: minWin } = createUiDomHarness();
    for (const [id, tag] of [
      ["auth-error-banner", "div"],
      ["auth-error-text", "span"],
      ["autofill-btn", "button"],
      ["autofill-status", "div"],
    ]) {
      const el = minDoc.createElement(tag);
      el.id = id;
      minDoc.body.appendChild(el);
    }
    const minCalls = [];
    await initPopupApp({
      doc: minDoc,
      win: minWin,
      nav: {},
      storage,
      storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 15, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
        },
      },
      runtime: {
        id: "ext-referral-phase03",
        async sendMessage(msg) {
          minCalls.push(msg.type);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) return { ok: true, hasToken: true };
          return { ok: false };
        },
      },
    });
    assert.deepEqual(minCalls, [MESSAGE_TYPES.GET_AUTH_STATUS]);
  });
});
