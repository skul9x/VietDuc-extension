import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { HIS_VDUG_ORIGIN, HIS_WEB_ORIGIN, MESSAGE_TYPES } from "../src/shared/constants.js";
import { initContentApp } from "../src/content/content-main.js";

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
      const list = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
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
  return { storage, storageOnChanged };
}

function createStubDom(initialHref = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`) {
  const navListeners = new Map();
  const winListeners = new Map();
  const docListeners = new Map();

  function dispatchWithBubbling(startNode, rawEvent) {
    let stopped = false;
    let defaultPrevented = false;
    const event = {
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
    };

    let cursor = startNode;
    while (cursor && !stopped) {
      const handlers = cursor._listeners?.get(event.type) ?? [];
      for (const fn of handlers) {
        fn(event);
        if (stopped) break;
      }
      if (stopped) break;
      if (cursor.host) {
        // Cross Shadow DOM boundary (composed: true events bubble to host)
        cursor = cursor.host;
      } else {
        cursor = cursor.parentNode ?? null;
      }
    }

    if (!stopped && startNode !== doc) {
      const docHandlers = docListeners.get(event.type) ?? [];
      for (const fn of docHandlers) {
        fn(event);
        if (stopped) break;
      }
    }

    return event;
  }

  function createEl(tagName, ownerDocument) {
    const listeners = new Map();
    const attributes = new Map();
    const children = [];
    let text = "";
    let parentNode = null;
    let shadowRoot = null;
    let id = "";
    let className = "";
    let value = "";

    const el = {
      tagName: String(tagName).toUpperCase(),
      ownerDocument,
      style: {},
      hidden: false,
      disabled: false,
      type: "",
      title: "",
      _listeners: listeners,
      get id() {
        return id;
      },
      set id(v) {
        id = String(v);
        attributes.set("id", id);
      },
      get className() {
        return className;
      },
      set className(v) {
        className = String(v ?? "");
      },
      get value() {
        return value;
      },
      set value(v) {
        value = String(v ?? "");
      },
      get children() {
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
      setAttribute(name, v) {
        attributes.set(String(name), String(v));
        if (name === "id") id = String(v);
        if (name === "class") className = String(v);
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
        if (el.disabled) return;
        dispatchWithBubbling(el, { type: "click", target: el });
      },
      focus() {
        doc.activeElement = el;
      },
      attachShadow() {
        const root = createEl("#shadow-root", ownerDocument);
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
      querySelectorByClass(cls) {
        return el.queryAll((node) => node.className.split(/\s+/).filter(Boolean).includes(cls))[0] || null;
      },
      querySelectorAllByClass(cls) {
        return el.queryAll((node) => node.className.split(/\s+/).filter(Boolean).includes(cls));
      },
    };

    return el;
  }

  const doc = {
    activeElement: null,
    body: null,
    documentElement: null,
    createElement(tag) {
      return createEl(tag, doc);
    },
    getElementById(id) {
      return doc.body?.queryAll((node) => node.id === id)[0] ?? null;
    },
    querySelectorAll() {
      return [];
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
  doc.body = createEl("body", doc);
  doc.documentElement = createEl("html", doc);

  const win = {
    location: { href: initialHref },
    navigation: {
      addEventListener(type, fn) {
        if (!navListeners.has(type)) navListeners.set(type, []);
        navListeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = navListeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
    },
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
    navigateSpa(nextHref) {
      win.location.href = nextHref;
      for (const fn of navListeners.get("navigatesuccess") ?? []) fn({});
      for (const fn of winListeners.get("popstate") ?? []) fn({});
    },
  };

  return { doc, win };
}

describe("Speed Dial Phase 02: Viewport Hardening, Content-App Integration & E2E Verification", () => {
  it("1. Full initContentApp() lifecycle mounts collapsed at bottom-left with zero eager runtime messages", async () => {
    const { doc, win } = createStubDom();
    const { storage, storageOnChanged } = createTrackedLocalStorage();
    const sentMessages = [];

    const runtime = {
      id: "test-ext-id",
      onMessage: { addListener() {}, removeListener() {} },
      async sendMessage(msg) {
        sentMessages.push(msg);
        return { ok: true, data: {} };
      },
    };

    const cleanup = initContentApp({
      doc,
      win,
      nav: { clipboard: { async writeText() {} } },
      runtime,
      storage,
      storageOnChanged,
    });

    await flushMicrotasks();

    const host = doc.getElementById("his-surgery-helper-root");
    assert.ok(host, "#his-surgery-helper-root must be mounted on patient page");
    assert.equal(host.hidden, false);

    const card = host.shadowRoot.querySelectorByClass("card");
    const fabBar = host.shadowRoot.querySelectorByClass("fab-bar");
    const launcherBtn = host.shadowRoot.querySelectorByClass("fab-launcher-btn");

    assert.equal(fabBar.hidden, true);
    assert.equal(card.hidden, true);
    assert.equal(launcherBtn.getAttribute("aria-expanded"), "false");
    assert.equal(sentMessages.length, 0, "Mount must fire 0 runtime.sendMessage calls");

    // Expanding launcher must also fire 0 runtime.sendMessage calls
    launcherBtn.click();
    await flushMicrotasks();

    assert.equal(fabBar.hidden, false);
    assert.equal(launcherBtn.getAttribute("aria-expanded"), "true");
    assert.equal(sentMessages.length, 0, "Opening Speed Dial must fire 0 runtime.sendMessage calls");

    cleanup();
  });

  it("2. Multi-action sticky-open flow runs P114, Cover Sheet, and Referral sequentially while keeping Speed Dial open", async () => {
    const { doc, win } = createStubDom();
    const { storage, storageOnChanged } = createTrackedLocalStorage();
    const sentMessages = [];

    const runtime = {
      id: "test-ext-id",
      onMessage: { addListener() {}, removeListener() {} },
      async sendMessage(msg) {
        sentMessages.push(msg);
        if (msg.type === MESSAGE_TYPES.GET_LATEST_SURGERY) {
          return {
            ok: true,
            data: {
              chanDoan: "Thoát vị đĩa đệm L4-L5",
              tenDichVu: "Phẫu thuật lấy nhân đệm (TLIF)",
            },
          };
        }
        if (msg.type === MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER) {
          return {
            ok: true,
            status: "assigned",
            data: {
              signed: true,
              signerName: "Vũ Văn Cường",
              editorUrl: `${HIS_WEB_ORIGIN}/emr/editor/582732`,
            },
          };
        }
        if (msg.type === MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS) {
          return {
            ok: true,
            status: "signed_all",
            data: {
              hasExistingReferral: true,
              signed: true,
              allFourSigned: true,
              signedFormsCount: 4,
              existingFormsCount: 4,
              soPhieu: "25001/2026/GCT",
              hospitalName: "Bệnh viện Hữu nghị Việt Đức",
              signerName: "Vũ Văn Cường",
              patientAddress: "Xã Tân Dân, Huyện Sóc Sơn, Hà Nội",
              forms: {
                P036: { exists: true, signed: true },
                P060: { exists: true, signed: true },
                P1324: { exists: true, signed: true },
                P054: { exists: true, signed: true },
              },
            },
          };
        }
        return { ok: false, message: "Unexpected message" };
      },
    };

    const cleanup = initContentApp({
      doc,
      win,
      nav: { clipboard: { async writeText() {} } },
      runtime,
      storage,
      storageOnChanged,
    });

    const host = doc.getElementById("his-surgery-helper-root");
    const card = host.shadowRoot.querySelectorByClass("card");
    const fabBar = host.shadowRoot.querySelectorByClass("fab-bar");
    const launcherBtn = host.shadowRoot.querySelectorByClass("fab-launcher-btn");
    const fabBtn = host.shadowRoot.querySelectorByClass("fab-btn");
    const fabCoverBtn = host.shadowRoot.querySelectorByClass("fab-cover-btn");
    const fabReferralBtn = host.shadowRoot.querySelectorByClass("fab-referral-btn");

    // Open Speed Dial
    launcherBtn.click();
    assert.equal(fabBar.hidden, false);

    // 1) Open Tab 1 via "Ra viện / Chuyển tuyến" (0 RPCs, Speed Dial stays open)
    fabBtn.click();
    await flushMicrotasks();
    assert.equal(card.hidden, false);
    assert.equal(fabBar.hidden, false, "Speed Dial stays open after Tab 1 click");
    assert.equal(sentMessages.length, 0);

    // 2) Cover Sheet sign
    fabCoverBtn.click();
    await flushMicrotasks();
    assert.equal(card.hidden, false);
    assert.equal(fabBar.hidden, false, "Speed Dial stays open after Cover Sheet click");
    const coverSection = host.shadowRoot.querySelectorByClass("cover-sheet-section");
    assert.ok(coverSection.textContent.includes("Vũ Văn Cường"));

    // 3) Toggle to Chuyển tuyến mode (0 RPCs) -> 4-Form Referral sign
    const chuyenTuyenToggle = host.shadowRoot
      .queryAll((el) => el.getAttribute?.("data-mode") === "chuyen_tuyen")[0];
    assert.ok(chuyenTuyenToggle);
    assert.equal(fabReferralBtn.hidden, true);
    chuyenTuyenToggle.click();
    assert.equal(fabReferralBtn.hidden, false);
    assert.equal(sentMessages.length, 1);

    fabReferralBtn.click();
    await flushMicrotasks();
    assert.equal(card.hidden, false);
    assert.equal(fabBar.hidden, false, "Speed Dial stays open after Referral click");
    const referralSection = host.shadowRoot.querySelectorByClass("referral-section");
    assert.ok(referralSection.textContent.includes("25001/2026/GCT"));
    const addressValue = host.shadowRoot.querySelectorByClass("patient-address-value");
    assert.ok(addressValue.textContent.includes("Sóc Sơn"));

    assert.deepEqual(
      sentMessages.map((m) => m.type),
      [
        MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER,
        MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS,
      ]
    );

    cleanup();
  });

  it("3. Isolates 2-step Escape from document-level HIS modal listeners and resets Speed Dial on SPA navigation", async () => {
    const { doc, win } = createStubDom();
    const { storage, storageOnChanged } = createTrackedLocalStorage();
    const docEscapeEvents = [];

    const onDocKeydown = (event) => {
      if (event.key === "Escape") {
        docEscapeEvents.push(event);
      }
    };
    doc.addEventListener("keydown", onDocKeydown);

    const runtime = {
      id: "test-ext-id",
      onMessage: { addListener() {}, removeListener() {} },
      async sendMessage() {
        return {
          ok: true,
          data: {
            chanDoan: "Chấn thương cột sống",
            tenDichVu: "Cố định cột sống",
          },
        };
      },
    };

    const cleanup = initContentApp({
      doc,
      win,
      nav: { clipboard: { async writeText() {} } },
      runtime,
      storage,
      storageOnChanged,
    });

    const host = doc.getElementById("his-surgery-helper-root");
    const shell = host.shadowRoot.querySelectorByClass("widget-shell");
    const card = host.shadowRoot.querySelectorByClass("card");
    const fabBar = host.shadowRoot.querySelectorByClass("fab-bar");
    const launcherBtn = host.shadowRoot.querySelectorByClass("fab-launcher-btn");
    const fabBtn = host.shadowRoot.querySelectorByClass("fab-btn");

    // Open Speed Dial + .card
    launcherBtn.click();
    fabBtn.click();
    await flushMicrotasks();
    assert.equal(fabBar.hidden, false);
    assert.equal(card.hidden, false);

    // 1st Escape inside Shadow DOM collapses Speed Dial only, with 0 document leaks
    const esc1 = shell.dispatchEvent({ type: "keydown", key: "Escape", target: fabBtn });
    assert.equal(esc1.defaultPrevented, true);
    assert.equal(fabBar.hidden, true);
    assert.equal(card.hidden, false);
    assert.equal(doc.activeElement, launcherBtn);
    assert.equal(docEscapeEvents.length, 0, "1st Escape must not bubble to document HIS modal");

    // 2nd Escape inside Shadow DOM closes .card, still 0 document leaks
    const esc2 = shell.dispatchEvent({ type: "keydown", key: "Escape", target: card });
    assert.equal(esc2.defaultPrevented, true);
    assert.equal(fabBar.hidden, true);
    assert.equal(card.hidden, true);
    assert.equal(docEscapeEvents.length, 0, "2nd Escape must not bubble to document HIS modal");

    // Re-open Speed Dial & .card, then SPA-navigate to another patient
    launcherBtn.click();
    fabBtn.click();
    await flushMicrotasks();
    assert.equal(fabBar.hidden, false);
    assert.equal(card.hidden, false);

    win.navigateSpa(`${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582733`);
    assert.equal(host.hidden, false);
    assert.equal(fabBar.hidden, true, "SPA patient switch must reset Speed Dial to collapsed");
    assert.equal(card.hidden, true, "SPA patient switch must close .card");

    // Navigate away from patient detail URL
    win.navigateSpa(`${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh`);
    assert.equal(host.hidden, true, "Non-patient route must hide widget host");
    assert.equal(fabBar.hidden, true);
    assert.equal(card.hidden, true);

    doc.removeEventListener("keydown", onDocKeydown);
    cleanup();
  });

  it("4. Viewport CSS hardening and MV3 manifest / web_accessible_resources audit pass", async () => {
    const { doc, win } = createStubDom();
    const { storage, storageOnChanged } = createTrackedLocalStorage();

    const cleanup = initContentApp({
      doc,
      win,
      nav: { clipboard: { async writeText() {} } },
      runtime: { id: "test-ext-id", onMessage: { addListener() {}, removeListener() {} } },
      storage,
      storageOnChanged,
    });

    const host = doc.getElementById("his-surgery-helper-root");
    const styleEl = host.shadowRoot.children.find((el) => el.tagName === "STYLE");
    assert.ok(styleEl, "Shadow DOM must include <style>");
    const css = styleEl.textContent;

    const cardBlock = css.match(/\.card\s*\{[^}]*\}/);
    assert.ok(cardBlock, ".card CSS block must exist");
    assert.match(cardBlock[0], /max-height:\s*calc\(100vh\s*-\s*220px\)/);
    assert.match(cardBlock[0], /overflow-y:\s*auto/);
    assert.match(cardBlock[0], /overscroll-behavior:\s*contain/);

    const headerBlock = css.match(/\.card-header\s*\{[^}]*\}/);
    assert.ok(headerBlock, ".card-header CSS block must exist");
    assert.match(headerBlock[0], /position:\s*sticky/);
    assert.match(headerBlock[0], /top:\s*0/);

    cleanup();

    // Audit manifest.json least-privilege permissions & web_accessible_resources
    const manifestPath = resolve(EXTENSION_ROOT, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, ["activeTab", "storage", "webRequest", "clipboardWrite"]);
    assert.ok(Array.isArray(manifest.web_accessible_resources) && manifest.web_accessible_resources.length === 1);

    const war = manifest.web_accessible_resources[0];
    assert.deepEqual(war.matches, [`${HIS_WEB_ORIGIN}/*`, `${HIS_VDUG_ORIGIN}/*`]);
    assert.ok(war.resources.includes("src/content/*.js"));
    assert.ok(war.resources.includes("src/shared/*.js"));

    assert.equal(existsSync(resolve(EXTENSION_ROOT, "src/content/floating-widget.js")), true);
    assert.equal(existsSync(resolve(EXTENSION_ROOT, "src/content/content-main.js")), true);
  });
});
