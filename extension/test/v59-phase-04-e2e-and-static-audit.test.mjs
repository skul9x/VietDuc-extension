import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  CONFLICT_CHOICES,
  DEFAULT_DISCHARGE_SETTINGS,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PREOP_CARE_PROGRESS_BY_CASE,
  PREOP_STAGES,
  TEMPLATE_CASES,
  TREATMENT_SHEET_REPORT_ID,
} from "../src/shared/constants.js";
import { buildPreopDateOptions } from "../src/shared/preop-domain.js";
import { createMessageHandler, writeBearerToken } from "../src/background/his-api-service.js";
import { writePreopSessionState } from "../src/background/preop-service.js";
import { initContentApp } from "../src/content/content-main.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(EXTENSION_ROOT, "..");
const PREOP_FIXTURE_DIR = resolve(__dirname, "fixtures", "preop-597314");
const STIPROL_FIXTURE_DIR = resolve(__dirname, "fixtures", "stiprol-594809");
const V58_FIXTURE_DIR = resolve(__dirname, "fixtures", "preop-diagnosis-fallback");

const FIXED_LOCAL_NOW = new Date(2026, 11, 6, 9, 30, 0);
const FIXED_NOW_MS = new Date("2026-12-06T09:30:00+07:00").getTime();

const flushMicrotasks = async (cycles = 16) => {
  for (let i = 0; i < cycles; i += 1) {
    await Promise.resolve();
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
};

function loadJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function createJsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function createFakeJwt(claims = {}) {
  const header = toBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const expSeconds = Math.floor(FIXED_NOW_MS / 1000) + 3600;
  const payload = toBase64Url(
    JSON.stringify({
      id: 4586,
      nhanVienId: 4586,
      user_name: "VD01244",
      full_name: "Bác sĩ Kiểm thử",
      exp: expSeconds,
      ...claims,
    })
  );
  return `${header}.${payload}.fakesig_test_only`;
}

function createTrackedStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  const listeners = new Set();

  const storageOnChanged = {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
  };

  const storage = {
    async get(keys) {
      if (keys == null) return Object.fromEntries(store.entries());
      const list = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
      const out = {};
      for (const k of list) {
        if (store.has(k)) out[k] = structuredClone(store.get(k));
      }
      return out;
    },
    async set(patch) {
      const changes = {};
      for (const [k, v] of Object.entries(patch ?? {})) {
        const oldValue = store.has(k) ? structuredClone(store.get(k)) : undefined;
        store.set(k, structuredClone(v));
        changes[k] = { oldValue, newValue: structuredClone(v) };
      }
      for (const fn of [...listeners]) {
        fn(changes, "local");
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      const changes = {};
      for (const k of list) {
        if (store.has(k)) {
          const oldValue = structuredClone(store.get(k));
          store.delete(k);
          changes[k] = { oldValue, newValue: undefined };
        }
      }
      if (Object.keys(changes).length > 0) {
        for (const fn of [...listeners]) {
          fn(changes, "local");
        }
      }
    },
  };

  return { store, storage, storageOnChanged };
}

function createDomEnv(initialUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314`) {
  function createEl(tagName) {
    const tag = String(tagName || "div").toUpperCase();
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    let parentNode = null;
    let textContentValue = "";
    let hiddenValue = false;
    let disabledValue = false;
    let classNameValue = "";
    let valueValue = "";
    let idValue = "";

    function matchesSingle(el, sel) {
      const s = sel.trim();
      if (!s) return false;
      if (s.startsWith("#")) return el.id === s.slice(1);
      if (s.startsWith(".")) return el.className.split(/\s+/).includes(s.slice(1));
      const attrMatch = s.match(/^\[([a-zA-Z0-9_-]+)=["']([^"']+)["']\]$/);
      if (attrMatch) return el.getAttribute(attrMatch[1]) === attrMatch[2];
      return el.tagName.toLowerCase() === s.toLowerCase();
    }

    function matchesSelector(el, sel) {
      return sel
        .split(",")
        .map((p) => p.trim())
        .some((p) => matchesSingle(el, p));
    }

    const el = {
      tagName: tag,
      nodeType: 1,
      style: {},
      get id() {
        return idValue;
      },
      set id(v) {
        idValue = String(v ?? "");
        attrs.set("id", idValue);
      },
      get className() {
        return classNameValue;
      },
      set className(v) {
        classNameValue = String(v ?? "");
      },
      classList: {
        add(...names) {
          const set = new Set(classNameValue.split(/\s+/).filter(Boolean));
          for (const n of names) set.add(n);
          classNameValue = [...set].join(" ");
        },
        remove(...names) {
          const rm = new Set(names);
          classNameValue = classNameValue
            .split(/\s+/)
            .filter((n) => n && !rm.has(n))
            .join(" ");
        },
        contains(name) {
          return classNameValue.split(/\s+/).includes(name);
        },
      },
      get hidden() {
        return hiddenValue;
      },
      set hidden(v) {
        hiddenValue = Boolean(v);
      },
      get disabled() {
        return disabledValue;
      },
      set disabled(v) {
        disabledValue = Boolean(v);
      },
      get value() {
        if (tag === "SELECT" && !valueValue && children.length > 0) {
          return children[0].value ?? "";
        }
        return valueValue;
      },
      set value(v) {
        valueValue = String(v ?? "");
      },
      get textContent() {
        if (children.length > 0) {
          return children.map((c) => c.textContent).join("");
        }
        return textContentValue;
      },
      set textContent(v) {
        textContentValue = v == null ? "" : String(v);
        children.length = 0;
      },
      get parentNode() {
        return parentNode;
      },
      get children() {
        return children;
      },
      get options() {
        return children;
      },
      appendChild(child) {
        if (child?.nodeType === 11 && Array.isArray(child.children)) {
          for (const c of child.children) {
            c._setParent?.(el);
            children.push(c);
          }
          child.children.length = 0;
          return child;
        }
        child?._setParent?.(el);
        children.push(child);
        return child;
      },
      replaceChildren(...nodes) {
        children.length = 0;
        for (const n of nodes) el.appendChild(n);
      },
      remove() {
        if (parentNode && Array.isArray(parentNode.children)) {
          const idx = parentNode.children.indexOf(el);
          if (idx !== -1) parentNode.children.splice(idx, 1);
          parentNode = null;
        }
      },
      _setParent(p) {
        parentNode = p;
      },
      setAttribute(name, val) {
        const sVal = String(val ?? "");
        attrs.set(name, sVal);
        if (name === "id") idValue = sVal;
        if (name === "class") classNameValue = sVal;
      },
      getAttribute(name) {
        if (name === "id") return idValue || null;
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
      dispatchEvent(event) {
        const ev = event && typeof event === "object" ? event : { type: String(event) };
        ev.target = ev.target ?? el;
        ev.currentTarget = el;
        ev.defaultPrevented = Boolean(ev.defaultPrevented);
        ev.preventDefault = () => {
          ev.defaultPrevented = true;
        };
        ev.stopPropagation = () => {};
        for (const fn of [...(listeners.get(ev.type) ?? [])]) {
          fn(ev);
        }
        return ev;
      },
      click() {
        if (disabledValue) return;
        el.dispatchEvent({ type: "click" });
      },
      focus() {
        doc.activeElement = el;
      },
      querySelector(selector) {
        return el.querySelectorAll(selector)[0] ?? null;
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

  const body = createEl("body");
  const documentElement = createEl("html");
  const winListeners = new Map();
  const navListeners = new Map();
  let reloadCount = 0;

  const doc = {
    body,
    documentElement,
    activeElement: null,
    createElement: (tag) => createEl(tag),
    createDocumentFragment: () => ({ nodeType: 11, children: [], appendChild(c) { this.children.push(c); return c; } }),
    getElementById(id) {
      return body.querySelector(`#${id}`);
    },
    querySelector(sel) {
      return body.querySelector(sel);
    },
    querySelectorAll(sel) {
      return body.querySelectorAll(sel);
    },
    addEventListener() {},
    removeEventListener() {},
  };

  const win = {
    isSecureContext: false,
    location: {
      href: initialUrl,
      reload() {
        reloadCount += 1;
      },
      assign() {},
    },
    navigation: {
      addEventListener(type, fn) {
        if (!navListeners.has(type)) navListeners.set(type, new Set());
        navListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        navListeners.get(type)?.delete(fn);
      },
    },
    history: {
      pushState: (_s, _t, nextUrl) => {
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
    dispatchEvent(ev) {
      for (const fn of [...(winListeners.get(ev.type) ?? [])]) {
        fn(ev);
      }
    },
    open: () => null,
    getReloadCount: () => reloadCount,
    getWinListeners: () => winListeners,
    getNavListeners: () => navListeners,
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
  const authErrorBanner = addEl("div", "auth-error-banner", "auth-error-banner", "", { hidden: true, attrs: { role: "alert" } });
  authErrorBanner.appendChild(addEl("span", "auth-error-text", "auth-error-text"));

  const patientAddressSection = addEl("section", "patient-address-section", "patient-address-section");
  patientAddressSection.appendChild(addEl("button", "copy-address-btn", "address-copy-btn", "Copy", { disabled: true }));
  patientAddressSection.appendChild(addEl("div", "patient-address-value", "patient-address-value field-muted", "Chưa tải địa chỉ"));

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
  careDateRow.appendChild(addEl("select", "preop-care-date-select", "select-input preop-date-select"));

  const careActionRow = addEl("div", "", "preop-row preop-care-action-row");
  const caseToggle = addEl("div", "", "template-toggle preop-case-toggle");
  caseToggle.appendChild(addEl("button", "preop-case-lung-btn", "toggle-btn toggle-btn-active preop-case-lung-btn", "Mổ lưng", { attrs: { "aria-pressed": "true", "data-preop-case": "lung" } }));
  caseToggle.appendChild(addEl("button", "preop-case-co-btn", "toggle-btn preop-case-co-btn", "Mổ cổ", { attrs: { "aria-pressed": "false", "data-preop-case": "co" } }));
  careActionRow.appendChild(caseToggle);
  careActionRow.appendChild(addEl("button", "preop-care-btn", "btn btn-primary preop-btn preop-care-btn", "Chăm sóc cấp 2", { disabled: true }));

  const pairRow = addEl("div", "", "preop-pair-actions");
  pairRow.appendChild(addEl("button", "preop-enema-btn", "btn btn-secondary preop-btn preop-enema-btn", "Thụt tháo", { disabled: true }));
  pairRow.appendChild(addEl("button", "preop-medicine-btn", "btn btn-secondary preop-btn preop-medicine-btn", "Thuốc cbm cs", { disabled: true }));

  const cementGroup = addEl("div", "", "preop-cement-group");
  cementGroup.appendChild(addEl("button", "preop-cement-btn", "btn btn-cement preop-btn preop-cement-btn", "CBM Bơm xi măng", { disabled: true, attrs: { "aria-describedby": "preop-cement-note" } }));
  cementGroup.appendChild(addEl("div", "preop-cement-note", "helper-label preop-cement-note", "Không thụt tháo · Không Agatop/Stiprol"));

  const mealRow = addEl("div", "", "preop-row preop-meal-row");
  mealRow.appendChild(addEl("select", "preop-meal-date-select", "select-input preop-date-select"));
  mealRow.appendChild(addEl("button", "preop-meal-btn", "btn btn-secondary preop-btn preop-meal-btn", "Suất ăn", { disabled: true }));

  const preopStatus = addEl("div", "preop-status", "status-slot preop-status-slot", "", { hidden: true, attrs: { role: "status", "aria-live": "polite" } });

  preopSection.appendChild(preopHeader);
  preopSection.appendChild(careDateRow);
  preopSection.appendChild(careActionRow);
  preopSection.appendChild(pairRow);
  preopSection.appendChild(cementGroup);
  preopSection.appendChild(mealRow);
  preopSection.appendChild(preopStatus);
  panelConsultation.appendChild(preopSection);

  const consultAutofillSection = addEl("section", "consultation-autofill-section", "consultation-section");
  consultAutofillSection.appendChild(addEl("button", "consult-autofill-btn", "btn btn-primary", "Điền thông tin Hội chẩn", { disabled: true }));
  consultAutofillSection.appendChild(addEl("div", "consult-autofill-status", "status-slot", "", { hidden: true }));
  panelConsultation.appendChild(consultAutofillSection);

  mainView.appendChild(authErrorBanner);
  mainView.appendChild(patientAddressSection);
  mainView.appendChild(tabList);
  mainView.appendChild(panelDischarge);
  mainView.appendChild(panelConsultation);
  doc.body.appendChild(mainView);

  return {
    doc,
    win,
    els: Object.fromEntries(byId.entries()),
  };
}

function createCementReplayServer({
  patientId = "597314",
  scenario = "standard",
  seduxenStock = 4173,
  preExistingCementDrugs = [],
} = {}) {
  const fPatient = loadJson(resolve(PREOP_FIXTURE_DIR, "nb-dot-dieu-tri-597314.json"));
  const fNoiTruStandard = loadJson(resolve(PREOP_FIXTURE_DIR, "nb-dot-dieu-tri-noi-tru-597314.json"));
  const fNoiTruAdmission = loadJson(resolve(V58_FIXTURE_DIR, "noi-tru-admission-only.json"));
  const fVitals = loadJson(resolve(PREOP_FIXTURE_DIR, "nb-chi-so-song-597314.json"));
  const fCreateSheet = loadJson(resolve(PREOP_FIXTURE_DIR, "nb-to-dieu-tri-create-1281905.json"));
  const fQuay = loadJson(resolve(PREOP_FIXTURE_DIR, "dm-quay-tiep-don.json"));
  const fKho = loadJson(resolve(PREOP_FIXTURE_DIR, "kho-thiet-lap-chon-kho.json"));
  const fTonKho = loadJson(resolve(STIPROL_FIXTURE_DIR, "kho-ton-kho-21605.json"));
  const fEditor = loadJson(resolve(PREOP_FIXTURE_DIR, "nb-to-dieu-tri-editor-1281905.json"));
  const fPhieuBefore = loadJson(resolve(PREOP_FIXTURE_DIR, "phieu-in-597314-007-before.json"));
  const fPhieuAfter = loadJson(resolve(PREOP_FIXTURE_DIR, "phieu-in-597314-007-after.json"));
  const fMealCat = loadJson(resolve(PREOP_FIXTURE_DIR, "dm-dv-ky-thuat-pt00.json"));

  const state = {
    careSheetId: scenario === "admission_only" ? 1291001 : 1281905,
    mealSheetId: scenario === "admission_only" ? 1291010 : 1281923,
    seduxenStock,
    orderedDrugs: structuredClone(preExistingCementDrugs),
    orderedMeals: [],
    deptHeadAgreed: false,
    signedSheets: new Set(),
    careSheetsCreatedCount: 0,
  };

  const requests = [];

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
      const cloned = structuredClone(
        scenario === "admission_only" ? fNoiTruAdmission : fNoiTruStandard
      );
      cloned.data.id = Number(patientId);
      return createJsonResponse(cloned);
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-chi-so-song") {
      return createJsonResponse(fVitals);
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-to-dieu-tri/tong-hop") {
      if (scenario === "admission_only") {
        return createJsonResponse({ code: 0, data: [] });
      }
      return createJsonResponse({
        code: 0,
        data: [
          {
            id: 1281796,
            khoaChiDinhId: 180,
            thoiGianYLenh: "2026-12-03 10:00:00",
            dsCdChinh: fNoiTruStandard.data.dsCdChinh,
            dsCdKemTheo: fNoiTruStandard.data.dsCdKemTheo ?? [],
            moTa: fNoiTruStandard.data.cdChinh,
          },
        ],
      });
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri") {
      return createJsonResponse({ code: 0, data: true });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-to-dieu-tri") {
      const isMeal = body?.dienBienBenh === "suất ăn";
      if (!isMeal) {
        state.careSheetsCreatedCount += 1;
      }
      const cloned = structuredClone(fCreateSheet);
      cloned.data.id = isMeal ? state.mealSheetId : state.careSheetId;
      cloned.data.nbDotDieuTriId = Number(patientId);
      cloned.data.dienBienBenh = body?.dienBienBenh ?? cloned.data.dienBienBenh;
      cloned.data.thoiGianYLenh = body?.thoiGianYLenh ?? cloned.data.thoiGianYLenh;
      return createJsonResponse(cloned);
    }
    if (method === "GET" && pathname === "/api/his/v1/kho-thiet-lap-chon-kho/theo-tai-khoan") {
      return createJsonResponse(fKho);
    }
    if (method === "PUT" && pathname === "/api/his/v1/kho-ton-kho/tong-hop") {
      const cloned = structuredClone(fTonKho);
      for (const item of cloned.data) {
        if (item.dichVuId === 46074) {
          item.soLuongKhaDung = state.seduxenStock;
        }
      }
      return createJsonResponse(cloned);
    }
    if (method === "GET" && pathname === "/api/his/v1/dm-quay-tiep-don/theo-tai-khoan") {
      return createJsonResponse(fQuay);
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
      const created = body.map((item, idx) => {
        const lineId = 20630000 + state.orderedDrugs.length + idx;
        state.orderedDrugs.push({
          id: lineId,
          dichVuId: item.nbDichVu.dichVuId,
          maDichVu: item.nbDichVu.dichVuId === 46074 ? "26.13101.4" : "UNKNOWN",
          tenDichVu: item.nbDichVu.dichVuId === 46074 ? "Seduxen" : "Thuốc",
          soLuong: item.nbDichVu.soLuong,
        });
        return { code: 0, id: lineId };
      });
      return createJsonResponse({ code: 0, data: created });
    }
    if (method === "DELETE" && pathname.startsWith("/api/his/v1/nb-dv-thuoc")) {
      throw new Error(`Unexpected DELETE on ${pathname}`);
    }
    if (method === "GET" && pathname === "/api/his/v1/dm-dv-ky-thuat/tong-hop") {
      if (parsedUrl.searchParams.get("timKiem") === "pt00") {
        return createJsonResponse(fMealCat);
      }
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-dv-suat-an/tong-hop") {
      return createJsonResponse({ code: 0, data: state.orderedMeals });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-suat-an/tinh-tien") {
      return createJsonResponse({
        code: 0,
        data: body.map(() => ({ code: 0, nbDichVu: { giaBaoHiem: 35000, giaKhongBaoHiem: 35000 } })),
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-suat-an") {
      for (const item of body) {
        state.orderedMeals.push({
          id: 8800 + state.orderedMeals.length,
          dichVuId: item.nbDichVu.dichVuId,
          thoiGianThucHien: item.nbDichVu.thoiGianThucHien,
        });
      }
      return createJsonResponse({ code: 0, data: [{ code: 0, id: 8801 }] });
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
          dsCdKemTheo: scenario === "admission_only" ? [{ id: 15528, ma: "V27.1", ten: "Tai nạn" }] : [],
        },
      });
    }
    if (method === "PATCH" && pathname === "/api/his/v1/nb-to-dieu-tri") {
      return createJsonResponse({ code: 0, data: body });
    }
    if (method === "PATCH" && pathname.startsWith("/api/his/v1/nb-to-dieu-tri/")) {
      state.deptHeadAgreed = true;
      return createJsonResponse({ code: 0, data: { id: Number(pathname.split("/").pop()), yKienTruongKhoa: "Đồng ý" } });
    }
    if (method === "PUT" && pathname === "/api/his/v1/nb-dich-vu/stt-hien-thi") {
      return createJsonResponse({ code: 0, data: body });
    }
    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/phieu-in/${patientId}`) {
      const sheetId = parsedUrl.searchParams.get("chiDinhTuDichVuId") || String(state.careSheetId);
      const isSigned = state.signedSheets.has(Number(sheetId));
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
        cloned.data.dsToDieuTri[0].nbDotDieuTriId = Number(patientId);
        cloned.data.dsToDieuTri[0].yKienTruongKhoa = state.deptHeadAgreed ? "Đồng ý" : null;
        cloned.data.dsToDieuTri[0].dsThuoc = state.orderedDrugs.map((d) => ({
          id: d.id,
          dichVuId: d.dichVuId,
          maDichVu: d.maDichVu,
          tenDichVu: d.tenDichVu,
          soLuong: d.soLuong ?? 1,
        }));
      }
      return createJsonResponse(cloned);
    }
    if (method === "POST" && pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
      if (body?.soPhieu) {
        state.signedSheets.add(Number(body.soPhieu));
      }
      return createJsonResponse({ code: 0, data: { lichSuKyId: 990001 } });
    }

    return createJsonResponse({ code: 0, data: [] });
  };

  return { state, requests, fetchImpl };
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

describe("v5.9 Phase 04: Dual-Origin Cement E2E Replay, Headless Autofill E2E & Static Security Audit", () => {
  it("1. Dual-Origin Cement Replay (:2320/:2301 & https://his.vduh.org): IDLE/CARE_CREATED/OOS flows, warnings, diagnosis fallback, 4-button lock & independent Suất ăn", async () => {
    // 1A. LAN (:2320 -> :2301): Fresh IDLE -> Mổ cổ + future dateKey -> skips Enema & Agatop/Stiprol -> locks 4 CBM buttons -> Suất ăn stays independent
    {
      const server = createCementReplayServer({ patientId: "597314", scenario: "standard" });
      const { storage: sessionStorage } = createTrackedStorage();
      const { storage: localStorage, storageOnChanged } = createTrackedStorage({
        defaultDischargeSettings: DEFAULT_DISCHARGE_SETTINGS,
      });
      await writeBearerToken(sessionStorage, createFakeJwt(), HIS_API_ORIGIN);

      const broadcasts = [];
      let tabSendCount = 0;
      const popupListeners = new Set();

      const handler = createMessageHandler({
        fetchImpl: server.fetchImpl,
        storage: sessionStorage,
        settingsStorage: localStorage,
        runtimeId: "ext-v59-phase04",
        nowDate: FIXED_LOCAL_NOW,
        nowMs: FIXED_NOW_MS,
        tabs: {
          async sendMessage() {
            tabSendCount += 1;
          },
        },
        runtime: {
          async sendMessage(msg) {
            broadcasts.push(structuredClone(msg));
            for (const fn of [...popupListeners]) {
              fn(msg, { id: "ext-v59-phase04" }, () => {});
            }
          },
        },
      });

      const makePopupRuntime = () => ({
        id: "ext-v59-phase04",
        onMessage: {
          addListener(fn) {
            popupListeners.add(fn);
          },
          removeListener(fn) {
            popupListeners.delete(fn);
          },
        },
        async sendMessage(msg) {
          return await new Promise((resolveResponse) => {
            handler(
              msg,
              { id: "ext-v59-phase04", url: "chrome-extension://ext-v59-phase04/popup.html" },
              resolveResponse
            );
          });
        },
      });

      const popup = createPopupDomFixture();
      await initPopupApp({
        doc: popup.doc,
        win: popup.win,
        runtime: makePopupRuntime(),
        storage: localStorage,
        storageOnChanged,
        tabs: {
          async query() {
            return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314` }];
          },
        },
        nowDate: FIXED_LOCAL_NOW,
      });
      popup.els["tab-consultation"].click();
      await flushMicrotasks();

      const tomorrowKey = buildPreopDateOptions(FIXED_LOCAL_NOW)[1].dateKey;
      popup.els["preop-case-co-btn"].click();
      popup.els["preop-care-date-select"].value = "1";
      popup.els["preop-care-date-select"].dispatchEvent({ type: "change" });

      assert.equal(popup.els["preop-cement-btn"].disabled, false);
      assert.equal(popup.els["preop-cement-btn"].textContent, "CBM Bơm xi măng");
      popup.els["preop-cement-btn"].click();
      await flushMicrotasks();

      // Verifies exact network sequence & zero Enema / Agatop / Stiprol calls
      assert.equal(server.requests.every((r) => r.origin === HIS_API_ORIGIN), true);
      assert.equal(server.state.careSheetsCreatedCount, 1);
      const carePost = server.requests.find((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-to-dieu-tri");
      assert.equal(carePost.body.thoiGianYLenh.startsWith(tomorrowKey), true);
      assert.equal(carePost.body.dienBienBenh, PREOP_CARE_PROGRESS_BY_CASE[TEMPLATE_CASES.CO]);

      assert.equal(server.requests.some((r) => r.pathname.includes("nb-dv-cdha-tdcn-pt-tt")), false, "Must issue 0 Enema order requests");
      assert.equal(server.requests.some((r) => r.searchParams.get("timKiem") === "09090090"), false, "Must issue 0 Enema catalog searches");
      assert.equal(server.requests.some((r) => r.body?.timKiem === "stip"), false, "Must issue 0 Stiprol lookups");
      assert.equal(server.requests.some((r) => r.pathname.includes("46119")), false, "Must issue 0 Stiprol detail calls");

      const drugCreates = server.requests.filter((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-dv-thuoc");
      assert.equal(drugCreates.length, 1);
      assert.deepEqual(
        drugCreates[0].body.map((item) => item.nbDichVu.dichVuId),
        [46074]
      );

      assert.equal(server.requests.some((r) => r.method === "PATCH" && r.pathname === "/api/his/v1/nb-to-dieu-tri/1281905"), true);
      assert.equal(server.requests.some((r) => r.method === "PUT" && r.pathname === "/api/his/v1/nb-dich-vu/stt-hien-thi"), true);
      const p088Sign = server.requests.find((r) => r.method === "POST" && r.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky");
      assert.ok(p088Sign);
      assert.equal(p088Sign.body.baoCaoId, TREATMENT_SHEET_REPORT_ID);

      // Verifies runtime-only broadcast & 0 tabs.sendMessage
      assert.equal(tabSendCount, 0);
      assert.ok(broadcasts.some((m) => m.type === MESSAGE_TYPES.PREOP_PIPELINE_UPDATED && m.apiOrigin === HIS_API_ORIGIN));

      // Verifies all 4 CBM buttons lock cleanly & Suất ăn stays independent
      assert.match(popup.els["preop-stage-badge"].textContent, /Đã xong 3 bước CBM/);
      assert.equal(popup.els["preop-care-btn"].disabled, true);
      assert.equal(popup.els["preop-enema-btn"].disabled, true);
      assert.equal(popup.els["preop-medicine-btn"].disabled, true);
      assert.equal(popup.els["preop-cement-btn"].disabled, true);
      assert.equal(popup.els["preop-meal-btn"].disabled, false);

      popup.els["preop-meal-btn"].click();
      await flushMicrotasks();
      assert.equal(popup.els["preop-meal-btn"].disabled, true);
      assert.equal(server.state.orderedMeals.length, 1);
      assert.equal(popup.win.getReloadCount(), 0);
      popup.win.dispatchEvent({ type: "pagehide" });
    }

    // 1B. https://his.vduh.org: Mid-flow CARE_CREATED + v5.8 empty cdSoBo admission diagnosis fallback + non-destructive Agatop/Stiprol warning
    {
      const server = createCementReplayServer({
        patientId: "598101",
        scenario: "admission_only",
        preExistingCementDrugs: [
          { id: 81001, dichVuId: 46161, maDichVu: "26.13124.4", tenDichVu: "Agatop - 133ml", soLuong: 1 },
          { id: 81002, dichVuId: 46119, maDichVu: "26.13062.4", tenDichVu: "Stiprol - 6.75g/9g", soLuong: 1 },
        ],
      });
      const { storage: sessionStorage } = createTrackedStorage();
      const { storage: localStorage, storageOnChanged } = createTrackedStorage();
      await writeBearerToken(sessionStorage, createFakeJwt(), HIS_VDUH_API_ORIGIN);

      await writePreopSessionState(
        {
          apiOrigin: HIS_VDUH_API_ORIGIN,
          patientId: "598101",
          signerNhanVienId: 4586,
          state: {
            stage: PREOP_STAGES.CARE_CREATED,
            toDieuTriId: 1291001,
            thoiGianYLenh: "2026-12-06 09:30:00",
            templateCase: TEMPLATE_CASES.LUNG,
            diagnosisFallbackSource: "admission",
            diagnosisFallbackCode: "S12.90",
          },
        },
        sessionStorage
      );

      const handler = createMessageHandler({
        fetchImpl: server.fetchImpl,
        storage: sessionStorage,
        settingsStorage: localStorage,
        runtimeId: "ext-v59-phase04",
        nowDate: FIXED_LOCAL_NOW,
        nowMs: FIXED_NOW_MS,
        runtime: { async sendMessage() {} },
      });

      const vduhPopup = createPopupDomFixture();
      await initPopupApp({
        doc: vduhPopup.doc,
        win: vduhPopup.win,
        runtime: {
          id: "ext-v59-phase04",
          onMessage: { addListener() {}, removeListener() {} },
          async sendMessage(msg) {
            return await new Promise((resolveResponse) => {
              handler(
                msg,
                { id: "ext-v59-phase04", url: "chrome-extension://ext-v59-phase04/popup.html" },
                resolveResponse
              );
            });
          },
        },
        storage: localStorage,
        storageOnChanged,
        tabs: {
          async query() {
            return [{ id: 2, url: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/598101` }];
          },
        },
        nowDate: FIXED_LOCAL_NOW,
      });
      vduhPopup.els["tab-consultation"].click();
      await flushMicrotasks();

      // CARE_CREATED state allows mid-flow diversion to CBM Bơm xi măng
      assert.equal(vduhPopup.els["preop-cement-btn"].disabled, false);
      vduhPopup.els["preop-cement-btn"].click();
      await flushMicrotasks();

      assert.equal(server.requests.every((r) => r.origin === HIS_VDUH_API_ORIGIN), true);
      assert.equal(server.state.careSheetsCreatedCount, 0, "Must reuse existing CARE_CREATED toDieuTriId with 0 duplicate sheets");
      assert.equal(server.requests.some((r) => r.method === "DELETE"), false, "Must never delete pre-existing Agatop/Stiprol");

      const statusBox = vduhPopup.els["preop-status"].querySelector(".status-box");
      assert.ok(statusBox);
      assert.ok(statusBox.className.includes("status-warning"));
      assert.match(statusBox.textContent, /Agatop|Stiprol/);
      assert.equal(vduhPopup.els["preop-cement-btn"].disabled, true);
      assert.equal(vduhPopup.els["preop-care-btn"].disabled, true);
      assert.equal(vduhPopup.els["preop-enema-btn"].disabled, true);
      assert.equal(vduhPopup.els["preop-medicine-btn"].disabled, true);
      vduhPopup.win.dispatchEvent({ type: "pagehide" });
    }

    // 1C. OUT_OF_STOCK_ALL fail-closed + stock-return retry recovery
    {
      const server = createCementReplayServer({ patientId: "597314", seduxenStock: 0 });
      const { storage: sessionStorage } = createTrackedStorage();
      const { storage: localStorage, storageOnChanged } = createTrackedStorage();
      await writeBearerToken(sessionStorage, createFakeJwt(), HIS_API_ORIGIN);
      await writePreopSessionState(
        {
          apiOrigin: HIS_API_ORIGIN,
          patientId: "597314",
          signerNhanVienId: 4586,
          state: {
            stage: PREOP_STAGES.CARE_CREATED,
            toDieuTriId: 1281905,
            thoiGianYLenh: "2026-12-06 09:30:00",
            templateCase: TEMPLATE_CASES.LUNG,
          },
        },
        sessionStorage
      );

      const handler = createMessageHandler({
        fetchImpl: server.fetchImpl,
        storage: sessionStorage,
        settingsStorage: localStorage,
        runtimeId: "ext-v59-phase04",
        nowDate: FIXED_LOCAL_NOW,
        nowMs: FIXED_NOW_MS,
        runtime: { async sendMessage() {} },
      });

      const oosPopup = createPopupDomFixture();
      await initPopupApp({
        doc: oosPopup.doc,
        win: oosPopup.win,
        runtime: {
          id: "ext-v59-phase04",
          onMessage: { addListener() {}, removeListener() {} },
          async sendMessage(msg) {
            return await new Promise((resolveResponse) => {
              handler(msg, { id: "ext-v59-phase04", url: "chrome-extension://ext-v59-phase04/popup.html" }, resolveResponse);
            });
          },
        },
        storage: localStorage,
        storageOnChanged,
        tabs: {
          async query() {
            return [{ id: 3, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314` }];
          },
        },
        nowDate: FIXED_LOCAL_NOW,
      });
      oosPopup.els["tab-consultation"].click();
      await flushMicrotasks();

      oosPopup.els["preop-cement-btn"].click();
      await flushMicrotasks();

      assert.equal(server.requests.some((r) => r.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"), false);
      assert.equal(oosPopup.els["preop-cement-btn"].disabled, false, "Retry must stay enabled on OUT_OF_STOCK_ALL");
      assert.match(oosPopup.els["preop-status"].querySelector(".status-box").className, /status-error/);

      // Stock replenished -> retry succeeds
      server.state.seduxenStock = 500;
      oosPopup.els["preop-cement-btn"].click();
      await flushMicrotasks();
      assert.equal(server.requests.some((r) => r.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"), true);
      assert.equal(oosPopup.els["preop-cement-btn"].disabled, true);
      oosPopup.win.dispatchEvent({ type: "pagehide" });
    }
  });

  it("2. Headless Content Autofill E2E: 0 floating DOM/idle RPCs, Popup-triggered AUTOFILL_DISCHARGE (+ #his-discharge-conflict-root) & RUN_CONSULTATION_AUTOFILL_FROM_POPUP, and pagehide cleanup", async () => {
    const { doc, win } = createDomEnv(`${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh`);
    const { storage, storageOnChanged } = createTrackedStorage({
      defaultDischargeSettings: DEFAULT_DISCHARGE_SETTINGS,
    });

    const contentSent = [];
    const contentListeners = new Set();
    let mutationObserverConstructions = 0;
    const OrigMutationObserver = globalThis.MutationObserver;
    globalThis.MutationObserver = class TrackedMO {
      constructor() {
        mutationObserverConstructions += 1;
      }
      observe() {}
      disconnect() {}
    };

    try {
      const cleanupList = initContentApp({
        doc,
        win,
        runtime: {
          id: "ext-v59-phase04",
          onMessage: {
            addListener(fn) { contentListeners.add(fn); },
            removeListener(fn) { contentListeners.delete(fn); },
          },
          async sendMessage(msg) {
            contentSent.push(msg);
            return { ok: true };
          },
        },
        storage,
        storageOnChanged,
      });
      await flushMicrotasks();

      assert.equal(doc.getElementById("his-surgery-helper-root"), null);
      assert.equal(doc.getElementById("his-discharge-floating-root"), null);
      assert.equal(doc.querySelector(".his-widget-launcher"), null);
      assert.equal(doc.body.children.length, 0);
      assert.equal(mutationObserverConstructions, 0);
      assert.equal(contentSent.length, 0);
      cleanupList();
      assert.equal(contentListeners.size, 0);
    } finally {
      globalThis.MutationObserver = OrigMutationObserver;
    }

    // Patient detail page wired to Popup #autofill-btn (clean autofill + conflict modal #his-discharge-conflict-root)
    const pEnv = createDomEnv(`${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`);
    const listenersP = new Set();
    const dischargeModesUsed = [];
    let occupied = false;
    let closeModalRef = null;

    initContentApp({
      doc: pEnv.doc,
      win: pEnv.win,
      runtime: {
        id: "ext-v59-phase04",
        onMessage: {
          addListener(fn) { listenersP.add(fn); },
          removeListener(fn) { listenersP.delete(fn); },
        },
        async sendMessage() {
          return { ok: true };
        },
      },
      storage,
      storageOnChanged,
      loadDischargeModules: async () => ({
        AUTOFILL_MODES: { OVERWRITE_ALL: "overwrite_all", FILL_EMPTY_ONLY: "fill_empty_only" },
        inspectDischargeModalOccupancy: async () => ({
          ok: true,
          hasOccupiedFields: occupied,
          occupiedFields: occupied ? [{ key: "huongDieuTri", label: "Hướng điều trị", text: "Existing" }] : [],
        }),
        autofillDischargeModal: async ({ mode }) => {
          dischargeModesUsed.push(mode);
          return { ok: true, filledCount: 14, skippedCount: 0, warningCount: 0 };
        },
        showDischargeConflictModal: () => {
          const host = pEnv.doc.createElement("div");
          host.id = "his-discharge-conflict-root";
          pEnv.doc.body.appendChild(host);
          const promise = new Promise((resolveChoice) => {
            closeModalRef = (choice = CONFLICT_CHOICES.CANCEL) => {
              host.remove();
              resolveChoice(choice);
            };
          });
          return { host, promise, close: closeModalRef };
        },
      }),
    });

    const popup = createPopupDomFixture();
    await initPopupApp({
      doc: popup.doc,
      win: popup.win,
      runtime: {
        id: "ext-v59-phase04",
        onMessage: { addListener() {}, removeListener() {} },
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, signer: { isExpired: false, fullName: "BS Test" } };
          }
          if (msg.type === MESSAGE_TYPES.GET_LATEST_SURGERY) {
            return { ok: true, data: { chanDoan: "Xẹp đốt sống", tenDichVu: "Tạo hình thân đốt sống" } };
          }
          return { ok: true, data: {} };
        },
      },
      tabs: {
        async query() {
          return [{ id: 11, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
        },
        async sendMessage(_tabId, msg) {
          return await new Promise((resolveTab) => {
            const fn = [...listenersP][0];
            fn(msg, { id: "ext-v59-phase04" }, resolveTab);
          });
        },
      },
      storage,
      storageOnChanged,
    });
    await flushMicrotasks();

    // Clean run -> OVERWRITE_ALL silently
    popup.els["autofill-btn"].click();
    await flushMicrotasks();
    assert.deepEqual(dischargeModesUsed, ["overwrite_all"]);
    assert.match(popup.els["autofill-status"].textContent, /14 trường/);

    // Conflict run -> mounts #his-discharge-conflict-root, user chooses FILL_EMPTY_ONLY -> modal closes
    occupied = true;
    popup.els["autofill-btn"].click();
    await flushMicrotasks();
    assert.ok(pEnv.doc.getElementById("his-discharge-conflict-root"));
    closeModalRef(CONFLICT_CHOICES.FILL_EMPTY_ONLY);
    await flushMicrotasks();
    assert.equal(pEnv.doc.getElementById("his-discharge-conflict-root"), null);
    assert.deepEqual(dischargeModesUsed, ["overwrite_all", "fill_empty_only"]);

    // pagehide on HIS tab cleans up content listener cleanly
    pEnv.win.dispatchEvent({ type: "pagehide" });
    assert.equal(listenersP.size, 0);
    popup.win.dispatchEvent({ type: "pagehide" });

    // Consultation Autofill via Popup on https://his.vduh.org
    const cEnv = createDomEnv(`${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/134593`);
    const cListeners = new Set();
    let consultFilled = false;
    initContentApp({
      doc: cEnv.doc,
      win: cEnv.win,
      runtime: {
        id: "ext-v59-phase04",
        onMessage: {
          addListener(fn) { cListeners.add(fn); },
          removeListener(fn) { cListeners.delete(fn); },
        },
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT) {
            return { ok: true, data: { patientId: "587722" } };
          }
          if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_CONTEXT) {
            return { ok: true, data: { patientId: "587722", tenKhoaNb: "Khoa Phẫu thuật Cột sống" } };
          }
          return { ok: true, data: {} };
        },
      },
      storage,
      storageOnChanged,
      loadConsultationModules: async () => ({
        findConsultationContainer: () => ({ container: cEnv.doc.body }),
        autofillConsultationForm: async () => {
          consultFilled = true;
          return { ok: true, filledCount: 11, warningCount: 0 };
        },
        showDischargeConflictModal: () => ({ host: cEnv.doc.createElement("div"), promise: Promise.resolve(CONFLICT_CHOICES.OVERWRITE_ALL), close() {} }),
      }),
    });

    const cPopup = createPopupDomFixture();
    await initPopupApp({
      doc: cPopup.doc,
      win: cPopup.win,
      runtime: {
        id: "ext-v59-phase04",
        onMessage: { addListener() {}, removeListener() {} },
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, signer: { isExpired: false, fullName: "BS Test" } };
          }
          if (msg.type === MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT) {
            return { ok: true, data: { patientId: "587722" } };
          }
          return { ok: true, data: {} };
        },
      },
      tabs: {
        async query() {
          return [{ id: 12, url: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/134593` }];
        },
        async sendMessage(_tabId, msg) {
          return await new Promise((resolveTab) => {
            const fn = [...cListeners][0];
            fn(msg, { id: "ext-v59-phase04" }, resolveTab);
          });
        },
      },
      storage,
      storageOnChanged,
    });
    await flushMicrotasks();

    cPopup.els["consult-autofill-btn"].click();
    await flushMicrotasks();
    assert.equal(consultFilled, true);
    cEnv.win.dispatchEvent({ type: "pagehide" });
    assert.equal(cListeners.size, 0);
    cPopup.win.dispatchEvent({ type: "pagehide" });
  });

  it("3. Programmatic Static Security, Architecture & Hygiene Audit", async () => {
    const removedWidgetName = "floating" + "-widget.js";
    const removedRouterName = "spa" + "-router.js";
    const removedWidgetTest1 = "speed-dial" + "-phase-01-widget.test.mjs";
    const removedWidgetTest2 = "speed-dial" + "-phase-02-e2e-verification.test.mjs";

    // Deleted modules & obsolete widget test suites must not exist on disk
    assert.equal(existsSync(resolve(EXTENSION_ROOT, "src/content", removedWidgetName)), false);
    assert.equal(existsSync(resolve(EXTENSION_ROOT, "src/content", removedRouterName)), false);
    assert.equal(existsSync(resolve(EXTENSION_ROOT, "test", removedWidgetTest1)), false);
    assert.equal(existsSync(resolve(EXTENSION_ROOT, "test", removedWidgetTest2)), false);

    // clipboard.js must remain intact
    const clipboardPath = resolve(EXTENSION_ROOT, "src/content/clipboard.js");
    assert.equal(existsSync(clipboardPath), true);
    await import(pathToFileURL(clipboardPath).href);

    // package.json must have 0 runtime dependencies
    const pkg = loadJson(resolve(EXTENSION_ROOT, "package.json"));
    assert.equal(pkg.dependencies, undefined);

    // manifest.json minimal permissions, WAR, and popup CSP
    const manifest = loadJson(resolve(EXTENSION_ROOT, "manifest.json"));
    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, ["activeTab", "storage", "webRequest", "clipboardWrite"]);
    for (const forbiddenPerm of ["tabs", "scripting", "cookies", "debugger", "<all_urls>"]) {
      assert.equal(manifest.permissions.includes(forbiddenPerm), false);
    }
    assert.deepEqual(manifest.host_permissions, [
      `${HIS_WEB_ORIGIN}/*`,
      `${HIS_API_ORIGIN}/*`,
      `${HIS_VDUH_ORIGIN}/*`,
      `${HIS_VDUH_API_ORIGIN}/*`,
    ]);

    function globToRegex(glob) {
      return new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]+")}$`);
    }
    const warEntry = manifest.web_accessible_resources?.[0];
    assert.ok(warEntry);
    assert.deepEqual(warEntry.matches, [`${HIS_WEB_ORIGIN}/*`, `${HIS_VDUH_ORIGIN}/*`]);
    const warMatchers = (warEntry.resources ?? []).map(globToRegex);

    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    assert.match(popupHtml, /<script\s+type="module"\s+src="popup\.js"><\/script>/);
    assert.doesNotMatch(popupHtml, /<script(?![^>]*src=)[^>]*>/i);
    assert.doesNotMatch(popupHtml, /\son[a-z]+\s*=/i);

    // Zero dangling references to deleted modules across extension/src/, manifest.json, and imports/reads in extension/test/
    const removedImportRe = new RegExp(`(?:from|import|readFileSync)\\s*\\(?[^;\\n]*(?:${removedWidgetName.replace(".", "\\.")}|${removedRouterName.replace(".", "\\.")})`);
    for (const fullPath of walkFiles(EXTENSION_ROOT)) {
      const rel = fullPath.slice(EXTENSION_ROOT.length + 1).replace(/\\/g, "/");
      const text = readFileSync(fullPath, "utf8");
      if (rel.startsWith("src/") || rel === "manifest.json") {
        assert.equal(text.includes(removedWidgetName), false, `Dangling reference to deleted widget in ${rel}`);
        assert.equal(text.includes(removedRouterName), false, `Dangling reference to deleted router in ${rel}`);
      } else if (rel.startsWith("test/")) {
        assert.equal(removedImportRe.test(text), false, `Dangling import/read of deleted module in ${rel}`);
      }
      assert.equal(text.includes("eyJ" + "hbGciOi"), false, `Raw JWT found in ${fullPath}`);
    }

    // Security, WAR coverage, purity, innerHTML, .toISOString() & broadcast checks across src/
    const srcFiles = walkFiles(resolve(EXTENSION_ROOT, "src"));
    for (const fullPath of srcFiles) {
      const rel = posix.normalize(fullPath.slice(EXTENSION_ROOT.length + 1).replace(/\\/g, "/"));
      const code = readFileSync(fullPath, "utf8");
      const stripped = stripJsComments(code);

      if ((rel.startsWith("src/content/") || rel.startsWith("src/shared/")) && rel.endsWith(".js")) {
        assert.equal(warMatchers.some((re) => re.test(rel)), true, `${rel} must be covered by WAR`);
      }

      if (rel.endsWith(".js")) {
        assert.equal(/\beval\s*\(/.test(stripped), false, `Forbidden eval() in ${rel}`);
        assert.equal(/\bnew\s+Function\b/.test(stripped), false, `Forbidden new Function in ${rel}`);
        assert.equal(/\bdocument\.write\b/.test(stripped), false, `Forbidden document.write in ${rel}`);
        assert.equal(/insertAdjacentHTML|outerHTML/.test(stripped), false, `Forbidden HTML sink in ${rel}`);
        assert.equal(/addEventListener\(\s*["']unload["']/.test(stripped), false, `Deprecated unload in ${rel}`);
        assert.equal(code.includes("setAccessLevel"), false, `Forbidden setAccessLevel in ${rel}`);
        assert.equal(code.includes("TRUSTED_AND_UNTRUSTED_CONTEXTS"), false, `Forbidden context flag in ${rel}`);
        if (stripped.includes("innerHTML") && rel !== "src/content/discharge-autofill-engine.js") {
          assert.fail(`Unexpected innerHTML in ${rel}`);
        }
      }

      if (rel.startsWith("src/shared/") && rel.endsWith(".js")) {
        assert.equal(/\b(window|document)\b/.test(stripped), false, `DOM global leaked in ${rel}`);
        if (rel !== "src/shared/discharge-settings.js") {
          assert.equal(/\bchrome\./.test(stripped), false, `chrome.* leaked in pure module ${rel}`);
        }
      }
    }

    // No .toISOString() in preop-domain.js or preop-service.js + runtime-only broadcast
    const preopDomainCode = stripJsComments(readFileSync(resolve(EXTENSION_ROOT, "src/shared/preop-domain.js"), "utf8"));
    const preopServiceSrc = readFileSync(resolve(EXTENSION_ROOT, "src/background/preop-service.js"), "utf8");
    const preopServiceCode = stripJsComments(preopServiceSrc);
    assert.equal(preopDomainCode.includes(".toISOString"), false);
    assert.equal(preopServiceCode.includes(".toISOString"), false);
    const broadcastFn = preopServiceSrc.match(/export async function broadcastPreopPipelineUpdate[\s\S]*?\n\}/)?.[0] || "";
    assert.ok(broadcastFn.includes("runtimeApi.sendMessage"));
    assert.equal(broadcastFn.includes("tabs"), false);

    // Checklist file exists and covers both origins & key QA flows
    const checklistPath = resolve(REPO_ROOT, "docs/CHECKLIST-v59-cement-preop-and-popup-only.md");
    assert.equal(existsSync(checklistPath), true);
    const checklist = readFileSync(checklistPath, "utf8");
    assert.match(checklist, /10\.212\.1\.100:2320/);
    assert.match(checklist, /his\.vduh\.org/);
    assert.match(checklist, /CBM Bơm xi măng/);
    assert.match(checklist, /CARE_CREATED/);
    assert.match(checklist, /OUT_OF_STOCK_ALL/);
    assert.match(checklist, /#his-discharge-conflict-root/);
    assert.match(checklist, /clipboard\.js/);
  });
});
