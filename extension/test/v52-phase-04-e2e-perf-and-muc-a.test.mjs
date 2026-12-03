import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  CONFLICT_CHOICES,
  DEFAULT_DISCHARGE_SETTINGS,
  HIS_API_ORIGIN,
  HIS_VDUG_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  MUC_A_FORM_CODE,
  MUC_A_REPORT_CODE,
  MUC_A_REPORT_ID,
  MUC_B_PHIEU_IN_QUERY,
  PHIEU_IN_QUERY,
  STAFF_CATALOG_TTL_MS,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import {
  buildMucAEditorUrl,
  extractMucASignStatus,
  selectMucAForm,
} from "../src/shared/cover-sheet-domain.js";
import {
  captureBearerFromHeaders,
  clearBearerToken,
  createMessageHandler,
  fetchStaffDirectory,
} from "../src/background/his-api-service.js";
import { buildLabelIndex } from "../src/content/antd-dom-helpers.js";
import { inspectDischargeModalOccupancy } from "../src/content/discharge-modal-locator.js";
import { waitForConsultationSurgicalSwap } from "../src/content/consultation-autofill-engine.js";
import { showDischargeConflictModal } from "../src/content/discharge-conflict-modal.js";
import { initContentApp } from "../src/content/content-main.js";
import {
  createStaffPickerController,
  initPopupApp,
  prepareStaffCatalog,
} from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");
const FIXTURES_DIR = resolve(__dirname, "fixtures");
const VO_BA_DIR = resolve(FIXTURES_DIR, "vo-benh-an-587722");
const V5_DIR = resolve(FIXTURES_DIR, "v5-587722");
const COVER_DIR = resolve(FIXTURES_DIR, "cover-sheet-582732");
const KI4TO_DIR = resolve(FIXTURES_DIR, "ki-4-to-587722");
const REFERRAL_DIR = resolve(FIXTURES_DIR, "referral-582732");

const VALID_NOW_MS = 1796233000_000;
const VALID_EXP_SEC = Math.floor(VALID_NOW_MS / 1000) + 3600;

