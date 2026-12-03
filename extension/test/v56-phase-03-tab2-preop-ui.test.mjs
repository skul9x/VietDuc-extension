import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  HIS_API_ORIGIN,
  HIS_VDUG_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PREOP_STAGES,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import { buildPreopDateOptions } from "../src/shared/preop-domain.js";
import { createFloatingWidget } from "../src/content/floating-widget.js";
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
      dispatch(changes, areaName = "local") {
        for (const fn of listeners) {
          fn(changes, areaName);
        }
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

function createDomEnv(
  initialUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314`
) {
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
    let htmlFor = "";
    const textWriteLog = [];

    const el = {
      tagName: String(tagName).toUpperCase(),
      nodeType: 1,
      style: {},
      type: "",
      title: "",
      _listeners: listeners,
      _textWriteLog: textWriteLog,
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
      get htmlFor() {
        return htmlFor;
      },
      set htmlFor(v) {
        htmlFor = String(v ?? "");
        attributes.set("for", htmlFor);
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
          for (const child of children) {
            if (child.tagName === "OPTION") {
              child.selected = child.value === value;
            }
          }
        }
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
      get options() {
        return children.filter((c) => c.tagName === "OPTION");
      },
      get textContent() {
        if (children.length === 0) return text;
        return text + children.map((c) => c.textContent).join("");
      },
      set textContent(v) {
        text = String(v ?? "");
        textWriteLog.push(text);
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
        if (key === "for") htmlFor = sVal;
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
        shadowRoot.getElementById = (targetId) => shadowRoot.querySelector(`#${targetId}`);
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

  let reloadCount = 0;
  let assignCount = 0;
  const winListeners = new Map();
  const win = {
    location: {
      href: initialUrl,
      reload() {
        reloadCount += 1;
      },
      assign() {
        assignCount += 1;
      },
    },
    history: {
      pushState: (_s, _t, nextUrl) => {
        if (nextUrl) win.location.href = String(nextUrl);
      },
      replaceState: (_s, _t, nextUrl) => {
        if (nextUrl) win.location.href = String(nextUrl);
      },
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const fn of winListeners.get(event.type) ?? []) {
        fn(event);
      }
    },
    open: () => null,
    getReloadCount: () => reloadCount,
    getAssignCount: () => assignCount,
  };

  return { doc, win, createEl };
}

