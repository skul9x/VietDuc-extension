import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  DISCHARGE_MODES,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  STORAGE_KEYS,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import * as consultationAutofillDomain from "../src/shared/consultation-autofill-domain.js";
import * as consultationDomain from "../src/shared/consultation-domain.js";
import * as uiHelpers from "../src/shared/ui-helpers.js";
import { DISCHARGE_FIELD_SPECS } from "../src/shared/discharge-domain.js";
import {
  DEFAULT_MAX_LABEL_TEXT_LENGTH,
  buildLabelIndex,
  normalizeConsultationLabel,
} from "../src/content/antd-dom-helpers.js";
import {
  countMatchedMarkers,
  findConsultationContainer,
  hasAnyConsultationMarker,
} from "../src/content/consultation-modal-locator.js";
import {
  AUTOFILL_MODES,
  autofillDischargeModal,
  isModalStillOpen,
} from "../src/content/discharge-autofill-engine.js";
import { initContentApp } from "../src/content/content-main.js";

const EXTENSION_ROOT = path.resolve(import.meta.dirname, "..");
const SRC_ROOT = path.join(EXTENSION_ROOT, "src");

function extractStaticImports(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  const imports = [];
  const regex = /(?:^|\n)\s*(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["'](\.[^"']+)["']/g;
  let match;
  while ((match = regex.exec(source)) !== null) {
    imports.push(path.resolve(path.dirname(filePath), match[1]));
  }
  return { source, imports };
}

function collectStaticGraph(entryPath, seen = new Set()) {
  if (seen.has(entryPath) || !fs.existsSync(entryPath)) {
    return seen;
  }
  seen.add(entryPath);
  for (const dep of extractStaticImports(entryPath).imports) {
    if (dep.endsWith(".js")) {
      collectStaticGraph(dep, seen);
    }
  }
  return seen;
}

function createRealLikeDomHarness() {
  class StubEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.composed = Boolean(init.composed);
      this.defaultPrevented = false;
      Object.assign(this, init);
    }
    preventDefault() {
      if (this.cancelable) this.defaultPrevented = true;
    }
    stopPropagation() {
      this._stopped = true;
    }
  }

  function matchesSimple(el, sel) {
    const s = sel.trim();
    if (!s) return false;
    if (s === "*") return true;
    if (s.includes(",")) {
      return s.split(",").some((part) => matchesSimple(el, part));
    }
    const parts = s.split(/\s+/);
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
    return matchesCompound(el, s);
  }

  function matchesCompound(el, compound) {
    let rest = compound.trim();
    if (!rest) return false;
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
      if (!el._classSet.has(m[1])) return false;
    }
    rest = rest.replace(/\.[a-zA-Z0-9_-]+/g, "");
    const attrMatches = [...rest.matchAll(/\[([^\]=]+)(?:=["']?([^"'\]]*)["']?)?\]/g)];
    for (const m of attrMatches) {
      const actual = el.getAttribute(m[1]);
      if (actual === null) return false;
      if (m[2] !== undefined && actual !== m[2]) return false;
    }
    return true;
  }

  class StubTextNode {
    constructor(text) {
      this.nodeType = 3;
      this.nodeValue = String(text ?? "");
      this.parentNode = null;
    }
    get textContent() {
      return this.nodeValue;
    }
    set textContent(v) {
      this.nodeValue = String(v ?? "");
    }
  }

  class StubElement {
    constructor(tagName, ownerDocument) {
      this.nodeType = 1;
      this.tagName = String(tagName).toUpperCase();
      this.ownerDocument = ownerDocument;
      this.id = "";
      this.type = "";
      this.value = "";
      this.hidden = false;
      this.disabled = false;
      this.readOnly = false;
      this.style = {};
      this.childNodes = [];
      this.parentNode = null;
      this._attributes = new Map();
      this._listeners = new Map();
      this._classSet = new Set();
      this._textReads = 0;
    }
    get className() {
      return [...this._classSet].join(" ");
    }
    set className(val) {
      this._classSet = new Set(String(val || "").split(/\s+/).filter(Boolean));
    }
    get parentElement() {
      return this.parentNode?.nodeType === 1 ? this.parentNode : null;
    }
    get children() {
      return this.childNodes.filter((n) => n.nodeType === 1);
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
      const siblings = this.parentElement.children;
      const idx = siblings.indexOf(this);
      return idx >= 0 ? siblings[idx + 1] ?? null : null;
    }
    get textContent() {
      this._textReads += 1;
      return this.childNodes.map((n) => n.textContent).join("");
    }
    set textContent(val) {
      this.childNodes = [];
      const str = String(val ?? "");
      if (str.length > 0) {
        const tn = new StubTextNode(str);
        tn.parentNode = this;
        this.childNodes.push(tn);
      }
    }
    setAttribute(name, val) {
      const sVal = String(val);
      this._attributes.set(name, sVal);
      if (name === "id") this.id = sVal;
      if (name === "class") this.className = sVal;
      if (name === "hidden") this.hidden = true;
    }
    getAttribute(name) {
      if (name === "id" && this.id) return this.id;
      if (name === "class" && this.className) return this.className;
      return this._attributes.has(name) ? this._attributes.get(name) : null;
    }
    appendChild(child) {
      if (child.parentNode && typeof child.parentNode.removeChild === "function") {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    remove() {
      this.parentNode?.removeChild?.(this);
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (matchesSimple(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (matchesSimple(child, selector)) out.push(child);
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
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this._listeners.get(type)?.delete(fn);
    }
    dispatchEvent(event) {
      for (const fn of this._listeners.get(event.type) ?? []) {
        fn(event);
      }
      return !event.defaultPrevented;
    }
    focus() {}
    blur() {}
    click() {
      this.dispatchEvent(new StubEvent("click", { bubbles: true, cancelable: true }));
    }
  }

  const doc = {
    documentElement: null,
    body: null,
    createElement(tag) {
      return new StubElement(tag, doc);
    },
    createTextNode(text) {
      return new StubTextNode(text);
    },
    querySelectorAll(selector) {
      return doc.documentElement.querySelectorAll(selector);
    },
    querySelector(selector) {
      return doc.documentElement.querySelector(selector);
    },
    getElementById(id) {
      return doc.querySelector(`#${id}`);
    },
  };
  doc.documentElement = new StubElement("html", doc);
  doc.body = new StubElement("body", doc);
  doc.documentElement.appendChild(doc.body);

  let computedStyleCalls = 0;
  const computedStyleTargets = [];
  const winListeners = new Map();
  const win = {
    document: doc,
    location: { href: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314` },
    Event: StubEvent,
    InputEvent: StubEvent,
    KeyboardEvent: StubEvent,
    MouseEvent: StubEvent,
    FocusEvent: StubEvent,
    getComputedStyle(el) {
      computedStyleCalls += 1;
      computedStyleTargets.push(el);
      return { display: "block", visibility: "visible" };
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      for (const fn of [...(winListeners.get(evt.type) ?? [])]) {
        fn(evt);
      }
    },
  };

  return {
    doc,
    win,
    winListeners,
    getComputedStyleCalls: () => computedStyleCalls,
    getComputedStyleTargets: () => computedStyleTargets,
    resetComputedStyleCalls: () => {
      computedStyleCalls = 0;
      computedStyleTargets.length = 0;
    },
  };
}

describe("v5.16 Phase 02: Content DOM Traversal, Reflow Guard, Lazy Boot & Bundle Split", () => {
  it("1. PERF-004: Bottom-up O(N) buildLabelIndex & hasAnyConsultationMarker perform 0 ancestor .textContent reads, preserve order/tie-breaking, support stub DOMs, and short-circuit countMatchedMarkers", () => {
    const { doc, win } = createRealLikeDomHarness();

    // Build deep multi-level consultation form with real nodeType=3 text nodes, pruned controls, and large table
    const mainEl = doc.createElement("main");
    const formEl = doc.createElement("form");
    formEl.className = "ant-form";
    mainEl.appendChild(formEl);
    doc.body.appendChild(mainEl);

    const bigSection = doc.createElement("div");
    const bigRow = doc.createElement("div");
    for (let i = 0; i < 12; i += 1) {
      const span = doc.createElement("span");
      span.appendChild(
        doc.createTextNode(
          `Diễn biến lâm sàng lần ${i}: bệnh nhân ổn định, không sốt, tiếp tục theo dõi sát. `
        )
      );
      bigRow.appendChild(span);
    }
    bigSection.appendChild(bigRow);
    formEl.appendChild(bigSection);

    // Split inline spans inside a label (tests bottom-up child concatenation)
    const item1 = doc.createElement("div");
    item1.className = "ant-form-item";
    const label1 = doc.createElement("label");
    const partA = doc.createElement("span");
    partA.appendChild(doc.createTextNode("Loại "));
    const partB = doc.createElement("span");
    partB.appendChild(doc.createTextNode("hội chẩn *"));
    label1.appendChild(partA);
    label1.appendChild(partB);
    const prunedSelect = doc.createElement("div");
    prunedSelect.className = "ant-select";
    prunedSelect.appendChild(doc.createTextNode("Hội chẩn thường"));
    item1.appendChild(label1);
    item1.appendChild(prunedSelect);
    formEl.appendChild(item1);

    const item2 = doc.createElement("div");
    item2.className = "ant-form-item";
    const label2 = doc.createElement("label");
    label2.appendChild(doc.createTextNode("Cấp hội chẩn *"));
    item2.appendChild(label2);
    formEl.appendChild(item2);

    const item3 = doc.createElement("div");
    item3.className = "ant-form-item";
    const label3 = doc.createElement("label");
    label3.appendChild(doc.createTextNode("12. Loại PT *"));
    item3.appendChild(label3);
    formEl.appendChild(item3);

    // Equal-depth sibling tie-breaking ("Chủ trì" appears twice at same depth)
    const tieWrap = doc.createElement("div");
    const tieFirst = doc.createElement("label");
    tieFirst.appendChild(doc.createTextNode("Chủ trì"));
    const tieSecond = doc.createElement("label");
    tieSecond.appendChild(doc.createTextNode("Chủ trì"));
    tieWrap.appendChild(tieFirst);
    tieWrap.appendChild(tieSecond);
    formEl.appendChild(tieWrap);

    // Hidden element and modal wrap should be pruned when skipHidden/excludeModals are set
    const hiddenEl = doc.createElement("div");
    hiddenEl.style.display = "none";
    hiddenEl.appendChild(doc.createTextNode("Nhãn Ẩn"));
    formEl.appendChild(hiddenEl);

    const modalWrap = doc.createElement("div");
    modalWrap.className = "ant-modal-wrap";
    modalWrap.appendChild(doc.createTextNode("Nhãn Trong Modal"));
    formEl.appendChild(modalWrap);

    // Reset counters and verify 0 ancestor .textContent reads
    const ancestors = [doc.body, mainEl, formEl, bigSection, bigRow, item1, label1, item2, item3, tieWrap];
    for (const a of ancestors) {
      a._textReads = 0;
    }

    const indexFull = buildLabelIndex(formEl, {
      skipHidden: true,
      excludeModals: true,
      normalizer: normalizeConsultationLabel,
      includeFolded: true,
    });
    for (const a of ancestors) {
      assert.equal(a._textReads, 0, `Ancestor ${a.tagName}.${a.className} must have 0 .textContent reads`);
    }
    assert.equal(prunedSelect._textReads, 0, "Pruned .ant-select must have 0 .textContent reads");
    assert.equal(hiddenEl._textReads, 0);
    assert.equal(modalWrap._textReads, 0);

    // Equal-depth tie-breaking picks the later sibling (tieSecond)
    assert.strictEqual(indexFull.exactMap.get("chu tri")?.el, tieSecond);
    // Pruned .ant-select text is excluded, while split label text is concatenated bottom-up
    assert.equal(indexFull.texts.includes("hoi chan thuong"), false);
    assert.equal(indexFull.texts.includes("nhan an"), false);
    assert.equal(indexFull.texts.includes("nhan trong modal"), false);
    const idxLoaiHc = indexFull.texts.indexOf("loai hoi chan");
    const idxCapHc = indexFull.texts.indexOf("cap hoi chan");
    const idxLoaiPt = indexFull.texts.indexOf("loai pt");
    assert.ok(idxLoaiHc >= 0 && idxCapHc > idxLoaiHc && idxLoaiPt > idxCapHc, "Document order must be preserved");

    // { includeMaps: false } skips map population
    const indexTextsOnly = buildLabelIndex(formEl, {
      skipHidden: true,
      excludeModals: true,
      normalizer: normalizeConsultationLabel,
      includeMaps: false,
      collectTexts: true,
    });
    assert.equal(indexTextsOnly.exactMap.size, 0);
    assert.equal(indexTextsOnly.foldedMap.size, 0);
    assert.deepEqual(indexTextsOnly.texts, indexFull.texts);

    // hasAnyConsultationMarker & findConsultationContainer also trigger 0 ancestor .textContent reads
    for (const a of ancestors) {
      a._textReads = 0;
    }
    assert.equal(hasAnyConsultationMarker(formEl, ["12. Loại PT *"]), true);
    assert.equal(hasAnyConsultationMarker(formEl, ["Không Tồn Tại"]), false);
    const found = findConsultationContainer({ doc, win });
    assert.strictEqual(found?.container, formEl);
    assert.equal(found?.mode, "page");
    for (const a of ancestors) {
      assert.equal(a._textReads, 0, `findConsultationContainer/hasAnyConsultationMarker must not read ancestor .textContent on ${a.tagName}`);
    }

    // Stub-DOM compatibility:
    // (a) childless .textContent-only leaves + .children-only containers (no childNodes)
    let childrenOnlyParentReads = 0;
    const childlessLeafA = { tagName: "SPAN", children: [], textContent: "Chẩn đoán ", getAttribute: () => null };
    const childlessLeafB = { tagName: "SPAN", children: [], textContent: "ra viện", getAttribute: () => null };
    const childrenOnlyLabel = {
      tagName: "LABEL",
      children: [childlessLeafA, childlessLeafB],
      getAttribute: () => null,
      get textContent() {
        childrenOnlyParentReads += 1;
        return this.children.map((c) => c.textContent).join("");
      },
    };
    const childrenOnlyRoot = {
      tagName: "DIV",
      children: [childrenOnlyLabel],
      getAttribute: () => null,
    };
    const stubIdxA = buildLabelIndex(childrenOnlyRoot);
    assert.equal(childrenOnlyParentReads, 0, ".children-only container must not trigger .textContent getter");
    assert.strictEqual(stubIdxA.exactMap.get("chan doan ra vien") ?? stubIdxA.exactMap.get("Chẩn đoán ra viện")?.el, childrenOnlyLabel);

    // (b) nodeType === undefined element stubs inside childNodes + >maxLabelLength leaf skip
    const stubRootB = {
      tagName: "DIV",
      childNodes: [
        { tagName: "LABEL", childNodes: [], textContent: "Tiên lượng", getAttribute: () => null },
        { tagName: "P", childNodes: [], textContent: "x".repeat(DEFAULT_MAX_LABEL_TEXT_LENGTH + 5), getAttribute: () => null },
      ],
      getAttribute: () => null,
    };
    const stubIdxB = buildLabelIndex(stubRootB, { normalizer: normalizeConsultationLabel });
    assert.equal(stubIdxB.exactMap.has("tien luong"), true);
    assert.equal(stubIdxB.texts.length, 1, "Leaf > 200 chars must be skipped");
    assert.equal(hasAnyConsultationMarker(stubRootB, ["Tiên lượng"]), true);

    // (c) countMatchedMarkers short-circuits at threshold
    let consumed = 0;
    function* textStream() {
      const items = ["loai hoi chan", "cap hoi chan", "tien luong", "unused-1", "unused-2"];
      for (const item of items) {
        consumed += 1;
        yield item;
      }
    }
    const matchedCount = countMatchedMarkers(
      textStream(),
      ["loai hoi chan", "cap hoi chan", "tien luong"],
      2
    );
    assert.equal(matchedCount, 2);
    assert.equal(consumed, 2, "countMatchedMarkers must stop consuming inputs immediately at threshold=2");
  });

  it("2. PERF-019: isModalStillOpen uses 0 getComputedStyle() calls and autofillDischargeModal skips locateFieldControl rescans for inspection.fieldStates found:false (except newly expanded section fields)", async () => {
    const {
      doc,
      win,
      getComputedStyleCalls,
      getComputedStyleTargets,
      resetComputedStyleCalls,
    } = createRealLikeDomHarness();

    // Unit checks for isModalStillOpen across all liveness/visibility states with stub DOM (isConnected undefined vs false)
    const stubWrap = { parentNode: doc.body, style: {}, hidden: false, className: "ant-modal-wrap", getAttribute: () => null };
    assert.equal(isModalStillOpen({ modalWrap: stubWrap }, win), true);
    assert.equal(isModalStillOpen({ modalWrap: { ...stubWrap, parentNode: null } }, win), false);
    assert.equal(isModalStillOpen({ modalWrap: { ...stubWrap, isConnected: false } }, win), false);
    assert.equal(isModalStillOpen({ modalWrap: { ...stubWrap, style: { display: "none" } } }, win), false);
    assert.equal(isModalStillOpen({ modalWrap: { ...stubWrap, style: { visibility: "hidden" } } }, win), false);
    assert.equal(isModalStillOpen({ modalWrap: { ...stubWrap, hidden: true } }, win), false);
    assert.equal(isModalStillOpen({ modalWrap: { ...stubWrap, getAttribute: (k) => (k === "aria-hidden" ? "true" : null) } }, win), false);
    assert.equal(isModalStillOpen({ modalWrap: { ...stubWrap, className: "ant-modal-wrap ant-modal-wrap-hidden" } }, win), false);
    assert.equal(getComputedStyleCalls(), 0);

    // Build Discharge Modal with 1 present non-section field (chanDoanRaVienMoTa)
    // and 1 collapsed "Thông tin khác" section that mounts tenTruongKhoa ONLY when clicked!
    const modalWrap = doc.createElement("div");
    modalWrap.className = "ant-modal-wrap";
    const modalContent = doc.createElement("div");
    modalContent.className = "ant-modal-content";
    modalWrap.appendChild(modalContent);
    doc.body.appendChild(modalWrap);

    const chanDoanRow = doc.createElement("div");
    chanDoanRow.className = "ant-form-item";
    const chanDoanLabel = doc.createElement("label");
    chanDoanLabel.textContent = "Chẩn đoán ra viện (mô tả chi tiết)";
    const chanDoanTextarea = doc.createElement("textarea");
    chanDoanRow.appendChild(chanDoanLabel);
    chanDoanRow.appendChild(chanDoanTextarea);
    modalContent.appendChild(chanDoanRow);

    // Collapsed section
    const collapseItem = doc.createElement("div");
    collapseItem.className = "ant-collapse-item";
    const collapseHeader = doc.createElement("div");
    collapseHeader.className = "ant-collapse-header";
    collapseHeader.setAttribute("aria-expanded", "false");
    collapseHeader.textContent = "Thông tin khác";
    const collapseContent = doc.createElement("div");
    collapseContent.className = "ant-collapse-content ant-collapse-content-inactive";
    collapseItem.appendChild(collapseHeader);
    collapseItem.appendChild(collapseContent);
    modalContent.appendChild(collapseItem);

    // Mount tenTruongKhoa textarea/select only when collapseHeader is clicked
    const headRow = doc.createElement("div");
    headRow.className = "ant-form-item";
    const headLabel = doc.createElement("label");
    headLabel.textContent = "Tên trưởng khoa*";
    const headTextarea = doc.createElement("textarea");
    headRow.appendChild(headLabel);
    headRow.appendChild(headTextarea);

    collapseHeader.addEventListener("click", () => {
      collapseHeader.setAttribute("aria-expanded", "true");
      collapseItem.className = "ant-collapse-item ant-collapse-item-active";
      collapseContent.className = "ant-collapse-content";
      collapseContent.appendChild(headRow);
    });

    // Spy on modalContent.querySelectorAll to count locateFieldControl rescans
    let modalQuerySelectorAllCalls = 0;
    const origQsa = modalContent.querySelectorAll.bind(modalContent);
    modalContent.querySelectorAll = (sel) => {
      modalQuerySelectorAllCalls += 1;
      return origQsa(sel);
    };

    // Case A: Precomputed inspection has found:false for missing non-section fields AND section fields,
    // while "Thông tin khác" is initially collapsed -> expanding it sets expandedSectionNow = true
    // so section fields can resolve, while non-section missing fields trigger 0 locateFieldControl rescans.
    const fieldStates = {};
    for (const spec of DISCHARGE_FIELD_SPECS) {
      fieldStates[spec.key] = { ...spec, found: false, isEmpty: true, text: "", tags: [] };
    }
    fieldStates.chanDoanRaVienMoTa = {
      ...fieldStates.chanDoanRaVienMoTa,
      found: true,
    };

    const precomputedInspection = {
      ok: true,
      modal: { modalWrap, modalContent, titleText: "Thông tin ra viện" },
      controlsByKey: { chanDoanRaVienMoTa: chanDoanTextarea },
      fieldStates,
      occupiedFields: [],
      emptyFields: [fieldStates.chanDoanRaVienMoTa],
      missingControls: [],
      hasOccupiedFields: false,
    };

    resetComputedStyleCalls();
    modalQuerySelectorAllCalls = 0;

    const resA = await autofillDischargeModal({
      surgeryData: { chanDoan: "Thoát vị đĩa đệm L4-L5", tenDichVu: "Lấy nhân thoát vị" },
      settings: DEFAULT_DISCHARGE_SETTINGS,
      templateCase: TEMPLATE_CASES.LUNG,
      dischargeMode: DISCHARGE_MODES.RA_VIEN,
      mode: AUTOFILL_MODES.OVERWRITE_ALL,
      inspection: precomputedInspection,
      doc,
      win,
      pollIntervalMs: 1,
      timeoutMs: 20,
    });

    assert.equal(resA.ok, true);
    assert.equal(
      getComputedStyleTargets().includes(modalWrap),
      false,
      "isModalStillOpen must call getComputedStyle 0 times on modalWrap"
    );
    assert.equal(
      chanDoanTextarea.value,
      "Thoát vị đĩa đệm L4-L5",
      "Present non-section field must be filled"
    );
    assert.ok(
      resA.warnings.some((w) => w.key === "loiDanBacSi" && w.code === "MISSING_CONTROL"),
      "Missing non-section field must still report MISSING_CONTROL warning without rescanning"
    );

    // After expansion, collapseContent was queried once for findCollapseSection + once per section field (3 section fields)
    // and NEVER for the 9 missing non-section fields!
    const callsWithSectionExpansion = modalQuerySelectorAllCalls;
    assert.ok(
      callsWithSectionExpansion <= 10,
      `Expected <= 10 modal querySelectorAll calls (only for section expansion/fields, 0 for 9 missing non-section fields), got ${callsWithSectionExpansion}`
    );

    // Case B: When section was ALREADY expanded during inspection, missing fields (both section and non-section) trigger 0 locateFieldControl rescans
    resetComputedStyleCalls();
    modalQuerySelectorAllCalls = 0;
    const resB = await autofillDischargeModal({
      surgeryData: { chanDoan: "Thoát vị đĩa đệm L4-L5", tenDichVu: "Lấy nhân thoát vị" },
      settings: DEFAULT_DISCHARGE_SETTINGS,
      templateCase: TEMPLATE_CASES.LUNG,
      dischargeMode: DISCHARGE_MODES.RA_VIEN,
      mode: AUTOFILL_MODES.OVERWRITE_ALL,
      inspection: precomputedInspection,
      doc,
      win,
      pollIntervalMs: 1,
      timeoutMs: 20,
    });
    assert.equal(resB.ok, true);
    assert.equal(getComputedStyleCalls(), 0);
    // Only findCollapseSection() runs once when encountering the first section field (alreadyExpanded: true -> 1 querySelectorAll)
    assert.equal(
      modalQuerySelectorAllCalls,
      1,
      `Expected only 1 querySelectorAll (findCollapseSection check) and 0 locateFieldControl rescans when section already expanded, got ${modalQuerySelectorAllCalls}`
    );

    // Case C: Modal hidden mid-loop triggers MODAL_CLOSED with 0 getComputedStyle calls
    resetComputedStyleCalls();
    modalWrap.className = "ant-modal-wrap ant-modal-wrap-hidden";
    const resClosed = await autofillDischargeModal({
      surgeryData: { chanDoan: "Thoát vị đĩa đệm L4-L5", tenDichVu: "Lấy nhân thoát vị" },
      settings: DEFAULT_DISCHARGE_SETTINGS,
      inspection: precomputedInspection,
      doc,
      win,
      pollIntervalMs: 1,
      timeoutMs: 20,
    });
    assert.equal(resClosed.ok, false);
    assert.equal(resClosed.code, "MODAL_CLOSED");
    assert.equal(getComputedStyleCalls(), 0);
  });

  it("3. PERF-018: content-main.js has minimal static graph (constants + url-parser only), 0 idle storage/listener/Intl/DOM/observer activity, and fresh lazy settings on autofill triggers", async () => {
    const contentMainPath = path.join(SRC_ROOT, "content/content-main.js");
    const contentMainSource = fs.readFileSync(contentMainPath, "utf8");
    const contentGraph = [...collectStaticGraph(contentMainPath)].map((p) =>
      path.relative(EXTENSION_ROOT, p).split(path.sep).join("/")
    );

    assert.deepEqual(
      contentGraph.sort(),
      [
        "src/content/content-main.js",
        "src/shared/constants.js",
        "src/shared/url-parser.js",
      ],
      `content-main.js static graph must exclude discharge-domain & discharge-settings, got: ${contentGraph.join(", ")}`
    );
    assert.match(contentMainSource, /import\(["']\.\.\/shared\/discharge-domain\.js["']\)/);
    assert.match(contentMainSource, /import\(["']\.\.\/shared\/discharge-settings\.js["']\)/);
    assert.equal(/chrome\.runtime\.getURL\s*\(/.test(contentMainSource), false);

    // Manifest web_accessible_resources must cover src/content/*.js chunks
    const manifest = JSON.parse(fs.readFileSync(path.join(EXTENSION_ROOT, "manifest.json"), "utf8"));
    const warResources = (manifest.web_accessible_resources ?? []).flatMap((e) => e.resources ?? []);
    assert.ok(warResources.includes("src/content/*.js"));

    const { doc, win } = createRealLikeDomHarness();
    let storageGetCalls = 0;
    let storageOnChangedAddCalls = 0;
    let intlConstructCount = 0;
    let mutationObserverCount = 0;
    let timerCalls = 0;

    let currentSettings = {
      ...DEFAULT_DISCHARGE_SETTINGS,
      templateCase: TEMPLATE_CASES.LUNG,
      dischargeMode: DISCHARGE_MODES.RA_VIEN,
    };

    const messageListeners = new Set();
    const sentMessages = [];
    const runtime = {
      id: "ext-phase-02",
      onMessage: {
        addListener: (fn) => messageListeners.add(fn),
        removeListener: (fn) => messageListeners.delete(fn),
      },
      sendMessage: async (msg) => {
        sentMessages.push(msg);
        if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_CONTEXT) {
          return { ok: true, data: { triggers: [], bodyFields: [], demographics: { phrase: "Nam 50 tuổi" } } };
        }
        return { ok: true };
      },
    };
    const storage = {
      async get() {
        storageGetCalls += 1;
        return { [STORAGE_KEYS.DISCHARGE_SETTINGS]: currentSettings };
      },
    };
    const storageOnChanged = {
      addListener() {
        storageOnChangedAddCalls += 1;
      },
      removeListener() {},
    };

    const OrigIntlDateTimeFormat = globalThis.Intl.DateTimeFormat;
    const OrigMutationObserver = globalThis.MutationObserver;
    const OrigSetTimeout = globalThis.setTimeout;
    const OrigSetInterval = globalThis.setInterval;

    globalThis.Intl.DateTimeFormat = function TrackedDateTimeFormat(...args) {
      intlConstructCount += 1;
      return new OrigIntlDateTimeFormat(...args);
    };
    globalThis.MutationObserver = class TrackedMO {
      constructor() {
        mutationObserverCount += 1;
      }
      observe() {}
      disconnect() {}
    };
    globalThis.setTimeout = (...args) => {
      timerCalls += 1;
      return OrigSetTimeout(...args);
    };
    globalThis.setInterval = (...args) => {
      timerCalls += 1;
      return OrigSetInterval(...args);
    };

    const dischargeSettingsSeen = [];
    const consultationSettingsSeen = [];
    let containerVisible = false;

    const cleanup = initContentApp({
      doc,
      win,
      runtime,
      storage,
      storageOnChanged,
      loadDischargeModules: async () => ({
        AUTOFILL_MODES,
        inspectDischargeModalOccupancy: async () => ({ ok: true, hasOccupiedFields: false, occupiedFields: [] }),
        autofillDischargeModal: async (args) => {
          dischargeSettingsSeen.push(args.settings);
          return { ok: true, filledCount: 14, skippedCount: 0, warningCount: 0 };
        },
        showDischargeConflictModal: () => {
          throw new Error("Unexpected conflict modal");
        },
      }),
      loadConsultationModules: async () => ({
        findConsultationContainer: () => (containerVisible ? { container: doc.body } : null),
        autofillConsultationForm: async (args) => {
          consultationSettingsSeen.push(args.settings);
          return { ok: true, filledCount: 11, warningCount: 0 };
        },
        showDischargeConflictModal: () => {
          throw new Error("Unexpected conflict modal");
        },
      }),
    });

    try {
      // Idle HIS page boot assertions
      assert.equal(storageGetCalls, 0, "Idle boot must perform 0 storage.local.get calls");
      assert.equal(storageOnChangedAddCalls, 0, "Idle boot must register 0 storage.onChanged listeners");
      assert.equal(intlConstructCount, 0, "Idle boot must perform 0 Intl.DateTimeFormat constructions");
      assert.equal(doc.body.children.length, 0, "Idle boot must inject 0 DOM elements");
      assert.equal(mutationObserverCount, 0, "Idle boot must construct 0 MutationObservers");
      assert.equal(timerCalls, 0, "Idle boot must schedule 0 timers");

      // Persisted bfcache pageshow restore must also stay at 0 storage/Intl calls
      win.dispatchEvent({ type: "pageshow", persisted: true });
      assert.equal(storageGetCalls, 0, "pageshow must perform 0 storage.local.get calls");
      assert.equal(storageOnChangedAddCalls, 0);
      assert.equal(intlConstructCount, 0);

      const dispatchMsg = (msg) =>
        new Promise((resolve) => {
          const listener = [...messageListeners][0];
          const isAsync = listener(msg, {}, (res) => resolve({ isAsync, res }));
          if (!isAsync) resolve({ isAsync, res: undefined });
        });

      // Trigger 1: AUTOFILL_DISCHARGE loads settings lazily from storage ("lung")
      const run1 = await dispatchMsg({
        type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
        nbDotDieuTriId: "597314",
        surgeryData: { chanDoan: "Thoát vị đĩa đệm", tenDichVu: "Giải ép" },
      });
      assert.equal(run1.res.ok, true);
      assert.equal(storageGetCalls, 1);
      assert.equal(dischargeSettingsSeen[0].templateCase, TEMPLATE_CASES.LUNG);

      // Update storage externally (no storage.onChanged listener) and trigger again -> fresh "co" loaded!
      currentSettings = {
        ...DEFAULT_DISCHARGE_SETTINGS,
        templateCase: TEMPLATE_CASES.CO,
        dischargeMode: DISCHARGE_MODES.CHUYEN_TUYEN,
      };
      const run2 = await dispatchMsg({
        type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
        nbDotDieuTriId: "597314",
        surgeryData: { chanDoan: "Thoát vị đĩa đệm cổ", tenDichVu: "ACDF" },
      });
      assert.equal(run2.res.ok, true);
      assert.equal(storageGetCalls, 2, "Second autofill trigger must reload fresh settings");
      assert.equal(dischargeSettingsSeen[1].templateCase, TEMPLATE_CASES.CO);

      // Explicit message.settings bypasses storage.local.get
      const runExplicit = await dispatchMsg({
        type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
        nbDotDieuTriId: "597314",
        settings: { ...DEFAULT_DISCHARGE_SETTINGS, templateCase: TEMPLATE_CASES.LUNG },
        surgeryData: { chanDoan: "Thoát vị đĩa đệm", tenDichVu: "Giải ép" },
      });
      assert.equal(runExplicit.res.ok, true);
      assert.equal(storageGetCalls, 2, "Explicit message.settings must skip storage.local.get");
      assert.equal(dischargeSettingsSeen[2].templateCase, TEMPLATE_CASES.LUNG);

      // Consultation early exit when not open makes 0 storage.get & 0 GET_CONSULTATION_CONTEXT
      const consultClosed = await dispatchMsg({
        type: MESSAGE_TYPES.RUN_CONSULTATION_AUTOFILL_FROM_POPUP,
        nbDotDieuTriId: "597314",
      });
      assert.equal(consultClosed.res.ok, false);
      assert.equal(consultClosed.res.code, "CONSULTATION_NOT_OPEN");
      assert.equal(storageGetCalls, 2);
      assert.equal(sentMessages.length, 0);

      // Consultation open loads fresh settings lazily
      containerVisible = true;
      const consultOpen = await dispatchMsg({
        type: MESSAGE_TYPES.RUN_CONSULTATION_AUTOFILL_FROM_POPUP,
        nbDotDieuTriId: "597314",
      });
      assert.equal(consultOpen.res.ok, true);
      assert.equal(storageGetCalls, 3);
      assert.equal(consultationSettingsSeen[0].templateCase, TEMPLATE_CASES.CO);

      // Storage read error falls back cleanly to DEFAULT_DISCHARGE_SETTINGS
      const failingStorageRes = await dispatchMsg({
        type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
        nbDotDieuTriId: "597314",
        surgeryData: { chanDoan: "Thoát vị đĩa đệm", tenDichVu: "Giải ép" },
      });
      assert.equal(failingStorageRes.res.ok, true);

      // Simulate storage throwing on next call
      storage.get = async () => {
        storageGetCalls += 1;
        throw new Error("Storage unavailable");
      };
      const fallbackRes = await dispatchMsg({
        type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
        nbDotDieuTriId: "597314",
        surgeryData: { chanDoan: "Thoát vị đĩa đệm", tenDichVu: "Giải ép" },
      });
      assert.equal(fallbackRes.res.ok, true);
      assert.equal(
        dischargeSettingsSeen[dischargeSettingsSeen.length - 1].templateCase,
        DEFAULT_DISCHARGE_SETTINGS.templateCase
      );

      // Non-persisted pagehide cleans up message listener cleanly
      win.dispatchEvent({ type: "pagehide", persisted: false });
      assert.equal(messageListeners.size, 0);
    } finally {
      cleanup();
      globalThis.Intl.DateTimeFormat = OrigIntlDateTimeFormat;
      globalThis.MutationObserver = OrigMutationObserver;
      globalThis.setTimeout = OrigSetTimeout;
      globalThis.setInterval = OrigSetInterval;
    }
  });

  it("4. PERF-017: consultation-autofill-engine & locator exclude cover-sheet-domain/ui-helpers, consultation-autofill-domain is pure with lazy Intl, and consultation-domain preserves === identity", async () => {
    const engineGraph = [...collectStaticGraph(path.join(SRC_ROOT, "content/consultation-autofill-engine.js"))].map((p) =>
      path.relative(EXTENSION_ROOT, p).split(path.sep).join("/")
    );
    const locatorGraph = [...collectStaticGraph(path.join(SRC_ROOT, "content/consultation-modal-locator.js"))].map((p) =>
      path.relative(EXTENSION_ROOT, p).split(path.sep).join("/")
    );

    for (const [name, graph] of [
      ["consultation-autofill-engine.js", engineGraph],
      ["consultation-modal-locator.js", locatorGraph],
    ]) {
      for (const forbidden of [
        "src/shared/cover-sheet-domain.js",
        "src/shared/ui-helpers.js",
        "src/shared/discharge-domain.js",
        "src/shared/his-parser.js",
        "src/shared/consultation-domain.js",
      ]) {
        assert.equal(graph.includes(forbidden), false, `${name} static graph must exclude ${forbidden}`);
      }
      assert.equal(
        graph.includes("src/shared/consultation-autofill-domain.js"),
        true,
        `${name} static graph must include consultation-autofill-domain.js`
      );
    }

    // Shared layer purity & lazy Intl check on consultation-autofill-domain.js
    const autofillDomainPath = path.join(SRC_ROOT, "shared/consultation-autofill-domain.js");
    const { imports, source } = extractStaticImports(autofillDomainPath);
    assert.deepEqual(
      imports.map((p) => path.relative(SRC_ROOT, p).split(path.sep).join("/")),
      ["shared/constants.js"]
    );
    const stripped = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.equal(/\bwindow\b/.test(stripped), false);
    assert.equal(/\bdocument\b/.test(stripped), false);
    assert.equal(/\bchrome\./.test(stripped), false);

    // Verify lazy Intl.DateTimeFormat instantiation via fresh dynamic import with query string
    let intlCount = 0;
    const OrigIntl = globalThis.Intl.DateTimeFormat;
    globalThis.Intl.DateTimeFormat = function SpyIntl(...args) {
      intlCount += 1;
      return new OrigIntl(...args);
    };
    try {
      const freshUrl = `${pathToFileURL(autofillDomainPath).href}?v516p02=${Date.now()}`;
      const freshMod = await import(freshUrl);
      assert.equal(intlCount, 0, "Importing consultation-autofill-domain.js must instantiate 0 Intl.DateTimeFormat objects at top level");

      // First UTC birth date triggers lazy Intl construction once, second reuses cached instance
      const demo1 = freshMod.extractPatientDemographics(
        { gioiTinh: 1, ngaySinh: "1980-01-15T00:00:00Z" },
        { nowMs: Date.UTC(2026, 5, 1) }
      );
      assert.equal(demo1.genderText, "Nam");
      assert.equal(demo1.ageYears, 46);
      assert.equal(intlCount, 1);

      const demo2 = freshMod.extractPatientDemographics(
        { gioiTinh: 2, ngaySinh: "1990-02-10T00:00:00Z" },
        { nowMs: Date.UTC(2026, 5, 1) }
      );
      assert.equal(demo2.genderText, "Nữ");
      assert.equal(demo2.ageYears, 36);
      assert.equal(intlCount, 1, "Subsequent calls must reuse lazily initialized Intl.DateTimeFormat");
    } finally {
      globalThis.Intl.DateTimeFormat = OrigIntl;
    }

    // Strict === re-export identity for all 10 extracted consultation autofill symbols
    for (const symbolName of [
      "CONSULTATION_SELECT_DEFAULTS",
      "CONSULTATION_TEXT_TEMPLATES",
      "CONSULTATION_FIELD_SPECS",
      "formatDemographicPhrase",
      "extractPatientDemographics",
      "extractPatientDepartment",
      "resolveConsultationDepartment",
      "resolveConsultationStaff",
      "buildConsultationPreOpSummaryText",
      "buildConsultationAutofillPayload",
    ]) {
      assert.strictEqual(
        consultationDomain[symbolName],
        consultationAutofillDomain[symbolName],
        `consultationDomain.${symbolName} must === consultationAutofillDomain.${symbolName}`
      );
    }

    // Strict === re-export identity for all 8 P205 queue helpers from ui-helpers.js
    for (const symbolName of [
      "computeP205L2QueueDisplay",
      "getP205L2BatchStateStorageKey",
      "getP205L2QueueStorageKey",
      "removeP205L2QueueItem",
      "sanitizeP205L2BatchState",
      "sanitizeP205L2Queue",
      "sanitizeP205L2QueueItem",
      "upsertP205L2Queue",
    ]) {
      assert.strictEqual(
        consultationDomain[symbolName],
        uiHelpers[symbolName],
        `consultationDomain.${symbolName} must === uiHelpers.${symbolName}`
      );
    }

    // Functional sanity on split helpers
    const clinicDept = consultationAutofillDomain.resolveConsultationDepartment({
      routeType: "clinic_consultation",
      patientSource: { tenKhoaNb: "Khoa Khám bệnh" },
    });
    assert.equal(clinicDept?.id, 180);
    const payload = consultationAutofillDomain.buildConsultationAutofillPayload({
      patientRecord: { gioiTinh: 1, tuoi: 55, tenKhoaNb: "Phẫu thuật Cột sống", maKhoaNb: "B015" },
      settings: DEFAULT_DISCHARGE_SETTINGS,
      jwtSigner: { nhanVienId: 99, userName: "VD01263", fullName: "BS Test" },
    });
    assert.equal(payload.demographics.phrase, "Nam 55 tuổi");
    assert.equal(payload.triggers.length, 3);
    assert.ok(payload.bodyFields.length >= 10);
  });
});
