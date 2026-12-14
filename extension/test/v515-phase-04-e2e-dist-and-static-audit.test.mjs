import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildExtension, validateDistBundle } from "../scripts/build.mjs";
import {
  CATALOG_CACHE_TTL_MS,
  CONFLICT_CHOICES,
  DEFAULT_DISCHARGE_SETTINGS,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  LOGIN_SIGN_PERMISSION_ID,
  MESSAGE_TYPES,
  MUC_A_PHASES,
  P205_L2_ITEM_STATUSES,
  PREOP_STAGES,
  REFERRAL_SIGN_PERMISSION_ID,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import * as uiHelpers from "../src/shared/ui-helpers.js";
import * as consultationDomain from "../src/shared/consultation-domain.js";
import { buildPreopSessionKey } from "../src/shared/preop-domain.js";
import {
  captureBearerFromHeaders,
  clearBearerToken,
  createMessageHandler,
  fetchLatestSurgery,
  fetchStaffDirectory,
  getBearerTokenStorageKey,
  getStaffCatalogStorageKey,
  getTokenCapturedAtStorageKey,
  readBearerToken,
  writeBearerToken,
} from "../src/background/his-api-service.js";
import { fetchPermissionCatalogWithCache } from "../src/background/cover-sheet-service.js";
import { listStorageKeys } from "../src/background/session-catalog-cache.js";
import {
  broadcastPreopPipelineUpdate,
  readPreopSessionState,
  runWithPreopStorageLock,
  writePreopSessionState,
} from "../src/background/preop-service.js";
import { broadcastMucAProgress } from "../src/background/muc-a-service.js";
import {
  getVisibleVirtualOptions,
  resolveOptionAcrossQueries,
} from "../src/content/antd-dom-helpers.js";
import { autofillConsultationForm } from "../src/content/consultation-autofill-engine.js";
import { initContentApp } from "../src/content/content-main.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(EXTENSION_ROOT, "..");
const SRC_DIR = path.join(EXTENSION_ROOT, "src");

const VALID_NOW_MS = Date.UTC(2026, 11, 14, 15, 0, 0);
const VALID_EXP_SEC = Math.floor(VALID_NOW_MS / 1000) + 7200;

function createSyntheticJwt({ nhanVienId = 4586, ma = "VD9001", ten = "BS Kiem Thu", exp = VALID_EXP_SEC } = {}) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: ma,
      userId: nhanVienId,
      nhanVienId,
      user_name: ma,
      full_name: ten,
      exp,
    })
  ).toString("base64url");
  return `${header}.${payload}.synthetic-test-sig`;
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

