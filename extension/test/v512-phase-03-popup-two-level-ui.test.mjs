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
        children.length = 0;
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
      setAttribute(name, val) {
        const key = String(name);
        const sVal = String(val);
        attributes.set(key, sVal);
        if (key === "id") id = sVal;
        if (key === "class") className = sVal;
        if (key === "hidden") hidden = true;
      },
      getAttribute(name) {
        return attributes.has(name) ? attributes.get(name) : null;
      },
      removeAttribute(name) {
        attributes.delete(name);
        if (name === "hidden") hidden = false;
      },
      focus() {
        doc.activeElement = el;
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

  const winListeners = new Map();
  const win = {
    isSecureContext: false,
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
  };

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
  const authErrorText = addEl("span", "auth-error-text", "auth-error-text");
  authErrorBanner.appendChild(authErrorText);

  const tabList = addEl("div", "", "tab-list", "", { attrs: { role: "tablist" } });
  const tabDischarge = addEl("button", "tab-discharge", "tab-btn tab-btn-active", "Ra viện + Chuyển tuyến", {
    attrs: { role: "tab", "aria-controls": "panel-discharge", "aria-selected": "true", tabindex: "0" },
  });
  const tabConsultation = addEl("button", "tab-consultation", "tab-btn", "Làm Hội chẩn", {
    attrs: { role: "tab", "aria-controls": "panel-consultation", "aria-selected": "false", tabindex: "-1" },
  });
  tabList.appendChild(tabDischarge);
  tabList.appendChild(tabConsultation);

  const panelDischarge = addEl("section", "panel-discharge", "tab-panel");
  const modeRaVienBtn = addEl("button", "mode-ravien-btn", "toggle-btn toggle-btn-active", "Ra viện");
  const modeChuyenTuyenBtn = addEl("button", "mode-chuyentuyen-btn", "toggle-btn", "Chuyển tuyến");
  const autofillBtn = addEl("button", "autofill-btn", "btn btn-success", "Điền thông tin ra viện", {
    disabled: true,
  });
  panelDischarge.appendChild(modeRaVienBtn);
  panelDischarge.appendChild(modeChuyenTuyenBtn);
  panelDischarge.appendChild(autofillBtn);

  // Cover Sheet Section
  const coverSheetSection = addEl("section", "cover-sheet-section", "cover-sheet-section");
  const coverSheetBadge = addEl("span", "cover-sheet-badge", "badge badge-muted", "Chưa kiểm tra");
  const coverSheetP478Badge = addEl("span", "cover-sheet-p478-badge", "badge badge-muted", "P478: Chưa kiểm tra");
  const coverSheetMucBBadge = addEl("span", "cover-sheet-mucb-badge", "badge badge-muted", "Mục B (P116): Chưa kiểm tra");
  const coverSheetSigner = addEl("div", "cover-sheet-signer", "cover-sheet-signer", "Người ký: Chưa xác định");
  const coverSheetSignBtn = addEl("button", "cover-sheet-sign-btn", "btn btn-cover", "Gán ký Tờ bìa BA + Mục B", {
    disabled: true,
  });
  const coverSheetStatus = addEl("div", "cover-sheet-status", "status-slot", "", { hidden: true });
  coverSheetSection.appendChild(coverSheetBadge);
  coverSheetSection.appendChild(coverSheetP478Badge);
  coverSheetSection.appendChild(coverSheetMucBBadge);
  coverSheetSection.appendChild(coverSheetSigner);
  coverSheetSection.appendChild(coverSheetSignBtn);
  coverSheetSection.appendChild(coverSheetStatus);
  panelDischarge.appendChild(coverSheetSection);

  // Referral / 4-Form Section + Director Sign Group
  const referralSection = addEl("section", "referral-section", "referral-section");
  const referralTitle = addEl("span", "referral-title", "status-label", "4 tờ Ra viện");
  const referralBadge = addEl("span", "referral-badge", "badge badge-muted", "Chưa kiểm tra");
  const referralP036Badge = addEl("span", "referral-p036-badge", "badge badge-muted", "P036: Chưa kiểm tra");
  const referralP060Badge = addEl("span", "referral-p060-badge", "badge badge-muted", "P060: Chưa kiểm tra");
  const referralP1324Badge = addEl("span", "referral-p1324-badge", "badge badge-muted", "P1324: Chưa kiểm tra");
  const referralP025Badge = addEl("span", "referral-p025-badge", "badge badge-muted", "P025: Chưa kiểm tra");
  const referralP054Badge = addEl("span", "referral-p054-badge", "badge badge-muted", "P054: Chưa kiểm tra", {
    hidden: true,
  });
  const referralInfo = addEl("div", "referral-info", "referral-info");
  const dischargeSignBtn = addEl("button", "discharge-sign-btn", "btn btn-referral", "Gán kí 4 tờ ra viện", {
    disabled: true,
  });
  const referralSignBtn = addEl("button", "referral-sign-btn", "btn btn-referral", "Gán kí 4 tờ chuyển tuyến", {
    hidden: true,
    disabled: true,
  });
  const directorSignGroup = addEl("div", "director-sign-group", "director-sign-group");
  const directorSignInfo = addEl(
    "div",
    "director-sign-info",
    "director-sign-info",
    "Thủ trưởng (P036, P060): Chưa kiểm tra"
  );
  const directorSignBtn = addEl("button", "director-sign-btn", "btn btn-director", "Gán kí thủ trưởng", {
    disabled: true,
  });
  const directorSignStatus = addEl("div", "director-sign-status", "status-slot", "", { hidden: true });
  directorSignGroup.appendChild(directorSignInfo);
  directorSignGroup.appendChild(directorSignBtn);
  directorSignGroup.appendChild(directorSignStatus);
  const referralStatus = addEl("div", "referral-status", "status-slot", "", { hidden: true });

  referralSection.appendChild(referralTitle);
  referralSection.appendChild(referralBadge);
  referralSection.appendChild(referralP036Badge);
  referralSection.appendChild(referralP060Badge);
  referralSection.appendChild(referralP1324Badge);
  referralSection.appendChild(referralP025Badge);
  referralSection.appendChild(referralP054Badge);
  referralSection.appendChild(referralInfo);
  referralSection.appendChild(dischargeSignBtn);
  referralSection.appendChild(referralSignBtn);
  referralSection.appendChild(directorSignGroup);
  referralSection.appendChild(referralStatus);
  panelDischarge.appendChild(referralSection);

  const panelConsultation = addEl("section", "panel-consultation", "tab-panel", "", { hidden: true });

  // Settings controls needed for live Thủ trưởng đơn vị* updates
  const settingsToggleBtn = addEl("button", "settings-toggle-btn", "header-settings-btn", "Cài đặt");
  const settingsSection = addEl("section", "settings-section", "settings-section", "", { hidden: true });
  const settingsSaveBtn = addEl("button", "settings-save-btn", "btn btn-primary", "Lưu cài đặt");
  const settingDirectorCurrent = addEl("div", "setting-director-current", "doctor-current");
  const directorCodeInput = addEl("input", "director-code-input", "text-input");
  const directorNameInput = addEl("input", "director-name-input", "text-input");
  settingsSection.appendChild(settingDirectorCurrent);
  settingsSection.appendChild(directorCodeInput);
  settingsSection.appendChild(directorNameInput);
  settingsSection.appendChild(settingsSaveBtn);

  mainView.appendChild(authErrorBanner);
  mainView.appendChild(tabList);
  mainView.appendChild(panelDischarge);
  mainView.appendChild(panelConsultation);
  body.appendChild(settingsToggleBtn);
  body.appendChild(mainView);
  body.appendChild(settingsSection);

  return {
    doc,
    win,
    els: Object.fromEntries(byId.entries()),
  };
}

