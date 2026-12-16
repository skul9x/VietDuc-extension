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
  P205_L2_ITEM_STATUSES,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import {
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

  return {
    store,
    getCalls,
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
      async set(items) {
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
      },
    },
  };
}

function createPopupDomEnv({ omitIds = [] } = {}) {
  const omitted = new Set(omitIds);
  const elements = new Map();
  const winListeners = new Map();

  function createEl(tagName, id = "") {
    const listeners = new Map();
    const attributes = new Map();
    const children = [];
    let text = "";
    let className = "";
    let value = "";
    let hidden = false;
    let disabled = false;
    let selected = false;
    let open = false;
    let type = "";
    let parentNode = null;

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
        if (child?.isFragment) {
          for (const sub of child.children) {
            sub.parentNode = el;
            children.push(sub);
          }
          return child;
        }
        if (child) {
          child.parentNode = el;
        }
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
      },
      getAttribute(name) {
        return attributes.has(name) ? attributes.get(name) : null;
      },
      closest(selector) {
        let cur = el;
        while (cur) {
          if (
            selector.startsWith(".") &&
            String(cur.className).split(/\s+/).includes(selector.slice(1))
          ) {
            return cur;
          }
          if (selector === "[data-consultation-id]" && cur.getAttribute?.("data-consultation-id")) {
            return cur;
          }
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
      _getListeners(evtType) {
        return listeners.get(evtType);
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
      click() {
        if (disabled) {
          return;
        }
        el.dispatchEvent({ type: "click" });
      },
      focus() {},
      querySelectorAll(sel) {
        const matches = [];
        const walk = (node) => {
          for (const child of node.children ?? []) {
            if (sel.startsWith(".") && String(child.className).split(/\s+/).includes(sel.slice(1))) {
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
      const evt = typeof event === "string" ? { type: event } : event;
      for (const fn of winListeners.get(evt.type) ?? []) {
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

describe("v5.14 Phase 03: Popup P205 Level-2 Queue Panel, Batch Controls & Clinic Consultation UX", () => {
  it("1. Clinic consultation route (?tab=0 and ?tab=4) auto-activates Tab 2, hides/disables inpatient controls, and sends zero inpatient RPCs across tab switches", async () => {
    for (const tabQuery of ["?tab=0", "?tab=4"]) {
      const rpcCalls = [];
      const tracked = createTrackedStorage({
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
      });
      const { doc, win, elements } = createPopupDomEnv();
      const runtime = {
        id: "ext-1",
        onMessage: { addListener() {}, removeListener() {} },
        async sendMessage(msg) {
          rpcCalls.push(msg);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return {
              ok: true,
              hasToken: true,
              webOrigin: HIS_WEB_ORIGIN,
              signer: { isExpired: false, displayLabel: "BS01 - Bác sĩ Khám" },
            };
          }
          if (msg.type === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE) {
            return {
              ok: true,
              data: { apiOrigin: HIS_API_ORIGIN, queue: [], batchState: { running: false }, recovered: false },
            };
          }
          if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS) {
            return {
              ok: true,
              data: {
                patientId: "609248",
                hasConsultations: true,
                hasUnsignedExtract: true,
                allSigned: false,
                targetConsultation: { id: "7701" },
                latestConsultation: { id: "7701", signed: false },
              },
            };
          }
          return { ok: true, data: {} };
        },
      };

      const app = await initPopupApp({
        doc,
        win,
        runtime,
        tabs: {
          async query() {
            return [
              {
                id: 11,
                url: `${HIS_WEB_ORIGIN}/kham-benh/2084/21076858/609248/2612120030${tabQuery}`,
              },
            ];
          },
        },
        storage: tracked.storage,
        storageOnChanged: tracked.storageOnChanged,
        searchDebounceMs: 0,
      });

      assert.equal(app.getActiveTab(), "consultation");
      assert.equal(elements.get("panel-consultation").hidden, false);
      assert.equal(elements.get("panel-discharge").hidden, true);
      assert.equal(elements.get("consult-autofill-btn").disabled, false);
      assert.equal(elements.get("consult-extract-check-btn").disabled, false);
      assert.equal(elements.get("consult-extract-sign-btn").disabled, false);

      assert.equal(elements.get("autofill-btn").disabled, true);
      assert.equal(elements.get("preop-prep-section").hidden, true);
      assert.equal(elements.get("muc-a-section").hidden, true);
      for (const inpatientBtnId of [
        "preop-care-btn",
        "preop-enema-btn",
        "preop-medicine-btn",
        "preop-cement-btn",
        "preop-meal-btn",
        "muc-a-check-btn",
        "muc-a-run-btn",
        "muc-a-open-btn",
        "cover-sheet-sign-btn",
        "discharge-sign-btn",
        "referral-sign-btn",
        "director-sign-btn",
      ]) {
        assert.equal(elements.get(inpatientBtnId).disabled, true, `${inpatientBtnId} must stay disabled`);
      }

      // Switch manually to Tab 1 and back to Tab 2
      elements.get("tab-discharge").click();
      await flushMicrotasks();
      assert.equal(app.getActiveTab(), "discharge");
      elements.get("tab-consultation").click();
      await flushMicrotasks();
      assert.equal(app.getActiveTab(), "consultation");

      const sentTypes = rpcCalls.map((call) => call.type);
      assert.ok(sentTypes.includes(MESSAGE_TYPES.GET_CONSULTATION_STATUS));
      assert.ok(sentTypes.includes(MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE));
      for (const forbiddenRpc of [
        MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE,
        MESSAGE_TYPES.GET_COVER_SHEET_STATUS,
        MESSAGE_TYPES.GET_REFERRAL_STATUS,
        MESSAGE_TYPES.GET_PATIENT_ADDRESS,
      ]) {
        assert.equal(
          sentTypes.includes(forbiddenRpc),
          false,
          `Clinic consultation must NOT send ${forbiddenRpc}`
        );
      }

      // Also verify Mục A draft read was skipped (only prefs + remembered P205 signed cache read)
      assert.equal(tracked.getCalls.length, 2);
      assert.equal(
        tracked.getCalls.some((k) => Array.isArray(k) && k.includes(STORAGE_KEYS.MUC_A_DRAFTS)),
        false
      );
      win.dispatchEvent({ type: "pagehide" });
    }
  });

  it("2. Non-patient HIS list page hydrates queue on startup, enables batch button, executes RUN_P205_L2_BATCH_SIGN, and preserves minimal-DOM parity", async () => {
    const rpcCalls = [];
    const tracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        ...DEFAULT_DISCHARGE_SETTINGS,
        consultationChairCode: "VD01244",
        consultationChairName: "Đỗ Mạnh Hùng",
      },
    });
    const { doc, win, elements } = createPopupDomEnv();
    const now = Date.now();
    const initialQueue = [
      {
        consultationId: "9001",
        patientId: "600001",
        maHoSo: "2612120001",
        patientName: "Nguyễn Văn A",
        lichSuKyId: 1001,
        chairId: 4564,
        chairCode: "BM055",
        chairName: "Đinh Ngọc Sơn",
        status: P205_L2_ITEM_STATUSES.PENDING,
        lastMessage: null,
        addedAt: now - 1000,
        updatedAt: now - 100,
      },
      {
        consultationId: "9002",
        patientId: "600002",
        maHoSo: null,
        patientName: null,
        lichSuKyId: 1002,
        chairId: null,
        chairCode: null,
        chairName: null,
        status: P205_L2_ITEM_STATUSES.WAITING_L1_DIGITAL,
        lastMessage: "Chờ ký số cấp 1 (Thư ký)",
        addedAt: now - 1000,
        updatedAt: now - 200,
      },
    ];

    const runtime = {
      id: "ext-1",
      onMessage: { addListener() {}, removeListener() {} },
      async sendMessage(msg) {
        rpcCalls.push(msg);
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return {
            ok: true,
            hasToken: true,
            webOrigin: HIS_WEB_ORIGIN,
            signer: { isExpired: false, displayLabel: "BS01 - Ký" },
          };
        }
        if (msg.type === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE) {
          return {
            ok: true,
            data: {
              apiOrigin: HIS_API_ORIGIN,
              queue: initialQueue,
              batchState: { running: false },
              recovered: false,
            },
          };
        }
        if (msg.type === MESSAGE_TYPES.RUN_P205_L2_BATCH_SIGN) {
          return {
            ok: true,
            status: "partial",
            message: "Đã gán C2: 1 · Đã ký sẵn: 0 · Chờ ký số C1: 1 · Lỗi: 0",
            data: {
              queue: [initialQueue[1]],
              batchState: {
                running: false,
                total: 2,
                completed: 2,
                assignedCount: 1,
                alreadySignedCount: 0,
                waitingL1Count: 1,
                failedCount: 0,
                finishedAt: 500,
                lastMessage: "Đã gán C2: 1 · Đã ký sẵn: 0 · Chờ ký số C1: 1 · Lỗi: 0",
              },
              assignedCount: 1,
              alreadySignedCount: 0,
              waitingL1Count: 1,
              failedCount: 0,
            },
          };
        }
        return { ok: true, data: {} };
      },
    };

    await initPopupApp({
      doc,
      win,
      runtime,
      tabs: {
        async query() {
          return [{ id: 12, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh` }];
        },
      },
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
      searchDebounceMs: 0,
    });

    // Tab 1 startup on list page keeps Tab 2 P205 queue lazy (PERF-005); hydrates on Tab 2 switch
    assert.equal(
      rpcCalls.some((c) => c.type === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE),
      false,
      "Queue must stay lazy during Tab 1 startup"
    );
    elements.get("tab-consultation").click();
    await flushMicrotasks();

    assert.ok(
      rpcCalls.some((c) => c.type === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE),
      "Queue must hydrate when Tab 2 activates on non-patient HIS list page"
    );
    assert.equal(elements.get("p205-l2-queue-badge").textContent, "Chờ gán C2: 2");
    assert.equal(elements.get("p205-l2-queue-clear-btn").hidden, false);
    assert.equal(elements.get("p205-l2-batch-btn").disabled, false);
    assert.equal(elements.get("p205-l2-batch-btn").textContent, "Gán ký Chủ tọa tất cả (2)");

    const rows = elements.get("p205-l2-queue-list").querySelectorAll(".p205-l2-row");
    assert.equal(rows.length, 2);
    assert.ok(rows[0].textContent.includes("Nguyễn Văn A"));
    assert.ok(rows[0].textContent.includes("2612120001 · BB #9001 · Chủ tọa: BM055 - Đinh Ngọc Sơn"));
    assert.ok(rows[0].textContent.includes("Chờ"));
    assert.ok(rows[1].textContent.includes("BN #600002"));
    assert.ok(rows[1].textContent.includes("BB #9002 · Chủ tọa: Theo Cài đặt Chủ trì"));
    assert.ok(rows[1].textContent.includes("Chờ ký số C1"));

    // Run batch directly from list page
    elements.get("p205-l2-batch-btn").click();
    await flushMicrotasks();

    const batchCall = rpcCalls.find((c) => c.type === MESSAGE_TYPES.RUN_P205_L2_BATCH_SIGN);
    assert.ok(batchCall);
    assert.equal(batchCall.settings.consultationChairCode, "VD01244");
    assert.equal(
      elements.get("p205-l2-batch-status").textContent,
      "Đã gán C2: 1 · Đã ký sẵn: 0 · Chờ ký số C1: 1 · Lỗi: 0"
    );
    assert.equal(elements.get("p205-l2-queue-badge").textContent, "Chờ gán C2: 1");
    assert.equal(elements.get("p205-l2-batch-btn").textContent, "Gán ký Chủ tọa tất cả (1)");
    win.dispatchEvent({ type: "pagehide" });

    // Minimal-DOM parity check: omitting queue panel/batch button & Mục A draft input yields 0 queue RPCs and 2 storageOnChanged listeners
    const minRpcCalls = [];
    const minTracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const minEnv = createPopupDomEnv({
      omitIds: [
        "consult-extract-enqueue-btn",
        "p205-l2-queue-panel",
        "p205-l2-queue-badge",
        "p205-l2-queue-clear-btn",
        "p205-l2-queue-list",
        "p205-l2-batch-btn",
        "p205-l2-batch-status",
        "muc-a-ngoai-khoa-input",
      ],
    });
    await initPopupApp({
      doc: minEnv.doc,
      win: minEnv.win,
      runtime: {
        id: "ext-1",
        onMessage: { addListener() {}, removeListener() {} },
        async sendMessage(msg) {
          minRpcCalls.push(msg);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, signer: { isExpired: false } };
          }
          return { ok: true, data: {} };
        },
      },
      tabs: {
        async query() {
          return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh` }];
        },
      },
      storage: minTracked.storage,
      storageOnChanged: minTracked.storageOnChanged,
      searchDebounceMs: 0,
    });
    minEnv.elements.get("tab-consultation").click();
    await flushMicrotasks();
    assert.equal(
      minRpcCalls.some((c) => c.type === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE),
      false
    );
    assert.equal(
      minTracked.getCalls.some((k) => Array.isArray(k) && k.includes(STORAGE_KEYS.MUC_A_DRAFTS)),
      false
    );
    assert.equal(minTracked.getCalls.length, 2);
    assert.equal(minEnv.win.getListenerCount("pagehide"), 1);
    assert.equal(minTracked.storageOnChanged.listenerCount(), 3);
    minEnv.win.dispatchEvent({ type: "pagehide" });
    assert.equal(minTracked.storageOnChanged.listenerCount(), 0);
    assert.equal(minTracked.storageOnChanged.listenerCount(), 0);
  });

  it("3. Live chrome.storage.onChanged updates progress & queue, surfaces crash recovery, keeps auth disconnected on queue RPCs, and unregisters on pagehide", async () => {
    const tracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const { doc, win, elements } = createPopupDomEnv();
    const queueKey = getP205L2QueueStorageKey(HIS_API_ORIGIN);
    const batchKey = getP205L2BatchStateStorageKey(HIS_API_ORIGIN);

    const now = Date.now();
    const twoItems = [
      {
        consultationId: "9101",
        patientId: "700001",
        patientName: "Trần Thị B",
        status: P205_L2_ITEM_STATUSES.PENDING,
        addedAt: now - 1000,
        updatedAt: now - 100,
      },
      {
        consultationId: "9102",
        patientId: "700002",
        patientName: "Lê Văn C",
        status: P205_L2_ITEM_STATUSES.PENDING,
        addedAt: now - 1000,
        updatedAt: now - 200,
      },
    ];

    let authConnected = false;
    const runtime = {
      id: "ext-1",
      onMessage: { addListener() {}, removeListener() {} },
      async sendMessage(msg) {
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return authConnected
            ? { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } }
            : { ok: true, hasToken: false, webOrigin: HIS_WEB_ORIGIN, signer: null };
        }
        if (msg.type === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE) {
          return {
            ok: true,
            data: {
              apiOrigin: HIS_API_ORIGIN,
              queue: twoItems,
              batchState: { running: false },
              recovered: true,
            },
          };
        }
        return { ok: true, data: {} };
      },
    };

    // Start disconnected: GET_P205_L2_QUEUE_STATE { ok: true } must NOT mark auth connected
    await initPopupApp({
      doc,
      win,
      runtime,
      tabs: {
        async query() {
          return [{ id: 13, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh` }];
        },
      },
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
      searchDebounceMs: 0,
    });
    elements.get("tab-consultation").click();
    await flushMicrotasks();

    assert.equal(elements.get("p205-l2-batch-btn").disabled, true);
    assert.equal(elements.get("auth-error-banner").hidden, false);
    assert.ok(
      elements.get("p205-l2-batch-status").textContent.includes("Phiên chạy hàng loạt trước bị gián đoạn")
    );

    // Emit live storage.onChanged for running 1/2
    tracked.storageOnChanged.emit(
      {
        [queueKey]: { newValue: [twoItems[1]] },
        [batchKey]: {
          newValue: {
            running: true,
            total: 2,
            completed: 1,
            assignedCount: 1,
            currentPatientId: "700002",
            currentConsultationId: "9102",
            currentPatientName: "Lê Văn C",
          },
        },
      },
      "local"
    );

    assert.equal(elements.get("p205-l2-queue-badge").textContent, "Đang chạy 1/2");
    assert.equal(elements.get("p205-l2-batch-btn").textContent, "Đang gán C2 (1/2)...");
    assert.equal(elements.get("p205-l2-batch-btn").disabled, true);
    assert.equal(elements.get("p205-l2-queue-clear-btn").disabled, true);
    assert.ok(elements.get("p205-l2-batch-status").textContent.includes("Lê Văn C (1/2)"));
    const liveRemoveBtns = elements.get("p205-l2-queue-list").querySelectorAll(".p205-l2-remove-btn");
    assert.equal(liveRemoveBtns.length, 1);
    assert.equal(liveRemoveBtns[0].disabled, true);

    // Emit completion 2/2
    tracked.storageOnChanged.emit(
      {
        [queueKey]: { newValue: [] },
        [batchKey]: {
          newValue: {
            running: false,
            total: 2,
            completed: 2,
            assignedCount: 2,
            alreadySignedCount: 0,
            waitingL1Count: 0,
            failedCount: 0,
            finishedAt: 999,
            lastMessage: "Đã gán C2: 2 · Đã ký sẵn: 0 · Chờ ký số C1: 0 · Lỗi: 0",
          },
        },
      },
      "local"
    );

    assert.equal(elements.get("p205-l2-queue-badge").textContent, "Chưa có BN");
    assert.equal(
      elements.get("p205-l2-batch-status").textContent,
      "Đã gán C2: 2 · Đã ký sẵn: 0 · Chờ ký số C1: 0 · Lỗi: 0"
    );

    // Single pagehide unregisters all storageOnChanged listeners including P205 L2 observer
    assert.equal(win.getListenerCount("pagehide"), 1);
    assert.equal(tracked.storageOnChanged.listenerCount(), 3);
    win.dispatchEvent({ type: "pagehide" });
    assert.equal(tracked.storageOnChanged.listenerCount(), 0);
  });

  it("4. Manual enqueue (+ Lưu DS) works for L1-signed/L2-unsigned, preserves latestConsultation.id after sign, and hides when L2 is signed", async () => {
    const rpcCalls = [];
    let currentQueue = [];
    let statusPayload = {
      patientId: "609248",
      hasConsultations: true,
      hasUnsignedExtract: true,
      allSigned: false,
      targetConsultation: {
        id: "7788",
        chair: { id: 4564, code: "BM055", name: "Đinh Ngọc Sơn" },
      },
      latestConsultation: {
        id: "7788",
        signed: false,
        level1DigitallySigned: false,
        level2Signed: false,
        chair: { id: 4564, code: "BM055", name: "Đinh Ngọc Sơn" },
      },
    };

    const tracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const { doc, win, elements } = createPopupDomEnv();
    const runtime = {
      id: "ext-1",
      onMessage: { addListener() {}, removeListener() {} },
      async sendMessage(msg) {
        rpcCalls.push(msg);
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } };
        }
        if (msg.type === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE) {
          return {
            ok: true,
            data: { apiOrigin: HIS_API_ORIGIN, queue: currentQueue, batchState: { running: false } },
          };
        }
        if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS) {
          return { ok: true, data: statusPayload };
        }
        if (msg.type === MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT) {
          return {
            ok: true,
            status: "assigned",
            data: {
              patientId: "609248",
              consultationId: "7788",
              signed: true,
              lichSuKyId: 5511,
              signerName: "BS Thư Ký",
              level1DigitallySigned: true,
              level2Signed: false,
              chair: { id: 4564, code: "BM055", name: "Đinh Ngọc Sơn" },
              enqueuedL2: false,
            },
            message: "Đã gán ký Trích biên bản hội chẩn (P205) thành công.",
          };
        }
        if (msg.type === MESSAGE_TYPES.ADD_P205_L2_QUEUE_ITEM) {
          const now = Date.now();
          currentQueue = [
            {
              consultationId: msg.consultationId,
              patientId: msg.nbDotDieuTriId,
              patientName: "Phạm Văn D",
              lichSuKyId: msg.lichSuKyId,
              chairId: msg.chairId,
              chairCode: msg.chairCode,
              chairName: msg.chairName,
              status: P205_L2_ITEM_STATUSES.PENDING,
              addedAt: now,
              updatedAt: now,
            },
          ];
          return { ok: true, data: { apiOrigin: HIS_API_ORIGIN, queue: currentQueue } };
        }
        return { ok: true, data: {} };
      },
    };

    await initPopupApp({
      doc,
      win,
      runtime,
      tabs: {
        async query() {
          return [{ id: 14, url: `${HIS_WEB_ORIGIN}/kham-benh/2084/21076858/609248/2612120030?tab=0` }];
        },
      },
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
      searchDebounceMs: 0,
    });

    // Unsigned P205 -> enqueue button hidden
    assert.equal(elements.get("consult-extract-enqueue-btn").hidden, true);

    // Click Gán ký -> assigned with enqueuedL2: false -> preserves latestConsultation.id -> enqueue button appears!
    elements.get("consult-extract-sign-btn").click();
    await flushMicrotasks();

    const enqueueBtn = elements.get("consult-extract-enqueue-btn");
    assert.equal(enqueueBtn.hidden, false);
    assert.equal(enqueueBtn.disabled, false);
    assert.equal(enqueueBtn.textContent, "+ Lưu DS");

    // Click + Lưu DS -> sends ADD_P205_L2_QUEUE_ITEM with preserved consultationId "7788"
    enqueueBtn.click();
    await flushMicrotasks();

    const addCall = rpcCalls.find((c) => c.type === MESSAGE_TYPES.ADD_P205_L2_QUEUE_ITEM);
    assert.ok(addCall);
    assert.equal(addCall.consultationId, "7788");
    assert.equal(addCall.chairCode, "BM055");
    assert.equal(enqueueBtn.textContent, "Đã lưu DS");
    assert.equal(enqueueBtn.disabled, true);
    assert.equal(elements.get("p205-l2-queue-badge").textContent, "Chờ gán C2: 1");

    // Re-check when level2Signed === true -> enqueue button hides
    statusPayload = {
      patientId: "609248",
      hasConsultations: true,
      hasUnsignedExtract: false,
      allSigned: true,
      targetConsultation: null,
      latestConsultation: {
        id: "7788",
        signed: true,
        level1DigitallySigned: true,
        level2Signed: true,
      },
    };
    elements.get("consult-extract-check-btn").click();
    await flushMicrotasks();
    assert.equal(enqueueBtn.hidden, true);
    win.dispatchEvent({ type: "pagehide" });
  });

  it("5. Row remove (×), Clear All (Xóa DS), active-batch disabled state, and authStopped: true disconnect", async () => {
    const rpcCalls = [];
    const now = Date.now();
    let queue = [
      {
        consultationId: "9201",
        patientId: "800001",
        patientName: "Bệnh nhân Một",
        status: P205_L2_ITEM_STATUSES.ERROR,
        lastMessage: "Không có quyền ký",
        addedAt: now - 1000,
        updatedAt: now - 100,
      },
      {
        consultationId: "9202",
        patientId: "800002",
        patientName: "Bệnh nhân Hai",
        status: P205_L2_ITEM_STATUSES.PENDING,
        addedAt: now - 1000,
        updatedAt: now - 200,
      },
    ];
    let resolveBatch = null;
    const nextBatchResponse = {
      ok: false,
      code: "UNAUTHORIZED",
      authStopped: true,
      message: "Phiên đăng nhập HIS đã hết hạn (401).",
      data: {
        queue,
        batchState: {
          running: false,
          total: 2,
          completed: 0,
          authStopped: true,
          lastMessage: "Đã dừng do hết phiên đăng nhập HIS (0/2) — các ca còn lại vẫn được giữ trong DS.",
        },
      },
    };

    const tracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const { doc, win, elements } = createPopupDomEnv();
    const runtime = {
      id: "ext-1",
      onMessage: { addListener() {}, removeListener() {} },
      async sendMessage(msg) {
        rpcCalls.push(msg);
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } };
        }
        if (msg.type === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE) {
          return {
            ok: true,
            data: { apiOrigin: HIS_API_ORIGIN, queue, batchState: { running: false } },
          };
        }
        if (msg.type === MESSAGE_TYPES.REMOVE_P205_L2_QUEUE_ITEM) {
          queue = queue.filter((item) => item.consultationId !== msg.consultationId);
          return { ok: true, data: { queue } };
        }
        if (msg.type === MESSAGE_TYPES.CLEAR_P205_L2_QUEUE) {
          queue = [];
          return { ok: true, data: { queue: [] } };
        }
        if (msg.type === MESSAGE_TYPES.RUN_P205_L2_BATCH_SIGN) {
          return new Promise((resolvePromise) => {
            resolveBatch = resolvePromise;
          });
        }
        return { ok: true, data: {} };
      },
    };

    await initPopupApp({
      doc,
      win,
      runtime,
      tabs: {
        async query() {
          return [{ id: 15, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh` }];
        },
      },
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
      searchDebounceMs: 0,
    });
    elements.get("tab-consultation").click();
    await flushMicrotasks();

    // Error tag renders
    assert.ok(elements.get("p205-l2-queue-list").textContent.includes("Lỗi: Không có quyền ký"));

    // Click first row remove button (×)
    const removeBtns = elements.get("p205-l2-queue-list").querySelectorAll(".p205-l2-remove-btn");
    assert.equal(removeBtns.length, 2);
    removeBtns[0].click();
    await flushMicrotasks();

    const removeCall = rpcCalls.find((c) => c.type === MESSAGE_TYPES.REMOVE_P205_L2_QUEUE_ITEM);
    assert.equal(removeCall?.consultationId, "9201");
    assert.equal(elements.get("p205-l2-queue-badge").textContent, "Chờ gán C2: 1");

    // Start batch (in-flight): row × and Xóa DS must be disabled and trigger 0 extra RPCs
    elements.get("p205-l2-batch-btn").click();
    await flushMicrotasks();
    assert.equal(elements.get("p205-l2-queue-clear-btn").disabled, true);
    const inFlightRemoveBtns = elements
      .get("p205-l2-queue-list")
      .querySelectorAll(".p205-l2-remove-btn");
    assert.equal(inFlightRemoveBtns.length, 1);
    assert.equal(inFlightRemoveBtns[0].disabled, true);
    const rpcCountBeforeLockedClicks = rpcCalls.length;
    inFlightRemoveBtns[0].click();
    elements.get("p205-l2-queue-clear-btn").click();
    assert.equal(rpcCalls.length, rpcCountBeforeLockedClicks);

    // Resolve batch with authStopped: true -> calls markAuthDisconnected() -> disables batch button & shows auth banner
    resolveBatch({
      ...nextBatchResponse,
      data: {
        ...nextBatchResponse.data,
        queue,
      },
    });
    await flushMicrotasks();
    assert.equal(elements.get("auth-error-banner").hidden, false);
    assert.equal(elements.get("p205-l2-batch-btn").disabled, true);
    assert.ok(elements.get("p205-l2-batch-status").textContent.includes("401"));

    // Clear all (Xóa DS) empties list and hides clear button
    elements.get("p205-l2-queue-clear-btn").click();
    await flushMicrotasks();
    assert.ok(rpcCalls.some((c) => c.type === MESSAGE_TYPES.CLEAR_P205_L2_QUEUE));
    assert.equal(elements.get("p205-l2-queue-clear-btn").hidden, true);
    assert.equal(elements.get("p205-l2-batch-btn").disabled, true);
    assert.ok(
      elements
        .get("p205-l2-queue-list")
        .textContent.includes("Chưa có bệnh nhân chờ ký Chủ tọa (tự lưu sau khi gán ký C1)")
    );
    win.dispatchEvent({ type: "pagehide" });
  });

  it("6. Static audit: popup.html/css/js DOM IDs, zero innerHTML/classList, <=8 static modules, zero heavy domain imports, <260 KB graph", () => {
    const html = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    for (const id of [
      "consult-extract-enqueue-btn",
      "p205-l2-queue-panel",
      "p205-l2-queue-badge",
      "p205-l2-queue-clear-btn",
      "p205-l2-queue-list",
      "p205-l2-batch-btn",
      "p205-l2-batch-status",
    ]) {
      assert.ok(html.includes(`id="${id}"`), `popup.html missing #${id}`);
    }

    const css = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.css"), "utf8");
    assert.ok(css.includes(".consultation-section[hidden]"), "popup.css missing .consultation-section[hidden]");
    for (const cls of [
      ".p205-l2-queue-panel",
      ".p205-l2-queue-list",
      ".p205-l2-row",
      ".p205-l2-row-meta",
      ".p205-l2-status-tag",
      ".p205-l2-remove-btn",
      ".p205-l2-batch-btn",
    ]) {
      assert.ok(css.includes(cls), `popup.css missing ${cls}`);
    }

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
    assert.ok(totalBytes < 260 * 1024, `Expected < 260 KB, got ${(totalBytes / 1024).toFixed(1)} KB`);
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
  });
});
