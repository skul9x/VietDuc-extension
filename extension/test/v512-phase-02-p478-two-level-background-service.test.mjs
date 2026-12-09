import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  COVER_SHEET_API_PATH,
  COVER_SHEET_FORM_CODE,
  COVER_SHEET_REPORT_CODE,
  COVER_SHEET_REPORT_ID,
  DISCHARGE_MODES,
  FOUR_FORM_PHIEU_IN_QUERY,
  HIS_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  LOGIN_SIGN_PERMISSION_ID,
  MESSAGE_TYPES,
  MUC_B_API_PATH,
  MUC_B_FORM_CODE,
  MUC_B_REPORT_CODE,
  MUC_B_REPORT_ID,
  PHIEU_IN_QUERY,
  REFERRAL_SIGN_PERMISSION_ID,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import {
  assignCoverSheetSigner,
  fetchPermissionCatalogWithCache,
  getCoverSheetStatus,
} from "../src/background/cover-sheet-service.js";
import {
  getReferralStatus,
  signDirectorTwoForms,
  signReferralFourForms,
} from "../src/background/referral-service.js";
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

const VALID_NOW_MS = Date.UTC(2026, 11, 9, 2, 30, 0); // 2026-12-09 09:30:00+07:00
const VALID_EXP_SEC = Math.floor(VALID_NOW_MS / 1000) + 3600;
const LOGIN_ID = 4576;
const VDUH_LOGIN_ID = 5100;
const DIRECTOR_ID = 4564;
const VDUH_DIRECTOR_ID = 8899;

