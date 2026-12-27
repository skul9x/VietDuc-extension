import "./setup.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  HIS_API_ORIGIN,
  HIS_SHARED_WORKFLOW_SCOPE,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  REFERRAL_REPORT_CODE,
  REFERRAL_REPORT_ID,
} from "../src/shared/constants.js";
import {
  getDirectorL2BatchStateStorageKey,
  getDirectorL2QueueStorageKey,
} from "../src/shared/referral-domain.js";
import {
  getBearerTokenStorageKey,
} from "../src/background/his-api-service.js";
import {
  getDirectorL2QueueState,
  runDirectorL2BatchSign,
  signDischargeFourForms,
} from "../src/background/referral-service.js";
import { validateDistBundle } from "../scripts/build.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = path.resolve(__dirname, "..");
const SRC_DIR = path.join(EXTENSION_ROOT, "src");
const DIST_DIR = path.join(EXTENSION_ROOT, "dist");
const REPO_ROOT = path.resolve(EXTENSION_ROOT, "..");

const NOW_MS = Date.parse("2026-12-26T04:00:00Z");
const QUEUE_KEY = getDirectorL2QueueStorageKey(HIS_SHARED_WORKFLOW_SCOPE);
const BATCH_KEY = getDirectorL2BatchStateStorageKey(HIS_SHARED_WORKFLOW_SCOPE);

const DEFAULT_SETTINGS = {
  hospitalDirectorCode: "VD01207",
  hospitalDirectorName: "Vũ Văn Cường",
};

const REPORT_CODE_BY_FORM = Object.freeze({
  P036: "EMR_BA070",
  P060: "giay_chung_nhan_phau_thuat",
  P1324: "EMR_BA125",
  P025: "don_thuoc",
  [REFERRAL_REPORT_CODE]: REFERRAL_REPORT_CODE,
});

