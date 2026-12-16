import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  FOUR_FORM_PHIEU_IN_QUERY,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  LOGIN_SIGN_PERMISSION_ID,
  MESSAGE_TYPES,
  REFERRAL_FORM_CODE,
  REFERRAL_SIGN_PERMISSION_ID,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import {
  createAndSignReferral,
  getReferralStatus,
  signReferralFourForms,
} from "../src/background/referral-service.js";
import { createMessageHandler, getBearerTokenStorageKey } from "../src/background/his-api-service.js";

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
  return {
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
      const list = Array.isArray(keys) ? keys : [keys];
      for (const key of list) {
        map.delete(key);
      }
    },
  };
}

const VALID_NOW_MS = Date.UTC(2026, 11, 2, 15, 50, 10); // 2026-12-02 22:50:10+07:00
const VALID_EXP_SEC = Math.floor(VALID_NOW_MS / 1000) + 1800;
const LOGIN_NHAN_VIEN_ID = 4586;

const VALID_TOKEN = createFakeJwt({
  nhanVienId: LOGIN_NHAN_VIEN_ID,
  user_name: "VD01263",
  full_name: "Bùi Hải Nam",
  exp: VALID_EXP_SEC,
});

const VDUH_TOKEN = createFakeJwt({
  nhanVienId: 5100,
  user_name: "VD01264",
  full_name: "Trần Đức Minh",
  exp: VALID_EXP_SEC,
});

const LOGIN_PERM_CATALOG = [
  { id: 1, ma: "ISF00", ten: "Bác sĩ Demo" },
  { id: 4586, ma: "VD01263", ten: "Bùi Hải Nam" },
  { id: 5100, ma: "VD01264", ten: "Trần Đức Minh" },
];

const KCV_CATALOG = [
  { id: 9999, ma: "VD01772", ten: "Vũ Văn Cường (B)" },
  { id: 4584, ma: "VD01207", ten: "Vũ Văn Cường" },
  { id: 4613, ma: "VD02285", ten: "Nguyễn Tuấn Anh" },
];

function makeSignedDetails({ id, nguoiKyId, tenNguoiKy, quyenKyId }) {
  return [
    {
      id,
      chuKySo: 1,
      nguoiKyId,
      tenNguoiKy,
      quyenKyId,
      trangThai: 10,
      viTri: 1,
    },
  ];
}

function makeNoiTruRecord(overrides = {}) {
  return {
    id: 587722,
    diaChi: "  Thôn Trung,  \n Xã Xuân Giang, TP Hà Nội  ",
    ...overrides,
  };
}

function makeChuyenVienRecord(overrides = {}) {
  return {
    id: 47780,
    nbDotDieuTriId: 587722,
    soPhieu: "25888/2026/GCT",
    vienChuyenDenId: 1264,
    vienChuyenDen: {
      id: 1264,
      ten: "Bệnh viện Đa khoa Vĩnh Phúc",
    },
    ...overrides,
  };
}

function makePhieuIn({
  p036Signed = false,
  p036Empty = false,
  p060Entries = null,
  p060Signed = false,
  p060Empty = false,
  p1324Signed = false,
  p1324Empty = false,
  p054Signed = false,
  p054Exists = true,
} = {}) {
  const data = [
    {
      id: 131,
      ma: "P065",
      baoCaoId: 131,
      maBaoCao: "giay_chung_nhan_thu_thuat",
      dsSoPhieu: [
        {
          baoCaoId: 131,
          maBaoCao: "giay_chung_nhan_thu_thuat",
          maPhieu: "P065",
          soPhieu: "20176489",
          trangThai: 0,
          lichSuKyId: null,
          dsChuKy: [],
        },
      ],
    },
    {
      id: 128,
      ma: "P036",
      baoCaoId: 128,
      maBaoCao: "EMR_BA070",
      dsSoPhieu: p036Empty
        ? []
        : [
            {
              baoCaoId: 128,
              maBaoCao: "EMR_BA070",
              maPhieu: "P036",
              soPhieu: "587722",
              soCapKy: 2,
              trangThai: p036Signed ? 10 : 0,
              lichSuKyId: p036Signed ? 3391468 : null,
              dsChuKy: p036Signed
                ? makeSignedDetails({
                    id: 3391468,
                    nguoiKyId: LOGIN_NHAN_VIEN_ID,
                    tenNguoiKy: "Bùi Hải Nam",
                    quyenKyId: 3,
                  })
                : [],
            },
          ],
    },
    {
      id: 130,
      ma: "P060",
      baoCaoId: 130,
      maBaoCao: "giay_chung_nhan_phau_thuat",
      dsSoPhieu: p060Empty
        ? []
        : p060Entries ?? [
            {
              baoCaoId: 130,
              maBaoCao: "giay_chung_nhan_phau_thuat",
              maPhieu: "P060",
              soPhieu: "20119758",
              soCapKy: 2,
              trangThai: p060Signed ? 10 : 0,
              lichSuKyId: p060Signed ? 3391469 : null,
              dsChuKy: p060Signed
                ? makeSignedDetails({
                    id: 3391469,
                    nguoiKyId: LOGIN_NHAN_VIEN_ID,
                    tenNguoiKy: "Bùi Hải Nam",
                    quyenKyId: 3,
                  })
                : [],
              thoiGianThucHien: "2026-11-27T07:11:34+07:00",
            },
          ],
    },
    {
      id: 53,
      ma: "P1324",
      baoCaoId: 53,
      maBaoCao: "EMR_BA125",
      dsSoPhieu: p1324Empty
        ? []
        : [
            {
              baoCaoId: 53,
              maBaoCao: "EMR_BA125",
              maPhieu: "P1324",
              soPhieu: "587722",
              soCapKy: 1,
              trangThai: p1324Signed ? 10 : 0,
              lichSuKyId: p1324Signed ? 3391441 : null,
              dsChuKy: p1324Signed
                ? makeSignedDetails({
                    id: 3391441,
                    nguoiKyId: LOGIN_NHAN_VIEN_ID,
                    tenNguoiKy: "Bùi Hải Nam",
                    quyenKyId: 3,
                  })
                : [],
            },
          ],
    },
    {
      id: 7,
      ma: "P054",
      baoCaoId: 7,
      maBaoCao: "EMR_BA072",
      dsSoPhieu: !p054Exists
        ? []
        : [
            {
              baoCaoId: 7,
              maBaoCao: "EMR_BA072",
              maPhieu: "P054",
              soPhieu: "47780",
              soCapKy: 1,
              trangThai: p054Signed ? 10 : 0,
              lichSuKyId: p054Signed ? 3391394 : null,
              ten1: "Bệnh viện Đa khoa Vĩnh Phúc",
              thoiGianThucHien: "2026-12-03T11:00:00+07:00",
              dsChuKy: p054Signed
                ? makeSignedDetails({
                    id: 3391394,
                    nguoiKyId: 4584,
                    tenNguoiKy: "Vũ Văn Cường",
                    quyenKyId: 2202,
                  })
                : [],
            },
          ],
    },
  ];
  return { code: 0, data };
}

function createJsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status });
}

describe("v5.1 Phase 02: Sequential Fail-Fast 4-Form Background Signing Service", () => {
  it("1. executes full 4/4 sequential signing (P036 -> P060 -> P1324 -> P054) and upgraded getReferralStatus", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });
    const settingsStorage = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        hospitalDirectorCode: "VD01207",
        hospitalDirectorName: "Vũ Văn Cường",
      },
    });

    const badId = await getReferralStatus("abc", { storage });
    assert.equal(badId.ok, false);
    assert.equal(badId.code, "INVALID_PATIENT_ID");

    const noTok = await getReferralStatus("587722", {
      storage: createTrackedStorage(),
      fetchImpl: async () => {
        throw new Error("Must not fetch without token");
      },
    });
    assert.equal(noTok.ok, false);
    assert.equal(noTok.code, "NO_TOKEN");

    // Read-only getReferralStatus returns full 4-form status
    const statusRes = await getReferralStatus("587722", {
      storage,
      nowMs: VALID_NOW_MS,
      fetchImpl: async (url) => {
        if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/noi-tru/587722`) {
          return createJsonResponse({ code: 0, data: makeNoiTruRecord() });
        }
        if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-chuyen-vien?nbDotDieuTriId=587722`) {
          return createJsonResponse({ code: 0, data: [makeChuyenVienRecord()] });
        }
        if (
          url ===
          `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/587722?${FOUR_FORM_PHIEU_IN_QUERY}`
        ) {
          return createJsonResponse(makePhieuIn());
        }
        throw new Error(`Unexpected URL in getReferralStatus: ${url}`);
      },
    });
    assert.equal(statusRes.ok, true);
    assert.equal(statusRes.data.patientId, "587722");
    assert.equal(statusRes.data.patientAddress, "Thôn Trung, Xã Xuân Giang, TP Hà Nội");
    assert.equal(statusRes.data.existingFormsCount, 4);
    assert.equal(statusRes.data.signedFormsCount, 0);
    assert.equal(statusRes.data.allFourSigned, false);
    assert.equal(statusRes.data.hasExistingReferral, true);
    assert.equal(statusRes.data.chuyenVienId, 47780);
    assert.equal(statusRes.data.soPhieu, "25888/2026/GCT");
    assert.equal(statusRes.data.forms.P036.exists, true);
    assert.equal(statusRes.data.forms.P060.exists, true);
    assert.equal(statusRes.data.forms.P1324.exists, true);
    assert.equal(statusRes.data.forms.P054.exists, true);

    // Full 4/4 sequential signing happy path
    const calls = [];
    const signedSet = new Set();
    const expectedUri = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`;

    const result = await signReferralFourForms(
      "587722",
      {},
      {
        storage,
        settingsStorage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          const parsedBody = options.body ? JSON.parse(options.body) : null;
          calls.push({ method, url, headers: options.headers || {}, body: parsedBody });

          if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/noi-tru/587722`) {
            return createJsonResponse({ code: 0, data: makeNoiTruRecord() });
          }
          if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-chuyen-vien?nbDotDieuTriId=587722`) {
            return createJsonResponse({ code: 0, data: [makeChuyenVienRecord()] });
          }
          if (
            url ===
            `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/587722?${FOUR_FORM_PHIEU_IN_QUERY}`
          ) {
            return createJsonResponse(
              makePhieuIn({
                p036Signed: signedSet.has("P036"),
                p060Signed: signedSet.has("P060"),
                p1324Signed: signedSet.has("P1324"),
                p054Signed: signedSet.has("P054"),
              })
            );
          }
          if (
            url ===
            `${HIS_API_ORIGIN}/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`
          ) {
            return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
          }
          if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-ra-vien/587722`) {
            return createJsonResponse({ code: 0, data: { id: 29871410 } });
          }
          if (
            url ===
            `${HIS_API_ORIGIN}/api/his/v1/nb-dv-cdha-tdcn-pt-tt/pt-tt/giay-chung-nhan-pt-tt?nbDotDieuTriId=587722&soPhieu=20119758`
          ) {
            // Array response shape for P060
            return createJsonResponse({ code: 0, data: [{ id: 29871411 }] });
          }
          if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-hen-kham/587722`) {
            return createJsonResponse({ code: 0, data: { id: 29871334 } });
          }
          if (
            url ===
            `${HIS_API_ORIGIN}/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=${REFERRAL_SIGN_PERMISSION_ID}`
          ) {
            return createJsonResponse({ code: 0, data: KCV_CATALOG });
          }
          if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-chuyen-vien/phieu-chuyen-vien/47780`) {
            return createJsonResponse({ code: 0, data: { id: 29871331 } });
          }
          if (url === `${HIS_API_ORIGIN}/api/his/v1/nv-lich-su-ky/trinh-ky` && method === "POST") {
            if (parsedBody.baoCaoDaInId === 29871410) {
              signedSet.add("P036");
              return createJsonResponse({ code: 0, data: { id: 3391468 } });
            }
            if (parsedBody.baoCaoDaInId === 29871411) {
              signedSet.add("P060");
              return createJsonResponse({ code: 0, data: { id: 3391469 } });
            }
            if (parsedBody.baoCaoDaInId === 29871334) {
              signedSet.add("P1324");
              // Verify empty 200 OK body support
              return new Response("", { status: 200 });
            }
            if (parsedBody.baoCaoDaInId === 29871331) {
              signedSet.add("P054");
              return createJsonResponse({ code: 0, data: { id: 3391394 } });
            }
          }
          throw new Error(`Unexpected request: ${method} ${url}`);
        },
      }
    );

    assert.equal(result.ok, true);
    assert.equal(result.status, "signed_all");
    assert.equal(result.verified, true);
    assert.equal(result.data.allFourSigned, true);
    assert.equal(result.data.signedFormsCount, 4);
    assert.equal(result.data.completedForms.length, 4);
    assert.deepEqual(
      result.data.completedForms.map((c) => c.formCode),
      ["P036", "P060", "P1324", "P054"]
    );
    assert.deepEqual(result.data.skippedMissingForms, []);
    assert.deepEqual(result.data.alreadySignedForms, []);
    assert.equal(result.data.assignedDirectorSigner.id, 4584);
    assert.equal(result.data.assignedDirectorSigner.ma, "VD01207");
    assert.equal(result.data.loggedInSigner.nhanVienId, LOGIN_NHAN_VIEN_ID);
    assert.equal(JSON.stringify(result).includes(VALID_TOKEN), false);

    // Zero POST /nb-chuyen-vien
    assert.equal(
      calls.some((c) => c.method === "POST" && c.url.includes("/nb-chuyen-vien")),
      false
    );

    // Verify exact sequential HTTP call order after initial 2 parallel GETs (includeNoiTru: false in 4-form signing)
    assert.equal(
      calls.some((c) => c.url.includes("/noi-tru/")),
      false
    );
    const afterInitial = calls.slice(2).map((c) => {
      const u = new URL(c.url);
      return `${c.method} ${u.pathname}${u.search}`;
    });
    assert.deepEqual(afterInitial, [
      "GET /api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=3",
      "GET /api/his/v1/nb-dot-dieu-tri/phieu-ra-vien/587722",
      "POST /api/his/v1/nv-lich-su-ky/trinh-ky",
      "GET /api/his/v1/nb-dv-cdha-tdcn-pt-tt/pt-tt/giay-chung-nhan-pt-tt?nbDotDieuTriId=587722&soPhieu=20119758",
      "POST /api/his/v1/nv-lich-su-ky/trinh-ky",
      "GET /api/his/v1/nb-dot-dieu-tri/phieu-hen-kham/587722",
      "POST /api/his/v1/nv-lich-su-ky/trinh-ky",
      "GET /api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=2202",
      "GET /api/his/v1/nb-chuyen-vien/phieu-chuyen-vien/47780",
      "POST /api/his/v1/nv-lich-su-ky/trinh-ky",
      `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/587722?${FOUR_FORM_PHIEU_IN_QUERY}`,
      "GET /api/his/v1/nb-chuyen-vien?nbDotDieuTriId=587722",
    ]);

    const trinhKyCalls = calls.filter(
      (c) => c.method === "POST" && c.url.endsWith("/nv-lich-su-ky/trinh-ky")
    );
    assert.equal(trinhKyCalls.length, 4);
    for (const req of trinhKyCalls) {
      assert.equal(req.headers.uri, expectedUri);
      assert.equal(req.headers["Content-Type"], "application/json");
    }
    assert.deepEqual(
      trinhKyCalls.map((c) => c.body),
      [
        { baoCaoDaInId: 29871410, trinhKyVaiTroId: null, nguoiKyId: 4586 },
        { baoCaoDaInId: 29871411, trinhKyVaiTroId: null, nguoiKyId: 4586 },
        { baoCaoDaInId: 29871334, trinhKyVaiTroId: null, nguoiKyId: 4586 },
        { baoCaoDaInId: 29871331, trinhKyVaiTroId: null, nguoiKyId: 4584 },
      ]
    );
  });

  it("2. signs only unsigned multi-surgery P060 entries sequentially and guards missing soPhieu", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });
    const signedP060 = new Set(["20119758"]);
    const p060RenderUrls = [];
    const trinhKyBodies = [];

    const multiRes = await signReferralFourForms(
      "587722",
      { settings: { hospitalDirectorCode: "VD01207" } },
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          if (url.includes("/noi-tru/")) {
            return createJsonResponse({ code: 0, data: makeNoiTruRecord() });
          }
          if (url.includes("/nb-chuyen-vien?")) {
            return createJsonResponse({ code: 0, data: [makeChuyenVienRecord()] });
          }
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makePhieuIn({
                p036Signed: true,
                p1324Signed: true,
                p054Signed: true,
                p060Entries: [
                  {
                    baoCaoId: 130,
                    maBaoCao: "giay_chung_nhan_phau_thuat",
                    maPhieu: "P060",
                    soPhieu: "20119758",
                    soCapKy: 2,
                    trangThai: 10,
                    lichSuKyId: 1001,
                    dsChuKy: makeSignedDetails({
                      id: 1001,
                      nguoiKyId: LOGIN_NHAN_VIEN_ID,
                      tenNguoiKy: "Bùi Hải Nam",
                      quyenKyId: 3,
                    }),
                  },
                  {
                    baoCaoId: 130,
                    maBaoCao: "giay_chung_nhan_phau_thuat",
                    maPhieu: "P060",
                    soPhieu: "20119901",
                    soCapKy: 2,
                    trangThai: signedP060.has("20119901") ? 10 : 0,
                    lichSuKyId: signedP060.has("20119901") ? 1002 : null,
                    dsChuKy: signedP060.has("20119901")
                      ? makeSignedDetails({
                          id: 1002,
                          nguoiKyId: LOGIN_NHAN_VIEN_ID,
                          tenNguoiKy: "Bùi Hải Nam",
                          quyenKyId: 3,
                        })
                      : [],
                  },
                  {
                    baoCaoId: 130,
                    maBaoCao: "giay_chung_nhan_phau_thuat",
                    maPhieu: "P060",
                    soPhieu: "20119902",
                    soCapKy: 2,
                    trangThai: signedP060.has("20119902") ? 10 : 0,
                    lichSuKyId: signedP060.has("20119902") ? 1003 : null,
                    dsChuKy: signedP060.has("20119902")
                      ? makeSignedDetails({
                          id: 1003,
                          nguoiKyId: LOGIN_NHAN_VIEN_ID,
                          tenNguoiKy: "Bùi Hải Nam",
                          quyenKyId: 3,
                        })
                      : [],
                  },
                ],
              })
            );
          }
          if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
            return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
          }
          if (url.includes("giay-chung-nhan-pt-tt")) {
            p060RenderUrls.push(url);
            if (url.includes("soPhieu=20119901")) {
              return createJsonResponse({ code: 0, data: [{ id: 8801 }] });
            }
            if (url.includes("soPhieu=20119902")) {
              return createJsonResponse({ code: 0, data: [{ id: 8802 }] });
            }
          }
          if (url.endsWith("/nv-lich-su-ky/trinh-ky") && method === "POST") {
            const body = JSON.parse(options.body);
            trinhKyBodies.push(body);
            if (body.baoCaoDaInId === 8801) signedP060.add("20119901");
            if (body.baoCaoDaInId === 8802) signedP060.add("20119902");
            return createJsonResponse({ code: 0, data: { id: 9000 + body.baoCaoDaInId } });
          }
          throw new Error(`Unexpected call in multi-surgery P060 test: ${method} ${url}`);
        },
      }
    );

    assert.equal(multiRes.ok, true);
    assert.equal(multiRes.status, "signed_all");
    assert.equal(multiRes.verified, true);
    assert.equal(multiRes.data.allFourSigned, true);
    assert.equal(multiRes.data.forms.P060.signedCount, 3);
    assert.equal(multiRes.data.forms.P060.totalCount, 3);
    assert.deepEqual(
      p060RenderUrls.map((u) => new URL(u).searchParams.get("soPhieu")),
      ["20119901", "20119902"]
    );
    assert.deepEqual(trinhKyBodies, [
      { baoCaoDaInId: 8801, trinhKyVaiTroId: null, nguoiKyId: 4586 },
      { baoCaoDaInId: 8802, trinhKyVaiTroId: null, nguoiKyId: 4586 },
    ]);
    assert.deepEqual(multiRes.data.alreadySignedForms, ["P036", "P1324", "P054"]);

    // Blank soPhieu on P060 fails fast without requesting ?soPhieu=undefined
    const blankCalls = [];
    const blankSoPhieuRes = await signReferralFourForms(
      "587722",
      {},
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url) => {
          blankCalls.push(url);
          if (url.includes("/noi-tru/")) {
            return createJsonResponse({ code: 0, data: makeNoiTruRecord() });
          }
          if (url.includes("/nb-chuyen-vien?")) {
            return createJsonResponse({ code: 0, data: [makeChuyenVienRecord()] });
          }
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makePhieuIn({
                p036Signed: true,
                p1324Signed: true,
                p054Signed: true,
                p060Entries: [
                  {
                    baoCaoId: 130,
                    maBaoCao: "giay_chung_nhan_phau_thuat",
                    maPhieu: "P060",
                    soPhieu: "   ",
                    trangThai: 0,
                    lichSuKyId: null,
                    dsChuKy: [],
                  },
                ],
              })
            );
          }
          if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
            return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
          }
          throw new Error(`Unexpected call for blank soPhieu: ${url}`);
        },
      }
    );

    assert.equal(blankSoPhieuRes.ok, false);
    assert.equal(blankSoPhieuRes.code, "API_ERROR");
    assert.equal(blankSoPhieuRes.failedForm, "P060");
    assert.equal(blankSoPhieuRes.failedSoPhieu, null);
    assert.equal(
      blankCalls.some((u) => u.includes("giay-chung-nhan-pt-tt")),
      false
    );
  });

  it("3. skips empty Group 1 forms silently, preserves allFourSigned=false, handles already_signed_available, and skips KCV when P054 is already signed", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });

    // A: P060 empty dsSoPhieu -> P036, P1324, P054 sign; allFourSigned === false
    const signedA = new Set();
    const callsA = [];
    const resA = await signReferralFourForms(
      "587722",
      { settings: { hospitalDirectorCode: "VD01207" } },
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          callsA.push(`${method} ${url}`);
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord() });
          if (url.includes("/nb-chuyen-vien?")) {
            return createJsonResponse({ code: 0, data: [makeChuyenVienRecord()] });
          }
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makePhieuIn({
                p036Signed: signedA.has("P036"),
                p060Empty: true,
                p1324Signed: signedA.has("P1324"),
                p054Signed: signedA.has("P054"),
              })
            );
          }
          if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
            return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
          }
          if (url.includes("/phieu-ra-vien/")) return createJsonResponse({ code: 0, data: { id: 101 } });
          if (url.includes("/phieu-hen-kham/")) return createJsonResponse({ code: 0, data: { id: 102 } });
          if (url.includes(`dsQuyenKyId=${REFERRAL_SIGN_PERMISSION_ID}`)) {
            return createJsonResponse({ code: 0, data: KCV_CATALOG });
          }
          if (url.includes("/phieu-chuyen-vien/")) return createJsonResponse({ code: 0, data: { id: 103 } });
          if (url.endsWith("/nv-lich-su-ky/trinh-ky")) {
            const body = JSON.parse(options.body);
            if (body.baoCaoDaInId === 101) signedA.add("P036");
            if (body.baoCaoDaInId === 102) signedA.add("P1324");
            if (body.baoCaoDaInId === 103) signedA.add("P054");
            return new Response("", { status: 200 });
          }
          throw new Error(`Unexpected call A: ${url}`);
        },
      }
    );

    assert.equal(resA.ok, true);
    assert.equal(resA.status, "signed_available");
    assert.equal(resA.verified, true);
    assert.equal(resA.data.allFourSigned, false);
    assert.equal(resA.data.signedFormsCount, 3);
    assert.deepEqual(resA.data.skippedMissingForms, ["P060"]);
    assert.deepEqual(
      resA.data.completedForms.map((f) => f.formCode),
      ["P036", "P1324", "P054"]
    );
    assert.equal(
      callsA.some((c) => c.includes("giay-chung-nhan-pt-tt")),
      false
    );

    // B: P036, P1324, P054 already signed, P060 missing -> already_signed_available with zero writes/post-check
    const callsB = [];
    const resB = await signReferralFourForms(
      "587722",
      { settings: { hospitalDirectorCode: "UNKNOWN_DOC" } },
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          callsB.push(`${options.method || "GET"} ${url}`);
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord() });
          if (url.includes("/nb-chuyen-vien?")) {
            return createJsonResponse({ code: 0, data: [makeChuyenVienRecord()] });
          }
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makePhieuIn({
                p036Signed: true,
                p060Empty: true,
                p1324Signed: true,
                p054Signed: true,
              })
            );
          }
          throw new Error(`Unexpected extra call in B: ${url}`);
        },
      }
    );

    assert.equal(resB.ok, true);
    assert.equal(resB.status, "already_signed_available");
    assert.equal(resB.verified, true);
    assert.equal(resB.data.allFourSigned, false);
    assert.equal(resB.data.assignedDirectorSigner, null);
    assert.deepEqual(resB.data.alreadySignedForms, ["P036", "P1324", "P054"]);
    assert.deepEqual(resB.data.skippedMissingForms, ["P060"]);
    assert.equal(callsB.length, 2);

    // C: P054 already signed while P036 unsigned -> skips dsQuyenKyId=2202 even if director lacks KCV
    const callsC = [];
    const signedC = new Set(["P054", "P060", "P1324"]);
    const resC = await signReferralFourForms(
      "587722",
      { settings: { hospitalDirectorCode: "NO_KCV_DOC" } },
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          callsC.push(`${options.method || "GET"} ${url}`);
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord() });
          if (url.includes("/nb-chuyen-vien?")) {
            return createJsonResponse({ code: 0, data: [makeChuyenVienRecord()] });
          }
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makePhieuIn({
                p036Signed: signedC.has("P036"),
                p060Signed: true,
                p1324Signed: true,
                p054Signed: true,
              })
            );
          }
          if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
            return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
          }
          if (url.includes("/phieu-ra-vien/")) return createJsonResponse({ code: 0, data: { id: 501 } });
          if (url.endsWith("/nv-lich-su-ky/trinh-ky")) {
            signedC.add("P036");
            return new Response("", { status: 200 });
          }
          throw new Error(`Unexpected call C: ${url}`);
        },
      }
    );

    assert.equal(resC.ok, true);
    assert.equal(resC.status, "signed_all");
    assert.equal(resC.data.allFourSigned, true);
    assert.equal(
      callsC.some((c) => c.includes("dsQuyenKyId=2202") || c.includes("phieu-chuyen-vien")),
      false
    );
  });

  it("4. signs Group 1 completely when P054 is uncreated, then halts with REFERRAL_NOT_CREATED and refreshed status", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });
    const signed = new Set();
    const calls = [];

    const res = await signReferralFourForms(
      "587722",
      { settings: { hospitalDirectorCode: "VD01207" } },
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          calls.push(`${method} ${url}`);
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord() });
          if (url.includes("/nb-chuyen-vien?")) return createJsonResponse({ code: 0, data: [] });
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makePhieuIn({
                p036Signed: signed.has("P036"),
                p060Signed: signed.has("P060"),
                p1324Signed: signed.has("P1324"),
                p054Exists: false,
              })
            );
          }
          if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
            return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
          }
          if (url.includes("/phieu-ra-vien/")) return createJsonResponse({ code: 0, data: { id: 201 } });
          if (url.includes("giay-chung-nhan-pt-tt")) {
            return createJsonResponse({ code: 0, data: [{ id: 202 }] });
          }
          if (url.includes("/phieu-hen-kham/")) return createJsonResponse({ code: 0, data: { id: 203 } });
          if (url.endsWith("/nv-lich-su-ky/trinh-ky") && method === "POST") {
            const body = JSON.parse(options.body);
            if (body.baoCaoDaInId === 201) signed.add("P036");
            if (body.baoCaoDaInId === 202) signed.add("P060");
            if (body.baoCaoDaInId === 203) signed.add("P1324");
            return new Response("", { status: 200 });
          }
          throw new Error(`Unexpected call when P054 missing: ${method} ${url}`);
        },
      }
    );

    assert.equal(res.ok, false);
    assert.equal(res.partial, true);
    assert.equal(res.code, "REFERRAL_NOT_CREATED");
    assert.equal(res.failedForm, REFERRAL_FORM_CODE);
    assert.deepEqual(
      res.completedForms.map((c) => c.formCode),
      ["P036", "P060", "P1324"]
    );
    assert.equal(res.data.signedFormsCount, 3);
    assert.equal(res.data.allFourSigned, false);
    assert.equal(res.data.forms.P036.signed, true);
    assert.equal(res.data.forms.P060.signed, true);
    assert.equal(res.data.forms.P1324.signed, true);
    assert.equal(res.data.forms.P054.exists, false);
    assert.match(res.message, /P036.*P060.*P1324/);
    assert.match(res.message, /P054/);

    assert.equal(
      calls.some((c) => c.startsWith("POST ") && c.includes("/nb-chuyen-vien")),
      false
    );
    assert.equal(
      calls.some((c) => c.includes("dsQuyenKyId=2202")),
      false
    );
  });

  it("5. enforces Option A: Group 1 signs completely before dsQuyenKyId=2202 check halts at P054", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });
    const signed = new Set();
    const callTimeline = [];

    const res = await signReferralFourForms(
      "587722",
      { settings: { hospitalDirectorCode: "VD01263" } }, // Not in KCV_CATALOG
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          callTimeline.push(`${method} ${new URL(url).pathname}${new URL(url).search}`);
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord() });
          if (url.includes("/nb-chuyen-vien?")) {
            return createJsonResponse({ code: 0, data: [makeChuyenVienRecord()] });
          }
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makePhieuIn({
                p036Signed: signed.has("P036"),
                p060Signed: signed.has("P060"),
                p1324Signed: signed.has("P1324"),
                p054Signed: false,
              })
            );
          }
          if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
            return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
          }
          if (url.includes("/phieu-ra-vien/")) return createJsonResponse({ code: 0, data: { id: 301 } });
          if (url.includes("giay-chung-nhan-pt-tt")) {
            return createJsonResponse({ code: 0, data: [{ id: 302 }] });
          }
          if (url.includes("/phieu-hen-kham/")) return createJsonResponse({ code: 0, data: { id: 303 } });
          if (url.includes(`dsQuyenKyId=${REFERRAL_SIGN_PERMISSION_ID}`)) {
            return createJsonResponse({ code: 0, data: KCV_CATALOG });
          }
          if (url.endsWith("/nv-lich-su-ky/trinh-ky") && method === "POST") {
            const body = JSON.parse(options.body);
            if (body.baoCaoDaInId === 301) signed.add("P036");
            if (body.baoCaoDaInId === 302) signed.add("P060");
            if (body.baoCaoDaInId === 303) signed.add("P1324");
            return new Response("", { status: 200 });
          }
          throw new Error(`Unexpected call after KCV fail: ${method} ${url}`);
        },
      }
    );

    assert.equal(res.ok, false);
    assert.equal(res.partial, true);
    assert.equal(res.code, "SIGNER_MISSING_KCV_PERMISSION");
    assert.equal(res.failedForm, "P054");
    assert.deepEqual(
      res.completedForms.map((c) => c.formCode),
      ["P036", "P060", "P1324"]
    );
    assert.equal(res.data.signedFormsCount, 3);
    assert.equal(res.data.forms.P054.signed, false);
    assert.match(res.message, /P054/);
    assert.match(res.message, /KCV/);

    const kcvIdx = callTimeline.findIndex((c) => c.includes("dsQuyenKyId=2202"));
    const lastGroup1TrinhKyIdx = callTimeline.reduce(
      (last, entry, idx) => (entry.startsWith("POST ") ? idx : last),
      -1
    );
    assert.ok(kcvIdx > lastGroup1TrinhKyIdx && lastGroup1TrinhKyIdx > 0);
    assert.equal(
      callTimeline.some((c) => c.includes("phieu-chuyen-vien")),
      false
    );
  });

  it("6. halts fail-fast on missing login permission (3), mid-chain P060 errors, 401 eviction, and transient post-check failure", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });

    // A: Missing dsQuyenKyId=3 -> halts before ANY render or trinh-ky or KCV
    const missingPerm3Token = createFakeJwt({
      nhanVienId: 7777,
      user_name: "NO_PERM",
      full_name: "Bác sĩ Không Quyền",
      exp: VALID_EXP_SEC,
    });
    const perm3Calls = [];
    const perm3Res = await signReferralFourForms(
      "587722",
      {},
      {
        storage: createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: missingPerm3Token }),
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          perm3Calls.push(`${options.method || "GET"} ${url}`);
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord() });
          if (url.includes("/nb-chuyen-vien?")) {
            return createJsonResponse({ code: 0, data: [makeChuyenVienRecord()] });
          }
          if (url.includes("/phieu-in/")) return createJsonResponse(makePhieuIn());
          if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
            return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
          }
          throw new Error(`Should not proceed past dsQuyenKyId=3: ${url}`);
        },
      }
    );

    assert.equal(perm3Res.ok, false);
    assert.equal(perm3Res.partial, false);
    assert.equal(perm3Res.code, "SIGNER_MISSING_LOGIN_PERMISSION");
    assert.equal(perm3Res.failedForm, "P036");
    assert.deepEqual(perm3Res.completedForms, []);
    assert.equal(perm3Calls.length, 3);

    // B: Mid-chain P060 HIS code !== 0 on trinh-ky after P036 signed -> halts before P1324/P054 & refreshes
    const signedB = new Set();
    const callsB = [];
    const midFailRes = await signReferralFourForms(
      "587722",
      { settings: { hospitalDirectorCode: "VD01207" } },
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          callsB.push(`${method} ${url}`);
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord() });
          if (url.includes("/nb-chuyen-vien?")) {
            return createJsonResponse({ code: 0, data: [makeChuyenVienRecord()] });
          }
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makePhieuIn({
                p036Signed: signedB.has("P036"),
                p060Signed: false,
                p1324Signed: false,
                p054Signed: false,
              })
            );
          }
          if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
            return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
          }
          if (url.includes("/phieu-ra-vien/")) return createJsonResponse({ code: 0, data: { id: 601 } });
          if (url.includes("giay-chung-nhan-pt-tt")) {
            return createJsonResponse({ code: 0, data: [{ id: 602 }] });
          }
          if (url.endsWith("/nv-lich-su-ky/trinh-ky") && method === "POST") {
            const body = JSON.parse(options.body);
            if (body.baoCaoDaInId === 601) {
              signedB.add("P036");
              return new Response("", { status: 200 });
            }
            if (body.baoCaoDaInId === 602) {
              return createJsonResponse({ code: 500, message: "Lỗi ký P060 từ HIS" });
            }
          }
          throw new Error(`Must halt immediately at P060: ${method} ${url}`);
        },
      }
    );

    assert.equal(midFailRes.ok, false);
    assert.equal(midFailRes.partial, true);
    assert.equal(midFailRes.code, "HIS_BUSINESS_ERROR");
    assert.equal(midFailRes.hisCode, 500);
    assert.equal(midFailRes.failedForm, "P060");
    assert.equal(midFailRes.failedSoPhieu, "20119758");
    assert.deepEqual(
      midFailRes.completedForms.map((c) => c.formCode),
      ["P036"]
    );
    assert.equal(midFailRes.data.forms.P036.signed, true);
    assert.equal(midFailRes.data.forms.P060.signed, false);
    assert.match(midFailRes.message, /P036/);
    assert.match(midFailRes.message, /P060 \(số phiếu 20119758\)/);
    assert.equal(
      callsB.some(
        (c) =>
          c.includes("phieu-hen-kham") ||
          c.includes("dsQuyenKyId=2202") ||
          c.includes("phieu-chuyen-vien")
      ),
      false
    );

    // C: P060 empty render data -> fail-fast API_ERROR naming P060 & soPhieu
    const emptyRenderRes = await signReferralFourForms(
      "587722",
      {},
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url) => {
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord() });
          if (url.includes("/nb-chuyen-vien?")) {
            return createJsonResponse({ code: 0, data: [makeChuyenVienRecord()] });
          }
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(makePhieuIn({ p036Signed: true }));
          }
          if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
            return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
          }
          if (url.includes("giay-chung-nhan-pt-tt")) {
            return createJsonResponse({ code: 0, data: [] });
          }
          throw new Error(`Unexpected call: ${url}`);
        },
      }
    );
    assert.equal(emptyRenderRes.ok, false);
    assert.equal(emptyRenderRes.code, "API_ERROR");
    assert.equal(emptyRenderRes.failedForm, "P060");
    assert.equal(emptyRenderRes.failedSoPhieu, "20119758");
    assert.match(emptyRenderRes.message, /20119758/);

    // D: HTTP 401 on step clears token and skips redundant post-check
    const evictStorage = createTrackedStorage({
      [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN,
      [STORAGE_KEYS.TOKEN_CAPTURED_AT]: 999,
    });
    const auth401Calls = [];
    const auth401Res = await signReferralFourForms(
      "587722",
      {},
      {
        storage: evictStorage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url) => {
          auth401Calls.push(url);
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord() });
          if (url.includes("/nb-chuyen-vien?")) {
            return createJsonResponse({ code: 0, data: [makeChuyenVienRecord()] });
          }
          if (url.includes("/phieu-in/")) return createJsonResponse(makePhieuIn());
          if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
            return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
          }
          if (url.includes("/phieu-ra-vien/")) {
            return new Response("Unauthorized", { status: 401 });
          }
          throw new Error(`Must not post-check after 401: ${url}`);
        },
      }
    );
    assert.equal(auth401Res.ok, false);
    assert.equal(auth401Res.code, "UNAUTHORIZED");
    assert.equal(auth401Res.failedForm, "P036");
    assert.deepEqual(await evictStorage.get(null), {});

    // E: Transient post-check 502 after all writes succeed -> ok: true, verified: false
    let phieuInCount = 0;
    const transientRes = await signReferralFourForms(
      "587722",
      { settings: { hospitalDirectorCode: "VD01207" } },
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url) => {
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord() });
          if (url.includes("/nb-chuyen-vien?")) {
            return createJsonResponse({ code: 0, data: [makeChuyenVienRecord()] });
          }
          if (url.includes("/phieu-in/")) {
            phieuInCount += 1;
            if (phieuInCount === 1) {
              return createJsonResponse(
                makePhieuIn({ p036Signed: true, p060Signed: true, p1324Signed: true })
              );
            }
            return new Response("Bad Gateway", { status: 502 });
          }
          if (url.includes(`dsQuyenKyId=${REFERRAL_SIGN_PERMISSION_ID}`)) {
            return createJsonResponse({ code: 0, data: KCV_CATALOG });
          }
          if (url.includes("/phieu-chuyen-vien/")) {
            return createJsonResponse({ code: 0, data: { id: 701 } });
          }
          if (url.endsWith("/nv-lich-su-ky/trinh-ky")) {
            return new Response("", { status: 200 });
          }
          throw new Error(`Unexpected call: ${url}`);
        },
      }
    );
    assert.equal(transientRes.ok, true);
    assert.equal(transientRes.status, "signed_all");
    assert.equal(transientRes.verified, false);
  });

  it("7. enforces 4/4 already_signed idempotency, his.vduh.org dual-origin routing, and createMessageHandler concurrency deduplication", async () => {
    const storage = createTrackedStorage({
      [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN,
      [getBearerTokenStorageKey(HIS_VDUH_API_ORIGIN)]: VDUH_TOKEN,
    });

    // A: 4/4 already_signed -> zero permission/write/post-check calls
    const idempCalls = [];
    const alreadyRes = await signReferralFourForms(
      "587722",
      {},
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          idempCalls.push(`${options.method || "GET"} ${url}`);
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord() });
          if (url.includes("/nb-chuyen-vien?")) {
            return createJsonResponse({ code: 0, data: [makeChuyenVienRecord()] });
          }
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makePhieuIn({
                p036Signed: true,
                p060Signed: true,
                p1324Signed: true,
                p054Signed: true,
              })
            );
          }
          throw new Error(`Should not call extra endpoint when 4/4 already_signed: ${url}`);
        },
      }
    );
    assert.equal(alreadyRes.ok, true);
    assert.equal(alreadyRes.status, "already_signed");
    assert.equal(alreadyRes.verified, true);
    assert.equal(alreadyRes.data.allFourSigned, true);
    assert.equal(idempCalls.length, 2);

    // B: Dual-origin https://his.vduh.org routing & uri header + concurrent createMessageHandler deduplication
    const referralInFlightMap = new Map();
    const coverSheetInFlightMap = new Map();
    coverSheetInFlightMap.set("587722", Promise.resolve({ sentinel: true }));

    let releasePermGate;
    const permGate = new Promise((resolve) => {
      releasePermGate = resolve;
    });

    let signCount = 0;
    const vduhRequests = [];
    const signedVduh = new Set();

    const handler = createMessageHandler({
      storage,
      runtimeId: "ext-v51",
      nowMs: VALID_NOW_MS,
      referralInFlightMap,
      coverSheetInFlightMap,
      fetchImpl: async (url, options = {}) => {
        const method = options.method || "GET";
        vduhRequests.push({ method, url, headers: options.headers || {} });

        assert.equal(new URL(url).origin, HIS_VDUH_API_ORIGIN);
        assert.equal(options.headers?.Authorization, `Bearer ${VDUH_TOKEN}`);

        if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord() });
        if (url.includes("/nb-chuyen-vien?")) {
          return createJsonResponse({ code: 0, data: [makeChuyenVienRecord()] });
        }
        if (url.includes("/phieu-in/")) {
          return createJsonResponse(
            makePhieuIn({
              p036Signed: signedVduh.has("P036"),
              p060Signed: true,
              p1324Signed: true,
              p054Signed: true,
            })
          );
        }
        if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
          await permGate;
          return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
        }
        if (url.includes("/phieu-ra-vien/")) {
          return createJsonResponse({ code: 0, data: { id: 9101 } });
        }
        if (url.endsWith("/nv-lich-su-ky/trinh-ky") && method === "POST") {
          signCount += 1;
          signedVduh.add("P036");
          return new Response("", { status: 200 });
        }
        throw new Error(`Unexpected vduh call: ${method} ${url}`);
      },
    });

    // Reject FORBIDDEN sender
    const forbiddenResponses = [];
    const keepOpenBad = handler(
      { type: MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS, nbDotDieuTriId: "587722" },
      { origin: "https://evil.invalid" },
      (res) => forbiddenResponses.push(res)
    );
    assert.equal(keepOpenBad, false);
    assert.equal(forbiddenResponses[0].code, "FORBIDDEN");

    const p1 = new Promise((resolve) => {
      const keepOpen = handler(
        {
          type: MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS,
          nbDotDieuTriId: "587722",
          hisOrigin: HIS_VDUH_ORIGIN,
        },
        { id: "ext-v51" },
        resolve
      );
      assert.equal(keepOpen, true);
    });
    const p2 = new Promise((resolve) => {
      const keepOpen = handler(
        {
          type: MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL,
          nbDotDieuTriId: "587722",
        },
        { origin: HIS_VDUH_ORIGIN },
        resolve
      );
      assert.equal(keepOpen, true);
    });

    // Wait a tick for the microtask inside signReferralFourForms to register lock
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(referralInFlightMap.size, 1);
    assert.equal(referralInFlightMap.has(`${HIS_VDUH_API_ORIGIN}::587722`), true);

    releasePermGate();
    const [res1, res2] = await Promise.all([p1, p2]);

    assert.equal(res1.ok, true);
    assert.equal(res1.status, "signed_all");
    assert.deepEqual(res1, res2);
    assert.equal(signCount, 1);
    assert.equal(referralInFlightMap.size, 0);
    assert.equal(coverSheetInFlightMap.size, 1);

    const trinhKyReq = vduhRequests.find((r) => r.method === "POST");
    assert.equal(
      trinhKyReq.headers.uri,
      `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`
    );

    // Also verify direct createAndSignReferral alias works cleanly
    const aliasRes = await createAndSignReferral(
      "587722",
      {},
      {
        storage,
        apiOrigin: HIS_VDUH_API_ORIGIN,
        webOrigin: HIS_VDUH_ORIGIN,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url) => {
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord() });
          if (url.includes("/nb-chuyen-vien?")) {
            return createJsonResponse({ code: 0, data: [makeChuyenVienRecord()] });
          }
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makePhieuIn({ p036Signed: true, p060Signed: true, p1324Signed: true, p054Signed: true })
            );
          }
          throw new Error(`Unexpected alias call: ${url}`);
        },
      }
    );
    assert.equal(aliasRes.ok, true);
    assert.equal(aliasRes.status, "already_signed");
  });
});
