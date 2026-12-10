import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { validateDistBundle } from "../scripts/build.mjs";
import {
  COVER_SHEET_REPORT_ID,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  MUC_A_DEFAULT_FIELDS,
  MUC_A_FORM_CODE,
  MUC_A_REPORT_CODE,
  MUC_A_REPORT_ID,
  MUC_A_SIGN_LEVEL,
  MUC_A_SIGN_POSITION,
  MUC_A_VITAL_RANGES,
  MUC_B_REPORT_ID,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import * as uiHelpers from "../src/shared/ui-helpers.js";
import * as mucADomain from "../src/shared/muc-a-domain.js";
import {
  captureBearerFromHeaders,
  createMessageHandler,
} from "../src/background/his-api-service.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(EXTENSION_ROOT, "..");
const FIXTURE_DIR = path.resolve(__dirname, "fixtures", "muc-a-hc-603797");

const VALID_NOW_MS = Date.UTC(2026, 11, 10, 12, 0, 0);
const VALID_EXP_SEC = Math.floor(VALID_NOW_MS / 1000) + 7200;

function readJsonFixture(filename) {
  return JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, filename), "utf8"));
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
        for (const k of list) {
          store.delete(k);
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

async function flushMicrotasks(rounds = 12) {
  let chain = Promise.resolve();
  for (let i = 0; i < rounds; i += 1) {
    chain = chain.then(() => undefined);
  }
  return chain.then(() => new Promise((r) => setTimeout(r, 15)));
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
  }

  const winListeners = new Map();
  const docListeners = new Map();
  const openedUrls = [];
  const doc = {
    visibilityState: "visible",
    getElementById(id) {
      return elements.get(id) ?? null;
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
    dispatchEvent(evt) {
      for (const fn of docListeners.get(evt.type) ?? []) {
        fn({ type: evt.type, target: doc, ...evt });
      }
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
    open(url) {
      openedUrls.push(url);
      return {};
    },
    setTimeout,
    clearTimeout,
  };

  return { doc, win, elements, openedUrls };
}

function createRuntimeBridge(handler, webOrigin, onBroadcast) {
  const listeners = new Set();
  return {
    id: "ext-v513-phase04",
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
      if (onBroadcast && msg && typeof msg.type === "string" && msg.type.endsWith("_UPDATED")) {
        onBroadcast(msg);
      }
      return new Promise((resolve) => {
        const ret = handler(
          msg,
          { id: "ext-v513-phase04", origin: webOrigin, url: `${webOrigin}/popup.html` },
          resolve
        );
        if (ret === false) {
          resolve(undefined);
        }
      });
    },
    dispatchBroadcast(msg) {
      for (const fn of listeners) {
        fn(msg, { id: "ext-v513-phase04" }, () => {});
      }
    },
  };
}

function createFixtureMockServer({ failTrinhKyOnce = false } = {}) {
  const phieuInUnsigned = readJsonFixture("phieu-in-603797-unsigned.json");
  const phieuInSigned = readJsonFixture("phieu-in-603797-signed.json");
  const mucAGet = readJsonFixture("muc-a-603797-get.json");
  const mucAPutResp = readJsonFixture("muc-a-603797-put-response.json");

  let signed = false;
  let p478Signed = false;
  let p116Signed = false;
  let trinhKyFailsLeft = failTrinhKyOnce ? 1 : 0;
  const requests = [];
  const putBodies = [];
  const trinhKyBodies = [];

  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const method = String(options.method ?? "GET").toUpperCase();
    requests.push({ origin: parsed.origin, pathname: parsed.pathname, search: parsed.search, method });

    if (method === "GET" && parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-in/603797") {
      const payload = structuredClone(signed ? phieuInSigned : phieuInUnsigned);
      if (p478Signed) {
        const p478 = payload.data.find((x) => x.ma === "P478")?.dsSoPhieu?.[0];
        if (p478) {
          p478.trangThai = 10;
          p478.lichSuKyId = 9001002;
        }
      }
      if (p116Signed) {
        const p116 = payload.data.find((x) => x.ma === "P116")?.dsSoPhieu?.[0];
        if (p116) {
          p116.trangThai = 10;
          p116.lichSuKyId = 9000493;
        }
      }
      return jsonResponse(payload);
    }

    if (method === "GET" && parsed.pathname === "/api/his/v1/nb-benh-an-muc-a/603797") {
      return jsonResponse(structuredClone(mucAGet));
    }

    if (method === "PUT" && parsed.pathname === "/api/his/v1/nb-benh-an-muc-a/603797") {
      const body = JSON.parse(String(options.body));
      putBodies.push({ origin: parsed.origin, body });
      return jsonResponse(structuredClone(mucAPutResp));
    }

    if (method === "POST" && parsed.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
      const body = JSON.parse(String(options.body));
      trinhKyBodies.push({ origin: parsed.origin, body });
      if (trinhKyFailsLeft > 0) {
        trinhKyFailsLeft -= 1;
        return jsonResponse({ code: 500, message: "Trình ký tạm thời gián đoạn" }, 500);
      }
      if (body.baoCaoId === MUC_A_REPORT_ID) {
        signed = true;
      } else if (body.baoCaoId === COVER_SHEET_REPORT_ID) {
        p478Signed = true;
      } else if (body.baoCaoId === MUC_B_REPORT_ID) {
        p116Signed = true;
      }
      return new Response("", { status: 200 });
    }

    if (method === "GET" && parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/noi-tru/603797") {
      return jsonResponse({ code: 0, data: { diaChi: "Số 1 Đường Giải Phóng, Hà Nội" } });
    }

    if (method === "GET" && parsed.pathname === "/api/his/v1/nb-chuyen-vien") {
      return jsonResponse({ code: 0, data: [] });
    }

    if (method === "GET" && parsed.pathname === "/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien") {
      return jsonResponse({
        code: 0,
        data: [
          { id: 9001, ma: "VD9001", ten: "BS Nguyễn Văn A" },
          { id: 9002, ma: "VD01207", ten: "BS Thủ Trưởng" },
        ],
      });
    }

    if (method === "GET" && parsed.pathname === "/api/his/v1/nb-benh-an-to-bia/603797") {
      return jsonResponse({
        code: 0,
        data: { id: 603797, lichSuKy: p478Signed ? { id: 9001002 } : null },
      });
    }

    if (method === "GET" && parsed.pathname === "/api/his/v1/nb-benh-an-muc-b/603797") {
      return jsonResponse({ code: 0, data: { id: 603797, lichSuKy: null } });
    }

    if (method === "PUT" && parsed.pathname === "/api/his/v1/nb-benh-an-to-bia/603797") {
      return jsonResponse({ code: 0, data: JSON.parse(String(options.body)) });
    }

    if (method === "PUT" && parsed.pathname === "/api/his/v1/nb-benh-an-muc-b/603797") {
      return jsonResponse({ code: 0, data: JSON.parse(String(options.body)) });
    }

    return jsonResponse({ code: 404, message: "Not found" }, 404);
  };

  return {
    fetchImpl,
    requests,
    putBodies,
    trinhKyBodies,
    setSigned(v) {
      signed = Boolean(v);
    },
  };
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
  const regex = /^\s*import\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["'];?/gm;
  let match;
  while ((match = regex.exec(source)) !== null) {
    const spec = match[1];
    if (spec.startsWith(".")) {
      imports.push(path.resolve(path.dirname(filePath), spec));
    }
  }
  return { source, imports };
}

describe("v5.13 Phase 04: Muc-A-HC Fixtures, Dual-Origin E2E Replay, Dist Bundle & Static Audit", () => {
  it("1. Full Popup -> Background -> Fixture-Backed Mock HIS E2E Flow (LAN & External his.vduh.org)", async () => {
    for (const pair of [
      { label: "LAN", webOrigin: HIS_WEB_ORIGIN, apiOrigin: HIS_API_ORIGIN },
      { label: "External", webOrigin: HIS_VDUH_ORIGIN, apiOrigin: HIS_VDUH_API_ORIGIN },
    ]) {
      const server = createFixtureMockServer();
      const sessionStorages = createTrackedStorage();
      const localStorages = createTrackedStorage();
      const jwt = createSyntheticJwt({
        nhanVienId: 9001,
        ma: "VD9001",
        ten: "BS Nguyễn Văn A",
      });

      await captureBearerFromHeaders(
        [{ name: "Authorization", value: `Bearer ${jwt}` }],
        sessionStorages.storage,
        { apiOrigin: pair.apiOrigin }
      );

      let runtimeBridge = null;
      const handler = createMessageHandler({
        fetchImpl: server.fetchImpl,
        storage: sessionStorages.storage,
        settingsStorage: localStorages.storage,
        runtimeId: "ext-v513-phase04",
        nowMs: VALID_NOW_MS,
        runtime: {
          sendMessage(msg) {
            runtimeBridge?.dispatchBroadcast(msg);
          },
        },
      });
      runtimeBridge = createRuntimeBridge(handler, pair.webOrigin);

      const dom = createPopupDomEnv();
      await initPopupApp({
        doc: dom.doc,
        win: dom.win,
        runtime: runtimeBridge,
        tabs: {
          async query() {
            return [{ id: 101, url: `${pair.webOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/603797` }];
          },
          async create(opts) {
            dom.openedUrls.push(opts.url);
            return opts;
          },
        },
        storage: localStorages.storage,
        storageOnChanged: localStorages.storageOnChanged,
      });
      await flushMicrotasks();

      // Switch to Tab 2 (Làm Hội chẩn)
      dom.doc.getElementById("tab-consultation").click();
      await flushMicrotasks();

      assert.equal(
        dom.doc.getElementById("muc-a-badge").textContent,
        "Chưa ký",
        `${pair.label}: unsigned badge (info=${dom.doc.getElementById("muc-a-info").textContent})`
      );
      assert.equal(dom.doc.getElementById("muc-a-form-body").hidden, false, `${pair.label}: form visible`);
      assert.equal(dom.doc.getElementById("muc-a-open-btn").textContent, "Mở ↗");

      // Type 2. Bệnh ngoại khoa: and verify derived I. Lý do vào viện:
      const ngoaiKhoaInput = dom.doc.getElementById("muc-a-ngoai-khoa-input");
      const reasonInput = dom.doc.getElementById("muc-a-reason-input");
      ngoaiKhoaInput.value = "Đau vùng cổ gáy, hạn chế vận động cột sống cổ.";
      ngoaiKhoaInput.dispatchEvent({ type: "input" });
      assert.equal(reasonInput.value, "Đau vùng cổ gáy");
      assert.equal(dom.doc.getElementById("muc-a-run-btn").disabled, false);

      // Click Làm mục A
      dom.doc.getElementById("muc-a-run-btn").click();
      await flushMicrotasks(25);

      // Verify PUT payload against exact origin & schema
      assert.equal(server.putBodies.length, 1);
      assert.equal(server.putBodies[0].origin, pair.apiOrigin);
      const putBody = server.putBodies[0].body;
      assert.equal(putBody.lyDoDenKham, "Đau vùng cổ gáy");
      assert.equal(putBody.ngoaiKhoa, "Đau vùng cổ gáy, hạn chế vận động cột sống cổ.");
      assert.equal(putBody.thanKinh, "Đau vùng cổ gáy, hạn chế vận động cột sống cổ.");
      assert.equal(
        putBody.quaTrinhBenhLy,
        "Theo bệnh nhân kể lại, bệnh nhân bị đau vùng cổ gáy từ lâu. Chưa điều trị gì đợt này vào Bệnh viện Việt Đức khám và điều trị. "
      );
      assert.equal(
        putBody.tomTatBenhAn,
        [
          "Bệnh nhân nam 37 tuổi, vào viện với lí do đau vùng cổ gáy. Khám thấy:",
          "Bệnh nhân tỉnh, da niêm mạc hồng",
          "Không sốt",
          "Đau vùng cổ gáy, hạn chế vận động cột sống cổ.",
          "Tim đều, T1, T2 rõ",
          "Phổi không ran, thông khí tốt",
        ].join("<br>")
      );

      for (const [k, expectedVal] of Object.entries(MUC_A_DEFAULT_FIELDS)) {
        assert.equal(putBody[k], expectedVal, `${pair.label}: default field ${k}`);
      }
      assert.equal(putBody.chiSoSong.canNang, 60, `${pair.label}: canNang preserved`);
      assert.ok(
        putBody.chiSoSong.mach >= MUC_A_VITAL_RANGES.mach.min &&
          putBody.chiSoSong.mach <= MUC_A_VITAL_RANGES.mach.max
      );
      assert.ok(
        putBody.chiSoSong.nhietDo >= MUC_A_VITAL_RANGES.nhietDo.min &&
          putBody.chiSoSong.nhietDo <= MUC_A_VITAL_RANGES.nhietDo.max
      );
      assert.ok(
        putBody.chiSoSong.huyetApTamThu >= MUC_A_VITAL_RANGES.huyetApTamThu.min &&
          putBody.chiSoSong.huyetApTamThu <= MUC_A_VITAL_RANGES.huyetApTamThu.max
      );
      assert.ok(
        putBody.chiSoSong.huyetApTamTruong >= MUC_A_VITAL_RANGES.huyetApTamTruong.min &&
          putBody.chiSoSong.huyetApTamTruong <= MUC_A_VITAL_RANGES.huyetApTamTruong.max
      );
      assert.ok(
        putBody.chiSoSong.nhipTho >= MUC_A_VITAL_RANGES.nhipTho.min &&
          putBody.chiSoSong.nhipTho <= MUC_A_VITAL_RANGES.nhipTho.max
      );

      // Verify POST trinh-ky & post-check phieu-in
      assert.equal(server.trinhKyBodies.length, 1);
      assert.equal(server.trinhKyBodies[0].origin, pair.apiOrigin);
      assert.equal(server.trinhKyBodies[0].body.baoCaoId, MUC_A_REPORT_ID);
      assert.equal(server.trinhKyBodies[0].body.soPhieu, "603797");
      assert.equal(server.trinhKyBodies[0].body.nbDotDieuTriId, "603797");
      assert.equal(server.trinhKyBodies[0].body.chuKySo, MUC_A_SIGN_LEVEL);
      assert.equal(server.trinhKyBodies[0].body.viTri, MUC_A_SIGN_POSITION);
      assert.equal(server.trinhKyBodies[0].body.nguoiKyId, 9001);
      assert.equal(Object.hasOwn(server.trinhKyBodies[0].body.duLieu, "uniqKey"), false);

      // Verify form auto-collapse, draft removal & inline vitals summary
      assert.equal(dom.doc.getElementById("muc-a-badge").textContent, "Đã ký");
      assert.equal(dom.doc.getElementById("muc-a-form-body").hidden, true);
      assert.equal(dom.doc.getElementById("muc-a-run-btn").hidden, true);
      assert.equal(dom.doc.getElementById("muc-a-open-btn").textContent, "Mở Mục A [HC]");
      assert.match(dom.doc.getElementById("muc-a-action-status").textContent, /M \d+ · \d+(?:\.\d)?°C · HA \d+\/\d+ · NT \d+/);

      const draftsAfter = localStorages.store.get(STORAGE_KEYS.MUC_A_DRAFTS) ?? {};
      assert.equal(draftsAfter["603797"], undefined, `${pair.label}: draft cleared on success`);
    }
  });

  it("2. Signed Patient Reload & Lock E2E + assignCoverSheetSigner isolation from P123", async () => {
    const server = createFixtureMockServer();
    server.setSigned(true);
    const sessionStorages = createTrackedStorage();
    const localStorages = createTrackedStorage();
    const jwt = createSyntheticJwt({ nhanVienId: 9001, ma: "VD9001", ten: "BS Nguyễn Văn A" });

    await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${jwt}` }],
      sessionStorages.storage,
      { apiOrigin: HIS_API_ORIGIN }
    );

    const handler = createMessageHandler({
      fetchImpl: server.fetchImpl,
      storage: sessionStorages.storage,
      settingsStorage: localStorages.storage,
      runtimeId: "ext-v513-phase04",
      nowMs: VALID_NOW_MS,
    });
    const runtimeBridge = createRuntimeBridge(handler, HIS_WEB_ORIGIN);

    const dom = createPopupDomEnv();
    await initPopupApp({
      doc: dom.doc,
      win: dom.win,
      runtime: runtimeBridge,
      tabs: {
        async query() {
          return [{ id: 102, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/603797` }];
        },
      },
      storage: localStorages.storage,
      storageOnChanged: localStorages.storageOnChanged,
    });
    await flushMicrotasks();

    dom.doc.getElementById("tab-consultation").click();
    await flushMicrotasks();

    assert.equal(dom.doc.getElementById("muc-a-badge").textContent, "Đã ký");
    assert.equal(dom.doc.getElementById("muc-a-form-body").hidden, true);
    assert.equal(dom.doc.getElementById("muc-a-run-btn").hidden, true);
    assert.equal(dom.doc.getElementById("muc-a-open-btn").textContent, "Mở Mục A [HC]");

    // Verify assignCoverSheetSigner never touches P123 (463) even when invoked on unsigned P478/P116
    const coverRes = await runtimeBridge.sendMessage({
      type: MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER,
      nbDotDieuTriId: "603797",
      hisOrigin: HIS_WEB_ORIGIN,
    });
    assert.equal(coverRes.ok, true, coverRes.message);
    assert.equal(
      server.trinhKyBodies.some((x) => x.body.baoCaoId === MUC_A_REPORT_ID),
      false,
      "assignCoverSheetSigner must never trinh-ky P123"
    );
    assert.ok(
      server.trinhKyBodies.some(
        (x) => x.body.baoCaoId === COVER_SHEET_REPORT_ID || x.body.baoCaoId === MUC_B_REPORT_ID
      )
    );
  });

  it("3. Partial-Failure & Retry Recovery E2E: PUT ok + trinh-ky 500 preserves draft, retry succeeds & clears draft", async () => {
    const server = createFixtureMockServer({ failTrinhKyOnce: true });
    const sessionStorages = createTrackedStorage();
    const localStorages = createTrackedStorage();
    const jwt = createSyntheticJwt({ nhanVienId: 9001, ma: "VD9001", ten: "BS Nguyễn Văn A" });

    await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${jwt}` }],
      sessionStorages.storage,
      { apiOrigin: HIS_VDUH_API_ORIGIN }
    );

    let runtimeBridge = null;
    const handler = createMessageHandler({
      fetchImpl: server.fetchImpl,
      storage: sessionStorages.storage,
      settingsStorage: localStorages.storage,
      runtimeId: "ext-v513-phase04",
      nowMs: VALID_NOW_MS,
      runtime: {
        sendMessage(msg) {
          runtimeBridge?.dispatchBroadcast(msg);
        },
      },
    });
    runtimeBridge = createRuntimeBridge(handler, HIS_VDUH_ORIGIN);

    const dom = createPopupDomEnv();
    await initPopupApp({
      doc: dom.doc,
      win: dom.win,
      runtime: runtimeBridge,
      tabs: {
        async query() {
          return [{ id: 103, url: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/603797` }];
        },
      },
      storage: localStorages.storage,
      storageOnChanged: localStorages.storageOnChanged,
    });
    await flushMicrotasks();

    dom.doc.getElementById("tab-consultation").click();
    await flushMicrotasks();

    const ngoaiKhoaInput = dom.doc.getElementById("muc-a-ngoai-khoa-input");
    ngoaiKhoaInput.value = "Đau thắt lưng lan chân trái, tê bì bàn chân.";
    ngoaiKhoaInput.dispatchEvent({ type: "input" });
    await new Promise((r) => setTimeout(r, 450));

    // First attempt: PUT succeeds, trinh-ky returns 500 -> partial failure preserves draft & keeps form open
    dom.doc.getElementById("muc-a-run-btn").click();
    await flushMicrotasks(25);

    assert.equal(server.putBodies.length, 1);
    assert.equal(server.trinhKyBodies.length, 1);
    assert.equal(dom.doc.getElementById("muc-a-form-body").hidden, false);
    assert.equal(ngoaiKhoaInput.value, "Đau thắt lưng lan chân trái, tê bì bàn chân.");
    assert.ok(localStorages.store.get(STORAGE_KEYS.MUC_A_DRAFTS)?.["603797"], "draft preserved on partial failure");
    assert.match(dom.doc.getElementById("muc-a-action-status").textContent, /Đã lưu Mục A|chưa gán ký|gián đoạn/i);

    // Retry: succeeds, collapses form, clears draft
    dom.doc.getElementById("muc-a-run-btn").click();
    await flushMicrotasks(25);

    assert.equal(server.putBodies.length, 2);
    assert.equal(server.trinhKyBodies.length, 2);
    assert.equal(dom.doc.getElementById("muc-a-badge").textContent, "Đã ký");
    assert.equal(dom.doc.getElementById("muc-a-form-body").hidden, true);
    assert.equal(localStorages.store.get(STORAGE_KEYS.MUC_A_DRAFTS)?.["603797"], undefined);
  });

  it("4. Built extension/dist/ Bundle & Least-Privilege Manifest Audit", () => {
    const distDir = path.join(EXTENSION_ROOT, "dist");
    const validation = validateDistBundle(distDir);
    assert.ok(validation.manifestTargetsChecked >= 9);
    assert.ok(validation.totalFilesScanned >= 16);

    const distHtml = fs.readFileSync(path.join(distDir, "src/popup/popup.html"), "utf8");
    const distCss = fs.readFileSync(path.join(distDir, "src/popup/popup.css"), "utf8");
    const distPopupJs = fs.readFileSync(path.join(distDir, "src/popup/popup.js"), "utf8");
    const distSwJs = fs.readFileSync(path.join(distDir, "src/background/service-worker.js"), "utf8");
    const distManifest = JSON.parse(fs.readFileSync(path.join(distDir, "manifest.json"), "utf8"));

    assert.doesNotMatch(distHtml, /muc-a-subbadge/);
    assert.match(distHtml, /id="muc-a-form-body"/);
    assert.match(distHtml, /id="muc-a-run-btn"/);
    assert.match(distCss, /field-sizing:\s*content/);
    assert.match(distPopupJs, /AUTO_FILL_AND_SIGN_MUC_A/);
    assert.match(distSwJs, /nb-benh-an-muc-a/);

    assert.deepEqual(distManifest.permissions, ["activeTab", "storage", "webRequest", "clipboardWrite"]);
    assert.deepEqual(distManifest.host_permissions, [
      "http://10.212.1.100:2320/*",
      "http://10.212.1.100:2301/*",
      "https://his.vduh.org/*",
      "https://api-his.vduh.org/*",
    ]);
  });

  it("5. Static Security, Circular-Import, Bundle-Splitting & Fixture PII Hygiene Audit", () => {
    const srcDir = path.join(EXTENSION_ROOT, "src");
    const allSrcJs = collectFilesRecursive(srcDir, ".js");

    // Zero innerHTML in popup/background/shared (and zero eval / new Function anywhere in extension/src/)
    for (const file of allSrcJs) {
      const code = fs.readFileSync(file, "utf8");
      const rel = path.relative(srcDir, file).split(path.sep).join("/");
      if (!rel.startsWith("content/discharge-autofill-engine.js")) {
        assert.equal(/\binnerHTML\b/.test(code), false, `innerHTML found in ${rel}`);
      }
      assert.equal(/\beval\s*\(/.test(code), false, `eval() found in ${rel}`);
      assert.equal(/\bnew\s+Function\s*\(/.test(code), false, `new Function() found in ${rel}`);
    }

    // Zero dynamic import() in background/
    for (const file of collectFilesRecursive(path.join(srcDir, "background"), ".js")) {
      const code = fs.readFileSync(file, "utf8");
      assert.equal(/\bimport\s*\(/.test(code), false, `dynamic import() found in ${file}`);
    }

    // Zero DOM/chrome.* in shared/ (strip comments first, matching v5.12 static audit)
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
    // (excluding the legacy his-api-service.js token-store/router hub, matching v5.12 static audit).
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

    // Strict === re-export identity between ui-helpers.js and muc-a-domain.js
    for (const fnName of [
      "extractReasonFromNgoaiKhoa",
      "formatMucAVitalsSummary",
      "sanitizeMucADraftMap",
      "getMucADraftFromMap",
      "upsertMucADraftMap",
      "removeMucADraftFromMap",
    ]) {
      assert.strictEqual(mucADomain[fnName], uiHelpers[fnName], `${fnName} must be === re-exported`);
    }

    // popup.js stays at <= 8 static modules with zero cover-sheet-domain.js or muc-a-domain.js imports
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
    assert.ok(popupRelPaths.length <= 8, `Expected <= 8 static modules in popup.js, got ${popupRelPaths.length}`);
    assert.equal(popupRelPaths.includes("src/shared/cover-sheet-domain.js"), false);
    assert.equal(popupRelPaths.includes("src/shared/muc-a-domain.js"), false);

    // Zero real PII / JWT / signature path / trace IDs in muc-a-hc-603797 fixtures
    const forbiddenPatterns = [
      /LÊ TIẾN/i,
      /Trần Đình Toản/i,
      /T\.Đ\.Toản/i,
      /040089002910/,
      /GD4404019144802/,
      /0987764357/,
      /0936637234/,
      /Quỳnh Văn/i,
      /Quỳnh Tân/i,
      /Quỳnh Lập/i,
      /VD2612005853/,
      /2612080967/,
      /eyJ[A-Za-z0-9_-]{10,}/,
      /anh-ky\//,
      /VD-HIS-APP-/,
    ];
    for (const f of fs.readdirSync(FIXTURE_DIR)) {
      const content = fs.readFileSync(path.join(FIXTURE_DIR, f), "utf8");
      for (const re of forbiddenPatterns) {
        assert.equal(re.test(content), false, `PII/JWT leak ${re} in ${f}`);
      }
    }

    // Verify checklist doc exists
    assert.equal(
      fs.existsSync(path.join(REPO_ROOT, "docs/CHECKLIST-v513-muc-a-auto-fill-and-sign.md")),
      true
    );
  });
});
