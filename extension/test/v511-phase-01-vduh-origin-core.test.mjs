import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as constants from "../src/shared/constants.js";
import {
  HIS_ALLOWED_API_ORIGINS,
  HIS_ALLOWED_WEB_ORIGINS,
  HIS_API_ORIGIN,
  HIS_ORIGIN_PAIRS,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import {
  isAllowedHisOrigin,
  parseHisRoute,
  resolveHisOriginContext,
} from "../src/shared/url-parser.js";
import { formatOriginHostLabel } from "../src/shared/ui-helpers.js";
import { buildPreopSessionKey } from "../src/shared/preop-domain.js";
import {
  captureBearerFromHeaders,
  clearBearerToken,
  getBearerTokenStorageKey,
  isAuthorizedSender,
  readBearerToken,
  writeBearerToken,
} from "../src/background/his-api-service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_DIR = path.resolve(__dirname, "..");
const MANIFEST_PATH = path.join(EXTENSION_DIR, "manifest.json");
const SRC_DIR = path.join(EXTENSION_DIR, "src");

function createIsolatedMemoryStorage() {
  const store = new Map();
  return {
    async get(keys) {
      if (keys == null) {
        return Object.fromEntries(store.entries());
      }
      const keyList = Array.isArray(keys)
        ? keys
        : typeof keys === "string"
          ? [keys]
          : Object.keys(keys);
      const result = {};
      for (const key of keyList) {
        if (store.has(key)) {
          result[key] = store.get(key);
        }
      }
      return result;
    },
    async set(items) {
      for (const [key, value] of Object.entries(items ?? {})) {
        store.set(key, value);
      }
    },
    async remove(keys) {
      const keyList = Array.isArray(keys) ? keys : [keys];
      for (const key of keyList) {
        store.delete(key);
      }
    },
  };
}

function walkFiles(dirPath) {
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath));
    } else if (entry.isFile()) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("v5.11 Phase 01: Runtime Manifest, Constants & Origin Core Migration", () => {
  it("1. verifies manifest.json least-privilege permissions and his.vduh.org matches", () => {
    const rawManifest = fs.readFileSync(MANIFEST_PATH, "utf8");
    const manifest = JSON.parse(rawManifest);

    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, [
      "activeTab",
      "storage",
      "webRequest",
      "clipboardWrite",
    ]);
    assert.deepEqual(manifest.host_permissions, [
      "http://10.212.1.100:2320/*",
      "http://10.212.1.100:2301/*",
      "https://his.vduh.org/*",
      "https://api-his.vduh.org/*",
    ]);
    assert.deepEqual(manifest.content_scripts[0].matches, [
      "http://10.212.1.100:2320/*",
      "https://his.vduh.org/*",
    ]);
    assert.deepEqual(manifest.web_accessible_resources[0].matches, [
      "http://10.212.1.100:2320/*",
      "https://his.vduh.org/*",
    ]);

    const allMatchPatterns = [
      ...manifest.host_permissions,
      ...manifest.content_scripts.flatMap((cs) => cs.matches ?? []),
      ...manifest.web_accessible_resources.flatMap((war) => war.matches ?? []),
    ];
    for (const pattern of allMatchPatterns) {
      assert.equal(pattern.includes("his.vdug.org"), false);
      assert.equal(pattern.includes("<all_urls>"), false);
      assert.equal(pattern.includes("*.vduh.org"), false);
      assert.equal(pattern.startsWith("http://his.vduh.org"), false);
      assert.equal(pattern.startsWith("http://api-his.vduh.org"), false);
    }
  });

  it("2. verifies constants.js exports HIS_VDUH_ORIGIN, HIS_VDUH_API_ORIGIN, omits HIS_VDUG_ORIGIN, and updates HIS_ORIGIN_PAIRS", () => {
    assert.equal(HIS_VDUH_ORIGIN, "https://his.vduh.org");
    assert.equal(HIS_VDUH_API_ORIGIN, "https://api-his.vduh.org");
    assert.equal(HIS_WEB_ORIGIN, "http://10.212.1.100:2320");
    assert.equal(HIS_API_ORIGIN, "http://10.212.1.100:2301");
    assert.equal(Object.hasOwn(constants, "HIS_VDUG_ORIGIN"), false);

    assert.equal(Object.isFrozen(HIS_ORIGIN_PAIRS), true);
    assert.equal(HIS_ORIGIN_PAIRS.length, 2);
    assert.equal(Object.isFrozen(HIS_ORIGIN_PAIRS[0]), true);
    assert.equal(Object.isFrozen(HIS_ORIGIN_PAIRS[1]), true);

    assert.deepEqual(HIS_ORIGIN_PAIRS, [
      {
        id: "lan",
        webOrigin: "http://10.212.1.100:2320",
        apiOrigin: "http://10.212.1.100:2301",
      },
      {
        id: "vduh",
        webOrigin: "https://his.vduh.org",
        apiOrigin: "https://api-his.vduh.org",
      },
    ]);

    assert.equal(HIS_ALLOWED_WEB_ORIGINS.has(HIS_VDUH_ORIGIN), true);
    assert.equal(HIS_ALLOWED_WEB_ORIGINS.has(HIS_WEB_ORIGIN), true);
    assert.equal(HIS_ALLOWED_WEB_ORIGINS.has("https://his.vdug.org"), false);

    assert.equal(HIS_ALLOWED_API_ORIGINS.has(HIS_VDUH_API_ORIGIN), true);
    assert.equal(HIS_ALLOWED_API_ORIGINS.has(HIS_VDUH_ORIGIN), false);
    assert.equal(HIS_ALLOWED_API_ORIGINS.has(HIS_API_ORIGIN), true);
    assert.equal(HIS_ALLOWED_API_ORIGINS.has("https://his.vdug.org"), false);
  });

  it("3. parses HIS routes and formats host label on https://his.vduh.org", () => {
    const patientDetailSimple = parseHisRoute(
      "https://his.vduh.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722"
    );
    assert.deepEqual(patientDetailSimple, {
      webOrigin: "https://his.vduh.org",
      apiOrigin: "https://api-his.vduh.org",
      routeType: "patient_detail",
      patientId: "587722",
      consultationId: null,
    });

    const patientDetailWithHospital = parseHisRoute(
      "https://his.vduh.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594441/2612011190/"
    );
    assert.deepEqual(patientDetailWithHospital, {
      webOrigin: "https://his.vduh.org",
      apiOrigin: "https://api-his.vduh.org",
      routeType: "patient_detail",
      patientId: "594441",
      consultationId: null,
    });

    const consultCreateBare = parseHisRoute(
      "https://his.vduh.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi"
    );
    assert.deepEqual(consultCreateBare, {
      webOrigin: "https://his.vduh.org",
      apiOrigin: "https://api-his.vduh.org",
      routeType: "consultation_create",
      patientId: null,
      consultationId: null,
    });

    const consultCreateWithPatient = parseHisRoute(
      "https://his.vduh.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi/594441"
    );
    assert.deepEqual(consultCreateWithPatient, {
      webOrigin: "https://his.vduh.org",
      apiOrigin: "https://api-his.vduh.org",
      routeType: "consultation_create",
      patientId: "594441",
      consultationId: null,
    });

    const consultCreateWithDept = parseHisRoute(
      "https://his.vduh.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi/594441/2612011190"
    );
    assert.deepEqual(consultCreateWithDept, {
      webOrigin: "https://his.vduh.org",
      apiOrigin: "https://api-his.vduh.org",
      routeType: "consultation_create",
      patientId: "594441",
      consultationId: null,
    });

    const consultDetailBare = parseHisRoute(
      "https://his.vduh.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/134593"
    );
    assert.deepEqual(consultDetailBare, {
      webOrigin: "https://his.vduh.org",
      apiOrigin: "https://api-his.vduh.org",
      routeType: "consultation_detail",
      patientId: null,
      consultationId: "134593",
    });

    const consultDetailFull = parseHisRoute(
      "https://his.vduh.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/594441/2612011190/135169/"
    );
    assert.deepEqual(consultDetailFull, {
      webOrigin: "https://his.vduh.org",
      apiOrigin: "https://api-his.vduh.org",
      routeType: "consultation_detail",
      patientId: "594441",
      consultationId: "135169",
    });

    const nonPatientRoute = parseHisRoute(
      "https://his.vduh.org/quan-ly-noi-tru/danh-sach"
    );
    assert.deepEqual(nonPatientRoute, {
      webOrigin: "https://his.vduh.org",
      apiOrigin: "https://api-his.vduh.org",
      routeType: "other",
      patientId: null,
      consultationId: null,
    });

    assert.deepEqual(
      resolveHisOriginContext("https://api-his.vduh.org/api/his/v1/utils/health"),
      {
        id: "vduh",
        webOrigin: "https://his.vduh.org",
        apiOrigin: "https://api-his.vduh.org",
      }
    );
    assert.equal(isAllowedHisOrigin("https://api-his.vduh.org"), false);
    assert.equal(isAllowedHisOrigin("https://api-his.vduh.org", { allowApiOrigins: true }), true);

    assert.equal(formatOriginHostLabel("https://his.vduh.org"), "his.vduh.org");
    assert.equal(formatOriginHostLabel("http://10.212.1.100:2320"), "10.212.1.100");
  });

  it("4. fails closed on legacy his.vdug.org, insecure HTTP downgrade, and spoofing hosts", () => {
    const disallowedOrigins = [
      "https://his.vdug.org",
      "http://his.vduh.org",
      "http://api-his.vduh.org",
      "https://his.vduh.org.evil.com",
      "https://evil.vduh.org",
      "https://user:pass@his.vduh.org",
    ];

    for (const origin of disallowedOrigins) {
      assert.equal(resolveHisOriginContext(origin), null, `resolveHisOriginContext(${origin})`);
      assert.equal(isAllowedHisOrigin(origin), false, `isAllowedHisOrigin(${origin})`);
      assert.equal(
        isAllowedHisOrigin(origin, { allowApiOrigins: true }),
        false,
        `isAllowedHisOrigin(${origin}, allowApiOrigins)`
      );
      assert.deepEqual(
        parseHisRoute(`${origin}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`),
        {
          webOrigin: null,
          apiOrigin: null,
          routeType: null,
          patientId: null,
          consultationId: null,
        }
      );
      assert.equal(
        isAuthorizedSender({ tab: { id: 1, url: `${origin}/` }, origin }, "test-extension-id"),
        false,
        `isAuthorizedSender(${origin})`
      );
    }

    assert.equal(
      isAuthorizedSender(
        {
          tab: { id: 1, url: "https://his.vduh.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722" },
          origin: "https://his.vduh.org",
        },
        "test-extension-id"
      ),
      true
    );
  });

  it("5. captures, scopes, and clears Bearer tokens & Pre-Op session keys for https://api-his.vduh.org without disturbing LAN :2301", async () => {
    const storage = createIsolatedMemoryStorage();

    const capturedVduh = await captureBearerFromHeaders(
      [{ name: "Authorization", value: "Bearer vduh-jwt-token" }],
      storage,
      { requestUrl: "https://api-his.vduh.org/api/his/v1/ping" }
    );
    assert.equal(capturedVduh, true);

    const capturedLegacyVdug = await captureBearerFromHeaders(
      [{ name: "Authorization", value: "Bearer vdug-jwt-token" }],
      storage,
      { requestUrl: "https://his.vdug.org/api/his/v1/ping" }
    );
    assert.equal(capturedLegacyVdug, false);

    const wroteLan = await writeBearerToken(storage, "lan-jwt-token", HIS_API_ORIGIN);
    assert.equal(wroteLan, true);

    assert.equal(await readBearerToken(storage, HIS_VDUH_API_ORIGIN), "vduh-jwt-token");
    assert.equal(await readBearerToken(storage, HIS_API_ORIGIN), "lan-jwt-token");
    assert.equal(
      getBearerTokenStorageKey(HIS_VDUH_API_ORIGIN),
      `${STORAGE_KEYS.BEARER_TOKEN_ORIGIN_PREFIX}https://api-his.vduh.org`
    );

    await clearBearerToken(storage, HIS_VDUH_API_ORIGIN);
    assert.equal(await readBearerToken(storage, HIS_VDUH_API_ORIGIN), null);
    assert.equal(await readBearerToken(storage, HIS_API_ORIGIN), "lan-jwt-token");

    assert.equal(
      buildPreopSessionKey(HIS_VDUH_API_ORIGIN, "597314", "11152"),
      `${STORAGE_KEYS.PREOP_PIPELINE_PREFIX}vduh-his::597314::11152`
    );
    assert.equal(
      buildPreopSessionKey("https://custom-his.example", "597314", "11152"),
      `${STORAGE_KEYS.PREOP_PIPELINE_PREFIX}https://custom-his.example::597314::11152`
    );
  });

  it("6. confirms zero case-insensitive /vdug/i occurrences remain in manifest.json or src/", () => {
    const filesToScan = [MANIFEST_PATH, ...walkFiles(SRC_DIR)];
    const matches = [];

    for (const filePath of filesToScan) {
      const content = fs.readFileSync(filePath, "utf8");
      if (/vdug/i.test(content)) {
        matches.push(path.relative(EXTENSION_DIR, filePath));
      }
    }

    assert.deepEqual(matches, []);
  });
});
