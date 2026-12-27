import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  DIRECTOR_L2_ITEM_STATUSES,
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import {
  getDirectorL2BatchStateStorageKey,
  getDirectorL2QueueStorageKey,
} from "../src/shared/ui-helpers.js";
import { initPopupApp } from "../src/popup/popup.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const POPUP_DIR = path.resolve(__dirname, "../src/popup");
const POPUP_HTML_PATH = path.join(POPUP_DIR, "popup.html");
const POPUP_CSS_PATH = path.join(POPUP_DIR, "popup.css");
const POPUP_JS_PATH = path.join(POPUP_DIR, "popup.js");

const popupHtml = fs.readFileSync(POPUP_HTML_PATH, "utf8");
const popupCss = fs.readFileSync(POPUP_CSS_PATH, "utf8");
const popupJsSource = fs.readFileSync(POPUP_JS_PATH, "utf8");

function flushTicks(count = 6) {
  let p = Promise.resolve();
  for (let i = 0; i < count; i += 1) {
    p = p.then(() => new Promise((resolve) => setImmediate(resolve)));
  }
  return p;
}

class FakeElement {
  constructor(tagName, ownerDoc, id = "") {
    this.tagName = String(tagName || "div").toUpperCase();
    this.ownerDocument = ownerDoc;
    this.id = id;
    this.className = "";
    this.textContent = "";
    this.value = "";
    this.type = "";
    this.title = "";
    this.hidden = false;
    this.disabled = false;
    this.open = false;
    this.selected = false;
    this.scrollTop = 0;
    this.style = {};
    this.attrs = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
    this.focusCount = 0;
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  setAttribute(name, value) {
    this.attrs.set(name, String(value));
    if (name === "id") {
      this.id = String(value);
      this.ownerDocument.register(this);
    } else if (name === "class") {
      this.className = String(value);
    } else if (name === "title") {
      this.title = String(value);
    } else if (name === "hidden") {
      this.hidden = true;
    } else if (name === "disabled") {
      this.disabled = true;
    }
  }

  getAttribute(name) {
    if (name === "id") return this.id || null;
    if (name === "class") return this.className || null;
    if (name === "title") return this.title || null;
    return this.attrs.has(name) ? this.attrs.get(name) : null;
  }

  removeAttribute(name) {
    this.attrs.delete(name);
    if (name === "hidden") this.hidden = false;
    if (name === "disabled") this.disabled = false;
  }

  appendChild(child) {
    if (!child) return child;
    if (child.isFragment) {
      const items = [...child.children];
      child.children = [];
      for (const item of items) {
        this.appendChild(item);
      }
      return child;
    }
    if (child.parentNode && typeof child.parentNode.removeChild === "function") {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    this.children.push(child);
    if (child.id) {
      this.ownerDocument.register(child);
    }
    return child;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  replaceChildren(...nodes) {
    for (const c of this.children) {
      c.parentNode = null;
    }
    this.children = [];
    for (const node of nodes) {
      this.appendChild(node);
    }
  }

  contains(target) {
    let cur = target;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  matchesSelector(selector) {
    if (selector.startsWith(".")) {
      const targetClass = selector.slice(1);
      return String(this.className || "").split(/\s+/).includes(targetClass);
    }
    if (selector.startsWith("#")) {
      return this.id === selector.slice(1);
    }
    if (selector === '[role="tablist"]') {
      return this.getAttribute("role") === "tablist";
    }
    return this.tagName.toLowerCase() === selector.toLowerCase();
  }

  querySelectorAll(selector) {
    const results = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matchesSelector(selector)) {
          results.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return results;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  closest(selector) {
    let cur = this;
    while (cur) {
      if (typeof cur.matchesSelector === "function" && cur.matchesSelector(selector)) {
        return cur;
      }
      cur = cur.parentNode;
    }
    return null;
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }

  dispatchEvent(event) {
    const evt = {
      type: event?.type || "",
      target: event?.target || this,
      key: event?.key || "",
      ctrlKey: Boolean(event?.ctrlKey),
      metaKey: Boolean(event?.metaKey),
      preventDefault() {},
      stopPropagation() {},
      ...event,
    };
    let cur = this;
    while (cur) {
      const list = cur.listeners?.get(evt.type);
      if (list) {
        for (const fn of [...list]) {
          fn(evt);
        }
      }
      cur = cur.parentNode;
    }
  }

  click() {
    if (!this.disabled) {
      this.dispatchEvent({ type: "click", target: this });
    }
  }

  focus() {
    this.focusCount += 1;
    this.ownerDocument.activeElement = this;
  }
}

class FakeDocument {
  constructor() {
    this.byId = new Map();
    this.root = new FakeElement("body", this, "");
    this.activeElement = null;
    this.visibilityState = "visible";
    this.listeners = new Map();
  }

  register(el) {
    if (el?.id) {
      this.byId.set(el.id, el);
    }
  }

  createElement(tag) {
    return new FakeElement(tag, this);
  }

  createDocumentFragment() {
    return {
      isFragment: true,
      children: [],
      appendChild(child) {
        this.children.push(child);
        return child;
      },
    };
  }

  getElementById(id) {
    return this.byId.get(id) ?? null;
  }

  querySelector(selector) {
    return this.root.querySelector(selector);
  }

  querySelectorAll(selector) {
    return this.root.querySelectorAll(selector);
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }
}

class FakeWindow {
  constructor() {
    this.listeners = new Map();
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }

  dispatchEvent(event) {
    const list = this.listeners.get(event.type);
    if (list) {
      for (const fn of [...list]) {
        fn(event);
      }
    }
  }
}

function buildPopupFixtureDom({
  includeDirectorQueue = true,
  includeP205Queue = true,
} = {}) {
  const doc = new FakeDocument();
  const els = {};
  const add = (tag, id, className = "", text = "", parent = doc.root) => {
    const el = doc.createElement(tag);
    el.id = id;
    el.className = className;
    if (text) el.textContent = text;
    doc.register(el);
    parent.appendChild(el);
    els[id] = el;
    return el;
  };

  add("span", "origin-chip");
  const authBanner = add("div", "auth-error-banner");
  authBanner.hidden = true;
  add("span", "auth-error-text", "", "", authBanner);
  add("div", "main-view");
  add("button", "settings-toggle-btn");
  const settingsSection = add("section", "settings-section");
  settingsSection.hidden = true;
  add("button", "settings-back-btn", "", "", settingsSection);
  add("div", "setting-director-current", "doctor-current", "", settingsSection);
  add("input", "director-code-input", "text-input", "", settingsSection);
  add("input", "director-name-input", "text-input", "", settingsSection);
  add("select", "director-select", "select-input", "", settingsSection);
  add("button", "settings-save-btn", "btn btn-primary", "Lưu cài đặt", settingsSection);

  const tabList = add("div", "tab-list");
  tabList.setAttribute("role", "tablist");
  const tabDischarge = add("button", "tab-discharge", "tab-btn tab-btn-active", "Ra viện", tabList);
  tabDischarge.setAttribute("role", "tab");
  tabDischarge.setAttribute("aria-selected", "true");
  const tabConsult = add("button", "tab-consultation", "tab-btn", "Làm Hội chẩn", tabList);
  tabConsult.setAttribute("role", "tab");
  tabConsult.setAttribute("aria-selected", "false");

  const panelDischarge = add("section", "panel-discharge", "tab-panel");
  const panelConsult = add("section", "panel-consultation", "tab-panel");
  panelConsult.hidden = true;

  add("button", "autofill-btn", "btn btn-success", "Điền thông tin ra viện", panelDischarge);
  const referralSection = add("section", "referral-section", "referral-section", "", panelDischarge);
  add("span", "referral-title", "status-label", "4 tờ Ra viện", referralSection);
  add("span", "referral-badge", "badge badge-muted", "Chưa kiểm tra", referralSection);
  add("span", "referral-p036-badge", "badge badge-muted", "P036", referralSection);
  add("span", "referral-p060-badge", "badge badge-muted", "P060", referralSection);
  add("span", "referral-p1324-badge", "badge badge-muted", "P1324", referralSection);
  add("span", "referral-p025-badge", "badge badge-muted", "P025", referralSection);
  add("span", "referral-p054-badge", "badge badge-muted", "P054", referralSection);
  add("div", "referral-info", "referral-info", "", referralSection);
  add("button", "discharge-sign-btn", "btn btn-referral", "Gán kí 4 tờ ra viện", referralSection);
  add("button", "referral-sign-btn", "btn btn-referral", "Gán kí 4 tờ chuyển tuyến", referralSection);
  add("div", "referral-status", "status-slot", "", referralSection).hidden = true;

  if (includeDirectorQueue) {
    const dirSection = add(
      "section",
      "director-queue-section",
      "director-queue-section",
      "",
      panelDischarge
    );
    add("span", "director-queue-badge", "badge badge-muted", "0 BN", dirSection);
    add("button", "director-queue-clear-btn", "btn-link", "Xóa DS", dirSection).hidden = true;
    add(
      "div",
      "director-queue-signer",
      "director-queue-signer",
      "Người ký: VD01207 - Vũ Văn Cường",
      dirSection
    );
    const dirGroup = add("div", "director-sign-group", "director-sign-group", "", dirSection);
    add("div", "director-sign-info", "director-sign-info", "", dirGroup);
    add(
      "button",
      "director-queue-enqueue-btn",
      "btn-link director-queue-enqueue-btn",
      "+ Lưu DS",
      dirGroup
    ).hidden = true;
    const dirSignBtn = add(
      "button",
      "director-sign-btn",
      "btn btn-director director-inline-sign-btn",
      "Gán ngay",
      dirGroup
    );
    dirSignBtn.setAttribute("title", "Gán kí thủ trưởng (P036, P060)");
    dirSignBtn.setAttribute("aria-label", "Gán kí thủ trưởng (P036, P060)");
    add("div", "director-sign-status", "status-slot", "", dirGroup).hidden = true;

    const progress = add("div", "director-queue-progress", "director-queue-progress", "", dirSection);
    progress.setAttribute("role", "progressbar");
    progress.setAttribute("aria-valuemin", "0");
    progress.setAttribute("aria-valuemax", "100");
    progress.setAttribute("aria-valuenow", "0");
    progress.setAttribute("aria-valuetext", "0/0 bệnh nhân (0%)");
    progress.hidden = true;
    add("div", "director-queue-progress-fill", "director-queue-progress-fill", "", progress);

    const list = add("div", "director-queue-list", "director-queue-list", "", dirSection);
    list.setAttribute("role", "list");
    list.setAttribute("tabindex", "-1");
    add(
      "button",
      "director-queue-batch-btn",
      "btn btn-director director-queue-batch-btn",
      "Gán kí Thủ trưởng tất cả (0)",
      dirSection
    ).disabled = true;
    const batchStatus = add("div", "director-queue-batch-status", "status-slot", "", dirSection);
    batchStatus.setAttribute("role", "status");
    batchStatus.setAttribute("aria-live", "polite");
    batchStatus.setAttribute("aria-atomic", "true");
    batchStatus.hidden = true;
  } else {
    const dirGroup = add("div", "director-sign-group", "director-sign-group", "", referralSection);
    add("div", "director-sign-info", "director-sign-info", "", dirGroup);
    add("button", "director-sign-btn", "btn btn-director", "Gán kí thủ trưởng", dirGroup);
    add("div", "director-sign-status", "status-slot", "", dirGroup).hidden = true;
  }

  if (includeP205Queue) {
    const p205Panel = add("div", "p205-l2-queue-panel", "p205-l2-queue-panel", "", panelConsult);
    add("div", "p205-l2-queue-list", "p205-l2-queue-list", "", p205Panel);
    add("button", "p205-l2-batch-btn", "btn p205-l2-batch-btn", "", p205Panel);
  }

  return { doc, els };
}

function createFakeStorage(initialData = {}) {
  const data = { ...initialData };
  const listeners = new Set();
  const storage = {
    async get(keys) {
      if (keys == null) return { ...data };
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (Object.hasOwn(data, k)) out[k] = data[k];
      }
      return out;
    },
    async set(patch) {
      const changes = {};
      for (const [k, v] of Object.entries(patch || {})) {
        changes[k] = { oldValue: data[k], newValue: v };
        data[k] = v;
      }
      for (const fn of [...listeners]) {
        fn(changes, "local");
      }
    },
  };
  const storageOnChanged = {
    listeners,
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
    emit(changes, areaName = "local") {
      for (const fn of [...listeners]) {
        fn(changes, areaName);
      }
    },
  };
  return { data, storage, storageOnChanged };
}

function makeQueueItem(patientId, overrides = {}) {
  return {
    patientId: String(patientId),
    patientName: `BN Test ${patientId}`,
    maHoSo: `HS${patientId}`,
    status: DIRECTOR_L2_ITEM_STATUSES.PENDING,
    addedAt: Date.now(),
    updatedAt: Date.now(),
    formsSnapshot: {
      P036: { total: 1, assigned: 0, ready: 1, waitingL1: 0, error: 0 },
      P060: { total: 1, assigned: 0, ready: 0, waitingL1: 1, error: 0 },
    },
    ...overrides,
  };
}

function makeDirectorTwoForms({
  existingCount = 2,
  assignedCount = 0,
  readyCount = 1,
  blockedCount = 1,
  allAssigned = false,
} = {}) {
  return {
    existingCount,
    assignedCount,
    readyCount,
    blockedCount,
    allAssigned,
    items: [
      {
        formCode: "P036",
        soPhieu: "1",
        level2Assigned: assignedCount >= 1,
        level1DigitallySigned: readyCount >= 1 || assignedCount >= 1,
        lichSuKyId: 101,
      },
      ...(existingCount >= 2
        ? [
            {
              formCode: "P060",
              soPhieu: "2",
              level2Assigned: allAssigned || assignedCount >= 2,
              level1DigitallySigned: allAssigned || readyCount >= 2,
              lichSuKyId: 102,
            },
          ]
        : []),
    ],
  };
}

describe("v5.18 Phase 03 — Dedicated Tab 1 Director Queue Card, Progressbar & Light-Mode UX", () => {
  it("1. verifies popup.html structure, placement, legacy IDs, and WAI-ARIA defaults", () => {
    const idxReferralStart = popupHtml.indexOf('<section id="referral-section"');
    const idxReferralEnd = popupHtml.indexOf("</section>", idxReferralStart);
    const idxDirectorStart = popupHtml.indexOf('<section id="director-queue-section"');
    const idxDirectorEnd = popupHtml.indexOf("</section>", idxDirectorStart);
    const idxLegend = popupHtml.indexOf('<details id="form-legend"');

    assert.ok(idxReferralStart > 0 && idxReferralEnd > idxReferralStart);
    assert.ok(idxDirectorStart > idxReferralEnd, "#director-queue-section must follow #referral-section");
    assert.ok(idxLegend > idxDirectorEnd, "#form-legend must follow #director-queue-section");

    const referralBlock = popupHtml.slice(idxReferralStart, idxReferralEnd);
    const directorBlock = popupHtml.slice(idxDirectorStart, idxDirectorEnd);

    assert.equal(referralBlock.includes('id="director-sign-group"'), false);
    for (const id of [
      "director-queue-badge",
      "director-queue-clear-btn",
      "director-queue-signer",
      "director-sign-group",
      "director-sign-info",
      "director-queue-enqueue-btn",
      "director-sign-btn",
      "director-sign-status",
      "director-queue-progress",
      "director-queue-progress-fill",
      "director-queue-list",
      "director-queue-batch-btn",
      "director-queue-batch-status",
    ]) {
      assert.ok(directorBlock.includes(`id="${id}"`), `Missing #${id} inside #director-queue-section`);
    }

    assert.match(directorBlock, /id="director-sign-btn"[^>]*title="Gán kí thủ trưởng \(P036, P060\)"/);
    assert.match(directorBlock, /id="director-sign-btn"[^>]*aria-label="Gán kí thủ trưởng \(P036, P060\)"/);
    assert.match(directorBlock, /id="director-sign-btn"[^>]*>\s*Gán ngay\s*</);
    assert.match(
      directorBlock,
      /id="director-queue-progress"[^>]*role="progressbar"[^>]*aria-valuemin="0"[^>]*aria-valuemax="100"[^>]*aria-valuenow="0"[^>]*aria-valuetext="0\/0 bệnh nhân \(0%\)"[^>]*hidden/
    );
    assert.match(directorBlock, /id="director-queue-list"[^>]*role="list"[^>]*tabindex="-1"/);
    assert.match(
      directorBlock,
      /id="director-queue-batch-status"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"[^>]*hidden/
    );
    assert.match(directorBlock, /id="director-queue-clear-btn"[^>]*hidden/);
    assert.match(directorBlock, /id="director-queue-enqueue-btn"[^>]*hidden/);
    assert.match(directorBlock, /id="director-sign-status"[^>]*hidden[^>]*aria-live="polite"/);
  });

  it("2. enforces Light-Mode-only CSS, .badge-info markers, scrollbar, reduced-motion, and focus rules", () => {
    assert.equal(/@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)/i.test(popupCss), false);
    assert.match(popupCss, /\.badge-info\s*\{[^}]*--his-status-info-bg[^}]*--his-status-info-text/s);
    for (const cls of ["badge-ok", "badge-warn", "badge-error", "badge-info"]) {
      const re = new RegExp(`\\.${cls}::before\\s*\\{[^}]*content:\\s*"[^"]+"\\s*;[^}]*content:\\s*"[^"]+"\\s*/\\s*""\\s*;`, "s");
      assert.match(popupCss, re, `Missing two-declaration ::before marker for .${cls}`);
    }
    for (const sel of [
      ".director-sign-group",
      ".director-sign-info",
      ".btn-director",
      ".director-queue-section[hidden]",
      ".director-sign-group[hidden]",
      ".director-queue-progress[hidden]",
      ".director-queue-enqueue-btn[hidden]",
      ".director-queue-clear-btn[hidden]",
      ".director-queue-row.is-current-patient",
      ".director-queue-open-btn:focus-visible",
      ".director-queue-remove-btn:focus-visible",
      ".director-queue-list:focus-visible",
      ".director-queue-list::-webkit-scrollbar",
      ".director-queue-list::-webkit-scrollbar-track",
      ".director-queue-list::-webkit-scrollbar-thumb",
    ]) {
      assert.ok(popupCss.includes(sel), `Missing CSS selector ${sel}`);
    }
    assert.match(popupCss, /\.director-queue-list\s*\{[^}]*max-height:\s*168px;[^}]*overscroll-behavior:\s*contain;/s);
    assert.match(popupCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*\.director-queue-progress-fill\s*\{[^}]*transition:\s*none;/);
  });

  it("3. hydrates persisted queue while unauthenticated, keeps card visible on clinic routes, syncs signer preview, and lazy-hydrates Tab 2->Tab 1", async () => {
    const queue = [makeQueueItem("501"), makeQueueItem("502")];
    const { doc, els } = buildPopupFixtureDom();
    const { storage, storageOnChanged } = createFakeStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        ...DEFAULT_DISCHARGE_SETTINGS,
        hospitalDirectorCode: "VD02001",
        hospitalDirectorName: "BS Trần Giám Đốc",
      },
    });
    const rpcCalls = [];
    const runtime = {
      id: "test-ext-id",
      sendMessage: async (msg) => {
        rpcCalls.push(msg);
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return { ok: true, hasToken: false, signer: null };
        }
        if (msg.type === MESSAGE_TYPES.GET_DIRECTOR_L2_QUEUE_STATE) {
          return { ok: true, data: { queue, batchState: null, recovered: false } };
        }
        return { ok: true, data: {} };
      },
    };
    const tabs = {
      query: async () => [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/tong-hop` }],
      create: async () => {},
    };

    const api = await initPopupApp({
      doc,
      win: new FakeWindow(),
      runtime,
      tabs,
      storage,
      storageOnChanged,
    });
    await flushTicks();

    assert.equal(els["director-queue-section"].hidden, false);
    assert.equal(els["director-sign-group"].hidden, true);
    assert.equal(els["director-queue-badge"].textContent, "Chờ gán: 2");
    assert.equal(els["director-queue-batch-btn"].disabled, true);
    assert.equal(els["director-queue-signer"].textContent, "Người ký: VD02001 - BS Trần Giám Đốc");
    assert.match(els["director-queue-batch-status"].children[0].children[0].textContent, /Chưa kết nối/);

    // Live signer preview update via storage.onChanged settings event
    storageOnChanged.emit({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        newValue: {
          ...DEFAULT_DISCHARGE_SETTINGS,
          hospitalDirectorCode: "VD09999",
          hospitalDirectorName: "BS Lê Thủ Trưởng",
        },
      },
    });
    await flushTicks(2);
    assert.equal(els["director-queue-signer"].textContent, "Người ký: VD09999 - BS Lê Thủ Trưởng");

    // Clinic consultation route starts on Tab 2 -> lazy-hydrates Director queue when switching to Tab 1 unauthenticated
    const dom2 = buildPopupFixtureDom();
    const st2 = createFakeStorage();
    const rpcs2 = [];
    const api2 = await initPopupApp({
      doc: dom2.doc,
      win: new FakeWindow(),
      runtime: {
        sendMessage: async (msg) => {
          rpcs2.push(msg.type);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) return { ok: true, hasToken: false };
          if (msg.type === MESSAGE_TYPES.GET_DIRECTOR_L2_QUEUE_STATE) {
            return { ok: true, data: { queue: [makeQueueItem("777")], batchState: null } };
          }
          return { ok: true, data: {} };
        },
      },
      tabs: {
        query: async () => [{ id: 2, url: `${HIS_WEB_ORIGIN}/kham-benh/10/20/777` }],
      },
      storage: st2.storage,
      storageOnChanged: st2.storageOnChanged,
    });
    await flushTicks();
    assert.equal(api2.getActiveTab(), "consultation");
    assert.equal(rpcs2.includes(MESSAGE_TYPES.GET_DIRECTOR_L2_QUEUE_STATE), false);

    api2.setActiveTab("discharge", { userInitiated: true });
    await flushTicks();
    assert.equal(rpcs2.includes(MESSAGE_TYPES.GET_DIRECTOR_L2_QUEUE_STATE), true);
    assert.equal(dom2.els["director-sign-group"].hidden, true);
    assert.equal(dom2.els["director-queue-section"].hidden, false);
    assert.equal(dom2.els["director-queue-badge"].textContent, "Chờ gán: 1");
    assert.ok(api);
  });

  it("4. wires + Lưu DS -> ✓ Đã lưu (forwarding metadata), Gán ngay + aria-busy, and minimal-DOM legacy parity", async () => {
    const { doc, els } = buildPopupFixtureDom();
    const { storage, storageOnChanged } = createFakeStorage();
    const rpcs = [];
    let signResolve;
    const runtime = {
      sendMessage: (msg) => {
        rpcs.push(msg);
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return Promise.resolve({ ok: true, hasToken: true, signer: { nhanVienId: 1, isExpired: false } });
        }
        if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
          return Promise.resolve({
            ok: true,
            data: {
              patientName: "Nguyễn Văn A",
              maHoSo: "HS-901",
              forms: {},
              directorTwoForms: makeDirectorTwoForms({ existingCount: 2, assignedCount: 0, readyCount: 1, blockedCount: 1 }),
            },
          });
        }
        if (msg.type === MESSAGE_TYPES.GET_DIRECTOR_L2_QUEUE_STATE) {
          return Promise.resolve({ ok: true, data: { queue: [], batchState: null } });
        }
        if (msg.type === MESSAGE_TYPES.ADD_DIRECTOR_L2_QUEUE_ITEM) {
          return Promise.resolve({
            ok: true,
            data: { queue: [makeQueueItem("901", { patientName: msg.patientName, maHoSo: msg.maHoSo })] },
          });
        }
        if (msg.type === MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS) {
          return new Promise((resolve) => {
            signResolve = resolve;
          });
        }
        return Promise.resolve({ ok: true, data: {} });
      },
    };
    await initPopupApp({
      doc,
      win: new FakeWindow(),
      runtime,
      tabs: { query: async () => [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/901` }] },
      storage,
      storageOnChanged,
    });
    await flushTicks();

    assert.equal(els["director-queue-enqueue-btn"].hidden, false);
    assert.equal(els["director-queue-enqueue-btn"].textContent, "+ Lưu DS");
    assert.equal(els["director-sign-btn"].textContent, "Gán ngay");

    els["director-queue-enqueue-btn"].click();
    await flushTicks();
    const addCall = rpcs.find((r) => r.type === MESSAGE_TYPES.ADD_DIRECTOR_L2_QUEUE_ITEM);
    assert.ok(addCall);
    assert.equal(addCall.patientName, "Nguyễn Văn A");
    assert.equal(addCall.maHoSo, "HS-901");
    assert.equal(els["director-queue-enqueue-btn"].textContent, "✓ Đã lưu");
    assert.equal(els["director-queue-enqueue-btn"].disabled, true);

    els["director-sign-btn"].click();
    assert.equal(els["director-sign-btn"].getAttribute("aria-busy"), "true");
    signResolve({
      ok: true,
      status: "signed",
      data: { directorTwoForms: makeDirectorTwoForms({ existingCount: 2, assignedCount: 2, readyCount: 0, blockedCount: 0, allAssigned: true }) },
    });
    await flushTicks();
    assert.equal(els["director-sign-btn"].getAttribute("aria-busy"), "false");
    assert.equal(els["director-sign-btn"].textContent, "Đã gán");

    // Minimal-DOM legacy parity
    const legacyDom = buildPopupFixtureDom({ includeDirectorQueue: false, includeP205Queue: false });
    const legacySt = createFakeStorage();
    const legacyRpcs = [];
    await initPopupApp({
      doc: legacyDom.doc,
      win: new FakeWindow(),
      runtime: {
        sendMessage: async (msg) => {
          legacyRpcs.push(msg.type);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) return { ok: true, hasToken: true, signer: { nhanVienId: 1 } };
          if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
            return { ok: true, data: { directorTwoForms: makeDirectorTwoForms() } };
          }
          return { ok: true, data: {} };
        },
      },
      tabs: { query: async () => [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/901` }] },
      storage: legacySt.storage,
      storageOnChanged: legacySt.storageOnChanged,
    });
    await flushTicks();
    assert.equal(legacyRpcs.includes(MESSAGE_TYPES.GET_DIRECTOR_L2_QUEUE_STATE), false);
    assert.equal(legacyDom.els["director-sign-btn"].textContent, "Gán kí thủ trưởng");
    assert.equal(legacyDom.els["director-sign-group"].hidden, false);
  });

  it("5. handles delegated open-patient clicks (LAN & vduh) and remove focus fallback chain", async () => {
    const openedUrls = [];
    const baseNow = Date.now();
    let currentQueue = [
      makeQueueItem("101", { addedAt: baseNow, updatedAt: baseNow }),
      makeQueueItem("102", { addedAt: baseNow - 1000, updatedAt: baseNow - 1000 }),
    ];
    const { doc, els } = buildPopupFixtureDom();
    const { storage, storageOnChanged } = createFakeStorage();
    await initPopupApp({
      doc,
      win: new FakeWindow(),
      runtime: {
        id: "test-ext-id",
        sendMessage: async (msg) => {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) return { ok: true, hasToken: true, signer: { nhanVienId: 1 } };
          if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
            return { ok: true, data: { directorTwoForms: makeDirectorTwoForms() } };
          }
          if (msg.type === MESSAGE_TYPES.GET_DIRECTOR_L2_QUEUE_STATE) {
            return { ok: true, data: { queue: currentQueue, batchState: null } };
          }
          if (msg.type === MESSAGE_TYPES.REMOVE_DIRECTOR_L2_QUEUE_ITEM) {
            currentQueue = currentQueue.filter((x) => x.patientId !== msg.patientId);
            return { ok: true, data: { queue: currentQueue } };
          }
          return { ok: true, data: {} };
        },
      },
      tabs: {
        query: async () => [{ id: 1, url: "https://his.vduh.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/101" }],
        create: async ({ url }) => openedUrls.push(url),
      },
      storage,
      storageOnChanged,
    });
    await flushTicks();

    // Open patient button click via delegation (https://his.vduh.org)
    const openBtns = els["director-queue-list"].querySelectorAll(".director-queue-open-btn");
    assert.equal(openBtns.length, 2);
    openBtns[0].click();
    await flushTicks(2);
    assert.equal(openedUrls[0], "https://his.vduh.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/101");

    // Remove first row -> focus moves to remaining row remove button
    let removeBtns = els["director-queue-list"].querySelectorAll(".director-queue-remove-btn");
    removeBtns[0].click();
    await flushTicks();
    removeBtns = els["director-queue-list"].querySelectorAll(".director-queue-remove-btn");
    assert.equal(removeBtns.length, 1);
    assert.equal(doc.activeElement, removeBtns[0]);

    // Remove last row -> focus moves to #director-queue-enqueue-btn (visible & enabled)
    removeBtns[0].click();
    await flushTicks();
    assert.equal(doc.activeElement, els["director-queue-enqueue-btn"]);

    // LAN origin check + empty-list fallback to #director-queue-list when enqueue & sign disabled
    const lanOpened = [];
    const lanDom = buildPopupFixtureDom();
    const lanSt = createFakeStorage();
    let lanQueue = [makeQueueItem("301")];
    await initPopupApp({
      doc: lanDom.doc,
      win: new FakeWindow(),
      runtime: {
        sendMessage: async (msg) => {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) return { ok: true, hasToken: true, signer: { nhanVienId: 1 } };
          if (msg.type === MESSAGE_TYPES.GET_DIRECTOR_L2_QUEUE_STATE) {
            return { ok: true, data: { queue: lanQueue, batchState: null } };
          }
          if (msg.type === MESSAGE_TYPES.REMOVE_DIRECTOR_L2_QUEUE_ITEM) {
            lanQueue = [];
            return { ok: true, data: { queue: [] } };
          }
          return { ok: true, data: {} };
        },
      },
      tabs: {
        query: async () => [{ id: 1, url: "http://10.212.1.100:2320/quan-ly-noi-tru/tong-hop" }],
        create: async ({ url }) => lanOpened.push(url),
      },
      storage: lanSt.storage,
      storageOnChanged: lanSt.storageOnChanged,
    });
    await flushTicks();
    lanDom.els["director-queue-list"].querySelectorAll(".director-queue-open-btn")[0].click();
    assert.equal(lanOpened[0], "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/301");
    lanDom.els["director-queue-list"].querySelectorAll(".director-queue-remove-btn")[0].click();
    await flushTicks();
    assert.equal(lanDom.doc.activeElement, lanDom.els["director-queue-list"]);
  });

  it("6. syncs storage.onChanged without wiping scrollTop/focus (even without P205 UI), defers hidden tab, handles batch/401/clear, and cleans up on pagehide", async () => {
    const win = new FakeWindow();
    const { doc, els } = buildPopupFixtureDom({ includeDirectorQueue: true, includeP205Queue: false });
    const { storage, storageOnChanged } = createFakeStorage();
    const qKey = getDirectorL2QueueStorageKey(HIS_API_ORIGIN);
    const bKey = getDirectorL2BatchStateStorageKey(HIS_API_ORIGIN);
    const rpcs = [];
    const api = await initPopupApp({
      doc,
      win,
      runtime: {
        sendMessage: async (msg) => {
          rpcs.push(msg);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) return { ok: true, hasToken: true, signer: { nhanVienId: 1 } };
          if (msg.type === MESSAGE_TYPES.GET_DIRECTOR_L2_QUEUE_STATE) {
            return { ok: true, data: { queue: [makeQueueItem("1"), makeQueueItem("2")], batchState: null } };
          }
          if (msg.type === MESSAGE_TYPES.RUN_DIRECTOR_L2_BATCH_SIGN) {
            return {
              ok: false,
              authStopped: true,
              code: "UNAUTHORIZED",
              message: "Hết phiên",
              data: { queue: [makeQueueItem("2")], batchState: { running: false, authStopped: true, lastMessage: "Hết phiên" } },
            };
          }
          if (msg.type === MESSAGE_TYPES.CLEAR_DIRECTOR_L2_QUEUE) {
            return { ok: true, data: { queue: [] } };
          }
          return { ok: true, data: {} };
        },
      },
      tabs: { query: async () => [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/tong-hop` }] },
      storage,
      storageOnChanged,
    });
    await flushTicks();

    // Batch-only update preserves scrollTop and focus
    els["director-queue-list"].scrollTop = 96;
    const firstRemove = els["director-queue-list"].querySelectorAll(".director-queue-remove-btn")[0];
    firstRemove.focus();

    storageOnChanged.emit({
      [bKey]: {
        newValue: {
          running: true,
          total: 2,
          completed: 1,
          currentPatientId: "2",
          currentPatientName: "BN Test 2",
        },
      },
    });
    await flushTicks(2);
    assert.equal(els["director-queue-progress"].hidden, false);
    assert.equal(els["director-queue-progress"].getAttribute("aria-valuenow"), "50");
    assert.equal(els["director-queue-progress"].getAttribute("aria-valuetext"), "1/2 bệnh nhân (50%)");
    assert.equal(els["director-queue-progress-fill"].style.width, "50%");
    assert.equal(els["director-queue-list"].scrollTop, 96);
    assert.equal(doc.activeElement, firstRemove);
    assert.equal(firstRemove.disabled, true);

    // Hidden tab deferral
    api.setActiveTab("consultation", { userInitiated: true });
    storageOnChanged.emit({
      [qKey]: { newValue: [makeQueueItem("2")] },
      [bKey]: { newValue: { running: false, total: 2, completed: 2, finishedAt: Date.now() } },
    });
    await flushTicks(2);
    assert.equal(els["director-queue-list"].querySelectorAll(".director-queue-row").length, 2);

    api.setActiveTab("discharge", { userInitiated: true });
    await flushTicks(2);
    assert.equal(els["director-queue-list"].querySelectorAll(".director-queue-row").length, 1);

    // Batch run forwarding settings & 401 disconnect
    els["director-queue-batch-btn"].click();
    await flushTicks();
    const batchCall = rpcs.find((r) => r.type === MESSAGE_TYPES.RUN_DIRECTOR_L2_BATCH_SIGN);
    assert.ok(batchCall?.settings?.hospitalDirectorCode);
    assert.equal(els["auth-error-banner"].hidden, false);
    assert.equal(els["director-queue-batch-btn"].disabled, true);

    // Clear queue
    els["director-queue-clear-btn"].click();
    await flushTicks();
    assert.ok(rpcs.some((r) => r.type === MESSAGE_TYPES.CLEAR_DIRECTOR_L2_QUEUE));

    // Teardown on pagehide removes listeners
    assert.ok(els["director-queue-list"].listeners.get("click")?.size >= 1);
    win.dispatchEvent({ type: "pagehide" });
    assert.equal(els["director-queue-list"].listeners.get("click")?.size ?? 0, 0);
  });

  it("7. satisfies popup.js static invariants (<= 6 ES modules, < 500 KB closure, zero innerHTML/classList)", () => {
    const importMatches = [...popupJsSource.matchAll(/^import\s+[\s\S]*?from\s+["']([^"']+)["'];/gm)];
    const staticModules = new Set(importMatches.map((m) => m[1]));
    assert.ok(staticModules.size <= 6, `Expected <= 6 static ES modules, got ${staticModules.size}`);

    let totalBytes = Buffer.byteLength(popupJsSource, "utf8");
    for (const rel of staticModules) {
      const fullPath = path.resolve(POPUP_DIR, rel);
      totalBytes += fs.statSync(fullPath).size;
    }
    assert.ok(totalBytes < 500 * 1024, `Raw closure ${totalBytes} exceeds 500 KB`);
    assert.equal(/\binnerHTML\b/.test(popupJsSource), false, "popup.js must not use innerHTML");
    assert.equal(/\bclassList\b/.test(popupJsSource), false, "popup.js must not use classList");
  });
});
