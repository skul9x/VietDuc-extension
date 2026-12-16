import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { validateDistBundle } from "../scripts/build.mjs";
import {
  CLINIC_DEFAULT_CONSULTATION_DEPARTMENT,
  DEFAULT_DISCHARGE_SETTINGS,
  EXTRACT_REPORT_ID,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  P205_L2_ITEM_STATUSES,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import { parseHisRoute } from "../src/shared/url-parser.js";
import * as uiHelpers from "../src/shared/ui-helpers.js";
import * as consultationDomain from "../src/shared/consultation-domain.js";
import {
  captureBearerFromHeaders,
  createMessageHandler,
} from "../src/background/his-api-service.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(EXTENSION_ROOT, "..");
const P205_L2_FIXTURE_DIR = path.resolve(__dirname, "fixtures", "p205-level2-604362");
const CLINIC_FIXTURE_DIR = path.resolve(__dirname, "fixtures", "clinic-consultation-609248");

const VALID_NOW_MS = Date.UTC(2026, 11, 12, 13, 0, 0);
const VALID_EXP_SEC = Math.floor(VALID_NOW_MS / 1000) + 7200;

function readJsonFixture(dirPath, filename) {
  return JSON.parse(fs.readFileSync(path.join(dirPath, filename), "utf8"));
}

function toBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const byte of bytes) {
    bin += String.fromCharCode(byte);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function createSyntheticJwt({ nhanVienId, ma, ten, exp = VALID_EXP_SEC }) {
  const header = toBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = toBase64Url(
    JSON.stringify({
      nhanVienId,
      user_name: ma,
      full_name: ten,
      exp,
    })
  );
  return `${header}.${payload}.synthetic-test-sig`;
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
      listenerCount() {
        return listeners.size;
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
          } else if (keys && typeof keys === "object" && !Array.isArray(keys) && k in keys) {
            out[k] = structuredClone(keys[k]);
          }
        }
        return out;
      },
      async set(items) {
        const changes = {};
        for (const [k, v] of Object.entries(items ?? {})) {
          changes[k] = { oldValue: store.get(k), newValue: structuredClone(v) };
          store.set(k, structuredClone(v));
        }
        for (const fn of listeners) {
          fn(changes, "local");
        }
      },
      async remove(keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        const changes = {};
        for (const k of list) {
          if (store.has(k)) {
            changes[k] = { oldValue: store.get(k), newValue: undefined };
            store.delete(k);
          }
        }
        if (Object.keys(changes).length > 0) {
          for (const fn of listeners) {
            fn(changes, "local");
          }
        }
      },
    },
  };
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function flushMicrotasks(rounds = 15) {
  let chain = Promise.resolve();
  for (let i = 0; i < rounds; i += 1) {
    chain = chain.then(() => undefined);
  }
  return chain.then(() => new Promise((r) => setTimeout(r, 20)));
}

function createPopupDomEnv() {
  const popupHtml = fs.readFileSync(path.join(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
  const elements = new Map();

  function makeEl(tagName) {
    const listeners = new Map();
    const attrs = new Map();
    const children = [];
    let id = "";
    let className = "";
    let textContent = "";
    let hidden = false;
    let disabled = false;
    let selected = false;
    let value = "";
    const el = {
      tagName: tagName.toUpperCase(),
      style: {},
      children,
      get options() {
        return children.filter((c) => c.tagName === "OPTION");
      },
      get id() {
        return id;
      },
      set id(v) {
        id = String(v ?? "");
        attrs.set("id", id);
        if (id) elements.set(id, el);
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
      get value() {
        return value;
      },
      set value(v) {
        value = String(v ?? "");
      },
      get textContent() {
        return children.length === 0
          ? textContent
          : textContent + children.map((c) => c.textContent).join("");
      },
      set textContent(v) {
        textContent = String(v ?? "");
        children.length = 0;
      },
      appendChild(child) {
        if (child?.tagName === "FRAGMENT") {
          for (const grandChild of child.children) {
            children.push(grandChild);
          }
          return child;
        }
        children.push(child);
        return child;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === "id") this.id = v;
        if (k === "class") this.className = v;
        if (k === "hidden") this.hidden = true;
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      removeAttribute(k) {
        attrs.delete(k);
        if (k === "hidden") this.hidden = false;
      },
      focus() {},
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(evt) {
        const event = {
          type: evt.type,
          target: el,
          currentTarget: el,
          key: evt.key ?? "",
          ctrlKey: Boolean(evt.ctrlKey),
          metaKey: Boolean(evt.metaKey),
          defaultPrevented: false,
          preventDefault() {
            this.defaultPrevented = true;
          },
          stopPropagation() {},
          ...evt,
        };
        for (const fn of listeners.get(evt.type) ?? []) {
          fn(event);
        }
        return !event.defaultPrevented;
      },
      click() {
        if (disabled) return;
        this.dispatchEvent({ type: "click" });
      },
    };
    return el;
  }

  for (const match of popupHtml.matchAll(/<([a-z0-9-]+)\b([^>]*)>/gi)) {
    const tagName = match[1];
    const attrStr = match[2];
    const idMatch = /\bid="([^"]+)"/i.exec(attrStr);
    if (!idMatch) continue;
    const el = makeEl(tagName);
    el.id = idMatch[1];
    if (/\bhidden\b/i.test(attrStr)) el.hidden = true;
    if (/\bdisabled\b/i.test(attrStr)) el.disabled = true;
    const classMatch = /\bclass="([^"]*)"/i.exec(attrStr);
    if (classMatch) el.className = classMatch[1];
    const roleMatch = /\brole="([^"]*)"/i.exec(attrStr);
    if (roleMatch) el.setAttribute("role", roleMatch[1]);
  }

  const tabListEl = makeEl("div");
  tabListEl.setAttribute("role", "tablist");

  const winListeners = new Map();
  const docListeners = new Map();
  const doc = {
    visibilityState: "visible",
    getElementById(id) {
      return elements.get(id) ?? null;
    },
    querySelector(sel) {
      if (sel === '[role="tablist"]') return tabListEl;
      return null;
    },
    querySelectorAll() {
      return [];
    },
    createElement(tag) {
      return makeEl(tag);
    },
    createDocumentFragment() {
      return makeEl("fragment");
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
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
    dispatchEvent(evt) {
      for (const fn of winListeners.get(evt.type) ?? []) {
        fn({ type: evt.type, target: win, ...evt });
      }
    },
    setTimeout,
    clearTimeout,
  };

  return { doc, win, elements };
}

