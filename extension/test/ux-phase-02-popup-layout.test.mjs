import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { HIS_WEB_ORIGIN, MESSAGE_TYPES } from "../src/shared/constants.js";
import { initPopupApp } from "../src/popup/popup.js";

const EXTENSION_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const POPUP_HTML = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.html"), "utf8");
const POPUP_CSS = readFileSync(resolve(EXTENSION_ROOT, "src/popup/popup.css"), "utf8");

function createFakeElement(tag) {
  const listeners = new Map();
  const attributes = new Map();
  const children = [];
  let text = "";
  const el = {
    tagName: String(tag).toUpperCase(),
    id: "",
    className: "",
    hidden: false,
    disabled: false,
    value: "",
    children,
    get firstChild() {
      return children[0] ?? null;
    },
    get textContent() {
      return text + children.map((c) => c.textContent).join("");
    },
    set textContent(val) {
      text = String(val ?? "");
      children.length = 0;
    },
    appendChild(child) {
      children.push(child);
      return child;
    },
    removeChild(child) {
      const i = children.indexOf(child);
      if (i >= 0) children.splice(i, 1);
      return child;
    },
    setAttribute(name, val) {
      attributes.set(name, String(val));
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    click() {
      if (el.disabled) return;
      for (const fn of listeners.get("click") ?? []) fn({ type: "click", target: el });
    },
  };
  return el;
}

function createPopupDom() {
  const byId = new Map();
  for (const m of POPUP_HTML.matchAll(/<([a-zA-Z0-9-]+)\b([^>]*\bid="([^"]+)"[^>]*)>/g)) {
    const el = createFakeElement(m[1]);
    el.id = m[3];
    if (/\bhidden\b/.test(m[2])) el.hidden = true;
    if (/\bdisabled\b/.test(m[2])) el.disabled = true;
    const pressed = m[2].match(/\baria-pressed="(true|false)"/);
    if (pressed) el.setAttribute("aria-pressed", pressed[1]);
    byId.set(el.id, el);
  }
  return {
    createElement: (tag) => createFakeElement(tag),
    getElementById: (id) => byId.get(id) ?? null,
  };
}

async function openPopup({ url, referralStatus = { hasExistingReferral: false, signed: false } }) {
  const doc = createPopupDom();
  await initPopupApp({
    doc,
    win: {},
    nav: {},
    storage: globalThis.chrome.storage.local,
    storageOnChanged: { addListener() {}, removeListener() {} },
    tabs: {
      async query() {
        return [{ id: 1, url }];
      },
      create() {},
    },
    runtime: {
      id: "ux-phase-02",
      async sendMessage(msg) {
        if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
          return { ok: true, hasToken: true, signer: { displayLabel: "BM090 - Lê Văn Bình" } };
        }
        if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
          return {
            ok: true,
            data: { patientId: "582732", patientName: "LƯU THỊ HẬU", ...referralStatus },
          };
        }
        if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
          return { ok: true, data: { signed: false } };
        }
        if (msg.type === MESSAGE_TYPES.GET_STAFF_DIRECTORY) {
          return { ok: true, data: [] };
        }
        return { ok: false };
      },
    },
  });
  return doc;
}

const PATIENT_URL = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`;

test("UX 02: Non-patient tab shows only the empty state with 'Mở trang HIS' as primary action", async () => {
  const doc = await openPopup({ url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/danh-sach-nguoi-benh` });
  assert.equal(doc.getElementById("no-patient-hint").hidden, false);
  assert.equal(doc.getElementById("patient-panel").hidden, true);
  assert.match(POPUP_HTML, /id="open-his-btn"[^>]*class="btn btn-primary"/);
});

test("UX 02: Patient tab shows the patient panel and patient name from HIS", async () => {
  const doc = await openPopup({ url: PATIENT_URL });
  assert.equal(doc.getElementById("no-patient-hint").hidden, true);
  assert.equal(doc.getElementById("patient-panel").hidden, false);
  assert.equal(doc.getElementById("patient-name").textContent, "BN: LƯU THỊ HẬU");
});

test("UX 02: Referral block appears only in Chuyển tuyến mode; autofill label follows the mode", async () => {
  const doc = await openPopup({ url: PATIENT_URL });
  const referral = doc.getElementById("referral-section");
  const autofill = doc.getElementById("autofill-btn");
  assert.equal(referral.hidden, true, "hidden in default Ra viện mode");
  assert.equal(autofill.textContent, "Điền thông tin ra viện");

  doc.getElementById("mode-chuyentuyen-btn").click();
  assert.equal(referral.hidden, false);
  assert.equal(autofill.textContent, "Điền thông tin ra viện (chuyển tuyến)");

  doc.getElementById("mode-ravien-btn").click();
  assert.equal(referral.hidden, true);
});

test("UX 02: An existing referral slip stays visible even in Ra viện mode", async () => {
  const doc = await openPopup({
    url: PATIENT_URL,
    referralStatus: { hasExistingReferral: true, signed: false, soPhieu: "CV-01" },
  });
  assert.equal(doc.getElementById("referral-section").hidden, false);
});

test("UX 02: One primary style per block — no leftover per-feature button colors", () => {
  for (const id of ["fetch-btn", "autofill-btn", "referral-sign-btn", "cover-sheet-sign-btn"]) {
    assert.match(POPUP_HTML, new RegExp(`id="${id}"[^>]*class="btn btn-primary`), id);
  }
  assert.match(POPUP_HTML, /id="cover-sheet-open-btn"[^>]*class="btn btn-secondary"/);
  assert.doesNotMatch(POPUP_HTML + POPUP_CSS, /btn-success|btn-cover|btn-referral/);
});
