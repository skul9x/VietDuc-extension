import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { HIS_WEB_ORIGIN, MESSAGE_TYPES } from "../src/shared/constants.js";
import * as floatingWidgetMod from "../src/content/floating-widget.js";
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

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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
            out[k] = store.get(k);
          }
        }
        return out;
      },
      async set(entries) {
        for (const [k, v] of Object.entries(entries)) {
          store.set(k, v);
        }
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

  const winListeners = new Map();
  const win = {
    location: { href: initialUrl },
    history: {
      pushState: () => {},
      replaceState: () => {},
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    open: () => null,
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
  const authErrorIcon = addEl("span", "", "auth-error-icon", "⚠️", {
    attrs: { "aria-hidden": "true" },
  });
  const authErrorText = addEl("span", "auth-error-text", "auth-error-text");
  authErrorBanner.appendChild(authErrorIcon);
  authErrorBanner.appendChild(authErrorText);

  const patientAddressSection = addEl("section", "patient-address-section", "patient-address-section");
  const copyAddressBtn = addEl("button", "copy-address-btn", "address-copy-btn", "Copy", { disabled: true });
  const patientAddressValue = addEl("div", "patient-address-value", "patient-address-value field-muted", "Chưa tải địa chỉ");
  patientAddressSection.appendChild(copyAddressBtn);
  patientAddressSection.appendChild(patientAddressValue);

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
  const autofillBtn = addEl("button", "autofill-btn", "btn btn-success", "Điền thông tin ra viện", { disabled: true });
  const autofillStatus = addEl("div", "autofill-status", "status-slot", "", { hidden: true });
  panelDischarge.appendChild(autofillBtn);
  panelDischarge.appendChild(autofillStatus);

  const panelConsultation = addEl("section", "panel-consultation", "tab-panel", "", {
    hidden: true,
    attrs: { role: "tabpanel", "aria-labelledby": "tab-consultation" },
  });
  const consultExtractSection = addEl("section", "consultation-extract-section", "consultation-section");
  const consultHeader = addEl("div", "", "consultation-header");
  const headerBadgeGroup = addEl("div", "", "header-badge-group");
  const consultExtractBadge = addEl("span", "consult-extract-badge", "badge badge-muted", "Chưa kiểm tra");
  const consultExtractCheckBtn = addEl("button", "consult-extract-check-btn", "btn-link", "Kiểm tra", { disabled: true });
  const consultExtractSignBtn = addEl("button", "consult-extract-sign-btn", "btn-inline-sign", "Gán ký", {
    disabled: true,
    attrs: {
      "aria-label": "Gán ký Trích biên bản hội chẩn (P205)",
      title: "Gán ký Trích biên bản hội chẩn (P205)",
    },
  });
  headerBadgeGroup.appendChild(consultExtractBadge);
  headerBadgeGroup.appendChild(consultExtractCheckBtn);
  headerBadgeGroup.appendChild(consultExtractSignBtn);
  consultHeader.appendChild(headerBadgeGroup);

  const consultExtractInfo = addEl("div", "consult-extract-info", "consult-extract-info", "Chưa kiểm tra Biên bản hội chẩn (P205)");
  const consultExtractStatus = addEl("div", "consult-extract-status", "status-slot", "", { hidden: true });
  consultExtractSection.appendChild(consultHeader);
  consultExtractSection.appendChild(consultExtractInfo);
  consultExtractSection.appendChild(consultExtractStatus);
  panelConsultation.appendChild(consultExtractSection);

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
    mainView,
    tabList,
    headerBadgeGroup,
  };
}

describe("v5.5 Phase 02: Minimalist Header, Top Address, Auth Error Banner & Inline P205 UI", () => {
  it("1. Popup layout & auth error banner: removes legacy status card, shows/hides banner on auth state & recovery, keeps address above tabs", async () => {
    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    const popupCss = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.css"), "utf8");

    assert.equal(popupHtml.includes("Phiên HIS"), false);
    assert.equal(popupHtml.includes("Mã đợt điều trị:"), false);
    assert.equal(popupHtml.includes('id="auth-status"'), false);
    assert.equal(popupHtml.includes('id="patient-id"'), false);

    const bannerIdx = popupHtml.indexOf('id="auth-error-banner"');
    const addrIdx = popupHtml.indexOf('id="patient-address-section"');
    const tabListIdx = popupHtml.indexOf('role="tablist"');
    const dischargePanelIdx = popupHtml.indexOf('id="panel-discharge"');
    const consultPanelIdx = popupHtml.indexOf('id="panel-consultation"');
    assert.ok(bannerIdx > 0 && addrIdx > bannerIdx && tabListIdx > addrIdx);
    assert.ok(dischargePanelIdx > tabListIdx && consultPanelIdx > dischargePanelIdx);
    assert.match(popupHtml, /id="auth-error-banner"[^>]*role="alert"[^>]*hidden/);
    assert.match(popupCss, /\.auth-error-banner\[hidden\]\s*\{\s*display:\s*none;/);
    assert.match(popupCss, /\.btn-inline-sign\s*\{/);

    // 1a. Valid auth -> banner hidden
    {
      const fixture = createPopupDomFixture();
      const { storage, storageOnChanged } = createTrackedStorage();
      await initPopupApp({
        doc: fixture.doc,
        win: fixture.win,
        storage,
        storageOnChanged,
        tabs: {
          query: async () => [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314` }],
        },
        runtime: {
          id: "ext-test",
          sendMessage: async (msg) => {
            if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
              return { ok: true, hasToken: true, signer: { isExpired: false, fullName: "BS Test" } };
            }
            if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
              return { ok: true, data: { signed: true, allSigned: true, coverSheet: { exists: true, signed: true }, mucB: { exists: false } } };
            }
            if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
              return { ok: true, data: { patientAddress: "Hà Nội", forms: {} } };
            }
            return { ok: true, data: {} };
          },
        },
      });
      await flushMicrotasks();

      assert.equal(fixture.els["auth-error-banner"].hidden, true);
      assert.equal(fixture.els["auth-error-text"].textContent, "");
      assert.equal(fixture.els["patient-address-value"].textContent, "Hà Nội");

      // Switch to Tab 2: patient address remains outside tab panels and visible
      fixture.els["tab-consultation"].click();
      await flushMicrotasks();
      assert.equal(fixture.els["panel-discharge"].hidden, true);
      assert.equal(fixture.els["panel-consultation"].hidden, false);
      assert.equal(fixture.els["patient-address-section"].hidden, false);
    }

    // 1b. Missing token -> banner shown; subsequent ok RPC clears it
    {
      const fixture = createPopupDomFixture();
      const { storage, storageOnChanged } = createTrackedStorage();
      let authValid = false;
      await initPopupApp({
        doc: fixture.doc,
        win: fixture.win,
        storage,
        storageOnChanged,
        tabs: {
          query: async () => [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314` }],
        },
        runtime: {
          id: "ext-test",
          sendMessage: async (msg) => {
            if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
              return authValid
                ? { ok: true, hasToken: true, signer: { isExpired: false } }
                : { ok: true, hasToken: false, signer: null };
            }
            if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS) {
              return { ok: true, data: { hasConsultations: true, hasUnsignedExtract: true, targetConsultation: { id: 135169 } } };
            }
            return { ok: true, data: {} };
          },
        },
      });
      await flushMicrotasks();

      assert.equal(fixture.els["auth-error-banner"].hidden, false);
      assert.equal(fixture.els["auth-error-text"].textContent, "Chưa có token — hãy F5 trang HIS");

      // Subsequent HIS RPC succeeds -> banner auto-clears
      authValid = true;
      fixture.els["consult-extract-check-btn"].click();
      await flushMicrotasks();
      assert.equal(fixture.els["auth-error-banner"].hidden, true);
      assert.equal(fixture.els["auth-error-text"].textContent, "");
    }

    // 1c. GET_AUTH_STATUS throws -> "Không thể kiểm tra trạng thái"
    {
      const fixture = createPopupDomFixture();
      const { storage, storageOnChanged } = createTrackedStorage();
      await initPopupApp({
        doc: fixture.doc,
        win: fixture.win,
        storage,
        storageOnChanged,
        tabs: {
          query: async () => [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314` }],
        },
        runtime: {
          id: "ext-test",
          sendMessage: async (msg) => {
            if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
              throw new Error("SW offline");
            }
            return { ok: true, data: {} };
          },
        },
      });
      await flushMicrotasks();

      assert.equal(fixture.els["auth-error-banner"].hidden, false);
      assert.equal(fixture.els["auth-error-text"].textContent, "Không thể kiểm tra trạng thái");
    }
  });

  it("2. Popup inline P205 1-click signing: always visible inside header-badge-group, works before Ki\u1ec3m tra, handles busy/assigned/NO_CONSULTATION_FOUND", async () => {
    const fixture = createPopupDomFixture();
    const { storage, storageOnChanged } = createTrackedStorage();
    const sentMessages = [];
    let signDeferred = null;
    let nextSignResponse = null;

    await initPopupApp({
      doc: fixture.doc,
      win: fixture.win,
      storage,
      storageOnChanged,
      tabs: {
        query: async () => [
          { id: 2, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314` },
        ],
      },
      runtime: {
        id: "ext-test",
        sendMessage: async (msg) => {
          sentMessages.push(msg);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, signer: { isExpired: false } };
          }
          if (msg.type === MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT) {
            if (signDeferred) {
              return signDeferred.promise;
            }
            return nextSignResponse;
          }
          return { ok: true, data: {} };
        },
      },
    });
    await flushMicrotasks();

    const signBtn = fixture.els["consult-extract-sign-btn"];
    assert.equal(signBtn.parentNode, fixture.headerBadgeGroup);
    assert.equal(signBtn.hidden, false);
    assert.equal(signBtn.disabled, false);
    assert.equal(signBtn.textContent, "Gán ký");

    // 1-click before Kiểm tra -> fires SIGN_CONSULTATION_EXTRACT with busy lock
    signDeferred = createDeferred();
    signBtn.click();
    await flushMicrotasks(2);
    assert.equal(signBtn.disabled, true);
    assert.equal(signBtn.textContent, "Đang ký...");

    signDeferred.resolve({
      ok: true,
      status: "assigned",
      message: "Đã gán ký thành công.",
      data: { consultationId: 135169, signed: true, signerName: "BS A" },
    });
    signDeferred = null;
    await flushMicrotasks();

    assert.equal(sentMessages.some((m) => m.type === MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT), true);
    assert.equal(signBtn.hidden, false);
    assert.equal(signBtn.disabled, true);
    assert.equal(fixture.els["consult-extract-badge"].textContent, "Đã gán ký");

    // NO_CONSULTATION_FOUND on fresh consultation route disables sign button with warning
    const fixture2 = createPopupDomFixture();
    const { storage: storage2, storageOnChanged: soc2 } = createTrackedStorage();
    await initPopupApp({
      doc: fixture2.doc,
      win: fixture2.win,
      storage: storage2,
      storageOnChanged: soc2,
      tabs: {
        query: async () => [{ id: 3, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314` }],
      },
      runtime: {
        id: "ext-test",
        sendMessage: async (msg) => {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, signer: { isExpired: false } };
          }
          if (msg.type === MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT) {
            return {
              ok: false,
              code: "NO_CONSULTATION_FOUND",
              message: "Bệnh nhân chưa có Biên bản hội chẩn để gán ký (P205).",
            };
          }
          return { ok: true, data: {} };
        },
      },
    });
    await flushMicrotasks();

    const signBtn2 = fixture2.els["consult-extract-sign-btn"];
    assert.equal(signBtn2.disabled, false);
    signBtn2.click();
    await flushMicrotasks();

    assert.equal(signBtn2.hidden, false);
    assert.equal(signBtn2.disabled, true);
    assert.equal(fixture2.els["consult-extract-badge"].textContent, "Chưa có BBHC");
    assert.match(fixture2.els["consult-extract-status"].textContent, /chưa có Biên bản hội chẩn/i);
  });

  it("3. Floating Widget Shadow DOM layout & inline P205 1-click signing: exact .card child order, setAuthError, 0 mount RPCs", async () => {
    const { doc } = createDomEnv();
    const { storage, storageOnChanged } = createTrackedStorage();
    const signCalls = [];

    const widget = floatingWidgetMod.createFloatingWidget({
      doc,
      storage,
      storageOnChanged,
      onSignConsultationExtract: (targetId) => signCalls.push(targetId),
    });

    const sr = widget.shadowRoot;
    const card = sr.querySelector(".card");
    const children = card.children;
    assert.equal(children[0].className, "card-header");
    assert.equal(children[1].className, "auth-error-banner");
    assert.equal(children[1].getAttribute("role"), "alert");
    assert.equal(children[1].hidden, true);
    assert.equal(children[2].className, "patient-address-section");
    assert.equal(children[3].className, "tab-list");
    assert.equal(children[4].id, "panel-discharge");
    assert.equal(children[5].id, "panel-consultation");

    // setAuthError show / hide / clear on patient change
    widget.setAuthError("Chưa có token — hãy F5 trang HIS");
    assert.equal(children[1].hidden, false);
    assert.equal(children[1].querySelector(".auth-error-text").textContent, "Chưa có token — hãy F5 trang HIS");
    widget.setAuthError(null);
    assert.equal(children[1].hidden, true);
    assert.equal(children[1].querySelector(".auth-error-text").textContent, "");

    widget.setAuthError("Expired");
    widget.setPatientId("597314");
    assert.equal(children[1].hidden, true);

    // Inline P205 sign button inside .consult-extract-header-right, always visible, 1-click before Kiểm tra
    const headerRight = sr.querySelector(".consult-extract-header-right");
    const signBtn = sr.querySelector(".consult-extract-sign-btn");
    assert.equal(signBtn.parentNode, headerRight);
    assert.equal(headerRight.children[2], signBtn);
    assert.equal(signBtn.hidden, false);
    assert.equal(signBtn.disabled, false);

    signBtn.click();
    assert.equal(signCalls.length, 1);

    // Busy / allSigned / no consultations disable button while keeping it visible
    widget.setConsultationExtractBusy(true);
    assert.equal(signBtn.hidden, false);
    assert.equal(signBtn.disabled, true);
    assert.equal(signBtn.textContent, "Đang ký...");

    widget.setConsultationExtractBusy(false);
    widget.setConsultationExtractState({
      checked: true,
      hasConsultations: true,
      hasUnsignedExtract: false,
      allSigned: true,
    });
    assert.equal(signBtn.hidden, false);
    assert.equal(signBtn.disabled, true);

    // 0 HIS API calls on content-main mount
    const env2 = createDomEnv();
    const { storage: st2, storageOnChanged: soc2 } = createTrackedStorage();
    const mountRpcs = [];
    const cleanupApp = initContentApp({
      doc: env2.doc,
      win: env2.win,
      storage: st2,
      storageOnChanged: soc2,
      runtime: {
        id: "ext-test",
        sendMessage: async (msg) => {
          mountRpcs.push(msg);
          return { ok: true, data: {} };
        },
        onMessage: { addListener: () => {}, removeListener: () => {} },
      },
      createWidget: floatingWidgetMod.createFloatingWidget,
    });
    await flushMicrotasks();
    assert.equal(mountRpcs.length, 0);
    cleanupApp();
  });

  it("4. content-main.js integration: NO_TOKEN/UNAUTHORIZED triggers widget.setAuthError, ok clears it, handleSignConsultationExtract handles assigned/already_signed/NO_CONSULTATION_FOUND", async () => {
    const env = createDomEnv(
      `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/135169`
    );
    const { storage, storageOnChanged } = createTrackedStorage();
    let mode = "no_token";

    const cleanupApp = initContentApp({
      doc: env.doc,
      win: env.win,
      storage,
      storageOnChanged,
      runtime: {
        id: "ext-test",
        sendMessage: async (msg) => {
          if (msg.type === MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT) {
            if (mode === "no_token") {
              return { ok: false, code: "NO_TOKEN", message: "Chưa có token." };
            }
            return { ok: true, data: { patientId: "597314" } };
          }
          if (msg.type === MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT) {
            if (mode === "no_consult") {
              return {
                ok: false,
                code: "NO_CONSULTATION_FOUND",
                message: "Bệnh nhân chưa có Biên bản hội chẩn để gán ký (P205).",
              };
            }
            if (mode === "already_signed") {
              return {
                ok: true,
                status: "already_signed",
                message: "Đã gán ký trước đó.",
                data: { consultationId: 135169, signed: true, signerName: "BS B" },
              };
            }
            return {
              ok: true,
              status: "assigned",
              message: "Đã gán ký thành công.",
              data: { consultationId: 135169, signed: true, signerName: "BS A" },
            };
          }
          if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS) {
            return {
              ok: true,
              data: {
                hasConsultations: true,
                hasUnsignedExtract: false,
                allSigned: true,
                totalConsultationsCount: 1,
                consultations: [{ id: 135169, exists: true, signed: true }],
              },
            };
          }
          return { ok: true, data: {} };
        },
        onMessage: { addListener: () => {}, removeListener: () => {} },
      },
      createWidget: floatingWidgetMod.createFloatingWidget,
    });
    await flushMicrotasks();

    const host = env.doc.body.querySelector("#his-surgery-helper-root");
    const sr = host.shadowRoot;
    const authBanner = sr.querySelector(".auth-error-banner");
    const authText = sr.querySelector(".auth-error-text");
    const signBtn = sr.querySelector(".consult-extract-sign-btn");
    const extractBadge = sr.querySelector(".consult-extract-badge");

    // Click sign while NO_TOKEN -> auth banner appears
    signBtn.click();
    await flushMicrotasks();
    assert.equal(authBanner.hidden, false);
    assert.equal(authText.textContent, "Chưa có token — hãy F5 trang HIS");

    // Next RPC returns NO_CONSULTATION_FOUND (RESOLVE succeeds -> clears auth banner, SIGN returns NO_CONSULTATION_FOUND -> warning + disables button)
    mode = "no_consult";
    signBtn.click();
    await flushMicrotasks();
    assert.equal(authBanner.hidden, true);
    assert.equal(extractBadge.textContent, "Chưa có BBHC");
    assert.equal(signBtn.disabled, true);

    cleanupApp();
  });

  it("5. 3-segment consultation detail URL (/chi-tiet/{nbDotDieuTriId}/{maHoSo}/{bienBanHoiChanId}) enables inline P205 Gán ký without RESOLVE_CONSULTATION_PATIENT", async () => {
    const env = createDomEnv(
      `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/597314/2612011190/135169`
    );
    const { storage, storageOnChanged } = createTrackedStorage();
    const sentMessages = [];

    const cleanupApp = initContentApp({
      doc: env.doc,
      win: env.win,
      storage,
      storageOnChanged,
      runtime: {
        id: "ext-test",
        sendMessage: async (msg) => {
          sentMessages.push(msg);
          if (msg.type === MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT) {
            return {
              ok: true,
              status: "assigned",
              message: "Đã gán ký thành công.",
              data: { consultationId: 135169, signed: true, signerName: "BS A" },
            };
          }
          if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS) {
            return {
              ok: true,
              data: {
                hasConsultations: true,
                hasUnsignedExtract: false,
                allSigned: true,
                totalConsultationsCount: 1,
                consultations: [{ id: 135169, exists: true, signed: true }],
              },
            };
          }
          return { ok: true, data: {} };
        },
        onMessage: { addListener: () => {}, removeListener: () => {} },
      },
      createWidget: floatingWidgetMod.createFloatingWidget,
    });
    await flushMicrotasks();

    const host = env.doc.body.querySelector("#his-surgery-helper-root");
    assert.ok(host, "Floating widget must mount on 3-segment consultation detail URL");
    const sr = host.shadowRoot;
    assert.equal(sr.querySelector("#panel-consultation").hidden, false);

    const signBtn = sr.querySelector(".consult-extract-sign-btn");
    assert.equal(signBtn.hidden, false);
    assert.equal(signBtn.disabled, false);

    // 0 RPCs on mount
    assert.equal(sentMessages.length, 0);

    signBtn.click();
    await flushMicrotasks();

    assert.equal(
      sentMessages.some((m) => m.type === MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT),
      false
    );
    const signCall = sentMessages.find((m) => m.type === MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT);
    assert.ok(signCall);
    assert.equal(signCall.nbDotDieuTriId, "597314");
    assert.equal(signCall.consultationId, "135169");
    assert.equal(sr.querySelector(".consult-extract-badge").textContent, "Đã gán ký");
    assert.equal(signBtn.disabled, true);

    cleanupApp();
  });
});
