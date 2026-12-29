import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  EXTRACT_LEVEL1_DIGITAL_SIGNED_STATE,
  HIS_API_ORIGIN,
  HIS_SHARED_WORKFLOW_SCOPE,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  P205_L2_ITEM_STATUSES,
  P205_L2_QUEUE_MAX_ENTRIES,
  P205_L2_QUEUE_SCHEMA_VERSION,
  P205_L2_QUEUE_TTL_MS,
  P205_SIGNED_CACHE_MAX_ENTRIES,
  P205_SIGNED_CACHE_TTL_MS,
  PREOP_SESSION_MAX_ENTRIES,
  PREOP_SESSION_TTL_MS,
  PREOP_STAGES,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import { resolveHisSharedWorkflowScope } from "../src/shared/url-parser.js";
import * as uiHelpers from "../src/shared/ui-helpers.js";
import * as consultationDomain from "../src/shared/consultation-domain.js";
import {
  buildPreopSessionKey,
  selectPreopSessionKeysToPrune,
} from "../src/shared/preop-domain.js";
import {
  addP205L2QueueItem,
  clearP205L2Queue,
  getConsultationExtractStatus,
  getP205L2QueueState,
  removeP205L2QueueItemFromStorage,
  runP205L2BatchSign,
  signConsultationExtract,
} from "../src/background/consultation-service.js";
import {
  getPreopPipelineState,
  runPreopCareLevel2,
  runPreopMedicine,
} from "../src/background/preop-service.js";
import { createMessageHandler, writeBearerToken } from "../src/background/his-api-service.js";
import { initPopupApp } from "../src/popup/popup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");

const POPUP_EL_IDS = [
  "origin-chip",
  "auth-error-banner",
  "auth-error-text",
  "main-view",
  "settings-toggle-btn",
  "settings-section",
  "settings-back-btn",
  "tab-discharge",
  "tab-consultation",
  "panel-discharge",
  "panel-consultation",
  "case-lung-btn",
  "case-co-btn",
  "mode-ravien-btn",
  "mode-chuyentuyen-btn",
  "autofill-btn",
  "autofill-status",
  "patient-address-value",
  "copy-address-btn",
  "cover-sheet-badge",
  "cover-sheet-p478-badge",
  "cover-sheet-mucb-badge",
  "cover-sheet-signer",
  "cover-sheet-sign-btn",
  "cover-sheet-status",
  "referral-section",
  "referral-title",
  "referral-badge",
  "referral-p036-badge",
  "referral-p060-badge",
  "referral-p1324-badge",
  "referral-p025-badge",
  "referral-p054-badge",
  "referral-info",
  "discharge-sign-btn",
  "referral-sign-btn",
  "director-sign-group",
  "director-sign-info",
  "director-sign-btn",
  "director-sign-status",
  "referral-status",
  "form-legend",
  "form-legend-list",
  "preop-prep-section",
  "preop-stage-badge",
  "preop-care-date-select",
  "preop-case-lung-btn",
  "preop-case-co-btn",
  "preop-care-btn",
  "preop-medicine-btn",
  "preop-cement-btn",
  "preop-meal-date-select",
  "preop-meal-btn",
  "preop-status",
  "consult-autofill-btn",
  "consult-autofill-status",
  "muc-a-section",
  "muc-a-badge",
  "muc-a-check-btn",
  "muc-a-info",
  "muc-a-form-body",
  "muc-a-draft-status",
  "muc-a-clear-btn",
  "muc-a-ngoai-khoa-input",
  "muc-a-reason-group",
  "muc-a-reason-mode",
  "muc-a-reason-reset-btn",
  "muc-a-reason-counter",
  "muc-a-reason-input",
  "muc-a-run-btn",
  "muc-a-open-btn",
  "muc-a-action-status",
  "consult-extract-badge",
  "consult-extract-check-btn",
  "consult-extract-enqueue-btn",
  "consult-extract-info",
  "consult-extract-sign-btn",
  "consult-extract-status",
  "p205-l2-queue-panel",
  "p205-l2-queue-badge",
  "p205-l2-queue-clear-btn",
  "p205-l2-queue-list",
  "p205-l2-batch-btn",
  "p205-l2-batch-status",
];