function createRuntimeMock(rpcHandler) {
  const sentMessages = [];
  const runtime = {
    id: "test-extension-id",
    onMessage: {
      addListener() {},
      removeListener() {},
    },
    async sendMessage(msg) {
      sentMessages.push(msg);
      return rpcHandler(msg, sentMessages);
    },
  };
  return { runtime, sentMessages };
}

function createTabsMock(url = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594441`) {
  return {
    async query() {
      return [{ id: 101, url }];
    },
  };
}

describe("v5.12 Phase 03 — Popup 2-Level P478 Display & Gán kí thủ trưởng UI + Partial-Recovery UX", () => {
  it("1. renders P478 2-level hydration matrix (0/2, 1/2, 2/2, 1/1), live-syncs Người ký: on Thủ trưởng change, and forwards settings", async () => {
    const defaultSigner = {
      nhanVienId: 4576,
      userName: "toantd",
      fullName: "BS Trần Đình Toản",
      displayLabel: "VD01186 - BS Trần Đình Toản",
      isExpired: false,
    };

    const scenarios = [
      {
        name: "0/2 unsigned",
        coverPayload: {
          currentSigner: defaultSigner,
          coverSheet: {
            requiredLevels: 2,
            level1Signed: false,
            level2Signed: false,
            level2Skipped: false,
            signedLevelsCount: 0,
            signed: false,
          },
          mucB: { exists: true, signed: false },
          allSigned: false,
        },
        expectedP478: "P478: Chưa ký",
        expectedP478Tone: "badge-warn",
        expectedHeaderBadge: "Chưa gán ký",
        expectedDisabled: false,
        expectedSigner:
          "Người ký: Cấp 1: VD01186 - BS Trần Đình Toản · Cấp 2: VD01207 - Vũ Văn Cường",
      },
      {
        name: "1/2 signed with Mục B signed",
        coverPayload: {
          currentSigner: defaultSigner,
          coverSheet: {
            requiredLevels: 2,
            level1Signed: true,
            level2Signed: false,
            level2Skipped: false,
            signedLevelsCount: 1,
            signed: false,
            level1SignerName: "BS Trần Đình Toản",
          },
          mucB: { exists: true, signed: true },
          allSigned: false,
        },
        expectedP478: "P478: 1/2 cấp",
        expectedP478Tone: "badge-warn",
        expectedHeaderBadge: "Thiếu P478 cấp 2",
        expectedDisabled: false,
        expectedSigner:
          "Người ký: Cấp 1: BS Trần Đình Toản · Cấp 2: VD01207 - Vũ Văn Cường",
      },
      {
        name: "2/2 signed with Mục B signed",
        coverPayload: {
          currentSigner: defaultSigner,
          coverSheet: {
            requiredLevels: 2,
            level1Signed: true,
            level2Signed: true,
            level2Skipped: false,
            signedLevelsCount: 2,
            signed: true,
            level1SignerName: "BS Trần Đình Toản",
            level2SignerName: "Vũ Văn Cường",
          },
          mucB: { exists: true, signed: true },
          allSigned: true,
          signerName: "BS Trần Đình Toản",
        },
        expectedP478: "P478: Đã ký (2/2)",
        expectedP478Tone: "badge-ok",
        expectedHeaderBadge: "Đã gán ký",
        expectedDisabled: true,
        expectedSigner: "Người ký: Cấp 1: BS Trần Đình Toản · Cấp 2: Vũ Văn Cường",
      },
      {
        name: "1/1 single level (soCapKy === 1)",
        coverPayload: {
          currentSigner: defaultSigner,
          coverSheet: {
            requiredLevels: 1,
            level1Signed: true,
            level2Signed: false,
            level2Skipped: true,
            signedLevelsCount: 1,
            signed: true,
            level1SignerName: "BS Trần Đình Toản",
          },
          mucB: { exists: false, signed: false },
          allSigned: true,
          signerName: "BS Trần Đình Toản",
        },
        expectedP478: "P478: Đã ký",
        expectedP478Tone: "badge-ok",
        expectedHeaderBadge: "Đã gán ký",
        expectedDisabled: true,
        expectedSigner: "Người ký: BS Trần Đình Toản",
      },
    ];

    for (const sc of scenarios) {
      const { doc, win, els } = createPopupDomEnv();
      const { storage, storageOnChanged } = createTrackedStorage({
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
      });
      const { runtime } = createRuntimeMock((msg) => {
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return {
            ok: true,
            hasToken: true,
            webOrigin: HIS_WEB_ORIGIN,
            signer: defaultSigner,
          };
        }
        if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
          return { ok: true, data: sc.coverPayload };
        }
        if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
          return {
            ok: true,
            data: {
              mode: DISCHARGE_MODES.RA_VIEN,
              forms: {},
              directorTwoForms: {
                existingCount: 0,
                assignedCount: 0,
                readyCount: 0,
                blockedCount: 0,
                allAssigned: false,
              },
            },
          };
        }
        return { ok: true };
      });

      await initPopupApp({
        doc,
        win,
        runtime,
        tabs: createTabsMock(),
        storage,
        storageOnChanged,
        searchDebounceMs: 0,
      });
      await flushMicrotasks();

      assert.equal(els["cover-sheet-p478-badge"].textContent, sc.expectedP478, sc.name);
      assert.equal(
        els["cover-sheet-p478-badge"].className,
        `badge ${sc.expectedP478Tone}`,
        sc.name
      );
      assert.equal(els["cover-sheet-badge"].textContent, sc.expectedHeaderBadge, sc.name);
      assert.equal(els["cover-sheet-sign-btn"].disabled, sc.expectedDisabled, sc.name);
      assert.equal(els["cover-sheet-signer"].textContent, sc.expectedSigner, sc.name);
    }

    // Live-sync Thủ trưởng đơn vị* change (both via storage.onChanged & Settings save)
    const { doc, win, els } = createPopupDomEnv();
    const { storage, storageOnChanged } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const { runtime, sentMessages } = createRuntimeMock((msg) => {
      if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
        return {
          ok: true,
          hasToken: true,
          webOrigin: HIS_WEB_ORIGIN,
          signer: defaultSigner,
        };
      }
      if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
        return {
          ok: true,
          data: {
            currentSigner: defaultSigner,
            coverSheet: {
              requiredLevels: 2,
              level1Signed: true,
              level2Signed: false,
              level2Skipped: false,
              signed: false,
              level1SignerName: "BS Trần Đình Toản",
            },
            mucB: { exists: true, signed: true },
            allSigned: false,
          },
        };
      }
      if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
        return { ok: true, data: { mode: DISCHARGE_MODES.RA_VIEN, forms: {} } };
      }
      if (msg.type === MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER) {
        return {
          ok: true,
          status: "assigned",
          data: {
            coverSheet: {
              requiredLevels: 2,
              level1Signed: true,
              level2Signed: true,
              signed: true,
              level1SignerName: "BS Trần Đình Toản",
              level2SignerName: "BS Lê Văn Giám Đốc",
            },
            mucB: { exists: true, signed: true },
            allSigned: true,
          },
        };
      }
      return { ok: true };
    });

    await initPopupApp({
      doc,
      win,
      runtime,
      tabs: createTabsMock(),
      storage,
      storageOnChanged,
      searchDebounceMs: 0,
    });
    await flushMicrotasks();

    // Update Thủ trưởng via storage.set -> immediate live UI sync without reopening Popup
    await storage.set({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        ...DEFAULT_DISCHARGE_SETTINGS,
        hospitalDirectorCode: "VD02001",
        hospitalDirectorName: "BS Nguyễn Giám Đốc",
      },
    });
    await flushMicrotasks();

    assert.equal(
      els["cover-sheet-signer"].textContent,
      "Người ký: Cấp 1: BS Trần Đình Toản · Cấp 2: VD02001 - BS Nguyễn Giám Đốc"
    );

    // Also update via Settings manual inputs + Save button and verify forwarded settings on sign click
    els["director-code-input"].value = "VD09999";
    els["director-code-input"].dispatchEvent({ type: "input" });
    els["director-name-input"].value = "BS Lê Văn Giám Đốc";
    els["director-name-input"].dispatchEvent({ type: "input" });
    els["settings-save-btn"].click();
    await flushMicrotasks();

    assert.equal(
      els["cover-sheet-signer"].textContent,
      "Người ký: Cấp 1: BS Trần Đình Toản · Cấp 2: VD09999 - BS Lê Văn Giám Đốc"
    );

    els["cover-sheet-sign-btn"].click();
    await flushMicrotasks();

    const signCall = sentMessages.find(
      (msg) => msg.type === MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER
    );
    assert.ok(signCall, "Expected ASSIGN_COVER_SHEET_SIGNER RPC");
    assert.equal(signCall.settings?.hospitalDirectorCode, "VD09999");
    assert.equal(signCall.settings?.hospitalDirectorName, "BS Lê Văn Giám Đốc");
    assert.equal(els["cover-sheet-p478-badge"].textContent, "P478: Đã ký (2/2)");
    assert.equal(els["cover-sheet-sign-btn"].disabled, true);
  });

  it("2. handles P478 partial L2 failure with warning status, keeps button resumable (1/2 cấp), and locks on 2nd click + auth disconnect", async () => {
    const { doc, win, els } = createPopupDomEnv();
    const { storage, storageOnChanged } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        ...DEFAULT_DISCHARGE_SETTINGS,
        hospitalDirectorCode: "VD01207",
        hospitalDirectorName: "Vũ Văn Cường",
      },
    });

    let assignAttempt = 0;
    const { runtime } = createRuntimeMock((msg) => {
      if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
        return {
          ok: true,
          hasToken: true,
          webOrigin: HIS_WEB_ORIGIN,
          signer: { displayLabel: "VD01186 - BS Trần Đình Toản", isExpired: false },
        };
      }
      if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
        return {
          ok: true,
          data: {
            coverSheet: {
              requiredLevels: 2,
              level1Signed: false,
              level2Signed: false,
              signed: false,
            },
            mucB: { exists: true, signed: false },
            allSigned: false,
          },
        };
      }
      if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
        return { ok: true, data: { mode: DISCHARGE_MODES.RA_VIEN, forms: {} } };
      }
      if (msg.type === MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER) {
        assignAttempt += 1;
        if (assignAttempt === 1) {
          return {
            ok: false,
            partial: true,
            code: "SIGNING_PERMISSION_DENIED",
            message:
              "Tờ bìa BA (P478) Cấp 1 đã gán ký, Cấp 2 lỗi: Bác sĩ chưa có quyền KCV. Mục B (P116): đã gán ký",
            data: {
              coverSheet: {
                requiredLevels: 2,
                level1Signed: true,
                level2Signed: false,
                signed: false,
                level1SignerName: "BS Trần Đình Toản",
              },
              mucB: { exists: true, signed: true },
              allSigned: false,
              level2Error: { code: "SIGNING_PERMISSION_DENIED", message: "Thiếu quyền KCV" },
            },
          };
        }
        if (assignAttempt === 2) {
          return {
            ok: true,
            status: "assigned",
            data: {
              coverSheet: {
                requiredLevels: 2,
                level1Signed: true,
                level2Signed: true,
                signed: true,
                level1SignerName: "BS Trần Đình Toản",
                level2SignerName: "Vũ Văn Cường",
              },
              mucB: { exists: true, signed: true },
              allSigned: true,
            },
            message: "Đã gán ký Cấp 2 Tờ bìa BA (P478) thành công.",
          };
        }
        return { ok: false, code: "UNAUTHORIZED", message: "Hết phiên" };
      }
      return { ok: true };
    });

    await initPopupApp({
      doc,
      win,
      runtime,
      tabs: createTabsMock(),
      storage,
      storageOnChanged,
      searchDebounceMs: 0,
    });
    await flushMicrotasks();

    // First click -> L1 + Mục B done, L2 failed -> partial warning, button stays enabled
    els["cover-sheet-sign-btn"].click();
    await flushMicrotasks();

    assert.equal(els["cover-sheet-p478-badge"].textContent, "P478: 1/2 cấp");
    assert.equal(els["cover-sheet-mucb-badge"].textContent, "Mục B (P116): Đã ký");
    assert.equal(els["cover-sheet-badge"].textContent, "Thiếu P478 cấp 2");
    assert.equal(els["cover-sheet-sign-btn"].disabled, false);
    assert.equal(els["cover-sheet-status"].hidden, false);
    assert.match(els["cover-sheet-status"].children[0].className, /status-warning/);
    assert.match(els["cover-sheet-status"].textContent, /Cấp 2 lỗi/);

    // Second click -> 1-click resume completes L2 and locks button
    els["cover-sheet-sign-btn"].click();
    await flushMicrotasks();

    assert.equal(els["cover-sheet-p478-badge"].textContent, "P478: Đã ký (2/2)");
    assert.equal(els["cover-sheet-badge"].textContent, "Đã gán ký");
    assert.equal(els["cover-sheet-sign-btn"].disabled, true);
    assert.equal(els["cover-sheet-sign-btn"].textContent, "Đã gán ký");
    assert.match(els["cover-sheet-status"].children[0].className, /status-success/);
  });

  it("3. places #director-sign-group inside #director-queue-section after #referral-section, hydrates with 0 extra RPCs, stays active in both modes, and locks on allAssigned", async () => {
    const popupHtml = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
    const referralSectionMatch = popupHtml.match(
      /<section id="referral-section"[\s\S]*?<\/section>/
    );
    assert.ok(referralSectionMatch, "popup.html must define #referral-section");
    const directorQueueMatch = popupHtml.match(
      /<section id="director-queue-section"[\s\S]*?<\/section>/
    );
    assert.ok(directorQueueMatch, "popup.html must define #director-queue-section");
    const idxReferralSection = popupHtml.indexOf('id="referral-section"');
    const idxDirectorQueueSection = popupHtml.indexOf('id="director-queue-section"');
    assert.ok(idxReferralSection >= 0 && idxDirectorQueueSection > idxReferralSection);

    const referralBlock = referralSectionMatch[0];
    assert.ok(referralBlock.indexOf('id="referral-sign-btn"') >= 0);
    assert.ok(referralBlock.indexOf('id="referral-status"') >= 0);

    const directorQueueBlock = directorQueueMatch[0];
    const idxDirectorGroup = directorQueueBlock.indexOf('id="director-sign-group"');
    const idxDirectorInfo = directorQueueBlock.indexOf('id="director-sign-info"');
    const idxDirectorBtn = directorQueueBlock.indexOf('id="director-sign-btn"');
    const idxDirectorStatus = directorQueueBlock.indexOf('id="director-sign-status"');
    assert.ok(idxDirectorGroup >= 0);
    assert.ok(idxDirectorInfo > idxDirectorGroup && idxDirectorBtn > idxDirectorInfo);
    assert.ok(idxDirectorStatus > idxDirectorBtn);
    assert.match(popupHtml, /id="director-sign-status"[^>]*hidden/);
    assert.match(popupHtml, /id="director-sign-status"[^>]*aria-live="polite"/);

    // 0 extra Settings inputs added
    const settingsMatch = popupHtml.match(/<section id="settings-section"[\s\S]*?<\/section>\s*<\/main>/);
    assert.ok(settingsMatch);
    assert.equal((settingsMatch[0].match(/<fieldset/g) || []).length, 5);

    // Case A: Hydrate with ready directorTwoForms -> 0 extra RPCs, visible in both modes
    const { doc, win, els } = createPopupDomEnv();
    const { storage, storageOnChanged } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        ...DEFAULT_DISCHARGE_SETTINGS,
        dischargeMode: DISCHARGE_MODES.RA_VIEN,
      },
    });
    const { runtime, sentMessages } = createRuntimeMock((msg) => {
      if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
        return { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } };
      }
      if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
        return { ok: true, data: { coverSheet: { signed: true }, allSigned: true } };
      }
      if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
        return {
          ok: true,
          data: {
            mode: DISCHARGE_MODES.RA_VIEN,
            forms: { P036: { exists: true, signed: true }, P060: { exists: true, signed: true } },
            directorTwoForms: {
              existingCount: 2,
              assignedCount: 1,
              readyCount: 1,
              blockedCount: 0,
              allAssigned: false,
            },
          },
        };
      }
      return { ok: true };
    });

    await initPopupApp({
      doc,
      win,
      runtime,
      tabs: createTabsMock(),
      storage,
      storageOnChanged,
      searchDebounceMs: 0,
    });
    await flushMicrotasks();

    assert.deepEqual(
      sentMessages.map((m) => m.type),
      [
        MESSAGE_TYPES.GET_AUTH_STATUS,
        MESSAGE_TYPES.GET_COVER_SHEET_STATUS,
        MESSAGE_TYPES.GET_REFERRAL_STATUS,
      ]
    );
    assert.equal(els["director-sign-group"].hidden, false);
    assert.equal(els["director-sign-info"].textContent, "Thủ trưởng (P036, P060): 1/2 đã gán");
    assert.equal(els["director-sign-btn"].hidden, false);
    assert.equal(els["director-sign-btn"].disabled, false);
    assert.equal(els["director-sign-btn"].textContent, "Gán kí thủ trưởng");

    // Switch to Chuyển tuyến -> remains visible and enabled
    els["mode-chuyentuyen-btn"].click();
    await flushMicrotasks();
    assert.equal(els["director-sign-group"].hidden, false);
    assert.equal(els["director-sign-btn"].hidden, false);
    assert.equal(els["director-sign-btn"].disabled, false);

    // Case B: allAssigned === true locks button to "Đã gán kí thủ trưởng"
    const domLocked = createPopupDomEnv();
    const lockedStorage = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const lockedRuntime = createRuntimeMock((msg) => {
      if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
        return { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } };
      }
      if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
        return { ok: true, data: { coverSheet: { signed: true }, allSigned: true } };
      }
      if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
        return {
          ok: true,
          data: {
            mode: DISCHARGE_MODES.RA_VIEN,
            forms: {},
            directorTwoForms: {
              existingCount: 2,
              assignedCount: 2,
              readyCount: 0,
              blockedCount: 0,
              allAssigned: true,
            },
          },
        };
      }
      return { ok: true };
    });

    await initPopupApp({
      doc: domLocked.doc,
      win: domLocked.win,
      runtime: lockedRuntime.runtime,
      tabs: createTabsMock(),
      storage: lockedStorage.storage,
      storageOnChanged: lockedStorage.storageOnChanged,
      searchDebounceMs: 0,
    });
    await flushMicrotasks();

    assert.equal(
      domLocked.els["director-sign-info"].textContent,
      "Thủ trưởng (P036, P060): Đã gán (2/2)"
    );
    assert.equal(domLocked.els["director-sign-btn"].disabled, true);
    assert.equal(domLocked.els["director-sign-btn"].textContent, "Đã gán kí thủ trưởng");
  });

  it("4. wires #director-sign-btn (settings forwarding, busy guard, 3B/4C partial warning & recovery, auth disconnect)", async () => {
    const { doc, win, els } = createPopupDomEnv();
    const { storage, storageOnChanged } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        ...DEFAULT_DISCHARGE_SETTINGS,
        hospitalDirectorCode: "VD01207",
        hospitalDirectorName: "Vũ Văn Cường",
      },
    });

    let resolveFirstClick = null;
    let directorCallCount = 0;
    const { runtime, sentMessages } = createRuntimeMock((msg) => {
      if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
        return { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } };
      }
      if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
        return { ok: true, data: { coverSheet: { signed: true }, allSigned: true } };
      }
      if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
        return {
          ok: true,
          data: {
            mode: DISCHARGE_MODES.RA_VIEN,
            forms: { P036: { exists: true, signed: true }, P060: { exists: true, signed: true } },
            directorTwoForms: {
              existingCount: 2,
              assignedCount: 0,
              readyCount: 1,
              blockedCount: 1,
              allAssigned: false,
            },
          },
        };
      }
      if (msg.type === MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS) {
        directorCallCount += 1;
        if (directorCallCount === 1) {
          return new Promise((res) => {
            resolveFirstClick = res;
          });
        }
        if (directorCallCount === 2) {
          return {
            ok: true,
            status: "assigned",
            data: {
              directorTwoForms: {
                existingCount: 2,
                assignedCount: 2,
                readyCount: 0,
                blockedCount: 0,
                allAssigned: true,
              },
            },
            message: "Đã gán kí thủ trưởng thành công: P036.",
          };
        }
        return { ok: false, code: "UNAUTHORIZED", message: "Token hết hạn" };
      }
      return { ok: true };
    });

    await initPopupApp({
      doc,
      win,
      runtime,
      tabs: createTabsMock(),
      storage,
      storageOnChanged,
      searchDebounceMs: 0,
    });
    await flushMicrotasks();

    // Click 1 (in-flight busy check + double-click dedup)
    els["director-sign-btn"].click();
    assert.equal(els["director-sign-btn"].disabled, true);
    assert.equal(els["director-sign-btn"].textContent, "Đang gán kí thủ trưởng...");
    els["director-sign-btn"].click();
    await flushMicrotasks();
    assert.equal(
      sentMessages.filter((m) => m.type === MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS).length,
      1
    );

    // Resolve Click 1 with 3B/4C partial result: P060 ok, P036 blocked on L1 digital sign
    resolveFirstClick({
      ok: false,
      partial: true,
      code: "LEVEL1_NOT_DIGITALLY_SIGNED",
      message:
        "Đã gán kí thủ trưởng: P060 (20678920). Chưa gán được: P036: P036 chưa ký số cấp 1.",
      data: {
        directorTwoForms: {
          existingCount: 2,
          assignedCount: 1,
          readyCount: 0,
          blockedCount: 1,
          allAssigned: false,
        },
        failedItems: [
          {
            formCode: "P036",
            code: "LEVEL1_NOT_DIGITALLY_SIGNED",
            message: "P036 chưa ký số cấp 1.",
          },
        ],
      },
    });
    await flushMicrotasks();

    const firstSignMsg = sentMessages.find(
      (m) => m.type === MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS
    );
    assert.equal(firstSignMsg.nbDotDieuTriId, "594441");
    assert.equal(firstSignMsg.settings?.hospitalDirectorCode, "VD01207");
    assert.equal(
      els["director-sign-info"].textContent,
      "Thủ trưởng (P036, P060): 1/2 đã gán (1 chờ ký số C1)"
    );
    assert.equal(els["director-sign-btn"].disabled, false);
    assert.equal(els["director-sign-status"].hidden, false);
    assert.match(els["director-sign-status"].children[0].className, /status-warning/);
    assert.match(els["director-sign-status"].textContent, /P036 chưa ký số cấp 1/);

    // Click 2 -> clinician digitally signed P036, retry completes & locks button
    els["director-sign-btn"].click();
    await flushMicrotasks();

    assert.equal(
      els["director-sign-info"].textContent,
      "Thủ trưởng (P036, P060): Đã gán (2/2)"
    );
    assert.equal(els["director-sign-btn"].disabled, true);
    assert.equal(els["director-sign-btn"].textContent, "Đã gán kí thủ trưởng");
    assert.match(els["director-sign-status"].children[0].className, /status-success/);

    // Auth disconnect test on UNAUTHORIZED
    const domAuth = createPopupDomEnv();
    const authStorage = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const authRuntime = createRuntimeMock((msg) => {
      if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
        return { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } };
      }
      if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
        return { ok: true, data: { coverSheet: { signed: true }, allSigned: true } };
      }
      if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
        return {
          ok: true,
          data: {
            mode: DISCHARGE_MODES.RA_VIEN,
            forms: {},
            directorTwoForms: {
              existingCount: 1,
              assignedCount: 0,
              readyCount: 1,
              blockedCount: 0,
              allAssigned: false,
            },
          },
        };
      }
      if (msg.type === MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS) {
        return { ok: false, code: "UNAUTHORIZED", message: "Phiên đăng nhập đã hết hạn." };
      }
      return { ok: true };
    });

    await initPopupApp({
      doc: domAuth.doc,
      win: domAuth.win,
      runtime: authRuntime.runtime,
      tabs: createTabsMock(),
      storage: authStorage.storage,
      storageOnChanged: authStorage.storageOnChanged,
      searchDebounceMs: 0,
    });
    await flushMicrotasks();

    domAuth.els["director-sign-btn"].click();
    await flushMicrotasks();

    assert.equal(domAuth.els["auth-error-banner"].hidden, false);
    assert.match(domAuth.els["auth-error-text"].textContent, /F5/);
    assert.match(domAuth.els["director-sign-status"].children[0].className, /status-error/);
  });

  it("5. initializes cleanly with minimal 5-element DOM stub, has required popup.css rules, and uses zero innerHTML", async () => {
    const stubEls = new Map();
    for (const id of ["main-view", "settings-section", "tab-discharge", "panel-discharge", "autofill-btn"]) {
      stubEls.set(id, {
        id,
        hidden: false,
        disabled: true,
        className: "",
        textContent: "",
        setAttribute() {},
        addEventListener() {},
        removeEventListener() {},
        focus() {},
      });
    }
    const minimalDoc = {
      getElementById(id) {
        return stubEls.get(id) ?? null;
      },
      querySelector() {
        return null;
      },
      createElement(tag) {
        return { tagName: tag, style: {}, children: [], appendChild() {} };
      },
    };
    const minimalWin = { addEventListener() {}, removeEventListener() {} };
    const { storage, storageOnChanged } = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
    });
    const { runtime } = createRuntimeMock((msg) => {
      if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
        return { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { isExpired: false } };
      }
      return { ok: true, data: {} };
    });

    const app = await initPopupApp({
      doc: minimalDoc,
      win: minimalWin,
      runtime,
      tabs: createTabsMock(),
      storage,
      storageOnChanged,
      searchDebounceMs: 0,
    });
    assert.equal(typeof app.getActiveTab, "function");

    const popupCss = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.css"), "utf8");
    assert.match(popupCss, /\.cover-sheet-signer\s*\{[^}]*overflow-wrap:\s*anywhere/);
    assert.match(popupCss, /\.cover-sheet-signer\s*\{[^}]*line-height:\s*1\.35/);
    assert.match(popupCss, /\.director-sign-group\s*\{/);
    assert.match(popupCss, /\.director-sign-info\s*\{/);
    assert.match(popupCss, /\.btn-director\s*\{/);

    const popupJs = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.js"), "utf8");
    const codeOnly = popupJs.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(
      codeOnly,
      /\.(innerHTML|outerHTML|insertAdjacentHTML)\b|\beval\s*\(|\bnew\s+Function\b/
    );
  });
});
