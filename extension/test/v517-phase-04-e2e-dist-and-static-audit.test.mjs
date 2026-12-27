import "./setup.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PATIENT_ADDRESS_LOOKUP_PROMPT_PREFIX,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import { buildPatientAddressLookupPrompt } from "../src/shared/ui-helpers.js";
import { initPopupApp } from "../src/popup/popup.js";
import { validateDistBundle } from "../scripts/build.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = path.resolve(__dirname, "..");
const SRC_DIR = path.join(EXTENSION_ROOT, "src");
const DIST_DIR = path.join(EXTENSION_ROOT, "dist");
const REPO_ROOT = path.resolve(EXTENSION_ROOT, "..");
const FIXTURES_DIR = path.join(__dirname, "fixtures");

async function flushPromises(turns = 10) {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
  await new Promise((r) => setTimeout(r, 10));
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function stripCommentsAndStrings(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/`(?:\\.|[^`\\])*`/g, "``");
}

function extractStaticImports(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  const imports = [];
  const re = /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
  let match;
  while ((match = re.exec(source)) !== null) {
    const spec = match[1];
    if (spec.startsWith(".")) {
      imports.push(path.resolve(path.dirname(filePath), spec));
    }
  }
  return { source, imports };
}

function collectFilesRecursive(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

class FakeElement {
  constructor(tagName = "div", id = "") {
    this.tagName = String(tagName).toUpperCase();
    this.id = id;
    this.className = "";
    this.textContent = "";
    this.value = "";
    this.hidden = false;
    this.disabled = false;
    this.open = false;
    this.selected = false;
    this.type = "";
    this.title = "";
    this.scrollTop = 0;
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.moveBeforeCalls = 0;
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  get lastChild() {
    return this.children[this.children.length - 1] ?? null;
  }

  appendChild(child) {
    if (!child) return child;
    if (child.tagName === "#DOCUMENT-FRAGMENT") {
      const items = [...child.children];
      child.children = [];
      for (const item of items) this.appendChild(item);
      return child;
    }
    if (child.parentNode && child.parentNode !== this) {
      child.parentNode.removeChild(child);
    } else if (child.parentNode === this) {
      this.removeChild(child);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  moveBefore(node, refNode) {
    this.moveBeforeCalls += 1;
    if (!node) return;
    if (node.parentNode) {
      node.parentNode.removeChild(node);
    }
    node.parentNode = this;
    if (refNode) {
      const idx = this.children.indexOf(refNode);
      if (idx !== -1) {
        this.children.splice(idx, 0, node);
        return;
      }
    }
    this.children.push(node);
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    for (const node of nodes) this.appendChild(node);
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === "id") this.id = String(value);
    if (name === "title") this.title = String(value);
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }

  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx !== -1) list.splice(idx, 1);
  }

  dispatchEvent(event) {
    const ev = event && typeof event === "object" ? event : { type: String(event) };
    if (!ev.target) ev.target = this;
    if (!ev.currentTarget) ev.currentTarget = this;
    if (!ev.preventDefault) ev.preventDefault = () => {};
    if (!ev.stopPropagation) ev.stopPropagation = () => {};
    const list = [...(this.listeners.get(ev.type) ?? [])];
    for (const fn of list) fn.call(this, ev);
  }

  click() {
    if (this.disabled) return;
    this.dispatchEvent({ type: "click" });
  }

  focus() {
    if (this.ownerDocument) {
      this.ownerDocument.activeElement = this;
    }
  }

  select() {}
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  querySelectorAll() {
    return [];
  }
}

function createPopupDomEnv() {
  const elements = new Map();
  const winListeners = new Map();
  const docListeners = new Map();
  const clipboardWrites = [];

  const doc = {
    activeElement: null,
    visibilityState: "visible",
    body: new FakeElement("body", "body"),
    createElement(tag) {
      const el = new FakeElement(tag);
      el.ownerDocument = doc;
      return el;
    },
    createDocumentFragment() {
      return new FakeElement("#document-fragment");
    },
    getElementById(id) {
      return elements.get(id) ?? null;
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const ev = typeof event === "string" ? { type: event } : event;
      for (const fn of [...(docListeners.get(ev.type) ?? [])]) fn(ev);
    },
    execCommand(cmd) {
      if (cmd === "copy") {
        const ta = doc.body.children.find((c) => c.tagName === "TEXTAREA");
        clipboardWrites.push(ta ? ta.value : "");
        return true;
      }
      return false;
    },
  };
  doc.body.ownerDocument = doc;

  const ensure = (id, tag = "div") => {
    if (!elements.has(id)) {
      const el = new FakeElement(tag, id);
      el.ownerDocument = doc;
      elements.set(id, el);
    }
    return elements.get(id);
  };

  // Parse IDs directly from popup.html so all real popup elements exist
  const popupHtml = fs.readFileSync(path.join(SRC_DIR, "popup/popup.html"), "utf8");
  const idTagRe = /<([a-z0-9-]+)[^>]*\bid="([^"]+)"[^>]*>/gi;
  let m;
  while ((m = idTagRe.exec(popupHtml)) !== null) {
    ensure(m[2], m[1]);
  }

  // Wire key structural parent-child relationships matching popup.html
  const panelDischarge = ensure("panel-discharge", "div");
  const coverSheetSection = ensure("cover-sheet-section", "section");
  const mucASlotDischarge = ensure("muc-a-slot-discharge", "div");
  panelDischarge.appendChild(coverSheetSection);
  panelDischarge.appendChild(mucASlotDischarge);

  const panelConsultation = ensure("panel-consultation", "div");
  const consultAutofill = ensure("consultation-autofill-section", "section");
  const mucASlotConsultation = ensure("muc-a-slot-consultation", "div");
  const consultExtract = ensure("consultation-extract-section", "section");
  const mucASection = ensure("muc-a-section", "section");
  mucASlotConsultation.appendChild(mucASection);
  panelConsultation.appendChild(consultAutofill);
  panelConsultation.appendChild(mucASlotConsultation);
  panelConsultation.appendChild(consultExtract);

  const win = {
    location: { href: "chrome-extension://test/popup.html" },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const ev = typeof event === "string" ? { type: event } : event;
      for (const fn of [...(winListeners.get(ev.type) ?? [])]) fn(ev);
    },
    close() {},
  };

  const nav = {
    clipboard: {
      async writeText(text) {
        clipboardWrites.push(text);
      },
    },
  };

  return { doc, win, nav, elements, clipboardWrites };
}

function createTrackedStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  const listeners = new Set();
  return {
    store,
    storage: {
      async get(keys) {
        const result = {};
        if (keys == null) {
          for (const [k, v] of store.entries()) result[k] = v;
          return result;
        }
        const list = Array.isArray(keys) ? keys : [keys];
        for (const k of list) {
          if (store.has(k)) result[k] = store.get(k);
        }
        return result;
      },
      async set(items) {
        const changes = {};
        for (const [k, v] of Object.entries(items)) {
          changes[k] = { oldValue: store.get(k), newValue: v };
          store.set(k, v);
        }
        for (const fn of listeners) fn(changes, "local");
      },
      async remove(keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        for (const k of list) store.delete(k);
      },
    },
    storageOnChanged: {
      addListener(fn) {
        listeners.add(fn);
      },
      removeListener(fn) {
        listeners.delete(fn);
      },
    },
  };
}

describe("v5.17 Phase 04: Dual-Origin E2E Replay, Production Dist Bundle & Static Audit", () => {
  it("1. Dual-Origin E2E Replay (10.212.1.100:2320 & his.vduh.org): Tab 1 Mục A reparenting, draft continuity, signed compact, 63-province prompt & clinic hiding", async () => {
    const unsignedFixture = readJson(
      path.join(FIXTURES_DIR, "vo-benh-an-587722/phieu-in-201-muc-a-unsigned.json")
    );
    const signedFixture = readJson(
      path.join(FIXTURES_DIR, "vo-benh-an-587722/phieu-in-201-muc-a-signed.json")
    );
    assert.ok(unsignedFixture && signedFixture, "vo-benh-an-587722 fixtures must load");

    const origins = [
      { webOrigin: HIS_WEB_ORIGIN, apiOrigin: HIS_API_ORIGIN, label: "LAN" },
      { webOrigin: HIS_VDUH_ORIGIN, apiOrigin: HIS_VDUH_API_ORIGIN, label: "VDUH" },
    ];

    for (const origin of origins) {
      const rpcCalls = [];
      const rawAddress = "  Số 40\u00a0Tràng Thi,   Hoàn Kiếm, Hà Nội  ";
      const expectedNormalized = "Số 40 Tràng Thi, Hoàn Kiếm, Hà Nội";
      const env = createPopupDomEnv();
      const tracked = createTrackedStorage({
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
      });

      const popupApi = await initPopupApp({
        doc: env.doc,
        win: env.win,
        nav: env.nav,
        runtime: {
          id: "v517-e2e",
          onMessage: { addListener() {}, removeListener() {} },
          async sendMessage(msg) {
            rpcCalls.push(msg.type);
            if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
              return {
                ok: true,
                hasToken: true,
                webOrigin: origin.webOrigin,
                apiOrigin: origin.apiOrigin,
                signer: { isExpired: false, fullName: "BS Test" },
              };
            }
            if (msg.type === MESSAGE_TYPES.GET_COVER_SHEET_STATUS) {
              return {
                ok: true,
                data: {
                  coverSheet: { exists: true, signed: false },
                  mucA: {
                    exists: true,
                    signed: false,
                    soPhieu: "603797",
                    rawStatus: unsignedFixture,
                  },
                },
              };
            }
            if (msg.type === MESSAGE_TYPES.GET_REFERRAL_STATUS) {
              return {
                ok: true,
                data: {
                  mode: "ra_vien",
                  patientAddress: rawAddress,
                  forms: {},
                },
              };
            }
            if (msg.type === MESSAGE_TYPES.AUTO_FILL_AND_SIGN_MUC_A) {
              return {
                ok: true,
                status: "signed",
                data: {
                  mucA: {
                    exists: true,
                    signed: true,
                    soPhieu: "603797",
                    rawStatus: signedFixture,
                  },
                },
              };
            }
            if (msg.type === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE) {
              return {
                ok: true,
                data: { apiOrigin: origin.apiOrigin, queue: [], batchState: { running: false } },
              };
            }
            if (msg.type === MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE) {
              return { ok: true, pipelineState: { stage: "idle", mealOrderedDates: [] } };
            }
            if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS) {
              return { ok: true, data: { hasConsultations: false } };
            }
            return { ok: true, data: {} };
          },
        },
        tabs: {
          async query() {
            return [{ id: 1, url: `${origin.webOrigin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` }];
          },
        },
        storage: tracked.storage,
        storageOnChanged: tracked.storageOnChanged,
        searchDebounceMs: 0,
      });
      await flushPromises();

      // Tab 1 mounts Mục A below Cover Sheet with 0 extra Mục A HTTP calls
      const mucASection = env.elements.get("muc-a-section");
      const slotDischarge = env.elements.get("muc-a-slot-discharge");
      const slotConsultation = env.elements.get("muc-a-slot-consultation");
      assert.equal(popupApi.getActiveTab(), "discharge", `${origin.label}: starts on Tab 1`);
      assert.equal(
        popupApi.getMucAMountSlot(),
        "muc-a-slot-discharge",
        `${origin.label}: mounted in discharge slot`
      );
      assert.equal(mucASection.parentNode, slotDischarge, `${origin.label}: #muc-a-section inside discharge slot`);
      assert.notEqual(
        mucASection.parentNode,
        env.elements.get("cover-sheet-section"),
        `${origin.label}: #muc-a-section must NOT sit inside #cover-sheet-section`
      );
      assert.equal(
        rpcCalls.filter((t) => t === MESSAGE_TYPES.GET_COVER_SHEET_STATUS).length,
        1,
        `${origin.label}: exactly 1 GET_COVER_SHEET_STATUS call`
      );
      assert.equal(
        rpcCalls.filter((t) => t === MESSAGE_TYPES.GET_CONSULTATION_STATUS).length,
        0,
        `${origin.label}: 0 Tab 2 consultation RPCs on Tab 1 startup`
      );

      // Edit draft on Tab 1 -> switch to Tab 2 -> same DOM node & draft retained via moveBefore
      const ngoaiKhoaInput = env.elements.get("muc-a-ngoai-khoa-input");
      ngoaiKhoaInput.value = `Đau cột sống thắt lưng (${origin.label})`;
      ngoaiKhoaInput.dispatchEvent({ type: "input" });
      await flushPromises();

      env.elements.get("tab-consultation").click();
      await flushPromises();

      assert.equal(popupApi.getMucAMountSlot(), "muc-a-slot-consultation");
      assert.equal(env.elements.get("muc-a-section"), mucASection, "Exact same DOM node instance retained");
      assert.equal(mucASection.parentNode, slotConsultation);
      assert.ok(slotConsultation.moveBeforeCalls >= 1, "Uses atomic moveBefore() when available");
      assert.equal(ngoaiKhoaInput.value, `Đau cột sống thắt lưng (${origin.label})`);

      // Run Làm mục A -> marks signed & applies is-signed-compact
      env.elements.get("muc-a-run-btn").click();
      await flushPromises();
      assert.match(mucASection.className, /\bis-signed-compact\b/, `${origin.label}: signed compact class applied`);

      // Copy prompt copies exact verbatim 2025 63-province lookup prompt
      const copyBtn = env.elements.get("copy-address-btn");
      assert.equal(copyBtn.disabled, false);
      copyBtn.click();
      await flushPromises();
      assert.equal(env.clipboardWrites.length, 1);
      assert.equal(env.clipboardWrites[0], buildPatientAddressLookupPrompt(expectedNormalized));
      assert.ok(env.clipboardWrites[0].startsWith(PATIENT_ADDRESS_LOOKUP_PROMPT_PREFIX));

      env.win.dispatchEvent({ type: "pagehide" });

      // Clinic consultation route hides Mục A cleanly with 0 inpatient RPCs
      const clinicRpcCalls = [];
      const clinicEnv = createPopupDomEnv();
      const clinicStore = createTrackedStorage({
        [STORAGE_KEYS.DISCHARGE_SETTINGS]: { ...DEFAULT_DISCHARGE_SETTINGS },
      });
      await initPopupApp({
        doc: clinicEnv.doc,
        win: clinicEnv.win,
        nav: clinicEnv.nav,
        runtime: {
          id: "v517-clinic-e2e",
          onMessage: { addListener() {}, removeListener() {} },
          async sendMessage(msg) {
            clinicRpcCalls.push(msg.type);
            if (msg.type === MESSAGE_TYPES.GET_AUTH_STATUS) {
              return { ok: true, hasToken: true, webOrigin: origin.webOrigin, signer: { isExpired: false } };
            }
            if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_STATUS) {
              return { ok: true, data: { hasConsultations: false } };
            }
            if (msg.type === MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE) {
              return { ok: true, data: { apiOrigin: origin.apiOrigin, queue: [], batchState: { running: false } } };
            }
            return { ok: true, data: {} };
          },
        },
        tabs: {
          async query() {
            return [{ id: 2, url: `${origin.webOrigin}/kham-benh/10/20/609248?tab=1` }];
          },
        },
        storage: clinicStore.storage,
        storageOnChanged: clinicStore.storageOnChanged,
        searchDebounceMs: 0,
      });
      await flushPromises();

      assert.equal(clinicEnv.elements.get("muc-a-section").hidden, true, `${origin.label}: Mục A hidden on clinic route`);
      assert.equal(clinicRpcCalls.includes(MESSAGE_TYPES.GET_COVER_SHEET_STATUS), false);
      assert.equal(clinicRpcCalls.includes(MESSAGE_TYPES.GET_REFERRAL_STATUS), false);
      assert.equal(clinicRpcCalls.includes(MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE), false);
      clinicEnv.win.dispatchEvent({ type: "pagehide" });
    }
  });

  it("2. Production extension/dist/ Bundle Inspection: manifest, verbatim prompt, moveBefore, Light-Mode-only & conflict modal close button", () => {
    const validation = validateDistBundle(DIST_DIR);
    assert.ok(validation.manifestTargetsChecked >= 9);
    assert.ok(validation.contentFilesChecked >= 1);

    const distManifest = readJson(path.join(DIST_DIR, "manifest.json"));
    assert.equal(distManifest.manifest_version, 3);
    assert.deepEqual(distManifest.permissions, ["activeTab", "storage", "webRequest", "clipboardWrite"]);
    assert.deepEqual(distManifest.host_permissions, [
      `${HIS_WEB_ORIGIN}/*`,
      `${HIS_API_ORIGIN}/*`,
      `${HIS_VDUH_ORIGIN}/*`,
      `${HIS_VDUH_API_ORIGIN}/*`,
    ]);

    const distPopupJs = fs.readFileSync(path.join(DIST_DIR, "src/popup/popup.js"), "utf8");
    const decodedPopupJs = distPopupJs
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    assert.ok(
      decodedPopupJs.includes(PATIENT_ADDRESS_LOOKUP_PROMPT_PREFIX),
      "dist/src/popup/popup.js must include verbatim 2025 63-province lookup prompt prefix"
    );
    assert.ok(distPopupJs.includes("moveBefore"), "dist/src/popup/popup.js must include moveBefore reparenting");

    const distPopupCss = fs.readFileSync(path.join(DIST_DIR, "src/popup/popup.css"), "utf8");
    assert.equal(
      /prefers-color-scheme\s*:\s*dark/i.test(distPopupCss),
      false,
      "dist/src/popup/popup.css must remain Light-Mode-only"
    );

    const distContentFiles = collectFilesRecursive(path.join(DIST_DIR, "src/content")).filter((f) =>
      f.endsWith(".js")
    );
    assert.ok(distContentFiles.length > 0, "Expected built JS files in extension/dist/src/content/");
    let foundConflictCloseBtn = false;
    for (const file of distContentFiles) {
      const code = fs.readFileSync(file, "utf8");
      assert.equal(
        /prefers-color-scheme\s*:\s*dark/i.test(code),
        false,
        `Light-Mode-only violation in ${path.relative(EXTENSION_ROOT, file)}`
      );
      if (code.includes(".conflict-close-btn")) {
        foundConflictCloseBtn = true;
      }
    }
    assert.equal(foundConflictCloseBtn, true, "Conflict modal chunk in dist/src/content/ must include .conflict-close-btn");
  });

  it("3. Final Static Architecture, Security, Purity & Dual-Origin QA Checklist Audit", () => {
    // 3a. popup.js <= 6 static ES modules, < 500 KB raw closure, zero classList/innerHTML
    const popupEntry = path.join(SRC_DIR, "popup/popup.js");
    const visited = new Map();
    const walk = (f) => {
      if (visited.has(f)) return;
      const { source, imports } = extractStaticImports(f);
      visited.set(f, Buffer.byteLength(source, "utf8"));
      for (const dep of imports) walk(dep);
    };
    walk(popupEntry);
    const totalBytes = [...visited.values()].reduce((a, b) => a + b, 0);
    assert.ok(visited.size <= 6, `Expected <= 6 static modules in popup.js closure, got ${visited.size}`);
    assert.ok(totalBytes < 500 * 1024, `Expected < 500 KB raw closure, got ${(totalBytes / 1024).toFixed(2)} KB`);

    const popupCode = stripCommentsAndStrings(fs.readFileSync(popupEntry, "utf8"));
    assert.equal(/\bclassList\b/.test(popupCode), false, "popup.js must not use classList");
    assert.equal(/\binnerHTML\b/.test(popupCode), false, "popup.js must not use innerHTML");

    // 3b. Zero innerHTML across src/ outside discharge-autofill-engine.js
    const allSrcJs = collectFilesRecursive(SRC_DIR).filter((f) => f.endsWith(".js"));
    for (const file of allSrcJs) {
      const rel = path.relative(SRC_DIR, file).split(path.sep).join("/");
      if (rel === "content/discharge-autofill-engine.js") continue;
      const stripped = stripCommentsAndStrings(fs.readFileSync(file, "utf8"));
      assert.equal(/\binnerHTML\b/.test(stripped), false, `innerHTML forbidden in src/${rel}`);
    }

    // 3c. ui-helpers.js imports restricted to constants.js and url-parser.js
    const uiHelpersPath = path.join(SRC_DIR, "shared/ui-helpers.js");
    const { imports: uiDeps } = extractStaticImports(uiHelpersPath);
    const allowedUiDeps = new Set([
      path.join(SRC_DIR, "shared/constants.js"),
      path.join(SRC_DIR, "shared/url-parser.js"),
    ]);
    for (const dep of uiDeps) {
      assert.equal(allowedUiDeps.has(dep), true, `Forbidden ui-helpers.js import: ${dep}`);
    }

    // 3d. Zero window / document / chrome.* in extension/src/shared/*
    const sharedFiles = collectFilesRecursive(path.join(SRC_DIR, "shared")).filter((f) => f.endsWith(".js"));
    for (const file of sharedFiles) {
      const stripped = stripCommentsAndStrings(fs.readFileSync(file, "utf8"));
      const rel = path.relative(SRC_DIR, file).split(path.sep).join("/");
      assert.equal(/\bwindow\b/.test(stripped), false, `window forbidden in src/${rel}`);
      assert.equal(/\bdocument\b/.test(stripped), false, `document forbidden in src/${rel}`);
      assert.equal(/\bchrome\s*\./.test(stripped), false, `chrome.* forbidden in src/${rel}`);
    }

    // 3e. Dual-origin manual QA checklist exists and covers both origins
    const checklistPath = path.join(REPO_ROOT, "docs/CHECKLIST-v517-muc-a-both-tabs-address-prompt-and-ui-ux.md");
    assert.equal(fs.existsSync(checklistPath), true, "QA checklist must exist");
    const checklistText = fs.readFileSync(checklistPath, "utf8");
    assert.ok(checklistText.includes("http://10.212.1.100:2320"), "Checklist must cover LAN origin");
    assert.ok(checklistText.includes("https://his.vduh.org"), "Checklist must cover his.vduh.org origin");
  });
});