function createFakeJwt(payload) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}.fake_sig_000`;
}

function makeValidToken(overrides = {}) {
  return createFakeJwt({
    userId: 101,
    nhanVienId: 101,
    userName: "bs.test",
    fullName: "BS Test",
    exp: Math.floor(NOW_MS / 1000) + 3600,
    ...overrides,
  });
}

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(structuredClone(initial)));
  return {
    store,
    async get(keys) {
      const out = {};
      if (keys == null) {
        for (const [k, v] of store.entries()) out[k] = structuredClone(v);
        return out;
      }
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        if (store.has(k)) out[k] = structuredClone(store.get(k));
      }
      return out;
    },
    async set(patch) {
      for (const [k, v] of Object.entries(patch)) {
        store.set(k, structuredClone(v));
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) store.delete(k);
    },
  };
}

function createJsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return structuredClone(payload);
    },
    async text() {
      return JSON.stringify(payload);
    },
  };
}

function makePhieuInItem({
  maPhieuIn,
  baoCaoId,
  soPhieu = null,
  l1Assigned = false,
  l1Digital = false,
  l2Assigned = false,
  lichSuKyId = null,
  l2SignerName = null,
  l2SignerId = null,
}) {
  const dsChuKy = [];
  if (l1Assigned || l1Digital || lichSuKyId != null) {
    dsChuKy.push({
      id: lichSuKyId ?? 9001,
      chuKySo: 1,
      viTriKy: 1,
      nguoiKyId: 101,
      tenNguoiKy: "BS Test",
      trangThai: l1Digital ? 50 : 10,
      loaiKy: l1Digital ? 20 : 10,
    });
  }
  if (l2Assigned) {
    dsChuKy.push({
      id: (lichSuKyId ?? 9001) + 100,
      chuKySo: 2,
      viTriKy: 1,
      nguoiKyId: l2SignerId ?? 207,
      tenNguoiKy: l2SignerName ?? "Vũ Văn Cường",
      trangThai: 10,
    });
  }
  return {
    ma: REPORT_CODE_BY_FORM[maPhieuIn] ?? maPhieuIn,
    baoCaoId,
    dsSoPhieu: [
      {
        ...(soPhieu != null ? { soPhieu } : {}),
        ...(lichSuKyId != null ? { lichSuKyId } : {}),
        ...(l1Assigned || l1Digital || lichSuKyId != null
          ? { trangThai: l1Digital ? 50 : 10 }
          : {}),
        dsChuKy,
      },
    ],
  };
}

function makePhieuInPayload(items) {
  return { code: 0, data: items };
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

describe("v5.18 Phase 04: E2E Replay, Production Dist Bundle & Static Security/Purity Audit", () => {
  it("1. Multi-patient E2E lifecycle replay: auto-enqueue, SW restart persistence, partial retention across 2 batch passes, and cross-origin sync with isolated tokens", async () => {
    const lanToken = makeValidToken({ userName: "bs.lan", fullName: "BS LAN" });
    const vduhToken = makeValidToken({ userName: "bs.vduh", fullName: "BS VDUH" });
    const lanTokenKey = getBearerTokenStorageKey(HIS_API_ORIGIN);
    const vduhTokenKey = getBearerTokenStorageKey(HIS_VDUH_API_ORIGIN);

    const sessionStorage = createMemoryStorage({
      [lanTokenKey]: lanToken,
      [vduhTokenKey]: vduhToken,
    });
    const localStorage = createMemoryStorage();
    const settingsStorage = createMemoryStorage({
      dischargeSettings: DEFAULT_SETTINGS,
    });

    // Mutable server state for Patient A (P036 + P060) and Patient B (P036)
    const serverState = {
      A: {
        p036: { l1Digital: true, l2Assigned: false, lichSuKyId: 7101 },
        p060: { l1Digital: false, l2Assigned: false, lichSuKyId: 7102 },
      },
      B: {
        p036: { l1Digital: true, l2Assigned: false, lichSuKyId: 7201 },
      },
    };
    const kcvFetchOrigins = [];
    const seenAuthHeaders = [];
    const trinhKyPosts = [];

    const makeFetchImpl = (expectedOrigin) => async (url, init = {}) => {
      if (init.headers?.Authorization) {
        seenAuthHeaders.push({ url, auth: init.headers.Authorization });
      }
      if (url.includes("dsQuyenKyId=2202")) {
        kcvFetchOrigins.push(expectedOrigin);
        return createJsonResponse({
          code: 0,
          data: [{ id: 207, ma: "VD01207", ten: "Vũ Văn Cường" }],
        });
      }
      if (url.includes("/phieu-in/8001")) {
        return createJsonResponse(
          makePhieuInPayload([
            makePhieuInItem({
              maPhieuIn: "P036",
              baoCaoId: 128,
              l1Assigned: true,
              l1Digital: serverState.A.p036.l1Digital,
              l2Assigned: serverState.A.p036.l2Assigned,
              lichSuKyId: serverState.A.p036.lichSuKyId,
            }),
            makePhieuInItem({
              maPhieuIn: "P060",
              baoCaoId: 130,
              soPhieu: "PT-A1",
              l1Assigned: true,
              l1Digital: serverState.A.p060.l1Digital,
              l2Assigned: serverState.A.p060.l2Assigned,
              lichSuKyId: serverState.A.p060.lichSuKyId,
            }),
          ])
        );
      }
      if (url.includes("/phieu-in/8002")) {
        return createJsonResponse(
          makePhieuInPayload([
            makePhieuInItem({
              maPhieuIn: "P036",
              baoCaoId: 128,
              l1Assigned: true,
              l1Digital: serverState.B.p036.l1Digital,
              l2Assigned: serverState.B.p036.l2Assigned,
              lichSuKyId: serverState.B.p036.lichSuKyId,
            }),
          ])
        );
      }
      if (url.includes("/trinh-ky") && init.method === "POST") {
        const body = JSON.parse(init.body);
        trinhKyPosts.push({ origin: expectedOrigin, body });
        if (body.id === 7101) serverState.A.p036.l2Assigned = true;
        if (body.id === 7102) serverState.A.p060.l2Assigned = true;
        if (body.id === 7201) serverState.B.p036.l2Assigned = true;
        return createJsonResponse({ code: 0, data: { id: body.id } });
      }
      return createJsonResponse({ code: 500 }, 500);
    };

    // Step 1: 4-form signing auto-enqueues Patient A (LAN) and Patient B (VDUH)
    const enqueueA = await signDischargeFourForms(
      "8001",
      { patientName: "BN Test A", maHoSo: "HS-8001" },
      {
        storage: sessionStorage,
        localStorage,
        settingsStorage,
        apiOrigin: HIS_API_ORIGIN,
        webOrigin: HIS_WEB_ORIGIN,
        fetchImpl: makeFetchImpl(HIS_API_ORIGIN),
        nowMs: NOW_MS,
      }
    );
    assert.equal(enqueueA.ok, true);
    assert.equal(enqueueA.data.enqueuedDirectorL2, true);

    const enqueueB = await signDischargeFourForms(
      "8002",
      { patientName: "BN Test B", maHoSo: "HS-8002" },
      {
        storage: sessionStorage,
        localStorage,
        settingsStorage,
        apiOrigin: HIS_VDUH_API_ORIGIN,
        webOrigin: HIS_VDUH_ORIGIN,
        fetchImpl: makeFetchImpl(HIS_VDUH_API_ORIGIN),
        nowMs: NOW_MS + 1000,
      }
    );
    assert.equal(enqueueB.ok, true);
    assert.equal(enqueueB.data.enqueuedDirectorL2, true);

    // Step 2: Simulated SW restart / browser reopen — fresh inFlightMap reads persisted queue
    const stateAfterRestartLan = await getDirectorL2QueueState(
      {},
      { localStorage, inFlightMap: new Map(), apiOrigin: HIS_API_ORIGIN, nowMs: NOW_MS + 5000 }
    );
    const stateAfterRestartVduh = await getDirectorL2QueueState(
      {},
      { localStorage, inFlightMap: new Map(), apiOrigin: HIS_VDUH_API_ORIGIN, nowMs: NOW_MS + 5000 }
    );
    assert.equal(stateAfterRestartLan.ok, true);
    assert.equal(stateAfterRestartLan.data.queue.length, 2);
    assert.deepEqual(
      stateAfterRestartVduh.data.queue.map((item) => item.patientId),
      stateAfterRestartLan.data.queue.map((item) => item.patientId),
      "Shared workflow scope must expose identical queue across LAN and VDUH origins"
    );

    // Step 3: Batch pass 1 on LAN completes Patient B (removed) & partially assigns Patient A P036 (kept)
    kcvFetchOrigins.length = 0;
    const pass1 = await runDirectorL2BatchSign(
      { settings: DEFAULT_SETTINGS },
      {
        storage: sessionStorage,
        localStorage,
        settingsStorage,
        inFlightMap: new Map(),
        apiOrigin: HIS_API_ORIGIN,
        webOrigin: HIS_WEB_ORIGIN,
        fetchImpl: makeFetchImpl(HIS_API_ORIGIN),
        nowMs: NOW_MS + 10000,
      }
    );
    assert.equal(pass1.ok, true);
    assert.equal(kcvFetchOrigins.length, 1, "KCV 2202 permission catalog must be fetched once per batch");
    assert.equal(serverState.B.p036.l2Assigned, true);
    assert.equal(serverState.A.p036.l2Assigned, true);
    assert.equal(serverState.A.p060.l2Assigned, false);

    const queueAfterPass1 = (await localStorage.get(QUEUE_KEY))[QUEUE_KEY];
    assert.equal(queueAfterPass1.length, 1, "Only partial Patient A should remain in queue");
    assert.equal(queueAfterPass1[0].patientId, "8001");
    assert.equal(queueAfterPass1[0].formsSnapshot.P036.assigned, 1);
    assert.equal(queueAfterPass1[0].formsSnapshot.P060.waitingL1, 1);

    // Verify LAN batch used ONLY LAN token
    const pass1LanAuth = seenAuthHeaders.filter((h) => h.url.startsWith(HIS_API_ORIGIN));
    assert.ok(pass1LanAuth.length > 0);
    assert.ok(pass1LanAuth.every((h) => h.auth === `Bearer ${lanToken}`));

    // Step 4: Clinician digitally signs C1 on Patient A P060 -> Batch pass 2 on VDUH completes Patient A
    serverState.A.p060.l1Digital = true;
    kcvFetchOrigins.length = 0;
    seenAuthHeaders.length = 0;

    const pass2 = await runDirectorL2BatchSign(
      { settings: DEFAULT_SETTINGS },
      {
        storage: sessionStorage,
        localStorage,
        settingsStorage,
        inFlightMap: new Map(),
        apiOrigin: HIS_VDUH_API_ORIGIN,
        webOrigin: HIS_VDUH_ORIGIN,
        fetchImpl: makeFetchImpl(HIS_VDUH_API_ORIGIN),
        nowMs: NOW_MS + 20000,
      }
    );
    assert.equal(pass2.ok, true);
    assert.equal(kcvFetchOrigins.length, 1);
    assert.equal(kcvFetchOrigins[0], HIS_VDUH_API_ORIGIN);
    assert.equal(serverState.A.p060.l2Assigned, true);

    const queueAfterPass2 = (await localStorage.get(QUEUE_KEY))[QUEUE_KEY];
    assert.equal(queueAfterPass2.length, 0, "Patient A must be auto-removed once all forms assigned");

    const batchStateAfterPass2 = (await localStorage.get(BATCH_KEY))[BATCH_KEY];
    assert.equal(batchStateAfterPass2.running, false);

    // Verify VDUH batch used ONLY VDUH token (per-origin token isolation)
    assert.ok(seenAuthHeaders.length > 0);
    assert.ok(seenAuthHeaders.every((h) => h.auth === `Bearer ${vduhToken}`));

    // Tokens remain isolated in session storage
    const storedTokens = await sessionStorage.get([lanTokenKey, vduhTokenKey]);
    assert.equal(storedTokens[lanTokenKey], lanToken);
    assert.equal(storedTokens[vduhTokenKey], vduhToken);
  });

  it("2. Production extension/dist/ bundle integrity: manifest permissions/origins, v5.18 symbols, HTML structure, and zero dark-mode CSS", () => {
    const validation = validateDistBundle(DIST_DIR);
    assert.ok(validation.manifestTargetsChecked >= 9);
    assert.ok(validation.contentFilesChecked >= 1);

    const distManifest = readJson(path.join(DIST_DIR, "manifest.json"));
    assert.equal(distManifest.manifest_version, 3);
    assert.deepEqual(distManifest.permissions, [
      "activeTab",
      "storage",
      "webRequest",
      "clipboardWrite",
    ]);
    assert.deepEqual(distManifest.host_permissions, [
      `${HIS_WEB_ORIGIN}/*`,
      `${HIS_API_ORIGIN}/*`,
      `${HIS_VDUH_ORIGIN}/*`,
      `${HIS_VDUH_API_ORIGIN}/*`,
    ]);

    const distSwJs = fs.readFileSync(path.join(DIST_DIR, "src/background/service-worker.js"), "utf8");
    const distPopupJs = fs.readFileSync(path.join(DIST_DIR, "src/popup/popup.js"), "utf8");
    const distPopupCss = fs.readFileSync(path.join(DIST_DIR, "src/popup/popup.css"), "utf8");
    const distPopupHtml = fs.readFileSync(path.join(DIST_DIR, "src/popup/popup.html"), "utf8");

    assert.ok(distSwJs.includes("hisDirectorL2Queue::"), "dist SW must include hisDirectorL2Queue:: prefix");
    assert.ok(distSwJs.includes(MESSAGE_TYPES.RUN_DIRECTOR_L2_BATCH_SIGN), "dist SW must include RUN_DIRECTOR_L2_BATCH_SIGN");
    assert.ok(distPopupJs.includes("hisDirectorL2Queue::"), "dist popup.js must include hisDirectorL2Queue:: prefix");
    assert.ok(distPopupJs.includes("director-queue-section"), "dist popup.js must include director-queue-section");
    assert.ok(distPopupJs.includes(MESSAGE_TYPES.RUN_DIRECTOR_L2_BATCH_SIGN), "dist popup.js must include RUN_DIRECTOR_L2_BATCH_SIGN");
    assert.ok(distPopupCss.includes("director-queue-section"), "dist popup.css must include director-queue-section styles");

    assert.equal(/prefers-color-scheme\s*:\s*dark/i.test(distPopupCss), false, "dist popup.css must be Light-Mode-only");
    const srcPopupCss = fs.readFileSync(path.join(SRC_DIR, "popup/popup.css"), "utf8");
    assert.equal(/prefers-color-scheme\s*:\s*dark/i.test(srcPopupCss), false, "src popup.css must be Light-Mode-only");

    // Verify popup.html structure in dist
    const idxReferral = distPopupHtml.indexOf('id="referral-section"');
    const idxQueue = distPopupHtml.indexOf('id="director-queue-section"');
    const idxSignGroup = distPopupHtml.indexOf('id="director-sign-group"');
    assert.ok(idxReferral >= 0 && idxQueue > idxReferral && idxSignGroup > idxQueue);
    assert.match(distPopupHtml, /id="director-sign-btn"[^>]*title="Gán kí thủ trưởng/);
    assert.match(distPopupHtml, /id="director-sign-btn"[^>]*aria-label="Gán kí thủ trưởng/);
  });

  it("3. Static security, purity, budget, PII/JWT hygiene & dual-origin QA checklist audit", () => {
    // 3a. popup.js static closure <= 6 ES modules & < 500 KB raw bytes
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

    // 3c. ui-helpers.js imports strictly limited to constants.js & url-parser.js
    const uiHelpersPath = path.join(SRC_DIR, "shared/ui-helpers.js");
    const { imports: uiDeps } = extractStaticImports(uiHelpersPath);
    const allowedUiDeps = new Set([
      path.join(SRC_DIR, "shared/constants.js"),
      path.join(SRC_DIR, "shared/url-parser.js"),
    ]);
    for (const dep of uiDeps) {
      assert.equal(allowedUiDeps.has(dep), true, `Forbidden ui-helpers.js import: ${dep}`);
    }

    // 3d. Zero window / document / chrome.* / .toISOString() in extension/src/shared/*
    const sharedFiles = collectFilesRecursive(path.join(SRC_DIR, "shared")).filter((f) => f.endsWith(".js"));
    for (const file of sharedFiles) {
      const stripped = stripCommentsAndStrings(fs.readFileSync(file, "utf8"));
      const rel = path.relative(SRC_DIR, file).split(path.sep).join("/");
      assert.equal(/\bwindow\b/.test(stripped), false, `window forbidden in src/${rel}`);
      assert.equal(/\bdocument\b/.test(stripped), false, `document forbidden in src/${rel}`);
      assert.equal(/\bchrome\s*\./.test(stripped), false, `chrome.* forbidden in src/${rel}`);
      assert.equal(/\.toISOString\s*\(/.test(stripped), false, `.toISOString() forbidden in src/${rel}`);
    }

    // 3e. Dual-origin manual QA checklist exists and covers both origins
    const checklistPath = path.join(REPO_ROOT, "docs/CHECKLIST-v518-director-p036-p060-batch-queue-and-ux.md");
    assert.equal(fs.existsSync(checklistPath), true, "v5.18 QA checklist must exist");
    const checklistText = fs.readFileSync(checklistPath, "utf8");
    assert.ok(checklistText.includes("http://10.212.1.100:2320"), "Checklist must cover LAN origin");
    assert.ok(checklistText.includes("https://his.vduh.org"), "Checklist must cover his.vduh.org origin");
    assert.ok(checklistText.includes("DevTools"), "Checklist must note DevTools keep-alive caveat");

    // 3f. Zero real JWT / PII patterns in v5.18 source/test/doc files
    const realJwtPattern = /eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/;
    const filesToScan = [
      checklistPath,
      path.join(EXTENSION_ROOT, "test/v518-phase-01-director-queue-domain-and-viewmodel.test.mjs"),
      path.join(EXTENSION_ROOT, "test/v518-phase-02-director-queue-background-service.test.mjs"),
      path.join(EXTENSION_ROOT, "test/v518-phase-03-popup-director-queue-ui.test.mjs"),
      path.join(EXTENSION_ROOT, "test/v518-phase-04-e2e-dist-and-static-audit.test.mjs"),
    ];
    for (const file of filesToScan) {
      const text = fs.readFileSync(file, "utf8");
      assert.equal(realJwtPattern.test(text), false, `Real JWT pattern forbidden in ${path.basename(file)}`);
    }
  });
});
