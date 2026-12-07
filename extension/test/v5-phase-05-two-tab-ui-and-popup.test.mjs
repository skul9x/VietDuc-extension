import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  HIS_VDUG_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import {
  computeConsultationExtractDisplay,
  computeCoverSheetDisplay,
  setupAriaTabs,
} from "../src/shared/ui-helpers.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");

const flushMicrotasks = () => new Promise((resolvePromise) => setTimeout(resolvePromise, 0));

function createTrackedLocalStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  const listeners = new Set();

  const storageOnChanged = {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
  };

  const storage = {
    async get(keys) {
      if (keys == null) return Object.fromEntries(store.entries());
      const list = Array.isArray(keys)
        ? keys
        : typeof keys === "string"
          ? [keys]
          : Object.keys(keys);
      const out = {};
      for (const k of list) {
        if (store.has(k)) out[k] = store.get(k);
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
        for (const fn of listeners) fn(changes, "local");
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) store.delete(k);
    },
  };

  return { storage, storageOnChanged, store };
}

function createShadowDomHarness() {
  const docListeners = new Map();
  const winListeners = new Map();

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

  function buildEvent(startNode, rawEvent) {
    let stopped = false;
    let defaultPrevented = false;
    const path = [];
    let cursor = startNode;
    while (cursor) {
      path.push(cursor);
      cursor = cursor.parentNode ?? cursor.host ?? null;
    }
    path.push(doc);

    return {
      event: {
        ...rawEvent,
        target: rawEvent?.target ?? startNode,
        get defaultPrevented() {
          return defaultPrevented;
        },
        preventDefault() {
          defaultPrevented = true;
        },
        stopPropagation() {
          stopped = true;
        },
        composedPath() {
          return [...path];
        },
      },
      isStopped: () => stopped,
    };
  }

  function dispatchWithBubbling(startNode, rawEvent) {
    const { event, isStopped } = buildEvent(startNode, rawEvent);
    let cursor = startNode;
    while (cursor && !isStopped()) {
      const handlers = cursor._listeners?.get(event.type) ?? [];
      for (const fn of [...handlers]) {
        fn(event);
        if (isStopped()) break;
      }
      if (isStopped()) break;
      cursor = cursor.parentNode ?? cursor.host ?? null;
    }

    if (!isStopped() && startNode !== doc) {
      for (const fn of [...(docListeners.get(event.type) ?? [])]) {
        fn(event);
        if (isStopped()) break;
      }
    }
    return event;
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
        if (child.parentNode && child.parentNode !== el) {
          child.parentNode.removeChild(child);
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
      remove() {
        parentNode?.removeChild(el);
      },
      setAttribute(name, val) {
        const key = String(name);
        const strVal = String(val);
        attributes.set(key, strVal);
        if (key === "id") id = strVal;
        if (key === "class") className = strVal;
      },
      getAttribute(name) {
        return attributes.has(String(name)) ? attributes.get(String(name)) : null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      dispatchEvent(rawEvent) {
        return dispatchWithBubbling(el, rawEvent);
      },
      click() {
        if (disabled) return;
        dispatchWithBubbling(el, { type: "click", target: el });
      },
      focus() {
        doc.activeElement = el;
      },
      attachShadow(opts) {
        const root = createEl("#shadow-root");
        root.mode = opts?.mode ?? "open";
        root.host = el;
        shadowRoot = root;
        return root;
      },
      queryAll(predicate) {
        const out = [];
        for (const child of children) {
          if (predicate(child)) out.push(child);
          out.push(...child.queryAll(predicate));
        }
        return out;
      },
      querySelector(selector) {
        return el.queryAll((node) => matchesSelector(node, selector))[0] ?? null;
      },
      querySelectorAll(selector) {
        return el.queryAll((node) => matchesSelector(node, selector));
      },
      getElementById(targetId) {
        return el.queryAll((node) => node.id === targetId)[0] ?? null;
      },
    };
    return el;
  }

  const doc = {
    activeElement: null,
    body: null,
    documentElement: null,
    createElement(tag) {
      return createEl(tag);
    },
    getElementById(targetId) {
      return doc.body.getElementById(targetId) ?? doc.documentElement.getElementById(targetId);
    },
    querySelector(selector) {
      return doc.body.querySelector(selector) ?? doc.documentElement.querySelector(selector);
    },
    querySelectorAll(selector) {
      return doc.body.querySelectorAll(selector);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };
  doc.documentElement = createEl("html");
  doc.body = createEl("body");
  doc.documentElement.appendChild(doc.body);

  const win = {
    isSecureContext: false,
    location: { href: `${HIS_WEB_ORIGIN}/` },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  return { doc, win };
}

function createPopupDomFromHtml() {
  const html = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
  const { doc, win } = createShadowDomHarness();
  const voidTags = new Set(["meta", "link", "input", "br", "hr", "img"]);
  const stack = [doc.body];

  const tokenRegex = /<!--[\s\S]*?-->|<\/?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
  let match;
  while ((match = tokenRegex.exec(html)) !== null) {
    const [full, tagRaw, attrsRaw, textChunk] = match;
    if (full.startsWith("<!--")) continue;
    if (textChunk !== undefined) {
      const parent = stack[stack.length - 1];
      if (parent && parent.children.length === 0 && textChunk.trim()) {
        parent.textContent = textChunk.trim();
      }
      continue;
    }

    const tag = tagRaw.toLowerCase();
    if (tag === "html" || tag === "head" || tag === "body" || tag === "script" || tag === "title" || full.startsWith("<!")) {
      continue;
    }

    if (full.startsWith("</")) {
      while (stack.length > 1 && stack[stack.length - 1].tagName !== tag.toUpperCase()) {
        stack.pop();
      }
      if (stack.length > 1) {
        stack.pop();
      }
      continue;
    }

    const el = doc.createElement(tag);
    const attrRegex = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
    let attrMatch;
    while ((attrMatch = attrRegex.exec(attrsRaw)) !== null) {
      const [, name, val] = attrMatch;
      if (name === "hidden") {
        el.hidden = true;
      } else if (name === "disabled") {
        el.disabled = true;
      } else if (name === "selected") {
        el.selected = true;
      } else if (name === "value" && val !== undefined) {
        el.value = val;
      } else if (name === "type" && val !== undefined) {
        el.type = val;
      } else if (val !== undefined) {
        el.setAttribute(name, val);
      } else {
        el.setAttribute(name, "");
      }
    }

    stack[stack.length - 1].appendChild(el);
    if (!voidTags.has(tag) && !full.endsWith("/>")) {
      stack.push(el);
    }
  }

  return { doc, win };
}

describe("v5.0 Phase 05: 2-Tab WAI-ARIA UI/UX (Popup & Shared View-Models)", () => {
  it("1. Popup & shared setupAriaTabs render WAI-ARIA 2-tab pattern with keyboard navigation, and shared view-models enforce P205/P478+P116 rules safely", () => {
    const { doc } = createPopupDomFromHtml();
    const tabChanges = [];
    const tabList = doc.querySelector('[role="tablist"]');
    const tabDischarge = doc.getElementById("tab-discharge");
    const tabConsultation = doc.getElementById("tab-consultation");
    const panelDischarge = doc.getElementById("panel-discharge");
    const panelConsultation = doc.getElementById("panel-consultation");
    const tabsApi = setupAriaTabs({
      tabList,
      tabs: [
        { name: "discharge", tabEl: tabDischarge, panelEl: panelDischarge },
        { name: "consultation", tabEl: tabConsultation, panelEl: panelConsultation },
      ],
      onSelect: (tabName) => tabChanges.push(tabName),
    });

    assert.equal(tabDischarge.getAttribute("role"), "tab");
    assert.equal(tabConsultation.getAttribute("role"), "tab");
    assert.equal(tabDischarge.getAttribute("aria-controls"), "panel-discharge");
    assert.equal(tabConsultation.getAttribute("aria-controls"), "panel-consultation");
    assert.equal(panelDischarge.getAttribute("role"), "tabpanel");
    assert.equal(panelDischarge.getAttribute("aria-labelledby"), "tab-discharge");
    assert.equal(panelConsultation.getAttribute("role"), "tabpanel");
    assert.equal(panelConsultation.getAttribute("aria-labelledby"), "tab-consultation");

    assert.equal(tabsApi.getActiveTab(), "discharge");
    assert.equal(tabDischarge.getAttribute("aria-selected"), "true");
    assert.equal(tabDischarge.getAttribute("tabindex"), "0");
    assert.equal(tabConsultation.getAttribute("aria-selected"), "false");
    assert.equal(tabConsultation.getAttribute("tabindex"), "-1");
    assert.equal(panelDischarge.hidden, false);
    assert.equal(panelConsultation.hidden, true);

    tabDischarge.focus();
    const rightEv = tabDischarge.dispatchEvent({ type: "keydown", key: "ArrowRight" });
    assert.equal(rightEv.defaultPrevented, true);
    assert.equal(tabsApi.getActiveTab(), "consultation");
    assert.equal(doc.activeElement, tabConsultation);
    assert.equal(tabConsultation.getAttribute("aria-selected"), "true");
    assert.equal(tabConsultation.getAttribute("tabindex"), "0");
    assert.equal(panelDischarge.hidden, true);
    assert.equal(panelConsultation.hidden, false);

    tabConsultation.dispatchEvent({ type: "keydown", key: "ArrowRight" });
    assert.equal(tabsApi.getActiveTab(), "discharge");
    assert.equal(doc.activeElement, tabDischarge);

    tabDischarge.dispatchEvent({ type: "keydown", key: "ArrowLeft" });
    assert.equal(tabsApi.getActiveTab(), "consultation");
    tabConsultation.dispatchEvent({ type: "keydown", key: "Home" });
    assert.equal(tabsApi.getActiveTab(), "discharge");
    tabDischarge.dispatchEvent({ type: "keydown", key: "End" });
    assert.equal(tabsApi.getActiveTab(), "consultation");
    assert.ok(tabChanges.includes("consultation"));

    // Shared view-models: P205 & combined P478+P116
    const unsignedExtract = computeConsultationExtractDisplay({
      checked: true,
      hasConsultations: true,
      hasUnsignedExtract: true,
      targetConsultation: { id: "900123" },
    });
    assert.equal(unsignedExtract.canSign, true);
    assert.match(unsignedExtract.infoText, /#900123/);

    const signedExtract = computeConsultationExtractDisplay({
      checked: true,
      hasConsultations: true,
      hasUnsignedExtract: false,
      allSigned: true,
      latestConsultation: { id: "900123", signerName: "BS Hùng" },
    });
    assert.equal(signedExtract.canSign, false);
    assert.equal(signedExtract.badgeText, "Đã gán ký");

    const partialCover = computeCoverSheetDisplay({
      checked: true,
      signed: false,
      allSigned: false,
      partial: true,
      coverSheet: { signed: true, signerName: "BS Cường" },
      mucB: { exists: true, signed: false },
    });
    assert.equal(partialCover.p478Badge.text, "P478: Đã ký");
    assert.equal(partialCover.mucBBadge.text, "Mục B (P116): Chưa ký");
    assert.equal(partialCover.allSigned, false);
  });

  it("4. Popup supports both his.vdug.org (with RESOLVE_CONSULTATION_PATIENT) and 10.212.1.100, forwards hisOrigin, and runs Tab 2 actions", async () => {
    // Case A: https://his.vdug.org/.../bien-ban-hoi-chan/chi-tiet/134593
    {
      const { doc, win } = createPopupDomFromHtml();
      const { storage, storageOnChanged } = createTrackedLocalStorage();
      const rpcCalls = [];
      const tabMessages = [];
      let signResolved = false;

      const runtime = {
        id: "test-ext-id",
        async sendMessage(msg) {
          rpcCalls.push(msg);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return {
              ok: true,
              hasToken: true,
              webOrigin: HIS_VDUG_ORIGIN,
              signer: { nhanVienId: 77, userName: "bs_a", fullName: "Bác sĩ A", displayLabel: "bs_a - Bác sĩ A", isExpired: false },
            };
          }
          if (msg.type === MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT) {
            return { ok: true, data: { consultationId: "134593", patientId: "587722" } };
          }
          if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
            return {
              ok: true,
              data: {
                signed: true,
                allSigned: false,
                coverSheet: { signed: true },
                mucB: { exists: true, signed: false },
              },
            };
          }
          if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
            return { ok: true, data: { hasExistingReferral: false, signed: false } };
          }
          if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS) {
            return {
              ok: true,
              data: {
                hasConsultations: true,
                hasUnsignedExtract: !signResolved,
                allSigned: signResolved,
                targetConsultation: signResolved ? null : { id: "134593" },
                latestConsultation: { id: "134593", signerName: signResolved ? "Bác sĩ A" : null },
              },
            };
          }
          if (msg.type === MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT) {
            signResolved = true;
            return {
              ok: true,
              status: "assigned",
              data: { consultationId: "134593", signed: true, signerName: "Bác sĩ A" },
              message: "Đã gán ký Trích biên bản hội chẩn (P205) thành công.",
            };
          }
          return { ok: true, data: [] };
        },
      };

      const tabs = {
        async query() {
          return [
            {
              id: 88,
              url: `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/134593`,
            },
          ];
        },
        async sendMessage(tabId, msg) {
          tabMessages.push({ tabId, msg });
          return { ok: true, filledCount: 10, warningCount: 0, message: "Đã điền 10 trường Hội chẩn" };
        },
        async create() {},
      };

      const popupApi = await initPopupApp({ doc, win, runtime, tabs, storage, storageOnChanged });
      await flushMicrotasks();

      assert.equal(doc.getElementById("origin-chip").textContent, "his.vdug.org");
      assert.equal(doc.getElementById("origin-chip").hidden, false);
      assert.equal(doc.getElementById("auth-error-banner").hidden, true);
      assert.equal(popupApi.getActiveTab(), "consultation");
      assert.equal(doc.getElementById("panel-consultation").hidden, false);
      assert.equal(doc.getElementById("panel-discharge").hidden, true);

      // Verify hisOrigin forwarded on every RPC
      assert.ok(rpcCalls.length >= 5);
      for (const call of rpcCalls) {
        assert.equal(call.hisOrigin, HIS_VDUG_ORIGIN, `${call.type} must forward hisOrigin=${HIS_VDUG_ORIGIN}`);
      }
      assert.ok(rpcCalls.some((c) => c.type === MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT && c.consultationId === "134593"));

      // Conditional sign extract button is visible & enabled
      const signExtractBtn = doc.getElementById("consult-extract-sign-btn");
      assert.equal(signExtractBtn.hidden, false);
      assert.equal(signExtractBtn.disabled, false);

      // Click Hội chẩn autofill button -> sends RUN_CONSULTATION_AUTOFILL_FROM_POPUP to tab 88
      doc.getElementById("consult-autofill-btn").click();
      await flushMicrotasks();
      assert.equal(tabMessages.length, 1);
      assert.equal(tabMessages[0].tabId, 88);
      assert.equal(tabMessages[0].msg.type, MESSAGE_TYPES.RUN_CONSULTATION_AUTOFILL_FROM_POPUP);

      // Click Gán ký Trích biên bản hội chẩn -> sends SIGN_CONSULTATION_EXTRACT and hides button on success
      signExtractBtn.click();
      await flushMicrotasks();
      assert.ok(
        rpcCalls.some(
          (c) =>
            c.type === MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT &&
            c.hisOrigin === HIS_VDUG_ORIGIN &&
            c.consultationId === "134593"
        )
      );
      assert.equal(signExtractBtn.hidden, false);
      assert.equal(signExtractBtn.disabled, true);
      assert.equal(doc.getElementById("consult-extract-badge").textContent, "Đã gán ký");
    }

    // Case B: http://10.212.1.100:2320/.../582732 with 0 consultations -> Tab 1 active & Tab 2 button hidden
    {
      const { doc, win } = createPopupDomFromHtml();
      const { storage, storageOnChanged } = createTrackedLocalStorage();
      const rpcCalls = [];

      const runtime = {
        id: "test-ext-id",
        async sendMessage(msg) {
          rpcCalls.push(msg);
          if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
            return { ok: true, hasToken: true, webOrigin: HIS_WEB_ORIGIN, signer: { displayLabel: "bs_b", isExpired: false } };
          }
          if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS) {
            return {
              ok: true,
              data: { hasConsultations: false, hasUnsignedExtract: false, allSigned: false },
            };
          }
          if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
            return { ok: true, data: { signed: false, coverSheet: { signed: false }, mucB: { exists: false } } };
          }
          if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
            return { ok: true, data: { hasExistingReferral: false, signed: false } };
          }
          return { ok: true, data: [] };
        },
      };

      const tabs = {
        async query() {
          return [{ id: 12, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732` }];
        },
        async create() {},
      };

      const popupApi = await initPopupApp({ doc, win, runtime, tabs, storage, storageOnChanged });
      await flushMicrotasks();

      assert.equal(doc.getElementById("origin-chip").textContent, "10.212.1.100");
      assert.equal(popupApi.getActiveTab(), "discharge");
      assert.equal(doc.getElementById("consult-extract-sign-btn").hidden, false);
      assert.equal(doc.getElementById("consult-extract-sign-btn").disabled, false);
      assert.equal(
        rpcCalls.some((c) => c.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS),
        false,
        "Tab 2 consultation status must lazy-load only when Tab 2 is opened"
      );
      assert.equal(
        doc.getElementById("consult-extract-info").textContent,
        "Chưa kiểm tra Biên bản hội chẩn (P205)"
      );
      doc.getElementById("tab-consultation").click();
      await flushMicrotasks();
      assert.equal(doc.getElementById("consult-extract-sign-btn").hidden, false);
      assert.equal(doc.getElementById("consult-extract-sign-btn").disabled, true);
      assert.equal(doc.getElementById("consult-extract-info").textContent, "Chưa có Biên bản hội chẩn");
      for (const call of rpcCalls) {
        assert.equal(call.hisOrigin, HIS_WEB_ORIGIN);
      }
    }
  });

  it("5. Popup Settings splits Tên trưởng khoa* vs Thủ trưởng đơn vị* + Hội chẩn staff pickers, lazy-loads catalog once, and persists cleanly", async () => {
    const { doc, win } = createPopupDomFromHtml();
    const { storage, storageOnChanged, store } = createTrackedLocalStorage();
    let staffFetchCount = 0;

    const catalog = [
      { ma: "VD01111", ten: "Nguyễn Trưởng Khoa", label: "VD01111 - Nguyễn Trưởng Khoa" },
      { ma: "VD02222", ten: "Trần Thủ Trưởng", label: "VD02222 - Trần Thủ Trưởng" },
      { ma: "VD03333", ten: "Lê Chủ Trì", label: "VD03333 - Lê Chủ Trì" },
      { ma: "VD04444", ten: "Phạm Phẫu Thuật", label: "VD04444 - Phạm Phẫu Thuật" },
      { ma: "VD05555", ten: "Hoàng Thư Ký", label: "VD05555 - Hoàng Thư Ký" },
    ];

    const runtime = {
      id: "test-ext-id",
      async sendMessage(msg) {
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return { ok: true, hasToken: true, webOrigin: HIS_VDUG_ORIGIN, signer: { displayLabel: "bs_a", isExpired: false } };
        }
        if (msg.type === MESSAGE_TYPES.GET_STAFF_DIRECTORY) {
          staffFetchCount += 1;
          assert.equal(msg.hisOrigin, HIS_VDUG_ORIGIN);
          return { ok: true, data: catalog };
        }
        return { ok: true, data: {} };
      },
    };

    const tabs = {
      async query() {
        return [{ id: 5, url: `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/danh-sach` }];
      },
      async create() {},
    };

    await initPopupApp({ doc, win, runtime, tabs, storage, storageOnChanged, searchDebounceMs: 0 });
    await flushMicrotasks();

    // Staff directory is NOT fetched eagerly before opening Settings
    assert.equal(staffFetchCount, 0);

    // Open Settings -> fetches GET_STAFF_DIRECTORY once
    doc.getElementById("settings-toggle-btn").click();
    await flushMicrotasks();
    assert.equal(staffFetchCount, 1);
    assert.equal(doc.getElementById("settings-section").hidden, false);

    // Re-toggling Settings does not re-fetch catalog
    doc.getElementById("settings-back-btn").click();
    doc.getElementById("settings-toggle-btn").click();
    await flushMicrotasks();
    assert.equal(staffFetchCount, 1);

    // Accent-insensitive Vietnamese search filters Trưởng khoa options
    const deptSearch = doc.getElementById("dept-head-search-input");
    const deptSelect = doc.getElementById("dept-head-select");
    deptSearch.value = "truong khoa";
    deptSearch.dispatchEvent({ type: "input" });
    assert.equal(deptSelect.children.length, 1);
    assert.equal(deptSelect.children[0].value, "VD01111");

    // Pick independent Trưởng khoa & Thủ trưởng đơn vị
    deptSelect.value = "VD01111";
    deptSelect.dispatchEvent({ type: "change" });
    assert.equal(doc.getElementById("dept-head-code-input").value, "VD01111");
    assert.equal(doc.getElementById("dept-head-name-input").value, "Nguyễn Trưởng Khoa");

    const directorSelect = doc.getElementById("director-select");
    directorSelect.value = "VD02222";
    directorSelect.dispatchEvent({ type: "change" });
    assert.equal(doc.getElementById("director-code-input").value, "VD02222");
    assert.equal(doc.getElementById("director-name-input").value, "Trần Thủ Trưởng");

    // Set Chủ trì, PTV chính, and Thư ký via pickers
    const chairSelect = doc.getElementById("chair-select");
    chairSelect.value = "VD03333";
    chairSelect.dispatchEvent({ type: "change" });

    const surgeonSelect = doc.getElementById("surgeon-select");
    surgeonSelect.value = "VD04444";
    surgeonSelect.dispatchEvent({ type: "change" });

    const secretarySelect = doc.getElementById("secretary-select");
    secretarySelect.value = "VD05555";
    secretarySelect.dispatchEvent({ type: "change" });
    assert.equal(doc.getElementById("secretary-code-input").value, "VD05555");

    // Save and verify all 5 staff fields persisted independently
    doc.getElementById("settings-save-btn").click();
    await flushMicrotasks();

    let persisted = store.get(STORAGE_KEYS.DISCHARGE_SETTINGS);
    assert.equal(persisted.departmentHeadCode, "VD01111");
    assert.equal(persisted.departmentHeadName, "Nguyễn Trưởng Khoa");
    assert.equal(persisted.hospitalDirectorCode, "VD02222");
    assert.equal(persisted.hospitalDirectorName, "Trần Thủ Trưởng");
    assert.equal(persisted.consultationChairCode, "VD03333");
    assert.equal(persisted.consultationChairName, "Lê Chủ Trì");
    assert.equal(persisted.consultationSurgeonCode, "VD04444");
    assert.equal(persisted.consultationSurgeonName, "Phạm Phẫu Thuật");
    assert.equal(persisted.consultationSecretaryCode, "VD05555");
    assert.equal(persisted.consultationSecretaryName, "Hoàng Thư Ký");

    // Test "Theo tài khoản đăng nhập" clear button on Thư ký & "Dùng giống Trưởng khoa"
    doc.getElementById("clear-secretary-btn").click();
    assert.equal(doc.getElementById("secretary-code-input").value, "");
    assert.equal(doc.getElementById("secretary-name-input").value, "");
    doc.getElementById("copy-dept-head-btn").click();
    assert.equal(doc.getElementById("director-code-input").value, "VD01111");
    assert.equal(doc.getElementById("director-name-input").value, "Nguyễn Trưởng Khoa");

    doc.getElementById("settings-save-btn").click();
    await flushMicrotasks();

    persisted = store.get(STORAGE_KEYS.DISCHARGE_SETTINGS);
    assert.equal(persisted.hospitalDirectorCode, "VD01111");
    assert.equal(persisted.consultationSecretaryCode, "");
    assert.equal(persisted.consultationSecretaryName, "");

    // Reset to defaults restores DEFAULT_DISCHARGE_SETTINGS
    doc.getElementById("settings-reset-btn").click();
    await flushMicrotasks();
    assert.deepEqual(store.get(STORAGE_KEYS.DISCHARGE_SETTINGS), DEFAULT_DISCHARGE_SETTINGS);
  });
});
