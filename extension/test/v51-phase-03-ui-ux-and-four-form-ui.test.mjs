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
import { initContentApp } from "../src/content/content-main.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");

const flushMicrotasks = async (cycles = 8) => {
  for (let i = 0; i < cycles; i += 1) {
    await Promise.resolve();
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 15));
};

const flushPromises = async (cycles = 12) => {
  for (let i = 0; i < cycles; i += 1) {
    await Promise.resolve();
  }
};

function createTrackedStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  const listeners = new Set();

  const storageOnChanged = {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
  };

  const storage = {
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
  };

  return { storage, storageOnChanged, store };
}

function createDomHarness(initialUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`) {
  const docListeners = new Map();
  const winListeners = new Map();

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

  function buildEvent(startNode, rawEvent) {
    let stopped = false;
    let defaultPrevented = false;
    const path = [];
    let cursor = startNode;
    while (cursor) {
      path.push(cursor);
      cursor = cursor.parentNode ?? cursor.host ?? null;
    }
    path.push(doc);

    return {
      event: {
        ...rawEvent,
        target: rawEvent?.target ?? startNode,
        get defaultPrevented() {
          return defaultPrevented;
        },
        preventDefault() {
          defaultPrevented = true;
        },
        stopPropagation() {
          stopped = true;
        },
        composedPath() {
          return [...path];
        },
      },
      isStopped: () => stopped,
    };
  }

  function dispatchWithBubbling(startNode, rawEvent) {
    const { event, isStopped } = buildEvent(startNode, rawEvent);
    let cursor = startNode;
    while (cursor && !isStopped()) {
      const handlers = cursor._listeners?.get(event.type) ?? [];
      for (const fn of [...handlers]) {
        fn(event);
        if (isStopped()) break;
      }
      if (isStopped()) break;
      cursor = cursor.parentNode ?? cursor.host ?? null;
    }

    if (!isStopped() && startNode !== doc) {
      for (const fn of [...(docListeners.get(event.type) ?? [])]) {
        fn(event);
        if (isStopped()) break;
      }
    }
    return event;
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
        parentNode?.removeChild(el);
      },
      setAttribute(name, val) {
        const key = String(name);
        const strVal = String(val);
        attributes.set(key, strVal);
        if (key === "id") id = strVal;
        if (key === "class") className = strVal;
      },
      getAttribute(name) {
        return attributes.has(String(name)) ? attributes.get(String(name)) : null;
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
      dispatchEvent(rawEvent) {
        return dispatchWithBubbling(el, rawEvent);
      },
      click() {
        if (disabled) return;
        dispatchWithBubbling(el, { type: "click", target: el });
      },
      focus() {
        doc.activeElement = el;
      },
      attachShadow(opts) {
        const root = createEl("#shadow-root");
        root.mode = opts?.mode ?? "open";
        root.host = el;
        shadowRoot = root;
        return root;
      },
      queryAll(predicate) {
        const out = [];
        for (const child of children) {
          if (predicate(child)) out.push(child);
          out.push(...child.queryAll(predicate));
        }
        return out;
      },
      querySelector(selector) {
        return el.queryAll((node) => matchesSelector(node, selector))[0] ?? null;
      },
      querySelectorAll(selector) {
        return el.queryAll((node) => matchesSelector(node, selector));
      },
      getElementById(targetId) {
        return el.queryAll((node) => node.id === targetId)[0] ?? null;
      },
    };
    return el;
  }

  const doc = {
    activeElement: null,
    body: null,
    documentElement: null,
    execCommand() {
      return true;
    },
    createElement(tag) {
      return createEl(tag);
    },
    getElementById(targetId) {
      return doc.body.getElementById(targetId) ?? doc.documentElement.getElementById(targetId);
    },
    querySelector(selector) {
      return doc.body.querySelector(selector) ?? doc.documentElement.querySelector(selector);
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
    dispatchEvent(rawEvent) {
      for (const fn of [...(docListeners.get(rawEvent?.type) ?? [])]) {
        fn(rawEvent);
      }
    },
  };
  doc.documentElement = createEl("html");
  doc.body = createEl("body");
  doc.documentElement.appendChild(doc.body);

  const win = {
    isSecureContext: true,
    location: { href: initialUrl },
    history: {
      pushState: () => {},
      replaceState: () => {},
    },
    open: () => null,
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
    dispatchEvent(rawEvent) {
      for (const fn of [...(winListeners.get(rawEvent?.type) ?? [])]) {
        fn(rawEvent);
      }
    },
  };

  const nav = {
    clipboard: {
      async writeText() {},
    },
  };

  return { doc, win, nav };
}

function createPopupDomFromHtml() {
  const html = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
  const { doc, win, nav } = createDomHarness();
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
    if (tag === "html" || tag === "head" || tag === "body" || tag === "script" || tag === "title" || full.startsWith("<!")) {
      continue;
    }

    if (full.startsWith("</")) {
      while (stack.length > 1 && stack[stack.length - 1].tagName !== tag.toUpperCase()) {
        stack.pop();
      }
      if (stack.length > 1) {
        stack.pop();
      }
      continue;
    }

    const el = doc.createElement(tag);
    const attrRegex = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
    let attrMatch;
    while ((attrMatch = attrRegex.exec(attrsRaw)) !== null) {
      const [, name, val] = attrMatch;
      if (name === "hidden") {
        el.hidden = true;
      } else if (name === "disabled") {
        el.disabled = true;
      } else if (name === "selected") {
        el.selected = true;
      } else if (name === "value" && val !== undefined) {
        el.value = val;
      } else if (name === "type" && val !== undefined) {
        el.type = val;
      } else if (val !== undefined) {
        el.setAttribute(name, val);
      } else {
        el.setAttribute(name, "");
      }
    }

    stack[stack.length - 1].appendChild(el);
    if (!voidTags.has(tag) && !full.endsWith("/>")) {
      stack.push(el);
    }
  }

  return { doc, win, nav };
}

function makeFourForms({
  p036 = { exists: true, signed: false, totalCount: 1, signedCount: 0 },
  p060 = { exists: true, signed: false, totalCount: 1, signedCount: 0 },
  p1324 = { exists: true, signed: false, totalCount: 1, signedCount: 0 },
  p054 = { exists: true, signed: false, totalCount: 1, signedCount: 0 },
} = {}) {
  return {
    P036: { key: "P036", formCode: "P036", label: "Giấy ra viện", ...p036 },
    P060: { key: "P060", formCode: "P060", label: "Giấy chứng nhận PT", ...p060 },
    P1324: { key: "P1324", formCode: "P1324", label: "Giấy hẹn khám", ...p1324 },
    P054: { key: "P054", formCode: "P054", label: "Giấy chuyển tuyến", ...p054 },
  };
}

describe("v5.1 Phase 03: UI/UX Cleanup, Permanent Tab 1 Autofill & 4-Badge Signing UI", () => {
  it("1. removes obsolete UI controls, mounts headless content with 0 floating DOM, and silently fetches GET_LATEST_SURGERY with retry safety in Popup", async () => {
    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    const popupCss = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.css"), "utf8");

    for (const forbidden of ["fetch-btn", "open-his-btn", "result-section", "Lấy thông tin PT", "Mở trang HIS"]) {
      assert.equal(popupHtml.includes(forbidden), false, `popup.html must exclude ${forbidden}`);
    }
    assert.match(popupCss, /--his-primary:/);
    assert.match(popupCss, /--his-badge-error-bg:\s*#fee2e2/);
    assert.match(popupCss, /\.badge-error\s*\{/);
    assert.match(popupCss, /\.referral-subbadges\s*\{[\s\S]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);

    const { doc: contentDoc, win: contentWin, nav: contentNav } = createDomHarness();
    const { storage: contentStorage, storageOnChanged: contentStorageChanged } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const contentRpcCalls = [];
    const cleanup = initContentApp({
      doc: contentDoc,
      win: contentWin,
      nav: contentNav,
      runtime: {
        id: "ext-phase03",
        onMessage: { addListener() {}, removeListener() {} },
        async sendMessage(msg) {
          contentRpcCalls.push(msg);
          return { ok: true, data: {} };
        },
      },
      storage: contentStorage,
      storageOnChanged: contentStorageChanged,
    });
    await flushMicrotasks();
    assert.equal(contentDoc.getElementById("his-surgery-helper-root"), null);
    assert.equal(contentRpcCalls.length, 0, "Zero mount traffic on headless content init");
    cleanup();

    const tabMessages = [];
    // Popup silent GET_LATEST_SURGERY retry safety
    const { doc: popDoc, win: popWin, nav: popNav } = createPopupDomFromHtml();
    const { storage: popStorage, storageOnChanged: popStorageChanged } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    let popupSurgeryCalls = 0;
    const popupRuntime = {
      async sendMessage(msg) {
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return { ok: true, hasToken: true, signer: { isExpired: false, displayLabel: "BS Test" } };
        }
        if (msg.type === MESSAGE_TYPES.GET_LATEST_SURGERY) {
          popupSurgeryCalls += 1;
          if (popupSurgeryCalls === 1) {
            return { ok: true, data: { chanDoan: null, tenDichVu: "PT" } };
          }
          return { ok: true, data: { chanDoan: "Gãy cột sống", tenDichVu: "Cố định cột sống" } };
        }
        return { ok: true, data: {} };
      },
    };
    const popupTabs = {
      async query() {
        return [{ id: 10, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
      },
      async sendMessage(_tabId, msg) {
        tabMessages.push(msg);
        return { ok: true, message: "Đã điền thành công 14 trường." };
      },
    };

    await initPopupApp({
      doc: popDoc,
      win: popWin,
      nav: popNav,
      runtime: popupRuntime,
      tabs: popupTabs,
      storage: popStorage,
      storageOnChanged: popStorageChanged,
    });
    await flushMicrotasks();

    const popAutofillBtn = popDoc.getElementById("autofill-btn");
    const popAutofillStatus = popDoc.getElementById("autofill-status");
    assert.equal(popAutofillBtn.disabled, false);

    popAutofillBtn.click();
    await flushMicrotasks();
    assert.equal(popupSurgeryCalls, 1);
    assert.match(popAutofillStatus.textContent, /Thiếu Chẩn đoán sau phẫu thuật/);

    popAutofillBtn.click();
    await flushMicrotasks();
    assert.equal(popupSurgeryCalls, 2, "Unsigned chanDoan: null must not be cached in Popup");
    assert.equal(tabMessages.length, 1);
    assert.equal(tabMessages[0].type, MESSAGE_TYPES.AUTOFILL_DISCHARGE);
    assert.match(popAutofillStatus.textContent, /Đã điền thành công 14 trường/);
  });

  it("3. maintains 4-badge states, strict 4/4 lock rule, and mode emphasis in Popup", async () => {
    // Popup 4-badge parity + mode emphasis
    const { doc: pDoc, win: pWin, nav: pNav } = createPopupDomFromHtml();
    const { storage: pStorage, storageOnChanged: pStorageChanged } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const pRuntime = {
      async sendMessage(msg) {
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return { ok: true, hasToken: true, signer: { isExpired: false, displayLabel: "BS" } };
        }
        if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
          return {
            ok: true,
            data: {
              hasExistingReferral: true,
              signed: true, // even if P054 is signed, P060 1/2 means button stays ENABLED!
              allFourSigned: false,
              soPhieu: "25010/2026/GCT",
              hospitalName: "BV Bạch Mai",
              forms: makeFourForms({
                p036: { exists: true, signed: true },
                p060: { exists: true, signed: false, totalCount: 2, signedCount: 1 },
                p1324: { exists: false, signed: false, totalCount: 0, signedCount: 0 },
                p054: { exists: true, signed: true },
              }),
            },
          };
        }
        if (msg.type === MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS) {
          return {
            ok: true,
            status: "signed_all",
            data: {
              hasExistingReferral: true,
              signed: true,
              allFourSigned: true,
              forms: makeFourForms({
                p036: { exists: true, signed: true },
                p060: { exists: true, signed: true, totalCount: 2, signedCount: 2 },
                p1324: { exists: true, signed: true },
                p054: { exists: true, signed: true },
              }),
            },
          };
        }
        return { ok: true, data: {} };
      },
    };
    const pTabs = {
      async query() {
        return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
      },
    };

    await initPopupApp({
      doc: pDoc,
      win: pWin,
      nav: pNav,
      runtime: pRuntime,
      tabs: pTabs,
      storage: pStorage,
      storageOnChanged: pStorageChanged,
    });
    await flushMicrotasks();

    pDoc.getElementById("mode-chuyentuyen-btn").click();
    assert.equal(pDoc.getElementById("referral-p036-badge").textContent, "P036: Đã ký");
    assert.equal(pDoc.getElementById("referral-p060-badge").textContent, "P060: 1/2 đã ký");
    assert.equal(pDoc.getElementById("referral-p1324-badge").textContent, "P1324: Không có");
    assert.equal(pDoc.getElementById("referral-p054-badge").textContent, "P054: Đã ký");
    assert.equal(pDoc.getElementById("referral-sign-btn").disabled, false, "Button must NOT lock until 4/4");

    assert.match(pDoc.getElementById("referral-section").className, /referral-section-emphasized/);

    pDoc.getElementById("referral-sign-btn").click();
    await flushMicrotasks();
    assert.equal(pDoc.getElementById("referral-badge").textContent, "Đủ 4/4");
    assert.equal(pDoc.getElementById("referral-sign-btn").textContent, "Đã gán ký");
    assert.equal(pDoc.getElementById("referral-sign-btn").disabled, true);

    // Minimal 5-element Popup DOM null-guard check
    const { doc: minDoc, win: minWin, nav: minNav } = createDomHarness();
    for (const id of ["auth-error-banner", "auth-error-text", "autofill-btn", "referral-sign-btn"]) {
      const el = minDoc.createElement(id.endsWith("btn") ? "button" : "span");
      el.id = id;
      minDoc.body.appendChild(el);
    }
    await initPopupApp({
      doc: minDoc,
      win: minWin,
      nav: minNav,
      runtime: pRuntime,
      tabs: pTabs,
      storage: pStorage,
      storageOnChanged: pStorageChanged,
    });
  });

  it("4. places fail-fast errors below button, clears failedForm on retry, and enforces strict XSS safety", async () => {
    for (const fileRel of [
      "src/popup/popup.html",
      "src/popup/popup.js",
      "src/content/content-main.js",
    ]) {
      const src = readFileSync(resolve(EXTENSION_ROOT, fileRel), "utf8");
      assert.equal(src.includes(".innerHTML"), false, `${fileRel} must never use .innerHTML`);
    }

    const xssHospital = '<script>alert("hosp")</script>BV X';
    const xssError = '<img src=x onerror=alert(1)>Chưa tạo P054';
    const xssAddress = '<script>alert("addr")</script>Hà Nội';

    let attempt = 0;
    const failThenSucceed = async (msg) => {
      if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
        return { ok: true, hasToken: true, signer: { isExpired: false, displayLabel: "BS" } };
      }
      if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
        return {
          ok: true,
          data: {
            patientAddress: xssAddress,
            hasExistingReferral: false,
            signed: false,
            forms: makeFourForms({
              p036: { exists: true, signed: false },
              p060: { exists: true, signed: false },
              p1324: { exists: false, signed: false, totalCount: 0, signedCount: 0 },
              p054: { exists: false, signed: false, totalCount: 0, signedCount: 0 },
            }),
          },
        };
      }
      if (msg.type === MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS) {
        attempt += 1;
        if (attempt === 1) {
          return {
            ok: false,
            partial: true,
            code: "REFERRAL_NOT_CREATED",
            failedForm: "P054",
            completedForms: [{ formCode: "P036" }, { formCode: "P060", soPhieu: "20119758" }],
            message: xssError,
            data: {
              patientAddress: xssAddress,
              hasExistingReferral: false,
              hospitalName: xssHospital,
              allFourSigned: false,
              forms: makeFourForms({
                p036: { exists: true, signed: true },
                p060: { exists: true, signed: true },
                p1324: { exists: false, signed: false, totalCount: 0, signedCount: 0 },
                p054: { exists: false, signed: false, totalCount: 0, signedCount: 0 },
              }),
            },
          };
        }
        return {
          ok: true,
          status: "signed_all",
          data: {
            hasExistingReferral: true,
            signed: true,
            allFourSigned: true,
            hospitalName: xssHospital,
            forms: makeFourForms({
              p036: { exists: true, signed: true },
              p060: { exists: true, signed: true },
              p1324: { exists: true, signed: true },
              p054: { exists: true, signed: true },
            }),
          },
        };
      }
      return { ok: true, data: {} };
    };

    // Popup fail-fast & XSS check
    attempt = 0;
    const { doc: pDoc, win: pWin, nav: pNav } = createPopupDomFromHtml();
    const { storage: pStorage, storageOnChanged: pStorageChanged } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    await initPopupApp({
      doc: pDoc,
      win: pWin,
      nav: pNav,
      runtime: { sendMessage: failThenSucceed },
      tabs: {
        async query() {
          return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
        },
      },
      storage: pStorage,
      storageOnChanged: pStorageChanged,
    });
    await flushMicrotasks();

    const pRefSection = pDoc.getElementById("referral-section");
    const pRefSignBtn = pDoc.getElementById("referral-sign-btn");
    const pRefStatus = pDoc.getElementById("referral-status");
    assert.equal(pRefStatus.getAttribute("aria-live"), "polite");
    assert.equal(pRefSection.children[pRefSection.children.length - 1], pRefStatus);

    pDoc.getElementById("mode-chuyentuyen-btn").click();
    pRefSignBtn.click();
    await flushMicrotasks();
    assert.equal(pDoc.getElementById("referral-p054-badge").textContent, "P054: Lỗi");
    assert.ok(pRefStatus.textContent.includes(xssError));
    assert.ok(pRefStatus.textContent.includes("P060 (20119758)"));
    assert.equal(pDoc.querySelectorAll("script").length, 0);
    assert.equal(pDoc.querySelectorAll("img").length, 0);

    pDoc.getElementById("mode-chuyentuyen-btn").click();
    pRefSignBtn.click();
    await flushMicrotasks();
    assert.equal(pDoc.getElementById("referral-p054-badge").textContent, "P054: Đã ký");
  });

  it("5. handles Đã copy! 1500ms feedback + cleanup and WAI-ARIA tab keyboard nav in Popup", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });

    // Popup copy feedback & cleanup
    const { doc: pDoc, win: pWin, nav: pNav } = createPopupDomFromHtml();
    const { storage: pStorage, storageOnChanged: pStorageChanged } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    await initPopupApp({
      doc: pDoc,
      win: pWin,
      nav: pNav,
      runtime: {
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, signer: { isExpired: false } };
          }
          if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
            return { ok: true, data: { patientAddress: "Số 40 Tràng Thi, Hà Nội" } };
          }
          return { ok: true, data: {} };
        },
      },
      tabs: {
        async query() {
          return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
        },
      },
      storage: pStorage,
      storageOnChanged: pStorageChanged,
    });
    await flushPromises();

    const popCopyBtn = pDoc.getElementById("copy-address-btn");
    assert.equal(popCopyBtn.disabled, false);
    popCopyBtn.click();
    await flushPromises();
    assert.equal(popCopyBtn.textContent, "Đã copy!");
    t.mock.timers.tick(1499);
    assert.equal(popCopyBtn.textContent, "Đã copy!");
    t.mock.timers.tick(1);
    assert.equal(popCopyBtn.textContent, "Copy prompt");

    // Re-click then trigger pagehide -> timer cleared cleanly without mutating back asynchronously
    popCopyBtn.click();
    await flushPromises();
    assert.equal(popCopyBtn.textContent, "Đã copy!");
    pWin.dispatchEvent({ type: "pagehide" });
    t.mock.timers.tick(1500);
    assert.equal(popCopyBtn.textContent, "Đã copy!", "Cleared timer on pagehide must not fire");

    // Popup WAI-ARIA tab keyboard navigation
    const popTab1 = pDoc.getElementById("tab-discharge");
    const popTab2 = pDoc.getElementById("tab-consultation");
    popTab1.dispatchEvent({ type: "keydown", key: "ArrowRight" });
    assert.equal(popTab2.getAttribute("aria-selected"), "true");
    assert.equal(pDoc.activeElement, popTab2);
    popTab2.dispatchEvent({ type: "keydown", key: "Home" });
    assert.equal(popTab1.getAttribute("aria-selected"), "true");
    popTab1.dispatchEvent({ type: "keydown", key: "End" });
    assert.equal(popTab2.getAttribute("aria-selected"), "true");
    popTab2.dispatchEvent({ type: "keydown", key: "ArrowLeft" });
    assert.equal(popTab1.getAttribute("aria-selected"), "true");
  });
});
