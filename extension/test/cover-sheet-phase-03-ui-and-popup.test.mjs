import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { HIS_WEB_ORIGIN, MESSAGE_TYPES } from "../src/shared/constants.js";
import { buildCoverSheetEditorUrl, buildMucAEditorUrl } from "../src/shared/cover-sheet-domain.js";
import { initPopupApp } from "../src/popup/popup.js";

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

describe("Phase 03: Unified 1-Click Cover Sheet Signing UI (Toolbar Popup)", () => {
  it("1. Toolbar Popup (popup.html parsed + MV3 CSP verified): hydrates signer, loads initial status, 1-click signs, XSS textContent safety, and opens Editor tab", async () => {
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
    const openBtn = popupDoc.getElementById("muc-a-open-btn");
    const statusEl = popupDoc.getElementById("cover-sheet-status");

    assert.equal(badge.textContent, "Chưa gán ký");
    assert.equal(badge.className, "badge badge-warn");
    assert.equal(signerEl.textContent, "Người ký: Cấp 1: BM090 - Lê Văn Bình · Cấp 2: VD01207 - Vũ Văn Cường");
    assert.equal(signBtn.disabled, false);
    assert.equal(openBtn.disabled, false);

    // 1-click sign + duplicate-click guard while busy
    signBtn.click();
    assert.equal(signBtn.disabled, true);
    assert.equal(signBtn.textContent, "Đang gán ký P478 & P116...");
    signBtn.click();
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
    assert.equal(signerEl.textContent, "Người ký: Cấp 1: Lê Văn Bình · Cấp 2: VD01207 - Vũ Văn Cường");
    assert.equal(signBtn.disabled, true);
    assert.equal(openBtn.disabled, false);
    assert.equal(statusEl.hidden, false);
    assert.ok(statusEl.textContent.includes("Đã gán ký Tờ bìa bệnh án thành công."));

    // Open Mục A [HC] editor tab via tabs.create
    assert.equal(openBtn.textContent, "Mở Mục A [HC]");
    openBtn.click();
    assert.deepEqual(createdTabs, [{ url: buildMucAEditorUrl("582732") }]);
  });

  it("2. Toolbar Popup error & tab states: XSS textContent safety, pre-signed already_signed, NO_TOKEN/UNAUTHORIZED auth disconnect, unmocked status tolerance, and non-patient tab disabling", async () => {
    const { storage, storageOnChanged } = createTrackedLocalStorage();

    // Case A: Initial pre-signed cover sheet + already_signed + XSS textContent safety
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
                signerName: "BS <img src=x onerror=alert(1)>",
                editorUrl: buildCoverSheetEditorUrl("582732"),
              },
            };
          }
          return { ok: false };
        },
      },
    });
    assert.equal(docSigned.getElementById("cover-sheet-badge").textContent, "Đã gán ký");
    assert.equal(
      docSigned.getElementById("cover-sheet-signer").textContent,
      "Người ký: Cấp 1: BS <img src=x onerror=alert(1)> · Cấp 2: VD01207 - Vũ Văn Cường"
    );
    assert.equal(docSigned.getElementById("cover-sheet-signer").queryAll((el) => el.tagName === "IMG").length, 0);
    assert.equal(docSigned.getElementById("cover-sheet-sign-btn").disabled, true);
    assert.equal(docSigned.getElementById("muc-a-open-btn").disabled, false);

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
    assert.equal(docAuthErr.getElementById("auth-error-banner").hidden, true);
    assert.equal(docAuthErr.getElementById("cover-sheet-badge").textContent, "Chưa kiểm tra");

    docAuthErr.getElementById("cover-sheet-sign-btn").click();
    await flushMicrotasks();
    assert.equal(docAuthErr.getElementById("auth-error-banner").hidden, false);
    assert.equal(docAuthErr.getElementById("auth-error-text").textContent, "Chưa có token — hãy F5 trang HIS");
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
    assert.equal(docInitNoToken.getElementById("auth-error-banner").hidden, false);
    assert.equal(docInitNoToken.getElementById("auth-error-text").textContent, "Chưa có token — hãy F5 trang HIS");

    // Case D: Non-patient tab disables both #cover-sheet-sign-btn and #muc-a-open-btn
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
    assert.equal(docNonPatient.getElementById("autofill-btn").disabled, true);
    assert.equal(docNonPatient.getElementById("cover-sheet-sign-btn").disabled, true);
    assert.equal(docNonPatient.getElementById("muc-a-open-btn").disabled, true);
  });
});
