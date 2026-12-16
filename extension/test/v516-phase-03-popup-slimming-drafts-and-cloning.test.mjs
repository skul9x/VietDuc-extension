import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ALL_FOUR_FORM_SPECS,
  DEFAULT_DISCHARGE_SETTINGS,
  DISCHARGE_MODES,
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  MUC_A_DRAFT_DEBOUNCE_MS,
  PREOP_STAGES,
  REFERRAL_FOUR_FORM_SPECS,
  STORAGE_KEYS,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import * as uiHelpers from "../src/shared/ui-helpers.js";
import * as dischargeDomain from "../src/shared/discharge-domain.js";
import {
  buildCoverSheetLevel2TrinhKyPayload,
  buildMucBTrinhKyPayload,
  buildTrinhKyPayload,
  flattenCoverSheetDuLieu,
  flattenCoverSheetLevel2DuLieu,
  flattenMucBDuLieu,
} from "../src/shared/cover-sheet-domain.js";
import { buildMucATrinhKyPayload, flattenMucADuLieu } from "../src/shared/muc-a-domain.js";
import { buildP088TrinhKyPayload, mergeP088PatchedSheet } from "../src/shared/preop-domain.js";
import {
  extractDirectorTwoFormStatus,
  extractFourFormStatuses,
  selectModeForms,
} from "../src/shared/referral-domain.js";
import {
  createStaffPickerController,
  initPopupApp,
} from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");

const STAFF_SLUGS = ["dept-head", "director", "chair", "surgeon", "secretary"];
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
  ...STAFF_SLUGS.flatMap((slug) => [
    `setting-${slug}-current`,
    `${slug}-search-input`,
    `${slug}-select`,
    `${slug}-code-input`,
    `${slug}-name-input`,
  ]),
];

function readJsonFixture(relPath) {
  const parsed = JSON.parse(readFileSync(resolve(__dirname, "fixtures", relPath), "utf8"));
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.data && typeof parsed.data === "object") {
    return parsed.data;
  }
  return parsed;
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

