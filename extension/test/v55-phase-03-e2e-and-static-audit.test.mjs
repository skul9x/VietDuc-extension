import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  HIS_API_ORIGIN,
  HIS_VDUG_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import { createMessageHandler, writeBearerToken } from "../src/background/his-api-service.js";
import {
  getConsultationExtractStatus,
  signConsultationExtract,
} from "../src/background/consultation-service.js";
import { createFloatingWidget } from "../src/content/floating-widget.js";
import { initContentApp } from "../src/content/content-main.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(EXTENSION_ROOT, "..");
const FIXTURE_DIR = resolve(__dirname, "fixtures", "trich-bien-ban-597314");

const flushMicrotasks = async (cycles = 14) => {
  for (let i = 0; i < cycles; i += 1) {
    await Promise.resolve();
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 0));
};

function loadJsonFixture(name) {
  return JSON.parse(readFileSync(resolve(FIXTURE_DIR, name), "utf8"));
}

function createFakeJwt(payload) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.sig`;
}

const VALID_NOW_MS = Date.parse("2026-12-03T19:16:00+07:00");
const SYNTHETIC_CLINICIAN_JWT = createFakeJwt({
  nhanVienId: 11152,
  user_name: "BS_KIEM_THU",
  full_name: "Bác sĩ Kiểm thử",
  exp: Math.floor(Date.parse("2026-12-03T23:59:59+07:00") / 1000),
});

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
      hasListener(fn) {
        return listeners.has(fn);
      },
    },
    storage: {
      async get(keys) {
        if (keys == null) return Object.fromEntries(store.entries());
        const list = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
        const out = {};
        for (const k of list) {
          if (store.has(k)) out[k] = store.get(k);
        }
        return out;
      },
      async set(entries) {
        const changes = {};
        for (const [k, v] of Object.entries(entries ?? {})) {
          const oldValue = store.has(k) ? store.get(k) : undefined;
          store.set(k, v);
          changes[k] = { oldValue, newValue: v };
        }
        if (Object.keys(changes).length > 0) {
          for (const fn of listeners) fn(changes, "local");
        }
      },
      async remove(keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        for (const k of list) store.delete(k);
      },
    },
  };
}

function createDomEnv(initialUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314`) {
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

    const el = {
      tagName: String(tagName).toUpperCase(),
      nodeType: 1,
      style: {},
      type: "",
      title: "",
      _listeners: listeners,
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
      get hidden() { return hidden; },
      set hidden(v) { hidden = Boolean(v); },
      get disabled() { return disabled; },
      set disabled(v) { disabled = Boolean(v); },
      get selected() { return selected; },
      set selected(v) { selected = Boolean(v); },
      get open() { return open; },
      set open(v) { open = Boolean(v); },
      get value() { return value; },
      set value(v) { value = String(v ?? ""); },
      get parentNode() { return parentNode; },
      set parentNode(v) { parentNode = v; },
      get children() { return children; },
      get firstChild() { return children[0] || null; },
      get shadowRoot() { return shadowRoot; },
      get textContent() {
        return children.length > 0 ? children.map((c) => c.textContent).join("") : text;
      },
      set textContent(v) {
        text = String(v ?? "");
        children.length = 0;
      },
      get innerText() { return this.textContent; },
      set innerText(v) { this.textContent = v; },
      get isConnected() {
        let cur = el;
        while (cur) {
          if (cur === doc.body || cur === doc.documentElement) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      appendChild(child) {
        if (!child) return child;
        if (child.nodeType === 11 && Array.isArray(child.children)) {
          for (const nested of [...child.children]) el.appendChild(nested);
          return child;
        }
        if (child.parentNode && typeof child.parentNode.removeChild === "function") {
          child.parentNode.removeChild(child);
        }
        children.push(child);
        child.parentNode = el;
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
        if (parentNode && typeof parentNode.removeChild === "function") {
          parentNode.removeChild(el);
        }
      },
      setAttribute(name, val) {
        const str = String(val ?? "");
        attributes.set(name, str);
        if (name === "id") id = str;
        if (name === "class") className = str;
      },
      getAttribute(name) {
        return attributes.has(name) ? attributes.get(name) : null;
      },
      attachShadow() {
        shadowRoot = createEl("#shadow-root");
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
      dispatchEvent(evt) {
        const eventObj = evt || { type: "" };
        eventObj.target = eventObj.target || el;
        eventObj.currentTarget = el;
        eventObj.preventDefault = eventObj.preventDefault || (() => {});
        for (const fn of [...(listeners.get(eventObj.type) ?? [])]) fn(eventObj);
        return true;
      },
      click() {
        el.dispatchEvent({ type: "click", target: el });
      },
      focus() {
        doc.activeElement = el;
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

  const doc = {
    body: createEl("body"),
    documentElement: createEl("html"),
    activeElement: null,
    createElement: (tag) => createEl(tag),
    createDocumentFragment: () => ({ nodeType: 11, children: [], appendChild(c) { this.children.push(c); return c; } }),
    getElementById: (id) => doc.body.querySelector(`#${id}`),
    querySelector: (sel) => doc.body.querySelector(sel),
    querySelectorAll: (sel) => doc.body.querySelectorAll(sel),
    addEventListener() {},
    removeEventListener() {},
  };

  const win = {
    location: { href: initialUrl },
    history: { pushState: (_s, _t, u) => { win.location.href = new URL(u, win.location.href).href; } },
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    open: () => null,
    Event: class { constructor(type) { this.type = type; } },
  };

  return { doc, win };
}

function createPopupDomFixture() {
  const { doc, win } = createDomEnv();
  const els = {};
  const addEl = (tag, id, className = "", text = "", props = {}) => {
    const el = doc.createElement(tag);
    el.id = id;
    if (className) el.className = className;
    if (text) el.textContent = text;
    Object.assign(el, props);
    els[id] = el;
    return el;
  };

  const mainView = addEl("div", "main-view", "view-panel");
  const authErrorBanner = addEl("div", "auth-error-banner", "auth-error-banner", "", { hidden: true });
  authErrorBanner.appendChild(addEl("span", "auth-error-text", "auth-error-text"));
  const addressSection = addEl("section", "patient-address-section", "patient-address-section");
  addressSection.appendChild(addEl("button", "copy-address-btn", "address-copy-btn", "Copy", { disabled: true }));
  addressSection.appendChild(addEl("div", "patient-address-value", "patient-address-value", "Chưa tải địa chỉ"));

  const tabList = addEl("div", "tab-list", "tab-list");
  const tabDischarge = addEl("button", "tab-discharge", "tab-btn tab-btn-active", "Ra viện + Chuyển tuyến");
  const tabConsultation = addEl("button", "tab-consultation", "tab-btn", "Làm Hội chẩn");
  tabList.appendChild(tabDischarge);
  tabList.appendChild(tabConsultation);

  const panelDischarge = addEl("section", "panel-discharge", "tab-panel");
  panelDischarge.appendChild(addEl("button", "autofill-btn", "btn btn-success", "Điền thông tin ra viện", { disabled: true }));
  panelDischarge.appendChild(addEl("div", "autofill-status", "status-slot", "", { hidden: true }));

  const panelConsultation = addEl("section", "panel-consultation", "tab-panel", "", { hidden: true });
  const headerBadgeGroup = addEl("div", "consult-header-badge-group", "header-badge-group");
  headerBadgeGroup.appendChild(addEl("span", "consult-extract-badge", "badge badge-muted", "Chưa kiểm tra"));
  headerBadgeGroup.appendChild(addEl("button", "consult-extract-check-btn", "btn-inline-check", "Kiểm tra", { disabled: true }));
  headerBadgeGroup.appendChild(addEl("button", "consult-extract-sign-btn", "btn-inline-sign", "Gán ký", { disabled: true }));
  panelConsultation.appendChild(headerBadgeGroup);
  panelConsultation.appendChild(addEl("div", "consult-extract-info", "cover-sheet-info", "Chưa kiểm tra Biên bản hội chẩn (P205)"));
  panelConsultation.appendChild(addEl("div", "consult-extract-status", "status-slot", "", { hidden: true }));

  mainView.appendChild(authErrorBanner);
  mainView.appendChild(addressSection);
  mainView.appendChild(tabList);
  mainView.appendChild(panelDischarge);
  mainView.appendChild(panelConsultation);
  doc.body.appendChild(addEl("span", "origin-chip", "origin-chip", "", { hidden: true }));
  doc.body.appendChild(mainView);
  doc.body.appendChild(addEl("section", "settings-section", "settings-section", "", { hidden: true }));

  return { doc, win, els };
}

function createFixtureReplayFetch({ beforePhieuIn, trichBienBan, trinhKyResp, afterPhieuIn }) {
  let signed = false;
  const requests = [];

  const fetchImpl = async (url, options = {}) => {
    const method = options.method || "GET";
    requests.push({ url, method, body: options.body ? JSON.parse(options.body) : null });

    if (url.includes("/api/his/v1/nb-dot-dieu-tri/phieu-in/597314") && url.includes("chiDinhTuDichVuId=135169")) {
      return new Response(JSON.stringify(signed ? afterPhieuIn : beforePhieuIn), { status: 200 });
    }
    if (url.includes("/api/his/v1/nb-bien-ban-hoi-chan/trich-bien-ban") && url.includes("id=135169")) {
      return new Response(JSON.stringify(trichBienBan), { status: 200 });
    }
    if (url.includes("/api/his/v1/nb-bien-ban-hoi-chan/135169") || (url.includes("/api/his/v1/nb-bien-ban-hoi-chan") && url.includes("id=135169"))) {
      return new Response(
        JSON.stringify({
          code: 0,
          data: { id: 135169, nbDotDieuTriId: 597314 },
        }),
        { status: 200 }
      );
    }
    if (url.includes("/api/his/v1/nv-lich-su-ky/trinh-ky") && method === "POST") {
      signed = true;
      return new Response(JSON.stringify(trinhKyResp), { status: 200 });
    }
    if (url.includes("/api/his/v1/nb-dot-dieu-tri/noi-tru/597314") || url.includes("/api/his/v1/nb-dot-dieu-tri/597314")) {
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            id: 597314,
            diaChi: "Xóm Kiểm thử, Xã Thí nghiệm, Hà Nội",
          },
        }),
        { status: 200 }
      );
    }
    if (url.includes("/api/his/v1/nb-dot-dieu-tri/phieu-in/597314")) {
      return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
    }
    return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
  };

  return {
    fetchImpl,
    requests,
    isSigned: () => signed,
  };
}

function createRuntimeBridge(handler) {
  return {
    id: "ext-v55-phase03",
    async sendMessage(msg) {
      return await new Promise((resolve) => {
        handler(msg, { id: "ext-v55-phase03", url: `${HIS_WEB_ORIGIN}/` }, resolve);
      });
    },
  };
}

describe("v5.5 Phase 03: Anonymized P205 Fixtures, E2E Replay & Static Security/Layout Audit", () => {
  it("1. Full E2E replay of trich-bien-ban-597314 fixtures across consultation-service.js and Popup (direct lookup, 1-click sign before Kiểm tra, idempotency)", async () => {
    const beforePhieuIn = loadJsonFixture("phieu-in-597314-023-135169-before.json");
    const trichBienBan = loadJsonFixture("trich-bien-ban-135169.json");
    const trinhKyResp = loadJsonFixture("trinh-ky-p205-response.json");
    const afterPhieuIn = loadJsonFixture("phieu-in-597314-023-135169-after.json");

    // 1A. Direct consultation-service.js replay (1-RTT lookup + 1-click sign + idempotent already_signed)
    {
      const replay = createFixtureReplayFetch({ beforePhieuIn, trichBienBan, trinhKyResp, afterPhieuIn });
      const { storage } = createTrackedStorage();
      await writeBearerToken(storage, SYNTHETIC_CLINICIAN_JWT, HIS_API_ORIGIN);

      const statusBefore = await getConsultationExtractStatus(
        {
          patientId: "597314",
          consultationId: "135169",
        },
        {
          webOrigin: HIS_WEB_ORIGIN,
          storage,
          fetchImpl: replay.fetchImpl,
          nowMs: VALID_NOW_MS,
        }
      );
      assert.equal(statusBefore.ok, true);
      assert.equal(statusBefore.data.hasConsultations, true);
      assert.equal(statusBefore.data.hasUnsignedExtract, true);
      assert.equal(statusBefore.data.allSigned, false);
      assert.equal(statusBefore.data.targetConsultation.id, "135169");
      assert.equal(replay.requests.length, 1, "Explicit consultationId lookup must take 1 RTT");

      const signResult = await signConsultationExtract(
        {
          patientId: "597314",
          consultationId: "135169",
        },
        {
          webOrigin: HIS_WEB_ORIGIN,
          storage,
          fetchImpl: replay.fetchImpl,
          nowMs: VALID_NOW_MS,
        }
      );
      assert.equal(signResult.ok, true);
      assert.equal(signResult.status, "assigned");
      assert.equal(signResult.data.baoCaoDaInId, 29980740);
      assert.equal(signResult.data.lichSuKyId, 3419858);

      const postSignCall = replay.requests.find((r) => r.method === "POST" && r.url.includes("/trinh-ky"));
      assert.deepEqual(postSignCall.body, {
        baoCaoDaInId: 29980740,
        trinhKyVaiTroId: null,
        nguoiKyId: 11152,
      });

      // Second call is idempotent already_signed (no second POST /trinh-ky)
      const secondSign = await signConsultationExtract(
        {
          patientId: "597314",
          consultationId: "135169",
        },
        {
          webOrigin: HIS_WEB_ORIGIN,
          storage,
          fetchImpl: replay.fetchImpl,
          nowMs: VALID_NOW_MS,
        }
      );
      assert.equal(secondSign.ok, true);
      assert.equal(secondSign.status, "already_signed");
      assert.equal(
        replay.requests.filter((r) => r.method === "POST" && r.url.includes("/trinh-ky")).length,
        1
      );
    }

    // 1B. Popup E2E replay on /bien-ban-hoi-chan/chi-tiet/135169: 1-click inline Gán ký BEFORE Kiểm tra
    {
      const replay = createFixtureReplayFetch({ beforePhieuIn, trichBienBan, trinhKyResp, afterPhieuIn });
      const localTracked = createTrackedStorage();
      const sessionTracked = createTrackedStorage();
      await writeBearerToken(sessionTracked.storage, SYNTHETIC_CLINICIAN_JWT, HIS_API_ORIGIN);

      const handler = createMessageHandler({
        storage: sessionTracked.storage,
        runtimeId: "ext-v55-phase03",
        fetchImpl: replay.fetchImpl,
        nowMs: VALID_NOW_MS,
      });
      const runtime = createRuntimeBridge(handler);
      const { doc, win, els } = createPopupDomFixture();

      await initPopupApp({
        doc,
        win,
        nav: {},
        runtime,
        storage: localTracked.storage,
        storageOnChanged: localTracked.storageOnChanged,
        tabs: {
          async query() {
            return [
              {
                id: 101,
                url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/135169`,
              },
            ];
          },
        },
      });
      await flushMicrotasks();

      // Auth banner hidden when connected; address pinned above tablist on Tab 2
      assert.equal(els["auth-error-banner"].hidden, true);
      assert.equal(els["panel-consultation"].hidden, false);
      assert.equal(els["patient-address-value"].textContent, "Xóm Kiểm thử, Xã Thí nghiệm, Hà Nội");
      assert.equal(els["copy-address-btn"].disabled, false);

      // Inline Gán ký is visible and clickable even before clicking Kiểm tra
      const signBtn = els["consult-extract-sign-btn"];
      assert.equal(signBtn.hidden, false);
      assert.equal(signBtn.disabled, false);

      signBtn.click();
      await flushMicrotasks();

      assert.equal(replay.isSigned(), true);
      assert.equal(els["consult-extract-badge"].textContent, "Đã gán ký");
      assert.equal(signBtn.hidden, false);
      assert.equal(signBtn.disabled, true);
    }
  });

  it("2. Full E2E replay across content-main.js + Floating Widget Shadow DOM (0 mount traffic, auth banner show/clear, inline P205 1-click sign)", async () => {
    const beforePhieuIn = loadJsonFixture("phieu-in-597314-023-135169-before.json");
    const trichBienBan = loadJsonFixture("trich-bien-ban-135169.json");
    const trinhKyResp = loadJsonFixture("trinh-ky-p205-response.json");
    const afterPhieuIn = loadJsonFixture("phieu-in-597314-023-135169-after.json");

    // 2A. Non-patient route mounts with 0 HIS traffic
    {
      const { doc, win } = createDomEnv(`${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh`);
      const { storage, storageOnChanged } = createTrackedStorage();
      let msgCount = 0;
      const cleanup = initContentApp({
        doc,
        win,
        runtime: {
          id: "ext-v55-phase03",
          onMessage: { addListener() {}, removeListener() {} },
          async sendMessage() {
            msgCount += 1;
            return { ok: true };
          },
        },
        storage,
        storageOnChanged,
        createWidgetFn: createFloatingWidget,
      });
      await flushMicrotasks();
      assert.equal(msgCount, 0, "List route must trigger 0 background RPCs on mount");
      assert.equal(doc.getElementById("his-surgery-helper-root"), null);
      cleanup();
    }

    // 2B. Consultation detail route: UNAUTHORIZED triggers auth banner, recovery clears it, inline P205 1-click signs
    {
      const replay = createFixtureReplayFetch({ beforePhieuIn, trichBienBan, trinhKyResp, afterPhieuIn });
      const localTracked = createTrackedStorage();
      const sessionTracked = createTrackedStorage();
      const handler = createMessageHandler({
        storage: sessionTracked.storage,
        runtimeId: "ext-v55-phase03",
        fetchImpl: replay.fetchImpl,
        nowMs: VALID_NOW_MS,
      });
      const runtime = createRuntimeBridge(handler);

      const { doc, win } = createDomEnv(
        `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/135169`
      );
      const cleanup = initContentApp({
        doc,
        win,
        runtime: {
          ...runtime,
          onMessage: { addListener() {}, removeListener() {} },
        },
        storage: localTracked.storage,
        storageOnChanged: localTracked.storageOnChanged,
        createWidgetFn: createFloatingWidget,
      });
      await flushMicrotasks();

      const host = doc.getElementById("his-surgery-helper-root");
      assert.ok(host);
      const sr = host.shadowRoot;
      const card = sr.querySelector(".card");
      const banner = sr.querySelector(".auth-error-banner");
      const addrSection = sr.querySelector(".patient-address-section");
      const tabList = sr.querySelector(".tab-list");
      assert.ok(card.children.indexOf(banner) < card.children.indexOf(addrSection));
      assert.ok(card.children.indexOf(addrSection) < card.children.indexOf(tabList));

      // No token yet -> clicking inline Gán ký triggers NO_TOKEN and surfaces auth banner
      const signBtn = sr.querySelector(".consult-extract-sign-btn");
      assert.equal(signBtn.hidden, false);
      assert.equal(signBtn.disabled, false);
      signBtn.click();
      await flushMicrotasks();
      assert.equal(banner.hidden, false);
      assert.equal(sr.querySelector(".auth-error-text").textContent, "Chưa có token — hãy F5 trang HIS");

      // Write valid token (simulates F5 token capture) -> inline Gán ký clears banner & signs P205
      await writeBearerToken(sessionTracked.storage, SYNTHETIC_CLINICIAN_JWT, HIS_API_ORIGIN);

      signBtn.click();
      await flushMicrotasks();

      assert.equal(banner.hidden, true, "Successful HIS RPC must clear auth error banner");
      assert.equal(replay.isSigned(), true);
      assert.equal(sr.querySelector(".consult-extract-badge").textContent, "Đã gán ký");
      assert.equal(signBtn.hidden, false);
      assert.equal(signBtn.disabled, true);
      cleanup();
    }
  });

  it("3. Static security, layout, manifest & fixture hygiene audit", () => {
    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    const popupCss = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.css"), "utf8");
    const widgetJs = readFileSync(resolve(EXTENSION_ROOT, "src/content/floating-widget.js"), "utf8");
    const manifest = JSON.parse(readFileSync(resolve(EXTENSION_ROOT, "manifest.json"), "utf8"));
    const checklistPath = resolve(REPO_ROOT, "docs/CHECKLIST-v55-top-address-auth-banner-and-inline-p205-sign.md");

    // Removed legacy status card & IDs
    assert.equal(popupHtml.includes("Phiên HIS"), false);
    assert.equal(popupHtml.includes("Mã đợt điều trị:"), false);
    assert.equal(popupHtml.includes('id="auth-status"'), false);
    assert.equal(popupHtml.includes('id="patient-id"'), false);

    // Explicit [hidden] override protection for flex auth banner
    assert.match(popupCss, /\.auth-error-banner\[hidden\]\s*\{[^}]*display:\s*none/);
    assert.match(widgetJs, /\.auth-error-banner\[hidden\]\s*\{[^}]*display:\s*none/);

    // Manifest permissions unchanged
    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, ["activeTab", "storage", "webRequest", "clipboardWrite"]);
    assert.deepEqual(manifest.host_permissions, [
      `${HIS_WEB_ORIGIN}/*`,
      `${HIS_API_ORIGIN}/*`,
      `${HIS_VDUG_ORIGIN}/*`,
    ]);

    // Zero innerHTML usage introduced across v5.5 UI, content-main, shared, and background files
    const v55UiAndServiceFiles = [
      "src/popup/popup.html",
      "src/popup/popup.js",
      "src/content/floating-widget.js",
      "src/content/content-main.js",
      "src/shared/ui-helpers.js",
      "src/background/consultation-service.js",
    ];
    for (const rel of v55UiAndServiceFiles) {
      const code = readFileSync(resolve(EXTENSION_ROOT, rel), "utf8");
      assert.equal(code.includes("innerHTML"), false, `Unexpected innerHTML in ${rel}`);
    }

    // Fixtures scrubbed of PII, JWTs, and trace hostnames
    const fixtureFiles = [
      "phieu-in-597314-023-135169-before.json",
      "trich-bien-ban-135169.json",
      "trinh-ky-p205-response.json",
      "phieu-in-597314-023-135169-after.json",
    ];
    for (const f of fixtureFiles) {
      const raw = readFileSync(resolve(FIXTURE_DIR, f), "utf8");
      assert.equal(/Lê Văn Bình|L\.V\.Bình|BM090|eyJhbGci|VD-HIS-APP/i.test(raw), false, `Scrub check failed for ${f}`);
    }

    // Manual QA checklist exists and covers both domains
    assert.equal(existsSync(checklistPath), true);
    const checklist = readFileSync(checklistPath, "utf8");
    assert.equal(checklist.includes("10.212.1.100:2320"), true);
    assert.equal(checklist.includes("his.vdug.org"), true);
  });
});
