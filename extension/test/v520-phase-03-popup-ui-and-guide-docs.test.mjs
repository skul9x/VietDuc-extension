import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PREOP_STAGES,
} from "../src/shared/constants.js";
import { initPopupApp } from "../src/popup/popup.js";
import { initGuidePage } from "../src/guide/guide.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const EXTENSION_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(EXTENSION_ROOT, "..");

const POPUP_HTML_PATH = path.join(EXTENSION_ROOT, "src/popup/popup.html");
const POPUP_CSS_PATH = path.join(EXTENSION_ROOT, "src/popup/popup.css");
const POPUP_JS_PATH = path.join(EXTENSION_ROOT, "src/popup/popup.js");
const GUIDE_HTML_PATH = path.join(EXTENSION_ROOT, "src/guide/guide.html");
const README_PATH = path.join(REPO_ROOT, "README.md");

const INPATIENT_URL = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314`;
const BASE_NOW_DATE = new Date(2026, 11, 29, 9, 0, 0);

function stripComments(sourceCode) {
  return sourceCode.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function collectStaticImportClosure(entryFilePath) {
  const visited = new Set();
  const queue = [path.resolve(entryFilePath)];
  const importRegex = /\bimport\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;

  while (queue.length > 0) {
    const filePath = queue.shift();
    if (visited.has(filePath)) continue;
    visited.add(filePath);

    const codeOnly = stripComments(fs.readFileSync(filePath, "utf8"));
    let match;
    importRegex.lastIndex = 0;
    while ((match = importRegex.exec(codeOnly)) !== null) {
      const specifier = match[1];
      if (!specifier.startsWith(".")) continue;
      const resolved = path.resolve(path.dirname(filePath), specifier);
      if (fs.existsSync(resolved) && !visited.has(resolved)) {
        queue.push(resolved);
      }
    }
  }

  let totalBytes = 0;
  for (const filePath of visited) {
    totalBytes += fs.statSync(filePath).size;
  }
  return { files: Array.from(visited), totalBytes };
}

function flushMicrotasks(cycles = 12) {
  let p = Promise.resolve();
  for (let i = 0; i < cycles; i += 1) {
    p = p.then(() => new Promise((resolve) => setImmediate(resolve)));
  }
  return p;
}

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
    listeners,
    storageOnChanged: {
      addListener(fn) {
        listeners.add(fn);
      },
      removeListener(fn) {
        listeners.delete(fn);
      },
      hasListener(fn) {
        return listeners.has(fn);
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
          if (store.has(k)) out[k] = store.get(k);
        }
        return out;
      },
      async set(entries) {
        const changes = {};
        for (const [k, v] of Object.entries(entries)) {
          changes[k] = { oldValue: store.get(k), newValue: v };
          store.set(k, v);
        }
        for (const fn of listeners) {
          fn(changes, "local");
        }
      },
    },
  };
}

function createPopupDomStub({ includePreop = true } = {}) {
  const byId = new Map();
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

  function createEl(tagName) {
    const listeners = new Map();
    const attrs = new Map();
    const children = [];
    let text = "";
    let parentNode = null;
    let id = "";
    let className = "";
    let value = "";
    let hidden = false;
    let disabled = false;
    let selected = false;
    let open = false;

    const el = {
      tagName: String(tagName || "DIV").toUpperCase(),
      nodeType: 1,
      style: {},
      type: "",
      title: "",
      get id() {
        return id;
      },
      set id(v) {
        id = String(v ?? "");
        attrs.set("id", id);
        if (id) byId.set(id, el);
      },
      get className() {
        return className;
      },
      set className(v) {
        className = String(v ?? "");
        attrs.set("class", className);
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
      get open() {
        return open;
      },
      set open(v) {
        open = Boolean(v);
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
          for (const child of children) {
            if (child.tagName === "OPTION") {
              child.selected = child.value === value;
            }
          }
        }
      },
      get parentNode() {
        return parentNode;
      },
      set parentNode(v) {
        parentNode = v;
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
      get textContent() {
        if (children.length === 0) return text;
        return text + children.map((c) => c.textContent).join("");
      },
      set textContent(v) {
        text = String(v ?? "");
        children.length = 0;
      },
      appendChild(child) {
        if (!child) return child;
        if (child.parentNode && typeof child.parentNode.removeChild === "function") {
          child.parentNode.removeChild(child);
        }
        child.parentNode = el;
        children.push(child);
        if (child.id) byId.set(child.id, child);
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
      replaceChildren(...nodes) {
        for (const c of children) c.parentNode = null;
        children.length = 0;
        for (const n of nodes) el.appendChild(n);
      },
      setAttribute(name, val) {
        const k = String(name);
        const v = String(val);
        attrs.set(k, v);
        if (k === "id") {
          id = v;
          byId.set(v, el);
        } else if (k === "class") {
          className = v;
        } else if (k === "title") {
          el.title = v;
        } else if (k === "hidden") {
          hidden = true;
        } else if (k === "disabled") {
          disabled = true;
        }
      },
      getAttribute(name) {
        if (name === "id") return id || null;
        if (name === "class") return className || null;
        return attrs.has(name) ? attrs.get(name) : null;
      },
      removeAttribute(name) {
        attrs.delete(name);
        if (name === "hidden") hidden = false;
        if (name === "disabled") disabled = false;
      },
      contains(target) {
        if (target === el) return true;
        return children.some((c) => c.contains?.(target));
      },
      querySelector(selector) {
        return el.querySelectorAll(selector)[0] ?? null;
      },
      querySelectorAll(selector) {
        const out = [];
        for (const child of children) {
          if (matchesSelector(child, selector)) out.push(child);
          out.push(...child.querySelectorAll(selector));
        }
        return out;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(event) {
        const evt = {
          target: el,
          currentTarget: el,
          preventDefault() {},
          stopPropagation() {},
          ...event,
        };
        for (const fn of Array.from(listeners.get(evt.type) ?? [])) {
          fn(evt);
        }
        return true;
      },
      click() {
        if (el.disabled) return;
        el.dispatchEvent({ type: "click" });
      },
      focus() {
        doc.activeElement = el;
      },
      blur() {
        if (doc.activeElement === el) doc.activeElement = null;
      },
    };
    return el;
  }

  function addEl(tag, id, className = "", text = "", { hidden = false, disabled = false, attrs = {} } = {}) {
    const el = createEl(tag);
    if (id) el.id = id;
    if (className) el.className = className;
    if (text) el.textContent = text;
    el.hidden = hidden;
    el.disabled = disabled;
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  }

  const doc = {
    hidden: false,
    activeElement: null,
    body: createEl("BODY"),
    createElement: createEl,
    getElementById(id) {
      return byId.get(id) ?? null;
    },
    querySelector(selector) {
      return doc.body.querySelector(selector);
    },
    querySelectorAll(selector) {
      return doc.body.querySelectorAll(selector);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
  };

  const win = {
    location: { href: "chrome-extension://test-ext/src/popup/popup.html" },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const fn of Array.from(winListeners.get(event.type) ?? [])) {
        fn(event);
      }
    },
    setTimeout,
    clearTimeout,
  };

  const mainView = addEl("div", "main-view", "view-panel");
  const authErrorBanner = addEl("div", "auth-error-banner", "auth-error-banner", "", {
    hidden: true,
    attrs: { role: "alert" },
  });
  authErrorBanner.appendChild(addEl("span", "auth-error-text", "auth-error-text"));

  const tabList = addEl("div", "", "tab-list", "", { attrs: { role: "tablist" } });
  const tabDischarge = addEl("button", "tab-discharge", "tab-btn tab-btn-active", "Ra viện + Chuyển tuyến", {
    attrs: { role: "tab", "aria-controls": "panel-discharge", "aria-selected": "true", tabindex: "0" },
  });
  const tabConsultation = addEl("button", "tab-consultation", "tab-btn", "Làm Hội chẩn", {
    attrs: { role: "tab", "aria-controls": "panel-consultation", "aria-selected": "false", tabindex: "-1" },
  });
  tabList.appendChild(tabDischarge);
  tabList.appendChild(tabConsultation);

  const panelDischarge = addEl("section", "panel-discharge", "tab-panel", "", {
    attrs: { role: "tabpanel", "aria-labelledby": "tab-discharge" },
  });
  panelDischarge.appendChild(
    addEl("button", "autofill-btn", "btn btn-success", "Điền thông tin ra viện", { disabled: true })
  );
  panelDischarge.appendChild(addEl("div", "autofill-status", "status-slot", "", { hidden: true }));

  const panelConsultation = addEl("section", "panel-consultation", "tab-panel", "", {
    hidden: true,
    attrs: { role: "tabpanel", "aria-labelledby": "tab-consultation" },
  });

  if (includePreop) {
    const preopSection = addEl("section", "preop-prep-section", "consultation-section preop-prep-section");
    preopSection.appendChild(
      addEl("span", "preop-stage-badge", "badge badge-muted preop-stage-badge", "Chưa chọn BN")
    );
    preopSection.appendChild(addEl("select", "preop-care-date-select", "select-input preop-date-select"));
    preopSection.appendChild(
      addEl("button", "preop-case-lung-btn", "toggle-btn toggle-btn-active preop-case-lung-btn", "Mổ lưng", {
        attrs: { "aria-pressed": "true", "data-preop-case": "lung" },
      })
    );
    preopSection.appendChild(
      addEl("button", "preop-case-co-btn", "toggle-btn preop-case-co-btn", "Mổ cổ", {
        attrs: { "aria-pressed": "false", "data-preop-case": "co" },
      })
    );
    preopSection.appendChild(
      addEl("button", "preop-care-btn", "btn btn-primary preop-btn preop-care-btn", "Chăm sóc cấp 2", {
        disabled: true,
        attrs: { "data-step": "1" },
      })
    );
    preopSection.appendChild(
      addEl("button", "preop-medicine-btn", "btn btn-secondary preop-btn preop-medicine-btn", "Thuốc cbm cs", {
        disabled: true,
        attrs: { "data-step": "2" },
      })
    );
    preopSection.appendChild(
      addEl("button", "preop-cement-btn", "btn btn-cement preop-btn preop-cement-btn", "CBM Bơm xi măng", {
        disabled: true,
        attrs: {
          "aria-describedby": "preop-cement-note",
          title: "Chăm sóc cấp 2 + Thuốc 21605 + Ký P088 (Không Agatop/Stiprol)",
        },
      })
    );
    preopSection.appendChild(
      addEl("div", "preop-cement-note", "helper-label preop-cement-note", "Không Agatop/Stiprol")
    );
    preopSection.appendChild(addEl("select", "preop-meal-date-select", "select-input preop-date-select"));
    preopSection.appendChild(
      addEl("button", "preop-meal-btn", "btn btn-secondary preop-btn preop-meal-btn", "Suất ăn", {
        disabled: true,
      })
    );
    preopSection.appendChild(
      addEl("div", "preop-status", "status-slot preop-status-slot", "", {
        hidden: true,
        attrs: { role: "status", "aria-live": "polite" },
      })
    );
    panelConsultation.appendChild(preopSection);
  }

  mainView.appendChild(authErrorBanner);
  mainView.appendChild(tabList);
  mainView.appendChild(panelDischarge);
  mainView.appendChild(panelConsultation);
  doc.body.appendChild(mainView);

  return {
    doc,
    win,
    els: Object.fromEntries(byId.entries()),
  };
}

function createPopupDeps({ tabUrl = INPATIENT_URL, includePreop = true, onRpc } = {}) {
  const dom = createPopupDomStub({ includePreop });
  const trackedStorage = createTrackedStorage({
    dischargeSettings: { ...DEFAULT_DISCHARGE_SETTINGS },
  });
  const sentMessages = [];
  const runtimeListeners = new Set();

  const runtime = {
    id: "test-extension-id",
    onMessage: {
      addListener(fn) {
        runtimeListeners.add(fn);
      },
      removeListener(fn) {
        runtimeListeners.delete(fn);
      },
    },
    async sendMessage(msg) {
      sentMessages.push(msg);
      if (typeof onRpc === "function") {
        const result = await onRpc(msg);
        if (result !== undefined) return result;
      }
      if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
        return {
          ok: true,
          hasToken: true,
          webOrigin: HIS_WEB_ORIGIN,
          signer: { nhanVienId: 4586, fullName: "BS Kiểm Thử", isExpired: false },
        };
      }
      if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
        return { ok: true, data: { exists: false, signed: false, allSigned: false } };
      }
      if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
        return { ok: true, data: { forms: {} } };
      }
      return { ok: true };
    },
  };

  const tabs = {
    async query() {
      return [{ id: 101, url: tabUrl, active: true }];
    },
  };

  return {
    dom,
    sentMessages,
    runtime,
    tabs,
    storage: trackedStorage.storage,
    storageOnChanged: trackedStorage.storageOnChanged,
    async boot() {
      const api = await initPopupApp({
        doc: dom.doc,
        win: dom.win,
        runtime,
        tabs,
        storage: trackedStorage.storage,
        storageOnChanged: trackedStorage.storageOnChanged,
        nowDate: BASE_NOW_DATE,
      });
      await flushMicrotasks();
      return api;
    },
  };
}

function decodeHtmlEntities(input) {
  return String(input)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function stripTagsToText(htmlFragment) {
  return decodeHtmlEntities(
    String(htmlFragment)
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function parseAttr(attrText, name) {
  const regex = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, "i");
  const match = attrText.match(regex);
  return match ? decodeHtmlEntities(match[1]) : "";
}

/**
 * Extracts balanced element inner HTML for a tag starting at `openTagStart`.
 */
function extractBalancedElement(html, tagName, openTagStart) {
  const openTagEnd = html.indexOf(">", openTagStart);
  if (openTagEnd === -1) return null;
  const tagRegex = new RegExp(`<(\\/?)${tagName}\\b[^>]*>`, "gi");
  tagRegex.lastIndex = openTagEnd + 1;
  let depth = 1;
  let match;
  while ((match = tagRegex.exec(html)) !== null) {
    if (match[1] === "/") {
      depth -= 1;
      if (depth === 0) {
        return {
          openTagAttrs: html.slice(openTagStart + tagName.length + 1, openTagEnd),
          innerHtml: html.slice(openTagEnd + 1, match.index),
          endIndex: tagRegex.lastIndex,
        };
      }
    } else if (!match[0].endsWith("/>")) {
      depth += 1;
    }
  }
  return null;
}

function createRealGuideDomFromHtml(html) {
  const byId = new Map();
  const docListeners = new Map();
  const winListeners = new Map();
  const sections = [];
  const searchables = [];
  const detailsEls = [];

  function makeStubEl({
    tagName = "DIV",
    id = "",
    textContent = "",
    attrs = {},
    parentElement = null,
    open = false,
    hidden = false,
    value = "",
  } = {}) {
    const listeners = new Map();
    const attrMap = new Map(Object.entries(attrs));
    const el = {
      tagName: tagName.toUpperCase(),
      id,
      textContent,
      parentElement,
      parentNode: parentElement,
      open,
      hidden,
      value,
      dataset: {},
      getAttribute(name) {
        return attrMap.has(name) ? attrMap.get(name) : null;
      },
      setAttribute(name, val) {
        attrMap.set(name, String(val));
      },
      removeAttribute(name) {
        attrMap.delete(name);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      listenerCount(type) {
        return listeners.get(type)?.size ?? 0;
      },
      focus() {},
      blur() {},
    };
    if (id) byId.set(id, el);
    return el;
  }

  // Parse all top-level <section ... data-guide-section="...">
  const sectionOpenRegex = /<section\b([^>]*\bdata-guide-section="([^"]+)"[^>]*)>/gi;
  let secMatch;
  while ((secMatch = sectionOpenRegex.exec(html)) !== null) {
    const balanced = extractBalancedElement(html, "section", secMatch.index);
    assert.ok(balanced, `Unbalanced <section> at index ${secMatch.index}`);
    const sectionId = secMatch[2];
    const sectionEl = makeStubEl({
      tagName: "SECTION",
      id: parseAttr(balanced.openTagAttrs, "id") || sectionId,
      attrs: { "data-guide-section": sectionId },
    });
    sections.push(sectionEl);

    // Parse all [data-guide-searchable] blocks inside this section using balanced tag depth
    const searchableRegex = /<(div|article|details)\b([^>]*\bdata-guide-searchable\b[^>]*)>/gi;
    let itemMatch;
    while ((itemMatch = searchableRegex.exec(balanced.innerHtml)) !== null) {
      const tagName = itemMatch[1];
      const itemBalanced = extractBalancedElement(balanced.innerHtml, tagName, itemMatch.index);
      assert.ok(itemBalanced, `Unbalanced <${tagName}> inside section ${sectionId}`);
      const itemId = parseAttr(itemBalanced.openTagAttrs, "id");
      const keywords = parseAttr(itemBalanced.openTagAttrs, "data-search-keywords");
      const itemEl = makeStubEl({
        tagName,
        id: itemId,
        textContent: stripTagsToText(itemBalanced.innerHtml),
        attrs: {
          "data-guide-searchable": "",
          "data-search-keywords": keywords,
        },
        parentElement: sectionEl,
        open: false,
      });
      searchables.push(itemEl);
      if (tagName.toLowerCase() === "details") {
        detailsEls.push(itemEl);
      }
      searchableRegex.lastIndex = itemBalanced.endIndex;
    }
  }

  const mainEl = makeStubEl({ tagName: "MAIN", id: "guide-main" });
  const searchInput = makeStubEl({ tagName: "INPUT", id: "guide-search-input" });
  const searchClearBtn = makeStubEl({
    tagName: "BUTTON",
    id: "guide-search-clear-btn",
    hidden: true,
  });
  const searchStatus = makeStubEl({ tagName: "DIV", id: "guide-search-status" });
  const searchEmpty = makeStubEl({ tagName: "DIV", id: "guide-search-empty", hidden: true });
  const searchResetBtn = makeStubEl({ tagName: "BUTTON", id: "guide-search-reset-btn" });
  const printBtn = makeStubEl({ tagName: "BUTTON", id: "guide-print-btn" });
  const mobileToc = makeStubEl({ tagName: "SELECT", id: "guide-mobile-toc", value: "quickstart" });

  const doc = {
    activeElement: null,
    getElementById(id) {
      return byId.get(id) ?? null;
    },
    querySelectorAll(selector) {
      if (selector === "[data-guide-section]") return sections;
      if (selector === "[data-guide-searchable]") return searchables;
      if (selector === ".guide-toc-link") return [];
      if (selector === "details") return detailsEls;
      return [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    listenerCount(type) {
      return docListeners.get(type)?.size ?? 0;
    },
  };

  const win = {
    location: { hash: "" },
    matchMedia() {
      return { matches: false };
    },
    print() {},
    setTimeout,
    clearTimeout,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    listenerCount(type) {
      return winListeners.get(type)?.size ?? 0;
    },
  };

  return {
    doc,
    win,
    byId,
    sections,
    searchables,
    mainEl,
    searchInput,
    searchClearBtn,
    searchStatus,
    searchEmpty,
    searchResetBtn,
    printBtn,
    mobileToc,
    totalLeakedListeners() {
      let total = 0;
      for (const s of docListeners.values()) total += s.size;
      for (const s of winListeners.values()) total += s.size;
      for (const el of [searchInput, searchClearBtn, searchResetBtn, printBtn, mobileToc]) {
        for (const t of ["input", "click", "change"]) total += el.listenerCount(t);
      }
      return total;
    },
  };
}

describe("v5.20 Phase 03: Popup 2-Step UI & User Guide Synchronization", () => {
  it("1. popup.html & popup.css satisfy 2-step Pre-Op structural contract, Cement wording, and Light-Mode/WCAG invariants", () => {
    const html = fs.readFileSync(POPUP_HTML_PATH, "utf8");
    const css = fs.readFileSync(POPUP_CSS_PATH, "utf8");

    // Unique IDs in popup.html
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(ids.length > 0);
    const seen = new Set();
    const duplicates = [];
    for (const id of ids) {
      if (seen.has(id)) duplicates.push(id);
      seen.add(id);
    }
    assert.deepEqual(duplicates, [], `Duplicate IDs in popup.html: ${duplicates.join(", ")}`);

    // Strict CSP: zero inline event handlers, single external popup.js module script
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
    const scripts = html.match(/<script\b[^>]*>/gi) ?? [];
    assert.deepEqual(scripts, ['<script type="module" src="popup.js">']);

    // Retired enema button, step 3, and 2-column pair grid removed
    assert.doesNotMatch(html, /preop-enema-btn/);
    assert.doesNotMatch(html, /data-step="3"/);
    assert.doesNotMatch(html, /preop-pair-actions/);
    assert.doesNotMatch(html, /thụt\s+tháo|thut\s+thao/i);
    assert.doesNotMatch(css, /preop-pair-actions/);
    assert.doesNotMatch(css, /thụt\s+tháo|thut\s+thao/i);

    // 2-step markup: Care=1, Medicine=2 full-width right after .preop-care-action-row
    assert.match(html, /id="preop-care-btn"[^>]*data-step="1"/);
    assert.match(
      html,
      /id="preop-medicine-btn"[^>]*class="btn btn-secondary preop-btn preop-medicine-btn"[^>]*data-step="2"[^>]*disabled/
    );
    assert.match(
      html,
      /class="preop-row preop-care-action-row"[\s\S]*?<\/div>\s*<button id="preop-medicine-btn"/
    );

    // Cement button title & note copy
    const cementBtnTag = html.match(/<button\b[^>]*id="preop-cement-btn"[^>]*>/i);
    assert.ok(cementBtnTag, "Missing #preop-cement-btn");
    assert.match(cementBtnTag[0], /aria-describedby="preop-cement-note"/);
    assert.strictEqual(
      parseAttr(cementBtnTag[0], "title"),
      "Chăm sóc cấp 2 + Thuốc 21605 + Ký P088 (Không Agatop/Stiprol)"
    );
    const cementNoteMatch = html.match(
      /<div id="preop-cement-note"[^>]*>([\s\S]*?)<\/div>/i
    );
    assert.ok(cementNoteMatch, "Missing #preop-cement-note");
    assert.strictEqual(cementNoteMatch[1].trim(), "Không Agatop/Stiprol");

    // Preserved Pre-Op controls
    for (const id of [
      "preop-care-date-select",
      "preop-case-lung-btn",
      "preop-case-co-btn",
      "preop-meal-date-select",
      "preop-meal-btn",
      "preop-status",
    ]) {
      assert.match(html, new RegExp(`id="${id}"`), `Missing preserved #${id}`);
    }
    assert.match(html, /id="preop-status"[^>]*role="status"[^>]*aria-live="polite"/);

    // popup.css layout, stepper pills, Cement dashed border, Light-Mode-Only
    assert.match(css, /\.preop-medicine-btn\s*\{\s*width:\s*100%;\s*\}/);
    assert.match(
      css,
      /\.preop-btn\[data-step\]::before\s*\{[^}]*content:\s*attr\(data-step\);[^}]*content:\s*attr\(data-step\)\s*\/\s*"";/s
    );
    assert.match(css, /\.preop-btn\.btn-secondary\[data-step\]::before\s*\{/);
    assert.match(css, /\.preop-btn\[data-step\]:disabled::before\s*\{/);
    assert.match(
      css,
      /\.preop-cement-group\s*\{[^}]*background:\s*var\(--his-referral-soft\);[^}]*border:\s*1px dashed var\(--his-referral\);[^}]*border-left:\s*3px solid var\(--his-referral\);/s
    );
    assert.match(css, /\.btn-cement\s*\{/);
    assert.match(css, /\.preop-cement-note\s*\{/);
    assert.doesNotMatch(css, /prefers-color-scheme\s*:\s*dark/i);
  });

  it("2. live initPopupApp() executes 2-step flow IDLE -> CARE_CREATED -> COMPLETED with aria-busy and error handling", async () => {
    const careDeferred = createDeferred();
    let failNextMedicine = false;

    const env = createPopupDeps({
      async onRpc(msg) {
        if (msg.type === MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE) {
          return {
            ok: true,
            pipelineState: {
              stage: PREOP_STAGES.IDLE,
              toDieuTriId: null,
              templateCase: "lung",
              mealOrderedDates: [],
            },
          };
        }
        if (msg.type === MESSAGE_TYPES.RUN_PREOP_CARE_LEVEL2) {
          return careDeferred.promise;
        }
        if (msg.type === MESSAGE_TYPES.RUN_PREOP_MEDICINE) {
          if (failNextMedicine) {
            failNextMedicine = false;
            return {
              ok: false,
              code: "MISSING_DIAGNOSIS",
              message: "Chưa có chẩn đoán nào trên HIS.",
              pipelineState: {
                stage: PREOP_STAGES.CARE_CREATED,
                toDieuTriId: 1281905,
                templateCase: "lung",
                mealOrderedDates: [],
              },
            };
          }
          return {
            ok: true,
            data: { toDieuTriId: 1281905 },
            pipelineState: {
              stage: PREOP_STAGES.COMPLETED,
              toDieuTriId: 1281905,
              templateCase: "lung",
              mealOrderedDates: [],
            },
          };
        }
        return undefined;
      },
    });

    await env.boot();
    env.dom.els["tab-consultation"].click();
    await flushMicrotasks();

    const badge = env.dom.els["preop-stage-badge"];
    const careBtn = env.dom.els["preop-care-btn"];
    const medicineBtn = env.dom.els["preop-medicine-btn"];
    const cementBtn = env.dom.els["preop-cement-btn"];
    const mealBtn = env.dom.els["preop-meal-btn"];
    const statusEl = env.dom.els["preop-status"];

    // Fresh IDLE state
    assert.strictEqual(badge.textContent, "Bước 1/2: Chờ CS cấp 2");
    assert.strictEqual(careBtn.disabled, false);
    assert.strictEqual(cementBtn.disabled, false);
    assert.strictEqual(mealBtn.disabled, false);
    assert.strictEqual(medicineBtn.disabled, true);

    // Click Care -> verify aria-busy="true" while in flight
    careBtn.click();
    await flushMicrotasks(4);
    assert.strictEqual(careBtn.getAttribute("aria-busy"), "true");
    assert.ok(
      env.sentMessages.some((m) => m.type === MESSAGE_TYPES.RUN_PREOP_CARE_LEVEL2),
      "Expected RUN_PREOP_CARE_LEVEL2 RPC"
    );

    // Resolve Care -> CARE_CREATED (Step 2/2)
    careDeferred.resolve({
      ok: true,
      data: { toDieuTriId: 1281905 },
      pipelineState: {
        stage: PREOP_STAGES.CARE_CREATED,
        toDieuTriId: 1281905,
        templateCase: "lung",
        mealOrderedDates: [],
      },
    });
    await flushMicrotasks();

    assert.strictEqual(careBtn.getAttribute("aria-busy"), "false");
    assert.strictEqual(badge.textContent, "Bước 2/2: Chờ Thuốc & ký");
    assert.strictEqual(careBtn.disabled, true);
    assert.strictEqual(medicineBtn.disabled, false);
    assert.strictEqual(cementBtn.disabled, false);
    assert.strictEqual(mealBtn.disabled, false);
    assert.match(statusEl.textContent, /tiếp theo: Thuốc cbm cs/);

    // Failure path on Medicine keeps CARE_CREATED and surfaces error
    failNextMedicine = true;
    medicineBtn.click();
    await flushMicrotasks();
    assert.strictEqual(medicineBtn.getAttribute("aria-busy"), "false");
    assert.strictEqual(badge.textContent, "Bước 2/2: Chờ Thuốc & ký");
    assert.strictEqual(medicineBtn.disabled, false);
    assert.match(statusEl.textContent, /Chưa có chẩn đoán/);

    // Click Medicine -> COMPLETED (2 steps done), cross-locks 3 CBM buttons while Meal stays enabled
    medicineBtn.click();
    await flushMicrotasks();
    assert.ok(
      env.sentMessages.some((m) => m.type === MESSAGE_TYPES.RUN_PREOP_MEDICINE),
      "Expected RUN_PREOP_MEDICINE RPC"
    );
    assert.strictEqual(medicineBtn.getAttribute("aria-busy"), "false");
    assert.strictEqual(badge.textContent, "Đã xong 2 bước CBM");
    assert.strictEqual(careBtn.disabled, true);
    assert.strictEqual(medicineBtn.disabled, true);
    assert.strictEqual(cementBtn.disabled, true);
    assert.strictEqual(mealBtn.disabled, false);
  });

  it("3. live initPopupApp() migrates legacy ENEMA_ORDERED, executes 1-click Cement, and handles minimal DOM safely", async () => {
    // 3a: Legacy ENEMA_ORDERED with valid toDieuTriId -> Step 2 (CARE_CREATED)
    const upgradeValid = createPopupDeps({
      async onRpc(msg) {
        if (msg.type === MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE) {
          return {
            ok: true,
            pipelineState: {
              stage: "ENEMA_ORDERED",
              toDieuTriId: 1281905,
              templateCase: "lung",
              mealOrderedDates: [],
            },
          };
        }
        if (msg.type === MESSAGE_TYPES.RUN_PREOP_CEMENT) {
          return {
            ok: true,
            data: { toDieuTriId: 1281999 },
            pipelineState: {
              stage: PREOP_STAGES.COMPLETED,
              toDieuTriId: 1281999,
              templateCase: "lung",
              mealOrderedDates: [],
            },
          };
        }
        return undefined;
      },
    });
    await upgradeValid.boot();
    upgradeValid.dom.els["tab-consultation"].click();
    await flushMicrotasks();

    assert.strictEqual(
      upgradeValid.dom.els["preop-stage-badge"].textContent,
      "Bước 2/2: Chờ Thuốc & ký"
    );
    assert.strictEqual(upgradeValid.dom.els["preop-care-btn"].disabled, true);
    assert.strictEqual(upgradeValid.dom.els["preop-medicine-btn"].disabled, false);
    assert.strictEqual(upgradeValid.dom.els["preop-cement-btn"].disabled, false);

    // 1-click Cement from migrated CARE_CREATED state
    upgradeValid.dom.els["preop-cement-btn"].click();
    await flushMicrotasks();
    assert.ok(
      upgradeValid.sentMessages.some((m) => m.type === MESSAGE_TYPES.RUN_PREOP_CEMENT),
      "Expected RUN_PREOP_CEMENT RPC"
    );
    const cementStatus = upgradeValid.dom.els["preop-status"].textContent;
    assert.ok(cementStatus.includes("(đã bỏ qua Agatop/Stiprol)"), `Unexpected status: ${cementStatus}`);
    assert.doesNotMatch(cementStatus, /thụt\s+tháo/i);
    assert.strictEqual(upgradeValid.dom.els["preop-care-btn"].disabled, true);
    assert.strictEqual(upgradeValid.dom.els["preop-medicine-btn"].disabled, true);
    assert.strictEqual(upgradeValid.dom.els["preop-cement-btn"].disabled, true);
    assert.strictEqual(upgradeValid.dom.els["preop-meal-btn"].disabled, false);

    // 3b: Legacy ENEMA_ORDERED without valid toDieuTriId self-heals to IDLE
    const upgradeInvalid = createPopupDeps({
      async onRpc(msg) {
        if (msg.type === MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE) {
          return {
            ok: true,
            pipelineState: {
              stage: "ENEMA_ORDERED",
              toDieuTriId: null,
              templateCase: "lung",
              mealOrderedDates: [],
            },
          };
        }
        return undefined;
      },
    });
    await upgradeInvalid.boot();
    upgradeInvalid.dom.els["tab-consultation"].click();
    await flushMicrotasks();

    assert.strictEqual(
      upgradeInvalid.dom.els["preop-stage-badge"].textContent,
      "Bước 1/2: Chờ CS cấp 2"
    );
    assert.strictEqual(upgradeInvalid.dom.els["preop-care-btn"].disabled, false);
    assert.strictEqual(upgradeInvalid.dom.els["preop-medicine-btn"].disabled, true);

    // 3c: Minimal DOM without Pre-Op elements boots cleanly
    const minimal = createPopupDeps({ includePreop: false });
    await assert.doesNotReject(() => minimal.boot());
  });

  it("4. popup.js preserves zero enema/classList/innerHTML invariants and static module/size budgets", () => {
    const raw = fs.readFileSync(POPUP_JS_PATH, "utf8");
    const codeOnly = stripComments(raw);

    for (const source of [raw, codeOnly]) {
      assert.doesNotMatch(source, /\bpreopEnemaBtn\b/);
      assert.doesNotMatch(source, /preop-enema-btn/);
      assert.doesNotMatch(source, /\bRUN_PREOP_ENEMA\b/);
      assert.doesNotMatch(source, /\.classList\b/);
      assert.doesNotMatch(source, /\.innerHTML\b/);
    }

    const closure = collectStaticImportClosure(POPUP_JS_PATH);
    assert.ok(
      closure.files.length <= 6,
      `Expected <= 6 static ES modules in popup closure, got ${closure.files.length}: ${closure.files.join(", ")}`
    );
    assert.ok(
      closure.totalBytes < 500 * 1024,
      `Expected popup raw closure < 500 KB, got ${closure.totalBytes} bytes`
    );
  });

  it("5. guide.html (v5.20), README.md, and live initGuidePage() search over real guide.html are fully synchronized", () => {
    const guideHtml = fs.readFileSync(GUIDE_HTML_PATH, "utf8");
    const readme = fs.readFileSync(README_PATH, "utf8");

    // Version bump & CSP
    assert.match(guideHtml, /<title>[^<]*\(v5\.20\)<\/title>/);
    assert.match(guideHtml, /<span class="guide-version-badge">v5\.20<\/span>/);
    assert.doesNotMatch(guideHtml, /\bv5\.19\b/);
    const guideScripts = guideHtml.match(/<script\b[^>]*>/gi) ?? [];
    assert.deepEqual(guideScripts, ['<script type="module" src="guide.js">']);
    assert.doesNotMatch(guideHtml, /\son[a-z]+\s*=/i);

    // Quick-start scenario card
    assert.ok(
      guideHtml.includes("<span>Chăm sóc cấp 2 → Thuốc 21605 (2 bước) hoặc 1-click Bơm xi măng.</span>"),
      "Quick-start card must reflect 2-step Pre-Op flow"
    );

    // #preop-block structure: (1 → 2), exactly 2 <li> steps, Tidak/Không Agatop/Stiprol callout
    const preopOpenIndex = guideHtml.indexOf('<article id="preop-block"');
    assert.ok(preopOpenIndex >= 0, "Missing #preop-block");
    const preopBalanced = extractBalancedElement(guideHtml, "article", preopOpenIndex);
    assert.ok(preopBalanced, "Unbalanced #preop-block");
    assert.match(preopBalanced.innerHtml, /\(1 → 2\)/);

    const olMatch = preopBalanced.innerHtml.match(/<ol class="guide-steps">([\s\S]*?)<\/ol>/);
    assert.ok(olMatch, "Missing <ol class=\"guide-steps\"> inside #preop-block");
    const liItems = [...olMatch[1].matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => stripTagsToText(m[1]));
    assert.strictEqual(liItems.length, 2, `Expected exactly 2 steps in #preop-block, got ${liItems.length}`);
    assert.match(liItems[0], /^1\.\s*Chăm sóc cấp 2:/);
    assert.match(liItems[1], /^2\.\s*Thuốc cbm cs:/);
    assert.match(stripTagsToText(preopBalanced.innerHtml), /Không Agatop\/Stiprol/);

    // Zero enema references in both guide.html and README.md
    assert.doesNotMatch(guideHtml, /thụt\s+tháo|thut\s+thao/i);
    assert.doesNotMatch(readme, /thụt\s+tháo|thut\s+thao/i);

    // README.md lines 31-32 and line 77 updates
    assert.ok(readme.includes("Chuỗi y lệnh 2 bước"), "README missing 2-step summary");
    assert.ok(readme.includes("1-click, tự loại `Agatop`/`Stiprol`"), "README missing Cement summary");
    assert.ok(
      readme.includes("hisReceptionCounter::"),
      "README missing legacy hisReceptionCounter:: pruning note"
    );
    assert.doesNotMatch(readme, /và reception counter/i);

    // Live initGuidePage() search parsed from real guide.html
    const guideDom = createRealGuideDomFromHtml(guideHtml);
    assert.ok(guideDom.searchables.length >= 15, "Expected full set of real guide.html searchable blocks");
    const controller = initGuidePage({
      doc: guideDom.doc,
      win: guideDom.win,
      IntersectionObserverImpl: null,
    });
    assert.ok(controller, "initGuidePage() must initialize cleanly");

    const preopCard = guideDom.byId.get("preop-block");
    assert.ok(preopCard, "Parsed DOM must contain #preop-block");

    for (const query of ["bom xi mang", "agatop", "stiprol", "21605"]) {
      const res = controller.applySearch(query);
      assert.ok(
        res.matchedIds.has("preop-block"),
        `Expected query "${query}" to match #preop-block`
      );
      assert.strictEqual(preopCard.hidden, false, `#preop-block should stay visible for "${query}"`);
    }

    const enemaRes = controller.applySearch("thut thao");
    assert.strictEqual(enemaRes.matchedCount, 0, 'Query "thut thao" must match 0 cards');
    assert.strictEqual(guideDom.searchEmpty.hidden, false, "Empty-state banner should show");
    assert.strictEqual(preopCard.hidden, true, "#preop-block should be hidden for 'thut thao'");

    controller.cleanup();
    assert.strictEqual(guideDom.totalLeakedListeners(), 0, "Expected zero leaked listeners after cleanup()");
  });
});
