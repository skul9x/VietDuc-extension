import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CATALOG_CACHE_TTL_MS,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  LOGIN_SIGN_PERMISSION_ID,
  MESSAGE_TYPES,
  MUC_A_PHASES,
  PREOP_SESSION_MAX_ENTRIES,
  PREOP_SESSION_TTL_MS,
  PREOP_STAGES,
  REFERRAL_SIGN_PERMISSION_ID,
  STORAGE_KEYS,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import {
  buildPreopSessionKey,
  isPreopSessionEntryExpired,
  parsePreopSessionUpdatedAtMs,
  selectPreopSessionKeysToPrune,
} from "../src/shared/preop-domain.js";
import {
  resolveLoggedInSignerFromPermissionCatalog,
  resolveReferralSignerFromCatalog,
} from "../src/shared/referral-domain.js";
import { resolveP205Level2Signer } from "../src/shared/consultation-domain.js";
import {
  collectOriginCatalogKeysForEviction,
  fetchWithTwoTierCache,
  listStorageKeys,
} from "../src/background/session-catalog-cache.js";
import {
  clearBearerToken,
  fetchLatestSurgery,
  fetchStaffDirectory,
  getBearerTokenStorageKey,
  getStaffCatalogStorageKey,
  getTokenCapturedAtStorageKey,
  readBearerToken,
  writeBearerToken,
} from "../src/background/his-api-service.js";
import { fetchPermissionCatalogWithCache } from "../src/background/cover-sheet-service.js";
import {
  broadcastPreopPipelineUpdate,
  getPreopPipelineState,
  readPreopSessionState,
  runPreopCareLevel2,
  runPreopEnema,
  runWithPreopStorageLock,
  writePreopSessionState,
} from "../src/background/preop-service.js";
import { autoFillAndSignMucA, broadcastMucAProgress } from "../src/background/muc-a-service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.resolve(__dirname, "../src");
const BG_DIR = path.resolve(SRC_DIR, "background");

function createFakeJwt(payloadOverrides = {}) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: "BS_KIEM_THU",
      userId: 5281,
      nhanVienId: 4586,
      userName: "BS_KIEM_THU",
      fullName: "BS Kiem Thu",
      exp: Math.floor(Date.now() / 1000) + 3600,
      ...payloadOverrides,
    })
  ).toString("base64url");
  return `${header}.${payload}.sig`;
}

function createMemoryStorage(initial = {}, options = {}) {
  const map = new Map(Object.entries(initial).map(([k, v]) => [k, structuredClone(v)]));
  const { supportsGetKeys = false, throwOnSet = null } = options;
  const stats = {
    getKeysCalls: 0,
    getNullCalls: 0,
    getCalls: [],
    setCalls: [],
    removeCalls: [],
  };

  const storage = {
    _map: map,
    _stats: stats,
    async get(keys) {
      stats.getCalls.push(keys);
      if (keys == null) {
        stats.getNullCalls += 1;
        return Object.fromEntries(
          [...map.entries()].map(([k, v]) => [k, structuredClone(v)])
        );
      }
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (map.has(k)) {
          out[k] = structuredClone(map.get(k));
        }
      }
      return out;
    },
    async set(obj) {
      stats.setCalls.push(Object.keys(obj ?? {}));
      if (typeof throwOnSet === "function") {
        throwOnSet(obj);
      }
      for (const [k, v] of Object.entries(obj ?? {})) {
        map.set(k, structuredClone(v));
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      stats.removeCalls.push([...list]);
      for (const k of list) {
        map.delete(k);
      }
    },
  };

  if (supportsGetKeys) {
    storage.getKeys = async () => {
      stats.getKeysCalls += 1;
      return [...map.keys()];
    };
  }

  return storage;
}

function createJsonResponse(body, status = 200) {
  const rawText = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return rawText;
    },
    async json() {
      return JSON.parse(rawText);
    },
  };
}

function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

