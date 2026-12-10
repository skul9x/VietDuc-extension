import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  MUC_A_DRAFT_DEBOUNCE_MS,
  MUC_A_PHASES,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");

const flushMicrotasks = async (cycles = 14) => {
  for (let i = 0; i < cycles; i += 1) {
    await Promise.resolve();
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
};

function createTrackedStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  const listeners = new Set();
  const getCalls = [];
  const setCalls = [];

  return {
    store,
    listeners,
    getCalls,
    setCalls,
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
        getCalls.push(keys);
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
        setCalls.push(entries);
        const changes = {};
        for (const [k, v] of Object.entries(entries)) {
          changes[k] = { oldValue: store.get(k), newValue: v };
          store.set(k, v);
        }
        for (const fn of listeners) {
          fn(changes, "local");
        }
      },
    },
  };
}

function createPopupDomEnv() {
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
      get id() {
        return id;
      },
      set id(v) {
        id = String(v ?? "");
      },
      get className() {
        return className;
      },
      set className(v) {
        className = String(v ?? "");
      },
      get value() {
        if (this.tagName === "SELECT" && !value && children.length > 0) {
          return children[0].value ?? "";
        }
        return value;
      },
      set value(v) {
        value = String(v ?? "");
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
      get textContent() {
        if (children.length === 0) return text;
        return text + children.map((c) => c.textContent).join("");
      },
      set textContent(v) {
        children.length = 0;
        text = v == null ? "" : String(v);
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
      appendChild(child) {
        if (!child) return child;
        if (child.nodeType === 11) {
          for (const grand of child.children) {
            el.appendChild(grand);
          }
          return child;
        }
        child._setParent?.(el);
        children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = children.indexOf(child);
        if (idx >= 0) {
          children.splice(idx, 1);
          child._setParent?.(null);
        }
        return child;
      },
      _setParent(p) {
        parentNode = p;
      },
      setAttribute(name, val) {
        attributes.set(name, String(val));
        if (name === "id") id = String(val);
        if (name === "class") className = String(val);
      },
      getAttribute(name) {
        if (name === "id") return id || null;
        if (name === "class") return className || null;
        return attributes.has(name) ? attributes.get(name) : null;
      },
      removeAttribute(name) {
        attributes.delete(name);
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
          type: event?.type ?? "",
          target: el,
          currentTarget: el,
          preventDefault() {},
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
      focus() {},
      querySelector(sel) {
        for (const child of children) {
          if (matchesSelector(child, sel)) return child;
          const nested = child.querySelector?.(sel);
          if (nested) return nested;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        for (const child of children) {
          if (matchesSelector(child, sel)) out.push(child);
          if (child.querySelectorAll) {
            out.push(...child.querySelectorAll(sel));
          }
        }
        return out;
      },
    };
    return el;
  }

  const byId = new Map();
  const root = createEl("main");

  function addEl(id, tagName = "div", extra = {}) {
    const el = createEl(tagName);
    el.id = id;
    for (const [k, v] of Object.entries(extra)) {
      if (k === "attrs") {
        for (const [ak, av] of Object.entries(v)) {
          el.setAttribute(ak, av);
        }
      } else {
        el[k] = v;
      }
    }
    byId.set(id, el);
    root.appendChild(el);
    return el;
  }

  addEl("origin-chip", "span", { hidden: true });
  addEl("auth-error-banner", "div", { hidden: true });
  addEl("auth-error-text", "span");
  addEl("main-view", "section");
  addEl("settings-toggle-btn", "button", { attrs: { "aria-pressed": "false" } });
  addEl("settings-section", "section", { hidden: true });
  addEl("settings-back-btn", "button");

  const tablist = createEl("div");
  tablist.setAttribute("role", "tablist");
  root.appendChild(tablist);
  const tabDischarge = addEl("tab-discharge", "button", {
    attrs: { role: "tab", "aria-selected": "true" },
  });
  const tabConsultation = addEl("tab-consultation", "button", {
    attrs: { role: "tab", "aria-selected": "false" },
  });
  tablist.appendChild(tabDischarge);
  tablist.appendChild(tabConsultation);

  addEl("panel-discharge", "section", { attrs: { role: "tabpanel" } });
  addEl("panel-consultation", "section", { hidden: true, attrs: { role: "tabpanel" } });

  addEl("case-lung-btn", "button");
  addEl("case-co-btn", "button");
  addEl("mode-ravien-btn", "button");
  addEl("mode-chuyentuyen-btn", "button");
  addEl("autofill-btn", "button", { disabled: true });
  addEl("autofill-status", "div", { hidden: true });
  addEl("patient-address-value", "div");
  addEl("copy-address-btn", "button", { disabled: true });

  addEl("cover-sheet-badge", "span");
  addEl("cover-sheet-p478-badge", "span");
  addEl("cover-sheet-mucb-badge", "span");
  addEl("cover-sheet-signer", "div");
  addEl("cover-sheet-sign-btn", "button", { disabled: true });
  addEl("cover-sheet-status", "div", { hidden: true });

  addEl("referral-section", "section");
  addEl("referral-title", "span");
  addEl("referral-badge", "span");
  addEl("referral-p036-badge", "span");
  addEl("referral-p060-badge", "span");
  addEl("referral-p1324-badge", "span");
  addEl("referral-p025-badge", "span");
  addEl("referral-p054-badge", "span");
  addEl("referral-info", "div");
  addEl("discharge-sign-btn", "button", { disabled: true });
  addEl("referral-sign-btn", "button", { disabled: true, hidden: true });
  addEl("director-sign-group", "div");
  addEl("director-sign-info", "div");
  addEl("director-sign-btn", "button", { disabled: true });
  addEl("director-sign-status", "div", { hidden: true });
  addEl("referral-status", "div", { hidden: true });
  addEl("form-legend", "details");
  addEl("form-legend-list", "div");

  // Mục A compact UI elements
  addEl("muc-a-badge", "span");
  addEl("muc-a-check-btn", "button", { disabled: true });
  addEl("muc-a-info", "div");
  addEl("muc-a-form-body", "div", { hidden: true });
  addEl("muc-a-draft-status", "span", { hidden: true });
  addEl("muc-a-clear-btn", "button", { hidden: true });
  addEl("muc-a-ngoai-khoa-input", "textarea");
  addEl("muc-a-reason-group", "div", { hidden: true });
  addEl("muc-a-reason-mode", "span");
  addEl("muc-a-reason-reset-btn", "button", { hidden: true });
  addEl("muc-a-reason-counter", "span", { hidden: true });
  addEl("muc-a-reason-input", "input");
  addEl("muc-a-run-btn", "button", { hidden: true, disabled: true });
  addEl("muc-a-open-btn", "button", { disabled: true });
  addEl("muc-a-action-status", "div", { hidden: true });

  addEl("preop-stage-badge", "span");
  addEl("preop-care-date-select", "select");
  addEl("preop-case-lung-btn", "button");
  addEl("preop-case-co-btn", "button");
  addEl("preop-care-btn", "button", { disabled: true });
  addEl("preop-enema-btn", "button", { disabled: true });
  addEl("preop-medicine-btn", "button", { disabled: true });
  addEl("preop-cement-btn", "button", { disabled: true });
  addEl("preop-meal-date-select", "select");
  addEl("preop-meal-btn", "button", { disabled: true });
  addEl("preop-status", "div", { hidden: true });

  addEl("consult-autofill-btn", "button", { disabled: true });
  addEl("consult-autofill-status", "div", { hidden: true });
  addEl("consult-extract-badge", "span");
  addEl("consult-extract-check-btn", "button", { disabled: true });
  addEl("consult-extract-info", "div");
  addEl("consult-extract-sign-btn", "button", { disabled: true });
  addEl("consult-extract-status", "div", { hidden: true });

  addEl("setting-case-lung", "button");
  addEl("setting-case-co", "button");
  addEl("setting-mode-ravien", "button");
  addEl("setting-mode-chuyentuyen", "button");
  addEl("reload-staff-btn", "button");
  addEl("staff-status", "div", { hidden: true });
  addEl("copy-dept-head-btn", "button");
  addEl("clear-secretary-btn", "button");
  addEl("settings-save-btn", "button");
  addEl("settings-reset-btn", "button");
  addEl("settings-save-status", "div", { hidden: true });

  for (const prefix of ["dept-head", "director", "chair", "surgeon", "secretary"]) {
    addEl(`setting-${prefix}-current`, "div");
    addEl(`${prefix}-search-input`, "input");
    addEl(`${prefix}-select`, "select");
    addEl(`${prefix}-code-input`, "input");
    addEl(`${prefix}-name-input`, "input");
  }

  const docListeners = new Map();
  let visibilityState = "visible";
  const doc = {
    get visibilityState() {
      return visibilityState;
    },
    setVisibilityState(next) {
      visibilityState = next;
    },
    getElementById(id) {
      return byId.get(id) ?? null;
    },
    querySelector(sel) {
      return root.querySelector(sel);
    },
    querySelectorAll(sel) {
      return root.querySelectorAll(sel);
    },
    createElement(tag) {
      return createEl(tag);
    },
    createDocumentFragment() {
      return {
        nodeType: 11,
        children: [],
        appendChild(child) {
          this.children.push(child);
          return child;
        },
      };
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    getListenerCount(type) {
      return docListeners.get(type)?.size ?? 0;
    },
    dispatchDocEvent(type) {
      for (const fn of docListeners.get(type) ?? []) {
        fn({ type, target: doc });
      }
    },
  };

  const winListeners = new Map();
  const win = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    getListenerCount(type) {
      return winListeners.get(type)?.size ?? 0;
    },
    dispatchWindowEvent(type) {
      for (const fn of winListeners.get(type) ?? []) {
        fn({ type });
      }
    },
  };

  return { doc, win, byId };
}

function createPopupRuntime({ activeUrl, onMessageSend }) {
  const runtimeListeners = new Set();
  const sentMessages = [];
  const tabsCreated = [];

  const runtime = {
    id: "test-extension-id",
    lastError: null,
    onMessage: {
      addListener(fn) {
        runtimeListeners.add(fn);
      },
      removeListener(fn) {
        runtimeListeners.delete(fn);
      },
      hasListener(fn) {
        return runtimeListeners.has(fn);
      },
      getListenerCount() {
        return runtimeListeners.size;
      },
      dispatch(message) {
        const results = [];
        for (const fn of [...runtimeListeners]) {
          results.push(fn(message, {}, () => {}));
        }
        return results;
      },
    },
    async sendMessage(msg) {
      sentMessages.push(msg);
      if (typeof onMessageSend === "function") {
        return onMessageSend(msg);
      }
      return { ok: true };
    },
  };

  const tabs = {
    async query() {
      return activeUrl ? [{ id: 101, url: activeUrl }] : [];
    },
    async create(opts) {
      tabsCreated.push(opts);
      return { id: 202, ...opts };
    },
  };

  return { runtime, tabs, sentMessages, tabsCreated };
}

describe("v5.13 Phase 03: Compact Popup Mục A UI, Smart Reason & Debounced LRU Drafts", () => {
  it("1. verifies HTML & CSS contract audit and pure ui-helpers bundle-splitting in popup.js", () => {
    const html = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    const css = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.css"), "utf8");
    const popupJs = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.js"), "utf8");

    assert.equal(html.includes("muc-a-subbadge"), false);
    assert.equal(css.includes(".muc-a-subbadges"), false);

    for (const id of [
      "muc-a-form-body",
      "muc-a-ngoai-khoa-input",
      "muc-a-draft-status",
      "muc-a-clear-btn",
      "muc-a-reason-group",
      "muc-a-reason-mode",
      "muc-a-reason-reset-btn",
      "muc-a-reason-counter",
      "muc-a-reason-input",
      "muc-a-actions",
      "muc-a-run-btn",
      "muc-a-open-btn",
      "muc-a-action-status",
    ]) {
      assert.equal(html.includes(`id="${id}"`), true, `Missing #${id} in popup.html`);
    }
    assert.equal(html.includes("btn btn-cover muc-a-run-btn"), true);
    assert.equal(html.includes("Sẽ tự điền sinh hiệu"), true);

    const mucASectionMatch = html.match(/<section id="muc-a-section"[\s\S]*?<\/section>/);
    assert.ok(mucASectionMatch, "#muc-a-section must exist");
    assert.equal(mucASectionMatch[0].includes("<details"), false);
    assert.equal(/preset|quick-phrase/i.test(mucASectionMatch[0]), false);

    assert.equal(css.includes("field-sizing: content"), true);
    assert.equal(css.includes("min-block-size: 3lh"), true);
    assert.equal(css.includes("max-block-size: 8lh"), true);
    assert.equal(css.includes(".muc-a-textarea:focus-visible"), true);
    assert.equal(css.includes(".muc-a-form-body[hidden]"), true);
    assert.equal(css.includes(".muc-a-reason-group[hidden]"), true);
    assert.equal(css.includes(".muc-a-micro-status[hidden]"), true);
    assert.equal(css.includes(".muc-a-inline-btn[hidden]"), true);
    assert.equal(css.includes(".muc-a-reason-counter[hidden]"), true);
    assert.equal(css.includes(".muc-a-run-btn"), true);
    assert.equal(css.includes("var(--his-cover)"), true);
    assert.equal(css.includes(".muc-a-open-btn.is-compact"), true);

    assert.equal(popupJs.includes("muc-a-domain.js"), false);
    assert.equal(popupJs.includes("extractReasonFromNgoaiKhoa"), true);
    assert.equal(popupJs.includes("upsertMucADraftMap"), true);
    assert.equal(popupJs.includes("classList"), false);
    assert.equal(/\binnerHTML\b|\beval\s*\(|new Function\b/.test(popupJs), false);
  });

  it("2. verifies progressive disclosure & signed collapse across unsigned and signed states", async () => {
    // Unsigned inpatient route on Tab 2
    const env1 = createPopupDomEnv();
    const store1 = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: DEFAULT_DISCHARGE_SETTINGS,
    });
    const rt1 = createPopupRuntime({
      activeUrl: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=603797`,
      onMessageSend: async (msg) => {
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return { ok: true, hasToken: true };
        }
        if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
          return {
            ok: true,
            data: {
              exists: true,
              signed: false,
              mucA: { exists: true, signed: false, signerName: null },
            },
          };
        }
        return { ok: true, data: {} };
      },
    });

    await initPopupApp({
      doc: env1.doc,
      win: env1.win,
      runtime: rt1.runtime,
      tabs: rt1.tabs,
      storage: store1.storage,
      storageOnChanged: store1.storageOnChanged,
    });
    await flushMicrotasks();

    assert.equal(env1.byId.get("muc-a-badge").textContent, "Chưa ký");
    assert.equal(env1.byId.get("muc-a-form-body").hidden, false);
    assert.equal(env1.byId.get("muc-a-run-btn").hidden, false);
    assert.equal(env1.byId.get("muc-a-open-btn").textContent, "Mở ↗");
    assert.equal(env1.byId.get("muc-a-open-btn").className.includes("is-compact"), true);
    assert.equal(env1.byId.get("muc-a-reason-group").hidden, true);
    env1.win.dispatchWindowEvent("pagehide");

    // Signed state collapses form & expands open button
    const env2 = createPopupDomEnv();
    const store2 = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: DEFAULT_DISCHARGE_SETTINGS,
    });
    const rt2 = createPopupRuntime({
      activeUrl: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=603797`,
      onMessageSend: async (msg) => {
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return { ok: true, hasToken: true };
        }
        if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
          return {
            ok: true,
            data: {
              exists: true,
              signed: false,
              mucA: { exists: true, signed: true, signerName: "BS Đỗ Mạnh Hùng" },
            },
          };
        }
        return { ok: true, data: {} };
      },
    });

    await initPopupApp({
      doc: env2.doc,
      win: env2.win,
      runtime: rt2.runtime,
      tabs: rt2.tabs,
      storage: store2.storage,
      storageOnChanged: store2.storageOnChanged,
    });
    await flushMicrotasks();

    assert.equal(env2.byId.get("muc-a-badge").textContent, "Đã ký");
    assert.equal(env2.byId.get("muc-a-form-body").hidden, true);
    assert.equal(env2.byId.get("muc-a-run-btn").hidden, true);
    assert.equal(env2.byId.get("muc-a-open-btn").textContent, "Mở Mục A [HC]");
    assert.equal(env2.byId.get("muc-a-open-btn").className.includes("is-compact"), false);
    env2.win.dispatchWindowEvent("pagehide");
  });

  it("3. verifies smart derived reason lifecycle: Auto-Sync -> Override -> Revert -> Counter -> Blank Reset", async () => {
    const env = createPopupDomEnv();
    const store = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: DEFAULT_DISCHARGE_SETTINGS,
    });
    const rt = createPopupRuntime({
      activeUrl: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=603797`,
      onMessageSend: async (msg) => {
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return { ok: true, hasToken: true };
        }
        if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
          return {
            ok: true,
            data: { mucA: { exists: true, signed: false } },
          };
        }
        return { ok: true, data: {} };
      },
    });

    await initPopupApp({
      doc: env.doc,
      win: env.win,
      runtime: rt.runtime,
      tabs: rt.tabs,
      storage: store.storage,
      storageOnChanged: store.storageOnChanged,
    });
    await flushMicrotasks();

    const ngoaiKhoaEl = env.byId.get("muc-a-ngoai-khoa-input");
    const reasonGroupEl = env.byId.get("muc-a-reason-group");
    const reasonModeEl = env.byId.get("muc-a-reason-mode");
    const reasonResetBtn = env.byId.get("muc-a-reason-reset-btn");
    const reasonCounterEl = env.byId.get("muc-a-reason-counter");
    const reasonInput = env.byId.get("muc-a-reason-input");
    const runBtn = env.byId.get("muc-a-run-btn");

    // Auto-sync
    ngoaiKhoaEl.value = "Đau vùng cổ gáy, đau tăng khi vận động";
    ngoaiKhoaEl.dispatchEvent({ type: "input" });
    assert.equal(reasonGroupEl.hidden, false);
    assert.equal(reasonInput.value, "Đau vùng cổ gáy");
    assert.equal(reasonModeEl.textContent, "(Tự tách)");
    assert.equal(reasonResetBtn.hidden, true);
    assert.equal(reasonInput.className.includes("is-overridden"), false);
    assert.equal(runBtn.disabled, false);

    // Manual override
    reasonInput.value = "Đau cổ gáy lan tay";
    reasonInput.dispatchEvent({ type: "input" });
    assert.equal(reasonModeEl.textContent, "(Đã sửa)");
    assert.equal(reasonResetBtn.hidden, false);
    assert.equal(reasonInput.className.includes("is-overridden"), true);

    // Further textarea typing does not overwrite manual override
    ngoaiKhoaEl.value = "Tê bì tay phải, đau nhiều";
    ngoaiKhoaEl.dispatchEvent({ type: "input" });
    assert.equal(reasonInput.value, "Đau cổ gáy lan tay");

    // Revert via reset button
    reasonResetBtn.click();
    assert.equal(reasonInput.value, "Tê bì tay phải");
    assert.equal(reasonModeEl.textContent, "(Tự tách)");
    assert.equal(reasonResetBtn.hidden, true);
    assert.equal(reasonInput.className.includes("is-overridden"), false);

    // Override again then revert via Escape key
    reasonInput.value = "A".repeat(81);
    reasonInput.dispatchEvent({ type: "input" });
    assert.equal(reasonCounterEl.hidden, false);
    assert.equal(reasonCounterEl.textContent, "81/100");
    assert.equal(reasonCounterEl.className.includes("is-over-limit"), false);
    assert.equal(runBtn.disabled, false);

    // >100 chars disables submit and marks over-limit
    reasonInput.value = "A".repeat(101);
    reasonInput.dispatchEvent({ type: "input" });
    assert.equal(reasonCounterEl.textContent, "101/100");
    assert.equal(reasonCounterEl.className.includes("is-over-limit"), true);
    assert.equal(reasonInput.className.includes("is-over-limit"), true);
    assert.equal(runBtn.disabled, true);

    // Escape reverts override
    reasonInput.dispatchEvent({ type: "keydown", key: "Escape" });
    assert.equal(reasonInput.value, "Tê bì tay phải");
    assert.equal(runBtn.disabled, false);

    // Override then clear textarea to blank resets override and hides reason group
    reasonInput.value = "Tự nhập";
    reasonInput.dispatchEvent({ type: "input" });
    ngoaiKhoaEl.value = "   ";
    ngoaiKhoaEl.dispatchEvent({ type: "input" });
    assert.equal(reasonGroupEl.hidden, true);
    assert.equal(reasonInput.value, "");
    assert.equal(reasonInput.className.includes("is-overridden"), false);
    assert.equal(runBtn.disabled, true);

    env.win.dispatchWindowEvent("pagehide");
  });

  it("4. verifies debounced draft persistence, unload flush, async patient hydration, and patient isolation", async (t) => {
    // 4a. Non-patient startup preserves 1 storage.local.get call
    const nonPatientEnv = createPopupDomEnv();
    const nonPatientStore = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: DEFAULT_DISCHARGE_SETTINGS,
    });
    const nonPatientRt = createPopupRuntime({
      activeUrl: "https://example.com/",
      onMessageSend: async () => ({ ok: true, data: { hasToken: false } }),
    });
    await initPopupApp({
      doc: nonPatientEnv.doc,
      win: nonPatientEnv.win,
      runtime: nonPatientRt.runtime,
      tabs: nonPatientRt.tabs,
      storage: nonPatientStore.storage,
      storageOnChanged: nonPatientStore.storageOnChanged,
    });
    await flushMicrotasks();
    assert.equal(nonPatientStore.getCalls.length, 1);
    assert.equal(nonPatientEnv.win.getListenerCount("pagehide"), 1);
    nonPatientEnv.win.dispatchWindowEvent("pagehide");

    // 4b. Debounced save (400ms) + patient isolation + Xóa clear
    t.mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const env = createPopupDomEnv();
      const store = createTrackedStorage({
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: DEFAULT_DISCHARGE_SETTINGS,
        [STORAGE_KEYS.MUC_A_DRAFTS]: {
          999999: { ngoaiKhoa: "Other patient", lyDoOverride: null, updatedAt: 1000 },
        },
      });
      const rt = createPopupRuntime({
        activeUrl: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/888`,
        onMessageSend: async (msg) => {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true };
          }
          if (msg.type === MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT) {
            return { ok: true, data: { patientId: "603797" } };
          }
          if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
            return { ok: true, data: { mucA: { exists: true, signed: false } } };
          }
          return { ok: true, data: {} };
        },
      });

      await initPopupApp({
        doc: env.doc,
        win: env.win,
        runtime: rt.runtime,
        tabs: rt.tabs,
        storage: store.storage,
        storageOnChanged: store.storageOnChanged,
      });
      // Drain microtasks with mocked timers
      for (let i = 0; i < 16; i += 1) {
        await Promise.resolve();
      }

      const ngoaiKhoaEl = env.byId.get("muc-a-ngoai-khoa-input");
      const reasonInput = env.byId.get("muc-a-reason-input");
      const clearBtn = env.byId.get("muc-a-clear-btn");

      const setsBeforeTyping = store.setCalls.length;
      ngoaiKhoaEl.value = "First keystroke";
      ngoaiKhoaEl.dispatchEvent({ type: "input" });
      ngoaiKhoaEl.value = "Đau thắt lưng, lan xuống chân";
      ngoaiKhoaEl.dispatchEvent({ type: "input" });
      // No synchronous storage.set on keystrokes
      assert.equal(store.setCalls.length, setsBeforeTyping);

      // Tick 400ms debounce -> coalesced into 1 write
      t.mock.timers.tick(MUC_A_DRAFT_DEBOUNCE_MS);
      for (let i = 0; i < 12; i += 1) {
        await Promise.resolve();
      }
      assert.equal(store.setCalls.length, setsBeforeTyping + 1);
      const savedMap = store.store.get(STORAGE_KEYS.MUC_A_DRAFTS);
      assert.equal(savedMap["603797"].ngoaiKhoa, "Đau thắt lưng, lan xuống chân");
      assert.equal(savedMap["999999"].ngoaiKhoa, "Other patient");

      // Visibilitychange hidden flushes immediately without waiting 400ms
      reasonInput.value = "Đau thắt lưng";
      reasonInput.dispatchEvent({ type: "input" });
      env.doc.setVisibilityState("hidden");
      env.doc.dispatchDocEvent("visibilitychange");
      for (let i = 0; i < 12; i += 1) {
        await Promise.resolve();
      }
      assert.equal(store.store.get(STORAGE_KEYS.MUC_A_DRAFTS)["603797"].lyDoOverride, "Đau thắt lưng");

      // Clear button removes only current patient's draft
      clearBtn.click();
      for (let i = 0; i < 12; i += 1) {
        await Promise.resolve();
      }
      const afterClearMap = store.store.get(STORAGE_KEYS.MUC_A_DRAFTS);
      assert.equal(afterClearMap["603797"], undefined);
      assert.equal(afterClearMap["999999"].ngoaiKhoa, "Other patient");

      // Dirty draft flushes on pagehide (cleanupPopupResources) with single pagehide listener
      assert.equal(env.win.getListenerCount("pagehide"), 1);
      ngoaiKhoaEl.value = "Flush on pagehide";
      ngoaiKhoaEl.dispatchEvent({ type: "input" });
      env.win.dispatchWindowEvent("pagehide");
      for (let i = 0; i < 12; i += 1) {
        await Promise.resolve();
      }
      assert.equal(store.store.get(STORAGE_KEYS.MUC_A_DRAFTS)["603797"].ngoaiKhoa, "Flush on pagehide");
    } finally {
      t.mock.timers.reset();
    }
  });

  it("5. verifies submit action (Click & Ctrl+Enter), live progress, vitals summary, partial & 401 handling", async () => {
    // 5a. Live progress + success collapse + draft removal + vitals summary
    const env = createPopupDomEnv();
    const store = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: DEFAULT_DISCHARGE_SETTINGS,
      [STORAGE_KEYS.MUC_A_DRAFTS]: {
        603797: { ngoaiKhoa: "Đau cổ gáy, đau nhiều", lyDoOverride: null, updatedAt: 5000 },
      },
    });
    let resolveRpc;
    const rt = createPopupRuntime({
      activeUrl: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=603797`,
      onMessageSend: async (msg) => {
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return { ok: true, hasToken: true };
        }
        if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
          return { ok: true, data: { mucA: { exists: true, signed: false } } };
        }
        if (msg.type === MESSAGE_TYPES.AUTO_FILL_AND_SIGN_MUC_A) {
          return new Promise((res) => {
            resolveRpc = res;
          });
        }
        return { ok: true, data: {} };
      },
    });

    await initPopupApp({
      doc: env.doc,
      win: env.win,
      runtime: rt.runtime,
      tabs: rt.tabs,
      storage: store.storage,
      storageOnChanged: store.storageOnChanged,
    });
    await flushMicrotasks();

    const ngoaiKhoaEl = env.byId.get("muc-a-ngoai-khoa-input");
    const runBtn = env.byId.get("muc-a-run-btn");
    const statusEl = env.byId.get("muc-a-action-status");

    assert.equal(ngoaiKhoaEl.value, "Đau cổ gáy, đau nhiều");

    // Trigger via Ctrl+Enter
    ngoaiKhoaEl.dispatchEvent({ type: "keydown", key: "Enter", ctrlKey: true });
    await Promise.resolve();
    assert.equal(runBtn.textContent, "Đang lưu...");

    // Progress broadcasts
    rt.runtime.onMessage.dispatch({
      type: MESSAGE_TYPES.MUC_A_PROGRESS_UPDATED,
      apiOrigin: HIS_API_ORIGIN,
      patientId: "603797",
      phase: MUC_A_PHASES.SIGNING,
    });
    assert.equal(runBtn.textContent, "Đang gán ký...");

    rt.runtime.onMessage.dispatch({
      type: MESSAGE_TYPES.MUC_A_PROGRESS_UPDATED,
      apiOrigin: HIS_API_ORIGIN,
      patientId: "603797",
      phase: MUC_A_PHASES.VERIFYING,
    });
    assert.equal(runBtn.textContent, "Đang xác nhận...");

    resolveRpc({
      ok: true,
      data: {
        vitalsSummary: "M 82 · 36.8°C · HA 120/70 · NT 19",
        mucA: { exists: true, signed: true, signerName: "BS Đỗ Mạnh Hùng" },
      },
      message: "Đã lưu & gán ký Mục A [HC] (P123) thành công (M 82 · 36.8°C · HA 120/70 · NT 19).",
    });
    await flushMicrotasks();

    assert.equal(env.byId.get("muc-a-form-body").hidden, true);
    assert.equal(env.byId.get("muc-a-badge").textContent, "Đã ký");
    assert.equal(statusEl.hidden, false);
    assert.equal(statusEl.textContent.includes("M 82 · 36.8°C · HA 120/70 · NT 19"), true);
    assert.equal(store.store.get(STORAGE_KEYS.MUC_A_DRAFTS)["603797"], undefined);
    env.win.dispatchWindowEvent("pagehide");

    // 5b. Partial failure keeps form open & text preserved; 401 disconnects auth
    const env2 = createPopupDomEnv();
    const store2 = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: DEFAULT_DISCHARGE_SETTINGS,
    });
    let nextResult = {
      ok: false,
      partial: true,
      message: "Đã lưu nội dung Mục A [HC], nhưng gán ký thất bại.",
      data: { mucA: { exists: true, signed: false } },
    };
    const rt2 = createPopupRuntime({
      activeUrl: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=603797`,
      onMessageSend: async (msg) => {
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return { ok: true, hasToken: true };
        }
        if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
          return { ok: true, data: { mucA: { exists: true, signed: false } } };
        }
        if (msg.type === MESSAGE_TYPES.AUTO_FILL_AND_SIGN_MUC_A) {
          return nextResult;
        }
        return { ok: true, data: {} };
      },
    });

    await initPopupApp({
      doc: env2.doc,
      win: env2.win,
      runtime: rt2.runtime,
      tabs: rt2.tabs,
      storage: store2.storage,
      storageOnChanged: store2.storageOnChanged,
    });
    await flushMicrotasks();

    const nk2 = env2.byId.get("muc-a-ngoai-khoa-input");
    nk2.value = "Đau khớp gối";
    nk2.dispatchEvent({ type: "input" });
    env2.byId.get("muc-a-run-btn").click();
    await flushMicrotasks();

    assert.equal(env2.byId.get("muc-a-form-body").hidden, false);
    assert.equal(nk2.value, "Đau khớp gối");
    assert.equal(env2.byId.get("muc-a-action-status").textContent.includes("gán ký thất bại"), true);

    nextResult = {
      ok: false,
      code: "INVALID_TOKEN",
      message: "Token hết hạn",
    };
    env2.byId.get("muc-a-run-btn").click();
    await flushMicrotasks();

    assert.equal(env2.byId.get("auth-error-banner").hidden, false);
    assert.equal(env2.byId.get("muc-a-action-status").textContent.includes("Token hết hạn"), true);
    env2.win.dispatchWindowEvent("pagehide");
  });

  it("6. verifies MV3 listener hygiene: synchronous false return, origin/patient filtering, and cleanup", async () => {
    const env = createPopupDomEnv();
    const store = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: DEFAULT_DISCHARGE_SETTINGS,
    });
    const rt = createPopupRuntime({
      activeUrl: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=603797`,
      onMessageSend: async (msg) => {
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return { ok: true, hasToken: true };
        }
        if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
          return { ok: true, data: { mucA: { exists: true, signed: false } } };
        }
        return { ok: true, data: {} };
      },
    });

    await initPopupApp({
      doc: env.doc,
      win: env.win,
      runtime: rt.runtime,
      tabs: rt.tabs,
      storage: store.storage,
      storageOnChanged: store.storageOnChanged,
    });
    await flushMicrotasks();

    assert.equal(rt.runtime.onMessage.getListenerCount(), 2);
    assert.equal(env.doc.getListenerCount("visibilitychange"), 1);

    // Listener returns false synchronously and ignores mismatched patient/origin
    const resultsMismatch = rt.runtime.onMessage.dispatch({
      type: MESSAGE_TYPES.MUC_A_PROGRESS_UPDATED,
      apiOrigin: "https://other.invalid",
      patientId: "603797",
      phase: MUC_A_PHASES.SIGNING,
    });
    assert.equal(resultsMismatch.every((r) => r === false), true);
    assert.equal(env.byId.get("muc-a-run-btn").textContent, "Làm mục A");

    const resultsOtherPatient = rt.runtime.onMessage.dispatch({
      type: MESSAGE_TYPES.MUC_A_PROGRESS_UPDATED,
      apiOrigin: HIS_API_ORIGIN,
      patientId: "999999",
      phase: MUC_A_PHASES.SIGNING,
    });
    assert.equal(resultsOtherPatient.every((r) => r === false), true);
    assert.equal(env.byId.get("muc-a-run-btn").textContent, "Làm mục A");

    // Cleanup on pagehide unregisters listeners
    env.win.dispatchWindowEvent("pagehide");
    assert.equal(rt.runtime.onMessage.getListenerCount(), 0);
    assert.equal(env.doc.getListenerCount("visibilitychange"), 0);
  });
});
