import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PREOP_AGATOP_DRUG_CODE,
  PREOP_AGATOP_DRUG_ID,
  PREOP_CARE_PROGRESS_BY_CASE,
  PREOP_STAGES,
  PREOP_STIPROL_DRUG_CODE,
  PREOP_STIPROL_DRUG_ID,
  PREOP_STIPROL_ROUTE_ID,
  STORAGE_KEYS,
  TEMPLATE_CASES,
  TREATMENT_SHEET_REPORT_ID,
} from "../src/shared/constants.js";
import { buildPreopSessionKey } from "../src/shared/preop-domain.js";
import {
  clearBearerToken,
  createMessageHandler,
  getBearerTokenStorageKey,
  readBearerToken,
  writeBearerToken,
} from "../src/background/his-api-service.js";
import { initPopupApp } from "../src/popup/popup.js";
import { validateDistBundle } from "../scripts/build.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(EXTENSION_ROOT, "..");
const SRC_DIR = path.join(EXTENSION_ROOT, "src");
const DIST_DIR = path.join(EXTENSION_ROOT, "dist");
const FIXTURE_DIR = path.join(__dirname, "fixtures", "preop-597314");
const CHECKLIST_PATH = path.join(REPO_ROOT, "docs", "CHECKLIST-v520-remove-enema-service.md");

const FIXED_LOCAL_NOW = new Date(2026, 11, 29, 9, 15, 30);
const FIXED_NOW_MS = FIXED_LOCAL_NOW.getTime();
const SIGNER_ID = 4586;
const PATIENT_ID = "597314";
const CARE_SHEET_ID = 1281905;

const POPUP_EL_IDS = [
  "origin-chip",
  "auth-error-banner",
  "auth-error-text",
  "auth-error-guide-btn",
  "guide-open-btn",
  "guide-onboarding-banner",
  "guide-onboarding-open-btn",
  "guide-onboarding-dismiss-btn",
  "main-view",
  "settings-toggle-btn",
  "settings-section",
  "settings-back-btn",
  "tab-discharge",
  "tab-consultation",
  "panel-discharge",
  "panel-consultation",
  "case-lung-btn",
  "case-co-btn",
  "mode-ravien-btn",
  "mode-chuyentuyen-btn",
  "autofill-btn",
  "autofill-status",
  "patient-address-value",
  "copy-address-btn",
  "cover-sheet-badge",
  "cover-sheet-p478-badge",
  "cover-sheet-mucb-badge",
  "cover-sheet-signer",
  "cover-sheet-sign-btn",
  "cover-sheet-status",
  "referral-section",
  "referral-title",
  "referral-badge",
  "referral-p036-badge",
  "referral-p060-badge",
  "referral-p1324-badge",
  "referral-p025-badge",
  "referral-p054-badge",
  "referral-info",
  "discharge-sign-btn",
  "referral-sign-btn",
  "referral-status",
  "form-legend",
  "form-legend-list",
  "form-legend-guide-btn",
  "muc-a-badge",
  "muc-a-check-btn",
  "muc-a-subbadge",
  "muc-a-info",
  "muc-a-open-btn",
  "preop-prep-section",
  "preop-stage-badge",
  "preop-care-date-select",
  "preop-case-lung-btn",
  "preop-case-co-btn",
  "preop-care-btn",
  "preop-medicine-btn",
  "preop-cement-btn",
  "preop-cement-note",
  "preop-meal-date-select",
  "preop-meal-btn",
  "preop-status",
  "consult-autofill-btn",
  "consult-autofill-status",
  "consult-extract-badge",
  "consult-extract-check-btn",
  "consult-extract-info",
  "consult-extract-sign-btn",
  "consult-extract-status",
  "setting-case-lung",
  "setting-case-co",
  "setting-mode-ravien",
  "setting-mode-chuyentuyen",
  "reload-staff-btn",
  "staff-status",
  "copy-dept-head-btn",
  "clear-secretary-btn",
  "settings-save-btn",
  "settings-reset-btn",
  "settings-save-status",
];

