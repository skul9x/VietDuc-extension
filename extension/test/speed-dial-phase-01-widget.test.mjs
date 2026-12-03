import assert from "node:assert/strict";
import test from "node:test";

import { DISCHARGE_MODES } from "../src/shared/constants.js";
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

test("Phase 01: Styles & positioning contract anchors widget bottom-left with vertical Speed Dial and reduced motion", () => {
  const doc = createFakeDocument();
  const widget = createFloatingWidget({ doc });

  const styleEl = widget.shadowRoot.children.find((el) => el.tagName === "STYLE");
  assert.ok(styleEl, "Shadow DOM must render a <style> element");
  const css = styleEl.textContent;

  const hostBlockMatch = css.match(/:host\s*\{[^}]*\}/);
  assert.ok(hostBlockMatch, ":host rule should be present");
  assert.match(hostBlockMatch[0], /left:\s*24px\s*!important/);
  assert.doesNotMatch(hostBlockMatch[0], /right:\s*24px/);
  assert.match(hostBlockMatch[0], /bottom:\s*24px\s*!important/);

  const shellBlockMatch = css.match(/\.widget-shell\s*\{[^}]*\}/);
  assert.ok(shellBlockMatch, ".widget-shell rule should be present");
  assert.match(shellBlockMatch[0], /align-items:\s*flex-start/);

  const fabBarMatch = css.match(/\.fab-bar\s*\{[^}]*\}/);
  assert.ok(fabBarMatch, ".fab-bar rule should be present");
  assert.match(fabBarMatch[0], /flex-direction:\s*column/);
  assert.match(fabBarMatch[0], /align-items:\s*flex-start/);

  const launcherMatch = css.match(/\.fab-launcher-btn\s*\{[^}]*\}/);
  assert.ok(launcherMatch, ".fab-launcher-btn rule should be present");
  assert.match(launcherMatch[0], /width:\s*48px/);
  assert.match(launcherMatch[0], /height:\s*48px/);
  assert.match(launcherMatch[0], /border-radius:\s*(?:9999px|var\(--his-radius-pill\))/);

  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  widget.destroy();
});

