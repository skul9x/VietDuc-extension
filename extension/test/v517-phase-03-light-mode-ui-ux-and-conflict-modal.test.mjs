import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CONFLICT_CHOICES,
  showDischargeConflictModal,
} from "../src/content/discharge-conflict-modal.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = path.resolve(__dirname, "..");

function createStubEvent(overrides = {}) {
  let defaultPrevented = false;
  let propagationStopped = false;
  return {
    key: "",
    shiftKey: false,
    target: null,
    ...overrides,
    get defaultPrevented() {
      return defaultPrevented;
    },
    get propagationStopped() {
      return propagationStopped;
    },
    preventDefault() {
      defaultPrevented = true;
    },
    stopPropagation() {
      propagationStopped = true;
    },
  };
}

function createStubElement(tagName, ownerDoc) {
  const listeners = new Map();
  const attributes = new Map();
  const children = [];
  let shadowRoot = null;

  const el = {
    tagName: String(tagName || "div").toUpperCase(),
    id: "",
    className: "",
    type: "",
    tabIndex: 0,
    textContent: "",
    parentNode: null,
    children,
    get shadowRoot() {
      return shadowRoot;
    },
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    appendChild(child) {
      if (child.parentNode && Array.isArray(child.parentNode.children)) {
        const idx = child.parentNode.children.indexOf(child);
        if (idx !== -1) {
          child.parentNode.children.splice(idx, 1);
        }
      }
      child.parentNode = el;
      children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx !== -1) {
        children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    },
    remove() {
      if (el.parentNode && Array.isArray(el.parentNode.children)) {
        el.parentNode.removeChild(el);
      }
    },
    attachShadow({ mode }) {
      const rootChildren = [];
      shadowRoot = {
        mode,
        children: rootChildren,
        activeElement: null,
        appendChild(child) {
          child.parentNode = shadowRoot;
          rootChildren.push(child);
          return child;
        },
        removeChild(child) {
          const idx = rootChildren.indexOf(child);
          if (idx !== -1) {
            rootChildren.splice(idx, 1);
            child.parentNode = null;
          }
          return child;
        },
      };
      return shadowRoot;
    },
    addEventListener(type, handler, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      if (!listeners.has(key)) {
        listeners.set(key, []);
      }
      listeners.get(key).push(handler);
    },
    removeEventListener(type, handler, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      const list = listeners.get(key);
      if (!list) {
        return;
      }
      const idx = list.indexOf(handler);
      if (idx !== -1) {
        list.splice(idx, 1);
      }
    },
    dispatchEvent(event) {
      const evt = event || createStubEvent();
      if (!evt.target) {
        evt.target = el;
      }
      for (const capture of [true, false]) {
        const list = listeners.get(`${evt.type}:${capture}`) || [];
        for (const handler of [...list]) {
          handler(evt);
        }
      }
      return evt;
    },
    click() {
      return el.dispatchEvent(createStubEvent({ type: "click", target: el }));
    },
    focus() {
      ownerDoc._focusHistory.push(el);
      ownerDoc.activeElement = el;
      if (ownerDoc._activeShadowRoot) {
        ownerDoc._activeShadowRoot.activeElement = el;
      }
    },
  };

  Object.defineProperty(el, "innerHTML", {
    get() {
      return "";
    },
    set() {
      throw new Error("innerHTML assignment is forbidden in conflict modal");
    },
  });

  return el;
}