function flushMicrotasks(rounds = 15) {
  let chain = Promise.resolve();
  for (let i = 0; i < rounds; i += 1) {
    chain = chain.then(() => undefined);
  }
  return chain.then(() => new Promise((r) => setTimeout(r, 15)));
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createTrackedStorage(initial = {}, options = {}) {
  const map = new Map(Object.entries(initial).map(([k, v]) => [k, structuredClone(v)]));
  const listeners = new Set();
  const { supportsGetKeys = false, throwOnSet = null } = options;
  const stats = {
    getKeysCalls: 0,
    getNullCalls: 0,
    getCalls: [],
    setCalls: [],
    removeCalls: [],
  };

  const storageOnChanged = {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
    listenerCount() {
      return listeners.size;
    },
    emit(changes, areaName = "local") {
      for (const fn of [...listeners]) {
        fn(changes, areaName);
      }
    },
  };

  const storage = {
    _map: map,
    _stats: stats,
    async get(keys) {
      stats.getCalls.push(Array.isArray(keys) ? [...keys] : keys);
      if (keys == null) {
        stats.getNullCalls += 1;
        return Object.fromEntries(Array.from(map.entries(), ([k, v]) => [k, structuredClone(v)]));
      }
      const list = Array.isArray(keys)
        ? keys
        : typeof keys === "string"
          ? [keys]
          : Object.keys(keys);
      const out = {};
      for (const k of list) {
        if (map.has(k)) {
          out[k] = structuredClone(map.get(k));
        } else if (keys && typeof keys === "object" && !Array.isArray(keys) && k in keys) {
          out[k] = structuredClone(keys[k]);
        }
      }
      return out;
    },
    async set(items) {
      stats.setCalls.push(Object.keys(items ?? {}));
      if (typeof throwOnSet === "function") {
        const err = throwOnSet(items);
        if (err) {
          throw err;
        }
      }
      const changes = {};
      for (const [k, v] of Object.entries(items ?? {})) {
        const oldValue = map.has(k) ? structuredClone(map.get(k)) : undefined;
        map.set(k, structuredClone(v));
        changes[k] = { oldValue, newValue: structuredClone(v) };
      }
      if (Object.keys(changes).length > 0) {
        storageOnChanged.emit(changes, "local");
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      stats.removeCalls.push(list);
      const changes = {};
      for (const k of list) {
        if (map.has(k)) {
          changes[k] = { oldValue: structuredClone(map.get(k)), newValue: undefined };
          map.delete(k);
        }
      }
      if (Object.keys(changes).length > 0) {
        storageOnChanged.emit(changes, "local");
      }
    },
  };

  if (supportsGetKeys) {
    storage.getKeys = async () => {
      stats.getKeysCalls += 1;
      return Array.from(map.keys());
    };
  }

  return { storage, storageOnChanged, store: map, stats };
}

function createPopupDomEnv() {
  const popupHtml = fs.readFileSync(path.join(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
  const elements = new Map();
  const winListeners = new Map();
  const docListeners = new Map();
  let visibilityState = "visible";

  function makeEl(tagName, id = "") {
    const listeners = new Map();
    const attrs = new Map();
    const children = [];
    let elId = id;
    let className = "";
    let textContent = "";
    let hidden = false;
    let disabled = false;
    let selected = false;
    let open = false;
    let value = "";
    let type = "";
    let scrollTop = 0;
    let parentNode = null;

    const el = {
      tagName: String(tagName).toUpperCase(),
      nodeType: 1,
      style: {},
      title: "",
      children,
      get parentNode() {
        return parentNode;
      },
      set parentNode(p) {
        parentNode = p;
      },
      set parentNode(p) {
        parentNode = p;
      },
      get scrollTop() {
        return scrollTop;
      },
      set scrollTop(v) {
        scrollTop = Number(v) || 0;
      },
      get options() {
        return children.filter((c) => c.tagName === "OPTION");
      },
      get id() {
        return elId;
      },
      set id(v) {
        elId = String(v ?? "");
        attrs.set("id", elId);
        if (elId) elements.set(elId, el);
      },
      get type() {
        return type;
      },
      set type(v) {
        type = String(v ?? "");
      },
      get className() {
        return className;
      },
      set className(v) {
        className = String(v ?? "");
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
      get firstChild() {
        return children[0] ?? null;
      },
      get textContent() {
        if (children.length === 0) return textContent;
        return textContent + children.map((c) => c.textContent).join("");
      },
      set textContent(v) {
        textContent = v == null ? "" : String(v);
        for (const child of children) {
          child.parentNode = null;
        }
        children.length = 0;
      },
      appendChild(child) {
        if (!child) return child;
        if (child.isFragment) {
          for (const sub of child.children) {
            sub.parentNode = el;
            children.push(sub);
          }
          return child;
        }
        child.parentNode = el;
        children.push(child);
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
        for (const child of children) {
          child.parentNode = null;
        }
        children.length = 0;
        textContent = "";
        for (const node of nodes) {
          el.appendChild(node);
        }
      },
      setAttribute(name, val) {
        attrs.set(name, String(val));
        if (name === "id") el.id = val;
        if (name === "class") className = String(val);
        if (name === "hidden") hidden = true;
      },
      getAttribute(name) {
        if (name === "id") return elId || null;
        if (name === "class") return className || null;
        return attrs.has(name) ? attrs.get(name) : null;
      },
      removeAttribute(name) {
        attrs.delete(name);
        if (name === "hidden") hidden = false;
      },
      closest(selector) {
        let cur = el;
        while (cur) {
          if (
            selector.startsWith(".") &&
            String(cur.className).split(/\s+/).includes(selector.slice(1))
          ) {
            return cur;
          }
          if (selector === "[data-consultation-id]" && cur.getAttribute?.("data-consultation-id")) {
            return cur;
          }
          cur = cur.parentNode ?? null;
        }
        return null;
      },
      addEventListener(evtType, fn) {
        if (!listeners.has(evtType)) listeners.set(evtType, new Set());
        listeners.get(evtType).add(fn);
      },
      removeEventListener(evtType, fn) {
        listeners.get(evtType)?.delete(fn);
      },
      _getListeners(evtType) {
        return listeners.get(evtType);
      },
      dispatchEvent(event) {
        const evt = typeof event === "string" ? { type: event } : { ...event };
        evt.target ??= el;
        evt.preventDefault ??= () => {};
        evt.stopPropagation ??= () => {};
        let cur = el;
        while (cur) {
          evt.currentTarget = cur;
          const set = cur === el ? listeners.get(evt.type) : cur._getListeners?.(evt.type);
          for (const fn of [...(set ?? [])]) {
            fn(evt);
          }
          cur = cur.parentNode ?? null;
        }
      },
      click() {
        if (disabled) return;
        el.dispatchEvent({ type: "click" });
      },
      focus() {
        doc.activeElement = el;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (node) => {
          for (const c of node.children ?? []) {
            if (sel.startsWith(".") && String(c.className).split(/\s+/).includes(sel.slice(1))) {
              out.push(c);
            } else if (sel.startsWith("#") && c.id === sel.slice(1)) {
              out.push(c);
            } else if (c.tagName === sel.toUpperCase()) {
              out.push(c);
            }
            walk(c);
          }
        };
        walk(el);
        return out;
      },
    };
    if (elId) elements.set(elId, el);
    return el;
  }

  const doc = {
    activeElement: null,
    get visibilityState() {
      return visibilityState;
    },
    setVisibilityState(next) {
      visibilityState = next;
    },
    createElement(tag) {
      return makeEl(tag);
    },
    createDocumentFragment() {
      return {
        isFragment: true,
        children: [],
        appendChild(child) {
          this.children.push(child);
          return child;
        },
      };
    },
    getElementById(id) {
      return elements.get(id) ?? null;
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchDocEvent(evt) {
      const event = typeof evt === "string" ? { type: evt } : { ...evt };
      for (const fn of [...(docListeners.get(event.type) ?? [])]) {
        fn(event);
      }
    },
  };

  // Seed every element ID present in real popup.html
  const tagIdRegex = /<([a-z0-9-]+)\b[^>]*\bid=["']([^"']+)["'][^>]*>/gi;
  let m;
  while ((m = tagIdRegex.exec(popupHtml)) !== null) {
    const [, tag, id] = m;
    const el = makeEl(tag, id);
    if (/\bhidden\b/i.test(m[0])) {
      el.hidden = true;
    }
  }

  const win = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      const event = typeof evt === "string" ? { type: evt } : { ...evt };
      for (const fn of [...(winListeners.get(event.type) ?? [])]) {
        fn(event);
      }
    },
  };

  return { doc, win, elements };
}

function createContentDomHarness(
  initialHref = `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314`
) {
  let computedStyleCalls = 0;

  class StubEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.defaultPrevented = false;
      this.target = null;
      this.currentTarget = null;
      Object.assign(this, init);
    }
    preventDefault() {
      if (this.cancelable) this.defaultPrevented = true;
    }
    stopPropagation() {}
  }

  function matchesSimple(el, sel) {
    if (sel.startsWith(".")) {
      return String(el.className).split(/\s+/).includes(sel.slice(1));
    }
    if (sel.startsWith("#")) {
      return el.id === sel.slice(1);
    }
    return el.tagName === sel.toUpperCase();
  }

  function matchesSelector(el, sel) {
    return sel
      .split(",")
      .map((s) => s.trim())
      .some((part) => {
        const tokens = part.split(/\s+/).filter(Boolean);
        if (tokens.length === 1) return matchesSimple(el, tokens[0]);
        if (!matchesSimple(el, tokens[tokens.length - 1])) return false;
        let cur = el.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesSimple(cur, tokens[idx])) idx -= 1;
          cur = cur.parentElement;
        }
        return idx < 0;
      });
  }

  const winListeners = new Map();
  let documentElement;
  let body;

  function makeNode(tagName) {
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    let text = "";
    let className = "";
    let id = "";
    let hidden = false;
    let disabled = false;
    let readOnly = false;
    let value = "";
    let parentNode = null;

    const node = {
      tagName: String(tagName).toUpperCase(),
      nodeType: 1,
      style: {},
      children,
      childNodes: children,
      get parentNode() {
        return parentNode;
      },
      set parentNode(p) {
        parentNode = p;
      },
      get parentElement() {
        return parentNode && parentNode.nodeType === 1 ? parentNode : null;
      },
      get isConnected() {
        let cur = node;
        while (cur) {
          if (cur === documentElement) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      get id() {
        return id;
      },
      set id(v) {
        id = String(v ?? "");
        attrs.set("id", id);
      },
      get className() {
        return className;
      },
      set className(v) {
        className = String(v ?? "");
      },
      classList: {
        add(...tokens) {
          const cur = new Set(String(className).split(/\s+/).filter(Boolean));
          for (const t of tokens) cur.add(t);
          className = Array.from(cur).join(" ");
        },
        remove(...tokens) {
          const cur = new Set(String(className).split(/\s+/).filter(Boolean));
          for (const t of tokens) cur.delete(t);
          className = Array.from(cur).join(" ");
        },
        contains(t) {
          return String(className).split(/\s+/).includes(t);
        },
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
      get readOnly() {
        return readOnly;
      },
      set readOnly(v) {
        readOnly = Boolean(v);
      },
      get value() {
        return value;
      },
      set value(v) {
        value = String(v ?? "");
      },
      get textContent() {
        if (children.length === 0) return text;
        return text + children.map((c) => c.textContent).join("");
      },
      set textContent(v) {
        text = v == null ? "" : String(v);
        for (const c of children) c.parentNode = null;
        children.length = 0;
      },
      get innerText() {
        return node.textContent;
      },
      appendChild(child) {
        if (child.parentNode && child.parentNode !== node) {
          child.remove();
        }
        child.parentNode = node;
        children.push(child);
        return child;
      },
      remove() {
        if (parentNode) {
          const idx = parentNode.children.indexOf(node);
          if (idx >= 0) parentNode.children.splice(idx, 1);
          parentNode = null;
        }
      },
      setAttribute(name, val) {
        attrs.set(name, String(val));
        if (name === "id") id = String(val);
        if (name === "class") className = String(val);
        if (name === "disabled") disabled = true;
        if (name === "readonly") readOnly = true;
      },
      getAttribute(name) {
        if (name === "id") return id || null;
        if (name === "class") return className || null;
        return attrs.has(name) ? attrs.get(name) : null;
      },
      hasAttribute(name) {
        return attrs.has(name);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(evt) {
        const event = evt instanceof StubEvent ? evt : new StubEvent(evt.type, evt);
        event.target = node;
        let cur = node;
        while (cur) {
          event.currentTarget = cur;
          for (const fn of [...(cur._listeners?.get(event.type) ?? [])]) {
            fn(event);
          }
          cur = event.bubbles ? cur.parentNode : null;
        }
        return !event.defaultPrevented;
      },
      _listeners: listeners,
      querySelectorAll(sel) {
        const out = [];
        const walk = (root) => {
          for (const c of root.children) {
            if (matchesSelector(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(node);
        return out;
      },
      querySelector(sel) {
        return node.querySelectorAll(sel)[0] ?? null;
      },
      closest(sel) {
        let cur = node;
        while (cur && cur.nodeType === 1) {
          if (matchesSelector(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      click() {
        node.dispatchEvent(new StubEvent("click", { bubbles: true, cancelable: true }));
      },
      focus() {},
      blur() {},
    };
    return node;
  }

  documentElement = makeNode("html");
  body = makeNode("body");
  documentElement.appendChild(body);

  const doc = {
    documentElement,
    body,
    createElement(tag) {
      return makeNode(tag);
    },
    getElementById(id) {
      return documentElement.querySelector(`#${id}`);
    },
    querySelectorAll(sel) {
      return documentElement.querySelectorAll(sel);
    },
    querySelector(sel) {
      return documentElement.querySelector(sel);
    },
  };

  const win = {
    document: doc,
    location: { href: initialHref },
    Event: StubEvent,
    InputEvent: StubEvent,
    KeyboardEvent: StubEvent,
    MouseEvent: StubEvent,
    FocusEvent: StubEvent,
    getComputedStyle(el) {
      computedStyleCalls += 1;
      return {
        display: el?.style?.display || "block",
        visibility: el?.style?.visibility || "visible",
        opacity: el?.style?.opacity || "1",
      };
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      const event = typeof evt === "string" ? { type: evt } : { ...evt };
      for (const fn of [...(winListeners.get(event.type) ?? [])]) {
        fn(event);
      }
    },
  };

  return {
    doc,
    win,
    winListeners,
    getComputedStyleCalls: () => computedStyleCalls,
    resetComputedStyleCalls: () => {
      computedStyleCalls = 0;
    },
  };
}

function collectFilesRecursive(dirPath, suffix) {
  const out = [];
  if (!fs.existsSync(dirPath)) return out;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFilesRecursive(full, suffix));
    } else if (entry.isFile() && (!suffix || full.endsWith(suffix))) {
      out.push(full);
    }
  }
  return out;
}

function extractStaticImports(filePath) {
  const code = fs.readFileSync(filePath, "utf8");
  const imports = [];
  const re = /(?:import|export)\s+(?:[^"']*?\s+from\s+)?["'](\.[^"']+)["']/g;
  let match;
  while ((match = re.exec(code)) !== null) {
    imports.push(path.resolve(path.dirname(filePath), match[1]));
  }
  return imports;
}

describe("v5.15 Phase 04: Wave 1A + Wave 1B E2E, Production Build & Static Security Audit", () => {
  it("1. Wave 1A Cross-Layer E2E: lazy Tab 2 + rapid switch, non-blocking parallel GET_PATIENT_ADDRESS, synchronous zero-await Mục A close flush, P205 delegation & sort tie-breaker", async () => {
    // 1a. Consultation sort tie-breaker fix (PERF-016 bug): missing/invalid timestamps tie-break cleanly by descending id
    const sorted = consultationDomain.sortConsultationsLatestFirst([
      { id: 101, thoiGianThucHien: "invalid-date" },
      { id: 305 },
      { id: 202, thoiGianThucHien: null },
      { id: 400, thoiGianThucHien: "2026-12-14 08:30:00" },
    ]);
    assert.deepEqual(
      sorted.map((item) => item.id),
      [400, 305, 202, 101]
    );

    // 1b. Tab 1 startup -> 0 P205/Mục A reads; rapid switch while Tab 1 RPCs are pending triggers Tab 2 immediately;
    // synchronous zero-await Mục A teardown flush; delegated P205 queue click + scroll/node preservation
    const coverDeferred = createDeferred();
    const referralDeferred = createDeferred();
    const rpcCalls = [];
    const queueKey = uiHelpers.getP205L2QueueStorageKey(HIS_API_ORIGIN);
    const batchKey = uiHelpers.getP205L2BatchStateStorageKey(HIS_API_ORIGIN);

    let queue = Array.from({ length: 12 }, (_, idx) => ({
      consultationId: String(9000 + idx),
      patientId: String(600000 + idx),
      patientName: `Bệnh nhân Mẫu ${idx + 1}`,
      status: P205_L2_ITEM_STATUSES.PENDING,
      addedAt: VALID_NOW_MS - idx * 1000,
      updatedAt: VALID_NOW_MS - idx * 100,
    }));

    const tracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
      [STORAGE_KEYS.FORM_LEGEND_OPEN]: false,
      [STORAGE_KEYS.MUC_A_DRAFTS]: {
        587722: { ngoaiKhoa: "Nháp ban đầu", lyDoOverride: null, updatedAt: 1000 },
      },
      [queueKey]: queue,
      [batchKey]: { running: false },
    });
    const env = createPopupDomEnv();

    let initResolved = false;
    const initPromise = initPopupApp({
      doc: env.doc,
      win: env.win,
      runtime: {
        id: "ext-v515-e2e-1a",
        onMessage: { addListener() {}, removeListener() {} },
        sendMessage(msg) {
          rpcCalls.push(msg.type);
          switch (msg.type) {
            case MESSAGE_TYPES.GET_AUTH_STATUS:
              return Promise.resolve({
                ok: true,
                hasToken: true,
                webOrigin: HIS_WEB_ORIGIN,
                signer: { isExpired: false },
              });
            case MESSAGE_TYPES.GET_COVER_SHEET_STATUS:
              return coverDeferred.promise;
            case MESSAGE_TYPES.GET_REFERRAL_STATUS:
              return referralDeferred.promise;
            case MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE:
              return Promise.resolve({
                ok: true,
                data: { apiOrigin: HIS_API_ORIGIN, queue, batchState: { running: false } },
              });
            case MESSAGE_TYPES.REMOVE_P205_L2_QUEUE_ITEM:
              queue = queue.filter((q) => q.consultationId !== msg.consultationId);
              return Promise.resolve({ ok: true, data: { queue } });
            case MESSAGE_TYPES.GET_CONSULTATION_STATUS:
              return Promise.resolve({
                ok: true,
                data: { hasConsultations: true, hasUnsignedExtract: true, targetConsultation: { id: 9000 } },
              });
            case MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE:
              return Promise.resolve({
                ok: true,
                pipelineState: { stage: PREOP_STAGES.IDLE, mealOrderedDates: [] },
              });
            default:
              return Promise.resolve({ ok: true, data: {} });
          }
        },
      },
      tabs: {
        async query() {
          return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
        },
      },
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
      searchDebounceMs: 0,
    }).then((api) => {
      initResolved = true;
      return api;
    });

    await flushMicrotasks();
    assert.equal(initResolved, false);
    assert.equal(rpcCalls.includes(MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE), false);
    assert.equal(
      tracked.stats.getCalls.some((k) => Array.isArray(k) && k.includes(STORAGE_KEYS.MUC_A_DRAFTS)),
      false
    );

    // Rapid Tab 1 -> Tab 2 switch while Tab 1 RPCs remain pending
    env.elements.get("tab-consultation").click();
    await flushMicrotasks();
    assert.ok(rpcCalls.includes(MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE));
    assert.ok(
      tracked.stats.getCalls.some((k) => Array.isArray(k) && k.includes(STORAGE_KEYS.MUC_A_DRAFTS))
    );
    assert.equal(env.elements.get("muc-a-ngoai-khoa-input").value, "Nháp ban đầu");

    // Settle Tab 1 RPCs
    coverDeferred.resolve({ ok: true, data: { coverSheet: { signed: true }, mucA: { exists: true, signed: false } } });
    referralDeferred.resolve({ ok: true, data: { mode: "ra_vien", forms: {} } });
    await initPromise;
    assert.equal(initResolved, true);

    // Verify batchKey-only storage tick preserves exact row DOM references & scrollTop
    const listEl = env.elements.get("p205-l2-queue-list");
    listEl.scrollTop = 120;
    const rowsBeforeTick = listEl.querySelectorAll(".p205-l2-row");
    assert.equal(rowsBeforeTick.length, 12);
    const firstRowRef = rowsBeforeTick[0];

    tracked.storageOnChanged.emit(
      {
        [batchKey]: {
          newValue: {
            running: true,
            total: 12,
            completed: 3,
            currentPatientName: "Bệnh nhân Mẫu 4",
          },
        },
      },
      "local"
    );
    assert.strictEqual(listEl.querySelectorAll(".p205-l2-row")[0], firstRowRef);
    assert.equal(listEl.scrollTop, 120);
    assert.equal(env.elements.get("p205-l2-queue-badge").textContent, "Đang chạy 3/12");

    // Idle state + delegated row remove click
    tracked.storageOnChanged.emit({ [batchKey]: { newValue: { running: false } } }, "local");
    listEl.querySelectorAll(".p205-l2-remove-btn")[0].click();
    await flushMicrotasks();
    assert.equal(listEl.querySelectorAll(".p205-l2-row").length, 11);

    // External storage.onChanged draft sync + zero-await synchronous pagehide draft flush
    tracked.storageOnChanged.emit(
      {
        [STORAGE_KEYS.MUC_A_DRAFTS]: {
          newValue: {
            999999: { ngoaiKhoa: "External synced draft", lyDoOverride: null, updatedAt: 2000 },
          },
        },
      },
      "local"
    );
    const getsBeforeClose = tracked.stats.getCalls.length;
    const setsBeforeClose = tracked.stats.setCalls.length;
    env.elements.get("muc-a-ngoai-khoa-input").value = "Nháp đóng popup tức thì";
    env.elements.get("muc-a-ngoai-khoa-input").dispatchEvent({ type: "input" });
    env.win.dispatchEvent({ type: "pagehide" });
    assert.equal(tracked.stats.getCalls.length, getsBeforeClose, "Teardown flush must make 0 storage.get calls");
    assert.equal(tracked.stats.setCalls.length, setsBeforeClose + 1, "Teardown flush must call storage.set synchronously");
    await flushMicrotasks();
    const savedDrafts = tracked.store.get(STORAGE_KEYS.MUC_A_DRAFTS);
    assert.equal(savedDrafts["587722"].ngoaiKhoa, "Nháp đóng popup tức thì");
    assert.equal(savedDrafts["999999"].ngoaiKhoa, "External synced draft");

    // 1c. Tab 2 inpatient startup dispatches GET_PATIENT_ADDRESS concurrently without blocking initPopupApp
    const addrDeferred = createDeferred();
    const envTab2 = createPopupDomEnv();
    const tab2Calls = [];
    const tab2InitPromise = initPopupApp({
      doc: envTab2.doc,
      win: envTab2.win,
      runtime: {
        id: "ext-v515-e2e-addr",
        onMessage: { addListener() {}, removeListener() {} },
        sendMessage(msg) {
          tab2Calls.push(msg.type);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return Promise.resolve({ ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } });
          }
          if (msg.type === MESSAGE_TYPES.GET_PATIENT_ADDRESS) {
            return addrDeferred.promise;
          }
          return Promise.resolve({ ok: true, data: { apiOrigin: HIS_API_ORIGIN, queue: [], batchState: { running: false } } });
        },
      },
      tabs: {
        async query() {
          return [{ id: 2, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi/587722` }];
        },
      },
      storage: createTrackedStorage({ [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS } }).storage,
      storageOnChanged: createTrackedStorage().storageOnChanged,
      searchDebounceMs: 0,
    });
    await tab2InitPromise;
    assert.ok(tab2Calls.includes(MESSAGE_TYPES.GET_PATIENT_ADDRESS));
    addrDeferred.resolve({ ok: true, data: { patientId: "587722", patientAddress: "  40 Tràng Thi, Hà Nội  " } });
    await flushMicrotasks();
    assert.equal(envTab2.elements.get("patient-address-value").textContent, "40 Tràng Thi, Hà Nội");
    envTab2.win.dispatchEvent({ type: "pagehide" });
  });

  it("2. Wave 1B Service Worker E2E: cold-restarted dual-origin 401 eviction (getKeys & fallback), QUOTA_BYTES tolerance, Pre-op per-key concurrency & LRU/TTL, body timeouts & non-blocking broadcasts", async (t) => {
    const tokenLan = createSyntheticJwt({ nhanVienId: 4586, ma: "VD01" });
    const tokenVduh = createSyntheticJwt({ nhanVienId: 9001, ma: "VD02" });
    const nowMs = VALID_NOW_MS;

    const warm = createTrackedStorage();
    await writeBearerToken(warm.storage, tokenLan, HIS_API_ORIGIN);
    await writeBearerToken(warm.storage, tokenVduh, HIS_VDUH_API_ORIGIN);

    const catalogFetch = async (url) => {
      if (url.includes("/dm-nhan-vien/tong-hop")) {
        return jsonResponse({ data: [{ id: 1, ma: "VD01", ten: "Bac si A" }] });
      }
      if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`) || url.includes(`dsQuyenKyId=${REFERRAL_SIGN_PERMISSION_ID}`)) {
        return jsonResponse({ data: [{ id: 4586, ma: "VD01", ten: "Bac si A" }] });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    await fetchStaffDirectory({ fetchImpl: catalogFetch, storage: warm.storage, apiOrigin: HIS_API_ORIGIN, nowMs });
    await fetchStaffDirectory({ fetchImpl: catalogFetch, storage: warm.storage, apiOrigin: HIS_VDUH_API_ORIGIN, nowMs });
    await fetchPermissionCatalogWithCache({
      permissionId: LOGIN_SIGN_PERMISSION_ID,
      fetchImpl: catalogFetch,
      storage: warm.storage,
      bearerToken: tokenLan,
      apiOrigin: HIS_API_ORIGIN,
      nowMs,
    });
    await fetchPermissionCatalogWithCache({
      permissionId: REFERRAL_SIGN_PERMISSION_ID,
      fetchImpl: catalogFetch,
      storage: warm.storage,
      bearerToken: tokenVduh,
      apiOrigin: HIS_VDUH_API_ORIGIN,
      nowMs,
    });

    const receptionLan = `${STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX}${HIS_API_ORIGIN}::4586`;
    const receptionVduh = `${STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX}${HIS_VDUH_API_ORIGIN}::9001`;
    const preopLan = buildPreopSessionKey(HIS_API_ORIGIN, "597314", 4586);
    const preopVduh = buildPreopSessionKey(HIS_VDUH_API_ORIGIN, "597314", 9001);
    await warm.storage.set({
      [receptionLan]: { data: [{ id: 88, active: true }], expiresAt: nowMs + CATALOG_CACHE_TTL_MS },
      [receptionVduh]: { data: [{ id: 99, active: true }], expiresAt: nowMs + CATALOG_CACHE_TTL_MS },
      [preopLan]: { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: 1001, updatedAt: nowMs },
      [preopVduh]: { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: 2001, updatedAt: nowMs },
    });

    // Simulate cold SW restart on fresh storage wrappers (RAM maps start empty)
    const snapshot = Object.fromEntries(warm.store.entries());
    for (const supportsGetKeys of [true, false]) {
      const cold = createTrackedStorage(snapshot, { supportsGetKeys });
      const res401 = await fetchLatestSurgery("597314", {
        fetchImpl: async () => jsonResponse({ message: "Unauthorized" }, 401),
        storage: cold.storage,
        apiOrigin: HIS_VDUH_API_ORIGIN,
      });
      assert.equal(res401.ok, false);
      assert.equal(res401.code, "UNAUTHORIZED");
      if (supportsGetKeys) {
        assert.ok(cold.stats.getKeysCalls >= 1);
        assert.equal(cold.stats.getNullCalls, 0);
      } else {
        assert.equal(cold.stats.getNullCalls, 1);
      }

      // VDUH origin token & catalog keys evicted; Pre-op + LAN origin preserved
      assert.equal(cold.store.has(getBearerTokenStorageKey(HIS_VDUH_API_ORIGIN)), false);
      assert.equal(cold.store.has(getTokenCapturedAtStorageKey(HIS_VDUH_API_ORIGIN)), false);
      assert.equal(cold.store.has(getStaffCatalogStorageKey(HIS_VDUH_API_ORIGIN)), false);
      assert.equal(cold.store.has(receptionVduh), false);
      assert.equal(cold.store.has(preopVduh), true);
      assert.equal(await readBearerToken(cold.storage, HIS_API_ORIGIN), tokenLan);
      assert.equal(cold.store.has(getStaffCatalogStorageKey(HIS_API_ORIGIN)), true);
      assert.equal(cold.store.has(receptionLan), true);
      assert.equal(cold.store.has(preopLan), true);
    }

    // Also test explicit clearBearerToken + QUOTA_BYTES tolerance
    const quota = createTrackedStorage({}, {
      throwOnSet: (items) => {
        if (Object.keys(items).some((k) => k.startsWith(STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX))) {
          return new Error("QUOTA_BYTES session storage quota exceeded");
        }
        return null;
      },
    });
    const permRes = await fetchPermissionCatalogWithCache({
      permissionId: LOGIN_SIGN_PERMISSION_ID,
      fetchImpl: catalogFetch,
      storage: quota.storage,
      bearerToken: tokenLan,
      apiOrigin: HIS_API_ORIGIN,
      nowMs,
    });
    assert.equal(permRes.ok, true);
    await clearBearerToken(quota.storage, HIS_API_ORIGIN);
    assert.equal((await listStorageKeys(quota.storage)).length, 0);

    // Pre-op per-key concurrency (distinct keys parallel, same key serialized) + bounded TTL/LRU
    const preopStorage = createTrackedStorage({}, { supportsGetKeys: true });
    let activeDistinct = 0;
    let peakDistinct = 0;
    await Promise.all(
      ["7001", "7002", "7003", "7004"].map((pid) =>
        runWithPreopStorageLock(preopStorage.storage, buildPreopSessionKey(HIS_API_ORIGIN, pid, 4586), async () => {
          activeDistinct += 1;
          peakDistinct = Math.max(peakDistinct, activeDistinct);
          await new Promise((r) => setTimeout(r, 10));
          activeDistinct -= 1;
        })
      )
    );
    assert.equal(peakDistinct, 4);

    const sameKey = buildPreopSessionKey(HIS_API_ORIGIN, "7099", 4586);
    let activeSame = 0;
    let peakSame = 0;
    await Promise.all(
      ["2026-12-10", "2026-12-11", "2026-12-12"].map((d) =>
        runWithPreopStorageLock(preopStorage.storage, sameKey, async () => {
          activeSame += 1;
          peakSame = Math.max(peakSame, activeSame);
          const cur = (await preopStorage.storage.get(sameKey))[sameKey] ?? { mealOrderedDates: [] };
          await new Promise((r) => setTimeout(r, 3));
          cur.mealOrderedDates.push(d);
          await preopStorage.storage.set({ [sameKey]: cur });
          activeSame -= 1;
        })
      )
    );
    assert.equal(peakSame, 1);
    assert.equal(preopStorage.store.get(sameKey).mealOrderedDates.length, 3);

    for (let i = 1; i <= 4; i += 1) {
      await writePreopSessionState(
        {
          apiOrigin: HIS_API_ORIGIN,
          patientId: String(8000 + i),
          signerNhanVienId: 4586,
          nowMs: nowMs + i * 100,
          ttlMs: 10_000,
          maxEntries: 2,
          state: { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: 8000 + i },
        },
        preopStorage.storage
      );
    }
    assert.equal((await readPreopSessionState({ apiOrigin: HIS_API_ORIGIN, patientId: "8001", signerNhanVienId: 4586, nowMs: nowMs + 400 }, preopStorage.storage)).stage, PREOP_STAGES.IDLE);
    assert.equal((await readPreopSessionState({ apiOrigin: HIS_API_ORIGIN, patientId: "8004", signerNhanVienId: 4586, nowMs: nowMs + 400 }, preopStorage.storage)).stage, PREOP_STAGES.CARE_CREATED);

    // Non-blocking broadcasts never hang or reject even with hanging/rejecting runtime.sendMessage
    const hangingRuntime = { sendMessage: () => new Promise(() => {}) };
    const rejectingRuntime = { sendMessage: () => Promise.reject(new Error("Receiving end does not exist")) };
    await Promise.all([
      broadcastMucAProgress({ apiOrigin: HIS_API_ORIGIN, patientId: "603797", phase: MUC_A_PHASES.SIGNING }, { runtime: hangingRuntime }),
      broadcastPreopPipelineUpdate({ apiOrigin: HIS_API_ORIGIN, webOrigin: HIS_WEB_ORIGIN, patientId: "597314", signerNhanVienId: 4586, pipelineState: { stage: PREOP_STAGES.CARE_CREATED } }, { runtime: rejectingRuntime }),
    ]);

    // Response-body timeout (stalled res.json() / res.text())
    t.mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const stalledRes = fetchLatestSurgery("597314", {
        storage: warm.storage,
        apiOrigin: HIS_API_ORIGIN,
        timeoutMs: 150,
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          async json() {
            return new Promise(() => {});
          },
        }),
      });
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
      t.mock.timers.tick(150);
      const timedOut = await stalledRes;
      assert.equal(timedOut.ok, false);
      assert.equal(timedOut.code, "TIMEOUT");
    } finally {
      t.mock.timers.reset();
    }
  });

  it("3. Wave 1B Content Script E2E: bfcache restore bridge, closed Consultation modal immediate abort & fast read-only dropdown short-circuit", async () => {
    // 3a. bfcache lifecycle in initContentApp()
    const { doc, win, winListeners } = createContentDomHarness();
    const messageListeners = new Set();
    const storageListeners = new Set();
    let settings = { ...DEFAULT_DISCHARGE_SETTINGS, templateCase: "lung" };
    const recordedSettings = [];

    const cleanup = initContentApp({
      doc,
      win,
      runtime: {
        id: "ext-bfcache",
        onMessage: {
          addListener: (fn) => messageListeners.add(fn),
          removeListener: (fn) => messageListeners.delete(fn),
        },
        sendMessage: async () => ({ ok: true }),
      },
      storage: {
        get: async () => ({ [STORAGE_KEYS.DISCHARGE_SETTINGS]: settings }),
      },
      storageOnChanged: {
        addListener: (fn) => storageListeners.add(fn),
        removeListener: (fn) => storageListeners.delete(fn),
      },
      loadDischargeModules: async () => ({
        AUTOFILL_MODES: { FILL_EMPTY_ONLY: "fill_empty_only", OVERWRITE_ALL: "overwrite_all" },
        inspectDischargeModalOccupancy: async () => ({ ok: true, hasOccupiedFields: false, occupiedFields: [] }),
        autofillDischargeModal: async (args) => {
          recordedSettings.push(args.settings.templateCase);
          return { ok: true, filledCount: 13, skippedCount: 0, warningCount: 0 };
        },
        showDischargeConflictModal: () => ({ host: null, promise: Promise.resolve(CONFLICT_CHOICES.OVERWRITE_ALL), close() {} }),
      }),
    });

    assert.equal(winListeners.has("unload"), false);
    assert.equal(winListeners.has("beforeunload"), false);

    // Simulate bfcache freeze -> settings update -> bfcache restore
    win.dispatchEvent({ type: "pagehide", persisted: true });
    assert.equal(messageListeners.size, 1);
    settings = { ...DEFAULT_DISCHARGE_SETTINGS, templateCase: "co" };
    win.dispatchEvent({ type: "pageshow", persisted: true });
    await flushMicrotasks();

    const listener = [...messageListeners][0];
    const resp = await new Promise((resolve) => {
      listener(
        {
          type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
          nbDotDieuTriId: "597314",
          surgeryData: { chanDoan: "Thoát vị đĩa đệm cổ", tenPhauThuat: "ACDF" },
        },
        {},
        resolve
      );
    });
    assert.equal(resp.ok, true);
    assert.deepEqual(recordedSettings, ["co"]);

    win.dispatchEvent({ type: "pagehide", persisted: false });
    assert.equal(messageListeners.size, 0);
    cleanup();

    // 3b. Closed Consultation modal during conflict resolution aborts immediately with CONSULTATION_CLOSED
    const modalHarness = createContentDomHarness();
    const wrap = modalHarness.doc.createElement("div");
    wrap.className = "ant-modal-wrap";
    const form = modalHarness.doc.createElement("form");
    form.className = "ant-form";
    const row = modalHarness.doc.createElement("div");
    row.className = "ant-form-item";
    const lbl = modalHarness.doc.createElement("label");
    lbl.textContent = "Chủ trì *";
    const sel = modalHarness.doc.createElement("div");
    sel.className = "ant-select";
    const selectorEl = modalHarness.doc.createElement("div");
    selectorEl.className = "ant-select-selector";
    const selItem = modalHarness.doc.createElement("span");
    selItem.className = "ant-select-selection-item";
    selItem.textContent = "Existing Chair";
    selectorEl.appendChild(selItem);
    sel.appendChild(selectorEl);
    row.appendChild(lbl);
    row.appendChild(sel);
    form.appendChild(row);
    wrap.appendChild(form);
    modalHarness.doc.body.appendChild(wrap);

    const closedRes = await autofillConsultationForm({
      container: form,
      doc: modalHarness.doc,
      win: modalHarness.win,
      payload: {
        triggers: [],
        bodyFields: [
          {
            key: "chuTri",
            label: "Chủ trì hội chẩn",
            controlType: "single_select",
            value: "VD01244",
          },
        ],
      },
      resolveConflictMode: async () => {
        wrap.remove();
        return CONFLICT_CHOICES.OVERWRITE_ALL;
      },
    });
    assert.equal(closedRes.ok, false);
    assert.equal(closedRes.code, "CONSULTATION_CLOSED");

    // 3c. Zero getComputedStyle() in getVisibleVirtualOptions & read-only dropdown single-query short-circuit
    const dropdown = modalHarness.doc.createElement("div");
    dropdown.className = "ant-select-dropdown";
    const optOk = modalHarness.doc.createElement("div");
    optOk.className = "ant-select-item-option";
    optOk.textContent = "Option A";
    const optHidden = modalHarness.doc.createElement("div");
    optHidden.className = "ant-select-item-option";
    optHidden.style.display = "none";
    optHidden.textContent = "Option Hidden";
    dropdown.appendChild(optOk);
    dropdown.appendChild(optHidden);
    modalHarness.doc.body.appendChild(dropdown);

    modalHarness.resetComputedStyleCalls();
    const visible = getVisibleVirtualOptions(dropdown, modalHarness.win);
    assert.deepEqual(visible, [optOk]);
    assert.equal(modalHarness.getComputedStyleCalls(), 0);

    const roSelect = modalHarness.doc.createElement("div");
    roSelect.className = "ant-select";
    const roInput = modalHarness.doc.createElement("input");
    roInput.className = "ant-select-selection-search-input";
    roInput.readOnly = true;
    roSelect.appendChild(roInput);

    let inputEvents = 0;
    roInput.addEventListener("input", () => {
      inputEvents += 1;
    });
    const matched = await resolveOptionAcrossQueries(
      roSelect,
      { label: "Loại hội chẩn", searchQueries: ["Q1", "Q2", "Q3"], value: "Missing" },
      { dropdown, searchInput: roInput },
      { doc: modalHarness.doc, win: modalHarness.win, timeoutMs: 20, pollIntervalMs: 5 }
    );
    assert.equal(matched.ok, false);
    assert.equal(matched.aborted, false);
    assert.equal(inputEvents, 0);
  });

  it("4. Production Build & Dist Validation: buildExtension() + validateDistBundle(), zero CSP/dynamic import violations & compression ratio < 0.45", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "his-v515-dist-"));
    try {
      const built = await buildExtension({ outDir: tmpDir, minify: true, writeMetafile: true });
      assert.equal(built.validation.manifestTargetsChecked >= 9, true);
      assert.equal(fs.existsSync(path.join(tmpDir, "meta.json")), true);

      const repoDistDir = path.join(EXTENSION_ROOT, "dist");
      assert.equal(fs.existsSync(repoDistDir), true, "extension/dist/ must exist");
      const repoValidation = validateDistBundle(repoDistDir);
      assert.ok(repoValidation.manifestTargetsChecked >= 9);
      assert.ok(repoValidation.contentFilesChecked >= 3);

      const distSwJs = fs.readFileSync(path.join(repoDistDir, "src/background/service-worker.js"), "utf8");
      const distPopupJs = fs.readFileSync(path.join(repoDistDir, "src/popup/popup.js"), "utf8");
      assert.equal(/\bimport\s*\(/.test(distSwJs), false);
      assert.equal(/\bfrom\s*["']\.\.?\//.test(distSwJs), false);
      assert.equal(/\bfrom\s*["']\.\.?\//.test(distPopupJs), false);

      function collectGraphBytes(entryFile) {
        const seen = new Set();
        const walk = (f) => {
          if (seen.has(f) || !fs.existsSync(f)) return;
          seen.add(f);
          for (const dep of extractStaticImports(f)) {
            if (dep.endsWith(".js")) walk(dep);
          }
        };
        walk(entryFile);
        let bytes = 0;
        for (const f of seen) bytes += fs.statSync(f).size;
        return bytes;
      }

      const rawCombined =
        collectGraphBytes(path.join(SRC_DIR, "background/service-worker.js")) +
        collectGraphBytes(path.join(SRC_DIR, "popup/popup.js"));
      const ratio = (distSwJs.length + distPopupJs.length) / rawCombined;
      assert.ok(ratio < 0.45, `Expected minified ratio < 0.45, got ${ratio.toFixed(3)}`);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("5. Static Security, Architecture, Bundle Budget, Manifest, Dependency & Dual-Origin QA Checklist Audit", () => {
    const allSrcJs = collectFilesRecursive(SRC_DIR, ".js");

    for (const file of allSrcJs) {
      const code = fs.readFileSync(file, "utf8");
      const rel = path.relative(SRC_DIR, file).split(path.sep).join("/");
      if (rel !== "content/discharge-autofill-engine.js") {
        assert.equal(/\binnerHTML\b/.test(code), false, `innerHTML forbidden in ${rel}`);
      }
      assert.equal(/\beval\s*\(/.test(code), false, `eval() forbidden in ${rel}`);
      assert.equal(/\bnew\s+Function\s*\(/.test(code), false, `new Function() forbidden in ${rel}`);
    }

    const popupCode = fs.readFileSync(path.join(SRC_DIR, "popup/popup.js"), "utf8");
    assert.equal(/\bclassList\b/.test(popupCode), false, "classList forbidden in popup.js");

    for (const file of collectFilesRecursive(path.join(SRC_DIR, "background"), ".js")) {
      const code = fs.readFileSync(file, "utf8");
      assert.equal(/\bimport\s*\(/.test(code), false, `dynamic import() forbidden in ${file}`);
    }

    for (const file of collectFilesRecursive(path.join(SRC_DIR, "shared"), ".js")) {
      const stripped = fs
        .readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      assert.equal(/\bwindow\b/.test(stripped), false, `window forbidden in shared ${file}`);
      assert.equal(/\bdocument\b/.test(stripped), false, `document forbidden in shared ${file}`);
      assert.equal(/\bchrome\./.test(stripped), false, `chrome.* forbidden in shared ${file}`);
    }

    for (const file of collectFilesRecursive(path.join(SRC_DIR, "content"), ".js")) {
      const code = fs.readFileSync(file, "utf8");
      assert.equal(/\bunload\b/.test(code), false, `unload listener forbidden in ${file}`);
      assert.equal(/\bbeforeunload\b/.test(code), false, `beforeunload listener forbidden in ${file}`);
    }

    // popup.js static closure <= 8 modules, < 260 KB raw, zero heavy domain imports
    const popupGraph = new Set();
    const walkPopup = (f) => {
      if (popupGraph.has(f) || !fs.existsSync(f)) return;
      popupGraph.add(f);
      for (const dep of extractStaticImports(f)) walkPopup(dep);
    };
    walkPopup(path.join(SRC_DIR, "popup/popup.js"));
    const popupRelPaths = Array.from(popupGraph).map((p) =>
      path.relative(EXTENSION_ROOT, p).split(path.sep).join("/")
    );
    const popupRawBytes = Array.from(popupGraph).reduce((sum, p) => sum + fs.statSync(p).size, 0);
    assert.ok(popupRelPaths.length <= 8, `Expected <= 8 popup modules, got ${popupRelPaths.length}`);
    assert.ok(popupRawBytes < 260 * 1024, `Expected popup closure < 260 KB, got ${popupRawBytes} B`);
    for (const forbiddenDomain of [
      "src/shared/consultation-domain.js",
      "src/shared/cover-sheet-domain.js",
      "src/shared/muc-a-domain.js",
      "src/shared/preop-domain.js",
      "src/shared/referral-domain.js",
    ]) {
      assert.equal(popupRelPaths.includes(forbiddenDomain), false, `Forbidden import: ${forbiddenDomain}`);
    }

    // Zero runtime dependencies & exact manifest permissions/origins
    const pkg = JSON.parse(fs.readFileSync(path.join(EXTENSION_ROOT, "package.json"), "utf8"));
    assert.equal(Object.keys(pkg.dependencies ?? {}).length, 0);
    assert.ok(pkg.devDependencies?.esbuild);

    for (const manifestPath of [
      path.join(EXTENSION_ROOT, "manifest.json"),
      path.join(EXTENSION_ROOT, "dist/manifest.json"),
    ]) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      assert.equal(manifest.manifest_version, 3);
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
    }

    const gitignore = fs.readFileSync(path.join(REPO_ROOT, ".gitignore"), "utf8");
    assert.match(gitignore, /^extension\/dist\/$/m);
    assert.match(gitignore, /^extension\/node_modules\/$/m);

    const checklistPath = path.join(
      REPO_ROOT,
      "docs/CHECKLIST-v515-group1-reliability-and-perf-fixes.md"
    );
    assert.equal(fs.existsSync(checklistPath), true);
    const checklist = fs.readFileSync(checklistPath, "utf8");
    assert.equal(/eyJ[A-Za-z0-9_-]{10,}/.test(checklist), false);
    assert.equal(/Bearer\s+[A-Za-z0-9._-]+/.test(checklist), false);
    assert.match(checklist, /10\.212\.1\.100:2320/);
    assert.match(checklist, /https:\/\/his\.vduh\.org/);
    assert.match(checklist, /PERF-005/);
    assert.match(checklist, /PERF-009/);
    assert.match(checklist, /PERF-028/);
    assert.match(checklist, /PERF-006/);
    assert.match(checklist, /PERF-007/);
    assert.match(checklist, /PERF-008/);
    assert.match(checklist, /PERF-025/);
    assert.match(checklist, /PERF-003/);
    assert.match(checklist, /PERF-020/);
    assert.match(checklist, /PERF-021/);
    assert.match(checklist, /chrome:\/\/serviceworker-internals/);
    assert.match(checklist, /Back\/forward cache/i);
  });
});
