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
  MUC_A_API_PATH,
  MUC_A_DEFAULT_FIELDS,
  MUC_A_FORM_CODE,
  MUC_A_PHASES,
  MUC_A_REASON_MAX_LENGTH,
  MUC_A_REPORT_CODE,
  MUC_A_REPORT_ID,
  MUC_B_PHIEU_IN_QUERY,
  PHIEU_IN_QUERY,
} from "../src/shared/constants.js";
import { buildMucAEditorUrl } from "../src/shared/ui-helpers.js";
import {
  buildMucAState,
  fetchPhieuInWithMucBFallback,
} from "../src/background/cover-sheet-service.js";
import {
  autoFillAndSignMucA,
  broadcastMucAProgress,
} from "../src/background/muc-a-service.js";
import {
  createMessageHandler,
  getBearerTokenStorageKey,
} from "../src/background/his-api-service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKGROUND_DIR = path.resolve(__dirname, "../src/background");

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
  const removedKeys = [];

  return {
    map,
    removedKeys,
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
        removedKeys.push(key);
        map.delete(key);
      }
    },
  };
}

function createJsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createEmptyResponse(status = 200) {
  return new Response("", { status });
}

const VALID_NOW_MS = Date.UTC(2026, 11, 10, 12, 0, 0); // 2026-12-10 19:00:00+07:00
const VALID_NOW_DATE = new Date(VALID_NOW_MS);
const VALID_EXP_SEC = Math.floor(VALID_NOW_MS / 1000) + 3600;
const EXPIRED_EXP_SEC = Math.floor(VALID_NOW_MS / 1000) - 3600;

const LAN_LOGIN_ID = 4576;
const VDUH_LOGIN_ID = 5100;

const LAN_TOKEN = createFakeJwt({
  nhanVienId: LAN_LOGIN_ID,
  user_name: "VD01186",
  full_name: "Trần Đình Toản",
  exp: VALID_EXP_SEC,
});

const VDUH_TOKEN = createFakeJwt({
  nhanVienId: VDUH_LOGIN_ID,
  user_name: "VD01264",
  full_name: "Trần Đức Minh",
  exp: VALID_EXP_SEC,
});

const EXPIRED_LAN_TOKEN = createFakeJwt({
  nhanVienId: LAN_LOGIN_ID,
  user_name: "VD01186",
  full_name: "Trần Đình Toản",
  exp: EXPIRED_EXP_SEC,
});

function makeMucAPhieuIn({
  patientId = "603797",
  includeMucA = true,
  signed = false,
  lichSuKyId = 3606493,
  signerId = LAN_LOGIN_ID,
  signerName = "Trần Đình Toản",
} = {}) {
  const data = [
    {
      id: 1424,
      ma: "P478",
      baoCaoId: 1002,
      maBaoCao: "EMR_BA001.1",
      dsSoPhieu: [],
    },
  ];

  if (includeMucA) {
    data.push({
      id: 999,
      ma: MUC_A_FORM_CODE,
      baoCaoId: MUC_A_REPORT_ID,
      maBaoCao: MUC_A_REPORT_CODE,
      kySo: true,
      khongIn: false,
      apiBaoCao: MUC_A_API_PATH,
      dsSoPhieu: [
        {
          baoCaoId: MUC_A_REPORT_ID,
          maBaoCao: MUC_A_REPORT_CODE,
          maPhieu: MUC_A_FORM_CODE,
          soPhieu: String(patientId),
          soCapKy: 1,
          trangThai: signed ? 10 : 0,
          lichSuKyId: signed ? lichSuKyId : null,
          quyenKyTiepTheoId: signed ? null : 3,
          dsChuKy: signed
            ? [
                {
                  chuKySo: 1,
                  viTri: 1,
                  id: lichSuKyId,
                  nguoiKyId: signerId,
                  quyenKyId: 3,
                  tenNguoiKy: signerName,
                  trangThai: 10,
                  fileTruocKy: "ky/2026-12-10/truoc-ky/sample/muc_a.xml",
                  fileSauKy: null,
                },
              ]
            : [],
        },
      ],
    });
  }

  return { code: 0, data };
}

function makeMucAEditorRecord({
  patientId = 603797,
  gioiTinh = 1,
  tuoi = 37,
  ngaySinh = "1989-10-30T00:00:00+07:00",
  signed = false,
  lichSuKyId = 3606493,
  signerId = LAN_LOGIN_ID,
  signerName = "Trần Đình Toản",
} = {}) {
  return {
    id: Number(patientId),
    nbDotDieuTriId: Number(patientId),
    baoCaoId: MUC_A_REPORT_ID,
    soPhieu: String(patientId),
    gioiTinh,
    tuoi,
    ngaySinh,
    lyDoVaoVien: "HOS C45",
    mach: 78,
    nhietDo: 37,
    huyetApTamThu: 120,
    huyetApTamTruong: 80,
    nhipTho: 20,
    chiSoSong: {
      bmi: null,
      canNang: 60,
      chieuCao: null,
      hoTro: null,
      huyetApTamThu: 120,
      huyetApTamTruong: 80,
      mach: 78,
      nhietDo: 37,
      nhipTho: 20,
      thoiGian: null,
    },
    cdChinh: "M51.1†-Rối loạn đĩa đệm",
    benhAn: {
      id: Number(patientId),
      cdChinh: "M51.1†-Rối loạn đĩa đệm",
      dsCdChinhId: [6064],
    },
    keHoachDieuTri: {
      khoaId: 180,
      lyDoNhapVien: "HOS C45",
    },
    duLieu1: { thanhTien: null },
    lichSuKy: signed
      ? {
          id: lichSuKyId,
          baoCaoId: MUC_A_REPORT_ID,
          chuKySo: 1,
          soCapKy: 1,
          trangThai: 10,
          dsChuKy: [
            {
              chuKySo: 1,
              viTri: 1,
              id: lichSuKyId,
              nguoiKyId: signerId,
              tenNguoiKy: signerName,
              trangThai: 10,
            },
          ],
        }
      : null,
  };
}

