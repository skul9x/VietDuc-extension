import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  DISCHARGE_MODES,
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PHIEU_IN_QUERY,
  REFERRAL_FORM_CODE,
  REFERRAL_REPORT_CODE,
  REFERRAL_REPORT_ID,
  REFERRAL_SIGN_PERMISSION_ID,
  STORAGE_KEYS,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import { requestHisApi } from "../src/background/cover-sheet-service.js";
import {
  createAndSignReferral,
  getReferralStatus,
} from "../src/background/referral-service.js";
import { createMessageHandler } from "../src/background/his-api-service.js";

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

function createTrackedStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  let removeCalls = 0;

  return {
    get removeCalls() {
      return removeCalls;
    },
    async get(keys) {
      if (keys == null) {
        return Object.fromEntries(map.entries());
      }
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const key of list) {
        if (map.has(key)) {
          out[key] = map.get(key);
        }
      }
      return out;
    },
    async set(items) {
      for (const [key, value] of Object.entries(items ?? {})) {
        map.set(key, value);
      }
    },
    async remove(keys) {
      removeCalls += 1;
      const list = Array.isArray(keys) ? keys : [keys];
      for (const key of list) {
        map.delete(key);
      }
    },
  };
}

const VALID_NOW_MS = Date.UTC(2026, 10, 26, 17, 30, 5); // 2026-11-27 00:30:05+07:00
const VALID_EXP_SEC = Math.floor(VALID_NOW_MS / 1000) + 1800;
const VALID_TOKEN = createFakeJwt({
  nhanVienId: 11152,
  user_name: "BM090",
  full_name: "Lê Văn Bình",
  exp: VALID_EXP_SEC,
});

const KCV_CATALOG = [
  { id: 9999, ma: "VD01772", ten: "Vũ Văn Cường (B)" },
  { id: 4584, ma: "VD01207", ten: "Vũ Văn Cường" },
  { id: 4613, ma: "VD02285", ten: "Nguyễn Tuấn Anh" },
];

function createNoiTruRecord(overrides = {}) {
  return {
    id: 582732,
    diaChi: "  Xã Nguyễn Văn Linh,\n Tỉnh Hưng Yên, Việt Nam  ",
    dsCdChinhId: [15353],
    dsCdKemTheoId: [15442],
    ngheNghiepId: 4213,
    noiLamViec: null,
    thoiGianVaoVien: "2026-11-21T10:20:15+07:00",
    thoiGianRaVien: null,
    vienChuyenDenId: null,
    ...overrides,
  };
}

function createTongKetRecord(overrides = {}) {
  return {
    id: 582732,
    dsCdChinhId: [15353],
    dsCdKemTheoId: [15442],
    thoiGianRaVien: null,
    vienChuyenDenId: 1264,
    vienChuyenDen: {
      id: 1264,
      ma: "25002",
      ten: "Bệnh viện Đa khoa khu vực Phú Thọ",
    },
    ...overrides,
  };
}

function createChuyenVienRecord(overrides = {}) {
  return {
    id: 47055,
    nbDotDieuTriId: 582732,
    soPhieu: "25733/2026/GCT",
    vienChuyenDenId: 1264,
    vienChuyenDen: {
      id: 1264,
      ten: "Bệnh viện Đa khoa khu vực Phú Thọ",
    },
    ...overrides,
  };
}

function createPhieuInPayload({
  includeP054 = true,
  signedP054 = false,
  includeP114 = true,
  p114HasXml = true,
} = {}) {
  const data = [
    {
      id: 901,
      ma: "P597",
      baoCaoId: 991,
      maBaoCao: "EMR_BA310",
      dsSoPhieu: [
        {
          baoCaoId: 991,
          maBaoCao: "EMR_BA310",
          maPhieu: "P597",
          soPhieu: "99999",
          trangThai: 10,
          lichSuKyId: 888888,
        },
      ],
    },
    {
      id: 902,
      ma: "P607",
      baoCaoId: 992,
      maBaoCao: "EMR_BA346",
      dsSoPhieu: [],
    },
  ];

  if (includeP114) {
    data.push({
      id: 55,
      ma: "P114",
      baoCaoId: 55,
      maBaoCao: "phieu_phau_thuat",
      dsSoPhieu: [
        {
          soPhieu: "PT-001",
          thoiGianThucHien: "2026-11-26T12:20:26+07:00",
          ten2: "[VD2.T] Tạo hình thân đốt sống bằng bơm cement sinh học qua cuống",
          ...(p114HasXml ? { dsDuongDan: ["ky/2026-11-26/p114.xml"] } : {}),
        },
      ],
    });
  }

  if (includeP054) {
    data.push({
      id: 140,
      ma: REFERRAL_FORM_CODE,
      baoCaoId: REFERRAL_REPORT_ID,
      maBaoCao: REFERRAL_REPORT_CODE,
      dsSoPhieu: [
        signedP054
          ? {
              baoCaoId: REFERRAL_REPORT_ID,
              maBaoCao: REFERRAL_REPORT_CODE,
              maPhieu: REFERRAL_FORM_CODE,
              soPhieu: "47055",
              trangThai: 10,
              lichSuKyId: 3236151,
              ten1: "Bệnh viện Đa khoa khu vực Phú Thọ",
              thoiGianThucHien: "2026-11-27T00:09:57+07:00",
              dsChuKy: [
                {
                  chuKySo: 1,
                  viTri: 1,
                  id: 3236151,
                  nguoiKyId: 4584,
                  quyenKyId: REFERRAL_SIGN_PERMISSION_ID,
                  tenNguoiKy: "Vũ Văn Cường",
                  trangThai: 10,
                },
              ],
            }
          : {
              baoCaoId: REFERRAL_REPORT_ID,
              maBaoCao: REFERRAL_REPORT_CODE,
              maPhieu: REFERRAL_FORM_CODE,
              soPhieu: "47055",
              trangThai: 0,
              lichSuKyId: null,
              ten1: "Bệnh viện Đa khoa khu vực Phú Thọ",
              thoiGianThucHien: "2026-11-27T00:09:57+07:00",
              dsChuKy: [],
            },
      ],
    });
  }

  return { code: 0, data };
}

