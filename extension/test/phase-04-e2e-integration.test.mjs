import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { HIS_API_ORIGIN, HIS_WEB_ORIGIN, MESSAGE_TYPES, PHIEU_IN_QUERY, STORAGE_KEYS } from "../src/shared/constants.js";
import {
  captureBearerFromHeaders,
  createMessageHandler,
} from "../src/background/his-api-service.js";
import { initContentApp } from "../src/content/content-main.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");
const REAL_PHIEU_IN_PATH = resolve(
  __dirname,
  "fixtures/all-flow-phieu-in-571534.json"
);

function extractResponseJsonFromCurlCapture(filePath) {
  return readFileSync(filePath, "utf8").trim();
}

function createMemoryStorageArea() {
  const store = new Map();
  return {
    async get(keys) {
      if (keys == null) return Object.fromEntries(store.entries());
      const keyList = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
      const out = {};
      for (const k of keyList) {
        if (store.has(k)) out[k] = store.get(k);
      }
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items ?? {})) store.set(k, v);
    },
    async remove(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) store.delete(k);
    },
  };
}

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
    get id() { return id; },
    set id(val) { id = String(val); },
    get className() { return className; },
    set className(val) { className = String(val); },
    get children() { return children; },
    get firstChild() { return children[0] ?? null; },
    get parentNode() { return parentNode; },
    get shadowRoot() { return shadowRoot; },
    get textContent() {
      if (children.length === 0) return text;
      return text + children.map((child) => child.textContent).join("");
    },
    set textContent(val) {
      children.length = 0;
      text = String(val ?? "");
    },
    setAttribute(name, val) {
      attributes.set(name, String(val));
      if (name === "id") id = String(val);
    },
    getAttribute(name) { return attributes.get(name) ?? null; },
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
    _setParent(nextParent) { parentNode = nextParent; },
    attachShadow(options) {
      assert.equal(options?.mode, "open");
      shadowRoot = createStubElement("#shadow-root", ownerDocument);
      shadowRoot.mode = options.mode;
      return shadowRoot;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    click() {
      if (el.disabled) return;
      for (const fn of listeners.get("click") ?? []) {
        fn({ type: "click", target: el });
      }
    },
    focus() { ownerDocument.activeElement = el; },
    select() { el._selected = true; },
    setSelectionRange(start, end) { el._selectionRange = [start, end]; },
    queryAll(predicate) {
      const matches = [];
      const walk = (node) => {
        if (predicate(node)) matches.push(node);
        for (const child of node.children ?? []) walk(child);
      };
      walk(el);
      return matches;
    },
  };
  return el;
}

function createStubDocument() {
  const execCalls = [];
  const doc = {
    activeElement: null,
    body: null,
    documentElement: null,
    createElement(tag) { return createStubElement(tag, doc); },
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
      execCalls.push({ command, value: doc.activeElement?.value });
      return true;
    },
    _execCalls: execCalls,
  };
  doc.documentElement = createStubElement("html", doc);
  doc.body = createStubElement("body", doc);
  doc.documentElement.appendChild(doc.body);
  return doc;
}

