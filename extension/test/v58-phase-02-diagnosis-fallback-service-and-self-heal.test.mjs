import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PREOP_DIAGNOSIS_SOURCES,
  PREOP_MISSING_DIAGNOSIS_CODE,
  PREOP_MISSING_DIAGNOSIS_MESSAGE,
  PREOP_STAGES,
  PREOP_STIPROL_DRUG_CODE,
  PREOP_STIPROL_DRUG_ID,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import { readBearerToken, writeBearerToken } from "../src/background/his-api-service.js";
import {
  getPreopPipelineState,
  runPreopCareLevel2,
  runPreopMeal,
  runPreopMedicine,
  signTreatmentSheetP088,
  writePreopSessionState,
} from "../src/background/preop-service.js";
import { initContentApp } from "../src/content/content-main.js";
import { initPopupApp } from "../src/popup/popup.js";

const flushMicrotasks = async (cycles = 14) => {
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
      fullName: "BS Test Diagnosis",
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

function createPreopDiagnosisHisEnvironment({
  patientId = "597314",
  khoaNbId = 180,
  careSheetId = 1281905,
  mealSheetId = 1281999,
  sameWardSheets = [],
  otherWardSheets = [],
  noiTruData = {},
  patientDetailData = {},
  coverSheetData = null,
  editorSheetById = {},
  initialSignedSheets = [],
  initialOrderedDrugs = [],
  initialMeals = [],
  agatopStock = 5,
  seduxenStock = 4173,
  stiprolStock = 2163,
  barePatchEntity = false,
  failOn = null,
} = {}) {
  const calls = [];
  let nextSheetSeq = 1282100;
  const state = {
    signedSheets: new Set(initialSignedSheets.map(String)),
    orderedDrugs: structuredClone(initialOrderedDrugs),
    orderedMeals: structuredClone(initialMeals),
    backfilledSheets: new Map(),
    createdSheets: [],
    deptHeadAgreed: false,
  };

  const fetchImpl = async (url, options = {}) => {
    const method = (options.method || "GET").toUpperCase();
    const parsedUrl = new URL(url);
    const pathname = parsedUrl.pathname;
    const headers = options.headers ?? {};
    const body = options.body ? JSON.parse(options.body) : null;
    const callIndex = calls.length;
    calls.push({
      method,
      url,
      pathname,
      searchParams: parsedUrl.searchParams,
      headers,
      body,
    });

    if (typeof failOn === "function") {
      const injected = await failOn({
        method,
        pathname,
        parsedUrl,
        body,
        callIndex,
        state,
      });
      if (injected) {
        return injected;
      }
    }

    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/${patientId}`) {
      return createJsonResponse({
        code: 0,
        data: {
          id: Number(patientId),
          khoaId: khoaNbId,
          ...patientDetailData,
        },
      });
    }

    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/noi-tru/${patientId}`) {
      return createJsonResponse({
        code: 0,
        data: {
          id: Number(patientId),
          khoaNbId,
          maKhoaNb: "B015",
          phongId: 2471,
          doiTuong: 2,
          doiTuongKcb: 3,
          loaiDoiTuongId: 104,
          capCuu: false,
          ngaySinh: "1963-01-01T00:00:00+07:00",
          thoiGianVaoVien: "2026-12-03T00:13:02+07:00",
          ...noiTruData,
        },
      });
    }

    if (method === "GET" && pathname === "/api/his/v1/nb-chi-so-song") {
      return createJsonResponse({
        code: 0,
        data: [
          {
            id: 551,
            mach: 80,
            nhietDo: 37,
            huyetApTamThu: 120,
            huyetApTamTruong: 80,
            nhipTho: 18,
            thoiGianThucHien: "2026-12-06T07:00:00+07:00",
          },
        ],
      });
    }

    if (method === "GET" && pathname === "/api/his/v1/nb-to-dieu-tri/tong-hop") {
      const hasWardFilter = parsedUrl.searchParams.has("dsKhoaChiDinhId");
      return createJsonResponse({
        code: 0,
        data: hasWardFilter ? sameWardSheets : otherWardSheets,
      });
    }

    if (method === "GET" && pathname === `/api/his/v1/nb-benh-an-to-bia/${patientId}`) {
      return createJsonResponse({
        code: 0,
        data: coverSheetData ?? { id: Number(patientId) },
      });
    }

    if (method === "GET" && pathname === "/api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri") {
      return createJsonResponse({ code: 0, data: false });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-to-dieu-tri") {
      const isMeal = body?.dienBienBenh === "suất ăn";
      const assignedId = isMeal ? mealSheetId : careSheetId || nextSheetSeq++;
      state.createdSheets.push({ id: assignedId, body });
      return createJsonResponse({
        code: 0,
        data: {
          id: assignedId,
          ...body,
        },
      });
    }

    if (method === "GET" && pathname === "/api/his/v1/nb-dv-suat-an/tong-hop") {
      return createJsonResponse({ code: 0, data: state.orderedMeals });
    }

    if (method === "GET" && pathname === "/api/his/v1/dm-dv-ky-thuat/tong-hop") {
      return createJsonResponse({
        code: 0,
        data: [
          {
            id: 25236,
            dichVuId: 25236,
            ma: "PT00.Trưa",
            ten: "PT00.Trưa:Chế độ tiền phẫu thuật và chế độ khởi động ruột",
            dsLoaiBuaAnId: [2],
          },
        ],
      });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-dv-suat-an/tinh-tien") {
      return createJsonResponse({ code: 0, data: [{ code: 0 }] });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-dv-suat-an") {
      state.orderedMeals.push({
        id: 777001,
        dichVuId: 25236,
        ma: "PT00.Trưa",
        loaiBuaAnId: 2,
      });
      return createJsonResponse({ code: 0, data: [{ code: 0, id: 777001 }] });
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
          data: [
            {
              dichVuId: 46161,
              ma: "26.13124.4",
              ten: "Agatop - 133ml",
              loaiDichVu: 90,
              loaiDonThuoc: 10,
              soLan1Ngay: 1,
              soLuong1Lan: 1,
              soLuongChiDinh: 1,
              soNgay: 1,
              cachDung: "Ngày 1 lần",
              soLuongKhaDung: agatopStock,
            },
            {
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
            },
          ],
        });
      }
      if (body?.timKiem === "stip") {
        return createJsonResponse({
          code: 0,
          data: [
            {
              dichVuId: PREOP_STIPROL_DRUG_ID,
              ma: PREOP_STIPROL_DRUG_CODE,
              ten: "Stiprol - 6.75g/9g",
              loaiDichVu: 90,
              loaiDonThuoc: 10,
              khoId: 402,
              dsDuongDungId: [29],
              soLuongKhaDung: stiprolStock,
            },
          ],
        });
      }
    }

    if (method === "GET" && pathname === "/api/his/v1/nb-dv-thuoc/tong-hop") {
      return createJsonResponse({ code: 0, data: state.orderedDrugs });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc/tinh-tien") {
      return createJsonResponse({ code: 0, data: body.map(() => ({ code: 0 })) });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc/tuong-tac-thuoc") {
      return createJsonResponse({ code: 0, data: body.map(() => ({ code: 0 })) });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc") {
      for (const entry of body) {
        state.orderedDrugs.push({
          id: 20629990 + state.orderedDrugs.length,
          dichVuId: entry.nbDichVu.dichVuId,
          sttHienThi: state.orderedDrugs.length + 1,
          thuocChiDinhNgoai: false,
        });
      }
      return createJsonResponse({
        code: 0,
        data: body.map((_, idx) => ({ code: 0, id: 20629990 + idx })),
      });
    }

    if (method === "GET" && pathname.startsWith("/api/his/v1/nb-to-dieu-tri/tong-hop/")) {
      const sheetId = Number(pathname.split("/").pop());
      const custom = editorSheetById[sheetId] ?? {};
      return createJsonResponse({
        code: 0,
        data: {
          id: sheetId,
          nbDotDieuTriId: Number(patientId),
          yKienTruongKhoa: state.deptHeadAgreed ? "Đồng ý" : null,
          YKienTruongKhoa: state.deptHeadAgreed ? "Đồng ý" : null,
          dsCdChinh: [],
          dsCdChinhId: [],
          ...custom,
        },
      });
    }

    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/phieu-in/${patientId}`) {
      const targetSheet = Number(parsedUrl.searchParams.get("chiDinhTuDichVuId")) || careSheetId;
      const isSigned = state.signedSheets.has(String(targetSheet));
      return createJsonResponse({
        code: 0,
        data: [
          {
            ma: "P088",
            maBaoCao: "EMR_BA077",
            baoCaoId: 369,
            dsSoPhieu: [
              {
                soPhieu: String(targetSheet),
                trangThai: isSigned ? 10 : 0,
                lichSuKyId: isSigned ? 3399001 : null,
                dsChuKy: isSigned ? [{ id: 3399001, tenNguoiKy: "BS Test Diagnosis" }] : [],
              },
            ],
          },
        ],
      });
    }

    if (method === "PATCH" && pathname.startsWith("/api/his/v1/nb-to-dieu-tri/")) {
      const sheetId = Number(pathname.split("/").pop());
      if (body?.yKienTruongKhoa === "Đồng ý" || body?.YKienTruongKhoa === "Đồng ý") {
        state.deptHeadAgreed = true;
      }
      state.backfilledSheets.set(sheetId, body);
      return createJsonResponse({
        code: 0,
        data: { id: sheetId, ...(body || {}) },
      });
    }

    if (method === "GET" && pathname.startsWith("/api/his/v1/nb-to-dieu-tri/to-dieu-tri/")) {
      const sheetId = Number(pathname.split("/").pop());
      const custom = editorSheetById[sheetId] ?? {};
      const persisted = state.backfilledSheets.get(sheetId);
      const baseSheet = {
        id: sheetId,
        nbDotDieuTriId: Number(patientId),
        dienBienBenh: sheetId === mealSheetId ? "suất ăn" : "BỆNH NHÂN CÓ LỊCH MỔ...",
        yKienTruongKhoa: state.deptHeadAgreed ? "Đồng ý" : null,
        dsCdChinh: [],
        dsCdChinhId: [],
        dsThuoc: state.orderedDrugs.map((d, i) => ({
          id: d.id ?? 20629990 + i,
          dichVuId: d.dichVuId,
          sttHienThi: i + 1,
          thuocChiDinhNgoai: false,
        })),
        ...custom,
        ...(persisted ? { dsCdChinh: persisted.dsCdChinh, dsCdChinhId: persisted.dsCdChinhId } : {}),
      };
      return createJsonResponse({
        code: 0,
        data: {
          dsToDieuTri: [baseSheet],
          duLieu1: { thanhTien: null },
        },
      });
    }

    if (method === "PATCH" && pathname === "/api/his/v1/nb-to-dieu-tri") {
      if (barePatchEntity) {
        const sheetId = body?.[0]?.id ?? careSheetId;
        return createJsonResponse({
          code: 0,
          data: [
            {
              id: sheetId,
              trangThai: 20,
              dsCdChinh: [],
              dsCdChinhId: [],
              dsCdKemTheo: [],
              dsCdKemTheoId: [],
              cdChinh: "",
              cdChinhMoTa: null,
              maCdChinh: "",
              tenCdChinh: null,
              moTa: "",
              moTaToDieuTri: "",
              moTaChanDoan: { dsCdChinh: [], dsCdKemTheo: [] },
              dsThuoc: [],
              dsPtTt: [],
              dsSuatAn: [],
              yKienTruongKhoa: null,
              YKienTruongKhoa: null,
            },
          ],
        });
      }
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
          const selOpt = children.find((c) => c.selected) ?? children[0];
          return selOpt.value;
        }
        return value;
      },
      set value(v) {
        value = String(v ?? "");
        for (const c of children) {
          c.selected = c.value === value;
        }
      },
      get parentNode() {
        return parentNode;
      },
      get children() {
        return children;
      },
      get firstChild() {
        return children[0] ?? null;
      },
      get shadowRoot() {
        return shadowRoot;
      },
      get options() {
        return children;
      },
      get textContent() {
        if (children.length === 0) return text;
        return text + children.map((c) => c.textContent).join("");
      },
      set textContent(v) {
        text = String(v ?? "");
        children.length = 0;
      },
      setAttribute(k, v) {
        const str = String(v ?? "");
        attributes.set(k, str);
        if (k === "id") id = str;
        if (k === "class") className = str;
        if (k === "for") htmlFor = str;
        if (k === "hidden") hidden = true;
      },
      getAttribute(k) {
        if (k === "hidden") return hidden ? "" : null;
        return attributes.has(k) ? attributes.get(k) : null;
      },
      hasAttribute(k) {
        return k === "hidden" ? hidden : attributes.has(k);
      },
      removeAttribute(k) {
        attributes.delete(k);
        if (k === "hidden") hidden = false;
      },
      appendChild(child) {
        if (!child) return child;
        if (child.tagName === "FRAGMENT") {
          for (const grand of [...child.children]) {
            el.appendChild(grand);
          }
          return child;
        }
        child._setParent(el);
        children.push(child);
        if (el.tagName === "SELECT" && child.selected) {
          value = child.value;
        }
        return child;
      },
      removeChild(child) {
        const idx = children.indexOf(child);
        if (idx >= 0) {
          children.splice(idx, 1);
          child._setParent(null);
        }
        return child;
      },
      remove() {
        parentNode?.removeChild(el);
      },
      _setParent(p) {
        parentNode = p;
      },
      attachShadow() {
        shadowRoot = createEl("SHADOWROOT");
        shadowRoot.host = el;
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
          composedPath: () => [el],
          ...event,
        };
        for (const fn of listeners.get(evt.type) ?? []) {
          fn(evt);
        }
      },
      click() {
        if (!disabled) {
          el.dispatchEvent({ type: "click" });
        }
      },
      focus() {
        doc.activeElement = el;
      },
      contains(other) {
        if (other === el) return true;
        return children.some((c) => c.contains(other));
      },
      querySelector(selector) {
        for (const child of children) {
          if (matchesSelector(child, selector)) return child;
          const nested = child.querySelector(selector);
          if (nested) return nested;
        }
        return null;
      },
      querySelectorAll(selector) {
        const out = [];
        for (const child of children) {
          if (matchesSelector(child, selector)) out.push(child);
          out.push(...child.querySelectorAll(selector));
        }
        return out;
      },
    };
    return el;
  }

  const body = createEl("BODY");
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

describe("v5.8 Phase 02: Background Lazy Fallback, Pre-Flight Guard & P088 Self-Healing", () => {
  it("1. Happy-path zero-extra-traffic: Tier 1 & Tier 2 issue 0 cross-ward & 0 cover-sheet requests in Care & Meal", async (t) => {
    await t.test("1a. Tier 1 sameWardSheets (skips newer empty sheet) issues 0 extra diagnosis requests", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt(), HIS_API_ORIGIN);

      const env = createPreopDiagnosisHisEnvironment({
        patientId: "597314",
        sameWardSheets: [
          {
            id: 1200001,
            nbDotDieuTriId: 597314,
            thoiGianYLenh: "2026-12-03T08:00:00+07:00",
            dsCdChinh: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ, phần không xác định, gãy kín" }],
            dsCdChinhId: [8606],
          },
          {
            id: 1200002,
            nbDotDieuTriId: 597314,
            thoiGianYLenh: "2026-12-03T12:00:00+07:00",
            dsCdChinh: [],
            dsCdChinhId: [],
          },
        ],
        noiTruData: { dsCdChinh: [], dsCdChinhId: [] },
        otherWardSheets: [{ id: 900, nbDotDieuTriId: 597314, dsCdChinh: [{ id: 9999, ma: "X99", ten: "Other" }] }],
      });

      const careRes = await runPreopCareLevel2(
        { nbDotDieuTriId: "597314", templateCase: TEMPLATE_CASES.LUNG },
        { storage, fetchImpl: env.fetchImpl, nowDate: new Date(2026, 11, 6, 8, 30, 0) }
      );
      assert.equal(careRes.ok, true);
      assert.deepEqual(careRes.warnings, []);
      assert.equal(careRes.diagnosisFallback, undefined);
      assert.equal(
        env.calls.some(
          (c) =>
            c.pathname === "/api/his/v1/nb-to-dieu-tri/tong-hop" &&
            !c.searchParams.has("dsKhoaChiDinhId")
        ),
        false
      );
      assert.equal(
        env.calls.some((c) => c.pathname.startsWith("/api/his/v1/nb-benh-an-to-bia/")),
        false
      );

      const createCall = env.calls.find(
        (c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-to-dieu-tri"
      );
      assert.deepEqual(createCall.body.dsCdChinhId, [8606]);
    });

    await t.test("1b. Tier 2 noiTruDetail.dsCdChinh with { ma, ten } issues 0 cross-ward & 0 cover-sheet requests in Care & Meal", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt(), HIS_API_ORIGIN);

      const env = createPreopDiagnosisHisEnvironment({
        patientId: "597315",
        careSheetId: 1281910,
        mealSheetId: 1281911,
        sameWardSheets: [],
        noiTruData: {
          dsCdChinh: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ, phần không xác định, gãy kín" }],
          dsCdChinhId: [8606],
        },
        editorSheetById: {
          1281911: {
            dsCdChinh: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ, phần không xác định, gãy kín" }],
            dsCdChinhId: [8606],
          },
        },
      });

      const careRes = await runPreopCareLevel2(
        { nbDotDieuTriId: "597315" },
        { storage, fetchImpl: env.fetchImpl, nowDate: new Date(2026, 11, 6, 9, 0, 0) }
      );
      assert.equal(careRes.ok, true);
      assert.deepEqual(careRes.warnings, []);
      assert.equal(careRes.diagnosisFallback, undefined);

      const mealRes = await runPreopMeal(
        { nbDotDieuTriId: "597315", dateOffset: 1 },
        { storage, fetchImpl: env.fetchImpl, nowDate: new Date(2026, 11, 6, 9, 0, 0) }
      );
      assert.equal(mealRes.ok, true);
      assert.deepEqual(mealRes.warnings, []);
      assert.equal(mealRes.diagnosisFallback, undefined);

      assert.equal(
        env.calls.some(
          (c) =>
            c.pathname === "/api/his/v1/nb-to-dieu-tri/tong-hop" &&
            !c.searchParams.has("dsKhoaChiDinhId")
        ),
        false
      );
      assert.equal(
        env.calls.some((c) => c.pathname.startsWith("/api/his/v1/nb-benh-an-to-bia/")),
        false
      );
    });
  });

  it("2. Lazy multi-source fallback in runPreopCareLevel2() & runPreopMeal(): admission, cross-ward, bare-ID cover sheet hydration, and 500 tolerance", async (t) => {
    await t.test("2a. Admission diagnosis (dsCdVaoVien) triggers 1 cross-ward call, 0 cover-sheet calls, and emits yellow provenance warnings", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt(), HIS_API_ORIGIN);

      const env = createPreopDiagnosisHisEnvironment({
        patientId: "597401",
        careSheetId: 1281920,
        mealSheetId: 1281921,
        sameWardSheets: [],
        otherWardSheets: [],
        noiTruData: {
          dsCdChinh: [],
          dsCdChinhId: [],
          dsCdVaoVien: [{ id: 9201, ma: "M51.1", ten: "Rối loạn đĩa đệm thắt lưng" }],
          dsCdVaoVienId: [9201],
          dsCdVaoVienKemTheo: [{ id: 15528, ma: "V27.1", ten: "Tai nạn xe máy" }],
          dsCdVaoVienKemTheoId: [15528],
        },
        editorSheetById: {
          1281921: {
            dsCdChinh: [{ id: 9201, ma: "M51.1", ten: "Rối loạn đĩa đệm thắt lưng" }],
            dsCdChinhId: [9201],
          },
        },
      });

      const careRes = await runPreopCareLevel2(
        { nbDotDieuTriId: "597401" },
        { storage, fetchImpl: env.fetchImpl, nowDate: new Date(2026, 11, 6, 9, 10, 0) }
      );
      assert.equal(careRes.ok, true);
      assert.equal(careRes.diagnosisFallback?.source, PREOP_DIAGNOSIS_SOURCES.ADMISSION);
      assert.match(careRes.warnings[0], /CĐ vào viện \(M51\.1\)/);

      const carePost = env.calls.find(
        (c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-to-dieu-tri"
      );
      assert.deepEqual(carePost.body.dsCdChinhId, [9201]);
      assert.deepEqual(carePost.body.dsCdKemTheoId, [15528]);

      const mealRes = await runPreopMeal(
        { nbDotDieuTriId: "597401", dateOffset: 1 },
        { storage, fetchImpl: env.fetchImpl, nowDate: new Date(2026, 11, 6, 9, 10, 0) }
      );
      assert.equal(mealRes.ok, true);
      assert.equal(mealRes.diagnosisFallback?.source, PREOP_DIAGNOSIS_SOURCES.ADMISSION);
      assert.match(mealRes.warnings[0], /CĐ vào viện \(M51\.1\)/);

      assert.equal(
        env.calls.some((c) => c.pathname.startsWith("/api/his/v1/nb-benh-an-to-bia/")),
        false
      );
    });

    await t.test("2b. Cross-ward sheet (other_ward_sheet) takes priority over admission diagnosis without calling cover-sheet", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt(), HIS_API_ORIGIN);

      const env = createPreopDiagnosisHisEnvironment({
        patientId: "597402",
        careSheetId: 1281922,
        sameWardSheets: [],
        otherWardSheets: [
          {
            id: 9901,
            nbDotDieuTriId: 597402,
            thoiGianYLenh: "2026-12-05T14:00:00+07:00",
            dsCdChinh: [{ id: 15353, ma: "S06.00", ten: "Chấn động não" }],
            dsCdChinhId: [15353],
          },
        ],
        noiTruData: {
          dsCdChinh: [],
          dsCdChinhId: [],
          dsCdVaoVien: [{ id: 9201, ma: "M51.1", ten: "Rối loạn đĩa đệm" }],
        },
      });

      const careRes = await runPreopCareLevel2(
        { nbDotDieuTriId: "597402" },
        { storage, fetchImpl: env.fetchImpl, nowDate: new Date(2026, 11, 6, 9, 20, 0) }
      );
      assert.equal(careRes.ok, true);
      assert.equal(careRes.diagnosisFallback?.source, PREOP_DIAGNOSIS_SOURCES.OTHER_WARD_SHEET);
      assert.match(careRes.warnings[0], /tờ điều trị khoa khác \(S06\.00\)/);
      const carePost = env.calls.find(
        (c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-to-dieu-tri"
      );
      assert.deepEqual(carePost.body.dsCdChinhId, [15353]);
      assert.equal(
        env.calls.some((c) => c.pathname.startsWith("/api/his/v1/nb-benh-an-to-bia/")),
        false
      );
    });

    await t.test("2c. Bare-ID hydration via nb-benh-an-to-bia/{id} hydrates Tier 2 bare dsCdChinhId (0 cross-ward) & Tier 4.2 cover_sheet", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt(), HIS_API_ORIGIN);

      // Bare Tier 2 dsCdChinhId -> hydrates { ma, ten } from cover sheet with 0 cross-ward calls
      const bareTier2Env = createPreopDiagnosisHisEnvironment({
        patientId: "582732",
        careSheetId: 1281923,
        sameWardSheets: [],
        noiTruData: {
          dsCdChinh: [],
          dsCdChinhId: [15353],
        },
        coverSheetData: {
          id: 582732,
          cdVaoDieuTri: { id: 15353, ma: "S06.00", ten: "Chấn động não" },
        },
      });

      const bareTier2Res = await runPreopCareLevel2(
        { nbDotDieuTriId: "582732" },
        { storage, fetchImpl: bareTier2Env.fetchImpl }
      );
      assert.equal(bareTier2Res.ok, true);
      assert.deepEqual(bareTier2Res.warnings, []);
      assert.equal(bareTier2Res.diagnosisFallback, undefined);
      assert.equal(
        bareTier2Env.calls.some(
          (c) =>
            c.pathname === "/api/his/v1/nb-to-dieu-tri/tong-hop" &&
            !c.searchParams.has("dsKhoaChiDinhId")
        ),
        false
      );
      assert.equal(
        bareTier2Env.calls.some((c) => c.pathname === "/api/his/v1/nb-benh-an-to-bia/582732"),
        true
      );
      const bareTier2Post = bareTier2Env.calls.find(
        (c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-to-dieu-tri"
      );
      assert.equal(bareTier2Post.body.dsCdChinh[0].ma, "S06.00");
      assert.equal(bareTier2Post.body.dsCdChinh[0].ten, "Chấn động não");

      // Direct Tier 4.2 cover_sheet fallback when Tier 1-4.1 are empty
      const coverFallbackEnv = createPreopDiagnosisHisEnvironment({
        patientId: "582733",
        careSheetId: 1281924,
        sameWardSheets: [],
        otherWardSheets: [],
        noiTruData: { dsCdChinh: [], dsCdChinhId: [], dsCdVaoVien: [], dsCdVaoVienId: [] },
        coverSheetData: {
          id: 582733,
          cdVaoDieuTri: { id: 9302, ma: "S32.0", ten: "Gãy đốt sống thắt lưng" },
        },
      });
      const coverRes = await runPreopCareLevel2(
        { nbDotDieuTriId: "582733" },
        { storage, fetchImpl: coverFallbackEnv.fetchImpl }
      );
      assert.equal(coverRes.ok, true);
      assert.equal(coverRes.diagnosisFallback?.source, PREOP_DIAGNOSIS_SOURCES.COVER_SHEET);
      assert.match(coverRes.warnings[0], /Tờ bìa bệnh án \(S32\.0\)/);
    });

    await t.test("2d. Non-auth HTTP 500 on optional fallback endpoints falls through gracefully to nbTongKetRaVien", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt(), HIS_API_ORIGIN);

      const env = createPreopDiagnosisHisEnvironment({
        patientId: "597405",
        careSheetId: 1281925,
        sameWardSheets: [],
        noiTruData: { dsCdChinh: [], dsCdChinhId: [], dsCdVaoVien: [], dsCdVaoVienId: [] },
        patientDetailData: {
          nbTongKetRaVien: {
            dsCdChinhId: [8606],
            cdSoBo: "S12.90 - Gãy cổ, phần không xác định, gãy kín",
          },
        },
        failOn: ({ method, pathname, parsedUrl }) => {
          if (
            method === "GET" &&
            pathname === "/api/his/v1/nb-to-dieu-tri/tong-hop" &&
            !parsedUrl.searchParams.has("dsKhoaChiDinhId")
          ) {
            return createJsonResponse({ message: "Cross-ward query error" }, 500);
          }
          if (method === "GET" && pathname === "/api/his/v1/nb-benh-an-to-bia/597405") {
            return createJsonResponse({ message: "Cover sheet unavailable" }, 500);
          }
          return null;
        },
      });

      const res = await runPreopCareLevel2(
        { nbDotDieuTriId: "597405" },
        { storage, fetchImpl: env.fetchImpl }
      );
      assert.equal(res.ok, true);
      assert.equal(res.diagnosisFallback?.source, PREOP_DIAGNOSIS_SOURCES.TONG_KET);
      assert.match(res.warnings[0], /tổng kết bệnh án \(S12\.90\)/);
    });
  });

  it("3. Pre-flight MISSING_DIAGNOSIS fail-fast on completely blank patient (0 POST /nb-to-dieu-tri, IDLE & pendingMealsByDate untouched)", async () => {
    const storage = createMemoryStorage();
    await writeBearerToken(storage, createFakeJwt(), HIS_API_ORIGIN);

    const env = createPreopDiagnosisHisEnvironment({
      patientId: "599999",
      sameWardSheets: [],
      otherWardSheets: [],
      noiTruData: { dsCdChinh: [], dsCdChinhId: [], dsCdVaoVien: [], dsCdVaoVienId: [] },
      coverSheetData: { id: 599999, dsCdVaoVienId: [], benhAn: { dsCdChinhId: [] } },
      patientDetailData: { nbTongKetRaVien: { dsCdChinhId: [], dsCdVaoVienId: [] } },
    });

    const careRes = await runPreopCareLevel2(
      { nbDotDieuTriId: "599999", templateCase: TEMPLATE_CASES.CO },
      { storage, fetchImpl: env.fetchImpl, nowDate: new Date(2026, 11, 6, 10, 0, 0) }
    );
    assert.equal(careRes.ok, false);
    assert.equal(careRes.code, PREOP_MISSING_DIAGNOSIS_CODE);
    assert.equal(careRes.message, PREOP_MISSING_DIAGNOSIS_MESSAGE);
    assert.equal(careRes.pipelineState.stage, PREOP_STAGES.IDLE);

    const mealRes = await runPreopMeal(
      { nbDotDieuTriId: "599999", dateOffset: 1 },
      { storage, fetchImpl: env.fetchImpl, nowDate: new Date(2026, 11, 6, 10, 0, 0) }
    );
    assert.equal(mealRes.ok, false);
    assert.equal(mealRes.code, PREOP_MISSING_DIAGNOSIS_CODE);
    assert.equal(mealRes.message, PREOP_MISSING_DIAGNOSIS_MESSAGE);
    assert.deepEqual(mealRes.pipelineState.pendingMealsByDate, {});
    assert.deepEqual(mealRes.pipelineState.mealOrderedDates, []);

    assert.equal(
      env.calls.some((c) => c.pathname === "/api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri"),
      false
    );
    assert.equal(
      env.calls.some((c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-to-dieu-tri"),
      false
    );

    const persisted = await getPreopPipelineState({ nbDotDieuTriId: "599999" }, { storage });
    assert.equal(persisted.pipelineState.stage, PREOP_STAGES.IDLE);
    assert.deepEqual(persisted.pipelineState.pendingMealsByDate, {});
  });

  it("4. signTreatmentSheetP088() self-healing across Medicine (+Stiprol & bare PATCH), Meal retry, blank-chart fail-closed, and already_signed idempotency", async (t) => {
    await t.test("4a. runPreopMedicine() self-heals empty sheet + Stiprol substitution + bare-entity PATCH /nb-to-dieu-tri", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt(), HIS_API_ORIGIN);
      await writePreopSessionState(
        {
          apiOrigin: HIS_API_ORIGIN,
          patientId: "594850",
          signerNhanVienId: 4586,
          state: {
            stage: PREOP_STAGES.ENEMA_ORDERED,
            toDieuTriId: 1286950,
            thoiGianYLenh: "2026-12-06 10:15:00",
            templateCase: TEMPLATE_CASES.LUNG,
          },
        },
        storage
      );

      const env = createPreopDiagnosisHisEnvironment({
        patientId: "594850",
        careSheetId: 1286950,
        agatopStock: 0,
        seduxenStock: 4173,
        stiprolStock: 2163,
        barePatchEntity: true,
        sameWardSheets: [
          {
            id: 1286950,
            nbDotDieuTriId: 594850,
            thoiGianYLenh: "2026-12-06T10:15:00+07:00",
            dsCdChinh: [],
            dsCdChinhId: [],
          },
        ],
        otherWardSheets: [],
        noiTruData: {
          dsCdChinh: [],
          dsCdChinhId: [],
          dsCdVaoVien: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ, phần không xác định, gãy kín" }],
          dsCdVaoVienId: [8606],
          dsCdVaoVienKemTheo: [{ id: 15528, ma: "V27.1", ten: "Tai nạn xe máy" }],
          dsCdVaoVienKemTheoId: [15528],
        },
        editorSheetById: {
          1286950: {
            dsCdChinh: [],
            dsCdChinhId: [],
            yKienTruongKhoa: "Đồng ý",
          },
        },
      });

      const res = await runPreopMedicine(
        { nbDotDieuTriId: "594850" },
        { storage, fetchImpl: env.fetchImpl }
      );
      assert.equal(res.ok, true);
      assert.equal(res.pipelineState.stage, PREOP_STAGES.COMPLETED);
      assert.equal(res.message, "Đã kê thuốc thay thế (Agatop hết kho → Stiprol) & ký P088:");
      assert.equal(res.substitutedItems.length, 1);
      assert.equal(res.substitutedItems[0].replacement.dichVuId, PREOP_STIPROL_DRUG_ID);
      assert.equal(res.diagnosisFallback?.source, PREOP_DIAGNOSIS_SOURCES.ADMISSION);
      assert.equal(res.diagnosisFallback?.selfHealed, true);
      assert.deepEqual(res.warnings, [
        "Agatop - 133ml hết tồn kho — đã thay thế bằng Stiprol - 6.75g/9g",
        "Đã tự bổ sung CĐ vào viện (S12.90) trước khi ký P088.",
      ]);

      const backfillPatch = env.calls.find(
        (c) => c.method === "PATCH" && c.pathname === "/api/his/v1/nb-to-dieu-tri/1286950"
      );
      assert.ok(backfillPatch);
      assert.equal(typeof backfillPatch.body.nbDotDieuTriId, "number");
      assert.equal(backfillPatch.body.nbDotDieuTriId, 594850);
      assert.equal(backfillPatch.body.yKienTruongKhoa, "Đồng ý");
      assert.deepEqual(backfillPatch.body.dsCdChinhId, [8606]);
      assert.equal(backfillPatch.body.maCdChinh, "S12.90");
      assert.deepEqual(backfillPatch.body.dsCdKemTheoId, [15528]);

      const trinhKy = env.calls.find(
        (c) => c.method === "POST" && c.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"
      );
      assert.ok(trinhKy);
      const signedSheet = trinhKy.body.duLieu.dsToDieuTri[0];
      assert.deepEqual(signedSheet.dsCdChinhId, [8606]);
      assert.equal(signedSheet.maCdChinh, "S12.90");
      assert.equal(signedSheet.yKienTruongKhoa, "Đồng ý");
      assert.equal(signedSheet.dsThuoc.length, 2);
      assert.equal(
        signedSheet.dsThuoc.some((d) => d.dichVuId === PREOP_STIPROL_DRUG_ID),
        true
      );
      assert.equal(
        env.calls.some((c) => c.method === "PUT" && c.pathname === "/api/his/v1/nb-dich-vu/stt-hien-thi"),
        true
      );
    });

    await t.test("4b. runPreopMedicine() with all drugs stocked + empty sheet avoids out-of-stock headline", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt(), HIS_API_ORIGIN);
      await writePreopSessionState(
        {
          apiOrigin: HIS_API_ORIGIN,
          patientId: "594851",
          signerNhanVienId: 4586,
          state: {
            stage: PREOP_STAGES.ENEMA_ORDERED,
            toDieuTriId: 1286951,
            thoiGianYLenh: "2026-12-06 10:20:00",
          },
        },
        storage
      );

      const env = createPreopDiagnosisHisEnvironment({
        patientId: "594851",
        careSheetId: 1286951,
        agatopStock: 10,
        seduxenStock: 4000,
        sameWardSheets: [],
        otherWardSheets: [],
        noiTruData: {
          dsCdChinh: [],
          dsCdVaoVien: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ" }],
        },
        editorSheetById: {
          1286951: { dsCdChinh: [], dsCdChinhId: [], yKienTruongKhoa: "Đồng ý" },
        },
      });

      const res = await runPreopMedicine(
        { nbDotDieuTriId: "594851" },
        { storage, fetchImpl: env.fetchImpl }
      );
      assert.equal(res.ok, true);
      assert.equal(res.message, "Đã kê bộ thuốc CBM CS & ký Tờ điều trị (P088) thành công (lưu ý):");
      assert.deepEqual(res.warnings, ["Đã tự bổ sung CĐ vào viện (S12.90) trước khi ký P088."]);
    });

    await t.test("4c. runPreopMeal() retry from pendingMealsByDate reuses caller clinicalContext & clears pendingMealsByDate", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt(), HIS_API_ORIGIN);
      await writePreopSessionState(
        {
          apiOrigin: HIS_API_ORIGIN,
          patientId: "594852",
          signerNhanVienId: 4586,
          state: {
            stage: PREOP_STAGES.IDLE,
            pendingMealsByDate: {
              "2026-12-07": {
                toDieuTriId: 1286952,
                thoiGianYLenh: "2026-12-07 06:00:00",
                mealOrdered: true,
              },
            },
          },
        },
        storage
      );

      const env = createPreopDiagnosisHisEnvironment({
        patientId: "594852",
        mealSheetId: 1286952,
        sameWardSheets: [],
        otherWardSheets: [],
        initialMeals: [{ id: 777001, dichVuId: 25236, ma: "PT00.Trưa", loaiBuaAnId: 2 }],
        noiTruData: {
          dsCdChinh: [],
          dsCdChinhId: [],
          dsCdVaoVien: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ" }],
        },
        editorSheetById: {
          1286952: { dsCdChinh: [], dsCdChinhId: [] },
        },
      });

      const res = await runPreopMeal(
        { nbDotDieuTriId: "594852", dateOffset: 1 },
        { storage, fetchImpl: env.fetchImpl, nowDate: new Date(2026, 11, 6, 10, 30, 0) }
      );
      assert.equal(res.ok, true);
      assert.deepEqual(res.pipelineState.mealOrderedDates, ["2026-12-07"]);
      assert.deepEqual(res.pipelineState.pendingMealsByDate, {});
      assert.equal(res.diagnosisFallback?.source, PREOP_DIAGNOSIS_SOURCES.ADMISSION);
      assert.equal(res.diagnosisFallback?.selfHealed, true);
      assert.deepEqual(res.warnings, ["Đã tự bổ sung CĐ vào viện (S12.90) trước khi ký P088."]);

      // Reused clinicalContext from runPreopMeal -> no duplicate noi-tru or patientDetail fetches
      assert.equal(
        env.calls.filter((c) => c.pathname === "/api/his/v1/nb-dot-dieu-tri/noi-tru/594852").length,
        1
      );
      assert.equal(
        env.calls.filter((c) => c.pathname === "/api/his/v1/nb-dot-dieu-tri/594852").length,
        1
      );
    });

    await t.test("4d. Truly blank chart in signTreatmentSheetP088() fails closed with MISSING_DIAGNOSIS and preserves ENEMA_ORDERED & pendingMealsByDate", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt(), HIS_API_ORIGIN);
      await writePreopSessionState(
        {
          apiOrigin: HIS_API_ORIGIN,
          patientId: "594853",
          signerNhanVienId: 4586,
          state: {
            stage: PREOP_STAGES.ENEMA_ORDERED,
            toDieuTriId: 1286953,
            thoiGianYLenh: "2026-12-06 10:35:00",
            pendingMealsByDate: {
              "2026-12-07": {
                toDieuTriId: 1286954,
                thoiGianYLenh: "2026-12-07 06:00:00",
                mealOrdered: true,
              },
            },
          },
        },
        storage
      );

      const env = createPreopDiagnosisHisEnvironment({
        patientId: "594853",
        careSheetId: 1286953,
        mealSheetId: 1286954,
        agatopStock: 10,
        seduxenStock: 4000,
        sameWardSheets: [],
        otherWardSheets: [],
        initialMeals: [{ id: 777001, dichVuId: 25236, ma: "PT00.Trưa", loaiBuaAnId: 2 }],
        noiTruData: { dsCdChinh: [], dsCdChinhId: [], dsCdVaoVien: [], dsCdVaoVienId: [] },
        coverSheetData: { id: 594853, dsCdVaoVienId: [], benhAn: { dsCdChinhId: [] } },
        patientDetailData: { nbTongKetRaVien: { dsCdChinhId: [], dsCdVaoVienId: [] } },
        editorSheetById: {
          1286953: { dsCdChinh: [], dsCdChinhId: [], yKienTruongKhoa: "Đồng ý" },
          1286954: { dsCdChinh: [], dsCdChinhId: [] },
        },
      });

      const medFail = await runPreopMedicine(
        { nbDotDieuTriId: "594853" },
        { storage, fetchImpl: env.fetchImpl }
      );
      assert.equal(medFail.ok, false);
      assert.equal(medFail.code, PREOP_MISSING_DIAGNOSIS_CODE);
      assert.equal(medFail.pipelineState.stage, PREOP_STAGES.ENEMA_ORDERED);

      const mealFail = await runPreopMeal(
        { nbDotDieuTriId: "594853", dateOffset: 1 },
        { storage, fetchImpl: env.fetchImpl, nowDate: new Date(2026, 11, 6, 10, 40, 0) }
      );
      assert.equal(mealFail.ok, false);
      assert.equal(mealFail.code, PREOP_MISSING_DIAGNOSIS_CODE);
      assert.equal(mealFail.pipelineState.pendingMealsByDate["2026-12-07"]?.toDieuTriId, 1286954);

      assert.equal(
        env.calls.some((c) => c.method === "PATCH" && c.pathname.startsWith("/api/his/v1/nb-to-dieu-tri")),
        false
      );
      assert.equal(
        env.calls.some((c) => c.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"),
        false
      );
    });

    await t.test("4e. already_signed pre-check idempotency returns immediately with 0 editor reads or diagnosis patches", async () => {
      const storage = createMemoryStorage();
      const env = createPreopDiagnosisHisEnvironment({
        patientId: "594855",
        careSheetId: 1286955,
        initialSignedSheets: [1286955],
      });

      const res = await signTreatmentSheetP088(
        {
          patientId: "594855",
          toDieuTriId: 1286955,
          bearerToken: createFakeJwt(),
          signer: { nhanVienId: 4586 },
        },
        { fetchImpl: env.fetchImpl, storage }
      );
      assert.equal(res.ok, true);
      assert.equal(res.status, "already_signed");
      assert.deepEqual(res.warnings, []);
      assert.equal(res.diagnosisFallback, null);
      assert.equal(env.calls.length, 1);
      assert.equal(env.calls[0].pathname, "/api/his/v1/nb-dot-dieu-tri/phieu-in/594855");
    });
  });

  it("5. Auth fail-closed during lazy fallback + Popup & Floating Widget parity + zero JWT leaks", async (t) => {
    await t.test("5a. 401 on cross-ward tong-hop & 403 on nb-benh-an-to-bia/{id} fail closed immediately and evict token", async () => {
      // 401 on cross-ward tong-hop fails closed even when admission diagnosis exists
      const storage401 = createMemoryStorage();
      await writeBearerToken(storage401, createFakeJwt(), HIS_API_ORIGIN);
      const env401 = createPreopDiagnosisHisEnvironment({
        patientId: "597501",
        sameWardSheets: [],
        noiTruData: {
          dsCdChinh: [],
          dsCdVaoVien: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ" }],
        },
        failOn: ({ method, pathname, parsedUrl }) => {
          if (
            method === "GET" &&
            pathname === "/api/his/v1/nb-to-dieu-tri/tong-hop" &&
            !parsedUrl.searchParams.has("dsKhoaChiDinhId")
          ) {
            return createJsonResponse({ message: "Unauthorized" }, 401);
          }
          return null;
        },
      });
      const res401 = await runPreopCareLevel2(
        { nbDotDieuTriId: "597501" },
        { storage: storage401, fetchImpl: env401.fetchImpl }
      );
      assert.equal(res401.ok, false);
      assert.equal(res401.code, "UNAUTHORIZED");
      assert.equal(await readBearerToken(storage401, HIS_API_ORIGIN), null);
      assert.equal(
        env401.calls.some((c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-to-dieu-tri"),
        false
      );

      // 403 on nb-benh-an-to-bia/{id} fails closed immediately
      const storage403 = createMemoryStorage();
      await writeBearerToken(storage403, createFakeJwt(), HIS_API_ORIGIN);
      const env403 = createPreopDiagnosisHisEnvironment({
        patientId: "597502",
        sameWardSheets: [],
        noiTruData: { dsCdChinh: [], dsCdChinhId: [15353] },
        failOn: ({ method, pathname }) => {
          if (method === "GET" && pathname === "/api/his/v1/nb-benh-an-to-bia/597502") {
            return createJsonResponse({ message: "Forbidden" }, 403);
          }
          return null;
        },
      });
      const res403 = await runPreopCareLevel2(
        { nbDotDieuTriId: "597502" },
        { storage: storage403, fetchImpl: env403.fetchImpl }
      );
      assert.equal(res403.ok, false);
      assert.equal(res403.code, "UNAUTHORIZED");
      assert.equal(await readBearerToken(storage403, HIS_API_ORIGIN), null);
      assert.equal(
        env403.calls.some((c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-to-dieu-tri"),
        false
      );
    });

    await t.test("5b. Popup & Floating Widget render yellow status-warning & red MISSING_DIAGNOSIS identically with 0 reloads & 0 JWT leaks", async () => {
      const fakeJwt = createFakeJwt();

      async function runUiScenario(surface, { blankChart = false } = {}) {
        const storage = createMemoryStorage();
        await writeBearerToken(storage, fakeJwt, HIS_API_ORIGIN);

        const patientId = blankChart ? "599900" : "594860";
        if (!blankChart) {
          await writePreopSessionState(
            {
              apiOrigin: HIS_API_ORIGIN,
              patientId,
              signerNhanVienId: 4586,
              state: {
                stage: PREOP_STAGES.IDLE,
              },
            },
            storage
          );
        }

        const env = createPreopDiagnosisHisEnvironment({
          patientId,
          careSheetId: 1286960,
          mealSheetId: 1286961,
          agatopStock: 0,
          seduxenStock: 4173,
          stiprolStock: 2163,
          sameWardSheets: [],
          otherWardSheets: [],
          noiTruData: blankChart
            ? { dsCdChinh: [], dsCdChinhId: [], dsCdVaoVien: [], dsCdVaoVienId: [] }
            : {
                dsCdChinh: [],
                dsCdChinhId: [],
                dsCdVaoVien: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ" }],
                dsCdVaoVienId: [8606],
              },
          coverSheetData: blankChart ? { id: Number(patientId), dsCdVaoVienId: [] } : null,
          patientDetailData: blankChart ? { nbTongKetRaVien: { dsCdChinhId: [] } } : {},
          editorSheetById: {
            1286960: { dsCdChinh: [], dsCdChinhId: [], yKienTruongKhoa: "Đồng ý" },
            1286961: {
              dsCdChinh: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ" }],
              dsCdChinhId: [8606],
            },
          },
        });

        const hub = createRuntimeHub();
        let lastCareResponse = null;
        let lastMedResponse = null;
        hub.setHandler(async (msg) => {
          switch (msg.type) {
            case MESSAGE_TYPES.GET_AUTH_STATUS:
              return {
                ok: true,
                hasToken: true,
                webOrigin: HIS_WEB_ORIGIN,
                signer: { isExpired: false },
              };
            case MESSAGE_TYPES.GET_COVER_SHEET_STATUS:
            case MESSAGE_TYPES.GET_REFERRAL_STATUS:
              return { ok: true, data: {} };
            case MESSAGE_TYPES.GET_CONSULTATION_STATUS:
              return { ok: true, data: { hasConsultations: false, hasUnsignedExtract: false } };
            case MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE:
              return getPreopPipelineState(msg, { storage });
            case MESSAGE_TYPES.RUN_PREOP_CARE_LEVEL2: {
              const out = await runPreopCareLevel2(msg, { storage, fetchImpl: env.fetchImpl });
              lastCareResponse = out;
              return out;
            }
            case MESSAGE_TYPES.RUN_PREOP_MEDICINE: {
              const out = await runPreopMedicine(msg, { storage, fetchImpl: env.fetchImpl });
              lastMedResponse = out;
              return out;
            }
            case MESSAGE_TYPES.RUN_PREOP_MEAL:
              return runPreopMeal(msg, { storage, fetchImpl: env.fetchImpl });
            default:
              return { ok: true };
          }
        });

        if (surface === "popup") {
          const popupFixture = createPopupDomFixture();
          const app = await initPopupApp({
            doc: popupFixture.doc,
            win: popupFixture.win,
            runtime: hub.runtime,
            storage,
            storageOnChanged: storage.storageOnChanged,
            tabs: {
              async query() {
                return [
                  {
                    id: 1,
                    url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/${patientId}`,
                  },
                ];
              },
            },
          });
          app.setActiveTab("consultation", { userInitiated: true });
          await flushMicrotasks();

          popupFixture.els["preop-care-btn"].click();
          await flushMicrotasks();
          const careHtmlSnapshot = {
            className: popupFixture.els["preop-status"].querySelector(".status-box")?.className,
            text: popupFixture.els["preop-status"].textContent,
          };

          if (blankChart) {
            assert.equal(popupFixture.win.getReloadCount(), 0);
            popupFixture.win.dispatchEvent({ type: "pagehide" });
            return { careHtmlSnapshot, lastCareResponse };
          }

          await writePreopSessionState(
            {
              apiOrigin: HIS_API_ORIGIN,
              patientId,
              signerNhanVienId: 4586,
              state: {
                stage: PREOP_STAGES.ENEMA_ORDERED,
                toDieuTriId: 1286960,
                thoiGianYLenh: "2026-12-06 10:50:00",
              },
            },
            storage
          );
          const updatedState = (await getPreopPipelineState({ nbDotDieuTriId: patientId }, { storage }))
            .pipelineState;
          for (const fn of hub.listeners) {
            fn({
              type: MESSAGE_TYPES.PREOP_PIPELINE_UPDATED,
              apiOrigin: HIS_API_ORIGIN,
              patientId,
              signerNhanVienId: 4586,
              pipelineState: updatedState,
            });
          }
          await flushMicrotasks();
          popupFixture.els["preop-medicine-btn"].click();
          await flushMicrotasks();
          const medHtmlSnapshot = {
            className: popupFixture.els["preop-status"].querySelector(".status-box")?.className,
            text: popupFixture.els["preop-status"].textContent,
          };

          assert.equal(popupFixture.win.getReloadCount(), 0);
          popupFixture.win.dispatchEvent({ type: "pagehide" });
          return { careHtmlSnapshot, medHtmlSnapshot, lastCareResponse, lastMedResponse };
        }

        const { doc, win } = createDomEnv(
          `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/${patientId}`
        );
        const destroyWidget = initContentApp({
          doc,
          win,
          runtime: hub.runtime,
          storage,
          storageOnChanged: storage.storageOnChanged,
        });
        await flushMicrotasks();

        const sr = doc.getElementById("his-surgery-helper-root").shadowRoot;
        sr.querySelector(".fab-launcher-btn").click();
        sr.querySelector(".fab-consult-btn").click();
        await flushMicrotasks();

        sr.querySelector(".preop-care-btn").click();
        await flushMicrotasks();
        const wStatusSlot = sr.querySelector(".preop-status-slot");
        const careHtmlSnapshot = {
          className: wStatusSlot.querySelector(".status-box")?.className,
          text: wStatusSlot.textContent,
        };

        if (blankChart) {
          assert.equal(win.getReloadCount(), 0);
          destroyWidget();
          return { careHtmlSnapshot, lastCareResponse };
        }

        await writePreopSessionState(
          {
            apiOrigin: HIS_API_ORIGIN,
            patientId,
            signerNhanVienId: 4586,
            state: {
              stage: PREOP_STAGES.ENEMA_ORDERED,
              toDieuTriId: 1286960,
              thoiGianYLenh: "2026-12-06 10:50:00",
            },
          },
          storage
        );
        // Simulate PREOP_PIPELINE_UPDATED sync to unlock Medicine button
        for (const fn of hub.listeners) {
          fn({
            type: MESSAGE_TYPES.PREOP_PIPELINE_UPDATED,
            apiOrigin: HIS_API_ORIGIN,
            patientId,
            signerNhanVienId: 4586,
            pipelineState: (await getPreopPipelineState({ nbDotDieuTriId: patientId }, { storage }))
              .pipelineState,
          });
        }
        await flushMicrotasks();

        sr.querySelector(".preop-medicine-btn").click();
        await flushMicrotasks();
        const medHtmlSnapshot = {
          className: wStatusSlot.querySelector(".status-box")?.className,
          text: wStatusSlot.textContent,
        };

        assert.equal(win.getReloadCount(), 0);
        destroyWidget();
        return { careHtmlSnapshot, medHtmlSnapshot, lastCareResponse, lastMedResponse };
      }

      const popupWarn = await runUiScenario("popup", { blankChart: false });
      const widgetWarn = await runUiScenario("widget", { blankChart: false });
      assert.deepEqual(popupWarn.careHtmlSnapshot, widgetWarn.careHtmlSnapshot);
      assert.equal(popupWarn.careHtmlSnapshot.className, "status-box status-warning");
      assert.match(
        popupWarn.careHtmlSnapshot.text,
        /Đã tạo Chăm sóc cấp 2 \(Tờ #1286960\) — tiếp theo: Thụt tháo \(lưu ý\):/
      );
      assert.match(popupWarn.careHtmlSnapshot.text, /CĐ vào viện \(S12\.90\)/);

      assert.deepEqual(popupWarn.medHtmlSnapshot, widgetWarn.medHtmlSnapshot);
      assert.equal(popupWarn.medHtmlSnapshot.className, "status-box status-warning");
      assert.match(
        popupWarn.medHtmlSnapshot.text,
        /Đã kê thuốc thay thế \(Agatop hết kho → Stiprol\) & ký P088:/
      );
      assert.match(popupWarn.medHtmlSnapshot.text, /Stiprol - 6\.75g\/9g/);
      assert.match(popupWarn.medHtmlSnapshot.text, /tự bổ sung CĐ vào viện \(S12\.90\)/);

      const serialized = JSON.stringify({
        care: popupWarn.lastCareResponse,
        med: popupWarn.lastMedResponse,
      });
      assert.equal(serialized.includes(fakeJwt), false);
      assert.equal(serialized.includes("Bearer "), false);

      const popupErr = await runUiScenario("popup", { blankChart: true });
      const widgetErr = await runUiScenario("widget", { blankChart: true });
      assert.deepEqual(popupErr.careHtmlSnapshot, widgetErr.careHtmlSnapshot);
      assert.equal(popupErr.careHtmlSnapshot.className, "status-box status-error");
      assert.equal(popupErr.careHtmlSnapshot.text, PREOP_MISSING_DIAGNOSIS_MESSAGE);
    });
  });
});