function readJsonFixture(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function makeFakeJwt(payload) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.sig`;
}

const LAN_JWT = makeFakeJwt({
  nhanVienId: 4586,
  user_name: "VD01263",
  full_name: "Bùi Hải Nam",
  exp: VALID_EXP_SEC,
});

const VDUG_JWT = makeFakeJwt({
  nhanVienId: 4586,
  user_name: "VD01263",
  full_name: "Bùi Hải Nam",
  exp: VALID_EXP_SEC,
});

const flushMicrotasks = async (cycles = 10) => {
  for (let i = 0; i < cycles; i += 1) {
    await Promise.resolve();
  }
  await new Promise((r) => setTimeout(r, 0));
};

function createTrackedStoragePair(localInitial = {}, sessionInitial = {}) {
  const localStore = new Map(Object.entries(localInitial));
  const sessionStore = new Map(Object.entries(sessionInitial));
  const listeners = new Set();

  const sessionStats = {
    getCalls: 0,
    setCalls: 0,
    removeCalls: 0,
    reset() {
      this.getCalls = 0;
      this.setCalls = 0;
      this.removeCalls = 0;
    },
  };

  const storageOnChanged = {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
  };

  function makeArea(store, areaName, stats = null, hooks = {}) {
    return {
      async get(keys) {
        if (stats) stats.getCalls += 1;
        if (hooks.onGet) await hooks.onGet(keys);
        if (keys == null) return Object.fromEntries(store.entries());
        const list = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
        const out = {};
        for (const k of list) {
          if (store.has(k)) out[k] = store.get(k);
        }
        return out;
      },
      async set(items) {
        if (stats) stats.setCalls += 1;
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
        if (stats) stats.removeCalls += 1;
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
    session: makeArea(sessionStore, "session", sessionStats),
    localStore,
    sessionStore,
    sessionStats,
    storageOnChanged,
    makeSessionHooks: (hooks) => makeArea(sessionStore, "session", sessionStats, hooks),
  };
}

function createRuntimeBridge(handler, senderDefaults = {}) {
  return {
    id: "ext-v52-phase04",
    onMessage: { addListener() {}, removeListener() {} },
    sendMessage(msg) {
      return new Promise((resolvePromise) => {
        handler(
          msg,
          {
            id: "ext-v52-phase04",
            origin: senderDefaults.origin,
            tab: senderDefaults.origin ? { url: `${senderDefaults.origin}/quan-ly-noi-tru` } : undefined,
          },
          resolvePromise
        );
      });
    },
  };
}

function createInstrumentableDom(initialHref = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach`, options = {}) {
  const { withNavigationApi = true } = options;
  const openedWindows = [];
  const docListeners = new Map();
  const winListeners = new Map();
  const navListeners = new Map();
  const qsaLog = [];
  const observerLogs = [];

  class StubEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.key = init.key ?? "";
      this.bubbles = Boolean(init.bubbles);
      this.defaultPrevented = false;
      this.propagationStopped = false;
      this.target = init.target ?? null;
      this.currentTarget = null;
    }
    preventDefault() {
      this.defaultPrevented = true;
    }
    stopPropagation() {
      this.propagationStopped = true;
    }
    composedPath() {
      const path = [];
      let cur = this.target;
      while (cur) {
        path.push(cur);
        cur = cur.parentNode ?? cur._host ?? null;
      }
      return path;
    }
  }

  function matchesSimple(el, sel) {
    const s = sel.trim();
    if (!s) return false;
    if (s === "*") return true;
    if (s.startsWith("#")) return el.id === s.slice(1);
    if (s.startsWith(".")) return el._className.split(/\s+/).includes(s.slice(1));
    const attrM = s.match(/^\[([^\]=]+)(?:="([^"]*)")?\]$/);
    if (attrM) {
      const v = el.getAttribute(attrM[1]);
      return attrM[2] !== undefined ? v === attrM[2] : v !== null;
    }
    if (/^[a-zA-Z0-9_-]+$/.test(s)) return el.tagName === s.toUpperCase();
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
      this.type = "";
      this.title = "";
      this._id = "";
      this._className = "";
      this._value = "";
      this._text = "";
      this._attrs = new Map();
      this._children = [];
      this._listeners = new Map();
      this._parent = null;
      this._shadowRoot = null;
      this._host = null;
      this.selected = false;
      this.appendChildCalls = 0;
      this.classList = {
        add: (...names) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const n of names) set.add(n);
          this._className = [...set].join(" ");
        },
        remove: (...names) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const n of names) set.delete(n);
          this._className = [...set].join(" ");
        },
        contains: (name) => this._className.split(/\s+/).includes(name),
      };
    }
    get id() {
      return this._id;
    }
    set id(v) {
      this._id = String(v ?? "");
      if (this._id) this._attrs.set("id", this._id);
    }
    get className() {
      return this._className;
    }
    set className(v) {
      this._className = String(v ?? "");
      this._attrs.set("class", this._className);
    }
    get value() {
      return this._value;
    }
    set value(v) {
      this._value = String(v ?? "");
    }
    get children() {
      return this._children;
    }
    get childNodes() {
      return this._children;
    }
    get firstChild() {
      return this._children[0] ?? null;
    }
    get parentNode() {
      return this._parent;
    }
    get parentElement() {
      return this._parent && this._parent.nodeType === 1 ? this._parent : null;
    }
    get nextElementSibling() {
      if (!this._parent) return null;
      const idx = this._parent._children.indexOf(this);
      return idx >= 0 && idx + 1 < this._parent._children.length ? this._parent._children[idx + 1] : null;
    }
    get shadowRoot() {
      return this._shadowRoot;
    }
    get textContent() {
      if (this._children.length === 0) return this._text;
      return this._text + this._children.map((c) => c.textContent).join("");
    }
    set textContent(v) {
      this._children.length = 0;
      this._text = String(v ?? "");
    }
    setAttribute(name, val) {
      this._attrs.set(name, String(val));
      if (name === "id") this._id = String(val);
      if (name === "class") this._className = String(val);
    }
    getAttribute(name) {
      return this._attrs.get(name) ?? null;
    }
    appendChild(child) {
      this.appendChildCalls += 1;
      if (child.tagName === "#DOCUMENT-FRAGMENT") {
        const moved = [...child._children];
        child._children.length = 0;
        for (const item of moved) {
          item._parent = this;
          this._children.push(item);
        }
        return child;
      }
      if (child._parent && child._parent !== this) {
        child._parent.removeChild(child);
      }
      child._parent = this;
      this._children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this._children.indexOf(child);
      if (idx !== -1) {
        this._children.splice(idx, 1);
        child._parent = null;
      }
      return child;
    }
    remove() {
      if (this._parent) this._parent.removeChild(this);
    }
    attachShadow(opts) {
      const sr = new StubEl("#shadow-root", this.ownerDocument);
      sr.mode = opts?.mode ?? "open";
      sr._host = this;
      sr.getElementById = (id) => sr.queryAll((n) => n.id === id)[0] ?? null;
      this._shadowRoot = sr;
      return sr;
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this._listeners.get(type)?.delete(fn);
    }
    dispatchEvent(rawEv) {
      const ev = rawEv instanceof StubEvent ? rawEv : new StubEvent(rawEv?.type || "event", rawEv);
      if (!ev.target) ev.target = this;
      let cur = this;
      while (cur && !ev.propagationStopped) {
        ev.currentTarget = cur;
        for (const fn of cur._listeners.get(ev.type) ?? []) {
          fn.call(cur, ev);
        }
        cur = cur._parent ?? cur._host ?? null;
      }
      return ev;
    }
    click() {
      if (this.disabled) return;
      this.dispatchEvent(new StubEvent("click", { target: this, bubbles: true }));
    }
    focus() {
      this.ownerDocument.activeElement = this;
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (matchesSimple(cur, selector)) return cur;
        cur = cur._parent ?? cur._host ?? null;
      }
      return null;
    }
    queryAll(pred) {
      const out = [];
      const walk = (n) => {
        for (const c of n._children) {
          if (pred(c)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelectorAll(selector) {
      qsaLog.push({ target: this, selector });
      const branches = selector.split(",").map((s) => s.trim()).filter(Boolean);
      return this.queryAll((el) => branches.some((b) => matchesSimple(el, b)));
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }
  }

  class TrackingMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.observations = [];
      this.disconnected = false;
      observerLogs.push(this);
    }
    observe(target, opts) {
      this.observations.push({ target, opts });
    }
    disconnect() {
      this.disconnected = true;
    }
    trigger() {
      if (!this.disconnected) this.cb([]);
    }
  }

  const doc = {
    activeElement: null,
    createElement(tag) {
      return new StubEl(tag, doc);
    },
    createDocumentFragment() {
      return new StubEl("#document-fragment", doc);
    },
    getElementById(id) {
      return doc.body.queryAll((n) => n.id === id)[0] ?? null;
    },
    querySelectorAll(sel) {
      return doc.body.querySelectorAll(sel);
    },
    querySelector(sel) {
      return doc.body.querySelector(sel);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchEvent(rawEv) {
      const ev = rawEv instanceof StubEvent ? rawEv : new StubEvent(rawEv?.type || "keydown", rawEv);
      for (const fn of docListeners.get(ev.type) ?? []) {
        fn.call(doc, ev);
      }
      return ev;
    },
    listenerCount(type) {
      return docListeners.get(type)?.size ?? 0;
    },
  };
  doc.documentElement = new StubEl("html", doc);
  doc.body = new StubEl("body", doc);
  doc.documentElement.appendChild(doc.body);

  const win = {
    isSecureContext: false,
    location: { href: initialHref },
    MutationObserver: TrackingMutationObserver,
    getComputedStyle(el) {
      return {
        display: el.style?.display || "block",
        visibility: el.style?.visibility || "visible",
      };
    },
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
    dispatchEvent(rawEv) {
      const ev = rawEv instanceof StubEvent ? rawEv : new StubEvent(rawEv?.type || "event", rawEv);
      for (const fn of winListeners.get(ev.type) ?? []) {
        fn.call(win, ev);
      }
    },
    navigateTo(nextUrl) {
      win.location.href = nextUrl;
      if (withNavigationApi) {
        for (const fn of navListeners.get("currententrychange") ?? []) fn({ type: "currententrychange" });
      }
    },
  };

  if (withNavigationApi) {
    win.navigation = {
      addEventListener(type, fn) {
        if (!navListeners.has(type)) navListeners.set(type, new Set());
        navListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        navListeners.get(type)?.delete(fn);
      },
    };
  }

  return { doc, win, winListeners, openedWindows, qsaLog, observerLogs, StubEvent };
}

function createPopupDomFromHtml(initialHref = `${HIS_VDUG_ORIGIN}/popup.html`) {
  const html = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
  const sim = createInstrumentableDom(initialHref);
  const { doc } = sim;
  const voidTags = new Set(["meta", "link", "input", "br", "hr", "img"]);
  const stack = [doc.body];
  const tokenRegex = /<!--[\s\S]*?-->|<\/?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
  let match;
  while ((match = tokenRegex.exec(html)) !== null) {
    const [full, tagRaw, attrsRaw, textChunk] = match;
    if (full.startsWith("<!--")) continue;
    if (textChunk !== undefined) {
      const parent = stack[stack.length - 1];
      if (parent && parent.children.length === 0 && textChunk.trim()) {
        parent.textContent = textChunk.trim();
      }
      continue;
    }
    const tag = tagRaw.toLowerCase();
    if (["html", "head", "body", "script", "title"].includes(tag) || full.startsWith("<!")) {
      continue;
    }
    if (full.startsWith("</")) {
      while (stack.length > 1 && stack[stack.length - 1].tagName !== tag.toUpperCase()) {
        stack.pop();
      }
      if (stack.length > 1) stack.pop();
      continue;
    }
    const el = doc.createElement(tag);
    const attrRegex = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
    let attrMatch;
    while ((attrMatch = attrRegex.exec(attrsRaw)) !== null) {
      const [, name, val] = attrMatch;
      if (name === "hidden") el.hidden = true;
      else if (name === "disabled") el.disabled = true;
      else if (name === "selected") el.selected = true;
      else if (name === "value" && val !== undefined) el.value = val;
      else if (name === "type" && val !== undefined) el.type = val;
      else if (val !== undefined) el.setAttribute(name, val);
      else el.setAttribute(name, "");
    }
    stack[stack.length - 1].appendChild(el);
    if (!voidTags.has(tag) && !full.endsWith("/>")) {
      stack.push(el);
    }
  }
  return { ...sim, html };
}

describe("v5.2 Phase 04: Dual-Origin E2E Replay, Performance Counters, Mục A [HC] & Static Security Audit", () => {
  it("1. Dual-Origin Network & Performance Replay: webRequest XHR filter, 60-burst cache, 1-IPC auth, 2-tier staff cache, hybrid P205 scan & Ki-4-to parity", async () => {
    // 1A. Verify service-worker.js registers webRequest filter strictly with types: ["xmlhttprequest"]
    const registered = [];
    const origAddListener = globalThis.chrome.webRequest.onSendHeaders.addListener;
    globalThis.chrome.webRequest.onSendHeaders.addListener = (cb, filter, extraInfo) => {
      registered.push({ cb, filter, extraInfo });
    };
    try {
      await import(`../src/background/service-worker.js?v52phase04=${Date.now()}`);
    } finally {
      globalThis.chrome.webRequest.onSendHeaders.addListener = origAddListener;
    }
    assert.equal(registered.length, 1);
    assert.deepEqual(registered[0].filter.types, ["xmlhttprequest"]);
    assert.deepEqual(registered[0].extraInfo, ["requestHeaders", "extraHeaders"]);

    // 1B. 60-request Bearer burst across dual origins: <= 1 get & 1 set per origin, then 0 on warm repeat
    const storages = createTrackedStoragePair();
    const lanBurst = await Promise.all(
      Array.from({ length: 60 }, (_, idx) =>
        captureBearerFromHeaders(
          [{ name: "Authorization", value: `Bearer ${LAN_JWT}` }],
          storages.session,
          { requestUrl: `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/${idx}` }
        )
      )
    );
    assert.equal(lanBurst.filter(Boolean).length, 1);
    assert.ok(storages.sessionStats.getCalls <= 1);
    assert.equal(storages.sessionStats.setCalls, 1);

    storages.sessionStats.reset();
    const warmLanBurst = await Promise.all(
      Array.from({ length: 60 }, (_, idx) =>
        captureBearerFromHeaders(
          [{ name: "Authorization", value: `Bearer ${LAN_JWT}` }],
          storages.session,
          { requestUrl: `${HIS_API_ORIGIN}/api/his/v1/dm-khoa/${idx}` }
        )
      )
    );
    assert.equal(warmLanBurst.some(Boolean), false);
    assert.equal(storages.sessionStats.getCalls, 0);
    assert.equal(storages.sessionStats.setCalls, 0);

    await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${VDUG_JWT}` }],
      storages.session,
      { requestUrl: `${HIS_VDUG_ORIGIN}/api/his/v1/nb-dot-dieu-tri/587722` }
    );

    // 1C. Single-IPC GET_AUTH_STATUS batch across HIS_ORIGIN_PAIRS
    let staffFetchCount = 0;
    let nowClock = VALID_NOW_MS;
    const consultationFetchUrls = [];
    let firstConsultationSigned = false;

    const fourFormPre = readJsonFixture(resolve(KI4TO_DIR, "phieu-in-001-pre-sign.json"));
    const phieuRaVien = readJsonFixture(resolve(KI4TO_DIR, "phieu-ra-vien-587722.json"));
    const gcnPt = readJsonFixture(resolve(KI4TO_DIR, "giay-chung-nhan-pt-tt-20119758.json"));
    const phieuHenKham = readJsonFixture(resolve(KI4TO_DIR, "phieu-hen-kham-587722.json"));
    const phieuChuyenVien = readJsonFixture(resolve(KI4TO_DIR, "phieu-chuyen-vien-47780.json"));
    const nbChuyenVien = readJsonFixture(resolve(KI4TO_DIR, "nb-chuyen-vien-587722.json"));
    const quyenKy3 = readJsonFixture(resolve(KI4TO_DIR, "quyen-ky-3.json"));
    const quyenKy2202 = readJsonFixture(resolve(KI4TO_DIR, "quyen-ky-2202.json"));
    const noiTru = readJsonFixture(resolve(V5_DIR, "noi-tru-587722.json"));

    const fourFormState = { p036: false, p060: false, p1324: false, p054: false };
    const trinhKyPosts = [];
    let postChuyenVienCount = 0;

    const fetchImpl = async (url, options = {}) => {
      const method = options.method || "GET";
      const parsed = new URL(url);

      if (parsed.pathname === "/api/his/v1/dm-nhan-vien/tong-hop") {
        staffFetchCount += 1;
        return new Response(
          JSON.stringify({
            code: 0,
            data: [
              { id: 4584, ma: "VD01207", ten: "Vũ Văn Cường", tenChucVu: "Phó Giám đốc" },
              { id: 4586, ma: "VD01263", ten: "Bùi Hải Nam", tenChucVu: "Bác sĩ" },
            ],
          }),
          { status: 200 }
        );
      }

      if (parsed.pathname === "/api/his/v1/nb-bien-ban-hoi-chan") {
        return new Response(
          JSON.stringify({
            code: 0,
            data: [501, 502, 503, 504, 505].map((id, idx) => ({
              id,
              thoiGianThucHien: `2026-12-0${5 - idx}T10:00:00+07:00`,
            })),
          }),
          { status: 200 }
        );
      }

      if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-in/587722") {
        if (parsed.searchParams.get("maManHinh") === "023") {
          const cid = parsed.searchParams.get("chiDinhTuDichVuId");
          consultationFetchUrls.push(cid);
          const isSigned = cid === "501" ? firstConsultationSigned : cid !== "503";
          return new Response(
            JSON.stringify({
              code: 0,
              data: [
                {
                  ma: "P205",
                  maBaoCao: "trich_bien_ban",
                  baoCaoId: 41,
                  dsSoPhieu: [
                    {
                      baoCaoId: 41,
                      maBaoCao: "trich_bien_ban",
                      maPhieu: "P205",
                      soPhieu: cid,
                      trangThai: isSigned ? 10 : 0,
                      lichSuKyId: isSigned ? 9000 + Number(cid) : null,
                      dsChuKy: isSigned ? [{ nguoiKyId: 4586, tenNguoiKy: "Bùi Hải Nam", trangThai: 10 }] : [],
                    },
                  ],
                },
              ],
            }),
            { status: 200 }
          );
        }

        if (parsed.searchParams.get("maManHinh") === "001") {
          const cloned = structuredClone(fourFormPre);
          if (fourFormState.p036) {
            cloned.data.find((x) => x.ma === "P036").dsSoPhieu[0].trangThai = 10;
            cloned.data.find((x) => x.ma === "P036").dsSoPhieu[0].lichSuKyId = 3391468;
          }
          if (fourFormState.p060) {
            cloned.data.find((x) => x.ma === "P060").dsSoPhieu[0].trangThai = 10;
            cloned.data.find((x) => x.ma === "P060").dsSoPhieu[0].lichSuKyId = 3391469;
          }
          if (fourFormState.p1324) {
            cloned.data.find((x) => x.ma === "P1324").dsSoPhieu[0].trangThai = 10;
            cloned.data.find((x) => x.ma === "P1324").dsSoPhieu[0].lichSuKyId = 3391441;
          }
          if (fourFormState.p054) {
            cloned.data.find((x) => x.ma === "P054").dsSoPhieu[0].trangThai = 10;
            cloned.data.find((x) => x.ma === "P054").dsSoPhieu[0].lichSuKyId = 3391394;
          }
          return new Response(JSON.stringify(cloned), { status: 200 });
        }
      }

      if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/noi-tru/587722") {
        return new Response(JSON.stringify(noiTru), { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/nb-chuyen-vien") {
        if (method === "POST") postChuyenVienCount += 1;
        return new Response(JSON.stringify(nbChuyenVien), { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien") {
        const qk = parsed.searchParams.get("dsQuyenKyId");
        return new Response(JSON.stringify(qk === "3" ? quyenKy3 : quyenKy2202), { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-ra-vien/587722") {
        return new Response(JSON.stringify(phieuRaVien), { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt/pt-tt/giay-chung-nhan-pt-tt") {
        return new Response(JSON.stringify(gcnPt), { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-hen-kham/587722") {
        return new Response(JSON.stringify(phieuHenKham), { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/nb-chuyen-vien/phieu-chuyen-vien/47780") {
        return new Response(JSON.stringify(phieuChuyenVien), { status: 200 });
      }
      if (method === "POST" && parsed.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
        const body = JSON.parse(options.body);
        trinhKyPosts.push({ origin: parsed.origin, body });
        if (body.baoCaoDaInId === 29871410) fourFormState.p036 = true;
        if (body.baoCaoDaInId === 29871413) fourFormState.p060 = true;
        if (body.baoCaoDaInId === 29871334) fourFormState.p1324 = true;
        if (body.baoCaoDaInId === 29871415) fourFormState.p054 = true;
        return new Response("", { status: 200 });
      }

      return new Response("Not Found", { status: 404 });
    };

    const handler = createMessageHandler({
      fetchImpl,
      storage: storages.session,
      settingsStorage: storages.local,
      runtimeId: "ext-v52-phase04",
      nowMs: VALID_NOW_MS,
    });
    const vdugRuntime = createRuntimeBridge(handler, { origin: HIS_VDUG_ORIGIN });
    const popupRuntime = createRuntimeBridge(handler);

    storages.sessionStats.reset();
    const authSnapshot = await popupRuntime.sendMessage({ type: MESSAGE_TYPES.GET_AUTH_STATUS });
    assert.equal(authSnapshot.ok, true);
    assert.equal(authSnapshot.origins.length, 2);
    assert.equal(storages.sessionStats.getCalls, 1, "GET_AUTH_STATUS must batch into 1 storage.get()");

    // 1D. 2-Tier 15m Staff Cache + forceRefresh + TTL expiry
    const staff1 = await fetchStaffDirectory({
      storage: storages.session,
      apiOrigin: HIS_VDUG_ORIGIN,
      fetchImpl,
      nowMs: nowClock,
    });
    assert.equal(staff1.ok, true);
    assert.equal(staffFetchCount, 1);

    const staff2 = await fetchStaffDirectory({
      storage: storages.session,
      apiOrigin: HIS_VDUG_ORIGIN,
      fetchImpl,
      nowMs: nowClock,
    });
    assert.equal(staff2.ok, true);
    assert.equal(staffFetchCount, 1, "Tier-1 RAM cache hit must emit 0 fetches");

    // Simulate SW idle sleep (new storage wrapper around same sessionStore -> Tier-2 hit)
    const tier2Storage = storages.makeSessionHooks({});
    const staffTier2 = await fetchStaffDirectory({
      storage: tier2Storage,
      apiOrigin: HIS_VDUG_ORIGIN,
      fetchImpl,
      nowMs: nowClock,
    });
    assert.equal(staffTier2.ok, true);
    assert.equal(staffFetchCount, 1, "Tier-2 storage.session cache hit after SW restart");

    // forceRefresh bypasses cache
    const staffRefreshed = await vdugRuntime.sendMessage({
      type: MESSAGE_TYPES.GET_STAFF_DIRECTORY,
      forceRefresh: true,
    });
    assert.equal(staffRefreshed.ok, true);
    assert.equal(staffFetchCount, 2);

    // Expire TTL (> 15 minutes) -> lazy eviction & fresh fetch
    nowClock = Date.now() + STAFF_CATALOG_TTL_MS + 5000;
    const staffExpired = await fetchStaffDirectory({
      storage: storages.session,
      apiOrigin: HIS_VDUG_ORIGIN,
      fetchImpl,
      nowMs: nowClock,
    });
    assert.equal(staffExpired.ok, true);
    assert.equal(staffFetchCount, 3);

    // 1E. Hybrid 1-first + parallel tail Consultation P205 scan
    firstConsultationSigned = false;
    consultationFetchUrls.length = 0;
    const consult1First = await vdugRuntime.sendMessage({
      type: MESSAGE_TYPES.GET_CONSULTATION_STATUS,
      nbDotDieuTriId: "587722",
    });
    assert.equal(consult1First.ok, true);
    assert.equal(consult1First.data.targetConsultation.id, "501");
    assert.equal(consult1First.data.totalConsultationsCount, 5);
    assert.deepEqual(consultationFetchUrls, ["501"]);

    firstConsultationSigned = true;
    consultationFetchUrls.length = 0;
    const consultParallelTail = await vdugRuntime.sendMessage({
      type: MESSAGE_TYPES.GET_CONSULTATION_STATUS,
      nbDotDieuTriId: "587722",
    });
    assert.equal(consultParallelTail.ok, true);
    assert.equal(consultParallelTail.data.targetConsultation.id, "503");
    assert.deepEqual(consultationFetchUrls, ["501", "502", "503", "504", "505"]);

    // 1F. Full 4-form Ki-4-to parity on https://his.vdug.org (0 POST /nb-chuyen-vien)
    const signFourRes = await vdugRuntime.sendMessage({
      type: MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS,
      nbDotDieuTriId: "587722",
    });
    assert.equal(signFourRes.ok, true);
    assert.equal(signFourRes.data.allFourSigned, true);
    assert.equal(postChuyenVienCount, 0);
    assert.deepEqual(
      trinhKyPosts.map((p) => p.body),
      [
        { baoCaoDaInId: 29871410, trinhKyVaiTroId: null, nguoiKyId: 4586 },
        { baoCaoDaInId: 29871413, trinhKyVaiTroId: null, nguoiKyId: 4586 },
        { baoCaoDaInId: 29871334, trinhKyVaiTroId: null, nguoiKyId: 4586 },
        { baoCaoDaInId: 29871415, trinhKyVaiTroId: null, nguoiKyId: 4584 },
      ]
    );
  });

  it("2. Mục A [HC] (P123) Dual-Origin E2E Lifecycle: vo-benh-an-587722 replay, Thiếu Mục A [HC] -> Đã gán ký, Mở Mục A [HC], decoy exclusion & 0 /nb-benh-an-muc-a calls", async () => {
    const phieuInMucAUnsigned = readJsonFixture(resolve(VO_BA_DIR, "phieu-in-201-muc-a-unsigned.json"));
    const phieuInMucASigned = readJsonFixture(resolve(VO_BA_DIR, "phieu-in-201-muc-a-signed.json"));
    const coverGet = readJsonFixture(resolve(COVER_DIR, "pre-sign-to-bia-get.json"));
    const mucBRecord = readJsonFixture(resolve(V5_DIR, "muc-b-587722.json"));

    // Verify pure domain decoy filtering on real Check_vo_benh-an capture structure
    const pickedMucA = selectMucAForm(phieuInMucASigned);
    assert.equal(pickedMucA.maPhieu, MUC_A_FORM_CODE);
    assert.equal(pickedMucA.maBaoCao, MUC_A_REPORT_CODE);
    assert.equal(pickedMucA.baoCaoId, MUC_A_REPORT_ID);
    const signedMeta = extractMucASignStatus(pickedMucA);
    assert.equal(signedMeta.signed, true);
    assert.equal(signedMeta.trangThai, 60);
    assert.equal(signedMeta.lichSuKyId, 3204424);

    // Decoy-only phieu-in (P117, P035, eye decoys) must return null for selectMucAForm
    const decoyOnlyPayload = {
      code: 0,
      data: phieuInMucASigned.data.filter((item) => item.ma !== "P123"),
    };
    assert.equal(selectMucAForm(decoyOnlyPayload), null);

    // Full Dual-Origin E2E Simulator
    const storages = createTrackedStoragePair({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${LAN_JWT}` }],
      storages.session,
      { requestUrl: `${HIS_API_ORIGIN}/api/his/v1/ping` }
    );
    await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${VDUG_JWT}` }],
      storages.session,
      { requestUrl: `${HIS_VDUG_ORIGIN}/api/his/v1/ping` }
    );

    const server = {
      p478Signed: false,
      p116Signed: false,
      p123Mode: "unsigned", // "unsigned" | "signed" | "decoy_only"
      mucACalls: 0,
      trinhKyPosts: [],
    };

    const fetchImpl = async (url, options = {}) => {
      const method = options.method || "GET";
      const parsed = new URL(url);

      if (parsed.pathname.includes("/nb-benh-an-muc-a")) {
        server.mucACalls += 1;
        return new Response("Forbidden heavy Mục A fetch", { status: 500 });
      }

      if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-in/587722") {
        if (parsed.search === `?${PHIEU_IN_QUERY}`) {
          // 200 payload intentionally lacks P116 & P123 so 201 fallback runs
          return new Response(
            JSON.stringify({
              code: 0,
              data: [
                structuredClone(phieuInMucAUnsigned.data.find((x) => x.ma === "P478")),
              ].map((p478) => {
                if (server.p478Signed) {
                  p478.dsSoPhieu[0].trangThai = 10;
                  p478.dsSoPhieu[0].lichSuKyId = 3235452;
                  p478.dsSoPhieu[0].dsChuKy = [
                    { chuKySo: 1, viTri: 1, lichSuKyId: 3235452, nguoiKyId: 4586, tenNguoiKy: "Bùi Hải Nam" },
                  ];
                }
                return p478;
              }),
            }),
            { status: 200 }
          );
        }

        if (parsed.search === `?${MUC_B_PHIEU_IN_QUERY}`) {
          const base =
            server.p123Mode === "signed"
              ? structuredClone(phieuInMucASigned)
              : structuredClone(phieuInMucAUnsigned);

          if (server.p123Mode === "decoy_only") {
            base.data = base.data.filter((x) => x.ma !== "P123");
          }
          if (server.p478Signed) {
            const p478 = base.data.find((x) => x.ma === "P478");
            p478.dsSoPhieu[0].trangThai = 10;
            p478.dsSoPhieu[0].lichSuKyId = 3235452;
            p478.dsSoPhieu[0].dsChuKy = [
              { chuKySo: 1, viTri: 1, lichSuKyId: 3235452, nguoiKyId: 4586, tenNguoiKy: "Bùi Hải Nam" },
            ];
          }
          if (server.p116Signed) {
            const p116 = base.data.find((x) => x.ma === "P116");
            p116.dsSoPhieu[0].trangThai = 10;
            p116.dsSoPhieu[0].lichSuKyId = 3389224;
            p116.dsSoPhieu[0].dsChuKy = [
              { chuKySo: 1, viTri: 1, lichSuKyId: 3389224, nguoiKyId: 4586, tenNguoiKy: "Bùi Hải Nam" },
            ];
          }
          return new Response(JSON.stringify(base), { status: 200 });
        }

        // 001 referral phieu-in (empty for popup hydration)
        return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
      }

      if (parsed.pathname === "/api/his/v1/nb-benh-an-to-bia/587722") {
        if (method === "GET") {
          const cloned = structuredClone(coverGet);
          cloned.data.id = 587722;
          return new Response(JSON.stringify(cloned), { status: 200 });
        }
        return new Response(JSON.stringify({ code: 0, data: JSON.parse(options.body) }), { status: 200 });
      }

      if (parsed.pathname === "/api/his/v1/nb-benh-an-muc-b/587722") {
        if (method === "GET") return new Response(JSON.stringify(mucBRecord), { status: 200 });
        return new Response(JSON.stringify({ code: 0, data: JSON.parse(options.body) }), { status: 200 });
      }

      if (method === "POST" && parsed.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
        const body = JSON.parse(options.body);
        server.trinhKyPosts.push(body);
        if (body.baoCaoId === 1002) server.p478Signed = true;
        if (body.baoCaoId === 493) server.p116Signed = true;
        return new Response("", { status: 200 });
      }

      if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/noi-tru/587722") {
        return new Response(JSON.stringify({ code: 0, data: { diaChi: "Hà Nội" } }), { status: 200 });
      }
      if (parsed.pathname === "/api/his/v1/nb-chuyen-vien") {
        return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const handler = createMessageHandler({
      fetchImpl,
      storage: storages.session,
      settingsStorage: storages.local,
      runtimeId: "ext-v52-phase04",
      nowMs: VALID_NOW_MS,
    });

    // Part A: LAN Floating Widget E2E (unsigned P478 + P116 + P123 -> sign P478+P116 -> Thiếu Mục A [HC] -> Mở Mục A [HC] -> sign P123 -> Đã gán ký)
    const dom = createInstrumentableDom(
      `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`
    );
    const cleanupContent = initContentApp({
      doc: dom.doc,
      win: dom.win,
      nav: {},
      runtime: createRuntimeBridge(handler, { origin: HIS_WEB_ORIGIN }),
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
    });
    await flushMicrotasks();

    const sr = dom.doc.getElementById("his-surgery-helper-root").shadowRoot;
    assert.equal(sr.querySelector(".cover-sheet-title").textContent, "Bìa BA & Mục B [HC]");
    assert.equal(sr.querySelector(".cover-sheet-muca-badge"), null);
    assert.equal(sr.querySelector(".cover-sheet-open-btn"), null);
    assert.equal(sr.querySelector(".muc-a-subbadge").textContent, "Mục A [HC]: Chưa kiểm tra");
    assert.equal(sr.querySelector(".muc-a-open-btn").textContent, "Mở Mục A [HC]");

    sr.querySelector(".cover-sheet-check-btn").click();
    await flushMicrotasks();
    assert.equal(sr.querySelector(".cover-sheet-badge").textContent, "Chưa gán ký");
    assert.equal(sr.querySelector(".muc-a-subbadge").textContent, "Mục A [HC]: Chưa ký");

    // Sign P478 + P116 while P123 stays unsigned -> Tab 1 stays "Đã gán ký", Tab 2 shows "Thiếu Mục A [HC]" + enabled "Mở Mục A [HC]"
    sr.querySelector(".cover-sheet-sign-btn").click();
    await flushMicrotasks(20);
    assert.equal(sr.querySelector(".cover-sheet-badge").textContent, "Đã gán ký");
    assert.match(sr.querySelector(".cover-sheet-badge").className, /badge-ok/);
    assert.equal(sr.querySelector(".cover-sheet-sign-btn").textContent, "Đã gán ký");
    assert.equal(sr.querySelector(".cover-sheet-sign-btn").disabled, true);
    assert.equal(sr.querySelector(".muc-a-badge").textContent, "Thiếu Mục A [HC]");
    assert.match(sr.querySelector(".muc-a-badge").className, /badge-warn/);
    assert.equal(sr.querySelector(".muc-a-subbadge").textContent, "Mục A [HC]: Chưa ký");
    assert.equal(sr.querySelector(".muc-a-open-btn").disabled, false);

    sr.querySelector(".muc-a-open-btn").click();
    assert.deepEqual(dom.openedWindows, [
      {
        url: buildMucAEditorUrl("587722", null, HIS_WEB_ORIGIN),
        target: "_blank",
        features: "noopener,noreferrer",
      },
    ]);

    // Mark P123 signed on server + refresh -> Tab 2 Mục A [HC] updates to "Đã ký" (badge-ok)
    server.p123Mode = "signed";
    sr.querySelector(".muc-a-check-btn").click();
    await flushMicrotasks();
    assert.equal(sr.querySelector(".cover-sheet-badge").textContent, "Đã gán ký");
    assert.match(sr.querySelector(".cover-sheet-badge").className, /badge-ok/);
    assert.equal(sr.querySelector(".muc-a-badge").textContent, "Đã ký");
    assert.match(sr.querySelector(".muc-a-badge").className, /badge-ok/);
    assert.equal(sr.querySelector(".muc-a-subbadge").textContent, "Mục A [HC]: Đã ký");

    cleanupContent();

    // Part B: External Origin (https://his.vdug.org) Popup with decoy-only phieu-in -> Tab 2 "Mục A [HC]: Không có" + enabled "Mở Mục A [HC]"
    server.p123Mode = "decoy_only";
    const popupSim = createPopupDomFromHtml(`${HIS_VDUG_ORIGIN}/popup.html`);
    const createdTabs = [];
    await initPopupApp({
      doc: popupSim.doc,
      win: popupSim.win,
      runtime: createRuntimeBridge(handler),
      tabs: {
        async query() {
          return [{ id: 21, url: `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
        },
        async create(opts) {
          createdTabs.push(opts);
          return opts;
        },
      },
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
    });
    await flushMicrotasks();

    assert.equal(popupSim.doc.getElementById("cover-sheet-badge").textContent, "Đã gán ký");
    assert.equal(popupSim.doc.getElementById("cover-sheet-sign-btn").disabled, true);
    popupSim.doc.getElementById("tab-consultation").click();
    await flushMicrotasks();
    assert.equal(popupSim.doc.getElementById("muc-a-subbadge").textContent, "Mục A [HC]: Không có");
    assert.equal(popupSim.doc.getElementById("muc-a-open-btn").disabled, false);

    popupSim.doc.getElementById("muc-a-open-btn").click();
    assert.deepEqual(createdTabs, [
      { url: buildMucAEditorUrl("587722", null, HIS_VDUG_ORIGIN) },
    ]);

    // Zero heavy /nb-benh-an-muc-a requests and zero P123 trinh-ky posts
    assert.equal(server.mucACalls, 0);
    assert.equal(
      server.trinhKyPosts.some((p) => p.baoCaoId === MUC_A_REPORT_ID),
      false
    );
  });

  it("3. Content Lazy Lifecycle, Single-Pass DOM Benchmarks, Scoped Swap Observer, Re-entrant Conflict Modal & 2,000-Staff Popup Benchmarks", async () => {
    // 3A. Content lazy mount (0 DOM nodes & 0 MutationObservers on /danh-sach) + domAddressAttemptedRouteKey + P205 single-consult skip
    const dom = createInstrumentableDom(`${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach`, {
      withNavigationApi: true,
    });
    const storages = createTrackedStoragePair({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    let consultationStatusCalls = 0;
    let totalConsultations = 1;

    const cleanupContent = initContentApp({
      doc: dom.doc,
      win: dom.win,
      nav: {},
      storage: storages.local,
      storageOnChanged: storages.storageOnChanged,
      runtime: {
        id: "ext-v52-phase04",
        onMessage: { addListener() {}, removeListener() {} },
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
            return { ok: true, data: { signed: false, coverSheet: { signed: false }, mucB: { exists: false }, mucA: { exists: false } } };
          }
          if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS) {
            consultationStatusCalls += 1;
            return {
              ok: true,
              data: {
                hasConsultations: true,
                hasUnsignedExtract: true,
                allSigned: false,
                totalConsultationsCount: totalConsultations,
                consultations: [{ id: "88001", signed: false }],
                targetConsultation: { id: "88001" },
                latestConsultation: { id: "88001", signed: false },
              },
            };
          }
          if (msg.type === MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT) {
            return { ok: true, status: "assigned", data: { consultationId: "88001", signed: true, signerName: "BS Test" } };
          }
          return { ok: true, data: {} };
        },
      },
    });
    await flushMicrotasks();

    assert.equal(dom.doc.body.children.length, 0, "0 DOM nodes mounted on /danh-sach");
    assert.equal(dom.observerLogs.length, 0, "0 MutationObservers when Navigation API exists");

    dom.qsaLog.length = 0;
    dom.win.navigateTo(`${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`);
    await flushMicrotasks();

    const host = dom.doc.getElementById("his-surgery-helper-root");
    assert.ok(host);
    assert.equal(dom.observerLogs.length, 0);
    const addrWalksAfterMount = dom.qsaLog.filter((q) => q.selector === ".patient-header-banner").length;
    assert.equal(addrWalksAfterMount, 1);

    const sr = host.shadowRoot;
    sr.querySelector(".cover-sheet-check-btn").click();
    await flushMicrotasks();
    sr.querySelector(".cover-sheet-check-btn").click();
    await flushMicrotasks();
    assert.equal(
      dom.qsaLog.filter((q) => q.selector === ".patient-header-banner").length,
      1,
      "domAddressAttemptedRouteKey prevents repeated address DOM walks on same route"
    );

    // Single-consultation P205 sign skips redundant GET_CONSULTATION_STATUS rescan
    sr.getElementById("tab-consultation").click();
    await flushMicrotasks();
    assert.equal(consultationStatusCalls, 1);
    sr.querySelector(".consult-extract-sign-btn").click();
    await flushMicrotasks();
    assert.equal(consultationStatusCalls, 1);

    cleanupContent();

    // 3B. Single-pass LabelIndex & inspectDischargeModalOccupancy use 0 querySelectorAll("*")
    const modalDom = createInstrumentableDom();
    const modalWrap = modalDom.doc.createElement("div");
    modalWrap.className = "ant-modal-wrap";
    const modal = modalDom.doc.createElement("div");
    modal.className = "ant-modal";
    const header = modalDom.doc.createElement("div");
    header.className = "ant-modal-header";
    const title = modalDom.doc.createElement("div");
    title.className = "ant-modal-title";
    title.textContent = "Thông tin ra viện";
    header.appendChild(title);
    const body = modalDom.doc.createElement("div");
    body.className = "ant-modal-body";
    const row = modalDom.doc.createElement("div");
    row.className = "field-row";
    const lbl = modalDom.doc.createElement("div");
    lbl.textContent = "Chẩn đoán ra viện (mô tả chi tiết)";
    const ta = modalDom.doc.createElement("textarea");
    ta.className = "ant-input";
    row.appendChild(lbl);
    row.appendChild(ta);
    body.appendChild(row);
    modal.appendChild(header);
    modal.appendChild(body);
    modalWrap.appendChild(modal);
    modalDom.doc.body.appendChild(modalWrap);

    modalDom.qsaLog.length = 0;
    const index = buildLabelIndex(body);
    assert.ok(index.exactMap.has("Chẩn đoán ra viện (mô tả chi tiết)"));
    const occupancy = await inspectDischargeModalOccupancy({
      doc: modalDom.doc,
      win: modalDom.win,
      expandCollapsedSections: false,
    });
    assert.equal(occupancy.ok, true);
    assert.equal(occupancy.fieldStates.chanDoanRaVienMoTa.found, true);
    assert.equal(
      modalDom.qsaLog.some((q) => q.selector === "*"),
      false,
      "buildLabelIndex and inspectDischargeModalOccupancy must execute 0 querySelectorAll('*')"
    );

    // 3C. Scoped waitForConsultationSurgicalSwap observes initialContainer (NOT doc.body, attributes !== true)
    const swapDom = createInstrumentableDom();
    const formContainer = swapDom.doc.createElement("form");
    formContainer.className = "ant-form";
    swapDom.doc.body.appendChild(formContainer);

    setTimeout(() => {
      const markerRow = swapDom.doc.createElement("div");
      const markerLbl = swapDom.doc.createElement("label");
      markerLbl.textContent = "2. Tóm tắt tình trạng trước mổ *";
      const markerTa = swapDom.doc.createElement("textarea");
      markerRow.appendChild(markerLbl);
      markerRow.appendChild(markerTa);
      formContainer.appendChild(markerRow);
      swapDom.observerLogs[0]?.trigger();
    }, 15);

    const swapRes = await waitForConsultationSurgicalSwap(formContainer, {
      doc: swapDom.doc,
      win: swapDom.win,
      Observer: swapDom.win.MutationObserver,
      timeoutMs: 400,
      pollIntervalMs: 5,
    });
    assert.equal(swapRes.swapped, true);
    assert.equal(swapDom.observerLogs[0].observations[0].target, formContainer);
    assert.notEqual(swapDom.observerLogs[0].observations[0].opts.attributes, true);
    assert.equal(swapDom.observerLogs[0].disconnected, true);

    // 3D. Re-entrant showDischargeConflictModal cleans up previous keydown listener via WeakMap
    const conflictDom = createInstrumentableDom();
    const firstModal = showDischargeConflictModal({
      doc: conflictDom.doc,
      win: conflictDom.win,
      occupiedFields: [{ label: "A", currentValue: "1" }],
    });
    assert.equal(conflictDom.doc.listenerCount("keydown"), 1);

    const secondModal = showDischargeConflictModal({
      doc: conflictDom.doc,
      win: conflictDom.win,
      occupiedFields: [{ label: "B", currentValue: "2" }],
    });
    assert.equal(conflictDom.doc.listenerCount("keydown"), 1, "Re-entrant open must clean up old keydown listener");
    assert.equal(await firstModal.promise, CONFLICT_CHOICES.CANCEL);

    conflictDom.doc.dispatchEvent({ type: "keydown", key: "Escape" });
    assert.equal(await secondModal.promise, CONFLICT_CHOICES.CANCEL);
    assert.equal(conflictDom.doc.listenerCount("keydown"), 0);

    // 3E. Popup code-split + lazy Tab 2 + pagehide-only + 2,000-staff DocumentFragment + 120ms debounce
    const popupSrc = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.js"), "utf8");
    assert.equal(popupSrc.includes("floating-widget.js"), false, "popup.js must not import 82 KB floating-widget.js");
    assert.match(popupSrc, /\.\.\/shared\/ui-helpers\.js/);
    assert.equal(popupSrc.includes('"unload"') || popupSrc.includes("'unload'"), false);

    const pSim = createPopupDomFromHtml();
    const pStorages = createTrackedStoragePair({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const popupRpcLog = [];
    await initPopupApp({
      doc: pSim.doc,
      win: pSim.win,
      storage: pStorages.local,
      storageOnChanged: pStorages.storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 1, url: `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
        },
      },
      runtime: {
        id: "ext-v52-phase04",
        async sendMessage(msg) {
          popupRpcLog.push(msg.type);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, webOrigin: HIS_VDUG_ORIGIN, signer: { displayLabel: "BS" } };
          }
          return { ok: true, data: {} };
        },
      },
    });
    await flushMicrotasks();
    assert.equal(pSim.winListeners.has("pagehide"), true);
    assert.equal(pSim.winListeners.has("unload"), false);
    assert.equal(popupRpcLog.includes(MESSAGE_TYPES.GET_CONSULTATION_STATUS), false);
    pSim.doc.getElementById("tab-consultation").click();
    await flushMicrotasks();
    assert.equal(popupRpcLog.filter((t) => t === MESSAGE_TYPES.GET_CONSULTATION_STATUS).length, 1);
    pSim.win.dispatchEvent({ type: "pagehide" });

    // 2,000-staff DocumentFragment & 120ms debounce benchmark
    const rawCatalog = Array.from({ length: 2000 }, (_, idx) => ({
      id: idx + 1,
      ma: `NV${String(idx + 1).padStart(4, "0")}`,
      ten: idx === 1500 ? "Trần Thị Hương" : `Nhân viên ${idx + 1}`,
      tenChucVu: "Bác sĩ",
      label: `NV${String(idx + 1).padStart(4, "0")} - ${idx === 1500 ? "Trần Thị Hương" : `Nhân viên ${idx + 1}`}`,
    }));
    const prepared = prepareStaffCatalog(rawCatalog);
    const pickerDom = createInstrumentableDom();
    const searchInput = pickerDom.doc.createElement("input");
    const selectEl = pickerDom.doc.createElement("select");
    const picker = createStaffPickerController(
      { codeKey: "departmentHeadCode", nameKey: "departmentHeadName", searchInput, selectEl },
      { doc: pickerDom.doc, getStaffCatalog: () => prepared, searchDebounceMs: 120 }
    );
    selectEl.appendChildCalls = 0;
    picker.renderOptions();
    assert.equal(selectEl.appendChildCalls, 1, "2,000 options inserted via single DocumentFragment appendChild");
    assert.equal(selectEl.children.length, 2000);

    selectEl.appendChildCalls = 0;
    for (const q of ["t", "tr", "tra", "tran thi huong"]) {
      searchInput.value = q;
      searchInput.dispatchEvent({ type: "input" });
    }
    assert.equal(selectEl.appendChildCalls, 0);
    await new Promise((r) => setTimeout(r, 160));
    assert.equal(selectEl.appendChildCalls, 1);
    assert.equal(selectEl.children.length, 1);
    assert.equal(selectEl.children[0].value, "NV1501");
    picker.cleanup();
  });

  it("4. Static MV3 Security, WAR Coverage, Shared Purity, Clean ESM Imports & Anonymized Fixture Audit", async () => {
    const manifest = JSON.parse(readFileSync(resolve(EXTENSION_ROOT, "manifest.json"), "utf8"));
    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, ["activeTab", "storage", "webRequest", "clipboardWrite"]);
    assert.equal(manifest.permissions.includes("alarms"), false);
    assert.equal(manifest.permissions.includes("tabs"), false);
    assert.deepEqual(manifest.host_permissions, [
      `${HIS_WEB_ORIGIN}/*`,
      `${HIS_API_ORIGIN}/*`,
      `${HIS_VDUG_ORIGIN}/*`,
    ]);
    assert.equal(manifest.host_permissions.includes("<all_urls>"), false);

    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    assert.match(popupHtml, /<script\s+type="module"\s+src="popup\.js"><\/script>/);
    assert.doesNotMatch(popupHtml, /<script(?![^>]*src=)[^>]*>/i);
    assert.doesNotMatch(popupHtml, /\son[a-z]+\s*=/i);
    assert.match(popupHtml, /Bìa BA &amp; Mục B \[HC\]/);
    assert.match(popupHtml, /id="muc-a-badge"/);
    assert.match(popupHtml, /id="muc-a-open-btn"/);
    assert.match(popupHtml, /Mở Mục A \[HC\]/);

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

    // Verify all content/shared files (including ui-helpers.js and dynamic content imports) are WAR-covered
    assert.equal(allSrcFiles.includes("src/shared/ui-helpers.js"), true);
    for (const modPath of allSrcFiles.filter((f) => f.startsWith("src/content/") || f.startsWith("src/shared/"))) {
      assert.equal(
        warMatchers.some((re) => re.test(modPath)),
        true,
        `${modPath} must be covered by web_accessible_resources`
      );
    }

    // Verify dynamic imports in content-main.js point to existing files
    const contentMainSrc = readFileSync(resolve(EXTENSION_ROOT, "src/content/content-main.js"), "utf8");
    for (const dynMatch of contentMainSrc.matchAll(/import\s*\(\s*["']([^"']+)["']\s*\)/g)) {
      const targetRel = posix.normalize(posix.join("src/content", dynMatch[1]));
      assert.equal(existsSync(resolve(EXTENSION_ROOT, targetRel)), true, `Missing dynamic import ${targetRel}`);
      assert.equal(warMatchers.some((re) => re.test(targetRel)), true);
    }

    // Security, purity & unload audit across all src/**/*.js
    for (const relPath of allSrcFiles) {
      const code = readFileSync(resolve(EXTENSION_ROOT, relPath), "utf8");
      assert.equal(/\beval\s*\(/.test(code), false, `Forbidden eval() in ${relPath}`);
      assert.equal(/\bnew\s+Function\b/.test(code), false, `Forbidden new Function in ${relPath}`);
      assert.equal(/\bdocument\.write\b/.test(code), false, `Forbidden document.write in ${relPath}`);
      assert.equal(/insertAdjacentHTML|outerHTML/.test(code), false, `Forbidden HTML sink in ${relPath}`);
      assert.equal(/eyJhbGci/.test(code), false, `Hardcoded JWT in ${relPath}`);
      assert.equal(/addEventListener\(\s*["']unload["']/.test(code), false, `Deprecated unload listener in ${relPath}`);

      if (code.includes("innerHTML") && relPath !== "src/content/discharge-autofill-engine.js") {
        assert.fail(`Unexpected innerHTML in ${relPath}`);
      }

      if (relPath.startsWith("src/shared/")) {
        const stripped = code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
        assert.equal(/\b(window|document)\./.test(stripped), false, `DOM global leaked in ${relPath}`);
        if (relPath !== "src/shared/discharge-settings.js") {
          assert.equal(/\bchrome\./.test(stripped), false, `chrome.* leaked in pure shared module ${relPath}`);
        }
      }
    }

    // Clean ESM import check
    for (const relPath of allSrcFiles) {
      if (relPath === "src/content/content.js") continue;
      await import(pathToFileURL(resolve(EXTENSION_ROOT, relPath)).href);
    }

    // Fixture integrity & zero external capture folder dependencies
    const voBaFiles = readdirSync(VO_BA_DIR).filter((f) => f.endsWith(".json"));
    assert.deepEqual(voBaFiles.sort(), ["phieu-in-201-muc-a-signed.json", "phieu-in-201-muc-a-unsigned.json"]);
    for (const f of voBaFiles) {
      const raw = readFileSync(resolve(VO_BA_DIR, f), "utf8");
      assert.equal(raw.includes("eyJhbGci"), false, `JWT leaked in ${f}`);
      JSON.parse(raw);
    }

    const testFiles = readdirSync(resolve(EXTENSION_ROOT, "test")).filter((f) => f.endsWith(".test.mjs"));
    for (const tf of testFiles) {
      const src = readFileSync(resolve(EXTENSION_ROOT, "test", tf), "utf8");
      assert.equal(
        /\.\.\/(?:Check_vo_benh-an|Flows|Ki-4-to|all-flow)\b/.test(src),
        false,
        `External capture dependency found in ${tf}`
      );
    }
  });
});