describe("v5.13 Phase 02: Background Mục A Auto-Fill & Sign Orchestrator", () => {
  it("1. Happy path E2E pipeline, 201 phieu-in fallback, progress broadcasts & static architecture audit", async () => {
    // Static architecture & circular-import audit
    const coverSheetSrc = fs.readFileSync(path.join(BACKGROUND_DIR, "cover-sheet-service.js"), "utf8");
    const referralSrc = fs.readFileSync(path.join(BACKGROUND_DIR, "referral-service.js"), "utf8");
    const mucASrc = fs.readFileSync(path.join(BACKGROUND_DIR, "muc-a-service.js"), "utf8");
    assert.equal(/muc-a-service/.test(coverSheetSrc), false);
    assert.equal(/muc-a-service/.test(referralSrc), false);
    assert.equal(/from\s+["']\.\/cover-sheet-service\.js["']/.test(mucASrc), true);
    assert.equal(typeof fetchPhieuInWithMucBFallback, "function");
    assert.equal(typeof buildMucAState, "function");

    for (const fileName of fs.readdirSync(BACKGROUND_DIR)) {
      if (!fileName.endsWith(".js")) continue;
      const src = fs.readFileSync(path.join(BACKGROUND_DIR, fileName), "utf8");
      assert.equal(/\bimport\s*\(/.test(src), false, `${fileName} must not use dynamic import()`);
    }

    // Verify 3-arg & 4-arg backward compatibility on buildMucAState
    const unsignedMeta = makeMucAPhieuIn({ patientId: "603797", signed: false }).data[1].dsSoPhieu[0];
    const signedEditor = makeMucAEditorRecord({ patientId: 603797, signed: true });
    assert.equal(buildMucAState("603797", unsignedMeta, HIS_WEB_ORIGIN).signed, false);
    const layer2State = buildMucAState("603797", unsignedMeta, HIS_WEB_ORIGIN, signedEditor);
    assert.equal(layer2State.signed, true);
    assert.equal(layer2State.status, "signed");
    assert.equal(layer2State.signerName, "Trần Đình Toản");

    const storage = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: LAN_TOKEN,
    });

    // Ensure readValidatedSigner positional call is valid (even when storage omits legacy key)
    let isSignedOnServer = false;
    let putBodyCaptured = null;
    let trinhKyBodyCaptured = null;
    const httpLog = [];

    const fetchImpl = async (url, init = {}) => {
      const method = (init.method || "GET").toUpperCase();
      const headers = init.headers || {};
      const parsedBody = init.body ? JSON.parse(init.body) : null;
      httpLog.push({ method, url, uri: headers.uri ?? null });

      if (url.includes(`/phieu-in/603797?${PHIEU_IN_QUERY}`)) {
        // 200 query omits P123 so 201 fallback is exercised
        return createJsonResponse(makeMucAPhieuIn({ patientId: "603797", includeMucA: false }));
      }
      if (url.includes(`/phieu-in/603797?${MUC_B_PHIEU_IN_QUERY}`)) {
        return createJsonResponse(
          makeMucAPhieuIn({ patientId: "603797", includeMucA: true, signed: isSignedOnServer })
        );
      }
      if (method === "GET" && url.includes(`/${MUC_A_API_PATH}/603797?`)) {
        return createJsonResponse({
          code: 0,
          data: makeMucAEditorRecord({ patientId: 603797, tuoi: null, ngaySinh: "1989-10-30T00:00:00+07:00" }),
        });
      }
      if (method === "PUT" && url === `${HIS_API_ORIGIN}/${MUC_A_API_PATH}/603797`) {
        putBodyCaptured = parsedBody;
        return createJsonResponse({
          code: 0,
          data: {
            ...parsedBody,
            id: 603797,
            uniqKey: "should-be-omitted-by-flatten",
          },
        });
      }
      if (method === "POST" && url === `${HIS_API_ORIGIN}/api/his/v1/nv-lich-su-ky/trinh-ky`) {
        trinhKyBodyCaptured = parsedBody;
        isSignedOnServer = true;
        return createEmptyResponse(200);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    };

    const broadcasts = [];
    const mockRuntime = {
      sendMessage(msg) {
        broadcasts.push(msg);
        return Promise.resolve();
      },
    };

    const expectedEditorUrl = buildMucAEditorUrl(
      "603797",
      makeMucAPhieuIn({ patientId: "603797" }).data[1].dsSoPhieu[0],
      HIS_WEB_ORIGIN
    );

    const res = await autoFillAndSignMucA(
      "603797",
      { ngoaiKhoa: "Đau vùng cổ gáy, đau tăng khi vận động & <5cm>" },
      {
        fetchImpl,
        storage,
        runtime: mockRuntime,
        nowMs: VALID_NOW_MS,
        nowDate: VALID_NOW_DATE,
        rng: () => 0,
      }
    );

    assert.equal(res.ok, true);
    assert.equal(res.partial, false);
    assert.equal(res.reconciled, false);
    assert.equal(res.data.putSucceeded, true);
    assert.equal(res.data.signed, true);
    assert.equal(res.data.verified, true);
    assert.equal(res.data.genderText, "nam");
    assert.equal(res.data.age, 37);
    assert.equal(res.data.resolvedReason, "Đau vùng cổ gáy");
    assert.deepEqual(res.data.vitals, {
      mach: 70,
      nhietDo: 36.5,
      huyetApTamThu: 105,
      huyetApTamTruong: 60,
      nhipTho: 18,
    });
    assert.equal(res.data.vitalsSummary, "M 70 · 36.5°C · HA 105/60 · NT 18");
    assert.equal(res.data.mucA.signed, true);
    assert.equal(res.data.mucA.signerName, "Trần Đình Toản");

    // Verify exact HTTP call sequence & uri headers (201-first query preference, 0 redundant 200 calls)
    assert.deepEqual(
      httpLog.map((entry) => [
        entry.method,
        entry.url.replace(HIS_API_ORIGIN, "").split("?")[0],
      ]),
      [
        ["GET", "/api/his/v1/nb-dot-dieu-tri/phieu-in/603797"],
        ["GET", "/api/his/v1/nb-benh-an-muc-a/603797"],
        ["PUT", "/api/his/v1/nb-benh-an-muc-a/603797"],
        ["POST", "/api/his/v1/nv-lich-su-ky/trinh-ky"],
        ["GET", "/api/his/v1/nb-dot-dieu-tri/phieu-in/603797"],
      ]
    );
    assert.equal(httpLog[0].url.includes(MUC_B_PHIEU_IN_QUERY), true);
    assert.equal(httpLog[4].url.includes(MUC_B_PHIEU_IN_QUERY), true);
    assert.equal(httpLog[1].uri, expectedEditorUrl);
    assert.equal(httpLog[2].uri, expectedEditorUrl);
    assert.equal(httpLog[3].uri, expectedEditorUrl);

    // Verify PUT payload contents (14 defaults, tomtatBA.txt, chiSoSong only)
    assert.equal(putBodyCaptured.id, undefined);
    for (const [k, v] of Object.entries(MUC_A_DEFAULT_FIELDS)) {
      assert.equal(putBodyCaptured[k], v);
    }
    assert.equal(putBodyCaptured.lyDoDenKham, "Đau vùng cổ gáy");
    assert.equal(
      putBodyCaptured.quaTrinhBenhLy,
      "Theo bệnh nhân kể lại, bệnh nhân bị đau vùng cổ gáy từ lâu. Chưa điều trị gì đợt này vào Bệnh viện Việt Đức khám và điều trị. "
    );
    assert.equal(
      putBodyCaptured.ngoaiKhoa,
      "Đau vùng cổ gáy, đau tăng khi vận động &amp; &lt;5cm&gt;"
    );
    assert.equal(putBodyCaptured.thanKinh, putBodyCaptured.ngoaiKhoa);
    assert.equal(
      putBodyCaptured.tomTatBenhAn,
      [
        "Bệnh nhân nam 37 tuổi, vào viện với lí do đau vùng cổ gáy. Khám thấy:",
        "Bệnh nhân tỉnh, da niêm mạc hồng",
        "Không sốt",
        "Đau vùng cổ gáy, đau tăng khi vận động &amp; &lt;5cm&gt;",
        "Tim đều, T1, T2 rõ",
        "Phổi không ran, thông khí tốt",
      ].join("<br>")
    );
    assert.deepEqual(putBodyCaptured.chiSoSong, {
      bmi: null,
      canNang: 60,
      chieuCao: null,
      hoTro: null,
      thoiGian: null,
      mach: 70,
      nhietDo: 36.5,
      huyetApTamThu: 105,
      huyetApTamTruong: 60,
      nhipTho: 18,
    });
    assert.equal(putBodyCaptured.mach, 78);

    // Verify POST /trinh-ky payload
    assert.equal(trinhKyBodyCaptured.baoCaoId, 463);
    assert.equal(trinhKyBodyCaptured.chuKySo, 1);
    assert.equal(trinhKyBodyCaptured.viTri, 1);
    assert.equal(trinhKyBodyCaptured.nguoiKyId, LAN_LOGIN_ID);
    assert.equal(trinhKyBodyCaptured.duLieu.uniqKey, undefined);
    assert.equal(trinhKyBodyCaptured.duLieu.chiSoSong_mach, 70);

    // Verify exact MUC_A_PROGRESS_UPDATED sequence
    assert.deepEqual(
      broadcasts,
      [
        MUC_A_PHASES.CHECKING,
        MUC_A_PHASES.SAVING,
        MUC_A_PHASES.SIGNING,
        MUC_A_PHASES.VERIFYING,
        MUC_A_PHASES.DONE,
      ].map((phase) => ({
        type: MESSAGE_TYPES.MUC_A_PROGRESS_UPDATED,
        apiOrigin: HIS_API_ORIGIN,
        patientId: "603797",
        phase,
      }))
    );

    // Disconnected-popup resilience for broadcastMucAProgress
    await assert.doesNotReject(() =>
      broadcastMucAProgress(
        { apiOrigin: HIS_API_ORIGIN, patientId: "603797", phase: MUC_A_PHASES.SAVING },
        {
          runtime: {
            sendMessage() {
              return Promise.reject(new Error("Could not establish connection. Receiving end does not exist."));
            },
          },
        }
      )
    );
    await assert.doesNotReject(() =>
      broadcastMucAProgress(
        { apiOrigin: HIS_API_ORIGIN, patientId: "603797", phase: MUC_A_PHASES.DONE },
        {
          runtime: {
            sendMessage() {
              throw new Error("Extension context invalidated.");
            },
          },
        }
      )
    );
  });

  it("2. Hard-blocks ALREADY_SIGNED at both phieu-in pre-check and layer-2 nb-benh-an-muc-a with zero PUT/POST", async () => {
    const storage = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: LAN_TOKEN,
    });

    // Case A: Signed at phieu-in pre-check (0 GET nb-benh-an-muc-a, 0 PUT, 0 POST)
    const callsA = [];
    const resA = await autoFillAndSignMucA(
      "603797",
      { ngoaiKhoa: "Đau lưng" },
      {
        storage,
        nowMs: VALID_NOW_MS,
        runtime: { sendMessage: () => Promise.resolve() },
        fetchImpl: async (url, init = {}) => {
          callsA.push(`${(init.method || "GET").toUpperCase()} ${url}`);
          if (url.includes(`/phieu-in/603797?${MUC_B_PHIEU_IN_QUERY}`)) {
            return createJsonResponse(makeMucAPhieuIn({ patientId: "603797", signed: true }));
          }
          throw new Error(`Unexpected call in Case A: ${url}`);
        },
      }
    );
    assert.equal(resA.ok, false);
    assert.equal(resA.code, "ALREADY_SIGNED");
    assert.equal(resA.data.mucA.signed, true);
    assert.equal(callsA.length, 1);

    // Case B: Unsigned in phieu-in, but signed in layer-2 nb-benh-an-muc-a (0 PUT, 0 POST)
    const callsB = [];
    const broadcastsB = [];
    const resB = await autoFillAndSignMucA(
      "603797",
      { ngoaiKhoa: "Đau lưng" },
      {
        storage,
        nowMs: VALID_NOW_MS,
        runtime: {
          sendMessage(msg) {
            broadcastsB.push(msg.phase);
            return Promise.resolve();
          },
        },
        fetchImpl: async (url, init = {}) => {
          const method = (init.method || "GET").toUpperCase();
          callsB.push(`${method} ${url}`);
          if (url.includes(`/phieu-in/603797?${MUC_B_PHIEU_IN_QUERY}`)) {
            return createJsonResponse(makeMucAPhieuIn({ patientId: "603797", signed: false }));
          }
          if (method === "GET" && url.includes(`/${MUC_A_API_PATH}/603797?`)) {
            return createJsonResponse({
              code: 0,
              data: makeMucAEditorRecord({ patientId: 603797, signed: true }),
            });
          }
          throw new Error(`Unexpected call in Case B: ${method} ${url}`);
        },
      }
    );
    assert.equal(resB.ok, false);
    assert.equal(resB.code, "ALREADY_SIGNED");
    assert.equal(resB.data.mucA.signed, true);
    assert.equal(resB.data.mucA.status, "signed");
    assert.equal(resB.data.mucA.signerName, "Trần Đình Toản");
    assert.equal(callsB.length, 2);
    assert.deepEqual(broadcastsB, [MUC_A_PHASES.CHECKING, MUC_A_PHASES.SAVING, MUC_A_PHASES.DONE]);
  });

  it("3. Validation, auth pre-check & demographics fail-fast guards with zero PUT calls", async () => {
    const broadcasts = [];
    const mockRuntime = {
      sendMessage(msg) {
        broadcasts.push(msg);
        return Promise.resolve();
      },
    };
    let fetchCalls = 0;
    const unexpectedFetch = async () => {
      fetchCalls += 1;
      throw new Error("Should not call fetch");
    };

    // Invalid patientId
    for (const badId of ["", "abc", "0", -5, null]) {
      const r = await autoFillAndSignMucA(
        badId,
        { ngoaiKhoa: "Đau lưng" },
        { fetchImpl: unexpectedFetch, runtime: mockRuntime }
      );
      assert.equal(r.ok, false);
      assert.equal(r.code, "INVALID_PATIENT_ID");
    }

    // Blank ngoaiKhoa
    for (const blankText of ["", "   \n\t ", null, undefined]) {
      const r = await autoFillAndSignMucA(
        "603797",
        { ngoaiKhoa: blankText },
        { fetchImpl: unexpectedFetch, runtime: mockRuntime }
      );
      assert.equal(r.ok, false);
      assert.equal(r.code, "INVALID_INPUT");
    }

    // Auth failures before Step 2 (0 HTTP calls, 0 broadcasts)
    const emptyStorage = createTrackedStorage();
    const noTokRes = await autoFillAndSignMucA(
      "603797",
      { ngoaiKhoa: "Đau lưng" },
      { storage: emptyStorage, fetchImpl: unexpectedFetch, runtime: mockRuntime, nowMs: VALID_NOW_MS }
    );
    assert.equal(noTokRes.ok, false);
    assert.equal(noTokRes.code, "NO_TOKEN");

    const expiredStorage = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: EXPIRED_LAN_TOKEN,
    });
    const expRes = await autoFillAndSignMucA(
      "603797",
      { ngoaiKhoa: "Đau lưng" },
      { storage: expiredStorage, fetchImpl: unexpectedFetch, runtime: mockRuntime, nowMs: VALID_NOW_MS }
    );
    assert.equal(expRes.ok, false);
    assert.equal(expRes.code, "UNAUTHORIZED");
    assert.equal(expiredStorage.map.has(getBearerTokenStorageKey(HIS_API_ORIGIN)), false);

    const malformedStorage = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: "not-a-jwt",
    });
    const badJwtRes = await autoFillAndSignMucA(
      "603797",
      { ngoaiKhoa: "Đau lưng" },
      { storage: malformedStorage, fetchImpl: unexpectedFetch, runtime: mockRuntime, nowMs: VALID_NOW_MS }
    );
    assert.equal(badJwtRes.ok, false);
    assert.equal(badJwtRes.code, "INVALID_TOKEN");

    assert.equal(fetchCalls, 0);
    assert.equal(broadcasts.length, 0);

    // Valid token for remaining fail-fast cases
    const validStorage = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: LAN_TOKEN,
    });

    // Missing P123 (NO_MUC_A_FORM)
    const noFormCalls = [];
    const noFormRes = await autoFillAndSignMucA(
      "603797",
      { ngoaiKhoa: "Đau lưng" },
      {
        storage: validStorage,
        nowMs: VALID_NOW_MS,
        runtime: mockRuntime,
        fetchImpl: async (url) => {
          noFormCalls.push(url);
          return createJsonResponse(makeMucAPhieuIn({ patientId: "603797", includeMucA: false }));
        },
      }
    );
    assert.equal(noFormRes.ok, false);
    assert.equal(noFormRes.code, "NO_MUC_A_FORM");
    assert.equal(noFormCalls.length, 2); // 200 + 201 phieu-in check, 0 editor GET/PUT

    // reasonOverride > 100 chars (INVALID_INPUT before PUT)
    const overLimitCalls = [];
    const overLimitRes = await autoFillAndSignMucA(
      "603797",
      {
        ngoaiKhoa: "Đau lưng",
        reasonOverride: "x".repeat(MUC_A_REASON_MAX_LENGTH + 1),
      },
      {
        storage: validStorage,
        nowMs: VALID_NOW_MS,
        runtime: mockRuntime,
        fetchImpl: async (url, init = {}) => {
          const method = (init.method || "GET").toUpperCase();
          overLimitCalls.push(`${method} ${url}`);
          if (url.includes(`/phieu-in/603797?${MUC_B_PHIEU_IN_QUERY}`)) {
            return createJsonResponse(makeMucAPhieuIn({ patientId: "603797", signed: false }));
          }
          if (method === "GET" && url.includes(`/${MUC_A_API_PATH}/603797?`)) {
            return createJsonResponse({ code: 0, data: makeMucAEditorRecord() });
          }
          throw new Error(`Unexpected PUT/POST on over-limit reason: ${method} ${url}`);
        },
      }
    );
    assert.equal(overLimitRes.ok, false);
    assert.equal(overLimitRes.code, "INVALID_INPUT");
    assert.equal(overLimitCalls.length, 2);

    // Missing gioiTinh & missing tuoi/ngaySinh (MISSING_PATIENT_DEMOGRAPHICS before PUT)
    for (const badDemo of [
      { gioiTinh: null, tuoi: 37, ngaySinh: "1989-10-30T00:00:00+07:00" },
      { gioiTinh: 1, tuoi: null, ngaySinh: null },
    ]) {
      const demoCalls = [];
      const demoRes = await autoFillAndSignMucA(
        "603797",
        { ngoaiKhoa: "Đau lưng" },
        {
          storage: validStorage,
          nowMs: VALID_NOW_MS,
          runtime: mockRuntime,
          fetchImpl: async (url, init = {}) => {
            const method = (init.method || "GET").toUpperCase();
            demoCalls.push(`${method} ${url}`);
            if (url.includes(`/phieu-in/603797?${MUC_B_PHIEU_IN_QUERY}`)) {
              return createJsonResponse(makeMucAPhieuIn({ patientId: "603797", signed: false }));
            }
            if (method === "GET" && url.includes(`/${MUC_A_API_PATH}/603797?`)) {
              return createJsonResponse({
                code: 0,
                data: makeMucAEditorRecord(badDemo),
              });
            }
            throw new Error(`Unexpected PUT/POST on missing demographics: ${method} ${url}`);
          },
        }
      );
      assert.equal(demoRes.ok, false);
      assert.equal(demoRes.code, "MISSING_PATIENT_DEMOGRAPHICS");
      assert.equal(demoCalls.length, 2);
    }
  });

  it("4. Partial failure (PUT ok, trinh-ky permission error), timeout reconciliation & degraded post-check", async () => {
    const storage = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: LAN_TOKEN,
    });

    // Case A: PUT succeeds, POST /trinh-ky fails with HIS 403 permission error -> uses Mục A permission message + partial: true
    let postCheckRanA = false;
    const resPartial = await autoFillAndSignMucA(
      "603797",
      { ngoaiKhoa: "Đau cổ gáy" },
      {
        storage,
        nowMs: VALID_NOW_MS,
        nowDate: VALID_NOW_DATE,
        rng: () => 0.5,
        runtime: { sendMessage: () => Promise.resolve() },
        fetchImpl: async (url, init = {}) => {
          const method = (init.method || "GET").toUpperCase();
          if (url.includes(`/phieu-in/603797?`)) {
            if (init._afterTrinhKy) postCheckRanA = true;
            return createJsonResponse(makeMucAPhieuIn({ patientId: "603797", signed: false }));
          }
          if (method === "GET" && url.includes(`/${MUC_A_API_PATH}/603797?`)) {
            return createJsonResponse({ code: 0, data: makeMucAEditorRecord() });
          }
          if (method === "PUT" && url.endsWith(`/${MUC_A_API_PATH}/603797`)) {
            return createJsonResponse({ code: 0, data: JSON.parse(init.body) });
          }
          if (method === "POST" && url.endsWith("/trinh-ky")) {
            postCheckRanA = true;
            return createJsonResponse({ code: 403, message: "" });
          }
          throw new Error(`Unexpected call: ${method} ${url}`);
        },
      }
    );
    assert.equal(postCheckRanA, true);
    assert.equal(resPartial.ok, false);
    assert.equal(resPartial.partial, true);
    assert.equal(resPartial.code, "SIGNING_PERMISSION_DENIED");
    assert.match(resPartial.message, /Tài khoản hiện tại không có quyền ký Mục A \[HC\] \(P123\)\./);
    assert.equal(resPartial.message.includes("QK003"), false);
    assert.equal(resPartial.data.putSucceeded, true);
    assert.equal(resPartial.data.signed, false);
    assert.equal(resPartial.data.verified, true);
    assert.equal(typeof resPartial.data.vitalsSummary, "string");
    assert.equal(resPartial.data.vitalsSummary.length > 0, true);

    // Case B: POST /trinh-ky throws AbortError (TIMEOUT), but post-check phieu-in shows signed -> reconciled: true
    let serverSignedAfterTimeout = false;
    const resReconciled = await autoFillAndSignMucA(
      "603797",
      { ngoaiKhoa: "Đau cổ gáy" },
      {
        storage,
        nowMs: VALID_NOW_MS,
        nowDate: VALID_NOW_DATE,
        rng: () => 0,
        runtime: { sendMessage: () => Promise.resolve() },
        fetchImpl: async (url, init = {}) => {
          const method = (init.method || "GET").toUpperCase();
          if (url.includes(`/phieu-in/603797?`)) {
            return createJsonResponse(
              makeMucAPhieuIn({ patientId: "603797", signed: serverSignedAfterTimeout })
            );
          }
          if (method === "GET" && url.includes(`/${MUC_A_API_PATH}/603797?`)) {
            return createJsonResponse({ code: 0, data: makeMucAEditorRecord() });
          }
          if (method === "PUT" && url.endsWith(`/${MUC_A_API_PATH}/603797`)) {
            return createJsonResponse({ code: 0, data: JSON.parse(init.body) });
          }
          if (method === "POST" && url.endsWith("/trinh-ky")) {
            serverSignedAfterTimeout = true;
            const abortErr = new Error("The operation was aborted");
            abortErr.name = "AbortError";
            throw abortErr;
          }
          throw new Error(`Unexpected call: ${method} ${url}`);
        },
      }
    );
    assert.equal(resReconciled.ok, true);
    assert.equal(resReconciled.partial, false);
    assert.equal(resReconciled.reconciled, true);
    assert.equal(resReconciled.data.putSucceeded, true);
    assert.equal(resReconciled.data.signed, true);
    assert.equal(resReconciled.data.verified, true);
    assert.equal(resReconciled.data.mucA.signed, true);

    // Case C: POST /trinh-ky succeeds, post-check GET phieu-in fails with 502 -> unverified success with signed fallback
    let postCheckStage = false;
    const resUnverified = await autoFillAndSignMucA(
      "603797",
      { ngoaiKhoa: "Đau cổ gáy" },
      {
        storage,
        nowMs: VALID_NOW_MS,
        nowDate: VALID_NOW_DATE,
        rng: () => 0,
        runtime: { sendMessage: () => Promise.resolve() },
        fetchImpl: async (url, init = {}) => {
          const method = (init.method || "GET").toUpperCase();
          if (url.includes(`/phieu-in/603797?`)) {
            if (postCheckStage) {
              return createEmptyResponse(502);
            }
            return createJsonResponse(makeMucAPhieuIn({ patientId: "603797", signed: false }));
          }
          if (method === "GET" && url.includes(`/${MUC_A_API_PATH}/603797?`)) {
            return createJsonResponse({ code: 0, data: makeMucAEditorRecord() });
          }
          if (method === "PUT" && url.endsWith(`/${MUC_A_API_PATH}/603797`)) {
            return createJsonResponse({ code: 0, data: JSON.parse(init.body) });
          }
          if (method === "POST" && url.endsWith("/trinh-ky")) {
            postCheckStage = true;
            return createEmptyResponse(200);
          }
          throw new Error(`Unexpected call: ${method} ${url}`);
        },
      }
    );
    assert.equal(resUnverified.ok, true);
    assert.equal(resUnverified.partial, false);
    assert.equal(resUnverified.reconciled, false);
    assert.equal(resUnverified.data.signed, true);
    assert.equal(resUnverified.data.verified, false);
    assert.equal(resUnverified.data.mucA.signed, true);
    assert.equal(resUnverified.data.mucA.signerName, "Trần Đình Toản");
  });

  it("5. Auth 401 short-circuit across PUT / trinh-ky / failed-post-check & VDUH dual-origin isolation", async () => {
    const vduhKey = getBearerTokenStorageKey(HIS_VDUH_API_ORIGIN);
    const lanKey = getBearerTokenStorageKey(HIS_API_ORIGIN);

    // Case A: 401 on PUT evicts ONLY VDUH token, preserves LAN token, skips POST /trinh-ky
    const storageA = createTrackedStorage({
      [lanKey]: LAN_TOKEN,
      [vduhKey]: VDUH_TOKEN,
    });
    const res401Put = await autoFillAndSignMucA(
      "603797",
      { ngoaiKhoa: "Đau cổ gáy" },
      {
        storage: storageA,
        apiOrigin: HIS_VDUH_API_ORIGIN,
        webOrigin: HIS_VDUH_ORIGIN,
        nowMs: VALID_NOW_MS,
        runtime: { sendMessage: () => Promise.resolve() },
        fetchImpl: async (url, init = {}) => {
          const method = (init.method || "GET").toUpperCase();
          assert.equal(url.startsWith(HIS_VDUH_API_ORIGIN), true);
          if (url.includes("/phieu-in/")) {
            return createJsonResponse(makeMucAPhieuIn({ patientId: "603797", signed: false }));
          }
          if (method === "GET" && url.includes(`/${MUC_A_API_PATH}/603797?`)) {
            return createJsonResponse({ code: 0, data: makeMucAEditorRecord() });
          }
          if (method === "PUT") {
            return createEmptyResponse(401);
          }
          throw new Error(`Should not proceed after 401 PUT: ${method} ${url}`);
        },
      }
    );
    assert.equal(res401Put.ok, false);
    assert.equal(res401Put.code, "UNAUTHORIZED");
    assert.equal(storageA.map.has(vduhKey), false);
    assert.equal(storageA.map.get(lanKey), LAN_TOKEN);

    // Case B: 401 on POST /trinh-ky short-circuits before post-check & evicts ONLY VDUH token
    const storageB = createTrackedStorage({
      [lanKey]: LAN_TOKEN,
      [vduhKey]: VDUH_TOKEN,
    });
    let phieuInCallsB = 0;
    const res401TrinhKy = await autoFillAndSignMucA(
      "603797",
      { ngoaiKhoa: "Đau cổ gáy" },
      {
        storage: storageB,
        apiOrigin: HIS_VDUH_API_ORIGIN,
        webOrigin: HIS_VDUH_ORIGIN,
        nowMs: VALID_NOW_MS,
        runtime: { sendMessage: () => Promise.resolve() },
        fetchImpl: async (url, init = {}) => {
          const method = (init.method || "GET").toUpperCase();
          if (url.includes("/phieu-in/")) {
            phieuInCallsB += 1;
            return createJsonResponse(makeMucAPhieuIn({ patientId: "603797", signed: false }));
          }
          if (method === "GET" && url.includes(`/${MUC_A_API_PATH}/603797?`)) {
            return createJsonResponse({ code: 0, data: makeMucAEditorRecord() });
          }
          if (method === "PUT") {
            return createJsonResponse({ code: 0, data: JSON.parse(init.body) });
          }
          if (method === "POST" && url.endsWith("/trinh-ky")) {
            return createEmptyResponse(401);
          }
          throw new Error(`Unexpected call: ${method} ${url}`);
        },
      }
    );
    assert.equal(res401TrinhKy.ok, false);
    assert.equal(res401TrinhKy.code, "UNAUTHORIZED");
    assert.equal(phieuInCallsB, 1);
    assert.equal(storageB.map.has(vduhKey), false);
    assert.equal(storageB.map.get(lanKey), LAN_TOKEN);

    // Case C: Non-auth trinh-ky failure followed by 401 on post-check -> surfaces UNAUTHORIZED & evicts VDUH token
    const storageC = createTrackedStorage({
      [lanKey]: LAN_TOKEN,
      [vduhKey]: VDUH_TOKEN,
    });
    let hitTrinhKyC = false;
    const res401PostCheck = await autoFillAndSignMucA(
      "603797",
      { ngoaiKhoa: "Đau cổ gáy" },
      {
        storage: storageC,
        apiOrigin: HIS_VDUH_API_ORIGIN,
        webOrigin: HIS_VDUH_ORIGIN,
        nowMs: VALID_NOW_MS,
        runtime: { sendMessage: () => Promise.resolve() },
        fetchImpl: async (url, init = {}) => {
          const method = (init.method || "GET").toUpperCase();
          if (url.includes("/phieu-in/")) {
            if (hitTrinhKyC) {
              return createEmptyResponse(401);
            }
            return createJsonResponse(makeMucAPhieuIn({ patientId: "603797", signed: false }));
          }
          if (method === "GET" && url.includes(`/${MUC_A_API_PATH}/603797?`)) {
            return createJsonResponse({ code: 0, data: makeMucAEditorRecord() });
          }
          if (method === "PUT") {
            return createJsonResponse({ code: 0, data: JSON.parse(init.body) });
          }
          if (method === "POST" && url.endsWith("/trinh-ky")) {
            hitTrinhKyC = true;
            return createEmptyResponse(500);
          }
          throw new Error(`Unexpected call: ${method} ${url}`);
        },
      }
    );
    assert.equal(res401PostCheck.ok, false);
    assert.equal(res401PostCheck.code, "UNAUTHORIZED");
    assert.equal(storageC.map.has(vduhKey), false);
    assert.equal(storageC.map.get(lanKey), LAN_TOKEN);

    // Case D: Full happy path on https://his.vduh.org -> https://api-his.vduh.org
    const storageD = createTrackedStorage({
      [lanKey]: LAN_TOKEN,
      [vduhKey]: VDUH_TOKEN,
    });
    const vduhBroadcasts = [];
    const vduhUris = [];
    let vduhSigned = false;
    const resVduh = await autoFillAndSignMucA(
      "603797",
      { ngoaiKhoa: "Đau cột sống thắt lưng" },
      {
        storage: storageD,
        apiOrigin: HIS_VDUH_API_ORIGIN,
        webOrigin: HIS_VDUH_ORIGIN,
        nowMs: VALID_NOW_MS,
        nowDate: VALID_NOW_DATE,
        rng: () => 0,
        runtime: {
          sendMessage(msg) {
            vduhBroadcasts.push(msg);
            return Promise.resolve();
          },
        },
        fetchImpl: async (url, init = {}) => {
          const method = (init.method || "GET").toUpperCase();
          assert.equal(url.startsWith(HIS_VDUH_API_ORIGIN), true);
          if (init.headers?.uri) {
            vduhUris.push(init.headers.uri);
          }
          if (url.includes("/phieu-in/603797?")) {
            return createJsonResponse(
              makeMucAPhieuIn({
                patientId: "603797",
                signed: vduhSigned,
                signerId: VDUH_LOGIN_ID,
                signerName: "Trần Đức Minh",
              })
            );
          }
          if (method === "GET" && url.includes(`/${MUC_A_API_PATH}/603797?`)) {
            return createJsonResponse({ code: 0, data: makeMucAEditorRecord() });
          }
          if (method === "PUT") {
            return createJsonResponse({ code: 0, data: JSON.parse(init.body) });
          }
          if (method === "POST" && url.endsWith("/trinh-ky")) {
            vduhSigned = true;
            return createEmptyResponse(200);
          }
          throw new Error(`Unexpected VDUH request: ${method} ${url}`);
        },
      }
    );
    assert.equal(resVduh.ok, true);
    assert.equal(resVduh.data.mucA.signerName, "Trần Đức Minh");
    assert.equal(vduhUris.length, 3);
    for (const uri of vduhUris) {
      assert.equal(uri.startsWith(`${HIS_VDUH_ORIGIN}/editor/bao-cao/EMR_BA012/603797?`), true);
    }
    assert.equal(
      vduhBroadcasts.every((m) => m.apiOrigin === HIS_VDUH_API_ORIGIN && m.patientId === "603797"),
      true
    );
  });

  it("6. Message router (nbDotDieuTriId ?? patientId) & per-(origin, patientId) mucAInFlightMap deduplication", async () => {
    const storage = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: LAN_TOKEN,
      [getBearerTokenStorageKey(HIS_VDUH_API_ORIGIN)]: VDUH_TOKEN,
    });
    const mucAInFlightMap = new Map();

    const countsByOrigin = {
      [HIS_API_ORIGIN]: { put: 0, post: 0, signed: false },
      [HIS_VDUH_API_ORIGIN]: { put: 0, post: 0, signed: false },
    };

    const fetchImpl = async (url, init = {}) => {
      const method = (init.method || "GET").toUpperCase();
      const origin = url.startsWith(HIS_VDUH_API_ORIGIN) ? HIS_VDUH_API_ORIGIN : HIS_API_ORIGIN;
      const tracker = countsByOrigin[origin];

      if (url.includes("/phieu-in/")) {
        return createJsonResponse(
          makeMucAPhieuIn({
            patientId: "603797",
            signed: tracker.signed,
            signerId: origin === HIS_VDUH_API_ORIGIN ? VDUH_LOGIN_ID : LAN_LOGIN_ID,
            signerName: origin === HIS_VDUH_API_ORIGIN ? "Trần Đức Minh" : "Trần Đình Toản",
          })
        );
      }
      if (method === "GET" && url.includes(`/${MUC_A_API_PATH}/603797?`)) {
        await new Promise((r) => setTimeout(r, 15));
        return createJsonResponse({ code: 0, data: makeMucAEditorRecord() });
      }
      if (method === "PUT") {
        tracker.put += 1;
        await new Promise((r) => setTimeout(r, 15));
        return createJsonResponse({ code: 0, data: JSON.parse(init.body) });
      }
      if (method === "POST" && url.endsWith("/trinh-ky")) {
        tracker.post += 1;
        tracker.signed = true;
        return createEmptyResponse(200);
      }
      throw new Error(`Unexpected router request: ${method} ${url}`);
    };

    const handler = createMessageHandler({
      fetchImpl,
      storage,
      runtimeId: "test-extension-id",
      mucAInFlightMap,
      nowMs: VALID_NOW_MS,
      nowDate: VALID_NOW_DATE,
      rng: () => 0,
      runtime: { sendMessage: () => Promise.resolve() },
    });

    const sendRpc = (message, sender = { id: "test-extension-id", origin: HIS_WEB_ORIGIN }) =>
      new Promise((resolve) => {
        const isAsync = handler(message, sender, resolve);
        if (isAsync === false && sender.origin === "https://evil.example") {
          // unauthorized sender calls sendResponse synchronously and returns false
        }
      });

    // Unauthorized sender rejected
    const forbidden = await sendRpc(
      {
        type: MESSAGE_TYPES.AUTO_FILL_AND_SIGN_MUC_A,
        nbDotDieuTriId: "603797",
        ngoaiKhoa: "Đau cổ",
      },
      { id: "test-extension-id", origin: "https://evil.example" }
    );
    assert.equal(forbidden.ok, false);
    assert.equal(forbidden.code, "FORBIDDEN");

    // Two concurrent LAN requests (one using nbDotDieuTriId, one using patientId alias)
    // plus one concurrent VDUH request for the same patientId -> LAN deduplicates to 1, VDUH runs separately
    const [lan1, lan2, vduh1] = await Promise.all([
      sendRpc({
        type: MESSAGE_TYPES.AUTO_FILL_AND_SIGN_MUC_A,
        nbDotDieuTriId: "603797",
        ngoaiKhoa: "Đau cổ gáy",
      }),
      sendRpc({
        type: MESSAGE_TYPES.AUTO_FILL_AND_SIGN_MUC_A,
        patientId: "603797",
        ngoaiKhoa: "Đau cổ gáy",
      }),
      sendRpc(
        {
          type: MESSAGE_TYPES.AUTO_FILL_AND_SIGN_MUC_A,
          patientId: "603797",
          ngoaiKhoa: "Đau cổ gáy",
          hisOrigin: HIS_VDUH_ORIGIN,
        },
        { id: "test-extension-id", origin: HIS_VDUH_ORIGIN }
      ),
    ]);

    assert.equal(lan1, lan2);
    assert.equal(lan1.ok, true);
    assert.equal(vduh1.ok, true);
    assert.equal(vduh1.data.mucA.signerName, "Trần Đức Minh");
    assert.equal(countsByOrigin[HIS_API_ORIGIN].put, 1);
    assert.equal(countsByOrigin[HIS_API_ORIGIN].post, 1);
    assert.equal(countsByOrigin[HIS_VDUH_API_ORIGIN].put, 1);
    assert.equal(countsByOrigin[HIS_VDUH_API_ORIGIN].post, 1);
    assert.equal(mucAInFlightMap.size, 0);
  });
});