function createFakeJwt(payloadOverrides = {}) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64({
    sub: "BS_TEST",
    userId: SIGNER_ID,
    nhanVienId: SIGNER_ID,
    user_name: "bs.test",
    full_name: "BS Kiểm thử",
    exp: Math.floor(FIXED_NOW_MS / 1000) + 7200,
    ...payloadOverrides,
  })}.fake_sig`;
}

function createJsonResponse(payload, status = 200) {
  const raw = typeof payload === "string" ? payload : JSON.stringify(payload);
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return raw;
    },
  };
}

function createMemoryStorage(initial = {}, { supportsGetKeys = true } = {}) {
  const store = new Map(Object.entries(structuredClone(initial)));
  const listeners = new Set();

  const storage = {
    async get(keys) {
      if (keys == null) {
        return Object.fromEntries([...store.entries()].map(([k, v]) => [k, structuredClone(v)]));
      }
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
        const cloned = structuredClone(v);
        store.set(k, cloned);
        changes[k] = { oldValue, newValue: cloned };
      }
      if (Object.keys(changes).length > 0) {
        for (const fn of listeners) fn(changes, "local");
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) store.delete(k);
    },
  };
  if (supportsGetKeys) {
    storage.getKeys = async () => Array.from(store.keys());
  }

  return {
    store,
    storage,
    storageOnChanged: {
      addListener(fn) {
        listeners.add(fn);
      },
      removeListener(fn) {
        listeners.delete(fn);
      },
    },
  };
}

const flushMicrotasks = async (cycles = 16) => {
  for (let i = 0; i < cycles; i += 1) {
    await Promise.resolve();
  }
  await new Promise((r) => setTimeout(r, 0));
};

function createStubElement(tagName, id = "") {
  const listeners = new Map();
  const attributes = new Map();
  const children = [];
  let text = "";
  let value = "";
  let hidden = false;
  let disabled = false;
  let selected = false;

  const el = {
    tagName: String(tagName).toUpperCase(),
    id,
    nodeType: 1,
    className: "",
    style: {},
    dataset: {},
    title: "",
    get options() {
      return children;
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
    get value() {
      if (el.tagName === "SELECT" && !value && children.length > 0) {
        return (children.find((c) => c.selected) ?? children[0])?.value ?? "";
      }
      return value;
    },
    set value(v) {
      value = String(v ?? "");
      if (el.tagName === "SELECT") {
        for (const opt of children) opt.selected = opt.value === value;
      }
    },
    get children() {
      return children;
    },
    get firstChild() {
      return children[0] ?? null;
    },
    get textContent() {
      if (children.length === 0) return text;
      return text + children.map((c) => c.textContent).join("");
    },
    set textContent(v) {
      text = String(v ?? "");
      children.length = 0;
    },
    appendChild(child) {
      if (child?.isFragment) {
        children.push(...child.children);
        return child;
      }
      children.push(child);
      return child;
    },
    replaceChildren(...nodes) {
      children.length = 0;
      for (const n of nodes) el.appendChild(n);
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      return child;
    },
    setAttribute(name, val) {
      const str = String(val);
      attributes.set(name, str);
      if (name === "hidden") hidden = true;
      if (name === "disabled") disabled = true;
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    removeAttribute(name) {
      attributes.delete(name);
      if (name === "hidden") hidden = false;
      if (name === "disabled") disabled = false;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const evt = typeof event === "string" ? { type: event } : event;
      evt.target ??= el;
      evt.preventDefault ??= () => {};
      evt.stopPropagation ??= () => {};
      for (const fn of listeners.get(evt.type) ?? []) fn(evt);
    },
    click() {
      if (disabled) return;
      el.dispatchEvent({ type: "click" });
    },
    focus() {},
    blur() {},
  };
  return el;
}

function createPopupDomFixture() {
  const elements = new Map();
  const winListeners = new Map();

  for (const id of POPUP_EL_IDS) {
    const tag = id.endsWith("-select")
      ? "select"
      : id === "form-legend"
        ? "details"
        : id.endsWith("-btn") ||
            id.startsWith("tab-") ||
            id.startsWith("setting-case-") ||
            id.startsWith("setting-mode-")
          ? "button"
          : "div";
    elements.set(id, createStubElement(tag, id));
  }
  elements.get("panel-consultation").hidden = true;
  elements.get("settings-section").hidden = true;
  elements.get("auth-error-banner").hidden = true;
  elements.get("guide-onboarding-banner").hidden = true;
  elements.get("preop-status").hidden = true;

  const tabListEl = createStubElement("div", "tablist");
  const doc = {
    activeElement: null,
    getElementById(id) {
      return elements.get(id) ?? null;
    },
    querySelector(selector) {
      if (selector === '[role="tablist"]') return tabListEl;
      return null;
    },
    createElement(tag) {
      return createStubElement(tag);
    },
    createDocumentFragment() {
      const children = [];
      return {
        isFragment: true,
        children,
        appendChild(child) {
          children.push(child);
          return child;
        },
      };
    },
  };
  const win = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const evt = typeof event === "string" ? { type: event } : event;
      for (const fn of winListeners.get(evt.type) ?? []) fn(evt);
    },
  };

  return { doc, win, els: Object.fromEntries(elements.entries()) };
}

function createPreopReplayServer({ agatopStock = 0, stiprolStock = 20, seduxenStock = 50, force401 = false } = {}) {
  const requests = [];
  const state = {
    careSheetsCreated: 0,
    orderedDrugs: [],
    deptHeadAgreed: false,
    p088Signed: false,
  };

  const fetchImpl = async (url, init = {}) => {
    const parsedUrl = new URL(url);
    const pathname = parsedUrl.pathname;
    const method = (init.method || "GET").toUpperCase();
    const body = init.body ? JSON.parse(init.body) : null;
    requests.push({ method, origin: parsedUrl.origin, pathname, searchParams: parsedUrl.searchParams, body });

    if (force401) {
      return createJsonResponse({ code: 401, message: "Unauthorized" }, 401);
    }

    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/${PATIENT_ID}`) {
      return createJsonResponse({ code: 0, data: { id: Number(PATIENT_ID), khoaId: 180 } });
    }
    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/noi-tru/${PATIENT_ID}`) {
      return createJsonResponse({
        code: 0,
        data: {
          id: Number(PATIENT_ID),
          khoaNbId: 180,
          maKhoaNb: "B015",
          phongId: 2471,
          doiTuongKcb: 3,
          loaiDoiTuongId: 104,
          ngaySinh: "1970-01-01T00:00:00+07:00",
          thoiGianVaoVien: "2026-12-28T08:00:00+07:00",
          dsCdChinh: [{ id: 8606, ma: "M48.0", ten: "Hẹp ống sống" }],
          dsCdKemTheo: [],
        },
      });
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-chi-so-song") {
      return createJsonResponse({
        code: 0,
        data: [{ id: 1, mach: 78, nhietDo: 36.8, huyetApTamThu: 120, huyetApTamTruong: 80, nhipTho: 18, thoiGianThucHien: "2026-12-29T07:00:00+07:00" }],
      });
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-to-dieu-tri/tong-hop") {
      return createJsonResponse({
        code: 0,
        data: [{ id: 1281796, khoaChiDinhId: 180, thoiGianYLenh: "2026-12-28 10:00:00", dsCdChinh: [{ id: 8606, ma: "M48.0", ten: "Hẹp ống sống" }], dsCdKemTheo: [], moTa: "M48.0 - Hẹp ống sống" }],
      });
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri") {
      return createJsonResponse({ code: 0, data: false });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-to-dieu-tri") {
      state.careSheetsCreated += 1;
      return createJsonResponse({ code: 0, data: { id: CARE_SHEET_ID, ...body } });
    }
    if (method === "GET" && pathname === "/api/his/v1/kho-thiet-lap-chon-kho/theo-tai-khoan") {
      return createJsonResponse({ code: 0, data: [{ id: 402, ma: "KL", ten: "Kho lẻ thuốc nội trú" }] });
    }
    if (method === "PUT" && pathname === "/api/his/v1/kho-ton-kho/tong-hop") {
      if (body?.timKiem === "stip") {
        return createJsonResponse({
          code: 0,
          data: [
            {
              dichVuId: PREOP_STIPROL_DRUG_ID,
              ma: PREOP_STIPROL_DRUG_CODE,
              ten: "Stiprol - 6.75g/9g",
              loaiDichVu: 90,
              dsDuongDungId: [PREOP_STIPROL_ROUTE_ID],
              soLuongKhaDung: stiprolStock,
            },
          ],
        });
      }
      return createJsonResponse({
        code: 0,
        data: [
          {
            dichVuId: PREOP_AGATOP_DRUG_ID,
            ma: PREOP_AGATOP_DRUG_CODE,
            ten: "Agatop - 133ml",
            loaiDichVu: 90,
            loaiDonThuoc: 10,
            soLan1Ngay: 1,
            soLuong1Lan: 1,
            soLuongChiDinh: 1,
            soNgay: 1,
            cachDung: "Thụt hậu môn ngày 1 lần",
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
            cachDung: "Uống buổi tối",
            soLuongKhaDung: seduxenStock,
          },
        ],
      });
    }
    if (method === "GET" && pathname === `/api/his/v1/dm-dv-kho/${PREOP_STIPROL_DRUG_ID}`) {
      return createJsonResponse({
        code: 0,
        data: {
          dichVuId: PREOP_STIPROL_DRUG_ID,
          ma: PREOP_STIPROL_DRUG_CODE,
          ten: "Stiprol - 6.75g/9g",
          dsDuongDungId: [PREOP_STIPROL_ROUTE_ID],
          loaiDonThuoc: 10,
        },
      });
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-dv-thuoc/tong-hop") {
      return createJsonResponse({ code: 0, data: state.orderedDrugs });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc/tinh-tien") {
      return createJsonResponse({
        code: 0,
        data: (body ?? []).map((item) => ({ code: 0, nbDichVu: { dichVuId: item.nbDichVu.dichVuId } })),
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc/tuong-tac-thuoc") {
      return createJsonResponse({ code: 0, data: (body ?? []).map(() => ({ code: 0 })) });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc") {
      for (let i = 0; i < (body ?? []).length; i += 1) {
        const entry = body[i];
        state.orderedDrugs.push({
          id: 20630000 + i,
          dichVuId: entry.nbDichVu.dichVuId,
          sttHienThi: i + 1,
          thuocChiDinhNgoai: false,
        });
      }
      return createJsonResponse({
        code: 0,
        data: (body ?? []).map((_, i) => ({ code: 0, id: 20630000 + i })),
      });
    }
    if (method === "PATCH" && pathname === `/api/his/v1/nb-to-dieu-tri/${CARE_SHEET_ID}`) {
      state.deptHeadAgreed = true;
      return createJsonResponse({ code: 0, data: { id: CARE_SHEET_ID, yKienTruongKhoa: "Đồng ý" } });
    }
    if (method === "PATCH" && pathname === "/api/his/v1/nb-to-dieu-tri") {
      return createJsonResponse({ code: 0, data: [{ id: CARE_SHEET_ID, yKienTruongKhoa: "Đồng ý", trangThai: 10 }] });
    }
    if (method === "PUT" && pathname === "/api/his/v1/nb-dich-vu/stt-hien-thi") {
      return createJsonResponse({ code: 0, data: [] });
    }
    if (
      method === "GET" &&
      (pathname === `/api/his/v1/nb-to-dieu-tri/to-dieu-tri/${CARE_SHEET_ID}` ||
        pathname === `/api/his/v1/nb-to-dieu-tri/tong-hop/${CARE_SHEET_ID}`)
    ) {
      return createJsonResponse({
        code: 0,
        data: {
          dsToDieuTri: [
            {
              id: CARE_SHEET_ID,
              nbDotDieuTriId: Number(PATIENT_ID),
              yKienTruongKhoa: state.deptHeadAgreed ? "Đồng ý" : null,
              tenCheDoChamSoc: "Chế độ CS Cấp II",
              tenBacSiDieuTri: "BS Kiểm thử",
              dsCdChinh: [{ id: 8606, ma: "M48.0", ten: "Hẹp ống sống" }],
              dsCdChinhId: [8606],
              dsThuoc: state.orderedDrugs,
            },
          ],
        },
      });
    }
    if (method === "GET" && pathname === "/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien") {
      return createJsonResponse({ code: 0, data: [{ id: SIGNER_ID, ma: "VD04586", ten: "BS Kiểm thử" }] });
    }
    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/phieu-in/${PATIENT_ID}`) {
      return createJsonResponse({
        code: 0,
        data: [
          {
            maBaoCao: "EMR_BA077",
            maPhieu: "P088",
            baoCaoId: TREATMENT_SHEET_REPORT_ID,
            dsSoPhieu: [
              {
                soPhieu: String(CARE_SHEET_ID),
                trangThai: state.p088Signed ? 10 : 0,
                soCapKy: 1,
                dsChuKy: state.p088Signed ? [{ chuKySo: 1, nguoiKyId: SIGNER_ID, trangThai: 10 }] : [],
              },
            ],
          },
        ],
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
      state.p088Signed = true;
      return createJsonResponse({ code: 0, data: { id: 9901 } });
    }
    if (method === "GET" && pathname === "/api/his/v1/dm-nhan-vien/tong-hop") {
      return createJsonResponse({ code: 0, data: [{ id: SIGNER_ID, ma: "VD04586", ten: "BS Kiểm thử" }] });
    }

    throw new Error(`Unexpected request in v5.20 E2E server: ${method} ${url}`);
  };

  return { requests, state, fetchImpl };
}

