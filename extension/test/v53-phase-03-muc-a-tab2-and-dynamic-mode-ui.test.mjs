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
} from "../src/shared/constants.js";
import { computeMucADisplay } from "../src/shared/ui-helpers.js";
import { initContentApp } from "../src/content/content-main.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");

const flushMicrotasks = async (cycles = 12) => {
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

function createTrackedStorage(initial = {}) {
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

    const el = {
      tagName: String(tagName).toUpperCase(),
      nodeType: 1,
      style: {},
      type: "",
      title: "",
      _listeners: listeners,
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
    ["referral-section", "section"],
    ["referral-title", "span"],
    ["referral-badge", "span"],
    ["referral-p036-badge", "span"],
    ["referral-p060-badge", "span"],
    ["referral-p1324-badge", "span"],
    ["referral-p025-badge", "span"],
    ["referral-p054-badge", "span"],
    ["referral-info", "div"],
    ["discharge-sign-btn", "button"],
    ["referral-sign-btn", "button"],
    ["referral-status", "div"],
    ["muc-a-section", "section"],
    ["muc-a-badge", "span"],
    ["muc-a-check-btn", "button"],
    ["muc-a-subbadge", "span"],
    ["muc-a-info", "div"],
    ["muc-a-open-btn", "button"],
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
    if (
      id === "settings-section" ||
      id === "panel-consultation" ||
      id === "auth-error-banner" ||
      id === "referral-p054-badge" ||
      id === "referral-sign-btn"
    ) {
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

function makeDualModeForms({
  p036Signed = false,
  p060Signed = false,
  p1324Exists = true,
  p1324Signed = false,
  p025Exists = true,
  p025Total = 1,
  p025SignedCount = 0,
  p054Exists = false,
  p054Signed = false,
  p054SignerName = null,
} = {}) {
  return {
    P036: { exists: true, signed: p036Signed, totalCount: 1, signedCount: p036Signed ? 1 : 0 },
    P060: { exists: true, signed: p060Signed, totalCount: 1, signedCount: p060Signed ? 1 : 0 },
    P1324: {
      exists: p1324Exists,
      signed: p1324Exists && p1324Signed,
      totalCount: p1324Exists ? 1 : 0,
      signedCount: p1324Exists && p1324Signed ? 1 : 0,
    },
    P025: {
      exists: p025Exists,
      signed: p025Exists && p025Total > 0 && p025SignedCount === p025Total,
      totalCount: p025Exists ? p025Total : 0,
      signedCount: p025Exists ? p025SignedCount : 0,
    },
    P054: {
      exists: p054Exists,
      signed: p054Exists && p054Signed,
      totalCount: p054Exists ? 1 : 0,
      signedCount: p054Exists && p054Signed ? 1 : 0,
      signerName: p054SignerName,
    },
  };
}

describe("v5.3 Phase 03: Move Mục A [HC] to Tab 2 & Dynamic Mode-Driven UI", () => {
  it("1. verifies static DOM/CSS parity: Mục A in Tab 2 above P205, 0 Mục A in Tab 1, and explicit [hidden] rules", () => {
    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    const popupCss = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.css"), "utf8");
    const popupJs = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.js"), "utf8");

    assert.equal(typeof computeMucADisplay, "function");

    // Tab 1 Cover Sheet section has 0 Mục A badges/buttons
    const coverSectionMatch = popupHtml.match(
      /<section id="cover-sheet-section"[\s\S]*?<\/section>/
    );
    assert.ok(coverSectionMatch, "Expected #cover-sheet-section in popup.html");
    assert.doesNotMatch(coverSectionMatch[0], /cover-sheet-muca-badge|cover-sheet-open-btn|Mục A/);

    // Tab 2 orders preop -> consultation-autofill -> muc-a-section -> consultation-extract-section
    const tab2Match = popupHtml.match(/<section id="panel-consultation"[\s\S]*?<\/div>\s*<section id="settings-section"/);
    assert.ok(tab2Match, "Expected #panel-consultation in popup.html");
    const tab2Html = tab2Match[0];
    const idxPreop = tab2Html.indexOf('id="preop-prep-section"');
    const idxAutofill = tab2Html.indexOf('id="consultation-autofill-section"');
    const idxMucA = tab2Html.indexOf('id="muc-a-section"');
    const idxExtract = tab2Html.indexOf('id="consultation-extract-section"');
    assert.ok(idxPreop >= 0 && idxAutofill > idxPreop && idxMucA > idxAutofill && idxExtract > idxMucA);

    assert.match(popupHtml, /id="referral-title"/);
    assert.match(popupHtml, /id="referral-p025-badge"/);
    assert.match(popupHtml, /id="referral-p054-badge"/);
    assert.match(popupHtml, /id="discharge-sign-btn"/);
    assert.match(popupHtml, /id="referral-sign-btn"/);
    assert.doesNotMatch(popupHtml, /referral-section-subtle/);
    assert.doesNotMatch(popupJs, /referral-section-subtle/);

    // Explicit [hidden] { display: none; } CSS rules in popup.css
    assert.match(popupCss, /\.btn\[hidden\]\s*\{[\s\S]*?display:\s*none/);
    assert.match(popupCss, /\.badge\[hidden\]\s*\{[\s\S]*?display:\s*none/);

    // Headless content-main mounts 0 floating DOM nodes
    const harness = createDomHarness();
    const { storage, storageOnChanged } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const cleanup = initContentApp({
      doc: harness.doc,
      win: harness.win,
      runtime: { id: "ext", onMessage: { addListener() {}, removeListener() {} }, sendMessage: async () => ({ ok: true }) },
      storage,
      storageOnChanged,
    });
    assert.equal(harness.doc.getElementById("his-surgery-helper-root"), null);
    cleanup();
  });

  it("4. verifies Popup Tab 1 -> Tab 2 Mục A cache sharing, direct Consultation route hydration, mode toggle, and P054 preservation", async () => {
    // Case A: patient_detail -> Tab 1 caches mucA, Tab 2 switch issues ONLY GET_CONSULTATION_STATUS (0 duplicate GET_COVER_SHEET_STATUS)
    const harnessA = createDomHarness(`${HIS_WEB_ORIGIN}/popup.html`);
    const elsA = buildPopupDomFromIds(harnessA.doc);
    const { storage: storageA, storageOnChanged: storageOnChangedA } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        ...DEFAULT_DISCHARGE_SETTINGS,
        dischargeMode: DISCHARGE_MODES.RA_VIEN,
      },
    });
    const rpcCallsA = [];
    const createdTabsA = [];
    let mucASignedAfterRefresh = false;

    const popupA = await initPopupApp({
      doc: harnessA.doc,
      win: harnessA.win,
      tabs: {
        async query() {
          return [
            {
              id: 21,
              url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/566701`,
            },
          ];
        },
        async create(opts) {
          createdTabsA.push(opts);
          return opts;
        },
      },
      runtime: {
        id: "test-extension-id",
        async sendMessage(msg) {
          rpcCallsA.push(msg.type);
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
                patientId: "566701",
                signed: true,
                allSigned: true,
                coverSheet: { signed: true },
                mucB: { exists: true, signed: true },
                mucA: mucASignedAfterRefresh
                  ? { exists: true, signed: true, signerName: "Lê Văn Bình" }
                  : { exists: true, signed: false },
              },
            };
          }
          if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
            return {
              ok: true,
              data: {
                mode: msg.mode,
                patientId: "566701",
                forms: makeDualModeForms({
                  p036Signed: true,
                  p060Signed: true,
                  p1324Exists: true,
                  p1324Signed: true,
                  p025Exists: true,
                  p025Total: 2,
                  p025SignedCount: 1,
                  p054Exists: true,
                  p054Signed: false,
                  p054SignerName: "Vũ Văn Cường",
                }),
                hasExistingReferral: true,
                signed: false,
                soPhieu: "47780/2026/GCT",
                hospitalName: "BV Bạch Mai",
                signerName: "Vũ Văn Cường",
              },
            };
          }
          if (msg.type === MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS) {
            return {
              ok: true,
              status: "signed_all",
              message: "Đã gán ký thành công: P025 (2889429).",
              data: {
                mode: DISCHARGE_MODES.RA_VIEN,
                patientId: "566701",
                forms: makeDualModeForms({
                  p036Signed: true,
                  p060Signed: true,
                  p1324Exists: true,
                  p1324Signed: true,
                  p025Exists: true,
                  p025Total: 2,
                  p025SignedCount: 2,
                  p054Exists: false,
                }),
                hasExistingReferral: false,
                signed: false,
                soPhieu: null,
                hospitalName: null,
                signerName: null,
              },
            };
          }
          if (msg.type === MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS) {
            return {
              ok: true,
              status: "signed_all",
              message: "Đã gán kí 4 tờ chuyển tuyến thành công.",
              data: {
                mode: DISCHARGE_MODES.CHUYEN_TUYEN,
                patientId: "566701",
                forms: makeDualModeForms({
                  p036Signed: true,
                  p060Signed: true,
                  p1324Exists: true,
                  p1324Signed: true,
                  p025Exists: true,
                  p025Total: 2,
                  p025SignedCount: 2,
                  p054Exists: true,
                  p054Signed: true,
                  p054SignerName: "Vũ Văn Cường",
                }),
                hasExistingReferral: true,
                signed: true,
                soPhieu: "47780/2026/GCT",
                hospitalName: "BV Bạch Mai",
                signerName: "Vũ Văn Cường",
              },
            };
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
      storage: storageA,
      storageOnChanged: storageOnChangedA,
    });

    await flushMicrotasks();

    // Tab 1 Cover Sheet shows "Đã gán ký" even when Mục A is unsigned; Tab 2 Mục A shows cached "Thiếu Mục A [HC]"
    assert.equal(elsA["cover-sheet-badge"].textContent, "Đã gán ký");
    assert.equal(elsA["muc-a-badge"].textContent, "Thiếu Mục A [HC]");
    assert.equal(elsA["referral-title"].textContent, "4 tờ Ra viện");
    assert.equal(elsA["referral-p025-badge"].hidden, false);
    assert.equal(elsA["referral-p025-badge"].textContent, "P025: 1/2 đã ký");
    assert.equal(elsA["referral-p054-badge"].hidden, true);
    assert.equal(elsA["discharge-sign-btn"].hidden, false);
    assert.equal(elsA["referral-sign-btn"].hidden, true);
    assert.match(elsA["referral-info"].textContent, /Đơn thuốc \(P025\): 2 đơn \(1\/2 đã ký\)/);

    // Switch to Tab 2 -> issues ONLY GET_CONSULTATION_STATUS (0 duplicate GET_COVER_SHEET_STATUS)
    const coverCallsBeforeTab2 = rpcCallsA.filter(
      (t) => t === MESSAGE_TYPES.GET_COVER_SHEET_STATUS
    ).length;
    assert.equal(coverCallsBeforeTab2, 1);

    elsA["tab-consultation"].click();
    await flushMicrotasks();
    assert.equal(
      rpcCallsA.filter((t) => t === MESSAGE_TYPES.GET_CONSULTATION_STATUS).length,
      1
    );
    assert.equal(
      rpcCallsA.filter((t) => t === MESSAGE_TYPES.GET_COVER_SHEET_STATUS).length,
      1
    );

    // Explicit click on #muc-a-check-btn refreshes Tab 2 & Tab 1 synchronously
    mucASignedAfterRefresh = true;
    elsA["muc-a-check-btn"].click();
    await flushMicrotasks();
    assert.equal(
      rpcCallsA.filter((t) => t === MESSAGE_TYPES.GET_COVER_SHEET_STATUS).length,
      2
    );
    assert.equal(elsA["muc-a-badge"].textContent, "Đã ký");
    assert.equal(elsA["muc-a-subbadge"].textContent, "Mục A [HC]: Đã ký");

    // #muc-a-open-btn opens EMR_BA012
    elsA["muc-a-open-btn"].click();
    assert.equal(createdTabsA.length, 1);
    assert.match(createdTabsA[0].url, /\/editor\/bao-cao\/EMR_BA012\/566701/);

    // Switch back to Tab 1 -> sign 4 tờ ra viện -> preserves P054 -> toggle to Chuyển tuyến -> 0 RPCs
    elsA["tab-discharge"].click();
    elsA["discharge-sign-btn"].click();
    await flushMicrotasks();
    assert.equal(rpcCallsA.at(-1), MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS);
    assert.equal(elsA["referral-badge"].textContent, "Đủ 4/4");

    const rpcCountBeforeModeToggle = rpcCallsA.length;
    elsA["mode-chuyentuyen-btn"].click();
    assert.equal(rpcCallsA.length, rpcCountBeforeModeToggle);
    assert.equal(elsA["referral-title"].textContent, "4 tờ Chuyển tuyến");
    assert.equal(elsA["referral-p025-badge"].hidden, true);
    assert.equal(elsA["referral-p054-badge"].hidden, false);
    assert.equal(elsA["referral-p054-badge"].textContent, "P054: Chưa ký");
    assert.equal(elsA["discharge-sign-btn"].hidden, true);
    assert.equal(elsA["referral-sign-btn"].hidden, false);
    assert.equal(elsA["referral-sign-btn"].disabled, false);
    assert.equal(elsA["referral-status"].hidden, true);
    assert.match(elsA["referral-info"].textContent, /47780\/2026\/GCT/);

    elsA["referral-sign-btn"].click();
    await flushMicrotasks();
    assert.equal(rpcCallsA.at(-1), MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS);
    assert.equal(elsA["referral-badge"].textContent, "Đủ 4/4");
    assert.equal(elsA["referral-sign-btn"].disabled, true);

    harnessA.win.dispatchWindowEvent("pagehide");

    // Case B: Popup opens directly on consultation_detail (no nbDotDieuTriId in URL; startup resolve fails once -> Tab 2 auto-checks Mục A + P205)
    const harnessB = createDomHarness(`${HIS_WEB_ORIGIN}/popup.html`);
    const elsB = buildPopupDomFromIds(harnessB.doc);
    const { storage: storageB, storageOnChanged: storageOnChangedB } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const rpcCallsB = [];
    let resolveCalls = 0;

    const popupB = await initPopupApp({
      doc: harnessB.doc,
      win: harnessB.win,
      tabs: {
        async query() {
          return [
            {
              id: 22,
              url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/7701`,
            },
          ];
        },
      },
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
          if (msg.type === MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT) {
            resolveCalls += 1;
            if (resolveCalls === 1) {
              return { ok: false, code: "TRANSIENT", message: "Chưa lấy được mã BN" };
            }
            return { ok: true, data: { patientId: "587722" } };
          }
          if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
            return {
              ok: true,
              data: {
                patientId: "587722",
                signed: true,
                allSigned: true,
                coverSheet: { signed: true },
                mucB: { exists: false, signed: false },
                mucA: { exists: true, signed: false },
              },
            };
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
      storage: storageB,
      storageOnChanged: storageOnChangedB,
    });

    await flushMicrotasks();
    assert.equal(popupB.getActiveTab(), "consultation");
    assert.equal(
      rpcCallsB.filter((t) => t === MESSAGE_TYPES.GET_CONSULTATION_STATUS).length,
      1
    );
    assert.equal(
      rpcCallsB.filter((t) => t === MESSAGE_TYPES.GET_COVER_SHEET_STATUS).length,
      1
    );
    assert.equal(elsB["muc-a-badge"].textContent, "Thiếu Mục A [HC]");
    assert.equal(elsB["muc-a-open-btn"].disabled, false);

    harnessB.win.dispatchWindowEvent("pagehide");
  });
});
