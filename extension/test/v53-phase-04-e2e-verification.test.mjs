import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  DISCHARGE_MODES,
  FOUR_FORM_PHIEU_IN_QUERY,
  HIS_API_ORIGIN,
  HIS_VDUG_ORIGIN,
  HIS_WEB_ORIGIN,
  LOGIN_SIGN_PERMISSION_ID,
  MESSAGE_TYPES,
  MUC_A_FORM_CODE,
  MUC_A_REPORT_CODE,
  MUC_A_REPORT_ID,
  MUC_B_PHIEU_IN_QUERY,
  PHIEU_IN_QUERY,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import { buildMucAEditorUrl } from "../src/shared/cover-sheet-domain.js";
import {
  captureBearerFromHeaders,
  createMessageHandler,
  getBearerTokenStorageKey,
} from "../src/background/his-api-service.js";
import { initContentApp } from "../src/content/content-main.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");
const FIXTURES_DIR = resolve(__dirname, "fixtures");
const DON_THUOC_DIR = resolve(FIXTURES_DIR, "don-thuoc-566701");
const VO_BA_DIR = resolve(FIXTURES_DIR, "vo-benh-an-587722");
const KI4TO_DIR = resolve(FIXTURES_DIR, "ki-4-to-587722");

const VALID_NOW_MS = 1796286500_000;
const VALID_EXP_SEC = Math.floor(VALID_NOW_MS / 1000) + 3600;

function readJsonFixture(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function makeSyntheticJwt(payload) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  return `${encode({ alg: "RS256", typ: "JWT" })}.${encode(payload)}.synthetic-v53-sig`;
}

const LAN_JWT = makeSyntheticJwt({
  id: 10657,
  nhanVienId: 11152,
  user_name: "BM090",
  full_name: "Lê Văn Bình",
  exp: VALID_EXP_SEC,
});

const VDUG_JWT = makeSyntheticJwt({
  id: 5281,
  nhanVienId: 4586,
  user_name: "VD01263",
  full_name: "Bùi Hải Nam",
  exp: VALID_EXP_SEC,
});

const flushMicrotasks = async (cycles = 12) => {
  for (let i = 0; i < cycles; i += 1) {
    await Promise.resolve();
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 15));
};

function createTrackedStoragePair(localInitial = {}, sessionInitial = {}) {
  const localStore = new Map(Object.entries(localInitial));
  const sessionStore = new Map(Object.entries(sessionInitial));
  const listeners = new Set();

  const storageOnChanged = {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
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
          for (const fn of listeners) fn(changes, areaName);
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
          for (const fn of listeners) fn(changes, areaName);
        }
      },
    };
  }

  return {
    local: makeArea(localStore, "local"),
    session: makeArea(sessionStore, "session"),
    localStore,
    sessionStore,
    storageOnChanged,
  };
}

function createRuntimeBridge(handler, senderDefaults = {}) {
  return {
    id: "ext-v53-phase04",
    lastError: null,
    onMessage: { addListener() {}, removeListener() {} },
    sendMessage(message) {
      return new Promise((resolvePromise) => {
        let settled = false;
        const respond = (response) => {
          if (!settled) {
            settled = true;
            resolvePromise(response);
          }
        };
        const keepOpen = handler(
          message,
          {
            id: "ext-v53-phase04",
            origin: senderDefaults.origin,
            tab: senderDefaults.origin
              ? { url: `${senderDefaults.origin}/quan-ly-noi-tru` }
              : undefined,
          },
          respond
        );
        if (!keepOpen && !settled) {
          settled = true;
          resolvePromise(undefined);
        }
      });
    },
  };
}

