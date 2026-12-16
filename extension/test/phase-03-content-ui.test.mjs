import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { HIS_VDUH_ORIGIN, HIS_WEB_ORIGIN, MESSAGE_TYPES } from "../src/shared/constants.js";
import { copyTextToClipboard } from "../src/content/clipboard.js";
import { initContentApp } from "../src/content/content-main.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");

function createStubElement(tagName, ownerDocument) {
  const listeners = new Map();
  const attributes = new Map();
  const children = [];
  let text = "";
  let parentNode = null;
  let shadowRoot = null;
  let id = "";
  let className = "";

  const el = {
    tagName: tagName.toUpperCase(),
    ownerDocument,
    style: {},
    hidden: false,
    disabled: false,
    readOnly: false,
    type: "",
    title: "",
    value: "",
    get id() {
      return id;
    },
    set id(val) {
      id = String(val);
    },
    get className() {
      return className;
    },
    set className(val) {
      className = String(val);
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
      if (children.length === 0) {
        return text;
      }
      return text + children.map((child) => child.textContent).join("");
    },
    set textContent(val) {
      children.length = 0;
      text = String(val ?? "");
    },
    setAttribute(name, val) {
      attributes.set(name, String(val));
      if (name === "id") {
        id = String(val);
      }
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
      if (parentNode) {
        parentNode.removeChild(el);
      }
    },
    _setParent(nextParent) {
      parentNode = nextParent;
    },
    attachShadow(options) {
      assert.equal(options?.mode, "open");
      shadowRoot = createStubElement("#shadow-root", ownerDocument);
      shadowRoot.mode = options.mode;
      return shadowRoot;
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
    click() {
      if (el.disabled) {
        return;
      }
      for (const fn of listeners.get("click") ?? []) {
        fn({ type: "click", target: el });
      }
    },
    focus() {
      ownerDocument.activeElement = el;
    },
    select() {
      el._selected = true;
    },
    setSelectionRange(start, end) {
      el._selectionRange = [start, end];
    },
    queryAll(predicate) {
      const matches = [];
      const walk = (node) => {
        if (predicate(node)) {
          matches.push(node);
        }
        for (const child of node.children ?? []) {
          walk(child);
        }
      };
      walk(el);
      return matches;
    },
  };

  return el;
}

function createStubDocument({ execCommandResult = true } = {}) {
  const execCalls = [];
  const doc = {
    activeElement: null,
    body: null,
    documentElement: null,
    createElement(tag) {
      return createStubElement(tag, doc);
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
    execCommand(command) {
      execCalls.push({
        command,
        activeTag: doc.activeElement?.tagName,
        value: doc.activeElement?.value,
        selected: doc.activeElement?._selected,
      });
      return execCommandResult;
    },
    _execCalls: execCalls,
  };
  doc.documentElement = createStubElement("html", doc);
  doc.body = createStubElement("body", doc);
  doc.documentElement.appendChild(doc.body);
  return doc;
}

function createStubWindow(initialHref) {
  const winListeners = new Map();
  const navListeners = new Map();

  const win = {
    isSecureContext: false,
    location: { href: initialHref },
    navigation: {
      addEventListener(type, fn) {
        if (!navListeners.has(type)) navListeners.set(type, new Set());
        navListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        navListeners.get(type)?.delete(fn);
      },
      dispatch(type) {
        for (const fn of navListeners.get(type) ?? []) {
          fn({ type });
        }
      },
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatch(type) {
      for (const fn of winListeners.get(type) ?? []) {
        fn({ type });
      }
    },
  };

  return win;
}

test("manifest.json declares scoped web_accessible_resources and content.js entrypoint", () => {
  const raw = readFileSync(resolve(EXTENSION_ROOT, "manifest.json"), "utf8");
  const manifest = JSON.parse(raw);

  assert.deepEqual(manifest.content_scripts?.[0]?.js, ["src/content/content.js"]);
  assert.deepEqual(manifest.web_accessible_resources, [
    {
      resources: ["src/content/*.js", "src/shared/*.js"],
      matches: [`${HIS_WEB_ORIGIN}/*`, `${HIS_VDUH_ORIGIN}/*`],
    },
  ]);
});

test("copyTextToClipboard uses navigator.clipboard in secure context and execCommand fallback on HTTP", async () => {
  // 1. Secure context (HTTPS)
  const secureDoc = createStubDocument();
  const copiedValues = [];
  const secureNav = {
    clipboard: {
      async writeText(value) {
        copiedValues.push(value);
      },
    },
  };
  const okSecure = await copyTextToClipboard("Trượt đốt sống L5S1", {
    doc: secureDoc,
    nav: secureNav,
    win: { isSecureContext: true },
  });
  assert.equal(okSecure, true);
  assert.deepEqual(copiedValues, ["Trượt đốt sống L5S1"]);
  assert.equal(secureDoc._execCalls.length, 0);

  // 2. Non-secure HTTP context (http://10.212.1.100:2320)
  const httpDoc = createStubDocument({ execCommandResult: true });
  const okHttp = await copyTextToClipboard(
    "Sau phẫu thuật: Trượt đốt sống L5S1\nTên phẫu thuật: TLIF",
    {
      doc: httpDoc,
      nav: {},
      win: { isSecureContext: false },
    }
  );
  assert.equal(okHttp, true);
  assert.equal(httpDoc._execCalls.length, 1);
  assert.equal(httpDoc._execCalls[0].command, "copy");
  assert.equal(httpDoc._execCalls[0].activeTag, "TEXTAREA");
  assert.equal(httpDoc._execCalls[0].selected, true);
  assert.equal(httpDoc.body.children.length, 0);

  // 3. Fallback returns false if execCommand fails
  const failDoc = createStubDocument({ execCommandResult: false });
  const okFail = await copyTextToClipboard("test", {
    doc: failDoc,
    nav: {},
    win: { isSecureContext: false },
  });
  assert.equal(okFail, false);
});

test("initContentApp mounts zero floating DOM on idle and aborts stale in-flight autofill after SPA patient switch", async () => {
  const doc = createStubDocument();
  const win = createStubWindow(
    `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/1001`
  );

  let resolveFirstFetch;
  let notifyFirstFetchStarted;
  const firstFetchStarted = new Promise((resolve) => {
    notifyFirstFetchStarted = resolve;
  });
  const sentMessages = [];
  const listeners = new Set();
  const runtime = {
    id: "test-ext-id",
    onMessage: {
      addListener(fn) { listeners.add(fn); },
      removeListener(fn) { listeners.delete(fn); },
    },
    sendMessage(msg) {
      sentMessages.push(msg);
      if (msg.nbDotDieuTriId === "1001") {
        notifyFirstFetchStarted();
        return new Promise((resolve) => {
          resolveFirstFetch = resolve;
        });
      }
      return Promise.resolve({
        ok: true,
        data: { chanDoan: "Chẩn đoán B", tenDichVu: "Phẫu thuật B" },
      });
    },
  };

  const destroyApp = initContentApp({ doc, win, runtime });
  assert.equal(doc.getElementById("his-surgery-helper-root"), null);
  assert.equal(doc.body.children.length, 0);
  assert.equal(sentMessages.length, 0);

  const autofillPromise = new Promise((resolveResponse) => {
    for (const fn of listeners) {
      const isAsync = fn({ type: MESSAGE_TYPES.AUTOFILL_DISCHARGE }, { id: "test-ext-id" }, resolveResponse);
      assert.equal(isAsync, true);
    }
  });
  await firstFetchStarted;

  // Switch to patient 1002 before 1001's response arrives and trigger a newer operation
  win.location.href = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/1002`;
  const secondPromise = new Promise((resolveResponse) => {
    for (const fn of listeners) {
      fn({ type: MESSAGE_TYPES.AUTOFILL_DISCHARGE }, { id: "test-ext-id" }, resolveResponse);
    }
  });

  // Resolve stale 1001 response -> must be discarded as ABORTED
  resolveFirstFetch({
    ok: true,
    data: { chanDoan: "Chẩn đoán A (cũ)", tenDichVu: "Phẫu thuật A" },
  });
  const firstRes = await autofillPromise;
  assert.equal(firstRes.ok, false);
  assert.equal(firstRes.code, "ABORTED");

  await secondPromise;
  assert.equal(doc.getElementById("his-surgery-helper-root"), null);
  destroyApp();
});
