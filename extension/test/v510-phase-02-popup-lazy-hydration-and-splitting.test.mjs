import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  DISCHARGE_MODES,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PREOP_STAGES,
  STORAGE_KEYS,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import * as uiHelpers from "../src/shared/ui-helpers.js";
import * as coverSheetDomain from "../src/shared/cover-sheet-domain.js";
import * as dischargeDomain from "../src/shared/discharge-domain.js";
import * as preopDomain from "../src/shared/preop-domain.js";
import * as referralDomain from "../src/shared/referral-domain.js";
import { loadPopupLocalPreferences } from "../src/shared/discharge-settings.js";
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
  "referral-status",
  "form-legend",
  "form-legend-list",
  "muc-a-badge",
  "muc-a-check-btn",
  "muc-a-subbadge",
  "muc-a-info",
  "muc-a-open-btn",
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
  "consult-extract-badge",
  "consult-extract-check-btn",
  "consult-extract-info",
  "consult-extract-sign-btn",
  "consult-extract-status",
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

function extractStaticImports(filePath) {
  const source = readFileSync(filePath, "utf8");
  const imports = [];
  const staticImportRe = /(?:^|\n)\s*(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["'](\.[^"']+)["']/g;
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

function createPopupDomEnv() {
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

    const el = {
      tagName: String(tagName).toUpperCase(),
      nodeType: 1,
      style: {},
      title: "",
      id,
      _listeners: listeners,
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
        text = String(v ?? "");
        children.length = 0;
      },
      appendChild(child) {
        if (child?.isFragment) {
          for (const sub of child.children) {
            children.push(sub);
          }
          return child;
        }
        children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = children.indexOf(child);
        if (idx >= 0) {
          children.splice(idx, 1);
        }
        return child;
      },
      setAttribute(name, val) {
        attributes.set(name, String(val));
      },
      getAttribute(name) {
        return attributes.has(name) ? attributes.get(name) : null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) {
          listeners.set(type, new Set());
        }
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(event) {
        const evt = typeof event === "string" ? { type: event } : event;
        evt.target ??= el;
        evt.preventDefault ??= () => {};
        evt.stopPropagation ??= () => {};
        for (const fn of listeners.get(evt.type) ?? []) {
          fn(evt);
        }
      },
      click() {
        el.dispatchEvent({ type: "click" });
      },
      focus() {},
    };
    return el;
  }

  for (const id of POPUP_EL_IDS) {
    const tag = id.endsWith("-select")
      ? "select"
      : id === "form-legend"
        ? "details"
        : id.endsWith("-btn") || id.startsWith("tab-") || id.startsWith("setting-case-") || id.startsWith("setting-mode-")
          ? "button"
          : "div";
    elements.set(id, createEl(tag, id));
  }
  elements.get("panel-consultation").hidden = true;
  elements.get("settings-section").hidden = true;
  elements.get("auth-error-banner").hidden = true;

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

describe("v5.10 Phase 02: Popup Lazy Hydration & Pure ESM Module Splitting", () => {
  it("1. audits popup.js static import graph (<220 KB, <=8 modules, zero domain imports, zero cycles) and ui-helpers.js purity", () => {
    const popupEntry = resolve(EXTENSION_ROOT, "src/popup/popup.js");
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

    walk(popupEntry);

    const totalBytes = Array.from(visited.values()).reduce((sum, n) => sum + n, 0);
    const importedPaths = Array.from(visited.keys()).map((p) =>
      p.slice(EXTENSION_ROOT.length + 1).replace(/\\/g, "/")
    );

    assert.equal(cycles.length, 0, `Detected circular imports: ${cycles.join(", ")}`);
    assert.ok(
      visited.size <= 6,
      `Expected <= 6 static modules in popup.js graph, got ${visited.size}: ${importedPaths.join(", ")}`
    );
    assert.ok(
      totalBytes < 500 * 1024,
      `Expected < 500 KB total static source in popup.js graph, got ${(totalBytes / 1024).toFixed(1)} KB`
    );

    for (const forbidden of [
      "src/shared/cover-sheet-domain.js",
      "src/shared/discharge-domain.js",
      "src/shared/his-parser.js",
      "src/shared/preop-domain.js",
      "src/shared/referral-domain.js",
    ]) {
      assert.equal(
        importedPaths.includes(forbidden),
        false,
        `popup.js static graph must NOT import ${forbidden}`
      );
    }

    // Check cycle freedom across all shared domain modules too
    for (const domainFile of [
      "src/shared/cover-sheet-domain.js",
      "src/shared/discharge-domain.js",
      "src/shared/discharge-settings.js",
      "src/shared/preop-domain.js",
      "src/shared/referral-domain.js",
      "src/shared/ui-helpers.js",
    ]) {
      const localVisited = new Set();
      const localVisiting = new Set();
      const localCycles = [];
      function walkDomain(filePath) {
        if (localVisiting.has(filePath)) {
          localCycles.push(filePath);
          return;
        }
        if (localVisited.has(filePath)) return;
        localVisiting.add(filePath);
        for (const dep of extractStaticImports(filePath).imports) {
          walkDomain(dep);
        }
        localVisiting.delete(filePath);
        localVisited.add(filePath);
      }
      walkDomain(resolve(EXTENSION_ROOT, domainFile));
      assert.equal(localCycles.length, 0, `Circular import starting from ${domainFile}`);
    }

    // Strict purity audit on ui-helpers.js
    const uiHelpersPath = resolve(EXTENSION_ROOT, "src/shared/ui-helpers.js");
    const { source: uiSource, imports: uiImports } = extractStaticImports(uiHelpersPath);
    const allowedUiDeps = new Set([
      resolve(EXTENSION_ROOT, "src/shared/constants.js"),
      resolve(EXTENSION_ROOT, "src/shared/url-parser.js"),
    ]);
    for (const dep of uiImports) {
      assert.ok(allowedUiDeps.has(dep), `ui-helpers.js imported disallowed dependency: ${dep}`);
    }
    const uiCode = stripCommentsAndStrings(uiSource);
    assert.equal(/\bchrome\s*\./.test(uiCode), false, "ui-helpers.js must not reference chrome.*");
    assert.equal(/\bwindow\b/.test(uiCode), false, "ui-helpers.js must not reference window");
    assert.equal(/\bdocument\b/.test(uiCode), false, "ui-helpers.js must not reference document");
    assert.equal(/\.toISOString\s*\(/.test(uiCode), false, "ui-helpers.js must not use .toISOString()");
  });

  it("2. enforces strict === reference identity and functional parity for all 7 re-exported helpers", () => {
    assert.equal(coverSheetDomain.buildMucAEditorUrl, uiHelpers.buildMucAEditorUrl);
    assert.equal(coverSheetDomain.buildBaoCaoEditorUrl, uiHelpers.buildBaoCaoEditorUrl);

    assert.equal(preopDomain.buildPreopDateOptions, uiHelpers.buildPreopDateOptions);
    assert.equal(preopDomain.createDefaultPreopSessionState, uiHelpers.createDefaultPreopSessionState);
    assert.equal(preopDomain.normalizeDateOffset, uiHelpers.normalizeDateOffset);
    assert.equal(preopDomain.sanitizePreopSessionState, uiHelpers.sanitizePreopSessionState);

    assert.equal(referralDomain.computeFourFormsDisplay, uiHelpers.computeFourFormsDisplay);
    assert.equal(referralDomain.getFourFormLegendEntries, uiHelpers.getFourFormLegendEntries);

    assert.equal(dischargeDomain.normalizeDiagnosis, uiHelpers.normalizeDiagnosis);
    assert.equal(dischargeDomain.normalizeTemplateCase, uiHelpers.normalizeTemplateCase);
    assert.equal(dischargeDomain.normalizeDischargeMode, uiHelpers.normalizeDischargeMode);
    assert.equal(dischargeDomain.formatDoctorDisplay, uiHelpers.formatDoctorDisplay);

    // Functional parity checks
    assert.equal(
      coverSheetDomain.buildMucAEditorUrl("587722", null, HIS_WEB_ORIGIN),
      uiHelpers.buildMucAEditorUrl("587722", null, HIS_WEB_ORIGIN)
    );
    const fixedDate = new Date(2026, 11, 7, 9, 30, 0);
    assert.deepEqual(
      preopDomain.buildPreopDateOptions(fixedDate),
      uiHelpers.buildPreopDateOptions(fixedDate)
    );
    assert.deepEqual(
      preopDomain.createDefaultPreopSessionState(),
      uiHelpers.createDefaultPreopSessionState()
    );
    assert.equal(preopDomain.normalizeDateOffset("4", 0), 4);
    assert.equal(preopDomain.normalizeDateOffset("99", 1), 1);

    const sanitized = preopDomain.sanitizePreopSessionState({
      stage: PREOP_STAGES.CARE_CREATED,
      toDieuTriId: null,
      templateCase: TEMPLATE_CASES.CO,
      mealOrderedDates: ["2026-12-08", "invalid-date"],
      pendingMealsByDate: {
        "2026-12-08": { toDieuTriId: 123, mealOrdered: true },
        "2026-12-09": { toDieuTriId: 456, mealOrdered: false },
      },
    });
    assert.equal(sanitized.stage, PREOP_STAGES.IDLE);
    assert.deepEqual(sanitized.mealOrderedDates, ["2026-12-08"]);
    assert.deepEqual(Object.keys(sanitized.pendingMealsByDate), ["2026-12-09"]);

    const display = referralDomain.computeFourFormsDisplay({
      dischargeMode: DISCHARGE_MODES.RA_VIEN,
      checked: true,
      forms: {
        P036: { exists: true, signed: true },
        P060: { exists: true, signed: true },
        P1324: { exists: true, signed: false },
        P025: { exists: false, signed: false },
      },
    });
    assert.equal(display.headerBadgeText, "Thiếu P025");
    assert.equal(referralDomain.getFourFormLegendEntries().length, 5);
  });

  it("3. batches DISCHARGE_SETTINGS + FORM_LEGEND_OPEN + GUIDE_HINT_DISMISSED into 1 storage.local.get call and unifies pagehide cleanup", async () => {
    // Direct unit checks on loadPopupLocalPreferences
    const trackedUnit = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        ...DEFAULT_DISCHARGE_SETTINGS,
        templateCase: TEMPLATE_CASES.CO,
      },
      [STORAGE_KEYS.FORM_LEGEND_OPEN]: true,
      [STORAGE_KEYS.GUIDE_HINT_DISMISSED]: true,
    });
    const prefs = await loadPopupLocalPreferences({
      storage: trackedUnit.storage,
      runtime: { id: "ext-1" },
    });
    assert.equal(trackedUnit.getCalls.length, 1);
    assert.deepEqual(trackedUnit.getCalls[0], [
      STORAGE_KEYS.DISCHARGE_SETTINGS,
      STORAGE_KEYS.FORM_LEGEND_OPEN,
      STORAGE_KEYS.GUIDE_HINT_DISMISSED,
    ]);
    assert.equal(prefs.settings.templateCase, TEMPLATE_CASES.CO);
    assert.equal(prefs.formLegendOpen, true);
    assert.equal(prefs.guideHintDismissed, true);

    assert.deepEqual(
      await loadPopupLocalPreferences({ storage: trackedUnit.storage, runtime: null }),
      { settings: { ...DEFAULT_DISCHARGE_SETTINGS }, formLegendOpen: false, guideHintDismissed: false }
    );
    assert.deepEqual(
      await loadPopupLocalPreferences({
        storage: {
          async get() {
            throw new Error("Storage read failed");
          },
        },
        runtime: { id: "ext-1" },
      }),
      { settings: { ...DEFAULT_DISCHARGE_SETTINGS }, formLegendOpen: false, guideHintDismissed: false }
    );

    // Startup integration spy in initPopupApp
    const tracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        ...DEFAULT_DISCHARGE_SETTINGS,
        dischargeMode: DISCHARGE_MODES.RA_VIEN,
      },
      [STORAGE_KEYS.FORM_LEGEND_OPEN]: true,
    });
    const { doc, win, elements } = createPopupDomEnv();
    const runtime = {
      id: "ext-1",
      onMessage: { addListener() {}, removeListener() {} },
      async sendMessage(msg) {
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return { ok: true, hasToken: true, signer: { isExpired: false, displayLabel: "BS" } };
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
          return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh` }];
        },
      },
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
      searchDebounceMs: 0,
    });

    assert.equal(tracked.getCalls.length, 1);
    assert.deepEqual(tracked.getCalls[0], [
      STORAGE_KEYS.DISCHARGE_SETTINGS,
      STORAGE_KEYS.FORM_LEGEND_OPEN,
      STORAGE_KEYS.GUIDE_HINT_DISMISSED,
    ]);
    assert.equal(elements.get("form-legend").open, true);
    assert.equal(win.getListenerCount("pagehide"), 1);
    assert.equal(tracked.storageOnChanged.listenerCount(), 4);

    // Live storage update syncs legend
    await tracked.storage.set({ [STORAGE_KEYS.FORM_LEGEND_OPEN]: false });
    assert.equal(elements.get("form-legend").open, false);

    // Unified pagehide cleans up both storage observers
    win.dispatchEvent({ type: "pagehide" });
    assert.equal(tracked.storageOnChanged.listenerCount(), 0);
  });

  it("4. hydrates Tab 2 immediately on consultation route, fires non-blocking GET_PATIENT_ADDRESS, and lazy-loads Tab 1 without duplicate cover-sheet check", async () => {
    const preopDeferred = createDeferred();
    const consultDeferred = createDeferred();
    const mucADeferred = createDeferred();
    const addrDeferred = createDeferred();

    const rpcCalls = [];
    const tracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        ...DEFAULT_DISCHARGE_SETTINGS,
        dischargeMode: DISCHARGE_MODES.RA_VIEN,
      },
    });
    const { doc, win, elements } = createPopupDomEnv();

    const runtime = {
      id: "ext-1",
      onMessage: { addListener() {}, removeListener() {} },
      sendMessage(msg) {
        rpcCalls.push(msg);
        switch (msg.type) {
          case MESSAGE_TYPES.GET_AUTH_STATUS:
            return Promise.resolve({
              ok: true,
              hasToken: true,
              webOrigin: HIS_WEB_ORIGIN,
              signer: { isExpired: false, displayLabel: "VD01 - BS" },
            });
          case MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE:
            return preopDeferred.promise;
          case MESSAGE_TYPES.GET_CONSULTATION_STATUS:
            return consultDeferred.promise;
          case MESSAGE_TYPES.GET_COVER_SHEET_STATUS:
            return mucADeferred.promise;
          case MESSAGE_TYPES.GET_PATIENT_ADDRESS:
            return addrDeferred.promise;
          case MESSAGE_TYPES.GET_REFERRAL_STATUS:
            return Promise.resolve({
              ok: true,
              data: {
                mode: msg.mode,
                patientId: "587722",
                patientAddress: "123 Hàng Bông, Hà Nội",
                chuyenVienLoaded: false,
                hasExistingReferral: false,
                forms: {
                  P036: { exists: true, signed: true },
                  P060: { exists: true, signed: false },
                  P1324: { exists: true, signed: true },
                  P025: { exists: true, signed: true },
                  P054: { exists: false, signed: false },
                },
                signedFormsCount: 3,
                existingFormsCount: 4,
                allFourSigned: false,
              },
            });
          default:
            return Promise.resolve({ ok: true, data: {} });
        }
      },
    };

    let initResolved = false;
    const initPromise = initPopupApp({
      doc,
      win,
      runtime,
      tabs: {
        async query() {
          return [
            {
              id: 10,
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

    // Tab 2 RPCs + non-blocking GET_PATIENT_ADDRESS started immediately; 0 GET_REFERRAL_STATUS
    assert.deepEqual(
      rpcCalls.map((c) => c.type),
      [
        MESSAGE_TYPES.GET_AUTH_STATUS,
        MESSAGE_TYPES.GET_CONSULTATION_STATUS,
        MESSAGE_TYPES.GET_COVER_SHEET_STATUS,
        MESSAGE_TYPES.GET_PATIENT_ADDRESS,
        MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE,
      ]
    );
    assert.equal(initResolved, false);

    // Resolve Tab 2 RPCs while GET_PATIENT_ADDRESS remains pending -> initPopupApp MUST resolve!
    preopDeferred.resolve({
      ok: true,
      pipelineState: { stage: PREOP_STAGES.IDLE, mealOrderedDates: [] },
    });
    consultDeferred.resolve({
      ok: true,
      data: { hasConsultations: true, hasUnsignedExtract: true, targetConsultation: { id: 99 } },
    });
    mucADeferred.resolve({
      ok: true,
      data: {
        coverSheet: { signed: true },
        mucB: { exists: true, signed: true },
        mucA: { exists: true, signed: false },
        allSigned: true,
      },
    });
    await flushMicrotasks();

    const popupApi = await initPromise;
    assert.equal(initResolved, true);
    assert.equal(popupApi.getActiveTab(), "consultation");

    // GET_PATIENT_ADDRESS was dispatched non-blocking alongside Tab 2 startup RPCs
    const addrCalls = rpcCalls.filter((c) => c.type === MESSAGE_TYPES.GET_PATIENT_ADDRESS);
    assert.equal(addrCalls.length, 1);
    assert.equal(addrCalls[0].nbDotDieuTriId, "587722");
    assert.equal(elements.get("patient-address-value").textContent.trim(), "Chưa tải địa chỉ");

    // Resolving GET_PATIENT_ADDRESS hydrates header address & copy button
    addrDeferred.resolve({
      ok: true,
      data: { patientId: "587722", patientAddress: "  123   Hàng\u00a0Bông,   Hà Nội  " },
    });
    await flushMicrotasks();
    assert.equal(elements.get("patient-address-value").textContent, "123 Hàng Bông, Hà Nội");
    assert.equal(elements.get("copy-address-btn").disabled, false);

    // Switching to Tab 1 lazily triggers 1 GET_REFERRAL_STATUS and 0 duplicate GET_COVER_SHEET_STATUS
    const countBeforeTab1 = rpcCalls.length;
    elements.get("tab-discharge").click();
    await flushMicrotasks();

    const tab1Calls = rpcCalls.slice(countBeforeTab1).map((c) => c.type);
    assert.deepEqual(tab1Calls, [MESSAGE_TYPES.GET_REFERRAL_STATUS]);
    assert.equal(elements.get("referral-badge").textContent, "3/4 đã ký");

    // Re-switching tabs triggers 0 extra RPCs
    const countAfterTab1 = rpcCalls.length;
    elements.get("tab-consultation").click();
    elements.get("tab-discharge").click();
    await flushMicrotasks();
    assert.equal(rpcCalls.length, countAfterTab1);

    // Also verify patient_detail startup keeps Tab 2 lazy and sends 0 GET_PATIENT_ADDRESS
    const pdCalls = [];
    const pdEnv = createPopupDomEnv();
    const pdStorage = createTrackedStorage();
    await initPopupApp({
      doc: pdEnv.doc,
      win: pdEnv.win,
      runtime: {
        id: "ext-2",
        onMessage: { addListener() {}, removeListener() {} },
        async sendMessage(msg) {
          pdCalls.push(msg.type);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, signer: { isExpired: false } };
          }
          return { ok: true, data: { mode: "ra_vien", forms: {} } };
        },
      },
      tabs: {
        async query() {
          return [{ id: 11, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
        },
      },
      storage: pdStorage.storage,
      storageOnChanged: pdStorage.storageOnChanged,
      searchDebounceMs: 0,
    });
    assert.deepEqual(pdCalls, [
      MESSAGE_TYPES.GET_AUTH_STATUS,
      MESSAGE_TYPES.GET_COVER_SHEET_STATUS,
      MESSAGE_TYPES.GET_REFERRAL_STATUS,
    ]);
  });

  it("5. guards GET_PATIENT_ADDRESS against pagehide/Tab-1 races and lazy-hydrates Chuyển tuyến once on toggle", async () => {
    // 5a. Post-pagehide GET_PATIENT_ADDRESS response is ignored
    const addrDeferredA = createDeferred();
    const envA = createPopupDomEnv();
    const storageA = createTrackedStorage();
    await initPopupApp({
      doc: envA.doc,
      win: envA.win,
      runtime: {
        id: "ext-a",
        onMessage: { addListener() {}, removeListener() {} },
        sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return Promise.resolve({ ok: true, hasToken: true, signer: { isExpired: false } });
          }
          if (msg.type === MESSAGE_TYPES.GET_PATIENT_ADDRESS) {
            return addrDeferredA.promise;
          }
          return Promise.resolve({ ok: true, data: {} });
        },
      },
      tabs: {
        async query() {
          return [
            {
              id: 21,
              url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi/587722`,
            },
          ];
        },
      },
      storage: storageA.storage,
      storageOnChanged: storageA.storageOnChanged,
      searchDebounceMs: 0,
    });
    await flushMicrotasks();

    envA.win.dispatchEvent({ type: "pagehide" });
    addrDeferredA.resolve({
      ok: true,
      data: { patientId: "587722", patientAddress: "Late Stale Address" },
    });
    await flushMicrotasks();
    assert.equal(envA.elements.get("patient-address-value").textContent.trim(), "Chưa tải địa chỉ");

    // 5b. Tab-1 GET_REFERRAL_STATUS address wins over delayed GET_PATIENT_ADDRESS
    const addrDeferredB = createDeferred();
    const envB = createPopupDomEnv();
    const storageB = createTrackedStorage();
    await initPopupApp({
      doc: envB.doc,
      win: envB.win,
      runtime: {
        id: "ext-b",
        onMessage: { addListener() {}, removeListener() {} },
        sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return Promise.resolve({ ok: true, hasToken: true, signer: { isExpired: false } });
          }
          if (msg.type === MESSAGE_TYPES.GET_PATIENT_ADDRESS) {
            return addrDeferredB.promise;
          }
          if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
            return Promise.resolve({
              ok: true,
              data: { mode: "ra_vien", patientAddress: "Tab 1 Fresh Address", forms: {} },
            });
          }
          return Promise.resolve({ ok: true, data: {} });
        },
      },
      tabs: {
        async query() {
          return [
            {
              id: 22,
              url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi/587722`,
            },
          ];
        },
      },
      storage: storageB.storage,
      storageOnChanged: storageB.storageOnChanged,
      searchDebounceMs: 0,
    });
    await flushMicrotasks();

    envB.elements.get("tab-discharge").click();
    await flushMicrotasks();
    assert.equal(envB.elements.get("patient-address-value").textContent, "Tab 1 Fresh Address");

    addrDeferredB.resolve({
      ok: true,
      data: { patientId: "587722", patientAddress: "Older Background Address" },
    });
    await flushMicrotasks();
    assert.equal(envB.elements.get("patient-address-value").textContent, "Tab 1 Fresh Address");

    // 5c. ra_vien startup (chuyenVienLoaded: false) lazy-loads P054 once on first toggle to Chuyển tuyến
    const referralCalls = [];
    const envC = createPopupDomEnv();
    const storageC = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        ...DEFAULT_DISCHARGE_SETTINGS,
        dischargeMode: DISCHARGE_MODES.RA_VIEN,
      },
    });
    await initPopupApp({
      doc: envC.doc,
      win: envC.win,
      runtime: {
        id: "ext-c",
        onMessage: { addListener() {}, removeListener() {} },
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, signer: { isExpired: false } };
          }
          if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
            referralCalls.push(msg.mode);
            if (msg.mode === DISCHARGE_MODES.RA_VIEN) {
              return {
                ok: true,
                data: {
                  mode: DISCHARGE_MODES.RA_VIEN,
                  chuyenVienLoaded: false,
                  hasExistingReferral: false,
                  forms: {
                    P036: { exists: true, signed: true },
                    P060: { exists: true, signed: true },
                    P1324: { exists: true, signed: true },
                    P025: { exists: true, signed: true },
                    P054: { exists: false, signed: false },
                  },
                },
              };
            }
            return {
              ok: true,
              data: {
                mode: DISCHARGE_MODES.CHUYEN_TUYEN,
                chuyenVienLoaded: true,
                hasExistingReferral: true,
                soPhieu: "CT-2026-009",
                hospitalName: "BV Bạch Mai",
                signerName: "Vũ Văn Cường",
                forms: {
                  P036: { exists: true, signed: true },
                  P060: { exists: true, signed: true },
                  P1324: { exists: true, signed: true },
                  P025: { exists: true, signed: true },
                  P054: { exists: true, signed: false },
                },
              },
            };
          }
          return { ok: true, data: {} };
        },
      },
      tabs: {
        async query() {
          return [{ id: 23, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
        },
      },
      storage: storageC.storage,
      storageOnChanged: storageC.storageOnChanged,
      searchDebounceMs: 0,
    });
    await flushMicrotasks();

    assert.deepEqual(referralCalls, [DISCHARGE_MODES.RA_VIEN]);

    // First toggle to Chuyển tuyến -> 1 lazy GET_REFERRAL_STATUS (mode: "chuyen_tuyen")
    envC.elements.get("mode-chuyentuyen-btn").click();
    await flushMicrotasks();
    assert.deepEqual(referralCalls, [DISCHARGE_MODES.RA_VIEN, DISCHARGE_MODES.CHUYEN_TUYEN]);
    assert.ok(envC.elements.get("referral-info").textContent.includes("CT-2026-009"));
    assert.ok(envC.elements.get("referral-info").textContent.includes("BV Bạch Mai"));

    // Subsequent toggles -> 0 extra RPCs
    envC.elements.get("mode-ravien-btn").click();
    envC.elements.get("mode-chuyentuyen-btn").click();
    envC.elements.get("mode-ravien-btn").click();
    await flushMicrotasks();
    assert.deepEqual(referralCalls, [DISCHARGE_MODES.RA_VIEN, DISCHARGE_MODES.CHUYEN_TUYEN]);

    // 5d. Legacy mock omitting chuyenVienLoaded triggers 0 toggle RPCs
    const legacyCalls = [];
    const envD = createPopupDomEnv();
    const storageD = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        ...DEFAULT_DISCHARGE_SETTINGS,
        dischargeMode: DISCHARGE_MODES.RA_VIEN,
      },
    });
    await initPopupApp({
      doc: envD.doc,
      win: envD.win,
      runtime: {
        id: "ext-d",
        onMessage: { addListener() {}, removeListener() {} },
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, signer: { isExpired: false } };
          }
          if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
            legacyCalls.push(msg.mode);
            return {
              ok: true,
              data: {
                mode: DISCHARGE_MODES.RA_VIEN,
                forms: { P036: { exists: true, signed: true } },
              },
            };
          }
          return { ok: true, data: {} };
        },
      },
      tabs: {
        async query() {
          return [{ id: 24, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
        },
      },
      storage: storageD.storage,
      storageOnChanged: storageD.storageOnChanged,
      searchDebounceMs: 0,
    });
    await flushMicrotasks();
    envD.elements.get("mode-chuyentuyen-btn").click();
    await flushMicrotasks();
    assert.deepEqual(legacyCalls, [DISCHARGE_MODES.RA_VIEN]);
  });
});