function createDomHarness(initialHref = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach`) {
  let href = initialHref;
  let activeElement = null;
  const openedWindows = [];
  const winListeners = new Map();
  const docListeners = new Map();
  const navListeners = new Map();

  function matchesSimple(el, selector) {
    const s = selector.trim();
    if (!s) return false;
    if (s === "*") return true;
    if (s.startsWith("#")) return el.id === s.slice(1);
    if (s.startsWith(".")) return el._className.split(/\s+/).includes(s.slice(1));
    const attrM = s.match(/^\[([^\]=]+)(?:="([^"]*)")?\]$/);
    if (attrM) {
      const val = el.getAttribute(attrM[1]);
      return attrM[2] !== undefined ? val === attrM[2] : val !== null;
    }
    if (/^[a-zA-Z0-9_-]+$/.test(s)) return el.tagName === s.toUpperCase();
    if (s.includes("[")) {
      const idx = s.indexOf("[");
      const base = s.slice(0, idx);
      const attr = s.slice(idx);
      return matchesSimple(el, base) && matchesSimple(el, attr);
    }
    if (s.includes(".")) {
      const [tag, ...classes] = s.split(".");
      if (tag && el.tagName !== tag.toUpperCase()) return false;
      const clsSet = new Set(el._className.split(/\s+/).filter(Boolean));
      return classes.every((c) => clsSet.has(c));
    }
    return false;
  }

  class StubEl {
    constructor(tagName, ownerDocument) {
      this.tagName = String(tagName || "DIV").toUpperCase();
      this.ownerDocument = ownerDocument;
      this.nodeType = this.tagName === "#SHADOW-ROOT" ? 11 : 1;
      this.style = {};
      this.hidden = false;
      this.disabled = false;
      this.selected = false;
      this.type = "";
      this.title = "";
      this._value = "";
      this._id = "";
      this._className = "";
      this._text = "";
      this.children = [];
      this.parentNode = null;
      this.shadowRoot = null;
      this._attrs = new Map();
      this._listeners = new Map();
    }
    get id() {
      return this._id;
    }
    set id(v) {
      this._id = String(v ?? "");
      this._attrs.set("id", this._id);
    }
    get className() {
      return this._className;
    }
    set className(v) {
      this._className = String(v ?? "");
      this._attrs.set("class", this._className);
    }
    get value() {
      if (this.tagName === "SELECT" && !this._value && this.children.length > 0) {
        const sel = this.children.find((c) => c.selected) ?? this.children[0];
        return sel?.value ?? "";
      }
      return this._value;
    }
    set value(v) {
      this._value = String(v ?? "");
      if (this.tagName === "SELECT") {
        for (const opt of this.children) {
          opt.selected = opt.value === this._value;
        }
      }
    }
    get childNodes() {
      return this.children;
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    get textContent() {
      if (this.children.length === 0) return this._text;
      return this._text + this.children.map((c) => c.textContent).join("");
    }
    set textContent(v) {
      this._text = String(v ?? "");
      this.children.length = 0;
    }
    appendChild(child) {
      if (child?.nodeType === 11 && child.isFragment) {
        const batch = [...child.children];
        child.children.length = 0;
        for (const item of batch) {
          item.parentNode = this;
          this.children.push(item);
        }
        return child;
      }
      if (child.parentNode && child.parentNode !== this) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.children.push(child);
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
    setAttribute(name, val) {
      const s = String(val ?? "");
      this._attrs.set(name, s);
      if (name === "id") this._id = s;
      if (name === "class") this._className = s;
      if (name === "hidden") this.hidden = true;
    }
    getAttribute(name) {
      if (name === "id" && this._id) return this._id;
      if (name === "class" && this._className) return this._className;
      return this._attrs.has(name) ? this._attrs.get(name) : null;
    }
    removeAttribute(name) {
      this._attrs.delete(name);
      if (name === "hidden") this.hidden = false;
    }
    attachShadow() {
      const sr = new StubEl("#SHADOW-ROOT", this.ownerDocument);
      sr._host = this;
      this.shadowRoot = sr;
      return sr;
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this._listeners.get(type)?.delete(fn);
    }
    dispatchEvent(event) {
      if (!event.target) event.target = this;
      event.currentTarget = this;
      for (const fn of this._listeners.get(event.type) ?? []) {
        fn(event);
      }
      return !event.defaultPrevented;
    }
    click() {
      if (this.disabled) return;
      this.dispatchEvent({ type: "click", target: this });
    }
    focus() {
      activeElement = this;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }
    querySelectorAll(selector) {
      const selectors = selector
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const hits = [];
      const walk = (node) => {
        for (const child of node.children ?? []) {
          if (selectors.some((sel) => matchesSimple(child, sel))) {
            hits.push(child);
          }
          walk(child);
        }
      };
      walk(this);
      return hits;
    }
    getElementById(targetId) {
      return this.querySelector(`#${targetId}`);
    }
    contains(target) {
      let cur = target;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode ?? null;
      }
      return false;
    }
  }

  const doc = {
    get activeElement() {
      return activeElement;
    },
    createElement: (tag) => new StubEl(tag, doc),
    createDocumentFragment() {
      const frag = new StubEl("#DOCUMENT-FRAGMENT", doc);
      frag.nodeType = 11;
      frag.isFragment = true;
      return frag;
    },
    getElementById(targetId) {
      return doc.body.getElementById(targetId) ?? doc.documentElement.getElementById(targetId);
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
  doc.documentElement = new StubEl("html", doc);
  doc.body = new StubEl("body", doc);
  doc.documentElement.appendChild(doc.body);

  const navigation = {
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
  };

  const win = {
    isSecureContext: true,
    location: {
      get href() {
        return href;
      },
      set href(next) {
        href = next;
      },
    },
    navigation,
    open(url, target, features) {
      openedWindows.push({ url, target, features });
      return {};
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const fn of winListeners.get(event.type) ?? []) fn(event);
    },
    navigateTo(nextUrl) {
      href = nextUrl;
      navigation.dispatch("navigatesuccess");
    },
  };

  return { doc, win, openedWindows };
}