test("Phase 01: Speed Dial starts collapsed by default, ignores hover, and toggles on launcher click with WAI-ARIA", () => {
  const doc = createFakeDocument();
  const widget = createFloatingWidget({ doc });

  widget.setPatientId("582732");

  const shell = widget.shadowRoot.querySelectorByClass("widget-shell");
  const fabBar = widget.shadowRoot.querySelectorByClass("fab-bar");
  const launcherBtn = widget.shadowRoot.querySelectorByClass("fab-launcher-btn");
  const fabDischargeBtn = widget.shadowRoot.querySelectorByClass("fab-discharge-btn");
  const fabReferralBtn = widget.shadowRoot.querySelectorByClass("fab-referral-btn");
  const fabCoverBtn = widget.shadowRoot.querySelectorByClass("fab-cover-btn");
  const fabBtn = widget.shadowRoot.querySelectorByClass("fab-btn");

  assert.ok(shell && fabBar && launcherBtn && fabDischargeBtn && fabReferralBtn && fabCoverBtn && fabBtn);

  // Order inside .widget-shell: card -> fabBar -> fabLauncherBtn
  assert.equal(shell.children[1], fabBar);
  assert.equal(shell.children[2], launcherBtn);

  // Collapsed by default (RA_VIEN default hides fabReferralBtn and keeps fabDischargeBtn visible when open)
  assert.equal(widget.isSpeedDialOpen(), false);
  assert.equal(fabBar.hidden, true);
  assert.equal(fabBar.getAttribute("data-open"), "false");
  assert.equal(fabBar.id, "his-fab-speed-dial-menu");
  assert.equal(fabBar.getAttribute("role"), "menu");
  assert.equal(launcherBtn.getAttribute("aria-haspopup"), "menu");
  assert.equal(launcherBtn.getAttribute("aria-controls"), "his-fab-speed-dial-menu");
  assert.equal(launcherBtn.getAttribute("aria-expanded"), "false");
  assert.equal(launcherBtn.title, "Mở công cụ HIS");
  assert.equal(fabDischargeBtn.getAttribute("role"), "menuitem");
  assert.equal(fabReferralBtn.getAttribute("role"), "menuitem");
  assert.equal(fabDischargeBtn.getAttribute("tabindex"), "-1");
  assert.equal(fabReferralBtn.getAttribute("tabindex"), "-1");
  assert.equal(fabCoverBtn.getAttribute("tabindex"), "-1");
  assert.equal(fabBtn.getAttribute("tabindex"), "-1");

  // Hover does NOT open Speed Dial
  launcherBtn.dispatchEvent({ type: "mouseenter", target: launcherBtn });
  launcherBtn.dispatchEvent({ type: "mouseover", target: launcherBtn });
  assert.equal(widget.isSpeedDialOpen(), false);
  assert.equal(fabBar.hidden, true);

  // First click expands: RA_VIEN shows fabDischargeBtn (tabindex 0) and hides fabReferralBtn (tabindex -1)
  launcherBtn.click();
  assert.equal(widget.isSpeedDialOpen(), true);
  assert.equal(fabBar.hidden, false);
  assert.equal(fabBar.getAttribute("data-open"), "true");
  assert.equal(launcherBtn.getAttribute("aria-expanded"), "true");
  assert.equal(launcherBtn.title, "Thu gọn công cụ HIS");
  assert.equal(launcherBtn.textContent, "✕");
  assert.equal(fabDischargeBtn.hidden, false);
  assert.equal(fabDischargeBtn.getAttribute("tabindex"), "0");
  assert.equal(fabReferralBtn.hidden, true);
  assert.equal(fabReferralBtn.getAttribute("tabindex"), "-1");
  assert.equal(fabCoverBtn.getAttribute("tabindex"), "0");
  assert.equal(fabBtn.getAttribute("tabindex"), "0");

  // Switching to CHUYEN_TUYEN swaps visibility and roving tabindex to fabReferralBtn
  widget.setDischargeMode(DISCHARGE_MODES.CHUYEN_TUYEN);
  assert.equal(fabDischargeBtn.hidden, true);
  assert.equal(fabDischargeBtn.getAttribute("tabindex"), "-1");
  assert.equal(fabReferralBtn.hidden, false);
  assert.equal(fabReferralBtn.getAttribute("tabindex"), "0");

  // Second click collapses
  launcherBtn.click();
  assert.equal(widget.isSpeedDialOpen(), false);
  assert.equal(fabBar.hidden, true);
  assert.equal(launcherBtn.getAttribute("aria-expanded"), "false");
  assert.equal(launcherBtn.title, "Mở công cụ HIS");
  assert.notEqual(launcherBtn.textContent, "✕");

  widget.destroy();
});

test("Phase 01: Multi-action clicks keep Speed Dial open and preserve exact action button classNames", () => {
  const doc = createFakeDocument();
  const calls = [];

  const widget = createFloatingWidget({
    doc,
    onFetch: (pid) => calls.push(["fetch", pid]),
    onSignCoverSheet: (pid) => calls.push(["cover", pid]),
    onSignDischargeFourForms: (pid) => calls.push(["discharge", pid]),
    onCreateAndSignReferral: (pid) => calls.push(["referral", pid]),
  });

  widget.setPatientId("582732");

  const card = widget.shadowRoot.querySelectorByClass("card");
  const fabBar = widget.shadowRoot.querySelectorByClass("fab-bar");
  const launcherBtn = widget.shadowRoot.querySelectorByClass("fab-launcher-btn");
  const fabBtn = widget.shadowRoot.querySelectorByClass("fab-btn");
  const fabCoverBtn = widget.shadowRoot.querySelectorByClass("fab-cover-btn");
  const fabDischargeBtn = widget.shadowRoot.querySelectorByClass("fab-discharge-btn");
  const fabReferralBtn = widget.shadowRoot.querySelectorByClass("fab-referral-btn");

    assert.equal(fabBtn.className, "fab-btn");
    assert.equal(fabCoverBtn.className, "fab-cover-btn");
    assert.equal(fabDischargeBtn.className, "fab-discharge-btn");
    assert.equal(fabReferralBtn.className, "fab-referral-btn");
    assert.equal(fabBtn.textContent, "Ra viện / Chuyển tuyến");
    assert.equal(fabDischargeBtn.textContent, "Gán kí 4 tờ ra viện");
    assert.equal(fabReferralBtn.textContent, "Gán kí 4 tờ chuyển tuyến");
    assert.equal(fabDischargeBtn.hidden, false);
    assert.equal(fabReferralBtn.hidden, true);

    // Open Speed Dial
    launcherBtn.click();
    assert.equal(widget.isSpeedDialOpen(), true);

    // Click actions sequentially; Speed Dial stays open (.fab-btn opens Tab 1 with 0 RPCs)
    fabBtn.click();
    assert.equal(card.hidden, false);
    assert.equal(widget.isSpeedDialOpen(), true);
    assert.equal(fabBar.hidden, false);

    fabCoverBtn.click();
    assert.equal(card.hidden, false);
    assert.equal(widget.isSpeedDialOpen(), true);
    assert.equal(fabBar.hidden, false);

    fabDischargeBtn.click();
    assert.equal(card.hidden, false);
    assert.equal(widget.isSpeedDialOpen(), true);
    assert.equal(fabBar.hidden, false);

    // Switch to Chuyển tuyến mode -> fabReferralBtn appears and fires referral callback
    widget.setDischargeMode(DISCHARGE_MODES.CHUYEN_TUYEN);
    assert.equal(fabReferralBtn.hidden, false);
    assert.equal(fabDischargeBtn.hidden, true);
    fabReferralBtn.click();
    assert.equal(card.hidden, false);
    assert.equal(widget.isSpeedDialOpen(), true);
    assert.equal(fabBar.hidden, false);

    assert.deepEqual(calls, [
      ["cover", "582732"],
      ["discharge", "582732"],
      ["referral", "582732"],
    ]);

  // Class names remain untouched
  assert.equal(fabBtn.className, "fab-btn");
  assert.equal(fabCoverBtn.className, "fab-cover-btn");
  assert.equal(fabReferralBtn.className, "fab-referral-btn");

  // Collapsing launcher leaves card intact
  launcherBtn.click();
  assert.equal(widget.isSpeedDialOpen(), false);
  assert.equal(fabBar.hidden, true);
  assert.equal(card.hidden, false);

  widget.destroy();
});

