import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DISCHARGE_MODES,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import { getFourFormLegendEntries } from "../src/shared/referral-domain.js";
import { createFloatingWidget } from "../src/content/floating-widget.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(EXTENSION_ROOT, "..");

const flushMicrotasks = async (cycles = 12) => {
  for (let i = 0; i < cycles; i += 1) {
    await Promise.resolve();
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 0));
};

function createTrackedStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  const listeners = new Set();
  let setCalls = 0;

  return {
    store,
    getSetCalls: () => setCalls,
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
      async set(items) {
        setCalls += 1;
        const changes = {};
        for (const [k, v] of Object.entries(items ?? {})) {
          const oldValue = store.has(k) ? store.get(k) : undefined;
          store.set(k, v);
          changes[k] = { oldValue, newValue: v };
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

function createDomEnv(initialUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`) {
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
        const next = Boolean(v);
        if (next !== open) {
          open = next;
          // Mirror browser behavior: programmatic .open changes queue a toggle event.
          queueMicrotask(() => {
            el.dispatchEvent({ type: "toggle", target: el });
          });
        }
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
        if (el.tagName === "SELECT") {
          for (const opt of children) {
            opt.selected = opt.value === value;
          }
        }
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
      get parentNode() {
        return parentNode;
      },
      set parentNode(v) {
        parentNode = v;
      },
      get shadowRoot() {
        return shadowRoot;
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
        child.parentNode = el;
        children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = children.indexOf(child);
        if (idx !== -1) {
          children.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      },
      remove() {
        parentNode?.removeChild(el);
      },
      setAttribute(name, val) {
        const str = String(val);
        attributes.set(name, str);
        if (name === "id") id = str;
        if (name === "class") className = str;
        if (name === "open") el.open = true;
      },
      getAttribute(name) {
        return attributes.has(name) ? attributes.get(name) : null;
      },
      removeAttribute(name) {
        attributes.delete(name);
        if (name === "open") el.open = false;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(evt) {
        const eventObj =
          typeof evt === "string" ? { type: evt, target: el } : { target: el, ...evt };
        for (const fn of listeners.get(eventObj.type) ?? []) {
          fn(eventObj);
        }
        return true;
      },
      click() {
        el.dispatchEvent({ type: "click", target: el });
      },
      focus() {},
      attachShadow() {
        shadowRoot = createEl("shadow-root");
        shadowRoot.host = el;
        return shadowRoot;
      },
      querySelector(selector) {
        return el.querySelectorAll(selector)[0] ?? null;
      },
      querySelectorAll(selector) {
        const parts = selector.split(",").map((p) => p.trim());
        const results = [];
        const walk = (node) => {
          for (const child of node.children ?? []) {
            if (parts.some((p) => matchesSelector(child, p))) {
              results.push(child);
            }
            walk(child);
          }
        };
        walk(el);
        return results;
      },
    };
    return el;
  }

  const head = createEl("head");
  const body = createEl("body");
  const docEl = createEl("html");
  docEl.appendChild(head);
  docEl.appendChild(body);

  const doc = {
    head,
    body,
    documentElement: docEl,
    createElement: (tag) => createEl(tag),
    getElementById(targetId) {
      const walk = (node) => {
        if (node.id === targetId) return node;
        for (const child of node.children ?? []) {
          const found = walk(child);
          if (found) return found;
        }
        return null;
      };
      return walk(docEl);
    },
    querySelector(selector) {
      return docEl.querySelector(selector);
    },
    querySelectorAll(selector) {
      return docEl.querySelectorAll(selector);
    },
    addEventListener() {},
    removeEventListener() {},
  };

  const winListeners = new Map();
  const win = {
    location: { href: initialUrl },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      const eventObj = typeof evt === "string" ? { type: evt } : evt;
      for (const fn of winListeners.get(eventObj.type) ?? []) {
        fn(eventObj);
      }
    },
  };

  return { doc, win, createEl };
}

function buildPopupDom(doc) {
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
    "mode-ravien-btn",
    "mode-chuyentuyen-btn",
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
    "cover-sheet-badge",
    "cover-sheet-sign-btn",
    "muc-a-badge",
    "muc-a-open-btn",
  ];
  const els = {};
  for (const id of ids) {
    const tag =
      id === "form-legend"
        ? "details"
        : id.endsWith("-btn")
          ? "button"
          : "div";
    const el = doc.createElement(tag);
    el.id = id;
    els[id] = el;
  }
  els["tab-discharge"].setAttribute("role", "tab");
  els["tab-consultation"].setAttribute("role", "tab");
  const tablist = doc.createElement("div");
  tablist.setAttribute("role", "tablist");
  tablist.appendChild(els["tab-discharge"]);
  tablist.appendChild(els["tab-consultation"]);

  els["referral-section"].appendChild(els["referral-title"]);
  els["referral-section"].appendChild(els["referral-badge"]);
  els["referral-section"].appendChild(els["referral-p036-badge"]);
  els["referral-section"].appendChild(els["referral-p060-badge"]);
  els["referral-section"].appendChild(els["referral-p1324-badge"]);
  els["referral-section"].appendChild(els["referral-p025-badge"]);
  els["referral-section"].appendChild(els["referral-p054-badge"]);
  els["referral-section"].appendChild(els["referral-info"]);
  els["referral-section"].appendChild(els["discharge-sign-btn"]);
  els["referral-section"].appendChild(els["referral-sign-btn"]);
  els["referral-section"].appendChild(els["referral-status"]);

  const summary = doc.createElement("summary");
  summary.className = "form-legend-summary";
  summary.textContent = "Chú thích mã phiếu (P036, P060, P1324, P025, P054)";
  els["form-legend"].appendChild(summary);
  els["form-legend"].appendChild(els["form-legend-list"]);

  els["panel-discharge"].appendChild(els["mode-ravien-btn"]);
  els["panel-discharge"].appendChild(els["mode-chuyentuyen-btn"]);
  els["panel-discharge"].appendChild(els["referral-section"]);
  els["panel-discharge"].appendChild(els["form-legend"]);

  doc.body.appendChild(tablist);
  doc.body.appendChild(els["main-view"]);
  doc.body.appendChild(els["panel-discharge"]);
  doc.body.appendChild(els["panel-consultation"]);
  return els;
}

describe("v5.4 Phase 02: Collapsible Legend UI, Badge Tooltips, Storage Sync & E2E", () => {
  it("Popup renders collapsed 5-code legend, persists/syncs open state, and binds sub-badge tooltips across modes", async () => {
    const { doc, win } = createDomEnv();
    const els = buildPopupDom(doc);
    const tracked = createTrackedStorage();

    const makeRuntime = (modeRef) => ({
      id: "test-extension-id",
      async sendMessage(msg) {
        if (msg?.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN };
        }
        if (msg?.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
          return { ok: true, data: { checked: true, signed: false, allSigned: false } };
        }
        if (msg?.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
          const isRaVien = (msg?.payload?.dischargeMode ?? modeRef.current) === DISCHARGE_MODES.RA_VIEN;
          return {
            ok: true,
            data: {
              checked: true,
              forms: {
                P036: { exists: true, signed: true },
                P060: { exists: true, signed: false },
                P1324: { exists: false, signed: false },
                P025: isRaVien ? { exists: true, signed: true, totalCount: 1, signedCount: 1 } : { exists: false, signed: false },
                P054: { exists: true, signed: false },
              },
              hasExistingReferral: true,
              signed: false,
            },
          };
        }
        return { ok: true, data: {} };
      },
    });

    const modeRef = { current: DISCHARGE_MODES.RA_VIEN };
    const runtime = makeRuntime(modeRef);
    const tabs = {
      async query() {
        return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
      },
    };

    await initPopupApp({
      doc,
      win,
      runtime,
      tabs,
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
    });
    await flushMicrotasks();

    // 1. Collapsed by default & exact 5 legend entries
    assert.equal(els["form-legend"].open, false);
    const rows = els["form-legend-list"].querySelectorAll(".form-legend-row");
    const expectedEntries = getFourFormLegendEntries();
    assert.equal(rows.length, 5);
    assert.deepEqual(
      rows.map((r) => r.querySelector(".form-legend-code").textContent),
      expectedEntries.map((e) => e.code)
    );
    const legendText = els["form-legend-list"].textContent;
    for (const forbidden of ["P478", "P116", "P123", "P205"]) {
      assert.equal(legendText.includes(forbidden), false, `Must not include ${forbidden}`);
    }

    // 2. Ra vien tooltips
    assert.equal(els["referral-p036-badge"].title, "P036 — Giấy ra viện: Đã ký");
    assert.equal(els["referral-p060-badge"].title, "P060 — Giấy chứng nhận PT: Chưa ký");
    assert.equal(els["referral-p1324-badge"].title, "P1324 — Giấy hẹn khám: Không có");
    assert.equal(els["referral-p025-badge"].title, "P025 — Đơn thuốc: Đã ký");

    // 3. Switch to Chuyen tuyen -> P054 tooltip updates
    modeRef.current = DISCHARGE_MODES.CHUYEN_TUYEN;
    els["mode-chuyentuyen-btn"].click();
    await flushMicrotasks();
    assert.equal(els["referral-p054-badge"].title, "P054 — Giấy chuyển tuyến: Chưa ký");

    // 4. Toggle legend open -> persists to chrome.storage.local without feedback loop
    const beforeSetCalls = tracked.getSetCalls();
    els["form-legend"].open = true;
    await flushMicrotasks();
    assert.equal(tracked.store.get(STORAGE_KEYS.FORM_LEGEND_OPEN), true);
    assert.equal(tracked.getSetCalls(), beforeSetCalls + 1);

    // 5. Re-init popup restores open=true with 0 redundant storage.set writes
    const setCallsBeforeReinit = tracked.getSetCalls();
    const env2 = createDomEnv();
    const els2 = buildPopupDom(env2.doc);
    await initPopupApp({
      doc: env2.doc,
      win: env2.win,
      runtime,
      tabs,
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
    });
    await flushMicrotasks();
    assert.equal(els2["form-legend"].open, true);
    assert.equal(tracked.getSetCalls(), setCallsBeforeReinit);

    // 6. External storage change syncs open state live
    await tracked.storage.set({ [STORAGE_KEYS.FORM_LEGEND_OPEN]: false });
    await flushMicrotasks();
    assert.equal(els2["form-legend"].open, false);

    // Pagehide cleans up listener
    env2.win.dispatchEvent("pagehide");
  });

  it("Floating Widget Shadow DOM renders legend in Tab 1, syncs with storage, binds tooltips, and makes 0 HIS calls on mount/toggle", async () => {
    const { doc } = createDomEnv();
    const tracked = createTrackedStorage();
    let apiCalls = 0;

    const widget = createFloatingWidget({
      doc,
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
      runtime: { id: "test-extension-id" },
      onFetch: () => { apiCalls += 1; },
      onCheckReferralStatus: () => { apiCalls += 1; },
    });
    await flushMicrotasks();

    // Zero HIS API calls on mount
    assert.equal(apiCalls, 0);

    const panelDischarge = widget.shadowRoot.querySelector("#panel-discharge");
    const legend = panelDischarge.querySelector(".form-legend");
    assert.ok(legend, "Legend must be inside Tab 1 panelDischarge");
    assert.equal(legend.open, false);

    const codes = legend
      .querySelectorAll(".form-legend-code")
      .map((el) => el.textContent);
    assert.deepEqual(codes, ["P036", "P060", "P1324", "P025", "P054"]);

    // Sub-badge tooltips in Ra vien and Chuyen tuyen
    widget.setReferralState({
      checked: true,
      forms: {
        P036: { exists: true, signed: true },
        P060: { exists: true, signed: true },
        P1324: { exists: true, signed: false },
        P025: { exists: true, signed: false, totalCount: 2, signedCount: 1 },
        P054: { exists: false, signed: false },
      },
    });
    assert.equal(
      widget.shadowRoot.querySelector(".referral-p025-badge").title,
      "P025 — Đơn thuốc: 1/2 đã ký"
    );

    widget.setDischargeMode(DISCHARGE_MODES.CHUYEN_TUYEN);
    assert.equal(
      widget.shadowRoot.querySelector(".referral-p054-badge").title,
      "P054 — Giấy chuyển tuyến: Chưa tạo"
    );

    // Toggle legend in widget -> persists without HIS calls
    const callsBeforeToggle = tracked.getSetCalls();
    legend.open = true;
    await flushMicrotasks();
    assert.equal(tracked.store.get(STORAGE_KEYS.FORM_LEGEND_OPEN), true);
    assert.equal(tracked.getSetCalls(), callsBeforeToggle + 1);
    assert.equal(apiCalls, 0);

    // External storage change (e.g. from Popup) syncs widget live
    await tracked.storage.set({ [STORAGE_KEYS.FORM_LEGEND_OPEN]: false });
    await flushMicrotasks();
    assert.equal(legend.open, false);

    widget.destroy();
  });

  it("Static security, manifest, CSS, and QA checklist audit", () => {
    const popupJs = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.js"), "utf8");
    const widgetJs = readFileSync(
      resolve(EXTENSION_ROOT, "src/content/floating-widget.js"),
      "utf8"
    );
    const popupCss = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.css"), "utf8");
    const manifest = JSON.parse(
      readFileSync(resolve(EXTENSION_ROOT, "manifest.json"), "utf8")
    );
    const checklistPath = resolve(REPO_ROOT, "docs/CHECKLIST-v54-form-code-legend.md");

    // 0 innerHTML usage
    assert.equal(/\.innerHTML\s*=/.test(popupJs), false);
    assert.equal(/\.innerHTML\s*=/.test(widgetJs), false);

    // 0 new manifest permissions
    assert.deepEqual(manifest.permissions, ["activeTab", "storage", "webRequest", "clipboardWrite"]);

    // Monospace + 2-column grid CSS in both popup.css and floating-widget.js
    for (const cssText of [popupCss, widgetJs]) {
      assert.match(cssText, /\.form-legend-list\s*\{[^}]*grid-template-columns:\s*auto 1fr/s);
      assert.match(cssText, /\.form-legend-code\s*\{[^}]*ui-monospace/s);
    }

    // Checklist exists and covers both HIS origins
    assert.equal(existsSync(checklistPath), true);
    const checklist = readFileSync(checklistPath, "utf8");
    assert.match(checklist, /10\.212\.1\.100:2320/);
    assert.match(checklist, /his\.vdug\.org/);
  });
});