function createStubDocument() {
  const listeners = new Map();
  const doc = {
    _focusHistory: [],
    _activeShadowRoot: null,
    activeElement: null,
    body: null,
    documentElement: null,
    createElement(tag) {
      const el = createStubElement(tag, doc);
      const origAttachShadow = el.attachShadow;
      el.attachShadow = (init) => {
        const sr = origAttachShadow(init);
        doc._activeShadowRoot = sr;
        return sr;
      };
      return el;
    },
    getElementById(id) {
      return findById(doc.body, id) || findById(doc.documentElement, id);
    },
    addEventListener(type, handler, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      if (!listeners.has(key)) {
        listeners.set(key, []);
      }
      listeners.get(key).push(handler);
    },
    removeEventListener(type, handler, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      const list = listeners.get(key);
      if (!list) {
        return;
      }
      const idx = list.indexOf(handler);
      if (idx !== -1) {
        list.splice(idx, 1);
      }
    },
    dispatchKeyDown(key, shiftKey = false) {
      const evt = createStubEvent({ type: "keydown", key, shiftKey });
      for (const capture of [true, false]) {
        const list = listeners.get(`keydown:${capture}`) || [];
        for (const handler of [...list]) {
          handler(evt);
        }
      }
      return evt;
    },
  };
  doc.body = createStubElement("body", doc);
  doc.documentElement = createStubElement("html", doc);
  doc.documentElement.appendChild(doc.body);
  return doc;
}

function findById(node, id) {
  if (!node) {
    return null;
  }
  if (node.id === id) {
    return node;
  }
  for (const child of node.children || []) {
    const found = findById(child, id);
    if (found) {
      return found;
    }
  }
  return null;
}

function collectByClass(node, className, out = []) {
  if (!node) {
    return out;
  }
  const classes = String(node.className || "").split(/\s+/).filter(Boolean);
  if (classes.includes(className)) {
    out.push(node);
  }
  for (const child of node.children || []) {
    collectByClass(child, className, out);
  }
  return out;
}

