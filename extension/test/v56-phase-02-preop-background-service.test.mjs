import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PREOP_CARE_PROGRESS_BY_CASE,
  PREOP_STAGES,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import { buildPreopSessionKey } from "../src/shared/preop-domain.js";
import {
  createMessageHandler,
  getBearerTokenStorageKey,
  readBearerToken,
  writeBearerToken,
} from "../src/background/his-api-service.js";
import {
  getPreopPipelineState,
  runPreopCareLevel2,
  runPreopEnema,
  runPreopMeal,
  runPreopMedicine,
  runWithPreopStorageLock,
  writePreopSessionState,
} from "../src/background/preop-service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BG_DIR = path.resolve(__dirname, "../src/background");

function createFakeJwt(payloadOverrides = {}) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: "BM090",
      userId: 11152,
      nhanVienId: 11152,
      userName: "BM090",
      fullName: "BS Test Preop",
      exp: Math.floor(Date.now() / 1000) + 3600,
      ...payloadOverrides,
    })
  ).toString("base64url");
  return `${header}.${payload}.sig`;
}

function createMemoryStorage() {
  const map = new Map();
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
  };
}

function createMockHisEnvironment({
  patientId = "597314",
  stockMode = "partial",
  stiprolStock = 0,
  initialStage = null,
  signedP088Initially = false,
  duplicateEnemaOnSheet = false,
  deptHeadAlreadyAgreed = false,
  failOn = null,
  withDrugsInEditor = true,
} = {}) {
  const calls = [];
  const state = {
    careSheetId: 1281905,
    mealSheetId: 1281923,
    nextSheetId: 1281905,
    enemaOrdered: duplicateEnemaOnSheet,
    orderedDrugs: [],
    deptHeadAgreed: deptHeadAlreadyAgreed,
    mealOrdered: false,
    signedSheets: new Set(signedP088Initially ? ["1281905", "1281923"] : []),
  };

  const stockAgatop = {
    dichVuId: 46161,
    ma: "26.13124.4",
    ten: "Agatop - 133ml",
    loaiDichVu: 90,
    soLan1Ngay: 1,
    soLuong1Lan: 1,
    soLuongChiDinh: 1,
    soNgay: 1,
    cachDung: "Ngày 1 lần",
    soLuongKhaDung: stockMode === "full" ? 12 : 0,
  };
  const stockSeduxen = {
    dichVuId: 46074,
    ma: "26.11021.1",
    ten: "Seduxen - 5mg",
    loaiDichVu: 90,
    soLan1Ngay: 1,
    soLuong1Lan: 2,
    soLuongChiDinh: 2,
    soNgay: 1,
    cachDung: "Ngày 1 lần",
    soLuongKhaDung: stockMode === "all_oos" ? 0 : 4257,
  };

  const fetchImpl = async (url, options = {}) => {
    const method = (options.method || "GET").toUpperCase();
    const parsedUrl = new URL(url);
    const pathname = parsedUrl.pathname;
    const headers = options.headers ?? {};
    const body = options.body ? JSON.parse(options.body) : null;
    const callIndex = calls.length;
    calls.push({ method, url, pathname, searchParams: parsedUrl.searchParams, headers, body });

    if (typeof failOn === "function") {
      const injected = await failOn({ method, pathname, parsedUrl, body, callIndex, state });
      if (injected) {
        return injected;
      }
    }

    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/${patientId}`) {
      return createJsonResponse({ code: 0, data: { id: Number(patientId), khoaId: 180 } });
    }
    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/noi-tru/${patientId}`) {
      return createJsonResponse({
        code: 0,
        data: {
          id: Number(patientId),
          khoaNbId: 180,
          maKhoaNb: "B015",
          phongId: 2471,
          doiTuong: 2,
          doiTuongKcb: 3,
          loaiDoiTuongId: 104,
          capCuu: false,
          ngaySinh: "1963-10-25T00:00:00+07:00",
          thoiGianVaoVien: "2026-12-03T00:13:02+07:00",
          dsCdChinh: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ" }],
          dsCdKemTheo: [{ id: 15528, ma: "V27.1", ten: "Tai nạn" }],
        },
      });
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-chi-so-song") {
      return createJsonResponse({
        code: 0,
        data: [
          { id: 1, thoiGianThucHien: "2026-12-02T08:00:00+07:00", mach: 72 },
          { id: 2, thoiGianThucHien: "2026-12-03T06:00:23+07:00", mach: 80, nhietDo: 37 },
        ],
      });
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-to-dieu-tri/tong-hop") {
      return createJsonResponse({
        code: 0,
        data: [
          {
            id: 1281796,
            khoaChiDinhId: 180,
            thoiGianYLenh: "2026-12-03 10:00:00",
            dsCdChinh: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ" }],
            dsCdKemTheo: [{ id: 15528, ma: "V27.1", ten: "Tai nạn" }],
            moTa: "S12.90 - Gãy cổ/ V27.1 - Tai nạn",
          },
        ],
      });
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri") {
      return createJsonResponse({ code: 0, data: true });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-to-dieu-tri") {
      const id = body?.dienBienBenh === "suất ăn" ? state.mealSheetId : state.careSheetId;
      return createJsonResponse({ code: 0, data: { id } });
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt/tong-hop") {
      return createJsonResponse({
        code: 0,
        data: state.enemaOrdered ? [{ id: 901, maDichVu: "09090090", dichVuId: 17891 }] : [],
      });
    }
    if (method === "GET" && pathname === "/api/his/v1/dm-dv-ky-thuat/tong-hop") {
      const timKiem = parsedUrl.searchParams.get("timKiem");
      if (timKiem === "09090090") {
        return createJsonResponse({
          code: 0,
          data: [
            {
              dichVuId: 17891,
              ma: "09090090",
              ten: "Thụt tháo",
              loaiDichVu: 40,
              maNhomDichVuCap1: "TT",
              phanLoaiPtTt: 30,
              dsPhongThucHien: [
                { ma: "A01.TTPT", phongId: 1111 },
                { ma: "B015.TTPT", phongId: 2706 },
              ],
              dsLoaiHinhThanhToan: [
                { id: "2401-73982", loaiHinhThanhToanId: 1, loaiDoiTuongId: 104, uuTien: 1 },
                { id: "2407-93852", loaiHinhThanhToanId: 2, loaiDoiTuongId: 104, uuTien: 5 },
              ],
            },
          ],
        });
      }
      if (timKiem === "pt00") {
        return createJsonResponse({
          code: 0,
          data: [
            {
              dichVuId: 25236,
              ma: "PT00.Trưa",
              ten: "PT00.Trưa:Chế độ tiền phẫu thuật và chế độ khởi động ruột",
              dsLoaiBuaAnId: [2],
            },
          ],
        });
      }
    }
    if (method === "GET" && pathname === "/api/his/v1/dm-quay-tiep-don/theo-tai-khoan") {
      return createJsonResponse({
        code: 0,
        data: [{ id: 193, active: true, ma: "Q193" }],
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt/tinh-tien") {
      if (typeof body?.[0]?.nbDichVu?.loaiHinhThanhToanId !== "number") {
        return createJsonResponse({ code: 1, message: "Dữ liệu sai định dạng" }, 400);
      }
      return createJsonResponse({
        code: 0,
        data: [
          {
            code: 0,
            nbDichVu: { giaBaoHiem: 45000, giaKhongBaoHiem: 60000, loaiHinhThanhToanId: 2 },
          },
        ],
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt") {
      state.enemaOrdered = true;
      return createJsonResponse({ code: 0, data: [{ code: 0, id: 902 }] });
    }
    if (method === "GET" && pathname === "/api/his/v1/kho-thiet-lap-chon-kho/theo-tai-khoan") {
      return createJsonResponse({
        code: 0,
        data: [
          { id: 105, ma: "KT", ten: "Kho khác" },
          { id: 402, ma: "KL", ten: "Kho lẻ thuốc nội trú" },
        ],
      });
    }
    if (method === "PUT" && pathname === "/api/his/v1/kho-ton-kho/tong-hop") {
      if (body?.timKiem === "stip") {
        return createJsonResponse({
          code: 0,
          data:
            typeof stiprolStock === "number"
              ? [
                  {
                    dichVuId: 46119,
                    ma: "26.13062.4",
                    ten: "Stiprol - 6.75g/9g",
                    loaiDichVu: 90,
                    dsDuongDungId: [29],
                    soLuongKhaDung: stiprolStock,
                  },
                ]
              : [],
        });
      }
      return createJsonResponse({
        code: 0,
        data: [stockAgatop, stockSeduxen],
      });
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-dv-thuoc/tong-hop") {
      return createJsonResponse({
        code: 0,
        data: state.orderedDrugs,
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc/tinh-tien") {
      return createJsonResponse({
        code: 0,
        data: body.map(() => ({ code: 0 })),
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc/tuong-tac-thuoc") {
      return createJsonResponse({
        code: 0,
        data: body.map(() => ({ code: 0 })),
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc") {
      for (const item of body) {
        state.orderedDrugs.push({
          dichVuId: item.nbDichVu.dichVuId,
          id: 7000 + state.orderedDrugs.length,
        });
      }
      return createJsonResponse({
        code: 0,
        data: body.map((_, idx) => ({ code: 0, id: 7000 + idx })),
      });
    }
    if (method === "GET" && pathname.startsWith("/api/his/v1/nb-to-dieu-tri/tong-hop/")) {
      const sheetId = pathname.split("/").pop();
      return createJsonResponse({
        code: 0,
        data: {
          id: Number(sheetId),
          nbDotDieuTriId: Number(patientId),
          yKienTruongKhoa: state.deptHeadAgreed ? "Đồng ý" : null,
          YKienTruongKhoa: state.deptHeadAgreed ? "Đồng ý" : null,
          dsCdChinh: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ" }],
          dsCdKemTheo: [],
        },
      });
    }
    if (method === "PATCH" && pathname.startsWith("/api/his/v1/nb-to-dieu-tri/")) {
      state.deptHeadAgreed = true;
      return createJsonResponse({
        code: 0,
        data: { id: Number(pathname.split("/").pop()), yKienTruongKhoa: "Đồng ý" },
      });
    }
    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/phieu-in/${patientId}`) {
      const sheetId = parsedUrl.searchParams.get("chiDinhTuDichVuId") || String(state.careSheetId);
      const isSigned = state.signedSheets.has(String(sheetId));
      return createJsonResponse({
        code: 0,
        data: [
          {
            ma: "P088",
            maBaoCao: "EMR_BA077",
            baoCaoId: 369,
            dsSoPhieu: [
              {
                soPhieu: String(sheetId),
                trangThai: isSigned ? 10 : 0,
                lichSuKyId: isSigned ? 3399001 : null,
                dsChuKy: isSigned ? [{ id: 3399001, tenNguoiKy: "BS Test Preop" }] : [],
              },
            ],
          },
        ],
      });
    }
    if (method === "GET" && pathname.startsWith("/api/his/v1/nb-to-dieu-tri/to-dieu-tri/")) {
      const sheetId = Number(pathname.split("/").pop());
      const dsThuoc =
        withDrugsInEditor && sheetId === state.careSheetId
          ? [{ id: 7000, sttHienThi: 1, thuocChiDinhNgoai: false }]
          : [];
      return createJsonResponse({
        code: 0,
        data: {
          dsToDieuTri: [
            {
              id: sheetId,
              yKienTruongKhoa: state.deptHeadAgreed ? "Đồng ý" : null,
              dsCdChinh: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ" }],
              dsCdChinhId: [8606],
              dsCdKemTheo: [],
              dsCdKemTheoId: [],
              dsThuoc,
            },
          ],
          duLieu1: { thanhTien: null },
        },
      });
    }
    if (method === "PATCH" && pathname === "/api/his/v1/nb-to-dieu-tri") {
      return createJsonResponse({
        code: 0,
        data: body,
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
      state.signedSheets.add(String(body.soPhieu));
      return createJsonResponse("", 200);
    }
    if (method === "PUT" && pathname === "/api/his/v1/nb-dich-vu/stt-hien-thi") {
      return createJsonResponse({ code: 0, data: body });
    }
    if (method === "GET" && pathname === "/api/his/v1/nb-dv-suat-an/tong-hop") {
      return createJsonResponse({
        code: 0,
        data: state.mealOrdered
          ? [{ id: 8801, dichVuId: 25236, maDichVu: "PT00.Trưa", loaiBuaAnId: 2 }]
          : [],
      });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-suat-an/tinh-tien") {
      return createJsonResponse({ code: 0, data: [{ code: 0 }] });
    }
    if (method === "POST" && pathname === "/api/his/v1/nb-dv-suat-an") {
      state.mealOrdered = true;
      return createJsonResponse({ code: 0, data: [{ code: 0, id: 8801 }] });
    }

    throw new Error(`Unexpected HTTP call: ${method} ${url}`);
  };

  void initialStage;
  return { calls, state, fetchImpl };
}

describe("v5.6 Phase 02: Background Pre-Op Orchestrator, Session FSM & Shared P088 Signing", () => {
  it("1. executes full sequential Care (Cổ & Lưng) -> Enema -> Medicine (partial & full stock, loaiDonThuoc=20, P088 only) and independent Meal (PT00.Trưa, 06:00:00, P088)", async () => {
    const storage = createMemoryStorage();
    const token = createFakeJwt();
    await writeBearerToken(storage, token, HIS_API_ORIGIN);
    const nowDate = new Date(2026, 11, 3, 22, 15, 30);

    // 1a. Mổ cổ Care Level 2 on a second patient first
    const neckEnv = createMockHisEnvironment({ patientId: "597315" });
    const neckRes = await runPreopCareLevel2(
      { nbDotDieuTriId: "597315", templateCase: TEMPLATE_CASES.CO, dateOffset: 0 },
      { storage, fetchImpl: neckEnv.fetchImpl, nowDate }
    );
    assert.equal(neckRes.ok, true);
    assert.equal(neckRes.pipelineState.stage, PREOP_STAGES.CARE_CREATED);
    assert.equal(neckRes.pipelineState.templateCase, TEMPLATE_CASES.CO);
    const neckPost = neckEnv.calls.find(
      (c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-to-dieu-tri"
    );
    assert.equal(neckPost.body.dienBienBenh, PREOP_CARE_PROGRESS_BY_CASE[TEMPLATE_CASES.CO]);
    assert.equal(neckPost.body.cheDoChamSocId, 2);
    assert.equal(neckPost.body.loai, 10);
    assert.equal(neckPost.body.thoiGianYLenh, "2026-12-03 22:15:30");
    assert.equal(
      neckPost.headers.uri,
      `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597315/to-dieu-tri/them-moi`
    );

    // 1b. Full sequential pipeline on patient 597314 (Mổ lưng + partial stock Agatop=0, Seduxen=4257)
    const partialEnv = createMockHisEnvironment({ patientId: "597314", stockMode: "partial" });
    const broadcasts = [];
    const tabsMock = {
      async query() {
        return [
          { id: 11, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597314` },
        ];
      },
      async sendMessage(tabId, msg) {
        broadcasts.push({ target: `tab:${tabId}`, msg });
      },
    };
    const runtimeMock = {
      async sendMessage(msg) {
        broadcasts.push({ target: "runtime", msg });
      },
    };

    const careRes = await runPreopCareLevel2(
      { nbDotDieuTriId: "597314", templateCase: TEMPLATE_CASES.LUNG, dateOffset: 0 },
      { storage, fetchImpl: partialEnv.fetchImpl, nowDate, tabs: tabsMock, runtime: runtimeMock }
    );
    assert.equal(careRes.ok, true);
    assert.equal(careRes.data.toDieuTriId, 1281905);
    assert.equal(careRes.pipelineState.stage, PREOP_STAGES.CARE_CREATED);
    const lungPost = partialEnv.calls.find(
      (c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-to-dieu-tri"
    );
    assert.equal(lungPost.body.dienBienBenh, PREOP_CARE_PROGRESS_BY_CASE[TEMPLATE_CASES.LUNG]);

    const enemaRes = await runPreopEnema(
      { nbDotDieuTriId: "597314" },
      { storage, fetchImpl: partialEnv.fetchImpl, nowDate, tabs: tabsMock, runtime: runtimeMock }
    );
    assert.equal(enemaRes.ok, true);
    assert.equal(enemaRes.status, "ordered");
    assert.equal(enemaRes.pipelineState.stage, PREOP_STAGES.ENEMA_ORDERED);

    const enemaLookup = partialEnv.calls.find(
      (c) => c.method === "GET" && c.pathname === "/api/his/v1/dm-dv-ky-thuat/tong-hop"
    );
    assert.equal(enemaLookup.searchParams.get("timKiem"), "09090090");
    assert.equal(enemaLookup.searchParams.get("ngaySinh"), "1963-10-25");
    assert.equal(enemaLookup.searchParams.get("thoiGianVaoVien"), "2026-12-03");
    assert.equal(enemaLookup.searchParams.get("thoiGianThucHien"), "2026-12-03 22:15:30");

    const enemaTinhTien = partialEnv.calls.find(
      (c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt/tinh-tien"
    );
    assert.equal(enemaTinhTien.body[0].nbDichVu.loaiHinhThanhToanId, 2);

    const enemaCreate = partialEnv.calls.find(
      (c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt"
    );
    assert.equal(enemaCreate.body[0].nbDichVu.giaBaoHiem, 45000);
    assert.equal(enemaCreate.body[0].nbDichVu.giaKhongBaoHiem, 60000);
    assert.equal(enemaCreate.body[0].nbDichVu.loaiHinhThanhToanId, 2);
    assert.equal(enemaCreate.body[0].nguoiThucHienId, null);
    assert.equal(enemaCreate.body[0].nbDvKyThuat.phongThucHienId, 2706);
    assert.equal(enemaCreate.body[0].nbDvKyThuat.quayTiepDonId, 193);
    assert.equal(
      enemaCreate.headers.uri,
      `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/to-dieu-tri/1281905?tab=0`
    );
    assert.equal(
      partialEnv.calls.some((c) => c.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"),
      false
    );

    const medRes = await runPreopMedicine(
      { nbDotDieuTriId: "597314" },
      { storage, fetchImpl: partialEnv.fetchImpl, nowDate, tabs: tabsMock, runtime: runtimeMock }
    );
    assert.equal(medRes.ok, true);
    assert.equal(medRes.pipelineState.stage, PREOP_STAGES.COMPLETED);
    assert.deepEqual(medRes.warnings, [
      "Agatop - 133ml hết tồn kho",
      "Stiprol - 6.75g/9g hết tồn kho",
    ]);
    assert.equal(medRes.orderedItems.length, 1);
    assert.equal(medRes.orderedItems[0].dichVuId, 46074);
    assert.equal(medRes.signResult.verified, true);

    const pharmacyCall = partialEnv.calls.find(
      (c) => c.method === "GET" && c.pathname === "/api/his/v1/kho-thiet-lap-chon-kho/theo-tai-khoan"
    );
    assert.equal(pharmacyCall.searchParams.get("khoaChiDinhId"), "180");
    assert.equal(pharmacyCall.searchParams.get("thoiGianChiDinh"), "2026-12-03 22:15:30");
    assert.equal(pharmacyCall.searchParams.get("phongThucHienId"), "2471");
    assert.equal(pharmacyCall.searchParams.get("loaiDichVu"), "90");
    assert.equal(pharmacyCall.searchParams.get("noiTru"), "true");

    const medPaths = partialEnv.calls
      .filter((c) => c.method === "POST" && c.pathname.startsWith("/api/his/v1/nb-dv-thuoc"))
      .map((c) => c.pathname);
    assert.deepEqual(medPaths, [
      "/api/his/v1/nb-dv-thuoc/tinh-tien",
      "/api/his/v1/nb-dv-thuoc/tuong-tac-thuoc",
      "/api/his/v1/nb-dv-thuoc",
    ]);

    const medCreate = partialEnv.calls.find(
      (c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-dv-thuoc"
    );
    assert.equal(medCreate.body.length, 1);
    assert.equal(medCreate.body[0].loaiDonThuoc, 20);

    const trinhKyCall = partialEnv.calls.find(
      (c) => c.method === "POST" && c.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"
    );
    assert.equal(trinhKyCall.body.baoCaoId, 369);
    assert.equal(trinhKyCall.body.soPhieu, "1281905");
    assert.equal(trinhKyCall.body.chuKySo, 1);
    assert.equal(trinhKyCall.body.viTri, 1);
    assert.equal(trinhKyCall.body.nguoiKyId, 11152);
    assert.equal(
      partialEnv.calls.some((c) => JSON.stringify(c.body || {}).includes("P058")),
      false
    );

    // 1c. Independent Meal at COMPLETED stage + Full stock Medicine batching on patient 597316
    const mealRes = await runPreopMeal(
      { nbDotDieuTriId: "597314", dateOffset: 1 },
      { storage, fetchImpl: partialEnv.fetchImpl, nowDate, tabs: tabsMock, runtime: runtimeMock }
    );
    assert.equal(mealRes.ok, true);
    assert.equal(mealRes.data.toDieuTriId, 1281923);
    assert.equal(mealRes.data.dateKey, "2026-12-04");
    assert.deepEqual(mealRes.pipelineState.mealOrderedDates, ["2026-12-04"]);
    assert.deepEqual(mealRes.pipelineState.pendingMealsByDate, {});
    const mealSheetPost = partialEnv.calls.filter(
      (c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-to-dieu-tri"
    )[1];
    assert.equal(mealSheetPost.body.dienBienBenh, "suất ăn");
    assert.equal(mealSheetPost.body.thoiGianYLenh, "2026-12-04 06:00:00");
    const mealOrderPost = partialEnv.calls.find(
      (c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-dv-suat-an"
    );
    assert.equal(mealOrderPost.body[0].loaiBuaAnId, 2);
    assert.equal(mealOrderPost.body[0].loaiChiDinh, 0);
    assert.equal(mealOrderPost.body[0].nbDichVu.soLuong, 1);
    assert.equal(mealOrderPost.body[0].nbDichVu.thoiGianThucHien, "2026-12-04T06:00:00+07:00");

    // 1d. Full stock batched 2-drug order on patient 597316
    const fullEnv = createMockHisEnvironment({ patientId: "597316", stockMode: "full" });
    await runPreopCareLevel2(
      { nbDotDieuTriId: "597316" },
      { storage, fetchImpl: fullEnv.fetchImpl, nowDate }
    );
    await runPreopEnema(
      { nbDotDieuTriId: "597316" },
      { storage, fetchImpl: fullEnv.fetchImpl, nowDate }
    );
    const fullMedRes = await runPreopMedicine(
      { nbDotDieuTriId: "597316" },
      { storage, fetchImpl: fullEnv.fetchImpl, nowDate }
    );
    assert.equal(fullMedRes.ok, true);
    assert.deepEqual(fullMedRes.warnings, []);
    assert.equal(fullMedRes.orderedItems.length, 2);
    const fullMedPosts = fullEnv.calls.filter(
      (c) => c.method === "POST" && c.pathname.startsWith("/api/his/v1/nb-dv-thuoc")
    );
    assert.equal(fullMedPosts.length, 3);
    assert.equal(fullMedPosts[0].body.length, 2);
    assert.equal(fullMedPosts[1].body.length, 2);
    assert.equal(fullMedPosts[2].body.length, 2);
    assert.equal(fullMedPosts[2].body[0].loaiDonThuoc, 20);
    assert.equal(fullMedPosts[2].body[1].loaiDonThuoc, 20);
    assert.equal(broadcasts.length > 0, true);
  });

  it("2. enforces strict stage transitions (IDLE, CARE_CREATED, COMPLETED) with zero HIS mutation calls", async () => {
    const storage = createMemoryStorage();
    const token = createFakeJwt();
    await writeBearerToken(storage, token, HIS_API_ORIGIN);
    const env = createMockHisEnvironment({ patientId: "597320" });
    const countMutations = () =>
      env.calls.filter((c) => ["POST", "PUT", "PATCH", "DELETE"].includes(c.method)).length;

    // IDLE rejects enema and medicine
    const idleEnema = await runPreopEnema(
      { nbDotDieuTriId: "597320" },
      { storage, fetchImpl: env.fetchImpl }
    );
    assert.equal(idleEnema.ok, false);
    assert.equal(idleEnema.code, "STAGE_VIOLATION");
    const idleMed = await runPreopMedicine(
      { nbDotDieuTriId: "597320" },
      { storage, fetchImpl: env.fetchImpl }
    );
    assert.equal(idleMed.ok, false);
    assert.equal(idleMed.code, "STAGE_VIOLATION");
    assert.equal(countMutations(), 0);

    // CARE_CREATED rejects duplicate care and premature medicine
    await writePreopSessionState(
      { apiOrigin: HIS_API_ORIGIN, patientId: "597320", signerNhanVienId: 11152, state: {
        stage: PREOP_STAGES.CARE_CREATED,
        toDieuTriId: 1281905,
        thoiGianYLenh: "2026-12-03 22:00:00",
        templateCase: TEMPLATE_CASES.LUNG,
      } },
      storage
    );
    const dupCare = await runPreopCareLevel2(
      { nbDotDieuTriId: "597320" },
      { storage, fetchImpl: env.fetchImpl }
    );
    assert.equal(dupCare.ok, false);
    assert.equal(dupCare.code, "STAGE_VIOLATION");
    const earlyMed = await runPreopMedicine(
      { nbDotDieuTriId: "597320" },
      { storage, fetchImpl: env.fetchImpl }
    );
    assert.equal(earlyMed.ok, false);
    assert.equal(earlyMed.code, "STAGE_VIOLATION");
    assert.equal(countMutations(), 0);

    // COMPLETED rejects care, enema, and medicine
    await writePreopSessionState(
      { apiOrigin: HIS_API_ORIGIN, patientId: "597320", signerNhanVienId: 11152, state: {
        stage: PREOP_STAGES.COMPLETED,
        toDieuTriId: 1281905,
        thoiGianYLenh: "2026-12-03 22:00:00",
        templateCase: TEMPLATE_CASES.LUNG,
      } },
      storage
    );
    for (const fn of [runPreopCareLevel2, runPreopEnema, runPreopMedicine]) {
      const res = await fn({ nbDotDieuTriId: "597320" }, { storage, fetchImpl: env.fetchImpl });
      assert.equal(res.ok, false);
      assert.equal(res.code, "STAGE_VIOLATION");
    }
    assert.equal(countMutations(), 0);
  });

  it("3. handles duplicate Enema check-before-act, OUT_OF_STOCK_ALL, HTTP 200 batch item errors, Medicine retry idempotency, Meal checkpoint recovery, and duplicate Meal date guard", async () => {
    const storage = createMemoryStorage();
    const token = createFakeJwt();
    await writeBearerToken(storage, token, HIS_API_ORIGIN);
    const nowDate = new Date(2026, 11, 3, 22, 20, 0);

    // 3a. Duplicate Enema check-before-act
    const dupEnemaEnv = createMockHisEnvironment({
      patientId: "597330",
      duplicateEnemaOnSheet: true,
    });
    await runPreopCareLevel2(
      { nbDotDieuTriId: "597330" },
      { storage, fetchImpl: dupEnemaEnv.fetchImpl, nowDate }
    );
    const dupEnemaRes = await runPreopEnema(
      { nbDotDieuTriId: "597330" },
      { storage, fetchImpl: dupEnemaEnv.fetchImpl, nowDate }
    );
    assert.equal(dupEnemaRes.ok, true);
    assert.equal(dupEnemaRes.status, "already_ordered");
    assert.equal(dupEnemaRes.warning, true);
    assert.equal(dupEnemaRes.code, "DUPLICATE_ENEMA");
    assert.equal(dupEnemaRes.pipelineState.stage, PREOP_STAGES.ENEMA_ORDERED);
    assert.equal(
      dupEnemaEnv.calls.some((c) => c.pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt"),
      false
    );

    // 3b. All-OOS halts before P088 signing and keeps ENEMA_ORDERED
    const oosEnv = createMockHisEnvironment({ patientId: "597330", stockMode: "all_oos" });
    const oosRes = await runPreopMedicine(
      { nbDotDieuTriId: "597330" },
      { storage, fetchImpl: oosEnv.fetchImpl, nowDate }
    );
    assert.equal(oosRes.ok, false);
    assert.equal(oosRes.code, "OUT_OF_STOCK_ALL");
    assert.equal(
      oosEnv.calls.some((c) => c.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"),
      false
    );
    const oosState = await getPreopPipelineState({ nbDotDieuTriId: "597330" }, { storage, nowDate });
    assert.equal(oosState.pipelineState.stage, PREOP_STAGES.ENEMA_ORDERED);

    // 3c. HTTP 200 per-item batch error (code !== 0 in data[])
    const batchErrEnv = createMockHisEnvironment({
      patientId: "597330",
      stockMode: "partial",
      failOn: ({ method, pathname }) => {
        if (method === "POST" && pathname === "/api/his/v1/nb-dv-thuoc") {
          return createJsonResponse({
            code: 0,
            data: [{ code: 7902, message: "Thuốc hết hạn sử dụng trên kho." }],
          });
        }
        return null;
      },
    });
    const batchErrRes = await runPreopMedicine(
      { nbDotDieuTriId: "597330" },
      { storage, fetchImpl: batchErrEnv.fetchImpl, nowDate }
    );
    assert.equal(batchErrRes.ok, false);
    assert.equal(batchErrRes.code, "HIS_BATCH_ERROR");
    assert.equal(batchErrRes.hisCode, 7902);
    assert.equal(batchErrRes.pipelineState.stage, PREOP_STAGES.ENEMA_ORDERED);

    // 3d. runPreopMedicine mid-step retry idempotency (transient 502 on trinh-ky, then retry)
    let failTrinhKyOnce = true;
    const retryMedEnv = createMockHisEnvironment({
      patientId: "597331",
      stockMode: "partial",
      failOn: ({ method, pathname }) => {
        if (failTrinhKyOnce && method === "POST" && pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
          failTrinhKyOnce = false;
          return createJsonResponse({ message: "Bad Gateway" }, 502);
        }
        return null;
      },
    });
    await runPreopCareLevel2(
      { nbDotDieuTriId: "597331" },
      { storage, fetchImpl: retryMedEnv.fetchImpl, nowDate }
    );
    await runPreopEnema(
      { nbDotDieuTriId: "597331" },
      { storage, fetchImpl: retryMedEnv.fetchImpl, nowDate }
    );
    const firstMedAttempt = await runPreopMedicine(
      { nbDotDieuTriId: "597331" },
      { storage, fetchImpl: retryMedEnv.fetchImpl, nowDate }
    );
    assert.equal(firstMedAttempt.ok, false);
    assert.equal(firstMedAttempt.pipelineState.stage, PREOP_STAGES.ENEMA_ORDERED);

    const callsBeforeRetry = retryMedEnv.calls.length;
    const secondMedAttempt = await runPreopMedicine(
      { nbDotDieuTriId: "597331" },
      { storage, fetchImpl: retryMedEnv.fetchImpl, nowDate }
    );
    assert.equal(secondMedAttempt.ok, true);
    assert.equal(secondMedAttempt.pipelineState.stage, PREOP_STAGES.COMPLETED);
    assert.deepEqual(secondMedAttempt.warnings, [
      "Agatop - 133ml hết tồn kho",
      "Stiprol - 6.75g/9g hết tồn kho",
    ]);
    const retryCalls = retryMedEnv.calls.slice(callsBeforeRetry);
    assert.equal(
      retryCalls.some((c) => c.method === "POST" && c.pathname.startsWith("/api/his/v1/nb-dv-thuoc")),
      false
    );
    assert.equal(
      retryCalls.some((c) => c.method === "PATCH" && c.pathname === "/api/his/v1/nb-to-dieu-tri/1281905"),
      false
    );
    assert.equal(
      retryCalls.some((c) => c.method === "POST" && c.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"),
      true
    );

    // 3e. runPreopMeal mid-flow retry recovering from pendingMealsByDate + duplicate same-date guard
    let mealFailureStage = "order_fail";
    const mealRetryEnv = createMockHisEnvironment({
      patientId: "597332",
      withDrugsInEditor: false,
      failOn: ({ method, pathname }) => {
        if (mealFailureStage === "order_fail" && method === "POST" && pathname === "/api/his/v1/nb-dv-suat-an") {
          return createJsonResponse({ message: "Timeout" }, 504);
        }
        if (mealFailureStage === "sign_fail" && method === "POST" && pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
          return createJsonResponse({ message: "Gateway error" }, 502);
        }
        return null;
      },
    });

    const mealAttempt1 = await runPreopMeal(
      { nbDotDieuTriId: "597332", dateOffset: 1 },
      { storage, fetchImpl: mealRetryEnv.fetchImpl, nowDate }
    );
    assert.equal(mealAttempt1.ok, false);
    assert.equal(mealAttempt1.pipelineState.pendingMealsByDate["2026-12-04"].toDieuTriId, 1281923);
    assert.equal(mealAttempt1.pipelineState.pendingMealsByDate["2026-12-04"].mealOrdered, false);

    // Attempt 2: reuses sheet 1281923 (no new POST nb-to-dieu-tri), orders meal, fails at trinh-ky
    mealFailureStage = "sign_fail";
    const callsBeforeMeal2 = mealRetryEnv.calls.length;
    const mealAttempt2 = await runPreopMeal(
      { nbDotDieuTriId: "597332", dateOffset: 1 },
      { storage, fetchImpl: mealRetryEnv.fetchImpl, nowDate }
    );
    assert.equal(mealAttempt2.ok, false);
    assert.equal(mealAttempt2.pipelineState.pendingMealsByDate["2026-12-04"].mealOrdered, true);
    assert.equal(
      mealRetryEnv.calls
        .slice(callsBeforeMeal2)
        .some((c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-to-dieu-tri"),
      false
    );

    // Attempt 3: reuses sheet 1281923, skips POST nb-dv-suat-an, signs P088, cleans pendingMealsByDate
    mealFailureStage = "none";
    const callsBeforeMeal3 = mealRetryEnv.calls.length;
    const mealAttempt3 = await runPreopMeal(
      { nbDotDieuTriId: "597332", dateOffset: 1 },
      { storage, fetchImpl: mealRetryEnv.fetchImpl, nowDate }
    );
    assert.equal(mealAttempt3.ok, true);
    assert.deepEqual(mealAttempt3.pipelineState.mealOrderedDates, ["2026-12-04"]);
    assert.deepEqual(mealAttempt3.pipelineState.pendingMealsByDate, {});
    const meal3Calls = mealRetryEnv.calls.slice(callsBeforeMeal3);
    assert.equal(
      meal3Calls.some((c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-to-dieu-tri"),
      false
    );
    assert.equal(
      meal3Calls.some((c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-dv-suat-an"),
      false
    );

    // Duplicate Meal same-date guard
    const dupMeal = await runPreopMeal(
      { nbDotDieuTriId: "597332", dateOffset: 1 },
      { storage, fetchImpl: mealRetryEnv.fetchImpl, nowDate }
    );
    assert.equal(dupMeal.ok, false);
    assert.equal(dupMeal.code, "DUPLICATE_MEAL_DATE");
  });

  it("4. supports his.vduh.org routing, 401 token eviction, metadata-only broadcast, runWithPreopStorageLock, per-patient OPERATION_IN_PROGRESS mutex, and security constraints", async () => {
    const storage = createMemoryStorage();
    const lanToken = createFakeJwt({ nhanVienId: 11152 });
    const vduhToken = createFakeJwt({ nhanVienId: 22222 });
    await writeBearerToken(storage, lanToken, HIS_API_ORIGIN);
    await writeBearerToken(storage, vduhToken, HIS_VDUH_API_ORIGIN);

    const vduhEnv = createMockHisEnvironment({ patientId: "597340", stockMode: "full" });
    const broadcasts = [];
    let tabSendCalls = 0;
    const tabsMock = {
      async query() {
        return [
          { id: 1, url: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597340` },
          { id: 2, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597340` },
        ];
      },
      async sendMessage() {
        tabSendCalls += 1;
        throw new Error("Unexpected tabs.sendMessage broadcast");
      },
    };
    const runtimeMock = {
      async sendMessage(msg) {
        broadcasts.push(msg);
        throw new Error("Receiving end does not exist");
      },
    };

    const vduhNowDate = new Date(2026, 11, 3, 22, 30, 0);
    const handler = createMessageHandler({
      storage,
      fetchImpl: vduhEnv.fetchImpl,
      runtimeId: "ext-test-id",
      tabs: tabsMock,
      runtime: runtimeMock,
      nowDate: vduhNowDate,
    });

    const invokeMsg = (msg) =>
      new Promise((resolve) => {
        const ret = handler(
          msg,
          { id: "ext-test-id", origin: HIS_VDUH_ORIGIN, tab: { url: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/597340` } },
          resolve
        );
        assert.equal(ret, true);
      });

    const initialStateRes = await invokeMsg({
      type: MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE,
      nbDotDieuTriId: "597340",
      hisOrigin: HIS_VDUH_ORIGIN,
    });
    assert.equal(initialStateRes.ok, true);
    assert.equal(initialStateRes.pipelineState.stage, PREOP_STAGES.IDLE);

    const careVduh = await invokeMsg({
      type: MESSAGE_TYPES.RUN_PREOP_CARE_LEVEL2,
      nbDotDieuTriId: "597340",
      templateCase: TEMPLATE_CASES.CO,
      hisOrigin: HIS_VDUH_ORIGIN,
    });
    assert.equal(careVduh.ok, true);
    assert.equal(careVduh.pipelineState.stage, PREOP_STAGES.CARE_CREATED);
    assert.equal(
      vduhEnv.calls.every((c) => c.url.startsWith(HIS_VDUH_API_ORIGIN)),
      true
    );
    assert.equal(tabSendCalls, 0);
    assert.equal(broadcasts.length, 1);
    assert.equal(broadcasts[0].type, MESSAGE_TYPES.PREOP_PIPELINE_UPDATED);
    assert.equal(broadcasts[0].apiOrigin, HIS_VDUH_API_ORIGIN);
    assert.equal(JSON.stringify(broadcasts[0]).includes(vduhToken), false);

    // Per-patient in-flight mutex (OPERATION_IN_PROGRESS)
    let releaseSlowFetch;
    const slowGate = new Promise((resolve) => {
      releaseSlowFetch = resolve;
    });
    const slowEnv = createMockHisEnvironment({
      patientId: "597341",
      failOn: async ({ pathname }) => {
        if (pathname === "/api/his/v1/nb-dot-dieu-tri/597341") {
          await slowGate;
        }
        return null;
      },
    });
    const inFlightMap = new Map();
    const firstSlowCall = runPreopCareLevel2(
      { nbDotDieuTriId: "597341" },
      { storage, fetchImpl: slowEnv.fetchImpl, inFlightMap, nowDate: vduhNowDate }
    );
    const overlappingCall = await runPreopCareLevel2(
      { nbDotDieuTriId: "597341" },
      { storage, fetchImpl: slowEnv.fetchImpl, inFlightMap, nowDate: vduhNowDate }
    );
    assert.equal(overlappingCall.ok, false);
    assert.equal(overlappingCall.code, "OPERATION_IN_PROGRESS");
    releaseSlowFetch();
    const resolvedFirst = await firstSlowCall;
    assert.equal(resolvedFirst.ok, true);

    // runWithPreopStorageLock serializes concurrent updates without losing any key
    const lockKey = buildPreopSessionKey(HIS_API_ORIGIN, "597342", 11152);
    await Promise.all(
      ["2026-12-04", "2026-12-05", "2026-12-06"].map((dateKey) =>
        runWithPreopStorageLock(storage, async () => {
          const cur = (await storage.get(lockKey))[lockKey] ?? { mealOrderedDates: [] };
          await new Promise((r) => setTimeout(r, 5));
          cur.mealOrderedDates = [...cur.mealOrderedDates, dateKey];
          await storage.set({ [lockKey]: cur });
        })
      )
    );
    const lockedRead = await getPreopPipelineState({ nbDotDieuTriId: "597342" }, { storage });
    assert.deepEqual(lockedRead.pipelineState.mealOrderedDates.sort(), [
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
    ]);

    // 401 eviction on his.vduh.org preserves LAN token
    const unauthEnv = createMockHisEnvironment({
      patientId: "597340",
      failOn: () => createJsonResponse({ message: "Unauthorized" }, 401),
    });
    const unauthRes = await runPreopEnema(
      { nbDotDieuTriId: "597340" },
      { storage, fetchImpl: unauthEnv.fetchImpl, apiOrigin: HIS_VDUH_API_ORIGIN, webOrigin: HIS_VDUH_ORIGIN, nowDate: vduhNowDate }
    );
    assert.equal(unauthRes.ok, false);
    assert.equal(unauthRes.code, "UNAUTHORIZED");
    assert.equal(await readBearerToken(storage, HIS_VDUH_API_ORIGIN), null);
    assert.equal(await readBearerToken(storage, HIS_API_ORIGIN), lanToken);
    assert.equal(
      storage._map.has(getBearerTokenStorageKey(HIS_VDUH_API_ORIGIN)),
      false
    );

    // Static check: zero .toISOString() and zero setAccessLevel in background preop & api services
    const preopServiceSource = fs.readFileSync(path.join(BG_DIR, "preop-service.js"), "utf8");
    const hisApiServiceSource = fs.readFileSync(path.join(BG_DIR, "his-api-service.js"), "utf8");
    assert.equal(preopServiceSource.includes(".toISOString("), false);
    assert.equal(preopServiceSource.includes("setAccessLevel"), false);
    assert.equal(hisApiServiceSource.includes("setAccessLevel"), false);
  });

  it("5. preserves dsThuoc, dsPtTt, dsSuatAn, labels, and stt-hien-thi when PATCH /nb-to-dieu-tri returns a bare entity", async () => {
    const storage = createMemoryStorage();
    await writeBearerToken(storage, createFakeJwt(), HIS_API_ORIGIN);
    const nowDate = new Date(2026, 11, 4, 13, 0, 0);

    const baseEnv = createMockHisEnvironment({
      patientId: "597350",
      stockMode: "full",
      withDrugsInEditor: true,
    });

    const wrappedFetch = async (url, options = {}) => {
      const parsedUrl = new URL(url);
      const method = String(options.method || "GET").toUpperCase();
      const body = options.body ? JSON.parse(options.body) : null;

      if (method === "GET" && parsedUrl.pathname.startsWith("/api/his/v1/nb-to-dieu-tri/to-dieu-tri/")) {
        const sheetId = Number(parsedUrl.pathname.split("/").pop());
        const isCareSheet = sheetId === baseEnv.state.careSheetId;
        return createJsonResponse({
          code: 0,
          data: {
            dsToDieuTri: [
              {
                id: sheetId,
                yKienTruongKhoa: baseEnv.state.deptHeadAgreed ? "Đồng ý" : null,
                tenCheDoChamSoc: "Chế độ CS Cấp II",
                tenBacSiDieuTri: "BS Test Preop",
                dsCdChinh: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ" }],
                dsCdChinhId: [8606],
                dsCdKemTheo: [],
                dsCdKemTheoId: [],
                dsThuoc: isCareSheet
                  ? [
                      { id: 7001, dichVuId: 46074, sttHienThi: 1, thuocChiDinhNgoai: false },
                      { id: 7002, dichVuId: 46161, sttHienThi: 2, thuocChiDinhNgoai: false },
                    ]
                  : [],
                dsPtTt: isCareSheet ? [{ id: 901, tenDichVu: "Thụt tháo" }] : [],
                dsSuatAn: isCareSheet ? [] : [{ id: 8801, maDichVu: "PT00.Trưa" }],
              },
            ],
            duLieu1: { thanhTien: null },
          },
        });
      }

      if (method === "PATCH" && parsedUrl.pathname === "/api/his/v1/nb-to-dieu-tri") {
        // Simulate real HIS Spring JPA CRUD entity response omitting report arrays & labels
        return createJsonResponse({
          code: 0,
          data: body.map((item) => ({
            id: item.id,
            nbDotDieuTriId: item.nbDotDieuTriId,
            cheDoChamSocId: 2,
            trangThai: 10,
            tenCheDoChamSoc: null,
            YKienTruongKhoa: null,
            yKienTruongKhoa: "Đồng ý",
            moTaChanDoan: {},
            updatedAt: "2026-12-04T13:02:06+07:00",
          })),
        });
      }

      return baseEnv.fetchImpl(url, options);
    };

    // Spy calls through wrappedFetch
    const recordedCalls = [];
    const spyFetch = async (url, options = {}) => {
      recordedCalls.push({
        method: String(options.method || "GET").toUpperCase(),
        pathname: new URL(url).pathname,
        body: options.body ? JSON.parse(options.body) : null,
      });
      return wrappedFetch(url, options);
    };

    await runPreopCareLevel2({ nbDotDieuTriId: "597350" }, { storage, fetchImpl: spyFetch, nowDate });
    await runPreopEnema({ nbDotDieuTriId: "597350" }, { storage, fetchImpl: spyFetch, nowDate });
    const medRes = await runPreopMedicine({ nbDotDieuTriId: "597350" }, { storage, fetchImpl: spyFetch, nowDate });
    assert.equal(medRes.ok, true);

    const medTrinhKy = recordedCalls.find(
      (c) => c.method === "POST" && c.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"
    );
    assert.ok(medTrinhKy);
    const signedCareSheet = medTrinhKy.body.duLieu.dsToDieuTri[0];
    assert.deepEqual(
      signedCareSheet.dsThuoc.map((d) => d.id),
      [7001, 7002]
    );
    assert.equal(signedCareSheet.dsPtTt.length, 1);
    assert.equal(signedCareSheet.tenCheDoChamSoc, "Chế độ CS Cấp II");
    assert.equal(signedCareSheet.tenBacSiDieuTri, "BS Test Preop");
    assert.equal(signedCareSheet.YKienTruongKhoa, "Đồng ý");
    assert.equal(signedCareSheet.yKienTruongKhoa, "Đồng ý");
    assert.equal(signedCareSheet.updatedAt, "2026-12-04T13:02:06+07:00");

    const sttCall = recordedCalls.find(
      (c) => c.method === "PUT" && c.pathname === "/api/his/v1/nb-dich-vu/stt-hien-thi"
    );
    assert.ok(sttCall, "PUT /nb-dich-vu/stt-hien-thi must NOT be skipped when PATCH returns bare entity");
    assert.deepEqual(
      sttCall.body.map((item) => item.id),
      [7001, 7002]
    );

    const mealRes = await runPreopMeal(
      { nbDotDieuTriId: "597350", dateOffset: 1 },
      { storage, fetchImpl: spyFetch, nowDate }
    );
    assert.equal(mealRes.ok, true);

    const trinhKyCalls = recordedCalls.filter(
      (c) => c.method === "POST" && c.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"
    );
    assert.equal(trinhKyCalls.length, 2);
    assert.deepEqual(trinhKyCalls[1].body.duLieu.dsToDieuTri[0].dsSuatAn, [
      { id: 8801, maDichVu: "PT00.Trưa" },
    ]);
  });
});
