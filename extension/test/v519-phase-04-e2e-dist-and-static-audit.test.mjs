import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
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
import { initGuidePage } from "../src/guide/guide.js";
import { validateDistBundle } from "../scripts/build.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(EXTENSION_ROOT, "..");
const SRC_DIR = path.join(EXTENSION_ROOT, "src");
const DIST_DIR = path.join(EXTENSION_ROOT, "dist");
const GUIDE_HTML_PATH = path.join(SRC_DIR, "guide", "guide.html");
const CHECKLIST_PATH = path.join(REPO_ROOT, "docs", "CHECKLIST-v519-user-guide-and-ux.md");

const ALL_11_FORM_CODES = [
  "P114",
  "P478",
  "P116",
  "P123",
  "P036",
  "P060",
  "P1324",
  "P025",
  "P054",
  "P205",
  "P088",
];

const POPUP_EL_IDS = [
  "origin-chip",
  "auth-error-banner",
  "auth-error-text",
  "auth-error-guide-btn",
  "guide-open-btn",
  "guide-onboarding-banner",
  "guide-onboarding-open-btn",
  "guide-onboarding-dismiss-btn",
  "main-view",
  "settings-toggle-btn",
  "settings-section",
  "settings-back-btn",
  "tab-discharge",
  "tab-consultation",
  "panel-discharge",
  "panel-consultation",
  "case-lung-btn",
  "case-co-btn",
  "mode-ravien-btn",
  "mode-chuyentuyen-btn",
  "autofill-btn",
  "autofill-status",
  "patient-address-value",
  "copy-address-btn",
  "cover-sheet-badge",
  "cover-sheet-p478-badge",
  "cover-sheet-mucb-badge",
  "cover-sheet-signer",
  "cover-sheet-sign-btn",
  "cover-sheet-status",
  "referral-section",
  "referral-title",
  "referral-badge",
  "referral-p036-badge",
  "referral-p060-badge",
  "referral-p1324-badge",
  "referral-p025-badge",
  "referral-p054-badge",
  "referral-info",
  "discharge-sign-btn",
  "referral-sign-btn",
  "referral-status",
  "form-legend",
  "form-legend-list",
  "form-legend-guide-btn",
  "muc-a-badge",
  "muc-a-check-btn",
  "muc-a-subbadge",
  "muc-a-info",
  "muc-a-open-btn",
  "preop-stage-badge",
  "preop-care-date-select",
  "preop-case-lung-btn",
  "preop-case-co-btn",
  "preop-care-btn",
  "preop-enema-btn",
  "preop-medicine-btn",
  "preop-cement-btn",
  "preop-meal-date-select",
  "preop-meal-btn",
  "preop-status",
  "consult-autofill-btn",
  "consult-autofill-status",
  "consult-extract-badge",
  "consult-extract-check-btn",
  "consult-extract-info",
  "consult-extract-sign-btn",
  "consult-extract-status",
  "setting-case-lung",
  "setting-case-co",
  "setting-mode-ravien",
  "setting-mode-chuyentuyen",
  "reload-staff-btn",
  "staff-status",
  "copy-dept-head-btn",
  "clear-secretary-btn",
  "settings-save-btn",
  "settings-reset-btn",
  "settings-save-status",
];

function collectFilesRecursive(dir, baseDir = dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(fullPath, baseDir));
    } else if (entry.isFile()) {
      results.push({
        fullPath,
        relPath: path.relative(baseDir, fullPath).split(path.sep).join("/"),
      });
    }
  }
  return results;
}

function stripCommentsAndStrings(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g, " ");
}

