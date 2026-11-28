import assert from "node:assert/strict";
import test from "node:test";

import { createFloatingWidget } from "../src/content/floating-widget.js";

function createFakeElement(tagName, doc) {
  const listeners = new Map();
  const attributes = new Map();
  const children = [];
  let text = "";
  let className = "";

  const el = {
    tagName: String(tagName).toUpperCase(),
    id: "",
    type: "",
    title: "",
    hidden: false,
    disabled: false,
    parentNode: null,
    shadowRoot: null,
    children,
    get className() {
      return className;
    },
    set className(val) {
      className = String(val ?? "");
    },
    get textContent() {
      if (children.length === 0) return text;
      return text + children.map((c) => c.textContent).join("");
    },
    set textContent(val) {
      text = String(val ?? "");
      children.length = 0;
    },
    get firstChild() {
      return children[0] || null;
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
      el.parentNode?.removeChild(el);
    },
    setAttribute(name, val) {
      attributes.set(String(name), String(val));
      if (name === "id") el.id = String(val);
      if (name === "class") className = String(val);
    },
    getAttribute(name) {
      return attributes.has(String(name)) ? attributes.get(String(name)) : null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      for (const fn of listeners.get(event.type) || []) {
        fn(event);
      }
      return true;
    },
    click() {
      if (el.disabled) return;
      el.dispatchEvent({ type: "click", target: el, preventDefault() {}, stopPropagation() {} });
    },
    focus() {
      doc.activeElement = el;
    },
    attachShadow() {
      const root = createFakeElement("#shadow-root", doc);
      el.shadowRoot = root;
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
  };

  return el;
}

function createFakeDocument() {
  const doc = {
    activeElement: null,
    body: null,
    documentElement: null,
    createElement(tag) {
      return createFakeElement(tag, doc);
    },
    getElementById(id) {
      return doc.body?.queryAll((node) => node.id === id)[0] || null;
    },
  };
  doc.body = createFakeElement("body", doc);
  doc.documentElement = createFakeElement("html", doc);
  return doc;
}

// The fake DOM has no bubbling: dispatch on the listening element with an explicit target.
function keydown(listener, key, target = listener) {
  const evt = {
    type: "keydown",
    key,
    target,
    defaultPrevented: false,
    preventDefault() {
      evt.defaultPrevented = true;
    },
    stopPropagation() {},
  };
  listener.dispatchEvent(evt);
  return evt;
}

function setup() {
  const doc = createFakeDocument();
  const calls = { cover: [], referral: [] };
  const widget = createFloatingWidget({
    doc,
    onSignCoverSheet: (id) => calls.cover.push(id),
    onCreateAndSignReferral: (id) => calls.referral.push(id),
  });
  widget.setPatientId("582732");
  const q = (cls) => widget.shadowRoot.querySelectorByClass(cls);
  return { doc, widget, calls, q };
}

test("UX 01: Sign buttons require explicit confirmation showing patient, episode, form and signer", () => {
  const { widget, calls, q } = setup();
  widget.setPatientName("  LƯU   THỊ HẬU ");

  q("fab-cover-btn").click();
  assert.deepEqual(calls.cover, [], "must not sign before confirmation");
  assert.equal(widget.getPendingSign(), "cover");
  const panel = q("sign-confirm");
  assert.equal(panel.hidden, false);
  assert.equal(panel.getAttribute("role"), "alertdialog");
  assert.match(panel.textContent, /LƯU THỊ HẬU/);
  assert.match(panel.textContent, /582732/);
  assert.match(panel.textContent, /Tờ bìa bệnh án \(P478\)/);
  assert.match(panel.textContent, /Tài khoản HIS đang đăng nhập/);

  q("sign-confirm-yes").click();
  assert.deepEqual(calls.cover, ["582732"]);
  assert.equal(widget.getPendingSign(), null);
  assert.equal(panel.hidden, true);

  q("referral-action-btn").click();
  assert.match(panel.textContent, /Giấy chuyển tuyến \(P054\)/);
  assert.match(panel.textContent, /KCV 2202/);
  q("sign-confirm-yes").click();
  assert.deepEqual(calls.referral, ["582732"]);

  widget.destroy();
});

test("UX 01: Cancel and Escape dismiss confirmation without signing, focus defaults to Hủy", () => {
  const { doc, widget, calls, q } = setup();
  const fabReferralBtn = q("fab-referral-btn");

  fabReferralBtn.click();
  assert.equal(doc.activeElement, q("sign-confirm-no"), "Hủy gets focus so a stray Enter is safe");
  q("sign-confirm-no").click();
  assert.equal(widget.getPendingSign(), null);
  assert.equal(doc.activeElement, fabReferralBtn, "focus returns to the triggering button");

  fabReferralBtn.click();
  const esc = keydown(q("widget-shell"), "Escape");
  assert.equal(esc.defaultPrevented, true);
  assert.equal(widget.getPendingSign(), null);
  assert.equal(q("card").hidden, false, "first Escape only closes the confirmation");
  assert.deepEqual(calls.referral, []);

  fabReferralBtn.click();
  widget.setPatientId("999999");
  assert.equal(widget.getPendingSign(), null, "patient switch drops pending confirmation");
  assert.equal(q("sign-confirm").hidden, true);
  assert.deepEqual(calls.referral, []);

  widget.destroy();
});

test("UX 01: Confirmation is not offered for signed or busy forms", () => {
  const { widget, calls, q } = setup();
  widget.setCoverSheetState({ signed: true });
  q("cover-sheet-sign-btn").dispatchEvent({ type: "click" });
  assert.equal(widget.getPendingSign(), null);

  widget.setReferralBusy(true);
  q("referral-action-btn").dispatchEvent({ type: "click" });
  assert.equal(widget.getPendingSign(), null);
  assert.deepEqual(calls, { cover: [], referral: [] });

  widget.destroy();
});

test("UX 01: Patient identity row shows name when known and always shows episode ID", () => {
  const { widget, q } = setup();
  const nameEl = q("patient-identity-name");
  const idEl = q("patient-identity-id");
  assert.match(nameEl.textContent, /chưa tải tên/);
  assert.match(nameEl.className, /field-muted/);
  assert.equal(idEl.textContent, "Mã đợt ĐT: 582732");

  widget.setPatientName("Nguyễn Văn A");
  assert.equal(nameEl.textContent, "BN: Nguyễn Văn A");
  assert.doesNotMatch(nameEl.className, /field-muted/);

  widget.setPatientId("123");
  assert.match(nameEl.textContent, /chưa tải tên/, "name is cleared on patient switch");
  assert.equal(idEl.textContent, "Mã đợt ĐT: 123");

  widget.destroy();
});

test("UX 01: Speed Dial menu supports Arrow/Home/End roving focus and skips disabled items", () => {
  const { doc, widget, q } = setup();
  const launcher = q("fab-launcher-btn");
  const fabBar = q("fab-bar");
  const referral = q("fab-referral-btn");
  const cover = q("fab-cover-btn");
  const pt = q("fab-btn");

  const openEvt = keydown(launcher, "ArrowDown");
  assert.equal(openEvt.defaultPrevented, true);
  assert.equal(widget.isSpeedDialOpen(), true);
  assert.equal(doc.activeElement, referral);

  keydown(fabBar, "ArrowDown", referral);
  assert.equal(doc.activeElement, cover);
  keydown(fabBar, "ArrowDown", cover);
  assert.equal(doc.activeElement, pt);
  keydown(fabBar, "ArrowDown", pt);
  assert.equal(doc.activeElement, referral, "wraps to first");
  keydown(fabBar, "ArrowUp", referral);
  assert.equal(doc.activeElement, pt, "wraps to last");
  keydown(fabBar, "Home", pt);
  assert.equal(doc.activeElement, referral);
  keydown(fabBar, "End", referral);
  assert.equal(doc.activeElement, pt);

  // Disabled (already signed) items are skipped
  widget.setCoverSheetState({ signed: true });
  keydown(fabBar, "ArrowDown", referral);
  assert.equal(doc.activeElement, pt);

  // ArrowUp on the launcher opens and focuses the last item
  launcher.click();
  assert.equal(widget.isSpeedDialOpen(), false);
  keydown(launcher, "ArrowUp");
  assert.equal(widget.isSpeedDialOpen(), true);
  assert.equal(doc.activeElement, pt);

  // Unrelated keys are left alone
  assert.equal(keydown(fabBar, "a").defaultPrevented, false);

  widget.destroy();
});

test("UX 01: Card buttons get a visible :focus-visible outline", () => {
  const { widget } = setup();
  const css = widget.shadowRoot.children.find((el) => el.tagName === "STYLE").textContent;
  assert.match(css, /\.card button:focus-visible\s*\{[^}]*outline:\s*3px solid/);
  widget.destroy();
});

test("UX 01: extractPatientName / attachPatientName read HIS tenNb safely", async () => {
  const { extractPatientName, attachPatientName } = await import(
    "../src/shared/cover-sheet-domain.js"
  );
  assert.equal(extractPatientName({ tenNb: "  LƯU\u00a0 THỊ HẬU " }), "LƯU THỊ HẬU");
  assert.equal(extractPatientName({ tenNb: "   " }), null);
  assert.equal(extractPatientName({}), null);
  assert.equal(extractPatientName(null), null);

  const ok = { ok: true, data: { patientId: "1" } };
  assert.deepEqual(attachPatientName(ok, "A"), { ok: true, data: { patientId: "1", patientName: "A" } });
  assert.equal(attachPatientName(ok, null), ok, "no name -> untouched");
  const err = { ok: false, code: "X" };
  assert.equal(attachPatientName(err, "A"), err, "errors are untouched");
});
