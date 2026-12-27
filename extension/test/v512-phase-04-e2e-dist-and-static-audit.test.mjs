import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { validateDistBundle } from "../scripts/build.mjs";
import {
  COVER_SHEET_API_PATH,
  COVER_SHEET_FORM_CODE,
  COVER_SHEET_REPORT_ID,
  DISCHARGE_MODES,
  FOUR_FORM_PHIEU_IN_QUERY,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  MUC_B_API_PATH,
  MUC_B_REPORT_ID,
  PHIEU_IN_QUERY,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import {
  captureBearerFromHeaders,
  createMessageHandler,
} from "../src/background/his-api-service.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(EXTENSION_ROOT, "..");
const KI_FIXTURE_DIR = path.resolve(__dirname, "fixtures", "ki-to-bia-594441");
const GAN_FIXTURE_DIR = path.resolve(__dirname, "fixtures", "gan-ki-thu-truong-594441");

const VALID_NOW_MS = Date.UTC(2026, 11, 9, 2, 30, 0);
const VALID_EXP_SEC = Math.floor(VALID_NOW_MS / 1000) + 7200;

function readJsonFixture(dir, filename) {
  return JSON.parse(fs.readFileSync(path.join(dir, filename), "utf8"));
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

function createRuntimeBridge(handler, sender) {
  return {
    id: sender.id,
    sendMessage(message) {
      return new Promise((resolve) => {
        const keepOpen = handler(message, sender, resolve);
        assert.equal(keepOpen, true);
      });
    },
  };
}

function flushMicrotasks(cycles = 12) {
  let chain = Promise.resolve();
  for (let i = 0; i < cycles; i += 1) {
    chain = chain.then(() => Promise.resolve());
  }
  return chain.then(() => new Promise((r) => setTimeout(r, 5)));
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
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(evt) {
        for (const fn of listeners.get(evt.type) || []) {
          fn({ target: el, currentTarget: el, preventDefault() {}, ...evt });
        }
      },
      click() {
        if (!disabled) el.dispatchEvent({ type: "click" });
      },
    };
    return el;
  }

  const body = makeEl("body");
  const stack = [body];
  const voidTags = new Set(["meta", "link", "input", "br", "hr", "img"]);
  const tokenRegex = /<!--[\s\S]*?-->|<\/?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
  let match;
  while ((match = tokenRegex.exec(popupHtml)) !== null) {
    const [full, tagRaw, attrsRaw, textChunk] = match;
    if (full.startsWith("<!--")) continue;
    if (textChunk !== undefined) {
      const parent = stack[stack.length - 1];
      if (parent && parent.children.length === 0 && textChunk.trim()) {
        parent.textContent = textChunk.trim();
      }
      continue;
    }
    const tag = tagRaw.toLowerCase();
    if (["html", "head", "body", "script", "title"].includes(tag) || full.startsWith("<!")) {
      continue;
    }
    if (full.startsWith("</")) {
      while (stack.length > 1 && stack[stack.length - 1].tagName !== tag.toUpperCase()) {
        stack.pop();
      }
      if (stack.length > 1) stack.pop();
      continue;
    }
    const el = makeEl(tag);
    const attrRegex = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
    let am;
    while ((am = attrRegex.exec(attrsRaw)) !== null) {
      const [, k, v] = am;
      if (k === "hidden") el.hidden = true;
      else if (k === "disabled") el.disabled = true;
      else if (k === "selected") el.selected = true;
      else if (k === "value" && v !== undefined) el.value = v;
      else el.setAttribute(k, v ?? "");
    }
    stack[stack.length - 1].appendChild(el);
    if (!voidTags.has(tag) && !full.endsWith("/>")) {
      stack.push(el);
    }
  }

  const doc = {
    body,
    getElementById(id) {
      return elements.get(id) ?? null;
    },
    createElement(tag) {
      return makeEl(tag);
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
  const win = {
    addEventListener() {},
    removeEventListener() {},
  };
  return { doc, win };
}

function collectJsFilesRecursive(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectJsFilesRecursive(full));
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      files.push(full);
    }
  }
  return files;
}

