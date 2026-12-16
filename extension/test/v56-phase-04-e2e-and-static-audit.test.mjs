import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PREOP_CARE_PROGRESS_BY_CASE,
  PREOP_STAGES,
  TEMPLATE_CASES,
  TREATMENT_SHEET_FORM_CODE,
  TREATMENT_SHEET_REPORT_ID,
} from "../src/shared/constants.js";
import { buildPreopDateOptions, buildPreopSessionKey } from "../src/shared/preop-domain.js";
import { createMessageHandler, writeBearerToken } from "../src/background/his-api-service.js";
import { initContentApp } from "../src/content/content-main.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(EXTENSION_ROOT, "..");
const FIXTURE_DIR = resolve(__dirname, "fixtures", "preop-597314");

const EXPECTED_FIXTURE_FILES = [
  "nb-dot-dieu-tri-597314.json",
  "nb-dot-dieu-tri-noi-tru-597314.json",
  "nb-chi-so-song-597314.json",
  "nb-to-dieu-tri-create-1281905.json",
  "dm-dv-ky-thuat-thut-thao.json",
  "dm-quay-tiep-don.json",
  "kho-thiet-lap-chon-kho.json",
  "kho-ton-kho-21605.json",
  "nb-to-dieu-tri-editor-1281905.json",
  "phieu-in-597314-007-before.json",
  "phieu-in-597314-007-after.json",
  "dm-dv-ky-thuat-pt00.json",
];

// Deterministic local early-morning clock (02:15:30 local) so any UTC rollback would shift the date!
const FIXED_LOCAL_NOW = new Date(2026, 11, 3, 2, 15, 30);
const FIXED_NOW_MS = FIXED_LOCAL_NOW.getTime();
const EXPECTED_TODAY_KEY = "2026-12-03";
const EXPECTED_TOMORROW_KEY = "2026-12-04";

const flushMicrotasks = async (cycles = 16) => {
  for (let i = 0; i < cycles; i += 1) {
    await Promise.resolve();
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 0));
};

function loadJsonFixture(name) {
  return JSON.parse(readFileSync(resolve(FIXTURE_DIR, name), "utf8"));
}

function createFakeJwt(payloadOverrides = {}) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  const header = encode({ alg: "HS256", typ: "JWT" });
  const payload = encode({
    sub: "BS_KIEM_THU",
    userId: 11152,
    nhanVienId: 11152,
    user_name: "BS_KIEM_THU",
    full_name: "Bác sĩ Kiểm thử",
    exp: Math.floor(FIXED_NOW_MS / 1000) + 7200,
    ...payloadOverrides,
  });
  return `${header}.${payload}.sig`;
}

function createTrackedStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  const listeners = new Set();

  return {
    store,
    storageOnChanged: {
      addListener(fn) {
        listeners.add(fn);
      },
      removeListener(fn) {
        listeners.delete(fn);
      },
    },
    storage: {
      async get(keys) {
        if (keys == null) {
          return Object.fromEntries(store.entries());
        }
        const list = Array.isArray(keys)
          ? keys
          : typeof keys === "string"
            ? [keys]
            : Object.keys(keys);
        const out = {};
        for (const k of list) {
          if (store.has(k)) {
            out[k] = structuredClone(store.get(k));
          }
        }
        return out;
      },
      async set(entries) {
        const changes = {};
        for (const [k, v] of Object.entries(entries ?? {})) {
          const oldValue = store.has(k) ? store.get(k) : undefined;
          const cloned = structuredClone(v);
          store.set(k, cloned);
          changes[k] = { oldValue, newValue: cloned };
        }
        if (Object.keys(changes).length > 0) {
          for (const fn of listeners) {
            fn(changes, "local");
          }
        }
      },
      async remove(keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        for (const k of list) {
          store.delete(k);
        }
      },
    },
  };
}

function createJsonResponse(body, status = 200) {
  const rawText = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return rawText;
    },
  };
}

