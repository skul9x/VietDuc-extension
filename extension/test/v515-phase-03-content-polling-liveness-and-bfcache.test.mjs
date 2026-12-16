import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  CONFLICT_CHOICES,
  DEFAULT_DISCHARGE_SETTINGS,
  HIS_VDUH_ORIGIN,
  MESSAGE_TYPES,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import { buildConsultationAutofillPayload } from "../src/shared/consultation-domain.js";
import {
  getVisibleVirtualOptions,
  matchSelectOption,
  resolveOptionAcrossQueries,
  writeSingleSelectField,
} from "../src/content/antd-dom-helpers.js";
import {
  DEFAULT_SWAP_POLL_INTERVAL_MS,
  autofillConsultationForm,
  waitForConsultationSurgicalSwap,
} from "../src/content/consultation-autofill-engine.js";
import { initContentApp } from "../src/content/content-main.js";

const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 0));

function createDomStubHarness(
  initialHref = `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314`
) {
  let getComputedStyleCalls = 0;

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

    const attrMatches = [...rest.matchAll(/\[([^\]=]+)(?:=["']?([^"'\]]*)["']?)?\]/g)];
    for (const m of attrMatches) {
      const val = el.getAttribute(m[1]);
      if (m[2] !== undefined) {
        if (val !== m[2]) return false;
      } else if (val === null) {
        return false;
      }
    }
    return true;
  }

  function matchesComplexSelector(el, selector) {
    return selector
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .some((branch) => {
        if (branch.includes(">")) {
          const parts = branch.split(">").map((p) => p.trim());
          if (parts.length !== 2) return false;
          return (
            matchesCompound(el, parts[1]) &&
            Boolean(el.parentElement && matchesCompound(el.parentElement, parts[0]))
          );
        }
        const tokens = branch.split(/\s+/).filter(Boolean);
        if (tokens.length === 1) {
          return matchesCompound(el, tokens[0]);
        }
        if (!matchesCompound(el, tokens[tokens.length - 1])) {
          return false;
        }
        let cur = el.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesCompound(cur, tokens[idx])) {
            idx -= 1;
          }
          cur = cur.parentElement;
        }
        return idx < 0;
      });
  }

  class StubElement {
    constructor(tagName, ownerDocument) {
      this.tagName = String(tagName).toUpperCase();
      this.ownerDocument = ownerDocument;
      this.id = "";
      this.type = "";
      this.value = "";
      this.disabled = false;
      this.readOnly = false;
      this.hidden = false;
      this.tabIndex = 0;
      this.style = {};
      this.attributes = new Map();
      this.children = [];
      this.childNodes = this.children;
      this.parentElement = null;
      this.parentNode = null;
      this._listeners = new Map();
      this._textContent = "";
      this._classSet = new Set();
      this.classList = {
        add: (...names) => names.forEach((n) => n && this._classSet.add(n)),
        remove: (...names) => names.forEach((n) => this._classSet.delete(n)),
        contains: (name) => this._classSet.has(name),
      };
    }

    get className() {
      return [...this._classSet].join(" ");
    }

    set className(val) {
      this._classSet = new Set(String(val || "").split(/\s+/).filter(Boolean));
    }

    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === this.ownerDocument.documentElement || cur === this.ownerDocument.body) {
          return true;
        }
        cur = cur.parentNode;
      }
      return false;
    }

    get nextElementSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 ? this.parentElement.children[idx + 1] ?? null : null;
    }

    get textContent() {
      if (this.children.length === 0) {
        return this._textContent;
      }
      return this.children.map((c) => c.textContent).join("");
    }

    set textContent(val) {
      this.children = [];
      this.childNodes = this.children;
      this._textContent = String(val ?? "");
    }

    setAttribute(name, val) {
      const str = String(val);
      this.attributes.set(name, str);
      if (name === "id") this.id = str;
      if (name === "class") this.className = str;
      if (name === "hidden") this.hidden = true;
    }

    getAttribute(name) {
      if (name === "id" && this.id) return this.id;
      if (name === "class" && this.className) return this.className;
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    appendChild(child) {
      if (child.parentElement) {
        child.remove();
      }
      child.parentElement = this;
      child.parentNode = this;
      this.children.push(child);
      return child;
    }

    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentElement = null;
        child.parentNode = null;
      }
      return child;
    }

    remove() {
      this.parentElement?.removeChild(this);
    }

    closest(selector) {
      let cur = this;
      while (cur) {
        if (matchesComplexSelector(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }

    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (matchesComplexSelector(child, selector)) {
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

    addEventListener(type, fn) {
      if (!this._listeners.has(type)) {
        this._listeners.set(type, new Set());
      }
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
        for (const fn of [...(cur._listeners.get(event.type) ?? [])]) {
          fn(event);
        }
        if (!event.bubbles || event._propagationStopped) break;
        cur = cur.parentElement;
      }
      return !event.defaultPrevented;
    }

    focus() {
      this.ownerDocument.activeElement = this;
    }

    blur() {}

    click() {
      this.dispatchEvent(new StubMouseEvent("click", { bubbles: true, cancelable: true }));
    }
  }

  const winListeners = new Map();
  const docListeners = new Map();
  const doc = {
    activeElement: null,
    documentElement: null,
    body: null,
    createElement(tag) {
      return new StubElement(tag, doc);
    },
    getElementById(id) {
      const walk = (node) => {
        if (node.id === id) return node;
        for (const child of node.children) {
          const hit = walk(child);
          if (hit) return hit;
        }
        return null;
      };
      return walk(doc.body) ?? null;
    },
    querySelectorAll(sel) {
      return doc.body.querySelectorAll(sel);
    },
    querySelector(sel) {
      return doc.body.querySelector(sel);
    },
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      if (!docListeners.has(key)) docListeners.set(key, new Set());
      docListeners.get(key).add(fn);
    },
    removeEventListener(type, fn, capture = false) {
      docListeners.get(`${type}:${Boolean(capture)}`)?.delete(fn);
    },
  };
  doc.documentElement = new StubElement("html", doc);
  doc.body = new StubElement("body", doc);
  doc.documentElement.appendChild(doc.body);

  const win = {
    location: { href: initialHref },
    Event: StubEvent,
    InputEvent: StubInputEvent,
    KeyboardEvent: StubKeyboardEvent,
    MouseEvent: StubMouseEvent,
    FocusEvent: StubFocusEvent,
    HTMLInputElement: class {},
    HTMLTextAreaElement: class {},
    getComputedStyle(el) {
      getComputedStyleCalls += 1;
      return el?.style ?? {};
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const evt = typeof event === "string" ? { type: event } : event;
      for (const fn of [...(winListeners.get(evt.type) ?? [])]) {
        fn(evt);
      }
      return true;
    },
  };

  return {
    doc,
    win,
    winListeners,
    docListeners,
    getComputedStyleCalls: () => getComputedStyleCalls,
    resetComputedStyleCalls: () => {
      getComputedStyleCalls = 0;
    },
  };
}

