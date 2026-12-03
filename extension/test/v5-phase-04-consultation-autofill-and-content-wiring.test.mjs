import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  HIS_VDUG_ORIGIN,
  MESSAGE_TYPES,
} from "../src/shared/constants.js";
import {
  CONSULTATION_TEXT_TEMPLATES,
  buildConsultationAutofillPayload,
} from "../src/shared/consultation-domain.js";
import {
  findConsultationContainer,
  inspectConsultationFormOccupancy,
  locateConsultationFieldControl,
  readConsultationControlValue,
} from "../src/content/consultation-modal-locator.js";
import {
  CONSULTATION_AUTOFILL_MODES,
  autofillConsultationForm,
  readConsultationDemographicsFromDom,
} from "../src/content/consultation-autofill-engine.js";
import {
  CONFLICT_CHOICES,
  showDischargeConflictModal,
} from "../src/content/discharge-conflict-modal.js";
import { initContentApp } from "../src/content/content-main.js";

const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Lightweight AntD v4 + MutationObserver + Shadow DOM test harness supporting
 * standalone consultation pages, AntD modal overlays, rc-virtual-list portals,
 * and dynamic "Hội chẩn thường" -> "Hội chẩn thông qua mổ" form swaps.
 */
function createConsultationDomHarness(
  initialHref = `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=587722`
) {
  let activeElement = null;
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

    const attrMatches = [...rest.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)];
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

  const navListeners = new Set();
  const win = {
    location: { href: initialHref },
    navigation: {
      addEventListener(type, fn) {
        if (type === "navigatesuccess") navListeners.add(fn);
      },
      removeEventListener(type, fn) {
        if (type === "navigatesuccess") navListeners.delete(fn);
      },
      dispatch(type) {
        if (type === "navigatesuccess") {
          for (const fn of [...navListeners]) fn({});
        }
      },
    },
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle(el) {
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
    open: () => {},
  };

  function createAntSelect({
    label,
    multiple = false,
    options = [],
    initialSelected = null,
    initialTags = [],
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
      const removeBtn = doc.createElement("span");
      removeBtn.className = "ant-select-selection-item-remove";
      removeBtn.addEventListener("click", () => {
        tagEl.remove();
      });
      tagEl.appendChild(content);
      tagEl.appendChild(removeBtn);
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

    if (multiple) {
      for (const t of initialTags) addTag(t);
    } else if (initialSelected) {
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

    return { row, selectEl, searchInput, openDropdown, closeDropdown };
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
    createAntSelect,
    createTextareaField,
  };
}

function buildSurgicalConsultationWorkspace(
  harness,
  {
    asModal = false,
    startAsRegularMode = true,
    swapDelayMs = 25,
    prePopulatedSurgicalFields = {},
  } = {}
) {
  const { doc, createAntSelect, createTextareaField } = harness;
  const triggerHistory = [];
  let saveButtonClickCount = 0;
  let backButtonClickCount = 0;

  // Patient Banner with adjacent inline spans: "PHẠM VĂN CHÚC (Nam - 74 tuổi - 08/06/1952)"
  const banner = doc.createElement("div");
  banner.className = "patient-header-banner";
  const spanName = doc.createElement("span");
  spanName.textContent = "PHẠM VĂN CHÚC (";
  const spanGender = doc.createElement("span");
  spanGender.textContent = "Nam";
  const spanRest = doc.createElement("span");
  spanRest.textContent = " - 74 tuổi - 08/06/1952)";
  banner.appendChild(spanName);
  banner.appendChild(spanGender);
  banner.appendChild(spanRest);
  doc.body.appendChild(banner);

  let hostContainer;
  if (asModal) {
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
    title.textContent = "Biên bản hội chẩn";
    header.appendChild(title);
    const body = doc.createElement("div");
    body.className = "ant-modal-body";
    modalContent.appendChild(header);
    modalContent.appendChild(body);
    modal.appendChild(modalContent);
    modalWrap.appendChild(modal);
    doc.body.appendChild(modalWrap);
    hostContainer = body;
  } else {
    const main = doc.createElement("main");
    const form = doc.createElement("form");
    form.className = "ant-form";
    main.appendChild(form);
    doc.body.appendChild(main);
    hostContainer = form;
  }

  const headerSection = doc.createElement("div");
  const bodySection = doc.createElement("div");
  hostContainer.appendChild(headerSection);
  hostContainer.appendChild(bodySection);

  const controls = {};

  function mountSurgicalBody() {
    bodySection.childNodes = [];

    const diag1 = createTextareaField({
      label: "1. Chẩn đoán",
      initialValue: "M48.30 - Bệnh lý đốt sống do chấn thương",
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

    const truocPt = createTextareaField({
      label: "2. Tóm tắt tình trạng trước mổ *",
      initialValue: prePopulatedSurgicalFields.truocPt ?? "",
    });
    const xetNghiem = createTextareaField({
      label: "3. Xét nghiệm *",
      initialValue: prePopulatedSurgicalFields.xetNghiem ?? "",
    });
    const xq = createTextareaField({
      label: "4. Hình ảnh X-quang, CT-Scanner *",
      initialValue: prePopulatedSurgicalFields.ketQuaXqClvtNguc ?? "",
    });
    const chanDoanTruocPt = createTextareaField({
      label: "2. Chẩn đoán trước Phẫu thuật *",
      initialValue: prePopulatedSurgicalFields.chanDoanTruocPt ?? "",
    });
    const phuongPhapPt = createTextareaField({
      label: "4. Dự kiến phương pháp phẫu thuật",
      initialValue: prePopulatedSurgicalFields.phuongPhapPt ?? "",
    });
    const yKien = createTextareaField({
      label: "11. Ý kiến thông qua duyệt mổ",
      initialValue: prePopulatedSurgicalFields.yKienThongQuaMo ?? "",
    });

    const loaiPt = createAntSelect({
      label: "12. Loại PT *",
      searchable: false,
      options: ["Cấp cứu", "Phiên", "Theo yêu cầu"],
      initialSelected: prePopulatedSurgicalFields.loaiPt ?? null,
    });
    const ptvChinh = createAntSelect({
      label: "13. Phẫu thuật viên chính *",
      options: ["VD01244 - Đỗ Mạnh Hùng", "VD01263 - Bùi Hải Nam"],
      initialSelected: prePopulatedSurgicalFields.ptvChinh ?? null,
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
      bodySection.appendChild(item.row);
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

  function mountRegularBody() {
    bodySection.childNodes = [];
    const kqLamSang = createTextareaField({
      label: "Kết quả lâm sàng",
      initialValue: "Đã khám lâm sàng ban đầu",
    });
    const tienSu = createTextareaField({
      label: "Tiền sử bản thân",
      initialValue: "Khỏe mạnh",
    });
    const toanThan = createTextareaField({
      label: "Toàn thân",
      initialValue: "Tỉnh táo",
    });
    bodySection.appendChild(kqLamSang.row);
    bodySection.appendChild(tienSu.row);
    bodySection.appendChild(toanThan.row);
  }

  const capHoiChan = createAntSelect({
    label: "Cấp hội chẩn :",
    searchable: false,
    options: ["Hội chẩn liên khoa", "Hội chẩn khoa", "Hội chẩn bệnh viện"],
    onSelect: (val) => triggerHistory.push({ key: "capHoiChan", value: val }),
  });

  // Put "Rất nặng" BEFORE "Nặng" to confirm exact matching does not pick "Rất nặng"
  const tienLuong = createAntSelect({
    label: "Tiên lượng",
    searchable: false,
    options: ["Tốt", "Trung bình", "Rất nặng", "Nặng"],
    onSelect: (val) => triggerHistory.push({ key: "tienLuong", value: val }),
  });

  const loaiHoiChan = createAntSelect({
    label: "Loại hội chẩn :",
    searchable: false,
    options: ["Hội chẩn thường", "Hội chẩn thông qua mổ"],
    initialSelected: startAsRegularMode ? "Hội chẩn thường" : "Hội chẩn thông qua mổ",
    onSelect: (val) => {
      triggerHistory.push({ key: "loaiHoiChan", value: val });
      if (val === "Hội chẩn thông qua mổ" && startAsRegularMode) {
        setTimeout(() => {
          mountSurgicalBody();
        }, swapDelayMs);
      }
    },
  });

  const moiKhoa = createAntSelect({
    label: "Mời khoa hội chẩn *",
    multiple: true,
    options: [
      "KHOA GÂY MÊ HỒI SỨC",
      "TRUNG TÂM PHẪU THUẬT CỘT SỐNG",
      "KHOA CHẨN ĐOÁN HÌNH ẢNH",
    ],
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
    headerSection.appendChild(item.row);
  }

  Object.assign(controls, {
    capHoiChan: capHoiChan.selectEl,
    tienLuong: tienLuong.selectEl,
    loaiHoiChan: loaiHoiChan.selectEl,
    moiKhoa: moiKhoa.selectEl,
    chuTri: chuTri.selectEl,
    thuKy: thuKy.selectEl,
  });

  if (startAsRegularMode) {
    mountRegularBody();
  } else {
    mountSurgicalBody();
  }

  // Action buttons that MUST NEVER be clicked
  const footer = doc.createElement("div");
  footer.className = "ant-modal-footer";
  const saveBtn = doc.createElement("button");
  saveBtn.textContent = "Lưu [F4]";
  saveBtn.addEventListener("click", () => {
    saveButtonClickCount += 1;
  });
  const backBtn = doc.createElement("button");
  backBtn.textContent = "Quay lại [ESC]";
  backBtn.addEventListener("click", () => {
    backButtonClickCount += 1;
  });
  footer.appendChild(backBtn);
  footer.appendChild(saveBtn);
  hostContainer.appendChild(footer);

  return {
    controls,
    triggerHistory,
    getSaveButtonClickCount: () => saveButtonClickCount,
    getBackButtonClickCount: () => backButtonClickCount,
  };
}

describe("v5.0 Phase 04 — Consultation DOM Autofill Engine & Content Controller Wiring", () => {
  it("1. Dual-Mode Consultation Locator detects page route & modal overlay while ignoring extension Shadow hosts", () => {
    // (a) Standalone page route /bien-ban-hoi-chan/them-moi
    {
      const harness = createConsultationDomHarness();
      buildSurgicalConsultationWorkspace(harness, { asModal: false, startAsRegularMode: false });

      // Mount decoy extension root containing consultation labels inside Shadow DOM & child DOM
      const decoyHost = harness.doc.createElement("div");
      decoyHost.id = "his-surgery-helper-root";
      const decoyLabel = harness.doc.createElement("div");
      decoyLabel.textContent = "Loại hội chẩn Cấp hội chẩn Tiên lượng";
      decoyHost.appendChild(decoyLabel);
      harness.doc.body.appendChild(decoyHost);

      const found = findConsultationContainer({ doc: harness.doc, win: harness.win });
      assert.ok(found);
      assert.equal(found.mode, "page");
      assert.notEqual(found.container.id, "his-surgery-helper-root");
    }

    // (b) AntD modal overlay takes priority over background page
    {
      const harness = createConsultationDomHarness();
      buildSurgicalConsultationWorkspace(harness, { asModal: true, startAsRegularMode: false });

      const found = findConsultationContainer({ doc: harness.doc, win: harness.win });
      assert.ok(found);
      assert.equal(found.mode, "modal");

      // Occupancy inspection treats "................." as empty placeholder,
      // preserves if_empty_only fields, and ignores missing regular-only optional fields
      const xqControl = locateConsultationFieldControl(found.container, {
        key: "ketQuaXqClvtNguc",
        controlType: "textarea",
        labelAliases: ["4. Hình ảnh X-quang, CT-Scanner"],
      });
      assert.ok(xqControl);
      xqControl.value = ".................";

      const occupancy = inspectConsultationFormOccupancy(found.container);
      assert.equal(occupancy.ok, true);
      assert.equal(occupancy.hasOccupiedFields, false);
      assert.ok(occupancy.optionalMissingSpecs.some((s) => s.key === "ketQuaLamSang"));
      assert.equal(occupancy.missingSpecs.length, 0);
    }

    // (c) Non-consultation page returns null even if extension shadow hosts contain consultation strings
    {
      const harness = createConsultationDomHarness(
        `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`
      );
      const decoyHost = harness.doc.createElement("div");
      decoyHost.id = "his-surgery-helper-root";
      decoyHost.textContent =
        "Loại hội chẩn Cấp hội chẩn Tiên lượng Mời khoa hội chẩn 2. Tóm tắt tình trạng trước mổ";
      harness.doc.body.appendChild(decoyHost);

      const conflictHost = harness.doc.createElement("div");
      conflictHost.id = "his-discharge-conflict-root";
      conflictHost.textContent = "Biên bản hội chẩn đã có dữ liệu";
      harness.doc.body.appendChild(conflictHost);

      const unrelated = harness.doc.createElement("div");
      unrelated.textContent = "Thông tin hành chính bệnh nhân";
      harness.doc.body.appendChild(unrelated);

      assert.equal(findConsultationContainer(harness.doc), null);
    }
  });

  it("2. Two-Phase Consultation DOM Swap & Autofill Guard fills surgical fields cleanly with 0 Lưu clicks", async () => {
    const harness = createConsultationDomHarness();
    const workspace = buildSurgicalConsultationWorkspace(harness, {
      asModal: false,
      startAsRegularMode: true,
      swapDelayMs: 25,
    });

    // Verify DOM demographics fallback extracts "Nam 74 tuổi" from adjacent inline spans
    const domDemo = readConsultationDemographicsFromDom(harness.doc, harness.win);
    assert.equal(domDemo.genderText, "Nam");
    assert.equal(domDemo.ageYears, 74);
    assert.equal(domDemo.phrase, "Nam 74 tuổi");

    // Build payload WITHOUT API demographics to force DOM banner fallback merge
    const payload = buildConsultationAutofillPayload({
      demographics: { genderText: null, ageYears: null, phrase: "...... tuổi" },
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

    let conflictModalCalled = 0;
    const result = await autofillConsultationForm({
      payload,
      doc: harness.doc,
      win: harness.win,
      swapTimeoutMs: 1500,
      pollIntervalMs: 10,
      resolveConflictMode: async () => {
        conflictModalCalled += 1;
        return CONFLICT_CHOICES.OVERWRITE_ALL;
      },
    });

    assert.equal(result.ok, true);
    assert.equal(result.warningCount, 0);
    // Initial "Hội chẩn thường" content must NOT trigger post-swap conflict modal
    assert.equal(conflictModalCalled, 0);

    // Trigger execution order strictly Cấp hội chẩn -> Tiên lượng -> Loại hội chẩn
    assert.deepEqual(
      workspace.triggerHistory.map((item) => [item.key, item.value]),
      [
        ["capHoiChan", "Hội chẩn khoa"],
        ["tienLuong", "Nặng"],
        ["loaiHoiChan", "Hội chẩn thông qua mổ"],
      ]
    );

    // Mời khoa hội chẩn * multi-select tag
    const deptState = readConsultationControlValue(workspace.controls.moiKhoa, "multi_select");
    assert.deepEqual(deptState.tags, ["TRUNG TÂM PHẪU THUẬT CỘT SỐNG"]);

    // Staff & 12. Loại PT *
    assert.equal(
      readConsultationControlValue(workspace.controls.chuTri, "single_select").text,
      "VD01244 - Đỗ Mạnh Hùng"
    );
    assert.equal(
      readConsultationControlValue(workspace.controls.thuKy, "single_select").text,
      "VD01263 - Bùi Hải Nam"
    );
    assert.equal(
      readConsultationControlValue(workspace.controls.ptvChinh, "single_select").text,
      "VD01244 - Đỗ Mạnh Hùng"
    );
    assert.equal(
      readConsultationControlValue(workspace.controls.loaiPt, "single_select").text,
      "Theo yêu cầu"
    );

    // Surgical textareas with Gender+Age & clean clinical text
    assert.ok(workspace.controls.truocPt.value.startsWith("Bệnh nhân Nam 74 tuổi, vào viện với lí do."));
    assert.ok(workspace.controls.truocPt.value.includes("Tim đều, T1, T2 rõ"));
    assert.equal(workspace.controls.xetNghiem.value, CONSULTATION_TEXT_TEMPLATES.xetNghiem);
    assert.equal(workspace.controls.xq.value, CONSULTATION_TEXT_TEMPLATES.ketQuaXqClvtNguc);
    assert.equal(
      workspace.controls.chanDoanTruocPt.value,
      CONSULTATION_TEXT_TEMPLATES.chanDoanTruocPt
    );
    assert.equal(workspace.controls.phuongPhapPt.value, CONSULTATION_TEXT_TEMPLATES.phuongPhapPt);
    assert.equal(workspace.controls.yKien.value, CONSULTATION_TEXT_TEMPLATES.yKienThongQuaMo);

    // HIS pre-filled / disabled controls untouched
    assert.equal(workspace.controls.diag1.value, "M48.30 - Bệnh lý đốt sống do chấn thương");
    assert.equal(workspace.controls.diag3.value, "Tăng huyết áp");
    assert.equal(workspace.controls.blood5.value, "O+");

    // Zero auto-save clicks
    assert.equal(workspace.getSaveButtonClickCount(), 0);
    assert.equal(workspace.getBackButtonClickCount(), 0);

    // Now simulate occupied surgical form -> "only_empty" preserves user data and fills blanks
    workspace.controls.xetNghiem.value = "Bạch cầu tăng nhẹ (bác sĩ đã nhập)";
    workspace.controls.chanDoanTruocPt.value = "";
    const secondResult = await autofillConsultationForm({
      payload,
      doc: harness.doc,
      win: harness.win,
      resolveConflictMode: async (inspection) => {
        assert.equal(inspection.hasOccupiedFields, true);
        assert.ok(inspection.occupiedFields.some((f) => f.key === "xetNghiem"));
        return CONFLICT_CHOICES.FILL_EMPTY_ONLY;
      },
    });
    assert.equal(secondResult.ok, true);
    assert.equal(workspace.controls.xetNghiem.value, "Bạch cầu tăng nhẹ (bác sĩ đã nhập)");
    assert.equal(
      workspace.controls.chanDoanTruocPt.value,
      CONSULTATION_TEXT_TEMPLATES.chanDoanTruocPt
    );
    assert.equal(workspace.getSaveButtonClickCount(), 0);

    // Cancel choice aborts without mutating occupied or empty fields
    workspace.controls.chanDoanTruocPt.value = "";
    const cancelResult = await autofillConsultationForm({
      payload,
      doc: harness.doc,
      win: harness.win,
      resolveConflictMode: async () => CONFLICT_CHOICES.CANCEL,
    });
    assert.equal(cancelResult.ok, true);
    assert.equal(cancelResult.status, "cancelled");
    assert.equal(workspace.controls.chanDoanTruocPt.value, "");
    assert.equal(workspace.getSaveButtonClickCount(), 0);
  });

  it("3. Conflict Modal Reuse renders custom Consultation title while preserving default Discharge title", async () => {
    const harness = createConsultationDomHarness();

    // Custom Consultation copy
    const consultHandle = showDischargeConflictModal({
      doc: harness.doc,
      win: harness.win,
      occupiedFields: [
        { key: "xetNghiem", label: "3. Xét nghiệm *", text: "Giá trị cũ <script>alert(1)</script>" },
      ],
      title: "Biên bản hội chẩn đã có dữ liệu",
      subtitle: "Có 1 ô trong Biên bản hội chẩn đã có nội dung sẵn. Vui lòng chọn cách điền:",
    });

    assert.equal(
      consultHandle.shadowRoot.querySelector(".conflict-title").textContent,
      "Biên bản hội chẩn đã có dữ liệu"
    );
    assert.equal(
      consultHandle.shadowRoot.querySelector(".conflict-desc").textContent,
      "Có 1 ô trong Biên bản hội chẩn đã có nội dung sẵn. Vui lòng chọn cách điền:"
    );
    // XSS safety check via textContent
    assert.equal(consultHandle.shadowRoot.querySelectorAll("script").length, 0);

    consultHandle.shadowRoot.querySelector(".conflict-btn-empty").click();
    assert.equal(await consultHandle.promise, CONFLICT_CHOICES.FILL_EMPTY_ONLY);

    // Default Discharge copy preserved when custom title/subtitle are omitted
    const dischargeHandle = showDischargeConflictModal({
      doc: harness.doc,
      win: harness.win,
      occupiedFields: [{ key: "chanDoanRaVien", label: "Chẩn đoán", text: "Gãy xương" }],
    });
    assert.equal(
      dischargeHandle.shadowRoot.querySelector(".conflict-title").textContent,
      "Phát hiện trường đã có dữ liệu"
    );
    assert.ok(
      dischargeHandle.shadowRoot
        .querySelector(".conflict-desc")
        .textContent.includes("Thông tin ra viện")
    );
    dischargeHandle.close(CONFLICT_CHOICES.CANCEL);
    assert.equal(await dischargeHandle.promise, CONFLICT_CHOICES.CANCEL);
  });

  it("4. Content Main Orchestration on https://his.vdug.org/bien-ban-hoi-chan/chi-tiet/134593 enforces zero mount traffic, resolves patientId, forwards hisOrigin, runs popup autofill, signs P205, and formats P478+P116", async () => {
    const detailUrl = `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/134593`;
    const harness = createConsultationDomHarness(detailUrl);
    const workspace = buildSurgicalConsultationWorkspace(harness, {
      asModal: false,
      startAsRegularMode: false,
    });

    const runtimeCalls = [];
    const messageListeners = new Set();
    let extractSigned = false;
    let coverSheetMode = "combined";

    const runtime = {
      id: "ext-v5-phase04",
      onMessage: {
        addListener(fn) {
          messageListeners.add(fn);
        },
        removeListener(fn) {
          messageListeners.delete(fn);
        },
      },
      async sendMessage(msg) {
        runtimeCalls.push(msg);
        if (msg.type === MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT) {
          return {
            ok: true,
            data: { consultationId: msg.consultationId, patientId: "587722" },
          };
        }
        if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS) {
          return {
            ok: true,
            data: {
              patientId: "587722",
              hasConsultations: true,
              hasUnsignedExtract: !extractSigned,
              allSigned: extractSigned,
              targetConsultation: extractSigned ? null : { id: "134593", signed: false },
              latestConsultation: { id: "134593", signed: extractSigned },
            },
          };
        }
        if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_CONTEXT) {
          return {
            ok: true,
            data: buildConsultationAutofillPayload({
              demographics: { genderText: "Nam", ageYears: 74, phrase: "Nam 74 tuổi" },
              department: {
                id: 180,
                code: "TTPTCS",
                name: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG",
                shortName: "TTPTCS",
              },
              settings: DEFAULT_DISCHARGE_SETTINGS,
              jwtSigner: { nhanVienId: 4586, userName: "VD01263", fullName: "Bùi Hải Nam" },
            }),
          };
        }
        if (msg.type === MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT) {
          extractSigned = true;
          return {
            ok: true,
            status: "assigned",
            data: { patientId: "587722", consultationId: "134593", signed: true },
            message: "Đã gán ký Trích biên bản hội chẩn (P205) thành công.",
          };
        }
        if (msg.type === MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER) {
          if (coverSheetMode === "partial") {
            return {
              ok: false,
              partial: true,
              code: "API_ERROR",
              message: "Tờ bìa BA (P478): đã xử lý. Mục B (P116): Thiếu quyền ký.",
              data: {
                patientId: "587722",
                coverSheet: { status: "assigned", signed: true, signerName: "Bùi Hải Nam" },
                mucB: { exists: true, ok: false, signed: false, message: "Thiếu quyền ký." },
                allSigned: false,
              },
            };
          }
          return {
            ok: true,
            status: "assigned",
            data: {
              patientId: "587722",
              signed: true,
              signerName: "Bùi Hải Nam",
              coverSheet: { status: "assigned", signed: true },
              mucB: { exists: true, status: "assigned", signed: true },
              allSigned: true,
            },
            message: "Đã gán ký Tờ bìa bệnh án (P478) và Mục B (P116) thành công.",
          };
        }
        if (msg.type === MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE) {
          return {
            ok: true,
            pipelineState: { stage: "IDLE", mealOrderedDates: [], pendingMealsByDate: {} },
          };
        }
        return { ok: false, code: "UNMOCKED" };
      },
    };

    const widgetStateLog = {
      patientIds: [],
      routeContexts: [],
      extractStates: [],
      consultationStatuses: [],
      coverSheetStates: [],
    };
    let capturedWidgetCallbacks = null;
    let currentAddress = null;

    const createWidgetStub = (callbacks) => {
      capturedWidgetCallbacks = callbacks;
      const host = harness.doc.createElement("div");
      host.id = "his-surgery-helper-root";
      host.hidden = true;
      return {
        host,
        setPatientId(id) {
          widgetStateLog.patientIds.push(id);
        },
        setRouteContext(ctx) {
          widgetStateLog.routeContexts.push(ctx);
        },
        getPatientAddress: () => currentAddress,
        setPatientAddress: (addr) => {
          currentAddress = addr;
        },
        setDefaultTemplateCase: () => {},
        setCoverSheetBusy: () => {},
        setCoverSheetState: (s) => widgetStateLog.coverSheetStates.push(s),
        setConsultationBusy: () => {},
        setConsultationAutofillStatus: (s) => widgetStateLog.consultationStatuses.push(s),
        setConsultationExtractBusy: () => {},
        setConsultationExtractState: (s) => widgetStateLog.extractStates.push(s),
        hide: () => {
          host.hidden = true;
        },
        destroy: () => {},
      };
    };

    const cleanup = initContentApp({
      doc: harness.doc,
      win: harness.win,
      runtime,
      createWidget: createWidgetStub,
      autofillDeps: { pollIntervalMs: 5, timeoutMs: 200, swapTimeoutMs: 200 },
    });

    await flushMicrotasks();

    // Zero mount traffic while widget is collapsed!
    assert.equal(runtimeCalls.length, 0);
    assert.equal(widgetStateLog.routeContexts.at(-1)?.routeType, "consultation_detail");
    assert.equal(widgetStateLog.routeContexts.at(-1)?.consultationId, "134593");

    // Expanding widget on Tab 2 lazily resolves patientId -> "587722" and fetches GET_PREOP_PIPELINE_STATE + GET_CONSULTATION_STATUS
    await capturedWidgetCallbacks.onOpenWidget("consultation");
    assert.deepEqual(
      runtimeCalls.map((m) => m.type),
      [
        MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT,
        MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE,
        MESSAGE_TYPES.GET_CONSULTATION_STATUS,
      ]
    );
    assert.equal(runtimeCalls[0].hisOrigin, HIS_VDUG_ORIGIN);
    assert.equal(runtimeCalls[1].hisOrigin, HIS_VDUG_ORIGIN);
    assert.equal(runtimeCalls[1].nbDotDieuTriId, "587722");
    assert.equal(runtimeCalls[2].hisOrigin, HIS_VDUG_ORIGIN);
    assert.equal(runtimeCalls[2].nbDotDieuTriId, "587722");
    assert.equal(widgetStateLog.patientIds.at(-1), "587722");
    assert.equal(widgetStateLog.extractStates.at(-1)?.hasUnsignedExtract, true);

    // Invoke RUN_CONSULTATION_AUTOFILL_FROM_POPUP through runtime.onMessage
    const popupAutofillResult = await new Promise((resolve) => {
      for (const listener of messageListeners) {
        const isAsync = listener(
          { type: MESSAGE_TYPES.RUN_CONSULTATION_AUTOFILL_FROM_POPUP },
          {},
          resolve
        );
        assert.equal(isAsync, true);
      }
    });
    assert.equal(popupAutofillResult.ok, true);
    assert.equal(
      runtimeCalls.at(-1).type,
      MESSAGE_TYPES.GET_CONSULTATION_CONTEXT
    );
    assert.equal(runtimeCalls.at(-1).hisOrigin, HIS_VDUG_ORIGIN);
    assert.ok(
      widgetStateLog.consultationStatuses
        .at(-1)
        ?.message.includes("Chưa lưu — vui lòng kiểm tra trước khi Lưu")
    );
    assert.equal(workspace.getSaveButtonClickCount(), 0);

    // Sign Trích biên bản hội chẩn (P205) -> refreshes GET_CONSULTATION_STATUS immediately
    await capturedWidgetCallbacks.onSignConsultationExtract();
    const lastTwoTypes = runtimeCalls.slice(-2).map((m) => m.type);
    assert.deepEqual(lastTwoTypes, [
      MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT,
      MESSAGE_TYPES.GET_CONSULTATION_STATUS,
    ]);
    assert.equal(runtimeCalls.at(-2).hisOrigin, HIS_VDUG_ORIGIN);
    assert.equal(runtimeCalls.at(-2).consultationId, "134593");
    assert.equal(widgetStateLog.extractStates.some((s) => s.hasUnsignedExtract === false), true);

    // Combined Cover Sheet P478 + P116 success and partial failure formatting
    coverSheetMode = "combined";
    capturedWidgetCallbacks.onSignCoverSheet("587722");
    await flushMicrotasks();
    assert.equal(widgetStateLog.coverSheetStates.at(-1)?.signed, true);
    assert.equal(widgetStateLog.coverSheetStates.at(-1)?.allSigned, true);
    assert.ok(widgetStateLog.coverSheetStates.at(-1)?.statusMessage.includes("P478"));
    assert.ok(widgetStateLog.coverSheetStates.at(-1)?.statusMessage.includes("P116"));

    coverSheetMode = "partial";
    capturedWidgetCallbacks.onSignCoverSheet("587722");
    await flushMicrotasks();
    assert.equal(widgetStateLog.coverSheetStates.at(-1)?.partial, true);
    assert.equal(widgetStateLog.coverSheetStates.at(-1)?.signed, false);
    assert.equal(widgetStateLog.coverSheetStates.at(-1)?.statusType, "warning");

    // Every single outgoing runtime call carried hisOrigin = https://his.vdug.org
    assert.equal(
      runtimeCalls.every((m) => m.hisOrigin === HIS_VDUG_ORIGIN),
      true
    );

    // Navigating away removes consultation form -> RUN_CONSULTATION_AUTOFILL_FROM_POPUP surfaces non-intrusive guidance
    harness.doc.body.childNodes = [];
    const notOpenResult = await new Promise((resolve) => {
      for (const listener of messageListeners) {
        listener({ type: MESSAGE_TYPES.RUN_CONSULTATION_AUTOFILL_FROM_POPUP }, {}, resolve);
      }
    });
    assert.equal(notOpenResult.ok, false);
    assert.equal(notOpenResult.code, "CONSULTATION_NOT_OPEN");
    assert.ok(notOpenResult.message.includes("Biên bản hội chẩn"));

    cleanup();
  });
});