function createRuntimeBridge(handler, webOrigin) {
  const listeners = new Set();
  return {
    id: "ext-v514-phase04",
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
      return new Promise((resolve) => {
        const ret = handler(
          msg,
          { id: "ext-v514-phase04", origin: webOrigin, url: `${webOrigin}/popup.html` },
          resolve
        );
        if (ret === false) {
          resolve(undefined);
        }
      });
    },
  };
}

function createV514FixtureServer() {
  const fDotDieuTri609248 = readJsonFixture(CLINIC_FIXTURE_DIR, "dot-dieu-tri-609248-outpatient.json");
  const fBienBanList609248 = readJsonFixture(CLINIC_FIXTURE_DIR, "bien-ban-hoi-chan-609248-list.json");
  const fPhieuIn604362Pending = readJsonFixture(
    P205_L2_FIXTURE_DIR,
    "phieu-in-604362-l1-signed-l2-pending.json"
  );
  const fPhieuIn604362Assigned = readJsonFixture(
    P205_L2_FIXTURE_DIR,
    "phieu-in-604362-l2-assigned.json"
  );
  const fTrinhKyL2Resp = readJsonFixture(P205_L2_FIXTURE_DIR, "trinh-ky-p205-l2-response.json");
  const fQuyenKy2202 = readJsonFixture(P205_L2_FIXTURE_DIR, "quyen-ky-2202-sample.json");

  let clinicL1Signed = false;
  let patient604362L2Signed = false;
  const requests = [];
  const trinhKyRequests = [];

  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const method = String(options.method ?? "GET").toUpperCase();
    const body = options.body ? JSON.parse(String(options.body)) : null;
    requests.push({
      origin: parsed.origin,
      pathname: parsed.pathname,
      search: parsed.search,
      method,
      body,
    });

    if (parsed.pathname.includes("/nb-dot-dieu-tri/noi-tru/")) {
      throw new Error(`Unexpected inpatient noi-tru RPC on clinic flow: ${parsed.pathname}`);
    }

    if (method === "GET" && parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/609248") {
      return jsonResponse(structuredClone(fDotDieuTri609248));
    }

    if (method === "GET" && parsed.pathname === "/api/his/v1/nb-bien-ban-hoi-chan") {
      return jsonResponse(structuredClone(fBienBanList609248));
    }

    if (method === "GET" && parsed.pathname === "/api/his/v1/nb-bien-ban-hoi-chan/138902") {
      return jsonResponse({ code: 0, data: structuredClone(fBienBanList609248.data[0]) });
    }

    if (method === "GET" && parsed.pathname === "/api/his/v1/nb-bien-ban-hoi-chan/trich-bien-ban") {
      return jsonResponse({
        code: 0,
        data: [
          {
            id: 30990101,
            maHoSo: "2612120030",
            tenNb: "NGUYỄN THỊ BỆNH NHÂN",
          },
        ],
      });
    }

    if (method === "GET" && parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-in/609248") {
      const payload = structuredClone(fPhieuIn604362Pending);
      const p205 = payload.data.find((x) => x.ma === "P205").dsSoPhieu[0];
      p205.soPhieu = "138902";
      if (!clinicL1Signed) {
        p205.trangThai = 0;
        p205.lichSuKyId = null;
        p205.dsChuKy = [];
        p205.dsDuongDan = [];
      } else {
        // Level-1 assigned only (trangThai: 10, no fileSauKy) -> waiting_l1_digital on L2 batch
        p205.trangThai = 10;
        p205.lichSuKyId = 3699001;
        p205.dsDuongDan = [];
        p205.dsChuKy = [
          {
            id: 3699001,
            chuKySo: 1,
            viTri: 1,
            quyenKyId: 3,
            nguoiKyId: 4576,
            tenNguoiKy: "BS Thư ký A",
            trangThai: 10,
            fileSauKy: null,
          },
          {
            id: 3699001,
            chuKySo: 2,
            viTri: 1,
            quyenKyId: 2202,
            nguoiKyId: null,
            tenNguoiKy: null,
            trangThai: 10,
            fileSauKy: null,
          },
        ];
      }
      return jsonResponse(payload);
    }

    if (method === "GET" && parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-in/604362") {
      return jsonResponse(
        structuredClone(patient604362L2Signed ? fPhieuIn604362Assigned : fPhieuIn604362Pending)
      );
    }

    if (method === "GET" && parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-in/604363") {
      const payload = structuredClone(fPhieuIn604362Assigned);
      const p205 = payload.data.find((x) => x.ma === "P205").dsSoPhieu[0];
      p205.soPhieu = "138404";
      p205.lichSuKyId = 3624999;
      return jsonResponse(payload);
    }

    if (method === "GET" && parsed.pathname === "/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien") {
      return jsonResponse(structuredClone(fQuyenKy2202));
    }

    if (method === "GET" && parsed.pathname === "/api/his/v1/dm-nhan-vien/tong-hop") {
      return jsonResponse({
        code: 0,
        data: [
          { id: 4564, ma: "BM055", ten: "Đinh Ngọc Sơn", tenChucVu: "Trưởng khoa" },
          { id: 4576, ma: "VD9001", ten: "BS Thư ký A", tenChucVu: "Bác sĩ" },
        ],
      });
    }

    if (method === "POST" && parsed.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
      trinhKyRequests.push({ origin: parsed.origin, body });
      if (body?.baoCaoDaInId === 30990101) {
        clinicL1Signed = true;
        return jsonResponse({ code: 0, data: { id: 3699001 } });
      }
      if (body?.id === 3624976 && body?.chuKySo === 2) {
        patient604362L2Signed = true;
        return jsonResponse(structuredClone(fTrinhKyL2Resp));
      }
      return jsonResponse({ code: 0, data: { id: 999999 } });
    }

    return jsonResponse({ code: 404, message: `Unhandled mock path ${parsed.pathname}` }, 404);
  };

  return { fetchImpl, requests, trinhKyRequests };
}