test("Phase 01: Patient switch, hide(), and Shadow DOM Escape key collapse Speed Dial with stopPropagation and focus restore", () => {
  const doc = createFakeDocument();
  const widget = createFloatingWidget({ doc });

  widget.setPatientId("582732");

  const shell = widget.shadowRoot.querySelectorByClass("widget-shell");
  const fabBar = widget.shadowRoot.querySelectorByClass("fab-bar");
  const launcherBtn = widget.shadowRoot.querySelectorByClass("fab-launcher-btn");

  // 1. Patient switch resets Speed Dial
  launcherBtn.click();
  assert.equal(widget.isSpeedDialOpen(), true);

  widget.setPatientId("582733");
  assert.equal(widget.isSpeedDialOpen(), false);
  assert.equal(fabBar.hidden, true);
  assert.equal(launcherBtn.getAttribute("aria-expanded"), "false");

  // 2. hide() resets Speed Dial
  launcherBtn.click();
  assert.equal(widget.isSpeedDialOpen(), true);
  widget.hide();
  assert.equal(widget.isSpeedDialOpen(), false);
  assert.equal(fabBar.hidden, true);

  // 3. Escape key on shell collapses Speed Dial, stops propagation, restores focus
  widget.setPatientId("582733");
  launcherBtn.click();
  assert.equal(widget.isSpeedDialOpen(), true);

  // Non-Escape key does nothing
  let enterStopped = false;
  shell.dispatchEvent({
    type: "keydown",
    key: "Enter",
    preventDefault() {},
    stopPropagation() {
      enterStopped = true;
    },
  });
  assert.equal(enterStopped, false);
  assert.equal(widget.isSpeedDialOpen(), true);

  // Escape collapses and stops propagation
  let escPrevented = false;
  let escStopped = false;
  doc.activeElement = null;
  shell.dispatchEvent({
    type: "keydown",
    key: "Escape",
    preventDefault() {
      escPrevented = true;
    },
    stopPropagation() {
      escStopped = true;
    },
  });
  assert.equal(escPrevented, true);
  assert.equal(escStopped, true);
  assert.equal(widget.isSpeedDialOpen(), false);
  assert.equal(fabBar.hidden, true);
  assert.equal(doc.activeElement, launcherBtn);

  // Escape when already collapsed does not intercept host Escape
  let collapsedEscStopped = false;
  shell.dispatchEvent({
    type: "keydown",
    key: "Escape",
    preventDefault() {},
    stopPropagation() {
      collapsedEscStopped = true;
    },
  });
  assert.equal(collapsedEscStopped, false);

  widget.destroy();
});
