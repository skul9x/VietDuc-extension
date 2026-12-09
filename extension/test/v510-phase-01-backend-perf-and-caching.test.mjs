import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CATALOG_CACHE_TTL_MS,
  DISCHARGE_MODES,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  LOGIN_SIGN_PERMISSION_ID,
  MESSAGE_TYPES,
  PREOP_STAGES,
  REFERRAL_SIGN_PERMISSION_ID,
  STORAGE_KEYS,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import { buildPreopSessionKey, composePreopMealTimestamps } from "../src/shared/preop-domain.js";
import {
  clearBearerToken,
  createMessageHandler,
  fetchStaffDirectory,
  readBearerToken,
  writeBearerToken,
} from "../src/background/his-api-service.js";
import {
  getPatientAddress,
  getReferralStatus,
  signReferralFourForms,
} from "../src/background/referral-service.js";
import {
  runPreopCement,
  runPreopEnema,
  runPreopMeal,
  writePreopSessionState,
} from "../src/background/preop-service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BG_DIR = path.resolve(__dirname, "../src/background");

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

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    _map: map,
    async get(keys) {
      if (keys == null) {
        return Object.fromEntries(map.entries());
      }
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (map.has(k)) {
          out[k] = map.get(k);
        }
      }
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj ?? {})) {
        map.set(k, structuredClone(v));
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        map.delete(k);
      }
    },
  };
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

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createPopupSender() {
  return {
    id: "test-extension-id",
    url: "chrome-extension://test-extension-id/src/popup/popup.html",
  };
}

function dispatchMessage(handler, message, sender = createPopupSender()) {
  return new Promise((resolve) => {
    const isAsync = handler(message, sender, (response) => resolve(response));
    if (!isAsync) {
      // synchronous sendResponse already resolved if called
    }
  });
}

