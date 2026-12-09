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
  PREOP_AGATOP_DRUG_ID,
  PREOP_CARE_PROGRESS_BY_CASE,
  PREOP_DRUG_ORDER_TYPE,
  PREOP_STAGES,
  PREOP_STIPROL_DRUG_ID,
  PREOP_STIPROL_ROUTE_ID,
  TEMPLATE_CASES,
  TREATMENT_SHEET_FORM_CODE,
  TREATMENT_SHEET_REPORT_ID,
} from "../src/shared/constants.js";
import { buildPreopDateOptions } from "../src/shared/preop-domain.js";
import { createMessageHandler, writeBearerToken } from "../src/background/his-api-service.js";
import { initContentApp } from "../src/content/content-main.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(EXTENSION_ROOT, "..");
const PREOP_FIXTURE_DIR = resolve(__dirname, "fixtures", "preop-597314");
const STIPROL_FIXTURE_DIR = resolve(__dirname, "fixtures", "stiprol-594809");

const EXPECTED_STIPROL_FIXTURE_FILES = [
  "kho-ton-kho-21605.json",
  "kho-ton-kho-stiprol.json",
  "dm-dv-kho-46119.json",
  "nb-dv-thuoc-tinh-tien-batch.json",
  "nb-dv-thuoc-tuong-tac-batch.json",
  "nb-dv-thuoc-create-batch.json",
];

const FIXED_LOCAL_NOW = new Date(2026, 11, 4, 13, 1, 50);
const FIXED_NOW_MS = FIXED_LOCAL_NOW.getTime();
const EXPECTED_TODAY_KEY = "2026-12-04";
const EXPECTED_TOMORROW_KEY = "2026-12-05";

const flushMicrotasks = async (cycles = 16) => {
  for (let i = 0; i < cycles; i += 1) {
    await Promise.resolve();
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 0));
};

function loadJsonFixture(dir, name) {
  return JSON.parse(readFileSync(resolve(dir, name), "utf8"));
}