describe("v5.12 Phase 04: Anonymized Fixtures, Dual-Origin E2E Replay, Dist Bundle & Static Audit", () => {
  it("1. Dual-Origin Stateful ki-to-bia-594441 Replay (:2320/:2301 & https://his.vduh.org): 0->2 fresh, 1->2 resume (other clinician), and L2 partial-failure recovery", async () => {
    const chanKy = readJsonFixture(KI_FIXTURE_DIR, "dm-bao-cao-chan-ky-1002.json");
    assert.equal(chanKy.data.soCapKy, 2);
    assert.equal(chanKy.data.quyenKy1Id, 3);
    assert.equal(chanKy.data.quyenKy2Id, 2202);

    const fPhieuL1 = readJsonFixture(KI_FIXTURE_DIR, "phieu-in-594441-level1-only.json");
    const fPhieuL2 = readJsonFixture(KI_FIXTURE_DIR, "phieu-in-594441-level2-signed.json");
    const fToBiaL1 = readJsonFixture(KI_FIXTURE_DIR, "to-bia-594441-level1-only.json");
    const fToBiaL2 = readJsonFixture(KI_FIXTURE_DIR, "to-bia-594441-level2-signed.json");
    const fKcvCatalog = readJsonFixture(KI_FIXTURE_DIR, "kcv-catalog-2202.json");

    const origins = [
      { webOrigin: HIS_WEB_ORIGIN, apiOrigin: HIS_API_ORIGIN, jwtNhanVienId: 4576, jwtMa: "BS_L1", jwtTen: "BS_LEVEL1" },
      { webOrigin: HIS_VDUH_ORIGIN, apiOrigin: HIS_VDUH_API_ORIGIN, jwtNhanVienId: 4576, jwtMa: "BS_L1", jwtTen: "BS_LEVEL1" },
    ];

    for (const originCfg of origins) {
      const { webOrigin, apiOrigin } = originCfg;
      const jwt = createSyntheticJwt({
        nhanVienId: originCfg.jwtNhanVienId,
        ma: originCfg.jwtMa,
        ten: originCfg.jwtTen,
      });
      const sessionArea = createTrackedStorage();
      const localArea = createTrackedStorage({
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
          hospitalDirectorCode: "VD01207",
          hospitalDirectorName: "BS_DIRECTOR",
        },
      });
      await captureBearerFromHeaders(
        [{ name: "Authorization", value: `Bearer ${jwt}` }],
        sessionArea.storage,
        { apiOrigin }
      );

      // 1A. Fresh 0 -> 2 + Mục B P116 + idempotent repeat
      const serverA = { p478Level: 0, mucBSigned: false, requests: [] };
      const fetchA = async (url, init = {}) => {
        const parsed = new URL(url);
        assert.equal(parsed.origin, apiOrigin);
        assert.equal(init.headers?.Authorization, `Bearer ${jwt}`);
        const method = init.method || "GET";
        const body = init.body ? JSON.parse(init.body) : null;
        serverA.requests.push({ method, pathname: parsed.pathname, body, headers: init.headers });

        if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-in/594441") {
          const payload = structuredClone(serverA.p478Level >= 2 ? fPhieuL2 : fPhieuL1);
          const p478 = payload.data.find((x) => x.ma === COVER_SHEET_FORM_CODE).dsSoPhieu[0];
          const p116 = payload.data.find((x) => x.ma === "P116").dsSoPhieu[0];
          if (serverA.p478Level === 0) {
            p478.chuKySo = null;
            p478.trangThai = 0;
            p478.lichSuKyId = null;
            p478.dsChuKy = [];
          }
          if (!serverA.mucBSigned) {
            p116.chuKySo = null;
            p116.trangThai = 0;
            p116.lichSuKyId = null;
            p116.dsChuKy = [];
          }
          return jsonResponse(payload);
        }
        if (parsed.pathname === "/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien") {
          return jsonResponse(fKcvCatalog);
        }
        if (parsed.pathname === `/${COVER_SHEET_API_PATH}/594441`) {
          if (method === "GET") {
            const payload = structuredClone(serverA.p478Level >= 2 ? fToBiaL2 : fToBiaL1);
            if (serverA.p478Level === 0) {
              payload.data.lichSuKy = null;
            }
            return jsonResponse(payload);
          }
          if (method === "PUT") {
            const base = structuredClone(serverA.p478Level >= 1 ? fToBiaL1.data : fToBiaL1.data);
            if (serverA.p478Level === 0) {
              base.lichSuKy = null;
            }
            return jsonResponse({ code: 0, data: { ...base, ...body, id: 594441 } });
          }
        }
        if (parsed.pathname === `/${MUC_B_API_PATH}/594441`) {
          if (method === "GET") {
            return jsonResponse({ code: 0, data: { id: 594441, nbDotDieuTriId: 594441, duLieu1: { thanhTien: null } } });
          }
          if (method === "PUT") {
            return jsonResponse({ code: 0, data: { ...body, id: 594441 } });
          }
        }
        if (parsed.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky" && method === "POST") {
          if (body.baoCaoId === COVER_SHEET_REPORT_ID && body.chuKySo === 1) {
            serverA.p478Level = 1;
          } else if (body.baoCaoId === COVER_SHEET_REPORT_ID && body.chuKySo === 2) {
            serverA.p478Level = 2;
          } else if (body.baoCaoId === MUC_B_REPORT_ID) {
            serverA.mucBSigned = true;
          }
          return new Response("", { status: 200 });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      };

      const handlerA = createMessageHandler({
        fetchImpl: fetchA,
        storage: sessionArea.storage,
        settingsStorage: localArea.storage,
        runtimeId: "ext-v512-e2e",
        nowMs: VALID_NOW_MS,
      });
      const senderA = {
        id: "ext-v512-e2e",
        origin: webOrigin,
        tab: { id: 1, url: `${webOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594441` },
      };
      const bridgeA = createRuntimeBridge(handlerA, senderA);

      const freshRes = await bridgeA.sendMessage({
        type: MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER,
        nbDotDieuTriId: "594441",
        settings: { hospitalDirectorCode: "VD01207", hospitalDirectorName: "BS_DIRECTOR" },
      });
      assert.equal(freshRes.ok, true);
      assert.equal(freshRes.status, "assigned");
      assert.equal(freshRes.verified, true);
      assert.equal(freshRes.data.level1Signed, true);
      assert.equal(freshRes.data.level2Signed, true);
      assert.equal(freshRes.data.allSigned, true);
      assert.equal(freshRes.data.level2SignerId, 4584);

      const trinhKyPosts = serverA.requests.filter((r) => r.pathname.endsWith("/trinh-ky"));
      assert.equal(trinhKyPosts.length, 3);
      assert.equal(trinhKyPosts[0].body.baoCaoId, 1002);
      assert.equal(trinhKyPosts[0].body.chuKySo, 1);
      assert.equal(trinhKyPosts[1].body.baoCaoId, 1002);
      assert.equal(trinhKyPosts[1].body.chuKySo, 2);
      assert.equal(trinhKyPosts[1].body.id, 3553299);
      assert.equal(trinhKyPosts[1].body.nguoiKyId, 4584);
      assert.equal(Object.hasOwn(trinhKyPosts[1].body.duLieu, "uniqKey"), false);
      assert.equal(trinhKyPosts[1].body.duLieu.cdTuVong, null);
      assert.equal(trinhKyPosts[1].body.duLieu.lichSuKy_id, 3553299);
      assert.equal(trinhKyPosts[2].body.baoCaoId, 493);

      // Idempotent repeat -> 0 PUT/POST
      serverA.requests.length = 0;
      const repeatRes = await bridgeA.sendMessage({
        type: MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER,
        nbDotDieuTriId: "594441",
      });
      assert.equal(repeatRes.ok, true);
      assert.equal(repeatRes.status, "already_signed");
      assert.equal(
        serverA.requests.some((r) => r.method === "PUT" || r.method === "POST"),
        false
      );

      // 1B. Resume 1 -> 2 when L1 was signed by ANOTHER clinician (4576 vs JWT 9999)
      const otherJwt = createSyntheticJwt({ nhanVienId: 9999, ma: "BS_OTHER", ten: "BS_OTHER" });
      const resumeSession = createTrackedStorage();
      await captureBearerFromHeaders(
        [{ name: "Authorization", value: `Bearer ${otherJwt}` }],
        resumeSession.storage,
        { apiOrigin }
      );
      const serverB = { p478Level: 1, mucBSigned: false, requests: [] };
      const handlerB = createMessageHandler({
        storage: resumeSession.storage,
        settingsStorage: localArea.storage,
        runtimeId: "ext-v512-e2e",
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, init = {}) => {
          const parsed = new URL(url);
          const method = init.method || "GET";
          const body = init.body ? JSON.parse(init.body) : null;
          serverB.requests.push({ method, pathname: parsed.pathname, body });

          if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-in/594441") {
            const payload = structuredClone(serverB.p478Level >= 2 ? fPhieuL2 : fPhieuL1);
            if (!serverB.mucBSigned) {
              const p116 = payload.data.find((x) => x.ma === "P116").dsSoPhieu[0];
              p116.chuKySo = null;
              p116.trangThai = 0;
              p116.lichSuKyId = null;
              p116.dsChuKy = [];
            }
            return jsonResponse(payload);
          }
          if (parsed.pathname === "/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien") {
            return jsonResponse(fKcvCatalog);
          }
          if (parsed.pathname === `/${COVER_SHEET_API_PATH}/594441`) {
            return jsonResponse(method === "GET" ? fToBiaL1 : { code: 0, data: { ...fToBiaL1.data, ...body } });
          }
          if (parsed.pathname === `/${MUC_B_API_PATH}/594441`) {
            return jsonResponse({ code: 0, data: { id: 594441, duLieu1: { thanhTien: null } } });
          }
          if (parsed.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
            if (body.baoCaoId === 1002 && body.chuKySo === 2) serverB.p478Level = 2;
            if (body.baoCaoId === 493) serverB.mucBSigned = true;
            return new Response("", { status: 200 });
          }
          throw new Error(`Unexpected resume request: ${method} ${url}`);
        },
      });
      const resumeRes = await createRuntimeBridge(handlerB, senderA).sendMessage({
        type: MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER,
        nbDotDieuTriId: "594441",
        settings: { hospitalDirectorCode: "VD01207" },
      });
      assert.equal(resumeRes.ok, true);
      assert.equal(resumeRes.data.level1SignerName, "BS_LEVEL1");
      assert.equal(resumeRes.data.level2SignerName, "BS_DIRECTOR");
      const resumeP478Posts = serverB.requests.filter(
        (r) => r.pathname.endsWith("/trinh-ky") && r.body.baoCaoId === 1002
      );
      assert.equal(resumeP478Posts.length, 1);
      assert.equal(resumeP478Posts[0].body.chuKySo, 2);
      assert.equal(resumeP478Posts[0].body.id, 3553299);

      // 1C. Partial-failure recovery: L2 KCV failure -> P116 still succeeds -> retry finishes ONLY L2
      const partialSession = createTrackedStorage();
      await captureBearerFromHeaders(
        [{ name: "Authorization", value: `Bearer ${jwt}` }],
        partialSession.storage,
        { apiOrigin }
      );
      const serverC = { p478Level: 0, mucBSigned: false, failKcv: true, posts: [] };
      const handlerC = createMessageHandler({
        storage: partialSession.storage,
        settingsStorage: localArea.storage,
        runtimeId: "ext-v512-e2e",
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, init = {}) => {
          const parsed = new URL(url);
          const method = init.method || "GET";
          const body = init.body ? JSON.parse(init.body) : null;

          if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-in/594441") {
            const payload = structuredClone(serverC.p478Level >= 2 ? fPhieuL2 : fPhieuL1);
            const p478 = payload.data.find((x) => x.ma === COVER_SHEET_FORM_CODE).dsSoPhieu[0];
            const p116 = payload.data.find((x) => x.ma === "P116").dsSoPhieu[0];
            if (serverC.p478Level === 0) {
              p478.chuKySo = null;
              p478.trangThai = 0;
              p478.lichSuKyId = null;
              p478.dsChuKy = [];
            }
            if (!serverC.mucBSigned) {
              p116.chuKySo = null;
              p116.trangThai = 0;
              p116.lichSuKyId = null;
              p116.dsChuKy = [];
            } else {
              const signedP116Idx = payload.data.findIndex((x) => x.ma === "P116");
              payload.data[signedP116Idx] = structuredClone(fPhieuL2.data.find((x) => x.ma === "P116"));
            }
            return jsonResponse(payload);
          }
          if (parsed.pathname === "/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien") {
            if (serverC.failKcv) {
              return jsonResponse({ code: 500, message: "KCV tạm lỗi" }, 500);
            }
            return jsonResponse(fKcvCatalog);
          }
          if (parsed.pathname === `/${COVER_SHEET_API_PATH}/594441`) {
            const base = structuredClone(fToBiaL1);
            if (serverC.p478Level === 0) base.data.lichSuKy = null;
            return jsonResponse(method === "GET" ? base : { code: 0, data: { ...base.data, ...body } });
          }
          if (parsed.pathname === `/${MUC_B_API_PATH}/594441`) {
            return jsonResponse({ code: 0, data: { id: 594441, duLieu1: { thanhTien: null } } });
          }
          if (parsed.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky" && method === "POST") {
            serverC.posts.push(body);
            if (body.baoCaoId === 1002 && body.chuKySo === 1) serverC.p478Level = 1;
            if (body.baoCaoId === 1002 && body.chuKySo === 2) serverC.p478Level = 2;
            if (body.baoCaoId === 493) serverC.mucBSigned = true;
            return new Response("", { status: 200 });
          }
          throw new Error(`Unexpected partial request: ${method} ${url}`);
        },
      });
      const bridgeC = createRuntimeBridge(handlerC, senderA);

      const failL2Res = await bridgeC.sendMessage({
        type: MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER,
        nbDotDieuTriId: "594441",
        settings: { hospitalDirectorCode: "VD01207" },
      });
      assert.equal(failL2Res.ok, false);
      assert.equal(failL2Res.partial, true);
      assert.equal(failL2Res.data.level1Signed, true);
      assert.equal(failL2Res.data.level2Signed, false);
      assert.equal(failL2Res.data.mucB.signed, true);
      assert.deepEqual(
        serverC.posts.map((p) => [p.baoCaoId, p.chuKySo ?? 1]),
        [
          [1002, 1],
          [493, 1],
        ]
      );

      // Restore KCV catalog and retry -> ONLY L2 runs (0 duplicate L1/P116)
      serverC.failKcv = false;
      serverC.posts.length = 0;
      const retryRes = await bridgeC.sendMessage({
        type: MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER,
        nbDotDieuTriId: "594441",
        settings: { hospitalDirectorCode: "VD01207" },
      });
      assert.equal(retryRes.ok, true);
      assert.equal(retryRes.status, "assigned");
      assert.equal(retryRes.data.allSigned, true);
      assert.deepEqual(
        serverC.posts.map((p) => [p.baoCaoId, p.chuKySo ?? 1]),
        [[1002, 2]]
      );
    }
  });

  it("2. Dual-Origin Stateful gan-ki-thu-truong-594441 Replay (:2320/:2301 & https://his.vduh.org): L2 placeholder, multi-P060, missing P060 skip, 3B gate & 4C continuation", async () => {
    const fPlaceholder = readJsonFixture(GAN_FIXTURE_DIR, "phieu-in-001-l1-signed-l2-placeholder.json");
    const fP036Assigned = readJsonFixture(GAN_FIXTURE_DIR, "phieu-in-001-p036-l2-assigned.json");
    const fBothAssigned = readJsonFixture(GAN_FIXTURE_DIR, "phieu-in-001-both-l2-assigned.json");
    const fTrinhKyResp = readJsonFixture(GAN_FIXTURE_DIR, "trinh-ky-l2-responses.json");
    const fKcvCatalog = readJsonFixture(KI_FIXTURE_DIR, "kcv-catalog-2202.json");

    const origins = [
      { webOrigin: HIS_WEB_ORIGIN, apiOrigin: HIS_API_ORIGIN },
      { webOrigin: HIS_VDUH_ORIGIN, apiOrigin: HIS_VDUH_API_ORIGIN },
    ];

    for (const { webOrigin, apiOrigin } of origins) {
      const jwt = createSyntheticJwt({ nhanVienId: 4576, ma: "BS_L1", ten: "BS_LEVEL1" });
      const localArea = createTrackedStorage({
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
          hospitalDirectorCode: "VD01207",
          hospitalDirectorName: "BS_DIRECTOR",
        },
      });
      const sender = {
        id: "ext-v512-gan",
        origin: webOrigin,
        tab: { id: 2, url: `${webOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594441` },
      };

      // 2A. Standard P036 + P060 with empty HIS L2 placeholder -> wire payloads + Popup lock
      {
        const sessionArea = createTrackedStorage();
        await captureBearerFromHeaders(
          [{ name: "Authorization", value: `Bearer ${jwt}` }],
          sessionArea.storage,
          { apiOrigin }
        );
        const state = { p036Done: false, p060Done: false, trinhKyBodies: [] };
        const handler = createMessageHandler({
          storage: sessionArea.storage,
          settingsStorage: localArea.storage,
          runtimeId: "ext-v512-gan",
          nowMs: VALID_NOW_MS,
          fetchImpl: async (url, init = {}) => {
            const parsed = new URL(url);
            assert.equal(parsed.origin, apiOrigin);
            const body = init.body ? JSON.parse(init.body) : null;
            if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/phieu-in/594441") {
              if (state.p036Done && state.p060Done) return jsonResponse(fBothAssigned);
              if (state.p036Done) return jsonResponse(fP036Assigned);
              return jsonResponse(fPlaceholder);
            }
            if (parsed.pathname === "/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien") {
              return jsonResponse(fKcvCatalog);
            }
            if (parsed.pathname === "/api/his/v1/nb-dot-dieu-tri/noi-tru/594441") {
              return jsonResponse({ code: 0, data: { id: 594441, diaChi: "Hà Nội" } });
            }
            if (parsed.pathname === "/api/his/v1/nb-chuyen-vien") {
              return jsonResponse({ code: 0, data: [] });
            }
            if (parsed.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky" && init.method === "POST") {
              state.trinhKyBodies.push(body);
              if (body.id === 3553301) {
                state.p036Done = true;
                return jsonResponse(fTrinhKyResp.p036);
              }
              if (body.id === 3553320) {
                state.p060Done = true;
                return jsonResponse(fTrinhKyResp.p060);
              }
            }
            throw new Error(`Unexpected 2A request: ${init.method || "GET"} ${url}`);
          },
        });
        const bridge = createRuntimeBridge(handler, sender);
        const statusPre = await bridge.sendMessage({
          type: MESSAGE_TYPES.GET_REFERRAL_STATUS,
          nbDotDieuTriId: "594441",
          mode: DISCHARGE_MODES.RA_VIEN,
        });
        assert.equal(statusPre.ok, true);
        assert.equal(statusPre.data.directorTwoForms.existingCount, 2);
        assert.equal(statusPre.data.directorTwoForms.assignedCount, 0);
        assert.equal(statusPre.data.directorTwoForms.readyCount, 2);
        assert.equal(statusPre.data.directorTwoForms.allAssigned, false);

        const signRes = await bridge.sendMessage({
          type: MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS,
          nbDotDieuTriId: "594441",
          settings: { hospitalDirectorCode: "VD01207" },
        });
        assert.equal(signRes.ok, true);
        assert.equal(signRes.verified, true);
        assert.equal(signRes.data.directorTwoForms.allAssigned, true);
        assert.deepEqual(state.trinhKyBodies, [
          { id: 3553301, chuKySo: 2, nguoiKyId: 4584 },
          { id: 3553320, chuKySo: 2, nguoiKyId: 4584 },
        ]);

        // Popup UI verification against post-sign state
        const { doc, win } = createPopupDomEnv();
        await initPopupApp({
          doc,
          win,
          nav: {},
          runtime: bridge,
          storage: localArea.storage,
          storageOnChanged: localArea.storageOnChanged,
          tabs: {
            async query() {
              return [{ id: 2, url: sender.tab.url }];
            },
          },
        });
        await flushMicrotasks();
        const directorSignBtnEl = doc.getElementById("director-sign-btn");
        assert.equal(directorSignBtnEl.disabled, true);
        assert.equal(directorSignBtnEl.textContent, "Đã gán");
        assert.match(directorSignBtnEl.getAttribute("title") ?? "", /Gán kí thủ trưởng/);
        assert.match(directorSignBtnEl.getAttribute("aria-label") ?? "", /Gán kí thủ trưởng/);

        // Repeat call -> 0 POSTs
        state.trinhKyBodies.length = 0;
        const repeat = await bridge.sendMessage({
          type: MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS,
          nbDotDieuTriId: "594441",
        });
        assert.equal(repeat.ok, true);
        assert.equal(state.trinhKyBodies.length, 0);
      }

      // 2B. Multi-item P060 + 2C. Missing P060 skip + 2D. 3B gate & 4C continuation
      for (const variant of ["multi_p060", "missing_p060", "gate_3b_4c"]) {
        const sessionArea = createTrackedStorage();
        await captureBearerFromHeaders(
          [{ name: "Authorization", value: `Bearer ${jwt}` }],
          sessionArea.storage,
          { apiOrigin }
        );
        const signedIds = new Set();
        const posts = [];

        const buildPhieuInForVariant = () => {
          const cloned = structuredClone(fPlaceholder);
          const p036Group = cloned.data.find((x) => x.ma === "P036");
          const p060Group = cloned.data.find((x) => x.ma === "P060");

          if (variant === "multi_p060") {
            const secondP060 = structuredClone(p060Group.dsSoPhieu[0]);
            secondP060.soPhieu = "20678921";
            secondP060.lichSuKyId = 3553399;
            secondP060.dsChuKy[0].id = 3553399;
            secondP060.dsChuKy[1].id = 3553399;
            p060Group.dsSoPhieu.push(secondP060);
          } else if (variant === "missing_p060") {
            cloned.data = cloned.data.filter((x) => x.ma !== "P060");
          } else if (variant === "gate_3b_4c") {
            // P036 L1 only assigned (trangThai: 10, no fileSauKy, no thoiGianKy) -> blocked by 3B
            const p036Item = p036Group.dsSoPhieu[0];
            p036Item.trangThai = 10;
            p036Item.dsChuKy = [
              {
                ...p036Item.dsChuKy[0],
                trangThai: 10,
                fileSauKy: null,
                thoiGianKy: null,
              },
              p036Item.dsChuKy[1],
            ];
          }

          for (const g of cloned.data) {
            if (g.ma !== "P036" && g.ma !== "P060") continue;
            for (const item of g.dsSoPhieu) {
              if (signedIds.has(item.lichSuKyId)) {
                item.chuKySo = 2;
                item.trangThai = 10;
                item.dsChuKy[1].nguoiKyId = 4584;
                item.dsChuKy[1].tenNguoiKy = "BS_DIRECTOR";
              }
            }
          }
          return cloned;
        };

        const handler = createMessageHandler({
          storage: sessionArea.storage,
          settingsStorage: localArea.storage,
          runtimeId: "ext-v512-gan",
          nowMs: VALID_NOW_MS,
          fetchImpl: async (url, init = {}) => {
            const parsed = new URL(url);
            const body = init.body ? JSON.parse(init.body) : null;
            if (parsed.pathname.includes("/phieu-in/")) {
              return jsonResponse(buildPhieuInForVariant());
            }
            if (parsed.pathname === "/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien") {
              return jsonResponse(fKcvCatalog);
            }
            if (parsed.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky" && init.method === "POST") {
              posts.push(body);
              signedIds.add(body.id);
              return jsonResponse({ code: 0, data: { id: body.id, trangThai: 10 }, message: null });
            }
            throw new Error(`Unexpected variant request: ${url}`);
          },
        });
        const res = await createRuntimeBridge(handler, sender).sendMessage({
          type: MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS,
          nbDotDieuTriId: "594441",
          settings: { hospitalDirectorCode: "VD01207" },
        });

        if (variant === "multi_p060") {
          assert.equal(res.ok, true);
          assert.equal(res.data.directorTwoForms.existingCount, 3);
          assert.equal(res.data.directorTwoForms.assignedCount, 3);
          assert.deepEqual(posts, [
            { id: 3553301, chuKySo: 2, nguoiKyId: 4584 },
            { id: 3553320, chuKySo: 2, nguoiKyId: 4584 },
            { id: 3553399, chuKySo: 2, nguoiKyId: 4584 },
          ]);
        } else if (variant === "missing_p060") {
          assert.equal(res.ok, true);
          assert.equal(res.data.directorTwoForms.existingCount, 1);
          assert.equal(res.data.directorTwoForms.allAssigned, true);
          assert.deepEqual(posts, [{ id: 3553301, chuKySo: 2, nguoiKyId: 4584 }]);
        } else {
          assert.equal(res.ok, false);
          assert.equal(res.partial, true);
          assert.equal(res.data.failedItems.length, 1);
          assert.equal(res.data.failedItems[0].formCode, "P036");
          assert.equal(res.data.failedItems[0].code, "LEVEL1_NOT_DIGITALLY_SIGNED");
          assert.equal(res.data.completedItems.length, 1);
          assert.equal(res.data.completedItems[0].formCode, "P060");
          // P036 (3553301) blocked upfront; ONLY P060 (3553320) sent
          assert.deepEqual(posts, [{ id: 3553320, chuKySo: 2, nguoiKyId: 4584 }]);
        }
      }
    }
  });

  it("3. Production extension/dist/ Bundle Integrity & Live QA Checklist Verification", () => {
    const distDir = path.join(EXTENSION_ROOT, "dist");
    assert.equal(fs.existsSync(distDir), true, "extension/dist/ must exist");

    const validation = validateDistBundle(distDir);
    assert.ok(validation.manifestTargetsChecked >= 9);
    assert.ok(validation.contentFilesChecked >= 3);
    assert.ok(validation.totalFilesScanned >= 5);

    const swCode = fs.readFileSync(path.join(distDir, "src/background/service-worker.js"), "utf8");
    assert.equal(swCode.includes("SIGN_DIRECTOR_TWO_FORMS"), true);
    assert.equal(swCode.includes("LEVEL1_NOT_DIGITALLY_SIGNED"), true);
    assert.equal(swCode.includes("quyenKyTiepTheoId"), true);
    assert.equal(swCode.includes("https://his.vduh.org"), true);
    assert.equal(/\bimport\s*\(/.test(swCode), false);

    const popupHtml = fs.readFileSync(path.join(distDir, "src/popup/popup.html"), "utf8");
    for (const marker of [
      "director-sign-group",
      "director-sign-info",
      "director-sign-btn",
      "director-sign-status",
      "Gán kí thủ trưởng",
    ]) {
      assert.equal(popupHtml.includes(marker), true, `dist popup.html missing ${marker}`);
    }

    const popupJs = fs.readFileSync(path.join(distDir, "src/popup/popup.js"), "utf8");
    const decodeJsEscapes = (code) =>
      code
        .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
        .replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    const decodedPopupJs = decodeJsEscapes(popupJs);

    for (const marker of [
      "SIGN_DIRECTOR_TWO_FORMS",
      "director-sign-btn",
      "Gán kí thủ trưởng",
      "P478: 1/2 cấp",
      "P478: Đã ký (2/2)",
    ]) {
      assert.equal(decodedPopupJs.includes(marker), true, `dist popup.js missing ${marker}`);
    }

    const checklistPath = path.join(REPO_ROOT, "docs/CHECKLIST-v512-p478-two-level-signing.md");
    assert.equal(fs.existsSync(checklistPath), true);
    const checklist = fs.readFileSync(checklistPath, "utf8");
    assert.ok(checklist.length > 1000);
    assert.match(checklist, /10\.212\.1\.100:2320/);
    assert.match(checklist, /https:\/\/his\.vduh\.org/);
    assert.match(checklist, /P478/);
    assert.match(checklist, /Gán kí thủ trưởng/);
    assert.match(checklist, /P036/);
    assert.match(checklist, /P060/);
    assert.match(checklist, /soCapKy === 1/);
    assert.match(checklist, /extension\/dist\//);
  });

  it("4. Static Fixture PII, Signature Path & JWT Hygiene Audit across all 10 Phase 04 fixtures", () => {
    const expectedKiFiles = [
      "dm-bao-cao-chan-ky-1002.json",
      "kcv-catalog-2202.json",
      "phieu-in-594441-level1-only.json",
      "phieu-in-594441-level2-signed.json",
      "to-bia-594441-level1-only.json",
      "to-bia-594441-level2-signed.json",
    ];
    const expectedGanFiles = [
      "phieu-in-001-both-l2-assigned.json",
      "phieu-in-001-l1-signed-l2-placeholder.json",
      "phieu-in-001-p036-l2-assigned.json",
      "trinh-ky-l2-responses.json",
    ];

    assert.deepEqual(fs.readdirSync(KI_FIXTURE_DIR).sort(), expectedKiFiles.sort());
    assert.deepEqual(fs.readdirSync(GAN_FIXTURE_DIR).sort(), expectedGanFiles.sort());

    const allFixtureFiles = [
      ...expectedKiFiles.map((name) => path.join(KI_FIXTURE_DIR, name)),
      ...expectedGanFiles.map((name) => path.join(GAN_FIXTURE_DIR, name)),
    ];

    const phoneOrCccdRegex = /\b0\d{9,11}\b/;
    const bhytRegex = /\b[A-Z]{2}\d{13}\b/;
    const imageExtRegex = /\.(?:png|jpe?g)\b/i;

    for (const filePath of allFixtureFiles) {
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw);
      assert.equal(typeof parsed, "object");
      assert.equal(raw.includes("eyJ"), false, `JWT fragment found in ${filePath}`);
      assert.equal(raw.includes("Bearer "), false, `Bearer token found in ${filePath}`);
      assert.equal(raw.includes("VD-HIS-APP-"), false, `Trace ID found in ${filePath}`);
      assert.equal(raw.includes("anh-ky"), false, `Signature image path found in ${filePath}`);
      assert.equal(imageExtRegex.test(raw), false, `Image extension found in ${filePath}`);
      assert.equal(phoneOrCccdRegex.test(raw), false, `Phone/CCCD pattern found in ${filePath}`);
      assert.equal(bhytRegex.test(raw), false, `BHYT pattern found in ${filePath}`);
    }
  });

  it("5. Static Security, Purity & Dependency Audit (manifest, XSS, background, shared purity, 0 circular ESM imports)", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(EXTENSION_ROOT, "manifest.json"), "utf8"));
    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, ["activeTab", "storage", "webRequest", "clipboardWrite"]);
    assert.deepEqual(manifest.host_permissions, [
      "http://10.212.1.100:2320/*",
      "http://10.212.1.100:2301/*",
      "https://his.vduh.org/*",
      "https://api-his.vduh.org/*",
    ]);

    const pkg = JSON.parse(fs.readFileSync(path.join(EXTENSION_ROOT, "package.json"), "utf8"));
    assert.equal(pkg.dependencies, undefined);

    const srcDir = path.join(EXTENSION_ROOT, "src");
    const allSrcJs = collectJsFilesRecursive(srcDir);
    assert.ok(allSrcJs.length >= 15);

    const adjacency = new Map();
    const importRe = /(?:import|export)\s+(?:[^"']*?\s+from\s+)?["'](\.[^"']+)["']/g;

    for (const filePath of allSrcJs) {
      const code = fs.readFileSync(filePath, "utf8");
      const stripped = code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
      const rel = path.relative(srcDir, filePath).split(path.sep).join("/");

      if (rel !== "content/discharge-autofill-engine.js") {
        assert.equal(/\binnerHTML\b/.test(stripped), false, `innerHTML forbidden in src/${rel}`);
      }
      assert.equal(/\beval\s*\(/.test(stripped), false, `eval() forbidden in src/${rel}`);
      assert.equal(/\bnew\s+Function\s*\(/.test(stripped), false, `new Function() forbidden in src/${rel}`);

      if (rel.startsWith("background/")) {
        assert.equal(/\bimport\s*\(/.test(stripped), false, `Dynamic import() forbidden in src/${rel}`);
      }
      if (rel.startsWith("shared/")) {
        assert.equal(/\bwindow\b/.test(stripped), false, `window forbidden in pure src/${rel}`);
        assert.equal(/\bdocument\b/.test(stripped), false, `document forbidden in pure src/${rel}`);
        assert.equal(/\bchrome\./.test(stripped), false, `chrome.* forbidden in pure src/${rel}`);
      }

      const deps = [];
      let m;
      importRe.lastIndex = 0;
      while ((m = importRe.exec(code)) !== null) {
        const resolved = path.resolve(path.dirname(filePath), m[1]);
        if (fs.existsSync(resolved)) {
          deps.push(resolved);
        }
      }
      adjacency.set(filePath, deps);
    }

    // DFS cycle check across shared, popup, content, and sibling background services
    // (excluding the legacy his-api-service.js token-store/router hub).
    const hisApiServicePath = path.join(srcDir, "background/his-api-service.js");
    const nonHubNodes = allSrcJs.filter((p) => p !== hisApiServicePath);
    const stateMap = new Map(); // 1 = visiting, 2 = done
    const cycles = [];
    function dfs(node, stack) {
      stateMap.set(node, 1);
      for (const next of adjacency.get(node) ?? []) {
        if (next === hisApiServicePath) continue;
        const st = stateMap.get(next) ?? 0;
        if (st === 1) {
          cycles.push([...stack, next].map((p) => path.relative(srcDir, p).split(path.sep).join("/")));
        } else if (st === 0) {
          dfs(next, [...stack, next]);
        }
      }
      stateMap.set(node, 2);
    }
    for (const node of nonHubNodes) {
      if (!stateMap.has(node)) {
        dfs(node, [node]);
      }
    }
    assert.deepEqual(cycles, [], `Circular ESM imports detected: ${JSON.stringify(cycles)}`);

    // Explicit cover-sheet-service <- referral-service direction check
    const coverServiceCode = fs
      .readFileSync(path.join(srcDir, "background/cover-sheet-service.js"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    const referralServiceCode = fs
      .readFileSync(path.join(srcDir, "background/referral-service.js"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    assert.equal(coverServiceCode.includes("referral-service"), false);
    assert.equal(referralServiceCode.includes('from "./cover-sheet-service.js"'), true);
    assert.equal(referralServiceCode.includes("fetchPermissionCatalogWithCache"), true);
  });
});