const LAN_TOKEN = createFakeJwt({
  nhanVienId: LOGIN_ID,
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

const LAN_KCV_CATALOG = [
  { id: DIRECTOR_ID, ma: "VD01207", ten: "Vũ Văn Cường" },
  { id: 4588, ma: "VD01299", ten: "Nguyễn Hữu An" },
];

const VDUH_KCV_CATALOG = [
  { id: VDUH_DIRECTOR_ID, ma: "VD01207", ten: "Vũ Văn Cường (VDUH)" },
];

const LOGIN_PERM_CATALOG = [
  { id: LOGIN_ID, ma: "VD01186", ten: "Trần Đình Toản" },
  { id: VDUH_LOGIN_ID, ma: "VD01264", ten: "Trần Đức Minh" },
];

function makeL1Entry({
  id = 3553299,
  nguoiKyId = LOGIN_ID,
  tenNguoiKy = "Trần Đình Toản",
  trangThai = 10,
  fileSauKy = null,
  thoiGianKy = null,
} = {}) {
  return {
    chuKySo: 1,
    viTri: 1,
    id,
    nguoiKyId,
    quyenKyId: 3,
    tenNguoiKy,
    trangThai,
    fileTruocKy: "ky/2026-12-09/truoc-ky/sample/form.xml",
    fileSauKy,
    thoiGianKy,
  };
}

function makeL2Placeholder(id = 3553299) {
  return {
    chuKySo: 2,
    viTri: 1,
    id,
    nguoiKyId: null,
    quyenKyId: 2202,
    tenNguoiKy: null,
    trangThai: 10,
    fileTruocKy: "ky/2026-12-09/truoc-ky/sample/form.xml",
    fileSauKy: null,
    thoiGianKy: null,
  };
}

function makeL2AssignedEntry({
  id = 3553299,
  nguoiKyId = DIRECTOR_ID,
  tenNguoiKy = "Vũ Văn Cường",
  trangThai = 10,
  fileSauKy = null,
} = {}) {
  return {
    chuKySo: 2,
    viTri: 1,
    id,
    nguoiKyId,
    quyenKyId: 2202,
    tenNguoiKy,
    trangThai,
    fileTruocKy: "ky/2026-12-09/truoc-ky/sample/form.xml",
    fileSauKy,
  };
}

function makeCoverSheetPhieuIn({
  patientId = "594441",
  soCapKy = 2,
  level1Signed = false,
  level2Signed = false,
  withEmptyL2Placeholder = false,
  lichSuKyId = 3553299,
  l1SignerId = LOGIN_ID,
  l1SignerName = "Trần Đình Toản",
  l2SignerId = DIRECTOR_ID,
  l2SignerName = "Vũ Văn Cường",
  mucBSigned = false,
  includeMucB = true,
} = {}) {
  const dsChuKy = [];
  if (level1Signed) {
    dsChuKy.push(
      makeL1Entry({
        id: lichSuKyId,
        nguoiKyId: l1SignerId,
        tenNguoiKy: l1SignerName,
        trangThai: 10,
      })
    );
  }
  if (level2Signed) {
    dsChuKy.push(
      makeL2AssignedEntry({
        id: lichSuKyId,
        nguoiKyId: l2SignerId,
        tenNguoiKy: l2SignerName,
      })
    );
  } else if (withEmptyL2Placeholder) {
    dsChuKy.push(makeL2Placeholder(lichSuKyId));
  }

  const chuKySo = level2Signed ? 2 : level1Signed ? 1 : null;
  const data = [
    {
      id: 1424,
      ma: COVER_SHEET_FORM_CODE,
      baoCaoId: COVER_SHEET_REPORT_ID,
      maBaoCao: COVER_SHEET_REPORT_CODE,
      kySo: true,
      khongIn: false,
      apiBaoCao: COVER_SHEET_API_PATH,
      dsSoPhieu: [
        {
          baoCaoId: COVER_SHEET_REPORT_ID,
          maBaoCao: COVER_SHEET_REPORT_CODE,
          maPhieu: COVER_SHEET_FORM_CODE,
          soPhieu: String(patientId),
          soCapKy,
          chuKySo,
          trangThai: level1Signed || level2Signed ? 10 : 0,
          lichSuKyId: level1Signed || level2Signed ? lichSuKyId : null,
          quyenKyTiepTheoId: level2Signed ? null : level1Signed ? 2202 : 3,
          dsChuKy,
        },
      ],
    },
  ];

  if (includeMucB) {
    data.push({
      id: 1425,
      ma: MUC_B_FORM_CODE,
      baoCaoId: MUC_B_REPORT_ID,
      maBaoCao: MUC_B_REPORT_CODE,
      kySo: true,
      khongIn: false,
      apiBaoCao: MUC_B_API_PATH,
      dsSoPhieu: [
        {
          baoCaoId: MUC_B_REPORT_ID,
          maBaoCao: MUC_B_REPORT_CODE,
          maPhieu: MUC_B_FORM_CODE,
          soPhieu: String(patientId),
          trangThai: mucBSigned ? 10 : 0,
          lichSuKyId: mucBSigned ? 3553310 : null,
          dsChuKy: mucBSigned
            ? [makeL1Entry({ id: 3553310, nguoiKyId: LOGIN_ID, tenNguoiKy: "Trần Đình Toản" })]
            : [],
        },
      ],
    });
  }

  return { code: 0, data };
}

function makeCoverSheetEditorRecord({
  patientId = 594441,
  soCapKy = 2,
  level1Signed = false,
  level2Signed = false,
  withEmptyL2Placeholder = false,
  lichSuKyId = 3553299,
  l1SignerId = LOGIN_ID,
  l1SignerName = "Trần Đình Toản",
} = {}) {
  const dsChuKy = [];
  if (level1Signed) {
    dsChuKy.push(
      makeL1Entry({
        id: lichSuKyId,
        nguoiKyId: l1SignerId,
        tenNguoiKy: l1SignerName,
        trangThai: 10,
      })
    );
  }
  if (level2Signed) {
    dsChuKy.push(makeL2AssignedEntry({ id: lichSuKyId }));
  } else if (withEmptyL2Placeholder) {
    dsChuKy.push(makeL2Placeholder(lichSuKyId));
  }

  return {
    id: patientId,
    baoCaoId: COVER_SHEET_REPORT_ID,
    nbDotDieuTriId: patientId,
    soPhieu: String(patientId),
    cdTruocPhauThuatId: null,
    cdSauPhauThuatId: null,
    cdVaoDieuTriId: 6064,
    cdTuVong: null,
    benhAn: { id: patientId, maCdChinh: "M51.1†" },
    lichSuKy:
      level1Signed || level2Signed
        ? {
            id: lichSuKyId,
            baoCaoId: COVER_SHEET_REPORT_ID,
            chuKySo: level2Signed ? 2 : 1,
            soCapKy,
            trangThai: 10,
            quyenKyTiepTheoId: level2Signed ? null : 2202,
            dsChuKy,
          }
        : null,
  };
}

function makeMucBEditorRecord(patientId = 594441) {
  return {
    id: patientId,
    baoCaoId: MUC_B_REPORT_ID,
    nbDotDieuTriId: patientId,
    soPhieu: String(patientId),
    benhAn: { id: patientId },
    duLieu1: { thanhTien: null },
  };
}

function makeDirectorPhieuIn({
  patientId = "594441",
  p036 = undefined,
  p060List = undefined,
  p054 = undefined,
} = {}) {
  const data = [];
  if (p036 !== null) {
    const entry =
      p036 ??
      {
        baoCaoId: 128,
        maBaoCao: "EMR_BA070",
        maPhieu: "P036",
        soPhieu: String(patientId),
        soCapKy: 2,
        chuKySo: 1,
        trangThai: 50,
        lichSuKyId: 3553301,
        dsChuKy: [
          makeL1Entry({
            id: 3553301,
            trangThai: 50,
            fileSauKy: "ky/2026-12-09/da-ky/p036.xml",
            thoiGianKy: "2026-12-09T09:24:12+07:00",
          }),
          makeL2Placeholder(3553301),
        ],
      };
    data.push({
      id: 155,
      ma: "P036",
      baoCaoId: 128,
      maBaoCao: "EMR_BA070",
      dsSoPhieu: Array.isArray(entry) ? entry : [entry],
    });
  }

  if (p060List !== null) {
    const entries =
      p060List ??
      [
        {
          baoCaoId: 130,
          maBaoCao: "giay_chung_nhan_phau_thuat",
          maPhieu: "P060",
          soPhieu: "20678920",
          soCapKy: 2,
          chuKySo: 1,
          trangThai: 50,
          lichSuKyId: 3553320,
          dsChuKy: [
            makeL1Entry({
              id: 3553320,
              trangThai: 50,
              fileSauKy: "ky/2026-12-09/da-ky/p060-1.xml",
              thoiGianKy: "2026-12-09T09:24:12+07:00",
            }),
            makeL2Placeholder(3553320),
          ],
        },
      ];
    data.push({
      id: 130,
      ma: "P060",
      baoCaoId: 130,
      maBaoCao: "giay_chung_nhan_phau_thuat",
      dsSoPhieu: entries,
    });
  }

  if (p054) {
    data.push({
      id: 7,
      ma: "P054",
      baoCaoId: 7,
      maBaoCao: "EMR_BA072",
      dsSoPhieu: [p054],
    });
  }

  return { code: 0, data };
}

describe("v5.12 Phase 02: Resumable Background 2-Level P478 & signDirectorTwoForms + Shared KCV Cache", () => {
  it("1. P478 fresh 0/2 + Mục B full lifecycle, getCoverSheetStatus 2-level fields, 1/2 resume (other clinician's L1), and 2/2 idempotency", async () => {
    // 1A. Fresh 0/2 -> L1 + L2 + Mục B + post-check
    const storage = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: LAN_TOKEN,
    });
    const settingsStorage = createTrackedStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: {
        hospitalDirectorCode: "VD01207",
        hospitalDirectorName: "Vũ Văn Cường",
      },
    });

    let p478Level = 0;
    let mucBSigned = false;
    const requests = [];

    const fetchImpl = async (url, init = {}) => {
      const method = init.method || "GET";
      const body = init.body ? JSON.parse(init.body) : null;
      requests.push({ url, method, headers: init.headers, body });

      if (url.includes(`/phieu-in/594441?${PHIEU_IN_QUERY}`)) {
        return createJsonResponse(
          makeCoverSheetPhieuIn({
            level1Signed: p478Level >= 1,
            level2Signed: p478Level >= 2,
            withEmptyL2Placeholder: p478Level === 1,
            mucBSigned,
          })
        );
      }
      if (url.includes("dsQuyenKyId=2202")) {
        return createJsonResponse({ code: 0, data: LAN_KCV_CATALOG });
      }
      if (url.includes(`/${COVER_SHEET_API_PATH}/594441?`)) {
        return createJsonResponse({
          code: 0,
          data: makeCoverSheetEditorRecord({
            level1Signed: p478Level >= 1,
            level2Signed: p478Level >= 2,
            withEmptyL2Placeholder: p478Level === 1,
          }),
        });
      }
      if (url.endsWith(`/${COVER_SHEET_API_PATH}/594441`) && method === "PUT") {
        return createJsonResponse({
          code: 0,
          data: {
            ...makeCoverSheetEditorRecord({
              level1Signed: p478Level >= 1,
              level2Signed: p478Level >= 2,
            }),
            ...body,
            id: 594441,
            ...(p478Level >= 1
              ? {
                  lichSuKy: {
                    id: 3553299,
                    baoCaoId: 1002,
                    chuKySo: 1,
                    soCapKy: 2,
                    trangThai: 10,
                    dsChuKy: [makeL1Entry({ id: 3553299 })],
                  },
                }
              : {}),
          },
        });
      }
      if (url.includes(`/${MUC_B_API_PATH}/594441?`)) {
        return createJsonResponse({ code: 0, data: makeMucBEditorRecord(594441) });
      }
      if (url.endsWith(`/${MUC_B_API_PATH}/594441`) && method === "PUT") {
        return createJsonResponse({ code: 0, data: { ...makeMucBEditorRecord(594441), ...body } });
      }
      if (url.endsWith("/api/his/v1/nv-lich-su-ky/trinh-ky") && method === "POST") {
        if (body.baoCaoId === COVER_SHEET_REPORT_ID && body.chuKySo === 1) {
          p478Level = 1;
        } else if (body.baoCaoId === COVER_SHEET_REPORT_ID && body.chuKySo === 2) {
          p478Level = 2;
        } else if (body.baoCaoId === MUC_B_REPORT_ID) {
          mucBSigned = true;
        }
        return createEmptyResponse(200);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    };

    const status0 = await getCoverSheetStatus("594441", {
      fetchImpl,
      storage,
      nowMs: VALID_NOW_MS,
    });
    assert.equal(status0.ok, true);
    assert.equal(status0.data.signed, false);
    assert.equal(status0.data.level1Signed, false);
    assert.equal(status0.data.level2Signed, false);
    assert.equal(status0.data.requiredLevels, 2);
    assert.equal(status0.data.coverSheet.level1Signed, false);
    assert.equal(status0.data.coverSheet.level2Signed, false);
    assert.equal(status0.data.allSigned, false);

    const assignFresh = await assignCoverSheetSigner("594441", {
      fetchImpl,
      storage,
      settingsStorage,
      nowMs: VALID_NOW_MS,
      uuidGenerator: () => "uuid-p478-l1",
    });
    assert.equal(assignFresh.ok, true);
    assert.equal(assignFresh.status, "assigned");
    assert.equal(assignFresh.verified, true);
    assert.equal(assignFresh.data.level1Signed, true);
    assert.equal(assignFresh.data.level2Signed, true);
    assert.equal(assignFresh.data.signed, true);
    assert.equal(assignFresh.data.signedLevelsCount, 2);
    assert.equal(assignFresh.data.level1SignerName, "Trần Đình Toản");
    assert.equal(assignFresh.data.level2SignerName, "Vũ Văn Cường");
    assert.equal(assignFresh.data.level2SignerId, DIRECTOR_ID);
    assert.equal(assignFresh.data.coverSheet.level2Signed, true);
    assert.equal(assignFresh.data.mucB.signed, true);
    assert.equal(assignFresh.data.allSigned, true);

    const trinhKyCalls = requests.filter((req) => req.url.endsWith("/trinh-ky"));
    assert.equal(trinhKyCalls.length, 3);
    // L1 P478
    assert.equal(trinhKyCalls[0].body.baoCaoId, 1002);
    assert.equal(trinhKyCalls[0].body.chuKySo, 1);
    assert.equal(trinhKyCalls[0].body.nguoiKyId, LOGIN_ID);
    assert.equal(trinhKyCalls[0].body.duLieu.uniqKey, "uuid-p478-l1");
    // L2 P478 matches ki-to-bia/ capture
    assert.equal(trinhKyCalls[1].body.baoCaoId, 1002);
    assert.equal(trinhKyCalls[1].body.chuKySo, 2);
    assert.equal(trinhKyCalls[1].body.viTri, 1);
    assert.equal(trinhKyCalls[1].body.id, 3553299);
    assert.equal(trinhKyCalls[1].body.nguoiKyId, DIRECTOR_ID);
    assert.equal(Object.hasOwn(trinhKyCalls[1].body.duLieu, "uniqKey"), false);
    assert.equal(trinhKyCalls[1].body.duLieu.cdTuVong, null);
    assert.equal(trinhKyCalls[1].body.duLieu.lichSuKy_id, 3553299);
    // Mục B P116
    assert.equal(trinhKyCalls[2].body.baoCaoId, 493);
    assert.equal(trinhKyCalls[2].body.nguoiKyId, LOGIN_ID);

    // 1B. 2/2 idempotency on already signed patient -> 0 PUT/POST/KCV calls
    requests.length = 0;
    const status2 = await getCoverSheetStatus("594441", {
      fetchImpl,
      storage,
      nowMs: VALID_NOW_MS,
    });
    assert.equal(status2.ok, true);
    assert.equal(status2.data.level1Signed, true);
    assert.equal(status2.data.level2Signed, true);
    assert.equal(status2.data.allSigned, true);

    const idempotent = await assignCoverSheetSigner("594441", {
      fetchImpl,
      storage,
      settingsStorage,
      nowMs: VALID_NOW_MS,
    });
    assert.equal(idempotent.ok, true);
    assert.equal(idempotent.status, "already_signed");
    assert.equal(idempotent.data.allSigned, true);
    assert.equal(
      requests.some((req) => req.method === "PUT" || req.method === "POST"),
      false
    );

    // 1C. 1/2 resume where L1 was signed by ANOTHER clinician and HIS pre-created empty L2 placeholder
    const resumeStorage = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: LAN_TOKEN,
    });
    let resumeLevel = 1;
    let resumeMucB = false;
    const resumeReqs = [];

    const resumeFetch = async (url, init = {}) => {
      const method = init.method || "GET";
      const body = init.body ? JSON.parse(init.body) : null;
      resumeReqs.push({ url, method, body });

      if (url.includes(`/phieu-in/594442?${PHIEU_IN_QUERY}`)) {
        return createJsonResponse(
          makeCoverSheetPhieuIn({
            patientId: "594442",
            level1Signed: true,
            level2Signed: resumeLevel >= 2,
            withEmptyL2Placeholder: resumeLevel === 1,
            lichSuKyId: 3554000,
            l1SignerId: 9999,
            l1SignerName: "BS Khác",
            mucBSigned: resumeMucB,
          })
        );
      }
      if (url.includes("dsQuyenKyId=2202")) {
        return createJsonResponse({ code: 0, data: LAN_KCV_CATALOG });
      }
      if (url.includes(`/${COVER_SHEET_API_PATH}/594442?`)) {
        return createJsonResponse({
          code: 0,
          data: makeCoverSheetEditorRecord({
            patientId: 594442,
            level1Signed: true,
            withEmptyL2Placeholder: true,
            lichSuKyId: 3554000,
            l1SignerId: 9999,
            l1SignerName: "BS Khác",
          }),
        });
      }
      if (url.endsWith(`/${COVER_SHEET_API_PATH}/594442`) && method === "PUT") {
        return createJsonResponse({
          code: 0,
          data: {
            ...makeCoverSheetEditorRecord({
              patientId: 594442,
              level1Signed: true,
              withEmptyL2Placeholder: true,
              lichSuKyId: 3554000,
              l1SignerId: 9999,
              l1SignerName: "BS Khác",
            }),
            ...body,
            id: 594442,
          },
        });
      }
      if (url.includes(`/${MUC_B_API_PATH}/594442?`)) {
        return createJsonResponse({ code: 0, data: makeMucBEditorRecord(594442) });
      }
      if (url.endsWith(`/${MUC_B_API_PATH}/594442`) && method === "PUT") {
        return createJsonResponse({ code: 0, data: { ...makeMucBEditorRecord(594442), ...body } });
      }
      if (url.endsWith("/trinh-ky") && method === "POST") {
        if (body.baoCaoId === 1002) {
          resumeLevel = 2;
        } else if (body.baoCaoId === 493) {
          resumeMucB = true;
        }
        return createEmptyResponse(200);
      }
      throw new Error(`Unexpected resume request: ${method} ${url}`);
    };

    const resumeRes = await assignCoverSheetSigner("594442", {
      fetchImpl: resumeFetch,
      storage: resumeStorage,
      settings: { hospitalDirectorCode: "VD01207" },
      nowMs: VALID_NOW_MS,
    });
    assert.equal(resumeRes.ok, true);
    assert.equal(resumeRes.status, "assigned");
    assert.equal(resumeRes.verified, true);
    assert.equal(resumeRes.data.level1SignerName, "BS Khác");
    assert.equal(resumeRes.data.level2SignerName, "Vũ Văn Cường");
    assert.equal(resumeRes.data.allSigned, true);
    const resumeCoverPosts = resumeReqs.filter(
      (r) => r.url.endsWith("/trinh-ky") && r.body.baoCaoId === 1002
    );
    assert.equal(resumeCoverPosts.length, 1);
    assert.equal(resumeCoverPosts[0].body.chuKySo, 2);
    assert.equal(resumeCoverPosts[0].body.id, 3554000);
  });

  it("2. P478 soCapKy === 1 adaptation, lichSuKyId phieu-in fallback, MISSING_LICH_SU_KY_ID partial continuation & timeout reconciliation", async () => {
    // 2A. soCapKy === 1 skips Level 2 and KCV 2202 completely
    const storage1 = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: LAN_TOKEN,
    });
    let lvl1Only = false;
    let mucB1 = false;
    const reqs1 = [];

    const fetch1 = async (url, init = {}) => {
      const method = init.method || "GET";
      const body = init.body ? JSON.parse(init.body) : null;
      reqs1.push({ url, method, body });

      if (url.includes(`/phieu-in/594443?${PHIEU_IN_QUERY}`)) {
        return createJsonResponse(
          makeCoverSheetPhieuIn({
            patientId: "594443",
            soCapKy: 1,
            level1Signed: lvl1Only,
            mucBSigned: mucB1,
          })
        );
      }
      if (url.includes("dsQuyenKyId=2202")) {
        throw new Error("KCV catalog must NOT be called when soCapKy === 1");
      }
      if (url.includes(`/${COVER_SHEET_API_PATH}/594443?`)) {
        return createJsonResponse({
          code: 0,
          data: makeCoverSheetEditorRecord({ patientId: 594443, soCapKy: 1 }),
        });
      }
      if (url.endsWith(`/${COVER_SHEET_API_PATH}/594443`) && method === "PUT") {
        return createJsonResponse({
          code: 0,
          data: { ...makeCoverSheetEditorRecord({ patientId: 594443, soCapKy: 1 }), ...body, id: 594443 },
        });
      }
      if (url.includes(`/${MUC_B_API_PATH}/594443?`)) {
        return createJsonResponse({ code: 0, data: makeMucBEditorRecord(594443) });
      }
      if (url.endsWith(`/${MUC_B_API_PATH}/594443`) && method === "PUT") {
        return createJsonResponse({ code: 0, data: { ...makeMucBEditorRecord(594443), ...body } });
      }
      if (url.endsWith("/trinh-ky") && method === "POST") {
        if (body.baoCaoId === 1002) {
          lvl1Only = true;
        } else {
          mucB1 = true;
        }
        return createEmptyResponse(200);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    };

    const res1of1 = await assignCoverSheetSigner("594443", {
      fetchImpl: fetch1,
      storage: storage1,
      nowMs: VALID_NOW_MS,
      uuidGenerator: () => "uuid-1of1",
    });
    assert.equal(res1of1.ok, true);
    assert.equal(res1of1.status, "assigned");
    assert.equal(res1of1.verified, true);
    assert.equal(res1of1.data.requiredLevels, 1);
    assert.equal(res1of1.data.level2Skipped, true);
    assert.equal(res1of1.data.level1Signed, true);
    assert.equal(res1of1.data.level2Signed, false);
    assert.equal(res1of1.data.signed, true);
    assert.equal(res1of1.data.allSigned, true);
    assert.equal(reqs1.some((r) => r.url.includes("dsQuyenKyId=2202")), false);

    // 2B. lichSuKyId null on L2 GET -> recovered via 1 phieu-in fallback -> L2 succeeds
    const storageFb = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: LAN_TOKEN,
    });
    let fbP478Level = 0;
    let fbPhieuInCalls = 0;
    const fetchFb = async (url, init = {}) => {
      const method = init.method || "GET";
      const body = init.body ? JSON.parse(init.body) : null;
      if (url.includes(`/phieu-in/594444?${PHIEU_IN_QUERY}`)) {
        fbPhieuInCalls += 1;
        return createJsonResponse(
          makeCoverSheetPhieuIn({
            patientId: "594444",
            level1Signed: fbP478Level >= 1,
            level2Signed: fbP478Level >= 2,
            lichSuKyId: 3555001,
            includeMucB: false,
          })
        );
      }
      if (url.includes("dsQuyenKyId=2202")) {
        return createJsonResponse({ code: 0, data: LAN_KCV_CATALOG });
      }
      if (url.includes(`/${COVER_SHEET_API_PATH}/594444?`)) {
        // Always return lichSuKy: null even after L1 to exercise phieu-in fallback!
        return createJsonResponse({
          code: 0,
          data: makeCoverSheetEditorRecord({ patientId: 594444, level1Signed: false }),
        });
      }
      if (url.endsWith(`/${COVER_SHEET_API_PATH}/594444`) && method === "PUT") {
        return createJsonResponse({
          code: 0,
          data: { ...makeCoverSheetEditorRecord({ patientId: 594444 }), ...body, id: 594444 },
        });
      }
      if (url.endsWith("/trinh-ky") && method === "POST") {
        if (body.chuKySo === 1) {
          fbP478Level = 1;
        } else {
          assert.equal(body.id, 3555001);
          fbP478Level = 2;
        }
        return createEmptyResponse(200);
      }
      throw new Error(`Unexpected fallback request: ${method} ${url}`);
    };

    const resFb = await assignCoverSheetSigner("594444", {
      fetchImpl: fetchFb,
      storage: storageFb,
      settings: { hospitalDirectorCode: "VD01207" },
      includeMucB: false,
      nowMs: VALID_NOW_MS,
      uuidGenerator: () => "uuid-fb",
    });
    assert.equal(resFb.ok, true);
    assert.equal(resFb.data.level2Signed, true);
    assert.equal(fbPhieuInCalls, 3); // initial + fallback + post-check

    // 2C. lichSuKyId still null after fallback -> MISSING_LICH_SU_KY_ID partial continuation into Mục B
    const storageMissingId = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: LAN_TOKEN,
    });
    let mucBMissingSigned = false;
    const fetchMissingId = async (url, init = {}) => {
      const method = init.method || "GET";
      const body = init.body ? JSON.parse(init.body) : null;
      if (url.includes(`/phieu-in/594445?${PHIEU_IN_QUERY}`)) {
        return createJsonResponse(
          makeCoverSheetPhieuIn({
            patientId: "594445",
            level1Signed: false,
            mucBSigned: mucBMissingSigned,
          })
        );
      }
      if (url.includes("dsQuyenKyId=2202")) {
        return createJsonResponse({ code: 0, data: LAN_KCV_CATALOG });
      }
      if (url.includes(`/${COVER_SHEET_API_PATH}/594445?`)) {
        return createJsonResponse({
          code: 0,
          data: makeCoverSheetEditorRecord({ patientId: 594445, level1Signed: false }),
        });
      }
      if (url.endsWith(`/${COVER_SHEET_API_PATH}/594445`) && method === "PUT") {
        return createJsonResponse({
          code: 0,
          data: { ...makeCoverSheetEditorRecord({ patientId: 594445 }), ...body, id: 594445 },
        });
      }
      if (url.includes(`/${MUC_B_API_PATH}/594445?`)) {
        return createJsonResponse({ code: 0, data: makeMucBEditorRecord(594445) });
      }
      if (url.endsWith(`/${MUC_B_API_PATH}/594445`) && method === "PUT") {
        return createJsonResponse({ code: 0, data: { ...makeMucBEditorRecord(594445), ...body } });
      }
      if (url.endsWith("/trinh-ky") && method === "POST") {
        if (body.baoCaoId === 493) {
          mucBMissingSigned = true;
        }
        return createEmptyResponse(200);
      }
      throw new Error(`Unexpected missing-id request: ${method} ${url}`);
    };

    const resMissingId = await assignCoverSheetSigner("594445", {
      fetchImpl: fetchMissingId,
      storage: storageMissingId,
      settings: { hospitalDirectorCode: "VD01207" },
      nowMs: VALID_NOW_MS,
      uuidGenerator: () => "uuid-missing-id",
    });
    assert.equal(resMissingId.ok, false);
    assert.equal(resMissingId.partial, true);
    assert.equal(resMissingId.code, "MISSING_LICH_SU_KY_ID");
    assert.equal(resMissingId.data.level1Signed, true);
    assert.equal(resMissingId.data.level2Signed, false);
    assert.equal(resMissingId.data.mucB.signed, true);
    assert.equal(resMissingId.data.allSigned, false);

    // 2D. L2 POST /trinh-ky Timeout reconciled by post-check phieu-in
    const storageTimeout = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: LAN_TOKEN,
    });
    let timeoutLevel = 1;
    const fetchTimeout = async (url, init = {}) => {
      const method = init.method || "GET";
      const body = init.body ? JSON.parse(init.body) : null;
      if (url.includes(`/phieu-in/594446?${PHIEU_IN_QUERY}`)) {
        return createJsonResponse(
          makeCoverSheetPhieuIn({
            patientId: "594446",
            level1Signed: true,
            level2Signed: timeoutLevel >= 2,
            includeMucB: false,
          })
        );
      }
      if (url.includes("dsQuyenKyId=2202")) {
        return createJsonResponse({ code: 0, data: LAN_KCV_CATALOG });
      }
      if (url.includes(`/${COVER_SHEET_API_PATH}/594446?`)) {
        return createJsonResponse({
          code: 0,
          data: makeCoverSheetEditorRecord({ patientId: 594446, level1Signed: true }),
        });
      }
      if (url.endsWith(`/${COVER_SHEET_API_PATH}/594446`) && method === "PUT") {
        return createJsonResponse({
          code: 0,
          data: {
            ...makeCoverSheetEditorRecord({ patientId: 594446, level1Signed: true }),
            ...body,
            id: 594446,
          },
        });
      }
      if (url.endsWith("/trinh-ky") && method === "POST") {
        // Server processed L2, then connection timed out before response reached client
        timeoutLevel = 2;
        const err = new Error("Aborted");
        err.name = "AbortError";
        throw err;
      }
      throw new Error(`Unexpected timeout request: ${method} ${url}`);
    };

    const resTimeoutReconciled = await assignCoverSheetSigner("594446", {
      fetchImpl: fetchTimeout,
      storage: storageTimeout,
      settings: { hospitalDirectorCode: "VD01207" },
      includeMucB: false,
      nowMs: VALID_NOW_MS,
    });
    assert.equal(resTimeoutReconciled.ok, true);
    assert.equal(resTimeoutReconciled.status, "assigned");
    assert.equal(resTimeoutReconciled.verified, true);
    assert.equal(resTimeoutReconciled.data.level2Signed, true);
    assert.equal(resTimeoutReconciled.data.level2Error, null);
    assert.equal(resTimeoutReconciled.data.allSigned, true);
  });

  it("3. P478 partial L2 failure continuation (Mục B still signs) + retry recovery, L1 failure halt, and 401 short-circuit", async () => {
    // 3A. Missing KCV permission on L2 -> partial: true, Mục B STILL signs; retry with valid code completes L2 only
    const storage = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: LAN_TOKEN,
    });
    let stateLevel = 0;
    let stateMucB = false;
    const retryReqs = [];

    const fetchPartial = async (url, init = {}) => {
      const method = init.method || "GET";
      const body = init.body ? JSON.parse(init.body) : null;
      retryReqs.push({ url, method, body });

      if (url.includes(`/phieu-in/594447?${PHIEU_IN_QUERY}`)) {
        return createJsonResponse(
          makeCoverSheetPhieuIn({
            patientId: "594447",
            level1Signed: stateLevel >= 1,
            level2Signed: stateLevel >= 2,
            mucBSigned: stateMucB,
          })
        );
      }
      if (url.includes("dsQuyenKyId=2202")) {
        return createJsonResponse({ code: 0, data: LAN_KCV_CATALOG });
      }
      if (url.includes(`/${COVER_SHEET_API_PATH}/594447?`)) {
        return createJsonResponse({
          code: 0,
          data: makeCoverSheetEditorRecord({
            patientId: 594447,
            level1Signed: stateLevel >= 1,
            level2Signed: stateLevel >= 2,
          }),
        });
      }
      if (url.endsWith(`/${COVER_SHEET_API_PATH}/594447`) && method === "PUT") {
        return createJsonResponse({
          code: 0,
          data: {
            ...makeCoverSheetEditorRecord({ patientId: 594447, level1Signed: stateLevel >= 1 }),
            ...body,
            id: 594447,
          },
        });
      }
      if (url.includes(`/${MUC_B_API_PATH}/594447?`)) {
        return createJsonResponse({ code: 0, data: makeMucBEditorRecord(594447) });
      }
      if (url.endsWith(`/${MUC_B_API_PATH}/594447`) && method === "PUT") {
        return createJsonResponse({ code: 0, data: { ...makeMucBEditorRecord(594447), ...body } });
      }
      if (url.endsWith("/trinh-ky") && method === "POST") {
        if (body.baoCaoId === 1002 && body.chuKySo === 1) {
          stateLevel = 1;
        } else if (body.baoCaoId === 1002 && body.chuKySo === 2) {
          stateLevel = 2;
        } else if (body.baoCaoId === 493) {
          stateMucB = true;
        }
        return createEmptyResponse(200);
      }
      throw new Error(`Unexpected partial request: ${method} ${url}`);
    };

    const partialRes = await assignCoverSheetSigner("594447", {
      fetchImpl: fetchPartial,
      storage,
      settings: { hospitalDirectorCode: "NO_KCV_USER" },
      nowMs: VALID_NOW_MS,
      uuidGenerator: () => "uuid-partial",
    });
    assert.equal(partialRes.ok, false);
    assert.equal(partialRes.partial, true);
    assert.equal(partialRes.code, "SIGNER_MISSING_KCV_PERMISSION");
    assert.equal(partialRes.data.level1Signed, true);
    assert.equal(partialRes.data.level2Signed, false);
    assert.equal(partialRes.data.coverSheet.level1Signed, true);
    assert.equal(partialRes.data.coverSheet.level2Signed, false);
    assert.equal(partialRes.data.mucB.signed, true);
    assert.equal(partialRes.data.allSigned, false);

    // Retry with valid KCV director: skips L1 and already-signed Mục B, completes L2 only
    retryReqs.length = 0;
    const retryRes = await assignCoverSheetSigner("594447", {
      fetchImpl: fetchPartial,
      storage,
      settings: { hospitalDirectorCode: "VD01207" },
      nowMs: VALID_NOW_MS,
    });
    assert.equal(retryRes.ok, true);
    assert.equal(retryRes.status, "assigned");
    assert.equal(retryRes.verified, true);
    assert.equal(retryRes.data.level1Signed, true);
    assert.equal(retryRes.data.level2Signed, true);
    assert.equal(retryRes.data.mucB.signed, true);
    assert.equal(retryRes.data.allSigned, true);
    assert.equal(retryReqs.some((r) => r.url.includes(MUC_B_API_PATH)), false);
    const retryPosts = retryReqs.filter((r) => r.url.endsWith("/trinh-ky"));
    assert.equal(retryPosts.length, 1);
    assert.equal(retryPosts[0].body.chuKySo, 2);

    // 3B. L1 PUT failure halts immediately (0 L2 calls, 0 KCV calls, 0 Mục B calls)
    const l1FailReqs = [];
    const l1FailRes = await assignCoverSheetSigner("594448", {
      fetchImpl: async (url, init = {}) => {
        l1FailReqs.push({ url, method: init.method || "GET" });
        if (url.includes(`/phieu-in/594448?${PHIEU_IN_QUERY}`)) {
          return createJsonResponse(makeCoverSheetPhieuIn({ patientId: "594448" }));
        }
        if (url.includes(`/${COVER_SHEET_API_PATH}/594448?`)) {
          return createJsonResponse({ code: 0, data: makeCoverSheetEditorRecord({ patientId: 594448 }) });
        }
        if (url.endsWith(`/${COVER_SHEET_API_PATH}/594448`) && init.method === "PUT") {
          return createJsonResponse({ code: 500, message: "Server PUT failed" }, 500);
        }
        throw new Error(`Should have halted on L1 PUT failure: ${url}`);
      },
      storage: createTrackedStorage({ [getBearerTokenStorageKey(HIS_API_ORIGIN)]: LAN_TOKEN }),
      nowMs: VALID_NOW_MS,
    });
    assert.equal(l1FailRes.ok, false);
    assert.equal(l1FailRes.partial, undefined);
    assert.equal(l1FailReqs.some((r) => r.url.includes("dsQuyenKyId=2202")), false);
    assert.equal(l1FailReqs.some((r) => r.url.includes(MUC_B_API_PATH)), false);

    // 3C. 401 on L2 short-circuits immediately (evicts token, 0 Mục B calls)
    const authStorage = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: LAN_TOKEN,
    });
    const authReqs = [];
    const auth401Res = await assignCoverSheetSigner("594449", {
      fetchImpl: async (url, init = {}) => {
        authReqs.push({ url, method: init.method || "GET" });
        if (url.includes(`/phieu-in/594449?${PHIEU_IN_QUERY}`)) {
          return createJsonResponse(
            makeCoverSheetPhieuIn({ patientId: "594449", level1Signed: true })
          );
        }
        if (url.includes("dsQuyenKyId=2202")) {
          return createJsonResponse({ code: 0, data: LAN_KCV_CATALOG });
        }
        if (url.includes(`/${COVER_SHEET_API_PATH}/594449?`)) {
          return createEmptyResponse(401);
        }
        throw new Error(`Should have aborted on 401: ${url}`);
      },
      storage: authStorage,
      settings: { hospitalDirectorCode: "VD01207" },
      nowMs: VALID_NOW_MS,
    });
    assert.equal(auth401Res.ok, false);
    assert.equal(auth401Res.code, "UNAUTHORIZED");
    assert.equal(authStorage.removedKeys.includes(getBearerTokenStorageKey(HIS_API_ORIGIN)), true);
    assert.equal(authReqs.some((r) => r.url.includes(MUC_B_API_PATH)), false);
  });

  it("4. signDirectorTwoForms happy path (P036 + multi-item P060), missing P060 non-error skip, NO_DIRECTOR_FORMS, already_signed idempotency, and getReferralStatus directorTwoForms", async () => {
    const storage = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: LAN_TOKEN,
    });

    const p060Done = {
      baoCaoId: 130,
      maBaoCao: "giay_chung_nhan_phau_thuat",
      maPhieu: "P060",
      soPhieu: "20678919",
      soCapKy: 2,
      chuKySo: 2,
      trangThai: 10,
      lichSuKyId: 3553319,
      dsChuKy: [
        makeL1Entry({ id: 3553319, trangThai: 50, fileSauKy: "da-ky/p060-0.xml" }),
        makeL2AssignedEntry({ id: 3553319 }),
      ],
    };
    const p060Ready = {
      baoCaoId: 130,
      maBaoCao: "giay_chung_nhan_phau_thuat",
      maPhieu: "P060",
      soPhieu: "20678920",
      soCapKy: 2,
      chuKySo: 1,
      trangThai: 50,
      lichSuKyId: 3553320,
      dsChuKy: [
        makeL1Entry({
          id: 3553320,
          trangThai: 50,
          fileSauKy: "da-ky/p060-1.xml",
          thoiGianKy: "2026-12-09T09:24:12+07:00",
        }),
        makeL2Placeholder(3553320),
      ],
    };

    const assignedIds = new Set([3553319]);
    const trinhKyCalls = [];

    const buildCurrentPhieuIn = () =>
      makeDirectorPhieuIn({
        patientId: "594441",
        p036: {
          baoCaoId: 128,
          maBaoCao: "EMR_BA070",
          maPhieu: "P036",
          soPhieu: "594441",
          soCapKy: 2,
          chuKySo: assignedIds.has(3553301) ? 2 : 1,
          trangThai: assignedIds.has(3553301) ? 10 : 50,
          lichSuKyId: 3553301,
          dsChuKy: [
            makeL1Entry({
              id: 3553301,
              trangThai: 50,
              fileSauKy: "da-ky/p036.xml",
              thoiGianKy: "2026-12-09T09:24:12+07:00",
            }),
            assignedIds.has(3553301)
              ? makeL2AssignedEntry({ id: 3553301 })
              : makeL2Placeholder(3553301),
          ],
        },
        p060List: [
          p060Done,
          {
            ...p060Ready,
            chuKySo: assignedIds.has(3553320) ? 2 : 1,
            trangThai: assignedIds.has(3553320) ? 10 : 50,
            dsChuKy: [
              p060Ready.dsChuKy[0],
              assignedIds.has(3553320)
                ? makeL2AssignedEntry({ id: 3553320 })
                : makeL2Placeholder(3553320),
            ],
          },
        ],
      });

    const fetchImpl = async (url, init = {}) => {
      const method = init.method || "GET";
      const body = init.body ? JSON.parse(init.body) : null;
      if (url.includes("/noi-tru/594441")) {
        return createJsonResponse({ code: 0, data: { id: 594441, diaChi: "Hà Nội" } });
      }
      if (url.includes(`/phieu-in/594441?${FOUR_FORM_PHIEU_IN_QUERY}`)) {
        return createJsonResponse(buildCurrentPhieuIn());
      }
      if (url.includes("dsQuyenKyId=2202")) {
        return createJsonResponse({ code: 0, data: LAN_KCV_CATALOG });
      }
      if (url.endsWith("/trinh-ky") && method === "POST") {
        trinhKyCalls.push({ body, headers: init.headers });
        assignedIds.add(body.id);
        return createJsonResponse({ code: 0, data: { id: body.id, trangThai: 10 } });
      }
      throw new Error(`Unexpected director request: ${method} ${url}`);
    };

    // getReferralStatus preserves directorTwoForms
    const statusRes = await getReferralStatus("594441", {
      fetchImpl,
      storage,
      mode: DISCHARGE_MODES.RA_VIEN,
      nowMs: VALID_NOW_MS,
    });
    assert.equal(statusRes.ok, true);
    assert.equal(statusRes.data.directorTwoForms.existingCount, 3);
    assert.equal(statusRes.data.directorTwoForms.assignedCount, 1);
    assert.equal(statusRes.data.directorTwoForms.readyCount, 2);

    // signDirectorTwoForms assigns P036 + ready P060, skips already-assigned P060
    const signRes = await signDirectorTwoForms(
      "594441",
      { settings: { hospitalDirectorCode: "VD01207" } },
      { fetchImpl, storage, nowMs: VALID_NOW_MS }
    );
    assert.equal(signRes.ok, true);
    assert.equal(signRes.status, "assigned");
    assert.equal(signRes.verified, true);
    assert.equal(signRes.data.completedItems.length, 2);
    assert.equal(signRes.data.alreadyAssignedItems.length, 1);
    assert.equal(signRes.data.failedItems.length, 0);
    assert.equal(signRes.data.directorTwoForms.allAssigned, true);
    assert.equal(trinhKyCalls.length, 2);
    assert.deepEqual(trinhKyCalls[0].body, { id: 3553301, chuKySo: 2, nguoiKyId: DIRECTOR_ID });
    assert.deepEqual(trinhKyCalls[1].body, { id: 3553320, chuKySo: 2, nguoiKyId: DIRECTOR_ID });
    assert.equal(
      trinhKyCalls[0].headers.uri,
      `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594441`
    );

    // Second call -> already_signed idempotency (0 POST calls)
    trinhKyCalls.length = 0;
    const alreadyRes = await signDirectorTwoForms(
      "594441",
      { settings: { hospitalDirectorCode: "VD01207" } },
      { fetchImpl, storage, nowMs: VALID_NOW_MS }
    );
    assert.equal(alreadyRes.ok, true);
    assert.equal(alreadyRes.status, "already_signed");
    assert.equal(trinhKyCalls.length, 0);

    // Missing P060 (non-surgical patient) -> signs P036 without error
    let p036OnlyDone = false;
    const noP060Res = await signDirectorTwoForms(
      "594450",
      { settings: { hospitalDirectorCode: "VD01207" } },
      {
        fetchImpl: async (url, init = {}) => {
          if (url.includes(`/phieu-in/594450?${FOUR_FORM_PHIEU_IN_QUERY}`)) {
            return createJsonResponse(
              makeDirectorPhieuIn({
                patientId: "594450",
                p036: {
                  baoCaoId: 128,
                  maBaoCao: "EMR_BA070",
                  maPhieu: "P036",
                  soPhieu: "594450",
                  soCapKy: 2,
                  chuKySo: p036OnlyDone ? 2 : 1,
                  trangThai: p036OnlyDone ? 10 : 50,
                  lichSuKyId: 3556001,
                  dsChuKy: [
                    makeL1Entry({ id: 3556001, trangThai: 50, fileSauKy: "da-ky/p036-only.xml" }),
                    p036OnlyDone
                      ? makeL2AssignedEntry({ id: 3556001 })
                      : makeL2Placeholder(3556001),
                  ],
                },
                p060List: null,
              })
            );
          }
          if (url.endsWith("/trinh-ky") && init.method === "POST") {
            p036OnlyDone = true;
            return createJsonResponse({ code: 0, data: { id: 3556001 } });
          }
          throw new Error(`Unexpected noP060 request: ${url}`);
        },
        storage,
        nowMs: VALID_NOW_MS,
      }
    );
    assert.equal(noP060Res.ok, true);
    assert.equal(noP060Res.status, "assigned");
    assert.equal(noP060Res.data.completedItems.length, 1);
    assert.equal(noP060Res.data.directorTwoForms.forms.P060.exists, false);
    assert.match(noP060Res.message, /Bỏ qua P060/);

    // Neither P036 nor P060 exists -> NO_DIRECTOR_FORMS
    const emptyRes = await signDirectorTwoForms(
      "594451",
      { settings: { hospitalDirectorCode: "VD01207" } },
      {
        fetchImpl: async (url) => {
          if (url.includes(`/phieu-in/594451?${FOUR_FORM_PHIEU_IN_QUERY}`)) {
            return createJsonResponse(
              makeDirectorPhieuIn({ patientId: "594451", p036: null, p060List: null })
            );
          }
          throw new Error(`Unexpected empty request: ${url}`);
        },
        storage,
        nowMs: VALID_NOW_MS,
      }
    );
    assert.equal(emptyRes.ok, false);
    assert.equal(emptyRes.code, "NO_DIRECTOR_FORMS");
  });

  it("5. signDirectorTwoForms Gate 3B (P036 trangThai: 10 blocked with 0 POST, P060 trangThai: 50 STILL signs -> partial: true), 4C non-auth error continuation, 401 short-circuit & timeout reconciliation", async () => {
    const storage = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: LAN_TOKEN,
    });

    // 5A. Gate 3B: P036 assigned-only (trangThai: 10) blocked upfront; P060 digitally signed (50) STILL signs
    let p060Assigned3B = false;
    const postCalls3B = [];
    const res3B = await signDirectorTwoForms(
      "594460",
      { settings: { hospitalDirectorCode: "VD01207" } },
      {
        fetchImpl: async (url, init = {}) => {
          const body = init.body ? JSON.parse(init.body) : null;
          if (url.includes("dsQuyenKyId=2202")) {
            return createJsonResponse({ code: 0, data: LAN_KCV_CATALOG });
          }
          if (url.includes(`/phieu-in/594460?${FOUR_FORM_PHIEU_IN_QUERY}`)) {
            return createJsonResponse(
              makeDirectorPhieuIn({
                patientId: "594460",
                p036: {
                  baoCaoId: 128,
                  maBaoCao: "EMR_BA070",
                  maPhieu: "P036",
                  soPhieu: "594460",
                  soCapKy: 2,
                  chuKySo: 1,
                  trangThai: 10,
                  lichSuKyId: 3557001,
                  dsChuKy: [makeL1Entry({ id: 3557001, trangThai: 10 })],
                },
                p060List: [
                  {
                    baoCaoId: 130,
                    maBaoCao: "giay_chung_nhan_phau_thuat",
                    maPhieu: "P060",
                    soPhieu: "20679001",
                    soCapKy: 2,
                    chuKySo: p060Assigned3B ? 2 : 1,
                    trangThai: p060Assigned3B ? 10 : 50,
                    lichSuKyId: 3557002,
                    dsChuKy: [
                      makeL1Entry({
                        id: 3557002,
                        trangThai: 50,
                        fileSauKy: "da-ky/p060.xml",
                      }),
                      p060Assigned3B
                        ? makeL2AssignedEntry({ id: 3557002 })
                        : makeL2Placeholder(3557002),
                    ],
                  },
                ],
              })
            );
          }
          if (url.endsWith("/trinh-ky") && init.method === "POST") {
            postCalls3B.push(body);
            p060Assigned3B = true;
            return createJsonResponse({ code: 0, data: { id: body.id } });
          }
          throw new Error(`Unexpected 3B request: ${url}`);
        },
        storage,
        nowMs: VALID_NOW_MS,
      }
    );
    assert.equal(res3B.ok, false);
    assert.equal(res3B.partial, true);
    assert.equal(res3B.code, "LEVEL1_NOT_DIGITALLY_SIGNED");
    assert.equal(postCalls3B.length, 1);
    assert.equal(postCalls3B[0].id, 3557002); // 0 POST for P036 (3557001)!
    assert.equal(res3B.data.completedItems.length, 1);
    assert.equal(res3B.data.completedItems[0].formCode, "P060");
    assert.equal(res3B.data.failedItems.length, 1);
    assert.equal(res3B.data.failedItems[0].formCode, "P036");
    assert.equal(res3B.data.failedItems[0].code, "LEVEL1_NOT_DIGITALLY_SIGNED");

    // 5B. 4C: Non-auth HTTP 500 on P036 POST /trinh-ky -> P060 STILL executes -> partial: true
    let p060Assigned4C = false;
    const postCalls4C = [];
    const res4C = await signDirectorTwoForms(
      "594461",
      { settings: { hospitalDirectorCode: "VD01207" } },
      {
        fetchImpl: async (url, init = {}) => {
          const body = init.body ? JSON.parse(init.body) : null;
          if (url.includes(`/phieu-in/594461?${FOUR_FORM_PHIEU_IN_QUERY}`)) {
            return createJsonResponse(
              makeDirectorPhieuIn({
                patientId: "594461",
                p036: {
                  baoCaoId: 128,
                  maBaoCao: "EMR_BA070",
                  maPhieu: "P036",
                  soPhieu: "594461",
                  soCapKy: 2,
                  chuKySo: 1,
                  trangThai: 50,
                  lichSuKyId: 3557101,
                  dsChuKy: [
                    makeL1Entry({ id: 3557101, trangThai: 50, fileSauKy: "da-ky/p036.xml" }),
                    makeL2Placeholder(3557101),
                  ],
                },
                p060List: [
                  {
                    baoCaoId: 130,
                    maBaoCao: "giay_chung_nhan_phau_thuat",
                    maPhieu: "P060",
                    soPhieu: "20679002",
                    soCapKy: 2,
                    chuKySo: p060Assigned4C ? 2 : 1,
                    trangThai: p060Assigned4C ? 10 : 50,
                    lichSuKyId: 3557102,
                    dsChuKy: [
                      makeL1Entry({ id: 3557102, trangThai: 50, fileSauKy: "da-ky/p060.xml" }),
                      p060Assigned4C
                        ? makeL2AssignedEntry({ id: 3557102 })
                        : makeL2Placeholder(3557102),
                    ],
                  },
                ],
              })
            );
          }
          if (url.endsWith("/trinh-ky") && init.method === "POST") {
            postCalls4C.push(body);
            if (body.id === 3557101) {
              return createJsonResponse({ code: 500, message: "HIS transient error" }, 500);
            }
            p060Assigned4C = true;
            return createJsonResponse({ code: 0, data: { id: body.id } });
          }
          throw new Error(`Unexpected 4C request: ${url}`);
        },
        storage,
        nowMs: VALID_NOW_MS,
      }
    );
    assert.equal(res4C.ok, false);
    assert.equal(res4C.partial, true);
    assert.equal(postCalls4C.length, 2);
    assert.equal(res4C.data.completedItems.length, 1);
    assert.equal(res4C.data.completedItems[0].formCode, "P060");
    assert.equal(res4C.data.failedItems.length, 1);
    assert.equal(res4C.data.failedItems[0].formCode, "P036");

    // 5C. Timeout reconciliation on POST /trinh-ky
    let timeoutItemAssigned = false;
    const resTimeout = await signDirectorTwoForms(
      "594462",
      { settings: { hospitalDirectorCode: "VD01207" } },
      {
        fetchImpl: async (url, init = {}) => {
          if (url.includes(`/phieu-in/594462?${FOUR_FORM_PHIEU_IN_QUERY}`)) {
            return createJsonResponse(
              makeDirectorPhieuIn({
                patientId: "594462",
                p036: {
                  baoCaoId: 128,
                  maBaoCao: "EMR_BA070",
                  maPhieu: "P036",
                  soPhieu: "594462",
                  soCapKy: 2,
                  chuKySo: timeoutItemAssigned ? 2 : 1,
                  trangThai: timeoutItemAssigned ? 10 : 50,
                  lichSuKyId: 3557201,
                  dsChuKy: [
                    makeL1Entry({ id: 3557201, trangThai: 50, fileSauKy: "da-ky/p036.xml" }),
                    timeoutItemAssigned
                      ? makeL2AssignedEntry({ id: 3557201 })
                      : makeL2Placeholder(3557201),
                  ],
                },
                p060List: null,
              })
            );
          }
          if (url.endsWith("/trinh-ky") && init.method === "POST") {
            timeoutItemAssigned = true;
            const err = new Error("Aborted");
            err.name = "AbortError";
            throw err;
          }
          throw new Error(`Unexpected timeout request: ${url}`);
        },
        storage,
        nowMs: VALID_NOW_MS,
      }
    );
    assert.equal(resTimeout.ok, true);
    assert.equal(resTimeout.status, "assigned");
    assert.equal(resTimeout.verified, true);
    assert.equal(resTimeout.data.completedItems.length, 1);
    assert.equal(resTimeout.data.completedItems[0].reconciled, true);

    // 5D. 401 short-circuits immediately (0 remaining items, 0 post-check)
    const authStorage = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: LAN_TOKEN,
    });
    let phieuInCount401 = 0;
    const postCalls401 = [];
    const res401 = await signDirectorTwoForms(
      "594463",
      { settings: { hospitalDirectorCode: "VD01207" } },
      {
        fetchImpl: async (url, init = {}) => {
          const body = init.body ? JSON.parse(init.body) : null;
          if (url.includes("dsQuyenKyId=2202")) {
            return createJsonResponse({ code: 0, data: LAN_KCV_CATALOG });
          }
          if (url.includes(`/phieu-in/594463?${FOUR_FORM_PHIEU_IN_QUERY}`)) {
            phieuInCount401 += 1;
            return createJsonResponse(makeDirectorPhieuIn({ patientId: "594463" }));
          }
          if (url.endsWith("/trinh-ky") && init.method === "POST") {
            postCalls401.push(body);
            return createEmptyResponse(401);
          }
          throw new Error(`Unexpected 401 request: ${url}`);
        },
        storage: authStorage,
        nowMs: VALID_NOW_MS,
      }
    );
    assert.equal(res401.ok, false);
    assert.equal(res401.code, "UNAUTHORIZED");
    assert.equal(postCalls401.length, 1); // Stopped at P036; P060 never called!
    assert.equal(phieuInCount401, 1); // 0 post-check!
    assert.equal(authStorage.removedKeys.includes(getBearerTokenStorageKey(HIS_API_ORIGIN)), true);
  });

  it("6. Shared 2-tier dsQuyenKyId=2202 cache hit (P478 <-> signDirectorTwoForms <-> P054), origin isolation, in-flight dedup, createMessageHandler routing & zero circular/dynamic imports", async () => {
    const sharedStorage = createTrackedStorage({
      [getBearerTokenStorageKey(HIS_API_ORIGIN)]: LAN_TOKEN,
      [getBearerTokenStorageKey(HIS_VDUH_ORIGIN)]: VDUH_TOKEN,
    });

    let lanKcvHttpCalls = 0;
    let vduhKcvHttpCalls = 0;
    const lanP478State = { lvl: 1 };
    const lanDirState = { done: false };
    const lanP054State = { done: false };

    const sharedFetch = async (url, init = {}) => {
      const method = init.method || "GET";
      const body = init.body ? JSON.parse(init.body) : null;

      if (url.startsWith(HIS_VDUH_ORIGIN) && url.includes("dsQuyenKyId=2202")) {
        vduhKcvHttpCalls += 1;
        return createJsonResponse({ code: 0, data: VDUH_KCV_CATALOG });
      }
      if (url.startsWith(HIS_API_ORIGIN) && url.includes("dsQuyenKyId=2202")) {
        lanKcvHttpCalls += 1;
        return createJsonResponse({ code: 0, data: LAN_KCV_CATALOG });
      }
      if (url.includes(`dsQuyenKyId=${LOGIN_SIGN_PERMISSION_ID}`)) {
        return createJsonResponse({ code: 0, data: LOGIN_PERM_CATALOG });
      }
      // P478 on LAN
      if (url.includes(`/phieu-in/595001?${PHIEU_IN_QUERY}`)) {
        return createJsonResponse(
          makeCoverSheetPhieuIn({
            patientId: "595001",
            level1Signed: true,
            level2Signed: lanP478State.lvl >= 2,
            includeMucB: false,
          })
        );
      }
      if (url.includes(`/${COVER_SHEET_API_PATH}/595001?`)) {
        return createJsonResponse({
          code: 0,
          data: makeCoverSheetEditorRecord({ patientId: 595001, level1Signed: true }),
        });
      }
      if (url.endsWith(`/${COVER_SHEET_API_PATH}/595001`) && method === "PUT") {
        return createJsonResponse({
          code: 0,
          data: {
            ...makeCoverSheetEditorRecord({ patientId: 595001, level1Signed: true }),
            ...body,
            id: 595001,
          },
        });
      }
      // Director + P054 on LAN
      if (url.includes("/noi-tru/595001")) {
        return createJsonResponse({ code: 0, data: { id: 595001, diaChi: "Hà Nội" } });
      }
      if (url.includes("/nb-chuyen-vien?nbDotDieuTriId=595001")) {
        return createJsonResponse({
          code: 0,
          data: [{ id: 88001, soPhieu: "26001/GCT", vienChuyenDen: { ten: "BV K" } }],
        });
      }
      if (url.includes("/phieu-chuyen-vien/88001")) {
        return createJsonResponse({ code: 0, data: { id: 77001 } });
      }
      if (url.includes(`/phieu-in/595001?${FOUR_FORM_PHIEU_IN_QUERY}`)) {
        return createJsonResponse(
          makeDirectorPhieuIn({
            patientId: "595001",
            p036: {
              baoCaoId: 128,
              maBaoCao: "EMR_BA070",
              maPhieu: "P036",
              soPhieu: "595001",
              soCapKy: 2,
              chuKySo: lanDirState.done ? 2 : 1,
              trangThai: lanDirState.done ? 10 : 50,
              lichSuKyId: 3558001,
              dsChuKy: [
                makeL1Entry({ id: 3558001, trangThai: 50, fileSauKy: "da-ky/p036.xml" }),
                lanDirState.done
                  ? makeL2AssignedEntry({ id: 3558001 })
                  : makeL2Placeholder(3558001),
              ],
            },
            p060List: null,
            p054: {
              baoCaoId: 7,
              maBaoCao: "EMR_BA072",
              maPhieu: "P054",
              soPhieu: "88001",
              trangThai: lanP054State.done ? 10 : 0,
              lichSuKyId: lanP054State.done ? 3558099 : null,
              dsChuKy: lanP054State.done
                ? [{ chuKySo: 1, nguoiKyId: DIRECTOR_ID, tenNguoiKy: "Vũ Văn Cường" }]
                : [],
            },
          })
        );
      }
      if (url.endsWith("/trinh-ky") && method === "POST") {
        if (body.baoCaoId === 1002) {
          lanP478State.lvl = 2;
        } else if (body.baoCaoId === undefined && body.chuKySo === 2) {
          lanDirState.done = true;
        } else if (body.baoCaoDaInId === 77001) {
          lanP054State.done = true;
        }
        return createJsonResponse({ code: 0, data: { id: body.id ?? 3558099 } });
      }
      throw new Error(`Unexpected shared-cache request: ${method} ${url}`);
    };

    const handler = createMessageHandler({
      fetchImpl: sharedFetch,
      storage: sharedStorage,
      runtimeId: "test-extension-id",
      nowMs: VALID_NOW_MS,
    });
    const sendRpc = (message, senderOrigin = HIS_WEB_ORIGIN) =>
      new Promise((resolve) => {
        const asyncHandled = handler(
          message,
          { id: "test-extension-id", origin: senderOrigin },
          resolve
        );
        assert.equal(asyncHandled, true);
      });

    // 1. P478 L2 populates dsQuyenKyId=2202 cache for LAN origin (forwards message.settings!)
    const p478ViaMsg = await sendRpc({
      type: MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER,
      nbDotDieuTriId: "595001",
      includeMucB: false,
      settings: { hospitalDirectorCode: "VD01207" },
    });
    assert.equal(p478ViaMsg.ok, true);
    assert.equal(p478ViaMsg.data.level2SignerId, DIRECTOR_ID);
    assert.equal(lanKcvHttpCalls, 1);

    // 2. signDirectorTwoForms via createMessageHandler hits the exact same cached 2202 catalog (0 extra KCV HTTP calls)
    const dirViaMsg = await sendRpc({
      type: MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS,
      nbDotDieuTriId: "595001",
      settings: { hospitalDirectorCode: "VD01207" },
    });
    assert.equal(dirViaMsg.ok, true);
    assert.equal(dirViaMsg.data.assignedDirectorSigner.id, DIRECTOR_ID);
    assert.equal(lanKcvHttpCalls, 1);

    // 3. P054 via signReferralFourForms also hits the cached 2202 catalog (still 1 LAN KCV HTTP call!)
    const p054Res = await signReferralFourForms(
      "595001",
      { settings: { hospitalDirectorCode: "VD01207" } },
      { fetchImpl: sharedFetch, storage: sharedStorage, nowMs: VALID_NOW_MS }
    );
    assert.equal(p054Res.ok, true);
    assert.equal(p054Res.data.assignedDirectorSigner.id, DIRECTOR_ID);
    assert.equal(lanKcvHttpCalls, 1);

    // 4. VDUH origin uses isolated cache entry and resolves VDUH_DIRECTOR_ID (8899)
    const vduhCatalog = await fetchPermissionCatalogWithCache({
      permissionId: REFERRAL_SIGN_PERMISSION_ID,
      fetchImpl: sharedFetch,
      storage: sharedStorage,
      bearerToken: VDUH_TOKEN,
      apiOrigin: HIS_VDUH_ORIGIN,
      nowMs: VALID_NOW_MS,
    });
    assert.equal(vduhCatalog.ok, true);
    assert.equal(vduhCatalog.data[0].id, VDUH_DIRECTOR_ID);
    assert.equal(vduhKcvHttpCalls, 1);
    assert.equal(lanKcvHttpCalls, 1);

    // 5. In-flight deduplication for concurrent signDirectorTwoForms calls on the same (origin, patientId)
    let concurrentGetCount = 0;
    const dedupFetch = async (url) => {
      if (url.includes(`/phieu-in/595002?${FOUR_FORM_PHIEU_IN_QUERY}`)) {
        concurrentGetCount += 1;
        await new Promise((r) => setTimeout(r, 15));
        return createJsonResponse(
          makeDirectorPhieuIn({ patientId: "595002", p036: null, p060List: null })
        );
      }
      throw new Error(`Unexpected dedup request: ${url}`);
    };
    const inFlightMap = new Map();
    const [d1, d2] = await Promise.all([
      signDirectorTwoForms(
        "595002",
        { settings: { hospitalDirectorCode: "VD01207" } },
        { fetchImpl: dedupFetch, storage: sharedStorage, nowMs: VALID_NOW_MS, inFlightMap }
      ),
      signDirectorTwoForms(
        "595002",
        { settings: { hospitalDirectorCode: "VD01207" } },
        { fetchImpl: dedupFetch, storage: sharedStorage, nowMs: VALID_NOW_MS, inFlightMap }
      ),
    ]);
    assert.equal(d1, d2);
    assert.equal(d1.code, "NO_DIRECTOR_FORMS");
    assert.equal(concurrentGetCount, 1);
    assert.equal(inFlightMap.size, 0);

    // 6. Static architecture checks: zero circular imports & zero dynamic import() in background/
    const coverSheetSrc = fs.readFileSync(
      path.join(BACKGROUND_DIR, "cover-sheet-service.js"),
      "utf8"
    );
    const referralSrc = fs.readFileSync(
      path.join(BACKGROUND_DIR, "referral-service.js"),
      "utf8"
    );
    assert.equal(/from\s+["'][^"']*referral-service/.test(coverSheetSrc), false);
    assert.equal(/from\s+["']\.\/cover-sheet-service\.js["']/.test(referralSrc), true);

    for (const fileName of fs.readdirSync(BACKGROUND_DIR)) {
      if (!fileName.endsWith(".js")) {
        continue;
      }
      const src = fs.readFileSync(path.join(BACKGROUND_DIR, fileName), "utf8");
      assert.equal(
        /\bimport\s*\(/.test(src),
        false,
        `${fileName} must not contain dynamic import()`
      );
    }
  });
});