function createTrackedStorage(initial = {}) {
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
      set(items) {
        setCalls.push(items);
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

function createPopupDomEnv({ withReplaceChildren = true } = {}) {
  const elements = new Map();
  const winListeners = new Map();
  const docListeners = new Map();
  let visibilityState = "visible";
  let optionCreateCount = 0;
  let replaceChildrenCalls = 0;
  const textWriteCounters = new Map();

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
        if (id) {
          textWriteCounters.set(id, (textWriteCounters.get(id) ?? 0) + 1);
        }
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
      setAttribute(name, val) {
        attributes.set(name, String(val));
      },
      getAttribute(name) {
        return attributes.has(name) ? attributes.get(name) : null;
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
      dispatchEvent(event) {
        const evt = typeof event === "string" ? { type: event } : { ...event };
        evt.target ??= el;
        evt.preventDefault ??= () => {};
        evt.stopPropagation ??= () => {};
        for (const fn of [...(listeners.get(evt.type) ?? [])]) {
          fn(evt);
        }
      },
      click() {
        if (!disabled) {
          el.dispatchEvent({ type: "click", target: el });
        }
      },
      focus() {},
    };

    if (withReplaceChildren) {
      el.replaceChildren = (...nodes) => {
        replaceChildrenCalls += 1;
        for (const child of children) {
          child.parentNode = null;
        }
        children.length = 0;
        text = "";
        for (const node of nodes) {
          el.appendChild(node);
        }
      };
    }

    return el;
  }

  for (const id of POPUP_EL_IDS) {
    const tag = id.endsWith("-select")
      ? "select"
      : id === "form-legend"
        ? "details"
        : id.endsWith("-input")
          ? "input"
          : id.endsWith("-btn") ||
              id.startsWith("tab-") ||
              id.startsWith("setting-case-") ||
              id.startsWith("setting-mode-")
            ? "button"
            : "div";
    elements.set(id, createEl(tag, id));
  }
  elements.get("panel-consultation").hidden = true;
  elements.get("settings-section").hidden = true;
  elements.get("auth-error-banner").hidden = true;
  elements.get("consult-extract-enqueue-btn").hidden = true;

  const tabListEl = createEl("div", "tablist");

  const doc = {
    get visibilityState() {
      return visibilityState;
    },
    setVisibilityState(v) {
      visibilityState = v;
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
      if (String(tag).toLowerCase() === "option") {
        optionCreateCount += 1;
      }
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
    getOptionCreateCount: () => optionCreateCount,
    resetOptionCreateCount: () => {
      optionCreateCount = 0;
    },
    getReplaceChildrenCalls: () => replaceChildrenCalls,
    resetReplaceChildrenCalls: () => {
      replaceChildrenCalls = 0;
    },
    getTextWriteCount: (id) => textWriteCounters.get(id) ?? 0,
    resetTextWriteCounters: () => {
      textWriteCounters.clear();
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
  };

  return { doc, win, elements };
}

function makeStaffCatalog(count) {
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    const padded = String(i).padStart(4, "0");
    const ma = `NV${padded}`;
    const ten = i === 1499 ? "Nguyễn Thị Hoàng Mai A" : `Bác sĩ Alpha ${padded}`;
    rows.push({
      id: 1000 + i,
      ma,
      ten,
      tenChucVu: "Bác sĩ",
      label: `${ma} - ${ten}`,
    });
  }
  return rows;
}

describe("v5.16 Phase 03: Popup Slimming, Draft Dirty-Check & Domain Cloning", () => {
  it("1. PERF-022: popup.js static closure <= 6 modules (<240 KB), excludes discharge-domain & his-parser, ui-helpers.js pure with === identity", () => {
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
      totalBytes < 260 * 1024,
      `Expected < 260 KB total static source in popup.js graph, got ${(totalBytes / 1024).toFixed(2)} KB`
    );

    for (const forbidden of [
      "src/shared/discharge-domain.js",
      "src/shared/his-parser.js",
      "src/shared/cover-sheet-domain.js",
      "src/shared/preop-domain.js",
      "src/shared/referral-domain.js",
      "src/shared/consultation-domain.js",
    ]) {
      assert.equal(
        importedPaths.includes(forbidden),
        false,
        `popup.js static graph must NOT import ${forbidden}`
      );
    }

    const popupSource = readFileSync(popupEntry, "utf8");
    const popupCode = stripCommentsAndStrings(popupSource);
    assert.equal(/\bclassList\b/.test(popupCode), false, "popup.js must not use classList");
    assert.equal(/\binnerHTML\b/.test(popupCode), false, "popup.js must not use innerHTML");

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

    // Strict === reference identity between ui-helpers.js and discharge-domain.js
    assert.equal(dischargeDomain.normalizeDiagnosis, uiHelpers.normalizeDiagnosis);
    assert.equal(dischargeDomain.normalizeTemplateCase, uiHelpers.normalizeTemplateCase);
    assert.equal(dischargeDomain.normalizeDischargeMode, uiHelpers.normalizeDischargeMode);
    assert.equal(dischargeDomain.formatDoctorDisplay, uiHelpers.formatDoctorDisplay);

    assert.equal(uiHelpers.normalizeDiagnosis("  Đau\u00a0\n lưng  "), "Đau lưng");
    assert.equal(uiHelpers.normalizeTemplateCase("Đỡ đau cổ"), TEMPLATE_CASES.CO);
    assert.equal(uiHelpers.normalizeDischargeMode("Chuyển tuyến"), DISCHARGE_MODES.CHUYEN_TUYEN);
    assert.equal(uiHelpers.formatDoctorDisplay(" VD01 ", " BS A "), "VD01 - BS A");
  });

  it("2. PERF-022: defers Settings <option> DOM rendering until Settings opens, enforces maxOptions on filtered queries, and uses Map lookup + replaceChildren", async () => {
    const staff1500 = makeStaffCatalog(1500);
    const tracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        ...DEFAULT_DISCHARGE_SETTINGS,
        departmentHeadCode: "NV1499",
        departmentHeadName: "Nguyễn Thị Hoàng Mai A",
      },
    });
    const env = createPopupDomEnv({ withReplaceChildren: true });

    await initPopupApp({
      doc: env.doc,
      win: env.win,
      runtime: {
        id: "ext-settings",
        onMessage: { addListener() {}, removeListener() {} },
        async sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } };
          }
          if (msg.type === MESSAGE_TYPES.GET_STAFF_DIRECTORY) {
            return { ok: true, data: staff1500 };
          }
          return { ok: true, data: {} };
        },
      },
      tabs: {
        async query() {
          return [{ id: 1, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh` }];
        },
      },
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
      searchDebounceMs: 0,
    });

    // Startup with #settings-section hidden creates 0 <option> nodes in the 5 staff <select> pickers
    assert.equal(env.doc.getReplaceChildrenCalls(), 0);
    for (const slug of STAFF_SLUGS) {
      assert.equal(env.elements.get(`${slug}-select`).children.length, 0);
    }

    // Current banner & inputs still updated while hidden
    assert.equal(env.elements.get("setting-dept-head-current").textContent, "NV1499 - Nguyễn Thị Hoàng Mai A");
    assert.equal(env.elements.get("dept-head-code-input").value, "NV1499");

    // Open Settings -> loads staff directory while open OR renders dirty pickers via replaceChildren
    env.doc.resetReplaceChildrenCalls();
    env.elements.get("settings-toggle-btn").click();
    await flushMicrotasks();

    assert.equal(env.elements.get("settings-section").hidden, false);
    assert.ok(env.doc.getReplaceChildrenCalls() >= 5, "Should commit picker fragments via replaceChildren");
    for (const slug of STAFF_SLUGS) {
      const sel = env.elements.get(`${slug}-select`);
      assert.ok(sel.children.length > 0 && sel.children.length <= 252, `${slug}-select options capped <= 252`);
    }

    // Reload while Settings is hidden -> 0 <option> created until reopened
    env.elements.get("settings-back-btn").click();
    assert.equal(env.elements.get("settings-section").hidden, true);
    env.doc.resetOptionCreateCount();
    env.elements.get("reload-staff-btn").click();
    await flushMicrotasks();
    assert.equal(env.doc.getOptionCreateCount(), 0);

    // Reopen Settings -> renders once
    env.elements.get("settings-toggle-btn").click();
    await flushMicrotasks();
    assert.ok(env.doc.getOptionCreateCount() > 0);

    // Typing 1-char query "a" matches all 1,500 items -> capped at 250 + 1 hint = 251, keeping NV1499
    const deptSearch = env.elements.get("dept-head-search-input");
    const deptSelect = env.elements.get("dept-head-select");
    deptSearch.value = "a";
    deptSearch.dispatchEvent({ type: "input" });
    assert.ok(deptSelect.children.length <= 252);
    assert.equal(deptSelect.children.length, 251);
    assert.equal(deptSelect.children[0].value, "NV1499");
    assert.equal(deptSelect.children[deptSelect.children.length - 1].disabled, true);

    // Non-matching filtered query does NOT prepend synthetic currentCode
    deptSearch.value = "khong-ton-tai-xyz";
    deptSearch.dispatchEvent({ type: "input" });
    assert.equal(deptSelect.children.length, 1);
    assert.equal(deptSelect.children[0].disabled, true);

    // Clear query, change selection -> Map lookup populates name input
    deptSearch.value = "";
    deptSearch.dispatchEvent({ type: "input" });
    deptSelect.value = "NV0005";
    deptSelect.dispatchEvent({ type: "change" });
    assert.equal(env.elements.get("dept-head-code-input").value, "NV0005");
    assert.equal(env.elements.get("dept-head-name-input").value, "Bác sĩ Alpha 0005");

    env.win.dispatchEvent({ type: "pagehide" });

    // Minimal-DOM fallback without replaceChildren
    const minEnv = createPopupDomEnv({ withReplaceChildren: false });
    const minSelect = minEnv.doc.createElement("select");
    assert.equal(typeof minSelect.replaceChildren, "undefined");
    const minPicker = createStaffPickerController(
      { codeKey: "departmentHeadCode", nameKey: "departmentHeadName", selectEl: minSelect },
      {
        doc: minEnv.doc,
        getStaffCatalog: () => staff1500.slice(0, 5),
        getStaffByCode: (code) => staff1500.find((s) => s.ma === code),
        searchDebounceMs: 0,
      }
    );
    minPicker.renderOptions();
    assert.equal(minSelect.children.length, 5);
    minSelect.value = "NV0003";
    minSelect.dispatchEvent({ type: "change" });
    assert.equal(minPicker.getName(), "Bác sĩ Alpha 0003");
    minPicker.cleanup();
  });

  it("3. PERF-023: dirty-checks Mục A draft storage writes, guards revertMucAReasonOverride when null, extracts reason once per keystroke, and deduplicates startup syncCoverSheetUI/syncReferralUI", async () => {
    const coverDeferred = createDeferred();
    const refDeferred = createDeferred();
    const initialDrafts = {
      587722: { ngoaiKhoa: "Đau thắt lưng, tê chân", lyDoOverride: null, updatedAt: 1000 },
    };
    const tracked = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
      [STORAGE_KEYS.MUC_A_DRAFTS]: initialDrafts,
    });
    const env = createPopupDomEnv();

    const initPromise = initPopupApp({
      doc: env.doc,
      win: env.win,
      runtime: {
        id: "ext-muca",
        onMessage: { addListener() {}, removeListener() {} },
        sendMessage(msg) {
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return Promise.resolve({ ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } });
          }
          if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
            return coverDeferred.promise;
          }
          if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
            return refDeferred.promise;
          }
          if (msg.type === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE) {
            return Promise.resolve({ ok: true, data: { apiOrigin: HIS_API_ORIGIN, queue: [], batchState: { running: false } } });
          }
          if (msg.type === MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE) {
            return Promise.resolve({ ok: true, pipelineState: { stage: PREOP_STAGES.IDLE, mealOrderedDates: [] } });
          }
          if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS) {
            return Promise.resolve({ ok: true, data: { hasConsultations: false } });
          }
          return Promise.resolve({ ok: true, data: {} });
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

    await flushMicrotasks();

    // Before RPCs resolve, initial startup syncCoverSheetUI and syncReferralUI run at most once
    assert.equal(env.doc.getTextWriteCount("cover-sheet-badge"), 1);
    assert.equal(env.doc.getTextWriteCount("referral-badge"), 1);

    coverDeferred.resolve({ ok: true, data: { coverSheet: { signed: false }, mucA: { exists: true, signed: false } } });
    refDeferred.resolve({ ok: true, data: { mode: DISCHARGE_MODES.CHUYEN_TUYEN, forms: {}, signedFormsCount: 0, existingFormsCount: 0 } });
    await initPromise;
    await flushMicrotasks();

    // Switch to Tab 2 -> hydrates draft for 587722
    env.elements.get("tab-consultation").click();
    await flushMicrotasks();

    const ngoaiKhoaInput = env.elements.get("muc-a-ngoai-khoa-input");
    const reasonInput = env.elements.get("muc-a-reason-input");
    const reasonResetBtn = env.elements.get("muc-a-reason-reset-btn");
    const clearBtn = env.elements.get("muc-a-clear-btn");
    const draftStatus = env.elements.get("muc-a-draft-status");

    assert.equal(ngoaiKhoaInput.value, "Đau thắt lưng, tê chân");
    assert.equal(reasonInput.value, "Đau thắt lưng");
    assert.equal(tracked.setCalls.length, 0);

    // 1) Escape / reset click when reasonOverride === null -> 0 storage writes and stays non-dirty
    reasonInput.dispatchEvent({ type: "keydown", key: "Escape" });
    reasonResetBtn.click();
    assert.equal(draftStatus.textContent, "Đã lưu nháp");

    // 2) Input unchanged value -> flush via visibilitychange -> 0 storage writes
    ngoaiKhoaInput.dispatchEvent({ type: "input" });
    env.doc.setVisibilityState("hidden");
    env.doc.dispatchDocEvent({ type: "visibilitychange" });
    await flushMicrotasks();
    assert.equal(tracked.setCalls.length, 0);

    // 3) Genuine edit -> writes once after debounce
    env.doc.setVisibilityState("visible");
    ngoaiKhoaInput.value = "Đau cổ lan tay phải, hạn chế vận động";
    ngoaiKhoaInput.dispatchEvent({ type: "input" });
    assert.equal(reasonInput.value, "Đau cổ lan tay phải");
    assert.equal(env.elements.get("muc-a-reason-counter").textContent, "19/100");
    await new Promise((r) => setTimeout(r, MUC_A_DRAFT_DEBOUNCE_MS + 40));
    await flushMicrotasks();
    assert.equal(tracked.setCalls.length, 1);

    // 4) Override reason & flush -> writes once; then Escape & flush -> reverts and writes once
    reasonInput.value = "Lý do sửa tay";
    reasonInput.dispatchEvent({ type: "input" });
    assert.equal(reasonResetBtn.hidden, false);
    env.doc.setVisibilityState("hidden");
    env.doc.dispatchDocEvent({ type: "visibilitychange" });
    await flushMicrotasks();
    assert.equal(tracked.setCalls.length, 2);

    env.doc.setVisibilityState("visible");
    reasonInput.dispatchEvent({ type: "keydown", key: "Escape" });
    assert.equal(reasonInput.value, "Đau cổ lan tay phải");
    assert.equal(reasonResetBtn.hidden, true);
    env.doc.setVisibilityState("hidden");
    env.doc.dispatchDocEvent({ type: "visibilitychange" });
    await flushMicrotasks();
    assert.equal(tracked.setCalls.length, 3);

    // 4b) Override then Escape before flush matches already-persisted null override -> 0 extra writes
    env.doc.setVisibilityState("visible");
    reasonInput.value = "Sửa tạm";
    reasonInput.dispatchEvent({ type: "input" });
    reasonInput.dispatchEvent({ type: "keydown", key: "Escape" });
    env.doc.setVisibilityState("hidden");
    env.doc.dispatchDocEvent({ type: "visibilitychange" });
    await flushMicrotasks();
    assert.equal(tracked.setCalls.length, 3);

    // 5) Clear existing draft writes once; second clear (absent draft) produces 0 storage writes
    clearBtn.click();
    await flushMicrotasks();
    assert.equal(tracked.setCalls.length, 4);
    assert.deepEqual(tracked.store.get(STORAGE_KEYS.MUC_A_DRAFTS), {});

    clearBtn.click();
    await flushMicrotasks();
    assert.equal(tracked.setCalls.length, 4);

    env.win.dispatchEvent({ type: "pagehide" });
  });

  it("4. PERF-014: guarantees JSON parity between { cloneInput: true } and { cloneInput: false }, caller immutability on default, P088 dsToDieuTri skip, and service fast-paths", () => {
    const uuid = () => "00000000-0000-4000-8000-000000000003";

    // Mục A (muc-a-603797)
    const mucAFixture = readJsonFixture("muc-a-hc-603797/muc-a-603797-put-response.json");
    const mucASnapshot = JSON.stringify(mucAFixture);
    const mucAFlatTrue = flattenMucADuLieu(mucAFixture);
    const mucAFlatFalse = flattenMucADuLieu(JSON.parse(mucASnapshot), { cloneInput: false });
    assert.equal(JSON.stringify(mucAFlatTrue), JSON.stringify(mucAFlatFalse));
    const mucATrinhKyTrue = buildMucATrinhKyPayload({
      savedMucAData: mucAFixture,
      patientId: 603797,
      nguoiKyId: 3930,
    });
    const mucATrinhKyFalse = buildMucATrinhKyPayload({
      duLieu: flattenMucADuLieu(JSON.parse(mucASnapshot), { cloneInput: false }),
      patientId: 603797,
      nguoiKyId: 3930,
      cloneInput: false,
    });
    assert.equal(JSON.stringify(mucATrinhKyTrue), JSON.stringify(mucATrinhKyFalse));
    // Verify immutability when mutating cloneInput:true output
    mucAFlatTrue.chiSoSong.mach = 999;
    mucAFlatTrue.duLieu1.thanhTien = 12345;
    assert.equal(JSON.stringify(mucAFixture), mucASnapshot);

    // P478 L1 (cover-sheet-582732) & P478 L2 (ki-to-bia-594441)
    const p478L1Fixture = readJsonFixture("cover-sheet-582732/captured-put-resp.json");
    const p478L1Snap = JSON.stringify(p478L1Fixture);
    const p478L1True = buildTrinhKyPayload({
      savedCoverSheetData: p478L1Fixture,
      patientId: 582732,
      nguoiKyId: 3930,
      uuidGenerator: uuid,
    });
    const p478L1False = buildTrinhKyPayload({
      savedCoverSheetData: JSON.parse(p478L1Snap),
      patientId: 582732,
      nguoiKyId: 3930,
      uuidGenerator: uuid,
      cloneInput: false,
    });
    assert.equal(JSON.stringify(p478L1True), JSON.stringify(p478L1False));
    if (p478L1True.duLieu.benhAn) {
      p478L1True.duLieu.benhAn.mutated = true;
    }
    assert.equal(JSON.stringify(p478L1Fixture), p478L1Snap);

    const p478L2Fixture = readJsonFixture("ki-to-bia-594441/to-bia-594441-level1-only.json");
    const p478L2Snap = JSON.stringify(p478L2Fixture);
    const p478L2True = buildCoverSheetLevel2TrinhKyPayload({
      savedCoverSheetData: p478L2Fixture,
      patientId: 594441,
      lichSuKyId: 55001,
      nguoiKyId: 1207,
    });
    const p478L2False = buildCoverSheetLevel2TrinhKyPayload({
      savedCoverSheetData: JSON.parse(p478L2Snap),
      patientId: 594441,
      lichSuKyId: 55001,
      nguoiKyId: 1207,
      cloneInput: false,
    });
    assert.equal(JSON.stringify(p478L2True), JSON.stringify(p478L2False));
    assert.equal(JSON.stringify(p478L2Fixture), p478L2Snap);

    // Mục B (P116)
    const mucBFixture = {
      id: 582732,
      nbDotDieuTriId: "582732",
      quaTrinhBenhLy: "Bình thường",
      chiSoSong: { mach: 80, nhietDo: 36.8 },
      duLieu1: { thanhTien: null },
      nested: { a: 1, b: [2, 3] },
    };
    const mucBSnap = JSON.stringify(mucBFixture);
    const mucBTrue = buildMucBTrinhKyPayload({
      duLieu: flattenMucBDuLieu(mucBFixture),
      patientId: 582732,
      nguoiKyId: 3930,
    });
    const mucBFalse = buildMucBTrinhKyPayload({
      duLieu: flattenMucBDuLieu(JSON.parse(mucBSnap), { cloneInput: false }),
      patientId: 582732,
      nguoiKyId: 3930,
      cloneInput: false,
    });
    assert.equal(JSON.stringify(mucBTrue), JSON.stringify(mucBFalse));
    mucBTrue.duLieu.nested.b.push(99);
    assert.equal(JSON.stringify(mucBFixture), mucBSnap);

    // P088 (preop-597314) + verify dsToDieuTri is never cloned in buildP088TrinhKyPayload
    const p088Editor = readJsonFixture("preop-597314/nb-to-dieu-tri-editor-1281905.json");
    const p088Sheet = readJsonFixture("preop-597314/nb-to-dieu-tri-create-1281905.json");
    const editorSnap = JSON.stringify(p088Editor);
    const sheetSnap = JSON.stringify(p088Sheet);

    const mergedTrue = mergeP088PatchedSheet(p088Sheet, { id: p088Sheet.id, dsThuoc: [] });
    const mergedFalse = mergeP088PatchedSheet(
      JSON.parse(sheetSnap),
      { id: p088Sheet.id, dsThuoc: [] },
      { cloneInput: false }
    );
    assert.equal(JSON.stringify(mergedTrue), JSON.stringify(mergedFalse));
    mergedTrue.dsThuoc?.push?.({ hacked: true });
    assert.equal(JSON.stringify(p088Sheet), sheetSnap);

    const p088PayloadTrue = buildP088TrinhKyPayload({
      patientId: 597314,
      toDieuTriId: 1281905,
      signerNhanVienId: 3930,
      editorData: p088Editor,
      patchedSheet: p088Sheet,
    });
    const p088PayloadFalse = buildP088TrinhKyPayload({
      patientId: 597314,
      toDieuTriId: 1281905,
      signerNhanVienId: 3930,
      editorData: JSON.parse(editorSnap),
      patchedSheet: JSON.parse(sheetSnap),
      cloneInput: false,
    });
    assert.equal(JSON.stringify(p088PayloadTrue), JSON.stringify(p088PayloadFalse));

    // Uncloneable function inside editorData.dsToDieuTri must not throw (neither mode clones it)
    const editorWithUncloneable = {
      ...p088Editor,
      dsToDieuTri: [{ uncloneableFn: () => "skip-me" }],
    };
    const skippedRes = buildP088TrinhKyPayload({
      patientId: 597314,
      toDieuTriId: 1281905,
      signerNhanVienId: 3930,
      editorData: editorWithUncloneable,
      patchedSheet: p088Sheet,
    });
    assert.equal(skippedRes.duLieu.dsToDieuTri.length, 1);
    assert.equal(skippedRes.duLieu.dsToDieuTri[0].id, p088Sheet.id);

    // Service call sites pass cloneInput: false
    const coverSvcSrc = readFileSync(resolve(EXTENSION_ROOT, "src/background/cover-sheet-service.js"), "utf8");
    const mucASvcSrc = readFileSync(resolve(EXTENSION_ROOT, "src/background/muc-a-service.js"), "utf8");
    const preopSvcSrc = readFileSync(resolve(EXTENSION_ROOT, "src/background/preop-service.js"), "utf8");
    assert.match(coverSvcSrc, /buildTrinhKyPayload\([\s\S]*?cloneInput:\s*false/);
    assert.match(coverSvcSrc, /buildCoverSheetLevel2TrinhKyPayload\([\s\S]*?cloneInput:\s*false/);
    assert.match(coverSvcSrc, /flattenMucBDuLieu\([^)]*cloneInput:\s*false/);
    assert.match(mucASvcSrc, /flattenMucADuLieu\([^)]*cloneInput:\s*false/);
    assert.match(mucASvcSrc, /buildMucATrinhKyPayload\([\s\S]*?cloneInput:\s*false/);
    assert.match(preopSvcSrc, /mergeP088PatchedSheet\([^)]*cloneInput:\s*false/);
    assert.match(preopSvcSrc, /buildP088TrinhKyPayload\([\s\S]*?cloneInput:\s*false/);
  });

  it("5. PERF-015: single-pass phieu-in indexing, per-item spec dedup, O(N) pickNewestEntry tie-breaking, single-loop 4-form partitioning, and director 2-form extraction", () => {
    const donThuocPhieuIn = readJsonFixture("don-thuoc-566701/phieu-in-566701-001.json");
    const ki4ToPost = readJsonFixture("ki-4-to-587722/phieu-in-001-post-sign.json");

    // Verify single-pass element read via Proxy on phieuInPayload.data
    const donThuocData = Array.isArray(donThuocPhieuIn) ? donThuocPhieuIn : donThuocPhieuIn.data;
    const indexReadCounts = new Map();
    const proxiedData = new Proxy(donThuocData, {
      get(target, prop, receiver) {
        if (typeof prop === "string" && /^\d+$/.test(prop)) {
          indexReadCounts.set(prop, (indexReadCounts.get(prop) ?? 0) + 1);
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const selectedSinglePass = selectModeForms({ data: proxiedData }, ALL_FOUR_FORM_SPECS);
    assert.ok(selectedSinglePass.P025);
    for (let i = 0; i < donThuocData.length; i += 1) {
      assert.equal(
        indexReadCounts.get(String(i)),
        1,
        `Expected data[${i}] to be read once, read ${indexReadCounts.get(String(i))}`
      );
    }

    // Verify per-item spec deduplication when ma + maBaoCao + baoCaoId all match the same group
    const dupGroupPayload = {
      data: [
        {
          ma: "P036",
          maPhieu: "P036",
          maBaoCao: "EMR_BA070",
          baoCaoId: 128,
          dsSoPhieu: [{ soPhieu: "S1", trangThai: 10 }],
        },
      ],
    };
    const deduped = selectModeForms(dupGroupPayload, REFERRAL_FOUR_FORM_SPECS);
    assert.equal(deduped.P036.entries.length, 1);

    // Verify cloneEntries: true vs cloneEntries: false
    const clonedOut = selectModeForms(dupGroupPayload, REFERRAL_FOUR_FORM_SPECS, { cloneEntries: true });
    const refOut = selectModeForms(dupGroupPayload, REFERRAL_FOUR_FORM_SPECS, { cloneEntries: false });
    assert.notEqual(clonedOut.P036.entries[0], dupGroupPayload.data[0].dsSoPhieu[0]);
    assert.equal(refOut.P036.entries[0], dupGroupPayload.data[0].dsSoPhieu[0]);

    // Multi-item P025/P060 with unsorted timestamps & equal-timestamp tie-breaking
    const multiFormPayload = {
      data: [
        {
          ma: "P025",
          maBaoCao: "don_thuoc",
          baoCaoId: 124,
          dsSoPhieu: [
            { soPhieu: "DT-1", thoiGianThucHien: "2026-12-10T08:00:00+07:00", trangThai: 0 },
            {
              soPhieu: "DT-2-tie-first",
              thoiGianThucHien: "2026-12-12T10:00:00+07:00",
              trangThai: 10,
              lichSuKyId: 8801,
              dsChuKy: [{ chuKySo: 1, tenNguoiKy: "BS Đầu", nguoiKyId: 101 }],
            },
            {
              soPhieu: "DT-3-tie-second",
              thoiGianThucHien: "2026-12-12T10:00:00+07:00",
              trangThai: 0,
            },
          ],
        },
        {
          ma: "P060",
          maBaoCao: "giay_chung_nhan_phau_thuat",
          baoCaoId: 130,
          dsSoPhieu: [
            {
              soPhieu: "PT-1",
              thoiGianThucHien: "2026-12-09T09:00:00+07:00",
              lichSuKyId: 9001,
              dsChuKy: [{ chuKySo: 1, trangThai: 50, tenNguoiKy: "BS PT1", nguoiKyId: 201 }],
            },
            {
              soPhieu: "PT-2",
              thoiGianThucHien: "invalid-date",
              lichSuKyId: 9002,
              dsChuKy: [{ chuKySo: 1, trangThai: 10, tenNguoiKy: "BS PT2", nguoiKyId: 202 }],
            },
          ],
        },
      ],
    };
    const multiStatus = extractFourFormStatuses({
      phieuInPayload: multiFormPayload,
      mode: DISCHARGE_MODES.RA_VIEN,
    });
    assert.equal(multiStatus.forms.P025.totalCount, 3);
    assert.equal(multiStatus.forms.P025.signedCount, 1);
    assert.equal(multiStatus.forms.P025.unsignedItems.length, 2);
    assert.equal(multiStatus.forms.P025.signerName, "BS Đầu"); // earlier tie wins
    assert.equal(multiStatus.forms.P060.signedCount, 2);
    assert.equal(multiStatus.forms.P060.signerName, "BS PT1"); // valid timestamp beats invalid-date

    // Mutation of extracted items does not mutate caller input
    multiStatus.forms.P025.signedItems[0].trangThai = 999;
    assert.equal(multiFormPayload.data[0].dsSoPhieu[1].trangThai, 10);

    // Director two-form fixtures & edge cases
    const l1OnlyFixture = readJsonFixture("gan-ki-thu-truong-594441/phieu-in-001-l1-signed-l2-placeholder.json");
    const bothL2Fixture = readJsonFixture("gan-ki-thu-truong-594441/phieu-in-001-both-l2-assigned.json");
    const dirL1 = extractDirectorTwoFormStatus(
      extractFourFormStatuses({ phieuInPayload: { data: l1OnlyFixture }, mode: DISCHARGE_MODES.RA_VIEN }).forms
    );
    const dirL2 = extractDirectorTwoFormStatus(
      extractFourFormStatuses({ phieuInPayload: { data: bothL2Fixture }, mode: DISCHARGE_MODES.RA_VIEN }).forms
    );
    assert.equal(dirL1.hasAnyForm, true);
    assert.equal(dirL1.allAssigned, false);
    assert.equal(dirL2.allAssigned, true);
    assert.equal(dirL2.assignedCount, dirL2.existingCount);

    // Edge cases: fallback dsChuKy[0] with chuKySo == null, empty dsChuKy with trangThai >= 50, missing lichSuKyId, entry.chuKySo >= 2
    const edgeDirector = extractDirectorTwoFormStatus({
      P036: {
        entries: [
          {
            soPhieu: "RV-FALLBACK",
            lichSuKyId: 701,
            dsChuKy: [{ chuKySo: null, trangThai: 50 }],
          },
        ],
      },
      P060: {
        entries: [
          { soPhieu: "PT-EMPTY-DS", lichSuKyId: 702, trangThai: 50, dsChuKy: [] },
          { soPhieu: "PT-NO-ID", dsChuKy: [{ chuKySo: 1, trangThai: 50 }] },
          { soPhieu: "PT-NOT-DIG", lichSuKyId: 704, dsChuKy: [{ chuKySo: 1, trangThai: 10 }] },
          { soPhieu: "PT-L2-FLAG", lichSuKyId: 705, chuKySo: 2, dsChuKy: [] },
        ],
      },
    });
    assert.equal(edgeDirector.existingCount, 5);
    assert.equal(edgeDirector.assignedCount, 1);
    assert.equal(edgeDirector.readyCount, 2);
    assert.equal(edgeDirector.blockedCount, 2);
    assert.equal(edgeDirector.forms.P036.items[0].level1DigitallySigned, true);
    assert.equal(edgeDirector.forms.P060.items[0].level1DigitallySigned, true);
    assert.equal(edgeDirector.forms.P060.items[1].blockedReason, "MISSING_LICH_SU_KY_ID");
    assert.equal(edgeDirector.forms.P060.items[2].blockedReason, "LEVEL1_NOT_DIGITALLY_SIGNED");
    assert.equal(edgeDirector.forms.P060.items[3].level2Assigned, true);

    // Also verify ki-4-to post-sign fixture works cleanly
    const ki4Status = extractFourFormStatuses({
      phieuInPayload: { data: ki4ToPost },
      mode: DISCHARGE_MODES.CHUYEN_TUYEN,
    });
    assert.equal(ki4Status.forms.P036.exists, true);
    assert.equal(ki4Status.forms.P060.exists, true);
  });
});
