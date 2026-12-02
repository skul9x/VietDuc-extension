import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  DISCHARGE_MODES,
  FOUR_FORM_PHIEU_IN_QUERY,
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  LOGIN_SIGN_PERMISSION_ID,
  MESSAGE_TYPES,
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
  signReferralFourForms,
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

const LOGIN_PERM_CATALOG = [
  { id: 11152, ma: "BM090", ten: "Lê Văn Bình" },
  { id: 4584, ma: "VD01207", ten: "Vũ Văn Cường" },
];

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
  includeGroup1 = false,
  signedGroup1 = false,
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

  if (includeGroup1) {
    data.push(
      {
        id: 155,
        ma: "P036",
        baoCaoId: 128,
        maBaoCao: "EMR_BA070",
        dsSoPhieu: [
          {
            baoCaoId: 128,
            maBaoCao: "EMR_BA070",
            maPhieu: "P036",
            soPhieu: "582732",
            trangThai: signedGroup1 ? 10 : 0,
            lichSuKyId: signedGroup1 ? 330001 : null,
            dsChuKy: signedGroup1
              ? [{ chuKySo: 1, viTri: 1, id: 330001, nguoiKyId: 11152, tenNguoiKy: "Lê Văn Bình", trangThai: 10 }]
              : [],
          },
        ],
      },
      {
        id: 130,
        ma: "P060",
        baoCaoId: 130,
        maBaoCao: "giay_chung_nhan_phau_thuat",
        dsSoPhieu: [
          {
            baoCaoId: 130,
            maBaoCao: "giay_chung_nhan_phau_thuat",
            maPhieu: "P060",
            soPhieu: "20077517",
            trangThai: signedGroup1 ? 10 : 0,
            lichSuKyId: signedGroup1 ? 330002 : null,
            dsChuKy: signedGroup1
              ? [{ chuKySo: 1, viTri: 1, id: 330002, nguoiKyId: 11152, tenNguoiKy: "Lê Văn Bình", trangThai: 10 }]
              : [],
          },
        ],
      },
      {
        id: 148,
        ma: "P1324",
        baoCaoId: 53,
        maBaoCao: "EMR_BA125",
        dsSoPhieu: [
          {
            baoCaoId: 53,
            maBaoCao: "EMR_BA125",
            maPhieu: "P1324",
            soPhieu: "582732",
            trangThai: signedGroup1 ? 10 : 0,
            lichSuKyId: signedGroup1 ? 330003 : null,
            dsChuKy: signedGroup1
              ? [{ chuKySo: 1, viTri: 1, id: 330003, nguoiKyId: 11152, tenNguoiKy: "Lê Văn Bình", trangThai: 10 }]
              : [],
          },
        ],
      }
    );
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
          `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/582732?${FOUR_FORM_PHIEU_IN_QUERY}`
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
    assert.equal(emptyRes.data.patientId, "582732");
    assert.equal(emptyRes.data.patientAddress, "Xã Nguyễn Văn Linh, Tỉnh Hưng Yên, Việt Nam");
    assert.equal(emptyRes.data.hasExistingReferral, false);
    assert.equal(emptyRes.data.chuyenVienId, null);
    assert.equal(emptyRes.data.soPhieu, null);
    assert.equal(emptyRes.data.hospitalName, null);
    assert.equal(emptyRes.data.signed, false);
    assert.equal(emptyRes.data.trangThai, null);
    assert.equal(emptyRes.data.lichSuKyId, null);
    assert.equal(emptyRes.data.signerName, null);
    assert.equal(emptyRes.data.signerId, null);
    assert.equal(emptyRes.data.signedFormsCount, 0);
    assert.equal(emptyRes.data.existingFormsCount, 0);
    assert.equal(emptyRes.data.allFourSigned, false);
    assert.equal(emptyRes.data.forms.P036.exists, false);
    assert.equal(emptyRes.data.forms.P060.exists, false);
    assert.equal(emptyRes.data.forms.P1324.exists, false);
    assert.equal(emptyRes.data.forms.P054.exists, false);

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

  it("signReferralFourForms happy path: dsQuyenKyId=3 for Group 1, dsQuyenKyId=2202 before P054, render, trinh-ky, and 4/4 post-check", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });
    const settingsStorage = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        templateCase: TEMPLATE_CASES.CO,
        doctorCode: "VD01207",
        doctorName: "Vũ Văn Cường",
      },
    });

    const requests = [];
    let isGroup1Signed = false;
    let isP054Signed = false;
    const expectedDetailUrl = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/582732`;

    const fetchImpl = async (url, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : null;
      requests.push({
        method: options.method || "GET",
        url,
        headers: options.headers || {},
        body,
      });

      if (
        url ===
        `${HIS_API_ORIGIN}/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`
      ) {
        return new Response(JSON.stringify({ code: 0, data: LOGIN_PERM_CATALOG }), { status: 200 });
      }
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
        return new Response(JSON.stringify({ code: 0, data: [createChuyenVienRecord()] }), { status: 200 });
      }
      if (
        url ===
        `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/582732?${FOUR_FORM_PHIEU_IN_QUERY}`
      ) {
        return new Response(
          JSON.stringify(
            createPhieuInPayload({
              includeGroup1: true,
              signedGroup1: isGroup1Signed,
              includeP054: true,
              signedP054: isP054Signed,
            })
          ),
          { status: 200 }
        );
      }
      if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-ra-vien/582732`) {
        return new Response(JSON.stringify({ code: 0, data: { id: 29871410, baoCaoId: 128 } }), { status: 200 });
      }
      if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dv-cdha-tdcn-pt-tt/pt-tt/giay-chung-nhan-pt-tt?nbDotDieuTriId=582732&soPhieu=20077517`) {
        return new Response(JSON.stringify({ code: 0, data: [{ id: 29871413, baoCaoId: 130 }] }), { status: 200 });
      }
      if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-hen-kham/582732`) {
        return new Response(JSON.stringify({ code: 0, data: { id: 29871334, baoCaoId: 53 } }), { status: 200 });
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
        if (body?.baoCaoDaInId === 29871334) isGroup1Signed = true;
        if (body?.baoCaoDaInId === 29365502) isP054Signed = true;
        return new Response(
          JSON.stringify({ code: 0, data: { id: 3236151, trangThai: 10 } }),
          { status: 200 }
        );
      }

      return new Response("Not Found", { status: 404 });
    };

    const result = await signReferralFourForms(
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
    assert.equal(result.status, "signed_all");
    assert.equal(result.verified, true);
    assert.equal(result.data.allFourSigned, true);
    assert.equal(result.data.signedFormsCount, 4);
    assert.equal(result.data.chuyenVienId, 47055);
    assert.equal(result.data.soPhieu, "25733/2026/GCT");
    assert.equal(result.data.signerName, "Vũ Văn Cường");
    assert.equal(result.data.assignedDirectorSigner.ma, "VD01207");
    assert.equal(JSON.stringify(result).includes(VALID_TOKEN), false);
    assert.equal(requests.some((r) => r.method === "POST" && r.url.endsWith("/nb-chuyen-vien")), false);

    const perm3Idx = requests.findIndex((r) => r.url.includes("dsQuyenKyId=3"));
    const perm2202Idx = requests.findIndex((r) => r.url.includes("dsQuyenKyId=2202"));
    assert.ok(perm3Idx >= 0 && perm2202Idx > perm3Idx);

    const trinhKyReqs = requests.filter(
      (r) => r.method === "POST" && r.url.endsWith("/api/his/v1/nv-lich-su-ky/trinh-ky")
    );
    assert.equal(trinhKyReqs.length, 4);
    assert.ok(trinhKyReqs.every((r) => r.headers.uri === expectedDetailUrl));
    assert.deepEqual(
      trinhKyReqs.map((r) => r.body),
      [
        { baoCaoDaInId: 29871410, trinhKyVaiTroId: null, nguoiKyId: 11152 },
        { baoCaoDaInId: 29871413, trinhKyVaiTroId: null, nguoiKyId: 11152 },
        { baoCaoDaInId: 29871334, trinhKyVaiTroId: null, nguoiKyId: 11152 },
        { baoCaoDaInId: 29365502, trinhKyVaiTroId: null, nguoiKyId: 4584 },
      ]
    );
  });

  it("enforces idempotency & zero POST /nb-chuyen-vien for existing unsigned P054 and already_signed 4/4", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });

    // 1. Group 1 already signed, P054 unsigned -> skips Group 1 & dsQuyenKyId=3, signs only P054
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

          if (url.includes("dsQuyenKyId=2202")) {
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
              JSON.stringify(
                createPhieuInPayload({
                  includeGroup1: true,
                  signedGroup1: true,
                  includeP054: true,
                  signedP054: serverSigned,
                })
              ),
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
    assert.equal(signedExistingRes.status, "signed_all");
    assert.equal(signedExistingRes.verified, true);
    assert.equal(signedExistingRes.data.allFourSigned, true);
    assert.equal(signedExistingRes.data.chuyenVienId, 47055);
    assert.equal(signedExistingRes.data.soPhieu, "25733/2026/GCT");
    assert.equal(
      unsignedCalls.some((c) => c === "POST /api/his/v1/nb-chuyen-vien"),
      false
    );
    assert.equal(
      unsignedCalls.filter((c) => c === "POST /api/his/v1/nv-lich-su-ky/trinh-ky").length,
      1
    );

    // 2. All 4 forms already signed -> already_signed with zero POSTs and zero print renders
    const alreadySignedCalls = [];
    const alreadySignedRes = await signReferralFourForms(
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
              JSON.stringify(
                createPhieuInPayload({
                  includeGroup1: true,
                  signedGroup1: true,
                  includeP054: true,
                  signedP054: true,
                })
              ),
              { status: 200 }
            );
          }
          throw new Error(`Should not make extra call when already signed: ${method} ${url}`);
        },
      }
    );

    assert.equal(alreadySignedRes.ok, true);
    assert.equal(alreadySignedRes.status, "already_signed");
    assert.equal(alreadySignedRes.data.allFourSigned, true);
    assert.equal(alreadySignedRes.data.soPhieu, "25733/2026/GCT");
    assert.equal(alreadySignedRes.data.signerName, "Vũ Văn Cường");
    assert.equal(
      alreadySignedCalls.some((c) => c.startsWith("POST ")),
      false
    );
    assert.equal(
      alreadySignedCalls.some((c) => c.includes("/phieu-chuyen-vien/")),
      false
    );
  });

  it("enforces KCV guard, REFERRAL_NOT_CREATED, concurrent inFlightMap lock, 401 eviction, HIS code!==0, TIMEOUT, and transient post-check failure", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });

    // 1. SIGNER_MISSING_KCV_PERMISSION (BM090 not in KCV 2202) -> aborts before P054 trinh-ky
    const kcvGuardCalls = [];
    const missingKcv = await signReferralFourForms(
      "582732",
      { settings: { doctorCode: "BM090", doctorName: "Lê Văn Bình" } },
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          kcvGuardCalls.push(`${options.method || "GET"} ${new URL(url).pathname}`);
          if (url.includes("dsQuyenKyId=2202")) {
            return new Response(JSON.stringify({ code: 0, data: KCV_CATALOG }), { status: 200 });
          }
          if (url.includes("/noi-tru/")) {
            return new Response(JSON.stringify({ code: 0, data: createNoiTruRecord() }), { status: 200 });
          }
          if (url.includes("/nb-chuyen-vien?")) {
            return new Response(JSON.stringify({ code: 0, data: [createChuyenVienRecord()] }), { status: 200 });
          }
          if (url.includes("/phieu-in/")) {
            return new Response(
              JSON.stringify(createPhieuInPayload({ includeGroup1: true, signedGroup1: true, includeP054: true, signedP054: false })),
              { status: 200 }
            );
          }
          throw new Error(`Unexpected call: ${url}`);
        },
      }
    );
    assert.equal(missingKcv.ok, false);
    assert.equal(missingKcv.code, "SIGNER_MISSING_KCV_PERMISSION");
    assert.equal(missingKcv.failedForm, REFERRAL_FORM_CODE);
    assert.equal(kcvGuardCalls.some((c) => c.startsWith("POST ")), false);

    // 2. REFERRAL_NOT_CREATED when nb-chuyen-vien returns [] -> 0 POST /nb-chuyen-vien
    const notCreatedCalls = [];
    const notCreated = await signReferralFourForms(
      "582732",
      { settings: { doctorCode: "VD01207", doctorName: "Vũ Văn Cường" } },
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          notCreatedCalls.push(`${options.method || "GET"} ${new URL(url).pathname}`);
          if (url.includes("/noi-tru/")) {
            return new Response(JSON.stringify({ code: 0, data: createNoiTruRecord() }), { status: 200 });
          }
          if (url.includes("/nb-chuyen-vien?")) {
            return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
          }
          if (url.includes("/phieu-in/")) {
            return new Response(
              JSON.stringify(createPhieuInPayload({ includeGroup1: true, signedGroup1: true, includeP054: false })),
              { status: 200 }
            );
          }
          throw new Error(`Unexpected call: ${url}`);
        },
      }
    );
    assert.equal(notCreated.ok, false);
    assert.equal(notCreated.code, "REFERRAL_NOT_CREATED");
    assert.equal(notCreated.failedForm, REFERRAL_FORM_CODE);
    assert.equal(notCreated.data.patientAddress, "Xã Nguyễn Văn Linh, Tỉnh Hưng Yên, Việt Nam");
    assert.equal(notCreatedCalls.some((c) => c.startsWith("POST ")), false);

    // 3. Concurrent inFlightMap deduplication -> only 1 POST /trinh-ky
    const inFlightMap = new Map();
    let releaseKcv;
    const kcvGate = new Promise((resolve) => {
      releaseKcv = resolve;
    });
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
        return new Response(JSON.stringify({ code: 0, data: [createChuyenVienRecord()] }), { status: 200 });
      }
      if (url.includes("/phieu-in/")) {
        return new Response(
          JSON.stringify(createPhieuInPayload({ includeGroup1: true, signedGroup1: true, includeP054: true, signedP054: isSigned })),
          { status: 200 }
        );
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

    const p1 = signReferralFourForms(
      "582732",
      {
        settings: { doctorCode: "VD01207", doctorName: "Vũ Văn Cường" },
      },
      { storage, nowMs: VALID_NOW_MS, fetchImpl: slowFetch, inFlightMap }
    );
    const p2 = signReferralFourForms(
      "582732",
      {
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
    assert.equal(trinhKyPosts, 1);
    assert.equal(inFlightMap.size, 0);

    // Cleanup on rejection/error allows subsequent retry
    const failedTry = await signReferralFourForms(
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

    // 4. HTTP 401 eviction
    const authStorage = createTrackedStorage({
      [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN,
      [STORAGE_KEYS.TOKEN_CAPTURED_AT]: 888,
    });
    const authErr = await signReferralFourForms(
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

    // 5. HIS code !== 0 on POST trinh-ky uses referral defaultPermissionMessage when message is empty,
    //    while requestHisApi default remains QK003 when defaultPermissionMessage is omitted.
    const qk003Default = await requestHisApi({
      storage,
      url: `${HIS_API_ORIGIN}/api/his/v1/nv-lich-su-ky/trinh-ky`,
      method: "POST",
      fetchImpl: async () => new Response(JSON.stringify({ code: 403, message: "" }), { status: 200 }),
    });
    assert.equal(qk003Default.code, "SIGNING_PERMISSION_DENIED");
    assert.match(qk003Default.message, /QK003/);

    const kcvDenied = await signReferralFourForms(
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
              JSON.stringify(createPhieuInPayload({ includeGroup1: true, signedGroup1: true, includeP054: true, signedP054: false })),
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

    // 6. AbortController TIMEOUT
    const timeoutErr = await signReferralFourForms(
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

    // 7. Transient post-check failure (502 after trinh-ky succeeded -> verified: false)
    let phieuInCalls = 0;
    const transientPostCheck = await signReferralFourForms(
      "582732",
      {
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
            return new Response(JSON.stringify({ code: 0, data: [createChuyenVienRecord()] }), { status: 200 });
          }
          if (url.includes("/phieu-in/")) {
            phieuInCalls += 1;
            if (phieuInCalls === 1) {
              return new Response(
                JSON.stringify(createPhieuInPayload({ includeGroup1: true, signedGroup1: true, includeP054: true, signedP054: false })),
                { status: 200 }
              );
            }
            return new Response("Bad Gateway", { status: 502 });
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
    assert.equal(transientPostCheck.status, "signed_all");
    assert.equal(transientPostCheck.verified, false);
    assert.equal(transientPostCheck.data.signed, true);
    assert.equal(transientPostCheck.data.signerName, "Vũ Văn Cường");
  });

  it("createMessageHandler routes GET_REFERRAL_STATUS, SIGN_REFERRAL_FOUR_FORMS / CREATE_AND_SIGN_REFERRAL with referralInFlightMap, and rejects FORBIDDEN senders", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });
    const referralInFlightMap = new Map();
    const coverSheetInFlightMap = new Map();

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
            JSON.stringify({ code: 0, data: [createChuyenVienRecord()] }),
            { status: 200 }
          );
        }
        if (url.includes("/phieu-in/")) {
          return new Response(
            JSON.stringify(createPhieuInPayload({ includeGroup1: true, signedGroup1: true, includeP054: true, signedP054: isSigned })),
            { status: 200 }
          );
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
    assert.equal(statusRes.data.hasExistingReferral, true);

    // 3. Concurrent SIGN_REFERRAL_FOUR_FORMS & CREATE_AND_SIGN_REFERRAL alias deduplicate on referralInFlightMap
    coverSheetInFlightMap.set("582732", Promise.resolve({ sentinel: "cover-sheet" }));

    const [res1, res2] = await Promise.all([
      new Promise((resolve) => {
        const keepOpen = handler(
          {
            type: MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS,
            nbDotDieuTriId: "582732",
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
            settings: { doctorCode: "VD01207", doctorName: "Vũ Văn Cường" },
          },
          { origin: HIS_WEB_ORIGIN },
          resolve
        );
        assert.equal(keepOpen, true);
      }),
    ]);

    assert.equal(res1.ok, true);
    assert.equal(res1.status, "signed_all");
    assert.deepEqual(res1, res2);
    assert.equal(signCalls, 1);
    assert.equal(referralInFlightMap.size, 0);
    assert.equal(coverSheetInFlightMap.size, 1);
  });
});
