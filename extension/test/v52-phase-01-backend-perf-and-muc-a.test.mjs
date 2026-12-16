import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  CONFLICT_CHOICES,
  COVER_SHEET_API_PATH,
  COVER_SHEET_FORM_CODE,
  COVER_SHEET_REPORT_CODE,
  COVER_SHEET_REPORT_ID,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  MUC_A_API_PATH,
  MUC_A_EXCLUDED_FORM_CODES,
  MUC_A_FORM_CODE,
  MUC_A_REPORT_CODE,
  MUC_A_REPORT_ID,
  MUC_B_API_PATH,
  MUC_B_FORM_CODE,
  MUC_B_PHIEU_IN_QUERY,
  MUC_B_REPORT_CODE,
  MUC_B_REPORT_ID,
  PHIEU_IN_QUERY,
  STAFF_CATALOG_TTL_MS,
  STAFF_DIRECTORY_QUERY,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import {
  buildCoverSheetEditorUrl,
  buildMucAEditorUrl,
  extractMucASignStatus,
  selectMucAForm,
} from "../src/shared/cover-sheet-domain.js";
import {
  captureBearerFromHeaders,
  clearBearerToken,
  createMessageHandler,
  fetchLatestSurgery,
  fetchStaffDirectory,
  getBearerTokenStorageKey,
  getStaffCatalogStorageKey,
  getTokenCapturedAtStorageKey,
  readBearerToken,
  writeBearerToken,
} from "../src/background/his-api-service.js";
import {
  getConsultationContext,
  getConsultationExtractStatus,
} from "../src/background/consultation-service.js";
import {
  assignCoverSheetSigner,
  getCoverSheetStatus,
} from "../src/background/cover-sheet-service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_DIR = path.resolve(__dirname, "../src/shared");

function toBase64Url(obj) {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
}

function createFakeJwt({
  nhanVienId = 4586,
  user_name = "VD01263",
  full_name = "Bùi Hải Nam",
  exp = Math.floor(Date.now() / 1000) + 3600,
} = {}) {
  return `${toBase64Url({ alg: "RS256", typ: "JWT" })}.${toBase64Url({
    nhanVienId,
    user_name,
    full_name,
    exp,
  })}.sig`;
}