describe("v5.10 Phase 01: Backend Parallelization, 2-Tier Caching & Address RPC", () => {
  it("static check: zero dynamic import() in extension/src/background/*.js", () => {
    const files = fs.readdirSync(BG_DIR).filter((f) => f.endsWith(".js"));
    assert.ok(files.includes("session-catalog-cache.js"));
    for (const file of files) {
      const content = fs.readFileSync(path.join(BG_DIR, file), "utf8");
      assert.equal(
        /\bimport\s*\(/.test(content),
        false,
        `Dynamic import() is forbidden in Service Worker file: ${file}`
      );
    }
  });

  it("1. Concurrent RTT waves in runPreopCement: overlaps tinh-tien+tuong-tac-thuoc, sheetDetail+phieu-in, stt-hien-thi+postCheck, 0 duplicate pre-check phieu-in, <= 14 waves", async () => {
    const storage = createMemoryStorage();
    const token = createFakeJwt({ nhanVienId: 4586 });
    await writeBearerToken(storage, token, HIS_API_ORIGIN);

    const activeUrls = new Set();
    const concurrentPairsObserved = [];
    const calls = [];
    let waveCounter = 0;
    let currentWaveUrls = [];
    let waveOpen = false;

    const trackedPairs = [
      ["/nb-dv-thuoc/tinh-tien", "/nb-dv-thuoc/tuong-tac-thuoc"],
      ["/nb-to-dieu-tri/tong-hop/1281905", "/phieu-in/"],
      ["/nb-dich-vu/stt-hien-thi", "/phieu-in/"],
    ];

    const recordWaveUrl = (url) => {
      if (!waveOpen) {
        waveOpen = true;
        waveCounter += 1;
        currentWaveUrls = [];
        queueMicrotask(() => {
          waveOpen = false;
        });
      }
      currentWaveUrls.push(url);
    };

    const fetchImpl = async (url, init = {}) => {
      const method = (init.method ?? "GET").toUpperCase();
      recordWaveUrl(`${method} ${url}`);
      activeUrls.add(url);
      for (const [a, b] of trackedPairs) {
        const hasA = [...activeUrls].some((u) => u.includes(a));
        const hasB = [...activeUrls].some((u) => u.includes(b));
        if (hasA && hasB) {
          concurrentPairsObserved.push(`${a} || ${b}`);
        }
      }

      // Yield a tick so sibling Promise.all calls enter activeUrls before resolving
      await new Promise((r) => setTimeout(r, 2));
      activeUrls.delete(url);
      calls.push({ method, url });

      if (url.includes("/nb-dot-dieu-tri/597314")) {
        return createJsonResponse({ data: { id: 597314, khoaNbId: 180, dsCdChinh: [{ id: 8606, ma: "M48.0", ten: "Hẹp ống sống" }] } });
      }
      if (url.includes("/nb-chi-so-song")) {
        return createJsonResponse({ data: [{ id: 1, mach: 78, nhietDo: 36.7, huyetApTamThu: 120, huyetApTamTruong: 80 }] });
      }
      if (url.includes("/nb-to-dieu-tri/tong-hop?")) {
        return createJsonResponse({
          data: [
            {
              id: 1281796,
              khoaChiDinhId: 180,
              thoiGianYLenh: "2026-12-06 10:00:00",
              dsCdChinh: [{ id: 8606, ma: "M48.0", ten: "Hẹp ống sống" }],
            },
          ],
        });
      }
      if (url.includes("/nb-dot-dieu-tri/noi-tru/597314")) {
        return createJsonResponse({ data: { id: 597314, khoaNbId: 180, doiTuong: 2, doiTuongKcb: 3, loaiDoiTuongId: 1 } });
      }
      if (method === "POST" && url.endsWith("/api/his/v1/nb-to-dieu-tri")) {
        return createJsonResponse({ data: { id: 1281905, nbDotDieuTriId: 597314 } });
      }
      if (url.includes("/kho-thiet-lap-chon-kho/theo-tai-khoan")) {
        return createJsonResponse({ data: [{ khoId: 402, maKho: "KL", tenKho: "Khoa Lâm sàng", active: true }] });
      }
      if (url.includes("/kho-ton-kho/tong-hop")) {
        return createJsonResponse({
          data: [
            {
              dichVuId: 46200,
              ma: "26.99999.1",
              ten: "Paracetamol 500mg",
              soLuong: 100,
              soLuongKhaDung: 100,
              soLuongChiDinh: 2,
              soLuong1Lan: 1,
              soLan1Ngay: 2,
              soNgay: 1,
              duongDungId: 1,
              giaKhongBaoHiem: 1000,
              giaBaoHiem: 1000,
              khoId: 402,
            },
          ],
        });
      }
      if (url.includes("/nb-dv-thuoc/tong-hop")) {
        return createJsonResponse({ data: [] });
      }
      if (url.includes("/nb-dv-thuoc/tinh-tien")) {
        return createJsonResponse({ data: [{ dichVuId: 46200, thanhTien: 2000 }] });
      }
      if (url.includes("/nb-dv-thuoc/tuong-tac-thuoc")) {
        return createJsonResponse({ data: [] });
      }
      if (method === "POST" && url.endsWith("/api/his/v1/nb-dv-thuoc")) {
        return createJsonResponse({ data: [{ id: 9001, dichVuId: 46200 }] });
      }
      if (url.includes("/nb-to-dieu-tri/tong-hop/1281905")) {
        return createJsonResponse({
          data: {
            id: 1281905,
            nbDotDieuTriId: 597314,
            yKienTruongKhoa: null,
            dsCdChinh: [{ id: 8606, ma: "M48.0", ten: "Hẹp ống sống" }],
          },
        });
      }
      if (url.includes("/nb-dot-dieu-tri/phieu-in")) {
        const isPostSign = calls.some((c) => c.url.includes("/nv-lich-su-ky/trinh-ky"));
        return createJsonResponse({
          data: [
            {
              id: 369,
              ma: "P088",
              maBaoCao: "EMR_BA077",
              daKy: isPostSign,
              dsFile: isPostSign ? ["signed.pdf"] : [],
            },
          ],
        });
      }
      if (method === "PATCH" && url.endsWith("/nb-to-dieu-tri/1281905")) {
        return createJsonResponse({ data: { id: 1281905, yKienTruongKhoa: "Đồng ý" } });
      }
      if (url.includes("/nb-to-dieu-tri/to-dieu-tri/1281905")) {
        return createJsonResponse({
          data: {
            dsToDieuTri: [
              {
                id: 1281905,
                nbDotDieuTriId: 597314,
                dsCdChinh: [{ id: 8606, ma: "M48.0", ten: "Hẹp ống sống" }],
                dsThuoc: [{ id: 9001, dichVuId: 46200, stt: 1 }],
              },
            ],
          },
        });
      }
      if (method === "PATCH" && url.endsWith("/api/his/v1/nb-to-dieu-tri")) {
        return createJsonResponse({
          data: [
            {
              id: 1281905,
              nbDotDieuTriId: 597314,
              dsThuoc: [{ id: 9001, dichVuId: 46200, stt: 1 }],
            },
          ],
        });
      }
      if (url.includes("/nv-lich-su-ky/trinh-ky")) {
        return createJsonResponse({ data: { id: 777 } });
      }
      if (url.includes("/nb-dich-vu/stt-hien-thi")) {
        return createJsonResponse({ data: { ok: true } });
      }
      throw new Error(`Unexpected URL in test 1: ${method} ${url}`);
    };

    const result = await runPreopCement(
      { nbDotDieuTriId: "597314", templateCase: TEMPLATE_CASES.LUNG },
      { fetchImpl, storage, nowMs: 1_700_000_000_000 }
    );

    assert.equal(result.ok, true, result.message);
    assert.equal(result.pipelineState.stage, PREOP_STAGES.COMPLETED);

    // 1. Concurrent pair assertions
    assert.ok(
      concurrentPairsObserved.includes("/nb-dv-thuoc/tinh-tien || /nb-dv-thuoc/tuong-tac-thuoc"),
      "Expected tinh-tien and tuong-tac-thuoc to overlap concurrently"
    );
    assert.ok(
      concurrentPairsObserved.includes("/nb-to-dieu-tri/tong-hop/1281905 || /phieu-in/"),
      "Expected sheetDetail and phieu-in to overlap concurrently"
    );
    assert.ok(
      concurrentPairsObserved.includes("/nb-dich-vu/stt-hien-thi || /phieu-in/"),
      "Expected stt-hien-thi and post-check phieu-in to overlap concurrently"
    );

    // 2. Zero duplicate pre-check phieu-in calls (only 2 total: 1 pre-check reused + 1 post-check)
    const phieuInCalls = calls.filter((c) => c.url.includes("/nb-dot-dieu-tri/phieu-in"));
    assert.equal(phieuInCalls.length, 2);

    // 3. Wave reduction (<= 14 waves from IDLE)
    assert.ok(waveCounter <= 14, `Expected <= 14 sequential waves, got ${waveCounter}`);
  });

  it("2. Enema parallelization & 2-tier reception counter cache (runPreopEnema)", async () => {
    const storage = createMemoryStorage();
    const tokenSignerA = createFakeJwt({ nhanVienId: 1001 });
    const tokenSignerB = createFakeJwt({ nhanVienId: 2002 });
    await writeBearerToken(storage, tokenSignerA, HIS_API_ORIGIN);

    const nowMs = 1_700_000_000_000;
    // Seed CARE_CREATED for two patients on origin A
    for (const pid of ["6001", "6002"]) {
      await writePreopSessionState(
        {
          apiOrigin: HIS_API_ORIGIN,
          patientId: pid,
          signerNhanVienId: 1001,
          nowMs,
          state: { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: Number(pid) + 1000, thoiGianYLenh: "2026-12-07 08:00:00" },
        },
        storage
      );
    }

    const activeUrls = new Set();
    let enemaNoiTruOverlapped = false;
    let quayFetchCount = 0;

    const fetchImpl = async (url, init = {}) => {
      const method = (init.method ?? "GET").toUpperCase();
      activeUrls.add(url);
      if (
        [...activeUrls].some((u) => u.includes("/nb-dv-cdha-tdcn-pt-tt/tong-hop")) &&
        [...activeUrls].some((u) => u.includes("/nb-dot-dieu-tri/noi-tru/"))
      ) {
        enemaNoiTruOverlapped = true;
      }
      await new Promise((r) => setTimeout(r, 2));
      activeUrls.delete(url);

      if (url.includes("/nb-dv-cdha-tdcn-pt-tt/tong-hop")) {
        return createJsonResponse({ data: [] });
      }
      if (url.includes("/nb-dot-dieu-tri/noi-tru/")) {
        return createJsonResponse({
          data: {
            khoaNbId: 180,
            maKhoaNb: "KPTCS",
            doiTuongKcb: 3,
            loaiDoiTuongId: 1,
            ngaySinh: "1980-01-01",
            thoiGianVaoVien: "2026-12-05",
          },
        });
      }
      if (url.includes("/dm-dv-ky-thuat/tong-hop")) {
        return createJsonResponse({
          data: [
            {
              dichVuId: 17891,
              ma: "09090090",
              ten: "Thụt tháo",
              dsPhongThucHien: [{ phongId: 55, maKhoa: "KPTCS" }],
              dsLoaiHinhThanhToan: [{ loaiHinhThanhToanId: 2 }],
            },
          ],
        });
      }
      if (url.includes("/dm-quay-tiep-don/theo-tai-khoan")) {
        quayFetchCount += 1;
        return createJsonResponse({ data: [{ id: 88, active: true }] });
      }
      if (url.includes("/nb-dv-cdha-tdcn-pt-tt/tinh-tien")) {
        return createJsonResponse({ data: [{ dichVuId: 17891 }] });
      }
      if (method === "POST" && url.endsWith("/api/his/v1/nb-dv-cdha-tdcn-pt-tt")) {
        return createJsonResponse({ data: [{ id: 555 }] });
      }
      throw new Error(`Unexpected URL in test 2: ${method} ${url}`);
    };

    const r1 = await runPreopEnema({ nbDotDieuTriId: "6001" }, { fetchImpl, storage, nowMs });
    assert.equal(r1.ok, true, r1.message);
    assert.equal(enemaNoiTruOverlapped, true, "existingEnema and noiTru must run concurrently");
    assert.equal(quayFetchCount, 1);

    // Second patient with same signer & origin hits Tier 1 RAM cache (0 quay fetches)
    const r2 = await runPreopEnema({ nbDotDieuTriId: "6002" }, { fetchImpl, storage, nowMs: nowMs + 1000 });
    assert.equal(r2.ok, true, r2.message);
    assert.equal(quayFetchCount, 1);

    // Fresh SW simulation (new storage area pre-seeded with Tier 2 entry from first storage)
    const freshStorage = createMemoryStorage(Object.fromEntries(storage._map.entries()));
    await writePreopSessionState(
      {
        apiOrigin: HIS_API_ORIGIN,
        patientId: "6003",
        signerNhanVienId: 1001,
        nowMs,
        state: { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: 7003, thoiGianYLenh: "2026-12-07 08:00:00" },
      },
      freshStorage
    );
    const r3 = await runPreopEnema({ nbDotDieuTriId: "6003" }, { fetchImpl, storage: freshStorage, nowMs: nowMs + 2000 });
    assert.equal(r3.ok, true, r3.message);
    assert.equal(quayFetchCount, 1, "Fresh SW must hit Tier 2 chrome.storage.session without fetching");

    // Different signer (nhanVienId: 2002) must NOT reuse signer 1001's counter cache
    await writeBearerToken(storage, tokenSignerB, HIS_API_ORIGIN);
    await writePreopSessionState(
      {
        apiOrigin: HIS_API_ORIGIN,
        patientId: "6004",
        signerNhanVienId: 2002,
        nowMs,
        state: { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: 7004, thoiGianYLenh: "2026-12-07 08:00:00" },
      },
      storage
    );
    const r4 = await runPreopEnema({ nbDotDieuTriId: "6004" }, { fetchImpl, storage, nowMs: nowMs + 3000 });
    assert.equal(r4.ok, true, r4.message);
    assert.equal(quayFetchCount, 2, "Different signerNhanVienId must fetch its own reception counter");
  });

  it("3. Meal retry fast-path (runPreopMeal): skips loadPatientClinicalContext when pendingMealsByDate[dateKey].toDieuTriId exists", async () => {
    const storage = createMemoryStorage();
    const token = createFakeJwt({ nhanVienId: 4586 });
    await writeBearerToken(storage, token, HIS_API_ORIGIN);

    const nowDate = new Date(2026, 11, 7, 10, 0, 0);
    const mealTimes = composePreopMealTimestamps(1, nowDate);
    const calledUrls = [];

    // Case A: mealOrdered: true -> 0 loadPatientClinicalContext calls & 0 noi-tru calls
    await writePreopSessionState(
      {
        apiOrigin: HIS_API_ORIGIN,
        patientId: "7001",
        signerNhanVienId: 4586,
        nowMs: nowDate.getTime(),
        state: {
          pendingMealsByDate: {
            [mealTimes.dateKey]: {
              toDieuTriId: 991001,
              thoiGianYLenh: mealTimes.sheetTimestamp,
              mealOrdered: true,
            },
          },
        },
      },
      storage
    );

    const fetchImpl = async (url, init = {}) => {
      const method = (init.method ?? "GET").toUpperCase();
      calledUrls.push(`${method} ${url}`);

      if (url.includes("/nb-dv-suat-an/tong-hop")) {
        return createJsonResponse({
          data: url.includes("7001") ? [{ id: 1, maDichVu: "PT00.Trưa" }] : [],
        });
      }
      if (url.includes("/nb-dot-dieu-tri/noi-tru/7002")) {
        return createJsonResponse({
          data: { id: 7002, khoaNbId: 180, doiTuong: 2, doiTuongKcb: 3, loaiDoiTuongId: 1 },
        });
      }
      if (url.includes("/dm-dv-ky-thuat/tong-hop")) {
        return createJsonResponse({ data: [{ dichVuId: 25236, ma: "PT00.Trưa", ten: "Suất ăn" }] });
      }
      if (url.includes("/nb-dv-suat-an/tinh-tien")) {
        return createJsonResponse({ data: [{ dichVuId: 25236 }] });
      }
      if (method === "POST" && url.endsWith("/api/his/v1/nb-dv-suat-an")) {
        return createJsonResponse({ data: [{ id: 333 }] });
      }
      if (url.includes("/nb-dot-dieu-tri/phieu-in")) {
        const isPost = calledUrls.some((u) => u.includes("/nv-lich-su-ky/trinh-ky"));
        return createJsonResponse({
          data: [{ id: 369, ma: "P088", maBaoCao: "EMR_BA077", daKy: isPost, dsFile: isPost ? ["ok.pdf"] : [] }],
        });
      }
      if (url.includes("/nb-to-dieu-tri/to-dieu-tri/")) {
        return createJsonResponse({
          data: {
            dsToDieuTri: [
              {
                id: 991001,
                nbDotDieuTriId: 7001,
                dsCdChinh: [{ id: 8606, ma: "M48.0", ten: "Hẹp ống sống" }],
              },
            ],
          },
        });
      }
      if (method === "PATCH" && url.endsWith("/api/his/v1/nb-to-dieu-tri")) {
        return createJsonResponse({ data: [{ id: 991001 }] });
      }
      if (url.includes("/nv-lich-su-ky/trinh-ky")) {
        return createJsonResponse({ data: { id: 888 } });
      }
      throw new Error(`Unexpected URL in test 3: ${method} ${url}`);
    };

    const resA = await runPreopMeal(
      { nbDotDieuTriId: "7001", dateOffset: 1 },
      { fetchImpl, storage, nowDate, nowMs: nowDate.getTime() }
    );
    assert.equal(resA.ok, true, resA.message);
    assert.equal(
      calledUrls.some((u) => u.includes("/nb-dot-dieu-tri/7001") || u.includes("/nb-chi-so-song") || u.includes("/nb-to-dieu-tri/tong-hop")),
      false,
      "Must skip loadPatientClinicalContext on mealOrdered=true retry"
    );

    // Case B: mealOrdered: false -> still skips loadPatientClinicalContext, lazily fetches /noi-tru/7002 only
    calledUrls.length = 0;
    await writePreopSessionState(
      {
        apiOrigin: HIS_API_ORIGIN,
        patientId: "7002",
        signerNhanVienId: 4586,
        nowMs: nowDate.getTime(),
        state: {
          pendingMealsByDate: {
            [mealTimes.dateKey]: {
              toDieuTriId: 991002,
              thoiGianYLenh: mealTimes.sheetTimestamp,
              mealOrdered: false,
            },
          },
        },
      },
      storage
    );

    const resB = await runPreopMeal(
      { nbDotDieuTriId: "7002", dateOffset: 1 },
      { fetchImpl, storage, nowDate, nowMs: nowDate.getTime() }
    );
    assert.equal(resB.ok, true, resB.message);
    assert.equal(
      calledUrls.some((u) => u.includes("/nb-dot-dieu-tri/7002") || u.includes("/nb-chi-so-song") || u.includes("/nb-to-dieu-tri/tong-hop")),
      false,
      "Must skip loadPatientClinicalContext on mealOrdered=false retry"
    );
    assert.equal(
      calledUrls.filter((u) => u.includes("/nb-dot-dieu-tri/noi-tru/7002")).length,
      1,
      "Should lazily fetch noi-tru once when meal order is missing"
    );
  });

  it("4. 2-Tier Permission Catalog Cache (dsQuyenKyId=3 & 2202), TTL expiry & origin-scoped 401 eviction", async () => {
    const storage = createMemoryStorage();
    const tokenA = createFakeJwt({ nhanVienId: 4586, sub: "BS_A" });
    const tokenB = createFakeJwt({ nhanVienId: 4586, sub: "BS_B" });
    await writeBearerToken(storage, tokenA, HIS_API_ORIGIN);
    await writeBearerToken(storage, tokenB, HIS_VDUH_API_ORIGIN);

    const catalogCalls = { perm3: 0, perm2202: 0, staff: 0 };
    const signedByOrigin = { [HIS_API_ORIGIN]: new Set(), [HIS_VDUH_API_ORIGIN]: new Set() };
    let return401OnOriginA = false;

    const createEnvFetch = () => async (url, init = {}) => {
      const method = (init.method ?? "GET").toUpperCase();
      if (return401OnOriginA && url.startsWith(HIS_API_ORIGIN)) {
        return createJsonResponse({ message: "Unauthorized" }, 401);
      }

      if (url.includes("/dm-nhan-vien/tong-hop")) {
        catalogCalls.staff += 1;
        return createJsonResponse({ data: [{ id: 1, ma: "VD01", ten: "Bac Si A" }] });
      }
      if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
        catalogCalls.perm3 += 1;
        return createJsonResponse({ data: [{ id: 4586, ma: "BS_A", ten: "BS Kiem Thu", taiKhoan: "BS_KIEM_THU" }] });
      }
      if (url.includes(`dsQuyenKyId=${REFERRAL_SIGN_PERMISSION_ID}`)) {
        catalogCalls.perm2202 += 1;
        return createJsonResponse({ data: [{ id: 9001, ma: "VD01207", ten: "Vũ Văn Cường" }] });
      }
      if (url.includes("/nb-dot-dieu-tri/noi-tru/")) {
        return createJsonResponse({ data: { id: 111, diaChi: "Hà Nội" } });
      }
      if (url.includes("/nb-chuyen-vien?")) {
        return createJsonResponse({ data: [{ id: 5001, soChuyenVien: "CV01" }] });
      }
      if (url.includes("/nb-dot-dieu-tri/phieu-in")) {
        const origin = url.startsWith(HIS_VDUH_API_ORIGIN) ? HIS_VDUH_API_ORIGIN : HIS_API_ORIGIN;
        const s = signedByOrigin[origin];
        return createJsonResponse({
          data: [
            {
              id: 128,
              ma: "P036",
              maBaoCao: "EMR_BA070",
              dsSoPhieu: [{ soPhieu: 301, trangThai: s.has("P036") ? 10 : 0 }],
            },
            {
              id: 7,
              ma: "P054",
              maBaoCao: "EMR_BA072",
              dsSoPhieu: [{ soPhieu: 5001, trangThai: s.has("P054") ? 10 : 0 }],
            },
          ],
        });
      }
      if (url.includes("/nb-dot-dieu-tri/phieu-ra-vien/")) {
        return createJsonResponse({ data: { id: 301 } });
      }
      if (url.includes("/nb-chuyen-vien/phieu-chuyen-vien/5001")) {
        return createJsonResponse({ data: { id: 5001 } });
      }
      if (url.includes("/nv-lich-su-ky/trinh-ky")) {
        const origin = url.startsWith(HIS_VDUH_API_ORIGIN) ? HIS_VDUH_API_ORIGIN : HIS_API_ORIGIN;
        const body = JSON.parse(init.body);
        if (body.baoCaoId === 128) signedByOrigin[origin].add("P036");
        if (body.baoCaoId === 7) signedByOrigin[origin].add("P054");
        return createJsonResponse({ data: { id: 999 } });
      }
      throw new Error(`Unexpected URL in test 4: ${method} ${url}`);
    };

    const fetchImpl = createEnvFetch();
    const t0 = 1_700_000_000_000;

    // First patient on Origin A -> fetches perm3 & perm2202 once
    const s1 = await signReferralFourForms("101", {}, { fetchImpl, storage, apiOrigin: HIS_API_ORIGIN, nowMs: t0 });
    assert.equal(s1.ok, true, s1.message);
    assert.equal(catalogCalls.perm3, 1);
    assert.equal(catalogCalls.perm2202, 1);

    // Second patient on Origin A -> hits Tier 1 RAM (0 catalog HTTP calls)
    signedByOrigin[HIS_API_ORIGIN].clear();
    const s2 = await signReferralFourForms("102", {}, { fetchImpl, storage, apiOrigin: HIS_API_ORIGIN, nowMs: t0 + 1000 });
    assert.equal(s2.ok, true, s2.message);
    assert.equal(catalogCalls.perm3, 1);
    assert.equal(catalogCalls.perm2202, 1);

    // Fresh SW simulation (new storage seeded with Tier 2 from first storage) -> 0 catalog HTTP calls
    const freshSwStorage = createMemoryStorage(Object.fromEntries(storage._map.entries()));
    signedByOrigin[HIS_API_ORIGIN].clear();
    const s3 = await signReferralFourForms("103", {}, { fetchImpl, storage: freshSwStorage, apiOrigin: HIS_API_ORIGIN, nowMs: t0 + 2000 });
    assert.equal(s3.ok, true, s3.message);
    assert.equal(catalogCalls.perm3, 1);
    assert.equal(catalogCalls.perm2202, 1);

    // Expired TTL -> lazy eviction & re-fetch
    signedByOrigin[HIS_API_ORIGIN].clear();
    const s4 = await signReferralFourForms(
      "104",
      {},
      { fetchImpl, storage: freshSwStorage, apiOrigin: HIS_API_ORIGIN, nowMs: t0 + CATALOG_CACHE_TTL_MS + 5000 }
    );
    assert.equal(s4.ok, true, s4.message);
    assert.equal(catalogCalls.perm3, 2);
    assert.equal(catalogCalls.perm2202, 2);

    // Populate staff & perm caches on BOTH Origin A and Origin B
    await fetchStaffDirectory({ fetchImpl, storage, apiOrigin: HIS_API_ORIGIN, nowMs: t0 });
    await fetchStaffDirectory({ fetchImpl, storage, apiOrigin: HIS_VDUH_API_ORIGIN, nowMs: t0 });
    await signReferralFourForms("201", {}, { fetchImpl, storage, apiOrigin: HIS_VDUH_API_ORIGIN, nowMs: t0 });
    const perm3KeyB = `${STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX}${HIS_VDUH_API_ORIGIN}::${LOGIN_SIGN_PERMISSION_ID}`;
    const staffKeyA = `${STORAGE_KEYS.STAFF_CATALOG_ORIGIN_PREFIX}${HIS_API_ORIGIN}`;
    const staffKeyB = `${STORAGE_KEYS.STAFF_CATALOG_ORIGIN_PREFIX}${HIS_VDUH_API_ORIGIN}`;
    assert.ok(storage._map.has(perm3KeyB));
    assert.ok(storage._map.has(staffKeyA));
    assert.ok(storage._map.has(staffKeyB));

    // Trigger 401 on Origin A -> evicts Origin A's token + all Origin A catalog keys, leaves Origin B intact
    return401OnOriginA = true;
    const failA = await fetchStaffDirectory({ fetchImpl, storage, apiOrigin: HIS_API_ORIGIN, forceRefresh: true, nowMs: t0 });
    assert.equal(failA.ok, false);
    assert.equal(failA.code, "UNAUTHORIZED");
    assert.equal(await readBearerToken(storage, HIS_API_ORIGIN), null);
    assert.equal(storage._map.has(staffKeyA), false);
    assert.equal(storage._map.has(`${STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX}${HIS_API_ORIGIN}::${LOGIN_SIGN_PERMISSION_ID}`), false);

    // Origin B must remain untouched
    assert.equal(await readBearerToken(storage, HIS_VDUH_API_ORIGIN), tokenB);
    assert.ok(storage._map.has(staffKeyB));
    assert.ok(storage._map.has(perm3KeyB));

    await clearBearerToken(storage, HIS_VDUH_API_ORIGIN);
    assert.equal(storage._map.has(perm3KeyB), false);
  });

  it("5. Mode-scoped getReferralStatus & GET_PATIENT_ADDRESS RPC", async () => {
    const storage = createMemoryStorage();
    const token = createFakeJwt({ nhanVienId: 4586 });
    await writeBearerToken(storage, token, HIS_API_ORIGIN);

    const calledUrls = [];
    const fetchImpl = async (url) => {
      calledUrls.push(url);
      if (url.includes("/nb-dot-dieu-tri/noi-tru/8801")) {
        return createJsonResponse({ data: { id: 8801, diaChi: "Số 40 Tràng Thi, Hoàn Kiếm, Hà Nội" } });
      }
      if (url.includes("/nb-dot-dieu-tri/noi-tru/8802")) {
        return createJsonResponse({ data: { id: 8802 } });
      }
      if (url.includes("/nb-dot-dieu-tri/phieu-in")) {
        return createJsonResponse({ data: [] });
      }
      if (url.includes("/nb-chuyen-vien")) {
        return createJsonResponse({ data: [{ id: 123 }] });
      }
      throw new Error(`Unexpected URL in test 5: ${url}`);
    };

    // ra_vien mode -> 0 /nb-chuyen-vien calls & chuyenVienLoaded: false
    const raVienRes = await getReferralStatus("8801", {
      fetchImpl,
      storage,
      mode: DISCHARGE_MODES.RA_VIEN,
    });
    assert.equal(raVienRes.ok, true, raVienRes.message);
    assert.equal(raVienRes.data.chuyenVienLoaded, false);
    assert.equal(calledUrls.some((u) => u.includes("/nb-chuyen-vien")), false);

    // chuyen_tuyen mode -> fetches /nb-chuyen-vien & chuyenVienLoaded: true
    calledUrls.length = 0;
    const chuyenTuyenRes = await getReferralStatus("8801", {
      fetchImpl,
      storage,
      mode: DISCHARGE_MODES.CHUYEN_TUYEN,
    });
    assert.equal(chuyenTuyenRes.ok, true, chuyenTuyenRes.message);
    assert.equal(chuyenTuyenRes.data.chuyenVienLoaded, true);
    assert.equal(calledUrls.filter((u) => u.includes("/nb-chuyen-vien")).length, 1);

    // GET_PATIENT_ADDRESS via createMessageHandler
    const handler = createMessageHandler({ fetchImpl, storage, runtimeId: "test-extension-id" });

    calledUrls.length = 0;
    const addrRes = await dispatchMessage(handler, {
      type: MESSAGE_TYPES.GET_PATIENT_ADDRESS,
      nbDotDieuTriId: "8801",
    });
    assert.equal(addrRes.ok, true);
    assert.deepEqual(addrRes.data, {
      patientId: "8801",
      patientAddress: "Số 40 Tràng Thi, Hoàn Kiếm, Hà Nội",
    });
    assert.equal(calledUrls.length, 1);

    // Missing address -> null
    const emptyAddrRes = await dispatchMessage(handler, {
      type: MESSAGE_TYPES.GET_PATIENT_ADDRESS,
      nbDotDieuTriId: "8802",
    });
    assert.equal(emptyAddrRes.ok, true);
    assert.deepEqual(emptyAddrRes.data, { patientId: "8802", patientAddress: null });

    // Unauthorized sender -> FORBIDDEN
    const forbiddenRes = await dispatchMessage(
      handler,
      { type: MESSAGE_TYPES.GET_PATIENT_ADDRESS, nbDotDieuTriId: "8801" },
      { id: "evil-extension" }
    );
    assert.equal(forbiddenRes.ok, false);
    assert.equal(forbiddenRes.code, "FORBIDDEN");

    // NO_TOKEN fail-closed
    const emptyStorage = createMemoryStorage();
    const noTokenRes = await getPatientAddress("8801", { fetchImpl, storage: emptyStorage });
    assert.equal(noTokenRes.ok, false);
    assert.equal(noTokenRes.code, "NO_TOKEN");
  });
});