function createFixtureReplayFetch({
  stockMode = "partial",
  stiprolStock = 0,
  failMealPostOnce = false,
} = {}) {
  const fPatient = loadJsonFixture("nb-dot-dieu-tri-597314.json");
  const fNoiTru = loadJsonFixture("nb-dot-dieu-tri-noi-tru-597314.json");
  const fVitals = loadJsonFixture("nb-chi-so-song-597314.json");
  const fCreateSheet = loadJsonFixture("nb-to-dieu-tri-create-1281905.json");
  const fEnemaCat = loadJsonFixture("dm-dv-ky-thuat-thut-thao.json");
  const fQuay = loadJsonFixture("dm-quay-tiep-don.json");
  const fKho = loadJsonFixture("kho-thiet-lap-chon-kho.json");
  const fTonKho = loadJsonFixture("kho-ton-kho-21605.json");
  const fEditor = loadJsonFixture("nb-to-dieu-tri-editor-1281905.json");
  const fPhieuBefore = loadJsonFixture("phieu-in-597314-007-before.json");
  const fPhieuAfter = loadJsonFixture("phieu-in-597314-007-after.json");
  const fMealCat = loadJsonFixture("dm-dv-ky-thuat-pt00.json");

  if (stockMode === "full") {
    for (const item of fTonKho.data) {
      if (item.dichVuId === 46161) {
        item.soLuongKhaDung = 10;
      }
    }
  }

  const requests = [];
  const state = {
    careSheetId: 1281905,
    mealSheetId: 1281923,
    orderedEnema: false,
    orderedDrugs: [],
    orderedMeals: [],
    deptHeadAgreed: false,
    signedSheets: new Set(),
    mealPostFailuresLeft: failMealPostOnce ? 1 : 0,
  };

  const fetchImpl = async (url, options = {}) => {
    const method = (options.method || "GET").toUpperCase();
    const parsedUrl = new URL(url);
    const pathname = parsedUrl.pathname;
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({
      method,
      origin: parsedUrl.origin,
      pathname,
      searchParams: parsedUrl.searchParams,
      headers: options.headers ?? {},
      body,
    });

    if (method === "GET" && pathname === "/api/his/v1/nb-dot-dieu-tri/597314") {
      return createJsonResponse(fPatient);
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-dot-dieu-tri/noi-tru/597314") {
      return createJsonResponse(fNoiTru);
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-chi-so-song") {
      return createJsonResponse(fVitals);
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-to-dieu-tri/tong-hop") {
      return createJsonResponse({
        code: 0,
        data: [
          {
            id: 1281796,
            khoaChiDinhId: 180,
            thoiGianYLenh: "2026-12-03 10:00:00",
            dsCdChinh: fNoiTru.data.dsCdChinh ?? [{ id: 8606, ma: "S12.90", ten: "Gãy cổ" }],
            dsCdKemTheo: fNoiTru.data.dsCdKemTheo ?? [],
            moTa: fNoiTru.data.cdChinh ?? "S12.90",
          },
        ],
      });
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri") {
      return createJsonResponse({ code: 0, data: true });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-to-dieu-tri") {
      const cloned = structuredClone(fCreateSheet);
      cloned.data.id = body?.dienBienBenh === "suất ăn" ? state.mealSheetId : state.careSheetId;
      cloned.data.dienBienBenh = body?.dienBienBenh ?? cloned.data.dienBienBenh;
      cloned.data.thoiGianYLenh = body?.thoiGianYLenh ?? cloned.data.thoiGianYLenh;
      return createJsonResponse(cloned);
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt/tong-hop") {
      return createJsonResponse({
        code: 0,
        data: state.orderedEnema ? [{ id: 901, maDichVu: "09090090", dichVuId: 17891 }] : [],
      });
    }
    if (method === "GET" && pathname === "/api/his/v1/dm-dv-ky-thuat/tong-hop") {
      const timKiem = parsedUrl.searchParams.get("timKiem");
      if (timKiem === "09090090") {
        return createJsonResponse(fEnemaCat);
      }
      if (timKiem === "pt00") {
        return createJsonResponse(fMealCat);
      }
    }
    if (method === "GET" && pathname === "/api/his/v1/dm-quay-tiep-don/theo-tai-khoan") {
      return createJsonResponse(fQuay);
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt/tinh-tien") {
      if (typeof body?.[0]?.nbDichVu?.loaiHinhThanhToanId !== "number") {
        return createJsonResponse({ code: 1, message: "Dữ liệu sai định dạng" }, 400);
      }
      return createJsonResponse({
        code: 0,
        data: [
          {
            code: 0,
            nbDichVu: {
              dichVuId: 17891,
              giaBaoHiem: 96100,
              giaKhongBaoHiem: 96100,
              loaiHinhThanhToanId: 2,
            },
          },
        ],
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt") {
      if (typeof body?.[0]?.nbDichVu?.loaiHinhThanhToanId !== "number") {
        return createJsonResponse({ code: 1, message: "Dữ liệu sai định dạng" }, 400);
      }
      state.orderedEnema = true;
      return createJsonResponse({ code: 0, data: [{ code: 0, id: 9901 }] });
    }
    if (method === "GET" && pathname === "/api/his/v1/kho-thiet-lap-chon-kho/theo-tai-khoan") {
      return createJsonResponse(fKho);
    }
    if (method === "PUT" && pathname === "/api/his/v1/kho-ton-kho/tong-hop") {
      if (body?.timKiem === "stip") {
        return createJsonResponse({
          code: 0,
          data:
            typeof stiprolStock === "number"
              ? [
                  {
                    dichVuId: 46119,
                    ma: "26.13062.4",
                    ten: "Stiprol - 6.75g/9g",
                    loaiDichVu: 90,
                    dsDuongDungId: [29],
                    soLuongKhaDung: stiprolStock,
                  },
                ]
              : [],
        });
      }
      return createJsonResponse(fTonKho);
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-dv-thuoc/tong-hop") {
      return createJsonResponse({ code: 0, data: state.orderedDrugs });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc/tinh-tien") {
      return createJsonResponse({
        code: 0,
        data: body.map((item) => ({
          code: 0,
          nbDichVu: { dichVuId: item.nbDichVu.dichVuId },
        })),
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc/tuong-tac-thuoc") {
      return createJsonResponse({
        code: 0,
        data: body.map(() => ({ code: 0 })),
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc") {
      for (const item of body) {
        state.orderedDrugs.push({
          id: 7000 + state.orderedDrugs.length,
          dichVuId: item.nbDichVu.dichVuId,
          soLuong: item.nbDichVu.soLuong,
        });
      }
      return createJsonResponse({
        code: 0,
        data: body.map((_, idx) => ({ code: 0, id: 7000 + idx })),
      });
    }
    if (method === "GET" && pathname.startsWith("/api/his/v1/nb-to-dieu-tri/tong-hop/")) {
      const sheetId = Number(pathname.split("/").pop());
      return createJsonResponse({
        code: 0,
        data: {
          id: sheetId,
          nbDotDieuTriId: 597314,
          yKienTruongKhoa: state.deptHeadAgreed ? "Đồng ý" : null,
          YKienTruongKhoa: state.deptHeadAgreed ? "Đồng ý" : null,
          dsCdChinh: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ" }],
          dsCdKemTheo: [],
        },
      });
    }
    if (method === "PATCH" && pathname.startsWith("/api/his/v1/nb-to-dieu-tri/")) {
      state.deptHeadAgreed = true;
      return createJsonResponse({
        code: 0,
        data: { id: Number(pathname.split("/").pop()), yKienTruongKhoa: "Đồng ý" },
      });
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-in/597314") {
      const sheetId = parsedUrl.searchParams.get("chiDinhTuDichVuId") || String(state.careSheetId);
      const isSigned = state.signedSheets.has(String(sheetId));
      const base = structuredClone(isSigned ? fPhieuAfter : fPhieuBefore);
      const p088 = (base.data || []).find((g) => g.ma === "P088");
      if (p088 && Array.isArray(p088.dsSoPhieu)) {
        const entry = p088.dsSoPhieu.find((p) => String(p.soPhieu) === String(state.careSheetId));
        if (entry && String(sheetId) !== String(state.careSheetId)) {
          entry.soPhieu = String(sheetId);
        }
      }
      return createJsonResponse(base);
    }
    if (method === "GET" && pathname.startsWith("/api/his/v1/nb-to-dieu-tri/to-dieu-tri/")) {
      const sheetId = Number(pathname.split("/").pop());
      const cloned = structuredClone(fEditor);
      if (Array.isArray(cloned.data?.dsToDieuTri) && cloned.data.dsToDieuTri[0]) {
        cloned.data.dsToDieuTri[0].id = sheetId;
        cloned.data.dsToDieuTri[0].yKienTruongKhoa = state.deptHeadAgreed ? "Đồng ý" : null;
        if (sheetId !== state.careSheetId) {
          cloned.data.dsToDieuTri[0].dsThuoc = [];
        }
      }
      return createJsonResponse(cloned);
    }
    if (method === "PATCH" && pathname === "/api/his/v1/nb-to-dieu-tri") {
      return createJsonResponse({ code: 0, data: body });
    }
    if (method === "POST" && pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
      state.signedSheets.add(String(body.soPhieu));
      return createJsonResponse("", 200);
    }
    if (method === "PUT" && pathname === "/api/his/v1/nb-dich-vu/stt-hien-thi") {
      return createJsonResponse({ code: 0, data: body });
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-dv-suat-an/tong-hop") {
      return createJsonResponse({ code: 0, data: state.orderedMeals });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-suat-an/tinh-tien") {
      return createJsonResponse({ code: 0, data: [{ code: 0 }] });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-suat-an") {
      if (state.mealPostFailuresLeft > 0) {
        state.mealPostFailuresLeft -= 1;
        return createJsonResponse({ code: 500, message: "Lỗi tạm thời khi kê suất ăn" }, 500);
      }
      state.orderedMeals.push({
        id: 8801 + state.orderedMeals.length,
        dichVuId: 25236,
        maDichVu: "PT00.Trưa",
      });
      return createJsonResponse({ code: 0, data: [{ code: 0, id: 8801 }] });
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-bien-ban-hoi-chan") {
      return createJsonResponse({ code: 0, data: [] });
    }
    return createJsonResponse({ code: 0, data: [] });
  };

  return { fetchImpl, requests, state };
}

function createDomEnv(
  initialUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314`
) {
  function matchesSelector(el, selector) {
    const s = selector.trim();
    if (!s) return false;
    if (s.startsWith("#")) return el.id === s.slice(1);
    if (s.startsWith(".")) return el.className.split(/\s+/).includes(s.slice(1));
    const attrMatch = s.match(/^\[([^\]=]+)(?:="([^"]*)")?\]$/);
    if (attrMatch) {
      const val = el.getAttribute(attrMatch[1]);
      return attrMatch[2] !== undefined ? val === attrMatch[2] : val !== null;
    }
    return el.tagName === s.toUpperCase();
  }

  function createEl(tagName) {
    const listeners = new Map();
    const attributes = new Map();
    const children = [];
    let text = "";
    let parentNode = null;
    let shadowRoot = null;
    let id = "";
    let className = "";
    let value = "";
    let hidden = false;
    let disabled = false;
    let selected = false;
    let open = false;
    let htmlFor = "";

    const el = {
      tagName: String(tagName).toUpperCase(),
      nodeType: 1,
      style: {},
      type: "",
      title: "",
      get id() { return id; },
      set id(v) {
        id = String(v ?? "");
        attributes.set("id", id);
      },
      get className() { return className; },
      set className(v) {
        className = String(v ?? "");
        attributes.set("class", className);
      },
      get htmlFor() { return htmlFor; },
      set htmlFor(v) {
        htmlFor = String(v ?? "");
        attributes.set("for", htmlFor);
      },
      get hidden() { return hidden; },
      set hidden(v) { hidden = Boolean(v); },
      get disabled() { return disabled; },
      set disabled(v) { disabled = Boolean(v); },
      get selected() { return selected; },
      set selected(v) { selected = Boolean(v); },
      get open() { return open; },
      set open(v) { open = Boolean(v); },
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
          for (const child of children) {
            if (child.tagName === "OPTION") {
              child.selected = child.value === value;
            }
          }
        }
      },
      get parentNode() { return parentNode; },
      set parentNode(v) { parentNode = v; },
      get children() { return children; },
      get childNodes() { return children; },
      get firstChild() { return children[0] ?? null; },
      get options() { return children.filter((c) => c.tagName === "OPTION"); },
      get textContent() {
        if (children.length === 0) return text;
        return text + children.map((c) => c.textContent).join("");
      },
      set textContent(v) {
        text = String(v ?? "");
        children.length = 0;
      },
      get shadowRoot() { return shadowRoot; },
      appendChild(child) {
        if (!child) return child;
        if (child.nodeType === 11 && Array.isArray(child.children)) {
          for (const nested of [...child.children]) {
            el.appendChild(nested);
          }
          return child;
        }
        if (child.parentNode && child.parentNode !== el) {
          child.parentNode.removeChild(child);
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
      remove() {
        parentNode?.removeChild?.(el);
      },
      setAttribute(name, val) {
        const key = String(name);
        const sVal = String(val);
        attributes.set(key, sVal);
        if (key === "id") id = sVal;
        if (key === "class") className = sVal;
        if (key === "for") htmlFor = sVal;
        if (key === "hidden") hidden = true;
      },
      getAttribute(name) {
        return attributes.has(name) ? attributes.get(name) : null;
      },
      removeAttribute(name) {
        attributes.delete(name);
        if (name === "hidden") hidden = false;
      },
      contains(target) {
        if (target === el) return true;
        return children.some((c) => c.contains?.(target));
      },
      focus() {
        doc.activeElement = el;
      },
      attachShadow() {
        shadowRoot = createEl("SHADOW-ROOT");
        shadowRoot.host = el;
        shadowRoot.getElementById = (targetId) => shadowRoot.querySelector(`#${targetId}`);
        return shadowRoot;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(event) {
        const evt = {
          target: el,
          currentTarget: el,
          preventDefault() {},
          stopPropagation() {},
          ...event,
        };
        for (const fn of [...(listeners.get(evt.type) ?? [])]) {
          fn(evt);
        }
        return true;
      },
      click() {
        if (disabled) return;
        el.dispatchEvent({ type: "click" });
      },
      querySelector(selector) {
        return el.querySelectorAll(selector)[0] ?? null;
      },
      querySelectorAll(selector) {
        const results = [];
        const visit = (node) => {
          for (const child of node.children ?? []) {
            if (matchesSelector(child, selector)) results.push(child);
            visit(child);
          }
        };
        visit(el);
        return results;
      },
      closest(selector) {
        let cur = el;
        while (cur) {
          if (matchesSelector(cur, selector)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
    };
    return el;
  }

  const body = createEl("body");
  const doc = {
    body,
    activeElement: null,
    createElement: createEl,
    createDocumentFragment: () => ({
      nodeType: 11,
      children: [],
      appendChild(c) {
        this.children.push(c);
        return c;
      },
    }),
    getElementById: (id) => body.querySelector(`#${id}`),
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
  };

  let reloadCount = 0;
  let assignCount = 0;
  const winListeners = new Map();
  const win = {
    location: {
      href: initialUrl,
      reload() { reloadCount += 1; },
      assign() { assignCount += 1; },
    },
    history: {
      pushState: (_s, _t, u) => { if (u) win.location.href = String(u); },
      replaceState: (_s, _t, u) => { if (u) win.location.href = String(u); },
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const fn of [...(winListeners.get(event.type) ?? [])]) {
        fn(event);
      }
    },
    open: () => null,
    getReloadCount: () => reloadCount,
    getAssignCount: () => assignCount,
  };

  return { doc, win, createEl };
}

function createPopupDomFixture() {
  const { doc, win, createEl } = createDomEnv();
  const els = {};
  const addEl = (tag, id, className = "", text = "", { hidden = false, disabled = false, attrs = {} } = {}) => {
    const el = createEl(tag);
    if (id) {
      el.id = id;
      els[id] = el;
    }
    if (className) el.className = className;
    if (text) el.textContent = text;
    el.hidden = hidden;
    el.disabled = disabled;
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    return el;
  };

  const mainView = addEl("div", "main-view", "view-panel");
  const authErrorBanner = addEl("div", "auth-error-banner", "auth-error-banner", "", { hidden: true, attrs: { role: "alert" } });
  authErrorBanner.appendChild(addEl("span", "auth-error-text", "auth-error-text"));

  const patientAddressSection = addEl("section", "patient-address-section", "patient-address-section");
  patientAddressSection.appendChild(addEl("button", "copy-address-btn", "address-copy-btn", "Copy", { disabled: true }));
  patientAddressSection.appendChild(addEl("div", "patient-address-value", "patient-address-value", "Chưa tải địa chỉ"));

  const tabList = addEl("div", "tab-list", "tab-list", "", { attrs: { role: "tablist" } });
  const tabDischarge = addEl("button", "tab-discharge", "tab-btn tab-btn-active", "Ra viện + Chuyển tuyến", {
    attrs: { role: "tab", "aria-controls": "panel-discharge", "aria-selected": "true", tabindex: "0" },
  });
  const tabConsultation = addEl("button", "tab-consultation", "tab-btn", "Làm Hội chẩn", {
    attrs: { role: "tab", "aria-controls": "panel-consultation", "aria-selected": "false", tabindex: "-1" },
  });
  tabList.appendChild(tabDischarge);
  tabList.appendChild(tabConsultation);

  const panelDischarge = addEl("section", "panel-discharge", "tab-panel", "", {
    attrs: { role: "tabpanel", "aria-labelledby": "tab-discharge" },
  });
  panelDischarge.appendChild(addEl("button", "autofill-btn", "btn btn-success", "Điền thông tin ra viện", { disabled: true }));
  panelDischarge.appendChild(addEl("div", "autofill-status", "status-slot", "", { hidden: true }));

  const panelConsultation = addEl("section", "panel-consultation", "tab-panel", "", {
    hidden: true,
    attrs: { role: "tabpanel", "aria-labelledby": "tab-consultation" },
  });

  const preopSection = addEl("section", "preop-prep-section", "consultation-section preop-prep-section");
  const preopHeader = addEl("div", "", "consultation-header preop-header");
  preopHeader.appendChild(addEl("span", "", "status-label", "Chuẩn bị mổ cột sống"));
  preopHeader.appendChild(addEl("span", "preop-stage-badge", "badge badge-muted preop-stage-badge", "Chưa chọn BN"));

  const careDateRow = addEl("div", "", "preop-row");
  careDateRow.appendChild(addEl("label", "", "preop-label", "Ngày y lệnh:", { attrs: { for: "preop-care-date-select" } }));
  careDateRow.appendChild(addEl("select", "preop-care-date-select", "select-input preop-date-select"));

  const careActionRow = addEl("div", "", "preop-row preop-care-action-row");
  const caseToggle = addEl("div", "", "template-toggle preop-case-toggle", "", {
    attrs: { role: "group", "aria-label": "Chọn mẫu Chăm sóc cấp 2" },
  });
  caseToggle.appendChild(
    addEl("button", "preop-case-lung-btn", "toggle-btn toggle-btn-active preop-case-lung-btn", "Mổ lưng", {
      attrs: { "aria-pressed": "true", "data-preop-case": "lung" },
    })
  );
  caseToggle.appendChild(
    addEl("button", "preop-case-co-btn", "toggle-btn preop-case-co-btn", "Mổ cổ", {
      attrs: { "aria-pressed": "false", "data-preop-case": "co" },
    })
  );
  careActionRow.appendChild(caseToggle);
  careActionRow.appendChild(addEl("button", "preop-care-btn", "btn btn-primary preop-btn preop-care-btn", "Chăm sóc cấp 2", { disabled: true }));

  const pairRow = addEl("div", "", "preop-pair-actions");
  pairRow.appendChild(addEl("button", "preop-enema-btn", "btn btn-secondary preop-btn preop-enema-btn", "Thụt tháo", { disabled: true }));
  pairRow.appendChild(addEl("button", "preop-medicine-btn", "btn btn-secondary preop-btn preop-medicine-btn", "Thuốc cbm cs", { disabled: true }));

  const mealRow = addEl("div", "", "preop-row preop-meal-row");
  mealRow.appendChild(addEl("label", "", "preop-label", "Ngày ăn:", { attrs: { for: "preop-meal-date-select" } }));
  mealRow.appendChild(addEl("select", "preop-meal-date-select", "select-input preop-date-select"));
  mealRow.appendChild(addEl("button", "preop-meal-btn", "btn btn-secondary preop-btn preop-meal-btn", "Suất ăn", { disabled: true }));

  const preopStatus = addEl("div", "preop-status", "status-slot preop-status-slot", "", {
    hidden: true,
    attrs: { role: "status", "aria-live": "polite" },
  });

  preopSection.appendChild(preopHeader);
  preopSection.appendChild(careDateRow);
  preopSection.appendChild(careActionRow);
  preopSection.appendChild(pairRow);
  preopSection.appendChild(mealRow);
  preopSection.appendChild(preopStatus);
  panelConsultation.appendChild(preopSection);

  const consultAutofillSection = addEl("section", "consultation-autofill-section", "consultation-section");
  consultAutofillSection.appendChild(addEl("button", "consult-autofill-btn", "btn btn-primary", "Điền thông tin Hội chẩn", { disabled: true }));
  panelConsultation.appendChild(consultAutofillSection);

  const consultExtractSection = addEl("section", "consultation-extract-section", "consultation-section");
  consultExtractSection.appendChild(addEl("span", "consult-extract-badge", "badge badge-muted", "Chưa kiểm tra"));
  consultExtractSection.appendChild(addEl("button", "consult-extract-sign-btn", "btn-inline-sign", "Gán ký", { disabled: true }));
  panelConsultation.appendChild(consultExtractSection);

  mainView.appendChild(authErrorBanner);
  mainView.appendChild(patientAddressSection);
  mainView.appendChild(tabList);
  mainView.appendChild(panelDischarge);
  mainView.appendChild(panelConsultation);
  doc.body.appendChild(mainView);

  return { doc, win, els };
}

function createCrossSurfaceBus({
  sessionStorage,
  fetchImpl,
  activeOrigin = HIS_WEB_ORIGIN,
  activeUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314`,
}) {
  const popupListeners = new Set();
  const contentListeners = new Set();
  const broadcasts = [];
  let tabReloadCalls = 0;

  const tabsApi = {
    async query(queryInfo = {}) {
      if (queryInfo.active) {
        return [{ id: 101, url: activeUrl }];
      }
      return [{ id: 101, url: activeUrl }];
    },
    async sendMessage(_tabId, msg) {
      broadcasts.push(structuredClone(msg));
      for (const fn of [...contentListeners]) {
        fn(msg, { id: "ext-v56-e2e" }, () => {});
      }
    },
    async reload() {
      tabReloadCalls += 1;
    },
  };

  const backgroundRuntime = {
    async sendMessage(msg) {
      broadcasts.push(structuredClone(msg));
      for (const fn of [...popupListeners]) {
        fn(msg, { id: "ext-v56-e2e" }, () => {});
      }
    },
  };

  const handler = createMessageHandler({
    storage: sessionStorage,
    runtimeId: "ext-v56-e2e",
    fetchImpl,
    nowDate: FIXED_LOCAL_NOW,
    nowMs: FIXED_NOW_MS,
    tabs: tabsApi,
    runtime: backgroundRuntime,
  });

  const makeSurfaceRuntime = (listenerSet, senderUrl) => ({
    id: "ext-v56-e2e",
    onMessage: {
      addListener(fn) { listenerSet.add(fn); },
      removeListener(fn) { listenerSet.delete(fn); },
    },
    async sendMessage(msg) {
      return await new Promise((resolve) => {
        handler(msg, { id: "ext-v56-e2e", origin: activeOrigin, url: senderUrl }, resolve);
      });
    },
  });

  return {
    handler,
    tabsApi,
    broadcasts,
    getTabReloadCalls: () => tabReloadCalls,
    popupRuntime: makeSurfaceRuntime(popupListeners, `${activeOrigin}/popup.html`),
    contentRuntime: makeSurfaceRuntime(contentListeners, activeUrl),
  };
}

function walkFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walkFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

describe("v5.6 Phase 04: Anonymized Fixtures, Full E2E Replay, Cross-Surface Continuity & Static Audit", () => {
  it("1. Full 4-step E2E replay against preop-597314 fixtures (Care Mổ cổ/Mổ lưng, Enema 0-sign, Medicine partial & full batched array, Meal + pendingMealsByDate retry)", async () => {
    // 1A. Mổ cổ + Partial Stock (Agatop: 0, Seduxen: 4257) + Suất ăn with mid-flow failure & pendingMealsByDate recovery
    {
      const replay = createFixtureReplayFetch({ stockMode: "partial", failMealPostOnce: true });
      const sessionTracked = createTrackedStorage();
      const localTracked = createTrackedStorage();
      await writeBearerToken(sessionTracked.storage, createFakeJwt(), HIS_API_ORIGIN);

      const bus = createCrossSurfaceBus({
        sessionStorage: sessionTracked.storage,
        fetchImpl: replay.fetchImpl,
      });

      const popupDom = createPopupDomFixture();
      await initPopupApp({
        doc: popupDom.doc,
        win: popupDom.win,
        runtime: bus.popupRuntime,
        storage: localTracked.storage,
        storageOnChanged: localTracked.storageOnChanged,
        tabs: bus.tabsApi,
        nowDate: FIXED_LOCAL_NOW,
      });

      // Switch to Tab 2 -> lazy GET_PREOP_PIPELINE_STATE
      popupDom.els["tab-consultation"].click();
      await flushMicrotasks();

      // Switch toggle to Mổ cổ and execute Step 1 (Chăm sóc cấp 2)
      popupDom.els["preop-case-co-btn"].click();
      popupDom.els["preop-care-btn"].click();
      await flushMicrotasks();

      const carePost = replay.requests.find((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-to-dieu-tri");
      assert.ok(carePost, "Expected POST /nb-to-dieu-tri for Care Level 2");
      assert.equal(carePost.body.dienBienBenh, PREOP_CARE_PROGRESS_BY_CASE[TEMPLATE_CASES.CO]);
      assert.equal(carePost.body.thoiGianYLenh, `${EXPECTED_TODAY_KEY} 02:15:30`);
      assert.equal(carePost.body.thoiGianThucHienYLenh, `${EXPECTED_TODAY_KEY} 02:15:30`);
      // selectLatestVitalSigns must pick unsorted latest thoiGianThucHien (2026-12-04T06:00:23+07:00, id 3380660 -> mach 80, nhietDo 37)
      assert.equal(carePost.body.thongTinChiSoSong.mach, 80);
      assert.equal(carePost.body.thongTinChiSoSong.nhietDo, 37);
      assert.equal(carePost.body.thongTinChiSoSong.huyetApTamThu, 120);
      assert.equal(carePost.body.thongTinChiSoSong.nhipTho, 19);

      assert.equal(popupDom.els["preop-care-btn"].disabled, true);
      assert.equal(popupDom.els["preop-enema-btn"].disabled, false);

      // Step 2: Thụt tháo -> verify phongThucHienId 2706, quayTiepDonId 193, prices, and ZERO signing calls
      const reqCountBeforeEnema = replay.requests.length;
      popupDom.els["preop-enema-btn"].click();
      await flushMicrotasks();

      const enemaReqs = replay.requests.slice(reqCountBeforeEnema);
      const enemaTinhTien = enemaReqs.find((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt/tinh-tien");
      assert.ok(enemaTinhTien, "Expected POST /nb-dv-cdha-tdcn-pt-tt/tinh-tien");
      assert.equal(enemaTinhTien.body[0].nbDichVu.loaiHinhThanhToanId, 2);
      const enemaPost = enemaReqs.find((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt");
      assert.ok(enemaPost, "Expected POST /nb-dv-cdha-tdcn-pt-tt");
      assert.equal(enemaPost.body[0].nbDichVu.dichVuId, 17891);
      assert.equal(enemaPost.body[0].nbDichVu.loaiHinhThanhToanId, 2);
      assert.equal(enemaPost.body[0].nguoiThucHienId, null);
      assert.equal(enemaPost.body[0].nbDvKyThuat.phongThucHienId, 2706);
      assert.equal(enemaPost.body[0].nbDvKyThuat.quayTiepDonId, 193);
      assert.equal(enemaPost.body[0].nbDichVu.giaBaoHiem, 96100);
      assert.equal(enemaPost.body[0].nbDichVu.giaKhongBaoHiem, 96100);
      assert.equal(
        enemaReqs.some((r) => r.pathname.includes("trinh-ky") || r.pathname.includes("phieu-in")),
        false,
        "Thụt tháo must make 0 signing/phieu-in calls"
      );

      // Step 3: Thuốc cbm cs with partial stock (Agatop: 0, Seduxen: 4257)
      const reqCountBeforeMed = replay.requests.length;
      popupDom.els["preop-medicine-btn"].click();
      await flushMicrotasks();

      const medReqs = replay.requests.slice(reqCountBeforeMed);
      const medPaths = medReqs.map((r) => `${r.method} ${r.pathname}`);
      assert.ok(medPaths.includes("POST /api/his/v1/nb-dv-thuoc/tinh-tien"));
      assert.ok(medPaths.includes("POST /api/his/v1/nb-dv-thuoc/tuong-tac-thuoc"));
      assert.ok(medPaths.includes("POST /api/his/v1/nb-dv-thuoc"));

      const createDrugReq = medReqs.find((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-dv-thuoc");
      assert.equal(createDrugReq.body.length, 1, "Only stocked Seduxen should be prescribed");
      assert.equal(createDrugReq.body[0].nbDichVu.dichVuId, 46074);
      assert.equal(createDrugReq.body[0].loaiDonThuoc, 20);

      const agreePatch = medReqs.find((r) => r.method === "PATCH" && r.pathname === "/api/his/v1/nb-to-dieu-tri/1281905");
      assert.ok(agreePatch, "Expected PATCH /nb-to-dieu-tri/1281905 for Đồng ý");
      assert.equal(agreePatch.body.yKienTruongKhoa, "Đồng ý");

      const trinhKyMed = medReqs.find((r) => r.method === "POST" && r.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky");
      assert.ok(trinhKyMed);
      assert.equal(trinhKyMed.body.baoCaoId, TREATMENT_SHEET_REPORT_ID);
      assert.equal(trinhKyMed.body.soPhieu, "1281905");
      assert.equal(
        medReqs.some((r) => r.body?.baoCaoId === 124 || r.body?.maPhieu === "P058"),
        false,
        "Must sign P088 only, never P058"
      );

      assert.match(popupDom.els["preop-status"].children[0].className, /status-warning/);
      assert.match(popupDom.els["preop-status"].textContent, /Agatop - 133ml hết tồn kho/);
      assert.match(popupDom.els["preop-status"].textContent, /Stiprol - 6\.75g\/9g hết tồn kho/);
      assert.match(popupDom.els["preop-stage-badge"].textContent, /Đã xong 3 bước CBM/);

      // Step 4: Suất ăn — first attempt fails mid-flow on POST /nb-dv-suat-an after sheet 1281923 is checkpointed
      const dateOptions = buildPreopDateOptions(FIXED_LOCAL_NOW);
      const tomorrowKey = dateOptions[1].dateKey;
      assert.equal(tomorrowKey, EXPECTED_TOMORROW_KEY);

      popupDom.els["preop-meal-btn"].click();
      await flushMicrotasks();

      const sheetPostsAfterFail = replay.requests.filter((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-to-dieu-tri");
      assert.equal(sheetPostsAfterFail.length, 2, "Meal sheet 1281923 created once");
      assert.equal(sheetPostsAfterFail[1].body.dienBienBenh, "suất ăn");
      assert.equal(sheetPostsAfterFail[1].body.thoiGianYLenh, `${EXPECTED_TOMORROW_KEY} 06:00:00`);
      assert.match(popupDom.els["preop-status"].children[0].className, /status-error/);
      assert.equal(popupDom.els["preop-meal-btn"].disabled, false);

      const sessionKey = buildPreopSessionKey(HIS_API_ORIGIN, "597314", 11152);
      const midSession = (await sessionTracked.storage.get(sessionKey))[sessionKey];
      assert.equal(midSession.pendingMealsByDate[EXPECTED_TOMORROW_KEY]?.toDieuTriId, 1281923);

      // Retry Suất ăn -> must recover pendingMealsByDate[tomorrowKey] with 0 new POST /nb-to-dieu-tri
      popupDom.els["preop-meal-btn"].click();
      await flushMicrotasks();

      const sheetPostsAfterRetry = replay.requests.filter((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-to-dieu-tri");
      assert.equal(sheetPostsAfterRetry.length, 2, "Retry must NOT create duplicate meal sheet");
      const mealPost = replay.requests.find(
        (r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-dv-suat-an" && replay.state.orderedMeals.length > 0
      );
      assert.ok(mealPost);
      assert.equal(mealPost.body[0].nbDichVu.dichVuId, 25236);
      assert.equal(mealPost.body[0].loaiBuaAnId, 2);
      assert.equal(mealPost.body[0].nbDichVu.thoiGianThucHien, `${EXPECTED_TOMORROW_KEY}T06:00:00+07:00`);

      const trinhKyMeal = replay.requests.filter((r) => r.method === "POST" && r.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky");
      assert.equal(trinhKyMeal.length, 2);
      assert.equal(trinhKyMeal[1].body.soPhieu, "1281923");
      assert.equal(trinhKyMeal[1].body.baoCaoId, 369);

      assert.equal(popupDom.els["preop-meal-btn"].disabled, true);
      assert.equal(popupDom.els["preop-meal-btn"].textContent, "Đã đặt Suất ăn");
      assert.equal(popupDom.win.getReloadCount(), 0);
      assert.equal(bus.getTabReloadCalls(), 0);
    }

    // 1B. Mổ lưng + Full Stock (Agatop: 10, Seduxen: 4257) -> batched 2-item array per endpoint in exact order
    {
      const replay = createFixtureReplayFetch({ stockMode: "full" });
      const sessionTracked = createTrackedStorage();
      await writeBearerToken(sessionTracked.storage, createFakeJwt(), HIS_API_ORIGIN);
      const bus = createCrossSurfaceBus({
        sessionStorage: sessionTracked.storage,
        fetchImpl: replay.fetchImpl,
      });

      const sendRpc = (msg) =>
        new Promise((resolve) =>
          bus.handler(msg, { id: "ext-v56-e2e", origin: HIS_WEB_ORIGIN, url: `${HIS_WEB_ORIGIN}/` }, resolve)
        );

      const careRes = await sendRpc({
        type: MESSAGE_TYPES.RUN_PREOP_CARE_LEVEL2,
        nbDotDieuTriId: "597314",
        templateCase: TEMPLATE_CASES.LUNG,
        dateOffset: 0,
      });
      assert.equal(careRes.ok, true);
      const carePost = replay.requests.find((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-to-dieu-tri");
      assert.equal(carePost.body.dienBienBenh, PREOP_CARE_PROGRESS_BY_CASE[TEMPLATE_CASES.LUNG]);

      const enemaRes = await sendRpc({ type: MESSAGE_TYPES.RUN_PREOP_ENEMA, nbDotDieuTriId: "597314" });
      assert.equal(enemaRes.ok, true);

      const medStartIdx = replay.requests.length;
      const medRes = await sendRpc({ type: MESSAGE_TYPES.RUN_PREOP_MEDICINE, nbDotDieuTriId: "597314" });
      assert.equal(medRes.ok, true);
      assert.deepEqual(medRes.warnings, []);
      assert.equal(medRes.orderedItems.length, 2);
      assert.equal(medRes.pipelineState.stage, PREOP_STAGES.COMPLETED);

      const medReqs = replay.requests.slice(medStartIdx);
      const tinhTienIdx = medReqs.findIndex((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-dv-thuoc/tinh-tien");
      const interIdx = medReqs.findIndex((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-dv-thuoc/tuong-tac-thuoc");
      const createIdx = medReqs.findIndex((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-dv-thuoc");
      assert.ok(tinhTienIdx >= 0 && interIdx > tinhTienIdx && createIdx > interIdx, "Exact order: tinh-tien -> tuong-tac-thuoc -> nb-dv-thuoc");
      assert.equal(medReqs[tinhTienIdx].body.length, 2);
      assert.equal(medReqs[interIdx].body.length, 2);
      assert.equal(medReqs[createIdx].body.length, 2);
      assert.ok(medReqs[createIdx].body.every((item) => item.loaiDonThuoc === 20));
      assert.ok(
        medReqs.some(
          (r) =>
            r.method === "POST" &&
            r.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky" &&
            (r.body?.maPhieu === TREATMENT_SHEET_FORM_CODE || r.body?.baoCaoId === 369)
        )
      );
    }
  });

  it("2. Cross-surface Popup <-> Popup live sync, chrome.storage.session continuity, headless content zero-DOM/zero-traffic & multi-origin isolation", async () => {
    const replay = createFixtureReplayFetch({ stockMode: "partial" });
    const sessionTracked = createTrackedStorage();
    const localTracked = createTrackedStorage();
    await writeBearerToken(sessionTracked.storage, createFakeJwt(), HIS_API_ORIGIN);

    const bus = createCrossSurfaceBus({
      sessionStorage: sessionTracked.storage,
      fetchImpl: replay.fetchImpl,
      activeOrigin: HIS_WEB_ORIGIN,
      activeUrl: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314`,
    });

    // Mount headless content -> must make 0 HIS RPC calls & 0 floating DOM nodes on mount
    const contentDom = createDomEnv(`${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314`);
    const destroyContent = initContentApp({
      doc: contentDom.doc,
      win: contentDom.win,
      runtime: bus.contentRuntime,
      storage: localTracked.storage,
      storageOnChanged: localTracked.storageOnChanged,
    });
    await flushMicrotasks();
    assert.equal(replay.requests.length, 0, "0 HIS API calls on content mount");
    assert.equal(contentDom.doc.getElementById("his-surgery-helper-root"), null);

    // Mount two Popup views -> Step 1 (Care Level 2) in popupDom1 live-syncs to popupDom2 via PREOP_PIPELINE_UPDATED
    const popupDom1 = createPopupDomFixture();
    await initPopupApp({
      doc: popupDom1.doc,
      win: popupDom1.win,
      runtime: bus.popupRuntime,
      storage: localTracked.storage,
      storageOnChanged: localTracked.storageOnChanged,
      tabs: bus.tabsApi,
      nowDate: FIXED_LOCAL_NOW,
    });
    const popupDom2 = createPopupDomFixture();
    await initPopupApp({
      doc: popupDom2.doc,
      win: popupDom2.win,
      runtime: bus.popupRuntime,
      storage: localTracked.storage,
      storageOnChanged: localTracked.storageOnChanged,
      tabs: bus.tabsApi,
      nowDate: FIXED_LOCAL_NOW,
    });
    popupDom1.els["tab-consultation"].click();
    popupDom2.els["tab-consultation"].click();
    await flushMicrotasks();

    popupDom1.els["preop-care-btn"].click();
    await flushMicrotasks();

    // Verify PREOP_PIPELINE_UPDATED broadcast contains zero sensitive tokens
    assert.ok(bus.broadcasts.length >= 1);
    for (const msg of bus.broadcasts) {
      assert.equal(msg.type, MESSAGE_TYPES.PREOP_PIPELINE_UPDATED);
      assert.equal("bearerToken" in msg, false);
      assert.equal("Authorization" in msg, false);
      assert.equal(JSON.stringify(msg).includes("Bearer"), false);
    }

    // popupDom2 received live broadcast immediately
    assert.equal(popupDom2.els["preop-care-btn"].disabled, true);
    assert.equal(popupDom2.els["preop-enema-btn"].disabled, false);
    assert.equal(popupDom2.els["preop-medicine-btn"].disabled, true);

    // Run Step 2 (Thụt tháo) from popupDom2 -> live-syncs to popupDom1
    popupDom2.els["preop-enema-btn"].click();
    await flushMicrotasks();
    assert.equal(popupDom1.els["preop-enema-btn"].disabled, true);
    assert.equal(popupDom1.els["preop-medicine-btn"].disabled, false);

    // Reopen fresh Popup instance -> hydrates ENEMA_ORDERED from chrome.storage.session and completes Step 3
    const popupDom3 = createPopupDomFixture();
    await initPopupApp({
      doc: popupDom3.doc,
      win: popupDom3.win,
      runtime: bus.popupRuntime,
      storage: localTracked.storage,
      storageOnChanged: localTracked.storageOnChanged,
      tabs: bus.tabsApi,
      nowDate: FIXED_LOCAL_NOW,
    });
    popupDom3.els["tab-consultation"].click();
    await flushMicrotasks();

    assert.equal(popupDom3.els["preop-care-btn"].disabled, true);
    assert.equal(popupDom3.els["preop-enema-btn"].disabled, true);
    assert.equal(popupDom3.els["preop-medicine-btn"].disabled, false);

    popupDom3.els["preop-medicine-btn"].click();
    await flushMicrotasks();

    // Popup views reach COMPLETED with 0 HIS reloads
    assert.equal(popupDom3.els["preop-medicine-btn"].disabled, true);
    assert.equal(popupDom1.els["preop-medicine-btn"].disabled, true);
    assert.match(popupDom3.els["preop-stage-badge"].textContent, /Đã xong 3 bước CBM/);
    assert.equal(contentDom.win.getReloadCount(), 0);
    assert.equal(popupDom3.win.getReloadCount(), 0);

    // Cross-origin Viet Duc sync check (SYNC-003 / D4) + strict per-origin token isolation (D5)
    await writeBearerToken(sessionTracked.storage, createFakeJwt({ nhanVienId: 11152 }), HIS_VDUH_ORIGIN);
    const vduhState = await new Promise((resolve) =>
      bus.handler(
        {
          type: MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE,
          nbDotDieuTriId: "597314",
          hisOrigin: HIS_VDUH_ORIGIN,
        },
        { id: "ext-v56-e2e", origin: HIS_VDUH_ORIGIN, url: `${HIS_VDUH_ORIGIN}/` },
        resolve
      )
    );
    assert.equal(vduhState.ok, true);
    assert.equal(vduhState.pipelineState.stage, PREOP_STAGES.COMPLETED);
    assert.notEqual(
      buildPreopSessionKey("https://custom-his.example", "597314", 11152),
      buildPreopSessionKey(HIS_VDUH_API_ORIGIN, "597314", 11152)
    );

    popupDom1.win.dispatchEvent({ type: "pagehide" });
    popupDom2.win.dispatchEvent({ type: "pagehide" });
    popupDom3.win.dispatchEvent({ type: "pagehide" });
    destroyContent();
  });

  it("3. Static security, purity, [hidden] CSS, manifest & PII/JWT hygiene audit", () => {
    const checklistPath = resolve(REPO_ROOT, "docs/CHECKLIST-v56-preop-prep-flows.md");
    assert.equal(existsSync(checklistPath), true, "QA checklist must exist");
    const checklist = readFileSync(checklistPath, "utf8");
    assert.equal(checklist.includes("10.212.1.100:2320"), true);
    assert.equal(checklist.includes("his.vduh.org"), true);

    // Verify all 12 fixtures exist & parse cleanly
    const actualFixtures = readdirSync(FIXTURE_DIR).sort();
    assert.deepEqual(actualFixtures, [...EXPECTED_FIXTURE_FILES].sort());
    for (const file of EXPECTED_FIXTURE_FILES) {
      const parsed = loadJsonFixture(file);
      assert.equal(parsed.code, 0, `${file} must have code === 0`);
    }

    // Zero setAccessLevel anywhere in extension/src/
    const srcFiles = walkFiles(resolve(EXTENSION_ROOT, "src"));
    for (const fullPath of srcFiles) {
      const code = readFileSync(fullPath, "utf8");
      assert.equal(code.includes("setAccessLevel"), false, `setAccessLevel forbidden in ${fullPath}`);
    }

    // Zero .toISOString in preop-domain.js and preop-service.js executable code
    const preopDomainSrc = readFileSync(resolve(EXTENSION_ROOT, "src/shared/preop-domain.js"), "utf8");
    const preopServiceSrc = readFileSync(resolve(EXTENSION_ROOT, "src/background/preop-service.js"), "utf8");
    assert.equal(stripJsComments(preopDomainSrc).includes(".toISOString"), false);
    assert.equal(stripJsComments(preopServiceSrc).includes(".toISOString"), false);

    // Pure modules: zero chrome., window, or document references in executable code
    for (const rel of ["src/shared/preop-domain.js", "src/shared/ui-helpers.js"]) {
      const codeNoComments = stripJsComments(readFileSync(resolve(EXTENSION_ROOT, rel), "utf8"));
      assert.equal(/\bchrome\.|\bwindow\b|\bdocument\b/.test(codeNoComments), false, `Purity violated in ${rel}`);
    }

    // [hidden] { display: none; } coverage in popup.css
    const popupCss = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.css"), "utf8");
    assert.match(popupCss, /\.preop-status-slot\[hidden\][\s\S]*?display:\s*none/);
    assert.match(popupCss, /\.status-slot\[hidden\][\s\S]*?display:\s*none/);

    // Broadcast payload in preop-service.js never includes bearerToken / Authorization
    const broadcastFnMatch = preopServiceSrc.match(/export async function broadcastPreopPipelineUpdate[\s\S]*?\n\}/);
    assert.ok(broadcastFnMatch);
    assert.equal(/bearerToken|Authorization/i.test(broadcastFnMatch[0]), false);

    // Manifest permissions unchanged
    const manifest = JSON.parse(readFileSync(resolve(EXTENSION_ROOT, "manifest.json"), "utf8"));
    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, ["activeTab", "storage", "webRequest", "clipboardWrite"]);
    assert.deepEqual(manifest.host_permissions, [
      `${HIS_WEB_ORIGIN}/*`,
      `${HIS_API_ORIGIN}/*`,
      `${HIS_VDUH_ORIGIN}/*`,
      `${HIS_VDUH_API_ORIGIN}/*`,
    ]);

    // Zero raw JWT headers across entire extension/ and zero capture PII across src + preop fixtures + v56 tests
    const rawJwtPrefix = "eyJ" + "hbGciOi";
    const allExtFiles = walkFiles(EXTENSION_ROOT);
    for (const fullPath of allExtFiles) {
      const content = readFileSync(fullPath, "utf8");
      assert.equal(content.includes(rawJwtPrefix), false, `Raw JWT found in ${fullPath}`);
    }

    const realPiiNeedles = [
      "NGUY\u1ec4N V\u0102N PH\u00d2NG",
      "NGUY\u1ec4N\u0110\u1ee8CPH\u01af\u1edcNG",
      "\u0110\u1ed7 \u0110\u1ee9c M\u1ea1nh",
      "\u0110\u1ed7 Anh Tu\u1ea5n",
      "L\u00ea Thanh Hi\u1ebfu",
      "Ho\u00e0ng Tu\u1ea5n Anh",
      "Nguy\u1ec5n Trung \u0110a",
      "0372" + "404102",
      "0010" + "96005477",
      "0240" + "97007569",
      "0360" + "63005248",
      "CB2363" + "621770243",
      "VD2612" + "002103",
      "CS2612" + "002201",
      "VD-HIS-" + "APP",
      "screenshot" + "2026",
    ];
    const cleanAuditFiles = [
      ...srcFiles,
      ...walkFiles(FIXTURE_DIR),
      resolve(__dirname, "v56-phase-01-preop-domain-and-viewmodel.test.mjs"),
      resolve(__dirname, "v56-phase-02-preop-background-service.test.mjs"),
      resolve(__dirname, "v56-phase-03-tab2-preop-ui.test.mjs"),
      resolve(__dirname, "v56-phase-04-e2e-and-static-audit.test.mjs"),
    ];
    for (const fullPath of cleanAuditFiles) {
      const content = readFileSync(fullPath, "utf8");
      for (const needle of realPiiNeedles) {
        assert.equal(content.includes(needle), false, `PII string leaked in ${fullPath}`);
      }
      if (fullPath.startsWith(FIXTURE_DIR)) {
        assert.equal(content.includes('"trace"'), false, `Server trace leaked in ${fullPath}`);
      }
    }
  });
});