function createSelectOption(doc, text, { title = text, disabled = false, hidden = false, ariaHidden = null, style = {} } = {}) {
  const opt = doc.createElement("div");
  opt.className = disabled
    ? "ant-select-item ant-select-item-option ant-select-item-option-disabled"
    : "ant-select-item ant-select-item-option";
  opt.setAttribute("title", title);
  if (hidden) opt.hidden = true;
  if (ariaHidden !== null) opt.setAttribute("aria-hidden", ariaHidden);
  Object.assign(opt.style, style);

  const content = doc.createElement("div");
  content.className = "ant-select-item-option-content";
  content.textContent = text;
  opt.appendChild(content);
  return opt;
}

function createConsultationSelectControl(doc, win, optionsList, { readOnly = false, disabled = false, queryTransform = null } = {}) {
  const select = doc.createElement("div");
  select.className = "ant-select ant-select-single";
  const selector = doc.createElement("div");
  selector.className = "ant-select-selector";
  const searchSpan = doc.createElement("span");
  searchSpan.className = "ant-select-selection-search";
  const input = doc.createElement("input");
  input.className = "ant-select-selection-search-input";
  input.readOnly = readOnly;
  input.disabled = disabled;
  const listboxId = `rc_select_${Math.random().toString(36).slice(2, 8)}`;
  input.setAttribute("aria-controls", listboxId);

  const selectionItem = doc.createElement("span");
  selectionItem.className = "ant-select-selection-item";

  searchSpan.appendChild(input);
  selector.appendChild(searchSpan);
  selector.appendChild(selectionItem);
  select.appendChild(selector);

  let dropdown = null;
  const ensureDropdown = () => {
    if (dropdown) {
      dropdown.classList.remove("ant-select-dropdown-hidden");
      return dropdown;
    }
    dropdown = doc.createElement("div");
    dropdown.className = "ant-select-dropdown";
    const listbox = doc.createElement("div");
    listbox.id = listboxId;
    listbox.setAttribute("role", "listbox");
    const holder = doc.createElement("div");
    holder.className = "rc-virtual-list";
    const inner = doc.createElement("div");
    inner.className = "rc-virtual-list-holder-inner";

    const renderList = (items) => {
      inner.children = [];
      inner.childNodes = inner.children;
      for (const itemText of items) {
        const opt = createSelectOption(doc, itemText);
        opt.addEventListener("click", () => {
          selectionItem.textContent = itemText;
          dropdown.classList.add("ant-select-dropdown-hidden");
        });
        inner.appendChild(opt);
      }
    };

    renderList(optionsList);
    holder.appendChild(inner);
    listbox.appendChild(holder);
    dropdown.appendChild(listbox);
    doc.body.appendChild(dropdown);

    input.addEventListener("input", () => {
      if (typeof queryTransform === "function") {
        renderList(queryTransform(input.value, optionsList));
      }
    });
    input.blur = () => {
      dropdown?.classList.add("ant-select-dropdown-hidden");
    };
    doc.body.addEventListener("mousedown", (evt) => {
      let cur = evt.target;
      while (cur) {
        if (cur === selector || cur === dropdown) return;
        cur = cur.parentElement;
      }
      dropdown?.classList.add("ant-select-dropdown-hidden");
    });
    return dropdown;
  };

  selector.addEventListener("mousedown", () => {
    ensureDropdown();
  });

  return { select, input, selectionItem, getDropdown: () => dropdown };
}

