import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  ADDRESS_COPY_BUTTON_LABEL,
  ADDRESS_COPY_FEEDBACK_LABEL,
  DEFAULT_DISCHARGE_SETTINGS,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PATIENT_ADDRESS_LOOKUP_PROMPT_PREFIX,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const POPUP_DIR = path.resolve(__dirname, "../src/popup");
const POPUP_HTML_PATH = path.join(POPUP_DIR, "popup.html");
const POPUP_JS_PATH = path.join(POPUP_DIR, "popup.js");

async function flushPromises(turns = 8) {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

class FakeElement {
  constructor(tagName = "div", id = "") {
    this.tagName = String(tagName).toUpperCase();
    this.id = id;
    this.className = "";
    this.textContent = "";
    this.value = "";
    this.hidden = false;
    this.disabled = false;
    this.open = false;
    this.selected = false;
    this.type = "";
    this.title = "";
    this.scrollTop = 0;
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = new Map();
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  get lastChild() {
    return this.children[this.children.length - 1] ?? null;
  }

  appendChild(child) {
    if (!child) {
      return child;
    }
    if (child.tagName === "#DOCUMENT-FRAGMENT") {
      const items = [...child.children];
      child.children = [];
      for (const item of items) {
        this.appendChild(item);
      }
      return child;
    }
    if (child.parentNode && child.parentNode !== this) {
      child.parentNode.removeChild(child);
    } else if (child.parentNode === this) {
      this.removeChild(child);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  replaceChildren(...nodes) {
    for (const child of this.children) {
      child.parentNode = null;
    }
    this.children = [];
    for (const node of nodes) {
      this.appendChild(node);
    }
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === "id") {
      this.id = String(value);
    }
    if (name === "title") {
      this.title = String(value);
    }
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, []);
    }
    this.listeners.get(type).push(fn);
  }

  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (!list) {
      return;
    }
    const idx = list.indexOf(fn);
    if (idx !== -1) {
      list.splice(idx, 1);
    }
  }

  dispatchEvent(event) {
    const ev = event && typeof event === "object" ? event : { type: String(event) };
    if (!ev.target) {
      ev.target = this;
    }
    if (!ev.preventDefault) {
      ev.preventDefault = () => {};
    }
    if (!ev.stopPropagation) {
      ev.stopPropagation = () => {};
    }
    const list = this.listeners.get(ev.type) ?? [];
    for (const fn of [...list]) {
      fn.call(this, ev);
    }
  }

  click() {
    this.dispatchEvent({ type: "click" });
  }

  focus() {
    if (this._doc) {
      this._doc.activeElement = this;
    }
  }

  querySelectorAll(selector) {
    const out = [];
    const cls = selector.startsWith(".") ? selector.slice(1) : null;
    const walk = (node) => {
      for (const child of node.children) {
        if (cls && String(child.className || "").split(/\s+/).includes(cls)) {
          out.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return out;
  }
}

function createPopupEnv({
  url = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`,
  moveBeforeMode = "supported", // "supported" | "throw" | "absent"
  minimalDom = false,
  omitIds = [],
  storageInitial = {},
  authResponse = {
    ok: true,
    hasToken: true,
    webOrigin: HIS_WEB_ORIGIN,
    signer: { nhanVienId: 10, ten: "BS Test", isExpired: false },
  },
  coverSheetResponse = {
    ok: true,
    data: {
      signed: false,
      allSigned: false,
      coverSheet: { exists: true, signed: false, requiredLevels: 2 },
      mucB: { exists: true, signed: false },
      mucA: { exists: true, signed: false, editorUrl: `${HIS_WEB_ORIGIN}/editor/463` },
    },
  },
  referralResponse = {
    ok: true,
    data: {
      mode: "ra_vien",
      patientAddress: "12\u00a0Tràng\nThi,  Hoàn Kiếm, Hà Nội",
      forms: {
        P036: { exists: true, signed: false },
        P060: { exists: false, signed: false },
        P1324: { exists: true, signed: false },
        P025: { exists: true, signed: false, totalCount: 1, signedCount: 0 },
      },
      allFourSigned: false,
      signedFormsCount: 0,
      existingFormsCount: 3,
    },
  },
  rpcHandler = null,
} = {}) {
  const byId = new Map();
  const omitSet = new Set(omitIds);
  if (minimalDom) {
    omitSet.add("muc-a-slot-discharge");
    omitSet.add("muc-a-slot-consultation");
    omitSet.add("copy-address-live");
  }

  const doc = {
    activeElement: null,
    visibilityState: "visible",
    _listeners: new Map(),
    createElement(tag) {
      const el = new FakeElement(tag);
      el._doc = doc;
      return el;
    },
    createDocumentFragment() {
      const frag = new FakeElement("#document-fragment");
      frag._doc = doc;
      return frag;
    },
    getElementById(id) {
      return byId.get(id) ?? null;
    },
    querySelector(selector) {
      if (selector === '[role="tablist"]') {
        return byId.get("__tablist__") ?? null;
      }
      return null;
    },
    addEventListener(type, fn) {
      if (!doc._listeners.has(type)) {
        doc._listeners.set(type, []);
      }
      doc._listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = doc._listeners.get(type);
      if (!list) {
        return;
      }
      const idx = list.indexOf(fn);
      if (idx !== -1) {
        list.splice(idx, 1);
      }
    },
  };

  function make(id, tag = "div", hidden = false) {
    if (omitSet.has(id)) {
      return null;
    }
    const el = new FakeElement(tag, id);
    el._doc = doc;
    el.hidden = hidden;
    byId.set(id, el);
    return el;
  }

  const htmlIds = [
    ["origin-chip", "span", true],
    ["auth-error-banner", "div", true],
    ["auth-error-text", "span"],
    ["main-view", "div"],
    ["settings-toggle-btn", "button"],
    ["settings-section", "section", true],
    ["settings-back-btn", "button"],
    ["__tablist__", "div"],
    ["tab-discharge", "button"],
    ["tab-consultation", "button"],
    ["panel-discharge", "section"],
    ["panel-consultation", "section", true],
    ["case-lung-btn", "button"],
    ["case-co-btn", "button"],
    ["mode-ravien-btn", "button"],
    ["mode-chuyentuyen-btn", "button"],
    ["autofill-btn", "button"],
    ["autofill-status", "div", true],
    ["patient-address-value", "div"],
    ["copy-address-btn", "button"],
    ["copy-address-live", "span"],
    ["cover-sheet-section", "section"],
    ["cover-sheet-badge", "span"],
    ["cover-sheet-p478-badge", "span"],
    ["cover-sheet-mucb-badge", "span"],
    ["cover-sheet-signer", "div"],
    ["cover-sheet-sign-btn", "button"],
    ["cover-sheet-status", "div", true],
    ["muc-a-slot-discharge", "div"],
    ["muc-a-slot-consultation", "div"],
    ["muc-a-section", "section"],
    ["muc-a-badge", "span"],
    ["muc-a-check-btn", "button"],
    ["muc-a-info", "div"],
    ["muc-a-form-body", "div", true],
    ["muc-a-draft-status", "span", true],
    ["muc-a-clear-btn", "button", true],
    ["muc-a-ngoai-khoa-input", "textarea"],
    ["muc-a-reason-group", "div", true],
    ["muc-a-reason-mode", "span"],
    ["muc-a-reason-reset-btn", "button", true],
    ["muc-a-reason-counter", "span", true],
    ["muc-a-reason-input", "input"],
    ["muc-a-run-btn", "button", true],
    ["muc-a-open-btn", "button"],
    ["muc-a-action-status", "div", true],
    ["referral-section", "section"],
    ["referral-title", "span"],
    ["referral-badge", "span"],
    ["referral-p036-badge", "span"],
    ["referral-p060-badge", "span"],
    ["referral-p1324-badge", "span"],
    ["referral-p025-badge", "span"],
    ["referral-p054-badge", "span", true],
    ["referral-info", "div"],
    ["discharge-sign-btn", "button"],
    ["referral-sign-btn", "button", true],
    ["director-sign-group", "div"],
    ["director-sign-info", "div"],
    ["director-sign-btn", "button"],
    ["director-sign-status", "div", true],
    ["referral-status", "div", true],
    ["form-legend", "details"],
    ["form-legend-list", "div"],
    ["preop-prep-section", "section"],
    ["preop-stage-badge", "span"],
    ["preop-care-date-select", "select"],
    ["preop-case-lung-btn", "button"],
    ["preop-case-co-btn", "button"],
    ["preop-care-btn", "button"],
    ["preop-enema-btn", "button"],
    ["preop-medicine-btn", "button"],
    ["preop-cement-btn", "button"],
    ["preop-meal-date-select", "select"],
    ["preop-meal-btn", "button"],
    ["preop-status", "div", true],
    ["consult-autofill-btn", "button"],
    ["consult-autofill-status", "div", true],
    ["consult-extract-badge", "span"],
    ["consult-extract-check-btn", "button"],
    ["consult-extract-enqueue-btn", "button", true],
    ["consult-extract-info", "div"],
    ["consult-extract-sign-btn", "button"],
    ["consult-extract-status", "div", true],
    ["p205-l2-queue-panel", "div"],
    ["p205-l2-queue-badge", "span"],
    ["p205-l2-queue-clear-btn", "button", true],
    ["p205-l2-queue-list", "div"],
    ["p205-l2-batch-btn", "button"],
    ["p205-l2-batch-status", "div", true],
    ["setting-case-lung", "button"],
    ["setting-case-co", "button"],
    ["setting-mode-ravien", "button"],
    ["setting-mode-chuyentuyen", "button"],
    ["reload-staff-btn", "button"],
    ["staff-status", "div"],
    ["copy-dept-head-btn", "button"],
    ["clear-secretary-btn", "button"],
    ["settings-save-btn", "button"],
    ["settings-reset-btn", "button"],
    ["settings-save-status", "div", true],
    ["setting-dept-head-current", "div"],
    ["dept-head-search-input", "input"],
    ["dept-head-select", "select"],
    ["dept-head-code-input", "input"],
    ["dept-head-name-input", "input"],
    ["setting-director-current", "div"],
    ["director-search-input", "input"],
    ["director-select", "select"],
    ["director-code-input", "input"],
    ["director-name-input", "input"],
    ["setting-chair-current", "div"],
    ["chair-search-input", "input"],
    ["chair-select", "select"],
    ["chair-code-input", "input"],
    ["chair-name-input", "input"],
    ["setting-surgeon-current", "div"],
    ["surgeon-search-input", "input"],
    ["surgeon-select", "select"],
    ["surgeon-code-input", "input"],
    ["surgeon-name-input", "input"],
    ["setting-secretary-current", "div"],
    ["secretary-search-input", "input"],
    ["secretary-select", "select"],
    ["secretary-code-input", "input"],
    ["secretary-name-input", "input"],
  ];

  for (const [id, tag, hidden] of htmlIds) {
    make(id, tag, Boolean(hidden));
  }

  const copyBtn = byId.get("copy-address-btn");
  if (copyBtn) {
    copyBtn.textContent = ADDRESS_COPY_BUTTON_LABEL;
    copyBtn.className = "address-copy-btn";
  }

  const slotDischarge = byId.get("muc-a-slot-discharge");
  const slotConsultation = byId.get("muc-a-slot-consultation");
  const mucASection = byId.get("muc-a-section");
  const panelConsultation = byId.get("panel-consultation");
  const panelDischarge = byId.get("panel-discharge");
  if (slotDischarge && panelDischarge) {
    panelDischarge.appendChild(slotDischarge);
  }
  if (slotConsultation && mucASection && panelConsultation) {
    panelConsultation.appendChild(slotConsultation);
    slotConsultation.appendChild(mucASection);
  }

  const slotStats = {
    moveBeforeCalls: 0,
    appendChildCalls: 0,
    moveBeforeErrors: 0,
  };

  for (const slot of [slotDischarge, slotConsultation].filter(Boolean)) {
    const origAppend = slot.appendChild.bind(slot);
    slot.appendChild = (node) => {
      slotStats.appendChildCalls += 1;
      return origAppend(node);
    };
    if (moveBeforeMode === "supported") {
      slot.moveBefore = (node, refNode) => {
        slotStats.moveBeforeCalls += 1;
        assert.equal(refNode, null);
        return origAppend(node);
      };
    } else if (moveBeforeMode === "throw") {
      slot.moveBefore = () => {
        slotStats.moveBeforeCalls += 1;
        slotStats.moveBeforeErrors += 1;
        const err = new Error("HierarchyRequestError");
        err.name = "HierarchyRequestError";
        throw err;
      };
    }
  }

  const winListeners = new Map();
  const win = {
    isSecureContext: true,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) {
        winListeners.set(type, []);
      }
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) {
        return;
      }
      const idx = list.indexOf(fn);
      if (idx !== -1) {
        list.splice(idx, 1);
      }
    },
    dispatchEvent(event) {
      const ev = typeof event === "string" ? { type: event } : event;
      for (const fn of [...(winListeners.get(ev.type) ?? [])]) {
        fn(ev);
      }
    },
  };

  const copiedTexts = [];
  const nav = {
    clipboard: {
      async writeText(text) {
        copiedTexts.push(text);
      },
    },
  };

  const storageData = { ...storageInitial };
  const storageGetCalls = [];
  const storage = {
    async get(keys) {
      storageGetCalls.push(Array.isArray(keys) ? [...keys] : keys);
      if (keys == null) {
        return { ...storageData };
      }
      const out = {};
      const keyList = Array.isArray(keys) ? keys : [keys];
      for (const k of keyList) {
        if (k in storageData) {
          out[k] = storageData[k];
        }
      }
      return out;
    },
    async set(items) {
      Object.assign(storageData, items);
    },
  };

  const storageChangeListeners = [];
  const storageOnChanged = {
    addListener(fn) {
      storageChangeListeners.push(fn);
    },
    removeListener(fn) {
      const idx = storageChangeListeners.indexOf(fn);
      if (idx !== -1) {
        storageChangeListeners.splice(idx, 1);
      }
    },
  };

  const rpcCalls = [];
  const runtime = {
    id: "test-ext-id",
    lastError: null,
    onMessage: { addListener() {}, removeListener() {} },
    async sendMessage(message) {
      rpcCalls.push(message);
      if (rpcHandler) {
        const handled = await rpcHandler(message);
        if (handled !== undefined) {
          return handled;
        }
      }
      switch (message?.type) {
        case MESSAGE_TYPES.GET_AUTH_STATUS:
          return authResponse;
        case MESSAGE_TYPES.GET_COVER_SHEET_STATUS:
          return coverSheetResponse;
        case MESSAGE_TYPES.GET_REFERRAL_STATUS:
          return referralResponse;
        case MESSAGE_TYPES.GET_CONSULTATION_STATUS:
          return {
            ok: true,
            data: {
              hasConsultations: false,
              hasUnsignedExtract: false,
              allSigned: false,
              targetConsultation: null,
              latestConsultation: null,
            },
          };
        case MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE:
          return { ok: true, pipelineState: { stage: "idle" } };
        case MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE:
          return { ok: true, data: { queue: [], batchState: null, recovered: false } };
        default:
          return { ok: true, data: {} };
      }
    },
  };

  const tabs = {
    async query() {
      return [{ id: 101, url }];
    },
    async sendMessage() {
      return { ok: true };
    },
    async create() {
      return {};
    },
  };

  const countMucADraftReads = () =>
    storageGetCalls.filter((keys) =>
      Array.isArray(keys)
        ? keys.includes(STORAGE_KEYS.MUC_A_DRAFTS)
        : keys === STORAGE_KEYS.MUC_A_DRAFTS
    ).length;

  const countRpc = (type) => rpcCalls.filter((m) => m?.type === type).length;

  return {
    doc,
    win,
    nav,
    runtime,
    tabs,
    storage,
    storageData,
    storageOnChanged,
    slotStats,
    copiedTexts,
    rpcCalls,
    countMucADraftReads,
    countRpc,
  };
}

describe("v5.17 Phase 02 — Dual-Tab Mục A Reparenting & Address Prompt Popup Wiring", () => {
  it("reparents single #muc-a-section via moveBefore(), falls back cleanly on HierarchyRequestError and when moveBefore is absent", async () => {
    // 1. moveBefore supported
    const env1 = createPopupEnv({ moveBeforeMode: "supported" });
    const api1 = await initPopupApp(env1);
    await flushPromises();
    const mucA1 = env1.doc.getElementById("muc-a-section");
    assert.equal(api1.getMucAMountSlot(), "muc-a-slot-discharge");
    assert.equal(mucA1.parentNode.id, "muc-a-slot-discharge");
    assert.ok(env1.slotStats.moveBeforeCalls >= 1);
    assert.equal(env1.slotStats.appendChildCalls, 0);

    // 2. moveBefore throws HierarchyRequestError -> fallback to appendChild
    const env2 = createPopupEnv({ moveBeforeMode: "throw" });
    const api2 = await initPopupApp(env2);
    await flushPromises();
    assert.equal(api2.getMucAMountSlot(), "muc-a-slot-discharge");
    assert.ok(env2.slotStats.moveBeforeErrors >= 1);
    assert.ok(env2.slotStats.appendChildCalls >= 1);

    // 3. moveBefore absent -> fallback to appendChild
    const env3 = createPopupEnv({ moveBeforeMode: "absent" });
    const api3 = await initPopupApp(env3);
    await flushPromises();
    assert.equal(api3.getMucAMountSlot(), "muc-a-slot-discharge");
    assert.equal(env3.slotStats.moveBeforeCalls, 0);
    assert.ok(env3.slotStats.appendChildCalls >= 1);
  });

  it("preserves exact DOM node identity, typed input, and reason override across Tab 1 -> Tab 2 -> Tab 1 with zero duplicate HTTP/storage reads", async () => {
    const env = createPopupEnv({ moveBeforeMode: "supported" });
    const api = await initPopupApp(env);
    await flushPromises();

    const mucA = env.doc.getElementById("muc-a-section");
    const nkInput = env.doc.getElementById("muc-a-ngoai-khoa-input");
    const reasonInput = env.doc.getElementById("muc-a-reason-input");
    assert.equal(api.getMucAMountSlot(), "muc-a-slot-discharge");
    assert.equal(env.countRpc(MESSAGE_TYPES.GET_COVER_SHEET_STATUS), 1);
    assert.equal(env.countMucADraftReads(), 1);

    nkInput.value = "Đau vùng thắt lưng, lan xuống chân trái";
    nkInput.dispatchEvent({ type: "input" });
    reasonInput.value = "Đau thắt lưng cấp";
    reasonInput.dispatchEvent({ type: "input" });

    // Tab 1 -> Tab 2
    api.setActiveTab("consultation", { userInitiated: true });
    await flushPromises();
    assert.equal(api.getMucAMountSlot(), "muc-a-slot-consultation");
    assert.equal(env.doc.getElementById("muc-a-section"), mucA);
    assert.equal(nkInput.value, "Đau vùng thắt lưng, lan xuống chân trái");
    assert.equal(reasonInput.value, "Đau thắt lưng cấp");
    assert.equal(env.countRpc(MESSAGE_TYPES.GET_COVER_SHEET_STATUS), 1);
    assert.equal(env.countMucADraftReads(), 1);

    // Tab 2 -> Tab 1
    api.setActiveTab("discharge", { userInitiated: true });
    await flushPromises();
    assert.equal(api.getMucAMountSlot(), "muc-a-slot-discharge");
    assert.equal(env.doc.getElementById("muc-a-section"), mucA);
    assert.equal(nkInput.value, "Đau vùng thắt lưng, lan xuống chân trái");
    assert.equal(reasonInput.value, "Đau thắt lưng cấp");
    assert.equal(env.countRpc(MESSAGE_TYPES.GET_COVER_SHEET_STATUS), 1);
    assert.equal(env.countMucADraftReads(), 1);
  });

  it("enforces smart Tab 1 Mục A draft hydration matrix and hides Mục A on clinic_consultation routes", async () => {
    // Signed P123 -> 0 draft reads on Tab 1
    const envSigned = createPopupEnv({
      coverSheetResponse: {
        ok: true,
        data: {
          signed: true,
          allSigned: true,
          coverSheet: { exists: true, signed: true },
          mucB: { exists: true, signed: true },
          mucA: { exists: true, signed: true },
        },
      },
    });
    await initPopupApp(envSigned);
    await flushPromises();
    assert.equal(envSigned.countMucADraftReads(), 0);
    assert.match(envSigned.doc.getElementById("muc-a-section").className, /\bis-signed-compact\b/);

    // Absent P123 -> 0 draft reads
    const envAbsent = createPopupEnv({
      coverSheetResponse: {
        ok: true,
        data: {
          signed: false,
          allSigned: false,
          coverSheet: { exists: true, signed: false },
          mucA: { exists: false, signed: false },
        },
      },
    });
    await initPopupApp(envAbsent);
    await flushPromises();
    assert.equal(envAbsent.countMucADraftReads(), 0);

    // Unauthenticated -> 0 draft reads
    const envNoAuth = createPopupEnv({
      authResponse: { ok: false, hasToken: false, webOrigin: HIS_WEB_ORIGIN },
    });
    await initPopupApp(envNoAuth);
    await flushPromises();
    assert.equal(envNoAuth.countMucADraftReads(), 0);

    // Clinic consultation -> 0 draft reads and #muc-a-section hidden
    const envClinic = createPopupEnv({
      url: `${HIS_WEB_ORIGIN}/kham-benh/10/20/609248/260001?tab=hoi-chan`,
    });
    const apiClinic = await initPopupApp(envClinic);
    await flushPromises();
    assert.equal(envClinic.countMucADraftReads(), 0);
    assert.equal(envClinic.doc.getElementById("muc-a-section").hidden, true);
    assert.equal(apiClinic.getMucAMountSlot(), "muc-a-slot-consultation");
  });

  it("copies exact 2025 63-province address lookup prompt, updates live feedback, resets after 1500ms, and clears timer on pagehide without mutating button text", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });

    const env = createPopupEnv({
      referralResponse: {
        ok: true,
        data: {
          mode: "ra_vien",
          patientAddress: "12\u00a0Tràng\nThi,  <b>Hoàn Kiếm</b>, Hà Nội",
          forms: {
            P036: { exists: true, signed: false },
            P060: { exists: false, signed: false },
            P1324: { exists: false, signed: false },
            P025: { exists: false, signed: false },
          },
          allFourSigned: false,
        },
      },
    });
    await initPopupApp(env);
    await flushPromises();

    const copyBtn = env.doc.getElementById("copy-address-btn");
    const liveEl = env.doc.getElementById("copy-address-live");
    assert.equal(copyBtn.disabled, false);

    copyBtn.click();
    await flushPromises();
    assert.equal(
      env.copiedTexts[0],
      `${PATIENT_ADDRESS_LOOKUP_PROMPT_PREFIX}12 Tràng Thi, <b>Hoàn Kiếm</b>, Hà Nội`
    );
    assert.equal(copyBtn.textContent, ADDRESS_COPY_FEEDBACK_LABEL);
    assert.equal(copyBtn.className, "address-copy-btn is-copied");
    assert.equal(liveEl.textContent, "Đã copy prompt tra cứu địa chỉ bệnh nhân");

    t.mock.timers.tick(1499);
    assert.equal(copyBtn.textContent, ADDRESS_COPY_FEEDBACK_LABEL);
    t.mock.timers.tick(1);
    assert.equal(copyBtn.textContent, ADDRESS_COPY_BUTTON_LABEL);
    assert.equal(copyBtn.className, "address-copy-btn");
    assert.equal(liveEl.textContent, "");

    // Re-click then pagehide: clear liveEl + timer without mutating copyBtn.textContent
    copyBtn.click();
    await flushPromises();
    assert.equal(copyBtn.textContent, ADDRESS_COPY_FEEDBACK_LABEL);
    env.win.dispatchEvent({ type: "pagehide" });
    assert.equal(liveEl.textContent, "");
    t.mock.timers.tick(1500);
    assert.equal(copyBtn.textContent, ADDRESS_COPY_FEEDBACK_LABEL);

    // Empty address keeps copy button disabled
    const envEmpty = createPopupEnv({
      referralResponse: {
        ok: true,
        data: { mode: "ra_vien", patientAddress: "", forms: {} },
      },
    });
    await initPopupApp(envEmpty);
    await flushPromises();
    assert.equal(envEmpty.doc.getElementById("copy-address-btn").disabled, true);
  });

  it("toggles aria-busy during async actions and tracks Settings is-dirty indicator including reset when already at defaults", async () => {
    let resolveSign;
    const env = createPopupEnv({
      storageInitial: {
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
      },
      rpcHandler(message) {
        if (message?.type === MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER) {
          return new Promise((resolve) => {
            resolveSign = resolve;
          });
        }
        return undefined;
      },
    });
    const api = await initPopupApp(env);
    await flushPromises();

    // aria-busy on cover sheet sign button
    const coverBtn = env.doc.getElementById("cover-sheet-sign-btn");
    coverBtn.click();
    assert.equal(coverBtn.getAttribute("aria-busy"), "true");
    resolveSign({ ok: true, data: { signed: true, allSigned: true } });
    await flushPromises();
    assert.equal(coverBtn.getAttribute("aria-busy"), "false");

    // Settings dirty indicator & reset while savedSettings === DEFAULT_DISCHARGE_SETTINGS
    const settingsToggleBtn = env.doc.getElementById("settings-toggle-btn");
    const saveBtn = env.doc.getElementById("settings-save-btn");
    const resetBtn = env.doc.getElementById("settings-reset-btn");
    const deptCodeInput = env.doc.getElementById("dept-head-code-input");

    settingsToggleBtn.click();
    await flushPromises();
    assert.equal(saveBtn.className, "btn btn-primary");
    assert.equal(saveBtn.textContent, "Lưu cài đặt");

    deptCodeInput.value = "VD99999";
    deptCodeInput.dispatchEvent({ type: "input" });
    assert.equal(saveBtn.className, "btn btn-primary is-dirty");
    assert.equal(saveBtn.textContent, "Lưu cài đặt •");

    // Reset while savedSettings already equals DEFAULT_DISCHARGE_SETTINGS
    resetBtn.click();
    await flushPromises();
    assert.equal(deptCodeInput.value, DEFAULT_DISCHARGE_SETTINGS.departmentHeadCode);
    assert.equal(saveBtn.className, "btn btn-primary");
    assert.equal(saveBtn.textContent, "Lưu cài đặt");

    // Edit and save clears dirty state
    deptCodeInput.value = "VD88888";
    deptCodeInput.dispatchEvent({ type: "input" });
    assert.equal(saveBtn.className, "btn btn-primary is-dirty");
    saveBtn.click();
    await flushPromises();
    assert.equal(saveBtn.className, "btn btn-primary");
    assert.equal(saveBtn.textContent, "Lưu cài đặt");
    assert.equal(api.getStaffPickers().departmentHead.getCode(), "VD88888");
  });

  it("handles minimal-DOM stubs cleanly and passes popup.html / popup.js static audits", async () => {
    const envMin = createPopupEnv({ minimalDom: true });
    const apiMin = await initPopupApp(envMin);
    await flushPromises();
    assert.equal(apiMin.getActiveTab(), "discharge");

    const html = fs.readFileSync(POPUP_HTML_PATH, "utf8");
    const js = fs.readFileSync(POPUP_JS_PATH, "utf8");

    // Zero duplicate IDs in popup.html
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    const seen = new Set();
    const dupes = [];
    for (const id of ids) {
      if (seen.has(id)) {
        dupes.push(id);
      }
      seen.add(id);
    }
    assert.deepEqual(dupes, [], `Duplicate IDs found in popup.html: ${dupes.join(", ")}`);

    // Slot placement invariants
    const coverEnd = html.indexOf("</section>", html.indexOf('id="cover-sheet-section"'));
    const slotDischargeIdx = html.indexOf('id="muc-a-slot-discharge"');
    const referralIdx = html.indexOf('id="referral-section"');
    assert.ok(coverEnd < slotDischargeIdx && slotDischargeIdx < referralIdx);

    const slotConsultIdx = html.indexOf('id="muc-a-slot-consultation"');
    const mucAIdx = html.indexOf('id="muc-a-section"');
    const extractIdx = html.indexOf('id="consultation-extract-section"');
    assert.ok(slotConsultIdx < mucAIdx && mucAIdx < extractIdx);

    // Static sub-badge tooltips
    for (const badgeId of [
      "cover-sheet-p478-badge",
      "cover-sheet-mucb-badge",
      "referral-p036-badge",
      "referral-p060-badge",
      "referral-p1324-badge",
      "referral-p025-badge",
      "referral-p054-badge",
    ]) {
      const re = new RegExp(`id="${badgeId}"[^>]*title="[^"]+"`);
      assert.match(html, re, `Missing initial title tooltip on #${badgeId}`);
    }

    // D2 button label
    assert.match(html, /id="copy-address-btn"[\s\S]*?>\s*Copy prompt\s*<\/button>/);

    // popup.js static security & module budget audit
    assert.doesNotMatch(js, /\.classList\b/);
    assert.doesNotMatch(js, /\.innerHTML\b/);

    const staticImports = [...js.matchAll(/^import\s[\s\S]*?\sfrom\s+["']([^"']+)["'];/gm)].map(
      (m) => m[1]
    );
    assert.ok(staticImports.length <= 6, `Expected <= 6 static imports, got ${staticImports.length}`);

    const totalBytes = [POPUP_JS_PATH, ...staticImports.map((rel) => path.resolve(POPUP_DIR, rel))].reduce(
      (sum, filePath) => sum + fs.statSync(filePath).size,
      0
    );
    assert.ok(
      totalBytes < 500 * 1024,
      `Expected popup.js static closure < 500 KB, got ${totalBytes} bytes`
    );
  });
});