describe("Referral Phase 02: Background Referral & Signing Service", () => {
  it("getReferralStatus reads patientAddress, empty/unsigned/signed states, and enforces auth & validation", async () => {
    // 1. INVALID_PATIENT_ID
    const badId = await getReferralStatus("invalid-id", {
      storage: createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN }),
    });
    assert.equal(badId.ok, false);
    assert.equal(badId.code, "INVALID_PATIENT_ID");

    // 2. NO_TOKEN (zero fetch calls)
    const noToken = await getReferralStatus("582732", {
      storage: createTrackedStorage(),
      fetchImpl: async () => {
        throw new Error("Should not fetch without token");
      },
    });
    assert.equal(noToken.ok, false);
    assert.equal(noToken.code, "NO_TOKEN");

    // 3. Expired JWT clears storage and returns UNAUTHORIZED
    const expiredStorage = createTrackedStorage({
      [STORAGE_KEYS.BEARER_TOKEN]: createFakeJwt({
        nhanVienId: 11152,
        exp: Math.floor(VALID_NOW_MS / 1000) - 30,
      }),
      [STORAGE_KEYS.TOKEN_CAPTURED_AT]: 123456,
    });
    const expiredRes = await getReferralStatus("582732", {
      storage: expiredStorage,
      nowMs: VALID_NOW_MS,
      fetchImpl: async () => {
        throw new Error("Should not fetch with expired JWT");
      },
    });
    assert.equal(expiredRes.ok, false);
    assert.equal(expiredRes.code, "UNAUTHORIZED");
    assert.deepEqual(await expiredStorage.get(null), {});

    // 4. Empty state (no existing referral, decoys only in phieu-in)
    const validStorage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });
    const emptyRes = await getReferralStatus("582732", {
      storage: validStorage,
      nowMs: VALID_NOW_MS,
      fetchImpl: async (url) => {
        if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/noi-tru/582732`) {
          return new Response(JSON.stringify({ code: 0, data: createNoiTruRecord() }), {
            status: 200,
          });
        }
        if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-chuyen-vien?nbDotDieuTriId=582732`) {
          return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
        }
        if (
          url ===
          `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/582732?${PHIEU_IN_QUERY}`
        ) {
          return new Response(
            JSON.stringify(createPhieuInPayload({ includeP054: false })),
            { status: 200 }
          );
        }
        return new Response("Not Found", { status: 404 });
      },
    });
    assert.equal(emptyRes.ok, true);
    assert.deepEqual(emptyRes.data, {
      patientId: "582732",
      patientAddress: "Xã Nguyễn Văn Linh, Tỉnh Hưng Yên, Việt Nam",
      hasExistingReferral: false,
      chuyenVienId: null,
      soPhieu: null,
      hospitalName: null,
      signed: false,
      trangThai: null,
      lichSuKyId: null,
      signerName: null,
      signerId: null,
    });

    // 5. Existing unsigned vs signed states
    for (const signedP054 of [false, true]) {
      const stateRes = await getReferralStatus("582732", {
        storage: validStorage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url) => {
          if (url.includes("/noi-tru/")) {
            return new Response(JSON.stringify({ code: 0, data: createNoiTruRecord() }), {
              status: 200,
            });
          }
          if (url.includes("/nb-chuyen-vien?")) {
            return new Response(
              JSON.stringify({ code: 0, data: [createChuyenVienRecord()] }),
              { status: 200 }
            );
          }
          return new Response(
            JSON.stringify(createPhieuInPayload({ includeP054: true, signedP054 })),
            { status: 200 }
          );
        },
      });
      assert.equal(stateRes.ok, true);
      assert.equal(stateRes.data.hasExistingReferral, true);
      assert.equal(stateRes.data.chuyenVienId, 47055);
      assert.equal(stateRes.data.soPhieu, "25733/2026/GCT");
      assert.equal(stateRes.data.hospitalName, "Bệnh viện Đa khoa khu vực Phú Thọ");
      assert.equal(stateRes.data.signed, signedP054);
      if (signedP054) {
        assert.equal(stateRes.data.trangThai, 10);
        assert.equal(stateRes.data.lichSuKyId, 3236151);
        assert.equal(stateRes.data.signerName, "Vũ Văn Cường");
        assert.equal(stateRes.data.signerId, 4584);
      } else {
        assert.equal(stateRes.data.trangThai, 0);
        assert.equal(stateRes.data.lichSuKyId, null);
      }
    }

    // 6. Parallel 401 prioritizes UNAUTHORIZED and clears token even if another request returned 500
    const authFailStorage = createTrackedStorage({
      [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN,
      [STORAGE_KEYS.TOKEN_CAPTURED_AT]: 777,
    });
    const parallelAuthErr = await getReferralStatus("582732", {
      storage: authFailStorage,
      nowMs: VALID_NOW_MS,
      fetchImpl: async (url) => {
        if (url.includes("/noi-tru/")) {
          return new Response("Server error", { status: 500 });
        }
        if (url.includes("/nb-chuyen-vien?")) {
          return new Response("Unauthorized", { status: 401 });
        }
        return new Response(JSON.stringify(createPhieuInPayload({ includeP054: false })), {
          status: 200,
        });
      },
    });
    assert.equal(parallelAuthErr.ok, false);
    assert.equal(parallelAuthErr.code, "UNAUTHORIZED");
    assert.deepEqual(await authFailStorage.get(null), {});
  });

  it("createAndSignReferral happy path: KCV 2202 check, P114 fallback, UTC+7 fallback timestamp, POST create, print, trinh-ky, and P054 post-check", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });
    const settingsStorage = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        templateCase: TEMPLATE_CASES.CO,
        doctorCode: "VD01207",
        doctorName: "Vũ Văn Cường",
      },
    });

    const requests = [];
    let isSignedOnServer = false;
    const expectedDetailUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`;

    const fetchImpl = async (url, options = {}) => {
      requests.push({
        method: options.method || "GET",
        url,
        headers: options.headers || {},
        body: options.body ? JSON.parse(options.body) : null,
      });

      if (
        url ===
        `${HIS_API_ORIGIN}/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=${REFERRAL_SIGN_PERMISSION_ID}`
      ) {
        return new Response(JSON.stringify({ code: 0, data: KCV_CATALOG }), { status: 200 });
      }
      if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/noi-tru/582732`) {
        return new Response(JSON.stringify({ code: 0, data: createNoiTruRecord() }), {
          status: 200,
        });
      }
      if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-chuyen-vien?nbDotDieuTriId=582732`) {
        return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
      }
      if (
        url ===
        `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/582732?${PHIEU_IN_QUERY}`
      ) {
        return new Response(
          JSON.stringify(
            createPhieuInPayload({ includeP054: isSignedOnServer, signedP054: isSignedOnServer })
          ),
          { status: 200 }
        );
      }
      if (url === `${HIS_API_ORIGIN}/api/his/v1/files/ky/2026-11-26/p114.xml`) {
        return new Response(
          `<root><duLieuKy><![CDATA[{"chanDoan":"Thoát vị đĩa đệm C5-C6","tenDichVu":"[VD2.T] Giải ép cổ trước"}]]></duLieuKy></root>`,
          { status: 200 }
        );
      }
      if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/tong-ket-ra-vien/582732`) {
        return new Response(
          JSON.stringify({ code: 0, data: createTongKetRecord({ thoiGianRaVien: null }) }),
          { status: 200 }
        );
      }
      if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-chuyen-vien` && options.method === "POST") {
        return new Response(
          JSON.stringify({ code: 0, data: createChuyenVienRecord() }),
          { status: 200 }
        );
      }
      if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-chuyen-vien/phieu-chuyen-vien/47055`) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              id: 29365502,
              baoCaoId: 7,
              soPhieu: "47055",
              file: {
                pdf: "bao-cao/2026-11-27/ref/emr_ba072.pdf",
              },
            },
          }),
          { status: 200 }
        );
      }
      if (url === `${HIS_API_ORIGIN}/api/his/v1/nv-lich-su-ky/trinh-ky` && options.method === "POST") {
        isSignedOnServer = true;
        return new Response(
          JSON.stringify({ code: 0, data: { id: 3236151, trangThai: 10 } }),
          { status: 200 }
        );
      }

      return new Response("Not Found", { status: 404 });
    };

    const result = await createAndSignReferral(
      "582732",
      {},
      {
        fetchImpl,
        storage,
        settingsStorage,
        nowMs: VALID_NOW_MS,
      }
    );

    assert.equal(result.ok, true);
    assert.equal(result.status, "created_and_signed");
    assert.equal(result.verified, true);
    // phieu-in is fetched once for the referral context (reused for the P114 lookup)
    // and once for the post-sign check — never a third time.
    assert.equal(requests.filter((r) => r.url.includes("/phieu-in/")).length, 2);
    assert.deepEqual(result.data, {
      patientId: "582732",
      patientAddress: "Xã Nguyễn Văn Linh, Tỉnh Hưng Yên, Việt Nam",
      hasExistingReferral: true,
      chuyenVienId: 47055,
      soPhieu: "25733/2026/GCT",
      hospitalName: "Bệnh viện Đa khoa khu vực Phú Thọ",
      pdfPath: "bao-cao/2026-11-27/ref/emr_ba072.pdf",
      signed: true,
      trangThai: 10,
      lichSuKyId: 3236151,
      signerName: "Vũ Văn Cường",
      signerId: 4584,
      assignedSigner: {
        id: 4584,
        ma: "VD01207",
        ten: "Vũ Văn Cường",
        display: "VD01207 - Vũ Văn Cường",
      },
    });
    assert.equal(JSON.stringify(result).includes(VALID_TOKEN), false);

    // Verify KCV check ran first and full POST -> print -> trinh-ky -> post-check executed
    assert.equal(
      requests[0].url,
      `${HIS_API_ORIGIN}/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=2202`
    );

    const postCreateReq = requests.find(
      (r) => r.method === "POST" && r.url.endsWith("/api/his/v1/nb-chuyen-vien")
    );
    assert.ok(postCreateReq);
    assert.equal(postCreateReq.headers.uri, expectedDetailUrl);
    assert.equal(postCreateReq.headers["Content-Type"], "application/json");
    assert.equal(postCreateReq.body.tinhTrangChuyenVien, "Ổn định");
    assert.equal(postCreateReq.body.thoiGianChuyenTuyen, "2026-11-27 00:30:05");
    assert.equal(postCreateReq.body.thoiGianRaVien, "2026-11-27T00:30:05+07:00");
    assert.equal(postCreateReq.body.dieuTriTuNgay1, "2026-11-21");
    assert.equal(postCreateReq.body.dieuTriDenNgay1, "2026-11-27");
    assert.ok(postCreateReq.body.dauHieuLamSang.includes("đỡ đau cổ"));

    const trinhKyReq = requests.find(
      (r) => r.method === "POST" && r.url.endsWith("/api/his/v1/nv-lich-su-ky/trinh-ky")
    );
    assert.ok(trinhKyReq);
    assert.equal(trinhKyReq.headers.uri, expectedDetailUrl);
    assert.equal(trinhKyReq.headers["Content-Type"], "application/json");
    assert.deepEqual(trinhKyReq.body, {
      baoCaoDaInId: 29365502,
      trinhKyVaiTroId: null,
      nguoiKyId: 4584,
    });
  });

  it("enforces idempotency & duplicate prevention for existing unsigned (signed_existing) and signed (already_signed) referrals", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });

    // 1. Existing unsigned referral: zero POST /nb-chuyen-vien, signs existing chuyenVienId -> signed_existing
    const unsignedCalls = [];
    let serverSigned = false;
    const signedExistingRes = await createAndSignReferral(
      "582732",
      {
        settings: { templateCase: "lung", doctorCode: "VD01207", doctorName: "Vũ Văn Cường" },
      },
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          unsignedCalls.push(`${method} ${new URL(url).pathname}`);

          if (url.includes("/dm-nhan-vien-quyen-ky/")) {
            return new Response(JSON.stringify({ code: 0, data: KCV_CATALOG }), { status: 200 });
          }
          if (url.includes("/noi-tru/")) {
            return new Response(JSON.stringify({ code: 0, data: createNoiTruRecord() }), {
              status: 200,
            });
          }
          if (url.includes("/nb-chuyen-vien?")) {
            return new Response(
              JSON.stringify({ code: 0, data: [createChuyenVienRecord()] }),
              { status: 200 }
            );
          }
          if (url.includes("/phieu-in/")) {
            return new Response(
              JSON.stringify(createPhieuInPayload({ includeP054: true, signedP054: serverSigned })),
              { status: 200 }
            );
          }
          if (url.includes("/phieu-chuyen-vien/47055")) {
            return new Response(
              JSON.stringify({
                code: 0,
                data: { id: 29365502, file: { pdf: "bao-cao/existing.pdf" } },
              }),
              { status: 200 }
            );
          }
          if (url.endsWith("/nv-lich-su-ky/trinh-ky") && method === "POST") {
            serverSigned = true;
            // Empty 200 OK body test
            return new Response("", { status: 200 });
          }
          throw new Error(`Unexpected call: ${method} ${url}`);
        },
      }
    );

    assert.equal(signedExistingRes.ok, true);
    assert.equal(signedExistingRes.status, "signed_existing");
    assert.equal(signedExistingRes.verified, true);
    assert.equal(signedExistingRes.data.chuyenVienId, 47055);
    assert.equal(signedExistingRes.data.soPhieu, "25733/2026/GCT");
    assert.equal(signedExistingRes.data.pdfPath, "bao-cao/existing.pdf");
    assert.equal(
      unsignedCalls.some((c) => c === "POST /api/his/v1/nb-chuyen-vien"),
      false
    );
    assert.equal(
      unsignedCalls.some((c) => c.includes("/tong-ket-ra-vien/")),
      false
    );

    // 2. Existing signed referral: zero POSTs and skips GET /phieu-chuyen-vien/{id} -> already_signed
    const alreadySignedCalls = [];
    const alreadySignedRes = await createAndSignReferral(
      "582732",
      {
        settings: { templateCase: "lung", doctorCode: "VD01207", doctorName: "Vũ Văn Cường" },
      },
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          alreadySignedCalls.push(`${method} ${new URL(url).pathname}`);

          if (url.includes("/dm-nhan-vien-quyen-ky/")) {
            return new Response(JSON.stringify({ code: 0, data: KCV_CATALOG }), { status: 200 });
          }
          if (url.includes("/noi-tru/")) {
            return new Response(JSON.stringify({ code: 0, data: createNoiTruRecord() }), {
              status: 200,
            });
          }
          if (url.includes("/nb-chuyen-vien?")) {
            return new Response(
              JSON.stringify({ code: 0, data: [createChuyenVienRecord()] }),
              { status: 200 }
            );
          }
          if (url.includes("/phieu-in/")) {
            return new Response(
              JSON.stringify(createPhieuInPayload({ includeP054: true, signedP054: true })),
              { status: 200 }
            );
          }
          throw new Error(`Should not make extra call when already signed: ${method} ${url}`);
        },
      }
    );

    assert.equal(alreadySignedRes.ok, true);
    assert.equal(alreadySignedRes.status, "already_signed");
    assert.equal(alreadySignedRes.data.soPhieu, "25733/2026/GCT");
    assert.equal(alreadySignedRes.data.signerName, "Vũ Văn Cường");
    assert.match(alreadySignedRes.message, /25733\/2026\/GCT/);
    assert.match(alreadySignedRes.message, /Vũ Văn Cường/);
    assert.equal(
      alreadySignedCalls.some((c) => c.startsWith("POST ")),
      false
    );
    assert.equal(
      alreadySignedCalls.some((c) => c.includes("/phieu-chuyen-vien/")),
      false
    );
  });

  it("enforces KCV guard, MISSING_TARGET_HOSPITAL, MISSING_DIAGNOSIS, concurrent inFlightMap lock, 401 eviction, HIS code!==0, TIMEOUT, and transient post-check failure", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });

    // 1. SIGNER_MISSING_KCV_PERMISSION (BM090 not in KCV 2202) -> aborts before ANY other endpoint
    const kcvGuardCalls = [];
    const missingKcv = await createAndSignReferral(
      "582732",
      { settings: { doctorCode: "BM090", doctorName: "Lê Văn Bình" } },
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          kcvGuardCalls.push(`${options.method || "GET"} ${new URL(url).pathname}`);
          return new Response(JSON.stringify({ code: 0, data: KCV_CATALOG }), { status: 200 });
        },
      }
    );
    assert.equal(missingKcv.ok, false);
    assert.equal(missingKcv.code, "SIGNER_MISSING_KCV_PERMISSION");
    assert.deepEqual(kcvGuardCalls, ["GET /api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien"]);

    // 2. MISSING_TARGET_HOSPITAL (vienChuyenDenId: null) -> aborts before POST /nb-chuyen-vien
    const missingHospCalls = [];
    const missingHospital = await createAndSignReferral(
      "582732",
      {
        surgeryData: { chanDoan: "Xẹp đốt sống T11" },
        settings: { doctorCode: "VD01207", doctorName: "Vũ Văn Cường" },
      },
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          missingHospCalls.push(`${options.method || "GET"} ${new URL(url).pathname}`);
          if (url.includes("/dm-nhan-vien-quyen-ky/")) {
            return new Response(JSON.stringify({ code: 0, data: KCV_CATALOG }), { status: 200 });
          }
          if (url.includes("/noi-tru/")) {
            return new Response(
              JSON.stringify({ code: 0, data: createNoiTruRecord({ vienChuyenDenId: null }) }),
              { status: 200 }
            );
          }
          if (url.includes("/nb-chuyen-vien?")) {
            return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
          }
          if (url.includes("/phieu-in/")) {
            return new Response(
              JSON.stringify(createPhieuInPayload({ includeP054: false })),
              { status: 200 }
            );
          }
          if (url.includes("/tong-ket-ra-vien/")) {
            return new Response(
              JSON.stringify({ code: 0, data: createTongKetRecord({ vienChuyenDenId: null }) }),
              { status: 200 }
            );
          }
          throw new Error(`Unexpected call: ${url}`);
        },
      }
    );
    assert.equal(missingHospital.ok, false);
    assert.equal(missingHospital.code, "MISSING_TARGET_HOSPITAL");
    assert.equal(missingHospital.patientAddress, "Xã Nguyễn Văn Linh, Tỉnh Hưng Yên, Việt Nam");
    assert.equal(
      missingHospCalls.some((c) => c.startsWith("POST ")),
      false
    );

    // 3. MISSING_DIAGNOSIS (unsigned P114 XML) -> aborts before POST /nb-chuyen-vien
    const missingDiagCalls = [];
    const missingDiag = await createAndSignReferral(
      "582732",
      { settings: { doctorCode: "VD01207", doctorName: "Vũ Văn Cường" } },
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          missingDiagCalls.push(`${options.method || "GET"} ${new URL(url).pathname}`);
          if (url.includes("/dm-nhan-vien-quyen-ky/")) {
            return new Response(JSON.stringify({ code: 0, data: KCV_CATALOG }), { status: 200 });
          }
          if (url.includes("/noi-tru/")) {
            return new Response(JSON.stringify({ code: 0, data: createNoiTruRecord() }), {
              status: 200,
            });
          }
          if (url.includes("/nb-chuyen-vien?")) {
            return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
          }
          if (url.includes("/phieu-in/")) {
            return new Response(
              JSON.stringify(createPhieuInPayload({ includeP054: false, p114HasXml: false })),
              { status: 200 }
            );
          }
          if (url.includes("/tong-ket-ra-vien/")) {
            return new Response(JSON.stringify({ code: 0, data: createTongKetRecord() }), {
              status: 200,
            });
          }
          throw new Error(`Unexpected call: ${url}`);
        },
      }
    );
    assert.equal(missingDiag.ok, false);
    assert.equal(missingDiag.code, "MISSING_DIAGNOSIS");
    assert.equal(
      missingDiagCalls.some((c) => c.startsWith("POST ")),
      false
    );

    // 4. Concurrent inFlightMap deduplication -> only 1 POST /nb-chuyen-vien & 1 POST /trinh-ky
    const inFlightMap = new Map();
    let releaseKcv;
    const kcvGate = new Promise((resolve) => {
      releaseKcv = resolve;
    });
    let createPosts = 0;
    let trinhKyPosts = 0;
    let isSigned = false;

    const slowFetch = async (url, options = {}) => {
      if (url.includes("/dm-nhan-vien-quyen-ky/")) {
        await kcvGate;
        return new Response(JSON.stringify({ code: 0, data: KCV_CATALOG }), { status: 200 });
      }
      if (url.includes("/noi-tru/")) {
        return new Response(JSON.stringify({ code: 0, data: createNoiTruRecord() }), {
          status: 200,
        });
      }
      if (url.includes("/nb-chuyen-vien?")) {
        return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
      }
      if (url.includes("/phieu-in/")) {
        return new Response(
          JSON.stringify(createPhieuInPayload({ includeP054: isSigned, signedP054: isSigned })),
          { status: 200 }
        );
      }
      if (url.includes("/tong-ket-ra-vien/")) {
        return new Response(JSON.stringify({ code: 0, data: createTongKetRecord() }), {
          status: 200,
        });
      }
      if (url.endsWith("/nb-chuyen-vien") && options.method === "POST") {
        createPosts += 1;
        return new Response(JSON.stringify({ code: 0, data: createChuyenVienRecord() }), {
          status: 200,
        });
      }
      if (url.includes("/phieu-chuyen-vien/")) {
        return new Response(
          JSON.stringify({ code: 0, data: { id: 29365502, file: { pdf: "a.pdf" } } }),
          { status: 200 }
        );
      }
      if (url.endsWith("/trinh-ky") && options.method === "POST") {
        trinhKyPosts += 1;
        isSigned = true;
        return new Response("", { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const p1 = createAndSignReferral(
      "582732",
      {
        surgeryData: { chanDoan: "Xẹp đốt sống T11" },
        settings: { doctorCode: "VD01207", doctorName: "Vũ Văn Cường" },
      },
      { storage, nowMs: VALID_NOW_MS, fetchImpl: slowFetch, inFlightMap }
    );
    const p2 = createAndSignReferral(
      "582732",
      {
        surgeryData: { chanDoan: "Xẹp đốt sống T11" },
        settings: { doctorCode: "VD01207", doctorName: "Vũ Văn Cường" },
      },
      { storage, nowMs: VALID_NOW_MS, fetchImpl: slowFetch, inFlightMap }
    );
    assert.equal(p1, p2);
    assert.equal(inFlightMap.size, 1);

    releaseKcv();
    const [resA, resB] = await Promise.all([p1, p2]);
    assert.deepEqual(resA, resB);
    assert.equal(resA.ok, true);
    assert.equal(createPosts, 1);
    assert.equal(trinhKyPosts, 1);
    assert.equal(inFlightMap.size, 0);

    // Cleanup on rejection/error allows subsequent retry
    const failedTry = await createAndSignReferral(
      "582732",
      { settings: { doctorCode: "VD01207" } },
      {
        storage,
        nowMs: VALID_NOW_MS,
        inFlightMap,
        fetchImpl: async () => {
          throw new Error("Socket hang up");
        },
      }
    );
    assert.equal(failedTry.ok, false);
    assert.equal(failedTry.code, "FETCH_ERROR");
    assert.equal(inFlightMap.size, 0);

    // 5. HTTP 401 eviction
    const authStorage = createTrackedStorage({
      [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN,
      [STORAGE_KEYS.TOKEN_CAPTURED_AT]: 888,
    });
    const authErr = await createAndSignReferral(
      "582732",
      {},
      {
        storage: authStorage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async () => new Response("Unauthorized", { status: 401 }),
      }
    );
    assert.equal(authErr.ok, false);
    assert.equal(authErr.code, "UNAUTHORIZED");
    assert.deepEqual(await authStorage.get(null), {});

    // 6. HIS code !== 0 on POST trinh-ky uses referral defaultPermissionMessage when message is empty,
    //    while requestHisApi default remains QK003 when defaultPermissionMessage is omitted.
    const qk003Default = await requestHisApi({
      storage,
      url: `${HIS_API_ORIGIN}/api/his/v1/nv-lich-su-ky/trinh-ky`,
      method: "POST",
      fetchImpl: async () => new Response(JSON.stringify({ code: 403, message: "" }), { status: 200 }),
    });
    assert.equal(qk003Default.code, "SIGNING_PERMISSION_DENIED");
    assert.match(qk003Default.message, /QK003/);

    const kcvDenied = await createAndSignReferral(
      "582732",
      { settings: { doctorCode: "VD01207", doctorName: "Vũ Văn Cường" } },
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          if (url.includes("/dm-nhan-vien-quyen-ky/")) {
            return new Response(JSON.stringify({ code: 0, data: KCV_CATALOG }), { status: 200 });
          }
          if (url.includes("/noi-tru/")) {
            return new Response(JSON.stringify({ code: 0, data: createNoiTruRecord() }), {
              status: 200,
            });
          }
          if (url.includes("/nb-chuyen-vien?")) {
            return new Response(
              JSON.stringify({ code: 0, data: [createChuyenVienRecord()] }),
              { status: 200 }
            );
          }
          if (url.includes("/phieu-in/")) {
            return new Response(
              JSON.stringify(createPhieuInPayload({ includeP054: true, signedP054: false })),
              { status: 200 }
            );
          }
          if (url.includes("/phieu-chuyen-vien/")) {
            return new Response(JSON.stringify({ code: 0, data: { id: 29365502 } }), {
              status: 200,
            });
          }
          if (url.endsWith("/trinh-ky") && options.method === "POST") {
            return new Response(JSON.stringify({ code: 403, message: "" }), { status: 200 });
          }
          return new Response("Not Found", { status: 404 });
        },
      }
    );
    assert.equal(kcvDenied.ok, false);
    assert.equal(kcvDenied.code, "SIGNING_PERMISSION_DENIED");
    assert.match(kcvDenied.message, /KCV/);
    assert.equal(kcvDenied.message.includes("QK003"), false);

    // 7. AbortController TIMEOUT
    const timeoutErr = await createAndSignReferral(
      "582732",
      {},
      {
        storage,
        nowMs: VALID_NOW_MS,
        timeoutMs: 15,
        fetchImpl: (_url, { signal }) =>
          new Promise((_, reject) => {
            signal.addEventListener(
              "abort",
              () => {
                const err = new Error("Aborted");
                err.name = "AbortError";
                reject(err);
              },
              { once: true }
            );
          }),
      }
    );
    assert.equal(timeoutErr.ok, false);
    assert.equal(timeoutErr.code, "TIMEOUT");

    // 8. Transient post-check failure (502 on Step 6 after trinh-ky succeeded -> verified: false)
    let phieuInCalls = 0;
    const transientPostCheck = await createAndSignReferral(
      "582732",
      {
        surgeryData: { chanDoan: "Xẹp đốt sống T11" },
        settings: { doctorCode: "VD01207", doctorName: "Vũ Văn Cường" },
      },
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          if (url.includes("/dm-nhan-vien-quyen-ky/")) {
            return new Response(JSON.stringify({ code: 0, data: KCV_CATALOG }), { status: 200 });
          }
          if (url.includes("/noi-tru/")) {
            return new Response(JSON.stringify({ code: 0, data: createNoiTruRecord() }), {
              status: 200,
            });
          }
          if (url.includes("/nb-chuyen-vien?")) {
            return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
          }
          if (url.includes("/phieu-in/")) {
            phieuInCalls += 1;
            if (phieuInCalls === 1) {
              return new Response(
                JSON.stringify(createPhieuInPayload({ includeP054: false })),
                { status: 200 }
              );
            }
            return new Response("Bad Gateway", { status: 502 });
          }
          if (url.includes("/tong-ket-ra-vien/")) {
            return new Response(JSON.stringify({ code: 0, data: createTongKetRecord() }), {
              status: 200,
            });
          }
          if (url.endsWith("/nb-chuyen-vien") && options.method === "POST") {
            return new Response(JSON.stringify({ code: 0, data: createChuyenVienRecord() }), {
              status: 200,
            });
          }
          if (url.includes("/phieu-chuyen-vien/")) {
            return new Response(
              JSON.stringify({ code: 0, data: { id: 29365502, file: { pdf: "ok.pdf" } } }),
              { status: 200 }
            );
          }
          if (url.endsWith("/trinh-ky") && options.method === "POST") {
            return new Response("", { status: 200 });
          }
          return new Response("Not Found", { status: 404 });
        },
      }
    );
    assert.equal(transientPostCheck.ok, true);
    assert.equal(transientPostCheck.status, "created_and_signed");
    assert.equal(transientPostCheck.verified, false);
    assert.equal(transientPostCheck.data.signed, true);
    assert.equal(transientPostCheck.data.trangThai, 10);
    assert.equal(transientPostCheck.data.signerName, "Vũ Văn Cường");
    assert.equal(transientPostCheck.data.signerId, 4584);
  });

  it("createMessageHandler routes GET_REFERRAL_STATUS, CREATE_AND_SIGN_REFERRAL with referralInFlightMap, and rejects FORBIDDEN senders", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });
    const referralInFlightMap = new Map();
    const coverSheetInFlightMap = new Map();

    let createCalls = 0;
    let signCalls = 0;
    let isSigned = false;

    const handler = createMessageHandler({
      storage,
      runtimeId: "ext-referral",
      nowMs: VALID_NOW_MS,
      referralInFlightMap,
      inFlightMap: coverSheetInFlightMap,
      fetchImpl: async (url, options = {}) => {
        if (url.includes("/dm-nhan-vien-quyen-ky/")) {
          return new Response(JSON.stringify({ code: 0, data: KCV_CATALOG }), { status: 200 });
        }
        if (url.includes("/noi-tru/")) {
          return new Response(JSON.stringify({ code: 0, data: createNoiTruRecord() }), {
            status: 200,
          });
        }
        if (url.includes("/nb-chuyen-vien?")) {
          return new Response(
            JSON.stringify({ code: 0, data: isSigned ? [createChuyenVienRecord()] : [] }),
            { status: 200 }
          );
        }
        if (url.includes("/phieu-in/")) {
          return new Response(
            JSON.stringify(createPhieuInPayload({ includeP054: isSigned, signedP054: isSigned })),
            { status: 200 }
          );
        }
        if (url.includes("/tong-ket-ra-vien/")) {
          return new Response(JSON.stringify({ code: 0, data: createTongKetRecord() }), {
            status: 200,
          });
        }
        if (url.endsWith("/nb-chuyen-vien") && options.method === "POST") {
          createCalls += 1;
          return new Response(JSON.stringify({ code: 0, data: createChuyenVienRecord() }), {
            status: 200,
          });
        }
        if (url.includes("/phieu-chuyen-vien/")) {
          return new Response(
            JSON.stringify({ code: 0, data: { id: 29365502, file: { pdf: "r.pdf" } } }),
            { status: 200 }
          );
        }
        if (url.endsWith("/trinh-ky") && options.method === "POST") {
          signCalls += 1;
          isSigned = true;
          return new Response("", { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    // 1. FORBIDDEN sender
    const forbiddenResponses = [];
    const keepOpenBad = handler(
      { type: MESSAGE_TYPES.GET_REFERRAL_STATUS, nbDotDieuTriId: "582732" },
      { origin: "https://evil.invalid" },
      (res) => forbiddenResponses.push(res)
    );
    assert.equal(keepOpenBad, false);
    assert.equal(forbiddenResponses[0].code, "FORBIDDEN");

    // 2. GET_REFERRAL_STATUS from HIS_WEB_ORIGIN
    const statusRes = await new Promise((resolve) => {
      const keepOpen = handler(
        { type: MESSAGE_TYPES.GET_REFERRAL_STATUS, nbDotDieuTriId: "582732" },
        { origin: HIS_WEB_ORIGIN },
        resolve
      );
      assert.equal(keepOpen, true);
    });
    assert.equal(statusRes.ok, true);
    assert.equal(statusRes.data.patientAddress, "Xã Nguyễn Văn Linh, Tỉnh Hưng Yên, Việt Nam");
    assert.equal(statusRes.data.hasExistingReferral, false);

    // 3. Concurrent CREATE_AND_SIGN_REFERRAL via message handler deduplicates on referralInFlightMap
    //    without colliding with coverSheetInFlightMap
    coverSheetInFlightMap.set("582732", Promise.resolve({ sentinel: "cover-sheet" }));

    const [res1, res2] = await Promise.all([
      new Promise((resolve) => {
        const keepOpen = handler(
          {
            type: MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL,
            nbDotDieuTriId: "582732",
            templateCase: TEMPLATE_CASES.LUNG,
            surgeryData: { chanDoan: "Xẹp đốt sống T11, T7, T8/ loãng xương" },
            settings: { doctorCode: "VD01207", doctorName: "Vũ Văn Cường" },
          },
          { id: "ext-referral" },
          resolve
        );
        assert.equal(keepOpen, true);
      }),
      new Promise((resolve) => {
        const keepOpen = handler(
          {
            type: MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL,
            nbDotDieuTriId: "582732",
            templateCase: TEMPLATE_CASES.LUNG,
            surgeryData: { chanDoan: "Xẹp đốt sống T11, T7, T8/ loãng xương" },
            settings: { doctorCode: "VD01207", doctorName: "Vũ Văn Cường" },
          },
          { origin: HIS_WEB_ORIGIN },
          resolve
        );
        assert.equal(keepOpen, true);
      }),
    ]);

    assert.equal(res1.ok, true);
    assert.equal(res1.status, "created_and_signed");
    assert.deepEqual(res1, res2);
    assert.equal(createCalls, 1);
    assert.equal(signCalls, 1);
    assert.equal(referralInFlightMap.size, 0);
    assert.equal(coverSheetInFlightMap.size, 1);
  });
});
