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
  MUC_A_DRAFT_MAX_ENTRIES,
  P205_L2_ITEM_STATUSES,
  PREOP_STAGES,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import { sortConsultationsLatestFirst } from "../src/shared/consultation-domain.js";
import {
  computeP205L2QueueDisplay,
  getP205L2BatchStateStorageKey,
  getP205L2QueueStorageKey,
} from "../src/shared/ui-helpers.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");

const POPUP_EL_IDS = [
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
  "case-lung-btn",
  "case-co-btn",
  "mode-ravien-btn",
  "mode-chuyentuyen-btn",
  "autofill-btn",
  "autofill-status",
  "patient-address-value",
  "copy-address-btn",
  "cover-sheet-badge",
  "cover-sheet-p478-badge",
  "cover-sheet-mucb-badge",
  "cover-sheet-signer",
  "cover-sheet-sign-btn",
  "cover-sheet-status",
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
  "director-sign-group",
  "director-sign-info",
  "director-sign-btn",
  "director-sign-status",
  "referral-status",
  "form-legend",
  "form-legend-list",
  "preop-prep-section",
  "preop-stage-badge",
  "preop-care-date-select",
  "preop-case-lung-btn",
  "preop-case-co-btn",
  "preop-care-btn",
  "preop-enema-btn",
  "preop-medicine-btn",
  "preop-cement-btn",
  "preop-meal-date-select",
  "preop-meal-btn",
  "preop-status",
  "consult-autofill-btn",
  "consult-autofill-status",
  "muc-a-section",
  "muc-a-badge",
  "muc-a-check-btn",
  "muc-a-info",
  "muc-a-form-body",
  "muc-a-draft-status",
  "muc-a-clear-btn",
  "muc-a-ngoai-khoa-input",
  "muc-a-reason-group",
  "muc-a-reason-mode",
  "muc-a-reason-reset-btn",
  "muc-a-reason-counter",
  "muc-a-reason-input",
  "muc-a-run-btn",
  "muc-a-open-btn",
  "muc-a-action-status",
  "consult-extract-badge",
  "consult-extract-check-btn",
  "consult-extract-enqueue-btn",
  "consult-extract-info",
  "consult-extract-sign-btn",
  "consult-extract-status",
  "p205-l2-queue-panel",
  "p205-l2-queue-badge",
  "p205-l2-queue-clear-btn",
  "p205-l2-queue-list",
  "p205-l2-batch-btn",
  "p205-l2-batch-status",
  "setting-case-lung",
  "setting-case-co",
  "setting-mode-ravien",
  "setting-mode-chuyentuyen",
  "reload-staff-btn",
  "staff-status",
  "copy-dept-head-btn",
  "clear-secretary-btn",
  "settings-save-btn",
  "settings-reset-btn",
  "settings-save-status",
];

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flushMicrotasks = async (cycles = 16) => {
  for (let i = 0; i < cycles; i += 1) {
    await Promise.resolve();
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
};

function createTrackedStorage(initial = {}, { setError = null } = {}) {
  const store = new Map(Object.entries(initial));
  const listeners = new Set();
  const getCalls = [];
  const setCalls = [];

  return {
    store,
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
      listenerCount() {
        return listeners.size;
      },
      emit(changes, areaName = "local") {
        for (const fn of [...listeners]) {
          fn(changes, areaName);
        }
      },
    },
    storage: {
      async get(keys) {
        getCalls.push(Array.isArray(keys) ? [...keys] : keys);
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
      set(items) {
        setCalls.push(items);
        if (setError) {
          return Promise.reject(setError);
        }
        const changes = {};
        for (const [k, v] of Object.entries(items ?? {})) {
          const oldValue = store.has(k) ? store.get(k) : undefined;
          store.set(k, v);
          changes[k] = { oldValue, newValue: v };
        }
        if (Object.keys(changes).length > 0) {
          for (const fn of [...listeners]) {
            fn(changes, "local");
          }
        }
        return Promise.resolve();
      },
    },
  };
}

function matchesSelector(el, selector) {
  const s = selector.trim();
  if (!s) return false;
  if (s.startsWith("#")) return el.id === s.slice(1);
  if (s.startsWith(".")) return String(el.className).split(/\s+/).includes(s.slice(1));
  const attrMatch = s.match(/^\[([^\]=]+)(?:="([^"]*)")?\]$/);
  if (attrMatch) {
    const val = el.getAttribute?.(attrMatch[1]);
    return attrMatch[2] !== undefined ? val === attrMatch[2] : val !== null && val !== undefined;
  }
  return el.tagName === s.toUpperCase();
}

function createPopupDomEnv({ omitIds = [] } = {}) {
  const omitted = new Set(omitIds);
  const elements = new Map();
  const winListeners = new Map();
  const docListeners = new Map();
  let visibilityState = "visible";
  let activeElement = null;
  let createElementCount = 0;

  function createEl(tagName, id = "") {
    const listeners = new Map();
    const attributes = new Map();
    const children = [];
    let parentNode = null;
    let text = "";
    let className = "";
    let value = "";
    let hidden = false;
    let disabled = false;
    let selected = false;
    let open = false;
    let type = "";
    let scrollTop = 0;

    const el = {
      tagName: String(tagName).toUpperCase(),
      nodeType: 1,
      style: {},
      title: "",
      id,
      get parentNode() {
        return parentNode;
      },
      set parentNode(p) {
        parentNode = p;
      },
      get scrollTop() {
        return scrollTop;
      },
      set scrollTop(v) {
        scrollTop = Number(v) || 0;
      },
      get type() {
        return type;
      },
      set type(v) {
        type = String(v ?? "");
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
        if (el.tagName === "SELECT") {
          for (const opt of children) {
            opt.selected = opt.value === value;
          }
        }
      },
      get children() {
        return children;
      },
      get firstChild() {
        return children[0] ?? null;
      },
      get textContent() {
        if (children.length === 0) {
          return text;
        }
        return text + children.map((c) => c.textContent).join("");
      },
      set textContent(v) {
        text = v == null ? "" : String(v);
        for (const child of children) {
          child.parentNode = null;
        }
        children.length = 0;
      },
      appendChild(child) {
        if (!child) return child;
        if (child.isFragment) {
          for (const sub of child.children) {
            sub.parentNode = el;
            children.push(sub);
          }
          return child;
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
      replaceChildren(...nodes) {
        for (const child of children) {
          child.parentNode = null;
        }
        children.length = 0;
        text = "";
        for (const node of nodes) {
          el.appendChild(node);
        }
      },
      setAttribute(name, val) {
        attributes.set(name, String(val));
        if (name === "id") el.id = String(val);
        if (name === "class") className = String(val);
      },
      getAttribute(name) {
        if (name === "id") return el.id || null;
        if (name === "class") return className || null;
        return attributes.has(name) ? attributes.get(name) : null;
      },
      closest(selector) {
        let cur = el;
        while (cur) {
          if (matchesSelector(cur, selector)) return cur;
          cur = cur.parentNode ?? null;
        }
        return null;
      },
      addEventListener(evtType, fn) {
        if (!listeners.has(evtType)) {
          listeners.set(evtType, new Set());
        }
        listeners.get(evtType).add(fn);
      },
      removeEventListener(evtType, fn) {
        listeners.get(evtType)?.delete(fn);
      },
      listenerCount(evtType) {
        return listeners.get(evtType)?.size ?? 0;
      },
      dispatchEvent(event) {
        const evt = typeof event === "string" ? { type: event } : { ...event };
        evt.target ??= el;
        evt.preventDefault ??= () => {};
        evt.stopPropagation ??= () => {};
        let cur = el;
        while (cur) {
          evt.currentTarget = cur;
          const set = cur === el ? listeners.get(evt.type) : cur._getListeners?.(evt.type);
          for (const fn of [...(set ?? [])]) {
            fn(evt);
          }
          cur = cur.parentNode ?? null;
        }
      },
      _getListeners(evtType) {
        return listeners.get(evtType);
      },
      click() {
        if (disabled) {
          return;
        }
        el.dispatchEvent({ type: "click", target: el });
      },
      focus() {
        activeElement = el;
      },
      querySelectorAll(sel) {
        const matches = [];
        const walk = (node) => {
          for (const child of node.children ?? []) {
            if (matchesSelector(child, sel)) {
              matches.push(child);
            }
            walk(child);
          }
        };
        walk(el);
        return matches;
      },
    };
    return el;
  }

  for (const id of POPUP_EL_IDS) {
    if (omitted.has(id)) {
      continue;
    }
    const tag = id.endsWith("-select")
      ? "select"
      : id === "form-legend"
        ? "details"
        : id.endsWith("-btn") ||
            id.startsWith("tab-") ||
            id.startsWith("setting-case-") ||
            id.startsWith("setting-mode-")
          ? "button"
          : "div";
    elements.set(id, createEl(tag, id));
  }
  if (elements.has("panel-consultation")) {
    elements.get("panel-consultation").hidden = true;
  }
  if (elements.has("settings-section")) {
    elements.get("settings-section").hidden = true;
  }
  if (elements.has("auth-error-banner")) {
    elements.get("auth-error-banner").hidden = true;
  }
  if (elements.has("consult-extract-enqueue-btn")) {
    elements.get("consult-extract-enqueue-btn").hidden = true;
  }

  const tabListEl = createEl("div", "tablist");

  const doc = {
    get visibilityState() {
      return visibilityState;
    },
    setVisibilityState(v) {
      visibilityState = v;
    },
    get activeElement() {
      return activeElement;
    },
    getElementById(id) {
      return elements.get(id) ?? null;
    },
    querySelector(selector) {
      if (selector === '[role="tablist"]') {
        return tabListEl;
      }
      return null;
    },
    createElement(tag) {
      createElementCount += 1;
      return createEl(tag);
    },
    createDocumentFragment() {
      const children = [];
      return {
        isFragment: true,
        children,
        appendChild(child) {
          children.push(child);
          return child;
        },
      };
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) {
        docListeners.set(type, new Set());
      }
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchDocEvent(event) {
      const evt = typeof event === "string" ? { type: event } : { ...event };
      for (const fn of [...(docListeners.get(evt.type) ?? [])]) {
        fn(evt);
      }
    },
    getListenerCount(type) {
      return docListeners.get(type)?.size ?? 0;
    },
    getCreateElementCount() {
      return createElementCount;
    },
    resetCreateElementCount() {
      createElementCount = 0;
    },
  };

  const win = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) {
        winListeners.set(type, new Set());
      }
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const evt = typeof event === "string" ? { type: event } : { ...event };
      for (const fn of [...(winListeners.get(evt.type) ?? [])]) {
        fn(evt);
      }
    },
    getListenerCount(type) {
      return winListeners.get(type)?.size ?? 0;
    },
  };

  return { doc, win, elements };
}

