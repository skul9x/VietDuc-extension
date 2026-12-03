import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CONFLICT_CHOICES,
  DEFAULT_DISCHARGE_SETTINGS,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  MUC_A_FORM_CODE,
  MUC_A_REPORT_CODE,
  MUC_A_REPORT_ID,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import {
  computeConsultationExtractDisplay,
  computeCoverSheetDisplay,
  computeMucADisplay,
  formatOriginHostLabel,
  normalizeWidgetTab,
  setupAriaTabs,
} from "../src/shared/ui-helpers.js";
import * as floatingWidgetMod from "../src/content/floating-widget.js";
import { initContentApp } from "../src/content/content-main.js";
import {
  createStaffPickerController,
  filterStaffOptions,
  initPopupApp,
  prepareStaffCatalog,
} from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");

const flushMicrotasks = async (cycles = 10) => {
  for (let i = 0; i < cycles; i += 1) {
    await Promise.resolve();
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 0));
};

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createTrackedStorage(initial = {}, { onGet = null } = {}) {
  const store = new Map(Object.entries(initial));
  const listeners = new Set();

  return {
    store,
    storageOnChanged: {
      addListener(fn) {
        listeners.add(fn);
      },
      removeListener(fn) {
        listeners.delete(fn);
      },
    },
    storage: {
      async get(keys) {
        if (typeof onGet === "function") {
          await onGet(keys);
        }
        if (keys == null) {
          return Object.fromEntries(store.entries());
        }
        const list = Array.isArray(keys)
          ? keys
          : typeof keys === "string"
            ? [keys]
            : Object.keys(keys);
        const out = {};
        for (const k of list) {
          if (store.has(k)) {
            out[k] = store.get(k);
          }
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
          for (const fn of listeners) {
            fn(changes, "local");
          }
        }
      },
      async remove(keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        for (const k of list) {
          store.delete(k);
        }
      },
    },
  };
}

