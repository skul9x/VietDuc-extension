import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  GUIDE_PAGE_PATH,
  GUIDE_SECTION_IDS,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import { initPopupApp } from "../src/popup/popup.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SRC_DIR = path.resolve(__dirname, "../src");
const POPUP_DIR = path.join(SRC_DIR, "popup");
const POPUP_HTML_PATH = path.join(POPUP_DIR, "popup.html");
const POPUP_CSS_PATH = path.join(POPUP_DIR, "popup.css");
const POPUP_JS_PATH = path.join(POPUP_DIR, "popup.js");

const popupHtml = fs.readFileSync(POPUP_HTML_PATH, "utf8");
const popupCss = fs.readFileSync(POPUP_CSS_PATH, "utf8");
const popupJsSource = fs.readFileSync(POPUP_JS_PATH, "utf8");

function stripComments(sourceCode) {
  return sourceCode.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function flushTicks(count = 6) {
  let p = Promise.resolve();
  for (let i = 0; i < count; i += 1) {
    p = p.then(() => new Promise((resolve) => setImmediate(resolve)));
  }
  return p;
}

class FakeElement {
  constructor(tagName, ownerDoc, id = "") {
    this.tagName = String(tagName || "div").toUpperCase();
    this.ownerDocument = ownerDoc;
    this.id = id;
    this.className = "";
    this.textContent = "";
    this.value = "";
    this.type = "";
    this.title = "";
    this.hidden = false;
    this.disabled = false;
    this.open = false;
    this.selected = false;
    this.scrollTop = 0;
    this.style = {};
    this.attrs = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  setAttribute(name, value) {
    this.attrs.set(name, String(value));
    if (name === "id") {
      this.id = String(value);
      this.ownerDocument.register(this);
    } else if (name === "class") {
      this.className = String(value);
    } else if (name === "title") {
      this.title = String(value);
    } else if (name === "hidden") {
      this.hidden = true;
    } else if (name === "disabled") {
      this.disabled = true;
    }
  }

  getAttribute(name) {
    if (name === "id") return this.id || null;
    if (name === "class") return this.className || null;
    return this.attrs.has(name) ? this.attrs.get(name) : null;
  }

  removeAttribute(name) {
    this.attrs.delete(name);
    if (name === "hidden") {
      this.hidden = false;
    } else if (name === "disabled") {
      this.disabled = false;
    }
  }

  appendChild(child) {
    if (!child) return child;
    if (child.tagName === "#FRAGMENT") {
      const moved = child.children.slice();
      child.children.length = 0;
      for (const item of moved) {
        this.appendChild(item);
      }
      return child;
    }
    if (child.parentNode && typeof child.parentNode.removeChild === "function") {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    this.children.push(child);
    if (child.id) {
      this.ownerDocument.register(child);
    }
    return child;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  replaceChildren(...nodes) {
    for (const child of this.children) {
      child.parentNode = null;
    }
    this.children.length = 0;
    for (const node of nodes) {
      this.appendChild(node);
    }
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }

  click() {
    if (this.disabled) return;
    const set = this.listeners.get("click");
    if (!set) return;
    const event = {
      type: "click",
      target: this,
      currentTarget: this,
      preventDefault() {},
      stopPropagation() {},
    };
    for (const fn of Array.from(set)) {
      fn(event);
    }
  }

  focus() {}
  blur() {}
  closest() {
    return null;
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
}

class FakeDocument {
  constructor() {
    this.byId = new Map();
    this.listeners = new Map();
    this.hidden = false;
    this.activeElement = null;
    this.body = new FakeElement("body", this, "");
  }

  register(el) {
    if (el?.id) {
      this.byId.set(el.id, el);
    }
  }

  createElement(tag) {
    return new FakeElement(tag, this);
  }

  createDocumentFragment() {
    return new FakeElement("#FRAGMENT", this);
  }

  getElementById(id) {
    return this.byId.get(id) ?? null;
  }

  querySelector() {
    return null;
  }

  querySelectorAll() {
    return [];
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }
}

function createFakeWindow() {
  const listeners = new Map();
  return {
    listeners,
    addEventListener(type, fn) {
      if (!listeners.has(type)) {
        listeners.set(type, new Set());
      }
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of Array.from(listeners.get(type) ?? [])) {
        fn({ type, ...event });
      }
    },
  };
}

function createStorageMock(initial = {}) {
  const data = { ...initial };
  const getCalls = [];
  const setCalls = [];
  const listeners = new Set();

  return {
    data,
    getCalls,
    setCalls,
    listeners,
    storage: {
      async get(keys) {
        getCalls.push(keys);
        if (keys == null) {
          return { ...data };
        }
        const keyList = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
        const out = {};
        for (const k of keyList) {
          if (k in data) {
            out[k] = data[k];
          }
        }
        return out;
      },
      async set(patch) {
        setCalls.push(patch);
        const changes = {};
        for (const [k, v] of Object.entries(patch || {})) {
          changes[k] = { oldValue: data[k], newValue: v };
          data[k] = v;
        }
        for (const fn of Array.from(listeners)) {
          fn(changes, "local");
        }
      },
    },
    storageOnChanged: {
      addListener(fn) {
        listeners.add(fn);
      },
      removeListener(fn) {
        listeners.delete(fn);
      },
      emit(changes, areaName = "local") {
        for (const fn of Array.from(listeners)) {
          fn(changes, areaName);
        }
      },
    },
  };
}

function createPopupDom({ includeGuide = true } = {}) {
  const doc = new FakeDocument();
  const baseIds = [
    ["main-view", "div"],
    ["settings-toggle-btn", "button"],
    ["settings-section", "section"],
    ["auth-error-banner", "div"],
    ["auth-error-text", "span"],
    ["tab-discharge", "button"],
    ["tab-consultation", "button"],
    ["panel-discharge", "section"],
    ["panel-consultation", "section"],
    ["form-legend", "details"],
    ["form-legend-list", "div"],
  ];
  for (const [id, tag] of baseIds) {
    const el = new FakeElement(tag, doc, id);
    if (id === "auth-error-banner") {
      el.hidden = true;
    }
    doc.body.appendChild(el);
  }
  if (includeGuide) {
    const guideIds = [
      ["guide-open-btn", "button"],
      ["guide-onboarding-banner", "div"],
      ["guide-onboarding-open-btn", "button"],
      ["guide-onboarding-dismiss-btn", "button"],
      ["auth-error-guide-btn", "button"],
      ["form-legend-guide-btn", "button"],
    ];
    for (const [id, tag] of guideIds) {
      const el = new FakeElement(tag, doc, id);
      if (id === "guide-onboarding-banner") {
        el.hidden = true;
      }
      doc.body.appendChild(el);
    }
  }
  return doc;
}

function createHarness({ includeGuide = true, initialStorage = {}, activeUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/123456` } = {}) {
  const doc = createPopupDom({ includeGuide });
  const win = createFakeWindow();
  const storageMock = createStorageMock(initialStorage);
  const createdTabs = [];

  const runtime = {
    id: "ext-id",
    getURL(relPath) {
      return `chrome-extension://ext-id/${String(relPath || "").replace(/^\/+/, "")}`;
    },
    onMessage: {
      addListener() {},
      removeListener() {},
    },
    async sendMessage(msg) {
      if (msg?.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
        return {
          ok: true,
          hasToken: false,
          signer: null,
          webOrigin: HIS_WEB_ORIGIN,
        };
      }
      return { ok: true };
    },
  };

  const tabs = {
    async query() {
      return [{ id: 101, url: activeUrl }];
    },
    async create(options) {
      createdTabs.push(options);
      return { id: 200 + createdTabs.length, ...options };
    },
  };

  return {
    doc,
    win,
    storageMock,
    runtime,
    tabs,
    createdTabs,
    boot: () =>
      initPopupApp({
        doc,
        win,
        runtime,
        tabs,
        storage: storageMock.storage,
        storageOnChanged: storageMock.storageOnChanged,
        searchDebounceMs: 0,
      }),
  };
}

function collectStaticImportClosure(entryFile) {
  const visited = new Set();
  const queue = [path.resolve(entryFile)];
  let totalBytes = 0;

  while (queue.length > 0) {
    const filePath = queue.shift();
    if (visited.has(filePath)) continue;
    visited.add(filePath);

    const content = fs.readFileSync(filePath, "utf8");
    totalBytes += Buffer.byteLength(content, "utf8");

    const clean = stripComments(content);
    const importRegex = /\b(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["'](\.[^"']+)["']/g;
    let match;
    while ((match = importRegex.exec(clean)) !== null) {
      const target = path.resolve(path.dirname(filePath), match[1]);
      if (fs.existsSync(target) && !visited.has(target)) {
        queue.push(target);
      }
    }
  }

  return {
    files: Array.from(visited),
    totalBytes,
  };
}

describe("v5.19 Phase 03 — Popup Guide Entry Points & Onboarding", () => {
  it("1. verifies HTML structure & Light-Mode-only CSS contracts for guide entry points", () => {
    const headerActionsMatch = popupHtml.match(/<div\s+class="header-actions">([\s\S]*?)<\/div>/i);
    assert.ok(headerActionsMatch, "header-actions wrapper must exist in .popup-header");
    assert.match(headerActionsMatch[1], /id="guide-open-btn"/);
    assert.match(headerActionsMatch[1], /id="settings-toggle-btn"/);
    assert.ok(
      headerActionsMatch[1].indexOf('id="guide-open-btn"') <
        headerActionsMatch[1].indexOf('id="settings-toggle-btn"'),
      "#guide-open-btn should appear before #settings-toggle-btn"
    );

    const chromeMatch = popupHtml.match(/<div\s+class="popup-chrome">([\s\S]*?)<div\s+class="popup-panels">/i);
    assert.ok(chromeMatch, ".popup-chrome section must exist");
    const chromeHtml = chromeMatch[1];
    assert.match(
      chromeHtml,
      /<div\s+id="guide-onboarding-banner"\s+class="guide-onboarding-banner"\s+hidden>/i,
      "#guide-onboarding-banner must be hidden by default inside .popup-chrome"
    );
    assert.ok(
      chromeHtml.indexOf('id="guide-onboarding-banner"') <
        chromeHtml.indexOf('id="auth-error-banner"'),
      "#guide-onboarding-banner must sit directly above #auth-error-banner"
    );
    assert.match(chromeHtml, /id="guide-onboarding-open-btn"/);
    assert.match(chromeHtml, /id="guide-onboarding-dismiss-btn"/);

    const authBannerMatch = popupHtml.match(/<div\s+id="auth-error-banner"[\s\S]*?<\/div>/i);
    assert.ok(authBannerMatch, "#auth-error-banner must exist");
    assert.match(authBannerMatch[0], /id="auth-error-guide-btn"/);

    const formLegendMatch = popupHtml.match(/<details\s+id="form-legend"[\s\S]*?<\/details>/i);
    assert.ok(formLegendMatch, "#form-legend must exist");
    assert.ok(
      formLegendMatch[0].indexOf('id="form-legend-list"') <
        formLegendMatch[0].indexOf('id="form-legend-guide-btn"'),
      "#form-legend-guide-btn must appear below #form-legend-list inside #form-legend"
    );

    // CSS contracts
    assert.match(popupCss, /\.guide-onboarding-banner\[hidden\]\s*\{\s*display:\s*none;\s*\}/);
    assert.doesNotMatch(popupCss, /prefers-color-scheme\s*:\s*dark/i);
    assert.match(popupCss, /\.preop-cement-group\s*\{[^}]*border:\s*1px\s+dashed/i);
    assert.match(popupCss, /\.header-guide-btn\s*\{/);
    assert.match(popupCss, /\.form-legend-footer\s*\{/);
  });

  it("2. hydrates onboarding banner from a single batched 3-key storage.local.get() call", async () => {
    const fresh = createHarness({ initialStorage: {} });
    await fresh.boot();
    await flushTicks();

    assert.equal(fresh.storageMock.getCalls.length, 1, "expected exactly 1 storage.local.get() call");
    assert.deepEqual(fresh.storageMock.getCalls[0], [
      STORAGE_KEYS.DISCHARGE_SETTINGS,
      STORAGE_KEYS.FORM_LEGEND_OPEN,
      STORAGE_KEYS.GUIDE_HINT_DISMISSED,
    ]);
    assert.equal(
      fresh.doc.getElementById("guide-onboarding-banner").hidden,
      false,
      "fresh popup should show onboarding banner"
    );
    fresh.win.dispatch("pagehide");

    const returning = createHarness({
      initialStorage: {
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: DEFAULT_DISCHARGE_SETTINGS,
        [STORAGE_KEYS.GUIDE_HINT_DISMISSED]: true,
      },
    });
    await returning.boot();
    await flushTicks();

    assert.equal(returning.storageMock.getCalls.length, 1);
    assert.equal(
      returning.doc.getElementById("guide-onboarding-banner").hidden,
      true,
      "returning popup should keep onboarding banner hidden"
    );
    returning.win.dispatch("pagehide");
  });

  it("3. wires all 5 guide click flows, deep-link hashes, and persistent dismissal", async () => {
    const baseGuideUrl = `chrome-extension://ext-id/${GUIDE_PAGE_PATH}`;

    // Header ? button -> guide.html + dismiss permanently
    const h1 = createHarness({ initialStorage: {} });
    await h1.boot();
    await flushTicks();
    h1.doc.getElementById("guide-open-btn").click();
    await flushTicks();
    assert.equal(h1.createdTabs.length, 1);
    assert.equal(h1.createdTabs[0].url, baseGuideUrl);
    assert.equal(h1.doc.getElementById("guide-onboarding-banner").hidden, true);
    assert.equal(h1.storageMock.data[STORAGE_KEYS.GUIDE_HINT_DISMISSED], true);
    h1.win.dispatch("pagehide");

    // Onboarding "Xem" -> guide.html#quickstart + dismiss permanently
    const h2 = createHarness({ initialStorage: {} });
    await h2.boot();
    await flushTicks();
    h2.doc.getElementById("guide-onboarding-open-btn").click();
    await flushTicks();
    assert.equal(h2.createdTabs.length, 1);
    assert.equal(h2.createdTabs[0].url, `${baseGuideUrl}#${GUIDE_SECTION_IDS.QUICKSTART}`);
    assert.equal(h2.doc.getElementById("guide-onboarding-banner").hidden, true);
    assert.equal(h2.storageMock.data[STORAGE_KEYS.GUIDE_HINT_DISMISSED], true);
    h2.win.dispatch("pagehide");

    // Onboarding "×" -> dismiss permanently with 0 tabs.create calls
    const h3 = createHarness({ initialStorage: {} });
    await h3.boot();
    await flushTicks();
    h3.doc.getElementById("guide-onboarding-dismiss-btn").click();
    await flushTicks();
    assert.equal(h3.createdTabs.length, 0);
    assert.equal(h3.doc.getElementById("guide-onboarding-banner").hidden, true);
    assert.equal(h3.storageMock.data[STORAGE_KEYS.GUIDE_HINT_DISMISSED], true);
    h3.win.dispatch("pagehide");

    // Auth-error banner link when onboarding is already dismissed
    const h4 = createHarness({ initialStorage: { [STORAGE_KEYS.GUIDE_HINT_DISMISSED]: true } });
    await h4.boot();
    await flushTicks();
    h4.doc.getElementById("auth-error-guide-btn").click();
    await flushTicks();
    assert.equal(h4.createdTabs.length, 1);
    assert.equal(h4.createdTabs[0].url, `${baseGuideUrl}#${GUIDE_SECTION_IDS.TROUBLESHOOT_SESSION}`);
    assert.equal(h4.doc.getElementById("guide-onboarding-banner").hidden, true);
    h4.win.dispatch("pagehide");

    // Form legend footer link -> guide.html#form-codes
    const h5 = createHarness({ initialStorage: {} });
    await h5.boot();
    await flushTicks();
    h5.doc.getElementById("form-legend-guide-btn").click();
    await flushTicks();
    assert.equal(h5.createdTabs.length, 1);
    assert.equal(h5.createdTabs[0].url, `${baseGuideUrl}#${GUIDE_SECTION_IDS.FORM_CODES}`);
    assert.equal(h5.doc.getElementById("guide-onboarding-banner").hidden, false);
    h5.win.dispatch("pagehide");
  });

  it("4. syncs onboarding visibility via storage.onChanged and tears down on pagehide", async () => {
    const h = createHarness({ initialStorage: {} });
    await h.boot();
    await flushTicks();

    const banner = h.doc.getElementById("guide-onboarding-banner");
    assert.equal(banner.hidden, false);

    // Non-local area must be ignored
    h.storageMock.storageOnChanged.emit(
      { [STORAGE_KEYS.GUIDE_HINT_DISMISSED]: { oldValue: false, newValue: true } },
      "session"
    );
    assert.equal(banner.hidden, false);

    // Local dismiss hides banner live
    h.storageMock.storageOnChanged.emit(
      { [STORAGE_KEYS.GUIDE_HINT_DISMISSED]: { oldValue: false, newValue: true } },
      "local"
    );
    assert.equal(banner.hidden, true);

    // Local reset shows banner live
    h.storageMock.storageOnChanged.emit(
      { [STORAGE_KEYS.GUIDE_HINT_DISMISSED]: { oldValue: true, newValue: false } },
      "local"
    );
    assert.equal(banner.hidden, false);

    // pagehide unsubscribes listener
    const countBefore = h.storageMock.listeners.size;
    h.win.dispatch("pagehide");
    assert.ok(h.storageMock.listeners.size < countBefore, "expected guide listener removal on pagehide");

    h.storageMock.storageOnChanged.emit(
      { [STORAGE_KEYS.GUIDE_HINT_DISMISSED]: { oldValue: false, newValue: true } },
      "local"
    );
    assert.equal(banner.hidden, false, "events after pagehide must no-op");
  });

  it("5. preserves minimal-DOM parity and popup.js static closure / security invariants", async () => {
    // Minimal DOM without any guide elements boots cleanly
    const minimal = createHarness({ includeGuide: false, initialStorage: {} });
    const api = await minimal.boot();
    await flushTicks();
    assert.ok(api && typeof api.getActiveTab === "function");
    minimal.win.dispatch("pagehide");

    // Static closure & size budget
    const closure = collectStaticImportClosure(POPUP_JS_PATH);
    assert.ok(
      closure.files.length <= 6,
      `popup.js static closure must stay <= 6 ES modules (got ${closure.files.length})`
    );
    assert.ok(
      closure.totalBytes < 500 * 1024,
      `popup.js static closure must stay < 500 KB (got ${closure.totalBytes} bytes)`
    );

    const cleanPopupJs = stripComments(popupJsSource);
    assert.doesNotMatch(cleanPopupJs, /\.classList\b/, "popup.js must not use classList");
    assert.doesNotMatch(cleanPopupJs, /\.innerHTML\b/, "popup.js must not use innerHTML");
    assert.doesNotMatch(cleanPopupJs, /guide-search\.js/, "popup.js must never import guide-search.js");
    assert.doesNotMatch(cleanPopupJs, /\.\.\/guide\//, "popup.js must never import from src/guide/");
  });
});