function createPopupBridge({ sessionStorage, fetchImpl }) {
  const popupListeners = new Set();
  const handler = createMessageHandler({
    storage: sessionStorage,
    runtimeId: "ext-v520-e2e",
    fetchImpl,
    nowDate: FIXED_LOCAL_NOW,
    nowMs: FIXED_NOW_MS,
    runtime: {
      async sendMessage(msg) {
        for (const fn of popupListeners) fn(msg, { id: "ext-v520-e2e" }, () => {});
      },
    },
  });
  return {
    handler,
    runtime: {
      id: "ext-v520-e2e",
      onMessage: {
        addListener(fn) {
          popupListeners.add(fn);
        },
        removeListener(fn) {
          popupListeners.delete(fn);
        },
      },
      async sendMessage(msg) {
        return await new Promise((resolve) =>
          handler(msg, { id: "ext-v520-e2e", origin: HIS_WEB_ORIGIN, url: `${HIS_WEB_ORIGIN}/` }, resolve)
        );
      },
    },
  };
}

function collectFilesRecursive(dir, baseDir = dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFilesRecursive(fullPath, baseDir));
    } else if (entry.isFile()) {
      out.push({
        fullPath,
        relPath: path.relative(baseDir, fullPath).split(path.sep).join("/"),
      });
    }
  }
  return out;
}