function createStubWindow(initialHref) {
  const navListeners = new Map();
  const winListeners = new Map();
  return {
    isSecureContext: false,
    location: { href: initialHref },
    navigation: {
      addEventListener(type, fn) {
        if (!navListeners.has(type)) navListeners.set(type, new Set());
        navListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { navListeners.get(type)?.delete(fn); },
      dispatch(type) {
        for (const fn of navListeners.get(type) ?? []) fn({ type });
      },
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { winListeners.get(type)?.delete(fn); },
  };
}

function createPopupDocument() {
  const doc = createStubDocument();
  const ids = [
    ["auth-error-banner", "div"],
    ["auth-error-text", "span"],
    ["patient-address-value", "div"],
    ["copy-address-btn", "button"],
    ["autofill-btn", "button"],
    ["autofill-status", "div"],
  ];
  for (const [id, tag] of ids) {
    const el = doc.createElement(tag);
    el.id = id;
    if (id === "autofill-btn" || id === "copy-address-btn") el.disabled = true;
    if (id === "autofill-status" || id === "auth-error-banner") el.hidden = true;
    doc.body.appendChild(el);
  }
  return doc;
}

function createRuntimeBridge(messageHandler, sender) {
  const listeners = new Set();
  return {
    id: "ext-e2e-id",
    onMessage: {
      addListener(fn) { listeners.add(fn); },
      removeListener(fn) { listeners.delete(fn); },
    },
    sendMessage(message) {
      return new Promise((resolvePromise) => {
        const isAsync = messageHandler(message, sender, (response) => {
          resolvePromise(response);
        });
        if (!isAsync) {
          resolvePromise(undefined);
        }
      });
    },
    dispatchToContent(message) {
      return new Promise((resolvePromise) => {
        let handled = false;
        for (const fn of listeners) {
          const isAsync = fn(message, { id: "ext-e2e-id" }, (response) => {
            handled = true;
            resolvePromise(response);
          });
          if (isAsync) {
            handled = true;
            break;
          }
        }
        if (!handled) {
          resolvePromise(undefined);
        }
      });
    },
  };
}

const flushMicrotasks = () => new Promise((r) => setTimeout(r, 0));

test("Phase 04: manifest.json, local PNG icons, and popup.html meet MV3 & CSP requirements", () => {
  const manifest = JSON.parse(readFileSync(resolve(EXTENSION_ROOT, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes("activeTab"));
  assert.equal(manifest.permissions.includes("tabs"), false, "Must prefer activeTab over broad tabs");
  assert.equal(manifest.action?.default_popup, "src/popup/popup.html");

  for (const size of [16, 48, 128]) {
    const iconRel = manifest.icons?.[String(size)];
    assert.equal(iconRel, `public/icons/icon${size}.png`);
    assert.equal(manifest.action?.default_icon?.[String(size)], iconRel);

    const png = readFileSync(resolve(EXTENSION_ROOT, iconRel));
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
  }

  const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
  assert.match(popupHtml, /<script\s+type="module"\s+src="popup\.js"><\/script>/);
  assert.doesNotMatch(popupHtml, /<script(?![^>]*src=)[^>]*>/i, "No inline script blocks");
  assert.doesNotMatch(popupHtml, /\son[a-z]+\s*=/i, "No inline event handlers");
});

test("Phase 04 E2E: full pipeline replays real all-flow phieu-in JSON + phieu_phau_thuat09.04.xml through headless content", async () => {
  const realPhieuInJson = extractResponseJsonFromCurlCapture(REAL_PHIEU_IN_PATH);
  const storage = createMemoryStorageArea();

  // 1. Simulate webRequest.onSendHeaders capturing Bearer token
  const captured = await captureBearerFromHeaders(
    [{ name: "Authorization", value: "Bearer real-e2e-jwt-token" }],
    storage
  );
  assert.equal(captured, true);

  // 2. Faithful phieu_phau_thuat09.04.xml payload matching real all-flow path
  const realXmlPayload = `<?xml version="1.0" encoding="UTF-8"?>
<root>
  <duLieuKy>${JSON.stringify({
    chanDoan: "Trượt đốt sống L5S1",
    tenDichVu:
      "[VD2.T]Cố định cột sống và hàn khớp liên thân đốt cột sống thắt lưng - cùng đường sau qua lỗ liên hợp (TLIF)",
  })}</duLieuKy>
</root>`;

  const patient2PhieuIn = JSON.stringify({
    code: 0,
    data: [
      {
        maBaoCao: "phieu_phau_thuat",
        maPhieu: "P114",
        dsSoPhieu: [
          {
            soPhieu: "99999999",
            thoiGianThucHien: "2026-11-25T10:00:00+07:00",
            ten2: "[VD1]Phẫu thuật bệnh nhân thứ hai",
            dsDuongDan: [],
            dsChuKy: [],
          },
        ],
      },
    ],
  });

  const fetchedUrls = [];
  const fetchImpl = async (url, init) => {
    fetchedUrls.push({ url, auth: init.headers.Authorization });
    if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/571534?${PHIEU_IN_QUERY}`) {
      return new Response(realPhieuInJson, { status: 200 });
    }
    if (
      url ===
      `${HIS_API_ORIGIN}/api/his/v1/files/ky/2026-11-17/da-ky/36f26df7-a837-4cf7-b57b-a4fad71f86ad/phieu_phau_thuat09.04.xml`
    ) {
      return new Response(realXmlPayload, { status: 200 });
    }
    if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/571535?${PHIEU_IN_QUERY}`) {
      return new Response(patient2PhieuIn, { status: 200 });
    }
    return new Response("Not found", { status: 404 });
  };

  const messageHandler = createMessageHandler({
    fetchImpl,
    storage,
    runtimeId: "ext-e2e-id",
  });
  const runtime = createRuntimeBridge(messageHandler, { id: "ext-e2e-id", origin: HIS_WEB_ORIGIN });

  // 3. Headless initContentApp mounts 0 floating nodes & 0 init RPCs, then handles AUTOFILL_DISCHARGE
  const doc = createStubDocument();
  const win = createStubWindow(`${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/571534`);
  const cleanup = initContentApp({
    doc,
    win,
    runtime,
    loadDischargeModules: async () => ({
      AUTOFILL_MODES: { OVERWRITE_ALL: "OVERWRITE_ALL", FILL_EMPTY_ONLY: "FILL_EMPTY_ONLY" },
      inspectDischargeModalOccupancy: async () => ({
        ok: true,
        hasOccupiedFields: false,
        occupiedFields: [],
      }),
      autofillDischargeModal: async ({ surgeryData }) => ({
        ok: true,
        filledCount: 14,
        skippedCount: 0,
        warningCount: 0,
        warnings: [],
        chanDoan: surgeryData.chanDoan,
      }),
      showDischargeConflictModal: () => {
        throw new Error("Unexpected conflict modal");
      },
    }),
  });

  assert.equal(doc.getElementById("his-surgery-helper-root"), null);
  assert.equal(fetchedUrls.length, 0);

  const autofill571534 = await runtime.dispatchToContent({ type: MESSAGE_TYPES.AUTOFILL_DISCHARGE });
  assert.equal(autofill571534.ok, true);
  assert.equal(autofill571534.filledCount, 14);
  assert.equal(fetchedUrls[0].auth, "Bearer real-e2e-jwt-token");

  const direct571534 = await runtime.sendMessage({
    type: MESSAGE_TYPES.GET_LATEST_SURGERY,
    nbDotDieuTriId: "571534",
  });
  assert.equal(direct571534.ok, true);
  assert.equal(direct571534.data.chanDoan, "Trượt đốt sống L5S1");
  assert.equal(
    direct571534.data.tenDichVu,
    "Cố định cột sống và hàn khớp liên thân đốt cột sống thắt lưng - cùng đường sau qua lỗ liên hợp (TLIF)"
  );

  // 4. Switch to second patient (571535, unsigned P114 without XML chanDoan)
  win.location.href = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/571535`;
  const autofill571535 = await runtime.dispatchToContent({ type: MESSAGE_TYPES.AUTOFILL_DISCHARGE });
  assert.equal(autofill571535.ok, false);
  assert.equal(autofill571535.code, "MISSING_DIAGNOSIS");
  assert.ok(autofill571535.message.includes("Thiếu Chẩn đoán sau phẫu thuật"));
  assert.equal(autofill571535.message.includes("null"), false);

  cleanup();
});

test("Phase 04: Headless content + Popup show F5 guidance on NO_TOKEN/UNAUTHORIZED and guard duplicate clicks", async () => {
  const storage = createMemoryStorageArea();
  const realPhieuInJson = extractResponseJsonFromCurlCapture(REAL_PHIEU_IN_PATH);
  const messageHandler = createMessageHandler({
    fetchImpl: async (url) => {
      if (url.includes("/phieu-in/571534")) return new Response(realPhieuInJson, { status: 200 });
      if (url.includes("phieu_phau_thuat09.04.xml")) {
        return new Response(
          `<root><duLieuKy>{"chanDoan":"Trượt đốt sống L5S1","tenDichVu":"[VD2.T]TLIF"}</duLieuKy></root>`,
          { status: 200 }
        );
      }
      return new Response("{}", { status: 200 });
    },
    storage,
    runtimeId: "ext-e2e-id",
  });

  const baseRuntime = createRuntimeBridge(messageHandler, { id: "ext-e2e-id", origin: HIS_WEB_ORIGIN });
  const doc = createStubDocument();
  const win = createStubWindow(`${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/571534`);
  const cleanup = initContentApp({ doc, win, runtime: baseRuntime });

  const noTokenAutofill = await baseRuntime.dispatchToContent({ type: MESSAGE_TYPES.AUTOFILL_DISCHARGE });
  assert.equal(noTokenAutofill.ok, false);
  assert.ok(noTokenAutofill.message.includes("Vui lòng F5 tải lại trang HIS để lấy phiên đăng nhập mới"));

  // Popup duplicate-click guard while AUTOFILL_DISCHARGE is in-flight
  await storage.set({ [STORAGE_KEYS.BEARER_TOKEN]: "fresh-token" });
  const popupDoc = createPopupDocument();
  let tabSendCount = 0;
  let resolveTabSend;
  await initPopupApp({
    doc: popupDoc,
    win: { isSecureContext: false },
    nav: {},
    runtime: createRuntimeBridge(messageHandler, { id: "ext-e2e-id" }),
    tabs: {
      async query() {
        return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/571534` }];
      },
      sendMessage() {
        tabSendCount += 1;
        return new Promise((resolve) => {
          resolveTabSend = resolve;
        });
      },
    },
  });

  popupDoc.getElementById("autofill-btn").click();
  popupDoc.getElementById("autofill-btn").click(); // duplicate click while busy must be ignored
  await flushMicrotasks();
  assert.equal(tabSendCount, 1);

  resolveTabSend({ ok: true, message: "Đã điền thành công 14 trường." });
  await flushMicrotasks();
  cleanup();
});

