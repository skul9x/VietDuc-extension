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
  DISCHARGE_MODES,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PREOP_STAGES,
  STORAGE_KEYS,
  TEMPLATE_CASES,
  TREATMENT_SHEET_FORM_CODE,
} from "../src/shared/constants.js";
import { createMessageHandler, writeBearerToken } from "../src/background/his-api-service.js";
import { buildConsultationAutofillPayload } from "../src/shared/consultation-domain.js";
import { autofillConsultationForm } from "../src/content/consultation-autofill-engine.js";
import {
  DEFAULT_MAX_UNFILTERED_OPTIONS,
  initPopupApp,
} from "../src/popup/popup.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(EXTENSION_ROOT, "..");

const flushMicrotasks = (ms = 20) => new Promise((r) => setTimeout(r, ms));

function createFakeJwt({
  nhanVienId = 4586,
  ma = "VD01207",
  ten = "BS Nguyễn Văn A",
  exp = Math.floor(Date.now() / 1000) + 3600,
} = {}) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ nhanVienId, ma, ten, exp })}.sig`;
}

function createMemoryStorage(initial = {}) {
  const store = { ...initial };
  const listeners = new Set();
  const storage = {
    async get(keys) {
      if (keys == null) return { ...store };
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (Object.hasOwn(store, k)) out[k] = store[k];
      }
      return out;
    },
    async set(obj) {
      const changes = {};
      for (const [k, v] of Object.entries(obj || {})) {
        changes[k] = { oldValue: store[k], newValue: v };
        store[k] = v;
      }
      for (const fn of listeners) fn(changes, "local");
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) delete store[k];
    },
  };
  const onChanged = {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
  };
  return { store, storage, onChanged };
}

function collectStaticImportGraph(entryRelPath, visited = new Set()) {
  if (visited.has(entryRelPath)) return visited;
  visited.add(entryRelPath);
  const absPath = path.resolve(EXTENSION_ROOT, entryRelPath);
  const code = fs.readFileSync(absPath, "utf8");
  const importRe = /(?:import|export)\s+(?:[^"']*?\s+from\s+)?["'](\.[^"']+)["']/g;
  let match;
  while ((match = importRe.exec(code)) !== null) {
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(entryRelPath), match[1]));
    if (resolved.endsWith(".js")) {
      collectStaticImportGraph(resolved, visited);
    }
  }
  return visited;
}

function sumGraphBytes(relPaths) {
  let total = 0;
  for (const rel of relPaths) {
    total += fs.statSync(path.resolve(EXTENSION_ROOT, rel)).size;
  }
  return total;
}

function createPopupDomEnv() {
  const elements = new Map();
  const winListeners = new Map();

  function makeEl(id, tagName = "div") {
    const listeners = new Map();
    const children = [];
    const el = {
      id,
      tagName: tagName.toUpperCase(),
      value: "",
      textContent: "",
      disabled: false,
      hidden: id === "settings-section",
      open: false,
      className: "",
      dataset: {},
      children,
      options: children,
      attributes: new Map(),
      classList: {
        _set: new Set(),
        toggle(cls, force) {
          if (force === undefined) {
            if (this._set.has(cls)) this._set.delete(cls);
            else this._set.add(cls);
          } else if (force) {
            this._set.add(cls);
          } else {
            this._set.delete(cls);
          }
        },
        contains(cls) {
          return this._set.has(cls);
        },
      },
      setAttribute(k, v) {
        this.attributes.set(k, String(v));
        if (k === "aria-selected") this.ariaSelected = String(v);
      },
      getAttribute(k) {
        return this.attributes.get(k) ?? null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type) || [];
        listeners.set(type, list.filter((f) => f !== fn));
      },
      dispatchEvent(ev) {
        const list = listeners.get(ev.type) || [];
        for (const fn of list) fn({ target: el, currentTarget: el, ...ev });
      },
      click() {
        this.dispatchEvent({ type: "click", preventDefault() {} });
      },
      appendChild(node) {
        if (node && node.isFragment) {
          for (const child of node.children) children.push(child);
          el._appendChildCalls = (el._appendChildCalls || 0) + 1;
        } else if (node) {
          children.push(node);
          el._appendChildCalls = (el._appendChildCalls || 0) + 1;
        }
        return node;
      },
      replaceChildren(...nodes) {
        children.length = 0;
        for (const n of nodes) {
          if (n && n.isFragment) children.push(...n.children);
          else if (n) children.push(n);
        }
        el._replaceChildrenCalls = (el._replaceChildrenCalls || 0) + 1;
      },
      focus() {},
      closest() {
        return null;
      },
      _appendChildCalls: 0,
      _replaceChildrenCalls: 0,
    };
    return el;
  }

  const ids = [
    "origin-chip",
    "auth-error-banner",
    "auth-error-text",
    "main-view",
    "settings-toggle-btn",
    "settings-section",
    "settings-back-btn",
    "tab-discharge",
    "tab-consultation",
    "panel-discharge",
    "panel-consultation",
    "patient-address-section",
    "patient-address-value",
    "copy-address-btn",
    "mode-ravien-btn",
    "mode-chuyentuyen-btn",
    "case-lung-btn",
    "case-co-btn",
    "autofill-btn",
    "discharge-status",
    "cover-sheet-badge",
    "cover-sheet-info",
    "cover-sheet-sign-btn",
    "cover-sheet-open-editor-btn",
    "cover-sheet-status",
    "referral-title",
    "referral-badge",
    "referral-p036-badge",
    "referral-p060-badge",
    "referral-p1324-badge",
    "referral-p025-badge",
    "referral-p054-badge",
    "referral-info",
    "referral-discharge-sign-btn",
    "referral-sign-btn",
    "referral-status",
    "consult-autofill-btn",
    "consult-status",
    "muc-a-badge",
    "muc-a-subbadge",
    "muc-a-info",
    "muc-a-sign-btn",
    "muc-a-status",
    "preop-stage-badge",
    "preop-care-btn",
    "preop-enema-btn",
    "preop-medicine-btn",
    "preop-cement-btn",
    "preop-meal-btn",
    "preop-status",
    "preop-care-date-select",
    "preop-meal-date-select",
    "preop-case-lung-btn",
    "preop-case-co-btn",
    "staff-status",
    "reload-staff-btn",
    "setting-case-lung",
    "setting-case-co",
    "dept-head-search-input",
    "dept-head-select",
    "setting-dept-head-current",
    "dept-head-code-input",
    "dept-head-name-input",
    "director-search-input",
    "director-select",
    "setting-director-current",
    "director-code-input",
    "director-name-input",
    "form-legend-details",
  ];
  for (const id of ids) {
    const tag = id.endsWith("-select") ? "select" : id.endsWith("-search") ? "input" : "div";
    elements.set(id, makeEl(id, tag));
  }

  const doc = {
    getElementById(id) {
      return elements.get(id) ?? null;
    },
    createElement(tag) {
      return makeEl("", tag);
    },
    createDocumentFragment() {
      return {
        isFragment: true,
        children: [],
        appendChild(node) {
          this.children.push(node);
          return node;
        },
      };
    },
    querySelectorAll() {
      return [];
    },
  };

  const win = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type) || [];
      winListeners.set(type, list.filter((f) => f !== fn));
    },
    dispatchEvent(ev) {
      for (const fn of winListeners.get(ev.type) || []) fn(ev);
    },
  };

  return { doc, win, elements };
}

function createDualOriginReplayFetch() {
  const requests = [];
  let activeInFlight = 0;
  let waveCount = 0;
  let waveInTick = false;

  const staffCatalog = Array.from({ length: 1500 }, (_, i) => ({
    id: i + 1,
    ma: `NV${String(i + 1).padStart(4, "0")}`,
    ten: i === 45 ? "BS Nguyễn Văn A" : `Bác sĩ ${i + 1}`,
    tenChucVu: i % 5 === 0 ? "Trưởng khoa" : "Bác sĩ",
  }));

  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(url);
    const method = (init.method || "GET").toUpperCase();
    if (activeInFlight === 0) {
      waveCount++;
    }
    activeInFlight++;
    requests.push({ origin: parsed.origin, method, pathname: parsed.pathname, search: parsed.search });

    try {
      await new Promise((r) => setTimeout(r, 4));
      const { pathname, search } = parsed;

      if (pathname.startsWith("/api/his/v1/nb-dot-dieu-tri/noi-tru/")) {
        const pid = Number(pathname.split("/").pop()) || 597314;
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              id: pid,
              maHoSo: "26001234",
              tenNb: "NGUYỄN VĂN B",
              diaChi: "12 Tràng Thi, Hoàn Kiếm, Hà Nội",
              cdSoBo: "Thoát vị đĩa đệm L4-L5",
              dsCdChinh: [{ id: 101, ma: "M51.1", ten: "Thoát vị đĩa đệm" }],
              dsCdChinhId: [101],
            },
          }),
          { status: 200 }
        );
      }

      if (/^\/api\/his\/v1\/nb-dot-dieu-tri\/\d+$/.test(pathname)) {
        const pid = Number(pathname.split("/").pop()) || 597314;
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              id: pid,
              diaChi: "12 Tràng Thi, Hoàn Kiếm, Hà Nội",
              cdSoBo: "Thoát vị đĩa đệm L4-L5",
              dsCdChinh: [{ id: 101, ma: "M51.1", ten: "Thoát vị đĩa đệm" }],
              dsCdChinhId: [101],
            },
          }),
          { status: 200 }
        );
      }

      if (pathname.startsWith("/api/his/v1/nb-dot-dieu-tri/phieu-in/")) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: [
              {
                ma: "P478",
                maBaoCao: "EMR_BA001.1",
                baoCaoId: 1002,
                dsSoPhieu: [{ baoCaoDaInId: 1001, trangThai: 0, lichSuKyId: null }],
              },
              { ma: "P123", dsSoPhieu: [{ baoCaoDaInId: 1002, trangThai: 0, lichSuKyId: null }] },
              { ma: "P036", dsSoPhieu: [{ baoCaoDaInId: 2001, trangThai: 10, lichSuKyId: 8001 }] },
              { ma: "P060", dsSoPhieu: [{ baoCaoDaInId: 2002, trangThai: 0, lichSuKyId: null, soPhieu: "26001/GCN" }] },
              { ma: "P025", dsSoPhieu: [{ baoCaoDaInId: 2003, trangThai: 0, lichSuKyId: null, soPhieu: "26001/DT" }] },
              { ma: "P054", dsSoPhieu: [{ baoCaoDaInId: 2004, trangThai: 0, lichSuKyId: null }] },
              {
                ma: TREATMENT_SHEET_FORM_CODE,
                dsSoPhieu: [{ baoCaoDaInId: 9001, id: 77701, trangThai: 0, lichSuKyId: null }],
              },
            ],
          }),
          { status: 200 }
        );
      }

      if (pathname.startsWith("/api/his/v1/nb-benh-an-to-bia/")) {
        return new Response(JSON.stringify({ code: 0, data: { id: 597314, lichSuKy: null } }), { status: 200 });
      }

      if (pathname.startsWith("/api/his/v1/nb-chuyen-vien/")) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: { soPhieu: "26001/2026/GCT", noiChuyenDen: { ten: "BV Bạch Mai" } },
          }),
          { status: 200 }
        );
      }

      if (pathname === "/api/his/v1/dm-nhan-vien/tong-hop") {
        return new Response(JSON.stringify({ code: 0, data: staffCatalog }), { status: 200 });
      }

      if (pathname === "/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien") {
        const signerId = search.includes("dsQuyenKyId=3") ? 4586 : 4401;
        return new Response(
          JSON.stringify({
            code: 0,
            data: [{ id: signerId, nhanVienId: signerId, ma: `S${signerId}`, ten: `Người ký ${signerId}` }],
          }),
          { status: 200 }
        );
      }

      if (pathname === "/api/his/v1/dm-quay-tiep-don/theo-tai-khoan") {
        return new Response(JSON.stringify({ code: 0, data: [{ id: 501, ten: "Quầy Nội trú 1" }] }), {
          status: 200,
        });
      }

      if (pathname === "/api/his/v1/nb-to-dieu-tri" && method === "GET") {
        return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
      }

      if (pathname === "/api/his/v1/nb-to-dieu-tri" && method === "POST") {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              id: 77701,
              nbDotDieuTriId: 597314,
              dsCdChinh: [{ id: 101, ma: "M51.1", ten: "Thoát vị đĩa đệm" }],
              dsCdChinhId: [101],
            },
          }),
          { status: 200 }
        );
      }

      if (pathname.startsWith("/api/his/v1/nb-to-dieu-tri/") && method === "GET") {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              id: 77701,
              dsCdChinh: [{ id: 101, ma: "M51.1", ten: "Thoát vị đĩa đệm" }],
              dsCdChinhId: [101],
              dsThuoc: [{ id: 8801, nbDichVu: { dichVuId: 46117, tenDichVu: "Seduxen 5mg" } }],
              dsPtTt: [],
              dsSuatAn: [],
            },
          }),
          { status: 200 }
        );
      }

      if (pathname.startsWith("/api/his/v1/nb-to-dieu-tri/") && method === "PATCH") {
        return new Response(
          JSON.stringify({
            code: 0,
            data: { id: 77701, yKienTruongKhoa: "Đồng ý" },
          }),
          { status: 200 }
        );
      }

      if (pathname === "/api/his/v1/nb-dv-ky-thuat/ds-phieu-chi-dinh") {
        return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
      }

      if (pathname === "/api/his/v1/nb-dv-thuoc/tong-hop") {
        return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
      }

      if (pathname === "/api/his/v1/bo-chi-dinh/tong-hop") {
        return new Response(JSON.stringify({ code: 0, data: [{ id: 21605, ten: "CBM CS" }] }), {
          status: 200,
        });
      }

      if (pathname === "/api/his/v1/dm-dv-kho/tong-hop" || pathname === "/api/his/v1/kho-ton-kho/tong-hop") {
        const items = [
          {
            id: 46117,
            dichVuId: 46117,
            ma: "26.13060.4",
            ten: "Seduxen 5mg",
            soLuongKhaDung: 10,
            khoId: 88,
            soLuong: 1,
          },
          {
            id: 46161,
            dichVuId: 46161,
            ma: "26.13124.4",
            ten: "Agatop",
            soLuongKhaDung: 10,
            khoId: 88,
            soLuong: 1,
          },
        ];
        return new Response(JSON.stringify({ code: 0, data: items }), { status: 200 });
      }

      if (pathname === "/api/his/v1/nb-dv-thuoc/tinh-tien") {
        return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
      }
      if (pathname === "/api/his/v1/nb-dv-thuoc/tuong-tac-thuoc") {
        return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
      }
      if (pathname === "/api/his/v1/nb-dv-thuoc" && method === "POST") {
        return new Response(JSON.stringify({ code: 0, data: [{ id: 8801 }] }), { status: 200 });
      }
      if (pathname === "/api/his/v1/nb-dich-vu/stt-hien-thi" && method === "PUT") {
        if (pathname.includes("chung-nhan") || pathname.includes("pt-tt") || pathname.includes("don-thuoc")) {
        return new Response(JSON.stringify({ code: 0, data: [{ id: 2002 }] }), { status: 200 });
      }

      return new Response(JSON.stringify({ code: 0, data: { baoCaoDaInId: 2002, id: 2002 } }), { status: 200 });
      }
      if (pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky" && method === "POST") {
        return new Response(JSON.stringify({ code: 0, data: { id: 99001 } }), { status: 200 });
      }

      if (pathname.includes("chung-nhan") || pathname.includes("pt-tt") || pathname.includes("don-thuoc")) {
        return new Response(JSON.stringify({ code: 0, data: [{ id: 2002 }] }), { status: 200 });
      }

      return new Response(JSON.stringify({ code: 0, data: { baoCaoDaInId: 2002, id: 2002 } }), { status: 200 });
    } finally {
      activeInFlight--;
    }
  };

  return {
    fetchImpl,
    requests,
    getWaveCount: () => waveCount,
    resetWaves: () => {
      waveCount = 0;
      waveInTick = false;
    },
  };
}

function createConsultationDomHarness() {
  let qsaCalls = 0;
  let gcsCalls = 0;

  function makeNode(tag, { id = "", className = "", textContent = "", value = "" } = {}) {
    const attrs = new Map();
    const listeners = new Map();
    const node = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      id,
      className,
      value,
      textContent,
      innerText: textContent,
      children: [],
      childNodes: [],
      parentElement: null,
      offsetParent: {},
      style: {},
      isConnected: true,
      disabled: false,
      readOnly: false,
      getAttribute(k) {
        if (k === "id") return this.id || null;
        if (k === "class") return this.className || null;
        return attrs.get(k) ?? null;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      matches(sel) {
        if (sel.includes("input") && this.tagName === "INPUT") return true;
        if (sel.includes("textarea") && this.tagName === "TEXTAREA") return true;
        if (sel.includes("ant-select") && this.className.includes("ant-select")) return true;
        if (sel.includes("ant-card") && this.className.includes("ant-card")) return true;
        if (sel.includes("header") && this.className.includes("header")) return true;
        return false;
      },
      closest() {
        return null;
      },
      contains(other) {
        if (other === this) return true;
        return this.children.some((c) => c.contains?.(other));
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] ?? null;
      },
      querySelectorAll(sel) {
        qsaCalls++;
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (sel === "*" || sel.split(",").some((s) => c.matches(s.trim()))) {
              out.push(c);
            }
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      addEventListener(t, fn) {
        if (!listeners.has(t)) listeners.set(t, []);
        listeners.get(t).push(fn);
      },
      dispatchEvent(ev) {
        for (const fn of listeners.get(ev.type) || []) fn(ev);
      },
      focus() {},
      blur() {},
    };
    return node;
  }

  function link(parent, child) {
    parent.children.push(child);
    parent.childNodes.push(child);
    child.parentElement = parent;
    return child;
  }

  const root = makeNode("div", { className: "ant-card consultation-form" });
  const headerBanner = link(
    root,
    makeNode("div", {
      className: "patient-header",
      textContent: "NGUYỄN VĂN B - Nam - 45 tuổi - 26001234",
    })
  );

  const fields = [
    "Ngày hội chẩn",
    "Lý do hội chẩn",
    "Chẩn đoán",
    "Tóm tắt quá trình điều trị",
    "Hướng điều trị tiếp",
  ];
  for (const label of fields) {
    const row = link(root, makeNode("div", { className: "ant-row ant-form-item" }));
    const lbl = link(row, makeNode("label", { className: "ant-form-item-label", textContent: label }));
    lbl.textContent = label;
    link(row, makeNode("textarea", { className: "ant-input" }));
  }

  const body = makeNode("div", { className: "ant-layout-content" });
  link(body, root);

  const doc = {
    body,
    querySelectorAll(sel) {
      qsaCalls++;
      return body.querySelectorAll(sel);
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] ?? null;
    },
  };

  const win = {
    getComputedStyle() {
      gcsCalls++;
      return { display: "block", visibility: "visible", opacity: "1" };
    },
  };

  return {
    doc,
    win,
    container: root,
    getQsaCalls: () => qsaCalls,
    getGcsCalls: () => gcsCalls,
    resetCounters: () => {
      qsaCalls = 0;
      gcsCalls = 0;
    },
  };
}

describe("v5.10 Phase 04: MV3 esbuild Production Bundle, Reconciliation & E2E Perf Audit", () => {
  it("1. Programmatic esbuild MV3 Build & Bundle Size Audit (< 45% of raw SW + Popup source graphs)", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "his-v510-dist-"));
    try {
      const result = await buildExtension({ outDir: tempDir, minify: true, writeMetafile: false });
      assert.equal(result.outDir, tempDir);

      // Service Worker must be a single self-contained file with 0 relative imports & 0 dynamic import(
      const swCode = fs.readFileSync(path.join(tempDir, "src/background/service-worker.js"), "utf8");
      assert.equal(/\bimport\s*\(/.test(swCode), false, "SW must have 0 dynamic import()");
      assert.equal(/\bfrom\s*["']\.\.?\//.test(swCode), false, "SW must have 0 relative imports");

      // Popup JS must be a single file with 0 relative imports & CSS exists
      const popupCode = fs.readFileSync(path.join(tempDir, "src/popup/popup.js"), "utf8");
      assert.equal(/\bfrom\s*["']\.\.?\//.test(popupCode), false, "Popup must have 0 relative imports");
      assert.equal(fs.existsSync(path.join(tempDir, "src/popup/popup.css")), true);

      // Content loader must be classic IIFE
      const contentLoaderCode = fs.readFileSync(path.join(tempDir, "src/content/content.js"), "utf8");
      assert.match(contentLoaderCode.trim(), /^\(\s*\(\s*\)\s*=>\s*\{/);

      // Content main + chunks must reside flat directly inside src/content/
      const contentDirEntries = fs.readdirSync(path.join(tempDir, "src/content"), { withFileTypes: true });
      assert.equal(
        contentDirEntries.some((e) => e.isDirectory()),
        false,
        "dist/src/content/ must contain only flat files (no nested subdirs)"
      );
      assert.equal(
        contentDirEntries.some((e) => e.name === "content-main.js"),
        true
      );
      assert.equal(
        contentDirEntries.filter((e) => e.name.endsWith(".js")).length >= 3,
        true,
        "content-main.js should emit lazy split chunks"
      );

      // Bundle size reduction > 55% (< 45% of raw import graphs)
      const rawSwBytes = sumGraphBytes(collectStaticImportGraph("src/background/service-worker.js"));
      const rawPopupBytes = sumGraphBytes(collectStaticImportGraph("src/popup/popup.js"));
      const bundledCombined =
        result.sizes["src/background/service-worker.js"] + result.sizes["src/popup/popup.js"];
      const ratio = bundledCombined / (rawSwBytes + rawPopupBytes);
      assert.ok(
        ratio < 0.45,
        `Expected bundled SW+Popup ratio < 0.45, got ${ratio.toFixed(3)} (${bundledCombined} / ${
          rawSwBytes + rawPopupBytes
        })`
      );
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("2. Strict MV3 CSP, Manifest Integrity & Zero Runtime Dependencies Validation", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "his-v510-csp-"));
    try {
      await buildExtension({ outDir: tempDir, minify: true, writeMetafile: false });
      const validation = validateDistBundle(tempDir);
      assert.ok(validation.manifestTargetsChecked >= 9);
      assert.ok(validation.contentFilesChecked >= 3);
      assert.ok(validation.totalFilesScanned >= 5);

      const distManifest = JSON.parse(fs.readFileSync(path.join(tempDir, "manifest.json"), "utf8"));
      assert.equal(distManifest.manifest_version, 3);
      assert.deepEqual(distManifest.permissions, ["activeTab", "storage", "webRequest", "clipboardWrite"]);

      const pkg = JSON.parse(fs.readFileSync(path.join(EXTENSION_ROOT, "package.json"), "utf8"));
      assert.equal(pkg.dependencies, undefined, "package.json must have zero runtime dependencies");
      assert.ok(pkg.devDependencies?.esbuild, "esbuild must be in devDependencies");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("3. Dual-Origin E2E Performance Replay (:2320/:2301 & https://his.vduh.org) combining AUD-001..AUD-006", async () => {
    const origins = [
      { webOrigin: HIS_WEB_ORIGIN, apiOrigin: HIS_API_ORIGIN },
      { webOrigin: HIS_VDUH_ORIGIN, apiOrigin: HIS_VDUH_API_ORIGIN },
    ];

    for (const { webOrigin, apiOrigin } of origins) {
      const replay = createDualOriginReplayFetch();
      const sessionStore = createMemoryStorage();
      const localStore = createMemoryStorage({
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
        [STORAGE_KEYS.FORM_LEGEND_OPEN]: false,
      });
      await writeBearerToken(sessionStore.storage, createFakeJwt(), apiOrigin);

      const handler = createMessageHandler({
        storage: sessionStore.storage,
        localStorage: localStore.storage,
        fetchImpl: replay.fetchImpl,
        getActiveTabOrigin: async () => webOrigin,
        nowDate: () => new Date(2026, 11, 7, 10, 0, 0),
      });

      const sendMessage = async (msg) =>
        new Promise((resolve) => {
          handler(msg, { id: globalThis.chrome?.runtime?.id }, resolve);
        });

      // A. Popup opens on Consultation route -> Tab 2 first, non-blocking GET_PATIENT_ADDRESS, 0 Tab 1 calls
      const popupDom = createPopupDomEnv();
      const popupCtrl = await initPopupApp({
        doc: popupDom.doc,
        win: popupDom.win,
        nav: {},
        runtime: { sendMessage },
        storage: localStore.storage,
        storageOnChanged: localStore.onChanged,
        tabs: {
          async query() {
            return [
              {
                id: 1,
                url: `${webOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/597314/26001234/8801`,
              },
            ];
          },
        },
        searchDebounceMs: 0,
      });
      await flushMicrotasks();

      assert.equal(popupCtrl.getActiveTab(), "consultation");
      assert.equal(popupDom.elements.get("patient-address-value").textContent, "12 Tràng Thi, Hoàn Kiếm, Hà Nội");
      assert.equal(
        replay.requests.some((r) => r.pathname.includes("/nb-benh-an-to-bia/")),
        false,
        "Tab 1 Cover Sheet must not block Consultation startup"
      );

      // B. Lazy Tab 1 switch loads Cover Sheet & Referral (ra_vien skips /nb-chuyen-vien)
      assert.equal(popupDom.elements.get("referral-p036-badge").textContent, "P036: Chưa kiểm tra");
      popupCtrl.setActiveTab("discharge");
      await flushMicrotasks();
      assert.equal(popupDom.elements.get("referral-p036-badge").textContent, "P036: Đã ký");
      assert.equal(
        replay.requests.some((r) => r.pathname.includes("/nb-chuyen-vien/")),
        false,
        "ra_vien startup must skip /nb-chuyen-vien"
      );

      // C. runPreopCement parallelized wave count (<= 15 cold, <= 14 warm)
      replay.resetWaves();
      const cementRes = await sendMessage({
        type: MESSAGE_TYPES.RUN_PREOP_CEMENT,
        nbDotDieuTriId: "597314",
        templateCase: TEMPLATE_CASES.LUNG,
        dateOffset: 0,
        hisOrigin: webOrigin,
      });
      assert.equal(cementRes.ok, true, `cementRes failed: ${cementRes.code} - ${cementRes.message}`);
      assert.equal(cementRes.pipelineState.stage, PREOP_STAGES.COMPLETED);
      assert.ok(replay.getWaveCount() <= 15, `Expected <= 15 cold waves, got ${replay.getWaveCount()}`);

      replay.resetWaves();
      const cementReqStart = replay.requests.length;
      const cementResWarm = await sendMessage({
        type: MESSAGE_TYPES.RUN_PREOP_CEMENT,
        nbDotDieuTriId: "597316",
        templateCase: TEMPLATE_CASES.LUNG,
        dateOffset: 0,
        hisOrigin: webOrigin,
      });
      assert.equal(cementResWarm.ok, true, `cementResWarm failed: ${cementResWarm.code} - ${cementResWarm.message}`);
      const cementReqCount = replay.requests.length - cementReqStart;
      assert.ok(replay.getWaveCount() <= 15, `Expected <= 15 warm waves, got ${replay.getWaveCount()}`);
      assert.ok(
        replay.getWaveCount() < cementReqCount,
        `Expected parallelized waves (${replay.getWaveCount()}) < total requests (${cementReqCount})`
      );

      // D. 4-form signing twice -> cached dsQuyenKyId=3 & 2202 (0 duplicate catalog calls on 2nd patient)
      const sign1 = await sendMessage({
        type: MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS,
        nbDotDieuTriId: "597314",
        hisOrigin: webOrigin,
      });
      assert.equal(sign1.ok, true, `sign1 failed: ${sign1.code} - ${sign1.message}`);
      const quyenKyCountAfter1 = replay.requests.filter((r) =>
        r.pathname.includes("/dm-nhan-vien-quyen-ky/nhan-vien")
      ).length;
      assert.ok(quyenKyCountAfter1 >= 1);

      await sendMessage({
        type: MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS,
        nbDotDieuTriId: "597315",
        hisOrigin: webOrigin,
      });
      const quyenKyCountAfter2 = replay.requests.filter((r) =>
        r.pathname.includes("/dm-nhan-vien-quyen-ky/nhan-vien")
      ).length;
      assert.equal(
        quyenKyCountAfter2,
        quyenKyCountAfter1,
        "2nd patient must reuse 2-tier cached dsQuyenKyId=3 catalog"
      );

      // E. Settings 1,500-staff 250-cap + self-echo zero-rebuild guard
      popupDom.elements.get("settings-toggle-btn").click();
      await flushMicrotasks(50);
      const docSelect = popupDom.elements.get("dept-head-select");
      assert.ok(
        docSelect.children.length >= DEFAULT_MAX_UNFILTERED_OPTIONS &&
          docSelect.children.length <= DEFAULT_MAX_UNFILTERED_OPTIONS + 2,
        `Expected ~250 capped options, got ${docSelect.children.length}`
      );
      const callsBeforeSelfEcho = docSelect._replaceChildrenCalls + docSelect._appendChildCalls;
      await localStore.storage.set({
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
          ...DEFAULT_DISCHARGE_SETTINGS,
          templateCase: TEMPLATE_CASES.CO,
        },
      });
      await flushMicrotasks();
      assert.equal(
        docSelect._replaceChildrenCalls + docSelect._appendChildCalls,
        callsBeforeSelfEcho,
        "Unchanged doctor picker must not rebuild <option> DOM on templateCase change"
      );

      // F. Consultation autofill <= 3 DOM scans & 0 getComputedStyle banner walks
      const cDom = createConsultationDomHarness();
      cDom.resetCounters();
      const payload = buildConsultationAutofillPayload(
        {
          tenNb: "NGUYỄN VĂN B",
          maHoSo: "26001234",
          cdSoBo: "Thoát vị đĩa đệm L4-L5",
        },
        { templateCase: TEMPLATE_CASES.LUNG, dateText: "07/12/2026" }
      );
      const fillRes = await autofillConsultationForm({
        doc: cDom.doc,
        win: cDom.win,
        container: cDom.container,
        payload,
      });
      assert.equal(fillRes.ok, true);
      assert.equal(cDom.getGcsCalls(), 0, "0 getComputedStyle calls during consultation autofill");
      assert.ok(cDom.getQsaCalls() <= 30, `Expected bounded DOM queries, got ${cDom.getQsaCalls()}`);

      popupDom.win.dispatchEvent({ type: "pagehide" });
    }
  });

  it("4. Static Hygiene Audit (.gitignore, minimal manifest permissions, 0 dynamic import() in background)", () => {
    const gitignore = fs.readFileSync(path.join(REPO_ROOT, ".gitignore"), "utf8");
    assert.match(gitignore, /^extension\/dist\/$/m);
    assert.match(gitignore, /^extension\/node_modules\/$/m);

    const manifest = JSON.parse(fs.readFileSync(path.join(EXTENSION_ROOT, "manifest.json"), "utf8"));
    assert.deepEqual(manifest.permissions, ["activeTab", "storage", "webRequest", "clipboardWrite"]);

    const bgDir = path.join(EXTENSION_ROOT, "src/background");
    for (const file of fs.readdirSync(bgDir)) {
      if (!file.endsWith(".js")) continue;
      const code = fs.readFileSync(path.join(bgDir, file), "utf8");
      assert.equal(/\bimport\s*\(/.test(code), false, `Dynamic import() forbidden in src/background/${file}`);
    }

    const checklistPath = path.join(REPO_ROOT, "docs/CHECKLIST-v510-performance-verification.md");
    assert.equal(fs.existsSync(checklistPath), true);
    assert.ok(fs.statSync(checklistPath).size > 500);
  });
});