describe("v5.17 Phase 03 — Light-Mode Clinical UI/UX Overhaul & Conflict Modal Sync", () => {
  it("popup.css enforces Light-Mode-Only tokens, Sticky Chrome independent scroll, 3-tier hierarchy, WCAG badges & stepper pills", async () => {
    const css = await readFile(path.join(EXTENSION_ROOT, "src/popup/popup.css"), "utf8");

    // D3: Strictly Light-Mode-Only
    assert.doesNotMatch(css, /prefers-color-scheme\s*:\s*dark/i);

    // Core tokens
    assert.match(css, /--his-canvas:\s*#f1f5f9\b/);
    assert.match(css, /--his-card-bg:\s*#ffffff\b/);
    assert.match(css, /--his-referral:\s*#0f766e\b/);
    assert.match(css, /--his-badge-error-bg:\s*#fee2e2\b/);

    // Sticky Chrome + Flexbox min-height: 0 independent scrolling
    assert.match(css, /html,\s*body\s*\{[^}]*width:\s*396px;[^}]*height:\s*580px;[^}]*overflow:\s*hidden;/s);
    assert.match(css, /\.popup-root\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*height:\s*100%;[^}]*overflow:\s*hidden;/s);
    assert.match(css, /\.view-panel\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*flex:\s*1;[^}]*min-height:\s*0;[^}]*overflow:\s*hidden;/s);
    assert.match(css, /\.popup-chrome\s*\{[^}]*flex-shrink:\s*0;[^}]*z-index:\s*2;/s);
    assert.match(css, /\.popup-panels\s*\{[^}]*flex:\s*1;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior:\s*contain;[^}]*scrollbar-gutter:\s*stable;[^}]*scroll-padding-top:\s*8px;[^}]*scroll-padding-bottom:\s*12px;/s);
    assert.match(css, /\.settings-section\s*\{[^}]*flex:\s*1;[^}]*min-height:\s*0;[^}]*overflow:\s*hidden;/s);
    assert.doesNotMatch(css, /\.settings-section\s*\{[^}]*max-height:\s*512px/s);
    assert.match(css, /\.settings-body\s*\{[^}]*scroll-padding-top:\s*8px;[^}]*scroll-padding-bottom:\s*12px;/s);

    // High-legibility disabled buttons
    assert.match(css, /\.btn:disabled\s*\{[^}]*background:\s*var\(--his-disabled-bg\);[^}]*color:\s*var\(--his-disabled-text\);[^}]*opacity:\s*1;/s);
    assert.match(css, /\.btn-inline-sign:disabled\s*\{[^}]*opacity:\s*1;/s);
    assert.match(css, /\.muc-a-run-btn:disabled\s*\{[^}]*opacity:\s*1;/s);
    assert.match(css, /--his-disabled-bg:\s*#e2e8f0\b/);
    assert.match(css, /--his-disabled-text:\s*#64748b\b/);
    assert.match(css, /--his-disabled-border:\s*#cbd5e1\b/);

    // Copy feedback, dirty highlight, compact signed Mục A
    assert.match(css, /\.address-copy-btn\.is-copied\s*\{/);
    assert.match(css, /\.address-copy-btn\.is-copied::before\s*\{[^}]*content:\s*"✓ ";[^}]*content:\s*"✓ " \/ "";/s);
    assert.match(css, /\.btn-primary\.is-dirty\s*\{/);
    assert.match(css, /\.muc-a-section\.is-signed-compact\s*\{[^}]*padding:\s*6px 10px;/s);

    // Non-color-only badge markers (two-declaration alt-text suppression)
    assert.match(css, /\.badge-ok::before\s*\{[^}]*content:\s*"✓ ";[^}]*content:\s*"✓ " \/ "";/s);
    assert.match(css, /\.badge-warn::before\s*\{[^}]*content:\s*"• ";[^}]*content:\s*"• " \/ "";/s);
    assert.match(css, /\.badge-error::before\s*\{[^}]*content:\s*"! ";[^}]*content:\s*"! " \/ "";/s);

    // Pre-op stepper pills & Cement callout (preserving dashed border regex)
    assert.match(css, /\.preop-btn\[data-step\]::before\s*\{[^}]*content:\s*attr\(data-step\);[^}]*content:\s*attr\(data-step\) \/ "";/s);
    assert.match(css, /\.preop-cement-group\s*\{[^}]*background:\s*var\(--his-referral-soft\);[^}]*border:\s*1px dashed var\(--his-referral\);[^}]*border-left:\s*3px solid var\(--his-referral\);/s);
    assert.match(css, /\.btn-cement\s*\{[^}]*background:\s*var\(--his-referral\);/s);
    assert.match(css, /\.preop-cement-note\s*\{/);

    // Selectable clamped address, .sr-only, :focus-visible, reduced motion
    assert.match(css, /\.patient-address-value\s*\{[^}]*-webkit-line-clamp:\s*2;[^}]*user-select:\s*text;[^}]*-webkit-user-select:\s*text;/s);
    assert.match(css, /\.sr-only\s*\{/);
    assert.match(css, /:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--his-primary\);/s);
    assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

    // Standalone explicit [hidden] rules & legacy regex contract
    for (const selector of [
      ".auth-error-banner\\[hidden\\]",
      ".badge\\[hidden\\]",
      ".btn\\[hidden\\]",
      ".view-panel\\[hidden\\]",
      ".tab-panel\\[hidden\\]",
      ".settings-section\\[hidden\\]",
      ".status-slot\\[hidden\\]",
      ".preop-status-slot\\[hidden\\]",
      ".consultation-section\\[hidden\\]",
      ".p205-l2-queue-panel\\[hidden\\]",
      ".btn-link\\[hidden\\]",
      ".muc-a-slot\\[hidden\\]",
      ".muc-a-form-body\\[hidden\\]",
      ".muc-a-reason-group\\[hidden\\]",
      ".muc-a-micro-status\\[hidden\\]",
      ".muc-a-inline-btn\\[hidden\\]",
      ".muc-a-reason-counter\\[hidden\\]",
    ]) {
      assert.match(css, new RegExp(`${selector}\\s*\\{\\s*display:\\s*none;\\s*\\}`));
    }
    assert.match(css, /\.cover-sheet-signer\s*\{[^}]*overflow-wrap:\s*anywhere;[^}]*line-height:\s*1\.35;/s);
    assert.match(css, /\.referral-subbadges\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/s);
    assert.match(css, /\.form-legend-list\s*\{[^}]*grid-template-columns:\s*auto 1fr;/s);
    assert.match(css, /\.form-legend-code\s*\{[^}]*ui-monospace/);
    assert.match(css, /\.muc-a-textarea\s*\{[^}]*field-sizing:\s*content;[^}]*min-block-size:\s*3lh;[^}]*max-block-size:\s*8lh;/s);
    assert.match(css, /\.muc-a-textarea:focus-visible/);
    assert.match(css, /\.muc-a-open-btn\.is-compact\s*\{/);
  });

  it("popup.html keeps unique IDs, exact section boundaries, chrome/panels wrappers, pin icon, and data-step=1|2", async () => {
    const html = await readFile(path.join(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");

    // Unique IDs
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(ids.length > 0);
    const seen = new Set();
    const duplicates = [];
    for (const id of ids) {
      if (seen.has(id)) {
        duplicates.push(id);
      }
      seen.add(id);
    }
    assert.deepEqual(duplicates, [], `Duplicate IDs found: ${duplicates.join(", ")}`);

    // Structural wrappers & section boundaries
    assert.match(html, /<div class="popup-chrome">[\s\S]*id="auth-error-banner"[\s\S]*id="patient-address-section"[\s\S]*class="tab-list"[\s\S]*<\/div>\s*<div class="popup-panels">/);
    assert.match(html, /<\/section>\s*<\/div>\s*<\/div>\s*<section id="settings-section"/);
    assert.match(html, /id="cover-sheet-section"[\s\S]*?<\/section>\s*<div id="muc-a-slot-discharge"/);
    assert.match(html, /id="consultation-autofill-section"[\s\S]*?<\/section>\s*<div id="muc-a-slot-consultation"[^>]*>\s*<section id="muc-a-section"/);
    assert.match(html, /class="address-pin-icon" aria-hidden="true"/);

    // Pre-op stepper data-step attributes (2-step FSM)
    assert.match(html, /id="preop-care-btn"[^>]*data-step="1"/);
    assert.match(html, /id="preop-medicine-btn"[^>]*data-step="2"/);
    assert.doesNotMatch(html, /id="preop-enema-btn"/);
  });

  it("discharge-conflict-modal.js syncs Light-Mode tokens, separates destructive button, traps Tab/Shift+Tab, blocks XSS, and cancels re-entrant dialogs", async () => {
    const src = await readFile(
      path.join(EXTENSION_ROOT, "src/content/discharge-conflict-modal.js"),
      "utf8"
    );
    assert.doesNotMatch(src, /prefers-color-scheme\s*:\s*dark/i);
    assert.doesNotMatch(src, /innerHTML/);
    assert.match(src, /--his-primary:\s*#0284c7;/);
    assert.match(src, /--his-danger:\s*#dc2626;/);
    assert.match(src, /\.conflict-btn-overwrite\s*\{[^}]*margin-right:\s*auto;/s);
    assert.match(src, /\.conflict-btn:focus-visible,\s*\.conflict-close-btn:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--his-primary\);/s);
    assert.match(src, /@media\s*\(prefers-reduced-motion:\s*no-preference\)/);

    const doc = createStubDocument();
    const openerBtn = doc.createElement("button");
    doc.body.appendChild(openerBtn);
    openerBtn.focus();

    const xssPayload = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    const modal1 = showDischargeConflictModal({
      doc,
      occupiedFields: [{ key: "k1", label: xssPayload, text: xssPayload }],
    });

    const closeBtn = collectByClass(modal1.shadowRoot, "conflict-close-btn")[0];
    const overwriteBtn = collectByClass(modal1.shadowRoot, "conflict-btn-overwrite")[0];
    const cancelBtn = collectByClass(modal1.shadowRoot, "conflict-btn-cancel")[0];
    const fillEmptyBtn = collectByClass(modal1.shadowRoot, "conflict-btn-empty")[0];
    const actionsEl = collectByClass(modal1.shadowRoot, "conflict-actions")[0];
    const backdrop = collectByClass(modal1.shadowRoot, "conflict-backdrop")[0];

    assert.ok(closeBtn);
    assert.equal(closeBtn.textContent, "×");
    assert.equal(closeBtn.getAttribute("aria-label"), "Đóng");
    assert.equal(closeBtn.getAttribute("title"), "Đóng");
    assert.deepEqual(actionsEl.children, [overwriteBtn, cancelBtn, fillEmptyBtn]);

    // XSS payload stays inert textContent
    const labelEl = collectByClass(modal1.shadowRoot, "conflict-item-label")[0];
    const valEl = collectByClass(modal1.shadowRoot, "conflict-item-value")[0];
    assert.equal(labelEl.textContent, xssPayload);
    assert.equal(valEl.textContent, xssPayload);

    // Focus trap forward: starts on fillEmptyBtn -> closeBtn -> overwriteBtn -> cancelBtn -> fillEmptyBtn
    assert.equal(modal1.shadowRoot.activeElement, fillEmptyBtn);
    const t1 = doc.dispatchKeyDown("Tab", false);
    assert.equal(t1.defaultPrevented, true);
    assert.equal(modal1.shadowRoot.activeElement, closeBtn);
    doc.dispatchKeyDown("Tab", false);
    assert.equal(modal1.shadowRoot.activeElement, overwriteBtn);
    doc.dispatchKeyDown("Tab", false);
    assert.equal(modal1.shadowRoot.activeElement, cancelBtn);
    doc.dispatchKeyDown("Tab", false);
    assert.equal(modal1.shadowRoot.activeElement, fillEmptyBtn);

    // Focus trap reverse (Shift+Tab)
    doc.dispatchKeyDown("Tab", true);
    assert.equal(modal1.shadowRoot.activeElement, cancelBtn);
    doc.dispatchKeyDown("Tab", true);
    assert.equal(modal1.shadowRoot.activeElement, overwriteBtn);
    doc.dispatchKeyDown("Tab", true);
    assert.equal(modal1.shadowRoot.activeElement, closeBtn);
    const tWrap = doc.dispatchKeyDown("Tab", true);
    assert.equal(tWrap.defaultPrevented, true);
    assert.equal(modal1.shadowRoot.activeElement, fillEmptyBtn);

    // Click × close button resolves CANCEL, removes host, restores focus
    closeBtn.click();
    assert.equal(await modal1.promise, CONFLICT_CHOICES.CANCEL);
    assert.equal(doc.getElementById("his-discharge-conflict-root"), null);
    assert.equal(doc.activeElement, openerBtn);

    // Escape cancels
    const modal2 = showDischargeConflictModal({ doc, occupiedFields: [] });
    const esc = doc.dispatchKeyDown("Escape");
    assert.equal(esc.defaultPrevented, true);
    assert.equal(esc.propagationStopped, true);
    assert.equal(await modal2.promise, CONFLICT_CHOICES.CANCEL);

    // Backdrop click cancels
    const modal3 = showDischargeConflictModal({ doc, occupiedFields: [] });
    const b3 = collectByClass(modal3.shadowRoot, "conflict-backdrop")[0];
    b3.dispatchEvent(createStubEvent({ type: "click", target: b3 }));
    assert.equal(await modal3.promise, CONFLICT_CHOICES.CANCEL);

    // Re-entrant call cancels previous modal
    const modal4 = showDischargeConflictModal({ doc, occupiedFields: [] });
    const modal5 = showDischargeConflictModal({ doc, occupiedFields: [] });
    assert.equal(await modal4.promise, CONFLICT_CHOICES.CANCEL);
    const fill5 = collectByClass(modal5.shadowRoot, "conflict-btn-empty")[0];
    fill5.click();
    assert.equal(await modal5.promise, CONFLICT_CHOICES.FILL_EMPTY_ONLY);
    assert.notEqual(backdrop, b3);
  });
});