function createPopupDomFixture({ includePreop = true } = {}) {
  const { doc, win, createEl } = createDomEnv();
  const byId = new Map();

  function addEl(
    tag,
    id,
    className = "",
    text = "",
    { hidden = false, disabled = false, attrs = {} } = {}
  ) {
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

  if (includePreop) {
    const preopSection = addEl("section", "preop-prep-section", "consultation-section preop-prep-section");
    const preopHeader = addEl("div", "", "consultation-header preop-header");
    preopHeader.appendChild(addEl("span", "", "status-label", "Chuẩn bị mổ cột sống"));
    preopHeader.appendChild(addEl("span", "preop-stage-badge", "badge badge-muted preop-stage-badge", "Chưa chọn BN"));

    const careDateRow = addEl("div", "", "preop-row");
    const careDateLabel = addEl("label", "", "preop-label", "Ngày y lệnh:", {
      attrs: { for: "preop-care-date-select" },
    });
    const careDateSelect = addEl("select", "preop-care-date-select", "select-input preop-date-select");
    careDateRow.appendChild(careDateLabel);
    careDateRow.appendChild(careDateSelect);

    const careActionRow = addEl("div", "", "preop-row preop-care-action-row");
    const caseToggle = addEl("div", "", "template-toggle preop-case-toggle", "", {
      attrs: { role: "group", "aria-label": "Chọn mẫu Chăm sóc cấp 2" },
    });
    const caseLungBtn = addEl("button", "preop-case-lung-btn", "toggle-btn toggle-btn-active preop-case-lung-btn", "Mổ lưng", {
      attrs: { "aria-pressed": "true", "data-preop-case": "lung" },
    });
    const caseCoBtn = addEl("button", "preop-case-co-btn", "toggle-btn preop-case-co-btn", "Mổ cổ", {
      attrs: { "aria-pressed": "false", "data-preop-case": "co" },
    });
    caseToggle.appendChild(caseLungBtn);
    caseToggle.appendChild(caseCoBtn);
    const careBtn = addEl("button", "preop-care-btn", "btn btn-primary preop-btn preop-care-btn", "Chăm sóc cấp 2", {
      disabled: true,
    });
    careActionRow.appendChild(caseToggle);
    careActionRow.appendChild(careBtn);

    const pairRow = addEl("div", "", "preop-pair-actions");
    const enemaBtn = addEl("button", "preop-enema-btn", "btn btn-secondary preop-btn preop-enema-btn", "Thụt tháo", {
      disabled: true,
    });
    const medicineBtn = addEl("button", "preop-medicine-btn", "btn btn-secondary preop-btn preop-medicine-btn", "Thuốc cbm cs", {
      disabled: true,
    });
    pairRow.appendChild(enemaBtn);
    pairRow.appendChild(medicineBtn);

    const mealRow = addEl("div", "", "preop-row preop-meal-row");
    const mealDateLabel = addEl("label", "", "preop-label", "Ngày ăn:", {
      attrs: { for: "preop-meal-date-select" },
    });
    const mealDateSelect = addEl("select", "preop-meal-date-select", "select-input preop-date-select");
    const mealBtn = addEl("button", "preop-meal-btn", "btn btn-secondary preop-btn preop-meal-btn", "Suất ăn", {
      disabled: true,
    });
    mealRow.appendChild(mealDateLabel);
    mealRow.appendChild(mealDateSelect);
    mealRow.appendChild(mealBtn);

    const preopStatus = addEl("div", "preop-status", "status-slot preop-status-slot", "", {
      hidden: true,
      attrs: { role: "status", "aria-live": "polite" },
    });

    preopSection.appendChild(preopHeader);
    preopSection.appendChild(careDateRow);
    preopSection.appendChild(careActionRow);
    preopSection.appendChild(pairRow);
    preopSection.appendChild(mealRow);
    preopSection.appendChild(preopStatus);
    panelConsultation.appendChild(preopSection);
  }

  const consultAutofillSection = addEl("section", "consultation-autofill-section", "consultation-section");
  const consultAutofillBtn = addEl("button", "consult-autofill-btn", "btn btn-primary", "Điền thông tin Hội chẩn", { disabled: true });
  consultAutofillSection.appendChild(consultAutofillBtn);
  panelConsultation.appendChild(consultAutofillSection);

  const consultExtractSection = addEl("section", "consultation-extract-section", "consultation-section");
  const consultExtractBadge = addEl("span", "consult-extract-badge", "badge badge-muted", "Chưa kiểm tra");
  const consultExtractSignBtn = addEl("button", "consult-extract-sign-btn", "btn-inline-sign", "Gán ký", { disabled: true });
  consultExtractSection.appendChild(consultExtractBadge);
  consultExtractSection.appendChild(consultExtractSignBtn);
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
    panelConsultation,
  };
}

