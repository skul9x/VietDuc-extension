import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CLINIC_DEFAULT_CONSULTATION_DEPARTMENT,
  EXTRACT_LEVEL1_DIGITAL_SIGNED_STATE,
  EXTRACT_PHIEU_IN_QUERY,
  HIS_API_ORIGIN,
  HIS_SHARED_WORKFLOW_SCOPE,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  P205_L2_BATCH_STAGGER_MS,
  P205_L2_ITEM_STATUSES,
  P205_L2_QUEUE_TTL_MS,
} from "../src/shared/constants.js";
import {
  getP205L2BatchStateStorageKey,
  getP205L2QueueStorageKey,
} from "../src/shared/consultation-domain.js";
import {
  addP205L2QueueItem,
  clearP205L2Queue,
  getConsultationContext,
  getConsultationExtractStatus,
  getP205L2QueueState,
  removeP205L2QueueItemFromStorage,
  runP205L2BatchSign,
  signConsultationExtract,
} from "../src/background/consultation-service.js";
import {
  createMessageHandler,
  readBearerToken,
  writeBearerToken,
} from "../src/background/his-api-service.js";
import { initContentApp } from "../src/content/content-main.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = path.resolve(__dirname, "..");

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

function createTrackedStorage(initial = {}, { jitterMs = 0 } = {}) {
  const map = new Map(Object.entries(initial));
  const stats = { getCalls: 0, setCalls: 0, removeCalls: 0, setLog: [] };

  const maybeDelay = () =>
    jitterMs > 0 ? new Promise((resolve) => setTimeout(resolve, jitterMs)) : Promise.resolve();

  return {
    _map: map,
    stats,
    async get(keys) {
      stats.getCalls += 1;
      await maybeDelay();
      if (keys == null) {
        return Object.fromEntries(map.entries());
      }
      const list = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
      const out = {};
      for (const key of list) {
        if (map.has(key)) {
          out[key] = structuredClone(map.get(key));
        }
      }
      return out;
    },
    async set(items) {
      stats.setCalls += 1;
      stats.setLog.push(Object.keys(items ?? {}));
      await maybeDelay();
      for (const [key, value] of Object.entries(items ?? {})) {
        map.set(key, structuredClone(value));
      }
    },
    async remove(keys) {
      stats.removeCalls += 1;
      const list = Array.isArray(keys) ? keys : [keys];
      for (const key of list) {
        map.delete(key);
      }
    },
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

function buildP205PhieuInPayload({
  consultationId,
  l1Assigned = true,
  l1DigitallySigned = false,
  l2Assigned = false,
  lichSuKyId = 3624976,
  l1SignerId = 4586,
  l1SignerName = "Bùi Hải Nam",
  l2SignerId = null,
  l2SignerName = null,
  includeP205 = true,
} = {}) {
  if (!includeP205) {
    return { code: 0, data: [] };
  }

  const dsChuKy = [];
  if (l1Assigned) {
    dsChuKy.push({
      id: lichSuKyId,
      chuKySo: 1,
      trangThai: l1DigitallySigned ? EXTRACT_LEVEL1_DIGITAL_SIGNED_STATE : 10,
      quyenKyId: 3,
      nguoiKyId: l1SignerId,
      tenNguoiKy: l1SignerName,
      fileSauKy: l1DigitallySigned ? "bao-cao/2026-12-12/p205-signed.pdf" : null,
    });
  }
  if (l1Assigned) {
    dsChuKy.push({
      id: lichSuKyId,
      chuKySo: 2,
      trangThai: 10,
      quyenKyId: 2202,
      nguoiKyId: l2Assigned ? l2SignerId : null,
      tenNguoiKy: l2Assigned ? l2SignerName : null,
      fileSauKy: null,
    });
  }

  return {
    code: 0,
    data: [
      {
        id: 503,
        ma: "P205",
        baoCaoId: 41,
        maBaoCao: "trich_bien_ban",
        dsSoPhieu: [
          {
            baoCaoId: 41,
            maBaoCao: "trich_bien_ban",
            maPhieu: "P205",
            soCapKy: 2,
            soPhieu: String(consultationId),
            lichSuKyId: l1Assigned ? lichSuKyId : null,
            trangThai: l1DigitallySigned ? 50 : l1Assigned ? 10 : 0,
            quyenKyTiepTheoId: l1DigitallySigned ? 2202 : 3,
            dsChuKy,
          },
        ],
      },
    ],
  };
}

async function invokeHandler(handler, message, sender) {
  return new Promise((resolve) => {
    let keepOpen = false;
    let settled = false;
    let capturedResponse;

    keepOpen = handler(message, sender, (response) => {
      capturedResponse = response;
      settled = true;
      queueMicrotask(() => resolve({ keepOpen, response: capturedResponse }));
    });

    if (keepOpen === false && settled) {
      return;
    }
  });
}

describe("v5.14 Phase 02: Background P205 L2 Batch Queue, Mutex, Crash Recovery & Clinic Context", () => {
  const nowMs = Date.parse("2026-12-12T20:00:00+07:00");
  const validJwt = createFakeJwt({
    nhanVienId: 4586,
    user_name: "VD01263",
    full_name: "Bùi Hải Nam",
    exp: Math.floor((nowMs + 3600_000) / 1000),
  });

  const sampleStaffCatalog = {
    code: 0,
    data: [
      { id: 4564, ma: "BM055", ten: "Đinh Ngọc Sơn", taiKhoan: "BM055" },
      { id: 4585, ma: "VD01244", ten: "Đỗ Mạnh Hùng", taiKhoan: "VD01244" },
      { id: 4586, ma: "VD01263", ten: "Bùi Hải Nam", taiKhoan: "VD01263" },
    ],
  };

  const samplePermission2202 = {
    code: 0,
    data: [
      { id: 4564, ma: "BM055", ten: "Đinh Ngọc Sơn", taiKhoan: "BM055" },
      { id: 4585, ma: "VD01244", ten: "Đỗ Mạnh Hùng", taiKhoan: "VD01244" },
      { id: 4584, ma: "VD01207", ten: "Vũ Văn Cường", taiKhoan: "VD01207" },
    ],
  };

  it("1. Clinic consultation context skips /noi-tru/, supports outpatient fallback, forces Spine Center, and preserves inpatient compatibility", async () => {
    // 1a. routeType === "clinic_consultation": 0 requests to /noi-tru/, fetches /nb-dot-dieu-tri/609248, forces id:180
    {
      const storage = createTrackedStorage();
      await writeBearerToken(storage, validJwt, HIS_API_ORIGIN);
      const urls = [];
      const fetchImpl = async (url) => {
        urls.push(url);
        if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/609248`) {
          return makeJsonResponse({
            code: 0,
            data: {
              id: 609248,
              noiTru: false,
              gioiTinh: 2,
              ngaySinh: "1981-05-10T00:00:00+07:00",
              khoa: { id: 187, ma: "KKB", ten: "KHOA KHÁM BỆNH", vietTat: "KKB" },
            },
          });
        }
        if (url.includes("/dm-nhan-vien/tong-hop")) {
          return makeJsonResponse(sampleStaffCatalog);
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      const res = await getConsultationContext(
        {
          nbDotDieuTriId: "609248",
          routeType: "clinic_consultation",
          settings: {
            consultationChairCode: "VD01244",
            consultationChairName: "Đỗ Mạnh Hùng",
            consultationSurgeonCode: "VD01244",
            consultationSurgeonName: "Đỗ Mạnh Hùng",
          },
        },
        { fetchImpl, storage, settingsStorage: createTrackedStorage(), nowMs }
      );

      assert.equal(res.ok, true);
      assert.equal(urls.some((u) => u.includes("/noi-tru/")), false);
      assert.equal(urls.some((u) => u.endsWith("/nb-dot-dieu-tri/609248")), true);
      assert.equal(res.data.patientId, "609248");
      assert.equal(res.data.demographics.phrase, "Nữ 45 tuổi");
      assert.deepEqual(res.data.department, CLINIC_DEFAULT_CONSULTATION_DEPARTMENT);
      assert.equal(res.data.department.id, 180);
      assert.equal(res.data.department.name, "TRUNG TÂM PHẪU THUẬT CỘT SỐNG");
      assert.deepEqual(res.data.fields.moiKhoaHoiChan.searchQueries, [
        "TRUNG TÂM PHẪU THUẬT CỘT SỐNG",
        "PTCS",
        "B015",
      ]);
    }

    // 1b. Non-clinic fallback when /noi-tru/ returns 404/500 + outpatient noiTru: false forces Spine Center
    {
      const storage = createTrackedStorage();
      await writeBearerToken(storage, validJwt, HIS_VDUH_API_ORIGIN);
      const urls = [];
      const fetchImpl = async (url) => {
        urls.push(url);
        if (url.includes("/nb-dot-dieu-tri/noi-tru/609248")) {
          return new Response("Not Found", { status: 404 });
        }
        if (url.endsWith("/nb-dot-dieu-tri/609248")) {
          return makeJsonResponse({
            code: 0,
            data: {
              id: 609248,
              noiTru: false,
              gioiTinh: 1,
              tuoi: 50,
              khoa: { id: 187, ma: "KKB", ten: "KHOA KHÁM BỆNH", vietTat: "KKB" },
            },
          });
        }
        if (url.includes("/dm-nhan-vien/tong-hop")) {
          return makeJsonResponse(sampleStaffCatalog);
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      const res = await getConsultationContext(
        { nbDotDieuTriId: "609248" },
        {
          fetchImpl,
          storage,
          settingsStorage: createTrackedStorage(),
          apiOrigin: HIS_VDUH_API_ORIGIN,
          webOrigin: HIS_VDUH_ORIGIN,
          nowMs,
        }
      );
      assert.equal(res.ok, true);
      assert.equal(urls.some((u) => u.includes("/noi-tru/609248")), true);
      assert.equal(urls.some((u) => u.endsWith("/nb-dot-dieu-tri/609248")), true);
      assert.equal(res.data.department.id, 180);
      assert.equal(res.data.department.name, "TRUNG TÂM PHẪU THUẬT CỘT SỐNG");
    }

    // 1c. Auth 401 on /noi-tru/ does NOT fall back to /nb-dot-dieu-tri/
    {
      const storage = createTrackedStorage();
      await writeBearerToken(storage, validJwt, HIS_API_ORIGIN);
      const urls = [];
      const res = await getConsultationContext(
        { nbDotDieuTriId: "609248" },
        {
          fetchImpl: async (url) => {
            urls.push(url);
            return new Response("Unauthorized", { status: 401 });
          },
          storage,
          settingsStorage: createTrackedStorage(),
          nowMs,
        }
      );
      assert.equal(res.ok, false);
      assert.equal(res.code, "UNAUTHORIZED");
      assert.equal(urls.some((u) => u.endsWith("/nb-dot-dieu-tri/609248")), false);
      assert.equal(urls.length, 2);
    }

    // 1d. Existing inpatient caller omitting routeType keeps inpatient department
    {
      const storage = createTrackedStorage();
      await writeBearerToken(storage, validJwt, HIS_API_ORIGIN);
      const res = await getConsultationContext(
        { nbDotDieuTriId: "587722" },
        {
          fetchImpl: async (url) => {
            if (url.includes("/nb-dot-dieu-tri/noi-tru/587722")) {
              return makeJsonResponse({
                code: 0,
                data: {
                  id: 587722,
                  noiTru: true,
                  gioiTinh: 1,
                  tuoi: 60,
                  khoaNbId: 199,
                  maKhoaNb: "NGOAI",
                  tenKhoaNb: "KHOA NGOẠI TỔNG HỢP",
                  khoaNbVietTat: "NTH",
                },
              });
            }
            if (url.includes("/dm-nhan-vien/tong-hop")) {
              return makeJsonResponse(sampleStaffCatalog);
            }
            throw new Error(`Unexpected URL: ${url}`);
          },
          storage,
          settingsStorage: createTrackedStorage(),
          nowMs,
        }
      );
      assert.equal(res.ok, true);
      assert.deepEqual(res.data.department, {
        id: 199,
        code: "NGOAI",
        name: "KHOA NGOẠI TỔNG HỢP",
        shortName: "NTH",
      });
    }
  });

  it("2. Enriches consultation status and auto-enqueues on Level-1 sign without breaking on quota or metadata errors", async () => {
    const storage = createTrackedStorage();
    const localStorage = createTrackedStorage();
    await writeBearerToken(storage, validJwt, HIS_API_ORIGIN);

    let signedNow = false;
    const fetchImpl = async (url, init = {}) => {
      if (url.includes("/nb-bien-ban-hoi-chan?")) {
        return makeJsonResponse({
          code: 0,
          data: [
            {
              id: 138902,
              thoiGianThucHien: "2026-12-12T10:00:00+07:00",
              chuTriId: 4564,
              chuTri: { id: 4564, ma: "BM055", ten: "Đinh Ngọc Sơn" },
            },
          ],
        });
      }
      if (url.includes("/phieu-in/604362")) {
        return makeJsonResponse(
          buildP205PhieuInPayload({
            consultationId: "138902",
            l1Assigned: signedNow,
            l1DigitallySigned: false,
            l2Assigned: false,
            lichSuKyId: 3624976,
          })
        );
      }
      if (url.includes("/nb-bien-ban-hoi-chan/trich-bien-ban?")) {
        return makeJsonResponse({
          code: 0,
          data: [{ id: 30111222, maHoSo: "2612110001", soPhieu: "138902" }],
        });
      }
      if (url.endsWith("/nv-lich-su-ky/trinh-ky") && init.method === "POST") {
        signedNow = true;
        return makeJsonResponse({ code: 0, data: { id: 3624976 } });
      }
      if (url.endsWith("/nb-dot-dieu-tri/604362")) {
        return makeJsonResponse({
          code: 0,
          data: { id: 604362, tenNb: "NGUYỄN VĂN A", maHoSo: "2612110001" },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    // 2a. Enriched getConsultationExtractStatus summary
    const statusRes = await getConsultationExtractStatus(
      { nbDotDieuTriId: "604362" },
      { fetchImpl, storage, nowMs }
    );
    assert.equal(statusRes.ok, true);
    assert.equal(statusRes.data.latestConsultation.soCapKy, 2);
    assert.equal(statusRes.data.latestConsultation.level1DigitallySigned, false);
    assert.equal(statusRes.data.latestConsultation.level2Signed, false);
    assert.deepEqual(statusRes.data.latestConsultation.chair, {
      id: 4564,
      code: "BM055",
      name: "Đinh Ngọc Sơn",
    });

    // 2b. signConsultationExtract auto-enqueues with chair & lichSuKyId
    const signRes = await signConsultationExtract(
      { nbDotDieuTriId: "604362" },
      { fetchImpl, storage, localStorage, nowMs }
    );
    assert.equal(signRes.ok, true);
    assert.equal(signRes.status, "assigned");
    assert.equal(signRes.data.enqueuedL2, true);
    assert.equal(signRes.data.queueLength, 1);
    assert.deepEqual(signRes.data.chair, { id: 4564, code: "BM055", name: "Đinh Ngọc Sơn" });

    // Fresh invocation reads persisted queue from localStorage (skipEnrichment: true skips extra /nb-dot-dieu-tri RTT)
    const freshQueueState = await getP205L2QueueState(
      { apiOrigin: HIS_API_ORIGIN },
      { localStorage, nowMs }
    );
    assert.equal(freshQueueState.ok, true);
    assert.equal(freshQueueState.data.queue.length, 1);
    assert.equal(freshQueueState.data.queue[0].consultationId, "138902");
    assert.equal(freshQueueState.data.queue[0].patientName, null);
    assert.equal(freshQueueState.data.queue[0].maHoSo, "2612110001");
    assert.equal(freshQueueState.data.queue[0].lichSuKyId, 3624976);
    assert.equal(freshQueueState.data.queue[0].chairId, 4564);
    assert.equal(freshQueueState.data.queue[0].chairCode, "BM055");

    // 2c. QUOTA_BYTES write error & metadata lookup error must NOT fail L1 sign
    signedNow = false;
    const quotaLocalStorage = {
      async get() {
        return {};
      },
      async set() {
        throw new Error("QUOTA_BYTES quota exceeded");
      },
    };
    const failingMetaFetch = async (url, init = {}) => {
      if (url.endsWith("/nb-dot-dieu-tri/604362")) {
        return new Response("Server Error", { status: 500 });
      }
      return fetchImpl(url, init);
    };

    const signWithQuotaRes = await signConsultationExtract(
      { nbDotDieuTriId: "604362", consultationId: "138902" },
      { fetchImpl: failingMetaFetch, storage, localStorage: quotaLocalStorage, nowMs }
    );
    assert.equal(signWithQuotaRes.ok, true);
    assert.equal(signWithQuotaRes.status, "assigned");
    assert.equal(signWithQuotaRes.data.enqueuedL2, false);
    assert.equal(signWithQuotaRes.data.queueLength, null);
  });

  it("3. Serializes concurrent queue mutations via Web Locks + Promise mutex without holding locks across fetch(), and enforces BATCH_IN_PROGRESS", async () => {
    const localStorage = createTrackedStorage({}, { jitterMs: 5 });
    const sessionStorage = createTrackedStorage();
    await writeBearerToken(sessionStorage, validJwt, HIS_API_ORIGIN);

    let maxConcurrentLocks = 0;
    let activeLocks = 0;
    const lockContext = new AsyncLocalStorage();
    const lockNamesSeen = [];
    const fetchLockStates = [];

    const mockLocks = {
      async request(name, options, callback) {
        assert.equal(options.mode, "exclusive");
        assert.notEqual(lockContext.getStore(), true, "Locks must never be nested for same origin");
        lockNamesSeen.push(name);
        activeLocks += 1;
        maxConcurrentLocks = Math.max(maxConcurrentLocks, activeLocks);
        try {
          return await lockContext.run(true, () => callback({ name, mode: options.mode }));
        } finally {
          activeLocks -= 1;
        }
      },
    };

    const fetchImpl = async (url) => {
      fetchLockStates.push({ url, insideLock: Boolean(lockContext.getStore()) });
      if (url.includes("/nb-dot-dieu-tri/")) {
        return makeJsonResponse({ code: 0, data: { tenNb: "BN SONG SONG", maHoSo: "HS001" } });
      }
      if (url.includes("/nb-bien-ban-hoi-chan/")) {
        return makeJsonResponse({
          code: 0,
          data: { chuTriId: 4564, chuTri: { id: 4564, ma: "BM055", ten: "Đinh Ngọc Sơn" } },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    // 5 concurrent mutations (4 adds + 1 remove after seeding)
    await addP205L2QueueItem(
      {
        patientId: "600001",
        consultationId: "100001",
        maHoSo: "HS001",
        patientName: "BN 1",
        chairId: 4564,
        chairCode: "BM055",
      },
      { localStorage, storage: sessionStorage, locks: mockLocks, nowMs, skipEnrichment: true }
    );

    const results = await Promise.all([
      addP205L2QueueItem(
        { patientId: "600002", consultationId: "100002" },
        { fetchImpl, localStorage, storage: sessionStorage, locks: mockLocks, nowMs: nowMs + 1 }
      ),
      addP205L2QueueItem(
        {
          patientId: "600003",
          consultationId: "100003",
          maHoSo: "HS003",
          patientName: "BN 3",
          chairId: 4585,
          chairCode: "VD01244",
        },
        { localStorage, storage: sessionStorage, locks: mockLocks, nowMs: nowMs + 2 }
      ),
      addP205L2QueueItem(
        {
          patientId: "600004",
          consultationId: "100004",
          maHoSo: "HS004",
          patientName: "BN 4",
          chairId: 4585,
          chairCode: "VD01244",
        },
        { localStorage, storage: sessionStorage, locks: mockLocks, nowMs: nowMs + 3 }
      ),
      addP205L2QueueItem(
        {
          patientId: "600005",
          consultationId: "100005",
          maHoSo: "HS005",
          patientName: "BN 5",
          chairId: 4564,
          chairCode: "BM055",
        },
        { localStorage, storage: sessionStorage, locks: mockLocks, nowMs: nowMs + 4 }
      ),
      removeP205L2QueueItemFromStorage(
        { consultationId: "100001" },
        { localStorage, locks: mockLocks, nowMs: nowMs + 5 }
      ),
    ]);

    assert.equal(results.every((r) => r.ok), true);
    assert.equal(maxConcurrentLocks, 1);
    assert.ok(lockNamesSeen.every((name) => name === `his-p205-l2-queue::${HIS_SHARED_WORKFLOW_SCOPE}`));
    assert.ok(fetchLockStates.length >= 2);
    assert.equal(
      fetchLockStates.every((entry) => entry.insideLock === false),
      true,
      "HTTP enrichment must run strictly outside Web Locks"
    );

    const finalState = await getP205L2QueueState(
      { apiOrigin: HIS_API_ORIGIN },
      { localStorage, nowMs: nowMs + 10 }
    );
    assert.deepEqual(
      finalState.data.queue.map((item) => item.consultationId),
      ["100005", "100004", "100003", "100002"]
    );

    // BATCH_IN_PROGRESS guard on remove and clear
    const activeBatchMap = new Map([[HIS_SHARED_WORKFLOW_SCOPE, Promise.resolve()]]);
    const blockedRemove = await removeP205L2QueueItemFromStorage(
      { consultationId: "100002" },
      { localStorage, inFlightMap: activeBatchMap, nowMs }
    );
    assert.equal(blockedRemove.ok, false);
    assert.equal(blockedRemove.code, "BATCH_IN_PROGRESS");

    const blockedClear = await clearP205L2Queue(
      { apiOrigin: HIS_API_ORIGIN },
      { localStorage, inFlightMap: activeBatchMap }
    );
    assert.equal(blockedClear.ok, false);
    assert.equal(blockedClear.code, "BATCH_IN_PROGRESS");
  });

  it("4. Recovers orphaned running batch state and running items back to pending on SW crash/restart and prunes expired items", async () => {
    const queueKey = getP205L2QueueStorageKey(HIS_API_ORIGIN);
    const batchKey = getP205L2BatchStateStorageKey(HIS_API_ORIGIN);
    const localStorage = createTrackedStorage({
      [queueKey]: [
        {
          consultationId: "200001",
          patientId: "600101",
          patientName: "BN ĐANG CHẠY",
          status: P205_L2_ITEM_STATUSES.RUNNING,
          addedAt: nowMs - 60_000,
          updatedAt: nowMs - 30_000,
        },
        {
          consultationId: "200002",
          patientId: "600102",
          patientName: "BN QUÁ HẠN",
          status: P205_L2_ITEM_STATUSES.PENDING,
          addedAt: nowMs - P205_L2_QUEUE_TTL_MS - 10_000,
          updatedAt: nowMs - P205_L2_QUEUE_TTL_MS - 1_000,
        },
      ],
      [batchKey]: {
        running: true,
        total: 2,
        completed: 0,
        currentPatientId: "600101",
        currentConsultationId: "200001",
        currentPatientName: "BN ĐANG CHẠY",
      },
    });

    const recoveredState = await getP205L2QueueState(
      { apiOrigin: HIS_API_ORIGIN },
      { localStorage, inFlightMap: new Map(), nowMs }
    );

    assert.equal(recoveredState.ok, true);
    assert.equal(recoveredState.data.recovered, true);
    assert.equal(recoveredState.data.batchState.running, false);
    assert.equal(recoveredState.data.batchState.currentPatientId, null);
    assert.equal(recoveredState.data.queue.length, 1);
    assert.equal(recoveredState.data.queue[0].consultationId, "200001");
    assert.equal(recoveredState.data.queue[0].status, P205_L2_ITEM_STATUSES.PENDING);

    // Persisted recovery survives subsequent read without re-writing
    const writesBeforeSecondRead = localStorage.stats.setCalls;
    const secondRead = await getP205L2QueueState(
      { apiOrigin: HIS_API_ORIGIN },
      { localStorage, inFlightMap: new Map(), nowMs }
    );
    assert.equal(secondRead.data.recovered, false);
    assert.equal(localStorage.stats.setCalls, writesBeforeSecondRead);
  });

  it("5. Executes mixed 5-item batch sequentially with <= 1 write/item, stagger, chair/fallback resolution, L1 gate, and timeout reconciliation", async () => {
    const queueKey = getP205L2QueueStorageKey(HIS_API_ORIGIN);
    const storage = createTrackedStorage();
    const localStorage = createTrackedStorage({
      [queueKey]: [
        {
          consultationId: "500001",
          patientId: "605001",
          patientName: "Item A",
          lichSuKyId: 700001,
          chairId: 4564,
          chairCode: "BM055",
          chairName: "Đinh Ngọc Sơn",
          addedAt: nowMs - 100,
          updatedAt: nowMs - 100,
        },
        {
          consultationId: "500002",
          patientId: "605002",
          patientName: "Item B",
          lichSuKyId: 700002,
          addedAt: nowMs - 200,
          updatedAt: nowMs - 200,
        },
        {
          consultationId: "500003",
          patientId: "605003",
          patientName: "Item C",
          lichSuKyId: 700003,
          chairId: 4564,
          chairCode: "BM055",
          addedAt: nowMs - 300,
          updatedAt: nowMs - 300,
        },
        {
          consultationId: "500004",
          patientId: "605004",
          patientName: "Item D",
          lichSuKyId: 700004,
          chairId: 4564,
          chairCode: "BM055",
          addedAt: nowMs - 400,
          updatedAt: nowMs - 400,
        },
        {
          consultationId: "500005",
          patientId: "605005",
          patientName: "Item E",
          lichSuKyId: 700005,
          chairId: 4564,
          chairCode: "BM055",
          addedAt: nowMs - 500,
          updatedAt: nowMs - 500,
        },
      ],
    });
    await writeBearerToken(storage, validJwt, HIS_API_ORIGIN);

    let permFetchCount = 0;
    let itemETimedOut = false;
    const postBodies = [];
    const delays = [];

    const fetchImpl = async (url, init = {}) => {
      if (url.includes("dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=2202")) {
        permFetchCount += 1;
        return makeJsonResponse(samplePermission2202);
      }
      if (url.includes("/phieu-in/605001")) {
        return makeJsonResponse(
          buildP205PhieuInPayload({
            consultationId: "500001",
            l1Assigned: true,
            l1DigitallySigned: true,
            l2Assigned: false,
            lichSuKyId: 700001,
          })
        );
      }
      if (url.includes("/phieu-in/605002")) {
        return makeJsonResponse(
          buildP205PhieuInPayload({
            consultationId: "500002",
            l1Assigned: true,
            l1DigitallySigned: true,
            l2Assigned: false,
            lichSuKyId: 700002,
          })
        );
      }
      if (url.includes("/nb-bien-ban-hoi-chan/500002")) {
        return makeJsonResponse({ code: 0, data: { id: 500002, chuTriId: null, chuTri: null } });
      }
      if (url.includes("/phieu-in/605003")) {
        return makeJsonResponse(
          buildP205PhieuInPayload({
            consultationId: "500003",
            l1Assigned: true,
            l1DigitallySigned: false,
            l2Assigned: false,
            lichSuKyId: 700003,
          })
        );
      }
      if (url.includes("/phieu-in/605004")) {
        return makeJsonResponse(
          buildP205PhieuInPayload({
            consultationId: "500004",
            l1Assigned: true,
            l1DigitallySigned: true,
            l2Assigned: true,
            lichSuKyId: 700004,
            l2SignerId: 4564,
            l2SignerName: "Đinh Ngọc Sơn",
          })
        );
      }
      if (url.includes("/phieu-in/605005")) {
        return makeJsonResponse(
          buildP205PhieuInPayload({
            consultationId: "500005",
            l1Assigned: true,
            l1DigitallySigned: true,
            l2Assigned: itemETimedOut,
            lichSuKyId: 700005,
            l2SignerId: 4564,
            l2SignerName: "Đinh Ngọc Sơn",
          })
        );
      }
      if (url.endsWith("/nv-lich-su-ky/trinh-ky") && init.method === "POST") {
        const body = JSON.parse(init.body);
        postBodies.push(body);
        if (body.id === 700005 && !itemETimedOut) {
          itemETimedOut = true;
          const abortErr = new Error("Request aborted");
          abortErr.name = "AbortError";
          throw abortErr;
        }
        return makeEmptyResponse(200);
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const inFlightMap = new Map();
    const batchInputs = {
      settings: {
        consultationChairCode: "VD01244",
        consultationChairName: "Đỗ Mạnh Hùng",
      },
    };
    const batchDeps = {
      fetchImpl,
      storage,
      localStorage,
      settingsStorage: localStorage,
      inFlightMap,
      nowMs,
      delayImpl: async (ms) => {
        delays.push(ms);
      },
    };

    const [batchRes, dupBatchRes] = await Promise.all([
      runP205L2BatchSign(batchInputs, batchDeps),
      runP205L2BatchSign(batchInputs, batchDeps),
    ]);

    assert.strictEqual(batchRes, dupBatchRes, "Concurrent batch calls share active promise");
    assert.equal(batchRes.ok, true);
    assert.equal(batchRes.status, "partial");
    assert.equal(batchRes.data.assignedCount, 3);
    assert.equal(batchRes.data.alreadySignedCount, 1);
    assert.equal(batchRes.data.waitingL1Count, 1);
    assert.equal(batchRes.data.failedCount, 0);
    assert.equal(permFetchCount, 1, "Permission 2202 fetched once upfront");
    assert.deepEqual(delays, [
      P205_L2_BATCH_STAGGER_MS,
      P205_L2_BATCH_STAGGER_MS,
      P205_L2_BATCH_STAGGER_MS,
      P205_L2_BATCH_STAGGER_MS,
    ]);
    assert.deepEqual(postBodies, [
      { id: 700001, chuKySo: 2, nguoiKyId: 4564 },
      { id: 700002, chuKySo: 2, nguoiKyId: 4585 },
      { id: 700005, chuKySo: 2, nguoiKyId: 4564 },
    ]);

    // <= 1 storage.set per settled item + 1 migration + 1 start + 1 finish = 8 total writes for 5 items
    assert.equal(localStorage.stats.setCalls, 8);

    // Only Item C (waiting_l1_digital) remains in queue
    assert.equal(batchRes.data.queue.length, 1);
    assert.equal(batchRes.data.queue[0].consultationId, "500003");
    assert.equal(batchRes.data.queue[0].status, P205_L2_ITEM_STATUSES.WAITING_L1_DIGITAL);

    // Empty queue behavior
    const emptyStorage = createTrackedStorage();
    const emptyRes = await runP205L2BatchSign(
      {},
      { fetchImpl, storage, localStorage: emptyStorage, nowMs }
    );
    assert.equal(emptyRes.ok, true);
    assert.equal(emptyRes.status, "empty");
    assert.equal(emptyRes.data.processed, 0);
  });

  it("6. Short-circuits immediately on 401 auth error, evicts only that origin token, shares Viet Duc queue (D4), and isolates custom origins", async () => {
    const sharedQueueKey = getP205L2QueueStorageKey(HIS_API_ORIGIN);
    assert.equal(sharedQueueKey, getP205L2QueueStorageKey(HIS_VDUH_API_ORIGIN));
    const customOrigin = "https://other-his.example";
    const customQueueKey = getP205L2QueueStorageKey(customOrigin);

    const storage = createTrackedStorage();
    await writeBearerToken(storage, validJwt, HIS_API_ORIGIN);
    await writeBearerToken(storage, validJwt, HIS_VDUH_API_ORIGIN);

    const localStorage = createTrackedStorage({
      [sharedQueueKey]: [
        {
          consultationId: "600001",
          patientId: "606001",
          lichSuKyId: 800001,
          chairId: 4564,
          chairCode: "BM055",
          addedAt: nowMs - 100,
          updatedAt: nowMs - 100,
        },
        {
          consultationId: "600002",
          patientId: "606002",
          lichSuKyId: 800002,
          chairId: 4564,
          chairCode: "BM055",
          addedAt: nowMs - 200,
          updatedAt: nowMs - 200,
        },
      ],
      [customQueueKey]: [
        {
          consultationId: "700001",
          patientId: "607001",
          lichSuKyId: 900001,
          chairId: 4564,
          chairCode: "BM055",
          addedAt: nowMs - 100,
          updatedAt: nowMs - 100,
        },
      ],
    });

    const requestedUrls = [];
    const fetchImpl = async (url) => {
      requestedUrls.push(url);
      if (url.includes("dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=2202")) {
        return makeJsonResponse(samplePermission2202);
      }
      if (url.includes("/phieu-in/606001")) {
        return new Response("Unauthorized", { status: 401 });
      }
      throw new Error(`Batch should have aborted before calling: ${url}`);
    };

    const batchRes = await runP205L2BatchSign(
      { apiOrigin: HIS_API_ORIGIN },
      {
        fetchImpl,
        storage,
        localStorage,
        apiOrigin: HIS_API_ORIGIN,
        webOrigin: HIS_WEB_ORIGIN,
        nowMs,
        delayImpl: async () => {},
      }
    );

    assert.equal(batchRes.ok, false);
    assert.equal(batchRes.code, "UNAUTHORIZED");
    assert.equal(batchRes.authStopped, true);
    assert.equal(requestedUrls.some((u) => u.includes("606002")), false);

    // LAN token evicted, VDUH token preserved (D5)
    assert.equal(await readBearerToken(storage, HIS_API_ORIGIN), null);
    assert.equal(await readBearerToken(storage, HIS_VDUH_API_ORIGIN), validJwt);

    // Shared Viet Duc queue (LAN & VDUH) intact while custom origin remains isolated
    const lanState = await getP205L2QueueState(
      { apiOrigin: HIS_API_ORIGIN },
      { localStorage, nowMs }
    );
    const vduhState = await getP205L2QueueState(
      { apiOrigin: HIS_VDUH_API_ORIGIN },
      { localStorage, nowMs }
    );
    const customState = await getP205L2QueueState(
      { apiOrigin: customOrigin },
      { localStorage, nowMs }
    );
    assert.equal(lanState.data.queue.length, 2);
    assert.equal(lanState.data.batchState.authStopped, true);
    assert.equal(lanState.data.batchState.running, false);
    assert.equal(vduhState.data.queue.length, 2);
    assert.equal(customState.data.queue.length, 1);
    assert.equal(customState.data.queue[0].consultationId, "700001");
  });

  it("7. Routes all 5 P205 L2 messages & routeType in his-api-service.js, forwards routeType in content-main.js, and keeps zero circular service imports", async () => {
    // 7a. Zero circular imports: cover-sheet-service.js never imports consultation-service.js
    const coverSheetSource = fs.readFileSync(
      path.join(EXTENSION_ROOT, "src/background/cover-sheet-service.js"),
      "utf8"
    );
    assert.equal(coverSheetSource.includes("consultation-service"), false);

    // 7b. his-api-service.js createMessageHandler routing
    const sessionStorage = createTrackedStorage();
    const localStorage = createTrackedStorage();
    await writeBearerToken(sessionStorage, validJwt, HIS_VDUH_API_ORIGIN);

    const fetchCalls = [];
    let batchSigned = false;
    const fetchImpl = async (url, init = {}) => {
      fetchCalls.push({ url, method: init.method ?? "GET" });
      if (url === `${HIS_VDUH_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/609248`) {
        return makeJsonResponse({
          code: 0,
          data: { id: 609248, noiTru: false, gioiTinh: 2, tuoi: 45 },
        });
      }
      if (url.includes("/dm-nhan-vien/tong-hop")) {
        return makeJsonResponse(sampleStaffCatalog);
      }
      if (url.includes("dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=2202")) {
        return makeJsonResponse(samplePermission2202);
      }
      if (url.includes(`/phieu-in/609248?${EXTRACT_PHIEU_IN_QUERY}&chiDinhTuDichVuId=138902`)) {
        return makeJsonResponse(
          buildP205PhieuInPayload({
            consultationId: "138902",
            l1Assigned: true,
            l1DigitallySigned: true,
            l2Assigned: batchSigned,
            lichSuKyId: 3624976,
            l2SignerId: batchSigned ? 4564 : null,
            l2SignerName: batchSigned ? "Đinh Ngọc Sơn" : null,
          })
        );
      }
      if (url.endsWith("/nv-lich-su-ky/trinh-ky") && init.method === "POST") {
        batchSigned = true;
        return makeEmptyResponse(200);
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const p205BatchInFlightMap = new Map();
    const handler = createMessageHandler({
      fetchImpl,
      storage: sessionStorage,
      localStorage,
      settingsStorage: localStorage,
      runtimeId: "ext-v514",
      p205BatchInFlightMap,
      nowMs,
      delayImpl: async () => {},
    });

    const vduhSender = {
      id: "ext-v514",
      origin: HIS_VDUH_ORIGIN,
      tab: { url: `${HIS_VDUH_ORIGIN}/kham-benh/2084/21076858/609248/2612120030?tab=0` },
    };

    const ctxRes = await invokeHandler(
      handler,
      {
        type: MESSAGE_TYPES.GET_CONSULTATION_CONTEXT,
        nbDotDieuTriId: "609248",
        routeType: "clinic_consultation",
      },
      vduhSender
    );
    assert.equal(ctxRes.response.ok, true);
    assert.equal(fetchCalls.some((c) => c.url.includes("/noi-tru/")), false);
    assert.equal(ctxRes.response.data.department.id, 180);

    const addRes = await invokeHandler(
      handler,
      {
        type: MESSAGE_TYPES.ADD_P205_L2_QUEUE_ITEM,
        patientId: "609248",
        consultationId: "138902",
        maHoSo: "2612120030",
        patientName: "BN PHÒNG KHÁM",
        lichSuKyId: 3624976,
        chairId: 4564,
        chairCode: "BM055",
        chairName: "Đinh Ngọc Sơn",
      },
      vduhSender
    );
    assert.equal(addRes.response.ok, true);
    assert.equal(addRes.response.data.queue.length, 1);

    const getRes = await invokeHandler(
      handler,
      { type: MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE },
      vduhSender
    );
    assert.equal(getRes.response.ok, true);
    assert.equal(getRes.response.data.queue.length, 1);

    // Active batch guard blocks REMOVE / CLEAR when sharing p205BatchInFlightMap (keyed by workflowScope)
    p205BatchInFlightMap.set(HIS_SHARED_WORKFLOW_SCOPE, Promise.resolve());
    const guardRemoveRes = await invokeHandler(
      handler,
      { type: MESSAGE_TYPES.REMOVE_P205_L2_QUEUE_ITEM, consultationId: "138902" },
      vduhSender
    );
    assert.equal(guardRemoveRes.response.ok, false);
    assert.equal(guardRemoveRes.response.code, "BATCH_IN_PROGRESS");
    p205BatchInFlightMap.delete(HIS_SHARED_WORKFLOW_SCOPE);

    const batchRunRes = await invokeHandler(
      handler,
      { type: MESSAGE_TYPES.RUN_P205_L2_BATCH_SIGN },
      vduhSender
    );
    assert.equal(batchRunRes.response.ok, true);
    assert.equal(batchRunRes.response.data.assignedCount, 1);
    assert.equal(batchRunRes.response.data.queue.length, 0);

    // Re-add then remove & clear
    await invokeHandler(
      handler,
      {
        type: MESSAGE_TYPES.ADD_P205_L2_QUEUE_ITEM,
        item: {
          patientId: "609248",
          consultationId: "138903",
          maHoSo: "2612120031",
          patientName: "BN 2",
          chairId: 4564,
          chairCode: "BM055",
        },
      },
      vduhSender
    );
    const removeRes = await invokeHandler(
      handler,
      { type: MESSAGE_TYPES.REMOVE_P205_L2_QUEUE_ITEM, consultationId: "138903" },
      vduhSender
    );
    assert.equal(removeRes.response.ok, true);
    assert.equal(removeRes.response.data.queue.length, 0);

    await invokeHandler(
      handler,
      {
        type: MESSAGE_TYPES.ADD_P205_L2_QUEUE_ITEM,
        patientId: "609248",
        consultationId: "138904",
        maHoSo: "2612120032",
        patientName: "BN 3",
        chairId: 4564,
        chairCode: "BM055",
      },
      vduhSender
    );
    const clearRes = await invokeHandler(
      handler,
      { type: MESSAGE_TYPES.CLEAR_P205_L2_QUEUE },
      vduhSender
    );
    assert.equal(clearRes.response.ok, true);
    assert.equal(clearRes.response.data.queue.length, 0);

    // Forbidden sender rejected
    const forbiddenRes = await invokeHandler(
      handler,
      { type: MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE },
      { id: "ext-v514", origin: "https://evil.example" }
    );
    assert.equal(forbiddenRes.response.ok, false);
    assert.equal(forbiddenRes.response.code, "FORBIDDEN");

    // 7c. content-main.js forwards routeType: "clinic_consultation" inside GET_CONSULTATION_CONTEXT
    const runtimeListeners = [];
    const sentMessages = [];
    const contentCleanup = initContentApp({
      doc: { body: {} },
      win: {
        location: {
          href: `${HIS_WEB_ORIGIN}/kham-benh/2084/21076858/609248/2612120030?tab=0`,
        },
        addEventListener() {},
        removeEventListener() {},
      },
      storage: localStorage,
      runtime: {
        id: "ext-v514",
        onMessage: {
          addListener(fn) {
            runtimeListeners.push(fn);
          },
          removeListener() {},
        },
        async sendMessage(msg) {
          sentMessages.push(msg);
          if (msg.type === MESSAGE_TYPES.GET_CONSULTATION_CONTEXT) {
            return { ok: true, data: { triggers: [], bodyFields: [] } };
          }
          return { ok: false };
        },
      },
      loadConsultationModules: async () => ({
        findConsultationContainer: () => ({ container: { isConnected: true } }),
        autofillConsultationForm: async () => ({ ok: true, filledCount: 11, warningCount: 0 }),
        showDischargeConflictModal: () => ({ promise: Promise.resolve("overwrite_all"), close() {} }),
      }),
    });

    const contentAutofillRes = await new Promise((resolve) => {
      runtimeListeners[0](
        { type: MESSAGE_TYPES.RUN_CONSULTATION_AUTOFILL_FROM_POPUP },
        {},
        resolve
      );
    });
    assert.equal(contentAutofillRes.ok, true);
    const contextMsg = sentMessages.find((m) => m.type === MESSAGE_TYPES.GET_CONSULTATION_CONTEXT);
    assert.ok(contextMsg);
    assert.equal(contextMsg.nbDotDieuTriId, "609248");
    assert.equal(contextMsg.routeType, "clinic_consultation");
    contentCleanup();
  });
});
