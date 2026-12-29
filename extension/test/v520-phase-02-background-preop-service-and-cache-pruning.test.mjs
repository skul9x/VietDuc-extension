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
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PREOP_AGATOP_DRUG_CODE,
  PREOP_AGATOP_DRUG_ID,
  PREOP_STAGES,
  PREOP_STIPROL_DRUG_CODE,
  PREOP_STIPROL_DRUG_ID,
  STORAGE_KEYS,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import { buildPreopSessionKey } from "../src/shared/preop-domain.js";
import * as sessionCatalogCache from "../src/background/session-catalog-cache.js";
import {
  clearBearerToken,
  createMessageHandler,
  fetchLatestSurgery,
  getBearerTokenStorageKey,
  getStaffCatalogStorageKey,
  getTokenCapturedAtStorageKey,
  readBearerToken,
  writeBearerToken,
} from "../src/background/his-api-service.js";
import * as preopService from "../src/background/preop-service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BG_DIR = path.resolve(__dirname, "../src/background");
const BASE_NOW_DATE = new Date(2026, 11, 29, 8, 30, 0);
const BASE_NOW_MS = BASE_NOW_DATE.getTime();
const VALID_EXP_SEC = Math.floor(BASE_NOW_MS / 1000) + 7200;

function createFakeJwt(payloadOverrides = {}) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: "BS_KIEM_THU",
      userId: 5281,
      nhanVienId: 4586,
      userName: "BS_KIEM_THU",
      fullName: "BS Kiem Thu",
      exp: VALID_EXP_SEC,
      ...payloadOverrides,
    })
  ).toString("base64url");
  return `${header}.${payload}.sig`;
}

