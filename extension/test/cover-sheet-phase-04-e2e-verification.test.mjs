import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  COVER_SHEET_API_PATH,
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PHIEU_IN_QUERY,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import { buildCoverSheetEditorUrl } from "../src/shared/cover-sheet-domain.js";
import {
  captureBearerFromHeaders,
  createMessageHandler,
} from "../src/background/his-api-service.js";
import { initContentApp } from "../src/content/content-main.js";
import { initPopupApp } from "../src/popup/popup.js";

import { confirmSign } from "./helpers/confirm-sign.mjs";
const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(EXTENSION_ROOT, "..");

const GAN_KI_DIR = resolve(REPO_ROOT, "Flows/Gan-ki-to-bia-BA");
const CLICK_BIA_DIR = resolve(REPO_ROOT, "Flows/Click to bia benh an");

const PRE_SIGN_PHIEU_IN_PATH = resolve(
  GAN_KI_DIR,
  "20261126_221903_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_582732.txt"
);
const PRE_SIGN_COVER_SHEET_GET_PATH = resolve(
  GAN_KI_DIR,
  "20261126_221903_GET_api_his_v1_nb-benh-an-to-bia_582732.txt"
);
const CAPTURED_PUT_PATH = resolve(
  GAN_KI_DIR,
  "20261126_221929_PUT_api_his_v1_nb-benh-an-to-bia_582732.txt"
);
const CAPTURED_POST_TRINH_KY_PATH = resolve(
  GAN_KI_DIR,
  "20261126_221930_POST_api_his_v1_nv-lich-su-ky_trinh-ky.txt"
);
const POST_SIGN_PHIEU_IN_PATH = resolve(
  GAN_KI_DIR,
  "20261126_221932_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_582732.txt"
);
const CLICK_BIA_PHIEU_IN_PATH = resolve(
  CLICK_BIA_DIR,
  "20261126_222148_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_582732.txt"
);

const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const flushMicrotasks = () => new Promise((r) => setTimeout(r, 0));

function extractCurlResponseJson(filePath) {
  const raw = readFileSync(filePath, "utf8");
  const marker = "── RESPONSE BODY ─────────────────────────";
  const markerIndex = raw.indexOf(marker);
  assert.notEqual(markerIndex, -1, `Expected RESPONSE BODY marker in ${filePath}`);
  const bodySlice = raw.slice(markerIndex + marker.length).trim();
  if (bodySlice === "[Empty response]" || bodySlice === "") {
    return null;
  }
  const jsonStart = bodySlice.indexOf("{");
  assert.notEqual(jsonStart, -1, `Expected JSON object in ${filePath}`);
  return JSON.parse(bodySlice.slice(jsonStart));
}

function extractCurlRequestJson(filePath) {
  const raw = readFileSync(filePath, "utf8");
  const dataMarker = "--data-raw";
  const idx = raw.indexOf(dataMarker);
  assert.notEqual(idx, -1, `Expected --data-raw in ${filePath}`);
  const firstQuote = raw.indexOf("'", idx);
  const responseMarker = raw.indexOf("── RESPONSE BODY", firstQuote);
  const lastQuote = raw.lastIndexOf("'", responseMarker);
  assert.ok(firstQuote !== -1 && lastQuote > firstQuote, `Invalid --data-raw bounds in ${filePath}`);
  return JSON.parse(raw.slice(firstQuote + 1, lastQuote));
}

function toBase64Url(utf8Text) {
  const bytes = new TextEncoder().encode(utf8Text);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function createSyntheticJwt(claims) {
  const header = toBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = toBase64Url(JSON.stringify(claims));
  return `${header}.${payload}.synthetic-e2e-signature`;
}

function assertCoverSheetPayloadParity(actual, expected, ignoredKeys = new Set(["uniqKey"]), path = "") {
  if (expected === null || expected === undefined) {
    return;
  }
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), `Expected array at ${path || "<root>"}`);
    assert.equal(actual.length, expected.length, `Array length mismatch at ${path}`);
    for (let i = 0; i < expected.length; i += 1) {
      assertCoverSheetPayloadParity(actual[i], expected[i], ignoredKeys, `${path}[${i}]`);
    }
    return;
  }
  if (typeof expected === "object") {
    assert.ok(
      actual !== null && typeof actual === "object" && !Array.isArray(actual),
      `Expected object at ${path || "<root>"}`
    );
    for (const [key, expectedVal] of Object.entries(expected)) {
      if (ignoredKeys.has(key)) {
        continue;
      }
      const nextPath = path ? `${path}.${key}` : key;
      if (expectedVal === null || expectedVal === undefined) {
        if (key in actual && actual[key] !== null && actual[key] !== undefined) {
          assert.fail(`Expected null/undefined at ${nextPath}, got ${JSON.stringify(actual[key])}`);
        }
        continue;
      }
      assert.ok(key in actual, `Missing expected key ${nextPath}`);
      assertCoverSheetPayloadParity(actual[key], expectedVal, ignoredKeys, nextPath);
    }
    return;
  }
  assert.deepStrictEqual(actual, expected, `Value mismatch at ${path}`);
}

