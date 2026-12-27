import assert from "node:assert/strict";
import test from "node:test";

import {
  DIRECTOR_L2_ITEM_STATUSES,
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
  createMessageHandler,
  getBearerTokenStorageKey,
} from "../src/background/his-api-service.js";
import {
  addDirectorL2QueueItem,
  clearDirectorL2Queue,
  getDirectorL2QueueState,
  getReferralStatus,
  removeDirectorL2QueueItemFromStorage,
  runDirectorL2BatchSign,
  signDirectorTwoForms,
  signDischargeFourForms,
  signReferralFourForms,
} from "../src/background/referral-service.js";

const NOW_MS = Date.parse("2026-12-26T04:00:00Z");
const QUEUE_KEY = getDirectorL2QueueStorageKey(HIS_SHARED_WORKFLOW_SCOPE);
const BATCH_KEY = getDirectorL2BatchStateStorageKey(HIS_SHARED_WORKFLOW_SCOPE);

function createFakeJwt(payload) {
  const b64 = (obj) =>
    Buffer.from(JSON.stringify(obj)).toString("base64url");
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}.sig`;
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
  const setCalls = [];
  const getCalls = [];
  return {
    store,
    setCalls,
    getCalls,
    async get(keys) {
      getCalls.push(keys);
      const out = {};
      if (keys == null) {
        for (const [k, v] of store.entries()) {
          out[k] = structuredClone(v);
        }
        return out;
      }
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        if (store.has(k)) {
          out[k] = structuredClone(store.get(k));
        }
      }
      return out;
    },
    async set(patch) {
      setCalls.push(structuredClone(patch));
      for (const [k, v] of Object.entries(patch)) {
        store.set(k, structuredClone(v));
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        store.delete(k);
      }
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

function makePermCatalog(entries) {
  return {
    code: 0,
    data: entries,
  };
}

const DEFAULT_SETTINGS = {
  hospitalDirectorCode: "VD01207",
  hospitalDirectorName: "Vũ Văn Cường",
};

const LOGIN_CATALOG = makePermCatalog([
  { id: 101, ma: "bs.test", ten: "BS Test" },
]);
const KCV_CATALOG = makePermCatalog([
  { id: 207, ma: "VD01207", ten: "Vũ Văn Cường" },
]);

const REPORT_CODE_BY_FORM = Object.freeze({
  P036: "EMR_BA070",
  P060: "giay_chung_nhan_phau_thuat",
  P1324: "EMR_BA125",
  P025: "don_thuoc",
  [REFERRAL_REPORT_CODE]: REFERRAL_REPORT_CODE,
});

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
  return {
    code: 0,
    data: items,
  };
}

function makeSessionWithToken(apiOrigin = HIS_API_ORIGIN, token = makeValidToken()) {
  return createMemoryStorage({
    [getBearerTokenStorageKey(apiOrigin)]: token,
  });
}

function createFakeLocks({ onLockAcquired, onLockReleased } = {}) {
  let held = false;
  const waiters = [];
  return {
    isHeld: () => held,
    async request(name, options, callback) {
      if (held) {
        await new Promise((resolve) => waiters.push(resolve));
      }
      held = true;
      onLockAcquired?.(name, options);
      try {
        return await callback({ name, mode: options?.mode ?? "exclusive" });
      } finally {
        held = false;
        onLockReleased?.(name);
        const next = waiters.shift();
        if (next) next();
      }
    },
  };
}

function sendMsg(handler, message, sender = { id: "ext-id", origin: "chrome-extension://ext-id" }) {
  return new Promise((resolve) => {
    handler(message, sender, (res) => resolve(res));
  });
}

test("1. Queue CRUD, outside-lock enrichment, skipEnrichment, mutex serialization, TOCTOU guard, storage errors, and SW crash recovery", async () => {
  const session = makeSessionWithToken();
  const local = createMemoryStorage();
  let lockActiveDuringFetch = false;
  const fakeLocks = createFakeLocks();

  // Enrichment runs OUTSIDE lock + falls back from /noi-tru to /nb-dot-dieu-tri when maHoSo missing
  const fetchCalls = [];
  const fetchImpl = async (url) => {
    fetchCalls.push(url);
    if (fakeLocks.isHeld()) {
      lockActiveDuringFetch = true;
    }
    if (url.includes("/noi-tru/1001")) {
      return createJsonResponse({ code: 0, data: { tenNb: "Nguyen Van A" } });
    }
    if (url.includes("/nb-dot-dieu-tri/1001")) {
      return createJsonResponse({ code: 0, data: { tenNb: "Nguyen Van A", maHoSo: "HS-1001" } });
    }
    if (url.includes("/noi-tru/1002")) {
      return createJsonResponse({ code: 0, data: { tenNb: "Tran Thi B", maHoSo: "HS-1002" } });
    }
    return createJsonResponse({ code: 500 }, 500);
  };

  const add1 = await addDirectorL2QueueItem(
    { patientId: "1001" },
    { storage: session, localStorage: local, fetchImpl, locks: fakeLocks, nowMs: NOW_MS }
  );
  assert.equal(add1.ok, true);
  assert.equal(lockActiveDuringFetch, false, "enrichment fetch must NEVER run while lock is held");
  assert.equal(add1.data.addedItem.patientName, "Nguyen Van A");
  assert.equal(add1.data.addedItem.maHoSo, "HS-1001");

  // skipEnrichment triggers 0 network calls
  const callsBeforeSkip = fetchCalls.length;
  const addSkip = await addDirectorL2QueueItem(
    { patientId: "1003", patientName: "Le C" },
    {
      storage: session,
      localStorage: local,
      fetchImpl,
      locks: fakeLocks,
      skipEnrichment: true,
      nowMs: NOW_MS + 10,
    }
  );
  assert.equal(addSkip.ok, true);
  assert.equal(fetchCalls.length, callsBeforeSkip);

  // Concurrent adds serialize without losing items
  await Promise.all([
    addDirectorL2QueueItem(
      { patientId: "2001", patientName: "P1" },
      { storage: session, localStorage: local, locks: fakeLocks, skipEnrichment: true, nowMs: NOW_MS + 20 }
    ),
    addDirectorL2QueueItem(
      { patientId: "2002", patientName: "P2" },
      { storage: session, localStorage: local, locks: fakeLocks, skipEnrichment: true, nowMs: NOW_MS + 21 }
    ),
    addDirectorL2QueueItem(
      { patientId: "2003", patientName: "P3" },
      { storage: session, localStorage: local, locks: fakeLocks, skipEnrichment: true, nowMs: NOW_MS + 22 }
    ),
  ]);
  const stateAfterAdds = await getDirectorL2QueueState(
    {},
    { localStorage: local, locks: fakeLocks, nowMs: NOW_MS + 30 }
  );
  assert.equal(stateAfterAdds.ok, true);
  assert.equal(stateAfterAdds.data.recovered, false);
  assert.equal(stateAfterAdds.data.queue.length, 5);

  // Invalid patientId rejected
  const invalidAdd = await addDirectorL2QueueItem(
    { patientId: "abc" },
    { localStorage: local, skipEnrichment: true }
  );
  assert.equal(invalidAdd.ok, false);
  assert.equal(invalidAdd.code, "INVALID_PATIENT_ID");

  // TOCTOU guard: pre-check rejects BATCH_IN_PROGRESS
  const activeMap = new Map([[HIS_SHARED_WORKFLOW_SCOPE, Promise.resolve()]]);
  const blockedRemove = await removeDirectorL2QueueItemFromStorage(
    { patientId: "1001" },
    { localStorage: local, inFlightMap: activeMap, nowMs: NOW_MS + 40 }
  );
  assert.equal(blockedRemove.ok, false);
  assert.equal(blockedRemove.code, "BATCH_IN_PROGRESS");

  const blockedClear = await clearDirectorL2Queue(
    {},
    { localStorage: local, inFlightMap: activeMap, nowMs: NOW_MS + 40 }
  );
  assert.equal(blockedClear.ok, false);
  assert.equal(blockedClear.code, "BATCH_IN_PROGRESS");

  // TOCTOU guard INSIDE lock: inFlightMap populated AFTER pre-check while waiting for lock
  const toctouMap = new Map();
  let lockCallCount = 0;
  const toctouLocks = {
    async request(_name, _opts, cb) {
      lockCallCount += 1;
      toctouMap.set(HIS_SHARED_WORKFLOW_SCOPE, Promise.resolve());
      return cb();
    },
  };
  const toctouRemove = await removeDirectorL2QueueItemFromStorage(
    { patientId: "1001" },
    { localStorage: local, inFlightMap: toctouMap, locks: toctouLocks, nowMs: NOW_MS + 41 }
  );
  assert.equal(lockCallCount, 1);
  assert.equal(toctouRemove.ok, false);
  assert.equal(toctouRemove.code, "BATCH_IN_PROGRESS");

  const toctouClearMap = new Map();
  const toctouClearLocks = {
    async request(_name, _opts, cb) {
      toctouClearMap.set(HIS_SHARED_WORKFLOW_SCOPE, Promise.resolve());
      return cb();
    },
  };
  const toctouClear = await clearDirectorL2Queue(
    {},
    { localStorage: local, inFlightMap: toctouClearMap, locks: toctouClearLocks, nowMs: NOW_MS + 42 }
  );
  assert.equal(toctouClear.ok, false);
  assert.equal(toctouClear.code, "BATCH_IN_PROGRESS");

  // Normal remove & clear work
  const remOk = await removeDirectorL2QueueItemFromStorage(
    { patientId: "1003" },
    { localStorage: local, locks: fakeLocks, nowMs: NOW_MS + 50 }
  );
  assert.equal(remOk.ok, true);
  assert.equal(remOk.data.queue.some((i) => i.patientId === "1003"), false);

  // SW crash recovery: orphaned "running" row & batchState reset to "pending" / running=false
  await local.set({
    [QUEUE_KEY]: [
      {
        patientId: "5001",
        patientName: "Orphan",
        status: DIRECTOR_L2_ITEM_STATUSES.RUNNING,
        addedAt: NOW_MS,
        updatedAt: NOW_MS,
      },
    ],
    [BATCH_KEY]: {
      running: true,
      total: 1,
      completed: 0,
      currentPatientId: "5001",
      currentPatientName: "Orphan",
      startedAt: NOW_MS,
    },
  });
  const recovered = await getDirectorL2QueueState(
    {},
    { localStorage: local, inFlightMap: new Map(), locks: fakeLocks, nowMs: NOW_MS + 60 }
  );
  assert.equal(recovered.ok, true);
  assert.equal(recovered.data.recovered, true);
  assert.equal(recovered.data.batchState.running, false);
  assert.equal(recovered.data.batchState.currentPatientId, null);
  assert.equal(recovered.data.queue[0].status, DIRECTOR_L2_ITEM_STATUSES.PENDING);

  // Clear queue
  const clearOk = await clearDirectorL2Queue(
    {},
    { localStorage: local, locks: fakeLocks, nowMs: NOW_MS + 70 }
  );
  assert.equal(clearOk.ok, true);
  assert.deepEqual(clearOk.data.queue, []);
  assert.equal(clearOk.data.batchState.running, false);

  // Storage error codes: STORAGE_UNAVAILABLE, STORAGE_QUOTA_EXCEEDED, STORAGE_ERROR
  const unavail = await addDirectorL2QueueItem(
    { patientId: "9001" },
    { localStorage: null, skipEnrichment: true }
  );
  assert.equal(unavail.ok, false);
  assert.equal(unavail.code, "STORAGE_UNAVAILABLE");

  const quotaStorage = {
    async get() { return {}; },
    async set() { throw new Error("QUOTA_BYTES quota exceeded"); },
  };
  const quotaRes = await addDirectorL2QueueItem(
    { patientId: "9002" },
    { localStorage: quotaStorage, skipEnrichment: true }
  );
  assert.equal(quotaRes.ok, false);
  assert.equal(quotaRes.code, "STORAGE_QUOTA_EXCEEDED");

  const genericErrStorage = {
    async get() { return {}; },
    async set() { throw new Error("Disk I/O failure"); },
  };
  const genericRes = await addDirectorL2QueueItem(
    { patientId: "9003" },
    { localStorage: genericErrStorage, skipEnrichment: true }
  );
  assert.equal(genericRes.ok, false);
  assert.equal(genericRes.code, "STORAGE_ERROR");
});

test("2. Auto-enqueue on 4-form success & partial failure (0 extra /noi-tru calls) + passive reconciliation & backfill", async () => {
  const session = makeSessionWithToken();
  const local = createMemoryStorage();
  const noiTruCalls = [];

  // 2a. already_signed_available (ra_vien) -> auto-enqueues with forwarded patientName/maHoSo
  const fetchAlreadySignedAvail = async (url) => {
    if (url.includes("/noi-tru/")) noiTruCalls.push(url);
    if (url.includes("/phieu-in/3001")) {
      return createJsonResponse(
        makePhieuInPayload([
          makePhieuInItem({ maPhieuIn: "P036", baoCaoId: 128, l1Assigned: true, lichSuKyId: 301 }),
        ])
      );
    }
    return createJsonResponse({ code: 500 }, 500);
  };
  const resAlreadyAvail = await signDischargeFourForms(
    "3001",
    { patientName: "BN 3001", maHoSo: "HS-3001" },
    { storage: session, localStorage: local, fetchImpl: fetchAlreadySignedAvail, nowMs: NOW_MS }
  );
  assert.equal(resAlreadyAvail.ok, true);
  assert.equal(resAlreadyAvail.status, "already_signed_available");
  assert.equal(resAlreadyAvail.data.enqueuedDirectorL2, true);
  assert.equal(noiTruCalls.length, 0);
  let q = (await local.get(QUEUE_KEY))[QUEUE_KEY];
  assert.equal(q[0].patientId, "3001");
  assert.equal(q[0].patientName, "BN 3001");
  assert.equal(q[0].maHoSo, "HS-3001");

  // 2b. already_signed (ra_vien, all 4 forms signed at L1, P036/P060 not L2 assigned) -> auto-enqueues
  const fetchAlreadyAll = async (url) => {
    if (url.includes("/noi-tru/")) noiTruCalls.push(url);
    if (url.includes("/phieu-in/3002")) {
      return createJsonResponse(
        makePhieuInPayload([
          makePhieuInItem({ maPhieuIn: "P036", baoCaoId: 128, l1Assigned: true, lichSuKyId: 302 }),
          makePhieuInItem({ maPhieuIn: "P060", baoCaoId: 130, soPhieu: "SP1", l1Assigned: true, lichSuKyId: 303 }),
          makePhieuInItem({ maPhieuIn: "P1324", baoCaoId: 53, l1Assigned: true, lichSuKyId: 304 }),
          makePhieuInItem({ maPhieuIn: "P025", baoCaoId: 124, soPhieu: "DT1", l1Assigned: true, lichSuKyId: 305 }),
        ])
      );
    }
    return createJsonResponse({ code: 500 }, 500);
  };
  const resAlreadyAll = await signDischargeFourForms(
    "3002",
    {},
    { storage: session, localStorage: local, fetchImpl: fetchAlreadyAll, nowMs: NOW_MS + 10 }
  );
  assert.equal(resAlreadyAll.ok, true);
  assert.equal(resAlreadyAll.status, "already_signed");
  assert.equal(resAlreadyAll.data.enqueuedDirectorL2, true);
  assert.equal(noiTruCalls.length, 0);

  // 2c. signed_all (chuyen_tuyen) + storage failure tolerance
  let callCount3003 = 0;
  const fetchChuyenTuyen = async (url, init) => {
    if (url.includes("/noi-tru/")) noiTruCalls.push(url);
    if (url.includes("/nb-chuyen-vien?")) {
      return createJsonResponse({
        code: 0,
        data: [{ id: 77, soPhieu: "CV77", vienChuyenDen: { ten: "BV X" } }],
      });
    }
    if (url.includes("dsQuyenKyId=3")) return createJsonResponse(LOGIN_CATALOG);
    if (url.includes("dsQuyenKyId=2202")) return createJsonResponse(KCV_CATALOG);
    if (url.includes("/phieu-in/3003")) {
      callCount3003 += 1;
      const done = callCount3003 > 1;
      return createJsonResponse(
        makePhieuInPayload([
          makePhieuInItem({ maPhieuIn: "P036", baoCaoId: 128, l1Assigned: done, lichSuKyId: done ? 401 : null }),
          makePhieuInItem({ maPhieuIn: "P060", baoCaoId: 130, soPhieu: "S1", l1Assigned: done, lichSuKyId: done ? 402 : null }),
          makePhieuInItem({ maPhieuIn: "P1324", baoCaoId: 53, l1Assigned: done, lichSuKyId: done ? 403 : null }),
          makePhieuInItem({
            maPhieuIn: REFERRAL_REPORT_CODE,
            baoCaoId: REFERRAL_REPORT_ID,
            l1Assigned: done,
            lichSuKyId: done ? 404 : null,
          }),
        ])
      );
    }
    if (url.includes("/phieu-ra-vien/3003")) return createJsonResponse({ code: 0, data: { id: 1001 } });
    if (url.includes("/giay-chung-nhan-pt-tt")) return createJsonResponse({ code: 0, data: [{ id: 1002 }] });
    if (url.includes("/phieu-hen-kham/3003")) return createJsonResponse({ code: 0, data: { id: 1003 } });
    if (url.includes("/phieu-chuyen-vien/77")) return createJsonResponse({ code: 0, data: { id: 1004 } });
    if (url.includes("/trinh-ky") && init?.method === "POST") {
      return createJsonResponse({ code: 0, data: { id: 5000 } });
    }
    return createJsonResponse({ code: 500 }, 500);
  };
  const resSignedAll = await signReferralFourForms(
    "3003",
    { settings: DEFAULT_SETTINGS },
    { storage: session, localStorage: local, fetchImpl: fetchChuyenTuyen, nowMs: NOW_MS + 20 }
  );
  assert.equal(resSignedAll.ok, true);
  assert.equal(resSignedAll.status, "signed_all");
  assert.equal(resSignedAll.data.enqueuedDirectorL2, true);
  assert.equal(noiTruCalls.length, 0);

  // Storage failure MUST NOT fail 4-form response
  callCount3003 = 0;
  const failingStorage = {
    async get() { return {}; },
    async set() { throw new Error("boom"); },
  };
  const resStorageFail = await signReferralFourForms(
    "3003",
    { settings: DEFAULT_SETTINGS },
    { storage: session, localStorage: failingStorage, fetchImpl: fetchChuyenTuyen, nowMs: NOW_MS + 25 }
  );
  assert.equal(resStorageFail.ok, true);
  assert.equal(resStorageFail.data.enqueuedDirectorL2, false);

  // Missing localStorage -> silent no-op
  const resNoLocal = await signDischargeFourForms(
    "3001",
    {},
    { storage: session, localStorage: null, fetchImpl: fetchAlreadySignedAvail, nowMs: NOW_MS + 26 }
  );
  assert.equal(resNoLocal.ok, true);
  assert.equal(resNoLocal.data.enqueuedDirectorL2, false);

  // 2d. Partial failure (completedForms.length > 0) auto-enqueues when P036/P060 remain unassigned
  let call3004 = 0;
  const fetchPartial = async (url, init) => {
    if (url.includes("/noi-tru/")) noiTruCalls.push(url);
    if (url.includes("dsQuyenKyId=3")) return createJsonResponse(LOGIN_CATALOG);
    if (url.includes("/phieu-in/3004")) {
      call3004 += 1;
      return createJsonResponse(
        makePhieuInPayload([
          makePhieuInItem({ maPhieuIn: "P036", baoCaoId: 128, l1Assigned: call3004 > 1, lichSuKyId: call3004 > 1 ? 601 : null }),
          makePhieuInItem({ maPhieuIn: "P060", baoCaoId: 130, soPhieu: "SP4", l1Assigned: false }),
        ])
      );
    }
    if (url.includes("/phieu-ra-vien/3004")) return createJsonResponse({ code: 0, data: { id: 2001 } });
    if (url.includes("/giay-chung-nhan-pt-tt")) return createJsonResponse({ code: 500, message: "Err P060" }, 500);
    if (url.includes("/trinh-ky") && init?.method === "POST") return createJsonResponse({ code: 0, data: { id: 601 } });
    return createJsonResponse({ code: 500 }, 500);
  };
  const resPartial = await signDischargeFourForms(
    "3004",
    { patientName: "BN Partial", maHoSo: "HS-3004" },
    { storage: session, localStorage: local, fetchImpl: fetchPartial, nowMs: NOW_MS + 30 }
  );
  assert.equal(resPartial.ok, false);
  assert.equal(resPartial.partial, true);
  assert.equal(resPartial.data.enqueuedDirectorL2, true);
  assert.equal(noiTruCalls.length, 0);

  // 2e. Passive reconciliation in getReferralStatus:
  // - 0 writes when patient NOT in queue
  const writesBeforeAbsent = local.setCalls.length;
  await getReferralStatus("9999", {
    storage: session,
    localStorage: local,
    mode: "ra_vien",
    fetchImpl: async (url) => {
      if (url.includes("/noi-tru/9999")) return createJsonResponse({ code: 0, data: { tenNb: "Absent" } });
      return createJsonResponse(
        makePhieuInPayload([
          makePhieuInItem({ maPhieuIn: "P036", baoCaoId: 128, l1Digital: true, lichSuKyId: 999 }),
        ])
      );
    },
    nowMs: NOW_MS + 40,
  });
  assert.equal(local.setCalls.length, writesBeforeAbsent);

  // - Backfills missing patientName / maHoSo for queued patient 3002
  await getReferralStatus("3002", {
    storage: session,
    localStorage: local,
    mode: "ra_vien",
    fetchImpl: async (url) => {
      if (url.includes("/noi-tru/3002")) {
        return createJsonResponse({ code: 0, data: { tenNb: "BN Backfill", maHoSo: "HS-3002" } });
      }
      return createJsonResponse(
        makePhieuInPayload([
          makePhieuInItem({ maPhieuIn: "P036", baoCaoId: 128, l1Assigned: true, lichSuKyId: 302 }),
          makePhieuInItem({ maPhieuIn: "P060", baoCaoId: 130, soPhieu: "SP1", l1Assigned: true, lichSuKyId: 303 }),
        ])
      );
    },
    nowMs: NOW_MS + 50,
  });
  q = (await local.get(QUEUE_KEY))[QUEUE_KEY];
  const row3002 = q.find((i) => i.patientId === "3002");
  assert.equal(row3002.patientName, "BN Backfill");
  assert.equal(row3002.maHoSo, "HS-3002");

  // - signDirectorTwoForms auto-removes patient when allAssigned === true
  const resDirAll = await signDirectorTwoForms(
    "3001",
    { settings: DEFAULT_SETTINGS },
    {
      storage: session,
      localStorage: local,
      fetchImpl: async (url) => {
        if (url.includes("dsQuyenKyId=2202")) return createJsonResponse(KCV_CATALOG);
        return createJsonResponse(
          makePhieuInPayload([
            makePhieuInItem({
              maPhieuIn: "P036",
              baoCaoId: 128,
              l1Digital: true,
              l2Assigned: true,
              lichSuKyId: 301,
            }),
          ])
        );
      },
      nowMs: NOW_MS + 60,
    }
  );
  assert.equal(resDirAll.ok, true);
  assert.equal(resDirAll.status, "already_signed");
  q = (await local.get(QUEUE_KEY))[QUEUE_KEY];
  assert.equal(q.some((i) => i.patientId === "3001"), false);
});

test("3. runDirectorL2BatchSign: 1x KCV fetch, Step 4 batchState-only, partial retention & 2nd pass, timeout reconcile, 403 vs 401, post-check 401, try/finally", async () => {
  // 3a. Main 3-patient batch: alreadySigned, full assigned, partial retention -> 2nd pass completes
  const session = makeSessionWithToken();
  const local = createMemoryStorage({
    [QUEUE_KEY]: [
      { patientId: "10", patientName: "Already", status: "pending", addedAt: NOW_MS, updatedAt: NOW_MS + 3 },
      { patientId: "20", patientName: "FullAssign", status: "pending", addedAt: NOW_MS, updatedAt: NOW_MS + 2 },
      { patientId: "30", patientName: "Partial", status: "pending", addedAt: NOW_MS, updatedAt: NOW_MS + 1 },
    ],
  });

  let kcvCalls = 0;
  let patient20PostCount = 0;
  let patient30Round = 1;
  const fetchMain = async (url, init) => {
    if (url.includes("dsQuyenKyId=2202")) {
      kcvCalls += 1;
      return createJsonResponse(KCV_CATALOG);
    }
    if (url.includes("/phieu-in/10")) {
      return createJsonResponse(
        makePhieuInPayload([
          makePhieuInItem({ maPhieuIn: "P036", baoCaoId: 128, l1Digital: true, l2Assigned: true, lichSuKyId: 101 }),
        ])
      );
    }
    if (url.includes("/phieu-in/20")) {
      const done = patient20PostCount > 0;
      return createJsonResponse(
        makePhieuInPayload([
          makePhieuInItem({ maPhieuIn: "P036", baoCaoId: 128, l1Digital: true, l2Assigned: done, lichSuKyId: 201 }),
        ])
      );
    }
    if (url.includes("/phieu-in/30")) {
      if (patient30Round === 1) {
        return createJsonResponse(
          makePhieuInPayload([
            makePhieuInItem({ maPhieuIn: "P036", baoCaoId: 128, l1Digital: true, l2Assigned: true, lichSuKyId: 301 }),
            makePhieuInItem({ maPhieuIn: "P060", baoCaoId: 130, soPhieu: "P60-30", l1Assigned: true, l1Digital: false, lichSuKyId: 302 }),
          ])
        );
      }
      return createJsonResponse(
        makePhieuInPayload([
          makePhieuInItem({ maPhieuIn: "P036", baoCaoId: 128, l1Digital: true, l2Assigned: true, lichSuKyId: 301 }),
          makePhieuInItem({ maPhieuIn: "P060", baoCaoId: 130, soPhieu: "P60-30", l1Digital: true, l2Assigned: init?.reconcile30 === true, lichSuKyId: 302 }),
        ])
      );
    }
    if (url.includes("/trinh-ky") && init?.method === "POST") {
      const body = JSON.parse(init.body);
      if (body.id === 201) {
        patient20PostCount += 1;
        // Simulate timeout that ACTUALLY succeeded server-side -> reconciled by post-check
        return createJsonResponse({ code: 504 }, 504);
      }
      if (body.id === 302) {
        return createJsonResponse({ code: 0, data: { id: 302 } });
      }
    }
    return createJsonResponse({ code: 500 }, 500);
  };

  const batch1 = await runDirectorL2BatchSign(
    { settings: DEFAULT_SETTINGS },
    { storage: session, localStorage: local, fetchImpl: fetchMain, staggerMs: 0, nowMs: NOW_MS + 100 }
  );
  assert.equal(batch1.ok, true);
  assert.equal(kcvCalls, 1, "must fetch KCV (2202) catalog EXACTLY once per batch");
  // Step 4 write must ONLY touch BATCH_KEY (no upfront row mutation to running)
  assert.deepEqual(Object.keys(local.setCalls[0]), [BATCH_KEY]);
  assert.equal(local.setCalls[0][BATCH_KEY].running, true);
  // Total local.set calls: 1 (Step 4) + 3 (1 per patient) + 1 (Step 6) = 5
  assert.equal(local.setCalls.length, 5);
  assert.equal(batch1.data.alreadySignedCount, 1);
  assert.equal(batch1.data.assignedCount, 1, "timeout POST on patient 20 reconciled as assigned");
  assert.equal(batch1.data.partialCount, 1);
  assert.equal(batch1.data.queue.length, 1);
  assert.equal(batch1.data.queue[0].patientId, "30");
  assert.equal(batch1.data.queue[0].status, DIRECTOR_L2_ITEM_STATUSES.PARTIAL);

  // Second pass completes patient 30 once P060 C1 is digitally signed
  patient30Round = 2;
  let p30PostDone = false;
  const batch2 = await runDirectorL2BatchSign(
    { settings: DEFAULT_SETTINGS },
    {
      storage: session,
      localStorage: local,
      staggerMs: 0,
      nowMs: NOW_MS + 200,
      fetchImpl: async (url, init) => {
        if (url.includes("dsQuyenKyId=2202")) return createJsonResponse(KCV_CATALOG);
        if (url.includes("/phieu-in/30")) {
          return createJsonResponse(
            makePhieuInPayload([
              makePhieuInItem({ maPhieuIn: "P036", baoCaoId: 128, l1Digital: true, l2Assigned: true, lichSuKyId: 301 }),
              makePhieuInItem({ maPhieuIn: "P060", baoCaoId: 130, soPhieu: "P60-30", l1Digital: true, l2Assigned: p30PostDone, lichSuKyId: 302 }),
            ])
          );
        }
        if (url.includes("/trinh-ky") && init?.method === "POST") {
          p30PostDone = true;
          return createJsonResponse({ code: 0, data: { id: 302 } });
        }
        return createJsonResponse({ code: 500 }, 500);
      },
    }
  );
  assert.equal(batch2.ok, true);
  assert.equal(batch2.status, "completed");
  assert.equal(batch2.data.assignedCount, 1);
  assert.equal(batch2.data.queue.length, 0);

  // 3b. HTTP 403 does NOT evict token or trigger authStopped; HTTP 401 stops immediately & preserves rows
  const session403 = makeSessionWithToken();
  const local403 = createMemoryStorage({
    [QUEUE_KEY]: [
      { patientId: "40", patientName: "Forbidden", status: "pending", addedAt: NOW_MS, updatedAt: NOW_MS + 2 },
      { patientId: "50", patientName: "AuthStop", status: "pending", addedAt: NOW_MS, updatedAt: NOW_MS + 1 },
      { patientId: "60", patientName: "Untouched", status: "pending", addedAt: NOW_MS, updatedAt: NOW_MS },
    ],
  });
  let p40Post = 0;
  const res403_401 = await runDirectorL2BatchSign(
    { settings: DEFAULT_SETTINGS },
    {
      storage: session403,
      localStorage: local403,
      staggerMs: 0,
      nowMs: NOW_MS + 300,
      fetchImpl: async (url, init) => {
        if (url.includes("dsQuyenKyId=2202")) return createJsonResponse(KCV_CATALOG);
        if (url.includes("/phieu-in/40")) {
          return createJsonResponse(
            makePhieuInPayload([
              makePhieuInItem({ maPhieuIn: "P036", baoCaoId: 128, l1Digital: true, lichSuKyId: 401 }),
            ])
          );
        }
        if (url.includes("/phieu-in/50")) {
          return createJsonResponse(
            makePhieuInPayload([
              makePhieuInItem({ maPhieuIn: "P036", baoCaoId: 128, l1Digital: true, lichSuKyId: 501 }),
            ])
          );
        }
        if (url.includes("/trinh-ky") && init?.method === "POST") {
          const body = JSON.parse(init.body);
          if (body.id === 401) {
            p40Post += 1;
            return createJsonResponse({ code: 403, message: "No perm" }, 403);
          }
          if (body.id === 501) {
            return createJsonResponse({ code: 401, message: "Expired" }, 401);
          }
        }
        return createJsonResponse({ code: 500 }, 500);
      },
    }
  );
  assert.equal(p40Post, 1);
  assert.equal(res403_401.ok, false);
  assert.equal(res403_401.authStopped, true);
  assert.equal(res403_401.data.failedCount, 1);
  assert.equal(res403_401.data.queue.length, 3, "all remaining rows preserved on 401");

  // 3c. Post-check HTTP 401 triggers authStopped
  const sessionPost401 = makeSessionWithToken();
  const localPost401 = createMemoryStorage({
    [QUEUE_KEY]: [
      { patientId: "70", patientName: "Post401", status: "pending", addedAt: NOW_MS, updatedAt: NOW_MS },
    ],
  });
  let p70PhieuInCalls = 0;
  const resPost401 = await runDirectorL2BatchSign(
    { settings: DEFAULT_SETTINGS },
    {
      storage: sessionPost401,
      localStorage: localPost401,
      staggerMs: 0,
      nowMs: NOW_MS + 400,
      fetchImpl: async (url, init) => {
        if (url.includes("dsQuyenKyId=2202")) return createJsonResponse(KCV_CATALOG);
        if (url.includes("/phieu-in/70")) {
          p70PhieuInCalls += 1;
          if (p70PhieuInCalls === 1) {
            return createJsonResponse(
              makePhieuInPayload([
                makePhieuInItem({ maPhieuIn: "P036", baoCaoId: 128, l1Digital: true, lichSuKyId: 701 }),
              ])
            );
          }
          return createJsonResponse({ code: 401 }, 401);
        }
        if (url.includes("/trinh-ky") && init?.method === "POST") {
          return createJsonResponse({ code: 0, data: { id: 701 } });
        }
        return createJsonResponse({ code: 500 }, 500);
      },
    }
  );
  assert.equal(resPost401.ok, false);
  assert.equal(resPost401.authStopped, true);

  // 3d. Unexpected exception inside try/finally resets batchState.running = false
  const sessionCrash = makeSessionWithToken();
  const localCrash = createMemoryStorage({
    [QUEUE_KEY]: [
      { patientId: "80", patientName: "Crash", status: "running", addedAt: NOW_MS, updatedAt: NOW_MS },
      { patientId: "81", patientName: "Crash2", status: "pending", addedAt: NOW_MS, updatedAt: NOW_MS },
    ],
  });
  await assert.rejects(() =>
    runDirectorL2BatchSign(
      { settings: DEFAULT_SETTINGS },
      {
        storage: sessionCrash,
        localStorage: localCrash,
        staggerMs: 10,
        delayImpl: async () => { throw new Error("unexpected delay crash"); },
        nowMs: NOW_MS + 500,
        fetchImpl: async (url) => {
          if (url.includes("dsQuyenKyId=2202")) return createJsonResponse(KCV_CATALOG);
          return createJsonResponse(
            makePhieuInPayload([
              makePhieuInItem({ maPhieuIn: "P036", baoCaoId: 128, l1Digital: true, l2Assigned: true, lichSuKyId: 801 }),
            ])
          );
        },
      }
    )
  );
  const crashedBatch = (await localCrash.get(BATCH_KEY))[BATCH_KEY];
  assert.equal(crashedBatch.running, false);
});

test("4. Cross-origin shared workflow sync (LAN <-> vduh) with isolated Bearer tokens", async () => {
  const session = makeSessionWithToken(HIS_API_ORIGIN, makeValidToken({ userName: "lan.user" }));
  const local = createMemoryStorage();

  // Added on LAN
  const addLan = await addDirectorL2QueueItem(
    { patientId: "777", patientName: "BN Shared", maHoSo: "HS-777" },
    {
      apiOrigin: HIS_API_ORIGIN,
      webOrigin: HIS_WEB_ORIGIN,
      storage: session,
      localStorage: local,
      skipEnrichment: true,
      nowMs: NOW_MS,
    }
  );
  assert.equal(addLan.ok, true);
  assert.equal(addLan.data.sharedScope, HIS_SHARED_WORKFLOW_SCOPE);

  // Immediately visible on vduh
  const stateVduh = await getDirectorL2QueueState(
    {},
    {
      apiOrigin: HIS_VDUH_API_ORIGIN,
      webOrigin: HIS_VDUH_ORIGIN,
      localStorage: local,
      nowMs: NOW_MS + 10,
    }
  );
  assert.equal(stateVduh.ok, true);
  assert.equal(stateVduh.data.sharedScope, HIS_SHARED_WORKFLOW_SCOPE);
  assert.equal(stateVduh.data.queue.length, 1);
  assert.equal(stateVduh.data.queue[0].patientId, "777");

  // LAN token MUST NOT be used on vduh
  const vduhBatch = await runDirectorL2BatchSign(
    { settings: DEFAULT_SETTINGS },
    {
      apiOrigin: HIS_VDUH_API_ORIGIN,
      webOrigin: HIS_VDUH_ORIGIN,
      storage: session,
      localStorage: local,
      nowMs: NOW_MS + 20,
    }
  );
  assert.equal(vduhBatch.ok, false);
  assert.equal(vduhBatch.code, "NO_TOKEN");
});

test("5. createMessageHandler routes all 5 Director L2 MESSAGE_TYPES + forwards patientName/maHoSo & batchInFlightMap", async () => {
  const session = makeSessionWithToken();
  const local = createMemoryStorage();
  const directorBatchInFlightMap = new Map();

  const handler = createMessageHandler({
    runtimeId: "ext-id",
    storage: session,
    localStorage: local,
    directorBatchInFlightMap,
    staggerMs: 0,
    nowMs: NOW_MS,
    fetchImpl: async (url) => {
      if (url.includes("dsQuyenKyId=2202")) return createJsonResponse(KCV_CATALOG);
      if (url.includes("/phieu-in/444")) {
        return createJsonResponse(
          makePhieuInPayload([
            makePhieuInItem({ maPhieuIn: "P036", baoCaoId: 128, l1Assigned: true, lichSuKyId: 4441 }),
          ])
        );
      }
      if (url.includes("/phieu-in/555")) {
        return createJsonResponse(
          makePhieuInPayload([
            makePhieuInItem({ maPhieuIn: "P036", baoCaoId: 128, l1Digital: true, l2Assigned: true, lichSuKyId: 5551 }),
          ])
        );
      }
      return createJsonResponse({ code: 500 }, 500);
    },
  });

  // SIGN_DISCHARGE_FOUR_FORMS forwards patientName/maHoSo & localStorage for auto-enqueue
  const signRes = await sendMsg(handler, {
    type: MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS,
    nbDotDieuTriId: "444",
    patientName: "Forwarded Name",
    maHoSo: "HS-444",
  });
  assert.equal(signRes.ok, true);
  assert.equal(signRes.data.enqueuedDirectorL2, true);

  // ADD_DIRECTOR_L2_QUEUE_ITEM
  const addRes = await sendMsg(handler, {
    type: MESSAGE_TYPES.ADD_DIRECTOR_L2_QUEUE_ITEM,
    item: { patientId: "555", patientName: "Batch Done" },
  });
  assert.equal(addRes.ok, true);

  // GET_DIRECTOR_L2_QUEUE_STATE
  const getRes = await sendMsg(handler, {
    type: MESSAGE_TYPES.GET_DIRECTOR_L2_QUEUE_STATE,
  });
  assert.equal(getRes.ok, true);
  assert.equal(getRes.data.queue.length, 2);
  const row444 = getRes.data.queue.find((i) => i.patientId === "444");
  assert.equal(row444.patientName, "Forwarded Name");
  assert.equal(row444.maHoSo, "HS-444");

  // RUN_DIRECTOR_L2_BATCH_SIGN (removes 555 alreadySigned, retains 444 waiting L1)
  const batchRes = await sendMsg(handler, {
    type: MESSAGE_TYPES.RUN_DIRECTOR_L2_BATCH_SIGN,
    settings: DEFAULT_SETTINGS,
  });
  assert.equal(batchRes.ok, true);
  assert.equal(batchRes.data.alreadySignedCount, 1);
  assert.equal(batchRes.data.waitingL1Count, 1);
  assert.equal(batchRes.data.queue.length, 1);
  assert.equal(batchRes.data.queue[0].patientId, "444");

  // REMOVE_DIRECTOR_L2_QUEUE_ITEM
  const remRes = await sendMsg(handler, {
    type: MESSAGE_TYPES.REMOVE_DIRECTOR_L2_QUEUE_ITEM,
    patientId: "444",
  });
  assert.equal(remRes.ok, true);
  assert.equal(remRes.data.queue.length, 0);

  // CLEAR_DIRECTOR_L2_QUEUE blocked when batchInFlightMap active
  directorBatchInFlightMap.set(HIS_SHARED_WORKFLOW_SCOPE, Promise.resolve());
  const blockedRes = await sendMsg(handler, {
    type: MESSAGE_TYPES.CLEAR_DIRECTOR_L2_QUEUE,
  });
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.code, "BATCH_IN_PROGRESS");

  directorBatchInFlightMap.delete(HIS_SHARED_WORKFLOW_SCOPE);
  const clearRes = await sendMsg(handler, {
    type: MESSAGE_TYPES.CLEAR_DIRECTOR_L2_QUEUE,
  });
  assert.equal(clearRes.ok, true);
  assert.equal(clearRes.data.queue.length, 0);
});