function stripCommentsOnly(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function extractStaticImports(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  const imports = [];
  const staticImportRe = /(?:^|\n)\s*(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["'](\.[^"']+)["']/g;
  let match;
  while ((match = staticImportRe.exec(source)) !== null) {
    imports.push(path.resolve(path.dirname(filePath), match[1]));
  }
  return { source, imports };
}

const flushMicrotasks = async (cycles = 12) => {
  for (let i = 0; i < cycles; i += 1) {
    await Promise.resolve();
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 0));
};

function createStubElement(tagName, id = "") {
  const listeners = new Map();
  const attributes = new Map();
  const classSet = new Set();
  const children = [];
  let text = "";
  let value = "";
  let hidden = false;
  let disabled = false;
  let selected = false;
  let open = false;

  const el = {
    tagName: String(tagName).toUpperCase(),
    nodeType: 1,
    style: {},
    dataset: {},
    title: "",
    id,
    parentElement: null,
    parentNode: null,
    scrollIntoViewCalls: [],
    classList: {
      add(...names) {
        for (const n of names) classSet.add(n);
      },
      remove(...names) {
        for (const n of names) classSet.delete(n);
      },
      contains(name) {
        return classSet.has(name);
      },
    },
    get className() {
      return Array.from(classSet).join(" ");
    },
    set className(v) {
      classSet.clear();
      for (const token of String(v ?? "").split(/\s+/).filter(Boolean)) {
        classSet.add(token);
      }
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
        for (const sub of child.children) {
          sub.parentElement = el;
          sub.parentNode = el;
          children.push(sub);
        }
        return child;
      }
      child.parentElement = el;
      child.parentNode = el;
      children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      return child;
    },
    setAttribute(name, val) {
      const str = String(val);
      attributes.set(name, str);
      if (name === "id") el.id = str;
      if (name === "hidden") el.hidden = true;
      if (name === "open") el.open = true;
      if (name === "data-guide-section") el.dataset.guideSection = str;
      if (name === "data-search-keywords") el.dataset.searchKeywords = str;
      if (name === "data-section-id") el.dataset.sectionId = str;
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    removeAttribute(name) {
      attributes.delete(name);
      if (name === "hidden") el.hidden = false;
      if (name === "open") el.open = false;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const evt = typeof event === "string" ? { type: event } : event;
      evt.target ??= el;
      evt.preventDefault ??= () => {};
      evt.stopPropagation ??= () => {};
      for (const fn of listeners.get(evt.type) ?? []) fn(evt);
    },
    click() {
      el.dispatchEvent({ type: "click" });
    },
    scrollIntoView(opts) {
      el.scrollIntoViewCalls.push(opts);
    },
    focus() {},
    blur() {},
  };
  return el;
}

function createPopupHarness({ initialStorage = {}, hasToken = true } = {}) {
  const store = new Map(Object.entries(initialStorage));
  const storageListeners = new Set();
  const createdTabs = [];
  const elements = new Map();
  const winListeners = new Map();

  for (const id of POPUP_EL_IDS) {
    const tag = id.endsWith("-select")
      ? "select"
      : id === "form-legend"
        ? "details"
        : id.endsWith("-btn") ||
            id.startsWith("tab-") ||
            id.startsWith("setting-case-") ||
            id.startsWith("setting-mode-")
          ? "button"
          : "div";
    elements.set(id, createStubElement(tag, id));
  }
  elements.get("panel-consultation").hidden = true;
  elements.get("settings-section").hidden = true;
  elements.get("auth-error-banner").hidden = true;
  elements.get("guide-onboarding-banner").hidden = true;

  const tabListEl = createStubElement("div", "tablist");

  const doc = {
    getElementById(id) {
      return elements.get(id) ?? null;
    },
    querySelector(selector) {
      if (selector === '[role="tablist"]') return tabListEl;
      return null;
    },
    createElement(tag) {
      return createStubElement(tag);
    },
    createDocumentFragment() {
      const children = [];
      return {
        isFragment: true,
        children,
        appendChild(child) {
          children.push(child);
          return child;
        },
      };
    },
  };

  const win = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const evt = typeof event === "string" ? { type: event } : event;
      for (const fn of winListeners.get(evt.type) ?? []) fn(evt);
    },
  };

  const storageOnChanged = {
    addListener(fn) {
      storageListeners.add(fn);
    },
    removeListener(fn) {
      storageListeners.delete(fn);
    },
  };

  const storage = {
    async get(keys) {
      if (keys == null) return Object.fromEntries(store.entries());
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (store.has(k)) out[k] = store.get(k);
      }
      return out;
    },
    async set(patch) {
      const changes = {};
      for (const [k, v] of Object.entries(patch ?? {})) {
        const oldValue = store.has(k) ? store.get(k) : undefined;
        store.set(k, v);
        changes[k] = { oldValue, newValue: v };
      }
      if (Object.keys(changes).length > 0) {
        for (const fn of storageListeners) fn(changes, "local");
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) store.delete(k);
    },
  };

  const runtime = {
    id: "ext-v519-test",
    getURL(relPath) {
      return `chrome-extension://ext-v519-test/${String(relPath).replace(/^\/+/, "")}`;
    },
    onMessage: { addListener() {}, removeListener() {} },
    async sendMessage(msg) {
      if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
        return hasToken
          ? { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false, displayLabel: "BS Test" } }
          : { ok: true, hasToken: false, webOrigin: HIS_WEB_ORIGIN, error: "Chưa có phiên HIS" };
      }
      return { ok: true, data: {} };
    },
  };

  const tabs = {
    async query() {
      return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh` }];
    },
    async create(opts) {
      createdTabs.push(opts);
      return { id: 99, url: opts.url };
    },
  };

  return { store, createdTabs, elements, doc, win, storage, storageOnChanged, runtime, tabs };
}

function createGuideDomFromHtml(initialHash = "") {
  const html = fs.readFileSync(GUIDE_HTML_PATH, "utf8");
  const byId = new Map();
  const sections = [];
  const searchables = [];
  const tocLinks = [];
  const detailsEls = [];

  const registerEl = (el) => {
    if (el.id) byId.set(el.id, el);
    return el;
  };

  const mainEl = registerEl(createStubElement("main", "guide-main"));
  const searchInput = registerEl(createStubElement("input", "guide-search-input"));
  const searchClearBtn = registerEl(createStubElement("button", "guide-search-clear-btn"));
  searchClearBtn.hidden = true;
  const searchStatus = registerEl(createStubElement("div", "guide-search-status"));
  const searchEmpty = registerEl(createStubElement("div", "guide-search-empty"));
  searchEmpty.hidden = true;
  const searchResetBtn = registerEl(createStubElement("button", "guide-search-reset-btn"));
  const printBtn = registerEl(createStubElement("button", "guide-print-btn"));
  const mobileToc = registerEl(createStubElement("select", "guide-mobile-toc"));

  const sectionRe = /<section[^>]*id="([^"]+)"[^>]*data-guide-section="([^"]+)"/g;
  let m;
  while ((m = sectionRe.exec(html)) !== null) {
    const sec = registerEl(createStubElement("section", m[1]));
    sec.setAttribute("data-guide-section", m[2]);
    sections.push(sec);
    mainEl.appendChild(sec);
  }

  const tocRe = /<a[^>]*class="[^"]*guide-toc-link[^"]*"[^>]*data-section-id="([^"]+)"/g;
  while ((m = tocRe.exec(html)) !== null) {
    const link = createStubElement("a");
    link.className = "guide-toc-link";
    link.setAttribute("data-section-id", m[1]);
    tocLinks.push(link);
  }

  const detailsRe = /<details([^>]*)>([\s\S]*?)<\/details>/g;
  while ((m = detailsRe.exec(html)) !== null) {
    const attrs = m[1];
    const body = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const idMatch = attrs.match(/\bid="([^"]+)"/);
    const kwMatch = attrs.match(/\bdata-search-keywords="([^"]*)"/);
    const isOpen = /\bopen\b/.test(attrs);
    const det = registerEl(createStubElement("details", idMatch ? idMatch[1] : ""));
    det.open = isOpen;
    det.textContent = body;
    if (kwMatch) det.setAttribute("data-search-keywords", kwMatch[1]);
    const troubleshootSection = byId.get("troubleshoot");
    if (troubleshootSection) troubleshootSection.appendChild(det);
    detailsEls.push(det);
    if (attrs.includes("data-guide-searchable")) {
      searchables.push(det);
    }
  }

  // Add representative searchable blocks for "bom xi mang" and "p036"
  const cementBlock = registerEl(createStubElement("div", "guide-cement-replay"));
  cementBlock.setAttribute("data-search-keywords", "cbm bom xi mang p088 chuan bi mo");
  cementBlock.textContent = "CBM Bơm xi măng thân đốt sống";
  byId.get("tab-consultation")?.appendChild(cementBlock);
  searchables.push(cementBlock);

  const p036Block = registerEl(createStubElement("div", "guide-p036-replay"));
  p036Block.setAttribute("data-search-keywords", "p036 giay ra vien thu truong cho c1");
  p036Block.textContent = "P036 Giấy ra viện";
  byId.get("form-codes")?.appendChild(p036Block);
  searchables.push(p036Block);

  const winListeners = new Map();
  const docListeners = new Map();

  const doc = {
    activeElement: null,
    getElementById(id) {
      return byId.get(id) ?? null;
    },
    querySelectorAll(selector) {
      if (selector === "[data-guide-section]") return sections;
      if (selector === "[data-guide-searchable]") return searchables;
      if (selector === ".guide-toc-link") return tocLinks;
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
  };

  const win = {
    location: { hash: initialHash },
    setTimeout(fn) {
      return fn ? 1 : 0;
    },
    clearTimeout() {},
    matchMedia() {
      return { matches: true };
    },
    print() {},
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const evt = typeof event === "string" ? { type: event } : event;
      for (const fn of winListeners.get(evt.type) ?? []) fn(evt);
    },
  };

  return {
    doc,
    win,
    byId,
    detailsEls,
    tocLinks,
    searchInput,
    searchStatus,
    searchEmpty,
    cementBlock,
    p036Block,
  };
}

describe("v5.19 Phase 04: End-to-End Flow, Dist Bundle Integrity & Static Security/Purity Audit", () => {
  it("1. replays end-to-end onboarding -> deep-link -> search -> print/restore lifecycle", async () => {
    // 1a. Fresh install popup shows onboarding banner; clicking Xem opens #quickstart and persists flag
    const freshPopup = createPopupHarness({
      initialStorage: { [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS } },
      hasToken: true,
    });
    await initPopupApp({
      doc: freshPopup.doc,
      win: freshPopup.win,
      runtime: freshPopup.runtime,
      tabs: freshPopup.tabs,
      storage: freshPopup.storage,
      storageOnChanged: freshPopup.storageOnChanged,
      searchDebounceMs: 0,
    });
    await flushMicrotasks();

    assert.equal(freshPopup.elements.get("guide-onboarding-banner").hidden, false);
    freshPopup.elements.get("guide-onboarding-open-btn").click();
    await flushMicrotasks();

    assert.equal(freshPopup.createdTabs.length, 1);
    assert.equal(
      freshPopup.createdTabs[0].url,
      `chrome-extension://ext-v519-test/${GUIDE_PAGE_PATH}#quickstart`
    );
    assert.equal(freshPopup.store.get(STORAGE_KEYS.GUIDE_HINT_DISMISSED), true);
    assert.equal(freshPopup.elements.get("guide-onboarding-banner").hidden, true);
    freshPopup.win.dispatchEvent({ type: "pagehide" });

    // 1b. Reopening popup keeps onboarding banner hidden
    const reopenedPopup = createPopupHarness({
      initialStorage: {
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
        [STORAGE_KEYS.GUIDE_HINT_DISMISSED]: true,
      },
      hasToken: false,
    });
    await initPopupApp({
      doc: reopenedPopup.doc,
      win: reopenedPopup.win,
      runtime: reopenedPopup.runtime,
      tabs: reopenedPopup.tabs,
      storage: reopenedPopup.storage,
      storageOnChanged: reopenedPopup.storageOnChanged,
      searchDebounceMs: 0,
    });
    await flushMicrotasks();

    assert.equal(reopenedPopup.elements.get("guide-onboarding-banner").hidden, true);
    assert.equal(reopenedPopup.elements.get("auth-error-banner").hidden, false);

    // 1c. Auth error banner deep-link opens #troubleshoot-session
    reopenedPopup.elements.get("auth-error-guide-btn").click();
    await flushMicrotasks();
    assert.equal(reopenedPopup.createdTabs.length, 1);
    const deepLinkUrl = reopenedPopup.createdTabs[0].url;
    assert.equal(
      deepLinkUrl,
      `chrome-extension://ext-v519-test/${GUIDE_PAGE_PATH}#troubleshoot-session`
    );
    const deepLinkHash = new URL(deepLinkUrl).hash;
    assert.equal(deepLinkHash, "#troubleshoot-session");
    reopenedPopup.win.dispatchEvent({ type: "pagehide" });

    // 1d. initGuidePage() auto-opens #troubleshoot-session <details> and highlights TOC
    const guideEnv = createGuideDomFromHtml(deepLinkHash);
    const guideApi = initGuidePage({
      doc: guideEnv.doc,
      win: guideEnv.win,
      IntersectionObserverImpl: null,
    });
    assert.ok(guideApi, "initGuidePage must initialize cleanly");

    const sessionDetails = guideEnv.byId.get("troubleshoot-session");
    assert.ok(sessionDetails, "guide.html must contain #troubleshoot-session");
    assert.equal(sessionDetails.open, true, "#troubleshoot-session must auto-open from deep-link");
    const troubleshootToc = guideEnv.tocLinks.find(
      (link) => link.getAttribute("data-section-id") === "troubleshoot"
    );
    assert.equal(troubleshootToc?.getAttribute("aria-current"), "location");

    // 1e. Vietnamese diacritic-insensitive search for "bom xi mang" and "p036"
    const cementRes = guideApi.applySearch("bom xi mang");
    assert.equal(cementRes.active, true);
    assert.equal(guideEnv.cementBlock.hidden, false);
    assert.equal(guideEnv.p036Block.hidden, true);
    assert.equal(guideEnv.byId.get("tab-consultation").hidden, false);
    assert.equal(guideEnv.byId.get("form-codes").hidden, true);

    const p036Res = guideApi.applySearch("p036");
    assert.equal(p036Res.active, true);
    assert.equal(guideEnv.p036Block.hidden, false);
    assert.equal(guideEnv.cementBlock.hidden, true);
    assert.equal(guideEnv.byId.get("form-codes").hidden, false);

    guideApi.clearSearch();
    assert.equal(guideEnv.cementBlock.hidden, false);
    assert.equal(guideEnv.p036Block.hidden, false);
    assert.equal(guideEnv.searchEmpty.hidden, true);

    // 1f. beforeprint/afterprint expands all <details> and restores previously closed ones
    assert.ok(guideEnv.detailsEls.length >= 8, "Expected >= 8 FAQ <details> elements");
    const closedBeforePrint = guideEnv.detailsEls.filter((el) => !el.open);
    assert.ok(closedBeforePrint.length >= 1, "Expected at least one closed <details> before print");

    guideEnv.win.dispatchEvent({ type: "beforeprint" });
    assert.ok(
      guideEnv.detailsEls.every((el) => el.open === true),
      "All <details> must expand on beforeprint"
    );

    guideEnv.win.dispatchEvent({ type: "afterprint" });
    for (const det of closedBeforePrint) {
      assert.equal(det.open, false, `Closed <details> (${det.id}) must restore on afterprint`);
    }
    assert.equal(sessionDetails.open, true, "Already-open #troubleshoot-session must stay open after print");

    guideApi.cleanup();
  });

  it("2. verifies extension/dist/ bundle integrity, manifest invariants, guide assets, and zero dark-mode CSS", () => {
    const validation = validateDistBundle(DIST_DIR);
    assert.ok(validation.manifestTargetsChecked >= 9);
    assert.ok(validation.totalFilesScanned >= 22);

    const srcManifestRaw = fs.readFileSync(path.join(EXTENSION_ROOT, "manifest.json"), "utf8");
    const distManifestRaw = fs.readFileSync(path.join(DIST_DIR, "manifest.json"), "utf8");
    assert.equal(distManifestRaw, srcManifestRaw, "dist/manifest.json must be byte-equivalent to extension/manifest.json");

    const manifest = JSON.parse(distManifestRaw);
    assert.deepEqual(manifest.permissions, [
      "activeTab",
      "storage",
      "webRequest",
      "clipboardWrite",
    ]);
    assert.deepEqual(manifest.host_permissions, [
      "http://10.212.1.100:2320/*",
      "http://10.212.1.100:2301/*",
      "https://his.vduh.org/*",
      "https://api-his.vduh.org/*",
    ]);
    const warResources = (manifest.web_accessible_resources ?? []).flatMap(
      (entry) => entry.resources ?? []
    );
    assert.equal(
      warResources.some((entry) => entry.includes("guide")),
      false,
      "web_accessible_resources must NOT expose src/guide/*"
    );

    const distGuideHtml = fs.readFileSync(path.join(DIST_DIR, "src/guide/guide.html"), "utf8");
    const distGuideCss = fs.readFileSync(path.join(DIST_DIR, "src/guide/guide.css"), "utf8");
    const distGuideJs = fs.readFileSync(path.join(DIST_DIR, "src/guide/guide.js"), "utf8");

    assert.ok(distGuideHtml.length > 0 && distGuideCss.length > 0 && distGuideJs.length > 0);
    for (const formCode of ALL_11_FORM_CODES) {
      assert.ok(distGuideHtml.includes(formCode), `dist/src/guide/guide.html missing form code ${formCode}`);
    }
    for (const sectionId of Object.values(GUIDE_SECTION_IDS)) {
      assert.ok(
        distGuideHtml.includes(`id="${sectionId}"`),
        `dist/src/guide/guide.html missing section id="${sectionId}"`
      );
    }
    assert.ok(distGuideJs.includes("beforeprint"), "dist/src/guide/guide.js missing beforeprint handler");
    assert.ok(distGuideJs.includes("afterprint"), "dist/src/guide/guide.js missing afterprint handler");
    assert.ok(distGuideJs.includes("aria-current"), "dist/src/guide/guide.js missing scroll-spy aria-current");
    assert.ok(distGuideCss.includes("@media print"), "dist/src/guide/guide.css missing @media print rules");

    const distCssFiles = collectFilesRecursive(DIST_DIR).filter((f) => f.relPath.endsWith(".css"));
    assert.ok(distCssFiles.length >= 2, "Expected popup.css and guide.css in dist/");
    for (const cssFile of distCssFiles) {
      const css = fs.readFileSync(cssFile.fullPath, "utf8");
      assert.equal(
        /prefers-color-scheme\s*:\s*dark/i.test(css),
        false,
        `Forbidden dark-mode media query in dist/${cssFile.relPath}`
      );
    }
  });

  it("3. audits popup.js budget, security sinks, module purity, checklist coverage, and zero PII/JWT leaks", () => {
    // 3a. popup.js static closure <= 6 ES modules and < 500 KB raw source
    const popupEntry = path.join(SRC_DIR, "popup/popup.js");
    const visited = new Map();
    const walk = (filePath) => {
      if (visited.has(filePath)) return;
      const { source, imports } = extractStaticImports(filePath);
      visited.set(filePath, Buffer.byteLength(source, "utf8"));
      for (const dep of imports) walk(dep);
    };
    walk(popupEntry);
    const totalBytes = Array.from(visited.values()).reduce((sum, n) => sum + n, 0);
    assert.ok(visited.size <= 6, `popup.js static closure must be <= 6 modules, got ${visited.size}`);
    assert.ok(totalBytes < 500 * 1024, `popup.js static closure must be < 500 KB, got ${(totalBytes / 1024).toFixed(2)} KB`);

    const popupCode = stripCommentsOnly(fs.readFileSync(popupEntry, "utf8"));
    assert.equal(/\bclassList\b/.test(popupCode), false, "popup.js must not use classList");

    // 3b. Zero innerHTML across all extension/src/**/*.js outside discharge-autofill-engine.js
    const allSrcJsFiles = collectFilesRecursive(SRC_DIR).filter((f) => f.relPath.endsWith(".js"));
    for (const file of allSrcJsFiles) {
      if (file.relPath === "content/discharge-autofill-engine.js") continue;
      const code = stripCommentsAndStrings(fs.readFileSync(file.fullPath, "utf8"));
      assert.equal(/\binnerHTML\b/.test(code), false, `Forbidden innerHTML in src/${file.relPath}`);
    }

    // 3c. Pure src/shared/* (except discharge-settings.js for chrome.*) and src/guide/guide-search.js
    const pureFiles = [
      ...collectFilesRecursive(path.join(SRC_DIR, "shared"))
        .filter((f) => f.relPath.endsWith(".js"))
        .map((f) => ({ fullPath: f.fullPath, label: `src/shared/${f.relPath}`, allowChrome: f.relPath === "discharge-settings.js" })),
      {
        fullPath: path.join(SRC_DIR, "guide/guide-search.js"),
        label: "src/guide/guide-search.js",
        allowChrome: false,
      },
    ];
    for (const target of pureFiles) {
      const code = stripCommentsAndStrings(fs.readFileSync(target.fullPath, "utf8"));
      assert.equal(/\b(window|document)\b/.test(code), false, `DOM global leaked in ${target.label}`);
      if (!target.allowChrome) {
        assert.equal(/\bchrome\s*\./.test(code), false, `chrome.* leaked in ${target.label}`);
      }
      assert.equal(/\.toISOString\s*\(/.test(code), false, `.toISOString() leaked in ${target.label}`);
    }

    // 3d. Strict ui-helpers.js import boundary (./constants.js and ./url-parser.js only)
    const uiHelpersPath = path.join(SRC_DIR, "shared/ui-helpers.js");
    const { imports: uiImports } = extractStaticImports(uiHelpersPath);
    const allowedUiDeps = new Set([
      path.join(SRC_DIR, "shared/constants.js"),
      path.join(SRC_DIR, "shared/url-parser.js"),
    ]);
    for (const dep of uiImports) {
      assert.ok(allowedUiDeps.has(dep), `ui-helpers.js imported disallowed dependency: ${dep}`);
    }

    // 3e. Checklist covers both HIS origins and Print/PDF QA
    const checklist = fs.readFileSync(CHECKLIST_PATH, "utf8");
    assert.ok(checklist.includes("http://10.212.1.100:2320"), "Checklist missing LAN origin");
    assert.ok(checklist.includes("https://his.vduh.org"), "Checklist missing his.vduh.org origin");
    assert.ok(checklist.includes("A4") && /PDF/i.test(checklist), "Checklist missing A4 Print/PDF QA");
    assert.ok(checklist.includes("#troubleshoot-session"), "Checklist missing #troubleshoot-session deep-link QA");

    // 3f. Zero real JWT / PII patterns across v5.19 files
    const v519Files = [
      path.join(SRC_DIR, "guide/guide.html"),
      path.join(SRC_DIR, "guide/guide.css"),
      path.join(SRC_DIR, "guide/guide.js"),
      path.join(SRC_DIR, "guide/guide-search.js"),
      CHECKLIST_PATH,
    ];
    const jwtRe = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/;
    const cccdRe = /\b\d{12}\b/;
    for (const filePath of v519Files) {
      const content = fs.readFileSync(filePath, "utf8");
      const rel = path.relative(REPO_ROOT, filePath).split(path.sep).join("/");
      assert.equal(jwtRe.test(content), false, `Potential real JWT detected in ${rel}`);
      assert.equal(cccdRe.test(content), false, `Potential 12-digit CCCD/BHXH detected in ${rel}`);
    }
  });
});