test("Phase 04: Toolbar popup reports auth status, active patient ID, and disables actions off-patient", async () => {
  const b64u = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  const validPopupJwt = `${b64u({ alg: "HS256", typ: "JWT" })}.${b64u({
    nhanVienId: 1234,
    user_name: "VD1234",
    full_name: "BS Test",
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.sig`;
  const storage = createMemoryStorageArea();
  await storage.set({
    [STORAGE_KEYS.BEARER_TOKEN]: validPopupJwt,
    [STORAGE_KEYS.TOKEN_CAPTURED_AT]: 1732539600000,
  });

  const realPhieuInJson = extractResponseJsonFromCurlCapture(REAL_PHIEU_IN_PATH);
  const messageHandler = createMessageHandler({
    fetchImpl: async (url) => {
      if (url.includes("/phieu-in/571534")) return new Response(realPhieuInJson, { status: 200 });
      if (url.includes("phieu_phau_thuat09.04.xml")) {
        return new Response(
          `<root><duLieuKy>{"chanDoan":"Trượt đốt sống L5S1","tenDichVu":"[VD2.T]TLIF"}</duLieuKy></root>`,
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    },
    storage,
    runtimeId: "ext-e2e-id",
  });
  const runtime = createRuntimeBridge(messageHandler, { id: "ext-e2e-id" });

  // Case A: Connected HIS + active patient tab
  const docA = createPopupDocument();
  await initPopupApp({
    doc: docA,
    win: { isSecureContext: false },
    nav: {},
    runtime,
    tabs: {
      async query() {
        return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/571534` }];
      },
      async sendMessage() {
        return { ok: true, message: "Đã điền thành công 14 trường." };
      },
    },
  });

  assert.equal(docA.getElementById("auth-error-banner").hidden, true);
  assert.equal(docA.getElementById("autofill-btn").disabled, false);

  docA.getElementById("autofill-btn").click();
  await flushMicrotasks();
  assert.ok(docA.getElementById("autofill-status").textContent.includes("Đã điền thành công 14 trường"));

  // Case B: No token + unrelated tab -> disabled autofill
  const emptyStorage = createMemoryStorageArea();
  const emptyRuntime = createRuntimeBridge(
    createMessageHandler({ storage: emptyStorage, runtimeId: "ext-e2e-id" }),
    { id: "ext-e2e-id" }
  );
  const docB = createPopupDocument();
  await initPopupApp({
    doc: docB,
    win: { isSecureContext: false },
    nav: {},
    runtime: emptyRuntime,
    tabs: {
      async query() {
        return [{ url: "https://example.com" }];
      },
    },
  });

  assert.equal(docB.getElementById("auth-error-banner").hidden, false);
  assert.equal(docB.getElementById("auth-error-text").textContent, "Chưa có token — hãy F5 trang HIS");
  assert.equal(docB.getElementById("autofill-btn").disabled, true);
});
