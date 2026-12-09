import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  DISCHARGE_MODES,
  FOUR_FORM_PHIEU_IN_QUERY,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  LOGIN_SIGN_PERMISSION_ID,
  MESSAGE_TYPES,
  PRESCRIPTION_FORM_CODE,
  REFERRAL_FORM_CODE,
  REFERRAL_SIGN_PERMISSION_ID,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import {
  getReferralStatus,
  signDischargeFourForms,
  signReferralFourForms,
} from "../src/background/referral-service.js";
import {
  createMessageHandler,
  getBearerTokenStorageKey,
} from "../src/background/his-api-service.js";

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
  const getCalls = [];
  return {
    getCalls,
    async get(keys) {
      getCalls.push(keys);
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

function createJsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status });
}

const VALID_NOW_MS = Date.UTC(2026, 11, 3, 8, 25, 0); // 2026-12-03 15:25:00+07:00
const VALID_EXP_SEC = Math.floor(VALID_NOW_MS / 1000) + 1800;
const LOGIN_NHAN_VIEN_ID = 11152;

const VALID_TOKEN = createFakeJwt({
  nhanVienId: LOGIN_NHAN_VIEN_ID,
  user_name: "BM090",
  full_name: "Lê Văn Bình",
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
  { id: 11152, ma: "BM090", ten: "Lê Văn Bình" },
  { id: 5100, ma: "VD01264", ten: "Trần Đức Minh" },
];

const KCV_CATALOG = [
  { id: 4584, ma: "VD01207", ten: "Vũ Văn Cường" },
];

function makeSignedDetails({
  id,
  nguoiKyId = LOGIN_NHAN_VIEN_ID,
  tenNguoiKy = "Lê Văn Bình",
  quyenKyId = 3,
} = {}) {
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

function makeNoiTruRecord(id = 566701, overrides = {}) {
  return {
    id,
    diaChi: "  Số 10, Phố Tràng Thi,  \n Hoàn Kiếm, Hà Nội ",
    ...overrides,
  };
}

function makeChuyenVienRecord(id = 566701, overrides = {}) {
  return {
    id: 48801,
    nbDotDieuTriId: id,
    soPhieu: "26001/2026/GCT",
    vienChuyenDenId: 1264,
    vienChuyenDen: {
      id: 1264,
      ten: "Bệnh viện Hữu nghị Việt Đức",
    },
    ...overrides,
  };
}

function makeDualModePhieuIn({
  patientId = "566701",
  p036Signed = false,
  p036Empty = false,
  p060Signed = false,
  p060Empty = false,
  p1324Signed = false,
  p1324Empty = false,
  p025Entries = null,
  p025Signed = false,
  p025Empty = false,
  p054Signed = false,
  p054Exists = false,
} = {}) {
  const data = [
    {
      id: 155,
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
              soPhieu: String(patientId),
              soCapKy: 2,
              trangThai: p036Signed ? 10 : 0,
              lichSuKyId: p036Signed ? 3415001 : null,
              dsChuKy: p036Signed ? makeSignedDetails({ id: 3415001 }) : [],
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
        : [
            {
              baoCaoId: 130,
              maBaoCao: "giay_chung_nhan_phau_thuat",
              maPhieu: "P060",
              soPhieu: "20389027",
              soCapKy: 2,
              trangThai: p060Signed ? 10 : 0,
              lichSuKyId: p060Signed ? 3415002 : null,
              dsChuKy: p060Signed ? makeSignedDetails({ id: 3415002 }) : [],
              thoiGianThucHien: "2026-12-01T15:44:19+07:00",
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
              soPhieu: String(patientId),
              soCapKy: 1,
              trangThai: p1324Signed ? 10 : 0,
              lichSuKyId: p1324Signed ? 3415003 : null,
              dsChuKy: p1324Signed ? makeSignedDetails({ id: 3415003 }) : [],
            },
          ],
    },
    {
      id: 91,
      ma: "P025",
      ten: "Đơn thuốc [HC - RV]",
      baoCaoId: 124,
      maBaoCao: "don_thuoc",
      dsSoPhieu: p025Empty
        ? []
        : p025Entries ?? [
            {
              baoCaoId: 124,
              maBaoCao: "don_thuoc",
              maPhieu: "P025",
              soPhieu: "2889428",
              soCapKy: 1,
              trangThai: p025Signed ? 10 : 0,
              lichSuKyId: p025Signed ? 3415085 : null,
              dsChuKy: p025Signed ? makeSignedDetails({ id: 3415085 }) : [],
              ten1: "Lê Văn Bình",
              ten2: "Đơn thuốc nhà thuốc",
              thoiGianThucHien: "2026-12-03T15:21:19+07:00",
            },
          ],
    },
  ];

  if (p054Exists) {
    data.push({
      id: 7,
      ma: "P054",
      baoCaoId: 7,
      maBaoCao: "EMR_BA072",
      dsSoPhieu: [
        {
          baoCaoId: 7,
          maBaoCao: "EMR_BA072",
          maPhieu: "P054",
          soPhieu: "48801",
          soCapKy: 1,
          trangThai: p054Signed ? 10 : 0,
          lichSuKyId: p054Signed ? 3415099 : null,
          ten1: "Bệnh viện Hữu nghị Việt Đức",
          thoiGianThucHien: "2026-12-03T11:00:00+07:00",
          dsChuKy: p054Signed
            ? makeSignedDetails({
                id: 3415099,
                nguoiKyId: 4584,
                tenNguoiKy: "Vũ Văn Cường",
                quyenKyId: 2202,
              })
            : [],
        },
      ],
    });
  }

  return { code: 0, data };
}

describe("v5.3 Phase 02: Background P025 Prescription Signing & Mode-Parameterized 4-Form Pipeline", () => {
  it("1. replays ganki-donthuoc (BN 566701: P036 + P060 + skipped P1324 + P025) with 0 KCV/chuyen-vien/settings calls", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });
    const settingsStorage = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        hospitalDirectorCode: "INVALID_SHOULD_BE_IGNORED",
      },
    });

    const calls = [];
    const signedSet = new Set();
    const expectedUri = `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/566701`;

    const result = await signDischargeFourForms(
      "566701",
      {},
      {
        storage,
        settingsStorage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          const parsedBody = options.body ? JSON.parse(options.body) : null;
          calls.push({ method, url, headers: options.headers || {}, body: parsedBody });

          if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/noi-tru/566701`) {
            return createJsonResponse({ code: 0, data: makeNoiTruRecord(566701) });
          }
          if (
            url ===
            `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/566701?${FOUR_FORM_PHIEU_IN_QUERY}`
          ) {
            return createJsonResponse(
              makeDualModePhieuIn({
                patientId: "566701",
                p036Signed: signedSet.has("P036"),
                p060Signed: signedSet.has("P060"),
                p1324Empty: true,
                p025Signed: signedSet.has("P025"),
              })
            );
          }
          if (
            url ===
            `${HIS_API_ORIGIN}/api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`
          ) {
            return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
          }
          if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-ra-vien/566701`) {
            return createJsonResponse({ code: 0, data: { id: 29960810 } });
          }
          if (
            url ===
            `${HIS_API_ORIGIN}/api/his/v1/nb-dv-cdha-tdcn-pt-tt/pt-tt/giay-chung-nhan-pt-tt?nbDotDieuTriId=566701&soPhieu=20389027`
          ) {
            return createJsonResponse({ code: 0, data: [{ id: 29960820 }] });
          }
          if (
            url ===
            `${HIS_API_ORIGIN}/api/his/v1/nb-dv-thuoc/don-thuoc?nbDotDieuTriId=566701&dsDonThuocId=2889428&maPhieuIn=P025&maViTri=00101`
          ) {
            return createJsonResponse({
              code: 0,
              data: [
                {
                  id: 29960860,
                  baoCaoId: 124,
                  maBaoCao: "don_thuoc",
                  soPhieu: "2889428",
                },
              ],
            });
          }
          if (url === `${HIS_API_ORIGIN}/api/his/v1/nv-lich-su-ky/trinh-ky` && method === "POST") {
            if (parsedBody.baoCaoDaInId === 29960810) {
              signedSet.add("P036");
              return createJsonResponse({ code: 0, data: { id: 3415001 } });
            }
            if (parsedBody.baoCaoDaInId === 29960820) {
              signedSet.add("P060");
              return createJsonResponse({ code: 0, data: { id: 3415002 } });
            }
            if (parsedBody.baoCaoDaInId === 29960860) {
              signedSet.add("P025");
              return createJsonResponse({ code: 0, data: { id: 3415085 } });
            }
          }
          throw new Error(`Unexpected request in BN 566701 replay: ${method} ${url}`);
        },
      }
    );

    assert.equal(result.ok, true);
    assert.equal(result.status, "signed_available");
    assert.equal(result.verified, true);
    assert.equal(result.data.mode, DISCHARGE_MODES.RA_VIEN);
    assert.equal(result.data.allFourSigned, false);
    assert.equal(result.data.existingFormsCount, 3);
    assert.equal(result.data.signedFormsCount, 3);
    assert.deepEqual(result.data.skippedMissingForms, ["P1324"]);
    assert.deepEqual(result.data.alreadySignedForms, []);
    assert.deepEqual(
      result.data.completedForms.map((item) => ({
        formCode: item.formCode,
        soPhieu: item.soPhieu,
        baoCaoDaInId: item.baoCaoDaInId,
        multiItem: item.multiItem,
      })),
      [
        { formCode: "P036", soPhieu: null, baoCaoDaInId: 29960810, multiItem: false },
        { formCode: "P060", soPhieu: "20389027", baoCaoDaInId: 29960820, multiItem: true },
        { formCode: "P025", soPhieu: "2889428", baoCaoDaInId: 29960860, multiItem: true },
      ]
    );
    assert.equal(result.data.assignedDirectorSigner, null);
    assert.equal(result.data.loggedInSigner.nhanVienId, LOGIN_NHAN_VIEN_ID);
    assert.match(result.message, /P036, P060 \(20389027\), P025 \(2889428\)/);
    assert.match(result.message, /Bỏ qua tờ chưa phát sinh: P1324/);

    // Zero KCV (2202), zero /nb-chuyen-vien, zero settings storage reads in RA_VIEN mode
    assert.equal(calls.some((c) => c.url.includes("dsQuyenKyId=2202")), false);
    assert.equal(calls.some((c) => c.url.includes("/nb-chuyen-vien")), false);
    assert.equal(settingsStorage.getCalls.length, 0);

    // Exact sequential HTTP call timeline
    const timeline = calls.map((c) => {
      const u = new URL(c.url);
      return `${c.method} ${u.pathname}${u.search}`;
    });
    assert.deepEqual(timeline, [
      "GET /api/his/v1/nb-dot-dieu-tri/noi-tru/566701",
      `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/566701?${FOUR_FORM_PHIEU_IN_QUERY}`,
      "GET /api/his/v1/dm-nhan-vien-quyen-ky/nhan-vien?dsQuyenKyId=3",
      "GET /api/his/v1/nb-dot-dieu-tri/phieu-ra-vien/566701",
      "POST /api/his/v1/nv-lich-su-ky/trinh-ky",
      "GET /api/his/v1/nb-dv-cdha-tdcn-pt-tt/pt-tt/giay-chung-nhan-pt-tt?nbDotDieuTriId=566701&soPhieu=20389027",
      "POST /api/his/v1/nv-lich-su-ky/trinh-ky",
      "GET /api/his/v1/nb-dv-thuoc/don-thuoc?nbDotDieuTriId=566701&dsDonThuocId=2889428&maPhieuIn=P025&maViTri=00101",
      "POST /api/his/v1/nv-lich-su-ky/trinh-ky",
      `GET /api/his/v1/nb-dot-dieu-tri/phieu-in/566701?${FOUR_FORM_PHIEU_IN_QUERY}`,
    ]);

    const trinhKyCalls = calls.filter((c) => c.method === "POST");
    for (const req of trinhKyCalls) {
      assert.equal(req.headers.uri, expectedUri);
      assert.equal(req.headers["Content-Type"], "application/json");
    }
    assert.deepEqual(
      trinhKyCalls.map((c) => c.body),
      [
        { baoCaoDaInId: 29960810, trinhKyVaiTroId: null, nguoiKyId: 11152 },
        { baoCaoDaInId: 29960820, trinhKyVaiTroId: null, nguoiKyId: 11152 },
        { baoCaoDaInId: 29960860, trinhKyVaiTroId: null, nguoiKyId: 11152 },
      ]
    );
  });

  it("2. completes full 4/4 RA_VIEN (signed_all + allFourSigned=true) and enforces idempotent already_signed repeat", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });
    const signedSet = new Set();

    const makeFetch = () => async (url, options = {}) => {
      const method = options.method || "GET";
      if (url.includes("/noi-tru/")) {
        return createJsonResponse({ code: 0, data: makeNoiTruRecord(566701) });
      }
      if (url.includes("/phieu-in/")) {
        return createJsonResponse(
          makeDualModePhieuIn({
            patientId: "566701",
            p036Signed: signedSet.has("P036"),
            p060Signed: signedSet.has("P060"),
            p1324Signed: signedSet.has("P1324"),
            p025Signed: signedSet.has("P025"),
          })
        );
      }
      if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
        return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
      }
      if (url.includes("/phieu-ra-vien/")) return createJsonResponse({ code: 0, data: { id: 101 } });
      if (url.includes("giay-chung-nhan-pt-tt")) return createJsonResponse({ code: 0, data: [{ id: 102 }] });
      if (url.includes("/phieu-hen-kham/")) return createJsonResponse({ code: 0, data: { id: 103 } });
      if (url.includes("/nb-dv-thuoc/don-thuoc")) return createJsonResponse({ code: 0, data: [{ id: 104 }] });
      if (url.endsWith("/nv-lich-su-ky/trinh-ky") && method === "POST") {
        const body = JSON.parse(options.body);
        if (body.baoCaoDaInId === 101) signedSet.add("P036");
        if (body.baoCaoDaInId === 102) signedSet.add("P060");
        if (body.baoCaoDaInId === 103) signedSet.add("P1324");
        if (body.baoCaoDaInId === 104) signedSet.add("P025");
        return new Response("", { status: 200 });
      }
      throw new Error(`Unexpected call in 4/4 RA_VIEN: ${method} ${url}`);
    };

    const firstRes = await signDischargeFourForms(
      "566701",
      {},
      { storage, nowMs: VALID_NOW_MS, fetchImpl: makeFetch() }
    );

    assert.equal(firstRes.ok, true);
    assert.equal(firstRes.status, "signed_all");
    assert.equal(firstRes.verified, true);
    assert.equal(firstRes.data.allFourSigned, true);
    assert.equal(firstRes.data.existingFormsCount, 4);
    assert.equal(firstRes.data.signedFormsCount, 4);
    assert.deepEqual(
      firstRes.data.completedForms.map((f) => f.formCode),
      ["P036", "P060", "P1324", "P025"]
    );
    assert.deepEqual(firstRes.data.skippedMissingForms, []);

    // Repeat call when all 4 are signed -> zero permission/write/post-check calls
    const repeatCalls = [];
    const repeatRes = await signDischargeFourForms(
      "566701",
      {},
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          repeatCalls.push(`${options.method || "GET"} ${url}`);
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord(566701) });
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makeDualModePhieuIn({
                patientId: "566701",
                p036Signed: true,
                p060Signed: true,
                p1324Signed: true,
                p025Signed: true,
              })
            );
          }
          throw new Error(`Repeat already_signed must not call extra endpoint: ${url}`);
        },
      }
    );

    assert.equal(repeatRes.ok, true);
    assert.equal(repeatRes.status, "already_signed");
    assert.equal(repeatRes.verified, true);
    assert.equal(repeatRes.data.allFourSigned, true);
    assert.deepEqual(repeatRes.data.alreadySignedForms, ["P036", "P060", "P1324", "P025"]);
    assert.equal(repeatRes.message, "Cả 4 tờ ra viện (P036, P060, P1324, P025) đã được gán ký.");
    assert.equal(repeatCalls.length, 2);
  });

  it("3. handles multi-prescription P025 (unsigned-only + per-soPhieu verification) and fail-fast on item #2 / empty render / blank soPhieu", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });

    // A: 2 P025 prescriptions (Rx1 already signed, Rx2 unsigned) -> signs ONLY Rx2 and verifies via signedItems
    const signedRx = new Set(["2889401"]);
    const renderedRxIds = [];
    const trinhKyBodiesA = [];

    const resA = await signDischargeFourForms(
      "566701",
      {},
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord(566701) });
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makeDualModePhieuIn({
                patientId: "566701",
                p036Signed: true,
                p060Signed: true,
                p1324Signed: true,
                p025Entries: [
                  {
                    baoCaoId: 124,
                    maBaoCao: "don_thuoc",
                    maPhieu: "P025",
                    soPhieu: "2889401",
                    trangThai: 10,
                    lichSuKyId: 3415001,
                    dsChuKy: makeSignedDetails({ id: 3415001 }),
                  },
                  {
                    baoCaoId: 124,
                    maBaoCao: "don_thuoc",
                    maPhieu: "P025",
                    soPhieu: "2889402",
                    trangThai: signedRx.has("2889402") ? 10 : 0,
                    lichSuKyId: signedRx.has("2889402") ? 3415002 : null,
                    dsChuKy: signedRx.has("2889402") ? makeSignedDetails({ id: 3415002 }) : [],
                  },
                ],
              })
            );
          }
          if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
            return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
          }
          if (url.includes("/nb-dv-thuoc/don-thuoc")) {
            const rxId = new URL(url).searchParams.get("dsDonThuocId");
            renderedRxIds.push(rxId);
            return createJsonResponse({ code: 0, data: [{ id: 7702 }] });
          }
          if (url.endsWith("/nv-lich-su-ky/trinh-ky") && method === "POST") {
            const body = JSON.parse(options.body);
            trinhKyBodiesA.push(body);
            if (body.baoCaoDaInId === 7702) signedRx.add("2889402");
            return createJsonResponse({ code: 0, data: { id: 3415002 } });
          }
          throw new Error(`Unexpected call in multi-Rx A: ${method} ${url}`);
        },
      }
    );

    assert.equal(resA.ok, true);
    assert.equal(resA.status, "signed_all");
    assert.equal(resA.verified, true);
    assert.deepEqual(renderedRxIds, ["2889402"]);
    assert.deepEqual(trinhKyBodiesA, [{ baoCaoDaInId: 7702, trinhKyVaiTroId: null, nguoiKyId: 11152 }]);
    assert.equal(resA.data.forms.P025.totalCount, 2);
    assert.equal(resA.data.forms.P025.signedCount, 2);
    assert.deepEqual(resA.data.alreadySignedForms, ["P036", "P060", "P1324"]);

    // B: 2 unsigned P025 prescriptions, item #2 fails on trinh-ky -> fail-fast with partial=true & post-check sync
    const signedRxB = new Set();
    const failRes = await signDischargeFourForms(
      "566701",
      {},
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord(566701) });
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makeDualModePhieuIn({
                patientId: "566701",
                p036Signed: true,
                p060Signed: true,
                p1324Signed: true,
                p025Entries: [
                  {
                    baoCaoId: 124,
                    maBaoCao: "don_thuoc",
                    maPhieu: "P025",
                    soPhieu: "2889411",
                    trangThai: signedRxB.has("2889411") ? 10 : 0,
                    lichSuKyId: signedRxB.has("2889411") ? 3415011 : null,
                    dsChuKy: signedRxB.has("2889411") ? makeSignedDetails({ id: 3415011 }) : [],
                  },
                  {
                    baoCaoId: 124,
                    maBaoCao: "don_thuoc",
                    maPhieu: "P025",
                    soPhieu: "2889412",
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
          if (url.includes("/nb-dv-thuoc/don-thuoc")) {
            const rxId = new URL(url).searchParams.get("dsDonThuocId");
            return createJsonResponse({ code: 0, data: [{ id: rxId === "2889411" ? 8811 : 8812 }] });
          }
          if (url.endsWith("/nv-lich-su-ky/trinh-ky") && method === "POST") {
            const body = JSON.parse(options.body);
            if (body.baoCaoDaInId === 8811) {
              signedRxB.add("2889411");
              return createJsonResponse({ code: 0, data: { id: 3415011 } });
            }
            if (body.baoCaoDaInId === 8812) {
              return createJsonResponse({ code: 500, message: "Lỗi ký đơn thuốc #2 từ HIS" });
            }
          }
          throw new Error(`Unexpected call in multi-Rx fail B: ${method} ${url}`);
        },
      }
    );

    assert.equal(failRes.ok, false);
    assert.equal(failRes.partial, true);
    assert.equal(failRes.code, "HIS_BUSINESS_ERROR");
    assert.equal(failRes.hisCode, 500);
    assert.equal(failRes.failedForm, PRESCRIPTION_FORM_CODE);
    assert.equal(failRes.failedSoPhieu, "2889412");
    assert.equal(failRes.completedForms.length, 1);
    assert.equal(failRes.completedForms[0].soPhieu, "2889411");
    assert.equal(failRes.data.forms.P025.signedCount, 1);
    assert.equal(failRes.data.forms.P025.totalCount, 2);
    assert.equal(failRes.data.forms.P025.signed, false);
    assert.match(failRes.message, /P025 \(2889411\)/);
    assert.match(failRes.message, /P025 \(số phiếu 2889412\)/);

    // C: Empty don-thuoc data: [] -> fail-fast API_ERROR naming P025 & soPhieu
    const emptyRenderRes = await signDischargeFourForms(
      "566701",
      {},
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url) => {
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord(566701) });
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makeDualModePhieuIn({
                patientId: "566701",
                p036Signed: true,
                p060Signed: true,
                p1324Signed: true,
              })
            );
          }
          if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
            return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
          }
          if (url.includes("/nb-dv-thuoc/don-thuoc")) {
            return createJsonResponse({ code: 0, data: [] });
          }
          throw new Error(`Unexpected call in empty P025 render: ${url}`);
        },
      }
    );
    assert.equal(emptyRenderRes.ok, false);
    assert.equal(emptyRenderRes.code, "API_ERROR");
    assert.equal(emptyRenderRes.failedForm, "P025");
    assert.equal(emptyRenderRes.failedSoPhieu, "2889428");

    // D: Blank soPhieu on P025 fails fast without calling don-thuoc
    const blankCalls = [];
    const blankRes = await signDischargeFourForms(
      "566701",
      {},
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url) => {
          blankCalls.push(url);
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord(566701) });
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makeDualModePhieuIn({
                patientId: "566701",
                p036Signed: true,
                p060Signed: true,
                p1324Signed: true,
                p025Entries: [
                  {
                    baoCaoId: 124,
                    maBaoCao: "don_thuoc",
                    maPhieu: "P025",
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
          throw new Error(`Unexpected call for blank P025 soPhieu: ${url}`);
        },
      }
    );
    assert.equal(blankRes.ok, false);
    assert.equal(blankRes.code, "API_ERROR");
    assert.equal(blankRes.failedForm, "P025");
    assert.equal(blankRes.failedSoPhieu, null);
    assert.equal(blankCalls.some((u) => u.includes("/nb-dv-thuoc/don-thuoc")), false);
  });

  it("4. handles missing P025 (signed_available & already_signed_available) and all-4-missing chart (no_available_forms, 0 writes)", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });

    // A: Missing P025 -> signs P036, P060, P1324 without blocking; skippedMissingForms=["P025"]
    const signedA = new Set();
    const callsA = [];
    const resA = await signDischargeFourForms(
      "566701",
      {},
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          callsA.push(`${options.method || "GET"} ${url}`);
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord(566701) });
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makeDualModePhieuIn({
                patientId: "566701",
                p036Signed: signedA.has("P036"),
                p060Signed: signedA.has("P060"),
                p1324Signed: signedA.has("P1324"),
                p025Empty: true,
              })
            );
          }
          if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
            return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
          }
          if (url.includes("/phieu-ra-vien/")) return createJsonResponse({ code: 0, data: { id: 201 } });
          if (url.includes("giay-chung-nhan-pt-tt")) return createJsonResponse({ code: 0, data: [{ id: 202 }] });
          if (url.includes("/phieu-hen-kham/")) return createJsonResponse({ code: 0, data: { id: 203 } });
          if (url.endsWith("/nv-lich-su-ky/trinh-ky")) {
            const body = JSON.parse(options.body);
            if (body.baoCaoDaInId === 201) signedA.add("P036");
            if (body.baoCaoDaInId === 202) signedA.add("P060");
            if (body.baoCaoDaInId === 203) signedA.add("P1324");
            return new Response("", { status: 200 });
          }
          throw new Error(`Unexpected call when P025 missing: ${url}`);
        },
      }
    );

    assert.equal(resA.ok, true);
    assert.equal(resA.status, "signed_available");
    assert.equal(resA.verified, true);
    assert.equal(resA.data.allFourSigned, false);
    assert.deepEqual(resA.data.skippedMissingForms, ["P025"]);
    assert.deepEqual(
      resA.data.completedForms.map((c) => c.formCode),
      ["P036", "P060", "P1324"]
    );
    assert.equal(callsA.some((c) => c.includes("/nb-dv-thuoc/don-thuoc")), false);

    // B: Earlier forms already signed + P025 missing -> already_signed_available with 0 writes/perm calls
    const callsB = [];
    const resB = await signDischargeFourForms(
      "566701",
      {},
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          callsB.push(`${options.method || "GET"} ${url}`);
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord(566701) });
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makeDualModePhieuIn({
                patientId: "566701",
                p036Signed: true,
                p060Signed: true,
                p1324Signed: true,
                p025Empty: true,
              })
            );
          }
          throw new Error(`Unexpected extra call in already_signed_available: ${url}`);
        },
      }
    );

    assert.equal(resB.ok, true);
    assert.equal(resB.status, "already_signed_available");
    assert.equal(resB.verified, true);
    assert.equal(resB.data.allFourSigned, false);
    assert.deepEqual(resB.data.alreadySignedForms, ["P036", "P060", "P1324"]);
    assert.deepEqual(resB.data.skippedMissingForms, ["P025"]);
    assert.match(resB.message, /Các tờ ra viện hiện có đã được gán ký trước đó/);
    assert.match(resB.message, /Bỏ qua tờ chưa phát sinh: P025/);
    assert.equal(callsB.length, 2);

    // C: All 4 RA_VIEN forms missing on HIS -> status="no_available_forms", 0 permission/write calls
    const callsC = [];
    const resC = await signDischargeFourForms(
      "566701",
      {},
      {
        storage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          callsC.push(`${options.method || "GET"} ${url}`);
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord(566701) });
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makeDualModePhieuIn({
                patientId: "566701",
                p036Empty: true,
                p060Empty: true,
                p1324Empty: true,
                p025Empty: true,
              })
            );
          }
          throw new Error(`Unexpected extra call in no_available_forms: ${url}`);
        },
      }
    );

    assert.equal(resC.ok, true);
    assert.equal(resC.status, "no_available_forms");
    assert.equal(resC.verified, true);
    assert.equal(resC.data.allFourSigned, false);
    assert.equal(resC.data.existingFormsCount, 0);
    assert.deepEqual(resC.data.alreadySignedForms, []);
    assert.deepEqual(resC.data.completedForms, []);
    assert.deepEqual(resC.data.skippedMissingForms, ["P036", "P060", "P1324", "P025"]);
    assert.equal(
      resC.message,
      "Chưa có tờ nào trong nhóm 4 tờ ra viện (P036, P060, P1324, P025) phát sinh trên HIS."
    );
    assert.equal(callsC.length, 2);
  });

  it("5. validates perm-3 failure, 5-form getReferralStatus + modeSummaries, message routing, in-flight lock, dual-origin & CHUYEN_TUYEN compatibility", async () => {
    const storage = createTrackedStorage({
      [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN,
      [getBearerTokenStorageKey(HIS_VDUH_API_ORIGIN)]: VDUH_TOKEN,
    });

    // A: Missing dsQuyenKyId=3 stops before any render/trinh-ky
    const noPermToken = createFakeJwt({
      nhanVienId: 7777,
      user_name: "NO_PERM",
      full_name: "Bác sĩ Không Quyền",
      exp: VALID_EXP_SEC,
    });
    const permCalls = [];
    const permRes = await signDischargeFourForms(
      "566701",
      {},
      {
        storage: createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: noPermToken }),
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          permCalls.push(`${options.method || "GET"} ${url}`);
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord(566701) });
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(makeDualModePhieuIn({ patientId: "566701" }));
          }
          if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
            return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
          }
          throw new Error(`Must not proceed past dsQuyenKyId=3: ${url}`);
        },
      }
    );
    assert.equal(permRes.ok, false);
    assert.equal(permRes.partial, false);
    assert.equal(permRes.code, "SIGNER_MISSING_LOGIN_PERMISSION");
    assert.equal(permRes.failedForm, "P036");
    assert.equal(permCalls.length, 3);

    // B: getReferralStatus returns all 5 forms (P054 + P025) and modeSummaries in 1 parallel RTT
    const statusRes = await getReferralStatus("566701", {
      storage,
      nowMs: VALID_NOW_MS,
      mode: DISCHARGE_MODES.RA_VIEN,
      fetchImpl: async (url) => {
        if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord(566701) });
        if (url.includes("/nb-chuyen-vien?")) {
          return createJsonResponse({ code: 0, data: [makeChuyenVienRecord(566701)] });
        }
        if (url.includes("/phieu-in/")) {
          return createJsonResponse(
            makeDualModePhieuIn({
              patientId: "566701",
              p036Signed: true,
              p060Signed: true,
              p1324Signed: true,
              p025Signed: true,
              p054Exists: true,
              p054Signed: false,
            })
          );
        }
        throw new Error(`Unexpected URL in getReferralStatus: ${url}`);
      },
    });
    assert.equal(statusRes.ok, true);
    assert.equal(statusRes.data.mode, DISCHARGE_MODES.RA_VIEN);
    assert.equal(statusRes.data.forms.P025.exists, true);
    assert.equal(statusRes.data.forms.P025.signed, true);
    assert.equal(statusRes.data.forms.P054.exists, true);
    assert.equal(statusRes.data.forms.P054.signed, false);
    assert.deepEqual(statusRes.data.modeSummaries, {
      ra_vien: { signedFormsCount: 4, existingFormsCount: 4, allFourSigned: true },
      chuyen_tuyen: { signedFormsCount: 3, existingFormsCount: 4, allFourSigned: false },
    });
    assert.equal(statusRes.data.allFourSigned, true);

    // C: createMessageHandler routing SIGN_DISCHARGE_FOUR_FORMS, GET_REFERRAL_STATUS (with mode),
    //    concurrent referralInFlightMap deduplication across RA_VIEN / CHUYEN_TUYEN, and dual-origin vduh
    const referralInFlightMap = new Map();
    let releasePermGate;
    const permGate = new Promise((resolve) => {
      releasePermGate = resolve;
    });
    let trinhKyCount = 0;
    const vduhRequests = [];
    const signedVduh = new Set();

    const handler = createMessageHandler({
      storage,
      runtimeId: "ext-v53",
      nowMs: VALID_NOW_MS,
      referralInFlightMap,
      fetchImpl: async (url, options = {}) => {
        const method = options.method || "GET";
        vduhRequests.push({ method, url, headers: options.headers || {} });
        assert.equal(new URL(url).origin, HIS_VDUH_API_ORIGIN);
        assert.equal(options.headers?.Authorization, `Bearer ${VDUH_TOKEN}`);

        if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord(566701) });
        if (url.includes("/nb-chuyen-vien?")) {
          return createJsonResponse({ code: 0, data: [makeChuyenVienRecord(566701)] });
        }
        if (url.includes("/phieu-in/")) {
          return createJsonResponse(
            makeDualModePhieuIn({
              patientId: "566701",
              p036Signed: true,
              p060Signed: true,
              p1324Signed: true,
              p025Signed: signedVduh.has("P025"),
              p054Exists: true,
              p054Signed: false,
            })
          );
        }
        if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
          await permGate;
          return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
        }
        if (url.includes("/nb-dv-thuoc/don-thuoc")) {
          return createJsonResponse({ code: 0, data: [{ id: 9201 }] });
        }
        if (url.endsWith("/nv-lich-su-ky/trinh-ky") && method === "POST") {
          trinhKyCount += 1;
          signedVduh.add("P025");
          return new Response("", { status: 200 });
        }
        throw new Error(`Unexpected vduh call: ${method} ${url}`);
      },
    });

    // Unauthorized sender rejected
    const forbidden = [];
    assert.equal(
      handler(
        { type: MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS, nbDotDieuTriId: "566701" },
        { origin: "https://evil.invalid" },
        (res) => forbidden.push(res)
      ),
      false
    );
    assert.equal(forbidden[0].code, "FORBIDDEN");

    // Concurrent SIGN_DISCHARGE_FOUR_FORMS + SIGN_REFERRAL_FOUR_FORMS share referralInFlightMap lock
    const p1 = new Promise((resolve) => {
      assert.equal(
        handler(
          {
            type: MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS,
            nbDotDieuTriId: "566701",
            hisOrigin: HIS_VDUH_ORIGIN,
          },
          { id: "ext-v53" },
          resolve
        ),
        true
      );
    });
    const p2 = new Promise((resolve) => {
      assert.equal(
        handler(
          {
            type: MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS,
            nbDotDieuTriId: "566701",
          },
          { origin: HIS_VDUH_ORIGIN },
          resolve
        ),
        true
      );
    });

    await new Promise((r) => setTimeout(r, 10));
    assert.equal(referralInFlightMap.size, 1);
    assert.equal(referralInFlightMap.has(`${HIS_VDUH_API_ORIGIN}::566701`), true);

    releasePermGate();
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.ok, true);
    assert.equal(r1.status, "signed_all");
    assert.equal(r1.data.mode, DISCHARGE_MODES.RA_VIEN);
    assert.deepEqual(r1, r2);
    assert.equal(trinhKyCount, 1);
    assert.equal(referralInFlightMap.size, 0);

    const trinhKyReq = vduhRequests.find((r) => r.method === "POST");
    assert.equal(
      trinhKyReq.headers.uri,
      `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/566701`
    );

    // GET_REFERRAL_STATUS forwards optional message.mode
    const statusMsgRes = await new Promise((resolve) => {
      assert.equal(
        handler(
          {
            type: MESSAGE_TYPES.GET_REFERRAL_STATUS,
            nbDotDieuTriId: "566701",
            mode: DISCHARGE_MODES.CHUYEN_TUYEN,
            hisOrigin: HIS_VDUH_ORIGIN,
          },
          { id: "ext-v53" },
          resolve
        ),
        true
      );
    });
    assert.equal(statusMsgRes.ok, true);
    assert.equal(statusMsgRes.data.mode, DISCHARGE_MODES.CHUYEN_TUYEN);
    assert.equal(statusMsgRes.data.allFourSigned, false);

    // D: CHUYEN_TUYEN regression sanity check via signReferralFourForms
    const settingsStorage = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        hospitalDirectorCode: "VD01207",
        hospitalDirectorName: "Vũ Văn Cường",
      },
    });
    const signedRef = new Set();
    const refRes = await signReferralFourForms(
      "566701",
      {},
      {
        storage,
        settingsStorage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async (url, options = {}) => {
          const method = options.method || "GET";
          if (url.includes("/noi-tru/")) return createJsonResponse({ code: 0, data: makeNoiTruRecord(566701) });
          if (url.includes("/nb-chuyen-vien?")) {
            return createJsonResponse({ code: 0, data: [makeChuyenVienRecord(566701)] });
          }
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(
              makeDualModePhieuIn({
                patientId: "566701",
                p036Signed: true,
                p060Signed: true,
                p1324Signed: true,
                p025Empty: true,
                p054Exists: true,
                p054Signed: signedRef.has(REFERRAL_FORM_CODE),
              })
            );
          }
          if (url.includes(`dsQuyenKyId=${REFERRAL_SIGN_PERMISSION_ID}`)) {
            return createJsonResponse({ code: 0, data: KCV_CATALOG });
          }
          if (url.includes("/phieu-chuyen-vien/48801")) {
            return createJsonResponse({ code: 0, data: { id: 9301 } });
          }
          if (url.endsWith("/nv-lich-su-ky/trinh-ky") && method === "POST") {
            signedRef.add(REFERRAL_FORM_CODE);
            return new Response("", { status: 200 });
          }
          throw new Error(`Unexpected call in CHUYEN_TUYEN regression: ${method} ${url}`);
        },
      }
    );
    assert.equal(refRes.ok, true);
    assert.equal(refRes.status, "signed_all");
    assert.equal(refRes.data.mode, DISCHARGE_MODES.CHUYEN_TUYEN);
    assert.equal(refRes.data.assignedDirectorSigner.ma, "VD01207");
    assert.deepEqual(
      refRes.data.completedForms.map((c) => c.formCode),
      ["P054"]
    );
  });
});
