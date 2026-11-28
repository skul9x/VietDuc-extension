import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { HIS_WEB_ORIGIN, MESSAGE_TYPES, STORAGE_KEYS } from "../src/shared/constants.js";
import { buildCoverSheetEditorUrl } from "../src/shared/cover-sheet-domain.js";
import { initContentApp } from "../src/content/content-main.js";
import { createFloatingWidget } from "../src/content/floating-widget.js";
import { initPopupApp } from "../src/popup/popup.js";

import { confirmSign } from "./helpers/confirm-sign.mjs";
const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");

const flushMicrotasks = () => new Promise((r) => setTimeout(r, 0));

function createTrackedLocalStorage(initial = {}) {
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
      if (keys == null) return Object.fromEntries(store.entries());
      const list = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
      const out = {};
      for (const k of list) {
        if (store.has(k)) out[k] = store.get(k);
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
        for (const fn of listeners) fn(changes, "local");
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) store.delete(k);
    },
  };
  return { storage, storageOnChanged };
}

function createStubDom(initialHref = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`) {
  const openedWindows = [];
  const navListeners = new Map();
  const winListeners = new Map();

  function createEl(tagName, ownerDocument) {
    const listeners = new Map();
    const attributes = new Map();
    const children = [];
    let text = "";
    let parentNode = null;
    let shadowRoot = null;
    let id = "";
    let className = "";
    let value = "";

    const el = {
      tagName: String(tagName).toUpperCase(),
      ownerDocument,
      style: {},
      hidden: false,
      disabled: false,
      type: "",
      title: "",
      value: "",
      get id() {
        return id;
      },
      set id(v) {
        id = String(v);
        attributes.set("id", id);
      },
      get className() {
        return className;
      },
      set className(v) {
        className = String(v ?? "");
      },
      get value() {
        return value;
      },
      set value(v) {
        value = String(v ?? "");
      },
      get children() {
        return children;
      },
      get firstChild() {
        return children[0] ?? null;
      },
      get parentNode() {
        return parentNode;
      },
      get shadowRoot() {
        return shadowRoot;
      },
      get textContent() {
        if (children.length === 0) return text;
        return text + children.map((c) => c.textContent).join("");
      },
      set textContent(v) {
        children.length = 0;
        text = String(v ?? "");
      },
      setAttribute(name, val) {
        attributes.set(name, String(val));
        if (name === "id") id = String(val);
        if (name === "class") className = String(val);
      },
      getAttribute(name) {
        return attributes.get(name) ?? null;
      },
      appendChild(child) {
        if (child.parentNode && child.parentNode !== el) {
          child.parentNode.removeChild(child);
        }
        child._setParent(el);
        children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = children.indexOf(child);
        if (idx !== -1) {
          children.splice(idx, 1);
          child._setParent(null);
        }
        return child;
      },
      remove() {
        if (parentNode) parentNode.removeChild(el);
      },
      _setParent(p) {
        parentNode = p;
      },
      attachShadow(opts) {
        assert.equal(opts?.mode, "open");
        shadowRoot = createEl("#shadow-root", ownerDocument);
        shadowRoot.mode = opts.mode;
        return shadowRoot;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      click() {
        if (el.disabled) return;
        for (const fn of listeners.get("click") ?? []) {
          fn({ type: "click", target: el });
        }
      },
      queryAll(predicate) {
        const out = [];
        const walk = (node) => {
          if (predicate(node)) out.push(node);
          for (const child of node.children ?? []) walk(child);
        };
        walk(el);
        return out;
      },
      querySelectorByClass(cls) {
        return el.queryAll((node) => node.className.split(/\s+/).includes(cls))[0] ?? null;
      },
    };
    return el;
  }

  const doc = {
    body: null,
    documentElement: null,
    createElement(tag) {
      return createEl(tag, doc);
    },
    getElementById(targetId) {
      const search = (node) => {
        if (!node) return null;
        if (node.id === targetId) return node;
        for (const child of node.children ?? []) {
          const found = search(child);
          if (found) return found;
        }
        return null;
      };
      return search(doc.body) ?? search(doc.documentElement);
    },
  };
  doc.documentElement = createEl("html", doc);
  doc.body = createEl("body", doc);
  doc.documentElement.appendChild(doc.body);

  const win = {
    isSecureContext: false,
    location: { href: initialHref },
    openedWindows,
    open(url, target, features) {
      openedWindows.push({ url, target, features });
      return {};
    },
    navigation: {
      addEventListener(type, fn) {
        if (!navListeners.has(type)) navListeners.set(type, new Set());
        navListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        navListeners.get(type)?.delete(fn);
      },
      dispatch(type) {
        for (const fn of navListeners.get(type) ?? []) fn({ type });
      },
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
  };

  return { doc, win, openedWindows };
}

function createPopupDomFromHtml() {
  const html = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
  const { doc, win } = createStubDom();
  const idMatches = [...html.matchAll(/<([a-zA-Z0-9-]+)\b([^>]*\bid="([^"]+)"[^>]*)>/g)];

  for (const match of idMatches) {
    const tag = match[1].toLowerCase();
    const attrs = match[2];
    const id = match[3];
    const el = doc.createElement(tag);
    el.id = id;
    if (/\bhidden\b/.test(attrs)) el.hidden = true;
    if (/\bdisabled\b/.test(attrs)) el.disabled = true;
    const ariaPressed = attrs.match(/\baria-pressed="(true|false)"/);
    if (ariaPressed) el.setAttribute("aria-pressed", ariaPressed[1]);
    doc.body.appendChild(el);
  }

  return { doc, win, html };
}

describe("Phase 03: Unified 1-Click Cover Sheet Signing UI (Floating Widget & Toolbar Popup)", () => {
  it("1. Floating Widget + initContentApp happy path: 1-click signing without P114 auto-fetch, double-click guard, editor open, and P114 preview independence", async () => {
    const { doc, win, openedWindows } = createStubDom(
      `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`
    );
    const { storage, storageOnChanged } = createTrackedLocalStorage();

    const sentMessages = [];
    let resolveAssign;
    const expectedEditorUrl = buildCoverSheetEditorUrl("582732");

    const runtime = {
      id: "ext-phase03-cover",
      onMessage: { addListener() {}, removeListener() {} },
      sendMessage(msg) {
        sentMessages.push(msg);
        if (msg.type === MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER) {
          return new Promise((resolve) => {
            resolveAssign = resolve;
          });
        }
        if (msg.type === MESSAGE_TYPES.GET_LATEST_SURGERY) {
          return Promise.resolve({
            ok: true,
            data: {
              chanDoan: "Chấn động não",
              tenDichVu: "Phẫu thuật sọ não",
              source: "xml",
            },
          });
        }
        return Promise.resolve({ ok: false });
      },
    };

    const cleanup = initContentApp({
      doc,
      win,
      nav: {},
      runtime,
      storage,
      storageOnChanged,
    });
    await flushMicrotasks();

    // Regression guard: zero messages sent on mount
    assert.equal(sentMessages.length, 0);

    const host = doc.getElementById("his-surgery-helper-root");
    assert.ok(host);
    assert.equal(host.hidden, false);

    // Shadow DOM isolation check
    const styleEl = host.shadowRoot.children.find((el) => el.tagName === "STYLE");
    assert.ok(styleEl.textContent.includes("all: initial !important"));
    assert.ok(styleEl.textContent.includes("2147483000"));

    const card = host.shadowRoot.querySelectorByClass("card");
    const fabCoverBtn = host.shadowRoot.querySelectorByClass("fab-cover-btn");
    const fabBtn = host.shadowRoot.querySelectorByClass("fab-btn");
    const badge = host.shadowRoot.querySelectorByClass("cover-sheet-badge");
    const signerEl = host.shadowRoot.querySelectorByClass("cover-sheet-signer");
    const signBtn = host.shadowRoot.querySelectorByClass("cover-sheet-sign-btn");
    const openBtn = host.shadowRoot.querySelectorByClass("cover-sheet-open-btn");
    const checkBtn = host.shadowRoot.querySelectorByClass("cover-sheet-check-btn");
    const statusSlot = host.shadowRoot.querySelectorByClass("cover-sheet-status-slot");

    assert.equal(card.hidden, true);
    assert.equal(badge.textContent, "Chưa kiểm tra");
    assert.ok(signerEl.textContent.includes("Tài khoản HIS đang đăng nhập"));

    // 1-click sign via .fab-cover-btn -> opens card with neutral hint, sends ASSIGN_COVER_SHEET_SIGNER only
    fabCoverBtn.click();
    confirmSign(fabCoverBtn);
    assert.equal(card.hidden, false);
    assert.ok(card.textContent.includes("Bấm 'PT mới nhất'"));
    assert.deepEqual(
      sentMessages.map((m) => m.type),
      [MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER]
    );
    assert.equal(sentMessages[0].nbDotDieuTriId, "582732");

    // Busy state disables sign buttons & guards double-clicks
    assert.equal(fabCoverBtn.disabled, true);
    assert.equal(signBtn.disabled, true);
    assert.equal(checkBtn.disabled, true);
    assert.equal(openBtn.disabled, false);
    assert.equal(signBtn.textContent, "Đang gán ký...");
    fabCoverBtn.click();
    confirmSign(fabCoverBtn);
    signBtn.click();
    confirmSign(signBtn);
    assert.equal(sentMessages.length, 1);

    // Resolve signing
    resolveAssign({
      ok: true,
      status: "assigned",
      verified: true,
      data: {
        patientId: "582732",
        signed: true,
        signerName: "Lê Văn Bình",
        currentSigner: {
          nhanVienId: 11152,
          userName: "BM090",
          fullName: "Lê Văn Bình",
          displayLabel: "BM090 - Lê Văn Bình",
        },
        editorUrl: expectedEditorUrl,
      },
      message: "Đã gán ký Tờ bìa bệnh án thành công.",
    });
    await flushMicrotasks();

    assert.equal(badge.textContent, "Đã gán ký");
    assert.equal(badge.className, "cover-sheet-badge badge-ok");
    assert.equal(signerEl.textContent, "Người ký: Lê Văn Bình");
    assert.equal(fabCoverBtn.disabled, true);
    assert.equal(signBtn.disabled, true);
    assert.equal(checkBtn.disabled, false);
    assert.equal(openBtn.disabled, false);
    assert.ok(statusSlot.textContent.includes("Đã gán ký Tờ bìa bệnh án thành công."));

    // Open editor via .cover-sheet-open-btn with noopener,noreferrer
    openBtn.click();
    assert.deepEqual(openedWindows, [
      {
        url: expectedEditorUrl,
        target: "_blank",
        features: "noopener,noreferrer",
      },
    ]);

    // P114 preview still works independently without wiping .cover-sheet-section
    fabBtn.click();
    await flushMicrotasks();
    assert.deepEqual(
      sentMessages.map((m) => m.type),
      [MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER, MESSAGE_TYPES.GET_LATEST_SURGERY]
    );
    const fieldValues = host.shadowRoot
      .queryAll((el) => el.className === "field-value")
      .map((el) => el.textContent);
    assert.deepEqual(fieldValues, ["Chấn động não", "Phẫu thuật sọ não"]);
    assert.equal(badge.textContent, "Đã gán ký");
    assert.equal(signerEl.textContent, "Người ký: Lê Văn Bình");

    cleanup();
  });

  it("2. Floating Widget resilience: already_signed, check status, NO_TOKEN, CONTEXT_INVALIDATED, XSS textContent safety, and SPA patient-switch sequence guard", async () => {
    const { doc, win } = createStubDom(
      `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/1001`
    );
    const { storage, storageOnChanged } = createTrackedLocalStorage();

    let mode = "already_signed";
    let resolveDelayed1001 = null;
    let isContextInvalidated = false;

    const runtime = {
      get id() {
        return isContextInvalidated ? undefined : "ext-phase03-cover";
      },
      onMessage: { addListener() {}, removeListener() {} },
      sendMessage(msg) {
        if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
          if (mode === "unsigned_with_xss") {
            return Promise.resolve({
              ok: true,
              data: {
                patientId: msg.nbDotDieuTriId,
                signed: false,
                signerName: null,
                currentSigner: {
                  displayLabel: "BM090 - BS <script>alert('xss')</script>",
                },
                editorUrl: buildCoverSheetEditorUrl(msg.nbDotDieuTriId),
              },
            });
          }
          if (mode === "no_token") {
            return Promise.resolve({
              ok: false,
              code: "NO_TOKEN",
              message: "Chưa lấy được phiên đăng nhập.",
            });
          }
        }
        if (msg.type === MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER) {
          if (mode === "already_signed") {
            return Promise.resolve({
              ok: true,
              status: "already_signed",
              data: {
                patientId: msg.nbDotDieuTriId,
                signed: true,
                signerName: "BS <img src=x onerror=alert(1)>",
                editorUrl: buildCoverSheetEditorUrl(msg.nbDotDieuTriId),
              },
              message: "Tờ bìa bệnh án đã được gán ký trước đó (BS <img src=x onerror=alert(1)>).",
            });
          }
          if (mode === "delayed_1001" && msg.nbDotDieuTriId === "1001") {
            return new Promise((resolve) => {
              resolveDelayed1001 = resolve;
            });
          }
          return Promise.resolve({
            ok: true,
            status: "assigned",
            data: {
              patientId: msg.nbDotDieuTriId,
              signed: true,
              signerName: "Bác sĩ B",
              editorUrl: buildCoverSheetEditorUrl(msg.nbDotDieuTriId),
            },
            message: "Đã gán ký Tờ bìa bệnh án thành công.",
          });
        }
        return Promise.resolve({ ok: false });
      },
    };

    const cleanup = initContentApp({
      doc,
      win,
      nav: {},
      runtime,
      storage,
      storageOnChanged,
    });
    await flushMicrotasks();

    const host = doc.getElementById("his-surgery-helper-root");
    const card = host.shadowRoot.querySelectorByClass("card");
    const fabCoverBtn = host.shadowRoot.querySelectorByClass("fab-cover-btn");
    const badge = host.shadowRoot.querySelectorByClass("cover-sheet-badge");
    const signerEl = host.shadowRoot.querySelectorByClass("cover-sheet-signer");
    const signBtn = host.shadowRoot.querySelectorByClass("cover-sheet-sign-btn");
    const checkBtn = host.shadowRoot.querySelectorByClass("cover-sheet-check-btn");
    const statusSlot = host.shadowRoot.querySelectorByClass("cover-sheet-status-slot");

    // 2a. Check unsigned status with XSS payload -> renders via textContent only
    mode = "unsigned_with_xss";
    checkBtn.click();
    await flushMicrotasks();
    assert.equal(badge.textContent, "Chưa gán ký");
    assert.equal(badge.className, "cover-sheet-badge badge-warn");
    assert.equal(signerEl.textContent, "Người ký: BM090 - BS <script>alert('xss')</script>");
    assert.equal(signerEl.queryAll((el) => el.tagName === "SCRIPT").length, 0);
    assert.equal(signBtn.disabled, false);

    // 2b. Check NO_TOKEN error shows F5 guidance
    mode = "no_token";
    checkBtn.click();
    await flushMicrotasks();
    assert.ok(statusSlot.textContent.includes("Vui lòng F5 tải lại trang HIS"));

    // 2c. already_signed response disables sign buttons & renders XSS safely via textContent
    mode = "already_signed";
    signBtn.click();
    confirmSign(signBtn);
    await flushMicrotasks();
    assert.equal(badge.textContent, "Đã gán ký");
    assert.equal(signBtn.disabled, true);
    assert.equal(fabCoverBtn.disabled, true);
    assert.ok(statusSlot.textContent.includes("đã được gán ký trước đó"));
    assert.equal(signerEl.textContent, "Người ký: BS <img src=x onerror=alert(1)>");
    assert.equal(signerEl.queryAll((el) => el.tagName === "IMG").length, 0);

    // 2d. SPA patient switch resets cover-sheet UI and discards stale in-flight sign response
    win.location.href = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/1002`;
    win.navigation.dispatch("navigatesuccess");
    assert.equal(card.hidden, true);
    assert.equal(badge.textContent, "Chưa kiểm tra");
    assert.equal(signBtn.disabled, false);
    assert.equal(fabCoverBtn.disabled, false);
    assert.equal(statusSlot.textContent, "");

    // Switch back to 1001, trigger slow sign, then navigate to 1002 before 1001 resolves
    win.location.href = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/1001`;
    win.navigation.dispatch("navigatesuccess");
    mode = "delayed_1001";
    fabCoverBtn.click();
    confirmSign(fabCoverBtn);
    assert.equal(fabCoverBtn.disabled, true);

    win.location.href = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/1002`;
    win.navigation.dispatch("navigatesuccess");
    assert.equal(badge.textContent, "Chưa kiểm tra");
    assert.equal(fabCoverBtn.disabled, false);

    resolveDelayed1001({
      ok: true,
      status: "assigned",
      data: {
        patientId: "1001",
        signed: true,
        signerName: "Stale Doctor 1001",
      },
      message: "Đã gán ký 1001",
    });
    await flushMicrotasks();
    assert.equal(badge.textContent, "Chưa kiểm tra");
    assert.ok(!statusSlot.textContent.includes("Stale Doctor 1001"));

    // 2e. Context invalidated renders F5 guidance cleanly without throwing
    isContextInvalidated = true;
    fabCoverBtn.click();
    confirmSign(fabCoverBtn);
    assert.ok(statusSlot.textContent.includes("Extension vừa được cập nhật. Vui lòng F5 tải lại trang HIS"));

    // 2f. Navigating off patient route hides widget cleanly
    win.location.href = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh`;
    win.navigation.dispatch("navigatesuccess");
    assert.equal(host.hidden, true);

    cleanup();

    // Direct widget fallback editorUrl when clicked before any status response
    const directOpened = [];
    const widget = createFloatingWidget({
      doc,
      onOpenCoverSheet: (url) => directOpened.push(url),
    });
    widget.setPatientId("582732");
    widget.shadowRoot.querySelectorByClass("cover-sheet-open-btn").click();
    assert.deepEqual(directOpened, [buildCoverSheetEditorUrl("582732")]);
    widget.destroy();
  });

  it("3. Toolbar Popup (popup.html parsed + MV3 CSP verified): hydrates signer, loads initial status, 1-click signs, and opens Editor tab", async () => {
    const { storage, storageOnChanged } = createTrackedLocalStorage();
    const { doc: popupDoc, win: popupWin, html: popupHtml } = createPopupDomFromHtml();

    // MV3 strict CSP checks on popup.html
    assert.match(popupHtml, /<script\s+type="module"\s+src="popup\.js"><\/script>/);
    assert.doesNotMatch(popupHtml, /<script(?![^>]*src=)[^>]*>/i);
    assert.doesNotMatch(popupHtml, /\son[a-z]+\s*=/i);

    const expectedEditorUrl = buildCoverSheetEditorUrl("582732");
    const createdTabs = [];
    const runtimeCalls = [];
    let resolveSign;

    const runtime = {
      id: "ext-phase03-cover",
      sendMessage(msg) {
        runtimeCalls.push(msg);
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return Promise.resolve({
            ok: true,
            hasToken: true,
            tokenCapturedAt: 1700000000000,
            signer: {
              nhanVienId: 11152,
              userName: "BM090",
              fullName: "Lê Văn Bình",
              displayLabel: "BM090 - Lê Văn Bình",
              isExpired: false,
            },
          });
        }
        if (msg.type === MESSAGE_TYPES.GET_STAFF_DIRECTORY) {
          return Promise.resolve({ ok: true, data: [] });
        }
        if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
          return Promise.resolve({
            ok: true,
            data: {
              patientId: "582732",
              signed: false,
              signerName: null,
              editorUrl: expectedEditorUrl,
              currentSigner: {
                nhanVienId: 11152,
                displayLabel: "BM090 - Lê Văn Bình",
              },
            },
          });
        }
        if (msg.type === MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER) {
          return new Promise((resolve) => {
            resolveSign = resolve;
          });
        }
        return Promise.resolve({ ok: false });
      },
    };

    const tabs = {
      async query() {
        return [{ id: 10, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
      },
      async create(opts) {
        createdTabs.push(opts);
      },
    };

    await initPopupApp({
      doc: popupDoc,
      win: popupWin,
      nav: {},
      runtime,
      tabs,
      storage,
      storageOnChanged,
    });

    const badge = popupDoc.getElementById("cover-sheet-badge");
    const signerEl = popupDoc.getElementById("cover-sheet-signer");
    const signBtn = popupDoc.getElementById("cover-sheet-sign-btn");
    const openBtn = popupDoc.getElementById("cover-sheet-open-btn");
    const statusEl = popupDoc.getElementById("cover-sheet-status");

    assert.equal(badge.textContent, "Chưa gán ký");
    assert.equal(badge.className, "badge badge-warn");
    assert.equal(signerEl.textContent, "Người ký: BM090 - Lê Văn Bình");
    assert.equal(signBtn.disabled, false);
    assert.equal(openBtn.disabled, false);

    // 1-click sign + duplicate-click guard while busy
    signBtn.click();
    confirmSign(signBtn);
    assert.equal(signBtn.disabled, true);
    assert.equal(signBtn.textContent, "Đang gán ký...");
    signBtn.click();
    confirmSign(signBtn);
    assert.equal(
      runtimeCalls.filter((m) => m.type === MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER).length,
      1
    );

    resolveSign({
      ok: true,
      status: "assigned",
      verified: true,
      data: {
        patientId: "582732",
        signed: true,
        signerName: "Lê Văn Bình",
        editorUrl: expectedEditorUrl,
      },
      message: "Đã gán ký Tờ bìa bệnh án thành công.",
    });
    await flushMicrotasks();

    assert.equal(badge.textContent, "Đã gán ký");
    assert.equal(badge.className, "badge badge-ok");
    assert.equal(signerEl.textContent, "Người ký: Lê Văn Bình");
    assert.equal(signBtn.disabled, true);
    assert.equal(openBtn.disabled, false);
    assert.equal(statusEl.hidden, false);
    assert.ok(statusEl.textContent.includes("Đã gán ký Tờ bìa bệnh án thành công."));

    // Open editor tab via tabs.create
    openBtn.click();
    assert.deepEqual(createdTabs, [{ url: expectedEditorUrl }]);
  });

  it("4. Toolbar Popup error & tab states: pre-signed already_signed, NO_TOKEN/UNAUTHORIZED auth disconnect, unmocked status tolerance, and non-patient tab disabling", async () => {
    const { storage, storageOnChanged } = createTrackedLocalStorage();

    // Case A: Initial pre-signed cover sheet + already_signed click behavior
    const { doc: docSigned, win: winSigned } = createPopupDomFromHtml();
    await initPopupApp({
      doc: docSigned,
      win: winSigned,
      nav: {},
      storage,
      storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
        },
      },
      runtime: {
        id: "ext-phase03-cover",
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return {
              ok: true,
              hasToken: true,
              signer: { displayLabel: "BM090 - Lê Văn Bình" },
            };
          }
          if (msg.type === MESSAGE_TYPES.GET_STAFF_DIRECTORY) {
            return { ok: true, data: [] };
          }
          if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
            return {
              ok: true,
              data: {
                patientId: "582732",
                signed: true,
                signerName: "BS. Đã Ký Sẵn",
                editorUrl: buildCoverSheetEditorUrl("582732"),
              },
            };
          }
          return { ok: false };
        },
      },
    });
    assert.equal(docSigned.getElementById("cover-sheet-badge").textContent, "Đã gán ký");
    assert.equal(docSigned.getElementById("cover-sheet-signer").textContent, "Người ký: BS. Đã Ký Sẵn");
    assert.equal(docSigned.getElementById("cover-sheet-sign-btn").disabled, true);
    assert.equal(docSigned.getElementById("cover-sheet-open-btn").disabled, false);

    // Case B: Unmocked { ok: false } on initial GET_COVER_SHEET_STATUS must NOT disconnect auth,
    // whereas UNAUTHORIZED on #cover-sheet-sign-btn click MUST call markAuthDisconnected() & show F5 guidance
    const { doc: docAuthErr, win: winAuthErr } = createPopupDomFromHtml();
    await initPopupApp({
      doc: docAuthErr,
      win: winAuthErr,
      nav: {},
      storage,
      storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 2, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
        },
      },
      runtime: {
        id: "ext-phase03-cover",
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, signer: { displayLabel: "BM090 - Lê Văn Bình" } };
          }
          if (msg.type === MESSAGE_TYPES.GET_STAFF_DIRECTORY) {
            return { ok: true, data: [] };
          }
          if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
            return { ok: false };
          }
          if (msg.type === MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER) {
            return {
              ok: false,
              code: "UNAUTHORIZED",
              message: "Phiên đăng nhập đã hết hạn.",
            };
          }
          return { ok: false };
        },
      },
    });
    assert.equal(docAuthErr.getElementById("auth-status").textContent, "Đã kết nối HIS");
    assert.equal(docAuthErr.getElementById("cover-sheet-badge").textContent, "Chưa kiểm tra");

    docAuthErr.getElementById("cover-sheet-sign-btn").click();
    confirmSign(docAuthErr.getElementById("cover-sheet-sign-btn"));
    await flushMicrotasks();
    assert.equal(docAuthErr.getElementById("auth-status").textContent, "Chưa có token — hãy F5 trang HIS");
    assert.ok(
      docAuthErr.getElementById("cover-sheet-status").textContent.includes("Vui lòng F5 tải lại trang HIS")
    );

    // Case C: Initial NO_TOKEN on GET_COVER_SHEET_STATUS disconnects auth badge cleanly
    const { doc: docInitNoToken, win: winInitNoToken } = createPopupDomFromHtml();
    await initPopupApp({
      doc: docInitNoToken,
      win: winInitNoToken,
      nav: {},
      storage,
      storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 3, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
        },
      },
      runtime: {
        id: "ext-phase03-cover",
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, signer: { displayLabel: "BM090 - Lê Văn Bình" } };
          }
          if (msg.type === MESSAGE_TYPES.GET_STAFF_DIRECTORY) {
            return { ok: true, data: [] };
          }
          if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
            return { ok: false, code: "NO_TOKEN", message: "Chưa lấy được phiên đăng nhập." };
          }
          return { ok: false };
        },
      },
    });
    assert.equal(docInitNoToken.getElementById("auth-status").textContent, "Chưa có token — hãy F5 trang HIS");

    // Case D: Non-patient tab disables both #cover-sheet-sign-btn and #cover-sheet-open-btn
    const { doc: docNonPatient, win: winNonPatient } = createPopupDomFromHtml();
    await initPopupApp({
      doc: docNonPatient,
      win: winNonPatient,
      nav: {},
      storage,
      storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 4, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh` }];
        },
      },
      runtime: {
        id: "ext-phase03-cover",
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, signer: { displayLabel: "BM090 - Lê Văn Bình" } };
          }
          if (msg.type === MESSAGE_TYPES.GET_STAFF_DIRECTORY) {
            return { ok: true, data: [] };
          }
          return { ok: false };
        },
      },
    });
    assert.equal(docNonPatient.getElementById("patient-id").textContent, "Chưa mở trang bệnh nhân");
    assert.equal(docNonPatient.getElementById("cover-sheet-sign-btn").disabled, true);
    assert.equal(docNonPatient.getElementById("cover-sheet-open-btn").disabled, true);
  });
});
