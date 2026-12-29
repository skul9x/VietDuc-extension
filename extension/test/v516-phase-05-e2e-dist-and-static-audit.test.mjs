import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildExtension, validateDistBundle } from "../scripts/build.mjs";
import {
  DEFAULT_DISCHARGE_SETTINGS,
  EXTRACT_PHIEU_IN_QUERY,
  HIS_API_ORIGIN,
  HIS_SHARED_WORKFLOW_SCOPE,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  MUC_B_PHIEU_IN_QUERY,
  P205_L2_ITEM_STATUSES,
  PREOP_STAGES,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import * as uiHelpers from "../src/shared/ui-helpers.js";
import * as dischargeDomain from "../src/shared/discharge-domain.js";
import * as consultationDomain from "../src/shared/consultation-domain.js";
import * as consultationAutofillDomain from "../src/shared/consultation-autofill-domain.js";
import { buildPreopSessionKey } from "../src/shared/preop-domain.js";
import {
  captureBearerFromHeaders,
  createMessageHandler,
  getBearerTokenStorageKey,
  readBearerToken,
} from "../src/background/his-api-service.js";
import { autoFillAndSignMucA } from "../src/background/muc-a-service.js";
import {
  getConsultationExtractStatus,
  getP205L2QueueState,
  signConsultationExtract,
} from "../src/background/consultation-service.js";
import {
  getPreopPipelineState,
  runPreopCareLevel2,
  runPreopMedicine,
} from "../src/background/preop-service.js";
import { initContentApp } from "../src/content/content-main.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(EXTENSION_ROOT, "..");
const SRC_DIR = path.join(EXTENSION_ROOT, "src");

const VALID_NOW_MS = Date.UTC(2026, 11, 16, 10, 0, 0);
const VALID_NOW_DATE = new Date(2026, 11, 16, 10, 0, 0);
const VALID_EXP_SEC = Math.floor(VALID_NOW_MS / 1000) + 7200;

function createSyntheticJwt({
  nhanVienId = 4586,
  ma = "VD9001",
  ten = "BS Kiểm Thử",
  exp = VALID_EXP_SEC,
} = {}) {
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

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function flushMicrotasks(rounds = 15) {
  let chain = Promise.resolve();
  for (let i = 0; i < rounds; i += 1) {
    chain = chain.then(() => undefined);
  }
  return chain.then(() => new Promise((r) => setTimeout(r, 15)));
}

function createTrackedStorage(initial = {}) {
  const map = new Map(Object.entries(initial).map(([k, v]) => [k, structuredClone(v)]));
  const listeners = new Set();
  const stats = {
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

function collectFilesRecursive(dir, extFilter = null) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(fullPath, extFilter));
    } else if (entry.isFile() && (!extFilter || entry.name.endsWith(extFilter))) {
      results.push(fullPath);
    }
  }
  return results;
}

function extractStaticImports(filePath) {
  const code = fs.readFileSync(filePath, "utf8");
  const deps = [];
  const regex = /\b(?:import|export)\s+(?:[^"']*?\s+from\s+)?["'](\.[^"']+)["']/g;
  let m;
  while ((m = regex.exec(code)) !== null) {
    deps.push(path.resolve(path.dirname(filePath), m[1]));
  }
  return deps;
}

function collectStaticGraph(entryFile) {
  const seen = new Set();
  const stack = [entryFile];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (seen.has(cur) || !fs.existsSync(cur)) continue;
    seen.add(cur);
    for (const dep of extractStaticImports(cur)) {
      if (dep.endsWith(".js")) stack.push(dep);
    }
  }
  return seen;
}

