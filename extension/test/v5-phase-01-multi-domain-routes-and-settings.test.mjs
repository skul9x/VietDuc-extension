import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_CONSULTATION_STAFF,
  DEFAULT_DISCHARGE_SETTINGS,
  DEFAULT_DOCTOR,
  EXTRACT_FORM_CODE,
  EXTRACT_PHIEU_IN_QUERY,
  EXTRACT_REPORT_CODE,
  EXTRACT_REPORT_ID,
  HIS_ALLOWED_API_ORIGINS,
  HIS_ALLOWED_WEB_ORIGINS,
  HIS_API_ORIGIN,
  HIS_ORIGIN_PAIRS,
  HIS_VDUG_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  MUC_B_EXCLUDED_FORM_CODE,
  MUC_B_FORM_CODE,
  MUC_B_PHIEU_IN_QUERY,
  MUC_B_REPORT_CODE,
  MUC_B_REPORT_ID,
  PHIEU_IN_QUERY,
  STAFF_DIRECTORY_QUERY,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import {
  extractPatientIdFromUrl,
  isAllowedHisOrigin,
  parseHisRoute,
  resolveHisOriginContext,
} from "../src/shared/url-parser.js";
import { observeSpaRouteChanges } from "../src/content/spa-router.js";
import {
  loadDischargeSettings,
  observeDischargeSettings,
  sanitizeDischargeSettings,
  saveDischargeSettings,
  updateDischargeSettings,
} from "../src/shared/discharge-settings.js";
import {
  captureBearerFromHeaders,
  clearBearerToken,
  createMessageHandler,
  fetchLatestSurgery,
  fetchStaffDirectory,
  getBearerTokenStorageKey,
  getTokenCapturedAtStorageKey,
  isAuthorizedSender,
  readBearerToken,
  resolveRequestOrigins,
  writeBearerToken,
} from "../src/background/his-api-service.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");

function createMemoryStorage(areaName = "session", initial = {}) {
  const store = new Map(Object.entries(initial));
  const listeners = new Set();
  let setCalls = 0;
  let removeCalls = 0;

  const storageOnChanged = {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
    emit(changes, area) {
      for (const fn of listeners) {
        fn(changes, area);
      }
    },
  };

  const storage = {
    get setCalls() {
      return setCalls;
    },
    get removeCalls() {
      return removeCalls;
    },
    async get(keys) {
      if (keys == null) {
        return Object.fromEntries(store.entries());
      }
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (store.has(k)) {
          out[k] = store.get(k);
        }
      }
      return out;
    },
    async set(items) {
      setCalls += 1;
      const changes = {};
      for (const [k, v] of Object.entries(items ?? {})) {
        const oldValue = store.has(k) ? store.get(k) : undefined;
        store.set(k, v);
        changes[k] = { oldValue, newValue: v };
      }
      if (Object.keys(changes).length > 0) {
        storageOnChanged.emit(changes, areaName);
      }
    },
    async remove(keys) {
      removeCalls += 1;
      const list = Array.isArray(keys) ? keys : [keys];
      const changes = {};
      for (const k of list) {
        if (store.has(k)) {
          changes[k] = { oldValue: store.get(k), newValue: undefined };
          store.delete(k);
        }
      }
      if (Object.keys(changes).length > 0) {
        storageOnChanged.emit(changes, areaName);
      }
    },
    snapshot() {
      return Object.fromEntries(store.entries());
    },
  };

  return { storage, storageOnChanged, store };
}

