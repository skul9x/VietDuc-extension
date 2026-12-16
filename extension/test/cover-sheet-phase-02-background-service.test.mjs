import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  COVER_SHEET_API_PATH,
  COVER_SHEET_FORM_CODE,
  COVER_SHEET_REPORT_CODE,
  COVER_SHEET_REPORT_ID,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PHIEU_IN_QUERY,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import {
  assignCoverSheetSigner,
  buildEditorGetUrl,
  getCoverSheetStatus,
  requestHisApi,
} from "../src/background/cover-sheet-service.js";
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

function createPhieuInResponse({ signed = false, withDsChuKyOnly = false, includeP478 = true, soCapKy = 1 } = {}) {
  const data = [
    {
      id: 316,
      ma: "P035",
      baoCaoId: 331,
      maBaoCao: "EMR_BA254",
      kySo: true,
      khongIn: false,
      apiBaoCao: COVER_SHEET_API_PATH,
      dsSoPhieu: [
        {
          baoCaoId: 331,
          maBaoCao: "EMR_BA254",
          maPhieu: "P035",
          soPhieu: "582732",
          trangThai: 0,
        },
      ],
    },
  ];

  if (includeP478) {
    let p478Entry;
    if (signed) {
      p478Entry = {
        baoCaoId: COVER_SHEET_REPORT_ID,
        maBaoCao: COVER_SHEET_REPORT_CODE,
        maPhieu: COVER_SHEET_FORM_CODE,
        soPhieu: "582732",
        soCapKy,
        trangThai: 10,
        lichSuKyId: 3235452,
        dsChuKy: [
          {
            chuKySo: 1,
            viTri: 1,
            id: 3235452,
            nguoiKyId: 11152,
            tenNguoiKy: "Lê Văn Bình",
            trangThai: 10,
            fileTruocKy: "ky/2026-11-26/truoc-ky/abc/EMR_BA001.1.xml",
            fileSauKy: null,
          },
        ],
      };
    } else if (withDsChuKyOnly) {
      p478Entry = {
        baoCaoId: COVER_SHEET_REPORT_ID,
        maBaoCao: COVER_SHEET_REPORT_CODE,
        maPhieu: COVER_SHEET_FORM_CODE,
        soPhieu: "582732",
        soCapKy,
        trangThai: 0,
        dsChuKy: [
          {
            chuKySo: 1,
            viTri: 1,
            id: 998811,
            nguoiKyId: 11152,
            tenNguoiKy: "Lê Văn Bình",
            trangThai: 10,
          },
        ],
      };
    } else {
      p478Entry = {
        baoCaoId: COVER_SHEET_REPORT_ID,
        maBaoCao: COVER_SHEET_REPORT_CODE,
        maPhieu: COVER_SHEET_FORM_CODE,
        soPhieu: "582732",
        soCapKy,
        trangThai: 0,
      };
    }

    data.push({
      id: 1424,
      ma: COVER_SHEET_FORM_CODE,
      baoCaoId: COVER_SHEET_REPORT_ID,
      maBaoCao: COVER_SHEET_REPORT_CODE,
      kySo: true,
      khongIn: false,
      apiBaoCao: COVER_SHEET_API_PATH,
      dsSoPhieu: [p478Entry],
    });
  }

  return { code: 0, data };
}

function createCoverSheetRecord(overrides = {}) {
  return {
    id: 582732,
    baoCaoId: 1002,
    nbDotDieuTriId: 582732,
    soPhieu: "582732",
    tenNb: "LƯU THỊ HẬU",
    cdTruocPhauThuatId: null,
    cdTruocPhauThuat: null,
    cdSauPhauThuatId: null,
    cdSauPhauThuat: null,
    cdVaoDieuTriId: 15353,
    cdVaoDieuTri: {
      id: 15353,
      ma: "S06.00",
      ten: "Chấn động não, không có vết thương nội sọ hở",
    },
    benhAn: {
      id: 582732,
      dsCdChinhId: [15353],
    },
    lichSuKy: null,
    ...overrides,
  };
}

const VALID_NOW_MS = 1_700_000_000_000;
const VALID_EXP_SEC = Math.floor(VALID_NOW_MS / 1000) + 1800;
const VALID_TOKEN = createFakeJwt({
  nhanVienId: 11152,
  user_name: "BM090",
  full_name: "Lê Văn Bình",
  exp: VALID_EXP_SEC,
});