describe("v5.15 Phase 03: Content Dropdown Polling, Modal Liveness & bfcache Resilience", () => {
  it("1. PERF-003 getVisibleVirtualOptions(): performs 0 getComputedStyle() calls while filtering disabled, fast-hidden, and hidden-listbox options", () => {
    const { doc, win, getComputedStyleCalls, resetComputedStyleCalls } = createDomStubHarness();

    const dropdown = doc.createElement("div");
    dropdown.className = "ant-select-dropdown";

    const vList = doc.createElement("div");
    vList.className = "rc-virtual-list";

    const visibleHolder = doc.createElement("div");
    visibleHolder.className = "rc-virtual-list-holder-inner";

    const optValid = createSelectOption(doc, "VD01207 - Vũ Văn Cường");
    const optDisabled = createSelectOption(doc, "Disabled option", { disabled: true });
    const optDisplayNone = createSelectOption(doc, "Display none", { style: { display: "none" } });
    const optVisHidden = createSelectOption(doc, "Visibility hidden", { style: { visibility: "hidden" } });
    const optHiddenProp = createSelectOption(doc, "Hidden prop", { hidden: true });
    const optAriaHidden = createSelectOption(doc, "Aria hidden", { ariaHidden: "true" });

    visibleHolder.appendChild(optValid);
    visibleHolder.appendChild(optDisabled);
    visibleHolder.appendChild(optDisplayNone);
    visibleHolder.appendChild(optVisHidden);
    visibleHolder.appendChild(optHiddenProp);
    visibleHolder.appendChild(optAriaHidden);

    const hiddenListboxDisplayNone = doc.createElement("div");
    hiddenListboxDisplayNone.style.display = "none";
    hiddenListboxDisplayNone.appendChild(createSelectOption(doc, "In display:none listbox"));

    const hiddenListboxZeroHeight = doc.createElement("div");
    hiddenListboxZeroHeight.style.height = "0px";
    hiddenListboxZeroHeight.appendChild(createSelectOption(doc, "In 0px listbox"));

    const hiddenListboxAria = doc.createElement("div");
    hiddenListboxAria.setAttribute("aria-hidden", "true");
    hiddenListboxAria.appendChild(createSelectOption(doc, "In aria-hidden listbox"));

    const hiddenListboxClass = doc.createElement("div");
    hiddenListboxClass.className = "ant-select-dropdown-hidden";
    hiddenListboxClass.appendChild(createSelectOption(doc, "In ant-select-dropdown-hidden"));

    vList.appendChild(visibleHolder);
    vList.appendChild(hiddenListboxDisplayNone);
    vList.appendChild(hiddenListboxZeroHeight);
    vList.appendChild(hiddenListboxAria);
    vList.appendChild(hiddenListboxClass);
    dropdown.appendChild(vList);
    doc.body.appendChild(dropdown);

    resetComputedStyleCalls();
    const visible = getVisibleVirtualOptions(dropdown, win);
    assert.equal(getComputedStyleCalls(), 0, "Must execute 0 getComputedStyle() calls per option");
    assert.deepEqual(visible, [optValid]);

    // Fallback path when .rc-virtual-list has no options yet
    const plainDropdown = doc.createElement("div");
    plainDropdown.className = "ant-select-dropdown";
    const plainOptOk = createSelectOption(doc, "Hội chẩn khoa");
    const plainOptHidden = createSelectOption(doc, "Hidden plain", { style: { display: "none" } });
    plainDropdown.appendChild(plainOptOk);
    plainDropdown.appendChild(plainOptHidden);
    doc.body.appendChild(plainDropdown);

    resetComputedStyleCalls();
    assert.deepEqual(getVisibleVirtualOptions(plainDropdown, win), [plainOptOk]);
    assert.equal(getComputedStyleCalls(), 0);
  });

  it("2. PERF-003 matchSelectOption(): queries option content <= 1 time per poll on multi-pass misses and preserves all matching precedences", () => {
    const { doc } = createDomStubHarness();

    function makeInstrumentedOption(text, title = text) {
      const opt = createSelectOption(doc, text, { title });
      let qsCount = 0;
      const origQs = opt.querySelector.bind(opt);
      opt.querySelector = (sel) => {
        qsCount += 1;
        return origQs(sel);
      };
      return { opt, getQsCount: () => qsCount, resetQsCount: () => { qsCount = 0; } };
    }

    // 2a. Multi-pass miss counts <= 1 querySelector per option
    const missOpts = [
      makeInstrumentedOption("Alpha Option"),
      makeInstrumentedOption("Beta Option"),
      makeInstrumentedOption("Gamma Option"),
    ];
    const missRes = matchSelectOption(
      missOpts.map((m) => m.opt),
      {
        value: "Không Tồn Tại",
        matchAliases: ["Khong Ton Tai Alias", "Missing Alias 2"],
        staff: { name: "Bác sĩ Khác" },
        department: { name: "Khoa Khác", shortName: "KK" },
        fallbackValues: ["Fallback 1", "Fallback 2"],
      }
    );
    assert.equal(missRes, null);
    for (const entry of missOpts) {
      assert.ok(entry.getQsCount() <= 1, `Expected <= 1 querySelector call on miss, got ${entry.getQsCount()}`);
    }

    // 2b. Code-bound disambiguation (VD01207 vs VD01772) + strict coded miss rejection
    const c1 = makeInstrumentedOption("VD01772 - Vũ Văn Cường (B)");
    const c2 = makeInstrumentedOption("VD01207 - Vũ Văn Cường");
    assert.equal(
      matchSelectOption([c1.opt, c2.opt], {
        value: "VD01207 - Vũ Văn Cường",
        matchCode: "VD01207",
        staff: { code: "VD01207", name: "Vũ Văn Cường" },
      }),
      c2.opt
    );

    const otherCoded = makeInstrumentedOption("VD09999 - Nguyễn Văn X");
    assert.equal(
      matchSelectOption([c1.opt, otherCoded.opt], {
        value: "VD01207 - Vũ Văn Cường",
        matchCode: "VD01207",
        staff: { code: "VD01207", name: "Vũ Văn Cường" },
      }),
      null,
      "Must reject coded list when VD01207 is absent instead of matching VD01772"
    );

    // 2c. Precedence: exact -> case-insensitive -> accent-insensitive -> exactMatch -> staff/dept fallback -> fallbackValues
    const accented = makeInstrumentedOption("Hội chẩn thông qua mổ").opt;
    const upper = makeInstrumentedOption("THEO YÊU CẦU").opt;
    const titleOnly = createSelectOption(doc, "", { title: "Title Exact Match" });
    const noCodeStaff = makeInstrumentedOption("Vũ Văn Cường").opt;
    const shortDept = makeInstrumentedOption("PTCS").opt;
    const truncated = makeInstrumentedOption("Chuyển tuyến theo yêu cầu").opt;

    assert.equal(matchSelectOption([titleOnly], { value: "Title Exact Match" }), titleOnly);
    assert.equal(matchSelectOption([upper], { value: "theo yêu cầu" }), upper);
    assert.equal(matchSelectOption([accented], { value: "Hoi chan thong qua mo" }), accented);
    assert.equal(
      matchSelectOption([accented], { value: "Hoi chan thong qua mo", exactMatch: true }),
      null
    );
    assert.equal(
      matchSelectOption([noCodeStaff], {
        value: "VD01207 - Vũ Văn Cường",
        matchCode: "VD01207",
        staff: { code: "VD01207", name: "Vũ Văn Cường" },
      }),
      noCodeStaff
    );
    assert.equal(
      matchSelectOption([shortDept], {
        value: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG",
        department: { name: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG", shortName: "PTCS" },
      }),
      shortDept
    );
    assert.equal(
      matchSelectOption([truncated], {
        value: "Chuyển tuyến/Chuyển cơ sở KBCB theo yêu cầu chuyên môn",
        fallbackValues: ["Chuyển tuyến theo yêu cầu"],
      }),
      truncated
    );
  });

  it("3. PERF-003 resolveOptionAcrossQueries() / writeSingleSelectField(): exits after idx === 0 on readOnly, disabled, or missing searchInput while searching multi-query searchable selects", async () => {
    const { doc, win } = createDomStubHarness();

    for (const mode of ["readOnly", "disabled", "missingInput"]) {
      const ctrl = createConsultationSelectControl(doc, win, ["Lựa chọn A", "Lựa chọn B"], {
        readOnly: mode === "readOnly",
        disabled: mode === "disabled",
      });
      if (mode === "missingInput") {
        ctrl.input.remove();
      }
      doc.body.appendChild(ctrl.select);

      let sleepCalls = 0;
      const writeUpdates = [];
      if (mode !== "missingInput") {
        ctrl.input.addEventListener("input", () => writeUpdates.push(ctrl.input.value));
      }

      const res = await writeSingleSelectField(
        ctrl.select,
        {
          key: "loaiHoiChan",
          label: "Loại hội chẩn",
          value: "Không Tồn Tại",
          searchQueries: ["Không Tồn Tại", "Fallback Q2", "Fallback Q3"],
        },
        {
          doc,
          win,
          timeoutMs: 90,
          pollIntervalMs: 10,
          sleep: async () => {
            sleepCalls += 1;
            await new Promise((r) => setTimeout(r, 12));
          },
        }
      );

      assert.equal(res.status, "warning");
      assert.equal(res.code, "MISSING_OPTION");
      assert.equal(writeUpdates.length, 0, `${mode} select must not write secondary queries`);
      // perQueryTimeout = floor(90 / 3) = 30ms; with 12ms sleep steps, 1 window runs ~3-4 sleeps, far below 3 windows (~9+)
      assert.ok(
        sleepCalls <= 5,
        `${mode} select should stop after 1 query window (got ${sleepCalls} sleeps)`
      );
      assert.equal(ctrl.getDropdown()?.classList.contains("ant-select-dropdown-hidden"), true);
    }

    // Positive control: searchable select resolves on query #2 via resolveOptionAcrossQueries
    const searchable = createConsultationSelectControl(doc, win, ["Lựa chọn khác"], {
      queryTransform: (q) => (q === "PTCS" ? ["TRUNG TÂM PHẪU THUẬT CỘT SỐNG"] : ["Lựa chọn khác"]),
    });
    doc.body.appendChild(searchable.select);
    searchable.select.querySelector(".ant-select-selector").dispatchEvent(
      new win.MouseEvent("mousedown", { bubbles: true })
    );
    const searchableDropdown = searchable.getDropdown();

    const foundRes = await resolveOptionAcrossQueries(
      searchable.select,
      {
        key: "moiKhoa",
        value: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG",
        searchQueries: ["B015", "PTCS"],
      },
      { dropdown: searchableDropdown, searchInput: searchable.input },
      {
        doc,
        win,
        timeoutMs: 200,
        pollIntervalMs: 5,
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      }
    );
    assert.equal(foundRes.ok, true);
    assert.equal(searchable.input.value, "PTCS");
  });

  it("4. PERF-020 Consultation Phase B liveness: aborts immediately with CONSULTATION_CLOSED and 0 Phase B dropdown timeouts when modal disconnects or hides during conflict prompt or Phase B", async () => {
    const buildConsultationWorkspace = () => {
      const { doc, win } = createDomStubHarness();
      const wrap = doc.createElement("div");
      wrap.className = "ant-modal-wrap";
      const modal = doc.createElement("div");
      modal.className = "ant-modal";
      const content = doc.createElement("div");
      content.className = "ant-modal-content";

      const addSelectField = (labelText, opts, currentText = "") => {
        const row = doc.createElement("div");
        row.className = "ant-form-item";
        const lbl = doc.createElement("label");
        lbl.textContent = labelText;
        const ctrl = createConsultationSelectControl(doc, win, opts);
        if (currentText) {
          ctrl.selectionItem.textContent = currentText;
        }
        row.appendChild(lbl);
        row.appendChild(ctrl.select);
        content.appendChild(row);
        return ctrl;
      };

      addSelectField("Loại hội chẩn *", ["Hội chẩn thông qua mổ"], "Hội chẩn thông qua mổ");
      addSelectField("Cấp hội chẩn *", ["Hội chẩn khoa"], "Hội chẩn khoa");
      addSelectField("Tiên lượng *", ["Nặng"], "Nặng");
      addSelectField("Chủ trì *", ["VD01207 - Vũ Văn Cường"], "VD09999 - Người khác");
      addSelectField("Thư ký *", ["VD01263 - Bùi Hải Nam"]);
      addSelectField("13. Phẫu thuật viên chính *", ["VD01244 - Đỗ Mạnh Hùng"]);
      addSelectField("12. Loại PT *", ["Theo yêu cầu"]);

      const textareaRow = doc.createElement("div");
      textareaRow.className = "ant-form-item";
      const taLabel = doc.createElement("label");
      taLabel.textContent = "Tóm tắt tình trạng trước mổ";
      const ta = doc.createElement("textarea");
      textareaRow.appendChild(taLabel);
      textareaRow.appendChild(ta);
      content.appendChild(taLabel);
      content.appendChild(textareaRow);
      // Put label inside textareaRow cleanly
      content.removeChild(taLabel);
      textareaRow.children = [taLabel, ta];
      taLabel.parentElement = textareaRow;
      taLabel.parentNode = textareaRow;
      ta.parentElement = textareaRow;
      ta.parentNode = textareaRow;

      modal.appendChild(content);
      wrap.appendChild(modal);
      doc.body.appendChild(wrap);
      return { doc, win, wrap, modal, content };
    };

    const payload = buildConsultationAutofillPayload({
      demographics: { genderText: "Nam", ageYears: 45, phrase: "Nam 45 tuổi" },
      department: { id: 180, code: "B015", name: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG", shortName: "PTCS" },
      settings: DEFAULT_DISCHARGE_SETTINGS,
      jwtSigner: { nhanVienId: 4586, userName: "VD01263", fullName: "Bùi Hải Nam" },
    });

    // 4a. Disconnecting modal wrapper while resolveConflictMode is pending
    {
      const ws = buildConsultationWorkspace();
      let sleepCount = 0;
      const res = await autofillConsultationForm({
        container: ws.content,
        payload,
        doc: ws.doc,
        win: ws.win,
        timeoutMs: 1800,
        pollIntervalMs: 10,
        sleep: async (ms) => {
          sleepCount += 1;
          await new Promise((r) => setTimeout(r, ms));
        },
        resolveConflictMode: async () => {
          ws.wrap.remove();
          return CONFLICT_CHOICES.OVERWRITE_ALL;
        },
      });
      assert.equal(res.ok, false);
      assert.equal(res.code, "CONSULTATION_CLOSED");
      assert.equal(sleepCount, 0, "Must abort before any Phase B select polling sleeps");
    }

    // 4b. Hiding ancestor .ant-modal-wrap (ant-modal-wrap-hidden) while resolveConflictMode is pending
    {
      const ws = buildConsultationWorkspace();
      let sleepCount = 0;
      const res = await autofillConsultationForm({
        container: ws.content,
        payload,
        doc: ws.doc,
        win: ws.win,
        timeoutMs: 1800,
        pollIntervalMs: 10,
        sleep: async (ms) => {
          sleepCount += 1;
          await new Promise((r) => setTimeout(r, ms));
        },
        resolveConflictMode: async () => {
          ws.wrap.classList.add("ant-modal-wrap-hidden");
          return CONFLICT_CHOICES.OVERWRITE_ALL;
        },
      });
      assert.equal(res.ok, false);
      assert.equal(res.code, "CONSULTATION_CLOSED");
      assert.equal(sleepCount, 0);
    }

    // 4c. Hiding activeContainer mid-Phase-B (between field writes) aborts promptly
    {
      const ws = buildConsultationWorkspace();
      let dropdownOpenCount = 0;
      const chuTriSelect = ws.content.querySelectorAll(".ant-select")[3];
      chuTriSelect.querySelector(".ant-select-selector").addEventListener("mousedown", () => {
        dropdownOpenCount += 1;
        // Hide container immediately after first Phase B select starts
        ws.content.style.display = "none";
      });

      const res = await autofillConsultationForm({
        container: ws.content,
        payload,
        doc: ws.doc,
        win: ws.win,
        mode: "overwrite_all",
        timeoutMs: 60,
        pollIntervalMs: 10,
      });
      assert.equal(res.ok, false);
      assert.equal(res.code, "CONSULTATION_CLOSED");
      assert.equal(dropdownOpenCount, 1, "Must stop immediately on next Phase B field after container hides");
    }
  });

  it("5. PERF-020 waitForConsultationSurgicalSwap(): decouples swapPollIntervalMs from pollIntervalMs, disconnects observer if checkMounted throws, and re-anchors on container detachment", async () => {
    const { doc, win } = createDomStubHarness();
    const intervalDelays = [];
    const origSetInterval = globalThis.setInterval;
    globalThis.setInterval = (fn, delay, ...rest) => {
      intervalDelays.push(delay);
      return origSetInterval(fn, delay, ...rest);
    };

    try {
      // 5a. pollIntervalMs: 25 does NOT lower swap polling below 150ms; explicit swapPollIntervalMs IS honored
      const formA = doc.createElement("form");
      formA.className = "ant-form";
      doc.body.appendChild(formA);

      const obsList = [];
      class SpyObserver {
        constructor(cb) {
          this.cb = cb;
          this.disconnected = false;
          this.targets = [];
          obsList.push(this);
        }
        observe(target, opts) {
          this.targets.push({ target, opts });
        }
        trigger() {
          if (!this.disconnected) this.cb([{ type: "childList" }]);
        }
        disconnect() {
          this.disconnected = true;
        }
      }

      const acA = new AbortController();
      const swapA = waitForConsultationSurgicalSwap(formA, {
        doc,
        win,
        Observer: SpyObserver,
        pollIntervalMs: 25,
        timeoutMs: 500,
        signal: acA.signal,
      });
      assert.equal(intervalDelays[0], DEFAULT_SWAP_POLL_INTERVAL_MS);
      acA.abort();
      const resA = await swapA;
      assert.equal(resA.aborted, true);
      assert.equal(obsList[0].disconnected, true);

      const acB = new AbortController();
      const swapB = waitForConsultationSurgicalSwap(formA, {
        doc,
        win,
        Observer: SpyObserver,
        pollIntervalMs: 25,
        swapPollIntervalMs: 220,
        timeoutMs: 500,
        signal: acB.signal,
      });
      assert.equal(intervalDelays[1], 220);
      acB.abort();
      await swapB;

      // 5b. checkMounted() throwing inside containerGetter disconnects MutationObserver cleanly
      const formThrow = doc.createElement("form");
      formThrow.className = "ant-form";
      doc.body.appendChild(formThrow);

      const swapThrowPromise = waitForConsultationSurgicalSwap(formThrow, {
        doc,
        win,
        Observer: SpyObserver,
        swapPollIntervalMs: 15,
        timeoutMs: 2000,
        containerGetter: () => {
          throw new Error("Simulated DOM read failure");
        },
      });
      const throwObs = obsList[obsList.length - 1];
      // Detach formThrow so resolveActiveContainer invokes containerGetter()
      formThrow.remove();
      throwObs.trigger();
      const throwRes = await swapThrowPromise;
      assert.equal(throwRes.ok, false);
      assert.equal(throwRes.swapped, false);
      assert.equal(throwRes.error?.message, "Simulated DOM read failure");
      assert.equal(throwObs.disconnected, true, "Observer must disconnect when checkMounted throws");

      // 5c. Container replacement mid-swap: disconnects stale observer on detached initialContainer,
      // re-observes parent/replacement container, and resolves on mutation inside replacement
      const hostWrap = doc.createElement("div");
      doc.body.appendChild(hostWrap);
      const oldForm = doc.createElement("form");
      oldForm.className = "ant-form";
      hostWrap.appendChild(oldForm);

      let currentReplacement = null;
      const reanchorPromise = waitForConsultationSurgicalSwap(oldForm, {
        doc,
        win,
        Observer: SpyObserver,
        swapPollIntervalMs: 500,
        timeoutMs: 2000,
        containerGetter: () => currentReplacement,
      });
      const obsInitial = obsList[obsList.length - 1];
      assert.equal(obsInitial.targets[0].target, oldForm);

      // Step 1: React detaches oldForm before mounting replacementForm
      oldForm.remove();
      obsInitial.trigger();
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(obsInitial.disconnected, true, "Stale observer on detached container must disconnect");

      // Should have re-anchored observation onto surviving parent hostWrap
      const obsReanchored = obsList[obsList.length - 1];
      assert.notEqual(obsReanchored, obsInitial);
      assert.equal(obsReanchored.targets[0].target, hostWrap);

      // Step 2: Mount replacementForm with surgical marker and notify new observer
      const newForm = doc.createElement("form");
      newForm.className = "ant-form";
      const markerRow = doc.createElement("div");
      const markerLabel = doc.createElement("label");
      markerLabel.textContent = "12. Loại PT *";
      markerRow.appendChild(markerLabel);
      newForm.appendChild(markerRow);
      hostWrap.appendChild(newForm);
      currentReplacement = newForm;

      obsReanchored.trigger();
      const reanchorRes = await reanchorPromise;
      assert.equal(reanchorRes.ok, true);
      assert.equal(reanchorRes.swapped, true);
      assert.equal(reanchorRes.container, newForm);
      assert.equal(obsReanchored.disconnected, true);
    } finally {
      globalThis.setInterval = origSetInterval;
    }
  });

  it("6. PERF-021 content-main.js bfcache lifecycle: pagehide({ persisted: true }) aborts active work without tearing down listeners; pageshow({ persisted: true }) refreshes settings & keeps bridge responsive; pagehide({ persisted: false }) permanently tears down", async () => {
    const { doc, win, winListeners } = createDomStubHarness();
    const messageListeners = new Set();
    const storageListeners = new Set();
    let storedSettings = { ...DEFAULT_DISCHARGE_SETTINGS, templateCase: "lung" };

    const runtime = {
      id: "test-ext-id",
      onMessage: {
        addListener: (fn) => messageListeners.add(fn),
        removeListener: (fn) => messageListeners.delete(fn),
      },
      sendMessage: async () => ({ ok: true }),
    };
    const storage = {
      get: async () => ({ [STORAGE_KEYS.DISCHARGE_SETTINGS]: storedSettings }),
    };
    const storageOnChanged = {
      addListener: (fn) => storageListeners.add(fn),
      removeListener: (fn) => storageListeners.delete(fn),
    };

    const dischargePayloads = [];
    let activeSignalDuringCall = null;
    let resolveModalClose = null;

    const cleanup = initContentApp({
      doc,
      win,
      runtime,
      storage,
      storageOnChanged,
      loadDischargeModules: async () => ({
        AUTOFILL_MODES: { FILL_EMPTY_ONLY: "fill_empty_only", OVERWRITE_ALL: "overwrite_all" },
        inspectDischargeModalOccupancy: async () => ({
          ok: true,
          hasOccupiedFields: true,
          occupiedFields: [{ key: "huongDieuTri", label: "Hướng điều trị", text: "Cũ" }],
        }),
        autofillDischargeModal: async (args) => {
          dischargePayloads.push(args);
          activeSignalDuringCall = args.signal;
          return { ok: true, filledCount: 13, skippedCount: 0, warningCount: 0 };
        },
        showDischargeConflictModal: () => {
          const host = doc.createElement("div");
          host.id = "his-discharge-conflict-root";
          doc.body.appendChild(host);
          const promise = new Promise((r) => {
            resolveModalClose = (choice) => {
              host.remove();
              r(choice);
            };
          });
          return { host, promise, close: resolveModalClose };
        },
      }),
    });

    assert.equal(winListeners.has("unload"), false, "Must never register unload listener");
    assert.equal(winListeners.has("beforeunload"), false, "Must never register beforeunload listener");
    assert.equal(winListeners.get("pagehide")?.size, 1);
    assert.equal(winListeners.get("pageshow")?.size, 1);
    assert.equal(messageListeners.size, 1);
    assert.equal(storageListeners.size, 0, "Idle content-main must register 0 storage.onChanged listeners (PERF-018)");
    assert.equal(doc.body.children.length, 0);

    const dispatchRuntimeMessage = (msg) =>
      new Promise((resolve) => {
        const listener = [...messageListeners][0];
        if (!listener) {
          resolve({ handled: false });
          return;
        }
        const asyncFlag = listener(msg, {}, (resp) => resolve({ handled: true, asyncFlag, resp }));
        if (!asyncFlag) resolve({ handled: false, asyncFlag });
      });

    // Open conflict modal then freeze into bfcache via pagehide({ persisted: true })
    const conflictStart = await dispatchRuntimeMessage({
      type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
      nbDotDieuTriId: "597314",
      surgeryData: { chanDoan: "Thoát vị đĩa đệm", tenPhauThuat: "Giải ép" },
    });
    assert.equal(conflictStart.resp.status, "awaiting_confirmation");
    assert.ok(doc.getElementById("his-discharge-conflict-root"));

    win.dispatchEvent({ type: "pagehide", persisted: true });
    await flushMicrotasks();

    assert.equal(doc.getElementById("his-discharge-conflict-root"), null, "Active conflict modal must close on bfcache pagehide");
    assert.equal(messageListeners.size, 1, "runtime.onMessage must stay registered for bfcache");
    assert.equal(storageListeners.size, 0, "storage.onChanged remains unregistered (PERF-018)");
    assert.equal(winListeners.get("pagehide")?.size, 1);
    assert.equal(winListeners.get("pageshow")?.size, 1);

    // Update settings while page was frozen, then restore via pageshow({ persisted: true })
    storedSettings = { ...DEFAULT_DISCHARGE_SETTINGS, templateCase: "co" };
    win.dispatchEvent({ type: "pageshow", persisted: true });
    await flushMicrotasks();

    // Send another message after bfcache restore
    let modalResolve2 = null;
    // Trigger conflict modal again -> resolve overwrite -> inspect settings refreshed to "co"
    const afterRestore = await dispatchRuntimeMessage({
      type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
      nbDotDieuTriId: "597314",
      surgeryData: { chanDoan: "Thoát vị đĩa đệm cổ", tenPhauThuat: "ACDF" },
    });
    assert.equal(afterRestore.handled, true);
    assert.equal(afterRestore.resp.status, "awaiting_confirmation");
    modalResolve2 = resolveModalClose;
    modalResolve2(CONFLICT_CHOICES.OVERWRITE_ALL);
    await flushMicrotasks();

    assert.equal(dischargePayloads.length, 1);
    assert.equal(dischargePayloads[0].settings.templateCase, "co", "pageshow(persisted:true) must refresh stored settings");
    assert.equal(activeSignalDuringCall.aborted, false);

    // Non-persisted pagehide({ persisted: false }) permanently tears down bridge
    win.dispatchEvent({ type: "pagehide", persisted: false });
    assert.equal(messageListeners.size, 0);
    assert.equal(storageListeners.size, 0);
    assert.equal(winListeners.get("pagehide")?.size ?? 0, 0);
    assert.equal(winListeners.get("pageshow")?.size ?? 0, 0);

    // Subsequent pageshow cannot revive a permanently cleaned-up bridge
    win.dispatchEvent({ type: "pageshow", persisted: true });
    await flushMicrotasks();
    assert.equal(messageListeners.size, 0);
    cleanup();
  });
});