function makeFakeJwt(payload) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.sig`;
}

function createStubWindow(initialHref) {
  const winListeners = new Map();
  const navListeners = new Map();
  return {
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
}

describe("v5 Phase 01: Multi-Domain Manifest, Constants & Service Worker Registration", () => {
  it("declares least-privilege dual-origin host_permissions, content_scripts, and web_accessible_resources", async () => {
    const manifest = JSON.parse(
      readFileSync(resolve(EXTENSION_ROOT, "manifest.json"), "utf8")
    );

    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, [
      "activeTab",
      "storage",
      "webRequest",
      "clipboardWrite",
    ]);
    assert.ok(!manifest.permissions.includes("tabs"));

    assert.deepEqual(manifest.host_permissions, [
      "http://10.212.1.100:2320/*",
      "http://10.212.1.100:2301/*",
      "https://his.vdug.org/*",
    ]);
    for (const forbidden of ["<all_urls>", "http://*/*", "https://*/*"]) {
      assert.ok(!manifest.host_permissions.includes(forbidden));
    }

    assert.deepEqual(manifest.content_scripts?.[0]?.matches, [
      "http://10.212.1.100:2320/*",
      "https://his.vdug.org/*",
    ]);
    assert.deepEqual(manifest.web_accessible_resources?.[0]?.matches, [
      "http://10.212.1.100:2320/*",
      "https://his.vdug.org/*",
    ]);

    assert.equal(HIS_WEB_ORIGIN, "http://10.212.1.100:2320");
    assert.equal(HIS_API_ORIGIN, "http://10.212.1.100:2301");
    assert.equal(HIS_VDUG_ORIGIN, "https://his.vdug.org");
    assert.equal(HIS_ORIGIN_PAIRS.length, 2);
    assert.equal(HIS_ALLOWED_WEB_ORIGINS.has(HIS_WEB_ORIGIN), true);
    assert.equal(HIS_ALLOWED_WEB_ORIGINS.has(HIS_VDUG_ORIGIN), true);
    assert.equal(HIS_ALLOWED_API_ORIGINS.has(HIS_API_ORIGIN), true);
    assert.equal(HIS_ALLOWED_API_ORIGINS.has(HIS_VDUG_ORIGIN), true);

    assert.equal(PHIEU_IN_QUERY, "maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=200");
    assert.equal(MUC_B_PHIEU_IN_QUERY, "maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201");
    assert.equal(MUC_B_FORM_CODE, "P116");
    assert.equal(MUC_B_REPORT_CODE, "EMR_BA002.2");
    assert.equal(MUC_B_REPORT_ID, 493);
    assert.equal(MUC_B_EXCLUDED_FORM_CODE, "P126");
    assert.equal(EXTRACT_FORM_CODE, "P205");
    assert.equal(EXTRACT_REPORT_CODE, "trich_bien_ban");
    assert.equal(EXTRACT_REPORT_ID, 41);
    assert.equal(EXTRACT_PHIEU_IN_QUERY, "maManHinh=023&maViTri=02301");
    assert.equal(STORAGE_KEYS.BEARER_TOKEN, "bearerToken");
    assert.equal(STORAGE_KEYS.TOKEN_CAPTURED_AT, "tokenCapturedAt");
    assert.equal(STORAGE_KEYS.BEARER_TOKEN_ORIGIN_PREFIX, "hisBearerToken::");
    assert.equal(STORAGE_KEYS.TOKEN_CAPTURED_AT_ORIGIN_PREFIX, "hisTokenCapturedAt::");
    assert.equal(MESSAGE_TYPES.GET_CONSULTATION_CONTEXT, "GET_CONSULTATION_CONTEXT");
    assert.equal(MESSAGE_TYPES.GET_CONSULTATION_STATUS, "GET_CONSULTATION_STATUS");
    assert.equal(MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT, "SIGN_CONSULTATION_EXTRACT");
    assert.equal(MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT, "RESOLVE_CONSULTATION_PATIENT");
    assert.equal(
      MESSAGE_TYPES.RUN_CONSULTATION_AUTOFILL_FROM_POPUP,
      "RUN_CONSULTATION_AUTOFILL_FROM_POPUP"
    );

    // Verify service-worker.js registers onSendHeaders with both API origins & extraHeaders
    const capturedAddCalls = [];
    const origAdd = globalThis.chrome.webRequest.onSendHeaders.addListener;
    globalThis.chrome.webRequest.onSendHeaders.addListener = (fn, filter, extraInfo) => {
      capturedAddCalls.push({ fn, filter, extraInfo });
      origAdd.call(globalThis.chrome.webRequest.onSendHeaders, fn, filter, extraInfo);
    };
    try {
      await import(`../src/background/service-worker.js?test=${Date.now()}`);
    } finally {
      globalThis.chrome.webRequest.onSendHeaders.addListener = origAdd;
    }

    assert.equal(capturedAddCalls.length, 1);
    assert.deepEqual(capturedAddCalls[0].filter, {
      urls: ["http://10.212.1.100:2301/api/*", "https://his.vdug.org/api/*"],
      types: ["xmlhttprequest"],
    });
    assert.deepEqual(capturedAddCalls[0].extraInfo, ["requestHeaders", "extraHeaders"]);
  });
});

describe("v5 Phase 01: Origin Resolver & Multi-Domain Route Parser", () => {
  it("resolves allowed origins and parses patient, consultation create, and consultation detail routes", () => {
    assert.deepEqual(resolveHisOriginContext("http://10.212.1.100:2320/login"), {
      id: "lan",
      webOrigin: "http://10.212.1.100:2320",
      apiOrigin: "http://10.212.1.100:2301",
    });
    assert.deepEqual(resolveHisOriginContext("http://10.212.1.100:2301/api/his/v1/x"), {
      id: "lan",
      webOrigin: "http://10.212.1.100:2320",
      apiOrigin: "http://10.212.1.100:2301",
    });
    assert.deepEqual(resolveHisOriginContext("https://his.vdug.org"), {
      id: "vdug",
      webOrigin: "https://his.vdug.org",
      apiOrigin: "https://his.vdug.org",
    });
    assert.equal(resolveHisOriginContext("https://his.vdug.org.evil.com"), null);
    assert.equal(resolveHisOriginContext("http://user:pass@10.212.1.100:2320"), null);
    assert.equal(resolveHisOriginContext("not-a-url"), null);

    assert.equal(isAllowedHisOrigin("http://10.212.1.100:2320"), true);
    assert.equal(isAllowedHisOrigin("https://his.vdug.org/foo"), true);
    assert.equal(isAllowedHisOrigin("http://10.212.1.100:2301"), false);
    assert.equal(isAllowedHisOrigin("http://10.212.1.100:2301", { allowApiOrigins: true }), true);
    assert.equal(isAllowedHisOrigin("https://evil.example.com"), false);

    // 1. LAN patient detail + trailing slash
    assert.deepEqual(
      parseHisRoute("http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722/"),
      {
        webOrigin: "http://10.212.1.100:2320",
        apiOrigin: "http://10.212.1.100:2301",
        routeType: "patient_detail",
        patientId: "587722",
        consultationId: null,
      }
    );

    // 2. his.vdug.org patient detail
    assert.deepEqual(
      parseHisRoute("https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722?tab=1"),
      {
        webOrigin: "https://his.vdug.org",
        apiOrigin: "https://his.vdug.org",
        routeType: "patient_detail",
        patientId: "587722",
        consultationId: null,
      }
    );

    // 2b. Trailing numeric maHoSo segment (e.g. /594441/2612011190) on LAN & his.vdug.org
    assert.deepEqual(
      parseHisRoute(
        "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594441/2612011190"
      ),
      {
        webOrigin: "http://10.212.1.100:2320",
        apiOrigin: "http://10.212.1.100:2301",
        routeType: "patient_detail",
        patientId: "594441",
        consultationId: null,
      }
    );
    assert.deepEqual(
      parseHisRoute(
        "https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594441/2612011190/?tab=0"
      ),
      {
        webOrigin: "https://his.vdug.org",
        apiOrigin: "https://his.vdug.org",
        routeType: "patient_detail",
        patientId: "594441",
        consultationId: null,
      }
    );
    assert.equal(
      extractPatientIdFromUrl(
        "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594441/2612011190"
      ),
      "594441"
    );

    // 3. Consultation create with ?nbDotDieuTriId=587722
    assert.deepEqual(
      parseHisRoute(
        "https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=587722"
      ),
      {
        webOrigin: "https://his.vdug.org",
        apiOrigin: "https://his.vdug.org",
        routeType: "consultation_create",
        patientId: "587722",
        consultationId: null,
      }
    );
    assert.equal(
      parseHisRoute(
        "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi/?nbDotDieuTriId=abc"
      ).patientId,
      null
    );
    assert.equal(
      parseHisRoute(
        "https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=0"
      ).patientId,
      null
    );
    assert.deepEqual(
      parseHisRoute(
        "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi/594441/2612011190"
      ),
      {
        webOrigin: "http://10.212.1.100:2320",
        apiOrigin: "http://10.212.1.100:2301",
        routeType: "consultation_create",
        patientId: "594441",
        consultationId: null,
      }
    );
    assert.deepEqual(
      parseHisRoute(
        "https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi/594441"
      ),
      {
        webOrigin: "https://his.vdug.org",
        apiOrigin: "https://his.vdug.org",
        routeType: "consultation_create",
        patientId: "594441",
        consultationId: null,
      }
    );

    // 4. Consultation detail: legacy 1-segment + updated 3-segment ({nbDotDieuTriId}/{maHoSo}/{bienBanHoiChanId})
    assert.deepEqual(
      parseHisRoute(
        "https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/134593"
      ),
      {
        webOrigin: "https://his.vdug.org",
        apiOrigin: "https://his.vdug.org",
        routeType: "consultation_detail",
        patientId: null,
        consultationId: "134593",
      }
    );
    assert.deepEqual(
      parseHisRoute(
        "https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/134593/?nbDotDieuTriId=587722"
      ),
      {
        webOrigin: "https://his.vdug.org",
        apiOrigin: "https://his.vdug.org",
        routeType: "consultation_detail",
        patientId: "587722",
        consultationId: "134593",
      }
    );
    assert.deepEqual(
      parseHisRoute(
        "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/594441/2612011190/135169"
      ),
      {
        webOrigin: "http://10.212.1.100:2320",
        apiOrigin: "http://10.212.1.100:2301",
        routeType: "consultation_detail",
        patientId: "594441",
        consultationId: "135169",
      }
    );
    assert.deepEqual(
      parseHisRoute(
        "https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/594441/2612011190/135169/"
      ),
      {
        webOrigin: "https://his.vdug.org",
        apiOrigin: "https://his.vdug.org",
        routeType: "consultation_detail",
        patientId: "594441",
        consultationId: "135169",
      }
    );
    assert.equal(
      extractPatientIdFromUrl(
        "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/594441/2612011190/135169"
      ),
      "594441"
    );

    // 5. Other route & invalid / rejected origins
    assert.deepEqual(parseHisRoute("https://his.vdug.org/quan-ly-noi-tru/danh-sach"), {
      webOrigin: "https://his.vdug.org",
      apiOrigin: "https://his.vdug.org",
      routeType: "other",
      patientId: null,
      consultationId: null,
    });
    assert.deepEqual(
      parseHisRoute("http://10.212.1.100:2301/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722"),
      {
        webOrigin: null,
        apiOrigin: null,
        routeType: null,
        patientId: null,
        consultationId: null,
      }
    );
    assert.equal(
      extractPatientIdFromUrl("https://evil.example.com/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722"),
      null
    );
    assert.equal(
      extractPatientIdFromUrl("https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/abc123"),
      null
    );
    assert.equal(
      extractPatientIdFromUrl(
        "https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=587722"
      ),
      "587722"
    );
    assert.equal(
      extractPatientIdFromUrl(
        "https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/134593"
      ),
      null
    );
    for (const invalidPatientRoute of [
      "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594441/to-dieu-tri/them-moi",
      "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594441/2612011190/extra",
      "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594441/abc",
      "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/0/2612011190",
      "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/0",
      "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/0/2612011190/135169",
      "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/594441/2612011190/0",
      "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/594441/135169",
      "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/594441/2612011190/135169/extra",
      "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi/0/2612011190",
      "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi/594441/2612011190/extra",
    ]) {
      assert.deepEqual(parseHisRoute(invalidPatientRoute), {
        webOrigin: "http://10.212.1.100:2320",
        apiOrigin: "http://10.212.1.100:2301",
        routeType: "other",
        patientId: null,
        consultationId: null,
      });
    }
  });
});

describe("v5 Phase 01: SPA Router Multi-Domain & Consultation Transitions", () => {
  it("emits patient_detail -> consultation_create -> consultation_detail -> other transitions on his.vdug.org", () => {
    const win = createStubWindow(
      "https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722"
    );
    const doc = { body: {} };
    let observerInstance = null;
    class StubObserver {
      constructor(cb) {
        this.cb = cb;
        this.disconnected = false;
        observerInstance = this;
      }
      observe() {}
      trigger() {
        if (!this.disconnected) this.cb([]);
      }
      disconnect() {
        this.disconnected = true;
      }
    }

    const events = [];
    const cleanup = observeSpaRouteChanges((route) => events.push(route), {
      win,
      doc,
      Observer: StubObserver,
    });

    assert.equal(observerInstance, null);
    assert.deepEqual(events[0], {
      url: "https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722",
      patientId: "587722",
      consultationId: null,
      routeType: "patient_detail",
      webOrigin: "https://his.vdug.org",
      apiOrigin: "https://his.vdug.org",
    });

    // Duplicate event for same route is ignored
    win.navigation.dispatch("navigatesuccess");
    assert.equal(events.length, 1);

    // Transition to consultation_create via Navigation API
    win.location.href =
      "https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=587722";
    win.navigation.dispatch("currententrychange");
    assert.deepEqual(events[1], {
      url: "https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=587722",
      patientId: "587722",
      consultationId: null,
      routeType: "consultation_create",
      webOrigin: "https://his.vdug.org",
      apiOrigin: "https://his.vdug.org",
    });

    // Transition to consultation_detail via popstate
    win.location.href =
      "https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/134593";
    win.dispatch("popstate");
    assert.deepEqual(events[2], {
      url: "https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/134593",
      patientId: null,
      consultationId: "134593",
      routeType: "consultation_detail",
      webOrigin: "https://his.vdug.org",
      apiOrigin: "https://his.vdug.org",
    });

    // Cleanup stops further emissions
    cleanup();
    win.location.href = "https://his.vdug.org/quan-ly-noi-tru/danh-sach";
    win.navigation.dispatch("navigatesuccess");
    assert.equal(events.length, 3);

    // Absent Navigation API -> MutationObserver fallback handles transitions and disconnects
    const winNoNav = createStubWindow(
      "https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722"
    );
    delete winNoNav.navigation;
    const fallbackEvents = [];
    const cleanupFallback = observeSpaRouteChanges((route) => fallbackEvents.push(route), {
      win: winNoNav,
      doc,
      Observer: StubObserver,
    });
    assert.ok(observerInstance);
    winNoNav.location.href =
      "https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi?nbDotDieuTriId=587722";
    observerInstance.trigger();
    assert.equal(fallbackEvents.length, 2);
    assert.equal(fallbackEvents[1].routeType, "consultation_create");
    cleanupFallback();
    assert.equal(observerInstance.disconnected, true);
  });
});

describe("v5 Phase 01: Per-Origin Bearer Isolation, Request Routing & Auth Status", () => {
  it("isolates tokens per apiOrigin, avoids cross-origin leaks, and routes API requests cleanly", async () => {
    const { storage } = createMemoryStorage("session");
    const futureExp = Math.floor((Date.now() + 3600_000) / 1000);
    const expiredExp = Math.floor((Date.now() - 3600_000) / 1000);

    const tokenLan = makeFakeJwt({
      nhanVienId: 1001,
      user_name: "VD01207",
      full_name: "Vũ Văn Cường",
      exp: futureExp,
    });
    const tokenVdug = makeFakeJwt({
      nhanVienId: 2002,
      user_name: "VD01244",
      full_name: "Đỗ Mạnh Hùng",
      exp: futureExp,
    });

    // Reject disallowed origin capture
    const ignoredExternal = await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${tokenLan}` }],
      storage,
      { requestUrl: "https://evil.example.com/api/test" }
    );
    assert.equal(ignoredExternal, false);

    // Concurrent capture on both LAN and vdug serialized via per-storage mutex
    const [capLan, capVdug, capDupVdug] = await Promise.all([
      captureBearerFromHeaders(
        [{ name: "authorization", value: `Bearer ${tokenLan}` }],
        storage,
        { requestUrl: "http://10.212.1.100:2301/api/his/v1/ping" }
      ),
      captureBearerFromHeaders(
        [{ name: "Authorization", value: `Bearer ${tokenVdug}` }],
        storage,
        { requestUrl: "https://his.vdug.org/api/his/v1/ping" }
      ),
      captureBearerFromHeaders(
        [{ name: "Authorization", value: `Bearer ${tokenVdug}` }],
        storage,
        { requestUrl: "https://his.vdug.org/api/his/v1/ping2" }
      ),
    ]);

    assert.equal(capLan, true);
    assert.equal(capVdug, true);
    assert.equal(capDupVdug, false);

    assert.equal(await readBearerToken(storage, HIS_API_ORIGIN), tokenLan);
    assert.equal(await readBearerToken(storage, HIS_VDUG_ORIGIN), tokenVdug);
    assert.equal(await readBearerToken(storage, "https://evil.example.com"), null);

    // Legacy key synced ONLY for HIS_API_ORIGIN
    const rawSnap = storage.snapshot();
    assert.equal(rawSnap[STORAGE_KEYS.BEARER_TOKEN], tokenLan);
    assert.equal(rawSnap[getBearerTokenStorageKey(HIS_API_ORIGIN)], tokenLan);
    assert.equal(rawSnap[getBearerTokenStorageKey(HIS_VDUG_ORIGIN)], tokenVdug);

    // fetchLatestSurgery & fetchStaffDirectory on https://his.vdug.org use tokenVdug ONLY
    const seenRequests = [];
    const fetchImpl = async (url, init) => {
      seenRequests.push({ url, auth: init.headers.Authorization });
      if (url === `${HIS_VDUG_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/587722?${PHIEU_IN_QUERY}`) {
        return new Response(
          JSON.stringify({
            data: [
              {
                maBaoCao: "phieu_phau_thuat",
                maPhieu: "P114",
                dsSoPhieu: [
                  {
                    soPhieu: "PT-99",
                    thoiGianThucHien: "2026-12-02T10:00:00+07:00",
                    ten2: "[VD1] Phẫu thuật cột sống",
                  },
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url === `${HIS_VDUG_ORIGIN}/api/his/v1/dm-nhan-vien/tong-hop?${STAFF_DIRECTORY_QUERY}`) {
        return new Response(
          JSON.stringify({
            data: [{ id: 2002, ma: "VD01244", ten: "Đỗ Mạnh Hùng", tenChucVu: "Bác sĩ" }],
          }),
          { status: 200 }
        );
      }
      if (url.startsWith(`${HIS_API_ORIGIN}/`)) {
        return new Response("Unauthorized", { status: 401 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const surgeryVdug = await fetchLatestSurgery("587722", {
      storage,
      apiOrigin: HIS_VDUG_ORIGIN,
      fetchImpl,
    });
    assert.equal(surgeryVdug.ok, true);
    assert.equal(surgeryVdug.data.tenDichVu, "Phẫu thuật cột sống");

    const staffVdug = await fetchStaffDirectory({
      storage,
      apiOrigin: HIS_VDUG_ORIGIN,
      fetchImpl,
    });
    assert.equal(staffVdug.ok, true);
    assert.equal(staffVdug.data[0].ma, "VD01244");

    assert.equal(seenRequests[0].auth, `Bearer ${tokenVdug}`);
    assert.equal(seenRequests[1].auth, `Bearer ${tokenVdug}`);
    assert.ok(seenRequests.every((req) => req.url.startsWith(HIS_VDUG_ORIGIN)));

    // 401 on LAN clears ONLY LAN token and legacy key, leaving his.vdug.org token intact!
    const lan401 = await fetchLatestSurgery("587722", {
      storage,
      apiOrigin: HIS_API_ORIGIN,
      fetchImpl,
    });
    assert.equal(lan401.ok, false);
    assert.equal(lan401.code, "UNAUTHORIZED");
    assert.equal(await readBearerToken(storage, HIS_API_ORIGIN), null);
    assert.equal(storage.snapshot()[STORAGE_KEYS.BEARER_TOKEN], undefined);
    assert.equal(await readBearerToken(storage, HIS_VDUG_ORIGIN), tokenVdug);

    // Legacy key without scoped key falls back ONLY for HIS_API_ORIGIN, never for his.vdug.org
    await clearBearerToken(storage, HIS_VDUG_ORIGIN);
    await storage.set({ [STORAGE_KEYS.BEARER_TOKEN]: "legacy-lan-only" });
    assert.equal(await readBearerToken(storage, HIS_API_ORIGIN), "legacy-lan-only");
    assert.equal(await readBearerToken(storage, HIS_VDUG_ORIGIN), null);

    // Invalid explicit apiOrigin rejected
    const badOriginRes = await fetchStaffDirectory({
      storage,
      apiOrigin: "https://evil.example.com",
      fetchImpl,
    });
    assert.equal(badOriginRes.ok, false);
    assert.equal(badOriginRes.code, "INVALID_ORIGIN");

    // GET_AUTH_STATUS scoped vs fallback across origins
    const { storage: authStorage } = createMemoryStorage("session");
    const expiredLanJwt = makeFakeJwt({
      nhanVienId: 1001,
      user_name: "VD01207",
      full_name: "Vũ Văn Cường",
      exp: expiredExp,
    });
    await authStorage.set({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: expiredLanJwt,
      [getTokenCapturedAtStorageKey(HIS_API_ORIGIN)]: 2000,
      [STORAGE_KEYS.BEARER_TOKEN]: expiredLanJwt,
      [STORAGE_KEYS.TOKEN_CAPTURED_AT]: 2000,
      [getBearerTokenStorageKey(HIS_VDUG_ORIGIN)]: tokenVdug,
      [getTokenCapturedAtStorageKey(HIS_VDUG_ORIGIN)]: 1000,
    });

    const handler = createMessageHandler({
      storage: authStorage,
      runtimeId: "ext-v5",
      fetchImpl,
    });

    // Explicit LAN origin returns expired LAN session
    const explicitLanAuth = await new Promise((resolve) => {
      handler(
        { type: MESSAGE_TYPES.GET_AUTH_STATUS, hisOrigin: HIS_WEB_ORIGIN },
        { id: "ext-v5", origin: "chrome-extension://ext-v5" },
        resolve
      );
    });
    assert.equal(explicitLanAuth.apiOrigin, HIS_API_ORIGIN);
    assert.equal(explicitLanAuth.webOrigin, HIS_WEB_ORIGIN);
    assert.equal(explicitLanAuth.signer?.isExpired, true);
    assert.equal("origins" in explicitLanAuth, false);

    // Non-HIS Popup request (hasExplicitOrigin === false) selects non-expired his.vdug.org session
    const popupFallbackAuth = await new Promise((resolve) => {
      handler(
        { type: MESSAGE_TYPES.GET_AUTH_STATUS },
        { id: "ext-v5", origin: "chrome-extension://ext-v5" },
        resolve
      );
    });
    assert.equal(popupFallbackAuth.ok, true);
    assert.equal(popupFallbackAuth.hasToken, true);
    assert.equal(popupFallbackAuth.apiOrigin, HIS_VDUG_ORIGIN);
    assert.equal(popupFallbackAuth.webOrigin, HIS_VDUG_ORIGIN);
    assert.equal(popupFallbackAuth.signer?.userName, "VD01244");
    assert.equal(popupFallbackAuth.origins?.length, 2);

    // resolveRequestOrigins ignores chrome-extension:// and resolves priority order cleanly
    assert.deepEqual(
      resolveRequestOrigins(
        { hisOrigin: HIS_VDUG_ORIGIN, tabUrl: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/1` },
        { origin: "chrome-extension://ext-v5" }
      ),
      { webOrigin: HIS_VDUG_ORIGIN, apiOrigin: HIS_VDUG_ORIGIN, hasExplicitOrigin: true }
    );
    assert.deepEqual(
      resolveRequestOrigins({}, { origin: "chrome-extension://ext-v5" }),
      { webOrigin: HIS_WEB_ORIGIN, apiOrigin: HIS_API_ORIGIN, hasExplicitOrigin: false }
    );
    assert.equal(await writeBearerToken(authStorage, "", HIS_VDUG_ORIGIN), false);
  });
});

describe("v5 Phase 01: Sender Authorization Allowlist", () => {
  it("accepts LAN, his.vdug.org, and extension popup senders while rejecting untrusted origins and IDs", () => {
    const runtimeId = "ext-v5";

    assert.equal(
      isAuthorizedSender({ id: runtimeId, tab: { url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru` } }, runtimeId),
      true
    );
    assert.equal(
      isAuthorizedSender({ id: runtimeId, origin: HIS_VDUG_ORIGIN, tab: { url: `${HIS_VDUG_ORIGIN}/x` } }, runtimeId),
      true
    );
    assert.equal(
      isAuthorizedSender({ id: runtimeId, origin: `chrome-extension://${runtimeId}` }, runtimeId),
      true
    );
    assert.equal(isAuthorizedSender({ id: runtimeId }, runtimeId), true);

    // Reject untrusted domains, evil iframes on HIS tabs, API origins, and mismatched runtime IDs
    assert.equal(
      isAuthorizedSender({ id: runtimeId, tab: { url: "https://evil.example.com/a" } }, runtimeId),
      false
    );
    assert.equal(
      isAuthorizedSender(
        { id: runtimeId, origin: "https://evil.example.com", tab: { url: `${HIS_VDUG_ORIGIN}/x` } },
        runtimeId
      ),
      false
    );
    assert.equal(
      isAuthorizedSender({ id: runtimeId, tab: { url: `${HIS_API_ORIGIN}/api` } }, runtimeId),
      false
    );
    assert.equal(
      isAuthorizedSender({ id: "other-ext", origin: HIS_VDUG_ORIGIN, tab: { url: `${HIS_VDUG_ORIGIN}/x` } }, runtimeId),
      false
    );
    assert.equal(isAuthorizedSender(null, runtimeId), false);
  });
});

describe("v5 Phase 01: Split Settings & Legacy Migration", () => {
  it("migrates legacy doctorCode/doctorName cleanly and persists independent head/director/consultation staff", async () => {
    assert.deepEqual(DEFAULT_DISCHARGE_SETTINGS, {
      templateCase: "lung",
      dischargeMode: "ra_vien",
      departmentHeadCode: DEFAULT_DOCTOR.code,
      departmentHeadName: DEFAULT_DOCTOR.name,
      hospitalDirectorCode: DEFAULT_DOCTOR.code,
      hospitalDirectorName: DEFAULT_DOCTOR.name,
      consultationChairCode: DEFAULT_CONSULTATION_STAFF.chairCode,
      consultationChairName: DEFAULT_CONSULTATION_STAFF.chairName,
      consultationSurgeonCode: DEFAULT_CONSULTATION_STAFF.surgeonCode,
      consultationSurgeonName: DEFAULT_CONSULTATION_STAFF.surgeonName,
      consultationSecretaryCode: "",
      consultationSecretaryName: "",
    });

    // Legacy migration populates both departmentHead* and hospitalDirector*
    const migrated = sanitizeDischargeSettings({
      templateCase: "co",
      doctorCode: "VD09999",
      doctorName: "BS Test",
    });
    assert.deepEqual(migrated, {
      templateCase: "co",
      dischargeMode: "ra_vien",
      departmentHeadCode: "VD09999",
      departmentHeadName: "BS Test",
      hospitalDirectorCode: "VD09999",
      hospitalDirectorName: "BS Test",
      consultationChairCode: "VD01244",
      consultationChairName: "Đỗ Mạnh Hùng",
      consultationSurgeonCode: "VD01244",
      consultationSurgeonName: "Đỗ Mạnh Hùng",
      consultationSecretaryCode: "",
      consultationSecretaryName: "",
    });

    // Independent departmentHead* vs hospitalDirector* preserved cleanly
    const split = sanitizeDischargeSettings({
      departmentHeadCode: "VD01111",
      hospitalDirectorCode: "VD02222",
    });
    assert.equal(split.departmentHeadCode, "VD01111");
    assert.equal(split.departmentHeadName, "");
    assert.equal(split.hospitalDirectorCode, "VD02222");
    assert.equal(split.hospitalDirectorName, "");

    // Corrupted inputs fall back to defaults
    assert.deepEqual(sanitizeDischargeSettings(null), DEFAULT_DISCHARGE_SETTINGS);
    assert.deepEqual(sanitizeDischargeSettings(["invalid"]), DEFAULT_DISCHARGE_SETTINGS);

    // Storage migration, independent updates, stale name clearing & storage.onChanged
    const { storage, storageOnChanged } = createMemoryStorage("local", {
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        templateCase: "lung",
        doctorCode: "VD09999",
        doctorName: "BS Legacy",
      },
    });
    const runtime = { id: "ext-v5" };
    const observed = [];
    const unsubscribe = observeDischargeSettings(
      (next, prev) => observed.push({ next, prev }),
      { storageOnChanged, runtime }
    );

    const loadedMigrated = await loadDischargeSettings({ storage, runtime });
    assert.equal(loadedMigrated.departmentHeadCode, "VD09999");
    assert.equal(loadedMigrated.hospitalDirectorCode, "VD09999");

    const updatedSplit = await updateDischargeSettings(
      {
        dischargeMode: "chuyen_tuyen",
        departmentHeadCode: "VD01111",
        departmentHeadName: "Trưởng Khoa A",
        hospitalDirectorCode: "VD02222",
        hospitalDirectorName: "Thủ Trưởng B",
        consultationSecretaryCode: "VD03333",
        consultationSecretaryName: "Thư Ký C",
      },
      { storage, runtime }
    );
    assert.equal(updatedSplit.ok, true);
    assert.equal(updatedSplit.settings.dischargeMode, "chuyen_tuyen");
    assert.equal(updatedSplit.settings.departmentHeadCode, "VD01111");
    assert.equal(updatedSplit.settings.hospitalDirectorCode, "VD02222");
    assert.equal(updatedSplit.settings.consultationChairCode, "VD01244");
    assert.equal(updatedSplit.settings.consultationSecretaryCode, "VD03333");

    // Legacy doctorCode/doctorName keys are NOT persisted in storage
    const storedRaw = (await storage.get(STORAGE_KEYS.DISCHARGE_SETTINGS))[
      STORAGE_KEYS.DISCHARGE_SETTINGS
    ];
    assert.equal("doctorCode" in storedRaw, false);
    assert.equal("doctorName" in storedRaw, false);

    // Changing departmentHeadCode without departmentHeadName clears stale old name without touching hospitalDirector*
    const changedHeadOnly = await updateDischargeSettings(
      { departmentHeadCode: "VD01207" },
      { storage, runtime }
    );
    assert.equal(changedHeadOnly.settings.departmentHeadCode, "VD01207");
    assert.equal(changedHeadOnly.settings.departmentHeadName, "Vũ Văn Cường");
    assert.equal(changedHeadOnly.settings.hospitalDirectorCode, "VD02222");
    assert.equal(changedHeadOnly.settings.hospitalDirectorName, "Thủ Trưởng B");

    // Saving empty consultationChairCode restores default VD01244 - Đỗ Mạnh Hùng
    const resetChair = await saveDischargeSettings(
      { ...changedHeadOnly.settings, consultationChairCode: "   " },
      { storage, runtime }
    );
    assert.equal(resetChair.settings.consultationChairCode, "VD01244");
    assert.equal(resetChair.settings.consultationChairName, "Đỗ Mạnh Hùng");

    assert.equal(observed.length, 3);
    unsubscribe();
  });
});
