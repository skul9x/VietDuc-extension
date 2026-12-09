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
  PREOP_AGATOP_DRUG_CODE,
  PREOP_AGATOP_DRUG_ID,
  PREOP_CARE_PROGRESS_BY_CASE,
  PREOP_DRUG_ORDER_TYPE,
  PREOP_MISSING_DIAGNOSIS_CODE,
  PREOP_STAGES,
  PREOP_STIPROL_DRUG_CODE,
  PREOP_STIPROL_DRUG_ID,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import { buildPreopSessionKey } from "../src/shared/preop-domain.js";
import { formatPreopActionOutcome } from "../src/shared/ui-helpers.js";
import {
  createMessageHandler,
  readBearerToken,
  writeBearerToken,
} from "../src/background/his-api-service.js";
import {
  broadcastPreopPipelineUpdate,
  getPreopPipelineState,
  runPreopCareLevel2,
  runPreopCement,
  runPreopEnema,
  runPreopMedicine,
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
  };
}

function createCementHisEnvironment({
  patientId = "597314",
  khoaNbId = 180,
  careSheetId = 1281905,
  sameWardSheets = [
    {
      id: 1281796,
      khoaChiDinhId: 180,
      thoiGianYLenh: "2026-12-06 10:00:00",
      dsCdChinh: [{ id: 8606, ma: "M48.0", ten: "Hẹp ống sống" }],
      dsCdKemTheo: [{ id: 15528, ma: "G55.1", ten: "Chèn ép rễ thần kinh" }],
      moTa: "M48.0 - Hẹp ống sống/ G55.1 - Chèn ép rễ thần kinh",
    },
  ],
  otherWardSheets = [],
  noiTruData = {
    dsCdChinh: [{ id: 8606, ma: "M48.0", ten: "Hẹp ống sống" }],
    dsCdKemTheo: [{ id: 15528, ma: "G55.1", ten: "Chèn ép rễ thần kinh" }],
  },
  patientDetailData = {},
  coverSheetData = null,
  initialOrderedDrugs = [],
  sheetDsThuoc = null,
  sheetEmptyDiagnosisInEditor = false,
  barePatchEntity = false,
  signedP088Initially = false,
  deptHeadAlreadyAgreed = false,
  agatopStock = 10,
  seduxenStock = 4173,
  stiprolStock = 200,
  includeStiprolIn21605 = false,
  extraOrderSetItems = [],
  failOn = null,
} = {}) {
  const calls = [];
  const state = {
    careSheetId,
    orderedDrugs: structuredClone(initialOrderedDrugs),
    signedSheets: new Set(signedP088Initially ? [String(careSheetId)] : []),
    deptHeadAgreed: deptHeadAlreadyAgreed,
    enemaOrdered: false,
    createdSheets: [],
    backfilledSheets: new Map(),
    agatopStock,
    seduxenStock,
    stiprolStock,
  };

  const fetchImpl = async (url, options = {}) => {
    const method = (options.method || "GET").toUpperCase();
    const parsedUrl = new URL(url);
    const pathname = parsedUrl.pathname;
    const headers = options.headers ?? {};
    const body = options.body ? JSON.parse(options.body) : null;
    const callIndex = calls.length;
    calls.push({
      method,
      url,
      pathname,
      searchParams: parsedUrl.searchParams,
      headers,
      body,
    });

    if (typeof failOn === "function") {
      const injected = await failOn({
        method,
        pathname,
        parsedUrl,
        body,
        callIndex,
        state,
      });
      if (injected) {
        return injected;
      }
    }

    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/${patientId}`) {
      return createJsonResponse({
        code: 0,
        data: {
          id: Number(patientId),
          khoaId: khoaNbId,
          ...patientDetailData,
        },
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
          ...noiTruData,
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
            thoiGianThucHien: "2026-12-06T07:00:00+07:00",
          },
        ],
      });
    }

    if (method === "GET" && pathname === "/api/his/v1/nb-to-dieu-tri/tong-hop") {
      const hasWardFilter = parsedUrl.searchParams.has("dsKhoaChiDinhId");
      return createJsonResponse({
        code: 0,
        data: hasWardFilter ? sameWardSheets : otherWardSheets,
      });
    }

    if (method === "GET" && pathname === `/api/his/v1/nb-benh-an-to-bia/${patientId}`) {
      return createJsonResponse({
        code: 0,
        data: coverSheetData ?? { id: Number(patientId) },
      });
    }

    if (method === "GET" && pathname === "/api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri") {
      return createJsonResponse({ code: 0, data: false });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-to-dieu-tri") {
      state.createdSheets.push({ id: state.careSheetId, body });
      return createJsonResponse({
        code: 0,
        data: {
          id: state.careSheetId,
          ...body,
        },
      });
    }

    if (method === "GET" && pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt/tong-hop") {
      return createJsonResponse({
        code: 0,
        data: state.enemaOrdered ? [{ id: 901, maDichVu: "09090090", dichVuId: 17891 }] : [],
      });
    }

    if (method === "GET" && pathname === "/api/his/v1/dm-dv-ky-thuat/tong-hop") {
      return createJsonResponse({
        code: 0,
        data: [
          {
            dichVuId: 17891,
            ma: "09090090",
            ten: "Thụt tháo",
            loaiDichVu: 40,
            dsPhongThucHien: [{ ma: "B015.TTPT", phongId: 2706 }],
            dsLoaiHinhThanhToan: [{ id: "2401-1", loaiHinhThanhToanId: 1, loaiDoiTuongId: 104, uuTien: 1 }],
          },
        ],
      });
    }

    if (method === "GET" && pathname === "/api/his/v1/dm-quay-tiep-don/theo-tai-khoan") {
      return createJsonResponse({ code: 0, data: [{ id: 10, active: true }] });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt/tinh-tien") {
      return createJsonResponse({ code: 0, data: [{ code: 0, thanhTien: 0 }] });
    }

    if (method === "POST" && pathname === "/api/his/v1/nb-dv-cdha-tdcn-pt-tt") {
      state.enemaOrdered = true;
      return createJsonResponse({ code: 0, data: [{ code: 0, id: 901 }] });
    }

    if (method === "GET" && pathname === "/api/his/v1/kho-thiet-lap-chon-kho/theo-tai-khoan") {
      return createJsonResponse({
        code: 0,
        data: [{ id: 402, ma: "KL", ten: "Kho lẻ thuốc nội trú" }],
      });
    }

    if (method === "PUT" && pathname === "/api/his/v1/kho-ton-kho/tong-hop") {
      if (body?.boChiDinhId === 21605) {
        const items = [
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
            cachDung: "Ngày 1 lần",
            soLuongKhaDung: state.agatopStock,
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
            cachDung: "Ngày 1 lần",
            soLuongKhaDung: state.seduxenStock,
          },
          ...(includeStiprolIn21605
            ? [
                {
                  dichVuId: PREOP_STIPROL_DRUG_ID,
                  ma: PREOP_STIPROL_DRUG_CODE,
                  ten: "Stiprol - 6.75g/9g",
                  loaiDichVu: 90,
                  loaiDonThuoc: 10,
                  soLan1Ngay: 1,
                  soLuong1Lan: 1,
                  soLuongChiDinh: 1,
                  soNgay: 1,
                  cachDung: "Thụt hậu môn - trực tràng",
                  soLuongKhaDung: state.stiprolStock,
                },
              ]
            : []),
          ...extraOrderSetItems,
        ];
        return createJsonResponse({ code: 0, data: items });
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
              soLuongKhaDung: state.stiprolStock,
              dsDuongDungId: [29],
            },
          ],
        });
      }
      return createJsonResponse({ code: 0, data: [] });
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
                : `Thuốc ${dvId}`,
          sttHienThi: null,
        };
        state.orderedDrugs.push(row);
        return { code: 0, id: row.id };
      });
      return createJsonResponse({ code: 0, data: created });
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
          ...(sheetEmptyDiagnosisInEditor
            ? { dsCdChinh: [], dsCdChinhId: [], dsCdKemTheo: [], dsCdKemTheoId: [] }
            : {
                dsCdChinh: [{ id: 8606, ma: "M48.0", ten: "Hẹp ống sống" }],
                dsCdChinhId: [8606],
                dsCdKemTheo: [{ id: 15528, ma: "G55.1", ten: "Chèn ép rễ thần kinh" }],
                dsCdKemTheoId: [15528],
              }),
          yKienTruongKhoa: state.deptHeadAgreed ? "Đồng ý" : null,
          dsThuoc: sheetDsThuoc ?? state.orderedDrugs,
        },
      });
    }

    if (method === "GET" && pathname === `/api/his/v1/nb-dot-dieu-tri/phieu-in/${patientId}`) {
      const targetSoPhieu = parsedUrl.searchParams.get("chiDinhTuDichVuId") || String(state.careSheetId);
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
      if (Array.isArray(body?.dsCdChinhId) && body.dsCdChinhId.length > 0) {
        state.backfilledSheets.set(sheetId, body);
      }
      if (body?.yKienTruongKhoa === "Đồng ý") {
        state.deptHeadAgreed = true;
      }
      return createJsonResponse({ code: 0, data: { id: Number(sheetId), ...body } });
    }

    if (method === "GET" && pathname.startsWith("/api/his/v1/nb-to-dieu-tri/to-dieu-tri/")) {
      const sheetId = Number(pathname.split("/").pop());
      const backfilled = state.backfilledSheets.get(String(sheetId));
      const hasDiag = Boolean(backfilled) || !sheetEmptyDiagnosisInEditor;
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
              dsCdChinh: hasDiag ? [{ id: 8606, ma: "M48.0", ten: "Hẹp ống sống" }] : [],
              dsCdChinhId: hasDiag ? [8606] : [],
              dsCdKemTheo: hasDiag ? [{ id: 15528, ma: "G55.1", ten: "Chèn ép rễ thần kinh" }] : [],
              dsCdKemTheoId: hasDiag ? [15528] : [],
              dsThuoc: sheetDsThuoc ?? state.orderedDrugs,
            },
          ],
          duLieu1: { thanhTien: null },
        },
      });
    }

    if (method === "PATCH" && pathname === "/api/his/v1/nb-to-dieu-tri") {
      const item = Array.isArray(body) ? body[0] : body;
      if (barePatchEntity) {
        return createJsonResponse({
          code: 0,
          data: [
            {
              id: item.id,
              nbDotDieuTriId: item.nbDotDieuTriId,
              tenCheDoChamSoc: null,
              yKienTruongKhoa: null,
              dsThuoc: null,
            },
          ],
        });
      }
      return createJsonResponse({ code: 0, data: [item] });
    }

    if (method === "POST" && pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
      state.signedSheets.add(String(body?.soPhieu));
      return createJsonResponse("");
    }

    if (method === "PUT" && pathname === "/api/his/v1/nb-dich-vu/stt-hien-thi") {
      return createJsonResponse({ code: 0, data: [] });
    }

    throw new Error(`Unexpected HTTP call in mock: ${method} ${pathname}`);
  };

  return { fetchImpl, calls, state };
}

describe("v5.9 Phase 02: Cement Background Orchestrator & Broadcast Cleanup", () => {
  it("1. executes 1-click cement happy path from IDLE across Mổ lưng/Mổ cổ, selected Ngày y lệnh, dual origins, 0 Enema/Stiprol calls, and runtime-only broadcast", async (t) => {
    const preopSource = fs.readFileSync(path.join(BG_DIR, "preop-service.js"), "utf8");
    assert.equal(preopSource.includes("setAccessLevel"), false);
    assert.equal(preopSource.includes("tabs.sendMessage"), false);

    await t.test("Mổ lưng + future dateKey + LAN origin + runtime-only broadcast", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
      const env = createCementHisEnvironment({
        patientId: "597314",
        agatopStock: 10,
        seduxenStock: 4173,
        includeStiprolIn21605: true,
        stiprolStock: 200,
      });

      const runtimeMessages = [];
      let tabsQueried = 0;
      let tabsMessaged = 0;
      const runtimeStub = {
        async sendMessage(msg) {
          runtimeMessages.push(msg);
        },
      };
      const tabsStub = {
        async query() {
          tabsQueried += 1;
          return [{ id: 1, url: HIS_WEB_ORIGIN }];
        },
        async sendMessage() {
          tabsMessaged += 1;
        },
      };

      const res = await runPreopCement(
        {
          nbDotDieuTriId: "597314",
          dateOffset: 2,
          templateCase: TEMPLATE_CASES.LUNG,
        },
        {
          storage,
          fetchImpl: env.fetchImpl,
          runtime: runtimeStub,
          tabs: tabsStub,
          nowDate: new Date(2026, 11, 7, 9, 15, 30),
        }
      );

      assert.equal(res.ok, true);
      assert.equal(res.pipelineState.stage, PREOP_STAGES.COMPLETED);
      assert.equal(res.pipelineState.toDieuTriId, 1281905);
      assert.equal(res.pipelineState.templateCase, TEMPLATE_CASES.LUNG);
      assert.equal(res.pipelineState.thoiGianYLenh, "2026-12-09 09:15:30");

      assert.equal(res.data.toDieuTriId, 1281905);
      assert.equal(res.data.reusedExistingSheet, false);
      assert.equal(res.data.skippedEnema, true);
      assert.equal(res.data.preExistingEnemaWarning, null);
      assert.deepEqual(
        res.data.orderedDrugs.map((d) => d.dichVuId),
        [46074]
      );
      assert.deepEqual(
        res.data.skippedDrugs.map((d) => d.dichVuId),
        [PREOP_AGATOP_DRUG_ID, PREOP_STIPROL_DRUG_ID]
      );
      assert.match(res.message, /Bơm xi măng/);
      assert.match(res.message, /1281905/);
      assert.match(res.message, /Seduxen/);
      assert.match(res.message, /đã bỏ qua Thụt tháo & Agatop\/Stiprol/);
      assert.deepEqual(res.warnings, []);

      // Verify 0 Enema and 0 Stiprol HTTP calls
      assert.equal(
        env.calls.filter((c) => c.pathname.includes("nb-dv-cdha-tdcn-pt-tt")).length,
        0
      );
      assert.equal(
        env.calls.filter((c) => c.pathname.includes("dm-dv-ky-thuat")).length,
        0
      );
      assert.equal(
        env.calls.filter((c) => c.pathname.includes("dm-quay-tiep-don")).length,
        0
      );
      assert.equal(
        env.calls.filter(
          (c) =>
            c.pathname === "/api/his/v1/kho-ton-kho/tong-hop" && c.body?.timKiem === "stip"
        ).length,
        0
      );
      assert.equal(
        env.calls.filter((c) => c.pathname.includes("/dm-dv-kho/")).length,
        0
      );

      // Verify Care sheet template and Seduxen batch loaiDonThuoc: 20
      assert.equal(env.state.createdSheets.length, 1);
      assert.equal(
        env.state.createdSheets[0].body.dienBienBenh,
        PREOP_CARE_PROGRESS_BY_CASE[TEMPLATE_CASES.LUNG]
      );
      assert.equal(env.state.createdSheets[0].body.cheDoChamSocId, 2);

      const createDrugCall = env.calls.find(
        (c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-dv-thuoc"
      );
      assert.equal(createDrugCall.body.length, 1);
      assert.equal(createDrugCall.body[0].nbDichVu.dichVuId, 46074);
      assert.equal(createDrugCall.body[0].loaiDonThuoc, PREOP_DRUG_ORDER_TYPE);

      // Verify Dept Head Agree, stt-hien-thi, and P088 Trinh Ky
      assert.equal(env.state.deptHeadAgreed, true);
      assert.equal(
        env.calls.some(
          (c) => c.method === "PUT" && c.pathname === "/api/his/v1/nb-dich-vu/stt-hien-thi"
        ),
        true
      );
      const trinhKyCall = env.calls.find(
        (c) => c.method === "POST" && c.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"
      );
      assert.equal(trinhKyCall.body.baoCaoId, 369);
      assert.equal(trinhKyCall.body.soPhieu, "1281905");

      // Broadcast: CARE_CREATED checkpoint + COMPLETED, 0 tabs.* calls, zero token leak
      assert.equal(tabsQueried, 0);
      assert.equal(tabsMessaged, 0);
      assert.equal(runtimeMessages.length, 2);
      assert.equal(runtimeMessages[0].type, MESSAGE_TYPES.PREOP_PIPELINE_UPDATED);
      assert.equal(runtimeMessages[0].pipelineState.stage, PREOP_STAGES.CARE_CREATED);
      assert.equal(runtimeMessages[1].pipelineState.stage, PREOP_STAGES.COMPLETED);
      assert.equal(JSON.stringify(runtimeMessages).includes("BS_KIEM_THU"), false);
    });

    await t.test("Mổ cổ + his.vduh.org origin + multi-drug future non-enema item", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_VDUH_API_ORIGIN);
      const futureDrug = {
        dichVuId: 99123,
        ma: "26.99999.1",
        ten: "Paracetamol - 500mg",
        loaiDichVu: 90,
        loaiDonThuoc: 10,
        soLan1Ngay: 2,
        soLuong1Lan: 1,
        soLuongChiDinh: 2,
        soNgay: 1,
        soLuongKhaDung: 50,
      };
      const env = createCementHisEnvironment({
        patientId: "597315",
        careSheetId: 1281910,
        extraOrderSetItems: [futureDrug],
      });

      const res = await runPreopCement(
        {
          nbDotDieuTriId: "597315",
          selectedDateKey: "2026-12-08",
          templateCase: TEMPLATE_CASES.CO,
          hisOrigin: HIS_VDUH_ORIGIN,
        },
        {
          storage,
          fetchImpl: env.fetchImpl,
          runtime: { sendMessage: () => Promise.reject(new Error("Receiving end does not exist.")) },
          nowDate: new Date(2026, 11, 7, 14, 0, 0),
        }
      );

      assert.equal(res.ok, true);
      assert.equal(res.pipelineState.stage, PREOP_STAGES.COMPLETED);
      assert.equal(res.pipelineState.templateCase, TEMPLATE_CASES.CO);
      assert.equal(res.pipelineState.thoiGianYLenh, "2026-12-08 14:00:00");
      assert.equal(
        env.state.createdSheets[0].body.dienBienBenh,
        PREOP_CARE_PROGRESS_BY_CASE[TEMPLATE_CASES.CO]
      );
      assert.deepEqual(
        res.data.orderedDrugs.map((d) => d.dichVuId),
        [46074, 99123]
      );
      assert.equal(env.calls[0].url.startsWith(HIS_VDUH_API_ORIGIN), true);

      // Verify broadcastPreopPipelineUpdate also swallows synchronous throws cleanly
      await assert.doesNotReject(() =>
        broadcastPreopPipelineUpdate(
          {
            apiOrigin: HIS_VDUH_API_ORIGIN,
            webOrigin: HIS_VDUH_ORIGIN,
            patientId: "597315",
            signerNhanVienId: 4586,
            pipelineState: res.pipelineState,
          },
          {
            runtime: {
              sendMessage() {
                throw new Error("Sync disconnect");
              },
            },
          }
        )
      );
    });
  });

  it("2. handles mid-flow diversion and forward recovery from CARE_CREATED without duplicate sheets, and enforces STAGE_VIOLATION", async () => {
    const storage = createMemoryStorage();
    await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);

    // Phase A: fail mid-flow after IDLE -> CARE_CREATED checkpoint
    const failEnv = createCementHisEnvironment({
      patientId: "597314",
      careSheetId: 1281905,
      failOn: ({ method, pathname }) => {
        if (method === "PUT" && pathname === "/api/his/v1/kho-ton-kho/tong-hop") {
          return createJsonResponse({ code: 500, message: "Temporary stock timeout" }, 500);
        }
        return null;
      },
    });

    const firstAttempt = await runPreopCement(
      { nbDotDieuTriId: "597314", templateCase: TEMPLATE_CASES.CO },
      { storage, fetchImpl: failEnv.fetchImpl, runtime: { sendMessage: async () => {} } }
    );
    assert.equal(firstAttempt.ok, false);
    assert.equal(firstAttempt.pipelineState.stage, PREOP_STAGES.CARE_CREATED);
    assert.equal(firstAttempt.pipelineState.toDieuTriId, 1281905);
    assert.equal(failEnv.state.createdSheets.length, 1);

    // Phase B: forward recovery from CARE_CREATED reuses 1281905 with 0 duplicate sheet creations
    const recoveryEnv = createCementHisEnvironment({
      patientId: "597314",
      careSheetId: 9999999, // must NEVER be created/used
    });
    const secondAttempt = await runPreopCement(
      { nbDotDieuTriId: "597314" },
      { storage, fetchImpl: recoveryEnv.fetchImpl, runtime: { sendMessage: async () => {} } }
    );
    assert.equal(secondAttempt.ok, true);
    assert.equal(secondAttempt.data.toDieuTriId, 1281905);
    assert.equal(secondAttempt.data.reusedExistingSheet, true);
    assert.equal(secondAttempt.pipelineState.stage, PREOP_STAGES.COMPLETED);
    assert.equal(
      recoveryEnv.calls.filter((c) => c.method === "POST" && c.pathname === "/api/his/v1/nb-to-dieu-tri")
        .length,
      0
    );
    assert.equal(
      recoveryEnv.calls.filter(
        (c) => c.pathname === "/api/his/v1/nb-to-dieu-tri/ton-tai-to-dieu-tri"
      ).length,
      0
    );

    // STAGE_VIOLATION on COMPLETED (0 HTTP calls)
    const zeroWriteEnv = createCementHisEnvironment({ patientId: "597314" });
    const completedReject = await runPreopCement(
      { nbDotDieuTriId: "597314" },
      { storage, fetchImpl: zeroWriteEnv.fetchImpl }
    );
    assert.equal(completedReject.ok, false);
    assert.equal(completedReject.code, "STAGE_VIOLATION");
    assert.equal(zeroWriteEnv.calls.length, 0);

    // STAGE_VIOLATION on ENEMA_ORDERED (0 HTTP calls)
    await writePreopSessionState(
      {
        apiOrigin: HIS_API_ORIGIN,
        patientId: "597314",
        signerNhanVienId: 4586,
        state: { stage: PREOP_STAGES.ENEMA_ORDERED, toDieuTriId: 1281905 },
      },
      storage
    );
    const enemaReject = await runPreopCement(
      { nbDotDieuTriId: "597314" },
      { storage, fetchImpl: zeroWriteEnv.fetchImpl }
    );
    assert.equal(enemaReject.ok, false);
    assert.equal(enemaReject.code, "STAGE_VIOLATION");
    assert.match(enemaReject.message, /Thụt tháo/);
    assert.equal(zeroWriteEnv.calls.length, 0);

    // Corrupt CARE_CREATED missing toDieuTriId -> sanitized to IDLE? Wait: check raw/sanitized guard
    const rawKey = buildPreopSessionKey(HIS_API_ORIGIN, "597314", 4586);
    await storage.set({ [rawKey]: { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: null } });
    const stateCheck = await getPreopPipelineState({ nbDotDieuTriId: "597314" }, { storage });
    assert.equal(stateCheck.pipelineState.stage, PREOP_STAGES.IDLE);
  });

  it("3. fails closed on OUT_OF_STOCK_ALL without Stiprol lookup or P088 signing, preserves CARE_CREATED checkpoint, and recovers on retry", async () => {
    const storage = createMemoryStorage();
    await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
    const env = createCementHisEnvironment({
      patientId: "597314",
      careSheetId: 1281905,
      agatopStock: 15, // Agatop IS stocked, but must be excluded
      seduxenStock: 0, // Remaining drug Seduxen is OOS
      stiprolStock: 500,
    });

    const oosRes = await runPreopCement(
      { nbDotDieuTriId: "597314", templateCase: TEMPLATE_CASES.LUNG },
      { storage, fetchImpl: env.fetchImpl, runtime: { sendMessage: async () => {} } }
    );

    assert.equal(oosRes.ok, false);
    assert.equal(oosRes.code, "OUT_OF_STOCK_ALL");
    assert.equal(oosRes.pipelineState.stage, PREOP_STAGES.CARE_CREATED);
    assert.equal(oosRes.pipelineState.toDieuTriId, 1281905);

    // Verify 0 Stiprol lookups, 0 nb-dv-thuoc POSTs, 0 Dept Head PATCHes, 0 P088 trinh-ky
    assert.equal(
      env.calls.filter(
        (c) => c.pathname === "/api/his/v1/kho-ton-kho/tong-hop" && c.body?.timKiem === "stip"
      ).length,
      0
    );
    assert.equal(
      env.calls.filter((c) => c.method === "POST" && c.pathname.startsWith("/api/his/v1/nb-dv-thuoc"))
        .length,
      0
    );
    assert.equal(
      env.calls.filter((c) => c.method === "PATCH" && c.pathname.includes("/nb-to-dieu-tri"))
        .length,
      0
    );
    assert.equal(
      env.calls.filter((c) => c.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky").length,
      0
    );

    // Even if Agatop/Stiprol already exists on sheet, if Seduxen is OOS it must still fail closed OUT_OF_STOCK_ALL
    env.state.orderedDrugs.push({
      id: 20563001,
      dichVuId: PREOP_AGATOP_DRUG_ID,
      maDichVu: PREOP_AGATOP_DRUG_CODE,
      tenDichVu: "Agatop - 133ml",
    });
    const oosWithPreExistingAgatop = await runPreopCement(
      { nbDotDieuTriId: "597314" },
      { storage, fetchImpl: env.fetchImpl, runtime: { sendMessage: async () => {} } }
    );
    assert.equal(oosWithPreExistingAgatop.ok, false);
    assert.equal(oosWithPreExistingAgatop.code, "OUT_OF_STOCK_ALL");
    assert.equal(oosWithPreExistingAgatop.warnings.length, 1);
    assert.match(oosWithPreExistingAgatop.warnings[0], /Agatop/);

    // Restock Seduxen and retry -> reuses 1281905 and completes cleanly
    env.state.orderedDrugs = [];
    env.state.seduxenStock = 400;
    const retryRes = await runPreopCement(
      { nbDotDieuTriId: "597314" },
      { storage, fetchImpl: env.fetchImpl, runtime: { sendMessage: async () => {} } }
    );
    assert.equal(retryRes.ok, true);
    assert.equal(retryRes.data.reusedExistingSheet, true);
    assert.equal(retryRes.data.toDieuTriId, 1281905);
    assert.equal(retryRes.pipelineState.stage, PREOP_STAGES.COMPLETED);
    assert.equal(env.state.createdSheets.length, 1);
  });

  it("4. emits non-destructive warning for pre-existing Agatop/Stiprol on dsThuoc and supports alreadyOrdered/alreadySigned idempotency", async (t) => {
    await t.test("pre-existing Agatop + Stiprol on CARE_CREATED sheet warns non-destructively while completing Seduxen + P088", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
      await writePreopSessionState(
        {
          apiOrigin: HIS_API_ORIGIN,
          patientId: "597314",
          signerNhanVienId: 4586,
          state: {
            stage: PREOP_STAGES.CARE_CREATED,
            toDieuTriId: 1281905,
            thoiGianYLenh: "2026-12-07 09:00:00",
          },
        },
        storage
      );

      const env = createCementHisEnvironment({
        patientId: "597314",
        careSheetId: 1281905,
        initialOrderedDrugs: [
          {
            id: 20563010,
            dichVuId: PREOP_AGATOP_DRUG_ID,
            maDichVu: PREOP_AGATOP_DRUG_CODE,
            tenDichVu: "Agatop - 133ml",
          },
          {
            id: 20563011,
            nbDichVu: { dichVuId: PREOP_STIPROL_DRUG_ID, dichVu: { ma: PREOP_STIPROL_DRUG_CODE } },
            tenDichVu: "Stiprol - 6.75g/9g",
          },
        ],
      });

      const res = await runPreopCement(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, runtime: { sendMessage: async () => {} } }
      );

      assert.equal(res.ok, true);
      assert.equal(res.pipelineState.stage, PREOP_STAGES.COMPLETED);
      assert.equal(res.warnings.length, 1);
      assert.match(res.warnings[0], /Agatop - 133ml/);
      assert.match(res.warnings[0], /Stiprol - 6\.75g\/9g/);
      assert.match(res.warnings[0], /kiểm tra và điều chỉnh thủ công/);
      assert.equal(res.data.preExistingEnemaWarning, res.warnings[0]);

      // Zero DELETE / cancel calls
      assert.equal(
        env.calls.filter((c) => c.method === "DELETE").length,
        0
      );

      const outcome = formatPreopActionOutcome("cement", res);
      assert.equal(outcome.type, "warning");
      assert.equal(outcome.details.length, 1);
      assert.match(outcome.message, /đã bỏ qua Thụt tháo & Agatop\/Stiprol/);
    });

    await t.test("alreadyOrdered Seduxen + already_signed P088 idempotency", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
      await writePreopSessionState(
        {
          apiOrigin: HIS_API_ORIGIN,
          patientId: "597314",
          signerNhanVienId: 4586,
          state: {
            stage: PREOP_STAGES.CARE_CREATED,
            toDieuTriId: 1281905,
            thoiGianYLenh: "2026-12-07 09:00:00",
          },
        },
        storage
      );

      const env = createCementHisEnvironment({
        patientId: "597314",
        careSheetId: 1281905,
        deptHeadAlreadyAgreed: true,
        signedP088Initially: true,
        initialOrderedDrugs: [
          {
            id: 20563939,
            dichVuId: 46074,
            maDichVu: "26.11021.1",
            tenDichVu: "Seduxen - 5mg",
          },
        ],
      });

      const res = await runPreopCement(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, runtime: { sendMessage: async () => {} } }
      );

      assert.equal(res.ok, true);
      assert.equal(res.data.orderedDrugs.length, 0);
      assert.equal(res.data.alreadyOrderedDrugs.length, 1);
      assert.equal(res.signResult.status, "already_signed");
      assert.equal(res.pipelineState.stage, PREOP_STAGES.COMPLETED);
      assert.equal(
        env.calls.filter((c) => c.method === "POST" && c.pathname.startsWith("/api/his/v1/nb-dv-thuoc"))
          .length,
        0
      );
      assert.equal(
        env.calls.filter((c) => c.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky").length,
        0
      );
    });
  });

  it("5. enforces v5.8 pre-flight MISSING_DIAGNOSIS guard, lazy admission-diagnosis fallback provenance warning, and P088 self-healing on bare CARE_CREATED sheet", async (t) => {
    await t.test("pre-flight MISSING_DIAGNOSIS aborts at IDLE with 0 sheet creation calls", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
      const env = createCementHisEnvironment({
        patientId: "597314",
        sameWardSheets: [],
        otherWardSheets: [],
        noiTruData: {},
        coverSheetData: { id: 597314 },
        patientDetailData: {},
      });

      const res = await runPreopCement(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, runtime: { sendMessage: async () => {} } }
      );

      assert.equal(res.ok, false);
      assert.equal(res.code, PREOP_MISSING_DIAGNOSIS_CODE);
      assert.equal(res.pipelineState.stage, PREOP_STAGES.IDLE);
      assert.equal(env.state.createdSheets.length, 0);
    });

    await t.test("lazy admission-diagnosis fallback creates sheet with provenance warning", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
      const env = createCementHisEnvironment({
        patientId: "597314",
        sameWardSheets: [],
        otherWardSheets: [],
        noiTruData: {
          dsCdVaoVien: [{ id: 8606, ma: "M48.0", ten: "Hẹp ống sống" }],
          dsCdVaoVienId: [8606],
          moTaVaoVien: "M48.0 - Hẹp ống sống",
        },
        coverSheetData: { id: 597314 },
      });

      const res = await runPreopCement(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, runtime: { sendMessage: async () => {} } }
      );

      assert.equal(res.ok, true);
      assert.equal(res.pipelineState.stage, PREOP_STAGES.COMPLETED);
      assert.equal(res.diagnosisFallback?.source, "admission");
      assert.equal(res.warnings.length, 1);
      assert.match(res.warnings[0], /CĐ vào viện/);
    });

    await t.test("P088 self-healing on bare CARE_CREATED sheet + bare PATCH entity dsThuoc preservation", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
      await writePreopSessionState(
        {
          apiOrigin: HIS_API_ORIGIN,
          patientId: "597314",
          signerNhanVienId: 4586,
          state: {
            stage: PREOP_STAGES.CARE_CREATED,
            toDieuTriId: 1281905,
            thoiGianYLenh: "2026-12-07 09:00:00",
          },
        },
        storage
      );

      const env = createCementHisEnvironment({
        patientId: "597314",
        careSheetId: 1281905,
        sheetEmptyDiagnosisInEditor: true,
        barePatchEntity: true,
        noiTruData: {
          dsCdVaoVien: [{ id: 8606, ma: "M48.0", ten: "Hẹp ống sống" }],
          dsCdVaoVienId: [8606],
        },
      });

      const res = await runPreopCement(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, runtime: { sendMessage: async () => {} } }
      );

      assert.equal(res.ok, true);
      assert.equal(res.pipelineState.stage, PREOP_STAGES.COMPLETED);
      assert.equal(res.diagnosisFallback?.selfHealed, true);
      assert.match(res.warnings[0], /trước khi ký P088/);

      const trinhKyCall = env.calls.find(
        (c) => c.method === "POST" && c.pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky"
      );
      assert.equal(trinhKyCall.body.duLieu.dsToDieuTri[0].dsThuoc.length, 1);
      assert.equal(trinhKyCall.body.duLieu.dsToDieuTri[0].yKienTruongKhoa, "Đồng ý");
    });

    await t.test("signing permission error preserves CARE_CREATED checkpoint", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
      const env = createCementHisEnvironment({
        patientId: "597314",
        failOn: ({ method, pathname }) => {
          if (method === "POST" && pathname === "/api/his/v1/nv-lich-su-ky/trinh-ky") {
            return createJsonResponse({ code: 403, message: "Thiếu quyền QK003" }, 200);
          }
          return null;
        },
      });

      const res = await runPreopCement(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, runtime: { sendMessage: async () => {} } }
      );
      assert.equal(res.ok, false);
      assert.equal(res.code, "SIGNING_PERMISSION_DENIED");
      assert.equal(res.pipelineState.stage, PREOP_STAGES.CARE_CREATED);
      assert.equal(res.pipelineState.toDieuTriId, 1281905);
    });
  });

  it("6. enforces OPERATION_IN_PROGRESS concurrency locks, auth failure eviction, createMessageHandler routing, and standard 3-step non-regression", async (t) => {
    await t.test("synchronous OPERATION_IN_PROGRESS lock and finally cleanup", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);

      let releaseFirst;
      const gate = new Promise((resolve) => {
        releaseFirst = resolve;
      });
      const env = createCementHisEnvironment({
        patientId: "597314",
        failOn: async ({ pathname }) => {
          if (pathname === "/api/his/v1/nb-dot-dieu-tri/597314") {
            await gate;
          }
          return null;
        },
      });

      const inFlightMap = new Map();
      const firstPromise = runPreopCement(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, inFlightMap, runtime: { sendMessage: async () => {} } }
      );
      const concurrentCement = await runPreopCement(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, inFlightMap }
      );
      const concurrentCare = await runPreopCareLevel2(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, inFlightMap }
      );

      assert.equal(concurrentCement.ok, false);
      assert.equal(concurrentCement.code, "OPERATION_IN_PROGRESS");
      assert.equal(concurrentCare.ok, false);
      assert.equal(concurrentCare.code, "OPERATION_IN_PROGRESS");

      releaseFirst();
      const firstResult = await firstPromise;
      assert.equal(firstResult.ok, true);
      assert.equal(inFlightMap.size, 0);
    });

    await t.test("auth failure propagation (NO_TOKEN & 401 eviction)", async () => {
      const emptyStorage = createMemoryStorage();
      const noTokenRes = await runPreopCement(
        { nbDotDieuTriId: "597314" },
        { storage: emptyStorage }
      );
      assert.equal(noTokenRes.ok, false);
      assert.equal(noTokenRes.code, "NO_TOKEN");

      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
      const env401 = createCementHisEnvironment({
        patientId: "597314",
        failOn: ({ pathname }) => {
          if (pathname.includes("/nb-dot-dieu-tri/597314")) {
            return createJsonResponse({ message: "Unauthorized" }, 401);
          }
          return null;
        },
      });
      const unauthRes = await runPreopCement(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env401.fetchImpl }
      );
      assert.equal(unauthRes.ok, false);
      assert.equal(unauthRes.code, "UNAUTHORIZED");
      assert.equal(await readBearerToken(storage, HIS_API_ORIGIN), null);
    });

    await t.test("createMessageHandler routes RUN_PREOP_CEMENT cleanly and rejects unauthorized senders", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_VDUH_API_ORIGIN);
      const env = createCementHisEnvironment({ patientId: "597314" });
      const handler = createMessageHandler({
        storage,
        fetchImpl: env.fetchImpl,
        runtimeId: "ext-id-1",
        runtime: { sendMessage: async () => {} },
      });

      const forbiddenReply = await new Promise((resolve) => {
        const ret = handler(
          { type: MESSAGE_TYPES.RUN_PREOP_CEMENT, nbDotDieuTriId: "597314" },
          { id: "evil-ext", origin: "https://evil.example.com" },
          resolve
        );
        assert.equal(ret, false);
      });
      assert.equal(forbiddenReply.ok, false);
      assert.equal(forbiddenReply.code, "FORBIDDEN");

      const popupReply = await new Promise((resolve) => {
        const ret = handler(
          {
            type: MESSAGE_TYPES.RUN_PREOP_CEMENT,
            nbDotDieuTriId: "597314",
            selectedDateKey: "2026-12-09",
            templateCase: TEMPLATE_CASES.CO,
            hisOrigin: HIS_VDUH_ORIGIN,
          },
          { id: "ext-id-1", origin: "chrome-extension://ext-id-1" },
          resolve
        );
        assert.equal(ret, true);
      });
      assert.equal(popupReply.ok, true);
      assert.equal(popupReply.pipelineState.stage, PREOP_STAGES.COMPLETED);
      assert.equal(popupReply.pipelineState.templateCase, TEMPLATE_CASES.CO);
      assert.match(popupReply.pipelineState.thoiGianYLenh, /^2026-12-09 /);
    });

    await t.test("standard 3-step workflow (Care -> Enema -> Medicine with Stiprol fallback) remains intact", async () => {
      const storage = createMemoryStorage();
      await writeBearerToken(storage, createFakeJwt({ nhanVienId: 4586 }), HIS_API_ORIGIN);
      const env = createCementHisEnvironment({
        patientId: "597314",
        agatopStock: 0,
        seduxenStock: 500,
        stiprolStock: 100,
      });

      const careRes = await runPreopCareLevel2(
        { nbDotDieuTriId: "597314", templateCase: TEMPLATE_CASES.LUNG },
        { storage, fetchImpl: env.fetchImpl, runtime: { sendMessage: async () => {} } }
      );
      assert.equal(careRes.ok, true);
      assert.equal(careRes.pipelineState.stage, PREOP_STAGES.CARE_CREATED);

      const enemaRes = await runPreopEnema(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, runtime: { sendMessage: async () => {} } }
      );
      assert.equal(enemaRes.ok, true);
      assert.equal(enemaRes.pipelineState.stage, PREOP_STAGES.ENEMA_ORDERED);

      const medRes = await runPreopMedicine(
        { nbDotDieuTriId: "597314" },
        { storage, fetchImpl: env.fetchImpl, runtime: { sendMessage: async () => {} } }
      );
      assert.equal(medRes.ok, true);
      assert.equal(medRes.pipelineState.stage, PREOP_STAGES.COMPLETED);
      assert.equal(medRes.substitutedItems.length, 1);
      assert.equal(medRes.substitutedItems[0].replacement.dichVuId, PREOP_STIPROL_DRUG_ID);
    });
  });
});