function createTrackedStorage(initialData = {}, backingMap = new Map(Object.entries(initialData))) {
  const stats = {
    getCalls: 0,
    setCalls: 0,
    removeCalls: 0,
    clearCalls: 0,
    lastRemovedKeys: null,
  };

  const storage = {
    async get(keys) {
      stats.getCalls += 1;
      await Promise.resolve();
      if (keys == null) {
        return Object.fromEntries(backingMap.entries());
      }
      const keyList = Array.isArray(keys)
        ? keys
        : typeof keys === "string"
          ? [keys]
          : Object.keys(keys);
      const out = {};
      for (const key of keyList) {
        if (backingMap.has(key)) {
          out[key] = backingMap.get(key);
        } else if (keys && typeof keys === "object" && !Array.isArray(keys) && key in keys) {
          out[key] = keys[key];
        }
      }
      return out;
    },
    async set(items) {
      stats.setCalls += 1;
      await Promise.resolve();
      for (const [key, value] of Object.entries(items ?? {})) {
        backingMap.set(key, value);
      }
    },
    async remove(keys) {
      stats.removeCalls += 1;
      const keyList = Array.isArray(keys) ? keys : [keys];
      stats.lastRemovedKeys = [...keyList];
      await Promise.resolve();
      for (const key of keyList) {
        backingMap.delete(key);
      }
    },
    async clear() {
      stats.clearCalls += 1;
      backingMap.clear();
    },
    stats,
    backingMap,
    snapshot() {
      return Object.fromEntries(backingMap.entries());
    },
  };

  return storage;
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createMucAGroup({
  signed = true,
  trangThai = signed ? 60 : 0,
  lichSuKyId = signed ? 3204424 : null,
  signerName = "Đinh Thế Hưng",
  signerId = 4615,
  dsSoPhieu = null,
} = {}) {
  return {
    id: 325,
    active: true,
    ma: MUC_A_FORM_CODE,
    ten: "Mục A - Bệnh án Ngoại khoa [HC]",
    baoCaoId: MUC_A_REPORT_ID,
    maBaoCao: MUC_A_REPORT_CODE,
    kySo: true,
    khongIn: false,
    apiBaoCao: MUC_A_API_PATH,
    dsSoPhieu: dsSoPhieu ?? [
      {
        baoCaoId: MUC_A_REPORT_ID,
        maBaoCao: MUC_A_REPORT_CODE,
        maPhieu: MUC_A_FORM_CODE,
        soCapKy: 1,
        soPhieu: "587722",
        trangThai,
        lichSuKyId,
        dsChuKy: signed
          ? [
              {
                chuKySo: 1,
                id: lichSuKyId ?? 3204424,
                nguoiKyId: signerId,
                tenNguoiKy: signerName,
                trangThai: 50,
                fileTruocKy: "ky/2026-11-26/truoc-ky/emr_ba012.xml",
                fileSauKy: "ky/2026-11-26/da-ky/emr_ba012.xml",
              },
            ]
          : [],
      },
    ],
  };
}

function createMucADecoyGroups() {
  return [
    {
      ma: "P117",
      ten: "Mục A - Bệnh án chung",
      baoCaoId: 460,
      maBaoCao: "EMR_BA002.1",
      apiBaoCao: MUC_A_API_PATH,
      dsSoPhieu: [
        {
          baoCaoId: 460,
          maBaoCao: "EMR_BA002.1",
          maPhieu: "P117",
          soPhieu: "587722",
          trangThai: 10,
          lichSuKyId: 9001,
        },
      ],
    },
    {
      ma: "P035",
      ten: "Bìa quyển Hồ sơ bệnh án",
      baoCaoId: 331,
      maBaoCao: "EMR_BA254",
      apiBaoCao: COVER_SHEET_API_PATH,
      dsSoPhieu: [{ baoCaoId: 331, maBaoCao: "EMR_BA254", maPhieu: "P035", trangThai: 10 }],
    },
    {
      ma: "P661",
      ten: "Mục A- Bệnh án đáy mắt",
      baoCaoId: 1202,
      maBaoCao: "EMR_BA369",
      apiBaoCao: MUC_A_API_PATH,
      dsSoPhieu: [{ baoCaoId: 1202, maBaoCao: "EMR_BA369", maPhieu: "P661", trangThai: 10 }],
    },
    {
      ma: "P647",
      ten: "Mục A - Bệnh án mắt bán phần trước",
      baoCaoId: 1214,
      maBaoCao: "EMR_BA026",
      apiBaoCao: MUC_A_API_PATH,
      dsSoPhieu: [{ baoCaoId: 1214, maBaoCao: "EMR_BA026", maPhieu: "P647", trangThai: 10 }],
    },
    {
      ma: "P627",
      ten: "Mục A - Bệnh án mắt Glocom",
      baoCaoId: 1201,
      maBaoCao: "EMR_BA027",
      apiBaoCao: "api/his/v1/nb-benh-an-muc-a-glocom",
      dsSoPhieu: [{ baoCaoId: 1201, maBaoCao: "EMR_BA027", maPhieu: "P627", trangThai: 10 }],
    },
    {
      ma: "P704",
      ten: "Mục A. Bệnh án mắt Lác, sụp mi",
      baoCaoId: 1902,
      maBaoCao: "EMR_BA023",
      apiBaoCao: MUC_A_API_PATH,
      dsSoPhieu: [{ baoCaoId: 1902, maBaoCao: "EMR_BA023", maPhieu: "P704", trangThai: 10 }],
    },
  ];
}

function createP478Group({ signed = false } = {}) {
  return {
    ma: COVER_SHEET_FORM_CODE,
    baoCaoId: COVER_SHEET_REPORT_ID,
    maBaoCao: COVER_SHEET_REPORT_CODE,
    kySo: true,
    khongIn: false,
    apiBaoCao: COVER_SHEET_API_PATH,
    dsSoPhieu: [
      {
        baoCaoId: COVER_SHEET_REPORT_ID,
        maBaoCao: COVER_SHEET_REPORT_CODE,
        maPhieu: COVER_SHEET_FORM_CODE,
        soPhieu: "587722",
        soCapKy: 1,
        trangThai: signed ? 10 : 0,
        lichSuKyId: signed ? 3300001 : null,
        dsChuKy: signed
          ? [
              {
                chuKySo: 1,
                id: 3300001,
                nguoiKyId: 4586,
                tenNguoiKy: "Bùi Hải Nam",
                trangThai: 10,
              },
            ]
          : [],
      },
    ],
  };
}

function createP116Group({ signed = false } = {}) {
  return {
    ma: MUC_B_FORM_CODE,
    baoCaoId: MUC_B_REPORT_ID,
    maBaoCao: MUC_B_REPORT_CODE,
    kySo: true,
    khongIn: false,
    apiBaoCao: MUC_B_API_PATH,
    dsSoPhieu: [
      {
        baoCaoId: MUC_B_REPORT_ID,
        maBaoCao: MUC_B_REPORT_CODE,
        maPhieu: MUC_B_FORM_CODE,
        soPhieu: "587722",
        trangThai: signed ? 10 : 0,
        lichSuKyId: signed ? 3300002 : null,
        dsChuKy: signed
          ? [
              {
                chuKySo: 1,
                id: 3300002,
                nguoiKyId: 4586,
                tenNguoiKy: "Bùi Hải Nam",
                trangThai: 10,
              },
            ]
          : [],
      },
    ],
  };
}

describe("v5.2 Phase 01: Background Performance Fast-Path & Mục A (P123)", () => {
  it("1. Registers webRequest filter with types:['xmlhttprequest'] and enforces O(1) tokenCacheByStorage burst fast-path, 401 eviction & WeakMap isolation", async () => {
    const capturedRegistrations = [];
    const originalAddListener = globalThis.chrome.webRequest.onSendHeaders.addListener;
    globalThis.chrome.webRequest.onSendHeaders.addListener = (cb, filter, extraInfoSpec) => {
      capturedRegistrations.push({ cb, filter, extraInfoSpec });
    };

    try {
      await import(`../src/background/service-worker.js?test=${Date.now()}`);
    } finally {
      globalThis.chrome.webRequest.onSendHeaders.addListener = originalAddListener;
    }

    assert.equal(capturedRegistrations.length, 1);
    const reg = capturedRegistrations[0];
    assert.deepEqual(reg.filter.types, ["xmlhttprequest"]);
    assert.deepEqual(
      [...reg.filter.urls].sort(),
      [`${HIS_API_ORIGIN}/api/*`, `${HIS_VDUH_API_ORIGIN}/api/*`].sort()
    );
    assert.deepEqual(reg.extraInfoSpec, ["requestHeaders", "extraHeaders"]);

    const jwtLan = createFakeJwt({ nhanVienId: 4586, user_name: "VD01263" });
    const jwtVduh = createFakeJwt({ nhanVienId: 5001, user_name: "VD02001" });
    const storageA = createTrackedStorage();
    const storageB = createTrackedStorage();

    // Cold concurrent 60-request burst on storageA: at most 1 get and 1 set
    const coldBurst = await Promise.all(
      Array.from({ length: 60 }, (_, idx) =>
        captureBearerFromHeaders(
          [{ name: idx % 2 === 0 ? "Authorization" : "authorization", value: `Bearer ${jwtLan}` }],
          storageA,
          { requestUrl: `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/${idx}` }
        )
      )
    );
    assert.equal(coldBurst.filter(Boolean).length, 1);
    assert.ok(storageA.stats.getCalls <= 1);
    assert.equal(storageA.stats.setCalls, 1);

    // Warm 60-request burst: 0 extra get/set IPCs
    const getsAfterCold = storageA.stats.getCalls;
    const warmBurst = await Promise.all(
      Array.from({ length: 60 }, () =>
        captureBearerFromHeaders(
          [{ name: "Authorization", value: `Bearer ${jwtLan}` }],
          storageA,
          { requestUrl: `${HIS_API_ORIGIN}/api/his/v1/dm-khoa/tong-hop` }
        )
      )
    );
    assert.equal(warmBurst.some(Boolean), false);
    assert.equal(storageA.stats.getCalls, getsAfterCold);
    assert.equal(storageA.stats.setCalls, 1);

    // WeakMap isolation: storageB still writes once independently
    const firstB = await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${jwtLan}` }],
      storageB,
      { apiOrigin: HIS_API_ORIGIN }
    );
    assert.equal(firstB, true);
    assert.equal(storageB.stats.setCalls, 1);

    // Multi-origin isolation + 401 eviction clears only failing origin's token cache
    await writeBearerToken(storageA, jwtVduh, HIS_VDUH_API_ORIGIN);
    const unauth = await fetchLatestSurgery("587722", {
      storage: storageA,
      apiOrigin: HIS_API_ORIGIN,
      fetchImpl: async () => new Response("Unauthorized", { status: 401 }),
    });
    assert.equal(unauth.ok, false);
    assert.equal(unauth.code, "UNAUTHORIZED");
    assert.equal(storageA.stats.removeCalls, 1);
    assert.equal(await readBearerToken(storageA, HIS_API_ORIGIN), null);
    assert.equal(await readBearerToken(storageA, HIS_VDUH_API_ORIGIN), jwtVduh);

    // Same JWT can be re-captured after 401 eviction (cache was invalidated)
    const reCaptured = await captureBearerFromHeaders(
      [{ name: "Authorization", value: `Bearer ${jwtLan}` }],
      storageA,
      { apiOrigin: HIS_API_ORIGIN }
    );
    assert.equal(reCaptured, true);

    // Reject untrusted URLs and empty/non-Bearer headers
    assert.equal(
      await captureBearerFromHeaders(
        [{ name: "Authorization", value: `Bearer ${jwtLan}` }],
        storageA,
        { requestUrl: "https://evil.example/api/test" }
      ),
      false
    );
    assert.equal(
      await captureBearerFromHeaders(
        [{ name: "Authorization", value: "Basic abc" }],
        storageA,
        { requestUrl: `${HIS_API_ORIGIN}/api/test` }
      ),
      false
    );
  });

  it("2. Batches GET_AUTH_STATUS into 1 storage.get() and implements 2-tier 15m Staff Cache with TTL, forceRefresh, 401 eviction & Consultation reuse", async () => {
    const t0 = Date.parse("2026-12-03T01:30:00+07:00");
    const expSec = Math.floor((t0 + 3600_000) / 1000);
    const lanJwt = createFakeJwt({
      nhanVienId: 1001,
      user_name: "VD01207",
      full_name: "Vũ Văn Cường",
      exp: expSec,
    });
    const vduhJwt = createFakeJwt({
      nhanVienId: 4586,
      user_name: "VD01263",
      full_name: "Bùi Hải Nam",
      exp: expSec,
    });

    const authStorage = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: lanJwt,
      [getTokenCapturedAtStorageKey(HIS_API_ORIGIN)]: 1000,
      [STORAGE_KEYS.BEARER_TOKEN]: lanJwt,
      [STORAGE_KEYS.TOKEN_CAPTURED_AT]: 1000,
      [getBearerTokenStorageKey(HIS_VDUH_API_ORIGIN)]: vduhJwt,
      [getTokenCapturedAtStorageKey(HIS_VDUH_API_ORIGIN)]: 2000,
    });

    const handler = createMessageHandler({
      storage: authStorage,
      runtimeId: "ext-v52",
      nowMs: t0,
    });

    const authRes = await new Promise((resolve) => {
      const keepOpen = handler(
        { type: MESSAGE_TYPES.GET_AUTH_STATUS },
        { id: "ext-v52", origin: "chrome-extension://ext-v52" },
        resolve
      );
      assert.equal(keepOpen, true);
    });
    assert.equal(authRes.ok, true);
    assert.equal(authRes.apiOrigin, HIS_VDUH_API_ORIGIN);
    assert.equal(authRes.origins.length, 2);
    assert.equal(authStorage.stats.getCalls, 1);

    // 2-tier Staff Directory Cache lifecycle
    const backingMap = new Map();
    const storage1 = createTrackedStorage({}, backingMap);
    await writeBearerToken(storage1, lanJwt, HIS_API_ORIGIN);
    let staffFetchCount = 0;
    let staffVersion = 1;

    const makeStaffFetch = () => async (url) => {
      if (url.includes("/dm-nhan-vien/tong-hop")) {
        staffFetchCount += 1;
        return jsonResponse({
          code: 0,
          data: [
            {
              id: 4586,
              ma: "VD01263",
              ten: `Bùi Hải Nam v${staffVersion}`,
              tenChucVu: "Bác sĩ",
            },
            {
              id: 1001,
              ma: "VD01207",
              ten: `Vũ Văn Cường v${staffVersion}`,
              tenChucVu: "Phó trưởng khoa",
            },
          ],
        });
      }
      if (url.includes("/nb-dot-dieu-tri/noi-tru/587722")) {
        return jsonResponse({
          code: 0,
          data: {
            id: 587722,
            gioiTinh: 1,
            tuoi: 45,
            khoaNbId: 180,
            tenKhoaNb: "Phẫu thuật Cột sống",
            khoaNbVietTat: "PTCS",
          },
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const fetchImpl = makeStaffFetch();

    // Concurrent cold burst -> deduplicated to 1 HTTP request
    const [cold1, cold2] = await Promise.all([
      fetchStaffDirectory({ storage: storage1, fetchImpl, nowMs: t0 }),
      fetchStaffDirectory({ storage: storage1, fetchImpl, nowMs: t0 }),
    ]);
    assert.equal(cold1.ok, true);
    assert.equal(cold2.ok, true);
    assert.equal(staffFetchCount, 1);
    assert.deepEqual(Object.keys(cold1.data[0]).sort(), [
      "id",
      "label",
      "ma",
      "ten",
      "tenChucVu",
    ]);

    const expectedStaffKey = getStaffCatalogStorageKey(HIS_API_ORIGIN);
    assert.equal(expectedStaffKey, `${STORAGE_KEYS.STAFF_CATALOG_ORIGIN_PREFIX}${HIS_API_ORIGIN}`);
    assert.equal(backingMap.get(expectedStaffKey)?.expiresAt, t0 + STAFF_CATALOG_TTL_MS);

    // Tier 1 RAM hit: 0 HTTP calls, 0 storage.get calls
    const getsBeforeTier1 = storage1.stats.getCalls;
    const tier1Res = await fetchStaffDirectory({
      storage: storage1,
      fetchImpl,
      nowMs: t0 + 60_000,
    });
    assert.equal(tier1Res.ok, true);
    assert.equal(tier1Res.data[0].ten, "Bùi Hải Nam v1");
    assert.equal(staffFetchCount, 1);
    assert.equal(storage1.stats.getCalls, getsBeforeTier1);

    // Tier 2 session hit across cold SW restart (fresh storage wrapper on same backingMap)
    const storage2 = createTrackedStorage({}, backingMap);
    const tier2Res = await fetchStaffDirectory({
      storage: storage2,
      fetchImpl,
      nowMs: t0 + STAFF_CATALOG_TTL_MS - 1,
    });
    assert.equal(tier2Res.ok, true);
    assert.equal(tier2Res.data[0].ten, "Bùi Hải Nam v1");
    assert.equal(staffFetchCount, 1);
    assert.equal(storage2.stats.getCalls, 1);

    // Consultation context reuses cached Staff Directory (0 extra /dm-nhan-vien/tong-hop requests)
    const consultCtx = await getConsultationContext(
      {
        nbDotDieuTriId: "587722",
        settings: {
          consultationChairCode: "VD01244",
          consultationChairName: "Đỗ Mạnh Hùng",
          consultationSurgeonCode: "VD01244",
          consultationSurgeonName: "Đỗ Mạnh Hùng",
          consultationSecretaryCode: "",
          consultationSecretaryName: "",
        },
      },
      { storage: storage2, fetchImpl, nowMs: t0 + 120_000 }
    );
    assert.equal(consultCtx.ok, true);
    assert.equal(consultCtx.data.staff.thuKy.code, "VD01207");
    assert.equal(consultCtx.data.staff.thuKy.source, "catalog");
    assert.equal(consultCtx.data.staff.thuKy.name, "Vũ Văn Cường v1");
    assert.equal(staffFetchCount, 1);

    // Lazy 15m TTL expiration overwrites Tier 2 in 1 storage.set() IPC on success (0 removeCalls)
    staffVersion = 2;
    const setsBeforeTtlRefresh = storage2.stats.setCalls;
    const expiredRes = await fetchStaffDirectory({
      storage: storage2,
      fetchImpl,
      nowMs: t0 + STAFF_CATALOG_TTL_MS,
    });
    assert.equal(expiredRes.ok, true);
    assert.equal(expiredRes.data[0].ten, "Bùi Hải Nam v2");
    assert.equal(staffFetchCount, 2);
    assert.equal(storage2.stats.removeCalls, 0);
    assert.equal(storage2.stats.setCalls, setsBeforeTtlRefresh + 1);

    // forceRefresh: true via createMessageHandler bypasses warm Tier 1 & Tier 2
    staffVersion = 3;
    const msgHandler = createMessageHandler({
      storage: storage2,
      fetchImpl,
      runtimeId: "ext-v52",
      nowMs: t0 + STAFF_CATALOG_TTL_MS + 1000,
    });
    const forcedRes = await new Promise((resolve) => {
      msgHandler(
        { type: MESSAGE_TYPES.GET_STAFF_DIRECTORY, forceRefresh: true },
        { id: "ext-v52", origin: "chrome-extension://ext-v52" },
        resolve
      );
    });
    assert.equal(forcedRes.ok, true);
    assert.equal(forcedRes.data[0].ten, "Bùi Hải Nam v3");
    assert.equal(staffFetchCount, 3);

    // Non-cached error responses (500) do not poison cache
    const failingStorage = createTrackedStorage();
    await writeBearerToken(failingStorage, lanJwt, HIS_API_ORIGIN);
    const errRes = await fetchStaffDirectory({
      storage: failingStorage,
      fetchImpl: async () => new Response("Server Error", { status: 500 }),
      nowMs: t0,
    });
    assert.equal(errRes.ok, false);
    assert.equal(errRes.code, "API_ERROR");
    assert.equal(failingStorage.backingMap.has(expectedStaffKey), false);

    // 401 eviction on clearBearerToken removes token + staff cache in 1 remove() call
    const authFailRes = await fetchStaffDirectory({
      storage: storage2,
      forceRefresh: true,
      fetchImpl: async () => new Response("Unauthorized", { status: 401 }),
      nowMs: t0 + STAFF_CATALOG_TTL_MS + 2000,
    });
    assert.equal(authFailRes.ok, false);
    assert.equal(authFailRes.code, "UNAUTHORIZED");
    assert.equal(storage2.stats.removeCalls, 1);
    assert.equal(backingMap.has(expectedStaffKey), false);
    assert.equal(await readBearerToken(storage2, HIS_API_ORIGIN), null);

    // Re-seed token after 401 -> must hit network (Tier 1 was also cleared)
    await writeBearerToken(storage2, lanJwt, HIS_API_ORIGIN);
    staffVersion = 4;
    const postEvictRes = await fetchStaffDirectory({
      storage: storage2,
      fetchImpl,
      nowMs: t0 + STAFF_CATALOG_TTL_MS + 3000,
    });
    assert.equal(postEvictRes.ok, true);
    assert.equal(postEvictRes.data[0].ten, "Bùi Hải Nam v4");
    assert.equal(staffFetchCount, 4);
  });

  it("3. Executes hybrid getConsultationExtractStatus (1 RTT on unsigned latest vs parallel tail scan with totalConsultationsCount)", async () => {
    const nowMs = Date.parse("2026-12-03T01:30:00+07:00");
    const token = createFakeJwt({ exp: Math.floor((nowMs + 3600_000) / 1000) });
    const storage = createTrackedStorage();
    await writeBearerToken(storage, token, HIS_API_ORIGIN);

    const makeP205Payload = (signed) => ({
      code: 0,
      data: [
        {
          ma: "P205",
          maBaoCao: "trich_bien_ban",
          baoCaoId: 41,
          dsSoPhieu: [
            {
              maPhieu: "P205",
              maBaoCao: "trich_bien_ban",
              baoCaoId: 41,
              trangThai: signed ? 10 : 0,
              lichSuKyId: signed ? 88801 : null,
              dsChuKy: signed
                ? [{ chuKySo: 1, id: 88801, nguoiKyId: 4586, tenNguoiKy: "Bùi Hải Nam" }]
                : [],
            },
          ],
        },
      ],
    });

    const records5 = [
      { id: 101, thoiGianThucHien: "2026-12-01T10:00:00+07:00" },
      { id: 102, thoiGianThucHien: "2026-12-01T11:00:00+07:00" },
      { id: 103, thoiGianThucHien: "2026-12-01T12:00:00+07:00" },
      { id: 104, thoiGianThucHien: "2026-12-01T13:00:00+07:00" },
      { id: 105, thoiGianThucHien: "2026-12-02T18:00:00+07:00" },
    ];

    // Case A: 0 consultations -> totalConsultationsCount: 0
    const emptyRes = await getConsultationExtractStatus("587722", {
      storage,
      nowMs,
      fetchImpl: async () => jsonResponse({ code: 0, data: [] }),
    });
    assert.equal(emptyRes.ok, true);
    assert.equal(emptyRes.data.totalConsultationsCount, 0);

    // Case B: Newest (105) unsigned -> 1 phieu-in request only, totalConsultationsCount: 5
    const callsUnsigned = [];
    const unsignedFirstRes = await getConsultationExtractStatus("587722", {
      storage,
      nowMs,
      fetchImpl: async (url) => {
        callsUnsigned.push(url);
        if (url.includes("/nb-bien-ban-hoi-chan?")) {
          return jsonResponse({ code: 0, data: records5 });
        }
        if (url.includes("chiDinhTuDichVuId=105")) {
          return jsonResponse(makeP205Payload(false));
        }
        throw new Error(`Unexpected extra tail fetch: ${url}`);
      },
    });
    assert.equal(unsignedFirstRes.ok, true);
    assert.equal(unsignedFirstRes.data.targetConsultation.id, "105");
    assert.equal(unsignedFirstRes.data.totalConsultationsCount, 5);
    assert.equal(callsUnsigned.length, 2);

    // Case C: 7 consultations, newest (107) signed, tail [106, 105, 104, 103] scanned concurrently in Promise.all
    const records7 = [
      ...records5,
      { id: 106, thoiGianThucHien: "2026-12-02T19:00:00+07:00" },
      { id: 107, thoiGianThucHien: "2026-12-02T20:00:00+07:00" },
    ];
    let inFlight = 0;
    let inFlightPeak = 0;
    const scannedIds = [];

    const parallelRes = await getConsultationExtractStatus("587722", {
      storage,
      nowMs,
      fetchImpl: async (url) => {
        if (url.includes("/nb-bien-ban-hoi-chan?")) {
          return jsonResponse({ code: 0, data: records7 });
        }
        const match = url.match(/chiDinhTuDichVuId=(\d+)/);
        const id = match?.[1];
        scannedIds.push(id);
        inFlight += 1;
        inFlightPeak = Math.max(inFlightPeak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 10));
        inFlight -= 1;

        // 107 signed, 106 signed, 105 unsigned, 104 signed, 103 unsigned -> must pick 105 chronologically
        const isSigned = id === "107" || id === "106" || id === "104";
        return jsonResponse(makeP205Payload(isSigned));
      },
    });

    assert.equal(parallelRes.ok, true);
    assert.ok(inFlightPeak >= 2, `Expected concurrent tail scan, got inFlightPeak=${inFlightPeak}`);
    assert.equal(inFlightPeak, 4);
    assert.deepEqual(scannedIds, ["107", "106", "105", "104", "103"]);
    assert.equal(parallelRes.data.targetConsultation.id, "105");
    assert.equal(parallelRes.data.latestConsultation.id, "107");
    assert.equal(parallelRes.data.totalConsultationsCount, 7);

    // Case D: Error propagation from parallel tail scan (401 clears token and returns UNAUTHORIZED)
    const errRes = await getConsultationExtractStatus("587722", {
      storage,
      nowMs,
      fetchImpl: async (url) => {
        if (url.includes("/nb-bien-ban-hoi-chan?")) {
          return jsonResponse({ code: 0, data: records5 });
        }
        if (url.includes("chiDinhTuDichVuId=105")) {
          return jsonResponse(makeP205Payload(true));
        }
        if (url.includes("chiDinhTuDichVuId=103")) {
          return new Response("Unauthorized", { status: 401 });
        }
        return jsonResponse(makeP205Payload(true));
      },
    });
    assert.equal(errRes.ok, false);
    assert.equal(errRes.code, "UNAUTHORIZED");
  });

  it("4. Enforces MUC_A_* purity, CONFLICT_CHOICES, selectMucAForm decoy rejection, extractMucASignStatus & buildMucAEditorUrl", () => {
    const constantsSrc = fs.readFileSync(path.join(SHARED_DIR, "constants.js"), "utf8");
    const domainSrc = fs.readFileSync(path.join(SHARED_DIR, "cover-sheet-domain.js"), "utf8");
    for (const [name, src] of [
      ["constants.js", constantsSrc],
      ["cover-sheet-domain.js", domainSrc],
    ]) {
      const codeOnly = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      assert.equal(/\b(window|document)\b|chrome\./.test(codeOnly), false, `${name} must stay pure`);
    }

    assert.equal(Object.isFrozen(CONFLICT_CHOICES), true);
    assert.equal(CONFLICT_CHOICES.CANCEL, "cancel");
    assert.equal(Object.isFrozen(MUC_A_EXCLUDED_FORM_CODES), true);
    assert.equal(MUC_A_FORM_CODE, "P123");
    assert.equal(MUC_A_REPORT_CODE, "EMR_BA012");
    assert.equal(MUC_A_REPORT_ID, 463);

    // Reject decoy-only payload (P117, P035, eye decoys)
    assert.equal(selectMucAForm({ code: 0, data: createMucADecoyGroups() }), null);

    // Select P123 alongside all decoys and extract signed state (60 / 3204424)
    const mixedPayload = {
      code: 0,
      data: [...createMucADecoyGroups(), createMucAGroup({ signed: true })],
    };
    const selected = selectMucAForm(mixedPayload);
    assert.ok(selected);
    assert.equal(selected.maPhieu, "P123");
    assert.equal(selected.maBaoCao, "EMR_BA012");
    assert.equal(selected.baoCaoId, 463);
    assert.equal(selected.trangThai, 60);
    assert.equal(selected.lichSuKyId, 3204424);

    const signedStatus = extractMucASignStatus(selected);
    assert.equal(signedStatus.signed, true);
    assert.equal(signedStatus.trangThai, 60);
    assert.equal(signedStatus.lichSuKyId, 3204424);
    assert.equal(signedStatus.signerName, "Đinh Thế Hưng");

    // Unsigned P123 + newest dsSoPhieu selection
    const multiEntry = selectMucAForm({
      code: 0,
      data: [
        createMucAGroup({
          dsSoPhieu: [
            {
              baoCaoId: 463,
              maBaoCao: "EMR_BA012",
              maPhieu: "P123",
              thoiGianThucHien: "2026-11-25T08:00:00+07:00",
              trangThai: 60,
              lichSuKyId: 111,
            },
            {
              baoCaoId: 463,
              maBaoCao: "EMR_BA012",
              maPhieu: "P123",
              thoiGianThucHien: "2026-12-01T08:00:00+07:00",
              trangThai: 0,
              lichSuKyId: null,
              dsChuKy: [],
            },
          ],
        }),
      ],
    });
    assert.equal(extractMucASignStatus(multiEntry).signed, false);
    assert.equal(extractMucASignStatus(null).signed, false);

    // Editor URL parity across LAN & his.vduh.org (with and without formMeta)
    const expectedLanUrl =
      `${HIS_WEB_ORIGIN}/editor/bao-cao/EMR_BA012/587722` +
      "?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P123&nbDotDieuTriId=587722&baoCaoId=463&khongIn=false";
    const expectedVduhUrl =
      `${HIS_VDUH_ORIGIN}/editor/bao-cao/EMR_BA012/587722` +
      "?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P123&nbDotDieuTriId=587722&baoCaoId=463&khongIn=false";

    assert.equal(buildMucAEditorUrl("587722", selected, HIS_WEB_ORIGIN), expectedLanUrl);
    assert.equal(buildMucAEditorUrl("587722", null, HIS_VDUH_ORIGIN), expectedVduhUrl);
  });

  it("5. Piggybacks read-only mucA in getCoverSheetStatus & assignCoverSheetSigner (200->201 fallback, allSigned invariance, partial failure & 0 /nb-benh-an-muc-a calls)", async () => {
    const nowMs = Date.parse("2026-12-03T01:30:00+07:00");
    const token = createFakeJwt({
      nhanVienId: 4586,
      user_name: "VD01263",
      full_name: "Bùi Hải Nam",
      exp: Math.floor((nowMs + 3600_000) / 1000),
    });
    const storage = createTrackedStorage();
    await writeBearerToken(storage, token, HIS_VDUH_ORIGIN);

    // Scenario A: 200 has P478 + P116 (both signed) WITHOUT P123 -> falls back to 201 for P123 (unsigned)
    const callsA = [];
    const fetchA = async (url) => {
      callsA.push(url);
      if (url.includes(PHIEU_IN_QUERY)) {
        return jsonResponse({
          code: 0,
          data: [createP478Group({ signed: true }), createP116Group({ signed: true })],
        });
      }
      if (url.includes(MUC_B_PHIEU_IN_QUERY)) {
        return jsonResponse({
          code: 0,
          data: [
            createP478Group({ signed: true }),
            createP116Group({ signed: true }),
            createMucAGroup({ signed: false }),
          ],
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    };

    const statusA = await getCoverSheetStatus("587722", {
      storage,
      fetchImpl: fetchA,
      apiOrigin: HIS_VDUH_ORIGIN,
      webOrigin: HIS_VDUH_ORIGIN,
      nowMs,
    });
    assert.equal(statusA.ok, true);
    assert.equal(statusA.data.allSigned, true);
    assert.equal(statusA.data.mucA.exists, true);
    assert.equal(statusA.data.mucA.signed, false);
    assert.equal(statusA.data.mucA.status, "unsigned");
    assert.equal(
      statusA.data.mucA.editorUrl,
      `${HIS_VDUH_ORIGIN}/editor/bao-cao/EMR_BA012/587722?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P123&nbDotDieuTriId=587722&baoCaoId=463&khongIn=false`
    );
    assert.equal(callsA.length, 2);
    assert.equal(callsA.some((u) => u.includes("nb-benh-an-muc-a")), false);

    // Scenario B: P478 + P116 signed, P123 signed in 201 -> assignCoverSheetSigner keeps editorUrl on P478 and zero writes
    const signAlreadyRes = await assignCoverSheetSigner("587722", {
      storage,
      nowMs,
      apiOrigin: HIS_VDUH_ORIGIN,
      webOrigin: HIS_VDUH_ORIGIN,
      fetchImpl: async (url) => {
        if (url.includes(PHIEU_IN_QUERY)) {
          return jsonResponse({
            code: 0,
            data: [createP478Group({ signed: true }), createP116Group({ signed: true })],
          });
        }
        if (url.includes(MUC_B_PHIEU_IN_QUERY)) {
          return jsonResponse({
            code: 0,
            data: [createMucAGroup({ signed: true })],
          });
        }
        throw new Error(`Unexpected write/fetch: ${url}`);
      },
    });
    assert.equal(signAlreadyRes.ok, true);
    assert.equal(signAlreadyRes.status, "already_signed");
    assert.equal(signAlreadyRes.data.allSigned, true);
    assert.equal(
      signAlreadyRes.data.editorUrl,
      buildCoverSheetEditorUrl("587722", null, HIS_VDUH_ORIGIN)
    );
    assert.equal(signAlreadyRes.data.mucA.signed, true);
    assert.equal(signAlreadyRes.data.mucA.status, "signed");

    // Scenario C: Post-check uses includeMucA: false (no extra 201 when P478-only is signed and P123/P116 absent)
    const callsC = [];
    let p478SignedC = false;
    const signP478OnlyRes = await assignCoverSheetSigner("587722", {
      storage,
      nowMs,
      apiOrigin: HIS_VDUH_ORIGIN,
      webOrigin: HIS_VDUH_ORIGIN,
      uuidGenerator: () => "uuid-52-01",
      fetchImpl: async (url, init = {}) => {
        const method = init.method || "GET";
        callsC.push({ method, url });
        if (url.includes("nb-benh-an-muc-a")) {
          throw new Error("Must never call nb-benh-an-muc-a");
        }
        if (url.includes("/phieu-in/")) {
          return jsonResponse({
            code: 0,
            data: [createP478Group({ signed: p478SignedC })],
          });
        }
        if (url.includes(`/${COVER_SHEET_API_PATH}/587722`) && method === "GET") {
          return jsonResponse({ code: 0, data: { id: 587722, cdVaoDieuTriId: 15353 } });
        }
        if (url.includes(`/${COVER_SHEET_API_PATH}/587722`) && method === "PUT") {
          return jsonResponse({ code: 0, data: JSON.parse(init.body) });
        }
        if (url.endsWith("/nv-lich-su-ky/trinh-ky") && method === "POST") {
          const body = JSON.parse(init.body);
          assert.notEqual(body.baoCaoId, MUC_A_REPORT_ID);
          p478SignedC = true;
          return new Response("", { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      },
    });
    assert.equal(signP478OnlyRes.ok, true);
    assert.equal(signP478OnlyRes.status, "assigned");
    assert.equal(signP478OnlyRes.data.mucA.exists, false);
    assert.equal(signP478OnlyRes.data.mucA.status, "missing_form");
    // Step 1 (200 + 201), GET/PUT P478, POST trinh-ky, Post-check (200 ONLY, 0 extra 201)
    assert.equal(
      callsC.filter((c) => c.url.includes("/phieu-in/") && c.url.includes(MUC_B_PHIEU_IN_QUERY)).length,
      1,
      "Post-check must not repeat 201 fallback when includeMucB is false"
    );

    // Scenario D: Partial Mục B failure still attaches data.mucA
    const partialRes = await assignCoverSheetSigner("587722", {
      storage,
      nowMs,
      apiOrigin: HIS_VDUH_ORIGIN,
      webOrigin: HIS_VDUH_ORIGIN,
      fetchImpl: async (url, init = {}) => {
        const method = init.method || "GET";
        if (url.includes(PHIEU_IN_QUERY)) {
          return jsonResponse({
            code: 0,
            data: [createP478Group({ signed: true }), createP116Group({ signed: false })],
          });
        }
        if (url.includes(MUC_B_PHIEU_IN_QUERY)) {
          return jsonResponse({
            code: 0,
            data: [createMucAGroup({ signed: false })],
          });
        }
        if (url.includes(`/${MUC_B_API_PATH}/587722`) && method === "GET") {
          return jsonResponse({ code: 0, data: { id: 587722 } });
        }
        if (url.includes(`/${MUC_B_API_PATH}/587722`) && method === "PUT") {
          return new Response("Boom", { status: 500 });
        }
        return new Response("Not Found", { status: 404 });
      },
    });
    assert.equal(partialRes.ok, false);
    assert.equal(partialRes.partial, true);
    assert.equal(partialRes.data.mucA.exists, true);
    assert.equal(partialRes.data.mucA.signed, false);
    assert.equal(partialRes.data.mucA.status, "unsigned");
  });
});
