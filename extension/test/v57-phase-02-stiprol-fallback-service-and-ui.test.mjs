import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PREOP_AGATOP_DRUG_CODE,
  PREOP_AGATOP_DRUG_ID,
  PREOP_DRUG_ORDER_TYPE,
  PREOP_STAGES,
  PREOP_STIPROL_DRUG_CODE,
  PREOP_STIPROL_DRUG_ID,
  PREOP_STIPROL_ROUTE_ID,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import { writeBearerToken } from "../src/background/his-api-service.js";
import {
  getPreopPipelineState,
  runPreopMedicine,
  writePreopSessionState,
} from "../src/background/preop-service.js";
import { initContentApp } from "../src/content/content-main.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");

const flushMicrotasks = async (cycles = 12) => {
  for (let i = 0; i < cycles; i += 1) {
    await Promise.resolve();
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 0));
};

function createFakeJwt(payloadOverrides = {}) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: "BS_KIEM_THU",
      userId: 5281,
      nhanVienId: 4586,
      userName: "BS_KIEM_THU",
      fullName: "BS Test Stiprol",
      exp: Math.floor(Date.now() / 1000) + 3600,
      ...payloadOverrides,
    })
  ).toString("base64url");
  return `${header}.${payload}.sig`;
}

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  const listeners = new Set();

  return {
    _map: map,
    storageOnChanged: {
      addListener(fn) {
        listeners.add(fn);
      },
      removeListener(fn) {
        listeners.delete(fn);
      },
      dispatch(changes, areaName = "local") {
        for (const fn of listeners) {
          fn(changes, areaName);
        }
      },
    },
    async get(keys) {
      if (keys == null) {
        return Object.fromEntries(map.entries());
      }
      const list = Array.isArray(keys)
        ? keys
        : typeof keys === "string"
          ? [keys]
          : Object.keys(keys);
      const out = {};
      for (const k of list) {
        if (map.has(k)) {
          out[k] = map.get(k);
        }
      }
      return out;
    },
    async set(obj) {
      const changes = {};
      for (const [k, v] of Object.entries(obj ?? {})) {
        changes[k] = { oldValue: map.get(k), newValue: structuredClone(v) };
        map.set(k, structuredClone(v));
      }
      for (const fn of listeners) {
        fn(changes, "local");
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        map.delete(k);
      }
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

function createStiprolHisEnvironment({
  patientId = "594809",
  toDieuTriId = 1286926,
  agatopStock = 0,
  seduxenStock = 4173,
  stiprolStock = 2163,
  stiprolMode = "available", // "available" | "out_of_stock" | "missing"
  includeStiprolRouteOnKho = true,
  dmDvKhoRoutes = [29],
  initialOrderedDrugs = [],
  failOn = null,
} = {}) {
  const calls = [];
  const state = {
    orderedDrugs: structuredClone(initialOrderedDrugs),
    deptHeadAgreed: false,
    signedSheets: new Set(),
  };

  const stockAgatop = {
    dichVuId: PREOP_AGATOP_DRUG_ID,
    ma: PREOP_AGATOP_DRUG_CODE,
    ten: "Agatop - 133ml",
    loaiDichVu: 90,
    loaiDonThuoc: 10,
    soLan1Ngay: 1,
    soLuong1Lan: 1,
    soLuongChiDinh: 1,
    soNgay: 1,
    cachDung: "Ngày 1 lần",
    soLuongKhaDung: agatopStock,
  };
  const stockSeduxen = {
    dichVuId: 46074,
    ma: "26.11021.1",
    ten: "Seduxen - 5mg",
    loaiDichVu: 90,
    loaiDonThuoc: 30,
    soLan1Ngay: 1,
    soLuong1Lan: 2,
    soLuongChiDinh: 2,
    soNgay: 1,
    cachDung: "Ngày 1 lần",
    soLuongKhaDung: seduxenStock,
  };

  const fetchImpl = async (url, options = {}) => {
    const method = (options.method || "GET").toUpperCase();
    const parsedUrl = new URL(url);
    const pathname = parsedUrl.pathname;
    const headers = options.headers ?? {};
    const body = options.body ? JSON.parse(options.body) : null;
    const callIndex = calls.length;
    calls.push({ method, url, pathname, searchParams: parsedUrl.searchParams, headers, body });

    if (typeof failOn === "function") {
      const injected = await failOn({ method, pathname, parsedUrl, body, callIndex, state });
      if (injected) {
        return injected;
      }
    }

    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/noi-tru/${patientId}`) {
      return createJsonResponse({
        code: 0,
        data: {
          id: Number(patientId),
          khoaNbId: 180,
          maKhoaNb: "B015",
          phongId: 2416,
          doiTuong: 2,
          doiTuongKcb: 3,
          loaiDoiTuongId: 104,
          capCuu: false,
        },
      });
    }
    if (method === "GET" && pathname === "/api/his/v1/kho-thiet-lap-chon-kho/theo-tai-khoan") {
      return createJsonResponse({
        code: 0,
        data: [{ id: 402, ma: "KL", ten: "Kho lẻ thuốc nội trú" }],
      });
    }
    if (method === "PUT" && pathname === "/api/his/v1/kho-ton-kho/tong-hop") {
      if (body?.boChiDinhId === 21605) {
        return createJsonResponse({
          code: 0,
          data: [stockAgatop, stockSeduxen],
        });
      }
      if (body?.timKiem === "stip") {
        if (stiprolMode === "missing") {
          return createJsonResponse({ code: 0, data: [] });
        }
        const qty = stiprolMode === "out_of_stock" ? 0 : stiprolStock;
        const stiprolRow = {
          dichVuId: PREOP_STIPROL_DRUG_ID,
          ma: PREOP_STIPROL_DRUG_CODE,
          ten: "Stiprol - 6.75g/9g",
          loaiDichVu: 90,
          loaiDonThuoc: 10,
          khoId: 402,
          soLuongKhaDung: qty,
          ...(includeStiprolRouteOnKho ? { dsDuongDungId: [29] } : {}),
        };
        return createJsonResponse({
          code: 0,
          data: [
            {
              dichVuId: 99999,
              ma: "99.99999.9",
              ten: "Unrelated Decoy",
              dsDuongDungId: [12],
              soLuongKhaDung: 100,
            },
            stiprolRow,
          ],
        });
      }
    }
    if (method === "GET" && pathname === `/api/his/v1/dm-dv-kho/${PREOP_STIPROL_DRUG_ID}`) {
      return createJsonResponse({
        code: 0,
        data: {
          id: PREOP_STIPROL_DRUG_ID,
          dsDuongDungId: dmDvKhoRoutes,
        },
      });
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-dv-thuoc/tong-hop") {
      return createJsonResponse({
        code: 0,
        data: state.orderedDrugs,
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc/tinh-tien") {
      return createJsonResponse({
        code: 0,
        data: body.map(() => ({ code: 0 })),
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc/tuong-tac-thuoc") {
      return createJsonResponse({
        code: 0,
        data: body.map(() => ({ code: 0 })),
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc") {
      for (const entry of body) {
        state.orderedDrugs.push({
          id: 20629990 + state.orderedDrugs.length,
          dichVuId: entry.nbDichVu.dichVuId,
        });
      }
      return createJsonResponse({
        code: 0,
        data: body.map((_, idx) => ({ code: 0, id: 20629990 + idx })),
      });
    }
    if (method === "GET" && pathname === `/api/his/v1/nb-to-dieu-tri/tong-hop/${toDieuTriId}`) {
      return createJsonResponse({
        code: 0,
        data: {
          id: toDieuTriId,
          nbDotDieuTriId: Number(patientId),
          yKienTruongKhoa: state.deptHeadAgreed ? "Đồng ý" : null,
          YKienTruongKhoa: state.deptHeadAgreed ? "Đồng ý" : null,
          dsCdChinh: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ" }],
          dsCdKemTheo: [],
        },
      });
    }
    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/phieu-in/${patientId}`) {
      const isSigned = state.signedSheets.has(String(toDieuTriId));
      return createJsonResponse({
        code: 0,
        data: [
          {
            ma: "P088",
            maBaoCao: "EMR_BA077",
            baoCaoId: 369,
            dsSoPhieu: [
              {
                soPhieu: String(toDieuTriId),
                trangThai: isSigned ? 10 : 0,
                lichSuKyId: isSigned ? 3399001 : null,
                dsChuKy: isSigned ? [{ id: 3399001, tenNguoiKy: "BS Test Stiprol" }] : [],
              },
            ],
          },
        ],
      });
    }
    if (method === "PATCH" && pathname === `/api/his/v1/nb-to-dieu-tri/${toDieuTriId}`) {
      state.deptHeadAgreed = true;
      return createJsonResponse({
        code: 0,
        data: { id: toDieuTriId, yKienTruongKhoa: "Đồng ý" },
      });
    }
    if (method === "GET" && pathname === `/api/his/v1/nb-to-dieu-tri/to-dieu-tri/${toDieuTriId}`) {
      return createJsonResponse({
        code: 0,
        data: {
          dsToDieuTri: [
            {
              id: toDieuTriId,
              yKienTruongKhoa: "Đồng ý",
              dsCdChinh: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ" }],
              dsCdChinhId: [8606],
              dsCdKemTheo: [],
              dsCdKemTheoId: [],
              dsThuoc: state.orderedDrugs.map((d, i) => ({
                id: d.id ?? 20629990 + i,
                sttHienThi: i + 1,
                thuocChiDinhNgoai: false,
              })),
            },
          ],
          duLieu1: { thanhTien: null },
        },
      });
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

    throw new Error(`Unexpected HTTP call: ${method} ${url}`);
  };

  return { calls, state, fetchImpl };
}

async function seedEnemaOrderedStage(storage, patientId, toDieuTriId = 1286926) {
  await writePreopSessionState(
    {
      apiOrigin: HIS_API_ORIGIN,
      patientId,
      signerNhanVienId: 4586,
      state: {
        stage: PREOP_STAGES.ENEMA_ORDERED,
        toDieuTriId,
        thoiGianYLenh: "2026-12-04 13:00:00",
        templateCase: TEMPLATE_CASES.LUNG,
      },
    },
    storage
  );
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
      get id() {
        return id;
      },
      set id(v) {
        id = String(v ?? "");
        attributes.set("id", id);
      },
      get className() {
        return className;
      },
      set className(v) {
        className = String(v ?? "");
        attributes.set("class", className);
      },
      get htmlFor() {
        return htmlFor;
      },
      set htmlFor(v) {
        htmlFor = String(v ?? "");
        attributes.set("for", htmlFor);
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
          for (const child of children) {
            if (child.tagName === "OPTION") {
              child.selected = child.value === value;
            }
          }
        }
      },
      get parentNode() {
        return parentNode;
      },
      set parentNode(v) {
        parentNode = v;
      },
      get children() {
        return children;
      },
      get childNodes() {
        return children;
      },
      get firstChild() {
        return children[0] ?? null;
      },
      get options() {
        return children.filter((c) => c.tagName === "OPTION");
      },
      get textContent() {
        if (children.length === 0) return text;
        return text + children.map((c) => c.textContent).join("");
      },
      set textContent(v) {
        text = String(v ?? "");
        children.length = 0;
      },
      get shadowRoot() {
        return shadowRoot;
      },
      appendChild(child) {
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
        for (const fn of listeners.get(evt.type) ?? []) {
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
    createDocumentFragment: () => createEl("FRAGMENT"),
    getElementById(id) {
      return body.querySelector(`#${id}`);
    },
    querySelector(selector) {
      return body.querySelector(selector);
    },
    querySelectorAll(selector) {
      return body.querySelectorAll(selector);
    },
  };

  let reloadCount = 0;
  const winListeners = new Map();
  const win = {
    location: {
      href: initialUrl,
      reload() {
        reloadCount += 1;
      },
      assign() {},
    },
    history: {
      pushState: (_s, _t, nextUrl) => {
        if (nextUrl) win.location.href = String(nextUrl);
      },
      replaceState: (_s, _t, nextUrl) => {
        if (nextUrl) win.location.href = String(nextUrl);
      },
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const fn of winListeners.get(event.type) ?? []) {
        fn(event);
      }
    },
    open: () => null,
    getReloadCount: () => reloadCount,
  };

  return { doc, win, createEl };
}

function createPopupDomFixture() {
  const { doc, win, createEl } = createDomEnv();
  const byId = new Map();

  function addEl(tag, id, className = "", text = "", { hidden = false, disabled = false, attrs = {} } = {}) {
    const el = createEl(tag);
    if (id) {
      el.id = id;
      byId.set(id, el);
    }
    if (className) el.className = className;
    if (text) el.textContent = text;
    el.hidden = hidden;
    el.disabled = disabled;
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    return el;
  }

  const mainView = addEl("div", "main-view", "view-panel");
  const authErrorBanner = addEl("div", "auth-error-banner", "auth-error-banner", "", {
    hidden: true,
    attrs: { role: "alert" },
  });
  authErrorBanner.appendChild(addEl("span", "auth-error-text", "auth-error-text"));

  const tabList = addEl("div", "", "tab-list", "", { attrs: { role: "tablist" } });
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
  const panelConsultation = addEl("section", "panel-consultation", "tab-panel", "", {
    hidden: true,
    attrs: { role: "tabpanel", "aria-labelledby": "tab-consultation" },
  });

  const preopSection = addEl("section", "preop-prep-section", "consultation-section preop-prep-section");
  preopSection.appendChild(addEl("span", "preop-stage-badge", "badge badge-muted preop-stage-badge", "Chưa chọn BN"));
  preopSection.appendChild(addEl("select", "preop-care-date-select", "select-input preop-date-select"));
  preopSection.appendChild(
    addEl("button", "preop-case-lung-btn", "toggle-btn toggle-btn-active preop-case-lung-btn", "Mổ lưng", {
      attrs: { "aria-pressed": "true" },
    })
  );
  preopSection.appendChild(
    addEl("button", "preop-case-co-btn", "toggle-btn preop-case-co-btn", "Mổ cổ", {
      attrs: { "aria-pressed": "false" },
    })
  );
  preopSection.appendChild(addEl("button", "preop-care-btn", "btn btn-primary", "Chăm sóc cấp 2", { disabled: true }));
  preopSection.appendChild(addEl("button", "preop-enema-btn", "btn btn-secondary", "Thụt tháo", { disabled: true }));
  preopSection.appendChild(addEl("button", "preop-medicine-btn", "btn btn-secondary", "Thuốc cbm cs", { disabled: true }));
  preopSection.appendChild(addEl("select", "preop-meal-date-select", "select-input preop-date-select"));
  preopSection.appendChild(addEl("button", "preop-meal-btn", "btn btn-secondary", "Suất ăn", { disabled: true }));
  preopSection.appendChild(
    addEl("div", "preop-status", "status-slot preop-status-slot", "", {
      hidden: true,
      attrs: { role: "status", "aria-live": "polite" },
    })
  );

  panelConsultation.appendChild(preopSection);
  mainView.appendChild(authErrorBanner);
  mainView.appendChild(tabList);
  mainView.appendChild(panelDischarge);
  mainView.appendChild(panelConsultation);
  doc.body.appendChild(mainView);

  return { doc, win, els: Object.fromEntries(byId.entries()) };
}

function createRuntimeHub() {
  const listeners = new Set();
  const sentMessages = [];
  let handler = null;

  const runtime = {
    id: "test-extension-id",
    onMessage: {
      addListener(fn) {
        listeners.add(fn);
      },
      removeListener(fn) {
        listeners.delete(fn);
      },
      hasListener(fn) {
        return listeners.has(fn);
      },
    },
    async sendMessage(msg) {
      sentMessages.push(msg);
      if (handler) {
        return handler(msg);
      }
      return { ok: true };
    },
  };

  return {
    runtime,
    listeners,
    sentMessages,
    setHandler(fn) {
      handler = fn;
    },
  };
}

describe("v5.7 Phase 02: Background Stiprol Fallback Lookup, Batched Prescribing & UI Wiring", () => {
  it("1. Happy-path Stiprol fallback (Agatop: 0, Seduxen: 4173, Stiprol: 2163 with dsDuongDungId:[29]): lazy lookup, batched [46074, 46119], 0 forbidden checks, P088 signed & yellow warning", async () => {
    const storage = createMemoryStorage();
    await writeBearerToken(storage, createFakeJwt(), HIS_API_ORIGIN);
    await seedEnemaOrderedStage(storage, "594809", 1286926);

    const env = createStiprolHisEnvironment({
      patientId: "594809",
      toDieuTriId: 1286926,
      agatopStock: 0,
      seduxenStock: 4173,
      stiprolStock: 2163,
      includeStiprolRouteOnKho: true,
    });

    const res = await runPreopMedicine(
      { nbDotDieuTriId: "594809" },
      { storage, fetchImpl: env.fetchImpl, nowDate: new Date(2026, 11, 4, 13, 1, 50) }
    );

    assert.equal(res.ok, true);
    assert.equal(res.pipelineState.stage, PREOP_STAGES.COMPLETED);
    assert.equal(res.message, "Đã kê thuốc thay thế (Agatop hết kho → Stiprol) & ký P088:");
    assert.deepEqual(res.warnings, [
      "Agatop - 133ml hết tồn kho — đã thay thế bằng Stiprol - 6.75g/9g",
    ]);
    assert.equal(res.substitutedItems.length, 1);
    assert.equal(res.substitutedItems[0].original.dichVuId, PREOP_AGATOP_DRUG_ID);
    assert.equal(res.substitutedItems[0].replacement.dichVuId, PREOP_STIPROL_DRUG_ID);
    assert.deepEqual(
      res.orderedItems.map((i) => i.dichVuId),
      [46074, PREOP_STIPROL_DRUG_ID]
    );
    assert.equal(res.signResult.verified, true);

    // Verify lazy Stiprol kho-ton-kho request omits boChiDinhId & theoSoLuongTonKho
    const stipLookup = env.calls.find(
      (c) =>
        c.method === "PUT" &&
        c.pathname === "/api/his/v1/kho-ton-kho/tong-hop" &&
        c.body?.timKiem === "stip"
    );
    assert.ok(stipLookup);
    assert.equal("boChiDinhId" in stipLookup.body, false);
    assert.equal("theoSoLuongTonKho" in stipLookup.body, false);
    assert.deepEqual(stipLookup.body, {
      dsCoSoKcbId: [1],
      timKiem: "stip",
      khoId: 402,
      nbDotDieuTriId: 594809,
      doiTuongKcb: 3,
      donViTinhId: null,
      active: true,
      khoaChiDinhId: 180,
      phongChiDinhId: 2416,
      dsLoaiDichVu: [90, 95],
    });
    assert.equal(
      stipLookup.headers.uri,
      `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/to-dieu-tri/1286926?tab=2`
    );

    // dm-dv-kho/46119 skipped because dsDuongDungId:[29] already present
    assert.equal(
      env.calls.some((c) => c.pathname.includes("/dm-dv-kho/")),
      false
    );

    // Forbidden age & duplicate-group check APIs never called
    assert.equal(
      env.calls.some((c) => c.pathname.includes("kiem-tra-tuoi-thuoc")),
      false
    );
    assert.equal(
      env.calls.some((c) => c.pathname.includes("kiem-tra-trung-nhom-thuoc")),
      false
    );

    // Verify single batched [46074, 46119] across tinh-tien -> tuong-tac-thuoc -> nb-dv-thuoc
    const medPosts = env.calls.filter(
      (c) => c.method === "POST" && c.pathname.startsWith("/api/his/v1/nb-dv-thuoc")
    );
    assert.deepEqual(
      medPosts.map((c) => c.pathname),
      [
        "/api/his/v1/nb-dv-thuoc/tinh-tien",
        "/api/his/v1/nb-dv-thuoc/tuong-tac-thuoc",
        "/api/his/v1/nb-dv-thuoc",
      ]
    );
    for (const postCall of medPosts) {
      assert.equal(postCall.body.length, 2);
    }

    const createCall = medPosts[2];
    const [seduxenEntry, stiprolEntry] = createCall.body;
    assert.equal(seduxenEntry.nbDichVu.dichVuId, 46074);
    assert.equal("duongDungId" in seduxenEntry, false);
    assert.equal(seduxenEntry.nbDichVu.chiDinhDichVuKemTheo, null);
    assert.equal(seduxenEntry.loaiDonThuoc, PREOP_DRUG_ORDER_TYPE);

    assert.equal(stiprolEntry.nbDichVu.dichVuId, PREOP_STIPROL_DRUG_ID);
    assert.equal(stiprolEntry.duongDungId, PREOP_STIPROL_ROUTE_ID);
    assert.equal(stiprolEntry.nbDichVu.chiDinhDichVuKemTheo, true);
    assert.equal(stiprolEntry.nbDichVu.soLuong, 1);
    assert.equal(stiprolEntry.soLuong1Lan, 1);
    assert.equal(stiprolEntry.soLan1Ngay, 1);
    assert.equal(stiprolEntry.soNgay, 1);
    assert.equal(
      stiprolEntry.cachDung,
      "Thụt hậu môn - trực tràng ngày 1 lần, mỗi lần 1 tuýp"
    );
    assert.equal(stiprolEntry.loaiDonThuoc, PREOP_DRUG_ORDER_TYPE);

    // Verify "Đồng ý" + P088 signing (never P058)
    assert.equal(
      env.calls.some(
        (c) => c.method === "PATCH" && c.pathname === "/api/his/v1/nb-to-dieu-tri/1286926"
      ),
      true
    );
    const trinhKy = env.calls.find(
      (c) => c.method === "POST" && c.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"
    );
    assert.equal(trinhKy.body.baoCaoId, 369);
    assert.equal(trinhKy.body.soPhieu, "1286926");
    assert.equal(
      env.calls.some((c) => JSON.stringify(c.body || {}).includes("P058")),
      false
    );
  });

  it("2. Invokes GET /api/his/v1/dm-dv-kho/46119 when kho-ton-kho omits dsDuongDungId and fails closed on 401 while falling back to 29 on non-auth error", async () => {
    const storage = createMemoryStorage();
    await writeBearerToken(storage, createFakeJwt(), HIS_API_ORIGIN);

    // 2a. dsDuongDungId omitted -> resolves 35 dynamically from dm-dv-kho/46119
    await seedEnemaOrderedStage(storage, "594810", 1286927);
    const dynamicEnv = createStiprolHisEnvironment({
      patientId: "594810",
      toDieuTriId: 1286927,
      includeStiprolRouteOnKho: false,
      dmDvKhoRoutes: [35],
    });
    const dynamicRes = await runPreopMedicine(
      { nbDotDieuTriId: "594810" },
      { storage, fetchImpl: dynamicEnv.fetchImpl }
    );
    assert.equal(dynamicRes.ok, true);
    const dmCall = dynamicEnv.calls.find(
      (c) => c.method === "GET" && c.pathname === `/api/his/v1/dm-dv-kho/${PREOP_STIPROL_DRUG_ID}`
    );
    assert.ok(dmCall);
    const createCall = dynamicEnv.calls.find(
      (c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-dv-thuoc"
    );
    assert.equal(createCall.body[1].duongDungId, 35);

    // 2b. dm-dv-kho returns non-auth 500 -> best-effort falls back to default 29
    await seedEnemaOrderedStage(storage, "594811", 1286928);
    const fallback500Env = createStiprolHisEnvironment({
      patientId: "594811",
      toDieuTriId: 1286928,
      includeStiprolRouteOnKho: false,
      failOn: ({ method, pathname }) => {
        if (method === "GET" && pathname === `/api/his/v1/dm-dv-kho/${PREOP_STIPROL_DRUG_ID}`) {
          return createJsonResponse({ message: "Server busy" }, 500);
        }
        return null;
      },
    });
    const fallback500Res = await runPreopMedicine(
      { nbDotDieuTriId: "594811" },
      { storage, fetchImpl: fallback500Env.fetchImpl }
    );
    assert.equal(fallback500Res.ok, true);
    const createFallback = fallback500Env.calls.find(
      (c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-dv-thuoc"
    );
    assert.equal(createFallback.body[1].duongDungId, PREOP_STIPROL_ROUTE_ID);

    // 2c. dm-dv-kho returns 401 -> fails closed immediately (no nb-dv-thuoc, keeps ENEMA_ORDERED)
    await seedEnemaOrderedStage(storage, "594812", 1286929);
    const unauthEnv = createStiprolHisEnvironment({
      patientId: "594812",
      toDieuTriId: 1286929,
      includeStiprolRouteOnKho: false,
      failOn: ({ method, pathname }) => {
        if (method === "GET" && pathname === `/api/his/v1/dm-dv-kho/${PREOP_STIPROL_DRUG_ID}`) {
          return createJsonResponse({ message: "Unauthorized" }, 401);
        }
        return null;
      },
    });
    const unauthRes = await runPreopMedicine(
      { nbDotDieuTriId: "594812" },
      { storage, fetchImpl: unauthEnv.fetchImpl }
    );
    assert.equal(unauthRes.ok, false);
    assert.equal(unauthRes.code, "UNAUTHORIZED");
    assert.equal(unauthRes.pipelineState.stage, PREOP_STAGES.ENEMA_ORDERED);
    assert.equal(
      unauthEnv.calls.some((c) => c.pathname.startsWith("/api/his/v1/nb-dv-thuoc") && c.method === "POST"),
      false
    );
  });

  it("3. Skips Stiprol lookup when Agatop is in stock or already ordered, and supports idempotent retry when Stiprol is already on sheet", async () => {
    const storage = createMemoryStorage();
    await writeBearerToken(storage, createFakeJwt(), HIS_API_ORIGIN);

    // 3a. Agatop in stock -> zero Stiprol lookup
    await seedEnemaOrderedStage(storage, "594820", 1286930);
    const stockedEnv = createStiprolHisEnvironment({
      patientId: "594820",
      toDieuTriId: 1286930,
      agatopStock: 5,
    });
    const stockedRes = await runPreopMedicine(
      { nbDotDieuTriId: "594820" },
      { storage, fetchImpl: stockedEnv.fetchImpl }
    );
    assert.equal(stockedRes.ok, true);
    assert.deepEqual(stockedRes.warnings, []);
    assert.deepEqual(stockedRes.substitutedItems, []);
    assert.equal("message" in stockedRes, false);
    assert.equal(
      stockedEnv.calls.some(
        (c) => c.method === "PUT" && c.pathname === "/api/his/v1/kho-ton-kho/tong-hop" && c.body?.timKiem === "stip"
      ),
      false
    );

    // 3b. Stiprol already on sheet from prior run (e.g. trinh-ky failed with 502) -> idempotent retry
    await seedEnemaOrderedStage(storage, "594821", 1286931);
    let failTrinhKyOnce = true;
    const retryEnv = createStiprolHisEnvironment({
      patientId: "594821",
      toDieuTriId: 1286931,
      agatopStock: 0,
      stiprolStock: 2163,
      failOn: ({ method, pathname }) => {
        if (failTrinhKyOnce && method === "POST" && pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
          failTrinhKyOnce = false;
          return createJsonResponse({ message: "Bad Gateway" }, 502);
        }
        return null;
      },
    });

    const firstAttempt = await runPreopMedicine(
      { nbDotDieuTriId: "594821" },
      { storage, fetchImpl: retryEnv.fetchImpl }
    );
    assert.equal(firstAttempt.ok, false);
    assert.equal(firstAttempt.pipelineState.stage, PREOP_STAGES.ENEMA_ORDERED);

    const callsBeforeRetry = retryEnv.calls.length;
    const retryAttempt = await runPreopMedicine(
      { nbDotDieuTriId: "594821" },
      { storage, fetchImpl: retryEnv.fetchImpl }
    );
    assert.equal(retryAttempt.ok, true);
    assert.equal(retryAttempt.pipelineState.stage, PREOP_STAGES.COMPLETED);
    const retryCalls = retryEnv.calls.slice(callsBeforeRetry);
    assert.equal(
      retryCalls.some(
        (c) => c.method === "PUT" && c.pathname === "/api/his/v1/kho-ton-kho/tong-hop" && c.body?.timKiem === "stip"
      ),
      false
    );
    assert.equal(
      retryCalls.some((c) => c.method === "POST" && c.pathname.startsWith("/api/his/v1/nb-dv-thuoc")),
      false
    );
    assert.equal(
      retryCalls.some((c) => c.method === "POST" && c.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"),
      true
    );

    // 3c. Retry when ONLY Stiprol was ordered previously (Seduxen was OOS) does NOT trigger OUT_OF_STOCK_ALL
    await seedEnemaOrderedStage(storage, "594822", 1286932);
    const stiprolOnlyRetryEnv = createStiprolHisEnvironment({
      patientId: "594822",
      toDieuTriId: 1286932,
      agatopStock: 0,
      seduxenStock: 0,
      initialOrderedDrugs: [{ id: 20629994, dichVuId: PREOP_STIPROL_DRUG_ID }],
    });
    const stiprolOnlyRes = await runPreopMedicine(
      { nbDotDieuTriId: "594822" },
      { storage, fetchImpl: stiprolOnlyRetryEnv.fetchImpl }
    );
    assert.equal(stiprolOnlyRes.ok, true);
    assert.equal(stiprolOnlyRes.pipelineState.stage, PREOP_STAGES.COMPLETED);
    assert.equal(
      stiprolOnlyRetryEnv.calls.some(
        (c) => c.method === "PUT" && c.pathname === "/api/his/v1/kho-ton-kho/tong-hop" && c.body?.timKiem === "stip"
      ),
      false
    );
  });

  it("4. Handles dual-OOS, missing Stiprol, OUT_OF_STOCK_ALL, and fail-closed HTTP 500 during Stiprol lookup", async () => {
    const storage = createMemoryStorage();
    await writeBearerToken(storage, createFakeJwt(), HIS_API_ORIGIN);

    // 4a. Dual-OOS (Agatop=0, Stiprol=0, Seduxen=4173) -> Seduxen ordered + P088 signed + 2 warnings
    await seedEnemaOrderedStage(storage, "594830", 1286940);
    const dualOosEnv = createStiprolHisEnvironment({
      patientId: "594830",
      toDieuTriId: 1286940,
      agatopStock: 0,
      seduxenStock: 4173,
      stiprolMode: "out_of_stock",
    });
    const dualOosRes = await runPreopMedicine(
      { nbDotDieuTriId: "594830" },
      { storage, fetchImpl: dualOosEnv.fetchImpl }
    );
    assert.equal(dualOosRes.ok, true);
    assert.equal("message" in dualOosRes, false);
    assert.deepEqual(dualOosRes.warnings, [
      "Agatop - 133ml hết tồn kho",
      "Stiprol - 6.75g/9g hết tồn kho",
    ]);
    assert.deepEqual(
      dualOosRes.orderedItems.map((i) => i.dichVuId),
      [46074]
    );
    assert.equal(dualOosRes.pipelineState.stage, PREOP_STAGES.COMPLETED);

    // 4b. Missing Stiprol (Agatop=0, kho returns [], Seduxen=4173) -> Seduxen ordered + missing warning
    await seedEnemaOrderedStage(storage, "594831", 1286941);
    const missingEnv = createStiprolHisEnvironment({
      patientId: "594831",
      toDieuTriId: 1286941,
      agatopStock: 0,
      seduxenStock: 4173,
      stiprolMode: "missing",
    });
    const missingRes = await runPreopMedicine(
      { nbDotDieuTriId: "594831" },
      { storage, fetchImpl: missingEnv.fetchImpl }
    );
    assert.equal(missingRes.ok, true);
    assert.deepEqual(missingRes.warnings, [
      "Agatop - 133ml hết tồn kho",
      "Không tìm thấy Stiprol - 6.75g/9g trong kho",
    ]);

    // 4c. All-3-OOS -> OUT_OF_STOCK_ALL halting at ENEMA_ORDERED before P088
    await seedEnemaOrderedStage(storage, "594832", 1286942);
    const allOosEnv = createStiprolHisEnvironment({
      patientId: "594832",
      toDieuTriId: 1286942,
      agatopStock: 0,
      seduxenStock: 0,
      stiprolMode: "out_of_stock",
    });
    const allOosRes = await runPreopMedicine(
      { nbDotDieuTriId: "594832" },
      { storage, fetchImpl: allOosEnv.fetchImpl }
    );
    assert.equal(allOosRes.ok, false);
    assert.equal(allOosRes.code, "OUT_OF_STOCK_ALL");
    assert.match(allOosRes.message, /Seduxen, Agatop, Stiprol/);
    assert.equal(allOosRes.pipelineState.stage, PREOP_STAGES.ENEMA_ORDERED);
    assert.equal(
      allOosEnv.calls.some((c) => c.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"),
      false
    );

    // 4d. Fail-closed HTTP 500 during Stiprol lookup -> halts at ENEMA_ORDERED with 0 nb-dv-thuoc writes & 0 P088 signing
    await seedEnemaOrderedStage(storage, "594833", 1286943);
    const lookup500Env = createStiprolHisEnvironment({
      patientId: "594833",
      toDieuTriId: 1286943,
      agatopStock: 0,
      seduxenStock: 4173,
      failOn: ({ method, pathname, body }) => {
        if (method === "PUT" && pathname === "/api/his/v1/kho-ton-kho/tong-hop" && body?.timKiem === "stip") {
          return createJsonResponse({ message: "Warehouse lookup failed" }, 500);
        }
        return null;
      },
    });
    const lookup500Res = await runPreopMedicine(
      { nbDotDieuTriId: "594833" },
      { storage, fetchImpl: lookup500Env.fetchImpl }
    );
    assert.equal(lookup500Res.ok, false);
    assert.equal(lookup500Res.pipelineState.stage, PREOP_STAGES.ENEMA_ORDERED);
    assert.equal(
      lookup500Env.calls.some(
        (c) => c.method === "POST" && c.pathname.startsWith("/api/his/v1/nb-dv-thuoc")
      ),
      false
    );
    assert.equal(
      lookup500Env.calls.some((c) => c.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"),
      false
    );
    const persisted = await getPreopPipelineState({ nbDotDieuTriId: "594833" }, { storage });
    assert.equal(persisted.pipelineState.stage, PREOP_STAGES.ENEMA_ORDERED);
  });

  it("5. Verifies Popup & Floating Widget yellow status-warning rendering and shared formatPreopActionOutcome() deduplication", async () => {
    const popupSource = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.js"), "utf8");
    const contentSource = readFileSync(resolve(EXTENSION_ROOT, "src/content/content-main.js"), "utf8");

    // Static check: duplicated formatPreopActionOutcome definitions removed & shared import used
    assert.equal(/function\s+formatPreopActionOutcome\b/.test(popupSource), false);
    assert.equal(/function\s+formatPreopActionOutcome\b/.test(contentSource), false);
    assert.match(popupSource, /import\s*\{[\s\S]*\bformatPreopActionOutcome\b[\s\S]*\}\s*from\s*"\.\.\/shared\/ui-helpers\.js"/);
    assert.match(contentSource, /import\s*\{[\s\S]*\bformatPreopActionOutcome\b[\s\S]*\}\s*from\s*"\.\.\/shared\/ui-helpers\.js"/);

    // 5a. Popup yellow status-warning rendering driven by real runPreopMedicine()
    const popupStorage = createMemoryStorage();
    await writeBearerToken(popupStorage, createFakeJwt(), HIS_API_ORIGIN);
    await seedEnemaOrderedStage(popupStorage, "594809", 1286926);
    const popupEnv = createStiprolHisEnvironment({
      patientId: "594809",
      toDieuTriId: 1286926,
      agatopStock: 0,
      seduxenStock: 4173,
      stiprolStock: 2163,
    });

    const popupFixture = createPopupDomFixture();
    const popupHub = createRuntimeHub();
    popupHub.setHandler(async (msg) => {
      switch (msg.type) {
        case MESSAGE_TYPES.GET_AUTH_STATUS:
          return { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } };
        case MESSAGE_TYPES.GET_COVER_SHEET_STATUS:
        case MESSAGE_TYPES.GET_REFERRAL_STATUS:
          return { ok: true, data: {} };
        case MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE:
          return getPreopPipelineState(msg, { storage: popupStorage });
        case MESSAGE_TYPES.RUN_PREOP_MEDICINE:
          return runPreopMedicine(msg, { storage: popupStorage, fetchImpl: popupEnv.fetchImpl });
        default:
          return { ok: true };
      }
    });

    const popupApp = await initPopupApp({
      doc: popupFixture.doc,
      win: popupFixture.win,
      runtime: popupHub.runtime,
      storage: popupStorage,
      storageOnChanged: popupStorage.storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594809` }];
        },
      },
    });
    popupApp.setActiveTab("consultation", { userInitiated: true });
    await flushMicrotasks();

    popupFixture.els["preop-medicine-btn"].click();
    await flushMicrotasks();

    const pStatusEl = popupFixture.els["preop-status"];
    assert.equal(pStatusEl.hidden, false);
    const pStatusBox = pStatusEl.querySelector(".status-box");
    assert.ok(pStatusBox);
    assert.ok(pStatusBox.className.includes("status-warning"));
    assert.match(pStatusBox.textContent, /Đã kê thuốc thay thế \(Agatop hết kho → Stiprol\) & ký P088:/);
    assert.match(pStatusBox.textContent, /Agatop - 133ml hết tồn kho — đã thay thế bằng Stiprol - 6\.75g\/9g/);
    assert.equal(popupFixture.win.getReloadCount(), 0);
    popupFixture.win.dispatchEvent({ type: "pagehide" });

    // 5b. Floating Widget yellow status-warning rendering driven by real runPreopMedicine()
    const widgetStorage = createMemoryStorage();
    await writeBearerToken(widgetStorage, createFakeJwt(), HIS_API_ORIGIN);
    await seedEnemaOrderedStage(widgetStorage, "594809", 1286926);
    const widgetEnv = createStiprolHisEnvironment({
      patientId: "594809",
      toDieuTriId: 1286926,
      agatopStock: 0,
      seduxenStock: 4173,
      stiprolStock: 2163,
    });

    const { doc, win } = createDomEnv();
    const widgetHub = createRuntimeHub();
    widgetHub.setHandler(async (msg) => {
      switch (msg.type) {
        case MESSAGE_TYPES.GET_CONSULTATION_STATUS:
          return { ok: true, data: { hasConsultations: false, hasUnsignedExtract: false } };
        case MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE:
          return getPreopPipelineState(msg, { storage: widgetStorage });
        case MESSAGE_TYPES.RUN_PREOP_MEDICINE:
          return runPreopMedicine(msg, { storage: widgetStorage, fetchImpl: widgetEnv.fetchImpl });
        default:
          return { ok: true };
      }
    });

    const destroyWidget = initContentApp({
      doc,
      win,
      runtime: widgetHub.runtime,
      storage: widgetStorage,
      storageOnChanged: widgetStorage.storageOnChanged,
    });
    await flushMicrotasks();

    const sr = doc.getElementById("his-surgery-helper-root").shadowRoot;
    sr.querySelector(".fab-launcher-btn").click();
    sr.querySelector(".fab-consult-btn").click();
    await flushMicrotasks();

    sr.querySelector(".preop-medicine-btn").click();
    await flushMicrotasks();

    const wStatusSlot = sr.querySelector(".preop-status-slot");
    assert.equal(wStatusSlot.hidden, false);
    const wStatusBox = wStatusSlot.querySelector(".status-box");
    assert.ok(wStatusBox);
    assert.ok(wStatusBox.className.includes("status-warning"));
    assert.match(wStatusBox.textContent, /Đã kê thuốc thay thế \(Agatop hết kho → Stiprol\) & ký P088:/);
    assert.match(wStatusBox.textContent, /Agatop - 133ml hết tồn kho — đã thay thế bằng Stiprol - 6\.75g\/9g/);
    assert.equal(win.getReloadCount(), 0);
    destroyWidget();
  });
});