function createTrackedStoragePair(initialLocal = {}, initialSession = {}) {
  const localStore = new Map(Object.entries(initialLocal));
  const sessionStore = new Map(Object.entries(initialSession));
  const listeners = new Set();

  const storageOnChanged = {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
    emit(changes, areaName) {
      for (const fn of listeners) {
        fn(changes, areaName);
      }
    },
  };

  function makeArea(store, areaName) {
    return {
      async get(keys) {
        if (keys == null) return Object.fromEntries(store.entries());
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
      async set(items) {
        const changes = {};
        for (const [k, v] of Object.entries(items ?? {})) {
          const oldValue = store.has(k) ? store.get(k) : undefined;
          store.set(k, v);
          changes[k] = { oldValue, newValue: v };
        }
        if (Object.keys(changes).length > 0) {
          storageOnChanged.emit(changes, areaName);
        }
      },
      async remove(keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        const changes = {};
        for (const k of list) {
          if (store.has(k)) {
            changes[k] = { oldValue: store.get(k), newValue: undefined };
            store.delete(k);
          }
        }
        if (Object.keys(changes).length > 0) {
          storageOnChanged.emit(changes, areaName);
        }
      },
    };
  }

  return {
    local: makeArea(localStore, "local"),
    session: makeArea(sessionStore, "session"),
    storageOnChanged,
    localStore,
    sessionStore,
  };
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

function createRuntimeBridge(messageHandler, sender) {
  return {
    id: "ext-cover-sheet-e2e",
    onMessage: { addListener() {}, removeListener() {} },
    sendMessage(message) {
      return new Promise((resolvePromise) => {
        const keepOpen = messageHandler(message, sender, (response) => {
          resolvePromise(response);
        });
        if (!keepOpen) {
          resolvePromise(undefined);
        }
      });
    },
  };
}

function globToRegex(glob) {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`);
}

function collectStaticEsModuleGraph(entryRelPath, visited = new Set()) {
  if (visited.has(entryRelPath)) return visited;
  visited.add(entryRelPath);

  const absPath = resolve(EXTENSION_ROOT, entryRelPath);
  assert.equal(existsSync(absPath), true, `Missing ES module ${entryRelPath}`);
  const code = readFileSync(absPath, "utf8");

  const importRegex = /\bimport\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
  for (const match of code.matchAll(importRegex)) {
    const specifier = match[1];
    if (!specifier.startsWith(".")) continue;
    const resolvedRel = posix.normalize(posix.join(posix.dirname(entryRelPath), specifier));
    collectStaticEsModuleGraph(resolvedRel, visited);
  }
  return visited;
}

const VALID_NOW_MS = 1_800_000_000_000;
const VALID_EXP_SEC = Math.floor(VALID_NOW_MS / 1000) + 3600;
const SYNTHETIC_CLINICIAN_JWT = createSyntheticJwt({
  id: 10657,
  nhanVienId: 11152,
  user_name: "BM090",
  full_name: "Lê Văn Bình",
  exp: VALID_EXP_SEC,
});

describe("Cover Sheet Phase 04: Real-Fixture E2E Verification, Hardening & Manifest Audit", () => {
  it("1. Real-fixture Floating Widget E2E (582732 Flows/Gan-ki-to-bia-BA/): exact PUT & POST trinh-ky parity, empty 200 OK, and Editor URL", async () => {
    const preSignPhieuIn = extractCurlResponseJson(PRE_SIGN_PHIEU_IN_PATH);
    const preSignCoverSheetGet = extractCurlResponseJson(PRE_SIGN_COVER_SHEET_GET_PATH);
    const expectedPutReq = extractCurlRequestJson(CAPTURED_PUT_PATH);
    const capturedPutResp = extractCurlResponseJson(CAPTURED_PUT_PATH);
    const expectedPostReq = extractCurlRequestJson(CAPTURED_POST_TRINH_KY_PATH);
    const postSignPhieuIn = extractCurlResponseJson(POST_SIGN_PHIEU_IN_PATH);

    const storages = createTrackedStoragePair();
    const captured = await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${SYNTHETIC_CLINICIAN_JWT}` }],
      storages.session
    );
    assert.equal(captured, true);

    const expectedEditorUrl =
      `${HIS_WEB_ORIGIN}/editor/bao-cao/EMR_BA001.1/582732` +
      "?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P478&nbDotDieuTriId=582732&baoCaoId=1002&khongIn=false";

    const networkLog = [];
    let isSignedOnServer = false;

    const fetchImpl = async (url, options = {}) => {
      const method = options.method || "GET";
      networkLog.push({
        method,
        url,
        headers: options.headers ?? {},
        body: options.body ? JSON.parse(options.body) : null,
      });

      if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/582732?${PHIEU_IN_QUERY}`) {
        return new Response(
          JSON.stringify(isSignedOnServer ? postSignPhieuIn : preSignPhieuIn),
          { status: 200 }
        );
      }

      if (
        method === "GET" &&
        url ===
          `${HIS_API_ORIGIN}/${COVER_SHEET_API_PATH}/582732?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P478&nbDotDieuTriId=582732&baoCaoId=1002&khongIn=false`
      ) {
        return new Response(JSON.stringify(preSignCoverSheetGet), { status: 200 });
      }

      if (method === "PUT" && url === `${HIS_API_ORIGIN}/${COVER_SHEET_API_PATH}/582732`) {
        return new Response(JSON.stringify(capturedPutResp), { status: 200 });
      }

      if (method === "POST" && url === `${HIS_API_ORIGIN}/api/his/v1/nv-lich-su-ky/trinh-ky`) {
        isSignedOnServer = true;
        return new Response("", { status: 200 });
      }

      return new Response("Not Found", { status: 404 });
    };

    const handler = createMessageHandler({
      fetchImpl,
      storage: storages.session,
      runtimeId: "ext-cover-sheet-e2e",
      nowMs: VALID_NOW_MS,
    });

    const { doc, win, openedWindows } = createStubDom(
      `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`
    );
    const cleanup = initContentApp({
      doc,
      win,
      nav: {},
      runtime: createRuntimeBridge(handler, { origin: HIS_WEB_ORIGIN }),
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
    });
    await flushMicrotasks();

    // Zero network traffic on mount
    assert.equal(networkLog.length, 0);

    const host = doc.getElementById("his-surgery-helper-root");
    const fabCoverBtn = host.shadowRoot.querySelectorByClass("fab-cover-btn");
    const badge = host.shadowRoot.querySelectorByClass("cover-sheet-badge");
    const signerEl = host.shadowRoot.querySelectorByClass("cover-sheet-signer");
    const signBtn = host.shadowRoot.querySelectorByClass("cover-sheet-sign-btn");
    const openBtn = host.shadowRoot.querySelectorByClass("cover-sheet-open-btn");
    const statusSlot = host.shadowRoot.querySelectorByClass("cover-sheet-status-slot");

    // 1-click sign via Floating Widget
    fabCoverBtn.click();
    confirmSign(fabCoverBtn);
    await flushMicrotasks();
    await flushMicrotasks();

    assert.deepEqual(
      networkLog.map((r) => `${r.method} ${new URL(r.url).pathname}`),
      [
        "GET /api/his/v1/nb-dot-dieu-tri/phieu-in/582732",
        "GET /api/his/v1/nb-benh-an-to-bia/582732",
        "PUT /api/his/v1/nb-benh-an-to-bia/582732",
        "POST /api/his/v1/nv-lich-su-ky/trinh-ky",
        "GET /api/his/v1/nb-dot-dieu-tri/phieu-in/582732",
      ]
    );

    const putReq = networkLog[2];
    const postReq = networkLog[3];

    // Exact header & PUT payload parity against real capture
    assert.equal(putReq.headers.uri, expectedEditorUrl);
    assert.equal(putReq.headers["Content-Type"], "application/json");
    assert.equal("id" in putReq.body, false);
    assert.equal(putReq.body.cdTruocPhauThuatId, "15353");
    assert.equal(putReq.body.cdSauPhauThuatId, "15353");
    assertCoverSheetPayloadParity(putReq.body, expectedPutReq);

    // Exact POST trinh-ky parity against real capture
    assert.equal(postReq.headers.uri, expectedEditorUrl);
    assert.equal(postReq.headers["Content-Type"], "application/json");
    assert.equal(postReq.body.baoCaoId, 1002);
    assert.equal(postReq.body.soPhieu, "582732");
    assert.equal(postReq.body.nbDotDieuTriId, "582732");
    assert.equal(postReq.body.chuKySo, 1);
    assert.equal(postReq.body.viTri, 1);
    assert.equal(postReq.body.nguoiKyId, 11152);
    assert.match(postReq.body.duLieu.uniqKey, UUID_V4_REGEX);
    assert.deepEqual(postReq.body.duLieu.cdTuVong, {});
    assert.deepEqual(postReq.body.duLieu.duLieu1, { thanhTien: null });
    for (const prefix of [
      "benhAn_",
      "cdKhoaKhamBenh_",
      "cdTruocPhauThuat_",
      "cdSauPhauThuat_",
      "cdVaoDieuTri_",
      "khoaNhapVien_",
    ]) {
      const expectedFlattenedKeys = Object.keys(expectedPostReq.duLieu).filter((k) =>
        k.startsWith(prefix)
      );
      assert.ok(expectedFlattenedKeys.length > 0, `Expected flattened keys for ${prefix}`);
      for (const k of expectedFlattenedKeys) {
        assert.ok(k in postReq.body.duLieu, `Missing flattened key ${k}`);
      }
    }
    assertCoverSheetPayloadParity(postReq.body, expectedPostReq, new Set(["uniqKey"]));

    // UI verification (badge, signer, disabled sign buttons, Editor URL)
    assert.equal(badge.textContent, "Đã gán ký");
    assert.equal(badge.className, "cover-sheet-badge badge-ok");
    assert.equal(signerEl.textContent, "Người ký: Lê Văn Bình");
    assert.equal(signBtn.disabled, true);
    assert.equal(fabCoverBtn.disabled, true);
    assert.ok(statusSlot.textContent.includes("Đã gán ký Tờ bìa bệnh án thành công."));

    openBtn.click();
    assert.deepEqual(openedWindows, [
      {
        url: expectedEditorUrl,
        target: "_blank",
        features: "noopener,noreferrer",
      },
    ]);

    cleanup();
  });

  it("2. Real-fixture Toolbar Popup E2E & post-sign idempotency (Flows/Click to bia benh an/ P478 vs P035 disambiguation)", async () => {
    const clickBiaPhieuIn = extractCurlResponseJson(CLICK_BIA_PHIEU_IN_PATH);
    const preSignPhieuIn = extractCurlResponseJson(PRE_SIGN_PHIEU_IN_PATH);
    const preSignCoverSheetGet = extractCurlResponseJson(PRE_SIGN_COVER_SHEET_GET_PATH);
    const capturedPutResp = extractCurlResponseJson(CAPTURED_PUT_PATH);
    const postSignPhieuIn = extractCurlResponseJson(POST_SIGN_PHIEU_IN_PATH);

    const expectedEditorUrl =
      `${HIS_WEB_ORIGIN}/editor/bao-cao/EMR_BA001.1/582732` +
      "?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P478&nbDotDieuTriId=582732&baoCaoId=1002&khongIn=false";

    // Part A: Already-signed real fixture with both P035 (trangThai 0) and P478 (trangThai 10, lichSuKyId 3235452)
    const storagesA = createTrackedStoragePair();
    await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${SYNTHETIC_CLINICIAN_JWT}` }],
      storagesA.session
    );

    const callsA = [];
    const handlerA = createMessageHandler({
      storage: storagesA.session,
      runtimeId: "ext-cover-sheet-e2e",
      nowMs: VALID_NOW_MS,
      fetchImpl: async (url, options = {}) => {
        const method = options.method || "GET";
        callsA.push(`${method} ${new URL(url).pathname}`);
        if (url.includes("/phieu-in/582732")) {
          return new Response(JSON.stringify(clickBiaPhieuIn), { status: 200 });
        }
        if (url.includes("/dm-nhan-vien/tong-hop")) {
          return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    const { doc: popupDocA, win: popupWinA } = createPopupDomFromHtml();
    const createdTabsA = [];
    const runtimeA = createRuntimeBridge(handlerA, { id: "ext-cover-sheet-e2e" });

    await initPopupApp({
      doc: popupDocA,
      win: popupWinA,
      nav: {},
      runtime: runtimeA,
      storage: storagesA.local,
      storageOnChanged: storagesA.storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 11, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
        },
        async create(opts) {
          createdTabsA.push(opts);
        },
      },
    });

    assert.equal(popupDocA.getElementById("cover-sheet-badge").textContent, "Đã gán ký");
    assert.equal(popupDocA.getElementById("cover-sheet-signer").textContent, "Người ký: Lê Văn Bình");
    assert.equal(popupDocA.getElementById("cover-sheet-sign-btn").disabled, true);
    assert.equal(popupDocA.getElementById("cover-sheet-open-btn").disabled, false);

    // Repeat direct ASSIGN_COVER_SHEET_SIGNER call short-circuits with zero PUT/POST
    const repeatAssign = await runtimeA.sendMessage({
      type: MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER,
      nbDotDieuTriId: "582732",
    });
    assert.equal(repeatAssign.ok, true);
    assert.equal(repeatAssign.status, "already_signed");
    assert.equal(repeatAssign.data.lichSuKyId, 3235452);
    assert.equal(
      callsA.some((c) => c.startsWith("PUT ") || c.startsWith("POST ")),
      false,
      "Idempotent signed fixture must issue zero PUT or POST requests"
    );

    popupDocA.getElementById("cover-sheet-open-btn").click();
    assert.deepEqual(createdTabsA, [{ url: expectedEditorUrl }]);

    // Part B: Unsigned -> Popup 1-click sign -> Mở Tờ bìa BA
    const storagesB = createTrackedStoragePair();
    await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${SYNTHETIC_CLINICIAN_JWT}` }],
      storagesB.session
    );

    let signedB = false;
    const callsB = [];
    const handlerB = createMessageHandler({
      storage: storagesB.session,
      runtimeId: "ext-cover-sheet-e2e",
      nowMs: VALID_NOW_MS,
      fetchImpl: async (url, options = {}) => {
        const method = options.method || "GET";
        callsB.push(`${method} ${new URL(url).pathname}`);
        if (url.includes("/phieu-in/582732")) {
          return new Response(
            JSON.stringify(signedB ? postSignPhieuIn : preSignPhieuIn),
            { status: 200 }
          );
        }
        if (url.includes("/dm-nhan-vien/tong-hop")) {
          return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
        }
        if (method === "GET" && url.includes(`/${COVER_SHEET_API_PATH}/582732`)) {
          return new Response(JSON.stringify(preSignCoverSheetGet), { status: 200 });
        }
        if (method === "PUT" && url.includes(`/${COVER_SHEET_API_PATH}/582732`)) {
          return new Response(JSON.stringify(capturedPutResp), { status: 200 });
        }
        if (method === "POST" && url.includes("/nv-lich-su-ky/trinh-ky")) {
          signedB = true;
          return new Response("", { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    const { doc: popupDocB, win: popupWinB } = createPopupDomFromHtml();
    const createdTabsB = [];
    await initPopupApp({
      doc: popupDocB,
      win: popupWinB,
      nav: {},
      runtime: createRuntimeBridge(handlerB, { id: "ext-cover-sheet-e2e" }),
      storage: storagesB.local,
      storageOnChanged: storagesB.storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 12, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
        },
        async create(opts) {
          createdTabsB.push(opts);
        },
      },
    });

    assert.equal(popupDocB.getElementById("cover-sheet-badge").textContent, "Chưa gán ký");
    assert.equal(popupDocB.getElementById("cover-sheet-signer").textContent, "Người ký: BM090 - Lê Văn Bình");

    popupDocB.getElementById("cover-sheet-sign-btn").click();
    confirmSign(popupDocB.getElementById("cover-sheet-sign-btn"));
    await flushMicrotasks();
    await flushMicrotasks();

    assert.equal(popupDocB.getElementById("cover-sheet-badge").textContent, "Đã gán ký");
    assert.equal(popupDocB.getElementById("cover-sheet-signer").textContent, "Người ký: Lê Văn Bình");
    assert.equal(popupDocB.getElementById("cover-sheet-sign-btn").disabled, true);
    assert.equal(callsB.filter((c) => c.startsWith("PUT ")).length, 1);
    assert.equal(callsB.filter((c) => c.startsWith("POST ")).length, 1);

    popupDocB.getElementById("cover-sheet-open-btn").click();
    assert.deepEqual(createdTabsB, [{ url: expectedEditorUrl }]);
  });

  it("3. Hardening scenarios: concurrent Popup+Widget lock, ICD preservation/missing safety, expired JWT eviction, HIS QK003 denial, and SPA race abort", async () => {
    const preSignPhieuIn = extractCurlResponseJson(PRE_SIGN_PHIEU_IN_PATH);
    const preSignCoverSheetGet = extractCurlResponseJson(PRE_SIGN_COVER_SHEET_GET_PATH);
    const capturedPutResp = extractCurlResponseJson(CAPTURED_PUT_PATH);
    const postSignPhieuIn = extractCurlResponseJson(POST_SIGN_PHIEU_IN_PATH);

    // 3A. Concurrent Popup + Floating Widget collision shares Service Worker lock -> exactly 1 PUT & 1 POST
    {
      const storages = createTrackedStoragePair(
        {},
        { [STORAGE_KEYS.BEARER_TOKEN]: SYNTHETIC_CLINICIAN_JWT }
      );
      let putCount = 0;
      let postCount = 0;
      let releaseGetBia;
      const getBiaGate = new Promise((resolvePromise) => {
        releaseGetBia = resolvePromise;
      });

      const handler = createMessageHandler({
        storage: storages.session,
        runtimeId: "ext-cover-sheet-e2e",
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          if (url.includes("/phieu-in/582732")) {
            return new Response(
              JSON.stringify(postCount > 0 ? postSignPhieuIn : preSignPhieuIn),
              { status: 200 }
            );
          }
          if (url.includes("/dm-nhan-vien/tong-hop")) {
            return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
          }
          if (method === "GET" && url.includes(`/${COVER_SHEET_API_PATH}/582732`)) {
            await getBiaGate;
            return new Response(JSON.stringify(preSignCoverSheetGet), { status: 200 });
          }
          if (method === "PUT") {
            putCount += 1;
            return new Response(JSON.stringify(capturedPutResp), { status: 200 });
          }
          if (method === "POST") {
            postCount += 1;
            return new Response("", { status: 200 });
          }
          return new Response("Not Found", { status: 404 });
        },
      });

      const { doc: contentDoc, win: contentWin } = createStubDom(
        `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`
      );
      const cleanup = initContentApp({
        doc: contentDoc,
        win: contentWin,
        nav: {},
        runtime: createRuntimeBridge(handler, { origin: HIS_WEB_ORIGIN }),
        storage: storages.local,
        storageOnChanged: storages.storageOnChanged,
      });

      const { doc: popupDoc, win: popupWin } = createPopupDomFromHtml();
      await initPopupApp({
        doc: popupDoc,
        win: popupWin,
        nav: {},
        runtime: createRuntimeBridge(handler, { id: "ext-cover-sheet-e2e" }),
        storage: storages.local,
        storageOnChanged: storages.storageOnChanged,
        tabs: {
          async query() {
            return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
          },
        },
      });

      // Trigger Widget and Popup signing simultaneously
      contentDoc.getElementById("his-surgery-helper-root").shadowRoot.querySelectorByClass("fab-cover-btn").click();
      confirmSign(contentDoc.getElementById("his-surgery-helper-root").shadowRoot.querySelectorByClass("fab-cover-btn"));
      popupDoc.getElementById("cover-sheet-sign-btn").click();
      confirmSign(popupDoc.getElementById("cover-sheet-sign-btn"));
      await flushMicrotasks();

      releaseGetBia();
      await flushMicrotasks();
      await flushMicrotasks();

      assert.equal(putCount, 1);
      assert.equal(postCount, 1);
      assert.equal(
        contentDoc.getElementById("his-surgery-helper-root").shadowRoot.querySelectorByClass("cover-sheet-badge").textContent,
        "Đã gán ký"
      );
      assert.equal(popupDoc.getElementById("cover-sheet-badge").textContent, "Đã gán ký");
      cleanup();
    }

    // 3B. Partial pre-filled ICD preservation & Missing primary ICD safety
    {
      const storages = createTrackedStoragePair(
        {},
        { [STORAGE_KEYS.BEARER_TOKEN]: SYNTHETIC_CLINICIAN_JWT }
      );
      const recordedPuts = [];
      let scenario = "partial_prefill";

      const handler = createMessageHandler({
        storage: storages.session,
        runtimeId: "ext-cover-sheet-e2e",
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          if (url.includes("/phieu-in/")) {
            return new Response(JSON.stringify(preSignPhieuIn), { status: 200 });
          }
          if (method === "GET" && url.includes(`/${COVER_SHEET_API_PATH}/`)) {
            const record = structuredClone(preSignCoverSheetGet.data);
            if (scenario === "partial_prefill") {
              record.cdTruocPhauThuatId = 99001;
              record.cdSauPhauThuatId = null;
            } else if (scenario === "missing_icd") {
              record.cdTruocPhauThuatId = null;
              record.cdSauPhauThuatId = null;
              record.cdVaoDieuTriId = null;
              record.cdKhoaKhamBenhId = null;
              record.dsCdVaoVienId = [];
              record.benhAn = { id: 582732, dsCdChinhId: [] };
              record.dsCdChinh = [];
            }
            return new Response(JSON.stringify({ code: 0, data: record }), { status: 200 });
          }
          if (method === "PUT") {
            const body = JSON.parse(options.body);
            recordedPuts.push(body);
            return new Response(JSON.stringify({ code: 0, data: body }), { status: 200 });
          }
          if (method === "POST") {
            return new Response("", { status: 200 });
          }
          return new Response("Not Found", { status: 404 });
        },
      });

      const bridge = createRuntimeBridge(handler, { id: "ext-cover-sheet-e2e" });

      // Partial pre-fill preserves cdTruocPhauThuatId=99001 and fills cdSauPhauThuatId="15353"
      const partialRes = await bridge.sendMessage({
        type: MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER,
        nbDotDieuTriId: "582732",
      });
      assert.equal(partialRes.ok, true);
      assert.equal(recordedPuts[0].cdTruocPhauThuatId, 99001);
      assert.equal(recordedPuts[0].cdSauPhauThuatId, "15353");
      assert.deepEqual(partialRes.data.filledDiagnoses, {
        filledPreOp: false,
        filledPostOp: true,
        primaryDiagnosisId: 15353,
      });

      // Missing primary ICD leaves both null cleanly
      scenario = "missing_icd";
      const missingRes = await bridge.sendMessage({
        type: MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER,
        nbDotDieuTriId: "582733",
      });
      assert.equal(missingRes.ok, true);
      assert.equal(recordedPuts[1].cdTruocPhauThuatId, null);
      assert.equal(recordedPuts[1].cdSauPhauThuatId, null);
      assert.deepEqual(missingRes.data.filledDiagnoses, {
        filledPreOp: false,
        filledPostOp: false,
        primaryDiagnosisId: null,
      });
    }

    // 3C. Expired JWT clears session storage and surfaces F5 guidance in Widget & Popup
    {
      const expiredJwt = createSyntheticJwt({
        nhanVienId: 11152,
        user_name: "BM090",
        full_name: "Lê Văn Bình",
        exp: Math.floor(VALID_NOW_MS / 1000) - 30,
      });
      const storages = createTrackedStoragePair(
        {},
        {
          [STORAGE_KEYS.BEARER_TOKEN]: expiredJwt,
          [STORAGE_KEYS.TOKEN_CAPTURED_AT]: VALID_NOW_MS - 60000,
        }
      );
      const handler = createMessageHandler({
        storage: storages.session,
        runtimeId: "ext-cover-sheet-e2e",
        nowMs: VALID_NOW_MS,
        fetchImpl: async () => {
          throw new Error("Network must not be called for expired JWT");
        },
      });

      const { doc: contentDoc, win: contentWin } = createStubDom(
        `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`
      );
      const cleanup = initContentApp({
        doc: contentDoc,
        win: contentWin,
        nav: {},
        runtime: createRuntimeBridge(handler, { origin: HIS_WEB_ORIGIN }),
        storage: storages.local,
        storageOnChanged: storages.storageOnChanged,
      });

      const host = contentDoc.getElementById("his-surgery-helper-root");
      host.shadowRoot.querySelectorByClass("fab-cover-btn").click();
      confirmSign(host.shadowRoot.querySelectorByClass("fab-cover-btn"));
      await flushMicrotasks();

      assert.equal(storages.sessionStore.has(STORAGE_KEYS.BEARER_TOKEN), false);
      assert.ok(
        host.shadowRoot.querySelectorByClass("cover-sheet-status-slot").textContent.includes("F5")
      );
      cleanup();

      // Popup also displays disconnected auth badge even on non-patient page when JWT is expired
      const expiredPopupStorages = createTrackedStoragePair(
        {},
        { [STORAGE_KEYS.BEARER_TOKEN]: expiredJwt }
      );
      const expiredPopupHandler = createMessageHandler({
        storage: expiredPopupStorages.session,
        runtimeId: "ext-cover-sheet-e2e",
        nowMs: VALID_NOW_MS,
      });
      const { doc: popupDoc, win: popupWin } = createPopupDomFromHtml();
      await initPopupApp({
        doc: popupDoc,
        win: popupWin,
        nav: {},
        runtime: createRuntimeBridge(expiredPopupHandler, { id: "ext-cover-sheet-e2e" }),
        storage: expiredPopupStorages.local,
        storageOnChanged: expiredPopupStorages.storageOnChanged,
        tabs: {
          async query() {
            return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru` }];
          },
        },
      });
      assert.equal(
        popupDoc.getElementById("auth-status").textContent,
        "Chưa có token — hãy F5 trang HIS"
      );
    }

    // 3D. HIS code !== 0 (lacking QK003 signing permission) surfaces exact error cleanly without marking signed
    {
      const storages = createTrackedStoragePair(
        {},
        { [STORAGE_KEYS.BEARER_TOKEN]: SYNTHETIC_CLINICIAN_JWT }
      );
      const handler = createMessageHandler({
        storage: storages.session,
        runtimeId: "ext-cover-sheet-e2e",
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          if (url.includes("/phieu-in/582732")) {
            return new Response(JSON.stringify(preSignPhieuIn), { status: 200 });
          }
          if (method === "GET") {
            return new Response(JSON.stringify(preSignCoverSheetGet), { status: 200 });
          }
          if (method === "PUT") {
            return new Response(JSON.stringify(capturedPutResp), { status: 200 });
          }
          if (method === "POST") {
            return new Response(
              JSON.stringify({
                code: 1001,
                message: "Tài khoản không có quyền ký (QK003) tại vị trí này.",
              }),
              { status: 200 }
            );
          }
          return new Response("Not Found", { status: 404 });
        },
      });

      const { doc: contentDoc, win: contentWin } = createStubDom(
        `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`
      );
      const cleanup = initContentApp({
        doc: contentDoc,
        win: contentWin,
        nav: {},
        runtime: createRuntimeBridge(handler, { origin: HIS_WEB_ORIGIN }),
        storage: storages.local,
        storageOnChanged: storages.storageOnChanged,
      });

      const host = contentDoc.getElementById("his-surgery-helper-root");
      host.shadowRoot.querySelectorByClass("fab-cover-btn").click();
      confirmSign(host.shadowRoot.querySelectorByClass("fab-cover-btn"));
      await flushMicrotasks();
      await flushMicrotasks();

      const badge = host.shadowRoot.querySelectorByClass("cover-sheet-badge");
      const statusSlot = host.shadowRoot.querySelectorByClass("cover-sheet-status-slot");
      assert.notEqual(badge.textContent, "Đã gán ký");
      assert.ok(statusSlot.textContent.includes("QK003"));
      assert.equal(host.shadowRoot.querySelectorByClass("cover-sheet-sign-btn").disabled, false);
      cleanup();
    }

    // 3E. SPA navigation mid-signing aborts UI update cleanly without leaking patient A onto patient B
    {
      const storages = createTrackedStoragePair(
        {},
        { [STORAGE_KEYS.BEARER_TOKEN]: SYNTHETIC_CLINICIAN_JWT }
      );
      let releaseSlowSign;
      const slowSignGate = new Promise((resolvePromise) => {
        releaseSlowSign = resolvePromise;
      });

      const handler = createMessageHandler({
        storage: storages.session,
        runtimeId: "ext-cover-sheet-e2e",
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          if (url.includes("/phieu-in/582732")) {
            await slowSignGate;
            return new Response(JSON.stringify(preSignPhieuIn), { status: 200 });
          }
          if (method === "GET") {
            return new Response(JSON.stringify(preSignCoverSheetGet), { status: 200 });
          }
          if (method === "PUT") {
            return new Response(JSON.stringify(capturedPutResp), { status: 200 });
          }
          return new Response("", { status: 200 });
        },
      });

      const { doc: contentDoc, win: contentWin } = createStubDom(
        `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`
      );
      const cleanup = initContentApp({
        doc: contentDoc,
        win: contentWin,
        nav: {},
        runtime: createRuntimeBridge(handler, { origin: HIS_WEB_ORIGIN }),
        storage: storages.local,
        storageOnChanged: storages.storageOnChanged,
      });

      const host = contentDoc.getElementById("his-surgery-helper-root");
      const fabCoverBtn = host.shadowRoot.querySelectorByClass("fab-cover-btn");
      const badge = host.shadowRoot.querySelectorByClass("cover-sheet-badge");
      const statusSlot = host.shadowRoot.querySelectorByClass("cover-sheet-status-slot");

      fabCoverBtn.click();
      confirmSign(fabCoverBtn);
      assert.equal(fabCoverBtn.disabled, true);

      // Navigate to patient 582733 mid-signing
      contentWin.location.href = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582733`;
      contentWin.navigation.dispatch("navigatesuccess");

      assert.equal(badge.textContent, "Chưa kiểm tra");
      assert.equal(fabCoverBtn.disabled, false);

      releaseSlowSign();
      await flushMicrotasks();
      await flushMicrotasks();

      assert.equal(badge.textContent, "Chưa kiểm tra");
      assert.equal(statusSlot.textContent, "");
      cleanup();
    }
  });

  it("4. Manifest V3, CSP, and web_accessible_resources audit covers all content/shared ES modules without extra permissions", () => {
    const manifest = JSON.parse(readFileSync(resolve(EXTENSION_ROOT, "manifest.json"), "utf8"));

    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, [
      "activeTab",
      "storage",
      "webRequest",
      "clipboardWrite",
    ]);
    assert.equal(manifest.permissions.includes("tabs"), false);
    assert.deepEqual(manifest.host_permissions, [
      `${HIS_WEB_ORIGIN}/*`,
      `${HIS_API_ORIGIN}/*`,
    ]);
    assert.equal(manifest.host_permissions.includes("<all_urls>"), false);

    // Strict CSP on popup.html
    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    assert.match(popupHtml, /<script\s+type="module"\s+src="popup\.js"><\/script>/);
    assert.doesNotMatch(popupHtml, /<script(?![^>]*src=)[^>]*>/i);
    assert.doesNotMatch(popupHtml, /\son[a-z]+\s*=/i);

    // Collect full static ES module graphs for content, background, and popup
    const contentGraph = collectStaticEsModuleGraph("src/content/content-main.js");
    collectStaticEsModuleGraph("src/background/service-worker.js");
    collectStaticEsModuleGraph("src/popup/popup.js");

    assert.equal(contentGraph.has("src/shared/cover-sheet-domain.js"), true);

    // Audit every file in src/content/*.js and src/shared/*.js plus full content import graph
    const warEntry = manifest.web_accessible_resources?.[0];
    assert.ok(warEntry);
    assert.deepEqual(warEntry.matches, [`${HIS_WEB_ORIGIN}/*`]);
    const warMatchers = (warEntry.resources ?? []).map(globToRegex);

    const allContentAndShared = [
      ...readdirSync(resolve(EXTENSION_ROOT, "src/content"))
        .filter((f) => f.endsWith(".js"))
        .map((f) => `src/content/${f}`),
      ...readdirSync(resolve(EXTENSION_ROOT, "src/shared"))
        .filter((f) => f.endsWith(".js"))
        .map((f) => `src/shared/${f}`),
    ];

    for (const modPath of new Set([...contentGraph, ...allContentAndShared])) {
      assert.equal(
        warMatchers.some((re) => re.test(modPath)),
        true,
        `Module ${modPath} is not covered by web_accessible_resources`
      );
    }
  });
});