function createPopupDomFromHtml(href = `${HIS_VDUG_ORIGIN}/popup.html`) {
  const { doc, win } = createDomHarness(href);
  const html = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");

  // Parse actual element IDs and tab/panel ordering from popup.html
  const idMatches = [...html.matchAll(/<([a-zA-Z0-9-]+)\b([^>]*\bid="([^"]+)"[^>]*)>/g)];
  const tabList = doc.createElement("div");
  tabList.setAttribute("role", "tablist");
  doc.body.appendChild(tabList);

  const elements = {};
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
    const classMatch = attrs.match(/\bclass="([^"]+)"/);
    if (classMatch) el.className = classMatch[1];

    if (id === "tab-discharge" || id === "tab-consultation") {
      tabList.appendChild(el);
    } else {
      doc.body.appendChild(el);
    }
    elements[id] = el;
  }

  return { doc, win, html, elements };
}

describe("v5.3 Phase 04: ganki-donthuoc E2E Replay, Dual-Origin Mục A Tab 2 Flow & Static Security Audit", () => {
  it("1. LAN Origin (10.212.1.100) ganki-donthuoc (566701) Replay: RA_VIEN default, Speed Dial P036->P060->skip P1324->P025, P054 preservation & [hidden] CSS", async () => {
    const phieuIn566701Pre = readJsonFixture(resolve(DON_THUOC_DIR, "phieu-in-566701-001.json"));
    const phieuIn006MucASigned = readJsonFixture(resolve(VO_BA_DIR, "phieu-in-201-muc-a-signed.json"));
    const donThuoc29960860 = readJsonFixture(resolve(DON_THUOC_DIR, "don-thuoc-29960860.json"));
    const trinhKyP025Resp = readJsonFixture(resolve(DON_THUOC_DIR, "trinh-ky-p025-response.json"));
    const phieuRaVienTemplate = readJsonFixture(resolve(KI4TO_DIR, "phieu-ra-vien-587722.json"));
    const gcnPtTemplate = readJsonFixture(resolve(KI4TO_DIR, "giay-chung-nhan-pt-tt-20119758.json"));
    const quyenKy3 = readJsonFixture(resolve(KI4TO_DIR, "quyen-ky-3.json"));

    const storages = createTrackedStoragePair(
      { [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS } },
      {}
    );
    await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${LAN_JWT}` }],
      storages.session,
      { requestUrl: `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/566701` }
    );

    const server = {
      p036Signed: false,
      p060Signed: false,
      p025Signed: false,
      requests: [],
      trinhKyPosts: [],
    };

    const fetchImpl = async (url, options = {}) => {
      const method = options.method || "GET";
      const parsed = new URL(url);
      assert.equal(parsed.origin, HIS_API_ORIGIN);
      assert.equal(options.headers?.Authorization, `Bearer ${LAN_JWT}`);

      const body = options.body ? JSON.parse(options.body) : null;
      server.requests.push({ method, pathname: parsed.pathname, search: parsed.search, headers: options.headers ?? {}, body });

      if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/noi-tru/566701") {
        return new Response(
          JSON.stringify({ code: 0, data: { id: 566701, diaChi: "Thôn 1, Xã Mẫu, Hà Nội" } }),
          { status: 200 }
        );
      }

      if (parsed.pathname === "/api/his/v1/nb-chuyen-vien") {
        // Return pre-created P054 referral slip metadata when queried during GET_REFERRAL_STATUS
        return new Response(
          JSON.stringify({
            code: 0,
            data: [{ id: 47780, soPhieu: "25999/2026/GCT", vienChuyenDen: { ten: "BV Đa khoa Mẫu" } }],
          }),
          { status: 200 }
        );
      }

      if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-in/566701") {
        if (parsed.searchParams.get("maManHinh") === "006") {
          return new Response(JSON.stringify(phieuIn006MucASigned), { status: 200 });
        }
        const cloned = structuredClone(phieuIn566701Pre);
        if (server.p036Signed) {
          const p036 = cloned.data.find((x) => x.ma === "P036");
          p036.dsSoPhieu[0].trangThai = 10;
          p036.dsSoPhieu[0].lichSuKyId = 3415081;
        }
        if (server.p060Signed) {
          const p060 = cloned.data.find((x) => x.ma === "P060");
          p060.dsSoPhieu[0].trangThai = 10;
          p060.dsSoPhieu[0].lichSuKyId = 3415082;
        }
        if (server.p025Signed) {
          const p025 = cloned.data.find((x) => x.ma === "P025");
          p025.dsSoPhieu[0].trangThai = 10;
          p025.dsSoPhieu[0].lichSuKyId = 3415085;
          p025.dsSoPhieu[0].dsChuKy = [{ id: 3415085, chuKySo: 1, nguoiKyId: 11152, tenNguoiKy: "Lê Văn Bình", trangThai: 10 }];
        }
        return new Response(JSON.stringify(cloned), { status: 200 });
      }

      if (parsed.pathname === "/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien") {
        const permId = parsed.searchParams.get("dsQuyenKyId");
        assert.equal(permId, String(LOGIN_SIGN_PERMISSION_ID));
        const catalog = structuredClone(quyenKy3);
        catalog.data.push({ id: 11152, ma: "BM090", taiKhoan: "BM090", ten: "Lê Văn Bình" });
        return new Response(JSON.stringify(catalog), { status: 200 });
      }

      if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-ra-vien/566701") {
        const res = structuredClone(phieuRaVienTemplate);
        res.data.id = 29960801;
        res.data.nbDotDieuTriId = 566701;
        return new Response(JSON.stringify(res), { status: 200 });
      }

      if (parsed.pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt/pt-tt/giay-chung-nhan-pt-tt") {
        const res = structuredClone(gcnPtTemplate);
        res.data[0].id = 29960802;
        res.data[0].nbDotDieuTriId = 566701;
        res.data[0].soPhieu = "20389027";
        return new Response(JSON.stringify(res), { status: 200 });
      }

      if (parsed.pathname === "/api/his/v1/nb-dv-thuoc/don-thuoc") {
        assert.equal(parsed.searchParams.get("nbDotDieuTriId"), "566701");
        assert.equal(parsed.searchParams.get("dsDonThuocId"), "2889428");
        assert.equal(parsed.searchParams.get("maPhieuIn"), "P025");
        assert.equal(parsed.searchParams.get("maViTri"), "00101");
        return new Response(JSON.stringify(donThuoc29960860), { status: 200 });
      }

      if (method === "POST" && parsed.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
        server.trinhKyPosts.push({ body, headers: options.headers ?? {} });
        if (body.baoCaoDaInId === 29960801) server.p036Signed = true;
        if (body.baoCaoDaInId === 29960802) server.p060Signed = true;
        if (body.baoCaoDaInId === 29960860) {
          server.p025Signed = true;
          return new Response(JSON.stringify(trinhKyP025Resp), { status: 200 });
        }
        return new Response("", { status: 200 });
      }

      return new Response("Not Found", { status: 404 });
    };

    const handler = createMessageHandler({
      fetchImpl,
      storage: storages.session,
      settingsStorage: storages.local,
      runtimeId: "ext-v53-phase04",
      nowMs: VALID_NOW_MS,
    });

    const dom = createDomHarness(`${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/566701`);
    const cleanup = initContentApp({
      doc: dom.doc,
      win: dom.win,
      nav: dom.win.navigation,
      runtime: createRuntimeBridge(handler, { origin: HIS_WEB_ORIGIN }),
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
    });
    await flushMicrotasks();

    // 1A. Zero mount RPCs + default RA_VIEN visibility + CSS [hidden] rules
    assert.equal(server.requests.length, 0);
    const sr = dom.doc.getElementById("his-surgery-helper-root").shadowRoot;
    const styleText = sr.children.find((el) => el.tagName === "STYLE").textContent;
    for (const hiddenRule of [
      ".referral-p054-badge[hidden]",
      ".referral-p025-badge[hidden]",
      ".discharge-action-btn[hidden]",
      ".referral-action-btn[hidden]",
      ".fab-discharge-btn[hidden]",
      ".fab-referral-btn[hidden]",
    ]) {
      assert.equal(styleText.includes(hiddenRule), true, `WIDGET_STYLES must contain ${hiddenRule}`);
    }
    const cssHiddenBlock = styleText.match(/\.referral-p054-badge\[hidden\][\s\S]*?display:\s*none;/);
    assert.ok(cssHiddenBlock, "WIDGET_STYLES must enforce display: none for [hidden] badges/buttons");

    const popupCss = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.css"), "utf8");
    for (const hiddenRule of [".badge[hidden]", ".btn[hidden]"]) {
      assert.equal(popupCss.includes(hiddenRule), true, `popup.css must contain ${hiddenRule}`);
    }
    assert.match(popupCss, /\.badge\[hidden\]\s*\{[\s\S]*?display:\s*none;/);
    assert.match(popupCss, /\.btn\[hidden\]\s*\{[\s\S]*?display:\s*none;/);

    const fabDischargeBtn = sr.querySelector(".fab-discharge-btn");
    const fabReferralBtn = sr.querySelector(".fab-referral-btn");
    const dischargeActionBtn = sr.querySelector(".discharge-action-btn");
    const referralActionBtn = sr.querySelector(".referral-action-btn");
    const p025Badge = sr.querySelector(".referral-p025-badge");
    const p054Badge = sr.querySelector(".referral-p054-badge");

    assert.equal(sr.querySelector(".referral-title").textContent, "4 tờ Ra viện");
    assert.equal(fabDischargeBtn.hidden, false);
    assert.equal(fabDischargeBtn.textContent, "Gán kí 4 tờ ra viện");
    assert.equal(dischargeActionBtn.hidden, false);
    assert.equal(dischargeActionBtn.textContent, "Gán kí 4 tờ ra viện");
    assert.equal(p025Badge.hidden, false);

    assert.equal(fabReferralBtn.hidden, true);
    assert.equal(referralActionBtn.hidden, true);
    assert.equal(p054Badge.hidden, true);

    // Pre-hydrate 5-form status (captures P054 slip 25999/2026/GCT metadata)
    sr.querySelector(".referral-check-btn").click();
    await flushMicrotasks();
    assert.equal(sr.querySelector(".referral-badge").textContent, "0/4 đã ký");

    // 1B. Expand Speed Dial & click "Gán kí 4 tờ ra viện" (.fab-discharge-btn)
    sr.querySelector(".fab-launcher-btn").click();
    assert.equal(fabDischargeBtn.getAttribute("tabindex"), "0");
    assert.equal(fabReferralBtn.getAttribute("tabindex"), "-1");

    const reqCountBeforeSign = server.requests.length;
    fabDischargeBtn.click();
    await flushMicrotasks(20);

    const signRequests = server.requests.slice(reqCountBeforeSign);
    assert.equal(
      signRequests.some((r) => r.search.includes("dsQuyenKyId=2202")),
      false,
      "Must issue 0 dsQuyenKyId=2202 calls during RA_VIEN signing"
    );
    assert.equal(
      signRequests.some((r) => r.pathname.includes("/nb-chuyen-vien")),
      false,
      "Must issue 0 /nb-chuyen-vien calls during RA_VIEN signing"
    );

    assert.deepEqual(
      server.trinhKyPosts.map((p) => p.body),
      [
        { baoCaoDaInId: 29960801, trinhKyVaiTroId: null, nguoiKyId: 11152 },
        { baoCaoDaInId: 29960802, trinhKyVaiTroId: null, nguoiKyId: 11152 },
        { baoCaoDaInId: 29960860, trinhKyVaiTroId: null, nguoiKyId: 11152 },
      ]
    );
    assert.ok(
      server.trinhKyPosts.every(
        (p) => p.headers.uri === `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/566701`
      )
    );

    assert.equal(sr.querySelector(".referral-p036-badge").textContent, "P036: Đã ký");
    assert.equal(sr.querySelector(".referral-p060-badge").textContent, "P060: Đã ký");
    assert.equal(sr.querySelector(".referral-p1324-badge").textContent, "P1324: Không có");
    assert.equal(sr.querySelector(".referral-p025-badge").textContent, "P025: Đã ký");
    assert.equal(sr.querySelector(".referral-badge").textContent, "3/4 đã ký");
    assert.equal(dischargeActionBtn.disabled, false, "Must stay unlocked when P1324 is missing");
    assert.equal(fabDischargeBtn.disabled, false);
    assert.ok(
      sr.querySelector(".referral-status-slot").textContent.includes("Bỏ qua tờ chưa phát sinh: P1324")
    );

    // 1C. Toggle to Chuyển tuyến (0 RPCs) -> P054 metadata preserved from pre-sign GET_REFERRAL_STATUS
    const reqCountBeforeToggle = server.requests.length;
    sr.querySelector('[data-mode="chuyen_tuyen"]').click();
    assert.equal(server.requests.length, reqCountBeforeToggle, "Mode toggle must make 0 RPCs");
    assert.equal(sr.querySelector(".referral-title").textContent, "4 tờ Chuyển tuyến");
    assert.equal(fabReferralBtn.hidden, false);
    assert.equal(fabReferralBtn.getAttribute("tabindex"), "0");
    assert.equal(referralActionBtn.hidden, false);
    assert.equal(p054Badge.hidden, false);
    assert.equal(fabDischargeBtn.hidden, true);
    assert.equal(fabDischargeBtn.getAttribute("tabindex"), "-1");
    assert.equal(dischargeActionBtn.hidden, true);
    assert.equal(p025Badge.hidden, true);
    assert.ok(
      sr.querySelector(".referral-info").textContent.includes("25999/2026/GCT"),
      "Cached P054 soPhieu metadata must survive SIGN_DISCHARGE_FOUR_FORMS"
    );

    // Tab 2 Mục A [HC] check renders P123 Đã ký from phieu-in-566701-001.json
    sr.querySelector(".muc-a-check-btn").click();
    await flushMicrotasks();
    assert.equal(sr.querySelector(".muc-a-badge").textContent, "Đã ký");
    assert.equal(sr.querySelector(".muc-a-subbadge").textContent, "Mục A [HC]: Đã ký");

    cleanup();
  });

  it("2. External Origin (https://his.vdug.org) Popup E2E: Thiếu P025 -> Tab 2 Mục A [HC] cache reuse & EMR_BA012 -> Multi-Rx P025 4/4 Lock", async () => {
    const phieuIn201MucAUnsigned = readJsonFixture(resolve(VO_BA_DIR, "phieu-in-201-muc-a-unsigned.json"));
    const donThuoc29960860 = readJsonFixture(resolve(DON_THUOC_DIR, "don-thuoc-29960860.json"));

    // Adjust vo-benh-an P478 & P116 to signed while P123 stays unsigned
    const phieuIn006Signed = structuredClone(phieuIn201MucAUnsigned);
    const p478 = phieuIn006Signed.data.find((x) => x.ma === "P478");
    p478.dsSoPhieu[0].trangThai = 10;
    p478.dsSoPhieu[0].lichSuKyId = 3235452;
    const p116 = phieuIn006Signed.data.find((x) => x.ma === "P116");
    p116.dsSoPhieu[0].trangThai = 10;
    p116.dsSoPhieu[0].lichSuKyId = 3389224;

    const storages = createTrackedStoragePair(
      { [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS } },
      {}
    );
    await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${VDUG_JWT}` }],
      storages.session,
      { requestUrl: `${HIS_VDUG_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/587722` }
    );

    const server = {
      p025Prescribed: false,
      p025Rx1Signed: false,
      p025Rx2Signed: false,
      phieuIn006Calls: 0,
      requests: [],
      trinhKyPosts: [],
    };

    const fetchImpl = async (url, options = {}) => {
      const method = options.method || "GET";
      const parsed = new URL(url);
      assert.equal(parsed.origin, HIS_VDUG_ORIGIN);
      const body = options.body ? JSON.parse(options.body) : null;
      server.requests.push({ method, pathname: parsed.pathname, search: parsed.search, body, headers: options.headers ?? {} });

      if (parsed.pathname === "/api/his/v1/dm-nhan-vien/tong-hop") {
        return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/noi-tru/587722") {
        return new Response(JSON.stringify({ code: 0, data: { id: 587722, diaChi: "Hà Nội" } }), { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/nb-chuyen-vien") {
        return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-in/587722") {
        if (parsed.searchParams.get("maManHinh") === "006") {
          server.phieuIn006Calls += 1;
          return new Response(JSON.stringify(phieuIn006Signed), { status: 200 });
        }
        // maManHinh=001: P036, P060, P1324 signed; P025 initially missing, then 2 prescriptions
        const data = [
          {
            ma: "P036",
            baoCaoId: 128,
            maBaoCao: "EMR_BA070",
            dsSoPhieu: [{ maPhieu: "P036", maBaoCao: "EMR_BA070", baoCaoId: 128, soPhieu: "587722", trangThai: 10, lichSuKyId: 101 }],
          },
          {
            ma: "P060",
            baoCaoId: 130,
            maBaoCao: "giay_chung_nhan_phau_thuat",
            dsSoPhieu: [{ maPhieu: "P060", maBaoCao: "giay_chung_nhan_phau_thuat", baoCaoId: 130, soPhieu: "20119758", trangThai: 10, lichSuKyId: 102 }],
          },
          {
            ma: "P1324",
            baoCaoId: 53,
            maBaoCao: "EMR_BA125",
            dsSoPhieu: [{ maPhieu: "P1324", maBaoCao: "EMR_BA125", baoCaoId: 53, soPhieu: "587722", trangThai: 10, lichSuKyId: 103 }],
          },
          ...(server.p025Prescribed
            ? [
                {
                  ma: "P025",
                  baoCaoId: 124,
                  maBaoCao: "don_thuoc",
                  dsSoPhieu: [
                    {
                      maPhieu: "P025",
                      maBaoCao: "don_thuoc",
                      baoCaoId: 124,
                      soPhieu: "2889401",
                      trangThai: server.p025Rx1Signed ? 10 : 0,
                      lichSuKyId: server.p025Rx1Signed ? 501 : null,
                      dsChuKy: [],
                    },
                    {
                      ma: "P025",
                      maBaoCao: "don_thuoc",
                      baoCaoId: 124,
                      soPhieu: "2889402",
                      trangThai: server.p025Rx2Signed ? 10 : 0,
                      lichSuKyId: server.p025Rx2Signed ? 502 : null,
                      dsChuKy: [],
                    },
                  ],
                },
              ]
            : []),
        ];
        return new Response(JSON.stringify({ code: 0, data }), { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien") {
        assert.equal(parsed.searchParams.get("dsQuyenKyId"), String(LOGIN_SIGN_PERMISSION_ID));
        return new Response(
          JSON.stringify({ code: 0, data: [{ id: 4586, ma: "VD01263", ten: "Bùi Hải Nam" }] }),
          { status: 200 }
        );
      }
      if (parsed.pathname === "/api/his/v1/nb-dv-thuoc/don-thuoc") {
        const soPhieu = parsed.searchParams.get("dsDonThuocId");
        const cloned = structuredClone(donThuoc29960860);
        cloned.data[0].nbDotDieuTriId = 587722;
        cloned.data[0].soPhieu = soPhieu;
        cloned.data[0].id = soPhieu === "2889401" ? 9901 : 9902;
        return new Response(JSON.stringify(cloned), { status: 200 });
      }
      if (method === "POST" && parsed.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
        server.trinhKyPosts.push({ body, headers: options.headers ?? {} });
        if (body.baoCaoDaInId === 9901) server.p025Rx1Signed = true;
        if (body.baoCaoDaInId === 9902) server.p025Rx2Signed = true;
        return new Response("", { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/nb-bien-ban-hoi-chan") {
        return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const handler = createMessageHandler({
      fetchImpl,
      storage: storages.session,
      settingsStorage: storages.local,
      runtimeId: "ext-v53-phase04",
      nowMs: VALID_NOW_MS,
    });

    const popupSim = createPopupDomFromHtml(`${HIS_VDUG_ORIGIN}/popup.html`);
    const createdTabs = [];
    await initPopupApp({
      doc: popupSim.doc,
      win: popupSim.win,
      nav: popupSim.win.navigation,
      runtime: createRuntimeBridge(handler),
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 88, url: `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
        },
        async create(opts) {
          createdTabs.push(opts);
          return opts;
        },
      },
    });
    await flushMicrotasks();

    const pDoc = popupSim.doc;
    // 2A. Tab 1 initial state: Cover Sheet = "Đã gán ký" (badge-ok), 4-form Discharge = "Thiếu P025" (badge-warn) + enabled button
    assert.equal(pDoc.getElementById("origin-chip").textContent, "his.vdug.org");
    assert.equal(pDoc.getElementById("cover-sheet-badge").textContent, "Đã gán ký");
    assert.match(pDoc.getElementById("cover-sheet-badge").className, /badge-ok/);
    assert.equal(pDoc.getElementById("cover-sheet-sign-btn").disabled, true);

    assert.equal(pDoc.getElementById("referral-badge").textContent, "Thiếu P025");
    assert.match(pDoc.getElementById("referral-badge").className, /badge-warn/);
    assert.equal(pDoc.getElementById("referral-p025-badge").textContent, "P025: Chưa có đơn");
    assert.equal(pDoc.getElementById("discharge-sign-btn").disabled, false);

    // 2B. Switch to Tab 2 -> 0 duplicate GET_COVER_SHEET_STATUS calls, Mục A [HC] above P205 with "Thiếu Mục A [HC]"
    const phieuIn006CallsBeforeTab2 = server.phieuIn006Calls;
    pDoc.getElementById("tab-consultation").click();
    await flushMicrotasks();
    assert.equal(
      server.phieuIn006Calls,
      phieuIn006CallsBeforeTab2,
      "Tab 2 must reuse cached Mục A state from Tab 1 without duplicate 006 phieu-in calls"
    );

    const popupHtml = popupSim.html;
    const mucAIdx = popupHtml.indexOf('id="muc-a-section"');
    const p205Idx = popupHtml.indexOf("Trích biên bản hội chẩn");
    assert.ok(mucAIdx > 0 && p205Idx > mucAIdx, "Mục A [HC] must sit above P205 in Tab 2");

    assert.equal(pDoc.getElementById("muc-a-badge").textContent, "Thiếu Mục A [HC]");
    assert.match(pDoc.getElementById("muc-a-badge").className, /badge-warn/);
    assert.equal(pDoc.getElementById("muc-a-subbadge").textContent, "Mục A [HC]: Chưa ký");
    assert.equal(pDoc.getElementById("muc-a-open-btn").disabled, false);

    pDoc.getElementById("muc-a-open-btn").click();
    assert.deepEqual(createdTabs, [
      { url: buildMucAEditorUrl("587722", null, HIS_VDUG_ORIGIN) },
    ]);

    // 2C. Clinician prescribes 2 P025 items -> return to Tab 1 & click "Gán kí 4 tờ ra viện" -> signs both -> 4/4 lock
    server.p025Prescribed = true;
    pDoc.getElementById("tab-discharge").click();
    pDoc.getElementById("discharge-sign-btn").click();
    await flushMicrotasks(20);

    assert.deepEqual(
      server.trinhKyPosts.map((p) => p.body),
      [
        { baoCaoDaInId: 9901, trinhKyVaiTroId: null, nguoiKyId: 4586 },
        { baoCaoDaInId: 9902, trinhKyVaiTroId: null, nguoiKyId: 4586 },
      ]
    );
    assert.equal(
      server.requests.some((r) => r.search.includes("dsQuyenKyId=2202")),
      false
    );
    assert.equal(
      server.requests.some((r) => r.pathname.includes("/nb-chuyen-vien/phieu-chuyen-vien")),
      false
    );
    assert.equal(pDoc.getElementById("referral-badge").textContent, "Đủ 4/4");
    assert.match(pDoc.getElementById("referral-badge").className, /badge-ok/);
    assert.equal(pDoc.getElementById("referral-p025-badge").textContent, "P025: 2/2 đã ký");
    assert.equal(pDoc.getElementById("discharge-sign-btn").textContent, "Đã gán ký");
    assert.equal(pDoc.getElementById("discharge-sign-btn").disabled, true);
  });

  it("3. Static MV3 Manifest, Security Sinks, Shared Module Purity, Clean ESM Imports & Anonymized Fixture Audit", async () => {
    const manifest = readJsonFixture(resolve(EXTENSION_ROOT, "manifest.json"));
    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, ["activeTab", "storage", "webRequest", "clipboardWrite"]);
    assert.deepEqual(manifest.host_permissions, [
      `${HIS_WEB_ORIGIN}/*`,
      `${HIS_API_ORIGIN}/*`,
      `${HIS_VDUG_ORIGIN}/*`,
    ]);

    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    assert.match(popupHtml, /<script\s+type="module"\s+src="popup\.js"><\/script>/);
    assert.doesNotMatch(popupHtml, /<script(?![^>]*src=)[^>]*>/i);
    assert.doesNotMatch(popupHtml, /\son[a-z]+\s*=/i);

    function globToRegex(glob) {
      const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]+");
      return new RegExp(`^${escaped}$`);
    }
    const warEntry = manifest.web_accessible_resources?.[0];
    assert.ok(warEntry);
    assert.deepEqual(warEntry.matches, [`${HIS_WEB_ORIGIN}/*`, `${HIS_VDUG_ORIGIN}/*`]);
    const warMatchers = (warEntry.resources ?? []).map(globToRegex);

    const allSrcFiles = [];
    for (const dir of ["shared", "content", "background", "popup"]) {
      for (const f of readdirSync(resolve(EXTENSION_ROOT, "src", dir))) {
        if (f.endsWith(".js")) allSrcFiles.push(`src/${dir}/${f}`);
      }
    }

    for (const modPath of allSrcFiles.filter((f) => f.startsWith("src/content/") || f.startsWith("src/shared/"))) {
      assert.equal(
        warMatchers.some((re) => re.test(modPath)),
        true,
        `${modPath} must be covered by web_accessible_resources`
      );
    }

    for (const relPath of allSrcFiles) {
      const code = readFileSync(resolve(EXTENSION_ROOT, relPath), "utf8");
      const stripped = code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      assert.equal(/\beval\s*\(/.test(stripped), false, `Forbidden eval() in ${relPath}`);
      assert.equal(/\bnew\s+Function\b/.test(stripped), false, `Forbidden new Function in ${relPath}`);
      assert.equal(/\bdocument\.write\b/.test(stripped), false, `Forbidden document.write in ${relPath}`);
      assert.equal(/insertAdjacentHTML|outerHTML/.test(stripped), false, `Forbidden HTML sink in ${relPath}`);
      assert.equal(/eyJhbGci/.test(code), false, `Hardcoded JWT in ${relPath}`);
      if (stripped.includes("innerHTML") && relPath !== "src/content/discharge-autofill-engine.js") {
        assert.fail(`Unexpected innerHTML in ${relPath}`);
      }
      if (stripped.includes('querySelectorAll("*")') || stripped.includes("querySelectorAll('*')")) {
        assert.fail(`Forbidden querySelectorAll('*') in ${relPath}`);
      }
      if (relPath.startsWith("src/shared/")) {
        assert.equal(/\b(window|document)\b/.test(stripped), false, `DOM global leaked in ${relPath}`);
        if (relPath !== "src/shared/discharge-settings.js") {
          assert.equal(/\bchrome\b/.test(stripped), false, `chrome.* leaked in ${relPath}`);
        }
      }
    }

    for (const relPath of allSrcFiles) {
      if (relPath === "src/content/content.js") continue;
      await import(pathToFileURL(resolve(EXTENSION_ROOT, relPath)).href);
    }

    // Verify anonymized don-thuoc-566701 fixtures
    const donThuocFiles = readdirSync(DON_THUOC_DIR).filter((f) => f.endsWith(".json")).sort();
    assert.deepEqual(donThuocFiles, [
      "don-thuoc-29960860.json",
      "phieu-in-566701-001.json",
      "trinh-ky-p025-response.json",
    ]);
    for (const f of donThuocFiles) {
      const raw = readFileSync(resolve(DON_THUOC_DIR, f), "utf8");
      assert.equal(raw.includes("eyJhbGci"), false, `JWT leaked in ${f}`);
      assert.equal(raw.includes('"trace"'), false, `Server trace leaked in ${f}`);
      JSON.parse(raw);
    }
    const phieuIn566701 = readJsonFixture(resolve(DON_THUOC_DIR, "phieu-in-566701-001.json"));
    assert.equal(phieuIn566701.data.some((d) => d.ma === "P1324"), false, "Must omit P1324 matching capture");
    assert.equal(phieuIn566701.data.some((d) => d.ma === "P025"), true);
    assert.equal(phieuIn566701.data.some((d) => d.ma === "P123"), true);

    // Ensure no test file imports external gitignored capture folders
    const testFiles = readdirSync(resolve(EXTENSION_ROOT, "test")).filter((f) => f.endsWith(".test.mjs"));
    for (const tf of testFiles) {
      const src = readFileSync(resolve(EXTENSION_ROOT, "test", tf), "utf8");
      assert.equal(
        /\.\.\/(?:Check_vo_benh-an|Flows|Ki-4-to|all-flow|ganki-donthuoc)\b/.test(src),
        false,
        `External capture dependency found in ${tf}`
      );
    }
  });
});