describe("v5.15 Phase 02: SW Cache Eviction, Pre-op Locks & Stream Timeouts", () => {
  it("1. PERF-007: evicts 100% of origin-scoped catalog keys after simulated SW cold restart via both getKeys() and get(null) fallback", async () => {
    const tokenA = createFakeJwt({ nhanVienId: 4586, sub: "BS_A" });
    const tokenB = createFakeJwt({ nhanVienId: 9001, sub: "BS_B" });
    const nowMs = 1_700_000_000_000;

    // Seed storage via live SW operations first
    const warmStorage = createMemoryStorage();
    await writeBearerToken(warmStorage, tokenA, HIS_API_ORIGIN);
    await writeBearerToken(warmStorage, tokenB, HIS_VDUH_API_ORIGIN);

    const fetchImpl = async (url) => {
      if (url.includes("/dm-nhan-vien/tong-hop")) {
        return createJsonResponse({ data: [{ id: 1, ma: "VD01", ten: "Bac Si A" }] });
      }
      if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
        return createJsonResponse({ data: [{ id: 4586, ma: "BS_A", ten: "BS Kiem Thu" }] });
      }
      if (url.includes(`dsQuyenKyId=${REFERRAL_SIGN_PERMISSION_ID}`)) {
        return createJsonResponse({ data: [{ id: 9001, ma: "VD01207", ten: "Vu Van Cuong" }] });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    await fetchStaffDirectory({ fetchImpl, storage: warmStorage, apiOrigin: HIS_API_ORIGIN, nowMs });
    await fetchStaffDirectory({
      fetchImpl,
      storage: warmStorage,
      apiOrigin: HIS_API_ORIGIN,
      query: "active=false",
      nowMs,
    });
    await fetchPermissionCatalogWithCache({
      permissionId: LOGIN_SIGN_PERMISSION_ID,
      fetchImpl,
      storage: warmStorage,
      bearerToken: tokenA,
      apiOrigin: HIS_API_ORIGIN,
      nowMs,
    });
    await fetchPermissionCatalogWithCache({
      permissionId: REFERRAL_SIGN_PERMISSION_ID,
      fetchImpl,
      storage: warmStorage,
      bearerToken: tokenA,
      apiOrigin: HIS_API_ORIGIN,
      nowMs,
    });
    await fetchStaffDirectory({ fetchImpl, storage: warmStorage, apiOrigin: HIS_VDUH_API_ORIGIN, nowMs });
    await fetchPermissionCatalogWithCache({
      permissionId: REFERRAL_SIGN_PERMISSION_ID,
      fetchImpl,
      storage: warmStorage,
      bearerToken: tokenB,
      apiOrigin: HIS_VDUH_API_ORIGIN,
      nowMs,
    });

    const receptionKeyA = `${STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX}${HIS_API_ORIGIN}::4586`;
    const receptionKeyB = `${STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX}${HIS_VDUH_API_ORIGIN}::9001`;
    const preopKeyA = buildPreopSessionKey(HIS_API_ORIGIN, "597314", 4586);
    const preopKeyB = buildPreopSessionKey(HIS_VDUH_API_ORIGIN, "597314", 9001);

    await warmStorage.set({
      [receptionKeyA]: { data: [{ id: 88, active: true }], expiresAt: nowMs + CATALOG_CACHE_TTL_MS },
      [receptionKeyB]: { data: [{ id: 99, active: true }], expiresAt: nowMs + CATALOG_CACHE_TTL_MS },
      [preopKeyA]: { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: 1234, updatedAt: nowMs },
      [preopKeyB]: { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: 5678, updatedAt: nowMs },
    });

    const snapshot = Object.fromEntries(warmStorage._map.entries());

    // Case A: Cold SW restart with Chrome 130+ getKeys() (must NOT call get(null))
    const coldStorageWithGetKeys = createMemoryStorage(snapshot, { supportsGetKeys: true });
    assert.deepEqual(await listStorageKeys(coldStorageWithGetKeys), Object.keys(snapshot));
    await clearBearerToken(coldStorageWithGetKeys, HIS_API_ORIGIN);

    assert.equal(coldStorageWithGetKeys._stats.getKeysCalls >= 1, true);
    assert.equal(coldStorageWithGetKeys._stats.getNullCalls, 0);

    // Every Origin A token & catalog key must be evicted
    assert.equal(coldStorageWithGetKeys._map.has(getBearerTokenStorageKey(HIS_API_ORIGIN)), false);
    assert.equal(coldStorageWithGetKeys._map.has(getTokenCapturedAtStorageKey(HIS_API_ORIGIN)), false);
    assert.equal(coldStorageWithGetKeys._map.has(STORAGE_KEYS.BEARER_TOKEN), false);
    assert.equal(coldStorageWithGetKeys._map.has(STORAGE_KEYS.TOKEN_CAPTURED_AT), false);
    assert.equal(coldStorageWithGetKeys._map.has(getStaffCatalogStorageKey(HIS_API_ORIGIN)), false);
    assert.equal(
      coldStorageWithGetKeys._map.has(getStaffCatalogStorageKey(HIS_API_ORIGIN, "active=false")),
      false
    );
    assert.equal(
      coldStorageWithGetKeys._map.has(
        `${STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX}${HIS_API_ORIGIN}::${LOGIN_SIGN_PERMISSION_ID}`
      ),
      false
    );
    assert.equal(
      coldStorageWithGetKeys._map.has(
        `${STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX}${HIS_API_ORIGIN}::${REFERRAL_SIGN_PERMISSION_ID}`
      ),
      false
    );
    assert.equal(coldStorageWithGetKeys._map.has(receptionKeyA), false);

    // Pre-op state and ALL Origin B keys must survive untouched
    assert.equal(coldStorageWithGetKeys._map.has(preopKeyA), true);
    assert.equal(coldStorageWithGetKeys._map.has(preopKeyB), true);
    assert.equal(await readBearerToken(coldStorageWithGetKeys, HIS_VDUH_API_ORIGIN), tokenB);
    assert.equal(
      coldStorageWithGetKeys._map.has(getStaffCatalogStorageKey(HIS_VDUH_API_ORIGIN)),
      true
    );
    assert.equal(
      coldStorageWithGetKeys._map.has(
        `${STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX}${HIS_VDUH_API_ORIGIN}::${REFERRAL_SIGN_PERMISSION_ID}`
      ),
      true
    );
    assert.equal(coldStorageWithGetKeys._map.has(receptionKeyB), true);

    // Case B: Cold SW restart on Chrome 112-129 without getKeys() (get(null) fallback) via 401 HTTP
    const coldStorageFallback = createMemoryStorage(snapshot, { supportsGetKeys: false });
    const unauthFetch = async () => createJsonResponse({ message: "Unauthorized" }, 401);
    const unauthRes = await fetchLatestSurgery("597314", {
      fetchImpl: unauthFetch,
      storage: coldStorageFallback,
      apiOrigin: HIS_API_ORIGIN,
    });
    assert.equal(unauthRes.ok, false);
    assert.equal(unauthRes.code, "UNAUTHORIZED");
    assert.equal(coldStorageFallback._stats.getNullCalls, 1);

    for (const key of coldStorageFallback._map.keys()) {
      assert.equal(
        key.startsWith(`${STORAGE_KEYS.STAFF_CATALOG_ORIGIN_PREFIX}${HIS_API_ORIGIN}`) ||
          key.startsWith(`${STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX}${HIS_API_ORIGIN}`) ||
          key.startsWith(`${STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX}${HIS_API_ORIGIN}`),
        false,
        `Unexpected leftover Origin A catalog key after 401 fallback eviction: ${key}`
      );
    }
    assert.equal(coldStorageFallback._map.has(receptionKeyB), true);
    assert.equal(
      coldStorageFallback._map.has(
        `${STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX}${HIS_VDUH_API_ORIGIN}::${REFERRAL_SIGN_PERMISSION_ID}`
      ),
      true
    );

    // Boundary safety check: prefixes must match exact origin boundary (`:2301` vs `:23010`)
    const boundaryStorage = createMemoryStorage({
      [`${STORAGE_KEYS.STAFF_CATALOG_ORIGIN_PREFIX}http://10.212.1.100:23010`]: { data: [] },
      [`${STORAGE_KEYS.STAFF_CATALOG_ORIGIN_PREFIX}${HIS_API_ORIGIN}`]: { data: [] },
    });
    const matched = await collectOriginCatalogKeysForEviction(boundaryStorage, HIS_API_ORIGIN, [
      STORAGE_KEYS.STAFF_CATALOG_ORIGIN_PREFIX,
    ]);
    assert.deepEqual(matched, [`${STORAGE_KEYS.STAFF_CATALOG_ORIGIN_PREFIX}${HIS_API_ORIGIN}`]);
  });

  it("2. PERF-007: handles QUOTA_BYTES storage.set errors gracefully across 2-tier caches while keeping Tier-1 RAM & return data valid", async () => {
    const token = createFakeJwt({ nhanVienId: 4586 });
    const quotaStorage = createMemoryStorage({}, {
      supportsGetKeys: true,
      throwOnSet(obj) {
        const keys = Object.keys(obj ?? {});
        if (
          keys.some(
            (k) =>
              k.startsWith(STORAGE_KEYS.STAFF_CATALOG_ORIGIN_PREFIX) ||
              k.startsWith(STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX) ||
              k.startsWith(STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX) ||
              k.startsWith("testQuota::")
          )
        ) {
          throw new Error("QUOTA_BYTES quota exceeded");
        }
      },
    });
    await writeBearerToken(quotaStorage, token, HIS_API_ORIGIN);
    const nowMs = 1_700_000_000_000;

    let rawCacheFetchCount = 0;
    const rawRes = await fetchWithTwoTierCache({
      storage: quotaStorage,
      cacheKey: `testQuota::${HIS_API_ORIGIN}`,
      apiOrigin: HIS_API_ORIGIN,
      bearerToken: token,
      nowMs,
      fetcher: async () => {
        rawCacheFetchCount += 1;
        return { ok: true, data: [{ id: 1 }] };
      },
    });
    assert.equal(rawRes.ok, true);
    assert.deepEqual(rawRes.data, [{ id: 1 }]);
    const rawHitRes = await fetchWithTwoTierCache({
      storage: quotaStorage,
      cacheKey: `testQuota::${HIS_API_ORIGIN}`,
      apiOrigin: HIS_API_ORIGIN,
      bearerToken: token,
      nowMs: nowMs + 1000,
      fetcher: async () => {
        rawCacheFetchCount += 1;
        return { ok: true, data: [{ id: 2 }] };
      },
    });
    assert.equal(rawHitRes.ok, true);
    assert.equal(rawCacheFetchCount, 1);

    // Seed CARE_CREATED for runPreopEnema reception counter test
    await writePreopSessionState(
      {
        apiOrigin: HIS_API_ORIGIN,
        patientId: "6100",
        signerNhanVienId: 4586,
        nowMs,
        state: {
          stage: PREOP_STAGES.CARE_CREATED,
          toDieuTriId: 88100,
          thoiGianYLenh: "2026-12-14 08:00:00",
        },
      },
      quotaStorage
    );

    const fetchCounts = { staff: 0, perm: 0, quay: 0 };
    const fetchImpl = async (url, init = {}) => {
      const method = (init.method ?? "GET").toUpperCase();
      if (url.includes("/dm-nhan-vien/tong-hop")) {
        fetchCounts.staff += 1;
        return createJsonResponse({ data: [{ id: 10, ma: "VD10", ten: "Bac Si Quota" }] });
      }
      if (url.includes(`dsQuyenKyId=${REFERRAL_SIGN_PERMISSION_ID}`)) {
        fetchCounts.perm += 1;
        return createJsonResponse({ data: [{ id: 9001, ma: "VD01207", ten: "Vu Van Cuong" }] });
      }
      if (url.includes("/nb-dv-cdha-tdcn-pt-tt/tong-hop")) {
        return createJsonResponse({ data: [] });
      }
      if (url.includes("/nb-dot-dieu-tri/noi-tru/6100")) {
        return createJsonResponse({
          data: { id: 6100, khoaNbId: 180, maKhoaNb: "KPTCS", loaiDoiTuongId: 1 },
        });
      }
      if (url.includes("/dm-dv-ky-thuat/tong-hop")) {
        return createJsonResponse({
          data: [
            {
              dichVuId: 17891,
              ma: "09090090",
              ten: "Thut thao",
              dsPhongThucHien: [{ phongId: 55, maKhoa: "KPTCS" }],
              dsLoaiHinhThanhToan: [{ loaiHinhThanhToanId: 2 }],
            },
          ],
        });
      }
      if (url.includes("/dm-quay-tiep-don/theo-tai-khoan")) {
        fetchCounts.quay += 1;
        return createJsonResponse({ data: [{ id: 88, active: true }] });
      }
      if (url.includes("/nb-dv-cdha-tdcn-pt-tt/tinh-tien")) {
        return createJsonResponse({ data: [{ dichVuId: 17891 }] });
      }
      if (method === "POST" && url.endsWith("/api/his/v1/nb-dv-cdha-tdcn-pt-tt")) {
        return createJsonResponse({ data: [{ id: 555 }] });
      }
      throw new Error(`Unexpected URL: ${method} ${url}`);
    };

    const staffRes = await fetchStaffDirectory({ fetchImpl, storage: quotaStorage, nowMs });
    assert.equal(staffRes.ok, true);
    assert.equal(staffRes.data.length, 1);

    const permRes = await fetchPermissionCatalogWithCache({
      permissionId: REFERRAL_SIGN_PERMISSION_ID,
      fetchImpl,
      storage: quotaStorage,
      bearerToken: token,
      nowMs,
    });
    assert.equal(permRes.ok, true);
    assert.equal(permRes.data[0].ma, "VD01207");

    const enemaRes = await runPreopEnema({ nbDotDieuTriId: "6100" }, { fetchImpl, storage: quotaStorage, nowMs });
    assert.equal(enemaRes.ok, true, enemaRes.message);
    assert.equal(fetchCounts.staff, 1);
    assert.equal(fetchCounts.perm, 1);
    assert.equal(fetchCounts.quay, 1);

    // Tier-1 RAM cache still serves subsequent calls despite Tier-2 QUOTA_BYTES failure
    const staffHit = await fetchStaffDirectory({
      fetchImpl,
      storage: quotaStorage,
      nowMs: nowMs + 1000,
    });
    assert.equal(staffHit.ok, true);
    assert.equal(fetchCounts.staff, 1);
  });

  it("3. PERF-007: projects permission catalogs (dsQuyenKyId=3, 2202) and reception counters to minimal fields with full downstream parity", async () => {
    const storage = createMemoryStorage();
    const token = createFakeJwt({ nhanVienId: 4586, userName: "BS_KIEM_THU" });
    await writeBearerToken(storage, token, HIS_API_ORIGIN);
    const nowMs = 1_700_000_000_000;

    const rawPerm3 = [
      {
        id: 4586,
        ma: "VD04586",
        ten: "BS Kiem Thu",
        taiKhoan: "BS_KIEM_THU",
        anhDaiDien: "x".repeat(600),
        dsQuyen: ["Q1", "Q2", "Q3"],
        chucVu: { id: 1, ten: "Bac si" },
        khoa: { id: 180, ten: "PTCS" },
      },
    ];
    const rawPerm2202 = [
      {
        id: 9001,
        ma: "VD01207",
        ten: "Vu Van Cuong",
        taiKhoan: "cuongvv",
        email: "cuong@example.invalid",
        anhDaiDien: "y".repeat(600),
        metadata: { heavy: true },
      },
      {
        id: 9002,
        ma: "VD01244",
        ten: "Do Manh Hung",
        taiKhoan: "hungdm",
        anhDaiDien: "z".repeat(600),
      },
    ];
    const rawQuay = [
      {
        id: 12,
        ma: "Q01",
        ten: "Quay 01",
        active: false,
        dsKhoa: [{ id: 180, ten: "PTCS", moTa: "w".repeat(400) }],
      },
      {
        id: 88,
        ma: "Q02",
        ten: "Quay 02",
        active: true,
        ghiChu: "k".repeat(400),
      },
    ];

    let capturedCreateBody = null;
    const fetchImpl = async (url, init = {}) => {
      const method = (init.method ?? "GET").toUpperCase();
      if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
        return createJsonResponse({ data: rawPerm3 });
      }
      if (url.includes(`dsQuyenKyId=${REFERRAL_SIGN_PERMISSION_ID}`)) {
        return createJsonResponse({ data: rawPerm2202 });
      }
      if (url.includes("/dm-quay-tiep-don/theo-tai-khoan")) {
        return createJsonResponse({ data: rawQuay });
      }
      if (url.includes("/nb-dv-cdha-tdcn-pt-tt/tong-hop")) {
        return createJsonResponse({ data: [] });
      }
      if (url.includes("/nb-dot-dieu-tri/noi-tru/6200")) {
        return createJsonResponse({
          data: { id: 6200, khoaNbId: 180, maKhoaNb: "KPTCS", loaiDoiTuongId: 1 },
        });
      }
      if (url.includes("/dm-dv-ky-thuat/tong-hop")) {
        return createJsonResponse({
          data: [
            {
              dichVuId: 17891,
              ma: "09090090",
              ten: "Thut thao",
              dsPhongThucHien: [{ phongId: 55, maKhoa: "KPTCS" }],
              dsLoaiHinhThanhToan: [{ loaiHinhThanhToanId: 2 }],
            },
          ],
        });
      }
      if (url.includes("/nb-dv-cdha-tdcn-pt-tt/tinh-tien")) {
        return createJsonResponse({ data: [{ dichVuId: 17891 }] });
      }
      if (method === "POST" && url.endsWith("/api/his/v1/nb-dv-cdha-tdcn-pt-tt")) {
        capturedCreateBody = JSON.parse(init.body);
        return createJsonResponse({ data: [{ id: 555 }] });
      }
      throw new Error(`Unexpected URL: ${method} ${url}`);
    };

    const perm3Res = await fetchPermissionCatalogWithCache({
      permissionId: LOGIN_SIGN_PERMISSION_ID,
      fetchImpl,
      storage,
      bearerToken: token,
      apiOrigin: HIS_API_ORIGIN,
      nowMs,
    });
    const perm2202Res = await fetchPermissionCatalogWithCache({
      permissionId: REFERRAL_SIGN_PERMISSION_ID,
      fetchImpl,
      storage,
      bearerToken: token,
      apiOrigin: HIS_API_ORIGIN,
      nowMs,
    });

    assert.equal(perm3Res.ok, true);
    assert.equal(perm2202Res.ok, true);

    const perm3Key = `${STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX}${HIS_API_ORIGIN}::${LOGIN_SIGN_PERMISSION_ID}`;
    const perm2202Key = `${STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX}${HIS_API_ORIGIN}::${REFERRAL_SIGN_PERMISSION_ID}`;
    const storedPerm3 = storage._map.get(perm3Key);
    const storedPerm2202 = storage._map.get(perm2202Key);

    assert.deepEqual(Object.keys(storedPerm3.data[0]).sort(), ["id", "ma", "taiKhoan", "ten"]);
    assert.ok(JSON.stringify(storedPerm3.data).length < JSON.stringify(rawPerm3).length / 3);
    assert.ok(JSON.stringify(storedPerm2202.data).length < JSON.stringify(rawPerm2202).length / 3);

    // Downstream parity checks on projected permission catalogs
    assert.deepEqual(
      resolveLoggedInSignerFromPermissionCatalog(storedPerm3.data, { nhanVienId: 4586 }),
      resolveLoggedInSignerFromPermissionCatalog(rawPerm3, { nhanVienId: 4586 })
    );
    assert.deepEqual(
      resolveReferralSignerFromCatalog(storedPerm2202.data, { hospitalDirectorCode: "VD01207" }),
      resolveReferralSignerFromCatalog(rawPerm2202, { hospitalDirectorCode: "VD01207" })
    );
    // Test P205 Level-2 resolution via id, ma, taiKhoan, and settings fallback
    assert.deepEqual(
      resolveP205Level2Signer({
        recordChair: { id: 9002 },
        permissionCatalog: storedPerm2202.data,
      }),
      resolveP205Level2Signer({
        recordChair: { id: 9002 },
        permissionCatalog: rawPerm2202,
      })
    );
    assert.deepEqual(
      resolveP205Level2Signer({
        recordChair: { code: "hungdm" },
        permissionCatalog: storedPerm2202.data,
      }),
      resolveP205Level2Signer({
        recordChair: { code: "hungdm" },
        permissionCatalog: rawPerm2202,
      })
    );
    assert.deepEqual(
      resolveP205Level2Signer({
        recordChair: null,
        settings: { consultationChairCode: "VD01244" },
        permissionCatalog: storedPerm2202.data,
      }),
      resolveP205Level2Signer({
        recordChair: null,
        settings: { consultationChairCode: "VD01244" },
        permissionCatalog: rawPerm2202,
      })
    );

    // Reception counter projection & Pre-op active counter selection parity
    await writePreopSessionState(
      {
        apiOrigin: HIS_API_ORIGIN,
        patientId: "6200",
        signerNhanVienId: 4586,
        nowMs,
        state: {
          stage: PREOP_STAGES.CARE_CREATED,
          toDieuTriId: 88200,
          thoiGianYLenh: "2026-12-14 08:00:00",
        },
      },
      storage
    );
    const enemaRes = await runPreopEnema({ nbDotDieuTriId: "6200" }, { fetchImpl, storage, nowMs });
    assert.equal(enemaRes.ok, true, enemaRes.message);
    assert.equal(capturedCreateBody[0].nbDvKyThuat.quayTiepDonId, 88);

    const quayKey = `${STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX}${HIS_API_ORIGIN}::4586`;
    const storedQuay = storage._map.get(quayKey);
    assert.deepEqual(storedQuay.data, [
      { id: 12, active: false },
      { id: 88, active: true },
    ]);
    assert.ok(JSON.stringify(storedQuay.data).length < JSON.stringify(rawQuay).length / 4);
  });

  it("4. PERF-008: overlaps distinct patient Pre-op locks concurrently, serializes same-key mutations, supports non-blocking reads & Web Locks fallback", async () => {
    const storage = createMemoryStorage(undefined, { supportsGetKeys: true });
    const nowMs = 1_700_000_000_000;

    // 4a. 5 distinct patient keys overlap concurrently (peak === 5)
    let activeDistinct = 0;
    let peakDistinct = 0;
    const distinctStates = await Promise.all(
      ["7101", "7102", "7103", "7104", "7105"].map((pid, idx) =>
        runWithPreopStorageLock(
          storage,
          buildPreopSessionKey(HIS_API_ORIGIN, pid, 4586),
          async () => {
            activeDistinct += 1;
            peakDistinct = Math.max(peakDistinct, activeDistinct);
            await new Promise((r) => setTimeout(r, 15));
            const key = buildPreopSessionKey(HIS_API_ORIGIN, pid, 4586);
            const state = {
              stage: PREOP_STAGES.CARE_CREATED,
              toDieuTriId: 1000 + idx,
              updatedAt: nowMs + idx,
            };
            await storage.set({ [key]: state });
            activeDistinct -= 1;
            return state;
          }
        )
      )
    );
    assert.equal(peakDistinct, 5, "5 distinct patient locks must run in parallel without cross-patient blocking");
    assert.equal(distinctStates.length, 5);

    // 4b. 5 mutations on the SAME key serialize strictly (peak === 1, 0 lost updates)
    const sameKey = buildPreopSessionKey(HIS_API_ORIGIN, "7200", 4586);
    let activeSame = 0;
    let peakSame = 0;
    await Promise.all(
      ["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"].map((dateKey) =>
        runWithPreopStorageLock(storage, sameKey, async () => {
          activeSame += 1;
          peakSame = Math.max(peakSame, activeSame);
          const cur = (await storage.get(sameKey))[sameKey] ?? { mealOrderedDates: [] };
          await new Promise((r) => setTimeout(r, 4));
          cur.mealOrderedDates = [...cur.mealOrderedDates, dateKey];
          await storage.set({ [sameKey]: cur });
          activeSame -= 1;
        })
      )
    );
    assert.equal(peakSame, 1);
    const sameRead = await readPreopSessionState(
      { apiOrigin: HIS_API_ORIGIN, patientId: "7200", signerNhanVienId: 4586, nowMs },
      storage
    );
    assert.deepEqual(sameRead.mealOrderedDates.sort(), [
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
      "2026-12-14",
    ]);

    // 4c. Non-blocking read fast-path: Patient B read finishes BEFORE Patient A's slow write completes,
    // while Patient A's read waits for Patient A's pending write and observes the committed value.
    const keyA = buildPreopSessionKey(HIS_API_ORIGIN, "7301", 4586);
    const keyB = buildPreopSessionKey(HIS_API_ORIGIN, "7302", 4586);
    await writePreopSessionState(
      {
        apiOrigin: HIS_API_ORIGIN,
        patientId: "7302",
        signerNhanVienId: 4586,
        nowMs,
        state: { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: 73020 },
      },
      storage
    );

    let releaseWriteA;
    const writeAGate = new Promise((res) => {
      releaseWriteA = res;
    });
    const orderLog = [];
    const slowWriteA = runWithPreopStorageLock(storage, keyA, async () => {
      await writeAGate;
      await storage.set({
        [keyA]: {
          stage: PREOP_STAGES.CARE_CREATED,
          toDieuTriId: 73010,
          updatedAt: nowMs,
        },
      });
      orderLog.push("writeA:done");
    });

    const readB = readPreopSessionState(
      { apiOrigin: HIS_API_ORIGIN, patientId: "7302", signerNhanVienId: 4586, nowMs },
      storage
    ).then((res) => {
      orderLog.push("readB:done");
      return res;
    });

    const readA = readPreopSessionState(
      { apiOrigin: HIS_API_ORIGIN, patientId: "7301", signerNhanVienId: 4586, nowMs },
      storage
    ).then((res) => {
      orderLog.push("readA:done");
      return res;
    });

    const bState = await readB;
    assert.equal(bState.toDieuTriId, 73020);
    assert.deepEqual(orderLog, ["readB:done"]);

    releaseWriteA();
    await slowWriteA;
    const aState = await readA;
    assert.equal(aState.toDieuTriId, 73010);
    assert.deepEqual(orderLog, ["readB:done", "writeA:done", "readA:done"]);

    // 4d. Backward-compatible 2-argument runWithPreopStorageLock(storage, fn) + error recovery
    await assert.rejects(
      () =>
        runWithPreopStorageLock(storage, async () => {
          throw new Error("boom");
        }),
      /boom/
    );
    const recovered = await runWithPreopStorageLock(storage, () => "ok-after-error");
    assert.equal(recovered, "ok-after-error");

    // 4e. Web Locks integration & SecurityError/NotSupportedError fallback
    const requestedLocks = [];
    const mockLocks = {
      async request(name, opts, cb) {
        requestedLocks.push({ name, opts });
        return cb({ name, mode: opts.mode });
      },
    };
    const lockRes = await runWithPreopStorageLock(
      storage,
      keyA,
      async () => "locked-via-weblock",
      { locks: mockLocks }
    );
    assert.equal(lockRes, "locked-via-weblock");
    assert.deepEqual(requestedLocks, [
      { name: `his-preop-storage::${keyA}`, opts: { mode: "exclusive" } },
    ]);

    const securityErrorLocks = {
      async request() {
        const err = new Error("Web Locks unavailable");
        err.name = "SecurityError";
        throw err;
      },
    };
    const fallbackRes = await runWithPreopStorageLock(
      storage,
      keyA,
      async () => "fallback-ok",
      { locks: securityErrorLocks }
    );
    assert.equal(fallbackRes, "fallback-ok");
  });

  it("5. PERF-008: bounds hisPreopPipeline::* by TTL and LRU cap per origin while preserving active & legacy states", async () => {
    const baseNow = 1_700_000_000_000;
    assert.equal(PREOP_SESSION_TTL_MS, 24 * 60 * 60 * 1000);
    assert.equal(PREOP_SESSION_MAX_ENTRIES, 100);

    // Pure domain edge cases
    assert.equal(parsePreopSessionUpdatedAtMs(null), null);
    assert.equal(parsePreopSessionUpdatedAtMs({ updatedAt: "2026-12-14T10:00:00+07:00" }) > 0, true);
    assert.equal(isPreopSessionEntryExpired({ stage: PREOP_STAGES.CARE_CREATED }, baseNow, 1000), false);
    assert.equal(
      isPreopSessionEntryExpired({ updatedAt: baseNow - 1001 }, baseNow, 1000),
      true
    );
    assert.equal(
      isPreopSessionEntryExpired({ updatedAt: baseNow - 1000 }, baseNow, 1000),
      false
    );

    const directCandidates = selectPreopSessionKeysToPrune(
      {
        "hisPreopPipeline::http://10.212.1.100:2301::1::1": { updatedAt: baseNow - 5000 },
        "hisPreopPipeline::http://10.212.1.100:2301::2::1": { updatedAt: baseNow - 100 },
        "hisPreopPipeline::http://10.212.1.100:2301::3::1": { updatedAt: baseNow - 50 },
        "hisPreopPipeline::https://api-his.vduh.org::9::1": { updatedAt: baseNow - 99999 },
      },
      {
        apiOrigin: HIS_API_ORIGIN,
        currentKey: "hisPreopPipeline::http://10.212.1.100:2301::3::1",
        nowMs: baseNow,
        ttlMs: 1000,
        maxEntries: 2,
      }
    );
    assert.deepEqual(directCandidates, ["hisPreopPipeline::http://10.212.1.100:2301::1::1"]);

    // Storage-backed TTL + LRU pruning tested on both getKeys() and get(null) storages
    for (const supportsGetKeys of [true, false]) {
      const storage = createMemoryStorage({}, { supportsGetKeys });
      const ttlMs = 10_000;
      const maxEntries = 3;

      const kOtherOrigin = buildPreopSessionKey(HIS_VDUH_API_ORIGIN, "9001", 4586);
      const kLegacyNoTs = buildPreopSessionKey(HIS_API_ORIGIN, "8000", 4586);
      await storage.set({
        [kOtherOrigin]: {
          stage: PREOP_STAGES.CARE_CREATED,
          toDieuTriId: 9001,
          updatedAt: baseNow - 50_000,
        },
        [kLegacyNoTs]: {
          stage: PREOP_STAGES.CARE_CREATED,
          toDieuTriId: 8000,
        },
      });

      // Legacy entry without updatedAt is NOT treated as TTL-expired on read
      const legacyRead = await readPreopSessionState(
        { apiOrigin: HIS_API_ORIGIN, patientId: "8000", signerNhanVienId: 4586, nowMs: baseNow, ttlMs },
        storage
      );
      assert.equal(legacyRead.stage, PREOP_STAGES.CARE_CREATED);
      assert.equal(legacyRead.toDieuTriId, 8000);

      // Seed expired entry + 2 active entries on HIS_API_ORIGIN
      const kExpired = buildPreopSessionKey(HIS_API_ORIGIN, "8001", 4586);
      await storage.set({
        [kExpired]: {
          stage: PREOP_STAGES.CARE_CREATED,
          toDieuTriId: 8001,
          updatedAt: baseNow - ttlMs - 5,
        },
      });

      // Expired entry reads back as IDLE
      const expiredRead = await readPreopSessionState(
        { apiOrigin: HIS_API_ORIGIN, patientId: "8001", signerNhanVienId: 4586, nowMs: baseNow, ttlMs },
        storage
      );
      assert.equal(expiredRead.stage, PREOP_STAGES.IDLE);

      // Write 3 fresh entries (8002, 8003, 8004) -> prunes kExpired + oldest survivor kLegacyNoTs (no timestamp) + 8002
      await writePreopSessionState(
        {
          apiOrigin: HIS_API_ORIGIN,
          patientId: "8002",
          signerNhanVienId: 4586,
          nowMs: baseNow + 100,
          ttlMs,
          maxEntries,
          state: { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: 8002 },
        },
        storage
      );
      await writePreopSessionState(
        {
          apiOrigin: HIS_API_ORIGIN,
          patientId: "8003",
          signerNhanVienId: 4586,
          nowMs: baseNow + 200,
          ttlMs,
          maxEntries,
          state: { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: 8003 },
        },
        storage
      );
      await writePreopSessionState(
        {
          apiOrigin: HIS_API_ORIGIN,
          patientId: "8004",
          signerNhanVienId: 4586,
          nowMs: baseNow + 300,
          ttlMs,
          maxEntries,
          state: { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: 8004 },
        },
        storage
      );

      assert.equal(storage._map.has(kExpired), false);
      assert.equal(storage._map.has(kLegacyNoTs), false);
      assert.equal(storage._map.has(buildPreopSessionKey(HIS_API_ORIGIN, "8002", 4586)), true);
      assert.equal(storage._map.has(buildPreopSessionKey(HIS_API_ORIGIN, "8003", 4586)), true);
      assert.equal(storage._map.has(buildPreopSessionKey(HIS_API_ORIGIN, "8004", 4586)), true);

      // Write 8005 -> LRU evicts 8002, keeps 8003, 8004, 8005, and NEVER touches kOtherOrigin
      await writePreopSessionState(
        {
          apiOrigin: HIS_API_ORIGIN,
          patientId: "8005",
          signerNhanVienId: 4586,
          nowMs: baseNow + 400,
          ttlMs,
          maxEntries,
          state: { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: 8005 },
        },
        storage
      );

      assert.equal(storage._map.has(buildPreopSessionKey(HIS_API_ORIGIN, "8002", 4586)), false);
      assert.equal(storage._map.has(buildPreopSessionKey(HIS_API_ORIGIN, "8003", 4586)), true);
      assert.equal(storage._map.has(buildPreopSessionKey(HIS_API_ORIGIN, "8004", 4586)), true);
      assert.equal(storage._map.has(buildPreopSessionKey(HIS_API_ORIGIN, "8005", 4586)), true);
      assert.equal(storage._map.has(kOtherOrigin), true);
    }
  });

  it("6. PERF-025: keeps fetchWithTimeout() active across stalled res.json()/res.text() body streams and clears inFlightByStorage on retry", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });

    const storage = createMemoryStorage();
    const token = createFakeJwt({ nhanVienId: 4586 });
    await writeBearerToken(storage, token, HIS_API_ORIGIN);

    // 6a. Stalled res.json() inside fetchStaffDirectory (headers arrive immediately, body hangs)
    let staffCall = 0;
    const staffFetch = async () => {
      staffCall += 1;
      if (staffCall === 1) {
        return {
          ok: true,
          status: 200,
          async json() {
            return new Promise(() => {});
          },
          async text() {
            return new Promise(() => {});
          },
        };
      }
      return createJsonResponse({ data: [{ id: 1, ma: "VD01", ten: "Bac Si Retry" }] });
    };

    const staffPromise = fetchStaffDirectory({
      fetchImpl: staffFetch,
      storage,
      timeoutMs: 250,
    });
    // Flush microtasks up to readResponseBodyWithSignal so setTimeout is registered & headers resolved
    for (let i = 0; i < 10; i += 1) {
      await Promise.resolve();
    }
    t.mock.timers.tick(250);
    const staffTimeoutRes = await staffPromise;
    assert.equal(staffTimeoutRes.ok, false);
    assert.equal(staffTimeoutRes.code, "TIMEOUT");

    // Subsequent retry must NOT be stuck on inFlightByStorage
    const staffRetryRes = await fetchStaffDirectory({
      fetchImpl: staffFetch,
      storage,
      timeoutMs: 250,
    });
    assert.equal(staffRetryRes.ok, true, staffRetryRes.message);
    assert.equal(staffRetryRes.data[0].ten, "Bac Si Retry");
    assert.equal(staffCall, 2);

    // 6b. Stalled phieu-in res.json() and stalled XML res.text() inside fetchLatestSurgery
    let surgeryCall = 0;
    const surgeryFetch = async (url) => {
      surgeryCall += 1;
      if (url.includes("/phieu-in/") && surgeryCall === 1) {
        return {
          ok: true,
          status: 200,
          async json() {
            return new Promise(() => {});
          },
        };
      }
      if (url.includes("/phieu-in/")) {
        return createJsonResponse({
          data: [
            {
              maPhieu: "P114",
              maBaoCao: "phieu_phau_thuat",
              dsSoPhieu: [
                {
                  soPhieu: "S1",
                  thoiGianThucHien: "2026-12-14 09:00:00",
                  dsDuongDan: ["xml/s1.xml"],
                },
              ],
            },
          ],
        });
      }
      if (url.includes("/files/xml/s1.xml")) {
        if (surgeryCall === 3) {
          return {
            ok: true,
            status: 200,
            async text() {
              return new Promise(() => {});
            },
          };
        }
        return createJsonResponse(
          "<root><duLieuKy>{\"chanDoan\":\"Thoat vi dia dem\",\"tenDichVu\":\"[PT] Giai ep\"}</duLieuKy></root>"
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const p1 = fetchLatestSurgery("597314", { fetchImpl: surgeryFetch, storage, timeoutMs: 200 });
    for (let i = 0; i < 10; i += 1) {
      await Promise.resolve();
    }
    t.mock.timers.tick(200);
    const r1 = await p1;
    assert.equal(r1.ok, false);
    assert.equal(r1.code, "TIMEOUT");

    const p2 = fetchLatestSurgery("597314", { fetchImpl: surgeryFetch, storage, timeoutMs: 200 });
    for (let i = 0; i < 10; i += 1) {
      await Promise.resolve();
    }
    t.mock.timers.tick(200);
    const r2 = await p2;
    assert.equal(r2.ok, false);
    assert.equal(r2.code, "TIMEOUT");

    const r3 = await fetchLatestSurgery("597314", { fetchImpl: surgeryFetch, storage, timeoutMs: 200 });
    assert.equal(r3.ok, true, r3.message);
    assert.equal(r3.data.chanDoan, "Thoat vi dia dem");
  });

  it("7. PERF-025: dispatches broadcastMucAProgress and broadcastPreopPipelineUpdate non-blockingly with rejection suppression & ordering", async () => {
    const emittedMucAPhases = [];
    const hangingRuntime = {
      sendMessage(msg) {
        if (msg.type === MESSAGE_TYPES.MUC_A_PROGRESS_UPDATED) {
          emittedMucAPhases.push(msg.phase);
        }
        // Never resolves and alternates with rejected/synchronous-throw behavior on direct calls
        return new Promise(() => {});
      },
    };
    const rejectingRuntime = {
      sendMessage() {
        return Promise.reject(new Error("Receiving end does not exist."));
      },
    };
    const throwingRuntime = {
      sendMessage() {
        throw new Error("Extension context invalidated.");
      },
    };

    // Direct helper smoke checks: return immediately without hanging or rejecting
    await Promise.all([
      broadcastMucAProgress(
        { apiOrigin: HIS_API_ORIGIN, patientId: "603797", phase: MUC_A_PHASES.CHECKING },
        { runtime: hangingRuntime }
      ),
      broadcastMucAProgress(
        { apiOrigin: HIS_API_ORIGIN, patientId: "603797", phase: MUC_A_PHASES.SAVING },
        { runtime: rejectingRuntime }
      ),
      broadcastMucAProgress(
        { apiOrigin: HIS_API_ORIGIN, patientId: "603797", phase: MUC_A_PHASES.DONE },
        { runtime: throwingRuntime }
      ),
      broadcastPreopPipelineUpdate(
        {
          apiOrigin: HIS_API_ORIGIN,
          webOrigin: HIS_WEB_ORIGIN,
          patientId: "597314",
          signerNhanVienId: 4586,
          pipelineState: { stage: PREOP_STAGES.CARE_CREATED },
        },
        { runtime: hangingRuntime }
      ),
      broadcastPreopPipelineUpdate(
        {
          apiOrigin: HIS_API_ORIGIN,
          webOrigin: HIS_WEB_ORIGIN,
          patientId: "597314",
          signerNhanVienId: 4586,
          pipelineState: { stage: PREOP_STAGES.CARE_CREATED },
        },
        { runtime: rejectingRuntime }
      ),
      broadcastPreopPipelineUpdate(
        {
          apiOrigin: HIS_API_ORIGIN,
          webOrigin: HIS_WEB_ORIGIN,
          patientId: "597314",
          signerNhanVienId: 4586,
          pipelineState: { stage: PREOP_STAGES.CARE_CREATED },
        },
        { runtime: throwingRuntime }
      ),
    ]);

    // End-to-end autoFillAndSignMucA completes despite hanging sendMessage and preserves phase order
    emittedMucAPhases.length = 0;
    const storage = createMemoryStorage();
    const token = createFakeJwt({ nhanVienId: 4586 });
    await writeBearerToken(storage, token, HIS_API_ORIGIN);

    let signedPostDone = false;
    const mucAFetch = async (url, init = {}) => {
      const method = (init.method ?? "GET").toUpperCase();
      if (url.includes("/nb-dot-dieu-tri/phieu-in/603797")) {
        return createJsonResponse({
          data: [
            {
              maPhieu: "P123",
              maBaoCao: "EMR_BA012",
              baoCaoId: 463,
              dsSoPhieu: [
                {
                  soPhieu: "603797",
                  trangThai: signedPostDone ? 10 : 0,
                  lichSuKyId: signedPostDone ? 999 : null,
                },
              ],
            },
          ],
        });
      }
      if (method === "GET" && url.includes("/nb-benh-an-muc-a/603797")) {
        return createJsonResponse({
          data: {
            id: 603797,
            nbDotDieuTriId: 603797,
            gioiTinh: 1,
            ngaySinh: "1985-04-12",
            lichSuKy: null,
          },
        });
      }
      if (method === "PUT" && url.endsWith("/api/his/v1/nb-benh-an-muc-a/603797")) {
        return createJsonResponse({ data: { id: 603797, nbDotDieuTriId: 603797, ngoaiKhoa: "Dau lung" } });
      }
      if (method === "POST" && url.endsWith("/api/his/v1/nv-lich-su-ky/trinh-ky")) {
        signedPostDone = true;
        return createJsonResponse("", 200);
      }
      throw new Error(`Unexpected URL: ${method} ${url}`);
    };

    const mucARes = await autoFillAndSignMucA(
      "603797",
      { ngoaiKhoa: "Dau lung lan chan", reasonOverride: "Dau lung" },
      {
        fetchImpl: mucAFetch,
        storage,
        runtime: hangingRuntime,
        nowDate: new Date(2026, 11, 14, 10, 0, 0),
        rng: () => 0.5,
      }
    );
    assert.equal(mucARes.ok, true, mucARes.message);
    assert.deepEqual(emittedMucAPhases, [
      MUC_A_PHASES.CHECKING,
      MUC_A_PHASES.SAVING,
      MUC_A_PHASES.SIGNING,
      MUC_A_PHASES.VERIFYING,
      MUC_A_PHASES.DONE,
    ]);

    // End-to-end runPreopCareLevel2 completes despite hanging sendMessage
    const preopMessages = [];
    const preopHangingRuntime = {
      sendMessage(msg) {
        preopMessages.push(msg);
        return new Promise(() => {});
      },
    };
    const careFetch = async (url, init = {}) => {
      const method = (init.method ?? "GET").toUpperCase();
      if (url.includes("/nb-dot-dieu-tri/noi-tru/597399")) {
        return createJsonResponse({
          data: {
            id: 597399,
            khoaNbId: 180,
            dsCdChinh: [{ id: 8606, ma: "M48.0", ten: "Hep ong song" }],
          },
        });
      }
      if (url.includes("/nb-dot-dieu-tri/597399")) {
        return createJsonResponse({
          data: { id: 597399, khoaNbId: 180, dsCdChinh: [{ id: 8606, ma: "M48.0", ten: "Hep ong song" }] },
        });
      }
      if (url.includes("/nb-chi-so-song")) {
        return createJsonResponse({ data: [{ id: 1, mach: 78, nhietDo: 36.7, huyetApTamThu: 120, huyetApTamTruong: 80 }] });
      }
      if (url.includes("/nb-to-dieu-tri/tong-hop?")) {
        return createJsonResponse({ data: [] });
      }
      if (method === "POST" && url.endsWith("/api/his/v1/nb-to-dieu-tri")) {
        return createJsonResponse({ data: { id: 1289901, nbDotDieuTriId: 597399 } });
      }
      throw new Error(`Unexpected URL: ${method} ${url}`);
    };

    const careRes = await runPreopCareLevel2(
      { nbDotDieuTriId: "597399", templateCase: TEMPLATE_CASES.LUNG },
      {
        fetchImpl: careFetch,
        storage,
        runtime: preopHangingRuntime,
        nowDate: new Date(2026, 11, 14, 10, 0, 0),
        nowMs: 1_700_000_000_000,
      }
    );
    assert.equal(careRes.ok, true, careRes.message);
    assert.equal(preopMessages.length, 1);
    assert.equal(preopMessages[0].type, MESSAGE_TYPES.PREOP_PIPELINE_UPDATED);
    assert.equal(preopMessages[0].pipelineState.stage, PREOP_STAGES.CARE_CREATED);

    // Explicitly flush a microtask so any unhandled rejection would surface inside test
    await Promise.resolve();
  });

  it("8. Static invariants: background zero dynamic import(), shared purity, no .toISOString, no top-level setTimeout destructuring, broadcast signature intact", () => {
    const bgFiles = fs.readdirSync(BG_DIR).filter((f) => f.endsWith(".js"));
    for (const file of bgFiles) {
      const code = stripJsComments(fs.readFileSync(path.join(BG_DIR, file), "utf8"));
      assert.equal(/\bimport\s*\(/.test(code), false, `Dynamic import() forbidden in ${file}`);
    }

    for (const rel of ["shared/constants.js", "shared/preop-domain.js"]) {
      const code = stripJsComments(fs.readFileSync(path.join(SRC_DIR, rel), "utf8"));
      assert.equal(/\bchrome\.|\bwindow\b|\bdocument\b/.test(code), false, `Purity violation in ${rel}`);
    }

    const preopDomainCode = stripJsComments(
      fs.readFileSync(path.join(SRC_DIR, "shared/preop-domain.js"), "utf8")
    );
    const preopServiceSrc = fs.readFileSync(path.join(BG_DIR, "preop-service.js"), "utf8");
    const preopServiceCode = stripJsComments(preopServiceSrc);
    assert.equal(preopDomainCode.includes(".toISOString"), false);
    assert.equal(preopServiceCode.includes(".toISOString"), false);

    const hisApiSrc = stripJsComments(fs.readFileSync(path.join(BG_DIR, "his-api-service.js"), "utf8"));
    assert.equal(/(?:const|let|var)\s*\{[^}]*\bsetTimeout\b[^}]*\}\s*=/.test(hisApiSrc), false);

    const broadcastMatch = preopServiceSrc.match(
      /export async function broadcastPreopPipelineUpdate[\s\S]*?\n\}/
    );
    assert.ok(broadcastMatch, "broadcastPreopPipelineUpdate must retain exported async function signature");
    assert.equal(/bearerToken|Authorization|\btabs\b/i.test(broadcastMatch[0]), false);
  });
});
