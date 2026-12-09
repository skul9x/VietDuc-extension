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
  PREOP_DIAGNOSIS_SOURCES,
  PREOP_DRUG_ORDER_TYPE,
  PREOP_MISSING_DIAGNOSIS_CODE,
  PREOP_MISSING_DIAGNOSIS_MESSAGE,
  PREOP_STAGES,
  TEMPLATE_CASES,
  TREATMENT_SHEET_FORM_CODE,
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
const PREOP_BASE_FIXTURE_DIR = resolve(__dirname, "fixtures", "preop-597314");
const V58_FIXTURE_DIR = resolve(__dirname, "fixtures", "preop-diagnosis-fallback");

const EXPECTED_V58_FIXTURE_FILES = [
  "noi-tru-admission-only.json",
  "to-dieu-tri-tong-hop-prior-ward.json",
  "noi-tru-bare-ids.json",
  "nb-benh-an-to-bia-598103.json",
  "to-dieu-tri-editor-empty-diagnosis.json",
  "patient-blank-diagnosis.json",
];

// Deterministic local morning clock (2026-12-06 09:15:30 +07:00)
const FIXED_LOCAL_NOW = new Date(2026, 11, 6, 9, 15, 30);
const FIXED_NOW_MS = FIXED_LOCAL_NOW.getTime();
const EXPECTED_TOMORROW_KEY = "2026-12-07";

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