function createRuntimeHub() {
  const listeners = new Set();
  const sentMessages = [];
  let handler = null;

  const runtime = {
    id: "test-extension-id",
    onMessage: {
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
    async sendMessage(msg) {
      sentMessages.push(msg);
      if (handler) {
        return handler(msg);
      }
      return { ok: true };
    },
  };

  function emitRuntimeMessage(message) {
    for (const fn of [...listeners]) {
      fn(message, {}, () => {});
    }
  }

  return {
    runtime,
    listeners,
    sentMessages,
    setHandler(fn) {
      handler = fn;
    },
    emitRuntimeMessage,
  };
}

describe("v5.6 Phase 03: Tab 2 Pre-Op UI (Popup & Shadow DOM Floating Widget)", () => {
  it("1. Popup layout, defaults, ArrowLeft/ArrowRight segmented control, sequential progression, partial-stock & duplicate-enema warnings, live sync, auth error banner & null-safe fallback", async () => {
    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    const popupCss = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.css"), "utf8");

    const panelIdx = popupHtml.indexOf('id="panel-consultation"');
    const preopIdx = popupHtml.indexOf('id="preop-prep-section"');
    const consultAutofillIdx = popupHtml.indexOf('id="consultation-autofill-section"');
    assert.ok(panelIdx >= 0 && preopIdx > panelIdx && consultAutofillIdx > preopIdx);
    assert.ok(popupHtml.includes('<label for="preop-care-date-select"'));
    assert.ok(popupHtml.includes('<label for="preop-meal-date-select"'));
    assert.ok(popupHtml.includes('role="group" aria-label="Chọn mẫu Chăm sóc cấp 2"'));
    assert.ok(popupHtml.includes('id="preop-status" class="status-slot preop-status-slot" role="status" aria-live="polite" hidden'));
    assert.match(popupCss, /\.preop-status-slot\[hidden\]/);
    assert.match(popupCss, /\.status-slot\[hidden\]/);

    const fixture = createPopupDomFixture({ includePreop: true });
    const tracked = createTrackedStorage();
    const hub = createRuntimeHub();
    let tabReloadCount = 0;

    const dateOptions = buildPreopDateOptions();
    const tomorrowKey = dateOptions[1].dateKey;
    const day2Key = dateOptions[2].dateKey;

    let sessionState = {
      stage: PREOP_STAGES.IDLE,
      toDieuTriId: null,
      thoiGianYLenh: null,
      templateCase: TEMPLATE_CASES.LUNG,
      mealOrderedDates: [],
      pendingMealsByDate: {},
      updatedAt: 1,
    };

    let triggerUnauthorizedOnNextEnema = false;
    let triggerDuplicateEnema = false;

    hub.setHandler(async (msg) => {
      switch (msg.type) {
        case MESSAGE_TYPES.GET_AUTH_STATUS:
          return {
            ok: true,
            hasToken: true,
            webOrigin: HIS_WEB_ORIGIN,
            signer: { nhanVienId: 11152, displayLabel: "BS Test", isExpired: false },
          };
        case MESSAGE_TYPES.GET_COVER_SHEET_STATUS:
        case MESSAGE_TYPES.GET_REFERRAL_STATUS:
        case MESSAGE_TYPES.GET_CONSULTATION_STATUS:
          return { ok: true, data: {} };
        case MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE:
          return { ok: true, pipelineState: structuredClone(sessionState) };
        case MESSAGE_TYPES.RUN_PREOP_CARE_LEVEL2:
          sessionState = {
            ...sessionState,
            stage: PREOP_STAGES.CARE_CREATED,
            toDieuTriId: 1281905,
            thoiGianYLenh: `${dateOptions[msg.dateOffset ?? 0].dateKey} 09:00:00`,
            templateCase: msg.templateCase || TEMPLATE_CASES.LUNG,
          };
          return {
            ok: true,
            data: { toDieuTriId: 1281905 },
            pipelineState: structuredClone(sessionState),
          };
        case MESSAGE_TYPES.RUN_PREOP_ENEMA:
          if (triggerUnauthorizedOnNextEnema) {
            triggerUnauthorizedOnNextEnema = false;
            return {
              ok: false,
              code: "UNAUTHORIZED",
              message: "Token HIS đã hết hạn.",
              pipelineState: structuredClone(sessionState),
            };
          }
          sessionState = { ...sessionState, stage: PREOP_STAGES.ENEMA_ORDERED };
          if (triggerDuplicateEnema) {
            triggerDuplicateEnema = false;
            return {
              ok: true,
              status: "already_ordered",
              warning: true,
              code: "DUPLICATE_ENEMA",
              message: "Đã có Thụt tháo trên tờ điều trị này — chuyển sang bước Thuốc cbm cs.",
              pipelineState: structuredClone(sessionState),
            };
          }
          return { ok: true, status: "ordered", pipelineState: structuredClone(sessionState) };
        case MESSAGE_TYPES.RUN_PREOP_MEDICINE:
          sessionState = { ...sessionState, stage: PREOP_STAGES.COMPLETED };
          return {
            ok: true,
            warnings: ["Agatop - 133ml hết tồn kho"],
            pipelineState: structuredClone(sessionState),
          };
        case MESSAGE_TYPES.RUN_PREOP_MEAL: {
          const key = dateOptions[msg.dateOffset ?? 1].dateKey;
          sessionState = {
            ...sessionState,
            mealOrderedDates: [...sessionState.mealOrderedDates, key],
          };
          return {
            ok: true,
            data: { toDieuTriId: 1281923, dateKey: key },
            pipelineState: structuredClone(sessionState),
          };
        }
        default:
          return { ok: true };
      }
    });

    const popupApi = await initPopupApp({
      doc: fixture.doc,
      win: fixture.win,
      runtime: hub.runtime,
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 11, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314` }];
        },
        async reload() {
          tabReloadCount += 1;
        },
      },
    });

    // Zero GET_PREOP_PIPELINE_STATE while on Tab 1
    assert.equal(
      hub.sentMessages.filter((m) => m.type === MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE).length,
      0
    );

    // Defaults verified
    assert.equal(fixture.els["preop-care-date-select"].options.length, 6);
    assert.equal(fixture.els["preop-care-date-select"].value, "0");
    assert.equal(fixture.els["preop-meal-date-select"].options.length, 6);
    assert.equal(fixture.els["preop-meal-date-select"].value, "1");
    assert.equal(fixture.els["preop-case-lung-btn"].getAttribute("aria-pressed"), "true");
    assert.equal(fixture.els["preop-case-co-btn"].getAttribute("aria-pressed"), "false");
    assert.equal(fixture.els["preop-care-btn"].disabled, false);
    assert.equal(fixture.els["preop-enema-btn"].disabled, true);
    assert.equal(fixture.els["preop-medicine-btn"].disabled, true);
    assert.equal(fixture.els["preop-meal-btn"].disabled, false);

    // Default sync with savedSettings until user manually selects
    popupApi.setDefaultPreopTemplateCase(TEMPLATE_CASES.CO, { preserveUserSelection: true });
    assert.equal(fixture.els["preop-case-co-btn"].getAttribute("aria-pressed"), "true");

    // ArrowLeft / ArrowRight navigation moves focus & toggles selection, marking user selection
    fixture.els["preop-case-co-btn"].dispatchEvent({ type: "keydown", key: "ArrowLeft" });
    assert.equal(fixture.doc.activeElement, fixture.els["preop-case-lung-btn"]);
    assert.equal(fixture.els["preop-case-lung-btn"].getAttribute("aria-pressed"), "true");
    assert.equal(fixture.els["preop-case-co-btn"].getAttribute("aria-pressed"), "false");

    // User manual override is preserved across subsequent default updates
    popupApi.setDefaultPreopTemplateCase(TEMPLATE_CASES.CO, { preserveUserSelection: true });
    assert.equal(fixture.els["preop-case-lung-btn"].getAttribute("aria-pressed"), "true");

    fixture.els["preop-case-lung-btn"].dispatchEvent({ type: "keydown", key: "ArrowRight" });
    assert.equal(fixture.doc.activeElement, fixture.els["preop-case-co-btn"]);
    assert.equal(fixture.els["preop-case-co-btn"].getAttribute("aria-pressed"), "true");

    // Switch to Tab 2 lazily hydrates GET_PREOP_PIPELINE_STATE
    fixture.els["tab-consultation"].click();
    await flushMicrotasks();
    assert.equal(
      hub.sentMessages.filter((m) => m.type === MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE).length,
      1
    );

    // Step 1: Run Care Level 2 (IDLE -> CARE_CREATED)
    fixture.els["preop-care-btn"].click();
    await flushMicrotasks();
    assert.equal(fixture.els["preop-care-btn"].disabled, true);
    assert.equal(fixture.els["preop-case-lung-btn"].disabled, true);
    assert.equal(fixture.els["preop-care-date-select"].disabled, true);
    assert.equal(fixture.els["preop-enema-btn"].disabled, false);
    assert.equal(fixture.els["preop-medicine-btn"].disabled, true);
    assert.match(fixture.els["preop-stage-badge"].textContent, /Bước 2\/3/);

    // Verify clear-then-set was used on preop-status
    assert.ok(fixture.els["preop-status"]._textWriteLog.includes(""));
    assert.equal(fixture.els["preop-status"].hidden, false);

    // Step 2 auth error test -> triggers auth banner, then clears on next { ok: true }
    triggerUnauthorizedOnNextEnema = true;
    fixture.els["preop-enema-btn"].click();
    await flushMicrotasks();
    assert.equal(fixture.els["auth-error-banner"].hidden, false);
    assert.match(fixture.els["preop-status"].textContent, /F5/);

    // Step 2 with DUPLICATE_ENEMA warning -> unlocks Step 3 & clears auth banner
    triggerDuplicateEnema = true;
    fixture.els["preop-enema-btn"].click();
    await flushMicrotasks();
    assert.equal(fixture.els["auth-error-banner"].hidden, true);
    assert.equal(fixture.els["preop-enema-btn"].disabled, true);
    assert.equal(fixture.els["preop-medicine-btn"].disabled, false);
    assert.match(fixture.els["preop-status"].children[0].className, /status-warning/);

    // Step 3: Medicine with partial stock warning -> COMPLETED
    fixture.els["preop-medicine-btn"].click();
    await flushMicrotasks();
    assert.equal(fixture.els["preop-care-btn"].disabled, true);
    assert.equal(fixture.els["preop-enema-btn"].disabled, true);
    assert.equal(fixture.els["preop-medicine-btn"].disabled, true);
    assert.match(fixture.els["preop-stage-badge"].textContent, /Đã xong 3 bước CBM/);
    assert.match(fixture.els["preop-status"].children[0].className, /status-warning/);
    assert.match(fixture.els["preop-status"].textContent, /Agatop - 133ml hết tồn kho/);

    // Step 4: Meal on Tomorrow (offset 1) -> locks Tomorrow, switching to offset 2 re-enables
    fixture.els["preop-meal-btn"].click();
    await flushMicrotasks();
    assert.equal(fixture.els["preop-meal-btn"].disabled, true);
    assert.equal(fixture.els["preop-meal-btn"].textContent, "Đã đặt Suất ăn");

    fixture.els["preop-meal-date-select"].value = "2";
    fixture.els["preop-meal-date-select"].dispatchEvent({ type: "change" });
    assert.equal(fixture.els["preop-meal-btn"].disabled, false);
    assert.equal(fixture.els["preop-meal-btn"].textContent, "Suất ăn");

    // Live sync PREOP_PIPELINE_UPDATED updates matching origin/patient immediately
    hub.emitRuntimeMessage({
      type: MESSAGE_TYPES.PREOP_PIPELINE_UPDATED,
      apiOrigin: HIS_API_ORIGIN,
      patientId: "597314",
      pipelineState: {
        ...sessionState,
        mealOrderedDates: [tomorrowKey, day2Key],
      },
    });
    assert.equal(fixture.els["preop-meal-btn"].disabled, true);
    assert.equal(fixture.els["preop-meal-btn"].textContent, "Đã đặt Suất ăn");

    // Mismatched origin or patientId is ignored
    hub.emitRuntimeMessage({
      type: MESSAGE_TYPES.PREOP_PIPELINE_UPDATED,
      apiOrigin: HIS_VDUG_ORIGIN,
      patientId: "597314",
      pipelineState: { stage: PREOP_STAGES.IDLE, mealOrderedDates: [] },
    });
    assert.equal(fixture.els["preop-meal-btn"].disabled, true);

    // Zero reload calls
    assert.equal(tabReloadCount, 0);
    assert.equal(fixture.win.getReloadCount(), 0);
    assert.equal(fixture.win.getAssignCount(), 0);

    // pagehide removes runtime.onMessage listener
    assert.equal(hub.listeners.size, 1);
    fixture.win.dispatchEvent({ type: "pagehide" });
    assert.equal(hub.listeners.size, 0);

    // Minimal mock DOM without #preop-* elements does not throw
    const minimalFixture = createPopupDomFixture({ includePreop: false });
    const minimalHub = createRuntimeHub();
    minimalHub.setHandler(async (msg) => {
      if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
        return { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } };
      }
      return { ok: true, data: {} };
    });
    const minimalPopup = await initPopupApp({
      doc: minimalFixture.doc,
      win: minimalFixture.win,
      runtime: minimalHub.runtime,
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 12, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314` }];
        },
      },
    });
    minimalPopup.setActiveTab("consultation", { userInitiated: true });
    await flushMicrotasks();
    assert.equal(
      minimalHub.sentMessages.filter((m) => m.type === MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE).length,
      0
    );
  });

  it("2. Floating Widget Shadow DOM parity, zero mount traffic, consultation-detail patient resolution, lazy hydration, live sync & destroy cleanup, and route reset", async () => {
    const widgetSrc = readFileSync(
      resolve(EXTENSION_ROOT, "src/content/floating-widget.js"),
      "utf8"
    );
    assert.match(widgetSrc, /\.preop-status-slot\[hidden\]/);

    // Part A: Direct createFloatingWidget Shadow DOM structure & clear-then-set & ArrowLeft/ArrowRight
    const { doc: directDoc } = createDomEnv();
    const directWidget = createFloatingWidget({ doc: directDoc });
    const sr = directWidget.shadowRoot;
    const panelConsult = sr.getElementById("panel-consultation");
    assert.equal(panelConsult.children[0].className, "preop-prep-section");
    assert.equal(panelConsult.children[1].className, "consultation-autofill-section");

    const careSelect = sr.querySelector(".preop-care-date-select");
    const mealSelect = sr.querySelector(".preop-meal-date-select");
    assert.equal(careSelect.id, "preop-care-date-select");
    assert.equal(mealSelect.id, "preop-meal-date-select");
    assert.equal(directDoc.getElementById("preop-care-date-select"), null);
    assert.equal(sr.querySelector(".preop-status-slot").getAttribute("role"), "status");
    assert.equal(sr.querySelector(".preop-status-slot").getAttribute("aria-live"), "polite");
    assert.equal(sr.querySelector(".preop-status-slot").hidden, true);

    directWidget.setPatientId("597314");
    const lungBtn = sr.querySelector(".preop-case-lung-btn");
    const coBtn = sr.querySelector(".preop-case-co-btn");
    lungBtn.dispatchEvent({ type: "keydown", key: "ArrowRight" });
    assert.equal(directDoc.activeElement, coBtn);
    assert.equal(coBtn.getAttribute("aria-pressed"), "true");

    directWidget.setPreopStatus({ type: "info", message: "Đang xử lý..." });
    directWidget.setPreopStatus({ type: "success", message: "Hoàn thành!" });
    const statusSlot = sr.querySelector(".preop-status-slot");
    assert.equal(statusSlot.hidden, false);
    assert.ok(statusSlot._textWriteLog.filter((t) => t === "").length >= 2);
    assert.match(statusSlot.textContent, /Hoàn thành!/);
    directWidget.destroy();

    // Part B: Full initContentApp on consultation-detail route
    const consultUrl = `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/135169`;
    const { doc, win } = createDomEnv(consultUrl);
    const tracked = createTrackedStorage();
    const hub = createRuntimeHub();

    let bgState = {
      stage: PREOP_STAGES.IDLE,
      toDieuTriId: null,
      thoiGianYLenh: null,
      templateCase: TEMPLATE_CASES.LUNG,
      mealOrderedDates: [],
      pendingMealsByDate: {},
      updatedAt: 1,
    };

    hub.setHandler(async (msg) => {
      switch (msg.type) {
        case MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT:
          return { ok: true, data: { patientId: "597314" } };
        case MESSAGE_TYPES.GET_CONSULTATION_STATUS:
          return { ok: true, data: { hasConsultations: true, hasUnsignedExtract: false, allSigned: true } };
        case MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE:
          return { ok: true, pipelineState: structuredClone(bgState) };
        case MESSAGE_TYPES.RUN_PREOP_CARE_LEVEL2:
          bgState = {
            ...bgState,
            stage: PREOP_STAGES.CARE_CREATED,
            toDieuTriId: 1281905,
            templateCase: msg.templateCase || TEMPLATE_CASES.LUNG,
          };
          return {
            ok: true,
            data: { toDieuTriId: 1281905 },
            pipelineState: structuredClone(bgState),
          };
        default:
          return { ok: true };
      }
    });

    const destroy = initContentApp({
      doc,
      win,
      runtime: hub.runtime,
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
    });
    await flushMicrotasks();

    // Zero mount traffic invariant on consultation_detail
    assert.equal(hub.sentMessages.length, 0);

    const host = doc.getElementById("his-surgery-helper-root");
    assert.ok(host);
    const widgetRoot = host.shadowRoot;

    // Open Speed Dial -> click "Làm Hội chẩn" -> resolves patientId & lazily hydrates GET_PREOP_PIPELINE_STATE
    widgetRoot.querySelector(".fab-launcher-btn").click();
    widgetRoot.querySelector(".fab-consult-btn").click();
    await flushMicrotasks();

    assert.equal(
      hub.sentMessages.filter((m) => m.type === MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT).length,
      1
    );
    assert.equal(
      hub.sentMessages.filter((m) => m.type === MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE).length,
      1
    );

    const wCareBtn = widgetRoot.querySelector(".preop-care-btn");
    const wEnemaBtn = widgetRoot.querySelector(".preop-enema-btn");
    const wMedicineBtn = widgetRoot.querySelector(".preop-medicine-btn");
    const wMealBtn = widgetRoot.querySelector(".preop-meal-btn");
    const wStageBadge = widgetRoot.querySelector(".preop-stage-badge");
    const wStatusSlot = widgetRoot.querySelector(".preop-status-slot");

    assert.equal(wCareBtn.disabled, false);
    assert.equal(wEnemaBtn.disabled, true);
    assert.equal(wMedicineBtn.disabled, true);
    assert.equal(wMealBtn.disabled, false);

    // Run Care Level 2 on widget -> transitions to CARE_CREATED without page reload
    wCareBtn.click();
    await flushMicrotasks();
    assert.equal(wCareBtn.disabled, true);
    assert.equal(wEnemaBtn.disabled, false);
    assert.match(wStageBadge.textContent, /Bước 2\/3/);
    assert.equal(wStatusSlot.hidden, false);
    assert.equal(win.getReloadCount(), 0);

    // Refresh button on Tab 2 re-hydrates GET_PREOP_PIPELINE_STATE
    const beforeRefreshCount = hub.sentMessages.filter(
      (m) => m.type === MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE
    ).length;
    widgetRoot.querySelector('[aria-label="Tải lại"]').click();
    await flushMicrotasks();
    const afterRefreshCount = hub.sentMessages.filter(
      (m) => m.type === MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE
    ).length;
    assert.equal(afterRefreshCount, beforeRefreshCount + 1);

    // PREOP_PIPELINE_UPDATED live sync updates widget immediately
    hub.emitRuntimeMessage({
      type: MESSAGE_TYPES.PREOP_PIPELINE_UPDATED,
      apiOrigin: HIS_VDUG_ORIGIN,
      patientId: "597314",
      pipelineState: {
        ...bgState,
        stage: PREOP_STAGES.ENEMA_ORDERED,
      },
    });
    assert.equal(wEnemaBtn.disabled, true);
    assert.equal(wMedicineBtn.disabled, false);
    assert.match(wStageBadge.textContent, /Bước 3\/3/);

    // Navigate away to unrelated list route -> resets preop UI to IDLE, default offsets, clears status, disables all 4 buttons
    win.history.pushState({}, "", `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/danh-sach`);
    win.dispatchEvent({ type: "popstate" });
    await flushMicrotasks();

    assert.equal(host.hidden, true);
    assert.equal(wCareBtn.disabled, true);
    assert.equal(wEnemaBtn.disabled, true);
    assert.equal(wMedicineBtn.disabled, true);
    assert.equal(wMealBtn.disabled, true);
    assert.equal(wStatusSlot.hidden, true);
    assert.equal(wStatusSlot.textContent, "");
    assert.equal(widgetRoot.querySelector(".preop-care-date-select").value, "0");
    assert.equal(widgetRoot.querySelector(".preop-meal-date-select").value, "1");

    // destroy() removes runtime.onMessage listener cleanly
    assert.equal(hub.listeners.size, 1);
    destroy();
    assert.equal(hub.listeners.size, 0);
  });
});