function toBase64Url(utf8Text) {
  const bytes = new TextEncoder().encode(utf8Text);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function createFakeJwt(payloadObj) {
  const header = toBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = toBase64Url(JSON.stringify(payloadObj));
  return `${header}.${payload}.synthetic-signature`;
}

function makeHandlerSendMessage(handler, sender) {
  return (msg, cb) => {
    if (typeof cb === "function") {
      handler(msg, sender, cb);
      return;
    }
    return new Promise((resolve) => {
      handler(msg, sender, resolve);
    });
  };
}

function makeJsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeEmptyResponse(status = 200) {
  return new Response("", { status });
}

function createTrackedStorage(initial = {}, { areaName = "local", failSetOnce = false } = {}) {
  const store = new Map(Object.entries(structuredClone(initial)));
  const listeners = new Set();
  const stats = { getCalls: 0, setCalls: 0, removeCalls: 0, setPayloads: [], removeCallsLog: [] };
  let failNextSet = failSetOnce;

  return {
    _map: store,
    stats,
    onChanged: {
      addListener(fn) {
        listeners.add(fn);
      },
      removeListener(fn) {
        listeners.delete(fn);
      },
    },
    async getKeys() {
      return Array.from(store.keys());
    },
    async get(keys) {
      stats.getCalls += 1;
      if (keys == null) {
        return structuredClone(Object.fromEntries(store.entries()));
      }
      const list = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
      const out = {};
      for (const key of list) {
        if (store.has(key)) {
          out[key] = structuredClone(store.get(key));
        }
      }
      return out;
    },
    async set(items) {
      stats.setCalls += 1;
      stats.setPayloads.push(structuredClone(items));
      if (failNextSet) {
        failNextSet = false;
        throw new Error("Simulated transient storage write failure");
      }
      const changes = {};
      for (const [key, value] of Object.entries(items ?? {})) {
        const oldValue = store.has(key) ? structuredClone(store.get(key)) : undefined;
        const cloned = structuredClone(value);
        store.set(key, cloned);
        changes[key] = { oldValue, newValue: structuredClone(cloned) };
      }
      if (Object.keys(changes).length > 0) {
        for (const fn of [...listeners]) {
          fn(changes, areaName);
        }
      }
    },
    async remove(keys) {
      stats.removeCalls += 1;
      const list = Array.isArray(keys) ? keys : [keys];
      stats.removeCallsLog.push([...list]);
      const changes = {};
      for (const key of list) {
        if (store.has(key)) {
          changes[key] = { oldValue: structuredClone(store.get(key)), newValue: undefined };
          store.delete(key);
        }
      }
      if (Object.keys(changes).length > 0) {
        for (const fn of [...listeners]) {
          fn(changes, areaName);
        }
      }
    },
  };
}

function createNonReentrantLocksMock() {
  const als = new AsyncLocalStorage();
  const tails = new Map();
  let lockRequests = 0;

  return {
    get lockRequests() {
      return lockRequests;
    },
    request(name, optionsOrFn, maybeFn) {
      const fn = typeof optionsOrFn === "function" ? optionsOrFn : maybeFn;
      const held = als.getStore() ?? [];
      if (held.includes(name)) {
        throw new Error(`DEADLOCK DETECTED: Nested lock request for ${name}`);
      }
      lockRequests += 1;
      const previous = tails.get(name) ?? Promise.resolve();
      const execution = previous
        .catch(() => {})
        .then(() => als.run([...held, name], () => fn({ name })));
      const tail = execution.catch(() => {});
      tails.set(name, tail);
      tail.finally(() => {
        if (tails.get(name) === tail) {
          tails.delete(name);
        }
      });
      return execution;
    },
  };
}

function createPopupDomEnv() {
  const elements = new Map();
  const winListeners = new Map();
  const docListeners = new Map();

  function createEl(tagName, id = "") {
    const listeners = new Map();
    const attributes = new Map();
    const children = [];
    let parentNode = null;
    let text = "";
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
      title: "",
      id,
      scrollTop: 0,
      get parentNode() {
        return parentNode;
      },
      set parentNode(p) {
        parentNode = p;
      },
      get className() {
        return className;
      },
      set className(v) {
        className = String(v ?? "");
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
          return (children.find((c) => c.selected) ?? children[0])?.value ?? "";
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
      get textContent() {
        return text;
      },
      set textContent(v) {
        text = String(v ?? "");
      },
      get firstChild() {
        return children[0] ?? null;
      },
      get children() {
        return children;
      },
      setAttribute(k, v) {
        attributes.set(k, String(v));
      },
      getAttribute(k) {
        return attributes.get(k) ?? null;
      },
      appendChild(child) {
        if (child?.isFragment) {
          for (const c of [...child.children]) {
            c.parentNode = el;
            children.push(c);
          }
          child.children.length = 0;
          return child;
        }
        if (child) {
          child.parentNode = el;
          children.push(child);
        }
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
      replaceChildren(...nodes) {
        children.length = 0;
        for (const node of nodes) {
          el.appendChild(node);
        }
      },
      querySelectorAll(selector) {
        const cls = selector.startsWith(".") ? selector.slice(1) : null;
        const out = [];
        const walk = (node) => {
          for (const child of node.children ?? []) {
            if (cls && String(child.className ?? "").split(/\s+/).includes(cls)) {
              out.push(child);
            }
            walk(child);
          }
        };
        walk(el);
        return out;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      click() {
        for (const fn of [...(listeners.get("click") ?? [])]) {
          fn({ target: el, preventDefault() {}, stopPropagation() {} });
        }
      },
      focus() {},
    };
    return el;
  }

  for (const id of POPUP_EL_IDS) {
    const tag = id.endsWith("-select") ? "select" : id.endsWith("-btn") ? "button" : "div";
    elements.set(id, createEl(tag, id));
  }
  elements.get("tab-discharge").setAttribute("role", "tab");
  elements.get("tab-consultation").setAttribute("role", "tab");
  elements.get("panel-discharge").setAttribute("role", "tabpanel");
  elements.get("panel-consultation").setAttribute("role", "tabpanel");

  const doc = {
    visibilityState: "visible",
    getElementById(id) {
      return elements.get(id) ?? null;
    },
    createElement(tagName) {
      return createEl(tagName);
    },
    createDocumentFragment() {
      return {
        isFragment: true,
        children: [],
        appendChild(child) {
          this.children.push(child);
          return child;
        },
      };
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
  };

  const win = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const fn of [...(winListeners.get(event.type) ?? [])]) {
        fn(event);
      }
    },
  };

  return { doc, win, elements };
}

function buildP205PhieuInPayload({
  consultationId,
  l1Assigned = true,
  l1DigitallySigned = false,
  l2Assigned = false,
  lichSuKyId = 3624976,
  l1SignerName = "BS Thư Ký",
  l2SignerName = "PGS Hùng",
  l2SignerId = 5502,
} = {}) {
  const dsChuKy = [];
  if (l1Assigned) {
    dsChuKy.push({
      id: lichSuKyId,
      chuKySo: 1,
      nguoiKyId: 5001,
      tenNguoiKy: l1SignerName,
      trangThai: l1DigitallySigned ? EXTRACT_LEVEL1_DIGITAL_SIGNED_STATE : 10,
      fileSauKy: l1DigitallySigned ? `/files/p205-c1-${consultationId}.pdf` : null,
    });
  }
  if (l2Assigned) {
    dsChuKy.push({
      id: lichSuKyId + 1,
      chuKySo: 2,
      nguoiKyId: l2SignerId,
      tenNguoiKy: l2SignerName,
      trangThai: 50,
      fileSauKy: `/files/p205-c2-${consultationId}.pdf`,
    });
  }
  return {
    code: 0,
    data: [
      {
        ma: "P205",
        maPhieu: "P205",
        maBaoCao: "trich_bien_ban",
        baoCaoId: 41,
        dsSoPhieu: [
          {
            baoCaoId: 41,
            maBaoCao: "trich_bien_ban",
            maPhieu: "P205",
            soPhieu: String(consultationId),
            soCapKy: 2,
            trangThai: l1Assigned ? (l1DigitallySigned ? 50 : 10) : 0,
            lichSuKyId: l1Assigned ? lichSuKyId : null,
            dsChuKy,
          },
        ],
      },
    ],
  };
}

function stripCommentsAndStrings(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, '""');
}

function extractStaticImports(filePath) {
  const source = readFileSync(filePath, "utf8");
  const imports = [];
  const regex = /import\s+(?:[\s\S]*?\s+from\s+)?["'](\.[^"']+)["']/g;
  let m;
  while ((m = regex.exec(source)) !== null) {
    imports.push(resolve(dirname(filePath), m[1]));
  }
  return { source, imports };
}