function createDiagnosisReplayFetch({
  scenario = "admission_only", // "admission_only" | "prior_ward" | "bare_ids" | "self_heal_enema" | "self_heal_meal" | "blank"
  patientId = "598101",
  careSheetId = 1291001,
  mealSheetId = 1291010,
} = {}) {
  const fVitals = loadJsonFixture(PREOP_BASE_FIXTURE_DIR, "nb-chi-so-song-597314.json");
  const fEnemaCat = loadJsonFixture(PREOP_BASE_FIXTURE_DIR, "dm-dv-ky-thuat-thut-thao.json");
  const fQuay = loadJsonFixture(PREOP_BASE_FIXTURE_DIR, "dm-quay-tiep-don.json");
  const fKho = loadJsonFixture(PREOP_BASE_FIXTURE_DIR, "kho-thiet-lap-chon-kho.json");
  const fTonKho = loadJsonFixture(PREOP_BASE_FIXTURE_DIR, "kho-ton-kho-21605.json");
  const fMealCat = loadJsonFixture(PREOP_BASE_FIXTURE_DIR, "dm-dv-ky-thuat-pt00.json");
  const fPhieuBefore = loadJsonFixture(PREOP_BASE_FIXTURE_DIR, "phieu-in-597314-007-before.json");
  const fPhieuAfter = loadJsonFixture(PREOP_BASE_FIXTURE_DIR, "phieu-in-597314-007-after.json");

  const fAdmissionNoiTru = loadJsonFixture(V58_FIXTURE_DIR, "noi-tru-admission-only.json");
  const fPriorWardSheets = loadJsonFixture(V58_FIXTURE_DIR, "to-dieu-tri-tong-hop-prior-ward.json");
  const fBareNoiTru = loadJsonFixture(V58_FIXTURE_DIR, "noi-tru-bare-ids.json");
  const fCoverSheet598103 = loadJsonFixture(V58_FIXTURE_DIR, "nb-benh-an-to-bia-598103.json");
  const fEmptyEditor = loadJsonFixture(V58_FIXTURE_DIR, "to-dieu-tri-editor-empty-diagnosis.json");
  const fBlankBundle = loadJsonFixture(V58_FIXTURE_DIR, "patient-blank-diagnosis.json");

  // Full-stock 21605 for clean P088 + diagnosis replay (Agatop & Seduxen in stock)
  for (const item of fTonKho.data) {
    if (item.dichVuId === 46161) {
      item.soLuongKhaDung = 12;
    }
  }

  const requests = [];
  const state = {
    careSheetId,
    mealSheetId,
    createdSheetsById: new Map(),
    backfilledSheetsById: new Map(),
    orderedEnema: false,
    orderedDrugs: [],
    orderedMeals:
      scenario === "self_heal_meal"
        ? [{ id: 8801, dichVuId: 25236, maDichVu: "PT00.Trưa", loaiBuaAnId: 2 }]
        : [],
    deptHeadAgreedBySheet: new Map(),
    signedSheets: new Set(),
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
      if (scenario === "blank") {
        return createJsonResponse({ code: 0, data: structuredClone(fBlankBundle.data.patientDetail) });
      }
      return createJsonResponse({
        code: 0,
        data: {
          id: Number(patientId),
          khoaId: 180,
          nbTongKetRaVien: null,
        },
      });
    }

    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/noi-tru/${patientId}`) {
      if (scenario === "prior_ward") {
        const cloned = structuredClone(fAdmissionNoiTru);
        cloned.data.id = Number(patientId);
        cloned.data.dsCdVaoVien = [];
        cloned.data.dsCdVaoVienId = [];
        cloned.data.dsCdVaoVienKemTheo = [];
        cloned.data.dsCdVaoVienKemTheoId = [];
        cloned.data.cdVaoVien = null;
        cloned.data.maCdVaoVien = null;
        cloned.data.tenCdVaoVien = null;
        return createJsonResponse(cloned);
      }
      if (scenario === "bare_ids") {
        return createJsonResponse(structuredClone(fBareNoiTru));
      }
      if (scenario === "blank") {
        return createJsonResponse({ code: 0, data: structuredClone(fBlankBundle.data.noiTruDetail) });
      }
      const cloned = structuredClone(fAdmissionNoiTru);
      cloned.data.id = Number(patientId);
      return createJsonResponse(cloned);
    }

    if (method === "GET" && pathname === "/api/his/v1/nb-chi-so-song") {
      return createJsonResponse(structuredClone(fVitals));
    }

    if (method === "GET" && pathname === "/api/his/v1/nb-to-dieu-tri/tong-hop") {
      const hasWardFilter = parsedUrl.searchParams.has("dsKhoaChiDinhId");
      if (scenario === "prior_ward") {
        if (hasWardFilter) {
          const sameWardOnly = (fPriorWardSheets.data || []).filter((s) => s.khoaChiDinhId === 180);
          return createJsonResponse({ code: 0, data: sameWardOnly });
        }
        return createJsonResponse(structuredClone(fPriorWardSheets));
      }
      if (scenario === "blank") {
        return createJsonResponse({
          code: 0,
          data: hasWardFilter
            ? structuredClone(fBlankBundle.data.sameWardSheets)
            : structuredClone(fBlankBundle.data.otherWardSheets),
        });
      }
      return createJsonResponse({ code: 0, data: [] });
    }

    if (method === "GET" && pathname === `/api/his/v1/nb-benh-an-to-bia/${patientId}`) {
      if (scenario === "bare_ids") {
        return createJsonResponse(structuredClone(fCoverSheet598103));
      }
      if (scenario === "blank") {
        return createJsonResponse({ code: 0, data: structuredClone(fBlankBundle.data.coverSheetData) });
      }
      return createJsonResponse({ code: 0, data: { id: Number(patientId), lichSuKy: null } });
    }

    if (method === "GET" && pathname === "/api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri") {
      return createJsonResponse({ code: 0, data: false });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-to-dieu-tri") {
      const assignedId = body?.dienBienBenh === "suất ăn" ? state.mealSheetId : state.careSheetId;
      state.createdSheetsById.set(assignedId, structuredClone(body));
      return createJsonResponse({
        code: 0,
        data: {
          id: assignedId,
          nbDotDieuTriId: Number(patientId),
          dienBienBenh: body?.dienBienBenh,
          thoiGianYLenh: body?.thoiGianYLenh,
        },
      });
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
        return createJsonResponse(structuredClone(fEnemaCat));
      }
      if (timKiem === "pt00") {
        return createJsonResponse(structuredClone(fMealCat));
      }
    }

    if (method === "GET" && pathname === "/api/his/v1/dm-quay-tiep-don/theo-tai-khoan") {
      return createJsonResponse(structuredClone(fQuay));
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt/tinh-tien") {
      return createJsonResponse({
        code: 0,
        data: [{ code: 0, nbDichVu: { dichVuId: 17891, giaBaoHiem: 96100, giaKhongBaoHiem: 96100, loaiHinhThanhToanId: 2 } }],
      });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt") {
      state.orderedEnema = true;
      return createJsonResponse({ code: 0, data: [{ code: 0, id: 9901 }] });
    }

    if (method === "GET" && pathname === "/api/his/v1/kho-thiet-lap-chon-kho/theo-tai-khoan") {
      return createJsonResponse(structuredClone(fKho));
    }

    if (method === "PUT" && pathname === "/api/his/v1/kho-ton-kho/tong-hop") {
      return createJsonResponse(structuredClone(fTonKho));
    }

    if (method === "GET" && pathname === "/api/his/v1/nb-dv-thuoc/tong-hop") {
      return createJsonResponse({ code: 0, data: state.orderedDrugs });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc/tinh-tien") {
      return createJsonResponse({
        code: 0,
        data: body.map((item) => ({ code: 0, nbDichVu: { dichVuId: item.nbDichVu.dichVuId } })),
      });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc/tuong-tac-thuoc") {
      return createJsonResponse({ code: 0, data: body.map(() => ({ code: 0 })) });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc") {
      for (const item of body) {
        state.orderedDrugs.push({
          id: 20630000 + state.orderedDrugs.length,
          dichVuId: item.nbDichVu.dichVuId,
          soLuong: item.nbDichVu.soLuong,
        });
      }
      return createJsonResponse({
        code: 0,
        data: body.map((_, idx) => ({ code: 0, id: 20630000 + idx })),
      });
    }

    if (method === "GET" && pathname.startsWith("/api/his/v1/nb-to-dieu-tri/tong-hop/")) {
      const sheetId = Number(pathname.split("/").pop());
      const created = state.createdSheetsById.get(sheetId);
      const backfilled = state.backfilledSheetsById.get(sheetId);
      return createJsonResponse({
        code: 0,
        data: {
          id: sheetId,
          nbDotDieuTriId: Number(patientId),
          yKienTruongKhoa: state.deptHeadAgreedBySheet.get(sheetId) ? "Đồng ý" : null,
          YKienTruongKhoa: state.deptHeadAgreedBySheet.get(sheetId) ? "Đồng ý" : null,
          dsCdChinh: backfilled?.dsCdChinh ?? created?.dsCdChinh ?? [],
          dsCdChinhId: backfilled?.dsCdChinhId ?? created?.dsCdChinhId ?? [],
          dsCdKemTheo: backfilled?.dsCdKemTheo ?? created?.dsCdKemTheo ?? [],
          dsCdKemTheoId: backfilled?.dsCdKemTheoId ?? created?.dsCdKemTheoId ?? [],
        },
      });
    }

    if (method === "PATCH" && pathname.startsWith("/api/his/v1/nb-to-dieu-tri/")) {
      const sheetId = Number(pathname.split("/").pop());
      if (body?.yKienTruongKhoa === "Đồng ý" || body?.YKienTruongKhoa === "Đồng ý") {
        state.deptHeadAgreedBySheet.set(sheetId, true);
      }
      if (Array.isArray(body?.dsCdChinhId) && body.dsCdChinhId.length > 0) {
        state.backfilledSheetsById.set(sheetId, structuredClone(body));
      }
      return createJsonResponse({
        code: 0,
        data: {
          id: sheetId,
          yKienTruongKhoa: state.deptHeadAgreedBySheet.get(sheetId) ? "Đồng ý" : null,
        },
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
      const cloned = structuredClone(fEmptyEditor);
      const sheet = cloned.data.dsToDieuTri[0];
      sheet.id = sheetId;
      sheet.nbDotDieuTriId = Number(patientId);
      sheet.yKienTruongKhoa = state.deptHeadAgreedBySheet.get(sheetId) ? "Đồng ý" : null;
      sheet.YKienTruongKhoa = sheet.yKienTruongKhoa;

      const created = state.createdSheetsById.get(sheetId);
      const backfilled = state.backfilledSheetsById.get(sheetId);
      const diagSource = backfilled ?? created ?? null;
      if (diagSource) {
        sheet.dsCdChinh = structuredClone(diagSource.dsCdChinh ?? []);
        sheet.dsCdChinhId = structuredClone(diagSource.dsCdChinhId ?? []);
        sheet.dsCdKemTheo = structuredClone(diagSource.dsCdKemTheo ?? []);
        sheet.dsCdKemTheoId = structuredClone(diagSource.dsCdKemTheoId ?? []);
        sheet.moTa = diagSource.moTa ?? "";
        sheet.dienBienBenh = created?.dienBienBenh ?? sheet.dienBienBenh;
      }

      if (sheetId === state.mealSheetId || created?.dienBienBenh === "suất ăn") {
        sheet.dienBienBenh = "suất ăn";
        sheet.dsThuoc = [];
        sheet.dsSuatAn = state.orderedMeals.map((m, idx) => ({
          id: m.id ?? 8801 + idx,
          dichVuId: 25236,
          maDichVu: "PT00.Trưa",
        }));
      } else {
        sheet.dsThuoc = state.orderedDrugs.map((d, idx) => ({
          id: d.id ?? 20630000 + idx,
          dichVuId: d.dichVuId,
          sttHienThi: idx + 1,
          thuocChiDinhNgoai: false,
        }));
      }
      return createJsonResponse(cloned);
    }

    if (method === "PATCH" && pathname === "/api/his/v1/nb-to-dieu-tri") {
      // Simulate bare HIS JPA entity omitting nested arrays/labels and returning empty moTaChanDoan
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
          updatedAt: "2026-12-06T09:16:00+07:00",
        })),
      });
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
  initialUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/598101`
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
  initialUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/598101`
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
  activeUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/598101`,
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
        fn(msg, { id: "ext-v58-e2e" }, () => {});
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
        fn(msg, { id: "ext-v58-e2e" }, () => {});
      }
    },
  };

  const handler = createMessageHandler({
    storage: sessionStorage,
    runtimeId: "ext-v58-e2e",
    fetchImpl,
    nowDate: FIXED_LOCAL_NOW,
    nowMs: FIXED_NOW_MS,
    tabs: tabsApi,
    runtime: backgroundRuntime,
  });

  const makeSurfaceRuntime = (listenerSet, senderUrl) => ({
    id: "ext-v58-e2e",
    onMessage: {
      addListener(fn) { listenerSet.add(fn); },
      removeListener(fn) { listenerSet.delete(fn); },
    },
    async sendMessage(msg) {
      return await new Promise((resolve) => {
        handler(msg, { id: "ext-v58-e2e", origin: activeOrigin, url: senderUrl }, resolve);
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

describe("v5.8 Phase 03: Anonymized Diagnosis-Fallback Fixtures, E2E Replay & Static Audit", () => {
  it("1. Full 4-step E2E replay (Care -> Enema -> Medicine -> Meal) on admission-only, cross-ward, and bare-ID anonymized fixtures across Popup, headless content & both HIS origins", async () => {
    // 1A. LAN origin: full 4-step clinical sequence on admission-diagnosis-only patient 598101
    {
      const replay = createDiagnosisReplayFetch({
        scenario: "admission_only",
        patientId: "598101",
        careSheetId: 1291001,
        mealSheetId: 1291010,
      });
      const sessionTracked = createTrackedStorage();
      const localTracked = createTrackedStorage();
      await writeBearerToken(sessionTracked.storage, createFakeJwt(), HIS_API_ORIGIN);

      const activeUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/598101`;
      const bus = createCrossSurfaceBus({
        sessionStorage: sessionTracked.storage,
        fetchImpl: replay.fetchImpl,
        activeOrigin: HIS_WEB_ORIGIN,
        activeUrl,
      });

      const contentDom = createDomEnv(activeUrl);
      const destroyContent = initContentApp({
        doc: contentDom.doc,
        win: contentDom.win,
        runtime: bus.contentRuntime,
        storage: localTracked.storage,
        storageOnChanged: localTracked.storageOnChanged,
        nowDate: FIXED_LOCAL_NOW,
      });
      await flushMicrotasks();
      assert.equal(replay.requests.length, 0, "0 HIS requests on content mount");
      assert.equal(contentDom.doc.getElementById("his-surgery-helper-root"), null);

      const popupDom = createPopupDomFixture(activeUrl);
      await initPopupApp({
        doc: popupDom.doc,
        win: popupDom.win,
        runtime: bus.popupRuntime,
        storage: localTracked.storage,
        storageOnChanged: localTracked.storageOnChanged,
        tabs: bus.tabsApi,
        nowDate: FIXED_LOCAL_NOW,
      });
      const popupDom2 = createPopupDomFixture(activeUrl);
      await initPopupApp({
        doc: popupDom2.doc,
        win: popupDom2.win,
        runtime: bus.popupRuntime,
        storage: localTracked.storage,
        storageOnChanged: localTracked.storageOnChanged,
        tabs: bus.tabsApi,
        nowDate: FIXED_LOCAL_NOW,
      });

      // Step 1: Chăm sóc cấp 2 (Popup) -> lazy cross-ward lookup -> admission diagnosis S12.90 + V27.1
      popupDom.els["tab-consultation"].click();
      popupDom2.els["tab-consultation"].click();
      await flushMicrotasks();
      popupDom.els["preop-care-btn"].click();
      await flushMicrotasks();

      const carePost = replay.requests.find(
        (r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-to-dieu-tri"
      );
      assert.ok(carePost, "Care POST /nb-to-dieu-tri must execute");
      assert.equal(carePost.body.dienBienBenh, PREOP_CARE_PROGRESS_BY_CASE[TEMPLATE_CASES.LUNG]);
      assert.deepEqual(carePost.body.dsCdChinhId, [8606]);
      assert.deepEqual(carePost.body.dsCdKemTheoId, [15528]);
      assert.equal(carePost.body.dsCdChinh[0].ma, "S12.90");
      assert.equal(carePost.body.dsMoTaChinh[0].maChanDoan, "S12.90");
      assert.equal(carePost.body.dsMoTaKemTheo[0].maChanDoan, "V27.1");
      assert.equal(carePost.body.moTaChanDoan.dsCdChinh[0].maChanDoan, "S12.90");
      assert.equal(carePost.body.moTaChanDoan.dsCdKemTheo[0].maChanDoan, "V27.1");
      assert.match(carePost.body.moTa, /S12\.90.*V27\.1/);

      const careStatusBox = popupDom.els["preop-status"].querySelector(".status-box");
      assert.ok(careStatusBox);
      assert.ok(careStatusBox.className.includes("status-warning"));
      assert.match(careStatusBox.textContent, /Đã tạo Chăm sóc cấp 2.*lưu ý/);
      assert.match(careStatusBox.textContent, /CĐ vào viện \(S12\.90\)/);
      assert.equal(popupDom2.els["preop-care-btn"].disabled, true);
      assert.equal(popupDom2.els["preop-enema-btn"].disabled, false);

      // Step 2: Thụt tháo (Popup 2) -> 0 trinh-ky calls
      popupDom2.els["preop-enema-btn"].click();
      await flushMicrotasks();

      assert.equal(
        replay.requests.some((r) => r.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"),
        false,
        "Enema must NOT trigger trinh-ky"
      );
      assert.equal(popupDom2.els["preop-enema-btn"].disabled, true);
      assert.equal(popupDom2.els["preop-medicine-btn"].disabled, false);
      assert.equal(popupDom.els["preop-medicine-btn"].disabled, false);

      // Step 3: Thuốc cbm cs (Popup) -> bare PATCH response -> complete P088 trinh-ky payload
      const medReqStart = replay.requests.length;
      popupDom.els["preop-medicine-btn"].click();
      await flushMicrotasks();

      const medReqs = replay.requests.slice(medReqStart);
      assert.equal(
        medReqs.filter(
          (r) => r.method === "PATCH" && r.pathname === "/api/his/v1/nb-to-dieu-tri/1291001"
        ).length,
        1,
        "Already-populated sheet issues only 1 PATCH (Đồng ý) and skips self-heal diagnosis PATCH"
      );
      const medTrinhKy = medReqs.find(
        (r) => r.method === "POST" && r.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"
      );
      assert.ok(medTrinhKy);
      assert.equal(medTrinhKy.body.baoCaoId, TREATMENT_SHEET_REPORT_ID);
      assert.equal(medTrinhKy.body.soPhieu, "1291001");
      const signedCareSheet = medTrinhKy.body.duLieu?.dsToDieuTri?.[0];
      assert.ok(signedCareSheet);
      assert.deepEqual(signedCareSheet.dsCdChinhId, [8606]);
      assert.deepEqual(signedCareSheet.dsCdKemTheoId, [15528]);
      assert.equal(signedCareSheet.dsCdChinh[0].ma, "S12.90");
      assert.equal(signedCareSheet.dsThuoc.length, 2);
      assert.equal(signedCareSheet.YKienTruongKhoa, "Đồng ý");
      assert.equal(signedCareSheet.yKienTruongKhoa, "Đồng ý");
      assert.equal(
        medReqs.some((r) => r.method === "PUT" && r.pathname === "/api/his/v1/nb-dich-vu/stt-hien-thi"),
        true
      );
      assert.equal(popupDom2.els["preop-medicine-btn"].disabled, true);
      assert.match(popupDom2.els["preop-stage-badge"].textContent, /Đã xong 3 bước CBM/);

      // Step 4: Suất ăn (Popup) -> meal sheet & P088 carry admission diagnosis + yellow warning
      const tomorrowKey = buildPreopDateOptions(FIXED_LOCAL_NOW)[1].dateKey;
      assert.equal(tomorrowKey, EXPECTED_TOMORROW_KEY);
      const mealReqStart = replay.requests.length;
      popupDom.els["preop-meal-btn"].click();
      await flushMicrotasks();

      const mealReqs = replay.requests.slice(mealReqStart);
      const mealCreate = mealReqs.find(
        (r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-to-dieu-tri"
      );
      assert.ok(mealCreate);
      assert.equal(mealCreate.body.dienBienBenh, "suất ăn");
      assert.equal(mealCreate.body.thoiGianYLenh, `${EXPECTED_TOMORROW_KEY} 06:00:00`);
      assert.deepEqual(mealCreate.body.dsCdChinhId, [8606]);
      assert.deepEqual(mealCreate.body.dsCdKemTheoId, [15528]);

      const mealTrinhKy = mealReqs.find(
        (r) => r.method === "POST" && r.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"
      );
      assert.ok(mealTrinhKy);
      assert.equal(mealTrinhKy.body.soPhieu, "1291010");
      assert.deepEqual(mealTrinhKy.body.duLieu.dsToDieuTri[0].dsCdChinhId, [8606]);
      assert.deepEqual(mealTrinhKy.body.duLieu.dsToDieuTri[0].dsCdKemTheoId, [15528]);

      const mealStatusBox = popupDom.els["preop-status"].querySelector(".status-box");
      assert.ok(mealStatusBox);
      assert.ok(mealStatusBox.className.includes("status-warning"));
      assert.match(mealStatusBox.textContent, /Đã đặt Suất ăn.*ký P088 thành công \(lưu ý\)/);
      assert.match(mealStatusBox.textContent, /CĐ vào viện \(S12\.90\)/);
      assert.equal(popupDom.els["preop-meal-btn"].disabled, true);

      assert.equal(contentDom.win.getReloadCount(), 0);
      assert.equal(popupDom.win.getReloadCount(), 0);
      assert.equal(bus.getTabReloadCalls(), 0);

      popupDom.win.dispatchEvent({ type: "pagehide" });
      popupDom2.win.dispatchEvent({ type: "pagehide" });
      destroyContent();
    }

    // 1B. https://his.vduh.org Popup replay on admission-diagnosis-only patient
    {
      const vduhReplay = createDiagnosisReplayFetch({
        scenario: "admission_only",
        patientId: "598101",
        careSheetId: 1291002,
      });
      const sessionTracked = createTrackedStorage();
      const localTracked = createTrackedStorage();
      await writeBearerToken(sessionTracked.storage, createFakeJwt(), HIS_VDUH_API_ORIGIN);

      const vduhUrl = `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/598101`;
      const bus = createCrossSurfaceBus({
        sessionStorage: sessionTracked.storage,
        fetchImpl: vduhReplay.fetchImpl,
        activeOrigin: HIS_VDUH_ORIGIN,
        activeUrl: vduhUrl,
      });

      const contentDom = createDomEnv(vduhUrl);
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

      const vduhPopup = createPopupDomFixture(vduhUrl);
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

      const pStatusSlot = vduhPopup.els["preop-status"];
      assert.equal(pStatusSlot.hidden, false);
      const pStatusBox = pStatusSlot.querySelector(".status-box");
      assert.ok(pStatusBox);
      assert.ok(pStatusBox.className.includes("status-warning"));
      assert.match(pStatusBox.textContent, /CĐ vào viện \(S12\.90\)/);
      assert.equal(vduhReplay.requests.every((r) => r.origin === HIS_VDUH_API_ORIGIN), true);
      assert.equal(vduhPopup.win.getReloadCount(), 0);
      assert.equal(contentDom.win.getReloadCount(), 0);

      vduhPopup.win.dispatchEvent({ type: "pagehide" });
      destroyContent();
    }

    // 1C. Transferred patient (prior-ward sheet M51.1) & bare-ID hydration (cover sheet S06.00)
    {
      const sessionStorage = createTrackedStorage().storage;
      await writeBearerToken(sessionStorage, createFakeJwt(), HIS_API_ORIGIN);

      // Prior-ward transfer replay (598102)
      const transferReplay = createDiagnosisReplayFetch({
        scenario: "prior_ward",
        patientId: "598102",
        careSheetId: 1292001,
      });
      const transferHandler = createMessageHandler({
        storage: sessionStorage,
        runtimeId: "ext-v58-transfer",
        fetchImpl: transferReplay.fetchImpl,
        nowDate: FIXED_LOCAL_NOW,
        nowMs: FIXED_NOW_MS,
      });
      const transferRes = await new Promise((resolvePromise) => {
        transferHandler(
          {
            type: MESSAGE_TYPES.RUN_PREOP_CARE_LEVEL2,
            nbDotDieuTriId: "598102",
            templateCase: TEMPLATE_CASES.LUNG,
          },
          {
            id: "ext-v58-transfer",
            origin: HIS_WEB_ORIGIN,
            url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/598102`,
          },
          resolvePromise
        );
      });
      assert.equal(transferRes.ok, true);
      assert.equal(transferRes.diagnosisFallback.source, PREOP_DIAGNOSIS_SOURCES.OTHER_WARD_SHEET);
      assert.equal(transferRes.diagnosisFallback.summaryLabel, "M51.1");
      assert.match(transferRes.warnings[0], /khoa khác \(M51\.1\)/);
      const transferPost = transferReplay.requests.find(
        (r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-to-dieu-tri"
      );
      assert.deepEqual(transferPost.body.dsCdChinhId, [9214]);
      assert.equal(transferPost.body.dsCdChinh[0].ma, "M51.1");

      // Bare-ID noi-tru + cover sheet hydration replay (598103)
      const bareReplay = createDiagnosisReplayFetch({
        scenario: "bare_ids",
        patientId: "598103",
        careSheetId: 1293001,
      });
      const bareHandler = createMessageHandler({
        storage: sessionStorage,
        runtimeId: "ext-v58-bare",
        fetchImpl: bareReplay.fetchImpl,
        nowDate: FIXED_LOCAL_NOW,
        nowMs: FIXED_NOW_MS,
      });
      const bareRes = await new Promise((resolvePromise) => {
        bareHandler(
          {
            type: MESSAGE_TYPES.RUN_PREOP_CARE_LEVEL2,
            nbDotDieuTriId: "598103",
            templateCase: TEMPLATE_CASES.CO,
          },
          {
            id: "ext-v58-bare",
            origin: HIS_WEB_ORIGIN,
            url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/598103`,
          },
          resolvePromise
        );
      });
      assert.equal(bareRes.ok, true);
      assert.equal(
        bareReplay.requests.some(
          (r) => r.method === "GET" && r.pathname === "/api/his/v1/nb-benh-an-to-bia/598103"
        ),
        true,
        "Must lazily fetch nb-benh-an-to-bia/598103 to hydrate bare dsCdChinhId"
      );
      const barePost = bareReplay.requests.find(
        (r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-to-dieu-tri"
      );
      assert.deepEqual(barePost.body.dsCdChinhId, [15353]);
      assert.equal(barePost.body.dsCdChinh[0].ma, "S06.00");
      assert.equal(barePost.body.dsCdChinh[0].ten, "Chấn động não");
      assert.equal(barePost.body.dsMoTaChinh[0].maChanDoan, "S06.00");
      assert.match(barePost.body.moTa, /S06\.00 - Chấn động não/);
    }
  });

  it("2. Self-healing E2E replay (ENEMA_ORDERED + pendingMealsByDate) and fail-fast MISSING_DIAGNOSIS replay on 100%-blank chart", async () => {
    // 2A. ENEMA_ORDERED empty-diagnosis sheet self-healing via Thuốc cbm cs
    {
      const replay = createDiagnosisReplayFetch({
        scenario: "self_heal_enema",
        patientId: "598101",
        careSheetId: 1291005,
      });
      const sessionTracked = createTrackedStorage();
      const localTracked = createTrackedStorage();
      await writeBearerToken(sessionTracked.storage, createFakeJwt(), HIS_API_ORIGIN);
      await writePreopSessionState(
        {
          apiOrigin: HIS_API_ORIGIN,
          patientId: "598101",
          signerNhanVienId: 11152,
          state: {
            stage: PREOP_STAGES.ENEMA_ORDERED,
            toDieuTriId: 1291005,
            thoiGianYLenh: "2026-12-06 09:00:00",
            templateCase: TEMPLATE_CASES.LUNG,
          },
          nowMs: FIXED_NOW_MS,
        },
        sessionTracked.storage
      );

      const activeUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/598101`;
      const bus = createCrossSurfaceBus({
        sessionStorage: sessionTracked.storage,
        fetchImpl: replay.fetchImpl,
        activeOrigin: HIS_WEB_ORIGIN,
        activeUrl,
      });
      const popupDom = createPopupDomFixture(activeUrl);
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
      assert.equal(popupDom.els["preop-medicine-btn"].disabled, false);

      popupDom.els["preop-medicine-btn"].click();
      await flushMicrotasks();

      const backfillPatch = replay.requests.find(
        (r) =>
          r.method === "PATCH" &&
          r.pathname === "/api/his/v1/nb-to-dieu-tri/1291005" &&
          Array.isArray(r.body?.dsCdChinhId) &&
          r.body.dsCdChinhId.length > 0
      );
      assert.ok(backfillPatch, "Expected self-healing PATCH /nb-to-dieu-tri/1291005");
      assert.deepEqual(backfillPatch.body.dsCdChinhId, [8606]);
      assert.deepEqual(backfillPatch.body.dsCdKemTheoId, [15528]);
      assert.equal(backfillPatch.body.dsMoTaChinh[0].maChanDoan, "S12.90");
      assert.match(backfillPatch.body.moTa, /S12\.90.*V27\.1/);

      const trinhKy = replay.requests.find(
        (r) => r.method === "POST" && r.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"
      );
      assert.ok(trinhKy);
      const signedSheet = trinhKy.body.duLieu?.dsToDieuTri?.[0];
      assert.deepEqual(signedSheet.dsCdChinhId, [8606]);
      assert.equal(signedSheet.dsThuoc.length, 2);

      const statusBox = popupDom.els["preop-status"].querySelector(".status-box");
      assert.ok(statusBox);
      assert.ok(statusBox.className.includes("status-warning"));
      assert.match(statusBox.textContent, /Đã tự bổ sung CĐ vào viện \(S12\.90\) trước khi ký P088/);
      assert.match(popupDom.els["preop-stage-badge"].textContent, /Đã xong 3 bước CBM/);
      assert.equal(popupDom.els["preop-medicine-btn"].disabled, true);
      popupDom.win.dispatchEvent({ type: "pagehide" });
    }

    // 2B. pendingMealsByDate empty-diagnosis sheet self-healing on Suất ăn retry
    {
      const replay = createDiagnosisReplayFetch({
        scenario: "self_heal_meal",
        patientId: "598101",
        mealSheetId: 1291010,
      });
      const sessionTracked = createTrackedStorage();
      const localTracked = createTrackedStorage();
      await writeBearerToken(sessionTracked.storage, createFakeJwt(), HIS_API_ORIGIN);
      await writePreopSessionState(
        {
          apiOrigin: HIS_API_ORIGIN,
          patientId: "598101",
          signerNhanVienId: 11152,
          state: {
            stage: PREOP_STAGES.IDLE,
            pendingMealsByDate: {
              [EXPECTED_TOMORROW_KEY]: {
                toDieuTriId: 1291010,
                thoiGianYLenh: `${EXPECTED_TOMORROW_KEY} 06:00:00`,
                mealOrdered: true,
              },
            },
          },
          nowMs: FIXED_NOW_MS,
        },
        sessionTracked.storage
      );

      const activeUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/598101`;
      const bus = createCrossSurfaceBus({
        sessionStorage: sessionTracked.storage,
        fetchImpl: replay.fetchImpl,
        activeOrigin: HIS_WEB_ORIGIN,
        activeUrl,
      });
      const popupDom = createPopupDomFixture(activeUrl);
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
      popupDom.els["preop-meal-btn"].click();
      await flushMicrotasks();

      assert.equal(
        replay.requests.some((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-to-dieu-tri"),
        false,
        "Meal retry must reuse pending sheet without creating a duplicate"
      );
      assert.equal(
        replay.requests.some((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-dv-suat-an"),
        false,
        "Meal retry must not duplicate PT00.Trưa order"
      );
      const mealPatch = replay.requests.find(
        (r) =>
          r.method === "PATCH" &&
          r.pathname === "/api/his/v1/nb-to-dieu-tri/1291010" &&
          Array.isArray(r.body?.dsCdChinhId) &&
          r.body.dsCdChinhId.length > 0
      );
      assert.ok(mealPatch, "Expected self-healing PATCH /nb-to-dieu-tri/1291010");
      assert.deepEqual(mealPatch.body.dsCdChinhId, [8606]);

      const mealTrinhKy = replay.requests.find(
        (r) => r.method === "POST" && r.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"
      );
      assert.ok(mealTrinhKy);
      assert.deepEqual(mealTrinhKy.body.duLieu.dsToDieuTri[0].dsCdChinhId, [8606]);

      const statusBox = popupDom.els["preop-status"].querySelector(".status-box");
      assert.ok(statusBox);
      assert.ok(statusBox.className.includes("status-warning"));
      assert.match(statusBox.textContent, /Đã tự bổ sung CĐ vào viện \(S12\.90\) trước khi ký P088/);
      assert.equal(popupDom.els["preop-meal-btn"].disabled, true);
      popupDom.win.dispatchEvent({ type: "pagehide" });
    }

    // 2C. 100%-blank diagnosis chart fails fast with MISSING_DIAGNOSIS and zero orphan sheets
    {
      const replay = createDiagnosisReplayFetch({
        scenario: "blank",
        patientId: "598104",
      });
      const sessionTracked = createTrackedStorage();
      const localTracked = createTrackedStorage();
      await writeBearerToken(sessionTracked.storage, createFakeJwt(), HIS_API_ORIGIN);

      const activeUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/598104`;
      const bus = createCrossSurfaceBus({
        sessionStorage: sessionTracked.storage,
        fetchImpl: replay.fetchImpl,
        activeOrigin: HIS_WEB_ORIGIN,
        activeUrl,
      });
      const popupDom = createPopupDomFixture(activeUrl);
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

      // Care attempt -> blocked before ton-tai-to-dieu-tri / POST nb-to-dieu-tri
      popupDom.els["preop-care-btn"].click();
      await flushMicrotasks();

      const careErrBox = popupDom.els["preop-status"].querySelector(".status-box");
      assert.ok(careErrBox);
      assert.ok(careErrBox.className.includes("status-error"));
      assert.equal(careErrBox.textContent, PREOP_MISSING_DIAGNOSIS_MESSAGE);
      assert.equal(popupDom.els["preop-care-btn"].disabled, false);
      assert.match(popupDom.els["preop-stage-badge"].textContent, /Bước 1\/3: Chờ CS cấp 2/);

      // Meal attempt -> blocked before ton-tai-to-dieu-tri / POST nb-to-dieu-tri / POST nb-dv-suat-an
      popupDom.els["preop-meal-btn"].click();
      await flushMicrotasks();

      const mealErrBox = popupDom.els["preop-status"].querySelector(".status-box");
      assert.ok(mealErrBox);
      assert.ok(mealErrBox.className.includes("status-error"));
      assert.equal(mealErrBox.textContent, PREOP_MISSING_DIAGNOSIS_MESSAGE);
      assert.equal(popupDom.els["preop-meal-btn"].disabled, false);

      assert.equal(
        replay.requests.some((r) => r.pathname === "/api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri"),
        false,
        "Pre-flight guard must abort before ton-tai-to-dieu-tri"
      );
      assert.equal(
        replay.requests.some((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-to-dieu-tri"),
        false,
        "Blank chart must create 0 treatment sheets"
      );
      assert.equal(
        replay.requests.some((r) => r.method === "POST" && r.pathname === "/api/his/v1/nb-dv-suat-an"),
        false
      );
      assert.equal(
        replay.requests.some((r) => r.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"),
        false
      );

      // Verify state remains clean IDLE with empty pendingMealsByDate
      const stateCheck = await new Promise((resolvePromise) => {
        bus.handler(
          { type: MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE, nbDotDieuTriId: "598104" },
          { id: "ext-v58-e2e", origin: HIS_WEB_ORIGIN, url: activeUrl },
          resolvePromise
        );
      });
      assert.equal(stateCheck.ok, true);
      assert.equal(stateCheck.pipelineState.stage, PREOP_STAGES.IDLE);
      assert.deepEqual(stateCheck.pipelineState.pendingMealsByDate, {});
      assert.deepEqual(stateCheck.pipelineState.mealOrderedDates, []);
      assert.equal(PREOP_MISSING_DIAGNOSIS_CODE, "MISSING_DIAGNOSIS");

      popupDom.win.dispatchEvent({ type: "pagehide" });
    }
  });

  it("3. Static security, MV3 purity, .toISOString(), checklist, and PII/JWT fixture hygiene audits", () => {
    const checklistPath = resolve(REPO_ROOT, "docs/CHECKLIST-v58-preop-diagnosis-fallback.md");
    assert.equal(existsSync(checklistPath), true, "v5.8 QA checklist must exist");
    const checklist = readFileSync(checklistPath, "utf8");
    assert.equal(checklist.includes("10.212.1.100:2320"), true);
    assert.equal(checklist.includes("his.vduh.org"), true);
    assert.equal(checklist.includes("MISSING_DIAGNOSIS"), true);
    assert.equal(checklist.includes("P088"), true);

    // Verify all 6 fixtures exist, parse cleanly with code === 0, and contain no traces, JWTs, or PII
    const actualFixtures = readdirSync(V58_FIXTURE_DIR).sort();
    assert.deepEqual(actualFixtures, [...EXPECTED_V58_FIXTURE_FILES].sort());
    const rawJwtPrefix = "eyJ" + "hbGciOi";
    const fullJwtRegex = new RegExp("\\b" + "eyJ" + "[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{4,}\\b");
    const emailRegex = /[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;

    for (const file of EXPECTED_V58_FIXTURE_FILES) {
      const rawText = readFileSync(resolve(V58_FIXTURE_DIR, file), "utf8");
      const parsed = JSON.parse(rawText);
      assert.equal(parsed.code, 0, `${file} must have code === 0`);
      assert.equal(rawText.includes('"trace"'), false, `Server trace leaked in ${file}`);
      assert.equal(rawText.includes(rawJwtPrefix), false, `JWT prefix leaked in ${file}`);
      assert.equal(fullJwtRegex.test(rawText), false, `JWT token leaked in ${file}`);

      let emailMatch;
      emailRegex.lastIndex = 0;
      while ((emailMatch = emailRegex.exec(rawText)) !== null) {
        assert.equal(
          emailMatch[1].endsWith(".invalid"),
          true,
          `Real email domain leaked in ${file}: ${emailMatch[0]}`
        );
      }
    }

    // Zero setAccessLevel or TRUSTED_AND_UNTRUSTED_CONTEXTS anywhere in extension/src/
    const srcFiles = walkFiles(resolve(EXTENSION_ROOT, "src"));
    for (const fullPath of srcFiles) {
      const code = readFileSync(fullPath, "utf8");
      assert.equal(code.includes("setAccessLevel"), false, `setAccessLevel forbidden in ${fullPath}`);
      assert.equal(
        code.includes("TRUSTED_AND_UNTRUSTED_CONTEXTS"),
        false,
        `TRUSTED_AND_UNTRUSTED_CONTEXTS forbidden in ${fullPath}`
      );
    }

    // Zero .toISOString() in preop-domain.js and preop-service.js executable code
    for (const rel of ["src/shared/preop-domain.js", "src/background/preop-service.js"]) {
      const codeNoComments = stripJsComments(readFileSync(resolve(EXTENSION_ROOT, rel), "utf8"));
      assert.equal(codeNoComments.includes(".toISOString"), false, `.toISOString forbidden in ${rel}`);
    }

    // Pure shared modules: zero chrome.*, window, or document references in executable code
    for (const rel of [
      "src/shared/constants.js",
      "src/shared/preop-domain.js",
      "src/shared/ui-helpers.js",
    ]) {
      const codeNoComments = stripJsComments(readFileSync(resolve(EXTENSION_ROOT, rel), "utf8"));
      assert.equal(/\bchrome\.|\bwindow\b|\bdocument\b/.test(codeNoComments), false, `Purity violated in ${rel}`);
    }

    // Manifest permissions & host_permissions unchanged; package.json has zero runtime dependencies
    const manifest = JSON.parse(readFileSync(resolve(EXTENSION_ROOT, "manifest.json"), "utf8"));
    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, ["activeTab", "storage", "webRequest", "clipboardWrite"]);
    assert.deepEqual(manifest.host_permissions, [
      `${HIS_WEB_ORIGIN}/*`,
      `${HIS_API_ORIGIN}/*`,
      `${HIS_VDUH_ORIGIN}/*`,
      `${HIS_VDUH_API_ORIGIN}/*`,
    ]);
    const pkg = JSON.parse(readFileSync(resolve(EXTENSION_ROOT, "package.json"), "utf8"));
    assert.equal(pkg.dependencies, undefined);

    // Zero raw JWT headers across entire extension/
    for (const fullPath of walkFiles(EXTENSION_ROOT)) {
      const content = readFileSync(fullPath, "utf8");
      assert.equal(content.includes(rawJwtPrefix), false, `Raw JWT found in ${fullPath}`);
    }
  });
});