function collectFilesRecursive(dir, extFilter = null) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFilesRecursive(fullPath, extFilter));
    } else if (entry.isFile() && (!extFilter || entry.name.endsWith(extFilter))) {
      out.push(fullPath);
    }
  }
  return out;
}

function extractStaticImports(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  const imports = [];
  const regex = /(?:^|\n)\s*(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["'](\.[^"']+)["']/g;
  let match;
  while ((match = regex.exec(source)) !== null) {
    imports.push(path.resolve(path.dirname(filePath), match[1]));
  }
  return { source, imports };
}

function sumGraphBytes(filePaths) {
  let total = 0;
  for (const p of filePaths) {
    total += fs.statSync(p).size;
  }
  return total;
}

describe("v5.14 Phase 04: Fixtures, Dual-Origin E2E, SW Crash Recovery, Dist Bundle & Static Audit", () => {
  it("1. End-to-End Dual-Origin Clinic Consultation + P205 L1 -> SW Restart Recovery -> L2 Batch Replay", async () => {
    for (const pair of [
      { label: "LAN", webOrigin: HIS_WEB_ORIGIN, apiOrigin: HIS_API_ORIGIN },
      { label: "External", webOrigin: HIS_VDUH_ORIGIN, apiOrigin: HIS_VDUH_API_ORIGIN },
    ]) {
      // 1a. Clinic route parsing across ?tab=0 and ?tab=4
      for (const tabQuery of ["?tab=0", "?tab=4"]) {
        const parsedRoute = parseHisRoute(
          `${pair.webOrigin}/kham-benh/2084/21076858/609248/2612120030${tabQuery}`
        );
        assert.deepEqual(parsedRoute, {
          webOrigin: pair.webOrigin,
          apiOrigin: pair.apiOrigin,
          routeType: "clinic_consultation",
          patientId: "609248",
          consultationId: null,
        });
      }

      const server = createV514FixtureServer();
      const sessionStore = createTrackedStorage();
      const localStore = createTrackedStorage({
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
          ...DEFAULT_DISCHARGE_SETTINGS,
          consultationChairCode: "VD01207",
          consultationChairName: "Vũ Văn Cường",
        },
      });
      const jwt = createSyntheticJwt({
        nhanVienId: 4576,
        ma: "VD9001",
        ten: "BS Thư ký A",
      });
      await captureBearerFromHeaders(
        [{ name: "Authorization", value: `Bearer ${jwt}` }],
        sessionStore.storage,
        { apiOrigin: pair.apiOrigin }
      );

      const sender = {
        id: "ext-v514-phase04",
        origin: pair.webOrigin,
        url: `${pair.webOrigin}/kham-benh/2084/21076858/609248/2612120030?tab=0`,
      };
      const sendTo = (h, msg) =>
        new Promise((resolve) => {
          const ret = h(msg, sender, resolve);
          if (ret === false) resolve(undefined);
        });

      const handlerBeforeRestart = createMessageHandler({
        fetchImpl: server.fetchImpl,
        storage: sessionStore.storage,
        localStorage: localStore.storage,
        settingsStorage: localStore.storage,
        runtimeId: "ext-v514-phase04",
        nowMs: VALID_NOW_MS,
        delayImpl: async () => {},
      });

      // 1b. Clinic GET_CONSULTATION_CONTEXT -> zero noi-tru/, forced TRUNG TÂM PHẪU THUẬT CỘT SỐNG
      const ctxRes = await sendTo(handlerBeforeRestart, {
        type: MESSAGE_TYPES.GET_CONSULTATION_CONTEXT,
        nbDotDieuTriId: "609248",
        routeType: "clinic_consultation",
        hisOrigin: pair.webOrigin,
      });
      assert.equal(ctxRes.ok, true, `${pair.label}: ${ctxRes.message}`);
      assert.equal(ctxRes.data.department.id, CLINIC_DEFAULT_CONSULTATION_DEPARTMENT.id);
      assert.equal(ctxRes.data.department.code, CLINIC_DEFAULT_CONSULTATION_DEPARTMENT.code);
      assert.equal(ctxRes.data.department.name, "TRUNG TÂM PHẪU THUẬT CỘT SỐNG");
      assert.equal(ctxRes.data.demographics.ageYears, 76);
      assert.equal(ctxRes.data.demographics.genderText, "Nữ");
      assert.equal(
        server.requests.some((r) => r.pathname.includes("/nb-dot-dieu-tri/noi-tru/")),
        false,
        `${pair.label}: must skip noi-tru RPC on clinic consultation`
      );

      // 1c. P205 Level-1 sign on clinic consultation -> auto-enqueues with chuTriId 4564
      const l1Res = await sendTo(handlerBeforeRestart, {
        type: MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT,
        nbDotDieuTriId: "609248",
        hisOrigin: pair.webOrigin,
      });
      assert.equal(l1Res.ok, true, `${pair.label}: ${l1Res.message}`);
      assert.equal(l1Res.status, "assigned");
      assert.equal(l1Res.data.enqueuedL2, true);

      const queueKey = uiHelpers.getP205L2QueueStorageKey(pair.apiOrigin);
      const batchKey = uiHelpers.getP205L2BatchStateStorageKey(pair.apiOrigin);
      let storedQueue = localStore.store.get(queueKey);
      assert.equal(storedQueue.length, 1);
      assert.equal(storedQueue[0].consultationId, "138902");
      assert.equal(storedQueue[0].chairId, 4564);
      assert.equal(storedQueue[0].chairCode, "BM055");
      assert.equal(storedQueue[0].chairName, "Đinh Ngọc Sơn");
      assert.equal(storedQueue[0].maHoSo, "2612120030");
      assert.equal(storedQueue[0].patientName, "NGUYỄN THỊ BỆNH NHÂN");

      // 1d. Seed crashed SW state (running: true + stuck "running" item 604362 + already-signed 604363)
      await localStore.storage.set({
        [queueKey]: [
          ...storedQueue,
          {
            patientId: "604362",
            consultationId: "138403",
            maHoSo: "2612081403",
            patientName: "BỆNH NHÂN MẪU 604362",
            lichSuKyId: 3624976,
            chairId: 4564,
            chairCode: "BM055",
            chairName: "Đinh Ngọc Sơn",
            addedAt: VALID_NOW_MS - 60000,
            updatedAt: VALID_NOW_MS - 30000,
            status: P205_L2_ITEM_STATUSES.RUNNING,
            lastMessage: null,
          },
          {
            patientId: "604363",
            consultationId: "138404",
            maHoSo: "2612081404",
            patientName: "BỆNH NHÂN ĐÃ KÝ 604363",
            lichSuKyId: 3624999,
            chairId: 4564,
            chairCode: "BM055",
            chairName: "Đinh Ngọc Sơn",
            addedAt: VALID_NOW_MS - 50000,
            updatedAt: VALID_NOW_MS - 20000,
            status: P205_L2_ITEM_STATUSES.PENDING,
            lastMessage: null,
          },
        ],
        [batchKey]: {
          running: true,
          startedAt: VALID_NOW_MS - 30000,
          totalCount: 3,
          processedCount: 0,
          assignedCount: 0,
          alreadySignedCount: 0,
          waitingL1Count: 0,
          failedCount: 0,
          currentPatientId: "604362",
          currentConsultationId: "138403",
          currentPatientName: "BỆNH NHÂN MẪU 604362",
          authStopped: false,
          lastMessage: null,
        },
      });

      // 1e. Simulate SW restart: brand-new createMessageHandler (fresh p205BatchInFlightMap)
      const handlerAfterRestart = createMessageHandler({
        fetchImpl: server.fetchImpl,
        storage: sessionStore.storage,
        localStorage: localStore.storage,
        settingsStorage: localStore.storage,
        runtimeId: "ext-v514-phase04",
        nowMs: VALID_NOW_MS + 5000,
        delayImpl: async () => {},
      });

      const recoveredState = await sendTo(handlerAfterRestart, {
        type: MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE,
        hisOrigin: pair.webOrigin,
      });
      assert.equal(recoveredState.ok, true);
      assert.equal(recoveredState.data.recovered, true);
      assert.equal(recoveredState.data.batchState.running, false);
      assert.equal(
        recoveredState.data.queue.find((q) => q.consultationId === "138403")?.status,
        P205_L2_ITEM_STATUSES.PENDING
      );

      // 1f. Trigger batch sign -> 609248 retained (waiting_l1_digital), 604362 signed & removed, 604363 already_signed & removed
      const requestsBeforeBatch = server.requests.length;
      const batchRes = await sendTo(handlerAfterRestart, {
        type: MESSAGE_TYPES.RUN_P205_L2_BATCH_SIGN,
        hisOrigin: pair.webOrigin,
      });
      assert.equal(batchRes.ok, true, `${pair.label}: ${batchRes.message}`);
      assert.equal(batchRes.data.assignedCount, 1);
      assert.equal(batchRes.data.alreadySignedCount, 1);
      assert.equal(batchRes.data.waitingL1Count, 1);
      assert.equal(batchRes.data.failedCount, 0);

      // Verify exact Level-2 POST /trinh-ky payload & single 2202 catalog lookup
      const batchTrinhKyCalls = server.trinhKyRequests.filter(
        (r) => r.body?.chuKySo === 2 && r.body?.id === 3624976
      );
      assert.equal(batchTrinhKyCalls.length, 1);
      assert.equal(batchTrinhKyCalls[0].origin, pair.apiOrigin);
      assert.deepEqual(batchTrinhKyCalls[0].body, {
        id: 3624976,
        chuKySo: 2,
        nguoiKyId: 4564,
      });

      const batchCatalogCalls = server.requests
        .slice(requestsBeforeBatch)
        .filter((r) => r.pathname === "/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien");
      assert.equal(batchCatalogCalls.length, 1);

      const finalQueue = localStore.store.get(queueKey);
      assert.equal(finalQueue.length, 1);
      assert.equal(finalQueue[0].consultationId, "138902");
      assert.equal(finalQueue[0].status, P205_L2_ITEM_STATUSES.WAITING_L1_DIGITAL);

      // Shared Viet Duc scope check (D4): sibling Viet Duc origin sees identical shared queue while custom origin stays isolated
      const otherApiOrigin =
        pair.apiOrigin === HIS_API_ORIGIN ? HIS_VDUH_API_ORIGIN : HIS_API_ORIGIN;
      assert.deepEqual(
        localStore.store.get(uiHelpers.getP205L2QueueStorageKey(otherApiOrigin)),
        finalQueue
      );
      assert.equal(
        localStore.store.get(uiHelpers.getP205L2QueueStorageKey("https://custom-his.example")),
        undefined
      );
    }
  });

  it("2. Popup E2E Integration (Real popup.html): Clinic Route UX + Patient-List Batch Execution", async () => {
    const server = createV514FixtureServer();
    const sessionStore = createTrackedStorage();
    const localStore = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
      [STORAGE_KEYS.FORM_LEGEND_OPEN]: false,
    });
    const jwt = createSyntheticJwt({ nhanVienId: 4576, ma: "VD9001", ten: "BS Thư ký A" });
    await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${jwt}` }],
      sessionStore.storage,
      { apiOrigin: HIS_API_ORIGIN }
    );

    const handler = createMessageHandler({
      fetchImpl: server.fetchImpl,
      storage: sessionStore.storage,
      localStorage: localStore.storage,
      settingsStorage: localStore.storage,
      runtimeId: "ext-v514-phase04",
      nowMs: VALID_NOW_MS,
      delayImpl: async () => {},
    });
    const runtimeBridge = createRuntimeBridge(handler, HIS_WEB_ORIGIN);

    // 2A. Clinic route: auto-activates consultation tab, hides Pre-op & Mục A, fires 0 inpatient RPCs across tab switches
    const clinicDom = createPopupDomEnv();
    const clinicApp = await initPopupApp({
      doc: clinicDom.doc,
      win: clinicDom.win,
      runtime: runtimeBridge,
      tabs: {
        async query() {
          return [
            {
              id: 201,
              url: `${HIS_WEB_ORIGIN}/kham-benh/2084/21076858/609248/2612120030?tab=0`,
            },
          ];
        },
      },
      storage: localStore.storage,
      storageOnChanged: localStore.storageOnChanged,
      searchDebounceMs: 0,
    });
    await flushMicrotasks();

    assert.equal(clinicApp.getActiveTab(), "consultation");
    assert.equal(clinicDom.doc.getElementById("preop-prep-section").hidden, true);
    assert.equal(clinicDom.doc.getElementById("muc-a-section").hidden, true);
    assert.equal(clinicDom.doc.getElementById("autofill-btn").disabled, true);
    assert.equal(clinicDom.doc.getElementById("consult-autofill-btn").disabled, false);

    // Switch to Tab 1 and back -> still 0 inpatient RPCs
    clinicDom.doc.getElementById("tab-discharge").click();
    await flushMicrotasks();
    clinicDom.doc.getElementById("tab-consultation").click();
    await flushMicrotasks();

    assert.equal(
      server.requests.some(
        (r) =>
          r.pathname.includes("/nb-benh-an-to-bia/") ||
          r.pathname.includes("/nb-benh-an-muc-a/") ||
          r.pathname.includes("/nb-chuyen-vien") ||
          r.pathname.includes("/nb-dot-dieu-tri/noi-tru/")
      ),
      false
    );
    clinicDom.win.dispatchEvent({ type: "pagehide" });

    // 2B. Non-patient HIS list page -> batch sign queued BN 604362 to clean depletion
    const queueKey = uiHelpers.getP205L2QueueStorageKey(HIS_API_ORIGIN);
    await localStore.storage.set({
      [queueKey]: [
        {
          patientId: "604362",
          consultationId: "138403",
          maHoSo: "2612081403",
          patientName: "BỆNH NHÂN MẪU 604362",
          lichSuKyId: 3624976,
          chairId: 4564,
          chairCode: "BM055",
          chairName: "Đinh Ngọc Sơn",
          addedAt: VALID_NOW_MS,
          updatedAt: VALID_NOW_MS,
          status: P205_L2_ITEM_STATUSES.PENDING,
          lastMessage: null,
        },
      ],
    });

    const listDom = createPopupDomEnv();
    await initPopupApp({
      doc: listDom.doc,
      win: listDom.win,
      runtime: runtimeBridge,
      tabs: {
        async query() {
          return [{ id: 202, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh` }];
        },
      },
      storage: localStore.storage,
      storageOnChanged: localStore.storageOnChanged,
      searchDebounceMs: 0,
    });
    listDom.doc.getElementById("tab-consultation").click();
    await flushMicrotasks();

    const batchBtn = listDom.doc.getElementById("p205-l2-batch-btn");
    assert.equal(batchBtn.disabled, false);
    assert.equal(batchBtn.textContent, "Gán ký Chủ tọa tất cả (1)");

    batchBtn.click();
    await flushMicrotasks(25);

    assert.equal(listDom.doc.getElementById("p205-l2-queue-badge").textContent, "Chưa có BN");
    assert.equal(batchBtn.disabled, true);
    assert.match(listDom.doc.getElementById("p205-l2-batch-status").textContent, /Đã gán C2:\s*1/);
    assert.ok(
      server.trinhKyRequests.some(
        (r) =>
          r.body?.id === 3624976 &&
          r.body?.chuKySo === 2 &&
          r.body?.nguoiKyId === 4564 &&
          EXTRACT_REPORT_ID === 41
      )
    );
    listDom.win.dispatchEvent({ type: "pagehide" });
  });

  it("3. Built extension/dist/ Bundle Integrity, Compression Ratio & Least-Privilege Manifest Audit", () => {
    const distDir = path.join(EXTENSION_ROOT, "dist");
    assert.equal(fs.existsSync(distDir), true, "extension/dist/ must exist");

    const validation = validateDistBundle(distDir);
    assert.ok(validation.manifestTargetsChecked >= 9);
    assert.ok(validation.contentFilesChecked >= 3);
    assert.ok(validation.totalFilesScanned >= 16);

    const distManifest = JSON.parse(fs.readFileSync(path.join(distDir, "manifest.json"), "utf8"));
    assert.equal(distManifest.manifest_version, 3);
    assert.deepEqual(distManifest.permissions, [
      "activeTab",
      "storage",
      "webRequest",
      "clipboardWrite",
    ]);
    assert.deepEqual(distManifest.host_permissions, [
      "http://10.212.1.100:2320/*",
      "http://10.212.1.100:2301/*",
      "https://his.vduh.org/*",
      "https://api-his.vduh.org/*",
    ]);

    const distSwJs = fs.readFileSync(path.join(distDir, "src/background/service-worker.js"), "utf8");
    const distPopupJs = fs.readFileSync(path.join(distDir, "src/popup/popup.js"), "utf8");
    const distPopupHtml = fs.readFileSync(path.join(distDir, "src/popup/popup.html"), "utf8");

    assert.equal(/\bimport\s*\(/.test(distSwJs), false);
    assert.equal(/\bfrom\s*["']\.\.?\//.test(distSwJs), false);
    assert.equal(/\bfrom\s*["']\.\.?\//.test(distPopupJs), false);

    assert.match(distSwJs, /RUN_P205_L2_BATCH_SIGN/);
    assert.match(distSwJs, /clinic_consultation/);
    assert.match(distPopupJs, /RUN_P205_L2_BATCH_SIGN/);
    assert.match(distPopupJs, /clinic_consultation/);
    assert.match(distPopupHtml, /id="p205-l2-queue-panel"/);
    assert.match(distPopupHtml, /id="p205-l2-batch-btn"/);
    assert.match(distPopupHtml, /id="consult-extract-enqueue-btn"/);

    // Verify minified SW + Popup bundle compression ratio < 0.45 against raw static graphs
    function collectGraph(entryPath, seen = new Set()) {
      if (seen.has(entryPath) || !fs.existsSync(entryPath)) return seen;
      seen.add(entryPath);
      for (const dep of extractStaticImports(entryPath).imports) {
        if (dep.endsWith(".js")) collectGraph(dep, seen);
      }
      return seen;
    }
    const rawSwBytes = sumGraphBytes(
      collectGraph(path.join(EXTENSION_ROOT, "src/background/service-worker.js"))
    );
    const rawPopupBytes = sumGraphBytes(
      collectGraph(path.join(EXTENSION_ROOT, "src/popup/popup.js"))
    );
    const bundledBytes = distSwJs.length + distPopupJs.length;
    const ratio = bundledBytes / (rawSwBytes + rawPopupBytes);
    assert.ok(ratio < 0.45, `Expected minified ratio < 0.45, got ${ratio.toFixed(3)}`);
  });

  it("4. Static Architecture, Security, Fixture PII/JWT Hygiene, .gitignore & Checklist Audit", () => {
    const srcDir = path.join(EXTENSION_ROOT, "src");
    const allSrcJs = collectFilesRecursive(srcDir, ".js");

    for (const file of allSrcJs) {
      const code = fs.readFileSync(file, "utf8");
      const rel = path.relative(srcDir, file).split(path.sep).join("/");
      if (!rel.startsWith("content/discharge-autofill-engine.js")) {
        assert.equal(/\binnerHTML\b/.test(code), false, `innerHTML found in ${rel}`);
      }
      assert.equal(/\beval\s*\(/.test(code), false, `eval() found in ${rel}`);
      assert.equal(/\bnew\s+Function\s*\(/.test(code), false, `new Function() found in ${rel}`);
    }

    const popupSrc = fs.readFileSync(path.join(srcDir, "popup/popup.js"), "utf8");
    assert.equal(/\bclassList\b/.test(popupSrc), false, "classList forbidden in popup.js");

    for (const file of collectFilesRecursive(path.join(srcDir, "background"), ".js")) {
      const code = fs.readFileSync(file, "utf8");
      assert.equal(/\bimport\s*\(/.test(code), false, `dynamic import() found in ${file}`);
    }

    for (const file of collectFilesRecursive(path.join(srcDir, "shared"), ".js")) {
      const stripped = fs
        .readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      assert.equal(/\bwindow\b/.test(stripped), false, `window ref in shared file ${file}`);
      assert.equal(/\bdocument\b/.test(stripped), false, `document ref in shared file ${file}`);
      assert.equal(/\bchrome\./.test(stripped), false, `chrome.* ref in shared file ${file}`);
    }

    // Zero circular ESM imports across shared, popup, content, and sibling background services
    // (excluding legacy his-api-service.js hub)
    const hisApiServicePath = path.join(srcDir, "background/his-api-service.js");
    const nonHubNodes = allSrcJs.filter((p) => p !== hisApiServicePath);
    const visited = new Set();
    const visiting = new Set();
    const cycles = [];
    function walkCycles(filePath) {
      if (filePath === hisApiServicePath) return;
      if (visiting.has(filePath)) {
        cycles.push(path.relative(srcDir, filePath).split(path.sep).join("/"));
        return;
      }
      if (visited.has(filePath)) return;
      visiting.add(filePath);
      for (const dep of extractStaticImports(filePath).imports) {
        if (dep !== hisApiServicePath && fs.existsSync(dep)) walkCycles(dep);
      }
      visiting.delete(filePath);
      visited.add(filePath);
    }
    for (const file of nonHubNodes) {
      walkCycles(file);
    }
    assert.equal(cycles.length, 0, `Circular ESM imports detected: ${cycles.join(", ")}`);

    // Explicit one-way check: cover-sheet-service.js never imports consultation-service.js
    const coverServiceCode = fs.readFileSync(
      path.join(srcDir, "background/cover-sheet-service.js"),
      "utf8"
    );
    const consultServiceCode = fs.readFileSync(
      path.join(srcDir, "background/consultation-service.js"),
      "utf8"
    );
    assert.equal(coverServiceCode.includes("consultation-service"), false);
    assert.equal(consultServiceCode.includes('from "./cover-sheet-service.js"'), true);
    assert.equal(consultServiceCode.includes("fetchPermissionCatalogWithCache"), true);

    // Strict === re-export identity between ui-helpers.js and consultation-domain.js
    for (const fnName of [
      "computeP205L2QueueDisplay",
      "getP205L2BatchStateStorageKey",
      "getP205L2QueueStorageKey",
      "removeP205L2QueueItem",
      "sanitizeP205L2BatchState",
      "sanitizeP205L2Queue",
      "sanitizeP205L2QueueItem",
      "upsertP205L2Queue",
    ]) {
      assert.strictEqual(
        consultationDomain[fnName],
        uiHelpers[fnName],
        `${fnName} must be === re-exported`
      );
    }

    // popup.js static module count <= 8, < 260 KB total static graph, zero heavy *-domain.js imports
    const popupGraph = new Set();
    function walkPopup(filePath) {
      if (popupGraph.has(filePath)) return;
      popupGraph.add(filePath);
      for (const dep of extractStaticImports(filePath).imports) {
        if (fs.existsSync(dep)) walkPopup(dep);
      }
    }
    walkPopup(path.join(srcDir, "popup/popup.js"));
    const popupRelPaths = Array.from(popupGraph).map((p) =>
      path.relative(EXTENSION_ROOT, p).split(path.sep).join("/")
    );
    const popupGraphBytes = sumGraphBytes(popupGraph);
    assert.ok(
      popupRelPaths.length <= 8,
      `Expected <= 8 static modules in popup.js, got ${popupRelPaths.length}: ${popupRelPaths.join(", ")}`
    );
    assert.ok(
      popupGraphBytes < 260 * 1024,
      `Expected popup.js static graph < 260 KB, got ${popupGraphBytes} B`
    );
    assert.equal(popupRelPaths.includes("src/shared/consultation-domain.js"), false);
    assert.equal(popupRelPaths.includes("src/shared/cover-sheet-domain.js"), false);
    assert.equal(popupRelPaths.includes("src/shared/muc-a-domain.js"), false);

    // Exact inventory & strict PII/JWT hygiene audit for all 6 v5.14 fixtures
    const expectedP205Files = [
      "phieu-in-604362-l1-signed-l2-pending.json",
      "phieu-in-604362-l2-assigned.json",
      "quyen-ky-2202-sample.json",
      "trinh-ky-p205-l2-response.json",
    ];
    const expectedClinicFiles = [
      "bien-ban-hoi-chan-609248-list.json",
      "dot-dieu-tri-609248-outpatient.json",
    ];
    assert.deepEqual(fs.readdirSync(P205_L2_FIXTURE_DIR).sort(), expectedP205Files.sort());
    assert.deepEqual(fs.readdirSync(CLINIC_FIXTURE_DIR).sort(), expectedClinicFiles.sort());

    const forbiddenV514Patterns = [
      /eyJ[A-Za-z0-9_-]{10,}/,
      /Bearer\s+/,
      /VD-HIS-APP-/,
      /anh-ky\//,
      /\.(?:png|jpe?g)\b/i,
      /\b0\d{9,11}\b/,
      /\b[A-Z]{2}\d{13}\b/,
      /TRỊNH THỊ LEN/i,
      /Trần Đình Toản/i,
      /T\.Đ\.Toản/i,
      /Quang Trung/i,
      /Thanh Hóa/i,
      /VD2612008883/,
      /1950-06-05/,
      /0009241/,
      /0009279/,
    ];
    const v514FixturePaths = [
      ...expectedP205Files.map((f) => path.join(P205_L2_FIXTURE_DIR, f)),
      ...expectedClinicFiles.map((f) => path.join(CLINIC_FIXTURE_DIR, f)),
    ];
    for (const filePath of v514FixturePaths) {
      const content = fs.readFileSync(filePath, "utf8");
      JSON.parse(content);
      for (const re of forbiddenV514Patterns) {
        assert.equal(re.test(content), false, `PII/secret leak ${re} in ${filePath}`);
      }
    }

    // Global fixtures scan for JWT / Bearer
    for (const filePath of collectFilesRecursive(path.join(EXTENSION_ROOT, "test/fixtures"), ".json")) {
      const content = fs.readFileSync(filePath, "utf8");
      assert.equal(/eyJ[A-Za-z0-9_-]{10,}/.test(content), false, `JWT found in ${filePath}`);
      assert.equal(/Bearer\s+/.test(content), false, `Bearer token found in ${filePath}`);
    }

    // .gitignore hygiene check
    const gitignore = fs.readFileSync(path.join(REPO_ROOT, ".gitignore"), "utf8");
    for (const requiredPattern of [
      /^\*\.zip$/m,
      /^HIS-VDUH\/$/m,
      /^gan-ki-to-HC-bm055\/$/m,
      /^hoichanphongkham\*\/$/m,
      /^extension\/dist\/$/m,
      /^extension\/node_modules\/$/m,
    ]) {
      assert.match(gitignore, requiredPattern);
    }

    // QA checklist verification
    const checklistPath = path.join(
      REPO_ROOT,
      "docs/CHECKLIST-v514-p205-l2-batch-and-clinic-consultation.md"
    );
    assert.equal(fs.existsSync(checklistPath), true);
    const checklist = fs.readFileSync(checklistPath, "utf8");
    assert.match(checklist, /10\.212\.1\.100:2320/);
    assert.match(checklist, /https:\/\/his\.vduh\.org/);
    assert.match(checklist, /TRUNG TÂM PHẪU THUẬT CỘT SỐNG/);
    assert.match(checklist, /waiting_l1_digital/);
    assert.match(checklist, /chrome:\/\/serviceworker-internals/);
    assert.match(checklist, /DevTools/i);
    assert.match(checklist, /activeTab.*storage.*webRequest.*clipboardWrite/);
  });
});
