import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { HIS_API_ORIGIN, HIS_VDUG_ORIGIN, HIS_WEB_ORIGIN } from "../src/shared/constants.js";
import { copyTextToClipboard } from "../src/content/clipboard.js";
import { observeSpaRouteChanges } from "../src/content/spa-router.js";
import {
  createFloatingWidget,
  formatCombinedSurgeryText,
} from "../src/content/floating-widget.js";
import { initContentApp } from "../src/content/content-main.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");

function createStubElement(tagName, ownerDocument) {
  const listeners = new Map();
  const attributes = new Map();
  const children = [];
  let text = "";
  let parentNode = null;
  let shadowRoot = null;
  let id = "";
  let className = "";

  const el = {
    tagName: tagName.toUpperCase(),
    ownerDocument,
    style: {},
    hidden: false,
    disabled: false,
    readOnly: false,
    type: "",
    title: "",
    value: "",
    get id() {
      return id;
    },
    set id(val) {
      id = String(val);
    },
    get className() {
      return className;
    },
    set className(val) {
      className = String(val);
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
    get shadowRoot() {
      return shadowRoot;
    },
    get textContent() {
      if (children.length === 0) {
        return text;
      }
      return text + children.map((child) => child.textContent).join("");
    },
    set textContent(val) {
      children.length = 0;
      text = String(val ?? "");
    },
    setAttribute(name, val) {
      attributes.set(name, String(val));
      if (name === "id") {
        id = String(val);
      }
    },
    getAttribute(name) {
      return attributes.get(name) ?? null;
    },
    appendChild(child) {
      if (child.parentNode && child.parentNode !== el) {
        child.parentNode.removeChild(child);
      }
      child._setParent(el);
      children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx !== -1) {
        children.splice(idx, 1);
        child._setParent(null);
      }
      return child;
    },
    remove() {
      if (parentNode) {
        parentNode.removeChild(el);
      }
    },
    _setParent(nextParent) {
      parentNode = nextParent;
    },
    attachShadow(options) {
      assert.equal(options?.mode, "open");
      shadowRoot = createStubElement("#shadow-root", ownerDocument);
      shadowRoot.mode = options.mode;
      return shadowRoot;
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
    click() {
      if (el.disabled) {
        return;
      }
      for (const fn of listeners.get("click") ?? []) {
        fn({ type: "click", target: el });
      }
    },
    focus() {
      ownerDocument.activeElement = el;
    },
    select() {
      el._selected = true;
    },
    setSelectionRange(start, end) {
      el._selectionRange = [start, end];
    },
    queryAll(predicate) {
      const matches = [];
      const walk = (node) => {
        if (predicate(node)) {
          matches.push(node);
        }
        for (const child of node.children ?? []) {
          walk(child);
        }
      };
      walk(el);
      return matches;
    },
  };

  return el;
}

function createStubDocument({ execCommandResult = true } = {}) {
  const execCalls = [];
  const doc = {
    activeElement: null,
    body: null,
    documentElement: null,
    createElement(tag) {
      return createStubElement(tag, doc);
    },
    getElementById(targetId) {
      const search = (node) => {
        if (!node) return null;
        if (node.id === targetId) return node;
        for (const child of node.children ?? []) {
          const found = search(child);
          if (found) return found;
        }
        return null;
      };
      return search(doc.body) ?? search(doc.documentElement);
    },
    execCommand(command) {
      execCalls.push({
        command,
        activeTag: doc.activeElement?.tagName,
        value: doc.activeElement?.value,
        selected: doc.activeElement?._selected,
      });
      return execCommandResult;
    },
    _execCalls: execCalls,
  };
  doc.documentElement = createStubElement("html", doc);
  doc.body = createStubElement("body", doc);
  doc.documentElement.appendChild(doc.body);
  return doc;
}

function createStubWindow(initialHref) {
  const winListeners = new Map();
  const navListeners = new Map();

  const win = {
    isSecureContext: false,
    location: { href: initialHref },
    navigation: {
      addEventListener(type, fn) {
        if (!navListeners.has(type)) navListeners.set(type, new Set());
        navListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        navListeners.get(type)?.delete(fn);
      },
      dispatch(type) {
        for (const fn of navListeners.get(type) ?? []) {
          fn({ type });
        }
      },
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatch(type) {
      for (const fn of winListeners.get(type) ?? []) {
        fn({ type });
      }
    },
  };

  return win;
}

test("manifest.json declares scoped web_accessible_resources and content.js entrypoint", () => {
  const raw = readFileSync(resolve(EXTENSION_ROOT, "manifest.json"), "utf8");
  const manifest = JSON.parse(raw);

  assert.deepEqual(manifest.content_scripts?.[0]?.js, ["src/content/content.js"]);
  assert.deepEqual(manifest.web_accessible_resources, [
    {
      resources: ["src/content/*.js", "src/shared/*.js"],
      matches: [`${HIS_WEB_ORIGIN}/*`, `${HIS_VDUG_ORIGIN}/*`],
    },
  ]);
});

test("observeSpaRouteChanges emits initial patientId, tracks SPA transitions, and stops after cleanup()", () => {
  const doc = createStubDocument();
  const win = createStubWindow(
    `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/571534`
  );

  let observerInstance = null;
  class StubMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.disconnected = false;
      observerInstance = this;
    }
    observe() {}
    trigger() {
      if (!this.disconnected) {
        this.cb([]);
      }
    }
    disconnect() {
      this.disconnected = true;
    }
  }

  const events = [];
  const cleanup = observeSpaRouteChanges(
    (route) => events.push(route),
    { win, doc, Observer: StubMutationObserver }
  );

  // Navigation API present -> 0 MutationObservers attached
  assert.equal(observerInstance, null);
  assert.deepEqual(events, [
    {
      url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/571534`,
      patientId: "571534",
      consultationId: null,
      routeType: "patient_detail",
      webOrigin: HIS_WEB_ORIGIN,
      apiOrigin: HIS_API_ORIGIN,
    },
  ]);

  // Duplicate firing with same URL must not emit duplicate events
  win.navigation.dispatch("navigatesuccess");
  assert.equal(events.length, 1);

  // Navigate to a second patient via Navigation API
  win.location.href = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/600001`;
  win.navigation.dispatch("currententrychange");
  assert.equal(events.length, 2);
  assert.equal(events[1].patientId, "600001");

  // Navigate back to inpatient list via popstate
  win.location.href = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh`;
  win.dispatch("popstate");
  assert.equal(events.length, 3);
  assert.equal(events[2].patientId, null);

  // Cleanup stops future callbacks
  cleanup();
  win.location.href = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/999999`;
  win.navigation.dispatch("navigatesuccess");
  win.dispatch("popstate");
  assert.equal(events.length, 3);

  // Absent Navigation API -> MutationObserver fallback activates & disconnects on cleanup()
  const winNoNav = createStubWindow(
    `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/571534`
  );
  delete winNoNav.navigation;
  const fallbackEvents = [];
  const cleanupFallback = observeSpaRouteChanges(
    (route) => fallbackEvents.push(route),
    { win: winNoNav, doc, Observer: StubMutationObserver }
  );
  assert.ok(observerInstance);
  winNoNav.location.href = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/600002`;
  observerInstance.trigger();
  assert.equal(fallbackEvents.length, 2);
  assert.equal(fallbackEvents[1].patientId, "600002");
  cleanupFallback();
  assert.equal(observerInstance.disconnected, true);
});

test("copyTextToClipboard uses navigator.clipboard in secure context and execCommand fallback on HTTP", async () => {
  // 1. Secure context (HTTPS)
  const secureDoc = createStubDocument();
  const copiedValues = [];
  const secureNav = {
    clipboard: {
      async writeText(value) {
        copiedValues.push(value);
      },
    },
  };
  const okSecure = await copyTextToClipboard("Trượt đốt sống L5S1", {
    doc: secureDoc,
    nav: secureNav,
    win: { isSecureContext: true },
  });
  assert.equal(okSecure, true);
  assert.deepEqual(copiedValues, ["Trượt đốt sống L5S1"]);
  assert.equal(secureDoc._execCalls.length, 0);

  // 2. Non-secure HTTP context (http://10.212.1.100:2320)
  const httpDoc = createStubDocument({ execCommandResult: true });
  const okHttp = await copyTextToClipboard(
    "Sau phẫu thuật: Trượt đốt sống L5S1\nTên phẫu thuật: TLIF",
    {
      doc: httpDoc,
      nav: {},
      win: { isSecureContext: false },
    }
  );
  assert.equal(okHttp, true);
  assert.equal(httpDoc._execCalls.length, 1);
  assert.equal(httpDoc._execCalls[0].command, "copy");
  assert.equal(httpDoc._execCalls[0].activeTag, "TEXTAREA");
  assert.equal(httpDoc._execCalls[0].selected, true);
  assert.equal(httpDoc.body.children.length, 0);

  // 3. Fallback returns false if execCommand fails
  const failDoc = createStubDocument({ execCommandResult: false });
  const okFail = await copyTextToClipboard("test", {
    doc: failDoc,
    nav: {},
    win: { isSecureContext: false },
  });
  assert.equal(okFail, false);
});

test("createFloatingWidget isolates Shadow DOM, guards single instance, transitions states, and copies safely", async () => {
  const doc = createStubDocument();
  const fetchCalls = [];
  const copyCalls = [];

  const widget1 = createFloatingWidget({ doc });
  assert.ok(doc.getElementById("his-surgery-helper-root"));

  // Re-creating widget replaces existing root (single-instance guard)
  const coverChecks = [];
  const referralChecks = [];
  const widget = createFloatingWidget({
    doc,
    onCheckCoverSheetStatus: (id) => coverChecks.push(id),
    onCheckReferralStatus: (id) => referralChecks.push(id),
    onCopy: (text) => {
      copyCalls.push(text);
      return true;
    },
  });

  const roots = doc.body.children.filter((el) => el.id === "his-surgery-helper-root");
  assert.equal(roots.length, 1);
  assert.equal(widget.host.shadowRoot.mode, "open");
  assert.equal(widget.host.hidden, true);

  const styleEl = widget.shadowRoot.children.find((el) => el.tagName === "STYLE");
  assert.ok(styleEl.textContent.includes("all: initial !important"));
  assert.ok(styleEl.textContent.includes("2147483000"));

  // Show on patient 571534
  widget.setPatientId("571534");
  assert.equal(widget.host.hidden, false);

  const fabBtn = widget.shadowRoot.queryAll((el) => el.className === "fab-btn")[0];
  const card = widget.shadowRoot.queryAll((el) => el.className === "card")[0];
  assert.equal(fabBtn.textContent, "Ra viện / Chuyển tuyến");
  assert.equal(card.hidden, true);

  // Click FAB -> opens Tab 1 card with zero RPCs and no surgery preview box
  fabBtn.click();
  assert.equal(card.hidden, false);
  assert.equal(widget.shadowRoot.queryAll((el) => el.className === "field-value").length, 0);
  assert.equal(widget.shadowRoot.queryAll((el) => el.className === "copy-all-btn").length, 0);
  assert.equal(widget.shadowRoot.queryAll((el) => el.className === "copy-btn").length, 0);
  assert.deepEqual(coverChecks, []);
  assert.deepEqual(referralChecks, []);

  // Render XSS-like angle brackets in address & error state to verify textContent safety
  widget.setPatientAddress("Xã A <script>alert(1)</script>");
  const addrValueEl = widget.shadowRoot.queryAll((el) => el.className === "patient-address-value")[0];
  assert.equal(addrValueEl.textContent, "Xã A <script>alert(1)</script>");
  assert.ok(!addrValueEl.children.some((c) => c.tagName === "SCRIPT"));

  // Address copy button updates feedback to "Đã copy!" without closing card
  const addrCopyBtn = widget.shadowRoot.queryAll((el) => el.className === "address-copy-btn")[0];
  addrCopyBtn.click();
  await Promise.resolve();
  assert.equal(copyCalls[0], "Xã A <script>alert(1)</script>");
  assert.equal(addrCopyBtn.textContent, "Đã copy!");
  assert.equal(card.hidden, false);

  // Close & Refresh buttons (Tab 1 refresh checks Cover Sheet + Referral status)
  const closeBtn = widget.shadowRoot.queryAll((el) => el.title === "Đóng")[0];
  closeBtn.click();
  assert.equal(card.hidden, true);

  const refreshBtn = widget.shadowRoot.queryAll((el) => el.title === "Tải lại")[0];
  refreshBtn.click();
  assert.deepEqual(coverChecks, ["571534"]);
  assert.deepEqual(referralChecks, ["571534"]);

  // Error state renders safely via textContent
  widget.setError("Chưa lấy được phiên đăng nhập. <script>alert(1)</script>");
  assert.ok(card.textContent.includes("Chưa lấy được phiên đăng nhập."));
  assert.equal(widget.shadowRoot.queryAll((el) => el.tagName === "SCRIPT").length, 0);

  // Switching patient resets stale data and closes card
  widget.setPatientId("600002");
  assert.equal(card.hidden, true);
  assert.equal(addrValueEl.textContent, "Chưa tải địa chỉ");

  // Navigating away hides widget
  widget.setPatientId(null);
  assert.equal(widget.host.hidden, true);

  widget.destroy();
  assert.equal(doc.getElementById("his-surgery-helper-root"), null);
});

test("initContentApp discards stale in-flight responses after SPA patient switch", async () => {
  const doc = createStubDocument();
  const win = createStubWindow(
    `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/1001`
  );

  let resolveFirstFetch;
  const runtime = {
    sendMessage(msg) {
      if (msg.nbDotDieuTriId === "1001") {
        return new Promise((resolve) => {
          resolveFirstFetch = resolve;
        });
      }
      return Promise.resolve({
        ok: true,
        data: { chanDoan: "Chẩn đoán B", tenDichVu: "Phẫu thuật B" },
      });
    },
  };

  const destroyApp = initContentApp({ doc, win, nav: {}, runtime });
  const root = doc.getElementById("his-surgery-helper-root");
  const fabBtn = root.shadowRoot.queryAll((el) => el.className === "fab-btn")[0];
  const autofillBtn = root.shadowRoot.queryAll((el) => el.className === "autofill-btn")[0];
  const card = root.shadowRoot.queryAll((el) => el.className === "card")[0];

  // Open Tab 1 with 0 RPCs, then trigger silent P114 fetch for patient 1001 via autofillBtn
  fabBtn.click();
  assert.equal(card.hidden, false);
  autofillBtn.click();

  // Switch to patient 1002 before 1001's response arrives
  win.location.href = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/1002`;
  win.navigation.dispatch("navigatesuccess");
  assert.equal(card.hidden, true);

  // Resolve stale 1001 response -> must NOT appear on patient 1002
  resolveFirstFetch({
    ok: true,
    data: { chanDoan: "Chẩn đoán A (cũ)", tenDichVu: "Phẫu thuật A" },
  });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(card.hidden, true);
  assert.ok(!card.textContent.includes("Chẩn đoán A"));

  destroyApp();
});