function createDomHarness(
  initialUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh`
) {
  const winListeners = new Map();
  const docListeners = new Map();
  const windowOpens = [];
  let href = initialUrl;
  let onBodyChildNodesRead = null;
  let onBodyQuerySelectorAll = null;

  function matchesSelector(el, selector) {
    const s = selector.trim();
    if (!s) return false;
    if (s.startsWith("#")) return el.id === s.slice(1);
    if (s.startsWith(".")) return el.className.split(/\s+/).includes(s.slice(1));
    const attrMatch = s.match(/^\[([^\]=]+)(?:="([^"]*)")?\]$/);
    if (attrMatch) {
      const val = el.getAttribute(attrMatch[1]);
      return attrMatch[2] !== undefined ? val === attrMatch[2] : val !== null;
    }
    return el.tagName === s.toUpperCase();
  }

  function createFragment() {
    const children = [];
    return {
      nodeType: 11,
      isFragment: true,
      get children() {
        return children;
      },
      get childNodes() {
        return children;
      },
      appendChild(child) {
        child.parentNode = null;
        children.push(child);
        return child;
      },
    };
  }

  function createEl(tagName) {
    const listeners = new Map();
    const attributes = new Map();
    const children = [];
    let text = "";
    let parentNode = null;
    let shadowRoot = null;
    let id = "";
    let className = "";
    let value = "";
    let hidden = false;
    let disabled = false;
    let selected = false;
    let appendChildCalls = 0;

    const el = {
      tagName: String(tagName).toUpperCase(),
      nodeType: 1,
      style: {},
      type: "",
      title: "",
      _listeners: listeners,
      get _appendChildCalls() {
        return appendChildCalls;
      },
      resetAppendChildCalls() {
        appendChildCalls = 0;
      },
      get id() {
        return id;
      },
      set id(v) {
        id = String(v ?? "");
        attributes.set("id", id);
      },
      get className() {
        return className;
      },
      set className(v) {
        className = String(v ?? "");
        attributes.set("class", className);
      },
      get hidden() {
        return hidden;
      },
      set hidden(v) {
        hidden = Boolean(v);
      },
      get disabled() {
        return disabled;
      },
      set disabled(v) {
        disabled = Boolean(v);
      },
      get selected() {
        return selected;
      },
      set selected(v) {
        selected = Boolean(v);
      },
      get value() {
        if (el.tagName === "SELECT" && !value && children.length > 0) {
          const sel = children.find((c) => c.selected) ?? children[0];
          return sel?.value ?? "";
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
      get childNodes() {
        if (el === doc.body && typeof onBodyChildNodesRead === "function") {
          onBodyChildNodesRead();
        }
        return children;
      },
      get firstChild() {
        return children[0] ?? null;
      },
      get parentNode() {
        return parentNode;
      },
      set parentNode(v) {
        parentNode = v;
      },
      get shadowRoot() {
        return shadowRoot;
      },
      get textContent() {
        if (children.length === 0) return text;
        return text + children.map((c) => c.textContent).join("");
      },
      set textContent(v) {
        text = String(v ?? "");
        children.length = 0;
      },
      appendChild(child) {
        appendChildCalls += 1;
        if (child?.isFragment) {
          const batch = [...child.children];
          child.children.length = 0;
          for (const item of batch) {
            item.parentNode = el;
            children.push(item);
          }
          return child;
        }
        if (child.parentNode && child.parentNode !== el) {
          child.parentNode.removeChild(child);
        }
        child.parentNode = el;
        children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = children.indexOf(child);
        if (idx >= 0) {
          children.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      },
      remove() {
        if (parentNode) {
          parentNode.removeChild(el);
        }
      },
      setAttribute(name, val) {
        const str = String(val);
        attributes.set(name, str);
        if (name === "id") id = str;
        if (name === "class") className = str;
      },
      getAttribute(name) {
        return attributes.has(name) ? attributes.get(name) : null;
      },
      attachShadow() {
        shadowRoot = createEl("shadow-root");
        shadowRoot.host = el;
        return shadowRoot;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      dispatchEvent(event) {
        const evt = event?.type ? event : { type: String(event), target: el };
        if (!evt.target) evt.target = el;
        for (const fn of [...(listeners.get(evt.type) ?? [])]) {
          fn(evt);
        }
        return true;
      },
      click() {
        el.dispatchEvent({ type: "click", target: el });
      },
      focus() {
        doc.activeElement = el;
      },
      querySelector(selector) {
        return el.querySelectorAll(selector)[0] ?? null;
      },
      querySelectorAll(selector) {
        if (el === doc.body && typeof onBodyQuerySelectorAll === "function") {
          onBodyQuerySelectorAll(selector);
        }
        const results = [];
        const walk = (node) => {
          for (const child of node.children ?? []) {
            if (matchesSelector(child, selector)) results.push(child);
            if (child.shadowRoot) walk(child.shadowRoot);
            walk(child);
          }
        };
        walk(el);
        return results;
      },
    };
    return el;
  }

  const doc = {
    activeElement: null,
    body: null,
    documentElement: null,
    createElement: (tag) => createEl(tag),
    createDocumentFragment: () => createFragment(),
    getElementById(targetId) {
      return doc.body.querySelector(`#${targetId}`);
    },
    querySelector(selector) {
      return doc.body.querySelector(selector);
    },
    querySelectorAll(selector) {
      return doc.body.querySelectorAll(selector);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  doc.documentElement = createEl("html");
  doc.body = createEl("body");
  doc.documentElement.appendChild(doc.body);

  const navListeners = new Map();
  const navigation = {
    addEventListener(type, fn) {
      if (!navListeners.has(type)) navListeners.set(type, []);
      navListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = navListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  const win = {
    location: {
      get href() {
        return href;
      },
      set href(next) {
        href = next;
      },
    },
    navigation,
    open(url, target, features) {
      windowOpens.push({ url, target, features });
      return {};
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchWindowEvent(type, extra = {}) {
      for (const fn of [...(winListeners.get(type) ?? [])]) {
        fn({ type, ...extra });
      }
    },
    navigateTo(nextUrl) {
      href = nextUrl;
      for (const fn of [...(navListeners.get("currententrychange") ?? [])]) {
        fn({ type: "currententrychange" });
      }
    },
  };

  return {
    doc,
    win,
    windowOpens,
    winListeners,
    setDomWalkHooks({ onChildNodesRead, onQuerySelectorAll } = {}) {
      onBodyChildNodesRead = onChildNodesRead ?? null;
      onBodyQuerySelectorAll = onQuerySelectorAll ?? null;
    },
  };
}

function buildPopupDomFromIds(doc) {
  const ids = [
    ["origin-chip", "span"],
    ["auth-error-banner", "div"],
    ["auth-error-text", "span"],
    ["main-view", "div"],
    ["settings-toggle-btn", "button"],
    ["settings-section", "section"],
    ["settings-back-btn", "button"],
    ["tab-discharge", "button"],
    ["tab-consultation", "button"],
    ["panel-discharge", "section"],
    ["panel-consultation", "section"],
    ["case-lung-btn", "button"],
    ["case-co-btn", "button"],
    ["mode-ravien-btn", "button"],
    ["mode-chuyentuyen-btn", "button"],
    ["autofill-btn", "button"],
    ["autofill-status", "div"],
    ["patient-address-value", "div"],
    ["copy-address-btn", "button"],
    ["cover-sheet-badge", "span"],
    ["cover-sheet-p478-badge", "span"],
    ["cover-sheet-mucb-badge", "span"],
    ["cover-sheet-signer", "div"],
    ["cover-sheet-sign-btn", "button"],
    ["cover-sheet-status", "div"],
    ["muc-a-section", "section"],
    ["muc-a-badge", "span"],
    ["muc-a-subbadge", "span"],
    ["muc-a-info", "div"],
    ["muc-a-check-btn", "button"],
    ["muc-a-open-btn", "button"],
    ["muc-a-status", "div"],
    ["referral-section", "section"],
    ["referral-badge", "span"],
    ["referral-p036-badge", "span"],
    ["referral-p060-badge", "span"],
    ["referral-p1324-badge", "span"],
    ["referral-p054-badge", "span"],
    ["referral-info", "div"],
    ["referral-sign-btn", "button"],
    ["referral-status", "div"],
    ["consult-autofill-btn", "button"],
    ["consult-autofill-status", "div"],
    ["consult-extract-badge", "span"],
    ["consult-extract-check-btn", "button"],
    ["consult-extract-info", "div"],
    ["consult-extract-sign-btn", "button"],
    ["consult-extract-status", "div"],
    ["setting-case-lung", "button"],
    ["setting-case-co", "button"],
    ["setting-mode-ravien", "button"],
    ["setting-mode-chuyentuyen", "button"],
    ["reload-staff-btn", "button"],
    ["staff-status", "div"],
    ["copy-dept-head-btn", "button"],
    ["clear-secretary-btn", "button"],
    ["settings-save-btn", "button"],
    ["settings-reset-btn", "button"],
    ["settings-save-status", "div"],
    ["setting-dept-head-current", "div"],
    ["dept-head-search-input", "input"],
    ["dept-head-select", "select"],
    ["dept-head-code-input", "input"],
    ["dept-head-name-input", "input"],
    ["setting-director-current", "div"],
    ["director-search-input", "input"],
    ["director-select", "select"],
    ["director-code-input", "input"],
    ["director-name-input", "input"],
    ["setting-chair-current", "div"],
    ["chair-search-input", "input"],
    ["chair-select", "select"],
    ["chair-code-input", "input"],
    ["chair-name-input", "input"],
    ["setting-surgeon-current", "div"],
    ["surgeon-search-input", "input"],
    ["surgeon-select", "select"],
    ["surgeon-code-input", "input"],
    ["surgeon-name-input", "input"],
    ["setting-secretary-current", "div"],
    ["secretary-search-input", "input"],
    ["secretary-select", "select"],
    ["secretary-code-input", "input"],
    ["secretary-name-input", "input"],
  ];

  const tabList = doc.createElement("div");
  tabList.setAttribute("role", "tablist");
  doc.body.appendChild(tabList);

  const elements = {};
  for (const [id, tag] of ids) {
    const el = doc.createElement(tag);
    el.id = id;
    if (id === "settings-section" || id === "panel-consultation" || id === "auth-error-banner") {
      el.hidden = true;
    }
    if (id === "tab-discharge" || id === "tab-consultation") {
      tabList.appendChild(el);
    } else {
      doc.body.appendChild(el);
    }
    elements[id] = el;
  }
  return elements;
}

describe("v5.2 Phase 03: UI Code Splitting, Lazy Content/Popup UX & Mục A [HC] Card UI", () => {
  it("1. verifies module graph decoupling, ui-helpers.js purity, re-exports, and computeCoverSheetDisplay matrix", () => {
    const uiHelpersSrc = readFileSync(
      resolve(EXTENSION_ROOT, "src/shared/ui-helpers.js"),
      "utf8"
    );
    const uiHelpersCode = uiHelpersSrc
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(uiHelpersCode, /\b(window|document|chrome)\b/);

    const popupSrc = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.js"), "utf8");
    assert.match(popupSrc, /from "\.\.\/shared\/ui-helpers\.js"/);
    assert.doesNotMatch(popupSrc, /floating-widget\.js/);
    assert.doesNotMatch(popupSrc, /"unload"/);

    const contentMainSrc = readFileSync(
      resolve(EXTENSION_ROOT, "src/content/content-main.js"),
      "utf8"
    );
    const staticImportLines = contentMainSrc
      .split("\n")
      .filter((line) => /^\s*import(?:\s|\{|\*)/.test(line) || /^\s*}\s*from\b/.test(line))
      .join("\n");
    for (const lazyModule of [
      "discharge-autofill-engine.js",
      "discharge-modal-locator.js",
      "consultation-autofill-engine.js",
      "consultation-modal-locator.js",
      "discharge-conflict-modal.js",
    ]) {
      assert.equal(
        staticImportLines.includes(lazyModule),
        false,
        `Expected zero static import of ${lazyModule}`
      );
      assert.match(contentMainSrc, new RegExp(`import\\("\\.\\/${lazyModule}"\\)`));
    }
    assert.match(contentMainSrc, /CONFLICT_CHOICES/);

    assert.equal(floatingWidgetMod.formatOriginHostLabel, formatOriginHostLabel);
    assert.equal(floatingWidgetMod.normalizeWidgetTab, normalizeWidgetTab);
    assert.equal(floatingWidgetMod.setupAriaTabs, setupAriaTabs);
    assert.equal(floatingWidgetMod.computeCoverSheetDisplay, computeCoverSheetDisplay);
    assert.equal(
      floatingWidgetMod.computeConsultationExtractDisplay,
      computeConsultationExtractDisplay
    );

    const unchecked = computeCoverSheetDisplay();
    assert.equal(unchecked.badgeText, "Chưa kiểm tra");
    assert.equal(unchecked.badgeTone, "badge-muted");
    assert.equal("mucABadge" in unchecked, false);
    assert.equal(unchecked.allSigned, false);

    const missingBoth = computeCoverSheetDisplay({
      checked: true,
      signed: false,
      coverSheet: { signed: false },
      mucB: { exists: false, signed: false },
    });
    assert.equal(missingBoth.badgeText, "Chưa gán ký");
    assert.equal(missingBoth.badgeTone, "badge-warn");
    assert.equal(missingBoth.mucBBadge.text, "Mục B (P116): Không có");

    const partialMucB = computeCoverSheetDisplay({
      checked: true,
      partial: true,
      coverSheet: { signed: true },
      mucB: { exists: true, signed: false },
    });
    assert.equal(partialMucB.allSigned, false);
    assert.equal(partialMucB.badgeText, "Thiếu Mục B (P116)");
    assert.equal(partialMucB.badgeTone, "badge-warn");

    const missingP478 = computeCoverSheetDisplay({
      checked: true,
      coverSheet: { signed: false },
      mucB: { exists: true, signed: true },
    });
    assert.equal(missingP478.allSigned, false);
    assert.equal(missingP478.badgeText, "Thiếu P478");
    assert.equal(missingP478.badgeTone, "badge-warn");

    const signedCoverAndMucB = computeCoverSheetDisplay({
      checked: true,
      coverSheet: { signed: true },
      mucB: { exists: true, signed: true },
      mucA: { exists: true, signed: false },
    });
    assert.equal(signedCoverAndMucB.allSigned, true);
    assert.equal(signedCoverAndMucB.badgeText, "Đã gán ký");
    assert.equal(signedCoverAndMucB.badgeTone, "badge-ok");
    assert.equal(signedCoverAndMucB.buttonText, "Đã gán ký");

    // Decoupled Mục A [HC] view-model assertions
    const mucAUnchecked = computeMucADisplay();
    assert.equal(mucAUnchecked.badgeText, "Chưa kiểm tra");
    assert.equal(mucAUnchecked.subBadge.text, "Mục A [HC]: Chưa kiểm tra");
    assert.equal(mucAUnchecked.subBadge.tone, "badge-muted");

    const mucAMissing = computeMucADisplay({ checked: true, mucA: { exists: false, signed: false } });
    assert.equal(mucAMissing.badgeText, "Không có");
    assert.equal(mucAMissing.subBadge.text, "Mục A [HC]: Không có");
    assert.equal(mucAMissing.subBadge.tone, "badge-muted");

    const mucAUnsigned = computeMucADisplay({ checked: true, mucA: { exists: true, signed: false } });
    assert.equal(mucAUnsigned.badgeText, "Thiếu Mục A [HC]");
    assert.equal(mucAUnsigned.badgeTone, "badge-warn");
    assert.equal(mucAUnsigned.subBadge.text, "Mục A [HC]: Chưa ký");
    assert.equal(mucAUnsigned.subBadge.tone, "badge-warn");

    const mucASigned = computeMucADisplay({ checked: true, mucA: { exists: true, signed: true } });
    assert.equal(mucASigned.badgeText, "Đã ký");
    assert.equal(mucASigned.badgeTone, "badge-ok");
    assert.equal(mucASigned.subBadge.text, "Mục A [HC]: Đã ký");
    assert.equal(mucASigned.subBadge.tone, "badge-ok");
  });

  it("2. enforces lazy Shadow DOM mount on /danh-sach, Mục A widget UX, single address DOM walk, dynamic autofill, and smart P205 rescan skip", async () => {
    const harness = createDomHarness(`${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh`);
    const { storage, storageOnChanged } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });

    let addressWalkCount = 0;
    let createWidgetCalls = 0;
    let loadDischargeCalls = 0;
    let autofillModalCalls = 0;
    let consultationStatusCalls = 0;
    let totalConsultationsToReturn = 1;
    let runtimeMessageListener = null;

    const sentMessages = [];
    const runtime = {
      id: "test-extension-id",
      onMessage: {
        addListener(fn) {
          runtimeMessageListener = fn;
        },
        removeListener(fn) {
          if (runtimeMessageListener === fn) {
            runtimeMessageListener = null;
          }
        },
      },
      async sendMessage(msg) {
        sentMessages.push(msg);
        if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
          return {
            ok: true,
            data: {
              patientId: "587722",
              signed: true,
              allSigned: true,
              signerName: "BS Test",
              coverSheet: { signed: true },
              mucB: { exists: true, signed: true },
              mucA: {
                exists: true,
                signed: false,
                editorUrl: `${HIS_WEB_ORIGIN}/editor/bao-cao/${MUC_A_REPORT_CODE}/587722?maPhieuKy=${MUC_A_FORM_CODE}&baoCaoId=${MUC_A_REPORT_ID}`,
              },
            },
          };
        }
        if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS) {
          consultationStatusCalls += 1;
          if (totalConsultationsToReturn === 1) {
            return {
              ok: true,
              data: {
                patientId: "587722",
                hasConsultations: true,
                hasUnsignedExtract: true,
                allSigned: false,
                totalConsultationsCount: 1,
                targetConsultation: { id: "901" },
                latestConsultation: { id: "901", exists: true, signed: false },
                consultations: [{ id: "901", exists: true, signed: false }],
              },
            };
          }
          return {
            ok: true,
            data: {
              patientId: "587722",
              hasConsultations: true,
              hasUnsignedExtract: true,
              allSigned: false,
              totalConsultationsCount: 2,
              targetConsultation: { id: "902" },
              latestConsultation: { id: "902", exists: true, signed: false },
              consultations: [{ id: "902", exists: true, signed: false }],
            },
          };
        }
        if (msg.type === MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT) {
          return {
            ok: true,
            status: "assigned",
            data: {
              patientId: "587722",
              consultationId: msg.consultationId ?? "901",
              signed: true,
              trangThai: 10,
              lichSuKyId: 777,
              signerName: "BS Hội chẩn",
            },
            message: "Đã gán ký Trích biên bản hội chẩn (P205) thành công.",
          };
        }
        return { ok: true, data: {} };
      },
    };

    const cleanup = initContentApp({
      doc: harness.doc,
      win: harness.win,
      runtime,
      storage,
      storageOnChanged,
      createWidget: (opts) => {
        createWidgetCalls += 1;
        return floatingWidgetMod.createFloatingWidget(opts);
      },
      loadDischargeModules: async () => {
        loadDischargeCalls += 1;
        return {
          AUTOFILL_MODES: { OVERWRITE_ALL: "overwrite_all", FILL_EMPTY_ONLY: "fill_empty_only" },
          inspectDischargeModalOccupancy: async () => ({
            ok: true,
            hasOccupiedFields: false,
            occupiedFields: [],
          }),
          autofillDischargeModal: async () => {
            autofillModalCalls += 1;
            return { ok: true, filledCount: 14, skippedCount: 0, warningCount: 0, warnings: [] };
          },
          showDischargeConflictModal: () => ({
            promise: Promise.resolve(CONFLICT_CHOICES.CANCEL),
            close: () => {},
          }),
        };
      },
    });

    await flushMicrotasks();

    // Non-patient route mounts 0 Shadow DOM nodes
    assert.equal(createWidgetCalls, 0);
    assert.equal(harness.doc.body.children.length, 0);

    // Track address DOM walks on patient_detail without address in DOM
    harness.setDomWalkHooks({
      onQuerySelectorAll(selector) {
        if (selector === ".patient-header-banner") {
          addressWalkCount += 1;
        }
      },
    });

    harness.win.navigateTo(
      `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`
    );
    await flushMicrotasks();

    assert.equal(createWidgetCalls, 1);
    const host = harness.doc.getElementById("his-surgery-helper-root");
    assert.ok(host);
    assert.equal(host.hidden, false);
    assert.equal(addressWalkCount, 1);

    const sr = host.shadowRoot;
    assert.equal(sr.querySelector(".cover-sheet-title").textContent, "Bìa BA & Mục B [HC]");
    assert.equal(sr.querySelector(".cover-sheet-muca-badge"), null);
    assert.equal(sr.querySelector(".cover-sheet-open-btn"), null);
    assert.equal(
      sr.querySelector(".muc-a-subbadge").textContent,
      "Mục A [HC]: Chưa kiểm tra"
    );
    assert.equal(sr.querySelector(".muc-a-open-btn").textContent, "Mở Mục A [HC]");

    // Clicking check twice walks address DOM 0 additional times on the same no-address route
    sr.querySelector(".cover-sheet-check-btn").click();
    await flushMicrotasks();
    sr.querySelector(".cover-sheet-check-btn").click();
    await flushMicrotasks();
    assert.equal(addressWalkCount, 1);

    // Tab 1 stays "Đã gán ký" while Tab 2 Mục A [HC] shows "Thiếu Mục A [HC]" & open btn enabled
    assert.equal(sr.querySelector(".cover-sheet-badge").textContent, "Đã gán ký");
    assert.match(sr.querySelector(".cover-sheet-badge").className, /badge-ok/);
    assert.equal(sr.querySelector(".cover-sheet-sign-btn").disabled, true);
    assert.equal(sr.querySelector(".cover-sheet-sign-btn").textContent, "Đã gán ký");
    assert.equal(sr.querySelector(".muc-a-badge").textContent, "Thiếu Mục A [HC]");
    assert.match(sr.querySelector(".muc-a-badge").className, /badge-warn/);
    assert.equal(sr.querySelector(".muc-a-subbadge").textContent, "Mục A [HC]: Chưa ký");
    assert.equal(sr.querySelector(".muc-a-open-btn").disabled, false);

    sr.querySelector(".muc-a-open-btn").click();
    assert.equal(harness.windowOpens.length, 1);
    assert.match(harness.windowOpens[0].url, /\/editor\/bao-cao\/EMR_BA012\/587722/);
    assert.equal(harness.windowOpens[0].target, "_blank");
    assert.equal(harness.windowOpens[0].features, "noopener,noreferrer");

    // Dynamic autofill module loading (cached across repeated calls)
    let popupResp1 = null;
    await new Promise((res) => {
      runtimeMessageListener(
        {
          type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
          nbDotDieuTriId: "587722",
          surgeryData: { chanDoan: "Thoát vị đĩa đệm L4-L5", tenDichVu: "Vi phẫu" },
        },
        {},
        (r) => {
          popupResp1 = r;
          res();
        }
      );
    });
    assert.equal(popupResp1.ok, true);
    assert.equal(loadDischargeCalls, 1);
    assert.equal(autofillModalCalls, 1);

    await new Promise((res) => {
      runtimeMessageListener(
        {
          type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
          nbDotDieuTriId: "587722",
          surgeryData: { chanDoan: "Thoát vị đĩa đệm L4-L5", tenDichVu: "Vi phẫu" },
        },
        {},
        () => res()
      );
    });
    assert.equal(loadDischargeCalls, 1);
    assert.equal(autofillModalCalls, 2);

    // Single-consultation P205 sign skips redundant GET_CONSULTATION_STATUS rescan
    sr.querySelector("#tab-consultation").click();
    await flushMicrotasks();
    assert.equal(consultationStatusCalls, 1);
    assert.equal(sr.querySelector(".consult-extract-sign-btn").hidden, false);

    sr.querySelector(".consult-extract-sign-btn").click();
    await flushMicrotasks();
    assert.equal(consultationStatusCalls, 1);
    assert.equal(sr.querySelector(".consult-extract-badge").textContent, "Đã gán ký");

    // Multi-consultation (totalConsultationsCount: 2, 1 scanned) still rescans after P205 sign
    totalConsultationsToReturn = 2;
    harness.win.navigateTo(
      `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587723`
    );
    await flushMicrotasks();
    sr.querySelector("#tab-consultation").click();
    await flushMicrotasks();
    assert.equal(consultationStatusCalls, 2);

    sr.querySelector(".consult-extract-sign-btn").click();
    await flushMicrotasks();
    assert.equal(consultationStatusCalls, 3);

    cleanup();
  });

  it("3. verifies Popup parallel startup/Tab 1 hydration, lazy Tab 2, Mục A UI parity, and pagehide-only lifecycle", async () => {
    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    assert.match(popupHtml, /Bìa BA &amp; Mục B \[HC\]/);
    assert.doesNotMatch(popupHtml, /id="cover-sheet-muca-badge"/);
    assert.doesNotMatch(popupHtml, /id="cover-sheet-open-btn"/);
    assert.match(popupHtml, /id="muc-a-section"/);
    assert.match(popupHtml, /id="muc-a-badge"/);
    assert.match(popupHtml, /id="muc-a-subbadge"/);
    assert.match(popupHtml, /id="muc-a-open-btn"/);
    assert.match(popupHtml, /Mở Mục A \[HC\]/);

    // Case A: patient_detail route -> parallel startup, parallel Tab 1, 0 Tab 2 calls until click
    const harnessA = createDomHarness(`${HIS_WEB_ORIGIN}/popup.html`);
    const elsA = buildPopupDomFromIds(harnessA.doc);

    const settingsDeferred = createDeferred();
    const tabsQueryDeferred = createDeferred();
    const coverDeferred = createDeferred();
    const referralDeferred = createDeferred();

    const { storage, storageOnChanged } = createTrackedStorage(
      { [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS } },
      {
        onGet: async () => {
          await settingsDeferred.promise;
        },
      }
    );

    const events = [];
    const createdTabs = [];
    const rpcCalls = [];

    const tabs = {
      async query() {
        events.push("tabs.query:start");
        return tabsQueryDeferred.promise;
      },
      async create(opts) {
        createdTabs.push(opts);
        return opts;
      },
    };

    const runtime = {
      id: "test-extension-id",
      async sendMessage(msg) {
        rpcCalls.push(msg.type);
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return {
            ok: true,
            hasToken: true,
            webOrigin: HIS_WEB_ORIGIN,
            signer: {
              nhanVienId: 100,
              displayLabel: "NV100 - BS A",
              isExpired: false,
            },
          };
        }
        if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
          events.push("cover:start");
          return coverDeferred.promise;
        }
        if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
          events.push("referral:start");
          return referralDeferred.promise;
        }
        if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS) {
          return {
            ok: true,
            data: {
              hasConsultations: false,
              hasUnsignedExtract: false,
              allSigned: false,
            },
          };
        }
        return { ok: true, data: {} };
      },
    };

    const popupPromise = initPopupApp({
      doc: harnessA.doc,
      win: harnessA.win,
      runtime,
      tabs,
      storage,
      storageOnChanged,
    });

    await flushMicrotasks();
    // Both settings load & tabs.query start concurrently before either resolves
    assert.equal(events.includes("tabs.query:start"), true);
    assert.equal(harnessA.winListeners.has("pagehide"), true);
    assert.equal(harnessA.winListeners.has("unload"), false);

    settingsDeferred.resolve();
    tabsQueryDeferred.resolve([
      {
        id: 11,
        url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`,
      },
    ]);
    await flushMicrotasks();

    // Tab 1 hydration dispatches Cover Sheet & Referral concurrently
    assert.equal(events.includes("cover:start"), true);
    assert.equal(events.includes("referral:start"), true);

    // Even if referral check rejects, Cover Sheet still hydrates cleanly
    referralDeferred.reject(new Error("transient referral error"));
    coverDeferred.resolve({
      ok: true,
      data: {
        patientId: "587722",
        signed: true,
        allSigned: true,
        signerName: "BS A",
        coverSheet: { signed: true },
        mucB: { exists: true, signed: true },
        mucA: { exists: false, signed: false },
      },
    });

    await popupPromise;
    await flushMicrotasks();

    // 0 GET_CONSULTATION_STATUS calls while on Tab 1
    assert.equal(
      rpcCalls.filter((t) => t === MESSAGE_TYPES.GET_CONSULTATION_STATUS).length,
      0
    );
    assert.equal(elsA["cover-sheet-badge"].textContent, "Đã gán ký");
    assert.equal(elsA["cover-sheet-sign-btn"].disabled, true);

    // Tab 2 shares cached Mục A state from Tab 1 with 0 duplicate GET_COVER_SHEET_STATUS calls
    elsA["tab-consultation"].click();
    await flushMicrotasks();
    assert.equal(
      rpcCalls.filter((t) => t === MESSAGE_TYPES.GET_COVER_SHEET_STATUS).length,
      1
    );
    assert.equal(elsA["muc-a-subbadge"].textContent, "Mục A [HC]: Không có");
    assert.equal(elsA["muc-a-open-btn"].disabled, false);

    // Clicking "Mở Mục A [HC]" in Tab 2 opens EMR_BA012 even when Mục A [HC]: Không có
    elsA["muc-a-open-btn"].click();
    assert.equal(createdTabs.length, 1);
    assert.match(createdTabs[0].url, /\/editor\/bao-cao\/EMR_BA012\/587722/);
    assert.match(createdTabs[0].url, /maPhieuKy=P123/);
    assert.match(createdTabs[0].url, /baoCaoId=463/);

    // Tab 2 lazy-loaded GET_CONSULTATION_STATUS once and does not re-fetch on tab bounce
    assert.equal(
      rpcCalls.filter((t) => t === MESSAGE_TYPES.GET_CONSULTATION_STATUS).length,
      1
    );
    elsA["tab-discharge"].click();
    elsA["tab-consultation"].click();
    await flushMicrotasks();
    assert.equal(
      rpcCalls.filter((t) => t === MESSAGE_TYPES.GET_CONSULTATION_STATUS).length,
      1
    );

    harnessA.win.dispatchWindowEvent("pagehide");

    // Case B: consultation_create route auto-loads Tab 2 + "Thiếu Mục A [HC]" header badge
    const harnessB = createDomHarness(`${HIS_WEB_ORIGIN}/popup.html`);
    const elsB = buildPopupDomFromIds(harnessB.doc);
    const { storage: storageB, storageOnChanged: storageOnChangedB } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const rpcCallsB = [];

    const popupB = await initPopupApp({
      doc: harnessB.doc,
      win: harnessB.win,
      runtime: {
        id: "test-extension-id",
        async sendMessage(msg) {
          rpcCallsB.push(msg.type);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return {
              ok: true,
              hasToken: true,
              webOrigin: HIS_WEB_ORIGIN,
              signer: { nhanVienId: 100, displayLabel: "NV100 - BS A", isExpired: false },
            };
          }
          if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
            return {
              ok: true,
              data: {
                patientId: "587722",
                signed: true,
                allSigned: true,
                coverSheet: { signed: true },
                mucB: { exists: true, signed: true },
                mucA: { exists: true, signed: false },
              },
            };
          }
          if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
            return { ok: true, data: { forms: {}, hasExistingReferral: false } };
          }
          if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS) {
            return {
              ok: true,
              data: { hasConsultations: false, hasUnsignedExtract: false, allSigned: false },
            };
          }
          return { ok: true, data: {} };
        },
      },
      tabs: {
        async query() {
          return [
            {
              id: 12,
              url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=587722`,
            },
          ];
        },
      },
      storage: storageB,
      storageOnChanged: storageOnChangedB,
    });

    assert.equal(popupB.getActiveTab(), "consultation");
    assert.equal(
      rpcCallsB.filter((t) => t === MESSAGE_TYPES.GET_CONSULTATION_STATUS).length,
      1
    );
    assert.equal(elsB["cover-sheet-badge"].textContent, "Đã gán ký");
    assert.equal(elsB["cover-sheet-sign-btn"].disabled, true);
    assert.equal(elsB["muc-a-badge"].textContent, "Thiếu Mục A [HC]");
    assert.match(elsB["muc-a-badge"].className, /badge-warn/);
    assert.equal(elsB["muc-a-subbadge"].textContent, "Mục A [HC]: Chưa ký");
    assert.equal(elsB["muc-a-open-btn"].disabled, false);

    harnessB.win.dispatchWindowEvent("pagehide");
  });

  it("4. benchmarks 2,000-row Staff Picker with DocumentFragment, _searchText, 120ms debounce, pagehide cleanup, and forceRefresh", async () => {
    const rawCatalog = Array.from({ length: 2000 }, (_, i) => {
      const num = String(i + 1).padStart(4, "0");
      const name = i === 1234 ? "Nguyễn Văn Cường" : `Bác sĩ Mẫu ${num}`;
      return {
        id: i + 1,
        ma: `NV${num}`,
        ten: name,
        tenChucVu: i === 1234 ? "Phó trưởng khoa" : "Bác sĩ điều trị",
        label: `NV${num} - ${name}`,
      };
    });

    const prepared = prepareStaffCatalog(rawCatalog);
    assert.equal(prepared.length, 2000);
    assert.equal(typeof prepared[1234]._searchText, "string");
    assert.match(prepared[1234]._searchText, /nguyen van cuong/);

    // Backward-compatible un-prepared filterStaffOptions still works
    assert.equal(filterStaffOptions(rawCatalog, "nguyen van cuong").length, 1);
    assert.equal(filterStaffOptions(prepared, "pho truong khoa").length, 1);

    const harness = createDomHarness(`${HIS_WEB_ORIGIN}/popup.html`);
    const searchInput = harness.doc.createElement("input");
    const selectEl = harness.doc.createElement("select");
    const currentEl = harness.doc.createElement("div");

    const picker = createStaffPickerController(
      {
        codeKey: "departmentHeadCode",
        nameKey: "departmentHeadName",
        defaultCode: "NV0001",
        defaultName: "Bác sĩ Mẫu 0001",
        currentEl,
        searchInput,
        selectEl,
      },
      {
        doc: harness.doc,
        getStaffCatalog: () => prepared,
        searchDebounceMs: 120,
      }
    );

    selectEl.resetAppendChildCalls();
    picker.renderOptions();
    assert.equal(selectEl._appendChildCalls, 1);
    assert.equal(selectEl.children.length, 2000);

    // 5 rapid keystrokes collapse into 1 render after ~120ms
    selectEl.resetAppendChildCalls();
    for (const q of ["n", "ng", "ngu", "nguy", "nguyen cuong"]) {
      searchInput.value = q;
      searchInput.dispatchEvent({ type: "input" });
    }
    assert.equal(selectEl._appendChildCalls, 0);

    // Also test filter with accent-insensitive query matching exact row
    searchInput.value = "nguyen van cuong";
    searchInput.dispatchEvent({ type: "input" });
    assert.equal(selectEl._appendChildCalls, 0);

    await new Promise((res) => setTimeout(res, 160));
    assert.equal(selectEl._appendChildCalls, 1);
    assert.equal(selectEl.children.length, 1);
    assert.equal(selectEl.children[0].value, "NV1235");

    // Cleanup cancels pending debounce timer
    selectEl.resetAppendChildCalls();
    searchInput.value = "NV0002";
    searchInput.dispatchEvent({ type: "input" });
    picker.cleanup();
    await new Promise((res) => setTimeout(res, 160));
    assert.equal(selectEl._appendChildCalls, 0);

    // Verify reloadStaffBtn in Popup sends forceRefresh: true
    const popupHarness = createDomHarness(`${HIS_WEB_ORIGIN}/popup.html`);
    const popupEls = buildPopupDomFromIds(popupHarness.doc);
    const { storage, storageOnChanged } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const staffRequests = [];

    await initPopupApp({
      doc: popupHarness.doc,
      win: popupHarness.win,
      runtime: {
        id: "test-extension-id",
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return {
              ok: true,
              hasToken: true,
              webOrigin: HIS_WEB_ORIGIN,
              signer: { nhanVienId: 100, displayLabel: "NV100 - BS A", isExpired: false },
            };
          }
          if (msg.type === MESSAGE_TYPES.GET_STAFF_DIRECTORY) {
            staffRequests.push(msg);
            return { ok: true, data: rawCatalog.slice(0, 5) };
          }
          return { ok: true, data: {} };
        },
      },
      tabs: {
        async query() {
          return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh` }];
        },
      },
      storage,
      storageOnChanged,
    });

    popupEls["settings-toggle-btn"].click();
    await flushMicrotasks();
    assert.equal(staffRequests.length, 1);
    assert.equal(Boolean(staffRequests[0].forceRefresh), false);

    popupEls["reload-staff-btn"].click();
    await flushMicrotasks();
    assert.equal(staffRequests.length, 2);
    assert.equal(staffRequests[1].forceRefresh, true);

    popupHarness.win.dispatchWindowEvent("pagehide");
  });
});