function extractStaticImports(filePath) {
  const source = readFileSync(filePath, "utf8");
  const imports = [];
  const staticImportRe =
    /(?:^|\n)\s*(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["'](\.[^"']+)["']/g;
  let match;
  while ((match = staticImportRe.exec(source)) !== null) {
    imports.push(resolve(dirname(filePath), match[1]));
  }
  return { source, imports };
}

function stripCommentsAndStrings(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g, " ");
}

describe("v5.15 Phase 01: Popup Hydration, Draft Persistence, P205 Queue List & Consultation Sort Fix", () => {
  it("1. PERF-005: Tab 1 startup issues 0 P205 queue RPCs & 0 MUC_A_DRAFTS reads (inpatient & unauthenticated), hydrates once on Tab 2 switch, and preserves clinic_consultation & minimal-DOM parity", async () => {
    // 1a. Inpatient Tab 1 startup -> switch to Tab 2 -> toggle back & forth
    const rpcCalls = [];
    const tracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
      [STORAGE_KEYS.MUC_A_DRAFTS]: {
        587722: { ngoaiKhoa: "Đau thắt lưng, lan chân", lyDoOverride: null, updatedAt: 1000 },
      },
    });
    const env = createPopupDomEnv();
    const now = Date.now();
    const queueItems = [
      {
        consultationId: "7001",
        patientId: "587722",
        patientName: "Nguyễn Văn A",
        status: P205_L2_ITEM_STATUSES.PENDING,
        addedAt: now - 1000,
        updatedAt: now - 500,
      },
    ];

    const popupApi = await initPopupApp({
      doc: env.doc,
      win: env.win,
      runtime: {
        id: "ext-1",
        onMessage: { addListener() {}, removeListener() {} },
        async sendMessage(msg) {
          rpcCalls.push(msg.type);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } };
          }
          if (msg.type === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE) {
            return {
              ok: true,
              data: { apiOrigin: HIS_API_ORIGIN, queue: queueItems, batchState: { running: false } },
            };
          }
          if (msg.type === MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE) {
            return { ok: true, pipelineState: { stage: PREOP_STAGES.IDLE, mealOrderedDates: [] } };
          }
          if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS) {
            return { ok: true, data: { hasConsultations: false } };
          }
          if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
            return { ok: true, data: { coverSheet: { signed: true }, mucA: { exists: true, signed: false } } };
          }
          return { ok: true, data: { mode: "ra_vien", forms: {} } };
        },
      },
      tabs: {
        async query() {
          return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
        },
      },
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
      searchDebounceMs: 0,
    });

    assert.equal(popupApi.getActiveTab(), "discharge");
    assert.equal(rpcCalls.includes(MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE), false);
    // v5.17 D1: Tab 1 mocks unsigned existing inpatient Mục A -> smart-hydrates MUC_A_DRAFTS once
    assert.equal(
      tracked.getCalls.filter((keys) => Array.isArray(keys) && keys.includes(STORAGE_KEYS.MUC_A_DRAFTS)).length,
      1,
      "Tab 1 startup smart-hydrates MUC_A_DRAFTS once for unsigned inpatient Mục A"
    );
    assert.equal(env.elements.get("p205-l2-queue-list").children.length, 0);
    assert.equal(env.elements.get("muc-a-ngoai-khoa-input").value, "Đau thắt lưng, lan chân");

    // Activate Tab 2 -> hydrates P205 queue, Preop, Consultation status (0 duplicate MUC_A_DRAFTS reads)
    env.elements.get("tab-consultation").click();
    await flushMicrotasks();

    assert.equal(
      rpcCalls.filter((t) => t === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE).length,
      1
    );
    assert.equal(
      rpcCalls.filter((t) => t === MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE).length,
      1
    );
    assert.equal(
      rpcCalls.filter((t) => t === MESSAGE_TYPES.GET_CONSULTATION_STATUS).length,
      1
    );
    assert.equal(
      tracked.getCalls.filter((keys) => Array.isArray(keys) && keys.includes(STORAGE_KEYS.MUC_A_DRAFTS)).length,
      1
    );
    assert.equal(env.elements.get("muc-a-ngoai-khoa-input").value, "Đau thắt lưng, lan chân");
    assert.equal(env.elements.get("p205-l2-queue-badge").textContent, "Chờ gán C2: 1");

    // Subsequent Tab 1 <-> Tab 2 toggles trigger 0 duplicate queue or Mục A draft reads
    const rpcCountAfterFirstSwitch = rpcCalls.length;
    const getCountAfterFirstSwitch = tracked.getCalls.length;
    env.elements.get("tab-discharge").click();
    env.elements.get("tab-consultation").click();
    await flushMicrotasks();
    assert.equal(rpcCalls.length, rpcCountAfterFirstSwitch);
    assert.equal(tracked.getCalls.length, getCountAfterFirstSwitch);
    env.win.dispatchEvent({ type: "pagehide" });

    // 1b. Unauthenticated / non-HIS Tab 1 startup -> 0 queue RPCs, 0 draft reads, and queue RPC still keeps auth disconnected on Tab 2
    const unauthRpcCalls = [];
    const unauthTracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const unauthEnv = createPopupDomEnv();
    await initPopupApp({
      doc: unauthEnv.doc,
      win: unauthEnv.win,
      runtime: {
        id: "ext-unauth",
        onMessage: { addListener() {}, removeListener() {} },
        async sendMessage(msg) {
          unauthRpcCalls.push(msg.type);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: false, signer: null };
          }
          if (msg.type === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE) {
            return {
              ok: true,
              data: { apiOrigin: HIS_API_ORIGIN, queue: queueItems, batchState: { running: false } },
            };
          }
          return { ok: true, data: {} };
        },
      },
      tabs: {
        async query() {
          return [{ id: 2, url: "https://example.com/other" }];
        },
      },
      storage: unauthTracked.storage,
      storageOnChanged: unauthTracked.storageOnChanged,
      searchDebounceMs: 0,
    });

    assert.deepEqual(unauthRpcCalls, [MESSAGE_TYPES.GET_AUTH_STATUS]);
    assert.equal(unauthTracked.getCalls.length, 1);

    unauthEnv.elements.get("tab-consultation").click();
    await flushMicrotasks();
    assert.deepEqual(unauthRpcCalls, [
      MESSAGE_TYPES.GET_AUTH_STATUS,
      MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE,
    ]);
    assert.equal(unauthEnv.elements.get("auth-error-banner").hidden, false);
    assert.equal(unauthEnv.elements.get("p205-l2-batch-btn").disabled, true);
    unauthEnv.win.dispatchEvent({ type: "pagehide" });

    // 1c. clinic_consultation route auto-opens Tab 2 and skips inpatient RPCs & Mục A drafts
    const clinicRpcs = [];
    const clinicTracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const clinicEnv = createPopupDomEnv();
    const clinicApi = await initPopupApp({
      doc: clinicEnv.doc,
      win: clinicEnv.win,
      runtime: {
        id: "ext-clinic",
        onMessage: { addListener() {}, removeListener() {} },
        async sendMessage(msg) {
          clinicRpcs.push(msg.type);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } };
          }
          if (msg.type === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE) {
            return { ok: true, data: { apiOrigin: HIS_API_ORIGIN, queue: [], batchState: { running: false } } };
          }
          return { ok: true, data: { hasConsultations: false } };
        },
      },
      tabs: {
        async query() {
          return [{ id: 3, url: `${HIS_WEB_ORIGIN}/kham-benh/2084/21076858/609248/2612120030?tab=0` }];
        },
      },
      storage: clinicTracked.storage,
      storageOnChanged: clinicTracked.storageOnChanged,
      searchDebounceMs: 0,
    });
    assert.equal(clinicApi.getActiveTab(), "consultation");
    assert.equal(clinicRpcs.includes(MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE), false);
    assert.equal(clinicRpcs.includes(MESSAGE_TYPES.GET_COVER_SHEET_STATUS), false);
    assert.equal(clinicRpcs.includes(MESSAGE_TYPES.GET_PATIENT_ADDRESS), false);
    assert.equal(
      clinicTracked.getCalls.some((k) => Array.isArray(k) && k.includes(STORAGE_KEYS.MUC_A_DRAFTS)),
      false
    );
    clinicEnv.win.dispatchEvent({ type: "pagehide" });

    // 1d. Minimal DOM parity (missing optional nodes) throws nothing
    const minEnv = createPopupDomEnv({
      omitIds: [
        "p205-l2-queue-panel",
        "p205-l2-queue-list",
        "p205-l2-batch-btn",
        "muc-a-ngoai-khoa-input",
        "preop-prep-section",
      ],
    });
    const minTracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    await initPopupApp({
      doc: minEnv.doc,
      win: minEnv.win,
      runtime: {
        id: "ext-min",
        onMessage: { addListener() {}, removeListener() {} },
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, signer: { isExpired: false } };
          }
          return { ok: true, data: {} };
        },
      },
      tabs: {
        async query() {
          return [{ id: 4, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
        },
      },
      storage: minTracked.storage,
      storageOnChanged: minTracked.storageOnChanged,
      searchDebounceMs: 0,
    });
    minEnv.elements.get("tab-consultation").click();
    await flushMicrotasks();
    minEnv.win.dispatchEvent({ type: "pagehide" });
  });

  it("2. PERF-005: Rapid Tab 1 -> Tab 2 switch while Tab 1 RPCs are unresolved immediately triggers Tab 2 hydration", async () => {
    const coverDeferred = createDeferred();
    const referralDeferred = createDeferred();
    const rpcCalls = [];
    const tracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
      [STORAGE_KEYS.MUC_A_DRAFTS]: {
        587722: { ngoaiKhoa: "Nháp chưa hết phiên", lyDoOverride: null, updatedAt: 500 },
      },
    });
    const env = createPopupDomEnv();

    let initResolved = false;
    const initPromise = initPopupApp({
      doc: env.doc,
      win: env.win,
      runtime: {
        id: "ext-rapid",
        onMessage: { addListener() {}, removeListener() {} },
        sendMessage(msg) {
          rpcCalls.push(msg.type);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return Promise.resolve({
              ok: true,
              hasToken: true,
              webOrigin: HIS_WEB_ORIGIN,
              signer: { isExpired: false },
            });
          }
          if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
            return coverDeferred.promise;
          }
          if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
            return referralDeferred.promise;
          }
          if (msg.type === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE) {
            return Promise.resolve({
              ok: true,
              data: { apiOrigin: HIS_API_ORIGIN, queue: [], batchState: { running: false } },
            });
          }
          if (msg.type === MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE) {
            return Promise.resolve({
              ok: true,
              pipelineState: { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: 333, mealOrderedDates: [] },
            });
          }
          if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS) {
            return Promise.resolve({
              ok: true,
              data: { hasConsultations: true, hasUnsignedExtract: true, targetConsultation: { id: 444 } },
            });
          }
          return Promise.resolve({ ok: true, data: {} });
        },
      },
      tabs: {
        async query() {
          return [{ id: 5, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
        },
      },
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
      searchDebounceMs: 0,
    }).then((api) => {
      initResolved = true;
      return api;
    });

    await flushMicrotasks();
    // Tab 1 RPCs are in flight so initPromise has NOT settled yet
    assert.equal(initResolved, false);
    assert.deepEqual(rpcCalls, [
      MESSAGE_TYPES.GET_AUTH_STATUS,
      MESSAGE_TYPES.GET_COVER_SHEET_STATUS,
      MESSAGE_TYPES.GET_REFERRAL_STATUS,
    ]);

    // User switches to Tab 2 BEFORE Tab 1 RPCs resolve
    env.elements.get("tab-consultation").click();
    await flushMicrotasks();

    assert.equal(initResolved, false);
    assert.ok(rpcCalls.includes(MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE));
    assert.ok(rpcCalls.includes(MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE));
    assert.ok(rpcCalls.includes(MESSAGE_TYPES.GET_CONSULTATION_STATUS));
    assert.ok(
      tracked.getCalls.some((k) => Array.isArray(k) && k.includes(STORAGE_KEYS.MUC_A_DRAFTS))
    );
    assert.equal(env.elements.get("muc-a-ngoai-khoa-input").value, "Nháp chưa hết phiên");
    assert.equal(env.elements.get("preop-stage-badge").textContent, "Bước 2/3: Chờ Thụt tháo");
    assert.equal(env.elements.get("consult-extract-badge").textContent, "Chưa gán ký");

    // Settle Tab 1 RPCs afterward
    coverDeferred.resolve({ ok: true, data: { coverSheet: { signed: true }, mucA: { exists: true, signed: false } } });
    referralDeferred.resolve({ ok: true, data: { mode: "ra_vien", forms: {} } });
    await flushMicrotasks();
    await initPromise;
    assert.equal(initResolved, true);
    env.win.dispatchEvent({ type: "pagehide" });
  });

  it("3. PERF-009: Tab 2 inpatient startup dispatches GET_PATIENT_ADDRESS concurrently before slower Tab 2 RPCs resolve, preserving race/auth guards", async () => {
    const preopDeferred = createDeferred();
    const consultDeferred = createDeferred();
    const coverDeferred = createDeferred();
    const addrDeferred = createDeferred();
    const queueDeferred = createDeferred();
    const rpcCalls = [];

    const tracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const env = createPopupDomEnv();

    let initResolved = false;
    const initPromise = initPopupApp({
      doc: env.doc,
      win: env.win,
      runtime: {
        id: "ext-addr",
        onMessage: { addListener() {}, removeListener() {} },
        sendMessage(msg) {
          rpcCalls.push(msg.type);
          switch (msg.type) {
            case MESSAGE_TYPES.GET_AUTH_STATUS:
              return Promise.resolve({
                ok: true,
                hasToken: true,
                webOrigin: HIS_WEB_ORIGIN,
                signer: { isExpired: false },
              });
            case MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE:
              return queueDeferred.promise;
            case MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE:
              return preopDeferred.promise;
            case MESSAGE_TYPES.GET_CONSULTATION_STATUS:
              return consultDeferred.promise;
            case MESSAGE_TYPES.GET_COVER_SHEET_STATUS:
              return coverDeferred.promise;
            case MESSAGE_TYPES.GET_PATIENT_ADDRESS:
              return addrDeferred.promise;
            default:
              return Promise.resolve({ ok: true, data: {} });
          }
        },
      },
      tabs: {
        async query() {
          return [
            {
              id: 6,
              url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi/587722`,
            },
          ];
        },
      },
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
      searchDebounceMs: 0,
    }).then((api) => {
      initResolved = true;
      return api;
    });

    await flushMicrotasks();

    // GET_PATIENT_ADDRESS was launched in the initial Tab 2 wave BEFORE any Tab 2 RPC resolved!
    assert.equal(initResolved, false);
    assert.ok(rpcCalls.includes(MESSAGE_TYPES.GET_PATIENT_ADDRESS));
    assert.ok(rpcCalls.includes(MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE));
    assert.ok(rpcCalls.includes(MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE));
    assert.ok(rpcCalls.includes(MESSAGE_TYPES.GET_CONSULTATION_STATUS));
    assert.ok(rpcCalls.includes(MESSAGE_TYPES.GET_COVER_SHEET_STATUS));

    // Address resolves faster than slow Tab 2 RPCs -> UI updates immediately
    addrDeferred.resolve({
      ok: true,
      data: { patientId: "587722", patientAddress: "  45  Phố Huế,  Hà Nội  " },
    });
    await flushMicrotasks();
    assert.equal(env.elements.get("patient-address-value").textContent, "45 Phố Huế, Hà Nội");
    assert.equal(env.elements.get("copy-address-btn").disabled, false);

    // Finish remaining Tab 2 RPCs
    queueDeferred.resolve({ ok: true, data: { apiOrigin: HIS_API_ORIGIN, queue: [], batchState: { running: false } } });
    preopDeferred.resolve({ ok: true, pipelineState: { stage: PREOP_STAGES.IDLE, mealOrderedDates: [] } });
    consultDeferred.resolve({ ok: true, data: { hasConsultations: false } });
    coverDeferred.resolve({ ok: true, data: { coverSheet: { signed: true }, mucA: { exists: true, signed: true } } });
    await initPromise;
    assert.equal(initResolved, true);
    env.win.dispatchEvent({ type: "pagehide" });

    // 3b. UNAUTHORIZED from GET_PATIENT_ADDRESS disconnects auth cleanly
    const envAuth = createPopupDomEnv();
    const trackedAuth = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    await initPopupApp({
      doc: envAuth.doc,
      win: envAuth.win,
      runtime: {
        id: "ext-addr-401",
        onMessage: { addListener() {}, removeListener() {} },
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } };
          }
          if (msg.type === MESSAGE_TYPES.GET_PATIENT_ADDRESS) {
            return { ok: false, code: "UNAUTHORIZED", message: "401" };
          }
          return { ok: true, data: { apiOrigin: HIS_API_ORIGIN, queue: [], batchState: { running: false } } };
        },
      },
      tabs: {
        async query() {
          return [
            {
              id: 7,
              url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi/587722`,
            },
          ];
        },
      },
      storage: trackedAuth.storage,
      storageOnChanged: trackedAuth.storageOnChanged,
      searchDebounceMs: 0,
    });
    assert.equal(envAuth.elements.get("auth-error-banner").hidden, false);
    envAuth.win.dispatchEvent({ type: "pagehide" });
  });

  it("4. PERF-028: Synchronous zero-await Mục A teardown flush (visibilitychange & pagehide), external storage.onChanged LRU-50 cache sync, rejecting set tolerance, and early cleanedUp abort after GET_AUTH_STATUS", async (t) => {
    // 4a. Synchronous teardown flush + external storage.onChanged LRU-50 sync
    t.mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const preloadedDrafts = {};
      for (let i = 1; i <= 50; i += 1) {
        preloadedDrafts[String(100000 + i)] = {
          ngoaiKhoa: `Draft ${i}`,
          lyDoOverride: null,
          updatedAt: i * 10,
        };
      }
      const tracked = createTrackedStorage({
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
        [STORAGE_KEYS.MUC_A_DRAFTS]: preloadedDrafts,
      });
      const env = createPopupDomEnv();
      const rpcCalls = [];

      await initPopupApp({
        doc: env.doc,
        win: env.win,
        runtime: {
          id: "ext-draft",
          onMessage: { addListener() {}, removeListener() {} },
          async sendMessage(msg) {
            rpcCalls.push(msg.type);
            if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
              return { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } };
            }
            if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
              return { ok: true, data: { mucA: { exists: true, signed: false } } };
            }
            return { ok: true, data: { apiOrigin: HIS_API_ORIGIN, queue: [], batchState: { running: false } } };
          },
        },
        tabs: {
          async query() {
            return [
              {
                id: 8,
                url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi/603797`,
              },
            ];
          },
        },
        storage: tracked.storage,
        storageOnChanged: tracked.storageOnChanged,
        searchDebounceMs: 0,
      });
      for (let i = 0; i < 16; i += 1) {
        await Promise.resolve();
      }

      // External storage.onChanged arrives with another patient + unsafe __proto__ key
      const externalPayload = JSON.parse(
        JSON.stringify({
          ...preloadedDrafts,
          "999001": { ngoaiKhoa: "External synced draft", lyDoOverride: null, updatedAt: 9000 },
          __proto__: { ngoaiKhoa: "Polluted", lyDoOverride: null, updatedAt: 99999 },
        })
      );
      tracked.storageOnChanged.emit(
        {
          [STORAGE_KEYS.MUC_A_DRAFTS]: { newValue: externalPayload },
        },
        "local"
      );

      const nkInput = env.elements.get("muc-a-ngoai-khoa-input");
      nkInput.value = "Đau cột sống cổ, tê tay phải";
      nkInput.dispatchEvent({ type: "input" });

      const getsBeforeHide = tracked.getCalls.length;
      const setsBeforeHide = tracked.setCalls.length;
      const rpcsBeforeHide = rpcCalls.length;

      // visibilitychange -> hidden must dispatch storage.set SYNCHRONOUSLY before any microtask, with 0 storage.get & 0 runtime RPCs
      env.doc.setVisibilityState("hidden");
      env.doc.dispatchDocEvent("visibilitychange");

      assert.equal(tracked.getCalls.length, getsBeforeHide, "Must NOT call storage.get on teardown flush");
      assert.equal(tracked.setCalls.length, setsBeforeHide + 1, "Must call storage.set synchronously");
      assert.equal(rpcCalls.length, rpcsBeforeHide, "Must NOT add Service Worker relay RPC");

      const afterVisMap = tracked.store.get(STORAGE_KEYS.MUC_A_DRAFTS);
      assert.equal(afterVisMap["603797"].ngoaiKhoa, "Đau cột sống cổ, tê tay phải");
      assert.equal(afterVisMap["999001"].ngoaiKhoa, "External synced draft");
      assert.equal(Object.hasOwn(afterVisMap, "__proto__"), false);
      assert.ok(Object.keys(afterVisMap).length <= MUC_A_DRAFT_MAX_ENTRIES);

      // Edit again inside debounce window and trigger pagehide -> synchronous zero-await flush
      nkInput.value = "Synchronous pagehide edit";
      nkInput.dispatchEvent({ type: "input" });
      const getsBeforePagehide = tracked.getCalls.length;
      const setsBeforePagehide = tracked.setCalls.length;
      env.win.dispatchEvent({ type: "pagehide" });

      assert.equal(tracked.getCalls.length, getsBeforePagehide);
      assert.equal(tracked.setCalls.length, setsBeforePagehide + 1);
      assert.equal(
        tracked.store.get(STORAGE_KEYS.MUC_A_DRAFTS)["603797"].ngoaiKhoa,
        "Synchronous pagehide edit"
      );
      assert.equal(MUC_A_DRAFT_DEBOUNCE_MS > 0, true);
    } finally {
      t.mock.timers.reset();
    }

    // 4b. Rejecting storage.set during pagehide produces 0 unhandled rejections
    const unhandled = [];
    const onUnhandled = (err) => unhandled.push(err);
    process.on("unhandledRejection", onUnhandled);
    try {
      const rejectTracked = createTrackedStorage(
        { [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS } },
        { setError: new Error("Popup closing") }
      );
      const rejectEnv = createPopupDomEnv();
      await initPopupApp({
        doc: rejectEnv.doc,
        win: rejectEnv.win,
        runtime: {
          id: "ext-rej",
          onMessage: { addListener() {}, removeListener() {} },
          async sendMessage(msg) {
            if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
              return { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } };
            }
            return { ok: true, data: { apiOrigin: HIS_API_ORIGIN, queue: [], batchState: { running: false } } };
          },
        },
        tabs: {
          async query() {
            return [
              {
                id: 9,
                url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi/603797`,
              },
            ];
          },
        },
        storage: rejectTracked.storage,
        storageOnChanged: rejectTracked.storageOnChanged,
        searchDebounceMs: 0,
      });
      const nk = rejectEnv.elements.get("muc-a-ngoai-khoa-input");
      nk.value = "Should not reject unhandled";
      nk.dispatchEvent({ type: "input" });
      rejectEnv.win.dispatchEvent({ type: "pagehide" });
      await flushMicrotasks();
      assert.equal(unhandled.length, 0);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }

    // 4c. Early cleanedUp abort immediately after GET_AUTH_STATUS prevents syncCoverSheetUI & RESOLVE_CONSULTATION_PATIENT
    const authDeferred = createDeferred();
    const earlyRpcs = [];
    const earlyTracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const earlyEnv = createPopupDomEnv();

    const earlyPromise = initPopupApp({
      doc: earlyEnv.doc,
      win: earlyEnv.win,
      runtime: {
        id: "ext-early",
        onMessage: { addListener() {}, removeListener() {} },
        sendMessage(msg) {
          earlyRpcs.push(msg.type);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return authDeferred.promise;
          }
          return Promise.resolve({ ok: true, data: {} });
        },
      },
      tabs: {
        async query() {
          return [
            {
              id: 10,
              url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/888`,
            },
          ];
        },
      },
      storage: earlyTracked.storage,
      storageOnChanged: earlyTracked.storageOnChanged,
      searchDebounceMs: 0,
    });

    await flushMicrotasks();
    assert.deepEqual(earlyRpcs, [MESSAGE_TYPES.GET_AUTH_STATUS]);

    // User closes popup while GET_AUTH_STATUS is in flight
    earlyEnv.win.dispatchEvent({ type: "pagehide" });
    authDeferred.resolve({
      ok: true,
      hasToken: true,
      webOrigin: HIS_WEB_ORIGIN,
      signer: { isExpired: false, displayLabel: "VD01 - BS" },
    });
    await earlyPromise;

    assert.deepEqual(earlyRpcs, [MESSAGE_TYPES.GET_AUTH_STATUS]);
    assert.equal(
      earlyEnv.elements.get("cover-sheet-signer").textContent.includes("VD01 - BS"),
      false,
      "syncCoverSheetUI must not update signer after cleanedUp abort"
    );
  });

  it("5. PERF-006: P205 queue uses container click delegation, preserves 100 row DOM references & scrollTop/focus across batchKey ticks, defers hidden-tab renders, and matches sanitized display parity", async () => {
    const queueKey = getP205L2QueueStorageKey(HIS_API_ORIGIN);
    const batchKey = getP205L2BatchStateStorageKey(HIS_API_ORIGIN);
    const now = Date.now();
    let serverQueue = Array.from({ length: 100 }, (_, idx) => ({
      consultationId: String(9000 + idx),
      patientId: String(700000 + idx),
      patientName: `Bệnh nhân ${idx + 1}`,
      chairCode: "BM055",
      chairName: "Đinh Ngọc Sơn",
      status: P205_L2_ITEM_STATUSES.PENDING,
      addedAt: now - 1000,
      updatedAt: now - idx,
    }));

    const rpcCalls = [];
    const tracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const env = createPopupDomEnv();

    await initPopupApp({
      doc: env.doc,
      win: env.win,
      runtime: {
        id: "ext-p205",
        onMessage: { addListener() {}, removeListener() {} },
        async sendMessage(msg) {
          rpcCalls.push(msg);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } };
          }
          if (msg.type === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE) {
            return {
              ok: true,
              data: { apiOrigin: HIS_API_ORIGIN, queue: serverQueue, batchState: { running: false } },
            };
          }
          if (msg.type === MESSAGE_TYPES.REMOVE_P205_L2_QUEUE_ITEM) {
            serverQueue = serverQueue.filter((item) => item.consultationId !== msg.consultationId);
            return { ok: true, data: { queue: serverQueue } };
          }
          return { ok: true, data: { hasConsultations: false } };
        },
      },
      tabs: {
        async query() {
          return [{ id: 11, url: `${HIS_WEB_ORIGIN}/kham-benh/2084/21076858/609248/2612120030?tab=0` }];
        },
      },
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
      searchDebounceMs: 0,
    });

    const listEl = env.elements.get("p205-l2-queue-list");
    assert.equal(listEl.listenerCount("click"), 1, "Container must have 1 delegated click listener");

    const initialRows = listEl.querySelectorAll(".p205-l2-row");
    const initialRemoveBtns = listEl.querySelectorAll(".p205-l2-remove-btn");
    assert.equal(initialRows.length, 100);
    assert.equal(initialRemoveBtns.length, 100);
    assert.equal(
      initialRemoveBtns[0].getAttribute("aria-label"),
      "Xóa Bệnh nhân 1 khỏi DS chờ ký Chủ tọa"
    );
    for (const btn of initialRemoveBtns) {
      assert.equal(btn.listenerCount("click"), 0, "Individual remove buttons must have 0 click listeners");
    }

    // Delegated click removal targets exact consultationId
    initialRemoveBtns[0].click();
    await flushMicrotasks();
    const removeRpc = rpcCalls.find((c) => c.type === MESSAGE_TYPES.REMOVE_P205_L2_QUEUE_ITEM);
    assert.equal(removeRpc?.consultationId, "9000");

    const rowsAfterDelete = listEl.querySelectorAll(".p205-l2-row");
    const btnsAfterDelete = listEl.querySelectorAll(".p205-l2-remove-btn");
    assert.equal(rowsAfterDelete.length, 99);

    // Preserve scrollTop, focus & exact row/button DOM identity across batchKey-only progress ticks
    listEl.scrollTop = 240;
    btnsAfterDelete[10].focus();
    let listMutations = 0;
    const origReplace = listEl.replaceChildren;
    const origAppend = listEl.appendChild;
    const origRemove = listEl.removeChild;
    listEl.replaceChildren = (...args) => {
      listMutations += 1;
      return origReplace(...args);
    };
    listEl.appendChild = (...args) => {
      listMutations += 1;
      return origAppend(...args);
    };
    listEl.removeChild = (...args) => {
      listMutations += 1;
      return origRemove(...args);
    };
    env.doc.resetCreateElementCount();

    tracked.storageOnChanged.emit(
      {
        [batchKey]: {
          newValue: {
            running: true,
            total: 99,
            completed: 1,
            assignedCount: 1,
            currentPatientId: "700002",
            currentConsultationId: "9002",
            currentPatientName: "Bệnh nhân 3",
          },
        },
      },
      "local"
    );

    assert.equal(listMutations, 0, "batchKey tick must perform 0 DOM mutations on #p205-l2-queue-list");
    assert.ok(env.doc.getCreateElementCount() <= 2, "Only status box nodes may be created, never queue rows");
    assert.equal(listEl.scrollTop, 240);
    assert.equal(env.doc.activeElement, btnsAfterDelete[10]);
    assert.equal(env.elements.get("p205-l2-queue-badge").textContent, "Đang chạy 1/99");
    assert.equal(env.elements.get("p205-l2-batch-btn").disabled, true);
    assert.equal(env.elements.get("p205-l2-queue-clear-btn").disabled, true);

    const rowsDuringBatch = listEl.querySelectorAll(".p205-l2-row");
    const btnsDuringBatch = listEl.querySelectorAll(".p205-l2-remove-btn");
    assert.equal(rowsDuringBatch.length, 99);
    for (let i = 0; i < 99; i += 1) {
      assert.equal(rowsDuringBatch[i], rowsAfterDelete[i]);
      assert.equal(btnsDuringBatch[i], btnsAfterDelete[i]);
      assert.equal(btnsDuringBatch[i].disabled, true);
    }

    // Batch stops running -> buttons re-enable without tearing down rows
    env.doc.resetCreateElementCount();
    tracked.storageOnChanged.emit(
      {
        [batchKey]: {
          newValue: {
            running: false,
            total: 99,
            completed: 99,
            assignedCount: 99,
            finishedAt: 12345,
          },
        },
      },
      "local"
    );
    assert.equal(listMutations, 0);
    assert.ok(env.doc.getCreateElementCount() <= 2);
    assert.equal(btnsAfterDelete[0].disabled, false);

    // Switch to Tab 1 (hiding Tab 2): storage changes must defer DOM updates until Tab 2 reactivation
    env.elements.get("tab-discharge").click();
    env.doc.resetCreateElementCount();

    tracked.storageOnChanged.emit(
      {
        [queueKey]: { newValue: [] },
        [batchKey]: {
          newValue: {
            running: false,
            total: 99,
            completed: 99,
            assignedCount: 99,
            finishedAt: 12346,
            lastMessage: "Hoàn tất 99/99",
          },
        },
      },
      "local"
    );
    assert.equal(listMutations, 0, "Hidden Tab 2 must perform 0 queue list mutations");
    assert.equal(env.doc.getCreateElementCount(), 0, "Hidden Tab 2 must perform 0 DOM creations");
    assert.equal(listEl.querySelectorAll(".p205-l2-row").length, 99, "DOM untouched while hidden");

    // Switch back to Tab 2 -> pending empty-state & batch status flush cleanly
    env.elements.get("tab-consultation").click();
    assert.equal(listEl.querySelectorAll(".p205-l2-row").length, 0);
    assert.ok(
      listEl.textContent.includes("Chưa có bệnh nhân chờ ký Chủ tọa (tự lưu sau khi gán ký C1)")
    );
    assert.equal(env.elements.get("p205-l2-queue-badge").textContent, "Chưa có BN");
    assert.equal(env.elements.get("p205-l2-batch-status").textContent, "Hoàn tất 99/99");

    // Verify batchStateSanitized: true vs false parity in computeP205L2QueueDisplay
    const sampleBatch = { running: true, total: 5, completed: 2, currentPatientName: "Test" };
    assert.deepEqual(
      computeP205L2QueueDisplay({
        queue: [serverQueue[0]],
        batchState: sampleBatch,
        hasAuthToken: true,
        batchStateSanitized: true,
      }),
      computeP205L2QueueDisplay({
        queue: [serverQueue[0]],
        batchState: sampleBatch,
        hasAuthToken: true,
        batchStateSanitized: false,
      })
    );

    env.win.dispatchEvent({ type: "pagehide" });
    assert.equal(listEl.listenerCount("click"), 0, "Delegated click listener must clean up on pagehide");
    assert.equal(tracked.storageOnChanged.listenerCount(), 0);
  });

  it("6. PERF-016 bug fix & static invariants: sortConsultationsLatestFirst() tie-breaks missing/invalid timestamps deterministically by descending id, and bundle/purity budgets pass", () => {
    // 6a. Two or more records missing thoiGianThucHien or having invalid date strings
    const input = [
      { id: 101, thoiGianThucHien: null },
      { id: 305, thoiGianThucHien: "invalid-date" },
      { id: 202, thoiGianThucHien: "" },
      { id: 150, thoiGianThucHien: "2026-12-10T08:00:00+07:00" },
      { id: 400, thoiGianThucHien: "2026-12-10T08:00:00+07:00" },
      { id: 250, thoiGianThucHien: "2026-12-11T09:00:00+07:00" },
    ];
    const snapshot = JSON.stringify(input);
    const sorted = sortConsultationsLatestFirst({ data: input });

    assert.equal(JSON.stringify(input), snapshot, "Must not mutate input array");
    assert.deepEqual(
      sorted.map((item) => item.id),
      [250, 400, 150, 305, 202, 101]
    );

    // All missing timestamps only -> strictly descending numeric id
    const missingOnly = sortConsultationsLatestFirst([
      { id: "12" },
      { id: "99", thoiGianThucHien: undefined },
      { id: 45, thoiGianThucHien: "not-a-date" },
    ]);
    assert.deepEqual(
      missingOnly.map((item) => Number(item.id)),
      [99, 45, 12]
    );

    // 6b. Static audit: popup.js <= 8 static modules, < 500 KB raw, zero classList/innerHTML/eval, shared purity
    const popupPath = resolve(EXTENSION_ROOT, "src/popup/popup.js");
    const visited = new Map();
    const visiting = new Set();
    const cycles = [];
    function walk(filePath) {
      if (visiting.has(filePath)) {
        cycles.push(filePath);
        return;
      }
      if (visited.has(filePath)) {
        return;
      }
      visiting.add(filePath);
      const { source, imports } = extractStaticImports(filePath);
      visited.set(filePath, Buffer.byteLength(source, "utf8"));
      for (const dep of imports) {
        walk(dep);
      }
      visiting.delete(filePath);
    }
    walk(popupPath);

    const totalBytes = Array.from(visited.values()).reduce((sum, n) => sum + n, 0);
    const importedPaths = Array.from(visited.keys()).map((p) =>
      p.slice(EXTENSION_ROOT.length + 1).replace(/\\/g, "/")
    );
    assert.equal(cycles.length, 0);
    assert.ok(visited.size <= 8, `Expected <= 8 modules, got ${visited.size}: ${importedPaths.join(", ")}`);
    assert.ok(totalBytes < 500 * 1024, `Expected < 500 KB, got ${(totalBytes / 1024).toFixed(2)} KB`);
    for (const forbidden of [
      "src/shared/consultation-domain.js",
      "src/shared/cover-sheet-domain.js",
      "src/shared/preop-domain.js",
      "src/shared/referral-domain.js",
    ]) {
      assert.equal(importedPaths.includes(forbidden), false, `popup.js must not import ${forbidden}`);
    }

    const popupCode = stripCommentsAndStrings(readFileSync(popupPath, "utf8"));
    assert.equal(/\.innerHTML\b/.test(popupCode), false, "popup.js must not use innerHTML");
    assert.equal(/\.classList\b/.test(popupCode), false, "popup.js must not use classList");
    assert.equal(/\beval\s*\(/.test(popupCode), false, "popup.js must not use eval");
    assert.equal(/\bnew\s+Function\b/.test(popupCode), false, "popup.js must not use new Function");

    for (const rel of ["src/shared/ui-helpers.js", "src/shared/consultation-domain.js"]) {
      const code = stripCommentsAndStrings(readFileSync(resolve(EXTENSION_ROOT, rel), "utf8"));
      assert.equal(/\bwindow\b/.test(code), false, `${rel} must not reference window`);
      assert.equal(/\bdocument\b/.test(code), false, `${rel} must not reference document`);
      assert.equal(/\bchrome\s*\./.test(code), false, `${rel} must not reference chrome.*`);
    }
  });
});