function createFakeJwt(payloadOverrides = {}) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  const header = encode({ alg: "HS256", typ: "JWT" });
  const payload = encode({
    sub: "BS_KIEM_THU",
    userId: 5281,
    nhanVienId: 4586,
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

function createStiprolReplayFetch({
  patientId = "594809",
  careSheetId = 1286926,
  mealSheetId = 1286950,
  agatopStockOverride = null,
  stiprolStockOverride = null,
  initialOrderedDrugs = [],
  failTrinhKyOnce = false,
} = {}) {
  const fPatient = loadJsonFixture(PREOP_FIXTURE_DIR, "nb-dot-dieu-tri-597314.json");
  const fNoiTru = loadJsonFixture(PREOP_FIXTURE_DIR, "nb-dot-dieu-tri-noi-tru-597314.json");
  const fVitals = loadJsonFixture(PREOP_FIXTURE_DIR, "nb-chi-so-song-597314.json");
  const fCreateSheet = loadJsonFixture(PREOP_FIXTURE_DIR, "nb-to-dieu-tri-create-1281905.json");
  const fEnemaCat = loadJsonFixture(PREOP_FIXTURE_DIR, "dm-dv-ky-thuat-thut-thao.json");
  const fQuay = loadJsonFixture(PREOP_FIXTURE_DIR, "dm-quay-tiep-don.json");
  const fKho = loadJsonFixture(PREOP_FIXTURE_DIR, "kho-thiet-lap-chon-kho.json");
  const fEditor = loadJsonFixture(PREOP_FIXTURE_DIR, "nb-to-dieu-tri-editor-1281905.json");
  const fPhieuBefore = loadJsonFixture(PREOP_FIXTURE_DIR, "phieu-in-597314-007-before.json");
  const fPhieuAfter = loadJsonFixture(PREOP_FIXTURE_DIR, "phieu-in-597314-007-after.json");
  const fMealCat = loadJsonFixture(PREOP_FIXTURE_DIR, "dm-dv-ky-thuat-pt00.json");

  const fTonKho21605 = loadJsonFixture(STIPROL_FIXTURE_DIR, "kho-ton-kho-21605.json");
  const fTonKhoStiprol = loadJsonFixture(STIPROL_FIXTURE_DIR, "kho-ton-kho-stiprol.json");
  const fDmDvKhoStiprol = loadJsonFixture(STIPROL_FIXTURE_DIR, "dm-dv-kho-46119.json");
  const fTinhTienBatch = loadJsonFixture(STIPROL_FIXTURE_DIR, "nb-dv-thuoc-tinh-tien-batch.json");
  const fTuongTacBatch = loadJsonFixture(STIPROL_FIXTURE_DIR, "nb-dv-thuoc-tuong-tac-batch.json");
  const fCreateBatch = loadJsonFixture(STIPROL_FIXTURE_DIR, "nb-dv-thuoc-create-batch.json");

  if (typeof agatopStockOverride === "number") {
    for (const item of fTonKho21605.data) {
      if (item.dichVuId === PREOP_AGATOP_DRUG_ID) {
        item.soLuongKhaDung = agatopStockOverride;
      }
    }
  }
  if (typeof stiprolStockOverride === "number") {
    for (const item of fTonKhoStiprol.data) {
      if (item.dichVuId === PREOP_STIPROL_DRUG_ID) {
        item.soLuongKhaDung = stiprolStockOverride;
      }
    }
  }

  const requests = [];
  const state = {
    careSheetId,
    mealSheetId,
    orderedEnema: false,
    orderedDrugs: structuredClone(initialOrderedDrugs),
    orderedMeals: [],
    deptHeadAgreed: false,
    signedSheets: new Set(),
    trinhKyFailuresLeft: failTrinhKyOnce ? 1 : 0,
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

    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/${patientId}`) {
      const cloned = structuredClone(fPatient);
      cloned.data.id = Number(patientId);
      return createJsonResponse(cloned);
    }
    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/noi-tru/${patientId}`) {
      const cloned = structuredClone(fNoiTru);
      cloned.data.id = Number(patientId);
      cloned.data.phongId = 2416;
      return createJsonResponse(cloned);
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
            thoiGianYLenh: "2026-12-04 10:00:00",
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
      cloned.data.nbDotDieuTriId = Number(patientId);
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
      state.orderedEnema = true;
      return createJsonResponse({ code: 0, data: [{ code: 0, id: 9901 }] });
    }
    if (method === "GET" && pathname === "/api/his/v1/kho-thiet-lap-chon-kho/theo-tai-khoan") {
      return createJsonResponse(fKho);
    }
    if (method === "PUT" && pathname === "/api/his/v1/kho-ton-kho/tong-hop") {
      if (body?.timKiem === "stip") {
        return createJsonResponse(fTonKhoStiprol);
      }
      return createJsonResponse(fTonKho21605);
    }
    if (method === "GET" && pathname === `/api/his/v1/dm-dv-kho/${PREOP_STIPROL_DRUG_ID}`) {
      return createJsonResponse(fDmDvKhoStiprol);
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-dv-thuoc/tong-hop") {
      return createJsonResponse({ code: 0, data: state.orderedDrugs });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc/tinh-tien") {
      if (body?.length === 2 && body[1]?.nbDichVu?.dichVuId === PREOP_STIPROL_DRUG_ID) {
        return createJsonResponse(fTinhTienBatch);
      }
      return createJsonResponse({
        code: 0,
        data: body.map((item) => ({
          code: 0,
          nbDichVu: { dichVuId: item.nbDichVu.dichVuId },
        })),
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc/tuong-tac-thuoc") {
      if (body?.length === 2 && body[1]?.nbDichVu?.dichVuId === PREOP_STIPROL_DRUG_ID) {
        return createJsonResponse(fTuongTacBatch);
      }
      return createJsonResponse({
        code: 0,
        data: body.map(() => ({ code: 0 })),
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc") {
      for (const item of body) {
        state.orderedDrugs.push({
          id: 20629993 + state.orderedDrugs.length,
          dichVuId: item.nbDichVu.dichVuId,
          soLuong: item.nbDichVu.soLuong,
        });
      }
      if (body?.length === 2 && body[1]?.nbDichVu?.dichVuId === PREOP_STIPROL_DRUG_ID) {
        return createJsonResponse(fCreateBatch);
      }
      return createJsonResponse({
        code: 0,
        data: body.map((_, idx) => ({ code: 0, id: 20629993 + idx })),
      });
    }
    if (method === "GET" && pathname.startsWith("/api/his/v1/nb-to-dieu-tri/tong-hop/")) {
      const sheetId = Number(pathname.split("/").pop());
      return createJsonResponse({
        code: 0,
        data: {
          id: sheetId,
          nbDotDieuTriId: Number(patientId),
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
    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/phieu-in/${patientId}`) {
      const sheetId = parsedUrl.searchParams.get("chiDinhTuDichVuId") || String(state.careSheetId);
      const isSigned = state.signedSheets.has(String(sheetId));
      const base = structuredClone(isSigned ? fPhieuAfter : fPhieuBefore);
      const p088 = (base.data || []).find((g) => g.ma === "P088");
      if (p088 && Array.isArray(p088.dsSoPhieu)) {
        const entry = p088.dsSoPhieu.find((p) => String(p.soPhieu) === "1281905");
        if (entry) {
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
        } else {
          cloned.data.dsToDieuTri[0].dsThuoc = state.orderedDrugs.map((d, idx) => ({
            id: d.id ?? 20629993 + idx,
            dichVuId: d.dichVuId,
            sttHienThi: idx + 1,
            thuocChiDinhNgoai: false,
          }));
        }
      }
      return createJsonResponse(cloned);
    }
    if (method === "PATCH" && pathname === "/api/his/v1/nb-to-dieu-tri") {
      // Simulate real HIS Spring JPA CRUD entity response omitting report arrays & display labels
      return createJsonResponse({
        code: 0,
        data: body.map((item) => ({
          id: item.id,
          nbDotDieuTriId: item.nbDotDieuTriId,
          cheDoChamSocId: item.cheDoChamSocId ?? 2,
          trangThai: 10,
          tenCheDoChamSoc: null,
          tenKhoaChiDinh: null,
          tenPhong: null,
          YKienTruongKhoa: null,
          yKienTruongKhoa: item.yKienTruongKhoa ?? null,
          moTaChanDoan: {},
          updatedAt: "2026-12-04T13:02:06+07:00",
        })),
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
      if (state.trinhKyFailuresLeft > 0) {
        state.trinhKyFailuresLeft -= 1;
        return createJsonResponse({ message: "Bad Gateway" }, 502);
      }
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
  initialUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594809`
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

function createPopupDomFixture(
  initialUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594809`
) {
  const { doc, win, createEl } = createDomEnv(initialUrl);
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
  activeUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594809`,
}) {
  const popupListeners = new Set();
  const contentListeners = new Set();
  const broadcasts = [];
  let tabReloadCalls = 0;

  const tabsApi = {
    async query() {
      return [{ id: 101, url: activeUrl }];
    },
    async sendMessage(_tabId, msg) {
      broadcasts.push(structuredClone(msg));
      for (const fn of [...contentListeners]) {
        fn(msg, { id: "ext-v57-e2e" }, () => {});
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
        fn(msg, { id: "ext-v57-e2e" }, () => {});
      }
    },
  };

  const handler = createMessageHandler({
    storage: sessionStorage,
    runtimeId: "ext-v57-e2e",
    fetchImpl,
    nowDate: FIXED_LOCAL_NOW,
    nowMs: FIXED_NOW_MS,
    tabs: tabsApi,
    runtime: backgroundRuntime,
  });

  const makeSurfaceRuntime = (listenerSet, senderUrl) => ({
    id: "ext-v57-e2e",
    onMessage: {
      addListener(fn) { listenerSet.add(fn); },
      removeListener(fn) { listenerSet.delete(fn); },
    },
    async sendMessage(msg) {
      return await new Promise((resolve) => {
        handler(msg, { id: "ext-v57-e2e", origin: activeOrigin, url: senderUrl }, resolve);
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

describe("v5.7 Phase 03: Anonymized Stiprol Fixtures, E2E Replay & Static Audit", () => {
  it("1. Full 4-step E2E replay (Care -> Enema -> Medicine [Agatop: 0 -> Stiprol 46119 fallback] -> Meal) across Popup, headless content & both HIS origins", async () => {
    // 1A. LAN origin: headless content + Popup <-> Popup cross-surface sync with Stiprol fallback in Popup
    {
      const replay = createStiprolReplayFetch({ patientId: "594809", careSheetId: 1286926, mealSheetId: 1286950 });
      const sessionTracked = createTrackedStorage();
      const localTracked = createTrackedStorage();
      await writeBearerToken(sessionTracked.storage, createFakeJwt(), HIS_API_ORIGIN);

      const bus = createCrossSurfaceBus({
        sessionStorage: sessionTracked.storage,
        fetchImpl: replay.fetchImpl,
        activeOrigin: HIS_WEB_ORIGIN,
        activeUrl: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594809`,
      });

      const contentDom = createDomEnv(`${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594809`);
      const destroyContent = initContentApp({
        doc: contentDom.doc,
        win: contentDom.win,
        runtime: bus.contentRuntime,
        storage: localTracked.storage,
        storageOnChanged: localTracked.storageOnChanged,
        nowDate: FIXED_LOCAL_NOW,
      });
      await flushMicrotasks();
      assert.equal(replay.requests.length, 0, "0 HIS API calls on content mount");
      assert.equal(contentDom.doc.getElementById("his-surgery-helper-root"), null);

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

      // Switch to Tab 2 -> Step 1: Chăm sóc cấp 2 from Popup
      popupDom.els["tab-consultation"].click();
      popupDom2.els["tab-consultation"].click();
      await flushMicrotasks();
      popupDom.els["preop-care-btn"].click();
      await flushMicrotasks();

      const carePost = replay.requests.find((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-to-dieu-tri");
      assert.ok(carePost);
      assert.equal(carePost.body.dienBienBenh, PREOP_CARE_PROGRESS_BY_CASE[TEMPLATE_CASES.LUNG]);
      assert.equal(popupDom2.els["preop-care-btn"].disabled, true);
      assert.equal(popupDom2.els["preop-enema-btn"].disabled, false);

      // Step 2: Thụt tháo from Popup 2
      popupDom2.els["preop-enema-btn"].click();
      await flushMicrotasks();

      assert.equal(popupDom.els["preop-enema-btn"].disabled, true);
      assert.equal(popupDom.els["preop-medicine-btn"].disabled, false);
      assert.equal(popupDom2.els["preop-enema-btn"].disabled, true);
      assert.equal(popupDom2.els["preop-medicine-btn"].disabled, false);

      // Step 3: Thuốc cbm cs from Popup (Agatop: 0 -> Stiprol 46119 fallback)
      const reqStartMed = replay.requests.length;
      popupDom.els["preop-medicine-btn"].click();
      await flushMicrotasks();

      const medReqs = replay.requests.slice(reqStartMed);
      const stipLookup = medReqs.find(
        (r) => r.method === "PUT" && r.pathname === "/api/his/v1/kho-ton-kho/tong-hop" && r.body?.timKiem === "stip"
      );
      assert.ok(stipLookup, "Expected lazy Stiprol lookup");
      assert.equal("boChiDinhId" in stipLookup.body, false);
      assert.equal("theoSoLuongTonKho" in stipLookup.body, false);

      assert.equal(
        medReqs.some((r) => r.pathname.includes("kiem-tra-tuoi-thuoc")),
        false,
        "Must NOT call kiem-tra-tuoi-thuoc"
      );
      assert.equal(
        medReqs.some((r) => r.pathname.includes("kiem-tra-trung-nhom-thuoc")),
        false,
        "Must NOT call kiem-tra-trung-nhom-thuoc"
      );

      const medPosts = medReqs.filter(
        (r) => r.method === "POST" && r.pathname.startsWith("/api/his/v1/nb-dv-thuoc")
      );
      assert.deepEqual(
        medPosts.map((r) => r.pathname),
        [
          "/api/his/v1/nb-dv-thuoc/tinh-tien",
          "/api/his/v1/nb-dv-thuoc/tuong-tac-thuoc",
          "/api/his/v1/nb-dv-thuoc",
        ]
      );
      for (const post of medPosts) {
        assert.deepEqual(
          post.body.map((entry) => entry.nbDichVu.dichVuId),
          [46074, PREOP_STIPROL_DRUG_ID]
        );
      }
      const stiprolCreateEntry = medPosts[2].body[1];
      assert.equal(stiprolCreateEntry.duongDungId, PREOP_STIPROL_ROUTE_ID);
      assert.equal(stiprolCreateEntry.nbDichVu.chiDinhDichVuKemTheo, true);
      assert.equal(stiprolCreateEntry.loaiDonThuoc, PREOP_DRUG_ORDER_TYPE);
      assert.equal(
        stiprolCreateEntry.cachDung,
        "Thụt hậu môn - trực tràng ngày 1 lần, mỗi lần 1 tuýp"
      );

      const agreePatch = medReqs.find(
        (r) => r.method === "PATCH" && r.pathname === "/api/his/v1/nb-to-dieu-tri/1286926"
      );
      assert.ok(agreePatch);
      assert.equal(agreePatch.body.yKienTruongKhoa, "Đồng ý");

      const trinhKy = medReqs.find(
        (r) => r.method === "POST" && r.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"
      );
      assert.ok(trinhKy);
      assert.equal(trinhKy.body.baoCaoId, TREATMENT_SHEET_REPORT_ID);
      assert.equal(trinhKy.body.soPhieu, "1286926");
      const signedSheet = trinhKy.body.duLieu?.dsToDieuTri?.[0];
      assert.ok(signedSheet, "Expected duLieu.dsToDieuTri[0] in P088 trinh-ky payload");
      assert.deepEqual(
        signedSheet.dsThuoc.map((d) => d.dichVuId),
        [46074, PREOP_STIPROL_DRUG_ID],
        "P088 trinh-ky duLieu must retain Seduxen + Stiprol even when PATCH returns bare entity"
      );
      assert.equal(signedSheet.YKienTruongKhoa, "Đồng ý");
      assert.equal(signedSheet.yKienTruongKhoa, "Đồng ý");
      assert.ok(signedSheet.tenCheDoChamSoc);
      const sttReq = medReqs.find(
        (r) => r.method === "PUT" && r.pathname === "/api/his/v1/nb-dich-vu/stt-hien-thi"
      );
      assert.ok(sttReq, "Expected PUT /nb-dich-vu/stt-hien-thi after P088 trinh-ky");
      assert.deepEqual(
        sttReq.body.map((d) => d.id),
        [20629993, 20629994]
      );
      assert.equal(
        medReqs.some((r) => r.body?.baoCaoId === 124 || r.body?.maPhieu === "P058"),
        false,
        "Must sign P088 only, never P058"
      );

      // Verify yellow status-warning in Popup + PREOP_PIPELINE_UPDATED sync to Widget
      const pStatusBox = popupDom.els["preop-status"].querySelector(".status-box");
      assert.ok(pStatusBox);
      assert.ok(pStatusBox.className.includes("status-warning"));
      assert.match(pStatusBox.textContent, /Đã kê thuốc thay thế \(Agatop hết kho → Stiprol\) & ký P088:/);
      assert.match(pStatusBox.textContent, /Agatop - 133ml hết tồn kho — đã thay thế bằng Stiprol - 6\.75g\/9g/);
      assert.match(popupDom.els["preop-stage-badge"].textContent, /Đã xong 3 bước CBM/);
      assert.equal(popupDom2.els["preop-medicine-btn"].disabled, true);
      assert.match(popupDom2.els["preop-stage-badge"].textContent, /Đã xong 3 bước CBM/);

      assert.ok(bus.broadcasts.some((b) => b.type === MESSAGE_TYPES.PREOP_PIPELINE_UPDATED));
      for (const b of bus.broadcasts) {
        assert.equal(JSON.stringify(b).includes("Bearer"), false);
      }

      // Step 4: Suất ăn
      const tomorrowKey = buildPreopDateOptions(FIXED_LOCAL_NOW)[1].dateKey;
      assert.equal(tomorrowKey, EXPECTED_TOMORROW_KEY);
      popupDom.els["preop-meal-btn"].click();
      await flushMicrotasks();

      const mealOrderPost = replay.requests.find(
        (r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-dv-suat-an"
      );
      assert.ok(mealOrderPost);
      assert.equal(mealOrderPost.body[0].nbDichVu.thoiGianThucHien, `${EXPECTED_TOMORROW_KEY}T06:00:00+07:00`);
      assert.equal(popupDom.els["preop-meal-btn"].disabled, true);

      assert.equal(contentDom.win.getReloadCount(), 0);
      assert.equal(popupDom.win.getReloadCount(), 0);
      assert.equal(bus.getTabReloadCalls(), 0);

      popupDom.win.dispatchEvent({ type: "pagehide" });
      popupDom2.win.dispatchEvent({ type: "pagehide" });
      destroyContent();
    }

    // 1B. https://his.vduh.org origin: Popup runs Care -> Enema -> Medicine and renders yellow status-warning
    {
      const vduhReplay = createStiprolReplayFetch({ patientId: "594809", careSheetId: 1286926 });
      const sessionTracked = createTrackedStorage();
      const localTracked = createTrackedStorage();
      await writeBearerToken(sessionTracked.storage, createFakeJwt(), HIS_VDUH_API_ORIGIN);

      const bus = createCrossSurfaceBus({
        sessionStorage: sessionTracked.storage,
        fetchImpl: vduhReplay.fetchImpl,
        activeOrigin: HIS_VDUH_ORIGIN,
        activeUrl: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594809`,
      });

      const contentDom = createDomEnv(
        `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594809`
      );
      const destroyContent = initContentApp({
        doc: contentDom.doc,
        win: contentDom.win,
        runtime: bus.contentRuntime,
        storage: localTracked.storage,
        storageOnChanged: localTracked.storageOnChanged,
        nowDate: FIXED_LOCAL_NOW,
      });
      await flushMicrotasks();
      assert.equal(contentDom.doc.getElementById("his-surgery-helper-root"), null);

      const vduhPopup = createPopupDomFixture();
      await initPopupApp({
        doc: vduhPopup.doc,
        win: vduhPopup.win,
        runtime: bus.popupRuntime,
        storage: localTracked.storage,
        storageOnChanged: localTracked.storageOnChanged,
        tabs: bus.tabsApi,
        nowDate: FIXED_LOCAL_NOW,
      });
      vduhPopup.els["tab-consultation"].click();
      await flushMicrotasks();

      vduhPopup.els["preop-care-btn"].click();
      await flushMicrotasks();
      vduhPopup.els["preop-enema-btn"].click();
      await flushMicrotasks();
      vduhPopup.els["preop-medicine-btn"].click();
      await flushMicrotasks();

      const pStatusSlot = vduhPopup.els["preop-status"];
      assert.equal(pStatusSlot.hidden, false);
      const pStatusBox = pStatusSlot.querySelector(".status-box");
      assert.ok(pStatusBox);
      assert.ok(pStatusBox.className.includes("status-warning"));
      assert.match(pStatusBox.textContent, /Đã kê thuốc thay thế \(Agatop hết kho → Stiprol\) & ký P088:/);
      assert.match(pStatusBox.textContent, /Agatop - 133ml hết tồn kho — đã thay thế bằng Stiprol - 6\.75g\/9g/);
      assert.equal(vduhReplay.requests.every((r) => r.origin === HIS_VDUH_API_ORIGIN), true);
      assert.equal(vduhPopup.win.getReloadCount(), 0);
      assert.equal(contentDom.win.getReloadCount(), 0);
      assert.equal(bus.getTabReloadCalls(), 0);

      vduhPopup.win.dispatchEvent({ type: "pagehide" });
      destroyContent();
    }
  });

  it("2. Anti-duplication E2E guard: Agatop in stock (no Stiprol) and retry after trinh-ky 502 when Stiprol is already ordered on sheet", async () => {
    // 2A. Agatop stocked (10) -> [46161, 46074] only, 0 Stiprol lookup, green status-ok
    {
      const replay = createStiprolReplayFetch({
        patientId: "594809",
        careSheetId: 1286926,
        agatopStockOverride: 10,
      });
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
      popupDom.els["tab-consultation"].click();
      await flushMicrotasks();

      popupDom.els["preop-care-btn"].click();
      await flushMicrotasks();
      popupDom.els["preop-enema-btn"].click();
      await flushMicrotasks();

      const medStartIdx = replay.requests.length;
      popupDom.els["preop-medicine-btn"].click();
      await flushMicrotasks();

      const medReqs = replay.requests.slice(medStartIdx);
      assert.equal(
        medReqs.some(
          (r) => r.method === "PUT" && r.pathname === "/api/his/v1/kho-ton-kho/tong-hop" && r.body?.timKiem === "stip"
        ),
        false
      );
      const createReq = medReqs.find((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-dv-thuoc");
      assert.deepEqual(
        createReq.body.map((e) => e.nbDichVu.dichVuId),
        [PREOP_AGATOP_DRUG_ID, 46074]
      );
      assert.match(popupDom.els["preop-status"].querySelector(".status-box").className, /status-success/);
      popupDom.win.dispatchEvent({ type: "pagehide" });
    }

    // 2B. Interruption recovery: first Thuốc cbm cs creates [46074, 46119] then fails 502 on trinh-ky; retry does NOT duplicate Stiprol
    {
      const replay = createStiprolReplayFetch({
        patientId: "594809",
        careSheetId: 1286926,
        failTrinhKyOnce: true,
      });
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
      popupDom.els["tab-consultation"].click();
      await flushMicrotasks();

      popupDom.els["preop-care-btn"].click();
      await flushMicrotasks();
      popupDom.els["preop-enema-btn"].click();
      await flushMicrotasks();

      // First Thuốc cbm cs attempt -> orders [46074, 46119], fails 502 at trinh-ky, stays ENEMA_ORDERED
      popupDom.els["preop-medicine-btn"].click();
      await flushMicrotasks();
      assert.match(popupDom.els["preop-status"].querySelector(".status-box").className, /status-error/);
      assert.equal(popupDom.els["preop-medicine-btn"].disabled, false);

      // Retry Thuốc cbm cs -> Stiprol already on sheet, 0 Stiprol lookup, 0 POST nb-dv-thuoc, signs P088
      const retryStartIdx = replay.requests.length;
      popupDom.els["preop-medicine-btn"].click();
      await flushMicrotasks();

      const retryReqs = replay.requests.slice(retryStartIdx);
      assert.equal(
        retryReqs.some(
          (r) => r.method === "PUT" && r.pathname === "/api/his/v1/kho-ton-kho/tong-hop" && r.body?.timKiem === "stip"
        ),
        false
      );
      assert.equal(
        retryReqs.some((r) => r.method === "POST" && r.pathname.startsWith("/api/his/v1/nb-dv-thuoc")),
        false
      );
      assert.equal(
        retryReqs.some(
          (r) =>
            r.method === "POST" &&
            r.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky" &&
            (r.body?.baoCaoId === 369 || r.body?.maPhieu === TREATMENT_SHEET_FORM_CODE)
        ),
        true
      );
      assert.equal(popupDom.els["preop-medicine-btn"].disabled, true);
      assert.match(popupDom.els["preop-stage-badge"].textContent, /Đã xong 3 bước CBM/);
      popupDom.win.dispatchEvent({ type: "pagehide" });
    }
  });

  it("3. Static security, purity, [hidden] CSS, manifest, raw-JWT, and stiprol-flow PII hygiene audit", () => {
    const checklistPath = resolve(REPO_ROOT, "docs/CHECKLIST-v57-cbm-cs-stiprol-fallback.md");
    assert.equal(existsSync(checklistPath), true, "v5.7 QA checklist must exist");
    const checklist = readFileSync(checklistPath, "utf8");
    assert.equal(checklist.includes("10.212.1.100:2320"), true);
    assert.equal(checklist.includes("his.vduh.org"), true);

    // Verify all 6 stiprol-594809 fixtures exist, parse cleanly with code === 0, and contain no trace or raw JWT
    const actualFixtures = readdirSync(STIPROL_FIXTURE_DIR).sort();
    assert.deepEqual(actualFixtures, [...EXPECTED_STIPROL_FIXTURE_FILES].sort());
    const rawJwtHeaderPrefix = "eyJ" + "hbGci";
    for (const file of EXPECTED_STIPROL_FIXTURE_FILES) {
      const rawText = readFileSync(resolve(STIPROL_FIXTURE_DIR, file), "utf8");
      const parsed = JSON.parse(rawText);
      assert.equal(parsed.code, 0, `${file} must have code === 0`);
      assert.equal(rawText.includes('"trace"'), false, `Server trace leaked in ${file}`);
      assert.equal(rawText.includes(rawJwtHeaderPrefix), false, `JWT leaked in ${file}`);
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

    // Manifest permissions & host_permissions unchanged
    const manifest = JSON.parse(readFileSync(resolve(EXTENSION_ROOT, "manifest.json"), "utf8"));
    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, ["activeTab", "storage", "webRequest", "clipboardWrite"]);
    assert.deepEqual(manifest.host_permissions, [
      `${HIS_WEB_ORIGIN}/*`,
      `${HIS_API_ORIGIN}/*`,
      `${HIS_VDUH_ORIGIN}/*`,
      `${HIS_VDUH_API_ORIGIN}/*`,
    ]);

    // Zero raw JWT headers across entire extension/
    const rawJwtPrefix = "eyJ" + "hbGciOi";
    for (const fullPath of walkFiles(EXTENSION_ROOT)) {
      const content = readFileSync(fullPath, "utf8");
      assert.equal(content.includes(rawJwtPrefix), false, `Raw JWT found in ${fullPath}`);
    }

    // Zero stiprol-flow PII needles in src/, stiprol-594809/, or v57-*.test.mjs
    const stiprolPiiNeedles = [
      "B\u00f9i H\u1ea3i Nam",
      "PHAN HUY H\u1ed8I",
      "VD01" + "263",
      "drnambh@" + "vduh.org",
      "VD2611" + "020404",
      "2612" + "011388",
      "2685" + "809",
      "GD401012" + "4055163",
      "0009165/" + "BYT-CCHN",
      "01111" + "21082",
      "033085" + "005472",
      "Th\u00f4n Hi\u1ec7p Thu\u1eadn 3",
      "VD-HIS-" + "APP",
      "screenshot" + "2026",
    ];
    const v57Tests = walkFiles(resolve(EXTENSION_ROOT, "test")).filter((p) =>
      p.includes("v57-")
    );
    const auditTargets = [...srcFiles, ...walkFiles(STIPROL_FIXTURE_DIR), ...v57Tests];
    for (const fullPath of auditTargets) {
      const content = readFileSync(fullPath, "utf8");
      for (const needle of stiprolPiiNeedles) {
        assert.equal(content.includes(needle), false, `PII string leaked in ${fullPath}`);
      }
    }
  });
});
