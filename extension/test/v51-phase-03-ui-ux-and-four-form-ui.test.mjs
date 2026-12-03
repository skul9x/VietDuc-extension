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
import { createFloatingWidget } from "../src/content/floating-widget.js";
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
  it("1. removes obsolete UI controls, mounts Discharge Autofill immediately on Tab 1, and silently fetches GET_LATEST_SURGERY with retry safety", async () => {
    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    const popupCss = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.css"), "utf8");
    const widgetSrc = readFileSync(resolve(EXTENSION_ROOT, "src/content/floating-widget.js"), "utf8");

    for (const forbidden of ["fetch-btn", "open-his-btn", "result-section", "Lấy thông tin PT", "Mở trang HIS"]) {
      assert.equal(popupHtml.includes(forbidden), false, `popup.html must exclude ${forbidden}`);
    }
    for (const forbidden of [
      "PT mới nhất",
      "Chẩn đoán sau phẫu thuật",
      "Copy cả 2",
      "Bấm 'PT mới nhất'",
    ]) {
      assert.equal(widgetSrc.includes(forbidden), false, `floating-widget.js must exclude ${forbidden}`);
    }
    for (const cssSrc of [popupCss, widgetSrc]) {
      assert.match(cssSrc, /--his-primary:/);
      assert.match(cssSrc, /--his-badge-error-bg:\s*#fee2e2/);
      assert.match(cssSrc, /\.badge-error\s*\{/);
      assert.match(cssSrc, /\.referral-subbadges\s*\{[\s\S]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
    }

    // Floating Widget immediate Tab 1 mount & persistence across lifecycle methods
    const { doc: widgetDoc, win: widgetWin, nav: widgetNav } = createDomHarness();
    const { storage: widgetStorage, storageOnChanged: widgetStorageChanged } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });

    let surgeryCallCount = 0;
    let tabMessages = [];
    const widgetRpcCalls = [];

    const runtime = {
      id: "ext-phase03",
      onMessage: { addListener() {}, removeListener() {} },
      async sendMessage(msg) {
        widgetRpcCalls.push(msg);
        if (msg.type === MESSAGE_TYPES.GET_LATEST_SURGERY) {
          surgeryCallCount += 1;
          if (surgeryCallCount === 1) {
            return {
              ok: true,
              data: { chanDoan: null, tenDichVu: "Phẫu thuật cột sống" },
            };
          }
          if (surgeryCallCount === 2) {
            return {
              ok: false,
              code: "API_ERROR",
              message: "Lỗi tạm thời máy chủ HIS.",
            };
          }
          return {
            ok: true,
            data: { chanDoan: "Thoát vị đĩa đệm L4-L5", tenDichVu: "Phẫu thuật lấy nhân thoát vị" },
          };
        }
        return { ok: true, data: {} };
      },
    };

    const cleanup = initContentApp({
      doc: widgetDoc,
      win: widgetWin,
      nav: widgetNav,
      runtime,
      storage: widgetStorage,
      storageOnChanged: widgetStorageChanged,
    });

    await flushMicrotasks();
    const host = widgetDoc.getElementById("his-surgery-helper-root");
    const sr = host.shadowRoot;
    const panelDischarge = sr.getElementById("panel-discharge");
    const autofillBtn = sr.querySelector(".autofill-btn");
    const raVienBtn = sr.querySelector('[data-mode="ra_vien"]');
    const chuyenTuyenBtn = sr.querySelector('[data-mode="chuyen_tuyen"]');
    const lungBtn = sr.querySelector('[data-case="lung"]');
    const coBtn = sr.querySelector('[data-case="co"]');
    const autofillStatusSlot = sr.querySelector(".autofill-status-slot");

    assert.ok(panelDischarge && autofillBtn && raVienBtn && chuyenTuyenBtn && lungBtn && coBtn);
    assert.equal(autofillBtn.textContent, "Điền thông tin ra viện");
    assert.equal(autofillBtn.disabled, false, "Autofill button must be enabled immediately on Tab 1");
    assert.equal(sr.querySelector(".copy-all-btn"), null);
    assert.equal(sr.textContent.includes("Tên phẫu thuật"), false);
    assert.equal(sr.textContent.includes("Chẩn đoán sau phẫu thuật"), false);
    assert.equal(widgetRpcCalls.length, 0, "Zero mount traffic on content init");

    // 1st click: unsigned P114 (chanDoan: null) must NOT be cached
    autofillBtn.click();
    await flushMicrotasks();
    assert.equal(surgeryCallCount, 1);
    assert.equal(autofillBtn.disabled, false, "Button must re-enable after chanDoan: null error");
    assert.match(autofillStatusSlot.textContent, /Thiếu Chẩn đoán sau phẫu thuật/);
    assert.equal(sr.querySelector(".copy-all-btn"), null);

    // 2nd click: still re-fetches GET_LATEST_SURGERY; fetch error resets busy state
    autofillBtn.click();
    await flushMicrotasks();
    assert.equal(surgeryCallCount, 2);
    assert.equal(autofillBtn.disabled, false, "Button must re-enable after GET_LATEST_SURGERY error");
    assert.match(autofillStatusSlot.textContent, /Lỗi tạm thời máy chủ HIS/);

    // 3rd click: P114 now signed -> caches valid data & proceeds to modal inspection (not open -> warning, busy=false)
    autofillBtn.click();
    await flushMicrotasks();
    assert.equal(surgeryCallCount, 3);
    assert.equal(autofillBtn.disabled, false);
    assert.match(autofillStatusSlot.textContent, /Thông tin ra viện/);

    // 4th click: valid chanDoan IS cached -> reuses cache without extra GET_LATEST_SURGERY
    autofillBtn.click();
    await flushMicrotasks();
    assert.equal(surgeryCallCount, 3);

    cleanup();

    // Direct floating-widget lifecycle persistence across setPatientId / hide / openCardForCoverSheet / openCardForReferral
    const { doc: lifeDoc } = createDomHarness();
    const w = createFloatingWidget({ doc: lifeDoc });
    const wSr = w.shadowRoot;
    assert.equal(wSr.querySelector(".autofill-btn").disabled, true, "Disabled when no patientId");
    w.setPatientId("111");
    assert.equal(wSr.querySelector(".autofill-btn").disabled, false);
    w.openCardForCoverSheet();
    assert.ok(wSr.querySelector(".autofill-btn"));
    w.openCardForReferral();
    assert.ok(wSr.querySelector(".autofill-btn"));
    w.hide();
    assert.equal(wSr.querySelector(".autofill-btn").disabled, true);
    w.setPatientId("222");
    assert.equal(wSr.querySelector(".autofill-btn").disabled, false);
    w.destroy();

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

  it("2. enforces Speed Dial labels, zero-mount-traffic on Ra viện / Chuyển tuyến, 4-form signing, and header refresh", async () => {
    const { doc, win, nav } = createDomHarness();
    const { storage, storageOnChanged } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });

    const rpcLog = [];
    let resolveSignPromise;
    const runtime = {
      id: "ext-phase03",
      onMessage: { addListener() {}, removeListener() {} },
      sendMessage(msg) {
        rpcLog.push(msg.type);
        if (msg.type === MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS) {
          return new Promise((resolvePromise) => {
            resolveSignPromise = resolvePromise;
          });
        }
        return Promise.resolve({ ok: true, data: {} });
      },
    };

    const cleanup = initContentApp({ doc, win, nav, runtime, storage, storageOnChanged });
    await flushMicrotasks();
    assert.equal(rpcLog.length, 0, "Zero RPCs on mount");

    const sr = doc.getElementById("his-surgery-helper-root").shadowRoot;
    const launcher = sr.querySelector(".fab-launcher-btn");
    const fabBtn = sr.querySelector(".fab-btn");
    const fabReferralBtn = sr.querySelector(".fab-referral-btn");
    const refreshBtn = sr.querySelector('[aria-label="Tải lại"]');
    const card = sr.querySelector(".card");

    assert.equal(fabBtn.textContent, "Ra viện / Chuyển tuyến");
    assert.equal(fabReferralBtn.textContent, "Gán kí 4 tờ chuyển tuyến");

    // Expand Speed Dial -> 0 RPCs
    launcher.click();
    await flushMicrotasks();
    assert.equal(rpcLog.length, 0);

    // Click "Ra viện / Chuyển tuyến" -> opens Card on Tab 1 with 0 RPCs, second click toggles closed
    fabBtn.click();
    await flushMicrotasks();
    assert.equal(card.hidden, false);
    assert.equal(sr.getElementById("tab-discharge").getAttribute("aria-selected"), "true");
    assert.equal(rpcLog.length, 0, "Zero RPCs on .fab-btn click");

    fabBtn.click();
    await flushMicrotasks();
    assert.equal(card.hidden, true);
    assert.equal(rpcLog.length, 0);

    // Default RA_VIEN shows .fab-discharge-btn and hides .fab-referral-btn; toggling Chuyển tuyến (0 RPCs) reveals .fab-referral-btn
    const fabDischargeBtn = sr.querySelector(".fab-discharge-btn");
    assert.equal(fabDischargeBtn.hidden, false);
    assert.equal(fabReferralBtn.hidden, true);
    sr.querySelector('[data-mode="chuyen_tuyen"]').click();
    assert.equal(fabDischargeBtn.hidden, true);
    assert.equal(fabReferralBtn.hidden, false);
    assert.equal(rpcLog.length, 0);

    // Click "Gán kí 4 tờ chuyển tuyến" -> opens Tab 1 and dispatches SIGN_REFERRAL_FOUR_FORMS
    fabReferralBtn.click();
    await flushMicrotasks(2);
    assert.equal(card.hidden, false);
    assert.deepEqual(rpcLog, [MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS]);
    assert.equal(fabReferralBtn.textContent, "Đang gán kí 4 tờ...");
    assert.equal(fabReferralBtn.disabled, true);

    resolveSignPromise({
      ok: true,
      status: "signed_all",
      data: {
        allFourSigned: true,
        hasExistingReferral: true,
        signed: true,
        soPhieu: "25001/2026/GCT",
        hospitalName: "BV Bạch Mai",
        signerName: "Vũ Văn Cường",
        forms: makeFourForms({
          p036: { exists: true, signed: true },
          p060: { exists: true, signed: true, totalCount: 2, signedCount: 2 },
          p1324: { exists: true, signed: true },
          p054: { exists: true, signed: true },
        }),
      },
      message: "Đã gán ký thành công.",
    });
    await flushMicrotasks();

    assert.equal(fabReferralBtn.textContent, "Đã gán ký");
    assert.equal(fabReferralBtn.disabled, true, "Locked strictly when 4/4 signed");

    // Header refreshBtn on Tab 1 -> calls Cover Sheet + Referral status
    rpcLog.length = 0;
    refreshBtn.click();
    await flushMicrotasks();
    assert.deepEqual(rpcLog, [
      MESSAGE_TYPES.GET_COVER_SHEET_STATUS,
      MESSAGE_TYPES.GET_REFERRAL_STATUS,
    ]);

    // Header refreshBtn on Tab 2 -> calls Pre-Op pipeline state + Cover Sheet (Mục A [HC]) + Consultation status (P205)
    rpcLog.length = 0;
    sr.getElementById("tab-consultation").click();
    await flushMicrotasks();
    assert.deepEqual(rpcLog, [
      MESSAGE_TYPES.GET_CONSULTATION_STATUS,
      MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE,
    ]);
    rpcLog.length = 0;
    refreshBtn.click();
    await flushMicrotasks();
    assert.deepEqual(rpcLog, [
      MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE,
      MESSAGE_TYPES.GET_COVER_SHEET_STATUS,
      MESSAGE_TYPES.GET_CONSULTATION_STATUS,
    ]);

    cleanup();
  });

  it("3. maintains 4-badge parity, strict 4/4 lock rule, and mode emphasis across Widget and Popup", async () => {
    // Widget 4-badge transitions
    const { doc: wDoc } = createDomHarness();
    const widget = createFloatingWidget({ doc: wDoc });
    widget.setPatientId("587722");
    widget.setDischargeMode(DISCHARGE_MODES.CHUYEN_TUYEN);
    const sr = widget.shadowRoot;

    const headerBadge = sr.querySelector(".referral-badge");
    const p036 = sr.querySelector(".referral-p036-badge");
    const p060 = sr.querySelector(".referral-p060-badge");
    const p1324 = sr.querySelector(".referral-p1324-badge");
    const p054 = sr.querySelector(".referral-p054-badge");
    const actionBtn = sr.querySelector(".referral-action-btn");
    const fabRefBtn = sr.querySelector(".fab-referral-btn");
    const infoEl = sr.querySelector(".referral-info");
    const sectionEl = sr.querySelector(".referral-section");

    assert.equal(headerBadge.textContent, "Chưa kiểm tra");
    assert.equal(p036.textContent, "P036: Chưa kiểm tra");
    assert.equal(p060.textContent, "P060: Chưa kiểm tra");
    assert.equal(p1324.textContent, "P1324: Chưa kiểm tra");
    assert.equal(p054.textContent, "P054: Chưa kiểm tra");
    assert.equal(actionBtn.disabled, false);

    // Partial + missing P1324 + uncreated P054 -> must remain enabled!
    widget.setReferralState({
      checked: true,
      hasExistingReferral: false,
      signed: false,
      forms: makeFourForms({
        p036: { exists: true, signed: true },
        p060: { exists: true, signed: false, totalCount: 2, signedCount: 1 },
        p1324: { exists: false, signed: false, totalCount: 0, signedCount: 0 },
        p054: { exists: false, signed: false, totalCount: 0, signedCount: 0 },
      }),
    });
    assert.equal(headerBadge.textContent, "Thiếu P054");
    assert.equal(p036.textContent, "P036: Đã ký");
    assert.match(p036.className, /badge-ok/);
    assert.equal(p060.textContent, "P060: 1/2 đã ký");
    assert.match(p060.className, /badge-warn/);
    assert.equal(p1324.textContent, "P1324: Không có");
    assert.match(p1324.className, /badge-muted/);
    assert.equal(p054.textContent, "P054: Chưa tạo");
    assert.match(p054.className, /badge-warn/);
    assert.equal(infoEl.textContent, "P054 chưa tạo — tự tạo trên HIS trước khi gán ký");
    assert.equal(actionBtn.textContent, "Gán kí 4 tờ chuyển tuyến");
    assert.equal(actionBtn.disabled, false);
    assert.equal(fabRefBtn.disabled, false);

    // Error state on P060
    widget.setReferralState({
      checked: true,
      failedForm: "P060",
      forms: makeFourForms({
        p036: { exists: true, signed: true },
        p060: { exists: true, signed: false, totalCount: 2, signedCount: 1 },
        p1324: { exists: true, signed: false },
        p054: { exists: true, signed: false },
      }),
    });
    assert.equal(headerBadge.textContent, "Lỗi ở P060");
    assert.match(headerBadge.className, /badge-error/);
    assert.equal(p060.textContent, "P060: Lỗi");
    assert.match(p060.className, /badge-error/);
    assert.equal(actionBtn.disabled, false);

    // 4/4 signed -> locked
    widget.setReferralState({
      checked: true,
      failedForm: null,
      hasExistingReferral: true,
      signed: true,
      soPhieu: "25009/2026/GCT",
      hospitalName: "BV Việt Đức",
      signerName: "Vũ Văn Cường",
      forms: makeFourForms({
        p036: { exists: true, signed: true },
        p060: { exists: true, signed: true, totalCount: 2, signedCount: 2 },
        p1324: { exists: true, signed: true },
        p054: { exists: true, signed: true },
      }),
    });
    assert.equal(headerBadge.textContent, "Đủ 4/4");
    assert.match(headerBadge.className, /badge-ok/);
    assert.equal(p060.textContent, "P060: 2/2 đã ký");
    assert.equal(actionBtn.textContent, "Đã gán ký");
    assert.equal(actionBtn.disabled, true);
    assert.equal(fabRefBtn.disabled, true);

    widget.setDischargeMode(DISCHARGE_MODES.CHUYEN_TUYEN);
    assert.match(sectionEl.className, /referral-section-emphasized/);
    widget.destroy();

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
      "src/content/floating-widget.js",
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

    // Content + Widget check
    const { doc: wDoc, win: wWin, nav: wNav } = createDomHarness();
    const { storage: wStorage, storageOnChanged: wStorageChanged } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const cleanup = initContentApp({
      doc: wDoc,
      win: wWin,
      nav: wNav,
      runtime: { id: "ext", onMessage: { addListener() {}, removeListener() {} }, sendMessage: failThenSucceed },
      storage: wStorage,
      storageOnChanged: wStorageChanged,
    });
    await flushMicrotasks();

    const sr = wDoc.getElementById("his-surgery-helper-root").shadowRoot;
    sr.querySelector('[data-mode="chuyen_tuyen"]').click();
    const refSection = sr.querySelector(".referral-section");
    const refBtn = sr.querySelector(".referral-action-btn");
    const refStatus = sr.querySelector(".referral-status-slot");

    assert.equal(refStatus.getAttribute("aria-live"), "polite");
    assert.equal(
      refSection.children[refSection.children.length - 1],
      refStatus,
      "Status slot must sit directly below action button"
    );

    refBtn.click();
    await flushMicrotasks();
    assert.equal(sr.querySelector(".referral-p036-badge").textContent, "P036: Đã ký");
    assert.equal(sr.querySelector(".referral-p054-badge").textContent, "P054: Lỗi");
    assert.match(sr.querySelector(".referral-p054-badge").className, /badge-error/);
    assert.ok(refStatus.textContent.includes(xssError));
    assert.ok(refStatus.textContent.includes("P060 (20119758)"));
    assert.equal(sr.querySelectorAll("script").length, 0);
    assert.equal(sr.querySelectorAll("img").length, 0);

    // Retry clears failedForm
    refBtn.click();
    await flushMicrotasks();
    assert.equal(sr.querySelector(".referral-p054-badge").textContent, "P054: Đã ký");
    assert.equal(sr.querySelector(".referral-badge").textContent, "Đủ 4/4");

    cleanup();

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

  it("5. handles Đã copy! 1500ms feedback + cleanup, WAI-ARIA tab keyboard nav, and 2-step Shadow DOM Escape isolation", async (t) => {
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
    assert.equal(popCopyBtn.textContent, "Copy");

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

    // Floating Widget copy feedback, WAI-ARIA tabs & 2-step Escape isolation
    const { doc: wDoc } = createDomHarness();
    let docEscapeCount = 0;
    wDoc.addEventListener("keydown", (e) => {
      if (e?.key === "Escape") {
        docEscapeCount += 1;
      }
    });

    const widget = createFloatingWidget({
      doc: wDoc,
      onCopy: () => true,
    });
    widget.setPatientId("587722");
    widget.setPatientAddress("Xã Hồng Phong, Hải Phòng");

    const sr = widget.shadowRoot;
    const wCopyBtn = sr.querySelector(".address-copy-btn");
    wCopyBtn.click();
    await flushPromises();
    assert.equal(wCopyBtn.textContent, "Đã copy!");
    t.mock.timers.tick(1500);
    assert.equal(wCopyBtn.textContent, "Copy");

    // WAI-ARIA tabs on Widget
    const wTab1 = sr.getElementById("tab-discharge");
    const wTab2 = sr.getElementById("tab-consultation");
    wTab1.dispatchEvent({ type: "keydown", key: "ArrowRight" });
    assert.equal(wTab2.getAttribute("aria-selected"), "true");
    wTab2.dispatchEvent({ type: "keydown", key: "ArrowLeft" });
    assert.equal(wTab1.getAttribute("aria-selected"), "true");

    // 2-step Shadow DOM Escape isolation
    const launcher = sr.querySelector(".fab-launcher-btn");
    const fabBtn = sr.querySelector(".fab-btn");
    const card = sr.querySelector(".card");
    launcher.click();
    fabBtn.click();
    assert.equal(widget.isSpeedDialOpen(), true);
    assert.equal(card.hidden, false);

    // 1st Escape collapses Speed Dial, keeps card open, focuses launcher, stops propagation
    const esc1 = fabBtn.dispatchEvent({ type: "keydown", key: "Escape" });
    assert.equal(esc1.defaultPrevented, true);
    assert.equal(widget.isSpeedDialOpen(), false);
    assert.equal(card.hidden, false);
    assert.equal(wDoc.activeElement, launcher);
    assert.equal(docEscapeCount, 0);

    // 2nd Escape closes card, focuses launcher, stops propagation
    const esc2 = card.dispatchEvent({ type: "keydown", key: "Escape" });
    assert.equal(esc2.defaultPrevented, true);
    assert.equal(card.hidden, true);
    assert.equal(wDoc.activeElement, launcher);
    assert.equal(docEscapeCount, 0);

    widget.destroy();
  });
});
