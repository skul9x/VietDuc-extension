import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { initGuidePage } from "../src/guide/guide.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GUIDE_DIR = path.resolve(__dirname, "../src/guide");
const GUIDE_HTML_PATH = path.join(GUIDE_DIR, "guide.html");
const GUIDE_CSS_PATH = path.join(GUIDE_DIR, "guide.css");
const GUIDE_JS_PATH = path.join(GUIDE_DIR, "guide.js");

function stripComments(sourceCode) {
  return sourceCode.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function createClassList() {
  const classes = new Set();
  return {
    add(name) {
      classes.add(name);
    },
    remove(name) {
      classes.delete(name);
    },
    contains(name) {
      return classes.has(name);
    },
    toArray() {
      return Array.from(classes);
    },
  };
}

function createElement({
  tagName = "DIV",
  id = "",
  textContent = "",
  attrs = {},
  parentElement = null,
  open = false,
  hidden = false,
  value = "",
  classNames = [],
} = {}) {
  const listeners = new Map();
  const attrMap = new Map(Object.entries(attrs));
  const classList = createClassList();
  for (const name of classNames) {
    classList.add(name);
  }

  let scrolled = null;
  let focused = false;
  let blurred = false;

  const el = {
    tagName: tagName.toUpperCase(),
    id,
    textContent,
    parentElement,
    parentNode: parentElement,
    open,
    hidden,
    value,
    classList,
    dataset: {},
    isContentEditable: false,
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
      if (!listeners.has(type)) {
        listeners.set(type, new Set());
      }
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(type, event = {}) {
      for (const fn of Array.from(listeners.get(type) || [])) {
        fn(event);
      }
    },
    listenerCount(type) {
      return listeners.get(type)?.size || 0;
    },
    focus() {
      focused = true;
      el.__ownerDoc && (el.__ownerDoc.activeElement = el);
    },
    blur() {
      blurred = true;
      if (el.__ownerDoc && el.__ownerDoc.activeElement === el) {
        el.__ownerDoc.activeElement = null;
      }
    },
    scrollIntoView(opts) {
      scrolled = opts;
    },
    get _scrolled() {
      return scrolled;
    },
    get _focused() {
      return focused;
    },
    get _blurred() {
      return blurred;
    },
    resetSpy() {
      scrolled = null;
      focused = false;
      blurred = false;
    },
  };

  return el;
}

function createGuideDomStub() {
  const docListeners = new Map();
  const winListeners = new Map();
  const byId = new Map();
  const timers = new Map();
  let nextTimerId = 1;
  let printCount = 0;

  const doc = {
    activeElement: null,
    getElementById(id) {
      return byId.get(id) || null;
    },
    querySelectorAll(selector) {
      if (selector === "[data-guide-section]") {
        return sections;
      }
      if (selector === "[data-guide-searchable]") {
        return searchables;
      }
      if (selector === ".guide-toc-link") {
        return tocLinks;
      }
      if (selector === "details") {
        return details;
      }
      return [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) {
        docListeners.set(type, new Set());
      }
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchEvent(type, event = {}) {
      for (const fn of Array.from(docListeners.get(type) || [])) {
        fn(event);
      }
    },
    listenerCount(type) {
      return docListeners.get(type)?.size || 0;
    },
  };

  const win = {
    location: { hash: "" },
    matchMedia() {
      return { matches: false };
    },
    print() {
      printCount += 1;
    },
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) {
        winListeners.set(type, new Set());
      }
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(type, event = {}) {
      for (const fn of Array.from(winListeners.get(type) || [])) {
        fn(event);
      }
    },
    listenerCount(type) {
      return winListeners.get(type)?.size || 0;
    },
  };

  const register = (el) => {
    el.__ownerDoc = doc;
    if (el.id) {
      byId.set(el.id, el);
    }
    return el;
  };

  // Core chrome elements
  const mainEl = register(createElement({ tagName: "MAIN", id: "guide-main" }));
  const searchInput = register(createElement({ tagName: "INPUT", id: "guide-search-input" }));
  const searchClearBtn = register(
    createElement({ tagName: "BUTTON", id: "guide-search-clear-btn", hidden: true })
  );
  const searchStatus = register(createElement({ tagName: "DIV", id: "guide-search-status" }));
  const searchEmpty = register(
    createElement({ tagName: "DIV", id: "guide-search-empty", hidden: true })
  );
  const searchResetBtn = register(createElement({ tagName: "BUTTON", id: "guide-search-reset-btn" }));
  const printBtn = register(createElement({ tagName: "BUTTON", id: "guide-print-btn" }));
  const mobileToc = register(
    createElement({ tagName: "SELECT", id: "guide-mobile-toc", value: "quickstart" })
  );

  // Sections
  const secDischarge = register(
    createElement({
      tagName: "SECTION",
      id: "tab-discharge",
      attrs: { "data-guide-section": "tab-discharge" },
    })
  );
  const secConsultation = register(
    createElement({
      tagName: "SECTION",
      id: "tab-consultation",
      attrs: { "data-guide-section": "tab-consultation" },
    })
  );
  const secTroubleshoot = register(
    createElement({
      tagName: "SECTION",
      id: "troubleshoot",
      attrs: { "data-guide-section": "troubleshoot" },
    })
  );
  const sections = [secDischarge, secConsultation, secTroubleshoot];

  // Searchable cards & details
  const cardFourForm = register(
    createElement({
      tagName: "ARTICLE",
      id: "four-form-comparison",
      parentElement: secDischarge,
      textContent: "So sánh 4 tờ Ra viện P036 P060 P1324 P025 và Chuyển tuyến P054",
      attrs: { "data-guide-searchable": "", "data-search-keywords": "p036 p060 p054" },
    })
  );
  const cardPreop = register(
    createElement({
      tagName: "ARTICLE",
      id: "preop-block",
      parentElement: secConsultation,
      textContent: "Chuẩn bị mổ CBM Bơm xi măng không thụt tháo Agatop Stiprol P088",
      attrs: { "data-guide-searchable": "", "data-search-keywords": "bom xi mang agatop stiprol" },
    })
  );
  const faqSession = register(
    createElement({
      tagName: "DETAILS",
      id: "troubleshoot-session",
      parentElement: secTroubleshoot,
      open: false,
      textContent: "Mất phiên lỗi 401 chưa bắt được token F5 tải lại trang HIS",
      attrs: { "data-guide-searchable": "", "data-search-keywords": "mat phien 401 f5 token" },
    })
  );
  const faqPreOpened = register(
    createElement({
      tagName: "DETAILS",
      id: "troubleshoot-sync",
      parentElement: secTroubleshoot,
      open: true,
      textContent: "Đồng bộ chéo LAN và his.vduh.org lưu bền 14 ngày",
      attrs: { "data-guide-searchable": "", "data-search-keywords": "dong bo lan vduh" },
    })
  );

  const searchables = [cardFourForm, cardPreop, faqSession, faqPreOpened];
  const details = [faqSession, faqPreOpened];

  // TOC links
  const tocDischarge = createElement({
    tagName: "A",
    attrs: { "data-section-id": "tab-discharge" },
    classNames: ["guide-toc-link"],
  });
  const tocConsultation = createElement({
    tagName: "A",
    attrs: { "data-section-id": "tab-consultation" },
    classNames: ["guide-toc-link"],
  });
  const tocTroubleshoot = createElement({
    tagName: "A",
    attrs: { "data-section-id": "troubleshoot" },
    classNames: ["guide-toc-link"],
  });
  const tocLinks = [tocDischarge, tocConsultation, tocTroubleshoot];

  // Fake IntersectionObserver
  let observerInstance = null;
  class FakeIntersectionObserver {
    constructor(callback, observerOptions) {
      this.callback = callback;
      this.options = observerOptions;
      this.observed = [];
      this.disconnected = false;
      observerInstance = this;
    }
    observe(target) {
      this.observed.push(target);
    }
    disconnect() {
      this.disconnected = true;
    }
  }

  return {
    doc,
    win,
    mainEl,
    searchInput,
    searchClearBtn,
    searchStatus,
    searchEmpty,
    searchResetBtn,
    printBtn,
    mobileToc,
    secDischarge,
    secConsultation,
    secTroubleshoot,
    cardFourForm,
    cardPreop,
    faqSession,
    faqPreOpened,
    tocDischarge,
    tocConsultation,
    tocTroubleshoot,
    timers,
    FakeIntersectionObserver,
    getObserver: () => observerInstance,
    getPrintCount: () => printCount,
  };
}

describe("v5.19 Phase 02: Standalone Guide Page UI & Interactions", () => {
  it("1. guide.html satisfies all 7 sections, 11 form codes, mockups, 8 FAQs, origins, and strict MV3 CSP", () => {
    const html = fs.readFileSync(GUIDE_HTML_PATH, "utf8");

    // External assets only; strict CSP
    assert.match(html, /<link\s+rel="stylesheet"\s+href="guide\.css"\s*\/?>/);
    assert.match(html, /<script\s+type="module"\s+src="guide\.js"><\/script>/);
    const scriptTags = html.match(/<script\b[^>]*>/gi) || [];
    assert.strictEqual(scriptTags.length, 1, "guide.html must load only guide.js");
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "guide.html must not contain inline event handlers");

    // Semantic landmarks
    assert.match(html, /<header\s+class="guide-topbar">/);
    assert.match(html, /<aside\s+class="guide-sidebar">/);
    assert.match(html, /<nav[^>]*aria-label="Mục lục hướng dẫn"/);
    assert.match(html, /<select\s+id="guide-mobile-toc"/);
    assert.match(html, /<main\s+id="guide-main"/);

    // Topbar controls & empty search state
    for (const id of [
      "guide-search-input",
      "guide-search-clear-btn",
      "guide-search-status",
      "guide-print-btn",
      "guide-search-empty",
      "guide-search-reset-btn",
    ]) {
      assert.match(html, new RegExp(`id="${id}"`), `Missing #${id}`);
    }

    // All 7 required sections + #troubleshoot-session
    for (const id of [
      "quickstart",
      "overview",
      "tab-discharge",
      "tab-consultation",
      "settings",
      "form-codes",
      "troubleshoot",
      "troubleshoot-session",
    ]) {
      assert.match(html, new RegExp(`id="${id}"`), `Missing section/anchor #${id}`);
    }

    // All 11 form codes
    for (const code of [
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
    ]) {
      assert.match(html, new RegExp(`\\b${code}\\b`), `Missing form code ${code}`);
    }

    // Both mirror origins & key clinical terms
    assert.match(html, /http:\/\/10\.212\.1\.100:2320/);
    assert.match(html, /https:\/\/his\.vduh\.org/);
    for (const term of [
      "Copy prompt",
      "63 tỉnh",
      "CBM Bơm xi măng",
      "Agatop",
      "Stiprol",
      "KCV",
      "PTCS",
    ]) {
      assert.ok(html.includes(term), `Missing clinical term: ${term}`);
    }
    assert.match(html, /không\s+(?:bao\s+giờ\s+)?tự\s+bấm\s+Lưu/i);

    // 8 FAQ <details class="faq-item">
    const faqMatches = html.match(/<details\b[^>]*class="faq-item"/g) || [];
    assert.strictEqual(faqMatches.length, 8, "Expected exactly 8 FAQ <details> items");

    // Zero real JWT or suspicious PII patterns
    assert.doesNotMatch(html, /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/);
    assert.doesNotMatch(html, /\b0\d{11}\b/, "Must not contain 12-digit CCCD-like numbers");

    // Heading hierarchy check (single h1, no skipped levels)
    const headings = Array.from(html.matchAll(/<h([1-6])\b/g), (m) => Number(m[1]));
    assert.strictEqual(headings.filter((lvl) => lvl === 1).length, 1, "Expected single <h1>");
    for (let i = 1; i < headings.length; i += 1) {
      assert.ok(
        headings[i] <= headings[i - 1] + 1,
        `Skipped heading level: h${headings[i - 1]} -> h${headings[i]}`
      );
    }
  });

  it("2. guide.css is Light-Mode-only with print A4/a11y rules and guide.js has zero innerHTML/eval", () => {
    const css = fs.readFileSync(GUIDE_CSS_PATH, "utf8");
    const js = stripComments(fs.readFileSync(GUIDE_JS_PATH, "utf8"));

    assert.doesNotMatch(css, /prefers-color-scheme\s*:\s*dark/i);
    for (const token of [
      "@media print",
      "@page",
      "break-inside",
      "break-after",
      "scroll-margin-top",
      "prefers-reduced-motion",
      ":focus-visible",
      "[hidden]",
      '[aria-current="location"]',
    ]) {
      assert.ok(css.includes(token), `guide.css missing ${token}`);
    }

    for (const forbidden of [/\binnerHTML\b/, /\bouterHTML\b/, /\beval\s*\(/, /new\s+Function\s*\(/]) {
      assert.doesNotMatch(js, forbidden, `guide.js must not contain ${forbidden}`);
    }
    assert.match(js, /from\s+["']\.\/guide-search\.js["']/);
  });

  it("3. search, Vietnamese diacritics, empty state, and reset restore pre-search <details> state", () => {
    const dom = createGuideDomStub();
    const api = initGuidePage({
      doc: dom.doc,
      win: dom.win,
      IntersectionObserverImpl: dom.FakeIntersectionObserver,
    });
    assert.ok(api);

    // Search "bom xi mang" matches only preop card
    dom.searchInput.value = "bom xi mang";
    dom.searchInput.dispatchEvent("input");
    assert.strictEqual(dom.cardPreop.hidden, false);
    assert.strictEqual(dom.cardFourForm.hidden, true);
    assert.strictEqual(dom.faqSession.hidden, true);
    assert.strictEqual(dom.secConsultation.hidden, false);
    assert.strictEqual(dom.secDischarge.hidden, true);
    assert.strictEqual(dom.secTroubleshoot.hidden, true);
    assert.strictEqual(dom.searchClearBtn.hidden, false);
    assert.strictEqual(dom.searchEmpty.hidden, true);
    assert.strictEqual(dom.searchStatus.textContent, "Tìm thấy 1 mục phù hợp");

    // Search "p036" matches 4-form card
    dom.searchInput.value = "p036";
    dom.searchInput.dispatchEvent("input");
    assert.strictEqual(dom.cardFourForm.hidden, false);
    assert.strictEqual(dom.cardPreop.hidden, true);
    assert.strictEqual(dom.searchStatus.textContent, "Tìm thấy 1 mục phù hợp");

    // Search "mat phien" matches and auto-expands #troubleshoot-session
    assert.strictEqual(dom.faqSession.open, false);
    dom.searchInput.value = "mat phien";
    dom.searchInput.dispatchEvent("input");
    assert.strictEqual(dom.faqSession.hidden, false);
    assert.strictEqual(dom.faqSession.open, true);
    assert.strictEqual(dom.secTroubleshoot.hidden, false);

    // Unmatched query shows empty state
    dom.searchInput.value = "zzzzkhongco";
    dom.searchInput.dispatchEvent("input");
    assert.strictEqual(dom.searchEmpty.hidden, false);
    assert.strictEqual(dom.searchStatus.textContent, "Không tìm thấy kết quả");
    assert.strictEqual(dom.secDischarge.hidden, true);
    assert.strictEqual(dom.secConsultation.hidden, true);
    assert.strictEqual(dom.secTroubleshoot.hidden, true);

    // Reset button restores everything and pre-search <details> open states
    dom.searchResetBtn.dispatchEvent("click");
    assert.strictEqual(dom.searchInput.value, "");
    assert.strictEqual(dom.searchEmpty.hidden, true);
    assert.strictEqual(dom.searchClearBtn.hidden, true);
    assert.strictEqual(dom.searchStatus.textContent, "");
    assert.strictEqual(dom.secDischarge.hidden, false);
    assert.strictEqual(dom.secConsultation.hidden, false);
    assert.strictEqual(dom.secTroubleshoot.hidden, false);
    assert.strictEqual(dom.faqSession.open, false, "Should restore previously closed <details>");
    assert.strictEqual(dom.faqPreOpened.open, true, "Should preserve previously open <details>");

    api.cleanup();
  });

  it("4. keyboard shortcuts (/ and Esc), deep-link #hash auto-reveal, print lifecycle, scroll-spy, and cleanup work", () => {
    const dom = createGuideDomStub();
    const api = initGuidePage({
      doc: dom.doc,
      win: dom.win,
      IntersectionObserverImpl: dom.FakeIntersectionObserver,
    });
    assert.ok(api);

    // '/' focuses search when outside form controls
    dom.doc.activeElement = null;
    dom.searchInput.resetSpy();
    let slashPrevented = false;
    dom.doc.dispatchEvent("keydown", {
      key: "/",
      preventDefault() {
        slashPrevented = true;
      },
    });
    assert.strictEqual(slashPrevented, true);
    assert.strictEqual(dom.searchInput._focused, true);

    // '/' ignored when active element is an INPUT
    dom.searchInput.resetSpy();
    let ignoredPrevented = false;
    dom.doc.dispatchEvent("keydown", {
      key: "/",
      preventDefault() {
        ignoredPrevented = true;
      },
    });
    assert.strictEqual(ignoredPrevented, false);

    // 'Esc' clears active search
    dom.searchInput.value = "bom xi mang";
    dom.searchInput.dispatchEvent("input");
    assert.strictEqual(dom.faqSession.hidden, true);
    dom.doc.dispatchEvent("keydown", { key: "Escape", preventDefault() {} });
    assert.strictEqual(dom.searchInput.value, "");
    assert.strictEqual(dom.faqSession.hidden, false);

    // Deep-link #troubleshoot-session clears conflicting active search, opens <details>, highlights, updates TOC
    dom.searchInput.value = "p036";
    dom.searchInput.dispatchEvent("input");
    assert.strictEqual(dom.faqSession.hidden, true);
    dom.win.location.hash = "#troubleshoot-session";
    dom.win.dispatchEvent("hashchange");
    assert.strictEqual(dom.searchInput.value, "");
    assert.strictEqual(dom.faqSession.hidden, false);
    assert.strictEqual(dom.faqSession.open, true);
    assert.strictEqual(dom.faqSession.classList.contains("is-hash-target"), true);
    assert.strictEqual(dom.tocTroubleshoot.getAttribute("aria-current"), "location");
    assert.strictEqual(dom.tocDischarge.getAttribute("aria-current"), null);
    assert.strictEqual(dom.mobileToc.value, "troubleshoot");
    assert.ok(dom.faqSession._scrolled, "Expected scrollIntoView to be called");
    assert.strictEqual(dom.timers.size, 1, "Expected highlight clear timer");

    // Print button & beforeprint/afterprint accordion expansion/restore
    dom.faqSession.open = false;
    dom.faqPreOpened.open = true;
    dom.printBtn.dispatchEvent("click");
    assert.strictEqual(dom.getPrintCount(), 1);
    dom.win.dispatchEvent("beforeprint");
    assert.strictEqual(dom.faqSession.open, true);
    assert.strictEqual(dom.faqPreOpened.open, true);
    dom.win.dispatchEvent("afterprint");
    assert.strictEqual(dom.faqSession.open, false);
    assert.strictEqual(dom.faqPreOpened.open, true);

    // IntersectionObserver scroll-spy callback
    const observer = dom.getObserver();
    assert.ok(observer);
    observer.callback([{ isIntersecting: true, target: dom.secConsultation }]);
    assert.strictEqual(dom.tocConsultation.getAttribute("aria-current"), "location");
    assert.strictEqual(dom.tocTroubleshoot.getAttribute("aria-current"), null);
    assert.strictEqual(dom.mobileToc.value, "tab-consultation");

    // pagehide disconnects observer and cleans up timers/listeners
    dom.win.dispatchEvent("pagehide");
    assert.strictEqual(observer.disconnected, true);
    assert.strictEqual(dom.timers.size, 0);
    assert.strictEqual(dom.win.listenerCount("hashchange"), 0);
    assert.strictEqual(dom.win.listenerCount("beforeprint"), 0);
    assert.strictEqual(dom.win.listenerCount("afterprint"), 0);
    assert.strictEqual(dom.doc.listenerCount("keydown"), 0);
  });
});
