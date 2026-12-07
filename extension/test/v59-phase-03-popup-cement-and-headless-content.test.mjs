import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CONFLICT_CHOICES,
  HIS_API_ORIGIN,
  HIS_VDUG_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PREOP_STAGES,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import { buildPreopDateOptions } from "../src/shared/preop-domain.js";
import { copyTextToClipboard } from "../src/content/clipboard.js";
import { initContentApp } from "../src/content/content-main.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");

const flushMicrotasks = async (cycles = 12) => {
  for (let i = 0; i < cycles; i += 1) {
    await Promise.resolve();
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
};

function collectJsFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectJsFiles(full));
    } else if (entry.endsWith(".js") || entry.endsWith(".mjs")) {
      out.push(full);
    }
  }
  return out;
}

function createTrackedStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  const listeners = new Set();

  return {
    store,
    listeners,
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
      readOnly: false,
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
      select() {},
      setSelectionRange() {},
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
  const docListeners = new Map();
  let execCommandCalls = [];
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
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    execCommand(cmd) {
      execCommandCalls.push(cmd);
      return true;
    },
    getExecCommandCalls: () => execCommandCalls,
  };

  let reloadCount = 0;
  let assignCount = 0;
  const winListeners = new Map();
  const navListeners = new Map();
  const win = {
    isSecureContext: false,
    location: {
      href: initialUrl,
      reload() {
        reloadCount += 1;
      },
      assign() {
        assignCount += 1;
      },
    },
    navigation: {
      addEventListener(type, fn) {
        if (!navListeners.has(type)) navListeners.set(type, new Set());
        navListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        navListeners.get(type)?.delete(fn);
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
    getWinListeners: () => winListeners,
    getNavListeners: () => navListeners,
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

    const cementGroup = addEl("div", "", "preop-cement-group");
    const cementBtn = addEl("button", "preop-cement-btn", "btn btn-cement preop-btn preop-cement-btn", "CBM Bơm xi măng", {
      disabled: true,
      attrs: { "aria-describedby": "preop-cement-note" },
    });
    const cementNote = addEl("div", "preop-cement-note", "helper-label preop-cement-note", "Không thụt tháo · Không Agatop/Stiprol");
    cementGroup.appendChild(cementBtn);
    cementGroup.appendChild(cementNote);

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
    preopSection.appendChild(cementGroup);
    preopSection.appendChild(mealRow);
    preopSection.appendChild(preopStatus);
    panelConsultation.appendChild(preopSection);
  }

  const consultAutofillSection = addEl("section", "consultation-autofill-section", "consultation-section");
  const consultAutofillBtn = addEl("button", "consult-autofill-btn", "btn btn-primary", "Điền thông tin Hội chẩn", { disabled: true });
  consultAutofillSection.appendChild(consultAutofillBtn);
  panelConsultation.appendChild(consultAutofillSection);

  const mucASection = addEl("section", "muc-a-section", "consultation-section muc-a-section");
  const mucABadge = addEl("span", "muc-a-badge", "badge badge-muted", "Chưa kiểm tra");
  const mucAOpenBtn = addEl("button", "muc-a-open-btn", "btn btn-secondary", "Mở Mục A [HC]", { disabled: true });
  mucASection.appendChild(mucABadge);
  mucASection.appendChild(mucAOpenBtn);
  panelConsultation.appendChild(mucASection);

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

  function dispatchTabMessage(message) {
    return new Promise((resolveResponse) => {
      let responded = false;
      let asyncFlag = false;
      for (const fn of [...listeners]) {
        const ret = fn(message, { id: runtime.id }, (resp) => {
          responded = true;
          resolveResponse({ asyncFlag, response: resp });
        });
        if (ret === true) {
          asyncFlag = true;
        }
      }
      if (!asyncFlag && !responded) {
        resolveResponse({ asyncFlag: false, response: undefined });
      }
    });
  }

  return {
    runtime,
    listeners,
    sentMessages,
    setHandler(fn) {
      handler = fn;
    },
    emitRuntimeMessage,
    dispatchTabMessage,
  };
}

describe("v5.9 Phase 03: Popup Cement UI & Headless Content Bridge", () => {
  it("1. verifies Popup Tab 2 HTML/CSS structure has separated CBM Bơm xi măng button, exclusion note, and preserved existing sections", () => {
    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    const popupCss = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.css"), "utf8");

    const preopStart = popupHtml.indexOf('id="preop-prep-section"');
    const pairEnd = popupHtml.indexOf('class="preop-pair-actions"');
    const cementGroupIdx = popupHtml.indexOf('class="preop-cement-group"');
    const cementBtnIdx = popupHtml.indexOf('id="preop-cement-btn"');
    const cementNoteIdx = popupHtml.indexOf('id="preop-cement-note"');
    const mealRowIdx = popupHtml.indexOf('class="preop-row preop-meal-row"');
    const consultAutofillIdx = popupHtml.indexOf('id="consultation-autofill-section"');
    const mucAIdx = popupHtml.indexOf('id="muc-a-section"');
    const p205Idx = popupHtml.indexOf('id="consultation-extract-section"');

    assert.ok(preopStart >= 0 && pairEnd > preopStart);
    assert.ok(cementGroupIdx > pairEnd && cementBtnIdx > cementGroupIdx && cementNoteIdx > cementBtnIdx);
    assert.ok(mealRowIdx > cementNoteIdx && consultAutofillIdx > mealRowIdx);
    assert.ok(mucAIdx > consultAutofillIdx && p205Idx > mucAIdx);

    assert.match(popupHtml, /id="preop-cement-btn"[^>]*aria-describedby="preop-cement-note"/);
    assert.match(popupHtml, /id="preop-cement-btn"[^>]*disabled/);
    assert.ok(popupHtml.includes("CBM Bơm xi măng"));
    assert.ok(popupHtml.includes("Không thụt tháo · Không Agatop/Stiprol"));

    // Preserved controls in Tab 2, Tab 1, and Settings
    for (const id of [
      "preop-care-date-select",
      "preop-case-lung-btn",
      "preop-case-co-btn",
      "preop-care-btn",
      "preop-enema-btn",
      "preop-medicine-btn",
      "preop-meal-date-select",
      "preop-meal-btn",
      "preop-status",
      "consult-autofill-btn",
      "muc-a-open-btn",
      "consult-extract-sign-btn",
      "panel-discharge",
      "settings-section",
    ]) {
      assert.ok(popupHtml.includes(`id="${id}"`), `Missing preserved element #${id}`);
    }

    // Visual separation CSS using --his-* tokens
    assert.match(popupCss, /\.preop-cement-group\s*\{[^}]*var\(--his-referral-soft\)[^}]*dashed var\(--his-referral\)/s);
    assert.match(popupCss, /\.btn-cement\s*\{[^}]*background:\s*var\(--his-referral\)/s);
    assert.match(popupCss, /\.preop-cement-note\s*\{/);
  });

  it("2. verifies Popup Tab 2 cement controller: IDLE & CARE_CREATED flows, forwarding, duplicate-click guard, COMPLETED 4-button lock, warnings/errors, auth banner, live sync, and minimal stub safety", async () => {
    const tracked = createTrackedStorage();
    const hub = createRuntimeHub();
    const dateOptions = buildPreopDateOptions();
    const tomorrowKey = dateOptions[1].dateKey;
    const day2Key = dateOptions[2].dateKey;
    let tabReloadCount = 0;

    let sessionState = {
      stage: PREOP_STAGES.IDLE,
      toDieuTriId: null,
      thoiGianYLenh: null,
      templateCase: TEMPLATE_CASES.LUNG,
      mealOrderedDates: [],
      pendingMealsByDate: {},
      updatedAt: 1,
    };

    let deferredCementResolve = null;
    let cementMode = "success_idle";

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
            toDieuTriId: 1281990,
            thoiGianYLenh: `${dateOptions[msg.dateOffset ?? 0].dateKey} 09:00:00`,
            templateCase: msg.templateCase || TEMPLATE_CASES.LUNG,
          };
          return {
            ok: true,
            data: { toDieuTriId: 1281990 },
            pipelineState: structuredClone(sessionState),
          };
        case MESSAGE_TYPES.RUN_PREOP_CEMENT:
          if (cementMode === "deferred") {
            return new Promise((resolvePromise) => {
              deferredCementResolve = resolvePromise;
            });
          }
          if (cementMode === "out_of_stock") {
            return {
              ok: false,
              code: "OUT_OF_STOCK_ALL",
              message:
                "Thuốc chuẩn bị mổ bơm xi măng (Seduxen / thuốc ngoài thuốc thụt) đều hết tồn kho — chưa ký P088.",
              pipelineState: structuredClone(sessionState),
            };
          }
          if (cementMode === "unauthorized") {
            return {
              ok: false,
              code: "UNAUTHORIZED",
              message: "Token HIS đã hết hạn.",
              pipelineState: structuredClone(sessionState),
            };
          }
          if (cementMode === "warning_from_care") {
            sessionState = {
              ...sessionState,
              stage: PREOP_STAGES.COMPLETED,
              toDieuTriId: 1281990,
            };
            return {
              ok: true,
              message:
                "Đã hoàn tất CBM Bơm xi măng (Tờ #1281990): đã kê Seduxen & ký P088 (đã bỏ qua Thụt tháo & Agatop/Stiprol — có lưu ý).",
              warnings: [
                "Phát hiện Agatop - 133ml đã kê sẵn trên tờ điều trị — vui lòng kiểm tra và điều chỉnh thủ công.",
                "Đã dùng chẩn đoán từ Bệnh án nội trú chính (lần 1).",
              ],
              pipelineState: structuredClone(sessionState),
            };
          }
          sessionState = {
            ...sessionState,
            stage: PREOP_STAGES.COMPLETED,
            toDieuTriId: 1281991,
            thoiGianYLenh: `${msg.selectedDateKey} 09:00:00`,
            templateCase: msg.templateCase || TEMPLATE_CASES.LUNG,
          };
          return {
            ok: true,
            data: { toDieuTriId: 1281991, skippedEnema: true },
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
            data: { toDieuTriId: 1281995, dateKey: key },
            pipelineState: structuredClone(sessionState),
          };
        }
        default:
          return { ok: true };
      }
    });

    // Part A: IDLE -> custom date & Mổ cổ -> deferred duplicate-click guard -> COMPLETED 4-button lock + independent Suất ăn
    const fixtureA = createPopupDomFixture({ includePreop: true });
    await initPopupApp({
      doc: fixtureA.doc,
      win: fixtureA.win,
      runtime: hub.runtime,
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 101, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314` }];
        },
        async reload() {
          tabReloadCount += 1;
        },
      },
    });

    assert.equal(fixtureA.els["preop-cement-btn"].disabled, false);
    assert.equal(fixtureA.els["preop-cement-btn"].textContent, "CBM Bơm xi măng");

    // Select custom Ngày y lệnh (+2) and Mổ cổ
    fixtureA.els["preop-care-date-select"].value = "2";
    fixtureA.els["preop-care-date-select"].dispatchEvent({ type: "change" });
    fixtureA.els["preop-case-co-btn"].click();

    fixtureA.els["tab-consultation"].click();
    await flushMicrotasks();

    cementMode = "deferred";
    fixtureA.els["preop-cement-btn"].click();
    // While in-flight: busy label, all CBM buttons disabled, second click ignored
    assert.equal(fixtureA.els["preop-cement-btn"].disabled, true);
    assert.equal(fixtureA.els["preop-cement-btn"].textContent, "Đang chạy CBM Bơm xi măng...");
    assert.equal(fixtureA.els["preop-care-btn"].disabled, true);
    assert.equal(fixtureA.els["preop-meal-btn"].disabled, true);
    fixtureA.els["preop-cement-btn"].dispatchEvent({ type: "click" });
    await flushMicrotasks();

    const cementMsgs = hub.sentMessages.filter((m) => m.type === MESSAGE_TYPES.RUN_PREOP_CEMENT);
    assert.equal(cementMsgs.length, 1);
    assert.equal(cementMsgs[0].nbDotDieuTriId, "597314");
    assert.equal(cementMsgs[0].dateOffset, 2);
    assert.equal(cementMsgs[0].dateKey, day2Key);
    assert.equal(cementMsgs[0].selectedDateKey, day2Key);
    assert.equal(cementMsgs[0].templateCase, TEMPLATE_CASES.CO);
    assert.equal(cementMsgs[0].hisOrigin, HIS_WEB_ORIGIN);

    sessionState = {
      ...sessionState,
      stage: PREOP_STAGES.COMPLETED,
      toDieuTriId: 1281991,
      thoiGianYLenh: `${day2Key} 09:00:00`,
      templateCase: TEMPLATE_CASES.CO,
    };
    deferredCementResolve({
      ok: true,
      data: { toDieuTriId: 1281991, skippedEnema: true },
      pipelineState: structuredClone(sessionState),
    });
    await flushMicrotasks();

    // COMPLETED locks all 4 CBM buttons, keeps Suất ăn active, renders explicit exclusion
    assert.equal(fixtureA.els["preop-care-btn"].disabled, true);
    assert.equal(fixtureA.els["preop-enema-btn"].disabled, true);
    assert.equal(fixtureA.els["preop-medicine-btn"].disabled, true);
    assert.equal(fixtureA.els["preop-cement-btn"].disabled, true);
    assert.equal(fixtureA.els["preop-cement-btn"].textContent, "CBM Bơm xi măng");
    assert.equal(fixtureA.els["preop-meal-btn"].disabled, false);
    assert.match(fixtureA.els["preop-stage-badge"].textContent, /Đã xong 3 bước CBM/);
    assert.match(fixtureA.els["preop-status"].children[0].className, /status-success/);
    assert.match(fixtureA.els["preop-status"].textContent, /đã bỏ qua Thụt tháo & Agatop\/Stiprol/);

    // Suất ăn remains independent per date
    fixtureA.els["preop-meal-btn"].click();
    await flushMicrotasks();
    assert.equal(fixtureA.els["preop-meal-btn"].disabled, true);
    assert.equal(fixtureA.els["preop-meal-btn"].textContent, "Đã đặt Suất ăn");
    fixtureA.els["preop-meal-date-select"].value = "2";
    fixtureA.els["preop-meal-date-select"].dispatchEvent({ type: "change" });
    assert.equal(fixtureA.els["preop-meal-btn"].disabled, false);

    // ENEMA_ORDERED disables CBM Bơm xi măng via PREOP_PIPELINE_UPDATED
    hub.emitRuntimeMessage({
      type: MESSAGE_TYPES.PREOP_PIPELINE_UPDATED,
      apiOrigin: HIS_API_ORIGIN,
      patientId: "597314",
      pipelineState: {
        ...sessionState,
        stage: PREOP_STAGES.ENEMA_ORDERED,
      },
    });
    assert.equal(fixtureA.els["preop-cement-btn"].disabled, true);
    assert.equal(fixtureA.els["preop-medicine-btn"].disabled, false);

    // Mismatched origin or patient is ignored
    hub.emitRuntimeMessage({
      type: MESSAGE_TYPES.PREOP_PIPELINE_UPDATED,
      apiOrigin: HIS_VDUG_ORIGIN,
      patientId: "597314",
      pipelineState: { ...sessionState, stage: PREOP_STAGES.IDLE },
    });
    assert.equal(fixtureA.els["preop-cement-btn"].disabled, true);
    fixtureA.win.dispatchEvent({ type: "pagehide" });

    // Part B: consultation_detail on his.vdug.org + CARE_CREATED -> OUT_OF_STOCK_ALL -> UNAUTHORIZED -> Warning success
    const fixtureB = createPopupDomFixture({ includePreop: true });
    const hubB = createRuntimeHub();
    sessionState = {
      stage: PREOP_STAGES.IDLE,
      toDieuTriId: null,
      thoiGianYLenh: null,
      templateCase: TEMPLATE_CASES.LUNG,
      mealOrderedDates: [],
      pendingMealsByDate: {},
      updatedAt: 1,
    };
    hubB.setHandler(async (msg) => {
      switch (msg.type) {
        case MESSAGE_TYPES.GET_AUTH_STATUS:
          return {
            ok: true,
            hasToken: true,
            webOrigin: HIS_VDUG_ORIGIN,
            signer: { nhanVienId: 11152, displayLabel: "BS Test", isExpired: false },
          };
        case MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT:
          return { ok: true, data: { patientId: "600111" } };
        case MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE:
          return { ok: true, pipelineState: structuredClone(sessionState) };
        case MESSAGE_TYPES.RUN_PREOP_CARE_LEVEL2:
          sessionState = {
            ...sessionState,
            stage: PREOP_STAGES.CARE_CREATED,
            toDieuTriId: 1281990,
          };
          return { ok: true, data: { toDieuTriId: 1281990 }, pipelineState: structuredClone(sessionState) };
        case MESSAGE_TYPES.RUN_PREOP_CEMENT:
          if (cementMode === "out_of_stock") {
            return {
              ok: false,
              code: "OUT_OF_STOCK_ALL",
              message: "Thuốc chuẩn bị mổ bơm xi măng đều hết tồn kho — chưa ký P088.",
              pipelineState: structuredClone(sessionState),
            };
          }
          if (cementMode === "unauthorized") {
            return {
              ok: false,
              code: "UNAUTHORIZED",
              message: "Token HIS đã hết hạn.",
              pipelineState: structuredClone(sessionState),
            };
          }
          sessionState = {
            ...sessionState,
            stage: PREOP_STAGES.COMPLETED,
            toDieuTriId: 1281990,
          };
          return {
            ok: true,
            message:
              "Đã hoàn tất CBM Bơm xi măng (Tờ #1281990) & ký P088 (đã bỏ qua Thụt tháo & Agatop/Stiprol).",
            warnings: [
              "Phát hiện Agatop - 133ml đã kê sẵn trên tờ điều trị — vui lòng kiểm tra và điều chỉnh thủ công.",
            ],
            pipelineState: structuredClone(sessionState),
          };
        default:
          return { ok: true, data: {} };
      }
    });

    await initPopupApp({
      doc: fixtureB.doc,
      win: fixtureB.win,
      runtime: hubB.runtime,
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
      tabs: {
        async query() {
          return [{
            id: 202,
            url: `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/99001`,
          }];
        },
        async reload() {
          tabReloadCount += 1;
        },
      },
    });

    // Tab 2 auto-selected on consultation_detail & patient resolved on his.vdug.org
    fixtureB.els["preop-care-btn"].click();
    await flushMicrotasks();
    assert.equal(fixtureB.els["preop-cement-btn"].disabled, false);

    // OUT_OF_STOCK_ALL renders red error and keeps CARE_CREATED retryable
    cementMode = "out_of_stock";
    fixtureB.els["preop-cement-btn"].click();
    await flushMicrotasks();
    assert.match(fixtureB.els["preop-status"].children[0].className, /status-error/);
    assert.match(fixtureB.els["preop-status"].textContent, /hết tồn kho/);
    assert.equal(fixtureB.els["preop-cement-btn"].disabled, false);

    // UNAUTHORIZED syncs #auth-error-banner + F5 guidance
    cementMode = "unauthorized";
    fixtureB.els["preop-cement-btn"].click();
    await flushMicrotasks();
    assert.equal(fixtureB.els["auth-error-banner"].hidden, false);
    assert.match(fixtureB.els["preop-status"].textContent, /F5/);

    // Retry succeeds with yellow warning & clears #auth-error-banner
    cementMode = "warning_from_care";
    fixtureB.els["preop-cement-btn"].click();
    await flushMicrotasks();
    assert.equal(fixtureB.els["auth-error-banner"].hidden, true);
    assert.match(fixtureB.els["preop-status"].children[0].className, /status-warning/);
    assert.match(fixtureB.els["preop-status"].textContent, /Agatop - 133ml đã kê sẵn/);
    assert.equal(fixtureB.els["preop-cement-btn"].disabled, true);
    const vdugCementCall = hubB.sentMessages.filter((m) => m.type === MESSAGE_TYPES.RUN_PREOP_CEMENT).pop();
    assert.equal(vdugCementCall.nbDotDieuTriId, "600111");
    assert.equal(vdugCementCall.hisOrigin, HIS_VDUG_ORIGIN);
    assert.equal(vdugCementCall.selectedDateKey, tomorrowKey.replace(tomorrowKey, dateOptions[0].dateKey));

    // Minimal legacy DOM stub without #preop-* initializes cleanly
    const minimalFixture = createPopupDomFixture({ includePreop: false });
    const minimalHub = createRuntimeHub();
    minimalHub.setHandler(async (msg) =>
      msg.type === MESSAGE_TYPES.GET_AUTH_STATUS
        ? { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } }
        : { ok: true, data: {} }
    );
    await initPopupApp({
      doc: minimalFixture.doc,
      win: minimalFixture.win,
      runtime: minimalHub.runtime,
      storage: tracked.storage,
      storageOnChanged: tracked.storageOnChanged,
      tabs: {
        async query() {
          return [{ id: 203, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314` }];
        },
      },
    });
    assert.equal(
      minimalHub.sentMessages.filter((m) => m.type === MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE).length,
      0
    );
    assert.equal(tabReloadCount, 0);
    assert.equal(fixtureA.win.getReloadCount(), 0);
    assert.equal(fixtureA.win.getAssignCount(), 0);
  });

  it("3. verifies Headless initContentApp(): zero DOM on idle, zero SPA observers/init RPCs, AUTOFILL_DISCHARGE (with conflict modal), RUN_CONSULTATION_AUTOFILL_FROM_POPUP, and pagehide cleanup", async () => {
    let mutationObserverConstructions = 0;
    const origMutationObserver = globalThis.MutationObserver;
    globalThis.MutationObserver = class TrackedMutationObserver {
      constructor() {
        mutationObserverConstructions += 1;
      }
      observe() {}
      disconnect() {}
    };

    try {
      const patientUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314`;
      const { doc, win } = createDomEnv(patientUrl);
      const tracked = createTrackedStorage();
      const hub = createRuntimeHub();

      const dischargeCalls = [];
      let inspectResult = { ok: true, hasOccupiedFields: false, occupiedFields: [] };
      const conflictModalChoices = [];

      const cleanup = initContentApp({
        doc,
        win,
        runtime: hub.runtime,
        storage: tracked.storage,
        storageOnChanged: tracked.storageOnChanged,
        loadDischargeModules: async () => ({
          AUTOFILL_MODES: {
            FILL_EMPTY_ONLY: "fill_empty_only",
            OVERWRITE_ALL: "overwrite_all",
          },
          inspectDischargeModalOccupancy: async () => inspectResult,
          autofillDischargeModal: async (args) => {
            dischargeCalls.push(args);
            return { ok: true, filledCount: 14, skippedCount: 0, warningCount: 0 };
          },
          showDischargeConflictModal: ({ occupiedFields }) => {
            const host = doc.createElement("div");
            host.id = "his-discharge-conflict-root";
            doc.body.appendChild(host);
            let resolveModal;
            const promise = new Promise((r) => {
              resolveModal = r;
            });
            return {
              host,
              promise,
              close(choice = CONFLICT_CHOICES.CANCEL) {
                conflictModalChoices.push({ count: occupiedFields.length, choice });
                host.remove();
                resolveModal(choice);
              },
            };
          },
        }),
      });

      // Zero DOM on idle, zero MutationObserver, zero navigation listeners, zero init RPCs
      assert.equal(doc.getElementById("his-surgery-helper-root"), null);
      assert.equal(doc.body.children.length, 0);
      assert.equal(mutationObserverConstructions, 0);
      assert.equal(win.getNavListeners().size, 0);
      assert.equal(win.getWinListeners().has("popstate"), false);
      assert.equal(win.getWinListeners().has("unload"), false);
      assert.equal(win.getWinListeners().has("beforeunload"), false);
      assert.equal(hub.sentMessages.length, 0);

      // Unrelated messages (including PREOP_PIPELINE_UPDATED) return false synchronously
      const ignored = await hub.dispatchTabMessage({
        type: MESSAGE_TYPES.PREOP_PIPELINE_UPDATED,
        patientId: "597314",
        pipelineState: { stage: PREOP_STAGES.COMPLETED },
      });
      assert.equal(ignored.asyncFlag, false);

      // Happy path AUTOFILL_DISCHARGE without occupied fields
      const okAutofill = await hub.dispatchTabMessage({
        type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
        nbDotDieuTriId: "597314",
        templateCase: TEMPLATE_CASES.LUNG,
        surgeryData: { chanDoan: "Thoát vị đĩa đệm L4-L5", tenPhauThuat: "Lấy nhân thoát vị" },
      });
      assert.equal(okAutofill.asyncFlag, true);
      assert.equal(okAutofill.response.ok, true);
      assert.equal(okAutofill.response.status, "completed");
      assert.equal(dischargeCalls.length, 1);
      assert.equal(dischargeCalls[0].mode, "overwrite_all");

      // Mismatched patient fails cleanly without calling autofill
      const mismatchRes = await hub.dispatchTabMessage({
        type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
        nbDotDieuTriId: "999999",
        surgeryData: { chanDoan: "Test" },
      });
      assert.equal(mismatchRes.response.ok, false);
      assert.equal(mismatchRes.response.code, "NO_ACTIVE_PATIENT");

      // Conflict modal path: returns awaiting_confirmation and executes on modal close
      inspectResult = {
        ok: true,
        hasOccupiedFields: true,
        occupiedFields: [{ key: "huongDieuTri", label: "Hướng điều trị", text: "Existing" }],
      };
      let modalResolveRef = null;
      const cleanup2 = initContentApp({
        doc,
        win,
        runtime: hub.runtime,
        storage: tracked.storage,
        storageOnChanged: tracked.storageOnChanged,
        loadDischargeModules: async () => ({
          AUTOFILL_MODES: {
            FILL_EMPTY_ONLY: "fill_empty_only",
            OVERWRITE_ALL: "overwrite_all",
          },
          inspectDischargeModalOccupancy: async () => inspectResult,
          autofillDischargeModal: async (args) => {
            dischargeCalls.push(args);
            return { ok: true, filledCount: 10, skippedCount: 1, warningCount: 0 };
          },
          showDischargeConflictModal: ({ occupiedFields }) => {
            const host = doc.createElement("div");
            host.id = "his-discharge-conflict-root";
            doc.body.appendChild(host);
            const promise = new Promise((r) => {
              modalResolveRef = (choice) => {
                conflictModalChoices.push({ count: occupiedFields.length, choice });
                host.remove();
                r(choice);
              };
            });
            return { host, promise, close: modalResolveRef };
          },
        }),
      });
      // Remove first listener so only cleanup2 handles this phase
      cleanup();

      const conflictRes = await hub.dispatchTabMessage({
        type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
        nbDotDieuTriId: "597314",
        surgeryData: { chanDoan: "Thoát vị đĩa đệm L4-L5", tenPhauThuat: "Lấy nhân thoát vị" },
      });
      assert.equal(conflictRes.response.ok, true);
      assert.equal(conflictRes.response.status, "awaiting_confirmation");
      assert.ok(doc.getElementById("his-discharge-conflict-root"));
      modalResolveRef(CONFLICT_CHOICES.FILL_EMPTY_ONLY);
      await flushMicrotasks();
      assert.equal(doc.getElementById("his-discharge-conflict-root"), null);
      assert.equal(dischargeCalls[dischargeCalls.length - 1].mode, "fill_empty_only");
      cleanup2();

      // Consultation Autofill on 1-segment consultation_detail route on his.vdug.org
      const consultUrl = `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/135169`;
      const envC = createDomEnv(consultUrl);
      const hubC = createRuntimeHub();
      let containerPresent = false;
      const consultCalls = [];

      hubC.setHandler(async (msg) => {
        if (msg.type === MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT) {
          return { ok: true, data: { patientId: "600222" } };
        }
        if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_CONTEXT) {
          return { ok: true, data: { patientId: "600222", tenKhoaNb: "Khoa Phẫu thuật Cột sống" } };
        }
        return { ok: true };
      });

      const cleanupC = initContentApp({
        doc: envC.doc,
        win: envC.win,
        runtime: hubC.runtime,
        storage: tracked.storage,
        storageOnChanged: tracked.storageOnChanged,
        loadConsultationModules: async () => ({
          findConsultationContainer: () => (containerPresent ? { container: envC.doc.body } : null),
          autofillConsultationForm: async (args) => {
            consultCalls.push(args);
            const choice = await args.resolveConflictMode({
              occupiedFields: [{ key: "chanDoan", label: "Chẩn đoán", text: "Cũ" }],
            });
            assert.equal(choice, CONFLICT_CHOICES.OVERWRITE_ALL);
            return { ok: true, filledCount: 11, warningCount: 0 };
          },
          showDischargeConflictModal: () => {
            const host = envC.doc.createElement("div");
            host.id = "his-discharge-conflict-root";
            envC.doc.body.appendChild(host);
            let closeFn;
            const promise = new Promise((r) => {
              closeFn = (choice = CONFLICT_CHOICES.CANCEL) => {
                host.remove();
                r(choice);
              };
            });
            // Simulate user clicking Overwrite All on next tick
            setTimeout(() => closeFn(CONFLICT_CHOICES.OVERWRITE_ALL), 0);
            return { host, promise, close: closeFn };
          },
        }),
      });

      // Early exit CONSULTATION_NOT_OPEN does NOT call GET_CONSULTATION_CONTEXT
      const notOpenRes = await hubC.dispatchTabMessage({
        type: MESSAGE_TYPES.RUN_CONSULTATION_AUTOFILL_FROM_POPUP,
      });
      assert.equal(notOpenRes.asyncFlag, true);
      assert.equal(notOpenRes.response.ok, false);
      assert.equal(notOpenRes.response.code, "CONSULTATION_NOT_OPEN");
      assert.equal(
        hubC.sentMessages.filter((m) => m.type === MESSAGE_TYPES.GET_CONSULTATION_CONTEXT).length,
        0
      );

      // Now container is open -> resolves patient, fetches context with hisOrigin, fills via conflict modal
      containerPresent = true;
      const consultOk = await hubC.dispatchTabMessage({
        type: MESSAGE_TYPES.RUN_CONSULTATION_AUTOFILL_FROM_POPUP,
      });
      assert.equal(consultOk.response.ok, true);
      assert.equal(consultOk.response.fromPopup, true);
      assert.equal(consultOk.response.filledCount, 11);
      assert.equal(consultCalls.length, 1);
      const ctxMsg = hubC.sentMessages.find((m) => m.type === MESSAGE_TYPES.GET_CONSULTATION_CONTEXT);
      assert.equal(ctxMsg.nbDotDieuTriId, "600222");
      assert.equal(ctxMsg.consultationId, "135169");
      assert.equal(ctxMsg.hisOrigin, HIS_VDUG_ORIGIN);

      // pagehide removes runtime.onMessage and storage.onChanged listeners cleanly
      assert.equal(hubC.listeners.size, 1);
      assert.ok(tracked.listeners.size >= 1);
      const listenersBeforePagehide = tracked.listeners.size;
      envC.win.dispatchEvent({ type: "pagehide" });
      assert.equal(hubC.listeners.size, 0);
      assert.equal(tracked.listeners.size, listenersBeforePagehide - 1);
      cleanupC();
    } finally {
      globalThis.MutationObserver = origMutationObserver;
    }
  });

  it("4. verifies widget/router deletion, clipboard.js preservation, minimal manifest permissions, and static XSS/CSP/bfcache hygiene", async () => {
    const widgetPath = resolve(EXTENSION_ROOT, "src/content/floating-widget.js");
    const routerPath = resolve(EXTENSION_ROOT, "src/content/spa-router.js");
    const clipboardPath = resolve(EXTENSION_ROOT, "src/content/clipboard.js");

    assert.equal(existsSync(widgetPath), false, "floating-widget.js must be deleted");
    assert.equal(existsSync(routerPath), false, "spa-router.js must be deleted");
    assert.equal(existsSync(clipboardPath), true, "clipboard.js must remain intact");

    // Zero remaining references in extension/src/
    for (const file of collectJsFiles(resolve(EXTENSION_ROOT, "src"))) {
      const code = readFileSync(file, "utf8");
      assert.equal(
        /floating-widget\.js|spa-router\.js/.test(code),
        false,
        `Stale widget/router reference in ${file}`
      );
    }

    // Clipboard fallback works on HTTP non-secure contexts
    const { doc, win } = createDomEnv(`${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314`);
    const copied = await copyTextToClipboard("Số 1 Tràng Thi, Hà Nội", {
      doc,
      nav: {},
      win,
    });
    assert.equal(copied, true);
    assert.deepEqual(doc.getExecCommandCalls(), ["copy"]);

    // Manifest permissions strictly minimal
    const manifest = JSON.parse(readFileSync(resolve(EXTENSION_ROOT, "manifest.json"), "utf8"));
    assert.deepEqual(manifest.permissions, [
      "activeTab",
      "storage",
      "webRequest",
      "clipboardWrite",
    ]);
    assert.equal(manifest.permissions.includes("scripting"), false);
    assert.deepEqual(manifest.content_scripts[0].js, ["src/content/content.js"]);
    assert.ok(manifest.web_accessible_resources[0].resources.includes("src/content/*.js"));

    // Zero XSS sinks & strict MV3 CSP / bfcache hygiene
    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    const popupJs = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.js"), "utf8");
    const contentMainJs = readFileSync(resolve(EXTENSION_ROOT, "src/content/content-main.js"), "utf8");

    assert.equal(/<script\b(?![^>]*\bsrc="popup\.js")/i.test(popupHtml), false);
    assert.equal(/\son[a-z]+\s*=/i.test(popupHtml), false);

    for (const [label, src] of [
      ["popup.js", popupJs],
      ["content-main.js", contentMainJs],
    ]) {
      assert.equal(/\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b|document\.write/i.test(src), false, `XSS sink in ${label}`);
      assert.equal(/["'](?:beforeunload|unload)["']/.test(src), false, `bfcache-blocking unload listener in ${label}`);
    }
  });
});