function createTrackedMemoryStorage(initial = {}, options = {}) {
  const map = new Map(Object.entries(initial).map(([k, v]) => [k, structuredClone(v)]));
  const { supportsGetKeys = false } = options;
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
      stats.getCalls.push(Array.isArray(keys) ? [...keys] : keys);
      if (keys == null) {
        stats.getNullCalls += 1;
        return Object.fromEntries(
          [...map.entries()].map(([k, v]) => [k, structuredClone(v)])
        );
      }
      const list = Array.isArray(keys)
        ? keys
        : typeof keys === "string"
          ? [keys]
          : Object.keys(keys);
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

function createMockHisEnvironment({
  patientId = "597314",
  khoaNbId = 180,
  careSheetId = 1281905,
  mealSheetId = 1281999,
  agatopStock = 10,
  seduxenStock = 4173,
  stiprolStock = 200,
  stiprolHasCatalogRoute = true,
  initialOrderedDrugs = [],
  sheetDsThuoc = null,
  deptHeadAlreadyAgreed = false,
  signedP088Initially = false,
  failOn = null,
} = {}) {
  const calls = [];
  const state = {
    careSheetId,
    mealSheetId,
    orderedDrugs: structuredClone(initialOrderedDrugs),
    orderedMeals: [],
    signedSheets: new Set(signedP088Initially ? [String(careSheetId)] : []),
    deptHeadAgreed: deptHeadAlreadyAgreed,
    createdSheets: [],
  };

  const fetchImpl = async (url, options = {}) => {
    const method = (options.method || "GET").toUpperCase();
    const parsedUrl = new URL(url);
    const pathname = parsedUrl.pathname;
    const headers = options.headers ?? {};
    const body = options.body ? JSON.parse(options.body) : null;
    const record = {
      method,
      url,
      pathname,
      searchParams: parsedUrl.searchParams,
      headers,
      body,
    };
    calls.push(record);

    if (typeof failOn === "function") {
      const injected = await failOn(record, state);
      if (injected) {
        return injected;
      }
    }

    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/${patientId}`) {
      return createJsonResponse({
        code: 0,
        data: { id: Number(patientId), khoaId: khoaNbId },
      });
    }

    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/noi-tru/${patientId}`) {
      return createJsonResponse({
        code: 0,
        data: {
          id: Number(patientId),
          khoaNbId,
          maKhoaNb: "B015",
          phongId: 2471,
          doiTuong: 2,
          doiTuongKcb: 3,
          loaiDoiTuongId: 104,
          capCuu: false,
          ngaySinh: "1963-01-01T00:00:00+07:00",
          thoiGianVaoVien: "2026-12-03T00:13:02+07:00",
          dsCdChinh: [{ id: 8606, ma: "M48.0", ten: "Hẹp ống sống" }],
          dsCdKemTheo: [{ id: 15528, ma: "G55.1", ten: "Chèn ép rễ thần kinh" }],
        },
      });
    }

    if (method === "GET" && pathname === "/api/his/v1/nb-chi-so-song") {
      return createJsonResponse({
        code: 0,
        data: [
          {
            id: 551,
            mach: 80,
            nhietDo: 37,
            huyetApTamThu: 120,
            huyetApTamTruong: 80,
            nhipTho: 18,
            thoiGianThucHien: "2026-12-29T07:00:00+07:00",
          },
        ],
      });
    }

    if (method === "GET" && pathname === "/api/his/v1/nb-to-dieu-tri/tong-hop") {
      const hasWardFilter = parsedUrl.searchParams.has("dsKhoaChiDinhId");
      return createJsonResponse({
        code: 0,
        data: hasWardFilter
          ? [
              {
                id: 1281796,
                khoaChiDinhId: khoaNbId,
                thoiGianYLenh: "2026-12-28 10:00:00",
                dsCdChinh: [{ id: 8606, ma: "M48.0", ten: "Hẹp ống sống" }],
                dsCdKemTheo: [{ id: 15528, ma: "G55.1", ten: "Chèn ép rễ thần kinh" }],
                moTa: "M48.0 - Hẹp ống sống/ G55.1 - Chèn ép rễ thần kinh",
              },
            ]
          : [],
      });
    }

    if (method === "GET" && pathname === `/api/his/v1/nb-benh-an-to-bia/${patientId}`) {
      return createJsonResponse({ code: 0, data: { id: Number(patientId) } });
    }

    if (method === "GET" && pathname === "/api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri") {
      return createJsonResponse({ code: 0, data: false });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-to-dieu-tri") {
      const isMeal =
        typeof body?.dienBienBenh === "string" &&
        body.dienBienBenh.toLowerCase().includes("suất ăn");
      const newId = isMeal ? state.mealSheetId : state.careSheetId;
      state.createdSheets.push({ id: newId, body, isMeal });
      return createJsonResponse({
        code: 0,
        data: { id: newId, ...body },
      });
    }

    if (method === "GET" && pathname === "/api/his/v1/kho-thiet-lap-chon-kho/theo-tai-khoan") {
      return createJsonResponse({
        code: 0,
        data: [{ id: 402, ma: "KL", ten: "Kho lẻ thuốc nội trú" }],
      });
    }

    if (method === "PUT" && pathname === "/api/his/v1/kho-ton-kho/tong-hop") {
      if (body?.boChiDinhId === 21605) {
        return createJsonResponse({
          code: 0,
          data: [
            {
              dichVuId: PREOP_AGATOP_DRUG_ID,
              ma: PREOP_AGATOP_DRUG_CODE,
              ten: "Agatop - 133ml",
              loaiDichVu: 90,
              loaiDonThuoc: 10,
              soLan1Ngay: 1,
              soLuong1Lan: 1,
              soLuongChiDinh: 1,
              soNgay: 1,
              cachDung: "Thụt hậu môn ngày 1 lần",
              soLuongKhaDung: agatopStock,
            },
            {
              dichVuId: 46074,
              ma: "26.11021.1",
              ten: "Seduxen - 5mg",
              loaiDichVu: 90,
              loaiDonThuoc: 30,
              soLan1Ngay: 1,
              soLuong1Lan: 2,
              soLuongChiDinh: 2,
              soNgay: 1,
              cachDung: "Uống buổi tối",
              soLuongKhaDung: seduxenStock,
            },
          ],
        });
      }

      if (body?.timKiem === "stip") {
        return createJsonResponse({
          code: 0,
          data: [
            {
              dichVuId: PREOP_STIPROL_DRUG_ID,
              ma: PREOP_STIPROL_DRUG_CODE,
              ten: "Stiprol - 6.75g/9g",
              loaiDichVu: 90,
              soLuongKhaDung: stiprolStock,
              ...(stiprolHasCatalogRoute ? { dsDuongDungId: [29] } : {}),
            },
          ],
        });
      }

      return createJsonResponse({ code: 0, data: [] });
    }

    if (method === "GET" && pathname === `/api/his/v1/dm-dv-kho/${PREOP_STIPROL_DRUG_ID}`) {
      return createJsonResponse({
        code: 0,
        data: { id: PREOP_STIPROL_DRUG_ID, dsDuongDungId: [29] },
      });
    }

    if (method === "GET" && pathname === "/api/his/v1/nb-dv-thuoc/tong-hop") {
      return createJsonResponse({ code: 0, data: state.orderedDrugs });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc/tinh-tien") {
      return createJsonResponse({
        code: 0,
        data: (Array.isArray(body) ? body : []).map(() => ({ code: 0 })),
      });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc/tuong-tac-thuoc") {
      return createJsonResponse({ code: 0, data: [] });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc") {
      const created = (Array.isArray(body) ? body : []).map((entry, idx) => {
        const dvId = entry?.nbDichVu?.dichVuId;
        const row = {
          id: 20564000 + state.orderedDrugs.length + idx,
          dichVuId: dvId,
          maDichVu:
            dvId === 46074
              ? "26.11021.1"
              : dvId === PREOP_STIPROL_DRUG_ID
                ? PREOP_STIPROL_DRUG_CODE
                : dvId === PREOP_AGATOP_DRUG_ID
                  ? PREOP_AGATOP_DRUG_CODE
                  : `CODE_${dvId}`,
          tenDichVu:
            dvId === 46074
              ? "Seduxen - 5mg"
              : dvId === PREOP_STIPROL_DRUG_ID
                ? "Stiprol - 6.75g/9g"
                : dvId === PREOP_AGATOP_DRUG_ID
                  ? "Agatop - 133ml"
                  : `Thuốc ${dvId}`,
          sttHienThi: null,
        };
        state.orderedDrugs.push(row);
        return { code: 0, id: row.id };
      });
      return createJsonResponse({ code: 0, data: created });
    }

    if (method === "GET" && pathname === "/api/his/v1/nb-dv-suat-an/tong-hop") {
      return createJsonResponse({ code: 0, data: state.orderedMeals });
    }

    if (
      method === "GET" &&
      pathname === "/api/his/v1/dm-dv-ky-thuat/tong-hop" &&
      parsedUrl.searchParams.get("timKiem") === "pt00"
    ) {
      return createJsonResponse({
        code: 0,
        data: [
          {
            dichVuId: 55001,
            ma: "PT00.Trưa",
            ten: "Suất ăn PT00 Trưa",
            loaiDichVu: 50,
            donGiaKhongBaoHiem: 35000,
          },
        ],
      });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-dv-suat-an/tinh-tien") {
      return createJsonResponse({ code: 0, data: [{ code: 0, thanhTien: 35000 }] });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-dv-suat-an") {
      state.orderedMeals.push({ id: 7701, maDichVu: "PT00.Trưa", dichVuId: 55001 });
      return createJsonResponse({ code: 0, data: [{ code: 0, id: 7701 }] });
    }

    if (method === "GET" && pathname.startsWith("/api/his/v1/nb-to-dieu-tri/tong-hop/")) {
      const idNum = Number(pathname.split("/").pop());
      return createJsonResponse({
        code: 0,
        data: {
          id: idNum,
          nbDotDieuTriId: Number(patientId),
          khoaChiDinhId: khoaNbId,
          cheDoChamSocId: 2,
          dsCdChinh: [{ id: 8606, ma: "M48.0", ten: "Hẹp ống sống" }],
          dsCdChinhId: [8606],
          dsCdKemTheo: [{ id: 15528, ma: "G55.1", ten: "Chèn ép rễ thần kinh" }],
          dsCdKemTheoId: [15528],
          yKienTruongKhoa: state.deptHeadAgreed ? "Đồng ý" : null,
          dsThuoc: sheetDsThuoc ?? state.orderedDrugs,
        },
      });
    }

    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/phieu-in/${patientId}`) {
      const targetSoPhieu =
        parsedUrl.searchParams.get("chiDinhTuDichVuId") || String(state.careSheetId);
      const isSigned = state.signedSheets.has(targetSoPhieu);
      return createJsonResponse({
        code: 0,
        data: [
          {
            ma: "P088",
            maBaoCao: "EMR_BA077",
            baoCaoId: 369,
            dsSoPhieu: [
              {
                soPhieu: targetSoPhieu,
                trangThai: isSigned ? 10 : 0,
                lichSuKyId: isSigned ? 999111 : null,
                dsChuKy: isSigned ? [{ id: 999111, tenNguoiKy: "BS Kiem Thu" }] : [],
              },
            ],
          },
        ],
      });
    }

    if (method === "PATCH" && pathname.startsWith("/api/his/v1/nb-to-dieu-tri/")) {
      const sheetId = pathname.split("/").pop();
      if (body?.yKienTruongKhoa === "Đồng ý") {
        state.deptHeadAgreed = true;
      }
      return createJsonResponse({ code: 0, data: { id: Number(sheetId), ...body } });
    }

    if (method === "GET" && pathname.startsWith("/api/his/v1/nb-to-dieu-tri/to-dieu-tri/")) {
      const sheetId = Number(pathname.split("/").pop());
      return createJsonResponse({
        code: 0,
        data: {
          dsToDieuTri: [
            {
              id: sheetId,
              nbDotDieuTriId: Number(patientId),
              cheDoChamSocId: 2,
              tenCheDoChamSoc: "Chăm sóc cấp 2",
              yKienTruongKhoa: state.deptHeadAgreed ? "Đồng ý" : null,
              dsCdChinh: [{ id: 8606, ma: "M48.0", ten: "Hẹp ống sống" }],
              dsCdChinhId: [8606],
              dsCdKemTheo: [{ id: 15528, ma: "G55.1", ten: "Chèn ép rễ thần kinh" }],
              dsCdKemTheoId: [15528],
              dsThuoc: sheetDsThuoc ?? state.orderedDrugs,
            },
          ],
          duLieu1: { thanhTien: null },
        },
      });
    }

    if (method === "PATCH" && pathname === "/api/his/v1/nb-to-dieu-tri") {
      const item = Array.isArray(body) ? body[0] : body;
      return createJsonResponse({ code: 0, data: [item] });
    }

    if (method === "POST" && pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
      state.signedSheets.add(String(body?.soPhieu));
      return createJsonResponse("");
    }

    if (method === "PUT" && pathname === "/api/his/v1/nb-dich-vu/stt-hien-thi") {
      return createJsonResponse({ code: 0, data: [] });
    }

    throw new Error(`Unexpected HTTP call: ${method} ${url}`);
  };

  return { fetchImpl, calls, state };
}

function assertZeroEnemaOrCounterCalls(calls) {
  const forbiddenPaths = [
    "/dm-dv-ky-thuat/tong-hop",
    "/dm-quay-tiep-don/theo-tai-khoan",
    "/nb-dv-cdha-tdcn-pt-tt",
  ];
  for (const call of calls) {
    for (const forbidden of forbiddenPaths) {
      assert.strictEqual(
        call.pathname.includes(forbidden),
        false,
        `Unexpected call to forbidden Enema/counter endpoint: ${call.method} ${call.url}`
      );
    }
  }
}

function dispatchMessage(handler, message, sender) {
  return new Promise((resolve) => {
    let settled = false;
    let returned;
    let syncResponse;
    let responded = false;
    const sendResponse = (response) => {
      if (settled) {
        return;
      }
      responded = true;
      if (returned === undefined) {
        syncResponse = response;
        return;
      }
      settled = true;
      resolve({ returned, responded: true, response });
    };
    returned = handler(message, sender, sendResponse);
    if (responded) {
      settled = true;
      resolve({ returned, responded: true, response: syncResponse });
      return;
    }
    if (returned === false) {
      queueMicrotask(() => {
        if (!settled) {
          settled = true;
          resolve({ returned, responded: false, response: undefined });
        }
      });
    }
  });
}

describe("v5.20 Phase 02: Background Pre-Op Service Cleanup & Legacy Cache Pruning", () => {
  it("1. runs 2-step background flow (IDLE -> CARE_CREATED -> COMPLETED) with 0 Enema calls and preserves Agatop -> Stiprol fallback", async (t) => {
    await t.test("A. Agatop in-stock happy path", async () => {
      const storage = createTrackedMemoryStorage();
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
      const env = createMockHisEnvironment({ agatopStock: 10, seduxenStock: 4173 });
      const runtimeMessages = [];
      const runtime = {
        async sendMessage(msg) {
          runtimeMessages.push(msg);
        },
      };

      const careRes = await preopService.runPreopCareLevel2(
        { nbDotDieuTriId: "597314", templateCase: TEMPLATE_CASES.LUNG, dateOffset: 0 },
        { storage, fetchImpl: env.fetchImpl, runtime, nowDate: BASE_NOW_DATE, nowMs: BASE_NOW_MS }
      );
      assert.strictEqual(careRes.ok, true);
      assert.strictEqual(careRes.pipelineState.stage, PREOP_STAGES.CARE_CREATED);
      assert.strictEqual(careRes.data.toDieuTriId, 1281905);

      const medRes = await preopService.runPreopMedicine(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, runtime, nowDate: BASE_NOW_DATE, nowMs: BASE_NOW_MS }
      );
      assert.strictEqual(medRes.ok, true);
      assert.strictEqual(medRes.pipelineState.stage, PREOP_STAGES.COMPLETED);
      assert.strictEqual(medRes.pipelineState.toDieuTriId, 1281905);
      assert.strictEqual(medRes.signResult.ok, true);
      assert.strictEqual(env.state.deptHeadAgreed, true);
      assert.strictEqual(env.state.signedSheets.has("1281905"), true);
      assert.strictEqual(medRes.orderedItems.length, 2);
      assert.strictEqual(medRes.substitutedItems.length, 0);
      assert.strictEqual(runtimeMessages.length, 2);
      assertZeroEnemaOrCounterCalls(env.calls);
      assert.strictEqual(
        env.calls.some((c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-to-dieu-tri"),
        true
      );
      assert.strictEqual(
        env.calls.filter((c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-to-dieu-tri")
          .length,
        1
      );
    });

    await t.test("B. Agatop out-of-stock triggers Stiprol substitution and signs P088", async () => {
      const storage = createTrackedMemoryStorage();
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
      const env = createMockHisEnvironment({ agatopStock: 0, seduxenStock: 4173, stiprolStock: 200 });

      const careRes = await preopService.runPreopCareLevel2(
        { nbDotDieuTriId: "597314", templateCase: TEMPLATE_CASES.CO, dateOffset: 0 },
        { storage, fetchImpl: env.fetchImpl, nowDate: BASE_NOW_DATE, nowMs: BASE_NOW_MS }
      );
      assert.strictEqual(careRes.ok, true);
      assert.strictEqual(careRes.pipelineState.stage, PREOP_STAGES.CARE_CREATED);

      const medRes = await preopService.runPreopMedicine(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, nowDate: BASE_NOW_DATE, nowMs: BASE_NOW_MS }
      );
      assert.strictEqual(medRes.ok, true);
      assert.strictEqual(medRes.pipelineState.stage, PREOP_STAGES.COMPLETED);
      assert.strictEqual(medRes.substitutedItems.length, 1);
      assert.strictEqual(medRes.substitutedItems[0].replacement.dichVuId, PREOP_STIPROL_DRUG_ID);
      assert.ok(medRes.message.includes("Agatop hết kho → Stiprol"));
      assert.ok(medRes.warnings.some((w) => w.includes("Stiprol")));
      assert.strictEqual(
        env.calls.some(
          (c) =>
            c.method === "PUT" &&
            c.pathname === "/api/his/v1/kho-ton-kho/tong-hop" &&
            c.body?.timKiem === "stip"
        ),
        true
      );
      assert.strictEqual(env.state.signedSheets.has("1281905"), true);
      assertZeroEnemaOrCounterCalls(env.calls);
    });

    await t.test("C. runPreopMedicine fails closed from IDLE with STAGE_VIOLATION and 0 HTTP calls", async () => {
      const storage = createTrackedMemoryStorage();
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
      const env = createMockHisEnvironment();

      const medRes = await preopService.runPreopMedicine(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, nowDate: BASE_NOW_DATE, nowMs: BASE_NOW_MS }
      );
      assert.strictEqual(medRes.ok, false);
      assert.strictEqual(medRes.code, "STAGE_VIOLATION");
      assert.strictEqual(env.calls.length, 0);
    });
  });

  it("2. migrates persisted legacy ENEMA_ORDERED session entries to CARE_CREATED and reuses toDieuTriId with zero duplicate sheets", async (t) => {
    const legacyEntry = {
      stage: "ENEMA_ORDERED",
      toDieuTriId: 1281905,
      thoiGianYLenh: "2026-12-29 08:00:00",
      templateCase: "lung",
      mealOrderedDates: ["2026-12-29"],
      pendingMealsByDate: {},
      updatedAt: BASE_NOW_MS,
    };
    const sessionKey = buildPreopSessionKey(HIS_API_ORIGIN, "597314", 4586);

    await t.test("A. getPreopPipelineState and runPreopMedicine upgrade & reuse sheet 1281905", async () => {
      const storage = createTrackedMemoryStorage({ [sessionKey]: legacyEntry });
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
      const env = createMockHisEnvironment();

      const stateRes = await preopService.getPreopPipelineState(
        { nbDotDieuTriId: "597314" },
        { storage, nowDate: BASE_NOW_DATE, nowMs: BASE_NOW_MS }
      );
      assert.strictEqual(stateRes.ok, true);
      assert.strictEqual(stateRes.pipelineState.stage, PREOP_STAGES.CARE_CREATED);
      assert.strictEqual(stateRes.pipelineState.toDieuTriId, 1281905);
      assert.strictEqual(stateRes.pipelineState.thoiGianYLenh, "2026-12-29 08:00:00");
      assert.strictEqual(stateRes.pipelineState.templateCase, "lung");
      assert.deepStrictEqual(stateRes.pipelineState.mealOrderedDates, ["2026-12-29"]);

      const medRes = await preopService.runPreopMedicine(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, nowDate: BASE_NOW_DATE, nowMs: BASE_NOW_MS }
      );
      assert.strictEqual(medRes.ok, true);
      assert.strictEqual(medRes.pipelineState.stage, PREOP_STAGES.COMPLETED);
      assert.strictEqual(medRes.pipelineState.toDieuTriId, 1281905);
      assert.strictEqual(
        env.calls.some((c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-to-dieu-tri"),
        false
      );
      assertZeroEnemaOrCounterCalls(env.calls);
    });

    await t.test("B. runPreopCement upgrades legacy ENEMA_ORDERED & reuses sheet 1281905", async () => {
      const storage = createTrackedMemoryStorage({ [sessionKey]: legacyEntry });
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
      const env = createMockHisEnvironment();

      const cementRes = await preopService.runPreopCement(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, nowDate: BASE_NOW_DATE, nowMs: BASE_NOW_MS }
      );
      assert.strictEqual(cementRes.ok, true);
      assert.strictEqual(cementRes.data.reusedExistingSheet, true);
      assert.strictEqual(cementRes.data.toDieuTriId, 1281905);
      assert.strictEqual(cementRes.pipelineState.stage, PREOP_STAGES.COMPLETED);
      assert.strictEqual(
        env.calls.some((c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-to-dieu-tri"),
        false
      );
      assertZeroEnemaOrCounterCalls(env.calls);
    });

    await t.test("C. legacy ENEMA_ORDERED with invalid toDieuTriId self-heals to IDLE", async () => {
      const storage = createTrackedMemoryStorage({
        [sessionKey]: { ...legacyEntry, toDieuTriId: null },
      });
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
      const env = createMockHisEnvironment();

      const stateRes = await preopService.getPreopPipelineState(
        { nbDotDieuTriId: "597314" },
        { storage, nowDate: BASE_NOW_DATE, nowMs: BASE_NOW_MS }
      );
      assert.strictEqual(stateRes.ok, true);
      assert.strictEqual(stateRes.pipelineState.stage, PREOP_STAGES.IDLE);
      assert.strictEqual(stateRes.pipelineState.toDieuTriId, null);

      const medRes = await preopService.runPreopMedicine(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, nowDate: BASE_NOW_DATE, nowMs: BASE_NOW_MS }
      );
      assert.strictEqual(medRes.ok, false);
      assert.strictEqual(medRes.code, "STAGE_VIOLATION");
      assert.strictEqual(env.calls.length, 0);
    });
  });

  it("3. enforces updated Cement Pre-Op contract (copy, omitted skippedEnema, preserved warnings, and OUT_OF_STOCK_ALL)", async (t) => {
    await t.test("A. from IDLE emits updated summary without Thụt tháo or skippedEnema", async () => {
      const storage = createTrackedMemoryStorage();
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
      const env = createMockHisEnvironment({ agatopStock: 10, seduxenStock: 4173 });

      const res = await preopService.runPreopCement(
        { nbDotDieuTriId: "597314", templateCase: TEMPLATE_CASES.LUNG, dateOffset: 0 },
        { storage, fetchImpl: env.fetchImpl, nowDate: BASE_NOW_DATE, nowMs: BASE_NOW_MS }
      );
      assert.strictEqual(res.ok, true);
      assert.ok(res.message.includes("(đã bỏ qua Agatop/Stiprol)"));
      assert.strictEqual(res.message.includes("Thụt tháo"), false);
      assert.strictEqual("skippedEnema" in res.data, false);
      assert.strictEqual(res.data.reusedExistingSheet, false);
      assert.ok(res.data.skippedDrugs.some((d) => Number(d.dichVuId) === PREOP_AGATOP_DRUG_ID));
      assert.strictEqual(
        env.calls.some(
          (c) =>
            (c.method === "PUT" && c.pathname === "/api/his/v1/kho-ton-kho/tong-hop" && c.body?.timKiem === "stip") ||
            c.pathname.includes(`/dm-dv-kho/${PREOP_STIPROL_DRUG_ID}`)
        ),
        false
      );
      assertZeroEnemaOrCounterCalls(env.calls);
    });

    await t.test("B. from CARE_CREATED preserves pre-existing Agatop/Stiprol warning and omits skippedEnema", async () => {
      const sessionKey = buildPreopSessionKey(HIS_API_ORIGIN, "597314", 4586);
      const storage = createTrackedMemoryStorage({
        [sessionKey]: {
          stage: PREOP_STAGES.CARE_CREATED,
          toDieuTriId: 1281905,
          thoiGianYLenh: "2026-12-29 08:00:00",
          templateCase: "lung",
          updatedAt: BASE_NOW_MS,
        },
      });
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
      const env = createMockHisEnvironment({
        initialOrderedDrugs: [
          {
            id: 90001,
            dichVuId: PREOP_AGATOP_DRUG_ID,
            maDichVu: PREOP_AGATOP_DRUG_CODE,
            tenDichVu: "Agatop - 133ml",
          },
        ],
      });

      const res = await preopService.runPreopCement(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, nowDate: BASE_NOW_DATE, nowMs: BASE_NOW_MS }
      );
      assert.strictEqual(res.ok, true);
      assert.strictEqual(res.data.reusedExistingSheet, true);
      assert.ok(res.message.includes("(đã bỏ qua Agatop/Stiprol)"));
      assert.strictEqual(res.message.includes("Thụt tháo"), false);
      assert.strictEqual("skippedEnema" in res.data, false);
      assert.ok(typeof res.data.preExistingEnemaWarning === "string" && res.data.preExistingEnemaWarning.length > 0);
      assert.ok(res.data.preExistingEnemaDrugs.length >= 1);
      assert.ok(res.warnings.includes(res.data.preExistingEnemaWarning));
      assertZeroEnemaOrCounterCalls(env.calls);
    });

    await t.test("C. OUT_OF_STOCK_ALL fails closed without signing P088", async () => {
      const sessionKey = buildPreopSessionKey(HIS_API_ORIGIN, "597314", 4586);
      const storage = createTrackedMemoryStorage({
        [sessionKey]: {
          stage: PREOP_STAGES.CARE_CREATED,
          toDieuTriId: 1281905,
          thoiGianYLenh: "2026-12-29 08:00:00",
          templateCase: "lung",
          updatedAt: BASE_NOW_MS,
        },
      });
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
      const env = createMockHisEnvironment({ agatopStock: 10, seduxenStock: 0 });

      const res = await preopService.runPreopCement(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, nowDate: BASE_NOW_DATE, nowMs: BASE_NOW_MS }
      );
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.code, "OUT_OF_STOCK_ALL");
      assert.ok(res.skippedDrugs.length >= 1);
      assert.strictEqual(
        env.calls.some((c) => c.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"),
        false
      );
      assert.strictEqual(res.pipelineState.stage, PREOP_STAGES.CARE_CREATED);
    });
  });

  it("4. removes runPreopEnema export, cleans background source files, and drops RUN_PREOP_ENEMA from createMessageHandler()", async () => {
    assert.strictEqual(preopService.runPreopEnema, undefined);
    assert.strictEqual(Object.hasOwn(preopService, "runPreopEnema"), false);
    assert.strictEqual(typeof sessionCatalogCache.fetchWithTwoTierCache, "function");

    const preopSrc = fs.readFileSync(path.join(BG_DIR, "preop-service.js"), "utf8");
    for (const forbidden of [
      "runPreopEnema",
      "projectReceptionCounters",
      "fetchWithTwoTierCache",
      "09090090",
      "17891",
      "Thụt tháo",
      "ENEMA_ORDERED",
      "skippedEnema",
      "RECEPTION_COUNTER_ORIGIN_PREFIX",
    ]) {
      assert.strictEqual(
        preopSrc.includes(forbidden),
        false,
        `preop-service.js must not contain "${forbidden}"`
      );
    }

    const hisApiSrc = fs.readFileSync(path.join(BG_DIR, "his-api-service.js"), "utf8");
    for (const forbidden of [
      "runPreopEnema",
      "RUN_PREOP_ENEMA",
      "RECEPTION_COUNTER_ORIGIN_PREFIX",
    ]) {
      assert.strictEqual(
        hisApiSrc.includes(forbidden),
        false,
        `his-api-service.js must not contain "${forbidden}"`
      );
    }
    assert.strictEqual(hisApiSrc.includes("LEGACY_CATALOG_CACHE_PREFIXES"), true);
    assert.strictEqual(hisApiSrc.includes('"hisReceptionCounter::"'), true);

    // Router verification
    const storage = createTrackedMemoryStorage();
    await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
    const env = createMockHisEnvironment();
    const handler = createMessageHandler({
      storage,
      fetchImpl: env.fetchImpl,
      runtimeId: "ext-test-id",
      nowDate: BASE_NOW_DATE,
      nowMs: BASE_NOW_MS,
    });
    const authSender = {
      id: "ext-test-id",
      origin: "chrome-extension://ext-test-id",
    };

    const unauthOut = await dispatchMessage(
      handler,
      { type: MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE, nbDotDieuTriId: "597314" },
      { id: "other-ext", origin: "https://evil.example" }
    );
    assert.strictEqual(unauthOut.returned, false);
    assert.strictEqual(unauthOut.responded, true);
    assert.strictEqual(unauthOut.response.code, "FORBIDDEN");

    const enemaOut = await dispatchMessage(
      handler,
      { type: "RUN_PREOP_ENEMA", nbDotDieuTriId: "597314", hisOrigin: HIS_WEB_ORIGIN },
      authSender
    );
    assert.strictEqual(enemaOut.returned, false);
    assert.strictEqual(enemaOut.responded, false);

    const getStateOut = await dispatchMessage(
      handler,
      {
        type: MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE,
        nbDotDieuTriId: "597314",
        hisOrigin: HIS_WEB_ORIGIN,
      },
      authSender
    );
    assert.strictEqual(getStateOut.returned, true);
    assert.strictEqual(getStateOut.response.ok, true);
    assert.strictEqual(getStateOut.response.pipelineState.stage, PREOP_STAGES.IDLE);

    const careOut = await dispatchMessage(
      handler,
      {
        type: MESSAGE_TYPES.RUN_PREOP_CARE_LEVEL2,
        nbDotDieuTriId: "597314",
        templateCase: TEMPLATE_CASES.LUNG,
        dateOffset: 0,
        hisOrigin: HIS_WEB_ORIGIN,
      },
      authSender
    );
    assert.strictEqual(careOut.returned, true);
    assert.strictEqual(careOut.response.ok, true);
    assert.strictEqual(careOut.response.pipelineState.stage, PREOP_STAGES.CARE_CREATED);

    const medOut = await dispatchMessage(
      handler,
      {
        type: MESSAGE_TYPES.RUN_PREOP_MEDICINE,
        nbDotDieuTriId: "597314",
        hisOrigin: HIS_WEB_ORIGIN,
      },
      authSender
    );
    assert.strictEqual(medOut.returned, true);
    assert.strictEqual(medOut.response.ok, true);
    assert.strictEqual(medOut.response.pipelineState.stage, PREOP_STAGES.COMPLETED);

    const mealOut = await dispatchMessage(
      handler,
      {
        type: MESSAGE_TYPES.RUN_PREOP_MEAL,
        nbDotDieuTriId: "597314",
        dateOffset: 1,
        hisOrigin: HIS_WEB_ORIGIN,
      },
      authSender
    );
    assert.strictEqual(mealOut.returned, true);
    assert.strictEqual(mealOut.response.ok, true);
    assert.strictEqual(mealOut.response.data.toDieuTriId, 1281999);

    // Cement on a fresh patient ID
    const cementStorage = createTrackedMemoryStorage();
    await writeBearerToken(cementStorage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
    const cementEnv = createMockHisEnvironment();
    const cementHandler = createMessageHandler({
      storage: cementStorage,
      fetchImpl: cementEnv.fetchImpl,
      runtimeId: "ext-test-id",
      nowDate: BASE_NOW_DATE,
      nowMs: BASE_NOW_MS,
    });
    const cementOut = await dispatchMessage(
      cementHandler,
      {
        type: MESSAGE_TYPES.RUN_PREOP_CEMENT,
        nbDotDieuTriId: "597314",
        templateCase: TEMPLATE_CASES.LUNG,
        dateOffset: 0,
        hisOrigin: HIS_WEB_ORIGIN,
      },
      authSender
    );
    assert.strictEqual(cementOut.returned, true);
    assert.strictEqual(cementOut.response.ok, true);
    assert.strictEqual(cementOut.response.pipelineState.stage, PREOP_STAGES.COMPLETED);
    assertZeroEnemaOrCounterCalls(cementEnv.calls);
  });

  it("5. explicitly prunes legacy hisReceptionCounter:: keys for cleared/401 origin across both getKeys() and get(null) fallback", async (t) => {
    const tokenA = createFakeJwt({ nhanVienId: 4586, sub: "BS_A" });
    const tokenB = createFakeJwt({ nhanVienId: 9001, sub: "BS_B" });
    const receptionKeyA = `hisReceptionCounter::${HIS_API_ORIGIN}::4586`;
    const receptionKeyBoundary = `hisReceptionCounter::${HIS_API_ORIGIN}0::4586`;
    const receptionKeyB = `hisReceptionCounter::${HIS_VDUH_API_ORIGIN}::9001`;
    const staffKeyA = getStaffCatalogStorageKey(HIS_API_ORIGIN);
    const staffKeyB = getStaffCatalogStorageKey(HIS_VDUH_API_ORIGIN);
    const permKeyA = `${STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX}${HIS_API_ORIGIN}::50`;
    const permKeyB = `${STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX}${HIS_VDUH_API_ORIGIN}::50`;
    const preopKeyA = buildPreopSessionKey(HIS_API_ORIGIN, "597314", 4586);

    const buildSeedSnapshot = () => ({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: tokenA,
      [getTokenCapturedAtStorageKey(HIS_API_ORIGIN)]: BASE_NOW_MS,
      [STORAGE_KEYS.BEARER_TOKEN]: tokenA,
      [STORAGE_KEYS.TOKEN_CAPTURED_AT]: BASE_NOW_MS,
      [receptionKeyA]: { data: [{ id: 10, active: true }], expiresAt: BASE_NOW_MS + CATALOG_CACHE_TTL_MS },
      [staffKeyA]: { data: [{ id: 1 }], expiresAt: BASE_NOW_MS + CATALOG_CACHE_TTL_MS },
      [permKeyA]: { data: [{ id: 4586 }], expiresAt: BASE_NOW_MS + CATALOG_CACHE_TTL_MS },
      [receptionKeyBoundary]: { data: [{ id: 77, active: true }], expiresAt: BASE_NOW_MS + CATALOG_CACHE_TTL_MS },
      [preopKeyA]: { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: 1281905, updatedAt: BASE_NOW_MS },
      [getBearerTokenStorageKey(HIS_VDUH_API_ORIGIN)]: tokenB,
      [getTokenCapturedAtStorageKey(HIS_VDUH_API_ORIGIN)]: BASE_NOW_MS,
      [receptionKeyB]: { data: [{ id: 99, active: true }], expiresAt: BASE_NOW_MS + CATALOG_CACHE_TTL_MS },
      [staffKeyB]: { data: [{ id: 2 }], expiresAt: BASE_NOW_MS + CATALOG_CACHE_TTL_MS },
      [permKeyB]: { data: [{ id: 9001 }], expiresAt: BASE_NOW_MS + CATALOG_CACHE_TTL_MS },
    });

    await t.test("A. Chrome 130+ supportsGetKeys: true", async () => {
      const storage = createTrackedMemoryStorage(buildSeedSnapshot(), { supportsGetKeys: true });
      await clearBearerToken(storage, HIS_API_ORIGIN);

      assert.ok(storage._stats.getKeysCalls >= 1);
      assert.strictEqual(storage._stats.getNullCalls, 0);

      assert.strictEqual(storage._map.has(receptionKeyA), false);
      assert.strictEqual(storage._map.has(staffKeyA), false);
      assert.strictEqual(storage._map.has(permKeyA), false);
      assert.strictEqual(storage._map.has(getBearerTokenStorageKey(HIS_API_ORIGIN)), false);
      assert.strictEqual(storage._map.has(STORAGE_KEYS.BEARER_TOKEN), false);

      assert.strictEqual(storage._map.has(receptionKeyB), true);
      assert.strictEqual(storage._map.has(staffKeyB), true);
      assert.strictEqual(storage._map.has(permKeyB), true);
      assert.strictEqual(await readBearerToken(storage, HIS_VDUH_API_ORIGIN), tokenB);
      assert.strictEqual(storage._map.has(receptionKeyBoundary), true);
      assert.strictEqual(storage._map.has(preopKeyA), true);
    });

    await t.test("B. Chrome 112-129 supportsGetKeys: false (direct clear & 401 eviction)", async () => {
      const directStorage = createTrackedMemoryStorage(buildSeedSnapshot(), { supportsGetKeys: false });
      await clearBearerToken(directStorage, HIS_API_ORIGIN);

      assert.ok(directStorage._stats.getNullCalls >= 1);
      assert.strictEqual(directStorage._map.has(receptionKeyA), false);
      assert.strictEqual(directStorage._map.has(staffKeyA), false);
      assert.strictEqual(directStorage._map.has(permKeyA), false);
      assert.strictEqual(directStorage._map.has(receptionKeyB), true);
      assert.strictEqual(directStorage._map.has(receptionKeyBoundary), true);
      assert.strictEqual(directStorage._map.has(preopKeyA), true);

      const unauthStorage = createTrackedMemoryStorage(buildSeedSnapshot(), { supportsGetKeys: false });
      const unauthRes = await fetchLatestSurgery("597314", {
        storage: unauthStorage,
        apiOrigin: HIS_API_ORIGIN,
        fetchImpl: async () => createJsonResponse({ message: "Unauthorized" }, 401),
      });
      assert.strictEqual(unauthRes.ok, false);
      assert.strictEqual(unauthRes.code, "UNAUTHORIZED");
      assert.ok(unauthStorage._stats.getNullCalls >= 1);
      assert.strictEqual(unauthStorage._map.has(receptionKeyA), false);
      assert.strictEqual(unauthStorage._map.has(staffKeyA), false);
      assert.strictEqual(unauthStorage._map.has(permKeyA), false);
      assert.strictEqual(unauthStorage._map.has(receptionKeyB), true);
      assert.strictEqual(unauthStorage._map.has(receptionKeyBoundary), true);
      assert.strictEqual(unauthStorage._map.has(preopKeyA), true);
    });
  });
});