describe("Phase 02: Background Cover Sheet Signing Service & Message Routing", () => {
  it("executes 5-step assignCoverSheetSigner sequence with exact headers, conditional ICD fill, 1-level flattened trinh-ky, empty 200 OK handling, and post-check", async () => {
    const storage = createTrackedStorage({
      [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN,
    });
    const requests = [];
    let phieuInCalls = 0;
    const expectedEditorUrl =
      `${HIS_WEB_ORIGIN}/editor/bao-cao/EMR_BA001.1/582732` +
      "?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P478&nbDotDieuTriId=582732&baoCaoId=1002&khongIn=false";

    const fetchImpl = async (url, options = {}) => {
      requests.push({
        method: options.method,
        url,
        headers: options.headers,
        body: options.body ? JSON.parse(options.body) : null,
      });

      if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/582732?${PHIEU_IN_QUERY}`) {
        phieuInCalls += 1;
        return new Response(
          JSON.stringify(createPhieuInResponse({ signed: phieuInCalls >= 2 })),
          { status: 200 }
        );
      }

      if (url === buildEditorGetUrl("582732")) {
        return new Response(JSON.stringify({ code: 0, data: createCoverSheetRecord() }), {
          status: 200,
        });
      }

      if (url === `${HIS_API_ORIGIN}/${COVER_SHEET_API_PATH}/582732` && options.method === "PUT") {
        const putBody = JSON.parse(options.body);
        const hydrated = {
          ...putBody,
          id: 582732,
          baoCaoId: 1002,
          nbDotDieuTriId: 582732,
          cdTruocPhauThuatId: 15353,
          cdTruocPhauThuat: { id: 15353, ma: "S06.00", ten: "Chấn động não" },
          cdSauPhauThuatId: 15353,
          cdSauPhauThuat: { id: 15353, ma: "S06.00", ten: "Chấn động não" },
        };
        return new Response(JSON.stringify({ code: 0, data: hydrated }), { status: 200 });
      }

      if (url === `${HIS_API_ORIGIN}/api/his/v1/nv-lich-su-ky/trinh-ky` && options.method === "POST") {
        // Real HIS server returns 200 OK with empty 0-byte body
        return new Response("", { status: 200 });
      }

      return new Response("Not Found", { status: 404 });
    };

    const result = await assignCoverSheetSigner("582732", {
      fetchImpl,
      storage,
      nowMs: VALID_NOW_MS,
      uuidGenerator: () => "uuid-fixed-0001",
    });

    assert.equal(result.ok, true);
    assert.equal(result.status, "assigned");
    assert.equal(result.verified, true);
    assert.equal(result.data.patientId, "582732");
    assert.equal(result.data.signed, true);
    assert.equal(result.data.trangThai, 10);
    assert.equal(result.data.lichSuKyId, 3235452);
    assert.equal(result.data.signerName, "Lê Văn Bình");
    assert.equal(result.data.signerId, 11152);
    assert.equal(result.data.editorUrl, expectedEditorUrl);
    assert.deepEqual(result.data.filledDiagnoses, {
      filledPreOp: true,
      filledPostOp: true,
      primaryDiagnosisId: 15353,
    });
    assert.equal(JSON.stringify(result).includes(VALID_TOKEN), false);

    // Exact request sequence (including 201 Mục B fallback check)
    assert.deepEqual(
      requests.map((r) => `${r.method} ${new URL(r.url).pathname}`),
      [
        "GET /api/his/v1/nb-dot-dieu-tri/phieu-in/582732",
        "GET /api/his/v1/nb-dot-dieu-tri/phieu-in/582732",
        "GET /api/his/v1/nb-benh-an-to-bia/582732",
        "PUT /api/his/v1/nb-benh-an-to-bia/582732",
        "POST /api/his/v1/nv-lich-su-ky/trinh-ky",
        "GET /api/his/v1/nb-dot-dieu-tri/phieu-in/582732",
      ]
    );

    // Headers parity (indices 2=GET, 3=PUT, 4=POST after 200+201 phieu-in)
    for (const req of requests) {
      assert.equal(req.headers.Authorization, `Bearer ${VALID_TOKEN}`);
    }
    assert.equal(requests[2].headers.uri, expectedEditorUrl);
    assert.equal(requests[3].headers.uri, expectedEditorUrl);
    assert.equal(requests[3].headers["Content-Type"], "application/json");
    assert.equal(requests[4].headers.uri, expectedEditorUrl);
    assert.equal(requests[4].headers["Content-Type"], "application/json");

    // Conditional ICD fill in PUT
    assert.equal("id" in requests[3].body, false);
    assert.equal(requests[3].body.cdTruocPhauThuatId, "15353");
    assert.equal(requests[3].body.cdSauPhauThuatId, "15353");

    // Flattened duLieu & nguoiKyId in POST trinh-ky
    const postBody = requests[4].body;
    assert.equal(postBody.baoCaoId, 1002);
    assert.equal(postBody.chuKySo, 1);
    assert.equal(postBody.viTri, 1);
    assert.equal(postBody.nguoiKyId, 11152);
    assert.equal(postBody.duLieu.uniqKey, "uuid-fixed-0001");
    assert.equal(postBody.duLieu.cdTruocPhauThuat_ma, "S06.00");
    assert.equal(postBody.duLieu.cdSauPhauThuat_ma, "S06.00");
    assert.equal(postBody.duLieu.benhAn_id, 582732);
    assert.deepEqual(postBody.duLieu.cdTuVong, {});
    assert.deepEqual(postBody.duLieu.duLieu1, { thanhTien: null });
  });

  it("enforces 2-layer idempotency (Layer-1 phieu-in and Layer-2 nb-benh-an-to-bia.lichSuKy) with zero PUT/POST mutations", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });

    // Layer 1a: phieu-in trangThai: 10
    const layer1Calls = [];
    const layer1Result = await assignCoverSheetSigner("582732", {
      storage,
      nowMs: VALID_NOW_MS,
      fetchImpl: async (url, options) => {
        layer1Calls.push(options.method);
        return new Response(JSON.stringify(createPhieuInResponse({ signed: true })), { status: 200 });
      },
    });
    assert.equal(layer1Result.ok, true);
    assert.equal(layer1Result.status, "already_signed");
    assert.equal(layer1Result.data.lichSuKyId, 3235452);
    assert.equal(layer1Result.data.signerName, "Lê Văn Bình");
    assert.deepEqual(layer1Calls, ["GET", "GET"]);

    // Layer 1b: phieu-in Level-1 dsChuKy present even if trangThai === 0
    const dsChuKyCalls = [];
    const dsChuKyResult = await assignCoverSheetSigner("582732", {
      storage,
      nowMs: VALID_NOW_MS,
      fetchImpl: async (_url, options) => {
        dsChuKyCalls.push(options.method);
        return new Response(JSON.stringify(createPhieuInResponse({ withDsChuKyOnly: true })), {
          status: 200,
        });
      },
    });
    assert.equal(dsChuKyResult.ok, true);
    assert.equal(dsChuKyResult.status, "already_signed");
    assert.deepEqual(dsChuKyCalls, ["GET", "GET"]);

    // Layer 2: phieu-in unsigned, but nb-benh-an-to-bia has lichSuKy != null
    const layer2Calls = [];
    const layer2Result = await assignCoverSheetSigner("582732", {
      storage,
      nowMs: VALID_NOW_MS,
      fetchImpl: async (url, options) => {
        layer2Calls.push(`${options.method} ${new URL(url).pathname}`);
        if (url.includes("/phieu-in/")) {
          return new Response(JSON.stringify(createPhieuInResponse({ signed: false })), {
            status: 200,
          });
        }
        return new Response(
          JSON.stringify({
            code: 0,
            data: createCoverSheetRecord({
              lichSuKy: {
                id: 445566,
                dsChuKy: [{ chuKySo: 1, viTri: 1, nguoiKyId: 11152, tenNguoiKy: "Lê Văn Bình" }],
              },
            }),
          }),
          { status: 200 }
        );
      },
    });
    assert.equal(layer2Result.ok, true);
    assert.equal(layer2Result.status, "already_signed");
    assert.equal(layer2Result.data.lichSuKyId, 445566);
    assert.deepEqual(layer2Calls, [
      "GET /api/his/v1/nb-dot-dieu-tri/phieu-in/582732",
      "GET /api/his/v1/nb-dot-dieu-tri/phieu-in/582732",
      "GET /api/his/v1/nb-benh-an-to-bia/582732",
    ]);
  });

  it("deduplicates concurrent calls per patientId via inFlightMap and cleans up on completion or failure", async () => {
    const storage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });
    const inFlightMap = new Map();
    let putCount = 0;
    let postCount = 0;
    let releaseGet;
    const gate = new Promise((resolve) => {
      releaseGet = resolve;
    });

    const slowFetch = async (url, options = {}) => {
      if (url.includes("/phieu-in/")) {
        await gate;
        return new Response(
          JSON.stringify(createPhieuInResponse({ signed: postCount > 0 })),
          { status: 200 }
        );
      }
      if (options.method === "GET") {
        return new Response(JSON.stringify({ code: 0, data: createCoverSheetRecord() }), {
          status: 200,
        });
      }
      if (options.method === "PUT") {
        putCount += 1;
        return new Response(JSON.stringify({ code: 0, data: createCoverSheetRecord() }), {
          status: 200,
        });
      }
      if (options.method === "POST") {
        postCount += 1;
        return new Response("", { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    };

    const p1 = assignCoverSheetSigner("582732", {
      storage,
      fetchImpl: slowFetch,
      nowMs: VALID_NOW_MS,
      inFlightMap,
      uuidGenerator: () => "uuid-1",
    });
    const p2 = assignCoverSheetSigner("582732", {
      storage,
      fetchImpl: slowFetch,
      nowMs: VALID_NOW_MS,
      inFlightMap,
      uuidGenerator: () => "uuid-2",
    });

    assert.equal(p1, p2);
    assert.equal(inFlightMap.size, 1);

    releaseGet();
    const [res1, res2] = await Promise.all([p1, p2]);
    assert.deepEqual(res1, res2);
    assert.equal(putCount, 1);
    assert.equal(postCount, 1);
    assert.equal(inFlightMap.size, 0);

    // Verify cleanup on failure allows clean subsequent retry
    const failingResult = await assignCoverSheetSigner("582732", {
      storage,
      nowMs: VALID_NOW_MS,
      inFlightMap,
      fetchImpl: async () => {
        throw new Error("Transient socket drop");
      },
    });
    assert.equal(failingResult.ok, false);
    assert.equal(failingResult.code, "FETCH_ERROR");
    assert.equal(inFlightMap.size, 0);
  });

  it("handles validation, auth, HIS business errors, timeouts, empty/malformed responses, and transient post-check failures", async () => {
    // 1. INVALID_PATIENT_ID
    const badPatient = await assignCoverSheetSigner("abc-123", {
      storage: createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN }),
    });
    assert.equal(badPatient.ok, false);
    assert.equal(badPatient.code, "INVALID_PATIENT_ID");

    // 2. NO_TOKEN
    const noToken = await assignCoverSheetSigner("582732", {
      storage: createTrackedStorage(),
      fetchImpl: async () => {
        throw new Error("Should not call fetch without token");
      },
    });
    assert.equal(noToken.ok, false);
    assert.equal(noToken.code, "NO_TOKEN");

    // 3. Expired JWT clears storage and returns UNAUTHORIZED
    const expiredStorage = createTrackedStorage({
      [STORAGE_KEYS.BEARER_TOKEN]: createFakeJwt({
        nhanVienId: 11152,
        exp: Math.floor(VALID_NOW_MS / 1000) - 60,
      }),
      [STORAGE_KEYS.TOKEN_CAPTURED_AT]: 123456,
    });
    const expiredRes = await assignCoverSheetSigner("582732", {
      storage: expiredStorage,
      nowMs: VALID_NOW_MS,
      fetchImpl: async () => {
        throw new Error("Should not call fetch for expired JWT");
      },
    });
    assert.equal(expiredRes.ok, false);
    assert.equal(expiredRes.code, "UNAUTHORIZED");
    assert.deepEqual(await expiredStorage.get(null), {});

    // 4. INVALID_TOKEN (missing nhanVienId)
    const missingStaffRes = await assignCoverSheetSigner("582732", {
      storage: createTrackedStorage({
        [STORAGE_KEYS.BEARER_TOKEN]: createFakeJwt({ user_name: "BM090", exp: VALID_EXP_SEC }),
      }),
      nowMs: VALID_NOW_MS,
    });
    assert.equal(missingStaffRes.ok, false);
    assert.equal(missingStaffRes.code, "INVALID_TOKEN");

    // 5. NO_COVER_SHEET_FORM (P035 present, P478 absent)
    const noFormRes = await assignCoverSheetSigner("582732", {
      storage: createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN }),
      nowMs: VALID_NOW_MS,
      fetchImpl: async () =>
        new Response(JSON.stringify(createPhieuInResponse({ includeP478: false })), {
          status: 200,
        }),
    });
    assert.equal(noFormRes.ok, false);
    assert.equal(noFormRes.code, "NO_COVER_SHEET_FORM");

    // 6. HTTP 401 clears storage; HTTP 403 returns FORBIDDEN without evicting token (D2)
    {
      const authErrStorage = createTrackedStorage({
        [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN,
        [STORAGE_KEYS.TOKEN_CAPTURED_AT]: 999,
      });
      const httpAuthErr = await assignCoverSheetSigner("582732", {
        storage: authErrStorage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async () => new Response("Denied", { status: 401 }),
      });
      assert.equal(httpAuthErr.ok, false);
      assert.equal(httpAuthErr.code, "UNAUTHORIZED");
      assert.deepEqual(await authErrStorage.get(null), {});
    }
    {
      const forbiddenStorage = createTrackedStorage({
        [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN,
        [STORAGE_KEYS.TOKEN_CAPTURED_AT]: 999,
      });
      const httpForbiddenErr = await assignCoverSheetSigner("582732", {
        storage: forbiddenStorage,
        nowMs: VALID_NOW_MS,
        fetchImpl: async () => new Response("Forbidden", { status: 403 }),
      });
      assert.equal(httpForbiddenErr.ok, false);
      assert.equal(httpForbiddenErr.code, "FORBIDDEN");
      assert.equal((await forbiddenStorage.get(null))[STORAGE_KEYS.BEARER_TOKEN], VALID_TOKEN);
    }

    // 7. HIS code !== 0 permission error on POST trinh-ky -> SIGNING_PERMISSION_DENIED
    const permStorage = createTrackedStorage({ [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN });
    const permErr = await assignCoverSheetSigner("582732", {
      storage: permStorage,
      nowMs: VALID_NOW_MS,
      fetchImpl: async (url, options = {}) => {
        if (url.includes("/phieu-in/")) {
          return new Response(JSON.stringify(createPhieuInResponse({ signed: false })), {
            status: 200,
          });
        }
        if (options.method === "GET") {
          return new Response(JSON.stringify({ code: 0, data: createCoverSheetRecord() }), {
            status: 200,
          });
        }
        if (options.method === "PUT") {
          return new Response(JSON.stringify({ code: 0, data: createCoverSheetRecord() }), {
            status: 200,
          });
        }
        return new Response(
          JSON.stringify({ code: 1001, message: "Tài khoản không có quyền ký QK003" }),
          { status: 200 }
        );
      },
    });
    assert.equal(permErr.ok, false);
    assert.equal(permErr.code, "SIGNING_PERMISSION_DENIED");
    assert.equal(permErr.hisCode, 1001);
    assert.match(permErr.message, /QK003/);

    // 8. Non-permission HIS business error & malformed JSON on 200 OK
    const bizErr = await requestHisApi({
      storage: permStorage,
      url: `${HIS_API_ORIGIN}/api/his/v1/test`,
      fetchImpl: async () =>
        new Response(JSON.stringify({ code: 500, message: "Dữ liệu không hợp lệ" }), {
          status: 200,
        }),
    });
    assert.equal(bizErr.ok, false);
    assert.equal(bizErr.code, "HIS_BUSINESS_ERROR");

    const invalidJson = await requestHisApi({
      storage: permStorage,
      url: `${HIS_API_ORIGIN}/api/his/v1/test`,
      fetchImpl: async () => new Response("{not-json", { status: 200 }),
    });
    assert.equal(invalidJson.ok, false);
    assert.equal(invalidJson.code, "INVALID_RESPONSE");

    // 9. AbortController TIMEOUT
    const timeoutRes = await assignCoverSheetSigner("582732", {
      storage: permStorage,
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
    });
    assert.equal(timeoutRes.ok, false);
    assert.equal(timeoutRes.code, "TIMEOUT");

    // 10. Transient Step-5 post-check failure still returns ok: true, assigned, verified: false
    let phieuInCheck = 0;
    const partialVerify = await assignCoverSheetSigner("582732", {
      storage: permStorage,
      nowMs: VALID_NOW_MS,
      fetchImpl: async (url, options = {}) => {
        if (url.includes("/phieu-in/")) {
          phieuInCheck += 1;
          if (phieuInCheck === 1) {
            return new Response(JSON.stringify(createPhieuInResponse({ signed: false })), {
              status: 200,
            });
          }
          return new Response("Bad Gateway", { status: 502 });
        }
        if (options.method === "GET") {
          return new Response(JSON.stringify({ code: 0, data: createCoverSheetRecord() }), {
            status: 200,
          });
        }
        if (options.method === "PUT") {
          return new Response(JSON.stringify({ code: 0, data: createCoverSheetRecord() }), {
            status: 200,
          });
        }
        return new Response("", { status: 200 });
      },
    });
    assert.equal(partialVerify.ok, true);
    assert.equal(partialVerify.status, "assigned");
    assert.equal(partialVerify.verified, false);
    assert.equal(partialVerify.data.signed, true);
    assert.equal(partialVerify.data.trangThai, 10);
    assert.equal(partialVerify.data.lichSuKyId, null);
    assert.equal(partialVerify.data.signerName, "Lê Văn Bình");
    assert.equal(partialVerify.data.signerId, 11152);
  });

  it("routes GET_COVER_SHEET_STATUS, ASSIGN_COVER_SHEET_SIGNER, GET_AUTH_STATUS (JWT & opaque), and rejects unauthorized senders via createMessageHandler", async () => {
    const storage = createTrackedStorage({
      [STORAGE_KEYS.BEARER_TOKEN]: VALID_TOKEN,
      [STORAGE_KEYS.TOKEN_CAPTURED_AT]: 1700000000000,
    });

    let putCalls = 0;
    let postCalls = 0;
    let isSignedOnServer = false;

    const handler = createMessageHandler({
      storage,
      runtimeId: "ext-cover-sheet",
      nowMs: VALID_NOW_MS,
      uuidGenerator: () => "uuid-msg-1",
      fetchImpl: async (url, options = {}) => {
        if (url.includes("/phieu-in/")) {
          return new Response(
            JSON.stringify(createPhieuInResponse({ signed: isSignedOnServer })),
            { status: 200 }
          );
        }
        if (options.method === "GET") {
          return new Response(JSON.stringify({ code: 0, data: createCoverSheetRecord() }), {
            status: 200,
          });
        }
        if (options.method === "PUT") {
          putCalls += 1;
          return new Response(JSON.stringify({ code: 0, data: createCoverSheetRecord() }), {
            status: 200,
          });
        }
        if (options.method === "POST") {
          postCalls += 1;
          isSignedOnServer = true;
          return new Response("", { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    // 1. FORBIDDEN sender
    const forbidden = [];
    const keepOpenBad = handler(
      { type: MESSAGE_TYPES.GET_COVER_SHEET_STATUS, nbDotDieuTriId: "582732" },
      { origin: "https://evil.invalid" },
      (res) => forbidden.push(res)
    );
    assert.equal(keepOpenBad, false);
    assert.equal(forbidden[0].code, "FORBIDDEN");

    // 2. GET_AUTH_STATUS with valid JWT returns signer summary
    const jwtAuth = await new Promise((resolve) => {
      const keepOpen = handler(
        { type: MESSAGE_TYPES.GET_AUTH_STATUS },
        { id: "ext-cover-sheet" },
        resolve
      );
      assert.equal(keepOpen, true);
    });
    assert.deepEqual(jwtAuth, {
      ok: true,
      hasToken: true,
      apiOrigin: HIS_API_ORIGIN,
      webOrigin: HIS_WEB_ORIGIN,
      tokenCapturedAt: 1700000000000,
      signer: {
        nhanVienId: 11152,
        userName: "BM090",
        fullName: "Lê Văn Bình",
        displayLabel: "BM090 - Lê Văn Bình",
        isExpired: false,
      },
      origins: [
        {
          id: "lan",
          webOrigin: HIS_WEB_ORIGIN,
          apiOrigin: HIS_API_ORIGIN,
          hasToken: true,
          tokenCapturedAt: 1700000000000,
          signer: {
            nhanVienId: 11152,
            userName: "BM090",
            fullName: "Lê Văn Bình",
            displayLabel: "BM090 - Lê Văn Bình",
            isExpired: false,
          },
        },
        {
          id: "vduh",
          webOrigin: HIS_VDUH_ORIGIN,
          apiOrigin: HIS_VDUH_API_ORIGIN,
          hasToken: false,
          tokenCapturedAt: null,
          signer: null,
        },
      ],
    });

    // 3. GET_COVER_SHEET_STATUS from HIS_WEB_ORIGIN
    const statusRes = await new Promise((resolve) => {
      const keepOpen = handler(
        { type: MESSAGE_TYPES.GET_COVER_SHEET_STATUS, nbDotDieuTriId: "582732" },
        { origin: HIS_WEB_ORIGIN },
        resolve
      );
      assert.equal(keepOpen, true);
    });
    assert.equal(statusRes.ok, true);
    assert.equal(statusRes.data.signed, false);
    assert.equal(statusRes.data.currentSigner.nhanVienId, 11152);

    // 4. ASSIGN_COVER_SHEET_SIGNER concurrent via message handler -> single PUT/POST
    const [signA, signB] = await Promise.all([
      new Promise((resolve) => {
        const keepOpen = handler(
          { type: MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER, nbDotDieuTriId: "582732" },
          { id: "ext-cover-sheet" },
          resolve
        );
        assert.equal(keepOpen, true);
      }),
      new Promise((resolve) => {
        const keepOpen = handler(
          { type: MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER, nbDotDieuTriId: "582732" },
          { origin: HIS_WEB_ORIGIN },
          resolve
        );
        assert.equal(keepOpen, true);
      }),
    ]);
    assert.equal(signA.ok, true);
    assert.equal(signA.status, "assigned");
    assert.deepEqual(signA, signB);
    assert.equal(putCalls, 1);
    assert.equal(postCalls, 1);

    // 5. GET_AUTH_STATUS with opaque non-JWT stub token returns signer: null without throwing
    const opaqueStorage = createTrackedStorage({
      [STORAGE_KEYS.BEARER_TOKEN]: "opaque-test-token",
      [STORAGE_KEYS.TOKEN_CAPTURED_AT]: 555,
    });
    const opaqueHandler = createMessageHandler({
      storage: opaqueStorage,
      runtimeId: "ext-cover-sheet",
    });
    const opaqueAuth = await new Promise((resolve) => {
      const keepOpen = opaqueHandler(
        { type: MESSAGE_TYPES.GET_AUTH_STATUS },
        { id: "ext-cover-sheet" },
        resolve
      );
      assert.equal(keepOpen, true);
    });
    assert.deepEqual(opaqueAuth, {
      ok: true,
      hasToken: true,
      apiOrigin: HIS_API_ORIGIN,
      webOrigin: HIS_WEB_ORIGIN,
      tokenCapturedAt: 555,
      signer: null,
      origins: [
        {
          id: "lan",
          webOrigin: HIS_WEB_ORIGIN,
          apiOrigin: HIS_API_ORIGIN,
          hasToken: true,
          tokenCapturedAt: 555,
          signer: null,
        },
        {
          id: "vduh",
          webOrigin: HIS_VDUH_ORIGIN,
          apiOrigin: HIS_VDUH_API_ORIGIN,
          hasToken: false,
          tokenCapturedAt: null,
          signer: null,
        },
      ],
    });

    // 6. getCoverSheetStatus direct check when signed
    const directSignedStatus = await getCoverSheetStatus("582732", {
      storage,
      nowMs: VALID_NOW_MS,
      fetchImpl: async () =>
        new Response(JSON.stringify(createPhieuInResponse({ signed: true })), { status: 200 }),
    });
    assert.equal(directSignedStatus.ok, true);
    assert.equal(directSignedStatus.data.signed, true);
    assert.equal(directSignedStatus.data.lichSuKyId, 3235452);
  });
});