describe("v5.16 Phase 04: Cross-Origin Clinical Workflow State Sync", () => {
  it("1. verifies D4 scope mapping, shared keys, prototype-safe P205 signed cache, === identity, and popup/ui-helpers invariants", () => {
    assert.equal(HIS_SHARED_WORKFLOW_SCOPE, "vduh-his");
    assert.equal(P205_L2_QUEUE_SCHEMA_VERSION, 2);

    // D4 scope mapping across all 4 Viet Duc origins + canonical scope + custom origins + empty
    assert.equal(resolveHisSharedWorkflowScope(HIS_WEB_ORIGIN), "vduh-his");
    assert.equal(resolveHisSharedWorkflowScope(HIS_API_ORIGIN), "vduh-his");
    assert.equal(resolveHisSharedWorkflowScope(HIS_VDUH_ORIGIN), "vduh-his");
    assert.equal(resolveHisSharedWorkflowScope(HIS_VDUH_API_ORIGIN), "vduh-his");
    assert.equal(
      resolveHisSharedWorkflowScope(`${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/604362`),
      "vduh-his"
    );
    assert.equal(resolveHisSharedWorkflowScope("vduh-his"), "vduh-his");
    assert.equal(resolveHisSharedWorkflowScope(""), "");
    assert.equal(resolveHisSharedWorkflowScope(null), "");
    assert.equal(resolveHisSharedWorkflowScope("ftp://example.com"), "");
    assert.equal(resolveHisSharedWorkflowScope("https://other-his.example.org/path"), "https://other-his.example.org");

    // Key helpers
    assert.equal(uiHelpers.getP205L2QueueStorageKey(HIS_API_ORIGIN), "hisP205L2Queue::vduh-his");
    assert.equal(uiHelpers.getP205L2QueueStorageKey(HIS_VDUH_API_ORIGIN), "hisP205L2Queue::vduh-his");
    assert.equal(uiHelpers.getP205L2QueueStorageKey("https://custom.org"), "hisP205L2Queue::https://custom.org");
    assert.equal(uiHelpers.getP205L2BatchStateStorageKey(HIS_API_ORIGIN), "hisP205L2Batch::vduh-his");
    assert.equal(uiHelpers.getP205L2BatchStateStorageKey(HIS_VDUH_API_ORIGIN), "hisP205L2Batch::vduh-his");
    assert.equal(uiHelpers.getP205SignedCacheStorageKey(HIS_API_ORIGIN), "hisP205SignedCache::vduh-his");
    assert.equal(uiHelpers.getP205SignedCacheStorageKey(HIS_VDUH_API_ORIGIN), "hisP205SignedCache::vduh-his");
    assert.equal(
      uiHelpers.getP205SignedCacheStorageKey("https://custom.org"),
      "hisP205SignedCache::https://custom.org"
    );
    assert.deepEqual(uiHelpers.getLegacyP205L2OriginStorageKeys(), [
      `hisP205L2Queue::${HIS_API_ORIGIN}`,
      `hisP205L2Batch::${HIS_API_ORIGIN}`,
      `hisP205L2Queue::${HIS_VDUH_API_ORIGIN}`,
      `hisP205L2Batch::${HIS_VDUH_API_ORIGIN}`,
    ]);

    // Strict === re-exports on consultation-domain.js
    for (const fnName of [
      "getP205L2QueueStorageKey",
      "getP205L2BatchStateStorageKey",
      "getP205SignedCacheStorageKey",
      "getLegacyP205L2OriginStorageKeys",
      "sanitizeP205SignedCache",
      "upsertP205SignedCache",
      "findLatestP205SignedRecord",
    ]) {
      assert.equal(consultationDomain[fnName], uiHelpers[fnName], `${fnName} must keep strict === identity`);
    }

    // Prototype safety, 14-day TTL, and 200-entry LRU cap in hisP205SignedCache
    const now = 1_797_423_000_000;
    const rawMalicious = JSON.parse(
      `{"__proto__":{"consultationId":"999"},"constructor":{"consultationId":"998"},"101":{"consultationId":"101","patientId":"5001","level1Signed":true,"updatedAt":${now - P205_SIGNED_CACHE_TTL_MS - 1}},"102":{"consultationId":"102","patientId":"5001","level1Signed":true,"signerName":"BS A","updatedAt":${now - 1000}}}`
    );
    const sanitized = uiHelpers.sanitizeP205SignedCache(rawMalicious, now);
    assert.equal(Object.keys(sanitized).length, 1);
    assert.equal(Object.hasOwn(sanitized, "102"), true);
    assert.equal(Object.hasOwn(sanitized, "101"), false);
    assert.equal(({}).consultationId, undefined);

    let cache = {};
    const bulkRecords = [];
    for (let i = 1; i <= P205_SIGNED_CACHE_MAX_ENTRIES + 15; i += 1) {
      bulkRecords.push({
        consultationId: String(1000 + i),
        patientId: "7001",
        level1Signed: true,
        signerName: "BS Bulk",
        updatedAt: now + i,
      });
    }
    cache = uiHelpers.upsertP205SignedCache(cache, bulkRecords, now + 500);
    assert.equal(Object.keys(cache).length, P205_SIGNED_CACHE_MAX_ENTRIES);
    assert.equal(Object.hasOwn(cache, "1001"), false);
    assert.equal(Object.hasOwn(cache, String(1000 + P205_SIGNED_CACHE_MAX_ENTRIES + 15)), true);

    const latestForPatient = uiHelpers.findLatestP205SignedRecord(cache, { patientId: "7001" }, now + 500);
    assert.equal(latestForPatient?.consultationId, String(1000 + P205_SIGNED_CACHE_MAX_ENTRIES + 15));
    assert.equal(uiHelpers.findLatestP205SignedRecord(cache, { consultationId: "999999", patientId: "7001" }, now + 500), null);

    // Static invariants: popup.js <= 6 modules, < 500 KB, zero classList/innerHTML, ui-helpers.js purity
    const popupEntry = resolve(EXTENSION_ROOT, "src/popup/popup.js");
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
    assert.ok(totalBytes < 500 * 1024, `Expected < 500 KB total static source, got ${(totalBytes / 1024).toFixed(2)} KB`);

    const popupCode = stripCommentsAndStrings(readFileSync(popupEntry, "utf8"));
    assert.equal(/\bclassList\b/.test(popupCode), false, "popup.js must not use classList");
    assert.equal(/\binnerHTML\b/.test(popupCode), false, "popup.js must not use innerHTML");

    const uiHelpersPath = resolve(EXTENSION_ROOT, "src/shared/ui-helpers.js");
    const { source: uiSrc, imports: uiDeps } = extractStaticImports(uiHelpersPath);
    const allowedUiDeps = new Set([
      resolve(EXTENSION_ROOT, "src/shared/constants.js"),
      resolve(EXTENSION_ROOT, "src/shared/url-parser.js"),
    ]);
    for (const dep of uiDeps) {
      assert.ok(allowedUiDeps.has(dep), `Disallowed ui-helpers.js import: ${dep}`);
    }
    const uiCode = stripCommentsAndStrings(uiSrc);
    assert.equal(/\bchrome\s*\./.test(uiCode), false);
    assert.equal(/\bwindow\b/.test(uiCode), false);
    assert.equal(/\bdocument\b/.test(uiCode), false);
    assert.equal(/\.toISOString\s*\(/.test(uiCode), false);
  });

  it("2. runs idempotent non-reentrant v1->v2 P205 queue migration with LWW merge, write-failure rollback safety, and restart no-op", async () => {
    const now = 1_797_423_500_000;
    const lanQueueKey = `hisP205L2Queue::${HIS_API_ORIGIN}`;
    const lanBatchKey = `hisP205L2Batch::${HIS_API_ORIGIN}`;
    const vduhQueueKey = `hisP205L2Queue::${HIS_VDUH_API_ORIGIN}`;
    const vduhBatchKey = `hisP205L2Batch::${HIS_VDUH_API_ORIGIN}`;

    const lanItems = [
      { consultationId: "1001", patientId: "501", patientName: "BN Overlap LAN", status: "pending", updatedAt: now - 5000 },
      { consultationId: "1002", patientId: "502", patientName: "BN LAN Only", status: "waiting_l1_digital", updatedAt: now - 3000 },
      { consultationId: "1003", patientId: "503", patientName: "BN Expired", status: "pending", updatedAt: now - P205_L2_QUEUE_TTL_MS - 10 },
    ];
    for (let k = 1; k <= 105; k += 1) {
      lanItems.push({
        consultationId: String(2000 + k),
        patientId: String(8000 + k),
        patientName: `BN Bulk ${k}`,
        status: "pending",
        updatedAt: now - 10_000 + k,
      });
    }
    const vduhItems = [
      { consultationId: "1001", patientId: "501", patientName: "BN Overlap VDUH Newer", status: "error", updatedAt: now - 1000 },
      { consultationId: "1004", patientId: "504", patientName: "BN VDUH Only", status: "pending", updatedAt: now - 500 },
    ];

    const initial = {
      [lanQueueKey]: lanItems,
      [lanBatchKey]: { running: false, total: 1, completed: 1, assignedCount: 1, finishedAt: now - 4000, lastMessage: "LAN old" },
      [vduhQueueKey]: vduhItems,
      [vduhBatchKey]: { running: false, total: 2, completed: 2, assignedCount: 2, finishedAt: now - 500, lastMessage: "VDUH newer" },
    };

    // 2a: Write failure leaves legacy keys intact
    const failingStorage = createTrackedStorage(initial, { failSetOnce: true });
    const locks = createNonReentrantLocksMock();
    const failRes = await getP205L2QueueState({ apiOrigin: HIS_VDUH_API_ORIGIN }, { localStorage: failingStorage, locks, nowMs: now });
    assert.equal(failRes.ok, true);
    assert.equal(failingStorage.stats.removeCalls, 0, "Legacy keys MUST NOT be removed when shared set() fails");
    assert.equal(failingStorage._map.has(lanQueueKey), true);
    assert.equal(failingStorage._map.has(vduhQueueKey), true);
    assert.equal(failingStorage._map.has(STORAGE_KEYS.P205_L2_QUEUE_SCHEMA_VERSION), false);

    // 2b: Successful migration under strict non-reentrant Web Locks
    const storage = createTrackedStorage(initial);
    const migRes = await getP205L2QueueState({ apiOrigin: HIS_VDUH_API_ORIGIN }, { localStorage: storage, locks, nowMs: now });
    assert.equal(migRes.ok, true);
    assert.equal(migRes.data.sharedScope, "vduh-his");
    assert.equal(migRes.data.queue.length, P205_L2_QUEUE_MAX_ENTRIES);
    assert.equal(storage.stats.setCalls, 1, "Migration must execute 1 atomic storage.set()");
    assert.equal(storage.stats.removeCalls, 1, "Migration must execute 1 batched storage.remove()");
    assert.deepEqual(storage.stats.setPayloads[0][STORAGE_KEYS.P205_L2_QUEUE_SCHEMA_VERSION], 2);
    assert.equal(storage._map.has(lanQueueKey), false);
    assert.equal(storage._map.has(vduhQueueKey), false);
    assert.equal(storage._map.has(lanBatchKey), false);
    assert.equal(storage._map.has(vduhBatchKey), false);
    assert.equal(migRes.data.batchState.lastMessage, "VDUH newer");

    const overlap = migRes.data.queue.find((e) => e.consultationId === "1001");
    assert.equal(overlap?.patientName, "BN Overlap VDUH Newer", "LWW must keep newer updatedAt entry");
    assert.equal(migRes.data.queue.some((e) => e.consultationId === "1003"), false, "Expired items pruned");
    assert.equal(migRes.data.queue.some((e) => e.consultationId === "1004"), true, "Newest VDUH item preserved");

    // 2c: Simulated SW restart (new storage wrapper holding migrated data without WeakMap entry) -> idempotent no-op
    const postRestartStorage = createTrackedStorage(Object.fromEntries(storage._map.entries()));
    const restartRes = await getP205L2QueueState(
      { apiOrigin: HIS_API_ORIGIN },
      { localStorage: postRestartStorage, locks, nowMs: now + 1000 }
    );
    assert.equal(restartRes.ok, true);
    assert.equal(restartRes.data.queue.length, P205_L2_QUEUE_MAX_ENTRIES);
    assert.equal(postRestartStorage.stats.setCalls, 0, "Post-restart read must perform 0 writes");
    assert.equal(postRestartStorage.stats.removeCalls, 0, "Post-restart read must perform 0 removes");
  });

  it("3. enforces cross-origin P205 queue visibility, shared batch lock, <=1 write/item, and D5 credential/catalog isolation", async () => {
    const now = 1_797_424_000_000;
    const localStorage = createTrackedStorage({
      [STORAGE_KEYS.P205_L2_QUEUE_SCHEMA_VERSION]: P205_L2_QUEUE_SCHEMA_VERSION,
    });
    const sessionStorage = createTrackedStorage({}, { areaName: "session" });
    const locks = createNonReentrantLocksMock();

    const lanJwt = createFakeJwt({ nhanVienId: 5001, user_name: "bs.lan", full_name: "BS LAN", exp: Math.floor((now + 3_600_000) / 1000) });
    const vduhJwt = createFakeJwt({ nhanVienId: 5002, user_name: "bs.vduh", full_name: "BS VDUH", exp: Math.floor((now + 3_600_000) / 1000) });

    await writeBearerToken(sessionStorage, lanJwt, HIS_API_ORIGIN);

    // Enqueue on LAN
    const addRes = await addP205L2QueueItem(
      {
        nbDotDieuTriId: "604362",
        consultationId: "9001",
        maHoSo: "HS604362",
        patientName: "NGUYEN VAN TEST",
        chairId: 5502,
        chairCode: "VD01244",
        chairName: "Đỗ Mạnh Hùng",
      },
      { apiOrigin: HIS_API_ORIGIN, localStorage, storage: sessionStorage, locks, skipEnrichment: true, nowMs: now }
    );
    assert.equal(addRes.ok, true);
    assert.equal(localStorage._map.get("hisP205L2Queue::vduh-his")?.length, 1);

    // Open VDUH Popup (without VDUH token): shared queue badge is immediately visible, and D5 prevents VDUH batch from using LAN token
    const domNoVduhAuth = createPopupDomEnv();
    const handlerNoVduhAuth = createMessageHandler({
      storage: sessionStorage,
      localStorage,
      locks,
      nowMs: now,
    });
    const popupNoVduhAuth = await initPopupApp({
      doc: domNoVduhAuth.doc,
      win: domNoVduhAuth.win,
      storage: localStorage,
      storageOnChanged: localStorage.onChanged,
      nowDate: new Date(now),
      tabs: {
        query: async () => [
          {
            id: 76,
            url: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/604362/26001/9001`,
          },
        ],
      },
      runtime: {
        sendMessage: makeHandlerSendMessage(handlerNoVduhAuth, {
          origin: HIS_VDUH_ORIGIN,
          url: `${HIS_VDUH_ORIGIN}/`,
          tab: { id: 76 },
        }),
      },
    });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(domNoVduhAuth.elements.get("p205-l2-queue-badge").textContent, "Chờ gán C2: 1");
    domNoVduhAuth.win.dispatchEvent({ type: "pagehide" });

    // D5 check: only LAN has a bearer token, so running batch on VDUH MUST fail cleanly with NO_TOKEN!
    const noTokenVduhBatch = await runP205L2BatchSign(
      { apiOrigin: HIS_VDUH_API_ORIGIN },
      { localStorage, storage: sessionStorage, locks, nowMs: now }
    );
    assert.equal(noTokenVduhBatch.ok, false);
    assert.equal(noTokenVduhBatch.code, "NO_TOKEN");

    // Seed separate VDUH token, verify VDUH Popup shows "Đã lưu DS", and verify VDUH batch locks out LAN mutations + <=1 write/item + isolates tokens & perm catalog
    await writeBearerToken(sessionStorage, vduhJwt, HIS_VDUH_API_ORIGIN);
    assert.equal((await sessionStorage.get(`hisBearerToken::${HIS_API_ORIGIN}`))[`hisBearerToken::${HIS_API_ORIGIN}`], lanJwt);
    assert.equal((await sessionStorage.get(`hisBearerToken::${HIS_VDUH_API_ORIGIN}`))[`hisBearerToken::${HIS_VDUH_API_ORIGIN}`], vduhJwt);

    const domEnv = createPopupDomEnv();
    const handler = createMessageHandler({
      storage: sessionStorage,
      localStorage,
      locks,
      nowMs: now,
      fetchImpl: async (url) => {
        if (String(url).includes("/nb-dot-dieu-tri/phieu-in/")) {
          return makeJsonResponse(buildP205PhieuInPayload({ consultationId: "9001", l1Assigned: true, l1DigitallySigned: true }));
        }
        return makeJsonResponse({ code: 0, data: [] });
      },
    });
    await initPopupApp({
      doc: domEnv.doc,
      win: domEnv.win,
      storage: localStorage,
      storageOnChanged: localStorage.onChanged,
      nowDate: new Date(now),
      tabs: {
        query: async () => [
          {
            id: 77,
            url: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/604362/26001/9001`,
          },
        ],
      },
      runtime: {
        sendMessage: makeHandlerSendMessage(handler, {
          origin: HIS_VDUH_ORIGIN,
          url: `${HIS_VDUH_ORIGIN}/`,
          tab: { id: 77 },
        }),
      },
    });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(domEnv.elements.get("p205-l2-queue-badge").textContent, "Chờ gán C2: 1");
    assert.equal(domEnv.elements.get("consult-extract-enqueue-btn").textContent, "Đã lưu DS");
    assert.equal(domEnv.elements.get("consult-extract-enqueue-btn").disabled, true);
    domEnv.win.dispatchEvent({ type: "pagehide" });

    let releaseSignGate;
    const signGate = new Promise((resolve) => {
      releaseSignGate = resolve;
    });
    let vduhSawToken = null;
    const batchInFlightMap = new Map();
    const setsBeforeBatch = localStorage.stats.setCalls;

    const batchPromise = runP205L2BatchSign(
      { apiOrigin: HIS_VDUH_API_ORIGIN },
      {
        localStorage,
        storage: sessionStorage,
        locks,
        inFlightMap: batchInFlightMap,
        nowMs: now + 100,
        staggerMs: 0,
        fetchImpl: async (url, init = {}) => {
          const authHeader = init?.headers?.Authorization || init?.headers?.authorization;
          if (String(url).startsWith(HIS_VDUH_API_ORIGIN)) {
            vduhSawToken = authHeader;
          }
          if (String(url).includes("dsQuyenKyId=2202")) {
            return makeJsonResponse({ code: 0, data: [{ id: 5502, ma: "VD01244", ten: "Đỗ Mạnh Hùng" }] });
          }
          if (String(url).includes("/phieu-in/")) {
            return makeJsonResponse(buildP205PhieuInPayload({ consultationId: "9001", l1Assigned: true, l1DigitallySigned: true }));
          }
          if (String(url).includes("/trinh-ky")) {
            await signGate;
            return makeEmptyResponse(200);
          }
          return makeJsonResponse({ code: 0, data: {} });
        },
      }
    );

    // Wait until batch is in-flight at /trinh-ky
    await new Promise((r) => setTimeout(r, 20));
    const lanRemoveWhileBusy = await removeP205L2QueueItemFromStorage(
      { consultationId: "9001" },
      { apiOrigin: HIS_API_ORIGIN, localStorage, locks, inFlightMap: batchInFlightMap }
    );
    const lanClearWhileBusy = await clearP205L2Queue(
      {},
      { apiOrigin: HIS_API_ORIGIN, localStorage, locks, inFlightMap: batchInFlightMap }
    );
    assert.equal(lanRemoveWhileBusy.ok, false);
    assert.equal(lanRemoveWhileBusy.code, "BATCH_IN_PROGRESS");
    assert.equal(lanClearWhileBusy.ok, false);
    assert.equal(lanClearWhileBusy.code, "BATCH_IN_PROGRESS");

    releaseSignGate();
    const batchRes = await batchPromise;
    assert.equal(batchRes.ok, true);
    assert.equal(batchRes.data.assignedCount, 1);
    assert.equal(vduhSawToken, `Bearer ${vduhJwt}`);
    assert.equal(sessionStorage._map.has(`hisPermCatalog::${HIS_VDUH_API_ORIGIN}::2202`), true);
    assert.equal(sessionStorage._map.has(`hisPermCatalog::${HIS_API_ORIGIN}::2202`), false);

    // Total writes for 1 item: 1 initial running batch write + <=1 per-item write (queue+batch+signedCache) + 1 final batch write = 3
    const batchSets = localStorage.stats.setCalls - setsBeforeBatch;
    assert.ok(batchSets <= 3, `Expected <= 3 total storage.set calls for 1-item batch, got ${batchSets}`);
    assert.equal(localStorage._map.get("hisP205SignedCache::vduh-his")?.["9001"]?.level2Signed, true);
  });

  it("4. remembers P205 signed status across origins before/without auth and overwrites with Server Truth + reconciles stale queue", async () => {
    const now = 1_797_425_000_000;
    const localStorage = createTrackedStorage({
      [STORAGE_KEYS.P205_L2_QUEUE_SCHEMA_VERSION]: P205_L2_QUEUE_SCHEMA_VERSION,
    });
    const sessionStorage = createTrackedStorage({}, { areaName: "session" });
    const locks = createNonReentrantLocksMock();

    const lanJwt = createFakeJwt({ nhanVienId: 5001, user_name: "bs.thuky.lan", full_name: "BS Thư Ký LAN", exp: Math.floor((now + 3_600_000) / 1000) });
    const vduhJwt = createFakeJwt({ nhanVienId: 5002, user_name: "bs.vduh", full_name: "BS VDUH", exp: Math.floor((now + 3_600_000) / 1000) });
    await writeBearerToken(sessionStorage, lanJwt, HIS_API_ORIGIN);

    // Sign L1 on LAN -> populates hisP205SignedCache::vduh-his AND queues 9100 in hisP205L2Queue::vduh-his
    let lanSignedOnServer = false;
    const signRes = await signConsultationExtract(
      { nbDotDieuTriId: "605000", consultationId: "9100" },
      {
        apiOrigin: HIS_API_ORIGIN,
        webOrigin: HIS_WEB_ORIGIN,
        localStorage,
        storage: sessionStorage,
        locks,
        nowMs: now,
        fetchImpl: async (url) => {
          if (String(url).includes("/phieu-in/")) {
            return makeJsonResponse(
              buildP205PhieuInPayload({
                consultationId: "9100",
                l1Assigned: lanSignedOnServer,
                l1DigitallySigned: false,
                l1SignerName: "BS Thư Ký LAN",
              })
            );
          }
          if (String(url).includes("/trich-bien-ban")) {
            return makeJsonResponse({ code: 0, data: [{ id: 88001, maHoSo: "HS605000", tenNb: "BN C1 LAN" }] });
          }
          if (String(url).includes("/trinh-ky")) {
            lanSignedOnServer = true;
            return makeEmptyResponse(200);
          }
          return makeJsonResponse({ code: 0, data: {} });
        },
      }
    );
    assert.equal(signRes.ok, true);
    const cachedAfterL1 = localStorage._map.get("hisP205SignedCache::vduh-his")?.["9100"];
    assert.equal(cachedAfterL1?.level1Signed, true);
    assert.equal(cachedAfterL1?.level2Signed, false);
    assert.equal(localStorage._map.get("hisP205L2Queue::vduh-his")?.some((e) => e.consultationId === "9100"), true);

    // Re-running GET_CONSULTATION_STATUS with identical L1 status should skip redundant signed-cache write
    const setsBeforeNoOpStatus = localStorage.stats.setCalls;
    await getConsultationExtractStatus(
      { nbDotDieuTriId: "605000", consultationId: "9100" },
      {
        apiOrigin: HIS_API_ORIGIN,
        localStorage,
        storage: sessionStorage,
        locks,
        nowMs: now + 500,
        fetchImpl: async () =>
          makeJsonResponse(
            buildP205PhieuInPayload({
              consultationId: "9100",
              l1Assigned: true,
              l1DigitallySigned: false,
              l1SignerName: "BS Thư Ký LAN",
            })
          ),
      }
    );
    assert.equal(localStorage.stats.setCalls, setsBeforeNoOpStatus, "Unchanged status must skip redundant cache write");

    // 4a: Open VDUH Popup WITHOUT VDUH auth token -> remembered C1 status is displayed immediately!
    const domNoAuth = createPopupDomEnv();
    const handlerNoAuth = createMessageHandler({ storage: sessionStorage, localStorage, locks, nowMs: now + 1000 });
    const popupNoAuth = await initPopupApp({
      doc: domNoAuth.doc,
      win: domNoAuth.win,
      storage: localStorage,
      storageOnChanged: localStorage.onChanged,
      nowDate: new Date(now + 1000),
      tabs: {
        query: async () => [
          {
            id: 81,
            url: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/605000/26002/9100`,
          },
        ],
      },
      runtime: {
        sendMessage: makeHandlerSendMessage(handlerNoAuth, {
          origin: HIS_VDUH_ORIGIN,
          url: `${HIS_VDUH_ORIGIN}/`,
          tab: { id: 81 },
        }),
      },
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(domNoAuth.elements.get("consult-extract-badge").textContent, "Đã ký C1 (đã nhớ)");
    assert.match(domNoAuth.elements.get("consult-extract-info").textContent, /BS Thư Ký LAN/);
    domNoAuth.win.dispatchEvent({ type: "pagehide" });

    // 4b: Open VDUH Popup WITH VDUH auth token and slow GET_CONSULTATION_STATUS ->
    // shows remembered C1 while loading, then Server Truth (level2Signed: true) overwrites cache, reconciles queue, and updates UI!
    await writeBearerToken(sessionStorage, vduhJwt, HIS_VDUH_API_ORIGIN);
    let releaseServerTruth;
    const serverTruthGate = new Promise((resolve) => {
      releaseServerTruth = resolve;
    });
    const domWithAuth = createPopupDomEnv();
    const handlerWithAuth = createMessageHandler({
      storage: sessionStorage,
      localStorage,
      locks,
      nowMs: now + 1500,
      fetchImpl: async (url) => {
        if (String(url).includes("/phieu-in/")) {
          await serverTruthGate;
          return makeJsonResponse(
            buildP205PhieuInPayload({
              consultationId: "9100",
              l1Assigned: true,
              l1DigitallySigned: true,
              l2Assigned: true,
              l1SignerName: "BS Thư Ký LAN",
              l2SignerName: "PGS Hùng Server Truth",
            })
          );
        }
        return makeJsonResponse({ code: 0, data: [] });
      },
    });

    const initPromise = initPopupApp({
      doc: domWithAuth.doc,
      win: domWithAuth.win,
      storage: localStorage,
      storageOnChanged: localStorage.onChanged,
      nowDate: new Date(now + 1500),
      tabs: {
        query: async () => [
          {
            id: 82,
            url: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/605000/26002/9100`,
          },
        ],
      },
      runtime: {
        sendMessage: makeHandlerSendMessage(handlerWithAuth, {
          origin: HIS_VDUH_ORIGIN,
          url: `${HIS_VDUH_ORIGIN}/`,
          tab: { id: 82 },
        }),
      },
    });

    await new Promise((r) => setTimeout(r, 25));
    assert.equal(domWithAuth.elements.get("consult-extract-badge").textContent, "Đã ký C1 (đã nhớ)");
    assert.match(domWithAuth.elements.get("consult-extract-info").textContent, /đang kiểm tra lại trên HIS/);

    releaseServerTruth();
    const popupWithAuth = await initPromise;
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(domWithAuth.elements.get("consult-extract-badge").textContent, "Đã gán ký");
    assert.equal(localStorage._map.get("hisP205SignedCache::vduh-his")?.["9100"]?.level2Signed, true);
    assert.equal(
      localStorage._map.get("hisP205SignedCache::vduh-his")?.["9100"]?.level2SignerName,
      "PGS Hùng Server Truth"
    );
    assert.equal(
      localStorage._map.get("hisP205L2Queue::vduh-his")?.some((e) => e.consultationId === "9100"),
      false,
      "Server Truth confirming level2Signed=true must reconcile/remove stale entry from shared queue"
    );
    domWithAuth.win.dispatchEvent({ type: "pagehide" });
  });

  it("5. unifies Pre-op session state, cross-origin PREOP_PIPELINE_UPDATED sync, shared preopInFlight lock, and 24h TTL / LRU-100 pruning", async () => {
    const now = 1_797_426_000_000;
    const lanSessionKey = buildPreopSessionKey(HIS_API_ORIGIN, "606001", 5001);
    const vduhSessionKey = buildPreopSessionKey(HIS_VDUH_API_ORIGIN, "606001", 5001);
    assert.equal(lanSessionKey, "hisPreopPipeline::vduh-his::606001::5001");
    assert.equal(vduhSessionKey, lanSessionKey);
    assert.equal(
      buildPreopSessionKey("https://custom.his.org", "606001", 5001),
      "hisPreopPipeline::https://custom.his.org::606001::5001"
    );

    const sessionStorage = createTrackedStorage({}, { areaName: "session" });
    const localStorage = createTrackedStorage({});
    const lanJwt = createFakeJwt({ nhanVienId: 5001, user_name: "bs.preop", full_name: "BS Preop", exp: Math.floor((now + 3_600_000) / 1000) });
    const vduhJwt = createFakeJwt({ nhanVienId: 5001, user_name: "bs.preop", full_name: "BS Preop", exp: Math.floor((now + 3_600_000) / 1000) });
    await writeBearerToken(sessionStorage, lanJwt, HIS_API_ORIGIN);
    await writeBearerToken(sessionStorage, vduhJwt, HIS_VDUH_API_ORIGIN);

    let p088Signed = false;
    let deptHeadAgreed = false;
    const preopFetch = async (url, init = {}) => {
      const u = String(url);
      const method = (init.method || "GET").toUpperCase();
      if (u.includes("/nb-dot-dieu-tri/noi-tru/")) {
        return makeJsonResponse({ code: 0, data: { id: 606001, khoaId: 180, khoaNbId: 180, dsCdChinhId: [101], dsCdChinh: [{ id: 101, ma: "M51.1", ten: "Thoát vị đĩa đệm" }] } });
      }
      if (u.includes("/nb-to-dieu-tri/tong-hop")) {
        return makeJsonResponse({ code: 0, data: [{ id: 777001, cdChinh: "M51.1 - Thoát vị đĩa đệm", dsCdChinhId: [101] }] });
      }
      if (u.includes("/nb-to-dieu-tri/ton-tai-to-dieu-tri")) {
        return makeJsonResponse({ code: 0, data: false });
      }
      if (u.includes("/dm-chi-so-song")) {
        return makeJsonResponse({ code: 0, data: [] });
      }
      if (u.includes("/nb-to-dieu-tri/to-dieu-tri/")) {
        return makeJsonResponse({
          code: 0,
          data: {
            dsToDieuTri: [{
              id: 888999,
              yKienTruongKhoa: deptHeadAgreed ? "Đồng ý" : null,
              dsCdChinh: [{ id: 101, ma: "M51.1", ten: "Thoát vị đĩa đệm" }],
              dsCdChinhId: [101],
              dsThuoc: [{ id: 7001, dichVuId: 46074, sttHienThi: 1, thuocChiDinhNgoai: false }],
            }],
          },
        });
      }
      if (u.includes("/nb-to-dieu-tri/888999") && method === "PATCH") {
        deptHeadAgreed = true;
        return makeJsonResponse({ code: 0, data: { id: 888999, yKienTruongKhoa: "Đồng ý" } });
      }
      if (u.includes("/nb-to-dieu-tri") && method === "PATCH") {
        return makeJsonResponse({ code: 0, data: [{ id: 888999, yKienTruongKhoa: "Đồng ý", trangThai: 10 }] });
      }
      if (u.includes("/nb-to-dieu-tri") && method === "POST") {
        return makeJsonResponse({ code: 0, data: { id: 888999, thoiGianYLenh: "2026-12-16 09:00:00" } });
      }
      if (u.includes("/kho-thiet-lap-chon-kho/theo-tai-khoan")) {
        return makeJsonResponse({ code: 0, data: [{ id: 402, ma: "KL", ten: "Kho lẻ" }] });
      }
      if (u.includes("/kho-ton-kho/tong-hop")) {
        return makeJsonResponse({
          code: 0,
          data: [{ dichVuId: 46074, ma: "26.11021.1", ten: "Seduxen - 5mg", loaiDichVu: 90, loaiDonThuoc: 30, soLuongKhaDung: 50, soLuongChiDinh: 2, soLuong1Lan: 2, soLan1Ngay: 1, soNgay: 1 }],
        });
      }
      if (u.includes("/nb-dv-thuoc/tong-hop")) {
        return makeJsonResponse({ code: 0, data: [] });
      }
      if (u.includes("/nb-dv-thuoc/tinh-tien") || u.includes("/nb-dv-thuoc/tuong-tac-thuoc")) {
        const body = init.body ? JSON.parse(init.body) : [];
        return makeJsonResponse({ code: 0, data: body.map(() => ({ code: 0, nbDichVu: { dichVuId: 46074 } })) });
      }
      if (u.includes("/nb-dv-thuoc") && method === "POST") {
        return makeJsonResponse({ code: 0, data: [{ code: 0, id: 7001 }] });
      }
      if (u.includes("/nb-dich-vu/stt-hien-thi")) {
        return makeJsonResponse({ code: 0, data: [] });
      }
      if (u.includes("/dm-nhan-vien-quyen-ky/nhan-vien")) {
        return makeJsonResponse({ code: 0, data: [{ id: 5001, ma: "BS5001", ten: "BS Preop" }] });
      }
      if (u.includes("/nb-dot-dieu-tri/phieu-in/")) {
        return makeJsonResponse({
          code: 0,
          data: [{
            maBaoCao: "EMR_BA077",
            maPhieu: "P088",
            baoCaoId: 369,
            dsSoPhieu: [{
              soPhieu: "888999",
              trangThai: p088Signed ? 10 : 0,
              soCapKy: 1,
              dsChuKy: p088Signed ? [{ chuKySo: 1, nguoiKyId: 5001, trangThai: 10 }] : [],
            }],
          }],
        });
      }
      if (u.includes("/nv-lich-su-ky/trinh-ky") && method === "POST") {
        p088Signed = true;
        return makeJsonResponse({ code: 0, data: { id: 9901 } });
      }
      return makeJsonResponse({ code: 0, data: [] });
    };

    const runtimeBroadcasts = [];
    const mockRuntime = {
      sendMessage(msg) {
        runtimeBroadcasts.push(msg);
        return Promise.resolve();
      },
    };

    // Step 1 on LAN -> CARE_CREATED
    const careRes = await runPreopCareLevel2(
      { nbDotDieuTriId: "606001", dateOffset: 0 },
      { apiOrigin: HIS_API_ORIGIN, webOrigin: HIS_WEB_ORIGIN, storage: sessionStorage, settingsStorage: localStorage, runtime: mockRuntime, fetchImpl: preopFetch, nowMs: now }
    );
    assert.equal(careRes.ok, true);
    assert.equal(careRes.pipelineState.stage, PREOP_STAGES.CARE_CREATED);
    assert.equal(runtimeBroadcasts.at(-1)?.sharedScope, "vduh-his");

    // Step 2 check & COMPLETED via runPreopMedicine on VDUH
    const vduhGetState = await getPreopPipelineState(
      { nbDotDieuTriId: "606001" },
      { apiOrigin: HIS_VDUH_API_ORIGIN, storage: sessionStorage, nowMs: now + 500 }
    );
    assert.equal(vduhGetState.ok, true);
    assert.equal(vduhGetState.pipelineState.stage, PREOP_STAGES.CARE_CREATED);
    assert.equal(vduhGetState.pipelineState.toDieuTriId, 888999);

    const medRes = await runPreopMedicine(
      { nbDotDieuTriId: "606001" },
      { apiOrigin: HIS_VDUH_API_ORIGIN, webOrigin: HIS_VDUH_ORIGIN, storage: sessionStorage, settingsStorage: localStorage, runtime: mockRuntime, fetchImpl: preopFetch, nowMs: now + 1000 }
    );
    assert.equal(medRes.ok, true, medRes.message);
    assert.equal(medRes.pipelineState.stage, PREOP_STAGES.COMPLETED);

    // Cross-origin PREOP_PIPELINE_UPDATED broadcast emitted from LAN updates VDUH Popup UI (ignoring other patients/custom scopes)
    const domEnv = createPopupDomEnv();
    const runtimeListeners = new Set();
    const popupApi = await initPopupApp({
      doc: domEnv.doc,
      win: domEnv.win,
      storage: localStorage,
      storageOnChanged: localStorage.onChanged,
      nowDate: new Date(now + 1000),
      tabs: {
        query: async () => [
          { id: 91, url: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/606001` },
        ],
      },
      runtime: {
        onMessage: {
          addListener(fn) {
            runtimeListeners.add(fn);
          },
          removeListener(fn) {
            runtimeListeners.delete(fn);
          },
        },
        sendMessage: (msg, cb) => {
          const payload =
            msg.type === MESSAGE_TYPES.GET_AUTH_STATUS
              ? { ok: true, hasToken: true, webOrigin: HIS_VDUH_ORIGIN, signer: { nhanVienId: 5001, isExpired: false } }
              : msg.type === MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE
                ? { ok: true, pipelineState: careRes.pipelineState }
                : { ok: true, data: {} };
          if (typeof cb === "function") {
            cb(payload);
            return;
          }
          return Promise.resolve(payload);
        },
      },
    });

    // Ignored: custom origin
    for (const fn of runtimeListeners) {
      fn({
        type: MESSAGE_TYPES.PREOP_PIPELINE_UPDATED,
        apiOrigin: "https://other.org",
        sharedScope: "https://other.org",
        patientId: "606001",
        signerNhanVienId: 5001,
        pipelineState: medRes.pipelineState,
      });
    }
    assert.notEqual(domEnv.elements.get("preop-stage-badge").textContent, "Đã xong 2 bước CBM");

    // Accepted: LAN origin / sharedScope "vduh-his"
    for (const fn of runtimeListeners) {
      fn({
        type: MESSAGE_TYPES.PREOP_PIPELINE_UPDATED,
        apiOrigin: HIS_API_ORIGIN,
        sharedScope: "vduh-his",
        patientId: "606001",
        signerNhanVienId: 5001,
        pipelineState: medRes.pipelineState,
      });
    }
    assert.equal(domEnv.elements.get("preop-stage-badge").textContent, "Đã xong 2 bước CBM");
    domEnv.win.dispatchEvent({ type: "pagehide" });

    // Shared defaultInFlightMap lock across LAN + VDUH
    let releasePreopGate;
    const preopGate = new Promise((r) => {
      releasePreopGate = r;
    });
    const sharedPreopMap = new Map();
    const slowLanCare = runPreopCareLevel2(
      { nbDotDieuTriId: "606002", dateOffset: 0 },
      {
        apiOrigin: HIS_API_ORIGIN,
        storage: sessionStorage,
        settingsStorage: localStorage,
        inFlightMap: sharedPreopMap,
        nowMs: now,
        fetchImpl: async (url, init) => {
          if (String(url).includes("/nb-dot-dieu-tri/noi-tru/")) {
            await preopGate;
          }
          return preopFetch(url, init);
        },
      }
    );
    const concurrentVduhCare = await runPreopCareLevel2(
      { nbDotDieuTriId: "606002", dateOffset: 0 },
      {
        apiOrigin: HIS_VDUH_API_ORIGIN,
        storage: sessionStorage,
        settingsStorage: localStorage,
        inFlightMap: sharedPreopMap,
        nowMs: now,
        fetchImpl: preopFetch,
      }
    );
    assert.equal(concurrentVduhCare.ok, false);
    assert.equal(concurrentVduhCare.code, "OPERATION_IN_PROGRESS");
    releasePreopGate();
    await slowLanCare;

    // 24h TTL and LRU-100 pruning still hold under sharedScope
    const pruneMap = {
      "hisPreopPipeline::vduh-his::expired::5001": { updatedAt: now - PREOP_SESSION_TTL_MS - 1 },
    };
    for (let i = 1; i <= PREOP_SESSION_MAX_ENTRIES + 5; i += 1) {
      pruneMap[`hisPreopPipeline::vduh-his::${i}::5001`] = { updatedAt: now - 10_000 + i };
    }
    const toPrune = selectPreopSessionKeysToPrune(pruneMap, {
      apiOrigin: HIS_VDUH_API_ORIGIN,
      currentKey: `hisPreopPipeline::vduh-his::${PREOP_SESSION_MAX_ENTRIES + 5}::5001`,
      nowMs: now,
    });
    assert.ok(toPrune.includes("hisPreopPipeline::vduh-his::expired::5001"));
    assert.equal(toPrune.length, 6);
  });
});