function stripCommentsAndStrings(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g, " ");
}

function stripCommentsOnly(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function extractStaticImports(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  const imports = [];
  const staticImportRe = /(?:^|\n)\s*(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["'](\.[^"']+)["']/g;
  let match;
  while ((match = staticImportRe.exec(source)) !== null) {
    imports.push(path.resolve(path.dirname(filePath), match[1]));
  }
  return { source, imports };
}

describe("v5.20 Phase 04: E2E Replay, Production Dist Integrity & Static Dead-Code/Security/Purity Audit", () => {
  it("1. replays fresh 2-step flow (Agatop->Stiprol), legacy ENEMA_ORDERED upgrade migration, 1-click Cement, and 401 hisReceptionCounter:: pruning", async () => {
    // 1a. Fresh 2-step flow (IDLE -> CARE_CREATED -> COMPLETED) via Popup + SW Router
    {
      const server = createPreopReplayServer({ agatopStock: 0, stiprolStock: 12, seduxenStock: 40 });
      const session = createMemoryStorage();
      const local = createMemoryStorage({ [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS } });
      await writeBearerToken(session.storage, createFakeJwt(), HIS_API_ORIGIN);
      const bridge = createPopupBridge({ sessionStorage: session.storage, fetchImpl: server.fetchImpl });
      const popup = createPopupDomFixture();

      await initPopupApp({
        doc: popup.doc,
        win: popup.win,
        runtime: bridge.runtime,
        storage: local.storage,
        storageOnChanged: local.storageOnChanged,
        tabs: { async query() { return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/${PATIENT_ID}` }]; } },
        nowDate: FIXED_LOCAL_NOW,
      });
      popup.els["tab-consultation"].click();
      await flushMicrotasks();

      assert.equal(popup.els["preop-stage-badge"].textContent, "Bước 1/2: Chờ CS cấp 2");
      assert.equal(popup.els["preop-care-btn"].disabled, false);
      assert.equal(popup.els["preop-medicine-btn"].disabled, true);
      assert.equal(popup.els["preop-cement-btn"].disabled, false);

      // Step 1: Chăm sóc cấp 2
      popup.els["preop-care-btn"].click();
      await flushMicrotasks();
      assert.equal(popup.els["preop-stage-badge"].textContent, "Bước 2/2: Chờ Thuốc & ký");
      assert.equal(popup.els["preop-care-btn"].disabled, true);
      assert.equal(popup.els["preop-medicine-btn"].disabled, false);
      assert.equal(popup.els["preop-cement-btn"].disabled, false);
      assert.match(popup.els["preop-status"].textContent, /tiếp theo: Thuốc cbm cs/);

      // Step 2: Thuốc cbm cs (Agatop OOS -> Stiprol fallback + P088 signed)
      popup.els["preop-medicine-btn"].click();
      await flushMicrotasks();
      assert.equal(popup.els["preop-stage-badge"].textContent, "Đã xong 2 bước CBM");
      assert.equal(popup.els["preop-care-btn"].disabled, true);
      assert.equal(popup.els["preop-medicine-btn"].disabled, true);
      assert.equal(popup.els["preop-cement-btn"].disabled, true);
      assert.match(popup.els["preop-status"].textContent, /Stiprol/);
      assert.equal(server.state.p088Signed, true);
      assert.deepEqual(
        server.state.orderedDrugs.map((d) => d.dichVuId),
        [46074, PREOP_STIPROL_DRUG_ID]
      );

      // Zero obsolete Enema technical-service requests anywhere in the 2-step flow
      for (const forbidden of [
        "/dm-dv-ky-thuat/tong-hop",
        "/dm-quay-tiep-don/theo-tai-khoan",
        "/nb-dv-cdha-tdcn-pt-tt",
      ]) {
        assert.equal(
          server.requests.some((r) => r.pathname.includes(forbidden)),
          false,
          `Forbidden legacy request sent: ${forbidden}`
        );
      }
      popup.win.dispatchEvent({ type: "pagehide" });
    }

    // 1b. Upgrade replay: persisted legacy ENEMA_ORDERED session migrates to CARE_CREATED and reuses toDieuTriId
    {
      const server = createPreopReplayServer({ agatopStock: 5, seduxenStock: 40 });
      const sessionKey = buildPreopSessionKey(HIS_API_ORIGIN, PATIENT_ID, SIGNER_ID);
      const session = createMemoryStorage({
        [sessionKey]: {
          stage: "ENEMA_ORDERED",
          toDieuTriId: CARE_SHEET_ID,
          thoiGianYLenh: "2026-12-29 08:00:00",
          templateCase: TEMPLATE_CASES.LUNG,
          mealOrderedDates: [],
          pendingMealsByDate: {},
          updatedAt: FIXED_NOW_MS - 60_000,
        },
      });
      const local = createMemoryStorage({ [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS } });
      await writeBearerToken(session.storage, createFakeJwt(), HIS_API_ORIGIN);
      const bridge = createPopupBridge({ sessionStorage: session.storage, fetchImpl: server.fetchImpl });
      const popup = createPopupDomFixture();

      await initPopupApp({
        doc: popup.doc,
        win: popup.win,
        runtime: bridge.runtime,
        storage: local.storage,
        storageOnChanged: local.storageOnChanged,
        tabs: { async query() { return [{ id: 2, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/${PATIENT_ID}` }]; } },
        nowDate: FIXED_LOCAL_NOW,
      });
      popup.els["tab-consultation"].click();
      await flushMicrotasks();

      assert.equal(popup.els["preop-stage-badge"].textContent, "Bước 2/2: Chờ Thuốc & ký");
      assert.equal(popup.els["preop-care-btn"].disabled, true);
      assert.equal(popup.els["preop-medicine-btn"].disabled, false);

      popup.els["preop-medicine-btn"].click();
      await flushMicrotasks();

      assert.equal(popup.els["preop-stage-badge"].textContent, "Đã xong 2 bước CBM");
      assert.equal(server.state.careSheetsCreated, 0, "Must reuse existing toDieuTriId with 0 duplicate treatment sheets");
      assert.equal(server.state.p088Signed, true);
      assert.equal(session.store.get(sessionKey).stage, PREOP_STAGES.COMPLETED);
      popup.win.dispatchEvent({ type: "pagehide" });
    }

    // 1c. 1-click CBM Bơm xi măng displays "(đã bỏ qua Agatop/Stiprol)" with zero "Thụt tháo" wording
    {
      const server = createPreopReplayServer({ agatopStock: 10, seduxenStock: 40 });
      const session = createMemoryStorage();
      const local = createMemoryStorage({ [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS } });
      await writeBearerToken(session.storage, createFakeJwt(), HIS_API_ORIGIN);
      const bridge = createPopupBridge({ sessionStorage: session.storage, fetchImpl: server.fetchImpl });
      const popup = createPopupDomFixture();

      await initPopupApp({
        doc: popup.doc,
        win: popup.win,
        runtime: bridge.runtime,
        storage: local.storage,
        storageOnChanged: local.storageOnChanged,
        tabs: { async query() { return [{ id: 3, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/${PATIENT_ID}` }]; } },
        nowDate: FIXED_LOCAL_NOW,
      });
      popup.els["tab-consultation"].click();
      await flushMicrotasks();

      popup.els["preop-cement-btn"].click();
      await flushMicrotasks();

      const statusText = popup.els["preop-status"].textContent;
      assert.equal(popup.els["preop-stage-badge"].textContent, "Đã xong 2 bước CBM");
      assert.ok(statusText.includes("(đã bỏ qua Agatop/Stiprol)"), `Unexpected cement status: ${statusText}`);
      assert.equal(/thụt tháo/i.test(statusText), false, `Forbidden wording in cement status: ${statusText}`);
      assert.equal(
        server.requests.some((r) => r.pathname.includes("nb-dv-cdha-tdcn-pt-tt") || r.body?.timKiem === "stip"),
        false
      );
      popup.win.dispatchEvent({ type: "pagehide" });
    }

    // 1d. 401 eviction / clearBearerToken purges legacy hisReceptionCounter::* keys for failing origin only
    {
      const lanQuayKey = `hisReceptionCounter::${HIS_API_ORIGIN}::${SIGNER_ID}`;
      const vduhQuayKey = `hisReceptionCounter::${HIS_VDUH_API_ORIGIN}::9001`;
      const lanToken = createFakeJwt({ nhanVienId: SIGNER_ID });
      const vduhToken = createFakeJwt({ nhanVienId: 9001 });
      const mem = createMemoryStorage({
        [lanQuayKey]: { data: [{ id: 88, active: true }], expiresAt: FIXED_NOW_MS + 60_000 },
        [vduhQuayKey]: { data: [{ id: 99, active: true }], expiresAt: FIXED_NOW_MS + 60_000 },
      });
      await writeBearerToken(mem.storage, lanToken, HIS_API_ORIGIN);
      await writeBearerToken(mem.storage, vduhToken, HIS_VDUH_API_ORIGIN);

      const unauthServer = createPreopReplayServer({ force401: true });
      const handler = createMessageHandler({
        storage: mem.storage,
        runtimeId: "ext-v520-401",
        fetchImpl: unauthServer.fetchImpl,
        nowMs: FIXED_NOW_MS,
      });
      const res = await new Promise((resolve) =>
        handler(
          { type: MESSAGE_TYPES.GET_STAFF_DIRECTORY, hisOrigin: HIS_WEB_ORIGIN },
          { id: "ext-v520-401", origin: HIS_WEB_ORIGIN, url: `${HIS_WEB_ORIGIN}/` },
          resolve
        )
      );
      assert.equal(res.ok, false);
      assert.equal(res.code, "UNAUTHORIZED");
      assert.equal(mem.store.has(lanQuayKey), false, "Failing origin legacy reception counter key must be pruned");
      assert.equal(mem.store.has(getBearerTokenStorageKey(HIS_API_ORIGIN)), false);
      assert.equal(mem.store.has(vduhQuayKey), true, "Other origin legacy key must remain untouched");
      assert.equal(await readBearerToken(mem.storage, HIS_VDUH_API_ORIGIN), vduhToken);

      // Direct clearBearerToken also prunes legacy keys on VDUH origin
      await clearBearerToken(mem.storage, HIS_VDUH_API_ORIGIN);
      assert.equal(mem.store.has(vduhQuayKey), false);
    }
  });

  it("2. verifies production extension/dist/ integrity, manifest parity, v5.20 guide, and zero dark-mode CSS", () => {
    const validation = validateDistBundle(DIST_DIR);
    assert.ok(validation.manifestTargetsChecked >= 9);
    assert.ok(validation.totalFilesScanned >= 22);

    const srcManifestRaw = fs.readFileSync(path.join(EXTENSION_ROOT, "manifest.json"), "utf8");
    const distManifestRaw = fs.readFileSync(path.join(DIST_DIR, "manifest.json"), "utf8");
    assert.equal(distManifestRaw, srcManifestRaw, "dist/manifest.json must be byte-equivalent to extension/manifest.json");

    const manifest = JSON.parse(distManifestRaw);
    assert.deepEqual(manifest.permissions, ["activeTab", "storage", "webRequest", "clipboardWrite"]);
    assert.deepEqual(manifest.host_permissions, [
      "http://10.212.1.100:2320/*",
      "http://10.212.1.100:2301/*",
      "https://his.vduh.org/*",
      "https://api-his.vduh.org/*",
    ]);

    const distPopupHtml = fs.readFileSync(path.join(DIST_DIR, "src/popup/popup.html"), "utf8");
    assert.match(distPopupHtml, /id="preop-care-btn"[^>]*data-step="1"/);
    assert.match(distPopupHtml, /id="preop-medicine-btn"[^>]*data-step="2"/);
    assert.equal(distPopupHtml.includes("preop-enema-btn"), false);
    assert.equal(/thụt tháo|thut thao/i.test(distPopupHtml), false);

    const distGuideHtml = fs.readFileSync(path.join(DIST_DIR, "src/guide/guide.html"), "utf8");
    assert.equal(distGuideHtml.includes("v5.20"), true, "dist/src/guide/guide.html must display v5.20");
    assert.equal(/thụt tháo|thut thao/i.test(distGuideHtml), false, "dist/src/guide/guide.html must have zero Thụt tháo wording");

    const distCssFiles = collectFilesRecursive(DIST_DIR).filter((f) => f.relPath.endsWith(".css"));
    assert.ok(distCssFiles.length >= 2);
    for (const cssFile of distCssFiles) {
      const css = fs.readFileSync(cssFile.fullPath, "utf8");
      assert.equal(
        /prefers-color-scheme\s*:\s*dark/i.test(css),
        false,
        `Forbidden prefers-color-scheme: dark in dist/${cssFile.relPath}`
      );
    }
  });

  it("3. audits dead Enema symbols, deleted fixtures, popup.js budget, security sinks, purity, checklist & PII/JWT hygiene", () => {
    const allSrcFiles = collectFilesRecursive(SRC_DIR);
    const forbiddenSrcPatterns = [
      /09090090/,
      /17891/,
      /thụt tháo/i,
      /thut thao/i,
      /RUN_PREOP_ENEMA/,
      /runPreopEnema/,
      /preop-enema-btn/,
      /preopEnemaBtn/,
      /DUPLICATE_ENEMA/,
      /selectEnemaServiceItem/,
      /hasExistingEnemaOrder/,
      /buildEnemaTinhTienPayload/,
      /buildEnemaCreatePayload/,
      /selectWardExecutionRoom/,
      /selectPreferredPaymentType/,
      /resolvePreferredPaymentTypeId/,
      /projectReceptionCounters/,
      /RECEPTION_COUNTER_ORIGIN_PREFIX/,
      /skippedEnema/,
    ];

    for (const file of allSrcFiles) {
      const content = fs.readFileSync(file.fullPath, "utf8");
      for (const re of forbiddenSrcPatterns) {
        assert.equal(re.test(content), false, `Forbidden obsolete pattern ${re} found in src/${file.relPath}`);
      }
      if (content.includes("ENEMA_ORDERED")) {
        assert.equal(
          file.relPath,
          "shared/ui-helpers.js",
          `ENEMA_ORDERED must exist only in shared/ui-helpers.js, found in src/${file.relPath}`
        );
      }
      if (content.includes("hisReceptionCounter::")) {
        assert.equal(
          file.relPath,
          "background/his-api-service.js",
          `hisReceptionCounter:: must exist only in background/his-api-service.js, found in src/${file.relPath}`
        );
      }
    }

    // Clinical drug wording "thuốc thụt" must remain intact in preop-service.js
    const preopServiceSrc = fs.readFileSync(path.join(SRC_DIR, "background/preop-service.js"), "utf8");
    assert.equal(preopServiceSrc.includes("thuốc thụt"), true, "Clinical wording 'thuốc thụt' must remain intact in preop-service.js");

    // Both dead fixtures must not exist
    assert.equal(fs.existsSync(path.join(FIXTURE_DIR, "dm-dv-ky-thuat-thut-thao.json")), false);
    assert.equal(fs.existsSync(path.join(FIXTURE_DIR, "dm-quay-tiep-don.json")), false);

    // popup.js static closure <= 6 ES modules, < 500 KB raw source bytes, zero classList
    const popupEntry = path.join(SRC_DIR, "popup/popup.js");
    const visited = new Map();
    const walk = (filePath) => {
      if (visited.has(filePath)) return;
      const { source, imports } = extractStaticImports(filePath);
      visited.set(filePath, Buffer.byteLength(source, "utf8"));
      for (const dep of imports) walk(dep);
    };
    walk(popupEntry);
    const totalBytes = Array.from(visited.values()).reduce((sum, n) => sum + n, 0);
    assert.ok(visited.size <= 6, `popup.js closure must be <= 6 ES modules, got ${visited.size}`);
    assert.ok(totalBytes < 500 * 1024, `popup.js closure must be < 500 KB, got ${(totalBytes / 1024).toFixed(2)} KB`);
    assert.equal(/\bclassList\b/.test(stripCommentsOnly(fs.readFileSync(popupEntry, "utf8"))), false);

    // Zero innerHTML across extension/src/**/*.js outside content/discharge-autofill-engine.js
    for (const file of allSrcFiles.filter((f) => f.relPath.endsWith(".js"))) {
      if (file.relPath === "content/discharge-autofill-engine.js") continue;
      const code = stripCommentsAndStrings(fs.readFileSync(file.fullPath, "utf8"));
      assert.equal(/\binnerHTML\b/.test(code), false, `Forbidden innerHTML in src/${file.relPath}`);
    }

    // Pure src/shared/* (0 window, document, .toISOString())
    for (const file of allSrcFiles.filter((f) => f.relPath.startsWith("shared/") && f.relPath.endsWith(".js"))) {
      const code = stripCommentsOnly(fs.readFileSync(file.fullPath, "utf8"));
      assert.equal(/\b(window|document)\b/.test(code), false, `DOM ref forbidden in src/${file.relPath}`);
      assert.equal(/\.toISOString\s*\(/.test(code), false, `.toISOString() forbidden in src/${file.relPath}`);
    }

    // Checklist covers both mirror origins
    assert.equal(fs.existsSync(CHECKLIST_PATH), true, "CHECKLIST-v520-remove-enema-service.md must exist");
    const checklist = fs.readFileSync(CHECKLIST_PATH, "utf8");
    assert.equal(checklist.includes("http://10.212.1.100:2320"), true);
    assert.equal(checklist.includes("https://his.vduh.org"), true);

    // Zero real JWT / PII patterns across v5.20 files
    const rawJwtPrefix = "eyJ" + "hbGciOi";
    const v520Files = [
      CHECKLIST_PATH,
      path.join(__dirname, "v520-phase-01-preop-domain-fsm-and-viewmodel.test.mjs"),
      path.join(__dirname, "v520-phase-02-background-preop-service-and-cache-pruning.test.mjs"),
      path.join(__dirname, "v520-phase-03-popup-ui-and-guide-docs.test.mjs"),
      path.join(__dirname, "v520-phase-04-e2e-dist-and-static-audit.test.mjs"),
    ];
    for (const filePath of v520Files) {
      const content = fs.readFileSync(filePath, "utf8");
      assert.equal(content.includes(rawJwtPrefix), false, `Raw JWT prefix found in ${filePath}`);
      assert.equal(/\b\d{12}\b/.test(content.replace(/1[0-9]{11}|2[0-9]{11}/g, "")), false, `Possible CCCD found in ${filePath}`);
      assert.equal(/\b(?:CB|DN|GD|HT|TE)\d{13}\b/.test(content), false, `Possible BHXH found in ${filePath}`);
    }
  });
});