function stripJsComments(code) {
  return code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function globToRegex(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*");
  return new RegExp(`^${escaped}$`);
}

function createRuntimeBridge(handler, { id = "ext-v516", origin = HIS_WEB_ORIGIN } = {}) {
  return {
    id,
    onMessage: { addListener() {}, removeListener() {} },
    sendMessage(msg) {
      return new Promise((resolve) => {
        const keepOpen = handler(msg, { id, origin }, resolve);
        if (!keepOpen) {
          resolve(undefined);
        }
      });
    },
  };
}

describe("v5.16 Phase 05: Integrated Cross-Wave E2E, esbuild Dist Validation & Tightened Static Audit", () => {
  it("1. Cross-Wave E2E (10.212.1.100:2320 <-> https://his.vduh.org): zero-IPC idle boot, Wave 2A 403 non-eviction & 201-first, Wave 2C slim Popup, and Wave 2D cross-origin P205 + Pre-op continuity", async () => {
    // 1a. Wave 2B: Idle HIS content script mounts 0 DOM, 0 storage reads/listeners, 0 runtime RPCs, 0 unload listeners
    const contentWinListeners = new Map();
    const contentRuntimeSent = [];
    const contentStorage = createTrackedStorage();
    const contentDoc = {
      body: { children: [] },
      getElementById: () => null,
      addEventListener() {},
      removeEventListener() {},
    };
    const contentWin = {
      location: { href: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/604362` },
      addEventListener(type, fn) {
        if (!contentWinListeners.has(type)) contentWinListeners.set(type, new Set());
        contentWinListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        contentWinListeners.get(type)?.delete(fn);
      },
    };
    const destroyContent = initContentApp({
      doc: contentDoc,
      win: contentWin,
      runtime: {
        id: "ext-v516",
        onMessage: { addListener() {}, removeListener() {} },
        sendMessage(msg) {
          contentRuntimeSent.push(msg);
          return Promise.resolve({ ok: true });
        },
      },
      storage: contentStorage.storage,
      storageOnChanged: contentStorage.storageOnChanged,
    });
    assert.equal(contentDoc.body.children.length, 0);
    assert.equal(contentStorage.stats.getCalls.length, 0);
    assert.equal(contentStorage.storageOnChanged.listenerCount(), 0);
    assert.equal(contentRuntimeSent.length, 0);
    assert.equal(contentWinListeners.has("unload"), false);
    assert.equal(contentWinListeners.has("beforeunload"), false);
    destroyContent();

    // 1b. Shared storages + isolated per-origin tokens (D5)
    const sessionTracked = createTrackedStorage();
    const localTracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
      [STORAGE_KEYS.FORM_LEGEND_OPEN]: false,
    });
    const lanJwt = createSyntheticJwt({ nhanVienId: 4586, ma: "VD01263", ten: "BS LAN" });
    const vduhJwt = createSyntheticJwt({ nhanVienId: 4586, ma: "VD01263", ten: "BS VDUH" });
    await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${lanJwt}` }],
      sessionTracked.storage,
      { apiOrigin: HIS_API_ORIGIN }
    );
    await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${vduhJwt}` }],
      sessionTracked.storage,
      { apiOrigin: HIS_VDUH_API_ORIGIN }
    );

    // 1c. Wave 2A: Mục A 201-first + HTTP 403 preserves LAN token, whereas 401 evicts ONLY the failing origin
    const mucACalls = [];
    const mucA403Res = await autoFillAndSignMucA(
      "603797",
      { ngoaiKhoa: "Đau cột sống thắt lưng" },
      {
        storage: sessionTracked.storage,
        nowMs: VALID_NOW_MS,
        runtime: { sendMessage: () => Promise.resolve() },
        fetchImpl: async (url) => {
          mucACalls.push(url);
          if (url.includes(`/phieu-in/603797?${MUC_B_PHIEU_IN_QUERY}`)) {
            return new Response(JSON.stringify({ message: "Forbidden" }), { status: 403 });
          }
          throw new Error(`Unexpected Mục A URL: ${url}`);
        },
      }
    );
    assert.equal(mucA403Res.ok, false);
    assert.equal(mucA403Res.code, "FORBIDDEN");
    assert.equal(mucACalls.length, 1);
    assert.equal(mucACalls[0].includes(MUC_B_PHIEU_IN_QUERY), true);
    assert.equal(await readBearerToken(sessionTracked.storage, HIS_API_ORIGIN), lanJwt);
    assert.equal(await readBearerToken(sessionTracked.storage, HIS_VDUH_API_ORIGIN), vduhJwt);

    // 1d. Wave 2C: Slim Popup defers Settings <option> rendering while hidden and dirty-checks Mục A drafts
    {
      const { doc, win, elements } = createPopupDomEnv();
      const staffCatalog = [
        { id: 4586, ma: "VD01263", ten: "BS Kiểm Thử", label: "VD01263 - BS Kiểm Thử" },
        { id: 4564, ma: "BM055", ten: "Đinh Ngọc Sơn", label: "BM055 - Đinh Ngọc Sơn" },
      ];
      await initPopupApp({
        doc,
        win,
        runtime: {
          id: "ext-v516",
          onMessage: { addListener() {}, removeListener() {} },
          async sendMessage(msg) {
            if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
              return {
                ok: true,
                hasToken: true,
                webOrigin: HIS_WEB_ORIGIN,
                apiOrigin: HIS_API_ORIGIN,
                signer: { nhanVienId: 4586, isExpired: false, displayLabel: "VD01263 - BS Kiểm Thử" },
              };
            }
            if (msg.type === MESSAGE_TYPES.GET_STAFF_DIRECTORY) {
              return { ok: true, data: staffCatalog };
            }
            return { ok: true, data: {} };
          },
        },
        tabs: {
          async query() {
            return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/604362` }];
          },
        },
        storage: localTracked.storage,
        storageOnChanged: localTracked.storageOnChanged,
        searchDebounceMs: 0,
      });

      assert.equal(elements.get("settings-section").hidden, true);
      assert.equal(elements.get("dept-head-select").options.length, 0);
      elements.get("settings-toggle-btn").click();
      await flushMicrotasks();
      assert.equal(elements.get("settings-section").hidden, false);
      assert.ok(elements.get("dept-head-select").options.length > 0);

      // Switch to Tab 2 -> Mục A draft dirty-check avoids no-op storage.set
      elements.get("tab-consultation").click();
      await flushMicrotasks();
      const setsBeforeNoop = localTracked.stats.setCalls.length;
      elements.get("muc-a-ngoai-khoa-input").value = "";
      elements.get("muc-a-ngoai-khoa-input").dispatchEvent({ type: "input" });
      await flushMicrotasks();
      assert.equal(localTracked.stats.setCalls.length, setsBeforeNoop);
      win.dispatchEvent({ type: "pagehide" });
    }

    // 1e. Wave 2A + 2D on LAN: Pre-op CARE_CREATED (overlapped Wave 2 ton-tai-to-dieu-tri) + P205 L1 sign -> auto-enqueue + signed cache
    const preopLanCalls = [];
    const preopServer = {
      careSheetId: 1281990,
      enemaOrdered: false,
      existsCalled: false,
    };
    const sharedFetch = async (url, init = {}) => {
      const method = (init.method || "GET").toUpperCase();
      const parsed = new URL(url);
      const pathname = parsed.pathname;

      if (pathname === "/api/his/v1/nb-dot-dieu-tri/604362") {
        return jsonResponse({
          code: 0,
          data: {
            id: 604362,
            gioiTinh: 1,
            tuoi: 48,
            tenNb: "NGUYỄN VĂN E2E",
            maHoSo: "2612160001",
            khoaId: 180,
          },
        });
      }
      if (pathname === "/api/his/v1/nb-dot-dieu-tri/noi-tru/604362") {
        return jsonResponse({
          code: 0,
          data: {
            id: 604362,
            gioiTinh: 1,
            tuoi: 48,
            tenNb: "NGUYỄN VĂN E2E",
            maHoSo: "2612160001",
            khoaNbId: 180,
            maKhoaNb: "B015",
            phongId: 2471,
            doiTuong: 2,
            doiTuongKcb: 3,
            loaiDoiTuongId: 104,
            tenKhoaNb: "Phẫu thuật Cột sống",
            dsCdChinhId: [8606],
            dsCdChinh: [{ id: 8606, ma: "S12.90", ten: "Gãy cột sống" }],
          },
        });
      }
      if (pathname.includes("/nb-chi-so-song") || pathname.includes("/dm-chi-so-song")) {
        return jsonResponse({ code: 0, data: [] });
      }
      if (pathname === "/api/his/v1/nb-to-dieu-tri/tong-hop") {
        return jsonResponse({ code: 0, data: [] });
      }
      if (pathname === "/api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri") {
        preopLanCalls.push(pathname);
        preopServer.existsCalled = true;
        return jsonResponse({ code: 0, data: false });
      }
      if (method === "POST" && pathname === "/api/his/v1/nb-to-dieu-tri") {
        return jsonResponse({
          code: 0,
          data: {
            id: preopServer.careSheetId,
            nbDotDieuTriId: 604362,
            thoiGianYLenh: "2026-12-16 10:00:00",
          },
        });
      }
      if (pathname === "/api/his/v1/kho-thiet-lap-chon-kho/theo-tai-khoan") {
        return jsonResponse({ code: 0, data: [{ id: 402, ma: "KL", ten: "Kho lẻ" }] });
      }
      if (pathname === "/api/his/v1/kho-ton-kho/tong-hop") {
        return jsonResponse({
          code: 0,
          data: [{ dichVuId: 46074, ma: "26.11021.1", ten: "Seduxen - 5mg", loaiDichVu: 90, loaiDonThuoc: 30, soLuongKhaDung: 50, soLuongChiDinh: 2, soLuong1Lan: 2, soLan1Ngay: 1, soNgay: 1 }],
        });
      }
      if (pathname === "/api/his/v1/nb-dv-thuoc/tong-hop") {
        return jsonResponse({ code: 0, data: [] });
      }
      if (pathname === "/api/his/v1/nb-dv-thuoc/tinh-tien" || pathname === "/api/his/v1/nb-dv-thuoc/tuong-tac-thuoc") {
        const body = init.body ? JSON.parse(init.body) : [];
        return jsonResponse({ code: 0, data: body.map(() => ({ code: 0, nbDichVu: { dichVuId: 46074 } })) });
      }
      if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc") {
        return jsonResponse({ code: 0, data: [{ code: 0, id: 7001 }] });
      }
      if (pathname === "/api/his/v1/nb-dich-vu/stt-hien-thi") {
        return jsonResponse({ code: 0, data: [] });
      }
      if (method === "PATCH" && pathname === "/api/his/v1/nb-to-dieu-tri/1281990") {
        preopServer.deptHeadAgreed = true;
        return jsonResponse({ code: 0, data: { id: 1281990, yKienTruongKhoa: "Đồng ý" } });
      }
      if (method === "PATCH" && pathname === "/api/his/v1/nb-to-dieu-tri") {
        return jsonResponse({ code: 0, data: [{ id: 1281990, yKienTruongKhoa: "Đồng ý", trangThai: 10 }] });
      }
      if (
        pathname === "/api/his/v1/nb-to-dieu-tri/to-dieu-tri/1281990" ||
        pathname === "/api/his/v1/nb-to-dieu-tri/tong-hop/1281990"
      ) {
        return jsonResponse({
          code: 0,
          data: {
            dsToDieuTri: [
              {
                id: 1281990,
                nbDotDieuTriId: 604362,
                yKienTruongKhoa: preopServer.deptHeadAgreed ? "Đồng ý" : null,
                dsCdChinh: [{ id: 8606, ma: "S12.90", ten: "Gãy cột sống" }],
                dsCdChinhId: [8606],
                dsThuoc: [{ id: 7001, dichVuId: 46074, sttHienThi: 1, thuocChiDinhNgoai: false }],
              },
            ],
          },
        });
      }
      if (pathname === "/api/his/v1/nb-bien-ban-hoi-chan") {
        return jsonResponse({
          code: 0,
          data: [
            {
              id: 138902,
              maHoSo: "2612160001",
              tenNb: "NGUYỄN VĂN E2E",
              thoiGianThucHien: "2026-12-16T09:00:00+07:00",
              chuTriId: 4564,
              chuTri: { id: 4564, ma: "BM055", ten: "Đinh Ngọc Sơn" },
            },
          ],
        });
      }
      if (pathname === "/api/his/v1/nb-bien-ban-hoi-chan/trich-bien-ban") {
        return jsonResponse({ code: 0, data: [{ id: 991234 }] });
      }
      if (pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-in/604362") {
        if (url.includes("maManHinh=002")) {
          return jsonResponse({ code: 0, data: [] });
        }
        if (url.includes("maManHinh=007")) {
          return jsonResponse({
            code: 0,
            data: [
              {
                maBaoCao: "EMR_BA077",
                maPhieu: "P088",
                baoCaoId: 369,
                dsSoPhieu: [
                  {
                    soPhieu: "1281990",
                    trangThai: preopServer.p088Signed ? 10 : 0,
                    soCapKy: 1,
                    dsChuKy: preopServer.p088Signed
                      ? [{ chuKySo: 1, nguoiKyId: 4586, trangThai: 10 }]
                      : [],
                  },
                ],
              },
            ],
          });
        }
        return jsonResponse({
          code: 0,
          data: [
            {
              maBaoCao: "trich_bien_ban",
              maPhieu: "P205",
              baoCaoId: 41,
              dsSoPhieu: [
                {
                  soPhieu: "138902",
                  trangThai: preopServer.l2Signed ? 50 : preopServer.l1Signed ? 10 : 0,
                  lichSuKyId: preopServer.l1Signed ? 3624976 : null,
                  soCapKy: 2,
                  dsChuKy: preopServer.l1Signed
                    ? [
                        {
                          chuKySo: 1,
                          nguoiKyId: 4586,
                          nguoiKy: { id: 4586, ten: "BS Kiểm Thử" },
                          trangThai: 50,
                          fileSauKy: "signed-l1.pdf",
                        },
                        ...(preopServer.l2Signed
                          ? [
                              {
                                chuKySo: 2,
                                nguoiKyId: 4564,
                                nguoiKy: { id: 4564, ten: "Đinh Ngọc Sơn" },
                                trangThai: 10,
                              },
                            ]
                          : []),
                      ]
                    : [],
                },
              ],
            },
          ],
        });
      }
      if (method === "POST" && pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
        const body = init.body ? JSON.parse(init.body) : {};
        if (body.baoCaoId === 369) {
          preopServer.p088Signed = true;
        } else {
          preopServer.l1Signed = true;
        }
        return new Response("", { status: 200 });
      }
      if (pathname === "/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien") {
        return jsonResponse({
          code: 0,
          data: [{ id: 4586, ma: "VD01263", ten: "BS Kiểm Thử" }],
        });
      }
      throw new Error(`Unexpected URL in E2E server: ${method} ${url}`);
    };

    const lanCareRes = await runPreopCareLevel2(
      { nbDotDieuTriId: "604362", templateCase: "lung" },
      {
        storage: sessionTracked.storage,
        fetchImpl: sharedFetch,
        apiOrigin: HIS_API_ORIGIN,
        webOrigin: HIS_WEB_ORIGIN,
        nowMs: VALID_NOW_MS,
        nowDate: VALID_NOW_DATE,
      }
    );
    assert.equal(lanCareRes.ok, true, lanCareRes.message);
    assert.equal(lanCareRes.pipelineState.stage, PREOP_STAGES.CARE_CREATED);
    assert.equal(preopServer.existsCalled, true);

    const lanSignP205Res = await signConsultationExtract(
      { nbDotDieuTriId: "604362", consultationId: "138902" },
      {
        storage: sessionTracked.storage,
        localStorage: localTracked.storage,
        fetchImpl: sharedFetch,
        apiOrigin: HIS_API_ORIGIN,
        webOrigin: HIS_WEB_ORIGIN,
        nowMs: VALID_NOW_MS,
      }
    );
    assert.equal(lanSignP205Res.ok, true, lanSignP205Res.message);
    assert.equal(lanSignP205Res.data.enqueuedL2, true);
    assert.equal(
      sessionTracked.store.has(buildPreopSessionKey(HIS_API_ORIGIN, "604362", 4586)),
      true
    );
    assert.equal(
      localTracked.store.has(uiHelpers.getP205L2QueueStorageKey(HIS_VDUH_API_ORIGIN)),
      true
    );
    assert.equal(
      localTracked.store.has(uiHelpers.getP205SignedCacheStorageKey(HIS_VDUH_API_ORIGIN)),
      true
    );

    // 1f. Wave 2D on https://his.vduh.org:
    //     - Pre-op seamlessly continues CARE_CREATED -> COMPLETED via runPreopMedicine() using VDUH API origin & VDUH JWT
    //     - Popup shows "Đã lưu DS" and remembered C1 signed status while Server Truth is still pending/unauthenticated
    //     - Server Truth level2Signed=true on VDUH updates remembered cache AND removes stale item from shared queue
    const vduhUrls = [];
    const vduhHandler = createMessageHandler({
      storage: sessionTracked.storage,
      localStorage: localTracked.storage,
      settingsStorage: localTracked.storage,
      runtimeId: "ext-v516",
      nowMs: VALID_NOW_MS + 1000,
      fetchImpl: async (url, init = {}) => {
        vduhUrls.push(url);
        assert.equal(new URL(url).origin, HIS_VDUH_API_ORIGIN);
        assert.equal(init.headers?.Authorization, `Bearer ${vduhJwt}`);
        return sharedFetch(url, init);
      },
    });

    const vduhPreopRead = await getPreopPipelineState(
      { nbDotDieuTriId: "604362" },
      {
        storage: sessionTracked.storage,
        apiOrigin: HIS_VDUH_API_ORIGIN,
        nowMs: VALID_NOW_MS,
        nowDate: VALID_NOW_DATE,
      }
    );
    assert.equal(vduhPreopRead.pipelineState.stage, PREOP_STAGES.CARE_CREATED);

    const vduhMedRes = await runPreopMedicine(
      { nbDotDieuTriId: "604362" },
      {
        storage: sessionTracked.storage,
        fetchImpl: async (url, init = {}) => {
          vduhUrls.push(url);
          assert.equal(new URL(url).origin, HIS_VDUH_API_ORIGIN);
          assert.equal(init.headers?.Authorization, `Bearer ${vduhJwt}`);
          return sharedFetch(url, init);
        },
        apiOrigin: HIS_VDUH_API_ORIGIN,
        webOrigin: HIS_VDUH_ORIGIN,
        nowMs: VALID_NOW_MS,
        nowDate: VALID_NOW_DATE,
      }
    );
    assert.equal(vduhMedRes.ok, true, vduhMedRes.message);
    assert.equal(vduhMedRes.pipelineState.stage, PREOP_STAGES.COMPLETED);
    assert.ok(vduhUrls.length > 0);

    // Popup opened on his.vduh.org before auth shows remembered C1 + "Đã lưu DS"
    {
      const { doc, win, elements } = createPopupDomEnv();
      await initPopupApp({
        doc,
        win,
        runtime: {
          id: "ext-v516",
          onMessage: { addListener() {}, removeListener() {} },
          async sendMessage(msg) {
            if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
              return {
                ok: true,
                hasToken: false,
                webOrigin: HIS_VDUH_ORIGIN,
                apiOrigin: HIS_VDUH_API_ORIGIN,
                signer: null,
              };
            }
            if (msg.type === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE) {
              return getP205L2QueueState(
                { apiOrigin: HIS_VDUH_API_ORIGIN },
                { localStorage: localTracked.storage, nowMs: VALID_NOW_MS + 1000 }
              );
            }
            return { ok: true, data: {} };
          },
        },
        tabs: {
          async query() {
            return [{ id: 2, url: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/604362` }];
          },
        },
        storage: localTracked.storage,
        storageOnChanged: localTracked.storageOnChanged,
        searchDebounceMs: 0,
      });

      elements.get("tab-consultation").click();
      await flushMicrotasks();
      assert.equal(elements.get("consult-extract-enqueue-btn").textContent, "Đã lưu DS");
      assert.equal(elements.get("consult-extract-enqueue-btn").disabled, true);
      assert.equal(elements.get("consult-extract-badge").textContent, "Đã ký số C1 (đã nhớ)");
      win.dispatchEvent({ type: "pagehide" });
    }

    // Now HIS marks L2 signed on VDUH -> Server Truth overwrites remembered cache and reconciles shared queue
    preopServer.l2Signed = true;
    const serverTruthStatus = await getConsultationExtractStatus(
      { nbDotDieuTriId: "604362", consultationId: "138902" },
      {
        storage: sessionTracked.storage,
        localStorage: localTracked.storage,
        fetchImpl: async (url, init = {}) => {
          assert.equal(new URL(url).origin, HIS_VDUH_API_ORIGIN);
          return sharedFetch(url, init);
        },
        apiOrigin: HIS_VDUH_API_ORIGIN,
        webOrigin: HIS_VDUH_ORIGIN,
        nowMs: VALID_NOW_MS + 2000,
      }
    );
    assert.equal(serverTruthStatus.ok, true);
    assert.equal(serverTruthStatus.data.latestConsultation.level2Signed, true);

    const reconciledQueue = await getP205L2QueueState(
      { apiOrigin: HIS_API_ORIGIN },
      { localStorage: localTracked.storage, nowMs: VALID_NOW_MS + 2000 }
    );
    assert.equal(reconciledQueue.data.queue.length, 0);

    // 401 on VDUH evicts ONLY VDUH token and leaves LAN token intact
    const vduh401Bridge = createRuntimeBridge(
      createMessageHandler({
        storage: sessionTracked.storage,
        localStorage: localTracked.storage,
        runtimeId: "ext-v516",
        fetchImpl: async () => new Response("Unauthorized", { status: 401 }),
      }),
      { id: "ext-v516", origin: HIS_VDUH_ORIGIN }
    );
    const vduh401Res = await vduh401Bridge.sendMessage({
      type: MESSAGE_TYPES.GET_CONSULTATION_STATUS,
      nbDotDieuTriId: "604362",
      hisOrigin: HIS_VDUH_ORIGIN,
    });
    assert.equal(vduh401Res.ok, false);
    assert.equal(vduh401Res.code, "UNAUTHORIZED");
    assert.equal(await readBearerToken(sessionTracked.storage, HIS_VDUH_API_ORIGIN), null);
    assert.equal(await readBearerToken(sessionTracked.storage, HIS_API_ORIGIN), lanJwt);
    assert.ok(vduhHandler);
  });

  it("2. Production esbuild Bundle & Metafile Validation: validateDistBundle(), split content chunks in WAR, trimmed popup/idle content graphs & zero CSP violations", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "his-v516-dist-"));
    try {
      const built = await buildExtension({ outDir: tmpDir, minify: true, writeMetafile: true });
      assert.ok(built.validation.manifestTargetsChecked >= 9);
      assert.ok(built.validation.contentFilesChecked >= 3);

      const meta = JSON.parse(fs.readFileSync(path.join(tmpDir, "meta.json"), "utf8"));

      const hasInputSuffix = (inputsObj, suffix) =>
        Object.keys(inputsObj ?? {}).some((k) => k.endsWith(suffix));

      // Popup bundle inputs exclude discharge-domain.js and his-parser.js
      const popupOutput = Object.values(meta.popupJs.outputs).find((o) =>
        o.entryPoint?.endsWith("src/popup/popup.js")
      );
      assert.ok(popupOutput);
      assert.equal(hasInputSuffix(popupOutput.inputs, "src/shared/discharge-domain.js"), false);
      assert.equal(hasInputSuffix(popupOutput.inputs, "src/shared/his-parser.js"), false);

      // Content-main entry chunk excludes lazy discharge & consultation modules
      const contentMainOutput = Object.values(meta.contentMain.outputs).find((o) =>
        o.entryPoint?.endsWith("src/content/content-main.js")
      );
      assert.ok(contentMainOutput);
      for (const excluded of [
        "src/shared/discharge-domain.js",
        "src/shared/discharge-settings.js",
        "src/shared/consultation-autofill-domain.js",
        "src/shared/cover-sheet-domain.js",
        "src/shared/ui-helpers.js",
      ]) {
        assert.equal(
          hasInputSuffix(contentMainOutput.inputs, excluded),
          false,
          `content-main bundle entry must exclude ${excluded}`
        );
      }

      // Consultation lazy chunk closure (including its static shared chunk imports)
      // includes consultation-autofill-domain.js and excludes cover-sheet-domain.js & ui-helpers.js
      const consultEntry = Object.entries(meta.contentMain.outputs).find(([, o]) =>
        hasInputSuffix(o.inputs, "src/content/consultation-autofill-engine.js")
      );
      assert.ok(consultEntry, "Expected split consultation-autofill-engine chunk in metafile");
      const consultReachableInputs = new Set();
      const seenChunks = new Set();
      const chunkStack = [consultEntry[0]];
      while (chunkStack.length > 0) {
        const chunkPath = chunkStack.pop();
        if (seenChunks.has(chunkPath)) continue;
        seenChunks.add(chunkPath);
        const chunkMeta = meta.contentMain.outputs[chunkPath];
        if (!chunkMeta) continue;
        for (const inp of Object.keys(chunkMeta.inputs ?? {})) {
          consultReachableInputs.add(inp);
        }
        for (const imp of chunkMeta.imports ?? []) {
          if (imp.kind !== "dynamic-import" && imp.path) {
            chunkStack.push(imp.path);
          }
        }
      }
      const consultInputsArr = Array.from(consultReachableInputs);
      assert.equal(
        consultInputsArr.some((k) => k.endsWith("src/shared/consultation-autofill-domain.js")),
        true
      );
      assert.equal(
        consultInputsArr.some((k) => k.endsWith("src/shared/cover-sheet-domain.js")),
        false
      );
      assert.equal(
        consultInputsArr.some((k) => k.endsWith("src/shared/ui-helpers.js")),
        false
      );

      // Every emitted content chunk lives under dist/src/content/ and matches web_accessible_resources
      const manifest = JSON.parse(fs.readFileSync(path.join(EXTENSION_ROOT, "manifest.json"), "utf8"));
      const warMatchers = (manifest.web_accessible_resources ?? [])
        .flatMap((e) => e.resources ?? [])
        .map(globToRegex);
      for (const outRel of Object.keys(meta.contentMain.outputs)) {
        const distRel = outRel.replace(/^.*?dist\/[^/]+\//, "");
        const normalizedRel = outRel.includes("src/content/")
          ? outRel.slice(outRel.indexOf("src/content/"))
          : distRel;
        assert.ok(
          normalizedRel.startsWith("src/content/") && normalizedRel.endsWith(".js"),
          `Unexpected content chunk path: ${outRel}`
        );
        assert.equal(
          warMatchers.some((re) => re.test(normalizedRel)),
          true,
          `Chunk ${normalizedRel} not covered by web_accessible_resources`
        );
      }

      // Validate repository extension/dist/
      const repoDistDir = path.join(EXTENSION_ROOT, "dist");
      assert.equal(fs.existsSync(repoDistDir), true, "extension/dist/ must exist");
      const repoValidation = validateDistBundle(repoDistDir);
      assert.ok(repoValidation.manifestTargetsChecked >= 9);
      assert.ok(repoValidation.contentFilesChecked >= 3);

      const distSw = fs.readFileSync(path.join(repoDistDir, "src/background/service-worker.js"), "utf8");
      const distPopup = fs.readFileSync(path.join(repoDistDir, "src/popup/popup.js"), "utf8");
      assert.equal(/\bimport\s*\(/.test(distSw), false);
      assert.equal(/\bfrom\s*["']\.\.?\//.test(distSw), false);
      assert.equal(/\bfrom\s*["']\.\.?\//.test(distPopup), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // Verify content-main.js uses static string-literal relative dynamic import() (never chrome.runtime.getURL inside import())
    const contentMainSrc = fs.readFileSync(path.join(SRC_DIR, "content/content-main.js"), "utf8");
    const dynamicImportMatches = [...contentMainSrc.matchAll(/\bimport\s*\(([^)]+)\)/g)];
    assert.ok(dynamicImportMatches.length >= 6);
    for (const match of dynamicImportMatches) {
      assert.match(match[1].trim(), /^["']\.{1,2}\/[^"']+\.js["']$/);
      assert.equal(match[1].includes("chrome.runtime.getURL"), false);
    }
  });

  it("3. Tightened Static Security, Architecture, Purity, Bundle Budget & Dual-Origin QA Checklist Audit", () => {
    // 3a. popup.js <= 6 static modules, < 500 KB raw, excludes trimmed/heavy domain modules
    const popupGraph = collectStaticGraph(path.join(SRC_DIR, "popup/popup.js"));
    const popupRels = Array.from(popupGraph).map((p) =>
      path.relative(EXTENSION_ROOT, p).split(path.sep).join("/")
    );
    const popupRawBytes = Array.from(popupGraph).reduce((sum, p) => sum + fs.statSync(p).size, 0);
    assert.ok(popupRels.length <= 6, `Expected <= 6 static popup modules, got ${popupRels.length}`);
    assert.ok(popupRawBytes < 500 * 1024, `Expected popup closure < 500 KB, got ${popupRawBytes} B`);
    for (const forbidden of [
      "src/shared/discharge-domain.js",
      "src/shared/his-parser.js",
      "src/shared/cover-sheet-domain.js",
      "src/shared/consultation-domain.js",
      "src/shared/muc-a-domain.js",
      "src/shared/preop-domain.js",
      "src/shared/referral-domain.js",
    ]) {
      assert.equal(popupRels.includes(forbidden), false, `popup.js must exclude ${forbidden}`);
    }

    // 3b. ui-helpers.js allowed deps strictly [constants.js, url-parser.js] + === re-export identity
    const uiDeps = extractStaticImports(path.join(SRC_DIR, "shared/ui-helpers.js"))
      .map((p) => path.basename(p))
      .sort();
    assert.deepEqual(uiDeps, ["constants.js", "url-parser.js"]);

    for (const name of [
      "normalizeDiagnosis",
      "normalizeTemplateCase",
      "normalizeDischargeMode",
      "formatDoctorDisplay",
    ]) {
      assert.strictEqual(dischargeDomain[name], uiHelpers[name], `discharge-domain.${name} === uiHelpers`);
    }
    for (const name of [
      "CONSULTATION_SELECT_DEFAULTS",
      "CONSULTATION_TEXT_TEMPLATES",
      "CONSULTATION_FIELD_SPECS",
      "formatDemographicPhrase",
      "extractPatientDemographics",
      "extractPatientDepartment",
      "resolveConsultationDepartment",
      "resolveConsultationStaff",
      "buildConsultationPreOpSummaryText",
      "buildConsultationAutofillPayload",
    ]) {
      assert.strictEqual(
        consultationDomain[name],
        consultationAutofillDomain[name],
        `consultation-domain.${name} === consultationAutofillDomain`
      );
    }

    // 3c. Consultation engine & idle content-main exclusion + lazy Intl.DateTimeFormat
    const consultGraph = Array.from(
      collectStaticGraph(path.join(SRC_DIR, "content/consultation-autofill-engine.js"))
    ).map((p) => path.relative(EXTENSION_ROOT, p).split(path.sep).join("/"));
    assert.equal(consultGraph.includes("src/shared/cover-sheet-domain.js"), false);
    assert.equal(consultGraph.includes("src/shared/ui-helpers.js"), false);

    const contentMainGraph = Array.from(
      collectStaticGraph(path.join(SRC_DIR, "content/content-main.js"))
    ).map((p) => path.relative(EXTENSION_ROOT, p).split(path.sep).join("/"));
    assert.equal(contentMainGraph.includes("src/shared/discharge-domain.js"), false);
    assert.equal(contentMainGraph.includes("src/shared/discharge-settings.js"), false);

    for (const rel of ["content/content-main.js", "shared/consultation-autofill-domain.js"]) {
      const stripped = stripJsComments(fs.readFileSync(path.join(SRC_DIR, rel), "utf8"));
      assert.equal(/new\s+Intl\.DateTimeFormat/.test(stripped) && rel === "content/content-main.js", false);
      if (rel === "shared/consultation-autofill-domain.js") {
        // Ensure no top-level module-eval Intl.DateTimeFormat outside function body
        const topLevelOnly = stripped.replace(/function\s+[a-zA-Z0-9_]+\s*\([^)]*\)\s*\{[\s\S]*?\n\}/g, "");
        assert.equal(/Intl\.DateTimeFormat/.test(topLevelOnly), false);
      }
    }

    // 3d. Scoped hisP205SignedCache::vduh-his + custom-origin isolation vs strict per-origin hisBearerToken::*
    assert.equal(
      uiHelpers.getP205SignedCacheStorageKey(HIS_API_ORIGIN),
      `hisP205SignedCache::${HIS_SHARED_WORKFLOW_SCOPE}`
    );
    assert.equal(
      uiHelpers.getP205SignedCacheStorageKey(HIS_VDUH_API_ORIGIN),
      `hisP205SignedCache::${HIS_SHARED_WORKFLOW_SCOPE}`
    );
    assert.equal(
      uiHelpers.getP205SignedCacheStorageKey("https://custom-his.example"),
      "hisP205SignedCache::https://custom-his.example"
    );
    assert.notEqual(
      getBearerTokenStorageKey(HIS_API_ORIGIN),
      getBearerTokenStorageKey(HIS_VDUH_API_ORIGIN)
    );

    // 3e. Security & purity across extension/src/
    for (const file of collectFilesRecursive(SRC_DIR, ".js")) {
      const code = fs.readFileSync(file, "utf8");
      const rel = path.relative(SRC_DIR, file).split(path.sep).join("/");
      if (rel !== "content/discharge-autofill-engine.js") {
        assert.equal(/\binnerHTML\b/.test(code), false, `innerHTML forbidden in ${rel}`);
      }
      assert.equal(/\beval\s*\(/.test(code), false, `eval() forbidden in ${rel}`);
      assert.equal(/\bnew\s+Function\s*\(/.test(code), false, `new Function() forbidden in ${rel}`);
    }
    assert.equal(
      /\bclassList\b/.test(fs.readFileSync(path.join(SRC_DIR, "popup/popup.js"), "utf8")),
      false
    );
    for (const file of collectFilesRecursive(path.join(SRC_DIR, "content"), ".js")) {
      const code = fs.readFileSync(file, "utf8");
      assert.equal(/\bunload\b/.test(code), false);
      assert.equal(/\bbeforeunload\b/.test(code), false);
    }
    for (const file of collectFilesRecursive(path.join(SRC_DIR, "shared"), ".js")) {
      const stripped = stripJsComments(fs.readFileSync(file, "utf8"));
      assert.equal(/\bwindow\b/.test(stripped), false, `window forbidden in ${file}`);
      assert.equal(/\bdocument\b/.test(stripped), false, `document forbidden in ${file}`);
      assert.equal(/\bchrome\./.test(stripped), false, `chrome.* forbidden in ${file}`);
    }
    for (const file of collectFilesRecursive(path.join(SRC_DIR, "background"), ".js")) {
      const code = fs.readFileSync(file, "utf8");
      assert.equal(/\bimport\s*\(/.test(code), false, `dynamic import() forbidden in ${file}`);
    }

    // 3f. Zero runtime deps & exact manifest permissions/origins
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

    // 3g. Dual-origin QA checklist audit
    const checklistPath = path.join(
      REPO_ROOT,
      "docs/CHECKLIST-v516-group2-perf-and-cross-origin-sync.md"
    );
    assert.equal(fs.existsSync(checklistPath), true);
    const checklist = fs.readFileSync(checklistPath, "utf8");
    assert.equal(/eyJ[A-Za-z0-9_-]{10,}/.test(checklist), false);
    assert.equal(/Bearer\s+[A-Za-z0-9._-]+/.test(checklist), false);
    for (const token of [
      "10.212.1.100:2320",
      "https://his.vduh.org",
      "PERF-001",
      "PERF-013",
      "PERF-026",
      "PERF-004",
      "PERF-017",
      "PERF-018",
      "PERF-019",
      "PERF-022",
      "PERF-023",
      "PERF-014",
      "PERF-015",
      "SYNC-001",
      "SYNC-002",
      "SYNC-003",
    ]) {
      assert.equal(checklist.includes(token), true, `QA checklist missing ${token}`);
    }
  });
});
